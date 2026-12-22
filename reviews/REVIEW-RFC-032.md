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
