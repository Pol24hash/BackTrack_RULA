import asyncio, base64, json
from contextlib import asynccontextmanager
from urllib.parse import urlparse
import cv2
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from app import config
from app.camera import Camera
from app.engine import Models, Session
from app.trainer import train

models = None
camera = None

@asynccontextmanager
async def lifespan(app):
    global models, camera
    models = Models()  # downloads the model files on first start
    if config.CAMERA_URL:
        camera = Camera(config.CAMERA_URL)
    yield

app = FastAPI(lifespan=lifespan)

@app.get("/api/health")
def health():
    return {"ready": models is not None, "mlp": models.mlp is not None,
            "source": "rtsp" if camera else "browser"}

@app.post("/api/train")
def train_model():
    try:
        report = train()
    except ValueError as e:
        raise HTTPException(400, str(e))
    models.load_mlp()
    return {"report": report}

async def stream(sock, session):
    """CCTV mode: analyse each new camera frame and send it to the browser."""
    last = -1
    try:
        while True:
            seq, frame = await run_in_threadpool(camera.wait_new, last)
            if frame is None:
                msg = camera.status if camera.status != "ok" else "Waiting for video from the camera..."
                await sock.send_json({"camera": msg})
                continue
            last = seq
            h, w = frame.shape[:2]
            if w > 960:
                frame = cv2.resize(frame, (960, round(h * 960 / w)))
            out = await run_in_threadpool(session.process_frame, frame)
            _, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
            out["image"] = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode()
            out["camera"] = "ok"
            await sock.send_json(out)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # browser closed, or a processing error
        print("stream stopped:", repr(e), flush=True)

@app.websocket("/ws")
async def ws(sock: WebSocket):
    origin = sock.headers.get("origin")
    if origin and urlparse(origin).hostname not in ("localhost", "127.0.0.1"):
        await sock.close(code=1008)
        return
    await sock.accept()
    session = Session(models)
    pump = asyncio.create_task(stream(sock, session)) if camera else None
    try:
        while True:
            msg = await sock.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes"):
                if not camera:   # webcam mode: the browser sends the frames
                    await sock.send_json(await run_in_threadpool(session.process, msg["bytes"]))
            elif msg.get("text"):
                session.command(json.loads(msg["text"]))
    except WebSocketDisconnect:
        pass
    finally:
        if pump:
            pump.cancel()