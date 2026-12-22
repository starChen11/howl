# REVIEW · RFC-012 · Round 1

> 评审时间：2026-11-19 · 被评审提交：`8648a7d feat(rfc-012): 整局入口、对局界面与无障碍/响应式`
> 评审方式：全新上下文的 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 结论：**Changes requested**

本轮按用户指定重点核对两件事，并把结果放在最前面：

1. **jsdom 组件测试与 Playwright 真浏览器两条路径，究竟哪些真的能打红、哪些是假绿。**
2. **AC-8 ~ AC-13 这些「只有真浏览器才能测」的条目，是否真的被验证过。**

简短回答：**两条路径都不是整体有牙。** jsdom 路径能对孤立组件的断点式回归打红（去掉
`aria-describedby`、去掉 `localStorage`、去掉焦点样式、把 `--muted` 改成低对比度都会红），
但它**从不渲染组装后的 `App`**，所以 TermHint 没接进界面、`boardAnnouncement` 没渲染、
发言提示被删掉这些集成缺陷全部是绿的。Playwright 路径里 AC-9 是唯一一条「真浏览器测试
确实能打红」的；AC-8 在加载屏上完成断言、AC-10 只比较状态条和计时器、AC-11 用
`box.focus()` 绕过 Tab 且没有投票、AC-12 / AC-13 根本没有 Playwright 用例。更严重的是
`pnpm test:e2e` 不会先构建，**改源码不重建也能绿**。AC-10 在真实页面里是实际失败：
390×700 下 footer（含输入区与新手提示）与状态条重叠 47.4px、把计时器整块 24px 盖住、
与当前发言席位重叠 42px；AC-11 的「发言 → 投票」在代码里没有投票入口，玩家的夜间动作
和投票由 AI 的 `decide` 代劳。

---

## 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `8648a7d` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
BUILD_EXIT=0

$ pnpm test
 Test Files  79 passed (79)
      Tests  671 passed (671)
   Duration  31.32s
FINAL_TEST_EXIT=0

$ pnpm exec vitest run --project unit --coverage
All files        |   96.46 |    92.85 |   97.38 |   96.96 |
COVERAGE_EXIT=0

$ pnpm test:e2e
Running 5 tests using 1 worker
  ✓  1 tests/e2e/game.spec.ts:12:3 › 整局界面 › 主路径：能开一局、看到状态条与席位、发言区可达 (398ms)
  ✓  2 tests/e2e/game.spec.ts:21:3 › 整局界面 › 360px 视口没有横向滚动 (271ms)
  ✓  3 tests/e2e/game.spec.ts:31:3 › 整局界面 › 1024px 视口采用桌面布局（席位在侧栏） (267ms)
  ✓  4 tests/e2e/game.spec.ts:45:3 › 整局界面 › 手机视口下输入区不遮挡状态条 (364ms)
  ✓  5 tests/e2e/game.spec.ts:60:3 › 整局界面 › 键盘：Tab 能到发言区，Enter 能提交 (347ms)
  5 passed (3.3s)
FINAL_E2E_EXIT=0
```

`pnpm test` 的 79 个文件包含 `tests/meta/*`（构建、五条命令、覆盖率门禁）；本轮最终重跑
为全绿。`pnpm test:e2e` 的 5/5 绿**不能**当作 AC-8 / AC-10 / AC-11 的证据，原因见 §2。

所有探针都从 `/tmp/howl-rfc012-probes/backup/` 的**文件备份**恢复，**未使用
`git checkout` / `git restore`**。探针后 `git diff --exit-code` 为空，工作树与 HEAD 一致；
没有 `git commit`。探针前六个文件的 SHA-256：

```text
748c0aac61f4f428d49e269cc7a95141174a9cb6437ed0cb5a04a4b172f3cff9  src/client/styles/global.css
c91fe39dd394b496045e423362559d7d9ea1311b7de1c4494f0948f6ace89731  src/client/components/SpeechInput.tsx
d3dabdfe6aa2b990ed6e5641b3bb1aa68773e2f9eef5dc092b054280f6039c74  src/client/components/TermHint.tsx
e163cc6b4fa3a1bea595305cd34a24f9715f5597ecae7a26d3e1c393a3e882db  src/client/components/OnboardingHints.tsx
35499acf8ff2cbbb43b5cde4004247d23478c74b4f177ea68c01a9b99cb6d36a  src/client/App.tsx
49601f826a543a2e9bad91ec3f198bef4fa564ea7c0abc2ad51d3f297e6c8017  src/client/game-state.ts
```

恢复后逐字相同；`src/client/components/StatusBar.tsx` 的探针也已按原样删除
（SHA-256 `1b1feb0e82013281424207b4ba7bb1467cedd4009daa3143dd3b622868920922`），
`git diff --exit-code` 为空。

---

## 1. 产品类型

`PRD.md` 的 **Product Type** 为 **game（主）+ web app（交付形态）**。本轮按 game 的
「玩家是否真的在玩、状态机是否与投影一致」和 web app 的「语义、键盘、响应式、对比度、
真实浏览器」检查；不适用 mobile app / library / CLI / service 的检查，跳过。

---

## 2. 先回答用户点的两件事

### 2.1 jsdom 组件测试：能打红，但只对「孤立组件」

用定向变异跑了 `tests/client/{components,a11y}.test.tsx`：

| 探针 | 注入的改动 | 结果 | 说明 |
|---|---|---|---|
| **J1** | `TermHint` 把 `aria-describedby={open ? id : undefined}` 改成 `undefined` | **1 failed / 10 passed**（`components.test.tsx:91`，`expected null to be '_r_0_'`） | 孤立组件的 aria 断言有牙 |
| **J2** | `OnboardingHints` 删掉 `localStorage.setItem(ONBOARDING_KEY, '1')` | **1 failed / 10 passed**（`:108`，`expected null to be '1'`） | 关闭后持久化有牙 |
| **J4** | `global.css` 删掉整个 `:focus-visible` 块 | **1 failed / 6 passed**（`a11y.test.tsx:53`，`expect(match).not.toBeNull()`） | AC-12 的静态扫描有牙 |
| **J5** | `--muted: #b8c4ce` 改成 `#5b6670` | **1 failed / 6 passed**（`a11y.test.tsx:83`，`muted on bg: 3.16 < 4.5`） | AC-13 的静态扫描有牙 |
| **J6** | `SpeechInput` 删掉 `input__hint` 整段与 `aria-describedby="speech-hint"` | **18 passed**（components + a11y 全绿） | **这是关键反例**：AC-4 的发言提示没有任何 jsdom 测试；删掉它不会红 |

J6 不是偶然：`tests/client/components.test.tsx:95-113` 标着「AC-4 / AC-5 · 新手提示」，
但渲染的是 `OnboardingHints`，不是 `SpeechInput`；「提示语不代填」没有渲染 textarea，
自然也没有断言它的 `value` 为空。`src/client/components/SpeechInput.tsx:40-44` 的
`可以说说：…` 是 AC-4 的实现，但没有任何测试引用它（`grep` 只命中实现文件）。

更重要的是，**所有 client 测试都不渲染 `App`**。因此下面这些集成缺陷在 jsdom 路径里
完全不可见：

- `TermHint` 在 `src/client/` 里只有定义，没有任何 `<TermHint>` 使用点；`App` 的
  `SpeechFeed` 把 AI 发言当纯文本渲染，术语不可能悬停/聚焦。
- `boardAnnouncement` 只在 `src/client/game-state.ts:87` 定义，`App` 没有 import；
  测试直接调用这个纯函数，所以「函数有值」不等于「读屏能听到」。
- `App` 的 `remaining` 是本地 `setInterval` 倒计时（`App.tsx:22,45-48`），没有消费
  `GET /timer`；`grep -rn "/api/games/.*timer\|setDraft" src/client` 无命中。

### 2.2 Playwright 真浏览器：只有 AC-9 是真锁；AC-8 / AC-10 / AC-11 是假绿

| 探针 | 注入的改动 | 定向 e2e | 结果 | 证明 |
|---|---|---|---|---|
| **E1a** | `.app` 加 `min-width: 500px`，**不重建** `dist`，跑 360px 用例 | `-g "360px"` | **1 passed** | 源码改了但 e2e 跑的是旧 bundle；`pnpm test:e2e` 不会先 `pnpm build` |
| **E1b** | 同上，先 `pnpm build` 再跑 | 同上 | **1 passed** | 重建后仍绿；页面在断言时还是加载屏 |
| **E2** | `@media (min-width: 1024px)` 改成 `1200px`，重建后跑 1024px 用例 | `-g "1024px"` | **1 failed**（`expected 1 to be >= 2`，`game.spec.ts:42`） | AC-9 的真浏览器锁确实能红 |
| **E3** | `.app__footer { position: fixed; inset: 0; z-index: 999; }`，重建后跑「不遮挡」用例 | `-g "不遮挡"` | **1 passed** | 输入区整屏盖住页面，测试仍绿——它只比较状态条与计时器 |
| **E4** | `SpeechInput` 的 textarea 加 `tabIndex={-1}`，重建后跑键盘用例 | `-g "键盘"` | **1 passed** | 测试用 `box.focus()`，没有按 Tab；Tab 可达性没有被锁 |
| **E5** | 删掉 `:focus-visible`，重建后跑全部 5 条 | 全部 | **5 passed** | 没有真浏览器焦点测试（jsdom 的静态测试会红，但它不在 e2e 里） |
| **E6** | `--muted: #5b6670`（对比度 3.16:1），重建后跑全部 5 条 | 全部 | **5 passed** | 没有真浏览器对比度测试 |

E1 的根因不是「重建没生效」，而是**断言在加载屏上完成**。在 360px 视口、重建后的页面
上，用 Chrome 直接观察：

```text
t=0ms    root.text="正在准备对局…"   .app=null    scrollWidth=360  clientWidth=360
t=100ms  root.text="Howl 天数 第 1 天 …" .app=500px  scrollWidth=500  clientWidth=360
```

`game.spec.ts:21-29` 在 `page.goto()` 后立即 `page.evaluate`，正好落在第一行：`#root` 还
只有「正在准备对局…」，没有 `.app`，`scrollWidth <= clientWidth` 必然成立。也就是说：

- 即使布局真的横向溢出（探针注入的 500px 就是实证），这条 AC-8 也会绿；
- 如果 `App` 白屏 / API 失败 / 主路径完全坏掉，这条 AC-8 同样会绿。

AC-8 的实现本身在渲染后是成立的：360px 下 `scrollWidth=360`、`overflow=0`（见
§3 的实时测量）。但**测试没有验证它**。

### 2.3 AC-8 ~ AC-13 的真浏览器验证结论

| AC | 真浏览器证据 | 结论 |
|---|---|---|
| **AC-8** 360px 无横向滚动 | `game.spec.ts:21` 存在，但在加载屏上断言；E1b 在 500px 溢出下仍绿 | **未真实验证**（实现本身渲染后 pass） |
| **AC-9** ≥1024px 桌面布局 | `game.spec.ts:31`；E2 把断点改成 1200px → 1 failed | **真实验证** |
| **AC-10** 手机输入不遮挡轮次/倒计时/当前发言 | `game.spec.ts:45` 只比较 `banner` 与 `timer`，两者本来就在同一块；E3 全屏 footer 仍绿 | **未验证，且真实 UI 失败**（见 §3 / §4） |
| **AC-11** 纯键盘「发言 → 投票」 | `game.spec.ts:60` 用 `box.focus()`，未按 Tab；E4 `tabIndex=-1` 仍绿；代码里没有投票入口 | **未验证，且功能不成立** |
| **AC-12** 焦点可见 | 只有 jsdom 的 CSS 文本扫描（`a11y.test.tsx:40-56`）；E5 删掉焦点样式后 5/5 e2e 仍绿 | **实现 pass，真浏览器未验证** |
| **AC-13** 对比度 AA | 只有 jsdom 的 CSS 变量计算（`a11y.test.tsx:58-87`）；E6 低对比度后 5/5 e2e 仍绿 | **实现 pass，真浏览器未验证** |

另外，`TEST-STRATEGY.md:337-342` 计划的是六个独立文件：`terms.spec.ts`、`onboarding.spec.ts`、
`order.spec.ts`、`responsive.spec.ts`、`keyboard.spec.ts`、`a11y.spec.ts`。仓库里
`tests/e2e/` 只有 `game.spec.ts`，这六个文件**一个都不存在**。这不是「文件名不同」：
每个文件对应的一组 AC 也没有在 `game.spec.ts` 里得到等价覆盖（见 §6）。

---

## 3. 验收标准逐条

| AC | 判定 | 一手证据 / 说明 |
|---|---|---|
| 1 页面三块区域，阶段与天数正确 | **PASS（证据 PARTIAL）** | `App.tsx:93-109` 有 `StatusBar` / `main` / `footer`；`StatusBar` 显示 `第 N 天` 与 `轮流发言`。jsdom 的 `components.test.tsx:20-28` 用手喂 props 验证值；e2e `game.spec.ts:12-18` 只验证 heading 存在，**没有断言天数/阶段的值**。 |
| 2 术语可悬停/聚焦查看 | **FAIL** | `src/client/` 只有 `TermHint.tsx` 定义，`grep -rn "<TermHint" src` 无使用点。实时页面里 0 个 `.term__trigger`；在真实输入中提交含「刀 / 验 / 放逐」的发言后，`SpeechFeed` 显示纯文本，`.term__trigger=0`、`[role="tooltip"]=0`（§4 P-LIVE）。组件测试只渲染 `knife` + 点击，不覆盖悬停/聚焦，也不覆盖集成。 |
| 3 术语来自 `terms.ts`，扫描 `src/client/` | **FAIL** | 现有 `tests/security/no-hardcoded-terms.test.ts` 只扫 `ROLE_LABELS`（身份名），不扫 `TERMS` 的 8 个标签。把 `["刀","验","放逐","悍跳","自曝","屠边","屠城","垫飞"]` 全部加进 `StatusBar.tsx` 后，该测试仍 **2/2 passed**（§4 P-AC3）。仓库没有任何测试能证明 AC-3。 |
| 4 玩家轮次显示引导提示、不代填 | **PARTIAL** | `SpeechInput.tsx:40-44` 有 `input__hint`，且只在 `myTurn` 时渲染（`App.tsx:107`），实现层面成立。但 J6 删掉整段提示后 client 测试仍 **18/18 绿**；`components.test.tsx:95-113` 的「AC-4」实际测的是 `OnboardingHints`，没有 `SpeechInput`、没有 textarea 的值为空断言。 |
| 5 引导可关闭，刷新后不再出现 | **PASS（证据 PARTIAL）** | `OnboardingHints.tsx:31-41` 写 `localStorage`；J2 删掉写标记会红。测试是 unmount + remount，不是真正的页面刷新；`localStorage` 是同一机制，实际刷新大概率成立，但没有 e2e 覆盖。另：§2.2 要求三件套「互不依赖，可分别关闭」，实现只有一个「知道了，不再提示」按钮，三件一起消失；这是未记录在 §8.2 的偏离。 |
| 6 三项发言状态与实际一致 | **FAIL** | 单日路径成立；**跨天失败**。`spokenSeats`（`game-state.ts:27-32`）读取全部 `publicEvents`，不按最近 `DAY_STARTED` 过滤。用「第 1 天 1/2/3 都发过言 + 第 2 天刚开始」的投影调用：`speakingSeat=null`，`buildBoard` 显示 1、3 都是 `hasSpoken:true`（§4 P-MULTIDAY）。真实第 2 天会显示「没有当前发言者 + 所有存活席位已发言」。 |
| 7 当前发言者由事件流推导 | **FAIL** | 纯函数用例（`game-state.test.ts:55-80`）只覆盖一天；`speakingSeat` 同样被上一日的 `SPEECH` 污染，跨天返回 `null`。`App` 的 `myTurn`（`App.tsx:72`）直接依赖它，第 2 天玩家不会再被提示输入。没有渲染 `App` 的测试，「界面显示与事件流一致」没有被证明。 |
| 8 360px 无横向滚动 | **PARTIAL（实现 PASS / 测试 FAIL）** | 真实渲染后 360px：`scrollWidth=360`、`overflow=0`（§4 P-RESP）。但 `game.spec.ts:21` 在加载屏上断言；E1b 在 `.app{min-width:500px}` 下仍绿（§2.2）。 |
| 9 ≥1024px 桌面布局 | **PASS** | 真实渲染 1024px：`.app__main` 为 `280px 708px`；1100px 为 `280px 784px`。E2 把断点改成 1200px 后 1024px 用例 1 failed。测试只断言「至少两列」，没有断言第一列是席位侧栏；这是弱断言，但不是假绿。 |
| 10 手机输入不遮挡轮次/倒计时/当前发言 | **FAIL** | 390×700、输入可见（玩家 1 号是第一位发言者）时：`header=12–162`、`timer=126–150`、`.app__footer=114.6–700`、`.seat--speaking=261.8–303.8`；footer 与 header 重叠 **47.4px**、把 timer **24px 全部盖住**、与当前发言席位重叠 **42px**（§4 P-GEOMETRY）。根因是 `.app__footer` 的 `position: sticky; bottom: 0`（`global.css:203-211`）加上 footer 里同时放输入框和新手提示，footer 高 585px，sticky 把它顶到页面上方。e2e 只比较 `banner` 与 `timer`，不涉及 `.input` / `.app__footer`；E3 全屏 footer 仍绿。 |
| 11 全部交互键盘 + 纯键盘「发言 → 投票」 | **FAIL** | 发言 textarea 在真实 Tab 顺序里可达（2 次 Tab，outline 3px），但：① `game.spec.ts:68` 用 `box.focus()`，不是 Tab；E4 加 `tabIndex={-1}` 后仍绿。② **没有投票 UI，也没有玩家投票的输入路径**：`orchestrator.ts:181-184` 只对 `DAY_SPEECH` 调 `playerAction`；`DAY_VOTE` 与所有夜间阶段都走 `decide`。探针 seed 3、playerSeat 1（狼）记录到 `decide({seat:1, phase:'NIGHT_WOLF_CHAT'})`（§4 P-PLAYERACTION），即玩家的狼人夜聊/刀人由 AI 代打。RFC §8.6 把「投票 UI」推给 RFC-013，但 RFC-013 是事件面板/观战/真相视图，没有投票；PRD FR-6 要求玩家与 AI 同时投票。 |
| 12 焦点可见 | **PARTIAL（实现 PASS / 测试静态）** | 真实 Chrome 按 Tab：textarea/button 的 `outline: solid 3px rgb(124,196,255)`（§4 P-FOCUS）；`global.css:286-289` 的 `:focus-visible` 有效。AC 文字允许「扫描 CSS」，jsdom 的 J4 也有牙；但 TEST-STRATEGY 计划的 `a11y.spec.ts` 不存在，E5 删掉焦点样式后 5/5 e2e 仍绿。没有真浏览器的焦点回归锁。 |
| 13 对比度 WCAG AA | **PARTIAL（实现 PASS / 测试静态）** | 实测调色板：`text` 13.28–16.91、`muted` 8.19–10.42、`accent` 7.75–9.87、`danger` 7.26–9.24、disabled 5.77；正文/次要文字都 ≥4.5。J5 把 `--muted` 改低会红。但测试只算 `--text` / `--muted` 对三个背景，不测 `accent` / `danger` / disabled / 实际合成背景；没有真浏览器计算样式断言；E6 低对比度后 5/5 e2e 仍绿。 |
| 14 倒计时/阵营/存活有文字 | **PARTIAL** | 倒计时 `countdownText`、席位「正在发言/已发言/已出局」有文字；`a11y.test.tsx:89-106` 只测这些。**阵营没有任何文字表达**：`StatusBar` 没有阵营，`boardAnnouncement` 也不含阵营，`OnboardingHints` 只显示原始 role id（`wolf`）。E2E 在 `DAY_SPEECH` 之外还会显示原始阶段串 `NIGHT` / `DAY_VOTE`（`StatusBar.tsx:38-46`），也未本地化。 |
| 15 屏幕阅读器读出身份/阶段/轮到谁 | **FAIL** | `boardAnnouncement`（`game-state.ts:87-93`）只在测试里被调用，`App` 没有渲染它。真实 `ariaSnapshot` 里有 banner 的「轮次 1 号发言」和 timer，但身份只出现在 `complementary` 的 `你的身份是 wolf`；点「知道了，不再提示」后 `你的身份` 与 `wolf` 都从 DOM/可访问树消失（§4 P-LIVE）。没有一条可访问名称同时含「身份 + 阶段 + 轮到谁」。RFC §8.4 把「`boardAnnouncement` 可访问名称 … PASS」当作证据，这是纯函数自证，不是界面证据。 |
| 15（整局入口） | **PARTIAL / 有阻塞缺陷** | `GameLoop` + `POST /play` + `src/server/index.ts` 的装配存在；`tests/server/game-loop.test.ts:24-90` 能跑到 `FINISHED`。但：① `runGame` 不看传入的 `gameId`，直接取 `session.gameIds[last]`（`orchestrator.ts:146-147`）；探针创建 A、B 两局后请求推进 A，实际推进的是 B（`advancedGame=B`、A 仍 1 条事件、B 2 条，§4 P-MULTIGAME）。② 只对 `DAY_SPEECH` 接输入通道，玩家夜间动作与投票由 AI 代打（见 AC-11）。③ 测试的 seed `20261117` 玩家 1 号是预言家，脚本 AI 会替玩家完成查验；`game-loop.test.ts` 没有断言玩家夜间输入被使用，所以「完整局」是 AI 替玩家打的。 |
| 16 入口与 `POST /actions` 不双写 | **PASS（行为），但证据引用不实** | `tests/server/channels.test.ts:637-805` 是真实 `buildApp` + `POST /actions` + `runGame` 的端到端用例，断言最终无 `REJECTED` 且该席位只有一条 `SPEECH`；Round 10 已用 M-R10-1/2/3 验证有牙。RFC §8.4 写「整局用例断言无 `REJECTED`」，但 `tests/server/game-loop.test.ts` 并没有这个断言；引用应改为 `channels.test.ts`。这不是行为缺陷，是文档错误。 |

### 3.1 功能追溯（FEATURES 在 RFC 之上）

- **F24（Must）AC-1「身份卡有技能与目标说明」未实现。** `src/client/components/IdCard.tsx`
  不存在（RFC-011 D-5 把身份卡顺延给 RFC-012；C-99 仍 Open）。`OnboardingHints` 显示
  `你的身份是 wolf。先听一两轮，再决定信谁。`——原始 role id，没有技能、没有剩余次数，
  也没有狼队友/查验史/药水/开枪条件。F21（Must）的「只显示自己的身份与技能结果」同样
  没有界面落点。这违反 UI-2（身份名只能来自 `terms.ts`；`ROLE_LABELS` 在 `src/client`
  中零使用）。
- **F24 AC-5「文案不出现未定义术语」**：`NIGHT`、`DAY_VOTE`、`wolf` 都是未本地化的内部
  id，不是中文术语。
- **F30 AC-3「对比度」** 的实现值通过，但测试只覆盖两个颜色变量（见 AC-13）。
- **F40 AC-3「手机端输入框不遮挡轮次与倒计时」**：真实失败（见 AC-10）。
- **F26 AC-2「与实际状态机一致」**：跨天失败（见 AC-6/7）。
- **F21 / F22 AC-3（超时自动提交已输入内容）**：真实失败（见 §4 P-TIMEOUT）。

---

## 4. 变异与行为探针

除 §2 的 J1/J2/J4/J5/J6 与 E1–E6 外，本轮还做了以下真实浏览器 / 进程探针。

| 探针 | 方法 | 结果 | 证明 |
|---|---|---|---|
| **P-RESP** | Chrome（`channel:'chrome'`）打开 `/?seed=13`，等 `.seats` 渲染，360 / 390 / 1024 / 1100 四档测量 | 360：`scrollWidth=360`、`mainCols=336px`、`seatCols` 三列；1024：`mainCols=280px 708px`、`seatCols=256px` | AC-8 / AC-9 的**实现**在渲染后成立；但 360px 的席位是 **3 列 × 3 行**，不是 RFC §2.4 的「两行网格」 |
| **P-GEOMETRY** | 390×700、玩家 1 号轮次、输入框可见；`window.scrollTo(0,0)` 后测量 | `header 12–162`、`timer 126–150`、`footer 114.6–700`、`.input 114.6–378`、`.seat--speaking 261.8–303.8`；overlap header **47.4** / timer **24** / speaking **42**；等待期间页面被滚到 `scrollY=167` | AC-10 真实失败；footer 的 sticky + 新手提示高度是原因；`SpeechFeed` 的 `scrollIntoView` 还会把页面滚走 |
| **P-LIVE** | 在真实输入框输入「我觉得 2 号像狼，刀口在 3 号，验一下放逐。」并 Enter；读取 feed 与 aria snapshot；点关闭新手提示后再读 | feed 含「刀口」，`.term__trigger=0`、`[role="tooltip"]=0`；announcement 文本 `你是 …` 不存在；身份只在 `你的身份是 wolf`；关闭后 `你的身份`/`wolf` 都消失 | AC-2 / AC-15 失败；身份卡缺失 |
| **P-FOCUS** | 真实 Chrome 只用 Tab（从 body 起） | 第 1 个焦点是发言流 `<ol>`，第 2 个是 textarea；textarea / button 的 `outline: solid 3px rgb(124,196,255)` | 实现的 Tab 与焦点样式**成立**；但 e2e 不用 Tab，E4 证明测试无牙 |
| **P-MULTIDAY** | 用 `tsx` 直接调用 `speakingSeat` / `buildBoard`：第 1 天 1/2/3 都发言，随后 `DAY_STARTED`（第 2 天，`speechStartSeat=1`），`alive=[1,3]` | `speakingSeat=null`；`buildBoard` 的 1、3 都是 `hasSpoken:true`；`boardAnnouncement` 不含「轮到」 | AC-6 / AC-7 跨天失败；现有测试只覆盖一天 |
| **P-MULTIGAME** | 同一 session 创建 A、B 两局；`runGame` 传入 A 的 input，`maxSteps:1` | `requestedGame=A`、`lastSessionGame=B`、`advancedGame=B`；`aEvents=1`、`bEvents=2` | `/play` 可以推进错误的局；多局 session 下 `/play A` 启动的循环会推进 B |
| **P-PLAYERACTION** | seed 3、playerSeat 1（狼），`runGame` 注入记录 `decide` 的桩，`maxSteps:1` | `calls=[{seat:1, phase:'NIGHT_WOLF_CHAT'}]` | 玩家的夜间动作由 AI 的 `decide` 代打；AC-11 的「投票」也没有输入路径 |
| **P-TIMEOUT** | 真实 Chrome 在玩家轮输入 17 个字，等待 62 秒（服务端 `SPEECH_TIMEOUT_MS=60s`） | 输入框消失、timer 变「时间到」；事件流只有 `SPEECH_SKIPPED{seat:1}`；输入文本不在事件里（`TYPED_PRESENT_IN_EVENTS=false`） | **UI-4 / F22 AC-3 违反**：超时不提交已输入内容，静默丢弃；客户端从未调用 `/api/games/:id/input`（`grep src/client` 无命中），服务端草稿始终是空串 |
| **P-AC3** | 把 8 个术语标签加进 `StatusBar.tsx`，跑 `tests/security/no-hardcoded-terms.test.ts` | **2 passed** | 现有扫描只查身份名，AC-3 的「扫描 `src/client/` 术语字面量」不存在 |
| **P-FEED** | 真实页面等待一段 AI 发言完成 | feed 末尾同一条 9 号发言出现两次；`App.tsx:52-64` 把 committed `SPEECH` 与 `stream.phase==='done'` 的 live 行直接拼接，没有按 seq 去重 | 发言流重复行（非阻塞，但可见） |

### 4.1 其他直接观察

- `App` 每秒 `refresh()` 全量 `GET /api/games/:id`（`App.tsx:38`），同时开着 SSE；每个请求
  都重新 `project()` 折叠全部事件。对一局数百事件、9 席位来说不是正确性错误，但是不必要
  的轮询，且随局长度线性/平方增长。
- `remaining` 从挂载起固定减到 0（`App.tsx:22,45-48`），不随玩家轮次重置，也不读
  `GET /timer`。第一次玩家轮恰好接近 60 秒是对的；第二次玩家轮（或 AI 发言较慢时）会
  显示 0 / 时间到，而服务端仍在计时。这与 RFC-011 AC-13 的「倒计时以服务端为准」冲突。
- `SpeechFeed` 的 `scrollIntoView`（`SpeechFeed.tsx:20-31`）作用在 `<ol>` 之外的 end 元素上，
  会把整个页面滚下去；P-GEOMETRY 在输入出现后观察到 `scrollY=167`，状态条/计时器被滚出
  视口。这也属于 AC-10 的「倒计时必须可见」失败。
- `C-99`（身份卡顺延到 RFC-012 但没有承接）仍然 Open；本轮实现没有关闭它。

---

## 5. 五个维度

### 5.1 RFC ADHERENCE — **FAIL**

不重复 §3 的逐条表，概括：

- **实现与 AC 对齐的**：AC-1（结构）、AC-5（持久化）、AC-9、AC-12 的样式、AC-13 的调色板、
  AC-16 的单写者行为。
- **不成立的**：AC-2、AC-3、AC-6、AC-7、AC-10、AC-11、AC-14（阵营）、AC-15（读屏）。
- **部分成立**：AC-4（实现有、测试无）、AC-8（实现有、测试假绿）、AC-12/13（实现有、
  真浏览器无）、AC-15 整局入口（能到 FINISHED，但玩家只发言，夜间/投票 AI 代打；多局
  session 会推进错误的局）。
- **未记录偏离**：`OnboardingHints` 三件套合并且只有一个关闭按钮（RFC §2.2 要求三件
  互不依赖、可分别关闭）；移动端席位是 3 列 × 3 行而非「两行网格」；本地倒计时取代
  `/timer`；`runGame` 的 `gameId` 参数被忽略。

### 5.2 RULES COMPLIANCE — **FAIL**

- **UI-1**：通过。`App` 只消费 `project()` 的 `view`（`App.tsx:27,50`）；没有直接序列化完整状态。
- **UI-2**：**违反**。`OnboardingHints.tsx:26` 直接渲染 `role`（`wolf` / `seer` 等原始 id）；
  `src/client` 对 `ROLE_LABELS` 零引用；术语也没有从 `TERMS` 渲染到界面。
- **UI-3**：基本通过。`use-stream` 逐字累加，`SpeechFeed` 渲染 `stream.text`；但 committed
  与 live 的重复行是 UI-1 数据拼接问题，不是流式本身。
- **UI-4**：**违反**。P-TIMEOUT 实测超时丢弃输入并产出 `SPEECH_SKIPPED`；客户端从不
  调用 `/api/games/:id/input`，服务端 `HttpInputChannel` 的 `draft` 永远收不到。
- **A11Y-1**：部分。发言输入键盘可达（真实 Tab 2 次到 textarea），但 AC-11 要求的
  「发言 → 投票」没有投票侧；席位按钮在 `App` 里因 `onSelect` 未传而全部 `disabled`。
- **A11Y-2**：通过。`:focus-visible` 3px outline 在 Chrome 生效；`outline: none` 不存在。
- **A11Y-3**：部分。倒计时与存活有文字；阵营没有文字表达；`NIGHT` / `DAY_VOTE` 未本地化。
- **A11Y-4**：基本通过。`main` / `ul` / `ol` / `button` 语义存在；但 `SeatGrid` 的
  `aria-pressed={seat.speaking}` 把「状态」说成「按下」，且按钮全部 disabled，语义不准确。
- **SEC-4**：通过（服务端 300 字校验）。但客户端没有草稿同步，导致 UI-4 的另一半失效。
- **SEC-5 / ARCH-9**：通过（投影渲染、客户端不推进状态机）；`remaining` 是显示层本地
  计时，不是权威对局状态，但它没有从服务端投影/计时器派生，仍是第二个时间来源。
- **TEST-1 / TEST-6**：**不通过**。TEST-STRATEGY 计划的六个 e2e 文件缺失；AC-8/10/11
  是假绿；jsdom 不渲染 `App`；`pnpm test:e2e` 不构建。
- **DOC-1**：**不通过**。RFC §8.2 的表格首行是 `| # | 决定 | 为什么 |` 后接一个以
  `` ` `` 开头的残行；§8.4 有两条编号 15 和一条 16；§8.4 的多条 PASS 与实测不符
  （AC-2/3/4/6/7/10/11/15）。`TEST-STRATEGY.md:337-342` 仍全部 `proposed`；README 仍写
  「7 Reviewed / 0 Changes requested / 8 Not started」，与实际状态不一致。

### 5.3 SECURITY — **PASS（有非阻塞建议）**

- 客户端只拿 `project()` 的输出；`GET /api/games/:id` 的观察者是 `record.playerSeat`，
  没有把完整 `GameState` 或 `server` 事件发给浏览器。
- `POST /actions` 校验席位（403）与发言长度（400）；`/input` 也校验 300 字（RFC-011 已修）。
- React 文本插值，无 `dangerouslySetInnerHTML`；`localStorage` 只存 onboarding 标记。
- 非阻塞：`POST /play` 没有频率限制，任何会话可以反复创建/启动多局；`console.error` 在
  失败时打印错误对象（未见密钥，但错误文本是否脱敏应继续由 SEC-7 约束）。
- 非阻塞：`main.tsx` 的 `boot()` 失败没有错误分支，页面会停在「正在准备对局…」；
  这不是泄漏，但会让用户无法判断是网络还是服务端问题。

### 5.4 PERFORMANCE — **NEEDS WORK**

- 每秒全量 `GET /api/games/:id` + `project()` 重放全部事件（`App.tsx:38`），与 SSE 并存；
  长局下是无意义的重复计算。建议状态变化走 SSE，投影只在初始/重连时拉。
- `GET /api/games/:id/timer` 已存在（`routes/games.ts:148`）但客户端不用，反而本地
  `setInterval` 递减；既浪费了服务端权威，也产生漂移。
- `SpeechFeed` 每次行数变化都 `scrollIntoView`，会把页面滚走并触发布局；建议只改
  `container.scrollTop`，且只在用户位于底部时。
- `runGame` 的 `maxSteps=500` 没有让出事件循环（每步都有 await，问题不大）；`decide`
  每次新建 OpenAI client 属于生产侧（RFC-012 之外），不计入本轮。

### 5.5 MAINTAINABILITY — **NEEDS WORK**

- **死代码**：`TermHint` 与 `boardAnnouncement` 只被测试引用，没有任何生产调用者；这是
  AC-2/AC-15 失败的根因，也是「测试绿但功能不在」的教科书案例。
- **没有 `App` 集成测试**：`tests/client/` 全部是组件/纯函数级。缺少一个用假 `ApiClient`
  渲染 `App` 的测试，导致 TermHint、announcement、发言提示、跨天推导这些集成缺陷
  都不可见。
- **重复的 live 行**：`App.tsx:52-64` 把 committed 与 live 直接拼接；应在 committed
  中出现同 seq 时去掉 live。
- **本地计时**：`remaining` 与 `view` 无关联；建议改成服务端 timer 的派生值或删除。
- **阶段/角色文案**：`StatusBar` 对非 `DAY_SPEECH` 直接渲染枚举；`OnboardingHints` 渲染
  原始 role id；应统一走 `terms.ts` / 中文映射。
- **文档与测试计划**：RFC §8.4 的 PASS 表需要按实际证据重写；TEST-STRATEGY 的
  `Exists?` 与 e2e 文件名单需要回填；README 状态需要更新；M-3（VoiceOver 实听）与
  M-6（移动端真机）没有记录在 `## Implementation Notes`，按 TEST-STRATEGY 的要求等于
  没做。

---

## 6. 测试计划与证据链

`TEST-STRATEGY.md:332-345` 的计划 vs 仓库实际：

| 计划 | 实际 | 判定 |
|---|---|---|
| `tests/e2e/terms.spec.ts`（悬停 + 键盘聚焦 + 扫描 `src/client` 无术语字面量） | 不存在；只有 `components.test.tsx:77-93` 的 `knife` + 点击 | **缺失** |
| `tests/e2e/onboarding.spec.ts`（不代填 + 关闭后刷新） | 不存在；`components.test.tsx:95-113` 是 `OnboardingHints` 的 unmount/remount，不是输入框，也不是刷新 | **缺失 / 错位** |
| `tests/e2e/order.spec.ts`（三项状态 + 预置事件流） | 不存在；`game-state.test.ts` 只测一天 | **缺失** |
| `tests/e2e/responsive.spec.ts`（360 无横滚 / 1024 侧栏 / 几何不重叠） | 只有 `game.spec.ts` 的三条，且 360 在加载屏、几何只比 banner/timer | **假绿** |
| `tests/e2e/keyboard.spec.ts`（纯键盘「发言 → 投票」） | 只有 `game.spec.ts:60`，`.focus()` + Enter，无 Tab、无投票 | **假绿 / 功能未实现** |
| `tests/e2e/a11y.spec.ts`（outline / 对比度 / 文字表达） | 不存在；只有 `tests/client/a11y.test.tsx` 的 CSS 文本扫描 | **缺失** |
| `tests/client/id-card.test.tsx`（RFC-011 顺延） | 不存在；没有 `IdCard.tsx` | **缺失（C-99）** |
| `## Implementation Notes` 的手工检查（VoiceOver、真机） | §8.6 只有「已知缺口」，没有 M-3 / M-6 结果 | **未记录** |

`pnpm test:e2e` 的流程问题也属于证据链：

- `scripts/test-e2e.mjs` 只转交 Playwright，不执行 `pnpm build`；`scripts/e2e-server.ts`
  只在 `dist/client` 存在时托管静态资源。干净检出后直接跑 `pnpm test:e2e` 会 404；
  改了源码不重建则跑旧 bundle（E1a 实证）。
- `playwright.config.ts` 的 `webServer.command` 用 `tsx` 跑一个**独立装配**的
  `scripts/e2e-server.ts`，不是 `src/server/index.ts`。因此「生产入口启动整局循环」
  这个 AC 没有被 e2e 真正覆盖；`tests/meta/commands.test.ts` 只对生产入口做健康检查。
- `reuseExistingServer: !process.env.CI` 在本地会复用 4180 上的旧进程；如果上一次 e2e
  的 webServer 没有退出（或手工起过），测试可能打到旧代码。本轮用 `E2E_PORT=4181` 规避，
  但配置本身没有防止这一点。

---

## 7. 结论

**Overall Risk Level: High。**

这不是「实现基本完成、补几个测试」的状态：多条 Must 级验收标准在真实界面里不成立
（AC-2/3/6/7/10/11/14/15），其中 AC-10 是移动端实际遮挡计时器与当前发言，AC-11 是
「发言 → 投票」根本不存在，UI-4 是超时静默丢弃玩家输入。两条测试路径的绿灯很大程度上
来自「测试没有打到真实界面」：jsdom 不渲染 `App`，Playwright 的 AC-8 在加载屏上断言、
AC-10 比较错了元素、AC-11 用程序聚焦绕过 Tab；AC-12/13 只有 CSS 文本扫描。唯一在
真浏览器里能打红的 AC-9 说明 Playwright 本身可用，问题不在工具，在用例设计。

**Blocking Issues（必须修复后才能合并）**

1. **B-1 · AC-2 / AC-3 / UI-2**：把 `TermHint` 接进发言流（或明确的术语出现位置），
   覆盖全部 8 个术语的悬停 + 键盘聚焦；新增扫描 `src/client/` 术语字面量的测试。
   当前实时页面 0 个 trigger、0 个 tooltip，提交含术语的发言后仍是纯文本。
2. **B-2 · AC-10 / F40 AC-3**：修复移动端 footer 遮挡。把新手提示移出 sticky footer
   或让 footer 只 sticky 输入框；同时修 `SpeechFeed.scrollIntoView` 导致页面滚走。
   补真实几何断言：`input` / `footer` 与 `banner`、`timer`、`.seat--speaking` 都不重叠。
   当前 390×700 下重叠 47.4 / 24 / 42px；E3 全屏 footer 仍绿。
3. **B-3 · AC-11 / PRD FR-6**：补玩家投票（以及夜间目标选择，若本 RFC 承接）的输入
   路径与 UI；至少让 `runGame` 在 `DAY_VOTE` 对玩家席位走 `InputChannel`。补一条真正
   「Tab → 输入 → Enter → 投票」的 Playwright 用例；当前 E4 证明 `tabIndex=-1` 也能绿，
   且 `playerAction` 只覆盖 `DAY_SPEECH`。
4. **B-4 · UI-4 / F22 AC-3**：客户端把 textarea 内容同步到新的 `/input` 端点（防抖），
   或让客户端在倒计时归零时主动 `POST /actions` 提交当前文本；补 60 秒真实/虚拟时钟
   用例。当前 P-TIMEOUT 实测输入文本被丢弃并记成 `SPEECH_SKIPPED`。
5. **B-5 · AC-15（读屏）/ F21 / F24**：把身份卡/公告真正渲染出来（`boardAnnouncement`
   或等价 live region），用 `ROLE_LABELS` 中文化身份，显示技能/目标/剩余次数；关闭新手
   提示后身份仍要可读。当前 `boardAnnouncement` 是死代码，身份在关闭后消失。
6. **B-6 · AC-6 / AC-7**：`spokenSeats` 只统计最近一次 `DAY_STARTED` 之后的发言；
   补跨天纯函数用例与一条渲染 `App` 的用例，断言第 2 天的当前发言者/已发言/已出局。
   当前第 2 天 `speakingSeat=null`、所有存活席位「已发言」。
7. **B-7 · AC-15 整局入口**：`runGame` 必须推进传入的 `gameId`（例如把 `gameId` 放进
   `OrchestratorDeps`），不能取 `session.gameIds[last]`；补 A/B 两局同 session 的用例。
   当前 `/play A` 会推进 B，多局 session 下会等错通道。
8. **B-8 · TEST-1 / TEST-6 证据链**：`pnpm test:e2e` 先构建（或把 `dist` 缺失作为明确
   失败）；AC-8 在断言前等待 `席位` heading 渲染；AC-10 改为真实的 footer/input 几何；
   AC-11 用 Tab 并包含投票；补 `terms/onboarding/order/responsive/keyboard/a11y`
   六个 spec 或明确记录合并后的等价覆盖。当前六个计划文件全部不存在。

**Improvement Suggestions（非阻塞）**

1. 去重 `App.tsx:52-64` 的 live 行与 committed `SPEECH`（按 seq），P-FEED 可见重复。
2. `SpeechFeed` 只改 `container.scrollTop`，不要 `scrollIntoView` 整个页面。
3. `remaining` 改为服务端 `/timer` 的派生值（或删掉本地倒计时），按玩家轮次重置。
4. `StatusBar` 的 `NIGHT` / `DAY_VOTE` 本地化；`OnboardingHints` 用 `ROLE_LABELS`，
   显示技能、剩余次数；三件套提供独立关闭。
5. `SeatGrid` 的席位改用非交互列表 + 明确状态文本，避免「disabled button + aria-pressed」
   把状态说成开关。
6. 移动端席位从 3 列改为 RFC 的「两行」网格；360px 下 9 席 3 行不是规格。
7. `runGame` 的 mode / persona / seq：生产入口把 `CreateGameBody.mode` 传给 decider；
   `seq: () => 0` 和未注入 `DecisionLog` 会让 AI 决策元数据与去重失去意义。
8. `App` 的 1 秒全量轮询改为 SSE 驱动 + 初始拉取；`GET /timer` 只在需要时拉。
9. RFC §8.2 的残行、§8.4 的两条 AC-15 / 一条 AC-16、以及不实的 PASS 逐条修正；
   TEST-STRATEGY 的 `Exists?` 回填；README 状态行同步。
10. 记录 M-3（VoiceOver 实听）与 M-6（移动端真机）的结果；当前 Implementation Notes 没有。

**状态**：RFC-012 → **`Changes requested`**。

本轮没有 `git commit`。所有探针源码已从 `/tmp/howl-rfc012-probes/backup/` 的文件备份恢复
（**未用 `git checkout` / `git restore`**），六个文件 SHA-256 与探针前一致；
`src/client/components/StatusBar.tsx` 的临时探针已删除；`git diff --exit-code` 为空；
临时探针脚本已删除；最终 `pnpm test` 79 files / 671 tests、`pnpm test:e2e` 5/5 绿。

**Non-blocking**：AC-1 的 e2e 只验 heading、不验天数/阶段值；AC-5 用 remount 代替刷新；
AC-12/13 只有 CSS 文本扫描；`pnpm test:e2e` 不构建；`runGame` 的 mode/seq；本地倒计时；
重复 feed 行；页面自动滚走；`README` / `TEST-STRATEGY` / RFC §8.2/§8.4 文档漂移；
M-3 / M-6 手工检查未记录。

---

## Round 2 -- 2026-11-19

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 被评审提交：`3c26a27 fix(rfc-012): 真浏览器几何/焦点/对比度、投票与术语接线（Round 1）`。
> 评审开始时 HEAD `3c26a27`，工作树 clean。结论：**Changes requested**。
>
> 用户本轮点名的 C-116 ~ C-123 与 `RFCS.md` §8.41 的 C-116 ~ C-123 **编号不同**。本文按内容
> 复核，编号对应如下，避免下一轮看错行：
>
> | 用户消息 | 实际内容 | `RFCS.md` §8.41 |
> |---|---|---|
> | C-116 | e2e 等 `.app` 挂载后再量宽度 | C-123 第 ① 项 |
> | C-117 | 三段式 grid / 不重叠 / `elementFromPoint` | C-118 |
> | C-118 | `VoteInput` + `playerAction` 投票分支 + Enter | C-119 |
> | C-119 | e2e 焦点与对比度 | C-123 第 ②③ 项 |
> | C-120 | `TermHint` 接入 + `TERMS` 静态扫描 | C-116 |
> | C-121 | `spokenSeats` 只算最近 `DAY_STARTED` | C-117 |
> | C-122 | `onDraft` → `POST /input` | C-120 |
> | C-123 | `IdCard` / `boardAnnouncement` / `runGame(gameId)` | C-121 + C-122 |

---

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `3c26a27` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
BUILD_EXIT=0

$ pnpm test
 Test Files  79 passed (79)
      Tests  674 passed (674)
    Duration  32.97s
TEST_EXIT=0

$ pnpm test:e2e
Running 7 tests using 1 worker
  ✓ 1 tests/e2e/game.spec.ts:12:3 › 主路径：能开一局、看到状态条与席位、发言区可达 (642ms)
  ✓ 2 tests/e2e/game.spec.ts:22:3 › 360px 视口没有横向滚动 (718ms)
  ✓ 3 tests/e2e/game.spec.ts:35:3 › 1024px 视口用桌面布局（席位在侧栏） (665ms)
  ✓ 4 tests/e2e/game.spec.ts:49:3 › 手机视口下输入区不遮挡状态条 (288ms)
  ✓ 5 tests/e2e/game.spec.ts:96:3 › 焦点可见：Tab 之后焦点元素有可见 outline (244ms)
  ✓ 6 tests/e2e/game.spec.ts:114:3 › 对比度：正文与次要文字达到 AA (297ms)
  ✓ 7 tests/e2e/game.spec.ts:155:3 › 键盘：Tab 能到发言区，Enter 能提交 (307ms)
  7 passed (4.8s)
E2E_EXIT=0
```

探针从 `/tmp/howl-rfc012-r2-probes/backup/` 的**文件备份**恢复（**未使用
`git checkout` / `git restore`**）；10 个源码文件 SHA-256 与探针前一致，`git status --porcelain`
为空；没有 `git commit`。恢复后最后一次全量重跑同为 79 files / 674 tests、7/7 e2e 全绿。

**探针文件 SHA-256（恢复后）**

```text
801f88ca459eaea1545c835448579bd300a84120cb2e471881a188f60e634786  src/client/styles/global.css
ad56b7504a2504376e73d8534606a3d4f4625e196154700ada056c1468a8a283  src/client/App.tsx
eb1dbebadd2590475993d8667c53ea9fc6c30a4ae8b6590dfac6d174f42b0d62  src/client/game-state.ts
9b27d20cc94937a98afb0bfc1e5cca4b9701f7eec3326f811a12fd5aa61a40b1  src/client/components/SpeechInput.tsx
10df1394944a0568dc4fff602563ff595f665fb5caf924b92fadafd1c4a758ac  src/client/components/VoteInput.tsx
6801e9e91c9ba74a47d3ba9ae784d43c2069caac83e44a563c29e04268bef531  src/client/components/IdCard.tsx
e163cc6b4fa3a1bea595305cd34a24f9715f5597ecae7a26d3e1c393a3e882db  src/client/components/OnboardingHints.tsx
1b1feb0e82013281424207b4ba7bb1467cedd4009daa3143dd3b622868920922  src/client/components/StatusBar.tsx
fbe71228518407f56030a7effc41518da8495c8a5bb6b87e6b2772c6ec454119  src/server/orchestrator.ts
6f6242b550ad02fdff821a8f3b67bb607e15068fa772bc0c9613865ae845916d  src/server/routes/games.ts
```

---

### 1. 八项复核结论（先看这张表）

| 用户项 | 本轮结论 | 一句话证据 |
|---|---|---|
| **C-116** e2e 等 `.app` | **Closed（测试有牙）** | 源码注入 `.app{min-width:500px}` 后**重建**再跑 360px：1 failed，`overflow=140`；不重建时仍绿，见 §2.1 的构建问题 |
| **C-117** 三段式布局 | **实现 Closed；测试未闭合** | 真实 Chrome 390×700 三段矩形不重叠、输入框真可点（§1.2）；但输入框可被单独 `position:fixed` 到顶部而 e2e 仍 7/7 绿，实测盖住 timer 24px（§2.2） |
| **C-118** 投票 | **Partial** | 真浏览器 Tab×2 → 「投 3 号」→ Enter 能完成投票（§1.3）；但 `DAY_VOTE_RUNOFF` 既不渲染也不走输入通道，玩家重投票由 AI 代打；删掉整个 `VoteInput` 后 7/7 e2e 仍绿 |
| **C-119** 焦点/对比度 | **对比度 Closed；焦点锁无效** | 调低 `--muted` → 对比度 1 failed（2.80 < 4.5）；删掉 `:focus-visible` 后焦点 e2e 仍 1 passed（Chrome UA 默认 outline） |
| **C-120** 术语 | **Partial** | 页面只有 3 个 trigger（投票/刀/悍跳），AC-2 要求 8 个术语里只有「刀」「悍跳」出现；把 `<span>放逐</span>` 写进组件，静态扫描仍 3/3 绿（§1.3a） |
| **C-121** 跨天发言 | **实现 Closed；测试缺失** | 跨天探针：第 2 天 `spoken=[]`、`speaking=1`（§1.5）；把 `spokenSeats` 回退成旧实现，client 40/40 仍绿 |
| **C-122** 草稿同步 | **实现 Closed；测试缺失** | 真实 60 秒超时把「草稿超时测试：我怀疑7号。」写成 `SPEECH`（§1.6）；删掉 `onDraft?.(...)` 后 client 40/40 仍绿 |
| **C-123** 身份卡/读屏/`gameId` | **未闭合** | `runGame({gameId:A})` 实际推进 B（§1.7）；`IdCard` 没有技能/目标；`OnboardingHints` 仍渲染 `wolf`；`role="status"` 每秒更新；删掉 IdCard 与 status 后 client 40/40 仍绿 |

### 1.1 C-116 / AC-8：等挂载的修复成立

`tests/e2e/game.spec.ts:27` 在量 `scrollWidth` 前等待 `.app` 可见。反向探针：

```text
源码 .app{min-width:500px}，不重建 → pnpm exec playwright test -g "360px" → 1 passed
执行 pnpm build 后再跑                  → 1 failed，overflow=140（期望 <= 0）
```

所以这条测试在 bundle 是当前源码时确实会红。**但它依赖人工先 build**：`scripts/test-e2e.mjs:42`
仍然直接 `spawn(PLAYWRIGHT_BIN, ['test', ...])`，没有 `pnpm build`；源码改了不重建时，360px
用例仍然 1 passed。这属于 §2.1 的证据链问题，不是 C-116 本身的挂载等待问题。

### 1.2 C-117 / AC-10：布局实现正确，e2e 漏测输入框本身

真浏览器（`channel:'chrome'`，390×700，玩家 1 号轮次，输入框可见，clean build）：

```text
banner  12    – 162
main    174   – 396
footer  408   – 688
input   408   – 671.6      elementFromPoint(输入框中心) = TEXTAREA.input__box
timer   126   – 150
speaking 425.6– 467.6（被 main 的 overflow 裁剪，未绘制到 footer 之上）
scrollWidth=390, clientWidth=390
```

三段矩形与输入框可点击都成立，Round 1 的 42px 重叠消失。**但测试只比较
`banner/footer` 与 `main/footer`，以及输入框中心点是否命中输入框**；它没有比较输入框自身的
矩形与 `banner` / `timer`。反向探针：

```css
.input { position: fixed; top: 0; left: 12px; right: 12px; z-index: 999; }
```

重建后 `-g "不遮挡"` → **1 passed**；同一页面实测：

```text
input 0 – 263.6，banner 12 – 162（重叠 150px），timer 126 – 150（重叠 24px）
elementFromPoint(timer 中心) = input__box
```

即：输入框可以把倒计时整块盖住，而 AC-10 的 e2e 仍绿。建议直接断言
`input`（不是 footer）与 `banner`、`timer` 的矩形不重叠，另保留 `elementFromPoint`。

### 1.3 C-118 / AC-11：投票可用，但重投与自动化证据缺位

**正向（真浏览器）**：在真实页面上等 `DAY_VOTE`，从 body 起按 Tab：

```text
Tab #1 → OL.feed__list（outline 3px）
Tab #2 → BUTTON "投 3 号"（outline 3px）
Enter  → phase 从 DAY_VOTE 推进到 FINISHED，无 app__error
```

点击「投 3 号」也走同一条路由并能推进。`playerAction` 的 `DAY_VOTE` 分支（`orchestrator.ts:233-244`）
与路由的 `channels.submit`（`routes/games.ts:262-267`）都在；路由通知这条有牙：
**删掉 `channels.submit(VOTE)` → `tests/server/channels.test.ts` B-R9-1 1 failed / 19 passed（5.0s 超时）**。

**但有三条实质缺口：**

1. **`DAY_VOTE_RUNOFF` 未接入玩家。** `App.tsx:141` 只判断 `ctx.phase === 'DAY_VOTE'`；
   `orchestrator.ts:183` 只把 `DAY_SPEECH` / `DAY_VOTE` 当玩家相位。引擎的 `vote` handler 同时
   支持 `DAY_VOTE_RUNOFF`（`src/engine/phases/vote.ts:122-135`），`legalTargets` 也为重投返回
   并列者（`src/server/project/targets.ts:28-29`）。一旦首轮平票，`nextActor` 会选中玩家，但
   `playerPhase` 为 false → 调用 `decide`（生产是 LLM/脚本 AI）替玩家投重投票，且界面没有
   投票按钮。这是 AC-11 / PRD FR-6 的规则对等性缺陷。
2. **没有 e2e 覆盖投票。** 删掉 `App.tsx` 的整个 `<VoteInput>` 并重建 → `pnpm exec playwright test`
   **7 passed**；`game.spec.ts:155-168` 仍是 `box.focus()`，不是 Tab；给 textarea 加 `tabIndex={-1}`
   并重建 → 键盘用例 **1 passed**（Round 1 的 E4 原样复现）。测试名「Tab 能到发言区」与实现不符。
3. **玩家投票分支本身没有锁。** 把 `playerPhase` 改成只认 `DAY_SPEECH`（即删掉 `DAY_VOTE` 分支）后，
   `tests/server/channels.test.ts` **20/20 passed**、`tests/server/game-loop.test.ts` **2/2 passed**。
   整局仍能因路由直写 VOTE 而结束——测试证明不了「玩家投票走输入通道」，只能证明路由能写票。

### 1.3a C-120 / AC-2、AC-3：术语接进了界面，但只接了 3 个，扫描也漏 JSX

**正向**：`TermHint` 不再是死代码，`App.tsx:147-152` 在提示区渲染了 3 个 trigger；真实
Chrome 里逐个 `focus()` 后 `aria-describedby` 与 tooltip 都出现：

```text
投票  → 票：投票，或指某人的得票
刀    → 刀：狼人夜间击杀
悍跳  → 悍跳：狼人冒充预言家
```

**但 AC-2 要求 8 个术语**（刀、验、放逐、悍跳、自曝、屠边、屠城、垫飞）。真实页面
`.term__trigger` 只有 3 个，其中「投票」不是 `TERMS` 的标签（`TERMS.vote.label === '票'`）；
8 个里实际出现的只有「刀」「悍跳」两个。发言流里的术语仍是纯文本，没有 hover/focus
落点，也没有 `terms.spec.ts`。

**AC-3 的扫描也有缺口**：`tests/security/no-hardcoded-terms.test.ts:57-72` 只匹配
`['"\`]标签['"\`]` 这种**字符串字面量**。把 `<span>放逐</span>` 直接写进 `StatusBar.tsx` 的
JSX 后：

```text
pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts
→ 3 passed
```

也就是 JSX 文本节点里的术语逃过了扫描；`a11y.test.tsx:149-156` 又只是读取 `App.tsx` 源码，
断言「至少出现 `<TermHint` 且 termKey 是 knife|vote|fakeSeerClaim 之一」，删掉其中两个
也不会红。AC-3「术语文本全部来自 `terms.ts`」目前只有 tooltip 的解释文本成立，trigger 的
可见文字是 `App.tsx` 里硬编码的 children。

**建议**：给 8 个术语一个明确的出现位置（术语表/发言流 inline 渲染），补 hover + 键盘聚焦
的 e2e；把扫描扩展到 JSX 文本与 `TermHint` children，或让 `TermHint` 自己渲染
`TERMS[termKey].label`，从结构上消除硬编码。

### 1.4 C-119 / AC-12、AC-13：对比度有牙，焦点 e2e 测的是 UA 默认样式

**AC-13（通过）**：把 `--muted` 改成 `#5b6670` 并重建：

```text
对比度用例 1 failed
Expected: >= 4.5
Received:    2.8019217884072734
```

**AC-12（实现通过，e2e 弱）**：删掉整个 `:focus-visible` 块并重建：

```text
焦点用例 1 passed
```

原因是 Tab #1 落在 `OL.feed__list`（Chrome 对可滚动容器给的默认焦点），UA 自带
`outline: auto 1px`，不是应用自己的 3px `--accent`。这条 e2e 既没有聚焦 button/textarea，也
不能发现「应用焦点样式被删」。AC-12 仍由 `tests/client/a11y.test.tsx:40-55` 的 CSS 文本扫描锁住
（J4 会红），所以不是功能缺陷，但**不能把它当作真浏览器回归锁**。

### 1.5 C-121 / AC-6、AC-7：跨天实现正确，测试为零

用 `tsx` 直接调用纯函数，构造：

```text
第 1 天 DAY_STARTED + SPEECH 1/2/3
第 2 天 DAY_STARTED（speechStartSeat=1，alive=[1,3]）
```

结果：

```text
spokenSeats = []
speakingSeat = 1
buildBoard  → 1 号 speaking、hasSpoken=false；3 号 hasSpoken=false
```

实现与 Round 1 的 P-MULTIDAY 期望一致。**但把 `spokenSeats` 回退成旧的全量过滤后，
`pnpm exec vitest run --project client` 仍然 40/40 passed**：`tests/client/game-state.test.ts:44-85`
没有跨天用例，也没有任何测试渲染 `App`。这条修复目前是「代码对、锁没有」。

### 1.6 C-122 / UI-4：超时真的提交了草稿，但没有回归锁

真实浏览器、390×700、seed 13、玩家 1 号轮次：

```text
输入「草稿超时测试：我怀疑7号。」，不按 Enter
等待服务端 60 秒超时
→ timer 显示「时间到」，phase 变 DAY_VOTE
→ feed 出现「1 号 / 草稿超时测试：我怀疑7号。」
```

`/api/games/:id/input` 收到一次 200（`performance` 资源项）。**UI-4 的核心行为已兑现。**
反向探针：删掉 `SpeechInput.tsx:52-57` 的 `onDraft?.(...)` → client **40/40 passed**；
没有测试检查 `onDraft` 是否被调用、`POST /input` 是否发生、超时最终事件是否含文本。
另有非阻塞问题：App 没有防抖，每次 `onChange` 都 `void client.draft(...)`；`ApiClient.draft`
不检查 `response.ok`，失败静默。

### 1.7 C-123 / AC-15：`gameId` 仍是类型参数，身份卡不完整，读屏区每秒播报

**（a）`runGame` 仍忽略 `gameId`（阻塞，Round 1 C-122 原样复现）**

`orchestrator.ts:29` 加了可选 `gameId`，`game-loop.ts:62` 也传了；但 `orchestrator.ts:148` 仍取：

```ts
session.gameIds[session.gameIds.length - 1]
```

`deps.gameId` 在函数体内**从未被读取**。真实探针：同 session 创建 A、B 两局后：

```text
requested=A，lastInSession=B，advanced=B
aEvents=1，bEvents=1
```

即 `/play A` 仍推进 B。多标签页/刷新会不断追加 gameId，旧循环会推进最新一局；`GameLoop` 的
`running` 以 gameId 为键，A、B 两个循环还会同时推进 B。这不是「参数未使用」的整洁问题，是
Round 1 P-MULTIGAME 的功能缺陷未修。

**（b）IdCard 不满足 F24 AC-1 / F21 AC-2**

`IdCard.tsx:14-46` 只显示「N 号 · 角色名」+ 角色专属事实（查验史/药水/开枪/队友）。没有
**技能**、没有**目标**、没有通用**剩余次数**；村民角色连事实列表都是空的。服务端
`src/server/view/id-card.ts` 已有的 `skills` / `goal` / `remaining` 没有被客户端使用
（客户端也无法直接 import，但应在 shared 层复用）。这与 RFC §2.2「身份卡说明：技能、目标、
剩余次数（复用 RFC-011 的卡片）」不一致。

同时 `OnboardingHints.tsx:26` 仍渲染原始 role id：

```text
你的身份是 wolf。先听一两轮，再决定信谁。
```

IdCard 显示「狼人」、引导显示「wolf」，UI-2（身份名只能来自 `terms.ts`）仍被违反；
`StatusBar` 与 `boardAnnouncement` 对 `DAY_VOTE` / `FINISHED` 也直接显示枚举值，F24 AC-5
「文案不出现未定义术语」同样未满足。

**（c）`role="status"` 每秒更新，且公告不含身份**

`App.tsx:134-136` 把 `boardAnnouncement(ctx, remaining)` 放进 `role="status" aria-live="polite"`；
`remaining` 每秒减一，文本随之每秒变化。3.5 秒内 MutationObserver 记录到 **4 次**变化：

```text
你是 1 号，第 1 天，轮流发言，轮到 1 号发言，还剩 34 秒。
你是 1 号，第 1 天，轮流发言，轮到 1 号发言，还剩 33 秒。
……
```

RFC §4 明确要求「倒计时文字使用 aria-live，但不要每秒都播报——每 10 秒或最后 10 秒才更新」。
`StatusBar` 有 `announced` 节流，但新加的 status 区没有。并且公告文本只有「你是 1 号」
（席位），没有 role；`IdCard` 虽有 role，但动态播报本身不含身份。

**（d）没有 App 集成测试**：删掉 `<IdCard>` 与整个 `role="status"` 段后，client 仍
**40/40 passed**。AC-15 / F24 的界面证据仍只来自纯函数与源码文本扫描。

---

### 2. 证据链与流程问题

#### 2.1 `pnpm test:e2e` 仍不构建

`scripts/test-e2e.mjs:42` 只转交 Playwright；`scripts/e2e-server.ts` 在 `dist/client` 存在时托管
静态资源。实测：

```text
源码 .app{min-width:500px}，不重建 → -g "360px" → 1 passed（跑的是旧 bundle）
执行 pnpm build 后再跑              → 1 failed（overflow=140）
```

Round 1 的 E1a / B-8 没有关闭。干净检出时 `dist` 不存在，e2e 会 404（不是假绿），但只要
本地有过一次构建，之后所有 e2e 都可能跑旧代码。建议：`test:e2e` 先 `pnpm build`，或把
`dist/client` 缺失当作明确失败。

#### 2.2 测试计划仍全部 `proposed`

`TEST-STRATEGY.md:332-345` 的 RFC-012 小节仍然写 `tests/e2e/{terms,onboarding,order,responsive,
keyboard,a11y}.spec.ts`，六个文件一个都不存在；`tests/client/id-card.test.tsx` 也不存在。
`game.spec.ts` 确实合并了 responsive / keyboard / a11y 的一部分，但 terms、onboarding、order
没有等价覆盖，也没有在 `## Implementation Notes` 记录「合并覆盖」。TEST-1 / TEST-6 未满足。

#### 2.3 RFC 文档与实测不一致（DOC-1）

- RFC §8.6 仍写「投票 UI | 目前只有发言输入；投票走 API | RFC-013」，但 VoteInput 已在本 RFC；
- RFC §8.7 写「runGame 接受 gameId，同一 session 多局不再推进错局」——实测仍推进错局；
- RFC §8.7 写「e2e 断言…把投票纳进循环」——e2e 没有投票；只有 `channels.test.ts` 有服务端投票循环；
- §8.4 的 PASS 表没有回填本轮；`TEST-STRATEGY.md` 的 `Exists?` 没有回填；README 的训练数字
  只更新了 674，状态行仍与 RFCS 不一致。

#### 2.4 其他直接观察（非阻塞）

- **重复 feed 行**：真实页面在玩家发言后出现同一条 SPEECH 两次（committed + live `done`），
  Round 1 的 P-FEED 仍在；`App.tsx:63-76` 未按 seq 去重。
- **本地倒计时**：`remaining` 仍从挂载起固定递减，不读 `GET /timer`，FINISHED 后仍显示
  「时间到」；不是本轮八项，但会影响 UI-4 的观感。
- **VoteInput 条件**：`ctx.legalTargets.includes(ctx.self.seat) === false` 对投票阶段恒真
  （`legalTargetsOf` 明确排除 observer），所以只要 `DAY_VOTE` 就显示投票，包括已投票后、
  已出局时；点击会得到 `ALREADY_VOTED` / `NOT_YOUR_TURN` 的 alert。
- **`as never` 强转**：`App.vote` 的 `target` 与 `playerAction` 的 `target` 都用 `as never`
  绕过了类型检查；`Action` 的 `VOTE` 联合类型本可表达 `'abstain' | SeatId`。
- **草稿同步无节流**：每个字符一次 `POST /input`；`ApiClient.draft` 不检查响应。
- **IdCard 注释**写「只读投影推导出来的卡片（buildIdCard）」，但客户端没有调用
  `buildIdCard`，与服务端实现已经分叉。

---

### 3. 五个维度

#### 3.1 RFC ADHERENCE — **FAIL**

- 已成立：AC-1 结构、AC-5（持久化）、AC-8（等待挂载 + 有牙）、AC-9（已有）、AC-10 的**实现**
  （390×700 无重叠）、AC-12 的 CSS、AC-13 的调色板与真浏览器对比度、AC-16 的单写者行为、
  UI-4 的超时提交（实测）、AC-11 的 DAY_VOTE 投票路径（实测）。
- 未成立/未锁：AC-2 只覆盖 2/8 个术语；AC-3 的 JSX 字面量扫描缺口；AC-6/AC-7 无跨天测试；
  AC-10 的 e2e 不测输入框 vs timer；AC-11 的 RUNOFF 由 AI 代打且无 Tab→投票 e2e；
  AC-14 的阵营与阶段文案；AC-15 的公告每秒播报、不含 role、无 App 集成测试；
  AC-15 整局入口的 `gameId` 仍被忽略。
- 未记录偏离：`IdCard` 没有复用 RFC-011 的 `buildIdCard` 内容；`OnboardingHints` 仍显示原始
  role id；`boardAnnouncement` 的每秒播报没有在 §8.2 记录。

#### 3.2 RULES COMPLIANCE — **FAIL**

- **UI-1 / SEC-5**：通过。IdCard / SeatGrid / Feed 只消费投影；`VoteInput` 只提交 action。
- **UI-2**：**违反**。`OnboardingHints.tsx:26` 渲染 `wolf`；`StatusBar` / `boardAnnouncement`
  渲染 `DAY_VOTE` / `FINISHED`；术语 trigger 的可见文字（「投票」）不是 `TERMS` 标签。
- **UI-3**：通过（流式逐字；重复行是数据拼接问题，不是流式）。
- **UI-4**：实现通过（真实 60 秒探针），但无回归测试。
- **A11Y-1**：部分。Tab → 投票按钮在真实页面成立；RUNOFF 没有投票 UI；退役的 `SeatGrid`
  按钮仍全部 disabled（`onSelect` 未传），不影响投票但席位不可交互。
- **A11Y-2**：通过（静态扫描 + 真实 3px outline）；e2e 锁不敏感（见 §1.4）。
- **A11Y-3**：部分。倒计时/存活有文字；阵营仍无显式文字；`DAY_VOTE` / `FINISHED` 未本地化。
- **A11Y-4**：通过（`main` / `ul` / `ol` / `button`）。
- **TEST-1 / TEST-6**：**不通过**。`game.spec.ts` 没有 terms/onboarding/order 覆盖；跨天、草稿、
  IdCard、公告、RUNOFF、投票 UI 没有回归锁；`pnpm test:e2e` 不构建。
- **DOC-1**：**不通过**。§8.6 / §8.7 的不实陈述见 §2.3。
- **SEC-1 / SEC-4 / SEC-5**：通过。`/input` 仍然校验 300 字；`POST /actions` 校验席位；
  客户端只拿投影。`as never` 是类型问题，不是注入面。

#### 3.3 SECURITY — **PASS（非阻塞建议）**

- 对局视图仍由 `project(state, observer)` 生成；VoteInput 只提交自己的 seat；路由仍拒绝
  他人席位；`/input` 有 300 字上限。
- 非阻塞：`POST /play` 仍无频率限制；IdCard 的 `role`/知识来自投影，已按 SEC-5 裁剪；
  `console.error` 仍打印错误对象（未见密钥）。

#### 3.4 PERFORMANCE — **NEEDS WORK**

- `App` 每秒全量 `GET /api/games/:id` + `project()` 重放全部事件，与 SSE 并存（Round 1 C-126）。
- 草稿同步没有节流：每次按键一次 `POST /input`；建议 200–300ms debounce，并在 `ApiClient.draft`
  检查 `response.ok`。
- `SpeechFeed` 仍用 `scrollIntoView`（虽然现在最近的滚动容器多半是 `.app__main`）。

#### 3.5 MAINTAINABILITY — **NEEDS WORK**

- **没有 App 集成测试**：0 个测试渲染 `App`；TermHint、IdCard、status 区、投票 UI 的接线都
  只靠源码字符串扫描。
- **IdCard 重复实现**：服务端 `buildIdCard` 与客户端 `IdCard` 两套字段；客户端缺 skills/goal。
- **VoteInput 条件恒真**、dead/已投票仍显示；`as never` 绕过类型。
- **live region 文本**每秒变化；应复用 StatusBar 的 `announced`。
- **文档/测试计划**：RFC §8.6/§8.7、TEST-STRATEGY `Exists?`、README 与实现不一致。

---

### 4. 验收标准逐条（Round 2）

| AC | 判定 | 一手证据 |
|---|---|---|
| 1 三块区域、阶段与天数 | **PASS（证据 PARTIAL）** | `App.tsx:119-137`；真实 Chrome heading/status；e2e 主路径不验天数/阶段值（非阻塞） |
| 2 8 个术语悬停/聚焦 | **PARTIAL / OPEN** | 3 个 trigger（投票/刀/悍跳），8 个里只有 2 个；focus 可显示 tooltip；无 terms.spec |
| 3 术语来自 terms.ts、扫描 client | **PARTIAL / OPEN** | `no-hardcoded-terms.test.ts:57-72` 只拦字符串字面量；`<span>放逐</span>` 仍 3/3 绿；trigger 可见文字不经 TERMS |
| 4 发言提示不代填 | **PASS** | `SpeechInput.tsx:44-50`；`a11y.test.tsx:133-147` 新增了提示与 aria-describedby 的锁 |
| 5 引导可关闭、刷新不再出现 | **PASS（实现）** | localStorage + unmount/remount；e2e 仍未做真正刷新（非阻塞） |
| 6 三项发言状态 | **PASS（实现）** | 跨天探针（§1.5）；无跨天测试（OPEN） |
| 7 当前发言者由事件流推导 | **PASS（实现）** | 同上；`speakingSeat` 按最近 DAY_STARTED 起算 |
| 8 360px 无横向滚动 | **PASS** | e2e 等 `.app`；min-width 探针重建后 1 failed（140px） |
| 9 ≥1024px 桌面布局 | **PASS** | e2e `gridTemplateColumns` ≥2；仍只断言列数（非阻塞） |
| 10 输入不遮挡轮次/倒计时/当前发言 | **PASS（实现）/ OPEN（测试）** | 390×700 无重叠；fixed 输入框探针 e2e 仍绿且盖 timer 24px（§1.2） |
| 11 纯键盘「发言 → 投票」 | **PARTIAL / OPEN** | 真实 Chrome Tab×2 → 投 3 号 → Enter 可完成；e2e 仍 `.focus()`、无投票；RUNOFF 由 AI 代打 |
| 12 焦点可见 | **PASS** | CSS 3px + 真实 Chrome outline；e2e 对删 CSS 不敏感（§1.4） |
| 13 对比度 AA | **PASS** | 低 `--muted` 探针 2.80 → 1 failed |
| 14 倒计时/阵营/存活有文字 | **PARTIAL** | 倒计时/存活有；阵营无显式文字；`DAY_VOTE` / `FINISHED` 原始枚举 |
| 15 读屏身份/阶段/轮到谁 | **PARTIAL / OPEN** | IdCard 有 role；status 区有阶段/轮到谁但无 role、每秒播报；无 App 集成测试 |
| 15（整局入口） | **PARTIAL / OPEN** | `game-loop.test.ts` 能到 FINISHED；`runGame` 忽略 `gameId`（A/B 探针）；玩家夜间动作仍由 AI 代打；投票分支无锁 |
| 16 不双写 | **PASS（行为）** | `channels.test.ts` B-R9-1 无 REJECTED、单条 SPEECH；RFC §8.4 引用的 `game-loop.test.ts` 仍无此断言（非阻塞文档） |

---

### 5. 结论

**Overall Risk Level: High。**

本轮确实修好了几件真问题：AC-8 的等待挂载与 min-width 探针、AC-10 的三段式布局实现、
AC-13 的真浏览器对比度、超时草稿提交（真实 60 秒）、跨天发言推导、以及 DAY_VOTE 的投票
UI。这些都有真实浏览器/真实超时的正向证据。

但八项里仍有 **一项功能完全未修（`runGame` 的 `gameId`）、一项规则缺口（`DAY_VOTE_RUNOFF`
由 AI 替玩家投）、一项 Must 功能不完整（IdCard 无技能/目标、Onboarding 仍是 `wolf`）**；
其余多项是「代码修了、测试没锁」：跨天、草稿、投票 e2e、IdCard/公告。更严重的是两条新的
假绿——**输入框单独 `fixed` 盖住 timer 而 AC-10 e2e 仍绿**、**删掉整个 VoteInput 而 7/7 e2e
仍绿**——说明本轮新增的真浏览器用例还没有覆盖它们声称覆盖的行为。`pnpm test:e2e` 仍不构建，
使这些绿灯在源码变更后不可信。

**Blocking Issues（必须修复后才能合并）**

1. **C-122（Round 1 未修）· `runGame` 忽略显式 `gameId`。** A/B 同 session 探针
   `requested=A → advanced=B`；`orchestrator.ts:29` 只加了参数，`:148` 仍取
   `session.gameIds[last]`。多标签页/刷新/`/play A` 都会推进错的局。必须改成
   `deps.gameId ?? session.gameIds[last]`，并补 A/B 同 session 回归用例。
2. **C-127（新）· `DAY_VOTE_RUNOFF` 未接入玩家。** `orchestrator.ts:183` 与 `App.tsx:141`
   都只认 `DAY_VOTE`；首轮平票时玩家重投票由 `decide`（LLM/脚本 AI）代打，且没有投票 UI。
   必须把 `DAY_VOTE_RUNOFF` 纳入 `playerPhase` 与 VoteInput（只列 runoff 并列者、不可弃权），
   并补平票 → 重投的用例。
3. **C-118（Round 1 未闭合）· AC-10 的 e2e 不测输入框本身。** 反向探针：
   `.input{position:fixed;top:0;...}` 后 e2e 仍 1 passed，实测盖住 banner 150px、timer 24px。
   断言应改为 `input` 与 `banner`、`timer` 的矩形不重叠（并保留 `elementFromPoint`）。
4. **C-119（Round 1 未闭合）· AC-11 没有 Tab→投票 e2e，投票 UI 无回归锁。**
   删掉 `<VoteInput>` → 7/7 e2e 绿；`tabIndex={-1}` → 键盘用例仍绿；删掉 `DAY_VOTE`
   的 `playerPhase` → channels 20/20 + game-loop 2/2 绿。补一条真正 Tab → 输入 → Enter →
   投票的 Playwright 用例，并覆盖「发言后输入框消失、投票按钮出现」。
5. **C-116（Round 1 未闭合）· AC-2 / AC-3 的术语覆盖不足。** 页面只有 3 个 trigger，
   8 个术语里只有「刀」「悍跳」；`<span>放逐</span>` 这类 JSX 字面量逃过静态扫描。
   补全部 8 个术语的悬停 + 键盘聚焦覆盖，并把扫描扩展到 JSX 文本/children。
6. **C-117（Round 1 未闭合）· 跨天发言没有回归锁。** `spokenSeats` 回退成旧实现后 client
   40/40 仍绿。补第 1 天发言 + 第 2 天 DAY_STARTED 的纯函数用例与渲染 `App` 的用例。
7. **C-120（Round 1 未闭合）· 草稿同步没有回归锁。** 删掉 `onDraft` 后 client 40/40 仍绿。
   补「输入 → `/input` 调用 → 60 秒超时 → 事件含草稿文本」的可控时钟用例；同时加防抖。
8. **C-121 / C-123（Round 1 未闭合）· 身份卡与读屏证据不完整。** IdCard 缺技能/目标/
   剩余次数（F24 AC-1 / F21 AC-2）；`OnboardingHints` 仍显示 `wolf`；status 区每秒播报且
   不含 role；删掉 IdCard + status 区后 client 40/40 仍绿。补 App 集成测试与上述内容。
9. **C-130（新，证据链）· `pnpm test:e2e` 不构建。** Round 1 E1a 原样复现：源码
   `min-width:500px` 不重建仍 1 passed，重建后 1 failed。必须先 `pnpm build`（或把缺失
   `dist/client` 当失败），否则本轮所有 e2e 结论都可能是旧 bundle。

**Improvement Suggestions（非阻塞）**

1. `VoteInput` 只在玩家是当前投票者/未投票/存活时显示；把
   `ctx.legalTargets.includes(ctx.self.seat) === false` 换成明确的我的回合判定。
2. 去掉 `as never`：`VOTE` 的 `target` 用 `SeatId | 'abstain'` 类型，让编译器校验。
3. 草稿同步加 200–300ms debounce；`ApiClient.draft` 检查 `response.ok`；把失败暴露到
   `app__error`。
4. `role="status"` 复用 `StatusBar` 的 `announced`，并把 role 写进 `boardAnnouncement`。
5. 用 `ROLE_LABELS` / 阶段中文映射替换 `OnboardingHints`、`StatusBar` 的原始枚举。
6. 按 seq 去重 committed 与 live 行；`SpeechFeed` 只改自己的 `scrollTop`。
7. `remaining` 改为服务端 `/timer` 的派生值，按玩家轮次重置；FINISHED 后隐藏。
8. 补 `tests/client/id-card.test.tsx` 与一个渲染 `App` 的集成测试（假 ApiClient）。
9. 把 `TEST-STRATEGY.md:332-345` 的六个计划文件回填为实际文件，或在 Implementation Notes
   记录合并后的等价覆盖；同步 RFC §8.6/§8.7 与 README。
10. 记录 M-3（VoiceOver 实听）与 M-6（移动端真机）结果；当前 Implementation Notes 没有。

**状态**：RFC-012 → **`Changes requested`**。

本轮没有 `git commit`。所有探针源码已从 `/tmp/howl-rfc012-r2-probes/backup/` 的文件备份恢复
（**未使用 `git checkout` / `git restore`**），10 个文件 SHA-256 与探针前一致；
`git status --porcelain` 为空；临时探针脚本在 `/tmp`，仓库内无残留；最终
`pnpm test` 79 files / 674 tests、`pnpm test:e2e` 7/7、五条命令 exit 0。

---

## Round 3 -- 2026-11-19

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 被评审提交：`1f97297 fix(rfc-012): runGame 目标局、重投投票与几何/术语回归锁（Round 2）`。
> 评审开始时 HEAD `1f97297`，工作树 clean。结论：**Changes requested**。
>
> 用户本轮点名的八项与 `RFCS.md` §8.42 的编号不同（用户把跨天与草稿都归到 C-120，
> 把身份卡/读屏归到 C-121/C-123）。按内容复核；映射如下，避免下一轮看错行：
>
> | 用户消息 | 实际内容 | `RFCS.md` §8.42 |
> |---|---|---|
> | C-122 | `runGame` 使用 `deps.gameId` | C-122 |
> | C-127 | `DAY_VOTE_RUNOFF` 走玩家输入 + `VoteInput` | C-127 |
> | C-118 | e2e 比较输入框自身与 banner/timer | C-118 |
> | C-119 | 「发言 → Tab → Enter 投票」e2e | C-119 |
> | C-116 | 引导里八个术语的词汇表 | C-116 |
> | C-120 | 跨天 + 草稿回归锁 | C-117 + C-120 |
> | C-121/C-123 | IdCard 补项 + 读屏公告节流 | C-121 + C-123 + C-128/C-129 |
> | C-130 | e2e 先 build | C-130 |

---

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `1f97297` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
BUILD_EXIT=0

$ pnpm test
 Test Files  79 passed (79)
      Tests  678 passed (678)
    Duration  33.88s
TEST_EXIT=0

$ pnpm test:e2e
Running 8 tests using 1 worker
  ✓  1 tests/e2e/game.spec.ts:12:3 › 整局界面 › 主路径：能开一局、看到状态条与席位、发言区可达 (425ms)
  ✓  2 tests/e2e/game.spec.ts:22:3 › 整局界面 › 360px 视口没有横向滚动 (234ms)
  ✓  3 tests/e2e/game.spec.ts:35:3 › 整局界面 › 1024px 视口用桌面布局（席位在侧栏） (415ms)
  ✓  4 tests/e2e/game.spec.ts:49:3 › 整局界面 › 手机视口下输入区不遮挡状态条 (306ms)
  ✓  5 tests/e2e/game.spec.ts:113:3 › 整局界面 › 焦点可见：Tab 之后焦点元素有可见 outline (239ms)
  ✓  6 tests/e2e/game.spec.ts:131:3 › 整局界面 › 对比度：正文与次要文字达到 AA (376ms)
  ✓  7 tests/e2e/game.spec.ts:172:3 › 整局界面 › 键盘：Tab 能到投票按钮，Enter 能投票 (348ms)
  ✓  8 tests/e2e/game.spec.ts:193:3 › 整局界面 › 键盘：Tab 能到发言区，Enter 能提交 (249ms)
  8 passed (5.3s)
E2E_EXIT=0
```

绿色本身不是结论：下面用定向变异把「这八项声称锁住的行为」逐项打了一遍。所有探针从
`/tmp/howl-rfc012-r3-probes/backup/` 的文件备份恢复（**未使用 `git checkout` / `git restore`**），
恢复后 `git status --porcelain` 为空；探针文件 SHA-256 见 §7。

---

### 1. 八项复核结论（先看这张表）

| 用户项 | 本轮结论 | 一句话证据 |
|---|---|---|
| **C-122** `runGame` 用 `deps.gameId` | **Closed** | 把 `orchestrator.ts:148` 回退成取 `session.gameIds[last]`，C-122 用例 **1 failed**（`expected 1 to be greater than 1`，`game-loop.test.ts:162`） |
| **C-127** RUNOFF 走玩家 | **Open（阻塞，部分修复）** | 服务端与界面都接上了；但删掉 RUNOFF 分支后 server **233/233**、client **43/43** 仍绿；`VoteInput` 仍把全部存活席位+弃权交给重投，引擎只允许并列者 |
| **C-118** 输入框几何 | **Closed** | 把 `.input` 单独 `position:fixed; top:0` 后，手机用例 **1 failed**，输入框与 banner 重叠 **30.39px**（`game.spec.ts:98`） |
| **C-119** 发言 → Tab → 投票 | **Open（阻塞，部分修复）** | 用例确实锁住了 DAY_VOTE 的玩家投票路径（删 `playerPhase` 的 `DAY_VOTE` → 1 failed），但测试里是 `voteButton.focus()` 不是 Tab；给投票按钮加 `tabIndex={-1}` 后仍 **1 passed** |
| **C-116** 八个术语 | **Open（阻塞，部分修复）** | 引导里 8 个标签都在；但 `<span>放逐</span>` 写进 `StatusBar` 后静态扫描仍 **3/3 绿**；删掉 `TermHint` 的 `onMouseEnter` / `onFocus` 后 client **43/43 绿** |
| **C-120** 跨天 + 草稿 | **Open（阻塞，部分修复）** | 跨天回退 → `game-state.test.ts` **1 failed**；删 `onDraft?.()` → components **1 failed**；但删掉 `App` 的 `onDraft={syncDraft}` 后 client **43/43 绿**，`/input` 与 60 秒超时仍无锁 |
| **C-121/C-123** 身份卡 + 读屏 | **Open（阻塞，部分修复）** | IdCard 的技能/目标/剩余有组件测试（删掉会红）；但 live region 恒说「时间到」、不含 role、RUNOFF 显示原始枚举；删掉 `App` 里的 `<IdCard>` 与整个 status 区后 client **43/43 绿** |
| **C-130** e2e 先 build | **Closed（核心）** | 源码加 `.app{min-width:500px}`、不手动 build，360px 用例 **1 failed（overflow=140）**；`reuseExistingServer` 的残留见 §2.8（非阻塞） |

---

### 2. 逐项证据

#### 2.1 C-122 / AC-15 整局入口：`gameId` 子项真的修好了

`src/server/orchestrator.ts:148`：

```ts
const targetId = deps.gameId ?? session.gameIds[session.gameIds.length - 1] ?? '';
```

`GameLoop.run` 已经把 `gameId` 传进 `runGame`（`src/server/game-loop.ts:58-69`）。反向探针：

```text
源码改成 const targetId = session.gameIds[session.gameIds.length - 1] ?? '';
pnpm exec vitest run --project unit tests/server/game-loop.test.ts -t "C-122"
→ 1 failed / 2 skipped
  expected 1 to be greater than 1
  tests/server/game-loop.test.ts:162
```

即 A/B 两局同 session 时，回退实现会让第一局停在 1 条事件、第二局被推进，测试会红。
**C-122 的 `gameId` 子项 Closed。** 但 Round 2 同一条里还记了「玩家夜间动作由 AI 代打」；
本轮用户只声明了 `gameId`，这一半不在八项内，未重查（见 §5 的 AC-15 行）。

#### 2.2 C-127 / AC-11：RUNOFF 接上了，但选项集是错的，且没有回归锁

**接上的部分**：

- `orchestrator.ts:184-187` 的 `playerPhase` 包含 `DAY_VOTE_RUNOFF`；
- `orchestrator.ts:234-247` 的 `playerAction` 在两个投票阶段都读 `kind:'vote'`；
- `App.tsx:149-154` 在 `DAY_VOTE` 与 `DAY_VOTE_RUNOFF` 都渲染 `VoteInput`；
- `VoteInput` 的按钮是真实的 `button`，Enter 可以触发。

**但有两个实质问题。**

（a）**没有「平票 → 重投」用例。** 把 RUNOFF 从 `playerPhase` 删掉：

```text
pnpm exec vitest run --project unit tests/server
→ 26 files / 233 tests 全绿
```

把 RUNOFF 从 `App.tsx:149` 的条件里删掉：

```text
pnpm exec vitest run --project client
→ 4 files / 43 tests 全绿
```

Round 2 的 C-127 明确要求「补平票 → 重投的用例」；现在这两处删掉都没有测试会红。

（b）**`VoteInput` 在重投阶段给出非法选项。** `App.tsx:150-153` 传的是：

```tsx
aliveSeats={ctx.aliveSeats.filter((seat) => seat !== ctx.self.seat)}
```

而不是投影里的 `ctx.legalTargets`。`src/server/project/targets.ts:28-29` 写得很清楚：

```ts
// 重投阶段（DAY_VOTE_RUNOFF）只能投并列者，且不能弃权（RUL-2）。
return state.phase === 'DAY_VOTE_RUNOFF' ? [...(state.runoff ?? [])] : [...alive, 'abstain'];
```

用假 `ApiClient` 渲染 `App`（临时探针，已删除），投影是 `phase=DAY_VOTE_RUNOFF`、
`aliveSeats=[1..6]`、`legalTargets=[2,6]`、`self=1`，实测：

```text
RUNOFF_VOTE_BUTTONS=["投 2 号","投 3 号","投 4 号","投 5 号","投 6 号"]
RUNOFF_ABSTAIN=true
```

引擎的 `vote.ts:122-135` 对非并列者与弃权都返回 `INVALID_RUNOFF_TARGET`。路由
（`routes/games.ts` 的 `accepted` 分支）只在引擎接受后通知挂起的输入通道，所以：

- 点「投 3/4/5 号」或「弃权」：引擎写 `REJECTED`，路由 200 但不兑现通道；
- 编排层仍在 `input.read` 等这一票，60 秒后超时提交 `abstain`，再次被拒绝；
- `nextActor` 仍返回同一玩家，循环会一轮 60 秒地空转，直到 `maxSteps` 才停。

这不是「少一个测试」，而是重投路径上的功能缺陷。**C-127 仍 Open（阻塞）。**

#### 2.3 C-118 / AC-10：几何断言真的能打红

`tests/e2e/game.spec.ts:92-102` 现在直接取输入框自身的 `boundingBox()`，与
`banner`、`timer` 的矩形做重叠计算（另保留 `elementFromPoint`）。反向探针：

```css
.input { position: fixed; top: 0; left: 12px; right: 12px; z-index: 999; }
```

重建后跑 `-g "手机视口下输入区不遮挡状态条"`：

```text
1 failed
Expected: <= 0
Received:    30.390625
  tests/e2e/game.spec.ts:98:55
```

Round 2 的假绿已消失。**C-118 Closed。**

#### 2.4 C-119 / AC-11：投票路径有锁，但「Tab」是假的

`tests/e2e/game.spec.ts:172-191` 的标题是「Tab 能到投票按钮」，正文却是：

```ts
const voteButton = page.getByRole('button', { name: /投 \d+ 号/ }).first();
await expect(voteButton).toBeVisible({ timeout: 25_000 });
await voteButton.focus();
await page.keyboard.press('Enter');
```

`.focus()` 是程序聚焦，不是键盘 Tab；测试没有按过一次 `Tab`。反向探针：

```text
给 VoteInput 的每个按钮加 tabIndex={-1}
pnpm exec playwright test -g "键盘：Tab 能到投票按钮"
→ 1 passed (516ms)
```

如果 Tab 可达性被锁住，`tabIndex={-1}` 应该让这条红。**没有。**

正向的一半是存在的：把 `DAY_VOTE` 从 `playerPhase` 删掉后，同一用例
**1 failed**（25 秒内等不到投票按钮），说明它确实锁住了「玩家投票走输入通道」。
但 AC-11 要求「存在一条用纯键盘完成『发言 → 投票』的 Playwright 用例」，
当前用例不满足「纯键盘」；Round 2 的 C-119 也没有闭合。**C-119 仍 Open（阻塞）。**

#### 2.5 C-116 / AC-2、AC-3：八个词出现了，锁只锁了「出现」

**正向**：`OnboardingHints.tsx:14-22` 的 `GLOSSARY` 覆盖 8 个 `TermKey`，
`OnboardingHints.tsx:46-50` 用 `TERMS[key].label` 渲染（不是硬编码）。
`a11y.test.tsx:149-168` 断言八个标签都在，删掉一个会红。这一半成立。

**但 Round 2 的 C-116 还要求两件事，都没做：**

（a）**JSX 文本节点仍逃过扫描。** `tests/security/no-hardcoded-terms.test.ts:66`
只匹配字符串字面量：

```ts
const literal = new RegExp(`['"\`]\\s*${label}\\s*['"\`]`);
```

把 `<span>放逐</span>` 写进 `StatusBar.tsx` 后：

```text
pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts
→ 3 passed
```

AC-3 要求「扫描 `src/client/` 断言不出现术语字面量」；JSX 文本是术语最自然的写法，
这个缺口就是 AC-3 的缺口。

（b）**八个术语的悬停 / 键盘聚焦没有测试。** 删掉 `TermHint.tsx:29,31` 的
`onMouseEnter` 与 `onFocus`（只留点击）：

```text
pnpm exec vitest run --project client
→ 4 files / 43 tests 全绿
```

现有只有 `components.test.tsx:77-93` 对 `knife` 的**点击**断言；没有八个词汇表的
hover/focus 用例，也没有 `tests/e2e/terms.spec.ts`。**C-116 仍 Open（阻塞）。**

#### 2.6 C-120 / AC-6、AC-7、UI-4：两条锁有牙，但 App 到 `/input` 的链路仍没锁

**跨天（C-117 部分）有牙。** 把 `spokenSeats` 回退成「统计全部 publicEvents」：

```text
pnpm exec vitest run --project client tests/client/game-state.test.ts
→ 1 failed / 8 passed
  expected [ 1, 2, 3 ] to deeply equal []
  tests/client/game-state.test.ts:141
```

**`onDraft` 回调有牙。** 删掉 `SpeechInput.tsx:57` 的 `onDraft?.(event.target.value)`：

```text
pnpm exec vitest run --project client tests/client/components.test.tsx
→ 1 failed / 12 passed
  expected undefined to be '我怀疑 7 号。'
  tests/client/components.test.tsx:182
```

**但 App 的接线仍没锁。** 删掉 `App.tsx:147` 的 `onDraft={syncDraft}`：

```text
pnpm exec vitest run --project client
→ 4 files / 43 tests 全绿
```

也就是说：组件会回调，但「App 把回调接到 `ApiClient.draft` / `POST /input`」这一层
仍然是裸的；Round 2 要求的「输入 → `/input` 调用 → 60 秒超时 → 事件含草稿文本」
没有落地（现有用例只到回调）。另外草稿仍无防抖、`ApiClient.draft` 不检查
`response.ok`（Round 2 非阻塞建议，未要求本轮修）。**C-120 仍 Open（阻塞，测试）。**

#### 2.7 C-121/C-123 / AC-15：身份卡补上了，读屏公告改出了一个新错误

**（a）IdCard 内容成立。** `IdCard.tsx:21-35` 增加了目标、技能、剩余次数；
`components.test.tsx:186-214` 对女巫断言了「一瓶解药」「解药 1 次」「决定用不用解药」。
删掉这三段后该用例 **1 failed**，说明组件级有牙。`OnboardingHints.tsx:41` 也改用了
`ROLE_LABELS`，不再显示 `wolf`。

**（b）live region 的文本是错的。** `App.tsx:62-69`：

```ts
const announcementKey = ...;
useEffect(() => {
  if (view === null) return;
  setAnnouncement(boardAnnouncement(view.view, 0));
}, [announcementKey]);
```

`boardAnnouncement` 总会拼上倒计时（`game-state.ts:95-101`），而 `countdownText(0)`
是「时间到」。实测（临时 App 探针，已删除）：

```text
SPEECH_STATUS=你是 1 号，第 2 天，轮流发言，轮到 1 号发言，时间到。
RUNOFF_STATUS=你是 1 号，第 2 天，DAY_VOTE_RUNOFF，时间到。
```

开局还有 60 秒，读屏却会播「时间到」；`DAY_VOTE_RUNOFF` 是原始枚举；文本里只有
「你是 1 号」（席位），没有 role。Round 2 的 C-121/C-123 要求「status 复用节流并含 role」，
现在节流有了（只在阶段/天数/轮次变化时更新），但内容和身份仍不对。**这是新错误，登记为
C-132。**

**（c）没有 App 集成测试。** 删掉 `App.tsx:137` 的 `<IdCard>` 和 `App.tsx:142-144`
整个 `role="status"` 区：

```text
pnpm exec vitest run --project client
→ 4 files / 43 tests 全绿
```

组件测试直接 import `IdCard`，所以它保护不了「App 是否渲染 IdCard / 公告」。Round 2
明确要求「补 App 集成测试」；仍缺。**C-121/C-123 仍 Open（阻塞）。**

#### 2.8 C-130 / TEST-1、TEST-6：e2e 现在会先 build；复用旧服务的旁路仍在

`playwright.config.ts` 的 `webServer.command` 已改为：

```text
pnpm build && pnpm exec tsx scripts/e2e-server.ts
```

**反向探针（不手动 build）**：给 `global.css` 加 `.app{min-width:500px}`，直接跑：

```text
E2E_PORT=4184 pnpm exec playwright test -g "360px"
→ 1 failed
  Expected: <= 0
  Received:    140
```

说明 webServer 真的先 build 了，360px 用例能发现源码变更。**C-130 的核心 Closed。**

**残留（非阻塞）**：`reuseExistingServer: !process.env.CI`。先手工起一个 4185 的服务，
再改源码、不 build，跑 `E2E_PORT=4185 pnpm exec playwright test -g "360px"`：

```text
→ 1 passed (436ms)
```

旧 bundle 被复用了。CI 设置 `CI=1` 时不会复用；本地只要没有手工服务，也不会触发。
建议把 `pnpm build` 放进 `scripts/test-e2e.mjs`，或本地也设 `reuseExistingServer: false`，
但这不是本轮阻塞项。

---

### 3. 变异探针汇总

| 探针 | 注入的改动 | 定向命令 | 结果 | 证明 |
|---|---|---|---|---|
| **M-R3-1** | `orchestrator.ts:148` 回退为 `session.gameIds[last]` | `vitest ... game-loop.test.ts -t "C-122"` | **1 failed**（`:162`） | C-122 有牙 |
| **M-R3-2** | `playerPhase` 删掉 RUNOFF | `vitest ... tests/server` | **233/233 passed** | RUNOFF 服务端路径无锁 |
| **M-R3-3** | `App` 的 VoteInput 条件删掉 RUNOFF | `vitest ... --project client` | **43/43 passed** | RUNOFF 界面无锁 |
| **M-R3-4** | `.input{position:fixed;top:0;...}` | `playwright -g "手机视口..."` | **1 failed**，重叠 **30.39px** | C-118 有牙 |
| **M-R3-5** | `VoteInput` 按钮加 `tabIndex={-1}` | `playwright -g "键盘：Tab 能到投票按钮"` | **1 passed** | C-119 的 Tab 无锁 |
| **M-R3-6** | `playerPhase` 删掉 DAY_VOTE | `playwright -g "键盘：Tab 能到投票按钮"` | **1 failed**（25s 无按钮） | 投票路径有锁 |
| **M-R3-7** | `StatusBar` 加 `<span>放逐</span>` | `vitest ... no-hardcoded-terms` | **3/3 passed** | AC-3 扫描漏 JSX |
| **M-R3-8** | `TermHint` 删 `onMouseEnter`/`onFocus` | `vitest ... --project client` | **43/43 passed** | 悬停/聚焦无锁 |
| **M-R3-9** | `spokenSeats` 回退为全天统计 | `vitest ... game-state.test.ts` | **1 failed**（`:141`） | 跨天有牙 |
| **M-R3-10** | `SpeechInput` 删 `onDraft?.()` | `vitest ... components.test.tsx` | **1 failed**（`:182`） | 回调有牙 |
| **M-R3-11** | `App` 删 `onDraft={syncDraft}` | `vitest ... --project client` | **43/43 passed** | App→/input 无锁 |
| **M-R3-12** | `IdCard` 删 goal/skills/remaining | `vitest ... components.test.tsx` | **1 failed**（`:211`） | IdCard 组件有牙 |
| **M-R3-13** | `App` 删 `<IdCard>` + status 区 | `vitest ... --project client` | **43/43 passed** | 无 App 集成测试 |
| **M-R3-14** | `.app{min-width:500px}`，不手动 build | `playwright -g "360px"`（E2E_PORT 4184） | **1 failed**，overflow **140** | C-130 核心有牙 |
| **M-R3-15** | 手工起 4185 服务后同源码改动 | 同上（E2E_PORT 4185） | **1 passed** | `reuseExistingServer` 旁路 |
| **M-R3-16** | 临时 App 探针：RUNOFF `legalTargets=[2,6]` | `vitest ... __probe-app` | 按钮 `2..6` + 弃权 | RUNOFF 选项集错误 |
| **M-R3-17** | 临时 App 探针：60 秒时的 live region | 同上 | 文本含「时间到」 | 读屏公告内容错误 |

---

### 4. 验收标准逐条（Round 3）

| AC | 判定 | 一手证据 |
|---|---|---|
| 1 三块区域、阶段与天数 | **PASS（沿用前轮，证据 PARTIAL）** | e2e 主路径只验 heading，不验天数/阶段值；非阻塞 |
| 2 8 个术语悬停/聚焦 | **NEEDS WORK / OPEN** | 8 个标签在词汇表里；无 hover/focus 用例，删 handlers 仍绿（M-R3-8） |
| 3 术语来自 terms.ts、扫描 client | **NEEDS WORK / OPEN** | `<span>放逐</span>` 逃过扫描（M-R3-7） |
| 4 发言提示不代填 | **PASS** | 沿用 Round 2 的 `a11y.test.tsx:133-147`，本轮未重查 |
| 5 引导可关闭、刷新不再出现 | **PASS（实现）** | 沿用 Round 2；仍是 unmount/remount，无真刷新 e2e（非阻塞） |
| 6 三项发言状态 | **PASS（实现）** | 跨天回退 → M-R3-9 红；无 App 渲染用例（C-117 的残项） |
| 7 当前发言者由事件流推导 | **PASS（实现）** | 同上；`spokenSeats` 锁有牙 |
| 8 360px 无横向滚动 | **PASS** | 沿用 Round 2；C-130 的自动 build 让这条不再跑旧包 |
| 9 ≥1024px 桌面布局 | **PASS** | 沿用 Round 2；仍只断言列数（非阻塞） |
| 10 输入不遮挡轮次/倒计时/当前发言 | **PASS** | M-R3-4 红，重叠 30.39px |
| 11 纯键盘「发言 → 投票」 | **NEEDS WORK / OPEN** | DAY_VOTE 路径有 e2e 锁（M-R3-6 红），但测试用 `.focus()` 不是 Tab（M-R3-5 绿）；RUNOFF 选项集错误（M-R3-16） |
| 12 焦点可见 | **PASS** | 沿用 Round 2；焦点 e2e 仍测 UA 默认 outline（已知，非本轮八项） |
| 13 对比度 AA | **PASS** | 沿用 Round 2 |
| 14 倒计时/阵营/存活有文字 | **PARTIAL** | 倒计时/存活有；阵营仍无显式文字，`StatusBar`/公告仍显示原始枚举（C-128 未关闭） |
| 15 读屏身份/阶段/轮到谁 | **NEEDS WORK / OPEN** | IdCard 有 role（组件测试有牙）；live region 恒「时间到」、无 role、RUNOFF 原始枚举；无 App 集成测试（M-R3-13） |
| 15（整局入口） | **PARTIAL** | `gameId` 子项 Closed（M-R3-1）；玩家夜间动作仍由 `decide` 代打（Round 2 遗留，未在本轮八项内） |
| 16 不双写 | **PASS（行为）** | 沿用 Round 2；本轮未改路由/编排的写入路径 |

**测试计划**：`TEST-STRATEGY.md:332-345` 的 RFC-012 小节仍全部 `proposed`，六个 e2e 文件
仍不存在；本轮新增的覆盖没有回填。RFC §8.8 写「发言 → Tab 到投票按钮 → Enter」，
与 `game.spec.ts:186` 的 `.focus()` 不符；RFC §8.6 仍写「投票 UI 归 RFC-013」。这些属于
C-124 / C-131 的文档漂移，非阻塞，但会误导下一轮评审。

---

### 5. 五个维度

#### 5.1 RFC ADHERENCE — **NEEDS WORK**

- **已成立**：C-122 的 `gameId`（M-R3-1 红）、C-118 的输入框几何（M-R3-4 红）、
  C-130 的自动 build（M-R3-14 红）、跨天过滤（M-R3-9 红）、`onDraft` 回调（M-R3-10 红）、
  IdCard 技能/目标/剩余（M-R3-12 红）。
- **未成立 / 未锁**：C-116 的 AC-3 JSX 扫描与 hover/focus；C-119 的 Tab；C-127 的重投
  选项集与平票用例；C-120 的 App→`/input`→超时全链路；C-121/C-123 的 live region 内容
  与 App 集成。
- **新错误**：live region 在开局 60 秒时播「时间到」（C-132）。
- **未重查**：C-128 的原始枚举、C-122 的夜间动作、焦点 e2e 的 UA outline。

#### 5.2 RULES COMPLIANCE — **NEEDS WORK**

- **UI-1 / SEC-5**：通过。IdCard、VoteInput、Feed 都只消费投影；没有直接序列化状态。
- **UI-2**：**部分违反**。`OnboardingHints` 已改 `ROLE_LABELS`；但 `boardAnnouncement`
  仍输出 `DAY_VOTE_RUNOFF`，`StatusBar` 仍输出 `NIGHT` / `DAY_VOTE`（C-128，未关闭）。
- **UI-3**：通过（流式渲染未改）。
- **UI-4**：实现成立（Round 2 真实 60 秒探针）；回归锁只到 `onDraft` 回调，App 接线
  仍可被删而不红（M-R3-11）。
- **A11Y-1**：部分。Tab→投票没有真键盘锁；RUNOFF 的非法选项会让键盘用户投出必然被拒的票。
- **A11Y-2**：通过（沿用 Round 2）。
- **A11Y-3**：部分。倒计时/存活有文字；阵营仍无；live region 的「时间到」是错误文字。
- **A11Y-4**：通过（语义标签未改）。
- **TEST-1 / TEST-6**：**不通过**。八个计划 spec 仍 `proposed`；Tab、术语扫描、App 集成、
  平票重投、草稿全链路都没有测试。
- **DOC-1**：**不通过**。RFC §8.8 的「Tab」与代码不符；§8.6 的投票归属过期；
  TEST-STRATEGY 未回填；README 状态行仍停在 RFC-008 的进度。

#### 5.3 SECURITY — **PASS**

- 本轮改动没有扩大数据面：IdCard 只读投影；VoteInput 只提交自己的 `seat`；路由仍校验
  席位与版本；`/input` 仍校验 300 字。
- `as never` 的投票 target 是类型问题（`'abstain' | SeatId` 本可表达），不是注入面。
- 非阻塞旧项：`POST /play` 无频率限制（C-126）。

#### 5.4 PERFORMANCE — **PASS（本轮）**

- 公告从每秒更新改为 key 变化时更新，减少了 live region 的写次数；方向正确。
- 草稿仍每个字符一次 `POST /input`（无防抖），但这是 Round 2 的非阻塞建议，不是本轮回归。
- 每秒全量 `GET /api/games/:id` 的旧问题（C-126）未动，不在八项内。

#### 5.5 MAINTAINABILITY — **NEEDS WORK**

- **没有 App 集成测试**：删 IdCard、status 区、`onDraft` 接线都不红（M-R3-11 / M-R3-13）。
  这是本轮多个「组件有牙、界面没锁」的共同根因。
- **测试名与实现不符**：`键盘：Tab 能到投票按钮` 实际是 `.focus()`；下一轮读名字会误判。
- **RUNOFF 选项集**：`App` 手写 `aliveSeats.filter` 而不是用投影的 `legalTargets`，把
  「谁能被投」的规则复制到了客户端，违反「状态由投影推导」的方向。
- **IdCard 与 server `buildIdCard` 两套语义**：技能/目标在客户端手写，未复用 shared；
  长期会漂移。
- **新 CSS 类**：`.idcard__goal` / `.idcard__skills` / `.idcard__remaining` 没有样式，
  只有 `.idcard__extras` 被样式覆盖；功能不受影响，但观感与旁边的事实列表不一致。
- **文档漂移**：RFC §8.8、§8.6、TEST-STRATEGY、README 见 §5.2。

---

### 6. 结论

**Overall Risk Level: High。**

八项里 **3 项完全闭合**（C-122 的 `gameId`、C-118 的输入框几何、C-130 的自动 build），
**5 项只是部分修复**：C-127 的服务端/界面接线在，但重投选项集是错的且没有平票用例；
C-119 的投票路径有锁，但「Tab」是 `.focus()`；C-116 的八个词出现了，但扫描和 hover/focus
没锁；C-120 的跨天/回调有锁，但 App→`/input`→超时没锁；C-121/C-123 的身份卡内容有了，
但 live region 恒播「时间到」、缺 role、没有 App 集成测试。测试套件 79 files / 678 tests、
8/8 e2e 全绿，但这些绿灯没有覆盖上面这些退路——M-R3-2/3/5/7/8/11/13 都是「删掉行为仍然全绿」。

**Blocking Issues（必须修复后才能合并）**

1. **C-127（阻塞）· RUNOFF 的非法选项集与缺测试。** `App.tsx:150-153` 把
   `ctx.aliveSeats.filter(...)` 传给 VoteInput；重投阶段应传 `ctx.legalTargets`
   （只有并列者、无弃权）。当前会列出 3 个非法席位 + 弃权；点击后引擎 `INVALID_RUNOFF_TARGET`，
   路由不兑现通道，编排层 60 秒后再次提交弃权并继续空转。补「平票 → 玩家重投 → 只列并列者、
   无弃权」的用例。
2. **C-119（阻塞）· Tab→投票 e2e 不是 Tab。** `game.spec.ts:186` 用
   `voteButton.focus()`；M-R3-5 证明 `tabIndex={-1}` 仍绿。改成从发言框/页面起点按
   `Tab` 到投票按钮，再 `Enter`，并保留「投票后按钮消失」断言。
3. **C-116（阻塞）· AC-3 扫描与 AC-2 悬停/聚焦没锁。** 把 JSX 文本节点纳入
   `no-hardcoded-terms` 扫描；补八个词汇表 trigger 的 hover + focus tooltip 断言
   （或一条 `terms.spec.ts`），并让 M-R3-8 变红。
4. **C-132 / C-121 / C-123（阻塞）· live region 内容错误 + 无 App 集成测试。**
   `boardAnnouncement(view.view, 0)` 在 60 秒时播「时间到」；公告不含 role；RUNOFF 显示原始
   枚举。改成不含倒计时（或传节流后的真实 `remaining`）的中文公告，并把 role 放进文本；
   补一个用假 `ApiClient` 渲染 `App` 的集成测试，断言 IdCard、`role="status"` 的内容与
   节流（以及删除接线会红）。
5. **C-120（阻塞，测试）· App→`/input`→超时的全链路没有锁。** M-R3-11 删掉
   `onDraft={syncDraft}` 仍 43/43 绿。补 App 集成测试（假 `ApiClient` 断言 `draft()` 被调用）
   与服务端/可控制时钟的「超时后草稿文本进入 `SPEECH`」用例。

**Improvement Suggestions（非阻塞）**

1. `VoteInput` 只在「玩家是当前投票者、存活、未投票」时显示；用 `legalTargets` 而不是
   `aliveSeats`，并把「重投不可弃权」写进组件条件。
2. 去掉 `as never`：`VOTE.target` 用 `'abstain' | SeatId`，让编译器校验。
3. 草稿同步加 200–300ms debounce；`ApiClient.draft` 检查 `response.ok`，失败进 `app__error`。
4. 把 `boardAnnouncement` 的阶段文案统一走中文映射（`DAY_VOTE_RUNOFF` → 「重投」），
   `StatusBar` 同样处理；关闭 C-128。
5. IdCard 的技能/目标/剩余改为 shared 层的一份数据，客户端与服务端 `buildIdCard` 共用。
6. 给 `.idcard__goal` / `.idcard__skills` / `.idcard__remaining` 补上 `.idcard__facts`
   同款样式。
7. 把 `pnpm build` 放进 `scripts/test-e2e.mjs`，或本地也 `reuseExistingServer: false`，
   消除 M-R3-15 的旧 bundle 旁路。
8. 回填 `TEST-STRATEGY.md:332-345` 的 `Exists?` 与实际文件；修正 RFC §8.8 的「Tab」、
   §8.6 的投票归属；同步 README 状态行。
9. 修焦点 e2e：当前 Tab #1 落在 `.feed__list`，测的是 Chrome UA 的默认 outline；
   应聚焦 textarea/button 并断言应用自己的 3px `--accent`（Round 2 已记，未在本轮八项内）。

---

### 7. 探针恢复与最终门禁

探针前备份的 8 个文件与恢复后的 SHA-256（`git diff --exit-code` 为空）：

```text
b4db721a83d1b056b375bc0bc574585337d33aa8515ebf6dc4d4bb463798b9ca  src/server/orchestrator.ts
415d1de2d14da496b2fdec9fe471f712505c5dc6b1cf5fc12ba06a193f527983  src/client/App.tsx
10df1394944a0568dc4fff602563ff595f665fb5caf924b92fadafd1c4a758ac  src/client/components/VoteInput.tsx
1b1feb0e82013281424207b4ba7bb1467cedd4009daa3143dd3b622868920922  src/client/components/StatusBar.tsx
9b27d20cc94937a98afb0bfc1e5cca4b9701f7eec3326f811a12fd5aa61a40b1  src/client/components/SpeechInput.tsx
eb1dbebadd2590475993d8667c53ea9fc6c30a4ae8b6590dfac6d174f42b0d62  src/client/game-state.ts
801f88ca459eaea1545c835448579bd300a84120cb2e471881a188f60e634786  src/client/styles/global.css
d3dabdfe6aa2b990ed6e5641b3bb1aa68773e2f9eef5dc092b054280f6039c74  src/client/components/TermHint.tsx
01b6fdeb554cffd46351eecc9fa37f2f7747f213f572170136cfb404915e2acc  src/client/components/IdCard.tsx
```

`IdCard.tsx` 的探针在修改前漏做文件备份，已按原文逐字回填并用 `git diff --exit-code`
验证与 HEAD 一致（**未使用 `git checkout` / `git restore`**）；其余 8 个文件均从
`/tmp/howl-rfc012-r3-probes/backup/` 恢复。临时探针测试已删除；仓库内无残留；
`git status --porcelain` 为空；没有 `git commit`。

最终（恢复后）重跑：

```text
$ pnpm typecheck / lint / format:check / build → 全 exit 0
$ pnpm test → 79 files / 678 tests 全绿
$ pnpm test:e2e → 8 passed
```

**状态**：RFC-012 → **`Changes requested`**。

## Round 4 -- 2026-11-19

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 被评审提交：`0ce8b84 fix(rfc-012): 重投目标、默认 pending 与整页集成锁（Round 3）`。
> 评审开始时 HEAD `0ce8b84`，工作树 clean。结论：**Changes requested**。
>
> 本轮按用户点名的六组复核：C-127（重投 `VoteInput` + 用例）、投影默认 `pending`、
> C-119（真 Tab）、C-116（JSX 扫描 + 悬停/聚焦）、C-132（读屏公告 + `phaseLabel`）、
> C-121/C-123（整页集成测试）、C-120（草稿接线）。已关闭项（C-118 几何、C-122 的
> `gameId`、C-130 自动 build 等）不重查；但「修复引入的新回归」在本次复核范围内。
>
> **产品类型**：`PRD.md` §Product Type 为 **game（主）+ web app（交付形态）**。
> 本轮按该类型只做「对局 UI / 无障碍 / 真浏览器」相关检查；平台认证、帧预算、手柄、
> 账号、SEO、离线同步等显式跳过（见 `PRD.md` §Product Type 的不适用检查表），不另列
> N/A 行。

---

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `0ce8b84` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
BUILD_EXIT=0

$ pnpm test
 Test Files  80 passed (80)
      Tests  684 passed (684)
    Duration  32.96s
TEST_EXIT=0

$ pnpm test:e2e
Running 8 tests using 1 worker
  ✓  1 tests/e2e/game.spec.ts:12:3 › 整局界面 › 主路径：能开一局、看到状态条与席位、发言区可达 (352ms)
  ✓  2 tests/e2e/game.spec.ts:22:3 › 整局界面 › 360px 视口没有横向滚动 (292ms)
  ✓  3 tests/e2e/game.spec.ts:35:3 › 整局界面 › 1024px 视口用桌面布局（席位在侧栏） (310ms)
  ✓  4 tests/e2e/game.spec.ts:49:3 › 整局界面 › 手机视口下输入区不遮挡状态条 (365ms)
  ✓  5 tests/e2e/game.spec.ts:113:3 › 整局界面 › 焦点可见：Tab 之后焦点元素有可见 outline (253ms)
  ✓  6 tests/e2e/game.spec.ts:131:3 › 整局界面 › 对比度：正文与次要文字达到 AA (248ms)
  ✓  7 tests/e2e/game.spec.ts:172:3 › 整局界面 › 键盘：Tab 能到投票按钮，Enter 能投票 (338ms)
  ✓  8 tests/e2e/game.spec.ts:199:3 › 整局界面 › 键盘：Tab 能到发言区，Enter 能提交 (310ms)
  8 passed (5.1s)
E2E_EXIT=0
```

绿色不是结论。下面用定向变异逐项验证「用户声称已锁住的行为」是否真的会红；探针全部从
`/tmp/howl-rfc012-r4-probes/backup/` 的文件备份恢复（**未使用 `git checkout` / `git restore`**），
恢复后 `git status --porcelain` 为空；最终重跑门禁仍为 **80 files / 684 tests**、**8/8 e2e**。

---

### 1. 六组复核结论（先看这张表）

| 用户项 | 本轮结论 | 一句话证据 |
|---|---|---|
| **C-127** UI 选项集与用例 | **Closed（UI 层）** | 把 `App` 改回 `aliveSeats` → app.test **1 failed**（`投 3 号`）；`allowAbstain={true}` → app.test **1 failed**（`弃权`） |
| **投影默认 `pending`** | **行为可用，但引入 C-133（阻塞）** | 删掉路由默认值 → e2e 投票用例 **1 failed**（25s 等不到按钮）；非预言家在 `NIGHT_SEER` 拿到 `pending:'check'`（P-R4-1） |
| **C-119** 真 Tab | **Closed** | 给 `VoteInput` 按钮加 `tabIndex={-1}` → e2e **1 failed**（`Tab 到不了投票按钮`） |
| **C-116** JSX 扫描 + 悬停/聚焦 | **Closed** | `<span>放逐</span>` → 扫描 **1 failed**；删 `onMouseEnter` / `onFocus` → components **1 failed** |
| **C-132** 读屏公告 + `phaseLabel` | **Closed（核心）**；role 为残留 | 公告追加「时间到」→ app.test **1 failed**；RUNOFF 返回原始枚举 → app.test + game-state **2 failed** |
| **C-121/C-123** 整页集成测试 | **Closed（App 挂载锁）** | 删 `<IdCard>` → app.test **3 failed**；删 `role="status"` 区 → **2 failed**；删 `onDraft` → **1 failed** |
| **C-120** 草稿链路 | **App 接线 Closed；服务端全链路仍 Open（阻塞，测试）** | 删 `App` 的 `onDraft` → app.test **1 failed**；删路由的 `channels.setDraft` → server **233/233 仍绿** |
| **C-127** 重投来源与服务端分支 | **Open（阻塞，测试）** | `targets.ts` 回退成全部存活 → server/engine **518/518** + app **4/4 仍绿**；`playerPhase` 删 RUNOFF → server **233/233 仍绿** |
| **C-133（新）** 夜间 `pending` 泄漏 | **Open（阻塞，安全）** | 非预言家、引擎 `NIGHT_SEER`、投影 `phase:'NIGHT'`，GET 却返回 `pending:'check'`、`legalTargets:[1,2,3,4,5,6,8,9]` |

---

### 2. 逐项证据

#### 2.1 C-127：`VoteInput` 真的只吃 `ctx.legalTargets`，且选项集有用例

`src/client/App.tsx:150-158` 已改为：

```tsx
{ctx.phase === 'DAY_VOTE' || ctx.phase === 'DAY_VOTE_RUNOFF' ? (
  <VoteInput
    targets={ctx.legalTargets
      .filter((target) => typeof target === 'number' && target !== ctx.self.seat)
      .map((target) => Number(target))}
    allowAbstain={ctx.phase === 'DAY_VOTE'}
    onVote={vote}
  />
) : null}
```

`src/client/components/VoteInput.tsx:20-33` 只在 `allowAbstain` 为真时渲染「弃权」。
`tests/client/app.test.tsx:86-96` 用 `phase:'DAY_VOTE_RUNOFF'`、`legalTargets:[2]` 渲染
`App`，断言「投 2 号」存在、「投 3 号」与「弃权」不存在。

反向探针（**M-R4-1**）：把 `App` 的 `targets` 换回 `ctx.aliveSeats.filter(...)`：

```text
$ pnpm exec vitest run --project client tests/client/app.test.tsx
→ 1 failed / 3 passed
  expected <button>投 3 号</button> to be null
  tests/client/app.test.tsx:93
```

反向探针（**M-R4-2**）：把 `allowAbstain={ctx.phase === 'DAY_VOTE'}` 改成 `true`：

```text
→ 1 failed / 3 passed
  expected <button>弃权</button> to be null
  tests/client/app.test.tsx:94
```

界面层修复成立。**但「只有并列者」这个事实并不只由 `VoteInput` 决定**：`App` 拿的是
`ctx.legalTargets`，而 `legalTargets` 由 `src/server/project/targets.ts:28-29` 计算。
`tests/client/app.test.tsx` 自己伪造了 `legalTargets:[2]`，所以它锁的是「组件如何使用
`legalTargets`」，不是「投影在 RUNOFF 只给并列者」。见 §2.3。

#### 2.2 投影默认 `pending`：功能成立，但在夜间泄漏了精确子阶段（新 C-133）

`src/server/routes/games.ts:90-103`：

```ts
const pendingParsed = PendingQuerySchema.safeParse(request.query);
...
const pending = (pendingParsed.data.pending ??
  pendingForPhase(state.phase)) as PendingDecision | null;
const view: ProjectedContext = project({
  state,
  events: record.events,
  observer: record.playerSeat,
  pending,
});
```

**正向**：删掉默认值（改回 `?? null`）后，`pnpm exec playwright test -g "键盘：Tab 能到投票按钮"`
在 25 秒内等不到任何「投 N 号」按钮，**1 failed**（`game.spec.ts:185`）。说明投票按钮
确实依赖这个默认值，e2e 也覆盖了该依赖。

**但 `pendingForPhase` 是「阶段 → 决策类型」的全局映射，不区分观察者是不是当前行动者。**
`project()` 的 `phase` 会把夜间折叠成 `NIGHT`（`src/server/project/index.ts:104`），
正是为了避免 `NIGHT_SEER` / `NIGHT_WITCH` / `NIGHT_HUNTER_SHOOT` 泄漏角色存活状态
（RFC-007 §8.5 的 C-28）；而 `pending` 原样返回，绕过了这层折叠。

临时探针（**P-R4-1**，已删除）用真实 `buildApp` + 真实 `GET /api/games/:id`，把一局推进到
`NIGHT_SEER`，玩家是 7 号村民：

```text
enginePhase=NIGHT_SEER
observer=7
observerRole=villager
projectedPhase=NIGHT
pending=check
legalTargets=[1,2,3,4,5,6,8,9]
```

即：一个不是预言家的玩家，在看投影时就能知道「现在是预言家阶段」——等价于知道预言家
还活着并且在行动；夜里刀到猎人时，`pending:'shoot'` 更直接暴露猎人当夜被刀。这正是
`ProjectedPhase` 折叠与 RFC-007 C-28 要防的信息，也违反 `PRD.md` FR-11「玩家只能看到
自己的身份与自己角色的技能结果」的边界。

**这是本轮修复引入的新回归（C-133，阻塞）。** 推荐修法：路由只在「观察者就是当前行动者」
时传 `pendingForPhase`（`seatToSpeak(state) ?? nextActor(state) === record.playerSeat`），
否则传 `null`；同时补一条真实路由用例：非预言家观察者在 `NIGHT_SEER` 的 GET 中
`pending === null`、`legalTargets` 不给出任何角色阶段信息。注意 `App` 的 `VoteInput`
也要改成按 `ctx.pending`/目标为空时不渲染，否则轮到自己之前会只剩一个空「投票」标题。

#### 2.3 C-127 的来源与服务端分支：界面用例没有锁住真正的规则

**（a）投影来源。** 把 `src/server/project/targets.ts:28-29` 的 RUNOFF 分支回退成：

```ts
return [...alive, 'abstain'];
```

也就是把 Round 3 的原始缺陷重新放回去（重投列出全部存活席位 + 弃权）。实测：

```text
$ pnpm exec vitest run --project unit tests/server tests/engine
→ 56 files / 518 tests 全绿

$ pnpm exec vitest run --project client tests/client/app.test.tsx
→ 4/4 全绿
```

`tests/client/app.test.tsx` 的 `legalTargets:[2]` 是手写的，所以 `targets.ts` 回归不会
影响它；`tests/server/project/night-visibility.test.ts:142-150` 只测了 `DAY_VOTE` 的
「存活 + 弃权」，没有测 `DAY_VOTE_RUNOFF` 的「只有并列者、没有弃权」。
**Round 3 的 C-127 缺陷在来源层仍然可以原样回归而全量绿。**

**（b）服务端玩家分支。** 把 `src/server/orchestrator.ts:184-188` 的 `playerPhase`
删掉 `DAY_VOTE_RUNOFF`：

```ts
const playerPhase = state.phase === 'DAY_SPEECH' || state.phase === 'DAY_VOTE';
```

实测：

```text
$ pnpm exec vitest run --project unit tests/server
→ 26 files / 233 tests 全绿
```

`tests/server/game-loop.test.ts` 只有整局与 C-122 多局用例，没有「平票 → 重投 → 玩家输入
被消费」的用例；`tests/client/app.test.tsx` 渲染的是假投影，不经过 `runGame`。
Round 3 的 M-R3-2（删 RUNOFF 仍绿）在本轮原样复现。

**结论：** C-127 的界面选项集已修，但「重投规则从投影到玩家输入」的回归锁仍缺两块：
`targets.ts` 的 RUNOFF 分支、`playerPhase` 的 RUNOFF 分支。二者都属于 Round 3 明确要求
的「平票 → 重投」用例，**阻塞（测试）**。

#### 2.4 C-119 / AC-11：e2e 这次是真的按 Tab

`tests/e2e/game.spec.ts:172-197` 已经从 `.focus()` 改为：

```ts
let reached = false;
for (let hop = 0; hop < 40 && !reached; hop += 1) {
  await page.keyboard.press('Tab');
  reached = await voteButton.evaluate((element) => element === document.activeElement);
}
expect(reached, 'Tab 到不了投票按钮').toBe(true);
await page.keyboard.press('Enter');
```

反向探针（**M-R4-3**）：给 `VoteInput` 的每个按钮加 `tabIndex={-1}`：

```text
$ E2E_PORT=4190 pnpm exec playwright test -g "键盘：Tab 能到投票按钮"
→ 1 failed
  Error: Tab 到不了投票按钮
  tests/e2e/game.spec.ts:192
```

`.focus()` 的假绿已消失。**C-119 的 Tab 子项 Closed。**

#### 2.5 C-116：JSX 文本扫描与悬停/聚焦都有牙

`tests/security/no-hardcoded-terms.test.ts:63-72` 现在同时匹配字符串字面量与 JSX 文本：

```ts
const literal = new RegExp(`['"\`]\\s*${label}\\s*['"\`]`);
const jsxText = new RegExp(`>\\s*${label}\\s*<`);
if (literal.test(file.source) || jsxText.test(file.source)) {
  offenders.push(`${file.relativePath}: ${label}`);
}
```

反向探针（**M-R4-4**）：在 `StatusBar.tsx` 加 `<span>放逐</span>`：

```text
$ pnpm exec vitest run --project unit tests/security/no-hardcoded-terms.test.ts
→ 1 failed / 2 passed
  [ "components/StatusBar.tsx: 放逐" ] not to equal []
```

`tests/client/components.test.tsx:217-233` 新增了词汇表的 hover → 移开 → focus：

```ts
await user.hover(trigger);
...
await user.unhover(trigger);
...
trigger.focus();
```

反向探针（**M-R4-5**）：删掉 `TermHint.tsx` 的 `onMouseEnter` 与 `onFocus`：

```text
$ pnpm exec vitest run --project client tests/client/components.test.tsx
→ 1 failed / 13 passed
  Unable to find role="tooltip"
  tests/client/components.test.tsx:225
```

**C-116 的 JSX 扫描与悬停/聚焦子项 Closed。**

#### 2.6 C-132：倒计时与 RUNOFF 枚举修好了；role 仍不在公告里

`src/client/game-state.ts:96-119` 新增 `phaseLabel`，`boardAnnouncement` 不再接收
`remaining`，也不再拼倒计时：

```ts
case 'DAY_VOTE_RUNOFF':
  return '平票重投';
...
return `你是 ${ctx.self.seat} 号，第 ${ctx.day} 天，${phaseLabel(ctx.phase)}${
  speaking === null ? '' : `，轮到 ${speaking} 号发言`
}。`;
```

反向探针（**M-R4-6**）：给公告末尾加「时间到」：

```text
$ pnpm exec vitest run --project client tests/client/app.test.tsx
→ 1 failed / 3 passed
  expected '…轮到 1 号发言，时间到。' not to contain '时间到'
  tests/client/app.test.tsx:74
```

反向探针（**M-R4-7**）：把 `DAY_VOTE_RUNOFF` 改回返回原始 `phase`：

```text
$ pnpm exec vitest run --project client tests/client/app.test.tsx tests/client/game-state.test.ts
→ 2 failed / 12 passed
  expected '…DAY_VOTE_RUNOFF。' to contain '平票重投'
  tests/client/game-state.test.ts:117
```

**C-132 的核心（不再伪造倒计时、RUNOFF 中文化）Closed。**
残留：Round 3 的阻塞项还要求「把 role 写进公告」，当前公告仍只有「你是 1 号」（席位），
没有「村民 / 预言家」。身份现在由 `IdCard`（`aria-label="你的身份"` + `ROLE_LABELS`）
承载，`tests/client/components.test.tsx:186-214` 对女巫断言了技能/目标/剩余，因此按
AC-15 的字面「屏幕阅读器可读出身份、阶段、轮到谁」可以由「IdCard + status」组合满足；
**本轮不把它单列为阻塞**，但建议下一轮把 role 补进公告，或在 §8.9 明确记录这个取舍。

#### 2.7 C-121 / C-123：整页集成测试真的锁住了挂载点

`tests/client/app.test.tsx:64-84` 用假 `ApiClient` 渲染整页，断言：

- `屏幕阅读器` 区存在，文本含「你是 1 号」「第 2 天」，且不含「时间到」；
- RUNOFF 时显示「平票重投」；
- `IdCard` 的「你的身份」标题存在。

`tests/client/app.test.tsx:98-111` 断言输入后 `client.draft` 收到「我怀疑 2 号。」。

反向探针：

| 探针 | 注入 | 结果 |
|---|---|---|
| **M-R4-8** | 删 `App.tsx:138` 的 `<IdCard>` | app.test **3 failed / 1 passed**（`findByRole('heading','你的身份')` 等） |
| **M-R4-9** | 删 `App.tsx:143-145` 整个 `role="status"` 区 | app.test **2 failed / 2 passed**（`getByRole('status')`） |
| **M-R4-10** | 删 `SpeechInput` 的 `onDraft={syncDraft}` | app.test **1 failed / 3 passed**（`client.draft` 未调用） |
| **M-R4-7** | `phaseLabel` RUNOFF 回退 | app.test + game-state **2 failed** |

删掉任一处都会红，Round 3 的 M-R3-11 / M-R3-13 已不复现。**C-121/C-123 的 App 挂载锁
Closed。** 但测试名有漂移：`describe('AC-13 · 重投只列并列者')` 中 AC-13 实际是
WCAG 对比度；`describe('AC-11 · 草稿同步真的接上')` 中 AC-11 实际是键盘。建议改成
「F24 / RUL-2」或「UI-4」，避免下一轮按 AC 编号找证据时误判（非阻塞）。

#### 2.8 C-120：App → `/input` 的客户端一半有锁，服务端全链路仍没有

`App.tsx:52-58` 的 `syncDraft` 调用 `client.draft(gameId, text)`，`tests/client/app.test.tsx:98-111`
删掉 `onDraft` 会红（M-R4-10）。这一半成立。

但 `src/server/routes/games.ts:145` 的 `channels.setDraft(record.gameId, text)` 没有任何
端到端用例：现有 `tests/server/channels.test.ts:309-318` 只测 `HttpInputChannel` 自身的
「有草稿 → timeout 文本」；`tests/server/orchestrator.test.ts:345-435` 用**假 input** 测
「timeout 文本 → `SPEECH`」；没有一条用例从 `POST /input` 写入草稿、再让 `runGame` 在
60 秒超时后消费它。反向探针（**M-R4-14**）：删掉 `channels.setDraft(...)`：

```text
$ pnpm exec vitest run --project unit tests/server
→ 26 files / 233 tests 全绿
```

也就是说，路由把草稿静默丢弃，客户端测试（只到 `client.draft` 被调用）与服务端测试
都不会红；Round 3 的 M-R3-11 只是从「App 接线」升级成了「ApiClient 被调用」，没有覆盖
`/input → 通道 → 超时 → SPEECH` 的完整链路。**C-120 仍 Open（阻塞，测试）。**

#### 2.9 非阻塞：文档与测试计划漂移

- `TEST-STRATEGY.md:332-345` 的 RFC-012 计划仍全部 `proposed`，六个 e2e 文件名
  （`terms.spec.ts` / `onboarding.spec.ts` / `order.spec.ts` / `responsive.spec.ts` /
  `keyboard.spec.ts` / `a11y.spec.ts`）仍不存在；实际覆盖被合并进 `game.spec.ts` 与
  client tests。按 `TEST-1` 建议回填 `Exists?` 或记录等价覆盖。
- `README.md:12` 仍写「7 个 Reviewed、0 个 Changes requested、8 个 Not started」，
  与 `RFCS.md` 状态表不一致；本轮把 RFC-012 设为 `Changes requested` 后更明显。
- `app.test.tsx` 的 AC 编号漂移见 §2.7；`phaseLabel` 上方重复了一行 doc comment
  （`game-state.ts:94-95`），不影响行为。
- `reuseExistingServer: !CI` 的旧 bundle 旁路（Round 3 的非阻塞项）仍在；`ApiClient.draft`
  仍不检查 `response.ok`、草稿仍无防抖（Round 2 的非阻塞项）。这些不在本轮六项内，未重查。

---

### 3. 变异探针汇总

| 探针 | 注入的改动 | 定向命令 | 结果 | 证明 |
|---|---|---|---|---|
| **M-R4-1** | `App` 的 `VoteInput` 改回 `ctx.aliveSeats.filter(...)` | `vitest --project client app.test.tsx` | **1 failed / 3 passed**（`:93`） | RUNOFF 选项集有牙 |
| **M-R4-2** | `allowAbstain={true}` | 同上 | **1 failed / 3 passed**（`:94`） | RUNOFF 不弃权有牙 |
| **M-R4-3** | `VoteInput` 按钮 `tabIndex={-1}` | `playwright -g "键盘：Tab 能到投票按钮"` | **1 failed**（`:192`） | C-119 真 Tab 有牙 |
| **M-R4-4** | `StatusBar` 加 `<span>放逐</span>` | `vitest --project unit no-hardcoded-terms` | **1 failed / 2 passed** | JSX 扫描有牙 |
| **M-R4-5** | `TermHint` 删 `onMouseEnter` / `onFocus` | `vitest --project client components.test.tsx` | **1 failed / 13 passed** | 悬停/聚焦有牙 |
| **M-R4-6** | 公告末尾加「时间到」 | `vitest --project client app.test.tsx` | **1 failed / 3 passed**（`:74`） | 读屏无倒计时有牙 |
| **M-R4-7** | `phaseLabel` 的 RUNOFF 回退成原始枚举 | `vitest --project client app.test.tsx game-state.test.ts` | **2 failed / 12 passed** | RUNOFF 中文化有牙 |
| **M-R4-8** | 删 `App` 的 `<IdCard>` | `vitest --project client app.test.tsx` | **3 failed / 1 passed** | IdCard 挂载有牙 |
| **M-R4-9** | 删 `role="status"` 区 | 同上 | **2 failed / 2 passed** | 读屏区挂载有牙 |
| **M-R4-10** | 删 `onDraft={syncDraft}` | 同上 | **1 failed / 3 passed**（`:110`） | 草稿 App 接线有牙 |
| **M-R4-11** | 路由删掉 `pendingForPhase` 默认 | `playwright -g "键盘：Tab 能到投票按钮"` | **1 failed**（25s 无按钮，`:185`） | 默认 pending 是必要的 |
| **M-R4-12** | `targets.ts` RUNOFF 回退为 `[...alive,'abstain']` | `vitest --project unit tests/server tests/engine` + client app | **518/518 + 4/4 全绿** | 重投来源无锁 |
| **M-R4-13** | `playerPhase` 删 `DAY_VOTE_RUNOFF` | `vitest --project unit tests/server` | **233/233 全绿** | 服务端重投分支无锁 |
| **M-R4-14** | 路由删 `channels.setDraft(...)` | 同上 | **233/233 全绿** | 草稿服务端全链路无锁 |
| **P-R4-1** | 临时路由探针：真实 GET 到 `NIGHT_SEER` | `vitest --project unit __probe-pending-leak` | `pending='check'`；观察者是村民 | C-133 夜间泄漏 |
| **P-R4-2** | 静态：`boardAnnouncement` 只读 `ctx.self.seat`，无 role | `read game-state.ts:114-119` | 公告无身份名 | C-132 role 残留 |

所有探针改动均已恢复；临时测试已删除。恢复后的 SHA-256 见 §7。

---

### 4. 验收标准逐条（Round 4）

| AC | 判定 | 一手证据 |
|---|---|---|
| 1 三块区域、阶段与天数 | **PASS（沿用前轮）** | e2e 主路径；本轮未改布局 |
| 2 8 个术语悬停/聚焦 | **PASS** | `components.test.tsx:217-233` + M-R4-5 |
| 3 术语来自 `terms.ts`、扫描 client | **PASS** | `no-hardcoded-terms.test.ts:63-72` + M-R4-4 |
| 4 发言提示不代填 | **PASS（沿用）** | `a11y.test.tsx`，本轮未重查 |
| 5 引导可关闭、刷新不再出现 | **PASS（实现，沿用）** | `components.test.tsx`；仍无真刷新 e2e（非阻塞） |
| 6 三项发言状态 | **PASS（沿用）** | `game-state.test.ts`，本轮未重查 |
| 7 当前发言者由事件流推导 | **PASS（沿用）** | 同上 |
| 8 360px 无横向滚动 | **PASS（沿用）** | e2e |
| 9 ≥1024px 桌面布局 | **PASS（沿用）** | e2e |
| 10 输入不遮挡 | **PASS（沿用）** | 本轮未改 |
| 11 纯键盘「发言 → 投票」 | **PASS（本轮真 Tab）**；重投服务端覆盖另见 C-127 | M-R4-3 红；e2e 8/8 |
| 12 焦点可见 | **PASS（沿用）** | `a11y.test.tsx` + e2e |
| 13 对比度 AA | **PASS（沿用）** | e2e 与 `a11y.test.tsx` |
| 14 倒计时/阵营/存活有文字 | **PARTIAL（沿用 Round 3）** | 倒计时/存活有；阵营仍无显式文字；不在本轮六项内 |
| 15 读屏身份/阶段/轮到谁 | **PASS（按 AC 字面）**；role 不在公告，见 §2.6 | App 集成 + IdCard 组件 + M-R4-6/7/8/9 |
| 15（整局入口） | **PARTIAL（沿用 Round 3）** | 玩家夜间动作仍由 `decide` 代打；本轮未重查 |
| 16 不双写 | **PASS（沿用）** | 本轮未改路由/编排写入路径 |

`TEST-STRATEGY.md:332-345` 的 Exists 仍未回填，见 §2.9（非阻塞，但 `TEST-1` 要求）。

---

### 5. 五个维度

#### 5.1 RFC ADHERENCE — **NEEDS WORK**

- **已成立**：C-127 的 UI 选项集（M-R4-1/2）、C-119 的真 Tab（M-R4-3）、C-116 的
  JSX 扫描与悬停/聚焦（M-R4-4/5）、C-132 的无倒计时与 RUNOFF 中文化（M-R4-6/7）、
  C-121/C-123 的 App 集成（M-R4-8/9/10）、C-120 的 App 草稿接线（M-R4-10）、
  默认 pending 的功能必要性（M-R4-11）。
- **未成立 / 未锁**：C-127 的 `targets.ts` 来源与 `playerPhase` 服务端分支（M-R4-12/13）；
  C-120 的 `/input → 通道 → 超时 → SPEECH` 全链路（M-R4-14）；C-132 的 role 进公告。
- **新回归**：C-133 夜间 `pending` 泄漏（P-R4-1）。
- **未重查**：C-128 的 `FINISHED` 原始枚举、C-122 的玩家夜间动作、焦点 e2e 的 UA outline
  （沿用 Round 3，非本轮六项）。

#### 5.2 RULES COMPLIANCE — **NEEDS WORK**

- **UI-1 / SEC-5**：字面通过——`IdCard`、`VoteInput`、`Feed` 都消费 `project()` 的输出，
  没有直接序列化 `GameState`。但 `pending` 的默认值把隐藏阶段传回客户端，违反
  `PRD.md` FR-11 的信息边界与 RFC-007 C-28 的「夜里只告诉观察者天黑了」。
- **UI-2**：通过。`TERMS` / `ROLE_LABELS` 单一来源；`phaseLabel` 把 RUNOFF 中文化；
  `StatusBar` 也改用 `phaseLabel`。
- **UI-3**：通过（未改流式渲染）。
- **UI-4**：实现上客户端已调用 `/input`，但 `RULES TEST-1` 要求的端到端回归锁仍缺
  （M-R4-14）；`ApiClient.draft` 不检查 `response.ok`（非阻塞旧项）。
- **A11Y-1**：通过（真 Tab e2e）。
- **A11Y-2**：通过（沿用）。
- **A11Y-3**：部分——倒计时/存活有文字；阵营仍无；公告不含 role（但 IdCard 有）。
- **A11Y-4**：通过（语义标签未改）。
- **TEST-1 / TEST-6**：**不通过**。C-127 的来源/服务端分支、C-120 的全链路缺测试；
  `TEST-STRATEGY.md` 的 RFC-012 小节仍全部 `proposed`。
- **DOC-1**：**不通过**。RFC §8.9 把「RUNOFF 用例」写成已完成，但它只覆盖 UI 组件；
  `TEST-STRATEGY` 与 README 状态行仍漂移；`app.test.tsx` 的 AC 编号错位。

#### 5.3 SECURITY — **FAIL**

- **C-133（新）**：`GET /api/games/:id` 在夜间把 `pendingForPhase(state.phase)` 原样
  返回给任意观察者。真实探针：村民观察者在 `NIGHT_SEER` 拿到 `pending:'check'`；
  当夜刀到猎人时会拿到 `pending:'shoot'`。这泄漏「预言家/女巫/猎人是否活着、是否正在
  行动」，正是 RFC-007 C-28 用 `projectedPhaseOf` 折叠掉的隐藏信息。
- 非阻塞旧项：`POST /play` 无频率限制（C-126）；`?pending=` 查询仍可被任意客户端指定
  （它不能证明真实阶段，但建议与 actor 校验一起收紧）。

#### 5.4 PERFORMANCE — **PASS（本轮）**

- 公告从每秒更新改为 key 变化时更新，写 live region 的次数没有增加。
- 默认 `pending` 在路由里多一次 `pendingForPhase` 与投影计算，可忽略；投影仍是每秒全量，
  这是 C-126 的旧问题，不在本轮六项内。

#### 5.5 MAINTAINABILITY — **NEEDS WORK**

- **测试名/AC 编号错位**：`app.test.tsx` 把重投用例标成 AC-13（实际对比度）、把草稿标成
  AC-11（实际键盘）；下一轮按 AC 编号找证据会误判。
- **测试只到接线层**：App 集成证明 `client.draft` 被调用，但服务端 `channels.setDraft`
  删除仍全绿；`VoteInput` 的 `legalTargets` 由 fake 提供，`targets.ts` 回退仍全绿。
- **`App` 的 `vote` 仍有 `as never`**：`VOTE.target` 本可表达 `'abstain' | SeatId`，
  类型检查没有覆盖这个分支（Round 2 的非阻塞建议）。
- **文档漂移**：`TEST-STRATEGY.md`、`README.md` 见 §2.9。
- **重复过滤**：`App` 再次过滤 `target !== ctx.self.seat`，而 `legalTargetsOf` 的
  `DAY_VOTE` 已排除自己；RUNOFF 分支没有排除（引擎允许投自己），客户端这层过滤会让
  「自己也是并列者」时少一个合法选项——是否允许自投需要按 RUL-2 明确（非阻塞）。

---

### 6. 结论

**Overall Risk Level: High。**

本轮六组改动里，**C-119、C-116、C-121/C-123、C-132 的核心、C-127 的 UI 层、C-120 的
App 接线都真的修好了**，并且各自的变异探针都能打红；这是相较 Round 3 的实质进步。
但仍有三处阻塞：

1. **C-133（新，安全，阻塞）**：默认 `pending` 在夜间泄漏精确子阶段。真实探针
   `enginePhase=NIGHT_SEER / observerRole=villager / projectedPhase=NIGHT / pending=check`。
   必须改成「只有当前行动者才拿到 pending」，并补非行动者/夜间路由用例。
2. **C-127（阻塞，测试）**：`targets.ts` 的 RUNOFF 分支回退后 518/518 + 4/4 仍绿；
   `playerPhase` 删 RUNOFF 后 233/233 仍绿。需要一条「平票 → 重投 → 投影只给并列者 →
   玩家输入被消费」的用例，最好同时覆盖投影与服务端分支。
3. **C-120（阻塞，测试）**：删 `channels.setDraft` 后 233/233 仍绿；需要
   `/input → 通道草稿 → 60 秒超时 → SPEECH` 的可控时钟用例。

**Blocking Issues（必须修复后才能合并）**

1. **C-133 · 夜间 pending 泄漏。** `src/server/routes/games.ts:97-98` 对所有观察者使用
   `pendingForPhase(state.phase)`，绕过 `projectedPhaseOf` 的夜间折叠；真实探针见 §2.2。
2. **C-127 · 重投来源与服务端分支无锁。** `src/server/project/targets.ts:28-29` 与
   `src/server/orchestrator.ts:184-188` 的 RUNOFF 分支回退均全量绿；补测试（§2.3）。
3. **C-120 · 草稿全链路无锁。** `src/server/routes/games.ts:145` 的 `setDraft` 删除后
   server 233/233 绿；补可控时钟的超时用例（§2.8）。

**Improvement Suggestions（非阻塞）**

1. C-132：把 role 写进 `boardAnnouncement`（或记录 §8.9 的取舍），让一条公告同时含
   「身份 + 阶段 + 轮到谁」；同时给 App 集成测试补 role 断言。
2. 修正 `app.test.tsx` 的 AC 编号（重投 → AC-11 / RUL-2；草稿 → UI-4）。
3. 回填 `TEST-STRATEGY.md:332-345` 的 `Exists?` 与实际文件；同步 `README.md:12` 的
   RFC 状态行。
4. `VoteInput` 只在「玩家是当前行动者且未投票」时渲染（用 `ctx.pending`），避免轮次
   之外出现无效按钮；若允许 RUNOFF 自投，不要在客户端再过滤 self。
5. 去掉 `App.vote` 的 `as never`，让 `VOTE.target` 的类型覆盖 `'abstain' | SeatId`。
6. `ApiClient.draft` 检查 `response.ok`，草稿同步加 200–300ms 防抖（Round 2 旧建议）。
7. 清理 `game-state.ts:94-95` 重复的 doc comment。
8. 关闭 `reuseExistingServer` 旧 bundle 旁路（Round 3 非阻塞项）。

---

### 7. 探针恢复与最终门禁

探针前备份的 8 个源码文件与恢复后的 SHA-256（`git status --porcelain` 为空，
`sha256sum -c` 全部 OK）：

```text
589af85fdfe18affa52f113b0ec2a9c04b620dcc0df5053737a45851e1748240  src/client/App.tsx
d0f77365e0d855d63758d1ca78faf616806b88c1420aab4fe3dc68ac1d6cede5  src/client/components/VoteInput.tsx
c212c6a92537628f5a6da9ba6dc003944401f489349cef8d07ac0410725a3ea2  src/client/components/StatusBar.tsx
d3dabdfe6aa2b990ed6e5641b3bb1aa68773e2f9eef5dc092b054280f6039c74  src/client/components/TermHint.tsx
0052e449c42c0da5f160c46ed675371a1f8d1f2408526bab4ab4437e60efbf96  src/client/game-state.ts
be1e7819f0267df324a8b31607a0ae3fe2e889cd44bf6d503ff4da09adbb7c41  src/server/routes/games.ts
b4db721a83d1b056b375bc0bc574585337d33aa8515ebf6dc4d4bb463798b9ca  src/server/orchestrator.ts
67a6cba74716288f9ef77216d2b1148f19cbf46682265fb6dd9e0d83b3681b5e  src/server/project/targets.ts
```

临时探针测试 `tests/server/__probe-pending-leak.test.ts` 已删除；仓库内无残留；
`git status --porcelain` 为空；没有 `git commit`。

最终（恢复后）重跑：

```text
$ pnpm typecheck / lint / format:check / build → 全 exit 0
$ pnpm test → 80 files / 684 tests 全绿
$ pnpm test:e2e → 8 passed
```

**状态**：RFC-012 → **`Changes requested`**。

## Round 5 -- 2026-11-19

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 被评审提交：`2b01d1e fix(rfc-012): 夜间 pending 只给行动者、RUNOFF 与草稿回归锁（Round 4）`。
> 评审开始时 HEAD `2b01d1e`，工作树 clean。结论：**Changes requested**。
>
> 本轮按用户指示只复核 Round 4 的三个阻塞项：**C-133（安全）**、**C-127（投影 + 服务端重投分支）**、
> **C-120（草稿全链路）**。已关闭项（C-116 / C-118 / C-119 / C-121·C-123 / C-132 等）不重查；
> RFC-011 侧不重查；C-128 / C-129 / C-131 等非阻塞旧项沿用前轮记录。
>
> **产品类型**：`PRD.md` §Product Type 为 **game（主）+ web app（交付形态）**，沿用 Round 1 ~ 4 的
> 检查口径；平台认证、帧预算、手柄、账号、SEO、离线同步等显式跳过，不另列 N/A 行。

---

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `2b01d1e` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
BUILD_EXIT=0

$ pnpm test
 Test Files  80 passed (80)
      Tests  688 passed (688)
    Duration  31.47s
TEST_EXIT=0

$ pnpm test:e2e
Running 8 tests using 1 worker
  8 passed (5.2s)
E2E_EXIT=0
```

绿色不是结论。本轮用定向变异验证「Round 4 声称已锁住的行为」是否真的会红；探针全部从
`/tmp/howl-rfc012-r5-probes/backup/` 的文件备份恢复（**未使用 `git checkout` / `git restore`**），
恢复后 4 个文件 SHA-256 与探针前一致、`git status --porcelain` 为空；临时探针测试已删除；
最终重跑 **80 files / 688 tests**、**8/8 e2e** 全绿；没有 `git commit`。

> 附带核对：RFC §8.10 写「81 files / 688 tests」，实跑为 **80 files / 688 tests**（本轮新增的
> 用例都加在已有文件里，文件数不变）。这是文档数字漂移，非阻塞，但 `DOC-1` 要求改回 80。

---

### 1. 三项结论（先看这张表）

| 用户点名项 | 本轮结论 | 一句话证据 |
|---|---|---|
| **C-133** 夜间默认 `pending` 只给行动者 | **Closed（行为与回归锁）**；测试有非阻塞弱点 | 真实路由 `NIGHT_SEER` / 村民观察者 → `pending:null`、`legalTargets:[]`（P-R5-2）；回退成「所有人 pending」→ C-133 用例 **1 failed**（P-R5-1） |
| **C-127** 重投投影层 | **Open（阻塞，测试）** | 回退成 `[...alive,'abstain']` → 新用例 **1 failed**；回退成 `[...alive]`（**不含并列者过滤、也不含弃权**）→ 新用例仍 **1 passed**（M-R5-6）——「只含并列者」没有被锁住 |
| **C-127** 重投服务端玩家分支 | **Open（阻塞，测试）** | 删掉 `runGame` 里**活的** `DAY_VOTE_RUNOFF` 分支 → 27 files / **240 tests 全绿**、server+client **32/289 全绿**（M-R5-3）；`isPlayerPhase` 单测只锁住一个 `src/` 里**没有调用者**的 helper（M-R5-4） |
| **C-120** 草稿全链路 | **Closed** | 删路由 `channels.setDraft` → 新用例 **1 failed**（`{kind:'skip'}`，M-R5-5）；8 次重复运行 8/8 绿 |

**总判断**：三项里 **C-133 与 C-120 可以关闭**；**C-127 仍未修完**——不是行为坏了，而是 Round 4
要求的两把回归锁一把是「弱锁」（投影用例）、一把是「假锁」（只锁了死代码）。按 `AGENTS.md`
硬规则 3 / RULES `TEST-1`，这仍是阻塞。

---

### 2. 逐项证据

#### 2.1 C-133：安全行为确实修好了，回归锁也真的会红

**实现**（`src/server/routes/games.ts:94-101`）：

```ts
const actor = nextActor(state);
const defaultPending = actor === record.playerSeat ? pendingForPhase(state.phase) : null;
const pending = (pendingParsed.data.pending ?? defaultPending) as PendingDecision | null;
```

**正向**：临时探针 **P-R5-2** 用真实 `buildApp` + 真实 `GET /api/games/:id`，把一局推进到
`NIGHT_SEER`，玩家 3 号是村民：

```text
PROBE-C133-PLAYER {"playerSeat":3,"role":"villager"}
PROBE-C133-ENGINE-PHASE NIGHT_SEER
PROBE-C133-VIEW {"enginePhase":"NIGHT_SEER","projectedPhase":"NIGHT","pending":null,
                 "legalTargets":[],"observer":3,"observerRole":"villager"}
```

这正是 Round 4 的 P-R4-1 场景，泄漏已消失。

**回归锁**（M-R5-1）：把路由改回 `defaultPending = pendingForPhase(state.phase)`：

```text
$ pnpm exec vitest run --project unit tests/server/strengthen.test.ts -t "C-133"
→ 1 failed / 8 skipped
  AssertionError: expected [ 2, 3, 4, 5, 6, 7, 8, 9 ] to deeply equal []
  tests/server/strengthen.test.ts:342
```

同一变异下 P-R5-2 复现了 Round 4 的泄漏：

```text
PROBE-C133-VIEW {"enginePhase":"NIGHT_SEER","projectedPhase":"NIGHT","pending":"check",
                 "legalTargets":[1,2,4,5,6,7,8,9],"observer":3,"observerRole":"villager"}
```

**用户声明成立：「回退会给所有人 pending，探针会红」。** 行为与锁都通过。

**非阻塞弱点**（建议下一轮修，不改变本轮结论）：

1. **用例名说「不带 pending」，但一行 `pending` 断言都没有**。`tests/server/strengthen.test.ts:299-344`
   只断言 `legalTargets`，而且包在 `if (body.view.phase === 'NIGHT')` 里（`:341`）。现有夹具
   （seed 15 / playerSeat 1）落点是 `NIGHT_WOLVES`、玩家是**女巫**（P-R5-1），`pending:'kill'` 的
   `legalTargets` 非空，所以变异会红；但如果将来夜间顺序变化、夹具落到 `NIGHT_WOLF_CHAT`，
   `chat` 的 `legalTargets` 本来就是 `[]`，这条安全回归锁会**静默失效**。
   建议：把 `expect(body.view.phase).toBe('NIGHT')`、`expect(body.view.pending).toBeNull()` 移到
   `if` 外，并补 Round 4 建议的 **村民观察者 + `NIGHT_SEER`** 场景。
2. **`DAY_SPEECH` 的玩家拿不到默认 `pending:'speak'`**：`nextActor`（`orchestrator.ts:52-87`）没有
   `DAY_SPEECH` 分支，而 `runGame` 的当前行动者是 `seatToSpeak(state) ?? nextActor(state)`
   （`:188`）。当前没有消费者（`src/client` 不读 `ctx.pending`，发言框靠 `speakingSeat`），所以
   不影响行为；但 §8.10 的措辞「只有 `nextActor(state) === record.playerSeat`（即当前行动者本人）」
   与 `DAY_SPEECH` 的实际语义不一致。建议改成 `seatToSpeak(state) ?? nextActor(state)`。
3. `?pending=` 显式查询仍可被任意客户端指定（Round 4 的非阻塞旧项，未变）。它不是新泄漏
   （值由客户端自选，`legalTargetsOf` 只在 `vote` 时读 `state.phase`，`knownKillTargetOf` 只对
   女巫返回她自己的知识）；维持非阻塞。

#### 2.2 C-127：投影只锁了「不弃权」，服务端分支仍是一把假锁

Round 4 的要求是：「平票 → 重投 → 投影只给并列者 → 玩家输入被消费」。现在的新增覆盖是：

| 新增测试 | 位置 | 锁住了什么 |
|---|---|---|
| `legalTargetsOf(RUNOFF)` 只含并列者、不含弃权 | `tests/server/strengthen.test.ts:347-365` | 只锁住「不弃权」；**没锁住「只含并列者」** |
| `isPlayerPhase('DAY_VOTE_RUNOFF')` | `tests/server/orchestrator.test.ts:474-482` | **只锁住一个死代码 helper**；`runGame` 不使用它 |

**（a）投影用例的夹具让「只含并列者」没有被证明。**

夹具是 `runoff: [2,3]`、`aliveSeats: [1,2,3]`、观察者 1。于是「并列者」= `[2,3]`，「除观察者外
的所有存活席位」也正好是 `[2,3]`——两者在夹具里是同一个集合。

```text
# M-R5-2：RUNOFF 分支回退成 [...alive, 'abstain']
$ pnpm exec vitest run --project unit tests/server/strengthen.test.ts -t "C-127"
→ 1 failed / 8 skipped
  AssertionError: expected [ 2, 3, 'abstain' ] to deeply equal [ 2, 3 ]   # 有牙

# M-R5-6：RUNOFF 分支回退成 [...alive]（非并列者 + 不弃权）
$ pnpm exec vitest run --project unit tests/server/strengthen.test.ts -t "C-127"
→ 1 passed / 8 skipped                                                   # 假绿
```

M-R5-6 恰恰违反了 RUL-2 的核心「重投只能投并列者」，用例却全绿。修法很小：让夹具里有一个
**不在 runoff 的存活席位**，例如 `aliveSeats: [1,2,3,4]`、`runoff: [2,3]`、观察者 1，
期望 `[2,3]`；`[...alive]` 会得到 `[2,3,4]`，立刻红。

**（b）服务端重投分支仍然可以原样回归，且 `isPlayerPhase` 是死代码。**

`grep -rn "isPlayerPhase" src tests` 的结果：`src/` 只有定义（`orchestrator.ts:117-119`），
**没有任何调用者**；唯一引用是 `tests/server/orchestrator.test.ts:476`。`runGame` 仍在
`orchestrator.ts:193-196` 内联同一组相位判断：

```ts
const playerPhase =
  state.phase === 'DAY_SPEECH' ||
  state.phase === 'DAY_VOTE' ||
  state.phase === 'DAY_VOTE_RUNOFF';
```

所以「删掉 helper 里的 RUNOFF」会红，但「删掉真正生效的分支」不会：

```text
# M-R5-4：helper 删 RUNOFF（生产代码不用它）
$ pnpm exec vitest run --project unit tests/server/orchestrator.test.ts -t "C-127"
→ 1 failed / 9 skipped        # 只证明测试锁住了 helper

# M-R5-3：runGame 的内联分支删 RUNOFF（真正生效的代码）
$ pnpm exec vitest run --project unit tests/server
→ 27 files / 240 tests 全绿

$ pnpm exec vitest run tests/server tests/client
→ 32 files / 289 tests 全绿
```

这不是「少一个测试」而已。临时探针 **P-R5-3** 用真实引擎把一局推到
`DAY_VOTE_RUNOFF`（`runoff:[1,2]`、玩家 3 号存活），再跑真实 `runGame`：

```text
# 当前代码
PROBE-RUNOFF-STATE {"phase":"DAY_VOTE_RUNOFF","runoff":[1,2],"player":3,"playerAlive":true}
PROBE-RUNOFF-RESULT {"reads":["vote"],"decidedSeats":[1,2,4,5,7,8,9],
                     "playerVotes":[{"seat":3,"target":1}]}

# M-R5-3 之后（跑同一探针）
PROBE-RUNOFF-RESULT {"reads":[],"decidedSeats":[1,2,3,4,5,7,8,9], ...}
```

即：**当前行为是对的（玩家真的被问、真的投出 `VOTE_CAST`）；但删掉那个分支的瞬间，
`decide` 会替玩家投出重投票，而全量测试仍绿**。这正是 Round 4 的 C-127 回归，原样保留。

**结论：C-127 仍 Open（阻塞，测试）。** 修法二选一或都做：

1. 把 `runGame` 的内联判断换成 `isPlayerPhase(state.phase)`，让现有 helper 单测至少锁住调用点；
2. 补 P-R5-3 这样的 `runGame` 级用例：构造平票 → 断言 `input.read` 以 `kind:'vote'` 被调用、
   `decide` 没收到玩家席位、事件流里有玩家的 `VOTE_CAST`、没有 `INVALID_RUNOFF_TARGET` /
   `NOT_YOUR_TURN`。

#### 2.3 C-120：路由 → 通道 → 超时草稿现在有牙

新增 `tests/server/speech.test.ts:323-361`：

```ts
const pending = channels
  .forGame(gameId)
  .input.read({ seat: 1 as never, timeoutMs: 60, kind: 'speech' });

await app.inject({ method: 'POST', url: `/api/games/${gameId}/input`, ... });

expect(await pending).toEqual({ kind: 'timeout', text: '我怀疑 2 号。' });
```

反向探针（**M-R5-5**）删掉 `src/server/routes/games.ts:148` 的 `channels.setDraft(...)`：

```text
$ pnpm exec vitest run --project unit tests/server/speech.test.ts -t "C-120"
→ 1 failed / 14 skipped
  AssertionError: expected { kind: 'skip' } to deeply equal
                  { kind: 'timeout', text: '我怀疑 2 号。' }
```

这一次真实链路（路由 → 通道草稿 → 超时交回）被锁住了，反复 8 次运行 **8/8 通过**。
超时文本 → `SPEECH` 的后半段仍由既有的 C-110 用例覆盖
（`tests/server/orchestrator.test.ts:345-440`，「输入是 timeout 时，产出带该文本的 SPEECH」）；
两段合起来覆盖了 Round 4 要求的链路，因此 **C-120 可以关闭**。

非阻塞建议：

1. 60ms 是真实定时器，CI 高负载时有偶发超时先于 `POST` 到达的风险；用 fake timers 或注入
   `now` / `timeoutMs` 会更稳。
2. 若想一条用例看到 `SPEECH` 事件，可把 `runGame` 也接进这条链路（当前拆成两段，逻辑上等价，
   但下一轮按「全链路」找证据时要多跳一次文件）。

---

### 3. 变异与行为探针汇总

| 探针 | 注入的改动 | 定向命令 | 结果 | 证明 |
|---|---|---|---|---|
| **M-R5-1** | 路由默认 `pending` 改回对所有观察者 `pendingForPhase` | `vitest unit strengthen -t C-133` | **1 failed / 8 skipped**（`:342`，`[2..9] ≠ []`） | C-133 回归锁有牙 |
| **M-R5-2** | `targets.ts` RUNOFF → `[...alive,'abstain']` | `vitest unit strengthen -t C-127` | **1 failed / 8 skipped** | 投影锁住「不弃权」 |
| **M-R5-6** | `targets.ts` RUNOFF → `[...alive]`（非并列者、无弃权） | 同上 | **1 passed / 8 skipped** | **「只含并列者」没锁住** |
| **M-R5-3** | `runGame` 内联 `playerPhase` 删 `DAY_VOTE_RUNOFF`（生产分支） | `vitest unit tests/server` + `tests/server tests/client` | **27/240、32/289 全绿** | 服务端分支无锁 |
| **M-R5-4** | 只删 `isPlayerPhase` helper 的 RUNOFF（生产不用） | `vitest unit orchestrator -t C-127` | **1 failed / 9 skipped** | 单测只锁死代码 |
| **M-R5-5** | 路由删 `channels.setDraft(...)` | `vitest unit speech -t C-120` | **1 failed / 14 skipped** | C-120 有牙 |
| **P-R5-1** | 打印现有 C-133 用例落点 | `vitest unit __probe-r5` | `NIGHT_WOLVES` / 女巫 / `pending:null` / `legalTargets:[]` | 用例当前非空转，但未断言 `pending` |
| **P-R5-2** | 真实 GET 到 `NIGHT_SEER`，村民观察者 | 同上 | 修复后 `pending:null / legalTargets:[]`；M-R5-1 后 `pending:'check' / [1,2,4..9]` | C-133 行为正确 |
| **P-R5-3** | 真实平票 → RUNOFF → `runGame`，玩家 3 号 | 同上 | 修复后 `reads:['vote']`、玩家 `VOTE_CAST`；M-R5-3 后 `reads:[]`、`decide` 覆盖 3 号 | 行为正确但无锁 |

所有探针改动均已恢复；临时测试 `tests/server/__probe-r5.test.ts` 已删除。恢复后的 SHA-256 见 §6。

---

### 4. 五个维度

#### 4.1 RFC ADHERENCE — **NEEDS WORK**

- **C-133**：AC-11 / `PRD FR-11` / RFC-007 C-28 的信息边界现在成立；Round 4 的准确场景已实测。
- **C-120**：UI-4 / AC-6 的客户端到服务端草稿路径成立，且有回归锁。
- **C-127**：只完成了一半。投影来源的「只含并列者」没有被用例证明；`runGame` 的
  `DAY_VOTE_RUNOFF` 玩家分支仍无锁，且新 helper 未接入生产路径。§8.10 把「`isPlayerPhase`
  单测」当作服务端分支已锁的证据，不成立。
- 未重查（按用户指示）：C-116 / C-118 / C-119 / C-121·C-123 / C-132 等已关闭项。

#### 4.2 RULES COMPLIANCE — **NEEDS WORK**

- **TEST-1**：不通过。C-127 的两处（投影「只含并列者」、服务端玩家分支）仍是「改坏实现不红」。
- **TEST-6**：本轮无新增 e2e 需求；现有 8/8 绿，不重查。
- **DOC-1**：不通过。RFC §8.10 的「81 files」实为 80；「`isPlayerPhase('DAY_VOTE_RUNOFF')`
  单测」被写成服务端分支的锁，但 helper 没有调用者；`TEST-STRATEGY.md:332-345` 的 RFC-012
  小节仍全部 `proposed`（Round 4 非阻塞项，未重查，但 `TEST-1` 仍要求回填）。
- **UI-2 / UI-4 / SEC-5**：本轮三项涉及的路径通过；`project()` 仍是唯一输出口。

#### 4.3 SECURITY — **PASS（C-133 关闭）**

- 夜间默认 `pending` 的泄漏已修：真实路由探针 P-R5-2 在 `NIGHT_SEER`、村民观察者下
  `pending:null / legalTargets:[]`；回退探针（M-R5-1）会红。
- `?pending=` 显式查询仍是 Round 4 的非阻塞旧项，不构成新泄漏（客户端自选值；`vote` 只读
  `state.phase`，`knownKillTarget` 只对女巫返回她自己的知识）。
- 测试侧弱点（未断言 `pending`、`if` 包裹）记在 §2.1，属非阻塞加固。

#### 4.4 PERFORMANCE — **N/A（本轮无性能相关改动）**

- 路由每次 GET 多一次 `nextActor(state)`（纯内存扫描，O(席位)），可忽略。
- 每秒全量 `GET` + `project()` 是 C-126 的旧问题，不在本轮三项内，未重查。

#### 4.5 MAINTAINABILITY — **NEEDS WORK**

- **死代码 + 逻辑重复**：`isPlayerPhase`（`orchestrator.ts:117-119`）与 `runGame` 的内联条件
  （`:193-196`）是同一份规则的两份实现；单测锁住了死的那份，活的那份没有。这比单纯的
  「少一个测试」更危险：下一轮按测试名找证据会误判为已覆盖。
- **夹具鉴别力**：C-127 的投影用例把「并列者」取成了「除观察者外全部存活」，M-R5-6 证明
  它区分不了「只含并列者」与「全部存活」。
- **60ms 真实定时器**：C-120 用例有 CI 抖动风险（本轮 8/8 稳定）。
- **文档数字**：RFC §8.10 81 → 80；`README.md` 状态行的 CR 计数需要随本轮状态同步（见 §5）。

---

### 5. 结论

**Overall Risk Level: Medium。** 两个安全 / 数据完整性行为（C-133 夜间泄漏、C-120 草稿丢失）
已经真的修好并且有牙；剩余风险集中在**回归锁的鉴别力**：C-127 的投影用例锁不住「只含并列者」，
服务端玩家分支删掉后 289 条 server+client 用例仍全绿，且删掉后 AI 会替玩家投出重投票。

**Blocking Issues（必须修复后才能合并）**

1. **C-127（服务端分支）· 活代码无锁 + 死 helper 假锁。** `src/server/orchestrator.ts:193-196`
   的内联 `playerPhase` 删掉 `DAY_VOTE_RUNOFF` 后 27 files / 240 tests 全绿（M-R5-3）；
   `isPlayerPhase`（`:117-119`）在 `src/` 没有调用者，单测只锁住它（M-R5-4）。
   修法：`const playerPhase = isPlayerPhase(state.phase)`，并补 `runGame` 级平票 → 重投 →
   玩家 `VOTE_CAST` 用例。
2. **C-127（投影）· 夹具无法证明「只含并列者」。** M-R5-6（RUNOFF 返回 `[...alive]`）仍
   1 passed。修法：夹具加入一个不在 `runoff` 的存活席位（如 alive `[1,2,3,4]`、runoff
   `[2,3]`、观察者 1，期望 `[2,3]`）。

**Improvement Suggestions（非阻塞）**

1. **C-133 测试加固**：在 `tests/server/strengthen.test.ts:341` 的 `if` 外断言
   `view.phase === 'NIGHT'` 与 `view.pending === null`；补 Round 4 原场景（村民 / `NIGHT_SEER`），
   避免未来夜间顺序变化让锁静默失效。
2. **路由语义**：用 `seatToSpeak(state) ?? nextActor(state)` 作为默认 `pending` 的 actor 判定，
   让玩家自己的 `DAY_SPEECH` 轮也拿到 `pending:'speak'`（当前无消费者，纯一致性）。
3. **C-120 去抖**：用 fake timers 或注入 `timeoutMs`，避免 60ms 真实定时器在 CI 上偶发。
4. **删除或接线 `isPlayerPhase`**：不要留一个只有测试调用的导出。
5. **文档**：RFC §8.10 的 81 files → 80；README 状态行同步「1 个 Changes requested」；
   `TEST-STRATEGY.md:332-345` 的 `Exists?` 回填（Round 4 非阻塞项）。

---

### 6. 探针恢复与最终门禁

探针前备份的 4 个文件与恢复后的 SHA-256（`shasum -a 256 -c` 全部 OK，`git status --porcelain`
为空）：

```text
4296be7ef6ebcecb1209703b7436cf883b425cc915afddfd7c5b57c43df75670  src/server/orchestrator.ts
8887b7c3ea590b71da3e417ee96933ceb2647e6083386b45f0becf6a050e0c10  src/server/routes/games.ts
67a6cba74716288f9ef77216d2b1148f19cbf46682265fb6dd9e0d83b3681b5e  src/server/project/targets.ts
1eff6c8d4f4409a4a924583b269bb2c7e140b785c669952f323e41bba38ddbd1  tests/server/speech.test.ts
```

临时探针测试 `tests/server/__probe-r5.test.ts` 已删除；最终（恢复后）重跑：

```text
$ pnpm typecheck / lint / format:check / build → 全 exit 0
$ pnpm test → 80 files / 688 tests 全绿
$ pnpm test:e2e → 8 passed
```

**状态**：RFC-012 → **`Changes requested`**（C-127 两项阻塞）。

## Round 6 -- 2026-11-19

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 被评审提交：`840916f fix(rfc-012): isPlayerPhase 接进 runGame、平票用例与夹具（Round 5）`。
> 评审开始时 HEAD `840916f`，工作树 clean。结论：**Reviewed**。
>
> 本轮按用户指示**只复核 Round 5 的两个阻塞项与一处加固**：**C-127(a)**（投影夹具加入不在
> runoff 的存活席位）、**C-127(b)**（`runGame` 调 `isPlayerPhase` + 平票重投的 runGame 级用例）、
> **C-133**（断言移出 `if` 并补 `pending === null`）。已关闭项（C-116 / C-118 / C-119 / C-120 /
> C-121·C-123 / C-130 / C-132 等）不重查；C-124 ~ C-126 等非阻塞项沿用前轮记录，本轮不重新验收。
>
> **产品类型**：`PRD.md` §Product Type 为 **game（主）+ web app（交付形态）**，沿用 Round 1 ~ 5
> 的检查口径；平台认证、帧预算、手柄、账号、SEO、离线同步等显式跳过，不另列 N/A 行。

---

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `840916f` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
BUILD_EXIT=0

$ pnpm test
 Test Files  80 passed (80)
      Tests  689 passed (689)
   Duration  34.00s
TEST_EXIT=0

$ pnpm exec vitest run --project unit --coverage
 Test Files  68 passed (68)
      Tests  606 passed (606)
All files        |   96.46 |    92.85 |   97.38 |   96.96 |
COVERAGE_EXIT=0

$ E2E_PORT=4201 pnpm test:e2e
Running 8 tests using 1 worker
  ✓  1 tests/e2e/game.spec.ts:12:3 › 整局界面 › 主路径：能开一局、看到状态条与席位、发言区可达 (412ms)
  ✓  2 tests/e2e/game.spec.ts:22:3 › 整局界面 › 360px 视口没有横向滚动 (289ms)
  ✓  3 tests/e2e/game.spec.ts:35:3 › 整局界面 › 1024px 视口用桌面布局（席位在侧栏） (263ms)
  ✓  4 tests/e2e/game.spec.ts:49:3 › 整局界面 › 手机视口下输入区不遮挡状态条 (326ms)
  ✓  5 tests/e2e/game.spec.ts:113:3 › 整局界面 › 焦点可见：Tab 之后焦点元素有可见 outline (235ms)
  ✓  6 tests/e2e/game.spec.ts:131:3 › 整局界面 › 对比度：正文与次要文字达到 AA (268ms)
  ✓  7 tests/e2e/game.spec.ts:172:3 › 整局界面 › 键盘：Tab 能到投票按钮，Enter 能投票 (420ms)
  ✓  8 tests/e2e/game.spec.ts:199:3 › 整局界面 › 键盘：Tab 能到发言区，Enter 能提交 (310ms)

  8 passed (5.2s)
E2E_EXIT=0
```

绿色不是结论。本轮用定向变异验证「Round 5 声称已锁住的行为」是否真的会红；探针全部从
`/tmp/howl-rfc012-r6-probes/backup/` 的文件备份恢复（**未使用 `git checkout` / `git restore`**），
恢复后 5 个源码/测试文件 SHA-256 与探针前一致、`git status --porcelain` 为空；临时日志已
恢复；没有 `git commit`。最终重跑仍为 **80 files / 689 tests**、**8/8 e2e** 全绿。

---

### 1. 三项复核结论（先看这张表）

| 用户项 | 本轮结论 | 一句话证据 |
|---|---|---|
| **C-127(a)** 投影夹具加非并列存活席位 | **Closed** | 夹具 `alive [1,2,3,4]`、`runoff [2,3]`、观察者 1；回退成 `[...alive]` → 用例 **1 failed**（`[2,3,4] ≠ [2,3]`，M-R6-1）；回退成 `[...alive,'abstain']` → **1 failed**（M-R6-2） |
| **C-127(b)** `runGame` 调 `isPlayerPhase` + 真平票 runGame 用例 | **Closed** | 真实夹具落点 `DAY_VOTE_RUNOFF`、`runoff:[2,3]`、`playerSeat:2`；探针 `kinds:["vote"]`、`aiCoveredPlayer:false`；删 helper 的 RUNOFF → **1 failed**（M-R6-3）；把调用点换回无 RUNOFF 的内联判断 → **1 failed**（M-R6-4） |
| **C-133** 断言移出 `if` + `pending === null` | **Closed（加固成立）** | `strengthen.test.ts:342-344` 已无条件断言 `phase==='NIGHT'`、`pending===null`、`legalTargets===[]`；回退成对所有观察者给 `pendingForPhase` → **1 failed**（`null ≠ 'kill'`，M-R6-5） |

**总判断**：Round 5 的两项阻塞都已闭合，且不是「代码对了、锁没牙」：三处目标回归各自
都能打红；C-133 的断言也不再可能因夜间夹具漂移而静默失效。本轮改动没有生产行为变化
（`runGame` 只是从内联条件改为调用既有 helper），新增的 154 行均为测试。

---

### 2. 逐项证据

#### 2.1 C-127(a)：投影夹具现在能区分「并列者」与「全部存活」

`tests/server/strengthen.test.ts:348-367` 的夹具已改为：

```ts
seats: [
  { seat: 1, alive: true, role: 'villager' },
  { seat: 2, alive: true, role: 'villager' },
  { seat: 3, alive: true, role: 'villager' },
  { seat: 4, alive: true, role: 'villager' },   // 活着，但不在 runoff
],
runoff: [2, 3],
...
const targets = legalTargetsOf(state, 'vote', [1, 2, 3, 4] as never, 1 as never);
expect(targets).toEqual([2, 3]);
expect(targets).not.toContain('abstain');
```

`src/server/project/targets.ts:29` 的 RUNOFF 分支仍返回 `[...(state.runoff ?? [])]`。两个反向探针：

```text
# M-R6-1：RUNOFF 回退成 [...alive]
$ pnpm exec vitest run --project unit tests/server/strengthen.test.ts -t "C-127"
→ 1 failed | 8 skipped (9)
  AssertionError: expected [ 2, 3, 4 ] to deeply equal [ 2, 3 ]
  tests/server/strengthen.test.ts:365

# M-R6-2：RUNOFF 回退成 [...alive, 'abstain']
→ 1 failed | 8 skipped (9)
  AssertionError: expected [ 2, 3, 4, 'abstain' ] to deeply equal [ 2, 3 ]
```

Round 5 的 M-R5-6（`[...alive]` 仍 1 passed）已不再复现。**C-127(a) Closed。**
4 号这个「存活但不在 runoff」的席位正是鉴别力所在：它让「只含并列者」与「全部存活」
不再是同一个集合。

#### 2.2 C-127(b)：`runGame` 的 RUNOFF 分支现在真的被锁住了

生产代码（`src/server/orchestrator.ts:193`）已改为：

```ts
const playerPhase = isPlayerPhase(state.phase);
```

helper 本身（`:117-119`）包含 `DAY_VOTE_RUNOFF`；它在 `src/` 里再也不是死代码。新增用例
`tests/server/orchestrator.test.ts:485-636` 用真实 `GameRegistry` 把一局推到平票重投，再用
真实 `runGame` 推进。临时打印夹具与结果（已恢复）：

```text
PROBE-R6-FIXTURE {"phase":"DAY_VOTE_RUNOFF","runoff":[2,3],
                  "alive":[2,3,4,5,6,7,8,9],"playerSeat":2,"playerRole":"wolf"}
PROBE-R6-RESULT  {"kinds":["vote"],"aiCoveredPlayer":false,"playerSeat":2}
```

即：这是**真平票**（`runoff:[2,3]`），不是伪造的投影；玩家（2 号）是重投的第一个行动者；
`input.read` 确实以 `kind:'vote'` 被调用；`decide` 没有收到玩家席。

两个方向的变异：

```text
# M-R6-3：isPlayerPhase 删掉 DAY_VOTE_RUNOFF（helper 是生产路径）
$ pnpm exec vitest run --project unit tests/server/orchestrator.test.ts -t "平票重投"
→ 1 failed | 10 skipped (11)
  AssertionError: expected [] to include 'vote'
  tests/server/orchestrator.test.ts:634

# M-R6-4：把 runGame 的调用点换回「无 RUNOFF」的内联判断（helper 保持完整）
→ 1 failed | 10 skipped (11)
  AssertionError: expected [] to include 'vote'
```

M-R6-3 复现 Round 5 的 M-R5-3 场景：删掉生产路径的 RUNOFF 后，`input.read` 不再被调用，
`decide` 会接管玩家席；新用例在第一条断言就打红。M-R6-4 进一步证明 `runGame` 真的走了
helper，而不是另有一份内联实现。**C-127(b) Closed。**

补充说明：用例里的 `read` 对 `kind:'vote'` 返回 `{ kind:'speak', text:String(a) }`，
这不是错误——`src/shared/channels.ts:13-14` 的 `PlayerInput` 本来就没有 `vote` 变体，
投票目标约定放在 `text` 里，`playerAction` 也是这么解析的（`:243-253`）。

#### 2.3 C-133：断言已移出条件，且回退会红

`tests/server/strengthen.test.ts:342-344` 现在是：

```ts
expect(body.view.phase).toBe('NIGHT');
expect(body.view.pending).toBeNull();
expect(body.view.legalTargets).toEqual([]);
```

不再包在 `if (body.view.phase === 'NIGHT')` 里；如果夜间夹具漂移到别的相位，用例会明确失败，
而不是静默跳过。反向探针（M-R6-5）把 `src/server/routes/games.ts:100` 改回对所有观察者
`pendingForPhase(state.phase)`：

```text
$ pnpm exec vitest run --project unit tests/server/strengthen.test.ts -t "C-133"
→ 1 failed | 8 skipped (9)
  AssertionError: expected null but received "kill"
  tests/server/strengthen.test.ts:343
```

`pending` 断言本身有牙，且当前夹具（`NIGHT_WOLVES` / 玩家 1 号女巫）不再依赖
`legalTargets` 的非空性来间接证明泄漏。**C-133 的加固成立。**

#### 2.4 非阻塞观察（不改变 Reviewed 结论）

1. **`tests/server/orchestrator.test.ts:606-609` 的早期 `return` 仍可能静默跳过。**
   如果未来引擎/夹具变化使首轮投票不再并列，用例会直接 `return` 并以绿色结束。实测
   （M-R6-P2，仅改测试目标分配、不改生产代码）：把所有票集中投给 `a` 后，夹具相位变成
   `NIGHT_WOLF_CHAT`，用例仍 **1 passed**。建议把 `return` 换成
   `expect(afterVote.phase).toBe('DAY_VOTE_RUNOFF')` 或 `throw`，让夹具漂移可见。
   当前夹具确实是 `DAY_VOTE_RUNOFF`，所以这是**加固建议**，不是本轮的功能缺陷。
2. **注释与实际席位不符**：`tests/server/orchestrator.test.ts:490` 写「玩家坐 1 号」，
   探针实际 `playerSeat:2`（循环创建对局直到玩家是狼）。建议改成「玩家坐到任意狼席（当前为 2 号）」。
3. **新用例没有断言事件流**：它只断言 `read('vote')` 与 `decide` 不覆盖玩家席，没有断言
   玩家重投票产生了 `VOTE_CAST`、也没有断言无 `INVALID_RUNOFF_TARGET` / `NOT_YOUR_TURN`。
   Round 5 的建议里包含这些；它们不是本轮用户声明的判据，故记为非阻塞。
4. **`as never` 与 150 行夹具**：测试用大量 `as never` 和手工推进构造平票，类型检查帮不上忙；
   可抽一个 `driveToRunoff(playerSeat)` helper，降低后续维护成本。
5. **文档残项**：RFC §8.11 的「80 files / 689 tests」与实跑一致；但 §8.10 仍写
   「81 files / 688 tests」，`README.md:12` 的 RFC 计数仍是「11 Reviewed、1 Changes requested、
   4 Not started」，`TEST-STRATEGY.md:332-345` 的 RFC-012 行仍全部 `proposed`。这些是
   C-124 / C-131 的旧非阻塞项，不在本轮复核范围，但 RFC-012 转 `Reviewed` 后计数应同步为
   「12 Reviewed、0 Changes requested、4 Not started」。

---

### 3. 五个维度（按本轮改动范围）

#### 3.1 RFC ADHERENCE — **PASS**

- C-127 的两半（投影只含并列者、runGame 的 RUNOFF 玩家输入）都成立，且各自有变异探针证明；
- C-133 的夜间信息边界保持成立，断言加固后不再有静默失效的入口；
- 没有新增范围外功能；`runGame` 的改动是与原内联条件等价的重构，`git diff` 只改了这一行
  生产代码（`src/server/orchestrator.ts:193`）；
- 没有未记录的新偏离。RFC §8.11 的记录与实跑一致（80 files / 689 tests）。

#### 3.2 RULES COMPLIANCE — **PASS（本轮范围）**

- **TEST-1**：C-127(a) / C-127(b) 的回归锁都能打红；C-133 的 `pending` 断言也能打红。
  这是本轮的核心判据，通过。
- **TEST-6**：本轮没有新增用户可见功能；e2e 仍 8/8，不涉及新的 Must 主路径，N/A。
- **DOC-1**：§8.11 的验证数字正确；§8.10 的 81/688 与 §8.6 等旧文档残项仍是 C-124 的
  非阻塞范围，未被本轮引入。
- **SEC-5 / UI-1**：本轮没有改投影输出口；C-133 的默认 `pending` 仍只给当前行动者。

#### 3.3 SECURITY — **PASS**

- 夜间 `pending` 只给当前行动者（`routes/games.ts:99-100`）；M-R6-5 证明回退会红。
- 新测试只读/写测试内 registry；没有扩大 HTTP 面，也没有把完整状态暴露给客户端。
- `?pending=` 显式查询仍可由客户端指定（Round 4 / 5 的非阻塞旧项，未变），不构成本轮新风险。

#### 3.4 PERFORMANCE — **N/A**

- 本轮没有生产性能改动；`isPlayerPhase` 是 O(1) 字符串比较，`runGame` 的调用次数不变。
- C-126 的每秒全量 GET / `project()` 是旧非阻塞项，未在本轮范围内。

#### 3.5 MAINTAINABILITY — **NEEDS WORK（非阻塞）**

- 新用例的早期 `return` 是**可静默通过**的入口（§2.4 第 1 条），建议改成断言；
- 注释「玩家坐 1 号」与实际 2 号不符；
- 150 行手工构造 + 大量 `as never`，可读性和类型安全都有改进空间；
- 未断言玩家重投的事件流（`VOTE_CAST` / 无 `INVALID_RUNOFF_TARGET`）；
- 这些都是测试质量问题，不影响本轮「行为已锁住」的结论，故不阻塞 `Reviewed`。

---

### 4. 结论

**Overall Risk Level: Low（本轮改动范围）。** Round 5 的两项阻塞都是「测试锁没有鉴别力」
的问题，本轮已用夹具和非死代码调用点修复；三组反向变异全部打红，全量 80 files / 689 tests
与 8/8 e2e 全绿。生产代码只改了一行等价重构，没有可见行为变化。

**Blocking Issues（必须修复后才能合并）**

- 无。

**Improvement Suggestions（非阻塞）**

1. 把 `tests/server/orchestrator.test.ts:606-609` 的 `return` 换成
   `expect(afterVote.phase).toBe('DAY_VOTE_RUNOFF')`，避免夹具漂移时静默通过。
2. 修正 `:490` 的「玩家坐 1 号」注释（当前实际是 2 号），或改成从 `playerSeat` 动态生成。
3. 在 runGame 用例里补事件流断言：玩家重投产生 `VOTE_CAST`、无
   `INVALID_RUNOFF_TARGET` / `NOT_YOUR_TURN`，并断言 `runoff` 含玩家席。
4. 抽 `driveToRunoff` 夹具 helper，减少 150 行 setup 与 `as never`。
5. 顺手把 RFC §8.10 的「81 files / 688 tests」改成 80/689；RFC-012 转 Reviewed 后同步
   `README.md:12` 的「12 Reviewed、0 Changes requested、4 Not started」；
   `TEST-STRATEGY.md:332-345` 的 `Exists?` 回填仍是 C-131 的旧非阻塞项。
6. C-133 可再补一条 `NIGHT_SEER` / 村民观察者的真实路由用例（Round 5 建议），
   让「折叠后相位 + pending」在另一条夜间路径上也有锁；当前用例已足以证明行为。

---

### 5. 探针恢复与最终门禁

探针前备份的 5 个源码/测试文件与恢复后的 SHA-256（`shasum -a 256 -c` 全部 OK，
`git status --porcelain` 为空）：

```text
96f0224e4304a95dcd8166044adaa1deeeefda94bb031b8fd3dbc85f10331b76  src/server/orchestrator.ts
67a6cba74716288f9ef77216d2b1148f19cbf46682265fb6dd9e0d83b3681b5e  src/server/project/targets.ts
8887b7c3ea590b71da3e417ee96933ceb2647e6083386b45f0becf6a050e0c10  src/server/routes/games.ts
d71f3057a3f1ec76cab29fcbac17deb5684d645e624a977a629425190d6e3024  tests/server/strengthen.test.ts
e1048155aa71f796f9c168d4a00bfcb016e43875e2587e3b1e7ae2d036641880  tests/server/orchestrator.test.ts
```

本轮临时改动（含测试内的 `PROBE-R6-FIXTURE` / `PROBE-R6-RESULT` 日志、M-R6-P2 的投票目标
修改）全部从 `/tmp/howl-rfc012-r6-probes/backup/` 恢复；**没有使用 `git checkout` /
`git restore`**；临时探针测试没有写入仓库；没有 `git commit`。

最终（恢复后）重跑：

```text
$ pnpm typecheck / lint / format:check / build → 全 exit 0
$ pnpm test → 80 files / 689 tests 全绿
$ pnpm test:e2e → 8 passed
```

**状态**：RFC-012 → **`Reviewed`**。

## Round 7 -- 2026-12-17

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 评审时 HEAD `4385b37`，工作树 clean。
> 结论：**Changes requested**（5 条阻塞：C-279 ~ C-283，见下表）。
>
> **本轮范围（按 lead 指令的窄复核）**：Round 6 的 `840916f` 之后，`88feca0`
> （RFC-018 狼队聊天室）把 RFC-012 置为 `Spec changed`；此后 RFC-018 / 019 / 020 / 021 /
> 022 / 024 / 025 / 026 / 027、CR-020 / 021 与 RFC-011 的通道 / 计时更新都没有再经过
> RFC-012 评审。本轮只核对与 **UI / 通道 / 舞台** 相关的这些 delta：服务端权威计时与
> TurnGate / VoiceGate、狼队聊天室与自由投票、警长 UI、遗言、Galgame 语音舞台、
> 关键结果弹窗、设置菜单及 CR-020 / 021 的界面修复。Round 1 ~ 6 已关闭的 C-116 ~ C-133
> 与 C-127 / C-133 的旧结论**不重查**；旧的非阻塞项不重新裁决（但旧问题若被本轮
> delta 变成事实冲突，仍按本轮当前规格记录）。

---

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `4385b37` · 评审开始时工作树 clean。

```text
$ pnpm typecheck                         → TYPECHECK_EXIT=0
$ pnpm lint                              → LINT_EXIT=0
$ pnpm format:check                      → All matched files use Prettier code style! / FORMAT_EXIT=0
$ pnpm build                             → BUILD_EXIT=0
$ pnpm test
  Test Files  125 passed (125)
       Tests  1217 passed (1217)
  Test Files  7 passed (7)
       Tests  35 passed (35)             → TEST_EXIT=0
$ E2E_PORT=4231 pnpm test:e2e            → 21 passed (4.7m) / E2E_EXIT=0
$ pnpm exec vitest run --project unit --coverage → COVERAGE_EXIT=0
```

产品类型仍为 `PRD.md` §Product Type 的 **game（主）+ web app（交付形态）**；沿用 Round 1 ~ 6
的检查口径。平台认证、移动 App、SEO 等不适用的维度跳过。

### 1. 本轮登记（先看这张表）

| # | 判定 | 证据摘要 |
|---|---|---|
| **C-279** | **Open（阻塞）** | RFC-012 的 §1 ~ §7 / AC / Rules 头仍停在 Round 6 之前；`git diff --stat 840916f..HEAD` 对该 RFC 只有 **76 insertions / 1 deletion**，全部是 §8 末尾追加的笔记。正文反而有多处与现行 RULES / 代码相反的陈述（50 秒、10 秒、每狼一句、空 `WOLF_CHAT` 推进、投票 UI 未做）。 |
| **C-280** | **Open（阻塞）** | `TEST-STRATEGY.md:424-437` 的 RFC-012 小节仍是旧计划：6 个 `tests/e2e/{terms,onboarding,order,responsive,keyboard,a11y}.spec.ts` 全不存在，却标 `existing`；没有整局入口 / 不双写 / 新 UI / TurnGate / VoiceStage 的行；`:126` 仍写 15 AC / 8 行。 |
| **C-281** | **Open（阻塞）** | 1100×800 真浏览器：`.app__main` 仍是两列（`280px 784px`），但 `.seats` / `.seat__button` 数均为 **0**——席位列表已经被收进 ESC 菜单，不再在侧栏。AC-9「席位列表为侧栏」失败；`game.spec.ts:37-48` 只数列数，仍绿（假绿）。 |
| **C-282** | **Open（阻塞）** | `GameMenu` 的 `role="dialog" aria-modal="true"` 打开后不聚焦到内部，也没有焦点约束 / 初始焦点。1100×800 实测：打开后 activeElement 仍是对话框外的「菜单（ESC）」；Tab 第 1 次到背景的「公开发言」，第 2 次到「狼队讨论」。违反 A11Y-1 / AC-11，且没有覆盖该路径的键盘测试。 |
| **C-283** | **Open（阻塞，测试）** | `App.tsx:172-184` 的 `turnStatus` 客户端接线没有任何回归锁。M-R7-1 把 `:178` 的 `api.turnStatus(...)` 调用删成注释后，unit+client **125 files / 1217 tests 全绿**，`pnpm test:e2e` **21 passed** 也全绿。RUL-23 的「阻塞弹窗 / 语音结束后才开始回合计时」客户端一半可以从生产凭空消失而 CI 全绿。 |

### 2. RFC 正文 / RULES 对账（C-279）

Round 6 之后的 RFC-012 追加笔记没有回写正文。几个可直接证伪的冲突：

1. **规则头过期**：`RFCs/RFC-012-game-ui-onboarding-and-responsive.md:5` 仍只列
   `UI-2, UI-3, UI-4, A11Y-1..4`；现行 `RULES.md:182` 新增了 **UI-5**，`RULES.md:245-256`
   的 **RUL-14 / RUL-17 / RUL-18 / RUL-19 / RUL-20 / RUL-21 / RUL-22 / RUL-23** 以及
   `TurnGate` / `VoiceGate` 均未出现在 RFC-012。正文检索 `RUL-14 .. RUL-23`、`UI-5`、
   `TurnGate`、`VoiceGate`、`VoiceStage`、`警长`、`遗言` 全部 **0 命中**。
2. **60 秒、50/10 秒都是旧数字**：§8.12 `:290`、§8.14 `:312` 还让代码等 **60 秒**；
   §8.15 `:316-317` 写聊天室 **50 秒** / 投票 **10 秒** / `?fast=1` 为 5 秒。
   现行 RUL-17 与 `src/server/config/phase-timers.ts:31-50` 是 **100 秒狼聊 / 20 秒狼票 /
   120 秒其余**；`tests/server/phase-timer.test.ts:33-53` 逐个锁 100 / 20 / 120；
   准备门槛由 `App.tsx:818` 按 `ai.mode === 'scripted' ? 5 : 30` 判定，不是 URL 参数。
3. **「每名狼每晚只能说一句」「空 WOLF_CHAT 也会推进」是现行规则的相反面**：
   §8.13 `:299` 与 §8.12 `:284` 仍这样写；RUL-14（`RULES.md:255`）允许**任意多条**聊天，
   `WOLF_READY` 才是准备，且 `src/server/routes/games.ts:457-464` 对空白 `WOLF_CHAT`
   返回 **400 `EMPTY_WOLF_CHAT`**（`tests/server/strengthen.test.ts` 有锁）。
4. **布局 / 交付物已不是当前实现**：§2.1 `:21-27` 仍是「主区 = 席位列表 + 发言流」，
   但 `App.tsx:647-666` 的主区是 `IdCard + 菜单按钮` 的 `.app__side` 和 `SpeechFeed`；
   `SeatGrid` 只在 `GameMenu` 的内部（`App.tsx:937`，`GameMenu.tsx:44` 未打开直接
   `return null`）。§3 `:64-75` 的交付物没有 `IdCard` / `NightAction` / `VoteInput` /
   `SheriffPanel` / `VoiceStage` / `GameMenu` / `ResultModal` / `SelfExposeButton` 等
   现行真实文件；§8.6 `:191` 仍写「投票 UI 目前只有发言输入…RFC-013」，与现在的
   `VoteInput` + e2e 投票路径相反。
5. **AC 没有接收 delta**：§5 `:84-102` 仍是原先 16 个编号（15 重复，实际 17 条），
   没有狼聊 / 警长 / 遗言 / 语音舞台 / 服务端计时 / 门闸 / 结果弹窗 / 设置菜单；
   §8.4 `:153-173` 的「逐条 PASS」仍是早期 79/671 时代的证据，例如 AC-9 仍写 PASS，
   而本轮真机已证明 AC-9 不成立（C-281）。

**处理**：按现行 27 phase / 18 action / 39 event 与 RUL-14/17/18/19/20/21/22/23 / UI-5
重写 §1 ~ §5（含交付物、AC 与 Rules 头），§8.4 的 PASS 表改为当前证据；把 §8 里
50/10 秒、每狼一句、60 秒、空 WOLF_CHAT 等旧笔记标为历史或改写成现行口径，并整理
`### 9.x` 与无编号标题。否则不能以「UI 已实现」恢复 `Reviewed`。

### 3. TEST-STRATEGY RFC-012 小节（C-280）

`TEST-STRATEGY.md:424-437` 的 8 行计划仍写 6 个**不存在**的文件名：

```text
tests/e2e/terms.spec.ts       NO
tests/e2e/onboarding.spec.ts  NO
tests/e2e/order.spec.ts       NO
tests/e2e/responsive.spec.ts  NO
tests/e2e/keyboard.spec.ts    NO
tests/e2e/a11y.spec.ts        NO
```

每行的 `Exists?` 却统一写 `existing: tests/client + tests/e2e`，没有任何一行真正指向
现行 `tests/client/{shoot,sheriff,last-words,voice-stage,key-result,playtest-ui}.test.tsx`
或 `tests/client/app.test.tsx`；也没有 RFC-012 的 AC-15（整局入口）/ AC-16（不双写）
测试行，以及对 TurnGate / VoiceGate / `autoAdvance` / 设置菜单 / `GameMenu` 键盘路径的
覆盖。总览 `:126` 仍写「15 AC / 8 计划测试行 / 2 人工」，与 RFC-012 现有的 17 条
编号（仍含一条重复的 15）和本轮的 delta 不一致。

这不是重开旧 C-131：旧的 `proposed` 问题此前被记为非阻塞；本轮「Spec changed」以后
目录与 AC 又扩大了这么多，旧计划在验收时已经无法作为 TEST-1 的计划，必须在
`TEST-STRATEGY.md` 的 RFC-012 小节重写，回填真实存在的文件并加现行 AC / delta 行。

### 4. 真浏览器探针（C-281 / C-282）

用临时 Playwright spec（运行后已删除）在 1100×800、`/?seed=13` 上观察，结果：

```text
PROBE_LAYOUT {"columns":"280px 784px","seatsCount":0,"seatButtons":0,
              "sideText":"你的身份1 号 · 狼人… 菜单（ESC）"}

PROBE_MENU_OPEN {"dialog":true,"active":"BUTTON:菜单（ESC）","activeInsideDialog":false}
PROBE_MENU_TAB1 {"active":"BUTTON:公开发言","activeInsideDialog":false}
PROBE_MENU_TAB2 {"active":"BUTTON:狼队讨论 仅狼可见","activeInsideDialog":false}
```

- **AC-9 / §2.4、§2.3 的席位可视化**：`App.tsx:647-666` 的 `.app__main` 只有侧栏
  `IdCard + 菜单按钮` 和 `SpeechFeed`；`SeatGrid` 仅在 `GameMenu` 的「席位」tab 内。
  未打开菜单时页面没有任何 `.seats` / `.seat__button`。`game.spec.ts:37-48` 只看
  `gridTemplateColumns.split(' ').length >= 2`，因此两列仍然是 IdCard + feed 时也会通过；
  测试标题「席位在侧栏」与实际不符。
  处理：恢复 1024px 的席位侧栏并让 e2e 断言真实席位；若这是有意的新布局，则必须走
  规格变更并改写 AC-9、e2e 名称与断言，不能保留「席位在侧栏 PASS」。
- **A11Y-1 / AC-11**：`GameMenu.tsx:44-52` 的 `role="dialog" aria-modal="true"` 没有
  `useRef` / `useEffect` 来做初始焦点或 Tab 循环，也没有 `inert` / 焦点约束；打开后
  焦点仍在菜单外，Tab 穿到背景的发言 tab。给对话框补初始焦点、焦点陷阱、关闭后恢复
  焦点，并补一条真浏览器 Tab 路径回归锁（现有 `GameMenu` 测试都只是 mouse click）。

### 5. 通道 / 舞台接线（C-283 与正向确认）

**正向**：本轮 delta 的底层规则 / 服务端测试与代码彼此一致，未发现新的信息泄漏：
`phase-timers.ts:31-50` 与 `phase-timer.test.ts` 的 100 / 20 / 120 一致；
RUL-15 / RUL-18 / RUL-19 / RUL-20 / RUL-21 / RUL-22 / RUL-23 的服务端路径有
`wolf-chat-room` / `sheriff-integration` / `last-words` / `turn-gate` / `voice-gate` /
`voice-visibility` 等现有测试；`tests/client/voice-stage.test.tsx`、`shoot.test.tsx`、
`sheriff.test.tsx`、`last-words.test.tsx`、`key-result.test.tsx` 均存在并通过。
本轮不重查这些 RFC 的已 Reviewed 结论。

**客户端 → TurnGate 的接线仍无永久锁**（这是一个真实的新 delta，不是旧 C-133）：

- `App.tsx:172-184` 是唯一生产 `api.turnStatus` 调用点（`api.turnStatus` 的 `src/` 调用者
  可用 `grep -rn "turnStatus" src` 核对；`tests/client` 只有 `playtest-ui.test.tsx:125,205`
  的两个假 client stub，没有任何断言）。
- **M-R7-1**：将 `App.tsx:178` 的
  `if (typeof api.turnStatus === 'function') void api.turnStatus(gameId, status);`
  改为注释；`pnpm exec vitest run --project unit --project client --maxWorkers=2` →
  **125 files / 1217 tests passed**；`E2E_PORT=4233 pnpm test:e2e` → **21 passed**。
  恢复后 `App.tsx` 的 SHA-256 与探针前一致（见 §6）。
- 为什么假绿：`tests/server/turn-gate.test.ts:131-262` 只覆盖服务端 `runGame + TurnGate`；
  `tests/e2e/helpers.ts:216` 的 API 辅助直接 `POST /turn {status:'ready'}`，且
  `TurnGate` 的 `initialTimeoutMs=1_000` 会在没有客户端上报时自行放行——e2e 没等
  客户端真的报 blocked / ready。`App.tsx:176` 的 `blockingOpen || voiceActive ? 'blocked' : 'ready'`
  没有测试保护。删掉后玩家在语音 / 结果弹窗挡住时仍会走服务端 1 秒放行，开始消耗
  120 秒回合，违反 RUL-23 / RFC-025 AC4。
- 处理：加 App 级（假 `ApiClient`、可控 voice/result 状态）回归锁：`pending` 时
  阻塞态报 `blocked`，关闭弹窗 / 语音结束再报 `ready`；若可，e2e 不再由 helper 直接
  POST ready，而让 UI 自己完成门闸。至少加「删掉 `turnStatus` 调用会红」的用例。

额外非阻塞观察：**M-R7-2** 把 `App.tsx:677` 的 `autoAdvance={autoAdvance}` 删掉后，
unit+client 仍 **125 files / 1217 tests** 全绿。`VoiceStage` 组件测试和设置菜单的
checkbox 测试分别成立，但 App 把设置值传给舞台的那一层没有集成锁，未来删掉属性时
「关闭自动推进」会静默失效。建议补一条 App 级（打开设置关掉后渲染 VoiceStage 的
`autoAdvance=false`）用例。本轮未跑这组 e2e，不将其判为阻塞。

### 6. 探针恢复与干净状态

探针备份：`/tmp/howl-rfc012-r7-probes/backup/App.tsx`。恢复用文件拷贝（**未用
`git checkout` / `git restore`**），未创建永久测试文件，临时 Playwright spec 已删除。

```text
$ shasum -a 256 -c /tmp/howl-rfc012-r7-probes/backup/App.tsx.sha256
src/client/App.tsx: OK
$ git diff --exit-code -- src/client/App.tsx → 0
$ git status --porcelain=v1 → 空
$ head: 077ce13487fc8e85200f78de5d0e39254cb9c0553e4a0ab4880ffc730aeebb55  src/client/App.tsx
```

没有 `git commit`。恢复后门禁结果即 §0（`pnpm test` 125/1217 + meta 7/35；e2e 21）。

### 7. 五个维度（本轮窄范围）

#### RFC ADHERENCE — **FAIL**

- C-279：§1 ~ §7 / AC / Rules 头未接收 Spec changed 的 UI / 通道 / 舞台 delta；
  §8 笔记内仍有当前 RULES 的反面（50 / 10 秒、每狼一句、空 `WOLF_CHAT`、60 秒）。
- C-281：AC-9 的「>=1024 席位为侧栏」在 1100×800 实测失败且 e2e 假绿。
- C-282：AC-11 / A11Y-1 的键盘可达性在 `GameMenu` 模态上实现错误。
- `VoiceStage`、警长、遗言、夜间输入等本体组件 / 测试有，但未被 RFC-012 的验收
  文字接收；已关闭的 C-116 ~ C-133 旧结论不重开。

#### RULES COMPLIANCE — **FAIL**

- **A11Y-1 / AC-11**：`GameMenu.tsx:44-52` 的 `aria-modal` 对话框打开后焦点不在它
  内部，Tab 进入背景（C-282）。
- **TEST-1 / RUL-23**：`App.tsx:176-183` 的 blocked / ready 客户端门闸没有回归锁
  （C-283，M-R7-1）；RFC-012 没有把新 RULES / AC 写进去（C-279）。
- **DOC-1**：§8 的旧数字 / 旧行为与现行代码相冲突，而且没有更改说明。
- UI-1 / SEC-5 本轮未发现新的投影泄漏；`VoiceStage` / `wolfVoteOpen` 的可见性旧测试
  继续通过（本轮按 narrow scope 不重测 RFC-025/019 的旧结论）。

#### SECURITY — **PASS（本轮范围）**

- 本轮新增的 UI / 舞台路径仍只消费 `project()` 的 `safeView` / `privateEvents`；
  没发现越过投影的可见字段；`tests/server/strengthen.test.ts` / `voice-visibility`
  等既有保护仍在。C-283 是门闸测试缺口，不是信息泄漏。

#### PERFORMANCE — **NEEDS WORK（非阻塞）**

- `App.tsx:198-209` 的轮询由早期的 1 秒改为 **150ms** 一次 `GET /api/games/:id`，
  每次服务端 `project()` 全量重放事件；SSE 同时存在。长局下这是比 Round 1 更重的
  重复计算。建议恢复到按需 / 降频，或由 SSE/`timer` 驱动，本轮没有测出 Must
  级别失败，故非阻塞。

#### MAINTAINABILITY — **NEEDS WORK**

- `App.tsx` 已 1111 行（`STYLE-6` 400 行上限）；新功能叠在一个函数上，设置
  `autoAdvance` 的 App 接线没有集成锁（M-R7-2 的非阻塞观察）。
- `RFC-012` 的 §8 用 `### 9.x` 夹在 §8.17 后面，若干标题没有编号；`§8.4` 的
  PASS 表、RFC 的 AC 编号重复（两条 15）等旧文档债仍在。
- 但这些不是新开的额外阻塞，主要收敛在 C-279 / C-280。

### 8. 结论

**Overall Risk Level: High（本轮 Spec changed 后）。**

底层新 UI 组件、RUL-14..23 的服务端路径和大量测试都真实存在，gate 21/21 也通过；
但 RFC-012 的规范正文还停留在 Round 6 之前的「三段式 UI + 旧 timer」规格，
TEST-STRATEGY 的 RFC-012 小节还指向六个不存在的文件，且真正的桌面席位布局与
模态键盘焦点已经和 AC-9 / AC-11 冲突。客户端 TurnGate 接线也可以被删除后全量
测试仍绿。**当前不能恢复 `Reviewed`；Status = `Changes requested`。**

**Blocking Issues（必须修复后才能恢复 Reviewed）**

1. **C-279**：同步 RFC-012 §1 ~ §5 / AC / Rules 头与现行 RULES / 代码的 UI、通道、
   舞台 delta；§8 的旧数字改为现行或标历史。
2. **C-280**：重写 `TEST-STRATEGY.md:424-437`，回填真实测试文件 / 新 AC，校正 `:126`
   总览。
3. **C-281**：恢复 AC-9 的桌面席位侧栏并让 e2e 断言真实席位，或走规格变更改
   AC-9 与测试（当前 1100×800 实测席位数为 0）。
4. **C-282**：`GameMenu` 模态补初始焦点 / 焦点陷阱 / 关闭恢复焦点，补键盘 e2e；
   当前 Tab 进入背景。
5. **C-283**：补 `App` 的 TurnGate `blocked → ready` 客户端接线回归锁（M-R7-1
   删 `turnStatus` 调用后全量测试 + e2e 仍全绿）。

**Improvement Suggestions（非阻塞）**

- 补 App 到 `VoiceStage` 的 `autoAdvance` 接线测试（M-R7-2）。
- 将 `App` 的 150ms 全量轮询降频或改为 SSE / timer 驱动。
- `VoiceStage` 的 Escape 同时被 `App` 全局菜单监听使用，建议分离键位，避免舞台
  Escape 推进与菜单切换同时发生（本轮未做真浏览器断言，仅从事件监听代码观察）。

---

## Round 8 -- 2026-12-17

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 评审时 HEAD `91e678f`，工作树 clean。
> 结论：**Changes requested**（C-279 / C-280 / C-282 / C-283 闭合；C-281 的布局改口径
> 方向合理且有牙，但新 AC-9 夹带一条不成立的「可键盘访问」→ 新阻塞 C-284）。
>
> **本轮范围（按 lead 指令的窄复核）**：只逐条复核 Round 7 的 C-279 ~ C-283 在
> `91e678f` 是否闭合、是否引入回归。Round 1 ~ 6 已关闭项与 Round 7 之前已通过项不重查。

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `91e678f` · 评审开始时工作树 clean。

```text
$ pnpm typecheck                       → TYPECHECK_EXIT=0
$ pnpm lint                            → LINT_EXIT=0
$ pnpm format:check                    → All matched files use Prettier code style! / FORMAT_EXIT=0
$ pnpm build                           → BUILD_EXIT=0
$ pnpm test
  Test Files  128 passed (128)
       Tests  1223 passed (1223)
  Test Files  7 passed (7)
       Tests  35 passed (35)             → TEST_EXIT=0
$ E2E_PORT=4242 pnpm test:e2e           → 22 passed (4.7m) / E2E_EXIT=0
```

### 1. 本轮登记

| # | 判定 | 证据摘要 |
|---|---|---|
| **C-279** | **Closed** | RFC-012 的 Rules 头补了 `ARCH-9 / SEC-5 / UI-1 ~ UI-5 / A11Y-1 ~ 4 / RUL-14 ~ RUL-23`；§1 ~ §5 按 27 phase / 18 action / 39 event 重写（`tests/shared/{domain,actions,events}.test.ts` 的 `toHaveLength` 分别 27 / 18 / 39）；AC 1 ~ 29 连续不重复；50 / 10 / 60 秒与「每狼一句」已标历史并指向 §2.7 / RUL-17，`phase-timers.ts:32-50` 的 100 / 20 / 120 与 `routes/games.ts:461` 的 `400 EMPTY_WOLF_CHAT` 对得上。 |
| **C-280** | **Closed** | `TEST-STRATEGY.md:424-457` 的 RFC-012 小节已重写：23 条数据行、覆盖 AC 1 ~ 29（逐行核对无漏号）；被引用的测试文件逐个 `test -f` 都存在；6 个不存在的 `terms/onboarding/order/responsive/keyboard/a11y` e2e 名已删；总览 `:126` 由 15 / 8 改 29 / 23，逐行求和与合计 344 / 258 一致。 |
| **C-281** | **部分闭合** | 布局改口径**方向合理**（PRD FR-23 / FEATURES F26 只要求发言顺序可视化，未要求席位常驻侧栏；`3d85f7d` 起的「身份卡 + 菜单」两栏已在主线）；新 e2e 把断言落到真实 DOM，**不是假绿**（M-R8-4 / M-R8-5 都红）。但改写的 AC-9（`:127`）新写了「9 个 `.seat__button` 渲染**并可键盘访问**」——生产里 9 / 9 是 disabled，Tab 永远到不了（P-R8-1），也没有测试 → **C-284**。 |
| **C-282** | **Closed** | `GameMenu.tsx:34,49,56-83,91-92` 加 `dialogRef` / `restoreFocus` / `tabIndex=-1` / Tab 双向回绕；`tests/client/game-menu.test.tsx` 3 tests 与 e2e「ESC 菜单」都带牙：删 `dialogRef.current?.focus()` → 2 failed / 1 passed（M-R8-2）；e2e 关掉 Tab 陷阱 → 1 failed「Tab 焦点逃出了 aria-modal 对话框」（M-R8-3）；Escape 关闭后焦点回到「菜单（ESC）」。 |
| **C-283** | **Closed** | `tests/client/turn-status.test.tsx` 两条 App 级用例：结果弹窗挡着 `blocked` → 点「知道了」`ready`；语音舞台 `blocked` → 「下一条」清空队列 `ready`，调用序列 `blocked → ready → blocked → ready`。M-R8-1 把 `App.tsx:178` 的 `api.turnStatus(...)` 换成 `void status;` → **2 failed / 2**（`expected [] to include 'blocked'` / `expected undefined to be 'ready'`）。 |
| **C-284** | **Open（阻塞，新）** | AC-9 / §8.23 的「9 个 `.seat__button` … 可键盘访问」不成立：`App.tsx:937` 不传 `onSelect` → `SeatGrid.tsx:50` 把 9 个按钮全部 `disabled`；真浏览器 40 次 Tab 到不了（P-R8-1），且无测试。见 §2.3 / §5。 |

### 2. C-279 ~ C-283 定点复核

#### 2.1 C-279 规范同步 — Closed

- Rules 头 `RFCs/RFC-012...:5` 已有 ARCH-9、SEC-5、UI-1 ~ UI-5、A11Y-1 ~ 4、RUL-14 ~ 23。
- §1 ~ §5 按现行规格重写：27 / 18 / 39（`tests/shared/domain.test.ts:46`、`actions.test.ts:43`、`events.test.ts:146`）；狼聊 100 秒 / 狼票 20 秒 / 其余 120 秒（`src/server/config/phase-timers.ts:32-50`）；`EMPTY_WOLF_CHAT` 400（`src/server/routes/games.ts:461`）；WOLF_READY / TurnGate / VoiceGate / VoiceStage / 警长 / 遗言 / 结果弹窗 / 设置菜单见 §2.6 ~ §2.9。
- 旧数字已标历史（`:349,371,375,392`），不再作为当前口径；`?fast=1` 已写明不再有效。
- 抽查现行值：脚本局门槛 5 秒 / 普通 30 秒（`App.tsx:818`）、TurnGate 15 秒 / 初始 1 秒（`channels/turn.ts:30-31`）与文档一致。

#### 2.2 C-280 测试计划 — Closed

- 23 条数据行（旧表 8 行），Criterion 覆盖 AC 1 ~ 29；`tests/e2e/game.spec.ts` 等引用文件存在。
- 总览 `:126` 已改 29 / 23；逐行求和 = 344 / 258，与合计行一致；`TEST-STRATEGY.md:436` 的 AC-9 行已换成新口径。

#### 2.3 C-281 / AC-9 — 布局改口径合理，但「可键盘访问」不成立（C-284）

**合理部分（不是假绿）**：新 AC-9（`:127`）把「≥1024 两栏 = 身份卡 + 菜单入口 | 发言流」写进验收，
与 PRD FR-23 / FEATURES F26（只要求「发言顺序可视化」）不冲突；`game.spec.ts:37-59` 现在断言两栏的
真实内容（`.app__side .idcard` / `.feed`）、未开菜单 `.seats` count 0、菜单 → 席位后 `.seats` 可见 /
9 个 `.seat__button` / 1 号按钮可见；旧的「只数两列」断言已删。反向探针：

- **M-R8-4**：把 ≥1024 的 `grid-template-columns` 由 `280px minmax(0, 1fr)` 改成单列 →
  同 e2e 1 failed（expected length 2, received 1 `["1076px"]`，`:49`）。
- **M-R8-5**：`App.tsx:937` 的 `seatsPanel` 设 `undefined` → 同 e2e 1 failed（等不到「席位」tab，`:56`）。

所以「按当前两栏 + 菜单布局改 AC-9」这件事本身成立。

**不成立的新增条款（C-284）**：新 AC-9 与 §8.23（`:448`）还写了「9 个 `.seat__button` 渲染
**并可键盘访问**」。生产里 `App.tsx:937` 是 `<SeatGrid seats={board.seats} />`（不传 `onSelect`），
`SeatGrid.tsx:50` 的 `disabled={onSelect === undefined}` 让 **9 个按钮全部 disabled**：
真浏览器探针 P-R8-1 的 `disabled` 全 true，Tab 40 次只在 4 个 tab +「关闭」之间循环，
从未聚焦任何 `.seat__button`（`SEAT_FOCUSED=false`）。`tests/e2e/game.spec.ts:58` 只
`toHaveCount(9)`；`TEST-STRATEGY.md:436` 只写「1 号按钮可见」；`tests/client/components.test.tsx:70-82`
的「键盘可达」自己传了 `onSelect` 且先 `el.focus()`，不能代表 App 里的只读席位。
同一 AC 新写的「`<1024px` 单列」也没有断言（e2e 只在 1100×800 读 `gridTemplateColumns`）。

**处理（二选一）**：要么把 AC-9 / §8.23 的「可键盘访问」改成「渲染」（局内席位只读展示，
读屏有可访问名称），并同步 TEST-STRATEGY；要么让 App 的席位真可键盘到达
（传 `onSelect` / 去掉 disabled）并补 Tab 断言。`<1024px` 单列建议一并补断言或删掉这句。

#### 2.4 C-282 GameMenu 焦点 — Closed

- 初始焦点：`dialogRef.current?.focus()` + `<section tabIndex={-1}>`；Tab / Shift+Tab 的
  `focusable` 列表按 DOM query 计算，首尾回绕；`useEffect([open])` 记录 `document.activeElement`
  并在关闭时 `focus()` 回去。
- `tests/client/game-menu.test.tsx`（3 tests）覆盖初始焦点、双向循环、Escape 还焦点；
  真浏览器 e2e（`:62-90`）从「菜单（ESC）」按 Enter 打开 → 24 次 Tab 不逃出 → Shift+Tab →
  Escape → 焦点回 opener。
- 探针：M-R8-2（删初始 focus）2 failed / 1 passed；M-R8-3（Tab 分支提前 return，关掉陷阱）
  e2e 1 failed「Tab 焦点逃出了 aria-modal 对话框」（`:85`）。
- 注：e2e 用 `opener.focus()` 定位起点，不是 Tab 到 opener；opener 的键盘可达性有既有
  Tab 路径覆盖，本轮不单列。

#### 2.5 C-283 TurnGate 接线锁 — Closed

- `tests/client/turn-status.test.tsx` 直接渲染 `App` + 假 `ApiClient`，`turnCalls` 记录序列。
- 用例 1：初始 `pending:'speak'`、`blockingOpen` → `blocked`；点「知道了」→ `ready`。
- 用例 2：注入 speechSynthesis → 新 `SPEECH` 触发 VoiceStage → `blocked`；点「下一条」→
  队列空 → `ready`；最后断言 `blocked → ready → blocked → ready`。
- M-R8-1 删除调用 → 2 failed / 2（`turnCalls` 为空）。测试不依赖服务端 1 秒初始放行。
- 非阻塞观察：AC-19 的「blocked 每 5 秒心跳」这一半仍无客户端测试
  （删 `App.tsx:182` 的 `setInterval(report, 5_000)` 不会红）。

### 3. 探针（文件备份恢复）

备份：`/tmp/howl-rfc012-r8-probes/backup/{App.tsx,GameMenu.tsx,global.css}`；
恢复用文件拷贝（**未用 `git checkout` / `git restore`**），未创建永久测试文件。

| 编号 | 变异 | 命令 | 结果 |
|---|---|---|---|
| M-R8-1 | `App.tsx:178` 的 `api.turnStatus(gameId, status)` → `void status;` | `pnpm exec vitest run tests/client/turn-status.test.tsx` | **2 failed / 2** |
| M-R8-2 | 删 `GameMenu.tsx:49` 的 `dialogRef.current?.focus();` | `pnpm exec vitest run tests/client/game-menu.test.tsx` | **2 failed / 1 passed** |
| M-R8-3 | `GameMenu.tsx:56` Tab 分支后加 `return;`（禁用陷阱） | `playwright test tests/e2e/game.spec.ts -g "ESC 菜单" --project chromium` | **1 failed**（`:85`） |
| M-R8-4 | `global.css` ≥1024 列改 `minmax(0, 1fr)` | 同上 `-g "1100×800 桌面布局"` | **1 failed**（`:49`，received 1 列） |
| M-R8-5 | `App.tsx:937` 的 `seatsPanel={undefined}` | 同上 `-g "1100×800 桌面布局"` | **1 failed**（等不到「席位」tab，`:56`） |

P-R8-1（真浏览器，1100×800，`/?seed=13`，临时 node 脚本跑完即删）：

```text
SEAT_BUTTONS {"count":9,"disabled":[true,true,true,true,true,true,true,true,true],"tabIndex":[0,0,0,0,0,0,0,0,0]}
TAB_SEQ ["menu__tab|公开事件","menu__tab|记事板","menu__tab|设置","button|关闭","menu__tab|帮助","menu__tab menu__tab--active|席位", …]
SEAT_FOCUSED false
```

恢复后：

```text
$ shasum -a 256 -c /tmp/howl-rfc012-r8-probes/before.sha
src/client/App.tsx: OK
src/client/components/GameMenu.tsx: OK
src/client/styles/global.css: OK
$ git status --porcelain=v1 → 空
$ pnpm exec vitest run tests/client/{turn-status,game-menu,settlement}.test.tsx → 3 files / 6 tests passed
```

恢复后重新 `pnpm build` exit 0；无 commit；探针产生的 `test-results/` 已删。

### 4. 五个维度（本轮窄范围）

#### RFC ADHERENCE — **NEEDS WORK**

- C-279 / C-280 / C-282 / C-283 闭合；C-281 的布局改口径方向合理、e2e 有牙。
- C-284：新 AC-9 的「可键盘访问」与实际（9 / 9 disabled）相反且无测试；`<1024px` 单列无断言。

#### RULES COMPLIANCE — **PASS（本轮改动）**

- 未发现新的违反；A11Y-1 的 GameMenu 路径已修并锁；TEST-1 的 turnStatus 锁成立。
- 过程建议（非阻塞）：WORKFLOW 要求 Implementation Notes 记录偏离的「用户是否同意」；
  §8.23 只写「复核给出两条合规路径；本次采用…」，没记用户 / lead 对 AC-9 改写的同意。

#### SECURITY — **PASS（本轮范围）**

- 本轮改动只涉及菜单焦点、文档与测试，无投影 / 鉴权变化；旧 SEC 结论不重查。

#### PERFORMANCE — **N/A（本轮范围）**

- 未动轮询 / 投影路径；Round 7 的 150ms 轮询不在本轮范围。

#### MAINTAINABILITY — **PASS（可接受）**

- 新测试文件（game-menu / turn-status / settlement）与 e2e 的断言直白，有牙。
- 文档小疵（非阻塞）：`tests/e2e/game.spec.ts:6-12` 头注释还写「1024px 侧栏」；
  `TEST-STRATEGY.md:426` 的「31 delta」笔误；AC-19 心跳无客户端锁。

### 5. 结论

**Overall Risk Level: Medium.**

C-279 / C-280 / C-282 / C-283 逐条复核确认闭合，反向探针都能打红；全量门禁与 e2e 无回归。
AC-9 的「两栏 + 菜单席位」改口径本身合理、不是假绿；但新 AC 多写了一句生产不成立的
「可键盘访问」，这是一条需修正的验收文字 / 测试问题，不能带着它恢复 `Reviewed`。

**Blocking Issues（必须修复后才能恢复 Reviewed）**

1. **C-284**：AC-9 / §8.23 的「9 个 `.seat__button` … 可键盘访问」不成立（App 不传
   `onSelect` → 9 / 9 disabled；40 次 Tab 到不了；无测试）。删掉该措辞并同步
   TEST-STRATEGY，或让席位真可键盘到达并补断言；`<1024px` 单列一并补断言或删。

**Improvement Suggestions（非阻塞）**

- 补 AC-19 的 blocked 5 秒心跳客户端锁（当前删 `setInterval(report, 5_000)` 不会红）。
- 在 §8.23 记一句「用户 / lead 是否同意 AC-9 改口径」，符合 WORKFLOW 对 Implementation Notes 的要求。
- 清理 `tests/e2e/game.spec.ts` 头注释的「1024px 侧栏」与 TEST-STRATEGY 的「31 delta」笔误。

---

## Round 9 -- 2026-12-17

> 评审方式：全新上下文 subagent，只读仓库文件；本会话没有写过 RFC-012 的实现代码。
> 评审时 HEAD `c57e1fd`，工作树 clean。
> 结论：**Reviewed**（Round 8 的唯一阻塞 C-284 闭合；无新阻塞；已通过旧项未重查）。
>
> **本轮范围（按 lead 指令的窄复核）**：只逐条复核 Round 8 的唯一阻塞 C-284 在
> `c57e1fd` 是否闭合、是否引入回归。Round 1 ~ 8 已关闭 / 已通过项不重查。

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `c57e1fd` · 评审开始时工作树 clean。

```text
$ pnpm typecheck                          → TYPECHECK_EXIT=0
$ pnpm lint                               → LINT_EXIT=0
$ pnpm format:check                       → All matched files use Prettier code style! / FORMAT_EXIT=0
$ pnpm build                              → BUILD_EXIT=0
$ pnpm exec vitest run --project unit --project client --maxWorkers=2
  Test Files  128 passed (128)
       Tests  1224 passed (1224)           → EXIT=0（22.19s）
$ pnpm exec vitest run --project meta
  Test Files  7 passed (7)
       Tests  35 passed (35)               → EXIT=0（39.21s）
$ E2E_PORT=4244 pnpm test:e2e
   23 passed (4.7m)                        → EXIT=0
```

> 环境说明：本轮机器 load average 为 10 ~ 14。首次 `pnpm test` 中 meta
> `tsconfig.test.ts` 一条 180s timeout；另一次 unit+client 全量 3 failed。孤立重跑
> `tests/server/turn-gate.test.ts` 5 次均 9/9 通过，release-and-entry 6/6 通过，随后
> unit+client 128 / 1224 与 meta 7 / 35 全绿。以上为既有墙钟敏感用例的负载波动，
> 与本轮改动无关，重跑后以全绿为准。

### 1. 本轮登记

| # | 判定 | 证据摘要 |
|---|---|---|
| **C-284** | **Closed** | AC-9（`RFCs/RFC-012-game-ui-onboarding-and-responsive.md:127`）删去「可键盘访问」，改为「9 个 `.seat__button` 渲染且各有可访问名称（`aria-label`）；席位只读，App 不传 `onSelect`，按钮 `disabled`」；§8.23 / §8.24 / `TEST-STRATEGY.md:426,436` 同步。`App.tsx:937` 传 `<SeatGrid seats={board.seats} />`（无 `onSelect`）→ `SeatGrid.tsx:50` 9/9 `disabled`、`:46` `aria-label`。补 1023×800 单列 e2e（`game.spec.ts:62-74`），M-R9-1 打红；AC-19 5s 心跳锁（`turn-status.test.tsx:122-166`）M-R9-2 打红。 |
| **回归** | **无** | 改动仅 5 个文件（RFC / TEST-STRATEGY / RFCS / 2 个测试）；生产源码未动；unit+client 1224（原 1223 + 新 1 条）、meta 35、e2e 23（原 22 + 新 1 条）全通过。 |

### 2. C-284 定点复核 — Closed

**措辞已如实**：AC-9（`:127`）不再声称 9 个 `.seat__button`「可键盘访问」；新的描述与生产一致：

- `src/client/App.tsx:937`：`<SeatGrid seats={board.seats} />`，不传 `onSelect`；
- `src/client/components/SeatGrid.tsx:50`：`disabled={onSelect === undefined}` → App 内 9 / 9 `disabled`（只读）；
- `SeatGrid.tsx:46`：每个按钮都有 `aria-label`；`components.test.tsx:63-67` 用 `getByLabelText` 锁了可访问名称；
  `game.spec.ts:58-59` 断言 9 个按钮与 1 号的可访问名。

`§8.23` 的 C-281 行同步为「9 个 `.seat__button` 渲染」并指到 §8.24；`§8.24` 记了本轮
C-284 的处理；`TEST-STRATEGY.md:426,436` 也改成只读席位 + `aria-label` + `disabled`。
RFC 内已无作为现行要求的「可键盘访问」（只剩 §8.24 引用旧措辞的历史叙述）；
`TEST-STRATEGY.md:426` 的「31 delta」笔误与 `game.spec.ts:9` 头注释已清。

**`<1024px` 单列断言有牙**：`game.spec.ts:62-74` 在 1023×800 下等 `.app` 可见、关掉结果
弹窗后读 `.app__main` 的 `gridTemplateColumns`，断言只有 1 列；`main === null` 返回 `''`
会得到 0 列而失败，不是假绿。1100×800 两栏断言（`:37-60`）保留。

- **M-R9-1**（把 `.app__main` 的 `@media (min-width: 1024px)` 断点改 1000px）：该用例
  **1 failed**，`Expected length: 1 / Received length: 2 ["280px","707px"]`（`:73`）。

**AC-19 心跳（非阻塞）已补锁**：`turn-status.test.tsx:122-166` 用假时钟在关键结果弹窗
blocked 时推进 5 秒，断言 `blocked` 调用数增加；点「知道了」转 ready 后再推进 10 秒，
断言不再调用。

- **M-R9-2**（`App.tsx:182` 的 `setInterval(report, 5_000)` → `50_000`）：**1 failed / 2 passed**，
  `expected 1 to be greater than 1`（`:151`）；恢复后 3 passed。

**非阻塞**：AC-9 新写的「按钮 `disabled`」没有测试直接断言（`grep` 不到对席位的
`toBeDisabled` / `disabled` 断言）。这是对现状的如实描述，不是新需求，且本轮按 review
路径 ① 只要求删错误措辞，故不阻塞；若将来给 `SeatGrid` 传 `onSelect`，建议在
`game.spec.ts:58` 附近顺手加 `toBeDisabled()`，防文案再次失真。

### 3. 探针（文件备份恢复）

备份：`/tmp/howl-rfc012-r9-probes/backup/{global.css,App.tsx}`；恢复用文件拷贝
（**未用 `git checkout` / `git restore`**），未创建永久测试文件。

| 编号 | 变异 | 命令 | 结果 |
|---|---|---|---|
| M-R9-1 | `global.css:107` `.app__main` 的 `@media (min-width: 1024px)` → `1000px` | `E2E_PORT=4245 pnpm exec playwright test tests/e2e/game.spec.ts -g "1023px" --project=chromium` | **1 failed**（`:73` received 2 列 `["280px","707px"]`） |
| M-R9-2 | `App.tsx:182` `setInterval(report, 5_000)` → `50_000` | `pnpm exec vitest run tests/client/turn-status.test.tsx` | **1 failed / 2 passed**（`:151`） |

恢复后：

```text
$ shasum -a 256 -c /tmp/howl-rfc012-r9-probes/before.sha
src/client/styles/global.css: OK
src/client/App.tsx: OK
$ pnpm exec vitest run tests/client/turn-status.test.tsx → 3 passed
$ E2E_PORT=4245 pnpm exec playwright test tests/e2e/game.spec.ts -g "1023px" --project=chromium → 1 passed
$ git status --porcelain=v1 → 空（写入本评审前）
```

`test-results/` 已删；无 commit。

### 4. 五个维度（本轮窄范围）

#### RFC ADHERENCE — **PASS**

C-284 闭合：AC-9 的措辞与生产一致，1023px 单列有真浏览器断言（探针打红），
AC-19 心跳锁补上（探针打红）。无新阻塞。

#### RULES COMPLIANCE — **PASS（本轮改动）**

改动是文档 / 测试，无新代码路径；未发现新违反。TEST-1 的锁成立。

#### SECURITY — **PASS（本轮范围）**

无生产代码 / 投影 / 鉴权变化；旧 SEC 结论不重查。

#### PERFORMANCE — **N/A（本轮范围）**

无生产行为变化。

#### MAINTAINABILITY — **PASS**

测试断言直接；文档 / 测试口径一致。非阻塞：席位 `disabled` 无直接断言（见 §2）。

### 5. 结论

**Overall Risk Level: Low.**

**0 条阻塞 → RFC-012 Status = `Reviewed`。** Round 8 的唯一阻塞 C-284 已闭合
（措辞如实 + 1023px 单列有牙 + AC-19 心跳锁），全量门禁重跑全绿、无回归。

**Blocking Issues**：无。

**Improvement Suggestions（非阻塞）**

- 在 `game.spec.ts` 的席位断言处补 9 个按钮 `toBeDisabled()`（或在无 `onSelect` 的
  `SeatGrid` 组件用例里断言 `disabled`），锁住 AC-9 新写的「只读」描述。
- 既有的墙钟敏感用例 `tests/server/turn-gate.test.ts:88`（`Date.now()` 边界）在高负载下
  会偶发 1ms 越界；可考虑放宽阈值或改假时钟（本轮未动）。

## Round 10 -- 2026-12-21

**Changes requested，整体风险 High。** 按住回车关闭天亮弹窗会直接跳过猎人的遗言。白天开枪或竞选时自曝与入夜同批到达时，玩家也可能只看到入夜提示。已发言死者在菜单缺少出局文字。以下三个问题均可在待审字节上复现。

### 版本、范围与独立性

- 独立评审子会话，未接触实现对话，未参与实现。按原仓库 `codex/rfc-012-stage-and-focus` 的 `a227777c2ef20a5a91d25295983bf9e54fa3c883` 全量审查 29 项 AC。原件开始时含该提交，已暂存、未暂存和未跟踪改动均为空。§2 的 012 为 `Implemented`，§3 及 RFC 的 `Depends on` 均仅列 011，011 为 `Reviewed`。026 第五轮已通过。
- 从 §8.26 与 `git diff fbbc3a5..a227777 --stat` 核对 29 个文件（3 份文档、11 个客户端文件、15 个测试及夹具）。复核 D63 至 D65、C-306 至 C-308、C-311、C-313，沿用 022/024 的竞选和遗言语义、025/026 的播报与真人计时。主屏九席及菜单只读列表并存。短屏讨论正文、警长各类选项的详细交互和美术分别按 032、035、036 的边界处理。本次未改引擎和服务端，仍追到真实事件、投影、接口与调用方。
- 按 PRD 的浏览器游戏及 Web 应用范围核查对局、键盘、可读性、视口、权限投影、接口、首屏性能。原生安装包与商店发布、硬件输入设备、SEO、云端账号同步和实时渲染帧率 N/A，均无本轮交付或相关契约。
- `git worktree add --detach` 建立独占的 `%TEMP%\howl012-r10-e79c`，登记与 HEAD 已核对。无额外补丁或新文件。按 `git ls-files -z` 路径顺序逐文件 SHA-256，再对路径和摘要对的 JSON 取 SHA-256。排除环境文件名（仅跟踪模板），原件、副本在探针前后 708 个文件均为 `86a7388ee00b99c11b5fad57f25361e468e8d6633051112426def844764f429e`。另以 Git 状态核查模板未修改。除两份评审记录外的 706 个文件为 `4c3a89b109836cab00ee21f2975042369d50d672e0e1d1a63156e617257a78e8`。所有执行、构建、浏览器、变异均限副本。原仓库仅追加本轮报告和维护索引。

### 阻塞项与复现

**B1 · C-324 · 高 · 一个长按会跳过首夜遗言（AC-25，A11Y-5，UI-6，C-307）。**

- `src/client/components/ResultModal.tsx:49-69,92-94` 在确认后解除捕获并把焦点交给输入框。`SpeechInput.tsx:57-62,95-100` 收到同一按键的自动重复事件时再次提交，空文本走 `GameFooter.tsx:186` 的 `SPEECH_SKIP`。
- P1 在已构建客户端、本机真实 HTTP 路由与脚本 AI 上，用 Chrome 1280×800 执行 `openWithShortNarration(page, '/?seed=2')` 和 `waitForDawn`。1 号猎人与 7 号同夜出局，在“天亮了”连续两次 Shift+Tab。记下 POST 数，`keyboard.down('Enter')` 后等 `#speech:focus`。对照组立即 `keyboard.up('Enter')`，新增 `actions: []`，仍为“1 号遗言”。实验组保持按下 450 ms，再 `keyboard.down('Enter')` 模拟键盘自动重复，最后才 `keyboard.up('Enter')`。
- 浏览器捕获轨迹为 `keydown/false/知道了 → keydown/true/speech → keyup/false/speech`。第一次按下时两个组均发送 0 次动作。实验组最后为 `actions: ["SPEECH_SKIP"]`，HTTP 响应出现 `LAST_WORDS_SKIPPED`。玩家一次确认即失去遗言机会。`tests/e2e/game.spec.ts:332` 和 `tests/client/last-words.test.tsx:119` 只验证短按。
- 建议防止关闭键在松开前触发下一层操作，保留即时还焦点和下次独立按键。用上述真实重复事件检查直到 keyup 都没有动作，松开后新按键仍能主动发言或跳过一次。覆盖下层对话框以及其他可提交的焦点落点。

**B2 · C-325 · 高 · 后到的入夜信息覆盖同批公开结果（AC-25，RFC §2.8）。**

- `src/client/App.tsx:110-125` 对整段公开流只取 `latestKeyResult`，`src/client/key-result.ts:23-125` 逐项覆写。`src/engine/phases/night.ts:565-601` 和 `vote.ts:106` 会在一次合法动作中依次产生开枪、死亡与入夜。无需轮询延迟即可漏报。
- P2 用 `tests/fixtures/day-vote.ts` 的 `votingGame(1)`（seed 13、警长 4 号）到首日投票。向 `step` 依次提交全体存活者投 9 号、9 号跳过遗言、9 号猎人开枪带走 2 号。把增量写入内存测试局，用 `project` 和 `api.game` 读取本人前后两次投影。`DAY_HUNTER_SHOOT → NIGHT` 的新增公开事件为 `HUNTER_SHOOT → PLAYER_DIED → NIGHT_STARTED`。只给首条返回 `seq 87 / 猎人开枪 / 9 号猎人开枪带走 2 号。`，给完整公开流只剩 `seq 89 / 第 2 夜 / 天黑请闭眼，狼人开始行动。`。
- Chrome 消费这两次真实 GET 的响应，先关闭“9 号被放逐”，用 MutationObserver 记录后续全部 `alertdialog` 变化。仅在 851.2 ms 出现“第 2 夜”，2859.5 ms 消失。开枪者和被带走者均未在结果层出现。P3 在 `votingGame(1, 'DAY_SHERIFF_WITHDRAW')` 让 1 号自曝，3 号观察者的公开流依次多出 `SELF_EXPOSE / PLAYER_DIED / SHERIFF_ELECTION_FAILED / PHASE_CHANGED / DAY_STARTED / NIGHT_STARTED`，也只剩“第 2 夜”。改在普通 `DAY_VOTE` 自曝，对照结果为“1 号自曝出局”。
- 建议按已确认进度保留同批尚未确认的阻塞结果，可逐项展示或合并完整事实。避免被后续信息计时器消掉、重复播放旧结果或提前报 `ready`。仅取公开事件。用上述两条真实事件流回归，分别断言开枪与自曝结果、手动关闭、信息层自动收起和再轮询行为。`tests/client/key-result.test.tsx:82-128` 的单事件夹具无法发现覆盖。

**B3 · C-326 · 中 · 菜单席位“已发言”掩盖出局状态（AC-6、14，RFC §2.3，F26）。**

- `src/client/board-presentation.ts:7-15` 优先返回“已发言”。`SeatRoster.tsx:48-51` 只为主桌补了“已发言 · 已出局”。`SeatGrid.tsx:27-49,64` 的文字与可访问名称仍用单一状态。`styles/game.css:111-124` 的删除线和颜色不能向读屏传达此差别。
- P4 复用 P2 入夜后的真实投影，`buildBoard → SeatGrid`。9 号和 2 号均为 `alive:false, hasSpoken:true`，实际名称仅“9 号：已发言”“2 号：已发言”。存活 1 号同样是“已发言”。另由 `nightTrace(20261117)` 走狼刀村民、查验、女巫毒狼、全员不上警、首名死者发言的合法路径，投影 `dead:[2,6], spoken:[2], current:6`。菜单名称为“2 号：已发言”“6 号：发表遗言”。双视口浏览器复查也能看到主桌和菜单分别为“已发言 · 已出局”和“已发言”。
- 建议主桌与菜单共用组合状态，文字与可访问名称都保留已公开的生死信息。按 RFC-024 AC-10 保留“已发言”及当前遗言进度，可并列“已出局”。更新 `tests/client/last-words.test.tsx:171-187` 中只允许单一文字的精确断言，补普通白天发过言后出局的两处断言，竞选未公告期间仍以脱敏投影为准。

### 运行结果与对照

Windows，Node 22.24.0，pnpm 10.33.0。浏览器用 Playwright 的本机 Chrome、Firefox、WebKit。`E2E_PORT=54382`，`PERF_PORT=54383`。脚本 AI 与本地投影夹具，无付费调用。下表保留关键原始输出，重复警告与逐条通过行省略。

| 命令 | 基线 | 全部恢复后 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0，复用 281 个包 | 沿用副本内安装 |
| `pnpm typecheck` | 0，三个 tsconfig 的 `tsc --noEmit` | 0 |
| `pnpm lint` | 0，`eslint .` | 0 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同文 |
| `pnpm test` | 首次 1。unit/client 为 `161 passed (161)`、`1558 passed (1558)`（65.24 s）。meta 只过 8/9 文件、63/70 项，`tests/meta/voice-pack-import.test.ts` 有 `spawnSync py ENOENT` 和 `ffmpeg failed: undefined`。按下文修正本进程工具路径重跑 `pnpm exec vitest run --project meta`，0，`9 passed (9)`、`70 passed (70)`（84.95 s） | 全命令 0，`161 passed (161) / 1558 passed (1558)`（85.02 s），`9 passed (9) / 70 passed (70)`（107.86 s） |
| `pnpm build` | 0，客户端和服务端均完成，`App-Brxne8Iv.js 209.67 kB` | 0，`gzip: 61.73 kB`，`dist/server/index.js 367.85 kB` |
| `pnpm test:perf` | 0，`3 passed (4.0s)` | 0，`3 passed (4.4s)`，包括五次冷启动首屏可交互中位数 ≤ 2 秒、入口与全客户端模型代码隔离 |
| `pnpm test:e2e` | 0，`35 passed (4.7m)`，Chrome 31、Firefox 2、WebKit 2 | 0，`35 passed (4.9m)`，同三浏览器与数量 |
| `git diff --check fbbc3a5..HEAD`、`node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 对恢复后的待审版本执行 | 各 0。空输出、`21 个固化技能与 lock 一致`、`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 16 warning(s)`，含跨 RFC 拆分、F45 未分配、037 待复核 |

- 指定本机 Python 3.12.16（进程变量 `HOWL_PYTHON`）和 FFmpeg / ffprobe 9.0.2（进程 `PATH`）。未改仓库配置。恢复后测试的临时输出置于副本依赖目录下的独占路径。Node 提示 UNDICI-EHPA 为实验特性及颜色设置忽略，不影响退出码。
- 定向基线 `pnpm exec vitest run --project client tests/client/status-handoff.test.tsx tests/client/turn-status.test.tsx tests/client/key-result.test.tsx tests/client/last-words.test.tsx tests/client/spectator.test.tsx tests/client/app.test.tsx`，0，`6 passed (6) / 70 passed (70)`。全量中的 `tests/server/selfplay.test.ts` 还运行 `HOWL_FAKE_AI=1` 的 `scripts/selfplay.ts --games=2 --seed=3`，检查两局成功、摘要与事件文件、胜负之和等于 2。未把脚本 AI 当成真实模型效果。
- `coverage/coverage-summary.json` 汇总引擎源码，行 1125/1165（96.56%），分支 884/996（88.75%）。本次没有改引擎，以上指标不能证明界面行为。
- P1 至 P6 均由副本内 `node --import tsx --input-type=module -` 运行内存脚本，命令退出 0。P1 和 P2 的浏览器及服务端结果、P3 的真实投影、P4 的 DOM 与上文行为一致。退出码只表明完成采集。P2 用重建后的客户端第二次测得入夜弹窗 1029.3 至 3037.0 ms，随后打开菜单，2、9 号的名称和可见文字均只含“已发言”，主桌同时含“已出局”。
- P5 用可控 GET 投影和停在当前句的浏览器语音替身，三浏览器各测 360×720 及 1280×800。牌局轮到 1 号，5 至 9 号的台词尚在队列，实际 `speaker:["5"], me:"待接手", box:false`。键盘 Enter、空格依次只点亮 6、7 号，快进后 `speaker:["1"], me:"正在发言", box:true`。全程 `actions:[]`，`turns:["blocked","ready","blocked","ready"]`。在已打开的菜单上注入公开放逐，双向 Tab 后仍为“知道了”，牌桌 inert，Escape 逐层还焦点。未出现页面横滚，移动席位条高度 69.45 至 72 px。额外在 360/1024 px 检查警长、警上及已发言死者文字，均在席位条高度内且能命中。
- P6 用 Chrome 两档视口检查帮助词表，八个按钮分别聚焦后 `aria-describedby` 对应非空 `role=tooltip`，无 `title`，首个术语悬停可打开。普通发言与遗言均有分离的 `speech-hint` 文案，`#speech.value === ''`。

### 反向探针与上一轮复核

第九轮已关闭 C-284，无遗留阻塞需迁移。本轮重新验证 1023px 单列、五秒重报与第九轮提出的只读按钮建议。M11、M07、M16 均因目标断言变红，恢复后原用例全过。C-307 在短按路径通过，P1 证实长按仍未闭合。

每次对单个文件检查目标只匹配一次且当前字节等于待审字节，内存备份后单点改变，写后比对变异字节，定向运行，最后从备份恢复并校验完整 SHA-256。表内仅缩写到 12 位。客户端命令为 `node node_modules/vitest/vitest.mjs run --project client` 加表内 `tests/client/<名>.test.tsx`，其中 `game-state` 为 `.test.ts`。浏览器命令为 `node node_modules/@playwright/test/cli.js test tests/e2e/<名>.spec.ts --project=chromium`，M11 另带 `-g 1023px`，每次重建。K 代表 `key-result, app, last-words, turn-status, ux-fixes, ux-fixes-home`。预期均为所列行为退化使定向测试失败。

| 编号与文件行 | 变异与预期侦测点 | 原摘要 → 变异摘要 | 实际 |
|---|---|---|---|
| M01 StatusBar:126 | 竞选未定时报无警长，status-handoff | 9f707e3a4690 → 5c4f4f7d67c3 | 1，6/9 失败，六个竞选阶段 |
| M02 board-presentation:39 | 播报者固定本人，turn-status:206 | 68ee8b1ea55a → 03fd74cd8f22 | 1，1/7 失败，1 取代 5 |
| M03 App:376 | 菜单忽略播报，turn-status:216 | 0596c7867a71 → 266d07dd5a58 | 1，1/7 失败，缺“5 号：播报中” |
| M04 App:200 | 公告丢失补听，turn-status | 0596c7867a71 → 4fc9dd995bb2 | 1，1/7 失败，提前播“轮到 1 号” |
| M05 App:266 | 取消 inert，key-result | 0596c7867a71 → d63d3a31b79c | 1，5/14 失败，背景未隔离 |
| M06 ResultModal:53 | Escape 只聚焦不关闭，key-result | b25038aa1010 → 90f8e859d394 | 1，6/14 失败，结果框仍在 |
| M07 App:144 | 5 秒心跳改 50 秒，turn-status:282 | 0596c7867a71 → 9d7650ad2f24 | 1，1/7 失败，`expected 1 to be greater than 1` |
| M08 SeatRoster:50 | 移除已发言死者的出局文字，last-words、components、characters、game-state、a11y | 1f0309a869d0 → a5e692e9b737 | 0，63/63 仍绿，见 B3 |
| M09 ResultModal:35 | 入夜自动关闭从 2 秒延到 4 秒，K | b25038aa1010 → c56abf6e12cd | 0，59/59 仍绿 |
| M10 layout.css:160 | 隐藏移动模型名，浏览器 status | 0e01e70dd2b4 → 62a2cb57de81 | 1，1 项失败，`Expected: visible / Received: hidden` |
| M11 layout.css:176 | 桌面起点 1024 改 1000，浏览器 game | 0e01e70dd2b4 → 21c39f500fff | 1，1 项失败，`Expected length: 1` |
| M12 board-presentation:54 | 取消待接手，turn-status | 68ee8b1ea55a → 8a000f18ae9c | 1，1/7 失败，“未发言”替代“待接手” |
| M13 ResultModal:68 | 取消还焦点，key-result、last-words | b25038aa1010 → 3780b2c6810e | 1，7/23 失败，含遗言输入框失焦 |
| M14 App:284 | 主桌忽略播报，turn-status:206 | 0596c7867a71 → fbeb6ba48916 | 1，1/7 失败，1 取代 5 |
| M15 ResultModal:35 | 定时回调清空，K | b25038aa1010 → 3de518db08f9 | 0，59/59 仍绿 |
| M16 SeatGrid:49 | 菜单只读按钮改可用，浏览器 status:159 | 3e4c85a7b4d5 → af6b55e58b02 | 1，1 项失败，`Expected: disabled / Received: enabled` |

### 29 项验收与测试有效性

表内省略常规 `tests/client/`、`tests/server/` 等前缀及 `.test.ts(x)` 后缀。浏览器 `game.spec.ts` 包含由 `game-layout.ts` 和 `game-keyboard.ts` 注册的检查。

| AC | 判定 | 退化时会失败的断言与剩余缺口 |
|---|---|---|
| 1 | 通过 | status-handoff 区分首夜、六种竞选阶段、4 号 1.5 票、移交至 6 号、撕徽、流选、未知值。status.spec 校验离线与完整长模型名、计时器、各行文字首尾命中及身份与讨论入口。M01、M10 |
| 2 | 通过 | components:86、266 验证点击说明、描述 ID、悬停打开、移开消失、聚焦再打开。a11y:450 比较八个术语。P6 |
| 3 | 通过 | security/no-hardcoded-terms 扫客户端术语字面量，a11y 用共享 TERMS 对照引导标签。TermHint 取共享解释 |
| 4 | 通过，有测试缺口 | a11y:435 检查 `speech-hint` 与独立文案，last-words:134 比较提交全文。components:104 只渲染引导。P6 两种输入初值为空 |
| 5 | 通过 | components:111 断言关闭后存储值为 `1`，重新挂载找不到引导标题 |
| 6 | 部分失败 | turn-status:155 比较两处播报者、待接手、警长及恢复后的“已发言”。M02、03、12、14。B3 的复合状态在菜单缺失 |
| 7 | 通过 | game-state:136 第二天首席不会沿用前一天进度，发言及跳过均依最近的 `DAY_STARTED` 推导。警长和遗言另测 |
| 8 | 通过 | game-layout:15、112 与 game.spec:186 检查 360px 页面宽差 ≤ 0，含发言和投票态。P5 |
| 9 | 通过 | game-layout:30、148 比较两栏与单列。status.spec:40-70、157-159 逐席检查 9 张卡、头像、昵称、状态、滚动后文字命中及 ≤72px，菜单另有 9 个具名禁用按钮。M11、16，P5 |
| 10 | 通过 | game-layout 的手机输入与顶栏、计时器几何分离检查和 :244 输入框中心真实命中，game.spec 的手机讨论正文可滚动 |
| 11 | 路径通过，B1 影响长按 | game-keyboard 实际 Tab 定位输入、Enter 发言、选票零请求、确认再发一票。components:70 Enter 选席，voice-stage:278 验证键盘推进。P5 验证浏览器 Enter 和空格 |
| 12 | 通过 | a11y 检查无替代 outline、focus-visible 宽度，game-layout:276-278 要求真实聚焦后的宽度大于零、样式非 none |
| 13 | 通过 | a11y 比较昼夜基础色、语义色和角色配色。game-layout:319 对实算对比值逐个要求 ≥4.5 |
| 14 | 部分失败 | components:22、39、55 及 a11y 核查倒计时、阵营、普通三态文字。死者兼已发言时见 B3、M08 |
| 15 | 自动通过，M-3 未验证 | turn-status:206-236 断言公告包含本人、5 号播报与下一步，交接后恢复轮次。计时已改变且 MutationObserver 零调用，计时器 `aria-live=off`。M04、P5 |
| 16 | 通过 | game-loop:52、173、177 要求真实 `POST /play` 完局、seq 从 1 连续、重复启动不另开循环。通道用例验证真人等候 |
| 17 | 路由重复写入回归通过 | channels:971-975 检查末位发言写入后零 `REJECTED` 且仅一条发言。game-loop:173 只断言连续编号，未单独断言整局零拒绝 |
| 18 | 通过 | phase-timer 对 21 个限时与 6 个自动阶段做全集比对，校验 100/20/120、覆盖值和放行起点。speech、turn-gate 核对主视图与计时路由、过期状态 |
| 19 | 短按与计时通过 | turn-status:239、253、299 检查 `blocked → ready → blocked → ready`、心跳及停止。turn-gate 检查起点、失联释放及暂停续计，M07。P1 的错误动作另计 B1 |
| 20 | 通过 | voice-gate 校验心跳、played/off、15 秒；voice-wait-placement、voice-visibility 约束真人与可见性，voice-stage 校验队列、失败关闭和自动开关。voice 与 voice-tts 浏览器覆盖输入隐藏和播放推进 |
| 21 | 通过 | wolf-chat、wolf-chat-room 比较 100 秒、普通 30 秒与脚本 5 秒准备门槛、多条消息及当夜进度。strengthen 验证空消息 `400 EMPTY_WOLF_CHAT` |
| 22 | 通过 | wolf-vote 客户端检查改选、确认后锁定和实时票型，engine/wolf-vote:322、375、425 断言未确认不计，wolf-vote-visibility 核查投影 |
| 23 | 通过 | sheriff、sheriff-integration 覆盖上警、退水、投票重投、顺序、归票、移交与撕徽，:480 检查公告前仍为 9 人，:503 校验 1.5 票。同批自曝提示见 B2 |
| 24 | 流程通过，意外跳过失败 | engine/server 的 last-words 检查首夜顺序、放逐归属、先遗言再开枪。客户端 :134、151 断言主动发言与跳过各一次。P1、P4 见 B1、B3 |
| 25 | 失败 | key-result:72-208 验证首焦点、正反 Tab、Escape、点击、层叠关闭、私密查验不弹。game.spec:332 单次回车动作为空，手动发言只有 SPEECH。M05、06、13。P1 至 P3 证实长按及同批覆盖漏洞，M09、15 暴露计时断言缺失 |
| 26 | 通过 | game-menu 检查初始焦点、首尾循环、关闭还焦点，game.spec 真 Tab 与反向 Tab 不能逃出。playtest-ui 核验设置开关，key-result:156 与 P5 检查叠层 |
| 27 | 通过，有测试缺口 | playtest-regressions:122 卡住决策仍到点合法结算。settlement:55 验证“时间到”后 5 秒内出现刷新，未测满 3 秒前必须隐藏，代码见 use-game-session:113 |
| 28 | 通过 | app:174、209 分开核查实时降级与刷新后提交记录，用 use-stream:65 检查三次触发告警、两次未触发 |
| 29 | 通过 | shared/domain:46、actions:43、events:146 比较 27/18/39 与集合去重。playtest-ui 校验私票回执、重选、滚动、竞选日期和自动开关。ai-mode 及 game.spec 验证模式确认和发牌占位 |

### 五维结论与建议

| 维度 | 判定 | 证据与建议 |
|---|---|---|
| RFC 符合性 | FAIL | §8.26 的短按和交接主路径可重现。B1 至 B3 仍影响 AC-6、14、24、25。按公开事件批次和完整按键周期验证 |
| RULES | FAIL | A11Y-5、UI-6 要求解除阻塞不得代交操作，P1 违反。引擎分层、接口和 §6 未裁决分支无改动，P2 至 P4 都是已有合法动作，不需要改玩法 |
| 信息边界 | PASS（本轮范围） | App 取安全投影，结果只读公开事件。私查不弹、竞选掩盖首夜死讯、普通观战及语音可见性用例通过。新增呈现代码未接入原始状态、模型调用或密钥，未改日志与复盘 reason。后续修复按公开进度处理 |
| 性能 | PASS（已测范围） | 三项性能检查通过。补听只映射九席，计时变化无重复公告，心跳停止有反向证据。未测真实模型延迟和高并发 |
| 可维护性 | NEEDS WORK | 主桌单独拼接死者状态导致两处含义分离。建议共用显示函数，并修正下列测试与证据索引 |

**非阻塞建议。** N1（C-327）按 §2.8 给 `ResultModal` 补足两秒前仍显示、到点自动收起、相同 seq 重渲染不重置、危险结果不会自动关闭的断言。当前基线 P2 约 2.008 秒收起，`key-result:219-243` 只测标题和正文。M09 与 M15 均仍绿，§8.26 称自动关闭“继续覆盖”证据不足。

N2（C-328）按真实测试层次修正测试计划。AC-4 直接检查两种输入初值。AC-11 的 `voice.spec.ts:162` 对发言框按 Enter，语音舞台按键在 `voice-stage:278-314`。AC-17 的整局无拒绝应补到 `game-loop`。AC-27 的刷新宽限可用受控时钟检查边界。P5、P6 是本轮实测，未写入产品测试。

**未验证。** Windows 环境无法完成 M-3 指定的 macOS VoiceOver 从首夜至首投的实际听感，真实移动设备及 M-6 人工体验未执行。长模型名为可控响应，未做付费模型、真人听感、真实网络延迟验证。此前通过的浏览器自动化不替代这些人工结论。待修复后需独立复核 B1 至 B3 的正向复现和反向退化。

## Round 11 -- 2026-12-21

**Changes requested，整体风险 High。** 第十轮三条原始复现路径均已修复。另有两个操作仍会让 1 号猎人失去遗言机会。长按回车关闭游戏菜单会跳过遗言或发出未写完的草稿。双击天亮遮罩时第二击也能点到背景「跳过」。两条路径均从浏览器请求和服务端返回确认，不能据现有自动化全绿签收。

### 范围与隔离

- 独立评审，未参与实现、未见实施对话。原件分支 `codex/rfc-012-stage-and-focus`，HEAD `6b673463711957edd54be940db75a2bfd36a59e5`，开始时已暂存、未暂存、未跟踪均空。§2 的 012 为 `Implemented`，§3 与抬头均只依赖 011，已 `Reviewed`。核对 012 §8.26、§8.27、上一轮及 C-307、C-324 至 C-328。按 `git diff --stat fbbc3a5..a227777` 的 29 个文件和 `git diff --name-status HEAD^ HEAD` 的 22 个文件追到现行调用方。本次返工含 8 个客户端文件、10 个测试与夹具、4 个文档或记录。复核全部 29 项 AC，包括 022、024、025、026 的契约及 014、034、037 的终局接管。
- `git worktree add --detach` 在 `%TEMP%\howl012-r11-7d31` 创建副本，核对登记与提交，无需叠加补丁或新文件。构建、服务、浏览器和变异都限副本，日志另存独占临时目录。共 721 个跟踪文件。跳过环境文件名后，按 `git ls-files -z` 顺序取 720 个相对路径和逐文件 SHA-256，对二元组数组的 JSON 再取 SHA-256，原件和副本均为 `74f1fccc03ff89270d1c3d116963dc678cf27e6bc12b78009790e95ba380afc6`。另用 Git 核对模板无差异。排除两份评审记录后为 `67dad374bfe8069a47d49a2e2142608fef51a46eb5a10c908d524630383ffeb2`。
- 按 PRD Product Type 的浏览器游戏和 Web 应用核查一局推进、引导、视口、无障碍、浏览器、首屏与服务端投影。商店认证、实时帧预算、手柄、存档格式、登录、跨用户资源授权、SEO、多端同步 N/A，当前产品无相应交付。D63 的常驻席位、D64 的阻塞隔离、D65 的保留信息是本轮依据。后续美术和短屏讨论正文的改版分别归 036 和 032。

### 新阻塞及可重做的实局证据

**B1 · C-332 · 高 · 关菜单会直接跳过遗言或发送草稿（AC-11、24、26，F30，A11Y-5）。**

1. Chrome 1280×800，使用 `scripts/e2e-server.ts` 同款脚本 AI、HTTP 路由和构建产物。按 `tests/e2e/game.spec.ts:332` 的 `openWithShortNarration(page, '/?seed=2')` 和 `waitForDawn` 走到首夜 1、7 号出局。两次 Shift+Tab 后短按 Enter 关闭「天亮了」，等 `#speech:focus`。
2. 在空框按 Escape，再 Tab 到游戏菜单的「关闭」。`keyboard.down('Enter')` 关闭菜单并还焦点。等 450 ms，再发一次 `keyboard.down('Enter')` 模拟一次自动重复，最后 `keyboard.up('Enter')`。另跑一局在打开菜单前输入「这句话还没写完」。对照组在「关闭」只短按回车。
3. 捕获轨迹 `keydown/false/关闭 → click/关闭 → keydown/true/speech → keyup/false/speech`。短按新增 `actions:[]`，焦点在输入框。两次长按实验分别是 `["SPEECH_SKIP"] → ["LAST_WORDS_SKIPPED"]` 和 `["SPEECH"] → ["LAST_WORDS"]`，遗言框均消失。未等到超时，无第二次独立确认。
4. `src/client/use-key-result.ts:12-19` 只记录结果层上的按键。`components/GameMenu.tsx:44-53,105` 还焦点后，重复事件进 `components/SpeechInput.tsx:57-62,95-100`，经 `components/GameFooter.tsx:185-186` 发出动作。建议在阻塞对话框间共用关闭键保护，直到松键才允许同键再次操作，保留及时还焦点与正常打字。用空框、已有草稿、短按、长按和松开后新按键分别核对请求数及正文。`tests/client/game-menu.test.tsx:44-110` 只覆盖焦点循环和 Escape 归还。

**B2 · C-333 · 高 · 双击结果遮罩会误点「跳过」（AC-24、25，FR-54，UI-6，A11Y-5）。**

1. 同局另起两个样本。保留「天亮了」并等待首焦点。取 `.app__footer` 内文字为「跳过」的按钮中心，本机为 (162.62, 750.59)。点击前 `document.elementFromPoint` 返回 `result-modal__backdrop`，目标仍在 inert 牌桌下。使用真实坐标输入，无脚本调用底层按钮。
2. 单击只关闭遮罩，`actions:[]`。执行一次 `page.mouse.dblclick(x,y,{delay:45})` 则观测到 `click/detail=1/DIV → click/detail=2/BUTTON跳过`，随即 `actions:["SPEECH_SKIP"]`，响应含 `LAST_WORDS_SKIPPED`。玩家对遮罩的一次双击结束了自己的遗言。该结论限定于遮罩位置，未声称「知道了」按钮中心与背景「跳过」重合。
3. `src/client/components/ResultModal.tsx:76-83` 的遮罩首击直接关闭，`App.tsx:108-110,253,378-380` 同时撤下 inert，第二击落到 `SpeechInput.tsx:107-113`。建议让需要确认的结果只响应明确确认和 Escape，并验证同一连击不能触发重新露出的下层操作。保留独立的下一次主动操作，无需改变服务端计时。现有 `game.spec.ts:332-368` 只有键盘的反向保护。

**交叉核实。** 另用 `nightTrace(20261117)` 推进到两人首夜遗言，以 2 号为观察者、本人待遗言，用真实公开投影替代 GET 并记录动作请求。360×720 的 Chrome、Firefox、WebKit 各跑三条。直接按住回车关结果均为 `[]`，按住回车关菜单、对准「跳过」双击遮罩均为 `["SPEECH_SKIP"]`。这九条仅截取请求，实局写入证据来自上面的 Chrome HTTP 对照组。

### 上轮条目双向复核

| 上轮编号 | 复现与正向证据 | 撤回后与恢复后 |
|---|---|---|
| B1 / C-324 | 重做 P1。两次反向 Tab，直接在「知道了」短按或按住回车 450 ms 再重复，均回到遗言框，动作空。保持按下时记录到 `keydown/true/speech`，松开后主动发言恰一次 `SPEECH → LAST_WORDS` | M01、M21 捕获重复跳过，恢复后原路径通过。关闭原结果框长按项，C-307 的整体隔离仍受本轮 B1、B2 影响 |
| B2 / C-325 | 重做 P2、P3。用 `resultBatches` 的种子 13 真实局和投影。确认 9 号放逐后，#87 开枪、#88 死亡、#89 入夜到达，先见「9 号猎人开枪带走 2 号」。退水期自曝用 3 号视角，#41 至 #46 先见 1 号自曝与平安夜两行。2.25 秒后确认仍有焦点。按住 Escape 只关第一层，第二夜提示各显示 2002、2004 ms，35 次读取中未重复弹出 | M02、M09 至 M11、M22 退化后失败。恢复后通过。关闭同批覆盖问题 |
| B3 / C-326 | 重做 P4。上述猎人局的 2、9 号都显示「已发言 · 已出局」。另跑首夜刀村民、查验、毒狼、全员不上警，2 号发言后 `deadSeats:[2,6], spoken:[2], current:6`。两处名称及文字均有 2 号已发言、6 号发表遗言和各自已出局。360×720、1024×720、1280×800 逐行两端实际命中 | M03、M04、M23 报出缺失的组合文字或菜单名称。恢复后通过，关闭 |
| N1 / C-327 | `result-batches:45-107` 在 1000 ms 重渲染，1999 ms 未关，2000 ms 只调新回调一次，危险结果另等 9000 ms 仍未关。层间无 ready | M05 至 M08、M11 均红，恢复后通过，关闭 |
| N2 / C-328 | 发言与遗言提示初值、语音舞台按键与发言框按键分层、整局零拒绝及 2999/3000 ms 边界均找到实跑断言，详见 AC 表 | M12、M13 均红，恢复后全量通过，关闭 |

### 门禁和执行范围

Windows、Node v22.24.0、pnpm 10.33.0。按 README 在验证进程指定 Python 3.12.16 与配套 ffmpeg / ffprobe 9.0.2，浏览器与性能端口为 54891、54892。测试临时输出在副本的依赖目录内，未复制密钥、历史构建或外部日志。下表为命令退出码与关键输出。

| 命令 | 待审基线 | 全部探针恢复后 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0，`resolved 281, reused 281, downloaded 0, added 281, done` | 沿用副本安装 |
| 定向 Vitest，见下文 | 0，`9 passed (9) / 73 passed (73)`，4.89 s | 0，同范围，4.34 s |
| `pnpm typecheck` | 0，三个 tsconfig 的 `tsc --noEmit` | 0 |
| `pnpm lint` | 0，`eslint .` | 0 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同文 |
| `pnpm test` | 0，`165 passed (165) / 1593 passed (1593)`，66.33 s。meta `9 passed (9) / 70 passed (70)`，72.18 s | 0，同范围，66.91 s，meta 69.38 s |
| `pnpm build` | 0，`✓ built in 189ms`、`✓ built in 76ms`，App 211.48 kB，gzip 62.28 kB | 0，`✓ built in 175ms`、`✓ built in 73ms`，App 大小不变 |
| `pnpm test:perf` | 0，`3 passed (3.5s)`，入口隔离、客户端产物扫描及五次冷启动中位数 ≤ 2 秒 | 0，`3 passed (3.5s)` |
| `pnpm test:e2e` | 0，`37 passed (4.8m)`，Chrome 33、Firefox 2、WebKit 2 | 0，`37 passed (4.9m)`，三引擎同范围 |

- 定向命令为 `pnpm exec vitest run --project client --project unit` 加 `tests/client/` 中的 result-batches、key-result、last-words、turn-status、status-handoff、app、settlement（均为 `.test.tsx`）与 `tests/server/visible-results.test.ts`、`tests/server/game-loop.test.ts`。恢复后另跑 `pnpm test:e2e tests/e2e/game.spec.ts tests/e2e/result-batches.spec.ts --project=chromium -g '玩家是猎人|同批公开结果'`，0，`2 passed (18.1s)`。
- 引擎 `coverage/coverage-summary.json` 行 1129/1165（96.90%），分支 890/996（89.35%）。完整测试包含 `tests/server/selfplay.test.ts:193-207` 的 `HOWL_FAKE_AI=1`、`pnpm exec tsx scripts/selfplay.ts --games=2 --seed=3` 及独占输出目录。本轮无引擎、真实模型或新依赖变更。
- `git diff --check HEAD^ HEAD`、`node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` 各 0。分别无输出、`21 个固化技能与 lock 一致`、`74 requirements, 71 features, 94 rules, 37 RFCs` 及 `0 failure(s), 15 warning(s)`，14 项共享功能拆分与 1 项 F45 推迟。Node 的 UNDICI-EHPA 实验特性和颜色设置警告未改变结果。
- 额外实局与投影检查均在副本通过 `node --import tsx --input-type=module -` 运行内存脚本。首次实局采集结束后对局等待定时器使进程驻留，核对 PID、启动时间和命令后停止，外层退出 1。增加单击对照，关闭浏览器和本地服务后显式结束进程，七条实局路径复跑退出 0。其余采集均为 0。脚本成功代表取得记录，行为是否符合要求见上文。

### 单点变异

每次在副本内存备份目标，核对与待审提交原文件 SHA-256 相同且替换位置唯一。写后回读命中变异摘要，定向运行后核对无人再改，从备份恢复并逐字节核对摘要。下列为 SHA-256 前 12 位。全部单次测试命令均退出 1，失败原因符合预期，无注入失败或运行环境失败。变异脚本退出 0，随后 `git diff --exit-code HEAD` 为空。

命令为 `node node_modules/vitest/vitest.mjs run --project client` 加表内对应的 `tests/client/<名>.test.tsx`。R 代表 result-batches，K 代表 key-result，L 代表 last-words，T 代表 turn-status。M02 另带 `--project unit tests/server/visible-results.test.ts`，M12 另带 `-t 刷新入口在`。M21 至 M23 为 `node node_modules/@playwright/test/cli.js test tests/e2e/<名>.spec.ts --project=chromium`，M21 另带 `-g 玩家是猎人`，每次由 Playwright 配置重建产物。

| 编号与目标行 | 撤回或退化点，预期侦测用例 | 原摘要 → 变异摘要 | 实际失败 |
|---|---|---|---|
| M01 use-key-result:37 | 移除长按保护，L R K | 99179538c4de → 0c41c2b46b0e | 5/33，跳过遗言及下层误关 |
| M02 key-result:100 | 入夜优先覆盖事实，R 与真实投影 | 20babcfe958b → 6e669fcfb08d | 5/11，开枪与自曝只剩「天黑请闭眼」 |
| M03 board-presentation:13 | 已说完死者只标已发言，L | 2f3787f4b040 → 53506d1ae0f7 | 1/10，缺已出局 |
| M04 board-presentation:12 | 当前死者只标发表遗言，L | 2f3787f4b040 → 62cba5342250 | 2/10，名称及文字不完整 |
| M05 ResultModal:35 | 入夜改为 4 秒，R | 298db65f60a1 → bb85050ff50b | 2/9，两秒时未关 |
| M06 ResultModal:35 | 清空计时回调，R | 298db65f60a1 → 25e637649d01 | 2/9，回调 0 次 |
| M07 ResultModal:34 | 危险结果也自动关，R | 298db65f60a1 → 4534d9b2ef6a | 2/9，回调 2 次 |
| M08 ResultModal:37 | 重渲染重设计时，R | 298db65f60a1 → 5f3c85c232ea | 2/9，原截止点未关 |
| M09 use-key-result:55 | 确认后忽略后续入夜，R | 99179538c4de → a686247d8080 | 1/9，找不到第二层 |
| M10 key-result:93 | 丢弃独立死亡，R | 20babcfe958b → df64b31ed3ff | 3/9，含漏掉「9 号被放逐」 |
| M11 App:110 | 信息层提前放行，R | af6a3ded058f → d7fd10476e84 | 1/9，提前出现 ready |
| M12 use-game-session:120 | 刷新提前至 2999 ms，settlement | e4eccd620683 → 9b79ae02be40 | 1/1，按钮提前出现，实时用例由过滤器跳过 |
| M13 SpeechInput:42 | 初值改为提示，R | baa1392115f3 → ae1e61dd083d | 2/9，两种输入均非空 |
| M14 use-key-result:40 | 初次从全部历史补弹，R | 99179538c4de → a54b489cdd2f | 1/9，最新死讯混入旧内容 |
| M15 board-presentation:39 | 播报席固定为本人，T | 2f3787f4b040 → 5d6abd3875ee | 1/7，1 取代 5 |
| M16 App:131 | 心跳改为 50 秒，T | af6a3ded058f → 6c639900aecf | 1/7，`expected 1 to be greater than 1` |
| M17 App:253 | 移除 inert，K | af6a3ded058f → f67fff90e293 | 5/14，背景未隔离 |
| M18 StatusBar:126 | 竞选中报无警长，status-handoff | 9f707e3a4690 → 5c4f4f7d67c3 | 6/9，六种竞选阶段 |
| M19 App:187 | 公告不传补听信息，T | af6a3ded058f → 758ae2f06fda | 1/7，提前说轮到 1 号 |
| M20 ResultModal:68 | 移除焦点恢复，K L | 298db65f60a1 → 1aca7967b214 | 8/24，焦点留在 body |
| M21 use-key-result:37 | 同 M01，浏览器 game | 99179538c4de → 0c41c2b46b0e | 1/1，:363 实收 `["SPEECH_SKIP"]` |
| M22 key-result:100 | 同 M02，浏览器 result-batches | 20babcfe958b → 6e669fcfb08d | 1/1，:29 六次看到第 2 夜，缺开枪 |
| M23 SeatGrid:27 | 仅菜单已发言死者漏出局，浏览器 result-batches | 3e4c85a7b4d5 → 9302587a7e7b | 1/1，:64 缺「2 号：已发言 · 已出局」 |

### 逐条验收

按 `TEST-STRATEGY.md:461-491` 的 23 行复核 29 项。表内省略 `tests/`、单元和组件测试的 `.test.ts(x)` 后缀。浏览器辅助文件在 `e2e/`，由相应 spec 注册。通过范围为表中断言，未执行的人工部分另列。

| AC | 判定 | 行为退化时应失败的断言或实测缺口 |
|---|---|---|
| 1 | 通过 | client/status-handoff:16,34 起核对首夜、竞选中、当选 1.5 票、移交和撕徽。status.spec:73 起核对手机和桌面的模型名、身份、阶段、记录、计时与警徽文字两端可见。M18 会抓出提前宣告无警长 |
| 2 | 通过 | client/components:86,265 悬停、聚焦和点击出现解释，`aria-describedby` 指向解释元素 |
| 3 | 通过 | security/no-hardcoded-terms 扫组件字面量，client/a11y:450-465 遍历八个 TERMS，缺任一术语会失败 |
| 4 | 通过 | client/result-batches:108-122 分别检查发言与遗言初值为空、独立提示与输入关联。M13 |
| 5 | 通过 | client/components:111 关闭后存入 `1`，重挂载后标题不再出现 |
| 6 | 通过 | client/turn-status:155,206-236 核对唯一 5 号播报、本人待接手、实际轮次及徽记。client/last-words:184-208 和 result-batches.spec 核对两处进度、出局文字及名称。M03、04、15、23 |
| 7 | 通过 | client/game-state:137,168 核对次日从新起点重算、已发言清空、平票 PK 与当前席位按事件恢复 |
| 8 | 通过 | game-layout.ts:15,112 等待实际牌桌，360px 根元素宽度差 ≤ 0。game.spec:186 还要完成手机发言和投票 |
| 9 | 通过 | game-layout.ts:30,37-45,131,148 与 status.spec:40-70,138-160 核对 360、1023 单列和 1024、1100、1280 双列，主屏九席的头像、座号、昵称和状态，桌面九列、手机单行 ≤ 72px。菜单另有九个禁用且具名的席位。见上轮 B3 的复测 |
| 10 | 通过 | game-layout.ts:226-244 比较输入、顶部、主区与 timer 矩形，`elementFromPoint` 命中输入框 |
| 11 | **失败** | game-keyboard.ts 的焦点移动、Enter 发言、选票未投和确认投票通过。client/components:70、voice.spec:162、client/voice-stage:278-314 分别约束席位、输入、舞台按键。缺少按住 Enter 关菜单的请求断言，见 B1 |
| 12 | 通过 | client/a11y:62,76 扫描无替代的轮廓清除和可见焦点，game-layout.ts:277 读 Tab 后 computed outline |
| 13 | 通过 | client/a11y:142,189,226,269 与 game-layout.ts:318-319 校验三种背景及实际正文、次要文字对比度 ≥ 4.5:1 |
| 14 | 通过 | client/components:22,39,55、client/a11y:391 与出局组合回归直接断言倒计时、阵营、存活或出局文字。M03、04、23 |
| 15 | 自动化通过，听感未验证 | client/app:66,79 和 client/turn-status:206-236 查 `role=status` 的本人、阶段、发声席、下一步。timer 单独变化时公告无文本变更，timer 关闭实时播报。M19。人工 M-3 见末段 |
| 16 | 通过 | server/game-loop:52,173-178 断言生产入口至 FINISHED、seq 连续、重复 /play 不启动双循环。server/release-and-entry 经真实路由 |
| 17 | 通过 | server/channels:758,971-975 检查路由先写后只记一份发言，server/game-loop:173 起查整局零 REJECTED |
| 18 | 通过 | server/phase-timer:73,127,151,168 覆盖 21 个限时与 6 个自动相位、100/20/120 秒及环境覆盖。server/speech:115,138 和 server/turn-gate:267 核对两处 timer 同源、起点及过期 410 |
| 19 | 通过 | client/turn-status:239,253,299 核对结果与语音遮挡、放行和每 5 秒重报。server/turn-gate:18-95,136,216 查读入次序、起点、暂停续时、心跳和刷新。M11、16。顺序响应下换层无 ready，另见 N2 |
| 20 | 通过 | server/voice-gate:16,37、voice-wait-placement、voice-visibility 锁真人等待、心跳、15 秒放行及可听范围。client/voice-stage:85,156,194-242,278 与 voice、voice-tts 两份 spec 核对台词推进、键盘、自动开关、played、off 和 TTS 回退 |
| 21 | 通过 | client/wolf-chat:13,58,89,114,151、server/wolf-chat-room:68,90 约束本夜消息、多次聊天、100 秒与 30/5 秒门槛。server/strengthen:453 查空消息 400 EMPTY_WOLF_CHAT 且不当作准备 |
| 22 | 通过 | client/wolf-vote:87,252、engine/wolf-vote:322,375,425、server/wolf-vote-visibility:18,75、server/wolf-chat-room:328,403 覆盖确认锁定、计票可见性、全员确认、到点默认与重投无弃权 |
| 23 | 通过 | client/sheriff:92,146,237,270,517-574 和 server/sheriff-integration:226,420,466 查报名、退水、竞选发言与 PK、重投、移交或撕徽、发言次序及归票。公布前不提前宣告，当选后权重 1.5 |
| 24 | **失败** | engine/last-words:145,171,207,240、server/last-words:173,234、client/last-words:119-208 和 game.spec:332 查顺序、本人可说或跳过、已说状态与先遗言后开枪。实际可在未选择发言或跳过时失去这一轮，见 B1、B2 |
| 25 | **失败** | client/key-result:72-215、client/result-batches:33-107,123-188、server/visible-results:5、game.spec:332、result-batches.spec:29-51 覆盖公开与私有、焦点双向循环、同批次序、入夜计时、重读不重放及按住回车。M01、02、05 至 11、14、17、20 至 22。缺遮罩连击下层零动作，见 B2 |
| 26 | **失败** | client/game-menu:44,67,96、game-layout.ts:151-179、client/playtest-ui:310 核对模态语义、五页、正反 Tab、Escape 还焦点及设置开关。焦点返回输入时重复按键仍能提交，见 B1 |
| 27 | 通过 | server/playtest-regressions:122 检查 AI 不返回也能结算。client/settlement:58,74 同时验证真实时钟和到点提示、2999 ms 无刷新、3000 ms 可刷新。M12 |
| 28 | 通过，建议补界面断言 | client/app:174,209 查实时行和重载已提交行的降级标记。client/use-stream:157-171 与 server/orchestrator-streaming:273 锁连续次数、warned 和下一次尝试。另用 Chrome 给替身 EventSource 的真实 onmessage 顺序传入 consecutive=1,2,3，`.feed__degraded` 命中数为 [1,1,1]，警告数 [0,0,1]。按 010:196 与计划第 488 行，刷新保留的是行标记，警告只在本次流内。建议直接断言 App:286 的第三次警告文字 |
| 29 | 通过 | shared/domain:46、actions:43、events:146 查 27/18/39。client/playtest-ui:15,143,170,310、server/ai-mode:7,33,67 与 game.spec 查票据、滚动、竞选标签、自动推进、模式选择及发牌。结算和公开死因见 AC-25、27、28 |

### 非阻塞发现

- **N1 · C-334 · 终局由谢幕接管，012 §2.8 的绝对表述已过时。** 用 `tests/fixtures/finished-replay.ts` 的 `finishedGame()` 及 `project()` 返回 FINISHED 和 GAME_ENDED，将同局 /replay 延迟 700 ms。Chrome 先显示「对局结束」「8 号被放逐。」「好人阵营胜利：狼人全部出局。」「知道了」。不作确认，响应后得到 `dialogs:0, curtain:1`。见 `src/client/App.tsx:210-225`、`use-game-session.ts:43-59,90`。PRD FR-53 和 FEATURES F68 的九人翻牌谢幕优先，034 AC-1 和 014 AC-19 同向。建议在 012 第 82 行写明终局快照可用时由谢幕接管，保留现有优先级，避免额外确认阻塞谢幕。局中出局的隔离仍应执行。
- **N2 · 乱序响应会短暂撤去尚未确认的提示，跟随 035。** 用 `resultBatches('hunter')` 的同局 v86 和 v90。确认 9 号放逐后挂起一份 v86，先回 v90，暂停后续 v90，再放回旧 v86。Chrome 记录 174 ms 有开枪提示，746 ms 已无提示、`inert:false` 且焦点回到菜单。恢复 v90 后 1077 ms 又弹。期间没有确认开枪，记录到的状态为 `[blocked, blocked]`，未见 ready。见 `src/client/use-game-session.ts:62-68,106` 的 150 ms 轮询及直接写入和 `use-key-result.ts:45-53` 的当前视图计算。按 035 §2 和索引 §9.2 将跨阶段旧响应交由 035 处理，建议按同一局的已接收版本防回退，同时断言无瞬时解锁、重弹及误报 ready。C-325 所涉顺序到达的同批事件已通过。

### 五维结论与退出条件

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 一致性 | FAIL | AC-11、24、25、26 组合路径失败，B1、B2 会直接改变本局。保留已有广播、同批与席位修复，补两个实局回归 |
| RULES | FAIL | A11Y-5 限定同键或同手势不得继续提交，UI-6 要求关闭结果只解除当前阻塞。上述 B1、B2 分别越界。本轮未改动引擎裁决、动作枚举、服务端时限或 ARCH-11 分支，实际发生的是合法动作被意外发出 |
| 信息与权限边界 | PASS（本轮范围） | `key-result.ts` 取公开事件，server/visible-results、voice-visibility、wolf-vote-visibility 和客户端私有结果用例通过。B1 可能将玩家未写完的文字公开，已按输入意图列为高风险阻塞。继续只从观察者投影取值，避免记录草稿，保留投影和产物测试 |
| 性能 | PASS（本地） | 构建与三项性能检查两轮通过。M08、16 分别保护计时不随渲染重启和 5 秒心跳。035 处理 N2 时保留真实轮询顺序测试，不以加快请求掩盖回退 |
| 可维护性 | NEEDS WORK | 主桌和菜单已能复用席位文字，M23 锁住菜单单独回退。按键保护散在结果、菜单和输入框间，建议统一阻塞层按下至松开的处理，拆分主动操作与连续手势用例，补 AC-28 界面断言 |

**未验证。** Windows 无法执行 M-3 要求的 macOS VoiceOver 从首夜到首投听感，AC-15 只完成自动化。真实移动设备、输入法及 M-6 人工体验未跑。脚本 AI、可控模型名和本地浏览器结果不涵盖付费模型、真实网络延迟和真人音频听感。N2 只确认视图回退，未推断实际提交或计时丢失。

**结论。** 维持 C-307 的跨层隔离要求，关闭 C-324 至 C-328 的原复现项。B1、B2 需要返工。下一轮分别复跑短按与长按、空框与草稿、单击与双击、松开后的主动操作，并单独撤回每项修复确认相应测试能失败。原件仅更新本报告和索引。

## Round 12 -- 2026-12-21

**结论为 Changes requested，风险 High。** C-332、C-333 原路径完成正反验证，C-334 的终局说明已对齐。另有两项影响玩家的阻塞问题，记事板长按换行后关菜单会跳过或公开草稿（B1），手机帮助页需要横向滚动才能读全解释（B2）。浏览器全量还出现可复现的自曝转场失败（B3）。

### 阻塞项

#### B1 · C-338　记事板换行后未松回车就会代发遗言

**影响。** 首夜猎人会直接丢掉遗言，或公开尚未写完的遗言草稿。实局 HTTP 响应表明服务器已接受动作，玩家无法撤回。提交的是原遗言框中的草稿，没有观察到记事板文字被带入。

**实局重现。** P1 使用下述本地服务和 Chrome 1280×800。种子 2，1 号猎人首夜死亡。等“天亮了”获焦，两次 Shift+Tab 后短按 Enter，焦点回到 `#speech`。保留空框，或填“还没轮到这句话”。Escape 开菜单，Tab 到“记事板”，Enter 进入，再 Tab 到“记事板内容”。按下 Enter，450 ms 后再发同键的自动重复。保持 Enter 未松开，按 Escape 退回遗言框，40 ms 后再发一次重复，最后松 Enter。用 Playwright `keyboard.down` 连续发出浏览器的 `keydown`，在捕获阶段记录 `repeat` 和实际目标。

```text
空框     actions:[{"type":"SPEECH_SKIP"}]                             200 v60 ["LAST_WORDS_SKIPPED"]
有草稿   actions:[{"type":"SPEECH","text":"还没轮到这句话"}]          200 v60 ["LAST_WORDS"]
有草稿   625 Enter ↓ false 记事板内容   1078 Enter ↓ true 记事板内容
         1080 Escape ↓   1084 Escape ↑ speech   1139 Enter ↓ true speech   1157 Enter ↑ speech
```

- 纯键盘两组都没有在遗言框新按下 Enter。换成鼠标关闭按钮，两组也都返回 200。在菜单外侧点击，有草稿时同样进入 LAST_WORDS。Chrome、Firefox 和 WebKit 在 360×720 投影上，鼠标关菜单后均观察到一条 `SPEECH`，正文为“保留这句草稿”。移动投影只检查请求，不据其判断服务端写入。
- 先松 Enter 再关菜单或始终留在记事板，均 `actions:[]`，原稿还在。先松再关闭，再独立按 Enter 才是一次有效的原稿提交。另一路径无需开菜单，遗言框按住 Shift+Enter 换行，先松 Shift，下一次 Enter 重复也发出带两处换行的原稿，`200 v60 LAST_WORDS`。
- `src/client/use-dialog-input.ts:18–29` 为允许文本编辑，把在记事板按下的 Enter 从跟踪集合移除。`components/GameMenu.tsx:41–53,58–64,93,105` 关菜单时恢复原焦点。`components/SpeechInput.tsx:57–62,95–100` 在 Shift 未按下时直接按空白与否提交，`GameFooter.tsx:183–186` 分别送出两种动作。`tests/client/last-words.test.tsx:242–263` 在关闭前对每个编辑键执行了 keyUp，:150 只在关闭按钮按住 Enter。两组之间的组合遗漏了。
- 按 FR-54、F30、UI-6、A11Y-5 和 012 §8.28，建议把发言区提交限制为独立激活。保留原处长按换行、空格、短按还焦点及松键后的主动输入。补空白与已有草稿、Escape 和指针关闭、Shift 先松的组合，断言松 Enter 前后无动作，下一次新按才跳过或按原稿提交一次。同步覆盖普通发言及遗言。

#### B2 · C-339　窄屏帮助气泡截断“垫飞”的核心解释

**实局和跨浏览器重现。** P2 在 360×720 打开帮助，把焦点依次 Tab 到最后一个术语“垫飞”，另开一局直接触摸该按钮。对每个字符建立 `Range`，以其中心做 `elementFromPoint`，要求命中 `role=tooltip` 或其子节点。下表两种激活方式结果相同。Chrome 另用种子 2 真实 HTTP 局重复，结果一致。

| 浏览器 | 整页宽差 | 菜单宽差 | 第一次显示时落在裁切区域之外的文字 |
|---|---:|---:|---|
| Chrome、Firefox | 0 | 147px | 出可疑行为，为真预 |
| WebKit | 0 | 154px | 做出可疑行为，为真预 |

原文为“垫飞：好人故意做出可疑行为，为真预言家挡刀”。此时 Chrome 用户看到第一行末尾“好人故意做”和下一行“言家挡刀”。向右按五次方向键后，菜单横移约 147 或 154px，逐字复查才全部命中。另在 Chrome 360px 依次悬停八个词，悍跳、屠边、屠城、垫飞均有文字行末端被挡住，390px 仍有悍跳和垫飞。

`src/client/styles/controls.css:220–259` 让换行后的每个词各自定位，气泡从当前按钮左侧向右伸展。`styles/overlays.css:127–137` 的菜单形成裁切和滚动容器。`components/TermHint.tsx:23–57` 语义关联仍在。`tests/client/components.test.tsx:86,265` 验证了打开、文本及关联 ID，未测裁切。AC-8 的根节点公式确实通过。上位 PRD FR-14、FR-18，F24、F40 与 UI-7 还要求无需横滚就能读内容并核对裁切祖先，故 AC-2 不能据 DOM 存在判通过。建议让气泡在菜单可见宽度内换行并按可用空间左右调整。保留点击与键盘开关，在 360、390px 逐一验证八词的文本行和实际命中。

#### B3 · C-340　浏览器全量在自曝转场上出现可复现失败

`tests/e2e/voice.spec.ts:207–222` 在播报中确认自曝，已通过 200 及本人 SELF_EXPOSE 断言，在 :219 等“第 2 夜”失败。原样全量 42 通过、1 失败。相同源码、相同 5 秒超时另跑三次，第 2 次失败。这是 RULES §7 的必跑项，不能以单次重跑通过抵销。该文件不在本次 16 个改动中，无证据将它归因于本轮的输入保护。

P3 在同配置的本地服务复用原测试的 `installSpeech` 和 `reachVoteWithSpeech`，加上只读请求观察与 `MutationObserver`，从点击“自曝身份”起记录视图和对话框。三次 `votes:[]`，均为 200 且事件含 SELF_EXPOSE 和 PLAYER_DIED。一例失败和两例通过。下列时间为各自观察器的毫秒数。

```text
失败 GET v66 DAY_VOTE → 141ms POST 200 → 157ms GET v129 day=3 FINISHED
DOM  0 第 1 天 → 149 第 3 天 / 对局结束 → 169 无顶栏 → 501 谢幕
通过 46ms POST 200 → 50ms GET v69 day=2 NIGHT → 221ms GET v129 FINISHED
DOM  59 第 2 夜 / 狼人自曝 → 234 第 3 天 / 对局结束 → 592 谢幕
通过 52ms POST 200 → 56ms GET v69 day=2 NIGHT → 245ms GET v129 FINISHED
```

`src/client/use-game-session.ts:62–106,171–195` 提交后立即取视图并每 150 ms 刷新。失败样本中确实没有取到或渲染第 2 夜，单纯增加等待时间无法捕捉已结束的状态。按 FR-15、026 AC-3、RUL-20 与 C-334，建议选用能稳定驻留次夜的测试局面，或用测试端控制 AI 推进，保留本人事件、进入夜晚观战、投票区消失和零代投断言。另用能快速终局的样本核对已确认动作及谢幕。不应为断言延长生产时限。该发现限定为测试门禁不稳定，无证据证明引擎跳夜、代投或公开私有事件。

### 上轮复核

| Round 11 | 原样正向复现与对照 | 反向与恢复 |
|---|---|---|
| B1 / C-332 | P1 的种子 2 实局。确认天亮后从遗言框按 Escape、Tab，焦点在“关闭”。短按回车，或按住等 450ms，在还焦点后重复回车再松开。空框与“这句话还没写完”均回到 speech、`actions:[]`，原稿不变。独立再按一次，分别得到一条 SPEECH_SKIP 或原文 SPEECH，HTTP 200，v60 后的事件分别为 LAST_WORDS_SKIPPED 和 LAST_WORDS。天亮按钮长按也无提交 | M01、M02、M22 报错，M22 在 game.spec:368 直接多出 SPEECH_SKIP。恢复后 85 项、4 项通过。**关闭从关闭按钮开始按键的原路径**。从记事板开始按键另见本轮 B1 |
| B2 / C-333 | P1 取底层“跳过”中心坐标 (162.62, 750.59)，先确认命中 result-modal__backdrop。单击或 45ms 延迟双击后，均 `dawn:true, inert:true, focus:"知道了", actions:[], turns:[]`。同位置双击菜单外侧，第二击的目标确为跳过，动作仍为 0。360×720 三浏览器对死讯双击、两次触摸均保持焦点和阻塞。菜单同一位置四连触，间隔约 95ms，草稿未丢、无提交 | M04、M23 放开死讯遮罩后，强制确认层消失，原按钮失焦。M05、M24 去鼠标保护后出现误提交。M06、M25 去触摸保护后动作或焦点错误。分开撤销两道保护，未把焦点失败算作真实 HTTP 写入。恢复后两组定向通过。**关闭原项** |
| N1 / C-334 | P4 用 `finishedGame()`、`project()` 与 `buildReplaySnapshot`，同局 /replay 延迟 900ms。先见“8 号被放逐。好人阵营胜利：狼人全部出局。”，不确认也能在快照到达后得到 `dialogs:0,cards:9` | §2.8 第 82 行已按 FR-53、F68、034 AC-1 说明终局快照接管。局中仍要求确认。**关闭文档项** |

Round 11 N2 的旧响应覆盖新视图按索引 §9.2 和 035 §2 留给 035，本轮未重验。B3 记录的版本单向递增，与该项分别处理。

### 范围与隔离

- 待审分支 `codex/rfc-012-stage-and-focus`，`git rev-parse HEAD` 为 `f7c1d8caa74cb9b3cdac2a819d2ca02aa3b1b4c3`。原仓库 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，`git status --short --branch --untracked-files=all` 仅有分支跟踪行，暂存、未暂存、删除及未跟踪文件均为空。独立评审上下文未参与实现。
- 索引 §2 评审前 012 为 `Implemented`，§3 和 RFC 抬头都只依赖 011，状态 `Reviewed`。依次核对 PRD、FEATURES、RULES、012 §2 / §5 / §8.28、测试计划及 C-307、C-324 至 C-328、C-332 至 C-334。最新 Files changed 与 `git diff --stat HEAD^ HEAD` 一致，`16 files changed, 592 insertions(+), 46 deletions(-)`。含六个客户端文件、六个测试或测试辅助文件和四个文档。沿调用关系追到发言、遗言、菜单、状态投影、计时、语音与复盘。未见新增依赖、事件名、接口或引擎规则。
- PRD Product Type 为浏览器游戏与 Web 应用。覆盖回合推进、响应式、引导、键盘、触屏模拟、浏览器、首屏及投影。N/A 包括商店认证、原生客户端、实时帧预算、手柄、存档格式、数据库迁移、登录和跨用户授权矩阵、SEO、多端离线同步。产品为单人浏览器回合制，无上述交付或数据模型。
- `git worktree add --detach` 在 `C:\Users\10713\AppData\Local\Temp\howl-r12v012-d563` 创建独占副本。`git worktree list --porcelain` 确认 detached 且 HEAD 相同，无补丁或额外文件。以 `git ls-files -z` 的 725 项核对，跳过环境文件模板内容，对其余 724 项按路径和文件字节计算 SHA-256 后汇总，副本与原件同为 `e67435a20b50983060fef1d71d0096a201fc22280ceec73062cdecf9a0f6afd5`。不含本轮两份评审文档的摘要 `1cc7a36a6e2ea69819023c681c8a61b6d8ac9dcf771fa4c70412ac2cc123a459`。

### 实跑及复跑

Windows、Node 22.24.0、pnpm 10.33.0、Python 3.12.16、ffmpeg / ffprobe 9.0.2。副本从锁文件安装，浏览器用端口 56123、性能用 56124。Playwright 项目为本机 Chrome 与随附 Firefox、WebKit，完整命令不带项目过滤。下表保留首次失败和恢复后的各次结果，时间取实际输出。Node 的 UNDICI-EHPA 实验特性和终端颜色警告省略。

```text
定向命令
pnpm exec vitest run --project client --project unit tests/client/last-words.test.tsx tests/client/result-batches.test.tsx tests/client/truth-modal.test.tsx tests/client/game-menu.test.tsx tests/client/key-result.test.tsx tests/client/turn-status.test.tsx tests/client/status-handoff.test.tsx tests/client/app.test.tsx tests/client/settlement.test.tsx tests/server/visible-results.test.ts tests/server/game-loop.test.ts
pnpm test:e2e tests/e2e/game.spec.ts tests/e2e/browsers.spec.ts --grep '玩家是猎人|手机连击死讯'
失败复跑
pnpm test:e2e tests/e2e/voice.spec.ts --project=chromium --grep '等待播报时狼人' --repeat-each=3
```

| 命令 | 变异前的退出码与输出摘录 | 恢复后的退出码与输出摘录 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0，`resolved 281, reused 281, downloaded 0, added 281, done` | 沿用独占副本依赖 |
| 定向 Vitest | 0，`11 passed (11)`，`85 passed (85)`，6.78s | 0，`11 passed (11)`，`85 passed (85)`，4.97s |
| 定向浏览器 | 初次在全量核对四条的独立结果，Chrome 猎人 1 项、三引擎首夜操作保护 3 项均 ok。全量退出 1 见下 | 0，`4 passed (17.0s)` |
| `pnpm typecheck` | 0，`tsc -p tsconfig.json --noEmit`，server 和 client 配置同样无报错 | 0，三份配置均无诊断 |
| `pnpm lint` | 0，`eslint .` | 0，`eslint .` |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同前 |
| `pnpm test` | 0，`166 passed (166)`、`1605 passed (1605)` 94.63s，meta `9 passed (9)`、`70 passed (70)` 105.97s | **1**，`1605 passed (1605)` 103.70s，meta `2 failed \| 68 passed (70)` 117.35s，见下方相同时限下的复跑 |
| `coverage/coverage-summary.json` 的 total | 行 1129/1165（96.9%），分支 890/996（89.35%），满足 TEST-2 | 首次复跑尚未写报告，见下方复跑数值 |
| `pnpm build` | 0，`198 modules transformed.`、`built in 398ms`，服务端 `92 modules transformed.`、`built in 128ms`。App 212.89 kB，gzip 62.81 kB | 0，198 / 92 个模块，`built in 320ms`、`built in 126ms`，App 体积相同 |
| `pnpm test:perf` | 0，`3 passed (4.3s)` | 0，`3 passed (4.8s)` |
| `pnpm test:e2e` | **1**，`1 failed`、`42 passed (5.4m)`。Chrome 34/35，Firefox 4/4，WebKit 4/4 | 0，`43 passed (5.1m)`。Chrome 35/35，Firefox 4/4，WebKit 4/4，原失败例 9.4s 通过 |
| 失败复跑 | **1**，`1 failed`、`2 passed (46.0s)`，第 2 次仍为 voice.spec:219 | 完整复跑如上 |
| `git diff --check HEAD^ HEAD` | 0，无输出 | 0，无输出 |
| `node scripts/verify-skills.mjs` | 0，`OK：21 个固化技能与 lock 一致` | 0，`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | 0，`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`，14 处分拆及 F45 延后 | 0，`0 failure(s), 15 warning(s)` |
| `$env:HOWL_FAKE_AI='1'` 后 `pnpm selfplay --games=3 --seed=2 --out=node_modules/.r12-tmp/r12-check` | 全量含 server/selfplay 的命令行回归 | 0，`跑完 3 局：成 3 / 败 0`，平均 153.0 条事件、0.2 秒 |

```text
[chromium] › tests\e2e\voice.spec.ts:207:1 › RFC-026 · 等待播报时狼人仍可确认自曝，白天结束且没有代投
Error: expect(locator).toContainText(expected) failed
Expected substring: "第 2 夜"
Timeout: 5000ms
Error: element(s) not found
> 219 |   await expect(page.locator('header.status')).toContainText('第 2 夜');
```

恢复后的首次 `pnpm test` 在 meta 的 `tests/meta/coverage.test.ts:36,40` 失败。其覆盖率子进程只有 `tests/server/selfplay.test.ts:330–338` 未通过，原始信息为 `30 局的堆增长在合理范围内 5147ms`、`Error: Test timed out in 5000ms.`，随后为 `ENOENT ... coverage/coverage-summary.json`。这一次没有可用覆盖率数字，未见 96 MiB 上限断言报错。未调整超时、用例、源码或配置，按下列命令重跑。

```text
pnpm exec vitest run --project unit tests/server/selfplay.test.ts -t '30 局的堆增长'
exit 1   1 failed | 18 skipped (19)   5206ms   Test timed out in 5000ms.
pnpm exec vitest run --project unit --coverage
exit 1   1 failed | 1199 passed (1200)   5576ms   Test timed out in 5000ms.
pnpm test
exit 0   166 passed (166)   1605 passed (1605)   110.35s
         9 passed (9)       70 passed (70)       123.19s
```

完整重跑的 meta 重新生成报告，23:56:01 的 `coverage-summary.json` 为行 1129/1165（96.9%）、分支 890/996（89.35%）。原门槛本次通过，C-186 仍有计时波动，建议独立记录耗时和堆增长。该项属于现有 015 测试，无证据指向 012 的实现。

P1 至 P5 用 PowerShell 将本地检查脚本送入 `node --import tsx --input-type=module -`，分别检查实局按键与指针、术语、转场、终局和降级。各脚本退出 0 表示已收集观测，B1 至 B3 实测失败记录在下文。沿用 `scripts/e2e-server.ts` 的 GameLoop、脚本代理、内存会话和 `dist/client`，监听随机本机端口。狼聊与狼票各 3000ms，准备和延迟均 0。P1 指针局与 P2 实局保留 120 秒遗言，P1 纯键盘与 P3 使用仓库浏览器配置的 3000ms 遗言。移动投影使用 `sheriffSignupTrace`、`skipSheriffElection` 与 `project`，拦截动作计数。实局从页面进入，直接观察 `POST /actions` 和响应中超过 expectedVersion 的事件。

### 反向探针

仅在独占副本执行。Node 驱动逐次核对 HEAD、真实路径和目标文件原字节，要求替换串唯一。每次写入后核对新字节和 SHA-256，再在 `finally` 比对现场、按备份恢复、复核字节与摘要。25 次均 `restored:true`。下表为原件与变异的 SHA-256 前 12 位。恢复后 `git diff --exit-code HEAD` 为 0，`DIFF []`，724 份摘要与基线完全一致。

- M01 至 M21 用 `node node_modules/vitest/vitest.mjs run --project client <文件…> [-t 过滤词]`。每个字母对应一个 `tests/client/<名>.test.tsx`，L 为 last-words，R 为 result-batches，K 为 key-result，T 为 truth-modal，U 为 turn-status，S 为 status-handoff，A 为 app。未指定过滤词时执行所列文件全部用例。
- M22 至 M25 用 `node node_modules/@playwright/test/cli.js test tests/e2e/<名>.spec.ts --project=<项目> -g <过滤词>`，每次重建后实跑。结果列为失败数 / 本次入选的测试数，排除过滤跳过的条目。除 M19 退出 0，其他 24 次均因对应断言失败退出 1。驱动自身退出 0。

| 编号与位置 | 单点退化 | 预期检出的用例范围 | 原值 → 注入 | 实际 |
|---|---|---|---|---|
| M01 GameMenu.tsx:93 | 移除菜单层标记 | `L -t 关菜单时按住回车` | `d1257c029daa → 83b5c0cae571` | 2/2，空框与草稿均应零动作请求，实际有动作 |
| M02 use-dialog-input.ts:24 | 不记住已关闭层的按键 | `LRKT` | `20865e979cb2 → f4ff68178ee6` | 7/42，长按 Enter 或 Escape 触及下层 |
| M03 TruthModal.tsx:83 | 移除真相层标记 | `T` | `0a31cd29be5e → f7f4d57d6553` | 1/2，关后立即重开 |
| M04 ResultModal.tsx:84 | 允许死讯遮罩确认 | `L -t 死讯遮罩` | `06409a78a01a → ce310649f5b5` | 1/1，原对话框变 null |
| M05 use-dialog-input.ts:53 | 取消鼠标连击判断 | `LR` | `20865e979cb2 → 5b9cf69b5c71` | 3/26，误关下层或提交遗言 |
| M06 use-dialog-input.ts:35 | 把触屏误认成笔 | `L -t 触屏邻近` | `20865e979cb2 → 20fd7244f87f` | 2/2，本应零动作却有动作 |
| M07 use-dialog-input.ts:46 | 用合成鼠标坐标代替触点 | `L -t 触屏邻近` | `20865e979cb2 → adec4e175322` | 2/2，邻近连点穿透 |
| M08 use-dialog-input.ts:56 | 拦下连点后不更新时间 | `L -t 触屏邻近` | `20865e979cb2 → 742caf18e770` | 2/2，连续轻触最终穿透 |
| M09 use-dialog-input.ts:52 | 不限制两次触摸的距离 | `L -t 触屏邻近` | `20865e979cb2 → 69c4b29c2165` | 1/2，移至别处主动点仍是 0 次 |
| M10 use-dialog-input.ts:51 | 把 350 ms 延至 1700 ms | `L -t 触屏邻近` | `20865e979cb2 → 489662c7d54d` | 1/2，稍后重按仍是 0 次 |
| M11 use-dialog-input.ts:23 | 删掉编辑例外 | `L -t 记事板` | `20865e979cb2 → ca6c90bb8e58` | 1/1，记事板原地连按被拦 |
| M12 ResultModal.tsx:79 | 所有结果共用层标记 | `R` | `06409a78a01a → 7109edec20ae` | 1/9，后续 alertdialog 消失 |
| M13 ResultModal.tsx:79 | 移除结果层标记 | `LRK` | `06409a78a01a → 76788de6f9d1` | 5/40，重复确认触发遗言动作等 |
| M14 App.tsx:255 | 背景永不 inert | `K` | `7d8940d70fa6 → 5dab7a3bcb60` | 5/14，inert 属性为 null 等 |
| M15 App.tsx:112 | 忽略公开结果阻塞 | `RU` | `7d8940d70fa6 → 53583e785023` | 4/16，应报 blocked 却报 ready |
| M16 board-presentation.ts:39 | 补听时点亮本人 | `U -t 补听 5 号` | `2f3787f4b040 → 5d6abd3875ee` | 1/1，应为 5 号却为 1 号 |
| M17 StatusBar.tsx:126 | 竞选中提前称无警长 | `S` | `9f707e3a4690 → 5c4f4f7d67c3` | 6/9，上警等状态出现“本局无警长” |
| M18 App.tsx:189 | 阶段公告去掉补听内容 | `U -t 补听 5 号` | `7d8940d70fa6 → d945ca2f1640` | 1/1，漏“5 号播报中” |
| M19 App.tsx:286 | 隐藏连续降级提示 | `A` | `7d8940d70fa6 → 1514e602c41f` | **0/15，exit 0**。N1，实际 15 passed |
| M20 key-result.ts:100 | 同批先呈现入夜 | `R` | `20babcfe958b → 6e669fcfb08d` | 3/9，期望猎人带走 2 号，仅得“天黑请闭眼” |
| M21 SeatGrid.tsx:27 | 删菜单“已出局”文字 | `L -t 两名死者` | `3e4c85a7b4d5 → 370ab492c61c` | 1/1，查不到本人“已发言 · 已出局”名称 |
| M22 GameMenu.tsx:93 | 同 M01 | `game chromium -g 玩家是猎人` | `d1257c029daa → 83b5c0cae571` | 1/1，game.spec:368 多出 SPEECH_SKIP |
| M23 ResultModal.tsx:84 | 同 M04 | `browsers chromium -g 手机连击死讯` | `06409a78a01a → ce310649f5b5` | 1/1，dialog-gestures:78，确认按钮已不存在 |
| M24 use-dialog-input.ts:53 | 同 M05 | `browsers chromium -g 手机连击死讯` | `20865e979cb2 → 5b9cf69b5c71` | 1/1，dialog-gestures:94 多出 SPEECH_SKIP |
| M25 use-dialog-input.ts:35 | 同 M06 | `browsers firefox -g 手机连击死讯` | `20865e979cb2 → 20fd7244f87f` | 1/1，dialog-gestures:110 遗言框失焦 |

### 验收与回归断言

按 012 §5 的 29 项和测试计划第 461 至 491 行逐项核对。路径从 `tests/` 起，组件与单元省略 `.test.ts(x)` 后缀。表中“通过”限所列自动化和本机检查，人工环境另述。

| AC | 结论 | 对应测试及退化时会失败的条件 |
|---|---|---|
| 1 | 通过 | client/status-handoff:16–50 拦截首夜及竞选期过早显示无警长，检查 4 号当选、移交到 6 号、撕徽和流选。e2e/status.spec:73–163 用长模型名和离线模式逐行测视口、裁切与命中。M17 |
| 2 | 失败 | client/components:86、265 检查点击、悬停、离开和聚焦切换，解释含对应文字，`aria-describedby` 指向气泡。B2 实测 360px 时文字被裁，测试只验内容与语义。 |
| 3 | 通过 | security/no-hardcoded-terms:34–80 扫描五个身份、独立术语字符串和 JSX 文本，client/a11y:450 起校验八项引导均来自 TERMS。该扫描不等于任意句子的分词检查 |
| 4 | 通过 | client/result-batches:108–122 验证发言、遗言两种输入初始为空且提示独立，client/a11y:438 起查提示关联 |
| 5 | 通过 | client/components:111 断言关闭后写入本地值 `1`，重挂载后不再显示新手标题 |
| 6 | 通过 | client/turn-status:155–236 在 5 号发声时只点亮 5 号，两处席位均显示本人待接手，结束后才回 1 号。client/last-words:302–324 与 e2e/result-batches.spec:56–77 检查进度和出局文字、名称。M16、M21 |
| 7 | 通过 | client/game-state:52–92、137、168 校验席序、最近天亮之后的发言、跨日清空和并列 PK。client/sheriff:270、332、452 检查竞选、定序与归票 |
| 8 | 根宽差通过，局部裁切见 B2 | e2e/game-layout:5–16 等主界面挂载后要求 360px 的根元素宽差 ≤ 0。e2e/game.spec:187 起在手机发言、投票态再次核对 |
| 9 | 通过 | e2e/status.spec:40–70、138–163 验证 360、1023、1024、1100、1280 像素上的单双栏、身份和记录入口、逐席头像与文字，桌面九列、手机一行高度 ≤ 72px，菜单九个具名只读席。e2e/game-layout:18、48、136 同验 |
| 10 | 通过 | e2e/game-layout:183–245 在 390×700 比较顶部、主区、发言区与倒计时矩形，要求中心点击命中输入框 |
| 11 | 失败 | e2e/game-keyboard:27–106 实际 Tab 到输入和投票，首次 Enter 只选中，确认才产生所选目标请求。client/components:70、voice-stage:278 分别约束席位和舞台按键。e2e/game.spec:333 起覆盖遗言短按与重复按键。B1 的编辑键跨层误提交未被覆盖。 |
| 12 | 通过 | client/a11y:62、76 校验焦点轮廓，e2e/game-layout:255–281 在实际 Tab 之后检查可见 outline 宽度与样式 |
| 13 | 通过 | client/a11y:142–269 核对昼夜文字、强调色和三类背景至少 4.5∶1。e2e/game-layout:282–320 验证命中样本的实际样式。浏览器允许缺席的采样元素，建议补齐指定样本 |
| 14 | 通过 | client/components:22、39、55、225、285 与 client/a11y:391 检查文字、计时语义、身份和出局。M21 |
| 15 | 自动化通过，听感未验证 | client/app:66、79 和 client/turn-status:206–236 检查本人席号、日、阶段、播报席和下一步，观察计时单独变化时公告不变。角色由 IdCard 与手机身份按钮另行给出，沿用 Round 4 §2.6。本轮 360、390、1024、1280px 观测“你是 1 号，第 1 天，遗言，轮到 1 号发表遗言。”，另有“猎人”身份。M18 |
| 16 | 通过 | server/game-loop:52、173–178 要求真实 /play 走到 FINISHED、事件序号连续、重复调用不另起循环。server/release-and-entry:217 核对本人投影 |
| 17 | 通过 | server/channels:758、971–975 断言路由先写后仅一条原话，server/game-loop:173 附近检查整局无 REJECTED |
| 18 | 通过 | server/phase-timer:33–73、127、168、282 检查 21 个计时和 6 个自动相位、100/20/120 秒与环境配置。server/speech:115、205、server/turn-gate:267 查两处起点、剩余时间和释放后 410 |
| 19 | 通过 | client/turn-status:239、253、299 查遮挡、放行及 5 秒心跳。client/result-batches:74–107 查层间无 ready。server/turn-gate:18–95、136、216 校验未放行不读输入、暂停续时、失联和刷新。M15 |
| 20 | 核心断言通过，关联门禁失败 | server/voice-gate:10–46、voice-wait-placement:12、voice-visibility:13–37 验证仅真人等待、心跳、15 秒失联和可见范围。client/voice-stage:85、194、259、278、477 断言自动开关、推进、played/off 和回退。e2e/voice 与 voice-tts 实跑构建产物。B3 自曝转场间歇失败，不能将该文件整体记为通过。 |
| 21 | 通过 | client/wolf-chat:13、58、89、114、151 验证 30/5 秒准备、连续发言、空消息和本夜统计。server/game-loop:47、wolf-chat-room:68、90 与 strengthen:453 要求到时推进、消息可见、空消息 400 EMPTY_WOLF_CHAT 且不代准备 |
| 22 | 通过 | client/wolf-vote:59、87、151、252 约束改选与 confirmed 锁定，engine/wolf-vote:96、322、375、425 只计确认票。server/wolf-chat-room:265、328、403 验证重投、超时，wolf-vote-visibility:18、48、75 校验可见范围与目标 |
| 23 | 通过 | client/sheriff:92–270、332–452、480–521 与 server/sheriff-integration:226、420、466 验证参选、退水、PK、重投、保密、移交、撕徽、定序、归票和 1.5 票 |
| 24 | 失败 | engine/last-words:145、171、240、252、server/last-words:173、234、295、317 检查顺序、死亡归属、遗言后开枪和观战权限。client/last-words:119–289 验证短按、长按与草稿。B1 的编辑键跨层误提交未被覆盖。 |
| 25 | 受控公开结果通过，快速终局见 B3 | client/key-result:72–214 查四类结果、正反 Tab、背景 inert、关闭后焦点及私有事件不弹。client/result-batches:33–107 查同批事实、1999/2000 ms 和重渲染。e2e/dialog-gestures:21、43 与 result-batches.spec:5 查遮罩、长按及同批确认顺序。M02、M04、M05、M12–M15、M20、M23 |
| 26 | 失败 | client/game-menu:44、67、96、playtest-ui:310、e2e/game-layout:151–181 覆盖菜单语义、切页、焦点循环、Escape 及设置。client/truth-modal:69、94 与 client/last-words:150–263 锁长按与连击。B1 的编辑键跨层误提交未被覆盖。 |
| 27 | 通过 | server/playtest-regressions:122 检查模型不返回仍按截止点结算。client/settlement:58、74 要求归零可见、2999 ms 无刷新、3000 ms 有刷新，并保留实时时钟路径 |
| 28 | 行为通过，界面断言缺口 | client/app:174、209 校验实时与刷新后行标记。client/use-stream:157、server/orchestrator-streaming:273 校验第三次 warned 与后续调用。沿用 010 AC-9、12，刷新保留行标记，连续告警限当前流。P5、M19 见 N1。 |
| 29 | 通过 | shared/domain:45、actions:41、events:143 约束 27/18/39。client/playtest-ui:15、143、170、205、266、310 约束回执、滚动、标签、自救与自动推进，server/ai-mode:33、67 和 e2e/game.spec:114–185 核对模式与发牌占位。公开死因和补位另见 AC-25、28 |

### 其他发现及五维判断

- **N1 · AC-28 的可见告警缺少正向界面断言。** P5 向受控 EventSource 依次传入 `consecutive=1,2,3`，记录 `[降级行数,连续三次警告数]` 为 `[[1,0],[1,0],[1,1]]`。行为成立。M19 让 `src/client/App.tsx:286–290` 永不显示警告，`tests/client/app.test.tsx` 仍全绿。:206 只查第一次不出现提示，`use-stream.test.ts:157–171` 止于 reducer，建议补前两次无警告、第三次页面上恰有一条的断言。依 010:196 和计划第 488 行，刷新后保留的是已提交的行标记，连续告警只覆盖本次流。
- **N2 · 对比度的浏览器抽样仍可能缺项。** `tests/e2e/game-layout.ts:282–320` 对已匹配样本计算对比度，建议单列每一指定正文和次要文字样本的非空断言。未观察到颜色值违反阈值。

| 维度 | Verdict | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | §8.28 记录的菜单按钮、死讯遮罩与谢幕顺序成立。B1 另有编辑键穿透，B2 的文字被截。建议连同普通发言、遗言和八个术语修齐。不需改动作协议或引入新的规则分支 |
| RULES | FAIL | A11Y-5、UI-6、UI-7 及 §7 见 B1 至 B3。六个改动的源文件最高 385 行，六个测试文件最高 397 行，符合 STYLE-6。未加依赖，未改 ARCH-1、ARCH-11 的引擎边界。建议保留按键重复、实际裁切和同局推进的回归 |
| 安全与可见性 | NEEDS WORK | B1 使本人的未完成原稿进入公开遗言，须在触发提交前拦截。未见记事板内容写入、扩展观察权限、密钥或全局状态输出。结果取 `use-key-result.ts:6–21` 的 publicEvents，`voice-visibility`、`visible-results`、投影及复盘测试继续约束私有结果与结构化 reason。保留 SEC-1、SEC-5、SEC-8、AI-5 原边界 |
| 性能 | PASS（本地首屏） | `tests/perf/first-paint.spec.ts:15,35,45` 的入口、模型隔离与五次冷启中值 ≤ 2 秒均通过。`use-dialog-input.ts:63–82` 成对移除事件监听器，不增加轮询。C-186 的超时另记，不能据此推断堆增长超限。建议保留冷启和自动对局分开测量 |
| 可维护性 | NEEDS WORK | `use-dialog-input.ts:13–30` 对输入中的原地重复与恢复焦点后的重复缺乏区分。建议在实际提交入口验证独立按键，按原地编辑、跨层、松开后再按分别测试。B3 应固定能观测的次夜局面。N1、N2 补界面层断言 |

**未验证。** Windows 无法执行测试计划第 491 行、M-3 所需的 macOS VoiceOver 首夜到首次投票听感。AC-15 仅核实自动化及浏览器语义。未在真机和真实输入法上执行 M-6，WebKit 项目不能替代实体 Safari。未运行付费模型、云端真人配音或真实网络 p95。未复测前述 035 的旧响应路径。

**交接。** 请先修 B1、B2，稳定 B3 的可观测局面，再按同样时限跑定向与完整门禁。下轮分别撤回每项修复，确认能因同一退化失败，恢复后再测。独立评审仅追加此轮并维护索引，未改实现、测试、规格、固化技能、暂存区或任务分支。

## Round 13 -- 2026-12-22

**Changes requested · High。** 首夜猎人写遗言时，用 Shift+Enter 换行后先松 Shift，再用 Tab 移到“发表遗言”或“跳过”。此时若尚未松开的回车产生重复事件，浏览器会点击该按钮，服务端在松键前就接受了原稿或跳过动作。上轮 C-338 的原路径、C-339、C-340 已完成双向核验。移焦问题另记 C-348，见 B1。

### B1 · C-348　换行时把焦点移到按钮，同一次回车仍能发出或跳过遗言

**实局复现。** 用本机 Chrome 1280×800，从 `/?seed=2` 的离线局进入。使用 `tests/e2e/short-narration.ts` 和 `game-keyboard.ts:6–24` 的入口走过警长竞选。首夜 1 号猎人死亡，在“天亮了”连续两次 Shift+Tab，按 Enter 确认。确认焦点在 `#speech`，填“我还在编辑”。此后才开始记录请求。使用 120 秒遗言时限，未触发超时。

1. 按下 Shift，再按下 Enter，450ms 后发一次同键重复，得到两行换行符。松开 Shift，继续按住 Enter。
2. 按 Tab 一次到“发表遗言”，或两次到“跳过”。Tab 只移动焦点。40ms 后继续发同一 Enter 的重复事件，100ms 后松 Enter。与 `tests/e2e/menu-interactions.ts:17–26,39–46` 相同，用 Playwright `keyboard.down` 模拟自动重复，真实浏览器处理按钮的默认激活。没有用脚本点击按钮。
3. 在捕获阶段记 `keydown`、`keyup`、`repeat` 和 `click`。对照 `POST /actions` 请求、响应与 `seq > expectedVersion` 的新事件。实际顺序如下，时间单位为页面毫秒。

```text
一次 Tab   2463 Enter↓ false speech   2925 Enter↓ true speech   2928 Shift↑
           2934 Tab↑ 发表遗言   2985 Enter↓ true 发表遗言   2986 click   3099 Enter↑
松键前     [200,60,"SPEECH","我还在编辑\n\n",["LAST_WORDS"]]
两次 Tab   2954 Shift↑   2958 Tab↑ 发表遗言   2965 Tab↑ 跳过
           3014 Enter↓ true 跳过   3014 click   3122 Enter↑
松键前     [200,60,"SPEECH_SKIP",null,["LAST_WORDS_SKIPPED"]]
```

- 空框换行后移到“发表遗言”也收到 200 和 `LAST_WORDS_SKIPPED`。先用 Escape 打开再关闭菜单、焦点回到原稿后再 Tab，仍得到公开的 `LAST_WORDS`。在旧基线 `5c1364f` 也重现了移到两个按钮的分支。这是本轮未覆盖的旧行为。
- 360×720 下按 `dialog-gestures.ts:43–76` 用 `project` 生成同一局面。Chrome、Firefox、WebKit 分别试直接移到两个按钮、开关菜单后移到两个按钮。四种组合在每个引擎都于松键前发一条请求，投影测试回 204，只计请求。服务端接受的证据来自前面的真实 Chrome 对局。
- 对照组保持焦点在输入框，三引擎与实局均无请求。先松 Enter 再 Tab，同样无请求，此时独立再按一次才发送一次。若按键从记事板开始，再到遗言按钮，新的跨层保护生效。未用实体键盘核实各操作系统在 Tab 后是否继续发重复事件。结论限于浏览器收到 `repeat=true` 这一已测条件。
- `src/client/use-dialog-input.ts:18–31` 只在按下时已有弹层才记录起点。普通遗言框按下时清除了该键记录。`components/SpeechInput.tsx:95–101` 的保护只作用于文本框，焦点转到按钮后，原生默认点击分别走 `:69–72,104–113` 和 `GameFooter.tsx:183–186`。`tests/client/last-words.test.tsx:265–283` 和 `tests/e2e/menu-interactions.ts:39–48` 的重复事件都只到达原编辑框。
- **建议**按 F30、012 AC-11、24、§8.29 与 `TEST-STRATEGY.md:473` 的 Must 项，把重复回车的保护覆盖发言表单中的两个按钮，保留本处连续换行、输入法选字和松键后的独立操作。验证普通发言与遗言、空框和草稿、两个目标按钮，松键前后均零误交，独立再按才发出一次所选动作。跨菜单仍遵循 FR-54 和 A11Y-5。无需更改游戏计时或动作协议。

**不按 Tab 的对照。** Chrome 实局重复上述换行，松 Shift 后在按钮按下鼠标，拖回文字框才松鼠标。焦点留在按钮，指针合成的 click 落在“发言区”，没有提交。之后的重复回车在“发表遗言”触发另一个 click（3344ms 按下鼠标，3363ms 松鼠标，3415ms 重复回车，3416ms 按钮 click），松键前已收到 200。相同步骤分别在首夜两个遗言按钮、seed=13 普通发言的“发言”和“过”都成功重现，新增事件依次是 LAST_WORDS、LAST_WORDS_SKIPPED、SPEECH、SPEECH_SKIPPED。先松 Enter 再做同一鼠标动作，无请求，直到独立按一次才提交。移焦时不需要另按任何键。

**慢请求对照。** 仍用 Chrome，给 `POST /actions` 在送出前加 700ms 延迟。填“这一条只发一次”，直接在按钮按下 Enter，450ms 后发一次重复并松键。遗言的“发表遗言”和“跳过”（seed=2，版本 60），普通发言的“发言”（seed=13，版本 59），三者都送出两次同版本动作，分别收到 200 与 409。首个响应新增 LAST_WORDS、LAST_WORDS_SKIPPED 或 SPEECH，第二个响应为“该动作已经应用过”，界面 `.app__error` 也显示该提示。普通单按“发表遗言”或在输入框内同样长按均仅发一次、没有错误。`src/client/use-game-session.ts:157–168` 会提交每次回调并报告错误。这里能确认多余请求和错误提示，没有发现 AC-17 所说的双写事件。建议按钮本身也拒绝同键重复激活，保留初次独立回车。

### 待审版本、依据与边界

- 全新评审会话，未参与实现。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，分支 `codex/rfc-012-stage-and-focus`，`git rev-parse HEAD` 为 `75661ebcb207d3bc99a1572effc334aa1be13bfc`，基线 `5c1364fe9ba2abde15634466164e486248b17756`。起始 `git status --short --branch --untracked-files=all` 仅分支行，暂存差异为空。`git diff --stat` 为 `18 files changed, 589 insertions(+), 61 deletions(-)`，与 §8.29 文件清单相符。含 Round 12 记录、测试计划、端到端服务、客户端、测试和返工记录，未改生产服务、引擎、共享类型、包、锁文件及 Playwright 配置。
- 按阶段 8 核查索引 §2 目标为 Implemented，§3 与 RFC 的直接依赖均只列已 Reviewed 的 011。核对 PRD 游戏和网页应用场景、F24/26/30/40/62、RULES、策略与 §8.29、Round 12，保留 C-307、324 至 328、332 至 334 等原裁决。对照 010 的降级说明、024 的遗言、026 的夜间观战和 032 的讨论记录边界。没有新的玩法取舍。C-348 按既有防误操作约束处理。
- 从原件分别 `git worktree add --detach` 到 `%TEMP%\h12-r13-c7d1`（待审）及 `%TEMP%\h12-r13-c7d1-old`（基线）。核验登记、提交及文件清单，待审 726 份逐项比对相对路径、存在性与 SHA-256，旧版 725 份。未导入补丁或额外文件。脚本与日志单独存放。两树 `pnpm install --frozen-lockfile` 均退出 0。Node 22.24.0，pnpm 10.33.0，Python 3.12.16，FFmpeg 与 ffprobe 9.0.2。浏览器和性能服务分别用本机 49120、49121，诊断仅用本轮分配的回环端口。

### Round 12 双向核验与配套工具

以下脚本均在独占副本用 `node --import tsx --input-type=module -` 运行，启动 `scripts/e2e-server.ts` 与对应版本的生产构建，使用 `HOWL_FAKE_AI=1`，关闭诊断，狼聊/狼票各 3000ms，就绪与投票延迟为 0。实局按脚本决策推进。投影视图仅用于单独列明的交互测试。交互、对比度、术语、慢请求与实局脚本均退出 0，记录浏览器观测值。M17 在错过第 2 夜时直接抛出，退出 1。

**C-338 原路径关闭。** 同一 Chrome、同一局种子与 B1 相同。用空白和已有草稿分别执行记事板按住 Enter 后按 Escape、点关闭、点菜单外侧三条路径，另试遗言框 Shift+Enter 先松 Shift 后重复回车。纯键盘菜单路径遗言时限 3000ms，其余 120000ms。松键后 170ms 检查，旧版 8/8 均已误交并收到 200，版本 60 之后有 LAST_WORDS 或 LAST_WORDS_SKIPPED。待审版 8/8 零请求、焦点回到输入框、原稿或两次换行保留。松键后再独立按一次，各收到一次预期动作。另从记事板移焦到“发表遗言”，以及改按住空格后关闭，原稿均不变。seed=13 普通发言同框换行时 `speech before [] "这是未发表的初稿。\n"`，独立回车才发一条 SPEECH。M01–04、13、18、19 分别撤回文本框保护、编辑区记录及跨层拦截，失败内容见下表。闭合范围不含 B1。

**C-339 关闭。** 360×720 与 390×720 下在三种引擎分别按键盘、触屏、悬停遍历八个词，比较 `TERMS` 全文、描述关联、菜单与页面宽差，并逐字用 Range 和字符中心点命中检查裁切。另跑 360px Chrome 真实局。旧版 360px 的“垫飞”在 Chrome 和 Firefox 菜单多出 147px，读不到“出可疑行为，为真预”，WebKit 多出 154px，读不到“做出可疑行为，为真预”。页面宽差仍为 0。待审版各组合均能读全，菜单与页面宽差均为 0。WebKit 首次在悬停后立即读 DOM，两个宽度分别 4 次和 3 次尚未读到关联内容，改为等目标词文本和两次绘制回调后两组遗漏均为 0。Chrome 追加 360×540、360×480、720×360、800×360、1024×768、1280×800 也均为 0。M06、07、14、15 反向命中。M20 暴露测试缺口 N1。

**C-340 关闭，配套工具独立核验通过。** 核对 `docs/process/TOOLING-TESTS.md:40–46`。直接复用对应版本 `tests/e2e/voice.spec.ts` 的装载语音和进入投票 helper，移除临时脚本不适用的测试注册上下文，保留原断言的 5 秒期限。Chrome seed=13。只将确认自曝后的局面读取延后 370ms。GET 尚未见第二夜时绝不以终局代过。

- 两版各三局，诊断退出 0。旧版 3/3 的 `header.status` 第 2 夜断言失败，耗时 5064、5064、5047ms。三次均 `66/1/DAY_VOTE → 129/3/FINISHED`。待审版 3/3 读到 `66/1/DAY_VOTE → 69/2/NIGHT`，有本人自曝 200、SELF_EXPOSE 与 PLAYER_DIED，观战可见、投票区撤下、零代投，释放后才到 `129/3/FINISHED`。M16 与 M17 分别打破观战提示和本地脚本等待，断言如期变红。
- 另以同一种子并行开三局，约 884ms 读到 `[[129,3,"FINISHED"],[69,2,"NIGHT"],[69,2,"NIGHT"]]`。未登记局约 920ms 确认结束，模拟中途失败走 finally 释放的局约 1004ms 确认结束，模拟中断未释放的局约 15179ms 到 `[193,4,"FINISHED"]`。三局均零代投。未知局登记 404，重复登记 409，重复释放 204。15 秒兜底能让对局继续，未要求后续牌局相同。
- `scripts/e2e-server.ts:22–60` 按局号限制第二夜，仅本地 E2E 入口生效。未改脚本决策内容、前一夜、原朗读入口、牌局时钟、重试及用例超时。生产 `src` 与构建后 6 个 JS 文件均无 `/__e2e/` 或 `second-night` 标记。原断言保留，清单与实跑分列如下。无需更改 RFC-026 的状态。

### 命令与原始结果摘录

表中“恢复后”均使用恢复过的同一待审提交和默认期限。无付费调用。日志中的代理实验性提示和颜色设置提示没有改变退出码。

| 命令 | 首次 | 恢复后 |
| --- | --- | --- |
| `pnpm exec vitest run --project unit tests/helpers/source-scan.test.ts tests/engine/rng.test.ts` | 0，22 passed (22) | 0，22 passed (22) |
| `pnpm exec vitest run --project meta tests/meta/workflow.test.ts tests/meta/selfplay-entry.test.ts tests/meta/tsconfig.test.ts` | 0，43 passed (43) | 0，43 passed (43) |
| `node scripts/verify-skills.mjs` | 0，21 个固化技能与 lock 一致 | 0，Codex / Antigravity 桥接检查通过 |
| `node scripts/trace-check.mjs .` | 0，74 requirements, 71 features, 94 rules, 37 RFCs | 0，0 failure(s), 15 warning(s)。与旧树逐条相同，14 项跨 RFC 拆分及 F45 延后，无新增 |
| `git diff --check 5c1364f 75661eb`、恢复后 `git diff --check` | 0，无输出 | 0，无输出 |
| `pnpm typecheck` | 0，tsc -p 根、server、client 各 --noEmit | 0，无诊断 |
| `pnpm lint` | 0，eslint . | 0，无诊断 |
| `pnpm format:check` | 0 | 0，All matched files use Prettier code style! |
| `pnpm test` | **1**，1 failed / 1612 passed (1613)，107.57s，未进入 meta | **0**，166 files / 1613 passed (82.57s)，再 9 files / 70 passed (89.74s) |
| `pnpm build` | 0，198 / 92 modules transformed，330 / 183ms | 0，285 / 95ms，App 213.28 kB，gzip 62.99 kB |
| `pnpm test:perf` | 0，3 passed (4.6s) | 0，3 passed (4.6s)，含冷启五次中位数至多 2 秒 |
| `pnpm test:e2e` | 0，49 passed (5.7m) | 0，49 passed (5.3m) |

- 初跑 `tests/server/selfplay.test.ts:331` 的 C-186 报 `30 局的堆增长在合理范围内 5627ms` 和 `Error: Test timed out in 5000ms.`。这只能证明超时。减少同时运行的检查后，未改时限，`pnpm exec vitest run --project unit tests/server/selfplay.test.ts -t '30 局的堆增长'` 退出 0，`1 passed | 18 skipped (19)`，总时长 3.47s。随后原命令全量通过。`coverage/coverage-summary.json` 引擎行 1129/1165（96.90%），分支 890/996（89.35%），函数 288/292（98.63%），语句 1247/1300（95.92%）。
- `pnpm exec vitest run --project client --project unit tests/client/last-words.test.tsx tests/client/components.test.tsx tests/client/app.test.tsx tests/client/a11y.test.tsx tests/security/no-hardcoded-terms.test.ts` 退出 0，`73 passed (73)`。恢复后连同 `tests/client/result-batches.test.tsx tests/client/status-handoff.test.tsx tests/client/turn-status.test.tsx` 退出 0，`98 passed (98)`。
- 清单 `pnpm test:e2e --list`、`pnpm test:e2e:all --list` 和 `pnpm test:e2e --project=webkit --list` 均退出 0，分别为 49、49、6。前两份相同。按引擎、文件、标题及相对顺序核对旧版 `--list` 的 43 项，9 个 spec 文件原有项目全部保留。新增两项各跑三种引擎。首轮实跑 Chrome 37、Firefox 6、WebKit 6。恢复后各引擎实跑数量相同。
- 恢复后 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '记事板换行后|八个术语'` 退出 0，`6 passed (29.0s)`。`pnpm test:e2e tests/e2e/voice.spec.ts --project=chromium --grep '等待播报时狼人' --repeat-each=3` 退出 0，`3 passed (40.9s)`。独立 370ms 慢读脚本复跑退出 0，观察第二夜用时 880、851、867ms，每次释放后均结束且零代投。
- `$env:HOWL_FAKE_AI='1'` 下 `pnpm selfplay --games=3 --seed=2 "--out=$logs\games"` 得 `跑完 3 局`、`成 3 / 败 0`、`平均 153.0 条事件、0.1 秒`。改用 `$logs\games2` 复跑退出 0，仍为 3/3、每局平均 153 条事件，平均 0.2 秒。输出仅写入本轮临时日志目录。

### 反向探针

每次从目标清单核对原 SHA-256，保留待审字节，要求单点替换命中并使摘要变化。执行后在 finally 复核无其他写入、逐字节还原并比对原摘要。表中为摘要前 12 位。期望各项在对应行为退化处失败。M01–19 均因所列断言失败，M20 注入成功但仍绿。无注入失败。恢复后 726 份全量校验和 git 状态均与待审版一致，重新执行全量检查和定向测试。

- V 表示 `pnpm exec vitest run --project client tests/client/<主名>.test.tsx` 并附表中筛选。U 表示 `pnpm exec vitest run --project client --project unit tests/client/components.test.tsx tests/client/a11y.test.tsx tests/security/no-hardcoded-terms.test.ts`。
- K 与 T 均用 `pnpm test:e2e tests/e2e/browsers.spec.ts`，K 加 `--project=chromium --grep '记事板换行后'`，T 加 `--project=<表中引擎> --grep '八个术语'`。行号指 `tests/e2e/menu-interactions.ts`。
- S 为 `pnpm test:e2e tests/e2e/voice.spec.ts --project=chromium --grep '等待播报时狼人'`。M17 前以恢复的客户端重新构建，诊断命令和慢读条件同 C-340。

| 编号 | 单点改动 | 原件 → 注入 | 定向命令 | 退出码与触发断言 |
| --- | --- | --- | --- | --- |
| M01 | SpeechInput 去掉重复回车判断 | `3863102DCF42→0DA5DF3426EC` | `V last-words -t '换行、松 Shift'` | 1，279，空白和草稿均收到一条动作，预期空数组 |
| M02 | SpeechInput 去掉 isComposing | `3863102DCF42→ABA5D7A9CF99` | `同 M01` | 1，276，两个选字用例预期 true 得 false |
| M03 | SpeechInput 去掉 229 兼容 | `3863102DCF42→9BE6DCC0D9D4` | `同 M01` | 1，276，两例同样触发选字断言 |
| M04 | use-dialog-input 禁止同编辑框重复 | `D7E1BE83FA2D→AB0686769968` | `V last-words -t 记事板` | 1，253，重复编辑事件被阻止 |
| M05 | App 隐藏连续降级提醒 | `7D8940D70FA6→1514E602C41F` | `V app -t 前三次连续降级` | 1，227，预期 status 得 undefined |
| M06 | TermHint 把 pointermove 改为 pointerenter | `10EAA6F283FF→287F14D5C16D` | `V components -t C-116` | 1，284，预期白天投票出局，仍为刀的解释 |
| M07 | TermHint 去掉 aria-describedby | `10EAA6F283FF→FED0E0A7C739` | `V components -t 'AC-2 · 术语解释'` | 1，99，描述 id 得 null |
| M08 | StatusBar 竞选时先报无警长 | `9F707E3A4690→5C4F4F7D67C3` | `V status-handoff` | 1，28，六个竞选相位均失败 |
| M09 | board-presentation 改播报人为本人 | `2F3787F4B040→5D6ABD3875EE` | `V turn-status -t '补听 5 号'` | 1，206，预期 [5] 得 [1] |
| M10 | App 忽略结果弹窗阻塞 | `7D8940D70FA6→53583E785023` | `V result-batches` | 1，97，缺 blocked 调用 |
| M11 | App 播报文本去掉舞台提示 | `7D8940D70FA6→D945CA2F1640` | `同 M09` | 1，212，错误读成轮到 1 号，缺 5 号播报 |
| M12 | ResultModal 点死讯背景直接关 | `06409A78A01A→CE310649F5B5` | `V last-words -t '死讯遮罩'` | 1，179，预期原 alertdialog 得 null |
| M13 | use-dialog-input 不记编辑起点 | `D7E1BE83FA2D→61C2E4BDDD1C` | `K` | 1，19，记事板只插入一次换行 |
| M14 | controls.css 恢复逐词相对定位 | `5724F4E597E6→7E8F42B630F5` | `T chromium` | 1，91，漏读“自曝：狼人白天翻” |
| M15 | TermHint 各自使用独立状态 | `10EAA6F283FF→338A02C389E9` | `T webkit` | 1，68，未找到可见提示。未据此推断有几个重叠 |
| M16 | SpectatorBar 换掉观战文案 | `04E18827DF57→3E6DB04ED41C` | `S` | 1，voice.spec:225，观战文案在 5 秒内不可见 |
| M17 | e2e-server 不等第二夜观察 | `812A55CF1422→D5842D287093` | `C-340 慢读脚本，遇错即抛` | 1，5056ms，66→129，第 2 夜断言失败，零代投 |
| M18 | SpeechInput 去掉重复回车判断 | `3863102DCF42→0DA5DF3426EC` | `K` | 1，46，预期 [] 得 [SPEECH] |
| M19 | use-dialog-input 跨层只拦非编辑起点 | `D7E1BE83FA2D→BEECEDBAD57E` | `K` | 1，39，关闭后遗言尾多出一个空格 |
| M20 | TermHint 只清空垫飞释义，保留词头与冒号 | `10EAA6F283FF→37FBB1A3085C` | `U 和 T chromium` | 0/0，两者仍绿，38 passed 和 1 passed，见 N1 |

### 逐条验收

下表用 `tests/` 下的目录和文件主名，省略 `.test.ts(x)` 或 `.ts`。行号指待审版。除明确标出的限制或失败外，均由本轮实跑和核读断言支持。M 编号为本轮反向探针。

| AC | 退化时会失败的断言与覆盖边界 |
| --- | --- |
| 1 | `client/status-handoff:16–50` 查 1.5 票、4/6、竞选未定、无警长和离线。`e2e/status.spec:73–136` 查长模型名、模式、警徽和倒计时。M08 命中。 |
| 2 | `client/components:86,265–289` 查提示角色、解释、焦点及描述关联。`e2e/menu-interactions:52–114` 查单个展开、字符命中与触发按钮。M06、07、14、15 命中，全文比较缺口见 N1。 |
| 3 | `security/no-hardcoded-terms:34–80` 查身份与术语独立字面量，`client/a11y:450` 由 TERMS 核对八个词。扫描范围不含任意句内嵌词。 |
| 4 | `client/result-batches:108–122` 和 `client/a11y:438` 查普通发言、遗言初始值为空，提示独立并与输入关联。 |
| 5 | `client/components:111` 关闭后检查本地标志 1 和重新挂载不再显示引导。 |
| 6 | `client/turn-status:155–236` 检查补听 5 号时只有 5 播报、本人 1 待接手，两处席位同步，结束再回 1。`client/last-words`、`e2e/result-batches.spec:56–77` 查遗言和出局。M09 命中。 |
| 7 | `client/game-state:52–92,137,168` 按最近 DAY_STARTED 和发言顺序过滤死者、跨日重置。`client/sheriff:270,300,452` 查竞选及 PK 顺序。 |
| 8 | `e2e/game-layout:5–16` 查 360px 根宽差不大于 0，`e2e/game.spec:187` 走手机操作。术语展开见 C-339。 |
| 9 | `e2e/status.spec:40–70,138–163` 核对 360/1023/1024/1100/1280 断点、窄屏高度上限 72px、九席头像姓名、菜单里九个只读按钮和身份入口。 |
| 10 | `e2e/game-layout:183–245` 在 390×700 查输入区、横幅、计时器和主操作的几何与点击命中。 |
| 11 | **失败 B1**。`e2e/game-keyboard:27–106` 真 Tab、Enter 发言，投票先改选、零请求，确认才提交。`client/voice-stage:278` 查语音时输入。缺回车按下期间 Tab 到两个操作按钮。 |
| 12 | `client/a11y:62,76` 核对焦点规则及外框，`e2e/game-layout:255–281` 检查浏览器计算样式。 |
| 13 | `client/a11y:142–269` 查昼夜两套文字与三种背景至少 4.5∶1。`e2e/game-layout:282–320` 核对浏览器样本，缺样风险与补测见 N2。 |
| 14 | `client/a11y:391`、`client/components:22,39,55,225` 查计时、发言、遗言、存活和出局的文字状态。`client/key-result:219`、`truth-modal:115`、`curtain-call:127` 核对阵营文字。 |
| 15 | **自动部分通过**。`client/app:66,79`、`client/a11y:410`、`client/turn-status:206–236` 查状态区有本人席位和阶段、当前播报与接手对象，避免逐秒重复播报。M11 命中。实体读屏 M-3 未验证。 |
| 16 | `server/game-loop:52,173–178` 查 /play 后到 FINISHED 且 seq 连续，`server/release-and-entry:217` 防重复启动。 |
| 17 | `server/channels:758,971–975` 查一次发言写入和重读，`server/game-loop:173` 查无 REJECTED。另查动作请求和真实新增事件，区分请求条数与写入次数。 |
| 18 | `server/phase-timer:33–73,127,168` 查 100/20/120 和阶段覆盖、21 个计时与 6 个自动阶段。`server/speech:115,205`、`server/turn-gate:267` 查 /timer 一致和过期 410。 |
| 19 | `client/turn-status:239,253,299`、`client/result-batches:74–107` 查遮挡时 blocked、解除后 ready 和 5 秒心跳。`server/turn-gate:18–95,136,216` 查开始、刷新、暂停恢复。M10 命中。 |
| 20 | `server/voice-gate:10–46`、`voice-wait-placement:12`、`voice-visibility:13–37` 查等待位置、可见性和释放。`client/voice-stage:85,156,194,259,278,477` 查队列、心跳、关停、played 和降级。`e2e/voice.spec` 与 `voice-tts.spec` 实跑，另见 C-340。 |
| 21 | `client/wolf-chat:13,58,89,114,151` 查 30/5 秒、多次消息、空白禁发。`server/wolf-chat-room:68,90`、`strengthen:453` 查空消息 400 和 EMPTY_WOLF_CHAT。 |
| 22 | `client/wolf-vote:49,59,87,151,252` 查选择、改选、确认和锁定。`engine/wolf-vote:96,322,375,425`、`server/wolf-chat-room:265,328,403` 查超时自动投和加赛不可弃权。 |
| 23 | `client/sheriff:92–270,300–452,480–549` 查报名、退水、PK、移交、顺序、归票与 1.5 票。`server/sheriff-integration:226,420,466` 核对局内衔接。 |
| 24 | **失败 B1**。`engine/last-words:145,171,207,252,311` 查首夜死者、开枪和遗言顺序，`server/last-words:173,234,295,317` 查访问和可见性，`client/last-words:119–284` 查本人编辑、提交和跳过。M01–04、12、18 命中，焦点移出后仍可误交。 |
| 25 | `client/key-result:72–214` 检查公开/私有、焦点和最上层，`client/result-batches:33–107` 查 1999/2000ms 边界与整批阻塞，`e2e/dialog-gestures:21,43` 确认连击不穿透。M12 命中。 |
| 26 | `client/game-menu:44,67,96`、`e2e/game-layout:151–181` 查焦点循环与归还，`client/playtest-ui:310` 查设置。`e2e/menu-interactions:6–49` 验 Escape、关闭按钮、点外侧三路保护记事板。M13、19 命中。B1 始于菜单外。 |
| 27 | `server/playtest-regressions:122` 查硬截止，`client/settlement:58,74` 查 2999/3000ms 结算宽限。 |
| 28 | `client/app:174,209,231` 查单次可见标注、连续前两次无说明、第三次恰一个全局状态、刷新后已提交发言仍带标注。按 010 AC-9、12 区分发言记录和实时公告。`client/use-stream:157` 与 `server/orchestrator-streaming:273` 查流式通知。M05 核实 Round 12 N1。 |
| 29 | `shared/domain:45`、`actions:41`、`events:143` 分别约束 27 阶段、18 动作、39 类事件。`client/playtest-ui:15,143,170,205,266,310`、`server/ai-mode:33,67`、`e2e/game.spec:114–185` 查回执、滚动、竞选称谓、解药与自动设置。 |

### 非阻塞建议

- **N1 · 释义完整性**。`tests/e2e/menu-interactions.ts:68–91` 只要求词头加冒号，随后遍历已经呈现的字符。M20 仅在 `src/client/components/TermHint.tsx` 清空“垫飞”的释义，触发按钮和冒号均保留，38 项单元及组件测试和 Chrome 完整阅读测试全绿。待审界面经逐字比对正确。建议先按每个词的 `TERMS` 断言完整文本，再查裁切，避免将来漏释义仍通过。
- **N2 · 对比度采样**。`tests/e2e/game-layout.ts:282–320` 允许可选选择器无匹配，总样本非空时仍可能漏掉特定文字。实测 Chrome seed=13 首夜讨论正文、席号、菜单状态均为 0 个。进入白天后 9 行中有 3 行中心点实际可见，正文、席号、时间的最低比分别为 13.15、4.91、5.93 比 1。开菜单后九席状态最低 5.82 比 1，帮助八个触发器最低 4.91 比 1，展开的解释 15.03 比 1。实测均达到 4.5 比 1。建议为讨论、席位、帮助各准备可见状态，分组断言至少一个可见样本。

### 五维判断与未验证项

| 维度 | 判断 | 依据与建议 |
| --- | --- | --- |
| 规格一致性 | FAIL | `SpeechInput.tsx:95–113` 的输入框保护未覆盖表单按钮。B1 直接影响 AC-11、24。应使同一次编辑按键无法改变局面。 |
| RULES | NEEDS WORK | `use-dialog-input.ts:18–31` 在编辑区位于菜单外时缺少移焦保护，见 F30、A11Y-5 和 UI-6。复用现有输入边界，不改动作类型。未新增引擎依赖或 §6 待裁决玩法分支，ARCH-1、11 边界未变。 |
| 信息可见性与安全 | PASS（本轮改动范围） | `tests/e2e/dialog-gestures.ts:43–76` 以 project 投影，`TermHint.tsx` 用共享文本。未改密钥边界、视图权限、胜负、可播内容和 AI-5 的 reason 读取。保留 SEC-1/5/8 和服务端校验。B1 仍会使本人尚未决定发布的草稿成为正式发言，按操作阻塞处理。 |
| 性能 | NEEDS WORK | `tests/perf/first-paint.spec.ts:15–45` 两轮通过。`scripts/e2e-server.ts:22–60` 的等候按局释放，生产构建无此逻辑。`use-game-session.ts:157–168` 的重复请求见 B1，宜在发言表单阻止重复激活。 |
| 可维护性 | NEEDS WORK | `menu-interactions.ts:39–48,68–91` 缺焦点改变与整句比较。回归应同时断言动作请求、实际写入和独立后续按键，N1、N2 分别加强文本和取样。 |

**未验证。** Windows 上没有 macOS VoiceOver，未执行 `TEST-STRATEGY.md:491` 和 M-3 的首夜至首次投票听感。没有真机 Safari、实体输入法选字与物理按键自动连发记录，M-6 未验证。三引擎与模拟事件只支持已测浏览器行为。未使用付费模型、真实云配音或公网压测。索引 §9.2 与 035 §2 的旧响应路径仍由 035 跟进，本轮未重验。未验证设备、输入法和服务供应商之间的差异。

**不适用。** 按 PRD 游戏及网页应用类型检查回合推进、鼠标及键盘、浏览器布局、播报、首屏和既有接口。此次没有原生安装包、手柄、实时物理帧率、跨版本存档、账号权限矩阵、数据库迁移、离线同步或 SEO 交付。

**交接。** 阻塞项为 B1。建议先保留同框重复换行和记事板跨层路径，再为两个按钮加入松键前零动作、松键后独立提交一次的反向测试。N1 和 N2 可随测试完善。只追加本轮报告，更新索引 §2、§8.168 和版本记录。未修改实现、测试、规格、固化技能或暂存区。

## Round 14 -- 2026-12-22

**Changes requested · High。** 关闭 C-348 的发言及遗言路径，上一轮 N1 的完整释义检查也已生效。另有一个阻塞项 B1（C-358）。玩家按住回车选人，按一次 Tab 后，同一回车的连发能替玩家确认开枪或投票。狼人甚至可能在换行后误触自曝并出局。三条路径在前一版也存在。

### B1 · 选中目标和确认仍能共用一次长按

**在待审版重现。** Chrome，1280×800，本地脚本对局。沿 `tests/e2e/short-narration.ts` 的短播报准备页面，首夜走 `game-keyboard.ts:6–24`，白天走 `helpers.waitForMyTurn`。页面未伪造动作结果。从进入相应输入区起，逐次记录原生键盘及点击事件、`POST /actions`、响应状态、`expectedVersion` 及更新后的事件。以下时刻单位为毫秒，取自页面事件时间戳。连续 `keyboard.down('Enter')` 使浏览器报告第二次 `repeat=true`，中途没有抬起回车。

| 选择与确认 | 发生了什么 | 实际后果 |
|---|---|---|
| 猎人，种子 2 | 主动发完遗言，Tab 到最后一张“开枪带走 9 号”。3201 按住回车，只选中。等约 430 毫秒，按一次 Tab，3645 焦点为“确认开枪”。3706 重复回车触发原生点击，3952 才松手 | 选中与移焦各 0 请求。松键前已有 1 请求，200，版本 63 后出现 `64 HUNTER_SHOOT(1→9)`、`66 PHASE_CHANGED` |
| 普通投票，种子 13 | 正常发言，Tab 到“投 9 号”。5116 回车按下，5566 Tab 到“确认投给 9 号”，5625 重复回车和点击，5860 松手 | 移焦仍为 0 请求，松键前 1 请求，200，版本 66 后出现 `67 VOTE_CAST(1→9)` |
| 狼人自曝，种子 13 | 本人发言框内 Shift+回车换行，先松 Shift。Tab 经过“发言”“过”“语音输入”到“自曝身份”。同一回车在 5047 重复，打开确认。继续 Tab 到“确认自曝”，5232 又一次重复，5465 才松手 | 1 请求，200，版本 59 后出现 `60 SELF_EXPOSE(1)`、`61 PLAYER_DIED(1)`。未另按确认键即出局 |

- **对照。** 两种选人均查了先松键再 Tab，以及 Tab 后没有重复键就松手。都保持零请求，另按一次回车才有一次写入。猎人按住回车时按下确认按钮再拖回候选卡松鼠标，按钮得焦但未被点击，后续重复回车同样提交。已选中 9 号后在该候选上按住空格，Tab、重复空格并松手，两局均在空格抬起时从 0 变成 1 请求。空格这一路有预先选择，未把它算作首次按键选人。
- **自曝对照。** 直接按住自曝入口的回车，或事先展开确认再从发言框用 Tab 或鼠标拖动移焦，重复回车都获得 200。提前松键的两项对照均在另按前零请求，移出目标的对照全程零请求。另用前一版 `5f5a637` 的构建重跑开枪、投票和三种自曝路径，五次同样获 200。
- **跨浏览器。** 全部探针恢复并重建后，`variants minimal` 用相同的两条选人路径在 Chrome 360×720、Firefox 与 WebKit 1280×800 复测。6 次选中和移焦都无请求，6 次重复回车均在松键前产生 1 个 200。开枪均为版本 63 后第 64 条事件，投票为 66→67、66→67、67→68。捕获脚本退出 0。
- **定位。** `src/client/components/SpeechInput.tsx:66–77` 新增的按键判断只经过发言表单。`GameFooter.tsx:183–193,278–318` 渲染的选人和确认控件在表单之外。`use-dialog-input.ts:18–31` 在有弹层时才记录按键。这几条路径没有打开阻塞层。`TargetPicker.tsx:62–72,101–110` 的两个原生按钮分别执行选中和确认，`ShootInput.tsx:28–48`、`VoteInput.tsx:45–85` 接受合法的已选目标，`SelfExposeButton.tsx:11–32` 展开后也直接接受点击。`use-game-session.ts:157–193` 的版本与资格校验不会区分这次点击是否为玩家新作出的决定。
- **依据。** PRD FR-54、NFR-6，F30，012 §2.9、§8.14、AC-11 与 AC-29 所保留的防误触行为，026 AC-2、3、10 及 033 AC-9、10。选中后可以反悔，确认应由玩家另行触发。这里观察到的是开放操作区内同一键连续推进两步，未发现弹窗后方操作穿透、资格绕过或事件双写。未要求提前交付 035 的异常回执。
- **修改和验收。** 在牌桌共用的按键处理或相关操作按钮上阻止长按回车和空格重复激活，覆盖候选卡、确认、次级动作和自曝两步。在同一编辑框里仍可连续换行、打空格、选字，保留独立键鼠激活。补三条实局测试，分别查选中、移焦、重复、松手各时点的焦点、原生确认点击和请求。新按键前应为 0 次确认，新按键后恰有 1 次且事件主体、目标、正文与当前局面一致。也测改选、取消、空格松手和鼠标移焦。`tests/e2e/game-keyboard.ts:39–83` 在选中后已经松键，`game.spec.ts:371–378` 和 `voice.spec.ts:207–225` 各自用独立点击，无法发现这条路径。

### 范围与隔离

由未参与实现的独立会话执行阶段 8。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，分支 `codex/rfc-012-stage-and-focus`，待审 `9ba1c6a576cccd2c54f50f068c688113bbf4f53c`，父提交 `5f5a6374087fe1b7104079a83fd95cdf2db747ab`。开始时 `git status --short --branch --untracked-files=all` 仅分支行，暂存、未暂存和未跟踪改动均空。`git diff --stat 5f5a637 9ba1c6a` 显示 `9 files changed, 354 insertions(+), 10 deletions(-)`，与 §8.30 清单逐项一致。生产代码仅 `SpeechInput.tsx` 增加 9 行。另有四份测试、测试策略、RFC、索引和上轮记录。未改包、构建配置、服务端、共享契约或引擎。

核对索引 §2、§3 和 RFC 抬头，012 为 `Implemented`，唯一直接前置 011 为 `Reviewed`。反查 016、021、022、025、032、033、035、036，保留 033 主桌九席及菜单只读席位，短屏讨论布局沿 §8.26 归 032。按 RUL-17 使用 100/20/120 秒默认时限，按 RUL-20 至 23 处理播报、硬截止和接手。未调整产品口径或其他 RFC 状态。

从原件分别 `git worktree add --detach` 到系统临时目录下 `howl-012-r14-e6fa` 和 `howl-012-r14old-e6fa`，登记和 HEAD 各对应待审提交及父提交。两树均有 727 份受控文件，按路径、存在性和实际字节 SHA-256 比较。待审原件与副本总清单 `55042ab320ef03c193a497b1ab511e34bef114a2efdc45add34ece7730b258a4`，父版差异 9 份逐一对照其提交，清单 `ef87e38cedd9b4334421c5e71fbc124cf02ef42b8e63bbb017e9fb81f9383224`。无补丁或另行导入文件。脚本、备份和局内诊断均在独占临时目录。Windows，Node 22.24.0、pnpm 10.33.0、Python 3.12.16、FFmpeg/ffprobe 9.0.2。默认端到端端口 49120，性能 49121，诊断使用 49122 至 49129。

### 实跑与复跑

下列命令在待审树执行。表中两轮的命令均退出 0。首轮在任何变异之前，复跑在 21 处变异全部恢复后。单项反例及其非零退出码另列。

| 命令 | 首轮关键输出 | 恢复后关键输出 |
|---|---|---|
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit`，无诊断 | 同左 |
| `pnpm lint` | `eslint .`，无 lint 错误 | 同左 |
| `pnpm format:check` | `All matched files use Prettier code style!` | 同左 |
| `pnpm test` | `Test Files 166 passed (166)`、`Tests 1613 passed (1613)`，79.80 秒。`Test Files 9 passed (9)`、`Tests 70 passed (70)`，85.74 秒 | 166 文件 1613 通过，77.56 秒。9 文件 70 通过，76.89 秒 |
| `pnpm build` | `198 modules transformed.`、`built in 232ms`。`92 modules transformed.`、`built in 98ms` | 198 和 92 模块，`built in 190ms`、`built in 79ms`。两次 `App-CmPh60pi.js 213.45 kB │ gzip: 63.03 kB` |
| `pnpm test:perf` | `3 passed (4.1s)` | `3 passed (3.7s)` |
| `pnpm test:e2e` | `58 passed (5.7m)` | `58 passed (5.8m)` |
| `HOWL_FAKE_AI=1` 下 `pnpm selfplay --games=3 --seed=2 --out=<独立临时输出>` | `跑完 3 局：成 3 / 败 0`，平均 153.0 条事件 | `跑完 3 局：成 3 / 败 0`，平均 153.0 条事件 |
| `node scripts/verify-skills.mjs` | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` | 同左 |
| `node scripts/trace-check.mjs .` | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)` | 同左。与父版本比较，14 项功能拆分和 F45 延后提示不变 |
| 差异检查 | `git diff --check 5f5a637 9ba1c6a` 无输出 | `git diff --check` 无输出 |

- 两个副本各执行 `pnpm install --frozen-lockfile`，退出 0，分别 `Done in 12.9s` 与 `Done in 8.5s`。引擎覆盖率读取 `coverage/coverage-summary.json`，两轮 lines 1129/1165（96.90%）、branches 890/996（89.35%）、functions 288/292（98.63%）、statements 1247/1300（95.92%）。构建期间的 Node 代理实验提示和终端颜色提示未导致命令失败。
- `pnpm exec vitest run --maxWorkers=2 --project client --project unit tests/client/last-words.test.tsx tests/client/components.test.tsx tests/client/app.test.tsx tests/client/a11y.test.tsx tests/client/result-batches.test.tsx tests/client/status-handoff.test.tsx tests/client/turn-status.test.tsx tests/security/no-hardcoded-terms.test.ts` 两次退出 0，`Test Files 8 passed (8)`、`Tests 98 passed (98)`，耗时 12.13 和 8.43 秒。
- `pnpm test:e2e tests/e2e/game.spec.ts tests/e2e/browsers.spec.ts --grep '长按回车或空格移焦|Tab 能到发言区|八个术语|记事板换行后|猎人遗言'` 两次退出 0，`10 passed (48.5s)` 和 `10 passed (36.3s)`。其中三引擎各 3 条与 Chrome 普通发言 1 条。过滤串“猎人遗言”未匹配独立猎人标题，后者由全量执行。
- 清单 `pnpm test:e2e --list`、`pnpm test:e2e:all --list`、`pnpm test:e2e --project=webkit --list` 均退出 0，分别 `Total: 58 tests in 9 files`、58、9。父版 `pnpm test:e2e --list` 退出 0，55 项。按引擎、文件、完整标题和相对次序核对去掉行列号的清单，两次完整执行均与清单逐项相同。只增加三引擎各一条长按回车或空格移焦。另对照 `4be34b7` 七份 spec 中的原始标题及三引擎分配，34 项顺序不变。按工具文档原八项布局、键盘、猎人和语音输入路径，本次合计 63.5 秒、72.1 秒。此处仅核对历史标题和用例耗时，未重跑该历史提交。

### C-348 双向复核及独立诊断

- 仅在两个副本上，从外部脚本以 `Get-Content -Raw -Encoding UTF8 <探针> | node --import tsx --input-type=module -` 启动，复用现有 `scripts/e2e-server.ts --port=<回环端口>` 和浏览器辅助方法。`HOWL_FAKE_AI=1`，内存存储，狼聊和狼票时限各 3000 毫秒、准备和投票延迟为 0，遗言时限 120000 毫秒。标准 E2E 沿用仓库配置，未改其等待上限。B1 的捕获脚本 `picker`（9 条）与 `edge`（7 条）在待审版均正常退出 0。脚本打印真实请求供判断，退出 0 仅代表完成记录。
- `real all` 在 Chrome 以种子 2 跑 13 例、13 跑 6 例，退出 0，`passed 19 / 19 mismatch []`。本人输入“我还在编辑”或留空，Shift+回车保持 450 毫秒后再一次回车，核对两行换行。松 Shift，Tab 到“发表遗言”或“跳过”，原回车仍未松开并触发连发，100 毫秒后及松键再过 120 毫秒均无动作。重新按一次才产生 1 个 200，版本 60 后仅 1 个本人的 `LAST_WORDS` 或 `LAST_WORDS_SKIPPED`。普通发言实局版本 59 后同样只有对应 `SPEECH` 或 `SPEECH_SKIPPED`。另跑打开再关闭菜单、按下按钮拖回编辑区松鼠标、留在同一输入框、提前松键、单按，以及只把请求转发延后 700 毫秒的按钮长按。无重复请求或错误提示。
- 父版 `pnpm build` 退出 0。`real legacy` 同样重跑其中 8 例，退出 1，`passed 0 / 8 mismatch`，5 条移焦在松手前已提交，3 条长按报 200 后再报 409“该动作已经应用过”。复核父版时 `edge quick` 和 `picker minimal` 捕获脚本均退出 0，动作结果见 B1。M01 单独撤回表单改动也引发目标断言失败。恢复后在待审版重跑同组 `real legacy` 退出 0，`passed 8 / 8 mismatch []`。
- `matrix` 用 `tests/e2e/dialog-gestures.ts` 的投影视图固定在本人遗言，动作端点为替身。Chromium、Firefox、WebKit 各在 360×720、1280×800 验证空框和非空、两按钮、回车/空格/数字键盘回车、直接移焦/中途开关菜单/移焦后无重复/从记事板起按。每组 48 例，合计 288 例 `mismatch:0`。另有 144 次合成事件分别带 `isComposing` 或 `keyCode=229`，均取消默认激活。36 次自主长按均只有一次点击与相应请求。退出 0。这批检查仅证明浏览器端逻辑。

### 变异探针与回归约束

只在待审临时树执行。逐项校验工作目录真实路径、HEAD、原文件摘要及唯一替换位置，单独备份原字节。写后比较变异摘要，在 `finally` 复核现场后回写并重新比对原摘要。表内为 SHA-256 前 12 位，左侧同时是恢复后的值。21 次均注入成功并输出 `RESTORED`，无环境错误。20 次被仓库测试发现。M18 由独立取样才检出。全部恢复后立即得到 `orig 727 diff 0 []` 和 `test 727 diff 0 []`。

- `V 文件 [标题]` 代表 `pnpm exec vitest run --project client tests/client/<文件>.test.tsx`，有标题时追加 `-t '<标题>'`。`L` 为 `V last-words 换行、松 Shift`。
- `B` 为 `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '长按回车或空格移焦'`。`Bc` 附加 `--project=chromium`。`K` 为 `pnpm test:e2e tests/e2e/game.spec.ts --project=chromium --grep 'Tab 能到发言区'`。表内另列的浏览器标题替换对应 `--grep`。
- 每行给出预期检出的定向用例、实际退出码和率先观察到的断言。定向过滤排除的测试由恢复后全量另验。

| 探针 | 单处改动 | 原件→变异 | 用例 | 退出码和实际结果 |
|---|---|---|---|---|
| M01 | SpeechInput 回到 C-348 修复前，核对与父版相同 | `f3a095ff83bf→3863102dcf42` | L、B、K | 1/1/1。L:280 两例 `expected true to be false`。三个引擎 `menu-interactions:81` 都出现“发表遗言”点击。`game-keyboard:121` 得 `SPEECH` 和 `SPEECH_SKIP`，期望空数组 |
| M02 | 只保护回车 | `f3a095ff83bf→209721304ed9` | Bc | 1，84 空格松开后出现“发表遗言” |
| M03 | 只保护非提交按钮 | `f3a095ff83bf→260020b95af0` | L | 1，280 发表按钮未取消默认动作，两例失败 |
| M04 | 只保护提交按钮 | `f3a095ff83bf→5f3436266974` | L | 1，280 跳过按钮未取消默认动作，两例失败 |
| M05 | 删除按钮合成态判断 | `f3a095ff83bf→11d1ee8ca1cc` | L | 1，280 两例均得到 true |
| M06 | 删除按钮键值 229 判断 | `f3a095ff83bf→32fa823f8640` | L | 1，280 两例均得到 true |
| M07 | 把首次正常激活也拦掉 | `f3a095ff83bf→28bbcf0e11e2` | Bc | 1，101 缺“发表遗言”点击 |
| M08 | 文本框回车连发也提交 | `f3a095ff83bf→cdefd64ba577` | L | 1，286 期望空动作却已有 1 条，两例失败 |
| M09 | TermHint 只清空垫飞释义 | `10eaa6f283ff→37fbb1a3085c` | Bc 八个术语 | 1，132 期望“垫飞：好人故意做出可疑行为，为真预言家挡刀”，仅余词头和冒号 |
| M10 | use-dialog-input 对所有编辑区放行重复键 | `d7e1be83fa2d→662f61332b48` | Bc 记事板换行后 | 1，40 草稿末尾多出一个空格 |
| M11 | App 取消公告中的播报提示 | `7d8940d70fa6→d945ca2f1640` | V turn-status 补听 5 号 | 1，212 只有“轮到 1 号发言”，缺“5 号播报中” |
| M12 | App 仅语音阻塞真人接手 | `7d8940d70fa6→53583e785023` | V result-batches 已开的阻塞层 | 1，97 缺 `['g', 'blocked']` |
| M13 | StatusBar 竞选期先报无警长 | `9f707e3a4690→5c4f4f7d67c3` | V status-handoff | 1，28 意外包含“本局无警长”，共 6 失败 |
| M14 | ResultModal 入夜缩短为 1999 毫秒 | `06409a78a01a→bc6c1cb2c7da` | V result-batches 同一入夜重渲染 | 1，61 关闭回调提前调用一次 |
| M15 | board-presentation 把本人设为播报者 | `2f3787f4b040→5d6abd3875ee` | V turn-status 补听 5 号 | 1，206 期望 5，实际 1 |
| M16 | ResultModal 允许点击死讯的遮罩关闭 | `06409a78a01a→ce310649f5b5` | V last-words 死讯遮罩 | 1，179 对话框变为 null |
| M17 | App 隐去全局降级说明 | `7d8940d70fa6→1514e602c41f` | V app 前三次连续降级 | 1，227 期望 status，实际 undefined |
| M18 | game.css 将 `.feed__seat` 改为背景色 `--surface-2` | `9cd17c1d2730→d4febfa7fc17` | V a11y、K 对比度、独立 contrast | 0/0/1。仓库 `16 passed` 和 `1 passed`，实测 `Seat under 4.5:1`。恢复后独立脚本退出 0，见 N1 |
| M19 | GameMenu 取消打开时的主动聚焦 | `d1257c029daa→be07dcbdd32d` | V game-menu | 1，52、75 实际仍为按钮，期望菜单 |
| M20 | 仅普通发言表单不再保护连发 | `f3a095ff83bf→75f1455754c4` | K | 1，120 草稿框提前消失，`element(s) not found` |
| M21 | 仅“过”按钮放行连发 | `f3a095ff83bf→2aeffc330944` | K | 1，120 同样提前离开发言框 |

### 逐项验收

按 `TEST-STRATEGY.md:461–491` 与 012 AC-1 至 29 核查。下表以 `tests/` 为根，略去文件扩展名与 `.test`。给出行为退化时应失败的具体断言。除标出的失败、覆盖边界和人工项外，已在本轮全量运行中核对。

| AC | 断言、已测范围和限制 |
|---|---|
| 1 | `client/status-handoff:16–50` 排除竞选中预报无警长，核实警长、1.5 票、移交与离线模式。`e2e/status.spec:73–136` 用两种视口检查长模型名、阶段、本人及计时实际可见。M13 |
| 2 | `client/components:86,265–289` 检查焦点、指针进入、提示和描述关联。`e2e/menu-interactions:107–189` 对比八个词头与完整解释，逐字检查命中及触发器位置，切换只留一项。M09 已能检出缺释义 |
| 3 | `security/no-hardcoded-terms:34–80` 拦独立字符串和 JSX 术语，`client/a11y:450` 和上述 E2E 从 `TERMS` 对照八项。扫描不覆盖任意长句的分词 |
| 4 | `client/result-batches:108–122`、`client/a11y:438` 检查普通和遗言输入初值均空，提示在独立节点且通过描述关联 |
| 5 | `client/components:111` 关闭引导后本地标志为 `1`，重新挂载提示消失 |
| 6 | `client/turn-status:155–236` 同查主屏和菜单，补听时播报者集合只能为 5，本人 1 等待，结束才接手。`e2e/result-batches.spec:56–77` 核对公开出局与遗言。M15 |
| 7 | `client/game-state:52–92,137,168` 从最近开日的起始位推断发言进度，跳过死者且换日清空。`client/sheriff:270,300,452` 核对竞选及 PK 顺序 |
| 8 | `e2e/game-layout:5–16` 在 360px 下断言根元素滚动宽度减可用宽度不大于 0，`e2e/game.spec:187` 覆盖进入发言与投票。菜单打开释义另查横滚 |
| 9 | `e2e/status.spec:40–70,138–163` 与 `e2e/game-layout:18–149` 检查 360、1023、1024、1100、1280px 的布局和入口，常驻九席、头像和文字、窄屏条高 ≤72px，菜单另有九个只读席位 |
| 10 | `e2e/game-layout:183–245` 检查 390×700 的输入、计时和状态之间矩形不重叠，关键控件能被坐标命中 |
| 11 | **失败 B1**。`client/components:69–81` 用回车选中座位。`e2e/game-keyboard:27–138` 真 Tab 到发言和投票，发言请求恰一次且检查新增事件，选票后零动作，独立按下确认后查请求目标。`e2e/menu-interactions:52–105` 同查点击和动作。M01–08、20、21 覆盖发言，尚缺同一键从选人移至确认 |
| 12 | `client/a11y:62,76` 检查没有无替代的移除外框及可见焦点规则，`e2e/game-layout:255–281` 查 Tab 后计算出的 outline |
| 13 | `client/a11y:142–269` 核对日夜正文、次要文字及角色配色在三种底色上都 ≥4.5∶1。`e2e/game-layout:281–320` 有非空及比值下限断言。实际取样有缺项，M18 和 N1 给出独立实测 |
| 14 | `client/components:22,39,55,225` 与 `client/a11y:391` 核实计时、存活、发言、遗言及出局文字，`client/key-result:219`、`client/truth-modal:115`、`client/curtain-call:127` 核实阵营文字 |
| 15 | **自动部分通过**。`client/app:66,79`、`client/a11y:410`、`client/turn-status:206–236` 检查 status 的本人、阶段、谁在播报及谁将接手，timer 单独更新不重发整句。M11。VoiceOver 听感未验证 |
| 16 | `server/game-loop:52,173–178` 在 /play 后断言最终 FINISHED 与序号连续，`server/release-and-entry:217` 拦截重复启动同一局 |
| 17 | `server/channels:758,971–975` 核对路由先写的发言仅出现一次，`server/game-loop:173` 排除 REJECTED。C-348 独立诊断另对照网络次数及本人新增事件 |
| 18 | `server/phase-timer:33–73,127,168` 查 21 个限时与 6 个自动阶段、默认 100/20/120 及配置覆盖。`server/speech:115,205`、`server/turn-gate:267` 对照视图与 /timer 起点及过期 410 |
| 19 | `client/turn-status:239,253,299` 和 `client/result-batches:74–107` 查存在阻塞时报告 blocked、解除才 ready、5 秒续报。`server/turn-gate:18–95,136,216` 查放行前不读输入、暂停和刷新保持剩余时间。M12 |
| 20 | `server/voice-gate:10–46`、`server/voice-wait-placement:12`、`server/voice-visibility:13–37` 检查真人等待、15 秒无心跳释放及可播内容。`client/voice-stage:85,156,194,259,278,477` 查自动或按键推进、心跳、played/off、失败回退。`e2e/voice.spec` 和 `voice-tts.spec` 验证输入遮挡、清队列及替身合成播放 |
| 21 | `client/wolf-chat:13,58,89,114,151` 检查门槛 30/5 秒、多条聊天和空白禁发。`server/wolf-chat-room:68,90` 查超时推进，`server/strengthen:453` 要求 400 和 EMPTY_WOLF_CHAT |
| 22 | `client/wolf-vote:49,59,87,151,252` 验证改选、确认、锁定与票型。`engine/wolf-vote:96,322,375,425` 和 `server/wolf-chat-room:265,328,403` 检验只计已确认票、到期处理当前选择及重投不弃权 |
| 23 | `client/sheriff:92–270,300–452,480–549` 覆盖报名、退水、竞选发言、投票及 PK、移交或撕徽、定序、归票、1.5 票。`server/sheriff-integration:226,420,466` 核对真实事件衔接 |
| 24 | `engine/last-words:145,171,207,252,311` 约束首夜和放逐遗言、按席位顺序及猎人先遗言，`server/last-words:173,234,295,317` 查本人资格和可见性，`client/last-words:119–291` 检查进度、编辑和跳过。C-348 已通过，本轮 B1 发生在遗言完成后 |
| 25 | `client/key-result:72–214`、`client/result-batches:33–107` 查公开或私有、顶层焦点、批次与 1999/2000 毫秒分界。`e2e/dialog-gestures:21,43` 和 `result-batches.spec` 检查连续操作不能越过提示。M12、14、16 |
| 26 | `client/game-menu:44,67,96`、`e2e/game-layout:151–181` 核对焦点初始化、循环及归还。`client/playtest-ui:310` 核对设置，`e2e/menu-interactions:6–49` 核对三种关闭方式、记事板连续输入及焦点恢复后零动作。M10、19 |
| 27 | `server/playtest-regressions:122` 检查到期默认动作不被迟到结果取代，`client/settlement:58,74` 检查归零提示和 2999/3000 毫秒的刷新入口 |
| 28 | `client/app:174,209,231`、`client/use-stream:157`、`server/orchestrator-streaming:273` 分开检查单条降级标记、连续前两次无全局说明、第三次仅一个全局状态和刷新后的已提交标记。M17 |
| 29 | `shared/domain:45`、`shared/actions:41`、`shared/events:143` 要求 27 阶段、18 种动作、39 种事件。`client/playtest-ui:15,143,170,205,266,310`、`server/ai-mode:33,67`、`e2e/game.spec:114–185` 查模式、确认占位、回执、滚动、标签、自动推进。**二次确认失败 B1**。`client/shoot:20–35` 和 `client/target-picker:140–149` 的改选与取消只用独立点击检验 |

### N1 · 对比度测试会漏掉讨论区（上轮 N2，非阻塞）

`tests/e2e/game-layout.ts:281–320` 打开种子 13 后立即取样。未命中的选择器直接跳过，只要求总体至少一项，并从最近的 section、header 或 article 取背景。此时讨论正文和座号、菜单席位的匹配数实测均为 0，正文 `.feed__text` 未列入选择器。`src/client/styles/game.css:199–209,239–242` 的讨论行自有背景。M18 把座号前景改为同一颜色，仓库的 16 项静态与 1 项浏览器检查都通过。进入白天后独立读取实际可见座号，前景和背景都是 `rgb(247, 237, 244)`，比值 1∶1。

恢复源文件并重建后，以相同 Chrome 1280×800 页面，用中心坐标 `elementFromPoint` 和最近实色背景复测。发言区 9 行中 3 行中心可见，正文、座号和时间的最低比分别为 13.148、4.912、5.927 比 1。菜单八个帮助触发器、首个展开的解释和 8 个中心可见的席位状态最低分别为 4.912、15.027、5.927 比 1。对应样本达到要求。建议为发言、席位和帮助准备实际可见的场景，分别断言足够的样本数并与实际底色计算，防止部分控件缺席时仍通过。

### 五维评审与边界

| 维度 | 判断 | 证据和建议 |
|---|---|---|
| 规格一致性 | FAIL | 表单按键与术语符合 §8.30。B1 仍会替玩家确认不可撤回的动作，阻塞 AC-11 及 AC-29 保留的猎人二次确认。补齐共用按键保护与真实对局回归 |
| RULES | NEEDS WORK | 按 A11Y-1 和 F30 确保单靠键盘也能分开选择与确认。保留 A11Y-5 对话框和 UI-6 接手约束。此次未改引擎依赖、未遇 §6 待裁决规则分支，ARCH-1、11 无新偏离 |
| 安全与可见性 | PASS（本次变更范围） | `SpeechInput.tsx:66–77` 只处理前端默认动作，未新增输入拼接、日志、网络入口、身份或授权边界。`tests/e2e/dialog-gestures.ts:43–72` 使用 `project` 的本人投影。生产视图、密钥、可播内容和复盘 `reason` 的来源未改。保持 SEC-1、5、8 及 AI-5。B1 由本人合法资格触发，误操作风险已按高风险处理 |
| 性能 | PASS（本次变更范围） | `tests/perf/first-paint.spec.ts:15–45` 两轮均通过，入口分包、客户端不含模型调用及 5 次冷启动中位数 ≤2 秒均有断言。按键分支无新轮询、加载和计时，C-348 慢响应未再多交。保留独立激活次数的回归 |
| 可维护性 | NEEDS WORK | `use-dialog-input.ts:18–31` 与 `SpeechInput.tsx:66–77` 各自保护局部。建议以编辑框是否仍接收文字、按键是否重复、操作是否需独立确认做共用处理。B1 补跨控件用例，N1 按场景取样 |

**未验证。** `TEST-STRATEGY.md:491` 和 M-3 要求用 macOS VoiceOver 走首夜至第一次投票。本机为 Windows，AC-15 的实际听感未验证。未做 M-6 真机键盘、实体输入法、物理系统按键连发记录、真实 Safari、付费模型或云配音听感。WebKit、模拟按键和合成选字事件的结论只覆盖实际执行的浏览器行为。索引 §9.2 的历史旧响应由 035 跟进，本轮未复验。

**不适用。** PRD 将产品归为网页游戏，本轮检查浏览器交互、桌面和手机视口、回合驱动、既有接口与首屏性能。没有原生安装包、手柄、实时物理帧率、跨版本存档、账号权限矩阵、数据库迁移、离线同步或 SEO 变更。

**交接。** B1 需返工，N1 可随测试完善。本轮只在原件追加评审记录，并更新索引 §2、§8.170 和版本历史。未改实现、测试、产品规格、固化技能或暂存区。

## Round 15 -- 2026-12-22

**Changes requested · Medium。** 关闭 C-358。三种浏览器实局都要求玩家选中目标后另行确认，本轮也补齐了第十四轮 N1 的讨论区对比度检查。另发现一项阻塞（B1，C-373）。玩家打开菜单后，原来聚焦的控件可能随倒计时或操作消失，键盘焦点会落回页面根节点。

### B1 · 原控件消失后，菜单不能保住或归还焦点

**复现。** Windows，独立副本，`HOWL_FAKE_AI=1`。`node --import tsx "$t\focused.cjs" check chromium,firefox,webkit wolf-Same,wolf,wolf-narrow,wolf-Enter,wolf-Button,wolf-Dismiss,hunter` 退出 1，`OUTPUT 6 / 21`。每次用新页面，调用 `scripts/e2e-server.ts --port=49122`、`tests/e2e/short-narration.ts` 的短播报和真实动作路由。狼聊和遗言限时各 3500ms，狼投 20000ms，准备门槛与开票延迟置零。保留实际服务端推进、轮询和界面切换。除进入对局及等待天亮外，下列操作只用键盘。未注入焦点或伪造局面。

| 场景 | 操作和证据 |
|---|---|
| 狼聊变为夜间投票 | 种子 13，1280×800，确认入夜提示，Tab 到 `#wolf-chat`，按 Escape。菜单先获得焦点。保持菜单打开，不按准备，等后台的输入框被移除、出现“选 2 号”，再按 Escape。三端都从 `INPUT → SECTION.menu → BODY`，未聚焦到有效控件。360×720 相同。在 1280px 改成 Tab 到“关闭”，按住回车关闭，再重复、松键也相同。底层投影仍是 `NIGHT`，仅靠阶段名变化无法覆盖 |
| 猎人遗言到时 | 种子 2，1280×800，天亮确认后遗言框 `#speech` 获焦。按 Escape 打开菜单，等遗言过时、出现“开枪带走 2 号”，按 Escape。三端均从 `TEXTAREA → SECTION.menu → BODY` |
| 菜单本身的控件消失 | 种子 13，新用户，狼聊时同样打开菜单。Tab 到“知道了，不再提示”，回车。菜单仍在，160ms 后三端的活动元素都为 `BODY`。再 Tab 一次才回到菜单按钮。此时关闭仍能回到原狼聊框 |
| 有效触发点对照 | 相同狼聊框，切换前按 Escape 关闭，三端均回到该框。改用常驻“菜单（ESC）”按钮打开，跨到投票后再关闭，三端均回到该按钮。共 6/6 通过 |

跨操作关闭后 220ms、550ms 两次采样均为 `document.hasFocus() === true`、`document.activeElement === document.body`、`:focus-visible === false`、`outline-style: none`。原输入框数量为 0，新操作可见。以 1280px 的狼投为例，继续按 Tab，Chrome 7 次、Firefox 6 次、WebKit 1 次后到“选 2 号”。键盘用户需要在倒计时内重新定位。以上 21 例从开菜单至检验结束均未记录动作响应，也未观察到替玩家选人。

**正常狼聊时限复核。** 所有变异恢复并重建后，`node --import tsx "$t\full.cjs" full chromium wolf-Dismiss,wolf` 退出 1，`OUTPUT 0 / 2`。Chrome 使用狼聊 100 秒、投票 20 秒，继续用短播报、准备门槛与开票延迟置零。菜单保持打开 100929ms 后出现“选 2 号”，此时仍是菜单容器获焦。按 Escape，220ms、550ms 均为 `BODY`。“不再提示”一路在 160ms 和 760ms 都是 `BODY`，菜单仍在。两局监测期间 `requests: []`、`actions: []`，确认丢焦独立于请求提交。

**归因与范围。** `src/client/App.tsx:175–184,298–305` 允许从任一活动控件按 Escape 进入菜单，通过常驻按钮进入时则显式聚焦按钮。`components/GameMenu.tsx:39–54` 关闭只在原节点仍连接时调用 `previous.focus()`，没有失败回退。`GameFooter.tsx:85–93,197` 与 `NightAction.tsx:95,127–154,227` 会随操作切换替换输入框。另一路在 `OnboardingHints.tsx:34,58–63` 直接移除有焦点的按钮，`GameMenu.tsx:56–88` 只在后续按 Tab 时重新接管。与 `9ba1c6a` 比较，菜单、引导和夜间操作组件未改。仅撤销本轮捕获拦截的 M01-6 也在两条限时路径复现。未将此缺口归因为 C-358 修复。

**验收要求。** PRD NFR-6、F30、A11Y-5 和 RFC-012 §4、AC-26 要求焦点可见，模态层活动时留在最上层，关闭后回有效触发点或当前操作。建议参考 `components/ResultModal.tsx:6–24` 的做法。原控件仍有效时保留原位，已卸载、禁用或聚焦失败时，在可操作区域落到新操作或常驻菜单按钮。有更上层对话框时不抢焦点。“不再提示”移除按钮后就让菜单里的有效控件接手。保留已有时限和防连发规则。

`tests/client/game-menu.test.tsx:44–108` 用持续存在的打开按钮，`tests/e2e/game-layout.ts:160–186` 主动聚焦该按钮，`tests/e2e/menu-interactions.ts:10–24` 关闭时遗言仍有效。这些检查全绿也能漏掉上述情况。补“原控件消失”和“菜单内控件消失”两组断言，分别检查实际活动元素、焦点指示、重复键零请求和重新按键才能行动。已有两项对照均应保留。

### 范围和隔离

独立评审会话，未参与实现、未见实现对话。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，`codex/rfc-012-stage-and-focus`，`git rev-parse HEAD` 为 `5fd41fb5c3593c7bee4b512b491ae8f9fef2ff12`。初始 `git status --short --branch --untracked-files=all` 仅分支行。无已暂存、未暂存、删除或未跟踪内容需要叠加。索引 §2 为 `Implemented`，§3 与 RFC 抬头均只依赖 `011`（`Reviewed`）。按 `AGENTS.md`、工作流阶段 8、独立评审说明及 `review-rfc` 复核完整 29 条 AC，重点为 §8.31 和上轮 C-358、N1。

- `git diff --stat 185710f 5fd41fb` 给出 `12 files changed, 638 insertions(+), 52 deletions(-)`。逐项符合 §8.31 的文件清单。生产改动限 `src/client/use-dialog-input.ts` 和 `src/client/components/SpeechInput.tsx`。另有 `tests/client/action-keys.test.tsx`、五份浏览器测试和四份文档。`git diff --check HEAD^ HEAD` 退出 0。自上轮目标 `9ba1c6a` 起另有 `897f760` 的 032 界面、布局与测试和 `185710f` 的 037 记录。跨轮差异合计 27 个文件，1630 增、170 删。联查主舞台、菜单、夜间与日间输入、术语、结果、服务端动作及投影。
- 从原件 `git worktree add --detach "$w" 5fd41fb5c3593c7bee4b512b491ae8f9fef2ff12`，`git worktree list --porcelain` 核实同一 HEAD。`$w` 为 `C:\Users\10713\AppData\Local\Temp\howl-012-r15-9ad4f1`。`$t` 为同级 `howl-012-r15-data-9ad4f1`，存本次独占的临时命令、清单、摘要和原始结果。按排序后的 `git ls-files -z` 逐文件核实原始字节，路径与 SHA-256 清单的 `JSON.stringify` 摘要均为 `f792c873cff390da32170727f514ccbf6469b3f28830594727df238d718a4136`。无补丁、密钥、旧构建或私人记录叠加。所有构建、测试和变异均在副本串行执行。
- Node 22.24.0，pnpm 10.33.0，Python 3.12.16，FFmpeg 与 ffprobe 9.0.2。`pnpm install --frozen-lockfile` 退出 0，`reused 281`，`Done in 9.1s`。`HOWL_FAKE_AI=1`，`E2E_PORT=49120`，`PERF_PORT=49121`。独立 Playwright 取本机 Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2。以下为脱敏关键输出，命令省略日志重定向。

### 仓库检查

下列定向命令基线及全部恢复后均退出 0，首条两次均为 `Test Files 9 passed (9)`、`Tests 102 passed (102)`（7.85s、17.50s）。第二条为 `16 passed (45.3s)` 和 `16 passed (1.0m)`。

~~~powershell
pnpm exec vitest run --maxWorkers=2 --project client --project unit tests/client/action-keys.test.tsx tests/client/last-words.test.tsx tests/client/components.test.tsx tests/client/app.test.tsx tests/client/a11y.test.tsx tests/client/result-batches.test.tsx tests/client/status-handoff.test.tsx tests/client/turn-status.test.tsx tests/security/no-hardcoded-terms.test.ts
pnpm test:e2e tests/e2e/game.spec.ts tests/e2e/browsers.spec.ts --grep '选择目标的按键|换行移焦|回到狼聊|Tab 能到投票按钮|玩家是猎人|对比度|长按回车或空格移焦'
~~~

| 命令 | 基线退出码和输出 | 全部变异恢复后 |
|---|---|---|
| `pnpm typecheck` | 0，`tsc -p tsconfig.json --noEmit`、server、client 均无诊断 | 0，同左 |
| `pnpm lint` | 0，`eslint .` 无诊断 | 0，同左 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同左 |
| `pnpm test` | 0，`Test Files 167 passed (167)`、`Tests 1619 passed (1619)`，79.92s。第二组 `Test Files 9 passed (9)`、`Tests 70 passed (70)`，95.32s | 先退出 1，原配置复跑 0，167 文件 1619 通过（111.70s），9 文件 70 通过（129.05s） |
| `node -p "JSON.stringify(require('./coverage/coverage-summary.json').total)"` | 0，引擎行 1129/1165（96.9%），分支 890/996（89.35%），函数 288/292（98.63%），语句 1247/1300（95.92%） | 0，四项分子、分母、比例均相同 |
| `pnpm build` | 0，`198 modules transformed.`、`built in 289ms`，`92 modules transformed.`、`built in 118ms`。`App-Dxc_LAxB.js 214.33 kB` | 0，模块数和 App 文件名、大小一致，`built in 1.11s`、`built in 138ms` |
| `pnpm test:perf` | 0，`3 passed (5.0s)` | 0，`3 passed (4.8s)` |
| `pnpm test:e2e` | 0，`Running 69 tests using 1 worker`、`69 passed (6.6m)` | 0，`69 passed (6.6m)`，`1 worker` |
| `pnpm selfplay --games=3 --seed=2 --out="$t\first-games"` | 0，`跑完 3 局：成 3 / 败 0`，狼人 66.7%，平均 153.0 事件 | 目录改为 `"$t\final-games"`，0，同为 3 成 0 败、66.7%、153.0 |
| `node scripts/verify-skills.mjs` | 0，`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` | 0，同左 |
| `node scripts/trace-check.mjs .` | 0，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。14 项跨 RFC 拆分和 F45 未分配 | 0，同左 |

**重试记录。** 恢复后的第一次 `pnpm test` 退出 1，`Test Files 1 failed | 166 passed (167)`、`Tests 1 failed | 1618 passed (1619)`，135.18s，未进入第二组。唯一失败是 `tests/server/selfplay.test.ts:331` 的 C-186。`30 局的堆增长在合理范围内 5861ms`，`Error: Test timed out in 5000ms.`。

再核两份清单均与基线相同。`pnpm exec vitest run --project unit tests/server/selfplay.test.ts -t '30 局的堆增长在合理范围内'` 退出 1，`1 failed | 18 skipped (19)`，5140ms，同样超时。两次均未报告 96 MiB 堆增量超限。

未改源码、超时或并行参数，随后的 `pnpm test` 完整执行成功，见表中复跑耗时。`9ba1c6a..5fd41fb` 未改这条测试、自对局实现、Vitest 配置或包脚本。仅凭这些结果无法归因于本轮前端改动或某个后台进程。建议单独跟踪 30 局运行耗时，保留内存约束。

`pnpm test:e2e --list` 与 `pnpm test:e2e:all --list` 均退出 0，`Total: 69 tests in 9 files`。`pnpm test:e2e --project=webkit --list` 为 0，`Total: 12 tests in 1 file`。用 TypeScript 解析 `4be34b7` 的七份 spec，按项目展开，规范化路径、行列及 `@对比度` 标记后核对标题和顺序。`node "$t\compare.cjs" first final` 退出 0，`4be34b7 extracted 34 retained 34 missing []`，`first passed 69 miss [] 8 tasks 8 68.700 new 9 12.212`，`final passed 69 miss [] 8 tasks 8 76.100 new 9 11.558`。这两次实跑包括 Chrome 45、Firefox 12、WebKit 12。§8.31 的 55.3 秒和 8.38 秒为当次耗时，本机八项原用例合计 68.700 秒和 76.100 秒，九项新增用例合计 12.212 秒和 11.558 秒。以仓库性能断言作为门槛。

### C-358 双向核验与第十四轮 N1

**方法。** `src/client/use-dialog-input.ts:4–18,30–33` 将按钮上的连发和选字拦在原生点击前，单行文本表单只拦会隐式提交的重复回车。`SpeechInput.tsx:66–73,100–106` 同时处理单独挂载、换行和输入法。仓库 `tests/e2e/action-keys.ts:7–53` 由引擎构造合法局面并用 `project` 取本人视图，动作端点为替身，能验界面和请求体。用 `game-keyboard.ts:51–95`、`game.spec.ts:332–384` 及本轮独立实局核对实际写入。

本轮临时脚本 `node --import tsx "$t\real.cjs" <模式> <浏览器> <场景>` 启动本地脚本 AI 服务。使用种子 2（猎人）和 13（其余），短播报，狼聊、狼投各 3500ms，准备门槛及开票延迟置零，遗言 30000ms。未替换请求或响应。1280×800 做选人，360×720 做自曝和狼聊，另跑窄屏选人。以实际 Tab、`keyboard.down` 连按和 `keyboard.up` 控制一次长按。选人后按住约 410ms，Tab 移到确认，松手前再次按下以产生 `repeat=true`。逐次记录焦点、原生点击、请求、200 响应、请求的 `expectedVersion` 和其后的新增事件。

| 路径 | 待审版 | M01 仅撤下共用捕获拦截后 |
|---|---|---|
| 主动发完遗言，回车选中“开枪带走 9 号”，再 Tab | 三端选中、移焦、连发、松键均 0 请求。取消再选，独立回车才有一次确认。三端均是版本 63 后 `64 HUNTER_SHOOT(1→9)` | 三端移焦仍为 0，重复回车即触发原生确认，松键前已提交。均为 200 和同一事件序号、主体及目标 |
| 主动发言后按住回车选“投 9 号”，再 Tab | 三端连发及松键均未确认。在确认上主动按空格并重复仍 0，抬起才有 1 次。均是版本 66 后 `67 VOTE_CAST(1→9)` | 三端回车尚未松手已有确认点击和请求，均为 200、66→67 |
| 发言框输入“先不公开”，Shift+回车，先松 Shift，Tab 到自曝 | 三端均保留换行和草稿，不展开确认。松手重按才展开，移到确认并重复仍不提交。独立确认后只有一次。Chrome、Firefox 版本 59 后 `60 SELF_EXPOSE(1)` 和 `61 PLAYER_DIED(1)`，WebKit 为 60→61、62 | 三端同一回车连发就会展开，再 Tab、再次重复便自曝。均在松手前产生一次请求，200、59→60、61 |
| 狼聊保留两个连续空格，点击提示，按住回车，再 Tab 回到狼聊框 | 三端均保留 `先等等  再讨论`，松键后另按才清空，版本 5 后 `6 WOLF_CHAT_POSTED(1)`，正文精确匹配 1 条 | 三端重复回车提前触发“说”，实收 200 和同一事件 |

表中待审版对应基线。每次主动确认均只计 1 次请求、1 个相符动作事件。另查选中后空格按住、Tab、重复、空格抬起，按住回车时在确认按钮上按下鼠标再拖离松开，小键盘回车和不产生连发的对照。WebKit 若未因指针聚焦会再 Tab 到按钮。M01 的 Chrome 窄屏猎人和投票均重现，已有选择时重复空格到抬起才发出。拖离后回车连发可开枪。自曝从直接长按入口、预先展开后从编辑框 Tab 或鼠标移焦都可提前触发。不发重复键的对照均等再次主动操作才提交。此处每次只撤一行，未替换成历史版本。

- 首轮 `suite chromium shoot,vote,expose,chat,contrast,night,focus-control,focus,focus-button` 退出 1，`OUTPUT 8 / 9`。`suite firefox,webkit shoot,vote,expose,chat,focus-control,focus,focus-button` 退出 1，`OUTPUT 12 / 14`。失败的三项均为 B1 跨操作还焦点断言。核心动作 12/12 通过，B1 另用纯键盘重做。
- M01-1 至 3 的仓库定向结果见下表。猎人实局 `按住选号的回车不能确认` 得 1，投票实局在重复后已找不到确认按钮，停于 `game-keyboard.ts:73`。后者未走到第 76 行请求断言。
- M01-4 `legacy chromium,firefox,webkit shoot,vote,expose,chat` 和 M01-5 `legacy chromium shoot-space,vote-space,shoot-drag,expose-drag,expose-start,expose-opened,shoot-control,vote-control,expose-control,chat-control,shoot-narrow,vote-narrow` 分别退出 0，均为 `OUTPUT 12 / 12 failed []`。这里使用反向预期，要求发生旧错、对照维持正常。
- M01-6 `node --import tsx "$t\focused.cjs" check chromium wolf,hunter` 退出 1，`OUTPUT 0 / 2`，均为 `menu closed to body`。
- 恢复并重建后，`suite chromium,firefox,webkit shoot,vote,expose,chat` 退出 0，`OUTPUT 12 / 12 failed []`。新按键前仍全为 0 请求，主动操作后各 1 次 200。开枪、投票和狼聊均对应上表序号，自曝三端均为 59→60、61。
- `suite chromium shoot-narrow,vote-narrow,shoot-space,vote-space,shoot-drag,expose-drag,expose-start,expose-opened,shoot-control,vote-control,expose-control,chat-control,contrast,night` 退出 0，`OUTPUT 14 / 14 failed []`。
- `node --import tsx "$t\control.cjs" suite chromium shoot-early,vote-early,expose-early,expose-away` 退出 0，`OUTPUT 4 / 4 failed []`。选人后先松键再 Tab、自曝展开后先松键再移焦均无提前确认，另按后各提交一次。移出自曝确认目标再松手全程 0 请求。这些对照与反向复现共同支持关闭 C-358。

**N1。** `tests/e2e/game-layout.ts:284–376` 按实际文字矩形、中心命中和逐层合成底色检查样本。独立 Chrome 探针逐文字节点取矩形中心、用 `elementFromPoint` 排除遮挡，对可测实色层计算前景与背景。白天主界面命中 110 段，夜间 98 段。白天讨论区正文 3 段、座号 6 段、时间 3 段，最低比值依次为 13.148、4.912、5.927。主桌九席状态最低 5.927，菜单九席最低 5.822，八个术语和展开的解释最低 4.912、15.027。白天顶栏 dt、dd 最低 6.774、15.027，夜间 8.723、14.003。未将非实色背景、不可见文字或屏幕外内容算作通过样本。

M13 重做第十四轮反例。静态 `16 passed`，浏览器白天 `Expected: >= 4.5`、`Received: 1`，夜间仍过。另跑 `badcontrast chromium contrast` 退出 1，原座号 RGB 188、47、103 变成与底色相同的 247、237、244，实测 1∶1。M14、M15 还检出零个可见正文和时间的额外透明度。复原后 `contrast` 与 `night` 均通过，前述两组主界面样本数、各类文字最低比值均与初测一致。

### 单点变异与恢复

仅在副本，`node "$t\mut.cjs"` 退出 0。表中每处注入前核实目标提交、真实路径、匹配恰一次、现有 SHA-256 和独立备份。注入后读回字节，执行子命令，最后检查修改后摘要、备份摘要，再从备份写回并重算。表中摘要按“原值 → 注入值”给前 12 位，每行 `RESTORED` 都与该行原值相同。全套以及 M29 纠错重跑后，原件和副本的 731 份受跟踪文件均 `diff 0 []`。未在原件做探针。

`V x` 表示 `pnpm exec vitest run --project client tests/client/x.test.tsx`，M29 使用 `.test.ts`。`U x` 为 `pnpm exec vitest run --project unit tests/x.test.ts`。后面给出 `-t` 时仅判命中用例，其他跳过项不算实跑。`B` 和 `G` 分别表示 `pnpm test:e2e tests/e2e/browsers.spec.ts` 和 `pnpm test:e2e tests/e2e/game.spec.ts` 加所列 `--grep`，除 `B三端` 外均指定 `--project=chromium`。动作和对比度独立实局见上一节。失败数指该命令输出的 `failed`。

| 探针 | 目标与摘要 | 定向命令、退出码和结果 | 预期约束及实测现象 |
|---|---|---|---|
| M01 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 5ff70bbd0176` | `V action-keys` 1，3 failed，1 passed<br>`B三端 --grep '选择目标的按键\|换行移焦\|回到狼聊'` 1，9 failed<br>`G --grep 'Tab 能到投票按钮\|玩家是猎人'` 1，2 failed | 撤去共用捕获阶段的按键保护。按钮可重复激活、狼聊草稿提前发出。三条浏览器路径各三端，另两条整局路径。详见双向复核 |
| M02 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 55ee08b2d11b` | `V action-keys` 1，2 failed，2 passed<br>`B --grep '选择目标的按键'` 1，1 failed | 只认回车。松开空格后确认点击计数由 0 变 1 |
| M03 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → af05f39e80ea` | `B --grep '选择目标的按键'` 1，1 failed | 放过确认目标按钮的连发。按住选号的回车不能确认，实际 1 次 |
| M04 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 8d302e07b179` | `B --grep '换行移焦'` 1，1 failed | 放过自曝区的连发。未主动展开时已多出 1 个确认控件 |
| M05 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 40beafeb08e0` | `V action-keys` 1，1 failed，3 passed<br>`B --grep '回到狼聊'` 1，1 failed | 颠倒单行文字输入的表单关联判断。狼聊草稿从“还在想  呢”变为空 |
| M06 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 7677448ad7d4` | `V action-keys` 1，3 failed，1 passed | 去掉 isComposing。编辑中按钮默认动作未取消 |
| M07 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 9c26f7b5d4af` | `V action-keys` 1，3 failed，1 passed | 去掉 keyCode 229。旧式合成输入信号失效 |
| M08 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 08506d7d7dc0` | `V action-keys` 1，2 failed，2 passed | 捕获仅取消默认，不阻止传播。后续处理器仍被调 3 次 |
| M09 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 8182bcaf0152` | `V action-keys` 1，3 failed，1 passed | 按钮连首次按键也阻止。正常操作被拦 |
| M10 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 9def439ce16c` | `V action-keys` 1，1 failed，3 passed | 将重复的多行编辑按键也拦截。应放行的输入被取消 |
| M11 | `SpeechInput.tsx`<br>`504caeecea9c → fbee6be9f6f1` | `V action-keys` 1，1 failed，3 passed | 删除独立发言表单的本地防护。未使用牌桌钩子时默认动作仍可触发 |
| M12 | `SpeechInput.tsx`<br>`504caeecea9c → 762117a2773a` | `V last-words -t '换行、松 Shift'` 1，2 failed | 重复回车直接提交草稿。两条换行用例的空动作列表出现提交 |
| M13 | `styles/game.css`<br>`9754d68c71c8 → 21ebc1e863fc` | `V a11y` 0，16 passed<br>`G --grep '对比度'` 1，1 failed，1 passed | 把座号颜色改成讨论行底色。静态仍绿，浏览器要求 ≥ 4.5，实际 1。另有独立测量 |
| M14 | `styles/game.css`<br>`9754d68c71c8 → 81e6ab5fd428` | `G --grep '对比度'` 1，1 failed，1 passed | 隐藏正文。.feed__text 可见文字不足，实际 0 |
| M15 | `styles/game.css`<br>`9754d68c71c8 → c72c285a6102` | `G --grep '对比度'` 1，1 failed，1 passed | 把讨论时间透明度改为 0.5。文字存在额外的透明度 feed__when |
| M16 | `App.tsx`<br>`b7530a37f5ac → e342eb29b42c` | `V turn-status -t '补听 5 号'` 1，1 failed | 播报文本不取舞台通知。误报轮到本人，缺少 5 号播报中 |
| M17 | `App.tsx`<br>`b7530a37f5ac → 647504190188` | `V result-batches -t '已开的阻塞层'` 1，1 failed | turnBlocked 只看语音。未上报 blocked |
| M18 | `StatusBar.tsx`<br>`9f707e3a4690 → 5c4f4f7d67c3` | `V status-handoff` 1，6 failed，3 passed | 竞选未结束先说无警长。错误出现“本局无警长” |
| M19 | `board-presentation.ts`<br>`2f3787f4b040 → 5d6abd3875ee` | `V turn-status -t '补听 5 号'` 1，1 failed | 把说话者改成本人。播报席位为 1，预期 5 |
| M20 | `ResultModal.tsx`<br>`06409a78a01a → bc6c1cb2c7da` | `V result-batches -t '同一入夜重渲染'` 1，1 failed | 入夜自动关闭提早 1ms。1999ms 已调用关闭 |
| M21 | `GameMenu.tsx`<br>`d1257c029daa → 24221f076337` | `V game-menu` 1，2 failed，1 passed | 去掉菜单打开时聚焦。停在按钮，预期为菜单容器 |
| M22 | `App.tsx`<br>`b7530a37f5ac → 07bfe6460e66` | `V app -t '前三次连续降级'` 1，1 failed | 隐去连续降级通知。缺少 status |
| M23 | `TermHint.tsx`<br>`10eaa6f283ff → 156842fc35b0` | `V components` 1，2 failed，17 passed<br>`B --grep '八个术语'` 1，1 failed | 只保留词头与冒号。实际“刀：”，缺少“狼人夜间击杀” |
| M24 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → 559a6725f72c` | `B --grep '记事板换行后'` 1，1 failed | 连发时放过任意编辑框。记事板关闭后遗言多出一个空格 |
| M25 | `use-dialog-input.ts`<br>`aa2cf12ee5f2 → d86e1e4e2aca` | `V last-words` 1，1 failed，18 passed | 放过重复 Escape。本应阻止的默认动作仍可触发 |
| M26 | `OnboardingHints.tsx`<br>`7b0c4dcc8fb5 → 033f4c79c9ad` | `U security/no-hardcoded-terms` 1，1 failed，2 passed | 引导里直接写术语字符串。扫描命中 1 条，预期空 |
| M27 | `SpeechInput.tsx`<br>`504caeecea9c → 2520010dc7ce` | `V result-batches -t '提示独立于输入值'` 1，2 failed | 提示写入发言初值。发言和遗言均未得到空串 |
| M28 | `OnboardingHints.tsx`<br>`7b0c4dcc8fb5 → c404b446edef` | `V components -t '关闭后写入本地标记'` 1，1 failed | 本地关闭标记写 0。预期 1 |
| M29 | `game-state.ts`<br>`66fcf5bc7f50 → ea265d17b69a` | `V game-state -t '第二天开始'` 1，1 failed（纠正后） | 不按本日开始截断发言事件。第二天已有 [1, 2, 3]，预期空 |
| M30 | `styles/layout.css`<br>`8c9284335821 → 5f4ae13216ce` | `G --grep '360px 视口没有横向滚动'` 1，1 failed | 给主区设 1200px 最小宽度。360px 页面宽差 848px |
| M31 | `styles/layout.css`<br>`8c9284335821 → b0f0f14a4beb` | `G --grep '1100×800 桌面布局'` 1，1 failed | 桌面布局改成单列。预期两列，实际 1 |
| M32 | `styles/layout.css`<br>`8c9284335821 → fbb5d996a909` | `G --grep '手机视口下输入区不遮挡状态条'` 1，1 failed | 把底栏固定到顶部。实际重叠 75.4375px |
| M33 | `styles/global.css`<br>`239df6a2de9a → ec4ed0ddcbfa` | `V a11y -t '焦点\|outline'` 1，2 failed，1 passed | 去掉全局焦点轮廓。无替代的 outline 清除及宽度断言失败 |
| M34 | `StatusBar.tsx`<br>`9f707e3a4690 → 43301eeed947` | `V components -t '倒计时用'` 1，1 failed | 计时改为 polite。预期 off |
| M35 | `server/game-loop.ts`<br>`55b93a00c65e → 2117a24c02b5` | `U server/game-loop -t '重复 POST'` 1，1 failed | 重复启动谎报新开。预期 HTTP 200，实际 202 |
| M36 | `server/orchestrator.ts`<br>`82538b362a1c → 39b2490b0a45` | `U server/channels -t '路由写入后编排层跳过'` 1，1 failed | 去掉已行动判断。阶段 DAY_VOTE 再写 SPEECH，被 PHASE_MISMATCH 拒绝 |
| M37 | `server/config/phase-timers.ts`<br>`407a05418e13 → cc1fec2a53a0` | `U server/phase-timer -t '第一夜从\|默认值全部'` 1，2 failed | 狼聊默认时限改 90 秒。预期 100 秒及 100000ms |
| M38 | `GalgameStage.tsx`<br>`9b6c6fa265d5 → 0489dce7fbc7` | `V voice-stage -t '点击/Enter/空格'` 1，1 failed | 去掉空格推进播报。上一句未消失 |
| M39 | `GameFooter.tsx`<br>`c6726765cfcc → 809e178b1b3c` | `V wolf-chat -t 'scripted'` 1，1 failed | 脚本局也等 30 秒准备。缺少“准备完成（5 秒后可点）” |
| M40 | `GameFooter.tsx`<br>`c6726765cfcc → 100e401b0bb0` | `V wolf-vote -t '改选'` 1，1 failed | 狼票确认标为 false。提交对象不含预期的 confirmed:true |
| M41 | `SheriffPanel.tsx`<br>`31cc0ff45ad8 → 494ce7b6d997` | `V sheriff -t '点「上警」'` 1，1 failed | 上警传 false。报名对象不含预期的 run:true |
| M42 | `GameFooter.tsx`<br>`c6726765cfcc → 8c1f1d452e6d` | `V last-words -t '死者轮到自己'` 1，1 failed | 不显示死者自己的遗言框。找不到“遗言” |
| M43 | `use-game-session.ts`<br>`e4eccd620683 → 9b79ae02be40` | `V settlement -t '刷新入口在'` 1，1 failed | 刷新宽限改 2999ms。应为 null 时已有按钮 |
| M44 | `VoteInput.tsx`<br>`63175f808ba4 → 6b2e1e415d3e` | `V playtest-ui -t '显示已投给谁'` 1，1 failed | 去掉已投目标。缺少“你已投给 3 号，投票已锁定，不可更改。” |

M29 首次过滤误写 `tests/client/game-state.test.tsx`，退出 1，`No test files found, exiting with code 1`，该次没有可判定断言。先恢复，再用 `node "$t\tracking.cjs" M29`（退出 0）重做同一变异和 `.ts` 过滤，`Tests 1 failed | 11 skipped (12)`，上表列重做结果。两次注入与恢复都经摘要验证。

### 验收逐项复核

按 `RFCs/RFC-012-game-ui-onboarding-and-responsive.md:119–147` 和 `TEST-STRATEGY.md:461–491`。下表路径以 `tests/` 为根，省略扩展名及组件、单元测试的 `.test`。每行说明退化时哪条断言会变红，M 编号对应下方单处变异。

| AC | 检查与证据 |
|---|---|
| 1 | `client/status-handoff:16–50` 要求首夜尚未产生、竞选中、当选座号与 1.5 票、移交、撕徽、流选、模型名。M18。`e2e/status.spec:73–136` 在两档视口核对各行文字未被裁切和遮挡、计时和离线标记。模型名为受控输入 |
| 2 | `client/components:86,266` 查指针移入、聚焦、点击与描述关系。`e2e/menu-interactions:107–189` 对照八个词头和完整解释，逐字核对命中，切换只留一条释义。M23 |
| 3 | `security/no-hardcoded-terms:34–80` 拦截独立术语字符串和 JSX 文本，`client/a11y:451` 要求词头齐全。M26。扫描器没有对任意长句分词 |
| 4 | `client/result-batches:110–124` 核对普通发言与遗言的初值为空、提示为独立节点、描述正确。M27 |
| 5 | `client/components:111` 要求关闭后本地值为 1，重挂载后提示消失。M28 |
| 6 | `client/turn-status:155–236` 核查主桌和菜单仅 5 号播报，本人等待，结束才轮到本人。M19。`e2e/result-batches.spec:56–77` 要求已发言的出局席位仍有出局文字 |
| 7 | `client/game-state:52–92,137,168` 验发言起点、跳过死者、跨天清空及 PK 并列者。`client/sheriff:270,300,452` 约束竞选顺序和定序。M29 |
| 8 | `e2e/game-layout:5–16` 在牌桌挂载后断言 360px 整页宽差不大于 0。M30。`e2e/game.spec:200` 进入发言与投票再查 |
| 9 | `e2e/status.spec:40–70,138–163` 和 `e2e/game-layout:18–152` 检查 360、1023、1024、1100、1280px 断点、九席头像和名字、手机条高不超过 72px、身份、记录及菜单里的九个具名禁用按钮。M31 |
| 10 | `e2e/game-layout:188–251` 检查 390×700 发言框与状态、计时及底栏的矩形交叠和中心命中。M32 |
| 11 | `client/components:70` 通过键盘选座。`client/action-keys:28–82` 查首次按下、重复、合成输入、独立表单和辅助点击。`e2e/action-keys:74–199` 检查原生点击、请求和目标，`e2e/game-keyboard:28–144` 真实 Tab、回车发言、选票和回执。另见 C-358 双向实测 |
| 12 | `client/a11y:62,76` 拒绝没有替代方案的 outline 清除。`e2e/game-layout:260–282` 要求实际 Tab 后有正宽度外框。M33。焦点自身丢失的情形见 B1 |
| 13 | `client/a11y:142–269` 检查昼夜正文、次要文字与角色用色在三种背景上均 ≥ 4.5∶1。`e2e/game-layout:284–376` 另测可见文字与实际合成底色。M13–15 和独立对比度抽样见下 |
| 14 | `client/components:22,39,55,225` 要求存活、计时、三种席位状态和身份文字。`client/key-result:216` 核实阵营文字。`client/last-words:320,330` 核实遗言和出局。M34 |
| 15 | `client/app:66,79`、`client/a11y:411` 核对本人、阶段和轮次。`client/turn-status:206–236` 查补听者、下个动作、切换公告与计时变化时零重复。M16、M34。只验证自动部分，M-3 未验证 |
| 16 | `server/game-loop:52,170–216` 检查 /play 后整局 finished、序号连续且二次启动不再另开。M35。`server/release-and-entry:217` 验玩家为 2 号时真实路由和投影一致 |
| 17 | `server/channels:758,968–975` 查路由先写之后本人发言恰一次、没有 REJECTED。`server/game-loop:173` 核对整局无拒绝事件。M36 |
| 18 | `server/phase-timer:22–108,127,151–310` 验 21 个限时、6 个自动阶段和 100/20/120 秒默认值及覆盖。`server/speech:115,205` 和 `server/turn-gate:267` 对照主视图和 /timer 起点及过期 410。M37 |
| 19 | `client/turn-status:239,253,299` 和 `client/result-batches:74–105` 检查阻塞、5 秒续报和解除才 ready。M17。`server/turn-gate:18–95,136,216` 要求阻塞时不读输入、暂停续计、失联释放及刷新不重计 |
| 20 | `server/voice-gate:10–46`、`server/voice-wait-placement:12`、`server/voice-visibility:13–37` 核实放行、心跳与可见性。`client/voice-stage:85,156,194–315,477` 验按键、自动推进、队列空、失败回退。M38。`e2e/voice.spec:67,181,208` 和 `voice-tts.spec:55` 覆盖等待、快进、合法自曝和替身合成 |
| 21 | `client/wolf-chat:13,58,89,114,151` 查 30 秒与 5 秒门槛、多条、空稿、只计当夜。M39。`server/wolf-chat-room:68,90` 核对超时推进及队友投影，`server/strengthen:453` 要求空消息 400 且不准备 |
| 22 | `client/wolf-vote:49,59,87,151,252` 查改选、确认、锁定与实时票型。M40。`engine/wolf-vote:96,322,375,425` 只计确认票且禁止重投弃权。`server/wolf-chat-room:265,328,403` 检查超时保留选择 |
| 23 | `client/sheriff:92–270,300–452,480–549` 和 `server/sheriff-integration:226,420,466` 约束报名、退水、投票、PK、移交和撕徽、定序、归票及半票折算。M41 |
| 24 | `engine/last-words:145,171,207,252,311,328` 查首夜依序、放逐及先遗言后开枪。`server/last-words:173,234,317` 验本人资格与提前查看限制。`client/last-words:119–355` 与 `e2e/menu-interactions:6–105` 核对空稿、已有草稿、跳过与发表次数。M11、M12、M42 |
| 25 | `client/key-result:72–248`、`client/result-batches:33–107,125–172` 和 `server/visible-results:5` 区分公开与私有、结果顺序、按键、1999/2000 毫秒。`e2e/game.spec:332–384` 与 `e2e/dialog-gestures:21–120` 检查焦点、连击和触摸不穿透。M17、M20 |
| 26 | `client/game-menu:44,67,96` 和 `e2e/game-layout:153–186` 验起始焦点、双向循环和归还。`client/playtest-ui:348` 检查设置。`e2e/menu-interactions:6–49` 覆盖三种关闭方式及记事板跨层保护。M21、M24、M25。**失败**，动态移除节点见 B1 |
| 27 | `server/playtest-regressions:122` 要求永不返回的决定在截止时由合法默认动作结算。`client/settlement:58,74` 检查归零与 2999/3000 毫秒刷新入口。M43 |
| 28 | `client/app:174,209,231`、`client/use-stream:158`、`server/orchestrator-streaming:273` 约束单条降级、连续前两次无警告、第三次才有一条全局提示和刷新后保留标记。M22 |
| 29 | `shared/domain:45`、`shared/actions:41`、`shared/events:143` 核实 27 阶段、18 动作、39 事件。`client/playtest-ui:15,143,170,202,243,304,348`、`server/ai-mode:33,67`、`e2e/game.spec:114–199` 约束模式、开局占位、改选与回执、滚动、标签、自动推进。M44 和 C-358 |

### 五维判断和交接

| 维度 | 结论 | 依据及建议 |
|---|---|---|
| RFC 一致性 | FAIL | §8.31 的二次确认与对比度目标达到。B1 不满足 §4、AC-26 的焦点约束。补动态移除节点的两条路径和有效入口对照 |
| RULES | NEEDS WORK | `GameMenu.tsx:39–88` 的焦点管理遗漏 A11Y-5 所需的有效回退。按 TEST-1 补相应断言。TEST-5 的全量命令曾超时，原参数复跑通过。引擎、事件和资格判定均未变更，未发现绕过 ARCH-1 或命中 §6 未定分支后继续结算的情形 |
| 安全与可见性 | PASS（变更范围） | `use-dialog-input.ts:4–18,30–33` 与 `SpeechInput.tsx:66–73` 不创建接口、拼接 HTML、记录草稿或新增授权路径。`tests/e2e/action-keys.ts:7–53` 只给一号玩家的投影。游戏、语音和日志中身份、死因、狼聊可见性及复盘 `reason` 来源未改变，保留 FR-9、SEC-1、5、8 与 AI-5。继续用本人投影和结构化字段作断言 |
| 性能 | PASS（变更范围） | 复用既有捕获监听，无新轮询、请求、缓存或集合增长。`tests/perf/first-paint.spec.ts:15–45` 检查入口拆分、客户端模型调用和五次冷启动中位数 ≤ 2 秒。两轮均通过，保留这三项和请求次数回归。C-186 超时另见前文。 |
| 可维护性 | NEEDS WORK | 共用保护与单独挂载的发言表单分别有反例约束。`GameMenu.tsx:39–54` 和 `ResultModal.tsx:6–24` 有两套不同的恢复逻辑。统一判断最上层弹窗、原节点有效性和默认焦点位置。可再给 `game-keyboard.ts:72–76` 补即时确认点击计数。M01-3 会先表现为元素消失，单看该条难以定位提前提交 |

**冲突与影响。** 按 `PRD > FEATURES > RULES > RFC > 计划` 核查。B1 依 NFR-6、F30、A11Y-5 解释 AC-26。有效的原控件优先，原控件已消失时须有可见且有效的去处，无需改变计时门槛。对照索引 C-118 和第二轮编号映射（本报告第 436 行），手机底栏按三段式布局避免遮挡，保留 `styles/layout.css:214–215` 现状，RFC 第 109 行旧 sticky 表述与后续第 276 行处理说明可在整理文档时统一。终局沿用 FR-53、F68 和 C-334。追溯 C-306–308、C-324–328、C-332–334、C-338–340、C-348 与 C-358，保留警长、播报、死者文字、阻塞结果与误触保护。无新产品裁决。索引 §3 的 016、021、022、025、032、033、035、036 直接依赖 012。未变更它们的契约或状态。§9.2 的旧响应由 035 跟进，未在本轮判定关闭。

**未验证。** `TEST-STRATEGY.md:491`、M-3 的 macOS VoiceOver 首夜至首票听感未做，AC-15 只确认自动化部分。M-6 真机软键盘、实体键盘长按速率、实体输入法、真实 Safari、真人听感、付费模型和云配音均未验证。浏览器键盘输入、合成输入法事件和脚本替身各自只覆盖所测路径。

**不适用。** PRD 将产品归为浏览器中的回合制游戏。本轮不含原生安装包、手柄、实时物理帧率预算、账号权限矩阵、数据库迁移、跨版本存档、离线同步或 SEO 变更。

**交接。** 本轮阻塞项为 B1，C-186 耗时跟踪和投票点击计数为非阻塞建议。写入前再次核对目标提交、原件状态和 731 份摘要。只在原件追加本轮评审，并更新索引 §2、§8.172 和变更历史。未改实现、测试、产品规格、固化技能或暂存区。

## Round 16 -- 2026-12-22

**Changes requested · Medium。** 第十五轮 C-373 的原入口消失后失焦已经通过双向验证。现有界面仍有两处阻塞。手机上展开身份卡时，播报可以盖住卡片内容和菜单。Firefox 从鼠标切到键盘后，跨回合关菜单可能看不到焦点。

### B1 · 播报时展开手机身份卡，整段技能和目标被挡，关菜单也回到了被遮住的位置（C-374，阻塞）

1. 360×720，`/?home=1&seed=13`，从首页选择离线演示，等第一条狼队讨论正在播。保持这句未结束，用 Tab 到顶栏“我的身份”，按 Enter。打开后只有窄窄一截标题和收起键露在舞台上方。普通玩家无法读到完整目标和技能。
2. 不收卡，继续用 Tab 到“菜单（ESC）”。此路径不干预滚动或焦点。按 Escape 打开菜单，再按 Escape 关闭，等 420ms。菜单键是 `activeElement`，有 CSS 焦点圈，实际被舞台遮住。用按钮矩形横纵各 10%、50%、90% 采样，九个点均未命中按钮。直接点击中心后对话框数量仍为 0。键盘能把焦点交到这个位置，却看不到目标按钮，也点不开。
3. 另开新页面重走首句，展开后按字测量。对每个非空白字取 Range，必要时先把它纵向滚进主区再查中心命中。三端目标 18/18 字、技能 11/11 字、队友信息全被 `.galgame-stage.voice-stage` 覆盖。保持同一个播报状态，在顶栏再次按 Enter 收卡，再执行步骤 2，三端均恢复 9/9 命中，实点后菜单数量 1。整个对照不需要提交任何玩家动作。

| 引擎 | 展开宽度和高度 | Tab 及关闭后菜单矩形（CSS 像素取整） | 展开与收起后的中心实点 |
|---|---|---|---|
| Chrome | 104×459 | (248,345) 104×36 | 命中舞台，没打开。收起后命中菜单，打开 |
| Firefox | 104×462 | (248,346) 104×36 | 同上 |
| WebKit | 104×459 | (241,345) 104×36 | 同上 |

**实跑范围。** p 的 `node --import tsx "$t\talk.cjs" talk chromium,firefox,webkit` 脚本退出 0，但两条 WebKit 场景未进入舞台，13 秒超时且实际调用 0 次，不能据此通过。改用与 `tests/e2e/voice.spec.ts:7–65` 同口径的受控合成器和 utterance，`node --import tsx "$t\talk2.cjs" talk2 chromium,firefox,webkit` 退出 0，三个浏览器各完成两条测量，**三条展开路径均失败，三条收起路径通过**。独立服务 49127，真实脚本局和页面，仅用替身让第一句保持播放，狼聊 100 秒。复核开始与结束均只播到第 1 条、speaking 为真，未见 /actions。Chrome 图像核对到身份文字和键盘菜单位置确实被盖住。

**原因、依据和回归建议。** `src/client/App.tsx:290–309` 把身份卡与菜单装进同一侧栏。`styles/phone-discussion.css:5–32` 把整栏缩至 6.5rem，让舞台占同一网格，只给未展开的菜单留上边距。`styles/idcard.css:5–8,141–151` 展开后只改 display，`styles/stage.css:27–41` 的舞台背景盖住了实际内容。`git blame` 显示该布局来自 897f760，本次 HEAD 并未改这段 CSS。按 FR-14、FR-18、FR-54，F24、F30、F40，UI-7 及 012 §2.1、§2.2、§2.4、AC-9 和 AC-26，入口展开后必须可读，回退点必须有效。033 §2.3、AC-6 也要求移动端能看完整卡片。`tests/e2e/status.spec.ts:146–155` 在点开后只判 `toBeVisible()`，先收卡才检验菜单。`tests/e2e/action-keys.ts:214–225,228–275` 的命中断言本身有效，缺少身份卡与播报同时打开的局面。建议让展开卡片独占可滚动的完整行，菜单的位置与卡片宽度分开，避免用 z-index 把遮挡转给播报控件。补播放中与空闲时的展开、收起、键盘归还、逐字可读和坐标实点对照，保留九席及桌面分栏。

### B2 · Firefox 用鼠标选中输入框后改用 Esc，跨回合关菜单没有可见焦点（C-375，阻塞）

**最小复现。** Firefox 159.0，1280×800 或 360×720，种子 13，脚本局，第一夜用鼠标点击狼聊框。以下只用键盘。直接 Escape 打开菜单，等狼聊到时变为狼票，再 Escape。永久菜单按钮能接到按键，屏幕看不出焦点在哪。关菜单后 220、550、1100ms 的位置都正确且中心命中，但 `:focus` 为真、`:focus-visible` 为假、`outline-style: none`、`box-shadow: none`，手机截图也没有焦点圈。Enter 会重新打开，第一次 Tab 才在菜单看到清楚的焦点。Tab 后再 Escape 回按钮有 3px 实线。按键均未发出玩家动作。此处无需展开身份卡，与 B1 分开。

**猎人同因。** 种子 2，按第十五轮步骤经 `tests/e2e/game-keyboard.ts:7–26` 的 waitForDawn 到天亮，之前警长选择沿用 `tests/e2e/helpers.ts:91–141` 的点击。Enter 确认后程序已把焦点交给遗言框，框有焦点圈。此时不经 Tab，Escape 开菜单，等“开枪带走 2 号”出现，按 Escape 关闭，现象相同。菜单自身初次聚焦也没有圈。全程只用 Tab 与 Enter 经过竞选则圈可见。没有重现上轮 BODY 失焦，复核的是位置已正确后仍不可见。

**独立对照。** 以下均在 p，用短朗读、真实脚本服务和真实浏览器按键。同一条操作前均另开页面。后三组测量以位置、命中和动作断言作退出依据，焦点圈按实际值另判。

| 命令（均以 `node --import tsx` 开头） | 退出和观察 |
|---|---|
| `"$t\focus.cjs" hunt firefox hunter,hunter,hunterEnter,hunter` | 1，`OUTPUT 1 / 4`。3 次 Escape 都在 `after220 no ring` 失败。Tab 到关闭后按住 Enter 的对照通过 |
| `"$t\ring.cjs" ring firefox hunter,hunterDawnTab,hunterBackTab,hunterMenuTab,hunterDawnClick,hunterType,hunterArrow,hunterNarrow` | 0，8/8 位置正确。6 次无圈，包含仅在天亮卡循环 Tab、点击确认、遗言打字、按右键和 360px。只有在遗言框从 Tab 再 Shift+Tab 回来，或关前 Tab 到菜单关闭键，才有圈 |
| `"$t\ringFull.cjs" ring2 firefox hunterPure,hunter,hunterBackTab,hunterMenuTab,wolfClickInput,wolfClickInputType,wolfClickInputMenuTab,wolfClickInputNarrow` | 0，8/8 位置正确。常规猎人及鼠标进入狼聊后的桌面、打字、手机 4 项无圈。全键盘猎人、两种猎人补 Tab、狼聊补 Tab 这 4 项均有 3px 实线 |
| `"$t\ringFull.cjs" ring3 chromium,webkit hunterPure,hunter,wolfClickInput,wolfClickInputNarrow` | 0，8/8 有实线，零动作 |

**位置和建议。** `src/client/styles/global.css:133–137` 只以 `:focus-visible` 画圈。`components/GameMenu.tsx:42–59` 与 `board-focus.ts:12–13,23–33` 只主动聚焦并检查活动元素。该浏览器的指针操作之后，Escape 开关不能保证自动激活该选择器。`tests/e2e/action-keys.ts:228–258` 狼聊经 Tab 进入，遗言在关菜单前 Tab，两种都避开了上述路径。依据 NFR-6、F30、012 §2.5、AC-12 和 AC-26，键盘交接的焦点需要实际可见。建议标明由键盘触发的对话框首焦点和回退键，对这个状态的 `:focus` 提供等价轮廓，离焦后清掉，保留原触发点优先级及一次按键只做一次操作。补混合输入、纯键盘、无额外 Tab 的真实浏览器断言，不能只验 `toBeFocused()`。

### 审查边界和双副本

- 全新评审上下文，仅依据仓库和本轮实跑。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，`git status --short --branch --untracked-files=all` 初始仅有 `codex/rfc-012-stage-and-focus` 分支行，`git rev-parse HEAD` 为 `efe1c93f3fe15076d19447aaed0c6901e5d3c1f5`。没有暂存、未暂存、删除或未跟踪输入。待审 RFC-012 为 Implemented，§3 与抬头唯一直接前置均为 011，已 Reviewed。对照 §8.32 与 `git diff --stat HEAD^ HEAD`，13 个文件，+493/-53。相对第十五轮 `5fd41fb` 为 19 个文件，+550/-61，含流程和自对局的独立改动。范围按现行 §5 的 29 项复查，重点为 C-373。
- 查看 `src/client/board-focus.ts:1–34`、`components/GameMenu.tsx:39–89,121–138`、`OnboardingHints.tsx:25–35,66–72` 与 `ResultModal.tsx:13–50`。有效原点要在当前层内、可操作且真正获得焦点。阻塞结果在上层时下层不抢焦点。菜单回到永久入口，结果卡优先回仍打开的对话框或当前输入，引导卸载前先交给帮助页签。检查触发它们的 App、轮询、动作、布局、组件与浏览器测试。没有新增依赖、引擎动作、服务端接口或数据字段。
- 下文 `$t` 为 `C:\Users\10713\AppData\Local\Temp\h12r16-a183f`。从原件分别 `git worktree add --detach "$t\f" <上述 HEAD>` 与 `git worktree add --detach "$t\p" <上述 HEAD>`，`git worktree list --porcelain` 核对到两份独占登记。无补丁或另拷文件，未带入密钥、原日志或构建。f 跑全量，不做变异。p 在 f 的必跑命令取得通过结果后才做定向验证和单点改动。首轮全量中曾有计时断言失败，按独立评审 §3 的不稳定分支，恢复后在 p **再跑完整检查**。
- 原件、f、p 初次逐项比对同一 HEAD、索引、空状态、732 条路径及每份受控文件原始字节（含二进制）。SHA-256，`git ls-files --stage -z` 为 `58dd0e2d3b0eb5939638e52ea8395cb2dab9fb52a0778e1fcfac017a153c0f8e`。按 `git ls-files -z` 次序取非空路径，JSON 路径数组 `457899734601ee23a6d47fb86791649a23e4fde94154759aea83e4cbd7565deb`，JSON 的 `[路径, 文件 SHA-256]` 数组为 `59406891fcb2ce6cddef8c7aa91a227496d31ed60a80c32eeffb9769ecee25fe`。清单存工作树外。
- Windows，Node 22.24.0、pnpm 10.33.0、Python 3.12.16（HOWL_PYTHON）、FFmpeg 9.0.2。f、p 分别 `pnpm install --frozen-lockfile` 退出 0，均 281 个包，用时 8.8s、8.5s。仓库锁和两份 `node_modules/.pnpm/lock.yaml` 均为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`，两份 `.pnpm` 目录 283 项名称排序 JSON 摘要 `7f91b5f33ed3c7665e51ccd0c23b4ea39a882f781d9c87c354c6aa208d8d4cee`。Vitest 5.1.0、Playwright 1.65.1、Vite 8.3.8、TypeScript 6.0.3 一致。
- 构建和测试配置均列入逐文件校验。不改配置、并行度或测试超时。TEMP/TMP/TMPDIR 分为 `$t\tmp-f`、`$t\tmp-p`，各有 npm、XDG 缓存，node_modules、Vite、dist、coverage、test-results、对局诊断及自对局输出分开。共享只读工具和浏览器。E2E_PORT/PERF_PORT 分别 49120/49121、49122/49123，额外浏览器服务用 49124–49129。固定端口和系统语音分别错峰，游戏服务使用脚本 AI 与内存局。

### 命令及实跑结果

所有命令均从对应副本根目录运行。键盘用例同时检查焦点、动作与原生点击，受控投影和真实服务证据分列。

**保留首次失败。** f 第一次 `pnpm test` 退出 1，unit + client `167 passed (167)`、`1623 passed (1623)`，77.71s。meta `1 failed | 8 passed (9)`、`2 failed | 68 passed (70)`，78.28s。`tests/meta/coverage.test.ts:36,40` 的覆盖率子进程先退出 1，随后读取 summary 报 ENOENT。子进程 `1 failed | 120 passed (121)`、`1 failed | 1199 passed (1200)`，根断言在 `tests/server/degrade.test.ts:262–285` 的 C-87，原文 `AssertionError: expected 75 to be less than 75`。50ms 预算下，两次模拟请求各需 40ms，降级已通过，实测总耗时恰到严格上界。未将缺失的报告记为零覆盖率。

f 依次实跑 `pnpm exec vitest run --project unit tests/server/degrade.test.ts -t 'C-87' --reporter=verbose` 三次，均退出 0，`7 passed | 10 skipped (17)`，该用例报告时长 54/51/53ms（非内部 elapsed 取值）。`pnpm exec vitest run --project unit --coverage` 退出 0，121 个文件 1200 项通过，11s。随后原参数 `pnpm test` 全过。p 补充 `node --import tsx "$t\clock.cjs"` 退出 0，在独立进程对同一 runTurn 控制 setTimeout 和 now。正常推进时，按 [调度时刻, 延迟] 得 `[[0,40],[0,50],[40,40],[40,10]]`，49ms 未完成，50ms 降级，尝试两次。模拟首轮定时器到 75ms 才获调度，`[[0,40],[0,50]]`，只尝试一次并降级。证明使用剩余预算，不能据此还原首轮真实调度时序。 未修改测试阈值。`src/server/llm/turn.ts:85–105`、这条用例和 Vitest 配置相对上轮未变。本轮没有发现二次发给完整预算的证据。保留 C-87 墙钟边界不稳的风险，建议补受控时钟下的预算消费断言和失败时的单次用时，不因后续转绿抹去第一次失败。

| 命令（f、恢复后的 p） | f | p |
|---|---|---|
| `pnpm typecheck` | 0，三份 tsc --noEmit 无诊断 | 0，三份均无诊断 |
| `pnpm lint` | 0，eslint . 无诊断 | 0，无诊断 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，全部匹配 |
| `pnpm test` | 复跑 0，167 文件 1623/1623，75.50s。9 文件 70/70，80.63s | 0，167 文件 1623/1623，72.55s。9 文件 70/70，72.85s |
| `node -p "JSON.stringify(require('./coverage/coverage-summary.json').total)"` | 0，行 1129/1165=96.90%，分支 890/996=89.35%，函数 288/292，语句 1247/1300 | 0，四项分子、分母和比率均相同 |
| `pnpm build` | 0，客户端 199 模块，207ms。服务端 92 模块，86ms | 0，199 模块 204ms、92 模块 78ms |
| `pnpm test:perf` | 0，`3 passed (3.7s)` | 0，`3 passed (3.7s)` |
| `pnpm test:e2e` | 0，`75 passed (6.1m)` | 0，`75 passed (6.2m)` |
| 设 `HOWL_FAKE_AI=1` 后 `pnpm selfplay --games=3 --seed=2 --out="$t\f-games"`，p 用 `p-games` | 0，成 3 / 败 0，狼人胜率 66.7%，平均 153.0 条事件、0.2 秒 | 0，成 3 / 败 0，狼人胜率 66.7%，平均 153.0 条事件、0.1 秒 |
| `git diff --check HEAD^ HEAD` | 0，无输出 | 0，无输出 |
| `node scripts/verify-skills.mjs` | 0，21 个固化技能与 lock 一致，桥接通过 | 0，同样 21 个 |
| `node scripts/trace-check.mjs .` | 0，74 requirements, 71 features, 94 rules, 37 RFCs，0 failure(s), 15 warning(s)，14 项共享与 F45 | 0，仍 0 项失败、15 项相同告警 |

另在 f 执行以下检查。

- `pnpm exec vitest run --project client tests/client/game-menu.test.tsx tests/client/action-keys.test.tsx tests/client/app.test.tsx tests/client/key-result.test.tsx tests/client/result-batches.test.tsx tests/client/components.test.tsx tests/client/truth-modal.test.tsx --maxWorkers=2` 退出 0，`7 passed (7)`、`71 passed (71)`，9.68s。
- `pnpm test:e2e tests/e2e/game.spec.ts --project=chromium --grep 'Tab 能到投票按钮|玩家是猎人'` 退出 0，`2 passed (18.9s)`。短朗读，实际路由。
- `pnpm test:e2e --list`、`pnpm test:e2e:all --list` 各 0，`Total: 75 tests in 9 files`。`pnpm test:e2e --project=webkit --list` 退出 0，`14 tests in 1 file`。副本外 `node "$t\compare.cjs" f-e2e p-e2e` 退出 0，`preserved 34 of 34 all 75 before handoff 69`，两套均 `passed 75 miss []`。按各条打印时间相加，8 条提速路径 f/p 为 78.600/79.000s，本轮 6 条交接 5.448/5.297s。读取 `4be34b7` 测试 AST，按项目、文件、组名和标题排序前的顺序对照，去除标志 @对比度 和位置变化。对照 `git diff 5fd41fb HEAD -- 'tests/e2e/*.spec.ts' playwright.config.ts scripts/test-e2e.mjs`，登记只在 `browsers.spec.ts` 增加两条和导入，原 69 条保留，两条 × 三引擎后共 75。比较两次实际通过行与清单。未把列举当作执行。

### 变异探针及恢复核验

**反例分组办法。** p 内唯一改动点的原文先按 manifest 校验且只许匹配一次。`node "$t\mut.cjs" check` 退出 0，`DONE check 36 []`，此步仅校验目标。外部脚本 `node "$t\groups.cjs" suite '.*' nativeBefore` 初次因读取了不存在的参数而退出 1，未注入或执行用例。将外部脚本的分组下标修正后用 `node "$t\groups2.cjs" <suite 或 mut> '.*' <组名>`。suite 为全文件或下列过滤集合，通过后才做该组的 mut。每次把原字节另存于工作树外，校验备份摘要，写入单一替换，核对唯一差异路径、改后摘要及执行后的摘要，在 finally 中从备份恢复并重比摘要、HEAD 和空工作状态。M01、M02 分两组各注入一次。其余各一次。下列短摘要均为校验时 SHA-256 的前七位，复原后等于左值。定向失败须命中所列断言。没有把语法错误、空集合、环境错误计入有效反例。

- `nativeBefore`、`nativeAfter` 的命令为 `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --grep '狼聊结束后|遗言结束后|360px 帮助里的八个术语'` 与 `node scripts/test-e2e.mjs tests/e2e/game.spec.ts --project=chromium --grep '360px 视口没有横向滚动|1100×800 桌面布局'`，前者用 3 引擎，后者用 Chrome。注入前 9/9 (22.4s)、2/2 (4.9s)，恢复后 9/9 (19.9s)、2/2 (3.6s)，两轮退出 0。反例 `nativeDiff` 只跑对应子串。M01 用最前两项，M02 单跑术语，M05 用最前两项并限定 chromium，M17、M18 各跑自己的布局项。Playwright 每次重建并启新服务。
- `shortBefore`、`shortAfter` 使用 `node node_modules/vitest/vitest.mjs run --project <unit 或 client> <下表同项目涉及的文件合集> --reporter=verbose --maxWorkers=2`。unit 为 `tests/security/no-hardcoded-terms.test.ts` 与 `tests/server/{game-loop,channels,phase-timer}.test.ts`。client 为 `tests/client/game-state.test.ts` 和 `tests/client/{game-menu,key-result,last-words,action-keys,status-handoff,components,result-batches,turn-status,a11y,voice-stage,wolf-chat,wolf-vote,sheriff,settlement,app,playtest-ui}.test.tsx`。大括号仅简写文件清单。Chrome 用 `node scripts/test-e2e.mjs tests/e2e/game.spec.ts --project=chromium --grep 'Tab 能到投票按钮|手机视口下输入区不遮挡状态条'`。另 `node node_modules/vite/bin/vite.js build` 后运行下节的实局脚本。注入前 4 文件 110/110 (2.19s)、17 文件 197/197 (20.59s)、2/2 (25.0s) 和下节位置检查 21/21。原脚本合并轮廓判断的整组退出 1，首个 21 项实局仅 20 项满足全部断言，详见 B2。恢复后 4 文件 110/110 (1.40s)、17 文件 197/197 (18.89s)、2/2 (25.5s) 和位置检查 21/21。
- `shortDiff` 的 Vitest 用上述入口和项目、单文件及 `--reporter=verbose`，有“/”分隔的测试用后缀作 `-t`，全文件不加过滤。Chrome 用相应 `--grep`。分开位置和轮廓后，后两次调用的外部入口为 `groups3.cjs`，只改为调用下节单独核验位置的实局脚本，其余测试命令和原文一致。`node "$t\match.cjs"` 退出 0，按项目、文件、完整测试名比对前后，`positive 307 307 diff red 47 distinct fail 40`、`not retested 0 []`。M01 至 M36 均命中，各项反例测试进程均按表中具体断言退出 1，未选中的用例不计通过。表内行号指对应断言或首个报错位置。两组注入脚本分别 `DONE mut 5` 与 `DONE mut 33` 退出 0。逐次还原记录与注入摘要比对 5/5 和 33/33。

| 编号 | 单处变化（src/ 下） | 定向断言或过滤 | 改后实测 | 原摘要 → 改后 |
|---|---|---|---|---|
| M01 | `client/components/GameMenu.tsx` 仅尝试聚焦仍连接的旧节点 | game-menu 全文件、三引擎交接、实局 18 | 组件 第 130 行 失效入口 3 项。菜单实测 第 258 行 三端 6 项。撤回后 12 场实局回 BODY，6 项有效对照通过 | `4d3db17→ace3b54` |
| M02 | `client/components/OnboardingHints.tsx` 收起提示不调帮助回调 | game-menu 全文件、三引擎术语、实局 3 | 组件 第 149 行 帮助 1 项。术语 第 197 行 三端 3 项。实局 3 项回 BODY | `e5ed7c3→94887ae` |
| M03 | `client/board-focus.ts` focus 后不验活动元素 | game-menu 全文件 | 1 项 第 130 行 回 BODY | `13abcbe→c7fe42c` |
| M04 | `client/board-focus.ts` 有效旧节点一律不还 | game-menu 全文件、key-result / 上方的结果先关 | 1 项和 2 项 第 153 行、第 192 行 还给错误节点或容器 | `13abcbe→b9d9826` |
| M05 | `client/components/GameMenu.tsx` 菜单改用 action 兜底 | Chrome 两种交接 | 2 项 第 258 行 菜单按钮 inactive | `4d3db17→e40c70c` |
| M06 | `client/components/ResultModal.tsx` 结果改用 menu 兜底 | key-result / 关闭后回到可用入口、last-words / 首夜死讯下 | 3 项和 1 项 第 127 行、第 130 行 按钮取代遗言框 | `c9ecfb0→e38278a` |
| M07 | `client/components/GameMenu.tsx` 不执行菜单初始 focus | game-menu 全文件 | 5 项，首处 第 61 行 原按钮取代容器 | `4d3db17→a6f8406` |
| M08 | `client/components/GameMenu.tsx` 关闭正反 Tab 绕回 | game-menu 全文件 | 1 项 第 72 行 回绕条件为假 | `4d3db17→0319ae1` |
| M09 | `client/use-dialog-input.ts` 捕获阶段放过重复激活 | action-keys 全文件、Chrome / Tab 能到投票按钮 | 3 项，首处 第 33 行 未阻止。实局 第 74 行 持键点击 1，期望 0 | `aa2cf12→c43fd69` |
| M10 | `client/components/StatusBar.tsx` 警长权重显示为 1 | status-handoff 全文件 | 1 项 第 39 行 权重 1，期望 1.5 | `9f707e3→2f0cb1f` |
| M11 | `client/components/TermHint.tsx` 去掉术语描述关系 | components / 点击或聚焦时 | 1 项 第 99 行 描述 ID 为 null | `10eaa6f→fed0e0a` |
| M12 | `client/components/OnboardingHints.tsx` 词头直接写悍跳 | security/no-hardcoded-terms / 术语与解释 | 1 项 第 76 行 扫得 1 处 | `e5ed7c3→28589d0` |
| M13 | `client/components/SpeechInput.tsx` 提示写入输入初值 | result-batches / 提示独立 | 2 项 第 121 行 出现提示文字 | `504caee→2520010` |
| M14 | `client/components/OnboardingHints.tsx` 关闭记为 0 | components / 关闭后写入本地 | 1 项 第 116 行 得 0，期望 1 | `e5ed7c3→2d43235` |
| M15 | `client/board-presentation.ts` 待接手改成播放中 | turn-status / 补听 5 号 | 1 项 第 210 行 本人变成播报中 | `2f3787f→4b9cac0` |
| M16 | `client/game-state.ts` 已发言统计从 0 开始 | game-state / 第二天开始时 | 1 项 第 162 行 看见昨天三人 | `66fcf5b→ea265d1` |
| M17 | `client/styles/layout.css` 强制最小宽度 560px | Chrome / 360px 视口没有横向滚动 | 1 项 第 15 行 多 200px | `8c92843→e24d52f` |
| M18 | `client/styles/layout.css` 桌面改一列 | Chrome / 1100×800 桌面布局 | 1 项 第 30 行 一列，期望两列 | `8c92843→b0f0f14` |
| M19 | `client/styles/phone-discussion.css` 手机输入固定在顶端 18px | Chrome / 手机视口下输入区不遮挡状态条 | 1 项 第 238 行 重叠 61.59375px | `2881daa→44251b9` |
| M20 | `client/styles/global.css` 焦点 outline 清除 | a11y / 焦点可见 | 2 项，首处 第 72 行 裸 outline 清除 | `239df6a→ec4ed0d` |
| M21 | `client/styles/global.css` 日间次要色改白 | a11y / 白天 :root | 1 项 第 155 行 对比度仅 1.0533 | `239df6a→d83f73f` |
| M22 | `client/components/StatusBar.tsx` 存活数只显示点 | components / 天数、阶段 | 1 项 第 27 行 缺少 5 人 | `9f707e3→1a3d68d` |
| M23 | `client/App.tsx` 公告不传舞台说明 | turn-status / 补听 5 号 | 1 项 第 212 行 只报本人，缺 5 号 | `b7530a3→bb14e07` |
| M24 | `server/game-loop.ts` 重复启动返回 true | server/game-loop / 重复 POST | 1 项 第 212 行 得 202，期望 200 | `55b93a0→2117a24` |
| M25 | `server/orchestrator.ts` 取消已写入时跳过 | server/channels / 路由写入后编排层跳过 | 1 项，orchestrator:1177 重发 SPEECH 在 DAY_VOTE 遭 PHASE_MISMATCH | `82538b3→39b2490` |
| M26 | `server/config/phase-timers.ts` 狼聊默认 90 秒 | server/phase-timer / 默认值全部 | 1 项 第 154 行 得 90000，期望 100000 | `407a054→cc1fec2` |
| M27 | `client/App.tsx` blocked 心跳改 10 秒 | turn-status / 每 5 秒 | 1 项 第 282 行 仅一次上报 | `b7530a3→b9fd5ed` |
| M28 | `client/components/GalgameStage.tsx` 取消舞台空格 | voice-stage / 点击/Enter/空格 | 1 项 第 311 行 台词仍在 | `9b6c6fa→0489dce` |
| M29 | `client/components/GameFooter.tsx` 脚本局也等 30 秒 | wolf-chat / scripted | 1 项 第 145 行 缺 5 秒按钮 | `c672676→cd967a9` |
| M30 | `client/components/GameFooter.tsx` 狼票确认仍传 false | wolf-vote / 改选 | 1 项 第 140 行 confirmed 为 false | `c672676→100e401` |
| M31 | `client/components/SheriffPanel.tsx` 上警传 false | sheriff / 点「上警」 | 1 项 第 99 行 run 为 false | `31cc0ff→494ce7b` |
| M32 | `client/components/GameFooter.tsx` 死者不进遗言输入 | last-words / 死者轮到自己 | 1 项 第 297 行 缺遗言框 | `c672676→b6aaaf7` |
| M33 | `client/components/ResultModal.tsx` 提前 1ms 收入夜 | result-batches / 2 秒整 | 1 项 第 61 行 已调用一次关闭 | `c9ecfb0→5e15499` |
| M34 | `client/use-game-session.ts` 提前 1ms 放出刷新 | settlement / 刷新入口在 | 1 项 第 70 行 刷新按钮提前出现 | `e4eccd6→9b79ae0` |
| M35 | `client/App.tsx` 禁止显示连续降级提示 | app / 前三次连续降级 | 1 项 第 227 行 无 status | `b7530a3→07bfe64` |
| M36 | `client/components/VoteInput.tsx` 锁票回执去掉目标 | playtest-ui / 显示已投给谁 | 1 项 第 17 行 缺已投给 3 号 | `63175f8→5401e9b` |

### 上轮 C-373 的正反核验

**原路径。** 在 p 自行运行 `node --import tsx "$t\focus.cjs" shortBefore chromium,firefox,webkit same,wolf,narrow,enter,button,dismiss,hunter`。Chrome 158.0.8127.108，Firefox 159.0，WebKit 27.2。每例新页面，`scripts/e2e-server.ts --port=49124`，`HOWL_FAKE_AI=1`，狼聊、遗言各 3500ms，狼票 20000ms，准备门槛和开票延迟均 0。通过 `openWithShortNarration` 缩短每句播放，正常走服务端推进、动作路由和轮询，不用伪造焦点。真实服务区别于 `tests/e2e/action-keys.ts:7–66` 的同种子投影切换，后者从引擎取两个递增版本，按 1 号视角 project，自行拦截动作，只证明页面送出的意图。

| 场景（三端分别执行） | 正向目标、观察与反例 |
|---|---|
| same、button | 种子 13，1280×800，Tab 到狼聊，写 draft 后 Escape 开关，原框和稿件保留。另从常驻按钮 Enter 打开，等狼票出现再关闭，回同一按钮。M01 改后这 6 例仍通过 |
| wolf、narrow、enter | 种子 13，Tab 到狼聊，以 Escape 打开，等“选 2 号”可见且原框消失。1280×800 及 360×720 用 Escape 关，桌面另 Tab 到关闭并按住 Enter，重复后松开。新行为 9/9 回常驻菜单，M01 退回旧实现 9/9 落到 BODY |
| hunter | 种子 2，1280×800，等天亮按 Enter 确认，遗言框已获焦，不再补 Tab。Escape 开菜单，等遗言到时且“开枪带走 2 号”出现，再 Escape。3/3 有效位置是常驻菜单，M01 改后 3/3 落到 BODY。Firefox 焦点圈另见 B2 |
| dismiss | 种子 13，狼聊写 draft。新用户从菜单 Tab 到“知道了，不再提示”回车。160ms 和 760ms 仍指向帮助，退出后原稿可用。M02 改后 3/3 在 160ms 已落到 BODY |

**区分位置和可见性。** 同时要求位置、命中和轮廓时，首次实局脚本退出 1，`OUTPUT 20 / 21`，唯一失败为 Firefox hunter 的 `after220 no ring`。此时 nativeDiff 已逐处复原，shortDiff 尚未开始。新建仅用来分开计数的 `focusTarget.cjs`，照常记录轮廓，以活动元素、中心命中、草稿和动作断言检查 C-373 原报错。命令同上，换脚本名和场次名 `targetBefore`、`shortAfter`。前后分别 退出 0，`OUTPUT 21 / 21`。关闭后 220ms 及 550ms 的落点和命中正确，两次均只有 Firefox hunter 的焦点圈缺失。保留原先严格检查及其失败。

**实际变红。** M01、M02 的实局命令分别把场次改为 `old`，场景用 `same,wolf,narrow,enter,button,hunter` 与 `dismiss`。均退出 1，`OUTPUT 6 / 18`、`OUTPUT 0 / 3`。所有失焦现场的 `document.hasFocus()` 为真，活动元素为 BODY。各实局从输入阶段起记录到的 /actions 请求和响应均为 0，覆盖预期失败现场和有效对照，未见误发。组件和受控投影的相同退化也实际触发失败，见 M01–M02。按原报告再跑 `node --import tsx "$t\focus.cjs" long chromium wolf,dismiss`，服务 49125，恢复 100 秒狼聊和 20 秒狼票，退出 0，`OUTPUT 2 / 2`，从打开页面到观察到投票用时 100736ms，未见动作请求。因此关闭 C-373 的原始失焦问题，保留另列的可见性问题。

### 其他相邻操作

下列命令均为 p 的 `node --import tsx`，服务和端口分开，退出码均为 0。无注入时用真实脚本局及短朗读。局面投影、失效控件模拟另行注明。

- `"$t\focus.cjs" adj chromium,firefox,webkit ready,narrow-ready,hidden,disabled,unfocusable,remove,resize,id-close-resize,id-on-chat,short`，`OUTPUT 30 / 30`。桌面和手机用空格收提示、调整尺寸、身份卡开着回狼聊、360×568 返回原操作。通过页面属性模拟 hidden、disabled、display:none、inert（remove 的实际操作），以及变宽后收起键隐藏，均归还正确节点。请求及响应均为 0。
- `"$t\nested.cjs"`，`NESTED OUTPUT 18 / 18`。用 `tests/fixtures/result-batches.ts` 的开枪与自曝投影，让关闭键、未提交记事板或已收引导的帮助页签上方出现结果。正反 Tab、长按 Escape、再确认或等入夜自动关闭，依序归还下层控件及主页面菜单，记事板原稿保留，零动作。
- `"$t\sweepAlt.cjs" id chromium,firefox,webkit`，`SWEEP errors 0` 表示完成采样。种子 13、2、1、4、15 分别为狼、猎人、村民、预言家、女巫。360×720、390×700、1023×800 的 45 次身份卡昵称均有字形越过卡片横边，1024×800、1280×800 的 30 次未发生。移动端另有 15 次用 Tab 到卡片内部“收起”按 Enter，200ms 后焦点在 BODY，再 Tab 进入常驻菜单。未发动作。前者与 B1 共用侧栏宽度问题。后者是行内收起键隐藏后的相邻问题，建议显式回顶栏开关键。该卡没有阻塞对话框语义，单独按非阻塞建议处理。
- `"$t\sweepAlt.cjs" sizes chromium,firefox,webkit 360-720-normal,360-568-normal,360-720-card`，`SWEEP errors 0`。狼聊过期后无正在播放的舞台，身份卡开和关均可正常回菜单。9 个自然交接后，逐一切到 360 宽的 720、700、667、640、639、620、600、568、540 高，以及 390×700、1024×768、1280×800，反复 Enter、Escape，共 108 次活动元素正确、有圈、中心命中且未提交。B1 只在实测到的遮挡组合上判定。
- `"$t\choice.cjs" choice chromium,firefox,webkit`，360 宽，720、640、568 高。9 局实际按键从狼聊切入狼票，选 2 号，在选项和确认处各开关菜单，归还位置都能命中。每局恰两次 WOLF_VOTE，target 为 2，confirmed 依次为 false、true，两次 HTTP 均 200。

### 按 §5 与 TEST-STRATEGY 对账

以下路径省略 `tests/`。组件以 `.test.tsx` 为主，纯逻辑和服务端用 `.test.ts`，浏览器登记在 `.spec.ts`，辅助函数为 `.ts`。行号按本轮提交。每行列出会拦下相应退化的断言。M 编号见上表。人工项另列。

| AC | 退化时会失败的断言及本轮边界 |
|---|---|
| 1 | `client/status-handoff:16–50` 区分首夜、竞选、当选人 1.5 票、移交、撕徽与流选。M10。`e2e/status.spec:73–163` 比较两档布局中离线与长模型名、各项文字、计时、身份和记录入口。长名称由投影替身提供。身份入口本身可见，展开后的遮挡见 B1。 |
| 2 | `client/components:86,266` 检查指针、焦点、点按与描述关联。M11。`e2e/menu-interactions:108–189` 对 TERMS 逐项校验词头、全文命中、滚动时的解释归属和单个提示层。 |
| 3 | `client/a11y:451` 约束八词齐全。`security/no-hardcoded-terms:34–80` 拒绝独立字符串和 JSX 术语字面量，扫描范围不含任意句子分词。M12。 |
| 4 | `client/result-batches:110–124` 普通发言和遗言都有独立提示及描述关系，两处初始值均为空。M13。 |
| 5 | `client/components:111` 关闭写入 1，重挂载不能再出现。`e2e/menu-interactions:191–205` 检查按住 Enter 收起后帮助页签仍有焦点。M14、M02。 |
| 6 | `client/turn-status:155–236` 检查 5 号是唯一播报者、本人待接手、快进后恢复轮次，主桌与菜单保留警徽及竞选标记。`e2e/result-batches.spec:56–77` 保留已说完死者的出局文字。M15。 |
| 7 | `client/game-state:52–92,137,168` 核查起点、下一位、跳过亡者、换日和 PK。`client/sheriff:270,300,452` 约束竞选、定序、归票。M16。 |
| 8 | `e2e/game-layout:5–16` 挂载牌桌后核对整页宽差 ≤ 0。`e2e/game.spec:200–288` 复查发言和投票状态。M17。 |
| 9 | `e2e/game-layout:18–152` 和 `e2e/status.spec:40–70,138–163` 覆盖 360、1023、1024、1100、1280，检查一列或两列、主桌九席及本人、头像文字、手机条高 ≤72px、菜单九个只读具名按钮。M18。**有缺口。** 手机展开与播报组合失败，见 B1。 |
| 10 | `e2e/game-layout:188–251` 在 390×700 量发言框、状态条、轮次和倒计时的矩形，查命中位置。M19。 |
| 11 | `client/components:70` 键盘选座。`client/action-keys:28–82` 约束连发、合成和独立表单。`e2e/game-keyboard:28–144` 实际 Tab 到发言、选票和确认，第 71–90 行查按住期间原生点击 0、主动确认后 1 和动作回执。`e2e/action-keys:74–210,228–275` 另查狼聊、自曝、开枪、放逐及交接。M09。已验证动作可以触发。B1、B2 会影响键盘定位。 |
| 12 | `client/a11y:62,76` 检查 outline 及替代样式。`e2e/game-layout:260–282` 实按 Tab 后要有正宽度轮廓。`e2e/action-keys:214–225` 还要求中心点可命中。M20。**失败。** B1 的目标被盖住，B2 在实际键盘操作后无轮廓。 |
| 13 | `client/a11y:142–269` 检查昼夜正文、次要字及角色色与背景对比 ≥4.5∶1。`e2e/game-layout:284–376` 查实际合成底色。M21。 |
| 14 | `client/components:22,39,55,225` 计时、存活数、席位和身份有文字。`client/key-result:216` 包含阵营。`client/last-words:320,330` 检查遗言及出局标签。M22。 |
| 15 | `client/app:66,79`、`client/game-state:102–129` 和 `client/turn-status:206–236` 检查 status 的本人、阶段、真实在听的座号和下一步，计时变化不应再次公告。M23。仅自动部分，M-3 未验证。 |
| 16 | `server/game-loop:52,170–216` 从 /play 推进到 FINISHED，核查 seq 连续、重复启动返回值。`server/release-and-entry:217` 另查玩家为 2 号时路由和投影。M24。 |
| 17 | `server/channels:758,968–975` 查 /actions 写入后编排层不重写，本人发言一条且没有 REJECTED。`server/game-loop:173` 查整局拒绝事件。M25。 |
| 18 | `server/phase-timer:22–108,127,151–310` 对照 21 项限时及 6 项自动阶段、100/20/120 秒和环境覆盖。`server/speech:115,205`、`server/turn-gate:267` 对照视图和 /timer、过期 410。M26。 |
| 19 | `client/turn-status:239,253,299`、`client/result-batches:74–105` 约束逐层阻塞、5 秒重报和恢复 ready。`server/turn-gate:18–95,136,216` 查读取起点、暂停续计、刷新不回满。M27。 |
| 20 | `server/voice-gate:10–46`、`server/voice-wait-placement:12`、`server/voice-visibility:13–37` 约束真人放行、心跳、超时和可听内容。`client/voice-stage:85,156,194–315,477` 检查点击、按键、自动推进、played 与失败 off。`e2e/voice.spec:67,181,208`、`voice-tts.spec:55` 覆盖输入时序及合成替身。M28。 |
| 21 | `client/wolf-chat:13,58,89,114,151` 核查 30 秒和 5 秒门槛、只计本夜、多条与空稿。`server/wolf-chat-room:68,90` 查到期及狼队投影，`server/strengthen:453` 要求空消息 400 且不视为准备。M29。 |
| 22 | `client/wolf-vote:49,59,87,151,252` 暂选可改，确认后锁定并展示票型。`engine/wolf-vote:96,131,267,322,375,425` 核查重投、可见性与只算确认票。M30。 |
| 23 | `client/sheriff:92,146,186,237,300,378,394,452,503` 从上警至退水、投票、定序、归票、移交与撕徽。`server/sheriff-integration:226,420,466` 查折算 1.5 票、重投平局及首夜死者移交。M31。 |
| 24 | `client/last-words:119–355` 查死者可写、可跳过、已发言三态及长按只确认。`server/last-words:173,234,317` 和 `engine/last-words:267–336` 约束本人归属及投影、遗言在移交或开枪之前。M32。 |
| 25 | `client/key-result:72–235` 查初始和返回焦点、阻塞 Tab、私密结果不弹。`client/result-batches:33–105,150–172` 查同批顺序、1999/2000ms 及阻塞上报。`e2e/dialog-gestures:4–43,74` 和 `e2e/result-batches.spec:5–77` 查遮罩后真实坐标、连击、触摸、按键重复和先后结果。M04、M06、M33。 |
| 26 | `client/game-menu:52–155`、`e2e/game-layout:153–186` 查容器首焦点、双向循环、有效原入口及失效回退。`client/playtest-ui:348` 查自动推进设置。`e2e/menu-interactions:7–49,191–205` 约束记事板、帮助和离开后的草稿。`e2e/action-keys:228–275` 查两种跨回合、零误操作、松开再按。M01–M05、M07–M09。**失败。** 原来的 BODY 问题已处理，B1、B2 的目标仍不满足可见焦点。 |
| 27 | `server/playtest-regressions:122` 决策永不返回仍按期合法结算。`client/settlement:58,74` 约束归零提示、2999ms 不刷新且 3000ms 可刷新。M34。 |
| 28 | `client/app:174,209,231`、`client/use-stream:158`、`server/orchestrator-streaming:273` 查 live 和落盘降级、刷新后标记、前两次无全局提示而第三次仅一条。M35。 |
| 29 | `shared/domain:45`、`shared/actions:41`、`shared/events:143` 检查 27/18/39。`client/playtest-ui:15,143,170,202,243,304,348`、`server/ai-mode:33,67`、`e2e/game.spec:114–199` 查投票回执、改选、滚动位置、竞选标签、模式、发牌和设置。M36。 |

### 五维结论、范围和风险

| 维度 | 结论 | 证据与建议 |
|---|---|---|
| RFC 一致性 | FAIL | C-373 的失焦与帮助交接修复成立。B1、B2 不满足现行 §2.2、§2.4–2.5、AC-9、12、26 的可见性。保留上下层和原节点判断，分别修布局与键盘焦点提示 |
| RULES | NEEDS WORK | UI-7 需要核查展开后的正文和可实际操作的位置。A11Y-1、2、5 与 F30 连同 NFR-6 要求键盘交接有效可见。按 TEST-1 补上述组合。未改计时、行动合法性、事件顺序或引擎边界，未发现 ARCH-1、ARCH-11 或 §6 未裁决规则被绕开的新增路径 |
| 安全与可见性 | PASS（本次差异） | `board-focus.ts:1–34` 只操作当前文档中的元素。`GameMenu.tsx:39–89`、`OnboardingHints.tsx:25–35` 处理本地焦点与关闭标记，未新增外部输入解析、拼接 HTML、授权、跨站请求、身份或草稿日志。`tests/e2e/action-keys.ts:7–66` 仍用本人的投影。未改变 FR-9、SEC-1/5/8 和 AI-5 的角色、死因、私聊、语音及复盘 reason 来源。继续保留投影和结构化字段断言 |
| 性能 | PASS（本次差异） | 关闭时有限次当前 DOM 查询，不在轮询热路径增加调用、请求或累积缓存。`tests/perf/first-paint.spec.ts:15–45` 三项检查覆盖入口拆分、客户端请求及五次冷开中位数 ≤2 秒。保留这三项，C-87 的墙钟风险另列 |
| 可维护性 | NEEDS WORK | 聚焦判断共用后两种回退顺序仍有 M04–M06 区分。投票确认的原生点击断言能定位提前确认，见 M09。建议把 `tests/e2e/action-keys.ts:214–225` 的可见性检查用于混合输入和身份卡场景，并把正文逐字检查扩到身份卡，补上当前只断言元素存在的空白 |

**冲突和下游。** 按 PRD、FEATURES、RULES、RFC、计划的顺序判定。B1、B2 依据当前要求，不等待后续视觉设计，也不改变玩家规则。沿用 C-118 对手机三段式底栏的处理，`styles/layout.css:214–215` 的 static 与 RFC 第 109 行早期 sticky 表述按现行可见性目标及后续处理说明理解。终局沿用 FR-53、F68 与 C-334，未要求终局重放旧结果。反查 016、021、022、025、032、033、035、036 的直接依赖，保留它们的接口和状态。未关闭 035 所跟踪的旧响应问题。C-374、C-375 记入索引 §8.173，不另作玩法裁决。

**未验证。** PRD 定义浏览器中的回合制游戏。`TEST-STRATEGY.md:491,569,572` 的 M-3（macOS VoiceOver 第一夜至首票听感）、M-6（真实手机软键盘与手感）本轮未做。AC-15 仅有自动断言。Playwright 的 WebKit、测试合成器、键盘重复与合成事件不能覆盖真实 Safari、真人听感、物理长按速率和实体输入法。未用付费模型或生产云配音。保留 C-124 关于人工记录的提示。

**不适用。** 本轮没有原生安装包、手柄、物理渲染帧预算、账号权限体系、数据库迁移、存档升级、离线同步或 SEO 的改动。

**交接。** 所有探针复原及第二套完整验证结束后，三处 HEAD、索引、空状态和 732 份摘要仍与上述起点相同。`git status --porcelain --untracked-files=all --ignored` 结合实际产物、时间和链接检查，仅见本轮依赖、构建、覆盖率、测试结果及脚本局诊断。f、p 的 games 文件分别 61、275 份，未发现旧输入。49120–49129 无遗留监听。两次正常 `git worktree remove` 均退出 0，登记消失。Windows 各留下 node_modules 下的 353 个目录和 675 个内部联接，没有文件，逐一核对移除前的目标后，按流程把两个残余目录整体移至回收站。另核对外层 2633 个临时文件的清单与摘要，复查原件、索引和工作树登记，再将本轮外层目录移入回收站。三次均确认了原始位置和原路径消失。 只在原件的本报告和 `RFCS.md` 记录本轮判断。未改原件实现、测试、规格、固化技能或暂存区，未提交或推送。

## Round 17 -- 2026-12-22

**Changes requested · Medium。** 在 `999ebc1` 上，本轮全量通过，C-374、C-375 原路径均已修复并有反向证据。另有两处短窗口阻塞影响查看身份和操作菜单，按 FR-14、FR-18、FR-54、F24、F40、UI-7、012 §2.2、§2.4 及 AC-9、26 请求返工。两处分别涉及手机主区分配和桌面卡片收缩，不需新玩法裁决。

### 阻塞项及复现

#### C-394 · 手机横屏到狼队投票后，只剩一道菜单和身份卡的上沿

1. 创建 720×360 的浏览器页面，从首页开种子 13 的离线演示，保持 7 号第一句播放。到狼队投票、能看到「选 2 号」和其余目标后，点顶栏「我的身份」。顶栏仍能辨认狼人身份，展开区却看不到目标和技能。无需修改页面或强制滚动。
2. 直接触控 104×36 菜单按钮中心，没有弹出菜单。再点顶栏收起身份，重新读取当前按钮中心后再次触控，也没有弹出。Chrome、Firefox 和 WebKit 合计 6 次均失败，新增玩家动作 0。三端按钮在展开时的横纵 10%、50%、90% 九点分别仅 3、3、0 点命中，收起后三端各 3 点。另用鼠标跑两遍，卡内按 End 后菜单中心分别落在页脚、页脚和列表项，均打不开。
3. 三端顶栏下的主区高度分别只有 12、10、5px。卡内高 12px，吸顶卡头高 36px。保持外层在自然位置，按 End，再按像素扫描卡内 151、154、151 个滚动位置，角色 0/5、目标 0/18、技能 0/11、队友 0/7。每字取非空白字符 Range 中心，以 `elementFromPoint` 命中该段或子元素为准。另测六个投票按钮各自 9/9 命中。
4. Tab 仍可到菜单，Enter 可打开。Escape 会回到有 3px 实线的按钮，但九点只中 3 个。Chrome 返回点中心仍不中，Firefox、WebKit 会将中心滚入窄缝。另遍历外层全部 383、385、390 个滚动位置，最多均只中 3 点。联动调两层滚动时 Chrome 和 WebKit 能逐字扫到技能，Firefox 仍为 0/11。该诊断不能证明用户能读到一行正文或正常触控。
5. 相邻场景也受影响。720×360 的女巫（种子 15）和预言家（4）均只剩 24、24、17px 主区，常规展开和滚动看不到目标及技能。女巫 844×390 仍可滚读全文，360×540、360×720 展开和收起后触控菜单共 12/12 成功。360×720 Firefox 的女巫卡在自然位置已可读全，按 End 会滚动外层，旧坐标失效，未将这个读数计为触控失败。

`src/client/styles/layout.css:5–15,166–182,214–229` 让固定视口的顶栏与操作区按内容占高，主行最小值为零。`src/client/styles/phone-discussion.css:5–12,69–109` 将卡片上限设到主区高度，又在同一行安放吸顶头和菜单。卡片开合都无法增加主区可见高度。建议给正文和常驻操作留出有效高度，允许过高的操作区或整体按需滚动。补 720×360 狼票实局，展开及收起都验菜单文字、触控中心与回焦，检查卡内能滚读完整一行、目标和技能。保留原有 360×720 播放与长发言对照。

#### C-395 · 桌面短窗口无法查看完整身份和药剂

1. 在 1024×600 从首页开种子 15 的离线演示，等女巫用药。身份和目标可见，技能列表、剩余说明及药剂文字被截断。将鼠标放在卡内滚轮下滚 650px，等 510ms 后三端卡片和侧栏的 scrollTop 仍为 0，三组文字依次为 0/14、0/12、0/8。菜单和九个可用的夜间按钮各有 9/9 点命中，未发动作。
2. 侧栏 clientHeight 和 scrollHeight 均为 192，卡片 clientHeight 139、scrollHeight 分别为 271、272、271。`src/client/styles/layout.css:186–204` 的侧栏可滚，但子项已随 flex 收缩，`src/client/styles/idcard.css:5–8` 用 hidden 裁掉卡内溢出。桌面顶栏展开入口又被 `layout.css:68–73` 隐藏。轮到用药时底部仍有动作提示，无法替代完整身份卡。
3. 1024×700 的药剂文字只有 4/8，1280×650 为 0/8。1024×768、1280×800 的五项各为 5/5、17/17、14/14、12/12、8/8。三端结果一致。既有样式分别可追溯到 `e941578`、`d969f80`，不归因于本次按键改动。按现行 012 §2.4 与 033 §2.3、AC-6 仍需保留完整卡片和技能状态。
4. 建议防止卡片内容被压入不可滚动区，或给完整卡片独立的键盘及指针入口。补横向断点时并测短窗口，核对药剂两项、余量和技能文字，换到预言家时覆盖历史查验，同时确认菜单和底栏操作可达。

**测试缺口。** `tests/e2e/action-keys.ts:318–366` 对首夜播放已有逐字检查，尺寸是 360×720。`tests/e2e/mobile-reading.ts:87–108` 的横屏路径围绕长发言与关闭操作。`tests/e2e/status.spec.ts:138–163`、`game.spec.ts:293–333` 检查列数、席位、卡片容器或打开入口，未约束上述过矮主区和桌面卡内尾部。因此原版全量通过与两项阻塞可同时成立。

### 待审输入、范围与独立检查

- 新上下文，未参与实现，未接收实现对话。原仓库 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`。分支 `codex/rfc-012-stage-and-focus`，`git rev-parse HEAD` 为 `999ebc1d3d9ef904316aceeb778887179f0e76ac`。初查 `git status --short --branch` 只有分支行，`git status --short --untracked-files=all` 为空。§2 的 012 为 Implemented，§3 和抬头唯一直接前置均为 011，已 Reviewed。按 RFC §5 的 29 项和测试策略全节复核，重点为上轮 C-374、C-375 和同一入口的相邻状态。
- 对照 §8.33 Files changed，`git diff HEAD^ HEAD --numstat` 共 9 个已提交修改，+410/-18。含 `src/client/use-dialog-input.ts`、`styles/global.css`、组件与浏览器测试、策略和历史记录。与第十六轮 `efe1c93` 相比 24 文件，+1486/-244。另查 `3d54cae` 带入的 App、手机身份状态、StatusBar、IdCard、SpeechFeed、GameStageColumn、手机样式及对应测试。未见未提交的新增、删除、暂存或未跟踪输入。
- 下文 `$t` 为 `C:\Users\10713\AppData\Local\Temp\h12r17-71c8a`。分别 `git worktree add --detach "$t\f" 999ebc1` 和 `git worktree add --detach "$t\p" 999ebc1`，实际传完整 SHA，两次退出 0，核对 `git worktree list --porcelain`。无补丁、手工拷入文件、旧构建和私密输入。f 只做全量，全部通过后才用 p 做探针。下文命令在对应副本根目录执行。脚本、日志、探针备份在两份工作树之外。
- `node "$t\check.cjs"` 三处比对 HEAD、空状态与相同的 736 个受控文件，包括二进制。按 SHA-256，`git ls-files --stage -z` 摘要 `57460e60cdc9968849538ff8df506be9a03d961305f04dfd9b46883dda87d258`。按 `git ls-files -z` 次序取非空路径，JSON 路径数组摘要 `06ddbe1194d96c14f0325312681131e9a0a9364fa1eca667102f351211e91ad5`。JSON 的 [路径, 文件字节摘要] 数组摘要 `c4e1bcceef28e1501b2437c97bc9270bb07a85012705a9c94ad454e1437c6b36`。
- Windows，Node v22.24.0，pnpm 10.33.0，HOWL_PYTHON 指向 Python 3.12.16，ffmpeg 和 ffprobe 均为 9.0.2。两处 `pnpm install --frozen-lockfile` 均退出 0，`Packages: +281`、`reused 281, downloaded 0`，8.4s 和 7.4s。锁文件与两处 `node_modules/.pnpm/lock.yaml` 均为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`，两份 .pnpm 各 283 项的名称排序 JSON 摘要均为 `7f91b5f33ed3c7665e51ccd0c23b4ea39a882f781d9c87c354c6aa208d8d4cee`。TypeScript 6.0.3、Vite 8.3.8、Vitest 5.1.0 和 Playwright 1.65.1。构建与测试配置在上述摘要内。
- 两副本各用独立 TEMP/TMP/TMPDIR（`$t\tmp-f`、`$t\tmp-p`）、npm/XDG 缓存、node_modules、Vite、dist、coverage、test-results、服务日志和内存对局。只读复用浏览器、工具与依赖来源。E2E_PORT / PERF_PORT 在 f 用 49120/49121，在 p 用 49122/49123。实局另起脚本服务，顺序占用指定端口。系统朗读全量与固定服务错峰。未修改项目时限、重试和并行度。

### f 的独立全量

| 命令 | 退出码 | 关键输出与检查范围 |
|---|---|---|
| `pnpm exec vitest run --project client tests/client/{game-menu,action-keys,app,key-result,reading-state,truth-modal}.test.tsx --maxWorkers=2`（花括号为六个单独路径） | 0 | `6 passed (6)`，`49 passed (49)`，9.75s |
| `pnpm typecheck` | 0 | tsc 对 tsconfig.json、tsconfig.server.json、tsconfig.client.json 逐个 --noEmit，无诊断 |
| `pnpm lint` | 0 | `eslint .` 无诊断 |
| `pnpm format:check` | 0 | `All matched files use Prettier code style!` |
| `pnpm test` | 0 | unit + client `168 passed (168)`，`1629 passed (1629)`，76.81s。meta `9 passed (9)`，`70 passed (70)`，75.80s |
| `node -p "JSON.stringify(require('./coverage/coverage-summary.json').total)"` | 0 | 行 1129/1165，96.90%。分支 890/996，89.35%。函数 288/292，语句 1247/1300。前两项均满足 TEST-2 |
| `pnpm build` | 0 | 客户端 `200 modules transformed`，`built in 190ms`。服务端 `92 modules transformed`，`built in 327ms` |
| `pnpm test:perf` | 0 | `3 passed (3.8s)`，首屏与构建扫描均执行。冷启动 5 次中位数 ≤ 2 秒，未把测试用例时长当成交互时间 |
| `pnpm test:e2e --list`、`pnpm test:e2e:all --list` | 各 0 | 两份均 `Total: 93 tests in 9 files` |
| `pnpm test:e2e` | 0 | `Running 93 tests using 1 worker`，`93 passed (6.9m)`。Chrome 53，Firefox、WebKit 各 20 |
| 设 HOWL_FAKE_AI=1 后 `pnpm selfplay --games=3 --seed=2 --out="$t\f-games"` | 0 | `成 3 / 败 0`，狼人胜率 66.7%，平均 153.0 条事件、0.1 秒 |
| `git diff --check HEAD^ HEAD` | 0 | 无输出 |
| `node scripts/verify-skills.mjs` | 0 | 21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过 |
| `node scripts/trace-check.mjs .` | 0 | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`，14 项跨 RFC 共享与 F45 延后 |

另从 p 运行 `node "$t\compare.cjs" f`，退出 0。通过 TypeScript AST 按项目、文件、分组、标题核对顺序，去掉位置与 @对比度 标签，比较两份清单和每条实际通过行。输出 `ordered old 34 34`（4be34b7），`ordered last 84 84`（3d54cae），`declared: 93, all: 93, ran: 93, ast: 93, miss: [], extra: []`。按逐条打印时间合计，八条原有短朗读路径 80.600s，新增 9 次 9.497s。首次查看比较结果的外层命令随后读了尚未生成的 beforeWeb.ndjson，读文件退出 1。对比本身已完成，定向实跑见下。

### 上轮阻塞项的实局复核与反向验证

p 的构建产物配 `scripts/e2e-server.ts`。脚本用 `node --import tsx "$t\real.cjs" <记录名> <长短> <引擎> <场景> <端口>`，只用本机脚本 AI 与内存局。Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2。每条新开页面，从 `/?home=1&seed=…` 选离线演示并确认，未替换游戏路由。受控浏览器语音在狼人局保持首句，猎人局通过短结束回调推进竞选。讨论长组 100 秒、短组 9.8 秒，狼票 60 秒，准备门槛和狼投延迟为零，遗言 3 秒。用请求监听计玩家动作，不把轮询、门闸消息计成动作。

**C-374 已关闭。** `beforeCard long chromium,firefox,webkit card 49124` 与 `afterCard`（其余参数相同）各退出 0，`DONE 3 3`。360×720 种子 13，首夜狼聊正在播，Shift+Tab 到顶栏，Enter 展开卡片。对每个非空白字取 Range 中心，先看身份与目标，按 End 滚到卡内末尾再看技能和队友。两轮每端分别命中 5/5、18/18、11/11、7/7。保持展开，按两次 Tab 到菜单，Enter 打开，Escape 关闭后等 420ms。按钮实际获得焦点，有 3px 实线，横纵 10%、50%、90% 九点均命中，点击中心重新打开。再关菜单和卡片，焦点还给顶栏，收卡后菜单仍 9/9、实点能打开。首尾均只播第 1 条且 speaking 为真，动作 0。

| 引擎 | 展开宽×高 | 按钮 x,y 与宽×高 | 撤回布局后的文字与菜单 |
|---|---|---|---|
| Chrome | 344×104 | (242,158) 104×36 | 0/5、0/18、0/11、0/7。按钮 0/9，实点未开 |
| Firefox | 344×104 | (242,158) 104×36 | 同上 |
| WebKit | 337×104 | (235,165) 104×36 | 同上 |

B1 在 `src/client/styles/phone-discussion.css:69–129` 单处移去展开卡片、菜单与舞台分行的连续规则块，保留其余样式。三端项目用例在 `tests/e2e/action-keys.ts:314,335` 命中 `Expected: true / Received: false`。实局额外脚本第一次亦退出 1，但 Chrome、WebKit 实点被遮挡处后语音序号变 2，Firefox 在之后的收起对照中 Tab 不到菜单。未把后续失败当作三端点击断言证据。把点击观测和断言移到收起对照前，单独用 `recheck.cjs` 重做。改动前后原版均 `DONE 3 3`，撤回后 `DONE 0 3`，三个引擎都直接在 `menu center click` 失败，上表为这组数据。收起对照取原版实局。

**C-375 已关闭。** `beforeFocus short firefox wolf,hunter 49125` 和 `afterFocus` 均退出 0，`DONE 2 2`。360×720，种子 13 首夜鼠标点狼聊，再只用 Escape 开菜单，转狼票后 Escape。种子 2 用鼠标过竞选，天亮按 Enter 后直接从自动聚焦的遗言框按 Escape，等开枪再 Escape。两条路线菜单自身和返回点都具备 3px 实线。220、550、1100ms 的返回点都是常驻菜单按钮，三次 9/9 命中。原生 `:focus-visible` 全为 false，键盘标记为真。Enter 重开、Escape 回退后同样可见。狼聊和猎人自输入框起新增 /actions 均为 0。

B2 在 `src/client/styles/global.css:134` 只去掉 `:where([data-board-keyboard]) :focus,`。Firefox 两种实局均在 `ring/target` 失败，`DONE 0 2`，位置、焦点及 9/9 命中保留，但菜单与三次返回采样均为 `outline-style: none`。项目用例 `鼠标点狼聊` 同时在 `tests/e2e/action-keys.ts:230,270` 报 `reachable: true`、`ring: false`。

**遗言模拟路径的差异。** 相同 B2 下，项目用例 `鼠标点遗言` 仍绿。用 `recheck.cjs` 注册只读 focusin 观测，调用项目导出的 `checkMenuFocus(page, 'last-words' 或 'chat', true)`，分别记录原文、同处撤回和恢复。三次均见模拟遗言的输入框、菜单和返回点原生 `:focus-visible` 为 true。模拟狼聊的输入框为 true，菜单和返回点为 false。保留补充选择器时两条各 2/2，撤回后 1/2，仅狼聊红。该模拟遗言路径的原生轮廓在撤回后仍可见，实局的竞选与天亮自动移焦有不同结果。保留一条无额外点按或 Tab 的实局猎人回归会更稳。

**相邻对照。** 同一 real.cjs 用 `original long chromium,firefox,webkit original 49124` 重做上轮连续 Escape，退出 0，`DONE 3 3`。第一次先收身份卡，第二次打开菜单，再关后收起状态点击正常。未按 End 时底部尚不可见，保持展开的证据用前述 Enter 路径。另用 `wide short firefox wolfWide,hunterWide,wolfTypeTab,hunterTabEnter 49125`，退出 0，`DONE 4 4`，含 1280×800 两实局和手机输入、Tab、Enter 对照。三次采样有圈且未发额外动作。

**短屏实测命令。** 先用 real.cjs 的 `matrix short chromium vote,witch,seer 49126` 顺序改变视口，退出 0，`DONE 3 3`。随后每条新开页面，用 `node --import tsx "$t\<脚本>.cjs" <记录名> short chromium,firefox,webkit <场景> <端口>` 做下表测量。各退出 0 表示已采到结果，行为判断见 C-394、C-395。全组新增玩家动作 0。

| 脚本、记录与端口 | 场景参数 | 实测输出 |
|---|---|---|
| short，shortA，49127 | witch-720-360,witch-1024-600,witch-360-720,witch-1024-768 | DONE 12 12 |
| short，shortB，49128 | vote-720-360,seer-720-360,witch-844-390 | DONE 9 9 |
| shortplus，shortC，49129 | witch-1024-700,witch-1280-650,witch-1280-800,vote-720-360 | DONE 12 12，含菜单还焦、双层滚动检查 |
| shorttouch，shortD，49127 | vote-720-360,witch-720-360,witch-360-540,witch-360-720 | DONE 12 12，开启 hasTouch，按当前中心坐标 touchscreen.tap，先展开再收起 |

### p 的定向命令与恢复核对

临时驱动以清单中的受控字节为起点。`node "$t\mut.cjs" check '.*' check` 退出 0，定位 36 处。`node "$t\mut.cjs" <suite 或 mut> <正则> <记录名>` 对每组依次跑 suite、mut、suite。浏览器组 `^(B[12]|A08|A09|A10)$` 使用 beforeWeb、redWeb、afterWeb。其余组 `^(?!B[12]|A08|A09|A10)` 使用 beforeUnit、redUnit、afterUnit。六个驱动命令均退出 0。每次先确认 HEAD、索引和干净状态，备份目标当前字节，确认替换位置唯一，写入后比完整 SHA-256、唯一差异路径及 numstat。finally 中核实变异和备份摘要，回写、重读、核对原摘要和空状态。每条负例独立启动进程。下表列摘要前 8 位，箭头左端同时是恢复后的值。

| 组别和实际子命令 | 改前 → 恢复后（退出码均为 0） |
|---|---|
| `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --grep '首夜听狼聊\|鼠标点狼聊\|鼠标点遗言\|狼聊结束后\|遗言结束后'` | 15 passed (22.9s) → 15 passed (24.1s)，三端各五项 |
| `node scripts/test-e2e.mjs tests/e2e/game.spec.ts --grep '360px 视口没有横向滚动\|1100×800 桌面布局\|手机视口下输入区不遮挡状态条' --project=chromium` | 3 passed (15.5s) → 3 passed (15.3s) |
| `node node_modules/vitest/vitest.mjs run --project unit <路径> --reporter=verbose --maxWorkers=2`。路径为 tests 下 security/no-hardcoded-terms 与 server/{game-loop,channels,phase-timer} 各加 .test.ts | 4 文件，110 passed (2.63s) → 110 passed (1.50s) |
| 同上，`--project client`。tests/client 下 action-keys、game-menu、sheriff、components、result-batches、turn-status、game-state、a11y、app、voice-stage、wolf-chat、wolf-vote、last-words、settlement、playtest-ui，各加 .test.tsx，game-state 用 .test.ts | 15 文件，175 passed (20.38s) → 175 passed (16.67s) |

浏览器负例逐条用同一命令，换下表中的 --grep。B1 跑三端，B2、B3 加 `--project=firefox`，A08 至 A10 仍用 chromium。Vitest 负例只跑对应单文件并加列出的 `-t`，标「整文件」的无 -t。表中 A 编号对应 §5 同号 AC，P 为焦点边界。源码相对 src，测试相对上述目录。各变异的目标测试退出 1，列出实际失败数及断言。前后通过数包括表中每个红例，在 p 用 `node "$t\match.cjs"` 按完整测试名再核，退出 0，`BEFORE 285 AFTER 285 RED 39 distinct 36 missing 0 []`。另按精确字节核对 39 份备份，`redUnit all verified 31`、`redWeb all verified 5`、`extra all verified 2`、`b3 all verified 1`。共 37 种改动，B1、B2 各单独补做一次。

`node "$t\extra.cjs" mut '^B[12]$' extra` 两侧和每次注入后均 `node node_modules/vite/bin/vite.js build`，均退出 0。两侧分别跑 `node --import tsx "$t\recheck.cjs" <记录名> long chromium,firefox,webkit card 49124` 和 `... short firefox fakeH,fakeW 49125`，各退出 0，B1 和 B2 对应的负例各退出 1。为区分选择器覆盖和真实掉圈，另以 `node "$t\b3.cjs" mut '^B3$' b3` 只在开枪时清除返回按钮轮廓。前后用 browsers.spec.ts 同命令、同过滤、Firefox，1 passed (6.8s) → 1 failed → 1 passed (6.4s)。B3 证明模拟遗言断言能发现开枪时实际无圈，不能代替 B2 的实局撤回。

### 逐项验收与反向断言

除另标阻塞、人工范围外，表中检查在原版和恢复后均通过。「通过」只覆盖列明的自动检查和本轮浏览器实测，不代表所有设备均已验证。

| 项目 | 单处变更与 SHA-256 | 负例过滤 | 实际失败数、断言及同项检查 |
|---|---|---|---|
| B1 | `client/styles/phone-discussion.css:69` 撤回展开布局块 `8654a266→39d1670d` | `首夜听狼聊` | 3 项。action-keys:314,335 字符中心 true 收到 false，详见 C-374 |
| B2 | `client/styles/global.css:134` 去补充焦点选择器 `9eff15d9→1c24c8f4` | `鼠标点狼聊\|鼠标点遗言` | 1 项。action-keys:230,270 狼聊 ring 为 false。模拟遗言 1 项通过，详见 C-375 |
| B3 | `client/styles/global.css:134` 只去开枪返回按钮轮廓 `9eff15d9→f6f7f298` | `鼠标点遗言` | 1 项。action-keys:230,270 遗言返回 ring 为 false |
| P1 | `client/use-dialog-input.ts:40` 按键不置标记 `a2c81a02→cfdccbcc` | `按 Esc 显示` | 1 项。action-keys:35，false 应为 true |
| P2 | `client/use-dialog-input.ts:60` 指针不清标记 `a2c81a02→4f3de219` | `按 Esc 显示` | 1 项。action-keys:37，true 应为 false |
| P3 | `client/use-dialog-input.ts:102` 卸载不清标记 `a2c81a02→d32a08ea` | `按 Esc 显示` | 1 项。action-keys:41，true 应为 false |
| P4 | `client/board-focus.ts:13` 聚焦后无条件成功 `13abcbe0→c7fe42cc` | `聚焦失败` | 1 项。game-menu:130，焦点落 BODY，未回常驻按钮 |
| P5 | `client/components/OnboardingHints.tsx:69` 收引导不通知帮助页 `e5ed7c37→28417a2f` | `帮助页接手` | 1 项。game-menu:149，焦点落 BODY，未回帮助 |
| A01 | `client/components/StatusBar.tsx:124` 警长改为 1 票 `dad874eb→2cf2baf5` | `状态条显示警长` | 1 项。sheriff:517 找不到 3 号 1.5 票。status-handoff:16–50、status.spec:73–163 核模式、天数、身份入口及警徽前后。短屏详情见 AC-9 |
| A02 | `client/components/TermHint.tsx:36` 去掉描述关联 `10eaa6f2→fed0e0a7` | `aria-describedby` | 1 项。components:99 收到 null，期望提示 id。menu-interactions:108–189 核八词悬停、聚焦、点按、逐字命中及切词 |
| A03 | `client/components/OnboardingHints.tsx:57` 硬写「刀」 `e5ed7c37→0ed6b959` | `术语标签字面量` | 1 项。security/no-hardcoded-terms:76 命中 OnboardingHints。a11y:451 对照八个词头 |
| A04 | `client/components/SpeechInput.tsx:43` 用提示初始化草稿 `504caeec→2520010d` | `提示独立于输入值` | 2 项。result-batches:121 普通发言和遗言的值均非空，另验提示关联 |
| A05 | `client/components/OnboardingHints.tsx:71` 关闭时存 0 `e5ed7c37→2d43235e` | 整文件 | 1 项。components:116 收到 0，期望 1，同例重挂载核消失 |
| A06 | `client/board-presentation.ts:53` 不标记当前发声者 `2f3787f4→a4a2a9a1` | `补听 5 号` | 1 项。turn-status:206 正在播的座号 [] 应为 [5]。另看交接前后、竞选、出局、主桌和菜单，含 result-batches.spec |
| A07 | `client/game-state.ts:137` 发言取全部日期 `66fcf5bc→ea265d17` | `第二天开始` | 1 项。game-state:162 次日收到 [1,2,3]，期望 []，同文件核日首座及事件顺序 |
| A08 | `client/styles/layout.css:5` 根宽至少 410px `8c928433→ceff2e31` | `360px 视口没有横向滚动` | 1 项。game-layout:15，360 宽溢出 50px，要求 ≤0 |
| A09 | `client/styles/layout.css:177` 桌面改成单列 `8c928433→b0f0f14a` | `1100×800 桌面布局` | 1 项。game-layout:30 收到一列 1068px，预期两列。原版断点、主屏九席及菜单只读席位通过。完整卡片及直接操作失败，C-394、C-395 阻塞 |
| A10 | `client/styles/layout.css:214` 发言底栏上移 72px `8c928433→c832587f` | `手机视口下输入区不遮挡状态条` | 1 项。game-layout:230 重叠 64px，要求 ≤0，同例检查状态、计时和实际命中 |
| A11 | `client/use-dialog-input.ts:8` 按钮放行重复按键 `a2c81a02→94894511` | `按钮拦住` | 2 项。action-keys:50，Enter 和空格均未被拦截。game-keyboard:28 起真 Tab、发言至投票、换行和连发，核点击及动作 0→1 |
| A12 | `client/styles/global.css:136` 公共焦点改 none `9eff15d9→1563f757` | `焦点可见` | 2 项。a11y:72,79 无替代且缺可见轮廓，B2、B3 补实际返回。横屏焦点虽有样式但被剪裁，见 C-394 |
| A13 | `client/styles/global.css:35` 次要字改 #eee `9eff15d9→6ecd93af` | `双态对比度` | 1 项。a11y:155 白天 muted 显示 1.1015，低于 4.5。另验昼夜实际文字与背景合成 |
| A14 | `client/components/StatusBar.tsx:97` 不渲染倒计时 `dad874eb→caff55ba` | `remainingSeconds=90` | 1 项。app:284 空串缺 90，key-result:216、last-words:320 核阵营和生死文字 |
| A15 | `client/App.tsx:193` 公告不带舞台状态 `42e1105e→571f1603` | `补听 5 号` | 1 项。turn-status:212 只读轮到 1 号，漏 5 号播报。另验计时变化不重复播整条。实际听感未验证 |
| A16 | `server/game-loop.ts:51` 已运行仍回启动成功 `55b93a00→2117a24c` | `重复 POST` | 1 项。server/game-loop:212 第二次返回 202 应为 200。:52–176 及 release-and-entry 核真实入口、FINISHED 和连续 seq |
| A17 | `server/orchestrator.ts:1042` 撤掉轮次复查分支 `82538b36→39b2490b` | `路由写入后编排层跳过` | 1 项。server/channels:758 路由写入后再次 SPEECH，在 orchestrator:1177 抛 PHASE_MISMATCH，DAY_VOTE 拒收，伴 1 个未处理拒绝。变异提前中止，原版和恢复后执行到 :968–975 的唯一写入检查 |
| A18 | `server/config/phase-timers.ts:32` 狼聊改 50 秒 `407a0541→fd64c306` | 整文件 | 4 项。server/phase-timer:29,58,122,154，50 应为 100。另验 20/120、覆盖及无计时相位，speech、turn-gate 核 /timer、410 和起点 |
| A19 | `client/App.tsx:134` 心跳改 6 秒 `42e1105e→879200b3` | `blocked 期间每` | 1 项。turn-status:282，5 秒时仅 1 次，期望大于 1。server/turn-gate 检查阻塞不读、放行起点、暂停恢复及刷新 |
| A20 | `client/components/GalgameStage.tsx:207` 舞台不接 Enter `9b6c6fa2→474336bd` | `队列空后发 played` | 1 项。voice-stage:307 仅两句，缺第三句。voice-gate、voice-wait-placement、voice-visibility 及 voice、voice-tts 浏览器用例核自动、心跳、超时、降级与可见范围 |
| A21 | `client/components/NightAction.tsx:104` 提前解锁准备 `832f2455→8efbb496` | 整文件 | 2 项。wolf-chat:30,145，30/5 秒门槛前按钮已可用。wolf-chat-room、strengthen 核多条、空消息 400 及早结算 |
| A22 | `client/components/GameFooter.tsx:249` 确认发成未确认 `c6726765→100e401b` | `确认提交` | 1 项。wolf-vote:140 提交对象 confirmed 错误。engine/wolf-vote 与 server/wolf-vote-visibility 核锁定、到点、重投和可见性 |
| A23 | `client/components/GameFooter.tsx:175` 移交固定 9 号 `c6726765→3bc4d5a1` | `移交给存活` | 1 项。sheriff:387，期望给 2 号。sheriff-integration 另核参选、退水、PK、移交、撕徽和发言顺序 |
| A24 | `client/components/GameFooter.tsx:93` 排除已死者的遗言框 `c6726765→8c1f1d45` | `死者轮到自己时` | 1 项。last-words:297 缺遗言入口。engine 与 server/last-words 核死者顺位及猎人先遗言后开枪 |
| A25 | `client/components/ResultModal.tsx:15` 入夜提示提前 1ms `c9ecfb01→5e154997` | `同一入夜重渲染` | 1 项。result-batches:61，1999ms 已调用 1 次。key-result、result-batches.spec、dialog-gestures 核公开与私有、正反 Tab、叠层、阻塞、还焦和防穿透 |
| A26 | `client/components/GameMenu.tsx:53` 取消初始聚焦 `4d3db179→c50ac1f1` | `打开后初始焦点` | 1 项。game-menu:61 仍在入口，未到对话框。P4、P5、B1–3 及 menu-interactions 覆盖五页签、设置、焦点循环、回退和草稿。短屏菜单直接操作失败，C-394 阻塞 |
| A27 | `client/use-game-session.ts:120` 刷新提前 1ms `e4eccd62→9b79ae02` | `宽限届满` | 1 项。settlement:70，2999ms 已见按钮，恢复后 3000ms 可用。server/playtest-regressions 核截止后合法默认动作 |
| A28 | `client/components/SpeechFeed.tsx:243` 改掉降级文字 `daa905a2→0b4d8848` | `degraded SSE\|committed DEGRADED` | 2 项。app:205,262 实时与落盘两处缺标记。use-stream、app 核三次连续警告一次及刷新保留 |
| A29 | `client/components/VoteInput.tsx:104` 回执不再标明目标和锁定 `63175f80→a0f71b0b` | `投票回执` | 1 项。playtest-ui:17 缺投给 3 号的锁定文字。shared/domain、actions、events 锁 27/18/39，ai-mode、playtest-ui、game.spec 核模式、竞选、跟随与推进 |

### 五个维度与适用范围

| 维度 | 判断 | 发现和建议 |
|---|---|---|
| RFC 符合性 | FAIL | §2.2、§2.4、AC-9、26 尚有 C-394、C-395。遵循 PRD 与 F24、F40，横屏仍要可读可点。沿用 D63 的九席和菜单只读席位，D64 的交接状态，C-334 的终局优先。未发现新增玩法或与 011 投影接口不兼容之处。建议先修主区和卡片，再重做两端实局。 |
| RULES | FAIL | UI-7 实际裁切和命中失败。检查 use-dialog-input.ts:8–104、global.css:134–138 和改动清单，未见新增引擎依赖、绕开 §6 或 ARCH-11 的判定、引入新依赖或改动日志约定。保留 STYLE-1 至 7 的边界及卸载清理。 |
| 安全 | PASS | 本轮为浏览器客户端，IdCard.tsx:17 起依赖 ProjectedContext，按键状态只记录输入方式。SEC-1、5、8 与 AI-5 的边界不变。项目投影视图、语音可见性、路由、构建扫描测试通过。没新增外部取数、HTML 注入点、鉴权入口或跨站写路径。建议保留投影、私有信息与语音联合检查。 |
| 性能 | PASS | 3 个性能用例通过。只在既有按键事件中切换标志，回收时撤走监听，未引入逐帧轮询、额外网络请求或逐席查询。修布局时优先用可滚动结构，避免高频测量。 |
| 可维护性 | NEEDS WORK | 第十六轮后的文件说明与提交范围相符，本次改动的前端及测试文件未逾 400 行。tests/e2e/action-keys.ts:230–270 能验证轮廓，模拟遗言依赖原生焦点启发式。非阻塞建议保留种子 2 的实局入口，抽出不同高度共用的文本与命中检查。 |

**未验证（unverified）。** 产品为浏览器游戏。按测试策略 012 末尾及 M-3、M-6，Windows 上未验证 macOS VoiceOver 从首夜到首票的真实听感（AC-15），也未用实体手机、真实 Safari、实体键盘长按和系统输入法做人工复核（AC-8 至 12、25、26），沿用 C-124 的人工范围说明。WebKit、触控模拟和键盘事件覆盖只按实跑口径记录。没有调用付费 AI 或真实云端 TTS，外部服务质量未验证。原生安装、手柄、账号权限、数据库迁移、SEO 与离线同步均 N/A，本轮没有对应产品入口或变更。

### 隔离与交接

- 按 SUBAGENT-REVIEW §3 采用双副本例外，省去恢复后第二次全量。同一干净提交、隔离的可写环境、先通过 f 全量、p 逐条注入和按字节核验、恢复后重跑相同目标，条件均满足。撤回后仍绿的模拟遗言和 B1 附加观测已分别用实局及单独探针解释，项目检查无基线失败或不稳。最后从 p 再跑 `node "$t\match.cjs"` 和 `node "$t\compare.cjs" f`，均退出 0。
- 复查原件、f、p 的 HEAD、空状态、索引、736 个受控文件和安装锁，三处输出与开头相同。49120 至 49129 留存监听为 0。`git status --porcelain --untracked-files=all --ignored` 配合不跟随链接的逐项检查，f、p 实际生成的依赖文件各 16999、16715，dist 各 98，游戏诊断各 59、85，test-results 各 1，f 另有覆盖率 1。无其他输入。
- 原件执行两次 `git worktree remove` 均退出 0，登记消失。各只剩 node_modules 下的空目录及内部联接，0 文件、354 目录、675 联接，联接清单与移除前一一相同。核实路径后整目录入回收站。复查原件、暂存区、登记、剩余路径，再核本轮外层目录 1570 个文件、0 链接，两次清单摘要相同，整体入回收站。三次均核实原始位置及原路径消失。
- 仅追加本报告和更新 RFCS.md。记录前两文件 SHA-256 分别为 `2b917c17ff778b3df468d99022556c12afe0927f9bf8f132133ecfe9b73a9440`、`0620f2accf529c0db2603fc77a7380308310cc43be4ce89e82348ccfc36fdb80`。其余 734 份文件的路径及字节摘要为 `72dbb788f82d2ab8dac5718db2c541232a790248a78c4d547e3e48c9c2b878d6`。未修改原件实现、测试、规格、固化技能和暂存区，未提交、推送、合并或删除任务分支。

## Round 18 -- 2026-12-22

**Changes requested · Medium。** 在 `90b99ab` 上，首夜横屏查看身份时可以操作菜单，矮桌面也能完整查阅女巫的技能、余量与药剂，C-394、C-395 通过双向复核。矮桌面同时出现长发言和实时提示时，讨论正文被挤至零高。手机横屏还有两种浏览器在展开记录后看不到原先能读到的发言，C-396、C-397 请求返工。

### 阻塞项

**C-396 · 桌面短窗口，长发言和实时提示挤掉了旧发言。** 玩家能点开记录，也能用 Tab 到达列表，但滚到底仍看不到 2 号先前说了什么。依据 FR-18、54、F40、UI-7、012 §2.4、AC-1、9、11 及 C-308 判为阻塞。

1. 在 B 的待审字节上按 `tests/e2e/mobile-reading.ts:33–68` 安装受控事件流，用 `tests/e2e/speech-fixture.ts:61–146` 的 `openLongSpeech(page, 'wolf', 'thinking')`。2 号已说完，3 号的长句保持播放，发出 `{type:'thinking', seat:4, id:4}`。把窗口从 360×720 调到 1024×600。点「收起记录」，再点「展开记录（1）」。把焦点放回展开按钮，按两次 Tab、End，再于主区右缘滚轮下滚 800px。另送同一席的 `error`、`done`。将角色改为 `villager` 重做。使用同一受控投影和语音替身，未改产品或测试。
2. `node "$T\extra.cjs" detail full` 采样退出 0。三端、两种身份、九个尺寸共 54 组。1024×600 与 1280×650 两种身份，以及 1024×700 狼人，共 15/15 组在初始、重开、键盘、滚轮和连接波动时列表均高 0px。以 Chrome 1024×600 狼人为例，主列高 307px，台词区 275px，记录总高 120px。标题 26px、标签 32px、思考提示 36px，加上间距和内边距后，列表可见高 0px、内容高 51px。外层已滚至 103/103，列表自身 51/51，焦点为 `.feed__list`。2 号的 32 字仍在页面里，20px 高的正文行左、中、右三点均未命中。切到连接波动提示相同。
3. 对照组 1100×800、1280×800 两种身份在三端均能看见整行。1024×700 村民列表还有 23px，不并入零高样本。提示结束后，1024×600 的列表恢复到 26px。下述 `before2 full` 和 `after2 full` 还固定外层在底部，逐像素扫过列表内部滚动范围。三端狼人各三个矮桌面尺寸在思考、重开与报错时均无完整正文，提示结束后能滚读。以上没有产生游戏动作。
4. `src/client/styles/stage.css:6–29,206–215` 固定整列高度，舞台不能压缩，记录下限 120px。`styles/layout.css:239–241` 可滚动舞台列。`styles/game.css:5–14,150–165,187–196,256–273` 中的标题、标签和提示占去空间，正文允许缩到 0。`components/SpeechFeed.tsx:164–170,198–203,256–264` 仍把列表作为可聚焦目标。建议让有内容的列表总能容下一整行可读文字和必要间距，保留提示和主列纵向滚动。把上述三种高度及开合、Tab/End、滚轮、报错和恢复补入三端检查，直接断言正文行可见且可命中。

**C-397 · 手机横屏，重新展开记录后正文留在主区外。** Firefox 和 WebKit 上，玩家刚才还在看上一位的发言，点收起、再点展开，必须额外滚动才能重新看到正文。FR-51 明确要求手机短屏展开后直接看到正文，另据 FR-18、54、F40、UI-7、012 AC-9、032 AC-2 和 C-308 判为阻塞。

1. 沿用 C-396 的 3 号播报与 4 号思考。设为 720×360 或 568×320。在 `.app__main` 距右 15px、距顶 16px 处下滚 840px，核实已有一行正文完整可读。按 `.feed__toggle` 的实际中心坐标触控收起，等 450ms，重新测中心，再触控展开。等 450ms 和一次 180ms 采样间隔，不滚动、不自动定位正文。随后在同处再下滚一次。用鼠标实点重复，另测 360×568 和 360×720 竖屏。
2. `node "$T\tap.cjs" tapped full` 采样退出 0。三端、两种身份、四个尺寸、两种输入共 48 组。各次开合按钮均 9/9 命中，`aria-expanded` 从 false 回到 true。按正文 Range 与全部裁切祖先求交，并在行中心高用 `elementFromPoint` 核对左中右三点。Firefox 和 WebKit 横屏 16/16 组展开后正文 0/3，再滚一次全部恢复。720×360 狼人触控时，列表自身仍高 52px，主区只到 110.82/199、117/205px。再滚到 198.73/199、205/205px 时整行均 3/3。Chrome 横屏 8/8 与三端竖屏 24/24 直接可读。均无游戏动作。
3. `src/client/components/SpeechFeed.tsx:82–101,116–123,164–170` 维护列表内部位置，手动开合只改折叠状态和通知已读。`styles/phone-discussion.css:5–31,64–68,162–172` 与 `styles/layout.css:166–175` 把整列滚动交给主区。折叠期间主区滚动范围缩短，重新展开后没有保证正文进入视口。建议只在玩家主动展开且原先阅读行被遮住时，最小幅度调整外层可见范围，保留列表内部阅读位置、当前焦点和新消息计数。补横屏真实坐标触控与鼠标开合用例，在任何辅助滚动之前断言正文可读。
4. `tests/e2e/mobile-reading.ts:84–100,105 起` 旋转时验证身份和菜单，回到竖屏后才查正文，开合主要覆盖 360px 宽。`tests/e2e/identity-window.ts:170–208` 的矮桌面测夜间身份卡。现有用例未同时约束这两处长发言、提示与记录的组合，故项目全量通过仍有上述失败。

### 范围与输入

独立上下文，未参与实现，未见实现对话。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，分支 `codex/rfc-012-stage-and-focus`，`git rev-parse HEAD` 为 `90b99ab2f77ea4bff060f75dc979e00e1c9d0f47`。`git status --short --branch` 只有分支行，`git status --short --untracked-files=all` 为空。RFCS.md §2 的 012 为 Implemented，§3 与 RFC 抬头的直接前置均为 011，已 Reviewed。按 §5 的 29 项、`TEST-STRATEGY.md:461–495` 和上轮两处阻塞复核。未将工作分支上其他产品 RFC 视为本轮签核对象。

- 从 §8.3、§8.26 至 §8.34 的变更清单查到客户端、服务端和测试。比对 `git diff HEAD^ HEAD --stat` 共 12 个已提交文件，+722/-8。新增 `short-table.css` 和 `identity-window.ts`。改动包括 IdCard、global、layout、idcard、action-keys、browsers、测试计划、规格、索引及上一轮报告。上一轮报告随返工提交落库，§8.34 已说明。没有补丁、删除或待导入新文件。
- 在系统临时目录 `C:\Users\10713\AppData\Local\Temp` 下用 `git worktree add --detach` 创建 `r18-a-f4c8`（A，全量）与 `r18-b-f4c8`（B，定向正反验证）。`git worktree list --porcelain` 核对两份登记。独占目录 `r18-c-f4c8`（T）存核对脚本、备份和输出。仅在 B 试错。
- `node "$T\verify.cjs"` 校验三处 HEAD、空状态、`git ls-files --stage -z`、`git ls-files -z` 和逐文件 SHA-256。每处 738 份。索引摘要 `eeb21110627cab59784b16fd87e6fab01fc9ab62bbadd03be6fe63dc8c0247d3`，路径表摘要 `7509edc59d816d38fd9304054d14a070e5a4e3688f234f4b349f3e4a02fb7526`，路径与字节摘要表 `11ab07e2ae4da2da2d377250b6fef54ab82f9ae1cae5f6fdc907863096ccb711`。三处一致，含二进制、构建和测试配置。
- Windows、PowerShell 7.7.0、Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg 9.0.2。A、B 各自 `pnpm install --frozen-lockfile` 退出 0，各自 `node_modules/.pnpm/lock.yaml` 与 `pnpm-lock.yaml` 的 SHA-256 同为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。各自 TEMP、TMP、npm 缓存、XDG 缓存和 Python 缓存指向 T 下不同子目录。依赖安装目录、构建、报告、游戏日志和内存对局分别隔离。A 端口 49120、49121，B 49124、49126。仅复用只读工具和依赖来源。

### A 实跑

各项串行、无测试筛选，全部退出 0。以下节选标准输出，未粘贴对局日志。Node 有 UNDICI-EHPA 实验性代理提示，浏览器有 FORCE_COLOR 覆盖 NO_COLOR 提示。

| 命令 | 关键输出 |
|---|---|
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint` | `eslint .`，无诊断 |
| `pnpm format:check` | `All matched files use Prettier code style!` |
| `pnpm test` | `Test Files  168 passed (168)`，`Tests  1629 passed (1629)`，81.82s。meta `Test Files  9 passed (9)`，`Tests  70 passed (70)`，83.81s |
| meta 内的 `pnpm exec vitest run --project unit --coverage` | 自读 `coverage/coverage-summary.json`，行 1129/1165（96.9%），分支 890/996（89.35%），均达 TEST-2 |
| `pnpm build` | 前端 `200 modules transformed`，`built in 200ms`。服务端 `92 modules transformed`，`built in 316ms` |
| `pnpm test:perf` | `3 passed (3.8s)`，入口、客户端全产物和五次冷启动交互中位数 ≤2s |
| `pnpm test:e2e` | `Running 99 tests using 1 worker`，`99 passed (6.9m)`。Chrome 55、Firefox 22、WebKit 22。夜间两例为第 10、11、65、66、87、88 项。无跳过 |
| `node scripts/verify-skills.mjs` | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。F3、4、5、6、8、9、10、14、19、26、31、58、60、65 跨 RFC，F45 暂缓。F26 与 018 共用发言进度 |
| `git diff --check` | 无输出 |

本轮没有改变无 UI 对局或批量统计，不另跑 `pnpm selfplay`。AC-16、17 由实际入口与路由测试覆盖。游戏类型为 PRD Product Type 的 game + web app。按规则 §1，原生平台认证、帧预算与专用手柄、存档版本迁移、账号与按资源授权、SEO、离线和多端同步均 N/A。

### B 上轮两项阻塞的双向复核

先通过 A 全量。B 的每条探针先保存待审字节，核对唯一命中或整块替换，重读文件比较 SHA-256，实跑后在 finally 中回写备份，逐条核对恢复摘要。下表箭头为每次实际输入和注入后的 SHA-256 前九位，恢复值均与箭头前相同。探针内的浏览器测试每次重建，不复用旧服务。反向测试退出 1，记录脚本完成且恢复成功退出 0。

- `node scripts/test-e2e.mjs browsers.spec.ts --grep 夜间查看身份` 先 `6 passed (22.2s)`，下表六次单独变异后 `6 passed (23.0s)`，两次退出 0。定向筛选“横屏”为 `狼票、用药和查验能滚读整张卡`，“桌面”为 `矮桌面用滚轮和键盘`，每次三个引擎。生成投影的过程在 `tests/e2e/identity-window.ts:8–68`，手机另查选人暂存、旋转、查验历史，桌面另查滚轮、Tab、End、可用按钮与未发动作。
- 三端分别为 Chrome 158.0.8127.108、Firefox 159.0 和 WebKit 27.2。另用 `node "$T\real.cjs" before2 full` 和 `after2 full` 从首页主动选择离线演示。由 B 的 `scripts/e2e-server.ts` 监听 49126，`HOWL_FAKE_AI=1`，讨论 9800ms、狼票 90000ms、AI 准备与投票延迟 0。网页实际请求 `/actions` 计数。文字按非空白字符 Range 中心与 `elementFromPoint` 逐字核对，分段滚动只改卡片本身，指针以按钮宽高 10%、50%、90% 九点及绝对坐标中心实测。
- 附加实局的初次尝试 `before full` 里，单独用 tsx 装载测试助手时，编译后的语音替身引用了浏览器没有的 `__name`，首句没能保持，可能走原生语音。发现 `__voiceCount` 缺失和 7 号不在播，停止该次三个测试浏览器，临时脚本退出 1，未把这次读数计为通过。检查助手转译文本后只给临时脚本补齐函数名助手，在点击开局前核实计数为 0 且受控接口存在。此后种子 13 的正式复现均验证 7 号在播、计数 1、当前区为狼队投票。项目自带浏览器运行器未出现这个问题。

| 探针 | 单处注入 | 定向实际失败 |
|---|---|---|
| C-394 | `styles/short-table.css:1`，用上版主行 `auto minmax(0, 1fr) auto` 与底栏 `overflow:visible`、子项初始 flex 替换短屏样式块，`9345a3a11→535081013` | 横屏 3 failed，`identity-window.ts:84,144` 九点失败清单收到「菜单（ESC）」。同一注入下另跑种子 13 实局，见下 |
| C-395 | `styles/idcard.css:7` 仅把卡片滚动改回 `overflow:hidden`，`17f3f9d6c→6e8cd0319` | 桌面 3 failed，`identity-window.ts:182` 滚轮到末尾应差 ≤1px，实际 132、133、132px。另跑种子 15 实局 |
| L1 | `styles/global.css:13` 仅去掉 short-table 导入，`ce67a9a2f→e57d38de1` | 横屏 3 failed，`identity-window.ts:84,141` 的六个目标 2、3、4、5、6、9 号均有点未命中。此处尚有主行最小高度，仅凭此项不能关闭 C-394 |
| L2 | `styles/layout.css:8` 主行限制为 12px，`a196c4a7a→656a84ef8` | 横屏 3 failed，`identity-window.ts:84,144` 菜单命中失败 |
| D2 | `components/IdCard.tsx:39` 把 Tab 顺序设为 -1，`eac0e2616→327d97512` | 桌面 3 failed，`action-keys.ts:81` 在 40 次 Shift+Tab 后仍是 inactive |
| D3 | `components/IdCard.tsx:46` 让 End 也停在顶端，`eac0e2616→ecd28c6f7` | 桌面 3 failed，`identity-window.ts:116` 仍差 132、133、132px |

**C-394 关闭。** 种子 13，720×360，顶栏打开身份，End 到底，再直接触控、鼠标实点、Escape，收起后重新测坐标。原版及恢复后，三端主区分别为 167、167、160px，卡内 102px。各段在卡内分别可读到 5/5、18/18、11/11、7/7，开合两态的菜单与六个候选均 9/9，每轮触控和鼠标各 6/6 成功。Tab 到菜单再 Enter 同样可开，Escape 返回并有 3px 轮廓。7 号仍是第一句，未发动作。撤回短屏布局时运行 `node "$T\real.cjs" reverse wolf`，采样退出 0。主区降至 12、10、5px，卡内 12px，固定头部 36px。扫遍卡内滚动范围仍为 0/5、0/18、0/11、0/7。展开时菜单九点只中 3、3、0 点，收起后三端各中 3 点。触控与鼠标各 0/6，键盘可开但还焦点后仅 3 点命中。六个候选均保持 9/9。

**C-395 关闭。** 种子 15，1024×600，女巫用药时侧栏 192px，卡内 139px、内容 271、272、271px。鼠标在卡内向下滚 650px，510ms 后可读到技能 14/14、余量 12/12、两瓶各 4/4。Shift+Tab 回卡，Home 回顶，End 到底。菜单和九个可用按钮各 9/9，点击菜单与 Escape 正常，无动作。撤回卡片滚动时 `node "$T\real.cjs" reverse witch` 采样退出 0，滚轮后仍为 0px，三段为 0/14、0/12、0/8。1024×700 仅见一瓶，1280×650 两瓶都看不到。未撤去本轮新增的 Home/End 代码，故负例中 End 仍可用，不能把这一点算作滚轮成功。1024×768、1280×800 正反两版均可直接读完。恢复后五个尺寸全部可滚读。手机 720×360、844×390、360×540、360×720 也逐一复验女巫身份和菜单。

### 29 项验收与单点退化

B 额外逐项运行，下面每行是独立变异，每次退出 1 并恢复。除 8 至 10 外使用 `node node_modules/vitest/vitest.mjs run --project unit --project client --maxWorkers=2 --reporter=verbose <测试文件> -t <筛选>`。标整份的省去 -t。前后各不筛选地跑下列 20 份文件，均 `Test Files  20 passed (20)`、`Tests  294 passed (294)`，退出 0。Vitest 反向运行的 skipped 为筛选排除，不抵扣前后全文件运行。8 至 10 用 `node scripts/test-e2e.mjs --project=chromium game.spec.ts --grep <筛选>`，前后用三个筛选以或连接，分别 `3 passed (15.6s)`、`3 passed (14.3s)`，退出 0。各行证据同时对照 A 全量。表中组件省略 `src/client/components/` 与 .tsx，测试默认在 `tests/client`，服务器测试和其他目录单列。箭头规则同上。除另列阻塞和听感外，下列已测行为满足现行标准。

| AC | 注入位置与内容 | 筛选、断言位置及结果 |
|---|---|---|
| 1 | StatusBar:124 改为 1 票 `dad874eb1→2cf2baf5c` | `当选、移交`，status-handoff:39 缺 4 号 1.5 票。status.spec:73–163 另核两尺寸模式名、日期、警徽和入口。桌面发言记录见 C-396 |
| 2 | TermHint:36 去描述关联 `10eaa6f28→fed0e0a7c` | `点击或聚焦时显示解释`，components:99 收到 null。menu-interactions:108–189 三种输入逐一对照八词的文字、释义、位置及关联 |
| 3 | OnboardingHints:57 硬写词头 `e5ed7c378→0ed6b9593` | `术语标签字面量`，security/no-hardcoded-terms:76 命中组件中的「刀」 |
| 4 | SpeechInput:43 预填提示 `504caeece→2520010dc` | `提示独立于输入值`，result-batches:121 发言、遗言两值均非空。原例也检查描述关联 |
| 5 | OnboardingHints:71 将关闭标志存为 0 `e5ed7c378→2d43235ee` | `关闭后写入本地标记`，components:116 期望 1。同例重挂载应消失 |
| 6 | board-presentation.ts:53 去掉播报席位 `2f3787f4b→6f972317c` | `补听 5 号`，turn-status:206 的高亮是空数组，应只有 5 号。主桌、菜单、候选与出局状态另有 result-batches.spec 等检查 |
| 7 | game-state.ts:137 不切分日期 `66fcf5bc7→ea265d17b` | `第二天开始`，game-state:162 收到前一天的 1、2、3 号，期望空。另核起始席和当天顺序 |
| 8 | styles/layout.css:5 强制至少 400px `a196c4a7a→6a9312b03` | `360px 视口没有横向滚动`，e2e/game-layout:15 溢出 40px |
| 9 | styles/layout.css:178 两列改单列 `a196c4a7a→7723847a1` | `1100×800 桌面布局`，game-layout:30 只得到一列 1068px。断点、九席和菜单只读席位通过。完整入口仍有 C-396 |
| 10 | styles/layout.css:215 底栏上移 64px `a196c4a7a→23763fa51` | `手机视口下输入区不遮挡状态条`，game-layout:230 重叠 56px。原例另验实际输入框、计时与命中 |
| 11 | use-dialog-input.ts:8 放行按钮的重复键 `a2c81a02c→948945114` | `按钮拦住`，action-keys:50 两键都返回 true。game-keyboard 与 browsers 另核真 Tab、发言后投票、长按移焦、选字与新按一次 |
| 12 | styles/global.css:137 移除轮廓 `ce67a9a2f→2a0286a6c` | `焦点可见`，a11y:72,79 两条均失败。实局菜单回焦见上 |
| 13 | styles/global.css:36 muted 改 #bbb `ce67a9a2f→9d4580d49` | `双态对比度`，a11y:155 白天为 1.8226，低于 4.5。game-layout 另测实际合成背景和昼夜样本 |
| 14 | StatusBar:95 隐去计时器 `dad874eb1→28dc3f8bd` | `remainingSeconds=90`，app:283 找不到 timer。同例核 90 秒，key-result、last-words 核阵营与生死文本 |
| 15 | App.tsx:193 公告去掉当前播报信息 `42e1105e9→571f16031` | `补听 5 号`，turn-status:212 误报本人，漏播报者。核同轮变化不重复，实际听感未验证 |
| 16 | server/game-loop.ts:51 对已运行的循环再次报启动 `55b93a00c→2117a24c0` | `重复 POST`，server/game-loop:212 收到 202 应为 200。整局测试和 release-and-entry 核 FINISHED、连续 seq、挂起通道 |
| 17 | server/orchestrator.ts:1042 去掉重读后的跳过 `82538b362→39b2490b0` | `路由写入后编排层跳过`，server/channels:758 在 orchestrator:1177 报 `PHASE_MISMATCH`，投票阶段再次写发言，1 项失败并伴 1 个未处理拒绝。正向跑到唯一写入和无拒绝检查 |
| 18 | server/config/phase-timers.ts:32 改狼聊为 50 秒 `407a05418→fd64c306c` | 整份 server/phase-timer:29、58、122、154 均需 100。另核 20/120、覆盖与自动相位，speech、turn-gate 验主视图、/timer、过期及起点 |
| 19 | App.tsx:134 心跳改 6 秒 `42e1105e9→879200b3a` | `blocked 期间每`，turn-status:282 五秒时仅一次。server/turn-gate 核 ready 放行、blocked 不读、暂停恢复和刷新 |
| 20 | GalgameStage:207 不接受 Enter `9b6c6fa26→474336bd4` | `队列空后发 played`，voice-stage:307 未播第三句。另有 voice-gate、voice-wait-placement、voice-visibility、voice、voice-tts 核自动、失败放行、超时与语音范围 |
| 21 | NightAction:104 立刻可准备 `832f2455f→e4b22ff97` | 整份 wolf-chat:30、145，普通 30 秒和脚本局 5 秒两种门槛失败。wolf-chat-room、strengthen 核多条、空聊 400、到点和早结算 |
| 22 | GameFooter:249 确认送 false `c6726765c→100e401b0` | `确认提交`，wolf-vote:140 confirmed 错。engine/wolf-vote、server/wolf-vote-visibility、voice.spec 另核到点、改选锁定、重投和可见性 |
| 23 | GameFooter:175 固定移交 9 号 `c6726765c→3bc4d5a1f` | `移交给存活`，sheriff:387 应移交 2 号。另核竞选、退水、PK、重投、移交、撕徽、定序和归票 |
| 24 | GameFooter:93 去掉遗言入口 `c6726765c→8c1f1d452` | `死者轮到自己时`，last-words:297 找不到遗言输入。engine、server 的 last-words 核死者归属、先遗言后开枪 |
| 25 | ResultModal:15 自动关闭提前 1ms `c9ecfb01e→5e1549971` | `同一入夜重渲染`，result-batches:61 在 1999ms 已调用。key-result、result-batches.spec、dialog-gestures 另核公开与私有、叠层、焦点往返和防穿透 |
| 26 | GameMenu:53 取消首次聚焦 `4d3db179f→7be884a69` | `打开后初始焦点`，game-menu:61 停在入口。菜单五页、焦点循环、失效回退、设置、长按与草稿另有组件和三端验证 |
| 27 | use-game-session.ts:120 提前给刷新 `e4eccd620→9b79ae02b` | `宽限届满`，settlement:70 在 2999ms 已有按钮。原例核 3000ms 可用，server/playtest-regressions 核到点补齐与迟到结果 |
| 28 | SpeechFeed:243 改降级标记 `daa905a21→2902bf649` | `degraded SSE\|committed DEGRADED`，app:205、262 两处缺标记。use-stream、app 另核连续三次的唯一提示和刷新 |
| 29 | VoteInput:104 隐去回执目标与锁定 `63175f808→32f112cc7` | `投票回执`，playtest-ui:17 缺 3 号回执。shared/domain、actions、events 核 27/18/39，ai-mode 与 game.spec 核主动选择、发牌和降级边界。记录可读性见 C-396 |

### 其他边界与五项结论

- 用种子 13 另查临界宽度的底栏。`node "$T\extra.cjs" detail full` 中另 12 组为狼队选人。539×360 时下排三个目标初始各 3/9，在底栏内滚一次，三端约 68、70、75px 后，六个目标全部 9/9。540×360、568×320、360×540 起始就能完整命中。符合 §8.34 的底栏纵向滚动安排，未列阻塞。
- 按 PRD、FEATURES、RULES、RFC、计划的顺序核对。D63 至 D65、C-307 和 C-308 约束席位、交接与实际可见性。C-313 区分狼聊、狼票并行与白天交接，C-334 确认终局谢幕优先。本轮发现可以按现有文字判断，无新增产品取舍。

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合性 | FAIL | §2.4 和 AC-9 要求可用的记录入口，短窗口仍有 C-396、C-397。恢复查阅时应保留阶段、播放席位、交接提示及输入位置。§8.34 中的身份卡修复在本轮实测成立。未见新增玩法或与 011 投影接口不兼容的改动。 |
| RULES | FAIL | UI-7 要求折叠后能重新看到正文。建议将裁切祖先与命中检查用于展开后的文字。核对短屏样式及 IdCard.tsx:37–47，没有引入引擎依赖、变更合法动作或绕过 §6、ARCH-11 的分支。保持现有 STYLE 拆分。 |
| 安全 | PASS | IdCard.tsx:17–39 仍从 ProjectedContext 读自身信息。SEC-1、5、8 和 AI-5 相关边界未改变。投影、路由、语音可见性和客户端构建扫描通过。未见新鉴权入口、外发请求、原始 HTML 或日志写入。保留私有信息和语音的联合测试。 |
| 性能 | PASS | 三个性能用例通过。IdCard.tsx:40–47 仅在卡片自身收到 Home 或 End 时处理滚动。未新增轮询、请求或逐席查询。建议在展开动作后按需校正位置，避免逐帧测量。 |
| 可维护性 | NEEDS WORK | 两项阻塞都缺少尺寸、实时状态和开合组合的自动覆盖。建议复用 mobile-reading.ts 的受控发言上下文和正文判定。非阻塞建议将身份卡和正文共用的裁切、命中方法抽到测试助手，明确区分立即可见与允许用户先滚动的场景。 |

**未验证（unverified）。** 按 012 测试计划、M-3、M-6 和 C-124，本轮 Windows 无 macOS VoiceOver，未听验首夜至首次投票的读屏效果（AC-15）。没有用实体手机、真实 Safari、实体键盘长按或系统输入法做手工验证（AC-8 至 12、25、26）。WebKit、触控模拟和键盘事件只按上述实跑范围计。没有调用付费 AI 或真实云端 TTS，未核外部服务质量。

### 隔离与交接

1. 按 SUBAGENT-REVIEW §3 双副本条件省去恢复后的第二次全量。A 先全量通过且没有变异。B 的 35 项探针逐条命中、按预期失败、恢复字节，再跑相同目标均通过。附加脚本首次注入语音替身失败已单列，修正后的对照复核一致。两处新问题在无变异的待审版本上复现。结束前再运行 `node "$T\verify.cjs"` 退出 0。原件、A、B 的 HEAD、空状态、索引、738 份受控文件摘要和依赖锁均与开头一致。49120 至 49129 无剩余监听。
2. `git status --porcelain --untracked-files=all --ignored -z` 列出 A、B 各 52235、51923 条生成路径。最初的清单脚本将 Git 穿过联接列出的 35080 个别名当成额外文件，核对后改为不跟随链接，逐条按内部目标映射。A、B 分别有 16999、16711 个依赖目录内文件，dist 各 98，游戏日志各 56、33，test-results 各 1，A 另有覆盖率 1。总计 17155、16843 个真实文件，无清单外项目，两次核对一致。
3. 原件执行两次 `git worktree remove` 均退出 0，登记消失。各副本只剩真实目录 node_modules 及其下空目录和内部联接，0 文件、354 个目录、675 个 junction。逐个核对真实路径、类型及联接目标，清单摘要与撤下前相同。分别整目录移入回收站，核实原始位置和原路径消失。`node "$T\verify.cjs" orig`、`git diff --cached --exit-code` 均退出 0。另核 T 共 1526 个临时文件、127 个目录、0 链接，两次清单摘要一致，单独回收并核实原始位置。
4. 仅追加本轮记录及更新 RFCS.md。写入前本报告 SHA-256 为 `cf70431903dc95b07b6ae9eaa6a870df9a12f2cd50bf36950c45849322c78fdf`，索引文档为 `555aacc7b94e1b0e30e3e68c2976080d206d6eaa3f468d27984accb85ef48bc9`。其余 736 份文件路径与字节摘要表为 `dca18234f037463b563d64089da8f0a17083f44ca78de7a2ee4e8e10fb864063`。未修改原件实现、测试、产品规格、固化技能或暂存区，未提交、推送、合并或删除任务分支。

## Round 19 -- 2026-12-22

**Changes requested · Medium。** 本轮独立全量和三浏览器现有回归都通过。上轮两条原路径经撤回、恢复后复跑，关闭 C-396 和 C-397。另有三项键盘阅读阻塞，玩家可能看不见焦点、失去焦点，或必须先推进播报才能看全台词。

### 评审对象与隔离

独立上下文，未参与实现，未见实现对话。原件位于 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`。分支 `codex/rfc-012-stage-and-focus`，待审 `bf92cde9ab21634a650aee4c5a929e2eb40b2ef6`。开头 `git status --short --branch` 只有分支行，`git status --short --untracked-files=all`、暂存差异、未暂存差异均为空。索引 §2 中 012 为 Implemented，§3 和 RFC 抬头均只依赖已 Reviewed 的 011。复验 012 §5 全部 29 项、TEST-STRATEGY.md:461–495 与上轮 C-396、C-397。

- 对照 012 §8.3、§8.26 以来的文件清单和最新记录第 954–1015 行。`git diff HEAD^ HEAD --stat` 为 12 个已提交文件，+459/-9。SpeechFeed、game / phone-discussion / short-table / stage 样式、browsers / mobile-reading / 新增 reading-space、测试计划、规格、索引和上轮报告。未暂存、暂存、删除及未跟踪项均为空。保留上轮报告。其余 RFC 状态保持。
- 在 `C:\Users\10713\AppData\Local\Temp` 下通过 `git worktree add --detach` 创建 `h19a-daf3`（A，独立全量）和 `h19b-daf3`（B，逐项定向、变异与附加浏览器检查）。`git worktree list --porcelain` 核对登记。另建 `h19t-daf3`（T）放临时脚本、备份与输出。两端的 TEMP、TMP、npm 和 pnpm 缓存、XDG 缓存与 Python 字节码均分设在 T 的 a、b 子目录。安装、构建、对局日志、测试数据独立。A 用 49120、49121，B 用 49124，附加实局用 49128。附加受控投影由 Playwright 直接应答，页面使用本地地址 49126。
- `node "$T\verify.cjs" <提交> <原件> <A> <B>` 比对三处 HEAD、空状态、`git ls-files --stage -z`、`git ls-files -z` 和每个文件的实际字节。三处各 739 份，含二进制、测试与构建配置。SHA-256 索引清单 `c4d6310e9a619f8bc29260740c67a87a49311f9febf02439a6debc2f929fa9be`，路径清单 `08543821d7166345866b56c895627440a650c9b23bfcb59b600d643eb1393fc7`，逐文件摘要表 `22508079bbbf2a5c2945fe696615c6ece9222e4c7e33bbeac65047a3e2ab67d1`。
- Windows，PowerShell 7.7.0、Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg / ffprobe 9.0.2。只读复用工具和离线依赖来源。两份 `pnpm install --frozen-lockfile --offline` 都退出 0，导入方式 copy，两份依赖锁与安装目录内的 `.pnpm/lock.yaml` 的 SHA-256 都是 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。

### A 实跑

以下命令串行执行，均退出 0，测试未作筛选。Node 提示 UNDICI-EHPA 实验性代理，浏览器提示 FORCE_COLOR 覆盖 NO_COLOR。节选不含对局日志。

| 命令 | 关键输出 |
|---|---|
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint` | `eslint .`，无诊断 |
| `pnpm format:check` | `All matched files use Prettier code style!` |
| `pnpm test` | `Test Files  168 passed (168)`，`Tests  1629 passed (1629)`，`Duration  98.82s`。工程测试 `Test Files  9 passed (9)`，`Tests  70 passed (70)`，`Duration  88.30s` |
| 上项内 `pnpm exec vitest run --project unit --coverage` | 从 coverage-summary.json 复核引擎行 1129/1165（96.9%）、分支 890/996（89.35%）。TEST-2 达标，无覆盖忽略标记 |
| `pnpm build` | 前端 `200 modules transformed`、`built in 243ms`，服务端 `92 modules transformed`、`built in 77ms` |
| `node scripts/verify-skills.mjs` | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。F3、4、5、6、8、9、10、14、19、26、31、58、60、65 跨 RFC，F45 暂缓。F26 与 018 共用 |
| `git diff --check`、`git diff HEAD^ HEAD --check` | 均无输出 |
| `pnpm test:perf` | `3 passed (3.7s)`。入口与全产物隔离检查，5 次冷启动中位数 ≤ 2 秒 |
| `pnpm test:e2e` | `Running 105 tests using 1 worker`，`105 passed (7.1m)`。Chrome 57、Firefox 24、WebKit 24。新增两例为各端第 20、21 / 77、78 / 101、102 项，无跳过 |

PRD Product Type 为 game + web app。按 RULES §1，浏览器应用不验主机 / 商店、专用手柄和存档迁移。无实时渲染帧预算、账号和按资源授权、关系库迁移、SEO、离线与多端同步，均 N/A。未改批量自动对局，独立 `pnpm selfplay` 不适用。AC-16、17 按生产整局入口和路由验证，浏览器采用脚本 AI。

### B 复验上轮阻塞项

先在 A 跑完所有适用自动门禁，未在 A 做变异。以下各组在 B 先跑正例，再按单处变更、核实命中、运行、恢复原字节的顺序逐项执行，最后重跑正例。T 中 `run.cjs` 和 `runx.cjs` 将当前字节与该文件的 `git show HEAD:<路径>` 比对，备份到独占文件，核对替换唯一或单文件版本差异，再从磁盘读回 SHA-256。每条均在 finally 中按备份回写，重读摘要相同。下文用前 10 位表示原值及变异值。浏览器每次按原配置自动构建并另起服务。

`node "$T\runx.cjs" history hx1` 调用 `node scripts/test-e2e.mjs browsers.spec.ts --grep <筛选>`。分别筛选 `矮桌面听长发言`、`手机横屏主动展开记录`、`切频道不会误报新增`，前后用三项或匹配。均跑 Chrome、Firefox、WebKit。正例前 `9 passed (29.6s)`，后 `9 passed (28.7s)`。以下各次反例内部测试退出 1，脚本另核实了恢复结果。

| 项 | 单处变异 | 实际失败 |
|---|---|---|
| C-396 | 只换回上版 `styles/stage.css`（去掉 :356–393 的桌面容器与高度规则），`3e331163b5→c716f3cd0d` | 三端 3 failed，`reading-space.ts:20` 的「1024×600 正文」期望 true 实得 false |
| C-397 | 只换回上版 `components/SpeechFeed.tsx`，移除主动要求阅读时的外层校正，`5accc996a4→daa905a215` | Firefox、WebKit 2 failed，`reading-space.ts:77` 在 568×320 展开后直接读原话收到 false。Chrome 1 passed，符合原复现边界 |
| 桌面题头 | `styles/short-table.css:19` 把隐藏标题的宽度上限放大到 1600px，`a20551f435→a8bceb8819` | 三端 3 failed，`reading-space.ts:21` 找不到「讨论内容」标题 |
| 整块高于主区 | `SpeechFeed.tsx:138` 将面板高于主区时的逻辑改为提前返回，`5accc996a4→1c9b647458` | 三端 3 failed，`mobile-reading.ts:320`「横屏发言重开记录后看全末行」收到 false |

先用 `node "$T\evidence.cjs" trial desktop chromium` 试跑 Chrome 两种身份 14 组，退出 0。为重做上轮原始路径，又用 `node "$T\evidence.cjs" <轮次> <both / desktop / phone> all`。在 B 对应构建上用 Playwright 应答本地静态文件和投影，`speech-fixture.ts:1–146` 安装可控语音，模拟 `mobile-reading.ts:36–66` 的事件源。2 号已说，3 号长话在播，4 号思考或连接波动，语音计数 2。分别用狼和村民，对正文 Range 与全部裁切祖先求交，在行中高度左、中、右三点用 elementFromPoint 确认。采样脚本退出 0 表示读数完整，按下列实际可见性裁定。三端分别为 Chrome 158.0.8127.108、Firefox 159.0 和 WebKit 27.2。

- **C-396 关闭。** 1024×600、1280×650、1024×700、1280×720、1366×768、1100×800、1280×800 共 42 组。检查初始、收起后重开、焦点放回折叠键再按两次 Tab 与 End、在主区右边下滚 800px、连接异常、恢复。变异前和还原后，每个状态都有完整正文，最小列表内高 48px，有提示时提示均 9/9 命中，End 时焦点均在列表上。撤掉修复后，上轮 15 组和 1280×720 狼人三组均缩为 0px。1024×700 村民三组剩 23px 也看不到整行。三端 1024×600 狼人在滚到底后，舞台栏 103/103，列表 51/51，可见高 0，文字 0/3，1100×800 和 1280×800 对照仍可读。
- **C-397 关闭。** 720×360、568×320、360×568、360×720 先在主区右侧下滚 840px，看到原文后，分别以实际中心触控和鼠标收起，等 450ms 后重测中心再展开。等 450ms 和 180ms 后先取样，再下滚复查。另加 844×390 键盘 Enter，共 54 组。变异前后正例均 54/54 直接看到正文，按钮和提示均 9/9，可见状态 true → false → true，页面未滚走。撤掉定位后，Firefox、WebKit 横屏触控与鼠标 16/16 和 844×390 键盘 4/4 均须额外滚动才恢复。以 720×360 狼人触控为例，Firefox、WebKit 残留在 111/199 与 117/205，行顶均为 323，超过主区底部 308。正文 0/3，再滚动恢复 3/3。Chrome 和竖屏对照仍可读。

### B1 · C-398 阻塞。横屏主动读记录后，焦点控件被滚出主区

**复现。** 在 B 执行 `node "$T\real.cjs" obs1 real all`。脚本从本地 `node --import tsx scripts/e2e-server.ts` 启动 49128，`HOWL_FAKE_AI=1`，狼聊、狼投和遗言各 3000ms，准备门槛和开票延迟均为 0。用仓库 `installSpeech(page, false)` 控制朗读，间隔 120ms 完成当前一条。经 `/?home=1&seed=13`、`startFromHome`、`waitForMyTurn` 和真实路由进入白天。三端本人发言时 9 条公开记录、受控播报 11 次，进入普通投票时 14 条、15 次。以下附加采样脚本均退出 0，仅说明完成取数。首轮实局脚本按数组引用汇总的分组计数失真，以下从逐次保存的 96 条原始读数按字段值重新统计。

1. 在 720×360 本人发言时填入草稿，以输入框为起点，Shift+Tab 至列表，End 后等 340ms，Shift+Tab 三次到「收起记录」。按 Enter 收起，190ms 后再次 Enter，500ms 后测量。另从 Home 重做。发言后以第一位投票目标为起点重做。
2. 再按 Tab 到公开、Tab 到狼队讨论，Enter，230ms 后测量。Shift+Tab 到公开，Enter，同样等待并测量。以 activeElement、焦点圈、裁切祖先和控件横纵 10%、50%、90% 九点 elementFromPoint 为准。
3. 三端共 12 组，展开前、收起后按钮均 9/9。每次展开原文均可读，Home 组能看第一行，End 组能看末行。按钮依然是焦点，有 3px 实线、2px 外距，实际 12/12 组 0/9。频道在激活前均 9/9，激活后仍为焦点，两方向总计 24/24 次 0/9。操作者得猜测下一次按键落在哪里。下表取 End 后重开，单位为 CSS px，纵坐标取整。

| 轮次及浏览器 | 主区 y 范围、内高 | 主区 scrollTop / 上限 | 折叠键 y | 切换后频道 y |
|---|---|---|---|---|
| 发言，Chrome / Firefox | 109–202，92 | 91 / 98 | 67–93 | 65–94 |
| 发言，WebKit | 116–202，86 | 97 / 104 | 67–93 | 66–94 |
| 投票，Chrome / Firefox | 109–198，88 | 95 / 102 | 63–89 | 61–90 |
| 投票，WebKit | 116–200，84 | 99 / 106 | 65–91 | 64–92 |

**边界与相邻操作。**

- 同样测量 568×320，12/12 组折叠键只能命中 3/9。844×390 为 3/9 或 6/9。360×568、360×720、1024×600、1100×800 和 1280×800 的 60/60 组展开后折叠键 9/9。另用 `node "$T\evidence.cjs" ks1 keys all` 替换成受控长话投影，两个身份、同八种窗口和两个阅读起点共 96 组。720×360 狼人和只有公开频道的村民各 6/6 展开后按钮 0/9，全部能读到正文。
- `node "$T\mixed.cjs" mx1 mixed all` 用相同实局各做 720×360 和 360×720，两个阶段、四种输入共 48 组。分别按 Enter、空格，或测中心确能命中后用鼠标、触控坐标操作。横屏重开 1100ms 后，24/24 组按钮 0/9，末行可读。打开菜单再关闭，狼聊键恢复至 9/9。用同种方式切到狼聊，24/24 组激活键又到 0/9，末行可读。再次开关菜单后聚焦公开键按 Enter，24/24 组重现。Chrome 和 Firefox 的指针路径焦点仍在按钮，WebKit 指针路径为 body，键盘路径三端都保留在对应控件。竖屏折叠键、狼聊键均 9/9，公开键 20 组 9/9、Chrome 4 组 8/9。
- 两处均用 Escape 开菜单，首焦点和再按一次 Tab 均在菜单内，按 Escape 或点关闭。横屏键盘路径回到原折叠键或频道键，WebKit 指针路径回常驻菜单键，其他指针路径回原键。两次返回均 9/9。两份实局采样中每局仅有两次 WOLF_VOTE、一次 SHERIFF_SIGNUP、一次 SHERIFF_VOTE 和一次主动 SPEECH，阅读与菜单期间新增动作均为 0，提交前草稿未变。
- 横屏切回公开后，再用 Tab 进入列表按 Home、End、End。Chrome 8/8 组两次 End 都到列表底，末行中部 3/3 命中，但 y185–205 越过主区底部 202 或 198。Firefox 8/8 组第一次 Home 和 End 均漏掉目标行，发言时分别 y211–231 和 y251–271，第二次 End 才让外层下滚到位。WebKit 与竖屏对照都能直接读到对应行。此处按同一内外层尺寸问题归并。

**定位与建议。** `src/client/styles/phone-discussion.css:5–31,64–67` 在手机上让舞台列使用 display contents，记录至少 150px。`styles/layout.css:166–175` 的主区负责裁切。`components/SpeechFeed.tsx:120–153,191–225` 在整块过高时只对齐列表，列表本身又高达 103–104px，控件行被带到上方。按 FR-18、54、NFR-6、F30、F40、UI-7、012 §2.5、AC-9、11、12 及 C-308，建议根据实际主区留足操作行、焦点圈和可滚的完整正文行，使主动开合、切频道及列表首尾都不丢失可见位置。保持旧话位置、草稿和被动更新时的焦点。`tests/e2e/reading-space.ts:58–81` 在等待状态只对 844×390 按键检查 toBeFocused，`mobile-reading.ts:312–325` 在发言时用定位器点击并测末行。需在下一次自动滚动前同时检验焦点可见、中心可点和行边界。

### B2 · C-399 阻塞。键盘跳到最新发言时，原按钮消失，焦点丢到页面主体

**复现。** 在 B 使用 `node "$T\evidence.cjs" dg1 dynamic all`。模拟同局公开记录从 5 条增至 7 条，静音后聚焦列表，Home 再等 360ms。21 组中有 19 组到顶并出现按钮，按 Enter 后焦点都成为 body。WebKit 1280×650、1100×800 两组当时还在列表末尾，没有产生新消息按钮，不能证明操作结果。改用以下从关闭设置开始的正常键盘导航补验。

1. `node "$T\dyna.cjs" dg2 notice all`，沿用 B 的受控投影和真实客户端。360×720、720×360、1024×600、1100×800、1280×650。本人 1 号，白天从 2 号起的长话，每条用约三十字的句子重复五次。五条已到，菜单设置关语音，Escape 关闭，等 360ms。Tab 到列表，Home，等 480ms，首行全部可见。
2. 村民追加 7 号一条，继续等。狼有历史私聊，追加 7、8 号两条，轮到本人，发言框出现。等轮询收到对应记录后再等 450ms。两种情况列表内部仍在 0，分别 Shift+Tab 三次、四次到「有新发言 · 1 条」和「有新发言 · 2 条」。
3. 村民按空格、狼按 Enter。三端共 30/30 组按前 `.feed__new` 九点全中，`:focus-visible` 真且有实线。按后 250ms 和 1150ms 都是 `document.hasFocus() === true`、`document.activeElement === document.body`、`:focus-visible === false`、无轮廓。按钮已卸载，末行能读。再按 Home 等 420ms，30/30 组列表没动。例如 Chrome 1100×800 狼人，列表内高 233、全文 1036，仍在 803。下一次 Tab 才到「收起记录」。村民分支改用 Escape 开菜单、Tab、Escape，回到常驻菜单键。两种恢复动作的目标都 9/9，未提交玩家动作。

**定位与建议。** `src/client/components/SpeechFeed.tsx:74–76,176–189` 清零后删除按钮，却没把键盘焦点交给相邻的有效控件。列表本身在 :227–233 已经能接收焦点。依据 NFR-6、F30、012 §2.5、AC-11、12、29，建议仅对主动选择「有新发言」且焦点确实在该入口的操作，把焦点交给可见列表并保持末行可读。补按键前后、列表 Home 及下一次 Tab 的真实断言。保留被动到达时不抢焦点的行为。按 `RFC-012:986`，输入区刚出现缩小可见区时旧话离屏，继续由 032 核实。本次也在 1024×600 和 720×360 的两条新增分支看到这一现象。C-399 在没有输入框、无需改动外层位置时也成立。

### B3 · C-400 阻塞。WebKit 仅靠键盘无法滚读正在播放的长台词

**复现。** 用 `tests/e2e/speech-fixture.ts:55–146` 的 `openLongSpeech(page, role, 'thinking')`，模拟 4 号思考。当前播 3 号的 234 字，记录里只有 2 号。先以 `node "$T\evidence.cjs" ak1 active all` 检查七个尺寸、三端共 21 组。WebKit 七组都从台词按钮直接跳到「下一条」，End 不改变台词滚动，滚轮能移动。再在新页面从头实测。

- `node "$T\stage.cjs" ak2 stage all`。三端分别用狼人和村民，1024×600、1280×800、360×720、720×360 共 24 组。Tab 到 `.galgame-stage__surface`，按下箭头、PageDown、End，Tab，再按相同三键，Shift+Tab、End。每步等 360ms，检查焦点、台词滚动值、末字 Range 与命中、该条是否已经在记录里。
- WebKit 的八组中，1280×800 村民在初始位置能看到末字。另七组按键全程 `scrollTop = 0`，Tab 到「下一条」，Shift+Tab 回原按钮，末字均未露出。1024×600 狼人，台词 y259–311、内高 52、内容高 210，末字在 y444–465。滚轮在正文上滚动后偏移 158，末字 y286–307 并实际命中。Chrome 与 Firefox 的十六组都能 Tab 到 `.galgame-stage__text`，End 后能看到末字。全部 24 组按 Enter 推进后才在记录里看到这段话。
- 横屏先按 End 会把舞台滚出主区，前一轮在 720×360 的六组没做坐标滚轮。用 `node "$T\stage2.cjs" ak3 stage all` 在该尺寸和 1024×600 补十二组。先 Tab 进舞台，再 Tab，按下箭头、PageDown、End，Shift+Tab 后按 Home、下箭头、PageDown、End。WebKit 仍四组 0，Chrome / Firefox 都能看末字。Tab、Shift+Tab 重新露出舞台后，在命中正文的实点滚动，十二组都能读到末字。两份采样均无玩家动作。

**定位与建议。** `src/client/styles/stage.css:206–215,350–369` 限高且允许局部滚动，其中本轮增加矮桌面的行数上限。`components/GalgameStage.tsx:184–212,235–240,258–261` 把正文置于继续按钮内，键盘处理只有继续或开启声音，没有提供在 WebKit 可达的滚读路径。按 NFR-6、F30、A11Y-1、012 §2.5、AC-11 及 AC-20 的现有舞台，玩家应可在本条停留时读完，推进会改变播报状态。建议在当前舞台上支持明确的键盘滚读，或让正文成为与推进按钮分开的可聚焦滚动区，避免嵌套交互控件。用当前长话夹具验证正反 Tab、方向键和首尾，确认不会提前推进或发出 played，保留 Enter 和空格推进。

### 29 项验收与单处反例

各项都对照 A 的完整执行。B 另做以下独立变异，定向反例退出 1，按字节恢复后相应正例退出 0。编号指 012 §5，路径相对 `src/client/components/`，其他目录单列，断言位置按测试文件名标注。

- AC-8、9、10 通过 `node "$T\run.cjs" layout layout1` 调用 `node scripts/test-e2e.mjs game.spec.ts --project=chromium --grep <筛选>`。三项或匹配正例前 `3 passed (15.3s)`、后 `3 passed (15.2s)`，其间分别按下表筛选。
- 其余 26 条通过 `node "$T\run.cjs" unit unit1` 调用 `node node_modules/vitest/vitest.mjs run --project unit --project client --maxWorkers=2 --reporter=verbose <测试文件> -t <筛选>`。标「整份」省略 -t。反例中的 skipped 都是筛选排除，组前和组后不筛选运行表中涉及的全部文件。前后都是 `Test Files  20 passed (20)`、`Tests  294 passed (294)`，20.81s、19.10s。下表客户端测试相对 `tests/client/`，其余单列目录。

| AC | 单点改动及 SHA-256 前缀 | 反例命中与通过边界 |
|---|---|---|
| 1 | `StatusBar.tsx:126` 竞选中改成无警长，`dad874eb19→5edb60b8d1` | `status-handoff.test.tsx` 结果未定时。6 failed，28 行。六个竞选阶段都提前出现「本局无警长」。status.spec 另查真实长名、脚本标识、当选 1.5 票和移交 |
| 2 | `TermHint.tsx:36` 断开解释关联，`10eaa6f283→fed0e0a7c7` | `components.test.tsx` 点击或聚焦时显示解释。1 failed，99 行。aria-describedby 为 null。menu-interactions 另查八词逐字、焦点、悬停及点按换词 |
| 3 | `OnboardingHints.tsx:57` 术语改用字面量「刀」，`e5ed7c378b→0ed6b95937` | `security/no-hardcoded-terms.test.ts` 术语标签字面量。1 failed，76 行。扫描结果由空变成 OnboardingHints.tsx 含「刀」。保留词表及完整解释比对 |
| 4 | `SpeechInput.tsx:43` 以提示语初始化草稿，`504caeecea→2520010dc7` | `result-batches.test.tsx` 提示独立于输入值。2 failed，121 行。普通发言和遗言初值均非空。正例另查提示与输入关联 |
| 5 | `OnboardingHints.tsx:37` 读取标记 2，写入仍为 1，`e5ed7c378b→cc11e8c9cc` | `components.test.tsx` 关闭后写入本地标记。1 failed，120 行。重挂后引导标题仍在。关闭、记忆路径生效 |
| 6 | `src/client/board-presentation.ts:53` 播放席位改成等待，`2f3787f4b0→8ce8fd6885` | `turn-status.test.tsx` 补听 5 号。1 failed，206 行。补听时唯一发声者应为 5 号，实为空。另查本人接手、警徽、竞选、出局和遗言进度 |
| 7 | `src/client/game-state.ts:137` 从全部历史提取发言，`66fcf5bc7f→ea265d17b6` | `game-state.test.ts` 第二天开始时。1 failed，162 行。跨日仍有 1、2、3 号已说。正例用最近 DAY_STARTED 并核对轮次 |
| 8 | `src/client/styles/layout.css:5` 应用最小宽度 410px，`a196c4a7a8→9077a98612` | `game.spec.ts` 360px 视口没有横向滚动。1 failed，15 行（game-layout.ts）。360px 横向溢出 50px，期望 ≤ 0 |
| 9 | `src/client/styles/layout.css:178` 桌面两列改成单列，`a196c4a7a8→7723847a1f` | `game.spec.ts` 1100×800 桌面布局。1 failed，30 行（game-layout.ts）。只剩 1068px 一列。正例覆盖断点、九席、身份、菜单和原话。短屏主动阅读仍见 B1 |
| 10 | `src/client/styles/layout.css:215` 输入栏上移 80px，`a196c4a7a8→46d27dc976` | `game.spec.ts` 手机视口下输入区不遮挡状态条。1 failed，230 行（game-layout.ts）。遮挡 72px，期望 ≤ 0。正例另查计时、真实命中和交接 |
| 11 | `src/client/use-dialog-input.ts:8` 移除按钮连发保护，`a2c81a02c6→9489451145` | `action-keys.test.tsx` 按钮拦住。2 failed，50 行。重复 Enter、空格两次派发都由 false 变 true。game-keyboard、action-keys 另查输入法、跨焦点、正常发言至投票。阅读见 B1 至 B3 |
| 12 | `src/client/styles/global.css:137` 焦点圈设为 none，`ce67a9a2f5→2a0286a6cc` | `a11y.test.tsx` AC-12 · 焦点可见。2 failed，72、79 行。无替代 outline 扫描及焦点规则均失败。保留原 CSS 仍有 B1、B2 |
| 13 | `src/client/styles/global.css:67` 调暗夜间次要文字，`ce67a9a2f5→a22219912f` | `a11y.test.tsx` 白天 :root 与黑夜。1 failed，155 行。夜间 muted 对 bg 为 2.01，低于 4.5。昼夜三背景与实际文本见 a11y 及 game-layout |
| 14 | `StatusBar.tsx:97` 清空倒计时文本，`dad874eb19→6a7b938111` | `components.test.tsx` 倒计时用 role=timer。1 failed，44 行。timer 不再含 30。阵营、存活状态另有文字和可访问名称检查 |
| 15 | `src/client/App.tsx:193` 公告漏传当前播报，`42e1105e9d→571f160313` | `turn-status.test.tsx` 补听 5 号。1 failed，212 行。缺 5 号播放提示，剩本人发言。正例另查切换、仅计时变化不重报。真实听感未验证 |
| 16 | `src/server/game-loop.ts:51` 已运行也返回启动成功，`55b93a00c6→2117a24c02` | `server/game-loop.test.ts` 重复 POST。1 failed，212 行。重复 POST 返回 202，期望 200。正例另查生产入口、FINISHED 和连续 seq |
| 17 | `src/server/orchestrator.ts:1042` 禁用重读后的轮次和动作保护，`82538b362a→39b2490b0a` | `server/channels.test.ts` 路由写入后编排层跳过。1 failed，758 行。测试在 :967 等编排时即报 PHASE_MISMATCH，DAY_VOTE 又收到 SPEECH（orchestrator.ts:1177，另报同源拒绝）。正例 :970–975 查 200、无 REJECTED、末位发言恰 1 条 |
| 18 | `src/server/config/phase-timers.ts:33` 默认狼投 20 秒改 10 秒，`407a05418e→b0de3bb2ce` | `server/phase-timer.test.ts` 整份。3 failed，58、154 行。秒值 10 与毫秒值 10000 均短一半。另查 100/20/120、覆盖、自动阶段、主视图、timer、过期 410 |
| 19 | `src/client/App.tsx:134` 阻塞心跳 5 秒改 8 秒，`42e1105e9d→37ae6888e3` | `turn-status.test.tsx` blocked 期间每。1 failed，282 行。5 秒后仍只有 1 次。正例另查 blocked、ready、15 秒放行、暂停、刷新和恢复 |
| 20 | `GalgameStage.tsx:207` 舞台快捷键忽略空格，`9b6c6fa265→0489dce7fb` | `voice-stage.test.tsx` 队列空后发 played。1 failed，311 行。空格推进后旧台词仍在。另查点击、Enter、自动推进、心跳、played、off、TTS 回退及可见范围 |
| 21 | `NightAction.tsx:104` 准备门槛 ≥ 改为 >，`832f2455fd→71ce494f76` | `wolf-chat.test.tsx` 整份。1 failed，53 行。恰到门槛找不到准备按钮。正例查普通与脚本时长、多条、空聊拒绝、准备和到时推进 |
| 22 | `GameFooter.tsx:257` 暂选直接置为确认，`c6726765cf→05ee41387a` | `wolf-vote.test.tsx` 确认提交。1 failed，126 行。第一次选人应为 confirmed false，实为 true。另查锁定、只计确认票和重投 |
| 23 | `GameFooter.tsx:139` 上警意向取反，`c6726765cf→420c160906` | `sheriff.test.tsx` 点「上警」\|点「不上警」。2 failed，99、113 行。上警、不上警的 run 均相反。另查退水、票权、PK、归票及警徽流转 |
| 24 | `GameFooter.tsx:93` 取消死者遗言特例，`c6726765cf→8c1f1d452e` | `last-words.test.tsx` 死者轮到自己时\|死者也可以跳过遗言。2 failed，297、314 行。遗言输入与跳过均找不到。另查归属、顺序、限时、先遗言后开枪及连续按键 |
| 25 | `ResultModal.tsx:15` 入夜提示 2000 改 2001ms，`c9ecfb01e9→7dc7c8193c` | `result-batches.test.tsx` 同一入夜重渲染。1 failed，66 行。到 2000ms 仍 0 次关闭。另查私密结果、公开批次、前后 Tab、背景隔离、触控及释放门闸 |
| 26 | `GameMenu.tsx:53` 菜单初始聚焦改为失焦，`4d3db179fe→e4b2e3d2fb` | `game-menu.test.tsx` 打开后初始焦点。1 failed，61 行。仍在触发按钮。另查五页、设置、陷阱、跨回合和关闭后的可见焦点。B1 另列菜单返回对照 |
| 27 | `src/client/use-game-session.ts:120` 刷新入口推迟 1ms，`e4eccd6206→2b04aa7683` | `settlement.test.tsx` 宽限届满。1 failed，72 行。3000ms 仍为 null。另查 2999ms 不出现、硬结算与迟到决策 |
| 28 | `SpeechFeed.tsx:272` 降级行标成普通发言，`5accc996a4→bb51b1cb8a` | `app.test.tsx` degraded SSE\|committed DEGRADED。2 failed，205、262 行。实时与已提交重载两处均缺「模型降级」。另查连续三次全局提示数 |
| 29 | `VoteInput.tsx:104` 回执改成泛称，`63175f808b→b43c25e86e` | `playtest-ui.test.tsx` 显示已投给谁。1 failed，17 行。缺已投给 3 号及锁定说明。另查 27/18/39 契约、模式卡、发牌、竞选、结算及滚动跟随。主动回到最新见 B2 |

### 五项判断与未验证项

| 维度 | 判定 | 依据与建议 |
|---|---|---|
| RFC 一致性 | FAIL | F24、F26、F62 对应入口有实测，新增阅读行为落在 012 §2.4、§2.5 的既有范围。B1 至 B3 违反 F30、F40 的真实可见性或键盘可达性，影响 AC-9、11、12 以及 AC-20、29 的相邻阅读操作。按三项分别补验 |
| 规则 | NEEDS WORK | `RULES.md:185,190–194`。CSS 的焦点圈扫描通过，实际绘制区域和移除控件后的焦点仍有缺口。按 UI-7、A11Y-1 保证裁切和纯键盘操作。未改变 §6 的引擎分支、超时默认、规则错误处理和日志，未发现新增 ARCH-1、11 冲突 |
| 安全 | PASS | `src/client/app-helpers.ts:145,197–198` 和 `SpeechFeed.tsx:63–64,227–273` 沿用本人可见的公开和私聊投影，文本经 React 渲染。无新输入、鉴权、网络、密钥或复盘路径。配合 A 中安全、语音可见性和产物检查，未发现新增身份、死因、私聊、推理或密钥暴露。维持 FR-9、SEC-1、5、8 和 AI-5 边界 |
| 性能 | PASS | `SpeechFeed.tsx:122–147` 的测量由主动请求触发，无新轮询、整局请求或按席位取数。A 的三项性能门禁通过。修正滚动时继续限定在当前区域，避免每次轮询重排 |
| 可维护性 | NEEDS WORK | 变更的八份代码和测试中最长为 `stage.css` 393 行，符合 STYLE-6。现有 `reading-space.ts:20–25,73–81`、`mobile-reading.ts:312–325` 和 `a11y.test.tsx:72–79` 各查原话、按钮或规则，漏掉操作后的组合状态。建议共用现有字形范围和坐标判断，另测实际焦点、当前台词首尾与错误推进 |

**范围与非阻塞建议。** 按 PRD、FEATURES、RULES、RFC、计划顺序，沿用 D63–65、C-307、C-308 的真实命中与常驻九席、C-313 的狼队并行计时和 C-334 的终局谢幕优先。011 提供的投影以及 018、025、026 的事件与门闸契约未变化。保留后续 032、035、036 的被动阅读位置、新消息跟随和画面安排，本次按现行交互规则登记，无新产品取舍。测试策略第 463 行 导读的新增回归引用只到 §8.29，实际已有后续小节和第 954 行起的本轮记录。建议下次维护时补齐定位。

**未验证（unverified）。** Windows 上未做 TEST-STRATEGY §4 M-3 的 macOS VoiceOver 第一夜至首次投票真人听感，AC-15 只验证公告内容、语义与更新频率。M-6 的实体手机手感、实际软键盘、真实输入法和真机长按未测，AC-8 至 13、24 至 26 的设备结论限于本次浏览器和模拟输入。未实测真实 Safari、Edge、付费模型或生产云端语音。受控投影不能证明云服务可用性。

### 复跑规则与交还

- 采用 `SUBAGENT-REVIEW.md` §3 双副本条款。无补丁和外加受控文件，原件与 A、B 同一提交和工具配置，锁一致，写入分开。A 先完成全部适用门禁，B 的 33 个单点反例全部命中、因目标行为失败并逐次还原，三组均有前后同一组正例。额外浏览器行为问题记录在 B1 至 B3。复核三处 HEAD、索引、空状态、739 份路径及字节摘要仍与开头一致，33 份备份也逐个等于原件和 B。本轮省去恢复后的第二次全量。
- `git status --porcelain --untracked-files=all --ignored -z` 与不跟随链接的实物清单逐项对照。B 首次依赖盘点期间已有首批构建进入忽略项，单次盘点退出 1。按稳定清单重查 51689 条均有归属。收尾两次比对，A 52235 条，B 51902 条，其中各 35080 条为联接内的别名。两份依赖共有 16504 个相对路径及相同大小，另有本轮 Vite/Vitest 缓存 495、207 个。A、B 各 98 个 dist 文件和一份测试结果，局日志 56、12 份，A 另有一份覆盖率摘要。无额外输入或未知项。49120 至 49129 无遗留监听。
- `git worktree remove` 对 A、B 分别退出 0，登记消失。每份均只剩 node_modules 一项，各有 354 个实际目录（含 node_modules）、675 个已核实指向自身依赖树的 junction、零文件。逐一核实实路径、清单和链接，目录整体移入系统回收站，原址均已消失。复核 T 的脚本、摘要、备份、命令输出、受控测量和缓存共 1575 个文件、零链接，核对后整体回收。三条回收记录的原始目录均为 `C:\Users\10713\AppData\Local\Temp`。
- 交接仅追加本轮与维护索引 §2、§8.177、变更历史，旧轮次按字节保留。写入前评审报告 SHA-256 为 `61f0269ef74477d465c42c7525759fb5d06babc38fa75ac3aacbd572ccae1179`，索引文档为 `3e9a2ab18837293dc2ed9bc7dd0bc54c7292378137ecf61b5b1c143972d2c120`。除这两份文件外，其余 737 份文件清单摘要为 `d533a121a619742d8e172e4b65fd7a4f02d3376f5e1bbe1ac824a292ff4b0530`。落盘后 `git diff --check`、`git diff --cached --exit-code` 和只读 `node scripts/trace-check.mjs .` 均退出 0，仍为 15 条已知警告。暂存区不动，未提交、推送或合并。

## Round 20 -- 2026-12-22

**Changes requested · 风险 High。** 对 `54dc20d4` 的仓库全量检查均通过。按原路径及七次单独撤除验证，关闭第十九轮 C-398、C-399、C-400。两种相邻场景仍会裁掉主动要求阅读的原话，横屏同步提示下甚至一行放不下，短竖屏展开身份后回首行也看不全。**合入前需修复 C-401、C-402。**

### 范围与基线

- 本轮评审上下文独立，未看过实现对话，也未参与实现。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，分支 `codex/rfc-012-stage-and-focus`，待审 `54dc20d4c518c7e14dbd82f76600ff7b409dfc10`。开始时 `git status --short --branch` 仅分支行，`git status --short --untracked-files=all`、暂存和未暂存差异为空。§2 的 012 为 Implemented。§3 与 RFC 抬头都只依赖 011，已 Reviewed。
- 对照 012 §8.3、§8.26 以来各轮文件清单及第 1017–1078 行。相对 `bf92cde`，`git diff HEAD^ HEAD --shortstat` 为 `13 files changed, 683 insertions(+), 78 deletions(-)`。五份客户端和样式文件为 GalgameStage、GameStageColumn、SpeechFeed、use-voice-handoff、short-table，四份浏览器测试为 browsers.spec、channel-history、mobile-reading、reading-keys，另有索引、规格、测试计划与第十九轮报告。新增两份测试模块，无删除、未提交或另行复制的待审文件。按 012 §5 全部 29 项、TEST-STRATEGY.md:461–495 与第十九轮 C-398 至 C-400 复验。
- 在 `C:\Users\10713\AppData\Local\Temp` 通过 `git worktree add --detach` 建立 `howl-12r20-4e3aA`（A，先跑完整检查）和 `howl-12r20-4e3aB`（B，定向检查、变异、浏览器实测）。另建 `howl-12r20-4e3aT`（T）存放本轮工具、命令输出、测量值、摘要和备份。核实 `git worktree list --porcelain`。两处独立设置 TEMP、TMP、TMPDIR、npm 与 pnpm 缓存、Python 字节码目录，输出、测试结果、服务和对局相互隔离。A 用 49120、49121，B 用 49122、49124 至 49126。固定端口的工程测试独占运行。
- 从原件执行 `node "$T\audit.cjs" start`。三处 HEAD、空状态、索引、清单和全部 741 份受控文件逐个验证，含二进制、测试及构建配置。树 `b4f5a8acd41495c21803edb7cc912b0e5ff6c790`，索引清单 `git ls-files -sz` 的 SHA-256 为 `a5b8dda79b44e9b1f60e2de699fbde32812885084f269c1d2b228440c51d24ad`，按 Git 顺序的路径及逐文件 SHA-256 对组成的 JSON 摘要为 `10f1c4bea95e558bf77e629918bc85fbe44fa94eed3a5cf977c34e4fd7a94365`。未复制 .env、密钥或旧产物。
- Windows，PowerShell 7.7.0，A、B 分别核实 Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg / ffprobe 9.0.2。两份 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 退出 0。离线依赖来源和工具只读。安装后两个 node_modules/.pnpm/lock.yaml 与仓库锁同为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。两份依赖树的 16504 个普通文件相对路径、大小及 675 个内部联接一致，Vite / Vitest 可写缓存另计。

### A 完整检查

以下从 A 根目录串行实跑，均退出 0，无测试名或项目筛选。Node 提示 UNDICI-EHPA 实验性代理，浏览器测试提示 FORCE_COLOR 覆盖 NO_COLOR。关键原始输出如下。

| 命令 | 实跑输出 |
|---|---|
| `node scripts/verify-skills.mjs` | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。F3、4、5、6、8、9、10、14、19、26、31、58、60、65 跨 RFC，F45 暂缓。F26 与 018 共用 |
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint` | `eslint .`，无诊断 |
| `pnpm format:check` | `All matched files use Prettier code style!` |
| `pnpm test` | `Test Files  168 passed (168)`，`Tests  1629 passed (1629)`，`Duration  104.19s`。工程检查 `Test Files  9 passed (9)`，`Tests  70 passed (70)`，`Duration  85.85s` |
| 上项内 `pnpm exec vitest run --project unit --coverage` | 读取 coverage-summary.json，引擎行 1129/1165（96.9%）、分支 890/996（89.35%），均无跳过。覆盖率门禁及忽略标记扫描通过 |
| `pnpm build` | 前端 `200 modules transformed`、`built in 243ms`，服务端 `92 modules transformed`、`built in 84ms` |
| `pnpm test:perf` | `3 passed (3.8s)`。入口与全部客户端产物隔离检查通过，5 次冷启动中位数 ≤ 2 秒 |
| `git diff --check`、`git diff HEAD^ HEAD --check` | 均无输出 |
| `pnpm test:e2e` | `Running 114 tests using 1 worker`，`114 passed (7.6m)`。Chrome 60、Firefox 27、WebKit 27。新增的横屏记录、新发言焦点、长台词键盘用例分别是第 22–24、82–84、109–111 项 |

PRD Product Type 为 game + web app。适用回合流程、投影、键盘和触控、真实裁切、首屏、依赖与产物检查。N/A 项按 PRD 与 RULES §1 处理。纯浏览器回合制无需主机或应用商店认证、手柄与帧预算。无账号、多用户资源授权、离线同步、关系库迁移、公开检索页和存档版本化。未改无界面批量对局，单独 `pnpm selfplay` 不适用。AC-16、17 核对生产整局入口、动作与事件，浏览器只用脚本 AI。

### 阻塞项和复现

依据 PRD FR-18、FR-51、FR-54、NFR-6，F30、F40，RULES UI-7、A11Y-1、012 §2.4、§2.5、AC-9、11 以及 C-308、C-398。两项均在**玩家主动要求阅读**之后检验整行文字，均有可重复的对照。严重性按当前功能评定，正式构图仍按 036。

#### C-401 同步提示挤掉横屏记录正文

- 以 640×360 开始，种子 13 离线演示，轮到本人发言。前面的实时增量超过 200 帧后重开本局，显示「实时连接出现波动，正在自动同步最新发言…」。从输入框 Shift+Tab 到公开列表，分别按 Home、End。再到「收起记录」按两次 Enter，切到狼队、切回公开。本人投票时暂选一人也能复现。
- 原始入口为 `src/server/stream/bus.ts:53–58` 的重放窗口已满且断点早于最旧帧。`src/server/routes/stream.ts:101–105` 回传 error，客户端正常轮询，`src/client/use-stream.ts:121–122` 与 `App.tsx:332` 保留异常提示。`SpeechFeed.tsx:322–326` 额外占一行，`styles/short-table.css:2–6、55–58、320–331` 把面板下限压到主区高度，标题和提示之后没有给正文保留一行所需的空间。焦点、提示、滚动值均正常，文字被列表自身裁切。
- 实跑 `node "$T\windowall.cjs" sync window`，三端退出 0。只在临时服务进程内记录实际总线并通过 publish 向已离开的测试局填充补偿窗口，使用公开投影拆出的 103 帧和额外模拟的 97 字。保留正式 replay、SSE 路由、EventSource、GameLoop 和 GET 轮询。三处均记录 `n: 200, replay: true`（断点 0 无法补发），Chrome、Firefox、WebKit 在重开及自动重连中分别 8、5、9 次收到该分支。未调用真实模型或制造外网故障。
- 没有提示时六个尺寸的发言路径 90/90 可读。出现提示后，在 640×360 本人发言时三端可读区各高 19.16、19.42、19.44px，字行高 20px。两阶段各五个操作合计 30/30 没有完整一行。568×320 还额外等 950ms，分别用滚轮翻到首尾，共 48/48 不可读。例如 Chrome 发言末行在 y=144.23–164.23，列表从 152.23 才开始，滚动已到 342/342。720×360 发言时 13/15、投票时 15/15 不可读。844×390、360×568、360×720 两阶段共 90/90 正常。保留草稿，只有主动提交一次发言，未代投。
- 更短的复现用 `tests/e2e/channel-history.ts:3–76` 的 openChannels，模式分别为 speech、vote。在其设置路由以后，将 `**/stream` 的响应固定为 HTTP 200、text/event-stream、`id: 0\ndata: {"type":"error","id":0,"message":"SNAPSHOT_REQUIRED"}\n\n`，重载页面并关闭公开提示。保持 GET 投影正常。三端 120 个采样点全部完成。568×320、640×360 各 30/30 失败，720×360 有 22/30 失败，844×390 通过 30/30。此前探索用过空正文的模拟 done，末条为空，已排除那一组恢复数据。上述数字只采用协议帧或实际服务。
- 建议按记录标题、提示和一行可读正文的实际高度分配短屏空间，必要时让主区独立滚动。保留错误提示，避免额外按键才显示目标。给 `tests/e2e/reading-keys.ts:49–86` 增加同步提示和正常网络对照，分别确认首尾行、切换频道和开合时的焦点。

#### C-402 展开身份卡后 Home 只露出首行的一部分

- 无需断线。首页种子 13，360×568 本人发言时保留草稿，或到放逐投票时暂选一人。Shift+Tab 到「我的身份」按 Enter，再 Tab 到公开列表。按 End、Home，在顶部仍只有署名和半行字。再按 Home 等 650ms 后依旧。按一下下键又从上方裁切。Shift+Tab 到「公开发言」按 Enter，身份卡收起，回列表 Home 后立即可读。
- `src/client/styles/phone-discussion.css:274–309` 在宽高均不超过 639px 时把面板下限缩到 118px。`styles/short-table.css:3、322` 排除了展开身份的布局。`SpeechFeed.tsx:122–126、240–264` 的主动选频道会通知页面收起身份卡，Home / End 只移动滚动区，保留当前身份布局。在 360×568 的 Chrome 发言阶段，列表 302.80–352.38，首行 339.80–359.80，超出 7.42px。Firefox、WebKit 分别超出约 7.57、7.54px。列表获得焦点且 scrollTop=0，轮廓在可见范围内。
- 初次 `node "$T\idall.cjs" confirm identity,protocol`，Chrome、WebKit 退出 0。Firefox 从输入框正向 Tab 37 次未到身份键，采样器退出 1，随后单独的协议场景在同一进程完成。用 `node "$T\mixedall.cjs" follow identity firefox` 记录到跨出页面后返回输入区，改用反向 Tab 可达，退出 0。统一用 `node "$T\backall.cjs" reverse identity`，三端退出 0。每次从当前控件反向 5–8 次到身份键，66 组都能按 Enter 打开。首次收集的两端和补测 Firefox，与统一路径的正文结果一致。
- 360×568、360×600、360×639、375×568 两阶段三端的 Home 共 24/24 无完整首行。两个 568 高度追加的重复 Home 和下键各 12/12 仍无完整行。360×640、360×720、375×667 以及 568×320、640×360、720×360、844×390 的首行均正常，全部 66 次 End 能读末行。切公开收起身份后，132/132 个采样点可读。横屏保留身份时，统一反向路径另有 20 次列表轮廓边缘越出，中心和文字可见，未另列整键不可用。
- 建议让主动读首尾时的布局也为署名和完整字行分配高度，或让切频道和键盘阅读共用已验证的收起身份路径。回归覆盖 639 / 640px 高度两侧，同时保护身份卡内的 Home / End、暂选、草稿和未主动阅读时的滚动位置。

### 第十九轮三项原路径和相邻入口

在 B 实跑 `node "$T\obsall.cjs" paths real,notice,stage,combo,edge`。Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2 各自启动脚本化服务和浏览器，三进程均退出 0。观察器记录命中、坐标和滚动值，退出 0 只表示采样完成。文字用 `tests/e2e/readable-history.ts:48–83` 的 Range 整行与三点命中检查，按祖先实际裁切边界求交。按钮和焦点另验中心、九点、3px 轮廓加 2px 偏移，几何容差 1px。用脚本播报或禁用朗读，未调用云服务。

- **C-398 原路径已修复**。以 `/?home=1&seed=13` 从首页选离线演示，等本人发言后留着草稿。用实际输入框、选票键出发，Shift+Tab 到列表，以 Home / End 分别定位。依次收起、展开、切狼聊、切回公开，再按 Home、End、End。对 720×360、568×320、844×390、360×568、360×720、1024×600、1100×800、1280×800，两阶段三引擎共 96 组，重开 96/96、狼聊 96/96、回公开 96/96、再次首尾 288/288。焦点在目标上，中心命中且正文可读。另在前后两阶段的 720×360、360×720 以 Enter、Space、坐标鼠标和触控分别开合及切到狼聊，48/48 可读。两处用 Escape 打开菜单、Tab、Escape 关闭，共 96/96 回到可见有效键。WebKit 指针激活有 8 组未把焦点放在所点按钮上，键盘路径均获焦。公开键有 8 次命中 8/9 点，中心均可操作。读记录未代发，草稿未丢。Chrome 开始发言、投票时见 9、14 条正文，动作序列仅两次狼票、上警选择、警长投票与主动提交的一次发言。
- **C-399 主动跳转已修复**。投影中先有 5 条长话，关声后从菜单 Tab 到列表读开头。村民再听一人，狼人增加两条并轮到自己。等 450ms，Shift+Tab 到提醒，分别用 Space、Enter。360×720、1024×600、1100×800、1280×650、720×360 三端共 30 组。触发前提醒 30/30 可达。激活 250ms、1150ms 后各 30/30 列表获焦、已到底且看到末行，紧接 Home 30/30 回首行。内置测试另禁用浏览器朗读，以 MutationObserver 核实同批两条只挂一次提醒。
- **C-400 已修复**。狼人与村民各在 1024×600、1280×800、360×720、720×360、568×320、844×390、360×568 实跑三端。2 号在历史，3 号台词 234 字，4 号思考。从菜单 Tab 到台词按钮，以 Home、下、PageDown、End、Tab、Shift+Tab、End、Home 读首尾。84 次 Home、84 次 End 都命中对应字符上下和中心。仅按 Tab 时 Chrome、Firefox 可停在正文，WebKit 到下一条，反向返回后仍能读。按 Enter 前六页分别录得 `playing-3`，随后 `played-0`，未提交动作。4 号转实时增量后，反向 Tab 到正文，42 次 End 均见末字，84 次 Home 均见首字，done 后 6/6 回到菜单键，九点命中。仓库用例另测向上翻页、滚读不推进和页面原点。
- **被动阅读位置**。还没选择提醒，只因轮到自己而出现输入框，三端在 1024×600 和 720×360 仍有 6/30 次首行被挤出。Chrome 小横屏的列表从 y=197.09 开始，主区下界 201.45，scrollTop 仍为 0。这与按键跳到末行后失焦不同。依 012:986 已交由 032 处理被动新增与外层位置，保留为待验项。

### B 单点撤除和逐条验收

从 B 串行执行 `node "$T\mut.cjs" game r1`、`node "$T\mut.cjs" browsers r1` 与 `node "$T\mut.cjs" unit r1`，三组外层均退出 0。每组先通过表中对应的全部测试，每次对当前待审文件做独立字节备份，断言只命中一处，核对写入内容和唯一 Git 差异，再执行该行定向命令，finally 按备份还原。**36 次内层命令均退出 1，原因见表。** 完整恢复后同组同范围再通过。后用 `node "$T\evidence.cjs"` 对比原始 741 文件清单、备份、重建的变异、还原后的文件和失败日志，退出 0，输出 `checked 36`。两表写 SHA-256 前八位，左侧为改前及还原值，右侧为注入值。没有整条变异仍绿、漏跑、注入错误或环境失败。

| 分组 | 真实命令与过滤 | 基线与恢复，均退出 0 |
|---|---|---|
| AC-8、9、10 | `node scripts/test-e2e.mjs game.spec.ts --grep "<筛选>" --project=chromium`，前后将三项用正则或连接 | `3 passed (31.1s)` → `3 passed (15.2s)` |
| C-398 至 400 | `node scripts/test-e2e.mjs browsers.spec.ts --grep "<筛选>"`，不限制项目。前后用 `横屏发言和投票时键盘展开\|键盘直达新发言\|用键盘读完正在播报`，单条只用对应的一段 | `9 passed (25.7s)` → `9 passed (22.5s)` |
| 其余 AC | `node node_modules/vitest/vitest.mjs run --project unit --project client --maxWorkers=2 --reporter=verbose <测试文件> [-t "<筛选>"]`。前后不带 -t，合并下表去重的 20 个文件。单条只运行对应文件和筛选，标明全文件的两项不带 -t | `Test Files  20 passed (20)`，`Tests  294 passed (294)`，`Duration  33.89s` → 同 20/294，`Duration  17.88s` |

#### 对应上轮问题的七次反向验证

| 编号和行为 | 撤回位置 | SHA-256 | 实际命中 |
|---|---|---|---|
| 398a 恢复固定 150px | styles/short-table.css:323 | 2c629216→1cffa897 | 3 failed。action-keys.ts:230，轮廓存在，reachable 由 true 变 false |
| 398b 移除 Home / End 拦截 | SpeechFeed:242 | f571b401→e51a1a2c | 2 failed，1 passed。Firefox 的 readable-history.ts:31 列表下沿 211.25 越过 201.45。WebKit 的 action-keys.ts:230 失败。Chrome 仍通过 |
| 399a 不把焦点交给列表 | SpeechFeed:190 | f571b401→6fe5689d | 3 failed。action-keys.ts:221 预期 focused，实际 inactive |
| 399b 只看当前台词序号 | GameStageColumn:57 | 2a4e103d→dfc9b43c | 3 failed。reading-keys.ts:120 提醒挂载 2 次，预期 1 次 |
| 400a 跳过按钮内的键盘滚读 | GalgameStage:264 | 458ff529→828553c3 | 3 failed。reading-keys.ts:161 下键后偏移仍为 0 |
| 400b 实时正文 tabIndex 改为 -1 | GalgameStage:157 | 458ff529→cf1edfa2 | 3 failed。reading-keys.ts:156 实时正文 inactive |
| 400c 不恢复根节点上的焦点 | GalgameStage:15 | 458ff529→7ecca0ce | 3 failed。action-keys.ts:221 实时舞台消失后菜单键 inactive |

#### 29 条标准

以下裸组件名指 `src/client/components/<名>.tsx`，其余产品路径相对 `src/client`，server 相对 `src`。测试裸名指 `tests/client/<名>.test.tsx`，带扩展名的 game-state 在同一目录，其他测试位置相对 `tests`。AC-8 至 10 在 game.spec.ts 注册，下表标实际断言位置。每条列一种实测退化，完整适用范围见 A。除下文明确列出的行为失败、人工和相邻范围外，本轮自动验收通过。

| AC | 单处注入和行号 | SHA-256 | 用例位置与筛选 | 实际退化及断言 |
|---|---|---|---|---|
| 1 | StatusBar:80 去掉模型名 | dad874eb→fd8668ee | status-handoff:38  `模型名完整` | 缺少实际长名。状态条、警长、倒计时另由 status.spec 和 components 检查 |
| 2 | TermHint:36 取消术语与说明关联 | 10eaa6f2→fed0e0a7 | components:99  `点击或聚焦时显示解释` | aria-describedby 是 null，预期对应浮层 id |
| 3 | OnboardingHints:57 把术语标签写死 | e5ed7c37→0ed6b959 | security/no-hardcoded-terms.test.ts:76  `术语标签字面量` | 扫描报 OnboardingHints.tsx 出现「刀」 |
| 4 | SpeechInput:43 提示预填到正文 | 504caeec→2520010d | result-batches:121  `提示独立于输入值` | 普通发言与遗言均本应为空，两项失败 |
| 5 | OnboardingHints:37 将引导已读判定改为 2 | e5ed7c37→cc11e8c9 | components:120  `关闭后写入本地标记` | 重挂载仍有引导标题 |
| 6 | board-presentation.ts:53 把播放席改成等待 | 2f3787f4→8ce8fd68 | turn-status:206  `补听 5 号` | 唯一高亮席位从 5 号变成空集 |
| 7 | game-state.ts:137 错误带入前一天事件 | 66fcf5bc→ea265d17 | game-state.test.ts:162  `第二天开始时` | 第二天发言席意外含 1、2、3 |
| 8 | styles/layout.css:5 最小宽度改为 397px | a196c4a7→80b3d15c | e2e/game-layout.ts:15  `360px 视口没有横向滚动` | 360px 横向溢出 37px，要求不超过 0 |
| 9 | styles/layout.css:178 桌面改为单列 | a196c4a7→7723847a | e2e/game-layout.ts:30  `1100×800 桌面布局` | 预期两栏，实际一栏。常规九席、身份、菜单通过。短屏阅读另见 C-401、C-402 |
| 10 | styles/layout.css:215 底栏上移 72px | a196c4a7→20deaa31 | e2e/game-layout.ts:230  `手机视口下输入区不遮挡状态条` | 重叠 64px，要求不超过 0 |
| 11 | use-dialog-input.ts:8 放过长按重复键 | a2c81a02→94894511 | action-keys:50  `按钮拦住` | 两条断言预计 false，实际 true。完整键盘主路径通过，记录阅读例外见下 |
| 12 | styles/global.css:137 去掉全局轮廓 | ce67a9a2→2a0286a6 | a11y:72、79  `AC-12 · 焦点可见` | 正向轮廓和禁用扫描两项失败。身份展开分支另有边缘裁切 |
| 13 | styles/global.css:67 降低夜间次要字色对比度 | ce67a9a2→40700ff4 | a11y:155  `白天 :root 与黑夜` | 夜间 muted / bg 对比度 1.4801，门槛 4.5 |
| 14 | StatusBar:97 清空倒计时文字 | dad874eb→6a7b9381 | components:44  `倒计时用 role=timer` | timer 内容为空，预期包含 30 |
| 15 | App:193 移除补听时的阶段说明 | 42e1105e→571f1603 | turn-status:212  `补听 5 号` | 公告缺少 5 号播报中和本人待接手。系统实际听感未验 |
| 16 | server/game-loop.ts:51 重复启动时返回已新建 | 55b93a00→2117a24c | server/game-loop.test.ts:212  `重复 POST` | 重复 POST /play 得 202，预期 200。原套另验生产入口、终局和序号 |
| 17 | server/orchestrator.ts:1042 撤去路由已提交检查 | 82538b36→39b2490b | server/channels.test.ts:758、971  `路由写入后编排层跳过` | 运行到第二次提交时，orchestrator.ts:1177 抛 PHASE_MISMATCH，DAY_VOTE 拒绝 SPEECH。该变异另有同因未处理拒绝，先于无 REJECTED 断言失败 |
| 18 | server/config/phase-timers.ts:33 狼票默认 20 秒改为 19 秒 | 407a0541→b0dbc9c3 | server/phase-timer.test.ts:58、154  `全文件` | 19 对 20、19000 对 20000，共 3 项失败，77 项通过 |
| 19 | App:134 blocked 心跳 5 秒改 6 秒 | 42e1105e→879200b3 | turn-status:282  `blocked 期间每 5 秒` | 到 5 秒仍只有一次报告 |
| 20 | GalgameStage:272 台词按钮忽略空格 | 458ff529→859ea12d | voice-stage:311  `队列空后发 played` | 预期推进后消失的台词还在。语音门闸和手动推进另见 A 及 C-400 |
| 21 | NightAction:104 到准备门槛仍不可准备 | 832f2455→71ce494f | wolf-chat:53  `全文件` | 到点找不到「准备完成」。1 项失败，5 项通过 |
| 22 | GameFooter:257 暂选即确认 | c6726765→05ee4138 | wolf-vote:126  `确认提交` | 首次 WOLF_VOTE 的 confirmed 为 true，预期 false |
| 23 | GameFooter:139 取反上警意图 | c6726765→420c1609 | sheriff:99、113  `点「上警」\|点「不上警」` | 上警与不上警的 run 两处不符 |
| 24 | GameFooter:93 死者不能操作遗言 | c6726765→b6aaaf78 | last-words:297、314  `死者轮到自己时\|死者也可以跳过遗言` | 遗言输入与跳过两处均找不到入口 |
| 25 | ResultModal:15 入夜自动关闭推迟 100ms | c9ecfb01→1be631fb | result-batches:66  `同一入夜重渲染` | 到 2 秒关闭回调为 0，预期 1。弹窗陷阱另由 result-batches 覆盖 |
| 26 | GameMenu:53 菜单打开不聚焦 | 4d3db179→e4b2e3d2 | game-menu:61  `打开后初始焦点` | 焦点停在按钮，预期进入对话框 |
| 27 | use-game-session.ts:120 宽限从 3 秒延至 3.1 秒 | e4eccd62→5af3020b | settlement:72  `宽限届满` | 3000ms 刷新入口仍为 null |
| 28 | SpeechFeed:302 删掉单行降级标记 | f571b401→392765b8 | app:205、262  `degraded SSE\|committed DEGRADED` | 实时和已提交路径都找不到「模型降级」 |
| 29 | VoteInput:104 回执省去目标与锁定状态 | 63175f80→32924913 | playtest-ui:17  `显示已投给谁` | 缺少已投给 3 号且锁定提示。契约计数和跟随另由 shared 与 playtest-ui 检查 |

### 五维结论、适用边界和建议

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 遵循 | FAIL | 012:127、129 的直接打开与纯键盘阅读有两处裁切。先修 C-401 和 C-402，保留已通过的 3 条新增用例和旧操作 |
| 工程规范 | NEEDS WORK | short-table.css:2–6、320–331 和 phone-discussion.css:274–309 组合违反 UI-7 的正文要求。覆盖实际文字边界和祖先裁切，保留提示与键盘焦点。组件、样式、测试分层与类型检查通过 |
| 安全 | PASS | GameStageColumn.tsx:57–68 只进一步筛选可见行。app-helpers.ts:145–183、197 起按公开投影和本人狼队权限取值。用 React 文本节点显示，无新增原始 HTML、鉴权分支、日志、密钥或整局序列化。建议保留普通身份无狼聊和同席不同序号的隔离断言 |
| 性能 | PASS | use-voice-handoff.ts:25、GameStageColumn.tsx:57–68 对本局消息做线性筛选，GalgameStage.tsx:27–50 和 SpeechFeed.tsx:127–146 只在指定阅读时调整位置。未加 API、计时器或依赖。继续用首屏检查与长记录样本观察大局，不为本轮另设缓存 |
| 可维护性 | NEEDS WORK | reading-keys.ts:49–86 能捕捉重开和切频道回退，但缺少带同步提示及保留身份卡两条分支。复用现有投影、文字和焦点断言，在 639 / 640px 边界加入对照。TEST-STRATEGY.md:463 仍只指向 §8.26–8.29，建议补上后续回归位置 |

- 对照 C-307、C-308、D63–65，不再要求固定侧栏位置。F26 与 018 共用。依 C-313 区分并行狼聊狼票与串行白天交接。终局优先采用 PRD FR-53、F68 与 C-334 的谢幕路径。保留 011 输入与输出契约，未改引擎、动作、时限、事件、可见性或复盘推理来源。没有新增 §6 未决玩法分支。
- 未验证（unverified）包括 TEST-STRATEGY.md:493 和 §4 M-3 的 macOS VoiceOver 听感（AC-15）、M-6 的实体手机与软键盘（AC-8 至 11）。沿 C-124 单列。WebKit 不等同于真实 Safari，也未另测 Edge、真人音质、线上模型或真实外网中断。投影和浏览器检查未替代这些项目。

### 复跑依据和收尾

- 按 SUBAGENT-REVIEW §3 采用双副本例外。原件是干净提交。先在 A 完成本轮全部适用自动检查，之后保持 A 不变。B 单独做定向正例、变异、恢复、正例和浏览器采样。工具版本、依赖锁、配置和受控字节一致，输出、可写缓存和服务分开。未补跑第二次全量。额外采样器第一次错误假定 Firefox 会从底栏正向 Tab 回到顶栏，已跟踪焦点、统一反向入口并复现。该限制不影响三组定向前后结果和两处稳定的正文失败。
- 落盘前重跑 `node "$T\audit.cjs"`，原件、A、B 各 741 份文件，HEAD、树、清单、索引及全部 SHA-256 均同基线。三处状态为空。无额外补丁、新文件或待恢复改动。两次 `git -C "<副本>" status --porcelain --untracked-files=all --ignored -z` 逐项同实物核对，A 52235 条、B 51912 条，均含 35080 个联接别名，均为 `unmatched 0`。各有 16504 个依赖文件，路径和大小一致，内部联接各 675。两份 dist 各 98 个文件，测试结果各 1 个。A、B 分别产生 495、207 个缓存文件与 56、22 份局日志，A 另有覆盖率摘要 1 份。49120 至 49129 无本轮监听残留。
- 从原件分别执行 `git worktree remove`，退出 0。两处均解除登记，仅剩 node_modules。逐份核对绝对路径、354 个实际目录、零普通文件和 675 个内部目录联接，全部对应此前清单。两目录分别整体回收。T 复核 2814 个工具、输出、备份和临时文件，零链接，整体回收。三条回收记录原始位置均为 `C:\Users\10713\AppData\Local\Temp`，原路径均已消失。
- 写前旧评审报告 SHA-256 为 `73b513fa5005ccb0c5a1eaaecdc18c959de4946816686188b3101382c1e69999`，RFCS.md 为 `57110c5a40b3145fe482b0c7cfbd896662b81c8e7f225378b8dcd73fba6abc78`。其余 739 份受控文件的清单摘要为 `706245629fd6a0c2e71d7ce8c6363e891e6bc59ad0995a7950a066000f773bff`。仅追加本轮、更新索引版本、§2、§8.178 与变更历史，保留旧轮次和原暂存区，未提交、推送、合并或改动任务分支。

## Round 21 -- 2026-12-22

**Changes requested，风险 High。** `df41038` 的仓库全量检查通过。第 20 轮 C-401、C-402 的原始路径和对应反向验证均通过。另有两种可重复的阅读中断，合入前需修复 C-403、C-404。窄横屏同步时旧消息被裁，读旧消息中段时接手又会使原话移出视野。

### 范围与输入

- 本轮由全新上下文独立评审，未参与实现，未读实现对话。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，分支 `codex/rfc-012-stage-and-focus`，HEAD `df410382459f81cdde6082b709c883f093dbb3d8`。`git status --short --branch` 仅分支行，`git status --porcelain --untracked-files=all` 为空。§2 的 012 为 Implemented，§3 与 RFC 抬头均仅依赖 011，已 Reviewed。
- 以 RFC-012 §8.3、§8.26 以后各轮及 1080 行起的文件说明、TEST-STRATEGY.md:461–495、Round 20 和实物核对全部 29 条 AC。相对 `54dc20d4` 的 `git show --stat HEAD` 为 `13 files changed, 600 insertions(+), 25 deletions(-)`。四份客户端样式为 global、phone-discussion、short-table 与新增的 compact-history，五份浏览器代码为 browsers.spec、channel-history、reading-keys、voice.spec 和 voice-tts.spec。另有本 RFC、测试策略、索引和上轮评审。无删除、补丁、另行复制或未提交的输入。
- 在 `C:\Users\10713\AppData\Local\Temp` 用 `git worktree add --detach` 建立 `h012r21-aa835A` 与 `h012r21-aa835B` 并核实 `git worktree list --porcelain`。A 仅跑完整检查，B 用于定向验证、浏览器测量和逐项变异。`h012r21-aa835T`（T）存放临时工具、输出、测量、摘要和备份。分别指向独占的 TEMP / TMP / TMPDIR、npm 与 pnpm 缓存、Python 字节码目录，分开工作树内的构建、测试、覆盖率、Vite 缓存与对局数据。A 的 E2E / PERF 端口 49280、49281，工程检查的固定端口单独使用。B 用 49282、49284 至 49289。
- 从原件执行 `node "$T\audit.cjs" start $Root $A $B`。三处均为相同提交，树 `e1aeba7b36cb849bd40b597b4ded2200f58298d4`、状态为空、索引 `git ls-files -sz` SHA-256 为 `ca76873fcc1ed8d7d4f95a8b082f14ce53e4d9c0e499f9df7d3635be32e0956f`。按 Git 顺序的路径与逐文件 SHA-256 对组成的 JSON 摘要 `81b8450ef9f55a27a28bd81ca6da82a375413006431bf6b9f2b0ac567ec60fd8`。742 份受控文件逐一相同，含测试配置、构建配置和二进制。
- Windows，A、B 分别核实 Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg / ffprobe 9.0.2。两处 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 退出 0。未复制密钥、.env、旧日志和构建产物。离线依赖来源和共享工具只读。两份安装锁及仓库锁 SHA-256 均为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。核对各自 16504 个依赖文件和 675 个内部联接，排除独立生成的 Vite、Vitest 缓存。224 个字节差异中 222 个是 .bin 脚本内的副本绝对路径，标准化路径后只剩安装元数据 prunedAt 和 lastValidatedTimestamp 两个时间字段。

### A 独立全量

从 A 根目录串行运行，以下均退出 0，不另行筛选测试。关键原始输出列于表中。Node 提示实验性 UNDICI-EHPA，Playwright 提示 FORCE_COLOR 覆盖 NO_COLOR。

| 命令 | 实际输出 |
|---|---|
| `pnpm test` | `Test Files  168 passed (168)`，`Tests  1629 passed (1629)`，`Duration  107.52s`。工程检查 `Test Files  9 passed (9)`，`Tests  70 passed (70)`，`Duration  114.36s` |
| 其中 `pnpm exec vitest run --project unit --coverage` | `coverage/coverage-summary.json` 行 1129/1165（96.9%），分支 890/996（89.35%），两项 skipped=0。忽略标记扫描通过 |
| `pnpm test:e2e` | `Running 120 tests using 1 worker`，`120 passed (7.8m)`。Chrome 62、Firefox 29、WebKit 29。同步、开身份和新发言分别在 23–25、85–87、114–116，语音专项在 56、57 |
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint` | `eslint .`，无诊断 |
| `pnpm format:check` | `All matched files use Prettier code style!` |
| `pnpm build` | `200 modules transformed.`、`built in 221ms`，服务端 `92 modules transformed.`、`built in 89ms` |
| `pnpm test:perf` | `3 passed (3.9s)`，入口与全部客户端产物检查和五次冷启动交互中位数 ≤2 秒均通过 |
| `node scripts/verify-skills.mjs` | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。F3、4、5、6、8、9、10、14、19、26、31、58、60、65 跨 RFC，F45 暂缓 |
| `git diff --check` 与 `git diff HEAD^ HEAD --check` | 无输出 |

PRD Product Type 为 game + web app。本轮检查回合、界面、可见性、输入、无障碍、加载和浏览器交互。N/A 项按 PRD 与 RULES §1 处理。纯浏览器回合制不需主机或移动商店认证、帧预算与手柄。无账号、多用户资源授权、关系库迁移、存档版本、搜索落地页和离线同步。未改无界面自动对局，额外的 `pnpm selfplay` 不适用。实际牌局均用脚本 AI，未调用付费服务。

### B 复现与相邻入口

`pnpm build` 退出 0（200、92 modules transformed，604ms、76ms）。B 启动独立测试服务，使用实际前端、脚本对手、内存存储。Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2 各跑一份。以下浏览器测量命令均在 B 根目录，通过 T 中的临时脚本运行。每组进程退出 0 只证明采样完成，行为判定另看实际值。

- 首次 `node "$T\group.cjs" real id,sync,fixtures` 用 tsx 加载脚本。三端对浏览器内函数报告 `__name is not defined` 或 `Can't find variable: __name`，退出 1。朗读替身和可读行检查都依赖该转换，不能保证首批未调用本机合成，未采用这批数据。换用 TypeScript 转译浏览器辅助函数，在页面初始化时禁用合成，实局另断言合成已禁用，从开局重做。一次临时统计未过滤版本记录导致读取缺失字段报错，按记录类型重算，无丢样。
- `node "$T\group.cjs" sample id,sync,fixtures,mid,edges "chromium,firefox,webkit" measure.cjs`（49284–6）与 `node "$T\group.cjs" adjacent compare,more "chromium,firefox,webkit" measure.cjs 3`（49287–9）。用 `readable-history.ts:46–85` 的 Range、实际裁切祖先交集、整行首中尾三点命中判定正文，另取焦点轮廓、元素中心、滚动、身份开合和草稿或暂选。读中段时逐条记录整行所属 `data-seq`，按交接前后共同可读的发言判断，允许高度缩小和换行。没有以滚动像素相等代替阅读证据。
- 实局从 `/?home=1&seed=13` 选离线演示，按真实夜间、竞选与天亮入口推进。发言留草稿，放逐投票暂选一人。每局动作仅两次狼票、上警选择、警长投票及一次主动 SPEECH。发言和投票的公开记录分别有 9、14 条。额外使用 `channel-history.ts` 的投影和 SSE 协议帧核验。
- **C-401 在原路径已修复。** 离开仍有效的脚本局后，向该局实际 StreamBus 发布 200 条模拟增量（取公开投影 85 字，追加 115 字），保留正式 replay、路由、EventSource 与 GET 轮询。`replay(gameId,0)` 返回 undefined。沿 `stream/bus.ts:53–58`、`routes/stream.ts:101–105`、`App.tsx:332` 和 `SpeechFeed.tsx:322–326` 进入同步提示。三端实际超窗分别 4、3、6 次。在 640×360、568×320、720×360、844×390、360×568、360×720、540×320 从输入框或暂选反向 Tab，按 End、Home、End，收起再展开、切狼聊读首尾、切回公开。568×320 另等 950ms 后用滚轮读两端。348/348 个采样点目标行、焦点、同步提示、暂选或草稿均正常。640×360 发言时正文高分别为 41.41、41.67、41.69px。正常网络四档横屏另有 204/204 点通过。
- **C-402 在原路径已修复。** 正常联网，反向 Tab 到「我的身份」按 Enter，再 Tab 到列表按 End、Home、End，选公开收起身份再读首尾。复验 360×568、360×600、360×639、375×568 及 360×640、360×720、375×667、568×320、640×360、720×360、844×390。两种 568 高竖屏另等 660ms 再按 Home 及下键。354/354 点可读且焦点有效，前四档原失败的 24/24 次 Home 完整。同步和身份组合 360×568、360×640、568×320、720×360 共 132/132 点通过。
- 用投影重跑同步、正常身份和组合，348、354、132 点全部通过。同步投票包括带竞选、降级标记的首末句。普通网络和同步状态另做 35 档相邻宽高的两阶段 Home / End 对照。正常 420/420 通过，同步 371/420 通过，剩余 49 个点全部落在 C-403 的较窄横屏。

### 阻塞项

#### C-403 同步提示下，宽 539px 的横屏仍读不全首尾

- **操作。** 用上面的超窗重开路径，窗口设为 539×360，轮到本人发言或放逐投票。Shift+Tab 从草稿或暂选回列表，按 Home、End，或收起再展开、切到狼队再回公开。最小复现可用 `openChannels(page,'vote',true)`，沿 `reading-keys.ts:110–155` 的步骤，把 540×320 换成 539×360。无需真实网络故障。
- **实测。** `node "$T\group.cjs" narrow sync "chromium,firefox,webkit" narrow.cjs` 在三端退出 0，重开后实际超窗 5、4、7 次。539×360 的两个阶段含滚轮共 60/60 点看不到完整目标行。500×360、512×320、539×320 共 144/144 点同样失败。对照 540×360、540×320、568×320、360×568 共 204/204 点通过。全部 408 点列表或按键的焦点有效、同步提示可见，草稿和暂选保留。
- Chrome 发言，主区仅高 84px，列表 y=166.27–187.43。首行 y=175.50–195.50，末行 y=156.75–176.75。Firefox / WebKit 的列表分别高 21.42 / 21.44px，文字同样被裁。同步且保留身份时，539×360、512×320 的 36 个点正文可读，但焦点框贴边被裁、同步提示在主区外。收起身份后这两档 24 个点恢复提示又裁到正文。540×360、360×568 保留身份及收起后的 72 个对照点通过。
- **原因和建议。** `layout.css:5–11` 允许主区收至 84px。`short-table.css:333–344` 在矮主区将面板下限设为 100cqh，`compact-history.css:52–74` 将同步提示并排的条件限于宽 ≥540px。更窄时，标题、同步提示占据上下两行，`compact-history.css:80–115` 使短正文在两行署名旁居中，21px 的列表放不下短句上下余量。展开身份还会走 `phone-discussion.css:153–184` 的另一布局。按 PRD FR-18、51、54，F40、UI-7、012 §2.4、AC-9、11 和 C-308，按实得空间保留完整正文、提示和焦点。补 539 / 540 两侧、短句与长句、开合身份和滚轮两端的对照。

#### C-404 读旧发言中段时，交接后换成了别人的话

- **最小复现。** 沿 `reading-keys.ts:206–243` 的 720×360 场景，使用 `openChannels(page,'arriving')` 并禁用合成。读到五条的开头后再按两次 PageDown，分别等滚动停稳，调用 `finishSpeaking()`。不点「有新发言」。Chrome 在 scrollTop 保持 266px 时从只见 seq 8 变为只见 seq 9，交接后 500ms 和 900ms 均未恢复。按原用例留在 Home 就看不出。普通网络、同步、静音的投影用例每种各 48 组滚轮阅读，分别 11、7、13 组在交接后完全看不到原本读到的发言。另测三端 Home 18/18、End 18/18 正常。
- **真实引擎投影。** `node "$T\projection.cjs"` 退出 0。按 `action-keys.ts:7–48` 的方法用 seed 13，首夜后全员不上警并跳过遗言，按 `currentSpeaker` 让 3 至 9 号顺序 SPEECH。取 `project({state,events,observer:1,pending})`，先返回五或六条、pending=null，再回七条、pending=speak。记录 seq 35–41。每条为「发言内容 」加从 0 起的序号，再接六遍「我想再听一下刚才的意见，之后再定。」共 108 字，另用 29–60 字的不同句子对照。保留真实 UI、轮询和投影，浏览器只接收本人可见信息。
- `node "$T\group.cjs" legal legal,keys "chromium,firefox,webkit" legal.cjs 3` 三端退出 0。Tab 到列表，Home 后以滚轮定位第 3 条中段，等 420ms。720×360、568×320、667×375、360×720、1024×600，五条或六条交接，两种文本。60 组中 19 组前后可读行所属的发言集合完全无交集（Chrome 5、Firefox 2、WebKit 12）。Chrome 720×360 短句时 scrollTop 保持 204，列表由 684×125.41 变为 574×60.06。原本可读 5、6 号，此时只看到 7 号，前两条正文的下沿分别为 y=71.28、121.87，均已在列表上沿 136.81 之上。WebKit 720×360 用纯键盘按两次 PageDown，未操作就从 seq 36、37 换到 38，scrollTop 保持 254。9 组 PageDown 有 7 组未到底，其中 2 组错位。另测首尾各 9/9 正常，60/60 主动选提醒后仍能看末行并保留列表焦点。
- **分离新消息与交接。** `node "$T\group.cjs" control control "chromium,firefox,webkit" track.cjs` 三端退出 0。上述四种手机尺寸、两种文本和游戏内静音开关，逐帧采样。先加第 6 条仍旁听，850ms 后加第 7 条并轮到本人。前一步 48/48 仍能看到原发言，后一步 27/48 完全看不到前一步可读的发言。Firefox 667×375 长句，列表从 631×128.7 的 flex 行变为 521×75.03 的 grid 行，seq 37、38 换到 39。WebKit 360×720 长句整个过程仍是 flex，scrollTop 为 525→525→0，静音时 527→527→0。两种短句对照也回到 0。中段验证四组共 333 次采样序列均未发送动作，外层偏移未变，焦点保留在列表。未发现自动提交或隐私越界。
- **原因和建议。** `SpeechFeed.tsx:63–75、87–100、115–119、155–171` 以绝对 scrollTop 记位置，重开或切换频道时恢复，尺寸变化仅处理跟随末行。交接时 `compact-history.css:2–34、76–115` 可改变可用宽度和逐条高度，`short-table.css:2–70` 等也会影响换行。相同偏移不能保持原句，浏览器自身回到 0 时也没有对旧消息的校正。依 FR-54、F69、UI-7、012 §4 与 AC-29，建议按频道记住当前可读发言的事件号及可见文字位置，重新排版后仍让这句落在可见范围。保留跟随、主动跳转、身份卡、焦点和外层滚动。测试增加中段滚轮和 PageDown，用真实文字和事件号比较，区分单纯收到新话和同批接手。

### B 定向反例与恢复

从 B 根目录运行 T 内的工具。每次变异先保存当前测试输入原字节，核对目标位置唯一或文件准确、写后 SHA-256 与预期一致、`git diff --name-only` 仅该路径。用 finally 检查注入后的字节未被他人改动，再从备份恢复，复验完整 SHA-256 和干净状态。下表只列摘要前十位。每组前、后在同一版本运行相同选择器，每个反例仅运行对应项。

- `node "$T\unit.cjs"` 退出 0。调用 `node node_modules/vitest/vitest.mjs run --project unit tests/server/channels.test.ts -t '路由写入后编排层跳过，事件流里没有 REJECTED'`。前后均退出 0，均为 `1 passed | 21 skipped (22)`。将 :975 的目标次数 1 改为 2，`dcf6272d32 → c86bb06c15 → dcf6272d32`。退出 1，`AssertionError: expected [ { …(6) } ] to have a length of 2 but got 1`。证明确实执行到末句计数，未在 :929 提前结束。
- 浏览器统一用 `node scripts/test-e2e.mjs --project=chromium tests/e2e/browsers.spec.ts tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --grep` 加下表关键词，组内以正则或连接。M 组 `node "$T\mutation.cjs" M`，五项依次为「同步时键盘」「展开身份后键盘」「键盘直达新发言」「fake TTS 全链」「语音队列显示」。前后退出 0，`5 passed (30.8s)` 和 `5 passed (29.5s)`。表中的同步、身份、新发言、TTS、语音均指这些用例。
- `node "$T\specific.cjs" N new identity` 复验新发言、身份，前后均退出 0，`2 passed (6.9s)`、`2 passed (7.2s)`。另用 `node "$T\direct.cjs" <组次>direct direct chromium` 分别在发言和投票中查 360×568。后两组改用 `group-id.cjs`，按仓库测试顺序连续检查 360×568、375×639、360×640、720×360 的 End 和 Home、身份状态及输入或选择。
- `node "$T\follow-id.cjs" O identity home` 与 `node "$T\exact-id.cjs" P homeprior homecontent` 只跑身份，前后均退出 0，O 为 `1 passed (6.5s)`、`1 passed (6.4s)`，P 为 `1 passed (6.0s)`、`1 passed (5.1s)`。独立检查每组前后各 16/16 点通过。M、N、O 的辅助判定分别因下文所列原因返回 1。P 整组退出 0。

| 组、目标 | 单处调整及 SHA-256（原值 → 变异值 → 恢复值） | 实际结果 |
|---|---|---|
| M 同步，C-401 | compact-history.css 将主区 165px 门槛降至 0，`d16bae2754 → 944e789754 → d16bae2754` | 退出 1，`焦点操作后能直接读原话 first` 收到 false |
| M 同步，标记与正文 | 列表 6rem 门槛降至 0，`d16bae2754 → 88fb5d3d3d → d16bae2754` | 退出 1，同样在 first 得到 false |
| M 同步，静音条 | 去掉静音条相邻列表的排布，`d16bae2754 → 26651d48a7 → d16bae2754` | 退出 1，reading-keys:171 的开启语音按钮命中为 `"covered"` |
| M、N 新发言 | 列表改从网格第二行开始，`d16bae2754 → df0273782d → d16bae2754` | 两次均退出 1。reading-keys:241 到 action-keys:230 收到 `"ring": true` 和 `"reachable": false`。M 只识别后面的裁切断言，核查实际先失败的命中条件后，N 用相同变异确认 |
| M、N、O 身份 | 单独换回前版 phone-discussion.css，`ec3e011dec → 88a2e2ae3a → ec3e011dec` | 三次仓库测试均退出 1，last 得到 false。N 追加的 360×568 检查仍绿，紧凑列表样式仍在。O 四档检查退出 1，只有 720×360 两端都失败。这一项不能单独用来关闭 C-402 |
| O 身份 | 列表加 150px 顶部内边距，`ec3e011dec → eed9309ff5 → ec3e011dec` | 两项测试均退出 1。独立检查首行失败，仓库测试先报焦点轮廓 `Received: 5.078125`，超过 1。P 改为只影响正文的对照 |
| P 身份，C-402 | 仅替换 global.css 从 phone-discussion 至 replay-moments 的一段导入，按原序内联 HEAD^ 对应样式，`f5fcb191f4 → e0bdc347a7 → f5fcb191f4` | 两项均退出 1。仓库测试 `焦点操作后能直接读原话 first`。发言和投票均仅 360×568、375×639 出现 `end true home false`，360×640 与 720×360 两端正常。身份和选择均保留。恢复后全部通过 |
| P 身份，正文对照 | 同一导入段改用本版样式，宽 ≤380 时仅给第一条发言增加 150px 顶部内边距，`f5fcb191f4 → a1cf297e3f → f5fcb191f4` | 两项均退出 1。仓库测试 first 收到 false。三档竖屏 Home 失败，End 和横屏均通过 |
| M 语音，跨次读取 | 在舞台存在时开始等待输入出现，`a9275ad381 → 78a124fe48 → a9275ad381` | 正对照退出 0，`CROSS SEEN`、`1 passed (16.9s)`，同一时刻无重叠 |
| M 语音，短暂重叠 | 有输入时插入一帧同名舞台，`a9275ad381 → bdbb17d096 → a9275ad381` | 退出 1，voice.spec:102 的 overlap 预期 false，实得 true |
| M TTS，错播 | WAV 序号加二，`43708528e0 → 3823dc016c → 43708528e0` | 退出 1，voice-tts.spec:161 的 endedSeq 预期 3，实得 5 |
| M TTS，末次读取 | 收尾时发起实际局面 GET，在读正文前等 360ms，保留 wait，`43708528e0 → 11e1241496 → 43708528e0` | 正对照退出 0，`DELAYED COMPLETED 1`、`1 passed (11.2s)` |
| M TTS，不等读取 | 同一位置做延迟对照，unrouteAll 改 default，`43708528e0 → bc441a7031 → 43708528e0` | 退出 1，`DELAYED COMPLETED 0`，应完成 1 次 |
| M TTS，读取报错 | 同一位置的延后读取抛错，保留 wait，`43708528e0 → b097fe5342 → 43708528e0` | 退出 1，`Error: REVIEW_DELAYED_READ`，读取失败不会被吞掉 |

### 逐项验收

| AC | 若发生退化，以下检查会失败 | 本轮 |
|---|---|---|
| 1 | `status.spec.ts:73` 的 360 / 1280 两档逐帧核对模型全名、脚本模式、竞选中、当选 1.5 票、移交和无警长，逐行验可见性。`status-handoff.test.tsx:34` 补旧投影 | 通过 |
| 2 | `menu-interactions.ts:108` 按术语表逐字对比八个解释，检查焦点、悬停、点按、跨词切换与描述关联。`components.test.tsx:86、266` 检查提示打开 | 通过 |
| 3 | `no-hardcoded-terms.test.ts:34–81` 要求五个身份名且客户端标签字面量、JSX 文本命中列表为空。菜单正文与共享表逐词核对 | 通过 |
| 4 | `result-batches.test.tsx:109` 的发言与遗言两例要求空初值、单独提示和 `aria-describedby` 指向正确段落 | 通过 |
| 5 | `components.test.tsx:111` 检查关闭写入本地标记和重挂载，`game-menu.test.tsx:138` 检查关闭引导后帮助接手焦点 | 通过 |
| 6 | `turn-status.test.tsx:155` 要求只亮 5 号、本人待接手、快进后换回真实轮次。`last-words.test.tsx:320–355` 对照出局与遗言进度 | 通过 |
| 7 | `game-state.test.ts:63–94、137、168` 验已说席位、死亡跳过、说完后空值、次日重新起算与平票组 | 通过 |
| 8 | `game-layout.ts:5`、`game.spec.ts:201` 在 360px 比较文档宽度与视口，发言和投票都查整页无横滚 | 通过 |
| 9 | `game-layout.ts:18、49、140`、`status.spec.ts:127` 检查 1023/1024 列数、九席和菜单只读按钮。`reading-keys.ts:50、110、180` 按实际裁切、点击命中与首尾文字判定 | 需修复 C-403 |
| 10 | `game-layout.ts:188` 在手机上比较输入区、状态条和计时器边界，并以坐标核对命中。`game.spec.ts:201` 走本人输入到投票 | 通过 |
| 11 | `game-keyboard.ts:28、94` 用 Tab、Enter，核对长按不误发与再次按键的真实响应。`browsers.spec.ts:107–155` 覆盖菜单、动作保护、记录和台词连续翻读 | 动作通过，阅读见 C-403、C-404 |
| 12 | `a11y.test.tsx:62、76` 扫描 outline，`game-layout.ts:260` 验浏览器焦点，`reading-keys.ts:8–34` 检查轮廓和实际命中 | 样式通过，组合见 C-403 |
| 13 | `a11y.test.tsx:142、189、226、269` 验昼夜调色、透明合成和死亡样式，`game-layout.ts:344` 在可见文字位置核对 ≥4.5∶1 | 通过 |
| 14 | `components.test.tsx:39、55、225` 和 `a11y.test.tsx:391` 检查计时、阵营、身份与席位文字，不能只靠颜色 | 通过 |
| 15 | `game-state.test.ts:102–137`、`turn-status.test.tsx:155` 对照本人、阶段、实际播放者与下一步，计时不进入公告 | 自动检查通过，M-3 未验证 |
| 16 | `game-loop.test.ts:52–215` 经真实 /play 入口走到 finished，要求 seq 从 1 连续，重复启动返回 started=false | 通过 |
| 17 | `channels.test.ts:758–977` 对最后一位本人发言断言路由 200、零 REJECTED 和 SPEECH 恰一次，整局另由 `game-loop.test.ts` 查零拒绝 | 通过，另验末句计数 |
| 18 | `phase-timer.test.ts:73、151–249` 核对 21 个限时相位、6 个自动相位、100/20/120 秒及各覆盖。`speech.test.ts:115–205` 比较主视图、计时端点及释放后 410 | 通过 |
| 19 | `turn-status.test.tsx:239、253、299`、`turn-gate.test.ts:18–95、136、216、267` 验阻塞、5 秒续报、放行、暂停恢复、刷新和失联，未放行不读输入 | 通过 |
| 20 | `voice-gate`、`voice-wait-placement`、`voice-visibility` 查真人等待、心跳、15 秒失联与权限。`voice-stage.test.tsx:85–315` 验错误 off、键盘推进、队列空 played。`reading-keys.ts:301` 验滚读。`voice.spec.ts:16–102`、`voice-tts.spec.ts:55–173` 的同时取样、实际播放和收尾另列反例 | 通过 |
| 21 | `wolf-chat.test.tsx:13–151`、`wolf-chat-room.test.ts:68、90` 和 `strengthen.test.ts:453` 验准备门槛、连续聊天、本夜状态、到期推进及空聊返回 400 | 通过 |
| 22 | `wolf-vote.test.tsx:49、87、151、252` 验自由改选、确认、锁定和不可弃权，`wolf-vote-visibility.test.ts:18–75` 与 `tests/engine/wolf-vote.test.ts` 验候选、可见性及确认计数 | 通过 |
| 23 | `sheriff-integration.test.ts:226、420、466`、`sheriff.test.tsx` 覆盖上警发言、退水、再平票、警徽移交或撕徽、定序归票与 1.5 票 | 通过 |
| 24 | 客户端 `last-words.test.tsx:293–355` 和服务端、引擎同名测试验身份、顺序、跳过与超时。`game.spec.ts:336` 首夜猎人先遗言再开枪 | 通过 |
| 25 | `result-batches.test.tsx:33–172` 验公开事件顺序、重轮询、私密不弹与 1999 / 2000ms 边界。`result-batches.spec.ts`、`dialog-gestures.ts` 验顶层焦点、按住关闭及连击不穿透 | 通过 |
| 26 | `game-menu.test.tsx:53–138`、`game-layout.ts:154` 和 `action-keys.ts` 验菜单循环、退出原焦点、失效后可用落点，`playtest-ui.test.tsx:348` 验自动推进开关 | 通过 |
| 27 | `playtest-regressions.test.ts:122` 令模型不返回仍须到点按合法默认值结算，`settlement.test.tsx:58、74` 断言 3 秒宽限前后刷新入口 | 通过 |
| 28 | `app.test.tsx:174、209、231` 及 `use-stream.test.ts` 验 live、已提交与刷新后降级提示，连续第三次才给全局提醒 | 通过 |
| 29 | `domain.test.ts:45`、`actions.test.ts:41`、`events.test.ts:143` 核对 27/18/39。`playtest-ui.test.tsx:85、168` 起核对回执和位置、竞选标签。`reading-keys.ts:206` 的新发言用例会因首行或焦点被抢而失败 | 需修复 C-404 |

### 五维结论及剩余风险

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 遵循 | FAIL | 012:127、129、147 的记录、键盘交互和滚动跟随仍有 C-403、C-404。保留同步提示与身份开合，主动翻读要看到首尾，不主动跳转时应保留正在读的原话 |
| 工程规范 | NEEDS WORK | 组件和样式分层、类型、静态与日志检查通过。compact-history.css:52–115 及 SpeechFeed.tsx:63–119 的组合未在上述两种场景满足 UI-7。按可见正文检查结果，保留 A11Y 焦点和提示 |
| 安全 | PASS | GameStageColumn.tsx:57–68 在可见行里筛选，app-helpers.ts:145–209 按公开投影与本席权限处理狼队消息。正文走 React 文本节点，本次无新增原始 HTML、输入、认证、跨站请求、密钥、日志或整局状态输出。继续用普通席位不可见狼聊、同席不同序号隔离测试约束后续改动 |
| 性能 | PASS | 客户端变动限样式。use-voice-handoff.ts:25 与 GameStageColumn.tsx:57–68 仍按本局记录线性筛选，无新增轮询、依赖、数据库访问或成批请求。性能用例 3/3。建议修 C-404 时按可见行取位置，避免每帧扫描所有历史文字 |
| 可维护性 | NEEDS WORK | reading-keys.ts:110–155 止于 540px，:206–243 在开头等待新话。建议增加两侧宽度与列表中段的投影对照，合用现有裁切与命中检查。非阻塞建议为 TEST-STRATEGY.md:463 的 §8.26 至 §8.29 导引补上后续回归位置 |

- 按 PRD、FEATURES、RULES、RFC、计划的顺序核实。沿 D63 至 D65 和 C-307、C-308 保留九席和真实播报者，不限定辅助栏左右。依 C-313 区分并行狼聊、狼票与普通真人交接，依 FR-53、F68 及 C-334 以终局谢幕为准。两项阻塞均按既定阅读要求处理，不涉及新玩法裁决。
- 011 的接口、合法动作、时钟、事件、投影和权限均未改动。无新增 RULES §6 未裁决分支，ARCH-1、ARCH-11 和 AI-5 的边界未变。对照 §3 的 016、021、022、025、032、033、035、036，未发现新增协议问题。032、035 等复用记录和交接的流程应继续覆盖上述两项回归。
- **未验证（unverified）。** TEST-STRATEGY.md:493、571、574 的 M-3（macOS VoiceOver 实听，AC-15）、M-6（实体手机与软键盘，AC-8 至 11）依 C-124 单列。未另测真实 Safari、Edge、自然外网断连、生产模型、付费合成或真人音质。WebKit、模拟断流和替身只证明各自覆盖的行为。

### 复跑依据与收尾

- 按 SUBAGENT-REVIEW §3 的双副本条件省去恢复后第二次全量。本轮输入是干净提交，A 先跑完全部适用自动检查且未做探针。B 使用同一工具、配置和锁定依赖，输出、缓存、端口、临时文件与数据隔离。定向用例均在变异前后实际通过。对辅助脚本的环境错误、额外检查和预期断言错位分别定位并补证，未以重跑成功抵消产品失败。
- 写入前重跑 `node "$T\audit.cjs" end $Root $A $B`。原件、A、B 的提交、树、索引、状态、742 份文件和清单摘要全等。端口 49280–49289 无监听。无补丁或额外导入文件。两次 `node "$T\cleanup.cjs" before $A $B` 以 `git status --porcelain --untracked-files=all --ignored -z` 逐项核实。A、B 分别 52235、51800 项，各含 35080 个联接别名，`unseen: 0`、`unlisted: 0`。除上述依赖，各有 98 份 dist、1 份测试结果。另有缓存 495、95 份，局日志 56、22 份，A 另有覆盖率摘要 1 份。
- 从原件分别 `git worktree remove` 退出 0。复核登记已解除。两处只剩 node_modules，各 354 个目录、零文件和 675 个仅指向本副本内部的目录联接，逐一与清单相符。分别整体回收。复查原件无变动后核收 T，共 1666 个本轮工具、备份、输出与临时文件，无链接。A、B、T 路径均已消失，系统回收站确认三项原位置均为 `C:\Users\10713\AppData\Local\Temp`。
- 写前旧报告 SHA-256 为 `82e2b5bd915a2543d50c5133eea927081264c3b59b53482f5fa6a221662ef6da`，RFCS.md 为 `117edca709b4509bfc1678f8b8f38a6c54259d309308c401aaf3f31cd0d1995d`，其余 740 份受控文件清单为 `6c79ca40642f225d53f61e3d4a23e7cecd44bda00025077e03ac6b6a73972e53`。仅追加本轮、更新索引版本、§2、§8.179 和变更历史，保留原暂存区，不提交、推送、合并或删除任务分支。

## Round 22 -- 2026-12-22

**Changes requested · High。** 旧问题 C-403、C-404 的原路径和反向验证通过。发言和放逐投票还有同一个阻塞问题 C-405。模型连续三次降级后，玩家看不全自己正在写的话，轮到投票时也可能看不到确认对象，按键却仍然有效。

### 范围与输入

- 全新上下文，未参与实现。待审分支 `codex/rfc-012-stage-and-focus`，HEAD `38dcfd35a51d1615a393c9f15993305d2253dcbd`。起始 `git status --short --branch` 只列跟踪关系，`git status --short --untracked-files=all` 空。RFCS §2 为 Implemented，§3 和 RFC 抬头的唯一直接前置均为 011，已 Reviewed。既有评审截止第 21 轮。
- 对照 RFC-012 §8.3、CR-030 以来实施记录、1176 行起的本次范围，`git show --stat --oneline HEAD` 为 `11 files changed, 591 insertions(+), 39 deletions(-)`。本次改动包括 SpeechFeed、feed-position、compact-history，浏览器测试 browsers.spec、channel-history、reading-keys、reading-position，索引、RFC、测试策略与前轮评审。还核对了 App、样式、发言与投票、流式降级、投影、计时及门闸。按全部 29 条验收，未缩为两项复核。
- 独占路径均在 `C:\Users\10713\AppData\Local\Temp`。从原件执行 `git worktree add --detach` 分别创建 `h012r22-d52A`（A，全量）和 `h012r22-d52B`（B，定向检查与变异），核实登记。临时工具、备份、输出和清单置于 `h012r22-d52T`（T）。每份单独设 TEMP、TMP、TMPDIR、npm 和 pnpm 缓存、Python 缓存。dist、测试结果、Vite、Vitest 与牌局数据按副本隔离。固定测试端口独占，A 另用 49280 / 49281，B 用 49282 至 49289。
- 从原件 `node "$T\audit.cjs" start $R $A $B` 退出 0。三处 HEAD 一致，树 `6d650111908e89b0f4c6108c377d479ab5dbb823`，状态空。`git ls-files -sz` SHA-256 为 `effe6f98e9e89e69bb1f7b99a5e70229e332f5d5f30eb04a6ecbbb2c8cb6ab0b`。按 Git 顺序的路径和文件 SHA-256 对数组经 JSON 序列化再取 SHA-256 为 `3e3ebeca0ae362cf6a2dc6afbe40dc2413808911ba80e9b8684e7ab1fa12e2cf`。逐份比对 744 份文件相同，包括二进制、测试和构建配置。待审内容没有额外补丁或未跟踪文件。未复制密钥、私有日志或旧产物。
- A、B 各运行 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 退出 0，各复用 281 包。Windows，Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg 与 ffprobe 9.0.2。工具和依赖来源只读。仓库和两处安装锁 SHA-256 均为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。
- 临时 `deps.cjs` 首次比对退出 1，多计 A 的 .vitest-cache 477 份。按留存的逐文件摘要复核，`compare.cjs` 首次退出 1，启动脚本里的 /mnt/c 路径未归一化。统一仅替换副本目录名后退出 0。两处各 16504 份依赖和 675 个内部联接，16280 份原字节相同，222 份启动脚本只差安装路径，其余两份元数据只差 prunedAt 和 lastValidatedTimestamp。

### A 全量实跑

在 A 根目录串行执行，未筛选。下表各项退出 0。Node 提示 UNDICI-EHPA 为实验特性，Playwright 提示 FORCE_COLOR 覆盖 NO_COLOR。

| 命令 | 关键原始输出与范围 |
|---|---|
| `pnpm test` | `Test Files  168 passed (168)`，`Tests  1629 passed (1629)`，`Duration  107.35s`。meta 为 `Test Files  9 passed (9)`，`Tests  70 passed (70)`，`Duration  96.00s` |
| 内含引擎覆盖率与忽略标记门禁 | 另读 `coverage/coverage-summary.json`。lines 1129/1165 (96.9%)，branches 890/996 (89.35%)，两项 skipped=0 |
| `pnpm test:e2e` | `Running 123 tests using 1 worker`，`123 passed (8.2m)`。Chrome 63、Firefox 30、WebKit 30。同步翻读和中段保留分别在 23/25、86/88、116/118 |
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint`、`pnpm format:check` | `eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm build` | `201 modules transformed.`、`built in 195ms`，服务端 `92 modules transformed.`、`built in 84ms` |
| `pnpm test:perf` | `3 passed (4.0s)`。入口、客户端产物与五次冷启动交互中位数 ≤2 秒 |
| `node scripts/verify-skills.mjs` | `OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` |
| `node scripts/trace-check.mjs .` | `74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。F3、4、5、6、8、9、10、14、19、26、31、58、60、65 跨 RFC，F45 暂缓 |
| `git diff --check`、`git diff HEAD^ HEAD --check` | 无输出 |

PRD Product Type 为 game + web app。有回合、界面、信息隔离、浏览器、加载和无障碍检查。按 PRD 和 RULES §1，主机及商店认证、帧预算、专用手柄、账号与多用户资源授权、存档版本、SEO、离线和多端同步为 N/A。未改无界面对局，额外批量 `pnpm selfplay` 不适用。使用脚本 AI，未调用计费服务。

### 阻塞 C-405 · 三次模型降级后，短屏写话和确认投票被裁

**最短路径。** 用 scripts/e2e-server.ts 相同的内存存储、GameLoop、StreamBus、路由和脚本 AI，使用 e2e 的短夜间与遗言测试时限，保留原有投影、计时与动作处理。包装脚本决策器。在 `input.phase === 'DAY_SPEECH'` 且 `reply.action?.type === 'SPEECH'` 的前 3 次返回 `{ ...reply, action: { ...reply.action, text: '我再看一轮。' }, degraded: true }`，其余照常。禁用浏览器合成，从 720×360、`/?home=1&seed=13` 开始，选离线模式，走到首个本人发言回合。核实“连续 3 次”提示，写草稿，调至 360×320，由输入反向 Tab 到记录，按 End，再 Tab 回输入和发言按钮。按 Enter 真正发言一次。放逐阶段暂选第一位候选，重复到列表再 Tab 到确认，不投票。

**实跑。** `node "$T\warn-run.cjs" run "chromium,firefox,webkit" warn`，以及 FALLBACKS=0 / 2 的 warn0 / warn2，均退出 0，每组 21 档 × 三端 × 发言/投票 × 输入或目标/提交，共 252 次采样。取底栏与视口交集、元素和文本 Range、焦点、中心坐标命中、外层滚动与动作请求。3 次降级样本中真实记录依次为 5、6、7 号的 DEGRADED，序号 56、58、60，顶栏仅有一条提示。没有改动客户端、样式、业务路由或 DOM。

- 快速切换的 126 次提交检查中，3 次降级有 74 次按钮被裁，其中 38 次文字被裁。0 和 2 次降级各有 1 次按钮文字短暂被裁，均在 Firefox 360×361。进一步用 `slow-run.cjs` 取 3 次降级 10 档（slow3），`slow-control-run.cjs` 取 2 次降级 5 档（slow2），`snap-run.cjs` 再测 3 次降级 6 档及窗口截图（snap），命令均为 `node "$T\<脚本>" run "chromium,firefox,webkit" <记录名>`，退出 0。切换尺寸后等 360ms，按键后等 650ms 再取 4 帧。2 次降级提交文字和按钮 30/30 完整，3 次降级 60 个按钮中 38 个被裁，26 个文字不全，截图复测同样 36 个中 20 个被裁、14 个文字不全。每局仅由主动操作产生一条 SPEECH，未提交放逐票。
- **360×320、375×320、420×320、360×361** 三端两个阶段 24/24 次看不到完整提交文字。底栏仅剩 8–15px，同一个文字行约 19px，滚动底栏也容不下。Chrome 360×320 底栏可见约 y=310.55–318.55，发言按钮 y=297.27–332.08，文字 y=304.27–323.27。WebKit 投票确认只露中间一条，页面被向下滚动 22px，顶部身份与计时文字也移出视口。Chrome 和 Firefox 分别滚了 16 和约 15.55px。360×361 整页未滚，底栏仍只有 9–15px。发言输入已聚焦，但看不完整一行草稿。按钮中心即使仍命中，也不足以判断用户能读清将要做的选择。
- **512×320、539×320** 两阶段 12/12 次提交按钮超出可见范围，文字仍可读。**540×320、568×320** 进入横屏并列确认布局，Firefox 暂选后沿记录、候选依次 Tab 到确认，首行和焦点上沿被裁。540×320 底栏内容从 y=245.97 开始，确认目标首行在 y=228.40–244.40，截图仅余“号”。568×320 首行 y=234.25–250.25，也仅有下一行完整。Chrome、WebKit 在这两档都能看清确认目标。**360×568** 三端输入和提交正常。全程列表末行仍然可读。另有部分较高窗口因正文框比底栏高而中心点未命中，单凭此点未计作文字不可读。
- **归因。** orchestrator.ts:1193–1212、use-stream.ts:100–129 的第三次降级使 App.tsx:290–294 的全局提示持续显示。layout.css:267–279 的提示占 36 或 59px，compact-history.css:121–125 的窄屏主区下限 124px 与 178–192 的极矮间距规则叠加，layout.css:215–231 的底栏允许继续收缩。540px 起 short-table.css:253–309 另用候选右侧的两行确认。reading-keys.ts:157–167 在 360×320 检查同步时的按钮，app.test.tsx:209–228 检查第三次出提示，两者尚未组合。
- **修复建议。** 按 FR-18、46、51、54、NFR-6，F30、F40、F62，UI-5、UI-7、A11Y-1/2 和 012 AC-1、9–12、28 同时保留警告、计时、焦点、当前操作与可展开的记录。以实际可用高度给底栏留出至少一整行可读内容和可操作按钮。横屏还要确保焦点落到确认时能看全目标，不只测中心点。补 2→3 次降级、竖横屏两侧、发言与投票的真实 Tab 顺序，断言字形、裁切、焦点、草稿、暂选、零误提交和主动动作成功。

### B 原路径复核和补充操作

A 全部通过后在 B 运行 `pnpm build`，退出 0，201 与 92 modules transformed，192ms 和 68ms。以下命令均从 B 运行 T 内的临时工具。独立浏览器测量使用实际构建、脚本对手和独立内存存储，禁用并检查浏览器语音合成。Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2。下文“三端”按此顺序。测量工具的退出码表示是否采完，产品判定另看采集值。

#### C-403 · 原同步翻读路径关闭

- `node "$T\driver.cjs" real,fixture,more "chromium,firefox,webkit" edge` 退出 0。实局从 `/?home=1&seed=13` 选离线模式，沿 helpers.ts 走首夜和警长竞选，到本人发言时离开。对同局 StreamBus 依次发 200 个 delta，取投影中已公开的普通发言 45 个字，再补 155 字。核对 `replay(id,0) === undefined`，按 game 参数带同一匿名会话重开。保留实际 stream/bus.ts:53–58、routes/stream.ts:101–105、SSE、快照和轮询。含一次直接检查，三端各观察到 4、4、7 次超窗。发言时 9 条记录，输入草稿，从列表返回仅主动发送一次 SPEECH，到投票时 14 条记录，暂选不确认。另以 channel-history.ts 的 SSE 帧和长短句、竞选及降级标签投影核对。
- 在 539×360、500×360、512×320、539×320、540×360、540×320、568×320、360×568，从操作区反向 Tab，按 End、Home、End，收起重开，切狼队再回公开。539×360 加滚轮两端，四档另测开关身份。首行和末行用 readable-history.ts:46–85 的 Range、裁切交集和三点命中，另查焦点含外框、列表、同步提示、整页滚动、草稿与暂选。实局和投影各 516/516 点通过，原 539×360 路径各 60/60 点通过。实局发言时该尺寸列表高分别为 61.16、61.42、61.44px。另查 25 档 360×320 至 844×390 的相邻尺寸，948/948 点正文、焦点与同步提示正常。
- 首次额外要求身份展开、主动移焦到记录后仍同时看见主区上方菜单。1980 点中 594 点不满足，仅发生在主动滚往记录后。phone-discussion.css:70–89 的身份、舞台、记录分行。按原标准核实入口能否随时找回。第一次 `menu-run.cjs` 在脚本第 35 行退出 1，误把关闭身份的一次 Escape 当作打开菜单。对照 App.tsx:180–190 分两次操作。复跑 `node "$T\menu-run.cjs" menu "chromium,firefox,webkit" menu2` 退出 0，11 档 × 两阶段 × 三端共 66/66 通过。展开时菜单九点可见，移焦记录后离开视口，反向 Tab 恢复九点命中，触摸中心可打开，Escape 返回菜单键。记录处先 Escape 收起身份，再从列表开关菜单，焦点及选择仍在，动作数 0。此处为主动滚动，不计为消息抢走视野。反向验证见 P 组。

#### C-404 · 原中段交接路径关闭

- `node "$T\driver.cjs" keys,wheel,control,adjacent "chromium,firefox,webkit" mid` 从 channel-history.ts 的 arriving 开始，含普通、静音、同步。另用 sheriffSignupTrace 和 skipSheriffElection 走 seed 13，按 currentSpeaker 由 3 至 9 号逐条用 step 提交 SPEECH，断言 seq 35–41。只给浏览器 observer=1 的 project 输出，五、六条旁听，七条轮到本人 speak。长句为“发言内容 ”加数字及六遍“我想再听一下刚才的意见，之后再定。”，另用 29–60 字及交替 33、60 字对照。
- 按 Home 后两次 PageDown，各等 450ms。滚轮对准第三条中部，或移至范围的 55%，等 440ms。记录最先完整可见的字所在事件和字符索引，按可裁切祖先、字形和中心命中取值。检查第六条到达 860ms、本人接手约 480 和 900ms，保持列表焦点、未读数、外层偏移、空白输入，主动选提醒后才到末行。另有同步、减少动态效果、转屏再转回、收起重开。没有把 scrollTop 不变当作原字可见。
- 首次三端各采完 58 组且位置检查通过。跨页面连续复用同一 WebKit 页面时，末尾另查到三条旧局 GET 的 `due to access control checks`，辅助进程退出 1。保留 Chrome 与 Firefox，WebKit 全部改用每局新页面，轮询路由先 `unrouteAll({behavior:'wait'})` 再关页，保留所有错误监听。`node "$T\fresh-driver.cjs" keys,wheel,control,adjacent webkit fresh` 退出 0，58/58，未再出现请求错误。该复核覆盖相同版本和全部组合。没有据此验证任意真实跨页中断时请求均成功。
- 采用三端各一份完整测量。两次 PageDown 18/18，五档尺寸 × 两种文本 × 五或六句交接共 60/60，分两次新增并对照静音 48/48，相邻同步组合 48/48。共 174 组，没有误发动作。Chrome 720×360 复现原例，滚动量 266→159，seq 8 字符 0 保留。真实投影列表 684×125.41→574×60.06，seq 37 字符 0 仍可读。WebKit 真实投影 254→156，seq 36 字符 103 保留。反向验证见 P 组。

### B 逐处撤回、反例和恢复

每项先保存当前文件字节和 SHA-256，核实匹配唯一、写后摘要和 `git status --porcelain --untracked-files=all` 仅出现指定文件。在 finally 中重查变异摘要，从备份恢复，校验原 SHA-256 和状态。下表只列摘要前十位。每组先跑目标全部通过，再逐项只跑相应测试，最后完整重跑同一选择器。反例的退出 1 为指定断言失败，另标出未按预期执行者。

- `node "$T\unit.cjs"` 退出 0。用 `node node_modules/vitest/vitest.mjs run --project unit tests/server/channels.test.ts -t '路由写入后编排层跳过，事件流里没有 REJECTED'`。前后退出 0，`1 passed | 21 skipped (22)`。将 :975 次数 1 改为 2，`dcf6272d32 → c86bb06c15 → dcf6272d32`。退出 1，`expected [ { …(6) } ] to have a length of 2 but got 1`，实际执行至最后断言，未从 :931 提早返回。
- `node "$T\mutate.cjs" P` 退出 0。用 `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --project=chromium --project=webkit --grep '同步时键盘|记录读到中段'`，前后退出 0，`4 passed (39.9s)` 与 `4 passed (36.8s)`。各反例分别只取表中 project 和相应单个关键词。
- `node "$T\voice.cjs" V` 使用 `node scripts/test-e2e.mjs tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --project=chromium --grep '语音队列显示时输入区隐藏|fake TTS 全链'`，前后退出 0，`2 passed (22.8s)`、`2 passed (21.7s)`。分项只用相应单个关键词。V 的正向跨次辅助等待首次未收尾导致整组退出 1。`node "$T\vcheck.cjs" W cross` 改为显式等待该操作结束，沿用相同两个文件、chromium 和“语音队列显示时输入区隐藏”选择器。整组退出 0，变异前后均为 `1 passed (15.7s)`，退出 0。

| 目标 | 单处调整及摘要（原 → 改 → 恢复） | 实际输出 |
|---|---|---|
| P，同步，C-403 | compact-history.css:123，124px 改回 84px。`450f1a549f → 44490bfc55 → 450f1a549f` | Chrome 退出 1，reading-keys.ts:31 的 `焦点操作后能直接读原话 last` 收到 false |
| P，同步，相邻动作 | 同文件 :178 的高度阈值 360 改 1。`450f1a549f → f549a1ad95 → 450f1a549f` | WebKit 退出 1，reading-keys.ts:166 的 360×320 提交键顶部 281.42，裁切上沿 284.41 |
| P，中段，C-404 | feed-position.ts:62 跳过按字恢复，只用像素。`07ab44959f → 5365c0e9b0 → 07ab44959f` | Chrome 退出 1，reading-position.ts:119、131，720×360 两条后 seq 8、index 0 得 null |
| P，中段，减少动态效果 | compact-history.css:198 改回 all。`450f1a549f → 4c29e86211 → 450f1a549f` | Chrome 退出 1，同断言在 667×375 两条后 seq 8、index 0 得 null |
| P，中段，尺寸 | SpeechFeed.tsx:104 去掉观察。`57ded447c6 → f5a9f9537e → 57ded447c6` | Chrome 退出 1，reading-position.ts:134 转屏，seq 7、index 95 得 null |
| V / W，跨次正例 | voice.spec.ts 在舞台可见时启动等待输入，V `a9275ad381 → 9bf6c11203 → a9275ad381`，W `a9275ad381 → 6765bd2c3e → a9275ad381` | V 退出 1，未 await 附加等待，`locator.waitFor: Test ended.`，这条不能当产品反例。W 退出 0，`R22_CROSS_OK`、`1 passed (16.7s)` |
| V，同屏反例 | voice.spec.ts 观察前插入一帧同名舞台。`a9275ad381 → 6b7dfaaae1 → a9275ad381` | 退出 1，overlap 预期 false、实际 true |
| V，迟到正例 | voice-tts.spec.ts 收尾前发同局 GET，请求返回后延迟 450ms 再读正文。`43708528e0 → c719571cff → 43708528e0` | 退出 0，`R22_DELAYED_OK 1`、`1 passed (11.4s)` |
| V，取消等待 | 同位置的同一延迟读取，使用默认 unrouteAll。`43708528e0 → 34658f200a → 43708528e0` | 退出 1，`R22_DELAYED_OK 0`，完成数应为 1 |
| V，读取出错 | 同位置的延迟读取抛错。`43708528e0 → d094387759 → 43708528e0` | 退出 1，`R22_DELAYED_READ_ERROR`，完成数 0 |
| V，播放出错 | 同测试 :129，静音 WAV 序号加二。`43708528e0 → 3823dc016c → 43708528e0` | 退出 1，:161 的 endedSeq 预期 3，实得 5 |

### 29 条验收与测试计划

下表按 RFC §5、TEST-STRATEGY.md:461–495 的序号列出实际约束。文件名中的省略目录按 tests 下 client、server、engine、shared 或 e2e 对应。凡提到浏览器结果均来自 A 的未筛选实跑，B 的补充证据单列。

| AC | 若行为退化会失败的检查 | 结果 |
|---|---|---|
| 1 | status.spec.ts:73–153 在两个终端检查阶段、长模型名、离线标识、竞选与警徽文案、计时器和实际命中，components.test.tsx:22–39 验天数、夜晚与秒数 | 常规通过，C-405 下顶栏被滚出视口 |
| 2 | components.test.tsx:86、266 和 menu-interactions.ts:144–188 逐词查释义、描述关联、悬停和真实键盘或触摸命中，连点后只能留一个提示 | 通过 |
| 3 | security/no-hardcoded-terms.test.ts:34–76 校验身份集合不空、客户端独立字符串与 JSX 词头违规数均为零。a11y.test.tsx:451 对照 TERMS | 通过 |
| 4 | components.test.tsx:104、result-batches.test.tsx:110–123、a11y.test.tsx:435 断言提示可读且关联空输入框。game.spec.ts:242–247 防止手机把引导藏掉 | 通过 |
| 5 | components.test.tsx:111 关闭后检查本地标记、重挂载不再显示，game-menu.test.tsx:138 查关闭后焦点 | 通过 |
| 6 | turn-status.test.tsx:155 验排队时唯一播报者 5 号和本人等待、交接后恢复。last-words.test.tsx:320–355 及 status.spec.ts 分辨已说、出局、警徽和遗言 | 通过 |
| 7 | game-state.test.ts:52–88、137、168 核对下一发言人、跳过死者、发言终止、隔日清空和 PK 顺序 | 通过 |
| 8 | game-layout.ts:5 用文档实宽减可见宽。game.spec.ts:201–288 复验 360px 发言与投票布局 | 通过 |
| 9 | game-layout.ts:18、49、140 和 status.spec.ts:46–68、147–161 验 1023/1024 断点、九席可见性、头像条高度与菜单只读席位。reading-keys.ts:110–201 检查短屏翻读、署名、提示与选择 | 分栏和席位通过，C-403 已关闭。叠加警告后短屏操作失败，见 C-405 |
| 10 | game-layout.ts:188 检查输入区与状态、倒计时的边界和命中。game.spec.ts:201 与 reading-space.ts 检查发言及操作时可见正文 | 几何不重叠通过，C-405 下输入和计时可见性不足 |
| 11 | game-keyboard.ts:28、94 核对真实 Tab、长按后零点击及放开重按一次。browsers.spec.ts:106–157 检查弹窗、舞台、键盘阅读和重开 | 按键可触发，C-405 下确认对象不可读 |
| 12 | a11y.test.tsx:62–76 查焦点样式，game-layout.ts:260 与 reading-keys.ts:8–32 检查实际轮廓、裁切与中心命中 | 样式存在，C-405 下焦点被裁 |
| 13 | a11y.test.tsx:142、189、226、269 对昼夜底色、透明混色、各角色和出局样式验 AA。game-layout.ts:344 在实际命中的文本处断言对比度 ≥4.5∶1 | 通过 |
| 14 | components.test.tsx:39、55、225 和 a11y.test.tsx:391 比较倒计时、席位状态、阵营文字，不依赖颜色 | 通过 |
| 15 | game-state.test.ts:102–129、a11y.test.tsx:411 和 turn-status.test.tsx:155 检查本人、阶段、轮次、实际播放者与交接，计时变化不重播 | 自动通过，M-3 未验证 |
| 16 | game-loop.test.ts:52–175、178–213 发起 /play，终局为 finished，seq 逐一递增，第二次启动返回 started=false | 通过 |
| 17 | channels.test.ts:758、970–975 末句返回 200、无 REJECTED、发言仅一次。game-loop.test.ts:173 再查整局零拒绝 | 通过，另有 B 的末句反例 |
| 18 | phase-timer.test.ts:73、151–249 枚举 21 个限时与 6 个自动相位，检查默认 100/20/120 秒与环境覆盖。speech.test.ts:115–135、205–213 对齐两个计时端点及过期 410 | 通过 |
| 19 | turn-status.test.tsx:239、253、299 验弹窗及语音前后 blocked、ready 与 5 秒续报。turn-gate.test.ts:18–95、136、216、267 验等待、放行起点、暂停恢复及刷新 | 通过 |
| 20 | voice-gate.test.ts:10–46、voice-wait-placement、voice-visibility 验真人等待、15 秒和权限。voice-stage.test.tsx:85–315 验失败 off、键盘推进和队空 played。reading-keys.ts:325 与 voice.spec、voice-tts.spec 验台词滚读和播放交接 | 通过 |
| 21 | wolf-chat.test.tsx:13–151 分开 30 秒与 5 秒准备、多条消息和本夜状态。wolf-chat-room.test.ts:68、90 与 strengthen.test.ts:453–476 查超时、投影与空消息 400 | 通过 |
| 22 | client/wolf-vote.test.tsx:49、87、151、252 验改选、意向、确认与锁定。engine/wolf-vote.test.ts:51–174、255 和服务端可见性测试区分候选、弃权、确认及私密票型 | 通过 |
| 23 | sheriff.test.tsx:92、146、186、237、270、300 等检查上警、退水、PK、候选与定序载荷。sheriff-integration.test.ts:226、420、466 验归票、1.5 票、二次平票和移交 | 通过 |
| 24 | client/last-words.test.tsx:293–355 验死者输入、跳过与进度。engine/last-words.test.ts:145–252、服务端遗言测试和 game.spec.ts:336 验次序、开枪条件与放逐归属 | 通过 |
| 25 | result-batches.test.tsx:33–188 查私密结果排除、公开结果先后、重复轮询和 2 秒边界。dialog-gestures.ts、last-words.test.tsx:119–190 查焦点、长按和连击穿透 | 通过 |
| 26 | game-menu.test.tsx:53–138 和 game-layout.ts:154 检查正反循环、Esc 和有效落点，playtest-ui.test.tsx:348 及 reading-keys.ts:190 验两项设置 | 通过 |
| 27 | playtest-regressions.test.ts:122 验不返回的 AI 到点走合法默认票。settlement.test.tsx:58、74 验倒计时归零和宽限 3 秒的刷新入口 | 通过 |
| 28 | app.test.tsx:174、209、231 与 use-stream.test.ts:157 验实时降级、第三次提示、刷新后的已提交标注 | 提示通过，显示后的操作见 C-405 |
| 29 | shared/domain.test.ts:45、actions.test.ts:41、events.test.ts:143 锁定 27/18/39。playtest-ui.test.tsx:15–21、170–243 验票据、翻读和竞选。reading-position.ts:80–143 核对序号、字符、未读、焦点、外层偏移和主动回末行 | 通过，C-404 已关闭 |

### 五维判断、兼容与未验证项

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-403、C-404 已关闭。App.tsx:290–294 出现告警时，短屏输入、确认目标、计时或焦点同时可见的条件仍会失效。按 C-405 修复后再评审 |
| RULES | NEEDS WORK | layout.css:215–231 允许底栏缩到不足一行，破坏 UI-7 所需的实际可见性。修复应同时保留 UI-5 的告警。建议检查底栏与所有裁切祖先的交集 |
| 安全 | PASS | app-helpers.ts:145–199 与 GameStageColumn.tsx:57–66 仍按本人投影和播放进度提供内容，狼队记录需本人为狼。SpeechFeed.tsx:69–106 与 feed-position.ts:1–5 在内存按频道记滚动量、序号、字符位置和偏移。未增加 HTML 插入、外部接口、鉴权入口或日志。保持 FR-9、SEC-1、SEC-5、SEC-8、UI-1 和 AI-5 的边界 |
| 性能 | PASS | A 的性能检查 3/3。feed-position.ts:8–53 用二分定位，用 Range 量可见的正文。恢复处 :63 还要查找序号，滚动期间可能触发布局计算。没有新增请求或定时器。建议另测长记录遇到逐字流时的滚动耗时 |
| 可维护性 | NEEDS WORK | 记录位置计算独立，SpeechFeed.tsx:100–105 在尺寸变化后恢复并清理监听。reading-keys.ts:157–167 与 app.test.tsx:209–228 分开验证提交和告警。补一组在同一局中同时检查两者的回归，保留低于提示门槛的对照 |

- 按 PRD、FEATURES、RULES、RFC、计划的顺序核对。沿用 D63 至 D65、C-307 和 C-308 的实际播报者、常驻九席及可见性要求。按 C-313 保留并行狼聊和狼票的计时方式。按 FR-53、F68 及 C-334 保留终局谢幕。C-405 只要求在既定布局支持范围内能读清并操作，不需要新规则裁决。
- 本次没有改变 011 接口、合法动作、时钟、事件或投影，未引入 RULES §6 待裁决分支。ARCH-1 和 ARCH-11 仍适用。对照 RFCS §3 的 016、021、022、025、032、033、035、036，未见新增协议不兼容。032、035 复用记录与交接时需要保留这条短屏回归。
- **未验证（unverified）。** Windows 下没有实测 macOS VoiceOver（M-3、AC-15）和实体手机或软键盘（M-6、AC-8 至 11）。依据 TEST-STRATEGY.md:493、571、574 和 C-124 单列。未另测原生 Safari、Edge、真实外网断连、生产模型、付费合成及真人音质。WebKit、脚本降级和超窗回放只验证对应的客户端行为。
- **整体风险 High。** C-405 为本轮唯一阻塞。小屏上焦点能到达、按键能提交时，玩家可能仍读不出将要提交的发言或票选对象。将 012 从 `Implemented` 置为 `Changes requested`，登记于 RFCS §8.180。长记录性能跟踪为非阻塞建议。

### 复跑依据与收尾

- 按 SUBAGENT-REVIEW §3 双副本规则省去恢复后的第二次全量。原件为干净提交，A 先跑完本轮全部适用自动检查，没有探针。B 使用相同输入、设置、工具及锁定依赖，隔离可写目录、端口与局数据。每组变异前后同一选择器均实跑通过。辅助脚本错位、跨页读取及未完成等待已分别定位和补证，C-405 的慢速操作与截图复测仍稳定失败。
- 写入前 `node "$T\audit.cjs" finish "$R" "$A" "$B"` 退出 0，三处 HEAD、树、空状态、索引及 744 份文件的清单与起始一致。无补丁或导入文件。49280 至 49289 均无监听。分别用 `node "$T\inventory.cjs" before` 及对应副本路径复查 `git status --porcelain --untracked-files=all --ignored -z`，A、B 各有 52236、51812 项。各含 35080 个联接别名、16504 个依赖文件、98 个构建产物、1 个测试结果。缓存各 496、95 份，模拟局日志各 56、34 份，A 另有 1 份覆盖率。均为本轮产物，`odd: 0`、`missing: 0`。
- 从原件分别 `git worktree remove`，均退出 0，Git 登记已撤下。A 初查联接时解析已撤下的目标得 ENOENT，改为只读联接本身的目标，与撤下前的清单逐项比较。两处各剩唯一真实目录 node_modules，含 node_modules 在内共 354 个目录，零文件，675 个指向该副本依赖树内部的目录联接。复核类型和路径后分别整体移入系统回收站。原件及暂存区再次核实无变动。T 的 1693 个临时文件均已核实，无链接，整体回收。A、B、T 的原路径均已消失，回收站三项原位置均为 `C:\Users\10713\AppData\Local\Temp`。
- 写前旧报告 SHA-256 为 `74248973ce3203ab9d9058bab7b4b0a9d481db0d9dd77612e18a2b8364a07195`，RFCS.md 为 `8010f4ee37eeb12cc42eae73052589694dce9e0f193def8451a3d27aea9c6a66`，其余 742 份受控文件清单为 `5f6ea98a577dd3ad81eb4d4898dae1d668cb2e7d5b315a75679b54553e5ab8e3`。仅追加本轮、更新索引版本、§2、§8.180 和变更历史。保留暂存区，不提交、推送、合并或删除任务分支。

## Round 23 -- 2026-12-22

**Changes requested · 风险 High · 阻塞 C-406。** C-405 的发言与暂选路径复测通过，撤回修复能使原断言失败，按字节恢复后再次通过，关闭 C-405。同一警长在普通发言和归票说了同一句时，归票行会消失。只有归票降级时，页面把标记给了前一句，断开实时流后刷新连标记也消失，公开票型的跳转也失效。

### 版本与隔离

- 阶段 8，新上下文独立评审，未参与实现。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`，`git status --short --branch` 仅 `## codex/rfc-012-stage-and-focus...origin/codex/rfc-012-stage-and-focus`，`git rev-parse HEAD` 为 `fd5761d7fafe9e13302a774826a1b9e14ce5e3f1`。`git status --short --untracked-files=all` 空，没有待导入的暂存、未暂存、删除或新文件。RFCS §2 本项为 Implemented，§3 与 RFC 抬头均指向 011，已 Reviewed。按 §8.180、第二十二轮、RFC §5 与 Implementation Notes 对完整 012 复评。`git show --stat -1` 为 11 个文件、+668/−28，涉及 App、GameFooter、StatusBar、compact-history、layout、browsers、fallback-notice 和四份记录。另查事件生成、投影、流、语音、操作与回看，区分最后一提交和既有路径。
- 以下 `$A`、`$B`、`$T` 为 `C:\Users\10713\AppData\Local\Temp\h12r23c85` 分别接 A、B、T。`git worktree add --detach "$A" <上述提交>`、B 同式，均 0。`git worktree list --porcelain` 核实两个独占 detached 目录。A 只跑原样全量，B 实局、反例、逐项还原后再跑全量，T 放工具、日志、备份与清单。未带入原件忽略项或私密配置。各用 T 下独立临时、Python 字节码与包管理器缓存，树内独立构建、覆盖率、测试输出和对局。A 端口 49280 / 49281，B 49282 / 49283。Windows，Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg/ffprobe 9.0.2，共享工具只读。
- `node "$T\audit.cjs" start "$R" "$A" "$B"`（R 为原件）与同参数 recheck 均 0。三处 HEAD、空状态、树 `d074367e498ec8f3e9abc56a81bed9c1bc53a3b4`、`git ls-files -sz` 摘要 `28acb5cc453ca9ad349a7f0f6ec55247228be864dd4c0b0efcadefc30418326f` 相同。按 `git ls-files -z` 次序逐份比对相对路径和原始字节 SHA-256，745 组二元组的 JSON 再取 SHA-256 为 `ff2ca88b1f429560f3f57a71d8146dda0dfdd0c488ccddb6d4263a4431c81aa9`。排除两份评审文件后，剩余 743 份为 `8c47f8e1580282bd825c6542a6dcc41000519c19f728f9fd1bb812e18d89e768`。
- 两树 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 各 0，复用 281。锁及安装锁 SHA-256 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。各有 16,504 份依赖文件、675 个树内联接。初次 `node "$T\deps.cjs" "$A" "$B"`按 YAML 行处理 JSON 元数据，退出 1。对照原始差异重核，16,280 份字节相同，222 个启动文件只差安装路径，2 份元数据只差路径、清理或核验时戳，`node "$T\compare.cjs" "$A" "$B"` 退出 0。两树构建和测试配置逐字相同。

### A 的实跑记录

下表未写筛选时均为仓库原命令全量执行。保留首次失败，未放宽阈值，未开启失败重试。Node 的 UNDICI-EHPA 实验性提示及 Playwright 的 NO_COLOR 提示均有输出。

| 命令 | 退出码和输出节选 |
|---|---|
| `pnpm test` 首次 | 1。`168 passed (168)`、`1629 passed (1629)`，110.64s。meta `1 failed \| 8 passed (9)`、`1 failed \| 69 passed (70)`，92.67s。commands.test.ts:34 内层命中 tests/server/degrade.test.ts:285，`AssertionError: expected 82 to be less than 75` |
| `pnpm exec vitest run --project unit tests/server/degrade.test.ts --reporter verbose` | 0。`17 passed (17)`，213ms，其中该项 50ms |
| `pnpm test` 第二次 | 1。168/1629 通过，72.64s。meta `2 failed \| 68 passed (70)`，75.62s。coverage.test.ts:36、40 内层 120/121 文件、1199/1200 用例，同一预算断言 `expected 78 to be less than 75`，继发 `ENOENT`，没有新 coverage-summary.json |
| `pnpm test:e2e` | 0。单 worker，`129 passed (8.7m)`，Chrome 65，Firefox、WebKit 各 32。两条补位路径分别为 26/27、91/92、123/124 |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0。三份 tsconfig 的 `tsc -p … --noEmit` 无诊断，`eslint .` 无错误，`All matched files use Prettier code style!` |
| `pnpm build` | 0。`201 modules transformed.`，`built in 228ms`。`92 modules transformed.`，`built in 75ms`。App-D5SjBTXQ.js 220.54 kB，gzip 65.55 kB |
| `pnpm test:perf` | 0。`3 passed (3.6s)`，含冷启动五次中位数 ≤ 2 秒、客户端产物边界 |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0。`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过`。74 requirements、71 features、94 rules、37 RFCs，`0 failure(s), 15 warning(s)`。既有跨项 F3/4/5/6/8/9/10/14/19/26/31/58/60/65 及延后 F45 |
| `git diff --check`、`git diff HEAD^ HEAD --check` | 各 0，空输出 |
| `pnpm exec vitest run --project unit --coverage` | 0。`121 passed (121)`、`1200 passed (1200)`，9.55s |
| `pnpm test` 第三次，单独运行 | 0。`168 passed (168)`、`1629 passed (1629)`，68.69s。`9 passed (9)`、`70 passed (70)`，72.45s。覆盖率汇总的行覆盖为 1129/1165（96.9%），分支 890/996（89.35%），skipped 0 |

**计时风险。** `git diff origin/main...HEAD -- tests/server/degrade.test.ts src/server/llm` 空。B 进程内 `node "$T\budget.cjs"` 退出 0，使用真实 turn.ts:85–105、两个 40ms 替身与 50ms 总预算。受控时钟记录 `[[0,40],[0,50],[40,40],[40,10]]`，49ms 仍等候，50ms 第二次调用降级。模拟首个回调迟到至 82 或 78ms，各只调用一次，直接降级。另 20 次实时时钟均在 60–64ms。两次失败均来自同一实际耗时断言，无法追溯当时每次调度，不能断言由机器负载引起。建议另用可控时钟断言重试和共享截止点，并记录实际回调时刻。按隔离说明 §3 的结果不稳定条款，未用双副本免复跑。

### 阻塞 C-406 · 两次同文发言被合并，归票补位标到了别的发言

**重现办法。** 在 B 以生产构建运行 tests/e2e 使用的内存存储、路由、GameLoop、StreamBus 和 `agentFor('scripted')`，使用测试夜间与遗言时限。仅包装首日 4 号的发言决定，普通 `DAY_SPEECH` 正常返回 `text: '我先过。'`，`DAY_SHERIFF_FINAL_SPEECH` 返回 `{ action: undefined, degraded: true }`。编排器自己补出同一句话，未给客户端拼事件，未改 DOM 或源码。禁用浏览器语音合成，1280×800 从 `/?home=1&seed=13` 选离线演示。4 号当选，轮到 1 号真人后输入“我先听警长归票。”并回车一次，等放逐票出现。

1. 首次和 360×720 正常刷新后均实读 1 号的 GET 投影，等待控件可见再过 720ms，比对原事件、总线重放和 `.feed__line[data-seq]` 内的文案及 `.feed__degraded`。再仅将流请求以 HTTP 204 结束并刷新，保留原 GET。三次都是 DAY_VOTE，同局同版本，REJECTED 0。
2. Chrome 与 Firefox 的样本中，4 号 #33 为竞选，#63 普通发言成功，#65 归票，#67 为 `DEGRADED(DAY_SHERIFF_FINAL_SPEECH)`。总线也有 #63、#65 两个 done 和 #67 degraded。初次及正常刷新只有 #33 和**带标记的 #63**，#65 消失。仅快照时同样少 #65，#63 也无标记。WebKit 另一次样本是 #34、#64、#66、#68，相同错位。事件号可能整体平移，复现时按同局序号核对。
3. 真点一次“弃权”，动作响应 200。看到 `VOTE_REVEALED` 后让后续轮询停在该实局投影，开菜单 → 公开事件 → 票型 #77。按钮可用，`anchor=65`，点击后菜单关闭，750ms 后目标行为 0、`highlighted=[]`。WebKit 的 #78 → #66 同样。只改第一句为“我怀疑 8 号。”，归票仍降级，三端均为 #63 无标记、#65 有标记，三次读取都正确，跳转 `target=1`、`highlighted=["65"]`。这里冻结投影只用于让菜单检查不受夜间自动推进影响。
4. 三端各跑另三局。仅首句降级时保留标对的 #63，成功的归票 #66 仍消失。两次都成功也少归票，两组票型跳转均无目标。改由 #33 竞选和 #65 归票同文，中间 #63 异文，只降级 #65。三行都保留，跳转有效，但实时与正常刷新时 #33 和 #65 都被标降级，仅快照时才只标 #65。再在 Chrome 不刷新、不拦截请求、保持全程联网复验。版本 84→88，票型锚点一直是 #65，同文缺行，异文可跳。让两次决定都失败时编排器依次给出“我先过。”和“没什么好说的。”，两行各自正确标记，#78 → #66 成功。

**定位。** `src/server/orchestrator.ts:278–295,922,990–1000,1181–1212`、`src/server/llm/degrade.ts:24–31` 与 `src/engine/phases/sheriff.ts:680–684` 允许两个决定提交相同文字。`src/client/app-helpers.ts:124–165` 给 committed 降级找到最近的发言并赋序号，166–169 却按相邻座号和正文删掉后一条。183–188 又把 live 降级标给每一条同席同文记录。`use-stream.ts:85–125` 中 done 与 degraded 的 id 语义不同。`components/EventPanel.tsx:43–55,128–153,288–298` 仍按原事件找最近发言，`App.tsx:153,312,363` 传入正确序号，`SpeechFeed.tsx:80–118,275–310` 已经没有可滚动和高亮的行。`git blame` 指向既有 `e941578`。RFCS 中 010 第十四轮提过“同文重复轮可能短暂标错旧行”。本次两个决定都已提交，刷新仍丢行，且有真实可点击的失效入口。

**验收与修复建议。** 依据 FR-35、FR-46、FR-54，F19、F62、F69，UI-5、UI-7、UI-8，012 AC-28 及相邻 013 AC-4。每个已提交发言保留自己的 seq、时间、标签和原文。只合并可证明是同一事件的实时内容和提交行，降级指向该次决定，事件之间存在相位变化，不能固定取 id−1。实时流暂缺时照常从投影识别。补两次同文、异文、隔人同文、只降级前一句或后一句、两次正常以及重载测试，逐个序号断言标记归属，点击票型还要检查目标滚动和高亮。保留系统补位三次阈值和同一发言从 SSE 到 committed 只显示一次的正例。

### C-405 原路径与相邻入口

B 在实局检查前运行 `pnpm build` 退出 0，201/92 模块，212/70ms，App 文件名及体积与 A 一致。下文外部脚本均位于 T，在 B 根目录调用。浏览器组 B3 代表 `"chromium,firefox,webkit"`，实际 Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2。替身 `HOWL_FAKE_AI=1`，狼聊、狼票、遗言 3000ms，狼队准备与投票延迟 0ms。只在该进程注入测试决定，计时与提交沿用原路由。

- 重做第二十二轮步骤。首日普通发言前 0、2 或 3 位 AI 仅额外令 `text='我再看一轮。'` 和 `degraded=true`。720×360 首页 seed 13，禁用合成，首个本人发言写入草稿，Shift+Tab 到记录、End、Tab 回输入与提交，主动按 Enter 一次。到投票暂选首个候选，再查候选与确认，未投。记录 5/6/7 号降级 56/58/60（另有 57/59/61），连续计数 1/2/3，第三次才出现一条总提示。
- `node "$T\real.cjs" warn chromium 3 short` 退出 1，tsx 生成的 `__name is not defined` 令 readable-history.ts:47 的页面函数未能执行，此次未取证。仅在外部工具把原 readableLine 用 TypeScript ES2022 转译再传浏览器。`node "$T\geometry.cjs" warn3 B3 3 short` 退出 0，旧问题九档 108/108。`node "$T\geometry.cjs" matrix B3 "0,2,3"` 退出 0。每组 21 档 × 三端 × 两阶段 × 两控件，各 252 次，输出每端每组 `checked 84 flags 0`，合计 756 次，全部 `solid 3px`、控件和文字完整、中心命中、记录末行可读、身份入口/计时/菜单在位、外层未滚、无横向溢出。发言框保留至少一行空间且原稿未变，投票保持暂选，只有主动发言一次。外部汇总初版误读 JSON 顶层，取原始 out 数组后 `node "$T\geo-sum.cjs"` 退出 0。
- 尺寸为 360/375/420/512/539/540/568×320，360×361/380/381/420/421/541/568/720，720×360，540×349/350，539×359/361，1366×768。三次降级、360×320 时 Chrome 提交按钮 y≈276–311 和 268–303，底栏 y≈256–317。Firefox 两者 269–304，WebKit 发言 276–311、投票 268–303，底栏高度最小 54px。旧例的 8–15px 情况未复现。针对无须重新聚焦的转屏、长名和刷新，再看 `fallback-notice.ts:179–275` 及下表 P 组。
- `node "$T\edges.cjs" extra B3` 退出 0。取同一局真人发言、放逐投票的真实视图与 SSE，在浏览器重放，另控 100→0 秒、`/play` 返回 `started:false` 或改成长模型名。12 例均保留草稿或暂选，无额外动作与页面异常。发言 360×320、投票 375×320 改成长名时，提交对象仍可读，随后键盘向右、向左各 35 次可命中名称末字和首字。三端 360×320 从输入或确认到超时，6/6 焦点到等待说明，刷新出现及主动刷新时按钮可读、可点，每次恰有一次刷新。附加回执详见非阻塞观察。

**同文和异文实局命令。** `node "$T\anchor.cjs" ident chromium "same,different"` 退出 0。换 `twins "firefox,webkit" "same,different"`，Firefox 两局完成，WebKit 同文局已取样，随后断言页面异常数 1 ≠ 0，退出 1，重载时有 replay access control 报错。另用 `between.cjs` 留下请求失败记录，在一次视图请求完成后再刷新，保留原断言，`node "$T\between.cjs" ahead webkit "same,different"` 退出 0，同文仍失败，异文正常。`node "$T\between.cjs" rounds B3 "apart,normal,first"` 退出 0，9 局均无页面异常。全部变异还原后用 `pnpm build` 重新构建（0，201/92 模块，196/75ms），`node "$T\online.cjs" online chromium "same,different,double"` 退出 0。 脚本退出 0 代表完成采样，C-406 的错误按各行内容、序号和实际跳转判定。

### B 的单处变异与恢复

`node "$T\unit-probe.cjs" mark M`、`node "$T\mut.cjs" previous P`、`node "$T\mut.cjs" speech V` 分别执行以下组。每次由待审 SHA-256 校验文件，匹配唯一目标，另存原字节，写入后重读变更摘要，检查 Git 只有该文件变化。每项独立在 finally 中验证备份和当前字节，将备份复制回 B，核对原摘要与空状态。下列为 SHA-256 前九位，箭头后为注入值，恢复值均等于箭头前。组前后运行相同选择器，单项只取指定引擎和相应标题。退出 1 表示目标进程报错，区分预期反例和本身的错误。

**M · 单次提示与三次阈值。** `node node_modules/vitest/vitest.mjs run --project client --reporter verbose tests/client/app.test.tsx -t C-269`。组脚本 0，前后各退出 0，`3 passed | 13 skipped (16)`。13 项仅因定向过滤未运行，另有完整测试。

| 项 | 文件、摘要与操作 | 预期及实跑 |
|---|---|---|
| M1 | SpeechFeed.tsx `57ded447c → bd1d1582b` 关闭逐行标记 | 预期失败，1。app.test.tsx:205、262，`Unable to find an element with the text: /模型降级/`，2 failed |
| M2 | app.test.tsx `85277eeae → 8879c5ceb` 在 #36 的已提交补位前增加同席同文的正常 #33 | 复现 C-406，1。变体第 263 行找不到标记，1 failed |
| M3 | app.test.tsx `85277eeae → 8ddc97406` 仅将此前一句设为异文 | 正对照 0，3 passed |
| M4 | app.test.tsx `85277eeae → 52bee54ba` 同席同文隔一人，再收实时降级 | 复现 C-406，1。变体第 207 行 `Found multiple elements with the text: /模型降级/` |
| M5 | App.tsx `3e7767873 → 15bf2773b` 不传三次提示 | 预期失败，1。第 227 行 `expected undefined to be 'status'` |
| M6 | app.test.tsx `85277eeae → 604f36375` 同席同文隔一人，仅 committed 降级 | 正对照 0，3 passed |

**P · C-405。** `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --project=chromium --project=webkit --project=firefox --grep '连续补位后|补位提示和超时'`。组脚本 0，前后均为 0，`6 passed (26.9s)`、`6 passed (25.5s)`。单项 P5 选第二个标题，余者第一个标题。六项均按预期只失败一条，退出 1。行号按 tests/e2e/fallback-notice.ts 定位。

| 项 | 引擎、文件、摘要与操作 | 观察到的退化 |
|---|---|---|
| P1 | Chrome，App.tsx `3e7767873 → 15bf2773b` 断开 warned | :119 提示数 `Expected: 1`、`Received: 0` |
| P2 | WebKit，compact-history.css `a251272fe → edb6567ff` 禁用 ≤420px 的席位紧凑样式 | :210、readable-history.ts:31，底栏 y=277.56–316.56，44px 输入框底边 332.98 |
| P3 | Chrome，GameFooter.tsx `de2033cee → df8119fdf` 不再观察尺寸 | :229 → :154，转屏后“能读完整发言按钮或确认目标的每一行”得到 false |
| P4 | WebKit，GameFooter.tsx `de2033cee → 27ebf2a07` 撤去 focusin 监听 | :210，底栏已有 54px，但焦点进入后输入框底边 332.98 超出 316.56 |
| P5 | Firefox，GameFooter.tsx `de2033cee → 284d233d8` 取消结算说明的焦点交接 | :253，`Expected: focused`、`Received: inactive` |
| P6 | Chrome，layout.css `f174fbcc0 → 3b63175ac` 恢复告警独占一行并使用先前的边距与字号 | :210，输入框底边 326.56 超出 317.44，底栏仅 34px |

**V · AC-20。** `node scripts/test-e2e.mjs tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --project=chromium --grep '语音队列显示时输入区隐藏|fake TTS 全链'`。组脚本 0，前后均退出 0，`2 passed (21.5s)`、`2 passed (20.5s)`。V1、V2 只跑第一个标题，V3–V6 只跑第二个。保留原播放、顺序、放行和错误断言，使用测试 WAV 与替身。

| 项 | 文件、摘要与模拟 | 预期及实跑 |
|---|---|---|
| V1 | voice.spec.ts `a9275ad38 → 1f41167ae` 舞台可见时开始等输入，交接后完成采样 | 正例 0，`CROSS_R23_OK`、`1 passed (15.5s)`，分时取样未误报 |
| V2 | voice.spec.ts `a9275ad38 → 10dc3a4ce` 输入可用时短暂加入同语义舞台，下一帧撤下 | 预期失败，1。变体 :97，`"overlap": false` 实得 true |
| V3 | voice-tts.spec.ts `43708528e → b7403bd02` 同局 GET 已取回后延迟 450ms 读 JSON 并回应 | 正例 0，`DELAY_R23_OK`、`DELAY_R23_COMPLETED 1`、`1 passed (10.2s)` |
| V4 | voice-tts.spec.ts `43708528e → d799f3229` 同处延迟后抛读取错误 | 预期失败，1。变体 :176 明确 `Error: DELAY_R23_ERROR`，另有完成计数 0 ≠ 1 |
| V5 | voice-tts.spec.ts `43708528e → 3823dc016` WAV 序号加二 | 预期失败，1。原 :161，放行时 `endedSeq` 期望 3，实际 5 |
| V6 | voice-tts.spec.ts `43708528e → 6493cfb6e` 同 V3 的迟读场景撤去等待 | 预期失败，1。`DELAY_R23_COMPLETED 0`，新增的完成计数断言在变体 :181 失败 |

### B 恢复后的全量

全部 18 项变异恢复，`node "$T\audit.cjs" restored "$R" "$A" "$B"` 退出 0，三处与原基线一致。按原配置串行运行，未带项目或标题筛选。

- `pnpm test` 退出 0。`168 passed (168)`、`1629 passed (1629)`，72.79s。meta `9 passed (9)`、`70 passed (70)`，75.62s。引擎行和分支分别 96.9%、89.35%，数量与 A 相同。
- `pnpm test:e2e` 退出 0，`Running 129 tests using 1 worker`，`129 passed (8.5m)`，Chrome 65、Firefox 32、WebKit 32。
- `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build`、`pnpm test:perf` 各 0。三份 tsconfig、`eslint .` 无诊断，`All matched files use Prettier code style!`。201/92 模块，`built in 214ms`、`built in 89ms`。App-D5SjBTXQ.js 大小同 A，`3 passed (3.9s)`。
- `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .`、`git diff --check`、`git diff HEAD^ HEAD --check` 各 0。21 个技能及桥接通过，74/71/94/37，`0 failure(s), 15 warning(s)`，警告同 A。两项 Git 检查无输出。

### 29 条验收与回归约束

按 RFC §5、TEST-STRATEGY.md:461–495 查验。A 中 `node -` 比对 Git 清单，退出 0，`plan numbered rows 23 files 60 missing []`、`AC 29 true`。下列文件按 tests 下的对应目录定位。每行列出将因退化而失败的断言。浏览器项目范围和人工边界另列。

| AC | 实跑的检查与断言 | 结论 |
|---|---|---|
| 1 | status.spec.ts:73–153 逐行核对模式、警徽、天数与计时，检查长模型名两端命中、竞选未定及 1.5 票。components.test.tsx:22–39 核天夜切换和计时语义 | 通过，C-405 已关闭 |
| 2 | components.test.tsx:86 检查解释的 aria-describedby。menu-interactions.ts:144–188 在 360px 按词核对八项释义和字符命中，切词后只留一个提示 | 通过 |
| 3 | security/no-hardcoded-terms.test.ts:34–76 校验身份名集合非空，字符串和 JSX 词头违规数为零。a11y.test.tsx:451 对照 TERMS | 通过 |
| 4 | components.test.tsx:104、result-batches.test.tsx:110–123 查普通和遗言初值为空、提示有单独描述。game.spec.ts:201 起查手机文字可见 | 通过 |
| 5 | components.test.tsx:111 检查写入本机关闭标记且重挂载后不再显示。game-menu.test.tsx:138 要求焦点退回帮助 | 通过 |
| 6 | turn-status.test.tsx:155 核对积压时只有 5 号播报、本人待接手与队空恢复。last-words.test.tsx:320–355、status.spec.ts 检查进度、死者、警徽和九席状态 | 通过 |
| 7 | game-state.test.ts:63–88、137、168 校验下一位、跳过出局者、无人待发、隔日重算和 PK 顺序 | 通过 |
| 8 | game-layout.ts:5 断言横向溢出量不大于 0。game.spec.ts:201–288 在 360px 发言和投票两态复核 | 通过 |
| 9 | game-layout.ts:18、49、140 与 status.spec.ts:43–69 验 1023/1024 分界、两栏、九席与头像条高度、菜单只读席位。reading-keys.ts:110–201 核对真实翻读。fallback-notice.ts:179–233 验底栏、末行、身份与菜单实际命中 | 通过，C-405 已关闭 |
| 10 | game-layout.ts:188 检查移动端输入、状态及计时矩形和点击，reading-space.ts 检查可见原话。fallback-notice.ts:152–174 再查外层没有移动 | 通过，真机见 M-6 |
| 11 | game-keyboard.ts:28、94 检查 Tab、Enter、按住跨控件零提交，松后重新操作一次。browsers.spec.ts:109–160 覆盖关窗、语音、记事板、频道、列表与提交 | 通过，含 C-405 提交对象 |
| 12 | a11y.test.tsx:62、76 扫描无替代的 outline 和可见宽度。game-layout.ts:260、action-keys.ts 与 fallback-notice.ts:138–168 核焦点、裁切和点击 | 通过，含 P2–P4 |
| 13 | a11y.test.tsx:142、189、226、269 验两种背景、角色主题、半透明混色和已出局文字。game-layout.ts:344 对实屏命中点验 ≥4.5∶1 | 通过 |
| 14 | components.test.tsx:39、55、225，game-state.test.ts:94 与 a11y.test.tsx:391 检查秒数、身份阵营和存活状态文字 | 通过 |
| 15 | game-state.test.ts:102–129、a11y.test.tsx:411 和 turn-status.test.tsx:155 对照本人、阶段、发声者及下一步。只改秒数时公告不变 | 自动检查通过，M-3 未验证 |
| 16 | server/game-loop.test.ts:52–213 对 /play 要求终局 FINISHED，seq 连续，再请求 started=false。release-and-entry.test.ts 经过真实路由 | 通过 |
| 17 | channels.test.ts:758、931–975 检查路由先写入时最后一句只有一条且无 REJECTED。game-loop.test.ts:173 验整局无拒绝 | 通过 |
| 18 | phase-timer.test.ts:73、151–249 覆盖 21 个限时和 6 个自动相位，断言 100/20/120 与配置覆盖。speech.test.ts:115–135、205–213 查两个端点、过期 410 | 通过 |
| 19 | turn-status.test.tsx:239、253、299 核对弹窗与语音的 blocked、ready 和 5 秒心跳。turn-gate.test.ts:18–95、136、216、267 查开始点、暂停恢复和刷新 | 通过 |
| 20 | voice-gate.test.ts:10–46、voice-wait-placement、voice-visibility 核真人、15 秒与可见范围。voice-stage.test.tsx:85–315 核自动推进、心跳、off、键盘和 played。voice.spec.ts:14–99、voice-tts.spec.ts:107–169 查交接、播放、放行与末次读请求 | 通过，另见 V 组 |
| 21 | client/wolf-chat.test.tsx:13–151 检查 30 或 5 秒阈值、多句、空白和本夜准备。wolf-chat-room.test.ts:68、90 及 strengthen.test.ts:453–476 检查代准备、投影和空消息 400 | 通过 |
| 22 | client/wolf-vote.test.tsx:49、87、151、252 检查改选、意向和确认锁定。engine/wolf-vote.test.ts:51、69、255 与 wolf-vote-visibility.test.ts:18、48 检查仅计确认、重投限制、候选与狼票私密 | 通过 |
| 23 | client/sheriff.test.tsx:92、146、186、237、270、300、378 区分上警、退水、PK、投票、定序及警徽移交。sheriff-integration.test.ts:226、420、466 核 1.5 票、归票与平票 | 动作和计票通过，归票原话缺失见 C-406 |
| 24 | client/last-words.test.tsx:293–355、engine/last-words.test.ts:145–252、server/last-words.test.ts:173、209 及 game.spec.ts:336 验首夜多死顺序、归属、跳过与遗言后开枪 | 通过 |
| 25 | result-batches.test.tsx:33–188、visible-results.test.ts 核公开先后、私密排除与两秒边界。dialog-gestures.ts、last-words.test.tsx:119–190 验正反聚焦、遮罩、双击和长按不会操作背景 | 通过 |
| 26 | game-menu.test.tsx:53–138、game-layout.ts:154 核焦点循环、Esc 及落点。playtest-ui.test.tsx:348、reading-keys.ts:190 核自动推进与静音 | 通过 |
| 27 | playtest-regressions.test.ts:122 核挂起 AI 到时采用合法动作。settlement.test.tsx:58、74 验 2999/3000ms 的刷新入口。fallback-notice.ts:244–276 要求原稿不动、刷新一次、无动作 | 通过，补充说明见下文 |
| 28 | app.test.tsx:174、209、231 和 use-stream.test.ts:157 查实时、第三次唯一警告和刷新后标记。fallback-notice.ts:112–123 验有无提示及标记总数 | 失败。现有断言未按序号核对前后同文，见 C-406、M 组 |
| 29 | shared/domain.test.ts:45、actions.test.ts:41–44、events.test.ts:143–147 锁定 27/18/39。ai-mode.test.ts:7–67、game.spec.ts:149–193 核模式与发牌占位。playtest-ui.test.tsx:15–21、170–243 和 reading-position.ts:80–143 查回执、竞选、滚动、原事件与字、未读和主动追新。死因与补位见下 | 契约和滚动通过，同文时原记录及跳转有缺口，见 C-406 |


**相邻记录。** spectator.test.tsx:136–149 和 ux-fixes.test.tsx:335–385 对不同发言验证重开、高亮、滚动和菜单关闭，缺相同原话的票型。spectator.test.tsx:283–295 核实中文死因，server/playtest-regressions.test.ts:170 要求真相数据含降级，replay-i18n.test.tsx:42–91 核对复盘解释。未找到真相面板对同席同日两条补位的逐行常设断言。B 另以只读进程 `node "$T\truth-render.cjs"` 经 TruthViewSchema 校验后调用 React 静态渲染 TruthViewPanel.tsx:100–111，退出 0。旧数据、空数组、单条及同席同日两条的标题数依次为 0/0/1/1，正确原文行数 0/0/1/2。建议补面板断言。

### 五维结论、兼容性与限制

| 维度 | 判断 | 证据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-28 要求标在对应原话上。C-406 使归票记录和票型回看失效。保留原事件序号，逐行核对两条发言。C-405 的修复保持两次与三次阈值、转屏、操作区几何和刷新语义。 |
| RULES | NEEDS WORK | UI-5 的失败提示在纯快照中消失，UI-8 的原事件定位也受影响。App.tsx:271、StatusBar.tsx:50–55 仍保留第三次提醒。五个实现文件和两份浏览器代码均不超过 400 行。未改引擎、接口、依赖或规则裁决，未见新越权动作、§6 未裁决分支、日志或错误处理改动。修正展示合并时保持 ARCH-1、ARCH-11。 |
| 安全 | PASS | 限本轮范围。检查 app-helpers.ts:124–195 与 SpeechFeed.tsx:275–310，使用玩家可见事件，文字由 React 渲染。安全测试含 channel、llm、voice、voice-pack 隔离及生产包检查。没有引入原始状态、密钥、私聊或死因向其他视角透传的路径，未变更 AI-5、鉴权、同源路由或动作验证。建议继续只用可见事件关联，避免引入原始状态或按模型推理猜测发言。 |
| 性能 | PASS | 冷启动和包边界通过。GameFooter.tsx:346–377 观察操作区变化，重新聚焦时取消旧动画帧，移除时断开监听。未增轮询、数据库读写或逐席网络请求。app-helpers.ts:130–145 现有降级反查会重复向前找，修复时可顺次建立可见事件对应关系。 |
| 可维护性 | NEEDS WORK | app.test.tsx:174–262 单独检查标记存在性，fallback-notice.ts:119–121 检查计数，均可能在标给错误发言时通过。补明示先后序号的 App 用例和实际菜单跳转。保留 P、V 类负例及原成功对照。 |

**范围判断。** 按 PRD > FEATURES > RULES > RFC > 计划。按 D63–D65、C-307/308 核对九席与交接，C-313 保留狼队并行操作，C-334 依 FR-53、F68 允许终局直接谢幕。按 010 §8.6 与测试计划区分流内第三次提示和刷新后已提交的逐行标记。C-406 一次降级即可触发，无需新产品取舍。012 的直接后继 016、021、022、025、032、033、035、036 没有新的数据契约迁移。013 与 012 同依赖 011，票型入口直接复用发言列表，受同一根因影响。本轮仅更新 012 评审记录与索引，保留其他状态。

**未验证和不适用。** PRD 标为 game + web app。核对夜昼推进、引导、投票、刷新、响应布局、焦点、读屏语义、首屏和浏览器主路径。TEST-STRATEGY.md:495、573、576 的 M-3（AC-15，macOS VoiceOver 首夜至首次投票听感）和 M-6（AC-8 至 11，真机软键盘、输入法与触感）本次未验证。没有实测原生 Safari、Edge 及各品牌最近两版的完整矩阵，此处 WebKit 为 Playwright 内置引擎。未连付费模型、云端语音或测公网真实延迟与听感。本轮没有改动 selfplay 或引擎实现，独立 `pnpm selfplay` 不适用，整局由集成测试覆盖。平台上架、实时帧率、手柄、成长解锁、存档迁移、账号与多资源授权、SEO、离线或多端同步按产品类型 N/A。

**非阻塞观察。** `node "$T\wheel.cjs" rolls B3` 与 `node "$T\morekeys.cjs" retry firefox` 均 0。360×320 已有三次补位提示，倒计时归零，Tab 到刷新并 Enter。GameFooter.tsx:138–148 的等待和按钮可读可点，但 use-game-session.ts:200–203 新增的 27 字回应最初不完整。Chrome 文字首行 y≈303–319，底栏止于 317。三端在发言、投票两态均可用滚轮读全。Chrome、WebKit 一次 ↓ 可读 27/27 字，Firefox 一次 ↓ 只能完整读末 4 字，再 PageUp 能完整读前 23 字。每局一次刷新、零行动。FR-48 与 AC-27 要求的等待状态和入口均成立，建议让附加回复也更容易读到。fallback-notice.ts:263 仅查 `toBeVisible()`，宜加入逐行实际裁切和键盘阅读断言。

### 交接核对

- `node "$T\audit.cjs" finish "$R" "$A" "$B"` 退出 0。HEAD、树、索引和 745 份路径及字节均与起始一致。无补丁，49280–49289 无监听。`node "$T\inventory.cjs" before` 分别带 A、B 路径核对 `git status --porcelain --untracked-files=all --ignored -z` 的 52,236 和 52,287 条。各含 16,504 份依赖、35,080 个联接别名、98 份构建及各 1 份覆盖率与测试结果，另有 A/B 的 496/502 份缓存、56/101 份模拟对局日志。两树各 675 个依赖树内联接，`odd 0 missing 0`。依赖字节重算均 `unchanged 16504 diffs 0`。
- 从原件分别 `git worktree remove "$A"`、`git worktree remove "$B"`，均 0，Git 登记消失。Windows 两处残留均只有真实 node_modules，`inventory.cjs after` 按路径复查各有 354 个目录、0 份文件、675 个已核验的树内 Junction。整体移入系统回收站。核对原件与暂存区未变，再查 T 的 2,746 个临时文件，`unmatched 0`，无链接，整体回收。三条回收记录原位置均为 `C:\Users\10713\AppData\Local\Temp`，原路径均已消失。
- 写前 RFCS.md 原始 SHA-256 `c573630c04dd897ce4cafb62ca0cf4d4a89b58eea854191386d6c6d6ceb6b0d6`，既有报告 `e40ec8a5a71c12688ff47344c8d3399d3a90f5d950dfb6e9d48bb741c760c71b`。`node -` 按原清单校验 743 份其他文件及索引，写后复查报告旧字节前缀、29 条验收、23 轮标题、索引仅变更版本、§2 状态、§8.181 与历史。`git diff --check` 无输出。仅两份未暂存评审记录，未提交、推送、合并或删除任务分支。

## Round 24 -- 2026-12-22

**Reviewed · 风险 Low · 012 无未关闭阻塞项。** 同一警长的两次原话、对应的补位标记和票型回看在实时、重连与仅快照时均能保留。撤回修复后出现原来的丢行和错标，恢复后通过，关闭 C-406。跳过遗言时的无效链接仍须由 032 复核，详见下文。

### 对象与范围

- 本轮在全新评审上下文执行阶段 8。原件 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl` 的 `git status --short --branch` 只有 `## codex/rfc-012-stage-and-focus...origin/codex/rfc-012-stage-and-focus`。HEAD 为 `df43ccb0271d4aa628673c56315d111b754e0bd2`，`git status --short --untracked-files=all` 空。无补丁、额外新文件或待同步删除。索引 §2 为 Implemented，§3 和 RFC 抬头均指向已 Reviewed 的 011。上一轮有完整评审、C-405 已关闭，§8.181 的 C-406 是唯一未关闭项。
- `git merge-base --is-ancestor fd5761d7fafe9e13302a774826a1b9e14ce5e3f1 df43ccb0271d4aa628673c56315d111b754e0bd2` 退出 0。逐文件核对两版差异，12 个文件 +537/−20。产品只有 `src/client/app-helpers.ts` 的 buildSpeechLines，测试有 `tests/client/speech-lines.test.ts`、`tests/e2e/browsers.spec.ts` 和 `tests/e2e/sheriff-lines.ts`。文档为 012 末尾记录、测试策略、索引及上轮报告。核对方案、文件清单和提交，按窄复核查普通、竞选、PK、归票、遗言、补位、声音、重连及回看，保留所有适用门禁与逐条验收。未见共享契约或权限变化。
- 另核对 `73c97d4` 经 `7b4ead2` 合入的四份流程文件。对照改前改后演练 TOOLING-TESTS 的共用判断、跨焦点、540px 两侧与同机计时四项。原 §7 有按操作查相邻场景，新增顺序明确先认定前置和差异、只收窄额外探索、保留实跑和双向验证。缺基线仍须完整评审，不能用后继证据替前置通过。对照工作树登记，只读核实 032 与本分支的共同基线 `df41038` 到上轮时 helper 和 EventPanel 没有差异，032 暂存中另有同序号判断和面板改动，未导入该工作树，复核以本版为准。
- 依据 PRD 的 game + web app、FR-9/35/46/54、D63–65，F19/24/26/30/40/62/69，RULES 与 RFC 的现行验收。按 C-307、308 看播报与九席，C-313 保留狼队并行边界，C-334 采用终局谢幕。单次降级按 010 C-269 与 012 测试计划分别检查流内第三次提示、刷新后对应发言标记。012 的直接后继 016、021、022、025、032、033、035、036 无须改接口。013 与 012 同依赖 011，按 013 AC-4、C-135 核对面板传给发言列表的序号。

### 环境、复制与全量实跑

下文 A、B、T 是 `C:\Users\10713\AppData\Local\Temp\h12r24b86` 分别接 A、B、T。两个 `git worktree add --detach <路径> df43ccb0271d4aa628673c56315d111b754e0bd2` 均 0，`git worktree list --porcelain` 核实登记。A 只跑全量，B 在 A 全部完成后独立复现、注入及恢复，T 放脚本、清单、备份和日志。Windows，Node 22.24.0、pnpm 10.33.0、Playwright 1.65.1、Python 3.12.16、FFmpeg/ffprobe 9.0.2。共用只读工具和离线包来源，临时目录、Python 缓存、包管理器缓存、构建、测试、覆盖率、对局数据分别隔离。A 用 49290/49291，B 用 49292–49295。完整 pnpm test 期间未在另一处运行构建、浏览器或批量扫描。

- `node "$T\audit.cjs" start $R $A $B`（R 为原件）退出 0。三处 HEAD、树 `d4eb367035676f52807f7567eb6a051b5a94891b`、空状态和 `git ls-files -sz` 摘要 `5fbca5b7fa23e49cd438dc0dff346b38ea93a7ff6e30724fdb46df2a8e00e7bb` 一致。按 `git ls-files -z` 顺序对相对路径和原始字节 SHA-256 组成的二元组数组取 JSON 再哈希，747 份均为 `a18ff422a5a5779dc9fca238c71d6acdac2b0051c677f5787ffde8230f861059`，含构建与测试配置。剔除两份评审文件后 745 份为 `357ce130ccf36c2f5548b00e07b3325fbc38d3d95f51cc30e864964ecc0eeb88`。
- 两处 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 均 0，离线复用 281。锁文件与安装锁 SHA-256 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。起初停止较慢的本轮串行依赖清点 `deps.cjs`，外层退出 1，未启动产品测试。换用分批读取的 `node "$T\batch.cjs" start $A $B`，退出 0。每份 16,504 个文件、675 个内部联接。16,280 份完全相同，222 份只差安装目录名，余两份元数据只差路径与 prunedAt、lastValidatedTimestamp。

各命令均在对应副本根目录运行。下表为 A 的命令与关键输出，未带筛选即完整运行。出现 Node UNDICI-EHPA 实验性提示和 Playwright NO_COLOR 提示。

| 命令 | 退出码与输出节选 |
|---|---|
| `pnpm exec vitest run --project client tests/client/speech-lines.test.ts --reporter=verbose` | 0，`7 passed (7)` |
| `pnpm exec vitest run --project unit tests/helpers/source-scan.test.ts tests/engine/rng.test.ts` | 0，`2 passed (2)`、`22 passed (22)` |
| `pnpm exec vitest run --project meta tests/meta/workflow.test.ts tests/meta/selfplay-entry.test.ts tests/meta/tsconfig.test.ts` | 0，`3 passed (3)`、`43 passed (43)` |
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 均 0。`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过`。`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。两版分配未变，F3/4/5/6/8/9/10/14/19/26/31/58/60/65 跨项，另有延后 F45。 |
| `git diff --check`、`git diff --check fd5761d7 df43ccb0` | 均 0，无输出 |
| `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0。三份 tsconfig 的 `tsc -p … --noEmit` 及 `eslint .` 无诊断，`All matched files use Prettier code style!` |
| `pnpm test` | 0。首批 `Test Files 169 passed (169)`、`Tests 1636 passed (1636)`、`Duration 73.37s`。meta `Test Files 9 passed (9)`、`Tests 70 passed (70)`、`Duration 71.98s`。本次 coverage-summary.json 行 1129/1165（96.9%），分支 890/996（89.35%），skipped 均 0。 |
| `pnpm build` | 0。`201 modules transformed.`、`built in 188ms`，`92 modules transformed.`、`built in 78ms`。App-CiLwVM4i.js 220.59 kB，gzip 65.59 kB |
| `pnpm test:perf` | 0。`3 passed (3.7s)`，包括冷启五次中位数 ≤ 2 秒和首屏及客户端构建边界。 |
| `pnpm test:e2e` | 0。首跑 `132 passed (8.7m)`，Chrome 66、Firefox 33、WebKit 33。其中 browsers.spec.ts 的“警长同文归票”在第 26、92、125 项均通过。 |

### C-406 正向复核及相邻操作

B 的 `pnpm build` 退出 0，201/92 个模块，191/87ms，App 文件名与 A 一致。下文临时脚本均在 T，从 B 根目录用 node 调用。B3 代表 `"chromium,firefox,webkit"`，实测 Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2。按以下步骤重做第 23 轮路径。

1. 以实际 buildApp、GameLoop、GameRegistry、StreamBus、内存元数据和 ChannelRegistry 在 127.0.0.1:49294 开局。进程内 `HOWL_FAKE_AI=1`，狼聊、狼票、遗言限时 3000ms，准备与狼票延迟 0ms。除指定情况外关闭合成。首页 `/?home=1&seed=13`，1 号、屠边，沿用 `tests/e2e/helpers.ts` 的 startFromHome 选择离线演示，waitForMyTurn 通过首夜、竞选和遗言。发言框填入“我先听警长归票。”，只按一次 Enter。
2. 决策基于 `agentFor('scripted', {gameId, seq: () => 0, mode: 'slaughter-side'})`。仅在下表指定的 4 号发言改写返回文本，需要系统补位时改为 `{action: undefined, degraded: true}`，保留正式兜底、时间、引擎提交及播报。在投票出现后等 720ms，逐行比对 DOM 和实际投影的所有发言序号、作者、原文、竞选与遗言标签和补位归属。检查事件中没有 REJECTED，4 号每段原话有且只有一条匹配的 done，降级公告另有自己的编号。
3. 1280×800 实时、360×720 在一次视图请求完成后正常刷新、1366×768 只让 SSE 返回 204 再刷新。每局三次核对后点一次“弃权”，要求恰好一次请求且 200。为重复点选，出票后暂时固定最新实际投影视图，记录按 Home 回首、菜单进公开事件、点含“1 号弃权”的票型。关窗后等 760ms，要求唯一目标和高亮都是归票序号，原文和已有标记中心能点到。

| 操作 | Chrome 与 Firefox 各自三次均一致 | WebKit 三次均一致 |
|---|---|---|
| same，普通与归票同为“我先过。”，只补归票 | 33/63/65，标 65，公告 67，票型 77 → 65 | 34/64/66，标 66，票型 78 → 66 |
| different，普通“我怀疑 8 号。”，只补归票 | 33/63/65，标 65，77 → 65 | 34/64/66，标 66，78 → 66 |
| first，两句相同只补普通 | 33/63/66，标 63，77 → 66 | 34/64/67，标 64，78 → 67 |
| normal，两句相同均正常 | 33/63/65，无标，76 → 65 | 34/64/66，无标，77 → 66 |
| apart，竞选与归票同文，中间普通说异文 | 33/63/65，标 65，77 → 65 | 33/63/65，标 65，77 → 65 |
| double，两次都补，实际短句为“我先过。”和“没什么好说的。” | 33/63/66，标 63、66，78 → 66 | 34/64/67，标 64、67，79 → 67 |

- `node "$T\real.cjs" smoke chromium same` 退出 0。`node "$T\real.cjs" real1 B3 "same,different,first,normal,apart,double"` 退出 1。Chrome 和 Firefox 的 12 局均完成。首次 WebKit 同文局三次逐行断言均通过，随后第 147 行 `streams.includes(204)` 为假，Playwright 的 response 回调只记了两个 200。改为在实际路由中对 `await route.fulfill({status:204})` 成功计数，保留两次 200 与所有产品断言。`node "$T\realwk.cjs" wk webkit "same,different,first,normal,apart,double"` 退出 0，六局均成功拦截 1 次，合计 54 次核对及 18 次票型点击通过。
- `node "$T\edge.cjs" edge B3` 退出 0，`done chromium 16`、`done firefox 32`、`done webkit 48` 为累计值。在 49295 用种子 13、5 号出局、4 号竞选、从 6 号顺时针发言，真实 step 与 project 生成投影，服务端替身控制快照进度和 SSE。归票 #50 的 done 已到，分别暂留上一次投影或已有 #50 而无公告。按 End，补发公告 #52，260ms 后核对标记，再提供完整投影 370ms。尺寸取 360×720、375×568、539×360、540×360、568×320、720×360、1024×600、1280×800。48 次原文和标记均命中，记录尾距最大 0.434px 以内，最终均为唯一 #50 标记。
- `node "$T\reco.cjs" reco B3` 退出 0。360×720 与 1280×800 另做同样的投影时差，done 后关闭连接，实收 12 次浏览器自动重连请求，Last-Event-ID 均为 50。再给公告 #52，只标临时行或 #50，完整快照后全部回到 #50 且尾距 ≤ 0.25px。正式服务端另有 `tests/server/stream.test.ts:136–167,249–275,333–347` 验证续收、超窗与同编号增量。
- `node "$T\realwk.cjs" voices B3 voice` 退出 0。4 号三次同文，只有最后一次补位。用浏览器合成替身记录 speak 文本，在 120ms 触发 onend，三个引擎各实收三次“我先过。”。再刷新和跳票型均正确。
- `node "$T\realwk.cjs" online chromium "same,different,double" online` 退出 0。另三局全程保持实时流、实际 GET 自然推进，不固定投影、不刷新，票型分别到 65、65、66。
- `node "$T\oracles.cjs"` 退出 0，`order cases 96 decisions 384`。给四段竞选、普通、归票和遗言组合 16 种补位位置、同文或异文、0/1/3 个相位间隔。组件输入层逐段核对 thinking、部分 delta、done、公告、投影暂缓及 committedMessages 重播。临时行只在投影未跟上时占位，四段最终序号、标记、标签和 announcementsFrom 顺序完全对应，本人不播。另将补位字段缺席、空、同席同日一条或两条的 TruthViewSchema 结果交给 TruthViewPanel 静态渲染，`truth -1 0 0`、`truth 0 0 0`、`truth 1 1 1`、`truth 2 1 2`，标题数与记录数正确。该辅助检查在 B 内存中构造输入，未把排列组合算成完整对局。

### 同文遗言和放弃遗言

`node "$T\extendedwk.cjs" real2 B3 "last,lastok,skip"` 退出 0。三端各三局，沿用上文 seed、阶段时长、动作及刷新步骤。DAY_VOTE 时 AI 4 号弃权，其余 AI 投 4 号，玩家弃权。在能读到放逐和对应遗言事件后固定这次实际 GET 返回值，先点公开票型，再从列表开头点遗言，最后重复点票型或点“4 号被放逐”。

- last、lastok 两组让 4 号竞选、普通、归票三次均说“我先过。”。最后让 4 号在 DAY_LAST_WORDS 由系统补同一句或正常说同一句。Chrome、Firefox 逐行看到 33/63/65/81，WebKit 34/64/66/82，分别只有遗言行标记或全无标记。六局均能从归票到遗言再回归票，目标正文和标记可见。
- skip 只改 4 号普通与归票为同文，竞选保持脚本，所有 DAY_LAST_WORDS 返回 `{action:{type:'SPEECH_SKIP',seat:input.seat,ts:Date.now()}}`。播报、放逐和跳过本身成功。**相邻面板定位失败。** 提示“4 号放弃遗言”的按钮可用，点击后菜单关闭，760ms 后 Chrome、Firefox 为 `anchor:81, target:0, highlights:[], scrollTop:0`，WebKit 为 82、0、空、0。前后的票型与放逐能回到 65 或 66。命令退出 0 表示采样完成，未把空目标判为通过。
- `node "$T\skipmeta.cjs" skipmeta "chromium,webkit" skip` 退出 0。Chrome 实际投影的 4 号 #63 是 SPEECH，#64 切入 DAY_SHERIFF_FINAL_SPEECH，**#65 也是 SPEECH**，#66 入 DAY_VOTE，#76 VOTE_REVEALED，#78 PLAYER_DIED，#79 LAST_WORDS_STARTED，#80 入 DAY_LAST_WORDS，#81 LAST_WORDS_SKIPPED。WebKit 上述编号顺延 1。WebKit 的首夜辅助操作另见两次 WOLF_VOTE 带同一版本 9，第二次 409 ALREADY_APPLIED，刷新版本后 200，属投狼票阶段。两端 SPEECH 和白天 VOTE 各一次 200。
- 首夜也有相同原因。`node "$T\firstnight.cjs"` 退出 0。sheriffSignupTrace 取种子 13、5 号死亡，经 step、skipLastWords、project、buildSpeechLines 和 EventPanel 静态渲染。无人上警时无发言，首夜遗言提示 #31 正确禁用，跳过 #33 错误启用并指向自身。出现 #35 发言后前者指向 35，后者仍指向 33。4 号竞选说过话时，提示 #35 正确指向 #27，跳过 #37 仍指向 37，追加普通发言 #41 也不变。
- 根因在 `src/client/components/EventPanel.tsx:43–55,116–123,288–298`。123 行自 `26e6fb0` 起把跳过当作有原文的事件。按 `src/shared/events.ts:368–375`、`src/client/components/SpeechFeed.tsx:103–117,275–310`，跳过没有正文、没有可滚动的行。建议保留公告本身的编号，仅让它的跳转目标复用 anchorFor，按最近在前、否则首条、全无则禁用处理。保留真遗言直接指向自身。现有 `tests/client/last-words.test.tsx:385–397` 只查条目文字，应补以上三种状态和实际点击后的高亮、滚动验证。
- **归属和严重性。** 这是相邻 013 AC-4、C-135 与 032 AC-9 必修的问题。012 §6 明确划出事件面板，本轮 012 已保留所有实际发言行，且跳过不应伪造原话。只读核对 `codex/rfc-032-readable-discussion` 工作树中已有 C-386。该项归 032 独立复核，本次未把其他分支的改动算作修复，也不改 013 或 032 的状态。

### 反向验证

B 中先跑组内全部目标，再单点变异，全部恢复后重跑组内相同目标。每条将当前字节另存 T，对照基线摘要，要求替换位置唯一、写后 SHA-256 与预期不同版本一致，Git 状态只有该文件。U0/P0 从 `git show fd5761d7:src/client/app-helpers.ts` 精确还原第 23 轮的函数，核实函数前后字节未变。每次 finally 核对注入内容和备份、覆盖回原字节、再次校验原摘要及空状态。下表给出摘要前十位，所有变异单独退出 1，失败均来自相应产品断言。

- `node "$T\mut.cjs" mu U` 退出 0。命令为 `node node_modules/vitest/vitest.mjs run --project client tests/client/speech-lines.test.ts tests/client/app.test.tsx --reporter=verbose -t "<筛选>"`。前后筛选 `C-406|C-269`，两次均 0，`Tests 10 passed | 13 skipped (23)`，13 项在过滤之外。U0–9 改 app-helpers.ts，原值 `89afbe855c`，触发 speech-lines.test.ts。U10、11 触发 app.test.tsx。`restored 12 unexpected []`。
- `node "$T\mut.cjs" mp P` 退出 0。命令为 `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --grep "警长同文归票" --project=chromium --project=firefox --project=webkit`，变异时仅留对应项目。前后各 0，`3 passed (12.6s)`、`3 passed (11.3s)`，`restored 5 unexpected []`。下表 P 组断言均在 sheriff-lines.ts。

| 探针 / 筛选 | 注入改动与摘要 | 实际失败断言 |
|---|---|---|
| U0 / C-406 | 整体撤销修复 `2fb5897798` | 7 failed，第 74、90、101、116 行，归票 #65 消失、标 33/65 等 |
| U1 / 两次正常 | 按相邻同席同文删后一行 `aa5edb323d` | 74 行只剩 63，缺 65 |
| U2 / 间隔异文 | 所有同席同文均打标 `00fda8f2f1` | 90 行收到 [33,65]，应只有 [65] |
| U3 / 投影慢一拍 | 删当前发言序号下界 `42c256d320` | 107 行只剩 [63]，缺临时 1000000 |
| U4 / 重放一条公告 | 删公告上界 `48fb4ee8a2` | 120 行误标遗言 [80]，应为 [63] |
| U5 / 重放一条公告 | 删同编号去重 `dd9dbecedf` | 116 行多一条 #63 |
| U6 / 投影慢一拍 | 正文改按文本合并 `1c16925c9f` | 101 行已提交仍多一行 |
| U7 / 只补普通发言 | 用公告号代替正文号 `f1a4527a8e` | 78 行 [63] 变 [] |
| U8 / 重放一条公告 | 漏遗言 `2233147c3b` | 116 行缺 80 和遗言标签 |
| U9 / 间隔异文 | 漏竞选 `d900413cc9` | 87 行缺 33 |
| U10 / 前三次连续降级 | App.tsx 总提示关闭 `3e77678739 → 15bf2773ba` | 227 行第三次应有 status，实收 undefined |
| U11 / 单次 degraded SSE 或刷新后视图里的 committed | SpeechFeed.tsx 关闭行标记 `57ded447c6 → bd1d1582b1` | 2 failed，205、262 行均报 Unable to find … /模型降级/ |
| P0 / chromium | app-helpers.ts 撤销修复 `2fb5897798` | 107 行 Expected 3，Received 2 |
| P1 / chromium | EventPanel.tsx 让票型指向第一句 `19baf06a94 → 2f864987c3` | 128 行 Expected "50"，Received "27" |
| P2 / firefox | app-helpers.ts 同席同文均打标 `00fda8f2f1` | 114 行 Expected 1，Received 3 |
| P3 / webkit | app-helpers.ts 快照错用公告号 `f1a4527a8e` | 113 行刷新后找不到“（模型降级）” |
| P4 / chromium | app-helpers.ts 移除实时标记 `cc79f54b36` | 113 行首轮找不到“（模型降级）” |

以上 U0、P0 复现同一原始缺陷，其余分别验证各保护条件。按原字节复跑后，逐行记录、公告归属及票型返回恢复，C-406 满足双向关闭条件。

### 本轮 29 项验收与计划

以下编号对应 012 §5。文件均在 `tests/`，行号按待审提交。每行指出本轮实跑中哪项行为退化会使断言失败。自动化与人工平台分开记录。

| AC | 实跑断言和结果 |
|---|---|
| 1 | 通过。e2e/status.spec.ts:73 起，在 360 和 1280 宽逐项读模式名、警徽状态、计时，竞选到当选才显示 4 号 1.5 票，移交、撕毁、无警长和离线模式各有对照。components.test.tsx:22–43 校验天、夜与阶段。 |
| 2 | 通过。components.test.tsx:86、266 要求点击、聚焦、悬停打开提示且描述 ID 对应。a11y.test.tsx:451 逐项查词，e2e/menu-interactions.ts 用键盘、触控和悬停检查词头与完整解释不串位。 |
| 3 | 通过。security/no-hardcoded-terms.test.ts 扫描客户端硬编码。menu-interactions.ts 与 TERMS 比对八个词和全文，缺词、换文案或截字都会失败。 |
| 4 | 通过。result-batches.test.tsx:110 以普通发言和遗言两组检查提示关联、初值为空。a11y.test.tsx:435 要求描述 ID 保留。 |
| 5 | 通过。components.test.tsx:104–121 检查关闭引导后写入标记、重新挂载不再出现。game-menu.test.tsx:138 查收起后的焦点。 |
| 6 | 通过。turn-status.test.tsx:188–225 查仅 5 号播报、1 号待接手，快进后切至 1 号，5 号已发言。status-handoff.test.tsx:16、34 和 last-words.test.tsx:320、330 查警徽、出局及遗言进度。 |
| 7 | 通过。game-state.test.ts:52–88、137、168 核对公开序列中的下一席、跳过死者、换天清空、平票限定。sheriff-integration.test.ts:226、857 查定序与竞选游标。 |
| 8 | 通过。game-layout.ts:5–15、112 在 360px 要求页面溢出 ≤ 0。game.spec.ts:201 起查发言、投票两态及裁切。 |
| 9 | 通过。status.spec.ts:142 起查 360/1023/1024/1100/1280 分栏、身份和只读菜单九席。game-layout.ts:18–151 核对主屏九席、头像、昵称、标识、手机条 ≤ 72px。reading-space、reading-keys、mobile-reading、channel-history、identity-window 和 fallback-notice 在矮桌面、横屏、同步或补位下查开合、首尾原文、逐字可读与控件命中。 |
| 10 | 通过。game-layout.ts:188–250 断言底栏与状态条和主区、输入与计时不重叠，并命中控件。fallback-notice.ts 复查小屏转向后草稿及确认内容。 |
| 11 | 通过。game.spec.ts:73、75 与 game-keyboard.ts 用 Tab 和 Enter 操作发言、投票，action-keys、menu-interactions、dialog-gestures 检查长按移焦未发请求、松手后可主动操作。reading-keys 与 reading-position.ts:88–143 查键盘返回、未读、转屏和主动追新。 |
| 12 | 通过。a11y.test.tsx:62、76 检查不隐藏焦点。game-layout.ts:260–281 要求真实轮廓宽度大于零、样式可见，短屏键盘路径另查裁切。 |
| 13 | 通过。a11y.test.tsx:142、189、226、269 核对昼夜文字、三个底色与出局态。game-layout.ts:285–364 要求命中足量真实文字，逐层合成后对比度 ≥ 4.5。 |
| 14 | 通过。components.test.tsx:22–63、225 及 a11y.test.tsx:391 检查计时、席位状态和身份文字，颜色不能单独表达状态。 |
| 15 | 自动检查通过。app.test.tsx:66、a11y.test.tsx:411–428 和 turn-status.test.tsx:207–233 检查本人、轮次、阶段、补听交接，计时变化不能触发公告变化。M-3 听感未验证。 |
| 16 | 通过。server/game-loop.test.ts:52–175、178–213、257–291 从 /play 接受至 finished、序号连续，重复请求返回 started=false，检查真实输入等待时长。release-and-entry.test.ts:217 查路由与投影一致。 |
| 17 | 通过。server/channels.test.ts:365、758 核对玩家输入原话、最后一位发言只提交一次。game-loop.test.ts:173 要求无 REJECTED。 |
| 18 | 通过。phase-timer.test.ts:22–73、151–203、282–296 检查 21 个限时与 6 个自动相位、默认 100/20/120 秒、配置覆盖和非法值。speech.test.ts:115–205 与 turn-gate.test.ts:267 比较两个读取入口及 410。 |
| 19 | 通过。turn-status.test.tsx:239–330 断言弹窗和语音的 blocked → ready 顺序，5 秒重报、恢复后停止。turn-gate.test.ts:18–95、136、216 验输入等待、起点不重置、暂停续计和失联释放。 |
| 20 | 通过。voice-gate.test.ts:10–46、voice-wait-placement、voice-visibility 核对仅真人等待、15 秒释放和可见范围。voice-stage.test.tsx:42–315、477 查自动推进、5 秒心跳、按键、队列耗尽、失败 off 及回退。voice、voice-tts 和 reading-keys 检查播完才放行与长台词滚读。 |
| 21 | 通过。wolf-chat.test.tsx:13–151 查准备门槛 30/5 秒、多次发言、空消息与跨夜。wolf-chat-room.test.ts:68、90 查超时推进及消息投影，strengthen.test.ts:453 要求空消息 400 且不推进。 |
| 22 | 通过。client/wolf-vote.test.tsx:49、87、151、252 查选人、改选和锁定。engine/wolf-vote.test.ts:69、96、322、375 排除非法重投和未确认票。wolf-chat-room.test.ts:76、265、328、403 与 wolf-vote-visibility 查超时处理和可见范围。 |
| 23 | 通过。sheriff.test.tsx:92–452 分别断言上警、退水、竞选和重投、PK、定序、移交或撕徽、归票提交。sheriff-integration.test.ts:226、420、466、576 验 1.5 票、再平、死亡移交与降级。新 sheriff-lines.ts:105–134 逐序号检查三次发言及票型定位。 |
| 24 | 通过。client/last-words.test.tsx:119–190、293–355 验遗言、跳过、进度和长按保护。engine/last-words.test.ts:145–252、311–328 与 server/last-words.test.ts:173、209、295 验首夜多人、放逐、先遗言再开枪。game.spec.ts:336 走猎人实局。 |
| 25 | 通过。result-batches.test.tsx:33–101、125–188、visible-results 与 result-batches.spec 检查公开结果先后、私密排除和 1999/2000 毫秒。dialog-gestures 与 last-words.test.tsx:119–190 确认遮罩、双击和键盘不会作用于背景。 |
| 26 | 通过。game-menu.test.tsx:53–138、game-layout.ts:154–183 查双向焦点环、Escape 关闭和归位。playtest-ui.test.tsx:348 与 reading-keys 查自动推进设置和静音。 |
| 27 | 通过。playtest-regressions.test.ts:122 让 AI 挂起，检查合法默认投票和推进。settlement.test.tsx:58、74 查 2999/3000 毫秒边界与真实等待。fallback-notice.ts 检查刷新一次、不代发。 |
| 28 | 通过。C-406 见双向记录。speech-lines.test.ts:61–124、sheriff-lines.ts:105–134 查逐次原话、标签、标记和跳转。app.test.tsx:174、209、231，use-stream.test.ts:157 与 fallback-notice.ts:119–122 核对单次提示、第三次才出现唯一总提示与快照恢复。 |
| 29 | 通过。shared/domain.test.ts、actions.test.ts、events.test.ts 断言 27/18/39。ai-mode.test.ts 与 game.spec.ts:149–193 查模式与发牌，playtest-ui.test.tsx:15、21、170–243 与 reading-position.ts:88–143 核对回执、竞选日期、原文字符定位及滚动跟随。spectator.test.tsx、playtest-regressions.test.ts 与 replay-i18n.test.tsx 查死因和补位记录。 |

### 五维核查

| 维度 | 结论 | 证据与建议 |
|---|---|---|
| RFC 符合度 | PASS | 012 §5 各项的现行自动门禁已通过。`src/client/app-helpers.ts:124–191` 保留每次原话和公告归属，`src/engine/phases/sheriff.ts:678–684` 可合法产生同席同文。普通与归票都是 SPEECH，不得按类别或文本合并。保留按原序号对照的点击断言。事件面板另见相邻项。 |
| RULES 符合度 | PASS | `src/shared/events.ts:368–375`、`src/server/orchestrator.ts:1180–1212`、`src/client/use-stream.ts:43–125` 的终稿与公告各有自己的编号。仅修改新建的显示行，未写回投影或增加另一套状态。工程边界、规则分支、超时处理、计时和依赖未变，未引入 ARCH-11 未裁决选择。继续让投影和 SSE 使用同一发言类型清单。 |
| 安全 | PASS | `src/server/project/index.ts:101–133` 逐事件判可见性，`src/server/routes/stream.ts:37–77` 从可见提交重建，`src/client/app-helpers.ts:130–151` 只查公开记录。`voice.ts:14–38` 仅取投影和己方可见私聊并排除本人，SpeechFeed.tsx:275–310 按 React 文本渲染。原有会话、输入校验、SEC-1/5/8 和 AI-5 路径未改，无新增凭证、身份、私信或死因输出。保留投影与声音可见性负例。 |
| 性能 | PASS | `App.tsx:198–201` 复用计算结果。按序去重和由后向前匹配均为线性上界，找对一条就停。旧有对每次提交公告的回扫在构造的极端历史中可能二次增长，正常公告贴近原话。没有新增网络调用或订阅，性能三项通过。后续若发言记录显著增长，可先量测长局，再考虑一次遍历建立最近发言索引。 |
| 可维护性 | PASS | `tests/client/speech-lines.test.ts:61–124` 将相同正文、不同编号、旧公告与临时行分开断言，`tests/e2e/sheriff-lines.ts:105–134` 检查逐行序号、跳转前后视野及点击命中。真实路由和反向探针补足夹具边界。建议把 TruthViewPanel 补位空值与同席同日两条的静态渲染检查纳入常驻测试，当前临时结果只能证明这个版本。 |

**依据与未验证。** 按 PRD > FEATURES > RULES > RFC > 计划核对，未发现需要产品负责人新裁决的取舍。待审 TEST-STRATEGY v1.87 指向 RFCS v2.337。实际差异只给 browsers.spec.ts 加一处导入和一条三引擎测试，原有 129 项标题和相对顺序未改。本轮新项 1.4/2.1/1.8 秒合计 5.3 秒，历史用时只作记录。未把旧版数字或其他任务上的测试算作本轮结果。

- **unverified**　M-3 的真实 VoiceOver 从首夜到投票听感（AC-15）、M-6 的实体手机与软键盘（AC-8–11）、真实 Safari、Edge 及近两个版本覆盖。未进行付费模型、云语音和真人时延听感验收。浏览器引擎、离线决策与合成替身各只证明上述步骤。测试策略 §4 将听感、真机列为人工项。
- **N/A**　浏览器回合制游戏，此次改动未涉及原生安装、手柄、连续帧率、解锁存档、账号体系、离线同步、SEO 或数据库迁移。无引擎、自对局入口或批量运行契约变更，未另开批量 selfplay，已实际运行服务端整局及 meta 的 selfplay 入口测试。

### 复跑依据与收尾

1. 按 SUBAGENT-REVIEW §3 双副本条件省去第二次独立全量。两树同一干净提交，A 的全部适用命令先完成且一次通过，B 才开始实跑和探针。A 未注入改动。B 的两组定向测试注入前后均通过，17 处逐一校验并还原。补充脚本里 WebKit 的 204 事件差异经路由实测查清，未出现必跑测试结果不稳定或无法解释的变异。前述相邻面板问题可稳定复现。
2. `node "$T\audit.cjs" finish $R $A $B` 退出 0，三处 HEAD、树、索引、空状态及 747 份路径和字节与起始相同。`node "$T\batch.cjs" finish $A $B` 退出 0，各 `unchanged files 16504`，各 675 个依赖联接未变。49290–49299 无监听。
3. 清点 A 时初版 inventory.cjs 未识别 478 份 Vitest 缓存，退出 1。核实路径、生成时间与 Vitest 的 .vitest-cache 格式，含 476 份哈希文件、_metadata.json、CACHEDIR.TAG。`node "$T\inventory-checked.cjs" before $A $B` 退出 0。比对 `git status --porcelain --untracked-files=all --ignored -z` 与不跟随链接的清单。A/B 忽略项分别 52,237/51,804，各 35,080 个别名，真实文件 17,157/16,724。除上述依赖外，各 98 份构建和一份浏览器结果，缓存 497/84、对局日志 56/37，只有 A 含一份覆盖率。两树均 `missing 0`、`unexpected 0`。
4. 两处恢复后 `git status --porcelain --untracked-files=all` 均为空。从原件分别 `git worktree remove "$A"` 和 `git worktree remove "$B"`，两次 0。登记消失。各根目录只剩真实 node_modules，复核 `inventory-checked.cjs after` 各 354 个目录、675 个已核验的内部 Junction、0 份文件。两树整体移入系统回收站，再复查原件和索引。T 的清单按名、来源、类型、摘要逐项检查，`verified 1659 156`，无链接，整体回收。三条回收记录原位置均为 `C:\Users\10713\AppData\Local\Temp`，原路径消失。
5. 写前 RFCS.md 的 SHA-256 为 `94bcc1dcf607786fb2afa0c701e26f48d699a8f33aa6913fa2e7533d897411c8`，原报告 `d7a2299711fd74fda88b40fa42dfbc4d22e0f1c694ceed5f4f37bfaf78e9b2a3`。首次 `node -` 写后检查退出 1，报告前缀通过后，外部汇总脚本跨作用域访问 cur 失败。在检查段重新读取同两份字节，原断言复跑退出 0，复核 HEAD、索引、其余 745 份字节、原报告前缀、24 轮标题、29 项验收与索引差异。`git diff --check` 通过。仅两份未暂存评审记录，未提交、推送、合并或删除任务分支。
