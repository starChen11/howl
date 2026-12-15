# RFC-026 · 第二轮体验报告后的修复

**Features**: F3, F5, F8, F9, F14, F19, F31, F60
**Depends on**: CR-021（对已交付 RFC-003 / 005 / 010 / 011 / 012 / 014 / 025 的修正）
**Rules**: RUL-22, RUL-23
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
2. 玩家 3/7 号进入 `DAY_VOTE` 且前面玩家尚未投票时，首帧即有全部合法候选和弃权；
   投后立即可见回执。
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

- 完成日期：2026-12-15；状态：`Implemented`（等待独立评审）。
- 女巫自救：`NightAction.tsx` 在 `killTarget === selfSeat` 时隐藏解药按钮并显示「女巫不能自救」，毒药/不用药保留。
- 白天投票：`routes/games.ts` 抽出 `playerCanCastDayVote`；`DAY_VOTE` / `DAY_VOTE_RUNOFF` 中存活未投的玩家立即拿到投票 `pending` 与 `legalTargets`，不再依赖 `nextActor`。
- 自曝：`App.tsx` 的 `expose` 先 `api.game` 重新取最新版本再提交，捕获异常并保留错误；`refresh()` 不再在每次成功轮询时清掉 `error`。这是本轮根据「确认无反应」最先能复现的错误通道：旧实现 `setError` 后立刻 `refresh()`，而 `refresh()` 无条件 `setError(null)`。
- 复盘：新增 `replay-labels.ts`（全事件中文化、未知类型「其他事件」、方向本地化）；`ReplayPage` 视角改用中文标签；`ThoughtCard` 用「第 X 天 · 阶段」替代「第 N 步」；服务端 `AI_THOUGHT.detail` 的方向也改中文；降级时间线改为白话「模型超时或调用失败，系统已用短句替代」并加可展开说明。
- 提示词：`buildSystemPrompt` 增加警徽流语义（是验人计划，不是站边/金水/身份结论）、引用原话、去模板化约束。
- 交互：`ShootInput` 两步确认；`main.tsx` 在 `?game=` / `?seed=` 启动期间先渲染「正在发牌…」，`App` 数据加载占位也改为同一句话；`VoiceStage` 默认按文本长度自动下一条，`GameMenu` 设置可关；`autoAdvance` 默认 true。
- 验证（2026-12-15）：`pnpm typecheck`、`pnpm lint`、`pnpm format:check` 通过；`pnpm test` 111 files / 1046 tests + meta 35 tests；`pnpm test:e2e` 17 passed；`pnpm build` 通过（meta 内）。
- 文件：`src/client/App.tsx`、`src/client/main.tsx`、`src/client/replay-labels.ts`、`src/client/components/{GameMenu,NightAction,ShootInput,ThoughtCard,Timeline,VoiceStage}.tsx`、`src/client/pages/ReplayPage.tsx`、`src/server/{orchestrator,llm/prompts/base,replay/snapshot,routes/games}.ts`、对应测试与文档。
- 偏差/未完全验证：
  1. 没有改 `DEGRADED` 事件 payload（没有新增具体原因字段）；现有事件只有 `{seat}`，所以复盘统一用「模型超时或调用失败」白话通用说明。报告里的「原始短句」仍无法还原。
  2. 白天投票的自动化只测 `playerCanCastDayVote` helper 和投影条件，未用真实浏览器验证玩家 3/7 号首帧；类型检查覆盖了路由调用接线。
  3. 自曝的根因按最可能路径（旧版本号 409 + 被 refresh 清掉错误）修复；未在真实 CUA 重放 G7，新增单测覆盖了「提交前取最新版本」和「错误刷新后不消失」，原有 e2e 无自曝成功路径的完整回归。
  4. 「模板化」和「警徽流误读」属于模型质量，只能保证提示词约束存在并做真实模型人工抽测；本轮没有重新跑真实模型。
  5. `autoAdvance` 的语音兜底按文本长度 2s + 60ms/字（4–20 秒）自动推进，非严格等待语音 onend；关闭开关时仍保留旧 watchdog。
