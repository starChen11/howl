# CHANGE-REQUEST-025 · AI 语音播报从本地 MLX 切到火山引擎 Seed TTS 3.0 云端

**状态**: 已接受（2026-12-17，用户决定，lead 转达）
**提出日期**: 2026-12-17
**依据**: 用户已开通火山引擎 Seed TTS 3.0，官方 HTTP 流式接口实测 200（9 字台词
0.85s、首音 0.84s、音频 2.064s）；决定把默认 AI 语音从本地 MLX CosyVoice 3 切到云端
**分类**: Technical Change / Feature Modification；Medium；Should have（F65）
**Decision**: Accepted
**收口**: 新增 RFC-030；RFC-027 / RFC-029 改成云端口径并同步验收归属，最终 Status 均为
`Implemented`（待 reviewer）。**20 条 vpack→Seed 声线映射未完成，F65 AC2 互异声线未验收**

## 1. 总结与建议

2026-12-15 的 D55 选择本地开源 CosyVoice 3（后由 MLX 8-bit 运行），理由之一是「本地跑可
避免台词与声音出本机」。**用户 2026-12-17 已开通 Seed TTS 3.0 并明确改为云端，这条旧
选择被推翻**：默认引擎改为火山引擎 Seed TTS 3.0 云端，台词文本、声线 ID 与演绎指令会
发往火山引擎（D58）。同时保留本地 MLX CosyVoice 3 为**非默认 developer fallback**：
只有显式选本地（`HOWL_TTS_PROVIDER=local`）或没有云端 key 的旧本地配置时才用。

云端实现范围（本轮）：

- 新增 provider：读 `VOLC_TTS_API_KEY` / `VOLC_TTS_MODEL` / `VOLC_TTS_VOICE_ID`；
  `POST https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming`，
  `X-Api-Key` 鉴权，body 按官方文档：
  `text`、`model_id`、`voice_settings.instructions: [instruction]`、
  `output_format: {format:'mp3', sample_rate:24000, bit_rate:64000}`、
  `enable_subtitle:false`。
- 用 `fetch` 的 `Response.body` 逐块读 JSONL（`ready` / `audio`〔base64〕/ `final`，可选
  `error` / `alignment`），逐片 base64 解码后按序拼接；成功返回现有 `TtsResult` 形状、
  `contentType: 'audio/mpeg'`。超时/错误仍走 `TTS_*` → 路由 503；缓存、路由校验、
  回退链、安全边界保持。
- **20 条 vpack 映射是本轮未完成的已知缺口**：`vpack` 抽样不变
  （`voiceSynthesisRequest` 仍按 RFC-029 选出 `vpack-NN`），但 `SEED_TTS_VOICE_MAP`
  故意为空并带 TODO；云端 provider 统一用 `VOLC_TTS_VOICE_ID` 暂作**单声线**兜底。
  因此 F65 AC2「8 个 AI 有彼此可区分的声线」**未验收**，不能宣称全部 AC 通过。

建议并已落地：新增 RFC-030（云端口径 provider）；在同一个变更提交里更新 PRD、FEATURES、
RULES、RFC-027、RFC-029、RFCS、TEST-STRATEGY、`.env.example` / sidecar README 与代码测试。
不启动独立评审、不改 `reviews/` 的结论。

## 2. 影响分析

### 2.1 逐文件修改清单

| 文件 | 修改 |
|---|---|
| `PRD.md` | FR-49 改为默认火山引擎 Seed TTS 3.0 云端（文本/声线 ID/演绎指令出机；本地 MLX 非默认 fallback；映射未补齐用单声线兜底并标注未验收）；FR-50 改「参考音频/转写只留在本地、不上传云端」；FR-44 的「本地 TTS」改为「TTS（云端或本地）」；D55 补注被 D58 推翻；D57 补注；新增 D58；版本 v0.12 → v0.13 |
| `FEATURES.md` | F65 AC1 改 Seed TTS 3.0 云端、AC2 补注 20 条映射未补齐/单声线/尚未验收、AC5/AC6 同步云端口径；F60 AC5「本地 TTS」→「TTS（云端或本地）」；v1.6 → v1.7 |
| `RULES.md` | 新增 **SEC-8**（`VOLC_TTS_API_KEY` 只服务端、不入 client/日志/错误）；**RUL-24** 补云端口径（云端只收文本/声线 ID/演绎指令；参考音频/转写仍不上传）；补正索引计数；v1.15 → v1.16 |
| `RFCs/RFC-030-seed-tts-cloud-provider.md` | 新建：云端口径 provider、官方 API、JSONL 解析、超时/错误、环境变量、缓存安全、声线映射缺口、9 条 AC、测试计划；Status Implemented |
| `RFCs/RFC-027-ai-voice-persona-delivery.md` | 标明默认云端（RFC-030）、本 RFC 的本地 CosyVoice sidecar 为非默认 developer fallback；验收前提加限定；Status Reviewed →（Spec changed）→ Implemented（待复核）；补 Implementation Notes |
| `RFCs/RFC-029-voice-reference-profiles.md` | 标明默认合成走云端 RFC-030、vpack 仍按本 RFC 抽；AC7/AC10/AC13 仅本地 fallback 适用；AC11 补云端边界；新增 Q-029-6（映射未完成）；Status Reviewed →（Spec changed）→ Implemented（待复核）；补 Implementation Notes |
| `RFCS.md` | 状态总表 RFC-027 / RFC-029 → Implemented；新增 RFC-030（Implemented）、复杂度统计、依赖表；§8.138 CR-025 记录与变更历史 v2.260 |
| `TEST-STRATEGY.md` | RFC-027 / RFC-029 的适用前提与行改成云端/本地 fallback 口径；新增 `## RFC-030` 测试计划（逐 AC 的测试行，pre-implementation 计划先于实现；实现后回填 Exists?）；v1.46 → v1.47 |
| `src/server/voice/tts.ts` | 新增 provider 选择（默认云端、旧本地路径可选）、按 provider 分键的缓存；`synthesizeVoice` 签名/TtsResult 形状不变 |
| `src/server/voice/volc-tts.ts`（新） | Seed TTS 3.0 请求、`X-Api-Key`、JSONL 流式解析与 base64 拼接、超时/错误分类、`SEED_TTS_VOICE_MAP` 空表 + TODO、`VOLC_TTS_VOICE_ID` 兜底 |
| `tests/server/voice-seed-tts.test.ts`（新） | fake fetch：官方请求、分块 JSONL、base64 拼接、content-type、错误、超时、key 不外泄；旧路径/缓存/映射兜底 |
| `tests/server/voice-tts.test.ts`、`voice-synth-route.test.ts`、`tests/security/voice-isolation.test.ts`、`tests/meta/build.test.ts` | provider 选择与旧本地回归；云端路由 200 `audio/mpeg` / 503；client/shared/dist 扫描不含 VOLC 配置；本地测试显式 `HOWL_TTS_PROVIDER=local` 以隔离环境 |
| `.env.example`、`services/voice/README.md` | 记录 `VOLC_TTS_*`、`HOWL_TTS_PROVIDER` 与云端为默认、本地 MLX 为非默认 fallback |
| `changes/CHANGE-REQUEST-025.md`（本文件） | 新建 |

未改：`reviews/`（既有评审结论）、`src/engine/`、`src/shared/`、`src/client/`、引擎/事件流/
投影代码、RFC-025 的验收标准（回退链语义不变；其正文只提「本地 TTS」不构成冲突）。
服务端路由文件 `src/server/routes/games.ts` 的鉴权/可见性/503 逻辑不改已有分支；
`isVoiceTtsConfigured()` 改由 provider 选择统一判断。

### 2.2 受影响的既有 RFC / 状态

- **RFC-027**（原 Reviewed，F65 A）：本地 MLX sidecar 不再是默认引擎，验收范围改为显式
  developer fallback；云端路径归 RFC-030。验收口径变了，按 `/manage-changes` 先
  Spec changed；本轮实现与测试已同步，Status → **Implemented（待复核）**。
- **RFC-029**（原 Reviewed，F65 B）：vpack 生成物/抽样/加载/旧 12 档兼容继续有效；默认
  合成路径改为云端 RFC-030，AC7/AC10/AC13 的 sidecar / `audio/wav` 只作显式本地 fallback
  验收；20 条 vpack→Seed 映射未完成。验收口径变了，Status → **Implemented（待复核）**。
- **新 RFC-030**（F65）：Status → **Implemented（待复核）**。
- RFC-025：回退链（TTS 失败 → 浏览器语音 → 浏览器语音失败才 off）和门闸语义不变，
  不修改其 AC；仍 `Reviewed`。
- 未启动独立评审、未改 `reviews/REVIEW-RFC-027.md` / `REVIEW-RFC-029.md`。

### 2.3 受影响的接口与环境

新增/读取的环境变量（仅服务端）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `VOLC_TTS_API_KEY` | — | 火山引擎 Seed TTS 3.0 API Key，放 `X-Api-Key`，不入 URL/body/日志/错误 |
| `VOLC_TTS_MODEL` | `doubao-seed-tts-3.0` | 请求体 `model_id` |
| `VOLC_TTS_VOICE_ID` | —（本机 `.env` 已有 `S_ZWdFHLzo2`） | 映射缺失时的唯一云端兜底声线；缺则 `TTS_UNAVAILABLE` |
| `HOWL_TTS_PROVIDER` | 自动 | `local` 强制本地 fallback；`volc`/`seed` 强制云端（仍需 key）；可选值 |
| `HOWL_TTS_TIMEOUT_MS` | `30000` | 云端/本地共用超时 |

旧的 `HOWL_TTS_URL` / `HOWL_TTS_ENABLED` 保留（旧本地路径）；`HOWL_TTS_ENABLED=0` 同时关闭
云端。`synthesizeVoice(request, options)`、`TtsRequest`、`TtsResult`、`VoiceTtsCache` 形状
不变；成功 contentType 从本地 `audio/wav` 变为云端 `audio/mpeg`（客户端吃 Blob，无需改）。

## 3. 冲突检查

- **D55（本地 CosyVoice、可避免出机）**：本 CR 的对象。原理由「本地跑可避免台词与声音
  出本机」被用户 2026-12-17 明确放弃并选择云端（D58）；D55 的「真人级声线、人格/语境、
  参考音频只当音色样本」继续有效。**没有静默裁决**：PRD D58 与 D55 补注写明翻案。
- **D57（内置 20 条真人参考音频声线包）**：声线包、每局 vpack 抽 8 不重复、旧 12 档兼容
  保留；改的只是默认合成介质（云端 mp3 / 本地 fallback wav）。参考音频/转写仍不上传，
  不违反 D57/RUL-24；20 条 vpack→Seed 映射未提供 → 已标注临时单声线、F65 AC2 未验收。
- **RULES**：RUL-21（可见性）和 RUL-24（声线资料隔离）保持；新增 SEC-8 把新 key 的
  服务端边界写实（原 SEC-1 仅提 `DEEPSEEK_API_KEY`）。RUL-24 补「默认云端只接收台词
  文本、声线 ID 与演绎指令」，未放宽参考音频/转写的隔离。无需修改 RUL-21/SEC-5。
- **产品卖点/严格视野**：只把已有服务端事件文本与 `voiceDirection` 指令发往云端；不读
  其他席位内部思考、不新增可见性面；参考音频、转写、`vpack` 采样映射不上云、不下发
  客户端。玩家自己的发言仍不合成。
- **旧 CHANGE-REQUEST-022 / 024**：原「本地 CosyVoice 默认」口径由本 CR 取代（D58），
  原文保留为历史；内置声线包与失败回退语义不改。`PRD.md` 的 FR-44 / F60 AC5「本地 TTS」
  措辞同步为「TTS（云端或本地）」。
- **与 `reviews/` 的旧结论**：不改已有结论；已评审的旧规格因验收口径变化重新进入
  `Implemented` 等待 reviewer。不启动独立评审（硬规则 4 保留给后续 reviewer）。

## 4. 备选方案与被拒理由

| 方案 | 结论 |
|---|---|
| 继续默认本地 MLX CosyVoice 3，只加云端作为可选 | **拒绝**：用户明确要切到已开通的 Seed TTS 3.0 云端（旧「本地不出机」理由被推翻）；默认必须变 |
| 只保留云端、删除本地 MLX | **拒绝**：社区/本地开发需可离线回退；保留 `HOWL_TTS_PROVIDER=local` 的非默认 developer fallback 成本低且不改变默认 |
| 把 20 条参考音频/转写上传云端做声音复刻 | **拒绝**：官方单向 TTS 3.0 接口不接收参考音频；会把本地声线资料上传（违反 RUL-24 的隔离与 D57 内置包约束），且用户没给复刻能力 |
| 20 条 vpack 分别映射到 20 个 Seed 官方声线并逐条验收 | **本轮不做**：用户没有给出 20 个官方声线 ID，明确「映射后续补」；本轮用 `VOLC_TTS_VOICE_ID` 单声线兜底并标注未完成，**不能假称 F65 AC2 达标** |
| 不保底、映射缺失就报 503 | **不采用**：本轮目标先让云端路径可用；用固定 `VOLC_TTS_VOICE_ID` 兜底并显式记录缺口，后续补映射 |
| 用 `Authorization: Bearer` 鉴权 | **拒绝（不符官方）**：官方文档要求请求头 `X-Api-Key`；按官方字段写 `voice_settings.instructions`、`output_format` 与 `enable_subtitle:false` |
| 用 `await response.text()` 后按行 split | **拒绝**：用户明确要求通过 `Response.body` 逐行读 JSONL 流；实现用 reader + 行缓冲，测试覆盖半行/多字节/多行分块 |
| 每块音频立刻播放/新 WebSocket 双向流 | **本轮不做**：官方单向 HTTP 流式已实测可用，客户端播放链不变；只收完整 MP3 返回现有 `synthesizeVoice` |
| 云端请求体加 `language_code` / `session_id` | **未采用**：按用户给的官方最小必要字段；保持 body 可预测与可测 |
| 云端失败回 200 或直出 500 | **拒绝**：沿用 503 → 浏览器语音 → off 回退，绝不阻塞对局/改状态 |

## 5. 测试/验证策略

测试计划先写入 `TEST-STRATEGY.md` 的 `## RFC-030`（并同步 RFC-027/029 的适用前提），再
实现。核心可验证项：

- **provider 选择**：有 `VOLC_TTS_API_KEY` 默认云端（即使遗留 `HOWL_TTS_URL`）；
  `HOWL_TTS_PROVIDER=local` 强制本地；无 key + 旧 URL 仍本地；`HOWL_TTS_ENABLED=0` 全关。
- **请求契约**：URL 的 voice 是 `VOLC_TTS_VOICE_ID`（映射空时），头是 `X-Api-Key`（不在
  body/URL），body 严格 5 个字段、`instructions:[instruction]`、`output_format` 三个
  固定值、`enable_subtitle:false`。
- **JSONL 流**：fake `ReadableStream` 半行、多行、多字节 chunk；`ready` + 两片 base64
  `audio` + `final` → 按序拼接；返回 `contentType: audio/mpeg`；无 `final`/空音频/坏
  JSON/非法 base64/`error` 事件均 `TTS_ERROR`；非 2xx/网络错/超时分类正确。
- **503 与缓存**：云端路由 200 `audio/mpeg`；超时/错误 → 503；成功结果命中缓存，换
  instruction/text/provider 不命中，失败不缓存。
- **安全**：返回 message / result JSON / console 均无 key；client/shared/dist 扫描不含
  `VOLC_TTS_*` 或 volces 域名；不重复/不泄漏上游错误体。
- **旧路径回归**：显式本地 fallback 的 `audio/wav`、sidecar 请求体、12 档档案、
  visibility/403/404/400 与回退链既有测试全绿。
- **缺口锁定**：`SEED_TTS_VOICE_MAP` 为空且带 TODO；`resolveSeedTtsVoiceId` 用注入的
  小映射验证优先级与 `VOLC_TTS_VOICE_ID` 兜底；测试/Notes 明确「20 条不同云端声线未
  完成、F65 AC2 未验收」。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 20 条 vpack 被误认为各有声线 | 静态映射标 TODO 且为空；PRD/FEATURES/RULES/RFC/Notes/TEST 全部显式写「单声线兜底、F65 AC2 未验收」；后续补映射需逐条测试 |
| API key 进日志/错误/客户端 | key 仅从服务端 env 读、仅放 `X-Api-Key`；错误不回传响应体/上游 message；SEC-8；client/shared/dist 扫描与结果字符串断言 |
| 云端超时/挂住拖住对局 | `AbortSignal.timeout(HOWL_TTS_TIMEOUT_MS)`；超时/错误统一 503；客户端既有回退链，不阻塞计时/状态 |
| JSONL 分块/多字节 base64 解析错 | 用 reader + `TextDecoder(stream)` + 行缓冲，测试拆半行/多行/多字节；没有 final 不返回半截音频 |
| 默认切换破坏旧本地开发流 | `HOWL_TTS_PROVIDER=local` 强制本地；无云端 key 的旧 URL/ENABLED 仍本地；旧测试只加显式 provider 选择 |
| 缓存串 provider 或串声线 | 缓存键加 provider/model/解析后声线/voiceId/instruction/text；已有本地键语义只多前缀 |
| 上游返回体包含敏感信息/被回传 | 非 2xx 不回传 body，error 事件只给固定脱敏消息；测试 `result` 字符串不含 key |
| 网络不稳定/接口改版 | 按官方文档字段实现并只认 JSONL 事件；未知事件忽略；不把时延当硬门槛；本轮用 fake fetch，不跑真实 key |

## 7. 决策记录与 Open Questions

2026-12-17：用户（lead 转达）确认按上述改变默认引擎并保留本地 fallback；本 CR 为
**Accepted**。旧「本地运行不出机」的 D55 理由被明确推翻（D58）；不启动独立评审。

| ID | 待定问题 | 已采用 assumption |
|---|---|---|
| Q-025-1 | 20 条 vpack→Seed TTS 3.0 声线 ID 映射（用户后续提供） | **(assumption)** 本轮映射表为空、全部回退 `VOLC_TTS_VOICE_ID` 单声线；F65 AC2 互异声线**未完成/未验收**，后续补 20 条映射与互异测试 |
| Q-025-2 | 本地 MLX 如何保留为非默认 | **(assumption)** `HOWL_TTS_PROVIDER=local` 显式选本地；无云端 key 时旧 `HOWL_TTS_URL` 路径仍可用；有 key 时默认云端，旧 URL 不抢默认 |
| Q-025-3 | 云端请求是否带演绎指令 | **(assumption)** 按官方 `voice_settings.instructions: [instruction]` 传 `voiceDirection` 文本（只读该发言者自己的 claim/phase）；空指令传 `[""]`；不新增语言/会话字段 |
| Q-025-4 | 云端错误是否把上游 message 返回 | **(assumption)** 不返回；固定 `TTS_*` 错误码 + 脱敏消息 → 503，客户端回退 |
| Q-025-5 | 20 条参考音频是否上云/做声音复刻 | **(assumption)** 否：官方单向 TTS 3.0 不收参考音频；参考音频/转写/清单/WAV 仍只在本地（RUL-24） |

## 8. 实施与验证记录

- **代码**：新增 `src/server/voice/volc-tts.ts`（Seed TTS 3.0 请求、`X-Api-Key`、JSONL
  reader/行缓冲/base64 拼接、`VOLC_TTS_VOICE_ID` 兜底、空 `SEED_TTS_VOICE_MAP` + TODO）；
  `src/server/voice/tts.ts` 加 provider 选择（云端默认、`HOWL_TTS_PROVIDER=local`
  兜底、旧 URL/ENABLED 路径保留）与按 provider 分键缓存；`src/server/routes/games.ts`
  仅更新注释。`synthesizeVoice` 签名与 `TtsResult` 形状不变，成功云端 `audio/mpeg`。
- **测试**：新增 `tests/server/voice-seed-tts.test.ts`（13 tests：官方请求/头/body/
  JSONL 分块/拼接/`audio/mpeg`/错误/超时/缓存/key 隔离/映射缺口）；更新
  `voice-tts.test.ts`（provider 选择；同时有 key+旧 URL 仍走云端）、
  `voice-synth-route.test.ts`（云端 200 audio/mpeg、缓存、503 TTS_TIMEOUT；旧本地显式
  provider）、`voice-pack-route.test.ts`（本地回归显式 provider）、
  `tests/security/voice-isolation.test.ts`、`tests/meta/build.test.ts`（VOLC 扫描）。
- **文档**：PRD v0.13 / FEATURES v1.7 / RULES v1.16 / RFC-027 / RFC-029 / RFC-030 /
  RFCS v2.260 / TEST-STRATEGY v1.47 / `.env.example` / `services/voice/README.md`；
  RFC-027 / RFC-029 的验收口径因 CR-025 变化先转 Spec changed，随本轮实现与测试
  收口回 **Implemented（待 reviewer）**；RFC-030 新建并 **Implemented（待 reviewer）**。
  未改 `reviews/` 结论、未启动独立评审。
- **门禁（2026-12-17 实跑）**：`pnpm typecheck` exit 0；`pnpm lint` exit 0；
  `pnpm format:check` exit 0；`pnpm exec vitest run --project unit --project client
  --maxWorkers=2` → **135 files / 1342 tests passed**；`pnpm exec vitest run --project
  meta` → **9 files / 50 tests passed**；定向 7 files 全过。`trace-check.py` → **0 FAIL**
  （15 WARN：既有拆分告警 + F65 三分 + RFC-030 implemented 未评审）。未跑 e2e/selfplay
  （无客户端/引擎改动）。
- **真实小范围冒烟（1 条）**：`synthesizeVoice` 用 `.env` 配置请求真实 Seed TTS 3.0，`ok:true`、
  `contentType:audio/mpeg`、18285 bytes（前 3 字节 `49 44 33` ID3）、约 808ms；不输出
  key，不把时延当门槛。证据见 RFC-030 §12。
- **未完成（显式缺口，不宣称全部 AC 通过）**：20 条 `vpack-NN` → Seed TTS 3.0 声线 ID
  映射未提供，`SEED_TTS_VOICE_MAP` 为空，云端全部回退 `VOLC_TTS_VOICE_ID` 单声线。
  **F65 AC2 的 8 席互异声线尚未验收**；后续补 20 条官方 voice ID、填表并新增互异断言。
