# Howl Voice Sidecar

RFC-027 的本地 CosyVoice 3 sidecar。**2026-12-17 CR-025 起它不再是默认引擎**：
默认 AI 语音是火山引擎 Seed TTS 3.0 云端（RFC-030），Node 只有显式
`HOWL_TTS_PROVIDER=local`（或没有云端 key 的旧本地配置）才通过 `HOWL_TTS_URL`
调用本目录的 sidecar。

## 云端默认（Seed TTS 3.0，RFC-030 / CR-025）

Node 服务端读 `VOLC_TTS_API_KEY`、`VOLC_TTS_MODEL`（默认 `doubao-seed-tts-3.0`）、
`VOLC_TTS_VOICE_IDS`（按 `vpack-01`…`vpack-10` 顺序、逗号分隔、必须恰好 10 个互异
非空 Seed 声线 ID；真实值只放 `.env`，不入库）与 `VOLC_TTS_VOICE_ID`（仅直接传入未映射
voiceId 时的兼容兜底；正常云端 8 席用 env 列表的 10 条声线，每局从 10 条中抽 8 条互异，
不依赖它兜底）。`VOLC_TTS_VOICE_IDS` 缺省 / 数量不对 / 空项 / 重复时云端 TTS 不可用
（`voiceTts=false`、路由 503）并回退浏览器语音，绝不以单声线给 8 席兜底。默认向
`https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming`
发 `{ text, model_id, voice_settings:{instructions:[instruction]}, output_format:{format:'mp3',
sample_rate:24000, bit_rate:64000}, enable_subtitle:false }`，逐行解析 JSONL `audio`
（base64）并拼接，成功返回 `audio/mpeg`。台词文本、声线 ID 与演绎指令发往云端；
参考音频、转写、清单与 WAV 仍只留在本地。key 只在服务端，不进 client、日志或错误消息。

本目录的 sidecar 只在 `HOWL_TTS_PROVIDER=local`（或无云端 key 的旧配置）时作为
**非默认 developer fallback** 使用。

## 本地 fallback：Apple Silicon MLX 8-bit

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
# 本地 fallback：MLX 8-bit
pnpm voice:sidecar
# 或旧 CPU 路径（需要重新下载旧模型）
pnpm voice:sidecar:pytorch
# 另一个终端 / .env（必须显式选 local，避免有 VOLC_TTS_API_KEY 时默认走云端）
HOWL_TTS_PROVIDER=local HOWL_TTS_URL=http://127.0.0.1:8765 pnpm dev
```

`GET /health` → 模型状态；`POST /synthesize` → `audio/wav`。
音色参考音频由 `prepare_references.py` 用 macOS 的 `say` 生成，仅作本地开发样本。

## 内置真人参考音频声线包（RFC-029）

`voice-pack/` 是**入库**的 20 条内置参考声线（`voice-pack/manifest.json` 与
`voice-pack/wav/vpack-01.wav` … `vpack-20.wav`）。源录音是仓库 `audio/` 下已入库的 20 条
mp3（只读）。运行时默认从仓库根的 `voice-pack/` 读取；Node 与两个 sidecar 共用：

```bash
HOWL_VOICE_PACK_DIR=/path/to/voice-pack   # 可选；默认 <repo>/voice-pack
HOWL_TTS_REFERENCE_DIR=/path/to/references # 旧 A 阶段 voice-<persona> 参考；默认 services/voice/references
```

sidecar 的寻址规则：`vpack-01`…`vpack-20` 只读
`$HOWL_VOICE_PACK_DIR/wav/<voiceId>.wav`（不读 manifest、不需要 `.txt`）；旧的
`voice-<persona>` 仍读 `$HOWL_TTS_REFERENCE_DIR/<voiceId>.wav` + `.txt`。其它前缀、
分隔符、`..`、绝对路径都是 400；白名单内缺文件是 404。`/synthesize` 请求体仍是
`{ text, voiceId, instruction }`，不新增路径或 transcript 字段。合成失败沿用 503 →
浏览器语音 → off 的回退链。

### 离线重新生成（只在制作资源时运行）

运行时不需要 ffmpeg / Whisper。重新生成需要：

```bash
# 1) ffmpeg / ffprobe 在 PATH 里（按容器内容识别 mp3 / wav / m4a）
# 2) openai-whisper 已在 .venv 里（requirements.txt 已列 openai-whisper==20231117）
# 3) 默认 ASR 模型 small 首次下载约 461MB 到 ~/.cache/whisper（不入库）；可用
#    HOWL_WHISPER_MODEL=small|medium|... 覆盖
services/voice/.venv/bin/python services/voice/prepare_voice_pack.py
```

默认 ASR 命令是同解释器运行 `transcribe_voice.py`（`openai-whisper`），语言由 Whisper
**自动识别**（这 20 条源录音实际是日语；RFC-029 原文写「语言中文」与源数据不符，已按 lead
裁决同步为自动检测并在 RFC-029 Implementation Notes / RFCS.md Open conflicts 登记）。
要重新下载模型，确认网络可达 Hugging Face / OpenAI 模型存储；模型权重不用也不会进 git。

- 不需要手工填写 transcript；CLI 没有 `--in-place` 也没有 transcript 参数。
- 测试用 `--asr-command <arg>`（可重复）注入 fake ASR，省去加载 Whisper；例如
  `... prepare_voice_pack.py --asr-command python3 --asr-command path/to/fake_asr.py`。
- 只有 20 条全部成功才整体替换 `voice-pack/`（先写临时目录，失败不留半成品）；
  已有 manifest 中的 `clipStartMs` / `clipEndMs` / `padEndMs` 是固化坐标，重跑时沿用。
- `vpack-20` 源只有 3560ms，按 Q-029-1 尾部补 1440ms 静音到 5000ms；其余 >30s 的源按
  静音边界自动选段并写回 manifest。

Node 侧在 `buildApp` 时加载并完整校验一次（20 条、id、时长、WAV 头、sha256、转写非空）；
任何一条不合法就整包不可用，记录一条不含转写/绝对路径的错误日志并降级到旧 12 档
`voice-<persona>`。有效包时每局按 `gameId` 的确定性洗牌为 8 个 AI 抽 8 条互不重复的
`vpack-NN`（同局固定、下一局可换，不写 GameState、不发事件）。声线包是只读内置资源，
没有上传 UI 或 `/api/voice-profiles*` 端点。
