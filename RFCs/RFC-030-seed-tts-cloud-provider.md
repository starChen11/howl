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

本 RFC 在服务端 `synthesizeVoice` 这条现有入口后面新增一个 provider：默认把
`{ text, voiceId, instruction }` 发往火山引擎 Seed TTS 3.0 的官方 HTTP 流式接口，
逐行读取 JSONL 的 `audio`（base64）分片、按到达顺序拼接为 MP3，返回现有
`TtsResult` 形状，成功时 `contentType` 固定为 `audio/mpeg`。台词文本、解析后的
Seed 声线 ID 与演绎指令会发往云端；参考音频、转写与清单仍只留在本地，不上传云端。

本地 MLX CosyVoice 3 sidecar 保留为**非默认 developer fallback**：只有显式选择本地
provider（或没配云端 key、沿用旧的 `HOWL_TTS_URL` 路径）时才调用，旧的
`POST /synthesize → audio/wav` 契约与测试保持。

**已知缺口（不假称验收）**：仓库没有 20 条 `vpack-NN` → Seed TTS 3.0 声线 ID 的映射。
本轮 `vpack` 抽样仍由 RFC-029 决定，但云端 provider 只能回退到 `VOLC_TTS_VOICE_ID`
这一条固定声线；因此 F65 AC2「8 个 AI 互异声线」**尚未完成**，`SEED_TTS_VOICE_MAP`
留空并带显眼 TODO。补齐 20 条映射是后续工作，不能把本 RFC 的完成当作 F65 全部通过。

## 2. 边界与非目标

- 不改 `src/engine/`、事件流、`GameState`、投影、复盘、LLM prompt、`src/shared/` 或
  客户端 `{ seq }` 请求契约；不新增游戏事件/动作。
- 不改播放队列、VoiceGate/TurnGate、15 秒心跳、`off` 与「TTS 失败先回退浏览器语音、
  浏览器语音失败才 off」的现有回退链。
- 不改 `voiceSynthesisRequest` 的可见性校验、`voiceDirection`、`vpack` 每局抽样或
  `voice-<persona>` 兼容档案。
- **不做** 20 条 `vpack` → Seed 声线映射（没有官方声线 ID 输入）；**不做**参考音频
  上传、云端声音复刻或把 `audio/` / `voice-pack/` 的任何字节发送到云端。
- 不新增 HTTP 端点、不新增依赖、不把 API key 下发给浏览器、不写日志。
- 本轮只把云端作为**默认 provider** 接通；本地 MLX 不是被删除，而是显式可选的
  developer fallback。缺少 `VOLC_TTS_API_KEY` 时，旧的本地配置仍可工作。

## 3. 环境变量与 provider 选择

所有变量只由服务端读取（`src/server/voice/`）。`.env.example` 给出示例，仓库不写入
真实 key。

| 变量 | 必需 | 默认 | 含义 |
|---|---|---|---|
| `VOLC_TTS_API_KEY` | 云端必需 | — | 火山引擎 API Key；只放 `X-Api-Key` 请求头，**不**进 URL、body、返回值、日志或错误消息 |
| `VOLC_TTS_MODEL` | 否 | `doubao-seed-tts-3.0` | 请求体的 `model_id` |
| `VOLC_TTS_VOICE_ID` | 否* | — | 目前唯一的云端声线；`vpack-NN` 没有映射时的固定兜底。缺它且没有映射 → `TTS_UNAVAILABLE` |
| `HOWL_TTS_PROVIDER` | 否 | 自动 | `volc` 强制云端（仍需 key）；`local` 强制本地 sidecar（即使同时有 key） |
| `HOWL_TTS_TIMEOUT_MS` | 否 | `30000` | 云端/本地共用；超时返回 `TTS_TIMEOUT` |
| `HOWL_TTS_URL` | 否 | `http://127.0.0.1:8765` | 旧本地 sidecar 地址；仅本地 provider 使用 |
| `HOWL_TTS_ENABLED` | 否 | — | `0/false/off` 关闭所有 TTS（含云端）；`1/true/on` 在无云端 key 时启用旧本地默认地址 |

\* 当前 `.env` 已给出 `VOLC_TTS_VOICE_ID=S_ZWdFHLzo2`；这个 ID 只是单声线兜底，不代表
20 条官方声线已可用。

选择顺序（`resolveTtsProvider(env)`，显式 `HOWL_TTS_PROVIDER` 优先）：

1. `HOWL_TTS_ENABLED=0/false/off` → 不配置任何 TTS（`null`）。
2. `HOWL_TTS_PROVIDER=local` → 本地 sidecar（默认地址或 `HOWL_TTS_URL`）。
3. `HOWL_TTS_PROVIDER=volc|seed|volcengine` → 仅当 `VOLC_TTS_API_KEY` 非空时云端，否则 `null`。
4. 未显式选择：`VOLC_TTS_API_KEY` 非空 → **云端（默认）**，即使旧 `HOWL_TTS_URL` 还在。
5. 否则沿用旧行为：`HOWL_TTS_URL` 非空或 `HOWL_TTS_ENABLED=1` → 本地；都不满足 → `null`。

`isVoiceTtsConfigured(env)` 等价于 `resolveTtsProvider(env) !== null`（因此云端配置也
会让 `GET /api/games/:id` 的 `voiceTts` 为 true）。`synthesizeVoice(request, options)`
的签名、`TtsRequest`、`TtsResult` 和 `VoiceTtsCache` 形状不变；新增的只有 provider
解析 helper 与云端实现模块。

## 4. 官方 API 契约

依据：[单向流式语音合成（HTTP）· 豆包语音 · 火山引擎](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh)
（2026-12-17 读取；`X-Api-Key`、`voice_settings.instructions`、`output_format`、
JSONL `ready`/`audio`/`final` 的定义均以官方文档为准）。

```http
POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming
Content-Type: application/json
X-Api-Key: <VOLC_TTS_API_KEY>
```

- `{voice_id}` 是**解析后的 Seed 声线 ID**（来自 `VOLC_TTS_VOICE_MAP` 的映射，或本轮
  的 `VOLC_TTS_VOICE_ID` 兜底），经 `encodeURIComponent` 作为单段路径；不是
  `vpack-01`，也不是任何用户输入。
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
- 超时默认 30 秒，可用 `HOWL_TTS_TIMEOUT_MS` 覆盖；云端与本地共用
  这个值。测试注入 `fetchImpl` 与 `timeoutMs`，不发真实网络请求。
- 不引入新依赖：`TextDecoder`、`ReadableStream`、`Buffer`、`AbortSignal.timeout`
  都是当前 Node 运行时已有能力。

## 6. 缓存与安全

- 复用 `createVoiceTtsCache()`（最多 64 条；无 key 的模块级缓存没有新增）。缓存命中
  只在成功后写入，失败不入缓存。
- 缓存键由 provider 分隔：本地 `local\n<base>\n<voiceId>\n<instruction>\n<text>`；
  云端 `volc\n<model>\n<解析后声线>\n<voiceId>\n<instruction>\n<text>`。切换 provider、
  换模型/声线/instruction/text 不会互相命中，也不覆盖旧本地缓存键的行为。
- `VOLC_TTS_API_KEY` 只在服务端从环境变量读，只放 `X-Api-Key`；**不**写入
  `console`、错误 `message`、`TtsResult`、缓存键、请求 URL/body 或任何响应头。
  非 2xx 不读取/回传响应体；`error` 事件不带上游 message。
- `src/shared`、`src/client` 不认识 `VOLC_TTS_*` / `HOWL_TTS_*` / `voice.cn-beijing.volces.com`；
  `dist/client` 的构建扫描也不含这些串与密钥。新增 `SEC-8` 锁定该边界。
- 路由原有鉴权、只允许 `SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` /
  `WOLF_CHAT_POSTED` 且对当前玩家可见、玩家自己的发言不播、403/404/400 均不变；
  仍然只把服务端生成的事件文本交给 provider，不接受客户端文本。
- RUL-21/RUL-24 不变：音频不进事件流/LLM/客户端；参考音频、转写、清单与 WAV
  不上传云端，云端只收台词文本、Seed 声线 ID 与 `voiceDirection` 指令。

## 7. 声线选择与已知缺口（未完成 F65 AC2）

路由仍按 RFC-029 用 `voiceIdForSeatInGame(voicePack, state, seat)` 得到本局该 AI 的
`vpack-NN`，作为 `voiceSynthesisRequest` 的 `voiceId` / 传给 `synthesizeVoice` 的
`request.voiceId`。**没有改**每局 8 个 ID 互异、同局固定、下一局可换的抽样。

云端 provider 收到 `request.voiceId` 后再经一个映射层：

```ts
// src/server/voice/volc-tts.ts
export const SEED_TTS_VOICE_MAP: Readonly<Record<string, string>> = {};
// TODO(CR-025 / RFC-030): 20 条 vpack-NN → Seed TTS 3.0 声线 ID 映射尚未提供。
// 表为空时全部回退 VOLC_TTS_VOICE_ID → 整局只有一条声线，F65 AC2 尚未验收。
```

- `resolveSeedTtsVoiceId(voiceId, env, mapping = SEED_TTS_VOICE_MAP)`：先查映射表，
  命中就返回；否则返回去空白的 `VOLC_TTS_VOICE_ID`；都没有返回 `undefined` 并由
  provider 给出 `TTS_UNAVAILABLE`（不是静默改用 `vpack-NN` 直接做 URL）。
- 映射表是静态 `Readonly<Record<string, string>>`，不放 env JSON、不从客户端/
  事件文本读取、不依赖角色/人格（保持 RFC-029 的「不泄身份」）；将来逐条填入 20 个
  Seed 官方 voice ID 时，需要补「8 席互异」的断言。
- **本轮不验收**：20 条不同声线、F65 AC2 的「8 个 AI 彼此可区分的声线」。本轮验收
  仅到「能按 vpack 选择并把未映射的 vpack 固定回退到 `VOLC_TTS_VOICE_ID`，且文档、
  Notes、TEST-STRATEGY 明确该缺口，不写「全部 AC 通过」」。
- 本地 sidecar 路径仍按 `vpack-NN` 读取各自参考 WAV（RFC-029 的事实不变），但它
  已不是默认引擎。

## 8. 测试计划

对应 `TEST-STRATEGY.md` 的 `## RFC-030`（先写计划、后写实现）。测试不发真实网络、
不用真实 key，全部注入 `fetchImpl` / fake `Response`（`ReadableStream`）并在
`afterEach` 里 `vi.unstubAllEnvs` / `vi.unstubAllGlobals`。

- **provider 选择**：`tests/server/voice-tts.test.ts`：云端 key 优先于旧
  `HOWL_TTS_URL`；`HOWL_TTS_PROVIDER=local` 强制本地；无 key + 旧 URL 仍是本地；
  `HOWL_TTS_ENABLED=0` 同时关云端；缺 `VOLC_TTS_VOICE_ID` + 空映射 →
  `TTS_UNAVAILABLE` 且不发 fetch。
- **请求与 JSONL**：`tests/server/voice-seed-tts.test.ts`：断言 URL 用解析后的
  voice_id、`X-Api-Key` 来自 env、body 严格含 5 个字段及固定 `output_format`；
  fake `ReadableStream` 把一行 JSON 拆在多个 chunk（含多字节字符）、一次 chunk
  多行；`ready` + 两片 base64 `audio` + `final` 得到按序拼接字节、`contentType:
  'audio/mpeg'`；`alignment` 忽略；无 `final`、空 audio、坏 JSON、非法 base64、
  `error` 事件均 `TTS_ERROR`；非 2xx `TTS_ERROR`；网络错 `TTS_UNAVAILABLE`；
  `AbortSignal` 超时 `TTS_TIMEOUT`。
- **缓存**：同请求第二次不发 fetch；改 instruction / text / provider 再次发 fetch；
  云端与本地同参不串缓存；失败不缓存。
- **路由**：`tests/server/voice-synth-route.test.ts`：云端配置下
  `POST /api/games/:id/voice/synthesize` 200 且 `content-type: audio/mpeg`；
  503 `TTS_TIMEOUT` / 错误路径仍走回退；旧本地配置 + 显式 `HOWL_TTS_PROVIDER=local`
  的 200 `audio/wav` 与 fake sidecar body 回归；`voiceTts` 随云端配置为 true。
- **安全**：`tests/security/voice-isolation.test.ts` 扫 client/shared 不含
  `VOLC_TTS_*` / volces 域名；结果消息与 `JSON.stringify(result)` 不含 key；
  `console.*` 未被调用；`dist/client` 扫描（`tests/meta/build.test.ts`）增加
  `VOLC_TTS_API_KEY` / `voice.cn-beijing.volces.com` 标记（若本轮跑 meta）。
- **映射缺口**：`resolveSeedTtsVoiceId` 的映射优先与 `VOLC_TTS_VOICE_ID` 兜底；
  `SEED_TTS_VOICE_MAP` 当前为空（显式 TODO 的测试）；不把单声线写成 F65 AC2 通过。

## 9. 验收标准

1. **默认云端**：`VOLC_TTS_API_KEY` 非空且没有显式 `local` 时，`resolveTtsProvider`
   返回 `volc`、`isVoiceTtsConfigured` 为 true，即使 `HOWL_TTS_URL` 仍有值；旧
   `HOWL_TTS_URL`/`HOWL_TTS_ENABLED` 路径在无 key（或 `HOWL_TTS_PROVIDER=local`）时
   仍可用；`HOWL_TTS_ENABLED=0` 关闭两者。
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
   不发 fetch；换 provider / instruction / text 会重新请求；失败不缓存。
6. **安全**：`VOLC_TTS_API_KEY` 不进 URL、body、缓存键、`TtsResult` message、日志或
   错误响应；`src/shared`、`src/client` 与 `dist/client` 无 `VOLC_TTS_*` /
   volces URL；非 2xx 不回传响应体；`SEC-8` 成立。
7. **声线选择**：`voiceSynthesisRequest` 仍产出有效包下的 `vpack-NN`；provider 先
   查 `SEED_TTS_VOICE_MAP`（可注入参数测试），未映射时回退 `VOLC_TTS_VOICE_ID`；
   表为空而 `VOLC_TTS_VOICE_ID` 也缺 → `TTS_UNAVAILABLE`。**当前映射表为空、
   所有 vpack 同一云端声线，F65 AC2 未验收；不得声称 20 条声线已完成。**
8. **本地 fallback 不回归**：显式本地或没有云端 key 时，旧
   `POST {HOWL_TTS_URL}/synthesize` 的 `{text, voiceId, instruction}` body、
   `audio/wav` 返回、旧缓存行为、旧 TTS 路由/回退/可见性测试与 12 档案测试全部通过；
   默认云端配置下不会调用本地 sidecar。
9. **文档与状态同步**：PRD FR-49/FR-50 / D58、FEATURES F65、RULES SEC-8 / RUL-24、
   RFC-027、RFC-029、`RFCS.md` 与 `TEST-STRATEGY.md` 均改为云端口径并写明
   20 声线映射未完成；`reviews/` 不改，未启动独立评审。

## 10. 假设与开放问题

| ID | 假设/问题 | 本轮采用 |
|---|---|---|
| Q-030-1 | 20 条 `vpack-NN` 到 Seed TTS 3.0 官方声线 ID 的映射从哪来？ | **(assumption)** 用户已明确本轮后补；当前映射表故意为空，全部回退 `VOLC_TTS_VOICE_ID` 单声线。**未完成 F65 AC2**；后续需逐条提供 20 个官方 voice ID 并补互异验收 |
| Q-030-2 | 本地 MLX fallback 怎么显式选？ | **(assumption)** `HOWL_TTS_PROVIDER=local` 强制本地；未配 key 且沿用 `HOWL_TTS_URL`/`HOWL_TTS_ENABLED=1` 也仍走本地。默认有 key 就云端（旧 `HOWL_TTS_URL` 不能把默认抢回本地） |
| Q-030-3 | `instruction` 怎么传给云端？ | **(assumption)** 按官方 `voice_settings.instructions: [request.instruction]` 传（`voiceDirection` 只读该发言者自己的结构化 claim/phase；不读取他人内心），空 instruction 也传 `[""]`；不新增字段 |
| Q-030-4 | 是否把文本切成多请求/用 WebSocket 双向流？ | **不做**：按用户给定已验证的官方单向 HTTP 流式接口，一次完整文本提交，读 JSONL 音频分片；不新增 WebSocket/客户端流式 |
| Q-030-5 | 云端失败的 error 事件 message 怎么展示？ | **不回传**：统一 `TTS_ERROR` 脱敏消息 + 503，客户端走既有回退；防止上游响应体/密钥/内部细节泄漏 |

## 11. 依据

- `changes/CHANGE-REQUEST-025.md`（2026-12-17 已接受）；`PRD.md` FR-44 / FR-49 /
  FR-50 / D55 / D57 / D58（v0.13）；`FEATURES.md` F60 AC5 / F65（v1.7）；
  `RULES.md` SEC-8 / RUL-21 / RUL-24（v1.16）。
- 官方文档：[单向流式语音合成（HTTP）](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh)
  （请求头 `X-Api-Key`、body 字段、JSONL `ready`/`audio`/`final`/`error`）。
- RFC-025 §4.1 播放与回退链；RFC-027 §3.1 / §3.4 的 sidecar 与合成入口（仅保留为
  本地 fallback / 入口）；RFC-029 §4.1 的 vpack 抽样；`src/server/voice/tts.ts` 的
  `TtsRequest` / `TtsResult` / 缓存形状；`src/server/routes/games.ts` 的
  `POST /api/games/:id/voice/synthesize`。

## 12. Implementation Notes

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

**未完成缺口（不得报全过）**：20 条 `vpack-NN` → Seed TTS 3.0 声线 ID 映射仍未获提供；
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
