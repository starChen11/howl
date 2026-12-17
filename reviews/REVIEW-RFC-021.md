# REVIEW-RFC-021 · 可配置的阶段倒计时

- **评审日期**：2026-12-17
- **评审对象**：HEAD `d17fce1`；RFC-021 实现 `6539bc2`（2026-11-24），后续相关提交 `1f9d752`（CR-016 / RFC-022 9 个新相位）、`64888a4`（CR-020）、`bebb363`（RFC-022）、`26e6fb0`（RFC-024）
- **评审依据**：`PRD.md`（Product Type / FR-4 / FR-6 / FR-48 / RUL-17）、`FEATURES.md`（F5 / F9 / F62 / F64）、`RULES.md`（RUL-14 / 15 / 17 / 18 / 19 / 22 / 23、TEST-1、ARCH-1）、`RFCs/RFC-021-configurable-phase-timers.md`、`TEST-STRATEGY.md`（RFC-021 小节）、`changes/CHANGE-REQUEST-015.md`、`016`、`020`
- **评审方式**：全新上下文；只读仓库并实跑，没有参与 RFC-021 的实现；没有 `git commit`
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-17

### 1. STEP 0 · 门禁实跑

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`，HEAD `d17fce1`。开始与探针全部恢复后 `git status --porcelain` 均为空（仅本轮新增两份评审文档后非空）。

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
✓ 158 modules transformed.
✓ built in 111ms
vite v8.3.8 building ssr environment for production...
✓ 83 modules transformed.
dist/server/index.js  337.17 kB │ gzip: 96.30 kB
✓ built in 31ms（exit 0）

$ pnpm test
 Test Files  128 passed (128)
      Tests  1230 passed (1230)
 Test Files  7 passed (7)
      Tests  35 passed (35)                    # meta
（unit + client 128 files / 1230 tests；meta 7 files / 35 tests；exit 0）

$ pnpm exec vitest run --project unit --coverage
 Test Files  105 passed (105)
      Tests  1006 passed (1006)
All files        |   95.53 |    88.75 |   98.63 |   96.56 |
（语句 95.53 / 分支 88.75 / 函数 98.63 / 行 96.56；exit 0）

$ pnpm test:e2e
  23 passed (4.8m)
（Chromium + Firefox；exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=2 --seed=42 --out=/tmp/rfc021-selfplay
跑完 2 局：成 2 / 败 0；狼人胜率 100.0%；平均 182.5 条事件、0.1 秒
（exit 0）
```

门禁本身全绿；下面的探针说明其中若干 AC 没有能打红的测试锁。

### 2. Product Type 与检查范围

`PRD.md:20-22` 写明 **game（主）+ web app（交付形态）**。本轮按游戏核心循环、状态机与回放、严格视野、浏览器主路径、门禁与测试检查。

PRD 显式跳过项本轮同样 N/A：平台认证（主机 / 移动商店）、帧预算与目标硬件、手柄等专用输入设备、存档 / 读档与版本化、账号与登录、按资源的授权、SEO、离线可用 / 多端同步。本 RFC 只改计时配置，没有新增布局、焦点或无障碍契约。

### 3. 逐条验收标准：哪个测试会红？

| AC | 判定 | 行为与「会红」证据 |
|---|---|---|
| 1 不设环境变量时使用表中默认值 | **PASS** | `tests/server/phase-timer.test.ts:32-59` 枚举 21 个有时长的相位并断言 100 / 20 / 120 秒；`:98-111` 断言缺失的默认值；`src/server/config/phase-timers.ts:31-51` 的实现默认值逐项一致（含 9 个 sheriff 相位与 `lastWordsMs`）。**M1** 把 `daySpeechMs` 默认 120000 → 60000，`phase-timer.test.ts` **4 failed / 50 passed**。注意 RFC §3 表本身没有列 9 个 sheriff 与遗言变量（见 B6）。 |
| 2 设置任一变量后，实际等待与界面倒计时都变化 | **FAIL（回归锁缺失）** | 9 个原变量里只有 `HOWL_DAY_SPEECH_MS` 有正向覆盖；`HOWL_DAY_VOTE_MS` 只有非法值用例；另 7 个（`HOWL_WOLF_CHAT_MS` / `HOWL_WOLF_VOTE_MS` / `HOWL_SEER_MS` / `HOWL_WITCH_MS` / `HOWL_HUNTER_SHOOT_MS` / `HOWL_PK_SPEECH_MS` / `HOWL_DAY_VOTE_RUNOFF_MS`）根本没有出现在 `tests/`。**M2** 隐藏 `HOWL_SEER_MS` 的读取（`phase-timers.ts:67`）→ unit+client **128 files / 1230 tests 全绿**。**M8** 让 `GameLoop.run` 的 `loadPhaseTimers()` 变成 `loadPhaseTimers({})`（env **不进入实际等待**）→ 同样 **128 / 1230 全绿**。界面的服务端倒计时也没有锁（见 B4）。对实现代码的阅读确认 `orchestrator.ts:588,1289` 走 `timeoutForPhase`、`game-loop.ts:68` 读取 env；但没有任何永久测试会在 env 失效或实际等待不跟随 env 时变红。 |
| 3 自动结算相位不显示倒计时 | **FAIL（缺一个自动相位）** | `phase-timer.test.ts:61-66` 只列 `NIGHT_RESOLVE` / `DAY_ANNOUNCE` / `DAY_LYNCH` / `FINISHED` / `LOBBY`，没有 RFC-022 新增的自动相位 **`DAY_SHERIFF_RESULT`**。**M5** 给 `DAY_SHERIFF_RESULT` 加 `case → 120 秒` 后 unit+client **128 / 1230 全绿**。当前 6 个自动相位里 5 个有锁。 |
| 4 第一夜、后续夜晚、PK、重投都使用各自相位配置 | **FAIL（PK / 重投不可区分）** | 第一夜从 `GAME_STARTED` 起算有锁（`phase-timer.test.ts:21-30`）；后续夜晚用新的 `PHASE_CHANGED` 有锁（`:68-83`）。但没有测试能区分 `DAY_PK_SPEECH` 是否读了 `pkSpeechMs`、`DAY_VOTE_RUNOFF` 是否读了 `dayVoteRunoffMs`：两者默认都是 120 秒，没有对应 env 覆盖。/ **M3** 把 `DAY_PK_SPEECH` 改成 `timers.daySpeechMs` → `phase-timer.test.ts` **54 / 54 全绿**；**M4** 把 `DAY_VOTE_RUNOFF` 改成 `timers.dayVoteMs` → **54 / 54 全绿**。`timer.ts:51` 的 `DAY_PK_SPEECH` 逐发言人重置也没有锁：**M9** 从该条件去掉 `DAY_PK_SPEECH` → `phase-timer.test.ts + speech.test.ts` **65 / 65 全绿**。 |
| 5 非法环境变量会让启动明确失败，而不是静默回退 | **FAIL（行为不满足）** | 启动时没有任何代码调用 `loadPhaseTimers()`（`src/server/index.ts` 无此调用；只有 `game-loop.ts:68` 在 `run()` 的 try 内、以及请求内 `routes/games.ts:109` 调用）。实跑见 §4 P-ENV：`HOWL_DAY_SPEECH_MS=abc` 下服务照常监听，health/session/create/play 全部 200/201/202；`GET /api/games/:id` 才 500，game-loop 仅 `console.error` 后结束。也就是说不是「启动明确失败」，而是**启动成功、开局成功、随后卡住**。现有非法值用例（`phase-timer.test.ts:133-138,168-178`）只直接调用 `loadPhaseTimers`，没有启动路径用例。 |

#### Implementation Notes 中的 delta 核对

| 声明 | 代码 / 测试 |
|---|---|
| `phaseTimer()` 起点取进入当前相位的最近事件，第一夜退回 `GAME_STARTED` | 实现 `src/server/project/timer.ts:35-46` 成立，第一夜测试 `phase-timer.test.ts:21-30` 有牙；后续夜测试 `:68-83` 有牙。 |
| 前端不再本地假设 60 秒，夜间讨论面板也用服务端剩余秒数 | 代码确实读 `next.timer.remainingSeconds`（`App.tsx:108-129`）并传 `currentRemaining` 给 `NightAction`（`App.tsx:842`、`NightAction.tsx:68-80`）；**但没有任何 client 测试会因此变红**（M6 / M7）。 |
| CR-016 / RFC-022：新增 9 个警长 / 移交相位倒计时配置 | 实现 `phase-timers.ts:74-90,119-136` 齐全；`phase-timer.test.ts:141-179` 对 9 个 env 的正向覆盖 + 非法值有锁（这是 RFC-022 Round 1 的 B3 修复）。本 RFC 的 §3 表没有把这些写进去。 |
| CR-020：`prefetchVotes` / 单次 AI 决策带 `withDeadline`，到点按 `timeoutActionFor` 合法默认结算，迟到结果不提交；门闸放行后重新按完整时长起算；未 ready 时 timer 返回整轮时长 | 代码在 `orchestrator.ts:541-580, 609-670, 444-487, 1289-1292`；`turn-gate.test.ts:160-206` 锁了「ready 后 /timer 与主视图都是 120 且 startedAt 一致」。**没有锁的**：未 ready 时返回整轮时长（**M10** 把 `routes/games.ts:116` 的 `startedAt ?? Date.now()` 改成 `startedAt ?? 0` → unit+client **128 / 1230 全绿**）；`timeoutActionFor` 的逐相位默认动作本身（`grep timeoutActionFor tests` = 0，只有一个 `DAY_VOTE` 永不返回的集成用例 `playtest-regressions.test.ts:122-165`）；迟到成功后不得提交（无直接用例）。 |

### 4. 行为探针（未改仓库文件）

**P-ENV（AC5 的启动实跑）**：构建后以 `PORT=3987 HOWL_FAKE_AI=1 HOWL_DAY_SPEECH_MS=abc node dist/server/index.js` 启动：

```text
GET  /api/health                         → 200 {"ok":true}
GET  /api/session                        → 200 {"sessionId":"...","games":[]}
POST /api/games                          → 201 {"gameId":"...","seed":1,"playerSeat":1,"version":1}
POST /api/games/<id>/play                → 202 {"started":true}
GET  /api/games/<id>                     → 500 {"statusCode":500,...,"message":"环境变量 HOWL_DAY_SPEECH_MS 必须是正数毫秒，收到 abc"}
server log                               → [game-loop] 推进失败 ... Error: 环境变量 HOWL_DAY_SPEECH_MS 必须是正数毫秒，收到 abc
```

即服务正常启动并接受开局，随后 game-loop 在 `run()` 的 try 内抛出、被 `catch` 记日志后结束；GET 请求才因 `viewTimer → loadPhaseTimers` 抛 500。AC5 的「启动明确失败」没有发生。

### 5. 变异探针

探针均先备份源文件到 `/tmp/rfc021-probes/`，改前断言目标串恰好 1 处；跑后从文件备份 `cp` 恢复并核对 SHA-256。没有使用 `git checkout` / `git restore`，没有提交。恢复后 `git status --porcelain` 为空，7 个源码文件 SHA-256 与探针前一致（见 §7）。

| 探针 | 注入（均已断言目标唯一） | 结果 | 判定 |
|---|---|---|---|
| **M1** | `src/server/config/phase-timers.ts:37` `daySpeechMs: 120_000` → `60_000` | `tests/server/phase-timer.test.ts` **4 failed / 50 passed（54）** | 默认值有牙（AC1 PASS） |
| **M2** | `phase-timers.ts:67` 隐藏 `HOWL_SEER_MS` 读取，改用默认值 | unit+client **128 files / 1230 tests 全绿** | AC2 环境变量覆盖无锁 |
| **M3** | `phase-timers.ts:112-113` `DAY_PK_SPEECH` 返回 `daySpeechMs` 而非 `pkSpeechMs` | `phase-timer.test.ts` **54 / 54 全绿** | AC4 PK 配置无区分力 |
| **M4** | `phase-timers.ts:116-117` `DAY_VOTE_RUNOFF` 返回 `dayVoteMs` 而非 `dayVoteRunoffMs` | `phase-timer.test.ts` **54 / 54 全绿** | AC4 重投配置无区分力 |
| **M5** | `phase-timers.ts:139` 前插入 `DAY_SHERIFF_RESULT → timers.daySpeechMs`（自动相位显示倒计时） | unit+client **128 / 1230 全绿** | AC3 自动相位缺锁 |
| **M6** | `src/client/App.tsx:119` `const server = Math.max(0, next.timer.remainingSeconds)` → `next.timer.remainingSeconds === 0 ? 0 : 60`（前端忽略服务端剩余秒） | `--project client` **23 files / 224 tests 全绿** | 前端服务端 timer 无锁（AC5 / Notes） |
| **M7** | `src/client/components/NightAction.tsx:74-75` 恒用本地 `chatSeconds - elapsed`，忽略 `currentRemaining` | `--project client` **23 files / 224 tests 全绿** | 夜间讨论面板服务端秒数无锁 |
| **M8** | `src/server/game-loop.ts:68` `loadPhaseTimers()` → `loadPhaseTimers({})`（实际等待不读 env） | unit+client **128 / 1230 全绿** | AC2「实际等待」无锁 |
| **M9** | `src/server/project/timer.ts:51` 去掉 `DAY_PK_SPEECH` 的逐发言人重置分支 | `phase-timer.test.ts + speech.test.ts` **65 / 65 全绿** | PK 逐发言人重置无锁 |
| **M10** | `src/server/routes/games.ts:116` `startedAt ?? Date.now()` → `startedAt ?? 0`（未 ready 时不再返回整轮） | unit+client **128 / 1230 全绿** | CR-020「未 ready 返回整轮」无锁 |

### 6. 评审维度

#### 6.1 RFC Adherence — **NEEDS WORK**

- AC5 行为不成立（B1）；AC2 / AC3 / AC4 的「可配置」与「各自相位」停留在默认值相同、无法区分（B2 / B3 / B5）；前端服务端倒计时（Implementation Notes）没有回归锁（B4）。
- RFC 正文与 AC 仍停在 2026-11-24 的 5 条旧规格：§3 只有 9 个原变量，缺 RFC-022 的 9 个 `HOWL_SHERIFF_*` / `HOWL_BADGE_TRANSFER_MS` 与 RFC-024 的 `HOWL_LAST_WORDS_MS`；§5 只追加了短笔记，没有把 CR-020 的 RUL-22 / RUL-23 行为写成 AC；Rules 头只有 `RUL-14, RUL-15, RUL-17`，没有 `RUL-18 / 19 / 22 / 23`。TEST-STRATEGY 的 RFC-021 小节仍是 5 行：AC2 标 `planned`（「后续补」）但实际已有部分用例，AC5 标 `client existing` 但不存在该 client 断言，也没有 CR-016 / RFC-024 / CR-020 delta 的行（B6）。
- 代码实现与实现 Notes 的大部分主路径相符（默认值、相位起点、`startedAtOverride`、9 个 sheriff 相位）；未发现额外的越界功能。

#### 6.2 RULES Compliance — **NEEDS WORK**

- **TEST-1**：AC2 / AC3 / AC4 / AC5 的回归锁如上缺失；`TEST-STRATEGY.md:676-686` 与真实 `tests/` 不符（AC2 planned、AC5 client existing）。
- **RUL-17 / RUL-22 / RUL-23**：行为代码路径存在（`timeoutForPhase` 唯一映射、`withDeadline`、`timeoutActionFor`、门闸放行后重计），但 `RUL-17` 的「全部可用环境变量覆盖」缺少永久测试；`loadPhaseTimers` 在启动时不校验，违反 AC5 的「启动明确失败」。
- **TEST-5**：typecheck / lint / test / e2e 全绿（见 §1）；**TEST-2** 覆盖率 95.53 / 88.75 / 98.63 / 96.56 达标。
- **ARCH-1 / ARCH-2 / SEC-5**：计时只改服务端 / 客户端读 `timer`，引擎未引入时钟或 IO，未见违反。

#### 6.3 Security — **PASS**

`loadPhaseTimers` 只接受正有限数并抛错（`phase-timers.ts:53-61`）；错误只含环境变量名与收到的字面值，不含密钥。`GET /api/games/:id` 的 `timer` 仍是公开倒计时信息，不携带身份/私有事实。没有新增输入面、注入点或越权。`?` 500 的原始错误消息可能暴露配置变量名（非敏感、非阻塞），与本 RFC 安全面无关。

#### 6.4 Performance — **PASS**

`phaseTimer` 为事件流线性扫描；一次 `loadPhaseTimers()` 只做少量 env 读取；没有 N+1、无界请求或新的网络调用。未发现由本 RFC 引入的性能退化。

#### 6.5 Maintainability — **NEEDS WORK**

- 缺锁是主问题（同 §6.1 / §6.2）；另外 `orchestrator.ts:1289` 用 `?? 120_000` 作为 `timeoutForPhase` 的兜底，以及 `driveWolfChat` 的 `deps.wolfChatMs ?? 100_000`（`:1595`），给「唯一映射」留了第二个默认值入口；当前可行动相位都能命中映射，属非阻塞的维护隐患。
- RFC / TEST-STRATEGY / RULES 头的同步仍需实现会话（或 `/manage-changes`）处理，不应由评审静默改代码。
- 未发现无用 import 或新死代码；运行时代码风格与命名遵守现有约定。

### 7. 探针恢复证据

```text
407a05418e137112c1b073e90290c2aee65862ad754b70d4360e0803da6144a7  src/server/config/phase-timers.ts
27e7e29e19890efc7e9488588f372612a4ff4a24c01d49c64463995380a11c06  src/server/project/timer.ts
7243aaf9dd24b5d4bb79db24023b977b32a9a6f3692f545b78dcd20e03f37ecd  src/server/orchestrator.ts
cf4791ec498721e6d121b988113183ce26fc44c6c6374c5d773f76fa797c32ce  src/server/routes/games.ts
2993d85254730e0e024829d9e83243d2cecfeab515569af0262dba229fcbfe5f  src/client/App.tsx
6057799d895f5a74f05682c3773e92797854898d6210418f36b111282d87cb36  src/client/components/NightAction.tsx
55b93a00c65e0bdc6d7374df25c1ae1c87fafbc0ad9748aef680a8320805520e  src/server/game-loop.ts
```

探针后 `git status --porcelain` 为空（写入本评审与 RFCS 状态之前）；随后复跑 `pnpm test` 得 unit+client **128 files / 1230 tests** + meta **7 files / 35 tests**，`pnpm format:check` exit 0。无 commit。临时脚本 / 备份仅在 `/tmp/rfc021-probes/`。

### 8. Blocking Issues

1. **B1（阻塞，AC5）— 非法环境变量不会让启动明确失败。** `loadPhaseTimers()` 在服务入口从未被调用；`GameLoop.run` 在 `try` 内读到非法 env 后只 `console.error` 并结束，`/play` 已经 202、`GET` 才 500。P-ENV 实跑：health 200 → create 201 → play 202 → GET 500，服务进程仍在。**建议**：在 `src/server/index.ts` 监听前调用 `loadPhaseTimers()` 并在非法时非零退出；补一条启动路径测试（或至少一条 env → `loadPhaseTimers` 启动校验测试）。若产品接受「取用时失败」而非「启动失败」，需要走 `/manage-changes` 改 AC5，不能静默改口径。
2. **B2（阻塞，AC2 / TEST-1）— 多数原环境变量没有正向覆盖，实际等待也没有 env → timeout 的锁。** `HOWL_WOLF_CHAT_MS`、`HOWL_WOLF_VOTE_MS`、`HOWL_SEER_MS`、`HOWL_WITCH_MS`、`HOWL_HUNTER_SHOOT_MS`、`HOWL_PK_SPEECH_MS`、`HOWL_DAY_VOTE_RUNOFF_MS` 在 `tests/` 中完全未出现；`HOWL_DAY_VOTE_MS` 只有非法值用例。M2 隐藏 `HOWL_SEER_MS` 读取、M8 让 game-loop 忽略 env 后，unit+client **128 files / 1230 tests 全绿**。**建议**：为 9 个原变量逐项加 table-driven 正向覆盖（如 37000ms → `timeoutForPhase` / `phaseTimer` 的 37 秒）与非法值，并加一条 env → `GameLoop` / `runGame` 实际 timeout 的集成锁。
3. **B3（阻塞，AC4 / TEST-1）— PK 与重投的相位 → 配置映射没有区分力，PK 逐发言人重置无锁。** `DAY_PK_SPEECH` 与 `DAY_VOTE_RUNOFF` 的默认值都是 120 秒，现有测试不能分辨是否读错字段；M3 / M4 各自 **54 / 54 全绿**。M9 去掉 `DAY_PK_SPEECH` 的逐发言人重置也 **65 / 65 全绿**。**建议**：用不同 override 值（如 `HOWL_DAY_SPEECH_MS=30000` 与 `HOWL_PK_SPEECH_MS=37000`）断言 `DAY_PK_SPEECH` 只取 `pkSpeechMs`；对重投同理；补一条 PK 两位发言人各自重置的 timer 用例。
4. **B4（阻塞，AC5 / Implementation Notes）— 前端「使用服务端剩余秒数」和服务端「未 ready 返回整轮」没有永久回归锁。** M6 让 `App` 忽略服务端 `remainingSeconds`（非零一律 60）后 client **23 / 224 全绿**；M7 让 `NightAction` 忽略 `currentRemaining` 后仍 **23 / 224 全绿**；M10 把未 ready 的 `startedAt ?? Date.now()` 改坏也 **128 / 1230 全绿**。`TEST-STRATEGY.md:684` 的 AC5「client existing」不成立。**建议**：加 App 级 timer 用例（服务端 `totalSeconds=120` / `remainingSeconds=90` 时状态条或讨论面板显示 120/90，而不是本地 60/100），加 `NightAction` 的 `currentRemaining` 覆盖本地 elapsed 的组件用例，并补未 ready → 整轮 / ready 后按 override 的 route 用例（现有 `turn-gate.test.ts:160-206` 只锁了 ready 后）。
5. **B5（阻塞，AC3 / TEST-1）— 自动相位 `DAY_SHERIFF_RESULT` 没有 `phaseTimer === null` 的锁。** 现有自动相位清单 `phase-timer.test.ts:61-66` 只有 5 个；M5 给它加上倒计时后 unit+client **128 / 1230 全绿**。**建议**：把 `DAY_SHERIFF_RESULT` 加入自动相位「不显示倒计时」的清单。
6. **B6（阻塞，DOC-1 / TEST-1 / `Spec changed` 的收口）— RFC-021 正文、AC、Rules 头与 TEST-STRATEGY 仍是旧规格。** `RFCs/RFC-021-configurable-phase-timers.md:5,24-34,38-42` 仍是 9 个原变量 / 5 条旧 AC；`RFC-022` 的 9 个 `HOWL_SHERIFF_*` / `HOWL_BADGE_TRANSFER_MS` 与 `RFC-024` 的 `HOWL_LAST_WORDS_MS` 没有进入 §3 表；CR-020 的 RUL-22 / RUL-23 行为只写在 §5 短笔记，没有对应的验收标准与测试计划行。`TEST-STRATEGY.md:676-686` 的 RFC-021 小节仍写 AC2 `planned`（「后续补」）而实际已有部分用例、AC5 `existing` 而该 client 断言不存在，且没有 CR-016 / RFC-024 / CR-020 delta 行；`Rules` 头缺 `RUL-18 / 19 / 22 / 23`。**建议**：按现行实现补齐 §2 / §3 表（19 个 env 与 21 个有时长的相位）、AC 与 Rules 头，明确 CR-020 / RFC-024 的 delta；重写 TEST-STRATEGY 的 RFC-021 小节并让 `Exists?` 与真实断言一致，然后再送审。此项不应由评审代改。

### 9. Improvement Suggestions（非阻塞）

- `timeoutActionFor` 的逐相位默认动作没有直接单测（`grep timeoutActionFor tests` = 0）；只有一个 `DAY_VOTE` 的「永不返回」用例，`NIGHT_SEER` / `NIGHT_WITCH` / 重投 / 发言等分支可考虑加表驱动用例，防止到点默认动作静默退化。
- `orchestrator.ts:1289` 的 `?? 120_000` 与 `:1595` 的 `?? 100_000` 是「唯一映射」之外的第二套默认值，建议在注释或断言上保证它们是不可达兜底，或直接删掉改为显式错误。
- `RULES.md:252` 的 RUL-17 环境变量清单没有 9 个警长变量（RFC-022 已实现且 RFC-022 Review 已通过）；建议在下一次 `/manage-changes` / 文档同步时补上，避免「全部可用环境变量」的列表不完整。
- 未做真实模型 / 真实声卡手测（本 RFC 是计时配置，真实模型行为不影响其验收；其余门禁已实跑）。

### 10. 总结

**Overall Risk Level：Medium。**

**Summary**：计时配置的主实现（`PhaseTimers`、默认值、`phaseTimer`、`timeoutForPhase`、9 个 sheriff 相位与遗言配置）已经落地，门禁、覆盖率、e2e 与 selfplay 都通过；但 AC5 的「非法 env 让启动明确失败」不成立（服务启动成功、开局后才 500 / 卡住），且 AC2 / AC3 / AC4 / 前端服务端倒计时 / CR-020 的未 ready 计时与多个原 env 变量没有会变红的永久测试。RFC-021 正文与 TEST-STRATEGY 也仍停在旧规格、未同步 RFC-022 / RFC-024 / CR-020。**不能恢复 `Reviewed`：阻塞项 B1–B6 需修复并重新送审。**

**Blocking Issues**：B1–B6（见 §8）。
**Improvement Suggestions**：见 §9。

## Round 2 -- 2026-12-17

### 1. 复核范围与门禁

按 lead 指令，只逐条复核 Round 1 的 C-291 ~ C-296 在 `6558d93` 是否闭合、并确认无回归；Round 1 已通过旧项（默认值、第一夜 / 第二夜起点、既有 sheriff / 遗言配置）不重查。

评审对象：HEAD `6558d93`；最终 `git status --porcelain` 为空；无 commit。环境：macOS，Node v22.22.2，pnpm 10.33.0。

```text
$ pnpm typecheck                 → exit 0（三份 tsconfig 无诊断）
$ pnpm lint                      → exit 0
$ pnpm format:check              → All matched files use Prettier code style!（exit 0）
$ pnpm build                     → client + server 构建成功（exit 0）
$ pnpm test                      → Test Files 130 passed (130) / Tests 1273 passed (1273)
                                   meta: Test Files 7 passed (7) / Tests 35 passed (35)
$ pnpm exec vitest run --project unit --coverage
                                   → 107 files / 1047 tests passed；95.53 / 88.75 / 98.63 / 96.56（exit 0）
$ pnpm test:e2e                  → 23 passed (4.7m)（exit 0）
$ PORT=0 HOWL_FAKE_AI=1 HOWL_DAY_SPEECH_MS=abc node dist/server/index.js
                                   → exit 1；stderr：环境变量 HOWL_DAY_SPEECH_MS 必须是正数毫秒，收到 abc
```

**门禁抖动（非阻塞观察）**：第一次 coverage 运行时既有用例 `tests/server/turn-gate.test.ts:90`（CR-020 计时冻结的 1ms 断言）出现一次失败（`expected 1 to be less than or equal to 0`）；随后两次 coverage 复跑（107 files / 1047 tests）与常规 `pnpm test` 均通过。该断言在 Round 1 前已存在、非 `6558d93` 引入，不影响本轮闭合判定，记为 N-R2-1。

### 2. C-291 ~ C-296 逐条复核

| Round 1 项 | 判定 | 复核证据（含会变红的锁） |
|---|---|---|
| **C-291**（AC5 启动 fail fast） | **Closed** | `src/server/index.ts:27-29` 在 `buildApp` 与 `app.listen`（`:69`）之前调用 `loadPhaseTimers()`；`tests/server/startup.test.ts:37-53` 起真实入口（tsx），`HOWL_DAY_SPEECH_MS=abc` / `HOWL_SEER_MS=0` / `HOWL_SHERIFF_SIGNUP_MS=-5` 三例通过，断言 exit 1、未被 killed、stderr 含变量名。**P1** 删去该调用 → `startup.test.ts` **1 failed / 2 skipped**。另实跑 `dist/server/index.js` + `HOWL_DAY_SPEECH_MS=abc` 也是 `exit 1`（见 §1）。 |
| **C-292**（AC2 env → 实际等待） | **Closed** | `tests/server/phase-timer.test.ts:139-201` 的 `ORIGINAL_TIMER_ENV` 列全 9 个原变量：逐项 `loadPhaseTimers` 字段、`timeoutForPhase`、`phaseTimer` total / remaining 都是 37 / 36，逐项 `abc` / `0` / `-5` 抛错；`:182-189` 锁 `NIGHT_WOLF_RUNOFF` / `DAY_HUNTER_SHOOT` 复用。`tests/server/game-loop.test.ts:255-300` 以 `HOWL_DAY_SPEECH_MS=37000` 推进到 `DAY_SPEECH`，断言 `input.read` 的 `prompt.timeoutMs === 37000`。**P2** 隐藏 `HOWL_SEER_MS` → phase-timer **2 failed / 78 passed**；**P3** `GameLoop` 改 `loadPhaseTimers({})` → game-loop **1 failed / 4 skipped**。 |
| **C-293**（AC4 PK / 重投 / 逐发言人重置） | **Closed** | `tests/server/phase-timer.test.ts:229-267` 用 30s 与 37s 区分 `DAY_PK_SPEECH` / `DAY_VOTE_RUNOFF` 只读自己的 env；`:325-369` 锁 PK 两位发言人 17 → 32、跳过也重置、`DAY_SHERIFF_SPEECH` 的 `SHERIFF_SPEECH` 重置。**P4** PK 读 `daySpeechMs` → **3 failed / 77 passed**；**P5** 重投读 `dayVoteMs` → **2 failed / 78 passed**；**P6** 去掉 `DAY_PK_SPEECH` 逐发言人分支 → **2 failed / 78 passed**。 |
| **C-294**（AC5 Notes / 前端 server timer / 未 ready 整轮） | **Closed** | `tests/client/app.test.tsx:236-257`：服务端 `totalSeconds=120 / remainingSeconds=90` 渲染的 `[role=timer]` 是 90 且不含 60；`tests/client/shoot.test.tsx:853-877`：`currentRemaining=42` 覆盖本地 `chatSeconds=100`；`tests/server/turn-gate.test.ts:265-328`：blocked 时 `/timer` 与主视图都 120 / 120，stub env 37000 并 ready 后都为 37、`startedAt` 一致。**P7** App 忽略 remaining → **1 failed / 7 passed**；**P8** NightAction 忽略 `currentRemaining` → **1 failed / 22 passed**；**P9** `startedAt ?? 0` → **1 failed / 9 passed**。 |
| **C-295**（AC3 自动相位清单） | **Closed** | `tests/server/phase-timer.test.ts:62-71` 自动清单含 `DAY_SHERIFF_RESULT`；`:73-106` 21 个有时长 + 6 个自动恰覆盖全部 27 个 `PHASES`。**P10** 给 `DAY_SHERIFF_RESULT` 加倒计时 → **1 failed / 79 passed**。 |
| **C-296**（DOC-1 / TEST-1 规范与计划同步） | **Closed** | `RFCs/RFC-021-configurable-phase-timers.md:5` Rules 头补 RUL-18 / 19 / 22 / 23；`:15-16`、`:29-43` 写清 19 env / 21 有时长 / 6 自动与 CR-016 / RFC-024 / CR-020 delta；`:45-70` 19 行 env 表与 `phase-timers.ts:63-93` 一致；`:72-83` 10 条 AC 与当前测试逐条对得上；`TEST-STRATEGY.md:677-692` 重写为 10 AC / 10 行（全 `existing`），`:135` 为 10 / 10 / 0，`:140` 合计 354 / 276，`:142` 已重算。新增 `timeout-action.test.ts` 10 例锁逐相位默认动作，与 TEST-STRATEGY AC8 行一致。 |

所有 C 项判定 Closed；Round 1 的 B1 ~ B6 全部闭合，无新增阻塞。

### 3. 本轮变异探针与恢复

探针前把 7 个源码文件备份到 `/tmp/rfc021-r2-probes/backup/`，每个探针改前断言目标串恰好 1 处，跑后从文件备份 `cp` 恢复并核对 SHA-256。未用 `git checkout` / `git restore`，未 commit。

| 探针 | 注入（改前断言唯一） | 结果 |
|---|---|---|
| **P1** | `src/server/index.ts` 删 `loadPhaseTimers();` | `startup.test.ts` **1 failed / 2 skipped**（30s execFile 超时，killed 为 true） |
| **P2** | `phase-timers.ts:67` 隐藏 `HOWL_SEER_MS` 读取 | phase-timer **2 failed / 78 passed** |
| **P3** | `game-loop.ts:68` `loadPhaseTimers()` → `loadPhaseTimers({})` | game-loop **1 failed / 4 skipped** |
| **P4** | `phase-timers.ts:112-113` `DAY_PK_SPEECH` → `timers.daySpeechMs` | phase-timer **3 failed / 77 passed** |
| **P5** | `phase-timers.ts:116-117` `DAY_VOTE_RUNOFF` → `timers.dayVoteMs` | phase-timer **2 failed / 78 passed** |
| **P6** | `timer.ts:51` 去掉 `DAY_PK_SPEECH` 的逐发言人重置分支 | phase-timer **2 failed / 78 passed** |
| **P7** | `App.tsx:119` 忽略 server remaining（非 0 一律 60） | client app **1 failed / 7 passed** |
| **P8** | `NightAction.tsx:74-75` 恒用本地 `chatSeconds - elapsed` | client shoot **1 failed / 22 passed** |
| **P9** | `routes/games.ts:116` `startedAt ?? Date.now()` → `startedAt ?? 0` | turn-gate **1 failed / 9 passed** |
| **P10** | `phase-timers.ts:139` 前给 `DAY_SHERIFF_RESULT` 加 120 秒倒计时 | phase-timer **1 failed / 79 passed** |

7 个被改源码文件恢复后 SHA-256（与探针前一致）：

```text
3d86fa4f716f5f5e9221e153e39af2b401b06d9398d847c9def9755fb1fb1241  src/server/index.ts
407a05418e137112c1b073e90290c2aee65862ad754b70d4360e0803da6144a7  src/server/config/phase-timers.ts
55b93a00c65e0bdc6d7374df25c1ae1c87fafbc0ad9748aef680a8320805520e  src/server/game-loop.ts
27e7e29e19890efc7e9488588f372612a4ff4a24c01d49c64463995380a11c06  src/server/project/timer.ts
2993d85254730e0e024829d9e83243d2cecfeab515569af0262dba229fcbfe5f  src/client/App.tsx
6057799d895f5a74f05682c3773e92797854898d6210418f36b111282d87cb36  src/client/components/NightAction.tsx
cf4791ec498721e6d121b988113183ce26fc44c6c6374c5d773f76fa797c32ce  src/server/routes/games.ts
```

恢复后 `git status --porcelain` 为空；其后 `pnpm test:e2e`（23 passed）与 coverage 复跑（107 files / 1047 tests）通过；无 commit。

### 4. 评审维度

- **RFC Adherence — PASS**：C-291 ~ C-296 全部闭合；RFC-021 §2.1 / §3 / §4 的 19 env / 21 有时长相位 / 6 自动相位 / 10 AC 与实现和测试一致，无越界功能。
- **RULES Compliance — PASS**：TEST-1 的回归锁已补（P1 ~ P10 均能打红），DOC-1 规范与计划同步，TEST-5 门禁全绿；未发现 ARCH-1 / SEC-1 / SEC-5 相关回归。
- **Security — PASS**：`src/server/index.ts` 只在启动时调用已有的 `loadPhaseTimers()`；错误消息仍只含变量名与字面值，没有新增输入面或数据暴露。
- **Performance — PASS**：仅新增启动时一次 19 个 env 的校验和测试代码，无运行时开销或新请求。
- **Maintainability — PASS**：源码改动只有启动入口一行调用；新增测试均为永久回归锁、命名与既有风格一致。非阻塞观察见下。

### 5. 非阻塞观察

- **N-R2-1**：既有 `tests/server/turn-gate.test.ts:90` 的 1ms 断言在首次 coverage 运行下抖动失败一次，随后两次 coverage 复跑与常规 `pnpm test` 均通过；与本轮改动无关。
- **N-R2-2**：AC-8 的 `withDeadline`「超时后返回的 action 不提交」仍没有专门断言，目前由「AI 永不返回 → 到点合法默认票」集成用例与 C-273 的迟到 `onSpeechDelta` 失效用例间接覆盖（Round 1 §3 已记）；非本轮阻塞。
- **N-R2-3**：本轮新写的 §2.1 把 `DAY_SHERIFF_PK` 也写进逐发言人重置，而新测试只直接锁了 `DAY_SHERIFF_SPEECH`。去掉 `timer.ts:71` 条件里的 `DAY_SHERIFF_PK` 后 phase-timer + sheriff-integration + speech 仍 **101 / 101 全绿**；这是 RFC-022 既有分支（同一 if 覆盖两者），非本轮阻塞，建议下次补一条 `DAY_SHERIFF_PK` 的 `SHERIFF_SPEECH` 重置用例。

### 6. 总结

**Overall Risk Level：Low。**

**Summary**：Round 1 的 C-291 ~ C-296 在 `6558d93` 全部闭合：启动入口改在监听前校验（真进程 3 例 + 构建产物 exit 1），9 个原 env 与环境 → 实际等待、PK / 重投映射与逐发言人重置、前端服务端 remaining / 未 ready 整轮、`DAY_SHERIFF_RESULT` 自动相位以及 RFC / TEST-STRATEGY 同步都有能打红的永久锁；P1 ~ P10 覆盖 Round 1 的 M2 ~ M10 + 启动调用，全部至少 1 failed。门禁 typecheck / lint / format:check / build exit 0，unit+client 130 files / 1273 tests + meta 7 files / 35 tests，coverage 107 files / 1047 tests，e2e 23 passed；探针已从文件备份恢复、SHA-256 一致、工作树 clean、无 commit。

**Blocking Issues**：无。**RFC-021 Status → `Reviewed`。**

**Improvement Suggestions**：见 §5 的 N-R2-1 ~ N-R2-3（均非阻塞）。
