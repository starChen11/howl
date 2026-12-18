# RFC-030 · 火山引擎 Seed TTS 3.0 云端语音 provider

**Features**: F65
**Depends on**: RFC-025, RFC-027, RFC-029
**Rules**: ARCH-1, ARCH-9, SEC-1, SEC-2, SEC-5, SEC-8, RUL-21, RUL-24
**Complexity**: Medium
**Status**: Spec changed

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

**2026-12-18 CR-025 §9 后续（10 条复刻声线已补齐）**：用户确认 10 条 Seed TTS 3.0
`voice_clone` 全部成功（HTTP 200、status 2、model_type 5），并把它们映射到
`vpack-01`…`vpack-10`（见 §7）。云端声线池就是这 **10 条已映射声线**：每局 8 个 AI
从这 10 条中不重复抽 8 条，同局固定、下一局可换；`vpack-11`…`vpack-20` 不进入云端池，
不能抽到未映射的声线再回退同一条 `VOLC_TTS_VOICE_ID`。本地 developer fallback 仍用
RFC-029 的 20 条内置参考声线包每局抽 8 条。F65 AC2 的原缺口据此关闭（待 reviewer 按
本 RFC 更新后的口径复核）。

**2026-12-18 CR-027（声线映射改由部署环境提供）**：源码不再写死 10 个真实 `S_` 值，
删除 `SEED_TTS_VOICE_MAP`；`VOLC_TTS_VOICE_IDS` 按 `vpack-01`…`vpack-10` 顺序逗号分隔
提供 10 个互异非空值，由 `volcTtsVoiceMap(env)` 运行时解析。缺失 / 数量不对 / 空项 /
重复时 `isVoiceTtsConfigured` 为 false、云端路由 503 并回退浏览器语音，不用
`VOLC_TTS_VOICE_ID` 给 8 席同一兜底。详见 §3 / §7。

## 2. 边界与非目标

- 不改 `src/engine/`、事件流、`GameState`、投影、复盘、LLM prompt、`src/shared/` 或
  客户端 `{ seq }` 请求契约；不新增游戏事件/动作。
- 不改播放队列、VoiceGate/TurnGate、15 秒心跳、`off` 与「TTS 失败先回退浏览器语音、
  浏览器语音失败才 off」的现有回退链。
- 不改 `voiceSynthesisRequest` 的可见性校验、`voiceDirection` 或 `voice-<persona>`
  兼容档案；`vpack` 每局的确定性抽样算法保留，但 2026-12-18 起云端只传入已映射的
  10 条声线池（本地 fallback 仍用 20 条池）。
- **不做** 20 条全量 `vpack` → Seed 声线映射：只映射已复刻成功的 10 条
  （`vpack-01`…`vpack-10`），`vpack-11`…`vpack-20` 仅用于本地 fallback；**不做**
  参考音频上传，也不把 `audio/` / `voice-pack/` 的任何字节发送到云端。声音复刻已由
  用户侧完成，本 RFC 只消费这 10 个 Seed 声线 ID。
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
| `VOLC_TTS_VOICE_IDS` | 云端 8 席必需 | — | 逗号分隔的 10 个 Seed 声线 ID，按 `vpack-01`…`vpack-10` 顺序一一对应；必须恰好 10 个互异非空值。`volcTtsVoiceMap(env)` / `volcTtsVoicePool(env)` 运行时解析，真实 `S_` 值不入源码；缺省 / 数量不对 / 空项 / 重复 → 云端 TTS 不可用（`isVoiceTtsConfigured` false、路由 503、浏览器回退），不以 `VOLC_TTS_VOICE_ID` 给 8 席兜底 |
| `VOLC_TTS_VOICE_ID` | 否 | — | 兼容兜底：仅直接传入未映射 voiceId（如旧 `voice-<persona>`、`vpack-11`…`vpack-20`）时使用；正常云端 8 席由 `VOLC_TTS_VOICE_IDS` 的 10 条映射决定，不依赖它；配置非法时也不拿它兜底。都无 → `TTS_UNAVAILABLE` |
| `HOWL_TTS_PROVIDER` | 否 | 自动 | `volc` 强制云端（仍需 key）；`local` 强制本地 sidecar（即使同时有 key） |
| `HOWL_TTS_TIMEOUT_MS` | 否 | `30000` | 云端/本地共用；超时返回 `TTS_TIMEOUT` |
| `HOWL_TTS_URL` | 否 | `http://127.0.0.1:8765` | 旧本地 sidecar 地址；仅本地 provider 使用 |
| `HOWL_TTS_ENABLED` | 否 | — | `0/false/off` 关闭所有 TTS（含云端）；`1/true/on` 在无云端 key 时启用旧本地默认地址 |

2026-12-18 CR-027 起 `vpack-01`…`vpack-10` 的 10 个 Seed 声线 ID 由本机 `.env` 的
`VOLC_TTS_VOICE_IDS` 提供（按顺序）；`.env.example` 只放占位示例，真实值不入库。
`VOLC_TTS_VOICE_ID` 不再是正常云端 8 席的声线来源。

选择顺序（`resolveTtsProvider(env)`，显式 `HOWL_TTS_PROVIDER` 优先）：

1. `HOWL_TTS_ENABLED=0/false/off` → 不配置任何 TTS（`null`）。
2. `HOWL_TTS_PROVIDER=local` → 本地 sidecar（默认地址或 `HOWL_TTS_URL`）。
3. `HOWL_TTS_PROVIDER=volc|seed|volcengine` → 仅当 `VOLC_TTS_API_KEY` 非空时云端，否则 `null`。
4. 未显式选择：`VOLC_TTS_API_KEY` 非空 → **云端（默认）**，即使旧 `HOWL_TTS_URL` 还在。
5. 否则沿用旧行为：`HOWL_TTS_URL` 非空或 `HOWL_TTS_ENABLED=1` → 本地；都不满足 → `null`。

`isVoiceTtsConfigured(env)` 要求 `resolveTtsProvider(env) !== null`，且 provider 为
`volc` 时还必须 `volcTtsVoiceMap(env)` 合法（因此云端配置只有在 10 条声线列表合法时
才会让 `GET /api/games/:id` 的 `voiceTts` 为 true）。`synthesizeVoice(request, options)`
的签名、`TtsRequest`、`TtsResult` 和 `VoiceTtsCache` 形状不变；新增的是 provider /
env 声线解析 helper 与云端实现模块。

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
  `volcTtsVoiceMap(env)` 解析的 `vpack-01`…`vpack-10` 顺序映射；只有直接传入未映射
  voiceId 才走 `VOLC_TTS_VOICE_ID` 兼容兜底），经 `encodeURIComponent` 作为单段路径；
  不是 `vpack-01`，也不是任何用户输入。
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

## 7. 声线选择：env 配置的 10 条复刻声线，云端 10 抽 8（CR-025 §9 / CR-027，2026-12-18）

2026-12-18 用户确认 10 条 Seed TTS 3.0 `voice_clone` 全部成功（HTTP 200、status 2、
model_type 5），并决定「总共 10 条云端声线，每局 8 AI 抽 8 不重复」；首次落地把 10 个
真实 `S_` 值写在 `SEED_TTS_VOICE_MAP` 里。按用户 2026-12-18 决定（CR-027），**真实
`S_` 值迁到本机 `.env` 的 `VOLC_TTS_VOICE_IDS`**，源码删除 `SEED_TTS_VOICE_MAP`，只
保留 `SEED_TTS_MAPPED_VOICE_IDS` 这个 `vpack-01`…`vpack-10` 逻辑池。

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
  `resolveTtsProvider() === 'volc'` 且 pool 为 null → 返回 503 `TTS_UNAVAILABLE`
  （消息「云端声线配置缺失或格式错误，已回退文字」），且**不发 fetch**。
  `isVoiceTtsConfigured(env)` 在 provider 为 `volc` 时也要求 map 合法：`GET /api/games/:id`
  的 `voiceTts` 为 false，客户端走浏览器语音回退。**绝不以 `VOLC_TTS_VOICE_ID` 给 8 席同一兜底**。
- `resolveSeedTtsVoiceId(voiceId, env)`：先查 `volcTtsVoiceMap(env)`；命中返回。仅**未映射**
  voiceId（`voice-<persona>`、`vpack-11`…`vpack-20`）才回退去空白的 `VOLC_TTS_VOICE_ID`；
  属于逻辑池 `vpack-01`…`vpack-10` 而 env map 缺失/非法时返回 `undefined`（不落到单声线）。
  两者都无 → `undefined`，provider 返回 `TTS_UNAVAILABLE` 且不发 fetch。
- `synthesizeVoice` / `synthesizeSeedTts` 在 provider 为 `volc` 且 map 非法时前置返回
  `TTS_UNAVAILABLE`（同样不发 fetch，不使用缓存）。缓存键仍包含 provider/model/解析后的
  Seed 声线/voiceId/instruction/text；换 env 映射会换 key。
- 路由仍按 RFC-029 用 `voiceIdForSeatInGame(voicePack, state, seat, availableIds)` 得到
  本局该 AI 的 `vpack-NN`，作为 `voiceSynthesisRequest` 的 `voiceId` / 传给
  `synthesizeVoice` 的 `request.voiceId`。`availableIds` 仍是不传时用包内 20 条（本地
  fallback）、cloud 时传 env 合法池（10 条）的可选参数：因此**云端每局只从这 10 条里抽
  8 条互异**（同局固定、下一局可换），不会抽到 `vpack-11`…`vpack-20`，也不会用同一
  `VOLC_TTS_VOICE_ID` 给 8 席兜底。本地 sidecar 路径不传池，仍按 20 条抽 8。
- 映射只从服务端 env 读取、不读客户端/事件文本、不依赖角色/人格（保持 RFC-029 的
  「不泄身份」）；换 env 需重启服务进程才生效。测试只用 10 个互异 `S_TEST_*` fixture
  经显式 env 注入，不 import 任何真实 `S_` 值；覆盖缺省 / 9 条 / 11 条 / 空项 / 重复 /
  trim / 顺序映射。多个 `gameId` 下 8 个 `vpack` 互异且都在 10 条内，映射后的 8 个
  `S_` 声线也互异；同局重复调用 / 克隆重放稳定、跨局可换。
- 本轮验收：**F65 AC2 的「8 个 AI 彼此可区分的声线」原缺口关闭**（实现与测试已补齐，
  待 reviewer 按更新后的口径复核）。本地 fallback 的 20 条包和旧 12 档兼容不变。

## 8. 测试计划

对应 `TEST-STRATEGY.md` 的 `## RFC-030`（先写计划、后写实现）。测试不发真实网络、
不用真实 key，全部注入 `fetchImpl` / fake `Response`（`ReadableStream`）并在
`afterEach` 里 `vi.unstubAllEnvs` / `vi.unstubAllGlobals`。

- **provider 选择**：`tests/server/voice-tts.test.ts`：云端 key 优先于旧
  `HOWL_TTS_URL`；`HOWL_TTS_PROVIDER=local` 强制本地；无 key + 旧 URL 仍是本地；
  `HOWL_TTS_ENABLED=0` 同时关云端；云端 key + 合法 `VOLC_TTS_VOICE_IDS` 时
  `isVoiceTtsConfigured` 为 true，声线列表缺省/格式错/重复时为 false（`resolveTtsProvider`
  仍返回 `volc`）；没有 key，或未映射 voiceId 且无 `VOLC_TTS_VOICE_ID` 兜底 →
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
- **10 条 env 声线映射与 10 抽 8**：`tests/helpers/voice-seed-env.ts` 提供 10 个互异
  `S_TEST_*` fixture（按 `vpack-01`..`vpack-10`）；`tests/server/voice-seed-tts.test.ts`
  用显式 env 注入断言：`volcTtsVoiceMap(env)` 顺序映射、trim、
  `SEED_TTS_MAPPED_VOICE_IDS` 固定逻辑池；缺省 / 9 条 / 11 条 / 空项 / 重复分别得到
  `missing` / `count` / `empty` / `duplicate`，map 与 pool 为 null；
  `resolveSeedTtsVoiceId` 用 env map，未映射 voiceId 才回退 `VOLC_TTS_VOICE_ID`；
  map 非法时 `isVoiceTtsConfigured=false`、`synthesizeVoice` 返回 `TTS_UNAVAILABLE` 且
  不发 fetch（即使旧 `.env` 仍有 `VOLC_TTS_VOICE_ID`）；多个 `gameId` 下
  `voiceAssignmentsForGame(pack, state, volcTtsVoicePool(env))` 的 8 席 `vpack`
  互异且都在 10 条内，映射后的 8 个 `S_TEST_*` 互异、同局稳定，本地不传池仍 20 条抽 8。
  `tests/server/voice-synth-route.test.ts` / `voice-postmortem-route.test.ts` /
  `voice-pack-route.test.ts` 捕云端 8 席请求 URL，断言是 8 个互异映射声线、不落到
  `VOLC_TTS_VOICE_ID` 单声线，且路由确实用了 10 条池而非 20 条池；缺省 / 格式错 /
  重复 → 503 `TTS_UNAVAILABLE` 且 `GET /api/games/:id` 的 `voiceTts=false`。

## 9. 验收标准

1. **默认云端**：`VOLC_TTS_API_KEY` 非空、`VOLC_TTS_VOICE_IDS` 合法且没有显式 `local`
   时，`resolveTtsProvider` 返回 `volc`、`isVoiceTtsConfigured` 为 true，即使
   `HOWL_TTS_URL` 仍有值；旧 `HOWL_TTS_URL`/`HOWL_TTS_ENABLED` 路径在无 key（或
   `HOWL_TTS_PROVIDER=local`）时仍可用；`HOWL_TTS_ENABLED=0` 关闭两者。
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
7. **声线选择（env 配置的 10 条声线，10 抽 8）**：`SEED_TTS_MAPPED_VOICE_IDS` 仍是
   固定的 `vpack-01`…`vpack-10` 逻辑池；`S_` 值不在源码中，改由 `VOLC_TTS_VOICE_IDS`
   提供：逗号分隔、按 `vpack-01`…`vpack-10` 顺序、必须恰好 10 个互异非空值。
   `volcTtsVoiceConfig(env)` / `volcTtsVoiceMap(env)` 运行时解析成 vpack→Seed map，
   `volcTtsVoicePool(env)` 只在 map 合法时返回逻辑池；缺省、数量不足/超过、空项、重复
   → map/pool 为 null，不为 8 席使用 `VOLC_TTS_VOICE_ID` 兜底：`isVoiceTtsConfigured`
   为 false，云端路由（含赛后）返回 503 `TTS_UNAVAILABLE` 且不发 fetch，客户端走
   浏览器语音回退。`voiceSynthesisRequest` 仍产出有效包下的 `vpack-NN`；云端每局
   只从这 10 条中抽 8 条互异，同局稳定；不抽 `vpack-11`…`vpack-20`。
   `resolveSeedTtsVoiceId` 映射优先；仅直接传入未映射 voiceId 时回退
   `VOLC_TTS_VOICE_ID`，两者都缺 → `TTS_UNAVAILABLE`。映射后的 8 个 `S_` 声线互异
   且均属于 env 这 10 条（测试用 10 个互异 `S_TEST_*` fixture）；F65 AC2 的原缺口关闭。
8. **本地 fallback 不回归**：显式本地或没有云端 key 时，旧
   `POST {HOWL_TTS_URL}/synthesize` 的 `{text, voiceId, instruction}` body、
   `audio/wav` 返回、旧缓存行为、旧 TTS 路由/回退/可见性测试与 12 档案测试全部通过；
   默认云端配置下不会调用本地 sidecar。
9. **文档与状态同步**：PRD FR-49/FR-50 / D58 / D59 / D61、FEATURES F65、RULES SEC-8 /
   RUL-24、RFC-027、RFC-029、RFC-031、`RFCS.md` 与 `TEST-STRATEGY.md` 均改为 env
   声线列表 / 云端 10 抽 8 / 本地 20 抽 8 的口径，关闭原 20 条映射缺口；`reviews/`
   不改，未启动独立评审；RFC-029 / RFC-030 / RFC-031 状态按流程记 `Spec changed`
   （待复核）。

## 10. 假设与开放问题

| ID | 假设/问题 | 本轮采用 |
|---|---|---|
| Q-030-1 | 20 条 `vpack-NN` 到 Seed TTS 3.0 官方声线 ID 的映射从哪来？ | **已解决（2026-12-18）**：10 条复刻声线全部成功并映射 `vpack-01`…`vpack-10` → `S_*`；用户决定云端总共 10 条、每局 8 AI 抽 8 不重复，`SEED_TTS_MAPPED_VOICE_IDS` 限定云端池；本地 fallback 仍 20 条不变，见 §7 与 CR-025 §9。**2026-12-18 CR-027 补**：10 个具体 `S_` 值改由 `.env` 的 `VOLC_TTS_VOICE_IDS` 按顺序提供，源码只留逻辑池 |
| Q-030-2 | 本地 MLX fallback 怎么显式选？ | **(assumption)** `HOWL_TTS_PROVIDER=local` 强制本地；未配 key 且沿用 `HOWL_TTS_URL`/`HOWL_TTS_ENABLED=1` 也仍走本地。默认有 key 就云端（旧 `HOWL_TTS_URL` 不能把默认抢回本地） |
| Q-030-3 | `instruction` 怎么传给云端？ | **(assumption)** 按官方 `voice_settings.instructions: [request.instruction]` 传（`voiceDirection` 只读该发言者自己的结构化 claim/phase；不读取他人内心），空 instruction 也传 `[""]`；不新增字段 |
| Q-030-4 | 是否把文本切成多请求/用 WebSocket 双向流？ | **不做**：按用户给定已验证的官方单向 HTTP 流式接口，一次完整文本提交，读 JSONL 音频分片；不新增 WebSocket/客户端流式 |
| Q-030-5 | 云端失败的 error 事件 message 怎么展示？ | **不回传**：统一 `TTS_ERROR` 脱敏消息 + 503，客户端走既有回退；防止上游响应体/密钥/内部细节泄漏 |

## 11. 依据

- `changes/CHANGE-REQUEST-025.md`（2026-12-17 已接受；2026-12-18 §9 后续）、
  `changes/CHANGE-REQUEST-027.md`（2026-12-18 Accepted）；
  `PRD.md` FR-44 / FR-49 / FR-50 / D55 / D57 / D58 / D59 / D61（v0.16）；`FEATURES.md`
  F60 AC5 / F65（v1.10）；`RULES.md` SEC-8 / RUL-21 / RUL-24（v1.18）。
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
