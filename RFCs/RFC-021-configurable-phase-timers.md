# RFC-021 · 可配置的阶段倒计时

**Features**: F5, F9
**Depends on**: RFC-012, RFC-018, RFC-019, RFC-020
**Rules**: RUL-14, RUL-15, RUL-17, RUL-18, RUL-19, RUL-22, RUL-23
**Complexity**: Small

---

## 1. 摘要

所有需要等待玩家/AI 的阶段时长由服务端统一配置，默认值翻倍；
服务端实际等待与前端倒计时共用同一份配置。

现行规格（含后续 delta）：**19 个环境变量 → 21 个有时长的相位**；6 个自动结算 / 终局相位不显示倒计时。
RFC-022 的 9 个警长 / 警徽相位、RFC-024 的遗言与 CR-020 的限时结算 / 门闸计时都已并入本 RFC，见 §2.1。

## 2. 设计

- `src/server/config/phase-timers.ts` 定义 `PhaseTimers`（19 个字段）与 `DEFAULT_PHASE_TIMERS`；
- `loadPhaseTimers()` 从环境变量读取 19 个 `HOWL_*_MS` 变量，非法值（非有限数或 ≤ 0）抛错；
- `src/server/index.ts` 在监听端口之前调用 `loadPhaseTimers()`；非法配置抛错、进程非零退出（AC5）；
- `timeoutForPhase()` 是相位 → 毫秒的唯一映射：21 个有时长的相位返回毫秒，6 个自动相位返回 `null`；
- 编排层等待玩家输入、`GET /api/games/:id` 的 `timer` 字段都调用它。`phaseTimer()` 的起点取进入当前相位的
  最近事件，第一夜退回 `GAME_STARTED`；`startedAtOverride` 用于按门闸放行时刻重算（见 §2.1 CR-020）；
- 前端不再本地假设 60 秒：`App` 用 `timer.totalSeconds` / `timer.remainingSeconds`，`NightAction`
  讨论面板用服务端 `currentRemaining`。

### 2.1 后续 delta（CR-016 / RFC-022、CR-018 / RFC-024、CR-020）

- **CR-016 / RFC-022**：新增 9 个警长 / 警徽 / 移交相位计时配置（8 个 `HOWL_SHERIFF_*_MS` 与
  `HOWL_BADGE_TRANSFER_MS`，共 9 个），全部默认 120 秒并进入 `timeoutForPhase` 与 §3 的 19 个环境变量表。
  `DAY_SHERIFF_RESULT` 是自动相位，不显示倒计时。
- **CR-018 / RFC-024**：新增 `HOWL_LAST_WORDS_MS`（默认 120 秒），`DAY_LAST_WORDS` 纳入
  `timeoutForPhase`；每位发言人结束 / 跳过（`LAST_WORDS` / `LAST_WORDS_SKIPPED`）后重新计时。
- **CR-020 / RUL-22**：限时阶段到点用 `timeoutActionFor` 的合法默认动作结算，不再等不返回的 AI 决策；
  `prefetchVotes` 与单次 AI 决策带 `withDeadline`，迟到结果不得提交。
- **CR-020 / RUL-23**：真人回合在 TurnGate 放行（语音播完、阻塞弹窗关闭、输入区可操作）后才按完整阶段
  时长起算，`startedAtOverride` 不扣此前等待；尚未 ready 时 `GET /api/games/:id` 的 `timer` 返回整轮
  时长，ready 后从 `TurnGate.startedAtFor` 的放行点起算。
- **逐发言人重置**：`DAY_SPEECH` / `DAY_PK_SPEECH` 在 `SPEECH` / `SPEECH_SKIPPED` 后、`DAY_LAST_WORDS`
  在 `LAST_WORDS` / `LAST_WORDS_SKIPPED` 后、`DAY_SHERIFF_SPEECH` / `DAY_SHERIFF_PK` 在
  `SHERIFF_SPEECH` / `SHERIFF_SPEECH_SKIPPED` 后，按当前发言人重新拿满整轮。

## 3. 环境变量与默认值

| 变量 | 默认（毫秒） | 相位 |
|---|---:|---|
| `HOWL_WOLF_CHAT_MS` | 100000 | `NIGHT_WOLF_CHAT` |
| `HOWL_WOLF_VOTE_MS` | 20000 | `NIGHT_WOLVES`, `NIGHT_WOLF_RUNOFF` |
| `HOWL_SEER_MS` | 120000 | `NIGHT_SEER` |
| `HOWL_WITCH_MS` | 120000 | `NIGHT_WITCH` |
| `HOWL_HUNTER_SHOOT_MS` | 120000 | `NIGHT_HUNTER_SHOOT`, `DAY_HUNTER_SHOOT` |
| `HOWL_DAY_SPEECH_MS` | 120000 | `DAY_SPEECH` |
| `HOWL_PK_SPEECH_MS` | 120000 | `DAY_PK_SPEECH` |
| `HOWL_DAY_VOTE_MS` | 120000 | `DAY_VOTE` |
| `HOWL_DAY_VOTE_RUNOFF_MS` | 120000 | `DAY_VOTE_RUNOFF` |
| `HOWL_SHERIFF_SIGNUP_MS` | 120000 | `DAY_SHERIFF_SIGNUP` |
| `HOWL_SHERIFF_SPEECH_MS` | 120000 | `DAY_SHERIFF_SPEECH` |
| `HOWL_SHERIFF_WITHDRAW_MS` | 120000 | `DAY_SHERIFF_WITHDRAW` |
| `HOWL_SHERIFF_VOTE_MS` | 120000 | `DAY_SHERIFF_VOTE` |
| `HOWL_SHERIFF_PK_MS` | 120000 | `DAY_SHERIFF_PK` |
| `HOWL_SHERIFF_RUNOFF_MS` | 120000 | `DAY_SHERIFF_RUNOFF` |
| `HOWL_BADGE_TRANSFER_MS` | 120000 | `DAY_BADGE_TRANSFER` |
| `HOWL_SHERIFF_ORDER_MS` | 120000 | `DAY_SHERIFF_ORDER` |
| `HOWL_SHERIFF_FINAL_SPEECH_MS` | 120000 | `DAY_SHERIFF_FINAL_SPEECH` |
| `HOWL_LAST_WORDS_MS` | 120000 | `DAY_LAST_WORDS` |

全部变量都必须是正数毫秒；未设置或空字符串时使用默认值。逐变量的正向 / 非法值覆盖由
`tests/server/phase-timer.test.ts` 锁定（含 RFC-022 的 9 个与 `HOWL_LAST_WORDS_MS`）。

## 4. 验收标准

1. 不设环境变量时使用表中默认值：`loadPhaseTimers({})` 的 19 个字段逐项等于 §3 表（`HOWL_WOLF_CHAT_MS` 100000、`HOWL_WOLF_VOTE_MS` 20000、其余 120000）；21 个有时长的相位在 `phaseTimer` 中上限一致；6 个自动 / 终局相位（`LOBBY`、`NIGHT_RESOLVE`、`DAY_SHERIFF_RESULT`、`DAY_ANNOUNCE`、`DAY_LYNCH`、`FINISHED`）的 `timeoutForPhase` / `phaseTimer` 为 `null`。
2. 设置任一环境变量后，`loadPhaseTimers` / `timeoutForPhase` / `phaseTimer` 的对应值变化；原 9 个 `HOWL_*_MS` 每个都有正向 + 非法值 table-driven 锁（含 `HOWL_SEER_MS`）；`GameLoop` 用 env 装配 `phaseTimers`，实际等待的 `input.read({ timeoutMs })` 随 env 变化（`HOWL_DAY_SPEECH_MS=37000` → 37000）。
3. 自动结算相位不显示倒计时：6 个自动 / 终局相位（含 `DAY_SHERIFF_RESULT`）的 `timeoutForPhase` / `phaseTimer` 为 `null`，且 21 + 6 个相位恰好覆盖全部 27 个 `PHASES`。
4. 第一夜、后续夜晚、PK、重投都使用各自相位配置：第一夜从 `GAME_STARTED` 起算，后续夜晚用新的 `PHASE_CHANGED` 起点；`DAY_PK_SPEECH` 只读 `HOWL_PK_SPEECH_MS`、`DAY_VOTE_RUNOFF` 只读 `HOWL_DAY_VOTE_RUNOFF_MS`（分别用与 `HOWL_DAY_SPEECH_MS` / `HOWL_DAY_VOTE_MS` 不同的 override 区分）；白天发言、PK 发言、遗言、警长竞选发言按当前发言人重新计时。
5. 非法环境变量会在启动入口明确失败，而不是静默回退：`src/server/index.ts` 在监听端口前调用 `loadPhaseTimers()`，非法值让启动进程非零退出并指出变量名（不再出现先监听、开局后才 500 / console.error）。
6. CR-016 / RFC-022 delta：9 个警长 / 警徽 / 移交相位默认 120 秒；9 个警长变量（8 个 `HOWL_SHERIFF_*_MS` + `HOWL_BADGE_TRANSFER_MS`）可覆盖并作用于 `timeoutForPhase` / `phaseTimer`，非法值抛错；`DAY_SHERIFF_RESULT` 无倒计时。
7. CR-018 / RFC-024 delta：`DAY_LAST_WORDS` 默认 120 秒，`HOWL_LAST_WORDS_MS` 可覆盖，非法值抛错；每名遗言发言人结束 / 跳过（`LAST_WORDS` / `LAST_WORDS_SKIPPED`）后重新计时。
8. CR-020 / RUL-22 delta：限时阶段到点必须用 `timeoutActionFor` 的合法默认动作结算，不等不返回的 AI 决策；白天发言、PK、白天投票、重投、预言家、女巫、狼队投票 / 重投的到点默认动作确定；`prefetchVotes` 与单次 AI 决策的 `withDeadline` 保证迟到结果不再生效。
9. CR-020 / RUL-23 delta：真人回合在门闸放行后按完整阶段时长起算（`startedAtOverride`）；`GET /api/games/:id` 的 `timer` 尚未 ready 时返回整轮时长，ready 后从 `TurnGate` 放行点起算并随 env override 变化。
10. 前端只用服务端计时：`App` 在服务端 `totalSeconds=120` / `remainingSeconds=90` 时显示 90（不是本地假设的 60）；`NightAction` 的夜间讨论面板显示 `currentRemaining`（不是本地 `chatSeconds=100`）。

## 5. Implementation Notes

- `phaseTimer()` 的起点取进入当前相位的事件，第一夜退回 `GAME_STARTED`；
- 前端不再本地假设 60 秒，夜间讨论面板也使用服务端剩余秒数。

### CHANGE-REQUEST-016 / RFC-022

CHANGE-REQUEST-016 / RFC-022：新增 9 个竞选/移交相位的倒计时配置。

### CR-020（2026-12-15）

计时不再只是一条显示值：`prefetchVotes` 与单次 AI 决策都带 `withDeadline`，到点用
`timeoutActionFor` 的合法默认动作结算，迟到结果不再提交；真人输入超时改为门闸放行后
重新按完整阶段时长起算（不扣语音/阻塞弹窗时间）。`GET /api/games/:id` 的 timer 在
玩家尚未 ready 时返回整轮时长，放行后用 `phaseTimer(..., startedAtOverride)` 计算。

### Round 1 阻塞修复（C-291 ~ C-296，2026-12-17）

- **AC5 / C-291**：`src/server/index.ts` 在监听端口前调用 `loadPhaseTimers()`，非法 env 直接抛错、进程非零退出。
  新增 `tests/server/startup.test.ts`（3 例）：真实入口在 `HOWL_DAY_SPEECH_MS=abc` / `HOWL_SEER_MS=0` /
  `HOWL_SHERIFF_SIGNUP_MS=-5` 时 exit 1 且 stderr 指出变量名。
- **AC2 / C-292**：`tests/server/phase-timer.test.ts` 为 9 个原 env 逐项加正向 + 非法值 table-driven 覆盖
  （含 `HOWL_SEER_MS`）；`tests/server/game-loop.test.ts` 锁 `HOWL_DAY_SPEECH_MS=37000` 时 `GameLoop` 的
  `input.read({ timeoutMs })` 为 37000。
- **AC4 / C-293**：`DAY_PK_SPEECH` / `DAY_VOTE_RUNOFF` 用 37s vs 30s 的 override 只读各自 env；PK 两位
  发言人各自重置 / 跳过重置 + 警长竞选发言重置都有永久锁。
- **AC5 Notes / C-294**：`tests/client/app.test.tsx` 锁服务端 `totalSeconds=120` / `remainingSeconds=90`
  显示 90（不是本地 60）；`tests/client/shoot.test.tsx` 锁 `currentRemaining=42` 覆盖本地 `chatSeconds=100`；
  `tests/server/turn-gate.test.ts` 锁未 ready 的 `/timer` 与主视图返回整轮 120，ready 后按 env override
  从门闸放行点起算 37。
- **AC3 / C-295**：自动相位清单补 `DAY_SHERIFF_RESULT`；21 + 6 个相位与 `PHASES` 全量分区断言。
- **DOC / C-296**：§2.1 / §3（19 env）/ §4（10 AC，含 CR-016 / RFC-024 / CR-020 delta）/ Rules 头补齐；
  `TEST-STRATEGY.md` RFC-021 小节重写为 10 AC / 10 行（总览 349 / 271 → 354 / 276）；新增
  `tests/server/timeout-action.test.ts` 锁 `timeoutActionFor` 的逐相位默认动作。
- 验证：`pnpm typecheck` exit 0；`pnpm exec vitest run --project unit --project client --maxWorkers=2`
  **130 files / 1273 tests passed**；本轮未跑 e2e（只改计时配置、测试与文档）。
- 反向探针（临时改源码后按文件备份恢复，SHA-256 一致）：去掉启动校验、隐藏 `HOWL_SEER_MS`、
  `GameLoop` 空 env、PK / 重投读错字段、去掉 PK 逐发言人重置、给 `DAY_SHERIFF_RESULT` 加倒计时、
  App 忽略服务端 remaining、`NightAction` 忽略 `currentRemaining`、未 ready 用 `startedAt=0`
  均至少 1 failed（M1–M10）。
