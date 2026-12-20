# RFC-034 评审报告

> 目标 RFC：[`RFCs/RFC-034-curtain-call-replay-expressions-and-sfx.md`](../RFCs/RFC-034-curtain-call-replay-expressions-and-sfx.md)
> 关联特性：`F68`（演进 `RFC-014` AC-19 / 复用 `RFC-023` / `RFC-031` / `RFC-033`） · 依据 `PRD.md` v0.18 / `FEATURES.md` v1.12 / `RULES.md` v1.19 / `TEST-STRATEGY.md` v1.58

---

## Round 1 -- 2026-12-21

**评审模式**：全新上下文独立评审（未参与 RFC-034 实现，仅依据仓库文件与实跑输出）
**评审分支 / 提交**：`rfc/034-curtain-call-replay-expressions-and-sfx` @ `a88df47`
**Product Type**（依据 `PRD.md`）：`game`（主）+ `web app`（交付形态）。适用检查：状态机与引擎隔离、响应式布局（360×720 / 1280×800）、无障碍（WCAG AA / 键盘 / 焦点陷阱 / 语义标签）、浏览器支持、首屏加载预算、安全（严格视野 / 声线包隔离 / `AI-5` 推理来源）。**显式跳过项**：平台商店认证、帧预算与目标硬件、手柄输入、存档版本化、账号登录、按资源授权、SEO、离线可用（理由同 `PRD.md` Product Type 表）。
**总体风险等级**：**Medium**
**评审结论**：**Changes requested**（3 项阻塞：B1–B3；另有非阻塞 N1–N8）

---

### 1. STEP 0 · 实跑输出

使用项目匹配环境（`C:\Users\10713\AppData\Local\Programs\nodejs`，Node `v22.24.0` / pnpm `10.33.0`；默认 PATH 下为 Node `v20.20.2` 且无 `pnpm`）。

```text
$ pnpm typecheck
  tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
  EXIT_TYPECHECK=0

$ pnpm lint
  eslint .
  EXIT_LINT=0

$ pnpm format:check
  All matched files use Prettier code style!
  EXIT_FORMAT=0

$ pnpm build
  dist/client/index.html                       0.49 kB │ gzip:  0.35 kB
  dist/client/assets/index-D0gfJtfd.css       55.03 kB │ gzip: 10.19 kB
  dist/client/assets/ReplayPage-BSEkUiIT.js   40.49 kB │ gzip: 12.02 kB
  dist/client/assets/App-CeGl-Ty0.js         200.94 kB │ gzip: 58.32 kB
  dist/client/assets/index-B8Y3JxX6.js       231.97 kB │ gzip: 73.33 kB
  dist/server/assets/config-B9j6-Ndk.js        0.05 kB │ gzip:  0.07 kB
  dist/server/assets/config-xBN7QkbE.js        1.40 kB │ gzip:  0.84 kB
  dist/server/index.js                       358.15 kB │ gzip: 102.71 kB
  EXIT_BUILD=0

$ pnpm exec vitest run --project client
  Test Files  34 passed (34) · Tests  292 passed (292) · Duration 7.25s · EXIT_CLIENT=0

$ pnpm exec vitest run --project unit
  Test Files  1 failed | 112 passed (113) · Tests  1 failed | 1130 passed (1131) · Duration 11.04s · EXIT_UNIT=1
  唯一失败：tests/helpers/source-scan.test.ts:60（NTFS 遍历顺序 ['a.ts', 'B.tsx'] vs ['B.tsx', 'a.ts']，既有 Windows 基线）

$ pnpm exec vitest run --project meta tests/meta/build.test.ts
  Test Files  1 passed (1) · Tests  6 passed (6) · Duration 2.01s · EXIT_META_BUILD=0

$ pnpm test:perf
  3 passed (4.3s; AC-5 首屏可交互 5 次冷启动中位数 1.1s ≤ 2000ms) · EXIT_PERF=0

$ HOWL_FAKE_AI=1 pnpm selfplay --games=2 --seed=13
  跑完 2 局：成 2 / 败 0；狼人胜率 100.0%；平均 176.5 条事件、0.2 秒 · EXIT_SELFPLAY=0

$ E2E_PORT=4291 pnpm exec playwright test tests/e2e/replay.spec.ts tests/e2e/postmortem.spec.ts tests/e2e/voice.spec.ts tests/e2e/browsers.spec.ts --project=chromium
  5 passed (1.5m) · EXIT_E2E_SUB=0

$ E2E_PORT=4292 pnpm exec playwright test tests/e2e/game.spec.ts --project=chromium
  20 passed (4.6m) · EXIT_GAME_E2E=0

$ E2E_PORT=4292 pnpm exec playwright test tests/e2e/browsers.spec.ts --project=firefox
  2 passed (45.3s) · EXIT_FF_E2E=0

$ node scripts/verify-skills.mjs
  OK：21 个固化技能与 lock 一致，Antigravity 桥接配置完整 · EXIT_VERIFY_SKILLS=0

$ node scripts/trace-check.mjs .
  71 requirements, 68 features, 90 rules, 34 RFCs · 0 failure(s), 16 warning(s)
  新增提醒：WARN  RFC-034 is implemented but not reviewed -- run /review-rfc 034
  EXIT_TRACE=0

$ git diff main..HEAD --stat -- src/engine src/server voice-pack .dsh/skills PRD.md FEATURES.md RULES.md reviews package.json
  （空：零改动）
```

**探针后干净工作树复跑（`git status --porcelain` 为空后执行）**：
- `client`：`Test Files 34 passed (34) · Tests 292 passed (292)`（`EXIT_CLIENT=0`）
- `unit`（过滤目录 `tests/server tests/shared tests/engine tests/security`）：`Test Files 110 passed (110) · Tests 1109 passed (1109)`（`EXIT_UNIT_FILTERED=0`）
- `meta`（`tests/meta/build.test.ts`）：`Test Files 1 passed (1) · Tests 6 passed (6)`（`EXIT_META_BUILD=0`）

**产物与资源独立核查**：
- `dist/client/assets/index-B8Y3JxX6.js`：`/characters/`=`false`、`voice-pack`=`false`、`vpack-`=`false`、`reasoning_content`=`false`；
- 全部 `dist/client/assets/*`：`voice-pack`、`vpack-`、`reasoning_content`、`VOLC_TTS`、`DEEPSEEK` 均为 `false`；
- `public/characters/portrait-*-*.webp`：共 **27** 张，体积 **17,068 – 31,980 B**（全部 ≤ 70 KB）；
- `src/client/` 递归静态扫描：0 处 `reasoning_content` / `dangerouslySetInnerHTML` / `innerHTML` / `TODO` / `console.log` / `@ts-ignore` / `@ts-expect-error` / `: any`（`Math.random` 仅 1 处既有 `src/client/api.ts:198`）；`src/client/styles/*.css`：0 处外部 URL / `@font-face` / `voice-pack` / `vpack-`；
- 本次 `a88df47` 触及的 28 个 `src/client/**/*.{ts,tsx,css}` 文件行数全部 ≤ 392 行（`Get-Content`；按 `\n` 分割含末尾空行最高 `App.tsx` 395 / `ReplayPage.tsx` 393 / `curtain.css` 393，均满足 `STYLE-6` ≤ 400）。

**`unverified` 项**：
- WebKit（`--project=webkit`）：本机 `%LOCALAPPDATA%\ms-playwright` 未安装 WebKit；
- 完整 `tests/meta`（本轮仅实跑 `tests/meta/build.test.ts`）与 `vitest --project unit --coverage` 阈值门禁：未跑（且 `coverage.test.ts` 受既有 Windows NTFS `source-scan.test.ts:60` 级联影响；`voice-pack-import.test.ts` 依赖本机缺失的 `py`/`ffmpeg`；本 RFC `src/engine/` 零改动）；
- `tests/e2e/voice-tts.spec.ts`：未跑（既有 Windows 50ms 静音 WAV 时序基线，且本 RFC 未改 TTS 播放链）。

---

### 2. 逐条验收标准核查（「哪个测试会红」）

| AC | 要求 | 会红的测试 / 实跑证据 | 结论 |
|---|---|---|---|
| 1 | 终局 9 人翻牌谢幕（身份、人格、存活/出局、高光勋章、两入口、`prefers-reduced-motion`） | `tests/client/curtain-call.test.tsx`（P1 **RED**）+ `tests/e2e/replay.spec.ts`。**但存在语义 Bug B1**：`deriveHighlights` 把狼人假冒**村民/女巫/猎人**也颁发「悍跳演技」勋章，与 `PRD.md:435-436` / `src/engine/annotate.ts:35-40` 矛盾 | **FAIL（B1）** |
| 2 | 复盘首屏直出全员身份与「嘴上发言 vs 内心 OS（仅取 `reason`，`AI-5`）」对照 | `tests/client/replay.test.tsx`（P3 **RED**）+ `tests/e2e/replay.spec.ts`。**但存在配对 Bug B2**：`pairThoughtForEntry` 与 `speechForThought` 均未过滤 `thought.kind === 'speech'`，且测试夹具强行让 `thought.seq === entry.seq`，真实对局下存在跨阶段错配（见 §3 诊断） | **FAIL（B2）** |
| 3 | 时间线筛选不变锁（保留 `RFC-014` AC-10） | `tests/client/replay.test.tsx`（P4 **RED**）+ `tests/e2e/replay.spec.ts` | PASS |
| 4 | `PerspectiveFilter` `[aria-pressed="true"]` 高亮 + 点击时间线条目按 `seq` 请求并展示中文正文 | `tests/client/replay.test.tsx`（P5 **RED**、P6 **RED**） | PASS（附 N6） |
| 5 | 复盘 `role="dialog" aria-modal="true"` 抽屉（`Escape`、初始聚焦、Tab / Shift+Tab 焦点陷阱、还焦点） | `tests/client/replay.test.tsx`（P7 **RED**、P8 **RED**） | PASS |
| 6 | 唯一 `PostmortemPanel` 实例、责任投票降序票条汇总、云端声线无退化 | `tests/client/postmortem.test.tsx`（11/11）、`replay.test.tsx`（P9 **RED**）、`postmortem-voice.test.tsx`（13/13）、`postmortem-voice-app.test.tsx`（2/2）、`tests/e2e/postmortem.spec.ts`（1/1） | PASS（附 N7） |
| 7 | 公开阶段表情差分零泄密（`SEC-5` / `D56`）+ 回退 `neutral` | `tests/client/expression.test.tsx`（P10/P11/P12/P13 全部 **RED**）；行为锁存在同义反复弱点见 N4 | PASS（附 N4） |
| 8 | Web Audio 5 类轻音效、容错、开关与不干扰 `VoiceGate` | `tests/client/sfx.test.tsx`（P14 **RED**）、`voice-stage.test.tsx`（14/14）、`turn-status.test.tsx`（3/3）。**注意**：P15/P16 暴露 `cardFlip`/`dayBell` 接线无独立锁（N2），`HUNTER_SHOOT` 空枪仍响（N1），`suspended` 仍调 `synthesize`（N5） | PASS（附 N1/N2/N5） |
| 9 | 隐私隔离（`RUL-24`）与首页零差分图冷启动 ≤ 2s（`OPS-4`） | `tests/security/voice-pack-isolation.test.ts`（8/8，P17 **RED**）、`tests/perf/first-paint.spec.ts`（3/3，1.1s）、`dist/client` 扫描零命中 | PASS |
| 10 | 360×720 与 1280×800 零横滚无截断 + **双态 WCAG AA 对比度全绿** | 零横滚通过（`replay.spec.ts`）。**但实算对比度 Bug B3**：白天主题下 `.curtain__card--dead`（`opacity: 0.84`）内标签与 `.replay__seat-chip--dead`（`opacity: 0.78`）次级文字实际对比度跌至 **3.53–4.21:1（< 4.5:1）**；且探针 **P18** 暴露 `a11y.test.tsx` 规则扫描对子选择器失明（N3） | **FAIL（B3，附 N3）** |
| 11 | 文档同步（`RFC-014` AC-19、`replay.test.tsx`、`reviews/` 不篡改） | `RFC-014` §3 / AC-19 / §8.21 已更新，`reviews/` 零改动；轻微漂移见 N8 | PASS（附 N8） |
| 12 | 全量门禁 | `typecheck` / `lint` / `format:check` / `build` / `client` / `test:perf` / `selfplay` / Chromium（25/25）/ Firefox（2/2）/ `verify-skills` / `trace-check`（0 FAIL）全绿；`unit` 112/113（既有 NTFS 基线）、`meta` 全量 / `coverage` / `voice-tts` / WebKit 为 `unverified` | NEEDS WORK（见 §1） |

---

### 3. 诊断脚本与变异探针清单（`REVIEW-PROMPT.md` §4 / §5）

#### 3.1 独立行为诊断（`tsx` 运行scratch脚本，直接对比 `src/client/replay-helpers.ts` 与权威 `src/engine/annotate.ts`）

```text
1) wolf claims villager -> engine isFakeSeerClaim: false
1) wolf claims villager -> client detectMilestoneTag: {"label":"悍跳","tone":"gold"}
1) wolf claims villager -> client deriveHighlights: [{"seat":2,"badge":"悍跳演技","detail":"假跳村民带节奏","tone":"wolf"},{"seat":1,"badge":"稳守阵线","detail":"预言家存活至终局","tone":"gold"}]
2) degraded speech seq=12 -> pairThoughtForEntry: {"seq":15,"seat":3,"kind":"vote","reason":"投票理由不应该被当成发言内心OS","chose":"投 1 号","claim":{"role":"wolf","checks":[{"target":3,"result":"wolf"}]}}
3) wolf self-check as wolf -> engine isWolfAccusesWolf: false
3) wolf self-check as wolf -> client detectMilestoneTag: {"label":"反水查杀","tone":"wolf"}
4) wolf accuses teammate via accuses -> engine isWolfAccusesWolf: true
4) wolf accuses teammate via accuses -> client detectMilestoneTag: null
```

#### 3.2 变异探针（17 项，全部断言目标文本唯一匹配并写入、完成后按原始字节还原且校验 SHA-256 一致；`ALL_PROBES_RESTORED=TRUE`）

| ID | 文件与变异 | 定向测试 | 结果 | 预期 | 判读 |
|---|---|---|---|---|---|
| P1 | `CurtainCall.tsx`: `seats.map` → `seats.slice(0, 8).map` | `curtain-call.test.tsx` | **RED** | RED | AC-1 9 席锁有效 |
| P3 | `ThoughtCompareCard.tsx`: 优先读 `reasoning_content` | `replay.test.tsx` | **RED** | RED | AC-2 `AI-5` 禁泄思维链锁有效 |
| P4 | `ReplayPage.tsx`: `entries={selected === null ? ... : slice(0, 1)}` | `replay.test.tsx` | **RED** | RED | AC-3 时间线不变锁有效 |
| P5 | `ReplayPage.tsx`: `activeSeq` 写死为最后一条 `seq` | `replay.test.tsx` | **RED** | RED | AC-4 节点 `seq` 追踪锁有效 |
| P6 | `PerspectiveFilter.tsx`: `aria-pressed={false}` | `replay.test.tsx` | **RED** | RED | AC-4 选中态 `aria-pressed` 锁有效 |
| P7 | `ReplayDrawer.tsx`: 禁用 Tab 陷阱（`if (true) return;`） | `replay.test.tsx` | **RED** | RED | AC-5 Tab / Shift+Tab 陷阱锁有效 |
| P8 | `ReplayDrawer.tsx`: 禁用 Escape（`if (false) {`） | `replay.test.tsx` | **RED** | RED | AC-5 Escape 关闭与还焦点锁有效 |
| P9 | `PostmortemStages.tsx`: 责任票排序反转为升序 | `replay.test.tsx` | **RED** | RED | AC-6 降序聚合票条锁有效 |
| P10 | `expression.ts`: 注入注释 `// role` | `expression.test.tsx` | **RED** | RED | AC-7 静态零泄密锁有效 |
| P11 | `CharacterAvatar.tsx`: `setFallbackToNeutral(true)` → `setFailed(true)` | `expression.test.tsx` | **RED** | RED | AC-7 两段回退锁有效 |
| P12 | `GalgameStage.tsx`: `isSelfExpose: false` | `expression.test.tsx` | **RED** | RED | AC-7 舞台自曝表情接线锁有效 |
| P13 | `portrait-01-confident.webp`: 首 4 字节 `RIFF` → `XXXX` | `expression.test.tsx` | **RED** | RED | AC-7 WebP 魔数头锁有效 |
| P14 | `audio/sfx.ts`: 移除 `enabled`/`muted` 门控 | `sfx.test.tsx` | **RED** | RED | AC-8 开关与静音门控锁有效 |
| P15 | `use-game-sfx.ts`: `trigger('cardFlip')` → `void 0` | `sfx.test.tsx` | **GREEN** (5/5) | DIAG | **测试盲区 (N2)**：`hunterShot` 单次 2 振荡器掩盖缺失 `cardFlip` |
| P16 | `use-game-sfx.ts`: `dayBell` → `'nightChime'` | `sfx.test.tsx` | **GREEN** (5/5) | DIAG | **测试盲区 (N2)**：仅在 `voiceOn=false` 下发生夜→昼 |
| P17 | `replay-helpers.ts`: 注入注释 `// vpack-01` | `voice-pack-isolation.test.ts` | **RED** | RED | AC-9 声线包隔离锁有效 |
| P18 | `curtain.css`: `.os-compare__bubble--os .os-compare__label` 改 `color: var(--accent)` | `a11y.test.tsx` | **GREEN** (14/14) | RED | **测试盲区 (N3)**：扫描只查同一规则块，不查子选择器 |

> 探针编号 `P2` 为上文 §3.1 独立行为诊断 `1)`（无需改源码即证实 `detectMilestoneTag` / `deriveHighlights` 语义错误）。

#### 3.3 WCAG 2.1 实算对比度抽查（`global.css` Token × `curtain.css` / `replay.css` `opacity`）

```text
day  seat-chip--dead muted (0.78 over surface):           3.75  (< 4.5 FAIL)
day  seat-chip--dead text  (0.78 over surface):           6.87  (PASS)
day  curtain__card--dead tag muted (0.84 over surface):   4.21  (< 4.5 FAIL)
day  curtain__card--dead tag ok    (0.84 over surface):   3.56  (< 4.5 FAIL)
day  curtain__card--dead tag danger(0.84 over surface):   3.83  (< 4.5 FAIL)
day  curtain__card--dead tag gold  (0.84 over surface):   3.85  (< 4.5 FAIL)
day  curtain__card--dead tag muted (0.84 over surface-2): 4.18  (< 4.5 FAIL)
day  curtain__card--dead tag ok    (0.84 over surface-2): 3.53  (< 4.5 FAIL)
day  curtain__card--dead tag danger(0.84 over surface-2): 3.74  (< 4.5 FAIL)
day  curtain__card--dead tag gold  (0.84 over surface-2): 3.76  (< 4.5 FAIL)
day  danger on accent-soft/surface (selected timeline):   4.61  (PASS)
night seat-chip--dead muted (0.78 over surface):          5.34  (PASS)
night curtain__card--dead tag danger (0.84 over s-2):     4.53  (PASS)
```

---

### 4. 五维度评审

#### 1. RFC ADHERENCE
- **Verdict**: **FAIL**
- **Findings**:
  - **B1** (`src/client/replay-helpers.ts:123-135, 178-194`)：高光勋章与时间线标签的判定与权威 `PRD.md:435-436`、`src/shared/terms.ts:31-38` 及 `src/engine/annotate.ts:35-59` 严重不一致：① 狼人仅自称 `villager`/`witch`/`hunter`（无查验）即被标为 `悍跳` / `悍跳演技 · 假跳村民带节奏`；② `反水查杀` 只查 `checks` 漏掉 `accuses`（`as: 'wolf'`），且未排除自指（`c.target !== speech.seat`）。
  - **B2** (`src/client/replay-helpers.ts:140-161`, `src/client/components/ReplayInspector.tsx:52-58`)：`pairThoughtForEntry` 与 `speechForThought` 均未过滤 `thought.kind === 'speech'`；真实对局中 `AI_THOUGHT` 的 `seq` 独立且晚于 `SPEECH`（`src/server/orchestrator.ts:746-760`），会在降级发言或相邻投票/夜间行动场景下把投票/夜间内心 OS 错配给发言（或反向把无关发言错配给投票推理）。
  - **B3** (`src/client/styles/curtain.css:134-136`, `src/client/styles/replay.css:155-157`)：白天主题下整块 `opacity` 导致已出局卡片标签与席位芯片次级文字对比度跌至 **3.53–4.21:1**，不满足 AC-10 与 `NFR-6` / `F30` AC-3。
  - **N1** (`src/client/use-game-sfx.ts:60-65`)：`HUNTER_SHOOT` 的 `payload.target === null`（猎人选择不开枪）仍触发 `hunterShot` 音效。
  - **N8**（文档轻微漂移）：`RFC-034 §6.4` 记 `trace-check` 为 `15 warning(s)`（实际 `Implemented` 态下为 `16`）；`TEST-STRATEGY.md:109-147` `## 3. 总览` 仍停留在 RFC-031（既有遗留）；`RFC-034 §2.1` 举例的「最大票王」未实现；`RFC-014 §8.20` 前缺 `§8.16–8.19` 节号跳跃（既有遗留）。
- **Suggestions**: 修复 B1/B2/B3；`use-game-sfx.ts` 检查 `(latestShot.payload as { target?: number | null }).target !== null`；对齐文档数字与例子。

#### 2. RULES COMPLIANCE
- **Verdict**: **FAIL**
- **Findings**:
  - **B1** 违背 `UI-2` / `PRD.md` 术语表权威口径（「悍跳」= 狼人冒充预言家并给出至少一条查验；按 `PRD > FEATURES > RULES > RFC` 应严格对齐 `PRD.md` 与 `src/engine/annotate.ts`）。
  - **B3** 违背 `NFR-6` / `F30` AC-3（WCAG AA ≥ 4.5:1）。
  - **N2 / N3 / N4** 反映 `TEST-1` 覆盖强度不足（`cardFlip`/`dayBell` 接线缺独立断言、`a11y.test.tsx` 子选择器盲区、`expression.test.tsx` 行为断言同义反复）。
  - 正面核查：`ARCH-1`（`src/engine/` 与 `src/server/` 零改动）、`AI-5`（客户端零引用 `reasoning_content`，`P3` 红）、`SEC-5`/`D56`（`expression.ts` 仅收公开字段，`P10` 红）、`RUL-24`（客户端与构建产物零 `voice-pack`/`vpack-`，`P17` 红）、`A11Y-1/2/3/4`（`ReplayDrawer` 焦点陷阱与 `Escape` 还焦点完整，`Timeline` 使用原生 `<button>`，`P7`/`P8` 红）、`OPS-4`（`test:perf` 1.1s，首页零 `/characters/` 与 `/api/`）、`STYLE-6`（全部改动文件 ≤ 400 行）、`DOC-2`（`package.json` 零新增依赖）、`DATA-5`（新增文件零 `Math.random`）。
- **Suggestions**: 同 §5 / §6。

#### 3. SECURITY
- **Verdict**: **PASS**
- **Findings**: 未发现安全或信息泄漏缺陷。`expressionForPublicState` 与 `GalgameStage`/`GameStageColumn` 只读公开阶段与公开 `SELF_EXPOSE` 事件，不读取 `role`/`faction`/`AI_THOUGHT`/`privateEvents`；`formatPerspectiveEvent` 只渲染服务端 `project()` 已过滤的事件；客户端与 `dist/client/assets/*` 零 `voice-pack`/`vpack-`/`reasoning_content`/`VOLC_TTS`/`DEEPSEEK`；零 `dangerouslySetInnerHTML`/`innerHTML`。
- **Suggestions**: 无。

#### 4. PERFORMANCE
- **Verdict**: **PASS**
- **Findings**: 27 张透明 WebP 差分立绘体积 **17.1–32.0 KB**（全部 ≤ 70 KB），`CharacterPortrait` 对非 `neutral` 表情使用 `loading="lazy"`；首页入口 chunk `index-B8Y3JxX6.js` 零 `/characters/`，`pnpm test:perf` 3/3 通过且 5 次冷启动中位数 **1.1s ≤ 2.0s**；Web Audio 零外置音频请求。
- **Suggestions**: 无（`ReplayDrawer` 内联 `onClose` 小优化见 N6）。

#### 5. MAINTAINABILITY
- **Verdict**: **NEEDS WORK**
- **Findings**:
  - 模块化拆分良好（`replay-helpers.ts`、`ReplayDrawer`、`ReplayInspector`、`ReplayPostmortemBar`、`CurtainCall`、`ThoughtCompareCard`、`VoteBarSummary`、`use-game-sfx.ts`、`curtain.css`、`replay-drawer.css` 均清晰独立且 ≤ 393 行）。
  - **测试盲区**：`P15`/`P16`（`cardFlip`/`dayBell`）、`P18`（子选择器 `--accent-soft` + `--accent`）、`expression.test.tsx:54-58`（同义反复）、`replay.test.tsx` 夹具 `thought.seq === entry.seq` 未测真实偏移与降级错配、`replay.test.tsx:309-310` 未断言 `rows[1]`/`rows[2]` 并列次序、`App.tsx:95-101` `voteTap` 接线无单测。
  - **细节瑕疵**：N5（`sfx.ts` 在 `suspended` 下仍调 `synthesize` 并返回 `true`）与 N6（`copySeed` 定时器清理与拒写误提示、`loadPerspective` `.catch`、`ReplayDrawer` 内联 `onClose` 监听抖动、`useGameSfx` 未按 `gameId` 复位）。
- **Suggestions**: 见 §6。

---

### 5. Blocking Issues（必须修复后复核）

1. **B1 (`src/client/replay-helpers.ts:123-135, 178-194`)**：对齐 `PRD.md:435-436` / `src/shared/terms.ts:31-38` / `src/engine/annotate.ts:35-59`：
   - `悍跳` / `悍跳演技` 仅在 `role === 'wolf' && thought.claim?.role === 'seer' && (thought.claim.checks?.length ?? 0) >= 1` 时判定（狼人仅自称村民/其他非预言家身份不得标「悍跳」）；
   - `反水查杀` 须排除自指（`target !== seat`）并覆盖 `accuses`（`as === 'wolf'`）与 `checks`（`result === 'wolf'`），建议直接复用或抽共享纯函数与 `src/engine/annotate.ts` 保持单一口径；
   - 补回归测试：狼自称 `villager` 不标「悍跳」/ 不颁「悍跳演技」；狼自指不标「反水查杀」；狼通过 `accuses` 指认同伴正确标出。
2. **B2 (`src/client/replay-helpers.ts:140-161`, `src/client/components/ReplayInspector.tsx:52-58`, `tests/client/replay.test.tsx`)**：
   - `pairThoughtForEntry` 在按邻近 `seq` 配对发言时必须限定 `thought.kind === 'speech'`（并优先向后匹配 `thought.seq >= entry.seq`，因为 `orchestrator.ts` 在动作提交后才落 `AI_THOUGHT`）；
   - `ReplayInspector` 的 `speechForThought` 仅对 `thought.kind === 'speech'` 匹配公开发言正文，避免把前一条无关发言错配给 `vote` / `night-action` 的内心 OS；
   - 在 `tests/client/replay.test.tsx` 增加**真实 `seq` 偏移夹具**（`AI_THOUGHT.seq = speech.seq + 1`）与「降级发言后紧跟同席位 `vote` 推理」负向回归测试，确保错配时必红。
3. **B3 (`src/client/styles/curtain.css:134-136`, `src/client/styles/replay.css:155-157`)**：
   - 移除整块 `.curtain__card--dead { opacity: 0.84; }` 与 `.replay__seat-chip--dead { opacity: 0.78; }` 对文字对比度的全局衰减（改为仅淡化 `.char-avatar` / 装饰边框，或使用经验证对比度 ≥ 4.5:1 的语义色），确保白天主题下「已出局」卡片标签（现 3.53–4.21:1）与席位芯片副标题（现 3.75:1）双态全部 ≥ 4.5:1；
   - 同步在 `tests/client/a11y.test.tsx` 补充对应 `opacity` 合成对比度断言。

---

### 6. Improvement Suggestions（非阻塞）

- **N1 (`src/client/use-game-sfx.ts:60-65`)**：仅在 `(latestShot.payload as { target?: number | null }).target !== null` 时播放 `hunterShot`（猎人放弃开枪不响枪声），并补空枪用例。
- **N2 (`tests/client/sfx.test.tsx:197-245`, 探针 `P15` / `P16`)**：拆分 `hunterShot` 与 `cardFlip` 为独立步骤并断言振荡器参数/数量变化；补充 `voiceOn=true && sfxOn=true` 下的 `night → day` `dayBell` 用例。
- **N3 (`tests/client/a11y.test.tsx:226-237`, 探针 `P18`)**：扩展 `--accent-soft` 禁止搭配 `var(--accent)` 的扫描，同时覆盖后代选择器规则（如 `.os-compare__bubble--os .os-compare__label`、`.replay-timeline__item--selected .replay-timeline__day`）。
- **N4 (`tests/client/expression.test.tsx:54-58`, `src/client/characters/expression.ts:22`)**：在行为断言中显式以 `as unknown as PublicExpressionInput` 传入不同 `{ role: 'wolf' }` 与 `{ role: 'villager' }` 验证忽略未知字段，而非两次传入完全相同的 `{ ...publicInput }`；如无计划接线，可评估清理未使用的 `isEliminatedAnnouncement`。
- **N5 (`src/client/audio/sfx.ts:191-198`)**：当 `ctx.state === 'suspended'` 且 `resume()` 尚未成功/被拒时，跳过 `synthesize` 调度并返回 `false`，避免解封瞬间集中补放积压音效。
- **N6 (`src/client/pages/ReplayPage.tsx:79-91, 107-114`, `src/client/components/ReplayDrawer.tsx:35-69`, `src/client/App.tsx:95-101`, `src/client/use-game-sfx.ts`)**：`copySeed` 卸载清理定时器且仅在剪贴板写入成功后提示「已复制种子」；`loadPerspective` 增加 `.catch(() => { if (!cancelled) setPerspective(null); })`；`ReplayDrawer` 用 ref 持 `onClose` 避免监听抖动；为 `App.tsx` 的 `voteTap` 接线补单测；`useGameSfx` 可选监听 `gameId` 重置内部 ref。
- **N7 (`tests/client/replay.test.tsx:309-310`)**：补充断言 `PostmortemResult` `rows[1]`（3号 1 票）与 `rows[2]`（5号 1 票）以锁住并列次序。
- **N8 (文档同步)**：同步 `RFC-034 §6.4` 的 `trace-check` 提醒数（15 → 16 或评审后状态）、`TEST-STRATEGY.md` `## 3. 总览` 补登 RFC-032/033/034（既有遗留）、以及 `RFC-034 §2.1` 中未实现的「最大票王」示例说明。

---

### 7. Summary

RFC-034 完成了终局 9 人翻牌谢幕、首屏双栏复盘与「嘴上发言 vs 内心 OS」气泡对照、`ReplayDrawer` 焦点陷阱、`PerspectiveFilter` 高亮与按节点 `seq` 查询、27 张轻体积公开表情差分 WebP（`RIFF/WEBP` 合法、零泄密、两段降级）及零外置资源的 Web Audio 5 类微音效，首页冷启动中位数保持 1.1s，`src/engine/` 与 `src/server/` 零改动且 14 项应红变异探针全部打红。但独立诊断、对比度实算与探针检出 3 项阻塞：客户端「悍跳 / 反水查杀」判定与 `PRD.md` / `src/engine/annotate.ts` 权威定义冲突（B1）、`pairThoughtForEntry` 与 `speechForThought` 未限定 `kind === 'speech'` 导致真实 `seq` 偏移下跨阶段错配内心 OS（B2）、以及白天主题下已出局卡片/席位芯片整块 `opacity` 导致对比度跌至 3.53–4.21:1（B3）。因此本次评审判定为 **`Changes requested`**。
