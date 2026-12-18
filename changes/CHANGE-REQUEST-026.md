# CHANGE-REQUEST-026 · 赛后拷问的 AI 问话与回答改走同局 Seed TTS 云端克隆声线

**状态**: 已接受（2026-12-18，用户报障后 lead 转达决定）
**提出日期**: 2026-12-18
**依据**: 用户赛后复盘报障「声线不正确，听起来不是克隆人声」。lead 初步定位到
`PostmortemPanel` 的两处 `useEffect` 仍在直接 `speakAnnouncement(...)`，而复盘页没有挂
`VoiceStage`；用户决定把赛后拷问的 AI 问话与 AI 回答也接到该局同席的 Seed TTS 3.0
云端克隆声线，失败仍回退浏览器语音。
**分类**: Feature Modification / Technical Change；Medium；Should have（F58、F65）
**Decision**: Accepted
**收口**: 新建 **RFC-031**（Status → `Implemented`，待 reviewer）；PRD v0.15、FEATURES
v1.9、TEST-STRATEGY v1.49、RFCS v2.264 同步；不改 `reviews/`，不启动 reviewer。

## 1. 总结与建议

### 1.1 报障与根因（systematic debugging）

用户听到的不是该局克隆人声，根因在**赛后路径从未接入云端 TTS**，不是对局
`VoiceStage` 的问题：

- 修复前 `src/client/components/PostmortemPanel.tsx:287-300` 的两个 `useEffect`
  直接调用浏览器 `speakAnnouncement(...)`：`pendingQuestion`（AI 问话，asker seat）
  与 `history` 新增 answer（答话，target seat）；组件没有 `voiceAudio` 回调，也没有
  `Audio` 播放或队列。
- `ReplayPage` 从来没有挂 `VoiceStage`；`VoiceStage` 只在 `App` 的对局分支里挂
  （`src/client/App.tsx:698`）。复盘页只是在 `ReplayPage` 中放了 `PostmortemPanel`。
- `ApiClient` 只有 `voiceAudio(gameId, seq)`；服务端只有
  `POST /api/games/:id/voice/synthesize`，它要求按 `seq` 找可见发言事件，而赛后
  问答不是事件流的一部分。终局后事件流还会被释放（`record.events` 为空），只剩
  `record.snapshot`；所以不能复用按 seq 的端点，也不能读 `registry.stateOf(record)`。
- 最近把默认 AI 语音切到云端、补齐 10 条复刻声线映射的 RFC-030 / CR-025
  （`1578ffd`、`6f35b29`）只改到 `VoiceStage` 的 `/voice/synthesize` 路径；
  `PostmortemPanel` 最后一次改动（`cf8041d`）早于这次切换，仍是纯浏览器语音。

**复现**：修复前渲染 `PostmortemPanel` 并触发一次问答，只能观察到
`window.speechSynthesis.speak` 被调用；没有任何发起 TTS 请求的入口（组件没有
voice 回调参数，`ApiClient` 也没有赛后音频方法）。本轮按 TDD 先写客户端与路由的
失败回归测试（见 §5），确认红后再实现；证据只引用文件与测试名，不记录任何 key。

### 1.2 用户决定（2026-12-18）

1. 赛后拷问的 **AI 问话**（asker seat）与 **AI 回答**（target seat）都走 Seed TTS 3.0
   云端克隆声线，并与**该席位本局对局时的声线一致**（同一个 vpack→S_ 映射）。
2. 新增专用服务端点 `POST /api/games/:id/voice/postmortem`（或等价最佳设计）；请求体
   只由前端传 `{ seat, text }`（台词为赛后已公开的模型台词），服务端校验 seat 是本局
   AI 席位、仅 `finished` 且有 `snapshot`、校验共享 session，并限长度。
3. 赛后 state 可能已释放：声线映射应尽量从 `record.snapshot.seats` 与
   `snapshot.playerSeat ?? record.playerSeat` 构造 `voiceAssignmentsForGame` 的座位
   视图，确保同局同席一致。`instruction` 用 `voiceDirection` 加 `POSTMORTEM` 放松自然
   的语境；复用 `synthesizeVoice` / 缓存；失败 503。
4. 客户端保留原来的两个触发时机，优先请求云端音频并播放；没有端点 / 失败 / 自动
   播放被拒时回退原浏览器 `speechSynthesis`。加入队列与取消清理，防止多条回答叠音。
   给 `ReplayPage` / `App` 接回调（`ApiClient.voicePostmortemAudio`）。
5. 不改对局 `VoiceStage`、轮次门闸和游戏状态；不把 stdout / key 泄漏。
6. 文档与状态按 `/manage-changes` 同步，新建 RFC-031；不启动 reviewer。

**建议并已落地**：新 RFC-031 + 上述服务端/客户端/测试/文档改动，全部在同一个提交
完成；`RFCS.md` 中 RFC-031 记 `Implemented` 等待评审。

## 2. 影响分析

### 2.1 逐文件修改清单

| 文件 | 修改 |
|---|---|
| `PRD.md` | FR-42 补赛后问答云端声线、同局同席一致与回退；FR-49 指向赛后同席复用；新增 D60；v0.14 → v0.15 |
| `FEATURES.md` | F58 新增 AC6（赛后 AI 问话与回答走该席位云端声线、回退、排队不叠音）；F65 AC1 补赛后问答同席复用；v1.8 → v1.9 |
| `RULES.md` | 不改；SEC-1 / SEC-5 / SEC-8 / RUL-21 / RUL-24 已覆盖（不新增规则 ID） |
| `RFCs/RFC-031-postmortem-cloud-voice.md`（新） | 根因、端点与快照声线映射设计、客户端队列与回退、14 条 AC、测试计划与 Implementation Notes |
| `RFCs/RFC-023-postmortem-interrogation.md` | 文末补 CR-026 指针（赛后问答语音改由 RFC-031 验收）；原 AC 与 Reviewed 状态不变 |
| `RFCs/RFC-030-seed-tts-cloud-provider.md` | 文末补 CR-026 指针（赛后问答复用同 provider / 映射）；原 AC 与 Reviewed 状态不变 |
| `RFCS.md` | 状态总表加 RFC-031（Implemented）、复杂度统计、依赖表、§8.142 CR-026 记录、变更历史 v2.264 |
| `TEST-STRATEGY.md` | 新增 `## RFC-031` 14 条 AC / 14 行计划（先于实现写入，全部回填 existing）；总览 410 / 333 / 8；v1.49 |
| `src/shared/postmortem.ts` | 新增 `PostmortemVoiceRequest`（`{seat,text}`）与 `POSTMORTEM_VOICE_MAX_CHARS` |
| `src/server/voice/direction.ts` | `PHASE_DIRECTION` 新增 `POSTMORTEM` 的放松自然语气 |
| `src/server/voice/postmortem.ts`（新） | 从 snapshot 座位视图取同局同席 voiceId、构造 `voiceDirection` 请求、校验 AI 席位 |
| `src/server/routes/games.ts` | 新增 `POST /api/games/:id/voice/postmortem`：session/终局/快照/seat/文本/503/缓存/content-type |
| `src/client/api.ts` | 新增 `voicePostmortemAudio(gameId, seat, text)`（POST `{seat,text}`，失败 null） |
| `src/client/components/postmortem-voice.ts`（新） | 串行队列 + 取消清理：优先 `voiceAudio` Blob→`Audio` 播放，失败/被拒回退 `speakAnnouncement` |
| `src/client/components/PostmortemPanel.tsx` | 新增可选 `voiceAudio`；保留 `pendingQuestion`（asker）与 `history` 新 answer（target）两个触发时机，改用 hook |
| `src/client/pages/ReplayPage.tsx` | 新增 `voicePostmortemAudio` prop 并作为 `voiceAudio` 传给 `PostmortemPanel` |
| `src/client/App.tsx` | 两处 `ReplayPage`（终局 / 已释放局）都传 `api.voicePostmortemAudio` 回调 |
| `tests/server/voice-postmortem-route.test.ts`（新） + `tests/helpers/voice-postmortem-route.ts`（新） | 端点契约、同局同席 8 抽 8 映射一致、snapshot（含已释放、playerSeat 回退）、错误 seat / 非 finished / 超长 / 鉴权 / 503 / key 不泄露 / 缓存 / 不改状态（7 tests） |
| `tests/client/postmortem-voice.test.tsx`（新） + `tests/helpers/postmortem-voice.ts`（新） | `PostmortemPanel` 两个触发点、成功不调 speech、null / 无端点 / 自动播放被拒回退、队列与卸载清理、`ReplayPage` 接线（13 tests） |
| `tests/client/postmortem-voice-app.test.tsx`（新） | App 两处 `ReplayPage`（已释放局 / FINISHED）把 `api.voicePostmortemAudio` 接到面板（2 tests） |
| `tests/security/voice-pack-isolation.test.ts` | 适配新增 voice 子路由后 `app.printRoutes()` 的树形打印断言（仍断言 synthesize / postmortem 路由存在，安全断言未放宽） |
| `tests/client/api.test.ts` | 补 `voicePostmortemAudio` 请求路径 / body / Blob / null 回归 |
| `changes/CHANGE-REQUEST-026.md`（本文件） | 新建，记录报障、决定、影响、备选与测试策略 |

**明确不改**：`src/client/components/VoiceStage.tsx`、`src/engine/`、事件流/共享状态
schemas、`src/shared/api.ts` 的既有字段、VoiceGate / TurnGate、对局计时、`reviews/`。

### 2.2 受影响的既有 RFC / 状态

- **新 RFC-031**（F58、F65，依赖 RFC-023 / 025 / 027 / 029 / 030，全部 Reviewed）：
  Status → `Implemented`（待 reviewer）。
- **RFC-023**（Reviewed）：AC 未变，只补 CR-026 指针；赛后问答语音的新验收归 RFC-031。
- **RFC-030**（Reviewed）：AC 未变（仍是 provider / 契约 / JSONL / 503 / 缓存 / 安全 /
  声线池），只补赛后路径复用说明；不将其状态改掉。
- **RFC-025 / RFC-027 / RFC-029**：行为不变，无 AC 改写；本轮不触碰 `VoiceStage`。
- 未改 `reviews/` 任何既有结论，未启动独立评审。

### 2.3 接口（新增）

`POST /api/games/:id/voice/postmortem`，请求体严格 `{ seat: number, text: string }`：

- 共享 session（同其他对局路由，404 不泄露存在性）；
- 仅 `record.status === 'finished'` 且 `record.snapshot` 存在（否则 409
  `NOT_FINISHED`）；
- seat 为本局 snapshot 的 AI 席位（不能是玩家 seat）、越界 / 非本局 seat → 400；
  `seat` 不能由客户端带 `voiceId` 或 `instruction` 覆盖（严格对象拒绝额外字段）；
- `text` trim 后 1–1000 Unicode 字符（`POSTMORTEM_VOICE_MAX_CHARS`）；
- 成功：200，`content-type` 用 `synthesizeVoice` 的返回类型（默认云端
  `audio/mpeg`），`cache-control: no-store`，响应体是音频字节，不含 voiceId / key；
- provider 未配置或合成失败/超时 → 503（`TTS_UNAVAILABLE` / `TTS_ERROR` /
  `TTS_TIMEOUT`，消息脱敏），不泄露 key、上游响应体、stdout。

## 3. 冲突检查

- **RULES**：不违反。SEC-1 / SEC-5（API key 与严格视野）、SEC-8（`VOLC_TTS_API_KEY`
  只服务端、不入 client/日志/错误）、RUL-21（只播该玩家可见的公开内容）与 RUL-24
  （声线资料隔离、云端只接收台词文本/声线 ID/演绎指令）继续成立。新增端点只接受
  赛后**已公开**的模型台词（`snapshot` 已公开全部身份，赛后问答本来就是公开文本），
  不引入新事件、不读隐藏思考、不把 voiceId 下发客户端。**不需要新增规则 ID**。
- **PRD / FEATURES**：原 FR-42 / F58 只写赛后拷问文本，未写语音；本轮显式补上「赛后
  同席云端声线 + 回退」。FR-49 / F65 原「AI 发言」的云端声线口径不变，本轮只扩展
  到赛后 AI 问话与回答，并沿用 D58 / D59 的 10 条复刻声线池；不推翻 D55–D59。
- **PRD D55 补充（失败先回退浏览器语音）**：保持；赛后路径同样先云端→浏览器语音，
  且在 `voiceEnabled=false` 时不发请求、不播。
- **RFC-025（VoiceStage / VoiceGate / TurnGate）**：赛后不是对局，不挂 VoiceStage，
  不上报 `voiceStatus`，不触达门闸、计时或游戏状态；因此不会改变对局语音的 AC。
- **RFC-024 / CR-025 声线隔离**：赛后只把该席位的公开台词文本 + 该席位声线 ID +
  演绎指令发往云端；参考音频、转写、清单不上云、不进 client。
- **旧 CHANGE-REQUEST-025**：其「默认云端、10 条映射、10 抽 8」保持不变；本轮完全
  复用这些映射，不选 `VOLC_TTS_VOICE_ID` 单声线兜底（映射存在时）。
- **既有评审**：不改 `reviews/` 结论；RFC-031 自己等 reviewer。

## 4. 备选方案与被拒理由

| 方案 | 结论 |
|---|---|
| 复用 `POST /voice/synthesize`，让客户端传 `seq` 或文本 | **拒绝**：该端点按事件 `seq` 校验可见性；赛后问答不在事件流里，终局 release 后 `events` 为空。若改成客户端直接传文本又绕过服务端可信选择，也破坏“只信事件”的边界 |
| 客户端直接调火山 Seed TTS | **拒绝**：会泄露 `VOLC_TTS_API_KEY`（SEC-8），且客户端可任选 voiceId，违反同局同席一致性 |
| 客户端传 `voiceId` / `instruction`，服务端只加校验 | **拒绝**：客户端可挑玩家席位或别的局声线；服务端必须从本局 snapshot 自己算。请求体严格只有 `{seat,text}` |
| 赛后挂 `VoiceStage` | **拒绝**：会把对局语音队列、`voiceStatus` 心跳、VoiceGate/TurnGate 带进复盘；赛后无阶段计时，且 `VoiceStage` 按事件 seq 请求音频——赛后问答不是事件。也违反「别影响对局 VoiceStage / 轮次门闸」 |
| 从 `record.events` replay / `registry.stateOf(record)` 构造座位视图 | **拒绝**：终局 release 后 events 为空，事后合成的 snapshot 才是赛后仍存在的权威；要用 `snapshot.seats` + `snapshot.playerSeat ?? record.playerSeat` 重建 |
| 直接复用人格声线 `voice-<persona>` 或 `VOLC_TTS_VOICE_ID` 单声线 | **拒绝**：与对局中该席位的 vpack→S_ 映射不一致，用户听到的不是同局克隆声线 |
| 只把浏览器 `speechSynthesis` 的音色调高/换声 | **拒绝**：无法得到该局克隆声线；用户报障就是这个行为 |
| 只按 `pendingQuestion` 播、不播 history answer | **拒绝**：用户明确要求问话（asker）与答话（target）都走云端，保持原两个触发点 |
| 采用 Chrome 自动播放被拒停留等点击（VoiceStage 做法） | **拒绝**：本轮要求「自动播放被拒时保留原浏览器 speechSynth 回退」；赛后无门闸，回退即可，不新增阻塞 UI |
| 所有回答各自 `void play()`，不排队 | **拒绝**：多条回答会叠音；必须每次只播一条、结束再下一条并做卸载清理 |
| 新端点读完 snapshot 后写回 record | **拒绝**：纯读；不改 `events` / `snapshot` / `state` / 计时 |

## 5. 测试 / 验证策略

测试计划先写进 `TEST-STRATEGY.md` 的 `## RFC-031`（14 条 AC / 14 行，全部
`existing` 回填），再实现。按 TDD 先写失败回归测试：修复前 `PostmortemPanel` 无
`voiceAudio` 入口 → 客户端「成功时只走云端音频、不调用 speechSynthesis」测试先红；
修复前新端点 404 → 路由测试先红。核心断言：

- **同局同席 voiceId 一致**：真实 `voice-pack` 下，snapshot 座位视图
  （`snapshot.seats` 映射 `isPlayer = seat === (snapshot.playerSeat ?? record.playerSeat)`）
  的 8 席映射与游戏内 `voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS)`
  8 抽 8 完全一致；8 个 `S_` 互异且全在 10 条映射内，不是 `VOLC_TTS_VOICE_ID`。
- **已释放 / 旧快照**：`record.events=[]`、只留 snapshot 仍能 200；snapshot 无
  `playerSeat` 时用 `record.playerSeat`；`seat = 玩家座` 400。
- **拒绝面**：跨会话 / 不存在 404；非 finished / 无 snapshot 409；seat 非 AI / 越界
  400；空文本 / 超 1000 字 400；额外 `voiceId` 字段 400。
- **503 与脱敏**：provider 未配置 / 上游失败 → 503，响应与 console / stdout 不含
  `VOLC_TTS_API_KEY` 或上游回显；不发网络（未配置时）。
- **缓存 / 不改状态**：同 seat 同 text 第二次命中缓存不 fetch，成功前后 record 深度
  相等（events / snapshot / state 不变）。
- **客户端**：`PostmortemPanel` 的 `pendingQuestion`（asker）与 history 新 answer
  （target）都调 `voiceAudio`；成功用 `Audio` 且 `speechSynthesis.speak` 零调用；
  `null` / 未传 `voiceAudio` / `play()` 被 `NotAllowedError` 拒绝 / `onerror` 回退浏览器
  语音；多条回答串行不叠音；卸载 / `voiceEnabled=false` 时 pause + revoke object URL，
  迟到 resolve 不再播放；`ReplayPage` 把 `voicePostmortemAudio` 传给面板；
  `ApiClient.voicePostmortemAudio` 发 `{seat,text}` 并把非 2xx / 网络失败变 null。
- **回归**：`VoiceStage`、对局语音、轮次门闸、postmortem 既有测试全绿；`pnpm typecheck`
  / `pnpm lint` / `pnpm test` / trace-check（0 FAIL）。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| snapshot 座位视图与游戏内 state 不一致 | 只读 `snapshot.seats` + `snapshot.playerSeat ?? record.playerSeat`；测试逐席对比 `voiceAssignmentsForGame` 的 8 席结果与 `S_` 映射；不读 `stateOf` 或事件 |
| 旧快照没有 `playerSeat`（已释放局） | 用 `record.playerSeat` 回退；专门测试 |
| 客户端可伪造 seat / voiceId / 超长文本 / 非终局 | 服务端严格 schema、seat ∈ snapshot 的 AI 席位、仅 finished+snapshot、文本 1–1000 字；不接收 voiceId / instruction |
| 赛后问答超过 1000 字（模型长回答） | 服务端 400 → 客户端 `voicePostmortemAudio` 返回 null → 回退浏览器语音；不影响文字与对局、不把长度当静默截断 |
| 多条回答叠加 / 卸载后残留音频 | hook 串行队列，一次只播一条；卸载 / 禁用时 pause + `speechSynthesis.cancel()` + revoke object URL；迟到 promise 以 cancelled/token 丢弃 |
| 自动播放被 Chrome 拒绝 | `audio.play()` reject 一律（含 `NotAllowedError`）回退 `speakAnnouncement`，不新增阻塞门闸 |
| 云端失败 / key 泄漏 | 复用 `synthesizeVoice` 的统一 503 脱敏；响应不回显上游 body/key；测试对 console / stdout / body 做扫描 |
| 长度 / 快照校验误伤历史局 | 只影响新端点；旧 `/postmortem` 与 `voice/synthesize` 接受的标准不变，既有测试回归 |

## 7. 决策记录

- 2026-12-18：用户报障后由 lead 转达决定，按本 CR §1.2 实施；**Accepted**。选择「新 RFC-031
  + 新端点 + 客户端队列回退」方案，拒绝上表替代；同一提交完成文档、代码、测试与状态。
- 不启动 reviewer；`RFCS.md` 中 RFC-031 记 `Implemented`，等 reviewer 复核。
