# REVIEW-CR-020 · CR-020 体验修复独立评审

- **评审日期**：2026-12-15
- **评审对象**：`64888a4`（父提交 `9076e2d`）相对父提交的全部改动；以 `changes/CHANGE-REQUEST-020.md` 和它引用的 FR-46/47/48、RUL-22/23、F62/63/64 为准
- **评审方式**：全新上下文，只读仓库并实跑；没有采用实现者自述作为证据
- **最终结论**：**Changes requested**
- **工作范围**：只写本评审文件；未修改 `src/`、测试、需求文档、`RFCS.md`

## 1. 结论摘要

主路径的大部分修复是真实存在且被通过的：`playerAction` 的 `stale` 返回值已与“没有动作”区分；普通单席位 AI 决策和批量投票预取有 `withDeadline`；`timeoutActionFor` 为旧相位补了合法默认动作；狼队 `vote` 连续被拒后不再悄悄换成脚本目标；首页模式卡、顶栏模式、投票回执、首日竞选标签、滚动跟随和死因中文均已落地。

但本轮**不能通过**，原因是 Must 级承诺仍有可直接复现的缺口：

1. **硬截止没有覆盖所有 AI 调用路径。** `NIGHT_WOLF_CHAT` 的四处 `decide` 和引擎 `REJECTED` 后的重试 `decide` 都不在 `withDeadline` 内，模型调用挂起时整局仍然永久冻结。
2. **可操作门闸漏掉 `NIGHT_WOLF_CHAT`。** 这一相位有有限时限、有真人输入入口，但既不经过 `TurnGate`，`GET /api/games/:id` 还显式跳过它；实跑看到未发过 `/turn ready` 服务端倒计时已在扣。
3. **门闸只在回合开始时放行一次，不能在计时开始后被阻塞弹窗/语音暂停。** 全量 e2e 本次实跑因“天亮了”弹窗盖住正在倒计时的遗言输入而失败（`最后 3 秒`）；单跑重测又通过，说明这条路径存在竞态。
4. **“重新结算”不是恢复入口。** 对已经卡在 `await decide` 的 `GameLoop`，`POST /play` 因 `running.has(gameId)` 直接返回 `started:false`，前端还丢弃该返回；按钮无恢复作用。
5. **AI 模式的主动确认未覆盖所有开局入口。** “再来一局”和 `?seed=` 自动开局都不传 `aiMode`，服务端按默认值选了真实模型也能 201 开局。
6. **全量 `pnpm test:e2e` 本次未通过**（15 passed / 1 failed），而 `TEST-STRATEGY.md` 写的是“本轮已跑 Chromium e2e”。

## 2. 实跑门禁与真实输出

环境：`node v22.22.2`，`pnpm 10.33.0`，工作目录 `/Users/chenxin/Desktop/project/dsh-project/howl`，HEAD `64888a4`，开始时 `git status --porcelain` 为空。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0；只有 Node 的 UNDICI-EHPA 实验 API 提示）

$ pnpm lint
> eslint .
（无诊断，exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
（exit 0）

$ pnpm test        # 首次
 Test Files  109 passed (109)
      Tests  1034 passed (1034)

 Test Files  7 passed (7)
      Tests  35 passed (35)       # meta 项目
（exit 0）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 154 modules transformed.
✓ built in 98ms
vite v8.3.8 building ssr environment for production...
✓ 77 modules transformed.
（exit 0）

$ pnpm test:e2e
Running 16 tests using 1 worker
  ✓  ... chromium 共 13 条通过
  ✘  14 [chromium] › tests/e2e/game.spec.ts:421:3 › 猎人出局（回归：曾经卡死） › … (1.0m)
  ✓  ... firefox 2 条通过
  1 failed
  [chromium] › … › Test timeout of 60000ms exceeded.
  Error: locator.click: Test timeout of 60000ms exceeded.
  - waiting for getByRole('button', { name: '发表遗言', exact: true })
    - locator resolved to <button type="submit" …>发表遗言</button>
    - <div role="presentation" class="result-modal__backdrop">…</div> intercepts pointer events
  15 passed (4.2m)
  ELIFECYCLE  Command failed with exit code 1.

$ pnpm exec playwright test tests/e2e/game.spec.ts -g '猎人出局' --project=chromium
  ✓  1 [chromium] › tests/e2e/game.spec.ts:421:3 › 猎人出局（回归：曾经卡死） › … (31.4s)
  1 passed (34.1s)
（单跑通过；因此这是竞态，不是稳定通过）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=2 --seed=1
跑完 2 局：成 2 / 败 0；狼人胜率 50.0%；平均 120.5 条事件、0.1 秒
（exit 0）

$ git diff --check 64888a4^ 64888a4
（无输出，exit 0）
```

补充检查：

- `git diff 64888a4^ 64888a4 -- src/engine` 为空，引擎未改。
- 构建后的 `dist/client` 中检索 `DEEPSEEK_API_KEY`、`LLM_API_KEY`、`OPENAI_API_KEY`、`HOWL_FAKE_AI`、`loadLlmConfig` 均无命中；`GET /api/ai-modes` 的测试还使用 `toEqual` 精确断言响应无额外字段。
- `test:perf` 未跑（本 CR 没有性能验收项）；WebKit 未跑（默认门禁就是 chromium + firefox）；真实模型一局未跑（没有使用真实 key，模型调用全部是注入的 `decide`/`decideFn`）。

失败页快照的关键行：

```text
- timer [ref=e25]: 最后 3 秒
...
- alertdialog "天亮了" [ref=e75]:
  - button "知道了"
...
- textbox "遗言" [active]: 我先走一步，3 号像狼。
```

这说明“天亮了”弹窗盖住输入时，玩家这一轮的倒计时已经走到最后 3 秒；这不是“弹窗关闭后才开始计时”。

## 3. 逐条验收

### 3.1 CR-020 §2.1 到点必须结算（FR-48 / RUL-22）— **不通过（部分实现）**

已实现且有正反验证的部分：

- 单席位主路径 `runGame` 的 AI `decide` 有 `withDeadline`（`src/server/orchestrator.ts:753-770`）；批量投票 `prefetchVotes` 也并发有截止（`520-542`）。
- 到点后用 `timeoutActionFor` 的默认动作（`423-464`、`794-801`），`NIGHT_WOLVES` 到点弃权、`DAY_VOTE` 到点弃权、重投投并列者等；`DEGRADED` 会由编排层补写（`946-957`）并进入 `buildTruth` 的新 `degraded` 字段（`src/server/view/truth.ts:183-203,295-298`）。
- 定向测试 `tests/server/playtest-regressions.test.ts` 的“永不返回”用例通过；变异 P2/P3 会红。

未闭环：

- **`NIGHT_WOLF_CHAT` 的 AI 调用没有截止**：`src/server/orchestrator.ts:1396-1405`、`1446-1457`、`1475-1484`、`1553-1564` 四处的 `await deps.decide(...)` 都没有 `withDeadline`。`NIGHT_WOLF_CHAT` 是有限时相位（`src/server/config/phase-timers.ts:98-99` 返回 `wolfChatMs`）。
- **引擎拒绝后的重试没有截止**：`src/server/orchestrator.ts:885-890` 的 `const retry = await decide(...)` 无任何超时，绕过了所有新加的门。即使第一次动作被拒，下一次调用挂起仍会永久卡住。
- 上述两条也没有 `DEGRADED` 事件：`driveWolfChat` 不看 `decision.degraded`，重试失败会停在 `await`。
- `withDeadline` 只是不再使用迟到的返回值，**没有 abort 底层请求**；`onSpeechDelta`（`src/server/orchestrator.ts:760-766`）在超时后仍可被迟到的流调用。返回到事件流的值被 Promise 的 first-resolve 挡住了，但成本与流式副作用仍在；这一点没有测试。
- “时间到，正在计票/结算…”和 3 秒后“重新结算”的 DOM 已存在（`src/client/App.tsx:206-214,536-548`），但 `TEST-STRATEGY.md:656` 自己把它标成 `gap`，没有自动化断言。

**补充实跑复现**（临时脚本，不属于仓库测试）：

```text
# seed=3, playerSeat=1（1 号是狼），NIGHT_WOLF_CHAT 的第一个 AI 狼 decide 永不返回，
# wolfChatMs=30, wolfVoteMs=30
{
  outcome: 'hung',
  elapsedMs: 1004,
  decidedCalls: 1,
  hungCalls: 1,
  phaseAfter: 'NIGHT_WOLF_CHAT'
}

# seed=1, playerSeat=1（1 号平民），NIGHT_SEER 的 7 号先返回引擎不接受的动作，
# 引擎写 REJECTED，重试的 decide 永不返回；1.5s 的 Promise.race 仍为 hung
{
  outcome: 'hung',
  injected: true,
  hung: 1,
  phase: 'NIGHT_SEER',
  lastEventTypes: ['WOLF_VOTE_REVEALED', 'WOLF_KILL_CHOSEN', 'PHASE_CHANGED', 'REJECTED']
}
```

### 3.2 CR-020 §2.2 真人计时从可操作开始（FR-47 / RUL-23）— **不通过（部分实现）**

已实现：

- `playerAction` 在语音门闸之后 `waitForReady`，让当前 key 的整轮时长从门闸放行这一刻开始（`src/server/orchestrator.ts:1072-1078`）。
- 客户端在 `blockingOpen || voiceActive` 时上报 `blocked`，每 5 秒心跳；否则上报 `ready`（`src/client/App.tsx:157-169`）。`TurnGate` 的 5 条单测通过（ready 放行、连续 blocked 超时、同 key 刷新起点不变、下一 key 不抹旧 ready、无客户端初始超时）。
- `GET /api/games/:id` 对玩家行动相位用 `startedAtFor` 覆盖事件时间起点（`src/server/routes/games.ts:156-169`）。

未闭环：

- **`NIGHT_WOLF_CHAT` 根本不入门闸**：`runGame` 在 `src/server/orchestrator.ts:675-678` 直接 `driveWolfChat`，`driveWolfChat` 从未调用 `waitForReady`；`GET` 还在 `src/server/routes/games.ts:157` 显式排除它。客户端在首夜也会为这个相位显示阻塞弹窗（`src/client/App.tsx:133-145` 的 `NIGHT_WOLF_CHAT` 兜底），所以弹窗/语音时间直接来自玩家 100 秒狼聊。
  实跑 `buildApp()` + `POST /api/games {seed:3, playerSeat:1, aiMode:'scripted'}`（不启动循环、从未发送 `/turn`）后连续 GET：
  ```text
  first:  { phase:'NIGHT', pending:'chat', timer:{phase:'NIGHT_WOLF_CHAT', totalSeconds:100, remainingSeconds:100} }
  second: { phase:'NIGHT', pending:'chat', timer:{phase:'NIGHT_WOLF_CHAT', totalSeconds:100, remainingSeconds:99} }
  noTurnReadySent: true
  ```
- **门闸只负责“放行一次”，没有暂停已开始的计时**：`TurnGate.report` 在 `this.started?.key === key` 时直接 `return`（`src/server/channels/turn.ts:36-37`），`waitForReady` 只在 `playerAction` 进入时调用一次（`1072-1076`）。因此若阻塞弹窗在 `ready` 之后才到达（或客户端在弹窗出现前已报 ready），`blocked` 不会冻结计时。上面的 e2e 失败快照就是实例（弹窗开着时 `最后 3 秒`）。
- **`state.seq` 参与门闸 key 会造成已开始计时被显示重置**：`turnKey` 是 `${phase}|${seq}|${seat}`（`src/server/channels/turn.ts:82-83`），`GET` 用精确 key 查 `startedAtFor`；玩家当狼时点选目标会发 `WOLF_VOTE confirmed:false`（`src/client/App.tsx:770-778`），这是不结束回合的合法动作，但会追加一个 `WOLF_VOTE_CAST` 并改变 `state.seq`。于是精确 key 查不到旧 `started`，路由改用 `Date.now()` 当起点返回整轮时长，前端又因 `server === totalSeconds` 把本地 `remaining` 重置为满格（`src/client/App.tsx:110-115`）。实际服务器 `input.read` 的 timeout 没有重置，显示与服务端超时脱节；这与“刷新不得把计时重置”直接冲突。此条为代码路径推导，未做浏览器实跑。

### 3.3 CR-020 §2.3 开局明确选择 AI 模式（FR-46 / F62 / D54）— **部分通过**

通过的部分：

- `GET /api/ai-modes` 只暴露 `defaultMode/model/modelAvailable/unavailableReason`，无 key；`HOWL_FAKE_AI=1` 或缺少 key 时禁用真实模型；`POST /api/games` 在 `aiMode:model` 不可用时返回 400（`src/server/routes/games.ts:83-88`；`tests/server/ai-mode.test.ts` 通过）。
- 首页会读取模式卡、真实模型不可用时 radio disabled、必须选择后确认按钮才可用（`src/client/pages/Home.tsx`）；对局 StatusBar 显示模式和模型名（`src/client/components/StatusBar.tsx:62-70,79-83`）。
- 构建客户端没有 key/服务端配置串命中。

缺口：

- **“再来一局”和种子直达会绕过模式确认**：`src/client/api.ts:125-135` 的 `restart()` POST 只带 `{mode, playerSeat}`，不带 `aiMode`；`src/client/main.tsx:40-49` 的 `?seed=` 开局同样不带。服务端在 `src/server/routes/games.ts:84` 用 `parsed.data.aiMode ?? defaultAiMode()` 补默认，真实模型可用时得到 `model`。ReplayPage 的“再来一局”（`src/client/pages/ReplayPage.tsx:120`）就调用它。实跑用测试 key 调用不带 `aiMode` 的 `POST /api/games`，201 且 `ai: {mode:'model', model:'deepseek-flash'}`——没有经过任何界面确认。
- 因此“玩家主动确认后才开局”和“模式不可静默切换”在所有当前客户端入口上不成立；旧客户端/直接 API 允许省略 `aiMode` 是兼容性设计，但不应被当前 UI 的 restart/seed 路径继续使用。
- `tests/e2e` 的 `startFromHome` 只验证“选离线 + 点确认”；没有断言模式卡显示模型名、不可用时禁用、顶栏持续显示，和 `TEST-STRATEGY.md:657` 的 `existing` 表述不符。

### 3.4 CR-020 §2.4 狼队票与可解释决策一致 — **通过（所测路径）**

- `PENDING_HINTS` 给 `wolf-vote`/`wolf-runoff` 明确 `kill` 并说“不要用 vote”；`buildUserMessage` 加了“只使用当前动作”的总约束。prompt 定向测试通过；撤掉提示则红（P6）。
- `createLlmAgent` 连续两次被拒后返回 `{action: undefined, degraded: true}`，不再 `scriptedAgent` 选另一个目标（`src/server/ai/agent.ts:317-325`）。`tests/server/playtest-regressions.test.ts` 的两拒测试通过；改回旧的脚本兜底则红（P5）。
- 降级后 `runGame` 走 `timeoutActionFor`，`DEGRADED` 进入事件流；`buildTruth` 的 `degraded` 字段在真相视图显示“系统补位”。

保留：

- `createLlmAgent` 的“网络失败→degraded”分支只被单测覆盖了被拒分支，没有调用失败测试；`driveWolfChat` 的 `decision.degraded` 完全不入事件流（同上节）。

### 3.5 CR-020 §2.5 投票回执、标签、滚动、长度、死因 — **基本通过；测试计划有夸大**

- 投票回执：`ownDayVote` 从只对自己可见的 `VOTE_CAST` 推导、以最近 `VOTE_REVEALED` 分段、回执无按钮；`tests/client/playtest-ui.test.tsx` 覆盖通过。
- 首日竞选标签：`App.tsx:300-302` 让 `SHERIFF*` 事件使用“第 N 天”；新增 UI 测试通过。
- 滚动：`SpeechFeed` 在新增前记住 `atBottom`，上翻显示“有新发言 · N 条”，点击回底；测试通过。
- 长度提示：`buildSystemPrompt` 的 40–70 / 70–110 / 100–150 分人格预算测试通过；**真实模型效果未验证**，且这只是提示词约束而非输出上限。
- 死因中文：`causeLabel` 已在真相视图与 replay 中使用，`tests/client/spectator.test.tsx:335` 断言“第 2 夜，被狼刀”。**但 `TEST-STRATEGY.md:665` 声称“`causeLabel` 覆盖 5 种枚举”没有对应测试**——我在全 `tests/` 里找不到对 `causeLabel` 的直接调用或对“被毒/被放逐/被枪杀/自曝出局”的断言；现有 switch 的 default 还会把未知内部枚举原样返回。
- 竞选回执/其他投票的“已投给谁”只有放逐投票做了 `VoteReceipt`；警长投票仍是仅隐藏输入。CR 的原始体验条目针对放逐投票，故此条只记提醒，不单独判阻塞。

### 3.6 文档与测试一致性 — **不通过**

- `TEST-STRATEGY.md:657` 把“模式卡显示模型名和离线演示、确认后开局、顶栏持续显示”列为 `existing`；e2e helper 只检查 offline radio 并点击确认，**没有任何模型名/顶栏模式断言**，客户端也没有专门测试。
- `TEST-STRATEGY.md:665` 的 `causeLabel` 5 枚举断言不存在（见上）。
- `TEST-STRATEGY.md:658` 的 `must` 级“不泄露；真实模型失败不得静默切换脚本”仍是 `planned`；其中响应无 key 由 `ai-mode.test.ts` 的 `toEqual` 部分覆盖，调用失败降级路径未测。
- `TEST-STRATEGY.md:666` 写“本轮已跑 Chromium e2e”，但本次完整门禁跑出了 Chromium 失败（单跑重测才过）。
- `TEST-STRATEGY.md:656` 自认“结算中/重试”是 `gap`，与 Must 级 CR 验收承诺不符；测试计划没有为 NIGHT_WOLF_CHAT 硬截止/真实回合门闸列任何测试。

## 4. 阻塞项（必须修）

### B-1 · 硬截止仍有未覆盖的模型调用

**位置**：`src/server/orchestrator.ts:885-890`（引擎拒绝后的 retry）、`1396-1405`、`1446-1457`、`1475-1484`、`1553-1564`（`driveWolfChat` 的四处 `decide`）。

**问题**：这些 `await decide` 都没有 `withDeadline`，也没有任何 AbortSignal/绝对截止检查。在有限时相位中，一个不返回（或网络一直挂起）的模型调用仍会让整局永远停住；`driveWolfChat` 中的 `decision.degraded` 也不会写 `DEGRADED`。这直接违反 FR-48 与 RUL-22，且开局就会进入这个相位（实测 seed 1–10 的初始相位均为 `NIGHT_WOLF_CHAT`）。

**实跑证据**：见 §3.1 的两个 `outcome: 'hung'` 复现。

**建议**：给一个覆盖整个决策生命周期（包括 reject-retry、狼聊发言、补充发言、ready 决策）的绝对 deadline 包装；超时后用该相位合法默认动作/准备并写 `DEGRADED`，绝不允许无截止的 `decide`。同时把底层请求 abort，并给 `driveWolfChat` 处理 `degraded`。

### B-2 · `NIGHT_WOLF_CHAT` 未被可操作门闸覆盖

**位置**：`src/server/orchestrator.ts:675-678`（绕过 `playerAction`）、`src/server/routes/games.ts:157`（显式排除 timer 覆盖）、`src/server/orchestrator.ts:1364-1626`（`driveWolfChat` 无 ready 等待）。

**问题**：该相位有明确的真人聊天空输入和 100 秒时限，客户端首夜还给它显示“天黑请闭眼”阻塞弹窗；但服务端从 `GAME_STARTED` 的最初时间就开始计算，在弹窗/语音/输入不可操作期间已经扣掉玩家时间。实跑 GET 在未发送过 `/turn` 的情况下 100→99。

**建议**：把 `NIGHT_WOLF_CHAT` 纳入 `TurnGate`（等待 `ready` 后再从完整 wolfChatMs 计时，且 `GET` timer 用同一 `startedAt`），并补一个“弹窗关闭前 timer 不下降”的测试。

### B-3 · `TurnGate` 无法暂停已开始的计时（并且 e2e 已因此失败）

**位置**：`src/server/channels/turn.ts:36-37,51-52`（started 后直接返回/返回同一起点）、`src/server/orchestrator.ts:1072-1078`（只在开始前等一次）。

**问题**：`report(key,'blocked')` 在已放行后是 no-op；`waitForReady` 的返回时间是固定 `started.at`。当“天亮了”等阻塞弹窗在 `ready` 上报后才到（或首次 ready 与弹窗出现有竞态）时，倒计时照常走。`App.tsx` 虽会重新发送 `blocked`，但服务端不会暂停，之后也不会补回被扣时间。全量 e2e 的失败页显示了弹窗开着、倒计时已到“最后 3 秒”、遗言提交按钮被 backdrop 拦截。

**建议**：为门闸增加 pause/resume 语义并让 `GET` 的剩余时间按“累计 ready 时间”计算；或者保证在进入相位原子地把所有阻塞事件送到前不可能 ready 且每次新阻塞都可重开门闸。至少补一条覆盖“ready 后出现弹窗 → 时间暂停 → 关闭恢复”的集成测试。

### B-4 · `state.seq` 参与门闸 key，会把已开始计时显示重置

**位置**：`src/server/channels/turn.ts:82-83`；`src/server/routes/games.ts:156-168`；`src/client/App.tsx:110-115`；`src/client/App.tsx:770-778`。

**问题**：玩家当狼点目标时发 `WOLF_VOTE confirmed:false` 是合法的非终结动作（`nextActor` 只统计 confirmed 票，`playerAction` 继续等输入），但 `state.seq` 会随 `WOLF_VOTE_CAST` 增加。新的 seq 没有 `TurnGate.started`，`GET` 退回以 `Date.now()` 为起点的“整轮时长”，前端又因 `server === totalSeconds` 将 `remaining` 重置。服务端的 `input.read` timeout 仍然按旧起点走，造成显示与服务端超时脱节，也违反“刷新不得把计时重置”。

**建议**：门闸 key 用 `(phase, turn instance)` 而不是每个事件都变的 `state.seq`（例如按 phase+当前行动席位+该行动轮的稳定 token）；并补“选狼目标/确认前不让计时重置”的集成测试。该条是代码路径推导，尚未做浏览器复现，但路径上的每个条件都能在 HEAD 代码中对上。

### B-5 · “重新结算”没有恢复作用

**位置**：`src/client/App.tsx:501-508`、`src/client/api.ts:95-101`、`src/server/game-loop.ts:45-51`、`src/server/routes/games.ts:180-193`。

**问题**：`/api/games/:id/play` 只在 `GameLoop.start()` 时返回 202；若循环还在 `await decide` 挂着，`running.has(gameId)` 为 true，start 返回 false，路由仍 200 `{started:false}`。`api.resume` 只返回 `response.ok`（因此是 `true`），`retrySettlement` 也不检查。于是“异常停滞时提供恢复入口”的按钮点击后什么都不做，无法处理真正被 B-1 卡住的循环。

**建议**：提供真正能打断/重建停滞循环的恢复机制（例如超时后让运行循环退出并允许 start 接续、或显式取消并重入），让前端观察响应结果并向用户报告失败。还要有测试覆盖“卡住 → 点重试 → 对局继续”。

### B-6 · AI 模式确认被“再来一局”和 `?seed=` 入口绕过

**位置**：`src/client/api.ts:125-135`；`src/client/main.tsx:40-49`；`src/server/routes/games.ts:84`；`src/client/pages/ReplayPage.tsx:120`。

**问题**：当前客户端两个非首页入口都不传 `aiMode`。真实模型可用时，服务端按默认值启动 `model`，玩家未看到模式卡也未主动确认；从离线演示结束后的“再来一局”会静默切到真实模型（反之亦然）。实跑不带 `aiMode` 的 `POST /api/games` 返回 201，随后 GET `ai:{mode:'model', model:'deepseek-flash'}`。

**建议**：restart/seed 入口也走模式选择并携带已确认的 `aiMode`；若保留旧客户端兼容默认，也应让当前 UI 入口永远显式传值并显示所选模式。

### B-7 · 全量 e2e 门禁未绿（竞态）

**位置**：`tests/e2e/game.spec.ts:421-441`；失败输出见 §2。

**问题**：`pnpm test:e2e` 本次退出 1：chromium 的“猎人出局”用例在 `getByRole('button',{name:'发表遗言'}).click()` 处超时 60 秒，因为“天亮了”弹窗的 backdrop 拦截指针事件。测试循环 `431` 行一旦看到 `textbox` 就 break，没保证此刻弹窗已经清掉；加上 B-3 的计时行为，变成实际门禁红灯。单跑重测通过（34.1s）证明这是间歇性竞态，不是稳定绿灯。

**建议**：修复根因（B-3）之外，让测试在发现输入后先 `dismissResultModal` 再点提交，循环条件改到“无 `alertdialog` 且输入可用”才 break；修完至少连续跑多次全量 e2e。

## 5. 非阻塞项与测试缺口

1. **门闸接线没有集成测试**：`tests/server/turn-gate.test.ts` 只测 `TurnGate` 类，不测路由 `/turn`、`playerAction` 调用、`GET` timer。变异 P4（把 `waitForReady` 条件加 `&& false`，等于删掉服务端接线）后 `pnpm exec vitest run --project unit --project client --maxWorkers=2` 仍 **109 个文件 / 1034 条全部通过**。需要补一条真实 orchestrator 的“blocked 时不超时、ready 后才倒计时”的集成测试；当前报告把“现有”的单元测试当成已成链路，存在盲区。
2. **迟到成功没有测试**：`playtest-regressions` 只测“永不返回”的 Promise；“20ms 超时后 100ms 才成功的动作不得写事件”没有覆盖。建议用可在超时后 resolve 的 deferred 断言事件流不变。
3. **`withDeadline` 不取消底层调用**：超时后 `work` 继续跑，`onSpeechDelta` 仍可能向 SSE 发迟到增量；会烧 token，也可能给前端留下迟到流。应传/接 `AbortSignal`，或在进入流式回调前检查 deadline。
4. **`createLlmAgent` 调用失败分支、`driveWolfChat` 的 degraded 不写事件** 没有测试；建议覆盖 `decideFn` reject、返回非法动作、狼聊中失败三种。
5. **测试计划/实际不一致**：见 §3.6。请把 `TEST-STRATEGY.md` 的 `existing/planned/gap` 改成真实情况，或补测试；特别是 “模式卡模型名/顶栏”、“causeLabel 5 枚举”、“本轮已跑 e2e”三处。
6. **e2e 测试有竞态**：`tests/e2e/game.spec.ts:428-441` 的 loop break 条件未覆盖刚弹出的 result modal；建议显式等待 modal 消失。
7. **重试结果被吞**：`api.resume` 只返回 `response.ok`，不读 `{started}`；`retrySettlement` 即使 `started:false` 也成功返回，不给用户任何提示。应与 B-5 一起修。
8. **UI 的“时间到/结算中/重新结算”无自动化测试**：CR-020 接受范围明确包含可见状态与恢复入口，`TEST-STRATEGY` 承认 gap；至少要加 fake-timer 组件测试（时钟归零 3 秒后按钮出现、点击触发 resume 调用）。

## 6. 变异探针清单与结果

所有探针在开始前断言“目标字符串存在且唯一”，改后跑定向测试，再用 `git checkout -- <file>` 恢复；每个探针后 `git status --porcelain` 都为空。探针结束后重新跑完整 `pnpm test`（109 files / 1034；meta 7 / 35）通过。

| 编号 | 注入的退化 | 定向命令 | 结果 |
|---|---|---|---|
| P1 | `src/server/orchestrator.ts:742` `playerResult === null` 的 `continue` 改为 `break`（回到错误退出） | `pnpm exec vitest run --project unit tests/server/playtest-regressions.test.ts -t '玩家动作已被接受时'` | **2 failed / 2 skipped**；两条在 `VOTE_REVEALED`/`SELF_EXPOSE` 断言 `expected false to be true`。会红，修复有守卫。 |
| P2 | `withDeadline` 对有限 `ms` 直接返回 `work.then(...)`（等价禁用截止） | 同上 `-t '永不返回'` | **1 failed**（3015ms）；`AssertionError: expected null not to be null`。会红。 |
| P3 | `runGame` 的 fallback 只保留 `defaultActionFor`（删掉 `timeoutActionFor` 分支） | 同上 `-t '永不返回'` | **1 failed**；`VOTE_REVEALED` 为 false。会红。 |
| P4 | `playerAction` 的 `if (deps.turnGate !== undefined && timerRecord !== undefined)` 加 `&& false`（删掉真实门闸接线） | `pnpm exec vitest run --project unit --project client --maxWorkers=2` | **109 files / 1034 tests 全部 passed**。**不会红**：纯 `TurnGate` 单测覆盖不了接线（见 §5.1）。 |
| P5 | `createLlmAgent` 两次被拒后改回 `return { ...(await scriptedAgent(...)), degraded:true }` | `...playtest-regressions.test.ts -t '两次交出'` | **1 failed**；`expected { type:'WOLF_VOTE', target:4,… } to be undefined`。会红。 |
| P6 | `PENDING_HINTS['wolf-vote']` 改回 `vote + target` 型含糊提示 | `pnpm exec vitest run --project unit tests/server/llm/prompts.test.ts -t 'wolf-vote'` | **1 failed**；`toMatch(/wolf-vote 决策（…kill…不要用 vote/)` 不匹配。会红。 |

基线：P1–P6 对应的 CR-020 定向套件（5 文件 / 39 tests）全部通过。`pnpm test` 在全部探针恢复后再次 exit 0。

## 7. 各维度结论

- **需求遵循（CR adherence）**：**FAIL**。主路径修复通过，但前述硬截止、门闸覆盖、模式确认、恢复入口均有 Must 缺口。
- **RULES 合规**：**FAIL**。违反 RUL-22（有限时阶段到点必须结算）、RUL-23（真人计时从可操作开始、刷新/动作不得重置）、TEST-1/TEST-5（测试计划/门禁）；`AI-3` 的“不得出现无限等待”也仍被 B-1 打破。
- **安全**：**PASS（未发现新泄漏）**。模式 API 只给模式、模型名和可用状态，无 key；客户端构建产物没有命中的 secret 字串；新 truth `degraded` 只从事件流生成且仅在既有的真相权限后可见。新增的 `turn` 路由与现有路由一样用 session 归属检查（需注意它沿用 `resolveSession`，未引入跨局访问）。
- **性能**：**N/A（本 CR 无性能验收目标）**。非阻塞观察：截止只是 Promise race，未 abort 底层 LLM/HTTP 调用，会继续消耗 token 并可能发迟到流（见 §5.3）。
- **可维护性**：**NEEDS WORK**。截止逻辑撒在主循环与 `driveWolfChat` 多处，只包住两处；`turnKey` 用 state.seq 过于脆弱；`TEST-STRATEGY` 把多种未覆盖行为写成 existing。建议抽统一 deadline 助手并以稳定“回合实例”作为门闸 key。
- **测试**：**FAIL**。`pnpm test:e2e` 首次退出 1（重跑单条过）；门闸接线、迟到成功、狼聊 deadline、结算/重试、模式卡 UI、causeLabel 5 枚举无自动守卫。

## 8. 未验证

- 真实 LLM 手工一局/真实停止调用：**未验证**（没有真实 key；`decide`/`decideFn` 全为注入）。`TEST-STRATEGY.md:666` 已把真实模型手工复测列为后续；不影响本轮静态/注入测试的阻塞结论，但“真实调用真的会被切断”不能算已证明。
- **WebKit**：未跑（`pnpm test:e2e` 脚本只跑 chromium + firefox）。
- **`pnpm test:perf`**：未跑；本 CR 不涉及首屏预算改动，视为不适用。
- 浏览器真人手工验收：未做；模式卡细节、结算中重试的 fake-timer、B-4 的狼票选择重置只做了代码推导或 jsdom 单元验证。
- B-4、B-5 的完整端到端 UI 复现未做（B-5 的 `start` 幂等路径由 `GameLoop.start` 代码直接确定；B-4 需要真实浏览器或 additional integration harness）。

## 9. 结论

**Changes requested.** 在 B-1 至 B-7 修复并重新实跑全量门禁前，不应当作为“CR-020 已验收”。按委托只写本评审文件，未改动 `RFCS.md` 的状态；请 lead 按仓库流程处置。

---

## Round 2 -- 2026-12-15

**复审对象**：`ca92ce6`（父 `24a252e`）相对父提交的修复。diff 为 9 个文件、+291 / -73；改动集中在 `App.tsx`、`api.ts`、`main.tsx`、`channels/http.ts`、`channels/turn.ts`、`orchestrator.ts`、`routes/games.ts`，以及两条新测试。按原 `docs/process/REVIEW-PROMPT.md` 在全新上下文复核；只增加本 Round 2 记录，未改 `src/`、测试或需求文档。

**最终结论：仍为 Changes requested。** B-2、B-4 已关闭；B-1、B-3、B-5 还有可复现缺口。本轮修复又引入两个阻塞：狼聊 `markDegraded` 会用旧 record 覆盖并发玩家发言；计时开始后暂停的回合在客户端失联后永不恢复。

### R2.1 对前轮 B-1～B-7 的复核结论

| 前轮项 | 复核结果 | 结论 |
|---|---|---|
| B-1 硬截止漏狼聊/重试 | 四处狼聊 `decide` 已进 `withDeadline`；重试也已包住；前轮两个挂起脚本本轮都不再挂起，狼聊超时还写了 `DEGRADED`。但“重试返回 `degraded:true` 而不是 timeout”仍直接抛错；重试预算又从整轮时长重新起算，可越过权威截止；新 `markDegraded` 有丢更新。 | **未关闭** |
| B-2 狼聊未入门闸 / timer | `driveWolfChat` 在开局 AI 发言前 `waitForReady`；`GET` 不再排除 `NIGHT_WOLF_CHAT`；`turnKey` 的调用处改传 `state.day`。实跑未发 `/turn` 时 timer 100→100。 | **关闭** |
| B-3 开始后 blocked 不能暂停 | `TurnGate` 支持 `pausedAt` 和起点平移，`HttpInputChannel` 有 pause/resume，`playerAction` 100ms 轮询接线；新增单测通过；本轮 e2e 16/16。但 started→blocked 后没有任何心跳超时：客户端消失会永久停在暂停态（见 R2.3）。 | **部分关闭，仍有阻塞** |
| B-4 turnKey 含 seq | 已改为 `phase|day|seat`；调用点全部改用 `state.day`；用 seed=3 完整脚本局 200 events 检查了状态转换，未看到同 `(phase,day,seat)` 重复。没有“seq 变化不换 key”的回归测试。 | **关闭（无自动守卫）** |
| B-5 重新结算无恢复 | `api.resume` 现在读 `{started}`，但 `/play` 对 `running` 中的 GameLoop 仍是 `started:false`，没有任何打断/重建；`retrySettlement` 刚 `setError(...)` 又被 `await refresh()` 的 `setError(null)`（以及 150ms 轮询）清掉，连错误也留不住。 | **未关闭** |
| B-6 模式确认绕过 | `restart` 现在显式传当前 `view.ai.mode`；`?seed=` 显式传 `scripted`；真实模型可用时缺 `aiMode` 返回 400 且新增测试。**残余**：模型不可用时缺 `aiMode` 仍 201 并落为 `scripted`（见 R2.4）。 | **基本关闭** |
| B-7 e2e 门禁/竞态 | 本轮 `pnpm test:e2e` 16/16 passed (4.0m)，之后猎人用例单跑连续 3 次全过。前轮失败的页面行为本轮未复现。但 `tests/e2e` 没有改动，原来的 break-on-input 竞态逻辑仍在，不能证明彻底消失。 | **本轮通过；残余风险** |

### R2.2 本轮实跑门禁

```text
$ pnpm typecheck   # exit 0（无诊断）
$ pnpm lint        # exit 0（无诊断）
$ pnpm format:check
All matched files use Prettier code style!  # exit 0

$ pnpm test
 Test Files  109 passed (109)
      Tests  1036 passed (1036)      # 比首轮 +2 条单测
 Test Files  7 passed (7)
      Tests  35 passed (35)          # meta
（exit 0）

$ pnpm build
✓ 154 modules transformed.           # client
✓ 77 modules transformed.            # server
（exit 0）

$ pnpm test:e2e
  16 passed (4.0m)                    # exit 0

$ pnpm exec playwright test tests/e2e/game.spec.ts -g '猎人出局' --project=chromium   # 连续 3 次
1 passed (34.1s) × 3

$ HOWL_FAKE_AI=1 pnpm selfplay --games=2 --seed=1
跑完 2 局：成 2 / 败 0；狼人胜率 50.0%；平均 120.5 条事件、0.1 秒

$ git diff --check ca92ce6^ ca92ce6  # 无输出，exit 0
```

`dist/client` 中 `DEEPSEEK_API_KEY`、`LLM_API_KEY`、`OPENAI_API_KEY`、`HOWL_FAKE_AI` 均无命中。`src/engine/` 本轮无改动。

### R2.3 仍未关闭/新引入的阻塞

#### R2-B1 · 拒绝重试返回 `degraded` 时仍抛错，不降级也不写 DEGRADED

**位置**：`src/server/orchestrator.ts:885-922,941`。

`retryOutcome.timedOut` 有 `timeoutActionFor(retryState, seat)` 兜底并补 `DEGRADED`；但 `retryOutcome.value` 仍可能是 `{ action: undefined, degraded: true }`（`createLlmAgent` 在调用失败或反馈后仍被拒时会返回）。这时 `retry.action === undefined`，跳过 897 的提交块，落到 941 的 `throw new Error('动作被拒绝：…')`，既不尝试 `timeoutActionFor`，也不写 `DEGRADED`。GameLoop 捕获后循环结束，对局停在原相位。

实跑临时脚本（seed=1，playerSeat=1；seat 7 的 NIGHT_SEER 先提交一个引擎不接受的动作，引擎写 REJECTED；随后重试返回 `{action:undefined,degraded:true}`）：

```text
{
  outcome: 'rejected:动作被拒绝：PHASE_MISMATCH：阶段 NIGHT_SEER 不接受 SPEECH_SKIP',
  injected: true,
  retryCalls: 1,
  phase: 'NIGHT_SEER',
  degradedEvents: 0,
  lastEventTypes: [ 'WOLF_VOTE_REVEALED', 'WOLF_KILL_CHOSEN', 'PHASE_CHANGED', 'REJECTED' ]
}
```

这是 B-1 的残余 Must 缺口：模型失败仍可让对局中断，且“系统补位”不可见。应把 `retryOutcome.value.degraded === true` 与 timeout 一样接入 `timeoutActionFor` 并补 `DEGRADED`；同时补测试。

同处还有**截止预算仍不是权威截止**：`885-893` 第二次 `withDeadline` 仍传 `phaseBudgetMs(state.phase, deps)`（`564-566` 返回完整阶段时长），没有扣掉首次决策/拒绝已耗的时间。例如 120 秒阶段第一次调用在 119 秒被拒，重试还能再等 120 秒。RUL-22 的“到达服务端权威截止点后不得继续等待”并未真正由一段绝对截止保证；应传递同一截止时刻的剩余预算。

#### R2-B2 · 狼聊 `markDegraded` 用旧 `record` 覆盖并发玩家发言（本轮新引入）

**位置**：`src/server/orchestrator.ts:1449-1461`（`markDegraded`），调用点在 `1474-1488`、`1529-1546`、`1564-1578`、`1647-1664`；同文件 `1463-1468` 的正常 `submit` 会先 `getGame` 重读，`markDegraded` 没有。

`driveWolfChat` 在 `await decideWithinChat(...)` 期间，玩家可以经 `/actions`（底层走 `registry.submit`）提交 `WOLF_CHAT` 并改变存储。决策超时/`degraded` 返回后，`markDegraded(seat)` 用等待前的旧 `record` 调 `registry.appendEvents`；`appendEvents` 直接 `store.set({...record, events:[...record.events, ...]})`，会把等待期间新增的玩家狼聊事件覆盖掉。无论 timeout 还是模型自己返回 `degraded:true` 都走这里。

实跑临时脚本（seed=3，playerSeat=1 是狼，NIGHT_WOLF_CHAT；在首个 AI 狼 `decide` 的 80ms 等待里直接调用 `registry.submit` 模拟 `/actions` 写入玩家 1 号的 `WOLF_CHAT_POSTED`，随后该决策返回 `degraded:true`）：

```text
{
  submittedPlayerChat: true,
  playerChatSurvived: false,
  playerChatEvents: [ { seat: 8, text: '今晚刀他', round: 'night-chat' } ],
  degradedEvents: 1,
  phase: 'DAY_SPEECH'
}
```

玩家发言已成功写入（`submittedPlayerChat: true`），但随后从事件流消失，对局继续。这是数据丢失/并发写覆盖，和 Round 1 C-113 的“双写丢更新”同类，必须阻塞；修法应是 `markDegraded` 先重读最新 record 并以最新 seq 追加（或提供原子 append API），再加并发测试。

#### R2-B3 · 暂停后客户端失联会永久停表，违反 RUL-23

**位置**：`src/server/channels/turn.ts:36-44`（started 后的报告只改 `pausedAt`，不更新心跳）、`:59-80`（超时只覆盖 started 之前）、`src/server/channels/http.ts:83-97`（`pause()` 清掉 timer，`resume()` 只能由调用方触发）、`src/server/orchestrator.ts:1117-1135`（只在 `playerAction` 的 Promise 尚未结束时每 100ms 看 `isBlocked`）。

`TurnGate` 在 started 之后进入 `pausedAt !== null` 就再没有任何“无心跳自动恢复”路径；`HttpInputChannel.pause()` 清掉 setTimeout 后，如果不收到 `ready` 就永远不会触发超时。客户端在阻塞弹窗打开时关闭页面/断网，会停在暂停态无限挂起。前轮 RUL-23 明确要求“客户端失联时按 15 秒语音门闸规则自动放行，不能无限挂起”。

临时脚本（`TurnGate timeoutMs=30`；started 后 `report(blocked)`；`HttpInputChannel` 的 40ms read 被 pause；期间无任何 ready）：

```text
{
  gateStillBlockedAfter300msWithoutReady: true,
  inputOutcomeAfter300msWithoutReady: 'pending',
  timeoutMsWas: 40
}
```

300ms 已超过 `timeoutMs=30` 与输入 `timeoutMs=40` 的 7 倍以上，期间无任何 ready，仍冻结。需要给 paused 状态加心跳/超时自动 resume 的路径，并补“blocked 后失联自动放行”的测试。

另一个较小但同源的缺口：`driveWolfChat` 的 `decideWithinChat` 用 `chatElapsed()` 调 `withDeadline`，但 `withDeadline` 自己的 wall-clock timer 不会随 TurnGate 暂停而暂停；若 AI 决策在途时出现 voice/弹窗阻塞，聊天时钟被暂停但这次调用的 30/120 秒截止仍继续走，可能提前判超时。该路径未做定向实跑，列为 B-3 的残余风险。

#### R2-B4 · “重新结算”仍不是恢复入口，本轮新增的回执也会被清掉

**位置**：`src/client/App.tsx:507-517`（设置错误后立刻 `await refresh()`）、`App.tsx:118`（refresh 成功 `setError(null)`，且 `App.tsx:189` 每 150ms 轮询一次 refresh）、`src/client/api.ts:95-103`、`src/server/routes/games.ts:196-197`、`src/server/game-loop.ts:45-51`。

- `/api/games/:id/play` 对 `running.has(gameId)` 的循环依然只回 200 `{started:false}`；`GameLoop.start` 依然无法打断/重建在跑循环。按钮文案叫“重新结算”，实际没有恢复能力。
- 本轮加的 `resumed.started` 回执即使瞬间显示，也会被紧接着的 `refresh()` 成功分支 `setError(null)` 以及 150ms 轮询清掉；用户看不到任何说明。`started:true` 的升级也没改变真正卡住的循环。

前轮 B-5 因此不能关闭；需要真正的取消/重建机制，或明确显示“服务端仍处理中/刷新后查看”的稳定状态并使其确实可恢复。

### R2.4 残余但未单独定为阻塞的口径

- **缺 `aiMode` 只在模型可用时拒绝**：`src/server/routes/games.ts:84-89`。实跑 `HOWL_FAKE_AI=1`（无 key）下不带 `aiMode` 的 `POST /api/games` 仍返回 201，GET 得到 `ai:{mode:'scripted',model:null}`。如果“server 缺 aiMode 拒绝”按字面要求无条件拒绝，这条还未满足；当前不会静默花真实模型的钱，且正常 UI 路径都显式传值，故列为残余口径，不单独阻塞。
- **`restart` 失败无提示**：`App.tsx:243-246` 当 `api.restart` 返回 null（如本局模式目前不可用）只把 `restarting` 置 false，没有错误提示。
- **前轮测试计划/实际不一致未更新**：本轮 `TEST-STRATEGY.md` 未改；Round 1 指出的“模式卡模型名/顶栏 existing”、“causeLabel 5 枚举 existing”、“本轮已跑 e2e”仍成立。此外本轮关键新逻辑的测试覆盖不足（见下）。

### R2.5 变异探针（本轮新增）

每个探针修改前断言目标字符串存在且唯一；跑定向测试后 `git checkout -- <file>` 恢复，之后 `git status --porcelain` 为空。

| 编号 | 注入的退化 | 结果 |
|---|---|---|
| M1 | `decideWithinChat` 去掉 `withDeadline`，直接 `return deps.decide(input)` | `pnpm exec vitest run --project unit --project client --maxWorkers=2` **109 files / 1036 tests 全 passed**。狼聊新截止没有测试守卫。 |
| M2 | 重试 `withDeadline` 的第二参数改成 `Number.POSITIVE_INFINITY`（取消重试截止） | 同一全量 unit/client 仍 **109 / 1036 全 passed**。重试新截止也没有测试守卫。 |
| M3 | `TurnGate.report` 在 started+blocked 时不再设置 `pausedAt` | `tests/server/turn-gate.test.ts` **1 failed / 5 passed**；新暂停单测会红。 |
| M4 | `routes/games.ts` 的 `aiMode === undefined && modes.modelAvailable` 加 `&& false` | `tests/server/ai-mode.test.ts` **1 failed / 3 passed**；新增缺模式测试会红。 |

探针恢复后复跑 `pnpm test`：109 files / 1036；meta 7 / 35；exit 0。另做旧复现回归：

- 首轮 `NIGHT_WOLF_CHAT` 悬挂脚本：本轮不再挂起（runGame 返回，`phase:'DAY_SPEECH'`，`hungCalls:4`，`degradedEvents:4`）。
- 首轮 `REJECTED` 重试悬挂脚本：本轮返回并有 `phase:'FINISHED'`、`outcome:'finished'`（87ms）；但把重试结果改成 `degraded:true` 就会重现 R2-B1 的抛错。
- 首轮未发 `/turn ready` 的狼聊 timer 脚本：本轮 `remainingSeconds:100 → 100`（不再是 100→99）。

### R2.6 仍未验证

- 真实模型一局/真实网络挂起：仍未验证（只用注入 `decide`/`decideFn` 与测试 key）。
- 本轮 e2e 通过，但上一轮 `tests/e2e` 的 break-on-input 实现未修改；没有连续多次全量跑的统计证明它不再竞态（仅做了全量 1 次 + 单条 3 次）。
- `pnpm test:perf`、WebKit 未跑；B-3 的“在途 AI deadline 不随暂停冻结”为代码推导，未做计时实跑。

### R2.7 Round 2 结论

**Changes requested。** B-2、B-4 可视为关闭；B-1、B-3、B-5 未关闭（R2-B1 是 B-1 的残余），且本轮新增 R2-B2（并发丢狼聊）与 R2-B3（暂停后失联永久挂起）为阻塞。修完这些并重新实跑全量门禁后再复审。

---

## Round 3 -- 2026-12-15

**复审对象**：`c2e6c9a`（父 `ca92ce6`），只做窄复核。diff 涉及 `App.tsx`、`server/channels/turn.ts`、`server/orchestrator.ts` 与一条新单测（含 Round 2 评审记录）；按委托只追加本 Round 3 记录，未改 `src/`、测试或需求文档。

**最终结论：仍为 Changes requested。** R2-B1、R2-B2、R2-B3 的已报路径已关闭；**B-5 只有稳定回执，仍没有恢复能力**，按委托如实保留为阻塞。另有一条 cached 截止共享的残余和测试缺口，见下。

### R3.1 逐项复核

| 项目 | 复核结果 | 结论 |
|---|---|---|
| R2-B1 retry `degraded` + 共享首次截止 | `retry.degraded === true` 且 `action === undefined` 现在走 `timeoutActionFor(retryState, seat)`；成功后补 `DEGRADED`。重跑 Round 2 的 `retry-degraded` 脚本：`outcome:'resolved'`、`retryCalls:1`、`phase:'FINISHED'`、`degradedEvents:1`。| **关闭（所报路径）** |
| R2-B1 共享首次截止 | 新增 `decisionDeadlineAt`。计时脚本：`seerMs=100`，第一次 `decide` 等 83ms 后返回一个引擎不接受的动作，重试 `decide` 永不返回；在 `firstAt+135ms` 时对局已 `FINISHED` 且 `degradedEvents:1`（若重试重新拿满 100ms，此刻应仍在 `NIGHT_SEER`）。| **关闭（非 cached 路径）** |
| R2-B2 `markDegraded` 重读最新 record | 现在先 `getGame` 取 `latest`，以 `latest.events.length+1` 追加。重跑 Round 2 丢更新脚本：`submittedPlayerChat:true`、`playerChatSurvived:true`，玩家的 `WOLF_CHAT_POSTED` 与 AI 的均在，`degradedEvents:1`。| **关闭** |
| R2-B3 暂停后 15 秒无心跳自动解冻 | 新增 `heartbeatAt` 与 `unfreezeAfterLostHeartbeat(now)`；`isBlocked` / `startedAtFor` 会触发。新单测通过（7 条）；旧脚本 300ms 后 `gateStillBlockedAfter300msWithoutReady:false`。按 orchestrator 的 100ms watcher 组合（`TurnGate` + `HttpInputChannel` pause/resume）实跑：约 60ms 超时后输入拿到 timeout 结果 `{kind:'skip'}`，`seenFalse:true`。| **关闭** |
| B-5 重新结算 | `retryNote` 状态不会被 `refresh()` 的 `setError(null)` 清掉；只有 `remaining !== 0`、视角为 null 或 FINISHED 时清空，所以它确实是稳定的可见回执。但 `/api/games/:id/play` 对 `running` 循环仍回 200 `{started:false}`，`GameLoop.start` 仍不打断/重建正在运行的循环；消息内容本身写着“服务端仍在处理上一轮，不会重复开循环；请稍后刷新查看。”这只是告知，不是重试/恢复。| **未关闭（稳定回执已修）** |

### R3.2 本轮实跑

```text
$ pnpm typecheck && pnpm lint && pnpm format:check   # exit 0
All matched files use Prettier code style!

$ pnpm exec vitest run --project unit \
    tests/server/turn-gate.test.ts tests/server/playtest-regressions.test.ts tests/server/ai-mode.test.ts
 Test Files  3 passed (3)
      Tests  15 passed (15)          # turn-gate 7 / ai-mode 4 / playtest 4

$ pnpm test
 Test Files  109 passed (109)
      Tests  1037 passed (1037)      # Round 2 的 1036 + 本轮心跳单测 1
 Test Files  7 passed (7)
      Tests  35 passed (35)          # meta
（exit 0）

$ pnpm build                         # client 154 / server 77 modules; exit 0
$ pnpm test:e2e                      # 16 passed (4.0m); exit 0
```

### R3.3 仍保留的阻塞与残余

1. **B-5（阻塞，未关闭）**：见 R3.1。`retryNote` 的文案与持久性已通过代码复核确认（`App.tsx:208-217` 只在 remaining 非 0/FINISHED 时清空；`:512-516` 设置；`:561` 渲染），不再被 150ms 的 refresh 吞掉。但没有中断/重建 `running` 的机制，`GameLoop.start` 仍立即返回 false。当前需求“超过宽限可重试 / 异常停滞时提供恢复入口”仍未满足；若产品决定接受“仅告知仍在处理中”代替恢复，这是需求降级，需要用户确认，不应由评审静默放过。
2. **共享首次截止的 cached 分支仍有小缺口（代码可见，未实跑触发）**：`decisionDeadlineAt` 只在非 cached 分支设置（`orchestrator.ts:748-754`）。如果 `voteBatch` 中的 cached 决策被引擎拒绝，进入 `879-898` 的 retry 时 `decisionDeadlineAt` 仍为 `null`，`896` 的 `?? Date.now() + phaseBudgetMs(...)` 又给完整一轮预算。被拒的 cached 决策很少见，但这是同一 RUL-22 的残余；建议在 prefetch/cached 路径也记录该批的绝对截止。
3. **本轮没有为 R2-B1/B2/B5 添加回归测试**：新增的只有 `turn-gate.test.ts` 的心跳解冻一条。为此我做了 1 个探针：把 `unfreezeAfterLostHeartbeat` 的阈值判断强制为 return（永不自动解冻），`tests/server/turn-gate.test.ts` **1 failed / 6 passed**；随后 `git checkout -- src/server/channels/turn.ts` 恢复，复跑 7 passed。Round 2 的 M1/M2（删除狼聊/重试 withDeadline 仍全绿）所揭示的“新截止无测试守卫”仍未改变。该测试缺口不单独阻塞，但建议补上。

### R3.4 未验证/未重跑

- 本轮未重跑 selfplay、`test:perf`、WebKit；未做真实模型手工一局。
- 用临时脚本重跑的是 Round 2 的注入复现（不是仓库测试）；临时脚本均在 `/tmp`，未改仓库。
- 本轮只在恢复探针后复跑了 `tests/server/turn-gate.test.ts`，此前已跑完整 `pnpm test` 与 `pnpm test:e2e`。

### R3.5 Round 3 结论

**Changes requested。** R2-B1、R2-B2、R2-B3 关闭；B-5 仍未提供真正的恢复入口，只补了稳定回执；cached 截断共享为小残余。没有新的 Must 回归，但在 B-5 被处理（或需求方明确接受回执代替恢复）前，CR-020 仍不能标为 Reviewed。

## 产品负责人裁决 -- 2026-12-15

用户回复「接受现状」：不实现强制终止/重建 `GameLoop` 的恢复能力。界面把「重新结算」
改称「刷新状态」，只显示服务端仍在处理，不承诺恢复旧循环。B-5 按此产品裁决关闭；
评审者的三轮 **Changes requested** 记录原样保留，不修改评审结论。
