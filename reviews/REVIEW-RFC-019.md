# REVIEW-RFC-019 · 狼队自由投票与确认

- **评审日期**：2026-12-16
- **评审对象**：HEAD `1cceccc`；RFC-019 提交 `0ac3468` 及后续修复 `46180bc`、`c6a6624`、`f614388`、`1acd4e3`、`b7f9b0b`、`9b6fa1d`
- **评审依据**：`PRD.md`、`FEATURES.md`、`RULES.md`、`RFCs/RFC-019-free-wolf-vote.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-013.md`
- **评审方式**：全新上下文；只读仓库并实跑；未把实现者的 Implementation Notes 当作证据；没有 `git commit`
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-16

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；开始及所有探针恢复后 `git status --porcelain` 为空。源码探针的修改全部从 `/tmp/howl-rfc019-review/` 的文件备份恢复，修改前后 SHA-256 一致；临时测试文件已删除。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
> eslint .
（无诊断，exit 0）

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
（exit 0）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 155 modules transformed.
✓ built in 132ms
vite v8.3.8 building ssr environment for production...
✓ 81 modules transformed.
✓ built in 30ms
（exit 0）

$ pnpm exec vitest run --project unit --coverage
 Test Files  98 passed (98)
      Tests  889 passed (889)
All files | 94.85 | 87.75 | 97.22 | 95.91
（行 95.91 ≥ 90；分支 87.75 ≥ 85；exit 0）

$ pnpm test
 Test Files  118 passed (118)
      Tests  1089 passed (1089)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（复跑 exit 0）

$ pnpm test:e2e
Running 20 tests using 1 worker
 ...
  20 passed (4.5m)
（Chromium 18 + Firefox 2，exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
（exit 0）
```

说明：第一次 `pnpm test` 的主 unit/client 套件是 118 files / 1089 tests 全绿，但 meta 的
`tests/meta/coverage.test.ts` 子进程跑 unit 时遇到既有 `tests/server/turn-gate.test.ts:78`
的 1ms 计时抖动（`expected 1 to be less than or equal to 0`），导致同次 meta 2 failed；
随后单独跑覆盖率与全量 `pnpm test` 均全绿。该测试与 RFC-019 无关，本评审不据此判 RFC-019
失败，但记录该瞬态。

### 2. Product Type 与检查范围

`PRD.md:20-22` 写明 **game（主）+ web app（交付形态）**。本轮按游戏核心循环、状态可追溯性、
回合计时、严格视野、无障碍与浏览器主路径检查；平台认证、帧预算、手柄、存档、账号、按资源
授权、SEO、离线与多端同步按 PRD 的显式跳过表 N/A。移动端另有专项测试，不作为独立移动
应用检查。

### 3. 逐条验收标准：哪个测试会红？

| AC | 判定 | 行为与“会红”证据 |
|---|---|---|
| 1 未确认的选择对其他狼可见且可改 | **PASS** | `tests/engine/wolf-vote.test.ts:207-233` 断言连续两次未确认选票覆盖到新目标且不结算；`tests/server/wolf-vote-visibility.test.ts:22-42` 把 `WOLF_VOTE_CAST` 标为 wolves 并断言非狼 `isVisibleTo=false`。同文件 `:34-42` 的 `project(..., events: [])` 断言是空转，但直接可见性断言仍有效。 |
| 2 确认后不能改；其他狼看到已确认 | **PARTIAL** | 锁定有牙：M6 去掉 `WOLF_VOTE_LOCKED` 检查后 `tests/engine/wolf-vote.test.ts` 2 failed / 10 passed。`tests/client/shoot.test.tsx:678-721` 只验证自己已确认时按钮消失；**没有断言其他狼看到「已确认投 M 号」，也没有锁 `WOLF_VOTE_CONFIRMED` 的可见性**。M2 把它改成 `public` 后全套 unit 仍 98/889 绿。 |
| 3 只统计确认票；全员确认立即结算 | **FAIL** | `全员确认→结算` 有基本覆盖（`wolf-vote.test.ts:207-258,260-294`）。但号称“只统计确认票”的用例 `tests/engine/wolf-vote.test.ts:260-294` 中 b、c 两次 `WOLF_VOTE` **都没写 `confirmed: false`**；按 `src/engine/phases/night.ts:341-342` 会走省略=true，因此这两张本来就是确认票，没有“未确认不得计票”的断言。M1 把 tally 改成计入未确认票后全套 unit 仍 98/889 绿。 |
| 4 到点有选择自动确认，无选择弃权 | **FAIL** | 无选择超时弃权有 `tests/server/wolf-chat-room.test.ts:76-86`；有选择自动确认**没有任何测试**（M3 把 `own !== undefined` 分支删掉，全套 unit 98/889 仍绿），且真实路径有行为 bug（B1）：选票在等待开始后写入时，超时读到旧 `ctx`，把 2 号选择覆盖成 `abstain`。 |
| 5 重投不能弃权，只投并列者 | **PASS（AC 字面）** | `tests/engine/wolf-vote.test.ts:67-127` 断言非并列者/弃权被拒、僵持取最小并列者；`tests/server/wolf-vote-visibility.test.ts:57-70` 断言投影候选只剩并列者。RFC §2.1 另写的“继承选择”没有实现，见 B5。 |
| 6 玩家在投票阶段可自由选择/确认，不必等别人 | **FAIL（回归锁）** | 规划的 `tests/server/orchestrator.test.ts`「玩家确认后不再被询问」（`TEST-STRATEGY.md:555`）**不存在**。`tests/client/shoot.test.tsx:678-721` 只调 `NightAction` 的裸回调，不验证 App 提交载荷；把 `App.tsx:820` 的 `confirmed: true` 改成 `false` 后 client 20 files / 200 tests 全绿（M4）。`:297-331` 的“没轮到自己也能先选”只断言按钮存在、从未点击；该 `pending:null, wolfVoteOpen:true` 视图下一旦点击，`App.tsx:825-833` 会发 `SEER_CHECK` 而不是 `WOLF_VOTE`。我另写临时集成探针确认“等待中输入一直不返回、玩家原子确认”确实会继续到 `DAY_SPEECH` 并有 `WOLF_VOTE_REVEALED`，所以目前是**行为存在但没有正式回归锁**。 |
| 7 脚本狼：发言 + 5 秒准备 + 随机选择 + 确认 | **FAIL** | `scriptedAgent` 会发言并投票（省略 confirmed 默认 true）；但 `src/server/game-loop.ts:77` 把脚本局 `wolfReadyMs` 设为 `0`，`src/client/App.tsx:774` 把 `readyAfterSeconds` 设为 `0`，与 RULES RUL-14 的 5 秒及 RFC-019 AC7 的 5 秒冲突（后来只有 RFC-018 §8.2 的 0 秒注记，见 C-248/B7）。 |
| 8 真实模型按讨论结论投票；重复结论不刷屏 | **FAIL（重复保护）** | `tests/server/wolf-chat-room.test.ts:90-140` 只证明 reconsider 后投影能看到玩家新消息（M7 禁用 reconsider 后 1 failed / 888 passed）；没有断言 AI 真的回应、重复结论不发言或每夜 3 条上限。M5 完全删掉 `lastSpeech` 相等检查后 unit 98/889 仍绿。并且 `orchestrator.ts:1573` 的 `&& author !== playerSeat` 让达到 3 条后仍能因玩家每条新消息继续发；开场 `chatFromAi` 也未计入 `aiMessages`，所以 Implementation Notes 的“每个 AI 每夜最多 3 条”不成立。 |

### 4. 行为探针与变异探针

**P-TIMEOUT（临时集成测试，1 failed）**：seed 3、玩家 1 号为狼；等编排层进入玩家
`playerAction` 的等待后，注入
`WOLF_VOTE { seat: 1, target: 2, confirmed: false }`，再让输入返回 timeout。实际事件流中
玩家先有 `{ seat: 1, target: 2, confirmed: false }`，随后被写成
`{ seat: 1, target: 'abstain', confirmed: true }`；测试在“不应出现 abstain”处失败。
这条路径对应“看着 2 号未确认，倒计时到却弃权”，直接违反 AC4 / RUL-15。临时测试已删除。

**P-CONFIRM（临时集成测试，1 passed）**：同一开局，在 `read()` 还没返回时把
`WOLF_VOTE { seat: 1, target: 2, confirmed: true }` 原子写入 registry；即使 `read()` 永不
resolve，`stale` 轮询也能返回，之后到达 `DAY_SPEECH` 并出现 `WOLF_VOTE_REVEALED`。玩家确认
路径本身能立刻推进，但没有正式测试。

| 探针 | 注入（已断言目标串只出现一次） | 定向命令 | 结果 | 说明 |
|---|---|---|---|---|
| M1 | `night.ts` tally 的 `if (vote.confirmed === false) continue;` → `if (false) continue;` | `vitest --project unit` | **98 files / 889 tests 全绿** | AC3 的“只算确认票”无回归锁 |
| M2 | `WOLF_VOTE_CONFIRMED` 的 `visibleTo: 'wolves'` → `'public'` | `vitest --project unit` | **98 files / 889 tests 全绿** | 确认事件可见性无回归锁 |
| M3 | 超时分支 `if (own !== undefined)` → `if (false)` | `vitest --project unit` | **98 files / 889 tests 全绿** | AC4 自动确认无任何测试 |
| M4 | `App.tsx:820` 的 `confirmed: true` → `confirmed: false` | `vitest --project client` | **20 files / 200 tests 全绿** | App 的玩家确认提交无回归锁 |
| M5 | `orchestrator.ts:1596` 删除 `|| text === lastSpeech[seat]` | `vitest --project unit` | **98 files / 889 tests 全绿** | AC8 的重复结论抑制无回归锁 |
| M6 | `night.ts:327` 的已确认锁定判断 → `if (false)` | `vitest --project unit tests/engine/wolf-vote.test.ts` | **2 failed / 10 passed** | 正向：确认后锁定的测试有牙 |
| M7 | `orchestrator.ts:1613` 的 `for (...) await reconsider(...)` → 不调用 | `vitest --project unit` | **1 failed / 888 passed** | 正向：AI 重投影上下文测试有牙；不证明会回应/不刷屏 |

所有探针后 `src/engine/phases/night.ts`、`src/server/orchestrator.ts`、`src/client/App.tsx`
的 SHA-256 与探针前一致，`git status --porcelain` 为空；临时测试文件已删除。

### 5. 评审维度

#### 5.1 RFC Adherence — **FAIL**

- **B1（阻塞，AC4 / RUL-15）** `src/server/orchestrator.ts:1078-1145,1180-1212`：
  `playerAction` 持有进入等待前的 `ctx`；玩家在等待开始后通过路由选目标，`routes/games.ts:548-550`
  不唤醒该等待（有意不为 WOLF_VOTE 调 `channels.submit`），超时仍扫描旧 `ctx.privateEvents`，
  找不到刚写进状态的选择，走 `fallback='abstain'` 并提交 `confirmed:true`，覆盖玩家的当前选择。
  这不仅是测试缺口，是正常玩家“选 2 号→等倒计时→自动确认”路径的实际错误。修法：在
  timeout/skip 分支先重读最新 `GameRecord`/`GameState`，以 `state.wolfVotes`（本席未确认票）
  为准提交 `WOLF_VOTE_CONFIRM`；补“从 read 开始后才写入未确认票，超时后转 confirmed”的
  集成测试，以及重投同路径。
- **B2（阻塞，AC3）** `tests/engine/wolf-vote.test.ts:260-294` 名为“只统计确认票”，实际
  b、c 省略 `confirmed`，被 `night.ts:341-342` 当成 true；M1 证明“把未确认也计入”全套 unit
  仍绿。请把 b（或 c）改成 `confirmed:false`，让未确认票如果被计入就会改写票数/胜者，并断言
  不产生 `WOLF_KILL_CHOSEN`，再确认后结算。
- **B3（阻塞，AC2/AC6 回归锁）** 规划测试 `TEST-STRATEGY.md:555`「玩家确认后不再被询问」
  不存在；`tests/client/shoot.test.tsx:678-721` 的组件测试只验证回调，不验证 App 发出的动作；
  M4 让确认变成未确认仍 200/200 绿。`tests/client/shoot.test.tsx:297-331` 的“没轮到自己也能
  先选”不点击，且该视图点击后会因 `App.tsx:825-833` 走 `SEER_CHECK`（App 自己在 `:762-767`
  却把它渲染成狼人投票）；请改为按 `ctx.wolfVoteOpen` 选 `WOLF_VOTE`，并补 App 级“选目标→改
  目标→确认→载荷 confirmed:true→不再被询问”的测试。当前原子确认路径经 P-CONFIRM 可走通。
- **B4（阻塞，AC8）** `src/server/orchestrator.ts:1564-1599`：只比较 trim 后文本相等；
  `aiMessages` 没算开场消息；`:1573` 在作者是玩家时绕过 3 条上限，所以
  “每个 AI 每夜最多 3 条”不成立。M5 删掉重复检查仍全绿。请把开场计入、给上限定义明确
  口径（若允许玩家唤起额外发言须写进 Implementation Notes/规则，并先 `manage-changes`），
  用固定 `decide` 返回同文/不同写法/超过 3 条的用例锁住“不重复、不超限”。
- **B5（阻塞，RFC §2.1 设计）** RFC §2.1 写「重投：仍不能弃权；继承选择（未确认可改）」。
  `src/engine/apply.ts:84-91` 在 `WOLF_VOTE_REVEALED` 的 tied 分支把 `wolfVotes` 清成 `[]`，
  没有把上轮选择作为未确认票继承，也没有记录该偏离。请补继承（仅保留并列者的上轮选择、
  confirmed:false，可改）并加引擎测试，或走 `/manage-changes` 记录让步。建议保留时确保
  不再计票，只有本席确认后才进入 `allWolvesConfirmed`。
- **B6（阻塞，硬规则 2）** RFC-019 声明 `Depends on: RFC-017, RFC-018`（`RFCs/RFC-019...:4`），
  `RFCS.md:97` 同；但 `RFCs/RFC-017` 在 `RFCS.md:58` 是 **Spec changed**，不是
  Implemented / Reviewed。虽然 Spec changed 正是 CR-013/RFC-019 引入的，硬规则 2 仍规定
  Spec changed 不算；`RFCS.md` 的 Open conflicts 也没有 RFC-019 的例外登记。需复核/确认
  RFC-017 的这次规格变更，或由用户明确豁免并登记，否则 RFC-019 不能进入 `Reviewed`。
- **B7（阻塞，冲突 C-248）** `RULES.md:255` RUL-14 与 RFC-019 AC7 要求脚本替身 5 秒后可准备，
  但 `RFCs/RFC-018-wolf-night-chat-room.md:120-123`（8.2，2026-11-23）后来写成“立即准备”，
  代码 `src/server/game-loop.ts:77`、`src/client/App.tsx:774` 用 0 秒。按权威顺序
  RULES > RFC，现实现不满足 RUL-14；请 `/manage-changes` 裁决，若接受 0 秒则同步 RUL-14、
  RFC-019 AC7（以及测试），否则改回 5 秒。未经该流程不能静默以 RFC-018 的注记覆盖 RULES。

#### 5.2 RULES Compliance — **FAIL**

除 B1（RUL-15）、B6（硬规则 2）、B7（RUL-14）外：`ARCH-1` 引擎未引入 UI/网络依赖，现有
dependency-direction / no-network 检查通过；RUL-13 的平票/并列者/最小席位逻辑与回归仍在；
RUL-17 的默认 20 秒虽取代 10 秒，但 `NightAction.tsx:172` 仍硬编码
`Math.max(0, 10 - elapsed)`、完全不用传入的 `currentRemaining`（见 N1）。测试门禁
`TEST-1/TEST-2` 当前通过（覆盖率行 95.91 / 分支 87.75），但 AC 级回归锁有 B2–B5 的缺口。

#### 5.3 Security — **NEEDS WORK**

当前 `WOLF_VOTE_CAST` 与 `WOLF_VOTE_CONFIRMED` 都是 `visibleTo:'wolves'`，未发现当前实际泄漏；
非狼视角不出现 `wolfVoteOpen`/`wolfCandidates`（`project/index.ts:192-198` 仅存活狼给）。但
`tests/server/wolf-vote-visibility.test.ts:34-42` 的 `project` 断言用 `events: []`，是空断言；
`WOLF_VOTE_CONFIRMED` 没有任何可见性测试，M2 改成 public 全套 unit 仍绿，安全不变量没有回归锁。
请用 step 产出的真实 cast/confirm 事件对狼/民/已死观察者做投影矩阵，并断言已确认状态只在狼的
privateEvents 中出现。

#### 5.4 Performance — **PASS**

未发现 N+1 数据库或无限数据读取；`prefetchVotes` 对 AI 并发、提交串行；客户端 150ms 轮询
和 100ms stale 询问是固定频率，规模为单局小席位。若后续提高默认 `wolfVoteDelayMs`，分段
50ms 会多读几次存储，但当前默认 0。此检查不构成阻塞。

#### 5.5 Maintainability — **NEEDS WORK**

- `TEST-STRATEGY.md:552-556` 仍把 AC4 标 `partial`（自动确认那条实际没有锁）、AC6 的
  App 两步选择/确认和 AC8“并回应”标 `existing`，事实不成立；`tests/client/shoot.test.tsx:297-331`
  的测试名与点击行为不一致，测试本身不能证明它声称的 AC。
- `RFC-019 §4` 的验证数字 804 / 16 / 3 是历史基线，与本次 1089 + 35 / 20 不符；
  §4.6/AC 中的 10 秒被后来 RUL-17 的 20 秒取代，文档没有标注。属非阻塞漂移，但下轮请同步。
- `NightAction` 的 `waiting` / `hasVoted` 已不再使用（只留在类型和 App 的传参，未解构），
  `WOLF_VOTE_CONFIRM` 动作在正常 UI 路径也不再发出（客户端改为带 confirmed 的 WOLF_VOTE）；
  保留兼容可以，但应把契约与注释讲清。
- `tests/e2e/helpers.ts:51-70` 的 `target` 正则 `/^(刀|...|选) \d+ 号$/` 先匹配了“选 N 号”，
  后面的专门 wolfVote 分支永远走不到；虽然另处还有 confirm 点击让 e2e 通过，建议删掉
  重排或统一这段 helper。

### 6. Blocking Issues

1. **B1**：超时自动确认用等输入前的旧 `ctx`，玩家刚选的未确认目标被丢弃并改成弃权（AC4 / RUL-15；P-TIMEOUT）。
2. **B2**：`tests/engine/wolf-vote.test.ts:260-294` 的“只统计确认票”用例实际没有未确认票；M1 全绿（AC3）。
3. **B3**：AC6 / AC2 缺少有效回归锁，规划的 orchestrator 测试不存在；App 确认改成未确认后全套 client 仍绿（M4），`pending:null + wolfVoteOpen` 点击会发 `SEER_CHECK`。
4. **B4**：AC8 重复结论抑制无测试（M5 全绿），且“每 AI 每夜最多 3 条”被 `author !== playerSeat` 绕过、开场消息未计入。
5. **B5**：重投没有继承上轮未确认选择，`apply.ts:84-91` 直接清空 `wolfVotes`；未记录偏离。
6. **B6**：前置 RFC-017 是 `Spec changed`，硬规则 2 不允许直接 `Reviewed`，且没有已登记例外。
7. **B7 / C-248**：脚本局准备时间 0 秒 vs RULES RUL-14 / RFC-019 AC7 的 5 秒，需 `/manage-changes` 或代码回退。

### 7. Improvement Suggestions（非阻塞）

- **N1**：`src/client/components/NightAction.tsx:172` 的狼票倒计时硬编码 10 秒，没用已传入的
  `currentRemaining`；RUL-17 的默认已是 20 秒且可配置（`src/server/config/phase-timers.ts:33`），
  应在界面上使用服务端权威余量（给 20 秒/自定义值都适用的用例）。这是跨 RFC-021 的契约漂移。
- **N2**：`tests/server/wolf-vote-visibility.test.ts:30` 的 `cast` 缺当前 schema 必填的
  `confirmed`，且 `:34-42` 用 `events: []` 做投影空断言；修 B3 时一并换成真实 step 事件。
- **N3**：`src/server/replay/snapshot.ts:83-92` 把每次未确认/改票的 `WOLF_VOTE_CAST` 都渲染成
  “N 号投 M 号（狼队）”，自动重播会出现一人多条“投票”，且不显示未确认/已确认；建议显示
  “想投（未确认）/已确认投”或只把 `WOLF_VOTE_REVEALED` 当最终票型，并补复盘标签测试。
- **N4**：`tests/client/shoot.test.tsx:297-331` 的 `wolfVoteOpen` 不依赖 `pending` 的意图应
  在 App 里统一（`onTarget` 按 `ctx.wolfVoteOpen` 判断），同时删掉 `waiting`/`hasVoted` 的
  死传参或补上使用点。

**Overall Risk Level: High。**

**Summary（2–3 句）**：引擎的自由选择、确认锁定、平票重投与 8 条 AC 的主干大多写对，门禁
typecheck/lint/format/build、unit 1089 + meta 35、20 条 e2e 和 selfplay 均通过；但 AC4 的
超时自动确认在真实等待时序中会把已选目标改成弃权，AC3/AC6/AC8 的关键行为缺少有效回归锁，
另有重投不继承、脚本 5 秒冲突、前置 RFC-017 仍 Spec changed 与 RUL-14 冲突等阻塞。当前不能
进入 `Reviewed`，Status 应为 **Changes requested**。

---

## Round 2 -- 2026-12-16

> **评审会话**：Round 2 独立 subagent（`reviewer-rfc-019-r2`），全新上下文；没有参与 RFC-019 的实现或文档写作。
> **评审时 HEAD**：`900b5a6`（`fix(rfc-019): close Round 1 wolf vote and chat blockers`）；开工与评审写入前 `git status --porcelain` 为空。
> **复核范围**：按 lead 指令只逐条复核 Round 1 的 B1–B7 是否闭合，不重查已关闭旧项。
> **结论**：**`Reviewed`**，0 条阻塞；C-248 / C-249 → Closed。
> **Overall Risk Level**：**Low**。

Product Type 沿用 Round 1：**game（主）+ web app（交付形态）**。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`；HEAD `900b5a6`。

```text
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build → exit 0
$ pnpm exec vitest run --project unit --coverage → 98 files / 900 tests passed；All files 94.94 | 87.96 | 97.24 | 95.92（语句 / 分支 / 函数 / 行，exit 0）
$ pnpm test → 118 files / 1102 tests passed；meta 7 files / 35 tests passed（exit 0）
$ pnpm test:e2e → 20 passed (4.4m)（exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1 → 成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件（exit 0）
```

### 1. 逐条复核 Round 1 的阻塞

| 阻塞 | 判定 | 闭合证据 |
|---|---|---|
| **B1** 超时旧 `ctx` 覆盖玩家选择 | **Closed** | `src/server/orchestrator.ts:1187-1204` 的 timeout/skip 分支重读最新 `GameRecord` / `state.wolfVotes`：`confirmed === false` → `WOLF_VOTE_CONFIRM`；本席已有票（已确认）→ 返回 null 不重复提交；无票才走 `abstain` / 重投第一个并列者。P-TIMEOUT 两个永久用例 `tests/server/wolf-chat-room.test.ts:328`（普通轮）与 `:403`（重投）都在等待开始后才写入 `confirmed:false` 票再超时。 |
| **B2** 只统计确认票的回归锁 | **Closed** | `tests/engine/wolf-vote.test.ts:375` 的 b、c 已是真 `confirmed:false`，断言全员确认前无 `WOLF_VOTE_REVEALED` / `WOLF_KILL_CHOSEN`、确认后才结算；`:425` 增加 `tallyWolfVotes` 过滤直测（1:2 的未确认意向不得赢）。`src/engine/phases/night.ts:179` 的过滤仍在。 |
| **B3** App 确认 / 不重复询问 | **Closed** | `src/client/App.tsx:827` 的 `onTarget` 按 `ctx.wolfVoteOpen === true` 分派（`pending:null` 也发 `WOLF_VOTE`），`:820` 确认提交 `confirmed:true`。`tests/client/shoot.test.tsx:295` 断言选 2 → 改 3 → 确认的三个载荷与确认后按钮消失；`:359` 断言 `pending:null` + `wolfVoteOpen` 的点击发出 `WOLF_VOTE`；`tests/server/orchestrator.test.ts:958` 断言等待中 `confirmed:true` 后 `voteAsks === 1` 且离开投票相位。 |
| **B4** 重复结论与每 AI 每夜 3 条 | **Closed** | `src/server/orchestrator.ts:1564-1566` 从本夜 `wolfChat` 初始化 `aiMessages`（含开场；`state.wolfChat` 在进入 `NIGHT_WOLF_CHAT` 时清空，`src/engine/apply.ts:245`）；`:1572` 的 3 条上限不再有作者绕过；`:1595` 同文去重保留。`tests/server/wolf-chat-room.test.ts:145`（固定同文 → 每 AI 仅 1 条）与 `:202`（每句不同 → 每 AI 恰 3 条、5 条玩家发言不能绕过）覆盖。 |
| **B5** 重投继承 | **Closed** | `src/engine/apply.ts:84-100` 的 `WOLF_VOTE_REVEALED` 平票分支只继承 `target ∈ tied` 的票、统一 `confirmed:false`，并设置 `wolfRunoff`；`allWolvesConfirmed` 把 false 视为未确认。`tests/engine/wolf-vote.test.ts:131` 断言继承票形状、单席确认不结算、改投另一并列者被接受；`:174` 断言上轮弃权者不被继承且仍需重新选择。 |
| **B6** 前置 RFC 状态 | **Closed** | `RFCS.md:58` RFC-017 = `Reviewed`（Round 4 复核，见 §8.86 / `reviews/REVIEW-RFC-017.md` Round 4），`:59` RFC-018 = `Reviewed`，`:97` 声明 RFC-019 前置为 017、018。硬规则 2 的「前置必须是 Implemented / Reviewed」满足。 |
| **B7 / C-248** 脚本局 5 秒准备 | **Closed** | `src/server/game-loop.ts:31-33` 新增 `resolveWolfReadyMs` 默认 5000（`HOWL_WOLF_READY_MS` 可压到 0），`:82` 作为 `wolfReadyMs`；`src/client/App.tsx:774` 脚本局 `readyAfterSeconds = 5`；`playwright.config.ts:49` 仅 e2e 用 0。`tests/server/game-loop.test.ts:42` 锁默认 5000 与环境覆盖；`tests/client/shoot.test.tsx:656` 锁脚本局按钮显示「准备完成（5 秒后可点）」且禁用。`RFCs/RFC-018...` §8.2 已把 0 秒偏离标为撤销。RULES RUL-14 的 5 秒未被改。 |

### 2. 变异探针（Round 2）

| 探针 | 注入（均已确认目标串只出现一次） | 结果 |
|---|---|---|
| **M1（B2）** | `src/engine/phases/night.ts:179` `if (vote.confirmed === false) continue;` → `if (false) continue;` | `tests/engine/wolf-vote.test.ts` **1 failed / 15 passed**（`:425` 的 `tallyWolfVotes` 直测红；`:375` 受 `allWolvesConfirmed` 门控未单独红，见非阻塞建议） |
| **M2（B1）** | `src/server/orchestrator.ts:1190` 的 `own` → `undefined`（不再读最新 `state.wolfVotes`） | `tests/server/wolf-chat-room.test.ts -t P-TIMEOUT` **2 failed / 6 skipped**（普通轮、重投两条都红） |
| **M3（B3）** | `src/client/App.tsx:820` `confirmed: true` → `false` | `tests/client/shoot.test.tsx -t 选择 → 改选 → 确认` **1 failed / 21 skipped** |
| **M4（B3）** | `src/client/App.tsx:827` `ctx.wolfVoteOpen === true` → 旧 `pending === 'wolf-vote' \|\| pending === 'wolf-runoff'` | `tests/client/shoot.test.tsx -t 没轮到自己也能先选目标` **1 failed / 21 skipped** |
| **M5（B3）** | `src/server/orchestrator.ts:1090` 的 stale 返回条件 → `if (false)` | `tests/server/orchestrator.test.ts -t 等待中输入 confirmed:true…` **1 failed**（Test timed out in 20000ms）/ 15 skipped |
| **M6（B4）** | `src/server/orchestrator.ts:1595` 去掉 `\|\| text === lastSpeech[seat]` | `wolf-chat-room.test.ts -t 固定 decide 返回同文` **1 failed / 7 skipped** |
| **M7（B4）** | `src/server/orchestrator.ts:1565` 开场不计入 `aiMessages` | 同上 `-t 固定 decide 每句不同` **1 failed**；`expected ... length of 3 but got 4` |
| **M8（B4）** | `src/server/orchestrator.ts:1572` 恢复 `&& author !== playerSeat` 绕过 | 同上 **1 failed**；`got 7` |
| **M9（B5）** | `src/engine/apply.ts:93-99` 回退成平票时 `wolfVotes: []` | `tests/engine/wolf-vote.test.ts` **2 failed / 14 passed** |
| **M9b（B5）** | 继承的 `confirmed: false` → `true` | `tests/engine/wolf-vote.test.ts -t 平票重投继承` **1 failed / 15 skipped** |
| **M10（B7）** | `src/server/game-loop.ts:32` 默认 `5_000` → `0` | `tests/server/game-loop.test.ts -t RUL-14 / C-248` **1 failed / 3 skipped**（`expected +0 to be 5000`） |
| **M11（B7）** | `src/client/App.tsx:774` scripted 的 `5` → `0` | `tests/client/shoot.test.tsx -t 脚本局准备门槛是 5 秒` **1 failed / 21 skipped** |
| **M12（B2/AC2 相邻）** | `src/engine/phases/night.ts:401` `WOLF_VOTE_CONFIRMED` 的 `visibleTo: 'wolves'` → `'public'` | `wolf-vote.test.ts` + `wolf-vote-visibility.test.ts` **2 failed / 17 passed**（Round 1 M2 的可见性缺口已由真实 step 事件 / 投影矩阵锁住） |

### 3. 探针恢复

探针前把 5 个源码文件复制到 `/tmp/howl-rfc019-r2/backup/`，每次探针后 `cp` 回备份并
`sha256sum -c` 通过（没有使用 `git checkout` / `git restore`，没有 `git commit`）：

```text
952a390a9a7949afa0fefe8062ae80c7fa0dcf42fe1357b1be7ae73351a3e0c2  src/engine/phases/night.ts
58cfeea97a2d951a08d57b60ef78f2f35a83eff7826096498cc72a6d6ce2d406  src/server/orchestrator.ts
7d73a14b7faacc39be1ca4d87532ebcdca6222de13370195c8a00ef0c09bbf07  src/client/App.tsx
4b39b5f9df88fa0c69124749e0fee1b2110ed2740c7efad6194560cd047e6952  src/engine/apply.ts
55b93a00c65e0bdc6d7374df25c1ae1c87fafbc0ad9748aef680a8320805520e  src/server/game-loop.ts
```

全部探针恢复后 `git status --porcelain` 为空，重跑 `--project unit --project client` 为
**118 files / 1102 tests passed**；没有临时测试文件留在仓库（临时脚本只在 `/tmp`）。

### 4. 各维度结论

- **RFC adherence — PASS**：Round 1 的 B1–B7 逐条闭合；本轮指令内不重查已关闭的旧项。
- **RULES compliance — PASS**：RUL-14 的脚本局 5 秒门槛恢复，RUL-15 的超时自动确认与
  RUL-13 的重投继承均有永久回归锁；RUL-17 的 20 秒文案已随上一轮同步。
- **Security — PASS**：`WOLF_VOTE_CONFIRMED` 的可见性补上了真实 step 事件 + 狼/民/死者
  投影矩阵（M12 打红）；未发现新的泄漏。旧安全结论不重开。
- **Performance — N/A**：本轮修复没有性能相关的新逻辑；5 秒准备是 RULES 规定的节奏，
  不是性能退化。
- **Maintainability — PASS**：`TEST-STRATEGY.md` 的 RFC-019 八条 AC 行已按实际落地回填；
  新回归锁有牙。非阻塞建议见下。

### 5. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level：Low**

**Summary**：Round 2 门禁全绿（typecheck / lint / format:check / build exit 0；unit
98 files / 900 tests、full 118 files / 1102 tests + meta 7 / 35、e2e 20 passed、coverage
94.94 / 87.96 / 97.24 / 95.92、selfplay 1 局）。B1–B7 逐条闭合：新增的 wolf vote
确认/不重复询问、chat 3 条上限（开场计入、玩家发言不绕过）、重投继承、RUL-14 5 秒都经
变异探针确认有牙；C-248 / C-249 → Closed，**Status = `Reviewed`**。

**Blocking Issues**：无。

**Improvement Suggestions（非阻塞）**：

1. `tests/server/orchestrator.test.ts:958` 用 seed 3（首夜狼队顺序 `[4, 8, 1]`），两名 AI
   狼先确认，玩家确认时相位随即离开；它抓得住「路由确认后 stale 不返回」（M5），但单独
   区分不了「玩家提前确认、同相位其他狼尚未确认时靠 `actor !== seat` 结束等待」这一支。
   可再补一条玩家先确认的用例。
2. `tests/engine/wolf-vote.test.ts:375` 的「只统计确认票」用例受 `allWolvesConfirmed`
   门控，M1 真正打红的是 `:425` 的 `tallyWolfVotes` 直测；可把过滤后的胜者断言也钉在
   流程用例上，让用例名与牙齿一致。
3. `RFCs/RFC-017-wolf-team-vote.md` 正文的「状态」字段仍是 `Implemented（待复核）`，
   与唯一事实来源 `RFCS.md` 的 `Reviewed` 不一致；下次 docs-only 同步即可。
4. Round 1 的 N1–N4 属已关闭旧项，本轮按指令不重开、未改变其结论。
