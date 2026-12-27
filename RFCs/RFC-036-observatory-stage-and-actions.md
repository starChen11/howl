# RFC-036 · 樱花观星室、角色舞台与手账

**Features**: F70
**Depends on**: RFC-012, RFC-013, RFC-016, RFC-028, RFC-032, RFC-033, RFC-034, RFC-035
**Rules**: ARCH-1, ARCH-9, AI-8, SEC-5, SEC-6, UI-1, UI-2, UI-3, UI-4, UI-5, UI-6, UI-7, UI-8, A11Y-1, A11Y-2, A11Y-3, A11Y-4, A11Y-5, OPS-4, RUL-15, RUL-17, RUL-18, RUL-19, RUL-20, RUL-21, RUL-22, RUL-23, RUL-24, TEST-1, TEST-5, STYLE-6
**Complexity**: High

> [CR-030 C2](../changes/CHANGE-REQUEST-030.md) · D65 · FR-55 · Should
>
> [CR-032 C1](../changes/CHANGE-REQUEST-032.md) · D68 · 手账与舞台的发言归属

## 1. 设计目标与交付顺序

一张覆牌和月狼徽邀请玩家入座。白天听发言，先看见人和她说的话。轮到自己时，原处换成草稿或明确的选择。夜间进入同一间观星室，窗外光线变暗，牌桌只照亮当前可见的行动。

先用三位不同轮廓的现有角色，展示同一段白天发言转投票的手机和桌面画面。以真实浏览器几何、焦点、文字与截图核对后，再扩展至首页和夜间。沿用 RFC-035 的完整操作保护。画面是原创背景、独立人物图层、真实文字和控件，禁止把整张概念图当可操作页面。

## 2. 组成与边界

- **画面**。弧窗、望远镜、樱花与覆牌贯穿入座和昼夜。白天深梅字配暖纸，莓红用于当前主操作。夜间月白配黛紫，香槟金强调当前行动。示意配色和尺寸见 CR-030 C2。章名可用本机宋体，正文用系统黑体，正文以 16 至 18 像素为起点。避免每个席位同时高亮。轻动效约 120 至 220 毫秒，减少动态效果时显示终态。
- **布局**。桌面主区建议七成给人物和台词，三成给手账。1366×768 的半身构图可见高度目标 320 至 400 像素。手机以 360×720 起稿，状态和头像条合计约 140 像素，舞台约 300 像素。先压缩背景、装饰和留白，再让长内容局部滚动。尺寸是起点，实际以 §3 验收为准。九席的装饰昵称、本人、警长和公开状态人人可辨，角色与身份无关联。
- **数据与行为**。首页只在主动开始后加载模式信息，明确选项再建局。对局以现有投影、种子、播报和输入状态为唯一来源。手账沿用现有发言、公开事件和按局保存在本地的笔记，其他入口共用同一份内容，不增加对局事件、模型上下文、存储服务或接口。沿用既有语音、菜单、错误与图片降级路径，不增加收费调用、日志字段、网络字体或运行时依赖。

### 2.1 入座与异常

- 点击「开始一局」才请求 `GET /api/ai-modes`。按 `model`、`modelAvailable`、`unavailableReason?` 展示名称与禁用原因。无原因时提示暂不可用。`defaultMode` 不代替本次选择。读取失败给出重试，未选 AI 模式不能确认，不擅自切到离线。
- 确认一次后依序取得会话（`GET /api/session`）、建局（`POST /api/games`）、启动（`POST /api/games/:id/play`）。载荷为 `mode`（默认 `slaughter-side`，屠城为 `slaughter-all`）、玩家所选 `aiMode`（`model` 或 `scripted`）及已有入口指定时的 `seed`。锁住连点，收到启动或已启动的成功响应后沿用该局。
- 任一步出错都结束等待、说明出错步骤，保留原选择。会话失败不再建局。已知局号的启动重试只沿用原局。未取得局号时说明未能确认开局并允许玩家重新确认。禁止暗中再建一局、代选付费模式或预先调用模型。

### 2.2 手账、定位和当前操作

- 手账是可以边读边玩的局部区域。手机翻看时仍显示真实阶段、当前可做的事和适用的余时。轮到自己只更新提示，不抢焦点或滚动位置。一次操作可收回手账并聚焦回到当前输入或操作，重开还在原页、原位置。保留输入和笔记草稿。已经可操作时自愿查阅不暂停、不重启倒计时、不代提交。若有阻塞结果，先按 RFC-035 处理，关闭后回到仍有效的控件。
- 手账与舞台按 RFC-035 的可信来源和序号查记录。系统代发保留原短句，标明「系统代发（模型降级）」及所属回合。旧记录无法可靠配对时标「来源存疑」。两者都不作为角色台词或「上一句」，不触发角色表情、播报高亮或席位跟随。真实同文仍按原话显示，台词里自写的「系统代发」不改变归属。静音后舞台退出播报，正文留在发言页可读。
- 本人输入区的上一句取同一天、同一轮、序号最近且能确认是席位所说的已公开非空发言。竞选、警长 PK、普通发言与归票、放逐 PK 各算一轮。遗言只看同一段遗言。排除跳过、系统消息和私密狼聊。无符合项则省略。
- 公开票型沿用 RFC-013 的历史锚点。找投前原话时定位该事件之前最近一条能确认是席位所说的非空公开发言并高亮，跳过代发和来源存疑的记录。找不到则禁用并说明。直接查代发记录仍定位该条的原序号，不改票型或事件次序。若目标还在舞台上，定位舞台，不能制造第二条逐字内容。返回恢复原页和位置。复盘按其独立的同轮规则追溯。
- 手账的票型页只筛已公开的放逐与警长票型。完整公开事件仍可从菜单进入，保留基础死亡、放逐与票型以及后续扩展的公开竞选、警徽和遗言开始、发言与跳过。筛选不改原记录，正在播的原话只在舞台逐字呈现，其他入口用摘要和定位。
- 席位条跟随当前播报，未播时只跟随投影明确公开的当前发言人。没有可见发言者则停留，不推测隐藏行动者。手动横滑或键盘浏览后暂停跟随，直到主动「回到当前」或换局。程序滚动不算手动，不得带动整页。

## 3. 验收标准

1. **发言转投票样板**。360×720、390×844、1366×768 对三位角色分别验证短句和 300 字发言。人物脸部不被头像条或台词框切掉，长句至少两行正文可见并可读完。台词只逐字呈现一次。补听完成前能操作播放控件，之后同一区域换为投票。只选中不发请求，独立显示确认对象与弃权条件。保存同一场景过渡前后的实机截图。
2. **入座**。360×640、360×720、390×844、1024×768、1366×768 默认字号下，进首页不用滚动即可看全并点到「开始一局」，明示九人和 8 位 AI。进入设置后焦点在可用选项，确认操作首屏完整可达，无须滚过介绍卡。选真实模式展示模型名，不可用时禁用并解释。离线须明确选择。默认屠边，可切屠城。确认前零建局，确认后显示发牌等待和明确错误路径。
3. **桌面**。1024px 起主舞台在左，手账在右。身份、关键技能状态、菜单入口可见且可展开。发言、公开票型、私人笔记三页可来回切换。两端手账都能按序号区分同席真实同文、系统代发和存疑旧记录，票型只回到符合 §2.2 的原话，无原话时有说明。切换和返回保留阅读位置与草稿。笔记仅本局本浏览器保留，刷新仍在，换局隔离。
4. **手机**。小于 1024px 单列，全页无横滚。360px 下顶部单行横滑九席，高度不超过 72 像素，默认字号能同时看全至少四席。自动跟随当前播报席位，不滚动页面。手机和桌面均不把代发或存疑记录放上角色台词框，不因此切换表情、高亮或跟随席位。手动翻看时不抢位置，允许回到当前。常驻可辨阶段、本人、模式与模型、警徽和适用的剩余时间。记录与笔记随时可开，返回时恢复原位置。
5. **发言与输入**。关声后字句可完整阅读。本人发言、竞选、归票或遗言时保留上一句、草稿、字数、计时、录音状态、提交与轻引导。按 §2.2 跳过代发、存疑、主动过麦和私密记录，保留同轮真实同文。找不到时不跨轮、跨日或伪造上一句。引导不代填，转写只进草稿。键盘弹出、横竖屏、长模型名或放大文字时不丢输入，焦点和提交仍可达，超时按原规则。
6. **夜间**。随公开阶段换景。预言家 3 号首夜只列本轮合法目标，八名时排两行，选中 8 号后勾选并指名确认。目标减少时不留非法选项。女巫显示本人药量和可用动作。狼人由聊天转投票仍能回看己方记录，待确认与已锁定清楚可辨。没有行动的人看到恰当的公开进度，空记录不占据主舞台。私密故障只在原授权范围内提示，普通观战及其他无权视图的手账、舞台、头像条和读屏均不得透露相关座号、角色阶段、原文或选择。
7. **美术与身份**。同一场景能认出月狼徽、窗和覆牌的昼夜对应。头像、半身、背景和文字控件分层。保持九席、座号为主、昵称为辅和按种子分配，表情只取公开动作。竞选、警徽、死亡、自曝和观战标记均有文字。换身份和真人席位不影响外观分配。确认危险动作与主操作分开。
8. **可达性**。昼夜正文和次要文字在实际底面上均达到 4.5∶1。关键操作（开始、确认、候选、播放控制、菜单、记录）触控区目标至少 44×44 CSS 像素，中心点实际可命中。键盘可完成入座、读历史、发言、投票，焦点清楚，关闭弹层后不穿透，减少动态效果时无等待动画。
9. **容错与预算**。任一图层失败仍能开局、按座号认人和完成行动。首页交互前零 `/api/`、零角色和表情图，冷启动五次中位数 ≤ 2 秒。保持头像 ≤ 15KB、半身 ≤ 70KB 的既有预算。无外部字体、新增前端依赖或客户端声线包引用。断网、模式不可用、模型或语音降级均有既有提示。
10. **整局**。仅用本机 Google Chrome（D67），同一脚本在桌面和手机视口分别走完从入座至谢幕的整局，包含警长竞选、补听、发言和放逐。另走 RFC-016 的 Chrome 主路径和既有播放、语音输入与赛后回归。检查思考、结算与切回前台的状态不消失，不自动代玩家操作。

## 4. 验证边界

按测试计划区分可复现的脚本、截图核对和真机记录。首轮仅用现有半身图试排，高密度屏若确实模糊再补相应资源，仍守原预算。构图、素材分辨率、资源分包和样式拆分由实施者选择。原生客户端、外部模型效果和付费配音质量不在这次视觉验收内。

## Implementation Notes

### CR-032 · 代发在手账和舞台上的归属（2026-12-23）

**Spec changed**。D68 更新 AC-3 至 6。手账保留代发原记录，投前原话、角色舞台与上一句只取可确认的席位发言，私密故障不得扩大可见范围。保留 D65 的布局、角色和时限。以下为原规格的实现与验证，本次待返工和独立评审。

### CR-030 · 既往实现

工作分支 `codex/rfc-036-observatory`，发布基线 `e93d11ae63e36c1d95fcc3682c7d6d6c39d30fe1`。先验收三位角色的交接，再做首页、手账和夜间操作。规则、投影权限、时限、语音引擎、模型接口和运行时依赖不变。

### FILES CHANGED

- `public/observatory/` 下的 `day.webp`、`home-mobile.webp`、`home.webp`、`howl.svg`、`night.webp`、`trim.svg`
- `src/client/components/` 下的 `EventPanel.tsx`、`GalgameStage.tsx`、`GameFooter.tsx`、`GameStageColumn.tsx`、`Journal.tsx`、`NightAction.tsx`、`Notepad.tsx`、`SeatRoster.tsx`、`SpeechFeed.tsx`、`SpeechInput.tsx`、`StatusBar.tsx`、`TargetPicker.tsx`、`VoteInput.tsx`
- `src/client/styles/` 下的 `global.css`、`home.css`、`journal-compact.css`、`journal.css`、`observatory-actions.css`、`observatory-compact.css`、`observatory-night.css`、`observatory-speech.css`、`observatory-stage.css`、`observatory.css`、`roster.css`
- `src/client/` 下的 `board-presentation.ts`、`App.tsx`、`pages/Home.tsx`、`previous-speech.ts`、`use-dialog-input.ts`、`use-game-session.ts`、`use-mobile-identity.ts`、`use-seat-follow.ts`
- `tests/client/` 下的 `home-entry.test.tsx`、`journal.test.tsx`、`observatory.test.tsx`、`previous-speech.test.tsx`、`seat-follow.test.tsx`、`ux-fixes-home.test.tsx`、`wolf-vote-handoff.test.tsx`
- `tests/e2e/` 下的 `browsers.spec.ts`、`fallback-notice.ts`、`game-layout.ts`、`game.spec.ts`、`handoff-history.ts`、`home.spec.ts`、`identity-window.ts`、`mobile-reading.ts`、`observatory-journal.spec.ts`、`observatory-match.spec.ts`、`observatory-night.spec.ts`、`observatory-seats.spec.ts`、`observatory-speech.spec.ts`、`observatory.spec.ts`、`readable-history.ts`、`reading-keys.ts`、`reading-position.ts`、`reading-space.ts`、`record-jumps.ts`、`recording-layout.ts`、`sheriff-lines.ts`、`status.spec.ts`、`text-contrast.ts`、`voice-resync.ts`
- `tests/fixtures/` 下的 `observatory.ts`
- 文档 `RFCS.md`、`RFCs/RFC-036-observatory-stage-and-actions.md`、`TEST-STRATEGY.md`

### 设计和验证取舍

- 两张入座背景和昼夜各一张牌桌图用内置 imagegen 生成，转为本地 WebP，手绘月狼徽和金边矢量。复用已有角色和表情，九张头像最大 7614 字节，半身和表情最大 33830 字节。桌面舞台与右侧手账按约 7∶3 分栏。切到行动时人物退场，同一位置显示合法操作。
- 身份入口在两端都常驻顶栏。夜间行动使用本人的投影。核实狼队进度后按同一回合的状态撤下待查提示（C-429），不改变明确拒绝反馈。先在断线用例中复现已读到 3 号仍提示尚未核实，修复后该组和身份组件共 34 项通过。
- 手机初始收起手账，展开时继续显示阶段、交接和计时，收回时优先定位结算、输入或已选座位。保留按局笔记和回跳位置。按 FR-51、FR-55 调整原先假定身份卡常开或同时点到遮挡层的测试。改为先打开、核验真实可见文字和滚动、再收回操作。短列表全部放得下时逐行测可见和命中，溢出列表仍须实际滚动。只测手账局部滚动，外层牌桌防止整页横滚。
- 按原测试计划覆盖 10 项。受控语音样板独立放在 `observatory.spec.ts`，避免把这批独立场景放进系统朗读专用的串行时段。原浏览器主路径、语音、录音、赛后复盘和拷问仍保留。两端同局脚本用种子 13 走入座、警长报名、发言、Chrome 冻结与恢复、补听、放逐和翻牌。手账与席位另测思考提示、结算和跟随。浏览器附件仅包含可见状态和本人的动作版本。
- 首批 18 组在本机 Google Chrome 实拍，种子 13 星璃、37 绯樱、77 薄荷，各有短句和 300 字，1366×768、360×720、390×844。每组输出 01 归票、02 开放投票、03 选中三号三张原图。第 1 天 4 号归票时玩家为 1 号，5 号已出局。受控朗读结束才放行。点选 3 号和改选 8 号均零写入，确认只产生 1 张本人票。实拍由 Playwright 直接输出到各用例目录，再归档至工作区外，避免把截图放进生产包。
- M-7 对照中，三种发型均可辨认表情，长文保留至少两行并能滚到句尾。头像区只突出播报者。夜间同一弧窗、望远镜与星盘可辨，查验 8 号有勾选及具名确认。分别拒绝场景、头像、立绘时仍能按号投票。沿用原半身图，放大时发丝边缘偏软。没有实测手持设备的系统键盘、读屏听感、真实麦克风、付费配音或外部模型效果。仅按 D67 验收本机 Google Chrome。

### 复现与实跑

首页初验 6/7，选项名称误包含另一个选项的禁用说明，已把说明与名称分开，重试后聚焦离线选项，并保留模型名和禁用原因。手机白天原先顶栏约 110px，调整后默认 360px 宽时不超过 84px，席位条不超过 72px。横屏女巫用药、长按关菜单、极短屏模型补位与结算状态，都按真实命中复测。倒计时归零后，关闭手账回到仍可用的刷新按钮，草稿不清空。夜间查验和待确认的狼票在顶栏显示本人当前可做的事，播报与并行操作分别标明。

第一遍整合在术语检查失败，首页副标题已从身份词表取值。随后 136/137 项 Chrome 用例通过，较长模型名换行时末行受高度限制。取消这层裁剪，超长名称仍可横向滚动，状态条和四种发言专项 5/5。夜间操作提示调整后，整套验收另有一次从手机转桌面时查原话超时。组件用例复现先按 Esc、后收到布局事件时没有交给菜单，改成按键时读取当前断点，15 项手账组件和 6 次连续 Chrome 复验通过。多份开发期诊断并行重建了同一个 dist，曾短暂返回首页 404，以下为独占运行。在仓库根目录执行 `pnpm verify`，退出码 0，使用锁文件依赖和本机 Chrome。按执行顺序截取输出如下。

```text
Test Files  61 passed (61)
Tests  615 passed (615)
[meta] lint 退出码 0，用时 4288ms
[meta] format:check 退出码 0，用时 5709ms
[meta] typecheck 退出码 0，用时 11287ms
[meta] unit 退出码 0，用时 11247ms
Test Files  122 passed (122)
Tests  1219 passed (1219)
All files        |   95.92 |    89.35 |   98.63 |    96.9 |
[meta] build 退出码 0，用时 911ms
[meta] dist sha256 ed9f281edc55aefdf311cd0440eef3cdac6494c676c9dfeae8381e27cc821287
Test Files  12 passed (12)
Tests  90 passed (90)
[verify] pnpm test · 69.1s · 0
Running 3 tests using 1 worker
3 passed (3.7s)
[verify] pnpm exec playwright test -c playwright.perf.config.ts · 4.3s · 0
Running 137 tests using 2 workers, shuffle seed 42
137 passed (2.3m)
[verify] pnpm test:e2e · 139.4s · 0
WALL 213534 TOTAL 213534
```

首屏五次冷启动中位数通过 2 秒门槛。覆盖率取引擎汇总，行 96.90%，分支 89.35%。完整 Chrome 共 137 项，按文件逐项核对通过数量。

| 脚本 | 通过 |
|---|---:|
| `tests/e2e/browsers.spec.ts` | 57 |
| `tests/e2e/game.spec.ts` | 21 |
| `tests/e2e/home.spec.ts` | 7 |
| `tests/e2e/observatory-journal.spec.ts` | 6 |
| `tests/e2e/observatory-match.spec.ts` | 2 |
| `tests/e2e/observatory-night.spec.ts` | 3 |
| `tests/e2e/observatory-seats.spec.ts` | 2 |
| `tests/e2e/observatory-speech.spec.ts` | 4 |
| `tests/e2e/observatory.spec.ts` | 21 |
| `tests/e2e/postmortem.spec.ts` | 1 |
| `tests/e2e/replay.spec.ts` | 2 |
| `tests/e2e/result-batches.spec.ts` | 1 |
| `tests/e2e/status.spec.ts` | 1 |
| `tests/e2e/voice-input.spec.ts` | 1 |
| `tests/e2e/voice-tts.spec.ts` | 2 |
| `tests/e2e/voice.spec.ts` | 6 |

### 首轮复验（2026-12-23）

上一版 `849c4d81aa9390d8c62e20e2125ed52fa321be1c`。按已批准的手账交接、键盘与 44×44 触控区计划，复现并修正 [Round 1](../reviews/REVIEW-RFC-036.md) 的 C-430 至 C-433。前置 012、013、016、028、032、033、034、035 仍为 Reviewed。本轮只改客户端显示、焦点与回归，沿用本人投影和已有权限，计时、语音、提交、服务端及美术素材不变。

- C-430。改 `src/client/App.tsx`、`board-presentation.ts`。没有阻塞、选票或在播台词时，顶栏和读屏按本人当前可做的选择提示开枪、上警、退水、定序或处理警徽。遗言后已出局的猎人仍能决定，已表态、旁观及无选项者不误提示。零秒显示结算。用 `tests/client/observatory-turn.test.ts` 和 `tests/e2e/observatory-turn.spec.ts` 查提示、收回后落点、暂选、笔记与零提交。保留日间播报、回执和狼队并行路径。
- C-431。改 `src/client/styles/journal-compact.css` 和 `tests/e2e/observatory-journal.spec.ts`。窄短屏让返回、收起与页签同排。320px 高度回查短句与 300 字，检查 360、390、479、480、568px 的实际可见行、频道命中、返回票型后焦点与滚动位置。
- C-432。改 `src/client/styles/observatory-night.css` 并新增 `tests/e2e/observatory-targets.spec.ts`。行动区统一保障最小尺寸。360×720、390×844、1366×768、720×360、568×320 查准备、录音、发送、暂选、确认、上警与退水正反选项、两种定序。实测关键按钮至少 44×44、中心命中，检查短屏键盘可达和整页无横滚。
- C-433。改 `src/client/components/GameStageColumn.tsx`、`Journal.tsx`、`src/client/styles/observatory-stage.css`。小屏打开身份或展开手账时使背景牌桌不可操作，仍能从身份直接去看记录。桌面回到操作区或手账时收回遮住焦点的身份卡。阶段仍显示在顶栏，舞台不足 42px 时不让已被裁掉的重复说明成为键盘停靠点。用 `observatory-turn.spec.ts` 实测正反 Tab、Esc、遗言转开枪和收起后主动弃权恰一次。另在 `tests/e2e/observatory-seats.spec.ts` 补静音转无公开发言人时停留末席、1023px 与 1024px 的可见座位及页面位置。
- 更新 `TEST-STRATEGY.md`、`RFCS.md` 和本节，随附独立评审者的 `reviews/REVIEW-RFC-036.md`。主会话另建同版临时工作树抽查 M1，814 文件指纹一致。去掉狼队提示的回合标识前后，`pnpm exec vitest run --project client tests/client/wolf-vote-handoff.test.tsx` 依次为 15 通过、仅第 255 行旧提示未清失败、按字节恢复后 15 通过，副本已收回。

首次复现的 4 项客户端新用例均失败。Chrome 16 项中 8 项命中上述缺陷，另 1 项在本人发言时寻找只在播报时出现的静音按钮，已改走菜单开关。修正后 15 项通过，另 1 项核对主动弃权时遗漏现有请求的时间戳，已补查其数值类型。继续按 Tab 发现短屏在收起身份后仍可聚焦被裁掉的阶段说明，补了可见行高保护。含相邻身份和手账操作的 30 项定向 Chrome 检查通过。首次全量中 CSS 兼容测试拒绝 `:has()`，改用已有的具名容器查询，保留原检查。

兼容修正后 `pnpm exec vitest run --project client tests/client/a11y.test.tsx` 和 7 项关联 Chrome 用例通过。最终 `pnpm verify` 退出 0，总计 230.637 秒。客户端 62 文件 619 项、单元 122 文件 1219 项、工程 12 文件 90 项全部通过。引擎行覆盖率 96.90%，分支 89.35%。类型、静态、格式、构建通过。性能 3 项通过，Chrome 2 workers、shuffle 42，145 项全部通过（144.7 秒）。相对上表仅 `observatory-journal.spec.ts` 增至 8 项、新增 `observatory-targets.spec.ts` 2 项和 `observatory-turn.spec.ts` 4 项，其余 15 个文件及语音专项数量不变。重新导出 80 张 Chrome 原图并逐张核对。真机键盘、真实麦克风、读屏听感与外部付费模型效果仍未验证。

### CR-032 · 上一句与唱票回查（2026-12-27）

按 §2.2 和 D68 覆盖 AC-3、4、5。`speech-anchor.ts` 复用同局可见的发言来源。`previous-speech.ts`、`GameFooter.tsx` 只读取本轮原话。`EventPanel.tsx` 对公开警长票、放逐票定位此前最近能核实的公开发言，缺少时说明并禁用。直接回看保留原始序号、代发与存疑正文。舞台、笔记和返回位置沿用原行为。

`event-panel`、`previous-speech`、`observatory-turn`、`speech-anchor`、`observatory-source` 等客户端测试修复前 7 败 37 过，修复后新增模块一起 49 项通过，关联 9 文件 87 项通过。手机和桌面 Chrome 增加 11 项，原版 9 败 2 过。首次开手账聚焦发言记录，关闭再开保留笔记页和草稿，补充核对后 11 项通过。C-406 原警长同文场景在新规格下旧预期跳到代发 #50，实测到可信原话 #48。整合时在 `tests/e2e/sheriff-lines.ts` 保留直接回看最后一行和降级标记的可读性，票型单独断言定位之前同文原话，不得出现代发标记，按 `browsers.spec.ts` 的对应场景另验通过。

独立合并副本通过 1220 项、三套类型检查与 12 项 Chrome 测试。夜间故障在原授权范围内展示，沿用本批 RFC-010、026 的权限投影与观战测试。完整结果见同轮 RFC-037。未实测其他浏览器和实体手机。

本轮分支 `codex/five-role-playtest-plan` 的改动文件如下。

- `src/client/App.tsx`
- `src/client/components/EventPanel.tsx`
- `src/client/components/GameFooter.tsx`
- `src/client/previous-speech.ts`
- `tests/client/event-panel.test.tsx`
- `tests/client/observatory-turn.test.ts`
- `tests/client/previous-speech.test.tsx`
- `src/client/speech-anchor.ts`
- `tests/client/observatory-source.test.tsx`
- `tests/client/speech-anchor.test.tsx`
- `tests/e2e/observatory-journal.spec.ts`
- `tests/e2e/observatory-seats.spec.ts`
- `tests/e2e/observatory-source.spec.ts`
- `tests/e2e/observatory-source.ts`
- `tests/e2e/sheriff-lines.ts`
- `tests/e2e/browsers.spec.ts`
