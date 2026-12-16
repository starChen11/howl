# REVIEW-RFC-025 · RFC-025 Round 1 独立评审

- **评审日期**：2026-12-16
- **评审对象**：HEAD `f3ea142`（main）；RFC-025 的最早实现为 `33a41c5`，后续 `02225dc`、`64888a4`、`5c7dda5`、`ed1b599` 等提交改了同一链路。RFC 的 Implementation Notes 没有正式的 **Files changed / commit 清单**，以下以 RFC 正文、`git log` 与实际代码交叉定位。
- **评审依据**：`PRD.md`、`FEATURES.md`、`RULES.md`、`RFCs/RFC-025-voice-playback-sync.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-019.md`、`changes/CHANGE-REQUEST-020.md`、`changes/CHANGE-REQUEST-021.md`
- **评审方式**：全新上下文；只凭仓库文件与实际命令输出，不把 Implementation Notes 当作证据；未执行 `.dsh/skills/` 改动，未做 `git commit`。
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-16

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`。开始与探针全部恢复后，`git status --porcelain` 均为空；未做 `git commit`。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
> eslint .
（无诊断，exit 0）

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
（exit 0）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 155 modules transformed.
...
vite v8.3.8 building ssr environment for production...
✓ 81 modules transformed.
...
✓ built in 29ms
（exit 0）

$ pnpm test
 Test Files  114 passed (114)
      Tests  1067 passed (1067)

 Test Files  7 passed (7)
      Tests  35 passed (35)
（unit/client 与 meta 均 exit 0；含 tests/meta/coverage.test.ts）

$ pnpm test:e2e
Running 18 tests using 1 worker
...
  18 passed (4.0m)
（Chromium 16 + Firefox 2，exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
（exit 0；仅作未改引擎的冒烟）

$ git diff --name-only 0323173^..HEAD -- src/engine
（无输出；RFC-025 开工以来 src/engine 零改动）
```

- 探针结束后四个被测源码文件的 SHA-256 与备份逐条相等、`git status --porcelain` 为空；随后重跑全量 `pnpm test`（114 files / 1067 tests + meta 7 files / 35 tests）与 `pnpm test:e2e`（18 passed，4.0m）均通过。临时行为探针测试已全部删除，不在仓库残留。
- 第一次 `pnpm test:e2e` 为 18 passed（4.1m）；结果与恢复后复跑一致。
- 没有调用真实语音引擎；本轮验证的是 `speechSynthesis` / 音频路径的测试替身，不是声卡实测。

### 2. Product Type 与检查范围

`PRD.md:20-22` 的 Product Type 是 **game（主）+ web app（交付形态）**。按这两类检查核心回合循环、玩家可见行为、测试与无障碍/响应式。mobile app、library/SDK、CLI、service/API、data pipeline 的专项检查 N/A；平台认证、帧预算、手柄、存档/读档版本化、账号、SEO、离线与多端同步按 PRD 的显式跳过表不适用。本轮没有独立做真实屏幕阅读器、真实手机或真实声卡测试。

### 3. 逐条验收标准矩阵

| AC | 结论 | 行为与“会红”的证据 |
|---|---|---|
| 1 AI 轮次按原计时推进；只在真人操作前等待 | **FAIL** | `playerAction` 前确实等了 gate（`src/server/orchestrator.ts:1083`），但 `orchestrator.ts:814-818` 又在**每条 AI `SPEECH` 提交前**调用 `voiceGate.waitForPlayback()`；AI 回合会被客户端语音队列卡住（B5）。没有测试在 `runGame` 中注入 gate：M2 删除两处等待后 unit+client 114 files / 1067 tests 全绿。 |
| 2 `playing` 心跳保持等待；长语音不被固定时长切断 | **FAIL** | 心跳能延长等待（P3 行为探针：4 次 5 秒心跳后仍 pending，`played` 后放行），但 `VoiceStage.tsx:148-157` 仍有按文本长度的 watchdog：默认浏览器语音最多 60s、TTS 最多 120s 后直接 `setCurrent(null)`；P1 在 `speaking === true`、300 字时推进 60,001ms，当前台词被清掉。现有 `voice-gate.test.ts` 的心跳用例只走到 10 秒（`:20-25`），且 M1 让 gate 第一个 250ms tick 就放行仍 3/3 绿。 |
| 3 连续 15 秒无心跳自动放行 | **FAIL** | `VoiceGate.waitForPlayback()` 每次被调用先执行 `this.lastSeen = Date.now()`（`src/server/channels/voice.ts:25`），把已经静默的时间重新归零。P2：`playing` 后静默 16 秒再进入 wait，100ms 后仍 pending，要再等约 15 秒才放行。 |
| 4 `played` 后真人计时从头开始，不把播报算入 120 秒 | **未验证（无锁）** | 代码路径看起来符合：`playerAction` 先等 gate，之后才读计时（`orchestrator.ts:1083-1111`），`GET /api/games/:id` 也在 `actor === playerSeat` 时用 `TurnGate.startedAtFor` 覆盖事件时间（`routes/games.ts:186-201`）。但 `TEST-STRATEGY.md:639` 的 `orchestrator-voice`/`phase-timer` 用例不存在，`tests/server/phase-timer.test.ts` 也没有任何 voice/gate/startedAtOverride 断言。 |
| 5 点击/Enter/空格停当前并下一条；队列空后不再发 `playing` | **PARTIAL** | 手动点击行为由 P5 验证：`act` 内点击「下一条」后 `spoken` 变为第一句、第二句；代码对 `onClick`/`onKeyDown` 都有接线（`VoiceStage.tsx:287-306,330-339`）。但现有 `voice-stage.test.tsx` 没有任何点击/键盘/`voiceStatus` 断言：M4 让 `advance()` 直接 `return` 仍 6/6 绿；M3 让 `report()` 完全空操作仍 voice 客户端 2 files / 8 tests 绿。 |
| 6 语音关闭/不支持/失败立即 `off`，对局不阻塞 | **FAIL** | 全组件只有卸载清理会 `report('off')`（`VoiceStage.tsx:235-239`）。无 `speechSynthesis` 时 `speakAnnouncement` 只是同步调用 `onEnd`（`voice.ts:52-59`），在 `autoAdvance=false` 下 `finish` 不清 current（`VoiceStage.tsx:158-160`）；P7 得到状态调用 `[["g","played",0],["g","playing",1]]`，没有 `off`，heartbeat 继续。默认 `autoAdvance=true` 也只走 `played` 而不是 `off`。`speechSynthesis.speak` 抛错（`voice.ts:70`）没有 catch。另：**在播报中关闭语音，父组件 `voiceCurrent` 不会被清空**，见 B4。 |
| 7 只播当前玩家可见内容；非狼玩家永远收不到狼聊语音 | **PARTIAL** | 实现只从投影返回的 `publicEvents` + `privateEvents` 取值（`src/client/voice.ts:12-34`）；已有的 `tests/server/project/project.test.ts:219-232` 保证非狼观察者拿不到 `visibleTo: 'wolves'` 的事件。但计划中的 `tests/server/voice-visibility.test.ts` 不存在；现有 `tests/client/voice.test.ts:7,38-46` 构造的是「self 为 villager、privateEvents 里却有 WOLF_CHAT_POSTED」的不可能投影并期待它被播，因此这条 voice 测试不能证明「非狼不收狼聊语音」。 |
| 8 不改 `src/engine/`；引擎测试不受影响 | **PASS** | `git diff --name-only 0323173^..HEAD -- src/engine` 无输出；全量 unit/client/meta 与引擎测试通过。 |
| 9 现有文字流程、复盘、投票、夜间行动回归全绿 | **PASS** | `pnpm test` 114 files / 1067 tests + meta 7 files / 35 tests，`pnpm test:e2e` 18 passed。这个结论只覆盖既有回归，不代表 AC1–7 的 voice 行为有回归锁（见 B7）。 |

**F61 的 traceability 缺口**：RFC-025 的 `Features` 头写 `F60, F61`，CR-019 也把玩家语音输入纳入 RFC-025；但 RFC 正文的 9 条 AC 与测试计划没有任何 F61 项。FEATURES F61 的三条 AC 没有自动化测试（`grep SpeechRecognition tests` 无命中）；`SpeechInput.tsx` 的入口/草稿/失败路径只能靠读代码，不能算已验收。详见 §4.2、§4.5 与 B7。

### 4. 评审维度

#### 4.1 RFC Adherence — **FAIL**

**B1 · AC2 / RUL-20：默认的固定 watchdog 会切掉仍在播的长语音（阻塞）**

- `src/client/components/VoiceStage.tsx:146-157` 用 `current.text.length * 300` 估算固定上限：浏览器语音 `min(60_000, max(8_000, …))`，TTS `min(120_000, max(15_000, …))`。上限到点后 `setCurrent(null)`（`:150-151`）触发 playback effect cleanup 的 `speechSynthesis.cancel()`/`audio.pause()`（`:209-221`），随后队列空会 `report('played')`（`:113`），用固定时长把仍在播的音频当作已播完。
- 这与 AC2「客户端 `playing` 心跳期间服务端保持等待；正常长语音不被固定时长切断」以及 RUL-20 的理由「固定 60 秒会误切长遗言，因此用心跳而不是固定播报上限」直接冲突；也推翻了 Implementation Notes:130「不再按文本长度硬切」的声明。
- 行为探针 P1：300 字、`speechSynthesis.speaking=true`、`autoAdvance=true`，推进 60,001ms 后 `queryByText(longSpeech)` 为 null（期望仍在）。现有测试没有 `speaking=true` 的长语音用例；M1 证明 gate 侧的等待强度本来也没有被锁住。
- **修法**：不要用按字符数估算的计时器结束一个正在播的 utterance/audio；浏览器路径以 `speaking`/`onend` 为准（已有 500ms 轮询），音频路径以 `ended`/`error` 为准。若「onend 永不发生」需要有兜底，必须是真正的失败/超时路径并报 `off`，不能自动当成 `played` 放行真人计时。

**B2 · AC3：`waitForPlayback()` 把「无心跳 15 秒」重新计时（阻塞）**

- `src/server/channels/voice.ts:23-25` 在开始等待时执行 `this.lastSeen = Date.now()`。`lastSeen` 是最近一次心跳时间，不是「开始等待时间」；一个在进入 wait 前已经静默超过 15 秒的客户端仍会再等 15 秒。
- 行为探针 P2：`status('playing', 5)` 后推进 16 秒、不送任何心跳，再调用 `waitForPlayback()`；100ms 时状态仍为 `pending`。按 AC3 此时应该立刻判定失联放行。
- **修法**：只在 `status('playing')` 更新 `lastSeen`；`waitForPlayback()` 不清它。补「已经超时后进入 wait 立即放行」的测试；现有 `voice-gate.test.ts` 只覆盖「starting to wait 之后 16 秒」的路径。

**B3 · AC6：不支持/失败的语音不会 `off`；`autoAdvance=false` 时会一直等（阻塞）**

- `VoiceStage.tsx:129-140` 在每次进入当前句时先 `report('playing')` 并每 5 秒继续心跳；整个组件唯一的 `report('off')` 是卸载 cleanup（`:235-239`）。`speakAnnouncement()` 在窗口没有 `speechSynthesis` 时直接调用 `onEnd` 并返回 null（`src/client/voice.ts:52-59`），而 `finish` 只在 `autoAdvanceRef.current` 为真时清空 current（`:158-160`）。
- 行为探针 P7（无 `speechSynthesis`，`autoAdvance=false`，合法设置）：新台词入队后的 `voiceStatus` 调用是 `["played",0]` 然后 `["playing",1]`，没有 `off`；current 还在、heartbeat 继续。既然 AC6 说「不支持/失败立即 `off`，对局不阻塞」，默认 `autoAdvance=true` 也只是走 `played`，同样不对。
- `utterance.onerror` 只通过 `onEnd` 走同一路径（`voice.ts:68-69`）；`window.speechSynthesis.speak` 同步抛错没有 try/catch（`:70`），会从 React effect 里抛出去。
- **修法**：`speakAnnouncement` 返回「不可用/失败」结果时立刻 `report('off')` 并清空/结束队列；`audio.onerror`、请求失败、`play()` 异常都要有同样的 off 路径；`speak()` 抛错要捕获。补浏览器不支持、`autoAdvance=false`、播放抛错的测试。

**B4 · AC6 / §4.2：`voiceCurrent`/`voiceActive` 的生命周期同步错误（阻塞）**

- `VoiceStage.tsx:103-107` 的 effect cleanup 只 `onActiveChange(false)`，不调用 `onCurrentChange(null)`。当 `App.tsx:627-637` 因 `voiceOn=false` 卸载 VoiceStage 时，`voiceCurrent` 仍是最后一条 Announcement；`App.tsx:610-618` 的 SpeechFeed 继续按 `voiceCurrent.seq` 过滤，只显示 `id <=` 旧 seq 的行。此后所有新发言、新狼聊都不会进入主发言流（直到重新打开语音且 VoiceStage 再次挂载）。
- 行为探针 P6：unmount 后 `onCurrentChange` 的最后一次调用仍是旧 announcement，不是 null。关闭语音的控制入口在 `GameMenu.tsx` 的设置页，玩家可以在任意一句播放时合法操作。
- 同一状态机还有换句窗口：`VoiceStage.tsx:90-101` 要到下一轮 effect 才把 queue 的下一项变成 current；此前那次 `current=null, queue.length>0` 的 render 仍会由 `:103-107` 调 `onActiveChange(false)`。行为探针 P5（两条 queue，`spoken[0].onend()`）实测回调序列出现 false → true；`App.tsx:175,739` 会在队列非空时短暂认为 `voiceActive=false`，显示真人输入区并报 `turnStatus('ready')`，违反 §4.2「队列未清空时不显示真人输入区」。这条路径同样没有测试。
- **修法**：VoiceStage cleanup 同时 `onCurrentChange(null)`，或在 App 中 `voiceOn=false` 时清空 `voiceCurrent`；`active` 的派生应是 `current !== null || queue.length > 0`（或把当前句与队首切换放在同一状态迁移里），不要等 effect 才填下一条。补「播报中关语音后新文字仍显示」和「换句不发 false/ready」的 App 级回归。

**B5 · AC1 / RUL-20：AI 发言也被 VoiceGate 阻塞（阻塞；且未在 Implementation Notes 记录）**

- `src/server/orchestrator.ts:814-818` 在 `isAi && action.action.type === 'SPEECH'` 时 `await deps.voiceGate?.waitForPlayback()`，在真正 `registry.submit` 前等待当前语音队列播完。这与 RFC §2 的「AI 轮次、狼聊、投票、夜间行动不等待」、§3.2 的「下一位是 AI：不经过该函数」和 RUL-20 的「AI 轮次仍按服务端阶段计时推进」冲突；而 RFC Implementation Notes:110 只写「`playerAction` 在真人输入前等待」，没有记录这个 AI 路径（DOC-1）。
- 这确实不是只做了预计算：模型决策可以先完成，但 AI `SPEECH` 事件提交和下一轮状态推进要等客户端的整段语音队列，只要心跳活着就能一直被拖长。若这是有意的产品取舍，须走 `/manage-changes` 写清口径并取得同意；当前实现不能自行扩大 VoiceGate 的等待点。
- 注：RFC §2 还把「投票、夜间行动」列在「不等待」里，但 §3.2 的等待点就是覆盖所有真人 phase 的 `playerAction`，RUL-20/23 也说把操作权交给真人前才等待；本文按上层规则 + §3.2 理解，只把「真人的投票/夜间行动」视为等待点，这条语义歧义登记在 RFCS C-244。

**B6 · §3.3、API-1：`/voice`/`/turn` 的请求没有 Zod 校验；非法 seq 被吞、缺 body 直接 500（阻塞）**

- `src/server/routes/games.ts:364-379` 直接 `request.body as { status?: unknown; seq?: unknown }`；`/turn` 同样（`:426-440`）。缺 JSON body 时 `request.body` 是 undefined，读取 `body.status` 抛错。实测 P4：`POST /voice` 的 `{status:'playing', seq:'not-a-number'}` 返回 **200** `{"ok":true}`（`seq` 被当成 0，line 378）；无 body 的 POST 返回 **500** `Cannot read properties of undefined (reading 'status')`。RFC §3.3 明确写「非法 status/seq 返回 400」；`/turn` 的无 body 请求也会走同样的 500。
- 合法的跨 session 请求返回 404（P4 通过），会话归属检查本身正确。
- `API-1` 要求共享请求类型放 `src/shared/` 且由 Zod 校验；这里两端各自写 `'playing'|'played'|'off'` / `'ready'|'blocked'` 字面量（`src/client/api.ts:77-113` 与路由内联），没有 shared schema。文件头 `routes/games.ts:48-51` 自己声明「入参一律先过 Zod，失败返回 400，不抛 500」，也不成立。
- **修法**：在 `src/shared/api.ts` 增加 VoiceStatusRequest / TurnStatusRequest schema（允许 `played`/`off` 的 seq=0，并明确整数范围），两端共用；Zod 校验失败统一 400，不能让 undefined body 进路由。补：非法 status、非整数/越界 seq、缺 body、跨会话 404 的路由用例（`TEST-STRATEGY.md:644` 计划的 `tests/server/games.test.ts` 目前根本不存在）。

**B7 · TEST-1 / 测试计划：10 条计划几乎全是 `planned`，多组探针证明回归锁缺失（阻塞）**

- `TEST-STRATEGY.md:634-645` 的 RFC-025 表 10 条全部仍为 `planned`。其中 5 个目标文件不存在：`tests/server/orchestrator-voice.test.ts`、`tests/client/voice-queue.test.tsx`、`tests/server/voice-visibility.test.ts`、`tests/server/games.test.ts`、`tests/e2e/voice.spec.ts`；`tests/server/phase-timer.test.ts` 没有第 4 条要求的 voice 计时重置用例。RFC Implementation Notes:116-119 自己写「部分 planned 测试尚未落，因此状态保持 In progress」，但 2026-12-16 的收口提交没有补这些测试，直接把状态改成了 `Implemented`。
- 现有单测只碰到非常外层的 helper，且断言不足：
  - `tests/server/voice-gate.test.ts:16-26` 的「心跳期间保持等待」在 10 秒（两次 5 秒）后就 `played`，没有证明 15 秒阈值后仍等待，也没有断言 `played` 前 promise 仍未决；`:28-35` 只在 wait 开始后才计时。
  - `tests/client/voice-stage.test.tsx` 没有 `voiceStatus` 调用断言，也没有点击/Enter/空格/关闭开关/关闭后文字流的断言。
  - 没有 orchestrator 注入 `voiceGate`/`turnGate` 的测试，没有 `/voice` 或 `/turn` 的 HTTP 路由测试（`grep voiceStatus|VoiceGate|turnStatus` 在 tests 里只有上面的 unit 与两处测试桩），没有 voice e2e。
- 变异探针（目标串均先断言存在，探针后源码哈希恢复）：
  - **M1**：`voice.ts:34` 的 `if (!this.playing || Date.now() - this.lastSeen > 15_000)` 改成 `if (true)`（第一个 250ms tick 就放行）→ `voice-gate.test.ts` **3 passed**。现有门闸测试对「等待被提前解除」不设防。
  - **M2**：删除 `orchestrator.ts:817,1083` 的两处 `await deps.voiceGate?.waitForPlayback()` → `pnpm exec vitest run --project unit --project client --maxWorkers=2` **114 files / 1067 tests 全 passed**。整个编排层与 VoiceGate 的接线可以无声消失。
  - **M3**：把 `VoiceStage.report()` 变成 no-op（不再调任何 `voiceStatus`）→ `voice-stage.test.tsx` + `voice.test.ts` **8 passed**。
  - **M4**：让 `VoiceStage.advance()` 立刻 `return`（所有手动点击/键盘推进失效）→ `voice-stage.test.tsx` **6 passed**。
- 因此 AC1–7 没有「行为退化了哪个测试会红」的可靠答案。**修法**：按 `TEST-STRATEGY.md` 落计划中的 server/orchestrator、client/app、server route、e2e 用例并把 `Exists?` 改回实际状态；至少把 M1–M4 各补成能红的断言。

#### 4.2 RULES Compliance — **FAIL**

- **TEST-1**：B7，AC1–7 无对应自动化测试或未说明为何不可自动化；F61 也没有测试。
- **DOC-1**：B5 的 AI 语音等待点未记录；`Implementation Notes:130`「不再按文本长度硬切」与现有 watchdog 不符。RFC Implementation Notes:116-119 的「状态保持 In progress」与顶栏/收口段 `Implemented` 也没有清理。
- **API-1**：B6，`/voice`、`/turn` 请求状态两端口径各写一份，没有 `src/shared/` schema 与 Zod。
- **STYLE-7 / 调试代码**：`src/client/components/VoiceStage.tsx:91-95` 留下 `console.log('[voice] state', …)`，全量测试/生产渲染每次 state 变化都刷 stdout；建议删除。
- **ARCH-1 / ARCH-9 / SEC-1 / SEC-5 / RUL-20 / RUL-21**：未改 `src/engine/`；语音只走 server/client；没有把音频数据写进事件流或 LLM prompt；`tests/security/voice-isolation.test.ts` 通过，`src/engine` diff 为空。这些部分通过；RUL-20 的 AI 不等待和长语音不截断见 B1/B5。

#### 4.3 Security — **PASS**（无新发现）

- `/voice`、`/turn` 先取 session 再核对 `session.gameIds.includes`，跨会话返回同一个 404（P4 实测），没有发现越权写 gate 的路径（B6 的 400/500 是输入健壮性缺陷）。
- 语音候选只来自 `project()` 的 public + 该玩家可见 private；非狼的 `visibleTo:'wolves'` 事件已有 `tests/server/project/project.test.ts:219-232` 兜底。没有新增音频数据事件、LLM 上下文或客户端完整状态序列化。未做独立渗透测试。
- 未在构建产物中另扫 API key/服务端模块（本轮没有相关改动）；沿用既有 SEC-1/SEC-5 审查范围。

#### 4.4 Performance — **NEEDS WORK**

- B5 的 AI `SPEECH` 等待把回合推进串到客户端的播放队列后面：心跳活着时不会进入失联超时，长队列会让 AI 阶段（以及后续真人回合）整体等待；这是对 RUL-20「AI 不能拖慢」所保护的目标的直接抵消。服务端 wait 使用 250ms 轮询且每次 waiter 各自 `setInterval`（`voice.ts:33-39`），作为每局 1 个 wait 的量级可接受，不是主要瓶颈。
- 没有发现新增的 N+1 查询或数据库调用；`announcementsFrom` 每轮对事件数组做排序，一局几十到数百条事件，量级可接受，非阻塞。

#### 4.5 Maintainability — **NEEDS WORK**

- B7 的测试缺口让多处回归可以全绿通过，这是最需要先补的维护性问题。
- 门闸状态 `lastSeq` 在 `voice.ts:11,16` 被写入/normalize，却从未被读取；`seq` 的大小对等待结果也没有影响。要么用它拒绝过期的 `playing` heartbeat（避免 `played` 后迟到的旧心跳又把门关上），要么删掉，避免读者误以为有顺序保护。
- 非阻塞验收未闭环：§4.2 要求的「第 i / n 条」没有实现，当前只显示「还有 {queue.length} 条」（`VoiceStage.tsx:316`）；`ResultModal.tsx:41` 仍 `autoFocus`，在关键结果弹窗出现时会抢走键盘焦点，和 §4.2「关键结果弹窗不抢语音焦点」字面不符。
- 文档漂移：`TEST-STRATEGY.md:634-645` 的 `Exists?` 全未更新；RFC-025 的 Implementation Notes 没有正式 Files changed/提交清单，而且首轮段「因此状态保持 In progress，不标 Implemented」已经过期；RFC-025 `Features: F60, F61` 的 F61 没有覆盖。建议下一次实现收口时一并同步，不要用文档修订替代缺失的测试。
- `GET /api/games/:id/timer`（旧接口，客户端当前不调用）没有使用 TurnGate `startedAtFor` 的覆盖起点（`routes/games.ts:307-361`），与 `GET /api/games/:id` 的 gate 后计时口径不同。当前 UI 不受影响，建议后续统一或标注旧接口 deprecated（非阻塞）。

### 5. 行为探针（临时测试，均已删除）

| 探针 | 场景与断言期望 | 实际结果 |
|---|---|---|
| P1（B1） | 300 字、`speechSynthesis.speaking=true`、`autoAdvance=true`，推进 `60_001ms` 后仍有当前句 | `queryByText(longSpeech)` 为 **null** → 长语音被 watchdog 切掉（测试失败） |
| P2（B2） | `status('playing',5)` 后静默 16 秒再 `waitForPlayback()`，100ms 后应为 resolved | 实际 **pending** → `lastSeen` 被 wait 重置（测试失败） |
| P3（AC2 正控） | `playing` → 4×5 秒心跳（到 20 秒仍 pending）→ `played` 后放行 | **passed**（行为本身 OK；现有测试未覆盖 >15 秒心跳） |
| P4（B6） | `/voice` 非法 seq 应为 400；无 body 应为 400；他人会话应为 404 | 非法 seq **200**；无 body **500**；他人会话 **404**（前两项测试失败） |
| P5（AC5 正控 + B4） | `act` 中点击「下一条」应播第二句；结束第一条且 queue 非空时不应 `onActiveChange(false)` | 点击后 `spoken` 为第一、第二句（点击本身 OK）；`onActiveChange` 序列出现 **false → true**（失败），App 会短暂认为不 active |
| P6（B4） | 卸载 VoiceStage 后 `onCurrentChange` 应被调用为 `null` | 实际最后仍是旧 announcement → `voiceCurrent` 不会清（测试失败） |
| P7（B3） | 无 `speechSynthesis`、`autoAdvance=false` 时新台词应导致 `voiceStatus('off')` | 调用 `[played 0]`、`[playing 1]`，**无 off**，current 保留（测试失败） |

### 6. 变异探针与恢复

- 所有替换都用 Python 先 `assert s.count(目标) == 1/2` 再写；源码改动来自 `/tmp/review-rfc025-backup/` 的备份，探针后用 `cmp -s` 与 `shasum -a 256 -c` 验证恢复；`git status --porcelain` 为空后才做全量复跑。无 `git commit`。
- 探针期间临时测试文件（route/gate/client/extra/unsupported）已全部删除。

| 探针 | 注入（目标已断言存在） | 定向测试 | 结果 |
|---|---|---|---|
| M1 | `src/server/channels/voice.ts:34` → `if (true)`（wait 第一个 tick 就唤醒） | `vitest run --project unit tests/server/voice-gate.test.ts` | **3 passed** → AC2 gate 等待强度未被锁 |
| M2 | `src/server/orchestrator.ts:817,1083` 两处 `await deps.voiceGate?.waitForPlayback()` 删除 | `vitest run --project unit --project client --maxWorkers=2` | **114 files / 1067 tests passed** → 编排层没有 gate 接线锁 |
| M3 | `VoiceStage.report()` 中 `voiceStatus` 调用改为空操作 | `client/voice-stage.test.tsx`, `client/voice.test.ts` | **2 files / 8 tests passed** → 心跳/played/off 无断言 |
| M4 | `VoiceStage.advance()` 开头 `return` | `client/voice-stage.test.tsx` | **6 passed** → 点击/Enter/空格推进无锁 |

### 7. 评审结论

**Overall Risk Level: High**

**Summary**：门禁全绿（typecheck / lint / format / 114 files / 1067 tests + meta 7 / 35、build、18 e2e、selfplay）不代表 AC 成立。核心行为仍有可复现缺陷：默认 watchdog 会切长语音（AC2），`waitForPlayback` 会重置 15 秒失联计时（AC3），不支持语音不会 `off`、关闭语音会让后续文字被永久过滤（AC6），且 AI 发言被加进了 VoiceGate 等待点。测试计划 10 条仍全是 `planned`，M1–M4 证明门闸、接线、状态上报与手动推进都可以在测试全绿时被改坏；另有 `/voice`/`/turn` 的非法输入（200/500）与 API-1 schema 缺口。本轮不能置 `Reviewed`，应置 **`Changes requested`**。

**Blocking Issues**：

1. **B1 / AC2 / RUL-20** — `VoiceStage.tsx:148-157` 的字数 watchdog 在 `speaking===true` 时仍会切掉长语音；P1 复现，M1 现有门闸测试不设防。
2. **B2 / AC3** — `voice.ts:25` 在 wait 开始重置 `lastSeen`；P2 证明已静默 16 秒的客户端还要再等一轮 15 秒。
3. **B3 / AC6** — 无 `speechSynthesis`/播放错误没有 `off`，`autoAdvance=false` 时 P7 仍持续 `playing`；`speak()` 抛错无 catch。
4. **B4 / AC6 / §4.2** — 播报中关闭语音时 `voiceCurrent` 不被清空，`App.tsx:610-618` 过滤掉后续全部发言（P6）；VoiceStage cleanup 没有 `onCurrentChange(null)`。换句时还会在 queue 非空时短暂 `onActiveChange(false)`（P5），使输入区/`turnStatus('ready')` 提前出现。
5. **B5 / AC1 / RUL-20 / DOC-1** — `orchestrator.ts:814-818` 在 AI `SPEECH` 提交前等 VoiceGate，违反「AI 不等待」且无 Implementation Notes/用户批准。
6. **B6 / §3.3 / API-1** — 非法 seq 返回 200、缺 body 500，路由不做 Zod 校验且类型没有共享 schema（P4）。
7. **B7 / TEST-1** — TEST-STRATEGY 的 10 条仍全 `planned`；5 个目标文件不存在，M1–M4 全部测试仍绿，F61 无任何测试。

**Improvement Suggestions（非阻塞）**：

- 补 §4.2 的「第 i / n 条」和关键弹窗不抢语音焦点的实现/测试；当前 `VoiceStage.tsx:316` 只有剩余条数，`ResultModal.tsx:41` 仍 `autoFocus`。
- 清理 `VoiceStage.tsx:91-95` 的生产 `console.log`；对 `lastSeq` 要么实现防旧心跳的回退保护，要么删除。
- 补 F61（玩家语音输入）在 RFC 的 AC/测试映射，并给 SpeechInput 的入口、草稿不自动提交、失败关闭/不阻塞补断言。
- 同步 RFC-025 的验收/测试口径与 Implementation Notes 的过期段，并把 `TEST-STRATEGY.md` 的 `Exists?` 改为实际；`GET /api/games/:id/timer` 若要保留，应和 gate 后计时口径统一。

## Round 2 -- 2026-12-16

**复核对象**：HEAD `95ebcdc`（Round 1 复核点为 `77dfe26`；本轮提交为 `8f293cb` 修复、`4f7fed5` / `8f34a92` 测试、`95ebcdc` 文档）。**只做窄复核**：逐条复核 Round 1 的 B1–B7 及其回归锁；没有重新打开 Round 1 已 PASS 的 AC8 / AC9、Security 等已关闭项。**结论：仍为 `Changes requested`**——B1、B2 闭合，B5 行为闭合；B3、B4、B6 部分闭合；B7 未闭合。

### 1. 实跑门禁（STEP 0）

环境：macOS、Node `v22.22.2`、pnpm `10.33.0`；HEAD `95ebcdc`，开工与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
✓ built in 89ms   （client）
✓ built in 30ms   （server）
（exit 0）

$ pnpm test
 Test Files  115 passed (115)
      Tests  1073 passed (1073)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.1 秒

$ git diff --name-only 77dfe26..HEAD -- src/engine
（无输出；本轮没有改 src/engine）
```

- 新增的 `tests/server/voice-http.test.ts` 计在 115 files / 1073 tests 内；`tests/server/voice-gate.test.ts` 4 条、`tests/client/voice-stage.test.tsx` 9 条全绿。
- 探针全部从 `/tmp/review-rfc025-r2-backup/` 恢复：`src/server/channels/voice.ts`、`src/server/orchestrator.ts`、`src/client/components/VoiceStage.tsx` 的 SHA-256 与备份逐条相等；临时探针 `tests/client/zz-round2-probe.test.tsx` 已删除。恢复后重跑 `pnpm test`（115 / 1073 + meta 7 / 35）、`pnpm test:e2e`（18 passed）与一次 selfplay 冒烟均通过。
- 未做真实声卡实听；浏览器语音仍用 `speechSynthesis` 测试替身。

### 2. Round 1 B1–B7 逐条复核

| 项 | 结论 | 复核证据 |
|---|---|---|
| **B1** AC2 固定 watchdog 切长语音 | **闭合** | `VoiceStage.tsx` 已删掉按字数估算的 watchdog；长语音只以 `speaking` 轮询 / `onend` 为准。新测试 `tests/client/voice-stage.test.tsx:129-154`：`speaking=true`、300 字、推进 120,000ms 后仍显示当前句且 `spoken` 仍 1 条。反向探针 M-R2-5：把 `VoiceStage.tsx` 换回 `77dfe26` 版本（含 watchdog）→ 该测试 **1 failed**，锁有效。 |
| **B2** AC3 静默 15 秒后进入 wait 被重新计时 | **闭合** | `src/server/channels/voice.ts:24-29` 在建立等待 Promise 前先比较 `Date.now() - lastSeen > 15_000`，命中即 `playing=false` 并返回；不再重置 `lastSeen`。新测试 `tests/server/voice-gate.test.ts:37-43` 覆盖「先静默 16s 再 wait」。反向探针 M-R2-6：在 `waitForPlayback()` 开头加回 `this.lastSeen = Date.now()` → 该测试 **1 failed / 3 passed**（3s 超时），锁有效。 |
| **B3** AC6 不支持 / 失败立即 `off` | **部分闭合（阻塞）** | 已修：无 `speechSynthesis` 时 `utterance === null` 分支 `report('off'); setQueue([]); setCurrent(null)`（`VoiceStage.tsx:161-177`），`speak()` 抛错被 catch；新测试 `tests/client/voice-stage.test.tsx:156-184`（`autoAdvance=false`）有牙：把 `report()` 的 `voiceStatus` 改空后 → **1 failed / 8 passed**。**未修**：`utterance.onerror` 仍只走 `onEnd`（`src/client/voice.ts:69` → `finish`），`autoAdvance=false` 时 `finish` 不清 current（`VoiceStage.tsx:152-154`），心跳继续、不发 `off`——临时探针 P-R2-2 的 `voiceStatus` 调用为 `[["g","played",0],["g","playing",1]]`，断言出现 `off` 失败。另 `audio.onerror`、`voiceAudio` 失败/null、非 `NotAllowedError` 的 `audio.play()` rejection 仍转 `useBrowserSpeech()`（`VoiceStage.tsx:195,207,210`）；浏览器语音可用时不发 `off`，与 RFC-025 §4.1「播放报错 -> off」不符（与 RFC-027 的回退口径冲突，见 C-245）。 |
| **B4** AC6 / §4.2 生命周期 | **部分闭合（阻塞）** | 已修：卸载 cleanup 调 `onCurrentChange(null)`（`VoiceStage.tsx:108-113`）；新测试 `voice-stage.test.tsx:186-203` 锁定。**未修**：换句窗口仍在。两条 announcement、`autoAdvance=true`，在 `act` 里触发第一条 `onend` 后，`onActiveChange` 回调序列为 **`[false, true]`**（P-R2-1）。原因是队列提升在 effect `VoiceStage.tsx:90-101` 里 `setCurrent(next)`，而同一提交的 `VoiceStage.tsx:103-106` 仍用旧闭包 `current === null` 调 `onActiveChange(false)`，下一 render 才 true；`App.tsx:175-183` 会用这个 false 报 `turnStatus('ready')`，`App.tsx:739-746` 短暂显示输入区。违反 §4.2「队列未清空时不显示真人输入区」，无测试。 |
| **B5** AC1 / RUL-20 AI `SPEECH` 也被 gate 阻塞 | **行为闭合** | `orchestrator.ts:814-818` 的 AI 等待整段已删除；`git diff 77dfe26..HEAD -- src/server/orchestrator.ts` 只有删除；全仓 `waitForPlayback` 只剩 `orchestrator.ts:1077` 的 `playerAction` 一处调用。没有编排层回归锁（见 B7 的 M-R2-2），不另开阻塞。 |
| **B6** §3.3 / API-1 请求校验 | **部分闭合（阻塞）** | 已修行为：`src/server/routes/games.ts:364-383` 对缺失 body 用 `body?.status` 判 400；voice 的 `seq` 校验 `number && Number.isInteger && >= 0`；`:429-435` 的 `/turn` 同样判 400。新测试 `tests/server/voice-http.test.ts:21-52,54-76` 覆盖缺 body、非法 status、非整数/负 seq、合法 200、跨会话 404、`/turn` 缺 body 400，全通过。**仍未修 API-1**：`grep -rn "VoiceStatus\|TurnStatus" src` 无命中——`src/shared/api.ts` 没有 `VoiceStatusRequest` / `TurnStatusRequest` Zod schema；`src/client/api.ts:77,106` 仍手写字面量联合、路由手写判断，没有「两端共用、Zod 校验」。`/turn` 的非法 status 也没有单独用例。 |
| **B7** TEST-1 / 测试计划 | **未闭合** | `TEST-STRATEGY.md:636-645` 只有第 9 行改成 `existing`；第 1–8、10 行仍 `planned`。4 个计划文件仍不存在：`tests/server/orchestrator-voice.test.ts`、`tests/client/voice-queue.test.tsx`、`tests/server/voice-visibility.test.ts`、`tests/e2e/voice.spec.ts`；`tests/server/phase-timer.test.ts` 仍无 voice / 计时起点断言；F61 仍无测试（`grep SpeechRecognition tests` 无命中，C-243 仍 Open）。回归锁强度见 §3：M-R2-1 / M-R2-2 / M-R2-3 全绿。改善是 M-R2-4 现在打红（新 unsupported 测试）、B1/B2 的新锁经反证、route 测试有效。 |

### 3. Round 2 行为探针与变异探针（均已恢复/删除）

| 探针 | 注入 / 场景 | 定向测试 | 结果 |
|---|---|---|---|
| P-R2-1 | 临时 client 测试：两条 announcement、`autoAdvance=true`，`act(() => spoken[0].onend())`；断言 `onActiveChange` 不含 false | `tests/client/zz-round2-probe.test.tsx` | **failed**：实际 `[false,true]` |
| P-R2-2 | 临时 client 测试：`autoAdvance=false`，`spoken[0].onerror?.()`；断言 `voiceStatus` 出现 `off` | 同上 | **failed**：调用只有 `[["g","played",0],["g","playing",1]]` |
| M-R2-1 | `voice.ts:38` 的到期条件改 `if (true)`（首 tick 即放行，Round 1 M1 同一变异） | `vitest run --project unit tests/server/voice-gate.test.ts` | **4 passed** → 心跳期间仍等待无锁 |
| M-R2-2 | 删除 `orchestrator.ts:1077` 唯一 `await deps.voiceGate?.waitForPlayback()`（原 M2） | `vitest run --project unit --maxWorkers=2` | **95 files / 878 tests passed** → 编排层接线无锁 |
| M-R2-3 | `VoiceStage.advance()` 开头 `return`（原 M4） | `vitest run --project client tests/client/voice-stage.test.tsx` | **9 passed** → 点击/Enter/空格推进无锁 |
| M-R2-4 | `report()` 的 `voiceStatus` 调用改为空操作（原 M3） | 同上 | **1 failed / 8 passed** → 新 off 断言有牙 |
| M-R2-5 | 换回 `77dfe26` 的 `VoiceStage.tsx`（含 watchdog） | `voice-stage.test.tsx -t "长语音"` | **1 failed / 8 skipped** → B1 新锁有效 |
| M-R2-6 | `waitForPlayback()` 开头加回 `this.lastSeen = Date.now()` | `voice-gate.test.ts --testTimeout=3000` | **1 failed / 3 passed** → B2 新锁有效 |

### 4. 冲突与文档

- **C-243 仍 Open**：F61 的 AC / 测试映射与 `SpeechInput` 语音输入测试仍未补；Round 2 没有改动。
- **C-244**：其代码偏离（B5）已随 `orchestrator` 删除等待而消除；§2 与 §3.2 的措辞澄清仍是文档项。
- **新 C-245**：RFC-025 §4.1 / AC6「播放报错 -> off」与 RFC-027 §3.5「合成失败：自动用 `speakAnnouncement()` 旧浏览器语音（如支持），再失败则静默继续」及同节「`audio` 被取消/失败必须 `off`」的口径冲突；当前实现按 RFC-027 回退浏览器语音（`VoiceStage.tsx:195,207,210`）。本轮按 RFC-025 AC6 判，请 `/manage-changes` 统一 025 / 027 的失败口径；已登记 RFCS §8.67。
- 文档失准（非阻塞）：RFC-025 Implementation Notes:152 写「修复已覆盖原 B1–B6」，实际 B3 / B4 / B6 均只部分闭合；:147 写「current 切换不再经 effect cleanup 瞬时清 `voiceActive`」，但 P-R2-1 证明换句仍有 false→true（只是来源变成了 `:103-106` 旧闭包，不再是 cleanup）。
- Round 1 的非阻塞项仍未做：`VoiceStage.tsx:91-95` 的 `console.log`、`voice.ts:11,16` 只写不读的 `lastSeq`、§4.2「第 i / n 条」与结果弹窗 `autoFocus`。

### 5. 评审结论

- **RFC Adherence**：NEEDS WORK —— B3 / B4 残留，AC1 / AC4 / AC5 / AC7 的回归锁仍缺（B7）。
- **RULES Compliance**：NEEDS WORK —— API-1（共享 Zod schema 缺）、TEST-1（B7）。
- **Security**：PASS（未重开，Round 1 结论不变）。
- **Performance**：PASS（未重开；B5 的 AI 等待已移除）。
- **Maintainability**：NEEDS WORK —— 多数计划的 voice 测试仍是 `planned`，M-R2-1 / 2 / 3 全绿。

**Overall Risk Level: High**

**Summary**：Round 2 的门禁全绿（typecheck / lint / format / build / 115 files / 1073 tests + meta 7 / 35、e2e 18 passed、selfplay 1 局），B1、B2 与 B5 已闭合；但 B3 的 `utterance.onerror` 在 `autoAdvance=false` 时仍不报 `off`，B4 的换句仍瞬时 `voiceActive=false`（探针 `[false,true]`），B6 的 API-1 共享 schema 仍缺，B7 的计划测试与回归锁仍大面积缺失。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open（RFC-027 仍受前置约束）。**

**Blocking Issues**：

1. **B3 残留 / AC6** —— `utterance.onerror` 只走 `finish`，`autoAdvance=false` 时无 `off`、心跳继续（P-R2-2）；audio / 合成失败路径的回退与 AC6 冲突见 C-245。补 `onerror` → `off` 及失败路径测试。
2. **B4 残留 / AC6 / §4.2** —— 第一条 `onend` 且队列非空时 `onActiveChange` 仍有 `false → true`（P-R2-1）；短暂输入区 / `turnStatus('ready')`。把 `voiceActive` 派生为 `current !== null || queue.length > 0`，或避免空 current 的中间 render，并加 App 级回归。
3. **B6 残留 / API-1** —— 共享 `src/shared/` Zod schema 未实现，两端字面量仍各写一份；补 `VoiceStatusRequest` / `TurnStatusRequest` 并让路由走 Zod 校验。
4. **B7 / TEST-1** —— 10 条计划中 9 条仍 `planned`、4 个文件不存在；M-R2-1 / 2 / 3 绿（门闸等待、编排接线、手动推进可无声失效）；F61 无测试。

**Improvement Suggestions（非阻塞）**：

- 按 B3 统一 `utterance.onerror` / `audio.onerror` / 请求失败 / `play()` 拒绝的终态，并补 `autoAdvance=false` 的失败回归；按 C-245 统一两份 RFC 的失败口径。
- 加一条「两条队列、第一条 `onend` 后 `voiceActive` 不落 false」的 App 级测试。
- 把 `tests/server/orchestrator-voice.test.ts`（AI 不等待、`playerAction` 等待、`waitForPlayback` 只有在心跳持续时才继续）、`phase-timer` 的 gate 后计时、`voice-queue` 的点击/Enter/空格/队列空 `played`、`voice-visibility`、`tests/e2e/voice.spec.ts` 落到仓库并把 `Exists?` 改实际。
- 删 `VoiceStage.tsx:91-95` 的 `console.log`；对 `lastSeq` 实现旧心跳保护或删除；修正 RFC-025 Implementation Notes 中与探针不符的两句。

## Round 3 -- 2026-12-16

**复核对象**：HEAD `7ff6929`（Round 2 复核点为 `bc41395`；本轮为 `e89f293` 修复、`d7b1b5a` 测试、`7ff6929` 文档）。**只做窄复核**：按 lead 指令逐条复核 Round 2 的 B3 / B4 / B6 / B7；B1 / B2 已闭合、B5 行为已闭合，不重开。**结论：仍为 `Changes requested`**——B4、B6 闭合；B3 的 `utterance.onerror` 已闭合但 C-245 的 audio 失败路径仍在；B7 未闭合。

### 1. 实跑门禁（STEP 0）

环境：macOS、Node `v22.22.2`、pnpm `10.33.0`；HEAD `7ff6929`，开工与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  116 passed (116)
      Tests  1076 passed (1076)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒

$ git diff --name-only 95ebcdc..HEAD -- src/engine
（无输出）
```

- 新增 `tests/server/voice-wait-placement.test.ts`（1 条）计入 116 files / 1076 tests；`tests/client/voice-stage.test.tsx` 11 条、`tests/server/voice-gate.test.ts` 4 条、`tests/server/voice-http.test.ts` 2 条均通过。
- 探针全部从 `/tmp/review-rfc025-r3-backup/` 恢复：`VoiceStage.tsx`、`voice.ts`、`orchestrator.ts`、`routes/games.ts`、`shared/api.ts` 五个文件 SHA-256 与备份逐个相等；临时探针（`tests/client/zz-round3-probe.test.tsx`、`tests/server/zz-round3-probe.test.ts`、`tests/client/zz-round3-seq.test.tsx`）已删除，`git status --porcelain` 为空，恢复后定向重跑 7 + 11 tests 全绿。未做真实声卡实听。

### 2. Round 2 B3 / B4 / B6 / B7 逐条复核

| 项 | 结论 | 复核证据 |
|---|---|---|
| **B3** AC6 失败立即 `off` | **部分闭合（仍阻塞）** | 已修 `utterance.onerror`：`VoiceStage.tsx:185-192` 现在 `report('off')` + 清空 queue/current，`autoAdvance=false` 也不留心跳；新测试 `tests/client/voice-stage.test.tsx:186-201` 有牙——M-R3-5 把 onerror 改回 `finish()` → **1 failed / 10 passed**。**未修**：C-245 的 `audio.onerror`（`:211`）、`voiceAudio` 失败/null（`:203-205,226`）、非 `NotAllowedError` 的 `audio.play()` 拒绝（`:223`）仍走 `useBrowserSpeech()`，浏览器语音可用时不发 `off`。P-R3-1（voiceAudio=null）与 P-R3-2（audio.onerror）的 `voiceStatus` 调用都是 `[["g","played",0],["g","playing",1]]`。RFC-027 仍写回退、RFC-025 AC6 仍写 off，C-245 仍 Open 且无 `/manage-changes` 裁决落地。 |
| **B4** 换句瞬时 `voiceActive=false` | **闭合** | `VoiceStage.tsx:103-113` 改为只在 `current===null && queue.length===0` 时 `onActiveChange(false)`；`current===null && queue.length>0` 的中间 commit 不再报 false。新测试 `tests/client/voice-stage.test.tsx:203-220` 覆盖；M-R3-6 回退为 `onActiveChange(current !== null)` → **1 failed / 10 passed**（复现 Round 2 的 false→true）。 |
| **B6** API-1 共享 Zod schema | **闭合** | `src/shared/api.ts:89-106` 新增 `VoiceStatusSchema` / `VoiceStatusBodySchema` / `TurnStatusSchema` / `TurnStatusBodySchema`；`src/server/routes/games.ts:366-373,424-430` 改 `safeParse`；`src/client/api.ts:2-6,83,112` 复用共享类型。P-R3-3 实测 `/turn` 非法 status 400、`/voice` seq=1.5 400、缺 seq 默认 0 与 `/turn` ready 均 200。既有 `voice-http.test.ts` 的缺 body / 非法 status / 负 seq / 跨会话 404 仍全绿。 |
| **B7** TEST-1 / 测试计划与回归锁 | **未闭合** | `TEST-STRATEGY.md:632-645` 10 条仍是 9 条 `planned`、只有第 9 行 `existing`；4 个计划文件仍不存在：`tests/server/orchestrator-voice.test.ts`、`tests/client/voice-queue.test.tsx`、`tests/server/voice-visibility.test.ts`、`tests/e2e/voice.spec.ts`；`tests/server/phase-timer.test.ts` 仍无 gate 后计时断言；F61 仍无测试（C-243）。本轮只新增 `tests/server/voice-wait-placement.test.ts`（源码文本守卫：`.waitForPlayback(` 只出现 1 次且紧跟 `playerAction`）：删掉该调用 → **1 failed**（有牙），但**注释掉该调用仍 1 passed**（正则把注释也数进去）；没有编排层行为测试。M-R3-1（`voice.ts:38` 到期条件改 `if (true)`）→ `voice-gate.test.ts` **4 passed**；M-R3-4（`VoiceStage.advance()` 开头 `return`）→ `voice-stage.test.tsx` **11 passed**；AC2 等待强度与点击/Enter/空格推进仍无锁。 |

### 3. Round 3 行为探针与变异探针（均已恢复/删除）

| 探针 | 注入 / 场景 | 定向测试 | 结果 |
|---|---|---|---|
| P-R3-1 | 临时 client 测试：`ttsEnabled=true`、`voiceAudio` 返回 null、浏览器 speech 可用；记 `voiceStatus` 调用 | `tests/client/zz-round3-probe.test.tsx` | **passed**（期望无 off 成立）：调用 `[["g","played",0],["g","playing",1]]`，无 `off`，回退浏览器语音 |
| P-R3-2 | 同上但 `audio.onerror` 触发 | 同上 | **passed**：调用同上，无 `off`，回退浏览器语音 |
| P-R3-3 | 临时 server 测试：`/turn` 非法 status、`/voice` seq=1.5 / 缺 seq、`/turn` ready | `tests/server/zz-round3-probe.test.ts` | **passed**：400 / 400 / 200 / 200 |
| P-R3-4 | 同 P-R3-1 的 onerror 路径，记录 `voiceStatus` 顺序 | `tests/client/zz-round3-seq.test.tsx` | 顺序 `[["g","played",0],["g","playing",1],["g","off",0],["g","played",0]]` → `off` 之后 `[current, queue.length]` effect 还补发一次 `played`（`VoiceGate.enabled` 会被置回 true，但 `playing=false`，不阻塞；非阻塞观察） |
| M-R3-1 | `src/server/channels/voice.ts:38` 到期条件改 `if (true)`（Round 2 同款） | `voice-gate.test.ts` | **4 passed** → 心跳期间仍等待无锁 |
| M-R3-2 | 注释掉 `orchestrator.ts:1077` 的 waitForPlayback 调用 | `voice-wait-placement.test.ts` | **1 passed** → 源码守卫被注释绕过 |
| M-R3-3 | 彻底删除 `orchestrator.ts:1077` 调用 | `voice-wait-placement.test.ts` | **1 failed** → 守卫能抓删调用 |
| M-R3-4 | `VoiceStage.advance()` 开头 `return` | `voice-stage.test.tsx` | **11 passed** → 手动推进无锁（Round 2 M-R2-3 同款） |
| M-R3-5 | `utterance.onerror` 回退为 `finish()` | `voice-stage.test.tsx` | **1 failed / 10 passed** → 新 onerror 锁有牙 |
| M-R3-6 | `VoiceStage.tsx:103-113` 回退为 `onActiveChange(current !== null)` | `voice-stage.test.tsx` | **1 failed / 10 passed** → B4 新锁有牙 |

### 4. 冲突与文档

- **C-245 仍 Open**：audio 失败路径回退浏览器语音（P-R3-1 / P-R3-2），与 RFC-025 AC6 冲突；Round 3 未做 `/manage-changes` 裁决，也无新增 CR。B3 因这条仍不能闭合。
- **C-243 仍 Open**（F61 无 AC/测试）。**C-244** 的 §2 措辞澄清仍待做；**C-241** 仍 Open（RFC-025 未 `Reviewed`，RFC-027 继续受前置约束）。
- 非阻塞、仍待处理（Round 1 起）：`VoiceStage.tsx:91-95` 的 `console.log` 生产调试日志；`voice.ts:11,16` 只写不读的 `lastSeq`；§4.2「第 i / n 条」仍显示「还有 n 条」（`VoiceStage.tsx:336`）；`ResultModal.tsx:41` 仍 `autoFocus`；`GET /api/games/:id/timer` 的 gate 后起点差异。

### 5. 评审结论

- **RFC Adherence**：NEEDS WORK —— B3 残留（C-245 audio 失败路径），B7 测试计划与回归锁仍缺。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）；API-1 本轮已闭合。
- **Security**：PASS（未重开，Round 1 结论不变）。
- **Performance**：PASS（未重开）。
- **Maintainability**：NEEDS WORK —— 计划测试仍 9/10 `planned`，M-R3-1 / M-R3-4 全绿，新守卫只读源码且可被注释绕过。

**Overall Risk Level: High**

**Summary**：Round 3 门禁全绿（typecheck / lint / format / build / 116 files / 1076 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局）。B4（active 不误报 false）与 B6（共享 Zod schema）经反向探针确认闭合；B3 的 `utterance.onerror` 已修且有牙，但 audio 失败路径仍回退浏览器语音、无 `off`（C-245 未裁决）；B7 只加了 1 条源码文本守卫，测试计划仍 9/10 `planned`，AC2 等待强度与手动推进的变异仍全绿。**不能置 `Reviewed`；RFC-025 / RFCS.md 保持 `Changes requested`。**

**Blocking Issues**：

1. **B3 残留 / AC6 / C-245** —— `audio.onerror`、`voiceAudio` 失败/null、非自动播放的 `play()` 拒绝仍回退 `useBrowserSpeech()` 且不发 `off`（P-R3-1 / P-R3-2）。先由 `/manage-changes` 统一 RFC-025 AC6 与 RFC-027 的回退口径，或按 AC6 改为 `off` 并补测试。
2. **B7 / TEST-1** —— 计划测试仍 9/10 `planned`、4 个文件不存在；AC2 等待强度（M-R3-1 4 passed）、手动推进（M-R3-4 11 passed）无回归锁；F61 无测试；唯一新增的 wait 放置守卫是源码文本扫描，注释掉调用仍绿，无编排层行为测试。

**Improvement Suggestions（非阻塞）**：

- 按 TEST-STRATEGY 落 orchestrator 行为测试（AI 不等、`playerAction` 等待、心跳保持、15 秒放行）、phase-timer 的 gate 后计时、`voice-queue` 的点击/Enter/空格/队列空 `played`、voice-visibility、e2e，并把 `Exists?` 改实际。
- `onerror` 报 `off` 后 `[current, queue.length]` effect 还会补发 `played`（P-R3-4）；若不希望 `VoiceGate.enabled` 被置回，考虑加上「已 off 过」的守卫。
- 补 `/turn` 非法 status 的路由用例；清理 Round 1 遗留的 console.log / 未用 `lastSeq` / 「第 i / n 条」/ 弹窗 autoFocus。

## Round 4 -- 2026-12-16

**复核对象**：HEAD `358900e`（Round 3 送审点 `7ff6929`、复核点 `0c1350b`；本轮提交为 `b8caf86` 的 RFC-025 回退语义澄清与 `358900e` 重新送审）。**只做窄复核**：按 lead 指令逐条复核 Round 3 的 C-245 语义裁决与 B7；B1 / B2 / B4 / B5 / B6 已闭合，本轮不重开。**结论：仍为 `Changes requested`**——C-245 的「回退浏览器语音」方向有已接受的 CR-022 依据，但只改了 RFC-025，未完成一次 `/manage-changes` 闭环，冲突仍在；B7 未闭合。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `358900e`，开工与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  116 passed (116)
      Tests  1076 passed (1076)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒

$ git diff --name-only 0c1350b..HEAD
RFCS.md
RFCs/RFC-025-voice-playback-sync.md

$ git diff 7ff6929..HEAD -- src tests TEST-STRATEGY.md
（无输出）
```

- Round 4 相对 Round 3 送审点只有文档改动：`src/`、`tests/`、`TEST-STRATEGY.md` 都没有 diff。本轮测试数量与 Round 3 相同（116 files / 1076 tests + meta 7 / 35），没有新增测试或新行为证据。
- 探针从 `/tmp/review-rfc025-r4-backup/` 恢复：`src/server/channels/voice.ts`、`src/client/components/VoiceStage.tsx`、`src/server/orchestrator.ts` 的 SHA-256 与备份逐个相等；`git status --porcelain` 为空；恢复后重跑 `pnpm test`（116 / 1076 + meta 7 / 35）、`pnpm test:e2e`（18 passed）均通过。未做真实声卡实听；浏览器语音仍用 `speechSynthesis` 测试替身。

### 2. Round 3 的 C-245 语义裁决逐条复核

**结论：方向有依据，但不是一次完成的 `/manage-changes` 裁决；冲突仍未闭环，C-245 不能关闭，B3 的 audio 失败路径仍阻塞。**

1. **所称依据存在，但只是需求层面的方向许可。** `changes/CHANGE-REQUEST-022.md:3` 是 2026-12-15 已接受的变更；`:61` 写「失败/超时/停服 → 回退现有浏览器语音或纯文字，绝不阻塞对局（保持 RFC-025 的 `off` 语义）」，`:85` 写 sidecar 不可用时「自动回退现有浏览器语音（或纯文字）」。同源的 `PRD.md:192` FR-49 / `FEATURES.md:111` F65 AC5 也写「语音失败、超时或引擎离线时自动回退旧语音/文字」。所以「TTS/sidecar 失败先回退浏览器语音」有已接受变更的依据，不再是 Round 3 时那种纯粹的 025 / 027 二选一。
2. **但这不是完成过一次 `/manage-changes` 的记录，且同一句还写着「保持 RFC-025 的 `off` 语义」。** 本轮没有新增或更新任何 `changes/CHANGE-REQUEST-*.md`；`CHANGE-REQUEST-022.md` 拍板的是音色/运行位置/范围，没有逐条裁决 C-245 的「`audio.onerror` / `play()` 拒绝算回退还是 `off`」。`RFCS.md` §8.68 的 C-245 仍写「仍按 RFC-025 AC6 判 / 需 `/manage-changes` 裁决」；本轮只把 RFC-025 的状态行改成 `Implemented`，没有关闭 C-245，也没有写变更历史。
3. **更高层产物未同步，按权威顺序仍是冲突。** `PRD.md:187` FR-44 仍写「语音关闭、不支持或播放失败时自动退回文字流程」，`FEATURES.md:106` F60 AC5 仍写「语音关闭/失败回退文字」；`PRD.md:192` FR-49 / F65 AC5 的「回退旧语音/文字」没有写「先回退浏览器语音、它再失败才 `off`」。按 PRD > FEATURES > RULES > RFC，未修订的 FR-44 / F60 AC5 字面上仍要求失败后回退文字；把 RFC-025 的 §4.1 / AC6 改成回退浏览器语音（尤其把 `audio.onerror`、`play()` 拒绝叫「音频失败」）不能自行覆盖它们。没有 `/manage-changes` 把 PRD / FEATURES 一并改到同一口径之前，这条语义裁决不生效。
4. **同一轮没有同步 RFC-027 §3.5，改完留下新的直接矛盾。** `RFCs/RFC-027-ai-voice-persona-delivery.md:72` 仍写「`audio` 被取消/失败必须 `off`，不能把真人回合挂住」，`:71` 仍写回退「再失败则静默继续」；新的 RFC-025 AC6 则写「浏览器语音失败立即 `off`」「sidecar/音频失败先回退浏览器语音」。`git diff 0c1350b..HEAD -- RFCs/RFC-027-ai-voice-persona-delivery.md` 为空，RFC-027 的 Implementation Notes 也没有记这次「裁决」。声称「已同步」的只有 RFC-025 §4.1（`:70-71`）与 AC6（`:89-90`）。
5. **代码行为与「回退」方向一致，但回归锁仍不全。** 本轮未改 `src/`；`VoiceStage.tsx:203-226` 的 `voiceAudio` 失败/null、`audio.onerror`、非 `NotAllowedError` 的 `play()` 拒绝仍走 `useBrowserSpeech()`。`voiceAudio` 失败/null 有常驻测试（`tests/client/voice-stage.test.tsx:381`），但 `audio.onerror` 与 `play()` 拒绝的回退没有常驻测试（Round 3 的 P-R3-1 / P-R3-2 只是临时探针），「回退也失败才 `off`」的完整链也没有一条测试。若按新 AC6 验收，TEST-1 仍要求补这些锁。

**修法（择一）**：

- 走真正的 `/manage-changes`：逐条请用户确认 C-245，并在同一处更新 PRD FR-44、FEATURES F60 AC5、RFC-025 §4.1/AC6、RFC-027 §3.5（`:71-72`），把 RFCS 的 C-245 记为 Closed；若选回退，再补 `audio.onerror` / 非 `NotAllowedError` 的 `play()` 拒绝的回退锁与最终 `off` 锁。
- 或回退本轮 RFC-025 的 AC6 / §4.1 改动，按原 AC6 让这些失败路径直接 `off` 并补测试。

### 3. Round 3 的 B7 逐条复核

**未闭合；相对 Round 3 无任何变化。**

- `TEST-STRATEGY.md:632-645` 仍是 10 条：只有第 9 行 `existing`，第 1–8、10 行仍 `planned`（本轮未改 `TEST-STRATEGY.md`）。四个计划文件仍不存在：`tests/server/orchestrator-voice.test.ts`、`tests/client/voice-queue.test.tsx`、`tests/server/voice-visibility.test.ts`、`tests/e2e/voice.spec.ts`；`tests/server/phase-timer.test.ts` 里 `grep -n "voice\|VoiceGate\|TurnGate\|startedAtOverride"` 仍无输出；`grep -rn SpeechRecognition tests` 仍无命中（F61 / C-243）。
- 现有 voice 相关用例仍只有：`tests/server/voice-gate.test.ts` 4 条、`tests/server/voice-http.test.ts` 2 条、`tests/client/voice-stage.test.tsx` 11 条、`tests/client/voice.test.ts` 2 条、`tests/server/voice-wait-placement.test.ts` 1 条；本轮没有新增。
- 变异探针（目标串均先断言存在；探针后源码哈希恢复；全量复跑见 §1）：

| 探针 | 注入 | 定向测试 | 结果 |
|---|---|---|---|
| M-R4-1 | `src/server/channels/voice.ts:38` 的到期条件改 `if (true)`（首 tick 即放行，Round 3 M-R3-1 同款） | `tests/server/voice-gate.test.ts` | **4 passed** → AC2「心跳期间保持等待」仍无锁 |
| M-R4-2 | `VoiceStage.advance()` 开头 `return`（点击/Enter/空格推进全部失效，Round 3 M-R3-4 同款） | `tests/client/voice-stage.test.tsx` | **11 passed** → 手动推进仍无锁 |
| M-R4-3 | 注释掉 `src/server/orchestrator.ts:1077` 的 `await deps.voiceGate?.waitForPlayback();` | `tests/server/voice-wait-placement.test.ts` | **1 passed** → 源码文本守卫仍可被注释绕过，没有编排层行为测试 |

- 因此 AC1 / AC2 / AC4 / AC5 / AC7 仍没有「行为退化会红」的自动化测试；AC8 仍由 `src/engine` diff 为空 + 全量套件覆盖，AC9 仍由全量套件覆盖。B7 阻塞继续。

### 4. 冲突与文档

- **C-245 仍 Open**（见 §2）。另登记 **C-246**：RFC-025 修订后的 AC6 与未变的 `PRD.md:187` FR-44 / `FEATURES.md:106` F60 AC5（失败回退文字）、`RFCs/RFC-027:72`（audio 失败必须 `off`）未统一，见 RFCS §8.69。
- **C-243 仍 Open**（F61 无 AC / 测试，本轮未涉及）；**C-244** 的 §2 措辞澄清仍待做；**C-241** 仍 Open（RFC-025 未 `Reviewed`，RFC-027 继续受前置约束）。
- 非阻塞、仍待处理（Round 1 起）：`VoiceStage.tsx:91-95` 的生产 `console.log`；`voice.ts:11,16` 只写不读的 `lastSeq`；§4.2「第 i / n 条」未实现；`ResultModal.tsx:41` 仍 `autoFocus`；`GET /api/games/:id/timer` 的 gate 后起点差异。Round 3 观察到的「`onerror` 报 `off` 后 `[current, queue.length]` effect 又补一次 `played`」仍在。

### 5. 评审结论

- **RFC Adherence**：NEEDS WORK —— C-245 语义裁决未闭环（PRD / FEATURES / RFC-027 未同步，RFC-027 §3.5 仍直接相反），B3 的 audio 失败路径仍未闭合；B7 回归锁仍缺。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）；本轮只改 RFC-025 的失败口径而未走完 `/manage-changes` 的全产物同步。
- **Security**：PASS（未重开，Round 1 结论不变）。
- **Performance**：PASS（未重开）。
- **Maintainability**：NEEDS WORK —— 计划测试仍 9/10 `planned`，M-R4-1 / 2 / 3 全绿，wait 守卫只读源码。

**Overall Risk Level: High**

**Summary**：Round 4 相对 Round 3 只有文档改动（`git diff 7ff6929..HEAD -- src tests TEST-STRATEGY.md` 为空），门禁全绿（116 files / 1076 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局）。C-245 的「回退浏览器语音」方向确有已接受 CR-022 的依据，但只改了 RFC-025 §4.1 / AC6：PRD FR-44 / FEATURES F60 AC5 仍要求失败回退文字，RFC-027 §3.5:72 仍要求 audio 失败必须 `off`，没有新的 `/manage-changes` 记录，RFCS 的 C-245 仍 Open——不是一条完成的语义裁决。B7 与 Round 3 完全相同：9/10 `planned`、4 个文件缺失、M-R4-1 / 2 / 3 全绿。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **C-245 裁决未闭环 / B3** —— 本轮只改 RFC-025（`:70-71,89-90,160-161`）；PRD FR-44（`:187`）、FEATURES F60 AC5（`:106`）、RFC-027 §3.5（`:71-72`）没有同步，RFC-027 `:72` 仍写 audio 失败必须 `off`；没有新的 change request 记录；RFCS 的 C-245 仍 Open。不能在未走 `/manage-changes` 的情况下用一份 RFC 的改动覆盖 PRD / FEATURES。补完一次真正的 `/manage-changes` 并统一所有产物，或按原 AC6 改回 `off`。
2. **B7 / TEST-1** —— 测试计划仍 9/10 `planned`、4 个文件不存在、phase-timer 无 voice 断言、F61 无测试；M-R4-1（gate 4 passed）、M-R4-2（advance 11 passed）、M-R4-3（comment 1 passed）全绿；无 orchestrator 行为测试，唯一 wait 守卫是源码文本扫描。

**Improvement Suggestions（非阻塞）**：

- 补 `audio.onerror` / 非 `NotAllowedError` 的 `play()` 拒绝回退浏览器语音的常驻测试，以及「浏览器语音也失败 → off」的终态锁。
- 按 TEST-STRATEGY 落 orchestrator 行为测试（AI 不等、`playerAction` 等待、心跳保持、15 秒放行）、phase-timer 的 gate 后计时、voice-queue 的点击/Enter/空格/队列空 `played`、voice-visibility、e2e，并把 `Exists?` 改实际。
- 处理 Round 1 起遗留的 console.log / 未用 `lastSeq` /「第 i / n 条」/ ResultModal autoFocus / `/timer` 起点差异。

## Round 6 -- 2026-12-16

**复核对象**：HEAD `f8b5480`（Round 5 复核点 `18b6c00`；本轮为 `1b83592` 的 manage-changes 收口 + `f8b5480` 重新送审）。**只做窄复核**：按 lead 指令逐条复核 Round 5 的 C-245 / C-246 manage-changes 闭环与 B7；B1 / B2 / B4 / B5 / B6 已闭合，本轮不重开。**结论：仍为 `Changes requested`**——C-245 / C-246 的用户确认记录、PRD Decisions / 变更记录与 RFCS Closed 登记已补齐，本轮复核确认 Closed；B7 仍未闭合，且本轮由 `planned` 改成 `existing` 的 4 行里有 2 行的断言不存在、1 行只覆盖一部分。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `f8b5480`，开工时与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  116 passed (116)
      Tests  1077 passed (1077)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒

$ git diff --name-only 18b6c00..HEAD -- src
（无输出）
```

- `git diff 18b6c00..HEAD --name-only`：`PRD.md`、`FEATURES.md`、`RFCS.md`、`RFCs/RFC-025-voice-playback-sync.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-022.md`、`tests/client/voice-stage.test.tsx`。`src` 零变更；测试侧新增 1 条客户端用例并将 TEST-STRATEGY 的 4 行 `planned` 改为 `existing`。测试数字为 116 files / 1077 tests（比 Round 5 多 1 条）+ meta 7 / 35；e2e 18 passed；selfplay 1 局。
- 探针备份在 `/tmp/review-rfc025-r6-backup/`。每个探针后从备份恢复，`shasum -a 256 -c` 三个源文件逐个 OK；`git status --porcelain` 为空。恢复后定向重跑 `voice-gate.test.ts` 4、`voice-wait-placement.test.ts` 1、`voice-stage.test.tsx` 12 全绿。未做真实声卡实听。

### 2. Round 5 的 C-245 / C-246 manage-changes 闭环逐条复核

**结论：闭环已补齐，C-245 / C-246 本轮复核确认 Closed。** Round 5 提出的「用户确认写入 CR-022 与 PRD Decisions、RFCS 登记 Closed」三项都在 `1b83592` 落地。

| 复核项 | 本轮状态（HEAD） | 判定 |
|---|---|---|
| 用户确认记录 | `changes/CHANGE-REQUEST-022.md:121-122` 在 §7 追加「本澄清不扩大 2026-12-15 用户已确认的范围……用户 2026-12-16 选择按此方向继续补齐并评审 RFC-025。」 | ✅ 有用户答复留痕（是摘要记录，不是逐字引述） |
| PRD Decisions | `PRD.md:374` 新增「D55 补充（2026-12-16）」：本地 TTS/音频失败先回退浏览器语音，浏览器语音也失败才 off；`PRD.md:448` 新增 v0.10 变更记录 | ✅ |
| PRD / FEATURES 版本 | PRD v0.10（最后更新 2026-12-16）；FEATURES v1.5、来源 PRD v0.10 | ✅ |
| RFCS 台账 | `RFCS.md` 中 C-245 的 Round 2/3/4/5 行与 C-246 的 Round 4/5 行都追加「Closed（2026-12-16，待 Round 6 复核）」；RFCS v2.185 | ✅（本轮复核确认 Closed） |
| RFC-025 Implementation Notes | Round 5 送审补充已记录（§5 测试改 existing） | ✅ |
| 残留措辞 | `RFCs/RFC-025-voice-playback-sync.md:17` 仍是「播放失败 -> ……保持纯文字流程」；`changes/CHANGE-REQUEST-022.md:61` 仍写「保持 RFC-025 的 `off` 语义」；FR-49 / F65 AC5 仍是泛称「旧语音/文字」 | ⚠️ 非阻塞残留（Round 5 已列建议，本轮未清） |
| RFCS 头部来源 | 闭环提交升了 PRD v0.10 / FEATURES v1.5，但 RFCS 头部来源仍写 `PRD.md` v0.9 / `FEATURES.md` v1.4 | ⚠️ 文档簿记不一致（本轮写入评审时已同步，见 §4） |

**逐条判断**：

1. **用户确认留痕成立。** Round 5 的 blocker 是「没有用户答复 / PRD Decisions 没动 / RFCS 仍 Open」。HEAD 的 CR-022 §7 已有 2026-12-16 的用户选择记录，PRD D55 补充与 v0.10 变更记录已更新，RFCS 的每一条 C-245 / C-246 也都标了 Closed。三者齐全，按仓库内可见记录可以关闭两条冲突，不再算阻塞。
2. **正文口径仍一致。** PRD FR-44 `:187`、FEATURES F60 AC5 `:106`、RFC-025 §4.1 `:70-71` / AC6 `:89-90`、RFC-027 §3.5 `:71-72`、CR-022 §7 都写「本地 TTS/音频失败 → 先回退浏览器语音 → 浏览器语音不可用/抛错/onerror → off」；实现 `VoiceStage.tsx:195-226` 与这个链一致（本轮 `src` 无 diff）。
3. **残留措辞不清掉不阻塞，但请尽快清。** `RFC-025:17` 与 `CR-022:61` 是旧口径的字面残留，和同一文件后面的 §4.1 / §7 先后矛盾；本轮只关闭已在台账和 Decisions 留下的口径，不代实现方改写这些句子。建议下轮随文档整理一并改掉，避免下一位读者把 §2 当现行边界。

### 3. Round 5 的 B7 逐条复核

**未闭合。** Round 5 是 9/10 `planned`（只有第 9 行 `existing`）；本轮 4 行 `planned -> existing`（第 2、3、5、6 行），但仍 5/10 `planned`（1、4、7、8、10），且新标 `existing` 的 3 行有断言缺口。逐行如下：

| AC | 本轮 Exists? | 本轮证据 | 判定 |
|---|---|---|---|
| 1 | planned | `tests/server/orchestrator-voice.test.ts` 仍不存在；编排层无行为测试。M-R6-6 注释掉唯一 wait 调用后源码守卫仍绿 | ❌ |
| 2 | existing（本轮改） | 改指 `tests/server/voice-gate.test.ts:16-26`，但该用例只在 `played` 后 `expect(waiting).resolves.toBe(true)`，中途从不检查 Promise 仍 pending。M-R6-1 把到期条件改 `if (true)` → **4 passed** | ❌ 过度声明，AC2「心跳期间保持等待」仍无锁 |
| 3 | existing（本轮改） | `voice-gate.test.ts:28-43` 两条 15 秒超时用例用假表真跑，超时断掉会红 | ✅ |
| 4 | planned | `tests/server/phase-timer.test.ts` 仍无 `voice` / `VoiceGate` / `startedAtOverride` 断言（grep 无命中） | ❌ |
| 5 | existing（本轮改） | 新增 `tests/client/voice-stage.test.tsx:222-246`：点击推进、Enter 清空并 `played`。M-R6-4 让 `advance()` 早退 → **1 failed / 11 passed**（有牙）；但删掉空格分支 M-R6-2 → **12 passed**，删掉 `speechSynthesis.cancel()` M-R6-3 → **12 passed**；计划行还把原来的「空格取消当前」删成了「点击/Enter 停当前」 | ⚠️ 部分（只锁点击/Enter 推进，空格与「停当前」无锁；计划行删掉了 AC5 的空格要求） |
| 6 | existing（本轮改） | 无语音能力与 `onerror` 的 off 用例有（`:156-201`），但 `speak()` 抛错无任何测试。M-R6-5 把 `speakAnnouncement` 的 catch 改成 `throw` → **12 passed** | ❌ 过度声明，`speak()` 抛错分支无锁 |
| 7 | planned | `tests/server/voice-visibility.test.ts` 不存在；`tests/client/voice.test.ts` 只测 `announcementsFrom` 的纯映射，不测可见性过滤 | ❌ |
| 8 | planned | 未改；全量 engine 套件只证明回归全绿，不等于该计划行已回填 | ⚠️ 仍 planned |
| 9 | existing | 未改（`voice-http.test.ts`），上一轮已接受 | ✅ |
| 10 | planned | `tests/e2e/voice.spec.ts` 仍不存在 | ❌ |

变异探针（目标串均先断言存在；探针后源码哈希按备份恢复；全量复跑见 §1）：

| 探针 | 注入 | 定向测试 | 结果 |
|---|---|---|---|
| M-R6-1 | `src/server/channels/voice.ts:38` 的到期条件改 `if (true)`（同 M-R5-1） | `tests/server/voice-gate.test.ts` | **4 passed** → AC2 等待强度仍无锁 |
| M-R6-2 | `VoiceStage.tsx:322` 去掉 `event.key === ' '` 分支 | `tests/client/voice-stage.test.tsx` | **12 passed** → AC5 空格推进仍无锁 |
| M-R6-3 | `VoiceStage.tsx:267` 的 `window.speechSynthesis?.cancel()` 删除 | `tests/client/voice-stage.test.tsx` | **12 passed** → 「停当前」仍无锁 |
| M-R6-4 | `VoiceStage.advance()` 开头 `return`（同 M-R5-2） | `tests/client/voice-stage.test.tsx` | **1 failed / 11 passed** → 新用例对点击/Enter 推进有牙，有进步 |
| M-R6-5 | `VoiceStage.tsx:175-177` 的 `catch { utterance = null }` 改成 `throw` | `tests/client/voice-stage.test.tsx` | **12 passed** → `speak()` 抛错分支无锁 |
| M-R6-6 | 注释掉 `src/server/orchestrator.ts:1077` 的 `await deps.voiceGate?.waitForPlayback();` | `tests/server/voice-wait-placement.test.ts` | **1 passed** → 唯一 wait 守卫仍可被注释绕过 |
| M-R6-7 | `src/server/channels/voice.ts:26,38` 的两处 15 秒超时条件改 `if (false)` | `tests/server/voice-gate.test.ts` | **2 failed / 2 passed**（两条超时用例超时失败）→ 第 3 行的超时断言有牙 |

**判定与缺口**：

- **5/10 仍 `planned`**（1、4、7、8、10）：orchestrator 行为、放行后计时、voice-visibility、e2e 都还是空计划；`tests/server/orchestrator-voice.test.ts`、`tests/server/voice-visibility.test.ts`、`tests/e2e/voice.spec.ts` 三个文件仍不存在；`phase-timer.test.ts` 仍无 voice 断言。原计划的 `voice-queue.test.tsx` 折进 `voice-stage.test.tsx` 可以接受，但只补到点击/Enter 推进。
- **三行 `existing` 名不副实**：第 2 行（等待强度）、第 6 行（`speak()` 抛错）没有对应断言；第 5 行只覆盖「点击/Enter 下一条 + 队列空 played」，不覆盖空格，也不验证取消当前播报。TEST-1 要求每条 AC 有会被回归打红的测试，这些行不能现在就算 coverage。
- **F61（C-243）仍无任何自动化验证**：`grep -rn "SpeechRecognition" tests` 无命中；`SpeechInput` 只在组件/可访问性测试里渲染，语音输入入口、结果回填、失败路径无测试。
- **AC2 心跳等待 / AC4 gate 后计时 / AC1 编排接线**仍只有「不报错」的绿：M-R6-1 / M-R6-6 都仍绿，无法防回归。AC5 空格的显式要求在本轮 TEST-STRATEGY 改写中消失了，这是把计划改窄而不是补测试。
- **簿记仍不一致**：`TEST-STRATEGY.md:139` 总览的 RFC-025 行仍是 `10 | 0 | 10`，但本节已有 10 个计划行（5 existing / 5 planned），上一轮指出的数字未回填。

因此 **B7 / TEST-1 仍阻塞**，但本轮有实质进展：第 3 行两条超时用例确实有锁，第 5 行的点击/Enter 推进经 M-R6-4 验证有牙，第 6 行的无语音 / `onerror` 用例有效。下轮需：补齐 1/4/7/10 与 F61，或走 `/manage-changes` 明确移出；把 2/6 行改回 `planned` 或补出让 M-R6-1 / M-R6-5 打红的断言；第 5 行补空格与 cancel 断言（恢复计划里的空格）；把 orchestrator 源码守卫换成行为测试，并回填总览数字。

### 4. 冲突与文档

- **C-245 / C-246：Closed（Round 6 复核确认）**。用户确认记录在 CR-022 §7、决定在 PRD D55 补充 / v0.10 变更记录、RFCS 台账已标 Closed。
- **C-243 仍 Open**（F61 无 AC / 无测试，B7）；**C-244 仍 Open**（§2 措辞澄清未做）；**C-241 仍 Open**：RFC-025 仍不能置 `Reviewed`，RFC-027 继续受前置约束。
- 本轮评审把 `RFCS.md` 头部来源从 `PRD.md` v0.9 / `FEATURES.md` v1.4 同步到 v0.10 / v1.5，版本 bump 到 v2.186 并在变更历史登记 Round 6（闭环提交把版本升到 v2.185 时漏了变更历史行，本轮补记）；状态回到 `Changes requested`（RFC-025 表与 RFC 正文）。
- 非阻塞、仍待处理：Round 5 已列的残留措辞 `RFC-025:17` / `CR-022:61` / FR-49 `:192` / F65 AC5 `:111`；`TEST-STRATEGY.md:139` 总览数字；Round 1 起遗留的 `VoiceStage.tsx:91-95` console.log、`voice.ts:11,16` 只写不读的 `lastSeq`、§4.2「第 i / n 条」、`ResultModal.tsx:41` autoFocus、`GET /api/games/:id/timer` 起点差异；以及 Round 5 指出的 `audio.onerror`、非 `NotAllowedError` 的 `play()` 拒绝回退、「浏览器语音也失败 → off」终态无常驻测试（仍无新增）。

### 5. 评审结论

- **RFC Adherence**：NEEDS WORK —— C-245 / C-246 闭环已补齐并复核 Closed；B7 未闭合（5/10 planned；2/6 行 `existing` 过度声明；AC1 / AC2 / AC4 / AC5 / AC7 的回归锁仍缺）。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）。
- **Security**：PASS（未重开，Round 1 结论不变）。
- **Performance**：PASS（未重开）。
- **Maintainability**：NEEDS WORK —— 4 行新标 `existing` 只有 1.5 行有断言；M-R6-1 / 2 / 3 / 5 / 6 全绿，M-R6-4 与 M-R6-7 打红。

**Overall Risk Level: High**

**Summary**：Round 6 门禁全绿（typecheck / lint / format / build / 116 files / 1077 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局；`src` 无 diff）。C-245 / C-246 的 manage-changes 闭环已由 `1b83592` 补齐：CR-022 §7 有用户 2026-12-16 选择记录，PRD D55 补充与 v0.10 变更记录、FEATURES v1.5、RFCS Closed 登记齐全，本轮复核确认 Closed。B7 仍未闭合：10 行里 5 行仍 planned，新改 existing 的第 2、6 行没有对应断言、第 5 行只覆盖点击/Enter 推进，空格与「停当前」无锁，F61 仍无测试，M-R6-1 / 2 / 3 / 5 / 6 仍全绿。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1** —— 5/10 `planned`（1、4、7、8、10）；`orchestrator-voice.test.ts`、`voice-visibility.test.ts`、`e2e/voice.spec.ts` 不存在，phase-timer 无 voice 断言；第 2 行 `existing` 不验证等待仍 pending（M-R6-1 4 passed），第 6 行无 `speak()` 抛错测试（M-R6-5 12 passed），第 5 行无空格 / cancel 断言（M-R6-2 / M-R6-3 12 passed）且计划行删掉了空格；F61 无测试（C-243）；wait 守卫仍可被注释绕过（M-R6-6 1 passed）。**本轮唯一新锁是点击/Enter 推进（M-R6-4 → 1 failed / 11 passed）。**

**Improvement Suggestions（非阻塞）**：

- 清掉残留旧措辞：`RFCs/RFC-025-voice-playback-sync.md:17`、`changes/CHANGE-REQUEST-022.md:61`、`PRD.md:192` FR-49 / `FEATURES.md:111` F65 AC5 的「旧语音/文字」先后链。
- 回填 `TEST-STRATEGY.md:139` 的 RFC-025 总览数字（现为 `10 | 0 | 10`，与表内 5 existing / 5 planned 不符）。
- 补 `audio.onerror`、非 `NotAllowedError` 的 `play()` 拒绝回退浏览器语音、以及「浏览器语音也失败 → off」终态的常驻测试（Round 5 已列，本轮仍无）。
- 按 TEST-STRATEGY 落 orchestrator 行为测试（AI 不等、`playerAction` 等待、心跳保持、15 秒放行）、phase-timer gate 后计时、voice-visibility、e2e；把 `exists` 标到确实有断言的用例上，不要先改标签。
- 处理 Round 1 起遗留的 console.log / 未用 `lastSeq` /「第 i / n 条」/ ResultModal autoFocus / `/timer` 起点差异。

## Round 5 -- 2026-12-16

**复核对象**：HEAD `c0d5c06`（Round 4 复核点 `7fbc28e`；本轮为 `2d57fb4` 文档同步 + `c0d5c06` 重新送审）。**只做窄复核**：按 lead 指令逐条复核 Round 4 的 C-245 / C-246 文档同步与 B7；B1 / B2 / B4 / B5 / B6 已闭合，本轮不重开。**结论：仍为 `Changes requested`**——失败回退的正文口径已在 PRD / FEATURES / RFC-025 / RFC-027 / CR-022 对齐，但 RFCS 的 C-245 / C-246 仍标 Open，CR-022 §7 也没有用户确认记录（未形成一次完成的 `/manage-changes` 闭环）；B7 与 Round 3 / 4 完全相同。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `c0d5c06`，开工与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  116 passed (116)
      Tests  1076 passed (1076)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒

$ git diff --name-only 7ff6929..HEAD -- src tests TEST-STRATEGY.md
（无输出）
```

- `git diff --name-only 7fbc28e..HEAD` 只有 6 个文档：`PRD.md`、`FEATURES.md`、`RFCS.md`、`RFCs/RFC-025-voice-playback-sync.md`、`RFCs/RFC-027-ai-voice-persona-delivery.md`、`changes/CHANGE-REQUEST-022.md`；没有代码、测试或 TEST-STRATEGY 变更。测试数字与 Round 4 相同（116 files / 1076 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局）。
- 探针从 `/tmp/review-rfc025-r5-backup/` 恢复：`src/server/channels/voice.ts`、`src/client/components/VoiceStage.tsx`、`src/server/orchestrator.ts` 的 SHA-256 与备份逐个相等（`shasum -a 256 -c` 三个 OK）；`git status --porcelain` 只有本轮评审写入的 3 个文档；恢复后定向重跑 `voice-gate.test.ts` + `voice-wait-placement.test.ts` 5 tests、`voice-stage.test.tsx` 11 tests 全绿。未做真实声卡实听。

### 2. Round 4 的 C-245 / C-246 文档同步逐条复核

**结论：正文口径的实质冲突已消除；但裁决台账未按 `/manage-changes` 闭环（RFCS 仍 Open、无用户确认记录），不能记 Closed。**

| 复核项 | 本轮状态（HEAD） | 判定 |
|---|---|---|
| `PRD.md:187` FR-44 | 已改成「语音关闭、浏览器不支持或浏览器语音失败时退回文字流程；启用本地 TTS 时合成/音频失败按 FR-49 先回退浏览器语音」 | ✅ 已同步 |
| `PRD.md:192` FR-49 | 未改，仍只写「语音失败、超时或引擎离线时自动回退旧语音/文字，不阻塞对局、不改变规则状态」 | ⚠️ 与 FR-44 不冲突，但未写出「先浏览器语音、再失败才 off」；非阻塞残留 |
| `FEATURES.md:106` F60 AC5 | 已改成「语音关闭/浏览器语音失败回退文字，本地 TTS 失败按 F65 先回退浏览器语音」 | ✅ 已同步 |
| `FEATURES.md:111` F65 AC5 | 未改，仍「TTS 超时/离线回退旧语音或文字，不阻塞对局」 | ⚠️ 与 F60 AC5 不冲突，但没有同样的先后链；非阻塞残留 |
| `RFCs/RFC-025-voice-playback-sync.md:70-71` §4.1、`:89-90` AC6 | Round 4 已改的「本地 TTS/音频失败先回退浏览器语音、浏览器语音不可用/失败才 off」仍在 | ✅ 已同步（上轮） |
| `RFCs/RFC-025-voice-playback-sync.md:17` §2 | 仍写「语音关闭、浏览器不支持、播放失败 -> 不等待，保持纯文字流程」 | ⚠️ 与新口径字面不一致的残留；非阻塞 |
| `RFCs/RFC-027-ai-voice-persona-delivery.md:71-72` §3.5 | 已改成「合成失败先用 `speakAnnouncement()`，浏览器语音也不可用或报错则 off」「播放失败时回退浏览器语音，浏览器语音也失败必须 off」 | ✅ 已同步 |
| `changes/CHANGE-REQUEST-022.md:114-119` §7 | 新增「失败回退口径澄清（2026-12-16）」，写明先回退浏览器语音、再失败才 off 并列出已同步产物 | ⚠️ 只有结论，没有「用户已确认」的答复；同一文件 `:61` 仍留「保持 RFC-025 的 `off` 语义」 |
| PRD Decisions / 变更记录 | D55 未动，文件头仍是 v0.9 / 最后更新 2026-12-15，变更记录最后一行仍为 2026-12-15 | ❌ 没有按 `/manage-changes` 把这次裁决写进 Decisions 与变更记录 |
| `RFCS.md:1381-1382` C-245 / C-246 | 两条仍标 Open，没有 Round 5 的关闭记录 | ❌ 冲突台账未闭环 |

**逐条判断**：

1. **正文文本已经对齐。** Round 4 点名要同步的 PRD FR-44、FEATURES F60 AC5、RFC-027 §3.5、RFC-025 §4.1 / AC6 现在都描述同一条链：本地 TTS / 音频失败 → 先回退浏览器语音 → 浏览器语音不可用、抛错、`onerror` → `off` 并继续文字流程。C-246 的直接文本矛盾（FR-44 / F60 AC5 要求直接回文字、RFC-027 要求 audio 失败必须 off）已消除；C-245 的核心口径冲突也随之消除。代码 `VoiceStage.tsx:195-226` 的 `voiceAudio` 失败/null、`audio.onerror`、非 autoplay 的 `play()` 拒绝仍走 `useBrowserSpeech()`，与这个新口径一致。
2. **但还不是一次完成的 `/manage-changes`。** Round 4 明确要求「逐条请用户确认 C-245 … 把 RFCS 的 C-245 记为 Closed」。本轮 §7 是新增的结论性澄清，没有任何用户答复的记录；CR 头部仍是「已接受（2026-12-15）」，PRD 的 Decisions（D55）与变更记录也没有新增这一口径。若用户确实在本轮会话里确认过，需要把答复原样记入 `changes/CHANGE-REQUEST-022.md` 与 `PRD.md` 的 Decisions / 变更记录；否则仍要走 `/manage-changes` 请用户裁决。
3. **冲突台账仍标 Open。** `RFCS.md:1381-1382` 的 C-245 / C-246 没有关闭记录。RFCS 是冲突状态的唯一台账，文本改对不会自动把它变成 Closed；本轮不代实现方把它当已关闭。
4. **残留措辞（非阻塞）**：`RFC-025:17` 的「播放失败 -> 保持纯文字流程」、`CHANGE-REQUEST-022:61` 的「保持 RFC-025 的 `off` 语义」仍与 §7 的新表述不一致；`PRD:192` FR-49 / `FEATURES:111` F65 AC5 仍只有「旧语音/文字」的泛称。建议随下轮文档收口一并改掉。
5. **回归锁仍缺（归入 B7）**：`audio.onerror`、非 `NotAllowedError` 的 `play()` 拒绝的回退、以及「浏览器语音也失败 → off」的终态目前没有常驻测试（`tests/client/voice-stage.test.tsx:381` 只覆盖 `voiceAudio` 失败/null 回退）；本轮没有新增测试。

### 3. Round 4 的 B7 逐条复核

**未闭合；相对 Round 3 无任何变化。**

- `TEST-STRATEGY.md:632-647` 仍是 10 条：只有第 9 行 `existing`，第 1–8、10 行 9 条仍是 `planned`（总览 `:139` 仍是 10 行计划 / 0 / 10）；四个计划文件仍不存在：`tests/server/orchestrator-voice.test.ts`、`tests/client/voice-queue.test.tsx`、`tests/server/voice-visibility.test.ts`、`tests/e2e/voice.spec.ts`；`tests/server/phase-timer.test.ts` 里 `grep -n "voice\|VoiceGate\|TurnGate\|startedAtOverride"` 仍无输出；`grep -rn "SpeechRecognition" tests` 仍无命中（F61 / C-243）。
- 本轮没有新增任何测试文件或用例：`git diff 7ff6929..HEAD -- src tests TEST-STRATEGY.md` 为空；RFC-025 相关常驻用例仍只有 `voice-gate.test.ts` 4 条、`voice-http.test.ts` 2 条、`voice-stage.test.tsx` 11 条、`voice.test.ts` 2 条、`voice-wait-placement.test.ts` 1 条。
- 变异探针（目标串均先断言存在；探针后源码哈希恢复；全量复跑见 §1）：

| 探针 | 注入 | 定向测试 | 结果 |
|---|---|---|---|
| M-R5-1 | `src/server/channels/voice.ts:38` 的到期条件改 `if (true)`（首 tick 即放行，Round 3 / 4 同款） | `tests/server/voice-gate.test.ts` | **4 passed** → AC2「心跳期间保持等待」仍无锁 |
| M-R5-2 | `VoiceStage.advance()` 开头 `return`（点击/Enter/空格推进全部失效） | `tests/client/voice-stage.test.tsx` | **11 passed** → 手动推进仍无锁 |
| M-R5-3 | 注释掉 `src/server/orchestrator.ts:1077` 的 `await deps.voiceGate?.waitForPlayback();` | `tests/server/voice-wait-placement.test.ts` | **1 passed** → 源码文本守卫仍可被注释绕过，没有编排层行为测试 |

- 因此 AC1 / AC2 / AC4 / AC5 / AC7 仍没有「行为退化会红」的自动化测试；AC8 仍由 `src/engine` diff 为空 + 全量套件覆盖，AC9 仍由全量套件覆盖。B7 阻塞继续。

### 4. 冲突与文档

- **C-245 / C-246 仍 Open**：本轮只完成正文同步，缺用户确认记录与 RFCS 的 Closed 登记（见 §2）。**C-243 仍 Open**（F61 无 AC / 测试，本轮未涉及）；**C-244** 的 §2 措辞澄清仍待做；**C-241** 仍 Open（RFC-025 未 `Reviewed`，RFC-027 继续受前置约束）。
- 非阻塞、仍待处理（Round 1 起）：`VoiceStage.tsx:91-95` 的生产 `console.log`；`voice.ts:11,16` 只写不读的 `lastSeq`；§4.2「第 i / n 条」未实现；`ResultModal.tsx:41` 仍 `autoFocus`；`GET /api/games/:id/timer` 的 gate 后起点差异。Round 3 观察到的「`onerror` 报 `off` 后 `[current, queue.length]` effect 又补一次 `played`」仍在。

### 5. 评审结论

- **RFC Adherence**：NEEDS WORK —— C-245 / C-246 正文口径已统一，但裁决台账未闭环（缺用户确认、RFCS 仍 Open）；B7 回归锁仍缺。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）；本轮文档修改没有按 `/manage-changes` 记录用户答复。
- **Security**：PASS（未重开，Round 1 结论不变）。
- **Performance**：PASS（未重开）。
- **Maintainability**：NEEDS WORK —— 9/10 planned，M-R5-1 / 2 / 3 全绿，wait 守卫只读源码。

**Overall Risk Level: High**

**Summary**：Round 5 只有文档改动（`git diff 7ff6929..HEAD -- src tests TEST-STRATEGY.md` 为空），门禁全绿（116 files / 1076 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局）。失败回退的正文口径已在 PRD FR-44、FEATURES F60 AC5、RFC-025 §4.1 / AC6、RFC-027 §3.5、CR-022 §7 对齐，C-246 的文本矛盾已消除；但 RFCS 的 C-245 / C-246 仍标 Open，§7 没有用户确认记录、PRD Decisions / 变更记录未更新，未形成一次完成的 `/manage-changes` 闭环。B7 与 Round 4 完全相同：9/10 `planned`、4 个文件缺失、M-R5-1 / 2 / 3 全绿。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **C-245 / C-246 裁决未闭环** —— 正文文本已对齐（FR-44 `:187`、F60 AC5 `:106`、RFC-027 §3.5 `:71-72`、RFC-025 §4.1 / AC6、CR-022 §7 `:114-119`），但 `RFCS.md:1381-1382` 仍标 Open；CR-022 §7 没有用户确认答复，CR 头仍「已接受（2026-12-15）」，PRD Decisions / 变更记录未动。需把用户确认写入 CR-022 与 PRD Decisions（或仍走 `/manage-changes`），并把 RFCS 的 C-245 / C-246 记 Closed。
2. **B7 / TEST-1** —— 9/10 `planned`、4 个文件不存在、phase-timer 无 voice 断言、F61 无测试；M-R5-1（gate 4 passed）、M-R5-2（advance 11 passed）、M-R5-3（comment 1 passed）全绿；无 orchestrator 行为测试，唯一 wait 守卫是源码文本扫描。

**Improvement Suggestions（非阻塞）**：

- 把残留措辞一并收口：`RFCs/RFC-025-voice-playback-sync.md:17` 的「播放失败 → 保持纯文字流程」、`changes/CHANGE-REQUEST-022.md:61` 的「保持 RFC-025 的 `off` 语义」、`PRD.md:192` FR-49 / `FEATURES.md:111` F65 AC5 的「旧语音/文字」先后链。
- 补 `audio.onerror` / 非 `NotAllowedError` 的 `play()` 拒绝回退浏览器语音的常驻测试，以及「浏览器语音也失败 → off」的终态锁。
- 按 TEST-STRATEGY 落 orchestrator 行为测试（AI 不等、`playerAction` 等待、心跳保持、15 秒放行）、phase-timer 的 gate 后计时、voice-queue 的点击/Enter/空格/队列空 `played`、voice-visibility、e2e，并把 `Exists?` 改实际。
- 处理 Round 1 起遗留的 console.log / 未用 `lastSeq` /「第 i / n 条」/ ResultModal autoFocus / `/timer` 起点差异。

## Round 7 -- 2026-12-16

**复核对象**：HEAD `23b2ec8`（Round 6 复核点 `f8b5480`；新增 `8377fa5` 两个测试文件的补充与 `23b2ec8` 重新送审）。**窄复核**：按 lead 指令只逐条复核 Round 6 列出的 B7 测试缺口；B1 / B2 / B4 / B5 / B6 与 C-245 / C-246 已闭合，本轮不重开。**结论：仍为 `Changes requested`**——本轮新增的三项断言有牙：心跳等待期间未 settle、空格分支、`speak()` 抛错；但 5/10 仍 planned，AC2 心跳续期与 AC5 的 cancel 锁仍漏，F61 及 TEST-STRATEGY 的其余 Round 6 缺口均未动。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `23b2ec8`，开工时与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  116 passed (116)
      Tests  1078 passed (1078)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- `git diff --name-only f8b5480..HEAD -- src` 与 `-- TEST-STRATEGY.md` 均为空。`git diff --name-status f8b5480..HEAD -- tests TEST-STRATEGY.md` 只有 `tests/client/voice-stage.test.tsx`、`tests/server/voice-gate.test.ts` 两处测试改动（`8377fa5`）；其余改动只有 `e364152` 的上一轮评审文档与 `23b2ec8` 的重新送审文档（`RFCS.md`、`RFCs/RFC-025-voice-playback-sync.md`、`reviews/REVIEW-RFC-025.md`），无产品源码变更。
- 测试数字 116 files / 1078 tests（比 Round 6 多 1 条：`speak()` 抛错）+ meta 7 / 35；e2e 18 passed；selfplay 1 局。未做真实声卡实听。

### 2. Round 6 的 B7 逐条复核

**未闭合。** Round 6 点名的三项新增断言本轮有牙（M-R7-1 / 3 / 6 打红），但 B7 整体仍缺 5/10 planned、F61 等；逐条如下：

| Round 6 缺口 | 本轮事实（HEAD） | 判定 |
|---|---|---|
| AC1：orchestrator 行为测试缺失；只有可被注释绕过的 wait 源码守卫 | `tests/server/orchestrator-voice.test.ts` 仍不存在；`TEST-STRATEGY.md:636` 仍 `planned`。M-R7-5 注释掉 `src/server/orchestrator.ts:1077` 的 wait 后 `voice-wait-placement.test.ts` 仍 **1 passed** | ❌ |
| AC2：只断言 `played` 后 resolve，中途不查 pending（M-R6-1） | `tests/server/voice-gate.test.ts:16-33` 新增 `settled` 标记，5s / 10s 各断言仍为 `false`；M-R7-6 把到期条件改 `if (true)` → **1 failed / 3 passed**，Round 6 点名的 M-R6-1 已闭合。但用例只在 5s 心跳后再走到 10s，从未跨过 15s；M-R7-4 让心跳不再刷新 `lastSeen` → **4 passed**，心跳续期仍无锁 | ⚠️ 部分 |
| AC4：phase-timer 无 voice / gate 后计时断言 | `grep -nEi 'voice\|VoiceGate\|startedAtOverride' tests/server/phase-timer.test.ts` 无命中；`TEST-STRATEGY.md:639` 仍 `planned` | ❌ |
| AC5：空格分支无锁（M-R6-2） | 用例扩成 3 条消息，点击→第二条、Enter→第三条、空格清掉第三条；M-R7-1 删 `VoiceStage.tsx:322` 的 `' '` 分支 → **1 failed / 12 passed**，空格分支已锁。但 `TEST-STRATEGY.md:640` 的计划行仍只写「点击/Enter」，删掉的空格要求仍未恢复 | ✅ 行为 / ❌ 计划 |
| AC5：「停当前」的 cancel 断言仍无锁（M-R6-3） | 新增 `const cancel = vi.spyOn(...); expect(cancel).toHaveBeenCalled()`（`tests/client/voice-stage.test.tsx:242,265`），M-R7-2 删 `VoiceStage.tsx:267` 的 advance 内 `cancel()` 后仍 **13 passed**。原因是换句时 `useEffect` 清理在 `VoiceStage.tsx:233` 也调 `cancel()`；该断言被 cleanup 满足，不能区分 advance 自己的取消调用 | ⚠️ 断言在但无区分力 |
| AC6：`speak()` 抛错分支无锁（M-R6-5） | 新增 `tests/client/voice-stage.test.tsx:186-202`：`speak()` 抛错时不崩、`voiceStatus('g','off',0)`、退出舞台。M-R7-3 把 `VoiceStage.tsx:175-177` 的 catch 改成 rethrow → **1 failed / 12 passed**，该分支已锁；此前已接受的无语音 / `onerror` 两条仍通过 | ✅ |
| AC7：voice-visibility 缺失 | `tests/server/voice-visibility.test.ts` 仍不存在；`TEST-STRATEGY.md:642` 仍 `planned` | ❌ |
| AC8：引擎行仍 `planned` | 未改；`TEST-STRATEGY.md:643` 仍 `planned`，本轮全量套件绿不等于该行已回填 | ❌ |
| AC10：e2e 语音流程缺失 | `tests/e2e/voice.spec.ts` 仍不存在；`TEST-STRATEGY.md:645` 仍 `planned` | ❌ |
| F61 / C-243：`SpeechRecognition` 无自动化 | 无新测试；`grep -rn "SpeechRecognition" tests` 无命中，`SpeechInput` 仍只在组件 / a11y 渲染测试出现；C-243 仍 Open | ❌ |
| TEST-STRATEGY 总览数字仍不符 | `TEST-STRATEGY.md:139` 仍为 `10 \| 0 \| 10`，与本节 5 existing / 5 planned 不符；`TEST-STRATEGY.md` 本轮无 diff | ❌ |

**5/10 仍 `planned`**：第 1、4、7、8、10 行（`TEST-STRATEGY.md:636-645`）。Round 6 已接受的第 3、9 行及本轮新闭环的第 6 行不再重查；AC2 / AC5 仍是部分覆盖。**F61（C-243）仍无任何自动化验证。**

变异探针（目标串均先断言恰好 1 处；探针后源码从 `/tmp/review-rfc025-r7-backup/` 恢复；三文件 SHA-256 逐个核对 OK，`git status --porcelain` 为空；恢复后定向复跑 3 files / 18 tests 全绿）：

| 探针 | 注入 | 定向测试 | 结果 | 判定 |
|---|---|---|---|---|
| M-R7-1 | `VoiceStage.tsx:322` 去掉 `event.key === ' '` | `tests/client/voice-stage.test.tsx` | **1 failed / 12 passed** | AC5 空格分支已锁 |
| M-R7-2 | `VoiceStage.tsx:267` 删 advance 内的 `window.speechSynthesis?.cancel()` | `tests/client/voice-stage.test.tsx` | **13 passed** | cancel 断言仍被 `:233` cleanup 满足 |
| M-R7-3 | `VoiceStage.tsx:175-177` 的 catch 改 rethrow | `tests/client/voice-stage.test.tsx` | **1 failed / 12 passed** | AC6 `speak()` 抛错已锁 |
| M-R7-4 | `voice.ts:18` 的 `lastSeen` 只在首次设置（心跳不续期） | `tests/server/voice-gate.test.ts` | **4 passed** | 心跳跨 15s 续期仍无锁（本轮新缺口） |
| M-R7-5 | 注释 `orchestrator.ts:1077` 的 `await deps.voiceGate?.waitForPlayback();` | `tests/server/voice-wait-placement.test.ts` | **1 passed** | 源码 wait 守卫仍可绕过（同 M-R6-6） |
| M-R7-6 | `voice.ts:38` 到期条件改 `if (true)`（同 M-R6-1） | `tests/server/voice-gate.test.ts` | **1 failed / 3 passed** | M-R6-1 已闭合 |

**补充说明**：M-R7-4 的 5s 心跳后只再推进 5s（总时长 10s）就 `played`，因此测不到心跳是否把 15s 截止时间往后延；要让「正常长语音不被固定时长切断」有锁，应在一次心跳后推进到 16s 以上并断言 Promise 仍不 settle，再 `played`。M-R7-2 则要区分 `advance()` 的同步取消与 effect cleanup 的取消；若 team 认为同一 commit 的 cleanup 已等价，应把这条登记为等价变异并去掉重复调用，而不是用 `toHaveBeenCalled()` 冒充已覆盖。

### 3. 冲突与文档

- **C-243 仍 Open**（F61 无 AC / 无测试，B7）；**C-244 仍 Open**（§2 措辞澄清未做）；**C-241 仍 Open**：RFC-025 仍不能置 `Reviewed`，RFC-027 继续受前置约束。C-245 / C-246 已在 Round 6 确认 Closed，不重开。
- 本轮未发现新冲突。`23b2ec8` 只把 RFC-025 状态改回 `Implemented` 并补了 Round 6 送审说明；本轮复核按 B7 未闭合改回 `Changes requested`，并把 `RFCS.md` 升到 v2.187（补 Round 7 登记与变更历史）。实现方没有更新 `TEST-STRATEGY.md`，5/10 planned、总览 `10 | 0 | 10` 与第 5 行漏掉空格仍是未收口的文档簿记。
- 非阻塞、仍待处理（沿用 Round 6，不重开）：`VoiceStage.tsx:91-95` 的生产 `console.log`、`voice.ts:11,16` 只写不读的 `lastSeq`、§4.2「第 i / n 条」、`ResultModal.tsx:41` autoFocus、`GET /api/games/:id/timer` gate 后起点差异、`audio.onerror` / 非 `NotAllowedError` 的 `play()` 拒绝 / 浏览器语音也失败→off 终态无常驻测试，以及 `RFC-025:17` / `CR-022:61` / PRD FR-49 / FEATURES F65 AC5 的残留旧措辞。

### 4. 评审结论

- **RFC Adherence**：NEEDS WORK —— B7 未闭合：5/10 planned，AC2 心跳续期 / AC5 cancel 仍漏，F61 无测试，Round 6 的 TEST-STRATEGY 簿记未改；本轮新闭环的是 AC2 的即时放行断言、AC5 空格分支与 AC6 `speak()` 抛错。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）。
- **Security**：PASS（未重开，沿用 Round 1 结论）。
- **Performance**：PASS（未重开，沿用 Round 1 结论）。
- **Maintainability**：NEEDS WORK —— M-R7-2 / 4 / 5 仍绿；cancel 断言被 cleanup 遮盖；AC2 尚未跨过 15s 截止时间。

**Overall Risk Level: High**

**Summary**：Round 7 门禁全绿（typecheck / lint / format / build；116 files / 1078 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局；`src` 无 diff）。`8377fa5` 新增的未 settle 断言、空格分支与 `speak()` 抛错用例都经变异验证有牙；但 B7 仍未闭合：5/10 仍 planned，F61 无自动化，phase-timer / visibility / e2e / orchestrator 行为测试仍缺，M-R7-5 仍可注释绕过 wait 守卫。新增的 cancel 断言被 effect cleanup 满足，心跳续期也仍无锁。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1** —— `TEST-STRATEGY.md` 5/10 仍 `planned`（1、4、7、8、10）；`orchestrator-voice.test.ts`、`voice-visibility.test.ts`、`e2e/voice.spec.ts` 仍缺，`phase-timer.test.ts` 仍无 voice 断言；F61（C-243）无测试；M-R7-5（wait 源码守卫 1 passed）仍可绕过。AC2 的 M-R6-1 已修，但 M-R7-4（心跳不续期 4 passed）证明 15s 长语音仍无锁；AC5 的 M-R6-2 已修，但 M-R7-2（删 advance 内 cancel 13 passed）仍无区分力，且 `TEST-STRATEGY.md:640` 未恢复「空格」要求、`:139` 总览数字仍错。本轮新闭合：M-R7-1 / 3 / 6 打红。

**Improvement Suggestions（非阻塞）**：

- 给 AC2 补「跨过 15s 仍 pending」：一次 `playing` 心跳后 `advanceTimersByTimeAsync(16_000)` 再断言 `settled === false`，然后 `played`；或循环 3 次 5s 心跳后断言仍未 settle。
- 给 cancel 一个可区分断言：用 `mockClear` 后按动作检查取消次数 / 旧 utterance 状态，或接受 cleanup 等价并删除 `advance()` 里的重复 cancel；同时把 `TEST-STRATEGY.md:640` 的计划文本补回「点击 / Enter / 空格」。
- 回填 `TEST-STRATEGY.md:139` 的 RFC-025 总览为 10 / 5 / 5（或按实际重新计数），并补 AC1 / 4 / 7 / 8 / 10、F61 的测试或走 `/manage-changes` 明确调整范围。

## Round 8 -- 2026-12-16

**复核对象**：HEAD `44398c0`（Round 7 评审点 `23b2ec8`；其后为 `239b39a` 的三个测试文件补充与 `44398c0` 的送审文档）。**窄复核**：按 lead 指令逐条复核 Round 7 的 cancel 次数锁、心跳续期锁、剥注释源码守卫；B1 / B2 / B4 / B5 / B6 与 C-245 / C-246 已闭合，本轮不重开。**结论：仍为 `Changes requested`**——Round 7 点名的三项锁定均已验证闭合，但 B7 的其余已登记缺口本轮未动。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `44398c0`；开工时与探针全部恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  116 passed (116)
      Tests  1078 passed (1078)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)
（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- `git diff --name-only 23b2ec8..HEAD -- src` 为空，`TEST-STRATEGY.md` 无 diff。相对 Round 7 的变更只有三个测试文件的断言（`239b39a`）、Round 7 评审文档与 `44398c0` 的重新送审文档；没有产品源码改动。
- 测试数仍为 116 files / 1078 tests（只改断言、未加用例）+ meta 7 / 35；e2e 18 passed；selfplay 1 局。未做真实声卡实听。

### 2. Round 7 三项锁定逐条复核

| Round 7 锁定项 | 当前断言 / 守卫 | 变异探针结果 | 判定 |
|---|---|---|---|
| AC5 cancel 次数锁 | `tests/client/voice-stage.test.tsx:255-262` 在点击前 `mockClear()`，点击后断言 `cancel` 被调用 **2** 次：`advance()` 的显式 cancel + 旧 utterance effect cleanup 的 cancel | **M-R8-1** 删 `VoiceStage.tsx:267` advance 内的显式 `cancel()` → **1 failed / 12 passed**；**M-R8-4** 删 `VoiceStage.tsx:233` cleanup 内的 `cancel()` → **1 failed / 12 passed** | ✅ 闭合 |
| AC2 心跳续期锁 | `tests/server/voice-gate.test.ts:25-32`：0s 开始等待，5s 发 `playing` 心跳，再推进 11s（总 16s，已越过最初 15s 截止线），仍断言 `settled === false`；之后 `played` 才放行 | **M-R8-2** 把 `voice.ts:18` 改成只在首次设置 `lastSeen`、心跳不续期 → **1 failed / 3 passed**（失败在 `:32` 仍 pending 的断言） | ✅ 闭合 |
| waitForPlayback 剥注释源码守卫 | `tests/server/voice-wait-placement.test.ts:15-17` 先剥块注释与整行 `//` 注释再数 `.waitForPlayback(` | **M-R8-3** 把 `orchestrator.ts:1077` 改成整行 `//` 注释 → **1 failed / 0 passed**；**M-R8-3b** 改成 `/* ... */` → **1 failed / 0 passed**。`code.match(...)` 为 0，`:17` 失败 | ✅ 闭合 |

探针目标串都先断言恰好命中 1 处；每次探针后从 `/tmp/review-rfc025-r8.*` 备份恢复并核对 SHA-256，三个源文件均为 `OK`，探针后 `git status --porcelain` 为空，定向复跑 3 files / 18 tests 全绿。Round 7 的 M-R7-2 / M-R7-4 / M-R7-5 均已打红，三项“无区分力 / 无锁 / 可绕过”的缺陷本身不再成立。

### 3. 仍阻断的 B7（本轮未改，不重开已关闭项）

Round 7 已将下列剩余缺口判为 B7 / TEST-1，Round 8 没有对应改动，也没有 `/manage-changes` 豁免记录：

- `TEST-STRATEGY.md:636,639,642,643,645` 的 1、4、7、8、10 共 **5/10 仍为 `planned`**；`tests/server/orchestrator-voice.test.ts`、`tests/server/voice-visibility.test.ts`、`tests/e2e/voice.spec.ts` 仍不存在，`tests/server/phase-timer.test.ts` 仍无 `voice` / `VoiceGate` / `startedAtOverride` 命中。注释守卫现在有牙，但它仍是源码守卫；AC1 的行为测试和其余计划测试仍缺。
- `TEST-STRATEGY.md:640` 的第 5 行仍只写「点击/Enter」而未回填空格（行为测试已覆盖空格，但计划文本仍漂移）；`:139` 的 RFC-025 总览仍是 `10 | 0 | 10`，与表内 5 existing / 5 planned 矛盾。
- F61 / C-243 仍无自动化：`grep -rn 'SpeechRecognition' tests` 为 0 命中。

### 4. 冲突、文档与结论

- 本轮未发现新冲突。**C-243、C-244、C-241 仍 Open**：RFC-025 仍不能置 `Reviewed`，RFC-027 继续受前置约束。C-245 / C-246 与 B1 / B2 / B4 / B5 / B6 已闭合，本轮未重开。
- `44398c0` 把 RFC-025 状态改回 `Implemented` 并补了 Round 7 送审说明；本轮按 B7 未闭合改回 `Changes requested`，并把 `RFCS.md` 升到 v2.188（补 Round 8 登记与变更历史）。`TEST-STRATEGY.md` 本轮仍无改动。非阻塞、沿用 Round 7 的项本轮未重查。

- **RFC Adherence**：NEEDS WORK —— Round 7 的三项锁定已闭合（cancel 2 次断言、16s 后仍 pending、两种注释均会打红），但 B7 仍剩 5/10 planned、F61 无测试与 TEST-STRATEGY 簿记未回填。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）：AC1、4、7、8、10 仍没有计划中的自动化测试。
- **Security**：PASS（未重开，沿用 Round 1；本轮无 `src` diff）。
- **Performance**：PASS（未重开，沿用 Round 1；本轮无 `src` diff）。
- **Maintainability**：NEEDS WORK —— B7 的缺测与 `TEST-STRATEGY.md` 总览 / 第 5 行漂移仍在。

**Overall Risk Level: High**

**Summary**：Round 8 门禁全绿（typecheck / lint / format / build；116 files / 1078 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局；`src` 无 diff）。Round 7 的 cancel 次数锁、心跳续期锁、剥注释源码守卫三项都经变异探针打红验证，已经闭合；但 B7 的剩余缺口本轮没有改动，5/10 planned、F61 无自动化与 TEST-STRATEGY 簿记仍未收口，**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1** —— Round 7 已登记的剩余项仍在：`TEST-STRATEGY.md:636,639,642,643,645` 的 1、4、7、8、10 仍 `planned`；`orchestrator-voice.test.ts`、`voice-visibility.test.ts`、`e2e/voice.spec.ts` 缺失，`phase-timer.test.ts` 无 voice 断言；F61（C-243）无测试；`TEST-STRATEGY.md:139` 总览数字与 `:640` 空格要求仍未回填。本轮三项锁定本身已不再是阻塞项。

**Improvement Suggestions（非阻塞）**：

- 在重新送审前补齐或按 `/manage-changes` 明确豁免 B7 的剩余计划测试（尤其是 `orchestrator-voice.test.ts`、`phase-timer.test.ts` 的 gate 后计时、狼聊可见性、e2e 与 F61）；同时把 `TEST-STRATEGY.md:139` 改为实际计数，并把 `:640` 补回「空格」。

## Round 9 -- 2026-12-16

**复核对象**：HEAD `d88dd24`（Round 8 评审提交 `208bab9`；其后只有 `754359d` / `52cba55` / `d88dd24`）。**窄复核**：按 lead 指令只复核 Round 8 的 B7 剩余项、新增的 visibility 测试和 TEST-STRATEGY 统计；B1 / B2 / B4 / B5 / B6、C-245 / C-246 与 Round 7 的 cancel 次数锁、心跳续期锁、剥注释源码守卫已经闭合，本轮不重开。**结论：仍为 `Changes requested`**。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `d88dd24`。开工时与全部探针恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  117 passed (117)
      Tests  1080 passed (1080)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
第一次全量：17 passed / 1 failed（4.6m；`tests/e2e/game.spec.ts:452` 猎人回归用例 60s 超时）
该用例单跑：1 passed (34.3s)
全量重跑：18 passed (4.1m)（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- `git diff --name-status 208bab9..HEAD` 只有 `RFCS.md`、`RFCs/RFC-025-voice-playback-sync.md`、`TEST-STRATEGY.md` 与 `A tests/server/voice-visibility.test.ts`；**`src` 无 diff**。相对 Round 8，测试从 116 files / 1078 tests 增至 **117 files / 1080 tests**（新增 2 条），meta 仍为 7 files / 35 tests。
- 首次全量 e2e 的失败用例单跑与全量重跑都通过，且本轮该用例和 `src` 均无改动；失败快照里「天亮了」弹窗仍盖着已填入的遗言输入框，`reviews/REVIEW-CR-020.md` 已有同名猎人用例偶发超时的记录，属既有偶发，不列为本轮阻断。未做真实声卡实听。

### 2. Round 8 的 B7 剩余项逐条复核

| Round 8 剩余项 | 本轮事实（HEAD `d88dd24`） | 判定 |
|---|---|---|
| 第 1、4、7、8、10 行共 5/10 仍 `planned` | 第 7 行改为 `existing` 且新增了测试；**第 1、4、8、10 行仍 `planned`（4/10）**：`TEST-STRATEGY.md:636,639,643,645`。`tests/server/orchestrator-voice.test.ts`、`tests/e2e/voice.spec.ts` 仍不存在；`grep -nEi 'voice\|VoiceGate\|startedAtOverride' tests/server/phase-timer.test.ts` 仍 0 命中 | ❌ 未闭合（4/10） |
| 第 7 行 visibility 测试缺失 | 新增 `tests/server/voice-visibility.test.ts` 2 条用例，`pnpm exec vitest run tests/server/voice-visibility.test.ts --project unit` → **2 passed**；第 7 行已改 `existing`。三条变异探针均打红（见 §3），狼聊可见性、seer 私有可见性与 `voiceSynthesisRequest` 的 403 门闸都有锁。**但第 7 行计划文本从「预言家/女巫私有信息不进入他人语音」被改成「预言家私有信息…」，没有新增女巫可见性断言，也没有记录为什么缩小范围**；`src/shared/visibility.ts:57-58` 的 `witch` 分发仍无直接可见性测试 | ⚠️ 部分：visibility 行为有牙；计划被无声收窄 |
| 第 5 行计划漏「空格」 | `TEST-STRATEGY.md:640` 已写回「点击/Enter/空格停当前并播下一条；队列空发 played」。行为锁的 M-R7-1 已在 Round 7 验证，本轮不重查 | ✅ 本轮闭合 |
| `TEST-STRATEGY.md:139` 总览数字 | 从 `10 \| 0 \| 10` 改为 `10 \| 6 \| 4`，**仍是错的**：`:111` 明说「数字由逐节表格统计得出（测试行数）」，`:113` 列头是「验收标准 / 计划测试行 / 需人工检查」。RFC-025 有 10 条 AC、10 条测试行（6 existing + 4 planned）、0 条需人工检查，正确值应为 **`10 \| 10 \| 0`**。其他行也按此口径（如 RFC-021 有 1 条 planned，仍写 `5 \| 5 \| 0`；RFC-023 有 1 条 planned，仍写 `9 \| 9 \| 0`）。当前逐行合计为 310 / 213 / 10，与 `:140` 的合计行 310 / 204 / 16 也对不上 | ❌ 未闭合 |
| F61 / C-243：无自动化 | 本轮只有 visibility 两条，无 F61 相关测试；`grep -rn 'SpeechRecognition' tests` 仍 0 命中。`SpeechInput` 仍只出现在组件 / a11y 渲染测试中 | ❌ 未闭合 |

### 3. 新增 visibility 测试的变异验证

三个探针都先断言目标串恰好命中 1 处；注入后只跑 `tests/server/voice-visibility.test.ts --project unit`，每次从 `/tmp/review-rfc025-r9-backup/` 的文件备份恢复并核对 SHA-256：

| 探针 | 注入 | 定向测试结果 | 判定 |
|---|---|---|---|
| M-R9-1 | `src/server/voice/request.ts:53-55` 把 `if (!isVisibleTo(event, record.playerSeat, state))` 改成 `if (false && !isVisibleTo(...))`（`voiceSynthesisRequest` 不再拒绝不可见事件） | **1 failed / 1 passed**（狼聊用例在 `:22` 的 403 断言失败） | wolf-chat 的语音 403 门闸有区分力 |
| M-R9-2 | `src/shared/visibility.ts:55-56` 把 `case 'seer'` 的返回值从 `'seer'` 改成 `'witch'` | **1 failed / 1 passed**（seer 用例在 `:31` 失败） | seer 可见性有区分力 |
| M-R9-3 | `src/shared/visibility.ts:41` 把 `if (self.role !== requiredRole) return false;` 改成对 `wolves` 放开角色检查 | **1 failed / 1 passed**（狼聊用例在 `:21` / `:22` 失败） | wolves 只能给狼的判定有区分力 |

恢复后 `src/server/voice/request.ts` 的 SHA-256 为 `0ed277e315fa8854e8f98f5ec7bf5e8fed9a0734527fcd5ffa8ceb5429771a8c`、`src/shared/visibility.ts` 为 `56ac81d31b9d37cdc85edc04a1f7a23e5997e2ec0e1a17a1aee6aa0bdd0c0417`，均与探针前一致；`git status --porcelain` 为空；定向复跑 visibility 测试 **2 passed**。

### 4. 冲突、文档与结论

- 本轮未发现新冲突。**C-243、C-244、C-241 仍 Open**：RFC-025 仍不能置 `Reviewed`，RFC-027 继续受前置约束。C-245 / C-246 已 Closed，本轮未重开。
- `d88dd24` 把 RFC-025 状态改回 `Implemented` 并补了 Round 8 送审说明；本轮按 B7 未闭合改回 `Changes requested`，`RFCS.md` 版本升至 v2.189（补 Round 9 登记与变更历史）。

- **RFC Adherence**：NEEDS WORK —— B7 未闭合：AC1 / 4 / 8 / 10 仍 `planned`，F61 无自动化，TEST-STRATEGY 总览数字仍错，第 7 行计划被无声收窄掉「女巫」。AC7 的 visibility 测试本身已通过且有区分力。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）。
- **Security**：PASS（未重开，本轮无 `src` diff；新增 visibility 测试经 M-R9-1 / 2 / 3 打红验证）。
- **Performance**：PASS（未重开，本轮无 `src` diff）。
- **Maintainability**：NEEDS WORK —— 第 1 / 4 / 8 / 10 行仍缺测；`TEST-STRATEGY.md:139` 的列义仍错；第 7 行的女巫范围收窄未记理由。

**Overall Risk Level: High**

**Summary**：Round 9 门禁经全量重跑全绿（typecheck / lint / format / build；117 files / 1080 tests + meta 7 / 35；e2e 全量首次有一次既有猎人用例偶发超时、单跑和全量重跑均 18 passed；selfplay 1 局；`src` 无 diff）。新增 `voice-visibility.test.ts` 2 条通过并经 M-R9-1 / 2 / 3 打红，第 5 行的空格文本与第 7 行的 `existing` 已回填。但 B7 未闭合：第 1 / 4 / 8 / 10 仍 `planned`（4/10），F61 无自动化，`:139` 把「计划测试行 / 需人工检查」填成 existing / planned（按 `:111` 口径应为 `10 | 10 | 0`），且第 7 行计划中的「女巫」被无声删掉。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1（仍阻断）** —— `TEST-STRATEGY.md:636,639,643,645` 的第 1、4、8、10 行仍 `planned`；`orchestrator-voice.test.ts`、`e2e/voice.spec.ts` 仍缺，`phase-timer.test.ts` 无 voice / gate 计时断言；F61（C-243）无自动化。`TEST-STRATEGY.md:139` 的 `10 | 6 | 4` 仍错：按 `:111` / `:113` 的列义应为 `10 | 10 | 0`，逐行合计（310 / 213 / 10）也与 `:140` 的合计行（310 / 204 / 16）不符。第 7 行计划从「预言家/女巫」缩成「预言家」，既没有女巫可见性测试也没有变更理由。

**Improvement Suggestions（非阻塞）**：

- 按 `TEST-STRATEGY.md:111` 的「测试行数」口径把 `:139` 改成 `10 | 10 | 0`，并重新统计、同步 `:140` 的合计行；不要用 existing / planned 数去填「计划测试行 / 需人工检查」两列。
- 要么恢复第 7 行的「女巫」范围并补一条 `visibleTo: 'witch'` 的可见性断言（如 `WITCH_ACT` 结果对非女巫不可见），要么记录女巫私有事件不属于语音可合成类型、仅由可见性原语覆盖的理由，不要把计划改小当作已覆盖。
- 第 2 条 seer 用例只直接调用 `isVisibleTo`，没有走 `voiceSynthesisRequest`；名字里的「语音请求」比断言范围宽。真正锁住语音 403 门闸的是第 1 条的 `:22`（M-R9-1 打红）。可考虑同时断言 `voiceSynthesisRequest` 对不可见 seer 事件不会返回 `ok: true`，或把用例名改成「可见性原语」。
- 重新送审前补齐或按 `/manage-changes` 明确豁免剩余计划：`tests/server/orchestrator-voice.test.ts`、`tests/server/phase-timer.test.ts` 的 gate 后计时、`tests/e2e/voice.spec.ts`、第 8 行的引擎测试回填，以及 F61 的 `SpeechInput` / `SpeechRecognition` 行为测试。

## Round 10 -- 2026-12-16

**复核对象**：HEAD `74af832`（Round 9 评审提交 `6fee37c`；其后为 `a9460c5` / `4f8288a` / `722e1c3` / `74af832`）。**窄复核**：按 lead 指令逐条复核 Round 9 列出的剩余 B7 缺口，重点是新增的 orchestrator gate-count 行为测试。Round 1–8 已闭合的 B1 / B2 / B4 / B5 / B6、C-245 / C-246、Round 7 的 cancel 次数 / 心跳续期 / 剥注释源码守卫，以及 Round 9 的三条 visibility 断言均不重开。**结论：仍为 `Changes requested`**——AC1、AC8、第 7 行「女巫」已闭合；AC4、AC10、F61 与 `TEST-STRATEGY.md` 合计行仍未闭合。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `74af832`。开工时与全部探针恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  117 passed (117)
      Tests  1082 passed (1082)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  18 passed (4.1m)（exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- `git diff --name-status d88dd24..HEAD` 只有 `RFCS.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-025.md`、`tests/server/orchestrator-full.test.ts`、`tests/server/voice-visibility.test.ts`；**`src` 无 diff**。相对 Round 9，测试从 117 files / 1080 tests 增至 **117 files / 1082 tests**（+2 条），meta 仍 7 files / 35 tests。
- 恢复后定向复跑：`orchestrator-full.test.ts` 3、`voice-visibility.test.ts` 3、`voice-wait-placement.test.ts` 1 → **3 files / 7 tests 全绿**；`tests/dependency-direction.test.ts` 5 passed。未做真实声卡实听。

### 2. Round 9 的 B7 剩余项逐条复核

| Round 9 剩余项 | 本轮事实（HEAD `74af832`） | 判定 |
|---|---|---|
| AC1：orchestrator 行为测试缺失，只有可被注释绕过的 wait 源码守卫 | 新增 `tests/server/orchestrator-full.test.ts:52-90`：注入计数的 `voiceGate`，断言 `gateCalls > 0`、`inputReads > 0`、`gateCalls === inputReads`；探针打印实际跑满 **76 步、status `finished`、gateCalls 6 = inputReads 6**，顺序为 `gate1, read1, … gate6, read6`。**M-R10-1** 删除 `orchestrator.ts:1077` 的 wait → orchestrator-full **1 failed / 2 passed**（`expected 0 to be greater than 0`），源码守卫同红；**M-R10-2** 在 AI 分支加一次 wait → orchestrator-full **1 failed / 2 passed**（`expected 73 to be 6`）。第 1 行已改 `existing` | ✅ 闭合 |
| AC4：`phase-timer.test.ts` 无 voice / gate 后计时断言，`planned` | `grep -nEi 'voice\|VoiceGate\|startedAtOverride' tests/server/phase-timer.test.ts` 仍 0 命中；无新增计时测试；`TEST-STRATEGY.md:639` 仍 `planned`，无 `/manage-changes` 豁免 | ❌ 未闭合 |
| AC8：引擎行仍 `planned` | 第 8 行改为 `existing`：`tests/engine/**` 全量绿、`tests/dependency-direction.test.ts` 5 passed（engine 外部依赖白名单只有 `zod`，落实 ARCH-1「不 import 网络库 / UI / DOM」）、`tsconfig.server.json` 无 DOM、`tests/security/channel-isolation.test.ts` 禁 engine 引 server/client；`src/engine` 无 diff | ✅ 闭合（回填口径成立） |
| AC10：`tests/e2e/voice.spec.ts` 缺失 | `git diff` 无 e2e 改动，`tests/e2e/` 仍只有 `browsers.spec.ts` / `game.spec.ts` / `helpers.ts`；`TEST-STRATEGY.md:645` 仍 `planned` | ❌ 未闭合 |
| F61 / C-243：无自动化 | `grep -rn 'SpeechRecognition' tests` 仍 0 命中；`SpeechInput` 仍只出现在 `tests/client/components.test.tsx` / `a11y.test.tsx` 的渲染类断言；无新增 F61 测试，C-243 仍 Open | ❌ 未闭合 |
| `TEST-STRATEGY.md:139` 总览数字 | RFC-025 行已从 `10 \| 6 \| 4` 改为 **`10 \| 10 \| 0`**（✅）；但 `:140` 的合计行仍是 **`310 \| 204 \| 16`**，而 25 行逐行相加为 **`310 \| 217 \| 6`**，合计仍对不上 | ⚠️ 部分：RFC-025 行已修，合计行未改 |
| 第 7 行「女巫」被无声收窄 | 计划文本已恢复「预言家/女巫」；`tests/server/voice-visibility.test.ts:35-40` 新增女巫断言；**M-R10-3** 把 `visibility.ts` 的 `case 'witch'` 返回 `'seer'` → **1 failed / 2 passed** | ✅ 闭合 |

**2/10 仍 `planned`**：第 4、10 行（`TEST-STRATEGY.md:639,645`）。

### 3. 新加行为测试与女巫断言的变异验证

探针前均断言目标串恰好命中 1 处；每次从 `/tmp/review-rfc025-r10-backup/` 的备份恢复并核对 SHA-256（`orchestrator.ts` `8308d501e4db3dd3453e03d7334458b6409b7ed96f52991e2b134729c4c15262`、`visibility.ts` `56ac81d31b9d37cdc85edc04a1f7a23e5997e2ec0e1a17a1aee6aa0bdd0c0417`，均 OK），`git status --porcelain` 为空，恢复后定向复跑 3 files / 7 tests 全绿。

| 探针 | 注入 | 定向测试 | 结果 | 判定 |
|---|---|---|---|---|
| M-R10-1 | `src/server/orchestrator.ts:1077` 的 `await deps.voiceGate?.waitForPlayback();` 换成注释 | orchestrator-full + voice-wait-placement | **2 failed / 2 passed**（gate 计数 `expected 0 to be greater than 0`；源码守卫 `indexOf` 为 -1） | 删 wait 有锁 |
| M-R10-2 | 在 `orchestrator.ts` AI 分支（`} else { try {` 前）加一次 wait | orchestrator-full | **1 failed / 2 passed**（`expected 73 to be 6`） | AI 阶段多调 gate 有锁 |
| M-R10-3 | `src/shared/visibility.ts` 的 `case 'witch': return 'witch'` 改为 `return 'seer'` | voice-visibility | **1 failed / 2 passed**（女巫用例 `expected false to be true`） | 女巫可见性有锁 |

补充：新行为测试没有接住 `runGame` 的返回值，未显式断言 `result.record.status === 'finished'`；本轮探针日志确认同 seed 实际 76 步跑到 `finished`、gate/read 交替。建议补一条状态断言，避免未来提前退出但计数仍相等的假绿（非阻塞）。

### 4. 冲突、文档与结论

- 本轮未发现新冲突。**C-243、C-244、C-241 仍 Open**：RFC-025 仍不能置 `Reviewed`，RFC-027 继续受前置约束。C-245 / C-246 已 Closed，本轮未重开。
- `74af832` 只把 RFC-025 / RFCS.md 状态改回 `Implemented`，未补 Round 9/10 的 Implementation Notes；本轮按 B7 未闭合改回 `Changes requested`，`RFCS.md` 版本升至 v2.190（补 Round 10 登记与变更历史）。`TEST-STRATEGY.md` 的 AC1、AC8、AC7 与 RFC-025 总览行本轮已回填；AC4、AC10 仍 planned，合计行仍错。

- **RFC Adherence**：NEEDS WORK —— Round 9 的 AC1、AC8、第 7 行「女巫」已闭合（新行为测试与女巫断言均经变异打红），但 AC4、AC10 仍 `planned`，F61 无自动化，总览合计行未同步。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）：AC4 / AC10 仍无计划中的自动化测试。
- **Security**：PASS（未重开，本轮无 `src` diff）。
- **Performance**：PASS（未重开，本轮无 `src` diff）。
- **Maintainability**：NEEDS WORK —— 2/10 仍 `planned`，F61 / C-243 未闭环，`TEST-STRATEGY.md:140` 合计与逐行合计仍不一致。

**Overall Risk Level: High**

**Summary**：Round 10 门禁全绿（typecheck / lint / format / build；117 files / 1082 tests + meta 7 / 35；e2e 18 passed；selfplay 1 局；`src` 无 diff）。新加的 orchestrator gate-count 行为测试经 M-R10-1（删 wait → 1 failed）与 M-R10-2（AI 分支加 wait → 1 failed，73 vs 6）验证有牙，AC1 闭合；第 7 行「女巫」经 M-R10-3 打红闭合；AC8 按既有引擎 / 依赖方向测试回填为 existing；RFC-025 总览行已改为 `10 | 10 | 0`。但 AC4（gate 后计时）与 AC10（e2e）仍 `planned`，F61 无自动化，`:140` 合计行仍为 `310 | 204 | 16`（逐行相加 310 / 217 / 6）。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1（仍阻断）** —— `TEST-STRATEGY.md:639,645` 的第 4、10 行仍 `planned`：`tests/server/phase-timer.test.ts` 无 voice / gate 后计时断言，`tests/e2e/voice.spec.ts` 仍不存在；F61（C-243）仍无自动化（`SpeechRecognition` 0 命中）；`TEST-STRATEGY.md:140` 合计 `310 | 204 | 16` 与逐行合计 `310 | 217 | 6` 不符。本轮已闭合：AC1 新行为测试（M-R10-1 / 2）、AC8 回填、第 7 行女巫（M-R10-3）、RFC-025 总览行 `10 | 10 | 0`。

**Improvement Suggestions（非阻塞）**：

- 给新的 gate-count 用例接住 `runGame` 返回值并断言 `result.record.status === 'finished'`，防止提前退出但计数仍相等的假绿；也可补一条「gate 在 read 之前」的顺序断言（当前由 500 字符内的源码守卫间接覆盖）。
- 把 `TEST-STRATEGY.md:140` 合计行按逐行统计改为 `310 | 217 | 6`（RFC-025 行已经改为 `10 | 10 | 0`）。
- 补齐或按 `/manage-changes` 明确豁免剩余计划：`tests/server/phase-timer.test.ts` 的 gate 后计时、`tests/e2e/voice.spec.ts`，以及 F61 的 `SpeechInput` / `SpeechRecognition` 行为测试。

## Round 11 -- 2026-12-16

**复核对象**：HEAD `d80ea21`（Round 10 评审提交 `e99e1de`；其后为 `e9df525` / `c01a9f6` / `0df1f4a` / `711baf2` / `d80ea21`）。**窄复核**：按 lead 指令逐条复核 Round 10 的剩余 B7（AC4、AC10、F61、统计）与 F61 移出后的范围闭环；已闭合项不重开。**结论：仍为 `Changes requested`**——统计已闭合，F61 范围拆分成立且 C-243 可关闭；AC4 仍无测试，AC10 虽新增 e2e 且全绿，但该 e2e 对输入门闸和点击推进两件事都没有区分力。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `d80ea21`。开工时与全部探针恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
（client + server 均 built，exit 0）

$ pnpm test
 Test Files  117 passed (117)
      Tests  1082 passed (1082)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
Running 19 tests using 1 worker
  19 passed (4.7m)（exit 0）

$ pnpm exec playwright test tests/e2e/voice.spec.ts --project=chromium --repeat-each=3 --reporter=list
  3 passed (2.0m)（3 次分别 38.6s / 39.0s / 38.6s）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- 相对 `e99e1de`，本轮改了 `tests/server/orchestrator-full.test.ts`（补 `finished` 与 gate-before-read 顺序断言）、新增 `tests/e2e/voice.spec.ts`，并改了 RFC/索引/测试计划；`src` 无 diff。vitest 仍为 **117 files / 1082 tests + meta 7 / 35**（新 e2e 不进 vitest）；e2e 从 18 增至 **19 passed**。
- 探针只改了三处源文件，已逐字节恢复；备份与源文件 SHA-256 一致（`App.tsx` `ef672f515500279056ab3d43adb1929969aa742cb2faf53e2f778bf8ccaa1823`、`VoiceStage.tsx` `10ba019841ccef7e43be8661644080ec0418499a4a5b27d4d498c71395d5e285`、`timer.ts` `8ae01e9a5642a64ce11b7eec501cb1a39859808cc1c1fdfac3d1ae01e5a5d051`）。恢复后 `pnpm build`、6 个语音相关测试文件（44 tests）与 selfplay 均绿。

### 2. Round 10 的剩余 B7 逐条复核

| Round 10 剩余项 | 本轮事实（HEAD `d80ea21`） | 判定 |
|---|---|---|
| AC4：`phase-timer.test.ts` 无 gate 后计时断言，`planned` | `TEST-STRATEGY.md:639` 仍是 `planned`，`tests/server/phase-timer.test.ts` 未被本轮改动，`grep -Ein 'voice\|VoiceGate\|startedAtOverride' tests/server/phase-timer.test.ts` 为 **0** 命中。**M-R11-3** 把 `src/server/project/timer.ts:83` 的 `startedAtOverride` 赋值改成自赋值（即忽略门闸起点）后，`phase-timer` / `turn-gate` / `orchestrator-full` / `speech` / `sheriff-integration` **5 files / 59 tests 全绿**：没有任何测试会因「把播报时间算回玩家 120 秒」打红 | ❌ 未闭合 |
| AC10：`tests/e2e/voice.spec.ts` 缺失 | 文件已存在（`:9-26`），`TEST-STRATEGY.md:645` 已改 `existing`；全量 e2e **19 passed**，单独重复 3 次全绿。但两条探针都仍绿（见 §3）：**M-R11-1** 去掉 `App.tsx:739` 的 `voiceActive` 输入门闸 → 仍 1 passed；**M-R11-2** 去掉 `VoiceStage.tsx:312` 的点击 `advance()` → 仍 1 passed。第 15 行的「输入区不存在」断言没有走到玩家已轮到的分支；默认 `autoAdvance` 会自己清队列，所以点击不是测试通过的必要条件。测试计划行还被从原来的「真人回合前播放门闸与 Galgame 推进的完整流程」收窄为这两条也并未被锁住的声明 | ❌ 未闭合（文件存在但无回归锁） |
| F61 / C-243：无自动化；范围未收口 | 范围拆分成立：`RFCs/RFC-025-voice-playback-sync.md:3` 只保留 F60，RFC-025 正文不再覆盖 F61；`RFCS.md:65` 状态行的功能只列 F60；`TEST-STRATEGY.md:649` 注明本节只覆盖 F60；新增 `RFCs/RFC-028-player-voice-input.md:3-5` 为 `Features: F61` / `Depends on: RFC-025` / `Status: Planned`；`RFCS.md:1357` 的 C-243 记用户选择并标 Closed。**C-243 可按本次范围裁决关闭**，不再要求在 RFC-025 补 F61 测试 | ✅ 范围闭合（有非阻塞文档欠账，见 §4） |
| `TEST-STRATEGY.md:140` 合计行 | 合计行已改为 **`310 \| 217 \| 6`**；按总览 25 行逐行相加同为 310 / 217 / 6，RFC-025 行 `10 \| 10 \| 0` 与 10 条测试行一致；覆盖率声明未受影响 | ✅ 闭合 |

**本轮闭合**：统计行、F61 范围拆分 / C-243。**仍阻断**：AC4、AC10。

### 3. AC10 e2e 与 AC4 的变异验证

探针前均断言目标串唯一；每次从 `/tmp/review-rfc025-r11-backup/` 恢复并核对 SHA-256。Playwright 的 `webServer` 每次重建前端，所以下列 e2e 结果来自变异后的源码。

| 探针 | 注入 | 定向测试 | 结果 | 判定 |
|---|---|---|---|---|
| M-R11-1 | `src/client/App.tsx:739`：`voiceActive ? (` → `false ? (`（`myTurn` 时不再用 `voiceActive` 隐藏 `SpeechInput`） | `pnpm exec playwright test tests/e2e/voice.spec.ts --project=chromium --reporter=list` | **1 passed（26.0s）**，第 15 行的 `toHaveCount(0)` 没有打红 | 输入门闸无锁 |
| M-R11-2 | `src/client/components/VoiceStage.tsx:312`：顶层 `onClick` 里的 `advance();` → `void 0;`（只保留按钮 / 键盘路径） | 同上 | **1 passed（42.3s）**，默认 `autoAdvance` 把队列播完后自己清掉，测试未依赖点击 | 点击推进无锁 |
| M-R11-3 | `src/server/project/timer.ts:83`：`startedAtOverride` 赋成 `startedAt` 自身（丢弃门闸起点） | `pnpm exec vitest run --project unit tests/server/phase-timer.test.ts tests/server/turn-gate.test.ts tests/server/orchestrator-full.test.ts tests/server/speech.test.ts tests/server/sheriff-integration.test.ts` | **5 files / 59 tests passed** | AC4 计时无锁 |

M-R11-1 的变异保留了 `voiceActive` 状态与所有服务端门闸，只去掉 UI 按 `voiceActive` 隐藏输入的分支；它仍绿说明第 15 行的断言是在本来就没有 `myTurn` 输入的画面上通过的。M-R11-2 只屏蔽了舞台主体的点击处理，测试仍绿说明它并没有证明「点击推进队列」。

### 4. 范围与文档

- **F61 / C-243**：`RFCs/RFC-025-voice-playback-sync.md:3` 的 Features 只保留 F60；`RFCs/RFC-028-player-voice-input.md:3-5` 承接 F61 并声明 `Depends on: RFC-025`；`TEST-STRATEGY.md:649` 将 F61 排除在 RFC-025 小节外。C-243 的关闭依据（用户 2026-12-16 选择）在 RFC-025 Implementation Notes 与 RFCS C-243 两处可查，范围结论成立。F61 不再属于 RFC-025，不能再以 F61 无测试阻塞 RFC-025。
- **C-243 的痕迹只是最小记录**：没有新增 `changes/CHANGE-REQUEST-023.md`；原冲突写的另一条路是「由 `/manage-changes` 明确移出」。本轮确认这是用户已选的实现范围拆分（F61 的 PRD/FEATURES 要求未改），不因此重开 C-243；若项目要求所有 RFC 拆分都留 change request 编号，建议补一条指引性记录。
- **RFC-028 还只是 Planned 骨架**：缺标准头 `**Rules**` / `**Complexity**`、编号 AC、技术设计与测试计划；`RFCS.md` §3 依赖表仍把 RFC-025 的直接后继写成 `—`，没有 RFC-028 行（而 RFC-028 写着依赖 RFC-025）。这些不改变 RFC-025 的范围结论，但应在 `/implement-rfc 028` 前补齐；RFC-028 也继续受 RFC-025 尚未 `Reviewed` 的前置约束。
- 本轮未发现需要新登记到 `Open conflicts` 的冲突。C-244 保持原状（非本轮阻塞项）；C-241 仍 Open：RFC-025 不能置 `Reviewed`，RFC-027 继续受前置约束。

- **RFC Adherence**：NEEDS WORK —— AC4 仍无计划测试；AC10 的 e2e 存在且稳定，但输入门闸 / 点击推进均未能被变异打红；F61 范围拆分与统计已闭合。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）：AC4 与 AC10 的自动化测试不能在该行为退化时失败。
- **Security**：PASS（本轮 `src` 无 diff，未重开）。
- **Performance**：PASS（本轮 `src` 无 diff，未重开）。
- **Maintainability**：NEEDS WORK —— 新 e2e 只覆盖冒烟路径；RFC-028 / 依赖表仍未收口（非本轮阻塞）。

**Overall Risk Level: High**

**Summary**：Round 11 门禁全绿（typecheck / lint / format / build；117 files / 1082 tests + meta 7 / 35；e2e **19 passed**；selfplay 1 局）。`TEST-STRATEGY.md:140` 合计已改为 `310 | 217 | 6` 且与逐行相加一致；F61 已从 RFC-025 移出、另立 RFC-028，C-243 可按用户选择关闭。但 AC4 仍为 `planned`，且 M-R11-3（忽略门闸计时起点）仍 59 passed；新 e2e 虽绿，M-R11-1（去掉输入门闸）与 M-R11-2（关掉点击推进）仍各 1 passed，AC10 没有形成回归锁。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1（仍阻断）** —— `TEST-STRATEGY.md:639` 的 AC4 仍 `planned`：`tests/server/phase-timer.test.ts` 无 voice / gate 计时断言，M-R11-3 打不红；`TEST-STRATEGY.md:645` 的 AC10 虽把 `tests/e2e/voice.spec.ts` 标为 `existing`，但 M-R11-1 / M-R11-2 都打不红，输入门闸与点击推进没有回归锁。本轮已闭合：统计 `310 | 217 | 6`、F61 移出 / C-243。

**Improvement Suggestions（非阻塞）**：

- AC4：在 `tests/server/phase-timer.test.ts` 加 `startedAtOverride` 用例，最好经由 turn gate 的 `startedAtFor` / `/state` 计时走一遍；断言放行后剩余秒数回满，并确认 M-R11-3 会红（`TEST-STRATEGY.md:639` 才能改 `existing`）。
- AC10：让 e2e 在 `myTurn` 为真的同时仍处于语音队列（或把 `autoAdvance` 关掉）再断言输入区隐藏；点击推进则要排除自动推进，断言当前条/条数确实因点击前进。或者补一条 `App` 组件测试覆盖 `myTurn && voiceActive` 的渲染分支。
- RFC-028 补齐 `Rules` / `Complexity` 与正式 AC / 设计 / 测试计划，并在 `RFCS.md` §3 的依赖表补 RFC-028 → RFC-025（RFC-025 直接后继改为 RFC-028）；如需可追溯的变更记录，补 `changes/` 文件。

## Round 12 -- 2026-12-16

**复核对象**：HEAD `726fea5`（Round 11 评审提交 `ccc46bc`；其后为 `9136998` / `f4b0378` / `726fea5`）。**窄复核**：按 lead 指令只逐条复核 Round 11 剩余的 B7 两项——AC4 的计时锁与 AC10 的 e2e 回归锁（含 App 输入门闸变异）；已闭合项不重开。**结论：仍为 `Changes requested`**——AC4 的 `startedAtOverride` 单元锁与 AC10 的点击推进锁都已在变异下打红；但去掉 `App.tsx:739` 的 `voiceActive` 输入门闸仍 1 passed，AC10 的「队列显示期间不露输入区」仍无回归锁。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `726fea5`。开工时与全部探针恢复后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
✓ built in 29ms（client + server，exit 0）

$ pnpm test
 Test Files  117 passed (117)
      Tests  1083 passed (1083)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）

$ pnpm test:e2e
  19 passed (4.3m)（exit 0；voice.spec.ts 16.4s）

$ pnpm exec playwright test tests/e2e/voice.spec.ts --project=chromium --reporter=list --repeat-each=2
  2 passed (36.0s)（16.4s / 16.2s）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- `git diff --name-status ccc46bc..HEAD`：`RFCS.md`、`RFCs/RFC-025-voice-playback-sync.md`、`TEST-STRATEGY.md`、`tests/e2e/voice.spec.ts`、`tests/server/phase-timer.test.ts`——**`src` 无 diff**。vitest 从 Round 11 的 117 files / 1082 tests 增至 **117 files / 1083 tests**（+1，新 `startedAtOverride` 用例）；meta 7 / 35；e2e 19 passed。
- 探针改动均在 `/tmp/review-rfc025-r12-backup/` 留有备份，恢复后四个源文件 SHA-256 与探针前一致；详见 §3。

### 2. Round 11 的剩余 B7 逐条复核

| Round 11 剩余项 | 本轮事实（HEAD `726fea5`） | 判定 |
|---|---|---|
| AC4：`phase-timer.test.ts` 无 gate 后计时断言，M-R11-3 打不红 | 新增 `tests/server/phase-timer.test.ts:77-86`「RFC-025 · 语音门闸后的真人回合计时」：先断言事件起点下 `remainingSeconds === 60`，再传 `startedAtOverride = NOW - 1_000` 断言回满到 `119`；`TEST-STRATEGY.md:639` 改 `existing`。**M-R12-1**（重放 M-R11-3，把 `timer.ts:83` 的 override 改成自赋值）→ phase-timer `1 failed / 26 passed`（`:85` `expected 60 to be 119`） | ✅ 闭合（Round 11 要求的 `startedAtOverride` 单元锁已有效；另见非阻塞接线观察） |
| AC10：点击推进无锁（M-R11-2 仍绿） | 新 e2e（`tests/e2e/voice.spec.ts:10-60`）注入假 `speechSynthesis`：`speaking` 恒 true（`__enableAuto` 后才变），`speak()` 计数。`:70-73` 先等 800ms 断言 `__voiceCount === 1`，`:74-79` 点舞台后等 `__voiceCount >= 2`（3s），之后才 `__finishVoice()` 清队列。**M-R12-3**（删除 `VoiceStage.tsx:312` 顶层 onClick 的 `advance()`）→ **1 failed**（`:75` waitForFunction 3000ms TimeoutError，计数从未到 2） | ✅ 闭合（点击推进已被强制） |
| AC10：「语音舞台可见时输入区隐藏」无锁（M-R11-1 仍绿） | `tests/e2e/voice.spec.ts:67` 的 `toHaveCount(0)` 仍在 `waitForMyTurn(page, 45_000)`（`:89`）之前，且队列在 `:82-87` 已清空。**M-R12-2**（`App.tsx:739` `voiceActive ? (` → `false ? (`，保留其它逻辑）→ **1 passed（16.4s）**，该断言仍空转。`TEST-STRATEGY.md:645` 还把原计划的「语音舞台可见时输入区隐藏」删掉，只保留点击推进 / 回输入，未记录理由 | ❌ 未闭合（B7 仍阻断） |

**本轮闭合**：AC4 单元锁、AC10 点击推进锁。**仍阻断**：AC10 输入门闸。

### 3. 变异探针

探针前均断言目标串恰好命中 1 处；每次从 `/tmp/review-rfc025-r12-backup/` 的文件备份恢复并核对 SHA-256；e2e 的 `webServer` 每次重建，所以下列结果来自变异后的 bundle。

| 探针 | 注入 | 定向测试 | 结果 | 判定 |
|---|---|---|---|---|
| M-R12-1 | `src/server/project/timer.ts:83`：`if (startedAtOverride !== undefined) startedAt = startedAtOverride;` → `startedAt = startedAt;`（忽略门闸起点） | `pnpm exec vitest run --project unit tests/server/phase-timer.test.ts` | **1 failed / 26 passed**（`phase-timer.test.ts:85` expected 60 to be 119） | AC4 单元锁有牙 |
| M-R12-2 | `src/client/App.tsx:739`：`voiceActive ? (` → `false ? (`（移除 `myTurn && voiceActive` 时隐藏 SpeechInput 的分支） | `pnpm exec playwright test tests/e2e/voice.spec.ts --project=chromium --reporter=list` | **1 passed（16.4s）** | 输入门闸无锁 |
| M-R12-3 | `src/client/components/VoiceStage.tsx:312`：顶层 `onClick` 里的 `advance();` → `void 0;`（保留按钮 / 键盘路径） | 同上 | **1 failed（6.8s）**：`voice.spec.ts:75` waitForFunction 3s 超时，`__voiceCount` 未到 2 | 点击推进有锁 |
| M-R12-4（补充，非 Round 11 要求） | `src/server/routes/games.ts:199`：`/state` 传给 `phaseTimer` 的 `startedAt ?? Date.now()` → `undefined`（丢弃 turn gate 起点） | `pnpm exec vitest run --project unit` | **97 files / 884 tests passed** | gate→`/state`→`phaseTimer` 接线仍无测试锁（非阻塞，见建议） |

恢复后四个源文件 SHA-256：`App.tsx` `ef672f515500279056ab3d43adb1929969aa742cb2faf53e2f778bf8ccaa1823`、`VoiceStage.tsx` `10ba019841ccef7e43be8661644080ec0418499a4a5b27d4d498c71395d5e285`、`timer.ts` `8ae01e9a5642a64ce11b7eec501cb1a39859808cc1c1fdfac3d1ae01e5a5d051`、`games.ts` `dbe25cf02cb7d4111ac82a90754fcd775849bf1cbe10a0044a543d2b1cd0dd4d`（均与探针前一致）；`git status --porcelain` 为空；定向复跑 `phase-timer` 27 passed、voice e2e 2 passed，重建/全量门禁见 §1。

### 4. 冲突、文档与结论

- 本轮未发现新冲突。**C-244、C-241 仍 Open**；C-241 使 RFC-027 继续受前置约束。C-243 保持 Closed（本轮未重查）。
- `726fea5` 把 RFC-025 / RFCS.md 状态改回 `Implemented` 送审；本轮按 B7 未闭合改回 `Changes requested`，`RFCS.md` 版本升至 v2.192（新增 §8.77 与本轮变更历史）。
- `TEST-STRATEGY.md:645` 的 AC10 计划文本被删去「语音舞台可见时输入区隐藏」，但没有对应的裁决记录；计划变窄不能替代行为回归锁，反而应把被删的覆盖声明补回或说明为何不可测。

- **RFC Adherence**：NEEDS WORK —— AC4 与 AC10 点击推进已锁；AC10「语音队列显示时输入区隐藏」仍是无牙断言。
- **RULES Compliance**：NEEDS WORK —— TEST-1（B7）：AC10 输入门闸的自动化测试不能在该行为退化时失败。
- **Security**：PASS（本轮 `src` 无 diff，未重开）。
- **Performance**：PASS（本轮 `src` 无 diff，未重开）。
- **Maintainability**：NEEDS WORK —— `toHaveCount(0)` 在前置条件成立前空转；计划文字无声收窄；AC4 接线路由无锁。

**Overall Risk Level: High**

**Summary**：Round 12 门禁全绿（typecheck / lint / format / build；117 files / 1083 tests + meta 7 / 35；e2e **19 passed**；voice e2e 重复 2 次全绿；selfplay 1 局；`src` 相对 Round 11 无 diff）。AC4 的新 `startedAtOverride` 用例经 M-R12-1 打红（1 failed），Round 11 的计时锁闭合；AC10 的新假 speechSynthesis e2e 经 M-R12-3 打红（1 failed），点击推进锁闭合。但 M-R12-2（去掉 `App.tsx:739` 的 voiceActive 输入门闸）仍 **1 passed**：`toHaveCount(0)` 在 `waitForMyTurn` 之前、语音队列已清空之后执行，没有走到 `myTurn && voiceActive` 的分支；AC10 的输入门闸仍无回归锁。**不能置 `Reviewed`；RFC-025 / RFCS.md 状态回到 `Changes requested`，C-241 继续 Open。**

**Blocking Issues**：

1. **B7 / TEST-1（仍阻断）** —— AC10 的「语音舞台显示 / 队列未清空时隐藏真人输入区」仍没有被任何测试锁住：M-R12-2 移除 `App.tsx:739` 的 `voiceActive` 门闸后 `tests/e2e/voice.spec.ts` 仍 1 passed，`tests/e2e/voice.spec.ts:67` 的 `toHaveCount(0)` 在 `waitForMyTurn`（`:89`）之前空转；`TEST-STRATEGY.md:645` 还把这一覆盖从计划中删掉。本轮已闭合：AC4 的 `startedAtOverride` 锁（M-R12-1 → 1 failed）、AC10 的点击推进锁（M-R12-3 → 1 failed）。

**Improvement Suggestions（非阻塞）**：

- AC10：让 e2e 在 `myTurn` 为真且队列仍非空（不要把队列在 `waitForMyTurn` 之前清空，或先走到玩家回合再注入语音）时断言「你的发言」输入区不存在 / 为「语音播报结束后…」提示；或补一条 `App` 组件测试覆盖 `myTurn && voiceActive` 的渲染分支，并确认 M-R12-2 会红。把 `TEST-STRATEGY.md:645` 的「输入区隐藏」声明补回。
- AC4：M-R12-4 显示把 `/state` 的 `startedAt` override 丢掉时 97 files / 884 unit tests 全绿；建议补一条经 `TurnGate.startedAtFor` → `/state`（或 `/turn` ready 后读 `GET /api/games/:id`）的集成断言，锁住「放行后剩余秒数回满」的接线。
- 顺带：`startedAtOverride` 用例只构造了 `phaseChanged(... NOW-60s)` 的合成事件，不经过 `played` / `TurnGate`；建议在补集成用例时把这条也带上。

## Round 13 -- 2026-12-16

**复核对象**：HEAD `6db28c0`（Round 12 评审提交 `cce20d8`；其后仅 `6db28c0`；`git diff --name-status cce20d8..HEAD` 为 `RFCS.md`、`RFCs/RFC-025-voice-playback-sync.md`、`TEST-STRATEGY.md`、`tests/e2e/voice.spec.ts`，`src` 无 diff）。**窄复核**：按 lead 指令只复核 Round 12 唯一剩余项 AC10 的输入门闸回归锁，已闭合项不重开。**结论：`Reviewed`**——去掉 `App.tsx:739` 的 `voiceActive` 门闸后 e2e 连续失败；AC10 输入门闸锁闭合，B7 关闭。

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；HEAD `6db28c0`。开工时、探针后 `git status --porcelain` 均为空；本轮未做 `git commit`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（无诊断，exit 0）

$ pnpm format:check
All matched files use Prettier code style!（exit 0）

$ pnpm build
✓ built in 82ms（client）+ 28ms（server），exit 0

$ pnpm test
 Test Files  117 passed (117)
      Tests  1083 passed (1083)
（unit + client 全绿；该次随后 meta 的 commands.test.ts 出现 1 failed）

$ pnpm exec vitest run --project meta
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0；重跑全绿）

$ pnpm test:e2e
  19 passed (4.3m)（exit 0；voice.spec.ts 16.0s）

$ pnpm exec playwright test tests/e2e/voice.spec.ts --project=chromium --reporter=list --repeat-each=3
  3 passed (53.0s)（16.3s / 16.5s / 16.4s）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
```

- 首次 `pnpm test` 的 unit + client 为 **117 files / 1083 tests passed**；紧接着的 meta 在 `commands.test.ts` → 嵌套 unit 的 `tests/server/turn-gate.test.ts:78` 出现一次既有 1ms 时序抖动（`Date.now() - startedAtFor` = 1，断言 `<= 0`）。单跑 `commands.test.ts` 5 passed，随后 `--project meta` 全量 **7 files / 35 tests passed**。本轮 diff 无 `src` 改动，归为既有测试时序抖动，非本轮阻塞；建议后续用注入时钟消除该断言对 1ms 调度的依赖。
- 探针后重建并复跑 baseline voice e2e **1 passed（12.5s）**；`git status --porcelain` 为空；`src/client/App.tsx` SHA-256 `ef672f515500279056ab3d43adb1929969aa742cb2faf53e2f778bf8ccaa1823` 与探针前一致。
- 本轮 diff 仅 `tests/e2e/voice.spec.ts` 的新 watcher 与三份文档；`src` 相对 Round 12 无 diff。

### 2. Round 12 唯一剩余项 AC10

| Round 12 剩余项 | 本轮事实（HEAD `6db28c0`） | 判定 |
|---|---|---|
| AC10：输入门闸无锁（M-R12-2 仍绿） | `tests/e2e/voice.spec.ts:89-105` 在 `waitForMyTurn` 前启动 `gateWatcher`，直到其返回才停止；每 100ms 检查 `stage.count() > 0 && getByLabel('你的发言').count() > 0`，二者同现即 `gateLeak = true` 并断言为 false。**M-R13-1** 把 `App.tsx:739` 的 `voiceActive ? (` 改为 `false ? (` 后：首跑 **1 failed**，再 `--repeat-each=2` **2 failed**（均 `voice.spec.ts:105` `Expected: false / Received: true`）；探针前 baseline **19 passed**，voice 重复 3 次 + 恢复后 1 次全绿（含全量 e2e 内的 1 次共 5 次基线通过） | ✅ 闭合 |
| `TEST-STRATEGY.md:645` 的 AC10 覆盖声明被删 | 已恢复为「假 speechSynthesis 强制点击；waitForMyTurn 期间轮询 voice stage 与输入区互斥，门闸泄漏即 fail」，与本轮 e2e 实现一致；第 10 行仍为 `existing` | ✅ 闭合 |

### 3. 变异探针与恢复

| 探针 | 注入 | 定向测试 | 结果 | 判定 |
|---|---|---|---|---|
| M-R13-1 | `src/client/App.tsx:739`：`voiceActive ? (` → `false ? (`（保留其它逻辑） | `pnpm exec playwright test tests/e2e/voice.spec.ts --project=chromium --reporter=list`（首跑；再 `--repeat-each=2`） | **1 failed**（16.6s，`voice.spec.ts:105`）；重复 **2 failed**（15.5s / 15.0s，同一断言 `gateLeak` 为 true） | 去掉输入门闸会让 e2e 失败，回归锁有牙 |

探针前把 `src/client/App.tsx` 备份到 `/tmp/review-rfc025-r13-backup/App.tsx`；两次探针后均从备份恢复并核对 SHA-256（探针前与恢复后均为 `ef672f515500279056ab3d43adb1929969aa742cb2faf53e2f778bf8ccaa1823`），`git diff --exit-code -- src/client/App.tsx` 为空、`git status --porcelain` 为空。无其它源码改动；未做 `git commit`。

### 4. 文档、冲突与结论

- 本轮按 lead 指令未重查已闭合项（AC1–AC9 既有闭合证据与 AC10 的点击推进锁均保持上一轮结论）。`B7 / TEST-1` 的最后一个缺口已闭合，无剩余阻塞项。
- `RFCs/RFC-025-voice-playback-sync.md` 与 `RFCS.md` 状态置 **`Reviewed`**；`RFCS.md` 版本升至 v2.193，并登记 Round 13 与变更历史。
- **C-241 标 Closed**：其条件是 RFC-025 进入 `Reviewed`，本轮已满足；RFC-027 的其它评审项与本轮无关，是否 `Reviewed` 仍按 RFC-027 自己的评审结论。**C-244** 的 RFC 措辞澄清仍 Open（原先即非阻塞），本轮未重开。
- `FEATURES.md` 没有 Status 列，F60 的逐条状态无需改动。

- **RFC Adherence**：PASS —— AC10 输入门闸由变异确认的 e2e 锁住；其余已闭合 AC 不再重开。
- **RULES Compliance**：PASS —— TEST-1：AC10 的自动化测试在去掉门闸时失败；计划第 10 行与实现一致。
- **Security**：PASS（本轮仅测试/文档 diff，`src` 无改，未重开）。
- **Performance**：PASS（同上）。
- **Maintainability**：PASS —— watcher 覆盖 `waitForMyTurn` 全程并在 `finally` 停止；计划声明已恢复。首跑 meta 的 1ms 时序抖动单列为非阻塞观察。

**Overall Risk Level: Low**

**Summary**：Round 13 只改 `tests/e2e/voice.spec.ts` 的输入门闸互斥轮询与三份文档。门禁：typecheck / lint / format / build 通过，unit + client **117 files / 1083 tests passed**，meta 全量重跑 **7 files / 35 tests passed**（首跑有一次既有 1ms 时序抖动），全量 e2e **19 passed**，voice e2e 重复 **3 passed**，selfplay 1 局。M-R13-1（`App.tsx:739` `voiceActive` 门闸 → `false`）使 voice e2e **1 failed + 重复 2 failed**（`:105` `gateLeak` 为 true），而探针前/恢复后均绿——AC10 输入门闸回归锁闭合，B7 关闭。**RFC-025 / RFCS.md 状态改为 `Reviewed`，C-241 标 Closed；C-244 非阻塞仍 Open。**

**Blocking Issues**：无。

**Improvement Suggestions（非阻塞）**：

- `tests/server/turn-gate.test.ts:78` 的 `Date.now()` 差值断言在 meta 嵌套跑时出现过一次 1ms 抖动；建议注入时钟或放宽为按逻辑冻结时间验证，避免偶尔红。
- 新的 e2e watcher 以 100ms 采样 `stage` 与输入区同现；本轮基线 5 次绿、门闸变异 3 次红，已足够作锁。若以后要更确定，可在同一次 DOM 查询快照里读取两者，或在 React 渲染分支补一条组件级断言。
