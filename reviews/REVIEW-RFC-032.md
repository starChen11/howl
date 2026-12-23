# REVIEW-RFC-032 · 二次元萌系双态视觉体系与核心交互体验修复（CR-029 C1）

> 评审对象：`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md` · 分支 `rfc/032-anime-moe-theme-and-ux-fixes` · HEAD `e941578805ed930175dd0e74d079a5e3497aec3d`
> 评审日期：2026-12-20 · 独立全新上下文 subagent 执行（未参与实现，未修改 `src/` / `tests/`，无 `git commit`）

---

## Round 1 -- 2026-12-20

### 0. Product Type 与检查范围

依据 `PRD.md` **Product Type**（`game` + `web app`），本轮只检查适用于纯前端视觉/交互修复与文件拆分的维度：

- **适用**：核心界面与状态展示、响应式布局（360×720 / 1100×800 / 1280×800）、无障碍（键盘焦点、双态 WCAG AA 对比度、语义标签）、浏览器兼容（Chromium / Firefox，禁用 `:has()`）、首屏预算（`pnpm test:perf`）、`STYLE-1`~`STYLE-7` 与零新增依赖（`DOC-2`）。
- **显式跳过（原因）**：
  - 平台认证 / 手柄输入 / 存档版本化 / 账号登录 / 按资源授权 / SEO / 离线可用：与 PRD 声明一致，v1 不涉及；
  - `pnpm selfplay`：本 RFC 零改 `src/engine/`、`src/server/`、`src/shared/`（`git diff 9a9373d..e941578 --name-only -- src/engine src/server src/shared` 为空），仅跑 `meta/selfplay-entry.test.ts`（通过）。
  - WebKit e2e（`E2E_ALL=1`）：本机默认 `pnpm test:e2e` 覆盖 Chromium + Firefox；未单独跑 WebKit，记为 `unverified`。

---

### 1. STEP 0 · 实跑输出

环境说明：本机 subshell 默认 `PATH` 命中 `Node v20.20.2` 且无 `pnpm`，前置 `C:\Users\10713\AppData\Local\Programs\nodejs` 后为 **`Node v22.24.0` / `pnpm 10.33.0`**（符合 `RULES.md` §2 `engines.node >= 22.13.0`）。

| 命令 | 退出码 | 实测结果 |
|---|---|---|
| `pnpm typecheck` | `0` | `tsc` 三份配置（root / server / client）全部通过 |
| `pnpm lint` | `0` | `eslint .` 通过 |
| `pnpm format:check` | `0` | `All matched files use Prettier code style!` |
| `pnpm build` | `0` | `dist/client/assets/index-iyPxSiTo.css 27.73 kB (gzip 5.73 kB)`、`ReplayPage-t5dJ9VNX.js 20.95 kB`、`App-Dti5SOFy.js 170.07 kB`、`index-DBdWr7LS.js 231.97 kB`；服务端 `dist/server/index.js 358.13 kB` |
| `node scripts/trace-check.mjs .` | `0` | `71 requirements, 68 features, 90 rules, 34 RFCs` · `0 failure(s), 16 warning(s)`（含 `RFC-032 is implemented but not reviewed`） |
| `pnpm test` (`unit + client`) | `1` | `139 passed / 1 failed (140 files)` · `1386 passed / 1 failed (1387 tests)`；其中 `client` **27/27 文件、256/256 用例全绿**；唯一失败：`tests/helpers/source-scan.test.ts:60`（Windows NTFS `readdirSync` 返回 `['a.ts', 'B.tsx']`，期望 `['B.tsx', 'a.ts']`——既有未改文件） |
| `pnpm exec vitest run --project meta` | `1` | `5 passed / 3 failed (8 files)` · `33 passed / 10 failed (43 tests)`：`commands.test.ts` (1) 与 `coverage.test.ts` (2) 均因上述 `source-scan.test.ts:60` 失败（因此 **引擎覆盖率门禁在本机 Windows 上标记为 `unverified`**，但 `src/engine/` 零改动）；`voice-pack-import.test.ts` (7/7) 因本机未安装 `py` 与 `ffmpeg`；`lint` / `tsconfig` / `dev-proxy` / `build` / `selfplay-entry` 全部通过 |
| `pnpm test:perf` | `0` | `3 passed (3.6s)`；`AC-5` 冷启动 5 次合计 `863ms`（即单次中位数 ≪ `2000ms`）；`AC-6/AC-7` 客户端产物无复盘/流式/模型代码 |
| `pnpm test:e2e`（Chromium + Firefox） | `1` | `25 passed / 1 failed (5.9m)`：Chromium `browsers.spec.ts` (2/2)、`game.spec.ts` (19/19，含 RFC-032 AC-2/3/4/10 新增 3 条)、`postmortem.spec.ts` (1/1)、`voice.spec.ts` (1/1) 与 Firefox `browsers.spec.ts` (2/2) 全部通过；唯一失败：`tests/e2e/voice-tts.spec.ts:63`（`error-context.md` 显示已进入 `第 1 天 · 警长竞选`，50ms 静音 WAV 夹具在 `waitForTimeout(1_000)` 内已播完并卸载 `dialog "当前发言"`——来自提交 `38cb559`，非本 RFC 引入） |
| 变异探针恢复后复跑 `unit + client` | `1` | `139 passed / 1 failed (140 files)` · `1386 passed / 1 failed (1387 tests)`（与探针前完全一致，仅既有 `source-scan.test.ts:60`） |
| `pnpm selfplay` | N/A | 零改引擎与服务端 |

#### 额外独立验证（对比度 + 构建 CSS + 真浏览器几何实测）

1. **构建产物 CSS 扫描（`dist/client/assets/index-iyPxSiTo.css`，27,733 B）**：
   - `has@import = false`（Vite 构建期已全部内联为单文件，首屏零额外请求）
   - `has:has( = false`、`has--border = true`、`hasNight = true`、`has#fffdf8 = false`、`hasBtnSel = true`
   - 唯一 `display:none`：`.postmortem--embedded .postmortem__history{display:none}`（不含 `.input__hint`）
   - `dist/client/index.html` 无任何外链字体
2. **精确 WCAG 2.1 对比度核算（含未纳入 `a11y.test.tsx` 的渐变与半透明合成背景）**：
   - 实色 Token（`a11y.test.tsx` 已测）：白天/黑夜全部 ≥ `4.62:1`（`--muted` on `--surface-2` = `5.93:1`；`--accent` `#bc2f67` = `4.91:1`；`--accent-2` `#2b65b8` = `5.03:1`；`--gold` `#8c5a0c` = `5.13:1`；`--danger` `#c4324b` = `4.71:1`；`--ok` `#1f7a55` = `4.62:1`）
   - `--accent-grad` 渐变两端与 `--btn-primary-fg`：白天 `#fff` on `#cc3875` = **`4.78:1`**、`#b0255d` = **`6.42:1`**；黑夜 `#1a1730` on `#ffa1c5` = **`9.23:1`**、`#f076a6` = **`6.49:1`**（均 PASS）
   - **发现实缺陷（见阻塞项 B1）**：半透明合成背景 `--accent-soft` / `--accent-soft-hover` 与 `--accent` 文字组合**低于 4.5:1**：
     - 白天 `--accent` `#bc2f67` on `--accent-soft`（12%）over `--surface` `#ffffff` = `4.68:1`（PASS）
     - **白天 `--accent` `#bc2f67` on `--accent-soft`（12%）over `--surface-2` `#f7edf4` = `4.13:1`（FAIL）** —— 实际出现在 `PostmortemTurn.tsx:72` 的 `.button--selected`（位于 `postmortem.css:44-48` `.postmortem__turn { background-color: var(--surface-2) }` 内）
     - **白天 `--accent` `#bc2f67` on `--accent-soft-hover`（18%）over `--surface` `#ffffff` = `4.27:1`（FAIL）** / over `--surface-2` `#f7edf4` = **`3.78:1`（FAIL）** —— 实际出现在 `controls.css:60` `.button--selected:hover:not(:disabled)`
     - **黑夜 `--accent` `#ff8fb8` on `--accent-soft-hover`（24%）over `--surface` `#252042` = `4.46:1`（FAIL）** / over `--surface-2` `#312a54` = **`3.93:1`（FAIL）**
3. **Playwright 真浏览器几何实测（seed 13，独立脚本起 `scripts/e2e-server.ts` 测完即杀）**：
   - `360×720`（`警下投票` 态，4 条发言，底栏高 `324px`）：`overflowX: 0`、`.app__main` `h=206 / scrollH=378`（自动滚至 `scrollTop=162`）、`.feed` 框高 `180` / 裁剪后可视高 **`170px`**、`.feed__list` 高 **`87px`** / `scrollH=321`（可滚距离 **`234px`**）、`.app__menu-btn` `menuHit: true`
   - `1280×800` 与 `1100×800`：`overflowX: 0`、`.app__main` `top=75 / bottom=466 / h=392`、`.app__menu-btn` `top=264 / bottom=305 / h=41`、**`menuHit: true`**（完全在侧栏与视口内未被裁切）

---

### 2. 逐条验收标准核对（「哪个测试会红」）

| AC | 要求 | 对应测试 | 变异探针 / 实证 | 判定 |
|---|---|---|---|---|
| **AC-1** | 双态 Token（含 `--border`）、昼夜 `data-theme` 切换、双态 AA ≥ 4.5:1 | `tests/client/a11y.test.tsx`、`tests/client/ux-fixes.test.tsx` | `P1` / `P2` / `P2b` / `P2c` **均红**；但 `P20`（渐变起色改 `#ff99cc`）仍绿；且**实测 `--accent-soft` / `--accent-soft-hover` 合成对比度跌破 4.5:1**（`4.13` / `4.27` / `4.46` / `3.93`） | **NEEDS WORK（B1）** |
| **AC-2** | 360×720 覆盖**发言/投票态**，无横滚、`.feed` 有效可视高 > 0 **且可滚动看到发言**、菜单可点 | `tests/e2e/game.spec.ts:530-571` | 运行时经独立 Playwright 探测成立（`警下投票` 态可视高 170px、`.feed__list` 87px/可滚 234px）；但现有用例仅跑发言态、不测 `DAY_VOTE`、只断言 `feed.boundingBox().height > 100`（受 `minmax(180px, 1fr)` 托底，即便被 `.app__main` 裁成 0px 也会假绿）且未测滚动 | **NEEDS WORK（B2）** |
| **AC-3** | 1280×800 与 1100×800 左侧菜单按钮不被裁切（`bottom <= viewport.height`） | `tests/e2e/game.spec.ts:573-591` | Chromium 实跑通过；独立探测 `bottom=305 <= 466 <= 800` 且 `menuHit=true`（建议补 `elementFromPoint` 或 `<= main.bottom` 防 `overflow: hidden` 裁切，见 N4） | PASS |
| **AC-4** | `#speech-hint` 与语音等待提示真实可见（非 `display: none`）且不代填 | `tests/client/a11y.test.tsx:133`、`tests/e2e/game.spec.ts:559-563` | `P3` **红**；e2e 断言 `display !== 'none'` 且 `value === ''` | PASS |
| **AC-5** | `stream.phase === 'thinking'` 渲染席位思考进度，结束后消失 | `tests/client/ux-fixes.test.tsx:97-114` | `P4` **红** | PASS |
| **AC-6** | 狼票倒计时跟随 `currentRemaining`、全局 `.button--selected`、`#wolf-chat` 标准样式、准备门槛刷新不重置 | `tests/client/ux-fixes.test.tsx:116-189` | `P5` / `P6` / `P7` / `P7b` / `P8` **均红**；注：§2.3 #4 正文写的「字数提示」未实现且未记入 `Implementation Notes`（见 N1） | PASS（含 N1） |
| **AC-7** | `SpeechInput` `listening === true` 时保持可点击并触发 `stop()` | `tests/client/ux-fixes.test.tsx:191-231` | `P9` **红** | PASS |
| **AC-8** | `ResultModal` / `VoiceStage` 的 `Escape` 分层无冲突 | `tests/client/ux-fixes.test.tsx:233-331` | `P11` **红**；`ResultModal` 为双层防御（`P10` 绿、`P10b` 绿、`P10c` 双删后 **红**）；缺失「两者同时打开」与 `audioBlocked` 下按 `Escape` 用例（见 N3） | PASS（含 N3） |
| **AC-9** | 菜单跳转自动关菜单；`PostmortemTurn` 提问正文前缀显示 `pendingQuestion.seat` | `tests/client/ux-fixes.test.tsx:333-387`、`tests/client/ux-fixes-home.test.tsx:19-44` | `P12` / `P13` **均红**；`Implementation Notes` #4 已记录字段名为 `pendingQuestion.seat`（而非 `asker`） | PASS |
| **AC-10** | 首页「屠边 / 屠城」切换（默认 `slaughter-side`，文案取自 `TERMS`），选「屠城」传 `mode: 'slaughter-all'`，禁用卡 `.mode-card--disabled` | `tests/client/ux-fixes-home.test.tsx:46-111`、`tests/e2e/game.spec.ts:509-526` | `P14` / `P15` **均红**；e2e 通过 | PASS |
| **AC-11** | CSS 无 `:has()` / 裸 `outline: none` / `.night__stage` / `#fffdf8`，删除 `PhaseClock.tsx` 与 `VoiceStage` `console.log` | `tests/client/a11y.test.tsx:61-81,123-143` | `P16` / `P17` **均红**；产物扫描确认干净；`P21`（`overlays.css` 硬编码 `#ffffff`）仍绿（见 N2） | PASS（含 N2） |
| **AC-12** | `no-hardcoded-terms` 全绿；拆分后的 CSS 与改造前端文件均 ≤ 400 行 | `tests/security/no-hardcoded-terms.test.ts`（3/3）、`tests/client/a11y.test.tsx:145-159` | `P18` **红**；实测全部 9 份 CSS（152–369 行）与全部改动 TS/TSX（60–388 行）均 ≤ 400 行 | PASS |
| **AC-13** | `pnpm test:perf` 中位数 ≤ 2s 且零 `/api/`；`src/engine/` 零改动 | `tests/perf/first-paint.spec.ts`、`git diff` | `test:perf` 3/3（5 次合计 863ms）；`src/engine/` / `src/server/` / `src/shared/` 零改动 | PASS |
| **AC-14** | 全量门禁通过 | 见 §1 实跑表 | `typecheck` / `lint` / `format:check` / `build` / `trace-check` / `client` / `test:perf` 全绿；3 处既有 Windows 环境/夹具差异与实施者备注一致；`coverage` 因 `source-scan.test.ts` 在本机为 `unverified` | PASS（注 `coverage` 与 WebKit `unverified`） |

---

### 3. 变异探针清单与结果

所有探针改前均做字节备份 + 注入断言（无 silent no-op），改后按 SHA-256 逐字节还原（`RESTORE_OK=true`），结束时 `git status --porcelain -- src tests` 为空。

| ID | 文件与变异内容 | 目标测试 | 结果 |
|---|---|---|---|
| P1 | `src/client/App.tsx`：夜晚主题判定固定为 `'day'` | `ux-fixes.test.tsx` | **RED** |
| P2 | `src/client/styles/global.css`：白天 `--muted` 改 `#b0a8b8` | `a11y.test.tsx` | **RED** |
| P2b | `src/client/styles/global.css`：黑夜 `--muted` 改 `#4e456e` | `a11y.test.tsx` | **RED** |
| P2c | `src/client/styles/global.css`：黑夜删除 `--border` | `a11y.test.tsx` | **RED** |
| P3 | `src/client/styles/controls.css`：给 `.input__hint` 加 `display: none` | `a11y.test.tsx` | **RED** |
| P4 | `src/client/App.tsx`：`thinkingSeat` 固定为 `null` | `ux-fixes.test.tsx` | **RED** |
| P5 | `src/client/components/NightAction.tsx`：`voteRemaining` 改回 `Math.max(0, 10 - elapsed)` | `ux-fixes.test.tsx` | **RED** |
| P6 | `src/client/components/NightAction.tsx`：移除 `' button--selected'` | `ux-fixes.test.tsx` | **RED** |
| P7 | `src/client/components/NightAction.tsx`：`readyElapsed` 改回 `elapsed` | `ux-fixes.test.tsx` | **RED** |
| P7b | `src/client/components/NightAction.tsx`：仅把 `chatSeconds - currentRemaining` 改为 `elapsed` | `ux-fixes.test.tsx` | **RED** |
| P8 | `src/client/components/NightAction.tsx`：`#wolf-chat` 的 `night__input` 改回 `input` | `ux-fixes.test.tsx` | **RED** |
| P9 | `src/client/components/SpeechInput.tsx`：`disabled` 改回 `!voiceSupported \|\| listening` | `ux-fixes.test.tsx` | **RED** |
| P10 | `src/client/components/ResultModal.tsx`：移除 `preventDefault` / `stopImmediatePropagation` | `ux-fixes.test.tsx` | GREEN（`App.tsx:164` `blockingOpen` 双重兜底） |
| P10b | `src/client/App.tsx`：`if (blockingOpen \|\| menuOpen)` 改为 `if (menuOpen)` | `ux-fixes.test.tsx` | GREEN（`ResultModal` 捕获阶段双重兜底） |
| P10c | 同时应用 P10 + P10b | `ux-fixes.test.tsx` | **RED**（证明测试能打红 `Escape` 冲突） |
| P11 | `src/client/components/VoiceStage.tsx`：移除 `Escape` 分支的 `preventDefault` / `stopPropagation` | `ux-fixes.test.tsx` | **RED** |
| P12 | `src/client/App.tsx`：`jumpTo` 移除 `setMenuOpen(false)` | `ux-fixes.test.tsx` | **RED** |
| P13 | `src/client/components/PostmortemTurn.tsx`：`pendingQuestion.seat` 改回 `pendingQuestion.target` | `ux-fixes-home.test.tsx` | **RED** |
| P14 | `src/client/pages/Home.tsx`：`mode: winMode` 改回 `mode: 'slaughter-side'` | `ux-fixes-home.test.tsx` | **RED** |
| P15 | `src/client/pages/Home.tsx`：移除 `' mode-card--disabled'` | `ux-fixes-home.test.tsx` | **RED** |
| P16 | `src/client/styles/home.css`：`.mode-card--disabled` 改回 `.mode-card:has(input:disabled)` | `a11y.test.tsx` | **RED** |
| P17 | `src/client/components/VoiceStage.tsx`：注入 `console.log('probe')` | `a11y.test.tsx` | **RED** |
| P18 | `src/client/App.tsx`：追加 50 空行（380 → 430 行） | `a11y.test.tsx` | **RED** |
| P19 | `src/client/components/TermHint.tsx`：移除再次点击关闭分支 | `ux-fixes-home.test.tsx` | **RED** |
| P20 | `src/client/styles/global.css`：`--accent-grad` 改为 `#ff99cc`（浅粉白字不可读） | `a11y.test.tsx` | **GREEN**（见 N2） |
| P21 | `src/client/styles/overlays.css`：`.result-modal` 背景硬编码 `#ffffff` | `a11y.test.tsx` | **GREEN**（见 N2） |

---

### 4. 分维度评审

#### 4.1 RFC ADHERENCE
- **Verdict**: **NEEDS WORK**
- **Findings**:
  - `RFC-032 §5 AC-2` 要求的「覆盖发言/投票态」与「可滚动看到发言内容」在 `tests/e2e/game.spec.ts:530-571` 未完全落地（详见 B2）。
  - `RFC-032 §2.3 #4` 要求 `#wolf-chat` 含「字数提示」，但 `src/client/components/NightAction.tsx:122-128` 只有 `.night__input` 与 `placeholder`，且 `## Implementation Notes` 未记录省略理由（`DOC-1`，见 N1）。
  - `RFC-032 §2.1` 表格仍保留初稿三枚旧色值（`#c4366e` / `#316ec4` / `#9a6510`），未与 `Implementation Notes` §1 及 `global.css` 对齐（见 N5）。
  - `Implementation Notes` §2（CSS 9 模块）、§3（移动端保留 `height: 100dvh` 兼顾 `elementFromPoint`）、§4（`pendingQuestion.seat` 与测试拆分）记录清晰、理由成立。
- **Suggestions**: 补齐 B2；在 N1 中二选一（补字数提示或登记省略）；同步 §2.1 表值。

#### 4.2 RULES COMPLIANCE
- **Verdict**: **NEEDS WORK**
- **Findings**:
  - `ARCH-1` / `ARCH-9` / `OPS-4` / `DOC-2` / `UI-2` / `STYLE-1~7` 均合规（零新增依赖、零改引擎/服务端、`no-hardcoded-terms` 3/3、全部改动文件 ≤ 400 行、无裸 `outline: none`、无 `:has()`、无外链字体）。
  - **`A11Y-3` / `F66 AC-1`（B1）**：`src/client/styles/global.css:34-35,63-64` 的半透明底 `--accent-soft` / `--accent-soft-hover` 与 `--accent` 前景合成后，在 `.postmortem__turn .button--selected`（白天 **4.13:1**）和 `.button--selected:hover`（白天 **4.27:1**、黑夜 **4.46:1** / `surface-2` 上 **3.93:1**）低于 WCAG AA 4.5:1。
  - **`DOC-1`（N1）**：`#wolf-chat` 省略了 §2.3 #4 的字数提示而未记入 `Implementation Notes`。
  - **`TEST-1`（B2）**：AC-2 e2e 断言未覆盖投票态与裁剪后可视高度/滚动。
- **Suggestions**: 见 B1、B2、N1。

#### 4.3 SECURITY
- **Verdict**: PASS
- **Findings**: 零改动 `src/engine/`、`src/server/`、`src/shared/`；零引入 API key、外部脚本或外链字体；`tests/perf/first-paint.spec.ts` 与 `tests/security/no-hardcoded-terms.test.ts` 全绿；`Home.tsx` 仍严格只在点击「开始一局」后才发 `/api/ai-modes`，`POST /api/games` 的 `mode` 仅取受限 `WinMode`（`'slaughter-side' | 'slaughter-all'`）。
- **Suggestions**: 无。

#### 4.4 PERFORMANCE
- **Verdict**: PASS
- **Findings**: `pnpm test:perf` 3/3 通过（5 次冷启动合计 `863ms`，中位数 ≪ `2000ms`）；Vite 将 9 个 CSS 模块合成为单份 `index-iyPxSiTo.css`（`5.73 kB` gzip），`ReplayPage` 与 `App` 保持独立分块；无外部字体与运行时重库。
- **Suggestions**: 无。

#### 4.5 MAINTAINABILITY
- **Verdict**: PASS
- **Findings**: `global.css`（1,544 行 → 9 份 152–369 行模块）与 `App.tsx`（1,143 行 → `App.tsx` 380 / `app-helpers.ts` 280 / `use-game-session.ts` 213 / `GameFooter.tsx` 309 / `TruthViewPanel.tsx` 64）职责清晰、可读性显著提升；死文件 `PhaseClock.tsx`、`.night__stage` 与 `VoiceStage.tsx` 调试 `console.log` 已清除。
- **Suggestions**: `src/client/App.tsx`（380/400 行）与 `tests/client/ux-fixes.test.tsx`（388/400 行）已接近 `STYLE-6` 上限，后续 RFC-033/034 改动前需注意控制体积；顺手留意既有 `SpeechFeed.tsx:144` 用了 `tab === 'wolf'` 而非 `effectiveTab === 'wolf'`。

---

### 5. 总结与结论

- **Overall Risk Level**: **Low–Medium**（功能主路径、安全边界与性能均完好；风险集中在选中态/悬停态合成对比度与 AC-2 e2e 回归锁缺口）
- **Summary**: RFC-032 已高质量落地樱奶/星穹双态萌系主题、超长前端文件拆分与绝大多数 P0/P1 交互缺陷修复；独立实跑的 `typecheck` / `lint` / `format:check` / `build` / `test:perf` / `client`（256/256）及真浏览器几何探测均表现良好，26 个变异探针中有 22 个打红（其余 4 个为 `P10`/`P10b` 双层防御验证与 `P20`/`P21` 扫描盲区）。但评审发现了 1 处真实 AA 对比度缺口（`--accent-soft` / `--accent-soft-hover` 叠加态）与 1 处 AC-2 e2e 回归锁缺口（仅测发言态且 `boundingBox().height` 无法防裁切），暂置 **`Changes requested`**。
- **Artifact conflicts**: 无跨权威文件冲突；`RFC-032 §2.1` 旧色值与 §2.3 #4 `字数提示` 属 RFC 内部漂移，不涉及 `PRD.md` / `FEATURES.md` / `RULES.md` 冲突。

#### Blocking Issues（必须修复后再复核）

1. **B1（AC-1 / `A11Y-3` / `F66 AC-1` · 半透明叠加态对比度跌破 4.5:1）**
   - 位置：`src/client/styles/global.css:34-35,63-64`、`src/client/styles/controls.css:53-62`、`src/client/styles/postmortem.css:44-48`、`src/client/components/PostmortemTurn.tsx:72`。
   - 证据：实算 `.button--selected` 与 `.button--selected:hover` 文本 `--accent` 在合成背景上的对比度为：
     - 白天 `--surface-2` `#f7edf4` 上叠加 `--accent-soft`（12%）：**`4.13:1`**（`< 4.5:1`，在 `PostmortemTurn` 中真实触发）；
     - 白天 `--surface` 上叠加 `--accent-soft-hover`（18%）：**`4.27:1`**；`--surface-2` 上：**`3.78:1`**；
     - 黑夜 `--surface` 上叠加 `--accent-soft-hover`（24%）：**`4.46:1`**；`--surface-2` 上：**`3.93:1`**。
   - 要求：调整选中态/悬停态文字色或底色（例如改用 `--text` 或足够深/浅的专用 `--selected-fg` / 不透明浅底 Token），确保白天/黑夜在 `--surface` 与 `--surface-2` 上均 ≥ `4.5:1`；并在 `tests/client/a11y.test.tsx` 增加对 `--accent-soft` / `--accent-soft-hover` 合成对比度的自动化断言（同时顺手核验 `--accent-grad` 两端，见 N2）。

2. **B2（AC-2 / `TEST-1` · 360×720 e2e 回归锁不完整）**
   - 位置：`tests/e2e/game.spec.ts:530-571`。
   - 证据：AC-2 明确要求「覆盖发言/投票态，断言无横向滚动、`.feed` 有效可视高度 > 0 且可滚动看到发言内容」。现行用例仅覆盖 `DAY_SPEECH`（未覆盖 `DAY_VOTE`），且仅断言 `feed.boundingBox().height > 100`——因 `layout.css:94` 写死 `grid-template-rows: auto minmax(180px, 1fr)`，即便 `.app__main` 被底栏挤到 `0px` 高，`.feed` 的布局 `boundingBox` 仍是 `180px`（假绿），且未断言 `.feed__list` 或 `.app__main` 可滚动看到发言条目。
   - 要求：在 `tests/e2e/game.spec.ts` 补齐：① 计算 `.feed` 与 `.app__main` 的交集可视高度 `> 0`；② 当发言超过容器高度时验证实际滚动偏移变化或目标条目可滚入视口；③ 在 `360×720` 下补测投票态（`DAY_VOTE`）的无横滚与讨论区可见。

#### Improvement Suggestions（非阻塞）

- **N1（`DOC-1` / §2.3 #4）**：`src/client/components/NightAction.tsx:122-128` 的 `#wolf-chat` 缺失 §2.3 #4 提及的「字数提示」且未在 `## Implementation Notes` 记录省略原因；建议补齐轻量字数提示或在备注中说明不限字数原因。
- **N2（`TEST` / P20, P21）**：`tests/client/a11y.test.tsx` 建议补 `--accent-grad` 起止色与 `--btn-primary-fg` 的对比度校验（现状实际值 4.78–9.23:1 全过），并把 `overlays.css` 的 `#fffdf8` 单色检查扩为「不含硬编码亮色背景 hex（如 `#fff` / `#ffffff`）」（现状 `overlays.css` 全用变量）。
- **N3（`TEST` / AC-8）**：`ux-fixes.test.tsx` 的 `AC-8` 仅测了单层 `ResultModal` 打开时按 `Escape`，建议补「`GameMenu` 已打开后再弹 `ResultModal` 按 `Escape` 仅关 `ResultModal`」用例，锁住 `ResultModal` 的捕获阶段优先权；另可在 `VoiceStage` `audioBlocked` 态按 `Escape` 时决定是否也 `stopPropagation()` 避免误弹菜单。
- **N4（`TEST` / AC-3）**：桌面端 `tests/e2e/game.spec.ts:581-590` 建议一并断言 `menuButton` `bottom <= main.bottom` 或 `elementFromPoint` 命中，防范 `.app__main` 的 `overflow: hidden` 造成视口内局部裁切。
- **N5（文档漂移）**：同步 `RFC-032 §2.1` 表格中的三枚白天色值为校准后的 `#bc2f67` / `#2b65b8` / `#8c5a0c`（与 `global.css` 及 `Implementation Notes` §1 一致）。
- **N6（小细节）**：`SpeechFeed.tsx:144` 建议 `tab === 'wolf'` 改 `effectiveTab === 'wolf'`（既有问题）；`game.spec.ts:520` 的 `.check({ force: true })` 可改为点击可见 `<label>` 文本更贴近真实用户操作；`App.tsx`（380 行）与 `ux-fixes.test.tsx`（388 行）接近 `STYLE-6` 上限。
- **N7（既有 Windows 环境基线，独立跟进，不捆绑本 RFC）**：① `tests/helpers/source-scan.test.ts:60` 建议加 `.sort()`，消除 NTFS 顺序导致的 `commands.test.ts` 与 `coverage.test.ts` 级联失败，恢复 Windows 本机覆盖率门禁可验证性；② `tests/meta/voice-pack-import.test.ts` 在缺少 `py`/`ffmpeg` 环境考虑清晰提示或文档说明；③ `tests/e2e/voice-tts.spec.ts:63` 因 `38cb559` 将静音 WAV 缩至 50ms 导致竞态超时，需加长静音样本或调整断言方式。


---

## Round 2 -- 2026-12-20

> 复核范围：提交 `9105511..b4b47aa`（Round 1 阻塞项 B1/B2 双向复核 + N1–N6 修复核查）；分支 `rfc/032-anime-moe-theme-and-ux-fixes`，HEAD `b4b47aa`。
> 执行方式：独立全新上下文 subagent（未参与实现，未修改 `src/` / `tests/`，无 `git commit`）。未重查 Round 1 已关闭的其余 AC。

### 1. STEP 0 · 实跑输出

环境说明：前置 `C:\Users\10713\AppData\Local\Programs\nodejs` 后为 **`Node v22.24.0` / `pnpm 10.33.0`**。

| 命令 | 退出码 | 实测结果 |
|---|---|---|
| `pnpm typecheck` | `0` | `tsc` 三份配置（root / server / client）全部通过 |
| `pnpm lint` | `0` | `eslint .` 通过 |
| `pnpm format:check` | `0` | `All matched files use Prettier code style!` |
| `pnpm build` | `0` | `dist/client/assets/index-BP4R6C3E.css 27.88 kB (gzip 5.76 kB)`、`ReplayPage-CJwljUuY.js 20.95 kB`、`App-4SYWO_1o.js 170.16 kB`、`index-B7CaTdLT.js 231.97 kB`；服务端 `dist/server/index.js 358.13 kB` |
| `node scripts/trace-check.mjs .` | `0` | `71 requirements, 68 features, 90 rules, 34 RFCs` · `0 failure(s), 15 warning(s)` |
| `pnpm test:perf` | `0` | `3 passed (3.7s)`；`AC-5` 冷启动 5 次合计 `927ms`（单次中位数 ≪ `2000ms`）；`AC-6/AC-7` 零泄漏 |
| `pnpm test`（首次 `unit + client`） | `1` | `138 passed / 2 failed (140 files)` · `1388 passed / 2 failed (1390 tests)`：① 既有 `tests/helpers/source-scan.test.ts:60`（NTFS 顺序）；② 并发时机抖动 `tests/client/ux-fixes.test.tsx:86`（`expected 'day' to be 'night'`，见非阻塞项 N-R2-1，单独复跑 `8/8` 通过） |
| `pnpm exec vitest run --project meta` | `1` | `5 passed / 3 failed (8 files)` · `33 passed / 10 failed (43 tests)`：`commands.test.ts` (1) 与 `coverage.test.ts` (2) 均因 `source-scan.test.ts:60` 级联失败（本机 Windows **引擎覆盖率门禁标记 `unverified`**，`src/engine/` 零改动）；`voice-pack-import.test.ts` (7/7) 缺 `py` / `ffmpeg` |
| `pnpm test:e2e`（Chromium + Firefox） | `1` | `25 passed / 1 failed (5.9m)`：Chromium `browsers.spec.ts` (2/2)、`game.spec.ts` (**19/19**，含 AC-2 `36.5s` / AC-3 `32.9s` / AC-10 `295ms`)、`postmortem.spec.ts` (1/1)、`voice.spec.ts` (1/1) 与 Firefox `browsers.spec.ts` (2/2) 全过；唯一失败为既有 `tests/e2e/voice-tts.spec.ts:63`（50ms 静音 WAV 竞态） |
| 探针恢复后复跑 `unit + client` | `1` | `139 passed / 1 failed (140 files)` · `1389 passed / 1 failed (1390 tests)`；其中 **`client` 27/27 文件、259/259 用例全绿**（`a11y.test.tsx` 13/13、`ux-fixes.test.tsx` 8/8、`ux-fixes-home.test.tsx` 5/5），仅余既有 `source-scan.test.ts:60` |
| `pnpm selfplay` | N/A | `git diff 9a9373d..b4b47aa --name-only -- src/engine src/server src/shared` 为空 |
| WebKit e2e | `unverified` | 默认 `pnpm test:e2e` 仅覆盖 Chromium + Firefox |

#### 独立 WCAG 2.1 合成对比度核算与构建产物扫描

- **独立计算**（`scratch/contrast.mjs`）：
  - **白天 `--selected-fg` `#9c1f52`**：`--accent-soft`（10%）over `--bg` = **`6.29:1`** / `--surface` = **`6.60:1`** / `--surface-2` = **`5.83:1`**；`--accent-soft-hover`（15%）over `--bg` = **`5.83:1`** / `--surface` = **`6.12:1`** / `--surface-2` = **`5.43:1`**（全员 ≥ 4.5:1）。
  - **黑夜 `--selected-fg` `#ffd0e2`**：`--accent-soft`（12%）over `--bg` = **`10.32:1`** / `--surface` = **`9.03:1`** / `--surface-2` = **`7.73:1`**；`--accent-soft-hover`（18%）over `--bg` = **`9.00:1`** / `--surface` = **`7.94:1`** / `--surface-2` = **`6.88:1`**（全员 ≥ 4.5:1）。
  - **`--accent-grad` × `--btn-primary-fg`**：白天 `4.78` / `6.42:1`；黑夜 `9.23` / `6.49:1`（全员 ≥ 4.5:1）。
  - **`--text` on `--accent-soft*`**：白天 `10.61–12.89:1`；黑夜 `8.55–12.82:1`。
  - **核查 `.seat--speaking .seat__button` 子元素**：父容器 `.seats` 底色为 `--surface`（`#ffffff`），`--accent-soft` 覆盖原 `--surface-2`，故 `.seat__you`（`--accent`）= **`4.82:1`**、`.seat__badge`（`--gold`）= **`5.03:1`**，当前均通过 AA。
- **构建产物 `dist/client/assets/index-BP4R6C3E.css`（27,882 B）**：`has@import=False`、`hasHas=False`、`hasSelectedFg=True`、`hasFFFDF8=False`。

---

### 2. Round 1 阻塞项双向复核与 N1–N6 核查

| 编号 | Round 1 问题 | 正向复现验证 | 反向变异验证 | 判定 |
|---|---|---|---|---|
| **B1** | 半透明 `--accent-soft` / `--accent-soft-hover` 叠加态对比度 < 4.5:1，`a11y.test.tsx` 未测合成背景 | 独立核算 `--selected-fg` 与 `--text` 全部 12 组合成组合为 **5.43–12.89:1**（`PostmortemTurn` 白天选态 `5.83:1`、悬停 `5.43:1`）；全部 8 处 `--accent-soft` 规则与 `.mode-card--selected .mode-card__detail` 已切 `--selected-fg` | `B1-1` / `B1-2` / `B1-3` / `B1-4` **均 RED**（复现 Round 1 失败值 `4.13` / `3.93` 必红）；`B1-5`（跨规则子选择器）为 GREEN（记非阻塞 N-R2-2） | **CLOSED** |
| **B2** | AC-2 e2e 仅测发言态、`boundingBox().height > 100` 假绿、缺滚动断言 | 同局覆盖 `DAY_SPEECH` 与 `DAY_VOTE` 两态（`game.spec.ts:530-622`），真实 Chromium 均通过 `overflowX <= 0`、`clippedHeight > 60`、`lineCount > 0`、`scrolledOffset > 0` | `B2-1`（底栏 `min-height: 620px` 压扁主区）**RED**（`Received: 0`）；`B2-4`（`.app__main max-height: 40px; overflow: hidden`）**RED**（`Received: 39.9375`）；**但 `B2-2` 与 `B2-3`（把 `.app__main` 与 `.feed__list` 同时改回 `overflow-y: hidden`）仍为 GREEN！** 原因：CSS `overflow-y: hidden` 仍允许 JS 程序化赋值 `scrollTop` | **未完全闭合（仅余 B2-scroll）** |
| **N1** | `#wolf-chat` 缺字数提示（`DOC-1`） | `NightAction.tsx:129-135` 使用受控 `chatDraft` + `SPEECH_MAX_CHARS` + `charCount` 实时显示 `{n}/300 字`，提交清空 | `N1-1` 删除字数提示 → **RED** | **CLOSED** |
| **N2** | `a11y.test.tsx` 未测 `--accent-grad` 与 `overlays.css` 硬编码 hex（P20/P21） | 已补 `--accent-grad` 起止色对比度与 `overlays.css` 零 hex 扫描 | `N2-1`（P20 `#ff99cc`）**RED**；`N2-2`（P21 `#ffffff`）**RED** | **CLOSED** |
| **N3** | 缺 `GameMenu` + `ResultModal` 双开按 `Escape` 用例 | `ux-fixes-home.test.tsx:161-202` 已覆盖双开按 `Escape` 仅关 `ResultModal` | `N3-1` 移除 `ResultModal` `stopImmediatePropagation()` → **RED** | **CLOSED** |
| **N4** | 桌面端 AC-3 缺 `bottom <= main.bottom` 与 `elementFromPoint` 命中 | `game.spec.ts:639-660` 已补齐三项断言，1280×800 与 1100×800 全过 | `N4-1` `.app__side padding-top: 760px` → **RED**（`Received: 1064.703125`） | **CLOSED** |
| **N5** | `RFC-032 §2.1` 色表保留旧色值 | 已同步 `--accent #bc2f67`、`--selected-fg #9c1f52 / #ffd0e2`、`--accent-2 #2b65b8`、`--gold #8c5a0c` | 文档核对一致 | **CLOSED** |
| **N6** | `SpeechFeed.tsx` 空态 `tab` 与 `game.spec.ts` AC-10 `force: true` | `SpeechFeed.tsx:145` 已改 `effectiveTab === 'wolf'`；`game.spec.ts:520` 已改点击 `.mode-pill` 且 e2e 通过 | `N6-1`（改回 `tab === 'wolf'`）→ GREEN（无空态专项单测，非阻塞） | **CLOSED**（注 `N6-1` 无回归锁） |

---

### 3. 变异探针清单与结果（15 个，SHA-256 还原校验 `RESTORE_OK=true`）

所有探针修改前均做字节备份 + 注入断言（无 silent no-op），结束后按 SHA-256 字节级还原；探针后 `git status --porcelain` 与 `git diff --stat` 为空（仅后续文档写入本评审报告与 `RFCS.md`）。

| ID | 文件与变异内容 | 定向测试 | 结果 |
|---|---|---|---|
| B1-1 | `controls.css` `.button--selected` `color: var(--selected-fg)` → `var(--accent)` | `a11y.test.tsx` | **RED** |
| B1-2 | `global.css` 白天 `--selected-fg: #bc2f67` 且 `--accent-soft` 改回 `12%` | `a11y.test.tsx` | **RED** |
| B1-3 | `global.css` 黑夜 `--selected-fg: #ff8fb8` 且 `--accent-soft-hover` 改回 `24%` | `a11y.test.tsx` | **RED** |
| B1-4 | `global.css` 白天 `--accent-soft-hover` 改至 `35%` | `a11y.test.tsx` | **RED** |
| B1-5 | `home.css` `.mode-card--selected .mode-card__detail` → `color: var(--accent)` | `a11y.test.tsx` | GREEN（跨规则子选择器盲区，见 N-R2-2） |
| N2-1 | `global.css` 白天 `--accent-grad` 起色改 `#ff99cc`（Round 1 P20） | `a11y.test.tsx` | **RED** |
| N2-2 | `overlays.css` `.result-modal` 背景改 `#ffffff`（Round 1 P21） | `a11y.test.tsx` | **RED** |
| N1-1 | `NightAction.tsx` 删除 `#wolf-chat` 字数提示 `<span>` | `ux-fixes-home.test.tsx` | **RED** |
| N3-1 | `ResultModal.tsx` 删除 `event.stopImmediatePropagation()` | `ux-fixes-home.test.tsx` | **RED** |
| N6-1 | `SpeechFeed.tsx` 空态 `effectiveTab === 'wolf'` 改回 `tab === 'wolf'` | `components` + `playtest-ui` | GREEN（无专项空态单测） |
| B2-1 | `layout.css` `.app__footer` 注入 `min-height: 620px` | `game.spec.ts -g "AC-2 / AC-4"` | **RED**（`clippedHeight` Received `0`） |
| B2-2 | `layout.css` 移动端 `.app__main` `overflow-y: auto` → `hidden` | `game.spec.ts -g "AC-2 / AC-4"` | **GREEN**（程序化 `scrollTop` 假绿） |
| B2-3 | `layout.css` `.app__main` 与 `game.css` `.feed__list` **双双** `overflow-y: hidden` | `game.spec.ts -g "AC-2 / AC-4"` | **GREEN**（用户完全无法滚动仍绿，见 **B2-scroll**） |
| B2-4 | `layout.css` 移动端 `.app__main` 注入 `max-height: 40px; overflow: hidden` | `game.spec.ts -g "AC-2 / AC-4"` | **RED**（`clippedHeight` Received `39.9375`） |
| N4-1 | `layout.css` 桌面端 `.app__side` 注入 `padding-top: 760px` | `game.spec.ts -g "AC-3 ·"` | **RED**（`Received: 1064.703125`） |

---

### 4. 分维度结论（窄复核）

- **RFC ADHERENCE**：**NEEDS WORK** — B1 与 N1–N6 全部符合规范；仅 `AC-2` 的「可滚动看到发言内容」断言在 `B2-3`（双容器 `overflow-y: hidden`）下未打红（见 B2-scroll）。
- **RULES COMPLIANCE**：**NEEDS WORK** — `A11Y-3` / `DOC-1` / `STYLE-6`（全部改动文件 150–386 行 ≤ 400）/ `ARCH-1` / `DOC-2` 均合规；仅 `TEST-1`（`B2-scroll`）尚余 1 处测试盲点。
- **SECURITY / PERFORMANCE / MAINTAINABILITY**：**PASS**（沿用 Round 1；`9105511..b4b47aa` 零改 `src/engine/`、`src/server/`、`src/shared/`，`test:perf` 3/3 冷启动 5 次合计 `927ms`）。

---

### 5. 总结与结论

- **Overall Risk Level**: **Low**（生产代码已无功能/无障碍缺陷；仅余 1 处 2 行可修的 e2e 滚动属性断言缺口，直接关系紧随其后的 `RFC-033` 布局重构防回归）
- **Summary**: Round 1 阻塞项 **B1** 及非阻塞项 **N1–N6** 均已双向验证闭合（独立对比度核算 `--selected-fg` 5.43–10.32:1，`B1-1/2/3/4`、`N1-1`、`N2-1/2`、`N3-1`、`N4-1` 全部打红）；**B2** 的裁剪可视高度（`B2-1`/`B2-4` 打红）与 `DAY_VOTE` 覆盖已闭合，但 `B2-2`/`B2-3` 实证把 `.app__main` 与 `.feed__list` 双双改回 `overflow-y: hidden`（完全丧失用户滚动能力——正是 RFC-032 §2.3 #1 修复的原 bug）时，`el.scrollTop = el.scrollHeight` 仍可程序化生效导致 AC-2 假绿。按 `REVIEW-PROMPT.md` §3「两条都成立才算关闭」，暂置 **`Changes requested`**。
- **Artifact conflicts**: 无跨权威文件冲突。

#### Blocking Issues（1 项，仅改测试文件 2–4 行）

1. **B2-scroll（AC-2 / `TEST-1` · `measureClippedFeed` 程序化 `scrollTop` 绕过 `overflow-y: hidden`）**
   - 位置：`tests/e2e/game.spec.ts:563-572`。
   - 证据：变异探针 `B2-3` 将 `src/client/styles/layout.css:97`（`.app__main`）与 `src/client/styles/game.css:190`（`.feed__list`）同时改为 `overflow-y: hidden` 后，真实用户无法通过触屏/滚轮滚动讨论区，但 AC-2 e2e 仍 exit 0（因为在 Chromium 中 `overflow-y: hidden` 仍允许 JS `el.scrollTop = el.scrollHeight` 写入非零偏移）。
   - 要求：在 `measureClippedFeed` 判定可滚动容器前，校验对应容器 `['auto', 'scroll'].includes(getComputedStyle(el).overflowY)`（且建议确认移动端 `.app__main` 自身 `getComputedStyle(main).overflowY` 不为 `'hidden'`，防范 `B2-2` 退化）。只需改测试，无需动 `src/`；复核标准：`B2-2` / `B2-3` 均打红。

#### Improvement Suggestions（非阻塞）

- **N-R2-1（flaky 测试时机）**：`tests/client/ux-fixes.test.tsx:86` 的 `expect(document.documentElement.dataset.theme).toBe('night')` 建议移入 `waitFor`，消除并发全量测试下与 `App.tsx:87-92` passive `useEffect` 的偶发竞态（本次首次全量失败，单独复跑 8/8 通过，探针恢复后复跑全量 `client` 27/27 通过）。
- **N-R2-2（扫描器跨规则边界）**：`B1-5` 显示 `tests/client/a11y.test.tsx:189-200` 只检测同一规则块内的 `--accent-soft*` + `color: var(--accent)`（当前 `.mode-card--selected` 与 `.seat--speaking` 均位于 `--surface` `#ffffff` 上，实测对比度 `4.82:1` 过 AA，无实害；供后续 `RFC-033` 调整底色时留意）。
- **N-R2-3（空态文案回归锁）**：`N6-1` 显示 `SpeechFeed.tsx:145` 空态 `effectiveTab === 'wolf'` 无专项单测锁。
- **N-R2-4（文档数字同步）**：`RFC-032 ## Implementation Notes` 验证记录与 `TEST-STRATEGY.md:915,931,932` 仍保留旧统计（`27.73 kB / gzip 5.73 kB` → 实测 `27.88 kB / gzip 5.76 kB`；`client 256` → 实测 `259`；`a11y 12/12` → `13/13`；`ux-fixes-home 3/3` → `5/5`；`test:perf 850ms` → 本次 `927ms`；`TEST-STRATEGY.md:915` 仍写 `v1.53`）。
- **N7（继承 Round 1，独立跟进）**：`tests/helpers/source-scan.test.ts:60`（NTFS 排序）、`tests/meta/voice-pack-import.test.ts`（缺 `py`/`ffmpeg`）、`tests/e2e/voice-tts.spec.ts:63`（50ms 静音 WAV 竞态）。


---

## Round 3 -- 2026-12-20

> 复核范围：提交 `16f1757..e1f2615`（Round 2 唯一阻塞项 `B2-scroll` 双向窄复核 + 顺手清理项 `N-R2-1/3/4` 核查）；分支 `rfc/032-anime-moe-theme-and-ux-fixes`，HEAD `e1f2615ce55a7f60ba136665093b61356d56af5c`。
> 执行方式：独立全新上下文 subagent（未参与实现，未修改 `src/` / `tests/`，无 `git commit`）。未重查 Round 1/2 已关闭的其余 AC。变更文件经核实仅限 `RFCS.md`、`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md`、`TEST-STRATEGY.md` 与 3 个测试文件（`src/engine/`、`src/server/`、`src/shared/` 及 `src/client/` 相对 Round 2 零改动）。

### 1. STEP 0 · 实跑输出

环境说明：前置 `C:\Users\10713\AppData\Local\Programs\nodejs` 后为 **`Node v22.24.0` / `pnpm 10.33.0`**。

| 命令 | 退出码 | 实测结果 |
|---|---|---|
| `pnpm typecheck` | `0` | `tsc` 三份配置（root / server / client）全部通过 |
| `pnpm lint` | `0` | `eslint .` 通过 |
| `pnpm format:check` | `0` | `All matched files use Prettier code style!` |
| `pnpm build` | `0` | `dist/client/assets/index-BP4R6C3E.css 27.88 kB (gzip 5.76 kB)`、`ReplayPage-CJwljUuY.js 20.95 kB`、`App-4SYWO_1o.js 170.16 kB`、`index-B7CaTdLT.js 231.97 kB`；服务端 `dist/server/index.js 358.13 kB` |
| `node scripts/trace-check.mjs .` | `0` | `71 requirements, 68 features, 90 rules, 34 RFCs` · `0 failure(s), 15 warning(s)` |
| `pnpm test:perf` | `0` | `3 passed (3.7s)`；`AC-5` 冷启动 5 次合计 `926ms`（单次中位数 ≪ `2000ms`）；`AC-6/AC-7` 零泄漏 |
| `pnpm test`（首次 `unit + client`） | `1` | `138 passed / 2 failed (140 files)` · `1389 passed / 2 failed (1391 tests)`：① 既有 `tests/helpers/source-scan.test.ts:60`（NTFS 顺序）；② 并发时机抖动 `tests/client/ux-fixes.test.tsx:241`（`ResultModal` 挂载与 passive `useEffect` 监听竞态，见新非阻塞 `N-R3-1`；`N-R2-1` 的 `:86/:93` 本轮全过） |
| `pnpm exec vitest run --project meta` | `1` | `5 passed / 3 failed (8 files)` · `33 passed / 10 failed (43 tests)`：`commands.test.ts` (1) 与 `coverage.test.ts` (2) 因 `source-scan.test.ts:60` 级联失败（本机 Windows **引擎覆盖率门禁标记 `unverified`**，`src/engine/` 零改动）；`voice-pack-import.test.ts` (7/7) 缺 `py` / `ffmpeg`；其余 5/5 文件（`lint` / `tsconfig` / `dev-proxy` / `build` / `selfplay-entry`）全过 |
| `pnpm exec playwright test tests/e2e/game.spec.ts --project=chromium -g "AC-2 / AC-4"` | `0` | `1 passed (40.8s)`（用例耗时 `37.0s`，同局 `DAY_SPEECH` 与 `DAY_VOTE` 两态全过） |
| 探针恢复后复跑 `unit + client`（`--maxWorkers=2`） | `1` | `139 passed / 1 failed (140 files)` · `1390 passed / 1 failed (1391 tests)`；其中 **`client` 27/27 文件、260/260 用例全绿**（`a11y.test.tsx` 13/13、`ux-fixes.test.tsx` 8/8、`ux-fixes-home.test.tsx` 6/6），仅余既有 `source-scan.test.ts:60` |
| 全量 `pnpm test:e2e` / WebKit e2e | `unverified`（本轮未重跑） | `16f1757..e1f2615` 仅改 `game.spec.ts` AC-2 用例与 2 个单测，零改 `src/`；已实跑定向 `AC-2 / AC-4` 正向 + 4 个反向探针（全量 Chromium+Firefox 结论沿用 Round 2） |
| `pnpm selfplay` | N/A | `git diff 9a9373d..e1f2615 --name-only -- src/engine src/server src/shared` 为空 |

---

### 2. Round 2 阻塞项与清理项双向复核

| 编号 | Round 2 问题 | 正向复现验证 | 反向变异验证 | 判定 |
|---|---|---|---|---|
| **B2-scroll** | `measureClippedFeed` 程序化 `scrollTop` 绕过 `overflow-y: hidden`（`game.spec.ts:563-572`） | `game.spec.ts:555-631` 先读 `getComputedStyle` 的 `mainOverflowY` / `listOverflowY`，仅对 `'auto' \| 'scroll'` 赋值 `scrollTop`，且在 `DAY_SPEECH`（595–596）与 `DAY_VOTE`（627–628）两态均断言属于 `['auto', 'scroll']`；Chromium 实跑 `1 passed (37.0s)` | `P-R3-B2-2` / `P-R3-B2-list` / `P-R3-B2-3` / `P-R3-B2-clip` **4/4 均 RED**（精准失败于 `game.spec.ts:595` 或 `596`） | **CLOSED**（连带 B2 完整闭合） |
| **N-R2-1** | `ux-fixes.test.tsx:86` 昼夜 `documentElement.dataset.theme` 偶发竞态 | 第 86 行与第 93 行均已包入 `await waitFor(...)`；本轮两次全量 `unit + client` 均通过 | 静态确认断言语义未削弱，仅等待 React passive `useEffect` | **CLOSED** |
| **N-R2-3** | `SpeechFeed.tsx:145` 空态 `effectiveTab === 'wolf'` 无单测锁 | `tests/client/ux-fixes-home.test.tsx:205-216` 已新增切狼聊 tab 后重渲染空公开态的回归用例，实跑通过 | `P-R3-NR23`（改回 `tab === 'wolf'`）→ **RED**（`ux-fixes-home.test.tsx:214` 找不到 `'还没有人发言。'`，实际渲染 `'狼队还没有讨论。'`） | **CLOSED** |
| **N-R2-4** | `RFC-032` 与 `TEST-STRATEGY.md` 数字同步 | `TEST-STRATEGY.md` 顶部与 §RFC-032 均已升至 `v1.55`、`RFCS.md` `v2.275`；`index-BP4R6C3E.css` `27.88 kB / gzip 5.76 kB`、`client 27/27 (260/260)`、`a11y 13/13`、`ux-fixes-home 6/6`、`test:perf` 记录 `903ms`（本次实测 `926ms`，波动正常） | 核对实跑输出一致；仅 `RFC-032:135` 正文括注残留 `5.73 kB gzip`（记非阻塞 `N-R3-2`） | **CLOSED** |

---

### 3. 变异探针清单与结果（5 个有效探针，SHA-256 还原校验 `RESTORE_OK=True`）

所有探针修改前均做内存字节备份 + 唯一匹配注入断言（无 silent no-op），结束时按原始字节写回并核对 SHA-256 全等（`RESTORE_OK=True`）。注：`P-R3-NR23` 初次运行误传 Vitest 5.1 不支持的 `--reporter=basic` 导致启动报错，已不带该参数重跑并取得真实断言失败输出（下表记录有效重跑结果）。

| ID | 文件与变异内容 | 定向测试 | 失败位置 / 结果 |
|---|---|---|---|
| P-R3-B2-2 | `src/client/styles/layout.css:97` `.app__main` `overflow-y: auto` → `hidden` | `game.spec.ts --project=chromium -g "AC-2 / AC-4"` | **RED**（`game.spec.ts:595`：`Expected "hidden"` in `["auto", "scroll"]`） |
| P-R3-B2-list | `src/client/styles/game.css:190` `.feed__list` `overflow-y: auto` → `hidden` | `game.spec.ts --project=chromium -g "AC-2 / AC-4"` | **RED**（`game.spec.ts:596`：`Expected "hidden"` in `["auto", "scroll"]`） |
| P-R3-B2-3 | `layout.css:97` 与 `game.css:190` **同时** → `overflow-y: hidden`（复现 Round 2 B2-3） | `game.spec.ts --project=chromium -g "AC-2 / AC-4"` | **RED**（`game.spec.ts:595`：`Expected "hidden"` in `["auto", "scroll"]`） |
| P-R3-B2-clip | `src/client/styles/layout.css:97` `.app__main` `overflow-y: auto` → `clip` | `game.spec.ts --project=chromium -g "AC-2 / AC-4"` | **RED**（`game.spec.ts:595`：`Expected "clip"` in `["auto", "scroll"]`） |
| P-R3-NR23 | `src/client/components/SpeechFeed.tsx:145` `effectiveTab === 'wolf'` → `tab === 'wolf'` | `tests/client/ux-fixes-home.test.tsx` | **RED**（`ux-fixes-home.test.tsx:214`：渲染 `'狼队还没有讨论。'` 而非 `'还没有人发言。'`） |

---

### 4. 分维度结论（窄复核）

- **RFC ADHERENCE**：**PASS** — Round 2 仅余的 `B2-scroll`（AC-2）与 `N-R2-1/3/4` 均已双向验证闭合；全部 14 条 AC 至此闭合。
- **RULES COMPLIANCE**：**PASS** — `TEST-1`（`B2-scroll` 与 `N-R2-3` 均已有会打红的回归锁）、`STYLE-6` / `A11Y-3` / `DOC-1` / `DOC-2` / `ARCH-1` 均维持合规。
- **SECURITY / PERFORMANCE / MAINTAINABILITY**：**PASS**（沿用 Round 1/2；`16f1757..e1f2615` 零改 `src/`，`test:perf` 3/3 冷启动 5 次合计 `926ms`）。

---

### 5. 总结与结论

- **Overall Risk Level**: **Low**（`src/` 零改动，所有阻塞项均已双向验证闭合）
- **Summary**: `B2-scroll`（以及 `N-R2-1` / `N-R2-3` / `N-R2-4`）经本轮正向实跑与 5 个有效反向变异探针（`P-R3-B2-2` / `P-R3-B2-list` / `P-R3-B2-3` / `P-R3-B2-clip` / `P-R3-NR23`）全部验证打红并安全还原（`RESTORE_OK=True`），`typecheck` / `lint` / `format:check` / `build` / `trace-check` / `test:perf` 与恢复后 `client` 27/27（260/260）全绿。无剩余阻塞项，**`RFCS.md` 中 RFC-032 Status → `Reviewed`**（`FEATURES.md` 无 Status 列，无需改动）。
- **Artifact conflicts**: 无跨权威文件冲突。

#### Blocking Issues

无。

#### Improvement Suggestions（非阻塞）

- **N-R3-1（同源 flaky 时机抖动）**：`tests/client/ux-fixes.test.tsx:238-241`（`ResultModal` 打开时按 `Escape`）在本轮首次全量并发 `unit + client` 中失败 1 次，复跑 8/8 通过；根因与 `N-R2-1` 相同——`ResultModal.tsx:17-26` 在 passive `useEffect` 中注册捕获阶段 `keydown` 监听，而测试在 `findByRole('alertdialog')` 返回后立即同步 `fireEvent.keyDown(window, { key: 'Escape' })`。建议后续在等待监听器挂载或 `waitFor` 重试下派发 `Escape`（无生产缺陷）。
- **N-R3-2（文档细节）**：`RFCs/RFC-032-anime-moe-theme-and-ux-fixes.md:135` 的 Implementation Notes #2 括注仍写 `5.73 kB gzip`（验证记录第 175 行已更新为 `5.76 kB`）。
- **继承未关闭的既有基线（不捆绑本 RFC）**：`N-R2-2`（`a11y.test.tsx` 跨规则子选择器扫描边界）、`N7`（Windows `source-scan.test.ts:60` NTFS 顺序导致本机 `coverage` 门禁 `unverified`、`voice-pack-import.test.ts` 缺 `py`/`ffmpeg`、`voice-tts.spec.ts:63` 50ms 静音 WAV 竞态）。

## Round 4 -- 2026-12-22

**Changes requested · 风险 High。** 360×720 手机听发言时打开身份卡，台词会盖住身份和菜单。讨论记录和思考进度同时出现时，短屏展开后仍可能看不全一行，收起记录又会把进度一起关掉。选择减少动态效果后，从菜单跳转仍会滚动约三分之一秒。

### 范围与基线

全新上下文独立评审。按 PRD 的 game + web app 检查游戏流程、视图权限、响应式交互、键盘与动效、浏览器兼容和首屏预算。目标为分支 `codex/rfc-032-readable-discussion` 的 `897f760c3465f0ac4c2fbb2a089a4f1c7ddf08d7`。核对 CR-030、D64、D65 和本轮 Files Changed 后，对照 `9ba1c6a..897f760` 的 17 个文件（9 个客户端、5 个测试、3 个文档），重验 14 项 AC。入口 `Implemented`，直接前置 012 为 `Implemented`，016、025、026 为 `Reviewed`，与 RFC 抬头一致。按 C-308 以实际可读和命中为准，按 C-310 以点击“开始一局”前为首屏零接口区间。

原件 `C:\Users\10713\AppData\Local\Temp\howl-r32-read-c83e` 的 `git status --short --untracked-files=all` 为空，无暂存差异。运行 `git worktree add --detach` 建立 `C:\Users\10713\AppData\Local\Temp\howl-r32-r4-isolated-b268`，登记为同一 HEAD。未叠加补丁。安装前及探针恢复后，按 `git ls-files -z` 顺序比对 729 个文件，路径、零字节分隔符与内容合并计算 SHA-256 均为 `a1f6553e21968c58ea45eb4ab282b8e9b988778bd8cf5b5c65b8617b0ea68c24`，差异为空。

### 阻塞项

#### B1 · C-363 · 播报时展开身份卡，舞台挡住身份和菜单

`src/client/styles/phone-discussion.css:6–33` 把含身份卡的整个 `.app__side` 固定为 6.5rem，放在舞台所在的第一格。`idcard.css:140–151` 只切换显隐。展开后卡片挤在右边 104px 里，舞台仍只为菜单留出上方 42px。

- Chromium 脚本局 `/?seed=13`，360×720，按 `waitForMyTurn` 到本人发言，点顶栏“我的身份”。卡片 104×459，菜单顶边 y=634，主区底边 y≈494，列表顶边 y=745。提交发言到投票态后再展开，主区底边 y≈483，菜单和记录仍在外面。
- 在 `tests/e2e/voice.spec.ts:273` 同类长发言夹具中，保持播报、展开身份。Chrome、Firefox、WebKit 的角色文字中心都命中 `.galgame-stage__text`。三次正常 `.app__menu-btn.click({timeout:1200})` 均超时，即使自动滚动后仍报 `intercepts pointer events`，拦截者为“当前发言”。临时只撤 `global.css:12` 的手机样式导入，Chrome 同局卡片恢复到 344×186，角色、目标、昵称与菜单都命中自身，点击成功。对照只用于定位来源。
- `tests/e2e/status.spec.ts:150–155` 仅断言身份容器 `toBeVisible()`，先收起再点菜单。`tests/client/components.test.tsx:344–394` 只验证展开类名。两者都未测播报中的文字和命中。
- 按 FR-54、F40、UI-7、AC-2 与 033 AC-6，给展开态留独立的可读区域。仅将菜单限宽，避免舞台吞掉身份文字或菜单点击。补三引擎播报中打开、读身份与技能、点菜单、收起后再读原记录的测试，包含发言与投票态。

#### B2 · C-364 · 短屏同时有播报、思考提示和自曝确认时，展开后没有完整正文

`phone-discussion.css:185–218,221–250` 的短屏规则结合 `game.css:187–197,256–270`，列表需与标题、标签和思考提示分用余高。`voice.spec.ts:273–368` 的长发言用例最低到 640，未让下一位同时思考。`game.spec.ts:223–225,269–271` 的 568 场景已播完。

临时 Playwright 用例沿用长发言的脚本投影和受控语音。360×720，1 号存活狼，第 2 天 `DAY_SPEECH`，存活 1 至 5，警长 5，`pending=null`，2 号起。首条为“这局我先聊一下轮次。”，第二条 3 号说“第四位的发言很长。”重复 18 次。推进至 3 号仍在播放，通过测试 EventSource 发送 `{type:'thinking',seat:4,id:4}`。服务端 `orchestrator.ts:919–936,1273–1278` 在 AI 接手时会发思考进度，只有真人交接等播放门闸。该场景无需付费调用。

改高为 568，点“自曝身份”保留二次确认，收起再展开记录。唯一一行字形高 20px。按 Range 和裁切祖先取交集，再直接调用仓库 `checkVisibleHistory(page)`，三引擎都在 `tests/e2e/readable-history.ts:91` 失败。

| 引擎 | 列表上下边（px） | 字形上下边（px） | 结果 |
|---|---|---|---|
| Chromium | 435.63–453.64 | 425.05–445.05 | 上部缺 10.58px |
| Firefox | 435.65–453.65 | 425.25–445.25 | 上部缺 10.40px |
| WebKit | 442.11–460.16 | 432.02–452.02 | 上部缺 10.09px |

640、720 同样动作可以读到整行。WebKit 在 568 即使尚未点自曝，字形顶边 438.02 也在列表顶边 442.11 之上。按 FR-51、UI-7 和 AC-2 给正文保留一整行及必要内边距，同时保留进度和操作。建议用以上顺序调用现有正文断言，保留首尾滚动和确认取消路径。

#### B3 · C-365 · 收起历史也收起了仍应显示的 AI 进度与异常提示

在 B2 的 360×720 场景，收起前可读“4 号正在思考…”。收起后，三引擎 `.feed__thinking`、`.seat-card__thinking` 和 `.galgame-stage__cloud` 合计 0 个，顶栏只说“3 号播报中 · 4 号待接手”。640、568 同样复现。静音后席位思考标记恢复，但此时再发送 `{type:'error',id:4,message:'demo'}`，异常提示仍为 0 个，展开才出现“实时连接出现波动，正在自动同步最新发言…”。

`SpeechFeed.tsx:149,248–259` 把实时状态和历史列表一起卸载。`SeatRoster.tsx:47` 排除已有待接手标识的席位，`GalgameStage.tsx:58,130–144` 只在没有当前播报时显示思考气泡。按 F66、UI-5 和 AC-5，折叠只影响历史。将带座号的思考及错误提示放在始终可见处，验证 `thinking → done`、异常恢复，以及播报中折叠后再静音。保留待接手与当前播报的区分。

#### B4 · C-366 · 减少动态效果时，公开事件跳转仍强制平滑滚动

`SpeechFeed.tsx:86–96` 把跳转改在列表展开后执行，仍显式传 `behavior: 'smooth'`。Chromium，360×720，`seed=13`，本人发言时启用 `page.emulateMedia({reducedMotion:'reduce'})`，点“菜单 → 公开事件 → 第 1 天，上警”。实测 `matchMedia` 为 true，列表计算 `scrollBehavior` 为 `auto`，但点击后的动画帧读数依次为 2ms 时 491px、102ms 时 272px、202ms 时 57px、356ms 时 0px。

RFC §2.3 说平滑定位。依据更高优先级 FR-51、F66、A11Y-5 和 RFC §2.1，减弱动效时应直接到目标，通常模式保留平滑过渡。建议同 `SeatRoster` 一样读取系统偏好，并在真实浏览器核对首个绘制帧与最终落点、菜单关闭和目标高亮。现有 jsdom 用例只看定位调用及序号。

### 非阻塞建议

- **N1 · C-367**。`SpeechFeed.tsx:58–68,185–198` 让公开与狼聊共用已读条数。固定同一份投影，不增加事件，360×720 的狼玩家有 4 条狼聊和 7 条公开发言。狼聊从 `scrollTop=138` 上翻到 0，再切到公开，出现“有新发言 · 3 条 ↓”。这是两份列表条数相减的结果。按各自标签保存最后已读的记录与跟随状态，补切换时没有新增、切回确有新增、临时移走尾行三种对照。未观察到非狼获取狼聊。
- **历史记录**。上轮没有未关闭的阻塞项。N-R3-1 涉及的 `ResultModal` 当前通过 `useLayoutEffect` 注册监听，基线和恢复后定向均未重现。N-R3-2 的 5.73 kB 和测试计划 AC-13、14 中的旧统计仍是旧轮数据，建议注明采集版本。N-R2-2 对应的跨规则子选择器检查现见 `a11y.test.tsx:226–268`。N7 所涉工具和系统差异按本轮实际门禁结果判断。

### 实跑门禁

Windows，Node `v22.24.0`、pnpm `10.33.0`。`HOWL_PYTHON` 指向本机 CPython 3.12.16，FFmpeg 工具目录只读。端口 `E2E_PORT=49320`、`PERF_PORT=49321`，浏览器服务器使用仓库的 `HOWL_FAKE_AI=1`。未放宽超时或跳过断言。

| 在独立副本执行的命令 | 退出码 | 关键原始输出与范围 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0 | `resolved 281, reused 281, downloaded 0, added 281, done` |
| `pnpm typecheck` | 0 | `tsc -p tsconfig.json --noEmit`、`tsconfig.server.json`、`tsconfig.client.json`，无诊断 |
| `pnpm lint` | 0 | `eslint .` |
| `pnpm format:check` | 0 | `All matched files use Prettier code style!` |
| `pnpm build` | 0、0 | 探针前后 `index-DynQbA3c.css 64.84 kB │ gzip: 12.18 kB`、`App-CQ6lVWKE.js 214.19 kB`、`dist/server/index.js 368.56 kB`，恢复后 `built in 189ms` 和 `built in 74ms` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/a11y.test.tsx tests/client/playtest-ui.test.tsx tests/client/spectator.test.tsx --maxWorkers=2` | 0、0 | 探针前后均 `Test Files 5 passed (5)` / `Tests 59 passed (59)` |
| `pnpm test` | 0、0 | 探针前后均 `166 passed (166)` / `1615 passed (1615)`，meta 均 `9 passed (9)` / `70 passed (70)`。恢复后 `70.43s`、`73.88s` |
| `coverage/coverage-summary.json`（由 meta 生成） | 0 | 两次引擎 `lines 1129/1165 96.9%`、`branches 890/996 89.35%`，满足 TEST-2 |
| `pnpm test:perf` | 0、0 | `3 passed (3.9s)` / `3 passed (3.7s)`。5 次独立冷启动的用例总耗时 932ms / 835ms。断言中位数 ≤ 2s，未将总耗时写作中位数 |
| `pnpm test:e2e tests/e2e/game.spec.ts tests/e2e/voice.spec.ts --grep 'RFC-032'` | 0 | 基线 Chromium `5 passed (33.6s)`，屠城、两态手机、两档桌面、狼人和村民长发言 |
| `pnpm test:e2e` | 0 | 探针恢复后 `60 passed (6.0m)`，Chromium 42、Firefox 9、WebKit 9，含 `browsers.spec.ts` 和 `voice-tts.spec.ts` |
| `node scripts/verify-skills.mjs` | 0 | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | 0、0 | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。既有多 RFC 拆分和 F45 延后 |
| `git diff --check HEAD^ HEAD` | 0 | 无输出 |

额外浏览器取证用 `pnpm test:e2e tests/e2e/review32b268.spec.ts` 执行初次身份与标签观测（退出 0，`2 passed (18.7s)`）及撤去样式导入对照（退出 0，`1 passed (5.4s)`）。后续跨浏览器用例使用 `pnpm test:e2e tests/e2e/review32b268-browsers.spec.ts`。首次在 Chromium 项目嵌套启动其他引擎，Firefox 和 WebKit 均报 `Unsupported ... channel "chrome"`，退出 1，未计作行为失败。改用仓库原生三项目匹配后，身份和提示观测 `3 passed (19.6s)`，高度和确认观测 `3 passed (25.1s)`。这些脚本只记录几何和点击结果，退出 0 仍有上述行为错误。另将相同短屏组合交给 R:91 断言，退出 1，`3 failed`，均为 `尚未操作，就应能读到正文 / Expected: true / Received: false`。减弱动效与计数观测 `2 passed (18.0s)`，退出 0，数值见 B4、N1。

### 14 项验收与反向验证

测试位置默认在 `tests/client`。A、U、H、P、S 分别指 `a11y.test.tsx`、`ux-fixes.test.tsx`、`ux-fixes-home.test.tsx`、`playtest-ui.test.tsx`、`spectator.test.tsx`。G、V、R 分别为 `tests/e2e` 的 `game.spec.ts`、`voice.spec.ts`、`readable-history.ts`。

| AC | 结论 | 哪条断言能拦下退化及缺口 |
|---|---|---|
| 1 | 主题和对比度通过，动效见 B4 | U:80–95 验证容器、根节点随昼夜切换。A:142–268 验证正文、强调色、边框、渐变与透明叠色。M01 |
| 2 | 失败 | G:195–282、V:273–368、R:89–202 检查真实字形、滚轮和 End 到首尾、可点击菜单及折叠入口。P:169–237 检查保存、跟随和新消息。M12、14–17、19–21 有效。身份展开、长发言叠加思考与自曝确认未覆盖，见 B1、B2、N1 |
| 3 | 通过 | G:284–323、R:4–43 对两档桌面按钮取祖先交集、查中心、实点、Escape 和焦点。M18 |
| 4 | 通过 | G:236–241 查引导可见、计算 display 和输入框为空。A:311–330 扫隐藏规则，V:146–178 检查积压时无选票且“听完或快进后，就能投票”可见。M22 |
| 5 | 失败 | U:97–114 能发现正常展开时缺少 4 号思考提示或结束未移除，M02。未覆盖播报中折叠，见 B3 |
| 6 | 通过 | U:116–189 检查 18 秒、选中类、狼聊样式和准备门槛，H:136 检查字数。M03、04 |
| 7 | 通过 | U:191–231 检查停止按钮可用，第二次点击执行 stop。M05 |
| 8 | 通过 | U:233–332 验证 Escape 关结果及推进第二句均不弹菜单。H:162–203 核对双层优先级。M06、07 |
| 9 | 基本定位与署名通过，动效失败 | U:334 起验证菜单消失及序号 5。S:133–149 核对同一公告二次定位，H:25 核对 5 号署名，M08、13。见 B4 |
| 10 | 通过 | H:52 起核对默认屠边、禁用卡和建局正文。G:174–191 实点后断言 `slaughter-all` 和 `scripted`。M09 |
| 11 | 通过 | A:62、311–337 扫全部样式、结果卡颜色、旧类、旧文件和调试输出。M10 |
| 12 | 通过 | `tests/security/no-hardcoded-terms.test.ts:33–58` 扫身份和术语。A:345–388 检查样式及拆分模块。本轮 14 个代码和测试文件逐个计数，最大 400 行。M11 |
| 13 | 通过 | `tests/perf/first-paint.spec.ts:15,35,45` 检查产物、5 次独立上下文零接口与角色图、每次传输量和中位数。`git diff main --name-only -- src/engine` 为空 |
| 14 | 仓库门禁通过 | 见实跑表。完整门禁与额外反例分列 |

每次只在副本改变一处，备份当时字节，确认唯一匹配和注入后全文件内容。表内列出 SHA-256 前八位的变化。每项在 `finally` 原字节写回，完整摘要相等才记录 `RESTORED`。M01–22 各命令均为预期断言失败，退出 1。组件命令为 `pnpm exec vitest run --project client tests/client/<上表对应文件>`。浏览器命令为 `pnpm test:e2e tests/e2e/<对应文件> --grep '<过滤条件>'`。

| 探针 | 注入点与摘要 | 测试和实测输出 |
|---|---|---|
| M01 | global.css:34 白天正文改白，239DF6A2→1363BADB | A，`day: --text on --bg: expected 1.0533321509374116 to be greater than or equal to 4.5` |
| M02 | SpeechFeed:248 不显示思考，946D4E83→8CF0E40A | U，`Unable to find an element with the text: 4 号正在思考…` |
| M03 | NightAction:230 固定 10 秒，832F2455→7FCE07AA | U，找不到 `/还剩 18 秒/` |
| M04 | NightAction:100 准备进度归零，832F2455→E1DEE9D9 | U，找不到“准备完成（5 秒后可点）” |
| M05 | VoiceInputButton:27 录音时禁用，F6FB5222→16E1C282 | U，`expected true to be false` |
| M06 | ResultModal:53 Escape 不关闭，06409A78→8A371128 | U，`expected <section …(5)>…(5)</section> to be null` |
| M07 | GalgameStage:207 移除 Escape 分支，9B6C6FA2→E2BAA103 | U，`Expected: "第二条语音台词"`，仍显示第一条 |
| M08 | PostmortemTurn:112 署名用目标，79CDFF92→5EFE9E98 | H，`expected '1 号（你）：' to be '5 号：'` |
| M09 | Home:46 固定屠边，870979E6→0266570C | H，`slaughter-side` 与预期 `slaughter-all` 不符 |
| M10 | phone-discussion.css:7 加 `:has`，2881DAA7→F51C116D | A，`phone-discussion.css 含不兼容的 :has()` |
| M11 | 同处补空行，2881DAA7→136EAE77 | A，`402 行，超过 400 行上限` |
| M12 | SpeechFeed:82 展开回到顶部，946D4E83→8692094A | P，`expected +0 to be 72` |
| M13 | SpeechFeed:77 只依赖序号，946D4E83→BE2370DC | S，第二次 `expected [] to include '2'` |
| M14 | SpeechFeed:117 整个数组重绘就跟随，946D4E83→AA54813E | P，`expected 1000 to be +0` |
| M15 | SpeechFeed:114 删除跟随判断，946D4E83→BA4E841A | P，`3 failed`，回看和展开位置均丢失 |
| M16 | SpeechFeed:67 新消息多计 1，946D4E83→CBD20066 | P，`2 failed`，找不到“有新发言 · 1 条” |
| M17 | game.css:193 列表滚动设 hidden，9754D68C→63F1EF9E | G `AC-2 / AC-4`，`Expected: true / Received: false`。输出过滤未留栈行，仅按本用例失败计 |
| M18 | layout.css:177 桌面菜单不接收指针，8C928433→EFD55D18 | G `AC-3 · 1280`，`Received: "covered"` |
| M19 | phone-discussion.css:110 正文透明，2881DAA7→F7876569 | V `RFC-032 · 狼人`，`尚未操作，就应能读到正文` |
| M20 | phone-discussion.css:185 短屏阈值降到 399，2881DAA7→CC4808CC | G `AC-2 / AC-4`，列表下边 `345.890625` 超过可视下边 `341.890625` |
| M21 | phone-discussion.css:7 手机菜单不接收指针，2881DAA7→4432E271 | V `RFC-032 · 狼人`，`Received: "covered"` |
| M22 | game.css:149 隐藏引导，9754D68C→0618B87F | A，`game.css 不得隐藏 .input__hint` |

B1 额外对照只撤一处导入，`239DF6A2→550FEA3C`，记录 `card-menu-click true`，退出 0 并 `CSS RESTORED`。这是观测脚本，不能视作撤回样式也能通过现有 AC-2。所有临时浏览器文件在副本核对自身摘要后撤下。

### 五维结论

| 维度 | 判定 | 证据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | B1、B2、B3 直接影响手机可读性和实时反馈。补覆盖组合状态，再按现行 AC-2、5 复核 |
| 规则遵循 | FAIL | UI-5、UI-7 见 B1–3。F66 和 A11Y-5 见 B4。先保证系统减弱动效时一步定位 |
| 安全 | PASS | 本提交不改服务端、共享契约、投影、复盘动机来源或日志。`App.tsx:191–196` 由安全视图构造列表，`GameStageColumn.tsx:55–64` 保持播报去重，`SpeechFeed.tsx:200–236` 以文本节点展示。保留既有按视角过滤与产物检查 |
| 性能 | PASS | 首屏预算、分块及产物扫描通过。`SpeechFeed.tsx:99–117` 在尺寸或尾项变化时处理本列表，观察器卸载时断开。建议保留重绘不强滚回归 |
| 可维护性 | NEEDS WORK | R 在补充场景中能捕获 B2，补全状态夹具即可利用。N1 建议按列表分别存放阅读状态，保留原计数与重复跳转回归 |

**N/A**。纯浏览器回合制，无商店认证、实时帧预算、手柄、存档迁移、账号系统、跨账号资源授权、SEO、离线同步或数据库迁移。本轮不改引擎与裁决，`git diff --exit-code HEAD^ HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml` 为 0，不另跑无界面自对局。未调用付费模型或生产语音，实体手机、真实 Safari、独立 Edge、系统读屏与真人听感未验证，不能用三引擎结果替代。

**收尾。** 全量后再核 729 个文件的合并摘要和原件 HEAD，均未变。副本无受控差异和额外未跟踪文件。核对依赖、构建、覆盖率、脚本局日志及 Playwright 产物，未见未知内容，测试端口已释放。`git worktree remove` 退出 0 后登记消失。Windows 剩下的 `node_modules` 只有 353 个目录和 675 个本树内部联接。核实后整体移入回收站，原路径匹配 1 项，原目录已不存在。原件只追加本轮报告及维护 `RFCS.md`，未暂存或提交。

## Round 5 -- 2026-12-22

**Changes requested · High**。仓库全量门禁通过，上轮原场景和反向验证均有证据。另在三种浏览器复现短屏文字被截、播报中 Esc 打开菜单、遗言跳转落空和录音预览挤掉讨论区，影响 AC-2、AC-8、AC-9。按 C-384 至 C-387 退回阶段 7，C-388 为非阻塞建议。

### 范围和可复现输入

独立上下文，未参与实现。核对 PRD 的 game + web app、FR-7、FR-9、FR-51、FR-54、D63 至 D65、F66 及相关功能、RULES、测试计划和四轮旧报告。§2 入口为 `Implemented`，§3 直接前置与 RFC 抬头一致，012 为 `Implemented`，016、025、026 为 `Reviewed`。按 C-308 查真实文字、裁切祖先及命中，按 C-310 以点击“开始一局”前作为首屏零请求区间。按 C-366 将 A11Y-5 的减少动态效果要求用于公开事件定位。

分支 `codex/rfc-032-readable-discussion`，待审 `3d54cae78a5f4466617d59038b1930479d9b8416`。对照最新 Files Changed 与 `git diff --name-status HEAD^ HEAD`（`efe1c93..3d54cae`），7 个客户端、7 个测试及 4 个文档文件一致，含 4 个新文件。另反查上次评审 `897f760` 至本轮的相邻焦点处理和键盘回归。无暂存、未暂存、删除或未跟踪待审差异。评审只改原件的本报告和索引。

系统临时目录 `C:\Users\10713\AppData\Local\Temp` 下，原件为 `howl-r32-read-c83e`，本轮用 `git worktree add --detach` 在 `hr325-7afd\f` 跑全量、在 `hr325-7afd\p` 反向验证和追加观察，未叠加补丁。三处 HEAD 一致，`git ls-files --stage -z` 的 SHA-256 为 `400d715b59dd5ac3b8b4e26648bbafefbe622f92025b6266845c8c57b9ffcd98`。按 `git ls-files -z` 顺序将 736 组路径与文件字节 SHA-256 对组成紧凑 JSON，再取 SHA-256 为 `c4db0e98755f5d66693b325095c5bcdcb1530096b4e308cc9fa6425bd5080928`。锁文件摘要 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。

Windows，两个副本同用 Node `v22.24.0`、pnpm `10.33.0`、Playwright `1.65.1`、Python `3.12.16`、FFmpeg/ffprobe `9.0.2`。各自从锁安装和构建，复用本机依赖来源与只读工具。临时目录、编译及测试缓存分别落在 `tf` / `tp` 和各自工作树内，独立的 node_modules、构建产物、覆盖率、Playwright 输出与脚本局。E2E_PORT、PERF_PORT 分别为 49320、49321 和 49322、49323，完整测试的固定端口及原生朗读与其他任务错开。浏览器服务器按仓库设置使用脚本 AI，未改全量配置、时限和断言。


### 独立实跑

以下无过滤命令均为全量，定向实跑另标过滤条件。输出取关键原文，退出码逐项列出。Node 的代理环境实验性警告与 Playwright 的颜色变量警告未改变检查结果。

| 命令 | 退出码 | 结果 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 两处均 0 | `resolved 281, reused 281, downloaded 0, added 281, done` |
| `pnpm exec vitest run --project client tests/client/{reading-state,ux-fixes,ux-fixes-home,a11y,playtest-ui,spectator}.test.tsx --maxWorkers=2` | 0 | 实传展开后的 6 个文件。`Test Files 6 passed (6)`、`Tests 64 passed (64)` |
| `pnpm typecheck` | 0 | `tsc -p tsconfig.json --noEmit`、`tsconfig.server.json`、`tsconfig.client.json` 均无诊断 |
| `pnpm lint`、`pnpm format:check` | 0、0 | `eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files 168 passed (168)`、`Tests 1628 passed (1628)`、`87.59s`。meta `Test Files 9 passed (9)`、`Tests 70 passed (70)`、`89.88s` |
| meta 输出 `coverage/coverage-summary.json` | 0 | 引擎行覆盖 `1129/1165 96.9%`，分支 `890/996 89.35%`。均超过 TEST-2 |
| `pnpm build` | 0 | `index-CNv10YEG.css 66.23 kB │ gzip: 12.45 kB`，`App-CyuHrHAy.js 215.51 kB`，`dist/server/index.js 368.56 kB`，`built in 234ms`、`built in 89ms` |
| `pnpm test:perf` | 0 | `3 passed (3.8s)`。5 个全新上下文的用例合计 910ms，断言中位数 ≤ 2 秒、每次冷载入传输 > 50,000 B、首页零接口与角色图、全产物无模型调用标识 |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests 3 passed (3)` |
| `pnpm test:e2e tests/e2e/browsers.spec.ts tests/e2e/game.spec.ts tests/e2e/voice.spec.ts --grep '手机查看身份和讨论\|AC-2 / AC-4 ·\|AC-3 · 1280\|RFC-032 · 狼人\|RFC-032 · 村民'` | 0 | 定向 `13 passed (1.1m)`，含 9 项三引擎组合、实局两态与两档桌面、狼人和村民长发言 |
| `pnpm test:e2e --list`、`pnpm test:e2e` | 0、0 | `Total: 84 tests in 9 files`。实跑 `84 passed (6.6m)`，Chromium 50、Firefox 17、WebKit 17，含三引擎主路径、语音队列、系统朗读与替身合成 |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 0、0 | `OK：21 个固化技能与 lock 一致`。追踪 `74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`，14 项跨 RFC 与 F45 延后 |
| `git diff --check HEAD^ HEAD`、`git diff --exit-code HEAD^ HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 均 0 | 空输出 |


### 逐项核对

文件别名均以仓库相对路径为准。在 `tests/client` 中，A、U、H、R、P、S 分别指 `a11y.test.tsx`、`ux-fixes.test.tsx`、`ux-fixes-home.test.tsx`、`reading-state.test.tsx`、`playtest-ui.test.tsx`、`spectator.test.tsx`。在 `tests/e2e` 中，G、V、D、L 分别指 `game.spec.ts`、`voice.spec.ts`、`mobile-reading.ts`、`readable-history.ts`。

| AC | 结论 | 退化时会失败的断言与剩余缺口 |
|---|---|---|
| 1 | PASS | U:80–95 查昼夜容器与根节点，A:142–308 查正文、次要文字、边框、强调色与渐变和透明叠色的 AA 下限。C11 |
| 2 | FAIL | G:201–290、V:214–238、D:14–177、L:4–200 从自然落点量字形与祖先交集、按钮中心、滚轮到首条与 End 到末条。P:169–237、R:30–104 查跟随、折叠位置和分栏新增。上轮原样通过，新增反例见 B1、B4 |
| 3 | PASS | G:293–328、L:4–43 在 1280×800 与 1100×800 的菜单检查完整裁切范围、中心命中、实际打开和 Esc 回焦。M01 |
| 4 | PASS | G:240–246 查引导可见、display 和未代填，V:109–140 查播放积压的等待文字与无选票，A:311–330 查隐藏规则。C12 |
| 5 | PASS | U:97–114、R:52–63、D:102–176 查 4 号思考、结束消失、折叠、异常、恢复及静音。C01、C02、B03 |
| 6 | PASS | U:116–189 查 18 秒、选中类、全局规则、狼聊样式、剩余和起点两路计算，H:136–160 查字数。C13、C14 |
| 7 | PASS | U:191–231 查录音后不禁用并二次点击调用 stop。C15。预览的版面另按 AC-2 评估 |
| 8 | FAIL | U:233–332 查结果层与台词按钮，H:162–203 查双层优先。C16、C17。工具栏及拦截自动播放时见 B2 |
| 9 | FAIL | U:334–386、S:94–149 查关菜单、序号与重复跳转，R:106–133、D:269–310 查动效与首帧，高亮原话。H:25–49 查 5 号提问。C03、C09、C18、B04。事件与原话的对应见 B3 |
| 10 | PASS | H:52–112 查默认项、禁用卡和请求体，G:175–196 选屠城后验证 `slaughter-all` 与 `scripted`。Home 取 TERMS。C19 |
| 11 | PASS | A:62、311–340 扫全部 CSS 和弹窗硬编码色，检查焦点、旧类、PhaseClock 与 VoiceStage 调试输出。C20 |
| 12 | PASS，覆盖建议见 N1 | `tests/security/no-hardcoded-terms.test.ts:33–77` 扫术语，A:345–388 扫样式和显式列出的模块。本轮另按相同方法数 14 个变更代码与测试文件，最长 G 398 行，App 394 行。C21、C22 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15,35,45` 的分块、冷启动和零请求断言。M02。相对上个提交和 main 的引擎差异均为空 |
| 14 | PASS | 原版完整命令与额外场景分列，见上表。所有门禁均已实跑 |


### 上轮复核

下列原路径均有修正前后对照，可以关闭 C-363 至 C-367。新增的 C-384 与 C-387 仍影响同一项验收。

| 上轮问题 | 正向实测 | 反向与恢复 |
|---|---|---|
| C-363 展开身份 | 三引擎 360×720，长发言中角色和菜单通过 L 的命中检查。另在 `seed=13` 自己发言、选票已选两态核验角色和目标，打开菜单再按 Esc 回到身份入口，重复 Esc 收起，草稿与选票保留。卡宽 342、342、335px，主区和页面偏移均为 0 | B01、B06、B07 分别检出裁切、展开正文不全和焦点丢失，恢复后 3/3 |
| C-364 待确认时展开记录 | 复用上轮第二天 2 号说“这局我先聊一下轮次。”、3 号播报长句 18 次、EventSource 发 4 号思考的顺序。高 568、640、720 × 有无自曝确认 × 三引擎，18/18 展开后可读，未修改正文判断 | B02 与下述 B08，分别恢复后 3/3 |
| C-365 折叠隐藏实时状态 | 同局收起仍可命中“4 号正在思考”，再静音、注入 error，仍有自动同步提示，done 后消失 | C01、C02 与 B03，恢复 64/64、3/3 |
| C-366 减少动态效果 | `seed=13` 自己发言，reduce 下从公开事件点第 1 天上警，菜单关闭、高亮 #32，三个引擎前六帧均 `[0,0,0,0,0,0]`。D:269–310 还覆盖折叠后再跳 | C03、C09 与 B04，恢复 64/64、3/3 |
| C-367 切频道误报 | D:179–268 同份视图，4 条狼聊上翻后切到 7 条公开记录，无新增按钮。R:64–104 查各自位置、真实新增与尾行变化 | C04、C05、B05，恢复 64/64、3/3 |

B08 的目的在于越过 B02 已检出的初始状态，单独回退上轮待确认时的可读性。用下文相同的临时用例路径，只留原 C-364 操作，`pnpm test:e2e tests/e2e/r532-7afd-browsers.spec.ts` 前中后三次，均跑三引擎。首次退出 0、`3 passed (10.8s)`。同 B02 在第 130 行撤短屏思考条规则（`6965318c`），退出 1，三次均在 `C364 readable body` 收到 false，列表高 22.88、22.85、16.45px。单独校验 `B08 RESTORED` 后退出 0、`3 passed (10.5s)`，恢复到 44.44、44.43、38.02px，与首次相同。共 32 次单点注入，31 次按预期变红，C22 已查明漏检。没有注入或环境失败。

### 阻塞项

以下均使用原实现。补充用例只在 `p` 下临时新增 `tests/e2e/r532-7afd-browsers.spec.ts`，每次核对待写位置不存在、写入与撤下前字节一致，撤下后确认不存在。命令为 `pnpm test:e2e tests/e2e/r532-7afd-browsers.spec.ts`，未过滤项目。两批观察分别退出 0、`18 passed (1.0m)` 与 `12 passed (1.3m)`，表示场景走完、下列数据成功采集。第三批把 B1 和 B4 的预期直接写为断言，三引擎共 `6 failed`、`3 passed (52.0s)`、退出 1，失败项分别为 `B1 readable body` 和 `B4 menu & toggle`，三个无降级对照均通过。以下数值按 Chromium、Firefox、WebKit 排列。

#### B1 · C-384 · AC-2 · 手机短屏展开记录，降级标记或首条信息挤掉正文

1. 按 C-364 的连续发言与自曝待确认路径，360×568，1 号存活狼人，第二天发言，2 号说“我先过。”，公开事件再给一条 `DEGRADED`（seat 2、fallbackText 与原话一致、phase DAY_SPEECH、reason timeout）。3 号长发言播报中，4 号思考。点自曝身份但不确认，收起再展开。使用脚本注入视图和流事件，无付费调用。生产端对应 `src/server/llm/degrade.ts:24` 和 `src/server/orchestrator.ts:700–712`。
2. L:45–87 用真实字形、逐层裁切与三点命中检查。列表纵向范围为 427.63–472.06、427.65–472.08、434.11–472.13，唯一实际文字为 419.05–439.05、419.60–439.60、420.02–440.02，顶部被截去 8–14px。相同模型标识、相同文字、仅去掉降级事件，三个 `CHECK1` 均从 `true 1 false` 变为 `false 0 true`（降级、标记数、可读）。640 和 720 高的跟随态也能读。
3. 不带标记时另有相同版面风险。在原 C-364 例中先聚焦记录按 Home 到顶，再进待确认并收起、展开。此时 scrollTop 保持 0，文字从 472.05、471.55、478.02 开始，三者都看不全。跟随末尾时同一例可读。单纯加大容器最小高度或强制滚底都会漏掉一种落点。
4. `src/client/app-helpers.ts:130–164` 关联降级标记，`components/SpeechFeed.tsx:239–244` 将其放在正文后，`styles/phone-discussion.css:180–189,275–310` 使正文独占一行。上一行的身份资料和下一行的标记都可能吃掉阅读空间。按 FR-51、UI-7、C-308 和 AC-2 保留座号、提示以及一整行可命中的正文，在 D 中分别覆盖首条、跟随、折叠后恢复与降级。

#### B2 · C-385 · AC-8 · 播报工具栏或声音被浏览器拦截时，Esc 打开了菜单

用 `installSpeech(page,false)` 保持两条真实组件台词，区域显示 2 号和“还有 1 条”。依次聚焦“下一条”“快进本轮”“自动推进”“静音”，逐次核实焦点，按 Escape，再按一次关掉误开的菜单。三种浏览器共 12 次均 `opened:true`，台词仍为 2 号。改为聚焦台词面按一次，三者均 `surface opened false` 且推进到 3 号。另让替身音频的 play 拒绝并给出 NotAllowedError，出现“点击开启声音”后在台词面按 Escape，三者也都是 `menu true speaker 2号`。

`src/client/components/GalgameStage.tsx:183–212,252–279` 只在台词面处理按键，声音被拦时又提前返回，Esc 继续传给 `App.tsx:180–190` 的菜单监听。U:320–326 只测正常台词面。按 §2.3 和 AC-8，在有当前台词且焦点位于播报区域时统一消费 Escape，复用 `VoiceStage.tsx:258–283` 的单步操作。保留弹窗、菜单优先，空闲态菜单入口、按钮原有回车/空格与防连按约束。补四个按钮及自动播放拦截分支。

#### B3 · C-386 · AC-9 · 遗言事件按钮指向不存在的记录

- 脚本实局 `/?seed=2`，首夜 1 号猎人确认天亮后跳过遗言，POST 200 返回 `LAST_WORDS_SKIPPED #61`。停在开枪前，收起记录，菜单 → 公开事件 → “1 号放弃遗言”。按钮可用，菜单关闭，三引擎均为 `seq:[37,38,39,40,62], highlight:null`。点相邻“首夜遗言”能定位 #40，再点 #61 仍无高亮。选择发表遗言时两次都定位 #61。
- 另用仓库 `sheriffSignupTrace()`、`skipSheriffElection`，由真实 `step` 顺序结算，首位存活村民 7 号说“我坚持刚刚说的。”，其他人跳过。除本人弃票外全票放逐 7 号，遗言再说同一句。`project` 后确有 `SPEECH #35` 和 `LAST_WORDS #57`，三引擎均只渲染 #35。点 #57 关菜单无高亮，点 #54 被放逐能定位 #35。更早的 #33 放弃遗言尚无此前发言，却也可点且无目标。
- `src/client/components/EventPanel.tsx:42–56,106–124,292–294` 把放弃遗言的序号当作发言。`app-helpers.ts:145–169` 不渲染放弃事件，还把相邻同席同文的两次已提交发言合并。`SpeechFeed.tsx:102–112` 找不到节点就返回，`App.tsx:153–160` 已关菜单。与 RFC-013 AC-4、C-135 一起落实本轮 AC-9。放弃事件复用 anchorFor，优先此前最近发言，保留已有的首条回退，完全无原话时禁用。不同已提交序号分别保留，流式临时文字单独判重。给 U、S 与 `tests/client/last-words.test.tsx:385–397` 补点击后定位和禁用断言。

#### B4 · C-387 · AC-2 · 录音预览把讨论区压到零高

脚本实局 `/?seed=13` 等自己发言，打开语音输入。通过浏览器识别替身持续返回 `isFinal:false` 的中文句子，未提交。360×720 时 15 字正文可读，150 字后 L 的整行判断已经失败，240 字时展开控件中心无法命中，290 字预览高 332px，三引擎 main 高度都为 0，菜单与记录按钮均点不到。360×568 时 150 字即只余 15、15、9px，两个按钮均未命中。另从空白草稿直接录音，先收起记录再给预览，三者同样失败，原始样本 `CHECK4 chromium [[0,false,false],[15,false,false]]`。清掉预览后可正常点击停止、展开和阅读。带草稿时停止也保留原文，AC-7 的停止操作仍然通过。

`src/client/audio/speech-input.ts:160–180` 拼接临时结果，`components/SpeechInput.tsx:128` 和 `VoiceInputButton.tsx:39–60` 全量显示。`styles/controls.css:93–102` 未限定预览高度，`styles/layout.css:5–13` 的顶部和底部自动占满后中间行可缩至零。`tests/e2e/voice-input.spec.ts:97–131` 在预览前切回桌面。按 AC-2、UI-7 限制预览可见高度并保留查阅、停止和草稿，测录音中更新、收起、展开与短屏键鼠命中。

### 非阻塞建议

**N1 · C-388**。A:345–388 的模块清单漏掉 `src/client/use-mobile-identity.ts` 和 `components/SpeechFeed.tsx`。C21 能拦截超长样式，C22 同样超过 400 行却仍绿，额外计数明确检出。原件分别为 39 行和 270 行，AC-12 当前满足。按 TEST-1、STYLE-6 纳入拆出的模块或由目录生成受检清单，确保新增文件有相同约束。

### 反向验证

仅在 `p` 中逐条处理。先将当前文件读入内存并与基线摘要比对，要求待换片段唯一，写入后回读整文件比对。表中给出命中行号和改后 SHA-256 前八位。每条在 finally 确认现值等于注入内容，按字节恢复，再比对原件快照，逐项输出 `RESTORED`。

C 组在前后实跑 `pnpm exec vitest run --project client <文件> --maxWorkers=2`，六个文件 A、R、U、H、P、S 两次均退出 0、`6 passed (6)`、`64 passed (64)`。变异时只传各行断言对应的文件集。以下文件相对 `src/client`，未标目录的 React 组件在 `components/`。

| 探针 | 注入文件、行号、摘要 | 单点回退或破坏 | 预期断言与实跑结果 |
|---|---|---|---|
| C01 | SpeechFeed.tsx:256 `035dec13` | 折叠隐藏思考 | R:56 找不到 4 号正在思考。退出 1，1 failed |
| C02 | SpeechFeed.tsx:262 `c3bd8155` | 折叠隐藏错误 | R:58 找不到正在自动同步最新发言。退出 1，1 failed |
| C03 | SpeechFeed.tsx:111 `e41c105a` | 始终 smooth | R:127 最后一次滚动参数不符。退出 1，1 failed |
| C04 | SpeechFeed.tsx:74 `42fa6324` | 共用两个频道的已读值 | R:70、98 应无新增按钮。退出 1，2 failed |
| C05 | SpeechFeed.tsx:90 `8ebfdaaa` | 记忆位置改为 0 | P:180 期望 72，R:73、102、129 期望 30、84、19。退出 1，4 failed |
| C06 | SpeechFeed.tsx:167 `52407651` | 反转展开时的阅读通知 | R:39 收起时误调用一次。退出 1，1 failed |
| C07 | SpeechFeed.tsx:121 `df81c201` | 切换频道不通知 | R:44 期望 3 次，仅 1 次。退出 1，1 failed |
| C08 | SpeechFeed.tsx:152 `eebefab2` | 看新增不通知 | R:49 期望 4 次，仅 3 次。退出 1，1 failed |
| C09 | SpeechFeed.tsx:84 `92699a5d` | 只看 jump.seq | S:144 第二次跳转缺少 2，R:126 只滚 1 次。退出 1，2 failed |
| C10 | SpeechFeed.tsx:117 `94830faf` | 新尾项一律滚底 | P:180、198、230 丢失阅读位置。退出 1，3 failed |
| C11 | styles/global.css:34 `1363badb` | 昼间正文改白 | A:155 1.0533 < 4.5。退出 1，1 failed |
| C12 | styles/game.css:149 `5199c4f6` | 隐藏 .input__hint | A:320 命中隐藏规则。退出 1，1 failed |
| C13 | NightAction.tsx:230 `a38ea0c1` | 狼票固定 10 秒 | U:135 找不到还剩 18 秒。退出 1，1 failed |
| C14 | NightAction.tsx:100 `e1dee9d9` | 已过准备时间置零 | U:165 找不到 5 秒后可点。退出 1，1 failed |
| C15 | VoiceInputButton.tsx:27 `16e1c282` | 录音中禁用 | U:222 disabled 为 true。退出 1，1 failed |
| C16 | ResultModal.tsx:33 `292ef100` | Esc 只聚焦按钮 | U:241 结果层未关。退出 1，1 failed |
| C17 | GalgameStage.tsx:207 `e2baa103` | 台词面移除 Esc | U:325 仍为第一条语音台词。退出 1，1 failed |
| C18 | PostmortemTurn.tsx:112 `5efe9e98` | 问题前缀用目标 | H:46 1 号代替 5 号。退出 1，1 failed |
| C19 | pages/Home.tsx:46 `0266570c` | 建局固定屠边 | H:107 mode 仍为 slaughter-side。退出 1，1 failed |
| C20 | styles/phone-discussion.css:7 `442f56b2` | 加入 :has() | A:315 命中不兼容选择器。退出 1，1 failed |
| C21 | styles/phone-discussion.css:7 `60f2c047` | 补至 405 行 | A:385 超 400 行。退出 1，1 failed |
| C22 | use-mobile-identity.ts:4 `c7134529` | 补至 404 行 | A:345–388 漏检，额外计数输出 `FAIL >400`。退出 0，16 passed (16) |

B 组前后同跑 `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '手机查看身份和讨论'`，退出 0、`3 passed (13.1s)` 和 `3 passed (12.7s)`。变异仅替换筛选词。B01、B07 用“听长发言能查身份”，B02、B03、B06 用“下一位思考或同步异常”，B04、B05 用“切频道不会误报新增”。M01 前中后均跑 `pnpm test:e2e tests/e2e/game.spec.ts --project=chromium --grep 'AC-3 · 1280'`，M02 跑 `pnpm test:perf`。M01 前后退出 0、`1 passed`，M02 前后退出 0、`3 passed (4.0s)`。下列各次注入均退出 1。

| 探针 | 注入文件、行号、摘要 | 单点回退或破坏 | 预期断言与实跑结果 |
|---|---|---|---|
| B01 | styles/phone-discussion.css:76 `bee41cd0` | 手机身份区宽度退回菜单宽度 | D:24 → L:31，身份文字底端 440.34 超过裁切线 363.89 |
| B02 | styles/phone-discussion.css:130 `6965318c` | 撤销短屏思考条压缩 | D:117 → L:91，“尚未操作，就应能读到正文”收到 false。待确认时的单独实测见 B08 |
| B03 | SpeechFeed.tsx:256 `035dec13` | 收起隐藏思考 | D:137 找不到“4 号正在思考” |
| B04 | SpeechFeed.tsx:111 `e41c105a` | 强制平滑 | D:300 首帧期望 0，实际 335 |
| B05 | SpeechFeed.tsx:74 `42fa6324` | 跨频道共用已读值 | D:260 新增按钮期望 0，实际 1 |
| B06 | App.tsx:329 `825dd62a` | 主动展开不收身份 | D:152 “查身份时主动展开也要能看全正文”收到 false |
| B07 | use-mobile-identity.ts:12 `db24e948` | 不归还身份焦点 | D:29 收到 inactive |
| M01 | styles/layout.css:202 `d63fd241` | 菜单禁用指针命中 | G:309 → L:31 收到 covered |
| M02 | pages/Home.tsx:13 `361169b3` | 首屏添加一次健康检查 | first-paint.spec.ts:78 收到 `/api/health`，另 2 项通过 |

### 五维结论与边界

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | 14 项中 AC-2、8、9 未满足，B1–B4 所列组合均可复现。按现有约束补齐，不转为后续美术调整。其余行为没有发现新接口或越界功能 |
| 规则合规 | NEEDS WORK | UI-7 的可读性和 A11Y 键盘路径受 B1、B2、B4 影响。未改规则状态机、事件和投影接口，B3 的合法输入未触发拒绝。无新 RULES §6 待裁决分支。按 ARCH-1、ARCH-11 保持引擎边界，在客户端修正 |
| 安全 | PASS | App:87、197–202 取已处理视图，app-helpers:145、197–198 分开公开与本人可见狼聊，SpeechFeed:240 使用文本渲染。实跑无狼聊跨栏及新增敏感输出。无新账号鉴权、输入接口、模型调用或复盘推理提取路径。保留 FR-9、SEC-5、SEC-8 与 AI-5 的投影和结构化 reason 约束 |
| 性能 | PASS | 冷启动和 M02 表明首屏零接口有实际检查。SpeechFeed:86–99 在列表变化后断开 ResizeObserver，App:197–202 缓存计算，未新增逐条网络读取。保留冷启动和首屏请求双检查 |
| 可维护性 | NEEDS WORK | 现有读取、焦点和动效测试能拦截原退化。B3 的事件与发言各自构造序号，建议复用同一份已提交发言锚点。B1–B4 补常设断言，N1 补文件清单 |

- **未验证**。真实手机、实体麦克风、真人听感、原生 Safari 与 Edge、辅助技术和真实付费模型、云端合成。浏览器证据来自 Playwright 和脚本局，识别预览、拒绝播放、思考和降级等边界使用受控输入。未据此宣称真机或付费服务通过。
- **N/A**。本次是浏览器回合制游戏 UI，未改引擎、持久化、服务器、鉴权和部署。没有独立新增的规则自对局、存档迁移、负载或账号验收，脚本自对局与引擎覆盖随 meta 执行。原生商店、手柄、实时帧率、SEO、离线安装不在本次范围。

### 版本复核与收尾

按 SUBAGENT-REVIEW §3 的双副本条款省去第二次全量。先在 `f` 完成全部门禁且未在该处做变异，`p` 各组前后均通过，B1、B4 追加反例与 C22 的已知漏检单列。收尾三处再次输出 `3 WAY MATCH`，同一 HEAD、索引、736 项路径及摘要、依赖锁，`git status --short --untracked-files=all` 为空。未改全量断言，未用补测覆盖失败结果。

端口已释放。按 `git status --porcelain --untracked-files=all --ignored` 和实际目录核实依赖、两处各 98 项构建产物、脚本局、测试结果及全量覆盖率。含空格的依赖夹具由 Git 加引号，按不转义的路径复核归属后，两次 `git worktree remove` 均退出 0 且已解除登记。Windows 各余唯一真实子目录 node_modules，逐项核实各 354 个目录、675 个只指向各自依赖树的目录联接，文件数 0。分别将残余目录整体移入回收站，确认原位置。复核原件 `ORIGINAL MATCH` 后，核验并回收独占缓存、自对局临时输出与清单，回收站原位置相符，原路径均已消失。无提交、推送或合并。

## Round 6 -- 2026-12-22

**Changes requested · High**。待审版本 `83e07e6d` 的仓库全量门禁通过，上轮 C-384 至 C-388 有双向证据可关闭。新增阻塞 C-407，按 Esc 从记录进入菜单，或在矮横屏点击菜单后定位，原话已高亮却留在视野外，违反 AC-9。另有 C-408 的声音按钮提示建议。

### 基线与范围

独立上下文，未参与实现。原工作树 `C:\Users\10713\AppData\Local\Temp\howl-r32-read-c83e`，分支 `codex/rfc-032-readable-discussion`，入口为 `Implemented`。RFC 抬头和索引 §3 的直接前置 012、016、025、026 一致，§2 均为 `Reviewed`。按 PRD 的 game + web app，核对 FR-7、9、18、51、54、D63 至 D65、F66 及相关功能、RULES、测试计划、实现备注与历次评审。按 C-308 实测正文、祖先裁切和点击，按 C-310 验证开始前零接口及角色图请求，按 C-366 处理减弱动效。按 013 AC-4 和 C-135 对照事件与最近发言的不同序号。

窄复核覆盖第 5 轮 C-384 至 C-388。完整对照 `3d54cae78a5f4466617d59038b1930479d9b8416` 至 `227a09428e8599d082db39cbb030162cec4e3a53` 的 41 个文件，再到待审 `83e07e6d39ce3fab5d6ccd6fcf15c93091141199` 的 27 个文件。后段 10 个客户端、4 个组件测试、9 个浏览器测试和 4 份文档与最新 Files Changed 一致，含上轮评审记录。合计 56 个文件，含 23 个客户端文件、23 个测试文件和 10 份文档。共同路径包括身份、焦点和菜单、记录首尾与中段、频道切换、补位与结算提示、语音、同文发言及归票、遗言、投票、录音草稿和本人操作。反查 033、035、036 的舞台、语音交接及历史契约，新增交接功能不计为本轮交付。

按 SUBAGENT-REVIEW §3 在 `C:\Users\10713\AppData\Local\Temp\hr326-b7e5` 下用 `git worktree add --detach` 建 `f` 全量、`p` 反证。原件和两份副本均为上述 HEAD，`git status --short --untracked-files=all` 为空，未应用补丁。三处 `git ls-files --stage -z` 的 SHA-256 为 `9f0d312ad443d89746588096455afe893c2291412cfad223b01278253b8dc0c4`。按 `git ls-files -z` 顺序对紧凑 JSON 的 751 对路径与文件 SHA-256 再取 SHA-256 为 `fa3aedd607194319d64a8fccd91fe049340bd9d07d0112ac4237b662aadba745`，锁文件 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。

Windows，Node `v22.24.0`，pnpm `10.33.0`，Playwright `1.65.1`，Python `3.12.16`，FFmpeg 和 ffprobe `9.0.2`。两份副本分别安装锁定依赖和构建。可写临时目录、缓存分别位于 `tf`、`tp` 和各自工作树。构建产物、测试输出、覆盖率和脚本局分开。E2E_PORT、PERF_PORT 依次用 49300、49301 与 49302、49303。完整测试、固定端口和系统朗读与其他任务错开。未改全量配置、超时与断言，服务使用仓库的脚本 AI。

### 独立实跑

关键输出如下。除命令明确标注外无筛选。Node 的代理实验警告与 Playwright 的颜色环境警告均未导致命令失败。

| 命令 | 退出码 | 关键输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 均 0 | `resolved 281, reused 281, downloaded 0, added 281, done` |
| `pnpm exec vitest run --project client … --maxWorkers=2`，完整命令见下文 C 组 | 0 | 实传 8 个展开路径，`Test Files  8 passed (8)`，`Tests  68 passed (68)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 0、0、0 | 三份 tsconfig 的 `tsc --noEmit`、`eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`、`Tests  1642 passed (1642)`、`75.66s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`74.83s` |
| meta 生成的 `coverage/coverage-summary.json` | 0 | 行 1129/1165，96.9%。分支 890/996，89.35%。均达到 TEST-2 |
| `pnpm build` | 0 | `index-ChtnDyeG.css 76.75 kB │ gzip: 14.41 kB`、`App-CvZ7DKtm.js 222.10 kB`、`dist/server/index.js 368.56 kB`，`built in 198ms`、`built in 74ms` |
| `pnpm test:perf` | 0 | `3 passed (3.8s)`。五次冷启动用例耗时 866ms，断言每次传输 > 50,000 B、中位数 ≤ 2 秒、首页零接口及角色图、客户端包不含模型调用代码 |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 0、0 | `OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。14 条多 RFC 拆分和 F45 延后 |
| `git diff --check 3d54cae..HEAD`、`git diff --check 227a094..HEAD`、`git diff --exit-code 3d54cae HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 均 0 | 空输出，main 在核对时为 `96977c1` |
| 下文浏览器定向组 | 0 | `8 passed (18.7s)` |
| `pnpm test:e2e --list`、`pnpm test:e2e` | 0、0 | `153 tests in 9 files`，`153 passed (9.5m)`。Chromium 73、Firefox 40、WebKit 40，主路径依次 43.1s、49.1s、18.0s，未跳过、未重试 |

定向组命令为 `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '口述三百字|时，台词和四个按钮|短屏展开时降级|下一位思考或同步异常|发言和遗言同文|查当前或队列原话|切频道不会误报新增'`，每次通过 Playwright webServer 重建后启动。全量 f 通过后，以下追加用例和反向验证只在 p 运行。

### 逐项验收与回归断言

下表文件简称相对 `tests/client` 和 `tests/e2e`，省略测试文件扩展名。每行均据本轮实跑和具体断言判定。测试计划 AC-13、14 中的旧用例数和耗时按同节后文作为历史样本。

| AC | 结论 | 行为退化时的检查 |
|---|---|---|
| 1 | PASS | `ux-fixes:80–95` 查昼夜根和容器。`a11y:113–157,197–279` 查两个主题的边框、正文和次要色、三种背景、渐变与半透明合成对比度 ≥ 4.5 |
| 2 | PASS | `game.spec:201–290` 查同局发言和投票态的自然布局、横滚、可滚容器和滚动量。`readable-history:4–130` 对完整字形取视口与祖先交集并检查三点命中，点菜单、展开、滚轮和 End。`mobile-reading:70–226` 查身份、思考、短句、首尾和自曝。`reading-keys`、`reading-position`、`channel-history:116–147` 查跨尺寸、分频道新增及原字，`recording-layout:56–192` 查口述中能读、能停止和保留草稿。C-384、387 原路径见下。 |
| 3 | PASS | `game.spec:293–328`、`readable-history:4–43` 查 1280×800、1100×800 自然位置的菜单边界、中心命中、实点及 Esc 还焦 |
| 4 | PASS | `game.spec:240–246`、`voice.spec:106–140` 分别查提示可见、非隐藏及草稿初值为空、等待语音时无可点选票。`a11y:282–301` 拦隐藏提示规则 |
| 5 | PASS | `ux-fixes:97–114`、`reading-state:52–63`、`mobile-reading:149–225` 查 4 号思考、收起后提示、同步异常与恢复、done 后移除 |
| 6 | PASS | `ux-fixes:116–189` 查传入 18 秒时的倒计时、选中类及 CSS、狼聊样式、剩余 75 秒时仍等 5 秒、已过去 35 秒时可准备。`ux-fixes-home:136–160` 查字数。计时实现见 `NightAction:97–104,230` |
| 7 | PASS | `ux-fixes:191–231` 查录音按钮未禁用且二次点击调用停止。`recording-layout:65–140,143–192` 与 `voice-input.spec` 查草稿、识别结果、停止与失败均不误提交 |
| 8 | PASS | `ux-fixes:233–343` 查结果弹窗、输入法选字和连发，`ux-fixes-home:162–203` 查双层优先级。`playback-keys:95–153` 查普通及受阻的台词和四个按钮，连发不多跳、旧回调不能解除当前拦截、菜单开关及末句焦点 |
| 9 | FAIL | `ux-fixes:345–399` 查关菜单和目标序号，`ux-fixes-home:25–49` 查提问者，`spectator:94–149`、`reading-state:106–133` 查重复点击、减弱动效。`event-panel`、`speech-lines:59–124`、`record-jumps:15–101` 和 `sheriff-lines` 查空历史禁用、同文与补位、跳过、票型、当前句和未播句。现有用例未覆盖 C-407 的两种开窗起点和实际目标裁切。 |
| 10 | PASS | `ux-fixes-home:52–112` 查默认、禁用卡及请求。`game.spec:180–196` 选择屠城后请求含 slaughter-all 和 scripted。文案见 `pages/Home.tsx:206–220` 的 TERMS |
| 11 | PASS | `a11y:32–51,281–314` 查 CSS 禁用项、焦点、提示、弹窗色值、死样式和 PhaseClock、VoiceStage 日志 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–77` 查术语。 `a11y:316–329` 递归查全部客户端模块与 CSS。另按换行独立计数 46 个改动源码与测试文件，最高 `ux-fixes.test.tsx` 400 行、`event-panel.test.tsx` 399 行、`stage.css` 394 行 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15,35,45–93` 的分包、请求、冷载入预算。对比上轮与 main 的引擎差异均为空 |
| 14 | PASS | 上表全量门禁及独立核对。定向用例和临时观察未计入全量 |

### 上轮问题的双向复核

以下临时观察用例均在 p 中向原本不存在的 `tests/e2e/hr326-b7e5-browsers.spec.ts` 独占写入，每组运行 `pnpm test:e2e tests/e2e/hr326-b7e5-browsers.spec.ts`，无过滤，涵盖三个引擎。运行前、后核对 SHA-256 和内容一致，逐次撤下此文件并检查空状态。前缀 `fb6fde632ad3` 的原路径组退出 0，`24 passed (2.0m)`。独立复现的测量按 Chromium、Firefox、WebKit 排列，反向验证编号见下节。

- **C-384**。复用 `activeSpeech` 的第 2 天 1 号狼人，2 号说带降级标记的“我先过。”或原未标记段落，3 号播长句，4 号思考。360×568、640、720 各按 End 或 Home，再开自曝确认，收起并以回车展开。36 次均看得到完整目标行，标记、实时提示、菜单中心可命中，读首行时 scrollTop 为 0。568 高时 `[clientHeight,scrollTop,scrollHeight]` 分别为 `[72,0,72]`、`[72,0,72]`、`[66,0,66]`，均取消且无操作请求。另固定同一短句、仅变更有无降级标记，从末尾再展开，`992838d7cd75` 退出 0，`6 passed (14.7s)`。反向 B17–18、D3–4。
- **C-385**。另把受控播报首批固定为两句，先见 2 号及“还有 1 条”。两句组 `c68d3b799ddd` 退出 0，`6 passed (28.6s)`。每个入口重新开局，分别在台词面和四按钮重复 keydown 再松开，正常和首播拒绝 `NotAllowedError` 各 15 次均只进 3 号，无菜单和动作请求。六句组相同 30 次，余 4 条。反向 C1 至 C3、B3 至 B5。
- **C-386**。脚本局 `/?seed=2` 1 号猎人，跳过与发表两支的遗言 POST 各一次、均 200。等待“不开枪”，收起后分别点本人、首夜、本人。三端 `LAST_WORDS_SKIPPED #61` 定位 `[40,40,40]`，`LAST_WORDS #61` 定位 `[61,40,61]`。默认 `sheriffSignupTrace()`、无人上警，首位存活村民 7 号与他人按真实 `step` 发言和投票，7 号两次同文。本人 `project` 的 #35、#57 均渲染，点遗言、放逐和 6 号 #33 放弃遗言，分别命中 #57、#35、#35。菜单均关闭，以目标自身文字在视口及祖先的裁切交集和三点命中为准。另核对 §8.182 关联实例。种子 13，1 号、屠边、离线演示，在本人回合提交“我先听警长归票。”并弃权。按 012 第 24 轮输入用 49304 回环端口的真实 `buildApp`、`GameLoop`、内存仓、总线和通道包装脚本决定，仅使 4 号普通和归票均为“我先过。”，4 号弃权、其余 AI 投 4，遗言跳过。取该局出现跳过后的本人投影逐次重载。360×720 普通动效、1366×768 减少动效，从狼队或公开频道进菜单点放弃遗言、票型和放逐。三端均为 `[63,65] 76 81 [ 'SPEECH', 'VOTE' ]`，共 36 次均命中 #65，仅本人发言、弃权各一次，无页面异常。 反向 C4、C5、B13、B14。
- **C-387**。脚本局 `/?seed=13` 等到本人发言，分别保留“原草稿。”并展开、空稿先折叠。录音中的临时中文预览从 15、150、240 增至 290 字。360×720 时末次预览高 52px，主区 265、265、262px。360×568 测至 150 字，预览高 24px，主区 178、178、171px。菜单、记录入口、预览和停止命中，展开后读到整行，停止保留原稿，无提交。反向 B8 至 B12。
- **C-388**。原有漏检的两个模块及样式均由递归检查覆盖，C6 至 C8 分别超过 400 行时失败。独立计数见 AC-12。

补记关联实例的夹具排查。前三组各退出 1、`3 failed`，都未走到跳转断言。原脚本 AI 组 `69c17ba3b126` 未按指定方式投票跳过，等待 4 号跳过得到 `undefined`，Chrome 实际放逐 3 号。临时服务组 `74105dcb8b7a` 的通道构造漏传总线，`reading 'publish'`，无法进本人回合。补入同一总线后 `c2d0f0441bb2` 已得 #81，第二夜重开默认在狼队频道，直接查公开文本得到 `element(s) not found`。明确分开选择两频道后 `63cabe02d1c9` 退出 0，`3 passed (1.2m)`。未改仓库测试或产品实现。

### 反向验证

仅在 p 操作。逐个文件以当前字节备份，和 `git show HEAD:<路径>` 一致才注入。每次只替换唯一命中片段或只追加空行，回读整文件核验已变，再单独实跑。finally 重读仍与注入内容一致才恢复备份，恢复后比对 SHA-256。下表为命中行和 SHA-256 前八位，箭头左侧是原值，右侧是注入值。每行 `RESTORED` 均精确回到左值。源码相对 `src/client`，组件省略 `components/`。表内退出码为定向测试的原始结果。含补测共 33 次注入，26 次出现预期断言失败，7 次仍通过，均已查明原因。

- C1 至 C8。变异前后 `pnpm exec vitest run --project client tests/client/a11y.test.tsx tests/client/a11y-status.test.tsx tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/action-keys.test.tsx tests/client/speech-lines.test.ts tests/client/reading-state.test.tsx --maxWorkers=2` 各退出 0，均 8 文件 68 项通过，5.92s、5.44s。变异时同命令只传表末的测试文件，C1–3 用 ux-fixes，C4–5 用 event-panel，C6–8 用 a11y。
- B1 至 B15。前后均跑上文浏览器定向组，均退出 0，`8 passed (19.1s)`、`8 passed (20.2s)`。变异时只传最后一栏开头的单个 grep 子串。B16–17 另以 `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '短屏展开时降级|下一位思考或同步异常'` 作前后对照，均退出 0，`2 passed (9.5s)`、`2 passed (11.0s)`。B16 用第一子串，B17 用两个。B18 另以前一子串在变异前后各跑一次，退出 0，`1 passed (5.8s)`、`1 passed (5.6s)`。

| 编号 | 注入位置及变化 | 原值 → 注入 | 退出码 | 用例或断言 |
|---|---|---|---|---|
| C1 | `GalgameStage.tsx:252` 只让台词面接管 Esc | `a5fd0c22 → c45c8e6b` | 1 | ux-fixes:327，4 处菜单应为空却出现 section |
| C2 | `GalgameStage.tsx:261` 忽略键盘 repeat | `a5fd0c22 → 99749472` | 1 | ux-fixes:331，5 处多跳一句后找不到当前发言 |
| C3 | `GalgameStage.tsx:259` 忽略 isComposing | `a5fd0c22 → 9cee28e4` | 1 | ux-fixes:326，5 处输入法中从第一句跳到第二句 |
| C4 | `EventPanel.tsx:118` 把放弃遗言本身当锚点 | `e5efb1eb → 0c417f70` | 1 | event-panel:359，无发言时 disabled 由 true 变 false |
| C5 | `app-helpers.ts:148` 相邻同席同文合并 | `89afbe85 → 01b5d7d2` | 1 | event-panel:378，应有 4、7 两条却只剩 4 |
| C6 | `use-mobile-identity.ts:39` 补空行到 404 | `e87004bb → 4a5c9dad` | 1 | a11y:326，404 > 400 |
| C7 | `SpeechFeed.tsx:338` 补空行到 404 | `93369e64 → ac24203c` | 1 | a11y:326，404 > 400 |
| C8 | `styles/phone-discussion.css:377` 补空行到 405 | `c58c35a1 → 0e0b54e9` | 1 | a11y:326，405 > 400 |
| B1 | `styles/compact-history.css:82` 停用 ≤6rem 历史紧凑布局 | `a251272f → b57e3646` | 0 | 短屏展开时降级，仍绿，见 D1 |
| B2 | `styles/short-table.css:2` 停用 ≤455px 牌桌布局 | `00afb318 → 7b3079a4` | 0 | 下一位思考或同步异常，仍绿，见 D2 |
| B3 | `GalgameStage.tsx:252` 受阻时不拦截 Esc | `a5fd0c22 → 05d0aab6` | 1 | 浏览器拦截自动播放时，playback-keys:118，菜单数 0 → 1 |
| B4 | `VoiceStage.tsx:294` 去掉旧音频成功回调检查 | `4da7aff7 → 58ba2ca3` | 1 | 浏览器拦截自动播放时，playback-keys:132，当前句拦截被解除 |
| B5 | `VoiceStage.tsx:299` 去掉旧音频失败回调检查 | `4da7aff7 → 05766e60` | 1 | 浏览器拦截自动播放时，playback-keys:132，当前句拦截被解除 |
| B6 | `GameStageColumn.tsx:66` 不加入主动查阅的未播原话 | `35722253 → 26e325af` | 1 | 查当前或队列原话，record-jumps:87，找不到 #7 |
| B7 | `SpeechFeed.tsx:116` 内容放得下也停止跟随 | `93369e64 → 0cf69f07` | 1 | 查当前或队列原话，record-jumps:96，快进后尾句不可读 |
| B8 | `styles/controls.css:107` 去掉预览限高 | `abace4ed → e776eac8` | 1 | 口述三百字，recording-layout:18,68，预览底部 730.86 超过 710.89 |
| B9 | `styles/phone-discussion.css:228` 恢复固定 144px | `c58c35a1 → f67ef5ab` | 1 | 口述三百字，recording-layout:94，列表底部多出 9px |
| B10 | `VoiceInputButton.tsx:76` 不归还预览焦点 | `f2800f28 → 5094a3df` | 1 | 口述三百字，action-keys:225，期待 focused 得到 inactive |
| B11 | `VoiceInputButton.tsx:67` 取消预览尺寸观察 | `f2800f28 → 605dc0b9` | 1 | 口述三百字，recording-layout:51，滚动差 119 应小于 2 |
| B12 | `GameFooter.tsx:350` 底栏忽略预览 | `3b670182 → de2033ce` | 1 | 口述三百字，action-keys:234，焦点圈存在、reachable 为 false |
| B13 | `EventPanel.tsx:118` 放弃遗言仍用原序号 | `e5efb1eb → 0c417f70` | 1 | 发言和遗言同文，record-jumps:65，应定位 #35，元素不存在 |
| B14 | `app-helpers.ts:148` 相邻同席同文合并 | `89afbe85 → 01b5d7d2` | 1 | 发言和遗言同文，record-jumps:56，预期两条同文却只有一条 |
| B15 | `GameStageColumn.tsx:89` 当前句定位到末尾 | `35722253 → 10bc638d` | 1 | 查当前或队列原话，record-jumps:83，scrollTop 应归 0 却为 162 |
| B16 | `styles/phone-discussion.css:153` 撤回查身份时的两列布局 | `c58c35a1 → ddb149a4` | 0 | 短屏展开时降级，仍绿，见 D6 |
| B17 | `styles/global.css:13` 撤回短屏两份样式的相邻导入块 | `f5fcb191 → e57d38de` | 1 | 两条短屏用例均失败，mobile-reading:131 座号被裁，:147 首行不可读 |
| B18 | `styles/compact-history.css:82` 恢复旧 44px 高度和正文顺序 | `a251272f → d0b92411` | 1 | 短屏展开时降级，mobile-reading:130，带标记末行不可读 |

#### 短屏与口述的附加反证

B1、B2、B16 单独撤回均未令用例失败。为分清测试盲点与仍有效的布局，在 p 用同样的字节备份、命中与恢复检查，另加临时断言和实测。各组独占添加上文临时测试文件，检查 SHA-256 后撤下。使用 `pnpm test:e2e tests/e2e/hr326-b7e5-browsers.spec.ts --project=chromium`，变异时 D1–4、D6 加 `--grep 'Original 384'`，D5、D7 加 `--grep 'Original 387'`。前后不筛选。D1–5 组 `051b11322bad` 前后退出 0，`3 passed (15.8s)`、`3 passed (16.7s)`。

- D1、D2 分别重复 B1、B2，注入与恢复摘要同表。分别退出 0，`2 passed (6.4s)`、`2 passed (6.3s)`。常态列表 72px。D1 改后面板仍是 grid、行变 flex、列表仍有 72px。D2 面板变 flex、行仍 grid，列表 44px，带标记字形 y=436.86–456.86，完整落在 427.63–472.06。两处各自可保住正文，不能拿仍绿当反证。
- D3 同 B17，退出 1，一红一绿。面板与行都变 flex，44px、Home 时正文始于 y=472.05，列表止于 472.06，读不到首行。末条虽能读但 B17 同时发现座号越界。D4 同 B18，在 `compact-history.css:82` 一处还原短屏 44px、正文默认顺序并停用紧凑 grid，退出 1，两项均失败。带标记时正文 y=393.80–413.80，上缘被 399.80 截断。无标记时 Home 的首行亦不完整。恢复后两者通过。
- D6 同 B16，`c7b1e22e78f4` 组 前后退出 0，`1 passed (4.0s)`、`1 passed (4.7s)`，变异退出 0，`1 passed (5.0s)`。撤回后面板 flex、行仍 grid，身份展开时虽从 75 缩至 46px，首尾字形 y=609.59–629.59 完整处于 y=600.36–645.94，三处标记与提示均可达。没有把仍绿的单项当成已重现旧问题。
- D5 同 B8，退出 0，`1 passed (13.4s)`。仅撤预览限高会令预览本身被底栏裁切，B8 已检出。脚本局 290 字时为 `[311,132,true,true,true]`，对应预览高、主区高、菜单、记录键和正文。前置 `layout.css:8,225–246` 仍保留 132px 主区和可滚底栏。D7 在 `controls.css:104` 的预览样式块一处复原旧版的预览及其布局条件，即不限高、主区最小值 0、底栏允许溢出和子项可缩小。组 `411ea03b5488` 前后均退出 0，`1 passed (13.5s)`、`1 passed (13.2s)`。注入 `abace4ed → 9d2ce51f` 后退出 1，`DIRECT387 [332,0,false,false,false]`。恢复校验 `abace4ed`，前后均 `[52,265,true,true,true]`。

### 新增阻塞项 C-407 · AC-9 · 关菜单后高亮在视野外

**玩家影响**。点一条公开事件，菜单消失，画面却仍停在刚才的发言或舞台。原话即使带了高亮也看不到，玩家得自己翻找。按 032 AC-9、013 AC-4、UI-7 和 C-308，定位要检查目标文字在视口与各裁切祖先的交集。C-386 的目标序号已修好，这次是滚动和焦点交接。

**实测与对照**。先以原有 `playBatch` 扩测当前与队列、切换尺寸、焦点和音频重试。观察组 `6a8db5915f6c` 退出 0，`9 passed (1.6m)`。360×720、360×568、568×320、720×360、360×320、1024×600、1280×800 下，折叠记录、当前 2 号时定位队列 #7 以及查当前句，各自核对序号、位置和正文。两种动效下这 42 组均可见。推进至 5 号，从列表、折叠按钮或菜单按钮按 Esc 再定位队列，三端在三档矮窗口均发现由菜单按钮进入时目标不可读。观察组退出码只代表采集成功，以下继续用引擎实局确认。

1. 在 `sheriffSignupTrace({seed:13})`、`skipSheriffElection` 后，按 `currentSpeaker` 让 3 至 7 号依次 `step` 发言，核对无人被拒。3 号“第一句短话。”，4 号“第二句要把上轮的发言和投票一起想一想。”重复 5 次，5 号“第三句。”，6 号“现在正在听六号说话。”重复 14 次，7 号“最后一句。”。用 `project({observer:1,pending:null,…})` 依次提供 5 号说完和 7 号说完的本人视图，按 `installSpeech(page,false)` 保留 6 号 #38 正播、余 1 条，列表 #35–37。在记录中按 End，点菜单或聚焦菜单回车，公开事件点“2 号放弃遗言”，菜单关闭，#35 高亮。
2. 568×320、720×360 下，减少动效时三端都读不到 #35。以 Chromium 为例，568×320 主区 y=101–268、scrollTop 0，列表 y=352–430，字形 y=362–382。720×360 主区 y=94–308，字形 y=409–429。改为从列表按 Esc 打开，前者主区 scrollTop 167、字形 y=195–215，有完整命中。常规动画时这两档从菜单入口定位，Firefox 成功，Chromium、WebKit 失败。
3. 保持列表焦点，按 Esc 开菜单，再点相同事件。360×720 常规动画下 Chromium 列表 y=542–646、scrollTop 225，文字 y=362–382。WebKit 列表 y=549–646、scrollTop 254，文字 y=339–359。两者在 360×568、1280×800 和上述矮横屏也失败。Firefox 成功。竖屏和桌面从菜单按钮打开能成功，减少动效时从列表进入也成功。
4. 记录组 `d6243ab20a09` 退出 0，`3 passed (1.1m)`，三端各 5 尺寸 × 2 动效 × 3 入口，共 90 次均检查 #35，测量 30 次正文不可读，分布为 13、4、13。首次未命中时减少动效再等 280ms，普通动画再等 720ms。另用新局做严格断言，`bb964578f6fb` 退出 1，`5 failed, 1 passed (1.2m)`。下列是实际行为失败，未计入仓库原有用例。
   - 横屏 568×320、减少动效，未动过列表，直接点可见的菜单，再选 2 号放弃遗言。三端在首帧和 1400ms 后均失败，原始输出 `FRESHH chromium false false`。WebKit 的菜单键收到焦点时主区已滚至 173，稍后回到 0，字形 y=369–389 落在 y=108–268 之外。从列表 Esc 进入改点 2 号出局，同一个 #35 均可见，#38 仍在播，无操作请求。
   - 更短的实局复现，无视图替换。360×720，普通动效，`installSpeech(page,true)`，打开 `/?seed=13`，`waitForMyTurn` 后在本人发言框输入草稿。聚焦 `.feed__list` 按 End，再按 Esc 打开菜单，点公开事件中含“上警：”的按钮。菜单关闭，焦点回到列表，语句 #32 高亮。1600ms 后 `LIVEN chromium 32 false`，列表 y=248–487、scrollTop 376、字形 y=−91 至 −71。WebKit 也失败，列表 y=251–487、scrollTop 378、字形 y=−90 至 −70。Firefox 成功。改减少动效、从输入框 Esc 进入或点菜单按钮进入三端均能成功。再试普通动效、列表 Esc，前述两端仍失败。草稿保留，提交数为零。

**代码与建议**。`App.tsx:153–160` 同次关菜单并设置跳转。列表在 `components/SpeechFeed.tsx:108–121` 布局阶段对目标 `scrollIntoView`，随后 `components/GameMenu.tsx:43–49` 与 `board-focus.ts:12` 对原入口 `focus()`。还焦能拉回主区或打断列表平滑滚动。当前台词已有单独的菜单还焦后定位（`GameStageColumn.tsx:79–94`），历史目标也应协调还焦和定位。建议把普通关窗和主动查阅分开，保留 Esc 关窗还焦，查阅时让实际可见列表获得合适焦点并完成内外层定位。减少动效时首帧应可读，正常动效结束后核对目标本身、草稿、队列、无误提交。补齐 `record-jumps.ts` 以外的列表 Esc 开菜单和需要滚动外层的横屏路径。

### 非阻塞建议 C-408 · 失败回退后的声音按钮

在上面的 9 项观察组里，用 `playback-keys.ts` 现成音频替身，首播拒绝 `NotAllowedError`，用户开启后仍停留在本句，让重试拒绝 `NotSupportedError`，不派发原生 error。5.3 秒后三端均 `retry … 2 0 下一条 [ 'played', 'playing', 'playing' ]`，即系统语音计数仍为 0，手动下一条能进 #3。这一替身不模拟媒体解码事件，不能据此断言浏览器会永久等待。

另跑 `865272be9071`，退出 0，`3 passed (13.6s)`。只控制首次拒绝，保留浏览器原生 Audio 处理无效音频和重试，使用可计数的合成替身。三端均 `2 [ 1, [ 'blocked', 'error' ] ] 点击开启声音`。已经调用浏览器回退，按钮却仍让玩家开启声音。再点后原生重试拒绝 `NotSupportedError`，才显示“下一条”。按 Esc 可到 3 号，未误交操作，故不判 AC-8 失败。见 `VoiceStage.tsx:173–201,215–228,289–303`、`GalgameStage.tsx:268–278,328–335`。按 025、027 的播放回退约定，建议回退时同步清除本句的拦截标志，保证 Promise 和 error 先后到达也只回退一次，并保留旧音频隔离。

### 五维结论和边界

| 维度 | 结论 | 观察和建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-9 的定位在可操作输入和听取长句时均有反例，具体修复和对照见 C-407。其余 13 项有本轮证据。对外事件、动作和视图契约未改 |
| RULES | NEEDS WORK | UI-7 要看实际裁切。建议对菜单来源分别核实定位后的目标字形，补 TEST-1 现有用例缺口。STYLE-6 见 C6 至 C8。规则引擎及 §6 分支无改动，实际投影中未触发新的未裁决路径 |
| 安全 | PASS | `App.tsx:87–94,147–150` 走可见视图，`EventPanel.tsx:43–54` 仅从公开事件找发言，`app-helpers.ts:124–200` 分离私密狼聊。查阅未交牌、不向公开面板补私密词句。保留 SEC-1、SEC-5、SEC-8 与 AI-5 的投影和日志边界，后续修复勿改为读取完整状态或原始模型输出 |
| 性能 | PASS | AC-13、构建与 E2E 通过。`SpeechFeed.tsx:86–106` 监听尺寸改变，主动定位才滚动，不增加后端接口。改定位时保持轮询不夺焦，不要在每次重新渲染都重放跳转 |
| 可维护性 | NEEDS WORK | 递归行数检查和队列比较能发现实质退化。建议 `record-jumps.ts:72–101` 复用真实字形验证，按菜单入口、动效和尺寸覆盖 C-407。受阻回退标签见 C-408 |

- **未验证边界**。本轮适用的仓库检查均已实际执行。测试设备是 Windows 上的 Chrome、Firefox 和 Playwright WebKit，未在物理手机、系统软键盘或真实麦克风上实测。脚本 AI、受控识别和测试媒体不代表付费模型或云声线质量。
- **N/A**。浏览器游戏，无原生安装、应用商店、SDK 发布、数据库迁移或独立服务部署变更。没有引擎或编排改动，未另跑长批量对局压测，自动对局沿用完整测试中的脚本和 meta 检查。未新增认证端点、依赖、上传与推理来源。后续 033、035、036 的额外交付不在本次验收中。

### 输入核验与收尾

核对三处 HEAD、索引、工作树状态及 751 项文件清单和字节摘要，均与入口一致。全量 f 先运行通过，此后没有在 f 做探针。p 的定向组和附加探针均有变异前及恢复后的实跑记录。上文临时行为断言的失败已区分稳定缺陷和夹具输入错误，仓库原有门禁均稳定通过。按 SUBAGENT-REVIEW §3 的双副本规则，未重复全量。

端口 49300–49309 无监听。检查 `git status --porcelain --untracked-files=all --ignored`，两副本各有相同的 51,584 项依赖清单和 98 个字节一致的构建文件，另有 Vite 与 Vitest 缓存、各自的 56 和 30 份测试局输出、测试结果及 f 的覆盖率。未跟踪或受控修改为空。两次普通 `git worktree remove` 退出 0，解除登记。逐份确认残余只有 node_modules 下的 354 个实目录、675 个指向各自依赖树内的目录联接和 0 个文件，整体移入回收站并核实原位置。副本目录与登记均已消失，原件再次核对无变化。工作树外仅本轮脚本、日志、编译缓存和脚本局临时输出，已核验清单且无链接。原树仅追加本轮报告和更新索引，未提交、推送或合并。

## Round 7 -- 2026-12-22

**Changes requested · High**。仓库全部门禁通过。C-407 的原路径已修复，C-408 仍为非阻塞建议。新增阻塞 C-409，当上一句恰在定位动画中播完时，已高亮的原话仍可能被列表上沿完全裁掉。

### 评审输入与范围

独立上下文，未参与实现。原件 `C:\Users\10713\AppData\Local\Temp\howl-r32-read-c83e`，分支 `codex/rfc-032-readable-discussion`。入口 `Implemented`，RFC 抬头与索引 §3 直接前置 012、016、025、026 一致，§2 均为 `Reviewed`。第 6 轮有完整评审和待审提交，故按 REVIEW-PROMPT §2 窄复核。人工探索围绕 C-407 和非阻塞建议 C-408，全部 14 项验收重新取证。

核对 `83e07e6d39ce3fab5d6ccd6fcf15c93091141199..933555fe4a2d9a8d06006a034cc2eaa88e8a248e` 的全部 8 个文件，与最新 Files Changed 一致。只有 `GameMenu.tsx` 和 `SpeechFeed.tsx` 改产品行为。测试改 `browsers.spec.ts` 与 `record-jumps.ts`。文档为 032、测试计划、索引和追加的第 6 轮报告。旧报告原字节完整保留。无依赖、规则、服务端、引擎和共享类型改动。

PRD 的产品类型为 game + web app。核对 FR-7、9、18、51、54，D63 至 D65、F66、F69、RULES、前置与 013、027、033、035、036 的接口和场景。按 C-308 验正文、裁切和命中，C-310 把冷启动请求边界放在点「开始一局」前，C-366 规定减弱动效直接定位。沿用 013 AC-4、C-135 和 C-386 的发言锚点语义。035 的跨阶段交接与 036 的版式另行验收。

### 隔离与命令

原件无已暂存、未暂存或未跟踪文件。用 `git worktree add --detach` 在 `C:\Users\10713\AppData\Local\Temp\hr327-4e93` 下创建全量副本 `f` 和探针副本 `p`，未应用补丁。三处 HEAD 为本轮待审提交，`git ls-files --stage -z` 的 SHA-256 均为 `be6bd1029dc0d698dcd91d0e0c074833c9578cf36fe120343ad5e2ba9a1b1e04`。按 `git ls-files -z` 顺序核对文件存在性，将 751 对路径及原字节 SHA-256 转为紧凑 JSON 后再取 SHA-256，均为 `e6f69e8ec114c06970abd29c848b4271e53589a81f03311b7d7fff94cf1b0fa1`，锁文件 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。

Windows，Node `v22.24.0`、pnpm `10.33.0`、Playwright `1.65.1`、Python `3.12.16`、FFmpeg 与 ffprobe `9.0.2`。两份副本独立安装和构建，沿用相同配置、超时和脚本 AI，临时目录和 Node 编译缓存分别位于 `tf` 与 `tp`，各自生成覆盖率、测试局和构建输出。E2E_PORT、PERF_PORT 分别为 f 的 49300、49301 和 p 的 49302、49303。同机错开完整 Vitest、浏览器和系统朗读。Node 实验性代理警告与 Playwright 颜色变量警告未影响退出码。

| 实跑命令（默认 f，无筛选） | 退出码 | 关键原始输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 均 0 | `resolved 281, reused 281, downloaded 0, added 281, done`，分别 6.8s、7.3s |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx --maxWorkers=2` | 0 | `Test Files  6 passed (6)`，`Tests  66 passed (66)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 0、0、0 | 三个 tsconfig 的 `tsc --noEmit`、`eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`，`Tests  1642 passed (1642)`，`72.00s`。meta `Test Files  9 passed (9)`，`Tests  70 passed (70)`，`74.57s` |
| meta 中的覆盖率及 `coverage/coverage-summary.json` | 0 | 引擎行 1129/1165，96.9%，分支 890/996，89.35%，超过 TEST-2 的 90% 和 85% |
| `pnpm build` | 0 | `index-ChtnDyeG.css 76.75 kB │ gzip: 14.41 kB`，`App-B73pqfpe.js 222.24 kB`，`dist/server/index.js 368.56 kB`，`built in 190ms`、`built in 84ms` |
| `pnpm test:perf` | 0 | `3 passed (3.7s)`，五次冷启动所在用例 `(793ms)`，此数为用例耗时，未单独打印中位数 |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 0、0 | `OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。14 条功能跨 RFC，一条 F45 延后 |
| `git diff --check 83e07e6d HEAD`、`git diff --exit-code 83e07e6d HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 0、0、0 | 空输出，核对时 main 为 `96977c1` |
| `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '翻到末尾后查\|查当前或队列原话\|发言和遗言同文\|切频道不会误报新增\|时，台词和四个按钮'` | 0 | `6 passed (12.2s)` |
| `pnpm test:e2e --list`、`pnpm test:e2e` | 0、0 | `156 tests in 9 files`，`156 passed (9.6m)`。Chrome 74、Firefox 41、WebKit 41。主路径 43.4s、49.1s、17.8s。去除报告器附加的 `@对比度` 标签、时长及测试目录后，实跑名录与列举的项目、文件和顺序完全一致，无跳过或重试。 |

### 逐条验收

以下行号参照待审版本。组件文件位于 `tests/client`，浏览器文件位于 `tests/e2e`，省略测试文件的扩展名。测试计划 AC-13、14 所列旧耗时和数量按同节说明作为历史样本。

| AC | 结论 | 本轮实跑的回归断言 |
|---|---|---|
| 1 | PASS | `ux-fixes:81–93` 断言根节点与牌桌昼夜属性，`a11y:113–157,197–279` 查两套边框、前景与三种底色、渐变及合成背景对比度 ≥ 4.5，禁止降低对比度的选中态组合 |
| 2 | PASS | `game.spec:201–290` 先看同局发言、投票自然位置，再查两层可滚、实际偏移、可见高和零横滚。`readable-history:4–136` 检查完整行、裁切祖先及左中右命中、滚轮与 End。`mobile-reading`、`recording-layout`、`reading-keys`、`reading-position` 覆盖短屏、身份、确认、口述、分频道和中段。`playtest-ui:170–241`、`reading-state:30–132` 查折叠、真实新增和重复跳转 |
| 3 | PASS | `game.spec:293–328`、`readable-history:4–43` 查 1280×800、1100×800 未滚动时菜单完整可见、中心命中、实际打开与 Esc 后原入口获焦 |
| 4 | PASS | `game.spec:235–241` 断言 `#speech-hint` 可见、非隐藏且草稿为空。`a11y:282–301` 禁止隐藏提示样式。`voice.spec:121–139` 断言补听前提示可见，投票与弃权没有开放 |
| 5 | PASS | `ux-fixes:98–112` 核对 4 号思考提示随 thinking 出现、done 消失。`mobile-reading:159–226` 验证播报与思考并行、收起后保留提示、异常后恢复 |
| 6 | PASS | `ux-fixes:117–188` 检查权威 18 秒、排除 10 秒、选中类和全局样式、狼聊输入样式，准备剩余 5 秒和刷新后可用。`ux-fixes-home:136–160` 查输入字数与发后清零 |
| 7 | PASS | `ux-fixes:192–226` 查开始后停止按钮可用、再点只调用一次 stop。`recording-layout` 与 `voice-input.spec` 查长预览、停止、失败、草稿及无自动提交 |
| 8 | PASS | `ux-fixes:234–340`、`ux-fixes-home:162–203` 验证结果优先、选字、按住 Esc 和单步播放。`playback-keys:94–157` 逐次核对台词面和四个工具按钮、正常和受阻、过期回调、末句与普通菜单还焦。C-408 的声音文案另记 |
| 9 | FAIL（C-409） | `ux-fixes:346–395` 查关菜单并定位 #5，`ux-fixes-home:25–47` 查提问前缀为 5 号、排除 1 号。`event-panel:348–367` 查无正文禁用及有前后文取 #7、#5。`spectator:94–153` 查高亮与再次跳转。`record-jumps:16–101,103–223` 查同文、跳过、当前、队列和历史原话以及焦点、实际首字、无误交。详见下文 |
| 10 | PASS | `ux-fixes-home:52–114` 查默认屠边、屠城及禁用卡。`game.spec:180–197` 断言建局体 `slaughter-all` 和 `scripted`。核对 `Home.tsx:18,197–220` 使用 TERMS |
| 11 | PASS | `a11y:32–52,281–314` 检查可见焦点及裸 outline、禁用 :has()、旧色和死样式、结果层硬编码、PhaseClock 与调试输出 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–58` 检查非空术语集、身份和术语硬编码。`a11y:316–330` 对客户端 CSS、TS、TSX 递归查 ≤ 400 行。按同一计数口径，菜单、列表、浏览器入口和跳转测试分别为 183、341、197、224 行 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 查首页入口和全部客户端包边界，冷启动五次均下载 > 50,000 字节，交互中位数 ≤ 2 秒，点开始前零接口、零角色图。引擎差异为空 |
| 14 | PASS | 上表完整命令、退出码和计数，含三引擎端到端、meta 覆盖率和追踪检查 |

### C-407 反向验证

f 完成上述全量后不再用于探针。在 p 先运行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '翻到末尾后查'`，三种引擎均实跑，退出 0，`3 passed (17.4s)`。每条探针独立备份待审文件的原字节，将唯一修改片段还原为 `83e07e6d` 对应内容，核对文件 SHA-256 与 `git diff` 只命中此文件。每次测试后从待审备份恢复并核对完整哈希，随后再做下一条。每次由 webServer 重建。

| 撤回处 | SHA-256 前缀（待审 → 变异 → 恢复） | 同一命令实跑 |
|---|---|---|
| B1 `SpeechFeed.tsx:119–121`，去掉列表主动接焦 | `b8f5806909c0 → 93369e648414 → b8f5806909c0`，仅删 3 行 | 退出 1，`3 failed`。Chrome、WebKit 在 `record-jumps.ts:212` 报 `360×720 必须能读到目标原话`。Firefox 在 `:208` 减弱动效首字检查失败。均为 `Expected: true`、`Received: false` |
| B2 `GameMenu.tsx:47–48`，无条件还焦给原入口 | `900ade18932f → 4d3db179fe8b → 900ade18932f`，删 2 加 1 | 退出 1，`3 failed`。三端在 `record-jumps.ts:208` 断言减弱动效下目标可读时均为 `Expected: true`、`Received: false`。前两处 #35 序号和文案检查已通过 |

全部恢复后同一命令退出 0，`3 passed (16.3s)`。两处单改都能让本轮新增用例因原问题失败。

### 原路径与相邻操作

以下附加检查只在 p 用临时测试文件执行，不改产品。`tests/e2e/hr327-4e93-browsers.spec.ts` 的 SHA-256 前缀为 `909d93b10f9d`。使用 `pnpm test:e2e` 加该文件路径和以下过滤条件，保留默认三个项目。点击前装一次性监听，用 Range 取目标首字，逐层与视口和所有裁切祖先的两个方向相交，再检查 `elementFromPoint`。减弱动效取首次绘制和稳定后两次，普通动效在完成后判断。另查序号、列表焦点和页面滚动。

- `--grep 'R7 fresh|R7 live|R7 arrival'` 退出 1，`2 failed`、`10 passed (1.5m)`。原路径 fresh、live 各 3 项均通过。附加的 arrival 涉及换人时机，两项失败见 C-409。
- `--grep 'R7 matrix|R7 queue|R7 notes|R7 audio'` 退出 0，`18 passed (3.2m)`。两组声音回退为行为采集和 Esc 断言，不能据用例绿灯推断文案已改。

**C-407 原路径关闭**。按第 6 轮的 `sheriffSignupTrace({seed:13})`、`skipSheriffElection` 和 `currentSpeaker`，让 3 至 7 号使用原五段台词逐步发言，均没有 REJECTED。使用 `project` 生成观察者 1 的两份视图，先展示 3 至 5 号，后加入 6、7 号并控制播放。#38 正播，#39 等待，列表中为 #35–37。

- 568×320 减弱动效，未碰列表时直接点菜单再点「2 号放弃遗言」。三端首帧及 1400ms 后均能读 #35，点「2 号出局」也能读到同一条。Chrome 主区 scrollTop 167，首字 y=194.58–214.58，最终裁切区 185.34–262.34。WebKit 主区 173，首字 y=195.69–215.69。都保持 #38 正播，余 1 条，未发动作。
- 360×720 以 `installSpeech(page,true)` 进入 `/?seed=13` 的离线实局，未替换游戏视图。等本人输入框出现，填草稿，在列表按 End、Esc，从公开事件点「上警」。1600ms 后 #32 首字在 Chrome、Firefox、WebKit 分别为 y=285.48–305.48、285.65–305.65、288.11–308.11，均命中。再换减弱动效、输入框 Esc、点击菜单和列表 Esc 后回车确认。三端共 15 次，草稿保留、零动作。普通关菜单还焦给输入框、列表或菜单按钮。
- 保持 #38 正播，按 360×720、360×568、1280×800、568×320、720×360 五档、两种动效、列表 Esc 或菜单点击及回车三种入口，每端 30 次，90/90 可见。另用 `playBatch` 在这五档及 360×320、1024×600 折叠再定位队列 #7、返回当前 #2，42 组均不推进或重复。播到 5 号，在三档矮窗口从列表、折叠按钮或菜单键再次查 #7，54/54 命中。`openChannels` 的 30 组检查覆盖公开与狼队、收起、手机身份、记事板、草稿、普通关闭与还焦，未见私聊或笔记混进公开正文。

### 新阻塞项 C-409 · 播报在平滑跳转中结束，原话停在视野外

玩家听到 6 号说话时想翻看第一条公开发言。点完公开事件，菜单正常关闭，7 号也按顺序开始说。但 6 号在跳转途中说完时，列表停在两个位置中间。3 号原话已经高亮，焦点也在列表，仍需手动往上翻才看得到。违反 032 AC-9、013 AC-4，以及 FR-54、UI-7 的回看要求。C-407 的菜单还焦问题可关闭，这次触发条件是收到上一句的历史记录。

**复现步骤**

1. 360×720，普通动态效果。沿用第 6 轮引擎夹具，`installSpeech(page, false)` 留住正在播放的 #38 和队列中的 #39。列表按 End，在原焦点按 Esc，打开「公开事件」，找到 2 号放弃遗言的跳转按钮。
2. 让按钮点击后 90 毫秒恰好播完 6 号。临时用例在链接上加一次性 click 监听，`setTimeout(() => window.__finishVoice(), 90)`，再真实点击。该方法只触发 `speech-fixture.ts:54–60` 的语音完成回调，没有写入页面滚动、焦点、游戏事件或客户端状态。
3. 确认 7 号 #39 正在播，#38 只回到记录一次。再等 1250 毫秒量 #35 首字。Chrome 和 WebKit 的按钮都命中，列表焦点正确，未发动作。但两端首字均完全落在可视范围上方，中心点命中频道标签。另起新局仅把 90 改为 550 毫秒，三端均看到原话。Firefox 两种时机均可读。

| 引擎 | 90ms 时的列表纵向可见区 | #35 首字纵坐标与列表 scrollTop | 550ms 对照 |
|---|---|---|---|
| Chrome | 438.39–646.39 | 404.81–424.81，78，不可读 | 482.81–502.81，0，可读 |
| WebKit | 445.06–646.06 | 418.97–438.97，70，不可读 | 488.97–508.97，0，可读 |
| Firefox | 438.15–646.15 | 482.05–502.05，0，可读 | 482.05–502.05，0，可读 |

**按实际滚动进度补证**。另一份临时用例 `tests/e2e/hr327-4e93-steps-browsers.spec.ts`（SHA-256 前缀 `5f981fb5cd79`）直接复用 `record-jumps.ts:103–154` 原版 openJumpGame。此时 6、7 号都是长句。点击时记录初始列表 scrollTop 为 s，每帧测得 y，首次满足 `0 < y && y < s - 1` 就触发一次 `__finishVoice()`，不再假定固定动画时长。等 #39 上台和 #38 入列后再等 1100ms，同时检查 #35 的全文 Range 和首字命中。以下各行均独立运行 `pnpm test:e2e tests/e2e/hr327-4e93-steps-browsers.spec.ts`，参数依次为仅供临时夹具使用的 TEST_DELAY_MS、TEST_MOTION、TEST_VIA。-1 表示按上面的实际位置触发。

| 参数 | 退出码 | 实跑结果 |
|---|---|---|
| `-1 normal esc` | 1 | `2 failed, 1 passed (14.2s)`。Chrome 在 23ms 时结束 #38，列表从 473 到 471，切句后停在 725。全文 y=−138.25 至 −118.25，列表 y=542.33 至 646.33。WebKit 在 50ms 结束，停在 299，全文 293.93–313.93，列表 549.02–646.02。Firefox 归零且命中 |
| `-1 normal click` | 1 | `2 failed, 1 passed (13.9s)`。改从菜单按钮进入，Chrome 仍停在 725，WebKit 停在 345，Firefox 成功 |
| `90 normal esc` | 1 | `2 failed, 1 passed (14.4s)`。Chrome、WebKit 列表分别停在 343、123，正文仍在上方。Firefox 成功 |
| `90 reduce esc` | 0 | `3 passed (14.3s)`，首帧和换句后均命中 |
| `775 normal esc` | 0 | `3 passed (15.8s)`，动画结束后换句，三端均归零且命中 |

三组失败都发生在临时用例第 152 行的目标可见断言。每次均检查菜单关闭、列表焦点、零动作和记录入列，没有移走当前焦点或中断播放。

**相关实现与建议**。`GameStageColumn.tsx:59–72` 按正在播的序号决定记录尾部。切换到 #39 时 #38 进入历史。`SpeechFeed.tsx:108–124` 发出平滑滚动前就清空 pendingJump，`:161–180` 将中间滚动位置记作阅读进度。尾行、长度或尺寸变化时 `:87–106` 再调 `feed-position.ts:56–73` 写回列表 scrollTop，未完成的定位可能被打断。现有 `record-jumps.ts:103–223` 固定 #38 播放，无法发现这条交叉路径。

建议在定位有效期间保存目标序号，历史变化或尺寸改变时完成对该序号的定位。用户主动翻读或换频道后应立即结束这次请求，普通轮询和下一句话不得反复拉回。用现有夹具增加一项播放切换回归，等普通动效滚到中途再完成当前句，验目标字形、焦点、队列和零操作。另保留减弱动效首帧、主动移走后不再强拉和普通菜单关闭的对照。

### C-408 仍为非阻塞建议

回退提示随 035 继续核实，032 的此次差异不含声音逻辑。带 `playBatch(page,true)` 的音频替身先拒绝 `NotAllowedError`，点击后再拒绝 `NotSupportedError`，不另发原生 error。5.3 秒后三端均 `2 0 1`，即还在 #2，合成次数 0，有一个「下一条」按钮。替身未模拟原生解码错误，不能据此断言真实浏览器永久不推进。

用相同播放批次，仅拦第一次播放，交给真实 Audio 解码无效测试音频并计数合成替身。三端均先输出 `2 [ 1, [ 'blocked', 'error' ] ] 1`，重试输出 `2 [ 1, [ 'blocked', 'error', 'NotSupportedError' ] ] 1`，分别记录当前序号、合成次数与事件、对应按钮数量。回退时「点击开启声音」仍在，再点才切为「下一条」。按 Esc 都能进 #3，余 4 条，未发动作，未见 AC-8 退化。`VoiceStage.tsx:172–201,215–229,289–303` 和 `GalgameStage.tsx:268–278,318–336` 中，切到浏览器朗读与清掉播放受阻状态分离。建议按 025、027 的回退约定，在同一语句进入浏览器朗读时清除受阻标记，防止 error 和播放 Promise 对同一句重复回退，并保留已切句时的回调隔离。

### 五维结论与边界

| 维度 | 结论 | 发现和建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-9 在上一句回到历史时仍有反例，见 C-409。其余 13 项均取得本轮证据。保留 C-407 的两处焦点处理 |
| RULES | NEEDS WORK | UI-7 要求按实际裁切和命中核对。建议在 TEST-1 的公开事件用例补进播放换人与定位重叠场景。此轮未改 §6、ARCH-1 或 ARCH-11 的引擎路径 |
| 安全 | PASS | `App.tsx:87–94,147–160` 使用可见投影，`EventPanel.tsx:39–55` 与 `app-helpers.ts:124–200` 分开公开与狼队记录。此次焦点改动不扩大私密信息范围。按 SEC-1、SEC-5、SEC-8 和 AI-5 保持现有边界，修复只需使用可见事件序号 |
| 性能 | PASS | 冷启动和客户端产物断言通过。主动查找时新增一次对话框查询和聚焦，无新增请求。修复 C-409 时避免对每轮轮询重复滚动和测量所有历史 |
| 可维护性 | NEEDS WORK | 文件行数、组件分工和静态检查合规。建议把 C-409 的播放结束信号接入 `record-jumps.ts:103–223`，同时保留静止队列与真正新增两类断言。C-408 另见回退说明 |

**未验证边界**。本轮仓库必跑项均执行。Windows 上用 Chrome、Firefox、Playwright WebKit，未实测实体手机、移动软键盘、Safari 真机、系统读屏、真实麦克风或真人听感。使用脚本 AI、受控识别和测试音频，未调用付费模型或生产云语音。

**N/A**。浏览器游戏，无商店上架、手柄、实时帧率、账号、SEO、离线或存档格式变更。无新增认证接口、依赖、数据库迁移或引擎编排变更。按 032 测试计划保留全量测试中的脚本局与覆盖率，未另做长批量无界面对局压测。无新规格冲突待裁决。

### 核验与收尾

按 SUBAGENT-REVIEW §3 的双副本规则，未重复第二轮全量。待审提交、工具与配置一致，f 的全量检查先完成且未做探针。p 的两处源码反证均在同一命令前后实跑通过，额外用例独立复现行为缺陷。按原字节撤回探针，按绝对路径和 SHA-256 分别核对并撤下临时用例。写报告前复核三处 HEAD、索引、状态、751 个文件的路径和字节均与入口一致。

端口 49300–49303 无监听。按 `git status --porcelain --untracked-files=all --ignored` 检查两副本，各保留完整的 51,584 项依赖清单和 98 个字节一致的构建文件，另有测试结果、各自的 56 和 3 份测试局日志及 f 的覆盖率、Vite 和 Vitest 缓存。两个副本普通状态为空。两次 `git worktree remove` 均退出 0，解除登记。核对 Windows 残余各只有 node_modules 下的 354 个目录、675 个指向本副本依赖树的目录联接、零文件，分别整体移入回收站，核实原始位置、目录和 Git 登记均已撤下。本轮独占工具、缓存与日志目录逐项核对后已移至回收站，并核对原始路径。原件再次核对无变化，仅写本轮报告与索引，未提交、推送或合并。

## Round 8 -- 2026-12-22

**Changes requested · High**。C-409 已关闭，C-408 保留非阻塞建议。新增阻塞 C-410。读者已主动从记录滚回播报区，换人时画面又被拉回记录，下一位的名字与台词开头移出视野。仓库全量检查通过，附加操作在三种浏览器都能复现。

### 输入、复核范围与隔离

独立上下文，未参与实现。原件 `C:\Users\10713\AppData\Local\Temp\howl-r32-read-c83e`，分支 `codex/rfc-032-readable-discussion`。核实 §2 为 `Implemented`，§3 和目标抬头直接前置均为 012、016、025、026，四项均 `Reviewed`。前几轮已对 CR-030 后的验收做过完整评审，第 7 轮有可追溯基线。本轮按 REVIEW-PROMPT §2 窄复核 C-409、C-408 和相邻的公开事件、播报、读者主动翻阅。14 项验收均以本轮执行为准。

核对 `933555fe4a2d9a8d06006a034cc2eaa88e8a248e..e1641e515b41c2e2af4b363b687d0b12a2787151` 全部差异，单一提交、6 个文件，与最新 FILES CHANGED 对齐。产品只改 `src/client/components/SpeechFeed.tsx`，浏览器检查只改 `tests/e2e/record-jumps.ts`。其余是 RFC-032、测试计划、索引与追加第 7 轮报告。无新依赖、规则、接口或权限变动。

按 PRD 的 game + web app 类型执行。检查 FR-7、9、18、51、54、D63 至 D65、F66、F69、RULES 与测试计划 v1.90。沿用 C-308 的实际可见和命中、C-310 的点击开始前冷启动边界、C-366 的减弱动效直接定位，以及 013 AC-4、C-135、C-386 的可见原话序号。对照 012、016、025、026、027、033 和后续 035、036 的处理范围。035 的其他跨阶段交接、036 的新布局不计入本次验收。

原件 `git status --short --untracked-files=all` 为空。用 `git worktree add --detach` 在 `C:\Users\10713\AppData\Local\Temp\hr328-c13f` 创建独占副本 `f`（全量）和 `p`（反向验证和附加操作），无补丁或额外输入。三处 HEAD 均为本轮待审提交。核对 `git ls-files --stage -z` 摘要 `4a7feef75d7ab32d4f7044611cf0c689f8f49ee31b5ffe55e841ddaa0a7df02a`，按 `git ls-files -z` 顺序读取 751 个文件，将路径与原字节 SHA-256 对组成紧凑 JSON 的摘要 `62ce1bd96b2dd6cb49e9564a70b482d979e1e0e61880e7558c608b521f8daabf`，锁文件摘要 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`，各值三处相同。

Windows，Node `v22.24.0`、pnpm `10.33.0`、Playwright `1.65.1`、Python `3.12.16`、ffmpeg 和 ffprobe `9.0.2`。各自全新安装，配置、依赖锁和超时相同。TEMP、TMP 和 Node 编译缓存分别在 `tf` 与 `tp`，两套依赖、构建、浏览器输出与对局数据分离。E2E_PORT 和 PERF_PORT 在 f 使用 49300、49301，在 p 预留 49302、49303。沿用脚本 AI 和本机 Chrome、Playwright Firefox、WebKit。Node 的实验性代理与 Playwright 颜色变量警告未影响退出码。

### 本轮独立实跑

| 命令（默认 f，无筛选） | 退出码 | 关键原始输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 均 0 | `resolved 281, reused 281, downloaded 0, added 281, done`，分别 5.4s、4.7s |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx --maxWorkers=2` | 0 | `Test Files  6 passed (6)`，`Tests  66 passed (66)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 0、0、0 | 三份 tsconfig 执行 tsc 无诊断，`eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`、`Tests  1642 passed (1642)`、`78.31s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`84.79s` |
| meta 内 `pnpm exec vitest run --project unit --coverage` 及 `coverage/coverage-summary.json` | 0 | `lines 1129/1165 (96.9%)`，`branches 890/996 (89.35%)`，达到 TEST-2 的 90% 和 85% |
| `pnpm build` | 0 | `index-ChtnDyeG.css 76.75 kB │ gzip: 14.41 kB`，`App-DNIboc3t.js 222.91 kB`，`dist/server/index.js 368.56 kB`，`built in 259ms`、`built in 82ms` |
| `pnpm test:perf` | 0 | `3 passed (3.8s)`，5 次冷启动所在用例 `(862ms)`。这是用例时长，中位数本身未单独打印 |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 0、0 | `OK：21 个固化技能与 lock 一致`、`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`。14 项跨 RFC，另 1 项 F45 延后 |
| `git diff --check 933555fe HEAD`、`git diff --exit-code 933555fe HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 0、0、0 | 均无输出。核对时 main 为 `96977c14` |
| `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '翻到末尾后查\|查当前或队列原话\|发言和遗言同文\|切频道不会误报新增\|时，台词和四个按钮'` | 0 | `6 passed (12.9s)` |
| `pnpm test:e2e --list`、`pnpm test:e2e` | 0、0 | `156 tests in 9 files`、`156 passed (9.8m)`，Chrome 74、Firefox 41、WebKit 41。开局至投票 43.3s、49.8s、17.9s。去除报告器的测试目录、时长和附加标签后，项目、文件、行号、名称与顺序逐一相同，无跳过或重试 |

### 验收与会失败的断言

表中 PASS 表示该条验收直接要求及断言通过。短屏主动滚离记录后的 UI-7 阻塞另列在 C-410。行号按本轮待审提交。组件检查位于 `tests/client/`，浏览器检查位于 `tests/e2e/`。032 测试计划第 13 和 14 行的旧计数和耗时依该节说明仅为历史样本。

| AC | 结论 | 已执行的测试与判据 |
|---|---|---|
| 1 | PASS | `ux-fixes:81–93` 检查根节点与牌桌昼夜属性。`a11y:113–157,197–279` 要求两态六位边框色、前景与三底色、渐变和叠色对比度 ≥ 4.5，拦截会降低选中态对比度的样式 |
| 2 | PASS | `game.spec:201–290` 在 360×720 发言、投票态分别查零横滚、两层允许滚动、真实偏移、裁切高度和菜单。`readable-history:4–155` 用 Range 测完整正文和左、中、右三点，真实滚轮回首、End 到尾。`mobile-reading`、`recording-layout`、`reading-keys`、`reading-position`、`channel-history` 查短屏展开、身份、口述确认、两频道与原字。`playtest-ui:170–235` 和 `reading-state:30–132` 查折叠、重复重绘、已读和新增 |
| 3 | PASS | `game.spec:293–332`、`readable-history:4–43` 在 1280×800、1100×800 检查打开菜单前按钮全框与裁切祖先交集、中心命中、实际点击和 Esc 还焦 |
| 4 | PASS | `game.spec:242–247` 的新手提示可见、计算样式非 none、草稿空。`a11y:282–301` 拦截隐藏样式。`voice.spec:120–143` 检查待播时显示等待提示，未放开投票和弃权 |
| 5 | PASS | `ux-fixes:98–112` 要求 4 号的思考提示随 thinking 出现、done 消失。`mobile-reading`、`reading-state:52–62` 核对并行播报、收起后提示和连接恢复 |
| 6 | PASS | `ux-fixes:117–188` 检查显示传入的 18 秒、排除硬编码 10 秒、选中类与全局样式、狼聊输入类、准备剩 5 秒与已过门槛恢复可用。`ux-fixes-home:136–160` 验证狼聊字数和发后清零 |
| 7 | PASS | `ux-fixes:192–226` 检查停止按钮可用、第二次点击只调用一次 stop，恢复语音输入。`recording-layout`、`voice-input.spec` 断言长预览可读、停止或失败可继续编辑、无自动提交 |
| 8 | PASS | `ux-fixes:234–340`、`ux-fixes-home:162–203` 检查结果层先关、选字不推进、单步跳句。`playback-keys:94–157` 对台词和四按钮在正常与被拦时检查 Esc 长按、迟到回调、余句、末句还焦及菜单未误开。C-408 单列 |
| 9 | PASS | `ux-fixes:346–395` 检查菜单关闭和序号 5 的滚动。`ux-fixes-home:25–47` 断言提问者为 5 号并排除 1 号。`event-panel:348–378` 查无正文禁用、按上下文选 7 或 5、同文不同序号。`spectator:95–150` 查高亮和重复跳转。`record-jumps:16–101,103–277` 核对放弃遗言、当前句、排队句和历史原话，查首字、焦点、队列、两次换人、按 End 返回与无动作请求 |
| 10 | PASS | `ux-fixes-home:52–114` 查默认屠边、屠城及禁用卡。`game.spec:180–197` 检查建局体的 slaughter-all、scripted。核对 `Home.tsx:18,197–220` 文案取 TERMS |
| 11 | PASS | `a11y:32–52,281–314` 检查可见焦点、裸 outline、禁用 :has()、旧亮底色和死样式、弹窗硬编码、PhaseClock 与调试输出 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–76` 要求 5 个身份及两个违规集为空。`a11y:316–330` 递归检查客户端单文件 ≤ 400 行，按其计数方式另核对 SpeechFeed 和 record-jumps 分别为 378 和 278 行 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 检查首页入口和全部客户端包、冷启动五次每次下载 > 50,000 字节、中位数 ≤ 2 秒、点开始前无接口或角色图请求，另核引擎无差异 |
| 14 | PASS | 见上表本轮全量输出，含覆盖率、三引擎、追踪和构建检查 |

### C-409 反向复核

全量副本退出 0 后，只在 p 运行 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '翻到末尾后查'`。默认三个浏览器，独立重建。基线退出 0，`3 passed (18.4s)`。每次从待审原字节单独备份、验证唯一命中、检查 diff 仅为目标文件的一处变更，结束后按备份恢复并校验完整 SHA-256。以下为摘要前 12 位。

| 单处撤回 | 待审 → 临时 → 恢复 | 退出码与对应断言 |
|---|---|---|
| A 删 `SpeechFeed.tsx:149` 写入未完成跳转目标的一行 | `81c84e21f7cd → 91431049558d → 81c84e21f7cd` | 1，`3 failed`。三端均在 `record-jumps.ts:253:55` 报「换人后原话仍可读」，`Expected: true`、`Received: false`。已核 #39 在播且 #38 入列一次 |
| B 只将 `SpeechFeed.tsx:183` 的依赖恢复为 `[readRequest]` | `81c84e21f7cd → 4dd3ace16249 → 81c84e21f7cd` | 1，`2 failed`、`1 passed (27.6s)`。Firefox 和 WebKit 均在 `record-jumps.ts:265:57` 报「横屏换人后原话仍可读」，`Expected: true`、`Received: false`。Chrome 通过 |

两项撤回均恢复后，同一命令退出 0，`3 passed (18.1s)`。正式用例覆盖静止队列与两次入列、矮横屏和按 End 后仍留在末尾。

### 附加操作与原路径

只在 p 临时增加两个浏览器测试文件。下列摘要均为文件 SHA-256 前 12 位。

1. `pnpm test:e2e tests/e2e/hr328-c13f-browsers.spec.ts`，文件摘要 `b477e5bba67e`，退出 1，`10 failed`、`71 passed (3.9m)`。原路径 21/21、追加尺寸与入口 17/18、声音 6/6、列表主动阅读 15/15、记事板 6/6、外层滚动 6/15。失败的 9 项复现 C-410，另 1 项 WebKit 桌面未触发换句，单独核查如下。
2. `pnpm test:e2e tests/e2e/hr328-c13f-more-browsers.spec.ts --grep 'R8 confirm (jump|menu|idle|unfocused) 568|R8 confirm jump (720|360)|R8 desktop'`，文件摘要 `ebdd56e18dd4`，退出 1，`12 failed`、`15 passed (2.1m)`。桌面诊断 9/9、继续阅读和取消列表焦点的对照 6/6。其余 12 项均在「手动回到台词后，换人不应拉回讨论」失败。

**C-409 可以关闭**。附加检查直接采用本轮 `record-jumps.ts:103–162` 的建局方法，并在 step 前核对 currentSpeaker。用种子 13、跳过警长选举、3 至 7 号依次发言。每次无 REJECTED，依次使用 `project` 给 1 号的两份公开视图。先让 3 至 5 号入列，再让 6 号 #38 正播，7 号 #39 排队。仅控制语音完成时机，不对滚动、焦点或客户端状态赋值。

360×720 下按 End，从列表 Esc 或点击菜单打开公开事件，点「2 号放弃遗言」定位 #35。沿用第 6 轮原五句，点击后 90ms 或 550ms 结束 #38，等 #39 登台、#38 入列一次后再等 1250ms。换回正式用例长句后，按第 7 轮的两种入口在第一个满足 `0 < 当前偏移 < 初始偏移 - 1` 的动画帧结束 #38，另测普通动效 90ms、775ms 和减弱动效 90ms，换句后再等 1100ms。减弱动效另验首次绘制。21/21 通过，均检查首字 Range、可读行、视口与各层裁切、实际命中、焦点、高亮、零动作及页面纵向位置。

| 浏览器 | 原五句 90ms 时首字 y 与有效区间 | 正式长句，Esc 入口的实测换句时机和列表偏移 | 长句稳定后首字 y |
|---|---|---|---|
| Chrome | 482.81–502.81，在 438.39–646.39 | 22ms，473 → 471 | 586.75–606.75 |
| Firefox | 482.05–502.05，在 438.15–646.15 | 16ms，470.02 → 463.80 | 586–606 |
| WebKit | 488.97–508.97，在 445.06–646.06 | 45ms，477 → 332 | 592.92–612.92 |

三端最终均到列表开头。另测菜单点击、回车与列表 Esc，覆盖 360×568、568×320、720×360、1366×768 和 360×720 的不同入口及动效组合。

**桌面未触发的那一次**。1366×768 WebKit 等待 #39 时报告 `Expected: "39"`、`Received: "38"`。第二份测试在同一入口记录逐帧位置，原长句实测 `[172,0,0,…]`，没有满足中间帧条件的位置，因而没有调用结束回调。未把这一次计作中途切句的通过或产品故障。改在位置稳定后触发 `__finishVoice`，另用 90ms 定时，两次均能读到 #35。只把 4、5 号发言的重复次数从 24 增至 40，WebKit 第 151ms 从 222 滚到 9 时触发，换人稳定后 #35 首字 y 为 544.92–564.92，实际命中。三端共 9 项通过。原长句在 WebKit 桌面的中间帧仍未观察到。

**手动阅读和输入**。定位中按 End、Home、PageDown 或滚轮，三端 12/12 保持对应选择。定位完成后在列表内下滚 180px，换人后 3/3 仍为 180px，提示 1 条新增。在 360×720 和 568×320 跳转后 Esc 进入记事板，输入文字、光标停在 8，换句不抢焦点且文字不混入公开记录，关闭后还能再跳转，6/6 通过。均无动作请求。

### C-408 仍为非阻塞建议

六项声音检查验证了 Esc 与事件顺序，未把旧提示当成正确文案。复用 `playBatch(page, true)`。先拒绝 NotAllowedError，点击后仅用替身拒绝 NotSupportedError，不派发原生媒体错误，5.3 秒后三端记录均为 `["2",[0,null],0,1]`，即 #2、合成零次，无「点击开启声音」、有「下一条」。替身没有覆盖解码事件。

随后只拦第一次 play，浏览器原生 Audio 解码无效测试音频，合成替身计数。三端均为 `["2",[1,["blocked","error"]],1,0]`。已转浏览器朗读，但还显示「点击开启声音」。再点后均为 `["2",[1,["blocked","error","NotSupportedError"]],0,1]`。Esc 进入 #3，余 4 条，不开菜单且不提交操作，未见 AC-8 失效。不能据替身推论真实播放永久卡住。

`VoiceStage.tsx:172–201,215–229,289–303` 进入合成回退和解除受阻标志分开，`GalgameStage.tsx:268–278,318–336` 按该标志切换提示和动作。按 025、027 与 032 最新实施备注，建议在 035 核实同句回退时同步清除阻拦标志，防止同一句因 error 和 Promise 先后返回而重复回退，继续隔离上一句的迟到回调。

### 新阻塞 C-410 · 短屏主动回到播放区，换人又滚回旧记录

读者查到原话后用滚轮把牌桌滚回上方，已能看到 6 号姓名和台词。6 号讲完，7 号开始讲，画面却自动回到旧记录，7 号的名字和台词开头都被主区上沿裁掉。读者还得再滚一次。违反 UI-7「新消息只跟随正在读到末尾的列表，不移动外层或夺走输入焦点」和 FR-54 的位置保护。触发点是这轮新增的外层调整，属于 032 记录阅读与查阅的交互范围。

**最短路径**。使用 `record-jumps.ts:103–162` 的种子 13 长句夹具，6 号 #38 正播、7 号 #39 排队。568×320 普通动效。在公开发言列表按 Home 到最旧记录，等 600ms。将指针放在「公开发言」频道按钮中心，只滚动滚轮 `page.mouse.wheel(0, -1400)`，不点击。主区回到 0，焦点仍在列表。等 700ms 确认 6 号姓名可见，再让 `window.__finishVoice()` 结束当前语音。等 #39 上台、#38 入列一次并再等 850ms。未写入 scrollTop 或手动更改焦点。三端均重新滚回列表，列表自身始终在 0。720×360、360×420 也都复现。

| 尺寸 | Chrome 主区偏移 | Firefox 主区偏移 | WebKit 主区偏移 |
|---|---|---|---|
| 568×320 | 0 → 167 | 0 → 166.57 | 0 → 173 |
| 720×360 | 0 → 175 | 0 → 174.82 | 0 → 181 |
| 360×420 | 0 → 100 | 0 → 99.57 | 0 → 106 |

三端下 360×568 和 1024×600 的外层无需滚动，换人前后保持 0。各尺寸主区的 clientHeight 和 scrollHeight 两项数值在换人前后均未改变。以上均未提交操作。

**查原话后的复现**。同一长句夹具，列表 End 后 Esc 打开菜单，进入「公开事件」，点「2 号放弃遗言」，等 850ms 检查 #35 首字命中。568×320 另试点菜单按钮进入。把指针移到「公开发言」按钮中心（约 x=50、y=169），向上滚轮 -1400，等 `.app__main.scrollTop` 为 0 后再等 550ms，6 号首字可命中。用夹具 `queueLast()` 追加 8 号，队列从 1 条变成 2 条，400ms 后外层仍为 0。再触发 `__finishVoice`，#39 上台，#38 仅入列一次。再等 1100ms，列表仍有焦点，页面 scrollY 为 0，无动作请求，主区却回到旧记录。

三端各 4 例（568×320 的 Esc 和点击，720×360、360×420 的 Esc），12 例均失败。568×320 下 Chrome 的主区 y 为 101–268，换人前后首字从 188–207 移到 21–40。Firefox 主区为 101–268，首字从 189–208 移到 22–41。WebKit 主区为 108–268，首字从 196–215 移到 23–42。换人后三端均无法命中首字。

**对照**。查到 #35 后不滚离，三端换人后仍能读到原话。若已滚回播报区，再在菜单按钮按 Enter 后 Esc 打开并关闭菜单，焦点离开列表，三端换人后主区仍为 0，7 号首字均可读。两组共 6/6 通过。

**位置与修复建议**。`SpeechFeed.tsx:161–183` 新增对 `tail?.id` 和 `shown.length` 的响应。即使没有新的主动阅读请求，只要列表仍有焦点也可能写入外层 scrollTop。第 218–220 行收到滚轮、按键和指针事件时，第 85–88 行的 stopJump 只清除 movingTo。焦点留在列表无法证明用户仍在读记录。建议在更新前区分仍在定位、仍在看记录和已主动滚离，用户用滚轮或触摸回到台词时停止外层校正。保留仍在读记录时横屏短暂裁切的恢复，直接删依赖会重现探针 B。补上上面两条入口和对照，断言换人前后主区偏移、首字可读和命中、焦点与动作次数。

### 五维、未验证项与建议

| 维度 | 判定 | 实证与建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | 14 项直接验收断言都通过，C-409 的原问题有正反证据。032 抬头列明的 UI-7 仍有 C-410，影响 AC-2、9 之后的主动浏览，须补齐实际操作 |
| RULES | FAIL | `SpeechFeed.tsx:161–183` 的新消息能移动外层。按 UI-7 和 TEST-1 添加主动离开与继续读的对照。引擎、§6 未决分支、RUL-20 至 23、ARCH-1 与 ARCH-11 本轮均未变 |
| 安全 | PASS | `App.tsx:87–94,147–160`、`EventPanel.tsx:38–52`、`app-helpers.ts:124–200` 仍使用观察者投影和公开序号，狼队私聊分开。新代码只读 DOM 和可见记录，无新增序列化、语音、日志或复盘字段，未改变 SEC-1、5、8、AI-5 和 RUL-21 的边界。建议保持只用当前可见目标 |
| 性能 | PASS | 构建产物与首屏预算通过。无新增依赖和请求。`feed-position.ts:8–54` 在可见行找字，本轮只在定位和记录变化时增加几何判断，修复时保留同批轮询不反复写入位置的约束 |
| 可维护性 | NEEDS WORK | 行数、术语与静态检查符合。新增滚动用例可拦截 A、B 两处回归。建议同时验证读者已离开记录时的行为，并记录是否真正触发了换句。声音提示见 C-408 |

**未验证项**。本轮仓库必跑命令均已执行。只验 Windows 上三种引擎及模拟尺寸。未覆盖实体手机、系统软键盘、真机 Safari、独立 Edge、读屏软件、真实麦克风与真人听感，未调用付费模型或生产云语音。

**N/A**。浏览器回合制游戏，无商店认证、实时帧率预算、手柄、成长系统、账号、跨账号资源授权、SEO、离线同步或存档迁移。无新增数据库、后端鉴权或接口。未变更引擎编排，本次测试计划不要求另跑大批量 headless 对局。未发现新规格冲突。

### 核验与收尾

按 SUBAGENT-REVIEW §3 的双副本条件省去恢复后的第二次全量。全量在 f 先完成，探针及附加操作只在 p。两项单处撤回前后均实跑同一测试。临时测试按路径、类型和摘要逐个确认后撤下。写结论前重查三处 HEAD、索引、751 个受控文件摘要与锁文件，和首检一致，`git status --porcelain --untracked-files=all` 均为空。

另核对带 `--ignored` 的完整清单，f 有 52,238 项、p 有 51,695 项。共有 51,584 个依赖路径，98 个构建文件字节相同，另有各自生成的 Vitest 与 Vite 缓存、覆盖率、56 份测试对局日志及浏览器结果。无外来文件，端口 49300–49303 均无监听。两份 `git worktree remove` 均退出 0 并解除登记。各自仅余 node_modules 的 354 个目录、675 个指向本份依赖树内部的目录联接，普通文件 0 个。按约定核对后将残余目录与本轮工具目录移入系统回收站，核对原位置、路径和登记均已撤下。原件只追加本轮报告并更新索引，未提交、推送或合并。

## Round 9 -- 2026-12-22

**Changes requested · 风险 Medium**。已排队时，读者主动滚回舞台或继续看原话，都能在换人后看到想看的内容，关闭 C-410。若上一句先播完、下一位稍后开口，三端短屏都会把仍在读的原话挤出屏幕，须再滚动或按键才能找回。唯一阻塞项为 C-411，C-408 继续作为 035 的非阻塞建议。

### 目标与范围

全新上下文，未参与实现。核对原件 `C:/Users/10713/AppData/Local/Temp/howl-r32-read-c83e`，分支 `codex/rfc-032-readable-discussion`，索引为 `Implemented`，直接前置与抬头一致。012、016、025、026 均为 `Reviewed`。按 PRD 的 game + web app 检查。沿用 D64、D65、C-308 的真实可见及命中标准，按 C-310 在点「开始一局」前核算首页请求。

第四轮在 CR-030 后完整重验，后续各轮有对应提交和差异。本轮按 REVIEW-PROMPT §2 窄复核 C-410、C-408 和相邻的查找、主动翻读、换人与音频回退。核对 `e1641e515b41c2e2af4b363b687d0b12a2787151..bfc2cfafb7ecdfc424ba22ba3797516906520252`，仅一个提交共十个文件，与最新 FILES CHANGED 相符。产品为 `SpeechFeed.tsx`、`VoiceStage.tsx`、`stage.css`，测试为 `voice-stage.test.tsx`、`reading-space.ts` 和 `record-jumps.ts`，另有测试策略、目标 RFC、索引和追加的第八轮报告。未改服务端、对局规则、授权边界与依赖。核对关联 013 AC-4 和直接后继 033、035、036。

用 `git worktree add --detach` 从待审提交分别建立 `C:/Users/10713/AppData/Local/Temp/hr329-7bf1f`（全量，f）和 `C:/Users/10713/AppData/Local/Temp/hr329-7bf1p`（探针，p），另以 `C:/Users/10713/AppData/Local/Temp/hr329-7bf1s` 存本轮脚本和输出。三处 HEAD 相同，`git status --porcelain --untracked-files=all` 为空，未叠加补丁。按 `git ls-files -z` 顺序将相对路径、NUL、文件 SHA-256 逐项以 LF 相连，751 项清单摘要 `b69b9abccce2aa3c9f2051006990d7532626c873efa60f386dd5e186c1c9a173`。索引条目 `git ls-files --stage -z` 的摘要前 12 位 `ec42b433cebe`，锁文件 `69c467b75540`，包含相同的构建和测试设置。

两份副本都用 Windows、Node 22.24.0、pnpm 10.33.0、Python 3.12.16、ffmpeg 9.0.2。各自安装依赖，缓存、日志和输出留在各自目录。f 使用 E2E_PORT 49300、PERF_PORT 49301，p 分别设为 49302、49303。浏览器为本机 Chrome、Playwright Firefox 和 WebKit，服务使用脚本 AI。Node 的实验性代理及 Playwright 颜色环境变量告警未改变退出结果。

### 本轮实跑

| 命令和筛选（未注明时在 f） | 退出码 | 关键输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 均 0 | `resolved 281, reused 281, downloaded 0, added 281, done`，分别 5.9s、6.4s |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx --maxWorkers=2` | 0 | `Test Files  7 passed (7)`、`Tests  80 passed (80)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0 | 三份 tsconfig 用 tsc 检查无诊断，`eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`、`Tests  1642 passed (1642)`、`72.95s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`84.92s` |
| meta 内 `pnpm exec vitest run --project unit --coverage` 和 `coverage/coverage-summary.json` | 0 | 行 `1129/1165 (96.9%)`，分支 `890/996 (89.35%)`，超过 TEST-2 的 90% 和 85% |
| `pnpm build` | 0 | `index-C0RcgeMT.css 76.77 kB │ gzip: 14.41 kB`、`App-CiXKTx_8.js 222.88 kB`、`dist/server/index.js 368.56 kB`，`built in 242ms`、`built in 201ms` |
| `pnpm test:perf` | 0 | `3 passed (4.1s)`，五次冷启动的用例 `(1.0s)`，未单独打印中位数 |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 0、0 | `OK：21 个固化技能与 lock 一致`、`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`。14 条关于跨 RFC 分布，另 1 条为延后的 F45 |
| `git diff --check e1641e515b41c2e2af4b363b687d0b12a2787151 HEAD`、`git diff --exit-code e1641e5 HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 各 0 | 均为空。核对时 main 为 `96977c14` |
| `pnpm test:e2e tests/e2e/browsers.spec.ts --project=chromium --grep '翻到末尾后查\|手机横屏主动展开\|查当前或队列原话\|发言和遗言同文\|切频道不会误报新增\|时，台词和四个按钮'` | 0 | `7 passed (15.2s)` |


### 首轮超时及单独复验

f 的 `pnpm test:e2e --list` 退出 0，`156 tests in 9 files`。首次 `pnpm test:e2e` 退出 1，`1 failed`、`155 passed (14.6m)`。三种浏览器的「翻到末尾后查之前的原话」均通过，分别为 3.1、3.5、8.4 秒。三端开局至投票分别为 43.0、49.8、18.5 秒。

WebKit 第 148 项 `browsers.spec.ts:177` 进入 `mobile-reading.ts:107,52`，在 `speech-fixture.ts:212` 点击「知道了」时报告 `Test timeout of 60000ms exceeded`、`element is not stable`，之后仍等它可见、可用和稳定。失败上下文 SHA-256 前 12 位 `53a4fe9e356c`。快照有「天亮了」告警和获得焦点的按钮，列表写着「还没有人发言」。还未到第 213 行放出发言和后续短句断言。该卡为告警，`ResultModal.tsx:13–17` 只为 info 设自动关闭。

当时系统报告可用物理内存 520,408 KiB，总量 32,986,644 KiB。前两条 WebKit 用例 24.5、24.0 秒。保留首次失败，未放宽时限、添加重试或改产品。仅能确认超时落在按钮稳定性检查，无法从原快照确定内存占用与该次超时的因果关系。

- f 运行 `pnpm test:e2e tests/e2e/browsers.spec.ts --project=webkit --grep '短屏展开时降级标记' --repeat-each=3` 退出 0，`3 passed (21.1s)`，用例 3.8、3.4、3.7 秒。
- f 运行 `pnpm test:e2e tests/e2e/browsers.spec.ts --project=webkit --grep '口述三百字时|竞选和狼聊的录音预览|短屏展开时降级标记|听长发言能查身份'` 退出 0，`4 passed (40.4s)`。原顺序用例 10.7、13.9、3.4、5.6 秒。


- p 单独运行 `pnpm test:e2e tests/e2e/hr329-dialog-7bf1-browsers.spec.ts --project=webkit --repeat-each=2`，退出 0，`2 passed (12.6s)`。沿用原用例 `readShortHistory`，只加观察器记录告警动画、按钮上边沿和点击。相对导航起点，howl-pop-in 分别在 217–463ms、203–423ms 执行，按钮从 y=400.58、400.53 到 394.80，末三帧位置稳定且中心命中，561、509ms 收到按钮点击。这两次没有重现首次等待超时。

### 恢复后重跑全量

首次浏览器检查有超时，不采用双副本免复跑条件。四个附加测试均在 p 外保有原字节记录。执行策略拦下直接移除命令，随后逐个核对完整路径、父目录、文件类型和 SHA-256，将测试文件逐个移回本轮工具目录并复算摘要。主检查、告警观察、两次单独入队和滚轮对照文件的前后摘要前缀依次为 `e093053ccc15`、`d26d7b91faa2`、`602ae986cd1b`、`bbe8db8bf872`。重新核对原件、f 与 p 的版本、索引、锁、751 个文件及状态，结果同首检。以下所有命令在恢复后的 p 运行，参数和筛选同前。

| 本轮复跑 | 退出码 | 关键输出 |
|---|---|---|
| 七个 client 定向文件和 typecheck、lint、format:check | 各 0 | `Test Files  7 passed (7)`、`Tests  80 passed (80)`，tsc 和 eslint 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` 和 meta 中的覆盖率 | 0 | `Test Files  170 passed (170)`、`Tests  1642 passed (1642)`、`117.68s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`135.48s`。行 1129/1165，分支 890/996 |
| `pnpm build`、`pnpm test:perf` | 0、0 | 与 f 相同的 CSS、App 包名及大小和服务端大小，`built in 324ms`、`built in 135ms`。性能 `3 passed (5.3s)`，冷启动用例 `(1.6s)` |
| 术语专项、固化技能、追踪、三条 git diff | 各 0 | `Tests  3 passed (3)`、`OK：21 个固化技能与 lock 一致`、`0 failure(s), 15 warning(s)`。三条差异检查无输出 |
| `pnpm test:e2e --list` 和 Chromium 七条定向 | 0、0 | `156 tests in 9 files`、`7 passed (20.4s)` |
| `pnpm test:e2e` | 0 | `156 passed (12.8m)`。对照清单，Chrome 74、Firefox 41、WebKit 41，逐项比名称及顺序 `mismatch 0 []`，无跳过或重试。开局至投票 45.1、52.1、20.1 秒，翻至末尾后查原话 3.1、4.1、8.3 秒 |

WebKit 原顺序第 146–149 项分别 8.2、13.1、3.4、5.5 秒。第 148 项在原始时限和原用例中完整执行，未见首次超时再现。正式浏览器结果与下方补充检查分列，后者另有实际行为失败。

### 逐条验收

以下行号指待审提交，组件文件在 `tests/client/`，浏览器文件在 `tests/e2e/`。表中列出自动化检查退化时会失败的断言。测试计划 §032 第 13、14 行中的历史样本按同节说明与本轮数据分开。

| AC | 结论 | 实跑用例及会失败的断言 |
|---|---|---|
| 1 | PASS | `ux-fixes:84–93` 检查根和牌桌的昼夜属性。`a11y:113–157,197–279` 查六位边框色、七种前景各对三种底色、按钮渐变、选中与悬停混合色，任一对比度低于 4.5 即失败 |
| 2 | FAIL | `game.spec:201–290` 同局发言和投票各验 360×720 无横滚、两层允许滚动、裁切后高度大于 60、行数及实际偏移为正。`readable-history:46–155` 取文字范围和各层裁切交集，查一行左中右三点、滚轮至头和 End 至尾。`mobile-reading`、`reading-space`、`reading-keys`、`reading-position` 查开合、身份、横屏、同步、按键和正在读的字。`playtest-ui:170–235`、`reading-state:30–132` 查重绘、频道独立计数及读到的位置。正式场景通过，但未覆盖空闲后重新开始播报。补查时一整行也不可读，见 C-411 |
| 3 | PASS | `game.spec:293–332` 调用 `readable-history:4–44`，在 1280×800 和 1100×800 开菜单前检查整框、祖先和中心命中，实点后 Esc 关窗并还焦，再核主区下沿 |
| 4 | PASS | `game.spec:242–247` 检查新手提示可见、display 非 none、输入框为空。`a11y:281–301` 排除隐藏样式。`voice.spec:122–143` 验证等待提示和快进可见、候选与弃权尚未放出 |
| 5 | PASS | `ux-fixes:103–112` 检查 4 号思考提示出现和结束时消失。`reading-state:52–62`、`mobile-reading:66–83,175–196` 查收起、同步及与上一句同屏 |
| 6 | PASS | `ux-fixes:117–188` 检查传入的 18 秒、没有硬编码的 10 秒、选中类和全局样式、狼聊输入类，刷新后还须等 5 秒和超过门槛即可准备。`ux-fixes-home:154–159` 验证字数、发送和清零 |
| 7 | PASS | `ux-fixes:217–226` 验证开始及停止按钮可用，连续两次点击分别调用一次 start、stop。`recording-layout:17–190` 查 301 字预览、转屏首尾、成功或失败后仍能编辑、未代发。另有 `voice-input.spec` |
| 8 | PASS | `ux-fixes:234–340`、`ux-fixes-home:194–202` 查结果先关、菜单状态、选字与单句推进。`playback-keys:95–152` 正常和受阻时在台词及四个按钮按住 Esc，验证序号、余句、迟到回调、菜单、末句焦点和零动作。`voice-stage:258–279` 检查队列不空时保持「下一条」焦点和正在播放状态 |
| 9 | PASS | `ux-fixes:393–394` 验证菜单关闭和滚到序号 5。`ux-fixes-home:46–47` 检查提问者是 5 号、排除 1 号。`event-panel:348–397`、`spectator:95–150` 查无正文禁用、跳过遗言、同文分行及重新定位。`record-jumps:16–101,103–300` 覆盖当前句、队列、历史、普通和减弱动效、进入菜单与重复跳转、换人后首字及焦点、滚回舞台、End 到尾、零动作。直接定位成功，定位后继续阅读的短屏缺口计入 AC-2 和 C-411 |
| 10 | PASS | `ux-fixes-home:89–114` 查禁用卡及默认屠边，`game.spec:180–197` 断言建局请求含 `slaughter-all` 和 `scripted`。`Home.tsx:18,197–220` 读取 TERMS 中两种模式的文案 |
| 11 | PASS | `a11y:32–52,281–314` 验证焦点轮廓，排除裸 outline、:has()、旧夜间舞台及羊皮纸底色、弹窗硬编码、PhaseClock 和调试输出 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–76` 验证 5 个身份样本和两个为空的违规集。`a11y:316–330` 递归计数前端样式和源码，任一文件超过 400 行即失败 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 查首屏和客户端包隔离，5 次独立冷启动每次实际下载超过 50,000 字节、未请求角色图或接口、可交互中位数 ≤ 2 秒。引擎差异为空 |
| 14 | PASS | 见本轮命令表，包含覆盖率、构建、追踪及三种浏览器，未以定向检查抵扣全量 |


### 反向验证

f 首轮和超时复验后，所有变异及附加操作只在 p。逐次从待审文件读出字节备份，确认唯一命中、差异仅在一个文件的一处，完成时先检查临时字节没有其他改动，再按备份恢复并比较完整 SHA-256。表中为前 12 位。每条命令都在变异前及恢复后实际执行。

| 临时撤回 | 待审 → 临时 → 还原 | 实跑失败及命中位置 |
|---|---|---|
| A `SpeechFeed.tsx:181` 让外层调整再次响应尾行序号和条数 | `2439f00765c8 → a090263ee6d7 → 2439f00765c8` | 退出 1，`3 failed`，均为 `record-jumps.ts:281:51`「换人后保留主动滚回舞台的位置」。期望小于 1，Chrome、Firefox、WebKit 分别得到 167、166.56666564941406、173 |
| B `VoiceStage.tsx:306` 两句之间只显示 current，不展示队首 | `c320dd1094b1 → 7aa6786ada5c → c320dd1094b1` | 退出 1，`1 failed \| 13 passed (14)`，`voice-stage.test.tsx:276:57` 的「下一条」与实际焦点 body 不同 |
| C `stage.css:29` 移去舞台的 `overflow-anchor: none` | `101a4ad1a6de → fa587115aa11 → 101a4ad1a6de` | 退出 1，`1 failed`，WebKit 半屏位置 86 → 63，`Expected: < 1`、`Received: 23`。主区高度与内容高分别保持 160、333，列表仍有焦点且自身偏移为 0 |

- A 用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '翻到末尾后查'`，前后退出 0，`3 passed (38.1s)`、`3 passed (34.4s)`。
- B 用 `pnpm exec vitest run --project client tests/client/voice-stage.test.tsx`，前后退出 0，均为 `Tests  14 passed (14)`。
- C 用 `pnpm test:e2e tests/e2e/hr329-7bf1-browsers.spec.ts --project=webkit --grep 'R9 home half 568'`。原版与还原后均为 86 → 86，退出 0，`1 passed (11.8s)`、`1 passed (9.1s)`。该检查为本轮临时探针。正式用例已覆盖滚回顶部。


### 附加操作的执行范围

p 运行 `pnpm test:e2e tests/e2e/hr329-7bf1-browsers.spec.ts` 退出 1，`12 failed`、`108 passed (7.5m)`。120 项含连续换人 78、按键焦点 15、横屏开合 3、声音 6、先播空再收到下一句 18，仅最后一组在短屏失败。

另跑 `pnpm test:e2e tests/e2e/hr329-first-7bf1-browsers.spec.ts tests/e2e/hr329-control-7bf1-browsers.spec.ts` 退出 1，`15 failed`、`12 passed (3.2m)`。27 项含空闲时翻到旧记录 18、滚轮翻读 3、主动回舞台 3、等按钮实际接焦再换句 3。前两组在短屏分别 12、3 项失败，断言在 `hr329-first-7bf1-browsers.spec.ts:161` 与 `hr329-control-7bf1-browsers.spec.ts:171`。两次共 27 项失败由下文 C-411 归并。

### C-410 原路径与相邻检查

沿用 `tests/e2e/record-jumps.ts:103–162` 的引擎、种子 13、1 号投影和语音结束回调。核对 `currentSpeaker` 和每步没有 `REJECTED`。3 至 5 号为历史，#35 为「第一句是三号发言。」6 号 #38 在播，7 号 #39 已排队，普通动效。对首字用 Range 取框，逐层求与视口和裁切容器的交集，再查字形中心命中。整行用 `readable-history.ts:46–85` 的左右及中央三点，包括完全看不到正文的情况。未写任何 scrollTop 或以脚本滚动代替用户手势。

**上轮两条入口**。列表 Home 后等 600ms，把鼠标移至「公开发言」按钮中心，滚轮 -1400，不点击。等主区到 0 并再等 700ms，焦点仍在列表。确认 6 号姓名及首字能命中，调用 `__finishVoice()`。等 #39 上台，核对 #38 仅入列一次，再等 850ms。另一条从 End 后 Esc 或点菜单进入「公开事件」，点「2 号放弃遗言」，等 850ms 确认高亮 #35 和正文，再按以上方式回到舞台。等 550ms，在下一条后再排入 8 号，等 400ms 核对两条等待期间的位置，再结束 #38。#39 上台，余一条，再等 1100ms 看正文和焦点。

Home 覆盖 568×320、720×360、360×420、360×568、1024×600。查原话覆盖前三种尺寸的 Esc 和 568×320 的菜单点击。三端共 27 项，列表保持焦点，主区停在 0，页面和列表自身偏移也为 0，7 号姓名及台词首字均在屏幕里且能直接命中。全程无动作请求。短屏时另试只滚一半，三端各三项，主区保持如下位置。

| 尺寸 | Chrome 前后 | Firefox 前后 | WebKit 前后 |
|---|---|---|---|
| 568×320 | 83 | 83.77 | 86 |
| 720×360 | 87 | 87.82 | 91 |
| 360×420 | 50 | 49.85 | 53 |

另 42 例包括查到原话后不滚走、分别让前后句变短、菜单 Enter 打开、返回舞台后先打开再关闭菜单让焦点离开列表，以及 End 后留在末尾或滚回舞台。连同上表共 78/78 通过。360×568 与 1024×600 的 Home 对照无需外层滚动。短屏 Home 滚回后换人，再按 End 和 Home，均见首尾。以上和反向 A 一起关闭 C-410。

**舞台控件**。568×320 下依次让台词、下一条、自动推进、快进本轮或静音接焦，台词还先按 End 滚到末尾。#38 自然结束，15/15 仍聚焦且中心能直接命中，台词回到顶部、合成计数只加一，收到 `playing-39`，没有提早报 played 或 off。重复按下 Esc 只推进到 #40、没有菜单或动作。WebKit 自动推进首轮刚聚焦时主区读数为 0，换人后为 112。另等聚焦按钮实际可命中且再等 350ms，三端分别为 108、107.77、112，换人前后相同。

**短屏开合**。三端顺序切换 568×320、720×360、844×390、360×568，以触摸、鼠标、Enter、触摸逐一开合，12 次都能看到完整正文和思考提示。720×360 的 Chrome、Firefox 在滚轮生效前已有完整行，滚到底时按钮中心 y 从 195.43 到 179.43、195.88 到 179.17，旧中心均无法再命中。WebKit 从 235.38 到 179.38。核实 `reading-space.ts:72–76` 等主区确实滚到底才量坐标。点按仍只执行一次，不会自动重试掩盖失效。

### C-408 保留为非阻塞建议

六例确认了两种错误次序及按键行为。用 `playBatch(page, true)` 模拟第一次 NotAllowedError，点击后 Promise 返回 NotSupportedError，再派发上句的迟到事件。5.3 秒后三端的序号、合成次数及原生事件、开启声音按钮数、下一条按钮数均为 `["2",[0,null],0,1]`。本路径没有真实媒体解码。

另用浏览器原生 Audio 解码无效测试音频，只拦截第一次 play 模拟 NotAllowedError，合成用替身计数。三端在媒体 error 后均为 `["2",[1,["blocked","error"]],1,0]`，已转朗读却仍提示「点击开启声音」。再点后为 `["2",[1,["blocked","error","NotSupportedError"]],0,1]`。六例在下一条按 Esc 都准确到 #3、余 4 条，没有打开菜单或提交操作。不能据仅拒绝 Promise 的替身推断真实语音卡住。

`VoiceStage.tsx:172–201,215–229,289–303` 的回退与解除受阻分开，`GalgameStage.tsx:268–278,318–336` 依该标记决定操作。AC-8 仍成立。按 025、027 和 032 最新实施记录，建议随 035 检查回退时清除本句旧提示，防止 error 和 Promise 各触发一次回退，继续隔离上一句的迟到回调。

### 新阻塞 C-411 · 等下一位发言时查原话，开口后看不到正在读的内容

6 号说完，7 号还没说话。玩家翻出 3 号原话，7 号一开口，整行文字就在屏幕下方消失了。焦点和列表内的滚动位置都没变，再按一次 Home 可以重新读到。这里没有主动返回舞台，和 C-410 的手势相反。违反 FR-54 / D64 的旧消息位置保护、UI-7 和 C-308 的正文可见标准，影响 AC-2 及 AC-9 的跳转后阅读。在同一白天发言阶段即可重现，无须进入 035 的投票交接或更改状态机。

**复现一**。沿用上面的投影和原话，唯一改变是第一次只追加 6 号。看到 #38 和「还有 0 条」，列表按 Home 或由 End → Esc → 公开事件 → 2 号放弃遗言查到 #35，等 850ms 确认首行仍可读。用 `__finishVoice()` 模拟 6 号播完，等舞台不再显示当前发言、#38 入列一次、再等 650ms。这时仍能读到 #35。单独追加 7 号，等 #39 和「还有 0 条」，再等 900ms 取样。无需触碰页面。按一次 Home，等 350ms 再取样。

下表为 #39 出现后 #35 首字上沿 / 主区下沿，单位为像素。

| 尺寸和入口 | Chrome | Firefox | WebKit |
|---|---|---|---|
| 568×320 Home、菜单 | 362 / 268 | 362 / 268 | 369 / 268 |
| 720×360 Home | 413 / 308 | 413 / 308 | 420 / 308 |
| 360×420 菜单 | 425 / 367 | 425 / 367 | 432 / 367 |

三端 12/12 在 `hr329-7bf1-browsers.spec.ts:478` 返回 `Expected: true`、`Received: false`。首字无法命中，`readableLine('any')` 也为 false。以 568×320 Chrome 为例，主区偏移从 167 到 0，此时提示与列表同屏。#39 出现后偏移仍为 0，主区内容高由 174 变 334，可用高由 174 变 167。#35 从 y=167–187 变成 362–382，超出主区。列表偏移一直为 0，焦点留在列表。再次按 Home，主区偏移回到 167，首字回到 y=195–215。另测 360×568 的 Home 和 360×720 的菜单，三端共 6 项均始终可读。

**复现二**。等 #38 播完入列，才从列表按 Home 或经 End 和菜单查原话。900ms 后已可读且列表有焦点。单独发来 #39，1.2 秒后 #35 完全看不到。此时从菜单进入的 #35 仍然高亮。再按 Home 350ms 后能看清。让 #39 播完，等它入列再等 500ms，仍能读。随后单独发来 8 号 #40，900ms 后再度看不到。568×320 的菜单与 Home、720×360 的菜单、360×420 的 Home 在三端均得到 `[false,false]`，预期 `[true,true]`。360×568 的菜单、360×720 的 Home 均通过。

**仅用滚轮与主动回舞台对照**。568×320，#38 入列后等 650ms，列表本来在末尾。把指针移至列表实际中心，滚轮 -1400。确认 #35 完整可读，等 550ms。单独发来 #39，950ms 后三端看不到任何一行记录。期间列表没有键盘焦点。另从播报中 Home 开始，把鼠标移到「公开发言」按钮中心滚轮 -1400，焦点仍在列表，#38 首字已可见。#38 播空后再单独发来 #39，三端主区仍在 0，#39 的首字仍可读，符合主动返回舞台的选择。两种操作对位置的要求不同，列表是否有焦点不能区分。以上均为零动作请求。

**位置与建议**。`VoiceStage.tsx:305–312` 只在下一句已经排队时维持播放框。队列空时 `GalgameStage.tsx:214–222,240–251` 回到较矮的阶段提示，再恢复完整舞台。`phone-discussion.css:6–65` 的第一行随之变高。`SpeechFeed.tsx:112–132` 恢复列表内部位置，第 154–181 行只在新阅读请求时检查外层可见性。即使列表的第一条不变，整个列表也可能越过主区下沿。`record-jumps.ts:152,224–300` 在触发换人之前已排好下一句，结束末句后没有再单独播新句。

建议先为上述两个时序添加正文和首字命中的断言。保留持续阅读与主动返回播报区的不同结果，验证主动滚回、半屏、控件焦点及无动作提交。可以在短屏稳定播放与等待时的可用阅读区，或按布局变化前真正可见的记录和玩家最后的滚动选择维持阅读。单凭列表仍有焦点就调整外层会重新触发 C-410。

### 五维结论

| 维度 | 判定 | 证据与建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | 正式检查涵盖 14 项。C-410 已按原操作及反向验证关闭。AC-2、9 的组合缺口见 C-411，需包含上一句播完才收到下一句的时序 |
| RULES | FAIL | UI-7 要求按实际可读与裁切判断，短屏继续看记录时正文完全消失。补上两种阅读起点的断言。没有引擎、§6 未裁决分支或 RUL-20 至 23 变化，未发现 ARCH-1、ARCH-11 问题 |
| 安全 | PASS | `App.tsx:87–94,147–160`、`GameStageColumn.tsx:59–95`、`app-helpers.ts:124–200` 和 `EventPanel.tsx:38–52` 沿用观察者投影、可见序号和分频道记录。舞台接续使用已获准入队的内容。无新增序列化、日志、复盘字段或密钥，SEC-1、5、8、AI-5、RUL-21 边界未放宽。保留跳转只面向可见记录的约束 |
| 性能 | PASS | 构建与首屏预算通过，未增加依赖和请求。`VoiceStage.tsx:101–126` 在布局时接续已排队内容。修复短屏时继续避免每次轮询都重排或重写滚动位置 |
| 可维护性 | NEEDS WORK | 文件行数、术语和静态检查通过。A、B 均被正式断言拦截。C 的半屏对照可加入正式回归。建议以一份可分批传入投影的夹具同时覆盖持续排队、播空等待、保持阅读和主动离开。声音提示见 C-408 |

**未验证**。测试为 Windows 上的三种引擎和模拟视口。未覆盖实体手机、系统软键盘、真机 Safari、独立 Edge、读屏软件、真实麦克风或真人听感。未调用付费模型和生产云语音。首次 WebKit 告警按钮超时的确切诱因未证实。

**N/A**。回合制浏览器游戏，本轮无商店认证、手柄、成长系统、实时帧率指标、账号和跨账号访问、SEO、离线同步、存档迁移、数据库或接口变更。引擎和编排无变更，测试策略未要求另外运行大批量无界面对局。未发现需要新裁决的规格冲突。

### 核验与收尾

恢复重跑后再次核对三处 HEAD、索引、锁文件、751 个受控文件摘要与完整状态，均和首检相同。核对 `git status --porcelain --untracked-files=all --ignored -z` 全部清单，f 与 p 为 52,238 和 52,239 项，摘要前缀 `1206c264fc6c`、`d08837e011c3`。各含初始的 51,584 个依赖路径，Vitest 缓存 479 和 480 项，Vite 缓存各 19 项。各有 98 个构建文件、56 份测试对局日志、一份覆盖率和一份最后运行结果。构建文件逐一比字节差异为 0。没有外来文件或 49300–49303 端口监听。

两次 `git worktree remove` 退出 0，均解除登记。两处残留各只有 node_modules 下 354 个目录和 675 个目标在本份依赖树中的目录联接，没有普通文件。核实类型、归属和原始绝对路径，移入系统回收站。再核工具目录的逐文件清单与摘要 `6f6d18521048`，整体回收，复查原路径均已撤下和回收站原始位置。原件仅追加本轮评审并更新索引。未暂存、提交、推送或合并。

## Round 10 -- 2026-12-22

**Changes requested · 风险 Medium**。上轮 C-411 的原路径已修复，C-408 保留非阻塞建议。短屏上，玩家回到舞台后趁空档再次翻读，下一人开口时正文被全部裁掉（C-412）。隔一段时间才有下一句时，收起记录还会让展开键和键盘焦点一起移出视野（C-413），两项均阻塞 AC-2。

### 空档中改变主意，翻到一半后仍被带回舞台（C-412，阻塞）

玩家先查 3 号说过什么，又回去听 6 号。等 6 号讲完，玩家在记录里翻到 4 号的发言。7 号一开口，刚才的字和其他正文一起消失，舞台上的人名、台词反而在视野里。这里最后一次操作是翻读旧话。按 FR-54、UI-7、032 AC-2 和测试策略「第九轮返工」的主动翻页要求，应当保留正在读的文字。

1. 568×320，普通动效。6 号（#38）正在讲，等待 0 条。按 Home 到 #35，或列表 End → Esc → 公开事件 → 点「2 号放弃遗言」。等 850ms 确认首字和首行可读。将鼠标移到「公开发言」中心，滚轮 -1400，等 700ms 验证舞台台词首字命中，列表仍有焦点。
2. 结束 #38，等「当前发言」消失且记录中仅有一条 #38，再等 650ms。初始 #35 可见。此时在列表中心滚轮 +86，或用 PageDown 翻页。等 650ms 记录完整可读的第一个字和列表偏移，确认列表未到底。Chrome 两种操作分别到 #36 的字符偏移 0、30，距末尾还有 423、393px。
3. 单独追加 7 号（#39），待序号和「还有 0 条」正确再等 950ms。列表仍有焦点、文档偏移仍为 0、提示仍为「有新发言 · 1 条」，但原字命中为空，`readableLine(page, 'any')` 也返回 false。再按 Home 并等 350ms，才看到第一条。未提交动作。

| 入口 | Chrome | Firefox | WebKit |
|---|---|---|---|
| 568×320，查原话后返回舞台，再用 PageDown | 352.3 / 268 | 352.1 / 268 | 359.1 / 268 |
| 360×420，Home 后返回舞台，再用 PageDown，减少动效 | 415.9 / 367.2 | 415.7 / 367.2 | 422.6 / 367.2 |
| 568×320，Home 后返回舞台，再用滚轮 | 352.3 / 268 | 352.1 / 268 | 359.1 / 268 |
| 720×360，同上，减少动效 | 375.6 / 308 | 375.6 / 308 | 382.6 / 308 |

数值为列表上沿 / 主区下沿，单位 px。adj 首轮两项 Firefox 滚轮手势在追加 #39 前列表偏移仍为 0，未计入产品错误。extra 复验等 #38 入列 750ms，移入列表并停 850ms，记录 wheel 事件目标和增量，待滚轮生效 780ms 后读取偏移。两种尺寸三端均只接收到一次列表内增量 `[86]`，列表确实滚动 86px 并读到 #36 的首字。再单独送达 #39，900ms 后六例均无一整行可见，表中 Firefox 滚轮数据取自这次有效复验。首轮两次未滚动的确切原因未确认。

**对照**。同一局只去掉回舞台那次滚轮，再分别用 +86、PageDown，三端 6/6 仍可见同一字。保留回舞台步骤，空闲时改用 Home 或 End 后 Home，6/6 也正常。单纯回到舞台而未再翻读的对照见 C-411。

**位置与建议**。`src/client/use-history-origin.ts:13–31,35–50` 只从播放中的外层滚动判断离开，通过阅读布尔值、折叠、显式请求和跳转重置。读者继续翻同一页旧话时，`src/client/components/SpeechFeed.tsx:196–217` 改了内部位置，但已读条数不变，滚轮或 PageDown 不会像第 293–316 行的 Home、End 那样触发新的阅读请求。于是空档结束时沿用了较早的离开标记。建议在确认玩家主动滚动列表后更新阅读意图，区别于尺寸变化和程序恢复引起的滚动。保留主动回舞台后没有再读、只改焦点、返回末尾和半屏位置的反例。

### 有空档的下一句播放时折叠，展开键和焦点一起被裁掉（C-413，阻塞）

上一位讲完才等来下一位，玩家收起记录想多看一眼播报。刚才还在手边的展开键消失了。按键用户失去可见焦点，触屏用户需要再找一次记录。违反 032 AC-2 对主动折叠后展开键可见的要求，也涉及 FR-51、NFR-6、UI-7 与 C-308。

**播报恢复后再收起**。#38 正在讲，只有这一句。列表按 Home，600ms 后核对 #35。结束 #38，等 600ms 再追加 7 号。#39 上台后等 600ms，首行和「收起记录」均在视野内。实点按钮中心一次，或从列表用 Shift+Tab 到按钮再按 Enter。等 `aria-expanded=false`，650ms 后量同一个按钮及焦点，不再滚动。

| 尺寸与操作 | Chrome | Firefox | WebKit |
|---|---|---|---|
| 568×320 点击或 Enter，主区下沿 268 | 321.8–347.6 | 321.8–347.6 | 328.8–354.6 |
| 720×360 Enter，主区下沿 308 | 339.8–365.7 | 339.8–365.6 | 346.8–372.7 |
| 360×420 点击，主区下沿 367.2 | 354–379.8 | 354–379.9 | 361–386.8 |

表中为展开键上、下沿，单位 px。两档横屏全部在主区下方，键盘焦点仍为该按钮。360×420 三端均被下沿截断，Chrome、Firefox 中心仍可命中，WebKit 中心已在主区外。WebKit 鼠标点按后没有给按钮键盘焦点，键盘路径则有。横屏再按一次 Enter 能恢复正文。实际点按的组在记录失败位置后才尝试滚动并由定位器点击，不能据此认定按钮最初可达。

**对照**。568×320 只改变 7 号到达时机，改为同批已有 #39。鼠标、键盘三端共 6/6 成功。折叠后主区偏移分别为 84、84.6、91，展开键下沿不超过 264。360×568 走有空档的点击也 3/3 成功。

**先收起再等下一位**。另在 568×320、720×360 按 Home 后，6 号仍在讲时用 Shift+Tab 和 Enter 收起。展开键可见。#38 播完 650ms 仍可见，#39 单独出现 625ms 后，三端共 6/6 展开键中心均无法命中，键盘焦点仍在该键。以 568×320 Chrome 为例，展开键从 y=237.8–263.6 变为 99–124.8，再到 321.8–347.6。360×568 对照 3/3 通过。

**触摸与返回**。两档横屏在空档后用 Playwright 触屏点中心收起，三端 6/6 点不到新的展开键。把鼠标移到主区左上角内 4×6px 处，实际下滚 1200，等 650ms，均能再找到按钮中心并用触摸重开。360×420 另测减少动态效果、键盘折叠，三端整框未能完全显示，WebKit 中心也无法命中。上述 extra 18 项都能在额外滚动或键盘重开后读到 #35，未发生行动。

**位置与建议**。`src/client/use-history-origin.ts:20–33,35–50` 依赖列表节点注册和清理外层属性。`SpeechFeed.tsx:249–265` 折叠时卸下列表。原先 `src/client/styles/compact-history.css:223–238` 从下方起算的布局切回 `phone-discussion.css:5–33` 从上方起算的网格，主区仍在 0，展开键已排到整块台词下方。自动化 `record-jumps.ts:307–361` 空档后上滚并继续听，`reading-space.ts:68–85` 另测开合，两者之间缺了先恢复播报再收起的组合。建议保留稳定的展开入口或在用户折叠后让主区刚好显示该键。测展开键整框、真实命中和键盘焦点，再实际重开检查原字。不可把所有新消息都改成自动滚动。

### 版本和核查范围

本轮为全新上下文独立评审，未参与实现。原件 `C:/Users/10713/AppData/Local/Temp/howl-r32-read-c83e`，分支 `codex/rfc-032-readable-discussion`，入口状态 `Implemented`。索引 §3 与 RFC 抬头直接前置一致，012、016、025、026 在 §2 均为 `Reviewed`。按 PRD 的 game + web app 检查，采用 FR-51、54，D63–65，F66 及 C-308 的真实可见和点击要求。按 C-310 在点击「开始一局」前核算首屏请求。

第 4 轮在 CR-030 后做过完整评审，后续各轮有可追溯的待审提交和记录。依 REVIEW-PROMPT §2 窄复核 C-411、C-408，重验 14 项验收。核对 `bfc2cfafb7ecdfc424ba22ba3797516906520252..25e0cd9a5924d40b4ab200fcba15c21fcf61436d`，只有一个提交，10 个文件与本轮 FILES CHANGED 相符。产品改动在 `SpeechFeed.tsx`、`use-history-origin.ts`、`compact-history.css`，测试为 `browsers.spec.ts`、`record-jumps.ts`、`mobile-reading.ts`，文档为测试策略、索引、目标 RFC 和第九轮报告。相邻操作涵盖菜单跳转、折叠展开、播报续接、主动翻读、返回舞台及受阻声音回退。关联 013 AC-4、033 AC-7、035 AC-7 和 036 的阅读约束。

用 `git worktree add --detach` 从本轮提交建立独占副本。均在 `C:/Users/10713/AppData/Local/Temp/` 下，`hr3210-7ae2f` 为全量副本 f，`hr3210-7ae2p` 为探针副本 p，`hr3210-7ae2s` 为工具和输出目录。三处 HEAD 相同，`git status --porcelain --untracked-files=all` 均为空，无补丁或待叠加文件。按 `git ls-files -z` 的次序把相对路径、NUL、文件 SHA-256 组成一行，以 LF 相连，752 项清单的 SHA-256 均为 `ff7d4be95c093f8a4250f670dc1573759d8b85f567fbb7402cdcf3ed8d803c31`。索引条目 `git ls-files --stage -z` 的摘要均为 `ec123cd284ba`，依赖锁 `69c467b75540`，包含相同构建和测试设置。

Windows，Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg 9.0.2。分别安装依赖和构建，工作树内的依赖、Vite、Vitest、构建产物、测试输出及对局数据各自隔离。全量与探针执行分开，临时文件和 Node 编译缓存另分 `tf`、`tp`。f 的 E2E_PORT、PERF_PORT 为 49300、49301，p 为 49302、49303。与同机工作树错开完整测试和系统朗读。浏览器端使用本机 Chrome 及 Playwright 的 Firefox、WebKit，服务配置脚本 AI。Node 实验代理和 Playwright 颜色变量警告未影响命令退出。

### 本轮独立实跑

以下除另列外均在 f 执行。

| 命令和筛选 | 退出码 | 关键输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 各 0 | 两处均为 `resolved 281, reused 281, downloaded 0, added 281, done`，分别 `12.6s`、`11.2s` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx --maxWorkers=2` | 0 | `Test Files  7 passed (7)`、`Tests  80 passed (80)` |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0 | `tsc -p tsconfig.json --noEmit` 等三个配置和 `eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`、`Tests  1642 passed (1642)`、`133.24s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`161.31s` |
| meta 执行的 `pnpm exec vitest run --project unit --coverage` 与 `coverage/coverage-summary.json` | 0 | 行 `1129/1165 (96.9%)`、分支 `890/996 (89.35%)`，超过 TEST-2 的 90% 和 85% |
| `pnpm build` | 0 | `index-HwybRvIb.css 77.11 kB │ gzip: 14.47 kB`、`App-BBPqe7Ey.js 223.86 kB`、`dist/server/index.js 368.56 kB`，`built in 531ms`、`built in 222ms` |
| `pnpm test:perf` | 0 | `3 passed (5.8s)`，五次冷启动用例共耗时 `(2.0s)`，未打印实测中位数 |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0 | `OK：21 个固化技能与 lock 一致`、`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`，含 14 条跨 RFC 分布和 1 条 F45 延后 |
| `git diff --check bfc2cfa HEAD`、`git diff --exit-code bfc2cfa HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 各 0 | 均无差异输出。核对时 main 为 `96977c14` |
| `pnpm test:e2e` | 0 | `Running 159 tests using 1 worker`、`159 passed (12.9m)`。Chrome 75、Firefox 42、WebKit 42。开局、发言到投票分别 45.1、52.3、19.8 秒。新增「播报中间有空档」三端分别 1.8、1.6、3.7 秒 |

### 逐条验收

下表按待审提交列出本轮实跑的断言。组件用例位于 `tests/client/`，浏览器用例位于 `tests/e2e/`。测试策略第 13、14 行标明的历史样本与本轮实测分开。

| AC | 结论 | 退化时会失败的检查 |
|---|---|---|
| 1 | PASS | `ux-fixes:84–93` 核对根节点和对局主题的昼夜属性。`a11y:113–157,197–279` 检查六位边框色、七种前景搭配三个背景、主按钮渐变、选中和悬停合成色，低于 4.5 即失败 |
| 2 | FAIL | `game.spec:201–290` 同局发言和投票测 360×720，无横滚，内外两层均允许滚动，裁切后高度大于 60，实际行数和偏移为正。`readable-history:46–155` 取整行文字与祖先交集并检查左中右三点，滚轮至首、End 至末。`mobile-reading`、`reading-space`、`reading-keys`、`reading-position` 检查身份、折叠、同步、翻页和当前字。`playtest-ui:170–235`、`reading-state:30–132` 检查频道、滚动及重复计数。`record-jumps:307–361` 检查空档、思考和读者返回舞台。正式用例通过，新增两种顺序失败，见 C-412、C-413 |
| 3 | PASS | `game.spec:293–332`、`readable-history:4–44` 在 1280×800 和 1100×800 实点菜单前先量所有裁切容器和按钮中心命中，Esc 关闭后检查菜单焦点和主区下沿 |
| 4 | PASS | `game.spec:242–247` 断言提示可见、样式未隐藏、发言框为空。`a11y:281–301` 禁止隐藏输入提示。`voice.spec:122–143` 等待时快进和提示可见，不能提前出现候选和弃权 |
| 5 | PASS | `ux-fixes:103–112` 对应 4 号开始思考后出现席位提示，done 后消失。`reading-state:52–62`、`mobile-reading:157–210` 在同步、折叠、身份和待确认时验证提示与其他操作共存 |
| 6 | PASS | `ux-fixes:117–188` 看 18 秒、排除 10 秒，检查选中类及全局选择器、狼聊输入类、刷新后余 5 秒和超过门槛立刻可准备。`ux-fixes-home:154–159` 验证字数、发送与清零 |
| 7 | PASS | `ux-fixes:217–226` 两次真实点击各调用一次 start 和 stop，停止入口可用。`recording-layout:17–190` 与 `voice-input.spec` 测 301 字、转屏和失败，核对草稿、预览、可见正文、焦点和无代发 |
| 8 | PASS | `ux-fixes:234–340`、`ux-fixes-home:194–202` 查顶层结果先关、输入法、重复键和单步播报。`playback-keys:95–152` 正常与受阻时各测台词和四按钮，检查迟到回调、序号、余句、菜单、末句焦点及零动作。`voice-stage:258–279` 保留下一条按钮焦点和连续播放状态。C-408 单列 |
| 9 | PASS | `ux-fixes:393–394` 查菜单关闭和目标序号 5，`ux-fixes-home:46–47` 查 5 号提问，排除 1 号。`event-panel:348–397`、`spectator:95–150` 查无目标禁用、同文遗言和重复跳转。`record-jumps:17–102,189–361` 验证当前、排队、历史及播放交接时的原话首字、焦点、动效、返回舞台、End、零动作。菜单直接定位成功。此后主动离开又继续翻读的缺口计入 AC-2 |
| 10 | PASS | `ux-fixes-home:89–114` 查默认屠边和禁用样式，`game.spec:180–197` 核对实际请求 `slaughter-all`、`scripted`。`Home.tsx:18,197–220` 引用 TERMS |
| 11 | PASS | `a11y:32–52,281–314` 查焦点轮廓、减弱动效的录音按钮，排除裸 outline、:has()、旧夜间舞台、羊皮纸和弹窗硬编码色、PhaseClock 与调试输出 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–76` 检查五个身份及两个空的违规集。`a11y:316–330` 递归统计所有前端源码和 CSS，超出 400 行即失败 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 验证入口与客户端产物隔离、五次冷启动各下载超过 50,000 字节、无角色图和 API 请求、中位数不超过 2 秒。引擎无差异 |
| 14 | PASS | 见实跑表，含构建、覆盖率、追踪与三引擎完整测试 |

### 复现方法与检查记录

附加用例仅在 p 的 `tests/e2e` 临时增加。参照 `record-jumps.ts:105–164`，种子 13，用引擎开局并跳过竞选，依次输入白天发言，断言无 REJECTED，向界面返回 1 号的 `project` 结果。3、4、5 号为历史，#35 为「第一句是三号发言。」，其后使用原夹具的长文本。单句场景首次只送达 6 号的 #38，等待 0 条。除连续换人的对照外，用 `__finishVoice()` 模拟当前语句真正结束，再单独提供下一份投影。界面经原有轮询收取，未向对局发送行动。

按 `readable-history.ts:46–85` 求整行和所有裁切祖先的交集，分别核对左、中、右三点。首字另取 Range，检查完整高度及中心命中。中段参照 `reading-position.ts:7–37` 以可见序号、字符偏移重新查找同一个字。使用实际按键、指针、触摸与滚轮。在观察故障之前不写 scrollTop 或用程序滚动代替操作。以下每轮临时文件均比较源、运行时和移出副本时的 SHA-256。摘要列前 12 位。

| p 中的命令 | 摘要 | 退出码和关键输出 |
|---|---|---|
| `pnpm test:e2e tests/e2e/hr3210-adj-7ae2-browsers.spec.ts` | `1bb32b50b83d` | 1，`22 failed`、`41 passed (5.8m)`。10 项在第 211 行看不到记录，10 项在第 243 行点不中展开键，另 2 项 Firefox 在第 203 行未产生列表偏移，未进入产品断言 |
| `pnpm test:e2e tests/e2e/hr3210-orig-7ae2-browsers.spec.ts` | `4118067a8187` | 0，`51 passed (4.6m)`，原话与返回舞台 45 项、声音回退观察 6 项 |
| `pnpm test:e2e tests/e2e/hr3210-extra-7ae2-browsers.spec.ts` | `156662e9ca7e` | 1，`21 failed`、`3 passed (3.1m)`。三端共 13 项展开键中心无法命中、2 项边缘裁切、6 项滚动后无可见记录，对应第 238、239、270 行。360×568 键盘对照 3/3 成功 |

在 adj 的 41 项通过中，有 18 项专门检查收到一条新话后，键盘可到新增提示并继续翻回开头、从菜单重新查同一句，或在 720×360、360×420、360×568、360×720 用 Shift+Tab 返回快进本轮。逐项确认对应字形、焦点、按钮中心、播报结束后入列一次、提示更新及无动作。其余对照见下文。

### 上轮原路径与对照

**C-411**。三端 45 项，覆盖上轮的 27 个失败路径、正常高度与主动离开记录。

- 开始播报时先查。568×320 用 Home 和菜单，720×360 用 Home，360×420 用菜单，另测 360×568 的 Home、360×720 的菜单。菜单从记录末尾按 Esc 打开，选「公开事件」的「2 号放弃遗言」，核对 #35 已高亮、菜单关闭、列表接焦。850ms 后检查正文。#38 播完并只入列一次，等 650ms 再单独追加 7 号。#39 出现且剩余 0 条，900ms 后测量。18/18 不必重复按键即可读到 #35。
- 空档才查。#38 播完 650ms 后，用 568×320 的菜单和 Home、720×360 的菜单、360×420 的 Home、360×568 的菜单和 360×720 的 Home。等 900ms，#39 出现后 1.2 秒测量。再按 Home 350ms 后结束 #39，入列 500ms 后单独发来 8 号，900ms 后复测。18/18 两次均能读原话。
- 568×320 播空后不聚焦列表，在列表中心滚轮 -1400，550ms 后核对首行。#39 上台 950ms 后焦点仍在别处，首行仍可读，3/3 成功。
- 同尺寸改为先 Home、等 600ms、在「公开发言」中心滚轮 -1400，700ms 后读到 6 号并保持列表焦点。分别让 7 号已排队、或等 #38 播空 650ms 才到。#39 出现 900ms 后，三端主区仍在 0，能读到台词首字，这 6 项均通过，保留 C-410 对照。

前三组在 568×320 收到 #39 后，#35 首字纵坐标分别为 Chrome 194.8–214.8、Firefox 195.0–215.0、WebKit 196.1–216.1，主区下沿 268。主区滚动为 0、0、-1，文档均为 0。原有操作另有下方反向验证。先回舞台又再翻读是新增触发顺序，见 C-412。

**C-408，保留非阻塞建议**。`playback-keys.ts:6–92` 的受阻替身只返回 Promise。先 NotAllowedError，点击后通过 old-audio 触发 NotSupportedError，不派发原生媒体错误，5.3 秒后三端的 [序号，[合成次数，音频事件]，开启声音按钮数，下一条按钮数] 都是 `["2",[0,null],0,1]`。

第二组只拦第一次播放模拟 NotAllowedError，浏览器使用原生 Audio 解码无效测试音频，合成用替身计数。三端都先得到 `["2",[1,["blocked","error"]],1,0]`。浏览器已接手朗读，按钮仍让玩家开启声音。再点后均为 `["2",[1,["blocked","error","NotSupportedError"]],0,1]`。两种顺序共 6 项，Esc 均进 #3、剩 4 条，未打开菜单或提交动作，未见 AC-8 失效。不能据仅模拟播放拒绝的路径推断真实音频永久卡住。

`VoiceStage.tsx:172–201,215–229,289–303` 在回退时未同步移除本句受阻标志，`GalgameStage.tsx:268–278,318–336` 据此决定提示和下一步操作。依 025、027 的回退约定和 032 实施记录，随 035 核查清除过期提示、同一句只回退一次及旧语句回调隔离。

### 反向验证及恢复

先在 f 独立完成全量，再在 p 执行。每次读取当前文件字节备份并检查替换目标只出现一次，`git diff --unified=0` 核实仅改一个文件的一行，测后核对临时摘要，恢复备份并检查完整 SHA-256 和工作区。下表列摘要前 12 位。

以下各行共用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '播报中间有空档'`，对应 `record-jumps.ts:307–361`。整组开始前退出 0，`3 passed (20.0s)`，还原后退出 0，`3 passed (20.7s)`。五处注入均实际命中目标行为，退出 1，预期 true 实得 false。

| 单处临时改动 | 原件 → 改动 → 还原 | 定向失败 |
|---|---|---|
| A `use-history-origin.ts:28` 空档时不保留阅读状态 | `4acccd24a1d7 → 877577379fa6 → 4acccd24a1d7` | 三端第 341 行「空档后继续读原话」均失败。结合原路径复验，C-411 原报告中的操作已修复 |
| B 同行忽略玩家主动离开 | `4acccd24a1d7 → 221575436f16 → 4acccd24a1d7` | 三端第 358 行「主动滚回舞台后继续听新句」均失败 |
| C `SpeechFeed.tsx:144` 一屏能装下就跟随末行 | `fb228bde4831 → 967b02f59aee → fb228bde4831` | 第 325 行「桌面列表缩短仍可读选择的原话」，Chrome 和 Firefox 失败，WebKit 通过。见下方补证 |
| D `use-history-origin.ts:3` 把思考也算成正在说话 | `4acccd24a1d7 → d83e16dc6ed1 → 4acccd24a1d7` | 三端第 358 行均失败 |
| E `compact-history.css:226` 将 column-reverse 换成 column | `8200ec0513c7 → 8664aa98ee8f → 8200ec0513c7` | 三端第 348 行「上滚后能读到台词首字」均失败 |

**C 的补证**。用 `pnpm test:e2e tests/e2e/hr3210-desk-7ae2-browsers.spec.ts`（摘要 `1900a966dcbf`）独立核对 1366×768、1366×800、1366×840。减少动态效果，先用菜单定位 #35，再让 #38 出现。立即量列表并在 750ms 后重测首字、整行、焦点和行动。原样退出 0，`9 passed (37.2s)`。第二次单独注入 C，摘要与上表一致，退出 1，`9 failed`，第 158 行「原话保持完整」三端全部失败。还原后退出 0，`9 passed (35.0s)`。

以 768 高为例，初始内容和可用高度均为 358px，舞台出现后可用 156px。待审版和恢复版均保持滚动 0、首字距列表顶部 19px。注入后 Chrome、Firefox、WebKit 分别滚到 175、172.1、172px，首字到达 -156、-153.1、-153px。正式用例的 WebKit 单次未拦截 C，具体差异未确认。建议正式断言确认高度确已变小、整行可读，再在布局稳定后检查同一字。这处测试改进不影响 A 对 C-411 的双向复验。

### 五维结论与建议

| 维度 | 结论 | 依据和建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | 13 项通过。AC-2 有两处阻塞。C-412 要求尊重玩家最后一次翻页，C-413 要求保留可见、可操作的展开键。改动和第九轮返工说明匹配，事件、接口及前置契约没有改变。修复时保留 C-410 和 C-411 对照 |
| RULES | FAIL | 两处违反 UI-7 可见、命中及继续阅读要求。按 FR-51、FR-54、NFR-6、F66、UI-7 与 C-308 处理。无新增产品取舍。引擎、动作、计时与服务端未改，未触及 ARCH-1、ARCH-11 的边界和 §6 未裁决分支。RUL-20 至 23 的确认逻辑不受布局变更影响。建议对折叠与阅读同时测文字和焦点 |
| 安全 | PASS | `App.tsx:87–94,147–160`、`GameStageColumn.tsx:59–95,123–133` 沿用观察者投影与频道筛选。`EventPanel.tsx:38–52` 的跳转依据公开事件。新增逻辑仅读取 DOM 和阅读状态，未改语音内容、日志、密钥、复盘 reason 或身份权限。未见新的 HTML 注入、写请求或 SEC-1、5、8、AI-5、RUL-21 暴露面。保留私聊与旁观者对照 |
| 性能 | PASS | 构建、首屏预算通过，未加依赖或请求。`use-history-origin.ts:35–50` 使用被动滚动监听，播放时读两处矩形。建议继续限制测量范围，避免随轮询重复写滚动位置 |
| 可维护性 | NEEDS WORK | 行数与静态检查通过。外层播放位置、列表内部偏移和折叠状态分别变化，现有组合不足。建议复用分批提供投影的夹具，覆盖上述两种顺序和反例，补强桌面断言。C-408 随 035 跟进 |

**未验证**。所有适用必跑命令均已完成。未检验实体手机、真机 Safari、独立 Edge、系统软键盘、读屏软件、真实麦克风或听感。未调用付费模型和生产云语音。探针中的两次 Firefox 滚轮未生效、一次 WebKit 正式用例未捕获故意注入的退化，确切原因未证实。相应行为已另取实际滚动、尺寸与字形证据。

**N/A**。回合制浏览器游戏，本轮未涉及商店或原生应用、手柄、持续成长与存档迁移、实时帧率预算、SEO、账号、数据库或独立 SDK。引擎和编排无变更，032 测试计划没有额外大批量无界面对局要求。

### 核验与收尾

采用 SUBAGENT-REVIEW §3 的双副本复跑规则。先在 f 完成本轮全部必跑项，再仅在 p 做临时检查和单处注入。移出临时用例后核对原件、f、p，三者 HEAD、索引、空状态、依赖锁和 752 个受控文件摘要均与开始时一致。全量副本未注入，定向测试在探针副本改前、恢复后均通过，五处退化均有实际失败证据，故省去恢复后的第二次全量。C-412 和 C-413 都在未改产品代码的副本中复现。

按 `git status --porcelain --untracked-files=all --ignored -z` 核对全部路径。f 有 52,239 项，清单摘要前缀 `46c6b54f4769`，p 有 51,683 项，`8fcf7bf69167`。均含安装后的 51,584 个依赖路径、98 个构建文件和一份 Playwright 结果。构建文件逐一比对无差异，清单含内容摘要 `cd60587fe2a9`。f 另有 1 份覆盖率、56 份测试对局日志、19 个 Vite 和 480 个 Vitest 缓存项。首遍盘点未识别后者，核实 Vitest 默认缓存目录、478 个模块缓存、标记和元数据后复核，遗漏及未知项均为 0。49300–49303 无残余监听。

两次 `git worktree remove` 均退出 0，Git 登记消失。分别检查 Windows 剩余目录，仅含 node_modules 下的 354 个目录和指向本份依赖树内的 675 个目录联接，普通文件 0。按绝对路径与摘要复验后整体移入系统回收站。核对原件与暂存区不变，再核临时工具目录的 3,797 个文件及摘要 `a50908261c55`，无链接，整体回收。三处均核实回收站原始位置及原路径消失。原件只追加本轮评审及更新索引，未暂存、提交、推送或合并。

## Round 11 -- 2026-12-23

**Changes requested · 风险 Medium**。待审 `e181ee72`，上轮 C-412 和 C-413 的原路径通过正反验证，C-408 保留非阻塞建议。完整门禁全部通过，但短屏上打开身份后折叠、滚回舞台后继续听、跳转刚开始时换句，分别会看不到展开键、新发言人或选定的原话。C-414、415、416 阻塞，涉及 AC-2 和 AC-9。

### 打开身份卡后收起记录，下一人开口时看不到展开键（C-414，阻塞）

1. 360×420、普通动效，只有 6 号（#38）正在讲。用下文种子 13 的夹具，列表 Home 到 3 号的原话。点「我的身份」中心，保持身份卡打开。用 Tab 经菜单和舞台工具到「收起记录」，确认按钮中心命中。按 Enter，等 500ms。这时看得见「展开记录」。
2. 结束 #38，确认舞台消失，过 600ms 才送入 7 号（#39），等 700ms。身份仍展开，按钮仍有键盘焦点。主区底边约 367px。原先按钮占 336–363px，Chrome 此时在 412–438px，Firefox 在 408–434px，WebKit 在 425–451px，连一部分都看不见。三端中心均无法点到。焦点未丢，盲按 Enter 仍可重开，身份卡收起，原话首行可读，#38 只有一条。
3. 同尺寸若 #39 已排队，或改为 360×568 留空档，三端均可见。横屏另测 568×320 与 720×360，WebKit 两种在空档已看不到中心，Firefox 在 720×360 串行复测失去中心，早先并发测量未稳定出现。Firefox 568×320 中心可达但底边越界约 2px。Chrome 两种横屏中心都能命中。身份卡收起时的对照见 C-413。

`compact-history.css:247–257,265–272` 的折叠布局排除 `.app__main--identity`，`phone-discussion.css:69–92` 仍让身份和舞台分行。按钮在 `SpeechFeed.tsx:252–264`。按 FR-51、NFR-6、UI-7、C-308 和 032 AC-2，保持身份卡打开也应让折叠入口留在主区。建议在该布局为展开键保留可用空间，跨空档检查整框、中心和焦点，实点或触摸重开，并保留排队及普通高度对照。

### 已经滚回舞台，空档过去仍被带到记录底部（C-415，阻塞）

1. 720×435，只有 #38 正在播。普通动效下在列表按 Home，或在减少动效下 End → Esc → 公开事件 → 点「2 号放弃遗言」。850ms 后确认 #35 可读。指针移到「公开发言」中心，滚轮 -1400，等 700ms。三端主区滚动偏移由约 102、102、108px 归零，6 号人名和台词首字均完整命中。记录没有整行可读，仅列表上沿约 8.6、8.9、1.9px 露在主区内。
2. 结束 #38，确认舞台消失，等 650ms。不翻页、不点列表，追加 #39，再等 800ms。两种入口共 6/6 转为 `data-resume-history` 和 `column-reverse`。主区上沿在 96、96、103px，7 号人名却在约 51–74px，完全被裁掉。首字上沿约 92.6、93.1、93.1px，字中央能点中但上沿均不能命中。此时列表有正文。再向上滚才恢复人名和首字。
3. 换为 720×420，或同高时 #39 已排队，三端都能继续读台词。空档里若真的按 PageDown 翻读，则保留 #36 的同一个字，三端字符索引分别为 147、147、95。另测 720×450，三端台词首字可见但人名中心仍被遮住，720×470 仅 WebKit 人名中心不可达。

`use-history-origin.ts:27–30,37–44` 按列表外框是否只剩 1px 以内判断玩家已离开。还露着边框就可能保留从底部读记录的选择，`compact-history.css:226–243` 据此从主区底部显示。按 FR-54、UI-7、C-308 和测试策略 032 第九、十轮返工要求，主动回到台词后应能继续看发言人及台词。建议结合主动回到舞台、正文实际可读性判断，保留后续重新翻读的优先级。覆盖主区上下界、人名、首字上下缘及仅有列表边缘可见的对照。

### 菜单跳转刚开始，换人后原话和新发言提示一起消失（C-416，阻塞）

1. 568×320、普通动效。只有 #38 在播。列表按 End，Esc → 公开事件 → 点「2 号放弃遗言」。沿用 `record-jumps.ts:234–251` 的滚动时机，在 #35 已高亮且列表偏移首次变小时用 `__finishVoice()` 结束 #38。无下一句排队，菜单自动关闭，等舞台消失、历史里只有一条 #38，再等 650ms，确认 #35 首字可读。
2. 追加 #39，等 900ms。Chrome 与 Firefox 的高亮和焦点都在，列表上沿却约为 352px，主区在 268px 结束，没有一整行可读，也没有「有新发言 · 1 条」。720×360 为 372 / 308px，360×420 为 391 / 367px。串行六项全部复现。再按 Home 均可找回原话。全程文档未滚动，无行动请求。
3. Chrome 568×320 从列表偏移 230 到 229px 时结束，空档有原话，随后主区未标记 `data-resume-history`。568×320 换成首个滚动事件后 90 或 600ms 结束，或减少动效后立即结束，三端九项均保留原话和提示。WebKit 普通动效首个事件已明显离开末尾，也通过。360×720 三端仍能读原话，Chrome 首次移动 1px 时没有新发言提示。
4. 为排除只在同一个事件回调才出现的问题，另在首个符合条件的滚动后用 `setTimeout(advance, 0)` 结束。四组尺寸三引擎共 12 项，其中 Chrome 四项、Firefox 两项没提示，距末尾为 0.35–1px。除 Chrome 360×720 外这五项也读不到原话。另 6 项结束时距末尾均已超过 2px，全部正常。对照组从起点移动至少 3px 再异步结束，12/12 通过。

`SpeechFeed.tsx:143–157` 开始跳转，`196–218` 把离底不足 2px 的滚动判为跟随末条，清空阅读计数。`90–98` 的 `finishJump` 只恢复原话位置，未同时恢复阅读计数。观测结果符合这一分支与 `use-history-origin.ts:27–30` 的衔接。按 FR-54、UI-7、032 AC-2 和 9，主动跳去查的那句话应能继续读。建议在程序跳转完成前保留目标和已读状态，监听换句、重排与滚动完成，仍允许玩家自己按 End、滚动或点击改选。补充「跳转最初几像素结束本句 → 空档 → 下一句」的断言，检查正文、计数和焦点。

### 范围与版本

全新上下文，未参与实现。按本机日期 12 月 22 日开始，23 日完成。原件 `C:/Users/10713/AppData/Local/Temp/howl-r32-read-c83e`，分支 `codex/rfc-032-readable-discussion`，进入评审时为 `Implemented`。核对 `RFCS.md` §2 和 §3，直接前置 012、016、025、026 与 RFC 抬头一致，均为 `Reviewed`。采用 PRD 的 game + web app 检查。以 FR-18、51、54，NFR-6，D63–65，F30、40、66、69 和 C-308 的可读、可点要求核验。按 C-310 在点击「开始一局」前核算首屏零请求。

第四轮按 CR-030 完整重验，`git merge-base --is-ancestor` 逐对核对 `897f760 → 3d54cae → 83e07e6d → 933555fe → e1641e51 → bfc2cfaf → 25e0cd9a → e181ee72` 均退出 0。本轮依 REVIEW-PROMPT §2 窄复核 C-412、413、408 和相邻操作，保留 14 条验收。检查 `25e0cd9a5924d40b4ab200fcba15c21fcf61436d..e181ee72cfe2885b98bebb62d47bf7d4a225a826` 仅一提交，10 文件，416 行增加、33 行删除。产品改动为 `SpeechFeed.tsx`、`use-history-origin.ts` 和 `compact-history.css`，测试为 `browsers.spec.ts`、`record-jumps.ts` 和 `reading-position.ts`，其余为 032 说明、测试计划、索引和第十轮报告，与最新 FILES CHANGED 一致。检查原话、翻读、开合、频道、菜单、身份、播报衔接、错误提示及其键盘和触控路径。涉及 013 AC-4、033 AC-7、035 AC-7、036 的阅读契约。

`git worktree add --detach` 从待审提交建立两个独占副本。以下目录均在 `C:/Users/10713/AppData/Local/Temp/`，`h3211f-89ad` 为全量副本 f，`h3211p-89ad` 为探针副本 p，`h3211x-89ad` 为临时工具和输出目录 x。原件、f、p 的 HEAD 均为 `e181ee72cfe2885b98bebb62d47bf7d4a225a826`，树 `6d0b46b6b60a`。三处 `git status --porcelain --untracked-files=all` 和暂存差异为空，无补丁和额外输入。按 `git ls-files -z` 顺序对每个相对路径和字节 SHA-256 组成的二元数组清单取紧凑 JSON 摘要，752 个文件均得 `2c8ae4d65161acaad831c3783d10fb0af15692fa18c9c52243893a28ce87c05b`。`git ls-files --stage -z` 摘要 `549d8b6cf6d1`，依赖锁 `69c467b75540`，含相同构建与测试设置。

Windows、PowerShell 7.7.0、Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg 9.0.2。f、p 分别安装与构建，工作树内的依赖、Vite、Vitest、测试结果、覆盖率与对局目录相互隔离。进程 TEMP、TMP 分别指向 x 下 tmpf、tmpp，编译与浏览器临时缓存分别写入。E2E_PORT、PERF_PORT 分别为 49300、49301 和 49302、49303。与同机工作树错开完整测试和系统朗读。Playwright 用本机 Chrome、配套 Firefox、WebKit，服务使用 `HOWL_FAKE_AI=1`。

### 本轮实跑

除另列外在 f 执行，表内为实际关键输出。Node 的实验代理警告与 Playwright 的 NO_COLOR 提示保留，均未导致退出。

| 命令与范围 | 退出码 | 输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 各 0 | 两处 `Packages: +281`，依赖清单各 51,584 项，摘要 `f1c46d5e8978` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx --maxWorkers=2` | 0 | `Test Files  7 passed (7)`、`Tests  80 passed (80)` |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0 | 三个 tsconfig 的 `tsc --noEmit` 与 `eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`、`Tests  1642 passed (1642)`、`91.77s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`119.74s` |
| meta 内的 `pnpm exec vitest run --project unit --coverage` 与 `coverage/coverage-summary.json` | 0 | 行 `1129/1165 (96.9%)`、分支 `890/996 (89.35%)`，通过 TEST-2 |
| `pnpm build` | 0 | `index-BgZekfN4.css 77.85 kB │ gzip: 14.58 kB`，`App-DQKxMINM.js 224.03 kB`，`dist/server/index.js 368.56 kB`，`built in 411ms` 和 `built in 219ms` |
| `pnpm test:perf` | 0 | `3 passed (6.3s)`。五次冷启动用例耗时 `(1.5s)`，只确认中位数符合预算，输出未报告其值 |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0 | `OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。14 条跨 RFC 分布与 F45 延后 |
| 原件只读 `git diff --check 25e0cd9 HEAD`、`git diff --exit-code 25e0cd9 HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 各 0 | 均无输出，核对时本地 main 为 `96977c14` |
| `pnpm test:e2e` | 0 | `Running 162 tests using 1 worker`、`162 passed (11.0m)`，Chrome 76、Firefox 43、WebKit 43。三端开局到投票依次 47.7、49.9、18.3 秒。新用例「滚回台词后重新翻读」依次 1.7、1.7、3.3 秒 |

### 上轮原路径

额外检查只在 p 的 `tests/e2e/` 临时加入测试文件，源、导入和移出前复核字节。均从执行的网页核实，不改产品代码。对齐 `record-jumps.ts:105–164`。种子 13，先推进竞选与首夜，白天逐项检查引擎未拒绝发言，客户端收到 1 号的 `project`。#35 是 3 号的「第一句是三号发言。」，4 号之后用夹具长句。先有 3、4、5 号历史。除排队对照外，只给 6 号的 #38，等本句真正结束才追加 7 号的 #39。通过 `__finishVoice` 控制朗读结束，其余由页面轮询接收。以 `readable-history.ts:4–87` 检验裁切交集、整行三点与按钮中心，以 `reading-position.ts:7–38` 的序号、字符索引复查同一个字。键盘、滚轮和点击均实际操作，测量前不强写滚动位置。核对文档位置和零行动请求。

`pnpm test:e2e tests/e2e/prior-89ad-browsers.spec.ts --workers=3`，SHA-256 前缀 `b2c6f0aed5b2`，退出 0，`81 passed (2.3m)`。仅独立的路由替身用三进程，正式全量及反证均串行。

**C-412 原路径恢复**。三端各 11 例，共 33 项。

1. 从列表按 Home，或 End、Esc、公开事件、点「2 号放弃遗言」。850ms 后 #35 首字、完整首行和焦点都在。光标移至「公开发言」中心后滚轮 -1400，700ms 后 6 号台词首字可读，列表仍聚焦。
2. 结束 #38，历史仅一条 #38，650ms 后滚轮 +86 或 PageDown。滚轮先移出再进入列表中心，停 850ms，记录命中的 wheel 增量，780ms 后取位置。按键等 650ms。确认未到底，记第一个完整字。单独追加 7 号，序号 #39、还有 0 条，950ms 后检查同一字、完整行、焦点与「有新发言 · 1 条」。
3. 568×320 菜单后 PageDown、360×420 减少动效下 Home 后 PageDown、568×320 普通及 720×360 减少动效下 Home 后滚轮，12/12 都保留 #36 的原字。滚轮均为 86px、字符索引 0。两组 PageDown 的索引分别为 0 或 30、23 或 45。下一人开口后列表上沿 / 主区下沿分别约 185–187 / 268、291 / 367、185–187 / 268、201 / 308 px。
4. 另 21 项涵盖去掉滚回舞台的两条路径、Home、End 后 Home、从末尾 PageUp、只回舞台继续听和 End 后等下一句归入历史。分别保持该字、台词首字或列表末行。反证见 A。

**C-413 原路径恢复**。身份卡未打开时，三端各 14 例，共 42 项。Home 后 600ms 核对首行。分别在 #38 播完、空档后 #39 出现 600ms 再收起，在 #38 仍播时先收起，及两人已排队时换句后收起。键盘从列表经两个频道退到收起键，按 Enter。鼠标与模拟触摸直接点中心。650ms 后查整框、命中、菜单和键盘焦点，实按原键或点中心重开，500ms 后确认 #35 首字和整行、#38 入列一次。展开键纵向区间在 568×320 的 18 例落于 106–140px，720×360 的 9 例在 99–132px，360×420 的 6 例在 138–172px，360×568 的 9 例在 140–174px。反证见 B。打开身份卡后的结果另列。

**C-408 保留建议**。三端各 2 项。按 `playback-keys.ts:6–92` 的替身先拒绝播放，再点击后派发 `old-audio` 令 Promise 拒绝。5.3 秒后，三端 [序号，[合成次数，媒体事件]，开启按钮数，下一条按钮数] 均为 `["2",[0,null],0,1]`。只拦第一次 play 并让原生 Audio 解码测试用无效音频，三端先观测到 `["2",[1,["blocked","error"]],1,0]`，确有浏览器已接手仍提示开启。再点后均为 `["2",[1,["blocked","error","NotSupportedError"]],0,1]`。两种情形 Esc 都只进 #3、还剩 4 条，未打开菜单或提交动作。按 025、027 回退约定，建议 035 核查 `VoiceStage.tsx:172–201,215–229,289–303` 与 `GalgameStage.tsx:268–278,318–336` 的回退状态。切到合成朗读时清除过期拦截标志，同句只回退一次，旧事件不干扰当前句。未观察到 AC-8 失效。

### 单处反证

先在 f 通过全部门禁，再仅在 p 操作。正式定向组用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '滚回台词后重新翻读|播报中间有空档'`，两词以正则或连接，三个引擎各执行两例。注入前退出 0，`6 passed (21.1s)`。逐次取当前待审文件字节备份，确认目标唯一，`git diff --unified=0` 仅改一文件一行。各次退出 1 后复核注入字节，恢复备份并核对完整 SHA-256 与空状态。整组恢复后退出 0，`6 passed (20.3s)`。表内列 SHA-256 前 12 位。

| 探针及命令筛选 | 原始 → 注入 → 恢复 | 失败位置及关键输出 |
|---|---|---|
| A `SpeechFeed.tsx:213` 删除离开列表后再翻读的更新，筛「滚回台词后重新翻读」 | `f95a1a227d95 → 094a0b873ac0 → f95a1a227d95` | Chrome、Firefox 在 `reading-position.ts:184`「再次翻读后仍可读原字」得到 `Received: null`。WebKit 通过，合计 `2 failed`、`1 passed (14.1s)`，专项核实见下 |
| B `use-history-origin.ts:30` 不标记收起的舞台，筛同 A | `70b8faf0a1cc → 1fd256e83627 → 70b8faf0a1cc` | 三端 `reading-position.ts:199`「收起后展开键仍在主区」均得 `Received: viewport ratio 0` |
| C `compact-history.css:158` 把频道窄屏换行的容器高度上限 455 改回 165，筛同 A | `83ca452c44cc → a43e62f9d2f9 → 83ca452c44cc` | 三端 `reading-position.ts:240`「窄屏同步与新发言同时出现仍可读首行」均得 `Received: false` |
| D `use-history-origin.ts:28` 忽略已离开旧话，筛「播报中间有空档」 | `70b8faf0a1cc → d98873a32cd6 → 70b8faf0a1cc` | 三端 `record-jumps.ts:358`「主动滚回舞台后继续听新句」均得 `Received: false` |
| E `use-history-origin.ts:28` 空档时清空阅读位置选择，筛同 D | `70b8faf0a1cc → 3c7c2a65da6e → 70b8faf0a1cc` | 三端 `record-jumps.ts:341`「空档后继续读原话」均得 `Received: false` |

**A 在 WebKit 的覆盖缺口与补测**。`pnpm test:e2e tests/e2e/diag-89ad-browsers.spec.ts tests/e2e/prior-89ad-browsers.spec.ts --project webkit --grep 'trace-stage|continue-568-320-home-wheel-true|continue-568-320-menu-PageDown-true'`。临时诊断文件 `17464af41761` 为正式的 `readAgainAfterSpeech` 增加被动事件与 DOM 记录，另两个用例按 C-412 的实际步骤等待滚动落定。修改前退出 0，`3 passed (19.0s)`。再次单独注入 A，摘要和行号同表，退出 1，`2 failed`、`1 passed (20.7s)`。PageDown 与滚轮均在 `same glyph after gap` 期望 `{"index":0,"seq":"36"}` 实得 `null`。列表上沿 359px、主区下沿 268px，整行不可见。恢复后重新核对文件与空状态，退出 0，`3 passed (19.1s)`。

仍绿的是正式用例。`reading-position.ts:164–174` 只等人名中心命中就结束播放。记录显示 946ms 滚轮时 #39 在场，979ms 先见舞台移除，再收到主区的 scroll，`use-history-origin.ts:37–44` 只在播报中记离开。此后列表确实滚了 86px，#40 出现时仍有 `data-resume-history`。该次未覆盖「已记下离开又回来」的状态变化。建议用主区滚动落定和原话已离开可视区确认前置，保留重新翻读与只听两种结果。A、B 的三端正反证据据此齐备，关闭 C-412、413 的上轮路径。

### 相邻入口与补证

下表命令在 p 执行，测试文件均临时导入。退出 1 分开记录产品失败、探针故意退化和测试步骤不成立。下表列 SHA-256 前 12 位。

| 命令 | 摘要 | 退出码及实测 |
|---|---|---|
| `pnpm test:e2e tests/e2e/edge-89ad-browsers.spec.ts --workers=3` | `0f7637d97edb` | 1，`9 failed`、`24 passed (1.1m)`。打开身份卡后 6 项展开键框越界，另 3 项 720×435 台词首字裁切 |
| `pnpm test:e2e tests/e2e/adj-89ad-browsers.spec.ts --workers=3` | `89f4b5062cc3` | 1，`14 failed`、`55 passed (2.1m)`。跳转中结束播报 4 项丢失原话。有 10 次未到达脚本预期的台词按钮，另查键盘路径 |
| `pnpm test:e2e tests/e2e/confirm-89ad-browsers.spec.ts` | `536742a830b8` | 1，`16 failed`、`20 passed (3.3m)`。6 项展开键中心越界，6 项首字裁切，另 4 项人名中心不可达。见 C-414、415 |
| `pnpm test:e2e tests/e2e/jump-89ad-browsers.spec.ts tests/e2e/stage2-89ad-browsers.spec.ts` | `758b278ec3eb`、`3a62dcbc213a` | 1，`6 failed`、`30 passed (2.0m)`。6 项跳转后无正文。重查键盘路径 15/15 通过 |
| `pnpm test:e2e tests/e2e/threshold-89ad-browsers.spec.ts --workers=3` | `d2495c4e6f2e` | 1，`6 failed`、`18 passed (37.3s)`。5 项首字失败，1 项提示失败。详见 C-416 |

`adj` 中 Chrome 和 Firefox 反向 Tab 会先停在 `.voice-stage__text`，之前直接等舞台表面聚焦，10 项步骤错误不计产品失败。改为按实际停靠点双向走，核对四个工具、台词滚动、Esc 推进、回到展开按钮、重开原话首行，三端各五种尺寸都通过。已排队时在 PageDown 滚动中或落定后换句，18/18 保留原字。另以模拟触摸在 360×320、420、568、720 四种高度及 479×420、480×420、568×320、720×360、1024×600 核对折叠时思考提示、菜单内结束、同步错误、新提示与展开、频道往返和去最新一条，三端共 27/27 通过。

### 逐项验收

以下断言在本轮 f 实跑。组件文件来自 `tests/client/*.test.tsx`，浏览器文件来自 `tests/e2e/*.ts`，其余单列。补测属于 p 的结果。

| AC | 判断 | 行为退化时会失败的断言与缺口 |
|---|---|---|
| 1 | PASS | 组件 `ux-fixes:84–93` 等待 DOM 根与应用的昼夜属性。`a11y:113–157,197–279` 从两套 CSS 取六位边框色，逐个计算文字与三底色、按钮渐变及选中和悬停混色的对比度。任一低于 4.5、半透明与前景违规或已出局样式削弱文字即失败。 |
| 2 | FAIL | 浏览器 `game.spec:201–290` 在 360×720 同局发言、投票查横滚、两层 overflow、裁后高度大于 60px、已有正文及滚动偏移。`readable-history:46–155` 用 Range 取完整行与各层裁切交集，左中右均能命中，核对开合、滚轮至首和 End 至末。`mobile-reading`、`reading-space`、`reading-keys` 覆盖身份、同步、横竖屏与交接。`reading-position:146–244` 核对翻读后第 36 条同一个字、键盘和点击开合、再换人及 360×420 同步状态下首行。组件 `playtest-ui:170–235`、`reading-state:30–132` 保证只滚列表，频道各自记位，旧尾行回来不重复计数。浏览器 `voice.spec:229–253` 在 360×720、701、640 三种高度检查狼人与村民长发言、确认与静音后的正文。补测 C-414 和 416 失败，C-415 违反同一组舞台回滚要求。 |
| 3 | PASS | 浏览器 `game.spec:293–332` 与 `readable-history:4–44` 在 1100×800、1280×800 查菜单整框、裁切祖先、中心命中和点击开窗，按 Escape 关闭后回焦。只检查身份栏位置无法通过。 |
| 4 | PASS | 浏览器 `game.spec:242–247` 检查新手提示实际可见、计算样式和输入框为空。组件 `a11y:281–301` 拦隐藏规则。浏览器 `voice.spec:120–143` 核对仍有播报时显示等待说明和快进，排除提前出票和弃权入口。 |
| 5 | PASS | 组件 `ux-fixes:103–112` 先无提示、4 号思考时有、结束后无。`reading-state:52–62`、浏览器 `mobile-reading:157–210` 在身份、折叠、同步与自曝确认之间检查实时进度。 |
| 6 | PASS | 组件 `ux-fixes:117–188` 查剩 18 秒、排除 10 秒、全局选中样式、狼聊输入类、刷新后仅等 5 秒及越过准备门槛。`ux-fixes-home:154–159` 核对字数、发出内容和清零。 |
| 7 | PASS | 组件 `ux-fixes:217–226` 检查两次点击分别触发一次开始和停止，录音中按钮可操作。浏览器 `recording-layout:17–190`、`voice-input.spec` 覆盖长预览、转屏、停止与失败后焦点、草稿和无代发。 |
| 8 | PASS | 组件 `ux-fixes:234–340`、`ux-fixes-home:194–202` 覆盖叠层、输入法和每次 Escape 只推进一句。`voice-stage:258–279` 保留下一条按钮焦点。浏览器 `playback-keys:95–152` 遍历台词和四个工具按钮，检查正常与受阻、迟到回调、重复键、队列、菜单及零动作。回退提示另列 C-408。 |
| 9 | FAIL | 组件 `ux-fixes:393–394` 查菜单已关且定位序号 5。`ux-fixes-home:46–47` 查提问者为 5 号、排除 1 号。`event-panel:348–397`、`spectator:95–150` 核对无原话禁用、同文区分和再次跳转。浏览器 `record-jumps:17–102,189–361` 检查目标为当前、已排队、历史、切句和空档时的实际字形、焦点、动效、播放序号及未发行动。跨空档时首个滚动后切句缺对照，补测 C-416 失败。 |
| 10 | PASS | 组件 `ux-fixes-home:89–114` 查默认屠边、禁用样式和切换。浏览器 `game.spec:180–197` 验证建局体为 `slaughter-all` 和 `scripted`。`Home.tsx:18,197–220` 读 TERMS 文案。 |
| 11 | PASS | 组件 `a11y:32–52,281–314` 查可见焦点样式和减少动态效果，排除裸 `outline: none`、`:has()`、`.night__stage`、羊皮纸色、弹窗硬编码色、`PhaseClock` 及语音组件调试输出。 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–76` 核对五身份词表及两组违规列表为空。组件 `a11y:316–330` 扫描前端 CSS 和源码，单文件超过 400 行即失败。 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 检查入口分包和所有客户端产物，五次冷启动每次传输超过 50,000 字节，开始键可见可用，中位数不超过 2 秒，无角色图或 API 请求。对照 main 的引擎差异为空。 |
| 14 | PASS | 见命令表，含类型、静态、格式、测试、覆盖率、构建、三引擎与追踪。 |

### 五维核查

| 维度 | 判断 | 依据与建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | AC-2、9 见 C-414 至 416。按现有 FR-51、54、NFR-6、F66 和 C-308 修正，无新增产品取舍。032 的本轮说明和测试计划已列上轮路径，不能据此推及身份和切句时机的组合 |
| 规则 | FAIL | UI-7 的可读与可操作要求仍有上述缺口。引擎、共享协议、计时和动作校验无差异。核对 ARCH-1、11 与 §6，未发现新规则分支或 RUL-14、15、17、20–23 的变更。继续保留角色、投票、计时和无误发对照 |
| 安全 | PASS | `App.tsx:87–94,147–160,202`、`GameStageColumn.tsx:59–95,123–133`、`EventPanel.tsx:38–52` 的视图、分频道和公开事件边界未变。按 FR-9、RUL-21、SEC-1、5、8、AI-5 核对，仍用投影视图，未增加身份、死因、密钥、私聊、语音日志或推理出口。无新增认证、写请求、原始 HTML 或错误回显路径。保留双频道和公开跳转的隔离检查 |
| 性能 | PASS | 见 AC-13 和构建输出。`use-history-origin.ts:33–50` 为被动滚动监听，卸载解绑，涉及两次边界读取。无新增依赖、请求或无界读取。修正可读判定时避免在每个滚动事件遍历全部文字 |
| 可维护性 | NEEDS WORK | `SpeechFeed.tsx` 385 行。跳转、跟随与是否离开分别在组件、钩子和 CSS 生效。建议为三处发现补交叉用例，并让 WebKit 在主区实际滚回后再结束当前句。非阻塞建议见 C-408 |

**不适用与未验证**。本次是浏览器回合制游戏的显示改动。原生应用商店、手柄、连续帧率、关卡成长、SDK、账号与数据库迁移、SEO 不适用。032 未要求另跑独立的大批无界面对局，本轮覆盖 `pnpm test` 内的自动对局。本机浏览器、触摸模拟、受控音频和脚本 AI 覆盖以上断言，未验证实体手机与麦克风、独立 Safari 或 Edge、各系统真实朗读器及付费云服务。没有用这些外部环境推断结果。

### 恢复、核对与收尾

全部注入均已恢复，临时用例逐份撤下。按 SUBAGENT-REVIEW §3 双副本规则，先在 f 完成本轮正式全量，通过后仅在 p 做正反验证。正式定向组改前、恢复后均通过。A 在 WebKit 的漏检已核实并补齐同一退化的失败和还原证据。三项新阻塞在待审产品字节下复现，计时差异和探针步骤错误分开记录。复核三处 HEAD、树、索引、空状态和 752 项文件摘要均与开始时相同。故省去恢复后的第二次全量。

`git status --porcelain --untracked-files=all --ignored -z` 两次逐项核对，f 有 52,239 项，路径清单摘要 `12121e83d410`，p 有 51,683 项，`1a0cf7a77612`。均有 51,584 项安装产物、98 个构建文件和 1 份 Playwright 结果。构建文件路径及内容摘要同为 `3d1208c23dc8`。f 另有 1 份覆盖率、56 份对局日志、19 个 Vite 和 480 个 Vitest 缓存项。无缺失依赖或未知项，49300–49303 无监听。

两次 `git worktree remove` 退出 0，登记均消失。Windows 各留下 354 个目录和 675 个仅指向本份依赖树内部的目录联接，无普通文件。核对绝对路径与清单后整体回收。复查原件和暂存区不变，再核实 x 的 1,503 个文件、147 个目录、零链接和摘要 `3a07d3c0de84`，整体回收。三处均确认回收站原始位置和原路径消失。原件仅追加第十一轮及更新 `RFCS.md`，未暂存、提交、推送或合并。

## Round 12 -- 2026-12-23

**Changes requested · 风险 Medium**

待审 `28462cdd` 正式门禁全部通过，上轮 C-414、415、416 原路径均已双向验证，C-408 保留非阻塞建议。相邻操作有两项阻塞，涉及 AC-2、9。从舞台直接点菜单查到原话后，下一句可能把原话挤出视野（C-417），收起记录后查身份也可能只剩标题（C-418）。

### C-417 · 从舞台直接点菜单查原话，空档过后焦点和原话离开视野（阻塞）

1. 568×320，普通动效，用 `record-jumps.ts` 的 `openJumpGame(page, undefined, false)`，种子 13 的 1 号投影。只有 6 号 #38 在播。发言人和台词首字都能看清，记录停在末尾，主区偏移为 0。保持这个位置，直接点菜单中心、公开事件、「2 号放弃遗言」。在列表已高亮 #35 且首次向前滚动时结束 #38。菜单关闭。等 650ms，原话与「有新发言 · 1 条」都在。
2. 单独追加 7 号 #39，等 900ms。Chrome、Firefox、WebKit 的列表顶部约 352.3、352.1、359.1px，主区都到 268px 为止。原话首字上沿约 361.6、361.8、368.7px。列表高亮与焦点、未读计数仍在 DOM，眼前没有完整的一行正文，提示与「收起记录」同在 `SpeechFeed.tsx:232–265` 的标题行，后者上缘已在 323.1、323.0、330.0px，提示也被裁掉。没有重复入列、推进或误发动作。按 Home 可以找回原话。
3. 以 Chrome 为例，列表由 230 滚到 229px 时，主区同时由 0 滚到 1px。舞台卸载前读到这个中间位置，列表仍远在主区下方。下一句到达后 `data-resume-history` 仍未设置。Firefox 首次主区偏移约 0.88px 时结果相同。WebKit 的列表从 229 滚到 191px，主区已移 36px，列表上沿仍在 323px，也会失败。对照从列表按 Esc 查找，此时主区已滚到记录，能保留原话。直接点菜单时若 #39 已排队或等滚动结束，结果也正常。

`SpeechFeed.tsx:143–157,209–210` 在列表内保护跳转与计数。与此同时，`GalgameStage.tsx:10–16` 在卸载时通知 `use-history-origin.ts:36–38,53–63`，此处仍会把主区刚开始的自动滚动当成离开记录。按 FR-54、UI-7、032 AC-2、9 和测试策略第十一轮，需将主动跳转选择传递到外层位置判断，避免用跳转中间帧覆盖它。保留主动滚回台词、End 或重新翻读优先。建议从舞台点菜单和从列表按 Esc 都用真实命中、交接后的首字与完整行、可点的新增提示及焦点断言。

### C-418 · 记录收起时身份卡只剩固定标题（阻塞）

1. 568×320，`action-keys.ts:8–76` 引擎种子 13，1 号本人。轮到发言先填草稿，或在普通投票中暂选一位。用 Shift+Tab 到「收起记录」，按 Enter，再打开「我的身份」。卡片有焦点。用 Home、方向键和 End 翻读。
2. 固定标题下最大可用高度按卡片 clientHeight 减标题高度计算，实际还要扣边缘留白。角色字形高 20px、队友字形高 17px。Chrome 和 Firefox 在发言时最多剩 7px，选票后最多剩 2px。WebKit 分别剩 4px 和 0px。滚动确实到达首尾，仍无法完整显示身份、队友。相同操作在 640×360、720×360 也可复现。草稿和暂选仍在，未发出行动。
3. 同一组布局在狼聊也会挤压台词。WebKit 568×320，`openDecision(page, 'chat')` 后送入 `first-line`，点击身份再 Tab 收起。Shift+Tab 经四个工具键回到台词区，Home、向下、PageDown、End 都无法让首字完整命中。裁切上下界 205.8–223.8px，Home 后首字 207.2–226.2px，End 后 201.2–220.2px。控件中心仍可用。修正卡片时同步检查 `compact-history.css:266–274,288–290` 给台词和按钮留下的实际空间。

`use-history-origin.ts:46` 在身份打开且记录折叠时启用该布局，即使没有播报也会启用。`compact-history.css:275–290` 给身份卡的高度上限包含 `45cqh`，而 `phone-discussion.css:102–113` 的粘性标题至少 36px。按 FR-18、54、F40、UI-7、012 身份卡约定和 032 测试策略第十一轮「身份信息仍可读」的验证要求，应为卡片正文留出至少一整行可独立滚读的空间。建议极矮时调整标题固定方式或分配高度，空闲时利用台词让出的空间。覆盖收起前后、身份先开与后开、草稿与暂选，以及实际可读的角色、技能、队友和最后一项。仅检查卡片收起键会漏掉这里的失败。

### 范围与隔离

本机日期 2026-12-23。全新上下文，未参与实现。按阶段 8 评审 `codex/rfc-032-readable-discussion`。进入时索引为 `Implemented`，§3 和 RFC 抬头的直接前置 012、016、025、026 均为 `Reviewed`。PRD 定义 game + web app。核查 FR-9、18、51、54，NFR-6，D63–65，F30、40、66、69。依 C-308 验证实际裁切和命中，依 C-310 在点击「开始一局」之前统计首屏请求。依 D63 保留 033 的九席主屏，032 §4 所述早期席位安排已经演进。检查 012 的身份与键盘操作、013 AC-4 的原话定位、025 与 027 的语音回退、033 AC-7 的去重及 035、036 的相邻阅读约定，不把后续视觉要求计作本轮门禁。

第四轮已按 CR-030 完整重验。逐对执行 `git merge-base --is-ancestor` 核实 `897f760 → 3d54cae → 83e07e6d → 933555fe → e1641e51 → bfc2cfaf → 25e0cd9a → e181ee72 → 28462cdd`，各退出 0。本轮按 REVIEW-PROMPT §2 窄复核，保留 14 项验收和完整门禁。上轮 `e181ee72cfe2885b98bebb62d47bf7d4a225a826` 是本轮 `28462cdd68d9cd7ceb9bdcf1cda5c3480c2baebd` 的唯一父提交。核对差异和 032 最新 FILES CHANGED，13 个文件、443 行增加、48 行删除。包括 GalgameStage、SpeechFeed、feed-position、use-history-origin、compact-history，reading-state、browsers、reading-position、record-jumps 四个测试文件及 RFC、索引、测试策略和上轮评审。人工核查覆盖三项阻塞、C-408、身份与记录开合、播报和空档、翻读与菜单跳转、相邻键盘和触控操作。

路径均相对 `C:/Users/10713/AppData/Local/Temp/`。原件 `howl-r32-read-c83e`。从本轮待审提交用 `git worktree add --detach` 建立 `hr12fde93`（下称 f，正式全量）和 `hr12pde93`（p，反证与补充用例），另用 `hr12xde93`（x）存临时工具和输出。核实工作树登记，三处 HEAD 一致，树 `1c9e0793e533`，`git status --porcelain --untracked-files=all` 空，未导入补丁和额外文件。三处 `git ls-files --stage -z` 的 SHA-256 为 `ef1e560990ca9d935c21f1ad50baeceaa5b04a8344366a42cae3a2aabd840630`。按 `git ls-files -z` 顺序取每个相对路径与原始字节的 SHA-256 小写二元数组，整份紧凑 JSON 的 SHA-256 均为 `e1f089f6b85150d486e969870310380526de1df1d25d47418d59a45a0d819cb7`，752 项，包括相同构建与测试设置，锁文件 `69c467b75540`。

Windows、PowerShell 7.7.0、Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg 9.0.2。两处独立安装，依赖、Vite、Vitest、构建、测试结果、对局、覆盖率各在工作树内，TEMP 与 TMP 分别用 x 下 tmpf 和 tmpp。f 的 E2E_PORT 和 PERF_PORT 为 49300、49301，p 为 49302、49303。Chrome 使用本机通道，Firefox、WebKit 用配套引擎，服务启用 `HOWL_FAKE_AI=1`。与同机工作树协调完整测试和系统朗读。

### 正式命令与关键输出

除另列外均在 f 执行。Node 代理实验警告和 Playwright 的 NO_COLOR 提示未影响退出。测试总数和时间采用本轮实测。

| 命令和范围 | 退出码 | 关键输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 各 0 | 两处 `Packages: +281`，安装后各 51,584 项，带忽略标记的 NUL 分隔路径清单摘要 `f7e65e312b0b` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx tests/client/a11y-status.test.tsx tests/client/playtest-ui.test.tsx --maxWorkers=2` | 0 | `Test Files  9 passed (9)`、`Tests  100 passed (100)` |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0 | 三个 tsconfig 的 tsc 与 eslint 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`、`Tests  1643 passed (1643)`、`75.29s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`78.99s` |
| meta 中 `pnpm exec vitest run --project unit --coverage` 和 `coverage/coverage-summary.json` | 0 | 行 `1129/1165 (96.9%)`、分支 `890/996 (89.35%)`，均过 TEST-2 |
| `pnpm build` | 0 | `index-Dj6OQWzM.css 78.24 kB │ gzip: 14.65 kB`，`App-DVHGireV.js 224.97 kB`，`dist/server/index.js 368.56 kB`，前后端 `built in 215ms` 与 `built in 85ms` |
| `pnpm test:perf` | 0 | `3 passed (4.0s)`。五次冷启动的用例耗时 `(1.0s)`，输出未列中位数，只确认通过两秒门槛 |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0 | `OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。14 项跨 RFC 与 F45 延后 |
| 原件只读 `git diff --check e181ee72 HEAD`、`git diff --exit-code e181ee72 HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 各 0 | 均无输出，当时本地 main 为 `96977c14` |
| `pnpm test:e2e` | 0 | `Running 165 tests using 1 worker`、`165 passed (11.1m)`。Chrome 77、Firefox 44、WebKit 44。三端从开局到投票分别 43.6、50.1、16.0 秒，新增用例「查看身份后收起」分别 1.5、2.5、3.2 秒 |

### 实测方法

从正式全量通过的版本出发，在 p 临时增加只供复核的 Playwright 文件，原件和 f 均未改实现。浏览器用例沿用 `record-jumps.ts:105–163`。种子 13，走引擎竞选与首夜结算后投影给 1 号，检查发言未被拒绝。已有 3、4、5 号历史，3 号首句 #35，6 号 #38 在播。除预排对照外，等 #38 结束、舞台移除后再单独送入 7 号 #39。通过受控语音的 `__finishVoice` 结束当前句，检查列表中 #38 只有一条，未误发动作，整页不动。依据 `readable-history.ts:4–87` 量祖先裁切与首行左右及中央命中，另查字形上下缘、按钮整框、实际中心和焦点。没有写入滚动值来帮助产品通过。

### 定向反证

正式全量结束后才在 p 做单处变异。浏览器组用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '查看身份后收起'`，组件组用 `pnpm exec vitest run --project client tests/client/reading-state.test.tsx`。各组先在原字节通过，退出码 0，`3 passed (18.9s)`、`Tests  6 passed (6)`。每条均从当前字节备份，和原清单比完整 SHA-256、确认命中唯一，注入后检查字节、单文件单行 diff。每次结束前再比注入摘要、按备份恢复并校验原摘要及状态。整组恢复后同命令退出 0，`3 passed (16.2s)`、`Tests  6 passed (6)`。

| 单处变动与定向组 | 原始 → 注入 → 恢复，SHA-256 前 12 位 | 退出码及实际断言 |
|---|---|---|
| A，C-414。`use-history-origin.ts:46` 打开身份时不再置折叠布局标记，浏览器 | `89c6fd0c143d → b48191bcaf14 → 89c6fd0c143d` | 1，`3 failed`。三端 `reading-position.ts:278`「身份打开时换人仍能看到展开键」均为 `Received: viewport ratio 0` |
| B，C-415。`use-history-origin.ts:60` 恢复上轮仅量列表外框的 1px 判断，浏览器 | `89c6fd0c143d → f19a1092801e → 89c6fd0c143d` | 1，`2 failed`、`1 passed (15.3s)`。Chrome、Firefox 在 `reading-position.ts:298`「列表只露空白时仍从下一句开头听」收到 `false`。WebKit 通过，见补证 |
| C，C-416。`SpeechFeed.tsx:210` 去掉跳转期间的保护，组件 | `7a6c06dc812e → e14c10e7cdd6 → 7a6c06dc812e` | 1，`1 failed \| 5 passed (6)`。`reading-state.test.tsx:119` 报 `Unable to find an element with the text: /有新发言 · 1 条/` |
| D，C-416。再次单独注入 C，浏览器 | `7a6c06dc812e → e14c10e7cdd6 → 7a6c06dc812e` | 1，`1 failed`、`2 passed (17.1s)`。Chrome 在 `reading-position.ts:309`「跳转中播完后仍能读到选中的原话」收到 `false`。Firefox、WebKit 通过，见补证 |

**分引擎补证**。p 中用临时脚本做两种对照。前者为现有 `chooseAcrossPauses` 加被动事件观测，后者复现上轮独立路径。变异前和恢复后执行 `pnpm test:e2e tests/e2e/trace-de93-browsers.spec.ts tests/e2e/prior-de93-browsers.spec.ts --grep 'diagnostic-check|listen-435-home|listen-450-home|jump-568-320-sync|jump-720-360-sync' --project firefox --project webkit`，前者摘要 `cde0e59b2baa`。两次退出 0，均为 `10 passed (40.0s)`。在中间重新分别注入 B、D，注入与恢复摘要逐项同表。

- B 用相同文件，`--grep 'diagnostic-check|listen-435-home|listen-450-home' --project webkit`。退出 1，`2 failed`、`1 passed (18.2s)`。WebKit 连续用例的 #39 卸载时主区下缘减列表上缘为 −1.64px，未触发边缘误判。上轮独立路径从 #38 结束，在 720×435、720×450 分别露 1.9、16.9px，下一人姓名下界为 74.0、89.0px，均在可视区上界 103px 以上，`reachable(current)` 失败。保留这两种不同位置的测试。
- D 用相同文件，`--grep 'diagnostic-check|jump-568-320-sync|jump-720-360-sync' --project firefox --project webkit`。退出 1，`3 failed`、`3 passed (27.7s)`。Firefox 连续用例在剩余 0.48px 时结束，`reading-position.ts:309` 失败。独立路径还剩约 0.98、0.23px，下一句均无一整行、无新增提示。WebKit 三项分别剩 97、42、140px，已超出跟随阈值 2px，和上轮一样没有重现此退化。滚动首帧位置随引擎和调度而变，反证 C 固定 1px，避免仅靠出现时机判断。

### 上轮复现及相邻操作

执行 `pnpm test:e2e tests/e2e/prior-de93-browsers.spec.ts tests/e2e/direct-de93-browsers.spec.ts tests/e2e/cards-de93-browsers.spec.ts tests/e2e/flows-de93-browsers.spec.ts --workers=3`。仅独立的路由替身使用三进程，正式门禁、诊断反证与下方串行复验用默认单进程。临时文件 SHA-256 前 12 位依次为 `48d3c34dea50`、`033785036aed`、`62aaba10b352`、`0d43ca68fd11`。退出 1，`38 failed`、`286 passed (7.4m)`。26 次失败均为查到的原话不可见，12 次失败均为身份卡正文高度不足一字。

**C-414，原路径关闭**。24/24。普通动效，从列表 Home 到 #35，点击「我的身份」中心，经 Tab 按 Enter 收起。500ms 后、#38 结束后空档 600ms 和 #39 出现 700ms 后均看得到展开键。360×420 的换句后按钮上下界，Chrome 为 138.5–164.3px，Firefox 138.6–164.4px，WebKit 145.5–171.3px，键盘焦点仍在。实际按键展开，身份关闭，500ms 后原话首行可读。各引擎另核 568×320、720×360、360×568 键盘操作，360×420 预排与鼠标点击、两档横屏触摸中心重开。反证 A 见上。收起后主动查看卡片正文的失败归 C-418。

**C-415，原路径关闭**。30/30。从列表 Home，或减少动效下 End、Esc、公开事件查 #35。原话完整可读后移到「公开发言」中心，滚轮 -1400 主动回到台词，等 700ms。720×435 时只有列表边缘露出，未见完整正文。结束 6 号，等 650ms 才单独送入 7 号，800ms 后三端姓名上下界约 153–176、153–176、160–183px，台词首字均完整命中。空档重新翻读时，三端分别保留 #36 索引 147、147、95 的原字。对照 720 宽的 420、450、470 高，已排队、回到顶端后再下滚 4px，以及空档时实际 PageDown 重新翻读。前者检查人名整框和台词首字，重新翻读按序号与字符索引反查同一个字。反证 B 见上。

**C-416，原路径关闭**。48/48。先在列表按 End，Esc、公开事件、点击「2 号放弃遗言」，列表已高亮且偏移第一次变小时结束 #38。空档 650ms 和 #39 出现 900ms 后均可读 #35 的首字与整行，列表仍聚焦，未读为 1 条且能命中。568×320 下本次同步结束时离底分别为 1、1.25、43px。360×420、360×720、568×320、720×360 均另测下一任务再结束和已移动至少 3px 再异步结束。568×320 另测延迟 90ms、600ms、减少动态效果、跳转中按 End 后保持跟随。反证 C、D 见上。直接点击菜单时外层和内层同时滚动，另列 C-417。

**C-408，继续非阻塞**。6/6 完成回退与 Esc 检查。沿用 `playback-keys.ts:6–93` 批量夹具，第一条 #2。先拒绝播放，再点击并派发 `old-audio` 模拟迟到失败，5.3 秒后三端的 [序号，[合成次数，媒体事件]，开启按钮数，下一条数] 均为 `["2",[0,null],0,1]`。只拦第一次 play 并由原生 Audio 解码无效测试数据，三端在未点击时均为 `["2",[1,["blocked","error"]],1,0]`，已回退仍显示开启声音。点击后均为 `["2",[1,["blocked","error","NotSupportedError"]],0,1]`。两条路径按 Esc 均只到 #3，还剩四条，无菜单和行动请求。建议 035 在 `VoiceStage.tsx:172–201,215–229,289–303` 切换到浏览器朗读时清除过期拦截状态并保证同句只回退一次，防止 `GalgameStage.tsx:268–278,319–338` 继续显示开启提示。

**相邻组合**。90/90 通过。360×420、568×320、720×360、360×568、360×720 分别覆盖身份开着时继续翻读、留在身份卡、思考、收起记录后查身份及同步和开关菜单、滚回播报后在空档查身份、从列表按 Esc 选择旧话时在高亮首次出现就结束当前句。检查记录、身份、提示、焦点、动作与页面位置。这里的身份包含播报期间和空档，未覆盖本人的操作区挤占高度，后者按 C-418 单列。

**直接点菜单和本人操作**。三端在 568×320、720×360、360×420 的直接跳转首个滚动后立即结束，以及先 End 再滚回舞台点击菜单，两种共 18/18 失败。首个滚动后 `setTimeout(..., 0)` 再结束，9 项另有 8 项失败，WebKit 360×420 通过。26 次均确认原话和整行正文不可见，DOM 内仍有 1 条未读，再按 Home 已可读。360×568 和 360×720 两档所有路径，以及五档已排队、等 650ms、减少动效对照通过，共 64/90 通过。身份卡组 36 项，每项 6 个尺寸，分别对 `openChannels` 的发言和投票、`openDecision` 的发言、投票、狼聊与狼票检查。12 项触发标题下连一个字都放不下的断言，均为横屏本人发言或投票，另 24 项未触发此高度断言。这个判断只识别几何上不可能放下一行的情况。

### 串行复验与相邻播报操作

`pnpm test:e2e tests/e2e/clocked-de93-browsers.spec.ts tests/e2e/focused-de93-browsers.spec.ts tests/e2e/controls-de93-browsers.spec.ts`，脚本摘要依次为 `0a66915be728`、`62d41d875568`、`b9808702a706`。退出 1，`30 failed`、`27 passed (3.1m)`。

- C-417，独立于滚动事件的时钟。568×320，从舞台直接点菜单，在目标点击回调里用定时器相隔 0、70、140、350、750ms 后结束 #38。空档 660ms 后都能读到 #35。#39 出现 900ms 后 Chrome 的 0、70ms，Firefox 的 0、70、140ms，WebKit 的 0ms 都没有任何一整行可读，6/15 失败。Chrome 在 70ms 时列表偏移 124px、主区偏移 100px，Firefox 在 140ms 时约 87.5 和 103.2px。350 和 750ms 三端均可读。触发点取决于实际位置，时间用于说明现象。
- C-418，568×320 下同一局先测未收起，再测先收起再查身份、先查身份再收起，以及用触摸中心依次打开。发言、投票各测一轮。选区依次量每字上下缘和中心命中，确认首尾滚动和粘性标题。未收起的 18 次角色 5/5 字、队友 7/7 字命中，收起后 18 次均为 0/5 和 0/7，触发标题下方高度断言。
- 三端 568×320、720×360、360×420、360×568 进行白天发言与夜间狼聊两种测试，先打开身份，Tab 收起记录，再键盘静音、重新开声、展开。白天 12 项通过，夜间 6 项通过、6 项整框被裁。夜间 568×320 和 360×420 中 Firefox 360×420 在收起前按钮底部越界约 2.8px，其余五项在收起后静音键未完整露出。另按中心命中核实影响。

`pnpm test:e2e tests/e2e/toolbar-de93-browsers.spec.ts`，摘要 `7b0468deced1`。退出 1，`1 failed`、`8 passed (43.9s)`。以上述夜间 568×320、360×420 和 720×360 操作，三端四个工具键聚焦后中心都能命中，鼠标点击静音及重新开声成功，展开后可读记录、没有误发。前两档工具键约 30.8px 高，实际只露 18–22px。WebKit 568×320 另有台词首字裁切，见 C-418。

### 逐项验收

下表的组件名省略 `tests/client/` 和 `.test.tsx`，浏览器文件省略 `tests/e2e/`。按本轮运行的断言逐条核查。

| AC | 判断 | 能发现退化的断言 |
|---|---|---|
| 1 | PASS | `a11y:113–158,197–236` 要求两套六位边框色、三层底色与前景、按钮、渐变和合成选中色至少 4.5∶1。`ux-fixes:80–94` 查根元素和应用的 night / day。 |
| 2 | FAIL | `game.spec.ts:201–290`、`readable-history.ts:4–105` 查发言和投票无横滚、首尾可达、整行与裁切祖先交集、三点命中、展开和菜单。`voice.spec.ts:229` 起覆盖狼人和村民长话及静音。三端 `reading-position.ts:247–328` 新查身份展开、听下一句和回旧话的连续交接。上轮原路径通过，换入口和本人操作时见 C-417、418。 |
| 3 | PASS | `game.spec.ts:293–330` 与 `readable-history.ts:4–43` 量 1100×800 和 1280×800 菜单整框和中心，实际打开、Esc 关闭、焦点返回。沿用 C-308 的可达标准。 |
| 4 | PASS | `game.spec.ts:242–247` 核对引导可见、计算 display、输入框初始为空。`a11y:282–301` 排除隐藏提示的 CSS。`voice.spec.ts:8–100,133` 验证播报等待与交还操作。 |
| 5 | PASS | `ux-fixes:97–112` 断言 4 号开始思考才出现提示，done 时消失。三端 `mobile-reading.ts` 检查异常和思考提示在开合后可见。 |
| 6 | PASS | `ux-fixes:116–189` 比对 18 秒和错误的 10 秒，检查选中样式与样式定义、输入类名、准备倒计时和刷新后可用。另核 `wolf-chat:218–239` 自定义 42 秒、`tests/server/phase-timer.test.ts:141,184` 默认 20 秒与重投覆盖。 |
| 7 | PASS | `ux-fixes:191–227` 检查录音中未禁用、停止回调一次、恢复语音入口。三端 `recording-layout.ts` 检查长预览、失败、停止、草稿和焦点。 |
| 8 | PASS | `ux-fixes:233–336`、`ux-fixes-home:162–202` 验证只关最上层和播报只进一句。`playback-keys.ts:95–152` 在台词和四个工具键验证长按、拦截和旧回调不误开菜单或多跳。 |
| 9 | FAIL | `ux-fixes:345–397` 查关菜单及定位 #5，`ux-fixes-home:24–48` 查提问者 5 号且排除 1 号。三端 `record-jumps.ts` 与 `reading-position.ts` 检查同文、放弃遗言、排队、播放、历史切换、焦点与原话实际命中。`reading-state:106–124` 固定刚离开末尾 1px 的计数和主动 End 对照。舞台直接点菜单后遇到空档见 C-417。 |
| 10 | PASS | `ux-fixes-home:89–114` 查默认屠边、禁用卡和切换。`game.spec.ts:180–197` 要求一次建局请求匹配 `slaughter-all` 和 `scripted`。`Home.tsx:206–220` 文案取自 TERMS。 |
| 11 | PASS | `a11y:32–52,281–314` 查可见焦点、减少动效、无裸 outline 清除、无 :has、旧色、废弃夜间样式、PhaseClock 和语音调试日志。 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:33–76` 要求词表五身份、两组违规均为空。`a11y:316–330` 对前端 CSS 和源码检查 400 行上限。 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 核对入口与所有客户端脚本，五次冷启动每次传输大于 50,000 字节，开始键可用，中位数 ≤ 2s，无角色图与 API 请求。相对 main 的引擎差异为空。 |
| 14 | PASS | 见正式命令表。 |

### 五维核查

| 维度 | 判断 | 依据与建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | AC-2、9 见 C-417、418。RFC 最新说明与测试策略已覆盖上轮起点，补同一局从舞台发起跳转、身份与操作区并存的触发条件。无新增产品取舍。 |
| 规则 | FAIL | UI-7 要求的信息可读性在上述条件下失守。按 ARCH-1、11、§6 和 RUL-14、15、17、20–23 核实，引擎、协议、投票与计时无改动，未引入未裁决分支。继续用实局投影核对轮到本人时的暂选和无误发。 |
| 安全 | PASS | `App.tsx:87–94,147–160,197–202`、`GameStageColumn.tsx:59–95,123–133`、`EventPanel.tsx:38–52` 仍取投影，分开公开和私有频道。按 FR-9、SEC-1、5、8、RUL-21、AI-5 核对，无新增敏感日志、原始 HTML、错误回显、授权或写请求路径。保留公开事件、旁观与私聊边界断言。 |
| 性能 | PASS | AC-13 通过。被动监听 `use-history-origin.ts:49–70` 随卸载解绑。`feed-position.ts:8–40` 在列表部分露出时二分定位首条，仅对可见记录查行。未新增网络、数据查询、缓存依赖。保持在实际裁切时才取行矩形。 |
| 可维护性 | NEEDS WORK | `SpeechFeed.tsx` 387 行。跳转期间的保护和外层位置各自判断，折叠标记同时影响有无台词两种高度分配。建议两个入口共用同一个跳转状态，提取实际字形命中的测试，保留主动回到台词和 End 对照。非阻塞项见 C-408。 |

**不适用与未验证**。这是浏览器回合制游戏的布局与阅读交接。应用商店、手柄、持续帧率、关卡成长、SDK、账号或数据库迁移、离线策略和 SEO 不适用。引擎无差异，032 未要求另跑大批无界面对局，已运行 `pnpm test` 中的自动对局。AC-2、7、8、9 的浏览器证据限于上述引擎、本机通道、模拟触摸和测试音频，未验证实体手机与麦克风、独立 Safari 或 Edge、真实设备听感和付费云服务。

### 恢复与收尾

本轮按 SUBAGENT-REVIEW §3 双副本规则省去恢复后的第二次全量。f 先独立完成全部正式检查且通过。所有变异和临时用例仅在 p 执行。A 至 D 与补证逐处恢复，定向组开头和最后均通过。已定位变异后部分引擎仍通过的原因。两项新阻塞均在未变异的待审字节复现，另用单进程核对。临时测试逐个检查路径、文件类型及完整摘要后移回 x。重验三处 HEAD、树、索引、空状态和 752 项摘要与开始时一致，未打补丁。

`git status --porcelain --untracked-files=all --ignored -z` 两次逐项核对。f 为 52,239 项，路径清单摘要 `d131ee89f75b`，p 为 51,696 项，`0849775d8ed4`。两处各含 51,584 项安装产物、98 个构建文件及一份 Playwright 结果，构建文件路径与内容摘要同为 `b9f1de7a8938`。f 另有一份覆盖率、56 份测试局日志、19 个 Vite 和 480 个 Vitest 缓存项。p 另有 2 个 Vite 与 11 个 Vitest 缓存项。无缺失或未知项，49300–49303 无监听。

两次 `git worktree remove` 退出 0，登记均消失。两处 Windows 残留物各 354 个目录，675 个仅指向该份依赖树内部的目录联接，零文件。核对独占路径、类型与清单，整体移入回收站。复核原件和暂存区不变，再核对 x 的 1,501 个文件、152 个目录、零链接与摘要 `a9156c943d95` 后整体回收。三处均确认回收站条目的原始位置和原路径消失。原件只追加本轮并更新索引，未暂存、提交、推送或合并。

## Round 13 -- 2026-12-23

**Changes requested · 风险 Medium**。全部正式检查通过。C-417 和 C-418 的上轮复现路径经正反验证关闭，C-408 保留为非阻塞建议。新增阻塞 C-419，短屏上同时看身份卡和当前发言时，出现自动同步提示后可能读不到任何完整台词。

### 范围与依据

本机日期 2026-12-23。独立上下文，未参与实现。原件分支 `codex/rfc-032-readable-discussion`，唯一父提交 `28462cdd68d9cd7ceb9bdcf1cda5c3480c2baebd`，本轮待审 `33d76c1a75e3ea097de07e74cce8c05e60e391bf`。进入阶段 8 时索引为 `Implemented`，RFC 抬头与索引 §3 同列 012、016、025、026，四项均为 `Reviewed`。

第 4 轮已按 CR-030 对更新后的要求做完整评审。逐段 `git merge-base --is-ancestor` 验证 `897f760 → 3d54cae → 83e07e6d → 933555fe → e1641e51 → bfc2cfaf → 25e0cd9a → e181ee72 → 28462cdd → 33d76c1a`，均退出 0。按 REVIEW-PROMPT §2 采用窄复核，完整检查和 14 项验收不变。对照 032 最新 FILES CHANGED 与 `git diff --stat 28462cdd HEAD` 的 12 个文件，505 行增加，28 行删除。实现涉及 SpeechFeed、feed-position、use-history-origin、compact-history，测试涉及 browsers、identity-window、reading-position、record-jumps，另有索引、RFC、测试策略和上轮评审。重点复核 C-417、418、408，沿同一次操作检查菜单、频道、身份、折叠和重开、自动与主动翻读、换人、本人活动及语音。

依据 PRD Product Type 的 game + web app、FR-9、18、51、54，NFR-6，D63–65 和 F30、40、66、69。按 C-308 量真实文字、视口与裁切祖先交集及按钮命中，按 C-310 以点击「开始一局」为首屏边界。032 §4 关于席位的旧描述沿用 D63、012 AC-9 和 033 已登记的九席演进。核对 013 AC-4 的原话定位、025 和 027 的语音降级、033 的当前句去重及直接后继 035、036 的阅读与操作约定。保留现行指标，未采用后继专属的手账和视觉尺寸要求。

### 隔离与版本

以下目录均位于 `C:/Users/10713/AppData/Local/Temp/`。原件 `howl-r32-read-c83e`，从待审提交用 `git worktree add --detach` 分建全量副本 `hr13f97ad`（f）与探针副本 `hr13p97ad`（p）。工具和输出另存 `hr13x97ad`（x）。核对登记、HEAD、树 `545f33aaaf02` 与 `git status --porcelain --untracked-files=all`，三处状态为空，无补丁及导入文件。`git ls-files --stage -z` 的 SHA-256 同为 `d443f6beca9cfb629e8724004c29734589fd9797a7df4a93d931342a38025847`。按 `git ls-files -z` 原顺序将 752 个相对路径和各自文件原始字节的 SHA-256 小写串组成二元数组列表，紧凑 JSON 的 SHA-256 均为 `12a4055f312ec0f1ea953a451ce493f1e2522ebe3c20694f27f89a7d41487f64`。含构建、测试配置和相同锁文件 `69c467b75540`。

Windows、PowerShell 7.7.0、Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg 9.0.2。f 和 p 分别安装依赖，Vite、Vitest、dist、对局与浏览器测试输出随各自目录隔离。TEMP、TMP 分别为 x 内 tmpf、tmpp。f 的 E2E_PORT、PERF_PORT 分别为 49300、49301，p 为 49302、49303。使用项目的 Chrome 本机通道、Firefox、WebKit 与 `HOWL_FAKE_AI=1`，错开同机完整测试及系统朗读。

### C-419 · 阻塞。同步提示会压掉短屏上的当前台词和声音按钮

玩家在等队友说完，看着身份卡并收起了记录。连接补偿时出现「实时连接出现波动，正在自动同步最新发言…」。540×320 下舞台内部只剩 8px，连一句 11 字的短话也没有一个完整字能看见。当前播报仍在进行。反复滚动也无法让 19px 高的字形或约 31px 高的按钮装入这个窗口。展开记录仍能恢复阅读，但会收起正在看的身份卡。没有出现代替玩家提交的情况。

**最短复现**。在干净的隔离副本复用 `tests/e2e/identity-window.ts:277–300` 狼聊段，保留 `test.use({ hasTouch: true })` 及 `installSpeech(page, false)`。固定视口 540×320 或 568×320，在导航前从 `mobile-reading.ts` 调用 `const emit = await installStream(page, 8)`。由 `openDecision(page, 'chat')`、`show('first-line')` 让 7 号说「这晚先看看大家的意见」。点「我的身份」，Tab 到收起记录、Enter。等「展开记录」出现后执行 `await emit('error')`，等待 `.feed__thinking` 含「正在自动同步」。保留后续从展开键 Shift+Tab 到四个声音按钮、逐个 `reachable` 和台词 Home 后 `firstGlyph` 的断言。去掉提示对照，另测先收记录再看身份、先有提示后折叠。

**可达性与实测**。为排除窗口切换或人工改 DOM 造成的假象，另用 `sheriffSignupTrace({seed:13})`、`skipSheriffElection`、真实 `step` 跑发言、放逐一名村民与跳过遗言，到第二夜 1 号玩家的 `pending: 'chat'` 投影。逐人发言，把其他席位的正文逐字送入真实 `SseOutputChannel`，断言无 REJECTED、`StreamBus.replay(gameId, 0) === undefined`。这正是 200 条消息补偿窗口以外首次订阅的分支（`src/server/stream/bus.ts:15,53–58`、`routes/stream.ts:87–105`）。分两份轮询投影送达 7 号狼聊。浏览器原生 EventSource 接收路由替身返回的标准 `encodeSseFrame({type:'error', id:0, message:'SNAPSHOT_REQUIRED'})`。接口和声音由测试控制，未人为调整布局、滚动或焦点。每页固定一个尺寸，提示后等 480ms，逐键停 310ms，再在台词上依次按 Home、ArrowDown、PageDown、End、PageUp、Home，各等 280ms。量字形 Range、所有裁切祖先交集和中心命中。

| 场景 | Chrome、Firefox、WebKit 舞台内高 | 所见与命中 |
|---|---|---|
| 540×320，有同步提示 | 8、8、8px | 三端 6 次均为 0/11 字完整，四个按钮均裁切。Chrome 静音键 y=204.6–235.4，可用 216.2–224.2，中心仍命中。WebKit 首轮 4 键只有 1 个中心命中。提示本身在量取时仅 17/20 字完整。 |
| 568×320，有同步提示 | 24、24、17px | 三端四键均裁，前两端还能翻到 11/11 字，WebKit 六次均为 0/11。提示完整 20/20。 |
| 540×320，无提示 | 78、78、71px | 三端第一次依次聚焦时四键均完整，均能翻到 11/11 字。WebKit 首次 Home 后首字未露全，按 ArrowDown 后可读，再次从展开键返回静音时中心未命中，Enter 仍生效。 |

**定位与建议**。`src/client/components/SpeechFeed.tsx:371–375` 将同步提示放在折叠栏中。`styles/compact-history.css:247–273,317–339` 将身份定为 44%，右栏左留 45% 且还需给菜单留宽，展开按钮不可压缩。提示被挤成多行。结合 `styles/phone-discussion.css:70–72` 的自动行高和舞台的 `max-height: 100%`，可滚动舞台被限在剩下的一条窄缝。`components/GalgameStage.tsx:22–49` 的文本翻读无法扩大祖先裁切区。建议把长提示、标题和舞台的高度一起分配，必要时让主区可主动滚动到完整的操作和台词。保留菜单、展开与卡片的入口，验证安静、思考、同步及恢复，量首字、按钮整框与命中，覆盖两种开合顺序及静音再开声。

按 FR-18、FR-51、FR-54、NFR-6、F40、UI-7、C-308 以及 TEST-STRATEGY §032 第十一、十二轮对 AC-2 的补充要求处理。360×720 展开记录的原断言已过。此处阻塞依据是短屏必要信息不可读和控制被裁，未套用后续视觉改版的目标尺寸。

### 正式命令与输出

以下命令在 f 串行执行，个别另注。Node 代理实验警告、Playwright 的 NO_COLOR 提示未影响退出码。

| 命令和范围 | 退出码 | 关键输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | f、p 各 0 | `Packages: +281`。各有 51,584 个安装产物，含忽略标记及 NUL 分隔的路径清单摘要 `f7e65e312b0b` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx tests/client/a11y-status.test.tsx tests/client/playtest-ui.test.tsx --maxWorkers=2` | 0 | `Test Files  9 passed (9)`，`Tests  100 passed (100)` |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | 0 | `Tests  3 passed (3)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0 | 三个 tsconfig 的 `tsc --noEmit`、`eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `Test Files  170 passed (170)`，`Tests  1643 passed (1643)`，`76.32s`。meta `Test Files  9 passed (9)`，`Tests  70 passed (70)`，`79.72s` |
| meta 的 `pnpm exec vitest run --project unit --coverage` 与 coverage-summary.json | 0 | `lines: { total: 1165, covered: 1129, skipped: 0, pct: 96.9 }`，`branches: { total: 996, covered: 890, skipped: 0, pct: 89.35 }`，满足 TEST-2 |
| `pnpm build` | 0 | `index-C4p4Ipx9.css 79.22 kB │ gzip: 14.79 kB`、`App-DaTWjFh4.js 225.21 kB`、`dist/server/index.js 368.56 kB`，`built in 241ms` 与 `built in 84ms` |
| `pnpm test:perf` | 0 | `3 passed (3.8s)`。五次冷启动的整条用例耗时 `908ms`，通过中位数两秒断言，输出未列中位数 |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0 | `OK：21 个固化技能与 lock 一致`、`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`。14 项跨 RFC，F45 延后 |
| 原件 `git diff --check 28462cdd HEAD`、`git diff --exit-code 28462cdd HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 各 0 | 无输出，本地 main 为 `96977c14` |
| `pnpm test:e2e` | 0 | `Running 171 tests using 1 worker`，`171 passed (10.3m)`。Chrome 79、Firefox 46、WebKit 46。开局、发言到投票用时 43.1s、49.3s、18.0s。收起后看身份 2.4s、2.7s、3.4s，从舞台查原话 1.5s、2.0s、3.0s |

### 反向验证

只在 f 全部通过后才在 p 做单处变异。用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '从舞台查原话时播完|收起记录后能读清身份|翻到末尾后查'` 实跑三端。撤回前 `9 passed (35.2s)`，全部恢复后 `9 passed (33.7s)`，均退出 0。A、B 的单条命令只保留第一项过滤词，C、D 只保留第二项。核对原件清单，每次对照当前待审字节，单独备份，查找唯一命中，确认单文件单行 diff，按完整摘要核实注入及备份后还原，再查摘要和空状态。下列 SHA-256 取前 12 位。退出 1 均为命中目标的断言失败。

| 位置与撤回方式 | 待审 → 注入 → 恢复 | 输出与实测 |
|---|---|---|
| A，C-417。删除 `SpeechFeed.tsx:159` 查原话时的 revealHistory | `29011dc3042f → 0e297799133b → 29011dc3042f` | `3 failed`，三端 `reading-position.ts:346`「从舞台查原话，下一位开口后首行仍可读」均 `Expected: true`、`Received: false` |
| B，直接换人。只令 `use-history-origin.ts:43` 的 changed 条件不成立 | `192ae08961c6 → a2161f2df940 → 192ae08961c6` | `1 failed`、`2 passed (14.2s)`。WebKit 在 720×435 减少动效、短句接长句时于 `reading-position.ts:393`「排队直接换人后仍能读到原话」收到 false。Chrome 和 Firefox 在此路径未触发同一裁切 |
| C，C-418。把 `compact-history.css:317` 宽屏分栏容器的高度上限降到 0 | `e0695b4ea6cb → 9ca4b75c3e9e → e0695b4ea6cb` | `3 failed`，三端 `identity-window.ts:244` → `readable-history.ts:31`。568×320 的 Chrome 角色下沿 214.34px，实际可见区止于 185.19px |
| D，C-418。把 `compact-history.css:299` 窄屏标题与正文分列的高度上限降到 0 | `e0695b4ea6cb → 6a7ac47c2759 → e0695b4ea6cb` | `3 failed`，同一断言，360×420 的 Chrome 角色下沿 246.59px，卡内只到 228.44px |
| E，单查 C-418 首夜声音键和首字，避免先在角色断言停止。独立重做 C 的单处撤回 | `e0695b4ea6cb → 9ca4b75c3e9e → e0695b4ea6cb` | 同一份 568×320 无提示场景脚本 `66b25a108194`。撤回前 `3 passed (23.4s)`，撤回后 `3 failed`，三端「all four controls fully reachable」均收到 false。舞台只剩 22、22、18px。恢复后 `3 passed (22.4s)`。命令为下述临时命令，依次替换 pre、bad、post。 |

### 额外实跑与旧项去留

临时 Playwright 文件只在 p 运行，命令为 `pnpm test:e2e tests/e2e/r13-<名称>-browsers.spec.ts`，同组文件逐个列在同一命令后。脚本和返回件逐一核对 SHA-256。页面用测试路由提供投影与流式消息，假语音可控制播完时机。沿用 `reachable`、`readableLine`、`firstGlyph`，并量每个字形与按钮的边界及中心，误差上限 1px。

- 首组 voice、identity、jump、audioSpec、adjacent（`e28e3a6bf961`、`12e32d3ece6f`、`b95ed5b3f5b7`、`218ef0a51b39`、`a053b9539d12`），加 `--workers=2 --fully-parallel`。退出 1，`134 passed (4.4m)`、`22 failed`。9 项前提不成立，13 项来自舞台连切尺寸的组合。另用固定窗口、等滚动停止及原生事件流核实，见 C-419。
- **C-417 关闭**。jump 中到达原话的 78/78 通过。seed 13，1 号视角，发言人仍可见时，点菜单 → 公开事件 →「2 号放弃遗言」，指向 3 号第 35 条。568×320 列表首次上滚分别从 230 → 229、229.23 → 228.82、229 → 200，主区同时到 167、166.77、173。此时让第 38 条播完，等 650ms，再单独送第 39 条，等 900ms。三端列表纵向分别为 185.59–263、185.33–263、186.5–264，主区底边 268。前后首字和首行均可读，聚焦列表、未读 1 条且能命中，38 只入列一次，39 未提前入列，无整页移动和行动。还测点击后 0、70、140、350、750ms、下一任务、键盘与触屏、先看身份、减少动效、直接换人、主动 End、返回舞台和点最新。
- 另 3 项 jump 与 6 项 adjacent 在列表已滚下时直接要求菜单就在眼前，停在点菜单之前。后续先实际回到菜单或使用键盘。另跑 reread、thread（`086a441b10e0`、`3f18d6952605`），退出 0，`21 passed (1.2m)`。三端 568×320 从狼队讨论按 Esc 查第 35 条，另在 568×320、360×420、360×720 从狼队讨论按 Esc 或滚回上方再点菜单，经「9 号出局」查第 6 条。第 11 条结束、12 到达后仍读得到目标、未读 1 条可点。
- **C-418 原路径关闭**。本人发言与投票 × 两种开合顺序、触屏、双频道，三端 24/24。568×320、640×360、720×360、360×420、360×568、360×720 逐项按 Home、方向键和 End，角色 5/5 字、队友 7/7 字。菜单正常开关和还焦，展开后草稿或选票保留。openDecision 的行动数组为空，双频道对照核实切换和文字，不用它证明请求次数。女巫、预言家、竞选发言、狼票、遗言、开枪另 18/18，每项查 568×320、540×320、512×320、360×420、720×360。无提示的 568×320 首夜狼聊通过，撤回验证见 E。长提示和其他边界归入 C-419。
- **C-408 保留，非阻塞**。三端两种失败路径 6/6 保住队列与 Escape 语义。`playback-keys.ts:6–93` 的第 2 条受阻，点击后触发 `old-audio: failed`，等 5.3s，三端均仍为第 2 条，朗读计数 0，开启键 0、下一条 1。再让浏览器原生 Audio 解码无效的测试音频，仅拦截首次播放。记录到 blocked、error，已回退朗读 1 次却仍提示开启。点击后多出 NotSupportedError，朗读仍 1 次，开启键变 0、下一条 1。两路均按 Esc 只进第 3 条，余 4 条，无菜单或行动。建议随 035 在 `VoiceStage.tsx:172–201,215–229,289–303` 与 `GalgameStage.tsx:268–278,319–338` 核实同句回退后清除失效的拦截状态，防迟到回调重复回退。

**固定视口与交叉验证**。临时文件 real（`3c35441ecfa7`），加 `--grep '540x320-error-cardFirst|540x320-quiet-cardFirst|568x320-error-cardFirst'`，退出 1，`7 failed`、`2 passed (59.5s)`。即上表 6 项同步和 1 项 WebKit 无提示首次 Home。固定视口组 exact、exactSync、settled、native（`7b2ec25fc1bd`、`0e81158c2733`、`b1501f4b7bb1`、`ad34500d430b`），加 `--workers=2 --fully-parallel --grep 'original-|settled-|540x320-error-foldFirst|540x320-error-early|360x420-error-cardFirst'`，退出 1，`23 failed`、`22 passed (1.8m)`。

- 直接取首夜段，568、540、512×320 无提示均过，9/9。仅加同步提示后，568 和 540×320 三端 6/6 均在声音按钮的 `reachable` 失败。首夜替身用来覆盖布局组合，实际可达的超窗信号由第二夜证据支持。
- 原生流式帧对照 9/9 失败。540×320 先收记录再开卡片、提示先于折叠两种顺序仍均为 8px，0/11 字。聚焦舞台后，菜单上缘也会裁约 10px，中心尚可点，展开仍能用。360×420 还有 29px，可读到字，但声音按钮上缘被裁约 1.3px。
- settled 将按钮和阅读键后的等待分别延长至 420ms 与 210ms。21 项有 8 项失败。狼聊 360×420 同步时三端均见上述边缘裁切。白天长句用 `openJumpGame(page, undefined, false)`，6 号第 38 条，开卡片后收起再回台词，按 Home、ArrowDown、PageDown、End、Home。540×320 有同步时三端两次 Home 均漏掉首字上沿，Chrome 字形 y=227.2–246.2，裁切区从 231.3 开始。WebKit 512×320 无提示或正在思考也会如此，字形 y=225.1–244.1，裁切区从 228.7 开始。这两项还应检查文本滚动与外层舞台对齐。三端 720×360 → 540×320 无提示、360×568 无提示和 512×320 狼聊思考的对照均通过。连续改变尺寸时短暂看不全的其他测点未单列阻塞。

### 逐项验收

组件文件默认在 `tests/client/`，省略 `.test.tsx`，浏览器文件在 `tests/e2e/`。列出退化时会失败的断言。测试策略中的历史数量和耗时按本轮实测另列。

| AC | 结论 | 断言与覆盖范围 |
|---|---|---|
| 1 | PASS | `a11y:113–158,197–237` 检查两套六位边框色、三种背景上的前景、渐变按钮和透明选中与悬停态，对比度至少 4.5∶1。`ux-fixes:81–95` 校验夜晚、白天的根节点与容器主题。 |
| 2 | FAIL | `game.spec.ts:201–290`、`readable-history.ts:4–105` 查同局发言与投票无横滚、容器可滚、裁切后可视高度大于 60px、实际滚动、字行三点命中、展开与菜单。`voice.spec.ts:229` 起覆盖狼人及村民长话、展开和静音。三端 `identity-window.ts:213–300` 校验折叠后的角色与队友、草稿和暂选、狼聊工具及首字。短屏折叠后再遇同步提示失败，见 C-419。 |
| 3 | PASS | `game.spec.ts:293–330` 和 `readable-history.ts:4–43` 要求 1100×800、1280×800 菜单整框在视口和裁切祖先之内，中心可点，实际打开、Esc 关闭并还焦。 |
| 4 | PASS | `game.spec.ts:242–247` 要求新手引导可见、计算 display 有效、输入为空。`a11y:282–301` 排除隐藏规则。`voice.spec.ts:8–100,133–160` 检查听完或快进的提示和操作交还。 |
| 5 | PASS | `ux-fixes:98–113` 断言 4 号思考提示随 thinking 出现、done 消失。`reading-state:52–64` 与三端 `mobile-reading.ts` 检查开合及异常恢复。 |
| 6 | PASS | `ux-fixes:117–189` 正查剩余 18 秒、排除 10 秒，核对选中类及 CSS、狼聊输入类、准备还剩 5 秒和 35 秒前计时的刷新恢复。`wolf-chat:218–239` 自定义聊天时间 42 秒，`tests/server/phase-timer.test.ts:141,184` 核对投票默认 20 秒和覆盖。 |
| 7 | PASS | `ux-fixes:192–227` 要求录音中按钮未禁用、停止调用一次且入口复原。三端 `recording-layout.ts` 检查长预览、停止、降级、草稿与焦点。 |
| 8 | PASS | `ux-fixes:234–336`、`ux-fixes-home:162–202` 检查只关闭顶层、合成输入与长按不多跳。`playback-keys.ts:95–152` 分别从台词和四个工具键验证正常与拦截、迟到回调、每次只进一句、无误开菜单或行动。 |
| 9 | PASS | `ux-fixes:346–397` 断言关窗与定位序号 5。`ux-fixes-home:25–48` 对提问者正查 5 号、排除 1 号。`event-panel:348–398`、`reading-state:106–151` 核对放弃遗言、同文、离开底部 1px 与主动 End。三端 `record-jumps.ts:174–303`、`reading-position.ts:248–396` 检查序号 35 的首字、整行、焦点、队列、未读与零行动。 |
| 10 | PASS | `ux-fixes-home:52–114` 查默认屠边、禁用模式及切换。`game.spec.ts:180–197` 要求建局请求匹配 `slaughter-all`、`scripted`。`Home.tsx:199–220` 的文案取自 TERMS。 |
| 11 | PASS | `a11y:33–52,282–314` 检查焦点替代、禁用 :has、旧底色、覆盖层硬编码色、废弃夜间样式、PhaseClock 和语音调试输出，另查录音动画减弱。 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:34–76` 要求五身份词表非空、两组违规为空。`a11y:316–330` 限制客户端源文件与样式单文件不超过 400 行。 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 扫描入口和全部客户端脚本，五次冷启动各下载超过 50,000 字节，开始按钮可用，中位数 ≤ 2s，无接口与角色图请求。引擎相对 main 无差异。 |
| 14 | PASS | 见正式命令表。 |

### 五维评审

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-2 在 C-419 失败。保留 C-417、C-418 的正反断言，新增同步提示与身份并存时的狼聊和白天长句。 |
| 规则 | FAIL | C-419 违反 UI-7，建议按上述测量验证所有祖先。UI-5 的 thinking 仍通过。复核 ARCH-1、11、RUL-14、15、17、20 至 23 及 §6，未改合法行动、时限或规则状态机，无新增未裁决分支。 |
| 安全 | PASS | `App.tsx:87–94,147–160` 和 `GameStageColumn.tsx:59–95,123–133` 延续投影视图和公开与私有记录分离。定位依 `EventPanel.tsx:38–52` 的公开发言序号。`SpeechFeed.tsx:315–359` 仍以 React 文本渲染。未新增授权、写请求、密钥、原始 HTML、私聊外放、复盘推理或错误日志路径。保留 FR-9、SEC-1、5、8、AI-5、RUL-21 与观战隔离断言。 |
| 性能 | PASS | AC-13 与打包扫描通过。`use-history-origin.ts:39–50` 只在连续换句且正在翻读时判断正文，`feed-position.ts:8–40,98–116` 复用列表定位，边界裁切时才量行，未引入网络调用或无界查询。保留局部滚动和首屏断言。 |
| 可维护性 | NEEDS WORK | `SpeechFeed.tsx` 378 行，展开与菜单共用定位。客户端改动均在 STYLE-6 上限内，测试文件 `reading-position.ts` 已 396 行。建议在既有身份测试中复用流式提示和字形检查，独立参数化宽高及先后顺序，保留无提示对照。 |

**适用范围和未验证项**。这是浏览器回合制游戏的局内展示与交互。平台认证、持续帧率、手柄、成长线、SDK、账号、迁移、存档版本、离线同步和 SEO 不适用。未改变引擎，032 不要求另跑批量无界面对局，完整测试已含相关自动对局。浏览器证据限本机 Chrome 通道、Firefox 与 WebKit、模拟视口与触屏、受控事件和音频。未验证实体手机、独立 Safari 或 Edge、实机麦克风、系统读屏或真人听感，未调用付费模型和云端语音。

### 还原和收尾

撤下临时测试后在 p 复跑 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '收起记录后能读清身份|从舞台查原话时播完'`，退出 0，`6 passed (24.4s)`。上轮问题的反向注入均命中，恢复后的断言稳定通过。补充的失败在没有注入任何实现改动时出现，已用原始字节和独立场景复现。按 SUBAGENT-REVIEW §3 双副本规则，采用 f 的一次完整实跑和 p 的逐条双向核验，补充失败单独计入结论。

写结论前复核三处 HEAD、树、索引和 752 个文件的字节清单与起始值全部相同，工作区均为空，15 份临时测试返回件与源文件逐字节一致，清单摘要 `6ec03b02170d`。端口无监听。对照 `git status --porcelain --untracked-files=all --ignored -z`，f、p 清单分别为 `e1e0eb15b9b6` 和 `c2653b4ec652`。起初将 f 的 480 项 Vitest 缓存计入安装清单，查明均生成于本轮 Vitest 运行期间，含 478 个缓存文件和两个缓存标记。分开计数后，两处安装清单都与初始一致。f 另有 19 项 Vite 依赖与测试结果、覆盖率 1 项、对局日志 56 项。两处均有完全相同的 98 项 dist 输出（路径与字节清单 `0196df6f613a`）和各自的 Playwright 结果标记，未分类项 0。

核对完整路径和两个独占的 detached 登记后，分别从原件执行普通 `git worktree remove`，均退出 0。登记已消失，残留根各自仅有 node_modules，0 文件、354 个目录、675 个内部目录联接，清单摘要分别为 `b2c68a899141`、`9d1937c6ee1d`。不跟随链接复核后整目录送入系统回收站，核对两个条目原位置均在 Local/Temp，原路径和登记均已消失。再次核对原件及暂存区不变。仅追加本报告和更新索引，未提交、推送或合并。

## Round 14 -- 2026-12-23

**Changes requested · 风险 Medium**。第十三轮 C-419 在原尺寸和原操作顺序下已双向验证关闭。正式检查通过，补充实跑发现两项阻塞。竖屏同步时播报控制和文字仍会被裁（C-420），查原话后流式状态与换人相遇可能截断首行（C-421）。C-408 保留非阻塞建议。

### 范围与隔离

本机日期 2026-12-23。上下文独立，未参与实现。原件 `codex/rfc-032-readable-discussion` 进入阶段 8 时为 `Implemented`。RFC 抬头和索引 §3 同列 012、016、025、026，四项均为 `Reviewed`。本轮待审 `a2511632fb19bae2a1052e64d172ccb7ee8123c5`，唯一父提交为第十三轮待审 `33d76c1a75e3ea097de07e74cce8c05e60e391bf`。从 CR-030 更新后的第四轮完整评审追到本轮，逐段 `git merge-base --is-ancestor` 核实 `897f760 → 3d54cae → 83e07e6d → 933555fe → e1641e51 → bfc2cfaf → 25e0cd9a → e181ee72 → 28462cdd → 33d76c1a → a2511632`，均退出 0。

依据 REVIEW-PROMPT §2 采用窄复核。对照最新 FILES CHANGED，`git diff --stat 33d76c1a HEAD` 的 9 个文件共加 432 行、删 5 行。实现为 GalgameStage、compact-history，测试为 browsers、reading-keys、voice-resync，另有 RFC、索引、测试策略和第十三轮评审。重做 C-419、C-408，检查收起、展开、身份、菜单、语音、快捷键、当前正文、同步状态、发言草稿与选票。保留全部 14 项验收与正式门禁。

采用 PRD 的 game + web app 分类。按 FR-18、51、54，NFR-6，F30、40、66、69，D63–65 及 C-308、C-310 核实裁切、点击和首屏边界。旧版 032 §4 的席位说明按 012 AC-9、033 及 D63 已登记的演进处理。对照 013 原话、025 和 027 语音回退、033 当前句与历史记录、035 和 036 的后继约束。未把后继专属视觉尺寸纳入本轮。

原件与两个独占副本均在 `C:/Users/10713/AppData/Local/Temp/`。原件 `howl-r32-read-c83e`，用 `git worktree add --detach` 分建全量 `h32rev14f-1c5d`（f）和探针 `h32rev14p-1c5d`（p），辅助目录 `h32rev14x-1c5d`（x）。Git 初次访问提示目录归属差异，限进程指定上述受信任的准确工作树路径，未改全局配置。三处核实 HEAD、树 `aecf716969d6` 和 `git status --porcelain --untracked-files=all` 空，无补丁和未跟踪输入。索引 `git ls-files --stage -z` 的 SHA-256 均为 `f30c33dcfd6963a4f3103aa681d99597e154e8a24eda5d2573f545fb3d519080`。按 `git ls-files -z` 顺序将 753 个受控文件的相对路径、原始字节 SHA-256 小写串配对，紧凑 JSON 的 SHA-256 均为 `e89e9cad2b2726d3ad621da122cc585c495c871b4c8e302d72d7d24a7a267808`，含构建和测试配置，锁文件 `69c467b75540`。

Windows，PowerShell 7.7.0，Node 22.24.0，pnpm 10.33.0，Playwright 1.65.1。首次在默认 PATH 探测 Python 与 FFmpeg 不可用，实跑前按 README 用会话级 HOWL_PYTHON 和 PATH 核实 CPython 3.12.16、FFmpeg 和 FFprobe 9.0.2。f、p 分别安装依赖，Vite、Vitest、构建、对局与 Playwright 输出按工作树隔离，TEMP 和 TMP 分设 x/f 与 x/p，E2E_PORT 和 PERF_PORT 分别为 49440、49441 与 49442、49443。采用项目本机 Chrome 通道、Firefox 和 WebKit，端到端服务使用 HOWL_FAKE_AI=1。与同机其他完整测试错开。

### 正式实跑

除另注均在 f 串行执行。下述命令退出码均为 0。Node 的代理实验警告未影响结果。

| 命令和范围 | 关键输出 |
|---|---|
| `pnpm install --frozen-lockfile`，f 和 p 各一次 | `Packages: +281`、`reused 281, downloaded 0`。两处安装清单各 51,584 项，仅 node_modules，含 Git 忽略标记、NUL 分隔的摘要同为 `f7e65e312b0b` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx tests/client/a11y-status.test.tsx tests/client/playtest-ui.test.tsx tests/client/voice.test.ts --maxWorkers=2` | `Test Files  10 passed (10)`、`Tests  102 passed (102)` |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | `Tests  3 passed (3)` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 三份 tsconfig 的 `tsc --noEmit` 和 `eslint .` 无诊断，`All matched files use Prettier code style!` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | `OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`。14 项跨 RFC，F45 延后 |
| `pnpm test` | unit + client `Test Files  170 passed (170)`、`Tests  1643 passed (1643)`、`67.08s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`74.28s` |
| meta 覆盖率与 coverage/coverage-summary.json | `"lines":{"total":1165,"covered":1129,"skipped":0,"pct":96.9}`、`"branches":{"total":996,"covered":890,"skipped":0,"pct":89.35}`，满足 TEST-2 |
| `pnpm build` | `index-DzwdnQv4.css 79.57 kB │ gzip: 14.84 kB`、`App-Dzb_VSw4.js 225.97 kB`、`dist/server/index.js 368.56 kB`，`built in 213ms` 和 `built in 81ms` |
| `pnpm test:perf` | `3 passed (3.6s)`。五次冷启动的用例合计 `807ms`，中位数通过 2 秒断言，输出未单列中位数 |
| 原件 `git diff --check 33d76c1a HEAD`、`git diff --exit-code 33d76c1a HEAD -- src/engine src/server src/shared package.json pnpm-lock.yaml`、`git diff main --name-only -- src/engine` | 均无差异或诊断，核对时本地 main 为 `96977c14` |
| `pnpm test:e2e` | `Running 177 tests using 1 worker`、`177 passed (10.3m)`。Chrome 81、Firefox 48、WebKit 48。开局到投票各 43.1s、49.5s、17.8s。新狼聊用例各 1.9s、2.2s、2.2s，长句各 1.4s、1.6s、1.7s |

### C-420 · 阻塞。竖屏出现同步提示时，播报按钮和文字被裁

玩家收起发言记录，开着身份卡听 7 号说话，焦点在静音上。自动同步提示一出现，按钮下部超出播报区。360×467 的 Firefox 连按 Home、向下、PageDown、End、PageUp、Home，六次都看不全一个字。三个引擎在 360×480 下都无法完整显示四枚按钮。中心仍能点到，不足以证明按钮或标字完整。

**最短复现**。沿用 `tests/e2e/voice-resync.ts:89–148` 的 readDuringSync，仅将第 90 行的初始视口改为 360×480，其余操作、投影和断言不动。三端均在第 116 行 `reachable(controls.last())` 失败。360×467 的 Chrome 和 Firefox 也失败。第 116 行在后续遍历前已经能测出问题。540×320 与 568×320 现有断言通过。

**独立交叉验证**。另一组把白天的投票改为放逐一名村民，再跳过遗言进第二夜，沿用真实 step、1 号投影、StreamBus 补偿窗口断言和浏览器原生 EventSource。固定窗口，等待提示后 480ms，逐键停 310ms，台词阅读键后停 280ms。量 Range 与视口、全部裁切祖先交集，误差 1px，另查中心命中。无行动请求。以下 y 坐标为 CSS px。

| 视口 | 舞台内高，Chrome / Firefox / WebKit | 实测 |
|---|---|---|
| 360×467 | 20 / 20 / 44 | Chrome 静音按钮 279.5–310.4，可用 279.8–299.8。「静音」两个字下沿 302.5。End 后 10 字均未露全。Firefox 字形下沿 303.8，可用区止于 299.9，六次均为 0/10。WebKit 此档通过。 |
| 360×480 | 27 / 27 / 23 | 四个按钮实高均约 30.8。静音下沿各为 316.2、316.5、321.0，裁切下沿 312.7、312.7、312.5。先收记录后看身份也失败。 |
| 360×465、360×495 | 三端通过 | 上下相邻对照，按钮整框与首尾均过。360×470 无提示或思考提示对照通过。 |
| 375×470 | Chrome 和 Firefox 各 22 | 先开身份，收起后收到同步，按钮均被裁，End 不能读完。另测 360×470 先有同步再收起，现象相同。 |

**定位与建议**。`src/client/styles/compact-history.css:124–154,247–276,286–313,344–357` 的菜单宽度、提示换行及身份卡高度与 `styles/phone-discussion.css:70–72` 的三行布局共同分配主区。在约 165px 高的分界附近，上方折叠栏实际占约 65px，卡片约 74px，扣去行距后播报区域只剩 22px 左右。`components/GalgameStage.tsx:10–19,64–76` 只能对齐当前窗口内的元素，无法让约 31px 高的按钮装进 20px。建议按换行后实际剩余高度分配身份和舞台空间，允许主动滚到需要的部分。补测相邻高度、开合顺序、已聚焦后才收到同步以及无提示对照，保留按钮整框、首尾字与身份内容断言。依据 FR-18、51、54，NFR-6，F40，UI-7，032 AC-2 和 §032 第十三轮补充计划。

### C-421 · 阻塞。查原话后，播报换人和流式消息结束一起发生会截掉首行

菜单定位 3 号第 35 条后，读者把这行留在主区底部，仍能完整阅读。6 号说完短句，7 号接上长句，恰逢下一位的流式状态更新，原话下沿被挤出屏幕。列表仍获焦，序号正确，仍提示一条未读，500ms 后首行仍被截。此处违反 FR-54、F69、UI-7 和 §032 第十至十二轮保留主动阅读位置的约定，影响 AC-2、9。原有无并发事件的直接换人路径保持通过。

**复现**。复用 `tests/e2e/reading-position.ts:382–395`，720×435，减少动态效果。导航前装 `const emit = await installStream(page, 8)`。用 `openJumpGame(page, undefined, 'short-first')` 令 38 在播、39 排队。先 `await emit('thinking')`。点菜单、公开事件、「2 号放弃遗言」，等列表获焦与两个绘制帧。在 `.feed__head` 上用真实滚轮 `page.mouse.wheel(0, -53)`，等 420ms，此时 `readableLine(page, 'first')` 为 true。分别在两个零延时定时器中派发 `test-stream` 的 `{type:'done',id:40,seat:8,text:'我先听听。'}` 和调用 `window.__finishVoice()`，交换顺序也可。第 39 条出现后等两帧，再等 500ms，各查首行、35 高亮、焦点、未读、请求。页面未强设 scrollTop 或样式。

| 引擎 | 主区下沿 | 35 首行下沿，换人前 → 两帧后 → 500ms 后 | 主区 scrollTop |
|---|---|---|---|
| Chrome | 383 | 382.42 → 385.64 → 385.64 | 49 |
| Firefox | 383 | 382.73 → 386.23 → 386.23 | 48.82 |
| WebKit | 383 | 382.54 → 386.04 → 386.04 | 56 |

三端均为 true → false → false。WebKit 在先结束语音、下一次 evaluate 再发 done 时也能复现。只有语音结束、保持思考提示不动时，同样的滚轮位置三端都能看到首行。另把 38 的 done 和其语音结束放在同一任务交叉验证，详见补充实跑。

**定位与建议**。`src/client/use-history-origin.ts:39–50` 只在 seq 改变的那次检查是否还有完整行。`VoiceStage.tsx:105–126,306` 会先显示队首，再把当前句同步给上层，`GameStageColumn.tsx:59–72`、`SpeechFeed.tsx:100–138` 的历史列表和未读提示随之改变。两次布局之间若首行刚好被推走，序号未再变化，外层没有恢复。`feed-position.ts:21–41,98–116` 可复用来在最终布局核对选中的原话。建议在用户还在读、未主动移走的条件下复核选中行，保留主动滚回舞台和滚到最新时的行为。用真实滚轮确认换人前已完整，并在换人及同步提示消失后分别检查实际正文，覆盖先后次序和无提示对照。

### 上轮 C-419 双向验证

**原复现路径关闭**。p 的临时用例复用 `identity-window.ts:277–300`、`installStream(page,8)`、`openDecision(page,'chat')` 和首夜 first-line。触屏开卡，Tab 到收起后 Enter，发 error，从展开键反向到四控制和台词。另按上轮放逐村民路径，真实 step 从种子 13 到第二夜，确认无 REJECTED、白天逐字经 SseOutputChannel 后 `bus.replay(gameId,0)===undefined`，用两次轮询的真实投影和原生事件流传 SNAPSHOT_REQUIRED。三端固定 540×320、568×320 下舞台内高均为 53、53、46px，360×420 为 37、37、37px。四键整框可见，Home、End、再次 Home 均读全「这晚先看看大家的意见」。这里只计原文 10 字，排除 aria-hidden 的游标，故与上轮 11 的口径不同。无提示、先收再开身份、提示先到、聚焦后才变更、812×375 对照通过。另用第 38 条白天长句，540×320 自动同步，512×320 思考和无提示，保留先看身份后收起，三个引擎均能回到首尾。新尺寸的失败见 C-420。

仅在 f 全量通过后在 p 逐次变异。备份待审字节，检查唯一命中，核对单文件 diff 和注入后摘要，逐条按备份还原并复查全部受控变更为空。下列为 SHA-256 前 12 位，A 至 E 用 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '狼聊同步时收起记录|收起记录查看身份时出现'`。组前 `6 passed (19.1s)`、A 至 D 恢复后 `6 passed (19.4s)`、E 后 `6 passed (20.1s)`，均退出 0。各项失败退出 1。

| 单处撤回 | 待审 → 注入 → 还原 | 实测 |
|---|---|---|
| A，compact-history.css 去掉 flex-wrap | `478fcbd31952 → 96f20b745432 → 478fcbd31952` | `6 failed`。三端展开键被挡，voice-resync.ts:127,175 均为 covered。 |
| B，GalgameStage.tsx 关闭 Home、End 的舞台定位 | `f98feb232b1a → 3d716520787a → f98feb232b1a` | `2 failed`、`4 passed (23.9s)`。WebKit 的 540px Home 在第 141 行收到 false，Chrome 在 812px 第 132 行控制下沿 321，裁切下沿 317.2。白天长句未触发，见 F、G。 |
| C，去掉 resize.observe(stage) | `f98feb232b1a → b1d07f31612d → f98feb232b1a` | `3 failed`、`3 passed (18.8s)`。第 116 行已获焦的静音键下沿分别为 249.4、249.2、253.4，裁切下沿仅 224.2。 |
| D，去掉 focusin 校正 | `f98feb232b1a → 01ff42290fdc → f98feb232b1a` | `1 failed`、`5 passed (18.8s)`。Firefox 白天长句第 171 行控制下沿 271.3，裁切下沿 267.2。 |
| E，将末尾提示换行规则的容器高度上限置 0 | `478fcbd31952 → ea282fa40f3b → 478fcbd31952` | `5 failed`、`1 passed (33.0s)`。三端静音再次被裁，Chrome 下沿 257.4，裁切下沿 225.2。Chrome 和 Firefox 的白天长句在 reading-keys.ts:312 的 End 末字断言收到 false。 |
| F，同 B，独立检查先开身份后收起的白天长句 | `f98feb232b1a → 3d716520787a → f98feb232b1a` | 退出 0，`9 passed (26.0s)`。单撤这一分支仍绿，焦点、布局及原有文本滚动仍有效。B 的短句已检出这一分支，另按 G 检查长句。 |
| G，只让 showPart 直接返回 | `f98feb232b1a → fd15ca7f88de → f98feb232b1a` | `3 failed`、`6 passed (24.2s)`。WebKit 三项均在 Home 失败。540×320 首字上沿 166.5 而可见区始于 178.2，512×320 有无思考均为 190.1 与 224.7。 |

F、G 分别用 `pnpm test:e2e tests/e2e/r14-dayOrig-browsers.spec.ts --workers=3 --fully-parallel`（`c20f3fae9142`）。固定窗口按 Home、ArrowDown、PageDown、End、PageUp、Home，核对真正的 Range 和首尾命中。组前、F 后及 G 后分别 `9 passed (24.3s)`、`9 passed (24.5s)`、`9 passed (24.1s)`，均退出 0。F 的单项仍绿不作为反证。B 和 G 分别确认短句和长句退化，C、D、E 确认控制裁切。

### 额外实跑与 C-408

以下仅在 p 使用临时文件，未变更实现。临时命令均为 `pnpm test:e2e` 后逐个列出 `tests/e2e/r14-<名称>-browsers.spec.ts`，加 `--workers=3 --fully-parallel`，除注明外无过滤。列表按运行批次记录。

| 名称与 SHA-256 前缀 | 退出码与输出 | 核实范围 |
|---|---|---|
| matrixSpec `5a6d895b7c9f` | 1，`3 failed`，`111 passed (1.9m)` | 首夜与第二夜、白天长句、先后顺序及相邻尺寸。只有 360×480 首夜模拟同步时三端按钮被裁。 |
| 原仓库用例 `pnpm test:e2e tests/e2e/browsers.spec.ts --project webkit --grep '从舞台查原话时播完' --repeat-each=6` | 0，`6 passed (28.1s)` | 单 worker 原有完整流程，含 720×435 减少动态效果、列表获焦后立即结束语音。 |
| edge `8d1056e4b7b2`、tmpjump `0d33476e73c5`、audio `6d9ca8c04524` | 0，`36 passed (56.3s)` | 分别采集 6 档宽度、高 350–570 每 3px 的按钮范围，测 720×435 原位点击、回车、等两帧或 350ms，以及 C-408。采样脚本仅记录边界，没有断言每档可见，360 和 375 宽出现裁切，用固定窗口重验。 |
| lower `f6e5b80a7a29`、fixedCases `b982115c06ed`、adj `60bb438672e9` | 1，`14 failed`，`79 passed (1.8m)` | 14 项均为 C-420。无流式变更、不同滚轮余量共 15 项通过。540×320、568×320、360×420、720×360 共 48 项发言、投票、短句、长句、静音再开、菜单及焦点、清除提示再同步均通过，无行动请求。 |
| orig `4e6b77f37174`、sim `2858d2f45bce`，加 `--grep 'exact-360\|lower-quiet\|lower-thinking\|lower-error'` | 1，`28 failed`，`26 passed (1.0m)` | 原读狼聊用例仅变初始高度与宽度，Chrome 和 Firefox 的 467、470、476、480，WebKit 的 476、480 均在静音键整框失败，另 8 项过。序号 38 的 done 与语音结束同任务，分两种先后，Chrome 和 Firefox 无提示、思考、同步均失败。WebKit 在思考或同步时也失败，包括语音先结束、下一次 evaluate 才发 done。换人前先等提示消失的对照均过。 |
| queued `122cdb71e4e7` | 1，`18 failed`，`18 passed (42.4s)` | 改为 8 号下一条流式消息，两个独立浏览器任务、交换顺序、稍后到达和只播完，三种提示状态。C-421 再次出现。 |

**C-408 仍为非阻塞建议**。以 `playback-keys.ts:6–93` 的第 2 条为起点。点击后发送 old-audio failed，5.3 秒后仍停在 2，朗读计数 0，开启键消失且可下一条。另一路保留原生 Audio 解码，只令首次 play 报 NotAllowedError，无效测试音频随即 error。三端都已回退朗读 1 次，仍显示「点击开启声音」。再点收到 NotSupportedError，朗读仍为 1 次，显示下一条。两路按 Esc 均只到 3，余 4 条，菜单和行动请求为零。下一条也用同一无效音频时，Chrome、Firefox 记录到 error 和 play 拒绝，朗读调用累计从 1 到 3，WebKit 取样时为 2。替身只计调用，未据此判断真人听到的次数。建议随 035 在 `VoiceStage.tsx:172–201,215–229,289–303` 同步清理拦截状态，对同句回退去重，保留旧回调隔离与单步推进。

### 验收逐项核对

下表给出本轮实际执行的断言以及退化时会触发的检查。组件文件默认在 `tests/client/`，省略 `.test.tsx`，浏览器文件在 `tests/e2e/`。按测试策略 §032 将旧轮次样本数与本轮结果分开。

| AC | 结论 | 失败条件与依据 |
|---|---|---|
| 1 | PASS | `a11y:113–158,197–237` 检查白天与黑夜边框均为六位颜色，三种背景下前景、渐变、透明选中与悬停任一对比度低于 4.5∶1 会失败。`ux-fixes:81–95` 要求 documentElement 与应用层昼夜属性一致。 |
| 2 | FAIL | `game.spec.ts:201–290`、`readable-history.ts:4–105` 在 360×720 同局发言和投票要求无横滚，检查滚动属性、可视高度 >60px、实际位移、整行与多点命中。`voice.spec.ts:229` 起查狼人及村民听长话、展开与静音。`identity-window.ts:213–300` 查角色、队友、草稿与暂选。`voice-resync.ts:89–180` 查同步提示、四键、首尾字、菜单及展开入口。固定短屏与换人并发时未通过，见 C-420、421。 |
| 3 | PASS | `game.spec.ts:293–330` 配合 `readable-history.ts:4–43`，1280×800 与 1100×800 任一菜单越过视口或裁切祖先、中心被挡、点击无法打开、Esc 未关闭或未还焦均失败。 |
| 4 | PASS | `game.spec.ts:242–247` 要求发言引导可见、display 非 none、发言框为空。`a11y:282–301` 排查隐藏样式，`voice.spec.ts:8–100,133–160` 核对等待、播完和快进的操作交接。 |
| 5 | PASS | `ux-fixes:98–113` 的第 4 席思考提示随 thinking 出现并在 done 后消失。`reading-state:52–64` 查折叠和恢复，`voice-resync.ts:155–179` 从第 8 席思考切换到同步，检查状态整框与文字命中。 |
| 6 | PASS | `ux-fixes:117–189` 查 18 秒且排除 10 秒，选中类与全局样式、输入类、准备差 5 秒及已过门槛两种刷新结果。`wolf-chat:218–239` 查自定义剩余 42 秒，`tests/server/phase-timer.test.ts:35–36` 查狼票默认 20 秒。 |
| 7 | PASS | `ux-fixes:192–227` 查录音按钮未禁用，停止只调用一次且入口恢复，`recording-layout.ts` 查长预览、停止、草稿与焦点。 |
| 8 | PASS | `ux-fixes:234–336`、`ux-fixes-home:162–202` 查顶层关闭与单次推进。`playback-keys.ts:95–152` 覆盖台词和四个按钮、拦截、长按及迟到回调，检查每次只进一条、无菜单与行动。 |
| 9 | FAIL | `ux-fixes:346–397` 查关菜单并到序号 5，`ux-fixes-home:25–48` 要求提问者为 5 号且排除 1 号。`event-panel:348–398`、`reading-state:106–151` 查跳过、同文和未读。`record-jumps.ts:174–303`、`reading-position.ts:248–396` 查序号 35 的首字、首行、焦点与换人后位置。C-421 在换人与流式更新相遇时失败。 |
| 10 | PASS | `ux-fixes-home:52–114` 查默认屠边、禁用项和切换。`game.spec.ts:180–197` 要求建局请求含 slaughter-all 及 scripted。首页规则文案来自 TERMS。 |
| 11 | PASS | `a11y:33–52,282–314` 扫描焦点替代、:has、夜间旧类、覆盖层旧色、PhaseClock 与 VoiceStage 调试输出，并查减少动态效果。 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:34–76` 查五身份词和术语，两类违规须为空。`a11y:316–330` 逐个检查客户端源码与样式 ≤400 行。 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 查入口、所有客户端脚本、无模型调用代码，五次全新上下文下载各逾 50,000 字节。开始键可用前不请求接口和角色图，中位数 ≤2 秒。引擎相对 main 无改动。 |
| 14 | PASS | 见正式实跑表，完整客户端、单元、meta 和浏览器均按默认入口执行。 |

### 五维结论

| 维度 | 结论 | 证据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | 既有 14 项验收对应测试都运行，新增固定高度和消息交接条件暴露 AC-2、9 的覆盖缺口。保留原 177 项并增补 C-420、421 的失败条件及相邻对照。 |
| 规则遵循 | FAIL | 必要信息和操作被裁切违反 UI-7，保留 UI-5 的提示全文及 A11Y-1 键盘入口。按 ARCH-1、11 和 §6 核对，未更改判断合法动作、RUL-14、15、17 计时和 RUL-20 至 23 的推进与权限，无新增未裁决分支。 |
| 安全 | PASS | `App.tsx:87–94,147–160` 保留投影与选举遮罩。`GameStageColumn.tsx:59–95` 区分公开和狼队记录，GalgameStage 继续用 React 文本渲染，新增监听只量本地元素。未改接口、鉴权、密钥、复盘 reason、日志与行动入口，未发现新增身份、私聊、死因或语音暴露。保留 FR-9、SEC-1、5、8、AI-5 和 RUL-21 对应检查。 |
| 性能 | PASS | 首屏与构建扫描通过。GalgameStage.tsx:22–38 仅按本舞台和正文两处尺寸变化检查焦点，卸载时移除 focusin 并断开观察，未增加轮询、数据库访问或网络调用。建议继续限制到当前活跃控制。 |
| 可维护性 | NEEDS WORK | GalgameStage 394 行、compact-history 357 行、voice-resync 180 行。新用例复用逐字检查，但只在单一初始高度下收到原生同步事件。建议分离视口、到达顺序与提示状态，抽取固定窗口下的参数化回归，复用现有可见性助手。 |

**适用范围**。浏览器回合制游戏没有上架认证、持续帧预算、手柄、成长线、账号、独立资源授权、存档格式、数据库迁移、离线同步与 SEO 要求。未改规则引擎，032 无独立批量 selfplay 门禁，已跑完整测试中的自动对局。证据限本机三引擎、模拟视口、触摸、受控投影和语音。未验证实体手机、独立 Edge 或 Safari 的多版本、系统读屏、真人听感、实机麦克风或真实云端服务。未调用付费模型。无未执行的本轮必跑项。

### 还原与收尾

采用 SUBAGENT-REVIEW §3 双副本规则。f 先完成所有正式检查并通过，未做探针。p 的变异逐项还原，组前组后独立实跑，额外复现中的失败记为产品问题。复核时三处 HEAD、树、索引、受控文件清单与字节摘要均同起点，工作区均空，四个端口无监听。11 个临时脚本按完整校验和收回，与创建时字节一致。

`git status --porcelain --untracked-files=all --ignored -z` 的 f、p 清单分别为 `fafd91dca354` 和 `13f20d510397`。两处各 51,584 个安装项清单与起始相同，98 项 dist 的路径与字节摘要同为 `5f301d91520a`，各有一个 Playwright 结果标记。f 另有 Vitest 缓存 480、Vite 缓存 19、覆盖率 1、对局日志 56，未分类项 0。核对实际路径及独立登记，分两次从原件执行普通 `git worktree remove` 均退出 0。登记消失，残余各仅有 node_modules，354 个真实目录、675 个指向本轮依赖内部的联接、0 文件。不跟随链接确认后整目录移入系统回收站。辅助目录 1,646 项，清单 `656c75d96814`，无链接或其他输入，一并收回。复查三个回收站条目的原始位置，原路径均不再存在。交接仅追加本轮报告并维护索引，未提交、推送、合并或删除任务分支。

## Round 15 -- 2026-12-23

**Changes requested · 风险 Medium**。C-420 和 C-421 的原路径关闭，C-408 仍为非阻塞建议。新增 C-422 阻塞 AC-2。短屏收起记录后，按翻页再按 Home 或 End，已回到眼前的台词会继续移出播报区。

### 评审范围与版本

按项目第 8 阶段独立窄复核。未参与实现，未接收实现对话。原件 `codex/rfc-032-readable-discussion`，`git status --short --branch --untracked-files=all` 无待审外的文件或改动。索引入场状态 `Implemented`，RFC 抬头与索引 §3 同列 012、016、025、026，四项均为 `Reviewed`。从 CR-030 后的第四轮完整评审起，逐段运行 `git merge-base --is-ancestor`，`897f760 → 3d54cae → 83e07e6d → 933555fe → e1641e51 → bfc2cfaf → 25e0cd9a → e181ee72 → 28462cdd → 33d76c1a → a2511632 → 1cb8cbdf` 全部退出 0。

第十四轮基线 `a2511632fb19bae2a1052e64d172ccb7ee8123c5`，本轮 `1cb8cbdfd8bc002d1c6ebc40d9f9dd4d2858c1c6`。核对 RFC 最新 FILES CHANGED 与三个提交的 21 个文件。其中至 `1c78816` 的测试工具范围单独评审并直接返回结论。产品提交只动 `compact-history.css`、`use-history-origin.ts` 以及三份回归和三份阶段记录。围绕 C-420、421 及 C-408 复查，涵盖提示换行、身份卡、折叠与展开、键盘、播报队列和定位，保留全部适用门禁和 14 项验收。

PRD 类型为 game + web app。按 FR-9、18、51、54，NFR-6，F30、40、66、69 与 D63–65 核查。沿用已登记的 C-308 与 C-310，以 012、033 的九席现状和开始前不取接口及角色图为准。反查 033、035、036 的当前话、交接和记录入口，保留 013 的原话、025 和 027 的声音回退契约。

原件外在 `C:/Users/10713/AppData/Local/Temp/` 执行 `git worktree add --detach`，本轮专用 `hl15-51caf`（f 全量）和 `hl15-51cap`（p 探针），另设 `hl15-51cao`（o 工具旧版对照），`hl15-51cal`（l 临时脚本与日志）。首次创建因 .git 目录权限被拒，申请本轮所需权限后成功。核对 Git 登记、路径和状态，原件、f、p 均为待审版本，未叠加补丁或新文件。三处 `git ls-files -sz` 的 SHA-256 为 `c217fab1af1bf054274c19bfd3ddd1ab4b08b6eb70598fdb8775aad045810191`。按 `git ls-files -z` 顺序将每个相对路径、空格及文件原始字节 SHA-256 小写串以 LF 连缀，754 项摘要均为 `952f4f3e89eac66277c9d9e14c11a85eb242aae07d5561f0a5a775d2277c6f7d`，锁文件 `69c467b75540`，含全套构建测试配置。

本机 Windows，Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、CPython 3.12.16、FFmpeg 和 FFprobe 9.0.2。仅进程内设置 HOWL_PYTHON、PATH。三副本独立安装、缓存、对局数据和生成物，运行时 TEMP / TMP 分用 l 下的 f、p、o，端口 f 49440、49441，p 49442，o 49443。完整测试独占，原生朗读错峰，端到端按项目配置使用 HOWL_FAKE_AI=1。

### 实跑证据

以下均退出 0。默认在 f 串行运行，Node 报 `UNDICI-EHPA` 实验性警告。数字仅计本轮，测试策略 §032 所列旧数量与耗时按该节作为历史样本。

| 命令和范围 | 关键输出 |
|---|---|
| `pnpm install --frozen-lockfile --reporter=append-only`，f、p、o | `Packages: +281`，`reused 281, downloaded 0, added 281, done`。初始忽略项各 51,584 个，清单 SHA-256 同为 `f7e65e312b0b` |
| `pnpm exec vitest run --project client tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/event-panel.test.tsx tests/client/spectator.test.tsx tests/client/reading-state.test.tsx tests/client/a11y.test.tsx tests/client/voice-stage.test.tsx tests/client/a11y-status.test.tsx tests/client/playtest-ui.test.tsx tests/client/voice.test.ts --maxWorkers=2` | `Test Files  10 passed (10)`，`Tests  102 passed (102)` |
| `pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts` | `Tests  3 passed (3)` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | `OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。与 o 警告逐项相同，14 项拆分及 F45 延后 |
| `git diff --check a251163 HEAD`、`git diff --exit-code main -- src/engine`、`git diff --exit-code a251163 HEAD -- src/engine src/shared src/server pnpm-lock.yaml package.json` | 均无输出。本地 main 为 `96977c14` |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 3 份 tsconfig 无诊断，`eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | `Test Files  170 passed (170)`、`Tests  1643 passed (1643)`、`67.61s`。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`、`71.55s` |
| meta 中的引擎覆盖率及 `coverage/coverage-summary.json` | `"lines":{"total":1165,"covered":1129,"skipped":0,"pct":96.9}`，`"branches":{"total":996,"covered":890,"skipped":0,"pct":89.35}`，达到 TEST-2 |
| `pnpm build` | `index-Ba7QusQZ.css 79.63 kB │ gzip: 14.85 kB`、`App-D_9EssZc.js 226.01 kB`、`dist/server/index.js 368.56 kB`，`built in 191ms` 和 `built in 74ms` |
| `pnpm test:perf` | `3 passed (3.7s)`，5 次冷启动合为一个用例 `(786ms)`，中位数通过上限断言，未输出精确值 |
| `pnpm test:e2e --list` 在 o 和 f，随后以 f 的 `pnpm test:e2e` 实际输出比对 | 两份清单各 `Total: 177 tests in 9 files`。忽略源位置和输出格式，实跑次序、浏览器、文件、标题均同 |
| `pnpm test:e2e`，项目默认单 worker | `177 passed (7.9m)`。Chrome 81、Firefox 48、WebKit 48。主路径 19.8、22.9、11.0 秒，狼聊同步 2.0、2.7、3.1 秒，从舞台查原话 2.0、2.2、4.4 秒 |

### C-422 阻塞。按完翻页再按 Home 或 End，当前台词先回到眼前又被滚走

第二夜狼聊，1 号打开身份卡，收起记录。正在自动同步，7 号说「这晚先看看大家的意见」。此时台词和四个控制都能单独操作。把焦点放在台词上，连续用翻页和首尾键，明明已经回到第一行，下一刻却只剩半行甚至整句消失。焦点没有离开台词，没有新消息、换人、视口变化和游戏操作。重复按一次首尾键可以恢复。

**最短复现**。沿用 `tests/e2e/voice-resync.ts:89–150` 的 readDuringSync 和触屏设置。初始固定 360×480，尺寸循环只取该档。用 Shift+Tab 从展开键经四个控制到台词，接着用下段代替原来的按键循环。检查时保留现有 `visibleLetter`。计时受绘制影响，应收集各档并记录每次结果。

```ts
for (const gap of [60, 80, 100, 40]) {
  await page.keyboard.press('End');
  await page.waitForTimeout(480);
  expect(await visibleLetter(words, true)).toBe(true);
  await page.keyboard.press('PageUp');
  await page.waitForTimeout(gap);
  await page.keyboard.press('Home');
  await page.waitForTimeout(1200);
  const ok = await visibleLetter(words, false);
  expect.soft(ok, String(gap)).toBe(true);
  if (!ok) {
    await page.keyboard.press('Home');
    await page.waitForTimeout(500);
  }
}
```

另用 Range 量正文每个字与祖先的可见交集及上下采样点。下表为 360×480 下的实际 CSS 像素。焦点均在 `.galgame-stage__body`，主区 scrollTop 保持 0。

| 引擎与间隔 | 舞台下沿 | 台词下沿，End 后 → Home 刚按完 → 1.2 秒后 → 再按一次 | 实际影响 |
|---|---:|---|---|
| Chrome 80ms | 312.77 | 302.58 → 310.58 → 320.58 → 309.58 | 可完整命中的字数 10 → 10 → 0 → 10，舞台 scrollTop 在 Home 后仍从 29 变成 19。截图显示下半行被裁 |
| Firefox 40ms | 312.73 | 303.18 → 312.85 → 337.42 → 310.20 | 10 → 10 → 0 → 10。上沿也已到 318.42，整行移出窗口。舞台 scrollTop 从 27.22 变为 2.65 |

**反方向**。Firefox 499×320，Home、ArrowDown、PageDown 后 60ms 按 End，字的上沿从 190.23 变成 181.67，550ms 后舞台上沿仍为 190.23。截图可见上半行被裁，重按 End 恢复到 192.73。Chrome 500×320 连续按 PageDown、End，刚按完 10 字完整，580ms 后末字下沿 185.03 已在舞台上沿 190.22 之外。对照按键分开或单独用 Home、End 可以看清。

**依据与修复建议**。FR-18、51，NFR-6，F30、40，UI-7、A11Y-1 和 §032 第十三轮补充计划要求可直接读到台词首尾。检查 `src/client/components/GalgameStage.tsx:11–18,53–86,315–322`，短句自身无需滚动时翻页可以落到外层舞台。Home、End 处理当前帧，`showPart` 看到台词已在窗口内会直接返回，先前按键触发的滚动仍可继续。建议让同一台词的翻页和首尾定位协调处理，短句外层可滚时也保证最后一次定位有效。既查按键后的首帧，也查滚动结束后的实际首尾命中，不覆盖后来主动滚到控制区的操作。保留长句内滚动、身份卡和展开键。

### C-420 与 C-421 双向验证

在 f 全量通过后，仅在 p 运行 `node scripts/test-e2e.mjs`，即 `pnpm test:e2e` 的项目入口。组前和组后 `--grep '狼聊同步时收起记录|从舞台查原话时播完|确认模式后显示|首次载入在 App 脚本|主路径：开始一局'` 各 `11 passed (1.3m)`，退出 0。组内每次先保存待审字节，与 HEAD 原文对照。撤回一处，确认只改目标文件，记录 SHA-256 前缀，退出后从备份还原，逐项核对摘要及 Git 无受控差异。工具负例另行交付，以下为产品两项。

| 原问题 | 撤回与还原 | 单项结果 |
|---|---|---|
| C-420 原路径关闭 | 仅撤掉 compact-history.css:276–277 的最小高度及说明，`2214c5284d14 → 478fcbd31952 → 2214c5284d14` | `--grep '狼聊同步时收起记录'` 退出 1，`3 failed`。voice-resync.ts:134 验证控制整框，三端下沿分别达 310.38、310.68、320.05，可见区止于 299.84、299.87、312.53 |
| C-421 关闭 | 仅撤掉 use-history-origin.ts:42–56 的延后复查，`023420e24158 → 192ae08961c6 → 023420e24158` | `--grep '从舞台查原话时播完'` 退出 1，`3 failed`。queued-reading.ts:49「排队直接换人后仍能读到原话」，三端 `Expected: true`、`Received: false` |

C-420 重做第十四轮的初始固定高度。第二夜采用真实 step、1 号投影、补偿窗口与原生事件流。360×467 在 Chrome、Firefox、WebKit 的舞台内高分别为 38、38、44，360×480 均为 38。开身份再收记录、先收再开、先有同步、聚焦静音后才同步，以及放逐村民跳过遗言后再进入第二夜的对照均可读到台词首尾并命中四键。原高度问题可关闭，连续按键导致的后续滚动见 C-422。

C-421 在 720×435 减少动态效果下先让 8 号思考，菜单跳到「2 号放弃遗言」对应的 35。列表获焦并等两帧，在标题上真实滚轮 -53，420ms 后确认首行完整，两个独立定时器分别结束 8 号流式状态与 38 的语音。测换到 39 后两帧和 500ms 两次。主区下沿 383，Chrome 首行下沿 382.42 → 332.64 → 332.64，Firefox 382.73 → 333.23 → 333.23，WebKit 382.54 → 334.04 → 334.04。交换顺序、稍迟送达、同次 38 的终稿、只换人、改为同步提示均通过。35 高亮与列表焦点保持，未读一条，38 在历史中仅一次，39 尚未重复写入。主动滚回舞台时主区仍为 0，主动 End 仍可读末条。没有行动请求。


### 补充实跑与 C-408

在 p 的当前构建使用 `pnpm test:e2e` 的入口加载临时 `tests/e2e/r15-<下表简称>-browsers.spec.ts`，三引擎默认加 `--fully-parallel --workers=3`。表中失败组退出 1，通过组退出 0。区分了探针前提、按键间隔和最终位置，不用不同间隔的通过覆盖失败。

| 简称和附加条件 | 结果与判读 |
|---|---|
| sync、queue、audio、near、adj | `3 failed, 150 passed (1.8m)`。第二夜固定视口 sync 35/36，Firefox 500×320 首字失败。第一夜 12 组视口和操作顺序 near 36/36。queue 和 adj 72/72，覆盖 720×434 至 436、568×320、真实滚轮 -52、-53、-54 及上述跨消息顺序。另两项为 WebKit 点击后没有焦点的无效前提，见下。 |
| focus 单跑 Firefox 500×320，fast 分别 `--project firefox --repeat-each=3`、选 500×320 `--repeat-each=8 --workers=1` | `1 passed (9.0s)`、`24 passed (24.1s)`、`8 passed (32.4s)`，分开按或未控制按键间隔时未稳定重现。 |
| aud2、villager、focus，随后 precise 单 worker 跑 Chromium | `3 failed, 66 passed (1.2m)`。明确把焦点移回下一条的声音对照 9/9，放逐村民跳过遗言路径 18/18。Chromium 499×320、500×321、375×390 三处 End 后约 270ms 不完整。固定间隔单跑 `6 passed (20.7s)`。 |
| stress、home 分别选 Chromium、Firefox | PageDown 接 End 每组 15 次，间隔 0 至 400ms，`1 failed, 5 passed (50.4s)`，包括 Firefox 499×320 的裁切。PageUp 接 Home 每组 13 个间隔，0 至 270ms，`6 failed`，两端 500×320 间隔 80ms 均可触发。 |
| min，三引擎六个初始视口，各用上文四个间隔 | `11 failed, 7 passed (1.1m)`。360×467、360×480、500×320、375×390、540×320、568×320。Chromium 六档均失败，24 次中 12 次首字不可读。Firefox 除第一档外五档失败，24 次中 6 次不可读。WebKit 六档均通过。脚本 SHA-256 前缀 `434f82f0ea8a`，Chrome 360×480 和 Firefox 499×320 两张裁切截图分别为 `3d9b87924b68`、`096900c7093e`。 |

**C-408 保留非阻塞建议**。沿 `playback-keys.ts:6–93` 使用实际无效音频和计数用的浏览器朗读替身。第 2 条第一次播放因 NotAllowedError 受阻，解码失败后朗读计数为 1，三端仍显示「点击开启声音」。点击后提示消失，计数仍为 1。另一对照点击后送达旧音频失败，5.3 秒后仍为第 2 条，朗读计数 0，提示已消失。首组 WebKit 两项以鼠标点击后直接按 Esc，检查发现焦点不在舞台，仍为第 2 条。按正式用例明确聚焦下一条再按 Esc，三端均只到第 3 条，余 4 条，无菜单和行动。下一段无效音频后累计朗读调用为 3，不能据此判断实际听到几次。建议随 035 核对 `VoiceStage.tsx:172–201,215–229,289–303` 的同句回退去重及解除受阻的提示时机。

### 测试策略与 14 项验收

下表用例均在本轮执行。组件路径为 `tests/client`，浏览器路径为 `tests/e2e`，简写省略文件后缀。退化会命中表内的具体检查。

| AC | 结论 | 可观察的失败条件 |
|---|---|---|
| 1 | PASS | `a11y:113–158,197–237` 从真实 CSS 读两套边框、文字、语义色、渐变及合成选中背景，缺六位色值或三底色任一比值低于 4.5 就失败。`ux-fixes:81–95` 检查昼夜切换后应用和根元素的属性。 |
| 2 | FAIL | `game.spec:199–289` 与 `readable-history:4–105` 在 360×720 同局发言和投票中量横滚、列表自然高度、可滚动距离、完整行及左中右三处命中。`voice.spec:249` 起覆盖狼人、村民长句，展开和静音。`identity-window:213–299` 检查角色、队友、草稿及暂选。`voice-resync:89–150` 和 `queued-reading:24–56` 分别约束折叠时的四个控制、台词首尾与换人时的原话。正式用例通过，快速翻页后首尾定位不持久，详见 C-422。 |
| 3 | PASS | `game.spec:291–331` 和 `readable-history:4–43` 在 1280×800、1100×800 检查菜单整框与每层裁切范围，若中心被挡、点击打不开、Esc 不关或焦点不归还即失败。 |
| 4 | PASS | `game.spec:199–289` 对发言引导同时查显示状态、计算样式和空输入框。`a11y:282–301` 阻止隐藏，`voice.spec:8–119,153–178` 检查等待期间、播放完及快进后的可操作状态。 |
| 5 | PASS | `ux-fixes:98–113` 的 4 号思考提示必须在 thinking 出现并于 done 消失。`reading-state:52–64` 与 `voice-resync:155–182` 查收起、重开及从 8 号思考到同步时的实际文字。 |
| 6 | PASS | `ux-fixes:117–189` 必须显示 18 秒且没有 10 秒、选中带全局选中类、狼聊输入有专属样式。刷新后剩 5 秒可准备及已可准备分支均断言。`wolf-chat:218–239` 查自定义余时，`tests/server/phase-timer.test.ts` 约束默认时长。 |
| 7 | PASS | `ux-fixes:192–227` 断言停止按钮可用且第二次点击仅调用一次 stop。`recording-layout` 查长预览、翻页、停止、草稿、失败与焦点。 |
| 8 | PASS | `ux-fixes:234–336` 与 `ux-fixes-home:162–202` 要求只关闭最上层。`playback-keys:95–152` 在台词与四个控制上按住、松开再按 Esc，受阻和迟到回调下均检查队列单步、菜单和零动作。 |
| 9 | PASS | `ux-fixes:346–397` 查关菜单并定位 5，`ux-fixes-home:25–48` 查提问人为 5 号且排除 1 号。`event-panel:348–398`、`record-jumps:174–303`、`reading-position:248–389` 及 `queued-reading:24–56` 要求同文、放弃遗言、跳转和交接后能读选中的记录，队首不重复、焦点与未读正确。 |
| 10 | PASS | `ux-fixes-home:52–114` 检查默认屠边、选择及禁用样式，`game.spec:178–196` 要求屠城建局传 slaughter-all 和 scripted。首页文案复用 TERMS。 |
| 11 | PASS | `a11y:33–52,282–314` 扫描无替代焦点、:has、夜间旧类、旧色、录音减弱动效、PhaseClock 和 VoiceStage 调试输出。 |
| 12 | PASS | `tests/security/no-hardcoded-terms.test.ts:34–76` 扫描角色和术语。`a11y:316–330` 对客户端和样式文件逐个检查 400 行上限。 |
| 13 | PASS | `tests/perf/first-paint.spec.ts:15–91` 扫入口和所有客户端产物。5 个新上下文下载量每次须超过 50,000 字节，开始前零接口和角色图请求，交互中位数不超过 2 秒。引擎对 main 无差异。 |
| 14 | PASS | 实跑表列出本版的完整测试、构建、静态、格式、性能与跨浏览器结果。 |


### 五维结论

| 维度 | 结论 | 证据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-2 的台词定位在连续按键后失效。保留原视口及长句对照，补充 C-422 的短句双向连续按键。 |
| 规则遵循 | FAIL | 必要台词被裁切违反 UI-7，按 F40、NFR-6、A11Y-1 保证键盘用户可读。引擎和接口未变，按 ARCH-1、11、§6 核对，未改变 RUL-14、15、17、20 至 23 的合法动作、推进和权限，无新增待裁决分支。 |
| 安全 | PASS | `App.tsx:87–94,147–160` 的投影和选举遮罩、`GameStageColumn.tsx:59–95` 的公开与狼队记录分流均保留。新逻辑仅检查本地布局，台词继续用 React 文本渲染，未见新增行动、身份、死因、私聊、语音和密钥暴露。保留 FR-9、SEC-1、5、8 和 AI-5 的投影、日志与复盘检查。 |
| 性能 | PASS | 首屏、产物与性能检查通过。连续变化时 `use-history-origin.ts:42–56` 合并到一次微任务复核，未增加网络调用或长时轮询。建议保持只校正仍在阅读的原话。 |
| 可维护性 | NEEDS WORK | compact-history 359 行、use-history-origin 93 行、queued-reading 56 行、reading-position 389 行、voice-resync 182 行。`voice-resync.ts:137–146` 只要轮询首次看到完整字即可通过。建议复用可见性检查覆盖翻页后紧接首尾键，增加滚动停止后的位置和主动离开对照。 |

**适用范围与缺口**。无上架认证、手柄、持续帧预算、账号、商城、联网多人、SEO 或存档迁移要求。032 没有独立的批量 selfplay 门禁，已运行 meta 自动对局。本轮必跑项均已执行。实测限 Windows 三引擎、模拟视口和触摸、受控事件与语音。未验证实体手机、独立 Edge 或 Safari、系统读屏、真人听感、实机麦克风、真实云端或付费模型。

### 还原与收尾

采用 SUBAGENT-REVIEW §3 双副本复跑规则。f 独立通过完整正式检查后未作探针，p 各变异前后命中相应断言并恢复待审字节，组前组后实跑相同用例通过。额外场景的失败单列 C-422。未用历史轮次替代本轮全量。核对原件、f、p 的 HEAD、索引、状态和 754 项文件摘要同起点。o 已恢复各自基线。核实端口均无监听，p 的 21 个临时文件与 o 的 1 个临时文件按字节摘要逐个收回。

逐项对照 `git status --porcelain --ignored --untracked-files=all -z`，f、p、o 清单分别为 `284392d0cb2e`、`856306f1a534`、`cc5f7bfdadc6`。均保留安装时的 51,584 项，98 个 dist 文件路径和字节摘要同为 `ed48434d5854`。各有对局日志 55、23、3 和测试结果 1、12、1，f 另有 Vite 缓存 19、Vitest 缓存 480、覆盖率 1。首次读取 f 因 Git 归属检查被拒，回到建副本的上下文核实，未修改全局设置。无未归类项。

核实绝对路径与登记后，从原件正常执行 `git worktree remove` 撤下三份工作树。解除登记后各剩 node_modules，不跟随链接核实各有 354 个真实目录、675 个指向本轮内部的联接、0 文件。复核原件和暂存区无改动，辅助目录 322 个目录、2,216 个文件、无链接，清单 `a936f6d8bfbf`。逐项比对清单后整目录移入系统回收站，四个条目的原始位置均一致，原路径均已消失。交接仅追加本报告并更新索引，未提交、推送、合并或删除任务分支。

## Round 16 -- 2026-12-23

**Reviewed · Low（本轮 032 范围）**。前一轮短句在翻页结束后移出舞台的路径已关闭，解码回退后多余的开启声音提示也已消失。十四项验收通过，交接版本仍须解决 [035 首审](REVIEW-RFC-035.md#round-1----2026-12-23) 的三项独立阻塞。

本轮为第十五轮 `1cb8cbdf` 后的窄复核。原状态 Implemented，§3 与 RFC 抬头直接前置 012、016、025、026 均 Reviewed。第十五轮只余 C-422 阻塞和 C-408 建议。核对全部差异，扩查同版 035 的队列、历史、身份、投票和计时。032 AC-6 指定倒计时数值、选中样式和准备门槛，按其原文验收。035 独立约束实际提交及超时行为。

### 取证版本与共用检查

独立上下文，未参与实现、未接收实现会话或预期结论。Windows，原件为 `C:/Users/10713/AppData/Local/Temp/howl-handoff-35-88c1`，分支 `codex/rfc-035-turn-handoff`，`git status --short --branch --untracked-files=all` 仅分支行。核对 `git merge-base --is-ancestor 1cb8cbdf HEAD` 退出 0。自 `1cb8cbdfd8bc002d1c6ebc40d9f9dd4d2858c1c6` 至 `1c4ec2fbe33ad7e026c27602df536f6c3af02304` 两个提交共 56 个文件。按各自 Implementation Notes 的清单复核 035 的 `14f99de` 及 032 的 `1c4ec2f`，包括共享的 App、播报组件、会话、投票和阅读。两份评审在同一输入上共用我本轮亲自执行的一次全量，不引用开发或早期轮次的通过数字。

用 `git worktree add --detach` 在同一临时根目录创建 `rv3532-d7af-full`（F，全量）和 `rv3532-d7af-probe`（P，定向与探针），核对 `git worktree list --porcelain`。起初原件 Git 归属检查和创建工作树登记受权限限制，采用单进程目录信任及本轮临时授权后成功，没有写全局配置。三处 Git 状态干净、HEAD 相同，无补丁、额外输入或复制的环境文件。766 个受控文件，`git ls-files -s -z` 的 SHA-256 均为 `6de6109538f09182ddf55602fb4e0185a0dc8a0258da4859086f49edd1d5a1fd`。按 `git ls-files -z` 顺序连接各路径 UTF-8 和该文件原始字节 SHA-256 的 32 字节，再取 SHA-256，均为 `bb043a01569b95469b3e9d6ef9a0e9cc6c27dc99c39202191d3e917a7839fa70`，含二进制文件、锁和构建测试配置。

Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1，HOWL_PYTHON 指向 CPython 3.12.16，PATH 增加 FFmpeg 目录。F 端口 49450、49451，P 49452、49453。两处独立安装，项目缓存、构建、对局输出分开，P 专用 TEMP/TMP 在其 node_modules/.cache/review-temp。浏览器按配置使用 HOWL_FAKE_AI=1。Node 报 UNDICI-EHPA、颜色变量提示。

| 命令 | 退出码与实际输出节选 |
|---|---|
| F、P 各 `pnpm install --frozen-lockfile`（P 另加 `--reporter=silent`） | 0，F `reused 281, downloaded 0, added 281, done` |
| F `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0，tsconfig.json、tsconfig.server.json、tsconfig.client.json 均无诊断，`eslint .` 无诊断，`All matched files use Prettier code style!` |
| F `pnpm test` | 0，`Test Files  174 passed (174)`、`Tests  1751 passed (1751)`，72.30s。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`，72.07s |
| F meta 覆盖率，读 `coverage/coverage-summary.json` | `lines {total:1165,covered:1129,skipped:0,pct:96.9}`，`branches {total:996,covered:890,skipped:0,pct:89.35}`，通过 TEST-2 |
| F `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0，`OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 16 warning(s)`，14 项跨 RFC、F45 延后及 035 待评审 |
| F `git diff --check 1cb8cbdf HEAD`、`git diff --exit-code main -- src/engine`、`git diff --exit-code 1cb8cbdf HEAD -- src/engine src/shared src/server pnpm-lock.yaml package.json` | 各 0，无输出 |
| F `pnpm build` | 0，`index-CfoCJ9bl.css 79.79 kB`、`App-B2q3Oat5.js 232.88 kB`、`dist/server/index.js 368.56 kB`，`built in 207ms`、`built in 79ms` |
| F `pnpm test:perf` | 0，`3 passed (3.7s)`，五次首屏测试合计 829ms，未输出冷启动中位数，已断言不超过 2s |
| F `pnpm test:e2e` | 0，`Running 194 tests using 1 worker`，`194 passed (8.3m)`，Chromium 88、Firefox 53、WebKit 53，无跳过 |

PRD Product Type 为 game + web app。按 FR-9、18、47、51、54，F30、40、66、69，D63–65 及 C-306、308、310、313 保留九席、开始前不取接口和角色图、听完放票及狼队独立时限。没有新增需要裁决的规格矛盾。平台上架、实时帧预算、手柄、存档迁移、账号、商城、联网多人和 SEO 不适用。032、035 均无单列 headless selfplay 验收，已跑含自动对局的 meta。Windows 三引擎、模拟视口和触摸，音频使用替身及受控 WAV。未测独立 Edge、Safari、实体手机、系统读屏和麦克风、真人听感、真实云端合成及付费模型。


### 对应测试计划与逐条验收

以下均由本轮全量实际执行。组件见 `tests/client`，浏览器路径见 `tests/e2e`。核对 §032 的基准表及第四至十三轮扩展。历史条数和耗时按表下说明仅为旧版样本。

| AC | 本轮判断 | 退化时会失败的检查 |
|---|---|---|
| 1 | 通过 | a11y:113–158、197–237 从实际 CSS 取双态六位色值、边框、三层底色、渐变及透明叠色，低于 4.5 或使用不合规选中搭配即失败。ux-fixes:81–95 查应用与根节点昼夜属性。 |
| 2 | 通过 | game.spec:198–288 走 360×720 同局发言、投票。readable-history:4–105 检查横向溢出、字形与祖先裁切交集、命中、滚到首尾。voice.spec:252–273 狼人和村民均查长句、展开与静音。identity-window、reading-position、queued-reading 检查开合、换人、真实滚轮、记录和焦点，voice-resync:89–182 约束短屏字形、四键可达及翻页后位置。 |
| 3 | 通过 | game.spec:290–330 在 1280×800、1100×800 测菜单入口完整矩形和中心点，实点、Escape 与回焦，祖先裁切亦会失败。 |
| 4 | 通过 | game.spec:198–288 要求发言提示真实显示，计算样式未隐藏，输入不代填。a11y:282–301 守隐藏规则，voice.spec 查待听状态、清空队列前后输入或选票。 |
| 5 | 通过 | ux-fixes:98–113 要求思考时显示 4 号，done 后消失。reading-state、voice-resync:185 起核对已折叠、思考至同步的可见文字。 |
| 6 | 通过（计时和样式） | ux-fixes:117–189 查 18 秒、排除 10 秒、选中类、狼聊样式和准备剩余 5 秒及已可准备两态。wolf-chat、server/phase-timer 核对自定义余时和默认配置。狼票跨轮状态和归零后写入按 035 AC-6 登记 C-424、425，本项验证倒计时显示、选中样式和准备门槛。 |
| 7 | 通过 | ux-fixes:192–227 断言录音中按钮可点，第二次点击只触发一次停止。recording-layout 对长预览、横竖屏切换、失败、草稿和焦点设断言。 |
| 8 | 通过 | ux-fixes:234–336、ux-fixes-home:162–202 检查结果、菜单同开及逐层 Escape。playback-keys 在台词及四键连按、松开、按下时核对只换一人、迟到回调不抢音频、菜单未开且无操作。 |
| 9 | 通过 | ux-fixes:346 起查关菜单和原话定位，ux-fixes-home:25–48 查提问名为 5 号并排除 1 号。event-panel、record-jumps、queued-reading 用同文、跳过遗言、换句查第 35 条内容、焦点、未读和序号。 |
| 10 | 通过 | ux-fixes-home:52–114 查默认屠边、屠城与禁用样式。game.spec:177–195 核对创建请求确含 slaughter-all 及 scripted。 |
| 11 | 通过 | a11y:33–52、282–314 扫无替代焦点、:has()、night__stage、旧硬编码色、PhaseClock 与调试输出，另查录音减弱动态效果。 |
| 12 | 通过 | tests/security/no-hardcoded-terms.test.ts 约束术语，a11y:316–330 扫客户端和样式文件 400 行上限。 |
| 13 | 通过 | tests/perf/first-paint.spec.ts:15–91 查分包和客户端产物，五次独立冷启动、开始前零接口及角色图请求，中位数上限 2s。引擎与 main 无差异。 |
| 14 | 通过 | 见共用检查表，含类型、静态、格式、完整测试、构建、性能、三引擎及追踪。 |

### 双副本定向复跑

F 正式全量通过后只在 P 注入变异。P 基线与还原后均跑以下两组。逐条以当前文件原始字节备份，比对 HEAD 后单处变异。用 `git diff --name-only` 核对仅目标文件不同。每次从备份恢复并重新比对字节、SHA-256、Git 状态。表中摘要均为 SHA-256 前 12 位，箭头左边同时是恢复后的实测值。变异命令退出 1 为预期断言失败。补充场景只临时添加独占文件，核实字节后逐个撤下。

- `pnpm exec vitest run --project client tests/client/ballot-session.test.tsx tests/client/ballot-refresh.test.tsx tests/client/ballot-release.test.tsx tests/client/voice-handoff.test.tsx tests/client/api.test.ts tests/client/shoot.test.tsx tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/wolf-vote.test.tsx tests/client/voice-stage.test.tsx tests/client/turn-status.test.tsx --maxWorkers=2`，前后退出 0，`Test Files  11 passed (11)`、`Tests  175 passed (175)`，12.15s / 11.06s。
- `node scripts/test-e2e.mjs --grep '狼聊同步时收起记录|重开声音和轮到本人|只听不点，狼队讨论|浏览器拦截后音频解码|收起记录查看身份时出现'`，前后退出 0，`13 passed`，46.8s / 44.8s。


### C-422 双向核实与 C-408

- **正向**。在 P 扩展 `tests/e2e/voice-resync.ts:89–182` 的操作。种子 13，第二夜 7 号发十字台词，开启可控语音，1 号打开身份并收起记录，SSE 释放后等自动同步提示。Shift+Tab 逐一确认四个控制可达，再停在台词。End 稳定 480ms 后 PageUp，隔 60、80、100、40ms 各按 Home。立即和 1200ms 后查首字。反向 Home、ArrowDown、PageDown 后 60ms 按 End，或 Home、PageDown 后立即 End，立即和 550、580ms 后查末字。查 Range 上下缘中点十字命中、主区滚动位置不变、台词焦点及零动作。三引擎 × 360×467、360×480、500×320、375×390、540×320、568×320、499×320、500×321。临时文件摘要 `244f14bd673e`，`node scripts/test-e2e.mjs rv3532-c422.browsers.spec.ts --workers=3 --fully-parallel` 退出 0，`24 passed (1.5m)`，正向 96 组、反向 48 组。
- **反向**。仅令 `src/client/components/GalgameStage.tsx:53–86` 所在文件退回 1cb8cbdf 的字节，SHA-256 前缀 `8d8403b5d4ec → f98feb232b1a → 8d8403b5d4ec`。运行 `node scripts/test-e2e.mjs --grep '狼聊同步时收起记录'` 退出 1，`2 failed`、`1 passed (12.6s)`。Firefox 的 voice-resync:167 翻页预期 38.400001525878906，实际 47.86666488647461，WebKit 第 168 行预期截获翻页而 defaultPrevented 为 false。Chromium 即时检查仍绿，故单独检查延时后的真实可读性。
- **反向直接复现与恢复**。另取 360×480、500×320、499×320 三视口重复上述延时读字，`node scripts/test-e2e.mjs rv3532-mini.browsers.spec.ts --fully-parallel --workers=3`（文件 `e36d615584be`）。待审版 0，`9 passed (38.8s)`。按同一路径再撤上述单文件，退出 1，三个尺寸均有 `MISSED`，首尾读字分别出现 `false 0`、`true 0`，实际命中从十字变为零。部分引擎未重现，截取输出未保留完整失败总数。按字节还原后 0，`9 passed (38.4s)`。正式 13 项前后通过，覆盖长句首尾与思考、同步切换。短句在可滚舞台处理翻页，长句保留正文内部滚动。C-422 关闭，上一轮已关闭的 C-420、421 相邻动作本轮也通过。
- **C-408 关闭**。正式 `tests/e2e/playback-keys.ts` 三引擎经真实无效音频解码回退受控朗读，2 号时开启提示消失、累计一次，推进到 3 号余四条、累计两次，零决定。在 P 对 `VoiceStage.tsx` 单独保留提示或撤同句去重，SHA-256 分别为 `450b4e87189c → 4fb2fc1a2456 → 450b4e87189c`、`450b4e87189c → 8451cbfed703 → 450b4e87189c`。各次执行 `node node_modules/vitest/vitest.mjs run --project client tests/client/voice-handoff.test.tsx` 均退出 1，分别 2/15、3/15 失败，提示仍在或 5 号念两次。前后 175 项均含该文件。

### 五维结论与后续

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | PASS | GalgameStage:53–86 和 voice-resync:89–182 满足 AC-2。保留纵横边界和长短句的两种按键路径。 |
| 规则遵循 | PASS | UI-7、A11Y 与 FR-18、51 均由读字和键盘可达性验证。GalgameStage:53–66 避开组合键与输入法。无需调整时限、ARCH-11 分支或引擎。 |
| 安全 | PASS | GalgameStage:53–86 只移动已显示节点，未扩展投影、日志、外放或请求权限。同版 voice-handoff:143–195、342–392 限制私聊和查验，保留这些负例。 |
| 性能 | PASS | 键盘处理局部读取几何，无额外轮询或新资源依赖。first-paint.spec:15–91 及构建通过。继续按开始前请求与冷启动中位数验收。 |
| 可维护性 | PASS | 短句和长句共用一个按键入口。voice-resync:167–168 可抓默认滚动，延迟后字形命中对单引擎偶现更有价值。 |

**阻塞项**　032 无。033 的舞台、035 的交接与记录共用该入口，本轮未改接口。036 仍有 035 前置未通过，不能据本轮结论放行。

**非阻塞建议**　将至少一个 360×480 连续翻页后等待滚动稳定的读字断言保留在长期浏览器用例。覆盖变更后的几何结果，兼顾不触发默认滚动和文字可读。

### 还原和收尾

采用 [SUBAGENT-REVIEW §3](../docs/process/SUBAGENT-REVIEW.md#何时可以省去恢复后的第二次全量) 的双副本规则。F 先完成全量且未改动，P 前后定向检查均通过，额外发现的行为问题由未变异版本复现。恢复后原件、F、P 均为同一 HEAD，索引、766 个受控文件及字节汇总与起初逐项一致，三处状态为空。无补丁需要撤下。只省去恢复后的第二次全量。

核对端口无监听及两处 detached 登记。按 `git status --porcelain --untracked-files=all --ignored` 清点 F 52,252、P 52,355 项，只有本轮依赖、Vitest/Vite 缓存、P 专属临时项、构建产物、测试对局日志、覆盖率和运行结果。清单 SHA-256 前缀分别为 `6139fbfe4519ac5a`、`23ef195c59f73f71`，两处 dist 均为 98 项且摘要一致。初次路径过滤对带空格的 Git 引号停下，确认均为包内测试资源后重新核对。两次普通 `git worktree remove` 均退出 0，无残余登记。分别核对根目录只余真实 node_modules，不跟随链接清点，各 354 个实目录、675 个仅指向内部依赖树的目录联接、零文件。整体移入回收站并核实两条原位置均在 `C:/Users/10713/AppData/Local/Temp`，原路径和登记已消失。落笔前复核原件 HEAD 与状态、暂存区无变化。
