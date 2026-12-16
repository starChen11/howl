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
