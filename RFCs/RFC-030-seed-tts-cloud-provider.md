# RFC-030 · 火山引擎 Seed TTS 3.0 云端语音 provider

**Features**: F65
**Depends on**: RFC-025, RFC-027, RFC-029
**Rules**: ARCH-1, ARCH-9, SEC-1, SEC-2, SEC-5, SEC-8, RUL-21, RUL-24
**Complexity**: Medium
**Status**: Implemented

---

## 1. 摘要

按 2026-12-17 之前的旧口径，AI 语音的默认引擎是本机 MLX CosyVoice 3
（RFC-027 里程碑 A / RFC-029 里程碑 B）。用户 2026-12-17 已开通火山引擎 Seed TTS 3.0
并明确选择云端，推翻了 D55「本地跑可避免台词与声音出本机」的选择（新决策 D58，见
`changes/CHANGE-REQUEST-025.md`）。

本 RFC 在服务端 `synthesizeVoice` 这条现有入口后面新增一个 provider：把
`{ text, voiceId, instruction }` 发往火山引擎 Seed TTS 3.0 的官方 HTTP 流式接口，
逐行读取 JSONL 的 `audio`（base64）分片、按到达顺序拼接为 MP3，返回现有
`TtsResult` 形状，成功时 `contentType` 固定为 `audio/mpeg`。台词文本、解析后的
Seed 声线 ID 与演绎指令会发往云端；参考音频、转写与清单仍只留在本地，不上传云端。

**2026-12-18 CR-028：本地 CosyVoice 3 sidecar、模型/虚拟环境、旧 12 档人格声线、
单声线兜底与本地 TTS 环境变量已全部删除，云端 Seed TTS 3.0 是唯一 TTS 引擎。**
无 API key、`VOLC_TTS_VOICE_IDS` 缺省/非法、声线包不可用或合成失败时，
`voiceTts=false` 或合成路由 503，客户端回退浏览器语音；不再有任何本地 provider。
`VOLC_TTS_API_KEY` 仍只读服务端环境变量，超时仍由 `HOWL_TTS_TIMEOUT_MS` 控制。

**2026-12-18 CR-025 §9 后续（10 条复刻声线已补齐）**：用户确认 10 条 Seed TTS 3.0
`voice_clone` 全部成功（HTTP 200、status 2、model_type 5），并把它们映射到
`vpack-01`…`vpack-10`（见 §7）。云端声线池就是这 **10 条已映射声线**：每局 8 个 AI
从这 10 条中不重复抽 8 条，同局固定、下一局可换；`vpack-11`…`vpack-20` 不进入云端池，
不抽到未映射声线、也不再用任何单声线兜底。F65 AC2 的原缺口据此关闭（待 reviewer 按
本 RFC 更新后的口径复核）。

**2026-12-18 CR-027（声线映射改由部署环境提供）**：源码不再写死 10 个真实 `S_` 值，
删除 `SEED_TTS_VOICE_MAP`；`VOLC_TTS_VOICE_IDS` 按 `vpack-01`…`vpack-10` 顺序逗号分隔
提供 10 个互异非空值，由 `volcTtsVoiceMap(env)` 运行时解析。缺失 / 数量不对 / 空项 /
重复时 `isVoiceTtsConfigured` 为 false、云端路由 503 并回退浏览器语音，不用单声线给
8 席同一兜底。详见 §3 / §7。

## 2. 边界与非目标

- 不改 `src/engine/`、事件流、`GameState`、投影、复盘、LLM prompt、`src/shared/` 或
  客户端 `{ seq }` 请求契约；不新增游戏事件/动作。
- 不改播放队列、VoiceGate/TurnGate、15 秒心跳、`off` 与「TTS 失败先回退浏览器语音、
  浏览器语音失败才 off」的现有回退链。
- 不改 `voiceSynthesisRequest` 的可见性校验、`voiceDirection` 或客户端契约；`vpack` 每局
  的确定性抽样算法保留，但选择池只能是 `volcTtsVoicePool(env)` 的 10 条已映射声线。
  旧 12 档人格声线、未映射单声线兜底与本地 sidecar 已按 CR-028 删除。
- **不做** 20 条全量 `vpack` → Seed 声线映射：只映射已复刻成功的 10 条
  （`vpack-01`…`vpack-10`）；`vpack-11`…`vpack-20` 保留为声线包来源数据，不参与运行时
  抽样；**不做** 参考音频上传，也不把 `audio/` / `voice-pack/` 的任何字节发送到云端。
- 不新增 HTTP 端点、不新增依赖、不把 API key 下发给浏览器、不写日志。
- 本轮**云端是唯一 TTS 引擎**；无 key / 声线配置非法 / 声线包不可用都 fail-safe 到
  `voiceTts=false`、路由 503，客户端回退浏览器语音。不保留本地引擎，也不新增单声线兜底。

## 3. 环境变量与启用判定

所有变量只由服务端读取（`src/server/voice/`）。`.env.example` 给出示例，仓库不写入
真实 key。CR-028 起不再有任何本地 provider 或本地 sidecar 环境变量。

| 变量 | 必需 | 默认 | 含义 |
|---|---|---|---|
| `VOLC_TTS_API_KEY` | 云端必需 | — | 火山引擎 API Key；只放 `X-Api-Key` 请求头，**不**进 URL、body、返回值、日志或错误消息 |
| `VOLC_TTS_MODEL` | 否 | `doubao-seed-tts-3.0` | 请求体的 `model_id` |
| `VOLC_TTS_VOICE_IDS` | 云端必需 | — | 逗号分隔的 10 个 Seed 声线 ID，按 `vpack-01`…`vpack-10` 顺序一一对应；必须恰好 10 个互异非空值。`volcTtsVoiceMap(env)` / `volcTtsVoicePool(env)` 运行时解析，真实 `S_` 值不入源码；缺省 / 数量不对 / 空项 / 重复 → 云端 TTS 不可用（`isVoiceTtsConfigured` false、路由 503、浏览器回退），不以任何单声线兜底 |
| `HOWL_TTS_TIMEOUT_MS` | 否 | `30000` | 云端请求超时（毫秒）；超时返回 `TTS_TIMEOUT` |

2026-12-18 CR-027 起 `vpack-01`…`vpack-10` 的 10 个 Seed 声线 ID 由本机 `.env` 的
`VOLC_TTS_VOICE_IDS` 提供（按顺序）；`.env.example` 只放占位示例，真实值不入库。
CR-028 起旧单声线兜底与旧 12 档人格 voice id 的兼容路径已删除：只有映射内
`vpack-01`…`vpack-10` 可以解析出云端声线，未映射 voiceId 一律 `undefined`。

启用判定没有选择顺序：`isVoiceTtsConfigured(env)` 当且仅当
`VOLC_TTS_API_KEY` 非空（trim 后）且 `volcTtsVoiceMap(env)` 合法（恰好 10 条互异非空）。
此外 `GET /api/games/:id` 的 `voiceTts` 还要求 `buildApp` 时内置声线包加载成功。
任一条件不满足都 `voiceTts=false`、两条合成路由 503 `TTS_UNAVAILABLE` 且不发 fetch，
客户端回退浏览器语音。`synthesizeVoice(request, options)` 的签名、`TtsRequest`、
`TtsResult` 和 `VoiceTtsCache` 形状不变。

## 4. 官方 API 契约

依据：[单向流式语音合成（HTTP）· 豆包语音 · 火山引擎](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh)
（2026-12-17 读取；`X-Api-Key`、`voice_settings.instructions`、`output_format`、
JSONL `ready`/`audio`/`final` 的定义均以官方文档为准）。

```http
POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming
Content-Type: application/json
X-Api-Key: <VOLC_TTS_API_KEY>
```

- `{voice_id}` 是**解析后的 Seed 声线 ID**（来自 `VOLC_TTS_VOICE_IDS` 经
  `volcTtsVoiceMap(env)` 解析的 `vpack-01`…`vpack-10` 顺序映射），经
  `encodeURIComponent` 作为单段路径；不是 `vpack-01`，也不是任何用户输入。未映射
  voiceId 一律 `undefined`（CR-028 已删除旧的单声线兼容兜底）。
- `header` 字段名按官方文档为 `X-Api-Key`（不是 `Authorization: Bearer`）；
  `Content-Type: application/json`。可选 `X-Request-Id` 本轮不传。
- 请求体字段**严格**如下（不额外传 `language_code`、`session_id` 等）：

```json
{
  "text": "<voiceSynthesisRequest 给出的台词原文>",
  "model_id": "doubao-seed-tts-3.0",
  "voice_settings": { "instructions": ["<voiceDirection 的 instruction>"] },
  "output_format": { "format": "mp3", "sample_rate": 24000, "bit_rate": 64000 },
  "enable_subtitle": false
}
```

- `model_id` 取 `VOLC_TTS_MODEL`，空则用官方默认 `doubao-seed-tts-3.0`；只用一个整句
  HTTP 请求（官方单向流式），不新做客户端流式播放或字幕。
- 响应是 `200 text/plain; charset=utf-8` 的 JSONL（不是音频 Content-Type）。成功时
  `TtsResult.contentType` 固定为 `audio/mpeg`（请求的 mp3），不是上游 `text/plain`。
- 官方事件：`ready`（会话就绪，可忽略）、`audio`（`audio` 字段为 base64 分片）、
  `final`（`is_final` / `reason: TTS_STREAM_FINAL_REASON_CLOSED`）、可选
  `alignment`（本轮 `enable_subtitle:false`，不请求）、`error`（错误）。遇到未知事件
  忽略以兼容将来新增字段。
- 官方实测 9 字台词整条 0.85s、首音 0.84s、音频 2.064s（用户 2026-12-17 提供）；
  本轮不把时延写死为自动门槛，只把「能解析流、成功 200」纳入测试。

## 5. 流式解析、超时与错误

新增 `src/server/voice/volc-tts.ts`：

- 用 `response.body?.getReader()` + `TextDecoder(…, { stream: true })` **逐块读**，
  自持行缓冲按 `\n` 拆 JSONL；必须处理一个 chunk 里的半行、多个事件及多字节字符。
  流结束时空缓冲若还有非空行也要解析。
- 对每个 `event === "audio"`：校验 `audio` 是 string、清理空白后合法 base64（允许
  无 padding），用 `Buffer.from(value, 'base64')` 解码，**按到达顺序**追加；
  不能只取最后一片，也不能把分片当完整文件。
- `ready` 忽略；`final` 置「已终结」标志；`event === "error"` → `TTS_ERROR`。
  解析不是 JSON、结构不符、base64 非法、流结束没有 `final` 或总音频为 0 →
  一律 `{ ok: false, code: 'TTS_ERROR' }`，不返回半截音频。
- 非 2xx → `TTS_ERROR`（消息只带状态码，不带响应体）；`fetch` 抛普通网络错误 →
  `TTS_UNAVAILABLE`；超时（`AbortSignal.timeout(timeoutMs)` 导致的
  `TimeoutError` / `AbortError`，包含读体时被中断）→ `TTS_TIMEOUT`。
- 不把云端 `error` 事件的 `message`、响应体或异常细节回给路由/客户端：
  `synthesizeVoice` 只生成固定的脱敏消息，路由继续对所有失败回 `503` +
  `{ error: result.code }`，客户端走现有「浏览器语音 → off」链。失败不改事件流/状态。
- 超时默认 30 秒，可用 `HOWL_TTS_TIMEOUT_MS` 覆盖；只用于云端请求。测试注入
  `fetchImpl` 与 `timeoutMs`，不发真实网络请求。
- 不引入新依赖：`TextDecoder`、`ReadableStream`、`Buffer`、`AbortSignal.timeout`
  都是当前 Node 运行时已有能力。

## 6. 缓存与安全

- 复用 `createVoiceTtsCache()`（最多 64 条；无 key 的模块级缓存没有新增）。缓存命中
  只在成功后写入，失败不入缓存。
- 缓存键为 `volc\n<base>\n<model>\n<解析后声线>\n<voiceId>\n<instruction>\n<text>`；
  换模型/声线/instruction/text 不会互相命中；CR-028 后没有本地缓存键。
- `VOLC_TTS_API_KEY` 只在服务端从环境变量读，只放 `X-Api-Key`；**不**写入
  `console`、错误 `message`、`TtsResult`、缓存键、请求 URL/body 或任何响应头。
  非 2xx 不读取/回传响应体；`error` 事件不带上游 message。
- `src/shared`、`src/client` 不认识任何 TTS 配置 / `voice.cn-beijing.volces.com`；
  `dist/client` 的构建扫描也不含这些串与密钥。`SEC-8` 锁定该边界。
- 路由原有鉴权、只允许 `SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` /
  `WOLF_CHAT_POSTED` 且对当前玩家可见、玩家自己的发言不播、403/404/400 均不变；
  仍然只把服务端生成的事件文本交给 provider，不接受客户端文本。
- RUL-21/RUL-24 不变：音频不进事件流/LLM/客户端；参考音频、转写、清单与 WAV
  不上传云端，云端只收台词文本、Seed 声线 ID 与 `voiceDirection` 指令。

## 7. 声线选择：env 配置的 10 条复刻声线，云端 10 抽 8（CR-025 §9 / CR-027 / CR-028）

2026-12-18 用户确认 10 条 Seed TTS 3.0 `voice_clone` 全部成功（HTTP 200、status 2、
model_type 5），并决定「总共 10 条云端声线，每局 8 AI 抽 8 不重复」；首次落地把 10 个
真实 `S_` 值写在 `SEED_TTS_VOICE_MAP` 里。按用户 2026-12-18 决定（CR-027），**真实
`S_` 值迁到本机 `.env` 的 `VOLC_TTS_VOICE_IDS`**，源码删除 `SEED_TTS_VOICE_MAP`，只
保留 `SEED_TTS_MAPPED_VOICE_IDS` 这个 `vpack-01`…`vpack-10` 逻辑池。CR-028 删除本地
TTS 后，这 10 条映射声线仍是唯一的云端声线来源。

`VOLC_TTS_VOICE_IDS` 的格式：

- 逗号分隔，**按 `vpack-01`…`vpack-10` 顺序**一一对应；必须恰好 10 个互异非空值
  （每项去两端空白后比较）。`.env.example` 用 `S_YOUR_VOICE_01`…`S_YOUR_VOICE_10`
  占位示例，不写真实 ID；真实列表只在本机 `.env`（gitignored），不入库。
- `volcTtsVoiceConfig(env)` / `volcTtsVoiceMap(env)` 运行时解析。缺省（未设或 trim 后为空）
  → `missing`；按逗号切分后不是 10 项（不足或超过）→ `count`；任一项 trim 后为空 →
  `empty`；trim 后有重复 → `duplicate`。合法时按顺序得到 `vpack-NN → S_*` map；
  `volcTtsVoiceMap(env)` 在四种失败下均为 `null`。
- `volcTtsVoicePool(env)` 仅在 map 合法时返回 `SEED_TTS_MAPPED_VOICE_IDS` 逻辑池，否则
  `null`。`routes/games.ts` 的 `/voice/synthesize` 与 `/voice/postmortem` 都使用它：
  `voicePack === null || voicePool === null || !isVoiceTtsConfigured(env)` → 返回 503
  `TTS_UNAVAILABLE`（消息「云端语音引擎未配置或声线数据不可用，已回退文字」），且
  **不发 fetch**。`GET /api/games/:id` 的 `voiceTts = voicePack !== null && isVoiceTtsConfigured(env)`：
  无 API key、10 条列表非法或声线包不可用时为 false，客户端走浏览器语音回退。
  **绝不以任何单声线给 8 席同一兜底**。
- `resolveSeedTtsVoiceId(voiceId, env)`：只查 `volcTtsVoiceMap(env)`；命中返回。任何
  未映射 voiceId（`vpack-11`…`vpack-20`、旧 `voice-<persona>` 或其他值）返回
  `undefined`。CR-028 已删除旧的单声线兜底；没有 map 时 `vpack-01`…`vpack-10` 也返回
  `undefined`，不会落到同一单声线。
- `synthesizeVoice` / `synthesizeSeedTts` 在 `isVoiceTtsConfigured` 为 false（缺 key 或
  map 非法）时前置返回 `TTS_UNAVAILABLE`（同样不发 fetch，不使用缓存）。缓存键包含
  provider/model/解析后的 Seed 声线/voiceId/instruction/text；换 env 映射会换 key。
- 路由仍按 RFC-029 用 `voiceIdForSeatInGame(voicePack, state, seat, voicePool)` 得到
  本局该 AI 的 `vpack-NN`，作为 `voiceSynthesisRequest` 的 `voiceId` / 传给
  `synthesizeVoice` 的 `request.voiceId`。`availableIds` 现为必填，**云端每局只从这
  10 条里抽 8 条互异**（同局固定、下一局可换），不会抽到 `vpack-11`…`vpack-20`。
- 映射只从服务端 env 读取、不读客户端/事件文本、不依赖角色/人格（保持 RFC-029 的
  「不泄身份」）；换 env 需重启服务进程才生效。测试只用 10 个互异 `S_TEST_*` fixture
  经显式 env 注入，不 import 任何真实 `S_` 值；覆盖缺省 / 9 条 / 11 条 / 空项 / 重复 /
  trim / 顺序映射。多个 `gameId` 下 8 个 `vpack` 互异且都在 10 条内，映射后的 8 个
  `S_` 声线也互异；同局重复调用 / 克隆重放稳定、跨局可换。
- 本轮验收：**F65 AC2 的「8 个 AI 彼此可区分的声线」原缺口关闭**（实现与测试已补齐，
  待 reviewer 按更新后的口径复核）。云端是唯一 TTS 引擎；旧 12 档人格声线与本地
  fallback 已删除。

## 8. 测试计划

对应 `TEST-STRATEGY.md` 的 `## RFC-030`（先写计划、后写实现）。测试不发真实网络、
不用真实 key，全部注入 `fetchImpl` / fake `Response`（`ReadableStream`）并在
`afterEach` 里 `vi.unstubAllEnvs` / `vi.unstubAllGlobals`。

- **启用判定**：`tests/server/voice-tts.test.ts`：`isVoiceTtsConfigured(env)` 只在
  `VOLC_TTS_API_KEY` 非空且 `VOLC_TTS_VOICE_IDS` 合法时为 true；缺 key、缺列表、
  列表非法都 false 且 `synthesizeVoice` 不发 fetch；`tests/server/voice-synth-route.test.ts`：
  云端配置下 `GET /api/games/:id` 的 `voiceTts:true`；无 API key 或列表缺省/格式错/重复时
  `voiceTts:false`、POST 503 `TTS_UNAVAILABLE` 且不发 fetch。`resolveTtsProvider` 与本地
  provider 分支已删除，不再有本地环境变量测试。
- **请求与 JSONL**：`tests/server/voice-seed-tts.test.ts`：断言 URL 用解析后的
  voice_id、`X-Api-Key` 来自 env、body 严格含 5 个字段及固定 `output_format`；
  fake `ReadableStream` 把一行 JSON 拆在多个 chunk（含多字节字符）、一次 chunk
  多行；`ready` + 两片 base64 `audio` + `final` 得到按序拼接字节、`contentType:
  'audio/mpeg'`；`alignment` 忽略；无 `final`、空 audio、坏 JSON、非法 base64、
  `error` 事件均 `TTS_ERROR`；非 2xx `TTS_ERROR`；网络错 `TTS_UNAVAILABLE`；
  `AbortSignal` 超时 `TTS_TIMEOUT`。未映射 voiceId（例如 `vpack-11`）返回
  `TTS_UNAVAILABLE` 且 0 fetch。
- **缓存**：同请求第二次不发 fetch；改 instruction / text 再次发 fetch；失败不缓存；
  缓存键按云端 model / 声线 / voiceId / instruction / text 区分。
- **路由**：`tests/server/voice-synth-route.test.ts`：云端配置下
  `POST /api/games/:id/voice/synthesize` 200 且 `content-type: audio/mpeg`；
  503 `TTS_TIMEOUT` / 错误路径仍走回退；403/404/400 既有校验与 `voiceTts` 随云端配置为
  true。`tests/server/voice-pack-route.test.ts`：坏包时 `voiceTts:false`、合成 503 不发
  fetch；有效包 8 席请求 URL 为 8 个互异 `S_TEST_*`，且正好等于 10 条池的抽样映射。
- **安全**：`tests/security/voice-isolation.test.ts` 扫 client/shared 不含
  `VOLC_TTS_*` / volces 域名；结果消息与 `JSON.stringify(result)` 不含 key；
  `console.*` 未被调用；`dist/client` 扫描（`tests/meta/build.test.ts`）增加
  `VOLC_TTS_API_KEY` / `voice.cn-beijing.volces.com` 标记（若本轮跑 meta）。
  同文件锁 CR-028：`services/voice` 无本地 sidecar/venv/模型、`package.json` 无
  `voice:*` 脚本、src 不认旧本地环境变量与单声线变量。
- **10 条 env 声线映射与 10 抽 8**：`tests/helpers/voice-seed-env.ts` 提供 10 个互异
  `S_TEST_*` fixture（按 `vpack-01`..`vpack-10`）；`tests/server/voice-seed-tts.test.ts`
  用显式 env 注入断言：`volcTtsVoiceMap(env)` 顺序映射、trim、
  `SEED_TTS_MAPPED_VOICE_IDS` 固定逻辑池；缺省 / 9 条 / 11 条 / 空项 / 重复分别得到
  `missing` / `count` / `empty` / `duplicate`，map 与 pool 为 null；
  `resolveSeedTtsVoiceId` 用 env map，未映射 voiceId 返回 undefined；
  map 非法时 `isVoiceTtsConfigured=false`、`synthesizeVoice` 返回 `TTS_UNAVAILABLE` 且
  不发 fetch；多个 `gameId` 下 `voiceAssignmentsForGame(pack, state, volcTtsVoicePool(env))`
  的 8 席 `vpack` 互异且都在 10 条内，映射后的 8 个 `S_TEST_*` 互异、同局稳定。
  `tests/server/voice-synth-route.test.ts` / `voice-postmortem-route.test.ts` /
  `voice-pack-route.test.ts` 捕云端 8 席请求 URL，断言是 8 个互异映射声线且路由确实用了
  10 条池；缺省 / 格式错 / 重复 → 503 `TTS_UNAVAILABLE` 且 `GET /api/games/:id` 的
  `voiceTts=false`。

## 9. 验收标准

1. **云端启用判定**：`VOLC_TTS_API_KEY` 非空且 `VOLC_TTS_VOICE_IDS` 合法（恰好 10 个
   互异非空值）时 `isVoiceTtsConfigured` 为 true；`GET /api/games/:id` 的 `voiceTts`
   还要求声线包加载成功。无 API key、列表非法或声线包不可用一律 `voiceTts=false`，
   两条合成路由返回 503 `TTS_UNAVAILABLE` 且不发 fetch，客户端回退浏览器语音。旧的本地
   provider / 单声线环境变量不存在，无法把引擎重新打开。`HOWL_TTS_TIMEOUT_MS` 仍控制
   云端超时。
2. **官方契约**：云端请求是
   `POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice}/streaming`，
   带 `X-Api-Key`；body 恰好是 §4 的 `text`、`model_id`、`voice_settings.instructions`
   （`[instruction]`）、`output_format`（mp3 / 24000 / 64000）与
   `enable_subtitle:false`；`VOLC_TTS_MODEL` 空时默认 `doubao-seed-tts-3.0`。
3. **JSONL 流式拼接**：从 `Response.body` 逐块按行解析 JSONL，忽略 `ready`/
   `alignment`，把每个 `audio` base64 分片按序解码拼接；收到 `final` 且音频非空时
   返回现有 `TtsResult` 成功形状，`contentType === 'audio/mpeg'`，字节等于各分片
   解码后顺序拼接。
4. **错误/超时/503**：非 2xx、`error` 事件、坏 JSON、非法 base64、无 `final`、
   空音频均返回 `TTS_ERROR`；网络错误返回 `TTS_UNAVAILABLE`；超时返回
   `TTS_TIMEOUT`；路由对失败回 503，且不改事件流/状态、不破客户端回退链。
5. **缓存**：成功的相同 provider/voice/model/instruction/text 第二次命中缓存，
   不发 fetch；换 instruction / text 会重新请求；失败不缓存。
6. **安全**：`VOLC_TTS_API_KEY` 不进 URL、body、缓存键、`TtsResult` message、日志或
   错误响应；`src/shared`、`src/client` 与 `dist/client` 无 `VOLC_TTS_*` /
   volces URL；非 2xx 不回传响应体；`SEC-8` 成立。
7. **声线选择（env 配置的 10 条声线，10 抽 8）**：`SEED_TTS_MAPPED_VOICE_IDS` 仍是
   固定的 `vpack-01`…`vpack-10` 逻辑池；`S_` 值不在源码中，改由 `VOLC_TTS_VOICE_IDS`
   提供：逗号分隔、按 `vpack-01`…`vpack-10` 顺序、必须恰好 10 个互异非空值。
   `volcTtsVoiceConfig(env)` / `volcTtsVoiceMap(env)` 运行时解析成 vpack→Seed map，
   `volcTtsVoicePool(env)` 只在 map 合法时返回逻辑池；缺省、数量不足/超过、空项、重复
   → map/pool 为 null，`isVoiceTtsConfigured` 为 false，云端路由（含赛后）返回 503
   `TTS_UNAVAILABLE` 且不发 fetch，客户端走浏览器语音回退。云端每局只从这 10 条中抽
   8 条互异，同局稳定；不抽 `vpack-11`…`vpack-20`。`resolveSeedTtsVoiceId` 只做
   env 映射；未映射返回 `undefined` → `TTS_UNAVAILABLE`（无单声线兜底）。映射后的
   8 个 `S_` 声线互异且均属于 env 这 10 条（测试用 10 个互异 `S_TEST_*` fixture）；
   F65 AC2 的原缺口关闭。
8. **本地 TTS 已按 CR-028 删除**：`services/voice` 下不存在 `server.py`、`mlx_server.py`、
   `requirements*.txt`、`download_model.py`、`prepare_references.py`、`reference_lookup.py`、
   `references/`、`.venv*`、`CosyVoice/`、`models/`；`package.json` 无 `voice:sidecar` /
   `voice:sidecar:pytorch` / `voice:references`；`src` 无旧本地 provider 环境变量、无本地
   合成分支、无 `audio/wav` 本地路径；e2e 用内嵌静音 WAV 夹具，不读任何本地模型样本。
   `audio/`、`voice-pack/`（20 条）与离线 `prepare_voice_pack.py` / `transcribe_voice.py`
   保留且不成为运行时依赖。
9. **文档与状态同步**：PRD v0.17（FR-44/49/50、D58/D59/D61、新增 D62）、FEATURES
   v1.11（F65、F60 AC5）、RULES v1.19（RUL-24）、RFC-027、RFC-029、RFC-030、RFC-031、
   `RFCS.md` 与 TEST-STRATEGY v1.51 均为「云端唯一 TTS 引擎，无 key / 非法配置 → 浏览器
   语音回退」口径；`reviews/` 不改，未启动独立评审；RFC-027 / 029 / 030 / 031 因 CR-028
   的 AC 变化 `Reviewed → Spec changed → Implemented`（待复核）。

## 10. 假设与开放问题

| ID | 假设/问题 | 本轮采用 |
|---|---|---|
| Q-030-1 | 20 条 `vpack-NN` 到 Seed TTS 3.0 官方声线 ID 的映射从哪来？ | **已解决（2026-12-18）**：10 条复刻声线全部成功并映射 `vpack-01`…`vpack-10` → `S_*`；用户决定云端总共 10 条、每局 8 AI 抽 8 不重复，`SEED_TTS_MAPPED_VOICE_IDS` 限定云端池；CR-027 起 `S_` 值由 `.env` 的 `VOLC_TTS_VOICE_IDS` 提供；CR-028 删除本地 fallback，只保留云端 10 抽 8 |
| Q-030-2 | 本地 MLX fallback 怎么显式选？ | **已解决（CR-028，2026-12-18）**：用户确认不再依赖本地模型，本地 fallback / sidecar / 模型与旧本地环境变量全部删除；不存在本地 provider 选择，云端是唯一引擎 |
| Q-030-3 | `instruction` 怎么传给云端？ | **(assumption)** 按官方 `voice_settings.instructions: [request.instruction]` 传（`voiceDirection` 只读该发言者自己的结构化 claim/phase；不读取他人内心），空 instruction 也传 `[""]`；不新增字段 |
| Q-030-4 | 是否把文本切成多请求/用 WebSocket 双向流？ | **不做**：按用户给定已验证的官方单向 HTTP 流式接口，一次完整文本提交，读 JSONL 音频分片；不新增 WebSocket/客户端流式 |
| Q-030-5 | 云端失败的 error 事件 message 怎么展示？ | **不回传**：统一 `TTS_ERROR` 脱敏消息 + 503，客户端走既有回退；防止上游响应体/密钥/内部细节泄漏 |

## 11. 依据

- `changes/CHANGE-REQUEST-025.md`（2026-12-17 已接受；2026-12-18 §9 后续）、
  `changes/CHANGE-REQUEST-027.md`（2026-12-18 Accepted）、
  `changes/CHANGE-REQUEST-028.md`（2026-12-18 Accepted，删除本地 TTS）；
  `PRD.md` FR-44 / FR-49 / FR-50 / D55 / D57 / D58 / D59 / D61 / D62（v0.17）；
  `FEATURES.md` F60 AC5 / F65（v1.11）；`RULES.md` SEC-8 / RUL-21 / RUL-24（v1.19）。
- 官方文档：[单向流式语音合成（HTTP）](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh)
  （请求头 `X-Api-Key`、body 字段、JSONL `ready`/`audio`/`final`/`error`）。
- RFC-025 §4.1 播放与回退链；RFC-027 §3.4 的合成入口；RFC-029 §4.1 的 vpack 抽样；
  `src/server/voice/tts.ts` 的 `TtsRequest` / `TtsResult` / 缓存形状；
  `src/server/routes/games.ts` 的 `POST /api/games/:id/voice/synthesize`。

## 12. Implementation Notes

> 以下为按日期保留的历史实现记录；其中涉及本地 TTS、本地 sidecar、20 抽 8 fallback 或旧单声线兜底的描述均已被 **CR-028（2026-12-18）** 取代。现行规格以本文件顶部规范小节与 CR-028 Implementation Notes 为准。

### 2026-12-17 实现（CR-025；Status → Implemented，待 reviewer）

- 新增 `src/server/voice/volc-tts.ts`：`SEED_TTS_BASE_URL` / `SEED_TTS_DEFAULT_MODEL` /
  `SEED_TTS_OUTPUT_FORMAT`、`seedTtsModel`、`seedTtsRequestBody`、
  `resolveSeedTtsVoiceId`（可注入映射用于测试）、
  `readSeedTtsAudioStream`（reader + `TextDecoder(stream)` + 行缓冲、base64 解码、
  按序拼接）与 `synthesizeSeedTts`。`SEED_TTS_VOICE_MAP` 为空并带 TODO。
- 修改 `src/server/voice/tts.ts`：新增 `resolveTtsProvider` / `TtsProvider`；默认按
  `VOLC_TTS_API_KEY` 选 `volc`，`HOWL_TTS_PROVIDER=local` 显式选本地，保留无 key 的旧
  `HOWL_TTS_URL` / `HOWL_TTS_ENABLED` 路径；`isVoiceTtsConfigured` 用同一选择；缓存键按
  provider/model/解析后声线/`voiceId`/instruction/text 分键；`synthesizeVoice` 签名、
  `TtsRequest` / `TtsResult` / `VoiceTtsCache` 形状不变。`synthesizeLocalVoice` 是原
  sidecar 代码的搬迁（行为不变）。
- `src/server/routes/games.ts`：只更新过期注释为云端口径，鉴权/可见性/503 与
  `content-type` 返回逻辑未改。
- 测试：新增 `tests/server/voice-seed-tts.test.ts`（13 tests：请求契约、URL/头/body、
  分块 JSONL、拼接、content-type、错误、超时、缓存、key 隔离、映射缺口）；更新
  `tests/server/voice-tts.test.ts`（provider 选择 + 共存 key 时默认云端 2 tests）、
  `tests/server/voice-synth-route.test.ts`（云端路由 200 `audio/mpeg` + 缓存、503
  `TTS_TIMEOUT`；本地旧测试显式 `HOWL_TTS_PROVIDER=local`）、
  `tests/server/voice-pack-route.test.ts`（本地回归显式 provider）、
  `tests/security/voice-isolation.test.ts`（shared/client 扫 `VOLC_TTS` / volces 域名）、
  `tests/meta/build.test.ts`（dist/client markers 加 `VOLC_TTS_API_KEY` /
  `voice.cn-beijing.volces.com`）。
- 文档：`TEST-STRATEGY.md` v1.47（先写 `## RFC-030` 9 行计划，实现后回填 existing）、
  PRD v0.13、FEATURES v1.7、RULES v1.16（新增 SEC-8、RUL-24 云端口径）、RFC-027 /
  RFC-029、RFCS v2.260、`changes/CHANGE-REQUEST-025.md`、`.env.example` 与
  `services/voice/README.md`。未改 `reviews/`，未启动独立评审。

**历史记录：2026-12-17 当时未完成缺口（2026-12-18 CR-025 §9 已关闭，见下）**：20 条
`vpack-NN` → Seed TTS 3.0 声线 ID 映射当时未获提供；
`SEED_TTS_VOICE_MAP` 为空，全部 `vpack` 回退 `VOLC_TTS_VOICE_ID` 同一单声线。F65 AC2
「8 个 AI 彼此可区分的声线」**尚未验收**；本轮 AC7 只验证「可注入映射优先 + 未映射
单声线兜底 + 缺口显式」，不是 20 条不同声线。后续需补 20 条映射、更新表并新增 8 席
互异断言。

**验证（2026-12-17，本机实跑）**：

- `pnpm typecheck` → exit 0；`pnpm lint` → exit 0；`pnpm format:check` → exit 0。
- `pnpm exec vitest run --project unit --project client --maxWorkers=2` → **135 files /
  1342 tests passed**（改前 134 / 1325；新增 1 文件与 17 条）。
- `pnpm exec vitest run --project meta` → **9 files / 50 tests passed**（含 `pnpm build`
  与 dist/client 扫描、`pnpm lint` / `pnpm format:check` 子检查）。
- 定向：`voice-seed-tts.test.ts` + `voice-tts.test.ts` + `voice-synth-route.test.ts` +
  `voice-isolation.test.ts` → 4 files / 30 tests passed；`voice-pack-route.test.ts` 等
  3 files / 19 tests passed。
- **真实小范围冒烟（1 条，非自动门禁、不输出 key）**：用本机 `.env` 配置调
  `synthesizeVoice({ text: '我是二号，请听我说。', voiceId: 'vpack-01', instruction: '自然陈述，语速中等，吐字清楚。' })` → `ok:true`,
  `contentType:'audio/mpeg'`、**18285 bytes**、前 3 字节 `49 44 33`（ID3）、约
  **808ms**。该条真实请求验证了官方 JSONL 流在 `Response.body` 的读取与拼接路径；
  不把时延作为自动门槛，未把 key 写入仓库/输出/日志。
- `python3 .dsh/skills/manage-changes/scripts/trace-check.py .` → **0 failure(s)**、
  15 warning(s)（既有 F3…F60 拆分告警 + 新增 F65 三分 + RFC-030 Implemented 未评审；
  未启动评审）。未跑 e2e / selfplay（本次无客户端/引擎改动）。

### 2026-12-18 CR-025 §9 后续：10 条复刻声线映射补齐，云端改 10 抽 8（Status → Implemented，待 reviewer）

- **用户决定**：10 条 Seed TTS 3.0 复刻声线全部成功（`voice_clone` HTTP 200、status 2、
  model_type 5）；「总共 10 条云端声线，每局 8 AI 抽 8 不重复」。
  `SEED_TTS_VOICE_MAP` 填入 `vpack-01`…`vpack-10` → 10 个 `S_` 声线（表见 §7），并新增
  `SEED_TTS_MAPPED_VOICE_IDS` 作为云端声线池。
- **代码**：`src/server/voice/volc-tts.ts` 填入 10 条映射与
  `SEED_TTS_MAPPED_VOICE_IDS`（静态只读，值互异）；`src/server/voice/voice-pack.ts` 的
  `voiceAssignmentsForGame` / `voiceIdForSeatInGame` 增加可选 `availableIds` 池参数
  （不传默认 20 条）；`src/server/routes/games.ts` 在 `resolveTtsProvider() === 'volc'`
  时传 `SEED_TTS_MAPPED_VOICE_IDS`，本地 fallback 不传仍用 20 条；用同一
  `voiceProvider` 取代 `isVoiceTtsConfigured()`，行为不变。
- **测试**：`tests/server/voice-seed-tts.test.ts` 删除「映射表为空」旧断言，新增 3 tests：
  精确 10 条映射 + 10 个 `S_` 互异、云端 60 个 `gameId` 的 8 席 `vpack` 互异且都在 10 条
  内、映射后 8 个 `S_` 声线互异、同局重放/克隆稳定、跨局可换；本地默认仍 20 条包抽 8。
  `tests/server/voice-pack-route.test.ts` 新增云端 8 席整路由测试：8 个请求的 Seed
  voice ID 互异且都属于映射 10 条、不等于 `VOLC_TTS_VOICE_ID`，并选一个 20 条池会抽到
  未映射 `vpack` 的 `gameId`，证明路由确实传了 10 条池。`voice-synth-route.test.ts` /
  `voice-tts.test.ts` 的旧单声线 URL 期望改为映射后的 `S_` 声线。
- **文档与状态**：PRD v0.14（FR-49 / FR-50、D57 / D58、新增 D59）、FEATURES v1.8（F65
  AC2 / AC4）、RULES v1.17（RUL-24）、TEST-STRATEGY v1.48（AC 数不变 396 / 319 / 8）、
  RFC-027（仅指针）、RFC-029、RFC-030、RFCS v2.262、CR-025 §9、`.env.example`、
  `services/voice/README.md`。RFC-030 / RFC-029 的验收标准改变：先记 `Spec changed`，
  本轮实现后 Status → **Implemented**（待 reviewer）；RFC-027 的 AC 未变、保持
  Implemented。未改 `reviews/` 任何既有结论，未启动独立评审。
- **验证（2026-12-18 本机实跑）**：`pnpm typecheck` exit 0；`pnpm lint` exit 0；
  `pnpm format:check` exit 0；`pnpm test` → unit+client **135 files / 1345 tests passed**，
  meta **9 files / 50 tests passed**；`python3 .dsh/skills/manage-changes/scripts/trace-check.py .`
  → **0 failure(s) / 14 warning(s)**（既有跨 RFC 拆分与 F45 Could 延后 warning）。
- **真实 API 冒烟（2026-12-18，非自动门禁、不输出 key）**：
  `synthesizeSeedTts({ text: '你好，我是二号，请听我说完。', voiceId: 'vpack-02', instruction: '自然陈述，语速中等，吐字清楚。' })`
  → 上游 **HTTP 200**（请求 URL 的 voice = `S_HDSEHLzo2`，与映射一致）、`ok:true`、
  `contentType:'audio/mpeg'`、**24621 bytes**、前 3 字节 `49 44 33`（ID3）、**839ms**；
  结果不含 key，未把 key 写入输出。该次走了真实云端 provider（非 `VOLC_TTS_VOICE_ID`
  单声线兜底）。
- **本轮修改的文件**：`src/server/voice/volc-tts.ts`、`src/server/voice/voice-pack.ts`、
  `src/server/routes/games.ts`、`tests/server/voice-seed-tts.test.ts`、
  `tests/server/voice-tts.test.ts`、`tests/server/voice-synth-route.test.ts`、
  `tests/server/voice-pack-route.test.ts`、`PRD.md`、`FEATURES.md`、`RULES.md`、
  `TEST-STRATEGY.md`、`RFCs/RFC-027-ai-voice-persona-delivery.md`、
  `RFCs/RFC-029-voice-reference-profiles.md`、`RFCs/RFC-030-seed-tts-cloud-provider.md`、
  `RFCS.md`、`changes/CHANGE-REQUEST-025.md`、`.env.example`、`services/voice/README.md`；
  提交在 branch `main`（本次提交）。

## 13. CR-026 后续（2026-12-18 · 赛后拷问复用）

赛后拷问的 AI 问话与回答复用本 RFC 的 Seed TTS 3.0 provider、10 条声线映射、缓存与
503 脱敏；专用端点、snapshot 声线视图与客户端队列 / 回退由
[`RFC-031`](RFC-031-postmortem-cloud-voice.md) 定义与验收。**本 RFC 的 9 条 AC 与
`Reviewed` 状态不变**（此后 CR-027 起改记 `Spec changed`，见 §14）。

## 14. CR-027 后续（2026-12-18 · 声线映射由 `.env` 提供）

**用户决定（CR-027 Accepted）**：把 10 条 Seed TTS 声线 ID 从源码硬编码迁到 `.env` 的
`VOLC_TTS_VOICE_IDS`（逗号分隔、按 `vpack-01`…`vpack-10` 顺序、必须恰好 10 个互异非空值），
重整 `.env.example`；`.env` 不入库；保留 `VOLC_TTS_VOICE_ID` 未映射兜底语义。文档与 RFC
状态按 `/manage-changes` 处理，不启动 reviewer。

**代码**：

- `src/server/voice/volc-tts.ts`：删除 `SEED_TTS_VOICE_MAP` 与真实 `S_` 字面量；保留
  `SEED_TTS_MAPPED_VOICE_IDS` 逻辑池；新增 `volcTtsVoiceConfig` / `volcTtsVoiceMap` /
  `volcTtsVoicePool`（缺省 → `missing`、数量非 10 → `count`、空项 → `empty`、重复 →
  `duplicate`；失败返回 null）；`resolveSeedTtsVoiceId(voiceId, env)` 用 env map，
  `vpack-01`…`vpack-10` 在 map 非法时为 `undefined`（不落单声线），未映射 voiceId
  才走 `VOLC_TTS_VOICE_ID`；`synthesizeSeedTts` 对非法 map 前置 `TTS_UNAVAILABLE`。
- `src/server/voice/tts.ts`：`isVoiceTtsConfigured` 在 volc 时要求 map 合法；
  `synthesizeVoice` 在 volc map 非法时前置 `TTS_UNAVAILABLE`（不发 fetch / 不用缓存）。
- `src/server/routes/games.ts`：`/voice/synthesize` 与 `/voice/postmortem` 用
  `volcTtsVoicePool()`；volc 且 pool null → 503 `TTS_UNAVAILABLE`、不发 fetch；
  `voiceTts` 随 `isVoiceTtsConfigured` 为 false。postmortem 的
  `PostmortemVoiceInput.voicePool` 取代静态池 / provider 参数，非法时返回 503。
- `src/server/voice/postmortem.ts`：`PostmortemVoiceResult` 失败带 `status`；输入
  `voicePool?: readonly VoicePackId[] | null`（env 解析的池）。
- `tests/helpers/voice-seed-env.ts`（新）：10 个互异 `S_TEST_*` fixture；所有受影响测试
  显式注入，不 import/断言真实 `S_`；新增缺省 / 9 条 / 11 条 / 空项 / 重复 / trim /
  配置非法时 `isVoiceTtsConfigured=false` + route 503 不发 fetch 的回归锁。
- `.env.example`：重写为分区示例（LLM、演示模式、阶段时限含 sheriff / last-words、
  默认云端 Seed TTS（`VOLC_TTS_VOICE_IDS` 占位、顺序说明、失败语义）、本地 sidecar
  fallback（默认不启用）、诊断 / 端口、开发者离线参数）；不含真实 key / 真实 `S_`。
- `.env`（本机、gitignored）：加 `VOLC_TTS_VOICE_IDS` 10 条列表；未入库。
- `services/voice/README.md`：同步 `VOLC_TTS_VOICE_IDS` 口径。

**文档 / 状态**：PRD v0.16（新增 D61，FR-49/50/D59 补注）、FEATURES v1.10（F65 AC2）、
RULES v1.18（RUL-24）、TEST-STRATEGY v1.50（RFC-029/030/031 行补 env fixture / fail-safe）、
`changes/CHANGE-REQUEST-027.md`、`RFCS.md` v2.266（RFC-029/030/031 → `Spec changed`，
§8.144）。`reviews/` 未改，未启动独立评审。

**验证（2026-12-18 本机实跑）**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` exit 0；
`pnpm test` unit+client **138 files / 1378 tests passed**、meta **9 files / 50 tests passed**；
定向 e2e（postmortem / voice-tts / voice）**3 passed（42.0s）**；
`python3 .dsh/skills/manage-changes/scripts/trace-check.py .` → **0 FAIL / 15 WARN**
（既有跨 RFC 拆分与 F45 Could 延后 warning）；源码与 `.env` 更新后 tsx watch 重启了 dev 服务，
脚本局的 `GET /api/games/:id` 的 `voiceTts` 为 true（只核对布尔，不打印 key / 声线列表）；
`git ls-files .env` 为空。


## 15. CR-028 后续（2026-12-18 · 删除本地 TTS，云端唯一）

**用户决定（CR-028 Accepted）**：项目已不依赖本地语音模型，删除本地 CosyVoice sidecar、模型/虚拟环境、旧 12 档人格声线、单声线兜底与本地 TTS 环境变量/脚本；云端 Seed TTS 3.0 是唯一 TTS 引擎。保留 `audio/`、`voice-pack/`（20 条声线数据）与离线 `prepare_voice_pack.py` / `transcribe_voice.py`。

- `src/server/voice/tts.ts`：删除 `TtsProvider`、`resolveTtsProvider`、`synthesizeLocalVoice`、`localBaseUrl` 与本地缓存键；`isVoiceTtsConfigured(env)` = API key 非空 且 `volcTtsVoiceMap(env)` 合法；`synthesizeVoice` 只调 `synthesizeSeedTts`。
- `src/server/voice/volc-tts.ts`：`resolveSeedTtsVoiceId` 只查 env map，未映射/旧 persona 返回 `undefined`，不再读 `VOLC_TTS_VOICE_ID`；保留 `HOWL_TTS_TIMEOUT_MS`。
- `src/server/routes/games.ts`：`/voice/synthesize` 与 `/voice/postmortem` 在 `voicePack === null || voicePool === null || !isVoiceTtsConfigured()` 时 503 `TTS_UNAVAILABLE` 且 0 fetch；`GET /api/games/:id` 的 `voiceTts = voicePack !== null && isVoiceTtsConfigured()`；`postmortemVoiceRequest` 的 `voicePool` 必填且 voicePack null → 503。
- `src/server/voice/voice-pack.ts`：`availableIds` 必填，无 20 条默认池；`src/server/voice/profiles.ts` 与旧 `voice-<persona>` 路径删除；`src/server/voice/request.ts` 的 `packedVoiceId` 必填。
- 测试：`tests/server/voice-tts.test.ts` / `voice-seed-tts.test.ts` / `voice-synth-route.test.ts` / `voice-pack-route.test.ts` / `voice-postmortem-route.test.ts` / `voice-pack-selection.test.ts` 改云端-only，新增 fail-safe 与删除锁；`tests/meta/voice-pack-sidecar.test.ts` + probe 删除；`tests/security/voice-isolation.test.ts` 新增 CR-028 扫描（本地文件/脚本/环境变量/`audio/wav` 0 命中）；e2e `voice-tts.spec.ts` 改用内嵌静音 WAV。
- 文档与状态：PRD v0.17（新增 D62，FR-44/49/50、D55–D61 与 D58 删除口径）、FEATURES v1.11、RULES v1.19、RFC-027 / RFC-029 / RFC-031、RFC-030 §1–§11 / `TEST-STRATEGY` v1.51 / `RFCS.md` v2.268；RFC-027 / 029 / 030 / 031 按 CR-028 `Reviewed → Implemented`（待复核）；`reviews/` 未改，未启动独立评审。验证见 CR-028 §8 与 RFCS §8.146。
