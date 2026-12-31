import asyncio, base64, json, time
from contextlib import asynccontextmanager
from urllib.parse import urlparse
import cv2
from fastapi import Depends, FastAPI, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from fastapi.concurrency import run_in_threadpool
from app import admin, auth, cloud, config, dvr, fuse, station
from app.camera import Camera
from app.engine import Models, Session
from app.trainer import train

models = None
cameras = []   # one reader per CCTV channel: CAMERA_URL, CAMERA_URL_2, ...

@asynccontextmanager
async def lifespan(app):
    global models
    models = Models()  # downloads the model files on first start
    auth.init_db()
    cloud.start()   # uploads to Supabase when SUPABASE_URL and SUPABASE_SECRET_KEY are set
    cameras[:] = [Camera(url) for url in config.CAMERA_URLS]
    yield

app = FastAPI(lifespan=lifespan)
app.include_router(auth.router)
app.include_router(admin.router)
app.include_router(station.router)

@app.get("/api/health")
def health():
    return {"ready": models is not None, "mlp": models.mlp is not None,
            "source": "rtsp" if cameras else "browser", "cameras": max(1, len(cameras))}

async def dvr_call(fn, *args, **kw):
    try:
        return await run_in_threadpool(fn, *args, **kw)
    except dvr.DvrError as e:
        raise HTTPException(502, str(e))

class ConfigChange(BaseModel):
    name: str
    changes: dict[str, str]
    confirm_network: bool = False

class TimeChange(BaseModel):
    time: str

@app.get("/api/dvr/info", dependencies=[Depends(auth.require_admin)])
async def dvr_info(): return await dvr_call(dvr.info)

@app.get("/api/dvr/config/{name}", dependencies=[Depends(auth.require_admin)])
async def dvr_get(name: str): return await dvr_call(dvr.get_config, name)

@app.post("/api/dvr/config", dependencies=[Depends(auth.require_admin)])
async def dvr_set(c: ConfigChange):
    await dvr_call(dvr.set_config, c.name, c.changes, c.confirm_network)
    return {"ok": True}

@app.get("/api/dvr/time", dependencies=[Depends(auth.require_admin)])
async def dvr_time(): return {"time": await dvr_call(dvr.get_time)}

@app.post("/api/dvr/time", dependencies=[Depends(auth.require_admin)])
async def dvr_set_time(t: TimeChange):
    await dvr_call(dvr.set_time, t.time)
    return {"ok": True}

@app.get("/api/dvr/snapshot/{channel}", dependencies=[Depends(auth.require_admin)])
async def dvr_snapshot(channel: int):
    return Response(await dvr_call(dvr.snapshot, channel), media_type="image/jpeg", headers={"Cache-Control": "no-store"})

@app.get("/api/live/{n}", dependencies=[Depends(auth.require_admin)])
async def live(n: int):
    """Plain live picture of one channel (no analysis), for checking picture settings."""
    if not 1 <= n <= len(cameras):
        raise HTTPException(404, "No such camera channel")
    cam = cameras[n - 1]

    async def frames():
        last = -1
        while True:
            last, frame = await run_in_threadpool(cam.wait_new, last, 2.0)
            if frame is None:
                continue
            if frame.shape[1] > 960:
                frame = cv2.resize(frame, (960, round(frame.shape[0] * 960 / frame.shape[1])))
            _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 70])
            yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n" % len(buf) + buf.tobytes() + b"\r\n"
            await asyncio.sleep(0.15)   # about 6 pictures per second at most

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

@app.post("/api/train", dependencies=[Depends(auth.require_admin)])
def train_model():
    try:
        report = train()
    except ValueError as e:
        raise HTTPException(400, str(e))
    models.load_mlp()
    return {"report": report}

async def stream(sock, session, camera, flow):
    """CCTV mode: every picture is sent together with the analysis of that same picture,
    so the skeleton always sits on the body. The picture rate follows the analysis speed."""

    def work(frame, ts):
        t = time.time()
        out = session.process_frame(frame)
        fuse.update(session.cam, session.person, out["rula"], session.settings)
        out["combined"] = fuse.combine() if session.cam < 3 else None   # channels 1 + 2 only
        out["ms"] = round((time.time() - t) * 1000)
        _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
        out["image"] = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode()
        out["camera"] = "ok"
        if ts:
            out["delay"] = round((time.time() - ts) * 1000)   # picture arrived -> analysed
        return out

    last, fps, prev_send = -1, None, None
    try:
        while True:
            started = time.time()
            seq, frame = await run_in_threadpool(camera.wait_new, last)
            if frame is None:
                msg = camera.status if camera.status != "ok" else "Waiting for video from the camera..."
                await sock.send_json({"camera": msg})
                continue
            last = seq
            ts = getattr(camera, "ts", 0)
            h, w = frame.shape[:2]
            if w > 960:
                frame = cv2.resize(frame, (960, round(h * 960 / w)))
            out = await run_in_threadpool(work, frame, ts)
            if flow["gate"]:   # the page confirms each picture, so a slow page can't build a backlog
                try:
                    await asyncio.wait_for(flow["ack"].wait(), 2)
                except asyncio.TimeoutError:
                    pass
            flow["ack"].clear()
            now = time.time()
            if prev_send:
                inst = 1 / max(now - prev_send, 1e-3)
                fps = inst if fps is None else 0.8 * fps + 0.2 * inst
                out["fps"] = round(fps, 1)
            prev_send = now
            await sock.send_json(out)
            await asyncio.sleep(max(0.0, 1 / config.STREAM_FPS - (time.time() - started)))
    except asyncio.CancelledError:
        raise
    except Exception as e:  # browser closed, or a processing error
        print("stream stopped:", repr(e), flush=True)
        try:
            await sock.close(code=1011)   # so the page reconnects instead of freezing
        except Exception:
            pass

@app.websocket("/ws")
async def ws(sock: WebSocket):
    origin = sock.headers.get("origin")
    if origin and urlparse(origin).hostname not in ("localhost", "127.0.0.1"):
        await sock.close(code=1008)
        return
    admin_mode = sock.query_params.get("mode") == "admin"   # only the dashboard may calibrate, record or train
    if admin_mode:
        u = auth.user_from_token(sock.cookies.get("session"))
        if not u or u["role"] != "admin":
            await sock.close(code=4401)
            return
    camera = None
    if cameras:   # CCTV mode: /ws?cam=1 is channel 1, /ws?cam=2 is channel 2, ...
        n = sock.query_params.get("cam", "1")
        if not n.isdigit() or not 1 <= int(n) <= len(cameras):
            await sock.close(code=1008)
            return
        camera = cameras[int(n) - 1]
    await sock.accept()
    session = Session(models, cameras.index(camera) + 1 if camera else 1, viewer=not admin_mode)
    flow = {"gate": False, "ack": asyncio.Event()}   # gate switches on when the page starts confirming
    flow["ack"].set()
    pump = asyncio.create_task(stream(sock, session, camera, flow)) if camera else None
    try:
        while True:
            msg = await sock.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes"):
                if not camera:   # webcam mode: the browser sends the frames
                    await sock.send_json(await run_in_threadpool(session.process, msg["bytes"]))
            elif msg.get("text"):
                cmd = json.loads(msg["text"])
                if cmd.get("cmd") == "ack":
                    flow["gate"] = True
                    flow["ack"].set()
                elif admin_mode:   # view-only connections cannot send commands
                    session.command(cmd)
    except WebSocketDisconnect:
        pass
    finally:
        if pump:
            pump.cancel()