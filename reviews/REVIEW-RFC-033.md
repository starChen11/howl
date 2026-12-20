# RFC-033 评审报告

> 目标 RFC：[`RFCs/RFC-033-anime-characters-seat-stage-and-galgame-ui.md`](../RFCs/RFC-033-anime-characters-seat-stage-and-galgame-ui.md)
> 关联特性：`F67`（演进 `RFC-012` AC-9 / `RFC-013` / `RFC-025`） · 依据 `PRD.md` v0.18 / `FEATURES.md` v1.12 / `RULES.md` v1.19 / `TEST-STRATEGY.md` v1.56

---

## Round 1 -- 2026-12-21

**评审模式**：全新上下文独立评审（未参与 RFC-033 实现，仅依据仓库文件与实跑输出）
**评审分支 / 提交**：`rfc/033-anime-characters-seat-stage-and-galgame-ui` @ `d969f80`
**Product Type**（依据 `PRD.md`）：`game`（主）+ `web app`（交付形态）。适用检查：核心循环/状态机隔离、响应式布局、无障碍（WCAG AA / 键盘 / 语义标签）、浏览器支持、首屏加载预算、安全（严格视野 / 声线包隔离）。**显式跳过项**：平台商店认证、帧预算、手柄输入、存档版本化、账号登录、按资源授权、SEO、离线可用（理由同 `PRD.md` Product Type 表）。
**总体风险等级**：**High**
**评审结论**：**Changes requested**（4 项阻塞：B1–B4；另有非阻塞 N1–N8）

---

### 1. STEP 0 · 实跑输出

使用项目匹配环境（`C:\Users\10713\AppData\Local\Programs\nodejs`，Node `v22.24.0` / pnpm `10.33.0`）。

```text
$ pnpm typecheck → TYPECHECK_EXIT=0
$ pnpm lint → LINT_EXIT=0
$ pnpm format:check → All matched files use Prettier code style! / FORMAT_EXIT=0
$ pnpm build
  dist/client/index.html                       0.49 kB │ gzip:  0.35 kB
  dist/client/assets/index-DqcXKKFe.css       44.15 kB │ gzip:  8.55 kB
  dist/client/assets/ReplayPage-CQ-UUfGM.js   20.95 kB │ gzip:  6.87 kB
  dist/client/assets/App-DGky2oCN.js         194.10 kB │ gzip: 56.36 kB
  dist/client/assets/index-Bkf_Vf_S.js       231.97 kB │ gzip: 73.33 kB
  dist/server/index.js                       358.15 kB │ gzip: 102.71 kB
  BUILD_EXIT=0

$ pnpm exec vitest run --project client
  Test Files  31 passed (31) · Tests  281 passed (281) · Duration 7.45s · CLIENT_EXIT=0

$ pnpm exec vitest run --project unit --maxWorkers=2
  Test Files  1 failed | 112 passed (113) · Tests  1 failed | 1130 passed (1131) · Duration 25.94s · UNIT_EXIT=1
  唯一失败：tests/helpers/source-scan.test.ts:60（NTFS 遍历顺序 ["a.ts","B.tsx"] vs ["B.tsx","a.ts"]，既有 Windows 基线）

$ pnpm exec vitest run --project meta
  Test Files  3 failed | 5 passed (8) · Tests  10 failed | 33 passed (43) · Duration 63.23s · META_EXIT=1
  通过：tests/meta/build.test.ts (6/6), lint.test.ts (5/5), tsconfig.test.ts (15/15) 等
  失败：commands.test.ts (1 failed，级联 source-scan.test.ts)、coverage.test.ts (2 failed，级联 source-scan.test.ts)、voice-pack-import.test.ts (7 failed，spawnSync py ENOENT / ffmpeg failed)

$ pnpm test:perf
  3 passed (4.3s; AC-5 首屏冷启动 5 次中位数 1.1s ≤ 2000ms，0 /characters/ & 0 /api/) · PERF_EXIT=0

$ E2E_PORT=4266 pnpm exec playwright test tests/e2e/{game,browsers,voice,voice-tts,postmortem}.spec.ts --project=chromium
  23 passed, 2 failed (6.3m) · E2E_CHROMIUM_EXIT=1
  失败 1：tests/e2e/game.spec.ts:772（猎人出局）60s 超时 —— 单独复跑（E2E_PORT=4267）通过：1 passed (31.5s, HUNTER_EXIT=0)
  失败 2：tests/e2e/voice-tts.spec.ts:33（waitForTimeout(1000) 后 audio.ended 未推进，同 Windows 基线）

$ E2E_PORT=4266 pnpm exec playwright test tests/e2e/browsers.spec.ts --project=firefox
  2 passed (45.7s) · E2E_FIREFOX_EXIT=0

$ node scripts/verify-skills.mjs → OK：21 个固化技能与 lock 一致，Antigravity 桥接配置完整 (exit 0)
$ node scripts/trace-check.mjs . → 71 requirements, 68 features, 90 rules, 34 RFCs · 0 failure(s), 16 warning(s) (新增 RFC-033 implemented-not-reviewed 提醒)
$ git diff main --name-only -- src/engine → (empty)
```

**探针后干净工作树复跑（`git status --porcelain` 为空后执行）**：
- `client`：`31 passed (31)` · `281 passed (281)`（`CLIENT_EXIT=0`）
- `unit`（过滤目录 `tests/server tests/shared tests/engine tests/security`）：`110 passed (110)` · `1109 passed (1109)`（`UNIT_FILTERED_EXIT=0`）
- `meta/build.test.ts`：`1 passed (1)` · `6 passed (6)`（`BUILD_META_EXIT=0`）

**`unverified` 项**：
- WebKit（`browsers.spec.ts --project=webkit`）：本机未安装 WebKit 浏览器；
- `pnpm exec vitest run --project unit --coverage` 阈值门禁（`tests/meta/coverage.test.ts`）：因既有 `source-scan.test.ts:60` 在 Windows NTFS 失败而退出非 0（本 RFC `src/engine/` 零改动）；
- `tests/meta/voice-pack-import.test.ts`：本机未安装 `py` / `ffmpeg`。
- `selfplay`：纯 UI/视觉 RFC 且 `src/engine/` 零改动，不适用（N/A）。

**独立 Chromium DOM / 样式实测探测**（`HOWL_FAKE_AI=1`，`/?seed=13`，首夜全员存活）：
```text
DESKTOP_1280: overflowX=0, theme=night, statusRect.h=60.8, rosterRect.h=114.6,
  aliveCardSample(seat 1..9 全部): nickDeco="line-through", nickColor="rgb(200, 190, 224)",
  stageRect.h=150.2, stage.role="region", surfaceRole=null, statusHasMenuBtn=false
MOBILE_360: overflowX=0, theme=night, statusRect.h=139.97, rosterRect.h=56 (maxH=72px),
  aliveCardSample(seat 1..9 全部): nickDeco="line-through", nickColor="rgb(200, 190, 224)",
  menuBtnRect.top=217.97 (h=40.8), stageRect.h=108.2, surfaceRole=null, statusHasMenuBtn=false
```

**美术资源魔数与体积核查**（`public/characters/*.webp`）：
- 9 张 `avatar-01..09.webp`：4,908–7,614 B（全部 ≤ 15,360 B），头字节全部为 `RIFF/WEBP`；
- 9 张 `portrait-01..09.webp`：19,380–33,830 B（全部 ≤ 71,680 B），头字节全部为 `RIFF/WEBP`。

---

### 2. 逐条验收标准核查（「哪个测试会红」）

| AC | 要求 | 会红的测试 / 证据 | 结论 |
|---|---|---|---|
| 1 | 9 角色确定性洗牌与零泄密；刷新一致（`seed`） | `tests/client/characters.test.tsx`（P1 **RED**）+ `tests/server/session.test.ts`（P2 **RED**） | PASS |
| 2 | 严守 `voice-pack/` 隔离（`RUL-24`） | `tests/security/voice-pack-isolation.test.ts`（8/8，P3 **RED**）+ `tests/meta/build.test.ts`（6/6） | PASS |
| 3 | WebP 体积预算 + 首页零 `/characters/` / `/api/` + 冷启动 ≤ 2s | `tests/client/characters.test.tsx`（体积检查）+ `tests/perf/first-paint.spec.ts`（3/3，中位数 1.1s）。**注意**：P15 证实测试标题声称校验 RIFF/WEBP 头但代码未校验（N2） | PASS（附 N2） |
| 4 | 主屏常驻 9 席位阵（1280×800 / 360×720），存活/出局、警长等清晰区分，360px 零横滚 | `tests/e2e/game.spec.ts`（1100×800 与 AC-4 均通过）；**但实测存在 CSS 阻塞 Bug `B1`**：`roster.css:131-134` 漏写 `.seat-card--dead`，致全部 9 名存活角色昵称被划删除线并置灰，且 `game.spec.ts` 未断言存活昵称 `textDecorationLine` | **FAIL（B1）** |
| 5 | 称呼边界（`N号 · 昵称`，提交与事件流仍传座位号） | `characters.test.tsx` / `galgame-stage.test.tsx` / `target-picker.test.tsx`；小差异见 N7（`SeatRoster` 无字面 `·`、狼聊行无昵称） | PASS（附 N7） |
| 6 | 魔导风 5 身份 `IdCard`（SVG 徽章、药水瓶/星象笔记、移动端顶栏展开） | `tests/client/components.test.tsx`（P5 **RED**、P6 **RED**） | PASS |
| 7 | 真 Galgame 立绘舞台（立绘、名牌、**流式正文**、声浪、4 控件、去重、快进发 `played`） | 去重（P7 **RED**）与快进（P8 **RED**）成立；**但 `GalgameStage.tsx:137` 只显示 `announcementsFrom` 的已提交整段文本，未接 `stream`，且 `RFC-033 §6.1` 未记录该偏离（`PRD`/`FEATURES`/`CR-029`/`RFC-033` 均写「逐字流式字幕 / 流式正文」）** | **FAIL（B2）** |
| 8 | `VoiceGate` / `TurnGate` 零退化；无 `role="dialog"` 误标与交互控件嵌套 | P9a-fixed（`role="dialog"` → **RED** 3/5）、P9b（`turnStatus` → **RED** 3/3）均红；`P16` 证实 `voice-stage.test.tsx` 未锁 5s 心跳间隔（N3）；**`.galgame-stage__surface` 为可点击/可聚焦裸 `<div>` 无 `role`，违反 `A11Y-4`（B3）** | **FAIL（B3，附 N3）** |
| 9 | 统一带头像两步防误触面板 | `target-picker.test.tsx` + `sheriff.test.tsx` + `e2e/game.spec.ts`；P10（投票直交 → **RED**）、P11（撕徽直交 → **RED**）均红 | PASS |
| 10 | 警长定序前 3 位预览与紧凑自曝胶囊 | `target-picker.test.tsx`；P12（`.slice(0,2)` → **RED**） | PASS |
| 11 | 观战真相浮层抽屉（`aria-modal`、Tab 焦点陷阱、`Escape` 关闭还焦点、`.app__footer` 无 `.truth`） | `truth-modal.test.tsx`；P13（禁 `Escape` → **RED**），**但 P17（禁 Tab 陷阱）仍 GREEN（1/1）**：仅按 1 次 Tab 且只有 1 个按钮，焦点只是从对话框容器自然落入唯一按钮，从未验证第二次 Tab / Shift+Tab 陷阱 | **FAIL（B4）** |
| 12 | 图片容错与术语合规、双态对比度 | `characters.test.tsx`（P4 **RED**）+ `no-hardcoded-terms.test.ts`（3/3）+ `a11y.test.tsx`（14/14）；**但 P14 证实 `a11y.test.tsx` 只校验 `roster.ts`，不校验 `characters.css`（N1）** | PASS（附 N1） |
| 13 | 同步更新 `RFC-012` 文档与 e2e | `RFC-012` §2.1/§2.4/AC-9/§8.25 与 `game.spec.ts` 已更新；残留小漂移见 N6（`RFC-012:27,29`） | PASS（附 N6） |
| 14 | 全量门禁 | `typecheck`/`lint`/`format:check`/`build`/`client`/`test:perf`/`firefox` 绿；`unit` 112/113（既有 NTFS `source-scan`）、`meta` 5/8（级联 + 缺 `py`/`ffmpeg`）；Chromium 首次 23/25（`猎人出局` 单跑 31.5s 通过、`voice-tts` 既有 Windows 基线）；WebKit 与 `coverage` 为 `unverified` | NEEDS WORK（见 §1 / N8） |

---

### 3. 变异探针清单（`REVIEW-PROMPT.md` §5）

所有探针均先校验目标文本精确匹配并写入成功，完成后按原始字节还原并校验 SHA-256 一致；结束后 `git status --porcelain` 为空。

| ID | 文件与变异 | 定向测试 | 结果 | 判读 |
|---|---|---|---|---|
| P1 | `roster.ts`：`mulberry32(normalized)` → `mulberry32(0)` | `characters.test.tsx` | **RED** (1/7 fail) | AC-1 洗牌确定性锁有效 |
| P2 | `routes/games.ts`：删除 `seed: record.seed,` | `session.test.ts` | **RED** (1/10 fail) | AC-1 服务端 `seed` 契约锁有效 |
| P3 | `roster.ts`：注释注入 `vpack-01` | `voice-pack-isolation.test.ts` | **RED** (1/8 fail) | AC-2 声线隔离锁有效 |
| P4 | `CharacterAvatar.tsx`：`onError={() => setFailed(true)}` → `() => undefined` | `characters.test.tsx` | **RED** (1/7 fail) | AC-12 破图降级锁有效 |
| P5 | `RoleArtSvg.tsx`：`witch` 复用 `seer` SVG | `components.test.tsx` | **RED** (1/19 fail) | AC-6 五身份互异徽章锁有效 |
| P6 | `StatusBar.tsx`：`aria-expanded={false}` | `components.test.tsx` | **RED** (1/19 fail) | AC-6 移动端展开态锁有效 |
| P7 | `GameStageColumn.tsx`：移除 `lines.filter((l) => l.id < voiceCurrent.seq)` | `galgame-stage.test.tsx` | **RED** (1/2 fail) | AC-7 去重锁有效 |
| P8 | `VoiceStage.tsx`：`skipRound` 删除 `setQueue([])` | `galgame-stage.test.tsx` | **RED** (1/2 fail) | AC-7 快进清空队列锁有效 |
| P9a | `GalgameStage.tsx`：首次命中第 8 行注释 `role="region"` | `galgame-stage` + `turn-status` | GREEN (无效注入，已重做) | 注释行误命中 |
| P9a-fixed | `GalgameStage.tsx:85`：JSX `role="region"` → `role="dialog"` | `galgame-stage` + `turn-status` | **RED** (3/5 fail) | AC-8 非模态语义锁有效 |
| P9b | `App.tsx:128`：`status = 'ready'` | `turn-status.test.tsx` | **RED** (3/3 fail) | AC-8 `TurnGate` 接线锁有效 |
| P10 | `VoteInput.tsx`：`onSelect` 同时触发 `submit(seat)` | `target-picker.test.tsx` | **RED** (2/8 fail) | AC-9 防误触两步确认锁有效 |
| P11 | `SheriffPanel.tsx`：`撕掉警徽` 直接 `onTransfer('tear')` | `target-picker` + `sheriff` | **RED** (2/31 fail) | AC-9 撕徽两步确认锁有效 |
| P12 | `SheriffPanel.tsx`：`previewOrderSeats` `.slice(0, 3)` → `.slice(0, 2)` | `target-picker.test.tsx` | **RED** (1/8 fail) | AC-10 前 3 位预览锁有效 |
| P13 | `TruthModal.tsx`：`event.key === 'Escape'` → `false` | `truth-modal.test.tsx` | **RED** (1/1 fail) | AC-11 Escape 关闭锁有效 |
| P14 | `characters.css`：`char-01` 白天应援色改 `#ffffff` | `a11y.test.tsx` | **GREEN** (14/14 pass) | **测试盲区 (N1)**：未校验 CSS 文件与 `roster.ts` 一致 |
| P15 | `avatar-01.webp`：覆写前 12 字节为 `XXXX...YYYY`（保持 >500B） | `characters.test.tsx` | **GREEN** (7/7 pass) | **测试盲区 (N2)**：未校验 `RIFF/WEBP` 魔数头 |
| P16 | `VoiceStage.tsx`：心跳间隔 `5_000` → `50_000` | `voice-stage.test.tsx` | **GREEN** (13/13 pass) | **测试盲区 (N3)**：未直接锁 `playing` 5s 心跳 |
| P17 | `TruthModal.tsx:50`：`if (event.key !== 'Tab') return;` → `if (true) return;` | `truth-modal.test.tsx` | **GREEN** (1/1 pass) | **阻塞 (B4)**：Tab 焦点陷阱未真实测试 |

---

### 4. 五维度评审

#### 1. RFC ADHERENCE
- **Verdict**: **FAIL**
- **Findings**:
  - **B1** (`src/client/styles/roster.css:127-134`)：漏写 `.seat-card--dead ` 前缀与复合选择器空格错误，导致开局全员存活时 9 名角色昵称均被划删除线并置灰，直接破坏 AC-4 的存活/出局视觉表达。
  - **B2** (`src/client/components/GalgameStage.tsx:137`、`src/client/voice.ts:13-37`、`RFC-033` §2.4/AC-7/§6.1)：`PRD`（FR-52 / D63）、`FEATURES`（F67 AC-4）、`CR-029` 与 `RFC-033` 均声称 `GalgameStage` 呈现「逐字流式字幕 / 流式正文」，实际仅渲染已提交事件的整段文本，且 `§6.1` 未登记偏离（违反 `DOC-1` 与硬规则 #7）。
  - **N4** (`src/client/components/StatusBar.tsx`、`src/client/styles/layout.css:67,74`)：`RFC-033 §2.2` 要求移动端顶栏「精简为紧凑单行（阶段/天数/倒计时/身份卡按钮/菜单按钮）」，实际菜单按钮仍留在 `.app__side`（`statusHasMenuBtn: false`），`layout.css` 残留死样式 `.status__menu-btn`，且 `360×720` 下 `StatusBar` 实测折行高 **140.0px**（叠加席位条 56px 与菜单键 40.8px，顶部占去约 259px）。
  - **N5** (`tests/e2e/game.spec.ts:129`)：AC-4 与 `TEST-STRATEGY.md:947` 写 `≤ 72px`（CSS `max-height: 72px`，实测 56px），但 e2e 断言放宽为 `<= 76`。
  - **N6** (`RFCs/RFC-012-game-ui-onboarding-and-responsive.md:27,29`、`TEST-STRATEGY.md:957`、`RFC-033 §6.4`)：`RFC-012:29` 仍写 `VoiceStage` 在 `底部 app__footer`；`RFC-012:27` 写移动端顶栏含菜单入口；`TEST-STRATEGY.md:957` 写 `vitest --project unit（110/110，1109/1109）` 未注明实际排除了 `tests/helpers`（完整 `unit` 为 113 文件 / 1131 用例）。
  - **N7** (`src/client/components/SeatRoster.tsx:105`、`src/client/components/SpeechFeed.tsx:171`)：`SeatRoster` 用间距而非字面 `·` 拼接 `N号` 与昵称；`SpeechFeed` 狼聊行仅显示 `N 号：` 未带装饰昵称。
- **Suggestions**: 修复 `roster.css` 选择器；按 B2 方案 A/B 同步产物或补流式呈现并登记 `RFCS.md` 冲突；精简移动端 `StatusBar` 或在 `§6.1` 记录偏离并清理 `.status__menu-btn`；收紧 `rosterHeight <= 72` 并同步上述文档措辞。

#### 2. RULES COMPLIANCE
- **Verdict**: **FAIL**
- **Findings**:
  - **B3** (`src/client/components/GalgameStage.tsx:89-114`)：`.galgame-stage__surface` 为带 `tabIndex={0}`、`aria-label`、`onClick`、`onKeyDown` 的裸 `<div>`（Chromium 实测 `surfaceRole: null`），违反 **`A11Y-4`**（「可点击用 `button` 而非绑事件的 `div`」）。
  - **B1** (`src/client/styles/roster.css:131-134`)：存活/出局语义被错误删除线污染，削弱 **`A11Y-3`**。
  - **B2** (`RFC-033 §6.1`)：未记录规格偏离，违反 **`DOC-1`**。
  - **B4** (`tests/client/truth-modal.test.tsx:101-102`)：AC-11 焦点陷阱无有效断言，违反 **`TEST-1`**。
  - 正面核查：`ARCH-1`（`src/engine/` 零改动）、`UI-2`（`no-hardcoded-terms` 3/3）、`STYLE-6`（所有新增与拆分文件均 ≤ 393 行；`game-state.ts` 664 行与 `routes/games.ts` 640 行为既有各改 1 行）、`DOC-2`（零新增依赖）、`global.css` 保留 `prefers-reduced-motion` 全局降效、`characters.css` 与 `roster.ts` 18 组颜色值人工比对 100% 一致。
- **Suggestions**: 将 `.galgame-stage__surface` 改为语义 `<button type="button">`（内部使用 `<span>` 等 phrasing 元素）或移除该 `div` 的 `tabIndex`/`aria-label` 仅由「下一条」按钮承担键盘推进。

#### 3. SECURITY
- **Verdict**: **PASS**
- **Findings**: 未发现安全缺陷。`assignCharacters(seed)` 形参数量为 1、只用 `mulberry32(seed)`，不接触身份/真人席位/私有事件（`SEC-5`/`AI-8`）；`GET /api/games/:id` 新增的 `seed: record.seed` 与 `POST /api/games` 及 `GET /api/games/:id/replay` 已有契约一致且已在 `§6.1 D-2` 经用户批准；`voice-pack-isolation.test.ts`（8/8）与 `build.test.ts`（6/6）全绿，客户端与构建产物零 `voice-pack`/`vpack-`/`audio/`/转写引用（`RUL-24`）；`TruthModal` 受 `deciding` 与 `shouldHideDeaths` 双重守卫（`SEC-6`）。
- **Suggestions**: 无。

#### 4. PERFORMANCE
- **Verdict**: **PASS**
- **Findings**: 9 张头像 4.9–7.6 KB、9 张立绘 19.4–33.8 KB（均远低于 15KB / 70KB 上限）；`CharacterAvatar` 带 `loading="lazy"`；`pnpm test:perf` 3/3 通过，首页入口 chunk 不含 `/characters/`、5 次冷启动零 `/characters/` 与 `/api/` 请求且中位数 **1.1s ≤ 2.0s**（`NFR-8`/`OPS-4`）。
- **Suggestions**: 无（可留意 `stage.css` 中 `howl-wave` 与 `howl-halo` 无限动画均受 `prefers-reduced-motion` 覆盖）。

#### 5. MAINTAINABILITY
- **Verdict**: **NEEDS WORK**
- **Findings**:
  - 模块拆分清晰（`GameStageColumn`、`ReplayShell`、`TargetPicker`、`TruthModal`、`RoleArtSvg`、`roster.ts` 与 5 份 CSS 模块），`App.tsx` 控制在 393 行。
  - **测试盲区**：N1（`a11y.test.tsx:189` 不校验 `characters.css`）、N2（`characters.test.tsx:72` 标题称验 RIFF/WEBP 头但未读字节）、N3（`voice-stage.test.tsx` 未锁 5s `playing` 心跳）、B4（`truth-modal.test.tsx` 未真正测 Tab 陷阱）。
  - **死样式与小瑕疵**：`layout.css:67,74` 死选择器 `.status__menu-btn`；`idcard.css:94` 负外边距 `margin-left: -18px` 抵消 `padding-left`；`stage.css:26` 在非点击留白处设 `cursor: pointer`。
  - **N8**：`tests/e2e/game.spec.ts:772`（猎人出局）在 25 项串行回归中偶发触达 60s 超时（单跑 31.5s 通过），`tests/e2e/voice-tts.spec.ts:33` 维持既有 Windows 基线失败。
- **Suggestions**: 补齐 P14–P17 对应测试断言；清理 `.status__menu-btn`；给 `猎人出局` 用例留出更宽裕超时或排查慢速步骤。

---

### 5. Blocking Issues（必须修复后复核）

1. **B1 (`src/client/styles/roster.css:127-134`)**：修复缺失的 `.seat-card--dead ` 前缀与 `.seat-card--dead.seat-card--speaking` 复合选择器空格，并在 `tests/e2e/game.spec.ts` AC-4 断言存活席位 `.seat-card__nick` 的 `textDecorationLine === 'none'`。
2. **B2 (`RFC-033` §2.4 / AC-7 / §6.1 & `PRD` FR-52 / `FEATURES` F67 AC-4)**：已登记 `RFCS.md` 冲突 **C-300**。`GalgameStage` 实际只展示已提交整段台词而非逐字流式正文，且未在 `§6.1` 记录偏离。按权威顺序 `PRD > FEATURES > RULES > RFC`，须经用户/lead 裁决：①（推荐，与 `RFC-025` 一致）修订 `PRD`/`FEATURES`/`RFC-033` 明确舞台播已提交台词、实时流式（`UI-3`）继续由 `SpeechFeed` 承担；或 ② 在 `GalgameStage` 实现逐字流式/打字机并补单测。
3. **B3 (`src/client/components/GalgameStage.tsx:89-114`)**：`.galgame-stage__surface` 为可点击、可聚焦但无 `role` 的裸 `<div>`（`A11Y-4` 违规，Chromium 实测 `surfaceRole: null`）。改为语义 `<button type="button">`（推荐）或去掉通用容器上的 `tabIndex`/`aria-label`，仅由工具栏按钮承担键盘推进。
4. **B4 (`tests/client/truth-modal.test.tsx:101-102`)**：补真实 Tab / Shift+Tab 回绕测试（至少按两次 Tab 并验证 Shift+Tab，或注入多可聚焦控件），确保关闭 `TruthModal.tsx:50` 的 Tab 陷阱时测试必红（当前 P17 仍 1/1 绿）。

---

### 6. Improvement Suggestions（非阻塞）

- **N1**：`tests/client/a11y.test.tsx:189` 增加对 `src/client/styles/characters.css` 的直接解析与 `CHARACTER_ROSTER` 颜色一致性锁（消除 P14 盲区）。
- **N2**：`tests/client/characters.test.tsx:72` 补充读取前 12 字节校验 `RIFF` + `WEBP`（消除 P15 盲区）。
- **N3**：`tests/client/voice-stage.test.tsx` 补充假时钟断言 `playing` 每 5s 重报一次心跳（消除 P16 盲区）。
- **N4**：移动端 `StatusBar`（360×720 实测高 140px）与 `.status__menu-btn` 死样式清理，对齐 `RFC-033 §2.2` 或在 `§6.1` 记录偏离。
- **N5**：`tests/e2e/game.spec.ts:129` `rosterHeight` 阈值与 AC-4 / CSS `max-height: 72px` 对齐（`<= 72`）。
- **N6**：同步 `RFC-012:27,29`、`TEST-STRATEGY.md:957`（注明 `110/110` 为过滤掉 `tests/helpers` 后的目录运行结果）。
- **N7**：统一 `SeatRoster`（`N号` + 间距）与 `SpeechFeed` 狼聊行的昵称展示细节。
- **N8**：观察 `tests/e2e/game.spec.ts:772`（猎人出局）在全量串行下的 60s 耗时波动；`idcard.css:94` 负边距与 `stage.css:26` 留白指针可顺手整理。
- **后续提醒**：`RFC-033 §6.1 D-1` 提及原稿留在会话 scratch 供 `RFC-034` 制作差分，实现 `RFC-034` 前确认资源归档位置。

---

### 7. Summary

RFC-033 完整落地了 9 位原创萌系角色 WebP 资源（全部合法 `RIFF/WEBP` 且远低于体积预算）、确定性零泄密洗牌、服务端 `seed` 元数据、主屏常驻 9 席位阵、魔导风 5 身份 `IdCard`、两步防误触 `TargetPicker`、警长定序预览、紧凑自曝胶囊、`TruthModal` 分阵营抽屉与声线包严格隔离，首页冷启动中位数 1.1s 表现优异且 `src/engine/` 零改动。但独立实测与变异探针检出 4 项阻塞：存活席位昵称被 `roster.css` 漏写选择器错误划删除线（B1）、`GalgameStage` 「逐字流式正文」与 `PRD`/`FEATURES`/`RFC-033` 口径冲突且未登记偏离（B2 / C-300）、可点击裸 `<div>` 违反 `A11Y-4`（B3）、以及 `TruthModal` Tab 焦点陷阱测试假绿（B4）。因此本次评审判定为 **`Changes requested`**。

---

## Round 2 -- 2026-12-21

**评审模式**：全新上下文独立窄复核（未参与 RFC-033 实现或 Round 1 修复，仅依据仓库文件与实跑输出）
**复核范围**：`7255464..453e17e` 修复的 4 项阻塞（B1、B2 / `C-300`、B3、B4）与非阻塞项 N1–N8（Round 1 已通过且未改动之 AC 不重审）
**Product Type**（依据 `PRD.md`）：`game`（主）+ `web app`（交付形态）。适用检查与显式跳过项同 Round 1（无变化）。
**总体风险等级**：**Low**
**评审结论**：**Reviewed**（B1–B4 经双向验证全部 Closed；N1–N8 全部收口；零剩余阻塞，新增 2 项轻微非阻塞观察 `N-R2-1` / `N-R2-2`）

---

### 1. STEP 0 · 实跑输出（干净工作树 & 探针后复跑）

环境：`C:\Users\10713\AppData\Local\Programs\nodejs`，Node `v22.24.0` / pnpm `10.33.0`。

```text
$ pnpm typecheck → TYPECHECK_EXIT=0
$ pnpm lint → LINT_EXIT=0
$ pnpm format:check → All matched files use Prettier code style! / FORMAT_EXIT=0
$ pnpm build
  dist/client/index.html                       0.49 kB │ gzip:  0.34 kB
  dist/client/assets/index-VcBPsyTI.css       44.78 kB │ gzip:  8.70 kB
  dist/client/assets/ReplayPage-DBSxQAB1.js   20.95 kB │ gzip:  6.87 kB
  dist/client/assets/App-D66N1SEb.js         196.35 kB │ gzip: 56.70 kB
  dist/client/assets/index-CCVvsd8i.js       231.97 kB │ gzip: 73.33 kB
  dist/server/index.js                       358.15 kB │ gzip: 102.71 kB
  BUILD_EXIT=0
$ node scripts/verify-skills.mjs → OK：21 个固化技能与 lock 一致，Antigravity 桥接配置完整 (SKILLS_EXIT=0)
$ node scripts/trace-check.mjs . → 71 requirements, 68 features, 90 rules, 34 RFCs · 0 failure(s), 15 warning(s) (TRACE_EXIT=0)
$ git diff main --name-only -- src/engine → (empty)

# 探针前全量基准
$ pnpm exec vitest run --project client → 31 passed (31) · 283 passed (283) · CLIENT_EXIT=0
$ pnpm exec vitest run --project unit tests/server tests/shared tests/engine tests/security → 110 passed (110) · 1109 passed (1109) · UNIT_FILTERED_EXIT=0
$ pnpm exec vitest run --project meta tests/meta/build.test.ts → 1 passed (1) · 6 passed (6) · BUILD_META_EXIT=0
$ pnpm test:perf → 3 passed (4.4s; AC-5 首屏冷启动 5 次中位数 1.1s ≤ 2000ms) · PERF_EXIT=0

# 全部变异探针恢复且 git status --porcelain 为空后复跑
$ pnpm build → REBUILD_EXIT=0
$ pnpm exec vitest run --project client → 31 passed (31) · 283 passed (283)
$ pnpm exec vitest run --project unit tests/server tests/shared tests/engine tests/security → 109/110（tests/server/channels.test.ts:240 并行动态 import 5000ms 超时；立即单跑 22/22 933ms 通过，CHANNELS_EXIT=0）
$ pnpm exec vitest run --project meta tests/meta/build.test.ts → 1 passed (1) · 6 passed (6) · CLEAN_BUILD_META_EXIT=0
$ pnpm test:perf → 3 passed (5.2s; AC-5 中位数 1.1s ≤ 2000ms) · CLEAN_PERF_EXIT=0
$ E2E_PORT=4281 pnpm exec playwright test tests/e2e/game.spec.ts tests/e2e/browsers.spec.ts tests/e2e/voice.spec.ts tests/e2e/postmortem.spec.ts --project=chromium
  24 passed (5.7m) · E2E_CHROMIUM_EXIT=0
  含：RFC-033 AC-4 (37.4s)、AC-2 / AC-4 360×720 (37.7s)、AC-3 桌面菜单 (23.2s)、猎人出局 (31.4s)、postmortem (12.0s)、voice (25.0s)
$ E2E_PORT=4282 pnpm exec playwright test tests/e2e/browsers.spec.ts --project=firefox
  2 passed (45.5s) · E2E_FIREFOX_EXIT=0
$ E2E_PORT=4283 pnpm exec playwright test tests/e2e/voice-tts.spec.ts --project=chromium
  1 failed (19.1s) · E2E_VOICE_TTS_EXIT=1（实查 error-context.md：seqs>0 且第 1 条 50ms 静音 WAV 在 waitForTimeout(1000) 内播完并回到「上警表态」，致 stage 元素卸载超时，属既有 Windows 夹具时序基线，非本轮回归）
$ git status --porcelain → (empty)
```

**独立 Chromium DOM / 样式实测探测**（`HOWL_FAKE_AI=1`，`/?seed=13`，首夜全员存活）：
```text
DESKTOP_1280: overflowX=0, theme=night, statusH=60.8, rosterH=114.6,
  aliveCount=9, aliveDecosUnique=["none"], aliveColorsUnique=["rgb(247, 242, 255)"],
  deadSimulatedDeco="line-through", statusHasMenuBtn=false, menuBtnCount=1,
  menuBtnTop=437.8, menuBtnH=40.8, sepText="·"
MOBILE_360: overflowX=0, theme=night, statusH=57.2 (Round 1 为 140.0, ≤84), rosterH=56 (≤72),
  aliveCount=9, aliveDecosUnique=["none"], aliveColorsUnique=["rgb(247, 242, 255)"],
  deadSimulatedDeco="line-through", statusHasMenuBtn=false, menuBtnCount=1,
  menuBtnTop=135.2 (Round 1 为 218.0), menuBtnH=40.8, sepText="·"
```

**`unverified` 项**（同 Round 1 基线，本 RFC 无改动）：
- WebKit（`browsers.spec.ts --project=webkit`）：本机未安装 WebKit；
- 完整 `vitest run --project unit` / `--coverage` 门禁：受既有 Windows NTFS `tests/helpers/source-scan.test.ts:60` 影响（`src/engine/` 零改动）；
- `tests/meta/voice-pack-import.test.ts`：本机未安装 `py` / `ffmpeg`；
- `selfplay`：纯 UI/视觉 RFC 且 `src/engine/` 零改动，不适用（N/A）。

---

### 2. Round 1 阻塞项双向验证与非阻塞项复核

| 编号 | 复现路径（正向） | 反向验证（变异探针） | 结论 |
|---|---|---|---|
| **B1**（`roster.css:132-135`） | 修复为 `.seat-card--dead .seat-card__nick`；Chromium 实测 9 席存活 `textDecorationLine` 均为 `"none"`、色彩为 `rgb(247, 242, 255)`，模拟添加 `.seat-card--dead` 后变为 `"line-through"`；`game.spec.ts` AC-4 通过 | `P-R2-B1` 还原为 `.seat-card__nick {` → `RFC-033 AC-4` **RED**（9 席存活全部报 `"line-through"`） | **Closed** |
| **B2 / C-300**（`GalgameStage` 流式） | 按**方案②**正面实现（未降级 PRD/FEATURES 规格）：`App.tsx:267-270` 取 `stream.phase === 'speaking'` 传经 `GameStageColumn` → `VoiceStage` → `GalgameStage`；`GalgameStage.tsx:52-113` 展示立绘、名牌、`实时发言`、`aria-live="polite"` 流式正文与闪烁光标、`自动/手动推进` 与 `静音` 控件；`GameStageColumn.tsx:63-69` 过滤 `LIVE_STREAM_LINE_ID` 防重复且静音回落 `SpeechFeed`；`RFC-033 §6.1 D-6` 已登记 | `P-R2-B2a` / `P-R2-B2b` / `P-R2-B2c` 分别切断舞台分支、去重开关、`App` 接线 → `galgame-stage.test.tsx` **3/3 RED** | **Closed** |
| **B3**（`GalgameStage.tsx:162-228`） | `.galgame-stage__surface` 改用原生语义 `<button type="button">`（`CharacterPortrait` 同步改为 phrasing `<span>`），`onKeyDown` 对 `Enter`/`Space` 调 `preventDefault()` 防双击、对 `Escape` 调 `stopPropagation()` 保 `RFC-032 AC-8`；零交互控件嵌套（`A11Y-4`） | `P-R2-B3` / `P-R2-B3-full` 还原为 `<div tabIndex={0}>` → `galgame-stage.test.tsx` **RED**（`expected 'DIV' to be 'BUTTON'`） | **Closed** |
| **B4**（`truth-modal.test.tsx:100-113`） | 补多步 Tab 与 `Shift+Tab` 回绕断言，均锁定焦点停留在 `dialog` 内 `closeBtn` 上 | `P-R2-B4`（同 Round 1 P17：`if (true) return;`）与 `P-R2-B4-shift`（`leavingBackward = false`）→ `truth-modal.test.tsx` **均 RED**（`expected false to be true`） | **Closed** |
| **N1**（`a11y.test.tsx:189-224`） | 直接解析 `characters.css` 与 `roster.ts` 校验 18 组双态应援色一致性与三层底色 ≥ 4.5:1 | `P-R2-N1`（同 P14：`char-01` 白天改 `#ffffff`）→ `a11y.test.tsx` **RED**（`'#ffffff'` vs `'#b82864'`） | **Closed** |
| **N2**（`characters.test.tsx:87-102`） | 实读字节校验 `RIFF` + `WEBP` 魔数头 | `P-R2-N2`（同 P15：覆写前 12 字节为 `XXXX...YYYY`）→ `characters.test.tsx` **RED**（`'XXXX'` vs `'RIFF'`） | **Closed** |
| **N3**（`voice-stage.test.tsx:156-192`） | 假时钟推进两个 5s 周期断言 `playing` 心跳 1 → 2 → 3 | `P-R2-N3`（同 P16：`5_000` → `50_000`）→ `voice-stage.test.tsx` **RED**（`expected 1 to be 2`） | **Closed** |
| **N4**（`layout.css` 顶栏与死样式） | 清理 `.status__menu-btn`；360×720 实测 `StatusBar` 高 **57.2px**（≤ 84px，较 Round 1 的 140.0px 释放 82.8px），全页仅 1 个「菜单（ESC）」按钮（`D-7`） | `game.spec.ts:155` 直接断言 `statusHeight <= 84`（实跑通过） | **Closed** |
| **N5**（`game.spec.ts:154`） | `rosterHeight` 阈值收紧为 `<= 72` | 实测 `56px ≤ 72px`，e2e 通过 | **Closed** |
| **N6**（文档同步） | `RFC-012:27,29` 与 `TEST-STRATEGY.md:940-957`（注明 filtered `unit` 范围）已核对一致 | — | **Closed** |
| **N7**（昵称细节） | `SeatRoster` 已补字面 `·`（实测 `sepText: "·"`）；`SpeechFeed` 狼聊行已补角色昵称（顺序微瑕见 `N-R2-2`） | — | **Closed** |
| **N8**（样式与稳定性） | `idcard.css` 改 `.idcard__facts--cards` 移除 `-18px` 负边距；`stage.css` 移除外层留白 `cursor: pointer`；`猎人出局` 放宽至 `90_000` 并在 24 项串行回归中 31.4s 一次通过 | — | **Closed** |

---

### 3. 变异探针汇总（`REVIEW-PROMPT.md` §5）

全部 11 项探针均断言目标文本/字节唯一命中并确认写入；结束后按原始字节还原并校验 SHA-256 一致，`git status --porcelain` 为空。

| ID | 目标文件与变异 | 定向测试 | 结果 |
|---|---|---|---|
| `P-R2-B1` | `src/client/styles/roster.css`：`.seat-card--dead .seat-card__nick {` → `.seat-card__nick {` | `game.spec.ts -g "RFC-033 AC-4"` | **RED** (1 failed) |
| `P-R2-B2a` | `src/client/components/GalgameStage.tsx`：禁用 `liveStream` 分支 | `galgame-stage.test.tsx` | **RED** (1/3 failed) |
| `P-R2-B2b` | `src/client/components/GameStageColumn.tsx`：`stageHasLiveStream = false` | `galgame-stage.test.tsx` | **RED** (1/3 failed) |
| `P-R2-B2c` | `src/client/App.tsx`：`liveStream={null}` | `galgame-stage.test.tsx` | **RED** (1/3 failed) |
| `P-R2-B3` | `src/client/components/GalgameStage.tsx`：`<button type="button"` → `<div`（未改闭合标签） | `galgame-stage.test.tsx` | **RED** (parse fail) |
| `P-R2-B3-full` | `src/client/components/GalgameStage.tsx`：完整还原为 `<div tabIndex={0}>...</div>` | `galgame-stage.test.tsx` | **RED** (`'DIV'` vs `'BUTTON'`) |
| `P-R2-B4` | `src/client/components/TruthModal.tsx`：`if (event.key !== 'Tab') return;` → `if (true) return;` | `truth-modal.test.tsx` | **RED** (1/1 failed) |
| `P-R2-B4-shift` | `src/client/components/TruthModal.tsx`：`leavingBackward = false` | `truth-modal.test.tsx` | **RED** (1/1 failed) |
| `P-R2-N1` | `src/client/styles/characters.css`：`char-01` 白天应援色 → `#ffffff` | `a11y.test.tsx` | **RED** (1/14 failed) |
| `P-R2-N2` | `public/characters/avatar-01.webp`：覆写前 12 字节 `XXXX...YYYY` | `characters.test.tsx` | **RED** (1/7 failed) |
| `P-R2-N3` | `src/client/components/VoiceStage.tsx`：心跳间隔 `5_000` → `50_000` | `voice-stage.test.tsx` | **RED** (1/14 failed) |

---

### 4. 五维度结论（仅覆盖 Round 1 修复范围）

- **1. RFC ADHERENCE**: **PASS** — B1、B2/`C-300`（按方案②完整补齐 SSE 流式舞台与去重并登记 `D-6`）、N4–N7 全部对齐规格。
- **2. RULES COMPLIANCE**: **PASS** — B3 消除 `A11Y-4` 违规；`D-6` / `D-7` 遵守 `DOC-1`；`howl-caret` 受 `global.css` 的 `prefers-reduced-motion` 全局约束覆盖；`src/engine/` 零改动（`ARCH-1`）。
- **3. SECURITY**: **N/A**（本轮 diff 未涉及鉴权、密钥、投影、声线包隔离或 `seed` 逻辑，Round 1 已 PASS）。
- **4. PERFORMANCE**: **PASS** — 干净复跑 `pnpm test:perf` 3/3，首页冷启动中位数 `1.1s ≤ 2.0s`；移动端 `StatusBar` 高度降至 `57.2px`。
- **5. MAINTAINABILITY**: **PASS** — Round 1 全部 4 处测试盲区（B4 / P14–P16）均补齐有效断言并实证打红，死样式 `.status__menu-btn` 与负外边距已清理；仅剩两处轻微非阻塞观察见下。

---

### 5. Blocking Issues

无。

---

### 6. Improvement Suggestions（非阻塞）

- **N-R2-1 (`tests/e2e/game.spec.ts:144-147`)**：`seed=13` 首夜全员存活时 `deadNickDecorations` 为 `[]`，`.every()` 属空真通过。后续如扩展该测试，可在有出局席位的夹具/单测中直接锁定 `.seat-card--dead .seat-card__nick` 的 `line-through`（当前已由 `roster.css:132-135` 源码及 Chromium 模拟切换 class 验证）。
- **N-R2-2 (`src/client/components/SpeechFeed.tsx:162-176`)**：狼队讨论 tab 当前将装饰昵称渲染在 `${line.seat} 号：` 之前（呈现为 `桃奈 3 号：…`），与其余位置 `3号 · 桃奈` 语序略有差异，可顺手统一。
- **文档顺带注记**：`RFC-033 §6.4` 记录 Chromium 23/24（修级联后定跑 3/3）；本轮干净全量实跑为 **24/24（5.7m）** 全绿，无需回改。另 `FEATURES.md` 中 `F67` 状态可由后续流程按需同步。

---

### 7. Summary

`7255464..453e17e` 完整且高质量地修复了 Round 1 的全部 4 项阻塞（B1–B4，含 `C-300` 按方案②正面落地 SSE 逐字流式舞台）及全部 8 项非阻塞建议（N1–N8）。11 个反向变异探针全部按预期打红并按 SHA-256 完整还原；探针后干净工作树复跑 `client`（283/283）、`unit`（过滤 1109/1109 + `channels.test.ts` 单跑 22/22）、`meta/build`（6/6）、`test:perf`（3/3，中位数 1.1s）、Chromium e2e（24/24）与 Firefox e2e（2/2）全绿，`voice-tts.spec.ts` 实查确认仍属既有 Windows 夹具时序基线。判定 RFC-033 为 **`Reviewed`**，`C-300` 关闭。
