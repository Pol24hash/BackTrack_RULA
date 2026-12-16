import asyncio, base64, json, time
from contextlib import asynccontextmanager
from urllib.parse import urlparse
import cv2
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from app import config, fuse
from app.camera import Camera
from app.engine import Models, Session
from app.trainer import train

models = None
cameras = []   # one reader per CCTV channel: CAMERA_URL, CAMERA_URL_2, ...

@asynccontextmanager
async def lifespan(app):
    global models
    models = Models()  # downloads the model files on first start
    cameras[:] = [Camera(url) for url in config.CAMERA_URLS]
    yield

app = FastAPI(lifespan=lifespan)

@app.get("/api/health")
def health():
    return {"ready": models is not None, "mlp": models.mlp is not None,
            "source": "rtsp" if cameras else "browser", "cameras": max(1, len(cameras))}

@app.post("/api/train")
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
    camera = None
    if cameras:   # CCTV mode: /ws?cam=1 is channel 1, /ws?cam=2 is channel 2, ...
        n = sock.query_params.get("cam", "1")
        if not n.isdigit() or not 1 <= int(n) <= len(cameras):
            await sock.close(code=1008)
            return
        camera = cameras[int(n) - 1]
    await sock.accept()
    session = Session(models, cameras.index(camera) + 1 if camera else 1)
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
                else:
                    session.command(cmd)
    except WebSocketDisconnect:
        pass
    finally:
        if pump:
            pump.cancel()