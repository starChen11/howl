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

### CR-030 · 听、查、说的共同入口第五轮返工（2026-12-22，Windows）

在 `codex/rfc-032-readable-discussion` 按获批计划处理 C-384 至 C-388。先纳入 `999ebc1` 的首夜身份和菜单焦点。前置短窗口修复完成后，纳入 `90b99ab` 的横屏底栏、可滚动的身份卡和新增两组浏览器场景。保留引擎、服务器、投影、时限、浏览器合成与音频来源。未增加服务端字段或第三方依赖。

#### 复现与约束

在 `3d54cae` 的独立副本按清单核对 736 个文件。按同一操作收齐相邻入口，以下数值来自修复前的生产构建与实际引擎的可见投影。

- 360×568，从上一条发言、下一人思考到自曝确认、收起和再展开。短句和原长句各做有无「模型降级」的对照，三引擎 12 次初始均能看完整正文。直接展开时 6/12 失败，滚到顶部再重开时 12/12 失败。Chrome 短句标记场景文字纵向 419 至 439，列表只有 427.6 至 472.1。
- 模拟口述，三引擎分别测 360×568、640、720，20、150、290、301 字。720 高时 290 字预览占 334px，主区高 0，菜单和收起键均未命中。568 高时 150 字已只剩 9 至 15px。输入草稿仍在，未发动作。
- 播报 2 号且还有 3 号一句。普通与自动播放受限各按台词面板和 4 个工具栏按钮。三引擎 30 条 Esc 路径中，正常播放的台词面板 3 条短按正确，长按又会继续吞下一句。其他 27 条短按全部打开菜单，未推进。
- 真实引擎种子 13，3 号在发言（35）和遗言（57）同说「我先过。」。旧历史只留 35，公开面板的 57 无法定位。换一句后两条都在。改成放弃遗言，33 和 57 两条放弃记录都没有可匹配的话。另用受控浏览器检查当前、队列和快进后的跳转，播放期间的目标会迟到，快进后正常发言能定位，放弃遗言仍无落点。
- 文件行数检查用隔离副本复测。手机样式扩到 405 行时原检查第 385 行失败，退出 1。手机身份模块扩到 404 行后原检查仍通过 16 项。各自按字节恢复，并在改动前后验证 16/16。

#### 修复与实测

- 用 `isSpeechEvent` 统一公开事件定位与提交记录。跳过没有正文，优先此前最近的一条，其次首条，实在没有时禁用。流式文字与同序号原话合并，降级提示只标对应的一条。重新跑首夜猎人离线局 `seed=2`，三种浏览器均返回 HTTP 200 和放弃遗言事件 61。点击该项、首夜遗言、再点该项，九次都定位到 40。实局远端无额外发言。另以种子 13 的真实引擎投影验证同文发言 35、遗言 57、放弃 33 及放逐分别定位。当前句跳回原舞台读开头。未播到的公开记录只在主动查找时单独显示，不改变播报顺序。
- 统一在有当前句的播报区消费 Esc。连发、选字不推进，按钮仍保留回车和空格的原操作。末句退出时只为失焦的控件回落。开始播放新一句后，旧音频迟到的恢复结果不改变当前状态。长录音预览可独立上翻，留在末端时才跟随。手机短屏在可用高度不足时合并标题与频道占用的行数，降级标记与发言人并排，保留记录首尾选择。
- 先用新增检查检测旧实现。组件 7 项失败、57 项通过。跨浏览器口述与手机阅读 12 项、舞台快捷键 6 项、查找原话 6 项分别在预期处失败。初版浏览器 18/30，暴露首条差一个像素时被当作跟随、身份展开后思考提示被盖、队列补入后目标离开视口、末句焦点丢失。修正后三端 30/30。再把 301 字口述叠加自曝待确认，640 高时列表下沿超出 10、10、12px，三端失败。调整列表最小高度后三端 3/3，确认和取消不发动作。类型检查曾指出目标库无 `findLast`，改用兼容的数组查找。
- 三引擎对照原有长短句与标记组合共 36 个落点，每个都有一整行命中，主动 Home 的 12 组保持在顶部。公开与本队两种频道另验 12 次开合和切换，主区无额外纵向溢出。独立的 36 组录音尺寸里，720 高的 290 字预览为 54px，568 高为 26px，菜单、记录、输入框、停止均直接命中。另测手机与桌面遗言、竞选和狼人发言共用入口。识别临时文字没有替换草稿或发送动作。
- 初始组合 `4a84ecb2` 和反例副本核对 740 份文件。组件 115 项和 Chrome 专项 10 项前后通过。单点撤销连发防护、播放拦截时响应、分开同文、跳过回退、短屏布局、预览高度、叠加确认的可用空间、队列定位和补入跟随，以及让身份或记录模块超出 400 行，这 11 项均分别命中。另一个迟到成功回调在原检查里漏检。观察回调返回后实际绘制的帧，撤掉保护时三端都错误显示「下一条」。要求先有旧回调已返回的证据再检查画面。单独撤掉旧成功和失败回调的保护各触发三引擎 3/3 失败，复原前后正例各 3/3。逐项按字节恢复。

#### 与前置的联合复验

- 原组合 `4a84ecb2` 曾通过单元与客户端 1635 项、工程 70 项、性能 3 项和三引擎 114 项。随后加强迟到回调检查并纳入前置的六个横屏与桌面场景。下面列出最终版本的完整结果。
- 以 `90b99ab` 为起点，合并后核对 `5a964743` 和独立副本的 742 个文件。分别破坏上述十三处，恢复后核对原始字节和文件摘要。撤销 Esc 连发保护时五处失败，其余各一处失败。两条旧回调都在 `tests/e2e/playback-keys.ts:132` 看到 true 变为 false。独立诊断脚本未识别这两条自定义错误提示，逐条核对原始失败信息和退出码 1。恢复前后的正例各为组件 79/79、Chrome 12/12，含新增首夜查询，私聊权限、语音输入和播放时限未改。
- 在模拟口述保留 301 字预览，三种浏览器分别从竖屏切到横屏和桌面。发言、狼聊、警长发言和遗言共 108 个位置，页面与底栏均无横向溢出。19 个位置需在原区域内滚动才能点到预览中部或自曝键。滚动后 108 处均可到达，停止录音始终可见。12 次停止均保留原草稿，未发送动作。
- 同一版本另查已登记的跨阶段交接。警下选票在听完前就能操作，普通与警下投票都可能在提交断网或旧轮询返回时重新开放。狼人转观战后默认播放仍可保留私聊。后续按 RFC-035 核验，这些不计入本轮已修复项。

#### 继承矮桌面与横屏修复后的验证

- `5a964743` 已通过 120 项浏览器（7.8 分钟）。随后从前置 `bf92cde` 纳入短屏桌面和横屏重开时的定位、标题与两组回归。没有重复注册相同的矮桌面测试。将公开与狼队记录样本提取到 `tests/e2e/channel-history.ts`，沿用原来的选席和记录，补上 568×320、720×360 两个频道从头读、收起重开、切换后保持旧位置的断言。独立看首行与末行，不能让其中一种定位掩盖另一种。
- 另一条路径从 2 号长话的第一行开始，静音下加入 7、8 号原话并轮到自己写发言。新消息要增加两条且不替玩家滚动。1024×600 三种浏览器先都在首行断言失败。用横向空间把署名和长话放在同一行，保住第一行。以 `54a6de25` 定向三端 21/21。七种桌面另比公开、狼队、收到两条和回到最新共 84 处，标题、按钮和正文都可见。与副本比对 744 份文件。逐项撤去过高记录框的首行对齐、桌面容器、主动定位、末行定位和长话排法。Firefox 分别命中 1 个预期失败。各文件恢复原始字节，三项正例前后均通过。
- 附加探针前两次在浏览器内未能正确运行临时脚本。改用 TypeScript 转译已有辅助函数后复测，不把诊断脚本出错当作产品结论。360×720 有「模型降级」的短句，打开身份后，4 号的思考提示仍在。列表高度 46px，台词上半段被挤出记录框，三端在滚动主区后还是看不到一整行。先在三端补断言均失败，之后让身份展开状态的实时提示占首行，缩减频道与标题的占高，降级提示与人名同组排版。先保留 144px 让记录本身能容纳首行，特别矮的屏幕沿用可滚动主区。三端联合定向 12/12。
- 中间版本 `76f6ef05` 再次对齐 744 个文件。用长句和带标记的短句，身份卡保持展开，360×720、390×844、375×667、360×640、360×568、412×915、540×720、720×360 和 844×390 在三端共 54 组。360×720 初始和头尾共六组均有正文。其余尺寸中有 24 组在查看身份时需要先滚动主区才能同时查记录，滚到记录后 54/54 都有整行，回到首行 54/54 也都能读。另验主动打开记录不要求额外手动收起身份。
- 最后一组隔离反证第一次因诊断脚本的正则语法出错，没有发生注入。改正诊断脚本后在 Chrome 分别还原旧身份布局、撤掉短屏排版、禁止队列补入时继续跟随、恢复口述与确认同时出现时的原固定高度、撤掉主动查找队列原话。各命中一处。依次为带标记短句被裁、署名被裁、列表最后一条不可读、操作区多占 9px、找不到序号 7。逐项按字节恢复且核对摘要。三项正常用例在反证前后都通过。

#### 播报和键盘共用同一份前置后的验证

- `76f6ef05` 已通过完整三引擎 126 项（8.1 分钟）。纳入前置 `54dc20d` 后保留横屏焦点、新发言和长台词的所有原检查。组合 `361fd3fc` 通过联合场景 45/45（三引擎，2.0 分钟）。另外把整队发言换成长句，分别测普通播放和拦截自动播放。在 360×720、720×360、1024×600、1366×768、390×844 滚到当前句底部后按住 Esc。三引擎 30/30 每次仅前进一步，下一句从顶部开始，没有额外操作。
- 对齐 745 个文件后，隔离副本逐处恢复旧行为，分别检查长按重复跳句、受阻时打开菜单、按键不能滚读、同批新发言多次提醒、身份下带标记的短句、短屏署名、排队发言补入后不再跟随、口述与确认同屏及查找未播到的原话。Chrome 各一项在对应断言失败，九次逐一恢复并核对文件字节与摘要，前后各通过 7/7。
- 录音预览获得焦点后自然结束或网络出错，三引擎六次都把焦点留给了页面。新增检查的六次失败都指向「语音输入」未聚焦。仅当玩家仍在牌桌预览里时记下原来的录音键，预览卸载后已有焦点则不干预，录音键随回合消失则回到菜单。保留拷问逻辑。首验 4/6，Chrome 横屏底边超出 1.0625px，Firefox 从预览 Home 返回时没有焦点圈。给预览留出焦点边距，补上键盘和指针混用时的焦点圈，复测 6/6。另经 Tab 进入长预览后从狼聊进狼票、遗言进开枪，三引擎六次焦点都回到菜单，均未发出动作。极矮横屏可在原区域内滚到预览，Tab 与 Shift+Tab 检查完整边界、停止键与草稿，保留输入提示。
- 组合 `357d13c7` 的副本再次对齐 745 个文件。Chrome 去掉预览结束后移焦、强行从输入框抢焦点、去掉预览的滚动边距、恢复 144px 记录区最小高度各命中一次。依次为语音输入未聚焦、草稿失焦、底部超出 1.0625px 和口述确认时超出 9px。Firefox 撤去补充的录音键焦点圈，键盘检查从 true 变成 false。五处均逐项还原且核对 SHA-256，正例前后均 4/4。

#### 叠加同步与打开身份

- 在 `357d13c7` 完成 1635 项单元和集成、70 项工程、性能 3 项及浏览器 135/135（8.5m）。保留当时 114 项标题和顺序。补检查列表是否保持可见且实际命中后，三端在键盘直达新发言和切频道共 6 处失败。前者 720×360 列表位置点不到，后者 1024×600 记录下沿超出主区约 35px。
- 同步 `df410382`。共用规则和两条新场景在前置处理，这部分只保留录音与记录共用剩余高度的两处计算，以及桌面频道切换时列表完整命中的检查。使用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '同步时键盘|展开身份后键盘|键盘直达新发言|切频道不会误报|口述三百字|短屏展开时降级|查当前或队列原话|时，台词和四个按钮'` 对照实现，27/27 通过。
- 组合 `38daa699` 在独立副本核对 746 项受控文件。对照用 `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '查当前或队列原话|口述三百字|正常播放时，台词|切频道不会误报'`，改动前与还原后各 4/4。逐项只跑对应的浏览器场景，各有一项失败，恢复后 SHA-256 与源文件相同。摘要列前九位。

| 每次改动与命中原因 | 原始 → 改动 |
|---|---|
| 撤掉预览消失时还焦，语音按钮未聚焦 | C4D87C59E → 26A303C70 |
| 录音确认时恢复 144px 最小高度，记录下沿超出 9px | C58C35A1B → F67EF5AB7 |
| 撤掉 Esc 连发保护，余下 4 条变 3 条 | A5FD0C225 → 99749472F |
| 去掉主动查询的队列项，找不到序号 7 | 357222536 → B2DF043E5 |
| 桌面最小高度改为 118px，记录越界 32px | D16BAE275 → E6BAC5CCF |

再把临时口述和同步提示同时放进双频道投影。前两次从命令行导入的临时脚本不能在浏览器执行识别替身和字形检查。将这两项先用 TypeScript 转译后再测。草稿「我先记一下」，预览到 290 字按 Home，增长到 300 字，六组均保持预览焦点和顶部。正常和同步各查 360×720、360×568、360×640、390×844、540×320、568×320、720×360、1024×600、1366×768，分别取自然、Home 和 End 落点，三端 162/162 有一整行且首尾可读，菜单、停止录音和记录的中心均可点，无页面横向溢出。同步提示出现的 81 处均能命中提示。三档横屏在读记录时预览中心可能在底栏的滚动区之外，另按停止键 → Tab → 预览 → End → Shift+Tab 返回做 18/18 次核实。预览和停止均获得焦点并能命中，停止后保留草稿，未提交动作。

#### 与长发言阅读位置合并检查

在独立工作树把 `38dcfd3` 和本轮客户端、浏览器测试合用（树 `1919a751`）。口述使用浏览器识别替身，关闭系统播报。以下按实际可见文字、命中位置和请求核查。

- 滚轮停在旧发言中段，口述临时文字从 24 字增到 300 字。取 360×720、360×568、375×639、390×844、360×420、512×320、539×360、568×320、667×375、720×360、1024×600 和 1366×768。正常环境和减少动态效果下触发同步两组，三端共 144/144 次仍可读到原字。草稿没变，停止和菜单可点。300 字的 72 次中有 20 次读旧消息时要滚动底栏才能看到预览中心。用 Tab 到预览、End 读到最后、Shift+Tab 返回停止录音，72/72 次焦点和点击都有效，无误提交。
- 让 3 号的遗言重复白天原话。分别定位 3 号被放逐、3 号遗言、2 号放弃遗言，按各自公开目标检查序号和正文。三端各查 360×720、360×568、539×360、568×320、720×360、1024×600 和 1366×768。在正常滚动到位和减少动态效果立即到位两组中共 126/126 次正确。初版临时脚本的计时函数重名，改名后重跑计入结果。
- `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '查当前或队列原话|口述三百字|正常播放时，台词|记录读到中段'` 撤改前、恢复后各 4/4。上表前四项重做均单独失败。另把记录能否放下固定为否，序号 7 末行不可读（93369E648 → 0CF69F07D）。使旧位置恢复条件不成立，720×360 收到两条消息后原字不可见（07AB44959 → 92DAA9C28）。这六处逐一按 SHA-256 还原。核对受控文件后回收临时副本。

#### 口述过程中转屏

在前置 `fd5761d` 的隔离工作树核对 745 份受控文件。合入本轮补丁的树为 `4e3b1feb`。一组 24 项浏览器检查通过 23 项，WebKit 横屏按 Tab 后能看到焦点样式，预览中央仍命中外层。重复量取 36 次，2 次在原生定位完成前取值，下一次绘制时已正常。对照则先用键盘读临时文字，再不按键直接转屏。后者在绘制完成后仍会裁切，72 次中 42 次框不全、28 次中心不可点。三端补上转屏测试后均在焦点命中处失败。

- 底栏在尺寸改变时将已聚焦的预览纳入原有校正，按键后按同组测试的 `paint` 等布局绘制，再沿用原有完整裁切、命中和焦点断言。只有本来在读末尾的预览才跟随换行。第一版已把整框带进可见区，WebKit 仍会在读到末尾立即切换时误退 140px。用上一次与当前的末端位置核对迟到的滚动通知，避免将旧末尾误当作上翻。停止、识别和发出操作沿用原路径。
- 修改后树 `15017d55`。三端口述场景 3/3。读到开头及末尾后依次改变视口，72/72 处仍是原焦点、完整预览及对应文字端点。刚按 End 或 Home 到位就立即切换 360×320 与 720×360，首版在 WebKit 56 次中偏离 6 次，修正后三端 168/168 次保留端点。
- 组合连续补位提示、同步提示、两个频道和发言草稿，临时口述从 24 字增至 300 字。正常和减少动态效果各查 17 种尺寸，三端共 204/204 次保留原字、草稿、菜单、停止按钮与补位提示。68 次预览中心在底栏可见区以外。用 Tab、End、Shift+Tab 读末尾再回到停止，102/102 次两者都完整可达。零动作请求及页面异常。
- `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '口述三百字' --project=chromium` 在破坏前及还原后各通过一项。单独移除预览定位（3B6701825 → DE2033CEE），焦点中心不可点。取消预览尺寸监听（F2800F280 → 4C1368268），离末端 119px。改为总是追到末尾（F2800F280 → 15F1C594D），离原开头 279px。三次逐项失败且按 SHA-256 还原。核对并回收临时工作树与两份补丁。

#### 公开发言按原序号合并

与 012 一起处理同一原因的 C-406。在前置分支先验证并交付 `src/client/app-helpers.ts`，本轮直接复用。它只合并同一序号的重复正文，把尚未进入投影的新台词单列，补位不影响早先的同文原话。本分支核对同文的普通发言与遗言、重复事件、无正文和语音队列定位。正式验收包括前置的竞选、归票和票型跳转。合并前置 `227a094` 时确认 012、016、025 与 026 均已评审。合并结果 `c65273ff` 与上次试合的 `15017d55` 恰有 12 个文件不同，均在本次前置和流程文档交付中。五处重叠文件按变更逐段核对。除索引与浏览器入口保留两边新增内容外，其余十项与前置相同。

#### 放弃遗言与此前发言

前置 012 复核期间另收到同一 C-386 的实例，按原输入从头走局。种子 13、屠边、脚本模式，1 号输入「我先听警长归票。」提交并在首轮弃权。4 号在普通发言和归票都说「我先过。」，4 号弃权，其余 AI 投 4，遗言跳过。收到 4 号公开的放弃遗言后保留本人投影，阻断后续实时更新，分别打开 360×720 正常动态、1366×768 减少动态。逐次重载确定没有旧高亮，再从公开事件点击跳转。

主会话抽取前置版本 `df43ccb`，核对 747 项受控文件，运行构建。Chrome、Firefox 的归票、唱票、放弃遗言在第 65、76、81 条，WebKit 在第 66、77、82 条。最初把第 81 条写成固定输入，WebKit 碰到第 81 条是阶段变化，当次未作断言。按公开事件类型和 4 号实际发言核对后复跑该引擎。三端六次点击放弃遗言均找不到高亮，另 12 次点票型与放逐均高亮归票。

合并前置后的生产构建实际序号为 chromium 65 / 76 / 81、firefox 65 / 76 / 81、webkit 66 / 77 / 82。分别核对最后两句同文、归票前后阶段和 4 号跳过的遗言。三引擎分别点击放弃遗言、票型与放逐，共 18 次，均高亮最后的归票，文字实际可见、可命中。每局只提交发言与弃权各一次，页面无异常。使用测试局内存服务、脚本决策与同局公开记录，关闭自动朗读以隔离定位。测试服务设置狼聊、狼票、遗言 3 秒，狼票等待为零。没有修改游戏默认值。另用种子 13 无人上警的连续两帧实测。第一人开口前，第 33 条放弃遗言在菜单中禁用。3 号开口后不关菜单即能选中该项并定位第一句（35）。三引擎点击均命中，无动作请求。

#### 本轮文件清单（FILES CHANGED）

- 客户端 `src/client/components/EventPanel.tsx`、`src/client/components/GalgameStage.tsx`、`src/client/components/VoiceStage.tsx`、`src/client/components/GameStageColumn.tsx`、`src/client/components/GameFooter.tsx`、`src/client/components/SpeechFeed.tsx`、`src/client/styles/game.css`、`src/client/components/VoiceInputButton.tsx`、`src/client/styles/controls.css`、`src/client/styles/phone-discussion.css`。
- 组件检查 `tests/client/a11y.test.tsx`、`tests/client/a11y-status.test.tsx`、`tests/client/event-panel.test.tsx`、`tests/client/ux-fixes.test.tsx`。
- 浏览器检查 `tests/e2e/voice-input.spec.ts`、`tests/e2e/speech-fixture.ts`、`tests/e2e/mobile-reading.ts`、`tests/e2e/channel-history.ts`、`tests/e2e/action-keys.ts`、`tests/e2e/browsers.spec.ts`、`tests/e2e/recording-layout.ts`、`tests/e2e/playback-keys.ts`、`tests/e2e/record-jumps.ts`。
- 文档 `RFCS.md`、`TEST-STRATEGY.md`、`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md`。保留独立评审者追加的 `reviews/REVIEW-RFC-032.md` 第五轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1642 passed (1642)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 205ms
✓ built in 189ms
pnpm test:perf   3 passed (3.6s)
pnpm test:e2e   153 passed (9.5m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 74.7 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。前置的 132 项按原顺序保留。本轮新增七个场景，三种浏览器合计 21 项，用例本身合计 47.128 秒。

### CR-030 · 从公开事件找回原话，第六轮返工（2026-12-22，Windows）

基线 `83e07e6`，前置 012、016、025、026 均已评审。沿用已批准的公开事件跳转与焦点范围（AC-2、8、9）。本次只修 C-407。C-408 为音频回退期间的提示建议，留在已批准的 035 语音交接路径一并核实。未改时限、播报、可见范围、投影和服务端。

#### 复现与修复

- 在基线隔离副本核对 751 个文件。Chromium 跑种子 13 的实局，360×720 输入本人草稿后，到记录末尾按 Esc，从公开事件定位上警。序号 32 已高亮，列表可见纵坐标 248 至 487，原话却在 −93 至 −68。列表开始平滑滚动后，菜单还焦在同一轮打断滚动。改变动效偏好和入口做对照，两条对照均能看到目标。
- 用真实引擎生成可见投影，控制浏览器播放和请求。6 号正在讲，7 号排队。定位 2 号放弃遗言对应的原话 35。修复前 Chromium 六条路径有五条点不中正文。568×320 减少动效时，菜单把主栏拉回顶部，视窗 101 至 268，首字在 362 至 382。新增回归在三引擎全红。Chromium、WebKit 在 360×720 的 Esc 入口失败，Firefox 在矮横屏失败。
- 跳转时列表先以 `preventScroll` 接焦，再定位目标。菜单仅在没有新焦点时恢复原入口，保留普通关闭和阻塞层优先级。改后种子 13 的三条路径都能点到原话（283 至 308），草稿保留。六条历史路径均命中，568×320 主栏滚到 167，原话在 195 至 215。正在播和正在排队分别从菜单、键盘进入，五种尺寸共 20 次命中，播放位置未换。独立浏览器用例 3/3，连同相邻用例 21/21。

#### 双向核实

- 主会话抽查第六轮关于放弃遗言的反向证据。在相同基线的隔离副本上，`event-panel.test.tsx` 17/17。将放弃遗言定位从 `anchorFor(event.seq)` 改回 `event.seq`，第 359 行无原话应禁用的断言失败。按字节还原后 17/17。
- 在同一独立副本应用本轮四个代码及用例文件。在 Chromium 执行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '翻到末尾后查' --project chromium`。前后均通过。单独撤回列表接焦，360×720 原话定位超时。单独改回关闭即还焦，矮横屏减少动效下首字命中断言失败。各自还原的 SHA-256 前缀与修改前一致，分别为 `B8F580690` 和 `900ADE189`。比对四个文件内容与正式提交候选一致，副本回到基线并回收。

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx`、`src/client/components/GameMenu.tsx` 协调查找与普通关窗的焦点。
- `tests/e2e/record-jumps.ts`、`tests/e2e/browsers.spec.ts` 按同局多入口验收文字、焦点和播放位置。
- `TEST-STRATEGY.md`、`RFCS.md` 与本节记录计划及结果，保留评审者写入的 `reviews/REVIEW-RFC-032.md` 第六轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1642 passed (1642)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 208ms
✓ built in 79ms
pnpm test:perf   3 passed (3.7s)
pnpm test:e2e   156 passed (9.6m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 153 项浏览器项目、文件、名称与相对顺序全部保留。新增跳转场景在三种引擎各一次，合计用例时间约 8.3 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 查原话时播报换句，第七轮返工（2026-12-22，Windows）

基线 `933555f`，前置 012、016、025、026 均已评审。沿用已批准的公开记录、动效与播放交接范围（AC-2、8、9）。本轮处理 C-409，保留 C-407 的两处焦点修复。C-408 音频回退提示仍随 035 验证。未改时限、队列、可见范围、服务端或游戏动作。

#### 复现与修复

- 基线隔离副本复用种子 13 的引擎和玩家投影，从记录末尾查找发言 35。用列表初次向上滚动触发浏览器夹具完成 6 号的朗读。Chromium 的 360×720、360×568、568×320 和 1366×768 都看不到高亮首字。以 360×720 为例，列表纵坐标 542 至 646，首字在 118 至 138。等滚完再换人、减少动态效果、主动按 End 三组对照均通过。
- 播完的记录插入历史时，原来会把滚动半途的字当成目标还原。现在只在平滑查找尚未完成时记住目标，在列表变化或浏览器提前结束滚动时核对位置。只修正目标仍在可视区之外的情况。按键、指针或滚轮交还读者控制，减少动态效果时直接保存落点。
- 横屏另有一处。568×320 下舞台切换使主区短暂收缩，WebKit 的主区内容高度从 333 到 160 再回 333，列表本身已到开头，首字却在屏幕外的 369 至 389。现在只在读者主动请求或列表仍有焦点时保持正文可见，不接管其他控件的焦点。
- 同一局在三种引擎验证两次换人。360×720 查 35 时 38 入列、39 上台，再追加 8 号并转为 568×320，查 35 时 39 入列、40 上台。核对队列、已读列表、正文首字和焦点。第三次定位中按 End，40 入列后留在末尾。动作用浏览器真实滚动触发，不等待固定时长。保留普通关窗、原先五种入口组合和零动作请求断言。

#### 反向验证

- 未加正式用例前的临时探针在 Chromium 先得 4 失败、3 对照通过。首次扩到另两引擎时文件名没有命中配置，不计为实跑。修正名称后，试验版暴露 WebKit 提前结束滚动和矮横屏主区重排，合并修复后全部 21 项通过（51.5 秒）。Chromium 360×720 首字回到 587 至 607，WebKit 568×320 首字回到 196 至 216，均能点中。
- 候选树 `3760079` 中 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '翻到末尾后查' --project chromium --project webkit` 前后各 2 项通过。仅撤去目标保持，Chromium 在「换人后原话仍可读」失败。仅撤去记录变化时的外层可见性检查，WebKit 在「横屏换人后原话仍可读」失败。原文件 SHA-256 前缀 `81C84E21`，两次分别改为 `19F30244`、`4DD3ACE1` 后还原一致。正式文件与副本逐一比对，已回收该副本。

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx` 保持定位和当前阅读区域，尊重用户后续操作。
- `tests/e2e/record-jumps.ts` 复用现有三引擎入口，增加连续换人、矮横屏和主动翻页。
- `TEST-STRATEGY.md`、`RFCS.md` 和本节同步验证计划及结果，保留独立评审者写入的 `reviews/REVIEW-RFC-032.md` 第七轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1642 passed (1642)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 206ms
✓ built in 74ms
pnpm test:perf   3 passed (3.8s)
pnpm test:e2e   156 passed (9.6m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 156 项浏览器项目、文件、名称与相对顺序全部保留。扩充已有定位场景，三种浏览器的用例本身合计约 10.1 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 短屏换人时保留读者所选位置，第八轮返工（2026-12-22，Windows）

基线 `e1641e5`，012、016、025、026 均已评审。沿用获批的短屏阅读、键盘和换句范围（AC-2、8、9）。本轮处理 C-410，保留 C-407 的焦点保护和 C-409 的原话定位。C-408 的浏览器语音回退提示随 035 核实。语音来源、播放顺序、计时、权限与玩家行动规则不变。

#### 复现与处理

- 隔离副本用种子 13、引擎和 1 号的公开视图。查到 35 后，上滚主区只看台词，键盘焦点仍留在发言列表。38 播完、39 上台时，Chromium 在 568×320 从 0 或 84 回到 167，在 720×360 从 0 回到 175。6 项中 5 项重现，留在原话处的对照通过。
- 发言入列只恢复列表内部的阅读位置。外层响应主动阅读，不能拿列表焦点代替阅读意图。交接时连续展示队首，在绘制前完成切换，以免短暂撤下舞台、丢失控件焦点或裁切滚动位置。保留平滑定位期间的目标和读者按键、指针、滚轮中止保护。
- WebKit 另有布局影响。568×320 主区停在 86 时，换人后会变成 63。对照限制头像、舞台、列或主区各自的滚动锚定，限制舞台与主区两种都能保持 86，选用范围较小的舞台。
- 正式三浏览器场景仍先后从末尾查原话两次，再让 8 号播报，追加 9 号。鼠标停在公开发言频道上实际滚回舞台，保留列表焦点。核对 41 上台、40 入列、队列清空、9 号姓名与首字可见并命中。最后在重新定位中主动按 End，41 进入历史后仍跟到末尾，零行动请求。没有增加固定等待。

#### 对照验证

- 试验版在三端对照 Home、End、菜单查找和主动上滚等 21 项通过。补齐舞台滚动锚定后，在 568×320、720×360、360×420 交叉验证长短句互换、留在原话处、主动滚回舞台、半屏与不同焦点入口，36 项通过（49.4 秒）。WebKit 半屏为 86 → 86。长短句高度不同时检查原话的实际命中。
- 副本树 `6ddd385`，`pnpm test:e2e tests/e2e/browsers.spec.ts --grep '翻到末尾后查' --project chromium --project webkit` 前后各 2 项通过。仅恢复尾行和长度对外层定位的触发，Chromium 在「换人后保留主动滚回舞台的位置」失败。SpeechFeed 的 SHA-256 前缀从 `2439F007` 改为 `A090263E` 再还原。
- 单独撤掉队首显示，或连同切换时机一起撤掉，WebKit 这条浏览器检查仍能通过，不能据此证明按键焦点连续。补充「下一条」有焦点时自然换人的组件断言，副本树 `d3e69a2` 运行 `pnpm exec vitest run --project client tests/client/voice-stage.test.tsx` 前后各 14 项通过。仅撤掉队首显示，焦点落到 body，命中 1 项失败。VoiceStage 的 SHA-256 前缀从 `C320DD10` 改为 `7AA6786A` 再还原。正式文件与副本逐项比对后已回收副本。

#### 首次全量的横屏输入时序

- 原样全量 155 项通过、1 项失败（9.7 分钟）。三引擎 C-410 均通过。Firefox 的「手机横屏主动展开记录后直接看到原话和思考提示」第 74 行，期望收起，`aria-expanded` 仍为 `true`。保留首次输出与失败上下文（SHA-256 前缀 `678372AB`）。同一项独立重复 6 次通过。临时记录 10 轮输入、位置与实际命中，未直接重现这次失败时序。
- 复用该用例，分开检查滚轮到达前后。568×320 改成 720×360 后，Firefox 在滚轮到达前就有一行完整正文，按钮中心纵坐标为 195.88。滚动到末尾后中心移至 179.17，按钮高度仅 25.83。此时点击旧中心仍是展开，按新中心一次即收起。Chromium 同样复现。WebKit 原位置还看不到整行。原始失败未记录坐标，无法回溯当次准确落点。
- 现在只在收起前额外确认滚轮已把主区带到底，再检查原话与按钮中心。保留一次真实点击或触控、按键、思考提示、原文可达和展开后立即可读的全部断言。未自动重试、改等待上限或在展开后补滚。三种浏览器各验证两次，6 项通过（19.7 秒）。下方为调整后重新取得的完整结果。

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx` 区分主动阅读和消息更新。`src/client/components/VoiceStage.tsx`、`src/client/styles/stage.css` 保持换人期间的舞台和滚动位置。
- `tests/e2e/record-jumps.ts`、`tests/client/voice-stage.test.tsx` 扩充主动翻读和换句焦点对照。`tests/e2e/reading-space.ts` 在换尺寸后的真实滚轮落点测量按钮。
- `TEST-STRATEGY.md`、`RFCS.md` 和本节同步计划与结果，保留独立评审者写入的 `reviews/REVIEW-RFC-032.md` 第八轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1642 passed (1642)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 195ms
✓ built in 79ms
pnpm test:perf   3 passed (3.8s)
pnpm test:e2e   156 passed (9.6m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 156 项浏览器项目、文件、名称与相对顺序全部保留。扩充已有定位场景，三种浏览器的用例本身合计约 11.8 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 播报有空档时保留读者选择，第九轮返工（2026-12-22，Windows）

基线 `bfc2cfa`。直接前置 012、016、025、026 均已评审。沿用获批的短屏阅读、键盘和换句范围（AC-2、8、9），处理 C-411。C-408 留在 035 核对。保留 C-407、409、410 的回归。不改玩法、语音来源、播报次序、时限或权限。

#### 定位与修复

- 在同版本副本中用种子 13、引擎和 1 号公开视图。Chromium 初测 10 项有 7 项失败。568×320 查到 35，38 播完后列表从纵坐标 185 移到 130，39 稍后才来时移到 352，主区下沿只有 268。用菜单、Home 或滚轮翻到开头都能复现。1366×768 查看同一条，6 号开口后列表从 358 像素缩短至 156 像素，跟随末行滚动 175 像素，旧话消失。新增正式用例在修复前分别命中「空档后继续读原话」与「桌面列表缩短仍可读选择的原话」。
- 记录在读旧话且舞台空闲时，短屏把新增的舞台排在记录上方，让读者能继续读原话或向上翻回台词。视觉和键盘顺序均为菜单、台词、记录。不用列表焦点猜读者的意图。在渲染时核对同一栏的舞台状态，并在主区滚动时检查列表是否还在视野中，保留主动滚回舞台的选择。新消息不写入外层位置，不抢焦点。桌面一屏装下全部记录且明确选了旧话时，记住该条，仍选末条时保留跟随。
- 初版 WebKit 在 568×320 将反向滚动下沿取整到 -1。正式检查保留整页偏移精确为 0，外层允许 1 像素取整，首字必须完整可读且能实际命中。在 720×360 和 360×420，初版子元素已经重新排列，主区却仍为 grid。临时分开样式条件后，WebKit 6/6 通过。首次全量的 1642 项中有 1 项失败。`tests/client/a11y.test.tsx` 的 AC-11 拦截了 `:has()`。最终改用主区自身的属性和普通 CSS 选择器，一并移除试验版的 DOM 变化监听。保留原断言，兼容性与播报两份组件测试 24/24 通过。
- 思考提示也会暂时缩短舞台。先查旧话再上滚听 6 号，若下一位正在思考，Chromium 上原来会看不到 7 号。把思考作为播报空档处理，三端在 568×320、720×360、360×420 上用留在列表、原先上滚和从新布局上滚等场景验证 18 项通过。
- 正式三端回归复用同一局。1366×768 从公开事件查 35，检查 6 号开口后仍能读。568×320 主动翻到开头，6、7 号播完后，720×360 等 8 号稍后开口，检查读者留在 35。保留列表焦点，用滚轮回到台词。9 号思考再发言，检查其首字能读、40 只入列一次且未提交行动。保留控制语音结束的原夹具与真实朗读专项，不加固定等待或自动重试。

#### 对照与证据

- 在更换选择器前，副本减少动态效果 30/30 通过（52.9 秒）。覆盖 568×320 菜单、Home、滚轮、主动离开、从空闲开始阅读，另有 720×360、360×420、360×568、360×720、1366×768。普通动效另测 6 号入列后才查原话，分别等 7、8 号发言。三端 21/21 通过（1 分钟），包括仅靠滚轮翻读、列表从未获得键盘焦点的情形。
- 试验版普通动效初次有四项不符合临时探针的假设。568×320 滚轮到最上方能读台词，但三端的快进需要往下滚动。WebKit 鼠标点击新增提醒后焦点在 body。分开测试按键与指针，核对按键后列表有焦点，点击后再收到新消息时焦点不变，快进可以通过实际滚轮到达且中心能命中。另测折叠展开、Home、End、点击和键盘直达末尾、未读一条与返回舞台。三个引擎 27 项通过（1.2 分钟）。正式快捷键和可读性断言保留。
- 对最终版本逐个比对以上 6 个源文件与测试文件的 SHA-256，再在副本上重跑四组，分别 30、21、18、27 项，共 96/96 通过（3.4 分钟）。三个引擎中仅用滚轮的场景，39、40 先后出现时仍可读 35，列表一直没有键盘焦点。
- 最终隔离树 `c52c456`，`pnpm test:e2e tests/e2e/browsers.spec.ts --grep '播报中间有空档' --project chromium` 前后各通过 1 项。中间每次只撤一处，各自命中 1 项预期失败，按原字节还原并核对 SHA-256。

| 临时撤回 | 首次失败断言 | 原始与还原摘要前缀 | 修改后摘要前缀 |
|---|---|---|---|
| 空闲时保留原话 | 空档后继续读原话 | 4ACCCD24 | 87757737 |
| 主动离开记录的判断 | 主动滚回舞台后继续听新句 | 4ACCCD24 | 22157543 |
| 一屏能容纳全部时区分旧话与末条 | 桌面列表缩短仍可读选择的原话 | FB228BDE | 967B02F5 |
| 思考视为播报空档 | 主动滚回舞台后继续听新句 | 4ACCCD24 | D83E16DC |

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx`、`src/client/use-history-origin.ts` 和 `src/client/styles/compact-history.css` 记录主动选择，并在短屏空档后从上方展开舞台。
- `tests/e2e/record-jumps.ts`、`tests/e2e/mobile-reading.ts` 和 `tests/e2e/browsers.spec.ts` 复用引擎、公开视图及思考事件，核对桌面与两种横屏的阅读和返回。
- `TEST-STRATEGY.md`、`RFCS.md` 和本节同步第九轮计划与结果，评审者写入的 `reviews/REVIEW-RFC-032.md` 第九轮原文保留。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1642 passed (1642)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 1.02s
✓ built in 163ms
pnpm test:perf   3 passed (8.1s)
pnpm test:e2e   159 passed (13.3m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 156 项浏览器项目、文件、名称与相对顺序全部保留。新增 3 项空档验证，三种浏览器的用例本身合计约 6.7 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 保留再次翻读的位置和展开入口，第十轮返工（2026-12-22，Windows）

工作分支 `codex/rfc-032-readable-discussion`，基线 `25e0cd9`。012、016、025、026 均已评审。沿用已批准的短屏阅读与播报范围（AC-2、8、9），覆盖 C-412、C-413。C-408 在 035 处理。保留原语音、权限、时限、玩法以及 C-407、409、410、411 的检查。

#### 从两条操作定位

- 种子 13，经引擎结算和 1 号视图。副本在 Chromium 先做 9 项，其中 7 项失败。568×320 从列表开头滚回台词。等 6 号说完，滚到第 36 条。7 号开始时，主区下沿为 268 像素，列表起点却在 352。没有再次翻读或按 End 的两项对照能看到新发言。列表的已读条数没有变化，旧的「返回台词」选择一直留在内存中。现在过滤布局变化和位置恢复造成的滚动后，滚轮或翻页真正改变阅读位置也会更新选择。消息到达时不抢焦点，不主动滚动外层。
- 收起记录后，568×320 的展开键在 322 至 348 像素，超出主区下沿 268。720×360 的键在 340 至 366 像素，主区只到 308。改用保留在页面上的讨论面板判断是否收起。窄屏有舞台时，让展开键与菜单并排。下方给台词，过长可滚动。身份展开时仍走原有布局。
- 正式回归复用 6、7 号排队的测试局。7 号结束后重新翻到第 36 条的一个可见字，8 号开口、键盘收起再开、点击收起并换到 9 号再开时都检查原字和实际命中。沿狼队讨论、公开发言、收起记录的真实键盘顺序逐个核焦，核对菜单、展开入口和文档位置。全程无行动请求。
- 最初的临时检查在三端 42 项中通过 40 项，Firefox 两次列表未滚动。将指针先移出原区域再进入正文，两种尺寸各做 3 次，事件落在预期的记录行或列表上，6/6 通过。初版正式用例少走了狼队讨论这一站，三端均在收起键焦点处失败。查实三端焦点顺序后逐一断言，未添加固定等待或自动重试。

#### 反向验证

在最终候选树 `66fcfff` 上执行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '滚回台词后重新翻读' --project chromium`，前后各通过 1 项。每次单独撤回一处，分别命中 1 项目标失败并按原字节恢复。摘要为 SHA-256 前缀。

| 撤回内容 | 首次失败断言 | 原始与还原 | 改动后 |
|---|---|---|---|
| 重新翻读时更新选择 | 再次翻读后仍可读原字 | F95A1A22 | 05F7A53D |
| 收起后空出入口 | 收起后展开键仍在主区 | 70B8FAF0 | 1FD256E8 |
| 频道在窄屏内换行 | 窄屏同步与新发言同时出现仍可读首行 | 83CA452C | A43E62F9 |

#### 相邻操作与触屏

- 第一版候选树 `76a712c`，三种浏览器在 568×320、720×360、360×420、360×568、360×720 和 1366×768 合计 66/66 项通过（2.2 分钟）。包括普通与减少动态效果、空档与仍在播报时重新翻页、PageUp、PageDown、Home、End、滚轮、点击、键盘收放、上滚后继续等发言及再度回到舞台。Chromium 上两个横屏的展开键分别回到 106 至 132、99 至 125 像素，文字与菜单可命中。相邻正式用例 27/27 通过（3.1 分钟）。在此版先做前两项反向验证，均捕获目标失败。
- 另用触屏模拟在收起、思考、开关菜单、换句、空档、再播、同步异常后点开记录。5 个尺寸中有 4 个三端均能完整读首行。360×420 三端失败。Chromium 记录栏 118 像素，频道和未读共占 60 像素，正文只剩 24 像素。第一行字形下沿在 345，列表下沿只有 340。新增正式断言在 Chromium 同样失败。只缩短未读按钮仍不能让两种频道同排。最终让频道共用一排时沿用窄屏的标签内换行，保留「仅狼可见」和同步状态，正文可以完整读到。正式定向三端 3/3 通过。上述触屏操作三端在 568×320、720×360、360×420、360×568、390×844 共 15/15 通过（38.7 秒）。随后对受样式调整影响的 360 宽分组再跑 18 项，全部通过（35.0 秒）。

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx`、`src/client/use-history-origin.ts`、`src/client/styles/compact-history.css`。更新阅读选择，固定收起后的记录入口。
- `tests/e2e/record-jumps.ts`、`tests/e2e/reading-position.ts` 和 `tests/e2e/browsers.spec.ts`。共用真实局面，校验同一字、焦点、入口和动作。
- `TEST-STRATEGY.md`、`RFCS.md` 和本文同步计划与验证，`reviews/REVIEW-RFC-032.md` 保留评审者的第十轮原文。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1642 passed (1642)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 568ms
✓ built in 109ms
pnpm test:perf   3 passed (5.4s)
pnpm test:e2e   162 passed (10.6m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 159 项浏览器项目、文件、名称与相对顺序全部保留。新增 3 项重新翻读验证，三种浏览器的用例本身合计约 6.0 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 查身份、听下一句或翻读旧话，第十一轮返工（2026-12-23，Windows）

工作分支 `codex/rfc-032-readable-discussion`，基线 `e181ee72`。012、016、025、026 均已评审。按批准的手机阅读、舞台和键盘范围修复 C-414、415、416（AC-2、8、9）。C-408 沿用 035 的语音交接验证。游戏时限、播报、权限、规则和服务端均不变。

#### 复现与修复

使用种子 13 和引擎结算后的 1 号视图。初版 Chromium 临时操作 9 项中有 5 项失败，另 6 项跳转中有 3 项失败。正式用例在原实现也分别卡在「身份打开时换人仍能看到展开键」和「有新发言 · 1 条」。原客户端同文件另外 5 项正常。

- **展开记录。** 360×420 用 Home 查 3 号原话，打开身份，按 Tab、Enter 收起。6 号说完再单独来 7 号时，展开键在 412 至 438 像素，主区只到 367。折叠时将展开和菜单同排，身份和台词分开滚动。相同操作下展开键在 139 至 164 像素，保留焦点，能按回车重开。核对卡片关闭键和菜单，整框与中心可命中。
- **听下一句。** 720×435 回到台词后列表仅露出边缘。7 号开口时原姓名在 51 至 74 像素，主区从 96 开始。现在姓名在 153 至 176 像素，首字也完整可读。按主区起点与正文行判断视野。只露出标签或半个字时，沿用已有的二分查找，从首条可见记录开始量字。WebKit 实测主区偏移已从 108 回到 0，滚动通知却晚于舞台收起。在移除舞台之前再读取一次实际位置，不延迟换人。
- **查原话。** 568×320 从末尾在公开事件里查旧话，滚动从 230 到 229 像素时结束当前句。原来虽有高亮，下一人开口时列表却在 352 像素，主区只到 268。现在跳往旧话时略过中途的位置更新。按键、滚轮和点击仍能中止跳转。组件固定模拟离底 1 像素验证未读，再按 End 检查跟随。浏览器复用原真实滚动事件，检查第 35 条首行、未读 1 条、焦点、再查身份、最后一句入列及未读 2 条。全程无行动请求、无整页滚动。

#### 反向验证

在隔离候选树 `40ff98a` 上，正式连续操作三端在撤回前后各 3 项通过，原话组件 6 项通过。单次仅改一个条件，每次校验 SHA-256 与撤回前完全一致，表中给出前缀。

| 条件 | 浏览器或组件与失败点 | 原始与恢复 | 撤回后 |
| --- | --- | --- | --- |
| 折叠布局排除身份 | Chromium，展开键不在主区 | `89C6FD0C` | `6BC84F70` |
| 只按列表边框决定阅读位置 | Chromium，下一句开头被裁 | `89C6FD0C` | `9E40F559` |
| 恢复跳转首帧的跟随判断 | 组件，未读 1 条消失 | `7A6C06DC` | `E14C10E7` |

正式测试用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '查看身份后收起'`，仅查一个引擎时另指定 `--project chromium` 或 `--project webkit`。组件用 `pnpm exec vitest run --project client tests/client/reading-state.test.tsx`。

#### 相邻操作与验证边界

- 最初的定位辅助在文件顶层引用页面，移回用例后再执行。正式组合第一次 Chromium、Firefox 通过，WebKit 在第二次换人丢失台词首字。加入收起前的位置读取后原组合三端各重复两次均通过。单独验证 720 宽、420 至 470 高，滚轮距起点 2、4、23 像素等 5 组。修正探针传参后 Chromium 仍有 3 组露出边框却没有整行。按实际文字裁切检查后 5 项均通过。
- 另查身份一直开着，先翻到旧话或留在卡片，再经过空档换人。三端 42 项中原来 WebKit 6 项丢失正文。将身份展开时的阅读位置也保留下来，另沿用独立滚动的身份信息。初版相邻检查 33 项有 31 项通过，WebKit 两项旧键盘用例在横竖切换按 End 时回到列表头。WebKit 切换排版时清空了内层滚动位置，尺寸不变时也没有尺寸通知。现只在切换布局确实丢失位置时还原内层偏移。两项原测试与新增一项在 WebKit 全部通过。临时用例里的首尾按键和切换尺寸不加延时。组件测试去掉了静态检查拦下的非空断言。
- 身份开着再翻读属于额外检查。单独撤回该状态的定位，正式连续用例末段在 WebKit 仍可通过。改从只有 6 号播报起步的原复现路径核实。360×420 和 568×320 在 Home 后点击「我的身份」，再在记录按 Home，结束播报。两项均在空档无正文（`89C6FD0C` 改为 `A9671888`），还原后两项均过。最终这组 7 个尺寸、两种操作、三端共 42 项全部通过。
- 临时触屏在 568×320、720×360、360×400、360×420、360×568、390×844，先开身份或先收记录，再到思考、菜单、排队换句、空档及重开、静音、开声和同步异常。展开键、菜单、身份收起键和滚动后的声音按钮可用，18/18 通过。空档打开身份或主动回到菜单另 18/18 通过。
- 最终临时三端共 66 项通过。身份开启折叠、Home 或减少动效菜单查找后滚回舞台、普通动画首帧同步或下一任务结束、等目标可读再结束，均用真实列表与主区几何。涉及 360×420、568×320、720×360、360×568、360×720，以及 720 宽下 420、435、450、451、468、470 等高度。验证 7 号出现后姓名、首字、原话、入列计数或按钮在各自意图下可用。按清单核对证据后回收副本。

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx` 与 `GalgameStage.tsx`，`src/client/feed-position.ts`、`use-history-origin.ts`、`styles/compact-history.css`。在舞台收起前记录视野，保持原话和未读，折叠时保留身份、菜单与展开入口。
- `tests/client/reading-state.test.tsx`、`tests/e2e/record-jumps.ts`、`reading-position.ts` 和 `browsers.spec.ts`。覆盖一像素差、跨空档查阅与操作。保留原用例及浏览器矩阵。
- `TEST-STRATEGY.md`、`RFCS.md` 和本文同步计划、范围与结果。`reviews/REVIEW-RFC-032.md` 保留独立评审第十一轮记录。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1643 passed (1643)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 193ms
✓ built in 80ms
pnpm test:perf   3 passed (3.8s)
pnpm test:e2e   165 passed (9.8m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 162 项浏览器项目、文件、名称与相对顺序全部保留。新增 3 项查看身份后收起验证，三种浏览器的用例本身合计约 6.3 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 从舞台查原话，收起记录后看身份，第十二轮返工（2026-12-23，Windows）

工作分支 `codex/rfc-032-readable-discussion`，基线 `28462cdd`。012、016、025、026 均已评审。按批准的手机阅读、菜单和播报范围修复 C-417、418（AC-2、9 及相邻的 AC-8）。C-408 保留给 035 的交接检查。游戏规则、语音、时限、投影和服务端不变。

#### 复现与修复

种子 13，经真实引擎和 1 号视图，在浏览器控制播报的先后。执行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '从舞台查原话时播完|收起记录后能读清身份' --project chromium`。只移入测试时两项均失败，一项在 7 号开始后看不见原话，另一项在检查身份卡角色时被裁。原有用例和语音专项继续保留。

- **查原话。** 在舞台正看 6 号，直接点菜单、公开事件、2 号放弃遗言，查到序号 35。主区和列表同时滚动。从末尾 230 滚到 229 时若 38 播完，主区才移了 1 像素，容易被记成想看舞台。39 到达时列表上缘约 352 像素，主区只到 268。568×320、720×435 按首次滚动或独立任务结束共 4 项失败，等到位置稳定的对照通过。现在复用主动展开时的主区定位，主区先显示记录，列表按动效偏好定位原话。收起、看身份、回车查同一句时检查焦点、实际整行、可点击的 1 条提醒、整页位置和零行动。
- **连续换人。** 另查触屏，短句后有空档的 21 项通过。下一句已排队时，21 项中 WebKit 720×435 减少动效的 1 项仍会丢失首行。换人的一帧主区偏移从 109 变 56，列表延伸到 429，主区只到 383。直接换句时核对发言序号和阅读位置。最终复测列表在 277 至 377 像素，首行和焦点正常。补入同一正式用例。
- **角色与台词。** 发言或投票时，先收记录或先开身份，568×320 身份卡总高约 45 或 40 像素，标题就占 36 像素。Chromium 两档短屏下的发言、投票、竞选、狼聊、狼票、遗言和开枪共 14 项都看不全角色。现在主区够宽时身份与舞台并排，窄而矮时卡内标题和正文分列。按实际主区尺寸留出朗读工具的空间。正式测试在 568×320 与 360×420 依次检查角色、目标、技能、队友，按 End 后仍可看清末行。实际敲键、点菜单、收起和展开，草稿及暂选保留。首夜从展开键向前依次经过四个声音按钮，回到台词后按 Home 看首字。

#### 完整测试暴露的连续换人差异

第一版先按整行可读性处理连续换人。候选树 `eb9a060959` 上两条新用例在改前与还原后分别 6 项通过，四项单点撤回均命中。类型、静态、格式、覆盖、构建和性能均通过。完整 `pnpm test:e2e` 运行 10.2 分钟，169 项通过，Firefox 和 WebKit 在原有 `record-jumps.ts` 的 `findEarlierWords` 第 292 行失败。排队直接换人也切到从底部开始的布局，原来应为正值的偏移分别变为 0 与 -1，无法按原测试验证主动滚回舞台。在另一隔离副本单跑 Firefox 复现。

改为只在相邻两句有序号、仍在读记录、正文已不可见时校正当前栏。第一次修正过了原偏移检查，WebKit 主动滚回舞台后仍被拉走 173 像素。滚动通知晚到时再看主区实际位置，位于顶端就保留玩家的选择。原断言不变，WebKit 新旧两条各跑三次全部通过，三端触屏连续换句 21 项全部通过。

#### 反向验证

隔离副本的候选树 `14e7a75a6a`，执行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '从舞台查原话时播完|翻到末尾后查|收起记录后能读清身份'`，改前 9 项通过（32.5 秒）。每次只撤掉表中一项，逐次核对 SHA-256 还原无误，最终 9 项通过（32.4 秒）。摘要列出前八位。

| 撤掉的条件 | 失败位置 | 原始与恢复 | 撤掉后 |
| --- | --- | --- | --- |
| 查原话先露出列表 | Chromium，下一位开口后首行不可读 | `29011DC3` | `0E297799` |
| 主区足够宽时的分栏 | Chromium，角色下沿 214，卡内只到 185 | `E0695B4E` | `38220CE1` |
| 连续播报换人时沿用阅读选择 | WebKit，排队直接换人后看不到原话 | `192AE089` | `EF86D146` |
| 窄屏卡内分列 | Chromium，角色下沿 247，卡内只到 228 | `E0695B4E` | `1DE2F543` |

#### 相邻操作与检查边界

- 初次定位修复后，在浏览器里用实际点击跟随首个向上滚动、独立任务或抵达后再结束语音，短屏 10 组 × 3 引擎通过。后来补上的 720×435 连续换人用例能单独拦住没有空档的退化。
- 先开身份和先收记录分别操作。窄屏主区保留一整行台词，左侧标题和关闭键不遮正文。横屏分栏按实际可用宽度判断。初版在 540×320 的 WebKit 仍套用窄屏样式，声音按钮约 31 像素高、只露约 29 像素。调整后 WebKit 540×320、568×320、360×420、720×435 四档复测通过。首夜 568×320 台词区可滚高度从 18 到 73 像素。
- 临时读卡在 Firefox 有 6 项未到断言。从输入框向前绕过浏览器界面找不到展开键，改用牌桌内相邻的 Shift+Tab，6 项均过。关闭键为圆角，矩形 10% 处包含按钮外的空白，使用整框裁切边缘、命中中心、实际点按和焦点返回确认。菜单原有的九点命中照旧。
- 在首版候选树 `eb9a060959` 上补验 42 项全部通过（1.1 分钟）。三端测试身份打开和收起、思考提示、换句与菜单，主动从原话滚回台词也能继续看到发言人和台词首字。宽度 360、540、568、640、720，包含 720 宽下 420 至 470 的多个高度。按清单核对后回收副本。

#### FILES CHANGED

- `src/client/components/SpeechFeed.tsx`、`src/client/feed-position.ts`、`src/client/use-history-origin.ts` 和 `src/client/styles/compact-history.css`。查阅定位、连续换人和主区过矮时的身份布局。
- `tests/e2e/record-jumps.ts`、`reading-position.ts`、`identity-window.ts` 和 `browsers.spec.ts`。沿用首夜与白天投影，补两条跨浏览器路径。
- `TEST-STRATEGY.md`、`RFCS.md` 和本文同步验证与进度。保留独立评审者在 `reviews/REVIEW-RFC-032.md` 的第十二轮报告。

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1643 passed (1643)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 192ms
✓ built in 75ms
pnpm test:perf   3 passed (3.7s)
pnpm test:e2e   171 passed (9.9m)
node scripts/verify-skills.mjs   OK，21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有 165 项浏览器项目、文件、名称与相对顺序全部保留。新增查原话与收起记录后看身份共 6 项，三种浏览器的用例本身合计约 14.4 秒。覆盖浏览器模拟尺寸与偏好，未实测实体手机、Safari、系统读屏或真人听感。未调用付费模型和生产云语音。

### CR-030 · 同步时仍可读台词和使用播报按钮，第十三轮返工（2026-12-23，Windows）

基线 `33d76c1a`，工作分支 `codex/rfc-032-readable-discussion`。012、016、025、026 均已评审。按已批准的手机身份、展开记录、同步状态与舞台按键范围处理 C-419（AC-2、5、8）。C-408 仍由 035 处理。本轮不改变权限、操作条件、语音队列、系统朗读、计时或服务端。

#### 复现与实现

- 先在同版本副本给首夜的原路径加入同步异常。540×320 与 568×320 在三引擎共 6 次均无法完整聚焦声音按钮。第二夜用真实 `step`、1 号投影、白天发言增量和 `StreamBus.replay(gameId, 0)` 证实已超出补偿窗口。全员弃票后进入狼聊，7 号发言。浏览器原生 EventSource 接收测试路由的标准快照重取帧，投影轮询仍成功。两种尺寸的首字或按钮检查均失败（6/6）。语音用替身控制。
- 在 `tests/e2e/voice-resync.ts` 分别验证第二夜按钮聚焦后才收到提示、白天第 38 条长句收起后出现思考与同步提示。副本仅加测试时，两个路径各失败 3/3。工作分支先加测试，执行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '狼聊同步时收起记录|收起记录查看身份时出现' --project chromium`，2 项均失败。前者静音键移到可见区域外，后者 Home 后首字不可读。
- 折叠记录且身份打开时，让提示有足够行宽。宽度不足就换行，保留原文、展开键和菜单。540×320 首夜样本，舞台边框内高原来三端均为 8px，修正后约为 53、53、46px。长内容在内部滚动。进入按钮或播报区尺寸改变时，仅把已获键盘焦点的控制滚到舞台内。Home 和 End 同时处理字幕滚动和舞台裁切，保留手选位置、正常换句与播放按键。
- 只调整提示分行的临时验证，Chromium 16/16，Firefox 和 WebKit 共 21/32。部分按钮只露出中心，WebKit 把短句 Home 交给了外层。先聚焦静音再改变提示高度，另有 3/6 被裁。补入局部焦点和尺寸变化处理后，首夜原路径 6/6，19 组宽高逐键及整字检查 57/57，保持焦点切换思考、同步、结束和再次同步 18/18。另以提示先到、两种开合顺序与六档尺寸切换查验长句、本人发言草稿和放逐暂选，18/18。这些临时检查不计入整套条数。

#### 定向验证与反向验证

- `pnpm exec vitest run --project client tests/client/voice-stage.test.tsx tests/client/a11y.test.tsx tests/client/reading-state.test.tsx tests/client/voice.test.ts tests/client/ux-fixes.test.tsx --maxWorkers=1`，5 个文件，44/44。类型、静态和格式检查通过。
- `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '狼聊同步时收起记录|收起记录查看身份时出现|首夜听狼聊|展开身份后键盘翻读|用键盘读完正在播报|收起记录后能读清身份|听长发言能查身份|下一位思考或同步异常|查看身份后收起|台词和四个按钮按住 Esc'`，三种浏览器各 11 项，33/33（1.4 分钟）。短句和长句分别核对首末文字、四个控制、菜单与展开、提示正文、焦点、零行动请求。
- 隔离副本起点 752 个受控文件相同。候选树 `1ce225c6adff`，逐项变更并恢复原字节。两组均用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '狼聊同步时收起记录|收起记录查看身份时出现'` 验证，第一组前后各 6/6，第二组前后各 6/6。下表记录单处改动时的实际结果与 SHA-256 前八位。已核对恢复并回收副本。

| 临时撤去 | 触发与实跑结果 | 原始 → 临时 |
|---|---|---|
| 提示换行 | Chromium 狼聊同步，展开键被遮住，1 项失败 | `478FCBD3` → `9A8FE025` |
| Home 与 End 的舞台定位 | 单跑 Chromium 长句未命中。改查 WebKit 狼聊，568px 下按 Home 无法完整读字，1 项失败 | `F98FEB23` → `3D716520` |
| 观察舞台尺寸 | Chromium 狼聊同步，已有焦点的静音键下沿约 249，区域下沿 224，1 项失败 | `F98FEB23` → `F51784D1` |
| 聚焦时校正 | Firefox 狼聊未命中。完整双用例里 Firefox 长句的声音按钮下沿 271，区域只到 267，1 项失败 | `F98FEB23` → `08C92D56` |

#### FILES CHANGED

- `src/client/components/GalgameStage.tsx`、`src/client/styles/compact-history.css`。只在本地播报区域处理按键定位、控制可见与提示换行。
- `tests/e2e/voice-resync.ts`、`tests/e2e/browsers.spec.ts`、`tests/e2e/reading-keys.ts`。两条新组合路径复用原有的逐字可见性与翻读断言。
- `TEST-STRATEGY.md`、`RFCS.md` 和本文。保留 `reviews/REVIEW-RFC-032.md` 中独立评审者的第十三轮记录。

#### VERIFICATION

```text
pnpm typecheck    exit 0
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
pnpm lint    eslint .    exit 0
pnpm format:check    All matched files use Prettier code style!
pnpm test
 Test Files  170 passed (170)
      Tests  1643 passed (1643)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 418ms
✓ built in 84ms
pnpm test:perf    3 passed (3.8s)
pnpm test:e2e    177 passed (10.2m)    Chrome / Firefox / WebKit 81 / 48 / 48
node scripts/verify-skills.mjs    OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过
node scripts/trace-check.mjs .    0 failure(s), 15 warning(s)
```

暂停前的浏览器运行完成 81 项后由用户要求中止，未计为通过。重启后从头运行。原三项目入口只增加两条场景，保留原 171 项，新增 6 项验证狼聊同步与白天长句。浏览器模拟尺寸和触控，未实测实体手机、系统读屏或真人听感。未调用付费模型与生产配音。

### CR-030 · 同步提示与连续换人时保留完整文字（第十四轮返工，2026-12-23，Windows）

基线 `a251163`，分支 `codex/rfc-032-readable-discussion`。012、016、025、026 均为 Reviewed。按已批准的手机短屏、记录、键盘和交接范围，合验 C-420 与 C-421。没有改变玩法、用户选择、计时、服务器投影、声音队列或权限。C-408 的回退提示继续由 035 验证。

#### 复现与修正

- **C-420**。360×466 到 360×467 时，主区可用高度超过了 165 像素的紧凑布局临界值。折叠记录、展开身份且同步提示换行，静音键约高 31 像素，舞台只余 20 像素。原循环加 360×467 与 360×480，三端都在原按键边界断言失败。仅在此类折叠且打开身份的布局，第三行至少留 2.5rem，身份正文可在卡内滚动。两档最紧处舞台内高恢复到 38 像素。
- **C-421**。脚本优化首次实跑 176/177（8.1 分钟）。WebKit 原有第 170 项在短句直接转长句后读不到第 35 条首行。额外跑 24 次自然切换，3 次换人时主区滚动位置从 109 变成 56。收齐第 38 条、播放第 39 条的更新分两次提交。当次序号变化时首行下沿为 382.54，仍在可见下缘 383 内。上一句进入历史后出现未读提醒，下沿变成 386.04。此前只在首次布局检查，之后误判为已经离开记录。已在交接分支复现相同路径。
- 保留原始的立即切句操作。在同一项里增加贴边阅读与第 38 条终稿同时到达的检查。换句前验证高亮与首行可读，换句后仍用原来两次绘制和即时整行判定，再查列表焦点、未读、队首去重和零操作。三个引擎各跑两次，改前 6/6 在换人后整行判定失败。现在只在连续换人、仍在阅读时用微任务等本次同步提交完成，再检查同一发言、同一阅读选择和完整可见行。已经主动退回舞台、查看身份或仍能读到文字时不调位置。
- 复核 `pnpm test:e2e --grep '从舞台查原话时播完' --repeat-each=2`，6/6 通过。相邻的查原话、查看身份、再翻读、空档、末尾查话及队列定位三端 18/18。WebKit 另外核对 8 号思考结束与语音相继或同时到达的三种顺序，9/9。五个客户端文件 `voice-stage`、`a11y`、`reading-state`、`voice`、`ux-fixes`，44/44 通过。
- 同步布局候选单独实跑三端六条相邻操作，18/18。另用第二夜投影与可控的思考、异常、恢复、再异常组合，12 组尺寸 × 3 引擎，36/36，零行动。合并阅读与短屏修正后，`pnpm test:e2e --grep '狼聊同步时收起记录|收起记录查看身份时出现|从舞台查原话时播完|查看身份后收起、回到台词'` 为 12/12。各组检查有重叠，不计入全量总数。

#### FILES CHANGED

- 产品与回归涉及 `src/client/styles/compact-history.css`、`src/client/use-history-origin.ts`、`tests/e2e/voice-resync.ts`、`tests/e2e/reading-position.ts` 和新增 `tests/e2e/queued-reading.ts`。流程记录为本文件、`RFCS.md` 与评审者写入的 `reviews/REVIEW-RFC-032.md`。
- 同版验证的浏览器脚本提速单独提交。范围和反向验证见 [脚本优化计划与证据](../docs/process/TOOLING-TESTS.md#跨浏览器主路径的单字脚本台词)，含 `docs/process/TOOLING-TESTS.md`、`playwright.config.ts`、`scripts/e2e-server.ts`、`tests/e2e/browsers.spec.ts`、`tests/e2e/dialog-gestures.ts`、`tests/e2e/game-keyboard.ts`、`tests/e2e/game.spec.ts`、`tests/e2e/helpers.ts`、`tests/e2e/reading-keys.ts`、`tests/e2e/reading-position.ts`、`tests/e2e/replay-gestures.ts`、`tests/e2e/speech-fixture.ts`、`tests/e2e/voice-tts.spec.ts`、`tests/e2e/voice.spec.ts`。

#### 合并后的实跑

按 `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`、`pnpm build`、`pnpm test:perf`、`pnpm test:e2e` 的顺序运行，全部退出 0。保留原有 177 项的引擎、文件、标题和顺序，增加两档尺寸和一组流式终稿与换人的组合。额外以 WebKit 检查下一位思考结束与当前语音完成的相邻顺序，9/9。校验生产构建未出现测试台词开关、控制路由或模拟朗读计数。实体设备、独立 Edge 与 Safari、系统读屏、真人听感及真实云端未实测。

```text
Test Files  170 passed (170)
     Tests  1643 passed (1643)
Test Files  9 passed (9)
     Tests  70 passed (70)
coverage-summary.json   lines 96.9%   branches 89.35%
pnpm build      ✓ built in 205ms   ✓ built in 82ms
pnpm test:perf  3 passed (3.7s)
pnpm test:e2e   177 passed (7.4m)   Chrome / Firefox / WebKit 81 / 48 / 48
node scripts/verify-skills.mjs    OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过
node scripts/trace-check.mjs .    0 failure(s), 15 warning(s)
```

### CR-030 · 同步后在短屏连续翻页和回到首尾（第十五轮返工，2026-12-23，Windows）

本轮只处理已批准的舞台按键、完整阅读与滚动定位（AC-2、8，C-422）。前置 012、016、025、026 均为 `Reviewed`。基于 `codex/rfc-035-turn-handoff` 的 `14f99de`，其中保留 `1cb8cbd` 的全部阅读改动。在同一份交付代码上验证，观察狼聊、补听、正常长句滚动和失效操作。没有改动服务端、时钟、合成和投票。

- `src/client/components/GalgameStage.tsx` 的普通台词与流式台词共用一套键盘阅读。短句放得下，包住它的舞台仍能滚动。若交给浏览器翻页，原生滚动可能在随后 Home / End 定位完继续进行。现在按键只同步滚动对应的可滚区域。字幕可滚时照旧分行翻读，否则滚动舞台。首尾定位同时处理字幕与外层裁切。保留修饰键、输入法、Tab 和原本无滚动条时的默认行为。
- `tests/e2e/voice-resync.ts` 在第二夜、身份展开、记录收起与同步提示同屏时，复用原有三端检查。360×480 和 500×320 连续按翻页键或方向键与首尾键，核对真实按键、焦点、可见首尾字和绘制后的滚动位置，仍检查零行动与全部播报按钮。按绘制帧检查，不新增固定睡眠。其余尺寸和长句保留。
- `reviews/REVIEW-RFC-032.md` 原样带入上一轮独立评审，`RFCS.md` 合并 035 同期资料后按顺序登记第十五轮意见和本轮进度。此文件记录实现和证据。未调整验收要求。

#### 实跑与失败记录

- `pnpm test:e2e --grep '狼聊同步时收起记录'`，先只测绘制帧，Firefox 翻页后仍从 36.47 滚到 28.50。加入按键状态检查的第一版只在 WebKit 命中。改为冒泡至窗口时观察真实按键并增加横屏，旧实现三端 0/3。Chrome 方向键后仍从 37 滚到 42，Firefox 翻页后从 35.98 滚到 27.25，WebKit 的 PageDown 仍交给了浏览器。
- 改后以同一命令加 `收起记录查看身份时出现|滚回台词后重新翻读|正常播放时，台词|浏览器拦截自动播放时，台词` 覆盖相邻场景，15/15。第一次完整 `pnpm test` 1750 项通过、1 项失败，STYLE-6 测得舞台 401 行。合并重复的首尾分支后为 394 行，单独复核 `a11y.test.tsx` 10/10，`pnpm test:e2e --grep '狼聊同步时收起记录|收起记录查看身份时出现'` 6/6。
- 在独立副本重放第十五轮 C-422 的原始手势和时间间隔，另查反向翻页。副本以 `14f99de` 叠加上述两个源码与测试文件，摘要分别以 `8d8403b5d4ec`、`6086c5366aa0` 开头。使用模拟朗读，端口 49483，临时用例 `pnpm test:e2e tests/e2e/c422.browsers.spec.ts --workers=1` 退出 0，24 passed (3.3m)。三端各 8 项。六种原尺寸、四种间隔（60、80、100、40ms）在 PageUp 后按 Home，1.2 秒后共 72/72 组十个字完整命中。加上 499×320、500×321 验证 ArrowDown 与 PageDown 后 60ms 按 End、PageDown 后立即按 End，48/48 组在操作后及 550 或 580ms 后均完整。所有组合中焦点留在台词，主区位置不动，无提交。此为一次性延时复现，正式用例只等页面绘制和实际条件。

交付检查全部退出 0。逐条核对 194 项的项目、文件、标题和顺序。原有用例全部保留。前后 599 份非文档输入摘要一致。Windows Chromium、Firefox、WebKit，未验证实体设备、独立 Safari、真人听感或付费服务。

```text
pnpm typecheck       tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
pnpm lint            eslint .
pnpm format:check    All matched files use Prettier code style!
pnpm test
 Test Files  174 passed (174)
      Tests  1751 passed (1751)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 96.9%   branches 89.35%
pnpm build      ✓ built in 194ms   ✓ built in 78ms
pnpm test:perf  3 passed (3.6s)
pnpm test:e2e   194 passed (8.3m)   Chrome / Firefox / WebKit 88 / 53 / 53
```
