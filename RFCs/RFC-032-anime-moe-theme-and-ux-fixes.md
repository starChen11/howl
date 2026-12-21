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
