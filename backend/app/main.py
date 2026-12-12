import json
from contextlib import asynccontextmanager
from urllib.parse import urlparse
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from app.engine import Models, Session
from app.trainer import train

models = None

@asynccontextmanager
async def lifespan(app):
    global models
    models = Models()  # downloads the model files on first start
    yield

app = FastAPI(lifespan=lifespan)

@app.get("/api/health")
def health():
    return {"ready": models is not None, "mlp": models.mlp is not None}

@app.post("/api/train")
def train_model():
    try:
        report = train()
    except ValueError as e:
        raise HTTPException(400, str(e))
    models.load_mlp()
    return {"report": report}

@app.websocket("/ws")
async def ws(sock: WebSocket):
    origin = sock.headers.get("origin")
    if origin and urlparse(origin).hostname not in ("localhost", "127.0.0.1"):
        await sock.close(code=1008)
        return
    await sock.accept()
    session = Session(models)
    try:
        while True:
            msg = await sock.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes"):
                await sock.send_json(await run_in_threadpool(session.process, msg["bytes"]))
            elif msg.get("text"):
                session.command(json.loads(msg["text"]))
    except WebSocketDisconnect:
        pass