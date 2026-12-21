# RFC-026 · 第二轮体验报告后的修复

**Features**: F3, F5, F8, F9, F14, F19, F31, F60
**Depends on**: CR-021（对已交付 RFC-003 / 005 / 010 / 011 / 012 / 014 / 025 的修正）
**Rules**: RUL-2, RUL-20, RUL-22, RUL-23, UI-6, A11Y-5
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
- **降级可解释**：`DEGRADED` 允许携带可选原因、阶段与替代短句；旧记录没有这些字段时
  用「模型超时或调用失败，系统用短句代替」的通用说明。复盘显示白话理由和可展开详情。
- **提示词**：解释警徽流是下一晚验人计划，不是身份结论；继续降低模板化，要求引用发言
  原话、人设用词差异；提示词测试断言这些约束存在。
- **自动推进**：语音播完默认自动下一条，设置里可关；关后仍手动点击/Enter。
- **发牌等待**：确认模式后到对局首屏前显示「正在发牌…」，失败仍显示错误。
- **猎人开枪**：点目标先确认，确认才提交；取消不改状态。

## 3. 验收标准

1. 女巫刀口是自己时没有可点的自救按钮，页面说明「女巫不能自救」；毒药与不用药仍可用。
2. 3 号或 7 号在前席未投时，首帧即获得普通放逐的投票资格与全部合法候选。无阻塞即可选择或弃权。有待播语音或阻塞弹窗时不能选、投或弃权，听完或主动快进、静音并关闭弹窗后按最新资格一次放行。快进本身不发动作。重投同样处理且禁弃权。选中不发送，确认后只提交一次，成功显示回执。失去资格不提交旧选项。
3. 狼人白天确认自曝成功：留下 `SELF_EXPOSE`，白天结束；任何失败有可见错误，不静默。
4. 复盘视角不出现事件内部英文枚举；未知事件使用中文兜底。
5. 复盘推理的角色、方向为中文，「第 N 步」显示为带天数/阶段的时间线描述。
6. 复盘「降级」有白话解释与可展开的原因；旧事件无原因时使用通用说明。
7. 系统提示词明确警徽流是验人计划，不是身份结论；有引用证据、去模板化的约束。
8. 默认语音播完自动推进下一条；关闭自动推进后需手动，设置状态可见。
9. 点确认模式后立即出现「正在发牌…」，直到对局首屏或错误。
10. 猎人开枪第一次点击只弹确认；确认才提交，取消不提交。
11. 上述回归全部补测试；全量 `typecheck`、`lint`、`format:check`、`test`、`test:e2e` 通过。

## 4. Implementation Notes

### CR-030 · 待返工（2026-12-21）

**Spec changed**。D64 更新 AC-2，区分服务端首帧提供候选与玩家接手后可提交。保留 CR-021 提前获得合法候选的目的，不恢复按席位串行等待。仅改变放逐与重投的界面约束，沿用现有语音和结果阻塞信号。跨阶段回看、异常回执见 RFC-035。下文为既往实现记录。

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
