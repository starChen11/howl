# RFC-032 · 二次元萌系双态视觉体系与核心交互体验修复

**Features**: F66
**Depends on**: RFC-012, RFC-016, RFC-025, RFC-026
**Rules**: ARCH-1, ARCH-9, UI-1, UI-2, UI-3, UI-4, UI-5, UI-7, A11Y-1, A11Y-2, A11Y-3, A11Y-4, OPS-4, TEST-5, TEST-6, STYLE-1, STYLE-2, STYLE-5, STYLE-6, STYLE-7, DOC-2, RUL-14, RUL-15, RUL-17, RUL-20, RUL-22, RUL-23
**Complexity**: Medium

> 来源：`changes/CHANGE-REQUEST-029.md`（C1，2026-12-20 用户接受）、`PRD.md` v0.18（FR-51 / FR-7 / D12 / D63）、`FEATURES.md` v1.12（F66 / 关联回归 F6, F18, F24, F30, F40, F41, F42, F43）。

---

## 1. 摘要

落地 CR-029 阶段一（C1）：在不引入任何新运行时依赖、不加载外部在线字体、不改动 `src/engine/` 与规则裁决的前提下，一次性完成两件事：

1. **止血修复独立 UI/UX 评审定位的全部 P0/P1 硬伤**（360px 移动端讨论流被压成 0px 且无法滚动、新手发言引导被 CSS 隐藏、AI 思考进度 `thinking` 未渲染、狼票倒计时硬编码 10 秒与选中无高亮、狼聊输入框原生 3D 丑框与准备门槛刷新重置、语音输入录音中无法点击停止、`Escape` 多层冲突、菜单跳转不关菜单、赛后拷问提问者标签错误、首页缺失「屠边 / 屠城」切换开关、违规 CSS `:has()` 与死代码）。
2. **建立「樱奶柔光（白天）× 星穹黛紫（黑夜）」二次元萌系双态视觉基座并按 `STYLE-6` 拆分超长前端文件**：统一配色、圆润卡片与阴影、实体渐变按钮与轻弹微交互、轻小说章节式 `ResultModal`、首页原创内联 SVG 狼耳弦月徽标，双态全部通过 WCAG AA（≥ 4.5:1）自动对比度检验并尊重 `prefers-reduced-motion`。

---

## 2. 技术方案

### 2.1 二次元萌系双态设计 Token（白天 × 黑夜）

在 `src/client/styles/global.css` 顶层显式定义白天（默认）与黑夜（`[data-theme="night"]`）两套六位 hex CSS 变量（保留顶层 `:root` 六位 hex 声明以兼容 `tests/client/a11y.test.tsx` 的自动化 AA 对比度扫描，同时**新增此前缺失的 `--border`**）：

| Token | 白天 · 樱奶柔光（默认） | 黑夜 · 星穹黛紫（`NIGHT*` 阶段） | 说明 |
|---|---|---|---|
| `--bg` | `#fff7fa` | `#1a1730` | 页面底色（配柔和径向光晕，不损对比度） |
| `--surface` | `#ffffff` | `#252042` | 主卡片底色 |
| `--surface-2` | `#f7edf4` | `#312a54` | 次级面板 / 输入区 / 胶囊底色 |
| `--border` | `#ead6e4` | `#463c73` | 补齐缺失边框色 |
| `--text` | `#2d2238` | `#f7f2ff` | 正文（在三背景上对比度均 > 10:1） |
| `--muted` | `#655573` | `#c8bee0` | 次要文字（在三背景上对比度均 ≥ 5.5:1，稳过 AA 4.5:1） |
| `--accent` | `#bc2f67` | `#ff8fb8` | 主强调色（樱桃粉 / 浅樱粉，三背景与按钮前景均 ≥ 4.5:1） |
| `--selected-fg` | `#9c1f52` | `#ffd0e2` | 半透明选中/悬停胶囊前景（在 `--accent-soft*` 合成底色上均 ≥ 5.4:1） |
| `--accent-2` | `#2b65b8` | `#8ec5ff` | 次级强调色（天空蓝 / 星光蓝） |
| `--ok` | `#1f7a55` | `#6ee7b7` | 成功 / 就绪状态 |
| `--danger` | `#c4324b` | `#ff879b` | 危险 / 狼人阵营警示 |
| `--gold` | `#8c5a0c` | `#f5c76b` | 警长 / 星辉高光 |

- **自动昼夜切换**：`App.tsx` 按投影当前阶段（`phase.startsWith('NIGHT')`）在 `.app` 容器上设置 `data-theme="night"` 或 `data-theme="day"`，通过轻量 `transition` 平滑过渡背景与卡片色；`@media (prefers-reduced-motion: reduce)` 下关闭所有动画与过渡。
- **零外部字体 / 零新增依赖**：沿用系统圆润无衬线回退栈（`RFC-016 §2.2`）；不使用 CSS `:has()`（`RFC-016 §2.1`），将 `.mode-card:has(input:disabled)` 替换为组件显式输出的 `.mode-card--disabled`。

### 2.2 控件与页面视觉翻新

- **按钮与滚动条**：主按钮改为实心渐变填充 + 微光泽高光边 + `:hover` / `:active` 轻弹反馈；次按钮用带清晰 `--border` 的柔光胶囊；全局支持 `.button--selected` 高亮样式（不再局限于 `.postmortem` 下）；定制细圆角滚动条。
- **`ResultModal` 统一风格**：淘汰刺眼亮白羊皮纸样式，改为与当前昼夜主题协调的**轻小说章节标题卡**（顶部阵营/昼夜缎带装饰条、`info` 自动关闭弹窗附可视倒计时进度条与淡入淡出过渡）。
- **首页 `Home.tsx` 翻新 + 「屠边 / 屠城」开关（FR-7 / D12）**：
  - 顶部加入原创内联 SVG 狼耳弦月徽标与副标，下方 3 枚精简图标特性卡；
  - 显式提供「胜利规则」双胶囊开关（`屠边（默认）` / `屠城`，文案来自 `TERMS`，不硬编码字面量），透传给 `onStart({ aiMode, mode })`，默认 `slaughter-side` 保持所有既有 e2e 行为兼容；
  - 禁用态模式卡明确降饱和度，不再把禁用态子标题 `deepseek-flash` 染成刺眼 `--accent`。
- **排版与基础细节修复**：统一 `IdCard` 的 `.idcard__skills` 与 `.idcard__facts` 列表缩进；给 `.glossary` 增加 flex wrap + 胶囊间距；给 `.app__error` 增加居中告警条样式；`TermHint` 改为定位气泡且支持点击切换开闭（不撑跳文档流）；`正在发牌…` 加载态居中卡片化；删除未使用的 `PhaseClock.tsx`、`.night__stage` 与 `VoiceStage.tsx:91` 调试 `console.log`。

### 2.3 P0 / P1 核心交互缺陷修复

1. **移动端与桌面端布局修复**：
   - 将 `.app__main { overflow: hidden }` 严格收进 `@media (min-width: 1024px)`；`< 1024px` 取消 `height: 100dvh` 对主体区的死锁，改为紧凑顶部状态条 + 可完整浏览与滚动的发言流 + 粘底但不吞没内容的操作区，保证 360×720 投票/发言态下 `.feed` 有效可视高度 > 0 且可滚动；
   - 桌面验证 1280×800 与 1100×800 两档，菜单入口在视口和裁切容器内可命中，位置不限定在身份侧栏。
2. **恢复被误藏的新手引导与等待提示**：删除 `.app__footer .input__hint { display: none; }`，让 `SpeechInput` 的新手发言引导（F24 AC-3）与语音等待说明在真机中真实可见。
3. **补齐 AI 思考中可见进度（UI-5 / F18）**：在 `App.tsx` 消费 `stream.phase === 'thinking'`，于发言流实时渲染「`N 号` 正在思考…」呼吸动画提示条（并保留 `degraded` 提示与错误回退提示）。
4. **修复狼人夜聊与自由投票（RUL-14 / RUL-15 / RUL-17）**：
   - `NightAction` 投票倒计时改读服务端权威 `currentRemaining`（去掉硬编码 `10 - elapsed`）；
   - 选中目标高亮改用全局 `.button--selected`；
   - `#wolf-chat` 改用标准文本输入样式（带圆角、清晰边框、`placeholder` 与字数提示）；
   - 狼聊准备门槛倒计时基于服务端 `timer.startedAt` / `totalSeconds - remainingSeconds` 计算，刷新页面不再把已流逝的准备等待清零。
5. **修复语音输入按钮无法停止**：`SpeechInput.tsx` 在 `listening === true` 时保持按钮可点击（文案切为「停止录音」并带录音脉动状态），再次点击立即停止识别。
6. **修复 `Escape` 键冲突与菜单/拷问交互错漏**：
   - 确立清晰优先级：`ResultModal` > `GameMenu` > `VoiceStage`（开启弹窗时按 `Escape` 仅关闭最顶层弹窗并 `stopPropagation`，不再同时触发 `GameMenu`）；
   - `EventPanel`「跳到发言」点击后自动关闭 `GameMenu` 再平滑滚动高亮目标发言；
   - 修正 `PostmortemTurn.tsx:39-43` 问题前缀为 `{label(pendingQuestion.asker)}：`（或对应提问者），不再误标成被问者「你：…」。

### 2.4 按 `STYLE-6` 拆分超长前端文件

- 将 1,544 行的 `src/client/styles/global.css` 拆分为职责清晰、单文件 ≤ 400 行的样式模块：
  - `src/client/styles/global.css`（保留 `:root` 与 `[data-theme="night"]` 六位 hex Token 声明、基础排版与 `@import` 入口）
  - `src/client/styles/layout.css`（首页、主骨架、顶栏、侧栏、响应式）
  - `src/client/styles/controls.css`（按钮、输入框、术语气泡、弹窗、菜单）
  - `src/client/styles/game.css`（身份卡、发言流、思考气泡、夜间/投票/警长/语音舞台）
  - `src/client/styles/replay.css`（复盘与赛后拷问样式）
- 将 1,143 行的 `src/client/App.tsx` 按职责抽离为若干 ≤ 400 行的子模块/自定义 hooks（如 `use-game-session.ts`、`use-turn-gate.ts`、`GameFooter.tsx`、`TruthDrawerContent.tsx` 等），保持 `App.tsx` 清晰装配。

---

## 3. 交付物

| 类别 | 文件 |
|---|---|
| 样式拆分与萌系主题 | `src/client/styles/{global,layout,controls,game,replay}.css` |
| 前端组件与页面修复 | `src/client/App.tsx`、拆出的 hooks/子组件、`src/client/pages/Home.tsx`、`src/client/components/{IdCard,OnboardingHints,TermHint,SpeechInput,NightAction,VoiceStage,ResultModal,GameMenu,EventPanel,PostmortemTurn}.tsx`（删除死文件 `PhaseClock.tsx`） |
| 测试 | `tests/client/a11y.test.tsx`（扩充白天/黑夜双态 AA 对比度）、`tests/client/ux-fixes.test.tsx`（思考态、狼票倒计时/高亮、录音停止、Escape 优先级、跳转关菜单、拷问标签、首页屠边/屠城开关）、`tests/e2e/game.spec.ts`（360×720 `.feed` 可视高度 > 0 与桌面菜单完整可见） |

---

## 4. 边界与非目标

- **不做**：9 人原创角色头像/立绘、主屏常驻 9 席位阵、Galgame 立绘舞台重构与带头像确认点选面板（归 `RFC-033`）；终局翻牌谢幕、首屏身份/内心 OS 复盘、表情差分与 Web Audio 微音效（归 `RFC-034`）。
- **不改**：`src/engine/`、`src/server/` 规则状态机、`RFC-012` AC-9（本阶段席位仍在 ESC 菜单，保留既有 e2e 契约）、`voice-pack/` 与 `.env` 配置。
- **不增**：零新增运行时 npm 依赖，不引入外部 Web 字体，不使用 CSS `:has()`。

---

## 5. 验收标准

1. **双态萌系主题与 AA 对比度**：`global.css` 完整定义 `--border` 与白天/黑夜两套六位 hex Token；夜晚阶段（`NIGHT*`）容器带 `data-theme="night"`、白天为 `data-theme="day"`；`tests/client/a11y.test.tsx` 对白天与黑夜两套全部正文/次要文字 × 三个背景组合自动断言 WCAG AA ≥ 4.5:1。
2. **手机端可读可滚**。360×720 的发言和投票态无整页横滚，菜单可点击。有记录时默认能读正文，主动折叠或短屏行动态仍有可见展开键。打开后至少一行实际正文完整可见，长列表可滚至前后记录。只有标题或被祖先裁切均算失败。
3. **桌面菜单可达**。1280×800 与 1100×800 下，无论身份卡位置，菜单入口完整位于视口及所有裁切容器内，中心能命中并实际打开菜单。
4. **新手发言引导与语音等待提示可见**：移除 `.app__footer .input__hint { display: none }` 后，轮到玩家发言时引导提示在 DOM 与计算样式中真实可见（非 `display: none`），且不代填输入框。
5. **AI 思考进度可见（UI-5）**：当流式状态为 `stream.phase === 'thinking'` 时，界面渲染包含当前思考席位号的可见思考进度提示，结束后消失。
6. **狼人投票倒计时与选中高亮（RUL-17）**：`NightAction` 狼票倒计时严格跟随传入的 `currentRemaining`（20 秒及自定义值均准确，不写死 10 秒）；选中目标按钮应用全局生效的 `.button--selected` 样式；`#wolf-chat` 使用标准输入样式类；准备门槛按服务端已流逝时间计算，刷新后不重置。
7. **语音输入可点击停止**：`SpeechInput` 在 `listening === true` 时按钮保持可点击（不 `disabled`），再次点击触发停止录音回调。
8. **`Escape` 键分层无冲突**：`ResultModal` 打开时按 `Escape` 只关闭 `ResultModal` 且不弹出 `GameMenu`；焦点在 `VoiceStage` 按 `Escape` 推进下一条且不弹出 `GameMenu`。
9. **菜单跳转与拷问标签修复**：在 `GameMenu` 公开事件点「跳到发言」后自动关闭 `GameMenu` 并定位目标发言；`PostmortemTurn` 提问正文前缀显示提问者而非被问者（`target`）。
10. **首页「屠边 / 屠城」开关（FR-7 / D12）**：`Home.tsx` 提供「屠边 / 屠城」切换（默认 `slaughter-side`，文案取自 `TERMS`），选择「屠城」后建局请求携带 `mode: 'slaughter-all'`。
11. **兼容性与样式清洁**：静态扫描全部 CSS 不含 `:has()`、不含无替代 `outline: none`；`ResultModal` 统一使用主题变量，不含硬编码羊皮纸亮白底；`PhaseClock.tsx`、`.night__stage` 与 `VoiceStage` 调试 `console.log` 已清理。
12. **术语与文件行数合规（UI-2 / STYLE-6）**：`tests/security/no-hardcoded-terms.test.ts` 全绿；拆分后的 `src/client/styles/*.css` 与本次改造的 `App.tsx` 及拆出模块单文件均 ≤ 400 行。
13. **首屏与引擎边界不退化（OPS-4 / ARCH-1）**：`pnpm test:perf` 首屏中位数 ≤ 2s 且首页零 `/api/` 请求；`src/engine/` 零改动。
14. **全量门禁**：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`、`pnpm build`、`pnpm test:e2e`（含 `browsers.spec.ts`）与 `node scripts/trace-check.mjs .` 全部通过。

---

## 6. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-032-1 | 狼聊准备门槛刷新不重置是否需要服务端新增字段？ | **(assumption)** 直接复用 `GET /api/games/:id` 已有的 `timer.startedAt` / `totalSeconds` / `remainingSeconds` 推导已流逝秒数，无需改后端接口。**已实证关闭**：`src/server/project/timer.ts` 与 `src/server/routes/games.ts` 已返回 `startedAt` / `totalSeconds` / `remainingSeconds`，本 RFC 零改服务端。 |

---

## Implementation Notes

### CR-030 · 待返工（2026-12-21）

**Spec changed**。D64、D65 更新 AC-2、3，验收从讨论区有高度提升为能读到正文。桌面菜单按可见与命中验证，取消必须在左侧栏的限定。下方旧测试不能证明新条件。AC-13 统计的首页首屏与 RFC-016 同口径，点「开始一局」前零接口请求，此后先取模式，确认后再建局。

### 偏离与设计说明（DOC-1）

1. **白天三枚语义色半档校准（用户 Phase 1 批准）**：按 WCAG 2.1 精确亮度计算，`§2.1` 初稿的白天 `--accent`（`#c4366e`）、`--accent-2`（`#316ec4`）、`--gold`（`#9a6510`）在次级浅粉底 `--surface-2`（`#f7edf4`）上分别为 4.48 / 4.42 / 4.33，略低于 4.5:1。已按用户批准微调为 `--accent: #bc2f67`（4.91:1）、`--accent-2: #2b65b8`（5.03:1）、`--gold: #8c5a0c`（5.13:1），使白天与黑夜全部前景 × 三背景与主按钮前景全部 ≥ 4.62:1。
2. **CSS 按 9 个语义模块拆分（而非初稿 5 个）**：原 5 模块方案经写入后单个文件在 448–510 行之间，违反 `STYLE-6`（≤ 400 行）。现拆为 `global.css`（148 行）、`layout.css`（213 行）、`home.css`（239 行）、`controls.css`（255 行）、`overlays.css`（194 行）、`game.css`（367 行）、`actions.css`（152 行）、`replay.css`（296 行）、`postmortem.css`（185 行），由 `global.css` 顶层 `@import` 并在 Vite 构建期合成为单份 CSS（5.73 kB gzip），首屏零额外请求且全员 ≤ 400 行。
3. **移动端 `< 1024px` 布局兼顾 `.feed` 可见与既有 `elementFromPoint` 契约**：保持 `.app` 三段式 `height: 100dvh` 防止 `.app__footer` 掉出视口导致既有 `game.spec.ts` `elementFromPoint` 失败；同时移除 `.app__footer` 的 `min-height: 170px`、收紧移动端 `.status` 与 `.app__side`，将 `.app__main` 设为 `grid-template-rows: auto minmax(180px, 1fr); overflow-y: auto`（`≥ 1024px` 才启用 `overflow: hidden`），360×720 实测 `.feed` 高度 > 100px 且可滚、发言框与菜单均在视口内。
4. **`PostmortemTurn` 提问者字段名与 `ux-fixes` 测试拆分**：源码实际类型字段为 `pendingQuestion.seat`（而非正文中简写的 `asker`），已修复 `PostmortemTurn.tsx:41` 使用 `label(pendingQuestion.seat)`。为守住 `STYLE-6`（≤ 400 行），将新增单测拆为 `tests/client/ux-fixes.test.tsx`（386 行）与 `tests/client/ux-fixes-home.test.tsx`（127 行）。

### Files Changed（分支 `rfc/032-anime-moe-theme-and-ux-fixes`）

- **新建**：
  - `src/client/app-helpers.ts`
  - `src/client/use-game-session.ts`
  - `src/client/components/GameFooter.tsx`
  - `src/client/components/TruthViewPanel.tsx`
  - `src/client/styles/{actions,controls,game,home,layout,overlays,postmortem,replay}.css`
  - `tests/client/ux-fixes.test.tsx`
  - `tests/client/ux-fixes-home.test.tsx`
- **修改**：
  - `src/client/App.tsx`、`src/client/api.ts`、`src/client/pages/Home.tsx`
  - `src/client/components/{GameMenu,NightAction,PostmortemTurn,ResultModal,SpeechFeed,SpeechInput,TermHint,VoiceStage}.tsx`（`IdCard.tsx` 保持语义不动，缩进对齐在 `game.css` 统一完成）
  - `src/client/styles/global.css`
  - `tests/client/a11y.test.tsx`、`tests/e2e/game.spec.ts`
  - `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md`
- **删除**：
  - `src/client/components/PhaseClock.tsx`
- **零改动核实**：`src/engine/`、`src/server/`、`src/shared/`、`reviews/`、`.dsh/skills/` 均无改动。

### Round 1 阻塞修复（2026-12-20，对应 `reviews/REVIEW-RFC-032.md` Round 1）

- **B1 闭合**：新增高对比度选中态前景 Token `--selected-fg`（白天 `#9c1f52` / 黑夜 `#ffd0e2`）并将 `--accent-soft` / `--accent-soft-hover` 调至 `10%/15%`（白天）与 `12%/18%`（黑夜）；将全部 `--accent-soft` 背景规则前景切至 `--selected-fg`（实测合成对比度白天 `5.43–6.60:1`、黑夜 `6.88–10.32:1`）。`tests/client/a11y.test.tsx` 补齐半透明合成对比度断言、禁用 `--accent-soft`+`--accent` 配对扫描、`--accent-grad` 起止色对比度与 `overlays.css` 零硬编码 hex 锁（N2 一并闭合）。
- **B2 闭合**：`tests/e2e/game.spec.ts` AC-2 扩展为同局依次覆盖 `DAY_SPEECH` 与 `DAY_VOTE` 两态，计算 `.feed` 与 `.app__main`/视口真实裁剪交集可视高度 `> 60px` 并断言实际滚动偏移 `> 0`。
- **N1 / N3 / N4 / N5 / N6 顺手清理**：`NightAction` `#wolf-chat` 补齐 `{n}/300 字` 实时计数（N1）；`ux-fixes-home.test.tsx` 补齐 `GameMenu`+`ResultModal` 双开 `Escape` 优先级锁（N3）；桌面 AC-3 补 `bottom <= main.bottom` 与 `elementFromPoint` 命中锁（N4）；同步 `§2.1` 表色值（N5）；修复 `SpeechFeed.tsx` 空态 `effectiveTab` 判断并取消 `game.spec.ts` AC-10 的 `force: true`（N6）。

### Round 2 阻塞修复（2026-12-20，对应 `reviews/REVIEW-RFC-032.md` Round 2）

- **B2-scroll 闭合**：`tests/e2e/game.spec.ts` 的 `measureClippedFeed` 改为先读取 `.app__main` 与 `.feed__list` 的计算 `overflowY`，仅对 `auto`/`scroll` 容器做滚动测量，并在 `DAY_SPEECH` 与 `DAY_VOTE` 两态显式断言 `mainOverflowY` 与 `listOverflowY` 均属于 `['auto', 'scroll']`（锁死 `overflow-y: hidden` 回归）。
- **N-R2-1 / N-R2-3 / N-R2-4 清理**：`tests/client/ux-fixes.test.tsx` 的 `document.documentElement.dataset.theme` 断言包入 `waitFor` 消除并发竞态；`tests/client/ux-fixes-home.test.tsx` 补齐 `SpeechFeed` `effectiveTab` 空态回落单测；下文验证数字同步至最新实测。

### 验证记录（2026-12-20，Windows 环境实测）

- `pnpm typecheck`：退出码 0
- `pnpm lint`：退出码 0
- `pnpm format:check`：退出码 0
- `pnpm build`：退出码 0（`dist/client/assets/index-*.css` 27.88 kB / gzip 5.76 kB；`ReplayPage` 与 `App` 独立分块）
- `pnpm exec vitest run --project client`：27/27 文件、260/260 用例全绿（含 `a11y.test.tsx` 13/13、`ux-fixes.test.tsx` 8/8、`ux-fixes-home.test.tsx` 6/6）
- `pnpm exec vitest run tests/security/no-hardcoded-terms.test.ts`：3/3 全绿
- `pnpm test:perf`：3/3 全绿（首屏 5 次冷启动合计 903ms，中位数 ≪ 2000ms，chunk 扫描无泄露）
- Playwright e2e：
  - Chromium：`browsers.spec.ts`（2/2）、`game.spec.ts`（含 RFC-032 AC-2/3/4/10 新增 3 条，全部通过）、`postmortem.spec.ts`（1/1）、`voice.spec.ts`（1/1）全部通过
  - Firefox：`browsers.spec.ts`（2/2）全部通过
- `node scripts/trace-check.mjs .`：0 failure(s)
- **既有未改文件的 Windows 环境差异（非本 RFC 引入，已保留原样不越界修改）**：
  1. `tests/helpers/source-scan.test.ts:60` 在 Windows NTFS 上 `readdirSync` 返回 `['a.ts', 'B.tsx']` 而测试未 `.sort()` 期望 macOS APFS 顺序 `['B.tsx', 'a.ts']`（连带导致 `meta/commands.test.ts` 与 `meta/coverage.test.ts` 子进程退出码 1）。
  2. `tests/meta/voice-pack-import.test.ts` 依赖本机 `py`（Python）与 `ffmpeg` 二进制，当前 Windows 环境未安装。
  3. `tests/e2e/voice-tts.spec.ts`（提交 `38cb559` 将音频夹具缩为 50ms 静音 WAV）：Windows Chrome 经 `startFromHome` 同源点击后直接放行播放，两条夜聊在 `waitForTimeout(1_000)` 内已播完卸载 `dialog "当前发言"`，导致后续 `stage.innerText()` 轮询超时；`VoiceStage.tsx` 相对 `main` 仅删除 `console.log` 并加 `Escape` `stopPropagation()`，未改音频播放与队列逻辑。

### CR-030 · 讨论区和菜单返工（2026-12-22，Windows）

分支 `codex/rfc-032-readable-discussion`。依 D64、D65 修订后的 AC-2、3，保留原来 14 项验收及真实操作。改动仅限客户端的空间分配、列表行为与测试，没有更改时限、游戏规则、投影或语音队列。

| 验收 | 做法和证据 |
|---|---|
| 2、4 | 小屏空闲提示和菜单同排，当前发言独占一行。投票保留目标、头像、姓名和每项至少 44px 高的按钮。操作区换行和二次确认会改变剩余高度，以主区实际尺寸限制气泡行数，长发言仍可局部滚动。保留发言引导与播放等待提示。 |
| 2、9 | 记录默认打开，折叠后入口显示条数。只在跟随时滚动列表，调整高度后仍看末行，回看时不抢位置。新发言提醒放在题头，按可见记录数和离开底部时的差值显示。主动点公开事件会回到公开发言并展开，可连续两次定位同一项。 |
| 3、8 | 两档桌面和手机在未主动滚动时检查按钮完整可见，按视口与每层裁剪取交集、中心命中、实点、Escape、焦点复位。保留原用例名以核对覆盖，断言不依赖身份栏位置。 |
| 1、5 至 7、10 至 14 | 复跑日夜对比度、思考进度、计时准备、狼票、高亮、语音输入、屠城、术语、样式边界、性能和完整游戏路径。未改引擎。 |

初始 `seed=13` 的 Chrome 自然布局中 360×720 发言与投票各只有一行完整正文。缩短至 360×640，14 条发言可见完整正文为零。原来仅验证滚动后的高度，不能证明读得到内容。现先按字形的实际范围检查完整行、裁剪和左右与中心命中，再用滚轮与 End 读首尾。保留原滚动量检查，放在自然布局检查之后。

#### 短屏与定位

- 原回归不能发现列表下端越界。补强后，狼人听长发言时，360×720 列表下边为 629.36px，主区下边为 626.89px。WebKit 选中投票目标再开自曝确认，360×640 仍越界 2.63px。往回读时有新发言，再点开自曝确认，旧正文也会消失。新检查在修复前两项失败，修复后均通过。
- 调整后在 Chrome、Firefox 和 WebKit 使用实际脚本局 `seed=13`。同局的 360×720 发言 9 条、投票 14 条，各有 3 行完整可见。主动回读，再收到发言，360×640 仍看到首条正文及新消息提示。选择目标、确认自曝前取消，原来的选择与末行仍在。三引擎均无整页横滚。三引擎狼队长发言在 640 至 844 的 17 档高度逐个量确认开关前后，共 102 组，列表底部均在主区内，菜单中心均可命中。
- 发现同一份记录重绘可能把刚滚到首条的 WebKit 拉回末尾。复现时测试读数从 0 变成 1000。改为末条或布局实变后才跟随。另有一次关闭确认区导致滚动通知早于尺寸更新，控制用例 4/5。区分尺寸变化后，长发言两种角色各跑 5 次均通过。三引擎带原始动效各开关 15 次，45 次均回到末尾。在第一条阅读时展开确认也能读到原文。
- 用隔离副本验证滚动保存、同一目标再次跳转、跟随列表、短屏行数、正文可见、手机菜单、桌面命中、等待区布局、主区高度、确认区挤压、重绘和新消息按钮。12 次单点破坏均触发预期断言，逐次校验还原摘要。副本的前后各 29 项组件与 4 项浏览器检查通过。

#### 本轮文件清单（FILES CHANGED）

- `src/client/App.tsx`、`src/client/components/GameFooter.tsx`、`src/client/components/GameStageColumn.tsx`、`src/client/components/SpeechFeed.tsx`、`src/client/styles/game.css`、`src/client/styles/global.css`、`src/client/styles/layout.css`、`src/client/styles/phone-discussion.css`、`src/client/styles/stage.css`
- `tests/client/playtest-ui.test.tsx`、`tests/client/spectator.test.tsx`
- `tests/e2e/game.spec.ts`、`tests/e2e/readable-history.ts`、`tests/e2e/voice.spec.ts`
- `RFCS.md`、`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md`、`TEST-STRATEGY.md`

#### 额外短屏检查

- 360×568 下的浏览器可用区域更小。最初发言列表下端超出主区 4px。投票时主区多出 33px 滚动距离，展开后看不到完整正文。加回归后先在发言态失败。第一次调整后，通用手机规则覆盖了短屏规则，选人再展开自曝确认时列表下端仍超出 8.78px。调整层叠顺序，缩减卡片和操作区周围留白，不减正文大小和 44px 目标高度。三个高度的发言、投票、滚到两端和确认区检查均通过。另在相同树的隔离副本禁用短屏规则，列表又越界 4px，撤回前后两次均通过。
- 额外手工脚本在三引擎各看 568、600、639、640 四档高度的首尾正文、菜单、折叠与确认。最初用 tsx 直接执行浏览器回调，有 `__name` 辅助函数缺失，未计入结果。使用 TypeScript 转译后，第一次 Firefox 在 568 发言时报告一次中心被遮挡，后一项找不到自曝按钮。该次脚本遇错后未关闭确认区，后续七组废弃。未保留首次遮挡点的元素，原因未确定。补记命中元素并确保失败也复位，保留原判定。Firefox 原点复测 8/8，在隔离副本另开三局 24/24。 最后同一构建的三引擎 24/24，各自然落点 `scrollTop = 0`，整页横向溢出为 0。

另在额外短屏改动前对照 9 个用例文件。原有断言均保留，滚动测量完整迁移至 `tests/e2e/readable-history.ts`，新增尺寸继续用同样的实际命中和正文断言。

最早将讨论区、复盘和菜单改动叠加后，三引擎抽屉、手机术语和长发言专项 11/11（58.2 秒）。基本测试 1615/1615。多份验证同时运行时，覆盖率子进程中的 C-186 三十局自对局耗时 5019 毫秒，超过原 5000 毫秒限制，报告没有生成，meta 68/70。此轮设置过 `VITEST_MAX_WORKERS=1`。保留原命令、原时限和断言，错开后重新验证，以下记录最终版本。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1615 passed (1615)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 215ms
✓ built in 84ms
pnpm test:perf   3 passed (4.0s)
改动合并后、追加 568 高度前
pnpm test:e2e --list   Total: 60 tests in 9 files
pnpm exec vitest run --project client tests/client/playtest-ui.test.tsx tests/client/spectator.test.tsx tests/client/last-words.test.tsx   48 passed (48)
pnpm test:e2e tests/e2e/browsers.spec.ts tests/e2e/game.spec.ts tests/e2e/voice.spec.ts --grep '长按回车或空格移焦|Tab 能到发言区|八个术语|复盘抽屉|RFC-032'   18 passed (1.5m)
追加 568 高度后
pnpm test:e2e tests/e2e/game.spec.ts --grep 'AC-2 / AC-4'   1 passed (19.6s)
pnpm test:e2e   60 passed (6.0m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 82.3 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### CR-030 · 身份与记录第四轮返工（2026-12-22，Windows）

在 `codex/rfc-032-readable-discussion` 上按获批计划处理 C-363 至 C-367。前一轮结果来自 `897f760`，本轮开始前纳入共用按键修正 `5fd41fb`，全量前纳入菜单焦点修正 `efe1c93`。实际实现沿用身份卡、投影与播放队列，未增加新弹层、服务端请求、对局状态或计时逻辑。这里的修复只保证现有牌桌可读可操作，目标构图另按 RFC-036 验收。

#### 修复前

- 在 `897f760` 的隔离副本比对 729 份文件。Chrome、Firefox、WebKit 的 360×720 实局 `seed=13` 中，在自己发言、补听和投票已选三个时刻点击“我的身份”。9 组身份卡都只有 104px 宽，原本给菜单按钮预留的宽度误用于整个身份区。Chrome 本人发言时，卡片 y167–626，菜单 y634–670，正文列表 y745–813。播报时卡片与菜单中心都会点中台词。还原动效设置后另查公开事件定位。启用减少动态效果时，三引擎虽然读到 `scrollBehavior: auto`，显式平滑滚动仍记录到 77、158、14 个位置样本，从开始记录到最后一帧分别约 385、695、232 毫秒。
- 用本局公开及本队可见投影固定 7 条公开发言和 4 条狼聊。列表都可滚动。往前读狼聊后切回公开，三引擎没有收到一条新事件，全部出现“有新发言 · 3 条”。同一 `readThrough` 被两份列表复用。
- 以第 2 天 2、3 号依次发言、4 号思考为样本。在 360×720，折叠后思考提示消失，座位上也没有可见提示。一个独立实局注入 9 号思考，折叠后三引擎仅有屏幕右侧 x1072–1074 的标记，同步失败时同样不显示提示。展开后恢复。长发言期间，360×568 自曝确认打开后重新展开记录，三引擎的列表均只有 18px 高，行高 20px，没有完整正文。WebKit 未确认时也缺上方 4px。
- 在该副本额外核对折叠后阅读位置。去掉恢复原位置的赋值，实际滚动回归失败，撤回前后 `playtest-ui` 均 13/13。

#### 实现与复验

- **AC-2、3、4、8（C-363）**。展开时让身份卡独占一行，仅菜单保持按钮宽度，留出可滚动的卡内区域。菜单与收起并排。键盘可进卡片，先关上层菜单，再收起身份返回顶栏，跨到桌面后清除手机展开状态。跳转公开事件也会收起身份。补查 360×720 自己发言时向上读，填写后打开身份和菜单，草稿和位置保留，投票选择后再查身份仍可确认。三浏览器按真实文字、外层裁剪和中心命中检查角色、昵称、技能及目标，包含菜单实点和横竖切换。
- **AC-2、5（C-364、365）**。记录和思考、同步状态分开显示，折叠只收正文。保留原角色与发言。使用 2 号说完、3 号播报、4 号思考的公开状态，在 568、640、720 检查收起、重开、异常、恢复和静音。568 高自曝确认中，Chrome、Firefox、WebKit 可读列表从 18px 恢复至 44、44、38px，末行文字完整可见。查身份时收紧台词留白，保持播报按钮和状态可用。短屏用 End 读到队友，关闭后回到正文，取消确认不触发自曝。保留原 701、640 两档的狼人和村民测试。
- **AC-2、9（C-366、367）**。记录位置、是否跟随及新增数按公开、狼队各自保存。切换和折叠不重算，真实新增一条，暂时收回和放回尾行仍只记一次。主动跳到同一原话时重新读取系统动效偏好。常规平滑，减少动态效果时第一帧就到高亮目标，菜单关闭，页面和牌桌不滚。这里只处理当前可见记录，发言转投票、队伍出局与手账的扩展要求分别按 RFC-035、036。
- **AC-1、6、7、10 至 14**。复跑日夜对比度、夜间角色操作、发言输入、术语、模式与启动、体积及样式边界。早期记录的 5.73 kB 为当时样本，不能代表后续版本。验收以本轮构建、性能与实测结果为准。
- 测试先在旧实现失败。新增组件检查 4/4 命中缺口，Chrome 三个新场景分别抓到身份被覆盖、只有半行和无更新时错误报新增。修正后组件 5 文件 60 项通过。初版 Chrome 八项通过，组合实拍发现短屏查身份时按钮被挤出。调整后新场景三引擎 9/9。再补 568 高查身份滚到队友、关闭后回到确认，实测 720 高 WebKit 换行占用额外一行，收紧台词内边距后相关场景三引擎 6/6。
- 叠加已暂存补丁到干净副本，核对 735 份受控文件，逐项只改一处并还原。移除折叠后的思考、异常、频道隔离、位置恢复和动效偏好，5 处均触发目标断言，开始及恢复后均 17/17。浏览器撤掉卡片可用宽度、状态行压缩、直接跳转或回焦也各失败一次。直接跳转退化成平滑时首帧为 335px，预期 0。恢复前后正例均 3/3。副本已核实收回。

#### 主动展开的相邻操作

第一版通过 1627 + 70 项、性能 3/3 及浏览器 84/84（6.6 分钟）。收尾时另从相反的顺序检查。先收起记录，再打开身份，最后按「展开记录」。身份卡仍占着阅读空间，展开后只能看到标题。宽 360、高 568、600、640、720，分别有无自曝确认，三种浏览器一共 24 组。以正文行与列表、主区纵向交集及思考提示中心命中衡量，原样只有 6 组符合。查看身份期间允许单独滚动卡片，主动回到记录时给原话腾出空间。

- 从身份返回阅读时，展开、手动切换频道及点新增提醒共用同一处理。轮询、自动切换、收起正文都不会代关身份卡。公开事件跳转沿用原处理。补入 1 条组件检查及 2 条浏览器内的操作。原样各失败 1、2 项，Chrome 分别报正文没有一整行和手动切换后身份仍展开。
- 修正后组件定向 18/18，三引擎原 3 组场景 9/9，含回车展开、思考、确认仍可点和频道往返。上面 24 组重新测量，24 组均有整行和思考提示。568 自曝待确认仍能读到 44、44、38px 的列表内完整一行。展开身份时长内容可在卡内读，极矮屏的记录仍可能需向下滚动或收回身份才看全。
- 在 `efe1c93` 副本叠加本轮交付代码和测试，逐字节比对 736 个文件。分别反转展开条件、移除手动切换通知、移除新发言通知，各有一项失败。断开页面收起身份的处理，Chrome 上述两项均失败。逐次核实原始摘要。组前与恢复后分别 5/5、2/2。
- 用上述已还原副本的生产构建再走 `seed=13` 三浏览器、360×720 实局。模拟语音结束或停在当前句。本人发言、2 号仍在播报、已选中 2 号三处分别展开身份、检测菜单命中，再从折叠状态用键盘返回记录。身份卡宽 337 至 344px，菜单 104px。补听时记录列表可见高度 96、93、93px。九次返回均聚焦收起记录，能读完整一行，草稿「这段还没说完。」、2 号播报或「确认投给 2 号」不变，额外动作 0，页面纵向滚动 0。独立测量第一次在页面求值时缺少转译工具的 `__name`，改用 TypeScript 直接转译原同一行可见性检查再完成测量。未改验收断言。
- 另用 `seed=13` 首夜实局，狼聊 100 秒、狼票 20 秒，保留测试服务的准备门槛和开票延迟为零，停在 7 号第一条队内语音。360×720 下三端 Tab 到身份，回车展开。开始时身份 5/5、目标 18/18 个非空字符中心点可见，按 End 在卡内滚到底后技能 11/11 可见。两次 Tab 进入菜单按钮、回车打开，Esc 关闭后按钮有焦点圈。菜单九点均命中，中心实点可打开，无额外动作。未把滚动前后的内容算成同屏。

#### 本轮文件清单（FILES CHANGED）

- 客户端 `src/client/App.tsx`、`src/client/use-mobile-identity.ts`、`src/client/components/GameStageColumn.tsx`、`src/client/components/IdCard.tsx`、`src/client/components/StatusBar.tsx`、`src/client/components/SpeechFeed.tsx`、`src/client/styles/phone-discussion.css`。
- 回归 `tests/e2e/browsers.spec.ts`、`tests/e2e/mobile-reading.ts`、`tests/e2e/voice.spec.ts`、`tests/e2e/game.spec.ts`、`tests/e2e/readable-history.ts`、`tests/e2e/speech-fixture.ts`、`tests/client/reading-state.test.tsx`。
- 文档 `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md`。独立评审者追加的 `reviews/REVIEW-RFC-032.md` 第四轮随本次交付，原文保留。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  168 passed (168)
      Tests  1628 passed (1628)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 187ms
✓ built in 82ms
pnpm test:perf   3 passed (3.7s)
pnpm test:e2e   84 passed (6.4m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 64.2 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。本轮开始全量验证前的 75 项均保留。三个移动端场景在三引擎共 9 项，合计 29.1 秒。
