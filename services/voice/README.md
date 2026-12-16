# Howl Voice Sidecar

RFC-027 的本地 CosyVoice 3 sidecar。Node 服务只通过 `HOWL_TTS_URL`
（默认未配置，即继续用浏览器 `speechSynthesis`）调用它。

## 当前默认：Apple Silicon MLX 8-bit

2026-12-16 实测，`pnpm voice:sidecar` 运行的是 `mlx_server.py` + 8-bit
`mlx-community/Fun-CosyVoice3-0.5B-2512-8bit`，模型常驻在 `.venv-mlx`。
它比原 PyTorch CPU 路径快约 4 倍：16.2s -> 3.8s（同样 3.6 秒音频，RTF 约 1.05）。

重建环境（已在本机验证）：

```bash
uv venv --python 3.12 services/voice/.venv-mlx
services/voice/.venv-mlx/bin/python -m ensurepip --upgrade
services/voice/.venv-mlx/bin/python -m pip install -r services/voice/requirements-mlx.txt
services/voice/.venv-mlx/bin/python -m pip install --no-deps mlx-audio-plus==0.1.8
```

模型文件放在 `services/voice/models/Fun-CosyVoice3-0.5B-2512-8bit/`。
`mlx_server.py` 会把 `.venv` 的 site-packages 追加到 `sys.path`，复用已有 torch；
两个虚拟环境都需要保留。`mx.clear_cache()` 已在每次请求后调用——不清理 Metal
buffer 时，16GB M2 连续几次请求后会被系统 OOM kill。

**不要把 `--cosy-reference-transcript` 和 `--cosy-instruct` 当成同一种模式**：
mlx-audio-plus 的 instruct 模式只传 `ref_audio + instruct_text`，并且
`instruct_text` 要自己加 `You are a helpful assistant. ` 前缀（它自己会补
`<|endofprompt|>`）。少了前缀，4-bit 会生成 12.5 秒的跑飞音频；8-bit 也约 11 秒。

## 旧路径：PyTorch CPU（保留代码，速度太慢）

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
# 默认：MLX 8-bit
pnpm voice:sidecar
# 或旧 CPU 路径（需要重新下载旧模型）
pnpm voice:sidecar:pytorch
# 另一个终端 / .env
HOWL_TTS_URL=http://127.0.0.1:8765 pnpm dev
```

`GET /health` → 模型状态；`POST /synthesize` → `audio/wav`。
音色参考音频由 `prepare_references.py` 用 macOS 的 `say` 生成，仅作本地开发样本。
