# Howl · 声线数据与离线导入工具

> 2026-12-18 CR-028：已按用户决定删除本地 CosyVoice 3 sidecar、虚拟环境、模型权重与参考音频。
> **云端火山引擎 Seed TTS 3.0 是唯一 TTS 引擎**；本地没有任何 TTS 进程或本地引擎开关。
> 无云端 API key 或声线映射不合法时 `voiceTts=false`、合成接口 503，客户端回退浏览器语音。

本目录只剩两项**离线的声线包导入工具**与这份 README；它们不是服务端运行时依赖，
也不是 TTS 引擎：

- `prepare_voice_pack.py`：从仓库 `audio/` 的 20 条源录音离线生成
  `voice-pack/wav/vpack-01.wav` … `vpack-20.wav` 与 `voice-pack/manifest.json`。
- `transcribe_voice.py`：离线导入时的可选 Whisper ASR 命令（由前者按需调用）。

`services/voice/server.py`、`mlx_server.py`、`requirements*.txt`、`download_model.py`、
`prepare_references.py`、`reference_lookup.py`、`references/`、`.venv/`、`.venv-mlx/`、
`CosyVoice/`、`models/`、`__pycache__/` 均已删除；`package.json` 不再有本地语音脚本。
Node 运行时不会调用 `services/voice/*.py`。

## 云端 TTS 配置（RFC-030 / CR-027 / CR-028）

Node 服务端读取：

| 变量 | 含义 |
|---|---|
| `VOLC_TTS_API_KEY` | 火山引擎 Seed TTS 3.0 API Key；只在服务端，不进 client / 日志 / 错误消息 |
| `VOLC_TTS_MODEL` | 可选，默认 `doubao-seed-tts-3.0` |
| `VOLC_TTS_VOICE_IDS` | 必需，逗号分隔、按 `vpack-01`…`vpack-10` 顺序一一对应的 10 个互异非空 Seed 声线 ID；真实值只放本机 `.env`，不入库 |
| `HOWL_TTS_TIMEOUT_MS` | 可选，请求超时（毫秒，默认 30000）；失败统一 503，不泄露内部错误 |

`isVoiceTtsConfigured(env)` 仅在 **API key 非空且 `VOLC_TTS_VOICE_IDS` 合法** 时返回 true；
`GET /api/games/:id` 的 `voiceTts` 还要求内置声线包加载成功。任何一项不满足时，TTS 路由返回
503 `TTS_UNAVAILABLE` 且不发 fetch，客户端走既有浏览器语音回退。没有单声线兜底，也没有旧的
本地 provider 环境变量。

云端请求：`POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming`，
body 为 `{ text, model_id, voice_settings:{instructions:[instruction]}, output_format:{format:'mp3',
sample_rate:24000, bit_rate:64000}, enable_subtitle:false }`；逐行解析 JSONL `audio`（base64）
并拼接为 `audio/mpeg`。台词文本、解析后的 Seed 声线 ID 与演绎指令发往云端；参考音频、转写、
清单与 WAV 不会上传。

## 内置声线包（RFC-029；只读仓库数据）

`voice-pack/` 是入库的 20 条内置声线（`voice-pack/manifest.json` 与 20 个 WAV）；源录音是
`audio/` 下入库的 20 条 mp3（只读，不删）。Node 在 `buildApp` 时从 `HOWL_VOICE_PACK_DIR`
（默认仓库根 `voice-pack/`）加载并校验一次，之后整实例只读。

- 云端每局从 `volcTtsVoicePool(env)`（合法时即 `vpack-01`…`vpack-10` 的 10 条逻辑池）
  为 8 个 AI 抽 8 条互异声线，同局稳定、下一局可换；`vpack-11`…`vpack-20` 只保留为声线包
  来源数据，不进入任何运行时抽样。
- 声线包缺文件 / 清单非法时仍可启动，但 `voiceTts=false`、合成 503，整实例回退浏览器语音；
  **不再降级到旧的 12 档人格声线**。
- 参考音频、转写、WAV 只在服务端与离线工具使用：不入事件流、LLM prompt、client build
  或公网静态路由；不提供上传 UI 或 `/api/voice-profiles*` 端点。

## 离线重新生成声线包（只在制作资源时运行）

运行时不需要 ffmpeg 或 Whisper。需要重新导入时：

```bash
# 1) ffmpeg / ffprobe 在 PATH 里（按文件内容识别 mp3 / wav / m4a）
# 2) 可选：本机 Python 装有 openai-whisper（不在运行时依赖里；模型权重下载到
#    ~/.cache/whisper，不入库），可用 HOWL_WHISPER_MODEL 覆盖默认 small
# 3) 从仓库根运行：
python3 services/voice/prepare_voice_pack.py
```

- 默认 ASR 命令是同解释器运行 `transcribe_voice.py`；语言由 Whisper 自动识别（这批 20 条
  源录音实际是日语，见 RFC-029 Implementation Notes）。
- 测试用 `--asr-command <arg>` 注入 fake ASR，不必加载 Whisper。
- 20 条全部成功后才整体替换 `voice-pack/`；manifest 里的 `clipStartMs` / `clipEndMs` /
  `padEndMs` 是固化坐标，重跑时沿用。`vpack-20` 源 3560ms，尾部补 1440ms 静音到 5000ms。
- 导入脚本不接受人工 transcript，也没有 `--in-place`；不改源录音 `audio/`。
