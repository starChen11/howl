# RFC-026 · 第二轮体验报告后的修复

**Features**: F3, F5, F8, F9, F14, F19, F31, F60
**Depends on**: CR-021（对已交付 RFC-003 / 005 / 010 / 011 / 012 / 014 / 025 的修正）
**Rules**: RUL-2, RUL-20, RUL-22, RUL-23, SEC-5, SEC-6, SEC-7, UI-5, UI-6, UI-8, A11Y-5
**Complexity**: Medium

---

## 1. 摘要

`docs/experience/PLAYTEST-2026-12-15-ROUND2.md` 的 11 条问题均不改写游戏规则，
而是让界面、投影、复盘和提示词兑现已有规则（CR-021）。

## 2. 设计

- **女巫自救**：`NightAction` 的自救按钮必须同时满足解药可用、刀口存在、刀口不是自己；
  被刀的是自己时显示「女巫不能自救」，毒药和不用药仍可选。
- **投票候选**：白天投票资格由阶段和玩家是否存活决定。玩家活着、未投票且处于
  `DAY_VOTE` / `DAY_VOTE_RUNOFF` 时，`GET /api/games/:id` 直接给投票 `pending` 和
  `legalTargets`，不再等 `nextActor` 走到自己；已投仍显示 `VoteReceipt`。
  候选即时到达与界面放行分开判断。普通放逐和重投正在补听或有阻塞弹窗时保留最新资格，暂不提供可提交的选票。解除最后一项阻塞才按最新投影开放。队列为空、已静音或降级且没有弹窗时不增加等待。不改变其他并行动作与服务端期限。
- **自曝确认**：确认请求发送前取最新视图版本；失败必须保留可见错误，成功由轮询带回
  `SELF_EXPOSE` 后的状态，不再出现点完消失但记录仍在原地不动的现象。
- **复盘本地化**：视角事件用中文事件标签；推理的 `claimedRole` 用角色中文名、方向用
  中文方向词，「第 N 步」替换为发生时的「第 X 天 · 阶段」。
- **降级可解释**。依据 [CR-032](../changes/CHANGE-REQUEST-032.md) 的 D68、D69，局内提示和复盘时间线、展开说明共用同一条有权查看的记录。保留 `DEGRADED` 的可选原因、阶段和替代短句，按 RFC-010 的可信来源区分以下情况。
  - 公开发言确由系统补位时，首次展示即标明「系统代发（模型降级）」。例如「5 号这轮发言超时，系统代发，未收到本人表态」。可展开查看代发短句和发生时刻，署名归系统。投票等默认动作按实际结果说明，例如「系统按规则补票」，不写成发言，不推断意图。缺少原因写「原因未知」，旧记录无法可靠配对写「来源存疑」，不能从同文、前后位置或座号猜配。
  - 只用服务端核实并脱敏的原因写白话，如「等待超时」「服务暂时不可用」「没有收到内容」「回复格式不对」「这个动作不合规则」。只能确认取消时不推断故障或已补位。技术诊断留在服务端，未知值不照抄。私密故障的提示和详情不得超出原行动可见范围，警告的内容、计数或时机也不能让无权者推知发生了私密故障、相关座号、角色阶段、原文或选择。
  - 采用 RFC-010 的连续降级判定。一次决策最终补位只算一次，重试或重选后成功、配音失败不计模型降级。连续三次最终降级时向有权者提示一次「模型不稳定，系统已按规则补位」，成功后连续计数归零。刷新仍可看到已获授权的警告，不重复触发，不阻塞下一轮。
- **提示词**：解释警徽流是下一晚验人计划，不是身份结论；继续降低模板化，要求引用发言
  原话、人设用词差异；提示词测试断言这些约束存在。可引用的原话按 RFC-007 确定。
- **自动推进**：语音播完默认自动下一条，设置里可关；关后仍手动点击/Enter。
- **发牌等待**：确认模式后到对局首屏前显示「正在发牌…」，失败仍显示错误。
- **猎人开枪**：点目标先确认，确认才提交；取消不改状态。

## 3. 验收标准

1. 女巫刀口是自己时没有可点的自救按钮，页面说明「女巫不能自救」；毒药与不用药仍可用。
2. 3 号或 7 号在前席未投时，首帧即获得普通放逐的投票资格与全部合法候选。无阻塞即可选择或弃权。有待播语音或阻塞弹窗时不能选、投或弃权，听完或主动快进、静音并关闭弹窗后按最新资格一次放行。快进本身不发动作。重投同样处理且禁弃权。选中不发送，确认后只提交一次，成功显示回执。失去资格不提交旧选项。
3. 狼人白天确认自曝成功：留下 `SELF_EXPOSE`，白天结束；任何失败有可见错误，不静默。
4. 复盘视角不出现事件内部英文枚举；未知事件使用中文兜底。
5. 复盘推理的角色、方向为中文，「第 N 步」显示为带天数/阶段的时间线描述。
6. 局内及复盘按 §2 区分系统代发和默认动作。展开详情与时间线的动作、原因和来源一致，缺证据时明确未知或存疑，不展示原始响应、内部错误或越权信息。连续三次最终降级才警告，第四次成功后重新计数。重试成功、配音失败和重连均不多计或重复报警。
7. 系统提示词明确警徽流是验人计划，不是身份结论；有引用证据、去模板化的约束。
8. 默认语音播完自动推进下一条；关闭自动推进后需手动，设置状态可见。
9. 点确认模式后立即出现「正在发牌…」，直到对局首屏或错误。
10. 猎人开枪第一次点击只弹确认；确认才提交，取消不提交。
11. 上述回归全部补测试；全量 `typecheck`、`lint`、`format:check`、`test`、`test:e2e` 通过。

## 4. Implementation Notes

### CR-032 · 降级说明与连续警告（2026-12-23）

**Spec changed**。D68、D69 更新 AC-6，替换 CR-021 对旧记录一律解释为短句代发的兜底，纳入 C-317 的默认动作文案问题。AC-7 仍验引用证据的约束。既往评审与验证仅覆盖原规格，本次待返工和独立评审。

### CR-030 · 返工依据（2026-12-21）

D64 更新 AC-2，区分服务端首帧提供候选与玩家接手后可提交。保留 CR-021 提前获得合法候选的目的，不恢复按席位串行等待。跨阶段回看、异常回执见 RFC-035。本轮返工与计时验证见本节末尾。

### CR-021 · 既往实现（2026-12-15）

- 完成日期：2026-12-15；状态：`Implemented`（等待独立评审）。
- 女巫自救：`NightAction.tsx` 在 `killTarget === selfSeat` 时隐藏解药按钮并显示「女巫不能自救」，毒药/不用药保留。
- 白天投票：`routes/games.ts` 抽出 `playerCanCastDayVote`；`DAY_VOTE` / `DAY_VOTE_RUNOFF` 中存活未投的玩家立即拿到投票 `pending` 与 `legalTargets`，不再依赖 `nextActor`。
- 自曝：`App.tsx` 的 `expose` 先 `api.game` 重新取最新版本再提交，捕获异常并保留错误；`refresh()` 不再在每次成功轮询时清掉 `error`。这是本轮根据「确认无反应」最先能复现的错误通道：旧实现 `setError` 后立刻 `refresh()`，而 `refresh()` 无条件 `setError(null)`。
- 复盘：新增 `replay-labels.ts`（全事件中文化、未知类型「其他事件」、方向本地化）；`ReplayPage` 视角改用中文标签；`ThoughtCard` 用「第 X 天 · 阶段」替代「第 N 步」；服务端 `AI_THOUGHT.detail` 的方向也改中文；降级时间线改为白话「模型超时或调用失败，系统已用短句替代」并加可展开说明。
- 提示词：`buildSystemPrompt` 增加警徽流语义（是验人计划，不是站边/金水/身份结论）、引用原话、去模板化约束。
- 交互：`ShootInput` 两步确认；`main.tsx` 在 `?game=` / `?seed=` 启动期间先渲染「正在发牌…」，`App` 数据加载占位也改为同一句话，`Home` 的等待按钮同样是「正在发牌…」；`VoiceStage` 默认在 `speechSynthesis.speaking` 不为 true 时自动下一条，`GameMenu` 设置可关；`autoAdvance=false` 时 `onend` 和 watchdog 也不会自动切下一条。
- 验证（2026-12-15）：`pnpm typecheck`、`pnpm lint`、`pnpm format:check` 通过；`pnpm test` 111 files / 1051 tests + meta 35 tests；`pnpm test:e2e` 18 passed；`pnpm build` 通过（meta 内）。
- 文件：`src/client/App.tsx`、`src/client/main.tsx`、`src/client/replay-labels.ts`、`src/client/components/{GameMenu,NightAction,ShootInput,ThoughtCard,Timeline,VoiceStage}.tsx`、`src/client/pages/ReplayPage.tsx`、`src/server/{orchestrator,llm/prompts/base,replay/snapshot,routes/games}.ts`、对应测试与文档。
- 偏差/未完全验证：
  1. `DEGRADED` 已扩展可选 `reason`、`phase`、`fallbackText`，主要发射点带原因/省略式替代短句；旧事件没有这些字段时仍显示通用说明。不是每条降级路径都有可读原因。
  2. 白天投票的自动化测 `playerCanCastDayVote`、`defaultPendingForViewer`（actor 不是玩家时仍给 vote）和投影条件；没有真实浏览器中玩家 3/7 号首帧的 e2e。
  3. 自曝的根因按最可能路径（旧版本号 409 + 被 refresh 清掉错误）修复；未在真实 CUA 重放 G7，新增单测覆盖了「提交前取最新版本」和「错误刷新后不消失」，原有 e2e 无自曝成功路径的完整回归。
  4. 「模板化」和「警徽流误读」属于模型质量，只能保证提示词约束存在并做真实模型人工抽测；本轮没有重新跑真实模型。
  5. `autoAdvance` 用 500ms 轮询 `speechSynthesis.speaking` 兜底，不按文本长度硬切语音；关闭开关后 onend/watchdog 也不会自动走。

### Round 1 评审后的修复（2026-12-15）

- `autoAdvance=false` 时 `onend` 与 watchdog 不再自动 `setCurrent(null)`，单测补了 onend 和 60 秒延迟。
- `App` 在 `view === null` 时也渲染 `role="alert"` 错误；`api.replay` 抛错被吞掉，不会把加载错误变成白屏；`Home` 等待态改为「正在发牌…」；e2e 另外用延迟 App chunk 的路径锁住 `main.tsx` 的初始「正在发牌…」。
- `DEGRADED` 加可选字段 `reason` / `phase` / `fallbackText`，schema 同步；`buildTimeline` 展示原因和替代发言。
- 增加 `defaultPendingForViewer` 路由级 helper 测试、ReplayPage DOM 测试（视角枚举、第 N 步）、buildTimeline 降级文案测试。
- `refresh` 用 `errorAt` 保留新错误至少 3 秒后清掉旧错误，所有成功动作清 `error`；不再永久残留，也仍能看见服务端拒绝。
- Round 2 复核后：自动推进改为轮询 `speechSynthesis.speaking`；路由级 GET 测试实际跑过 `buildApp` + 停在 DAY_VOTE 的 runGame；新增设置菜单默认值/关闭的同页测试；`autoAdvance=false` 的测试现在带第二条发言，能抓住 onend/watchdog 绕过开关的回归。

### CR-030 · 放逐与重投交接（2026-12-21）

**Files changed**　分支 `codex/rfc-026-day-vote-handoff`，从已同步三项裁决的 `fd3c9f95707c66b06079e46a65f167315efa7e41` 起核对。以下只列 RFC-026 的返工。

- `src/client/App.tsx`、新增 `src/client/use-voice-handoff.ts`、`src/client/components/GameStageColumn.tsx`、`src/client/components/VoiceStage.tsx`。舞台与选票共享可播台词。首次挂载跳过历史，队列清空时记下已处理的末条序号。后续投影同时送来选票和新台词时，首帧就阻止操作，换句空隙维持阻塞。公告只从既有玩家投影提取。
- `src/client/components/GameFooter.tsx`、`src/client/components/VoteInput.tsx`。用与真人回合上报相同的阻塞条件替换可提交选票，保留回执、自曝及夜间入口。按当前资格、存活名单和初投或重投重新核对。切轮清空选择，确认或弃权等提交完成再解锁。
- `src/server/orchestrator.ts`。狼票和狼队重投在队友仍有语音时沿用原倒计时。客户端保留播放状态，单有语音时不报狼队操作被阻塞。服务端对两种狼票跳过额外的语音等待，保留真人操作放行检查与超时确认规则。等待后用已有的 `isStillTheirTurn` 再核对阶段和席位，路由已接收的旧操作不再等待失联。
- `tests/server/day-vote-visibility.test.ts`、新增 `tests/server/wolf-vote-handoff.test.ts`、`tests/client/turn-status.test.tsx`、`tests/client/app.test.tsx`、`tests/client/playtest-ui.test.tsx`、`tests/e2e/game.spec.ts`、`tests/e2e/voice.spec.ts`。增加路由、换句、资格撤回、在途连按、键盘目标、手机快进和自曝回归。原两项读屏与重投测试补齐投票资格，先确认结果再验证旧断言。
- `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-026-round2-experience-fixes.md`。更新交付状态、用例落点与实测记录。

2026-12-21 实施原计划时，发现持续播放 13 秒后，设为 3 秒的狼聊仍停在 3 秒。仅修正客户端后，狼票虽可选，上一句语音仍会让服务端等待。负责人已明确批准将狼队首投和重投的服务端等待一并纳入（C-313）。语音状态拆到单独的 Hook，避免父级等到子组件通知才知道有新台词。沿用已有服务端候选、动作、计时和角色可见性。无规则、依赖或接口变更。跨阶段回看、警下投票与网络异常时的票据核对由 RFC-035 处理。

#### 验收与回归

| AC | 实测路径与关键断言 |
|---|---|
| 1、10 | `tests/client/playtest-ui.test.tsx` 中女巫刀口为自己时无解药按钮，毒药与不用药仍在。`tests/client/shoot.test.tsx` 中猎人选中、取消均不提交，确认才开枪 |
| 2（资格） | `day-vote-visibility.test.ts` 使用真实 GET 路由，下一位为 1 号时 3 号拿到全部其他存活席位及弃权，7 号重投拿到 2、4 号。7 号 POST 后再 GET 看到本人私有回执，已投、出局或非投票阶段没有投票资格 |
| 2（交接） | `app.test.tsx` 留住两句语音。初投与重投首帧及换句时均无候选、确认、弃权或提前的 ready。快进、静音、语音失败可解除语音等待。两种关弹窗顺序均等最后一项解除。`playtest-ui.test.tsx` 核对改选、弃权、在途防重、回执、资格撤回与切轮重选 |
| 2、3（整局） | `game.spec.ts` 用 Tab 和 Enter 验证选中不提交、确认发送所选座号。`voice.spec.ts` 让播报持续到放逐，360×720 下直接检查待播提示，下一条仍无票，快进后改选再确认，只有一次 VOTE 且返回本人 VOTE_CAST。另一局在同一等待点确认自曝，返回 SELF_EXPOSE、进入第 2 夜观战且无 VOTE。`shoot.test.tsx` 另验版本更新与失败提示。|
| 2（独立计时） | `turn-status.test.tsx` 中狼聊、首投和重投持续播报时从 8 秒走到 7 秒，没有再次报 blocked。`wolf-vote-handoff.test.ts` 使用真实输入通道与可控时钟，两种狼票均等弹窗解除，第 5 秒仍有语音心跳，第 5,999 毫秒尚未投，第 6,000 毫秒按原规则弃权或投并列者。白天放逐仍等播放结束。`wolf-chat-room.test.ts` 验证超时确认暂选。`voice.spec.ts` 在 3 秒狼聊、3 秒狼票局只暂选不确认，播放中从轮询收到 1 号 WOLF_VOTE_CONFIRMED |
| 4、5、6 | `tests/client/replay-i18n.test.tsx` 核对事件、身份、方向、日期及旧事件兜底，检查可展开降级说明。`tests/server/replay.test.ts` 核对原因及替代发言 |
| 7、8 | `tests/server/llm/prompts.test.ts` 核对警徽流为验人计划、引用证据与减少套话。`tests/client/voice-stage.test.tsx` 对照自动推进和手动停留。`playtest-ui.test.tsx` 检查设置开关 |
| 9 | `game.spec.ts` 分别延迟对局 GET 和 App 脚本，两次都能在加载完成前读到「正在发牌…」。首次失败的错误由 `playtest-ui.test.tsx` 验证 |
| 11 | 下方为隔离工作树的命令及输出摘录。脚本 AI 与可控语音覆盖浏览器时序。没有调用真实付费模型与配音，未验证生成话术的自然度、真机或系统语音听感 |

#### 复现与验证输出

修复前，`pnpm exec vitest run --project client tests/client/app.test.tsx tests/client/playtest-ui.test.tsx -t "RFC-026" --maxWorkers=1` 得到 `10 failed | 3 passed | 12 skipped (25)`，包含先报 ready 后报 blocked 的错误次序。`pnpm test:e2e tests/e2e/voice.spec.ts --project=chromium --grep RFC-026` 在仍有待播时得到 `14 × locator resolved to 8 elements`。首次扩大定向范围时，两条旧用例假设结果未关也可投，按新规则补测关闭前后再重跑。

新增计时回归在修正前得到 `3 failed | 3 skipped (6)`，错误上报顺序为 `['ready', 'blocked']`。仅修正客户端后，`tests/server/wolf-vote-handoff.test.ts` 中狼票首投和重投仍在等音频，`2 failed | 1 passed (3)`，输入读取次数为 0。浏览器暂选后 8 秒仍没有超时确认回执。修正这处等待后，浏览器回归曾有 5 项在等发言输入框时超过 45 秒，29 项通过。Chrome 使用系统语音时，路由在第 4.54 秒已接到不上警，第 4.63 秒语音结束，服务端仍等旧回合的信号，第 19.47 秒才继续，发言框第 48.05 秒出现。先听完再操作的对照局第 33.68 秒出现。用可控时钟重现选择已被路由接收，播完后 200 毫秒仍未退出旧回合的问题，随后补上放行前的核对。没有放宽测试超时或修改通用过场助手。

补测资格时一度将单独缺少 `pending` 视为撤回。核对 C-306 和 RFC-035 §2 后，按存活、实际合法名单和本人回执判断。名单撤回清空目标，名单再次完整时即使没有轮次提示也能选。服务端路由仍须按 AC-2 同时下发 `pending` 和合法目标。旧回合等待和合法名单两项定向复现均由失败转为通过。最后一轮执行下列检查，均退出 0。

Windows，Node v22.24.0，pnpm 10.33.0，依赖用 `pnpm install --offline --frozen-lockfile` 安装。验证进程使用 `HOWL_PYTHON=$env:APPDATA\uv\python\cpython-3.12.16-windows-x86_64-none\python.exe` 和 FFmpeg / FFprobe 9.0.2（本轮复核期间可在进程的 PATH 前加 `$env:TEMP\howl-026-av-9.0.2-b449`）。未改系统配置。

```text
$ pnpm exec vitest run --project client --project unit tests/server/wolf-vote-handoff.test.ts tests/client/playtest-ui.test.tsx -t "合法名单|失效回合" --maxWorkers=1
 Test Files  2 passed (2)
      Tests  2 passed | 13 skipped (15)
$ pnpm exec vitest run --project unit tests/server/wolf-vote-handoff.test.ts --maxWorkers=1
 Test Files  1 passed (1)
      Tests  4 passed (4)
$ pnpm exec vitest run --project unit tests/server/day-vote-visibility.test.ts tests/server/wolf-chat-room.test.ts tests/server/turn-gate.test.ts tests/server/voice-gate.test.ts tests/server/voice-wait-placement.test.ts tests/server/orchestrator-full.test.ts --maxWorkers=1
 Test Files  6 passed (6)
      Tests  29 passed (29)
$ pnpm exec vitest run --project client tests/client/app.test.tsx tests/client/playtest-ui.test.tsx tests/client/turn-status.test.tsx tests/client/voice-stage.test.tsx tests/client/shoot.test.tsx tests/client/sheriff.test.tsx tests/client/galgame-stage.test.tsx tests/client/target-picker.test.tsx --maxWorkers=2
 Test Files  8 passed (8)
      Tests  103 passed (103)
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
$ pnpm lint
> eslint .
$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
$ pnpm test
 Test Files  150 passed (150)
      Tests  1455 passed (1455)
 Test Files  9 passed (9)
      Tests  70 passed (70)
$ pnpm build
vite v8.3.8 building client environment for production...
✓ built in 211ms
vite v8.3.8 building ssr environment for production...
✓ built in 89ms
$ pnpm test:perf
  3 passed (3.8s)
$ pnpm test:e2e
  ok 28 [chromium] › tests\e2e\voice.spec.ts:180:1 › RFC-026 · 手机到投票时仍有发言，快进只放行，改选并确认才投一票 (10.6s)
  ok 29 [chromium] › tests\e2e\voice.spec.ts:207:1 › RFC-026 · 等待播报时狼人仍可确认自曝，白天结束且没有代投 (9.3s)
  ok 30 [chromium] › tests\e2e\voice.spec.ts:225:1 › RFC-026 · 只听不点，狼队讨论照常到期，原话仍在播时可以选刀口 (6.9s)
  34 passed (8.2m)
```

上述 `pnpm test` 生成的覆盖率摘要为引擎行 1,125/1,165（96.56%），分支 884/996（88.75%）。另用生产构建在 Chrome、Firefox 和 WebKit 各跑一局种子 13，复用可控语音。到放逐时保持播报，分别检查 360×720、390×844 和 1366×768 的视口与祖先裁剪交集。三种浏览器的 360×720 立绘可见高度均为 98px，发声者、正文、四个控制键和等待文字均完整，快进前 0 个候选。快进后 8 个候选和两个操作按钮可见、中心可命中，无页面横滚。每局只在确认后收到一次 HTTP 200 及本人投给 3 号的回执。

### 第四轮评审后的修复（2026-12-21）

**Files changed**　分支 `codex/rfc-026-day-vote-handoff`，返工基线 `c727418`。在上一版 `4be34b7` 上先同步了自动化测试的准备步骤。负责人另行批准 C-314 至 C-316 三项返工。玩法、模型、角色视野、玩家可用时长和离线兜底均保持原值。

- `src/client/game-state.ts` 以最近一次天亮或放逐唱票为界，只认界内本人的私有投票回执。即使昨天因他人自曝没有唱票，今天仍能操作。
- `src/client/use-game-session.ts` 与 `src/client/api.ts` 在提交前复核身份、存活和所处阶段，回包只认本局、本次版本范围内、本人的有效自曝事件。服务端在 HTTP 200 中拒绝也会给出中文反馈并刷新。仅处理自曝的特殊回执。
- `src/server/orchestrator.ts`、`src/server/channels/turn.ts`、`src/server/channels/voice.ts` 在播报和就绪两段等待中依天数、阶段与行动席位复核当前回合。过期立即退出本次等待，保留下一轮的播报和计时状态。不会把同阶段暂选刀口当成回合结束。
- 新增 `tests/fixtures/day-vote.ts`、`tests/client/expired-day-vote.test.tsx`、`tests/server/expired-turn.test.ts`。扩充 `tests/client/api.test.ts` 和 `tests/server/turn-gate.test.ts`。计时用例使用可控时钟，逐毫秒检查暂停、续计和刷新。
- `TEST-STRATEGY.md`、`RFCS.md`、本文件记录 AC-2、AC-3 增量验证及状态。保留评审者在 `reviews/REVIEW-RFC-026.md`、`RFCS.md` 写入的第四轮原文。

#### 实测与反例

真实路由和客户端联测覆盖前一天被自曝取消的放逐、次日新投与弃权入口、确认前入夜、已提交后被拒。服务端验证播报先到、就绪先到、旧输入不再读取及下一轮正常倒计时。改动前新增回归有 11 项失败，补测仅有私有事件时再现 1 项失败。修复后相关 15 份测试 119 项通过。在隔离副本依次移除跨日边界、跳过提交前复查、只看 HTTP 状态、放过旧事件、略过就绪复查、清空下一回合语音、略过播报复查、改坏暂停续计。8 次均在对应断言失败，恢复前后基线 33/33。

Windows 本地构建与实跑摘录。格式首轮提示客户端文件，整理后重跑通过。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
$ pnpm lint
> eslint .
$ pnpm format:check
All matched files use Prettier code style!
$ pnpm test
 Test Files  152 passed (152)
      Tests  1468 passed (1468)
 Test Files  9 passed (9)
      Tests  70 passed (70)
$ pnpm build
✓ built in 237ms
✓ built in 106ms
$ pnpm test:perf
  3 passed (4.0s)
$ pnpm test:e2e
  ok  1 [chromium] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (44.2s)
  ok 31 [firefox] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (50.6s)
  ok 33 [webkit] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (15.0s)
  34 passed (4.5m)
$ pnpm test:e2e
  ok  1 [chromium] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (44.4s)
  ok 31 [firefox] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (50.8s)
  ok 33 [webkit] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (11.5s)
  34 passed (4.4m)
$ node scripts/verify-skills.mjs
OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过
$ node scripts/trace-check.mjs .
  0 failure(s), 15 warning(s)
```

引擎行覆盖率 96.56%，分支 88.75%。脚本自对局完成 100/100。两轮浏览器测试基于改动树 `52052a9` 的隔离副本，含真实浏览器的主路径和语音专项。之前原生 Chrome 曾在 1 号投警下票后等了 14.825 秒才轮到下一席。修复后对应两次间隔为 36 毫秒和 51 毫秒。 生产构建补跑 Chrome 投票与语音 13/13，另用可控语音在 Chrome、Firefox、WebKit 验证 360×720、390×844、1366×768 三种视口。播报时无候选，快进后有 8 位候选，改选不提交，确认后只有一张投给 3 号的回执。未验证真机、系统读屏听感或付费模型。第四轮 C-317 的降级说明覆盖缺口仍单列在索引中，本轮没有扩展该项文案。

### 补位提示与实际动作（2026-12-26，CR-032）

负责人批准 Star 方案 D。工作分支 `codex/five-role-playtest-plan`，基线 `6a946ca`。按 D68、D69 和索引 §8.201 处理旧口径。

- **AC-6**。上警超时第一次即说明系统按规则不上警，第三次显示一次「模型不稳定，系统已按规则补位」。详情取已获权投影和未追上的流公告，同一序号折叠，遗言按关联原事件显示日期。可展开或按 Esc 收起。投票等动作不当作发言。时间线按结构化记录展开，不从中文字样推断。旧格式保留原文，缺少依据明示动作和原因未知。服务端计数、取消及重连见 RFC-010 §8.25。
- **AC-7**。保留原系统提示词及证据引用、降低模板化和警徽流验人计划约束，定向运行 `tests/server/llm/prompts.test.ts`。其余原交接、语音和确认行为由同版完整验收覆盖。
- **测试整合**。主管把分工清单以外的浏览器旧文案断言改为核对新警告恰好一次，并增加旧短句文案不能出现的反例，保留两次失败不警告、逐席标记、短屏焦点和操作检查。360×320 同时展开双频道、补位和同步提示时，实测 37 像素的记录栏会裁掉首条正文。仅在矮窄窗口收紧空白，保留键盘焦点和状态提示。无玩法、权限、倒计时或语音时序变更。

**本轮文件**（同批维护本节和索引，共用数据与流文件见 010）

- `src/client/App.tsx`、`src/client/app-helpers.ts`、`src/client/components/StatusBar.tsx`、`src/client/components/Timeline.tsx`、`src/client/degradation.ts`、`src/client/styles/journal.css`
- `tests/client/app.test.tsx`、`tests/client/replay-i18n.test.tsx`、`tests/client/speech-lines.test.ts`、`tests/e2e/fallback-notice.ts`

**同版实跑记录**（010、013、026 共用，独立评审另跑）

- 合并初验 19 个文件 332 过、1 败。旧测试要求代发拥有本人证据。保留损坏引用反例并改按 D68 断言。初次全量 663 过、1 败，暴露舞台夹具用版本 10 接收草稿 2。第二次全量单元 1733 过、1 败，按本局投影状态在来源解析前隔离他局记录。定向复验 `21 passed (21)`、`360 passed (360)`。
- 首次完整 Chrome 141 过、4 败。三项夹具错误地用座号当流序号，另有 360×320 下首行被裁切。修正后矮屏样例通过，样式兼容检查仍拦截了不兼容选择器。改用页面属性后，重新核验组件及兼容性 `29 passed (29)`、原四项与超时相邻路径 `5 passed (29.0s)`。
- 最终 `pnpm verify` 退出 0。客户端 `664 passed (664)`，单元 `1734 passed (1734)`，工程检查 `90 passed (90)`。类型、静态、格式、生产构建与产物检查通过。引擎语句 96.55%，分支 89.71%，函数 100%，行 96.88%。本机 Chrome 首屏 `3 passed`，完整端到端 `145 passed (3.9m)`，含短屏按键与语音专项。单独用本地合成记录在 360×640、568×320、1440×900 查看首次上警超时及三次警告，菜单可点，无横向溢出。
- `HOWL_FAKE_AI=1` 下 `pnpm selfplay --games=10 --seed=42` 使用独立输出目录，10 局完成，失败 0。真实模型和云配音未调用。010 AC-1、3 的真实 p95 仍为 `unverified`，需另获真实调用授权后按 M-2 在同局连续至少 30 次发言采样。未实测其他浏览器或物理手机。

### 第六轮后的故障提示与诊断保护（2026-12-27，C-475 至 C-477）

在 `codex/five-role-playtest-plan` 的 `799a09e` 上按索引 §8.216 返工。AC-6 沿用 D69。空回复、格式错误、服务错误与缺少证据分别处理，玩家只收到白名单分类。补快照期间发生的第三次连续失败可在原局恢复提醒，成功采纳后重新计数。未获权的夜间故障不进入提醒或公开记录。保留原玩法、时限与语音设置。

共享文件和实跑结果见 [010 §8.26](RFC-010-streaming-thinking-indicator-and-degrade.md#826-重说撤销连续提醒与旧记录2026-12-27c-473-至-c-477)。本轮覆盖普通读取、动作回执、冷开、续传、实时、断线交接、逐席回看和复盘。

### 第七轮后的跨夜提示和狼聊原因（2026-12-27）

按索引 §8.217 C-479、C-480 修正 AC-6。在原有可见范围内，猎人默认不开枪和警长默认撕徽的提示归属原动作日期，首夜私密补位不外显。狼聊动作不合规则、空答、超时和取消分开核对，真实失败后按原规则继续。重启仍只处理没听过的消息，截止前的有效决定予以保留。原玩法和语音设置不变。

分支、基线、文件及实跑证据见 [010 §8.27](RFC-010-streaming-thinking-indicator-and-degrade.md#827-断线重说与狼聊故障2026-12-27) 和 [013 §8.14](RFC-013-event-panel-spectator-and-truth-view.md#814-枪权与警徽转夜2026-12-27)。

### 第八轮后的超时恢复和首夜提示（2026-12-27）

按索引 §8.218 C-482、C-485 复核 AC-6。狼聊回复已返回却在写入前中断的，恢复时按原期限处理，超时后让有权玩家在提示、计数及复盘查到同一项。已准备队友过期的补充发言不触发系统代发。第一条狼聊事件就是补位时，有开局依据即可显示第 1 夜。非狼席看不到这条私密提示。原时限和角色权限保持不变。

分支、文件和实跑证据见 [010 §8.28](RFC-010-streaming-thinking-indicator-and-degrade.md#828-中断时保留原时限与终稿2026-12-27)。

### 第九轮后的代发原因（2026-12-27）

按索引 §8.219 C-489 复核 AC-6。两次动作不合规则、两次回复格式不符，都在系统代发前中断并分别于 3999、4000、4001 毫秒重进。局内说明、服务端记录和复盘保留已知失败原因，真实的等待超时仍按超时处理。断线不延长原时限或增加模型调用预算。

分支、完整文件列表和实跑证据见 [010 §8.29](RFC-010-streaming-thinking-indicator-and-degrade.md#829-同局中断前后的决定与终稿2026-12-27)。

### 第十轮后的故障说明与连续提醒（2026-12-27）

按索引 §8.220 C-491 复核 AC-6。系统代发已生效时一并保存原始原因与降级记录，按原序号关联原句。上警连续三次默认动作仍可提示，中间有一次成功则从下一次失败重新计数。不会给已提交但没有保存理由的发言补写动机。分支、文件和验证结果见 [010 §8.30](RFC-010-streaming-thinking-indicator-and-degrade.md#830-中断后的狼队准备和降级记录2026-12-27)。

### 第十一轮后的故障提示与准备（2026-12-27）

按索引 §8.221 复核 AC-6。狼队表示准备不会让之前的讨论超时消失，玩家发了新消息仍能继续讨论。并行上警两人失败后一人主动取消，不触发第三次连续降级。C-492、C-493 和 C-494 的触发条件、同版范围和验证见 [010 §8.31](RFC-010-streaming-thinking-indicator-and-degrade.md#831-玩家先准备与并行取消2026-12-27)。

### 第十二轮后的狼聊交付与到期提示（2026-12-27）

按索引 §8.222 复核 AC-6。狼队玩家在等待期间只按准备，恢复时不会把同一问题问两遍。已经到期的旧回答在玩家发新话后仍有一次超时提示和复盘记录，保留玩家重新讨论的机会。条件及同版验证见 [010 §8.32](RFC-010-streaming-thinking-indicator-and-degrade.md#832-准备期间的最终意见与已到期的回复2026-12-27)。

### 第十三轮后的旧局代发提示（2026-12-27）

AC-6，C-497、498。先报故障再发出的旧短句也能保留已经核实的关联。缺少证据只提示存疑和已知信息。实施范围与同版验收见 [010 §8.33](RFC-010-streaming-thinking-indicator-and-degrade.md#833-旧版先报降级再发言的复盘凭据2026-12-27)。

### CR-032 · 隐藏事件与旧发言回查（2026-12-27）

视角摘要以授权投影提供的关联为准。复盘核对中间事件是否均为其他席位故障，不公开其内容。原席位、日期、阶段、同文与指针矛盾仍按存疑处理。测试和本轮整套验证见 RFC-010 同批记录。
