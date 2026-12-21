# RFC-031 · 赛后拷问沿用云端克隆声线

**Features**: F58, F65
**Depends on**: RFC-023, RFC-025, RFC-027, RFC-029, RFC-030
**Rules**: ARCH-1, ARCH-9, SEC-1, SEC-5, SEC-8, RUL-21, RUL-24
**Complexity**: Medium
**Status**: Reviewed

---

## 1. 摘要

用户 2026-12-18 报障：赛后复盘进入「赛后拷问」后，AI 问话与回答听起来不是该局
的克隆人声。根因不是对局 `VoiceStage`，而是**赛后路径从未接入云端 TTS**。
`PostmortemPanel` 的两处 `useEffect` 直接 `speakAnnouncement(...)`（浏览器
`speechSynthesis`）；复盘页没有挂 `VoiceStage`；`ApiClient.voiceAudio` 只有按事件
`seq` 取音频的路径，而赛后问答不在事件流里。

本 RFC 新增 `POST /api/games/:id/voice/postmortem`：请求体只接受
`{ seat, text }`，由服务端从该局 `record.snapshot` 重建同局座位视图并计算该席位的
`voiceAssignmentsForGame` 映射（默认云端 10 条取 8），用 `voiceDirection` 的
`POSTMORTEM` 放松自然语气经 `synthesizeVoice`（含缓存）合成，返回音频
`content-type`。客户端 `PostmortemPanel` 保持原来的两个触发时机，优先通过
`voiceAudio` 回调（`ApiClient.voicePostmortemAudio`）取 Blob 交给 `Audio` 播放；
没有回调 / 返回 null / 失败 / 自动播放被拒时回退浏览器语音。新增串行队列与卸载
清理，避免多条回答叠音。对局 `VoiceStage`、轮次门闸与游戏状态一概不改。

## 2. 根因与流程证据（systematic debugging）

修复前（基线 `de1e0f1`）：

- `src/client/components/PostmortemPanel.tsx:287-300` 的两个 `useEffect` 直接
  `speakAnnouncement(...)`：`pendingQuestion`（AI 问话，`pendingQuestion.seat`）与
  `history` 新增 answer（答话，`latest.target`）；组件没有音频回调，也没有云端
  请求入口。
- `src/client/pages/ReplayPage.tsx` 只渲染 `<PostmortemPanel>`，从未挂
  `VoiceStage`；`VoiceStage` 只在 `src/client/App.tsx:698` 的对局分支。
- `src/client/api.ts` 的 `voiceAudio(gameId, seq)` 只能按 `seq` 调
  `/api/games/:id/voice/synthesize`；服务端按 `record.events` 里该 `seq` 的可见
  发言 `voiceSynthesisRequest(...)`，赛后问答不是事件，终局后 `record.events`
  还可能被释放为空。
- RFC-030 / CR-025 的云端切换只改了 `VoiceStage` 的合成路径；`PostmortemPanel`
  最后改动在 `cf8041d`，早于 Cloud 切换（`1578ffd`）。

**复现**：旧代码渲染面板并触发问答，仅能观察到 `window.speechSynthesis.speak`；
不能发起任何 TTS 请求。本轮先写「成功时用 voiceAudio、不调用 speechSynthesis」
的回归测试与新端点的路由测试，确认修复前红，再按本 RFC 实现（见 §10）。

## 3. 服务端设计

### 3.1 端点与请求

`POST /api/games/:id/voice/postmortem`

| 项 | 契约 |
|---|---|
| 请求体 | 严格 `{ seat: number, text: string }`，不接受并将拒绝额外字段（包括 `voiceId` / `instruction`）；`text` trim 后 1–1000 个 Unicode 字符（`POSTMORTEM_VOICE_MAX_CHARS`） |
| 鉴权 | 与其他对局路由同一共享 session；不存在 / 不属于本会话统一 404 `GAME_NOT_FOUND` |
| 终局门槛 | `record.status === 'finished'` 且 `record.snapshot` 存在，否则 409 `NOT_FINISHED` |
| seat | 必须是本局 snapshot 中的 AI 席位：存在于 `snapshot.seats` 且 `seat !== (snapshot.playerSeat ?? record.playerSeat)`；玩家 seat / 越界 / 非本局 seat → 400 `VALIDATION_FAILED` |
| 成功 | 200，`content-type` 为实际合成类型（默认云端 `audio/mpeg`），`cache-control: no-store`，响应体为音频字节；响应不含 voiceId / 声线映射 / key |
| 失败 | provider 未配置或 `synthesizeVoice` 失败（超时/非 2xx/JSONL 错误等）→ 503，`{error: TTS_UNAVAILABLE | TTS_TIMEOUT | TTS_ERROR, message}`；未配置时 `TTS_UNAVAILABLE` 且不发网络 |

请求类型与上限在 `src/shared/postmortem.ts`：

```ts
export const POSTMORTEM_VOICE_MAX_CHARS = 1000;
export interface PostmortemVoiceRequest {
  seat: number;
  text: string;
}
```

服务端用 Zod `strictObject` 在 `src/server/routes/games.ts` 校验；校验顺序与既有
路由一致：先 session / 记录归属，再 finished + snapshot，再 body / seat，再 provider /
合成。任何分支都**不写** `record.events` / `record.snapshot`，不改变规则状态、
计时或 VoiceGate。

### 3.2 同局同席声线（snapshot 路径）

终局后 `record.events` 可能已被释放，所以本端点**不调用** `registry.stateOf`，也不
按 `seq` 找事件；只读 `record.snapshot`。`src/server/voice/postmortem.ts` 的
`postmortemVoiceRequest(...)` 负责构造：

```
playerSeat = snapshot.playerSeat ?? record.playerSeat
seatView   = { gameId: record.gameId,
               seats: snapshot.seats.map(s => ({ seat: s.seat, isPlayer: s.seat === playerSeat })) }
voicePool  = volcTtsVoicePool(env)
voiceId    = voiceIdForSeatInGame(voicePack, seatView, seat, voicePool)
```

- 有效 `voicePack` 时与对局 `/voice/synthesize` 使用**同一个**
  `voiceAssignmentsForGame` / `voiceIdForSeatInGame` 和同一个座位视图；默认云端只
  从 env `VOLC_TTS_VOICE_IDS` 解析出的 `volcTtsVoicePool(env)`（合法时即
  `SEED_TTS_MAPPED_VOICE_IDS` 的 10 条逻辑池）中抽 8，8 个 AI 席位互异，不选
  `vpack-11`…`vpack-20`、无单声线兜底。
- env 声线列表缺省 / 数量不对 / 空项 / 重复时 `volcTtsVoicePool(env)` 为 `null`，
  `postmortemVoiceRequest` 返回 503（路由回 `TTS_UNAVAILABLE`、不发 fetch、不改用
  单声线）。**CR-028 起 `voicePack === null` 同样返回 503**，不存在旧人格降级。
- `snapshot` 缺 `playerSeat` 的旧快照用 `record.playerSeat`；玩家座位不得合成
  （400）。快照中的 `snapshot.seats` 仍含 `seat` / `personaId`，足够构造视图；
  不因 `record.events=[]` 失败。
- `voicePack === null`（启动降级）时返回 503 `TTS_UNAVAILABLE`；CR-028 已删除旧 12 档
  `voice-<persona>` 与 `voiceProfileForPersona`，不降到本地或单声线。
- `voiceId` 只交给 `synthesizeVoice`；**不**出现在 HTTP 响应、body 错误或日志。

### 3.3 instruction 与合成

- `voiceDirection({ personaId: seat.personaId, phase: 'POSTMORTEM' })`；
  `PHASE_DIRECTION` 新增 `POSTMORTEM: '赛后拷问：放松自然，像私下聊天，语速平和，不端着'`
  （与人格 tone 拼在一起，已有 `voiceDirection` 的统一后缀不变）。不传 claim、不读
  其他席位思考或结构性私有数据。
- 复用 `synthesizeVoice(request, { cache: ttsCache })`：该 `ttsCache` 与
  `/voice/synthesize` 是同一个 `createVoiceTtsCache()` 实例（同一 `registerGameRoutes`
  closure）；缓存键包含 provider/model/映射后的声线/voiceId/instruction/text，
  相同请求第二次不再 fetch；失败不缓存。
- 成功 response 先设 `content-type: result.contentType` 与
  `cache-control: no-store` 再发送 `Buffer.from(result.audio)`；失败复用
  `synthesizeVoice` 已脱敏的 `result.code` / `result.message`（不回显上游 body、
  `VOLC_TTS_API_KEY`；路由不额外 `console.*`）。

## 4. 客户端设计

### 4.1 API 与接线

- `ApiClient.voicePostmortemAudio(gameId, seat, text): Promise<Blob | null>`：POST
  `/api/games/${gameId}/voice/postmortem`，body 仅 `JSON.stringify({ seat, text })`，
  `credentials: 'same-origin'`，成功返回 `response.blob()`；非 2xx 或网络异常返回
  `null`（与 `voiceAudio` 一致，调用方回退浏览器语音）。
- `App` 用 `useCallback` 生成 `voicePostmortemAudio` 并传给**两处** `ReplayPage`
  （`FINISHED` 且 replay 已有 / `view===null` 的已释放复盘分支）。
- `ReplayPage` 新增可选 `voicePostmortemAudio?: (seat: number, text: string) => Promise<Blob | null>`，
  作为 `PostmortemPanel` 的 `voiceAudio` 传入；`voiceEnabled`（默认 false 的
  ReplayPage prop，App 的 `voiceOn` 默认 true）语义不变。

### 4.2 触发时机（保持原样）

| 触发 | 文本 | seat |
|---|---|---|
| `pendingQuestion` 变化（AI 问真人，same object identity 只在设置时变化） | `` `${pendingQuestion.seat} 号问 ${pendingQuestion.target} 号：${pendingQuestion.question}` `` | `pendingQuestion.seat`（asker） |
| `history` 新增条目（原 `spokenHistory` 门闸） | `latest.answer` | `latest.target`（答话者） |

`voiceEnabled === false` 时两个触发点都不请求云端、不调用 `speakAnnouncement`
（与原来一致）。`voiceAudio` 未传时直接走浏览器语音。玩家自己的回答原本也按
`history` 规则播报（target = playerSeat），本轮不改变触发时机与文案。

### 4.3 优先云端播放 + 回退 + 队列

新增 `src/client/components/postmortem-voice.ts`（`usePostmortemVoice`）：

- `speak(seat, text)` 只入队；队列串行提升 `current`，上一条 `ended` / 浏览器语音
  结束前不开始下一条，队列多于一条不叠音。
- 当前句若 `voiceAudio` 存在：`await voiceAudio(seat, text)` → 非 null 则
  `URL.createObjectURL(blob)` + `new Audio(objectUrl)`，`onended` 推进队列；
  `audio.onerror`、`audio.play().catch(...)`（**包括** `NotAllowedError` 自动播放被拒）
  都回退 `speakAnnouncement(text, seat, window.speechSynthesis?.getVoices() ?? [])`。
- `voiceAudio` 抛错或返回 null、未传 `voiceAudio`、`speakAnnouncement` 抛错/不可用：
  回退浏览器语音；浏览器语音也不可用时结束当前句并继续队列（不卡死）。
- 组件卸载 / `voiceEnabled` 变 false：cancelled 标志使迟到 promise 不再播放；
  cleanup 对当前 `Audio` 清 handler、`pause()`、revoke object URL，并对浏览器
  utterance `speechSynthesis.cancel()`；清空队列。
- 成功走云端 Blob 播放时**不**调用 `speechSynthesis.speak`；`voiceEnabled` 关闭时
  不发任何 `voiceAudio` 请求。
- 不改 `VoiceStage` 的队列、心跳、`voiceStatus`、VoiceGate / TurnGate；赛后不向
  服务端发送 `voiceStatus`。

## 5. 边界与非目标

- 不改 `src/engine/`、事件、`GameState`、投影、LLM prompt / 赛后回答文本；新端点
  纯读 snapshot。
- 不改赛后拷问的状态机、轮转、投票、感想、历史与玩家回答输入。
- 不改对局 `VoiceStage`、`voiceStatus` 心跳、回合计时门闸、`/api/games/:id/voice`。
- 不新增依赖或客户端可见的声线 ID / 声线映射；不新增客户端上传。CR-027 新增的服务端 `VOLC_TTS_VOICE_IDS` 归 RFC-030 §3（本 RFC 的赛后路径只复用 env 解析出的 `voicePool`）。
- 不改 `/api/games/:id/voice/synthesize` 的按 seq 可见性契约与 `voiceSynthesisRequest`。
- 不为赛后问答新增 VoiceGate（赛后无计时）；不新增自动播放被拒的阻塞弹窗。

## 6. 验收标准

1. **端点 / 请求体**：新增 `POST /api/games/:id/voice/postmortem`；请求体严格只接受
   `{ seat, text }`（带 `voiceId` / `instruction` 等额外字段 400）；成功 200，返回
   实际音频 `content-type`（默认云端 `audio/mpeg`）和 `cache-control: no-store`，
   响应体为音频字节且不含 voiceId / key。
2. **终局与鉴权门槛**：仅 `record.status === 'finished'` 且 `record.snapshot` 存在可
   合成，否则 409 `NOT_FINISHED`；不存在 / 别的会话的统一 404 `GAME_NOT_FOUND`
   （不泄露存在性）；不写事件流 / 快照 / 状态 / 计时。
3. **seat 校验**：seat 必须是本局 snapshot 中的 AI 席位
   （存在且 `seat !== (snapshot.playerSeat ?? record.playerSeat)`）；玩家 seat、
   越界、缺失的 seat 都 400，不能由客户端选玩家席位或别的局。
4. **文本限制**：`text` trim 后必须 1–1000 个 Unicode 字符
   （`POSTMORTEM_VOICE_MAX_CHARS`）；空 / 纯空白 / 超长 400；边界 1000 可成功。
5. **同局同席声线一致**：默认云端用 env 解析出的 `volcTtsVoicePool(env)`（合法时即
   `SEED_TTS_MAPPED_VOICE_IDS`）作为 `availableIds`，与对局内同一
   `voiceAssignmentsForGame(pack, seatView, voicePool)` / `voiceIdForSeatInGame` 取声线；
   同局同席的 vpack→`S_` 映射与对局内该席一致，8 个 AI 是 8 条互异 `S_` 且全在 env
   配置的 10 条内，无单声线兜底；声线包不可用同样 503，不落到旧人格路径。
6. **已释放 / 旧快照**：`record.events=[]` 时仍能 200；snapshot 无 `playerSeat` 时用
   `record.playerSeat`；路由不从 `registry.stateOf` / replay 取状态。
7. **instruction**：用 `voiceDirection({ personaId, phase: 'POSTMORTEM' })`，新增
   POSTMORTEM 的放松自然阶段语气，并保留该席位人格 tone；不读其他席位 claim /
   思考；传给上游的请求仍是 `synthesizeVoice` 的 `{ text, voiceId, instruction }`，
   云端 body 的 text / instructions 与之一致。
8. **缓存与失败**：复用同一 `ttsCache` 与 `synthesizeVoice`；同 seat / text 命中
   缓存不重复 fetch；无 API key、云端声线配置缺省 / 格式错 / 重复 / 声线包不可用或
   TTS 失败 / 超时 → 503 的 `TTS_UNAVAILABLE` / `TTS_ERROR` / `TTS_TIMEOUT`，配置非法时
   不发 fetch；响应与 console / stdout 不含 key 或上游回显。
9. **客户端两个触发点**：`PostmortemPanel` 在 `pendingQuestion`（文本含问句、
   seat=asker）与 `history` 新增 answer（文本=answer、seat=target）调用传入的
   `voiceAudio(seat, text)`；`voiceEnabled=false` 时不请求也不播浏览器语音。
10. **成功优先云端**：`voiceAudio` 返回 Blob 时用 `Audio` 播放，成功播放不调用
    `window.speechSynthesis.speak`。
11. **回退**：未传 `voiceAudio`、返回 null / 抛错、`audio.onerror`、`audio.play()`
    被拒（含 `NotAllowedError`）→ 回退原 `speakAnnouncement(text, seat, voices)`，
    同文本、同 seat。
12. **队列与清理**：多条问答串行，上一条 ended / 浏览器语音结束前不播下一条；卸载
    或 `voiceEnabled=false` 时停止当前音频 / 浏览器语音、回收 object URL，
    迟到的 `voiceAudio` resolve 不再播放；不叠音。
13. **接线**：`ApiClient.voicePostmortemAudio(gameId, seat, text)` POST 该端点并返回
    Blob（非 2xx / 网络异常 null）；`App` 在终局与已释放局两个 `ReplayPage` 分支都传
    `voicePostmortemAudio`，`ReplayPage` 以 `voiceAudio` 传给 `PostmortemPanel`。
    不改 `VoiceStage`、VoiceGate / TurnGate、计时或游戏状态。
14. **文档与状态**：CR-026（Accepted）记录报障与决定；CR-027（Accepted）记录声线
    映射改由 `.env` 的 `VOLC_TTS_VOICE_IDS` 提供并改 RFC-029 / 030 / 031 为
    `Spec changed`（待复核）；`TEST-STRATEGY.md` 的 `## RFC-031` 计划先于实现，全部行
    回填 `existing`；`reviews/` 既有结论不改，未启动 reviewer，既有赛后 / 语音测试不回归。

## 7. 测试计划（详见 TEST-STRATEGY.md `## RFC-031`）

- **服务端（`tests/server/voice-postmortem-route.test.ts`）**：真实 `buildApp` +
  真实 `voice-pack`，env 注入 10 个互异 `S_TEST_*` fixture，fake `fetch` 才产生云端
  JSONL 响应（不发真网络，不读真实 key）。测端点契约、鉴权 / 终局 / seat / 长度、
  8 席 `S_TEST_*` 与 `voiceAssignmentsForGame(..., volcTtsVoicePool(env))` 精确一致；
  snapshot 缺失 `playerSeat` 的回退与 released records；instruction 与 POSTMORTEM
  tone；缓存；`VOLC_TTS_VOICE_IDS` 缺省 / 格式错 / 重复 → 503 `TTS_UNAVAILABLE` 且
  不发 fetch；503 / key / 上游 body 不泄露；调用前后 record 深度相等。
- **客户端（`tests/client/postmortem-voice.test.tsx`、`tests/client/postmortem-voice-app.test.tsx` + `tests/client/api.test.ts`）**：
  jsdom + fake `Audio` / `URL.createObjectURL` / `speechSynthesis` / `SpeechSynthesisUtterance`。
  测两个触发点的 seat / text、成功不调 speechSynthesis、null / 无回调 /
  `play()` 被拒 / onerror 回退、队列串行与卸载清理、`ReplayPage` 回调接线、
  `ApiClient` 请求与失败 null。
- **回归**：既有 `tests/client/postmortem.test.tsx`、`voice-stage.test.tsx`、
  server voice 路径和 game flow 不改断言；新代码只加可选参数。最终跑
  `pnpm typecheck`、`pnpm lint`、相关单测与 `pnpm test`（unit+client+meta）、
  `trace-check`。

## 8. 假设与开放问题

| ID | 假设 / 问题 | 本轮采用 |
|---|---|---|
| Q-031-1 | 赛后文本长度上限取多少？ | **(assumption)** 1000 个 Unicode 字符（与赛后 `history` 的 answer 上限一致）；超长服务端 400，客户端回退浏览器语音，不截断模型台词 |
| Q-031-2 | 旧快照没有 `playerSeat` 怎么办？ | 用 `record.playerSeat` 回退（与 lead 指示、已存的快照字段一致）；不靠客户端 seat |
| Q-031-3 | 无效 seat / 玩家 seat 的状态码？ | **(assumption)** 400 `VALIDATION_FAILED`（与既有 postmortem 请求校验一致）；404/409 留给归属与终局门槛 |
| Q-031-4 | 自动播放被 Chrome 拒绝怎么办？ | 按 lead 指示直接回退 `speakAnnouncement`（不含 VoiceStage 的点击恢复 UI；赛后无门闸、不阻塞） |
| Q-031-5 | 要不要为赛后挂 VoiceStage / voiceStatus？ | 不挂；复用不了事件 seq 契约，且会牵动门闸/计时。新端点 + 新 hook 独立，`VoiceStage` 零改动 |
| Q-031-6 | `voicePack` 为 null（启动降级）时怎么办？ | **已解决（CR-028，2026-12-18）**：返回 503 `TTS_UNAVAILABLE`、不发 fetch，客户端回退浏览器语音；旧 12 档 `voice-<persona>` 与单声线兜底已删除，不再降级到人格声线 |
| Q-031-7 | 任务提到的「quota」是什么？ | 仓库目前没有配额 / 限额模块或字段（`rg quota` 无结果）。本端点与既有 `/voice/synthesize` 一致返回 `content-type` 与 `cache-control: no-store`，不编造配额字段；若后续要配额会计另行立 RFC |

## 9. 依据

- `changes/CHANGE-REQUEST-026.md`（2026-12-18 Accepted）、
  `changes/CHANGE-REQUEST-027.md`（2026-12-18 Accepted）、`PRD.md` FR-42 / FR-49 /
  D60 / D61（v0.16）、`FEATURES.md` F58 / F65（v1.10）。
- RFC-023（赛后拷问契约）、RFC-025（播放/回退/VoiceGate）、RFC-027（人格演绎）、
  RFC-029（声线包抽样）、RFC-030（Seed TTS provider + 10 条映射）。
- 现有实现：`src/client/components/PostmortemPanel.tsx` 的两处
  `speakAnnouncement`；`src/server/routes/games.ts` 的 `/voice/synthesize` 与
  `/postmortem`；`src/server/voice/request.ts` / `voice-pack.ts` / `direction.ts` /
  `tts.ts`；`src/server/replay/snapshot.ts` 的 snapshot 座位字段。

## 10. Implementation Notes

> CR-030（2026-12-21）联动说明，原验收不变。RFC-037 的拷问导航不另建面板、队列或请求通道。同局同席、失败回退及防止重复播放保持原验收。

> 以下为按日期保留的历史实现记录；其中涉及本地 TTS、本地 sidecar、`VOLC_TTS_VOICE_ID` 单声线兜底或旧人格降级的描述均已被 **CR-028（2026-12-18）** 取代。现行规格以本文件顶部规范小节与 CR-028 Implementation Notes 为准。

### 2026-12-18 实现（CR-026；Status → Implemented，待 reviewer）

**根因复现（TDD 红）**：实现前先写测试并实跑：客户端
`tests/client/postmortem-voice.test.tsx` + `tests/client/api.test.ts` 为
**10 failed / 8 passed**（`voiceAudio` 新回调不会被调用、`voicePostmortemAudio` 不存在）；
服务端 `tests/server/voice-postmortem-route.test.ts` **7 failed**（新端点 404）。
实现后同一批测试全部为绿。

**服务端**：

- `src/shared/postmortem.ts`：新增 `PostmortemVoiceRequest`（`{ seat, text }`）与
  `POSTMORTEM_VOICE_MAX_CHARS = 1000`。
- `src/server/voice/postmortem.ts`（新）：只从 `record.snapshot.seats` +
  `snapshot.playerSeat ?? record.playerSeat` 构造 `VoicePackGameView`，用
  `voiceIdForSeatInGame(...)` 取该席位对局内同一条映射（cloud 传
  `SEED_TTS_MAPPED_VOICE_IDS`）；拒玩家座 / 无 persona；`voicePack === null` 时与对局
  降级一致退回 `voiceProfileForPersona(...).id`；`instruction =
  voiceDirection({ personaId, phase: 'POSTMORTEM' })`。
- `src/server/voice/direction.ts`：`PHASE_DIRECTION.POSTMORTEM` 新增
  「赛后拷问：放松自然，像私下聊天，语速平和，不端着」。
- `src/server/postmortem.ts`：`PostmortemVoiceRequestSchema` 用 `z.strictObject`
  （只许 `seat` / `text`，拒绝 `voiceId` / `instruction` 等额外字段），text trim 后
  1–1000 字。
- `src/server/routes/games.ts`：新增 `POST /api/games/:id/voice/postmortem`（session /
  `finished`+snapshot / strict body / AI seat / 复用 `ttsCache` 调 `synthesizeVoice` /
  200 `content-type` + `cache-control:no-store` / 未配置或上游失败 503 脱敏）；不写
  event/snapshot、不调用 stateOf、不记日志。

**客户端**：

- `src/client/api.ts`：`ApiClient.voicePostmortemAudio(gameId, seat, text)` POST 严格
  `{seat,text}`，成功返回 Blob，非 2xx / 网络异常返回 null。
- `src/client/components/postmortem-voice.ts`（新）：`usePostmortemVoice` 串行队列 +
  取消清理；优先 `voiceAudio` Blob→`Audio`，无回调 / null / reject / `onerror` /
  `play()` 被拒（含 `NotAllowedError`）回退 `speakAnnouncement`；卸载 / `voiceEnabled=false`
  pause + revoke object URL + 取消浏览器语音，迟到 resolve 不播放。
- `src/client/components/PostmortemPanel.tsx`：新增可选 `voiceAudio`；两个原触发点
  （`pendingQuestion` asker / `history` 新 answer 的 target）保持不变，只把直接
  `speakAnnouncement` 换成队列 hook。
- `src/client/pages/ReplayPage.tsx`：新增 `voicePostmortemAudio` prop 并以
  `voiceAudio` 传面板；`src/client/App.tsx`：两处 `ReplayPage`（已释放局 / 终局）
  都传 `api.voicePostmortemAudio` 回调。`VoiceStage` / VoiceGate / TurnGate / 游戏状态
  **零改动**。

**测试更新**：

- 新增 `tests/server/voice-postmortem-route.test.ts` + `tests/helpers/voice-postmortem-route.ts`
  （7 tests）：端点契约、8 抽 8 snapshot 映射与游戏内一致、released record、
  `playerSeat` 回退、错误 seat / 未 finished / 超长 / 鉴权 / 503 / key 不泄漏 / 缓存 /
  成功前后 record 深度相等。
- 新增 `tests/client/postmortem-voice.test.tsx`（13 tests）、
  `tests/client/postmortem-voice-app.test.tsx`（2 tests）、
  `tests/helpers/postmortem-voice.ts`；`tests/client/api.test.ts` 补 1 test。
- `tests/security/voice-pack-isolation.test.ts` 调整 `app.printRoutes()` 的树形打印
  断言（新增 voice 分支后 `/synthesize (POST)` 不再带 `/` 前缀），并断言
  `postmortem (POST)` 存在；安全断言未放宽。

**验证（2026-12-18 本机实跑）**：

- `pnpm typecheck` exit 0。
- `pnpm lint` exit 0。
- `pnpm format:check` exit 0。
- `pnpm test`（unit+client）→ **138 files / 1368 tests passed**；
  meta → **9 files / 50 tests passed**（`pnpm build` 由 meta 跑过）。
- `pnpm exec playwright test tests/e2e/postmortem.spec.ts tests/e2e/voice.spec.ts
  tests/e2e/voice-tts.spec.ts --project=chromium` → **3 passed**（42.6s；赛后 / 对局语音
  冒烟回归，无真实 TTS 调用）。
- `python3 .dsh/skills/manage-changes/scripts/trace-check.py .` → **0 failure(s) /
  16 warning(s)**（含 F58 / F65 split、RFC-031 implemented 未 reviewer 的既有格式
  warning）。
- 未启动 reviewer；`reviews/` 未改。

**说明 / 偏离**：

- 任务中提到的「quota」在仓库没有对应概念或字段（见 Q-031-7）；响应返回
  `content-type` + `cache-control: no-store`，不新增编造的配额字段。
- 文本上限取 1000（与 `history.answer` 的既有 schema 上限一致）。超过时服务端 400 →
  客户端 `voicePostmortemAudio` 返回 null → 浏览器语音，不静默截断。
- 无效 seat 返回 400（与既有 postmortem 校验一致），非 finished / 无 snapshot 409；
  玩家 seat 与缺失 seat 都按 400。
- **状态**：RFC-031 → `Implemented`（等 reviewer）。前置 RFC-023 / 025 / 027 / 029 / 030
  均 `Reviewed`；未改它们的 AC，未启动评审。

### 2026-12-18 CR-027：声线映射改由 `.env` 提供（Status → Spec changed，待复核）

- `VOLC_TTS_VOICE_IDS`（按 `vpack-01`…`vpack-10` 顺序，逗号分隔，必须恰好 10 个互异
  非空值）由 `volcTtsVoiceMap(env)` / `volcTtsVoicePool(env)` 解析；`S_` 值不再写死在
  源码。`postmortemVoiceRequest` 的 `provider` 参数由可选 `voicePool`（env 解析结果）
  取代；`PostmortemVoiceResult` 的失败带 `status`（400 / 503）。
- `routes/games.ts` 的赛后路由在 volc 且 pool 为 null 时返回 503 `TTS_UNAVAILABLE`
  （不发 fetch）；`/voice/synthesize` 同样 fail-safe，`voiceTts` 随
  `isVoiceTtsConfigured` 为 false。缺少 / 9 条 / 11 条 / 空项 / 重复 均由
  `tests/server/voice-seed-tts.test.ts` 覆盖；路由 503 由
  `tests/server/voice-postmortem-route.test.ts` 与 `voice-synth-route.test.ts` 覆盖。
- 测试全部显式 env 注入 10 个互异 `S_TEST_*` fixture（新
  `tests/helpers/voice-seed-env.ts`），并 `enableCloud()` 补 `VOLC_TTS_VOICE_IDS`。
  未改 `reviews/` 既有结论，未启动独立评审；RFC-031 → `Spec changed`（待复核）。
- 验证数字见 `RFCS.md` §8.144 与 CR-027 §8。


### 2026-12-18 CR-028：删除本地 TTS，赛后路径云端唯一（Status → Implemented，待复核）

- `src/server/voice/postmortem.ts`：`voicePool` 必填；`voicePool === null` 或 `voicePack === null` 都返回 503（不再用 `voiceProfileForPersona` / `voice-<persona>` / 单声线兜底）；`voiceIdForSeatInGame` 的 `availableIds` 必填。
- `src/server/routes/games.ts`：移除 provider 分支；`/voice/postmortem` 在缺 API key / 声线配置非法 / 声线包不可用 → 503 `TTS_UNAVAILABLE` 且不发 fetch，`GET /api/games/:id` 的 `voiceTts` 还需 `voicePack !== null`。
- 测试 `tests/server/voice-postmortem-route.test.ts` / `tests/helpers/voice-postmortem-route.ts` 去掉本地环境变量与 `VOLC_TTS_VOICE_ID` 兜底断言，只留云端 10 抽 8 与 fail-safe；`reviews/` 未改，未启动独立评审。验证见 CR-028 §8 与 RFCS §8.146。
