"""Howl 本地 CosyVoice 3 语音 sidecar（RFC-027）。

RFC-027 的 Provider 契约：只接收已经由 Node 服务端校验过可见性的 text / voiceId /
instruction，返回一段 WAV。不读游戏状态，不访问事件流，不接触 LLM prompt。
"""

from __future__ import annotations

import io
import json
import os
import threading
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Response
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
MODEL_DIR = Path(
    os.environ.get(
        "HOWL_TTS_MODEL_DIR",
        ROOT / "models" / "Fun-CosyVoice3-0.5B-2512",
    )
)
REFERENCE_DIR = Path(os.environ.get("HOWL_TTS_REFERENCE_DIR", ROOT / "references"))
INSTRUCTION_PREFIX = "You are a helpful assistant. "
INSTRUCTION_SUFFIX = "<|endofprompt|>"

app = FastAPI(title="Howl CosyVoice 3 sidecar")
_model = None
_model_load_lock = threading.Lock()
_inference_lock = threading.Lock()
_loaded_at: float | None = None


def load_model():
    global _model, _loaded_at
    if _model is not None:
        return _model
    with _model_load_lock:
        if _model is not None:
            return _model
        if not MODEL_DIR.exists():
            raise RuntimeError(f"CosyVoice model not found: {MODEL_DIR}")
        import sys

        sys.path.insert(0, str(ROOT / "CosyVoice"))
        sys.path.insert(0, str(ROOT / "CosyVoice" / "third_party" / "Matcha-TTS"))
        from cosyvoice.cli.cosyvoice import AutoModel

        torch.set_num_threads(max(1, min(8, os.cpu_count() or 4)))
        _model = AutoModel(model_dir=str(MODEL_DIR))
        import time

        _loaded_at = time.time()
        return _model


class SynthesizeBody(BaseModel):
    text: str
    voiceId: str
    instruction: str = ""


def _reference(voice_id: str) -> tuple[Path, str]:
    if not voice_id or "/" in voice_id or ".." in voice_id:
        raise HTTPException(status_code=400, detail="invalid voiceId")
    wav = REFERENCE_DIR / f"{voice_id}.wav"
    txt = REFERENCE_DIR / f"{voice_id}.txt"
    if not wav.exists() or not txt.exists():
        raise HTTPException(status_code=404, detail="voice profile reference missing; run prepare_references.py")
    return wav, txt.read_text(encoding="utf-8").strip()


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "modelLoaded": _model is not None,
        "model": "Fun-CosyVoice3-0.5B-2512",
        "modelDir": str(MODEL_DIR),
    }


@app.post("/synthesize")
def synthesize(body: SynthesizeBody) -> Response:
    if not body.text.strip():
        raise HTTPException(status_code=400, detail="empty text")
    if len(body.text) > 600:
        raise HTTPException(status_code=400, detail="text too long")
    prompt_wav, _prompt_text = _reference(body.voiceId)
    model = load_model()
    instruction = f"{INSTRUCTION_PREFIX}{body.instruction}{INSTRUCTION_SUFFIX}"
    try:
        with _inference_lock:
            chunks = list(
                model.inference_instruct2(
                    body.text,
                    instruction,
                    str(prompt_wav),
                    stream=False,
                    speed=1.0,
                )
            )
        audio = torch.cat([chunk["tts_speech"] for chunk in chunks], dim=1)
        samples = audio.squeeze(0).cpu().numpy().astype(np.float32)
        buf = io.BytesIO()
        sf.write(buf, samples, model.sample_rate, format="WAV")
        return Response(content=buf.getvalue(), media_type="audio/wav")
    except Exception as exc:  # noqa: BLE001 - report a clean 500 to the Node provider
        raise HTTPException(status_code=500, detail=f"synthesis failed: {exc}") from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.environ.get("HOWL_TTS_HOST", "127.0.0.1"), port=int(os.environ.get("HOWL_TTS_PORT", "8765")))
