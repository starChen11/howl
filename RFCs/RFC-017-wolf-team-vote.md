# RFC-017 · 狼队投票决定刀谁

**Features**: F3, F9, F10
**Depends on**: RFC-003, RFC-005
**Rules**: ARCH-3, ARCH-11, DATA-2, RUL-13, RUL-14, RUL-15, RUL-17
**Complexity**: Medium
> 关联需求：FR-17（严格规则集）、G4（为联机留位）

---

## 1. 摘要

「今晚刀谁」由**狼队投票**决定：每名存活狼一票，票型只有狼可见；投票阶段任何存活狼可随时
选择并改选，确认后锁定；只统计已确认的票，全员确认立即结算，超时未确认者由服务端
**自动确认当前选择**（没有选择则弃权）。平票只对并列者重投，重投不能弃权；重投仍僵持时
取并列者里席位最小的那个（否则会永远投下去）。

这条规则是为**真人联机**留的位：三狼都是真人时，共同决定不能被一个人代劳。

夜聊按 RFC-018 / RUL-14 为**限时聊天室**；各阶段时长与默认值以 RUL-17 为准
（狼聊默认 100 秒、狼票默认 20 秒）。

## 2. 技术方案

### 2.1 规则（RUL-13 / RUL-14 / RUL-15 / RUL-17）

1. 讨论阶段是按 RUL-14 的限时聊天室：存活狼可发任意条消息；全员准备或讨论时限到进入投票。
2. 每名存活狼**各有一票**，只能投存活且非狼的席位；死狼不投。投票阶段任何存活狼可随时
   选目标，未确认的选择其他人可见、可改；确认后锁定，不能再改。
3. 只统计**已确认**的票，全员确认立即结算。到点未确认者由服务端**自动确认当前选择**；
   没有选择则弃权。弃权票不计入最高票；全员弃权 → 当夜无刀口，直接进入下一相位。
   重投时不能弃权。
4. 全员确认后唱票：唯一最高票 → 该席位成为刀口。
5. 平票 → 只对并列者重投；重投不能投并列者以外的人。重投仍未收缩（并列者各得一票）→
   **取并列者中席位最小者**（兜底，保证终止）。
6. 唱票结果与票型只对狼可见；好人看不到任何狼队投票信息。

### 2.2 相位与动作

```
NIGHT_WOLF_CHAT（限时聊天室，RUL-14）
  → NIGHT_WOLVES（狼队投票）
  → [NIGHT_WOLF_RUNOFF（平票重投）…]
  → NIGHT_SEER → NIGHT_WITCH → NIGHT_RESOLVE
```

| 相位 | 动作 | 说明 |
|---|---|---|
| `NIGHT_WOLVES` | `WOLF_VOTE {seat, target, confirmed?}` | `target` 是存活非狼席位或 `'abstain'`；`confirmed: false` 为未确认意向（可改），省略按 `true`（旧调用兼容） |
| `NIGHT_WOLVES` | `WOLF_VOTE_CONFIRM {seat}` | 锁定当前选择；未选择 → `NO_WOLF_VOTE`，已确认 → `WOLF_VOTE_LOCKED` |
| `NIGHT_WOLF_RUNOFF` | `WOLF_VOTE` / `WOLF_VOTE_CONFIRM` | 目标必须在 `state.wolfRunoff` 里，不能弃权；契约同上 |
| 任意 | 旧 `WOLF_KILL` | 仅引擎层保留用于旧回放，HTTP 返回 `LEGACY_ACTION_DISABLED`，界面与 AI 不产生 |

### 2.3 事件与状态

| 类型 | 可见性 | payload |
|---|---|---|
| `WOLF_VOTE_CAST` | `wolves` | `{ seat, target, confirmed }`（`target` 可为 `'abstain'`） |
| `WOLF_VOTE_CONFIRMED` | `wolves` | `{ seat }` |
| `WOLF_VOTE_REVEALED` | `wolves` | `{ votes, tied? }`（每项带 `confirmed`；`tied` 非空 → 进入重投） |
| `WOLF_KILL_CHOSEN` | `wolves` | `{ target }`（沿用） |

`GameState` 增加 `wolfVotes?: { seat, target, confirmed? }[]` 与 `wolfRunoff?: SeatId[]`；
计票只统计 `confirmed !== false` 的票。`WOLF_VOTE_REVEALED` 清空本轮票并设置/清除重投候选；
进入新一夜也会清空。

### 2.4 投影与编排

- `pending`：`wolf-vote` / `wolf-runoff`；`legalTargets` 分别是「存活非狼」与「并列者」。
- `nextActor`：从存活狼中按席位序（每夜轮换起点）找一名**尚未确认**的狼，供编排层推进/等待；
  它不是「必须轮到才能投」的限制：任何存活狼都可随时经路由提交选择或确认。
- 投影：存活狼在投票阶段得到 `wolfVoteOpen: true` 与 `wolfCandidates`
  （普通轮＝存活非狼，重投＝并列者）；票型通过狼可见的 `WOLF_VOTE_CAST { confirmed }`
  与 `WOLF_VOTE_CONFIRMED` 事件进入投影，界面区分「未确认」与「已确认」。
- 编排：AI 选择与确认可并发取得，玩家可随时通过路由选择/确认；全员确认或投票时限到即结算。
  投票时限到：有当前选择 → 自动提交 `WOLF_VOTE_CONFIRM`；没有选择 → 普通轮弃权，
  重投取第一个并列者。
- 界面：投票阶段显示**实时票型**，重投阶段只列并列者、没有弃权。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/shared/{actions,events,domain,schemas,project}.ts` | 新动作（含 `confirmed` / `WOLF_VOTE_CONFIRM`）、事件、相位、票型状态、pending |
| `src/engine/phases/night.ts` | `tallyWolfVotes` 与 `WOLF_VOTE` / `WOLF_VOTE_CONFIRM` handler |
| `src/engine/{transitions,apply}.ts` | 相位转移与票型折叠 |
| `src/server/{orchestrator,project/targets,routes/games,ai/agent}.ts` | 行动者、合法目标、输入兑现、脚本 AI |
| `src/client/components/NightAction.tsx` | 狼队投票界面（实时票型） |
| 测试 | `tests/engine/wolf-vote.test.ts` 等 |

## 4. 验收标准

1. 三狼各确认一票，唯一最高票成为 `WOLF_KILL_CHOSEN` 的目标，并推进到下一相位
2. 三人各投不同 → 平票，`WOLF_VOTE_REVEALED.tied` 非空且进入 `NIGHT_WOLF_RUNOFF`
3. 重投只能投并列者；投其他人返回 `INVALID_RUNOFF_TARGET` 且相位不变；重投不能弃权
4. 重投僵持（并列者各得一票）→ 取最小席位，对局能继续（不无限循环）
5. `WOLF_VOTE(confirmed: false)` 可反复改选，确认后锁定；只统计确认票，未确认不会结算。已确认后再选/确认 → `WOLF_VOTE_LOCKED`；无选择确认 → `NO_WOLF_VOTE`；投队友 → `WOLF_KILL_WOLF`；非狼 → `NOT_YOUR_TURN`
6. 票型事件（`WOLF_VOTE_CAST` / `WOLF_VOTE_CONFIRMED` / `WOLF_VOTE_REVEALED` / `WOLF_KILL_CHOSEN`）只对狼可见；好人的投影/事件流里没有 `WOLF_VOTE_*`
7. 玩家是狼时，可在投票阶段随时通过输入通道选择或确认，不逐票询问；等待开始后提交的未确认选择，到点由服务端自动确认当前选择（目标不变），没有选择则弃权（重投投并列者）
8. 界面在投票阶段显示实时票型并区分未确认/已确认；重投阶段只有并列者、没有弃权
9. 旧 `WOLF_KILL` 仍可推进（兼容），但产品流程只产生 `WOLF_VOTE`；HTTP 返回 `LEGACY_ACTION_DISABLED`

## 5. 边界

- **不做**：狼队语音；夜聊由 RFC-018 / RUL-14 的限时聊天室承担（可发任意条消息），本 RFC 不重定聊天规则。
- **不做**：好人阵营的技能投票（女巫/预言家仍是单人决策）。
- 兼容路径 `WOLF_KILL` 只用于旧回放与既有测试；HTTP 接口返回 `LEGACY_ACTION_DISABLED`，界面/AI 不产生它。

## 6. 实现记录（§8）

见下方 `## 8. Implementation Notes`。

### 8. Implementation Notes

| 项 | 结论 |
|---|---|
| 状态 | Implemented（2026-12-16 按 CR-013 / RUL-15 同步后，待复核） |
| 规则 | `RULES.md` §6 的 RUL-13（本 RFC 新增）以及后续 RUL-14 / RUL-15 / RUL-17（CR-012 / CR-013 / CR-015） |
| 契约变更 | RFC-001 / RFC-003 / RFC-010 标 `Spec changed`：动作表、相位表、事件流都多了狼队投票；本轮按 CR-013 / RFC-019 补 `confirmed`、`WOLF_VOTE_CONFIRM`、`WOLF_VOTE_CONFIRMED` 契约 |
| 兼容 | `WOLF_KILL` 保留为直接下刀路径（旧回放与既有测试），产品流程只用 `WOLF_VOTE` |

**偏离与决定**

| # | 决定 | 为什么 |
|---|---|---|
| D-1 | 重投僵持时取**最小席位** | 三狼各执一词会永远投下去；用户选择「直到分出结果」，必须有终止条件 |
| D-2 | 票型**实时**可见 | 用户选择；方便跟随队友，代价是少了表态压力 |
| D-3 | 唱票事件只对狼可见 | 好人知道狼队票型等于泄露夜间决策 |
| D-4 | `WOLF_KILL` 不删除 | 旧回放要能重放；删除会让历史事件流不可读 |

**验证（实跑，2026-12-16）**

```
pnpm typecheck → exit 0
pnpm lint → exit 0
pnpm format:check → exit 0
pnpm exec vitest run --project unit → 98 files / 894 tests
```

本轮未改 UI、未跑 e2e（按 lead 范围只跑 typecheck 与受影响测试）。

**已知缺口**

- TEST-STRATEGY 的 RFC-017 小节是在同一批次补的（先写代码、后补计划），违反硬规则 3 的时序；
  已在 `CHANGE-REQUEST-011` 记录，后续变更恢复「先计划后实现」。

### 8.1 Round 1 回应（Review）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-216** | 默认模型路径仍产出 `WOLF_KILL` | `toAction` 在 `NIGHT_WOLVES` **与 `NIGHT_WOLF_RUNOFF`** 都把 `kill` 翻译成 `WOLF_VOTE`；补两个相位的用例 |
| **C-217** | 路由仍接受旧 `WOLF_KILL`，单狼可替全队决定 | HTTP 层返回 400 `LEGACY_ACTION_DISABLED`；引擎保留仅用于旧回放。`LEGACY_ACTION_DISABLED` 进 `ApiErrorCode` |
| **C-218** | `wolfVotes` / `wolfRunoff` 跨夜残留 | 进入新一夜时清空；补 applyEvent 级用例 |
| **C-219** | 可见性/玩家狼票/界面票型/等待态无测试 | 新增 `tests/server/wolf-vote-visibility.test.ts`、orchestrator 玩家狼票用例、界面票型与等待态用例；引擎测试断言投票事件 `visibleTo: 'wolves'` |
| **C-220** | 界面票型不实时的两处根因 | 票型按「当前轮」计算（唱票后重置）；投影只对**存活狼**给出 `wolfVoteOpen` / `wolfCandidates`；玩家投完后保留只读面板显示「等待队友」 |
| **B-N1** | 重投相位被 `phaseAllows('kill')` 拦住，默认路径每局都会停在重投 | 放行 `NIGHT_WOLF_RUNOFF`；补「LLM 形状的决策在重投也能翻译并跑完」的编排级用例 |
| **N-3** | `LEGACY_ACTION_DISABLED` 不在错误码里 | 已补 |
| **N-5** | `isPlayerPhase` 清单漏重投 | 已补 |

### 8.2 实时票型（2026-11-23）

- 投票界面显示 `已投 x/y 票` 与每一条 `seat → target`，待投票的狼可以跟票。
- AI 狼的票之间可由 `HOWL_WOLF_VOTE_DELAY_MS` 设置间隔（RUL-15 改版后默认 0），
  显式设置时用于演示票型逐条出现；e2e 为 0。

### 8.3 先手每夜轮换

按 RUL-15 自由投票后，编排层的 `nextActor` 仍从 `day % 狼数` 开始寻找尚未确认的狼：
1 号狼不再永远先拿到输入窗口，其他存活狼仍可随时经路由选择/确认并看着票型跟票。

### 8.4 规格同步：RUL-15 自由选择 + 确认（2026-12-16，CR-013 / RFC-019）

- **来源与权威**：`CHANGE-REQUEST-013`（Accepted，Q-013-1 选 (a) 自动确认当前选择；Q-013-2 只统计确认票）
  与 `RUL-15`；`RUL-14` 的「投票超时按弃权」已按 CR-013 修订为引用 RUL-15 / RUL-17，
  `RFC-018` 的超时文案同步，冲突 **C-250** 标为已修复待复核。
- **契约**：`WOLF_VOTE` 增加 `confirmed?: boolean`（省略按 `true`，旧调用兼容）；
  新增 `WOLF_VOTE_CONFIRM`；`WOLF_VOTE_CAST` payload 带 `confirmed`，新增
  `WOLF_VOTE_CONFIRMED { seat }`（`wolves`）；`wolfVotes` 项带 `confirmed?`。
  未确认的选择可改、确认后不可改；只统计已确认票，全员确认立即结算；
  到点未确认者自动确认当前选择，没有选择才弃权（重投不能弃权）。
- **Round 3 修复**：`playerAction` 的投票超时分支不再读进入等待前的旧 `ctx`，
  改为重读最新 `state.wolfVotes` 再决定 `WOLF_VOTE_CONFIRM`（B-R3-3 / P-TIMEOUT）；
  补永久回归锁：未确认票计票过滤（`tallyWolfVotes`）、`WOLF_VOTE_CONFIRMED` 的狼 / 民 / 死者
  可见性与投影矩阵、普通轮和重投的「等待开始后写入未确认票 → 超时自动确认原目标」
  （B-R3-4 / M-R3-1 ~ M-R3-3）。
- **正文收口**：删除旧规格中已不存在的重复投票拒绝码，改正为 `WOLF_VOTE_LOCKED` /
  `NO_WOLF_VOTE` / `WOLF_KILL_WOLF` / `NOT_YOUR_TURN`；`Rules` 头补 RUL-14 / 15 / 17，
  §2.1–§2.4、AC-5/7/8、§5、Rules 头与 §8 全部同步到 RUL-15 / RFC-018 / RUL-17。
