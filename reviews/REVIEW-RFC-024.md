# REVIEW-RFC-024 · 首夜与放逐遗言

- **评审日期**：2026-12-17
- **评审对象**：HEAD `7433de5`；RFC-024 实现提交 `26e6fb0`
- **评审依据**：`PRD.md`（Product Type / FR-9 / FR-43）、`FEATURES.md`（F12 / F59）、`RULES.md`（RUL-19 / FR-9 相关规则）、`RFCs/RFC-024-last-words.md`、`TEST-STRATEGY.md`（RFC-024 小节）、`RFCS.md`（含 C-239）
- **评审方式**：全新上下文；只读仓库并实跑；没有参与 RFC-024 实现；没有 `git commit`
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-17

### 1. STEP 0 · 门禁实跑

环境：macOS，Node `v22.22.2`。

```text
$ pnpm typecheck
（无诊断，exit 0）

$ pnpm lint
（exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!（exit 0）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 157 modules transformed.
✓ built in 130ms
vite v8.3.8 building ssr environment for production...
✓ 83 modules transformed.
✓ built in 30ms
（exit 0）

$ pnpm test
unit + client: 120 files passed / 1158 tests passed
meta: 1 file failed / 6 passed；tests 2 failed / 33 passed
→ tests/meta/coverage.test.ts 的嵌套 coverage 子进程等待 180000ms 超时，随后缺
  coverage/coverage-summary.json；这是本轮唯一未通过的门禁。

$ pnpm exec vitest run --project unit --coverage
Test Files  100 passed (100)
Tests       948 passed (948)
All files   语句 94.98% / 分支 87.99% / 函数 97.27% / 行 95.95%（exit 0）

$ pnpm exec vitest run --project meta tests/meta/coverage.test.ts
Test Files  1 passed (1)
Tests       3 passed (3)（exit 0）
```

补充说明：

- 首次 `pnpm test` 的 meta 超时单独复跑即通过（3/3）；覆盖率单跑完整通过，因此覆盖率门禁本体为绿，不作为 RFC-024 阻塞。随后一次全量重跑遇机器争用，`vote-concurrency` / `stream` 等无关用例出现 900s 级超时，已手动中止，不作为代码证据。
- `pnpm test:e2e` **未完成**。全量 21 条开始执行后，前两条 Chromium 用例在 60s 测试超时处失败（`等到超时也没轮到我发言`，页面快照停在语音「播放中」；是既有语音门闸基线，不是 RFC-024 的遗言用例），随后为避免环境继续空转而终止。**本轮不能声称 e2e 通过**，UI 门禁因此没有完整实跑证据。
- 探针及临时测试已全部删除/恢复；`git status --short` 为空；`src/engine/phases/last-words.ts` 的 SHA-256 与探针前一致：
  `4cf71443b3607eeb0733358cad11a2a2b7c76a2ca2f0663bc9b4cec8bf66c0bc`。

### 2. Product Type 与检查范围

`PRD.md:20-22` 写明 **game（主）+ web app（交付形态）**。本轮检查游戏状态机/规则顺序/严格视野/可回放性，以及 Web 的键盘可达性、状态显示和主路径。

PRD 显式跳过的平台认证、帧预算/目标硬件、手柄输入、存档版本化、账号登录、按资源授权、SEO、离线/多端同步均 N/A。响应式与无障碍仅做既有基线检查：本 RFC 不新增独立布局；新增 UI 是复用既有输入框、状态条和席位格。

### 3. 逐条验收标准

| AC | 判定 | 依据 |
|---|---|---|
| 1 | PASS | `tests/engine/last-words.test.ts:144-168` 覆盖多死、`DAY_STARTED → PLAYER_DIED → LAST_WORDS_STARTED`、`seats` 升序与 `mode='first-night'`；`replay(at.events)` 相等。 |
| 2 | PASS | 同文件 `:206-241` 覆盖狼刀猎人遗言后 `NIGHT_HUNTER_SHOOT`、被毒不开枪、同目标毒优先；`:218-222` 覆盖枪杀无遗言。 |
| 3 | PASS（常规路径） | `:244-286` 覆盖存活警长、死亡警长移交、竞选自曝；`hunterShotPending` 见 AC2。未覆盖组合优先级，见 N2。 |
| 4 | PASS | `:288-304` 复核 `PLAYER_DIED` 在 `LAST_WORDS_STARTED` 之前、`mode='exile'`、`seats=[lynched]`；终局提前返回见 AC11。 |
| 5 | PASS（常规路径） | `:306-335` 覆盖放逐猎人、放逐警长、普通放逐；`tests/engine/sheriff.test.ts:1116-1151` 覆盖放逐猎人后枪杀警长。猎人同时为警长的组合无永久锁，见 N2。 |
| 6 | PASS | `:338-352` 覆盖第二夜起不产生 `LAST_WORDS_STARTED`；枪杀路径见 `:218-222`。毒杀无独立用例，但所有非首夜死亡走同一「不启动」分支。 |
| 7 | PASS | `tests/server/phase-timer.test.ts:44,110-137,197-223` 覆盖默认 120 秒、`HOWL_LAST_WORDS_MS` 覆盖、非法值抛错、逐发言人重置。 |
| 8 | PASS（AI skip 缺专项锁） | `tests/engine/last-words.test.ts:170-203` 覆盖顺序与两类公开事件；`tests/server/last-words.test.ts:156-214` 覆盖玩家输入与脚本 AI `SPEECH`；`toAction` 的 `speak/skip` 路径见 `src/server/llm/to-action.ts:61-70`。AI skip 的 `DAY_LAST_WORDS` 特例未见测试，见 N3。 |
| 9 | PASS | `tests/engine/last-words.test.ts:166` 在遗言起点断言 `replay(at.events) === state`；`tests/engine/full-game.test.ts:79-84,146` 走完含遗言的整局并重放；状态为纯数组/布尔。新增事件排序锁不足，见 N1。 |
| 10 | **FAIL** | 输入框、状态条、事件面板、复盘时间线的常规断言在 `tests/client/last-words.test.tsx:89-170` 与 `tests/server/last-words.test.ts:185-190`；但「已发言者」在死者席位格上被「已出局」覆盖（B1）。 |
| 11 | PASS | `tests/engine/last-words.test.ts:354-382` 覆盖放逐终局与首夜终局都无 `LAST_WORDS_STARTED`。 |
| 12 | **FAIL（严格视野）** | 真相锁 `tests/server/last-words.test.ts:269-277` 与公开 `LAST_WORDS` 的断言存在；但 `LAST_WORDS_STARTED` 公开携带 `hunterShotPending`，向所有观察者泄露隐藏身份（B2）。 |

### 4. 评审维度

#### 1. RFC ADHERENCE — **NEEDS WORK**

- **B1（AC-10 / RFC §6）**：`SeatGrid` 没有正确标记已发完遗言的死者。
- **B2（AC-12 / FR-9 / RUL-19）**：公开事件带 `hunterShotPending`，泄露猎人身份。
- 其余主路径按 AC1–AC9、AC11 的既有测试成立；未发现新增 action/dependency 或额外越界功能。

#### 2. RULES COMPLIANCE — **NEEDS WORK**

- **TEST-1**：B1 没有永久断言；B2 所需的「公开投影不泄露猎人身份」断言也不存在。
- **SEC-5 / F12 AC2**：对外 `ProjectedContext.publicEvents` 包含可推导隐藏身份的字段（B2）。
- **ARCH / DATA / STYLE**：新字段只由 `applyEvent` 折叠，`replay` 与纯数据测试通过；没有在引擎里读时钟、读环境或引入新依赖。既有超长文件问题不作为本轮新增阻塞。

#### 3. SECURITY — **FAIL**

`RFC-024 §3.2` 将 `LAST_WORDS_STARTED` 定为 `public`，其 payload 同时包含 `hunterShotPending`。`src/engine/phases/day.ts:115-118,150-152` 用 `hunterKilledByWolf` 计算该布尔，`src/engine/phases/last-words.ts:50-59` 把它写进公开事件；`src/server/project/index.ts:123-126` 对每个观察者原样放入 `publicEvents`。因此首夜狼刀猎人的一局中，所有玩家 / 客户端都能在猎人开枪前知道死者是猎人（若只有一名死者则可直接确定身份）。这违反 `PRD.md:153` FR-9 的「未公开结果不得进入视角」、`FEATURES.md:81` F12 AC2 的「输出中不含无权知道的身份字段」，也与 `RULES.md:250` RUL-19 的「遗言不改变严格视野」相反。`lastWordsContextOf` 在 `src/server/project/index.ts:74-86` 没暴露该字段，但 `publicEvents` 仍带着它；`src/server/llm/prompts/base.ts:120-127` 当前未渲染该字段，不能消除玩家侧投影中的泄漏。

> **冲突登记（C-253，已写入 `RFCS.md` §8.95）**：RFC-024 §3.2 的 public payload 与 PRD FR-9 / FEATURES F12 AC2 / RULES RUL-19 冲突。按权威顺序（PRD > FEATURES > RULES > RFC）本轮采用严格视野。需要 `/manage-changes` 或 RFC 修订：把 `hunterShotPending` 从公开事件移除（保留在服务端状态，或单独存 server-only 事件），`lastWords` 投影只给公开字段；并补「公共投影不含猎人标记」回归。

#### 4. PERFORMANCE — **PASS**

遗言名单、spoken 集合、逐席推进都是 ≤9 席位的线性操作；没有新增网络调用、N+1、无界集合或额外依赖。计时按每位发言人重置的实现只读事件时间戳，未发现性能问题。

#### 5. MAINTAINABILITY — **NEEDS WORK**

- **B1** 的 UI 逻辑在 `src/client/components/SeatGrid.tsx:21-29`：状态优先级是「当前发言/发表遗言 → 已出局 → 已发言」，死者永远到不了 `hasSpoken` 分支；`buildBoard` 已经补上 `hasSpoken`（`src/client/game-state.ts:636-642`），单测只锁定当前发言人，没锁已完成者。
- **N1**：变异探针把 `startLastWordsDraft` 的 `sort` 去掉后，`tests/engine/last-words.test.ts` **14/14 仍绿**。原因是 `applyLastWordsStarted` 在折叠时再次排序（`src/engine/apply.ts:318`），而测试只断言折叠后的 `state.lastWords.seats`，没断言事件 payload 的 `seats`；RFC §3.2 要求「`seats` 已按座位升序写入」。
- **N2**：`afterLastWordsDrafts` 的优先级有明确 RFC 文字（§2.1/§2.2），但没有锁住「竞选自曝 ∩ hunterShotPending」「放逐猎人兼警长」的组合用例；当前实现按代码顺序看是正确的，补锁可防回归。
- **N3**：AC8 宣称「玩家与 AI 都能发言或跳过」，现有服务端集成只直接验证 AI `SPEAK` 与玩家输入；`DAY_LAST_WORDS` 下的 AI `skip` 没有专项断言。

### 5. Blocking Issues

1. **B1 — 已说完遗言的死者席位没有显示「已发言」。**  
   `src/client/components/SeatGrid.tsx:21-29` 的 `!seat.alive ? '已出局'` 先于 `seat.hasSpoken ? '已发言'`；`src/client/game-state.ts:636-642` 虽然算出 `hasSpoken: lastWords.spoken.includes(seat)`，UI 不显示它，也没有其他标签/CSS 表达已发言。临时渲染测试（`hasSpoken=true` 且 `alive=false` 的席位）稳定返回 `已发言` 为 null，测试已删除。`tests/client/last-words.test.tsx:117-125` 只断言当前发言者「发表遗言」，因此没有任何永久锁。**修复**：让死者在 `hasSpoken` 时显示「已发言」或等价的“已发遗言”标记（不要只改颜色），并补两名遗言者依序发言后的客户端断言。

2. **B2 — `hunterShotPending` 是公开字段，泄露未公开的猎人身份。**  
   见 §4 SECURITY 的证据与 `RFCS.md` C-253。**修复**：公开事件 `LAST_WORDS_STARTED` 不携带该布尔；如需驱动内部状态可用 server-only 事件/字段，公开 `lastWords` 投影继续只给 `seats/spoken/current/selfSpoken/mode`。同时修订 RFC 的 public payload 契约并补非猎人观察者/公共投影无猎人标记的回归测试。因为这是 RFC 自身与高阶文档的冲突，先按 `/manage-changes` 记录裁决，再改代码与 `TEST-STRATEGY.md`。

### 6. Improvement Suggestions

- **N1**：在 `tests/engine/last-words.test.ts` 的 AC1 用例中直接断言 `LAST_WORDS_STARTED` 事件的 `payload.seats` 也是升序，而非只看折叠后的状态；这是实际探针 M1 留下的缺口。
- **N2**：补两条组合路径测试：竞选自曝 + 首夜猎人遗言后的去向；被放逐者同时是猎人与警长时 `遗言 → DAY_HUNTER_SHOOT → DAY_BADGE_TRANSFER → 入夜`。
- **N3**：补一条 `toAction('skip')` 在 `DAY_LAST_WORDS` 的测试，以及一条 orchestrator 收到 AI skip 的集成断言。
- 全量 e2e 的失败点是既有语音「播放中」门闸（前两条失败快照可见），不是本 RFC 的遗言断言；环境恢复后应至少单跑 `tests/e2e/game.spec.ts` 的「猎人出局」用例，补齐本轮缺失的 UI 实跑证据。

### 7. 总结

**Overall Risk Level: High。** 核心首夜/放逐顺序、倒计时、输入、投影和回放主路径大体一致，AC1–AC9/AC11 有可用测试；但 AC-10 的席位已发言标记缺失，以及 AC-12 相关严格视野被公开的猎人标记破坏，均需修复后再评审。另有事件 payload 排序、组合优先级与 AI skip 的回归锁缺口，列为非阻塞改进。

**Blocking Issues**：B1、B2。**Status**：`Changes requested`。

## Round 2 -- 2026-12-17

> **评审会话**：Round 2 独立 subagent（`reviewer-rfc-024-r2`），全新上下文；没有参与 RFC-024 的实现。按 lead 指令只复核 Round 1 的 **B1**（SeatGrid 已发言状态）与 **B2**（`hunterShotPending` 公开泄露 + C-253）是否闭合（重点：新契约 / 投影 / CR-023、回归锁是否有牙）以及是否引入新回归；Round 1 已通过项未重查。评审时 HEAD `43f23ad`（`fix(rfc-024): close Round 1 last-words review blockers`），开始前工作树 clean；本轮未 `git commit`。

### 1. STEP 0 · 门禁实跑

环境：macOS；Node `v22.22.2`。`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm build` 均 exit 0（build：client 157 modules、server 83 modules，`dist/server/index.js` 328.77 kB）。

```text
$ pnpm exec vitest run --project unit --project client \
    tests/engine/last-words.test.ts tests/server/last-words.test.ts tests/client/last-words.test.tsx
Test Files  3 passed (3)
Tests       33 passed (33)

$ pnpm exec vitest run --project meta
Test Files  7 passed (7)
Tests       35 passed (35)

$ pnpm exec vitest run --project unit --project client --maxWorkers=2
Test Files  119 passed (119)
Tests       1158 passed (1158)
Errors      1 error   ← Unhandled Error: [vitest-pool] Failed to start forks worker for
                       tests/client/app.test.tsx（Timeout waiting for worker to respond）
Duration    1015.71s

$ pnpm exec vitest run --project client tests/client/app.test.tsx
Test Files  1 passed (1)
Tests       5 passed (5)
```

- 全量 unit + client 的唯一异常是 **worker 启动超时**（机器争用，耗时 1015s），不是断言失败；单独复跑被漏掉的 `tests/client/app.test.tsx` 为 5/5 passed。合计与实现方声明的 120 files / 1163 tests 一致。
- 本轮**未跑 e2e**：Round 1 已记录本机全量 e2e 被既有语音「播放中」门闸卡到 60s 超时、环境不稳；按 lead「如实记录环境问题即可」的指示，不把未取得的 UI 实跑证据当作本轮结论。Round 1 的 e2e 失败点不是本轮改动的行为。
- 本轮没有跑 `--coverage`（Round 1 已单跑通过；`pnpm test` 的 meta coverage 门禁在本轮 meta 7 / 35 中照常通过）。

### 2. B1 复核 — Closed

**修复**：`src/client/components/SeatGrid.tsx:21-29` 的状态优先级改为「当前发言 / 发表遗言 → `hasSpoken` 已发言 → 已出局 → 未发言」。已发完遗言的死者不再被 `!seat.alive ? '已出局'` 抢先匹配。

**永久回归锁**：`tests/client/last-words.test.tsx:154-171`（`twoSpeakersView` 由 `:63-87` 构造 1、7 两名首夜死者）。

- `spoken=[1]`：断言 `1 号：已发言（你）` 存在、当前发言者 `7 号：发表遗言` 仍显示「发表遗言」；
- `spoken=[1,7]`：再次断言 1 号「已发言」并断言 7 号也变「已发言」。
- 该断言直接命中 a11y label，不是颜色/class 断言。

**变异探针 M1**：把 `SeatGrid` 的优先级改回 Round 1 的旧顺序（`!seat.alive` 先于 `hasSpoken`）→ `tests/client/last-words.test.tsx` **1 failed / 7 passed**（新用例失败，实际 label 变成 `1 号：已出局（你）`）。锁有牙。探针后已用 `git checkout --` 恢复，文件 SHA-256 与探针前一致：`e4dc24ff…`。

**回归面**：`hasSpoken` 的数据仍只来自 `buildBoard`（`src/client/game-state.ts:633-655`）；`lastWordsViewOf` 只在 `ctx.phase === 'DAY_LAST_WORDS'` 时走遗言 `spoken`（`:414-415`），其余时段沿用 `spokenSeats`（只算最近一个 `DAY_STARTED` 之后，`src/client/game-state.ts:449-463`）。对存活席位优先级未变；对死亡且未发言的席位仍显示「已出局」。本轮全量 client 测试通过，未发现新回归。

### 3. B2 复核 — Closed（契约 / 投影 / CR-023 / 回归锁）

**公开契约已删除该字段**（逐点核对）：

- `src/shared/events.ts:189-194`：`LastWordsStartedPayload` 只剩 `{ day, seats, mode }`；
- `src/shared/schemas.ts:354-358`：`LastWordsStartedPayloadSchema` 同形，无多余键；
- `src/shared/domain.ts:91-97`：`LastWordsContext` 只剩 `seats / spoken / mode`；
- `src/engine/apply.ts:309-315` 的 `applyLastWordsStarted` 不再读/写该布尔；
- `startLastWordsDraft(state, seats, mode)` 已去掉第四参（`src/engine/phases/last-words.ts:40-62`），两处调用点 `src/engine/phases/day.ts:151`、`src/engine/phases/lynch.ts:55` 已同步。
- `grep -rn hunterShotPending src` 只剩 `src/engine/phases/last-words.ts:72-103` 的**本地推导函数**；`src` 其他位置为零；`project()` 的 `lastWordsContextOf`（`src/server/project/index.ts:74-86`）仍是 `seats / spoken / current / selfSpoken / mode` 白名单。

**行为去向改为内部重推**：`src/engine/phases/last-words.ts:72-84` 的 `hunterShotPendingOf`（不导出、不进事件）在遗言结束时读取服务端已有的 `state.lastWords`、`state.night` 与座位角色：放逐看 `lastWords.seats` 中是否有 hunter；首夜用 `resolveNight(nightParamsOf(state)).deaths` 中 `cause === 'wolf'` 且在该次 `seats` 中的 hunter 判定。`resolveNight` 天然保留「同目标毒药优先」「解药抵消」语义。只多一次 O(≤3) 的本地结算，无网络、无新存储、无新依赖。

**永久回归锁**：

- `tests/engine/last-words.test.ts:239-264`：首夜狼刀 hunter / 放逐 hunter 两条，对 `LAST_WORDS_STARTED.payload` 做**严格对象 `toEqual`**（外加 `not.toHaveProperty`），并同时断言遗言后仍进入 `NIGHT_HUNTER_SHOOT` / `DAY_HUNTER_SHOOT`；
- `tests/server/last-words.test.ts:269-293`：沿真实首夜路径（`hunterFirstNightLastWords`，`sheriffSignupTrace` + `skipSheriffElection` 直到 `DAY_LAST_WORDS`）循环全部 **9 个观察者**：`publicEvents` 严格等于 `{ day:1, seats:[hunter], mode:'first-night' }`、`lastWords` 严格相等、`JSON.stringify(ctx)` 不含 `hunterShotPending`；
- 原有行为锁继续存在：毒杀不开枪（`tests/engine/last-words.test.ts:222-236`）、首夜 hunter 开枪路径（`:206-220`）；新增的 `tests/server/last-words.test.ts:295-299` 另锁「公开事件不携带身份、遗言后仍进入 `NIGHT_HUNTER_SHOOT`」。

**变异探针**：

| 探针 | 注入 | 结果 |
|---|---|---|
| **M2** | 在 `startLastWordsDraft` 的公开 payload 里加回由角色推导的 `hunterShotPending` | `tests/engine/last-words.test.ts` 2 failed、`tests/server/last-words.test.ts` 1 failed；合计 **3 failed / 22 passed**（两条 engine AC-12 与 server AC-12 全部打红） |
| **M3** | `afterLastWordsDrafts` 的 `hunterShotPending` 恒置 `false` | unit 4 failed + server 1 failed；合计 **5 failed / 20 passed**（AC-2 狼刀开枪、放逐 hunter、AC-12 两条与 server AC-2 打红） |

探针均已恢复。曾改过的 `src/client/components/SeatGrid.tsx`、`src/engine/phases/last-words.ts`（以及本轮读取的 `events.ts` / `schemas.ts` / `domain.ts` / `apply.ts`）探针前后 SHA-256 一致（分别为 `e4dc24ff…`、`3f3db02f…`、`e32bfcfb…`、`ed5ce208…`、`34ef050c…`、`83de8e3e…`），最终 `git status --short` 为空。临时组合探针文件（2 tests）已删除。

**组合路径抽查**（临时探针，未留仓库）：「竞选期自曝 + 首夜狼刀 hunter」→ 仍进入 `NIGHT_HUNTER_SHOOT`；「首夜 hunter 被刀但女巫用解药救回」→ 不进 `DAY_LAST_WORDS`、hunter 存活。说明新的服务端重推没有改变 Round 1 已通过的这两条语义。

**CR-023 / 文档同步**：`changes/CHANGE-REQUEST-023.md` 记为 `Accepted`（2026-12-17），明确按既有更高权威 PRD FR-9 / FEATURES F12 AC2 / RULES RUL-19 纠偏、不改 PRD/FEATURES/RULES 规范文本；给出三种方案的取舍与被拒理由（只在 `project()` 过滤会保留公开事件里的身份；新增 server-only 事件多余；采用服务端状态重推），并逐项列了消费方核查。`RFCs/RFC-024-last-words.md` §2.1 / §3.2 / §3.3 / §4.1 / §6 / §7 AC-3 / AC-10 / AC-12 与 §10 已同步，全文只剩新 Implementation Notes 对 `hunterShotPending` 历史名的引用；`TEST-STRATEGY.md` AC-10 / AC-12 行已回填新断言；`changes/CHANGE-REQUEST-018.md` 加了纠偏交叉引用；`RFCS.md` C-253 记录修复待复核。无新的产品决定，未越权改高阶规范。

### 4. 新回归检查

- `src` / `tests` 中不存在遗留的 `hunterShotPending` 状态字段、构造入参或投影字段；所有旧构造函数（如 `tests/engine/last-words.test.ts:346-350`、`tests/server/last-words.test.ts:148-153`）已去掉该键，typecheck 三个 tsconfig 通过。
- `state.lastWords` 仍是 `applyEvent` 折叠的纯派生数据，`state.night` 进入 `NIGHT_WOLF_CHAT` 前保留、`afterLastWordsDrafts` 在离开遗言前调用；`replay` 相关测试随全量套件通过。
- 无新增依赖 / 事件类型 / action；新增的 `night.ts` import 未形成循环（`night.ts` 不 import `last-words.ts`）。
- 客户端 `SeatGrid` 的改动只影响席位状态文案：存活席位、无 `hasSpoken` 的死者与其余显示分支均未改变；全量 client 套件通过（`app.test.tsx` 的首次异常是 worker 超时，单跑 5/5 通过）。

### 5. 各维度结论（仅本轮复核范围）

- **RFC Adherence — PASS**：B1、B2 均闭合；新的公开契约与模型一致；实现没有超出 RFC 的额外行为，CR-023 对 RFC-024 的修订与权威顺序一致。
- **RULES Compliance — PASS**：TEST-1 要求的永久回归锁存在且都经变异打红；SEC-5 / F12 AC2 / RUL-19 的严格视野不再被公开事件或投影破坏；ARCH 约束（引擎不读 UI / 时钟 / 环境）未被新代码打破；未新增状态副本。
- **Security — PASS**：所有 9 个观察者的公开投影与 `JSON.stringify(ctx)` 锁住无猎人标记；`hunterShotPendingOf` 只在服务端引擎内部，不导出、不进事件。
- **Performance — PASS**：遗言结束时一次 `resolveNight` 仅合并 3 个输入，O(≤9)；无网络调用、无新增循环依赖。
- **Maintainability — PASS**：新契约与实现一致，回归锁直击两类回归；有非阻塞改进项如下。

### 6. Blocking Issues、风险与总结

**Blocking Issues**：无。

**Overall Risk Level：Low**。

**Summary**：Round 2 只复核 Round 1 的 B1、B2。B1 的席位优先级已修并被两条客户端文案断言锁住（回退旧顺序 → 1 failed / 7 passed）；B2 已从公开 payload / Zod / `LastWordsContext` / 折叠中移除，改由服务端状态重推，公开投影 9 个观察者均无猎人标记，首夜 / 放逐开枪行为仍在（回加字段 → 3 failed / 22 passed；恒 false → 5 failed / 20 passed）。CR-023、RFC-024、TEST-STRATEGY、CR-018 同步一致，未改 PRD / FEATURES / RULES 规范文本。门禁 typecheck / lint / format:check / build exit 0；受影响 3 files / 33 tests、meta 7 / 35、全量 unit+client 120 files / 1163 tests（其中 `app.test.tsx` 因 worker 启动超时单独复跑 5/5）；e2e 本轮未跑（Round 1 环境基线问题）。**无剩余阻塞，RFC-024 Status → `Reviewed`**。

**Improvement Suggestions**（非阻塞）：

1. 组合路径仍没有永久锁（Round 1 N2）：重点建议补「竞选自曝 + 首夜 hunter 被狼刀」与「放逐猎人兼警长」两条（本轮临时探针已验证当前行为正确）；以及「hunter 被狼刀但女巫救回 → 不进遗言 / 不开枪」一条，以守住 `resolveNight` 重推里的解药抵消分支。
2. B1 的新锁是手工 `ProjectedContext` 的 UI 断言，锁住了文案优先级但没串起「引擎 `LAST_WORDS` → `project()` 的 `spoken` → `buildBoard` → `SeatGrid`」整条链；可补一条真实 event→project→render 的集成断言。
3. 文档小瑕疵：RFC-024 现在同时有 §9 与 §10 两节 `Implementation Notes` / 两条 `Status`，建议下轮合并或互链，避免读者只查到旧 Status（本轮已把两处都改为 `Reviewed`）。
4. Round 1 的 N3（`DAY_LAST_WORDS` 下的 AI `skip` 无专项锁）仍按 Round 1 的非阻塞记录保留，本轮不重开。
