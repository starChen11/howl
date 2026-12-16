# REVIEW-RFC-020 · 放逐平票的 PK 发言

- **评审日期**：2026-12-16
- **评审对象**：HEAD `f561203`；RFC-020 实现 `3d1855c`，后续相关修复 `7d2379d`、`23d8e32`
- **评审依据**：`PRD.md`（D49 / FR-6）、`FEATURES.md`（F5 / F6）、`RULES.md`（RUL-2 / RUL-9 / RUL-16）、`RFCs/RFC-020-tie-pk-speech.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-014.md`
- **评审方式**：全新上下文；只读仓库并实跑；没有参与该 RFC 的实现；没有 `git commit`
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-16

### 1. STEP 0 · 门禁实跑

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；开始与结束时 `git status --porcelain` 为空。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
> eslint .
（无诊断，exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!（exit 0）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 155 modules transformed.
✓ built in 130ms
vite v8.3.8 building ssr environment for production...
✓ 81 modules transformed.
dist/server/index.js  323.57 kB │ gzip: 92.75 kB
✓ built in 29ms
（exit 0）

$ pnpm test
 Test Files  118 passed (118)
      Tests  1102 passed (1102)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（unit + client 1102；meta 35；exit 0）

$ pnpm exec vitest run --project unit --coverage
 Test Files  98 passed (98)
      Tests  900 passed (900)
All files        |   94.94 |    87.96 |   97.24 |   95.92 |
（语句 94.94 / 分支 87.96 / 函数 97.24 / 行 95.92；exit 0）

$ pnpm test:e2e
Running 20 tests using 1 worker
  20 passed (4.4m)
（Chromium 18 + Firefox 2；exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=3 --seed=42 --out=/tmp/rfc020-selfplay
跑完 3 局：成 3 / 败 0；狼人胜率 100.0%；平均 177.7 条事件、0.1 秒
（exit 0）
```

### 2. Product Type 与检查范围

`PRD.md:20-22` 写明 **game（主）+ web app（交付形态）**。本轮按游戏核心循环、状态机可回放、
严格视野、真人/脚本对局主路径与测试门禁检查；平台认证、帧预算、手柄、存档、账号、按资源授权、
SEO、离线与多端同步按 PRD 的显式跳过表 N/A。移动端与无障碍本轮没有新增专属检查。

### 3. 逐条验收标准：哪个测试会红？

| AC | 判定 | 行为与“会红”证据 |
|---|---|---|
| 1 首轮平票进入 `DAY_PK_SPEECH` | **PASS** | `tests/engine/vote.test.ts:140-159` 断言并列后的 `phase === 'DAY_PK_SPEECH'` 且 `runoff` 为并列者；`:266-295` 再断言一次。**P1** 把 `src/engine/phases/vote.ts:144` 改回 `DAY_VOTE_RUNOFF` → 2 failed / 10 passed。 |
| 2 只有并列者能发言，非并列者被拒 | **PASS（SPEECH 路径）** | `tests/engine/vote.test.ts:283-291` 用非并列的 outsider 提交 `SPEECH`，断言 `NOT_YOUR_TURN`。**P3** 去掉 `speech` handler 的 `action.seat !== expected` → 1 failed / 11 passed；**P2** 去掉 `speechOrder` 的 runoff 过滤 → 4 failed / 8 passed。`SPEECH_SKIP` 的非并列者拒绝没有单独用例（P11 全绿，见 N2）。 |
| 3 并列者各说完后进入 `DAY_VOTE_RUNOFF` | **PASS** | `finishPk()`（`tests/engine/vote.test.ts:23-38`）逐位说完并列者，`:156-158`、`:294` 断言进入 `DAY_VOTE_RUNOFF`。**P2** 打掉 PK 过滤后该路径不再是「说完两位就进重投」→ 4 failed。 |
| 4 重投只有并列者、不能弃权；仍平票入夜无人出局 | **PASS** | `tests/engine/vote.test.ts:161-232` 对 `outsider` 与 `'abstain'` 两种非法目标断言 `INVALID_RUNOFF_TARGET`；重投仍平票的用例断言 `phase === 'NIGHT_WOLF_CHAT'` 且没有 `PLAYER_DIED(lynch)`。**P4** 关掉重投目标校验 → 1 failed / 11 passed；**P5** 把重投平票的去向改回 `DAY_PK_SPEECH` → 1 failed / 11 passed。 |
| 5 玩家是并列者时能亲自 PK 发言 | **FAIL（回归锁缺失）** | 行为本身经临时集成探针确认能走通（见 §4 P-PK：输入通道在 `DAY_PK_SPEECH` 收到 `{kind:'speech', seat:2}`，`decide` 从未被用于玩家席位，之后在 `DAY_VOTE_RUNOFF` 收到 `kind:'vote'`，整局到 `FINISHED`）。但没有任何**永久**测试会在编排层失去这条路径时变红：**P7** 从 `src/server/orchestrator.ts:286` 的 `isPlayerPhase` 去掉 `DAY_PK_SPEECH` 后，unit + client **118 files / 1102 tests 全绿**。`tests/server/orchestrator.test.ts:538-549` 的 `isPlayerPhase` 相位清单里没有 `DAY_PK_SPEECH`；`:697-716` 的 PK 循环直接用 `registry.submit(session, …SPEECH_SKIP…)` 提交，**绕过了 `runGame` / `input.read` / `decide`**，不会观察「玩家是否真的被问」。`tests/client/game-state.test.ts:167-186` 只锁客户端 `speakingSeat` 的计算（**P6** 关掉该分支 → 1 failed / 11 passed）。`TEST-STRATEGY.md:567` 把 AC5 的 integration 测试标为 `existing`，与仓库里的实际断言不符。 |

### 4. 行为探针（临时测试，已删除）

- **P-PK（临时集成测试，passed）**：按 `tests/server/orchestrator.test.ts:558-760` 的 C-127 夹具
  走到平票，得到 `playerSeat=2`、`runoff=[2,3]`、`speech={startSeat:2,spoken:[]}`。此时
  `replay(current.events)` 与实况状态深度相等。用 `runGame` 从 PK 继续、记录输入通道：

  ```text
  reads: [{"kind":"speech","seat":2,"phase":"DAY_PK_SPEECH"},
          {"kind":"vote","seat":2,"phase":"DAY_VOTE_RUNOFF"},
          {"kind":"speech","seat":2,"phase":"DAY_LAST_WORDS"}]
  playerDecisions: 0   final: FINISHED
  ```

  说明「并列的真人被问 PK 发言 → 被问重投 → 走到终局」**行为存在**，缺的是永久回归锁。
- **P-3WAY（临时引擎测试，passed）**：`reachDay(…, {heal:true})` 的 9 名存活者 3:3:3 平票 →
  `DAY_PK_SPEECH`；3 名并列者按座位升序各说一次 → `DAY_VOTE_RUNOFF`，`runoff` 仍为这 3 席。

### 5. 变异探针

| 探针 | 注入（均已断言目标串存在且唯一） | 结果 |
|---|---|---|
| **P1** | `src/engine/phases/vote.ts:144` `DAY_PK_SPEECH` → `DAY_VOTE_RUNOFF` | `tests/engine/vote.test.ts` **2 failed / 10 passed** |
| **P2** | `src/engine/phases/day.ts:206` 去掉 PK 的 `runoff.includes` 过滤（全存活者都能排进 PK） | `tests/engine/vote.test.ts` **4 failed / 8 passed** |
| **P3** | `src/engine/phases/day.ts` `speech` handler 去掉 `action.seat !== expected` 校验 | `tests/engine/vote.test.ts` **1 failed / 11 passed** |
| **P4** | `src/engine/phases/vote.ts:153-164` 关闭重投目标校验 | `tests/engine/vote.test.ts` **1 failed / 11 passed** |
| **P5** | `src/engine/phases/vote.ts:138-140` 重投仍平票的 `enterNight` → `DAY_PK_SPEECH` | `tests/engine/vote.test.ts` **1 failed / 11 passed** |
| **P6** | `src/client/game-state.ts:606` 关闭 PK 的 `speakingSeat` 分支 | `tests/client/game-state.test.ts` **1 failed / 11 passed** |
| **P7** | `src/server/orchestrator.ts:286` 从 `isPlayerPhase` 去掉 `DAY_PK_SPEECH` | unit + client **118 files / 1102 tests 全绿** ← AC5 回归锁缺口 |
| **P9** | `src/server/llm/to-action.ts:65` 从 speak/skip 的 `phaseAllows` 去掉 PK | `tests/server/llm/to-action.test.ts` **1 failed / 20 passed** |
| **P10** | `src/server/llm/to-action.ts:76` 只从 `expose` 的 `phaseAllows` 去掉 PK | unit **99 files / 901 tests 全绿**（当时含临时探针文件；无临时文件为 98 / 900）← 4.2 “expose 有单测”不成立 |
| **P11** | `src/engine/phases/day.ts` `skipSpeech` handler 去掉 `action.seat !== expected` 校验 | `tests/engine` **33 files / 361 tests 全绿** ← 非并列者 `SPEECH_SKIP` 无锁 |
| **P12** | `src/server/orchestrator.ts:226` 从 `pendingForPhase` 去掉 PK → `'speak'` | unit + client **119 files / 1104 tests 全绿**（含临时探针 2 条；无临时文件 118 / 1102）← 设计里“投影 pending='speak'”无锁 |

**探针恢复**：每个探针都把源文件先备份到 `/tmp/rfc020-probe-*.ts`，改前断言目标串唯一、
跑后 `cp` 回备份。全部探针结束后 `git status --porcelain` 为空、`git diff --exit-code` 为 0；
恢复后 SHA-256：

```text
31ceb1cff81c06f7dafc2dafb9639ca97825cac1da61780df73f2bb000e5265b  src/engine/phases/vote.ts
6af9fff5e10359ac6c79a13a3d101c3de9fb17e995a7e2fda60c2e81b8dcf0fd  src/engine/phases/day.ts
58cfeea97a2d951a08d57b60ef78f2f35a83eff7826096498cc72a6d6ce2d406  src/server/orchestrator.ts
646fd55f09a74fdecb9c84cd600bb255825ed6df03a52eb3360586f00220fff0  src/server/llm/to-action.ts
9a32b9898010464e26d0fc6575735d2b84ebd9266d7001e23df996372ba0eef3  src/client/game-state.ts
```

临时测试 `tests/server/__rfc020_probe.test.ts` 已删除，没有临时文件留在仓库；没有 `git commit`。

### 6. 评审维度

#### 6.1 RFC Adherence — **NEEDS WORK**

- AC1–AC4 的引擎行为、拒绝语义与去向都成立，也各有会红的回归锁（§5 P1–P5）。
- AC5 的行为存在（§4 P-PK），但**没有永久测试锁**（§3 AC5 / P7）；`TEST-STRATEGY.md:567`
  标成 `existing` 的那条集成测试实际绕过玩家输入通道。
- §2 的「投影 `pending='speak'`」在 `src/server/orchestrator.ts:225-227` 有实现，但
  `pendingForPhase('DAY_PK_SPEECH')` 没有测试（P12），`isSpeechPhase` / `SPEECH_PHASES`
  的 PK 成员也没有直接锁。
- Implementation Notes 4.2 声称「`speak`/`skip`/`expose` 都接受 `DAY_PK_SPEECH`，并有单测」：
  前两项有 `tests/server/llm/to-action.test.ts:170-187` 锁住；**`expose` 的 PK 分支没有测试**
  （P10 全绿）。行为是对的（`to-action.ts:76` 有 PK），只是声明与测试范围不一致（非阻塞）。
- Implementation Notes 的「编排/全流程驱动已适配」只对 `tests/server/game-loop.test.ts:118`
  的 API 驱动成立；`tests/engine/full-game.test.ts` 的 `nextAction` 仍没有
  `DAY_PK_SPEECH` 分支（该固定种子 4_242_424 没有平票，所以现在不红；换到一个会平票的
  种子会在「没有可用的下一步」处失败）。非阻塞。

#### 6.2 RULES Compliance — **NEEDS WORK**

- `RUL-16` / `RUL-2` / `RUL-9` 的行为一致：首轮平票 → PK → 重投；重投仅并列者、不能弃权；
  重投仍平票入夜。`ARCH-11` 未发现未裁决分支；`ARCH-1` 的依赖方向静态检查仍通过；
  新相位加入了 `PHASES` 与 `DEFAULT_TRANSITIONS`（`assertCompleteTransitionTable` 有断言）。
- **TEST-1**：AC5 没有一条「退化会红」的自动化测试 → 本次唯一阻塞。
- `TEST-2` 覆盖率门禁通过（94.94 / 87.96 / 97.24 / 95.92）；`TEST-5` 门禁全绿。

#### 6.3 Security — **PASS**

没有发现新的信息泄漏：`DAY_PK_SPEECH` 的 `PHASE_CHANGED` 与其它白天相位一样是 `public`
（`phaseVisibility`）；`runoff` 来自已经公开的 `VOTE_REVEALED`；PK 只允许并列者发言，
非并列者被 `NOT_YOUR_TURN` 拒；`SELF_EXPOSE` 在 PK 的 `transitions` 白名单内且仍走既有权鉴。
无新增网络/密钥面。

#### 6.4 Performance — **PASS**

PK 只是同一批 9 个席位的线性扫描（`speechOrder` 多一次 `filter`），不引入额外请求或
无界循环；`finishPk` 的 `guard < 10` 只是测试夹具。

#### 6.5 Maintainability — **NEEDS WORK**

- 见 §7 B1 与 §8 N1–N7：回归锁缺口与几处文档/声明漂移；代码本身组织清晰、命名与现有
  `DAY_SPEECH` 路径一致，没有发现死代码新增。
- `src/engine/transitions.ts:61` 的注释仍写「表必须覆盖全部 16 个 phase」，现在 `PHASES`
  已是 27 个（`src/shared/domain.ts:41`）——过时注释（非阻塞）。
- `src/client/App.tsx:908-951` 的 `speechCopyFor` 没有 `DAY_PK_SPEECH` 分支，PK 输入框
  落回默认的「你的发言」文案/提示；`speakingSeat` 已能点亮输入框（P6 有锁），但 PK 没有
  专属文案（非阻塞，RFC 未要求）。

### 7. Blocking Issues

1. **B1（阻塞，AC5 / TEST-1）——「玩家是并列者时能亲自 PK 发言」没有永久回归锁。**
   `src/server/orchestrator.ts:286` 的 `isPlayerPhase('DAY_PK_SPEECH')` 是这条 AC 在服务端
   的开关：去掉它后，并列的真人会被送进 `decide` 分支（AI 代打）而不是 `input.read`。
   **P7** 实跑：去掉该行后 unit + client **118 files / 1102 tests 全绿**，没有任何测试会红。
   `tests/server/orchestrator.test.ts:538-549` 的 `isPlayerPhase` 清单没有 `DAY_PK_SPEECH`；
   `:697-716` 的 PK 循环用 `registry.submit(...SPEECH_SKIP...)` 直接写入事件，绕过了
   `runGame` / `input.read` / `decide`，无法证明玩家被问；只有客户端
   `tests/client/game-state.test.ts:167-186` 锁了 `speakingSeat`（P6 1 failed）。
   `TEST-STRATEGY.md:567` 把 AC5 的 `tests/server/orchestrator.test.ts` 集成测试标为
   `existing`，与仓库实际断言不符。

   **建议修法**：补一条永久集成用例，使用与 C-127 相同的平票夹具（本次探针：seed 15、
   玩家 2 号、`runoff=[2,3]`），在 `DAY_PK_SPEECH` 时调用 `runGame`，断言
   `input.read` 在 `state.phase === 'DAY_PK_SPEECH'` 收到 `{kind:'speech'}`；
   `decide` 从未被用于玩家席位；提交后进入 `DAY_VOTE_RUNOFF` 并收到 `kind:'vote'`；
   同时把 `'DAY_PK_SPEECH'` 加进 `tests/server/orchestrator.test.ts:538-549` 的
   `isPlayerPhase` 相位清单。这样把 P7 改回去时必红。

### 8. Improvement Suggestions（非阻塞）

- **N1（AC5 编排锁）**：同 §7 B1；另外 `pendingForPhase('DAY_PK_SPEECH') === 'speak'`
  与 `isSpeechPhase` / `SPEECH_PHASES` 的 PK 成员也没有测试（**P12** 全绿），建议
  在 `pendingForPhase` 的相位表测试或投影测试里补上。
- **N2（AC2 覆盖率）**：`SPEECH_SKIP` 的非并列者拒绝没有用例（**P11** 把 `skipSpeech`
  的 `action.seat !== expected` 去掉后 `tests/engine` 33 files / 361 tests 全绿）；
  建议在 `RUL-16` describe 里补一次 outsider 的 `SPEECH_SKIP` 断言。
- **N3（4.2 声明 / expose 测试）**：`tests/server/llm/to-action.test.ts:170-187` 只测了
  PK 的 `speak` / `skip`，没有测 `expose`；**P10** 去掉 `to-action.ts:76` 的 PK 后全套
  unit 仍绿。请补 expose 用例，或把 Implementation Notes 4.2 的措辞收窄。
- **N4（全流程驱动）**：`tests/engine/full-game.test.ts` 的 `nextAction` 没有
  `DAY_PK_SPEECH` 分支；固定种子不命中平票，所以现在绿，但「全流程驱动已适配」不完整。
  请补上一句 `SPEECH_SKIP`，让任何能平票的种子也能走完。
- **N5（PK 输入文案）**：`src/client/App.tsx:908-951` 的 `speechCopyFor` 缺
  `DAY_PK_SPEECH`，PK 输入框会显示默认「你的发言」而不是 PK 文案。RFC 未要求，不影响
  AC；若补 `DAY_PK_SPEECH` 分支，注意 `tests/e2e/helpers.ts:144` 现在按「你的发言」
  的 label 找输入框（补文案时要同步 helper）。
- **N6（过时注释）**：`src/engine/transitions.ts:61` 仍写「全部 16 个 phase」，
  `src/shared/domain.ts:41` 已是 27 个；顺手改掉。
- **N7（加权平票→PK 未直接覆盖）**：现有 PK 引擎用例都在无警长（等权）场景；
  `outcomeOfCounted` 的加权平票路径有独立的 1.5 票测试，但没有一条「警长权重造成的
  平票 → `DAY_PK_SPEECH`」的用例。非阻塞建议。

### 9. 文档漂移（登记到 RFCS.md §8.88 / C-252，非阻塞）

- `PRD.md:368` D49 与 `RULES.md:253` RUL-16 已裁定「首轮平票先 PK 发言再重投」；
  但 `FEATURES.md:66` 的 F5 AC-4 仍只写「平票时仅对并列最高票者重投一次」、没提 PK 发言；
  `RFCs/RFC-004...:116-117` 的 AC-8 / AC-9 仍写「出现并列最高票时进入重投」，
  只有 §8.10 的一句变更说明。RFC-004 的状态是 `Spec changed`。
- **按权威顺序 `PRD > FEATURES` 判**：实现按 PRD D49 / RUL-16 / RFC-020 走是正确的。
  请 `/manage-changes`（或下一次 docs 提交）同步 FEATURES F5 AC-4、RFC-004 AC-8 / AC-9
  的措辞，并把 RFC-004（以及同样被 CR-014 标为 `Spec changed` 的前置链）处理回
  `Reviewed` / 登记豁免。**不阻塞 RFC-020 的代码**。

### 10. Overall Risk Level 与 Summary

**Overall Risk Level: Medium。**

**Summary**：RFC-020 的引擎控制流、可见性、PK 顺序与重投约束都写对了：首轮平票进
`DAY_PK_SPEECH`、只有并列者能说、说完进 `DAY_VOTE_RUNOFF`、重投只能投并列者且不能弃权、
再次平票入夜，AC1–AC4 都有会红的引擎锁（P1–P5；AC5 的客户端部分见 P6），门禁 typecheck / lint / format:check / build、
unit+client 1102、meta 35、e2e 20、coverage 与 selfplay 全绿。我另用临时集成探针确认
「并列的真人会在 PK 阶段被 `input.read` 问到，随后被问重投」能走通且 `replay` 一致。
但 AC5 没有任何永久测试会在 `isPlayerPhase('DAY_PK_SPEECH')` 被改掉时变红（P7 全绿），
`TEST-STRATEGY` 标为 existing 的 AC5 测试实际绕过了玩家输入通道——按 TEST-1 记 1 条阻塞。
当前不能置 `Reviewed`，Status 应为 **Changes requested**；另有 1 条非阻塞文档漂移（C-252）。

## Round 2 -- 2026-12-16

> **评审会话**：Round 2 独立 subagent（`reviewer-rfc-020-r2`），全新上下文；没有参与 RFC-020 的实现或文档写作。
> **评审时 HEAD**：`d854ecb`（`fix(rfc-020): close Round 1 PK player input blocker`）；开工时 `git status --porcelain` 为空。
> **复核范围**：按 lead 指令只逐条复核 Round 1 的唯一阻塞 **B1（AC5 runGame 集成回归锁）** 是否闭合，并确认没有回归；Round 1 已通过项不重查。
> **结论**：**`Reviewed`**，0 条阻塞。
> **Overall Risk Level**：**Low**。

Product Type 沿用 Round 1：**game（主）+ web app（交付形态）**。

### 1. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`；HEAD `d854ecb`。

```text
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build → exit 0
$ pnpm test → 118 files / 1103 tests passed；meta 7 files / 35 tests passed（exit 0）
$ pnpm exec vitest run --project unit --coverage → 98 files / 901 tests passed；All files 94.94 | 87.96 | 97.24 | 95.92（exit 0）
$ pnpm test:e2e → 20 passed (4.4m)（exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=42 → 成 1 / 败 0；狼人胜率 100.0%；平均 158.0 条事件（exit 0）
```

`d854ecb` 只改了 `tests/server/orchestrator.test.ts` 与三份文档（RFC / TEST-STRATEGY / RFCS），**没有生产代码变更**；`git diff f561203..d854ecb -- src` 为空。

### 2. 唯一阻塞 B1 逐条复核

| B1 的验收点 | 判定 | 永久证据 |
|---|---|---|
| 平票夹具（seed 15 / 玩家 2 号 / `runoff=[2,3]`）进入 `DAY_PK_SPEECH` | **Closed** | `tests/server/orchestrator.test.ts:565` 的 `reachTiePkSpeechFixture()` 抽成共用夹具，`:695-698` 断言 `phase === 'DAY_PK_SPEECH'` 且 `runoff` 为 `[2,3]`；C-127 复用（`:704`），原断言没有削弱反而补了 phase / runoff 断言。 |
| `runGame` 在 `DAY_PK_SPEECH` 从 `input.read` 问并列玩家 `kind='speech'` | **Closed** | `tests/server/orchestrator.test.ts:777` 新增 `RFC-020 AC5 · 玩家是并列者时亲自 PK 发言（回归锁）`；`:815` 断言 `reads[0]` 为 `{ phase: 'DAY_PK_SPEECH', seat: playerSeat, kind: 'speech' }`。 |
| 玩家席不走 `decide` | **Closed** | `:809` 记录 `decide` 的席位，`:816-817` 断言 `decidedSeats` 不含玩家席且长度 > 0（AI 确实走 `decide`，不是整局没跑）。 |
| 提交后进入 `DAY_VOTE_RUNOFF`，再从 `input.read` 收到 `kind='vote'` | **Closed** | `:819-827` 找到 `DAY_VOTE_RUNOFF` 的玩家读盘并断言 `{ seat: playerSeat, kind: 'vote' }`；`findIndex` 结果 `> 0` 也要求它在 PK 读盘之后。 |
| 玩家的 PK 发言与重投票真的落盘 | **Closed** | `:831-844` 断言事件流里有玩家席的 `SPEECH`（正文为输入通道回传的 `'我是好人，别投我。'`），其后有玩家席对该并列目标的 `VOTE_CAST`（`voteIndex > speechIndex`）。 |
| `isPlayerPhase` 相位清单补 `'DAY_PK_SPEECH'` | **Closed** | `tests/server/orchestrator.test.ts:540` 已列 `DAY_PK_SPEECH`；`src/server/orchestrator.ts:286` 的生产代码原就包含该分支，`d854ecb` 未改。 |
| TEST-STRATEGY 的 AC5 计划不再是绕开输入通道的 `existing` | **Closed** | `TEST-STRATEGY.md:568` 的 AC5 行改为「平票夹具 → runGame 在 DAY_PK_SPEECH 对并列玩家 input.read(kind='speech')，玩家席不走 decide，随后 DAY_VOTE_RUNOFF input.read(kind='vote')」，与新增断言一致。 |

### 3. 变异探针（Round 2）

| 探针 | 注入（改前断言目标串只出现一次） | 结果 |
|---|---|---|
| **M-R2-1（B1）** | `src/server/orchestrator.ts:286` 删除 `isPlayerPhase` 的 `phase === 'DAY_PK_SPEECH' \|\|`（即 Round 1 的 P7 原样重放） | `tests/server/orchestrator.test.ts` **2 failed / 15 passed**：相位清单用例 `DAY_PK_SPEECH: expected false to be true`；AC5 回归锁 `reads[0]` 实际为 `{ phase: 'DAY_VOTE_RUNOFF', seat: 2, kind: 'vote' }` 而非 `{ phase: 'DAY_PK_SPEECH', seat: 2, kind: 'speech' }`。 |

**探针恢复**：改前把 `src/server/orchestrator.ts` 备份到 `/tmp/rfc020-r2-probe/orchestrator.ts.bak`，改完用 `cp` 回备（未用 `git checkout` / `git restore`，没有 `git commit`）。恢复后 SHA-256 与探针前一致：

```text
58cfeea97a2d951a08d57b60ef78f2f35a83eff7826096498cc72a6d6ce2d406  src/server/orchestrator.ts
b3a5a3ed26475ba9281bf0b59c7912aadd56a1d769544c309e005000290950ee  tests/server/orchestrator.test.ts
```

恢复后重跑 `tests/server/orchestrator.test.ts` **17 passed**；此时（评审写入前）`git status --porcelain` 为空、`git diff --exit-code` 为 0。本轮评审只写入 3 个文档（`reviews/REVIEW-RFC-020.md`、`RFCS.md`、`RFCs/RFC-020-tie-pk-speech.md`），未改代码、未 `git commit`。

### 4. 各维度结论（仅本轮复核范围）

- **RFC adherence — PASS**：B1 的唯一缺口（AC5 无永久 `runGame` 集成回归锁）已用永久用例闭合；Round 1 的 AC1–AC4 已通过项按指令不重查。
- **RULES compliance — PASS**：`TEST-1` 的缺口已补；`d854ecb` 无生产代码变更。
- **Security — N/A**：本轮只改测试与文档，没有新增或改变安全面；Round 1 的 PASS 结论不重开。
- **Performance — N/A**：本轮没有生产代码或运行时路径变化。
- **Maintainability — PASS**：夹具抽成 `reachTiePkSpeechFixture()` 并被 C-127 复用，C-127 原有断言保留并收紧（多了 phase / runoff 断言）；新增回归锁与 TEST-STRATEGY 描述一致。Round 1 的 N1–N7 非阻塞项本轮未动，未重开。

### 5. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level：Low**

**Summary**：Round 2 门禁全绿（typecheck / lint / format:check / build exit 0；unit 98 files / 901 tests、coverage 94.94 / 87.96 / 97.24 / 95.92、full 118 files / 1103 tests + meta 7 / 35、e2e 20 passed、selfplay 1 局）。唯一阻塞 B1 已闭合：新增 AC5 永久集成锁在 `isPlayerPhase` 的 PK 分支被去掉时两条测试变红（2 failed / 15 passed），探针恢复后 SHA-256 一致、17 passed、工作树 clean；无新回归。**Status = `Reviewed`**；Round 1 非阻塞 N1–N7 与 C-252 仍是未动的非阻塞项。

**Blocking Issues**：无。

**Improvement Suggestions**：无新增（Round 1 的 N1–N7 / C-252 非阻塞、本轮未重查）。
