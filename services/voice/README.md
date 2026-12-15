# Howl Voice Sidecar

RFC-027 的本地 CosyVoice 3 sidecar。Node 服务只通过 `HOWL_TTS_URL`
（默认未配置，即继续用浏览器 `speechSynthesis`）调用它。

## 准备

```bash
git clone --depth 1 --recursive https://github.com/FunAudioLLM/CosyVoice.git services/voice/CosyVoice
uv venv --python 3.12 services/voice/.venv
services/voice/.venv/bin/python -m ensurepip --upgrade
services/voice/.venv/bin/python -m pip install setuptools==80.9.0 wheel
services/voice/.venv/bin/python -m pip install --no-build-isolation openai-whisper==20231117
services/voice/.venv/bin/python -m pip install -r services/voice/requirements.txt
python3 services/voice/prepare_references.py
```

模型通过 `python3 services/voice/download_model.py` 选装到
`services/voice/models/Fun-CosyVoice3-0.5B-2512/`（只下 llm/flow/hift/tokenizer/
BlankEN/campplus，不要拉整个 HF 仓库）。`CosyVoice/`、`.venv/`、`models/`、
`references/` 都在 `.gitignore` 中，不入库。

## 启动

```bash
services/voice/.venv/bin/python services/voice/server.py
# 另一个终端 / .env
HOWL_TTS_URL=http://127.0.0.1:8765 pnpm dev
```

`GET /health` → 模型状态；`POST /synthesize` → `audio/wav`。
音色参考音频由 `prepare_references.py` 用 macOS 的 `say` 生成，仅作本地开发样本。
