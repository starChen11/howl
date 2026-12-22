# RFC-012 · 对局界面、新手引导与响应式

**Features**: F24, F26, F30, F40, F62
**Depends on**: RFC-011
**Rules**: ARCH-9, SEC-5, UI-1, UI-2, UI-3, UI-4, UI-5, UI-6, UI-7, A11Y-1, A11Y-2, A11Y-3, A11Y-4, A11Y-5, RUL-14, RUL-15, RUL-16, RUL-17, RUL-18, RUL-19, RUL-20, RUL-21, RUL-22, RUL-23
> 关联需求：NFR-6、NFR-11
**Complexity**: Medium

---

## 1. 摘要

把 RFC-011 的接口层组装成**一个能看的对局界面**，并补上新手真正需要的东西：身份说明、术语解释、发言提示；无障碍与响应式同时是硬要求。

现行界面承接了 RFC-018 / 019 / 020 / 022 / 024 / 025 与 CR-020 / CR-021 的 delta：共享契约是 **27 个 phase / 18 类 action / 39 类 event**；倒计时由服务端权威给出（RUL-17：狼队讨论 100 秒、狼队投票 20 秒、其余 120 秒，全部可配）；真人回合先后经过 `VoiceGate` / `TurnGate` 门闸（RUL-20 ~ RUL-23）；狼队聊天室（RUL-14）、狼队自由确认投票（RUL-15）、警长竞选与警徽（RUL-18）、首夜与放逐遗言（RUL-19）、Galgame 语音舞台 `VoiceStage`、关键结果弹窗 `ResultModal` 与 ESC 设置菜单都是现行界面的一部分。`UI-1` ~ `UI-5` 与 A11Y-1 ~ 4 全程适用。

## 2. 技术方案

### 2.1 页面结构

单页应用（`src/client/App.tsx`）分常驻状态、正文和当前行动。允许行动在主区原位切换，避免高底栏挤掉正在听的内容。

| 区域 | 内容 |
|---|---|
| 顶部状态条 `StatusBar` + 常驻 9 席位阵 `SeatRoster` | 第 N 天 / 第 N 夜、阶段、存活人数、当前发言者（遗言时为「N 号遗言」）、警长 / 警徽（1.5 票）、AI 模式、移动端「我的身份」展开键与 `role="timer"` 倒计时；下方常驻 9 人原创萌系角色席位阵（≥1024px 单排 9 卡片，<1024px 紧凑横滑头像条，RFC-033 演进） |
| 桌面主区 `app__main` | 两栏承载人物与台词、可查信息。保留身份卡、菜单和发言记录入口。侧栏不绑定列序或固定宽度，观星室布局由 RFC-036 细化 |
| 主区（<1024px） | 单列：顶栏紧缩展示并可展开身份卡，下方常驻 9 席位阵、菜单入口、中央舞台（`VoiceStage` / `GalgameStage`）与发言流；ESC 菜单的「席位」tab 同步保留只读 `SeatGrid` |
| ESC 菜单 `GameMenu` | `role="dialog" aria-modal="true"`：帮助（`OnboardingHints`）、席位、公开事件、记事板、设置；打开后初始焦点在对话框内，Tab / Shift+Tab 焦点陷阱，Escape 关闭并还焦点给打开按钮 |
| 操作区 `app__footer` | `SpeechInput` / `VoteInput` / `NightAction` / `ShootInput` / `SheriffPanel` / `SelfExposeButton` / 观战真相视图按钮等玩家操作，以及 RUL-22 的结算状态 |
| 弹窗 | `ResultModal`（`role="alertdialog"`，只读公开结果）、`GameMenu` |

### 2.2 新手引导（F24）

三件套，互不依赖：

1. **身份卡说明**：`IdCard` 展示技能、目标、剩余次数（在页首侧栏；详见 RFC-011）。
2. **术语提示**：任何术语（刀、验、放逐、悍跳、自曝、屠边、屠城、垫飞）出现时，悬停 / 键盘聚焦 / 触屏点击显示解释；术语与解释全部取自 `src/shared/terms.ts`（UI-2），用 `aria-describedby` + `role="tooltip"`，不用 `title`。
3. **发言引导**：轮到玩家发言 / 遗言时，输入框上方显示提示语（例如「你可以说说：你怀疑谁、为什么」）；提示**不代填**。

引导（`OnboardingHints`）放在菜单「帮助」tab，可关闭；关闭后写入 `localStorage`（`howl.onboarding.dismissed`），刷新不再出现。

### 2.3 发言顺序可视化（F26）

- 当前发言者高亮（`aria-pressed`）；未发言、已发言、已出局均有文字（不只靠颜色）；已出局者置灰并标注；
- 警长 / 警上 / 警下 / 已退水也有文字标签（RFC-022）；
- 席位列表（`SeatGrid`）由菜单「席位」tab 打开；数据来自 `buildBoard()` 对投影与公开事件的推导，不得在前端另算一份；跨天只取最近一次 `DAY_STARTED` 之后的发言。

### 2.4 响应式（F40）

两档断点：

- `< 1024px` 为单列。顶部保留模式、警徽状态和身份卡入口。记录可展开。360px 无整页横滚，输入区不得遮住轮次、倒计时与当前发言。
- `>= 1024px` 为两栏。上方贯穿九席，手动查资料不遮住主要操作。保留可见的本人身份、技能状态与完整卡片入口，菜单不限定在左侧。

### 2.5 无障碍（F30）与 UI-5

- 全部交互可用键盘完成（A11Y-1）；焦点可见（A11Y-2），不得 `outline: none` 且无替代；
- 倒计时、阵营、存活状态都有文字表达（A11Y-3）；
- 使用 `main` / `ul` / `button` 等语义标签（A11Y-4）；
- 读屏区报告本人身份、当前阶段与轮次，并在积压时区分正在听谁。按事件切换播报，不逐字逐秒更新。结果弹窗遵守 A11Y-5。
- `GameMenu` 的 `role="dialog" aria-modal="true"` 打开后聚焦到对话框本身（`tabIndex=-1`），Tab 在对话框内循环，关闭后把焦点还给打开按钮；
- `UI-5`：降级 / 超时必须有可见提示——committed `DEGRADED` 与 live `degraded` 的发言行显示「（模型降级）」，连续 3 次显示系统补位警告，不静默跳过。

### 2.6 服务端权威计时与门闸

- **计时（RUL-17）**：`src/server/config/phase-timers.ts` 的 `PhaseTimers` 是唯一来源；默认狼队讨论 100 秒、狼队投票 20 秒，其余（预言家、女巫、猎人开枪、白天发言、PK 发言、白天投票 / 重投、警长竞选全部相位、遗言）均 120 秒，全部可用 `HOWL_*_MS` 覆盖。`GET /api/games/:id` 的 `timer`（`totalSeconds` / `remainingSeconds` / `phase` / `startedAt`）与 `GET /api/games/:id/timer` 同口径；自动结算相位没有 timer；过期返回 410。旧 60 秒固定值与 `?fast=1` 已由 RUL-17 取代。
- **`TurnGate`（RUL-23）**：真人回合在 `input.read` 之前等 `VoiceGate.waitForPlayback()`，再等 `TurnGate.waitForReady(turnKey(phase, day, seat))`。客户端在关键结果弹窗还开着 / 语音舞台正在播报时调 `api.turnStatus(gameId, 'blocked')`（`POST /api/games/:id/turn`），恢复可操作后报 `ready`；blocked 每 5 秒心跳，连续 15 秒无心跳（或从未上报的初始 1 秒）自动放行。放行点由 `startedAtFor` 记住，刷新不回满；开始计时后 blocked → `HttpInputChannel.pause()`、ready → `resume()`。
- **`VoiceGate`（RUL-20 / RUL-21）**：只拦真人回合；`playing` 心跳（每 5 秒）、`played` / `off` 放行；15 秒无心跳自动放行；关闭 / 不支持 / 播放失败立即 `off`。`VoiceStage` 是按 `seq` 排序的 Galgame 台词队列：点击 / Enter / 空格推进下一条，队列空发 `played`；只播 `publicEvents` 与本人可见事件；`autoAdvance` 默认开启，设置可关。
- 客户端 `App.tsx` 的 `useEffect` 以 `blockingOpen || voiceActive ? 'blocked' : 'ready'` 调 `api.turnStatus`；这是 RUL-23 的客户端一半（AC-19 专门锁）。

### 2.7 夜间聊天室与自由投票（RUL-14 / RUL-15）

- `NIGHT_WOLF_CHAT`：默认 100 秒；存活狼可连续发任意多条 `WOLF_CHAT`；界面显示 `已准备 x/y`，准备门槛普通 30 秒 / 脚本替身局 5 秒（`App.tsx` 按 `ai.mode === 'scripted'` 取 5，不是 URL 参数）；全员准备立即进狼队投票，到点未准备者视为准备。
- 空 `WOLF_CHAT`：`POST /api/games/:id/actions` 返回 **`400 EMPTY_WOLF_CHAT`**，不能当成准备或跳过。
- `NIGHT_WOLVES` / `NIGHT_WOLF_RUNOFF`：自由投票（`WOLF_VOTE`），选择后确认（`confirmed`）才计数，确认后锁定；全员确认立即结算；到点未确认者自动确认当前选择（没有选择则弃权），重投不能弃权。界面区分未确认意向 / 已确认，显示实时票型；只给当前玩家可选的合法目标。
- 当晚历史的狼聊在白天仍可回看（狼队档案），但准备状态与票型只算本夜。

### 2.8 警长、遗言与关键结果（RUL-18 / RUL-19）

- **警长**：`DAY_SHERIFF_SIGNUP` / `SPEECH` / `WITHDRAW` / `VOTE` / `PK` / `RUNOFF` / `RESULT`、`DAY_BADGE_TRANSFER`、`DAY_SHERIFF_ORDER`、`DAY_SHERIFF_FINAL_SPEECH` 的界面对话与动作接线；1.5 票；警长决定发言顺序并最后发言；警徽移交 / 撕徽。
- **遗言**：首夜全部死者按座位升序、白天被放逐者发表遗言；每人 120 秒（`HOWL_LAST_WORDS_MS` 可覆盖）；首夜猎人先遗言、再 `NIGHT_HUNTER_SHOOT` / `DAY_HUNTER_SHOOT`；死者本人仍可输入 / 跳过，界面显示遗言进度。
- **关键结果弹窗**只从 `publicEvents` 读取天亮公布、放逐、猎人开枪、自曝等公开结果，使用 `role="alertdialog"`。夜间死亡、查验和狼票等私有结果不弹。入夜提示 2 秒后自动收起。局中需确认的结果只接受「知道了」或 Escape，遮罩点击无效。等待终局快照时可先显示公开胜负，快照到达即由九人翻牌谢幕接管（FR-53、F68、RFC-034 AC-1、C-334）。真人回合有关键结果遮挡时，App 的 `turnStatus` 报 blocked。

### 2.9 设置与体验回归（CR-020 / CR-021）

ESC 菜单的「设置」有语音播报与「语音播完后自动下一条」开关（`autoAdvance` 默认 true，传给 `VoiceStage`）；`voiceOn` 关闭后不渲染 `VoiceStage`。CR-020 / 021 还交付了：首页 / 顶栏的 AI 模式卡（真实模型名 / 离线演示）、投票成功回执、第 1 天竞选发言标签、发言流只在底部时跟随并显示「有新发言」、倒计时归零的计票 / 结算中与「刷新状态」、死因中文化与系统补位记录、女巫自救隐藏、猎人二次确认、确认模式后的「正在发牌…」。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/client/App.tsx` | 整页装配：投影轮询、SSE、`VoiceStage`、TurnGate 接线、ESC 菜单 |
| `src/client/components/{StatusBar,IdCard,SeatGrid,SpeechFeed,SpeechInput,TermHint,OnboardingHints}.tsx` | RFC-012 核心部件 |
| `src/client/components/{NightAction,VoteInput,SheriffPanel,ShootInput,SelfExposeButton}.tsx` | 夜间聊天室 / 自由投票、警长、遗言、自曝界面（RFC-018 / 019 / 022 / 024） |
| `src/client/components/{VoiceStage,ResultModal,GameMenu}.tsx` | 语音舞台、关键结果弹窗、ESC 菜单 |
| `src/client/{game-state,key-result,voice,use-stream}.ts`、`src/client/api.ts` | 从投影推导视图、关键结果、公告、流式状态与客户端 API |
| `src/client/styles/global.css` | 响应式布局、focus-visible、菜单 / dialog 样式 |
| `src/server/config/phase-timers.ts`、`src/server/project/timer.ts` | RUL-17 阶段时长与 `phaseTimer`（RFC-021 / RFC-011） |
| `src/server/channels/{turn,voice,session}.ts`、`src/server/routes/games.ts` | `TurnGate` / `VoiceGate` / `ChannelRegistry`、`/turn` `/voice` `/timer`（RFC-011 / 025） |
| `tests/client/{game-state,components,a11y,app,playtest-ui,shoot,sheriff,last-words,voice-stage,key-result,game-menu,turn-status}.test.tsx` | 组件、整页、键盘 / 焦点、门闸接线回归 |
| `tests/e2e/{game,voice,voice-tts,browsers}.spec.ts` | Playwright 主路径 / 键盘 / 语音 / 浏览器 |
| 文档 | 本文件 §8、`TEST-STRATEGY.md`、`RFCS.md` |

## 4. 实现要点

- 术语解释用 `aria-describedby` 而非纯 `title` 属性（触屏与读屏都拿得到）。
- 倒计时文字使用 `role="timer"` 且 `aria-live="off"`，由阶段播报负责读屏；不要每秒播报。
- 发言流的滚动跟随只在用户位于底部时启用，否则会把用户顶走；上翻时显示「有新发言」。
- 移动端输入框用 `position: sticky` 而非 `fixed`；三段式 grid 让底部不压主区。
- `GameMenu` 必须把焦点收进 `role="dialog" aria-modal="true"`：`tabIndex=-1` 的容器接收初始焦点，Tab / Shift+Tab 在内部循环，关闭后焦点回到打开按钮。焦点陷阱按 DOM 里的可聚焦控件计算，不依赖布局（jsdom 没有布局）。
- 玩家的回合倒计时只能在「语音播完 + 关键结果弹窗关闭 + 输入区可操作」后开始（RUL-23）；客户端 `turnStatus` 是这条规则的接线，不能只靠服务端 1 秒兜底。
- 所有重算状态都从投影 / 事件流推导，不另存一份（UI-1 / ARCH-9）：席位顺序、发言进度、警长、遗言进度、票型同理。
- 倒计时归零后显示「时间到，正在计票 / 结算…」，3 秒宽限后出现「刷新状态」；不承诺强制重启正在运行的循环（RUL-22 的已接受边界）。
- `autoAdvance` 默认开启；关闭后 `VoiceStage` 停在当前句，不自动下一条。
- 降级 / 超时在发言行标「（模型降级）」，连续 3 次显示系统补位警告（UI-5）。

## 5. 验收标准

1. 桌面和手机均可见真实天数与阶段、本人身份入口和发言流入口。顶栏持续显示离线演示或实际模型名、警徽状态和适用的倒计时。竞选中不提前宣告无警长，当选后可读出座号与 1.5 票。
2. 术语「刀」「验 / 查验」「放逐」「悍跳」「自曝」「屠边」「屠城」「垫飞」出现时，可通过悬停或键盘聚焦查看解释（`aria-describedby`，不是 `title`）。
3. 术语与解释文本全部来自 `src/shared/terms.ts`：静态扫描 `src/client/` 不出现术语字面量。
4. 轮到玩家发言 / 遗言时显示引导提示语，且提示语不会被自动填入输入框。
5. 引导可关闭；关闭后写入 `localStorage`，刷新或重挂载不再出现。
6. 已发言、未发言、出局、警长与竞选标签按事件展示。正在播放 5 号而牌局轮到本人时，5 号有唯一播报标识，本人显示待接手，不能显示为正在说话。结束后恢复实际轮次。
7. 发言顺序由事件流推导：以最近一次 `DAY_STARTED.speechStartSeat` 与之后的发言事件为准；当前发言者与事件流一致，跨天不串。
8. 360px 视口下页面无横向滚动（`document.documentElement.scrollWidth <= clientWidth`）。
9. 1024px 及以上视口（含 1100×800 / 1280×800）为桌面两栏主区（主内容、辅助信息，身份卡、菜单、记录都可直接打开），`<1024px` 单列；**主屏常驻渲染全部 9 人角色席位阵**（`SeatRoster`：桌面 9 列卡阵、手机 ≤ 72px 单行横滑头像条，未开 ESC 菜单即可见 9 席头像、座位号、昵称、存活/出局、警长/警上/退水与按 AC-6 区分的发言高亮，RFC-033 演进取代 C-281）。ESC 菜单「席位」tab 同步保留只读 `SeatGrid`（9 个带 `aria-label` 的只读 `.seat__button`）。
10. 手机视口下输入框不遮挡状态条、倒计时与当前发言（元素几何不重叠）。
11. 全部交互可用键盘完成：Tab 可达、Enter/Space 可触发，存在纯键盘完成「发言 → 投票」的 e2e。
12. 焦点元素有可见样式：扫描 CSS 不存在无替代的 `outline: none`。
13. 文字对比度满足 WCAG AA（正文 / 次要文字在三个背景上 ≥ 4.5:1）。
14. 倒计时、阵营、存活状态均有文字表达，不只依赖颜色。
15. `role="status"` 的 `boardAnnouncement` 按本人、阶段及轮次播报，补听时说明实际发声席位和下一步，不逐秒重复。
16. 整局入口（由 `CHANGE-REQUEST-010` 从 RFC-011 迁入）：生产入口 `POST /play` 启动整局循环 `runGame`，玩家轮次挂起通道并显示服务端倒计时；一局能从开局推进到 `FINISHED`，`seq` 连续。
17. 该入口与 `POST /actions` 不双写：玩家发言只经由一条路径写入事件流（编排层每轮重读记录），不出现 `REJECTED`。
18. 服务端权威计时（RUL-17）：默认狼聊 100 秒 / 狼队投票 20 秒 / 其余（含所有竞选、PK、遗言）120 秒，全部可通过 `HOWL_*_MS` 覆盖；`GET /api/games/:id` 的 `timer` 与 `GET /api/games/:id/timer` 同口径，自动结算相位无 timer，过期返回 410。
19. 真人回合门闸客户端接线（RUL-23）：关键结果弹窗或语音舞台挡住输入时 App 调 `api.turnStatus(..., 'blocked')`，恢复可操作后再报 `ready`；blocked 期间每 5 秒心跳。服务端 blocked 不 `input.read`、ready 才放行、放行点即计时起点；之后 blocked → pause / ready → resume，刷新不回满。
20. 语音舞台（RUL-20 / RUL-21）：`VoiceGate.waitForPlayback()` 只拦真人回合；播放中每 5 秒心跳，`played` / `off` 放行，15 秒无心跳自动放行。`VoiceStage` 以 Galgame 当前台词呈现，点击 / Enter / 空格推进下一条，队列空发 `played`；浏览器语音不可用 / 失败立即 `off`；只播公开 / 本人可见内容；`autoAdvance` 默认开启，可从设置关闭并传给 `VoiceStage`。
21. 狼队夜间聊天室（RUL-14）：`NIGHT_WOLF_CHAT` 默认 100 秒，可连续发送多条 `WOLF_CHAT`，显示 `已准备 x/y` 与准备门槛（普通 30 秒 / 脚本局 5 秒）；全员准备立即进狼队投票，到点视为准备；空 `WOLF_CHAT` 路由返回 `400 EMPTY_WOLF_CHAT`，不会被当成准备。
22. 狼队自由确认投票（RUL-15）：存活狼可随时选目标、确认后锁定；只统计已确认票；全员确认立即结算；到点未确认者自动确认当前选择（无选择则弃权），重投不能弃权；界面区分已确认 / 未确认。
23. 警长竞选与警徽（RUL-18）：`DAY_SHERIFF_*` 的上警、竞选发言、退水、投票 / PK / 重投、结果、警徽移交 / 撕徽、发言顺序与警长归票均有界面与动作接线；警长 1.5 票。
24. 遗言（RUL-19）：首夜全部死者按座位升序、白天被放逐者发表遗言（120 秒）；首夜猎人先遗言再开枪；死者本人仍可输入 / 跳过，界面显示遗言进度。
25. 天亮、放逐、开枪、自曝等公开结果使用 `role="alertdialog"`，可点「知道了」或按 Escape 关闭。私有结果不弹，信息级入夜自动收起。打开即聚焦，正反 Tab 不离开顶层，背景不得跳过遗言或执行快捷键。关闭时焦点回到有效操作或原对话框，不穿透。未关且轮到真人时仍报 blocked。
26. ESC 设置菜单（`GameMenu`）：`role=dialog aria-modal="true"`，打开后初始焦点在对话框内，Tab / Shift+Tab 焦点陷阱不逃到背景，Escape 关闭并把焦点还给打开按钮；帮助 / 席位 / 公开事件 / 记事板 / 设置五个 tab 可切换；设置里的 `voiceOn` / `autoAdvance` 生效。
27. 到点硬结算（RUL-22）：限时阶段到达服务端截止点后用合法默认动作结算，迟到结果不生效；界面显示「时间到，正在计票 / 结算…」，宽限后给出「刷新状态」入口。
28. 降级可见（UI-5）：单次 `DEGRADED` / live `degraded` 在对应发言行显示「（模型降级）」，连续 3 次显示系统补位警告，刷新后仍保留。
29. 共享契约与现行 UI delta：27 个 phase / 18 类 action / 39 类 event 的投影驱动界面（输入相位覆盖 `DAY_LAST_WORDS` / `DAY_PK_SPEECH` / `NIGHT_WOLF_CHAT` 等）；CR-020 / 021 的模式卡、投票回执、竞选标签、滚动跟随、结算状态、死因中文化与系统补位记录保持。

## 6. 边界与测试

- **不做**：事件面板、观战、真相视图（RFC-013）；复盘（RFC-014）。
- **不做**：视觉设计方向。本 RFC 只保证结构、响应式与无障碍；配色与排版属于实现者选择，但必须满足 AC-13。
- **测试**：Playwright 覆盖主路径与键盘路径；对比度与语义用自动化断言，避免「看起来还行」。
- **依赖的 delta**：RUL-14 / 15 / 17 / 18 / 19 / 20 / 21 / 22 / 23 与 RFC-018 / 019 / 020 / 021 / 022 / 024 / 025；接口细节以各自 RFC 为准。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-012-1 | 引导状态存在哪里 | **(assumption)** `localStorage`，不随会话同步 |
| Q-012-2 | 是否提供深色模式 | **(assumption)** v1 不做，但配色需在 AA 阈值下同时满足两种背景可读 |
| Q-012-3 | 术语提示在移动端的触发方式 | **(assumption)** 点击触发气泡，与桌面端的悬停等价（已实现：focus / hover / click） |

---

## 8. Implementation Notes

### CR-030 · 待返工（2026-12-21）

**Spec changed**。D64、D65 更新 AC-1、6、9、15、25。兼顾手机模式、播报与轮次、读屏和弹窗，解除桌面左列 280px 的位置限定。原有九席、两栏断点、可见技能与菜单键盘路径继续验收。视觉细化归 RFC-036。下方旧证据只对应此前版本。

> 实现记录（`RULES DOC-1`）。前置 RFC-011 已 `Reviewed`。

### 8.1 批准记录

| 项 | 结论 |
|---|---|
| 范围 | **B 方案**（用户选）：A（整局入口）+ B（界面骨架）+ C（无障碍/响应式）一次做完，当时的 16 条验收标准（Round 7 已按现行 delta 重写为 29 条，见 §8.23） |

### 8.2 偏离与实现决定

| # | 决定 | 为什么 |
|---|---|---|
| **D-1** | Chromium 用本机 Chrome（`channel: 'chrome'`），Firefox / WebKit 用 Playwright 自带浏览器 | `pnpm test:e2e` 能真的跑起来，且 `browsers.spec.ts` 覆盖其它引擎 |
| **D-2** | 端到端服务端用 `HOWL_FAKE_AI=1` 的脚本化 AI | 一局要稳定跑完，不能依赖模型与网络；脚本替身与真模型共用同一个 `Decider` 接口（RFC-011 的通道抽象） |
| **D-3** | 客户端从投影推导席位状态（`src/client/game-state.ts`），**不另存状态** | UI-1 / ARCH-9：前端只渲染投影；当前发言者按 `DAY_STARTED.speechStartSeat` 起算，与引擎一致 |
| **D-4** | 术语解释用 `aria-describedby` + 条件渲染的 `role="tooltip"` | `title` 在触屏与读屏上都拿不到；`hidden` 会让读屏也跳过 |
| **D-5** | 输入框 Enter 提交、Shift+Enter 换行 | 纯键盘用户不该为了提交按很多次 Tab；这也是 AC-11 的键盘路径 |
| **D-6** | 发言规则常量移到 `src/shared/speech.ts` | 前端限制与后端校验必须同一份判据（SEC-4），而客户端不许 import 服务端（依赖方向） |

### 8.3 文件清单（FILES CHANGED）

| 类别 | 文件 |
|---|---|
| 共享 | `src/shared/speech.ts`（发言规则，前后端共用）、`src/shared/terms.ts`、`src/shared/phase-labels.ts` |
| 服务端 | `src/server/game-loop.ts`（整局入口）、`src/server/ai/agent.ts`、`src/server/app.ts`、`src/server/routes/games.ts`（`POST /play`、`GET /timer`、`/turn`、`/voice`）、`src/server/orchestrator.ts`、`src/server/config/phase-timers.ts`、`src/server/channels/{turn,voice,session}.ts`、`src/server/project/timer.ts`、`src/server/index.ts` |
| 客户端 | `src/client/App.tsx`、`api.ts`、`game-state.ts`、`key-result.ts`、`voice.ts`、`use-stream.ts`、`components/{StatusBar,IdCard,SeatGrid,SpeechFeed,SpeechInput,TermHint,OnboardingHints,NightAction,VoteInput,SheriffPanel,ShootInput,SelfExposeButton,VoiceStage,ResultModal,GameMenu}.tsx`、`styles/global.css` |
| 测试 | `tests/client/{game-state,components,a11y,app,playtest-ui,shoot,sheriff,last-words,voice-stage,key-result,game-menu,turn-status,settlement}.test.tsx`、`tests/e2e/{game,voice,voice-tts,browsers}.spec.ts`、`tests/server/{game-loop,turn-gate,voice-gate,phase-timer,sheriff-integration,last-words,wolf-chat-room,strengthen}.test.ts` |
| 配置 | `vitest.config.ts` 的 `client`（jsdom）project；`playwright.config.ts` 的 Chrome + `webServer`；`scripts/e2e-server.ts` |

### 8.4 验收逐条

> 2026-12-17 Round 7 按现行 29 条 AC 与真实存在的测试回填（C-279）。

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `components.test.tsx` 状态条；`app.test.tsx` 整页身份卡 / 读屏区；`game.spec.ts` 主路径 | PASS |
| 2 | `components.test.tsx` 术语 hover / focus + `aria-describedby`；`a11y.test.tsx` 八术语覆盖 | PASS |
| 3 | `tests/security/no-hardcoded-terms.test.ts` 客户端字面量扫描 | PASS |
| 4 | `components.test.tsx` / `SpeechInput` 提示语是独立段落，不代填 | PASS |
| 5 | `components.test.tsx` `OnboardingHints` 关闭写 `localStorage`，重挂载不再出现 | PASS |
| 6 | `game-state.test.ts` 三态 + `components.test.tsx`；`last-words.test.tsx` 已发言状态 | PASS |
| 7 | `game-state.test.ts` 按 `speechStartSeat` 推导下一位，跨天重置 | PASS |
| 8 | e2e `game.spec.ts` 360px `scrollWidth - clientWidth <= 0` | PASS |
| 9 | e2e `game.spec.ts` 1100×800 两栏（`.app__side` 身份卡 + `.feed`），菜单→席位 9 个 `.seat__button`（只读：`disabled` + `aria-label`）；1023px 单列；C-281 改写 / C-284 改口 | PASS |
| 10 | e2e `game.spec.ts` 状态条 / 计时器几何与 `elementFromPoint` | PASS |
| 11 | e2e `game.spec.ts` 真 Tab 到输入 / 投票 + Enter；`components.test.tsx` 席位按钮 Enter | PASS |
| 12 | `a11y.test.tsx` `:focus-visible` 有可见 outline；无无替代的 `outline: none` | PASS |
| 13 | `a11y.test.tsx` 正文 / 次要文字三背景 ≥ 4.5:1；e2e 真实 computed style 采样 | PASS |
| 14 | 状态均有文字（发言 / 遗言 / 已出局 / 倒计时），不只靠颜色 | PASS |
| 15 | `a11y.test.tsx` `boardAnnouncement` 含身份、阶段、轮次；`app.test.tsx` `role=status` | PASS |
| 16 | `game-loop.test.ts` `POST /play` 后一局跑到 `FINISHED`，`seq` 连续；`release-and-entry.test.ts` | PASS |
| 17 | `channels.test.ts` 路由写入后编排重读、不重复；整局用例无 `REJECTED` | PASS |
| 18 | `phase-timer.test.ts` 100 / 20 / 120 默认值 + 覆盖；`speech.test.ts` /timer 同口径 | PASS |
| 19 | `tests/client/turn-status.test.tsx`（C-283 新增 + C-284 心跳锁）+ `turn-gate.test.ts`（blocked / ready / pause-resume） | PASS |
| 20 | `voice-gate.test.ts` / `voice-wait-placement.test.ts` / `voice-visibility.test.ts` + `voice-stage.test.tsx` + e2e `voice.spec.ts` / `voice-tts.spec.ts` | PASS |
| 21 | `wolf-chat-room.test.ts` + `strengthen.test.ts`（`EMPTY_WOLF_CHAT` 400）+ `shoot.test.tsx` 聊天室 | PASS |
| 22 | `shoot.test.tsx`（RUL-15 选择 / 确认 / 锁定）+ `wolf-vote-visibility.test.ts` | PASS |
| 23 | `sheriff.test.tsx` + `sheriff-integration.test.ts` | PASS |
| 24 | `last-words.test.tsx` + `tests/server/last-words.test.ts` + `tests/engine/last-words.test.ts` | PASS |
| 25 | `key-result.test.tsx` + `app.test.tsx` blocked + e2e `game.spec.ts` 弹窗 | PASS |
| 26 | `tests/client/game-menu.test.tsx`（C-282 新增）+ e2e `game.spec.ts` 菜单键盘路径 | PASS |
| 27 | `playtest-regressions.test.ts` 到点硬结算 + `tests/client/settlement.test.tsx`（新增） | PASS |
| 28 | `app.test.tsx` live / committed `DEGRADED` 标注 + `use-stream.test.ts` 连续 3 次 warned | PASS |
| 29 | `tests/shared/{domain,actions,events}.test.ts` 27 / 18 / 39；`playtest-ui.test.ts` CR-020 / 021；e2e | PASS |

### 8.5 验证输出（实跑）

> 2026-12-17 Round 7 修复后。

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → All matched files use Prettier code style! / exit 0
$ pnpm build → exit 0
$ pnpm exec vitest run --project unit --project client --maxWorkers=2
  Test Files  128 passed (128) · Tests  1223 passed (1223)
$ pnpm test（meta）→ Test Files 7 passed / Tests 35 passed
$ E2E_PORT=4231 pnpm test:e2e → 22 passed (4.7m)
受影响 client（新增 3 个 + 既有 10 个）：13 files / 129 tests passed
```

反向探针（临时改生产代码后用文件备份还原，未用 `git checkout`）：

- **C-283**：`App.tsx` 的 `api.turnStatus(gameId, status)` 调用改成 `void status;` → `tests/client/turn-status.test.tsx` **2 failed / 2**；还原后 SHA-256 一致、测试 2 passed。
- **C-282**：删除 `GameMenu` 打开时的 `dialogRef.current?.focus()` → `tests/client/game-menu.test.tsx` **2 failed / 1 passed**；还原后 SHA-256 一致、3 passed。
- **C-281**：e2e 直接断言 `.seats` 未开菜单 count 0、菜单→席位后 `.seat__button` 9 个；原「只数两列」断言已删（见 §8.23）。

### 8.6 已知缺口

| 缺口 | 说明 | 归属 |
|---|---|---|
| 大厅 / 多局 | 已有首页与「开始一局」；没有「继续上一局」的列表 | 后续 |
| 深色 / 浅色主题 | v1 只有深色，对比度按深色背景验证 | 后续（Q-012-2） |
| 真实模型端到端 | e2e 用脚本替身；真模型只在手工验收 | 手工 |
| 席位常驻侧栏 | 2026-12-09 `3d85f7d` 把席位 / 公开事件 / 记事板收进 ESC 菜单；Round 7 C-281 按现行两栏（身份卡侧栏 + 发言流）与「菜单→席位」布局改写 AC-9，不再要求未开菜单时存在 `.seats` | 现行（C-281） |
| 语音 / 真实模型听感 | 浏览器 TTS 与本地 sidecar 的品质、VoiceOver 实际听感 | 手工 |

### 8.7 Round 1 回应（Changes requested）

评审的 8 条阻塞项全部成立，逐条处理：

| 项 | 问题 | 处理 |
|---|---|---|
| **C-116** AC-8 假绿 | e2e 在加载屏上量宽度（`.app` 还没挂载） | 先 `expect(page.locator('.app')).toBeVisible()` 再量；注入 `min-width` 的探针现在会红 |
| **C-117** AC-10 测错元素 + 真实重叠 42px | 只比较 banner 与 timer（本来同块）；底部 `sticky` 在内容溢出时压住上方 | 布局改成**三段式 grid**（状态条 / 主区 / 底部），主区内部滚动、底部不再 sticky；e2e 改为断言三段矩形互不重叠 + 输入框 `elementFromPoint` 真可点 |
| **C-118** AC-11 没按 Tab、没有投票 | 用 `box.focus()`；投票由 AI 代打 | 输入框 Enter 提交；新增 `VoteInput` 与 `playerAction` 的投票分支（玩家的投票也走输入通道）；e2e 断言「发言后输入框消失」并把投票纳进循环 |
| **C-119** AC-12/13 没有真浏览器用例 | 删 `:focus-visible`、调低对比度，e2e 仍绿 | e2e 新增两条：Tab 后 `document.activeElement` 的 `outlineWidth > 0`；从真实 computed style 采样正文与次要文字，逐项 ≥ 4.5:1 |
| **C-120** AC-2/3 术语没接进界面 | `.term__trigger` 数量为 0；扫描只扫身份名 | `App` 的提示区用 `TermHint` 渲染「投票 / 刀 / 悍跳」；静态扫描扩展到 `TERMS` 的标签，拦组件里的字符串字面量 |
| **C-121** AC-6/7 跨天错位 | `spokenSeats` 统计全天 | 只统计**最近一次 `DAY_STARTED` 之后**的发言，`speakingSeat` 同源 |
| **C-122** UI-4 草稿丢内容 | 客户端从不调用 `/input` | `SpeechInput` 的 `onDraft` → `ApiClient.draft` → `POST /input`；超时由服务端用最后草稿提交 |
| **C-123** AC-15 身份卡缺失 / `runGame` 忽略 `gameId` | 身份只在引导里；同一 session 多局时推进错的局 | 新增 `IdCard`（只读投影）；`runGame` 接受 `gameId`，`GameLoop` 传入；`boardAnnouncement` 接进 `role="status"` 的读屏区 |

```
$ pnpm test → 79 files / 674 tests
$ pnpm test:e2e → 7 passed
```

### 8.8 Round 2 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-122（用户编号 C-123）** `runGame` 忽略 `gameId` | 类型参数写了，实际仍取 `session.gameIds[last]`——多标签页/刷新会推进错的局 | 真的改成 `targetId = deps.gameId ?? 最后一个`。补「同一会话两局，只推进指定的那一局」用例；回退实现会红 |
| **C-127** 重投（RUNOFF）由 AI 代打 | `playerAction` 与界面都只认 `DAY_VOTE` | `DAY_VOTE_RUNOFF` 也走输入通道，`VoteInput` 在两种投票阶段都出现 |
| **C-118** 输入框可能盖住计时器 | 只比 banner/footer、main/footer | e2e 直接比较**输入框自身**与 banner、timer 的矩形；把输入框 `fixed` 的探针会红 |
| **C-119** 没有 Tab→投票用例 | 删 `VoteInput` 仍全绿 | 新增「发言 → Tab 到投票按钮 → Enter」的 e2e；删投票区会红 |
| **C-116** 术语覆盖不足 | 8 个术语只出现 2 个 | 引导里做成**完整词汇表**（8 个 `TermHint`），用例断言八个标签都在 |
| **C-120** 无回归锁 | 跨天、草稿回退都全绿 | 补「第二天只说最近一天」与「输入变化回调 onDraft」两条用例；回退各自会红 |
| **C-121/C-123** 身份卡缺项、读屏播报过频 | IdCard 只有角色名；`role="status"` 每秒变 | IdCard 补技能/目标/剩余次数；公告只在「阶段/天数/轮到谁」变化时更新 |
| **C-130** e2e 不构建就跑旧包 | `webServer` 直接起服务 | 命令改成 `pnpm build && tsx scripts/e2e-server.ts` |

```
$ pnpm test → 79 files / 678 tests
$ pnpm test:e2e → 8 passed
```

### 8.9 Round 3 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-127** 重投列全部席位、无锁 | `VoteInput` 用 `aliveSeats`；删 RUNOFF 分支仍全绿 | 改为只吃 `ctx.legalTargets`（重投只有并列者），`allowAbstain` 只在 `DAY_VOTE`；补「RUNOFF 只出现并列者、没有弃权」用例 |
| **C-127** 投影没给 `pending` → 投票按钮没目标 | 前端拿到的 `legalTargets` 为空 | `GET /api/games/:id` 未显式指定 `pending` 时**按阶段给默认值**（`pendingForPhase`）；投票按钮因此出现 |
| **C-119** e2e 用 `.focus()` 不是 Tab | 给按钮加 `tabIndex=-1` 仍绿 | 改成从页面**真的按 Tab** 直到投票按钮聚焦，再 Enter；`tabIndex=-1` 现在会红 |
| **C-116** JSX 文本节点漏扫 | `<span>放逐</span>` 写进组件仍绿 | 扫描增加 `>\s*标签\s*<` 的 JSX 文本规则（探针会红） |
| **C-116** 术语 hover/focus 没有测试 | 删 `onMouseEnter`/`onFocus` 仍绿 | 补词汇表的 hover 打开、移开关闭、focus 重新打开用例 |
| **C-132** 读屏恒播「时间到」 | `boardAnnouncement(ctx, 0)` | 公告不再含倒计时；新增 `phaseLabel`（RUNOFF → 「平票重投」） |
| **C-121/C-123** 身份卡与读屏区没有整页锁 | 删 `<IdCard>` 或 status 区组件测试仍绿 | 新增 `tests/client/app.test.tsx`（整页渲染 + 假客户端）：身份卡、读屏公告、RUNOFF 标签、草稿回调；删任一处会红 |
| **C-120** App 的草稿接线没有锁 | 删 `onDraft` 仍绿 | 同上：整页用例断言输入后 `client.draft` 收到草稿 |

```
$ pnpm test → 80 files / 684 tests
$ pnpm test:e2e → 8 passed
```

### 8.10 Round 4 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-133**（安全）夜间默认 `pending` 泄漏 | 给**所有**观察者按阶段补 `pending`，等于告诉旁观者「某个神职还活着并在行动」 | 只有 `nextActor(state) === record.playerSeat`（即当前行动者本人）才补 `pending`，否则 `null`。补夜间旁观者用例：`legalTargets` 必须为空；反向探针会红 |
| **C-127** 重投回归锁仍缺 | 回退 `targets.ts` 的 RUNOFF 分支全绿 | 补投影层用例：`legalTargetsOf(RUNOFF)` 只含并列者、不含 `abstain`（回退会红）；`isPlayerPhase('DAY_VOTE_RUNOFF')` 单独断言 |
| **C-120** 草稿全链路仍缺 | 删路由 `setDraft` 不红 | 补真实链路用例：挂起 `read()` → `POST /input` → 超时**交出草稿**（删接线会红） |
| 非阻塞 | `app.test.tsx` 的 AC 编号错位、公告不含 role | AC 编号在用例名里改成对应条目；公告的身份由 `IdCard` 承载（§8.6 记录取舍） |

```
$ pnpm test → 80 files / 689 tests
$ pnpm test:e2e → 8 passed
```

### 8.11 Round 5 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-127(a)** 投影夹具锁不住「只含并列者」 | 夹具里「并列者」与「除观察者外的全部存活」是同一集合，回退成 `[...alive]` 仍绿 | 夹具加一个**不在 runoff 的存活席位**（alive `[1,2,3,4]`、runoff `[2,3]`）；回退成 `[...alive]` 现在会红 |
| **C-127(b)** `isPlayerPhase` 是死代码、runGame 用内联判断 | 删内联分支全绿；平票重投时 AI 会替玩家投票 | `runGame` 改成调用 `isPlayerPhase`；补 `runGame` 级用例：构造平票 → 断言 `input.read` 以 `kind:'vote'` 被调用、`decide` 不覆盖玩家席。删 RUNOFF 分支会红 |
| **C-133** 用例不够硬 | 断言包在 `if (phase === 'NIGHT')` 里、没断言 `pending` | 移出条件并断言 `pending === null` 与 `legalTargets === []` |

```
$ pnpm test → 80 files / 689 tests
```

### 8.12 后续修复：夜间行动也交给玩家

> 2026-11 初的历史记录；其中 `WOLF_KILL` / 「空文本也会推进」/ 60 秒已被 RFC-017 / 018 / 019 与 RUL-17 取代（现行见 §2.7）。下表已按现行动作回写。

用户实测「当狼人却一觉醒来天亮了」——原因是 `isPlayerPhase` 只覆盖白天发言/投票与
开枪，夜间的讨论、刀人、查验、用药全都走注入的 `decide`（脚本或模型）代打。

现在夜间四类相位也属于玩家：

| 相位 | 玩家看到 | 提交的动作 |
|---|---|---|
| `NIGHT_WOLF_CHAT` | 讨论输入框 + `已准备 x/y` + 「准备完成」 | `WOLF_CHAT`（可多条）；`WOLF_READY`（空文本 400） |
| `NIGHT_WOLVES` | 「选 N 号」+「确认」 | `WOLF_VOTE`（`confirmed`） |
| `NIGHT_SEER` | 「查验 N 号」按钮 | `SEER_CHECK` |
| `NIGHT_WITCH` | 「用解药救 N 号」/「用毒药毒 N 号」/「不用药」 | `WITCH_ACT`（`none` / `heal:N` / `poison:N`） |

服务端在投影给出的 `legalTargets` 上选目标，客户端只负责把选择送回去；路由收到动作后
兑现挂起的输入（否则会等 120 秒超时后提交迟到动作，RUL-17）。

回归：`tests/server/death-matrix.test.ts`（玩家是狼时先被问讨论）、
`tests/client/shoot.test.tsx`（讨论与刀人界面）、e2e 的夜间辅助函数覆盖所有旧用例。

### 8.13 试玩反馈：狼队讨论与投票分布

> 历史记录：「规则上每名狼每晚只能说一句」的旧规则已由 RUL-14 取代（不限条数、`WOLF_READY` 准备制，见 §2.7）。本节其余内容保留当时的试玩背景。

真机试玩又发现三处「看起来能用、实际不合理」：

1. **狼队讨论看不见队友**：当时规则是每名狼每晚只能说**一句**（已由 RUL-14 取代；引擎在全员发言后自动进入
   刀人），而队友的话是在你发言之后才产生的。现在刀人界面会列出整段狼队频道，
   并写明「狼队今晚只有一刀：你选谁，今晚就刀谁」——玩家在决定前能看到队友的话，
   也明白这一刀是共同的。
2. **刀人语义不清**：同上，界面现在明确「你选的这一刀就是狼队今晚的目标」。
3. **每天都被全票放逐**：脚本替身原来固定投「第一个合法目标」，八个人都投 1 号，
   玩家必然第一天出局。现在投票用 `(天 × 席位)` 的确定性轮转分散目标（仍可复现，
   selfplay 的种子批次不受影响），平票会自然进入重投。

### 8.14 后续补齐：狼人自曝入口

规则早在 RFC-005 就实现了（`SELF_EXPOSE`，白天任意时刻、当日立即结束），但界面一直没有入口。
现在存活狼在白天会看到「自曝身份（狼）」按钮，点击后先出现确认（提醒「白天立即结束、投票取消」），
确认后才提交。提交后路由会兑现挂起的发言等待，避免编排层等 120 秒超时（RUL-17）。

### 8.15 Spec changed（CHANGE-REQUEST-012 / RFC-018）

> 当时的笔记写「50 秒狼聊 / 10 秒狼票 / `?fast=1` 5 秒」；这些数字已被 RUL-17 与现行 App 门槛取代：狼队讨论 **100 秒**、狼队投票 **20 秒**、其余 **120 秒**；准备门槛 **30 秒**（脚本局 5 秒，按 `ai.mode` 判断，不再有 URL 参数）。现行口径见 §2.7。

新增狼队聊天室界面：`已准备 x/y`、准备完成；见 RFC-018。

### 8.16 夜晚标签改成「第 N 夜」

真实规则里首夜在第一天之前。状态条、读屏公告、身份卡查验记录、真相视图与复盘
时间线现在都用「第 N 夜」；白天的「第 N 天」不变。首条时间线显示「开局」。

### 8.17 关键结果弹窗

天亮公布（平安夜/死者）、放逐、猎人带走、狼人自曝会弹出 `alertdialog`，点击「知道了」关闭；
夜间死亡/查验/狼票等私有结果不会弹（不在公开事件里）。

### 8.18 阶段倒计时改为服务端权威（2026-11-24）

`GET /api/games/:id` 返回 `timer`（本阶段上限与剩余秒数），前端不再用全局 60 秒假倒数；
每个相位、每天都从进入该相位的事件重新起算。自动结算相位没有 timer。
界面同时保留状态条秒数与操作区大号计时。

### 8.19 警长竞选与警徽（CHANGE-REQUEST-016 / RFC-022）

新增竞选、警徽、1.5 票、发言顺序 UI；后续 RFC-024 增加了首夜 / 放逐遗言界面。

### 8.20 CR-020（2026-12-15）

体验报告后的 UI 修复：开局前先读取并显示 AI 模式卡（真实大模型 · 模型名 / 离线演示，
需主动确认）；对局顶栏持续显示当前模式；投票成功后显示锁定回执；首日竞选发言标
「第 1 天」；发言流按「新内容到达前是否在底部」决定是否跟随，上翻时显示「有新发言」；
倒计时归零后显示结算中与重试；真相视图死因用中文并显示系统补位记录。

### 8.21 CR-021（2026-12-15）

女巫被刀时隐藏不能用的自救按钮并说明不能自救；白天投票不再等 `nextActor` 才给候选；猎人开枪增加二次确认；确认模式后显示「正在发牌…」；语音默认自动下一条，可在设置关闭。

### 8.22 其它 delta 回写（2026-12-17）

- **RFC-018 / RUL-14**：狼队聊天室默认 100 秒、任意多条 `WOLF_CHAT`、`WOLF_READY` 准备、普通 30 秒 / 脚本局 5 秒门槛、`400 EMPTY_WOLF_CHAT`；旧的「每狼一句 / 空文本推进 / 50 秒」只是历史记录（§8.12 / §8.13 / §8.15）。
- **RFC-019 / RUL-15**：自由选目标 + 确认锁定，只计已确认票；超时自动确认当前选择，重投不能弃权。
- **RFC-020 / RUL-16**：平票 → `DAY_PK_SPEECH` → `DAY_VOTE_RUNOFF`。
- **RFC-021 / RUL-17**：100 / 20 / 120 秒默认值，全部环境变量可配；`?fast=1` 不再有效。
- **RFC-022 / RUL-18**：警长竞选、1.5 票、发言顺序、归票、警徽移交 / 撕徽。
- **RFC-024 / RUL-19**：首夜与放逐遗言；120 秒；首夜猎人先遗言再开枪。
- **RFC-025 / RUL-20 / 21**：`VoiceGate` + `VoiceStage`；`autoAdvance` 设置。
- **CR-020 / RUL-22 / RUL-23**：`TurnGate`、服务端权威计时、模式卡、投票回执、滚动跟随、结算状态；客户端 `api.turnStatus` 接线。
- **CR-021 / RFC-026**：女巫自救隐藏、投票候选、猎人确认、自动下一条等。
- **共享契约**：27 phase / 18 action / 39 event（`src/shared/{domain,actions,events}.ts`）。

### 8.23 Round 7 阻塞修复（C-279 ~ C-283，2026-12-17）

> 按 lead 指令处理 Round 7 窄复核的 5 条阻塞；不重开旧项，不改 `reviews/REVIEW-RFC-012.md` 结论，不启动独立评审。
> 后续 Round 8 的 C-284 由 lead 明确授权 review 两条路径二选一，本次选删措辞（见 §8.24）。

| 项 | 处理 |
|---|---|
| **C-279** 规范同步 | §1 ~ §7 按现行 27 phase / 18 action / 39 event、RUL-14/15/16/17/18/19/20/21/22/23 与 UI-5 重写；Rules 头补 UI-1 / UI-5 / RUL-* / ARCH-9 / SEC-5。§2.6 写入 100 / 20 / 120 秒、`TurnGate` / `VoiceGate` 与 `api.turnStatus`，§2.7 写入 `EMPTY_WOLF_CHAT 400`、多条狼聊、`WOLF_READY` 与 30 / 5 秒门槛，§2.8 写入警长 / 遗言 / 结果弹窗，§2.9 写入设置 / `autoAdvance` / CR-020 21。§8.12 / 8.13 / 8.15 的旧数字与旧口径标为历史并指向现行 §2；§8.18 ~ §8.21 的标题统一编号，并新增 §8.22 / §8.23。§8.4 的 PASS 表改成现行 29 条证据。 |
| **C-280** TEST-STRATEGY | 重写 `## RFC-012` 小节：删除 6 个不存在的 `tests/e2e/{terms,onboarding,order,responsive,keyboard,a11y}.spec.ts`；23 行计划全部指向真实存在的文件；补整局入口 (AC-16) / 不双写 (AC-17)、服务端计时 (AC-18)、TurnGate (AC-19)、VoiceStage / VoiceGate (AC-20)、狼聊 / 自由投票 / 警长 / 遗言 / 结果弹窗 / GameMenu 焦点 / RUL-22 / UI-5 / 契约 delta (AC-21 ~ AC-29)；总览 `15 / 8` → `29 / 23`，合计同步为 `344 / 258 / 6`。 |
| **C-281** AC-9 布局 | 复核点实为：1100×800 下 `.seats` / `.seat__button` 为 0，原 e2e 只数两列即标「席位在侧栏」PASS。复核给出两条合规路径；本次采用「确认 `3d85f7d` 的菜单布局是既定界面，改写 AC-9 / e2e 名称与断言」（不恢复侧栏）。AC-9 现在要求 1100×800 两栏（`.app__side` 身份卡 + 菜单入口；`.feed` 发言流）、`<1024px` 单列、从「菜单（ESC）→ 席位」打开后 `.seats` 可见且 9 个 `.seat__button` 渲染。Round 8 C-284 已删去「可键盘访问」的错误措辞并补上 1023px 单列断言（见 §8.24）。e2e 同时断言未开菜单时 `.seats` count 0、打开后 9 个。旧的「至少两列」假绿断言已删。 |
| **C-282** GameMenu 焦点 | `GameMenu` 增加 `dialogRef` / `restoreFocus`：`section[tabIndex=-1]` 打开即聚焦；window keydown 的 Tab / Shift+Tab 在对话框可聚焦控件间回绕；关闭（Escape / 关闭按钮 / backdrop）把焦点还给打开按钮。新增 `tests/client/game-menu.test.tsx`（初始焦点 / 双向循环 / Escape 还焦点）与 `tests/e2e/game.spec.ts` 真浏览器 Tab 路径。 |
| **C-283** turnStatus 回归锁 | 新增 `tests/client/turn-status.test.tsx`：关键结果弹窗挡住输入时 `api.turnStatus` 报 `blocked`，点「知道了」后报 `ready`；语音舞台播放时 `blocked`，队列清空（点「下一条」）后 `ready`，断言调用序列 `blocked → ready → blocked → ready`。另补 `tests/client/settlement.test.tsx` 锁 RUL-22 的「时间到，正在…」与「刷新状态」。 |
| **本轮改动文件** | `RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`RFCs/RFC-013-event-panel-spectator-and-truth-view.md`、`TEST-STRATEGY.md`、`RFCS.md`、`src/client/components/GameMenu.tsx`、`tests/client/game-menu.test.tsx`、`tests/client/turn-status.test.tsx`、`tests/client/settlement.test.tsx`、`tests/server/game-loop.test.ts`、`tests/e2e/game.spec.ts`。 |
| **验证（实跑）** | 见 §8.5。 |
| **状态** | RFC-012 Status → `Implemented`（等待下一轮独立评审；本次不改 `reviews/`）。 |

### 8.24 Round 8 阻塞修复（C-284，2026-12-17）

> 按 lead 指令处理 Round 8 的唯一阻塞 C-284（lead 授权 review 给的两条路二选一）；不重开旧项，不改 `reviews/REVIEW-RFC-012.md` 结论，不启动独立评审。

Round 8 指出新 AC-9 / §8.23 的「9 个 `.seat__button` … 可键盘访问」与生产相反：`App` 渲染的是 `<SeatGrid seats={board.seats} />`（不传 `onSelect`），`SeatGrid` 在 `onSelect === undefined` 时把 9 个按钮全部 `disabled`；席位面板是只读展示，不是选择器。本次采用 review 的处理路径 ①（删措辞、不把席位改成选择器）：

| 项 | 处理 |
|---|---|
| **C-284** AC-9 措辞 | AC-9 删去「可键盘访问」，明确 9 个 `.seat__button` 渲染且各有可访问名称（`aria-label`）；席位只读，App 不传 `onSelect`，按钮 `disabled`。§8.23 的 C-281 行同步并指向本节。 |
| **`<1024px` 单列** | 保留 AC-9 的这句话并补真浏览器断言：`tests/e2e/game.spec.ts` 新增 1023×800 用例，断言 `.app__main` 的 `gridTemplateColumns` 只有 1 列；1100×800 的两栏断言保留。 |
| **TEST-STRATEGY** | AC-9 行同步为只读席位（`disabled` + `aria-label`）与 1023px 单列断言，删去「可键盘访问」措辞。 |
| **AC-19 心跳（非阻塞）** | `tests/client/turn-status.test.tsx` 增加「blocked 期间每 5 秒重报心跳，转 ready 后停止」用例（假时钟 + 不自动收起的放逐结果弹窗），锁 `App.tsx` 的 `setInterval(report, 5_000)`。 |
| **顺带清理** | `tests/e2e/game.spec.ts` 头注释的「1024px 侧栏」改为「1100px 两栏 / 1023px 单列」；`TEST-STRATEGY.md` 的「31 delta」笔误删除。 |
| **本轮改动文件** | `RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`、`RFCS.md`、`tests/client/turn-status.test.tsx`、`tests/e2e/game.spec.ts`。 |
| **验证（实跑）** | 见本节下方。 |
| **状态** | RFC-012 Status → `Implemented`（等待下一轮独立评审；本次不改 `reviews/`、不启动评审）。 |

实跑（2026-12-17，工作树含本轮改动）：

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm exec vitest run --project client tests/client/{turn-status,components,a11y,app,game-state,key-result}.test.tsx
  → 6 files / 53 tests passed
$ E2E_PORT=4321 pnpm exec playwright test tests/e2e/game.spec.ts -g "1100×800|1023px" --project=chromium
  → 2 passed
$ pnpm exec prettier --check tests/client/turn-status.test.tsx tests/e2e/game.spec.ts
  → All matched files use Prettier code style!
```

反向探针（文件备份还原，未用 `git checkout` / `git restore`）：

- **C-284 单列断言**：把 `.app__main` 的 `@media (min-width: 1024px)` 改成 1000px（重建）→ 1023px 用例 **1 failed**（`received 2`：`["280px","707px"]`）；还原后 CSS SHA-256 一致。
- **AC-19 心跳锁**：把 `setInterval(report, 5_000)` 改成 `setInterval(report, 50_000)` → `turn-status.test.tsx` **1 failed / 2 passed**（`expected 1 to be greater than 1`）；还原后 `App.tsx` SHA-256 一致、3 passed。

### 8.25 CR-029 演进记录（2026-12-20 / 2026-12-21）

> 用户于 2026-12-20 接受 `changes/CHANGE-REQUEST-029.md`（C1 / C2 / C3）：
> - C1（[`RFC-032`](RFC-032-anime-moe-theme-and-ux-fixes.md)，`Reviewed`）：落地樱奶柔光 / 星穹黛紫双态配色与 P0/P1 交互修复；
> - C2（[`RFC-033`](RFC-033-anime-characters-seat-stage-and-galgame-ui.md)）：已同步更新本文件 §2.1、§2.4、AC-9 与 `tests/e2e/game.spec.ts`——主屏常驻 9 席位萌系角色阵（`SeatRoster`）取代 C-281 菜单隐藏口径（ESC 菜单「席位」tab 保留），`VoiceStage` 升级为中央立绘台词舞台（`GalgameStage`，去 `role="dialog"` 误标与按钮嵌套）。

### 8.26 CR-030 对局轮次、手机状态和结果键盘操作（2026-12-21）

D64、D65 和 C-307、C-308。产品负责人批准在 RFC-026 通过复核后处理。基线为 `fbbc3a5`，012 直接前置 011 已 Reviewed，026 第五轮已 Reviewed。没有改变玩法、时限、服务端、术语触发方式、引导存储或昼夜主题。M-3 的真人听感仍需人工核对。

#### 验收对照

| AC | 实测 |
|---|---|
| 1、14 | 顶栏保留真实阶段、天数、存活、身份、模式和适用的计时器。首夜尚未产生警长，竞选中不提前宣布流选。当选、移交、撕徽、流选和旧投影分别测试。360×720 和 1280×800 由本地对局响应提供长模型名和离线标识，逐行取文字范围，断言首尾未被裁切或遮盖。 |
| 2 至 5 | 组件、身份字面量扫描、提示开关与本地持久化回归通过。新手发言提示不代填。 |
| 6、7、15 | 牌桌展示取舞台的当前台词，操作仍读原有投影。实际播放 5 号时仅 5 号高亮，保留警徽，主桌和菜单都显示本人待接手。读屏公告含发声者与接手动作，计时变化不改公告，切到真人后不再说播报中。无语音、遗言、跨日和竞选独立检查。 |
| 8 至 10 | 360、1023、1024、1100、1280 像素断点实测。桌面九列，小屏横滑逐席验证头像、昵称、座号和状态文字，最窄屏席位条不超过 72 像素。另点开菜单核对九个只读按钮的名称和禁用态。保留输入区、计时器几何与点击回归。讨论记录正文和短屏展开归 032。 |
| 11 至 13 | 真实 Tab / Enter 发言、改选与确认，焦点可见、昼夜基本色与实际色对比、术语和样式检查通过。 |
| 16 至 24 | 既有整局推进、不双写、计时器、5 秒心跳、语音等待、并行狼聊与狼票、警长及遗言继续跑。先关闭结果才输入的用例已调整准备步骤，提交内容、次数、时限和错误断言保留。 |
| 25、26 | 结果框通过 Portal 与 inert 隔离牌桌，正反 Tab、Escape、点击、底层对话框及焦点恢复独立断言。真实种子 2 在天亮连续 Shift+Tab 两次再回车后，遗言得到焦点且没有额外动作，手动发表只提交 SPEECH 一次，随后开枪、观战及终局。入夜自动收起及私密事件不弹继续覆盖。 |
| 27 至 29 | 结算与刷新、实时和已提交降级、27 阶段 / 18 动作 / 39 类事件及原交互回归随全量通过。 |

#### 文件清单（FILES CHANGED）

分支 `codex/rfc-012-stage-and-focus`。按 STYLE-6 把警长派生、客户端夹具、狼聊和狼票、浏览器布局和键盘操作拆开。复盘和拷问共用原有 API 推进循环，各自保留建局参数。比对了原 20 个整局标题的顺序、移出的 11 段操作、API 动作序列、18 组行动和 11 组观战测试正文。浏览器原有三引擎和语音路径不变。

- `src/client/App.tsx`、`src/client/board-presentation.ts`、`src/client/components/ResultModal.tsx`、`src/client/components/SeatGrid.tsx`、`src/client/components/SeatRoster.tsx`、`src/client/components/SpectatorBar.tsx`、`src/client/components/StatusBar.tsx`、`src/client/components/TruthModal.tsx`、`src/client/game-state.ts`、`src/client/sheriff-state.ts`、`src/client/styles/layout.css`
- `tests/client/app.test.tsx`、`tests/client/key-result.test.tsx`、`tests/client/last-words.test.tsx`、`tests/client/shoot.test.tsx`、`tests/client/spectator.test.tsx`、`tests/client/status-handoff.test.tsx`、`tests/client/turn-status.test.tsx`、`tests/client/wolf-chat.test.tsx`、`tests/client/wolf-vote.test.tsx`
- `tests/e2e/game-keyboard.ts`、`tests/e2e/game-layout.ts`、`tests/e2e/game.spec.ts`、`tests/e2e/helpers.ts`、`tests/e2e/status.spec.ts`
- `tests/fixtures/player-views.ts`
- `RFCS.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`

#### 验证输出

- 先写交接与顶栏测试，旧实现失败 9 项。加结果框的焦点与键盘测试后原实现失败 6 项。真实 WebKit 在关闭底层菜单时把焦点留在页面根部，再补 2 项失败回归。修复后 Chromium、Firefox、WebKit 的 360 和 1280 两档共六组交接与焦点路径通过。单跑猎人、状态栏浏览器回归分别通过（3.9 秒、4.8 秒）。
- 在 709 个受控文件逐一匹配的独立工作树，16 文件 180 项通过。逐个引入错误高亮、菜单误标、过早显示警长、错误读屏内容、漏隔离背景、Escape 穿透、隐藏模式七处故障，各有回归失败。每次按原字节恢复。复测 180 项、两条浏览器回归、全量 1,558 + 70 项通过。
- 工作分支 `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build` 均通过。客户端和服务端构建分别为 245 和 114 毫秒。`pnpm test` 的 161 文件 1,558 项、9 文件 70 项分别用时 65.69 和 88.38 秒。引擎行覆盖 1125 / 1165，分支覆盖 884 / 996。`pnpm test:perf` 三项通过（4.0 秒）。
- `pnpm test:e2e` 的 Chromium、Firefox、WebKit 共 35 项通过（4.1 分钟）。按浏览器、文件、标题和顺序比对保留 34 项，新增 1 项。加速准备的原八条路径合计 60.3 秒。未运行付费模型、实体手机或系统读屏器。
- 登记后复跑格式、`git diff --cached --check`、`node scripts/verify-skills.mjs`（21 项）均通过。`node scripts/trace-check.mjs .` 为 0 失败、16 警告（原有 15 条及 RFC-037 待评审）。012 已有历史报告，仍需对本轮实现独立评审。

### 8.27 第十轮返工（2026-12-21，Windows）

分支 `codex/rfc-012-stage-and-focus`。产品负责人批准先确认同批公开结果，再播入夜，修复按住按键时的误操作和菜单里缺少的出局状态。适用 C-324 至 C-328，沿用 C-307、§2.3、§2.8 与 F26。只调整客户端及测试、证据。引擎、对局时限和本人可见范围不变。

| 验收 | 修复与验证 |
|---|---|
| 1、6、7、14、24 | `seatStatus` 在主桌和菜单共用，文字及可访问名称同时表达「已发言 · 已出局」或「发表遗言 · 已出局」。菜单仅给出局昵称画删除线。重跑竞选保密、轮次和发声者。实测 360×720、1024×720、1280×800 的 2、9 号，文字两端均能命中。 |
| 4、5、11 | 发言、遗言输入值初始均为空且引用独立提示。保留按键、语音和引导。按 C-328 将语音舞台的键盘证据指向实际组件，浏览器另验发言框。 |
| 17、27 | 主循环原有连续序号断言外，检查整局没有拒绝记录。在实时时钟用例外加 2999 / 3000 毫秒宽限边界。 |
| 19、25、26 | 键盘保护持续到松开，对话框消失后仍拦同键的自动重复。原有短按、正反 Tab、还焦点、菜单和真相视图继续覆盖。种子 2 的首夜遗言中连续两次 Shift+Tab，再按住回车。修复前多一次 SPEECH_SKIP，修复后无请求，手动发言仅一次再开枪。组件另验松开后新按键可跳过一次。 |
| 25 | 只读脱敏后的公开流。初次打开从最近一组相连结果开始，之后按已确认的序号推进。将同批事实分行，同一动作连带的死亡按死因与座号归并，保留其他死讯。入夜单独计时。前一层未关不启动倒计时，层间不报 ready。相同序号重绘不重置两秒，危险结果等九秒仍显示。 |
| 2、3、8 至 10、12、13、15、16、18、20 至 23、28、29 | 沿用 §8.26 各项路径。全量复跑术语、引导、布局命中、焦点和提示、服务器计时、播放与狼队及警长规则、实时和已提交降级、27 阶段 / 18 类动作 / 39 类事件的既有断言，未改业务契约。 |

先复现 B1 至 B3。新增组件与整合检查首跑 10 项失败，29 项通过。真实投影来自种子 13 的两局。9 号猎人开枪带走 2 号（#87、88）后有 #89 入夜。1 号在退水期自曝，3 号观察到 #41 至 #46 包含自曝、死亡、竞选中止、转场、天亮和入夜。旧版两局都只显示「天黑请闭眼」。现核对先显示需要确认的结果，确认后才显示第 2 夜，按住 Escape 不关下一层，后续轮询不再弹出。补抓 360×640 和 1280×800 的实际画面，修正删除线和两条公告未分行的问题。

隔离副本逐文件核对 721 个文件。分别破坏长按拦截、结果优先级、独立死亡、后续入夜、就绪报告、两个席位状态、两秒计时（M09、M15）、危险结果、三秒宽限、输入初值、首次接入范围，另在构建产物中撤下长按保护、恢复贯穿删除线，15 次均触发预期失败。每次校验字节恢复。恢复前的干净基线和恢复后均通过定向 208 项，恢复后两条浏览器路径再次通过（17.9 秒）。

全量首跑 35 过、2 失败。Firefox 和 WebKit 原脚本在确认投票后直接开菜单，弹窗显示「3 号被放逐」时背景菜单不可点，原 60 秒用尽。按已批准的同批公告回归，在原三引擎路径上明确等待放逐文字，点「知道了」并处理入夜提示，再执行原菜单及本人票型检查。保留原生播报准备、原断言和原超时。

#### 本轮文件清单（FILES CHANGED）

- `src/client/App.tsx`、`src/client/board-presentation.ts`、`src/client/components/ResultModal.tsx`、`src/client/components/SeatRoster.tsx`、`src/client/key-result.ts`、`src/client/styles/game.css`、`src/client/styles/overlays.css`、`src/client/use-key-result.ts`
- `tests/client/key-result.test.tsx`、`tests/client/last-words.test.tsx`、`tests/client/result-batches.test.tsx`、`tests/client/settlement.test.tsx`
- `tests/e2e/browsers.spec.ts`、`tests/e2e/game.spec.ts`、`tests/e2e/result-batches.spec.ts`
- `tests/server/game-loop.test.ts`、`tests/server/visible-results.test.ts`
- `tests/fixtures/result-batches.ts`
- `RFCS.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-012.md`

#### VERIFICATION

首轮 `pnpm test` 的单元和组件 1593 项通过。随后 meta 在命令测试中再次运行单元时，`tests/server/selfplay.test.ts` C-186 连跑 30 局超出 5000 毫秒，导致 meta 69 过、1 失败。相同文件树、相同限制下先单独复现再完整重跑，均通过。未调超时、重试策略或删减覆盖。以下为实际重跑与本轮其余检查的输出摘录。

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm exec vitest run tests/server/selfplay.test.ts -t C-186
  Tests  1 passed | 18 skipped (19)
pnpm test
 Test Files  165 passed (165)
      Tests  1593 passed (1593)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 187ms
✓ built in 84ms
pnpm test:e2e tests/e2e/browsers.spec.ts   6 passed (2.0m)
pnpm test:perf   3 passed (3.6s)
pnpm test:e2e   37 passed (4.9m)
  ok 22 [chromium] › tests\e2e\game.spec.ts:332:3 › 猎人出局（回归：曾经卡死） › 玩家是猎人、夜里被杀后先发表遗言，再自己选开枪，且对局继续 (3.6s)
  ok 26 [chromium] › tests\e2e\result-batches.spec.ts:5:1 › 同批公开结果先确认开枪或自曝再入夜，长按不能顺带关闭下一层 (7.0s)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

Chrome、Firefox 和 WebKit 保留提速前 34 个项目及用例的相对顺序，叠加手机状态、释放局复盘、本轮同批结果共三项。八项加速用例合计 76.9 秒。未调用付费模型，未做实体手机、macOS VoiceOver 或真人听感验证。

### 8.28 第十一轮返工（2026-12-21，Windows）

分支 `codex/rfc-012-stage-and-focus`。产品负责人批准修复 C-332、C-333，保留松开后的主动操作。按 FR-53、F68 和 RFC-034 AC-1 在 §2.8 说明终局谢幕优先（C-334）。不改服务端时限、事件或权限。旧轮询覆盖新视图的反例按 §9.2 留在 RFC-035。

| 验收 | 修复与验证 |
|---|---|
| 11、24、26 | 牌桌持有同一个按键记录，弹层卸载到按键松开之间拦截重复的回车、空格和 Escape。保留记事板的输入行为。空遗言和已有草稿两组都检查零误发和焦点归还，新按回车分别仅发一次跳过或一次原稿。观战真相视图和菜单另验长按关闭、松开重开。 |
| 19、25 | 需确认的结果只接受「知道了」或 Escape。点遮罩保留确认焦点与原有阻塞，信息提示仍可自动收起。鼠标按浏览器连击次数判断。触屏兼容事件可能每击都报告一次，按实际指针类型记录，仅在跨层且相邻两击不超过 350 毫秒、距原点不超过 18 CSS 像素时拦截。改点另一位置、稍后再点、键盘和辅助激活不沿用前一击。沿用同批结果、入夜计时与 ready 顺序检查。 |
| 1 至 10、12 至 18、20 至 23、27 至 29 | 沿用 §8.26、§8.27 的席位、语音交接、术语、布局、提示、倒计时、降级及共享契约路径。未更改对应行为和既有验收阈值。 |

先在第十一轮待审提交的副本用真实种子 2 复现。菜单长按分别发送 SPEECH_SKIP、SPEECH，双击天亮或菜单外侧可跳过遗言。新增遗言组件测试首跑 4 失败、10 通过。桌面整局和三种手机浏览器初跑均失败。去掉结果遮罩关闭后，浏览器还会移走确认焦点。恢复焦点并补真实触摸后，Firefox 和 WebKit 的两击都报单击，故又加相邻触点和四次连点的回归。

修复后，构建产物配合本地 HTTP 服务重走 1280×800 的 7 条和 360×720 的 5 条路径。短按、450 毫秒后重复、未发草稿、对准底层按钮单击或连续点击等 11 条均无动作请求。松开再按回车一次才有 SPEECH_SKIP 200。真实整局另核对原话只发一次、开枪后进入复盘。手机用例使用同一种子的真实引擎投影，捕获请求，保留三引擎原生主路径。

隔离副本逐文件核对 725 个文件。在移除菜单保护时，原检查等到遗言框消失，90 秒才因填入超时失败。将断言前移至关菜单后，原超时不变。重新生成副本后，分别撤下松键前保护、菜单与真相标识、结果遮罩限制、鼠标连击、触摸识别、真实触点位置、连续触点续算和编辑例外，另用 Firefox 和 Chrome 的构建产物各撤回一项，11 次均检出。Chrome 在 3.3 秒内直接报多出 SPEECH_SKIP。每次校验字节恢复。破坏前后各通过 61 项和 4 项定向浏览器测试（16.4 / 16.7 秒）。

完整首轮 1605 + 70、性能 3、E2E 43（5.1 分钟）。补强请求断言后第二轮 42 项通过、WebKit 1 项失败。20 轮诊断复现 1 次。触点在 (152,675) 的菜单外侧，合成的 click 移到了 (139,662) 的菜单内侧，首击未关闭。把菜单专用的触点放在跳过按钮内、距底边 4 CSS 像素，点击前命中遮罩，关闭后验证同点确实是「跳过」，保留鼠标中心双击。补测真实触点仅移动 12 像素但 click 偏移，原保护两组失败。现按 pointerdown 的真实坐标判断，三引擎各独立重复 10 次。下列为最终结果。

#### 本轮文件清单（FILES CHANGED）

- `src/client/App.tsx`、`src/client/components/GameMenu.tsx`、`src/client/components/ResultModal.tsx`、`src/client/components/TruthModal.tsx`、`src/client/use-dialog-input.ts`、`src/client/use-key-result.ts`
- `tests/client/last-words.test.tsx`、`tests/client/result-batches.test.tsx`、`tests/client/truth-modal.test.tsx`
- `tests/e2e/browsers.spec.ts`、`tests/e2e/dialog-gestures.ts`、`tests/e2e/game.spec.ts`
- `RFCS.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-012.md`

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1605 passed (1605)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 288ms
✓ built in 140ms
pnpm test:perf   3 passed (4.5s)
pnpm exec vitest run (6 个客户端文件)   61 passed (61)
pnpm test:e2e tests/e2e/browsers.spec.ts tests/e2e/game.spec.ts --grep '连击|玩家是猎人'   4 passed (16.7s)
pnpm test:e2e tests/e2e/browsers.spec.ts --grep 连击 --repeat-each=10   30 passed (1.7m)
pnpm test:e2e   43 passed (5.3m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 76.5 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### 8.29 第十二轮返工（2026-12-22，Windows）

分支 `codex/rfc-012-stage-and-focus`。按已批准的 C-338 至 C-340 与 N1 处理。沿用术语来源、新手提示开关、公开结果顺序和原有时限。测试服务改动先在 `docs/process/TOOLING-TESTS.md` 记录验证计划，同一轮交付。没有变更玩法、可见范围、提交协议、生产服务或语音引擎。

| 验收 | 修复和复查 |
|---|---|
| 2、3、5、8 | 八个术语共用词表上方的空间和当前解释，保留键盘、悬停、点按、第二次点按关闭和描述关联。只在指针真的移动时切换悬停项。检查每个字符中心命中、按钮位置、菜单横向溢出和连续切换后的唯一解释。 |
| 11、24 至 26 | 记住按键开始时的编辑区，同一编辑区允许连续换行与空格。离开后拦截还没松开的键。发言框保留 Shift+Enter，忽略重复提交，输入法的 isComposing 和 229 交回浏览器。三引擎分别以空稿、有稿在记事板长按，用 Escape、关闭、遮罩离开，查焦点、原稿、请求和重新按键。 |
| 19、25、29 | 播报中自曝只让测试服务指定局的次夜脚本等到浏览器确认。复用原始语音准备、提交、观战、投票撤下和无代投断言。检查放行、意外中断及平行局，保留原有终局处理。 |
| 28 | 在 App 输入连续三条降级，前两次没有全局说明，第三次出现唯一的状态提示。既有回放、刷新后逐条标记的检查保留。 |
| 1、4、6、7、9、10、12 至 18、20 至 23、27 | 保留 §8.26 至 §8.28 的验收路径，复跑布局、朗读交接、议程、警长、计时、键盘、会话与权限。对比度自动化仍为抽样，见第十二轮 N2。 |

旧版在 Chrome、Firefox 和 WebKit 都会发出 SPEECH_SKIP，菜单分别多出 4、4、11px，六项新增浏览器检查全失败。两项组件检查也失败。真实种子 2 的单独诊断中，修复后 8 种关菜单与 5 种编辑序列松键前均为零请求。包含切换焦点、失焦、原位编辑、按键顺序与合成选字。实机输入法仍需人工复核。

初次修复后全量通过 1613 + 70，性能 3，浏览器 49（5.7 分钟）。额外检查连续切词时，WebKit 最多叠出八条解释。改为共用一条后，混用鼠标和触摸仍有 4/6 失败。Chrome 的触摸结束后给原鼠标位置补发 mouseover。另在 360×540 按 Tab 自动滚动让静止指针移入「刀」，抢走了「自曝」的解释，组件反例也失败。现在以指针移动、按键聚焦和点击分开处理。Chrome 从 320×568 到 1280×800 额外八档逐字检查通过。短屏按菜单内容坐标核对位置，保留系统滚到焦点的行为。

隔离副本分别撤回按键重复保护、两个选字分支、跨编辑区空格拦截、连续提示、气泡定位、观战文字和次夜等候。八项均检出并按原字节还原。35 项定向组件检查和 3 项 Chrome 检查在破坏前后均通过。另一次在三引擎术语检查间撤回共用解释、改回鼠标进入切换、改回单个词定位，三项也都检出。最后单独在本轮成品上改回 pointerenter，19 项组件检查中的 C-116 如期失败，还原后 19 项重回全绿。

第十二轮 N2 补测使用构建产物的真实脚本局，1280×800，按最邻近的不透明背景取值。首夜只有状态栏样本，日间发言后有 9 条正文，进席位页后有 9 个状态，再切到帮助查看解释。各类首个样本中，日间正文 13.15∶1、次要文字 5.93∶1、席位状态 5.82∶1、术语按钮 4.91∶1、解释 15.03∶1。已有首屏抽样未改，仍需单独检查进入席位和发言后的场景。

本轮曾在同一工作区把测试与浏览器检查并行执行。它们都会构建，按 WORKFLOW §6 只计探索记录。初稿 49/49，更新版 48/49。失败为 `voice.spec.ts:142` 的发言区互斥检查，原样单独 6 次通过。失败那一局未录逐帧数据，无法确认当时是否真的同现。保留原有语音路径与断言。

补查同一版本，页内每次 DOM 更新记录播报和输入，另用包含两个条件的同一次浏览器查询作对照。6 次逐帧诊断都未发现同现。仅在诊断中给原两次独立读取之间加 280ms，复现一次误报，10,270ms 只有舞台，10,769ms 只有输入框。在隔离副本故意去掉发言区保护，原检查也检测到重叠，同一时刻查询命中 22 次，逐次 DOM 记录命中 5 次。还原两局均为 0。分两次读取仍有跨越交接的可能，后续 035 的交接测试应同时取样，保持提前出现输入即失败。

#### 本轮文件清单（FILES CHANGED）

- `src/client/components/OnboardingHints.tsx`、`src/client/components/SpeechInput.tsx`、`src/client/components/TermHint.tsx`、`src/client/styles/controls.css`、`src/client/use-dialog-input.ts`
- `tests/client/app.test.tsx`、`tests/client/components.test.tsx`、`tests/client/last-words.test.tsx`
- `tests/e2e/browsers.spec.ts`、`tests/e2e/dialog-gestures.ts`、`tests/e2e/menu-interactions.ts`、`tests/e2e/voice.spec.ts`
- `RFCS.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`、`docs/process/TOOLING-TESTS.md`、`reviews/REVIEW-RFC-012.md`、`scripts/e2e-server.ts`

以下是按 WORKFLOW §6 串行核对的最终记录。隔离副本逐字节核对 726 个文件。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1613 passed (1613)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 221ms
✓ built in 141ms
pnpm test:perf   3 passed (4.7s)
pnpm exec vitest run tests/client/components.test.tsx tests/client/a11y.test.tsx tests/client/ux-fixes-home.test.tsx tests/security/no-hardcoded-terms.test.ts   44 passed (44)
pnpm test:e2e tests/e2e/browsers.spec.ts --grep 八个术语   3 passed (23.6s)
pnpm test:e2e tests/e2e/voice.spec.ts --grep 等待播报时狼人 --repeat-each=6   6 passed (1.2m)
pnpm test:e2e tests/e2e/voice.spec.ts --grep 语音队列显示时输入区隐藏 --repeat-each=6   6 passed (1.4m)
pnpm test:e2e --list   Total: 49 tests in 9 files
pnpm test:e2e:all --list   Total: 49 tests in 9 files
pnpm test:e2e --project=webkit --list   Total: 6 tests in 1 file
TOOLING-TESTS.md §复跑 1 / 2   22 passed (22) / 43 passed (43)
pnpm test:e2e   49 passed (5.6m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 70.1 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### 8.30 第十三轮复核后的按键修正（2026-12-22，Windows）

分支 `codex/rfc-012-stage-and-focus`。沿用上一轮获批的换行、选字、按键连发和跨焦点检查（AC-11、24 至 26，C-348）。第十二轮拦住了焦点仍在文字框和从菜单返回的情况，漏掉了原生按钮的默认点击。此次仅在发言表单的按钮处理 Enter、空格的连发与选字事件。保留编辑区本身、初次键盘激活、鼠标点击以及松键后另一次有意操作。没有加等待或改动接口、游戏时限、语音队列与服务器。

#### 操作与反例

- 已在评审版本 `75661eb` 的独立副本重现。Chrome 首夜猎人（种子 2）写了遗言，Shift+Enter 换行后先松 Shift，用 Tab 移焦。回车仍按住，发表与跳过分别收到 200。直接在两按钮按住回车时，等候约 700 毫秒才送出请求，原实现各产生两笔版本 60 的动作，分别收到 200、409，页面提示“该动作已经应用过”。服务端没有写入两次。留在输入框的对照仅 200。移除原有输入框的重复键保护也会使空稿和有稿两个组件检查失败，还原后恢复。
- 新增跨焦点断言，旧代码两个组件场景和三引擎浏览器用例均失败。修正后，种子 2 的发表与跳过按钮在松键前没有提交、保留草稿，松开再按分别只提交一次，均为 200。直接长按两按钮和文字框的慢请求复验各只有一次，均无报错。另用鼠标在按钮按下、拖回文字框再松开鼠标，分别测种子 2 遗言和种子 13 普通发言的两个按钮。原先四次均在松键前误发，修复后四次都只在松开回车重新按下后收到单次 200。
- 在 360×720 与 1280×800 各用 Chrome、Firefox、WebKit，覆盖空稿、有稿和两个按钮。旧版换行与空格两组共 48 次出现按钮点击，另 24 次模拟选字后的重复键没有被阻止。只移焦不连发的 48 次对照没有动作。修复后 72 次均只留下有意输入的内容、无误点或误发。模拟输入法事件不等于实体输入法验证。
- 三引擎的手势用例同时检查原生点击和动作请求。真实普通发言沿用原有键盘开局路径，移焦到发表和跳过按钮后返回文本框，删去换行并主动提交，在响应里按版本与座号核对新增公开发言只有一条且正文吻合。原有按键、发言框隐藏和猎人的鼠标提交检查保留。
- AC-2、3 增强术语检查（第十三轮 N1）。遍历词头和解释，先按 `TERMS` 比对齐全且非空，再逐字检查是否在菜单可见区域。原有连续点击、悬停、按键与读屏关联检查保留。其余验收同 §8.26 至 §8.29。N2 的对比度自动采样范围仍有限，昼夜实色检查与本轮评审的真实文字抽样详见评审记录。

比对独立工作树中 727 个受版本控制的文件，均与待交付代码一致。在隔离副本中逐次撤销连发、空格、跳过按钮、合成态、键值 229 的保护，另测连首次激活也拦截、取消真实普通发言的按键保护、只删垫飞释义保留词头。8 次均在目标断言失败。逐次恢复原始字节，前后各过 19 项组件测试和 3 项 Chrome 检查。与上次 55 项对照只增加三引擎各一次的按钮用例，执行结果与 58 项清单逐条一致。

#### 本轮文件清单（FILES CHANGED）

- `src/client/components/SpeechInput.tsx`
- `tests/client/last-words.test.tsx`、`tests/e2e/browsers.spec.ts`、`tests/e2e/menu-interactions.ts`、`tests/e2e/game-keyboard.ts`
- `RFCS.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-012.md`

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1613 passed (1613)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 321ms
✓ built in 129ms
pnpm test:perf   3 passed (4.7s)
pnpm test:e2e tests/e2e/browsers.spec.ts tests/e2e/game.spec.ts --grep '长按回车或空格移焦|Tab 能到发言区|八个术语'   7 passed (31.3s)
pnpm test:e2e --list   Total: 58 tests in 9 files
pnpm test:e2e   58 passed (6.2m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 73.4 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### 8.31 第十四轮复核后的二次确认与文字对比度（2026-12-22，Windows）

分支 `codex/rfc-012-stage-and-focus`。按已批准的整局按钮返工计划处理 C-358 和 N1（AC-11 至 13、24 至 26、29）。用键盘选中 9 号后，只有松开再按或另一次主动操作才能确认。上一轮只在发言表单本地消除重复按键，没有覆盖以原生点击、控件快捷键或单行表单提交为入口的其他操作。

牌桌现有的捕获监听提前识别按钮上连发的 Enter、空格、选字状态与键值 229，既阻止默认点击，也避免继续交给按钮自己的按键处理。单行文字表单只阻止会隐式提交的重复回车。保留选字、原位空格、换行、Tab、首次激活、独立辅助技术点击与菜单、结果卡的既有按键跟踪。单独使用发言框仍有相同的按钮保护。没有冷却时间、服务端改动、接口改动或新增玩家可见信息。时限、资格、狼票暂选和语音路径未变。

#### 旧版对照

- 主会话另取 `9ba1c6a` 独立副本核对 727 份文件。在 1280×800 Chrome 的猎人局（种子 2）和白天表决（种子 13），用 Tab 抵达 9 号，回车按下选中，再 Tab 一次。两局在移焦时均无请求，回车尚未松开时连发便产生 200，分别落下 #64 `HUNTER_SHOOT` 和 #67 `VOTE_CAST`（1 → 9）。若只移焦再松开，两局保持零请求，重新按下才各产生一次 200。已选 9 号再按住空格移焦，重复空格后抬起也分别产生上述动作。
- 360×720 的种子 13 输入框用 Shift+Enter 换行。先松 Shift，按四次 Tab 到自曝，再一次到确认。重复回车打开和确认，松键前已收到 200、#60 `SELF_EXPOSE`、#61 `PLAYER_DIED`。无重复键的对照中，换行和草稿保留，只有主动确认才送出动作。
- 第十三轮发言与遗言修复继续生效。单独撤下按钮选字判断令空稿和有稿两例失败，恢复前后的两个原用例都通过。
- 在 `897f760` 中保留共用输入代码，另取种子 13 的一条狼聊草稿。鼠标点提示，按住回车，Tab 一次进狼聊框，连发一次。Chrome、Firefox 和 WebKit 均在抬起前出现 `WOLF_CHAT` 200 并清空文本。无连发的对照下三引擎均保留草稿，松开重按仅 1 次 200。
- 在 `897f760` 的猎人局保持 9 号选中，空格按下再 Tab 到确认，三引擎在没有重复按键而直接抬起时均无请求。单独在确认上长按并连发后仍无请求，抬起才发生一次 #64 `HUNTER_SHOOT`、200。

#### 修正与验证

- 本轮三项新组件检查在改动前全部失败。初次类型检查提示当前断言类型缺少 `toHaveValue`，改用输入框本身的值。三引擎各三项新浏览器检查在改动前逐一失败，分别多出一次原生确认点击、误开自曝二次确认、清空狼聊草稿。修正后定向 107/107 和 12/12 通过。浏览器用例依次从规则引擎推进，将 `project` 的本人可见投影送入正式页面，检查原生点击、按下与释放、草稿、动作类型和目标。另在经过真实接口的投票及开枪局核对请求版本之后的新增事件、本人席号与目标。保留原有选中、改选、鼠标操作、真相入口和完整终局检查。
- 在投影页面上核对三引擎 360×720 的警长报名、查验、用毒和狼票共 12 组。选择再移到确认，回车连发四次，重新按下才各报一次报名、查验或用毒。狼票仍先送一条 `confirmed:false`，主动确认才另送 `true`。此处核对的是客户端发出的动作。
- 真实脚本局另用正式构建走完三种浏览器。1280×800 下，开枪和投票各先按住回车选 9 号，Tab 到确认，连发 3 次后松开。再回到 9 号，按住空格移焦、连发并放开。最后按住回车，在确认按钮按下鼠标，拖至页面左上才抬起。Chrome 与 Firefox 随之聚焦确认，WebKit 须再 Tab。全程均为零请求。此后猎人取消再选、用回车确认，投票用空格确认。让请求等候 350 毫秒，猎人继续按住并连发，投票在抬起空格前无动作。各只送出一次，三引擎均收到 200 和 1 → 9 的新事件（开枪 #64，投票 #67 / #67 / #68）。猎人收到回执后仍按着同一次回车，未连带触发别的动作。
- 同样三引擎的狼聊均保留原草稿，松开后重新按回车才各收到一次 200。360×720 普通发言里 Shift+Enter 换行后，Tab 到自曝再连发，按钮没有进入确认态，零请求。重新按下打开、再主动确认后均只收到一次 200，包含本人自曝和出局。Chrome 和 Firefox 分别为 #60 / #61，WebKit 另有 9 号的 #60 发言，本人事件为 #61 / #62。
- 保留开局检查，要求夜间顶栏标签和值分别可见。白天复用已有的 1280×800 和 360×720 无菜单席位用例，跑完原检查才打开菜单。用 `@对比度` 标记供定向检查，原 34 项的标题和各自的浏览器均未改名。对白天顶栏、发言座号、正文、时间、菜单席位状态、八个术语触发键和展开的解释分别要求可见样本。文字区域中心必须命中自身或后代元素。向上合成底色至实色，按每份样本实际前景色与底色核对 4.5∶1。未支持的图案底色和额外透明度会令检查失败。配色、术语完整性及首屏预算的静态或专项检查继续执行。
- 独立副本按 731 个文件逐个核对。逐次撤下按钮连发、两种选字信号、单行表单和快捷键保护，改为拦截首次按键或阻断多行换行，共 7 次均被检出。还原前后各 22 项通过。单独撤去表单本地保护，原有 19 项遗言检查因整页提前拦截仍全过。为此补了独立挂载的正反测试。再在逐文件相符的新副本中撤去同一保护，该项失败，其余 3 项通过。变动前和逐字节还原后均为 4/4。
- 浏览器另做四项反向验证。只防回车和漏掉确认键分别在空格释放和回车连发处多出一次点击。将座号设为和底色相同，实测 1∶1 触发失败。只隐去正文时可见样本数为 0，也触发失败。每项后还原，前后 Chrome 定向各 5/5（18.5 / 18.2 秒）。其余验收沿用 §8.26 至 §8.30。

#### 本轮文件清单（FILES CHANGED）

- `src/client/use-dialog-input.ts`、`src/client/components/SpeechInput.tsx`
- `tests/client/action-keys.test.tsx`、`tests/e2e/action-keys.ts`、`tests/e2e/browsers.spec.ts`、`tests/e2e/game-keyboard.ts`、`tests/e2e/game-layout.ts`、`tests/e2e/game.spec.ts`
- `RFCS.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-012.md`（第十四轮独立评审原文）。

本轮两份受检版本只差 `tests/client/action-keys.test.tsx` 的独立挂载检查。浏览器测试、操作实现、构建输入及锁文件完全一致。另按相对路径和 SHA-256 核对两份正式构建，98 个文件全部相同。完整浏览器测试在原树串行执行，增加独立挂载检查后在隔离副本重新执行全量类型、静态、单元与工具、构建及性能检查。输入法信号由合成事件验证，未接实体输入法或物理连发设备。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  167 passed (167)
      Tests  1619 passed (1619)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 210ms
✓ built in 302ms
pnpm test:perf   3 passed (3.8s)
pnpm test:e2e   69 passed (5.6m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 55.3 秒。新增的 9 项跨焦点检查合计 8.38 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### 8.32 第十五轮复核后的菜单焦点归还（2026-12-22，Windows）

在 `codex/rfc-012-stage-and-focus` 按获批的阶段切换、共用按键和相邻入口范围修复 C-373。底层投影仍可处在同一个夜间阶段，不能靠阶段名判断焦点是否有效。沿用原有键位、术语、配色、按键连发保护、同一手势隔离、计时、动作、语音、接口与权限。随本轮验证纳入独立维护分支至 `039a132`，仅涉及开发流程及 C-186 离线回归检查。产品代码不读取该检查的等待上限。

#### 复现与范围

- 在 `5fd41fb` 副本比对 731 份文件。Chrome、Firefox、WebKit 三端各跑 360×720 狼聊跨狼票、1366×768 遗言跨开枪和 360×720 菜单收起引导。使用实际服务端和投影，前两种分别长按 Esc 和回车关菜单，第三种在菜单内回车。9 次焦点均落在 `BODY`，没有发动作。6 次同一回合回草稿或从常驻菜单按钮进入的对照正常。另在浏览器分别模拟原框禁用、隐藏、原本未聚焦，从遮罩、关闭键、Esc 关闭，9 次均丢焦。
- 抽查本轮评审 M05 和 M21。分别颠倒表单关联判断、撤去菜单初始聚焦，分别触发 1、2 项对应失败。另撤按钮连发保护和菜单关闭归还，分别失败 3、1 项。核对每次摘要，组前和还原后 7/7。首次指定 unit 项目未收集客户端测试，已更正为 client。原评审记录中的 C-186 超时与原配置复跑均保留。

#### 改动与验证

- 菜单与公开结果共用焦点恢复。保留上层结果的优先级，原控件仍在当前区域、可聚焦且实际接手时回到原处。菜单的原入口已失效时回常驻菜单按钮，新回合仍由玩家自己决定。结果卡保留原有下层对话框及当前操作优先顺序。关闭新手提示时，已选的帮助页签在原按钮消失前接手。
- 原版 4 条新增组件检查失败，3 条 Chrome 路径在对应的帮助或菜单按钮处失败。修复后组件 7 文件 74/74。三引擎 9/9，含原术语检查。新增的回合交接从真实种子生成同一局的两个投影，前后版本递增，由游戏轮询切换。验证原框有效与消失、无意点击、原草稿、焦点圈与中心命中、重新按键才暂选。实局投票同时看确认键的原生点击次数、请求和本人事件。
- 上述 9 条实局在修复后均聚焦可见按钮，之前的 6 条对照继续成立，模拟的 9 条失效路径均回到常驻入口。Chrome 另设狼聊 100 秒、狼票 20 秒，测试服务的准备门槛与开票延迟为零，保留队友待播语音。开菜单收起引导后焦点留在帮助，进入狼票用时 100409ms。关菜单及 550ms 后均有焦点圈，无动作请求。该补验只核对焦点，计时精度按服务端用例验证。
- 在 `79148a2` 的隔离副本上叠加待交付补丁，比对 732 个文件。只撤常驻入口、聚焦结果核对、新手提示回焦或原入口优先，组件分别有 4、1、1、1 项失败。菜单改为先找新行动后，两项交接用例都失败。撤按键捕获则实局投票立即测得确认被点击 1 次，预期 0 次。6 处均按字节恢复。组前及还原后组件 21/21、Chrome 4/4，副本核对收回。

#### 保留的浏览器失败记录

首次全量 73/75，耗时 6.3 分钟。Chromium 主路径在 `waitForMyTurn` 超时，页面显示 8 号播报中、还有 1 条，1 号余时 120 秒。同一期间另一工作树也在跑浏览器，不能单凭这次失败断定具体原因。原样错开单跑后 1/1，场景用时 43.4 秒。原始语音路径、等待上限和断言均未改动。

同一轮的配音专项在 `voice-tts.spec.ts:115` 拦截轮询读取响应时出现 `apiResponse.json: Response has been disposed`。用本地临时 HTTP 响应核对，读正文前先释放请求上下文或响应自身均能触发同样错误，先读取再释放则两次正常。未取得失败当次的完整释放时序。原脚本独立执行 `--repeat-each=3` 为 3/3。未吞掉读取错误或关闭语音检查。以下报告完整复跑结果。

#### 本轮文件清单（FILES CHANGED）

- `src/client/board-focus.ts`、`src/client/components/GameMenu.tsx`、`OnboardingHints.tsx`、`ResultModal.tsx`。
- `tests/client/game-menu.test.tsx`、`tests/e2e/action-keys.ts`、`browsers.spec.ts`、`menu-interactions.ts`、`game-keyboard.ts`。
- `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`。随附独立评审者原样追加的 `reviews/REVIEW-RFC-012.md` 第十五轮。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  167 passed (167)
      Tests  1623 passed (1623)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 224ms
✓ built in 93ms
pnpm test:perf   3 passed (4.1s)
pnpm test:e2e   75 passed (6.2m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 81.9 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。第十四轮的 69 项均保留。新增 2 条交接用例在三种浏览器合计 4.866 秒。

### 8.33 第十六轮复核后的首夜身份与键鼠焦点（2026-12-22，Windows）

按已批准的菜单、按键移焦、手机阅读与相邻入口范围处理 C-374 和 C-375。前置 011 已通过评审。保留第十六轮原记录、原时限、手势保护及全部玩法。这里仅校验可读性、点击和键盘路径，观星室构图仍随 036 单独验收。

#### 复现与范围

- 在 `efe1c93` 的独立副本用种子 13 和可控朗读保持首夜第一句。360×720，三引擎展开身份，角色、目标、技能分别只命中 0/5、0/18、0/11 个字，滚动后仍被挡住。键盘关闭菜单后按钮九点全部未命中，点击中心打不开。与 C-363 同因，直接纳入 `3d54cae` 的手机侧栏、舞台分行和身份卡内部滚动。
- 同局鼠标进入狼聊，Esc 打开菜单，等转狼票再 Esc。Firefox 1280×800 和 360×720 在 220、550、1100 毫秒均能聚焦和实点，但看不见圈。种子 2 在桌面和手机从遗言转开枪同样复现。Tab 进狼聊或在菜单先按 Tab 的对照正常。另测点击菜单入口或帮助后用 Esc 退出，Firefox 也可能没有焦点圈。组件上原有失效入口保护仍有效。抽查第十六轮 M03，独立副本只把聚焦后的实际检查改成成功，摘要 13abcbe → c7fe42c，`game-menu.test.tsx:130` 在模拟聚焦失败时收到页面根部，1 项失败，退出 1。变异前与按字节恢复后各 7/7。
- 牌桌原有输入监听记录键盘导航。按键触发的程序聚焦也使用同一主题的 3 像素焦点圈。浏览器原生判断保留，点按和卸载时去掉额外提示。重复按键和选字不作为新导航。没有改变聚焦顺序或新设键盘拦截。

#### 改动与验证

- 首夜由原引擎按种子 13 生成 7 号狼聊，只向浏览器交出 1 号的投影。用可控语音核实确有一句在播，逐字核对角色、目标、End 后的技能和队友。卡片不收起时按键打开菜单，Esc 返回检测焦点圈和九处命中，真实坐标点击中心再开菜单。另在游戏服务 100 秒讨论环境复测手机首句，三引擎角色 5/5、目标 18/18、End 后技能 11/11 和菜单九点均正常，未发动作。
- 菜单期间继续接收同局最新投影，普通输入框与遗言框保留纯键盘路线，另加鼠标进入后用 Esc 交接。旧版组件 41/42，首次三引擎 13/15。Firefox 狼聊看不见圈，首夜从页尾一直向前 Tab 会反复经过浏览器边界和输入区。改由「准备完成」Shift+Tab 到顶栏，再正向 Tab 到菜单，另确认合成器确实开始第一句。旧版 Firefox 4/5，失败落在交接后的入口，位置正确但无圈。调试使用 tsx 直传类定义时有过运行时辅助函数缺失，未把那次当作语音证据。
- 修复后组件 42/42，Chrome、Firefox、WebKit 定向 15/15。另从首页开真实脚本局，种子 13 用受控语音保持队友第一句，等 8 秒讨论时限结束，种子 2 用受控结束回调过竞选，等 3 秒遗言结束。狼聊共 6 局，猎人共 8 局，覆盖三端、手机与桌面、Esc、Tab 和回车对照。菜单及返回后均有 3px 实线，返回点可命中，观察区间没有玩家动作。首次用 5 秒讨论未等首句出现，Tab 对照没在时限内到达，不计入这组结果。
- 独立副本核对 736 份文件与待交付内容相同。分别撤去键盘标记、点按清理、卸载清理，`tests/client/action-keys.test.tsx:35,37,41` 各失败一次。撤去补充的焦点样式，Firefox 在 `tests/e2e/action-keys.ts:270` 得到 `ring: false`。把展开卡片缩回菜单宽度，首夜文字检查第 335 行失败。五项退出码均为 1，逐次按字节还原和校验摘要，组前和恢复后分别为组件 42/42、Firefox 5/5。

#### 本轮文件清单（FILES CHANGED）

- `src/client/use-dialog-input.ts`、`src/client/styles/global.css`。
- `tests/client/action-keys.test.tsx`、`tests/e2e/action-keys.ts`、`tests/e2e/browsers.spec.ts`。
- `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`。保留独立评审者原文 `reviews/REVIEW-RFC-012.md` 第十六轮。起点为已包含手机阅读改动的 `3d54cae`。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 254ms
✓ built in 97ms
pnpm test:perf   3 passed (4.1s)
pnpm test:e2e   93 passed (6.6m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 65.1 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上一版的 84 项标题和顺序均保留。新增 3 条三引擎用例共 9 次，合计 9.36 秒。本次未调整识别长预览、播报区快捷键和公开记录跳转，按 032 的单独评审与测试计划处理。

### 8.34 第十七轮复核后的横屏菜单与桌面长卡（2026-12-22，Windows）

第一夜，玩家想在选人前查清楚身份和技能，或选好后再查一次余量。按已批准的同一入口、手机与桌面、短屏、键盘与触控范围处理 C-394 和 C-395。前置 011 已通过评审。未改对局时限、身份权限、提交动作、狼队讨论、语音路径和结果弹窗。正式构图按 036 验收。

#### 复现与范围

- 起点 `999ebc1`。独立工作树核对 736 份文件。复测第十七轮探针 P1，单独撤去按键标识，摘要 a2c81a02 → cfdccbcc，`tests/client/action-keys.test.tsx:35` 预期 true 收到 false，退出 1，按字节恢复。正例在前后均通过。
- 从首页开离线演示，种子 13 保持 7 号第一句。到投票时 720×360 主区只有 12、10、5px。展开和收起后重新取按钮中心直接触控，三端六次均打不开。种子 15 的用药与 4 的查验只剩 24、24、17px。1024×600 的女巫卡内高 139px，内容高 271、272、271px。按旧样式滚轮到底仍差 132、133、132px。
- 用新用例先验旧版。最初横屏检查先碰到未选择时禁用的确认按钮圆角。区分可操作与禁用后，三端横屏均在菜单的九点命中处失败，矮桌面均在滚轮后仍未到底处失败。原有目标、角色、技能、队友和可见焦点检查保留。

#### 修正和实测

- 固定视口的主区给菜单、吸顶标题和正文留出高度。长操作区独立滚动，矮桌面允许右侧舞台与记录超高时继续查阅。横屏收紧重复卡片和行间留白。320px 高时把确认区排到候选右侧。保留头像、座号、姓名、提示和确认。身份卡自身支持滚轮、触控与 Tab，卡片本身的 Home 和 End 不把外层菜单一起带走。
- 最终代码树 `f0cbac1c`，两份独立副本与 738 份受控文件逐项核对。重走首页种子 13，使用受控语音保持 7 号发言，测试服务讨论 9.8 秒、狼票 60 秒。主区变为 167、167、160px，打开的卡内可用 102px。展开及收起后三端菜单各 9/9 命中，6 次浏览器模拟触控中心均能打开，Esc 聚焦原按钮，7 号仍在播报，零额外动作。
- 另用首夜狼票、女巫、查验的引擎投影，在 Chrome、Firefox、WebKit 分别检查 568×320、640×360、720×360、844×390、360×568、360×640、360×720、1024×600、1024×700、1024×768、1280×650、1280×800。108 组都能在卡内一次读完每一段，按钮九点、横向宽度与底栏操作符合预期。自动回归另查键盘、滚轮、菜单实际点按、暂选跨尺寸保留，查验后读到本人对 2 号的记录。
- 并查狼聊、发言、遗言、开枪、放逐、上警、警下投票七条共用路径。前六条取引擎投影，警下投票为可见字段夹具。三引擎各跑七个视口，147 组中可用控件需要滚动才命中中心的从初版 51 组降至 0。63 组输入均保留草稿，21 个页面均未代发。最小的 568×320 有 7 组保留 3 至 16px 纵向滚动，不能据此断言全部内容同时展示。尚未验证手机软键盘弹起后的实际可视高度。
- 静态检查发现测试事件数组声明可用 const，已改正。合并短屏样式时「不用药」的圆角使三端按钮边缘断言失败。保留可用按钮的九点标准，改为短屏操作使用 10px 圆角。调整时首次单元检查正在运行，随后在同一最终版本的干净副本复跑。此前的通过数不代替最终版本证据。
- 同版隔离副本先跑三引擎「夜间查看身份」6/6。逐项变异，移除横屏布局时六个可投目标均有边缘不命中。播放中把卡片高度改为 12px，`action-keys.ts:314` 收到 false。取消桌面卡片自身滚动，滚轮后仍差 132px。移除桌面 Tab 入口，WebKit 读到 inactive。让 End 仍留在顶端，距末尾 60px。共五次各失败 1 项，命令退出 1。逐次还原原始字节并核对摘要，最后三端 6/6。

#### 本轮文件清单（FILES CHANGED）

- `src/client/components/IdCard.tsx`、`src/client/styles/global.css`、`src/client/styles/layout.css`、`src/client/styles/idcard.css`、新增 `src/client/styles/short-table.css`。
- `tests/e2e/action-keys.ts`、`tests/e2e/browsers.spec.ts`、新增 `tests/e2e/identity-window.ts`。
- `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`。原样保留独立评审者的 `reviews/REVIEW-RFC-012.md` 第十七轮。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 211ms
✓ built in 86ms
pnpm test:perf   3 passed (3.9s)
pnpm test:e2e   99 passed (7.0m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 72.9 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮 93 项标题与相对顺序保留。新增两条身份路径各跑三引擎，用例本身合计 12.9 秒。

### CR-030 · 矮桌面与横屏重新展开记录（2026-12-22，Windows）

按已批准的短屏展开、横竖切换、长话与思考提示、同一原因相邻入口一起修验的计划执行（RFC-032 第五轮计划第 2、3、5 项，FR-51、UI-7）。两处都影响共用牌桌的记录入口，按第十八轮评审归属在前置 RFC-012 AC-9 验证。后续 RFC-032 同步这一版，继续查降级提示、语音输入、播报单步和同席遗言。在 `codex/rfc-012-stage-and-focus` 处理，沿用客户端可见投影、已有单列与两栏划分，未更改规则、时限、语音来源或权限。

#### 原提交与隔离复现

对照 `90b99ab` 的 738 个受控文件。用独立工作树核对 `18be6b6d` 原始字节、构建及第十八轮评审的失败路径。首个附加脚本尝试加载后续版本才提供的录音替身，脚本在测试前失败。去掉无关的录音符号，在原版重新运行。按 2 号上一句、3 号长发言、4 号思考或连接波动的顺序检查。

- C-396。七种桌面尺寸、三引擎、思考和同步提示及撤去提示共 63 组。1024×600、1280×650、1024×700、1280×720 有实时提示时，24 组列表实高都为零。另有 10 组虽非零高，仍看不到一整行。1100×800 与 1280×800 能读。
- C-397。狼人和村民各按五种尺寸，先滚到主区末尾，再从按钮中心触控、鼠标点击或用键盘收起和重开。不使用点击前的自动滚动纠正位置。原版 90 次都能先看见原话，36 次重开后正文离开可见区。Firefox 和 WebKit 的 568×320、720×360、844×390 全部命中。两种竖屏与 Chrome 的三种横屏可读。
- 抽查按键与身份卡。三份组件检查在撤销按钮连发保护前后各 26 项通过，撤销时 5 项因事件未拦截失败。矮桌面女巫用药的 Chrome 检查在撤销卡内滚动前后各通过 1 项，改为隐藏溢出时末端相差 132 像素，超出允许的 1 像素。分别按原字节还原并核对摘要。

#### 从定向失败到修复

- 首先在讨论分支含相关交互的版本上试排。试排之前 162 个桌面组合里有 60 处零高，86 处看不到完整行。加入根据主区剩余高度压缩台词、合并记录头部和频道的规则后，第一次虽然已有正文，思考提示仍超出约 7px。调整样式顺序后，额外抽查的 306 组均有整行正文，实时提示完整，无主栏溢出。共用修正及其回归带回牌桌前置，保留短屏身份及菜单的独立路径。
- 在 `90b99ab` 先加两条浏览器测试。三端矮桌面都在「1024×600 正文」失败。Firefox、WebKit 横屏在「568×320 展开后直接看见原话」失败，Chrome 通过。通过高度分配及主动展开后定位，三端 6/6，原身份与阅读检查 15/15。第一版副本另撤销两处修正各命中一项，前后均为 2/2。
- 初版 `01f2e265` 未通过全套组件测试。1627 项通过，`playtest-ui.test.tsx` 与 `reading-state.test.tsx` 各一项失败。直接在整块记录调用 `scrollIntoView` 会额外滚动。再测已轮到自己、横屏已有完整记录的情况，列表已到末尾，外层仍会盖住最后一行，三端都能用新增断言重现。
- 保留这两条旧断言。现在只响应主动展开、切频道与点新消息，先算出当前列能显示的高度，装得下就显示整块，装不下就对齐原话。只滚动实际裁切的主区或桌面舞台栏，不移动整页。滚动列表、确认自曝、菜单定位和播报各自保留原有逻辑。组件定向 18/18，浏览器定向 9/9。
- 改后重做 90 次横竖屏开合，90 次都有整行与提示，列表保留在可见区域，页面未滚走。桌面 63 组均可直接读，最小列表内高 48px。另查私聊与公开频道间的切换，六种尺寸、三端均在主动点「有新发言」后显示列表末尾。加入两条发言时 18 组都保持原列表位置且计数 2。两种横屏下轮到本人会因输入区出现而缩短可见区域，未主动要求阅读时不自动移动主区，点新消息后会直接露出正文。
- 附加试验中，第一份跨频道脚本未成功运行。修正脚本后在白天给本队补私聊，频道回到公开页，测试预期的六条没有出现。又在同一发言顺序追加两条本人的话，切换内容高度时 WebKit 一次位置改变。这两种构造未按正常发言顺序走，未当作通过证据。改用 2 至 6 号的长发言后，追加 7、8 号，再按上一段比较两频道和交接。出局后不自动播放私聊与主动查阅的组合由 RFC-035 验收。

#### 隔离反证

- 与 `ed2a1ec7` 同索引的副本比对 739 份文件。Firefox 定向三项前后通过，撤去桌面空间规则或禁止主动阅读定位，各命中一处。另试总按整块记录定位，已有末行检查仍通过，不能用它证明首行。随后补上两轮：
  1. 用户确认读记录时跳过过高的卡片，以及改回调用整块的 `scrollIntoView`。两处分别使 568×320 本人发言的重开末行断言失败，前后同一条正例通过。
  2. 同一横屏发言场景，追加三端、两频道、三尺寸的首尾分开采样。实际构建中保留列表高度和原滚动值，直接验正文行。强行改为总对齐整块记录，568×320 和 720×360 的两频道首行三端共 12 次不可见。其余 24 次正常，退出 1。还原前后正例各 36/36。此项为独立补证，首行保护在 RFC-032 的短屏与 Home 测试中继续固定。
- 逐处恢复原字节并核对文件摘要。没有改写既有评审结论。

#### 桌面标题与频道

- `ed2a1ec7` 的单元与客户端 1629、工程 70 和性能 3 项通过，完整浏览器 104 通过、1 失败。首夜真实开局进入狼聊，桌面 1280×720 被套用紧凑的隐藏标题规则。区域在但找不到标题。保留 `game.spec.ts:43` 原断言，给三端的矮桌面另加对标题可见和命中的检查，先看到 3/3 失败。调整桌面布局，让标题、频道、新消息和收起并列。首夜、切频道与矮窗口定向 10/10。
- 共用短屏规则放在 `short-table.css` 后核对最终索引 `a8f6b179` 与独立副本的 739 个文件。四项分别撤去桌面标题、桌面空间规则、手动展开定位和过高面板的定位，各自命中一项。Firefox 前后三项通过，改动均按字节回退。
- 另查静音时读到列表开头，追加 7、8 号发言，轮到本人写草稿。七种桌面尺寸、两频道、加新消息和回到最新，共 84 次采样。标题和两频道可用，主动切换及回到最新后原话可读。1024×600 的三端在输入区刚出现时，滚动值未变、提醒显示两条，但署名下方的旧正文离开可见区。等待 400ms 后仍存在。尝试把署名和长话排在同一行，84 次均能看到正文。这里没有主动要求切换或重开记录，不让新消息替玩家移动外层。此项归入正在返工的 RFC-032 新增计数与阅读位置的回归，试排未计入本次交付。

#### 本轮文件清单（FILES CHANGED）

- 局内记录 `src/client/components/SpeechFeed.tsx`，局内样式 `src/client/styles/game.css`、`stage.css`、`phone-discussion.css`、`short-table.css`。共用窄窗口规则，长话在自己的区域滚动，思考与异常保留可见提示。
- 浏览器 `tests/e2e/browsers.spec.ts`、`tests/e2e/mobile-reading.ts`、新增 `tests/e2e/reading-space.ts`。
- `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`。保留 `reviews/REVIEW-RFC-012.md` 第十八轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 196ms
✓ built in 73ms
pnpm test:perf   3 passed (3.7s)
pnpm test:e2e   105 passed (7.3m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 77.2 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮的 99 项标题和顺序保留。新增两条在三引擎共 6 项，用例本身合计 16 秒。

### CR-030 · 记录与台词的键盘翻读（2026-12-22，Windows）

沿用已经批准的阅读、舞台滚动与焦点计划（RFC-012，RFC-032 第五轮 1、2、3、5 项）。先在前置 012 处理共同入口，后续 032 继续补播报单步、录音预览与原话查阅。按 FR-18、FR-51、NFR-6、F30、A11Y-1 至 5 及 AC-9、11、20 验收。只改已有舞台和记录的呈现与操作。无服务端、时限、资格、权限、接口、声音来源或播放顺序变化。

#### 在原版复核

核对 `bf92cde` 的 739 个受控文件，树 `93b206fc`。在独立副本抽查上轮两条 Firefox 回归。撤掉矮桌面容器，1024×600 正文不可读。撤掉主动定位，568×320 展开后正文不可见。分别恢复文件并核对摘要，撤销前和还原后均 2/2。保留第十九轮评审原文。

- C-398。种子 13 从首页进局，缩短测试朗读与夜间准备，真实界面内保留草稿。三端在 720×360、568×320、844×390 与 360×720 检查首尾、收起重开和切频道。48 个检查点中 34 个焦点或轮廓超出主区，5 个看不到对应首尾字。另用长发言和双频道投影，比对发言、投票和重投。按七个横屏尺寸、两种阅读位置、四次操作与三引擎合计 504 次，372 次焦点不完整、63 次对应原话不可读。取样前先确认原始列表确已到头或到底，未采用只等偏移大于零的初次试排结果。附加检查有一次用了作用域外的窗口宽度，修正脚本后重新取样。
- C-399。读五条长话的开头，追加两条，键盘选择「有新发言」。五个尺寸三端 15 次激活后焦点都落到 body。紧接着 Home 不能回到首行。
- C-400。当前台词 234 字。WebKit 从台词按钮 Tab 到「下一条」，无法停在滚动正文。Chrome、Firefox 可另外停在正文。三端直接在台词按钮上翻页，五个尺寸共 15 次均未看到末字。逐字生成中的长话在 WebKit 也缺键盘入口。

#### 先失败，再检查完整操作

在原版加三条浏览器检查，三引擎均在按钮中心不命中、列表未获焦或按方向键后滚动量仍为 0 处失败，共 9/9。保留在原版通过的触控、鼠标、播报、身份、菜单、长话和首尾行断言。共用投影从 mobile-reading 提取到 channel-history，按原默认路径提供七条公开发言与四条私聊。新测试没有改动主路径或原始声音专项。

1. 矮窗口按主区剩余高度分配记录区，够宽时将正文与署名并排。激活新增提醒时，仅当焦点仍属于即将删除的按钮，才交给对应的列表。首版浏览器 16/18，Firefox 和 WebKit 切回公开后继续按首尾键仍会滚到外层。两端都落在列表检查，Firefox 末端超出可读区约 4.9px。改为键盘主动指定首尾，保存当前频道位置，检查 Tab 抵达时及按键后两个时点。三端定向 9/9。首版组件 51/51，类型通过，删除提取夹具后多余的导入解决静态检查。第二版 `c4af69d6` 测试 1629+70，六个撤除用例均命中。首页实局在发言、投票各走一次，三端各四个横竖屏反复翻到首尾，288 个取样点的焦点和对应正文均可见。
2. 追加的村民单条检查在 WebKit 遇到「有新发言」无法触发。跟踪键盘事件和页面变化，浏览器不支持朗读时，7 号发言先进入历史，约 130 毫秒后暂时调到舞台又退回。按钮被卸载再挂载，空格到达前焦点已经消失。增加同一批两条新发言的按钮挂载次数断言，三端均收到 2 而非 1。现在沿用已有的播放完成序号，在舞台取得首句前先界定历史的显示范围，未读计数与正文一起出现。没有修改任何播放或计时信号。三端八档的村民追加一条、狼人追加两条及轮到输入，共 48 组保留焦点，能看到末行，再按 Home 直接回到首行。
3. 让台词按钮处理方向、翻页和首尾键，保留 Enter 和空格。实时正文也可 Tab 到达。播放控件与正文之间没有嵌套按钮。舞台消失时，在焦点确实丢失且无其他弹层接手时恢复到当前舞台、静音条或菜单。正式句按序号切换时回到开头，实时增量保留读到的位置。狼、村民各五档三端共 30 组，末字均在可见范围，Home 均回到开头。实时长话四档三端均能回到开头，结束后均回到菜单入口。检查实际 `playing` 与 `played` 请求，滚读不视为已播完。最终三端定向 18/18。

#### 隔离撤除与恢复

用 `git write-tree` 取得暂存内容 `1877d4f3`，在独立工作树按 SHA-256 核对 741 份文件。执行 `pnpm test:e2e tests/e2e/browsers.spec.ts`，按三条新增用例名过滤。WebKit 正向 3/3。每次只改变一处，命中下表失败后按字节还原，核实摘要与工作树。除首尾键为 Firefox 外，其余使用 WebKit。原样恢复后 WebKit 3/3。恢复后的构建再次检查七档横屏的 504 个焦点和正文组合，全部通过。

| 单独撤除的行为 | 文件摘要前九位（改前 → 改后） | 实际失败 |
|---|---|---|
| 记录区固定最小高度 150px | 2C6292161 → 1CFFA8973 | 展开后按钮中心不在可见区 |
| Home 和 End 交给浏览器默认处理 | F571B4013 → 4FCC5ADB3 | 列表下边界越出主区 |
| 移除提醒时不转移焦点 | F571B4013 → 6FE5689D0 | 列表未获焦 |
| 台词按钮不处理滚动 | 458FF5296 → 828553C34 | 方向键后偏移仍为 0 |
| 实时正文离开 Tab 顺序 | 458FF5296 → CF1EDFA2F | 反向 Tab 未停在正文 |
| 实时文字结束不恢复焦点 | 458FF5296 → DFA469066 | 菜单未获焦 |
| 播报前先把本批记录露出 | 172CD5EB8 → 4196F04E9 | 提醒出现两次 |

#### 修改位置

- `src/client/components/{GalgameStage,GameStageColumn,SpeechFeed}.tsx`、`src/client/use-voice-handoff.ts` 和 `src/client/styles/short-table.css`。
- `tests/e2e/{browsers.spec,mobile-reading,channel-history,reading-keys}.ts`。原生语音、投票、弹窗和手势路径均保留。
- `RFCS.md`、`TEST-STRATEGY.md`、本 RFC。保留 `reviews/REVIEW-RFC-012.md` 的第十九轮记录。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 238ms
✓ built in 94ms
pnpm test:perf   3 passed (4.0s)
pnpm test:e2e   114 passed (7.4m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 77.3 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮 105 项标题及相对顺序保留。三条新增检查在三端共 9 项，合计 15.721 秒。

### CR-030 · 同步和查身份时的短屏阅读（2026-12-22，Windows）

按 FR-18、51、54、F30、40、NFR-6、UI-7、AC-9、11、20 处理 C-401、402。沿用牌桌焦点与短屏阅读的获批范围（032 第五轮第 2、5 项）。在共同前置修复，后续样式沿用。范围限于记录、状态和输入区相邻位置及对应验证。两处已单独获批的语音验收脚本调整详见下文。保留手势、语音、草稿、暂选、计时、隐私与接口。未改游戏代码逻辑或发送路径。

#### 先核实旧版

- 在 `54dc20d4` 的工作树比对 741 份文件及树 `b4f5a8ac`。抽查上轮 399a，WebKit「键盘直达新发言」前后各通过一次。只撤去把焦点交给列表的调用，SHA-256 前九位 F571B4013 → 6FE5689D0，预期 focused 实得 inactive，逐字节还原，摘要与工作树复核一致。
- 复用公开七条、狼队四条的投影。固定 SSE 返回 `SNAPSHOT_REQUIRED`，同时允许 GET 继续取回投影，覆盖发言和投票。另用普通轮询查身份。以公开和狼队的首尾字形、焦点和实际命中位置为准。首次取样 Firefox 反向 Tab 可能先到页脚，改为一直反向到达列表后重跑。三端成功采集 66 组，30 组至少一端原话不可见。640×360 本人发言显示同步提示后正文区仅约 19px，360×568 无异常展开身份后按 Home 则首行被裁。此前在前置分支与手机组合上分别试排，按各自版本统计。
- 通过浏览器加入两条场景并补强已有新增提醒场景。只在重连用例增加指定局的 SSE 路由。旧版三端 9/9 失败，六次读不到首行，三次收到新发言和输入框时列表中心不能命中。没有借定位器自动滚动通过。
- 桌面和手机分别沿用共用栏位。展开身份后频道与收起按钮并列，提示、署名和首尾各有空间。横屏剩余可用高度不足时，阶段提示或开启语音入口排到菜单下，记录用左侧通高区域。主栏极矮时让思考或同步提示与正文并排。关闭语音后保留可读区域名与可见的开启按钮，最窄的侧栏省略重复的说明文字。矮桌面长话从署名右侧排起。不依赖父选择器。
- 初次试排 66 组正文均可读，但 720×360 横屏展开身份仍有六组列表越界。再对照 17 档尺寸，282 组中有 29 组在同步和身份同时出现时首尾不全。让两种布局都以最后一行排实时状态，竖屏保留顶部状态。首版三端定向 33/33。测试保留原始发送、播报与输入专项。

#### 实际检查

- 按 `pnpm test:e2e tests/e2e/browsers.spec.ts` 过滤「收起再展开」「手机查看身份和讨论」「矮桌面」。从本人输入或暂选 2 号出发，反向 Tab 到身份，Enter 打开，Tab 至列表，再翻到末尾和开头。查 360×568、375×639、360×640、720×360。另在 640×360、568×320 测重连、折叠重开、切频道与身份或静音。检查整行、焦点轮廓、提示和原选择。增加两条新发言时读取首行、外层滚动位置和提醒的可见性。
- 在实际构建再用浏览器分别打开 540×320、568×320、640×360、720×360、844×390、896×414、667×375、680×365、360×568、360×600、375×568、375×639、360×640、360×720、390×844 的重连、身份、重连带身份三种组合，另查 1024×600、1366×768 重连。保留草稿或暂选，再用 Home、End 并切到狼聊。三端 282/282 组均可读公开和私聊首尾，列表保持焦点，中心可命中，提示无越界。640×360 发言时三端正文区依次约为 41、42、42px。该组在浏览器关闭合成能力，未制造真实断网。
- 在还原后的副本，使用 1024×600、1100×600、1280×640、720×360、568×320、844×390、540×320、640×360、767×375、932×430。先看五条中第一条，加入两条历史同时交出输入框。关闭浏览器合成功能、游戏内静音、出现同步提示三种状态，三端共 90/90 组首行保持可读，主区偏移不变，列表没有越过主区下沿。检查显示中的菜单、频道、提醒和语音入口中心，不借助点击前自动滚动。同步状态下切到狼聊的 30 组也查首尾。

#### 首版单处撤除和恢复

暂存树 `8febb7ee` 与独立副本 742 份文件全部一致。Chrome 在浏览器入口只跑同步、身份、键盘直达三项，各自撤除一次且验证命中后按字节恢复。整组前后均 3/3，表内均为单项失败。摘要为 SHA-256 前九位。

| 操作 | 原始 → 改动 | 实际失败 |
|---|---|---|
| 停用矮屏并排提示 | BCE714EE7 → 58B9AB9E0 | 同步时首行不可读 |
| 还原原身份布局 | EC3E011DE → 2F9590ACE | 查身份后首行不可读 |
| 身份下最小高度固定为 144px | BCE714EE7 → 40E86BE51 | 横屏列表区域越界 |
| 记录只占菜单下的一行 | BCE714EE7 → EA874F82B | 新消息出现时原首行被裁 |
| 从并排规则删除静音状态 | BCE714EE7 → 067BCA4EB | 开启语音按钮被覆盖 |

#### 继续用真实局面复查

- 首版 `8febb7ee` 类型、静态检查、格式、单元及集成 1629、工程 70、覆盖率 96.9% / 89.35%、构建、性能 3 项通过。完整浏览器 119/120，7.8 分钟。失败为 `voice-tts.spec.ts:115` 在路由响应释放后读 JSON，单独跑两项再次复现。保留这次失败。
- 首页离线种子 13，沿用自动化服务的三秒狼聊和夜票，按原辅助脚本缩短朗读，未调用真实模型。从发言草稿到暂选一人，正常连接展开身份，重开时在浏览器只替换实时流的补偿失败帧。轮询、本人提交、AI 行动、投影和结果卡都使用测试服务。初次脚本重开后先等选票，被正常的天亮提示挡住。改为先确认结果。再测 504 个检查点中有 6 处 WebKit 横屏 568×320 带「竞选发言」时的首行仍被裁，集中在公开、重开和切回公开。列表宽度 262px，扣掉滚动条和署名后正文仅 1.1px，字形宽 16px。540×320 也能复现标签导致正文换到第二排。
- 另用首条竞选、末条遗言带降级标记的双频道投影比较 72 组，首版有 24 组首尾不全。试排元数据分两行后 72 组全部可读。把带竞选标记的首条和带降级标记的末条纳入重连投票，保留发言时的双端长话。补测 540×320 及署名、降级标记的实际命中，三端在原首行断言均失败。窄横屏将左侧日期、署名和提示排成两行，让右列专门留给正文。三端定向 12/12。
- 修正后的实局发言 9 条、投票 14 条。正常连接测试 360×568、375×568、360×600、360×639、360×640、720×360。重开测试 540×320、568×320、640×360、720×360、844×390。两个阶段分别走到列表末尾、开头和末尾，并检查切回公开。重连再验证重开和切到狼聊。三端各 192/192，只有一次本人主动 SPEECH，暂选不提交。
- 组合 `4e544f29` 的独立副本与 742 份文件一致。单元及工程 1629+70。正向检查前后各 6/6。十项撤除产生对应断言失败，另一次仅把记录项变回 flex，保留了压缩头像、边距和行距，Chrome 仍可读，未把该次算成有效反例。改用撤去整套矮列表规则及恢复旧触发条件作反例。
- 在同一页连续从横屏变竖屏，前 267 组中 Chromium、Firefox 各两组在 360×640、360×720 同时遇到同步、身份与竞选降级标记时看不到首行。WebKit 最后一组准备阶段等结果按钮超出临时脚本的四秒上限，未取得该组证据。把 360×640 这次转屏放入正式重连投票用例，三端均在首行断言失败。以列表实得宽高判断是否需要将署名和日期分行，避免只看牌桌高度遗漏竖屏的小列表。按原定向测试时限复跑 33/33。临时观测只放宽准备时间，三端 17 档连续切换重测 282/282，均保留对应焦点与公开、狼聊首尾。最后一版重走上述离线局 576/576 个检查点，三端合计只有三次主动发言。另复跑前述 90 组新消息、静音和同步，外层偏移均不变，首行可读，所有显示中的入口命中。

#### 校准语音测试边界

- 两处测试修正已随交接计划单独批准。由于本轮完整检查确实失败，按本 RFC 已有 AC-20 的同一语音入口提前执行，先补测试策略。未提前实施 035 的客户端行为。使用 `pnpm test:e2e --project=chromium tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --grep '语音队列显示|fake TTS 全链' --repeat-each=3`，六项全部通过。保留原来的语音、真实播放事件、按序号和席位核对的音频、响应及放行断言。未增加固定等待、重试或容错。
- 旧版在两次查询间等待输入到达，同步观测共存 0 次，原检查却报共存。用浏览器内同一次 DOM 采样跟踪页面更新，实际见过舞台、实际见过输入、没有同现三项缺一不可。另在临时副本将一条读请求延后 360ms，旧版结束时该次完成数为 0。现在核对末句和放行后用 `unrouteAll({ behavior: 'wait' })` 等已开始的路由处理完再关页。没有忽略异常。

#### 最终版本的反例与还原

在暂存树 `115f01aa` 的独立副本，比对 742 份文件。运行 `pnpm test:e2e --project=chromium tests/e2e/browsers.spec.ts tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --grep '语音队列显示|fake TTS 全链|同步时键盘|展开身份后键盘|键盘直达新发言|横屏发言和投票'`，改动前和还原后均 6/6。分别额外运行两次正例。读请求延后 360ms（43708528E → 86C6CC45F）结束时完成数为 1。先见台词再等待输入跨过交接（A9275AD38 → 389EA1FA2），实际无重叠，监视通过。

对下表逐项只改对应文件，按上面的入口过滤相关用例。前四项使用两份语音专项。样式逐项改 `compact-history.css`，其中旧身份布局在 `phone-discussion.css`，固定 150px 在 `short-table.css`。每项执行后原字节和 SHA-256 一致。表内列出摘要前九位。十二项均出现预期失败。

| 只改这一处 | 原始 → 改动 | 观测 |
|---|---|---|
| 延后读请求并撤除等候 | 43708528E → 068DAC261 | 结束时已完成数为 0，预期 1 |
| 读请求故意报错 | 43708528E → 0AF820B5B | 出现 INJECTED_READ_ERROR，检查失败 |
| 把测试音频的序号加一 | 43708528E → E54B7B5C2 | 放行时播完的序号为 4，预期 3 |
| 交接后短暂重放发言区域 | A9275AD38 → 5E6FB9D60 | 监视捕获 overlap 为 true |
| 关闭矮列表的两行署名 | D16BAE275 → D660D4699 | 带竞选标记首行不可读 |
| 关闭 165px 以下的并排提示 | D16BAE275 → 9F7C84964 | 同步时首行不可读 |
| 恢复旧的身份布局 | EC3E011DE → 2F9590ACE | 记录不可见、末行不可读，两个场景各自失败 |
| 身份下最小高度固定为 144px | D16BAE275 → 87D998BA2 | 列表下沿超出主区 |
| 记录不再使用菜单旁上半行 | D16BAE275 → DF0273782 | 来消息时列表有焦点但中心无法命中 |
| 删除并排规则的静音分支 | D16BAE275 → 26651D48A | 开启语音入口被盖住 |
| 矮主区的记录最小高度恢复为 150px | 00AFB3180 → 808ECD3A0 | 焦点在，操作位置未命中 |
| 只按主区高度决定是否分两行 | D16BAE275 → E3E177C84 | 转屏后带标记首行不可读 |

#### 修改位置

- `src/client/styles/{global,phone-discussion,short-table,compact-history}.css`。
- `tests/e2e/{browsers.spec,channel-history,reading-keys,voice.spec,voice-tts.spec}.ts`。
- `RFCS.md`、`TEST-STRATEGY.md` 与本文件。保留 `reviews/REVIEW-RFC-012.md` 第二十轮独立评审原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 215ms
✓ built in 91ms
pnpm test:perf   3 passed (3.9s)
pnpm test:e2e   120 passed (7.8m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 73.3 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮 114 项标题及相对顺序保留。两条新增检查在三端共 6 项，合计 26 秒。

### CR-030 · 窄屏同步和中段阅读（2026-12-22，Windows）

在共同前置处理 C-403、C-404，沿用已批准的记录、身份、交接和相邻入口的验证范围（032 第五轮第 2、5 项）。依据 FR-18、FR-54、F30、F69、UI-7 和 AC-9、11、29。012 的直接前置 011 为 Reviewed。保留频道权限、语音、自曝、时限、操作请求与游戏规则。

#### 旧版和回归检查

- 在上一轮提交 `df410382` 上抽查 C-401，Chrome 同步时键盘翻读正例前后各通过。独立副本 742 份文件的头指针、索引与摘要一致，单独关闭低于 165px 时提示并排的规则，`compact-history.css` SHA-256 前九位 D16BAE275 → 9F7C84964，「焦点操作后能直接读原话 first」为 false。按原始字节恢复并复核。

- 用原投影在 19 档窗口复测发言和暂选 2 号，实时流要求重取快照时等轮询恢复牌局，保持提示。三引擎从操作区反向 Tab 回列表、Home、End，114 组中 54 组原话不可完整阅读。539×360 记录区仅 21px。对照 540×360、568×320 和普通竖屏。先从手机组合定位，再用原提交隔离副本核实。
- 同一副本禁用语音，从五句的中间滚读。浏览器禁用朗读时，720×360、568×320、360×720、1024×600 各收到两条并轮到自己，12 处有 6 处原来可见的发言全部离开阅读区。Chrome 720×360 保持 307px 却从事件 8 变成 9。WebKit 360×720 从 417px 变成 0，只剩事件 6。手机组合另按 Home 后再按两次 PageDown，Chrome 720×360 交接前后均为 266px，也会换人。未把翻过整页已到最新的人计作中段样本。
- 先扩充 `reading-keys.ts` 并增加 `reading-position.ts`。首次尝试漏传浏览器脚本的起始偏移，修正后在旧代码执行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '同步时键盘|记录读到中段'`。三端 6 项均出现业务断言失败。Chrome 读不到末句，另两端读不到首句。720×360 连按两次 PageDown 后同时来两句并轮到本人，Chrome、Firefox 原来看到的事件 8 字符 0 和 WebKit 事件 7 字符 103 均不在可见区域。
- 在压缩间距前，360×320 的 WebKit 窗口只留 33px 给底部。真实 Tab 到高约 35px 的提交按钮后，中心能点但两边受裁切。保留暂选和草稿，在这个尺寸用完整边界判断。
- 中段检查从真实 PageDown 或滚轮滚动后连续四帧的位置判断停稳，排除开头和跟随末尾。用原发言序号与字符索引查实际字形及命中点。分别验证同批到达和先加第六条、再加第七条同时交接。计数、焦点、窗口与主区偏移、草稿、无提交以及主动去最新后的末句都要成立。保留普通动态、减少动态效果和断流提示，竖屏转横屏再转回。对已有首尾检查只合并紧邻的两次等待绘制，保留每次按键、命中和可见性断言。

#### 实现与额外对照

- 在 `compact-history.css` 让矮而窄的记录用菜单左边的通高空间。同步提示放在记录下方。小于 540px 的短屏给主区保留至少 124px，同时减少极矮窗口的栏间距，让底部按钮露出。允许底栏内部纵向滚动。没有改变桌面构图。
- 在 `feed-position.ts` 按上下顺序二分定位视口中的记录，再在正文文本节点二分寻找第一行完整文字。仅记本频道的事件号、字符位置、距顶偏移，缺少正文时用原滚动量。通过 `SpeechFeed.tsx` 在切换、恢复、尺寸或尾部内容变化时重新定位。原本跟随时贴底，主动回到第一条时保持开头。主动前往末尾才重新跟随。忽略尺寸变化造成的裁切滚动和复位事件，仅调整本列表。未新增定时器、依赖或网络请求。
- 第一版通过 6 个定向用例，随后使用引擎的实际投影补查。按 `tests/e2e/action-keys.ts` 的 seed 13 走首夜、跳过竞选和遗言，用 `currentSpeaker` 和 `step` 由 3 至 9 号依次发言。浏览器只收观察者 1 的 `project`，事件号 35 至 41，在第五、六句旁听，第七句后才出现输入。两组分别为每句 108 字及交替 33、60 字。关掉浏览器朗读，分别用默认设置和局内静音，减少动态效果下测试 720×360、667×375、568×320、360×720、539×360、360×568。检查收到第六条、第七条后两次可见性。
- 初版 72 组中 46 组在交接后丢失原字。实测减少动态效果的极短过渡仍会让行高和字宽晚一帧变化。记录外框不变的情况下，Chrome 720×360 每行高 107px 变 87px。先消除行和其直接子元素的过渡，仍有 4 组失败，667×375 的昵称宽度继续改变换行。于是仅对减少动态效果下的列表和所有后代关闭过渡。补测 667×375，旧处理三端失败，只处理直接子元素时 Chrome、Firefox 仍失败。最终构建上三端 72/72 组共 144 次交接和新增检查通过，无动作请求。Chrome 667×375 的事件 37 字符 0 在 246→246→159px 仍可读。WebKit 360×720 事件 36 字符 106 对应 413→413→397px。
- 在脚本服务局 seed 13 保留实际轮询、首夜和投票。用 `openWithShortNarration` 准备，分别正常联网并开身份、模拟 SSE 提示重取快照。9 条发言与 14 条投票记录时从输入或暂选反向 Tab，反复 End、Home、End，验证重开、狼队与公开。三端各 252 个首尾和焦点采样通过，每局仅主动发送一条 SPEECH。此项在追加减少动态效果和极矮间距处理前执行。最终构建对 19 档同步中发言和投票复测 114/114 组，539×360 的列表高 61px。另在 16 档同步和新增同时出现时检查 48/48 组，验证头部按钮、原话、菜单和提示。13 档底部按钮检查 78/78，最矮 360×320 的 WebKit 底栏增至 47px。最终 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '收起再展开'` 为 21/21。客户端两个位置相关测试文件 18/18。

#### 逐处撤除与还原

从 `df410382` 建立独立副本，导入待验差异，补丁 SHA-256 为 `489F29EC6CD2B716055AE0C9F00D0281D782AD732B3EFC2661271B949E61E801`。两处索引树均为 `4b6726e507c4f7032b7db101025cc4bf5dab2040`，744 份文件逐份比对相同。锁文件离线安装。使用端口 45831，先后运行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '同步时键盘|记录读到中段' --project=chromium --project=webkit`，各 4/4。其间仅修改副本，在对应端按标题过滤单项，五个改动逐个出现预期失败。每项结束立即按原字节还原，校验 SHA-256 和 Git 差异。表中为摘要前九位。

| 变动 | 原始 → 改动 | 实际失败 |
|---|---|---|
| 主区最低高度退回 84px | 450F1A549 → 44490BFC5 | Chrome 同步时看不完整末句 |
| 关闭极矮窗口的间距压缩 | 450F1A549 → F549A1AD9 | WebKit 360×320 提交按钮越出可见区 |
| 只恢复像素偏移 | 07AB44959 → 92DAA9C28 | Chrome 720×360 交接时原字不见 |
| 恢复列表及后代过渡 | 450F1A549 → 4C29E8621 | Chrome 667×375 减少动态效果时原字不见 |
| 停止观察列表尺寸 | 57DED447C → F95FC40B3 | Chrome 360×720 转成横屏后原字不见 |

#### 修改位置

- `src/client/components/SpeechFeed.tsx`、`src/client/feed-position.ts` 与 `src/client/styles/compact-history.css`。
- `tests/e2e/{browsers.spec,channel-history,reading-keys,reading-position}.ts`。
- `RFCS.md`、`TEST-STRATEGY.md` 与本文件。保留 `reviews/REVIEW-RFC-012.md` 第二十一轮独立评审原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 579ms
✓ built in 85ms
pnpm test:perf   3 passed (3.8s)
pnpm test:e2e   123 passed (8.4m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 76.9 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮 120 项标题及相对顺序保留。新增中段翻页和滚轮场景在三端合计 20.5 秒。

### CR-030 · 连续短句补位后的本人操作（2026-12-22，Windows）

按 032 第五轮第 2、5 项已批准的短屏、补位标记、同步信息、交接与相邻操作范围，在共同前置中修复 C-405。012 的直接前置 011 为 Reviewed。依据 FR-18、46、51、54、NFR-6、F30、F40、F62、UI-5、UI-7 和 AC-1、9 至 12、28。保留 3 次阈值、原有语音、服务器时限、结算宽限、动作权限与刷新接口。未引入新的玩法或依赖。

#### 交接复现与对照

- 取上一轮 `38dcfd3` 新建临时工作树。原件与副本 744 个受控文件一致，树为 `6d650111`。抽查 C-404 的 Chrome 中段阅读，按原字节恢复前后正例各通过一次。在减少动态效果下单独把列表的过渡属性从 none 恢复为 all，667×375 收到两条以后读不到原字，`compact-history.css` 的 SHA-256 前九位由 450F1A549 变成 4C29E8621。已还原复核。
- 按 13 号种子从首夜推到发言、投票，仅使用 1 号自己的投影。浏览器禁用朗读，用事件流重现最先几人使用短句，保留本人的草稿或选人。从列表按 End，用 Tab 走到发言或确认投票。检查按钮矩形和每层裁切区、实际焦点、命中、页面偏移及原话列表。初版临时脚本在天亮弹窗出现前就尝试关闭，另一版等待被遮挡的投票，均修正为看到主区后直接点「知道了」再测。
- 360×320、375×320、420×320、360×361、360×420、360×568、512×320、539×320、540×320、568×320、720×360、1024×600、1366×768 三端各查两种操作。两次补位时 78 次中有 2 次按钮未完整显示。连续三次时 27/78，换成长模型名时 39/78。360×320 三端的按钮只剩约 8 像素。再等计时归零、出现刷新并收到仍在处理的回复，360×320 页面溢出 109 至 116 像素。
- 在按键后保持焦点，360×720 → 568×320 → 375×320 → 360×361 → 720×360 → 360×720 来回改变尺寸。三端覆盖两次、三次补位和三次加长模型名，分别查发言与投票。108 个落点中 58 次按钮未完整可用，57 次文字被裁，焦点仍在原处。未产生动作请求。

#### 更改与验证

- `tests/e2e/fallback-notice.ts` 由真实首夜生成 1 号的投影，在发言后追加补位记录并发送对应的事件流。浏览器响应使用替身，按明确提交记录动作。初版两条测试在 `38dcfd3` 的客户端跑 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '连续补位后|补位提示和超时'`，三端六项均失败。三端读不全提交文字，叠加时间到和慢刷新时 Chrome、WebKit 的菜单越界，Firefox 正向 Tab 到不了刷新。
- 窗口不高于 540px 时，在标题的位置显示持续提醒，保留读屏标题。长模型名局部横滚，仅溢出时允许 Tab 进入。操作区随大小和键盘焦点重新定位，只滚动自身。结算提示在操作区首行，归零时只把已经位于该操作区的焦点移到说明处。不会自动刷新、提交或替人更改选择。
- 首次复测 5/6。Firefox 从输入开始正向 Tab，在末项之后重新回到输入，反向或由记录开始才到刷新。改为时间到时上述移焦，加入两次对照和草稿检查。修正测试里一处非空断言，六项通过。
- 另从 `/?home=1&seed=13` 选离线演示。临时服务沿用 `scripts/e2e-server.ts` 的内存存储、编排、订阅和路由，仅让每局前三次白天脚本发言换成「我再看一轮。」并置 `degraded`。使用浏览器测试的夜间和遗言时限，不启用系统播报。三端均观测到 5、6、7 号补位，4 号警长。13 档窗口发言与投票共 78 项提交文字都完整，另有 12 次首个控件有部分被裁。WebKit 360×320 操作区内部高 39px，低于 44px 输入框。
- 把警长和警下标记纳入回归。4 号当选、2 号出局，从 3 号起发言，1 号提交后 4 号跳过归票。加查输入框和首个选人控件全框，Chrome、WebKit 输入分别越界 3.1、16.4px，WebKit 的刷新也越界，3/6 项失败。矮屏将席位标记和当前状态并排，补上原生 Tab 定位结束时的操作区检查。六项全过。客户端定向命令初次错选 unit，未找到用例。改用 `pnpm exec vitest run --project client tests/client/settlement.test.tsx tests/client/a11y.test.tsx tests/client/ux-fixes.test.tsx tests/client/app.test.tsx`，4 个文件 42 项通过。运行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '连续补位后|补位提示和超时|同步时键盘|记录读到中段|展开身份后键盘|键盘直达新发言|横屏发言和投票'`，21/21 通过。
- 最后再走同一脚本服务，查 360×320、375×320、420×320、360×361、512×320、539×320、540×320、568×320、360×568、360×720、720×360、390×844、1366×768。三端 78/78 首个输入或选人控件可见，78/78 提交文字、焦点、末行、计时、菜单和中心命中通过，手机九席和标记均在横滑条高度内。每局本人普通发言一次、放逐投 2 号一次，均由 Enter 主动提交。
- 转屏后保持原焦点的 108 个落点，在补上尺寸监听后的复测全部可读。最终再看时间到时焦点分别在菜单、身份、记录、草稿和暂选的 15 组。前三种焦点原位，后两种移到结算说明，刷新出现不再移动，草稿和暂选保留。未产生额外请求。

#### 逐项撤回

树 `51bf93e7` 在隔离工作树与原件逐一核对 745 项。Chrome 和 WebKit 合并核对，两条脚本在撤改前和还原后均为 4/4。第二组只取连续补位，前后各 2/2。逐个改动后只跑对应的一项，以下分别在预期断言失败。原始和还原后的 SHA-256 一致，表中列前九位。

| 撤改 | 原始 → 改后 | 命中 |
|---|---|---|
| 不传第三次警告 | 3E7767873 → 15BF2773B | 找不到提示 |
| 警告独占一行并恢复原字号与留白 | F174FBCC0 → 23ADB5DF2 | 输入框越界 |
| 警徽等恢复独占下一行 | A251272FE → EDB6567FF | WebKit 首个控件越界 |
| 不监听操作区尺寸 | DE2033CEE → F549C12A7 | 转屏后确认文字不全 |
| 不校正键盘落点 | DE2033CEE → F35EECE85 | WebKit 控件越界 |
| 归零后不从旧操作移到说明 | DE2033CEE → C6B3DD986 | 提示未聚焦 |

只另起一行且仍使用新字号时，Chrome 案例仍通过（F174FBCC0 → 54C675436）。短模型样本允许换行，WebKit 案例也通过（F174FBCC0 → 54B5109C1）。另在 360×320 以两档模型名复查。正常和恢复后，三端共 12/12 次键盘能读到名称末尾再回到开头。临时允许换行时，较短样本三端仍看得到发言按钮。更长的样本三端均裁切，WebKit 仅露出 15.6px。较长模型名的极值及菜单、身份等焦点对照仅作上述实测，常设浏览器断言另覆盖投票期间变更模型名。已核对并回收两份临时工作树和补丁。

#### 本轮文件清单（FILES CHANGED）

- 顶栏和操作区 `src/client/App.tsx`、`src/client/components/StatusBar.tsx`、`src/client/components/GameFooter.tsx`、`src/client/styles/layout.css`、`src/client/styles/compact-history.css`。
- 检查 `tests/e2e/browsers.spec.ts`、`tests/e2e/fallback-notice.ts`。
- `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-012-game-ui-onboarding-and-responsive.md`。保留独立评审的 `reviews/REVIEW-RFC-012.md` 第 22 轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1629 passed (1629)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 203ms
✓ built in 78ms
pnpm test:perf   3 passed (3.7s)
pnpm test:e2e   129 passed (8.5m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 74.4 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮 123 项标题及相对顺序保留。新增连续补位与结算两条路径，三端合计 14.699 秒。

### CR-030 · 同文归票的原话与补位（2026-12-22，Windows）

按已批准的 032 第五轮第 2、3、5 项与共用入口返工安排处理 C-406。012 的直接前置 011 为 Reviewed。依据 FR-35、46、54，F19、F62、F69，UI-5、UI-7、UI-8，012 AC-23、28、29 和 013 AC-4。只处理观察者可见的发言记录。保留玩法、时限、投影、服务、语音、投票、连续三次提醒和旧局路径。

#### 交接与改前对照

- 在 `fd5761d` 的独占副本核对 745 份受控文件，只有评审新写的索引和报告与原件不同。树 `d074367e`。对 C-405 抽查 Chrome「连续补位后」，前后各通过一次。只撤掉 GameFooter 对底栏的尺寸观察后，转屏时读不全确认对象，退出 1。文件摘要前九位由 DE2033CEE 变为 F549C12A7，按字节还原。
- 在副本中从首页用种子 13 进入离线局。保持内存服务、事件流、浏览器投票、时间限制与投影路径，只在进程内指定 4 号普通发言和归票决定。关闭合成语音。1 号说完后，分别看 1280×800 实时显示、360×720 重载和 1366×768 仅快照。点一次弃权并核对响应，票型公开后固定刚读到的这份本人投影，打开菜单查票。初版探针重载后在关闭天亮弹窗前等待选票，已改为先关闭弹窗。
- Chrome、Firefox 与 WebKit 各两局。归票降级为“我先过。”，普通发言同文时 9 次读取都少一条。实时与重载共 6 次误标前句，仅快照 3 次无标记。三次票型跳转均无目标。只改普通发言为“我怀疑 8 号。”，9 次读取、3 次跳转都正常。核对的是同局真实序号。两次原话为 63、65 或 64、66，补位为 67 或 68，票型为 77 或 78。

#### 同一逻辑与交付范围

- 对照在做的 032，基线 `df41038` 到 `fd5761d` 的 `src/client/app-helpers.ts` 没有变化。只接入 032 里已经写过的同文比较，再补齐流已到达、投影尚未跟上的场景。032 其余试验没有带入此分支。后继仍需按自己的前置、授权和原测试计划复验。
- 发言、竞选和遗言来自同一组公开事件。按原始序号合并重复事件，分开保留同文的不同决定。增量和终稿用发言序号与已有行对应。流里的补位有单独编号，往前找相同席位、相同短句的最近原话，不早于刚收到的发言，不晚于该公告。没有对应行时暂留实时正文，快照到达后进入正式记录。沿用投影中的日期、标签与补位事件。不改变菜单定位、连续失败次数或声音队列。
- 先检查 7 个客户端场景。最初误选 unit 项目，未找到客户端文件，不算试验结果。改为 client 后原版 7 个都按预期失败。应用 032 已有判断后通过 6 个，残留「投影慢一拍」会把降级贴给上一句。修复后 7/7 通过。连同 App、流状态、公开事件、警长和服务端集成共 6 份、84/84 通过。
- 新浏览器夹具按种子 13 推演。5 号出局、6 号开始发言，竞选 #27、普通 #48、归票 #50 同文，补位 #52、票型 #61。实时阶段投影尚无公告，只能从流中取补位。刷新后只读带票型的投影，先滚到开头，确认末尾在视野外，再从菜单定位正文与标记。离线预演发现最初的定序不合法，改用上述合法起点并逐步排除拒绝事件。临时加载器还曾把目录入口当文件，或在页面函数引入 tsx 的 `__name`，均已修正。原版 Chrome 实测应有 3 行却只见 2 行。改后三引擎的独立预演通过。

#### 隔离验证与恢复

- 以 `7b4ead2` 加本轮差异取副本，交付检查前树 `275a6f54`，747 份受控文件逐份一致。客户端按 `pnpm exec vitest run --project client tests/client/speech-lines.test.ts --reporter=verbose` 运行，前后各 7/7。中间逐次仅改一处，以 `-t` 选中目标断言。每次均退出 1，恢复后的 SHA-256 前九位均为 89AFBE855。
- 分别模拟按正文合并（少 #65）、给同席全部同文标记（多标 #33）、将标记写给公告自身（少 #65 标记）、按正文比对未写完的增量（多一行）、取消直播起点（少临时行）、取消公告上界（标到 #80）、不去重重复事件（多一行）。七处都有对应失败。
- `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '警长同文归票'` 在改前 3/3、恢复后 3/3 通过。单独让 EventPanel 的放逐票型指向最早一句，Chrome 的目标行从 #50 变成 #27，退出 1，恢复再验。原始摘要 19BAF06A9，改坏 2F864987C，恢复后一致。
- 再用同一条真实服务路径，各浏览器分六局处理仅后句补位、前后异文、仅前句补位、两句正常、与竞选同文且中间隔开、两句都补位。三端合计 18 局。实时、重载、仅快照共 54/54 次与投影一致。每局均只送一次放逐票，实际从票型定位正确的归票 18/18 次，没有页面异常。两次补位时由编排器分别生成“我先过。”与“没什么好说的。”。

#### 文件和边界

`codex/rfc-012-stage-and-focus`。共同验证版本含本轮获评流程文档。以下只列本次 012 处理的文件。

- `src/client/app-helpers.ts`
- `tests/client/speech-lines.test.ts`、`tests/e2e/browsers.spec.ts`、`tests/e2e/sheriff-lines.ts`
- `TEST-STRATEGY.md`、`RFCS.md` 和本 RFC。保留独立评审者写入的 `reviews/REVIEW-RFC-012.md` 第 23 轮，复审结论由下一轮独立评审给出。

按上一轮记录，360×320 的超时刷新说明在某些位置需分段滚读，操作和键盘均可达。本次没有调整这部分排版。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  169 passed (169)
      Tests  1636 passed (1636)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 195ms
✓ built in 80ms
pnpm test:perf   3 passed (3.8s)
pnpm test:e2e   132 passed (8.6m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 75.7 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。上轮 129 项标题及相对顺序保留，新增同文归票在三端合计 4.8 秒。
