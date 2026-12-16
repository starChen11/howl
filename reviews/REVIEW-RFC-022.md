# REVIEW-RFC-022 · 完整警长竞选与警徽

- **评审日期**：2026-12-16
- **评审对象**：HEAD `6b7c7a7`；RFC-022 实现 `bebb363`（2026-11-26），同时表态修复 `06766e7`（2026-11-27），并包含之后与 RFC-024 遗言合并后的 HEAD
- **评审依据**：`PRD.md`（Product Type / FR-41 / FR-5 / FR-6）、`FEATURES.md`（F49 / F4 / F5）、`RULES.md`（RUL-1 / RUL-2 / RUL-9 / RUL-18 / ARCH / DATA / SEC / TEST / STYLE）、`RFCs/RFC-022-sheriff-election-and-badge.md`、`TEST-STRATEGY.md`（RFC-022 小节）
- **评审方式**：全新上下文；只读仓库并实跑，没有参与 RFC-022 的实现；没有 `git commit`
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-16

### 1. STEP 0 · 门禁实跑

环境：macOS，Node `v22.22.2`；评审开始与结束除外加的本评审文件、`RFCS.md` 状态变更外，工作树 clean。

```text
$ pnpm build
vite v8.3.8 building client environment for production...
✓ 155 modules transformed.
✓ built in 128ms
vite v8.3.8 building ssr environment for production...
✓ 81 modules transformed.
dist/server/index.js  323.57 kB │ gzip: 92.75 kB
✓ built in 29ms
（exit 0）

$ pnpm typecheck
tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
eslint .
（exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!（exit 0）

$ pnpm test
 Test Files  118 passed (118)
      Tests  1103 passed (1103)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（unit + client 1103；meta 35；exit 0）

$ pnpm exec vitest run --project unit --coverage
 Test Files  98 passed (98)
      Tests  901 passed (901)
 All files        |   94.94 |   87.96 |   97.24 |   95.92 |
（语句 94.94 / 分支 87.96 / 函数 97.24 / 行 95.92；exit 0）

$ pnpm test:e2e
Running 20 tests using 1 worker
  20 passed (4.5m)
（Chromium 18 + Firefox 2；exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=3 --seed=42 --out=/tmp/rfc022-selfplay
跑完 3 局：成 3 / 败 0；狼人胜率 100.0%；平均 177.7 条事件、0.1 秒
（exit 0）
```

门禁本身全部为绿；这不足以证明 AC 被正确锁住，下面逐条检查并有临时行为探针。

### 2. Product Type 与检查范围

`PRD.md:20-22` 写明 **game（主）+ web app（交付形态）**。本轮按游戏核心循环、状态机、严格视野、状态可回放、响应式/键盘可达性、浏览器主路径和测试门禁检查。

以下 PRD 显式跳过项本轮也 N/A：平台认证（主机 / 移动商店）、帧预算与目标硬件、手柄及专用输入设备、存档 / 读档与版本化、账号与登录、按资源的授权、SEO、离线可用与多端同步。移动端与无障碍没有新增专属检查，因为本 RFC 没有新增独立的布局或焦点契约；新面板继承既有按钮与对比度规则。

### 3. 逐条验收标准：测试或行为探针

| AC | 判定 | 依据 |
|---|---|---|
| 1 首夜先竞选、死讯不泄露 | PASS | `tests/engine/sheriff.test.ts:139-168` 断言进入竞选时 9 人全活、没有 `DAY_STARTED`/`PLAYER_DIED`；`tests/server/sheriff-projection.test.ts:21-69` 断言投影与真相仍 9 人、天亮后才落地；`tests/server/sheriff-integration.test.ts:465-572` 走投影/真相集成路径。 |
| 2 9 人各表态、警上按座位发言 | PASS | `tests/engine/sheriff.test.ts:171-234` 检查 9 条 signup、候选人顺序、独立 `sheriffSpeech`；`tests/server/sheriff-integration.test.ts:225-418` 走完整流程。 |
| 3 退水者无票权、仅未上警者能投 | PASS | 同 `tests/engine/sheriff.test.ts:171-215` 断言投票人 = 非候选人，退水的候选人提交 `SHERIFF_VOTE` 得 `NOT_A_VOTER`；`:1033-1068` 断言票前私有、唱票公开。 |
| 4 平票 PK、重投限制、二次平票无警长 | PASS | `tests/engine/sheriff.test.ts:237-320` 覆盖 3 路平票、PK、重投、`INVALID_RUNOFF_TARGET`、二次平票失败；`tests/server/sheriff-integration.test.ts:419-462` 覆盖集成路径。 |
| 5 无人上警 / 全员上警 / 无有效票等边界 | PASS | `tests/engine/sheriff.test.ts:323-385` 逐项覆盖 `no-candidates`、`no-voters`、`no-valid-votes`、`all-withdrawn` 与退水后单候选直接当选。 |
| 6 警长 1.5 票、半票整数、票型显示 | PASS | `tests/shared/votes.test.ts:19-63` 断言 2/3 个半票单位、汇总与展示；`tests/engine/sheriff.test.ts:434-519` 证明原始平票因警长 1.5 票变为唯一最高并检查 `countedVotes`、`sheriffSeat`；`tests/client/sheriff.test.tsx:541-570` 检查 UI 原始票/折算票。 |
| 7 定序、方向、归票 | **FAIL（边界）** | 常规路径由 `tests/engine/sheriff.test.ts:523-606` 覆盖；但首夜猎人开枪后，`sheriffOrderOptions` 只读开枪前的 `lastNightDeaths`，没有计入枪口死者（见 B4，探针 P-C）。 |
| 8 无警长回退旧顺序 | PASS | `tests/engine/sheriff.test.ts:608-624` 断言无归票且起点取 `speech.startSeat`；旧 RFC-004 的顺序测试仍然通过。 |
| 9 警长夜间死亡、猎人开枪后移交再发言 | PASS（常规路径） | `tests/engine/sheriff.test.ts:628-741,998-1029` 覆盖首夜死亡与首夜猎人；`tests/engine/sheriff.test.ts:960-995` 覆盖白天枪杀警长。 |
| 10 白天放逐/被枪先死亡再移交 | PASS | `tests/engine/sheriff.test.ts:874-995` 覆盖放逐警长、撕徽入夜、猎人被放逐后枪杀警长再移交，并检查 `DAY_BADGE_TRANSFER`。 |
| 11 移交只能给存活他人、撕徽后无警长 | PASS | `tests/engine/sheriff.test.ts:628-695,1216-1350` 覆盖存活目标、自移交、已出局目标、非警长/活警长/非法来源；客户端 `tests/client/sheriff.test.tsx:359-423` 覆盖面板。 |
| 12 首夜死者可参选、当选后按第 9 条处理 | PASS | `tests/engine/sheriff.test.ts:387-431` 覆盖首夜死者上警当选与作为警下投票；集成 `tests/server/sheriff-integration.test.ts:465-572` 覆盖投影不提前泄露。 |
| 13 竞选期自曝 → 吞警徽、仍公布死讯 | **FAIL（合法边界会抛错）** | 基本路径由 `tests/engine/sheriff.test.ts:698-742` 覆盖，但未覆盖「被女巫毒死的狼在竞选期自曝」；探针 P-A 因第二次 `PLAYER_DIED` 抛 `座位 2 已经出局，PLAYER_DIED 重复`（见 B1）。 |
| 14 新相位可配置倒计时与超时默认动作 | **FAIL（测试锁缺失）** | 默认 120 秒由 `tests/server/sheriff-integration.test.ts:677-695` 覆盖，发言按人重置由 `:698-717` 覆盖；但 TEST-STRATEGY 标 existing 的「可配置」没有任何永久测试：`tests/server/phase-timer.test.ts` 的相位清单没有警长相位，`tests/` 中没有 `HOWL_SHERIFF_*`（见 B3）。 |
| 15 竞选/投票/移交/顺序全部进事件流与复盘 | **FAIL（AI 理由丢失）** | 引擎 `tests/engine/sheriff.test.ts:745-873` 验证 `replay === state`；`tests/server/replay.test.ts:257-273` 只要求「至少有某些 AI_THOUGHT」。但 AI 的上警/退水成功决策走编排层直接批量提交，完全不写 `AI_THOUGHT`（探针 P-D，见 B2）；复盘 `buildThoughts` 只认 `AI_THOUGHT`（`src/server/replay/snapshot.ts:378-432`）。 |
| 16 脚本 AI 与真实模型走完整流程 | PASS（脚本路径）/ 手工约束 | `pnpm test:e2e` 20 passed、`selfplay --games=3` 3 局完成；`tests/server/sheriff-integration.test.ts:574-605` 覆盖竞选发言降级。真实模型仍只能按 TEST-STRATEGY 的 manual 项看待，本轮未做真实 API 调用。 |

### 4. 行为探针与变异探针

所有探针都是临时测试/临时源码改动，**已删除或恢复**；没有提交。恢复后源码 SHA-256 与探针前一致：

```text
407a05418e137112c1b073e90290c2aee65862ad754b70d4360e0803da6144a7  src/server/config/phase-timers.ts
fc24c225dac6b191a6b7e1551f168e03e108d89095d202ad809ba0e0f1872c56  src/engine/phases/sheriff.ts
```

**P-A（临时引擎测试，触发崩溃）**：`nightTrace()` → 狼刀村民 → 预言家查验 → 女巫毒 2 号狼 → `DAY_SHERIFF_SIGNUP` → `SELF_EXPOSE(seat 2)`：

```text
座位 2 已经出局，PLAYER_DIED 重复
```

这不是「被拒绝」的 `REJECTED` 事件，而是 `step` 抛异常。`self-expose` 先在 `src/engine/phases/self-expose.ts:65-92` 写入公开死亡，再由 `selfExposeDraft` 进入 `DAY_ANNOUNCE`（`:25-36`）；`src/engine/phases/day.ts:93-109,126-128` 又从 `state.night` 重算并再次产出同一座位的 `PLAYER_DIED`。

**P-B（临时引擎测试）**：首夜让一名狼人成为唯一候选人并当选；跳过首夜遗言、定序、白天发言与归票，进入 `DAY_VOTE` 后提交 `SELF_EXPOSE`：

```text
AFTER: NIGHT_WOLF_CHAT sheriffSeat=2 badge=held BADGE_TRANSFERRED=false
```

自曝后没有进入 `DAY_BADGE_TRANSFER`，死亡警长在整夜仍是 `sheriffSeat`；直到下一天 `DAY_ANNOUNCE` 才处理。RUL-18 / RFC §3.3 写的是警长被**任何方式**杀死后进入移交 / 撕徽。

**P-C（临时引擎测试）**：首夜刀猎人（5 号，非警长）、唯一候选人村民 6 号当选；猎人在 `NIGHT_HUNTER_SHOOT` 枪杀 1 号后（2 人死亡），进入 `DAY_SHERIFF_ORDER`：

```text
phase=DAY_SHERIFF_ORDER lastNightDeaths=[5]
options=[{startSeat:6,direction:'clockwise'},{startSeat:4,direction:'counterclockwise'}]
# 同一状态把 lastNightDeaths 补成 [5,1] 后，选项集合不同（顺时针起点变为 7 号）
```

`src/engine/apply.ts:411-420` 在 `DAY_STARTED` 时冻结 `lastNightDeaths`，而 `src/engine/apply.ts:567-572` 明确不把死讯公布后的枪杀计入 `pendingDeaths`；`src/engine/phases/sheriff.ts:195-209` 只看这个旧快照。按 RUL-18 / RFC §3.2 的「昨夜死亡恰好 1 人 / ≥2 人」表，开枪后的 2 人应按警长基准。

**P-D（临时编排探针）**：从 `DAY_SHERIFF_SIGNUP` 状态调用 `runGame`，给 `decide` 返回合法 `SHERIFF_SIGNUP {run:false}` 加 `thought:{reason}`；玩家输入「no」：

```text
calls=9 signup=9 thought=0 phase=DAY_SPEECH
```

9 条上警表态全部写入，**0 条 `AI_THOUGHT`**。`src/server/orchestrator.ts:629-648` 对 `DAY_SHERIFF_SIGNUP` / `DAY_SHERIFF_WITHDRAW` 的预取结果直接 `registry.submit` 并删除 `voteBatch[key]`，绕过了常规的成功路径（`:985-1029` 才写 `AI_THOUGHT`）。退水走同一分支，也同样丢失理由。

**M1（变异探针）**：将 `src/server/config/phase-timers.ts:74` 的 `HOWL_SHERIFF_SIGNUP_MS` 读取替换成常量默认值，使该环境变量失效。全量 `vitest --project unit --project client`（此时含 P-A~P-D 两条临时文件）**120 files / 1107 tests 全部通过**；随后恢复源文件，SHA-256 一致。若去掉两条临时探针，基线是 118 files / 1103 tests，依然没有永久测试会红。`rg 'HOWL_SHERIFF' tests` 为 0 命中。

### 5. 评审维度

#### 5.1 RFC Adherence — **NEEDS WORK**

- AC13 / §2.2：合法行为「首夜被毒的狼在竞选时自曝」会抛异常（B1），不是可接受边界。
- §6「所有决策仍走 AI_THOUGHT，复盘可见理由与选择」与 AC15：上警 / 退水 AI 的成功决策没有 `AI_THOUGHT`（B2）。
- §3.2 / AC7：首夜猎人开枪后的 `lastNightDeaths` 快照导致定序基准错误（B4）。
- §3.3 / RUL-18：狼警长在白天自曝后，没有立即进入移交 / 撕徽，整个夜晚保留死亡警长（B5）。
- AC14：定时默认值实现正确，但「可配置」条款没有永久回归锁（B3）。
- 其余 AC1–6、8–12 与脚本/客户端主路径有直接测试；§13 的偏离（10 个相位、独立竞选事件、同时表态、自曝子相位）已写入 Implementation Notes，未见其它未记录偏差。

#### 5.2 RULES Compliance — **NEEDS WORK**

- **RUL-18**：B4（定序基准只取 `DAY_STARTED.diedLastNight`）与 B5（自曝死亡后不立即移交）偏离「任何方式杀死」和夜间死亡后的移交顺序。
- **TEST-1**：AC14 标 `existing`，但没有测试会在 `HOWL_*` 覆盖失效时打红（B3）；AC13 的毒杀 ∩ 自曝边界也没有回归锁（B1）。
- **TEST-2 / TEST-5 / TEST-6**：覆盖率 94.94 / 87.96 / 97.24 / 95.92，类型检查、lint、format、build、e2e 20 条全绿；E2E helper 会点击竞选流程，但玩家统一选「不上警」并跳过，未把 `上警 → 竞选发言 → 退水 → 改选` 的玩家可见主路径作为断言。
- **STYLE-6**：新增生产文件 `src/engine/phases/sheriff.ts` 688 行（>400）且 `tests/engine/sheriff.test.ts` 1560 行；作为非阻塞维护项记录。
- **ARCH-1 / ARCH-2 / SEC-5 / DATA-3**：依赖方向与 `replay` 一致性的现有测试通过；未见违规。

#### 5.3 Security — **PASS**

未发现信息泄漏面：首夜延迟落地使 `aliveSeats` / 真相视图在竞选中仍为 9 人（`tests/server/sheriff-projection.test.ts:21-69`）；`sheriffElectionView` 不包含 `sheriffVotes`（`src/shared/project.ts:40-61`），`SHERIFF_VOTE_CAST` 只对 `self:<seat>` 可见并在唱票时一次公开（`tests/engine/sheriff.test.ts:1033-1068`）。`project()` 仍按事件顺序折叠并用 `isVisibleTo` 过滤，没有把完整状态直接序列化。未发现新的密钥、注入或 CSRF 面。

#### 5.4 Performance — **PASS**

新增计算都是 9 席位线性扫描，没有网络或 N+1。`runGame` 的并发预取把竞选表态/退水/警下投票的 LLM 等待并行化；没有发现新的无界循环。B2 是审计/数据丢失问题，不是性能问题。

#### 5.5 Maintainability — **NEEDS WORK**

- B1 的夜间重算与 `self-expose` 直接写死亡是两个入口，缺少「同一死者只结算一次」的统一约束；建议在 `DAY_ANNOUNCE` 处理已死席位时做显式去重或让自曝把死讯并入一个结算入口。
- `sheriff.ts` 同时承载竞选、投票、移交、定序；加上 `orchestrator.ts` 的直接批量提交分支，规则推进与持久化辅助逻辑缠绕（B2 正是绕过常规出口导致的）。
- 非阻塞小问题：`src/engine/transitions.ts:61` 仍写「全部 16 个 phase」，实际 `PHASES` 有 27 个；本 RFC 新增文件大于 STYLE-6 的 400 行上限。

### 6. Blocking Issues

1. **B1（阻塞，AC13 / §2.2）— 被毒死的狼在竞选期自曝会抛异常，合法对局被中断。**
   `src/engine/phases/self-expose.ts:65-92` 先写入 `PLAYER_DIED(self-expose)`，`selfExposeDraft`（`:25-36`）进入 `DAY_ANNOUNCE`；`src/engine/phases/day.ts:93-109,126-128` 再次读取 `state.night` 的毒杀目标并发出第二个 `PLAYER_DIED`，`src/engine/apply.ts:556-558` 抛「座位 2 已经出局，PLAYER_DIED 重复」。这是 AC13「竞选期间狼人自曝」与 AC1「首夜结算后竞选」交集内的合法动作。
   **建议**：`DAY_ANNOUNCE` 计算首批死亡时排除已因自曝出局的座位（并同时排除其遗言/猎人标记）；或把自曝死亡并入同一套 `pendingDeaths` 去重结算。补一条永久引擎回归锁。

2. **B2（阻塞，AC15 / §6）— 同时表态的 AI 上警 / 退水决策没有 `AI_THOUGHT`，复盘缺失理由与选择。**
   `src/server/orchestrator.ts:629-648` 的 `DAY_SHERIFF_SIGNUP` / `DAY_SHERIFF_WITHDRAW` 直接批量提交缓存动作并 `delete voteBatch[key]`，而 `AI_THOUGHT` 只在常规路径 `:985-1029` 写入。P-D 实测 9 条表态、0 条 `AI_THOUGHT`；`buildThoughts` 因此没有这些决策。RFC §6 和 AC15 要求所有决策进 `AI_THOUGHT`、复盘可见理由与选择。
   **建议**：把直接批量提交与普通成功路径共用一份「提交 → 追加 DEGRADED → 追加 AI_THOUGHT」逻辑；为 AI 上警和退水补集成锁（含 `decisionSeq` / `target` / `detail`）。

3. **B3（阻塞，AC14 / TEST-1）— 「新相位倒计时可配置」没有永久测试。**
   `TEST-STRATEGY.md:597` 把 AC14 标为 `existing`，但 `tests/server/sheriff-integration.test.ts:677-695` 只断言 `loadPhaseTimers({})` 的默认 120 秒；`tests/server/phase-timer.test.ts:37-57` 没有九个警长 / 徽章相位；`tests/` 中没有任何 `HOWL_SHERIFF_*` 引用。M1 让 `HOWL_SHERIFF_SIGNUP_MS` 失效后，全量 unit+client 仍全绿（120 files / 1107 tests，含临时探针；基线 118 / 1103），因此「可配置」回归不会红。
   **建议**：为至少全部九个新相位加一条 `loadPhaseTimers({ HOWL_... })` 覆盖测试（含非法值抛错）、`timeoutForPhase` 断言，并把 `TEST-STRATEGY.md` 的 AC14 证据指向真实用例。

4. **B4（阻塞，AC7 / §3.2）— 首夜猎人开枪后，警长定序仍以枪杀前的单人死亡为基准。**
   `src/engine/apply.ts:411-420` 在 `DAY_STARTED` 冻结 `lastNightDeaths`；`src/engine/apply.ts:567-572` 的 `applyPlayerDied` 不把已公布后的枪杀计入 `pendingDeaths`；`src/engine/phases/sheriff.ts:195-209` 只看这个旧列表。P-C（5 号猎人被刀、枪杀 1 号、6 号警长）实际给出从死亡猎人 5 号的左右起点 `[6 顺时针, 4 逆时针]`，而按 RUL-18 / RFC §3.2 的「≥2 人」应以警长 6 号为基准，顺时针起点应为 7 号。
   **建议**：定序时用**当天的全部死亡**（`DAY_STARTED.diedLastNight` 加已发生的枪杀）计算基准，或在 `HUNTER_SHOOT` 后更新一个当天死亡集合；补「首夜猎人被刀并枪杀他人」的回归锁。

5. **B5（阻塞，RUL-18 / §3.3）— 警长自曝后没有立即进入移交 / 撕徽，死亡警长保留到次日。**
   `src/engine/phases/self-expose.ts:25-36` 对非竞选自曝只返回 `PHASE_CHANGED → NIGHT_WOLF_CHAT`，不产生 `DAY_BADGE_TRANSFER`。P-B 实测狼警长在 `DAY_VOTE` 自曝后相位直接到 `NIGHT_WOLF_CHAT`，`sheriffSeat` 仍为 2、`badge` 仍为 `held`、没有 `BADGE_*` 事件。RUL-18 写「警长被**任何方式**杀死后可移交警徽」，RFC §3.3 也列死亡后进入移交；直到次日 `DAY_ANNOUNCE` 才补处理，整夜警长状态错误。
   **建议**：自曝致死且死者是警长时在入夜前转入 `DAY_BADGE_TRANSFER`，移交/撕徽完成后再入夜（注意 `badgeTransferFrom` 要区分「白天自曝」与现有来源）；补一条「狼警长自曝 → 移交/撕徽 → 入夜」的回归锁。若产品意图是自曝吞噬警徽，需走 `/manage-changes` 改写 RUL-18 / RFC；当前实现两者都不是。

### 7. Improvement Suggestions（非阻塞）

- 将 `sheriff.ts` 按竞选、警徽、定序拆分；当前 688 行超过 STYLE-6。`tests/engine/sheriff.test.ts` 1560 行也是后续维护成本。
- 修正 `src/engine/transitions.ts:61` 的「全部 16 个 phase」过时注释。
- 补一条 2-of-3 平票的 PK 候选人限制用例（当前 3 路平票时 `runoff === candidates`，无法直接区分「只允许并列者」和「允许全部候选人」），以及重投里投「另一名候选人」而不是完全不在候选名单者的断言；同时把 `TEST-STRATEGY.md` 的 AC4 行写清楚实际锁在哪一条用例。
- 为 `DAY_SHERIFF_ORDER` 的默认超时动作（第一个合法选项）、`DAY_SHERIFF_RUNOFF` 的第一个并列者、`DAY_BADGE_TRANSFER` 的 `tear` 各补直接断言；当前生产默认动作逻辑在 `src/server/orchestrator.ts:369-415`，只有一部分由全流程间接覆盖。
- E2E helper 会让玩家在竞选中选「不上警」并在多数流程中点掉按钮，建议加一条真正的「玩家上警 → 竞选发言 → 退水 / 警下投票 → 归票」主路径的浏览器断言，以满足 F49 的用户可见主路径覆盖。
- `AI_THOUGHT` 的通用测试只断言 `thoughts.length > 0`（`tests/server/replay.test.ts:257-273` 附近），应针对每个新决策点断言「每个成功 AI 动作至少一条 `AI_THOUGHT`」，否则类似 B2 的回归会被其它阶段的 thought 掩盖。

### 8. Overall Risk Level 与 Summary

**Overall Risk Level: High。**

**Summary**：RFC-022 的多数主路径已经落地：首夜死亡延迟与投影保密、9 人竞选、退水、警下投票、平票 PK/重投、半票整数计分、常规定序/归票、移交/撕徽均有直接测试，门禁、覆盖率、unit+client 1103、meta 35、e2e 20、selfplay 3 局全绿。但本轮发现三条能直接影响合法对局的缺陷：被毒杀的狼在上警阶段自曝会因重复 `PLAYER_DIED` 抛错（B1），警长自曝绕过移交（B5），首夜猎人开枪后定序基准仍按开枪前的死亡快照（B4）；另外 AI 上警/退水的成功决策完全丢失 `AI_THOUGHT`（B2），AC14 的「可配置倒计时」没有永久测试（B3）。按 TEST-1 与 AC13/AC7/§6 的明确验收口径，本轮不能置 `Reviewed`，**Status 应为 `Changes requested`**。

## Round 2 -- 2026-12-16

> **评审会话**：Round 2 独立 subagent（`reviewer-rfc-022-r2`），全新上下文；没有参与 RFC-022 的实现。按 lead 指令只复核 Round 1 的 B1–B5 是否闭合（含新增状态字段与回归锁）以及是否引入新回归；Round 1 已通过的条目未重查。HEAD `17f48bf`（`fix(rfc-022): close Round 1 sheriff review blockers`），评审开始前工作树 clean；本轮未 `git commit`。

### 1. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。

```text
$ pnpm build → exit 0（client 155 modules / server 81 modules，dist/server/index.js 325.31 kB）
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm test → unit+client 118 files / 1136 tests passed；meta 7 files / 35 tests passed（exit 0）
$ pnpm exec vitest run --project unit --coverage → 98 files / 934 tests passed；All files 94.98 | 87.99 | 97.27 | 95.95（exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=42 → 成 1 / 败 0；狼人胜率 100.0%；平均 158.0 条事件（exit 0）
$ pnpm test:e2e → 13 passed / 7 failed（6.6m；exit 1）
```

- 本轮 e2e **没有全绿**：失败为 `browsers.spec.ts:12`（chromium 与 firefox 各一）、`game.spec.ts:51`、`:188`、`:222`、`:452`、`voice-tts.spec.ts:12`。快照全部卡在「当前发言」语音对话框（`播放中 · 还有 1 条`）致 `waitForMyTurn` 45s 超时或遗言输入框未出现。无并发负载的全量重跑仍为同一 7 条（13 passed / 6.6m），不是一次抖动。
- 已排除 17f48bf 回归：在父提交 `6b7c7a7` 的临时 worktree 上单跑同一失败用例 `browsers.spec.ts:12`（chromium）→ 同样 45.6s 超时、同样快照（第 1 夜 / 最后 3 秒 / 当前发言 播放中）。`17f48bf` 没有改 `src/client`；这是当前环境的既有语音 / turnGate 基线问题，不归因本轮修复，不计阻塞。worktree 已删除。Round 1 记录的 e2e 20 passed 本轮未能复现，如实记录。
- 一次 coverage 与 e2e 并行时 `tests/server/turn-gate.test.ts:78` 的时序断言偶发失败（`expected 1 to be less than or equal to 0`）；该文件单跑与无并发复跑均通过（98 files / 934 tests 全绿），与 17f48bf 无关。

### 2. B1–B5 逐条复核（含永久回归锁）

| 阻塞 | 判定 | 修复点与永久证据 | 变异探针 |
|---|---|---|---|
| **B1** | **Closed** | `src/engine/phases/day.ts:98-118` 用 `isAlive(state, death.seat)` 过滤首夜 `resolution.deaths`，再用 `freshSeats` 过滤 kill effects；`pendingDeaths` / hunter 标记 / `firstNightDeaths`（遗言）同源。`tests/engine/sheriff.test.ts:744-783` 断言被毒狼在竞选期自曝只有 1 条 `PLAYER_DIED(self-expose)`、`diedLastNight=[villager]`、day 2 入夜且两人均出局。 | **M-R2-1** 把该 filter 改成恒 true → `tests/engine/sheriff.test.ts` **1 failed / 47 passed**：`InvalidEventStreamError: 座位 2 已经出局，PLAYER_DIED 重复`。 |
| **B2** | **Closed** | `src/server/orchestrator.ts:607-686` 抽出 `appendDecisionAudit`，批量分支 `:738-745` 与普通成功路径 `:1067-1075` 共用（DEGRADED → AI_THOUGHT 同一顺序、同一 payload 构造）。`tests/server/sheriff-integration.test.ts:609-746` 两条 `runGame` 锁：上警 8 条 AI 逐条 `AI_THOUGHT`（`decisionSeq === signup.seq`、`detail` 上警/不上警、`phase`、`reason`）；退水 2 条（`detail` 留在警上、`decisionSeq` 指向动作/相位事件）。 | **M-R2-2** 禁用批量分支的审计调用（条件改恒假）→ 该文件 **2 failed / 8 passed**：`expected [] to have length 8`、`expected [] to have length 2`。 |
| **B3** | **Closed** | `tests/server/phase-timer.test.ts:45-53` 把 9 个警长相位加入默认 120s 清单；`:141-175` 新增 `RFC-022 · 警长相位倒计时可配置`：9 个 `HOWL_*_MS`（含 `HOWL_BADGE_TRANSFER_MS`）逐一验证 `loadPhaseTimers` → `timeoutForPhase` → `phaseTimer`（37s→36s）；9 个变量 `abc` / `0` / `-5` 均抛错。 | **M-R2-3** 把 `HOWL_SHERIFF_SIGNUP_MS` 的读取替换回默认值 → 该文件 **2 failed / 52 passed**：`expected 120000 to be 37000`、`expected [Function] to throw`。 |
| **B4** | **Closed** | 新状态字段 `deathsToday`（`src/shared/domain.ts:244-249`）在 `DAY_STARTED` 以 `diedLastNight` 初始化（`src/engine/apply.ts:421`），死讯公布后的 `PLAYER_DIED` 追加（`:578-580`，由事件折叠、按座位去重），入夜清空（`:269`）；`sheriffOrderOptions` 改读 `deathsToday ?? lastNightDeaths`（`src/engine/phases/sheriff.ts:201`）。`tests/engine/sheriff.test.ts:786-823` 锁定首夜猎人被刀并枪杀他人后，6 号警长的选项为警长左右存活者（7 号起点）。字段是可选派生值，未进 `project()`，无信息泄漏。 | **M-R2-4** 读取改回 `lastNightDeaths` → 该文件 **1 failed / 47 passed**：`startSeat 6` 应为 `7`；**M-R2-4b** 禁用 `applyPlayerDied` 的 `deathsToday` 追加 → 同一条 B4 **1 failed / 47 passed**（同一断言）。 |
| **B5** | **Closed** | `src/engine/phases/self-expose.ts:38-41` 在 `sheriffSeatOf(state) === exposedSeat` 时进 `DAY_BADGE_TRANSFER`（`:97` 传 `action.seat`）；`src/engine/phases/sheriff.ts:518-524` 将 `DAY_SPEECH` / `DAY_VOTE` / `DAY_PK_SPEECH` 纳入「移交 / 撕徽后入夜」来源（正好覆盖 `SELF_EXPOSE` 的全部 3 个白天合法相位）。`tests/engine/sheriff.test.ts:855-898` 两条：DAY_VOTE 自曝 → 移交（新警长、day 2）／撕徽（`sheriffSeat` null、`badge` destroyed）。 | **M-R2-5** 禁用该分支 → 该文件 **2 failed / 46 passed**：`expected 'NIGHT_WOLF_CHAT' to be 'DAY_BADGE_TRANSFER'`。 |

- 既有断言没有被削弱：测试只给两处 `sheriffOrderOptions` 纯函数夹具补 `deathsToday`（与 `lastNightDeaths` 同值），并把非法 `badgeTransferFrom` 的例子从 `DAY_VOTE` 换成 `DAY_SHERIFF_ORDER`（前者现在已是合法来源）；没有删除或跳过断言。
- 新增字段只在 `dayAnnounced === true` 后追加、`NIGHT_WOLF_CHAT` 时删除；由 `applyEvent` 折叠，`replay` 一致（AC-15 replay 锁与全量 unit 通过），`project()` 白名单不含它（SEC-5 未开新面）。未见新回归。
- `git diff 6b7c7a7..17f48bf --stat`：12 个文件（engine 4 + orchestrator + domain，3 个测试文件与 3 个文档）；`src/client` 无 diff。

### 3. 变异探针与恢复

全部探针都在 17f48bf 的代码上注入、跑完立即从 `/tmp/rfc022-r2-probe*.bak` 用 `cp` 恢复（未用 `git checkout` / `git restore`，没有 `git commit`）。逐文件 SHA-256 探针前后一致：

```text
0290c4bccd2b5a80ff0463df82c9c3ecd86744f5141c0a754347201c7fb5a4ac  src/engine/phases/day.ts
de99745f65ddb4c0e89d2bb60e31b90f64ae92121be30dc75d074ddf377c34e0  src/server/orchestrator.ts
407a05418e137112c1b073e90290c2aee65862ad754b70d4360e0803da6144a7  src/server/config/phase-timers.ts
9de16d8daeb3eca332db2f8f9863e128b196f433556bd756039a7579599fd84d  src/engine/phases/sheriff.ts
8f2c610c819e2a29ea1988fee8ac17253572a9f5e4ebe1c50f745f9341fce041  src/engine/apply.ts
2b7753ccd554303c3837594823838a30c1e1b5402572d8518bbb383384a4aca5  src/engine/phases/self-expose.ts
```

恢复后 `git status --porcelain` 为空；上述 6 个文件 `git hash-object` 均等于 `git rev-parse HEAD:<path>`。重跑 3 个受影响测试文件 **3 files / 112 tests passed**。其余临时文件（parent worktree、备份）已移除；本轮评审只写文档，未改代码。

### 4. 各维度结论（仅本轮复核范围）

- **RFC Adherence — PASS**：B1–B5 五条全部闭合，且每条都有「去掉修复即打红」的永久回归锁；实现符合 Round 1 要求的口径（§2.2 / §3.2 / §3.3 / §6 / AC7 / AC13 / AC14 / AC15）。
- **RULES Compliance — PASS**：RUL-18 的自曝死亡流程、TEST-1 的永久回归锁已补齐；`deathsToday` 是 `applyEvent` 折叠出的可选派生字段（ARCH-3 / C-18），RUL-1 的胜负顺序未被改动。
- **Security — PASS**：新字段不进入 `project()`；`PLAYER_DIED` / 可见性未改；`AI_THOUGHT` 仍只对 `self:<seat>` 可见（新增写入只覆盖原本已成功提交的 AI 决策，且 payload 只含原有 `reason` / `claim` 等结构化字段）。未见新泄漏面。
- **Performance — PASS**：新计算只是 9 元素的数组过滤与 `includes`，无新增网络或模型调用；批量审计每席位最多多 2 条事件。
- **Maintainability — PASS**：普通路径与上警/退水批量路径共用 `appendDecisionAudit`，消除了 Round 1 的「绕过常规出口」结构问题；TEST-STRATEGY 的 AC7 / AC13 / AC14 / AC15 行与回归锁一致。
- **Blocking Issues**：无。

### 5. Overall Risk Level, Summary

**Overall Risk Level：Low**

**Summary**：Round 2 只复核 Round 1 的 B1–B5。五条全部闭合：B1 首夜被毒的狼竞选期自曝不再重复 `PLAYER_DIED`（M-R2-1 打红）；B2 上警/退水批量成功路径经共享 `appendDecisionAudit` 写 `AI_THOUGHT`（M-R2-2 打红 2 条）；B3 9 个警长相位的 `HOWL_*_MS` 覆盖与非法值有永久测试（M-R2-3 打红 2 条）；B4 `deathsToday` 让 hunter 枪杀后的定序按 ≥2 名当日死者以警长为基准（M-R2-4 / 4b 打红）；B5 狼警长白天自曝立即进移交/撕徽（M-R2-5 打红 2 条）。门禁 typecheck / lint / format:check / build、unit+client 118 files / 1136 tests、meta 7 / 35、unit coverage 98 / 934、selfplay 1 局全过；e2e 本轮 7 条失败经父提交 worktree 同用例复现，属当前环境既有语音 / turnGate 基线问题，不是 17f48bf 的回归。**无剩余阻塞，RFC-022 Status → `Reviewed`**。

**Blocking Issues**：无。

**Improvement Suggestions**（非阻塞，未重开 Round 1 项）：建议另行排查本轮 e2e 在「当前发言」语音对话框上卡住的既有环境基线问题（父提交 `6b7c7a7` 同样复现，不应记在 RFC-022 身上）。
