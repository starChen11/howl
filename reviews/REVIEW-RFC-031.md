# REVIEW-RFC-031 · RFC-031 Round 1 独立评审

- **评审日期**：2026-12-18
- **评审对象**：HEAD `1aee654`（实现提交 `1aee654`，父提交 `de1e0f1`）
- **评审依据**：`PRD.md` v0.15、`FEATURES.md` v1.9、`RULES.md` v1.17、`RFCs/RFC-031-postmortem-cloud-voice.md`、`TEST-STRATEGY.md` v1.49、`RFCS.md` v2.264、`changes/CHANGE-REQUEST-026.md`
- **评审方式**：全新上下文；只凭仓库文件并实跑，未把 `## Implementation Notes` 的自述当作证据；未改 `src/`（变异探针均已恢复）。
- **最终结论**：**Reviewed**（无阻塞；非阻塞测试缺口见 N1–N6）

## Round 1 -- 2026-12-18

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`。评审开始、探针结束与写文档前 `git status --porcelain` 均为空；未 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
（exit 0）

$ pnpm test
 Test Files  138 passed (138)
      Tests  1368 passed (1368)          # unit + client；27.53s
 Test Files  9 passed (9)
      Tests  50 passed (50)              # meta；54.87s；内含 pnpm build exit 0
（exit 0）

$ pnpm test:e2e
  23 passed (4.8m)                       # chromium + firefox
（exit 0）

$ python3 .dsh/skills/manage-changes/scripts/trace-check.py .
  68 requirements, 65 features, 90 rules, 31 RFCs
  WARN  RFC-031 is implemented but not reviewed -- run /review-rfc 031
  0 failure(s), 16 warning(s)            # 评审前；其余 15 条为既有 split / F45 告警
```

- **build**：`pnpm test` 的 meta 用例 `tests/meta/commands.test.ts` 实跑 `pnpm build`（exit 0，588ms）与 `pnpm start` 健康检查通过，因此本轮没有单独再跑 build。
- **探针后复跑**：确认 `git status --porcelain` 为空后重跑 `pnpm test` → unit+client **138 files / 1368 tests passed**（24.41s）、meta **9 files / 50 tests passed**（53.43s），exit 0。
- **TDD 先红后绿不可独立复核**：Implementation Notes 记的「实现前 10 failed / 8 passed + 7 failed」是自述；实现、测试计划与代码在同一个提交 `1aee654` 里，git 历史无法证明先后。本轮用下列变异探针（§5）替代作为「测试会不会红」的证据，不把自述当证据。

### 2. Product Type 与检查范围

`PRD.md` 的 Product Type 为 **game（主）+ web app（交付形态）**。RFC-031 同时改服务端 API 与客户端面板，但**不改** `src/engine/`、事件、`GameState`、投影、`VoiceStage` / VoiceGate / TurnGate 与计时（`git show --stat 1aee654` 核对）。因此规则状态机、严格视野投影、无障碍/响应式专项为 **N/A**（本 RFC 无相关 diff，既有 e2e 仍全绿）。按 web app + service/API 检查：根因路径、端点契约、鉴权/授权、snapshot 声线映射、错误与脱敏、缓存、客户端队列/回退/接线、文档与状态。

### 3. 逐条验收标准（会红 / 不会红）

| AC | 结论 | 会红的行为与证据 |
|---|---|---|
| 1 端点 / 请求体 | **PASS** | `src/server/routes/games.ts:424-479` + `src/server/postmortem.ts:73-76`（`z.strictObject`，trim 后 1–1000）。`tests/server/voice-postmortem-route.test.ts:37-108` 断言 200、`audio/mpeg`、`cache-control:no-store`、精确字节 `[7,8,9]`、响应无 key/`vpack-`/`S_`；`:282-295` 的额外 `voiceId` / `instruction` 字段 400 且不 fetch。**S-P5**（strictObject→object）→ 1 failed / 6 passed；**S-P8**（去 max）→ 1 failed / 6 passed。 |
| 2 终局与鉴权门槛 | **PASS** | `:239-272` 未结束 409、finished 无 snapshot 409、别会话 404 `GAME_NOT_FOUND`、不存在 404；`:167-197` 已释放局 200 且 `stateOf` 不被调；`:44,107` 成功前后 `GameRecord` 深度相等。**S-P6**（去 finished+snapshot 门槛）→ 1 failed / 6 passed；**S-P7**（去 session 归属）→ 1 failed / 6 passed；**S-P11**（路由里加 `registry.stateOf(record)`）→ 1 failed / 6 passed。缺口见 N4（失败路径记录相等、`voiceStatus` 未 spy）。 |
| 3 seat 校验 | **PASS** | `:282-290` seat=玩家座 / 0 / 99 → 400；`:199-235` snapshot 无 `playerSeat` 时用 `record.playerSeat`，仍拒玩家座、合法 AI 席 200。**S-P2**（座位视图全标 isPlayer=false）→ 3 failed / 4 passed。计划写到的「缺 `seat` 字段」没有用例（schema 探针确认 400，见 N4）。**S-P9** 诊断：删掉显式 `speaker.seat === playerSeat` 守卫后 7/7 仍绿——玩家席本来 `personaId=null`，会落到「没有音色档案」的 400；有效结果同 AC，但这条守卫未被单测锁住（非阻塞）。 |
| 4 文本限制 | **PASS** | `:286-305` 空白 400、1001 字 400、1000 字 200 且上游 text 长度 1000、错误 400 不 fetch；`:46-49,64` trim 后发送。**S-P8** 红。额外 schema 探针：600 / 1000 个 emoji 均被接受（Zod 按 Unicode 码点计长），缺 seat 与纯空白被拒——「Unicode 字符」字面成立。 |
| 5 同局同席声线一致 | **PASS** | `:110-165` 逐席（2..9）调端点，8 个 URL 的 `S_` 互异、全在 10 条映射、不等于 `VOLC_TTS_VOICE_ID` 单声线，并逐席等于 `voiceAssignmentsForGame(pack, snapshotSeatView, SEED_TTS_MAPPED_VOICE_IDS)`，且 snapshot 视图 = state 视图；同席换 text 同一 `S_`。**S-P1**（云端忽略 10 条池）→ 4 failed / 3 passed；**S-P2** → 3 failed / 4 passed。 |
| 6 已释放 / 旧快照 | **PASS** | `:167-197` `record.events=[]` 仍 200 且映射与 state 一致、`stateOf` 未调；`:199-235` snapshot 无 `playerSeat` 回退 `record.playerSeat`。**S-P11**（加 `stateOf`）红。**S-P10** 诊断：把 `snapshot.playerSeat ?? record.playerSeat` 改成只读 `record.playerSeat` 后 7/7 仍绿——fixture 里两者恒等，precedence 没有被单独锁；不影响实际行为（正常记录两者同源），非阻塞。 |
| 7 instruction | **PASS** | `src/server/voice/direction.ts:27` 新增 POSTMORTEM 文案；`src/server/voice/postmortem.ts:73` 只传 `{personaId, phase:'POSTMORTEM'}`，不传 claim。`tests/server/voice-postmortem-route.test.ts:65-73` 断言 cloud `voice_settings.instructions[0] === voiceDirection({personaId:'careful', phase:'POSTMORTEM'})`，含「放松自然」与人格 tone 文本。**S-P3**（POSTMORTEM→DAY_SPEECH）→ 1 failed / 6 passed。 |
| 8 缓存与失败 | **PASS** | `:90-104` 同 seat/text 第二次不上游 fetch、换 text 再 fetch；`:307-359` 未配置 → 503 `TTS_UNAVAILABLE` 且 `fetch` 未调、上游 500 回显 key/密文 → 503 `TTS_ERROR` 且响应/console/stdout/stderr 无 key 与上游回显、超时 → 503 `TTS_TIMEOUT`。**S-P4**（postmortem 路由去 `cache: ttsCache`）→ 1 failed / 6 passed；缓存与 synthesize 同一 `ttsCache`（`games.ts:137,412,472`）。 |
| 9 客户端两个触发点 | **PASS** | `tests/client/postmortem-voice.test.tsx:131-169` pendingQuestion 用 asker=2 且文本为「2 号问 1 号：…」；`:171-183` history 新 answer 用 target=2、文本=answer；`:185-223` `voiceEnabled=false` 两个触发点都不调 `voiceAudio`、不调 `speak`。 |
| 10 成功优先云端 | **PASS** | `:131-169` 断言建 `Audio`（blob URL）、`play()`、`onended` 推进，同时 `speechSynthesis.speak` 零调用；`:282-303` `onended` 后下一条。**C-P1**（hook 忽略 voiceAudio）→ 9 failed / 4 passed。 |
| 11 回退 | **PASS** | `:226-279` 无回调、null、reject、`play()` 被 `NotAllowedError` 拒、`audio.onerror` 五条都回退 `speakAnnouncement`，文本正确；无回调用例另断言 `rate` / `pitch === voiceStyleFor(2)`（同 seat）。**C-P2**（禁用浏览器回退）→ 4 failed / 9 passed。 |
| 12 队列与清理 | **PASS（缺口 N1/N2/N5）** | `:281-375` 两条 answer 串行（第一条 ended 前只有 1 个 Audio、voiceAudio 只调 1 次）、卸载 pause + revoke、卸载后迟到 resolve 不再 `new Audio`、`voiceEnabled=false` pause + revoke。**C-P3**（去掉 `current === null` 串行条件）→ 1 failed / 12 passed；**C-P4**（去 revoke）→ 2 failed / 11 passed；**C-P5**（去 pause）→ 2 failed / 11 passed；**C-P6**（cleanup 不置 cancelled）→ 1 failed / 12 passed。缺口：**C-P7**（去 `speechSynthesis.cancel()`）→ 13/13 仍绿；没有「浏览器语音 onend 才推进下一条」的用例；正常 ended 后的 revoke 也没有断言（见 N1/N2/N5）。 |
| 13 接线 | **PASS（缺口 N3）** | `tests/client/api.test.ts:82-116` 断言 POST 路径、`credentials:'same-origin'`、body 恰好 `{seat,text}`、成功 Blob；`postmortem-voice.test.tsx:378-395` 断言 `ReplayPage` 把 `voicePostmortemAudio` 当 `voiceAudio` 用；`postmortem-voice-app.test.tsx` 两条分别打已释放 / FINISHED 分支（`App.tsx:462,494`）。**C-P9**（拆掉 ReplayPage 接线）→ 1 failed / 12 passed；**C-P11**（拆掉 FINISHED 分支传参）→ 1 failed / 1 passed。**C-P10** 诊断：删掉 `if (!response.ok) return null;` 后 `api.test.ts` 6/6 仍绿——非 2xx 用例的假响应没有 `blob`，删检查也会走 catch 返回 null（见 N3）。 |
| 14 文档与状态 | **PASS** | 逐文件核对：PRD v0.15（FR-42 / FR-49 / D60）、FEATURES v1.9（F58 AC6 / F65 AC1）、RULES v1.17（无需改，SEC-1/5/8、RUL-21/24 已覆盖）、TEST-STRATEGY v1.49（`## RFC-031` 14 AC / 14 行，全部 existing）、CR-026 Accepted、RFC-023 / RFC-030 仅补 CR-026 指针且仍 Reviewed、`RFCS.md` v2.264 列 RFC-031 为 Implemented 且前置 023/025/027/029/030 均 Reviewed。trace-check 评审前 **0 FAIL / 16 WARN**（含「RFC-031 implemented 未 reviewer」）。既有 `postmortem.test.tsx` / `voice-stage.test.tsx` / voice server 测试全绿。 |

### 4. 评审维度

#### 4.1 RFC Adherence — **PASS**

根因修复成立：`PostmortemPanel.tsx:62` 用 `usePostmortemVoice(voiceEnabled, voiceAudio)`，原两处 `useEffect`（`:291-304`）不再直接 `speakAnnouncement`，只调 `speakPostmortem(asker, …)` / `speakPostmortem(target, answer)`；`ReplayPage` 新增可选 `voicePostmortemAudio`，`App` 的两处 `ReplayPage` 都由 `api.voicePostmortemAudio` 传回调。服务端新端点只读 `record.snapshot` 构造 `VoicePackGameView`，经同一 `voiceIdForSeatInGame(…, provider === 'volc' ? SEED_TTS_MAPPED_VOICE_IDS : undefined)` 取声线，`voiceDirection` 用 POSTMORTEM；`synthesizeVoice` + 同一 `ttsCache`；`voicePack === null` 的启动降级分支对齐对局路径（`voiceProfileForPersona(...).id`）。14 条 AC 满足；无未登记的偏离；`VoiceStage`、VoiceGate、TurnGate、engine、state、投影、事件流、`/voice/synthesize` 均无 diff。Implementation Notes 的「先红后绿」是自述，未作为证据（见 §1）。

#### 4.2 RULES Compliance — **PASS**

未改 `src/engine/`（ARCH-1）、服务端仍持有状态与音频（ARCH-9 / SEC-5：新端点只返回音频字节，不下发 state / voiceId）；`VOLC_TTS_API_KEY` 只在服务端、不进响应/日志（SEC-8）、既有 `tests/security/voice-isolation.test.ts` 与 `voice-pack-isolation.test.ts`（仅适配 `printRoutes` 树形格式，仍断言 synthesize/postmortem 存在）全绿；语音只合成赛后已公开台词，不读其他席位思考/claim，不写事件流/状态（RUL-21）；声线只来自 10 条映射池、8 席互异（RUL-24）。无新增依赖/环境变量。

#### 4.3 Security — **PASS**

鉴权：`resolveSession` + `session.gameIds.includes(record.gameId)`，他人会话 / 不存在统一 404，不泄露存在性；请求体 `strictObject` 拒绝 `voiceId` / `instruction` 等覆盖（S-P5 红），声线由服务端决定；seat 只能取 snapshot 的 AI 席；错误响应只带脱敏 `TTS_*`，上游 body 与 key 不进响应/console/stdout（tests `:307-359`）；响应不含 voiceId；`cache-control: no-store`。非阻塞观察 **N6**：该端点允许同会话持有完成局的客户端以任意 1000 字文本反复触发云端合成，只有 64 条缓存、无限流/配额（RFC Q-031-7 明确本轮不造 quota 字段）；无跨用户影响，建议后续 RFC 评估限流。

#### 4.4 Performance — **PASS**

每请求只做一次 O(座位数) 的确定性抽样（9 席）与一次 `synthesizeVoice`；同 seat/text 命中同一 `ttsCache` 不重复 fetch（S-P4 红）；失败不缓存；无 N+1、无新轮询/心跳；`VoiceStage` / 节奏 / 门闸零改动，赛后无 `voiceStatus` 发送。

#### 4.5 Maintainability — **PASS（非阻塞测试缺口 N1–N5）**

职责清晰：`server/voice/postmortem.ts` 纯函数构造请求，路由只做门槛/调用/响应；`client/components/postmortem-voice.ts` 是独立 hook（队列/取消/回退），`PostmortemPanel` 仅替换两个触发点；类型 `PostmortemVoiceAudio` 与共享 `PostmortemVoiceRequest` 清楚，注释充分。新增测试集中在 3 个文件 + 1 个 api 用例，fake 覆盖 fetch / Audio / URL / speechSynthesis。缺口是若干 RFC 明文分支没有回归锁（N1–N5），均为补测试即可，不影响已实现的正确行为。

### 5. 变异探针与恢复

方法：临时 Python 脚本对目标文件做**唯一锚点**（部分用 marker 之后的首次出现）字符串替换，注入后断言文件内容已变，跑对应 `pnpm exec vitest run --project unit|client <文件>`，随后写回原字节并比对 SHA-256；**全部恢复，`git status --porcelain` 为空，无 commit**。基线：服务端 `tests/server/voice-postmortem-route.test.ts` 7 passed；客户端 `tests/client/postmortem-voice.test.tsx` 13 passed；`tests/client/api.test.ts` 6 passed；`tests/client/postmortem-voice-app.test.tsx` 2 passed。下表「红」= 注入后该定向测试失败（有牙），「绿」= 注入后仍全绿（诊断：无回归锁）。

| ID | AC | 注入 | 定向结果 |
|---|---|---|---|
| S-P1 | 5 | 云端忽略 10 条池（传 `undefined`） | **4 failed / 3 passed** |
| S-P2 | 5 | snapshot 座位视图 `isPlayer` 全 false | **3 failed / 4 passed** |
| S-P3 | 7 | `phase:'POSTMORTEM'` → `'DAY_SPEECH'` | **1 failed / 6 passed** |
| S-P4 | 8 | postmortem 路由去掉 `{ cache: ttsCache }` | **1 failed / 6 passed** |
| S-P5 | 1 | `z.strictObject` → `z.object` | **1 failed / 6 passed** |
| S-P6 | 2 | 去掉 finished+snapshot 门槛 | **1 failed / 6 passed** |
| S-P7 | 2 | 去掉 postmortem 的 session 归属检查 | **1 failed / 6 passed** |
| S-P8 | 4 | 去掉 `.max(POSTMORTEM_VOICE_MAX_CHARS)` | **1 failed / 6 passed** |
| S-P11 | 2/6 | 路由加入 `registry.stateOf(record)` | **1 failed / 6 passed** |
| S-P9 | 3 | 诊断：删掉显式 `speaker.seat === playerSeat` 守卫 | **7 passed（绿，N 备注）** |
| S-P10 | 6 | 诊断：`snapshot.playerSeat ?? record.playerSeat` 只读 record | **7 passed（绿，N 备注）** |
| C-P1 | 10 | hook 忽略 `voiceAudio`（恒走浏览器） | **9 failed / 4 passed** |
| C-P2 | 11 | 禁用 `speakInBrowser` | **4 failed / 9 passed** |
| C-P3 | 12 | 去掉 `current === null` 串行条件 | **1 failed / 12 passed** |
| C-P4 | 12 | 去掉 cleanup 的 `revokeObjectURL` | **2 failed / 11 passed** |
| C-P5 | 12 | 去掉 cleanup 的 `audio.pause()` | **2 failed / 11 passed** |
| C-P6 | 12 | cleanup 不置 `cancelled = true` | **1 failed / 12 passed** |
| C-P7 | 12 | 诊断：去掉 cleanup 的 `speechSynthesis.cancel()` | **13 passed（绿，N1）** |
| C-P8 | 9 | 诊断：去掉 `speak` 内 `if (!voiceEnabled) return` | **13 passed（绿；面板侧守卫已覆盖）** |
| C-P9 | 13 | 拆掉 `ReplayPage` 的 `voiceAudio` 接线 | **1 failed / 12 passed** |
| C-P10 | 13 | 诊断：去掉 api 的 `if (!response.ok) return null;` | **6 passed（绿，N3）** |
| C-P11 | 13 | 拆掉 `App` FINISHED 分支的 `voicePostmortemAudio` 传参 | **1 failed / 1 passed（2）** |

额外只读探针（tsx，未改仓库）：`PostmortemVoiceRequestSchema.safeParse` 对 600 / 1000 个 emoji（Unicode 长度 600 / 1000，UTF-16 1200 / 2000）均 `success=true`，对缺 seat、纯空白 `success=false`——长度按 Unicode 码点算，符合 AC4。

### 6. 非阻塞问题与改进建议

- **N1（AC12 测试缺口：卸载不锁浏览器语音取消）**：`postmortem-voice.ts:98` 的 cleanup 有 `if (utterance !== null) window.speechSynthesis?.cancel();`，但无断言。**C-P7** 删掉后 13/13 仍绿。建议新增「回退浏览器语音播报中 unmount / voiceEnabled=false → `cancel` 被调」用例。
- **N2（AC12 测试缺口：浏览器语音结束才推进队列）**：串行断言只走 `Audio.onended`；没有 fake utterance `onend` 后下一条才开始的用例。实现传了 `finish` 作 `speakAnnouncement` 第四参（`postmortem-voice.ts:63-70`），逻辑正确但无锁。建议补一条。另有 **N5**：AC10 的「object URL 不泄漏」只在卸载用例断言 revoke，正常 `onended` 后是否 revoke 未断言。
- **N3（AC13 非 2xx 用例无牙）**：`tests/client/api.test.ts:105-108` 的失败假响应只有 `{ ok: false }`，没有 `blob` 方法；`C-P10` 去掉 `if (!response.ok) return null;` 后因为 `response.blob()` undefined 抛错被 catch 吞掉仍返回 null，6/6 绿。建议失败假响应补 `blob: async () => new Blob(['err'])` 再断言 null。
- **N4（AC2 / AC3 计划行未落地）**：`TEST-STRATEGY.md` AC3 行写了「seat 0 / 99 / **缺失** → 400」，用例缺「缺 seat 字段」payload（schema 探针确认会 400，行为正确）；AC2 行写了「成功 / **失败**前后 GameRecord 深度相等」「不调 `voiceStatus`」，用例只断言成功路径的深度相等与 `stateOf` 未调，失败路径未比较记录、也没有 `channels.voiceFor` spy。均为补测试。
- **诊断记录（不必改）**：**S-P9** 证明玩家席的显式守卫被「玩家席无 personaId」的 400 遮蔽（结果仍 400，AC3 满足）；**S-P10** 证明 `snapshot.playerSeat` 优先于 `record.playerSeat` 未单独锁（正常记录同源，无实际影响）；**C-P8** 证明 hook 里的 `voiceEnabled` 守卫无独立锁（`PostmortemPanel` 的两个 effect 在 disabled 时本就不调用 `speak`，`voiceEnabled=false` 用例 13/13 绿）；这些是冗余防御，不影响行为。
- **N6（非阻塞安全/成本建议）**：同会话完成局可用任意 1000 字文本反复触发云端合成（缓存 64 条、无 quota / rate limit）。RFC Q-031-7 明确本轮不新增配额字段；建议后续 RFC 评估限流。
- **文档提示**：`TEST-STRATEGY.md` 行 14 的「reviews/ 不改、未启动 reviewer」是实现时点陈述，本轮评审按流程补了 `reviews/REVIEW-RFC-031.md` 并改状态，未修改 TEST-STRATEGY 正文。
- **Open conflicts**：未发现需要新登记到 `RFCS.md` 的冲突；RFC-031 的前置 RFC-023/025/027/029/030 均 `Reviewed`，状态一致。

### 7. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：根因确已修复——`PostmortemPanel` 的两个触发点改走 `usePostmortemVoice`，`voiceAudio` 经 `ApiClient.voicePostmortemAudio` 打新端点，成功用 Blob `Audio` 播放且不碰 `speechSynthesis`，无回调 / null / 异常 / `onerror` / 自动播放被拒都回退原 `speakAnnouncement`；服务端只用 `record.snapshot` 重建座位视图，走与对局同一 `voiceAssignmentsForGame(..., SEED_TTS_MAPPED_VOICE_IDS)`（10 抽 8，8 席互异），已释放局 200 且不调 `stateOf`，POSTMORTEM 语气 + 人格 tone、同 `ttsCache`、503 脱敏、严格 `{seat,text}` 与 seat/长度门槛均有实现。门禁全绿（typecheck / lint / format / build / unit+client 1368 / meta 50 / e2e 23），**17 个「应红」探针全部打红**，证明核心回归锁有牙；余下 5 条非阻塞测试缺口（N1–N5）与 1 条成本建议（N6）。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：补 N1 浏览器语音取消与 onend 推进队列用例、N2 浏览器语音队列推进、N3 非 2xx 假响应带 blob、N4 缺 seat 字段与失败路径记录相等 + voiceStatus spy、N5 正常 ended 后 revoke 断言；N6 后续考虑限流；可用 `TEST-STRATEGY.md` 行 14 的旧陈述随手更新。
- **状态**：**RFC-031 → `Reviewed`**。`FEATURES.md` 没有 Status 列，不改；本评审只新增 `reviews/REVIEW-RFC-031.md`、把 RFC-031 文件与 `RFCS.md` 状态行改为 `Reviewed`，并登记 `RFCS.md` §8.143 与变更历史行（v2.265）。未改 `src/`，未 `git commit`。

## Round 2 -- 2026-12-18

**范围**：仅复核 CR-027（`1ae00e6^..1ae00e6`）对赛后云端声线链路的窄 delta：`postmortemVoiceRequest` 改收 `voicePool`、路由在 volc 时传 `volcTtsVoicePool(env)`、pool 为 null 返回 503 / 不发 fetch、与对局同局同席的映射仍一致。Round 1 的根因修复、客户端队列 / 回退 / 接线与旧 14 条 AC 不重审；旧 Round 1 的结论是旧静态映射规格下的验收，**不作为本轮 env 配置行为的验收证据**。评审时 HEAD `1ae00e6`，初始工作树 clean。

**本轮实跑**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` exit 0；`pnpm test` unit+client **138 / 1378**、meta **9 / 50** 全绿；定向 `voice-postmortem-route` 等 5 个测试文件 **55/55**（postmortem 该文件 8 tests）；定向 Chromium e2e 的 `postmortem.spec.ts` 通过（3 个相关 e2e 合计 **3 passed，41.7s**）；`trace-check.py` **0 FAIL / 15 WARN**。完整探针与恢复证据见 `REVIEW-RFC-030.md` Round 3 §6。

### 1. RFC Adherence — PASS

- `src/server/voice/postmortem.ts:12-24` 的 `PostmortemVoiceInput` 现在接收可选 `voicePool?: readonly VoicePackId[] | null`；`:46-48` 在 `voicePack === null` 的旧降级分支之前就把 `null` 返成 503；`:62-67` 把 env pool 作为 `voiceIdForSeatInGame` 的 `availableIds`，与对局 `/voice/synthesize` 的 `routes/games.ts:383-391` 使用同一逻辑池与同一确定性抽样。`:51-53` 的无包降级仍是旧 `voiceProfileForPersona` / `VOLC_TTS_VOICE_ID` 语义，仅在 env map 合法时可达。
- `routes/games.ts:462-480` 仅在 `resolveTtsProvider() === 'volc'` 时传 `voicePool: volcTtsVoicePool()`；pool 为 null 时 `built.status === 503` 分支回 503 `TTS_UNAVAILABLE` 且不调用 `synthesizeVoice`（因此 0 fetch）。`voicePack === null` 且 env 非法也先被 503 拦住，不会悄悄退回单声线。
- 合法 env 的测试覆盖：`voice-postmortem-route.test.ts:34-164` 锁 200 `audio/mpeg`、POSTMORTEM instruction、缓存、同局同席 8 抽 8 与 `TEST_SEED_VOICE_MAP` 精确一致；`:166-234` 的 release / 缺 playerSeat 回退后映射仍一致；`:360-380` 锁缺省 / 2 项 / 重复 → 503、0 fetch、不落 `FALLBACK_SINGLE`。`tests/helpers/voice-postmortem-route.ts:112-118` 的 `enableCloud()` 显式注入 10 条 `S_TEST_*` 列表。
- `.env.example` 是唯一写真实 ID 位置说明的入库示例：仅 `S_YOUR_VOICE_*` 占位与「按 vpack-01…10 顺序、恰好 10 个互异非空、不要提交 .env」；扫描 `src` / `tests` / `.env.example` / `dist` 均 0 个真实旧值。历史文档保留旧值及绝对措辞见 N-R3-2。

### 2. RULES Compliance — PASS

未改 `VoiceStage` / VoiceGate / TurnGate / 游戏状态 / 事件流 / 客户端；赛后路由仍只读 `record.snapshot`，不调 `stateOf`，不写 `GameRecord`。SEC-8 的 key 隔离与脱敏不变；RUL-21 的可见性 / 不写状态与 RUL-24 的云端 10 条互异、本地 20 条、不依赖隐藏身份不变。`trace-check.py` 0 FAIL。

### 3. Security — PASS

请求仍严格 `{seat,text}`，声线 / provider / env 仅由服务端决定；非法 env 只回固定 503，响应不含声线列表 / key；`VOLC_TTS_API_KEY` 未进响应 / console / stdout（全量既有安全测试通过）。`git ls-files .env` 为空， `.env.example` 无真实 ID。未新增客户端可见映射或网络面。

### 4. Performance — PASS

每个赛后请求仍是 O(座位数) 的确定性抽样与一次 `synthesizeVoice`；没有新 I/O、轮询或心跳。非法 env 在缓存 / fetch 之前返回，不能命中旧缓存；同 seat / text 仍命中同一个 `ttsCache`（Round 1 已验，本轮相关用例仍绿）。

### 5. Maintainability — PASS（非阻塞）

`voicePool` 语义单一、null 与 undefined 区分清楚（null = 配置非法 503；undefined = 本地 20 条默认池），路由与纯函数分层未变。新增 / 修改的测试回退到 10 个互异 `S_TEST_*` fixture，无真实值；核心探针 P3 / P5 / P8 / P9 / P10 全部打红，证明重复校验、单声线回落与 postmortem 的 env 池接线有回归锁。沿用 Round 1 的非阻塞 N1–N6 不重开；本轮新增非阻塞测试边界 **N-R3-1**（trim 后重复未单测）与文档表述 **N-R3-2**，详见 `REVIEW-RFC-030.md` Round 3 §7。

### 6. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-027 后赛后路由在 volc 下把 `volcTtsVoicePool(env)` 传给与对局同一个 `voiceIdForSeatInGame`；合法 env 下与对局同局同席 8 抽 8 完全一致，非法 env 下在 fetch 前返回 503，不发单声线兜底。门禁、全量测试、定向 e2e 与探针通过；无阻塞，仅有共享的非阻塞测试边界与历史文档措辞建议。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：按 `REVIEW-RFC-030.md` Round 3 §7 补 trim 后重复的直接用例、收口「真实值不入仓库」的历史措辞；Round 1 的 N1–N6 可按既有计划另行补强。
- **状态**：RFC-031 → **Reviewed**。本轮只追加 Round 2 与状态行，未改源码、未 `git commit`。

## Round 3 -- 2026-12-18

**范围**：仅复核 CR-028（`2fa6857..38cb559`，commit `38cb559`）对本 RFC 的窄 delta：`postmortemVoiceRequest` 的 `voicePool` 必填、`voicePack === null` 也 503（不再落旧 12 档 / 单声线）、路由统一传 `volcTtsVoicePool(env)`、对应测试与文档同步。Round 1 / Round 2 的端点契约、snapshot 映射、客户端队列 / 回退 / 接线不重审。评审时 HEAD `38cb559`，初始工作树 clean。

**本轮实跑**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` exit 0；`pnpm test` unit+client **138 files / 1373 tests passed**、meta **8 files / 43 tests passed**；定向 7 个 voice / isolation 测试文件 **61/61**（其中 `voice-postmortem-route.test.ts` 8 tests）；定向 Chromium e2e **3 passed（35.1s，含 postmortem.spec.ts）**；`trace-check.py` **0 failure(s) / 15 warning(s)**。完整探针表与恢复证据见 `REVIEW-RFC-030.md` Round 4 §6（同一 CR-028 delta）。

### 1. RFC Adherence — PASS（一条非阻塞测试缺口，见下）

| 受影响 AC | 「会红」证据 |
|---|---|
| 5 同局同席声线（含声线包不可用 → 503） | `tests/server/voice-postmortem-route.test.ts:107-162` 10 条 env 池下 8 个 `S_TEST_*` 互异、与对局 `voiceAssignmentsForGame` 一致；`:356-376` 缺省 / 2 项 / 重复列表 → 503 `TTS_UNAVAILABLE`、0 fetch。`src/server/voice/postmortem.ts:45-51` 的 `voicePool === null` 与 `voicePack === null` 均 503，不再有 `voiceProfileForPersona` 分支。**P8**（pool null 503→400）→ 1 failed；但 **P9**（voicePack null 503→400）→ 61/61 全绿，**该分支无测试（N-CR028-1）**。 |
| 8 失败 / 0 fetch / 脱敏 | `tests/server/voice-postmortem-route.test.ts:303-355`：无 API key → 503 `TTS_UNAVAILABLE`、0 fetch；上游 500 / 超时 → 503 `TTS_ERROR` / `TTS_TIMEOUT`、key / 上游 body 不进响应 / console / stdout；`:356-376` 非法 env → 0 fetch。缺 `voicePack === null` 的直接用例，同 N-CR028-1。 |
| 14 文档与状态 / 回归 | `trace-check.py` 0 FAIL；RFC-031 §3.2 / §5 / AC5 / AC8 / Q-031-6 已改为「无旧人格降级、voicePack null 也 503」；旧 14 条 AC 的 Round 1 结论仅在旧口径下成立，本轮不重审其全量。定向 e2e postmortem 仍通过，`VoiceStage` / 客户端调用链未改。 |

说明：`routes/games.ts:448-467` 现在对 `/voice/postmortem` 统一传 `voicePool: volcTtsVoicePool()`，无 key / 非法列表时由 `postmortemVoiceRequest` 或 `synthesizeVoice` 返回 503、0 fetch；`postmortemVoiceRequest` 的 `voicePool` 字段在类型上必填（`postmortem.ts:22`），缺 voicePool 的旧调用会 typecheck 失败。客户端 diff 未触 `postmortem-voice.ts` / `PostmortemPanel.tsx`，既有回退链 / 队列 / 清理测试全量通过。

### 2. RULES Compliance — PASS

未改赛后状态机、snapshot、`GameRecord`、事件流、`VoiceStage`、VoiceGate / TurnGate 或客户端；仅从 snapshot 重建座位视图。SEC-8 的 key / 脱敏不变；RUL-21 / RUL-24 的「只读公开数据、云端只发 text / 声线 / instruction、声音不下发映射」不变。`trace-check.py` 0 FAIL。

### 3. Security — PASS

请求仍严格 `{ seat, text }`，声线 / env 仅服务端决定；非法配置 / 坏包只回固定 503，不含声线列表 / key；无新增客户端可见映射。`tests/server/voice-postmortem-route.test.ts:270-302` 的 seat / 文本 / extra-field 校验，`:303-355` 的 key / 上游 body 隔离全量通过；`VOLC_TTS_VOICE_IDS` 真实值未打印、未入库。

### 4. Performance — PASS

赛后请求仍是 O(座位数) 的确定性抽样 + 一次 `synthesizeVoice`（同 seat / text 命中缓存）；非法配置 / 坏包在 fetch 前返回。删除本地 provider 不增加路径；无新 I/O、轮询、心跳或状态。

### 5. Maintainability — PASS（一条共享非阻塞）

`PostmortemVoiceInput.voicePool` 必填、`null` 明确为 503，与对局路由用同一个 `volcTtsVoicePool(env)`；删除 `voiceProfileForPersona` / 旧 12 档后 `postmortem.ts` 只剩 snapshot → 抽声线 → `voiceDirection(POSTMORTEM)` 一条链，类型与测试均清理干净。共享缺口 **N-CR028-1**（`voicePack === null` 的 503 分支无测试，P9 改状态仍全绿）和 **N-CR028-2**（RFC-029 §3.2 CosyVoice 残留）见 `REVIEW-RFC-030.md` Round 4 §7；不影响本轮判定。

### 6. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-028 把赛后的 `voicePool` 收紧为必填 env 池、声线包为 null 时也 503，不再有旧 12 档 / 单声线 / 本地降级；合法 env 下仍与对局同局同席 10 抽 8，缺 key / 非法列表 → 503 且 0 fetch 的测试全绿，客户端回退链未改。门禁、全量测试、定向 e2e、trace-check 与探针通过；无阻塞，只有一条 `voicePack === null` 的窄分支缺回归锁和共享的文档残留。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：按 N-CR028-1 补「坏包 / 空 `HOWL_VOICE_PACK_DIR` → 赛后 POST 503 `TTS_UNAVAILABLE`、0 fetch、`voiceTts=false`」用例；按 N-CR028-2 去掉 RFC-029 §3.2 的 CosyVoice 旧理由。
- **状态**：RFC-031 → **Reviewed**。本轮只追加 Round 3 与状态行，未改源码、未 `git commit`。
