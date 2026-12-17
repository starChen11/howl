"""Howl 的 CosyVoice 3 MLX sidecar（RFC-027 性能优化）。

与 server.py 暴露同一份 /health 与 /synthesize 契约，但改成 Apple Silicon 的
mlx-audio-plus 8-bit 运行时。模型常驻进程，不再每条句子都像 speech CLI 那样
重新加载；失败时 Node 仍按原回退路径走浏览器语音。
"""

from __future__ import annotations

import io
import os
import sys
import threading
from collections.abc import Iterator
from pathlib import Path


ROOT = Path(__file__).resolve().parent
# mlx-audio-plus 的 S3 tokenizer 路径会 import torch；直接复用原来 venv 的 torch，
# 不把 1GB+ 的 PyTorch 再装一遍。放在末尾，mlx venv 的 numpy/transformers 优先。
TORCH_SITE = ROOT / ".venv" / "lib" / "python3.12" / "site-packages"
if TORCH_SITE.exists():
    sys.path.append(str(TORCH_SITE))

import numpy as np
import mlx.core as mx
import soundfile as sf
from fastapi import FastAPI, HTTPException, Response
from pydantic import BaseModel, ConfigDict

MODEL_DIR = Path(
    os.environ.get(
        "HOWL_TTS_MLX_MODEL_DIR",
        ROOT / "models" / "Fun-CosyVoice3-0.5B-2512-8bit",
    )
)
REFERENCE_DIR = Path(os.environ.get("HOWL_TTS_REFERENCE_DIR", ROOT / "references"))
VOICE_PACK_DIR = Path(
    os.environ.get("HOWL_VOICE_PACK_DIR", ROOT.parent.parent / "voice-pack")
)

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from reference_lookup import ReferenceLookupError, resolve_reference  # noqa: E402

app = FastAPI(title="Howl CosyVoice 3 MLX sidecar")
_model = None
_refs: dict[str, object] = {}
_load_lock = threading.Lock()
_inference_lock = threading.Lock()


class SynthesizeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    voiceId: str
    instruction: str = ""


def load_model():
    global _model
    if _model is not None:
        return _model
    with _load_lock:
        if _model is not None:
            return _model
        if not MODEL_DIR.exists():
            raise RuntimeError(f"MLX CosyVoice model not found: {MODEL_DIR}")
        from mlx_audio.tts.utils import load_model as load_mlx_model

        _model = load_mlx_model(str(MODEL_DIR))
        return _model


def _reference(voice_id: str):
    """RFC-029：与 server.py 同一寻址规则；_refs 只按 voiceId 缓存加载结果。"""
    try:
        reference = resolve_reference(
            voice_id, pack_dir=VOICE_PACK_DIR, reference_dir=REFERENCE_DIR
        )
    except ReferenceLookupError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    cached = _refs.get(voice_id)
    if cached is not None:
        return cached
    from mlx_audio.tts.generate import load_audio

    _refs[voice_id] = load_audio(str(reference.wav), sample_rate=_model.sample_rate)
    return _refs[voice_id]


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "modelLoaded": _model is not None,
        "model": MODEL_DIR.name,
        "backend": "mlx-audio-plus",
        "modelDir": str(MODEL_DIR),
    }


@app.post("/synthesize")
def synthesize(body: SynthesizeBody) -> Response:
    if not body.text.strip():
        raise HTTPException(status_code=400, detail="empty text")
    if len(body.text) > 600:
        raise HTTPException(status_code=400, detail="text too long")
    model = load_model()
    mx.clear_cache()
    try:
        with _inference_lock:
            # 上游 instruct2 例子的固定前缀 + 显式结束标记。mlx-audio-plus 会补结束
            # 标记，但不会补这个前缀；缺了它 4bit 模型会生成 12s 的跑飞音频。
            instruction = (
                f"You are a helpful assistant. {body.instruction}"
                if body.instruction.strip()
                else "You are a helpful assistant."
            )
            warm = model.generate(
                text=body.text,
                ref_audio=_reference(body.voiceId),
                instruct_text=instruction,
                verbose=False,
                stream=False,
            )
            chunks: list[np.ndarray] = []
            for result in warm:
                chunks.append(np.asarray(result.audio, dtype=np.float32))
        audio = np.concatenate(chunks) if len(chunks) > 1 else chunks[0]
        buf = io.BytesIO()
        sf.write(buf, audio, model.sample_rate, format="WAV", subtype="PCM_16")
        return Response(content=buf.getvalue(), media_type="audio/wav")
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - report a clean 500 to the Node provider
        raise HTTPException(status_code=500, detail=f"MLX synthesis failed: {exc}") from exc
    finally:
        # MLX 的 Metal buffer cache 会跨请求累积；8-bit 模型在 16GB M2 上不主动清
        # 会在几次请求后被系统 OOM kill（本机 2026-12-16 实际发生过）。
        mx.clear_cache()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        app,
        host=os.environ.get("HOWL_TTS_HOST", "127.0.0.1"),
        port=int(os.environ.get("HOWL_TTS_PORT", "8765")),
    )
