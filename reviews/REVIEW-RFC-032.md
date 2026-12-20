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
