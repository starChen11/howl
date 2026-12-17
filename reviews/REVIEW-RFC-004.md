# RFC-004 评审 · 白天发言、投票与胜负判定

> 评审方式：`/review-rfc 004`（独立 subagent，全新上下文）。本会话没有参与本仓库任何代码 / RFC / 测试的写作。
> 基线：`main` @ `d435add`，评审开始时 `git status --porcelain` 为空。
> 权威顺序按 `AGENTS.md` 硬规则 7：`PRD.md > FEATURES.md > RULES.md > RFC > 计划`。

## Round 1 -- 2026-11-18

结论：**Changes requested** · Overall Risk Level: **High**

两条阻塞：

1. **B1 · `DAY_STARTED.diedLastNight` 的顺序把死因（狼刀 / 毒药）公开泄漏**，与 RFC-003 D-3 的「死因不公开」和 `PRD.md:153` 的 FR-9「严禁注入他人夜间行动」冲突。RFC-004 §2.1 / AC-2 自己规定了「按结算顺序」，所以这不是实现手滑，是**规格层的可见性缺口**（C-31）。
2. **B2 · RFC-004 新增 5 个事件里只给 `DAY_STARTED` 补了 Zod payload schema**；`SPEECH` / `SPEECH_SKIPPED` / `VOTE_CAST` / `VOTE_REVEALED` 四个缺失，`PAYLOAD_SCHEMAS` 也没有登记。RFC-001 §2.3 与 C-10 明确「事件 payload 的 schema 由拥有它的 RFC 追加」，RFC-003 的 B3 正是同一类问题且当时按阻塞处理；`tests/engine/events.test.ts:181` 甚至写着“如 SPEECH 归 RFC-004”。

另有 3 条 AC 的测试不会因为行为退化而变红（AC-1 的「从起点顺时针」、AC-3 的「由 rng 决定」、AC-10 的「狼死于放逐」），以及 F7 插入点、FEATURES F5 弃权口径、README / RFC 证据表等非阻塞项，见 §9。

---

## 1. 门禁实跑（真实输出）

全部在本机 macOS / Node 22.22.2 / pnpm 10.33.0 执行，工作树干净（`d435add`）。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
EXIT:0

$ pnpm lint
> eslint .
EXIT:0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
EXIT:0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
✓ built in 66ms
vite v8.3.8 building ssr environment for production...
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
✓ built in 9ms
EXIT:0

$ pnpm test
 Test Files  41 passed (41)
      Tests  337 passed (337)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  34 passed (34)
      Tests  303 passed (303)
EXIT:0
-----------------|---------|----------|---------|---------|-------------------
File             | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-----------------|---------|----------|---------|---------|-------------------
All files        |   96.42 |    92.85 |   96.87 |   96.73 |
 engine          |   97.74 |    94.59 |     100 |   97.53 |
  apply.ts       |   95.83 |    93.15 |     100 |   95.65 | 129,132,148,262
  step.ts        |     100 |      100 |     100 |     100 |
  win.ts         |     100 |      100 |     100 |     100 |
 engine/phases   |   94.36 |     90.5 |   92.15 |   95.33 |
  auto-table.ts  |     100 |      100 |     100 |     100 |
  auto.ts        |       0 |        0 |       0 |       0 |
  day.ts         |   95.91 |    78.12 |     100 |   97.5 | 25
  lynch.ts       |   92.85 |    83.33 |     100 |   92.85 | 26
  night.ts       |     100 |      100 |     100 |     100 |
  vote.ts        |      85 |    83.33 |   78.94 |   86.53 | 52-55,73,76,138
 engine/resolve  |     100 |      100 |     100 |     100 |
  deaths.ts      |     100 |      100 |     100 |     100 |
-----------------|---------|----------|---------|---------|-------------------
EXIT:0
```

- `TEST-2` 门禁（`src/engine/` 行 ≥90 / 分支 ≥85）达标：整体 **96.73 / 92.85**。
- `pnpm test` 的 meta project 会再跑一遍五条命令与覆盖率门禁（`tests/meta/commands.test.ts`、`coverage.test.ts`），全绿。
- RFC-004 §8.6 记录的 `41 files / 337 tests / 96.42 / 92.85 / 96.87 / 96.73` 与实测**逐项一致**——这一节是诚实的。
- `auto.ts` 0% 是**类型文件**（只有 `type` 导出），不是未测分支，不算问题。
- **不适用（已实跑核对，不计入门禁）**：`pnpm test:e2e` → 实跑 exit 0、打印 `skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）`；`pnpm selfplay` → 实跑 exit 1、打印 `pnpm selfplay 未实现（RFC-015）`（RFC-001 的 C-5 已登记该临时偏离，本 RFC 不涉及）；Windows 未复跑（本机 macOS）；浏览器 / UI / LLM 路径本 RFC 不涉及。

---

## 2. 逐条验收标准：如果行为退化，哪个测试会红？

| AC | 测试（文件:行） | 变异探针 | 会红？ | 判定 |
|---|---|---|---|---|
| 1 发言顺序单循环、不重不漏 | `tests/engine/day.test.ts:54-78`（逐个 `speechOrder` 发言）；`:41-51` 断言排序后等于存活集 | P1（`speechOrder` 忽略起点，直接返回座位升序） | **不红（8/8 通过）** | **部分**。「不重不漏」有断言；「从 `speechStartSeat` 起顺时针」没有断言——`speechOrder` 自证自明，退化实现也能过 |
| 2 起点 = 结算顺序第一位死者的下一位存活 | `tests/engine/day.test.ts:16-32`（独立算 expected） | P2（`nextAliveSeat` 直接返回死者座位） | **红 2 条** | PASS |
| 3 无死者时起点由 `state.rng` 决定、记录在 payload、同 seed 相同 | `tests/engine/day.test.ts:95-133`（同 seed 两次 + `replay`） | P3（仍消费 rng，但座位固定取 `ordered[0]`） | **不红（19/19 通过）** | **部分**。只锁了「同 seed 相同」与「可 replay」；「由 rng 决定」没有锁——固定座位也满足这两条 |
| 4 起点不是死者；已出局者不在队列 | `tests/engine/day.test.ts:34-51` | P2 | **红 2 条** | PASS（测试标题「起点恰好是死者时」名不副实，但断言的属性对） |
| 5 每票 `VOTE_CAST`、`visibleTo === self:<seat>`、结算前无公开票型 | `tests/engine/vote.test.ts:20-66` | P4（改成 `public`） | **红 2 条** | PASS。`isVisibleTo` 本身按 RFC-001 §6 延后到 RFC-005，本 RFC 只到 `visibleTo` 元数据层 |
| 6 `VOTE_REVEALED` 公开、含全部投票者与 `abstain` | `tests/engine/vote.test.ts:68-93` | —（直接断言覆盖 seat 集合与 abstain） | 直接断言 | PASS |
| 7 唯一最高票出局、`PLAYER_DIED.cause === 'lynch'` | `tests/engine/vote.test.ts:95-117` | —（P6 破坏胜负判定会先红） | 直接断言 | PASS |
| 8 重投选项集恰为并列者；`abstain` / 非并列者 → `INVALID_RUNOFF_TARGET` | `tests/engine/vote.test.ts:119-168` | P5（重投允许弃权） | **红 1 条** | PASS |
| 9 重投仍并列 / 全员弃权 → 当日无人出局、进下一夜 | `tests/engine/vote.test.ts:170-218` | P10（重投平票改走 `DAY_LYNCH`） | **红 1 条** | PASS |
| 10 屠边：神全灭 / 民全灭 → 狼胜；狼全灭 → 好人胜（狼死因分别为夜间被杀 / 被毒 / 被放逐） | 谓词：`tests/engine/win.test.ts:18-46`；夜间狼灭：`death-resolve.test.ts:70-103`（开枪）、`:291-330`（毒） | P8（放逐狼时跳过胜负判定） | **不红（20/20 通过）** | **部分**。「狼死于放逐」这条集成用例不存在；`win.test.ts` 是纯谓词表，没有任何「死因」维度 |
| 11 屠城：好人全灭 → 狼胜；狼全灭 → 好人胜 | `tests/engine/win.test.ts:48-68` | —（改 `state.mode` 分支会红） | 直接断言 | PASS |
| 12 胜负先于技能：猎人被刀 / 被放逐且是最后一个神 → 狼胜、无 `HUNTER_SHOOT` | `tests/engine/lynch.test.ts:60-89`（放逐版）+ `death-resolve.test.ts:143-187`（被刀版） | P6（放逐后不判胜负） | **红 1 条** | PASS |
| 13 技能后二次判定：开枪带走最后一狼 → 好人胜 | `tests/engine/lynch.test.ts:91-138`（放逐版）+ `death-resolve.test.ts:70-103`（被刀版） | P7（开枪后不判胜负） | **红 2 条** | PASS |
| 14 无平局；无 `stalemateDays` 字段；事件流无 `'draw'` | `tests/engine/lynch.test.ts:141-163` | — | **偏弱** | **部分**。`payload.result === ('draw' as never)` 是类型层不可能成立的比较；`Object.keys(day.state)` 只查一个夹具状态 |
| 15 `FINISHED` 后再提交 → `Rejected(PHASE_MISMATCH)`，除 `seq` 外不变 | `tests/engine/full-game.test.ts:119-142` | P9（`FINISHED` 允许 `VOTE`） | **红 2 条**（含本 AC 1 条） | PASS |
| 16 固定种子无 AI 脚本跑到 `FINISHED`，`replay` 同终局 | `tests/engine/full-game.test.ts:87-117` | —（断言 FINISHED + `result` + `replay(events) === state`） | 直接断言 | PASS |

**16 条中 12 条有会红的测试，3 条只有部分覆盖**（AC-1 / AC-3 / AC-10，P1 / P3 / P8 全绿），AC-14 的断言偏弱。这些是测试缺口，不是当前行为错误——P1 / P3 / P8 改完后现有套件仍全绿，正说明它们此刻不设防。

---

## 3. 变异探针（改代码 → 定向测试 → `git checkout --` 恢复）

每次替换都用脚本断言**目标字符串在文件中恰好出现 1 次**（否则脚本以非零退出、不写文件）；每次探针后 `git checkout -- <file>` 并断言 `git diff --quiet`。10 条探针全部完成，结束时 `git status --porcelain` 为空。

| # | 改动（文件） | 定向测试 | 结果 | 结论 |
|---|---|---|---|---|
| P1 | `phases/day.ts` 的 `speechOrder` 去掉旋转，`return ordered` | `day.test.ts` | **8 passed** | AC-1 的顺时针起点不设防（finding） |
| P2 | `phases/day.ts` 的 `nextAliveSeat` 改为 `return from`（不跳过死者） | `day.test.ts` | **2 failed / 6 passed**（`:31`、`:37`） | AC-2 / AC-4 有效 |
| P3 | `phases/day.ts` 无死者分支改为固定 `ordered[0]`（仍消费 rng） | `day.test.ts` + `vote.test.ts` | **19 passed** | AC-3 的「rng 决定」不设防（finding） |
| P4 | `phases/vote.ts` 的 `VOTE_CAST.visibleTo` 改为 `'public'` | `vote.test.ts` | **2 failed / 9 passed**（`:30`、`:45`） | AC-5 有效 |
| P5 | `phases/vote.ts` 重投允许 `abstain` | `vote.test.ts` | **1 failed / 10 passed**（`:164`） | AC-8 有效 |
| P6 | `phases/lynch.ts` 的 `checkWin(afterDeath)` 改成恒 `null` | `lynch.test.ts` | **1 failed / 6 passed**（`:85`） | AC-12 有效 |
| P7 | `phases/night.ts` 的 `checkWin(afterShot)` 改成恒 `null` | `lynch.test.ts` + `death-resolve.test.ts` | **2 failed / 25 passed**（`lynch:122`、`death-resolve:101`） | AC-13 有效 |
| P8 | `phases/lynch.ts`：被放逐者是狼时跳过胜负判定 | `lynch.test.ts` + `full-game.test.ts` + `vote.test.ts` | **20 passed** | AC-10 的「狼死于放逐」不设防（finding） |
| P9 | `transitions.ts` 的 `FINISHED: []` 改为 `['VOTE']` | `full-game.test.ts` + `transitions.test.ts` | **2 failed / 6 passed**（`full-game:140`、`transitions:38`） | AC-15 有效 |
| P10 | `phases/vote.ts` 重投再平票改走 `DAY_LYNCH` | `vote.test.ts` | **1 failed / 10 passed**（`:189`） | AC-9 有效 |

探针之外另有两条**只读取、不改代码**的探针（临时测试文件，跑完即删）：

**PROBE-C · F7 的插入点是否真的接在真实结算上**：用 `step(state, action, [modifier])` 走真实的投票结算，`modifier` 一次都没有被调用（`seen: []`）；原因是生产代码没有任何 handler 调用 `applyModifiers`——`night.ts:84`、`:324` 与 `lynch.ts:34` 都直接 `applyEffects`，`vote` 结算根本不产出效果。见 §7.2 的 C-33。

**PROBE-D · 两个死者的一夜，公开 payload 是什么**（狼刀 9、女巫毒 3）：

```
WITCH_POTION_USED  witch   {"potion":"poison","target":3}
PHASE_CHANGED      server  {"from":"NIGHT_WITCH","to":"NIGHT_RESOLVE"}
PLAYER_DIED        server  {"seat":9,"cause":"wolf"}
PLAYER_DIED        server  {"seat":3,"cause":"poison"}
PHASE_CHANGED      public  {"from":"NIGHT_RESOLVE","to":"DAY_ANNOUNCE"}
DAY_STARTED        public  {"day":2,"diedLastNight":[9,3],"speechStartSeat":1}
PHASE_CHANGED      public  {"from":"DAY_ANNOUNCE","to":"DAY_SPEECH"}
```

`PLAYER_DIED` 的 `cause` 确实被藏了（`server`），但**公开的 `diedLastNight` 顺序**把「9 是狼刀、3 是毒药」原样交还给了所有人；`speechStartSeat: 1` 也再次确认 9 是「第一位死者」。这是 B1 / C-31。

**Fuzz · 合法输入撞内部不变量**：临时用 200 个固定种子（每 3 个种子切一次 `slaughter-all`，其余 `slaughter-side`），每步挑一个通过 `step` 校验的合法 action（狼刀 / 查验 / 女巫三种用药 / 发言或跳过 / 投票或弃权 / 重投 / 猎人开枪或放弃），一直跑到 `FINISHED` 或 800 步。结果 **`FUZZ failures: []`**：没有崩溃、没有卡死、没有 `Rejected`，`replay(events)` 与最终状态逐字节一致。这轮没有发现「两个合法操作叠加撞内部不变量」的路径（`applyPlayerDied` 重复、`appendSpoken` 重复、`PHASE_CHANGED.from` 不匹配都未被合法路径触发）。

---

## 4. AC 之外主动找的问题

### 4.1 B1 · 公开的 `diedLastNight` 顺序泄漏死因（阻塞）

**证据链**：

- `src/engine/resolve/deaths.ts:69-86`：死亡顺序是**结算顺序**（先狼刀、后毒药），并且注释与 C-26 明确这个顺序不能改；
- `src/engine/apply.ts:237`：`pendingDeaths` 按 `PLAYER_DIED` 事件顺序追加；
- `src/engine/phases/day.ts:67`：`diedLastNight: [...(state.pendingDeaths ?? [])]`——顺序原样进公开 payload；
- `src/engine/phases/day.ts:47`：`speechStartSeat` 取 `deaths[0]` 的下一位存活席位，等于把「第一位死者」再公开一次；
- `RFCs/RFC-004...:24,31,107`：这是 **RFC 自己规定的**行为；
- 对照 `RFCs/RFC-003...:159`（D-3）：「死因（刀 / 毒）在真实规则里**不公开**，天亮只公布『谁死了』」；`RFCs/RFC-003...:284`（§9.4）同样承诺 payload「没有死因」；
- `PRD.md:153`（FR-9）：「严禁注入隐藏身份、**他人夜间行动**或未公开结果」；`PRD.md:149`（FR-5）只说「当日**首个死者**的下一位」，并没有定义「首个」必须按结算顺序。

**为什么算泄漏**：两人同夜出局时，公开顺序 + `speechStartSeat` 让任何观察者（包括 RFC-007 会喂给 AI 的 `publicEvents`）都能断定哪一个是狼刀、哪一个是女巫毒——即「女巫今晚毒了谁」这条**他人夜间行动**。RFC-003 为了让这条信息不公开，专门把夜间 `PLAYER_DIED` 设为 `server`；RFC-004 的公开播报把它从另一条通道原样放了出来。这不是「结构上无法避免」：把「首个死者」定义成**与死因无关**的公开规则（例如死者中座位最小者，或每天都用 `state.rng` 抽起点）即可，且不必改 `PLAYER_DIED`。

**建议（需用户裁决 + `/manage-changes`，不能由实现者顺手改）**：

1. `DAY_STARTED.diedLastNight` 按**座位升序**（或其它与死因无关的顺序）输出；
2. `speechStartSeat` 改用与死因无关的规则（座位最小死者的下一位，或每天抽一次），并在 `PRD` 的「首个死者」解释里写死；
3. 补一条回归测试：狼刀 9 + 毒 3 / 狼刀 3 + 毒 9 两组，`DAY_STARTED` 的公开 payload **不可区分**（顺序与起点都不随死因变化）。

### 4.2 B2 · 四个新事件没有 payload schema（阻塞）

`src/shared/schemas.ts:205-216` 的 `PAYLOAD_SCHEMAS` 只登记 10 项；`GAME_EVENT_TYPES` 有 18 项。实测缺口：

```
EVENT_TYPES 18 SCHEMAS 10
MISSING SPEECH,SPEECH_SKIPPED,VOTE_CAST,VOTE_REVEALED,WOLF_CHAT_POSTED,SELF_EXPOSE,AI_THOUGHT,DEGRADED
```

后四项分属 RFC-005 / 006 / 007 / 010；**前四项正是 RFC-004 拥有的 payload**。而 RFC-004 只补了 `DAY_STARTED`（`src/shared/schemas.ts:193-197`），§8.4 也自述只做了 `DAY_STARTED` schema。

权威依据：

- `RFCs/RFC-001...:193`：`schemas.ts` **为每个 payload** 导出 Zod schema，「服务端校验入站 action、校验**出站事件**与响应」；
- `RFCS.md:170`（C-10）：事件 payload 的 schema「由拥有该 payload 的 RFC 追加」；
- 同类先例：RFC-003 评审的 **B3** 就是「6 个新事件缺 schema」，当时按阻塞处理并补齐；
- `tests/engine/events.test.ts:180-181` 写着 `if (schema === undefined) continue; // 还没登记 schema 的事件类型（如 SPEECH 归 RFC-004）`——项目自己把这张欠条记在了 RFC-004 名下；
- `tests/shared/schemas.test.ts:99-110` 的键集合断言把当前（缺四项）的状态**锁死**了，删一项会红、少四项不会红。

后果不是理论上的：`EventSchema` 的 payload 是 `z.unknown()`（`src/shared/schemas.ts:139`），所以服务端目前无法校验这四类出站事件；`SPEECH.text`、`VOTE_CAST.target` 这类字段一旦写错，要到客户端才炸。修法：补四个 schema（含 seat / target / abstain / votes 数组的元素校验）并登记进 `PAYLOAD_SCHEMAS`；同时把键集合断言改成「覆盖 `GAME_EVENT_TYPES` 中已拥有者」的表驱动断言，避免下一次再漏。

### 4.3 合法输入 / 内部不变量（本轮未发现崩溃）

Fuzz 见 §3。另检查了模块级不变量：`applyPlayerDied` 的「重复出局」、`appendSpoken` / `appendVote` 的重复、`applyPhaseChanged.from` 不匹配，在 200 个种子的合法动作序列里都没有被触发（夜间的同目标死亡已由 RUL-11 归并）。`DAY_LYNCH` 在 `lynched === undefined` 时抛错（`lynch.ts:24-27`）是防御分支，合法路径进不去（`VOTE_REVEALED` 先折叠）。

### 4.4 可见性（事件 / 投影 / 状态字段）

- 夜间 `PLAYER_DIED` 与全部 `NIGHT_*` 相位仍 `server`；`GAME_STARTED` 仍 `server`；白天放逐 / 白天开枪是 `public`（`phases/night.ts:318` 按 `state.phase` 分流，符合 RFC-003 N9 的提醒）。
- 白天 `PHASE_CHANGED` 全部走 `phaseChangedDraft`（`phases/visibility.ts:29`），没有漏网的硬编码。
- **继承 RFC-003 Round 2 交接的两条缺口没有在本 RFC 收口**（非阻塞，但 RFC-003 的评审明确要求「写进 RFC-004/007 的交接」）：
  1. **「天黑了」没有公开事件**：`DAY_* → NIGHT_WOLF_CHAT` 也走 `phaseVisibility`，是 `server`。RFC-013 的事件面板若只读公开事件，看不到天黑；玩家/AI 只能从 RFC-007 的投影 `phase` 得到（而 C-28 还没裁决）。
  2. **终局之夜没有公开死亡播报**：夜间 `resolveNightEntry` 若直接 `GAME_ENDED`，就不会有 `DAY_STARTED`，`GAME_ENDED` 的 payload 也没有死者。RFC-003 评审第 4 轮把「`GAME_ENDED` 是否带死者 / 面板改读投影」留给 RFC-004/013 决定，RFC-004 §8.7 没有记这条。
- 状态字段层面：`state.votes` / `state.speech` / `state.runoff` / `state.lynched` 都在 `GameState` 里，但 RFC-007 的 `ProjectedContext`（`RFCs/RFC-007...:44-55`）不输出它们，所以不构成当前泄漏；它们是否该在投影里出现，归 RFC-007。

### 4.5 跨 RFC 契约与文档漂移

- **FEATURES F5 AC-4 与 RUL-2 冲突**（C-32，非阻塞）：`FEATURES.md:66` 写「选项集为并列者 **+ 弃权**」，`RULES.md:234`（RUL-2）与 RFC-004 AC-8 / `phases/vote.ts:128` 都拒绝弃权。`changes/CHANGE-REQUEST-002.md:28` 的 R-2 影响面只列了「RULES、RFC-001、RFC-004」，漏了 FEATURES；`PRD.md:102`（RA-2）是开放歧义，`PRD.md:349`（D40）把裁决权委托给 `RULES.md`，所以按 **RUL-2** 走、FEATURES 待修。按权威顺序这是我唯一一处需要特别说明的：PRD 沉默、FEATURES 与 RULES 冲突，但 D40 把 RA-2 的裁决权明确交给了 RULES，且用户在 CR-002 里已拍板。
- **F7 的插入点没有接在真实结算上**（C-33，非阻塞但必须排期）：`FEATURES.md:68`（F7 AC-1/AC-3）要求每个结算点（含**投票**与**胜负判定**）产出带 source 的效果列表，并用一个假效果证明插入点能改变结算结果。现实是：`step(state, action, [modifier])` 的 modifier 对真实 handler **无效**（PROBE-C：`seen: []`）；`VOTE_RESOLVE` / `DEATH_RESOLVE` / `WIN_CHECK` 三个 `ResolutionPoint` 在 `src/` 里没有任何调用点。`tests/engine/effects.test.ts:91-108` 与 `step.test.ts:91` 只证明了 `applyModifiers` 本身与「自定义 handler + step」的合成链路，没有碰真实 handler——RFC-002 评审的 N9 当时就点明「RFC-003/004 第一次写结算时若忘记接线，现有测试不会红」。
- **RFC-004 §8.5 的证据表有两处比事实强**：
  - AC-10 写「`lynch.test.ts` + `win.test.ts`：屠边三种（狼死于刀 / 毒 / 放逐）与屠城两种」——`win.test.ts` 是纯谓词表，没有死因维度；`lynch.test.ts` 没有放逐狼的用例（P8 证明该路径不设防）；
  - AC-3 写「同 seed 两次运行起点相同；payload 与 replay 一致」——属实，但不能推出「由 rng 决定」（P3）。
- **RFC-004 §3 交付物表**列 `tests/engine/win.test.ts`「胜负判定与两次判定的时序」：该文件在 RFC-003 就已存在（`git log -1 -- tests/engine/win.test.ts` → `2cce950`），RFC-004 没有改它，「两次判定的时序」实际在 `lynch.test.ts` / `death-resolve.test.ts`。
- **`README.md:13`** 仍写「引擎现在能跑完**第一夜**…白天与投票是 RFC-004 的活」——实现已能跑完整局；`:38-40` 的进度与「下一步」也会在本次状态变更后过期。
- **`tests/engine/death-resolve.test.ts:58`** 的标题仍写「…但仍然推进到 `DAY_ANNOUNCE`」，`:67` 断言的是 `DAY_SPEECH`。
- **RFC-004 头 `Rules`**（`:5`）列了 `RUL-10`（`RULES.md:242` 已 `[REMOVED]`），却漏了 AC-9 实际依赖的 `RUL-7`（弃权合法）。
- **RFC-003 现在 `Spec changed`**（被 RFC-004 的自动阶段改了 AC-16）：我复核了 `RFCs/RFC-003...:119`（AC-16 已注明被取代）、`night.test.ts:122-135`、`death-resolve.test.ts:67` 与四处 `DAY_SPEECH` 断言，**代码与测试是一致的**，RFC-003 的 AC-16 修改没有留下不实陈述；但它的 `Reviewed` 需要重新收口，否则 RFC-005/006 按硬规则 2 不能开工。这不是 RFC-004 的代码缺陷，列在流程项里。

### 4.6 规则缺口（候选，非阻塞）

`src/engine/phases/vote.ts:137-139` 只校验「目标存活 / 不是 `abstain`」，**没有裁决「能否投自己」**；`RULES.md` §6、`PRD.md:150`（FR-6）、`FEATURES.md:66`（F5）都没有这条，测试也没有用例。实现默认允许（自投计入票数、可被放逐）——真实狼人杀里自投通常合法，且它不产生「两种都可能成立」的结论分歧（不像 RUL-12），所以我**不按阻塞处理**；但严格按 `RULES.md:136`（ARCH-11「§6 未覆盖的分支必须抛出明确错误」）的字面，这是一个未裁决分支。建议由 `/manage-changes` 补一条 RUL-13「自投合法」，或至少在 RFC-004 / RFC-005 的规则清单里写明；不要留成「代码恰好允许」。

---

## 5. 维度结论

| 维度 | 结论 | 说明 |
|---|---|---|
| 1. RFC 符合度 | **NEEDS WORK** | 16 条 AC 中 12 条有会红的测试（3 条部分、AC-14 偏弱）；D-1 ~ D-8 的实现与记录基本成立（B 方案、`DAY_ANNOUNCE`/`DAY_LYNCH` 自动阶段、两次判定、拒绝不触发自动推进）。但 AC-2 的「结算顺序起点」本身就是 B1 的泄漏源；AC-10 的证据表不实。 |
| 2. RULES 合规 | **NEEDS WORK（TEST-1 / DOC-1）** | 见 §6 表；ARCH-1/3/4/5/6/11、DATA-1~5、STYLE 全 PASS；TEST-1 有 3 处 AC 缺口；DOC-1 有未记录的偏离（B2 的 schema 范围、F7 接线）。 |
| 3. 安全 | **FAIL（B1）** | 无密钥 / 无网络 / 无注入面（引擎纯函数），但公开 `DAY_STARTED` 泄漏死因顺序，直击 FR-9 与「AI 不作弊」卖点。 |
| 4. 性能 | **N/A** | 纯函数引擎，规模由 9 席与固定板子界定；每步 `tallyOf` / `speechOrder` 为 O(9)；无 I/O。200 种子 × ≤800 步的 fuzz 在 52ms 内跑完。 |
| 5. 可维护性 | **NEEDS WORK（非阻塞）** | `vote.ts` 与 `apply.ts` 各有一份票型统计 / 决胜逻辑（`tallyOf` vs `applyVoteRevealed`），靠实现纪律对齐；`pendingVoters` 是死导出；新夜不清 `speech`/`votes`/`runoff`/`lynched`（当前无读者）；`AUTO_PHASE_LIMIT` 到上限后静默停在一个无 action 的阶段。 |

**跳过的检查（显式）**：PRD Product Type 为 game + web app；本 RFC 无 UI、无 HTTP、无 LLM、无存储、无浏览器运行路径，所以 A11Y / UI / 响应式 / 首屏预算 / SEO / 认证 / Playwright 冒烟全部 N/A（`RULES.md:33-43` 的跳过表同样适用）。`TEST-6` 的 Playwright 要求从 RFC-012 起生效。

---

## 6. RULES 合规表

| 规则 | 结果 | 证据 |
|---|---|---|
| ARCH-1 | PASS | `tests/dependency-direction.test.ts` 5/5 |
| ARCH-3 | PASS | `serialization.test.ts`；`speech` / `votes` / `runoff` / `lynched` / `pendingDeaths` 都是纯数据，`Map` 只作 `tallyOf` 的局部变量 |
| ARCH-4 | PASS | `ts` 只来自 action；`DAY_STARTED` 的随机数只从 `state.rng` 来 |
| ARCH-5 | PASS | 放逐 / 夜间先产出 `Effect[]` 再 `applyEffects` |
| ARCH-6 | PASS | `source: 'role'`；`EFFECT_ORDER` 分区未改 |
| ARCH-11 | **PASS（有保留）** | 重投弃权 / 非并列者显式拒绝；`DAY_LYNCH` 无 `lynched` 抛错；RUL-2 / RUL-7 / RUL-9 / RUL-12 均有裁决。**保留**：「能否投自己」未裁决（§4.6 / N12） |
| DATA-1 / DATA-2 | PASS | `seq` 严格递增；`DAY_STARTED` 进 `GameEventMap` 与 `GAME_EVENT_TYPES`；**payload schema 见 B2** |
| DATA-3 | PASS | `full-game.test.ts:116` 的 `replay(events) === state`；200 种子的 fuzz 也逐字节一致 |
| DATA-4 / DATA-5 | PASS | `rng.test.ts` 递归扫描；`DAY_STARTED` 的 `rngAfter` 已登记进 `RANDOM_CONSUMING_EVENTS`（`apply.ts:21-25`） |
| TEST-1 | **NEEDS WORK** | AC-1 / AC-3 / AC-10 部分缺口（§2），FEATURES F5 AC-6 的出局者投票无测试（`vote.ts` 覆盖 85 / 83.33，`73/76/138` 未覆盖） |
| TEST-2 | PASS | 96.73 / 92.85，无 ignore 注释（`tests/meta/coverage.test.ts`） |
| TEST-3 | PASS | `determinism.test.ts` |
| TEST-4 | PASS | `tests/setup/no-network.ts` |
| STYLE-1 ~ 7 | PASS | 文件名 kebab-case、具名导出、`night.ts` 362 行 < 400、无 `any` / `!` / TODO / 注释代码 |
| DOC-1 | **NEEDS WORK** | B2 的 schema 范围（只做 `DAY_STARTED`）只写在 §8.4 的清单里，没有作为偏离说明；F7 接线缺失没有记录；RFC-003 交接的两条缺口没有记录 |
| DOC-2 | PASS | 未新增依赖 |

---

## 7. 冲突与裁决依据

### 7.1 已关闭的 C-29

`RFCS.md` C-29 原状态是「非阻塞 RFC-003；阻塞 RFC-004」。本轮逐条复核：

- `RFCs/RFC-004...:5` 的 `Rules` 头已含 `RUL-12`；§2.6（`:77-81`）与 Q-004-4（`:134`）已改为「同批夜间死亡按 RUL-12 判 wolf 胜」；
- `FEATURES.md:67`（F6 AC-4）已含 RUL-12；
- `RULES.md:233`（RUL-1 依据句）已改；`RFCS.md:166`（C-6）与 `:190`（OQ-C6）已改；
- 差异只在于 `RFCs/RFC-004...:81` 还留着「原『同归于尽 → 平局』分支与『连续 N 天无进展 → 平局』兜底均已移除」——这是事实陈述，不是矛盾。

结论：**C-29 关闭**（见 `RFCS.md` §8.6 的更新）。

### 7.2 新登记

- **C-31（阻塞）**：`DAY_STARTED.diedLastNight` 顺序 + `speechStartSeat` 泄漏死因，冲突双方是 RFC-004 §2.1 / AC-2 与 `PRD.md:153`（FR-9）+ RFC-003 D-3 / §9.4。按权威顺序取 **PRD**：不得把「女巫毒了谁」放进公开 payload。修法见 §4.1。
- **C-32（非阻塞）**：`FEATURES.md:66`（F5 AC-4「+ 弃权」）vs `RULES.md:234`（RUL-2）/ RFC-004 AC-8 / `vote.ts:128`。按 `PRD.md:349`（D40）把 RA-2 的裁决权委托给 RULES、且 CR-002 已由用户拍板，**按 RUL-2 判**，FEATURES 待 `/manage-changes` 修。
- **C-33（非阻塞）**：`FEATURES.md:68`（F7 AC-1/AC-3）与 RFC-002 §2.4 的 `Modifier` 插入点，在 RFC-004 新增的投票 / 胜负结算上没有接线（PROBE-C）。v1 不注册任何 modifier，所以当前无可观察行为差异；但 F7 是 Must，且它是 RFC-002 评审 N9 明确交给 RFC-003/004 的欠条。

---

## 8. 阻塞项（必须修复后才能合并）

### B1 · `DAY_STARTED` 的公开顺序泄漏死因（C-31）

**复现**（两个合法 action，均通过 `step` 校验；残局只决定谁已出局）：

```
state = makeNightState({ phase: 'NIGHT_WITCH', night: { killTarget: 9 } })   // roles: wolf×3/seer/witch/hunter/villager×3
step(state, { type: 'WITCH_ACT', seat: 5, potion: 'poison', target: 3 })
→ 公开事件：
  PHASE_CHANGED  public {"from":"NIGHT_RESOLVE","to":"DAY_ANNOUNCE"}
  DAY_STARTED    public {"day":2,"diedLastNight":[9,3],"speechStartSeat":1}
  PHASE_CHANGED  public {"from":"DAY_ANNOUNCE","to":"DAY_SPEECH"}
```

`diedLastNight` 的第 1 位 = 狼刀、第 2 位 = 毒药（`src/engine/resolve/deaths.ts:69-86` 的结算顺序），任何观察者都能据此还原女巫的毒药目标；`speechStartSeat` 又独立地确认了「第一位死者」是 9。行号：`src/engine/phases/day.ts:47,67`、`src/engine/apply.ts:237`、`src/engine/resolve/deaths.ts:69-86`；规格：`RFCs/RFC-004...:24,31,107`；对照：`RFCs/RFC-003...:159,284`、`PRD.md:153`。

**修复方向**（需要用户先裁决，再走 `/manage-changes`；实现者不必在本次提交里猜）：

1. `diedLastNight` 改成与死因无关的顺序（座位升序）；
2. `speechStartSeat` 改成与死因无关的规则（座位最小死者的下一位 / 每天抽一次），并同步 PRD 对「首个死者」的解释；
3. 补回归测试：交换两组死亡的座位，公开 payload 应完全一致（顺序 + 起点都不随死因变化）。

### B2 · 四个新事件缺 payload schema（阻塞）

**复现**：

```
$ # 临时测试打印（已删）
EVENT_TYPES 18 SCHEMAS 10
MISSING SPEECH,SPEECH_SKIPPED,VOTE_CAST,VOTE_REVEALED,WOLF_CHAT_POSTED,SELF_EXPOSE,AI_THOUGHT,DEGRADED
```

前四项是 RFC-004 拥有的 payload。行号：`src/shared/schemas.ts:193-197`（只有 `DAY_STARTED`）、`:205-216`（`PAYLOAD_SCHEMAS` 10 项）、`:139`（`EventSchema` 的 payload 是 `z.unknown()`）；`tests/shared/schemas.test.ts:99-110`（把缺四项的集合写死）；`tests/engine/events.test.ts:180-181`（跳过未登记类型的注释）。依据：`RFCs/RFC-001...:193,268`、`RFCS.md:170`（C-10）、RFC-003 的 B3 先例。

**修复**：补 `SpeechPayloadSchema`（`seat` + `text`）、`SpeechSkippedPayloadSchema`、`VoteCastPayloadSchema`（`seat` + `target: SeatId | 'abstain'`）、`VoteRevealedPayloadSchema`（`votes` 数组元素同 `VoteCast`），登记进 `PAYLOAD_SCHEMAS`；把键集合断言改成「覆盖 `GAME_EVENT_TYPES` 中已拥有者」的表驱动检查；用真实一天的事件（发言 → 投票 → 公布）逐条过一遍 `makeEventEnvelopeSchema`。

---

## 9. 非阻塞项

1. **N1（测试）· AC-1 的「从起点顺时针」不设防**：`speechOrder` 忽略 `startSeat` 时 8/8 全绿（P1）。补一条断言 `speechOrder(state)[0] === state.speech.startSeat`，并直接断言整段序列等于「从起点旋转」。
2. **N2（测试）· AC-3 的「由 rng 决定」不设防**：固定取 `ordered[0]` 时 19/19 全绿（P3）。补一条「不同 seed / 不同 rng 状态 → 起点不全相同」或用 `nextInt` 的期望值做直接断言。
3. **N3（测试 + 文档）· AC-10 的「狼死于放逐」不设防**（P8，20/20 全绿）；RFC-004 §8.5 的 AC-10 证据表把 `win.test.ts` 算成了死因用例。补一条「放逐最后一只狼 → `GAME_ENDED(good, all-wolves-dead)`」；修正证据表。
4. **N4（测试）· FEATURES F5 AC-6「出局玩家不参与后续投票」无测试**：`src/engine/phases/vote.ts:72-78` 的三条拒绝分支（死投票者 / `ALREADY_VOTED` / `TARGET_NOT_ALIVE`）都没有用例（覆盖率 85 / 83.33，未覆盖 `73/76/138`）。至少补「出局者投票 → `NOT_YOUR_TURN`」与「同轮二次投票 → `ALREADY_VOTED`」。
5. **N5（AC-14 断言偏弱）**：`tests/engine/lynch.test.ts:158-162` 的 `result === ('draw' as never)` 类型层不可能成立；`:145` 只查夹具键。建议改成「`GAME_ENDED` 的 `result` 只能是类型联合的两值」+ 用 `expectTypeOf` 断言 `GameState` 不含该字段。
6. **N6（F7 / C-33）**：`VOTE_RESOLVE` / `DEATH_RESOLVE` / `WIN_CHECK` 三个 `ResolutionPoint` 没有调用点；`step(..., [modifier])` 对真实 handler 无效（PROBE-C）。要么在本 RFC 的 `settle` / `lynchEntry` / `checkWin` 调用点接 `applyModifiers` 并补真实路径测试，要么由 `/manage-changes` 把 F7 的可观察面收窄。
7. **N7（liveness）**：`step.ts:238-246` 的 `AUTO_PHASE_LIMIT` 到 8 次后**静默停止**；若某天 entry 不收敛，会停在一个 `transitions` 为空的阶段、之后所有 action 都 `Rejected`，且没有错误。当前 entry 最多 2 步，不可达；建议超限时抛 `Error`（ARCH-11 的精神）。
8. **N8（可维护性）**：`tallyOf` / `outcomeOf`（`vote.ts:22-48`）与 `applyVoteRevealed`（`apply.ts:158-191`）是两份决胜逻辑，靠实现纪律保持一致；`pendingVoters`（`vote.ts:51-56`）是死导出；进入新夜不清 `speech` / `votes` / `runoff` / `lynched`（当前无读者，但 `state` 会携带陈旧派生值）。
9. **N9（文档）**：`README.md:13` 仍说只能跑第一夜；`:38-40` 的进度/下一步会在状态变更后过期。`tests/engine/death-resolve.test.ts:58` 的标题仍写 `DAY_ANNOUNCE`（断言是 `DAY_SPEECH`）；`RFC-004:5` 列了已移除的 `RUL-10`、漏了 `RUL-7`；RFC-004 §3 把 `win.test.ts` 说成 RFC-004 的「两次判定时序」。
10. **N10（跨 RFC 交接）**：RFC-003 评审留给 RFC-004 的两条没有记录——「天黑了」没有公开事件（`visibility.ts:25` 把所有 `to: NIGHT_*` 设为 `server`）、终局之夜没有公开死亡播报（`GAME_ENDED` 只有 `result` / `condition`）。它们不阻塞 RFC-004 的代码，但阻塞 RFC-007 / RFC-013 的读法；建议写进 RFC-004 §8.7 的缺口表，或由 `/manage-changes` 决定 `GAME_ENDED` 是否携带死者。
11. **N11（流程）**：RFC-003 现为 `Spec changed`；AC-16 的改写与四处 `DAY_SPEECH` 断言我已核对一致，但它需要重新收口为 `Reviewed`（或被再评审一次），否则 RFC-005/006 按 `AGENTS.md` 硬规则 2 不能开工。**不阻塞 RFC-004 的代码**（RFC-004 开工时它还是 `Reviewed`，改动是 RFC-004 造成的）。
12. **N12（规则缺口）**：「投票给自己」没有被 `RULES.md` §6 裁决（§4.6）；实现默认允许，测试没有用例。不阻塞，但建议在 `/manage-changes` 里补 RUL-13 或明确写明这是有意的允许。

---

## 10. 我实际验证了什么 / 没验证什么

**实际跑了、并贴了真实输出的**：

- `pnpm typecheck` / `lint` / `format:check` / `build` / `test` / `pnpm exec vitest run --project unit --coverage` 全部 exit 0；`pnpm test` 41 files / 337 tests；覆盖率 96.42 / 92.85 / 96.87 / 96.73（`src/engine/` 97.74 / 94.59）。
- `pnpm test:e2e`（skipped，无 e2e 用例）与 `pnpm selfplay`（exit 1，RFC-015 占位；C-5 已登记的偏离）。
- 10 条变异探针 + 每次注入前的「目标字符串恰好 1 处」断言 + 每次的 `git checkout --` 恢复；结束时 `git status --porcelain` 为空。
- 200 个固定种子的合法动作 fuzz（含屠城模式）：无崩溃、无卡死、`replay` 一致。
- 两条只读探针：两个死者之夜的公开 payload（B1 的复现）、`step(..., [modifier])` 是否调用 modifier（C-33）。

**没能验证的**：

- **Windows**：本机是 macOS，未在 Windows 上复跑；`tests/helpers/source-scan.ts` 的 POSIX 归一化在 RFC-002 已修，但本 RFC 没有 Windows 实跑证据。
- **浏览器 / UI / Playwright**：本 RFC 没有 UI，`tests/e2e/` 无用例；`TEST-6` 从 RFC-012 起生效。
- **真实 LLM / 服务端**：本 RFC 不涉及；RFC-006/007 的路径未验证。
- **投影**：`project()` 不存在（RFC-007），AC-5 只在 `visibleTo` 元数据层验证；`isVisibleTo` 的行为矩阵按 RFC-001 §6 仍归 RFC-005。
- **变异探针 P1 / P3 / P8 的结论是「没有测试变红」**——这本身就是结论（测试不设防），不是「跑不起来」。

**本次评审对仓库的改动**：只新增本文件，并把 `RFCS.md` 的 RFC-004 状态改为 `Changes requested`、登记 C-31 / C-32 / C-33、关闭 C-29、版本 +1。没有改 `src/`、`RULES.md`、`PRD.md`、`FEATURES.md`，没有 commit。

---

## Round 2 -- 2026-11-18

> 评审方式：`/review-rfc 004`（独立 subagent，全新上下文，`reasoning_effort: max`）。本会话没有参与本仓库任何代码 / RFC / 测试的写作。
> 基线：`main` @ `4693649`，评审开始时 `git status --porcelain` 为空。
> 本轮按用户要求**只复核 Round 1 的两个阻塞项（C-31、B2）与三条「测试不设防」**；Round 1 已判定 PASS 或已关闭的项不再重查。权威顺序仍为 `PRD.md > FEATURES.md > RULES.md > RFC > 计划`。

结论：**Changes requested** · Overall Risk Level: **Medium**

**一句话**：死因泄漏的**代码**已经修对，`diedLastNight` 与 `speechStartSeat` 两个公开字段都只依赖「谁死了」；但 **C-31 的第二条路径（`speechStartSeat`）没有一条会因旧实现复活而变红的测试**——现有回归用例的死者恰好是 1 与 9，顺时针绕回后两种规则得到同一个起点，反向探针（M2 / M3）跑完整套 342 个用例仍全绿。按 `REVIEW-PROMPT.md` §3「只做第 1 条的，按未关闭处理」，C-31 仍按未关闭处理。B2 与三条「测试不设防」本轮确认关闭。

### R2.1 门禁实跑（真实输出）

本机 macOS / Node 22.22.2 / pnpm 10.33.0，工作树干净（`4693649`）。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
EXIT:0

$ pnpm lint
> eslint .
EXIT:0

$ pnpm format:check
> prettier --check .
All matched files use Prettier code style!
EXIT:0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
✓ built in 63ms
vite v8.3.8 building ssr environment for production...
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
✓ built in 9ms
EXIT:0

$ pnpm test
 Test Files  41 passed (41)
      Tests  342 passed (342)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  34 passed (34)
      Tests  308 passed (308)
All files        |   96.44 |    92.9 |   96.92 |   96.75 |
 engine         |   97.74 |   94.59 |     100 |   97.53 |
 engine/phases  |   94.44 |   90.62 |   92.45 |   95.38 |
  day.ts        |   96.15 |   79.41 |     100 |   97.61 | 25
  lynch.ts      |   92.85 |   83.33 |     100 |   92.85 | 26
  vote.ts       |      85 |   83.33 |   78.94 |   86.53 | 52-55,73,76,138
EXIT:0
```

- 与 RFC-004 §9.4 自称的 `342 / 行 96.75 / 分支 92.90` **逐项一致**；`README.md:11` 的 342 与 96.8 / 92.9 也一致（取整）。
- `TEST-2` 门禁（`src/engine/` 行 ≥90 / 分支 ≥85）达标：**97.53 / 94.59**。
- `auto.ts` 0% 仍是只有 `type` 导出的类型文件，不是未测分支。
- **不适用（已实跑核对）**：`pnpm test:e2e` → exit 0，`skipped：tests/e2e/ 下没有用例`（Playwright 从 RFC-012 起生效）；`pnpm selfplay` → exit 1，`pnpm selfplay 未实现（RFC-015）`（RFC-001 C-5 已登记的临时偏离）。Windows / 浏览器 / LLM / 服务端路径本 RFC 不涉及，未验证。

### R2.2 C-31 · 第一条路径已修，第二条路径未设防（阻塞）

#### 复现 Round 1 的攻击路径（现在已不再泄漏）

用 Round 1 的同一条真实路径：`makeNightState({ phase: 'NIGHT_WITCH', night: { killTarget: 9 } })`，女巫 5 号毒 3 号；再把刀口与毒口对调。

```
kill=9 poison=3 public=[
  PHASE_CHANGED {"from":"NIGHT_RESOLVE","to":"DAY_ANNOUNCE"},
  DAY_STARTED   {"day":2,"diedLastNight":[3,9],"speechStartSeat":4},
  PHASE_CHANGED {"from":"DAY_ANNOUNCE","to":"DAY_SPEECH"}
]
kill=3 poison=9 public=[
  PHASE_CHANGED {"from":"NIGHT_RESOLVE","to":"DAY_ANNOUNCE"},
  DAY_STARTED   {"day":2,"diedLastNight":[3,9],"speechStartSeat":4},
  PHASE_CHANGED {"from":"DAY_ANNOUNCE","to":"DAY_SPEECH"}
]
```

两组公开 payload **逐字相同**，`PLAYER_DIED` 仍只在 `server` 侧（未出现在 public 列表里）。第一条泄漏路径（`diedLastNight` 顺序）确实修好了；Round 1 的 `[9,3] / start 1` 已不再出现。

#### 反向探针（每条都先断言目标字符串恰好出现 1 次，跑完 `git checkout --` 并断言 `git diff --quiet`）

| # | 改动 | 定向测试 | 结果 | 结论 |
|---|---|---|---|---|
| M1 | `day.ts` 去掉 `diedLastNight` 的 `.sort((a,b)=>a-b)` | `day.test.ts` | **1 failed / 11 passed**（C-31 的 `diedLastNight` 用例） | 第一条路径**有效** |
| **M2** | `day.ts` 的 `speechStartOf` 从「座位最小」改回 `deaths[0]`（结算顺序第一位） | **`pnpm test` 全套** | **41 files / 342 tests 全绿** | **第二条路径不设防（阻塞）** |
| **M3** | `day.ts` 的 `speechStartOf` 从「座位最小」改成「座位最大」 | **`pnpm test` 全套** | **41 files / 342 tests 全绿** | AC-2 的「最小」也没有锁 |
| M4 | `day.ts` 的 `pivot` 固定为 `-1` | `day.test.ts` | **1 failed / 11 passed** | Round 1 P1 已关闭 |
| M5 | `day.ts` 的无死者分支固定取 `ordered[0]`（仍消费 rng） | `day.test.ts` | **1 failed / 11 passed** | Round 1 P3 已关闭 |
| M6 | `lynch.ts` 对被放逐的 wolf 跳过 `checkWin` | `lynch.test.ts` | **1 failed / 7 passed** | Round 1 P8 已关闭 |
| M6b | `lynch.ts` 的 `checkWin` 固定为 `null` | `lynch.test.ts` | **2 failed / 6 passed** | 与 RFC §9.2 的「两条变红」一致 |
| M8 | 从 `PAYLOAD_SCHEMAS` 删掉 `SPEECH` | `schemas.test.ts` + `events.test.ts` | **1 failed / 25 passed**（2 files / 26 tests） | B2 的登记表**有效** |
| M7 | `SpeechPayloadSchema.text` 改成 `z.number()` | **`pnpm test` 全套** | **41 files / 342 tests 全绿** | 新 schema 无行为测试（非阻塞，见 R2.4） |

探针结束后 `git status --porcelain` 为空；全套 342 个用例在干净树上再跑一遍仍全绿。

#### 为什么 M2 / M3 全绿：夹具的死者是 1 和 9，绕回后起点相同

`tests/fixtures/day.ts:94-101` 的 `twoDeaths` 取「存活非 wolf 的**号码最小者与最大者**」。当前固定种子下实际是 **1 与 9**（临时探针打印：`C-31 A: {"diedLastNight":[1,9],"speechStartSeat":2}`），而 `tests/engine/day.test.ts:138` 的注释写的是「3 与 9」——注释与夹具不符。

- 结算顺序起点若取「第一位死者」：狼刀 9 → `nextAliveSeat(9)` 绕回 **2**；狼刀 1 → `nextAliveSeat(1)` 也是 **2**。
- 座位最大规则：两种场景都取 9 → 仍是 **2**。
- 座位最小规则（现行）：两种场景都取 1 → 仍是 **2**。

于是 `expect(a.speechStartSeat).toBe(b.speechStartSeat)`（`day.test.ts:134-140`）在三种实现下都通过。它不是「断言了正确规则」，只是「断言了两个相同的输入得到相同的输出」。

同一问题也覆盖了 AC-2：`day.test.ts:18-33` 的标题仍写「结算顺序第一位死者的下一位」，用的 `reachDay()` 只有**一个**死者（单死者时最小 = 结算顺序第一位），所以 M2 / M3 下也全绿。**AC-2 在 4b 之前的新定义「座位最小的死者」目前没有任何会红的测试。**

#### 一个能区分三条规则的直接探针

用两名死者 **3 与 7**（不跨绕回边界）构造 `DAY_ANNOUNCE`，`pendingDeaths: [7,3]`：

```
DAY_STARTED {"day":2,"diedLastNight":[3,7],"speechStartSeat":4}
```

- 座位最小（现行）：3 → 下一个存活 4；
- 结算顺序第一位：7 → 下一个存活 8；
- 座位最大：7 → 8。

临时用例断言 `speechStartSeat === 4` 后，在 M2 下**变红**（实跑输出：`× 两名死者 3 与 7：起点必须取座位最小者 3 的下一位（4）…`）；把它删掉后，仓库自带的 342 个用例在 M2 下全绿。**修复只需要把回归夹具换成不跨边界的死者对，并直接断言「最小死者的下一位」这个期望值**，而不是只断言两个场景互相相等。

#### C-31 结论

- **实现正确**：`src/engine/phases/day.ts:46-49` 用 `reduce(min)` 取最小死者；`:70` 对公开数组按座位升序排序；两个公开字段都不再依赖死因顺序。
- **回归测试不完整**：第二条路径的测试是空断言；把修复改回去，全套测试不红。按 `REVIEW-PROMPT.md` §3，C-31 **不算关闭**。

### R2.3 B2 · 四个 payload schema 已落地并登记（关闭）

`src/shared/schemas.ts:193-208` 新增 `SpeechPayloadSchema` / `SpeechSkippedPayloadSchema` / `VoteCastPayloadSchema` / `VoteRevealedPayloadSchema`，`:226-229` 登记进 `PAYLOAD_SCHEMAS`（10 → 14）。剩下的 `WOLF_CHAT_POSTED` / `SELF_EXPOSE` / `AI_THOUGHT` / `DEGRADED` 分属 RFC-005/006/007/010，不在本 RFC 范围。

- **反向探针 M8**：删掉 `SPEECH` 登记 → `schemas.test.ts` 的键集合用例红（连同 `events.test.ts` 共 1 failed / 25 passed）。登记表本身是有效的。
- **真实事件校验**（只读临时探针，跑完即删）：用真实路径走完「发言 / 跳过 / 投票 / 公布」一整天，得到事件类型 `["SPEECH","SPEECH_SKIPPED","PHASE_CHANGED","VOTE_CAST","VOTE_REVEALED"]`；逐条用 `makeEventEnvelopeSchema(PAYLOAD_SCHEMAS[type])` 校验，全部通过，`MISSING: []`。说明四个 schema 与真实 payload 形状一致。
- **但**（非阻塞，见 R2.4 N1）：`tests/shared/schemas.test.ts` 只断言「登记了哪些键」与「有 `safeParse`」；`tests/engine/events.test.ts:179-187` 只跑一条**夜间**路径，`SPEECH` 等四个事件根本不会出现，且 `:181` 的注释还写着「如 SPEECH 归 RFC-004」。M7 把 `text` 改成 `z.number()` 后全套仍绿，证明 schema 的行为没有被锁。

**结论：B2 关闭。** 缺 schema 的阻塞已消除；schema 的行为测试是新登记的非阻塞项。

### R2.4 非阻塞项（Round 2）

1. **N1（测试）· 四个新 schema 没有行为测试**：`tests/shared/schemas.test.ts` 只查登记键；真实路径校验只覆盖夜间。M7 全绿。建议：
   - 每个新 schema 一对正反例（`SPEECH.text` 非字符串、`VOTE_CAST.target` 越界 / 非 `abstain` 字符串、`VOTE_REVEALED.votes` 元素缺字段）；
   - 把真实一天（发言 → 投票 → 公布）的每条事件过 `makeEventEnvelopeSchema`，按 `GAME_EVENT_TYPES` 中「已有 schema 的类型」表驱动，而不是再写死 14 个键。
2. **N2（测试 / 夹具）· AC-2 的「座位最小」与 C-31 起点路径**：见 R2.2，这是本轮唯一的阻塞项，修复建议也写在那里。
3. **N3（文档）· 关键注释仍写着旧的泄漏行为**（直接和 C-31 相反）：
   - `src/shared/events.ts:70`：`/** 按死亡结算顺序。 */`（这是 `DayStartedPayload.diedLastNight` 的权威类型注释）；
   - `src/engine/phases/day.ts:39`：`取**结算顺序第一位**死者的下一位存活席位`（函数自己的 docblock）；
   - `src/engine/resolve/deaths.ts:83`：`DAY_STARTED.diedLastNight 与「发言起点」都依赖死亡结算顺序`；
   - `src/engine/apply.ts:235`：`昨夜死者按结算顺序累积（DAY_STARTED.diedLastNight 读它）`；
   - `src/shared/schemas.ts:12-13,144`：仍只提 `GameStartedPayload` / `DayStartedPayload` 两个归属，未提 RFC-004 新增的四个；
   - `tests/engine/day.test.ts:18` 的用例标题、`:138` 的「3 与 9」；
   - `tests/engine/events.test.ts:181` 的「如 SPEECH 归 RFC-004」。
   这些不是功能缺陷，但 `events.ts:70` / `day.ts:39` 是下一个实现者最可能照着写的地方，**建议与阻塞项一起修**。
4. **N4（文档）· RFC-004 §8.5 的证据表仍写旧规则**：`:192` 的 AC-2 仍写「起点 = 结算顺序第一位死者的下一位存活席位」；`:200` 的 AC-10 仍把 `win.test.ts` 算成死因用例（`win.test.ts` 是纯谓词表；「狼死于放逐」的新用例在 `lynch.test.ts:60-81`）；`:97` 仍把 `win.test.ts` 说成「两次判定的时序」（实际在 `lynch.test.ts` / `death-resolve.test.ts`）。§8.6 的 337 / 96.42 / 92.85 是 Round 1 的历史输出，可保留，但不要当成当前数。
5. **N5（文档 / 流程）· `RFCS.md` 的 C-31 / C-32 行是 5 个单元格、且没有行尾 `|`**：这两行在「已修复」后面追加了一个第 5 格，原来的第 4 格仍写着 `Open`；部分 Markdown 渲染与 `/workflow-status` 会把它们读成未关闭。本轮已在 `RFCS.md` 里修正（C-31 标成「Round 1 → Round 2 未关闭」，C-32 标成 Closed）。
6. **N6（测试计划）· `TEST-STRATEGY.md` 的 RFC-004 小节没有 AC-4b**：`:201-215` 的 criteria 只有 `1、2、3、4`，且仍写「有死者时起点为死者下一位」；`:3` 的来源仍是 `RFCS.md v2.26`（当前 v2.28+）。新 AC 与 C-31 回归没有进计划。建议补一行 `4b / C-31` 并同步措辞。
7. **N7（规格）· PRD / FEATURES 的「首个死者」仍未定义成「座位最小」**：`PRD.md:149`（FR-5）、`PRD.md:343`（D34）、`FEATURES.md:65`（F4 AC-2）都只说「首个死者」；`CHANGE-REQUEST-008` §3.1 说「并同步 PRD 对首个死者的解释」，但落地清单与提交里没有 PRD。当前 RFC 的「座位最小」不与 PRD 文字冲突（PRD 没规定顺序），但同一句歧义正是 C-31 的起因；建议 `/manage-changes` 或一次 docs 提交把它写死。
8. **N8（文档）· README 仍说只能跑第一夜**：`README.md:13`「引擎现在能跑完**第一夜**……白天与投票是 RFC-004 的活」已经与 `Implemented` / `Reviewed` 的 RFC-004 矛盾；`:11` 的「3 个 `Reviewed`、1 个 `Implemented`」在本次状态变更后也会过期。这是 Round 1 N9 的残留，非阻塞。
9. **N9（提交纪律，非代码）**：C-31 的代码修复实际落在 `eeceb96`（提交信息是 `docs(process): ...`），而不是 `4693649`（`fix(rfc-004)` 只含 schema / 测试 / 文档）；`4693649` 的说明「修掉死因泄漏」在 `git show` 里看不到 `day.ts`。不影响行为，但下一次审计 / revert 容易漏。建议后续把安全修复单独提交。

### R2.5 维度结论

| 维度 | 结论 | 说明 |
|---|---|---|
| 1. RFC 符合度 | **NEEDS WORK** | `diedLastNight`（AC-4b）与代码行为符合新 §2.1；但 AC-2 的「座位最小的死者」没有会红的测试，C-31 第二条路径未被反向验证，按 Round 1 的关闭标准仍阻塞。 |
| 2. RULES 合规 | **NEEDS WORK（TEST-1 / DOC-1）** | ARCH-3/4/5/6/11、DATA-2、STYLE-1~7 未受本轮改动影响且仍 PASS；TEST-1 在 AC-2 上缺一条有效测试；DOC-1 有多处与 C-31 相反的注释。 |
| 3. 安全 | **PASS（有保留）** | 当前没有可复现的死因泄漏：两组相反死因顺序的公开 payload 完全相同，`PLAYER_DIED` 仍为 `server`。保留：`speechStartSeat` 的回归锁缺失，无法阻止将来改回结算顺序。 |
| 4. 性能 | **N/A** | 纯函数，9 席；新增的 `reduce(min)` / `sort` 都是 O(死者数) ≤ O(9)，无 I/O。 |
| 5. 可维护性 | **NEEDS WORK（非阻塞）** | 夹具注释与真实座位不符；`twoDeaths` 取最小 / 最大座位导致回归用例退化为「相同输入相同输出」；多处注释仍描述旧行为。 |

**跳过的检查（显式）**：PRD Product Type 仍是 game + web app；本 RFC 无 UI / HTTP / LLM / 存储 / 浏览器运行路径，A11Y、响应式、首屏预算、SEO、认证、Playwright 冒烟全部 N/A（`RULES.md:33-43` 的跳过表同样适用）。Round 1 已 PASS 的 AC 与已关闭的 C-29 / C-30 不重查；C-33 保持 Open（非阻塞，跨 RFC）。

### R2.6 阻塞项（必须修复后才能合并）

**B1（Round 2）· C-31 的 `speechStartSeat` 回归用例是空断言**

- **位置**：`tests/engine/day.test.ts:134-140`、`tests/fixtures/day.ts:94-101`、`tests/engine/day.test.ts:18-33`。
- **复现**：把 `src/engine/phases/day.ts:48` 的 `reduce(min)` 改成 `deaths[0] as SeatId`（结算顺序第一位），`pnpm test` → **41 files / 342 tests 全绿**；改成 `reduce(max)` 也全绿。也就是「改对改错都不红」。
- **原因**：`twoDeaths` 取存活非 wolf 的最小 / 最大座位 = 1 / 9；在 `nextAliveSeat` 的绕回规则下，`nextAliveSeat(1)` 与 `nextAliveSeat(9)` 都等于 2，所以两种死因顺序、三种起点规则都产出同一个 `speechStartSeat`。测试注释的「3 与 9」也与实际不符。
- **修复**：
  1. 让回归夹具使用**不跨绕回边界**的两名死者（如 3 与 7），或让 `twoDeaths` 接受显式座位；
  2. 断言 `DAY_STARTED.speechStartSeat` 等于「座位最小死者的下一位存活者」这个**独立算出的期望值**（不是两个场景互相相等）；
  3. 同时保留「交换死因顺序 → 公开 payload 完全相同」的断言；
  4. 把 `day.test.ts:18` 的 AC-2 用例改成双死者（或补一条双死者用例），标题改为「座位最小的死者」；
  5. 更新 `events.ts:70` / `day.ts:39` / `deaths.ts:83` / `apply.ts:235` 等与旧顺序相关的注释，避免下一个实现者照着写回泄漏。
- **验收**：M2（`deaths[0]`）与 M3（`max`）必须让新用例变红；M1（去掉 sort）继续让 `diedLastNight` 用例变红；干净树 342 + 新用例全绿。

### R2.7 我实际验证了什么 / 没验证什么

**实际跑了、并贴了真实输出的**：

- 五条门禁 + `test:e2e` / `selfplay`（见 R2.1）；`pnpm test` 342 / 41 files；unit 308 / 34 files；覆盖率 96.44 / 92.9 / 96.92 / 96.75（engine 97.74 / 94.59）。
- 9 条写代码的变异探针（M1~M8 + M6b）+ 每条注入前的「目标字符串恰好 1 处」断言 + 每次 `git checkout --` 恢复；结束时 `git status --porcelain` 为空。M2 / M3 / M7 都额外跑了**全套** `pnpm test`，确认不是「只跑一个文件」的偶然。
- 三个只读临时探针（跑完删除）：C-31 的公开 payload 复现（3/9 与 9/3 两组）；3 与 7 的中点起点（`speechStartSeat: 4`）；真实一天的四类 RFC-004 事件过 `makeEventEnvelopeSchema`（全部通过）。
- `git show` 核对 Round 1 修复实际落点：`day.ts` 的 C-31 改动在 `eeceb96`，`4693649` 只含 schema / 测试 / 文档（见 N9）。

**没能验证的**：

- **Windows**：本机 macOS，未复跑；`tests/helpers/source-scan.ts` 的 POSIX 归一化是 RFC-002 的既有结论，本轮没有 Windows 证据。
- **浏览器 / UI / Playwright**：本 RFC 无 UI；`tests/e2e/` 无用例，TEST-6 从 RFC-012 起生效。
- **真实 LLM / 服务端 / 投影**：本 RFC 不涉及；`project()` 仍归 RFC-007，AC-5 / 可见性矩阵的投影侧未验证。
- **M2 / M3 的结论是「没有测试变红」**——这本身就是本轮阻塞的结论，不是「跑不起来」。

**本次评审对仓库的改动**：追加本 Round 2 到 `reviews/REVIEW-RFC-004.md`；把 `RFCS.md` 的 RFC-004 状态改为 `Changes requested`，修正 C-31 / C-32 两行（C-31 标成未关闭、C-32 标成 Closed），版本 +1 并追加变更历史。没有改 `src/`、`tests/`、`RULES.md`、`PRD.md`、`FEATURES.md`，没有 commit；所有变异探针已恢复，`git status --porcelain` 只剩这两个文档文件。

## Round 3 -- 2026-11-18

> 评审方式：`/review-rfc 004`（独立 subagent，全新上下文，`reasoning_effort: max`）。本会话没有参与本仓库任何代码 / RFC / 测试的写作。
> 基线：`main` @ `c305b03`，评审开始时 `git status --porcelain` 为空。
> 本轮按用户要求**只复核 Round 2 的唯一阻塞项（C-31 / 发言起点）与同轮修掉的注释 / PRD / FEATURES 表述**；Round 1 / 2 已判定 PASS 或已关闭的项不重查。权威顺序仍为 `PRD.md > FEATURES.md > RULES.md > RFC > 计划`。

结论：**Reviewed** · Overall Risk Level: **Low**

**一句话**：Round 2 的阻塞项已真正修好——`twoDeaths` 夹具换成「wolf 刀村民 6 + witch 毒 wolf 2」，公开公告是 `[2,6]` 而结算顺序是 `[6,2]`；起点改为对 `dayAnnounceEntry` 的直接断言（`pendingDeaths` 为 `[7,3]` 与 `[3,7]` 时都必须是 4）；`M1` / `M2` / `M3` 三条反向探针实跑都会红。同轮声称同步的注释与 PRD / FEATURES 措辞基本落地，但仍有若干**非阻塞**的文档残留（RFC §8.5 的 AC-2 证据行、README:13、`day.test.ts:20` 等），见 R3.3 / R3.6。

### R3.1 门禁实跑（真实输出）

本机 macOS / Node 22.22.2 / pnpm 10.33.0，工作树干净（`c305b03`）。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
EXIT:0

$ pnpm lint
> eslint .
EXIT:0

$ pnpm format:check
> prettier --check .
All matched files use Prettier code style!
EXIT:0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
✓ built in 66ms
vite v8.3.8 building ssr environment for production...
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
✓ built in 9ms
EXIT:0

$ pnpm test
 Test Files  41 passed (41)
      Tests  342 passed (342)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  34 passed (34)
      Tests  308 passed (308)
-----------------|---------|----------|---------|---------|-------------------
All files        |   96.44 |     92.9 |   96.92 |   96.75 |
 engine          |   97.74 |    94.59 |     100 |   97.53 |
 engine/phases   |   94.44 |    90.62 |   92.45 |   95.38 |
  day.ts         |   96.15 |    79.41 |     100 |   97.61 | 25
EXIT:0
```

- 与 RFC-004 §9.4 的 `342 / 行 96.75 / 分支 92.90` **逐项一致**；`README.md:11` 的 342 与 96.8 / 92.9 也一致（取整）。
- `TEST-2` 门禁（`src/engine/` 行 ≥90 / 分支 ≥85）达标：**97.74 / 94.59**。
- **不适用（已实跑核对）**：`pnpm test:e2e` → exit 0，`skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）`；`pnpm selfplay` → exit 1，`pnpm selfplay 未实现（RFC-015）`（RFC-001 C-5 已登记的临时偏离）。Windows / 浏览器 / LLM / 服务端路径本 RFC 不涉及，未验证。
- 三条变异探针恢复后**重跑全套**：41 files / 342 tests 全绿；`git status --porcelain` 为空。

### R3.2 C-31 · 起点路径的空断言已修复（Round 2 阻塞项关闭）

#### 真实夜间路径现在就有区分力

Round 2 的复现是：`twoDeaths` 取「存活非 wolf 的最小 / 最大座位」，在实际种子上是 1 与 9，绕回后三种候选实现都得到 `speechStartSeat: 2`。现在夹具改成「wolf 刀第一个村民 + witch 毒第一只 wolf」；临时只读探针（跑完即删）打印：

```
TWO_DEATHS {"diedLastNight":[2,6],"speechStartSeat":3,"killTarget":6,"poisonTarget":2}
```

- 结算顺序是 `[6,2]`（刀 6、毒 2），公开 `diedLastNight` 是 `[2,6]`；`not.toEqual([killTarget, poisonTarget])` 现在断言的是一个真的不同，而不是永远相等的两个输入。
- 起点 3 是「座位最小的死者 2」的下一位存活者。若实现退回 `deaths[0]`，会取 6 → 7；若取最大死者，也会取 6 → 7。**这个真实夹具本身已经能区分「最小」与「结算顺序 / 最大」两种规则**——只是新用例还没有断言它的 `speechStartSeat`（见 R3.6 N1）。

#### 直接规则断言（`tests/engine/day.test.ts:134-157`）

新增用例不经过夹具，直接对 `dayAnnounceEntry` 断言；探针输出：

```
pendingDeaths [7,3] → DAY_STARTED {"day":2,"diedLastNight":[3,7],"speechStartSeat":4}
pendingDeaths [3,7] → DAY_STARTED {"day":2,"diedLastNight":[3,7],"speechStartSeat":4}
```

`4` 是「最小死者 3 的下一位存活者」；按结算顺序第一位（7）会得到 8，按最大死者（7）也会得到 8。两种 `pendingDeaths` 顺序都断言等于同一个期望值，等价于「交换死因顺序 → 公开 payload 完全相同」。另外把 3 与 7 真正标成已出局、`pendingDeaths: [7,3]` 的残局也得到同样 payload：

```
REALISH {"day":2,"diedLastNight":[3,7],"speechStartSeat":4}
```

#### 反向探针（每条先断言目标字符串在文件中恰好出现 1 次；跑完 `git checkout --` 并断言 `git diff --quiet`）

| # | 改动 | 定向测试 | 结果 | 结论 |
|---|---|---|---|---|
| M1 | `day.ts` 的 `dayAnnounceEntry` 去掉 `diedLastNight` 的 `.sort((a,b)=>a-b)` | `day.test.ts` | **2 failed / 10 passed**（`:125`、`:134`） | 公告排序路径仍设防 |
| **M2** | `day.ts` 的 `speechStartOf` 从「座位最小」改回 `deaths[0]`（结算顺序第一位） | `day.test.ts` | **1 failed / 11 passed**（`:134`） | **Round 2 的阻塞项已关闭**；不再出现「改坏实现仍全绿」 |
| **M3** | `day.ts` 的 `speechStartOf` 从「座位最小」改成「座位最大」 | `day.test.ts` | **1 failed / 11 passed**（`:134`） | 「最小」规则不再被「最大」同时满足 |

探针结束后 `git status --porcelain` 为空；再跑全套 342 个用例仍全绿。按 `REVIEW-PROMPT.md` §3 的双向验证（复现路径不再发生 + 改回去会红），**C-31 关闭**。

### R3.3 同轮文档表述同步 · 逐项核对

| 项 | 声称 / 预期 | 复核结果 |
|---|---|---|
| `events.ts:70` | `DayStartedPayload.diedLastNight` 的类型注释改成「按座位升序（不得携带死因顺序）」 | ✓ |
| `domain.ts:121` | `pendingDeaths` 说明保留内部结算顺序、公开时按座位重排 | ✓ |
| `apply.ts:235` | 同上 | ✓ |
| `deaths.ts:83-84` | 内部顺序 vs 公开公告 / 起点只看座位 | ✓ |
| `day.ts:39,46-47` | docblock 与行内注释改成「座位最小的死者」 | ✓ |
| `PRD.md:149`（FR-5） | 「当日死者中座位最小者的下一位」+「不按死亡结算顺序——那会泄漏死因，见 C-31」 | ✓ |
| `PRD.md:343`（D34） | 「死者中座位最小者的下一位」+「避免泄漏死因」 | ✓ |
| `FEATURES.md:65`（F4 AC-2） | 「死者中座位最小者」的下一位 +「不按死亡结算顺序」 | ✓ |
| `TEST-STRATEGY.md:206` | 新增 AC-4b 行 | ✓ |
| `TEST-STRATEGY.md:3` | 版本 v1.16 / 来源 `RFCS.md v2.30` | ✓ |
| `README.md:11` | 引擎能跑完一整局 | ✓ |
| `RFCs/RFC-004...:200` | §8.5 的 AC-10 证据表 | ✓ |
| `README.md:13` | 仍写「引擎现在能跑完**第一夜**…白天与投票是 RFC-004 的活」 | ✗ 非阻塞 |
| `RFCs/RFC-004...:192` | §8.5 的 AC-2 仍写「起点 = 结算顺序第一位死者的下一位存活席位」 | ✗ 非阻塞；提交信息声称已修，实际只改了 AC-10 |
| `RFCs/RFC-004...` §8.5 | 新增的 AC-4b 没有对应的证据行 | ✗ 非阻塞 |
| `RFCs/RFC-004...:97` | §3 仍把 `win.test.ts` 说成「两次判定的时序」 | ✗ 非阻塞（Round 2 N4 残留） |
| `RFCs/RFC-004...:182` | §8.4 的 `schemas.ts` 仍只写 `DAY_STARTED` schema | ✗ 非阻塞（B2 残留） |
| `RFCs/RFC-004...` §9.5 | 「提交归属更正：C-31 的代码修复实际落在 `4693649`；`eeceb96` 与 C-31 无关」 | ✗ 与 git 历史相反：`4693649` 不含 `day.ts`；`eeceb96` 才含 C-31 的 9 行代码修复（见 R3.6 N11） |
| `tests/engine/day.test.ts:20` | AC-2 用例标题仍写「结算顺序第一位死者的下一位存活席位」 | ✗ 非阻塞；行为已由 `:134` 覆盖，但标题会误导 |
| `tests/engine/day.test.ts:136` | 注释说三种候选实现「会得到三个不同答案」 | ✗ 注释不准确：结算顺序与最大死者都得到 8，只有最小得到 4 |
| `src/shared/schemas.ts:12-13,144` | 仍只提 `GameStartedPayload` / `DayStartedPayload`，未提新增四个 | ✗ 非阻塞（Round 2 N3 残留） |
| `tests/engine/events.test.ts:181` | 仍写「如 SPEECH 归 RFC-004」 | ✗ 非阻塞（Round 2 N3 残留） |
| `TEST-STRATEGY.md:99` | RFC-004 的「验收标准」仍为 16（加上 AC-4b 应为 17） | ✗ 非阻塞 |
| `TEST-STRATEGY.md:204` | 仍写「有死者时起点为死者下一位」，未写「座位最小的死者」 | ✗ 非阻塞；AC-4b 行已补 |
| `changes/CHANGE-REQUEST-008.md` §6 | 落地清单 7 项，未登记本轮补的 PRD FR-5 / D34、FEATURES F4 AC-2 同步 | ✗ 非阻塞（可追溯性） |

### R3.4 维度结论

| 维度 | 结论 | 说明 |
|---|---|---|
| 1. RFC 符合度 | **PASS** | C-31 的两条路径（公告顺序、发言起点）都在真实行为与测试上成立；AC-2 / AC-4b 现在有直接规则断言，M1 / M2 / M3 都会红。RFC §8.5 的 AC-2 证据行仍是旧规则，属文档不实，不是行为缺陷。 |
| 2. RULES 合规 | **PASS（DOC-1 非阻塞）** | ARCH-3 / ARCH-4 / ARCH-5 / ARCH-11、DATA-3 未受本轮改动影响；342 条全绿。DOC-1 的实施记录仍有 §8.5 AC-2 / §3 / §8.4 三处旧表述，非阻塞。 |
| 3. 安全 | **PASS** | 公开 `DAY_STARTED` 的两个字段都只依赖「谁死了」：真实夹具 `[6,2]` 结算 → 公开 `[2,6]`、起点 3；合成用例两种顺序都得到 4。没有新的泄漏面。 |
| 4. 性能 | **N/A** | 纯函数、9 席；`reduce` / `sort` 都是 O(死者数) ≤ O(9)，无 I/O；本轮未新增运行时路径。 |
| 5. 可维护性 | **NEEDS WORK（非阻塞）** | 新测试有直接断言、可读性尚可；但测试标题 / 注释仍写旧规则，`twoDeaths().speechStartSeat` 未被读取，文档残留见 R3.3。 |

**跳过的检查（显式）**：按用户要求，Round 1 / 2 已 PASS 或已关闭的项（B2 的四个 schema、AC-1 / AC-3 / AC-10 的补测、C-29 / C-30 / C-32 / C-33、AC-5 ~ AC-16 的行为）本轮不重查。PRD Product Type 仍是 game + web app；本 RFC 无 UI / HTTP / LLM / 存储 / 浏览器运行路径，A11Y、响应式、首屏预算、SEO、认证、Playwright 冒烟全部 N/A（`RULES.md:33-43` 的跳过表同样适用）。

### R3.5 阻塞项

**无。** Round 2 的唯一阻塞项（C-31 的 `speechStartSeat` 空断言）已通过「真实夹具 + 对 `dayAnnounceEntry` 的直接规则断言 + M2 / M3 反向探针」关闭。

### R3.6 非阻塞项

1. **（测试）真实夹具的 `speechStartSeat` 未被断言**：`tests/fixtures/day.ts:132-137` 返回 `speechStartSeat: 3`，但 `day.test.ts:125-132` 只用了 `diedLastNight` / `killTarget` / `poisonTarget`。补一句 `expect(night.speechStartSeat).toBe(3)` 可把起点规则锁在真实夜间路径上（M2 / M3 会红），并消除这个死字段。
2. **（文档）RFC §8.5 的 AC-2 证据行是旧规则**（`:192`）且没有 AC-4b 的行；本轮提交信息声称「§8.5 的 AC-2 / AC-10 证据表」已修，实际只改了 AC-10。建议改成「座位最小的死者」并补 AC-4b 证据。
3. **（文档）README:13 仍说只能跑第一夜**，与 `:11` 和 `Implemented` / 本轮 `Reviewed` 矛盾；`:39-40` 的「Implemented（Round 1 / 2 修复后）」与「下一步：/review-rfc 004」也会在本轮后过期。建议与 `RFCS.md` 状态一起同步。
4. **（测试文档）`tests/engine/day.test.ts:20` 的 AC-2 用例标题仍写「结算顺序第一位死者」**；测试本身只有单死者（单死者时最小 = 结算顺序第一位），所以它不区分规则。建议标题改成「座位最小的死者」，并把 `:134` 的双死者用例移进 AC-2 的 `describe`（或至少补一条双死者断言）。
5. **（注释）`tests/engine/day.test.ts:136` 的「三个不同答案」不准确**：结算顺序与最大死者都得到 8，只有「最小」得到 4。测试仍能红，但注释应改成「最小 → 4；结算顺序 / 最大 → 8」。
6. **（注释残留）`src/shared/schemas.ts:12-13,144` 仍只提两个 payload 归属**（未提 `SPEECH` / `SPEECH_SKIPPED` / `VOTE_CAST` / `VOTE_REVEALED`）；`tests/engine/events.test.ts:181` 仍写「如 SPEECH 归 RFC-004」。这是 Round 2 N3 的残留，不影响行为。
7. **（文档）RFC §3 / §8.4 的旧表述**：`:97` 仍把 `win.test.ts` 说成「两次判定的时序」（实际在 `lynch.test.ts` / `death-resolve.test.ts`）；`:182` 仍只写 `schemas.ts` 做了 `DAY_STARTED` schema。前者是 Round 2 N4、后者是 Round 1 B2 的残留。
8. **（测试计划）两处小漂移**：`TEST-STRATEGY.md:99` 的验收标准计数仍 16（加 AC-4b 应为 17）；`:204` 仍写「有死者时起点为死者下一位」，未写「座位最小的死者」。`:206` 的 AC-4b 行里「真实夜间路径」只修饰 `diedLastNight`，第二半是直接函数断言，建议写清。
9. **（变更记录）`CHANGE-REQUEST-008.md` §6 的落地清单**只有 7 项，未登记 PRD FR-5 / D34、FEATURES F4 AC-2 的同步；这些编辑实际落在 `c305b03`。建议补一行，保持变更记录可追溯。
10. **（措辞）PRD / FEATURES 的「下一位」可更精确**：实现与 RFC AC-4 都要求「下一位**存活者**」（跳过死者），PRD FR-5 / D34 与 FEATURES F4 AC-2 只写「下一位」。不是矛盾（AC-4 已定义），但顶层文档补「存活者」可避免下一个实现者重新猜。另：本轮把 `RFCS.md` 升到 v2.31 后，`TEST-STRATEGY.md:3` 的来源引用（v2.30）会落后一版，属下一次 docs 同步的内容。
11. **（文档 / 提交纪律）RFC §9.5 的「提交归属更正」写反了**：`git show --name-only 4693649` 不含 `src/engine/phases/day.ts`；`git show eeceb96 -- src/engine/phases/day.ts` 才是公告排序 + 起点取最小的那 9 行。Round 2 N9 原本是对的（「C-31 代码修复落在 `eeceb96`」），本轮 §9.5 把它改成了相反的结论。建议改回 N9 的归属，或后续把 C-31 的安全修复单独提交并在 §9.5 记录真实 commit。

### R3.7 我实际验证了什么 / 没验证什么

**实际跑了、并贴了真实输出的**：

- 五条门禁 + `test:e2e` / `selfplay`（见 R3.1）；`pnpm test` 342 / 41 files；unit 308 / 34 files；覆盖率 96.44 / 92.9 / 96.92 / 96.75（engine 97.74 / 94.59）。
- 三条写代码的变异探针（M1 / M2 / M3），每条注入前断言目标字符串恰好 1 处、跑完 `git checkout --` 并断言 `git diff --quiet`；结束后 `git status --porcelain` 为空，再跑全套 342 条全绿。
- 一个只读临时探针（跑完即删）：`twoDeaths()` 的真实输出；`dayAnnounceEntry` 在 `pendingDeaths [7,3]` / `[3,7]` 与「3、7 已死」的残局上的 payload。
- `git show` 逐项核对提交归属：`git show --name-only 4693649` **不含** `src/engine/phases/day.ts`；C-31 的代码修复（公告排序 + 起点取最小）在 `eeceb96` 的 9 行 diff 里。因此 RFC §9.5 的「提交归属更正」与 git 历史相反（Round 2 N9 原本是对的，见 R3.6 N11）。

**没能验证的**：

- **Windows**：本机 macOS，未复跑；`tests/helpers/source-scan.ts` 的 POSIX 归一化是 RFC-002 的既有结论，本轮没有 Windows 证据。
- **浏览器 / UI / Playwright**：本 RFC 无 UI；`tests/e2e/` 无用例，TEST-6 从 RFC-012 起生效。
- **真实 LLM / 服务端 / 投影**：本 RFC 不涉及；`project()` 仍归 RFC-007。
- **Round 1 / 2 已关闭项**：按用户要求本轮不重查；它们的证据保留在对应轮次，不构成本轮的「已验证」声明。

**本次评审对仓库的改动**：追加本 Round 3 到 `reviews/REVIEW-RFC-004.md`；把 `RFCS.md` 的 RFC-004 状态改为 `Reviewed`，C-31 标为 Closed（并修正该行此前的 5 单元格结构），版本 +1 并追加变更历史。没有改 `src/`、`tests/`、`RULES.md`、`PRD.md`、`FEATURES.md`；没有 commit；所有变异探针已恢复，`git status --porcelain` 只剩这两个文档文件。

---

## Round 5 -- 2026-12-17（Spec changed 后窄复核）

> 按 lead 的指令执行 `/review-rfc 004`：**只核对导致 RFC-004 `Spec changed` 的共享契约 / 引擎变更**——CR-014 / RFC-020 的放逐平票 PK 发言，CR-016 / RFC-022 的警长、半票、定序 / 归票、警徽移交，CR-018 / RFC-024 的首夜与放逐遗言——以及并入后的现行 27 / 18 / 39 共享契约，是否与 RFC-004 正文、RULES、代码和测试一致。Round 1–3 已关闭旧项不重查。
> 评审时 HEAD `3813167`，工作树 clean（开始时与结束时）。权威顺序：`PRD.md > FEATURES.md > RULES.md > RFC > 计划`。
> **结论：Changes requested · Overall Risk Level: Medium。不能恢复 `Reviewed`。** 现行代码与 RULES 的新流程一致，新流程的测试也能被反向探针打红；但 **RFC-004 正文仍是 2026-11-18 的旧规格**，与 CR-014 / 016 / 018 之后的 RULES、代码、已有 RFC 直接矛盾。这是文档阻塞，不是要求重开已通过的 RFC-020 / 022 / 024。

### R5.1 门禁实跑（真实）

本机 macOS / Node 22 / pnpm 10.33.0，评审期间未提交、未改 `src/`（探针除外，均已恢复）。

```
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style! exit 0
$ pnpm build        → vite client + server build OK, exit 0

$ pnpm exec vitest run --project unit \
    tests/engine/day.test.ts tests/engine/vote.test.ts tests/engine/lynch.test.ts \
    tests/engine/win.test.ts tests/engine/full-game.test.ts \
    tests/engine/sheriff.test.ts tests/engine/last-words.test.ts
  → Test Files 7 passed (7) · Tests 113 passed (113)

$ pnpm test
  → 首轮 unit+client：Test Files 1 failed | 119 passed (120)；
    Tests 1 failed | 1172 passed (1173)；Duration 1027.92s
    唯一失败：tests/server/turn-gate.test.ts:78（expected 1 to be <= 0；计时边界 1ms 抖动，
    与 RFC-004 的契约 / 引擎无关；`pnpm test` 因 `&&` 未继续跑 meta）
  → 单文件复跑 tests/server/turn-gate.test.ts：7 passed (7)

$ pnpm exec vitest run --project meta
  → Test Files 7 passed (7) · Tests 35 passed (35)
```

未跑 e2e / selfplay / 覆盖率（本轮只读文档与既有契约，未改运行时；且 lead 只要求窄复核）。`pnpm test` 首轮的那一条 timing 失败按环境抖动记录，不当作 RFC-004 回归；没有声称全套 `pnpm test` 一次全绿。

### R5.2 对账：现行契约 vs RFC-004 正文

现行共享契约（`pnpm exec tsx` 实测）：`PHASES.length === 27`、`ACTION_TYPES.length === 18`、`GAME_EVENT_TYPES.length === 39`。RFC-001 Round 6 已把 27 / 18 / 39 同步，RFC-004 没有跟上。

| # | 现行共享契约 / 引擎（证据） | RFC-004 正文现状（证据） | 判定 |
|---|---|---|---|
| 1 | `PHASES` 27 个（`src/shared/domain.ts:48-86`）；新增的白天相关相位包括 `DAY_SHERIFF_SIGNUP`、`DAY_SHERIFF_SPEECH`、`DAY_SHERIFF_WITHDRAW`、`DAY_SHERIFF_VOTE`、`DAY_SHERIFF_PK`、`DAY_SHERIFF_RUNOFF`、`DAY_SHERIFF_RESULT`、`DAY_LAST_WORDS`、`DAY_BADGE_TRANSFER`、`DAY_SHERIFF_ORDER`、`DAY_SHERIFF_FINAL_SPEECH`、`DAY_PK_SPEECH`；`transitions.ts` 覆盖全部 27 | §2.3 `:48` 仍写「`Phase` 保持 RFC-001 AC-5 的 **14 个**」； §2.2 / §2.4 只列 `DAY_SPEECH` / `DAY_VOTE` / `DAY_LYNCH` / `DAY_HUNTER_SHOOT` | **硬数字错、相位集不完整**（14 → 27） |
| 2 | 首夜 `NIGHT_RESOLVE` 进入 `DAY_SHERIFF_SIGNUP`（`src/engine/phases/night.ts:83-94`），首夜死亡延后到 `DAY_ANNOUNCE` 才落地（`dayAnnounceEntry` 的 `firstNight` 分支）；之后才是 `DAY_ANNOUNCE` → `DAY_STARTED` | §2.1 `:19` 仍写「夜晚结算完成后进入 `DAY_ANNOUNCE`…立即产出 `DAY_STARTED`」 | 流程缺口：漏掉首夜竞选、首夜死亡延后、以及 `DAY_LAST_WORDS` |
| 3 | `speechOrder` 按 `speechDirection` / `SHERIFF_ORDER_CHOSEN` 定起点方向（`src/engine/phases/day.ts:187-232`；`apply.ts:182-189` 覆盖 `speech.startSeat` 与 `speechDirection`）；`DAY_SPEECH` 正常轮转后警长再进 `DAY_SHERIFF_FINAL_SPEECH`（`day.ts:267-275`）；PK 只允许并列者（`day.ts:213-223`） | §2.2 `:42` 与 AC-1 `:108` 仍写「发言顺序为**单一顺时针循环**，每轮恰好遍历所有存活席位一次」；没有警长定序 / 归票、没有 PK 范围 | 对无警长回退路径成立，但被写成无条件规则；与 RUL-18 / RFC-022 §3.2 矛盾 |
| 4 | 放逐票按半票整数折算：普通票 2、警长 3（`src/shared/votes.ts:11-15`）；`VOTE_REVEALED` 新增 `countedVotes` 与 `sheriffSeat` 快照（`src/shared/events.ts:216-220`；`src/engine/phases/vote.ts:115-124`）；平票按折算半票判 | §2.3 `:48` 只说「payload 为完整票型」；AC-6 `:114` 只断言全部投票者与 `abstain`；全文没有 1.5 票 / `countedVotes` / `sheriffSeat` | 漏掉 RUL-18 的 1.5 票与 `VOTE_REVEALED` 现行 payload |
| 5 | 首轮平票先 `DAY_PK_SPEECH`，并列者各说完才进 `DAY_VOTE_RUNOFF`（`src/engine/phases/vote.ts:144,267-268`；RFC-020 §2） | §2.3 表 `:53` 与 AC-8 `:116` 仍写「并列最高票 → 进入 `DAY_VOTE_RUNOFF`」「出现并列最高票时进入重投」，直接跳过 PK 发言 | **直接矛盾**（RUL-16 / RFC-020） |
| 6 | 放逐死亡后先第一次 `checkWin`，未终局则进入 `DAY_LAST_WORDS`（`src/engine/phases/lynch.ts:47-55`）；遗言结束后才分流 `DAY_HUNTER_SHOOT` / `DAY_BADGE_TRANSFER` / 入夜（`src/engine/phases/last-words.ts:110-155`）；警长死亡还要移交 / 撕徽、归票阶段等 | §2.4 `:63-66` 的步骤 3 仍写「未分出胜负且出局者是猎人 → 进入 `DAY_HUNTER_SHOOT`」（没有 `DAY_LAST_WORDS`，也没有 `DAY_BADGE_TRANSFER` / `DAY_SHERIFF_ORDER`） | **直接矛盾**（RUL-19 / RUL-18） |
| 7 | RULES 已含 `RUL-16`（`RULES.md:253`）、`RUL-18`（`:251`）、`RUL-19`（`:250`）；`RUL-10` 已是 `[REMOVED]`（`:243`） | RFC-004 头部 `:5` 的 `Rules` 列表仍是 `RUL-1, RUL-2, RUL-9, RUL-10, RUL-12`：缺 16 / 18 / 19，仍列已移除的 RUL-10 | Rules 元数据过期 |
| 8 | `TEST-STRATEGY.md:231` 的 RFC-004 小节写「16 条 AC + 1 条 C-31 补充」，`:235`「发言序列单循环不重不漏」，`:239`「并列进重投」；表里没有 PK / 1.5 票 / 归票 / 遗言 / 警长选序的任何行（这些只在 RFC-020 / 022 / 024 自己的小节） | 同一份计划中 RFC-004 行与现行引擎相反 | TEST-STRATEGY 的 RFC-004 行也停在旧规格 |
| 9 | RFC-004 在 Round 3 基线 `c95dd80` 之后只新增 8 行：§8.10（`:287-289`，CR-014）和末尾的 `CHANGE-REQUEST-016 / RFC-022` 一行（`:291-293`）；`git diff --numstat c95dd80..HEAD -- RFCs/RFC-004...` = `8 0`。§8.4 文件清单、§8.5 的 AC 证据表（`:191-207`）仍是旧证据 | 没有 CR-016 / CR-018 的 Implementation Notes，也没有记录 27 / 18 / 39；DOC-1 的「偏离须记入 Implementation Notes」不满足 | 实施记录缺口（DOC-1） |

#### R5.2.1 代码与 RULES 一侧是对得上的（不是本轮阻塞）

- `RUL-16` 的 PK → 重投：`vote.ts:144`（平票分流）、`vote.ts:267-268`（PK 说完进重投）、`vote.ts:153-163`（重投不能弃权 / 非并列者拒绝），有 `tests/engine/vote.test.ts` 的 `RUL-16 · 平票后的 PK 发言` 用例。
- `RUL-18` 的 1.5 票 / 警长定序 / 归票 / 移交：`src/shared/votes.ts:11-15`、`src/engine/phases/day.ts:225-232,267-275`、`src/engine/phases/sheriff.ts` 与 `tests/engine/sheriff.test.ts`（48 tests）覆盖；测试名包含「原始票数打平时，警长的 1.5 票让目标唯一最高」「方向写入事件；警长正常轮转发言后额外归票一次」「首夜警长死亡：公布死讯后移交」等。
- `RUL-19` 的遗言顺序：`src/engine/phases/lynch.ts:55`、`last-words.ts:110-155`、`tests/engine/last-words.test.ts`（16 tests）覆盖首夜 / 放逐 / 猎人 / 终局跳过等路径。
- 现行共享契约计数已由 RFC-001 Round 6 定为 27 phase / 18 action / 39 event，与 `PHASES` / `ACTION_TYPES` / `GAME_EVENT_TYPES` 实测一致；本轮的错在 RFC-004 还引用旧的 14。

#### R5.2.2 反向探针（确认新契约的测试有牙，探针已恢复）

| 探针 | 注入 | 结果 | 恢复 |
|---|---|---|---|
| M-R5-1 | `src/engine/phases/vote.ts:144` 把平票去向从 `DAY_PK_SPEECH` 改成 `DAY_VOTE_RUNOFF` | `tests/engine/vote.test.ts` → **2 failed / 10 passed** | `cp` 备份恢复，SHA-256 `31ceb1cf…5265b` 前后一致；`git diff --quiet` |
| M-R5-2 | `src/shared/votes.ts:11` 把 `SHERIFF_HALF_VOTES = 3` 改成 `2` | `tests/shared/votes.test.ts` + `tests/engine/sheriff.test.ts` → 2 files，**3 failed / 49 passed** | 恢复，SHA-256 `d5b5a7fd…7503` 前后一致；`git diff --quiet` |

两条探针证明「平票先 PK」「警长 1.5 票」的新契约有会红的回归锁。全部探针结束后 `git status --porcelain` 为空。

### R5.3 维度结论

| 维度 | 结论 | 说明 |
|---|---|---|
| 1. RFC 符合度 | **NEEDS WORK（阻塞）** | 新引擎行为本身对得现行 RFC-020 / 022 / 024 与 RULES；但 RFC-004 自身的 §2.1–§2.5、AC 1 / 6 / 8、Rules 头与 §8.5 仍是旧规格，不能作为现行契约而不产生矛盾。 |
| 2. RULES 合规 | **NEEDS WORK（DOC-1）** | RUL-16 / 18 / 19 的代码与测试通过（上方探针），但 RFC-004 的 Rules 头缺新规则且仍列 `[REMOVED]` RUL-10；Implementation Notes 没有记录 CR-016 / CR-018 的落地证据。 |
| 3. 安全 | **PASS** | 本轮只看已变更的日间契约；没有新发现泄漏。C-31（死因顺序）是已关闭旧项，本轮不重开。 |
| 4. 性能 | **N/A** | 本轮无新运行时改动；引擎仍是 9 席纯函数。 |
| 5. 可维护性 | **NEEDS WORK（阻塞）** | 同一行为现在有三个文档口径：现行代码 / RULES 与 RFC-020/022/024 一致，而 RFC-004 和 TEST-STRATEGY 的 RFC-004 小节是旧口径。 |

**跳过的检查（显式）**：Round 1–3 已关闭的 C-31 / C-32 / C-33 与旧 AC 行为不重查；PRD Product Type 是 game + web app，本 RFC 无 UI / HTTP / LLM / 存储 / 浏览器路径，A11Y / 响应式 / 首屏 / SEO / 认证 / Playwright 冒烟仍 N/A（与 Round 1–3 相同）。e2e / selfplay / coverage 未跑，已在 R5.1 说明。

### R5.4 阻塞项（必须修复才能恢复 `Reviewed`）

#### B-R5-1 / C-258（阻塞）· RFC-004 正文未同步 CR-014 / 016 / 018 后的现行契约

**证据**：R5.2 表第 1–7 项。`git diff --numstat c95dd80..HEAD -- RFCs/RFC-004...` = `8 0`——自 Round 3 以来只追加了 §8.10 一句和 CR-016 一行标题，没有任何 §2 / §5 的正文修改。当前 `RULES.md` 的 RUL-16 / 18 / 19、`PHASES` 27 个、`vote.ts:144` 的 PK 分流、`lynch.ts:55` 的遗言都是已合入并已由 RFC-020 / 022 / 024 复核过的现行事实；RFC-004 仍写 14 phase、「单一顺时针」、平票直接重投、放逐猎人直接开枪。

**修法（必须）**：

1. §2.1 写清首夜「NIGHT_RESOLVE → DAY_SHERIFF_SIGNUP … → DAY_ANNOUNCE」与首夜死亡延后；`DAY_STARTED.speechStartSeat` 只是无警长默认值；
2. §2.2 改为现行：警长 `DAY_SHERIFF_ORDER` 定起点 / 方向、正常轮转后 `DAY_SHERIFF_FINAL_SPEECH` 归票、`DAY_PK_SPEECH` 仅并列者（引用 RUL-18 / RUL-16，不重写它们）；
3. §2.3 把平票分支改为 `DAY_PK_SPEECH → DAY_VOTE_RUNOFF`；补 1.5 票（半票整数）与 `VOTE_REVEALED.countedVotes` / `sheriffSeat`；AC-6 / AC-8 / AC-9 同步；
4. §2.4 在第一次胜负判定后补 `DAY_LAST_WORDS`（RUL-19）以及遗言结束后的 `DAY_HUNTER_SHOOT` / `DAY_BADGE_TRANSFER` / `DAY_SHERIFF_ORDER` 分流（RUL-18）；
5. §2.3 `:48` 的「14 个」改为现行 27 phase（并说明新增相位）；AC-1 加「无警长回退」限定 / 改为现行规则或显式转由 RUL-18 管辖；
6. `Rules` 头补 `RUL-16` / `RUL-18` / `RUL-19`，删已移除的 `RUL-10`；§8 加 CR-014 / 016 / 018 的 Implementation Notes（至少写清 delta、证据与现行 AC 口径），§8.5 的旧证据表同步或标为历史；
7. 不重开 RFC-020 / 022 / 024 的已通过结论；本改动只是把它们的 delta 收进 RFC-004 的现行规范。

#### B-R5-2 / C-259（阻塞）· `TEST-STRATEGY.md` 的 RFC-004 行仍是旧计划

`TEST-STRATEGY.md:231` 仍写「16 条 AC + 1 条 C-31 补充」，`:235` 的 1–4 行仍写单一循环，`:239` 的 8–9 行仍写「并列进重投」；没有 PK / 1.5 票 / 归票 / 遗言 / 警长选序的 RFC-004 行。RFC-020 / 022 / 024 各自新增的测试行存在于别的小节，不能替代本节仍指向旧行为的行。需要与 B-R5-1 同一提交回填（至少把 `:235` / `:239` 改到现行，并在本节加一行「CR-014 / 016 / 018 的 delta 见 RFC-020 / 022 / 024 小节」的交叉引用）。

### R5.5 非阻塞 / 遗留

- `FEATURES.md:65-66` 的 F4 AC-1 / F5 AC-4 仍写「单一顺时针循环」「平票…重投」——与 C-252（RFC-020 Round 1 起 Open）同源，仍待 `/manage-changes` 同步；不属于本轮新阻塞。
- `RFC-004 §3` 的交付物表与 `§8.4` 的文件清单未列 `src/engine/phases/sheriff.ts` / `last-words.ts`，同属正文同步时可一并补。
- `RFCS.md` 的 C-33（F7 效果插入点）仍按既有记录 Open，非本轮范围。

**本次评审对仓库的改动**：追加本 Round 5 到 `reviews/REVIEW-RFC-004.md`；把 `RFCS.md` 中 RFC-004 的 Status 由 `Spec changed` 改为 `Changes requested`，新增 §8.104 / C-258 / C-259 与变更历史（版本 +1）。没有改 `src/` / `tests/` / `RULES.md` / `PRD.md` / `FEATURES.md`；没有 commit；两条变异探针已恢复并为 SHA-256 一致；`git status --porcelain` 只剩这两个文档文件。

---

## Round 6 -- 2026-12-17（Round 5 阻塞修复后的窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-004-r6`，全新上下文；未参与 RFC-004 的实现或此前轮次评审。
> **评审时 HEAD**：`4f694aeb82052c745427aed0bcd1cec4fa3b3669`（`fix(rfc-004): close Round 5 narrow review blockers`）；评审前 `git status --porcelain` 为空。
> **复核范围**：按 lead 指令只逐条复核 Round 5 的 **C-258**（RFC-004 正文 / 共享契约同步）与 **C-259**（`TEST-STRATEGY.md` 的 RFC-004 小节）是否闭合，以及 `4f694ae` 是否引入回归。Round 1–3 / Round 5 已通过旧项不重查。
> **结论**：**`Reviewed`**，C-258 / C-259 均闭合，0 条阻塞。
> **整体风险**：**Low**。

Product Type 沿用 PRD 的 **game（主）+ web app（交付形态）**。本轮 `4f694ae` 只改 3 个 Markdown 文件（`RFCS.md`、`RFCs/RFC-004…md`、`TEST-STRATEGY.md`），无运行时 / UI / HTTP / LLM 变化；显式跳过 UI、响应式、无障碍、浏览器兼容矩阵与性能检查。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`；HEAD `4f694ae`，工作树 clean。以下为本轮实跑（非转述）：

```text
$ pnpm typecheck → EXIT 0
$ pnpm lint → EXIT 0
$ pnpm format:check → All matched files use Prettier code style! → EXIT 0
$ pnpm build → EXIT 0
$ pnpm exec vitest run --project unit \
    tests/engine/{day,vote,lynch,win,full-game,sheriff,last-words}.test.ts \
    tests/shared/{votes,domain,actions,events}.test.ts
  → Test Files 11 passed (11) · Tests 146 passed (146) → EXIT 0
$ pnpm test（首轮）→ unit+client：Test Files 1 failed | 119 passed (120) ·
    Tests 1 failed | 1172 passed (1173)；唯一失败 tests/server/turn-gate.test.ts:78
    （expected 1 to be <= 0；与 Round 5 同一条 1ms 计时抖动，与 RFC-004 无关）
$ pnpm exec vitest run --project unit tests/server/turn-gate.test.ts → 7 passed (7)
$ pnpm exec vitest run --project meta（单跑首轮）→ 1 failed | 6 passed files ·
    2 failed | 33 passed（tests/meta/coverage.test.ts 读取覆盖率汇总失败）
$ pnpm exec vitest run --project meta（重跑）→ 7 files / 35 tests passed → EXIT 0
$ pnpm test（重跑）→ unit+client 120 files / 1173 tests passed；
    meta 7 files / 35 tests passed → EXIT 0
```

未跑 e2e / selfplay。本轮 `4f694ae` 是纯文档提交，未注入变异探针；Round 5 的 PK / 半票两条反向探针仍是最近一次行为有牙的证据（未重查）。没有代码被改，`git status --porcelain` 在写评审记录前为空。

### 1. 逐条复核

#### 1.1 C-258（阻塞 → **Closed**）

| Round 5 检查点 | 本轮核对结果 |
|---|---|
| 1 · 27 phase / 18 action / 39 event 与新增相位 | §2.3 `:61` 已改「27 个 `Phase`、18 个 `Action['type']`（19 个联合分支）、39 个 `GameEventMap` 成员」；列出的 13 个新增相位（`NIGHT_WOLF_RUNOFF`、`DAY_PK_SPEECH`、9 个 `DAY_SHERIFF_*`、`DAY_BADGE_TRANSFER`、`DAY_LAST_WORDS`）全部在 `PHASES`（`src/shared/domain.ts:48-77`，实测 27 项）；14 + 13 = 27。脚本实测 `PHASES.length === 27`、`ACTION_TYPES.length === 18`、`GAME_EVENT_TYPES.length === 39`；`Action` 19 分支（`WITCH_ACT` 两支）与 RFC-001 §2.3 一致 |
| 2 · 首夜竞选与死亡延后 | §2.1 `:19` 写入 `NIGHT_RESOLVE → DAY_SHERIFF_SIGNUP → … → DAY_SHERIFF_RESULT → DAY_ANNOUNCE`；`:21` 写明首夜在 `DAY_ANNOUNCE` 才落死亡 / 出 `DAY_STARTED`、先判胜负、再有遗言；`:29` / `:33` 把 `speechStartSeat` 限定为无警长默认 / 回退值；与 `src/engine/phases/day.ts:91-168` 一致 |
| 3 · 发言顺序（警长定序、归票、PK 范围、无警长回退） | §2.2 `:45-55` 的表覆盖 `DAY_SHERIFF_ORDER` → `DAY_SPEECH` → `DAY_SHERIFF_FINAL_SPEECH` → `DAY_VOTE`，`DAY_PK_SPEECH` 仅 `runoff` 并列者；`:52-53` 给出定序选项与无警长回退；AC-1 `:134` 已带「无警长回退」限定。与 `day.ts:185-275`、`sheriff.ts:195-212` 一致 |
| 4 · 1.5 票 / `countedVotes` / `sheriffSeat` | §2.3 `:62` 写明半票整数（普通 2、警长 3）、`{ votes, countedVotes?, sheriffSeat? }` 与缺省回退；AC-6 `:140` 同步。与 `src/shared/votes.ts:10-11`、`src/shared/events.ts:216-220`、`apply.ts:368-408` 一致 |
| 5 · 平票先 PK 再重投 | §2.3 `:68` 写「首轮并列最高票 → `DAY_PK_SPEECH`（仅并列者各发言一次）→ `DAY_VOTE_RUNOFF`」；AC-8 `:142` 同步；与 `vote.ts:144` 一致 |
| 6 · 遗言 + 警徽移交 + 后续分流 | §2.4 `:76-86` 写「第一次判定 → `DAY_LAST_WORDS` → `DAY_HUNTER_SHOOT` / `DAY_BADGE_TRANSFER` / 入夜」、首夜遗言与 `NIGHT_HUNTER_SHOOT` / `DAY_SHERIFF_ORDER` / `DAY_SPEECH` 分流；AC-12 / 13 `:146-147` 同步；与 `last-words.ts:94-155`、`lynch.ts:35-55`、`night.ts:590-625` 一致 |
| 7 · Rules 头 | `:5` 已含 `RUL-16` / `RUL-18` / `RUL-19`、不再列 `RUL-10`（`RULES.md:250-253` 三条均在，`RUL-10` 为 `[REMOVED]`） |
| 8 · TEST-STRATEGY | 见 1.2（C-259） |
| 9 · Implementation Notes / 文件清单 / 旧证据表 | §8.10–§8.13 `:319-357` 写 CR-014 / 016 / 018 delta 与证据；§3 `:111-122`、§8.4 `:212-213` 已补 `sheriff.ts` / `last-words.ts`；§8.5 `:217` 标「首次实现与 Round 1–3 的验收记录」为历史，`:221-237` 按现行 AC 口径回填；§8.6 `:251` 标历史并指向 §8.13 |

补充：RFC-004 正文里「14 个」「单一顺时针」「直接重投」等旧口径已无残留（Round 1–3 的历史记录除外）；新增的 `RUL-16` / `RUL-18` / `RUL-19` 表述与 `RULES.md` 原文一致。

#### 1.2 C-259（阻塞 → **Closed**）

| Round 5 检查点 | 本轮核对结果 |
|---|---|
| 标题 / AC 计数 | `TEST-STRATEGY.md:231` 已改「16 条 AC + AC-4b；现行 27 phase / 18 action / 39 event」，`:233` 标明 1–4 为无警长回退口径 |
| 旧行改写 | `:237` 1–4 加「无警长回退」；`:243-244` 8 / 9 改为「首轮平票 → PK → 重投」「按 `halfVotes` 判」 |
| 补 delta 行 | `:238` 警长定序 / 归票；`:241` 1.5 票 / `countedVotes` / `sheriffSeat` / 缺省等权回退；`:243` PK；`:249` 遗言；`:251` 警长死亡 / 徽移交 |
| 交叉引用 | `:252` 指向 RFC-020（5 条 AC）/ RFC-022（16 条 AC）/ RFC-024（12 条 AC）；三节均在 `:574` / `:594` / `:636` |
| 引用的测试存在 | `tests/engine/sheriff.test.ts`（AC-6 / AC-7 用例）、`tests/engine/vote.test.ts`（`RUL-16 · 平票后的 PK 发言`）、`tests/engine/last-words.test.ts` 等；`tests/fixtures/sheriff.ts` 存在；`:256` 补夹具有效 |

#### 1.3 无回归

- `git diff --stat a177043..4f694ae`：仅 3 个文件（`RFCS.md` 17 行变化、`RFCs/RFC-004…md` 150、`TEST-STRATEGY.md` 22），**没有 `src/` / `tests/` / `RULES.md` / `PRD.md` / `FEATURES.md` 改动**。
- 门禁见 §0：typecheck / lint / format:check / build 全 exit 0；定向 11 / 146；全量重跑 `pnpm test` unit+client 120 / 1173 + meta 7 / 35，exit 0。
- 首轮的两处失败均为已记录的计时 / 覆盖率汇总抖动：`turn-gate.test.ts:78` 单跑 7/7、整条 `pnpm test` 重跑全绿；meta 重跑 35/35。与 `4f694ae` 的 3 个文档文件无关。
- 工作树在写评审记录前 `git status --porcelain` 为空；未 commit；本轮没有改 `src/` / `tests/`（所以无探针需要恢复）。

### 2. 评审维度

| 维度 | Verdict（仅本轮范围） | 依据 |
|---|---|---|
| 1. RFC ADHERENCE | **PASS** | C-258 / C-259 闭合；RFC-004 正文、AC、Implementation Notes 与现行 27 / 18 / 39 和 RUL-16 / 18 / 19 一致 |
| 2. RULES COMPLIANCE | PASS（范围内） | DOC-1 的 Implementation Notes 已补 CR-014 / 016 / 018 delta 与证据；Rules 头对齐现行 RULES |
| 3. SECURITY | N/A（本轮） | 没有运行时 / 输入面变化 |
| 4. PERFORMANCE | N/A（本轮） | 没有运行时路径变化 |
| 5. MAINTAINABILITY | **PASS** | 正文、TEST-STRATEGY、RFC-001 共享契约与代码 / 测试口径一致，旧证据表标历史 |

### 3. 总体结论

**Overall Risk Level：Low**

**Summary**：`4f694ae` 逐项关闭了 Round 5 的 C-258（RFC-004 §2.1–§2.5、AC-1 / 6 / 8 / 9 / 12 / 13、Rules 头、§3、§8.4、§8.5、§8.10–§8.13 按现行 27 / 18 / 39 与 CR-014 / 016 / 018 同步）和 C-259（TEST-STRATEGY 的 RFC-004 小节重写并交叉引用 RFC-020 / 022 / 024），与 `RULES.md`、`PHASES` / `ACTION_TYPES` / `GAME_EVENT_TYPES`、`votes.ts` / `vote.ts` / `day.ts` / `last-words.ts` 一致。门禁全绿（全量重跑 unit+client 120 / 1173 + meta 7 / 35），无新阻塞，**恢复 `Reviewed`**。

**Blocking Issues**：无。

**Improvement Suggestions**（非阻塞，留档，不影响 Reviewed）：

1. §2.1 `:21` / §8.12 `:343` 的「未终局则进入 `DAY_LAST_WORDS`」省略了「有首夜死亡时」这个前置；实际无首夜死亡时不会进 `DAY_LAST_WORDS`（`day.ts:150` 只在 `firstNightDeaths.length > 0` 时）。下次同步可补半句。
2. AC-12 `:146` 的「事件流中……不含 `DAY_LAST_WORDS`」中的 `DAY_LAST_WORDS` 是相位名（遗言事件是 `LAST_WORDS_STARTED`）；`lynch.test.ts:85-113` 直接断言的是 `state.phase === 'FINISHED'` 与无 `HUNTER_SHOOT`，`last-words.test.ts:374-384` 另有 `at.lastWords === undefined`。表述可精确为「未进入 `DAY_LAST_WORDS`（无 `LAST_WORDS_STARTED`）」，或补一条直接断言。

**本次评审对仓库的改动**：追加本 Round 6 到 `reviews/REVIEW-RFC-004.md`；把 `RFCS.md` 中 RFC-004 的 Status 由 `Implemented` 改为 `Reviewed`，新增 §8.106、C-258 / C-259 的 Round 6 Closed 标记与变更历史（版本 +1）；在 RFC-004 末尾追加一行 Round 6 复核记录。没有改 `src/` / `tests/` / `RULES.md` / `PRD.md` / `FEATURES.md`；没有 commit；本轮没有变异探针，工作树只剩这三处评审文档改动。
