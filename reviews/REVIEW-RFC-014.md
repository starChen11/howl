# REVIEW · RFC-014 · Round 1

> 评审时间：2026-11-19 · 被评审提交：`15bb028 feat(rfc-014): 复盘快照、时间线与推理展示` · HEAD `15bb028`
> 评审方式：全新上下文的 subagent，只读仓库文件；本会话没有写过 RFC-014 的实现代码。
> 结论：**Changes requested**

本轮用户点名四件事：**AC-3/4 的 reason 逐条一致与不依赖隐藏思维链、AC-8 的 usage 是否真的来自 `CallMeta`、AC-9~11 的视角是否真的用截断投影且筛选不改时间线、AC-13 的释放后仍可读**。先给直接回答，再展开完整 AC 与工程维度审查。

| 用户点名项 | 结论 | 最短证据 |
|---|---|---|
| **AC-3 / AC-4** | **AC-3 行为不成立；AC-4 结构上成立但证据是合成事件** | `grep -rn toThought src` 只命中定义（`src/server/llm/thought.ts:19`），生产路径没有任何 `AI_THOUGHT` 产出；真实跑完的一局 68 条事件里 `AI_THOUGHT=0`、`snapshot.thoughts=0`。AC-3 用例在 `fromEvents.length === 0` 时直接 `expect(snapshot.thoughts).toEqual([]); return`（`tests/server/replay.test.ts:148-152`），是空真。把 `buildReplaySnapshot` 的 `thoughts` 固定成 `[]`（M-R2）→ 官方 replay **8/8 全绿**。 |
| **AC-8** | **不成立** | 生产只在成功时 `recordUsage(gameId, outcome.meta)`（`src/server/ai/agent.ts:86`），且 `decide` 的 `metaLog` 在生产没有注入（`:80-83`）；`decide` 每次尝试各记一条 `CallMeta`（`client.ts:141/168/175`）。实测一次「第一次 INVALID_OUTPUT、第二次成功」：`CallMetaLog` 有 2 条（17/8 tokens），生产式 `recordUsage` 只有 1 条（10/5）。官方 AC-8 用例只是手工调两次 `recordUsage` 再读 `usageOf`，把 `recordUsage` 从生产删掉（M-R1）仍 **8/8 绿**。 |
| **AC-9 / AC-10 / AC-11** | **行为（探针）成立；官方证据不成立，且没有 AC-11 的 3 席 × 3 seq** | 真实路由探针：3 个席位 × 3 个 `seq`，响应 `view` 与 `project({ state: replay(截断事件), events: 截断事件, observer: seat, pending: null })` **逐字段相等**。但官方用例 `replay.test.ts:189-221` 创建 app 后 `void app;`（`:200`）从未打路由，只断言「事件 seq ≤ seq」；把路由改成「忽略 seq + 用玩家席位作 observer」（M-R3）→ 官方 **8/8 仍绿**。AC-10 只比较时间线条数（`tests/client/replay.test.tsx:73,80-81`），改掉筛选后的条目文本（M-R4）→ **7/7 仍绿**。AC-11 的 3 席 × 3 seq 属性测试不存在。 |
| **AC-13** | **端点字面 PASS；用户路径 FAIL** | 真实 `buildApp` + 会话 + `registry.release()` 后，`GET /api/games/:id/replay` 仍 **200** 且 `seats=9`、`timeline>0`（P-R3）。但官方用例只读 `record.snapshot`（`replay.test.ts:127-136`），没有打路由；把路由改成事件流为空时返回 410（M-R5）→ **8/8 仍绿**。更严重的是界面路径：`GET /api/games/:id` 对释放局返回 410 后，`App.tsx:49/57` 的 `view?.view.phase` 在 `{error}` 对象上抛出 `TypeError: Cannot read properties of undefined (reading 'phase')`（P-R5），根本到不了复盘页。 |

---

## 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `15bb028` · 评审开始时工作树 clean。

```text
$ pnpm typecheck            → exit 0
$ pnpm lint                 → exit 0
$ pnpm format:check         → All matched files use Prettier code style! → exit 0
$ pnpm build                → client 139 modules / server 64 modules → exit 0
$ pnpm test                 → Test Files 87 passed (87) / Tests 737 passed (737) → exit 0
$ pnpm test:e2e             → 10 passed (12.1s) → exit 0
$ coverage（引擎，meta 门禁） → All files 96.96% lines / 92.85% branches
```

`pnpm test` 的 737 条包含 `tests/meta/*` 的构建、五条命令与覆盖率门禁；`pnpm test:e2e` 的 10/10 里只有一条 RFC-014 复盘用例（`tests/e2e/game.spec.ts:230-263`），且它的标题写着「身份与推理」，实际只断言时间线标题与三个席位的「N 号：」前缀，没有断言任何推理内容——这与当前 `AI_THOUGHT=0` 是一致的，不是巧合。

本轮所有探针都从 `/tmp/howl-rfc014-r1/backup/` 的**文件备份**恢复，**未使用 `git checkout` / `git restore`**。探针前 5 个源码文件 SHA-256 已记录，恢复后逐一核对：

```text
4d3f98f2e5416d9da8b758e22d0c6b66b585ab5094dccb056272aa5f0bb4bd33  src/server/ai/agent.ts
7b1bb7d8a6d2b26e9162b89c96bf97bb102a27715d12c74fc4f25d237edf8b64  src/server/replay/snapshot.ts
650c0b41fb7389f3eaf5d405449a68bedd5f286c8c791bb4b30281b396a790fb  src/server/routes/games.ts
2a31dbc5aef4d81ad0557b0a8c8f473ed4010fa5d4fbf91abd6e51c26b0b2b79  src/client/pages/ReplayPage.tsx
942ee2dea4f69066f846210883061e7249124777cf9dacf6cd273e11fd66318c  src/server/store/game-registry.ts
```

临时探针测试 `tests/server/replay-probe.test.ts` / `tests/client/replay-probe.test.tsx` 已删除；探针结束后 `git status --porcelain` 为空；没有 `git commit`。

---

## 1. 产品类型

`PRD.md` 的 **Product Type** 为 **game（主）+ web app（交付形态）**。本轮按 game 的「核心循环 / 复盘可读性 / 身份揭示 / 信息边界」与 web app 的「语义、键盘、响应式、真实浏览器」检查。平台认证、帧预算、手柄、存档版本化、账号、按资源授权、SEO、离线可用等检查按 PRD 的显式跳过表不适用。没有可用的真机与屏幕阅读器证据，本轮不宣称这两项通过。

---

## 2. 用户点名的四项

### 2.1 AC-3 / AC-4：reason 逐条一致与不依赖隐藏思维链

**AC-3 的核心问题不是「reason 读错」，而是「根本没有 reason 事件可读」。**

`toThought()` 是 RFC-006 留下的纯构造器，`src/server/llm/thought.ts:19`；全仓库 `grep -rn "toThought" src` 只命中这一处定义，**没有任何生产调用者**。`createLlmAgent` 只做三件事：`decide()` → `toAction()` → 返回 `{ action }` 或 `{ action, speech }`（`src/server/ai/agent.ts:80-100`）。`AgentDecision` 没有承载 `reason` 的字段（`src/server/ai/agent.ts:16-19`），`runGame` 只把 `action.action` 交给 `registry.submit`（`src/server/orchestrator.ts:192-201`）。`speak.ts` 也只写 `SPEECH`（`src/server/llm/speak.ts:70-77`）。

真实对局探针（固定种子 `20_261_117`、`playerSeat:1`、`runGame` + `scriptedAgent`、400 步上限）跑完 68 条事件：

```text
[probe] events 68 AI_THOUGHT 0 snapshot.thoughts 0
[probe] event types GAME_STARTED,WOLF_CHAT_POSTED,PHASE_CHANGED,WOLF_KILL_CHOSEN,
        SEER_CHECKED,PLAYER_DIED,DAY_STARTED,SPEECH,VOTE_CAST,VOTE_REVEALED,GAME_ENDED
```

补充一句公平的话：D-2 的 `AI_THOUGHT.seat` 本身实现正确——`toThought` 写入 `seat`（`src/server/llm/thought.ts:27`），`AiThoughtPayloadSchema` 校验它（`src/shared/schemas.ts:231-236`），测试也补了——但没有生产事件承载这个字段，所以它只是一个「为空的正确扩展」。

因此真实复盘页只会显示「这一局没有记录到推理。」（`ReplayPage.tsx:125`）。这违反：

- **PRD FR-12**：「每个 AI 每一轮的推理过程与投票动机……由 AI 在决策时显式产出的结构化字段提供」；
- **FEATURES F31 AC-3**：「显示每个 AI 每轮推理与投票动机（来自 F16 载荷）」；
- **FEATURES F16 AC-3/4**：「reason 写入事件流」「复盘展示的 AI 推理必须来自该载荷」；
- **PRD G3 / SM-2**：复盘要让人复述至少 2 个 AI 的意图。

如果实现方认为「产出 `AI_THOUGHT`」属于 RFC-006/007 的历史归属、不在 RFC-014 范围内，那么按权威顺序 `FEATURES.md > RFCs` 仍要求 F31 AC-3 / F16 AC-3；正确做法是走 `/manage-changes` 修改 FEATURES / RFC 并把 AC-3 标为降级，而不是在 §8.4 写 PASS。

RFC §8.4 把 AC-3 写成 PASS，但它的证据在脚本 AI 下永远走空真分支：`tests/server/replay.test.ts:148-152` 的 `if (fromEvents.length === 0) { expect(snapshot.thoughts).toEqual([]); return; }`。M-R2 把 `buildReplaySnapshot` 的 `thoughts` 直接改成 `[]` 后，官方 replay **8/8 仍绿**——也就是说「推理整体消失」这件事没有任何官方测试能发现。

**AC-4 在结构上成立**：`buildThoughts` 只读 `payload.reason`（`snapshot.ts:169-188`），不读 `reasoningContent`；`tests/server/replay.test.ts:70-83` 用带 `reasoningContent` 的合成事件断言输出不含哨兵文本。这一条按 AI-5 的方向是正确的，但证据只在 `buildThoughts` 级别，未覆盖 `buildReplaySnapshot` 的完整输出；由于生产从未写入 `reasoningContent`，这条测试也没有真正区分「从结构化 reason 读」和「从字段是否存在于事件对象读」——建议补一条快照级测试：给事件加 `reasoningContent` 哨兵，断言 `JSON.stringify(snapshot)` 不含哨兵。**AC-4 判 PASS，附带非阻塞测试建议。**

### 2.2 AC-8：usage 聚合是否真的来自 CallMeta

**不是。** 关键有三处：

1. **生产没有 `CallMetaLog`。** `decide` 允许注入 `metaLog`（`src/server/llm/client.ts:44`），但 `createLlmAgent` 调用 `decide({ config }, ...)` 没有传（`src/server/ai/agent.ts:80-83`）。因此生产根本不收集「全部 `CallMeta`」。
2. **只记录成功那一次尝试。** `decide` 在失败 / `INVALID_OUTPUT` 尝试上也各记一条 `CallMeta`（`client.ts:141/168/175`），但 `createLlmAgent` 只在 `decide` 返回成功 outcome 后 `recordUsage(input.gameId, outcome.meta)`（`agent.ts:86`）。重试一次就少算一次调用与失败尝试的 token；全部尝试失败时 `decide` 抛出，`recordUsage` 一次都不会执行。
3. **官方 AC-8 用例是同义反复。** `tests/server/replay.test.ts:161-186` 手工造两个 `CallMeta` 对象喂给 `recordUsage`，再断言 `usageOf` 的加法；它不经过 `createLlmAgent`，也不经过 `decide`/`CallMetaLog`。M-R1 把生产 `recordUsage` 整行删掉后，replay 官方 **8/8 仍绿**。

实测 Retry 探针（`maxRetries:1`、第一次返回非 JSON、第二次成功）：

```text
[probe] CallMetaLog [{"attempt":1,"ok":false,"inputTokens":7,"outputTokens":3},
                     {"attempt":2,"ok":true,"inputTokens":10,"outputTokens":5}]
[probe] CallMeta aggregate {"calls":2,"inputTokens":17,"outputTokens":8,"cachedTokens":0}
[probe] usageOf after production-style recordUsage {"calls":1,"inputTokens":10,"outputTokens":5,"cachedTokens":0}
```

AC-8 要求「调用次数与三类 token 之和等于该局**全部** `CallMeta` 的聚合值」，当前在重试 / 失败路径上系统性少算。RFC D-3 说「用量来自进程级 `usageOf(gameId)` 累加器」，但**累加器的输入不是 CallMetaLog，而是最后一次成功的 meta**；`usage.ts` 的注释「数据来自 RFC-006 的 `CallMeta`」只在类型层面成立。

### 2.3 AC-9 / AC-10 / AC-11：视角是否真的用截断投影、筛选是否不改时间线

**实现本身是对的，官方证据是假的。**

真实路由探针用真实 `buildApp` + 会话 cookie + 真实完成的对局，取 3 个席位（1/2/3）× 3 个 `seq`（第 5 个事件附近、事件流中段、最后一条），逐个请求 `GET /api/games/:id/replay/seat/:seat?seq=N`，并把响应 `view` 与独立计算的：

```ts
project({
  state: replay(record.events.filter(e => e.seq <= seq)),
  events: record.events.filter(e => e.seq <= seq),
  observer: seat,
  pending: null,
})
```

深度比较，**9/9 全部相等**。所以 D-4 的「截断后重新投影」是真的，不是界面猜的。

但官方用例 `tests/server/replay.test.ts:189-221`：

- `buildApp()` 后立刻 `void app;`（`:200`），**从未 `app.inject()`**；
- 用的是只完成 `START` 的 `record0`，不是终局；
- `expected` 与实现调用同一个 `project()`，只断言「事件 seq ≤ seq」（`:219-220`），没有席位维度、没有内容比较；
- 没有 `tests/server/replay-perspective.test.ts`（TEST-STRATEGY 计划里的文件）。

M-R3 把路由的 `const truncated = record.events.filter((event) => event.seq <= seq);` 改成 `record.events`，并把 `observer: seat` 改成 `observer: record.playerSeat` 后，官方 replay **8/8 仍绿**；同一个变异下，本轮的临时真实路由探针 **1 failed**（`res.json().view` 与期望不等）——说明这个探针有牙，官方套件没有。

AC-10 也同理：`tests/client/replay.test.tsx:73,80-81` 只比较筛选前后的 `getAllByRole('listitem').length`，没有比较条目文本。M-R4 在选中席位时给每条时间线文本追加 `·MUTATION`（条数不变、内容全变）→ client replay **7/7 仍绿**。AC-10 要求「条目数量**与内容**一致」，当前只锁了数量。

AC-11 的「属性测试覆盖 3 个席位 × 3 个 `seq`」完全不存在；上面的 9/9 是本轮临时探针，不是仓库回归锁。

### 2.4 AC-13：对局状态被释放后仍可读

**端点字面通过；产品路径不通过。**

真实探针：`finishedGame()` → `registry.release(gameId)`（事件流清空）→ `GET /api/games/:id/replay` 返回 **200**，`seats` 长度 9，`timeline` 非空。D-1 的「终局生成一次并落盘」是真的。

但有三层缺口：

1. **官方用例没有打到路由。** `tests/server/replay.test.ts:127-136` 只断言 `registry.getGame(...).snapshot` 仍在，没有 `buildApp` / `inject`。M-R5 把路由改成「事件流为空 → 410」后官方 replay **8/8 仍绿**。
2. **释放后视角端点 500。** `GET /replay/seat/:seat` 直接 `replay(record.events)`（`routes/games.ts:150-151`）；释放后 `record.events=[]`，`replay([])` 抛 `InvalidEventStreamError`（`src/engine/replay.ts:21`），真实探针得到 **500**：`{"statusCode":500,"error":"Internal Server Error","message":"事件流为空：replay 至少需要一个 GAME_STARTED"}`。`seq=0` 同样 500。复盘页选中 AI 时 `client.replayPerspective` 返回 null，视角面板静默消失。
3. **界面路径直接崩。** 释放后的局 `GET /api/games/:id` 返回 410（`games.ts` 的现有逻辑）；`App` 的 `refresh()` 把 410 JSON 原样 `setView`，随后 `view?.view.phase` 对 `{error}` 抛 `TypeError`（`App.tsx:49/57`；真实渲染探针 P-R5 复现）。也就是说，即便用户手里有旧局 URL，界面也到不了复盘页，更读不到快照。

结论：**AC-13 的端点级测试通过，但 RFC §2.1 的「状态释放后仍可查看」在用户路径上不成立**，且没有路由级回归锁。详见 C-161 / C-166 / C-171。

---

## 3. 全部验收标准

| AC | 结论 | 证据 / 缺口 |
|---|---|---|
| 1 | **PASS（行为）/ 证据单向** | 真实一局 54 条 timeline / 68 条事件；`seq` 升序、每条都能在事件流里找到（`replay.test.ts:49-64`）。但只做「timeline → events」方向，没有「events → timeline」；14 条 `VOTE_CAST` 被省略（由 `VOTE_REVEALED` 聚合），`REJECTED` 无分支（RFC-002 Q-002-3 说应计入）。见 C-170（非阻塞）。 |
| 2 | **FAIL（测试）** | 只断言 9 席、`roleLabel.length > 0`、persona 二选一（`replay.test.ts:53-57`）。M-R6 把每席角色都改成狼人、人格都改成 `MUTATION` → 8/8 仍绿；没有与 `GAME_STARTED.roles` / `state.seats` 比对。见 C-163。 |
| 3 | **FAIL（行为 + 测试）** | 生产无 `AI_THOUGHT`；AC-3 用例空真；M-R2 全绿。见 C-156。 |
| 4 | **PASS（结构）/ 建议补快照级断言** | `buildThoughts` 只读 `reason`；合成事件断言不含 `reasoningContent`。见 §2.1。 |
| 5 | **FAIL（测试）** | 只断言 `personaId===null || personaLabel!==null`；没有与实际人格分配比对；M-R6 全绿。见 C-163。 |
| 6 | **FAIL（测试）** | 只断言 `result ∈ {wolf,good}`、`winCondition.length>0`（`:59-60`），没有与 `GAME_ENDED` payload 比对，也没有「定位到达成事件」的断言；M-R6 把 result 固定 good、winCondition 固定 `MUTATION` → 8/8 仍绿。见 C-163。 |
| 7 | **PASS（行为）/ 测试合成** | `buildReplaySnapshot` 从 `DEGRADED` 取 seq，单元用例用合成事件断言 `[4,9]`；时间线 `Timeline` 有降级标记与 client fixture 用例。没有真实 `DEGRADED` 事件进快照的集成用例（RFC-010 的生产降级路径可另测）。 |
| 8 | **FAIL（行为 + 测试 + UI）** | 不是全部 `CallMeta` 聚合；重试少算；官方用例只测累加器；M-R1 全绿；`usage` 也没有在复盘页渲染。见 C-157 / C-158。 |
| 9 | **FAIL（官方证据）/ 行为 PASS** | 真实路由 9/9 等价；官方用例 `void app` 未打路由；M-R3 全绿。见 C-159。 |
| 10 | **FAIL（测试）/ 行为 PASS** | 只锁条数，不锁内容；M-R4 全绿。见 C-160。 |
| 11 | **FAIL（无测试）/ 行为 PASS** | 3 席 × 3 seq 属性测试不存在；真实探针只证明与 `project` 等价（即无越权信息的定义），没有独立泄漏断言。见 C-159。 |
| 12 | **PASS（行为）/ 证据弱** | `client.restart()` 新建游戏 + `/play`；e2e 只断言回到「Howl」界面，没有断言新 `gameId` / 新种子 / 无旧事件。行为由 UUID + 随机种子结构保证。见 C-168（非阻塞）。 |
| 13 | **FAIL（产品路径）/ 端点 PASS** | 端点探针 200 + 9 席；释放后视角 500；App 410 崩溃；官方无路由级锁。见 C-161 / C-166 / C-171。 |
| 14 | **PASS（360）/ 1024 未测** | e2e 360px 复盘无横滚真实通过；1024px 复盘没有用例。见 C-169（非阻塞）。 |

---

## 4. 工程维度

### 4.1 RFC ADHERENCE — **FAIL**

- AC-3 / AC-8 / AC-9 / AC-10 / AC-11 / AC-13 的官方证据与 RFC §8.4 的 PASS 不符（详见 §2 / §3）。
- **超出 RFC 的完成度缺口**：F31 AC-7 / F20 AC-2 要求复盘显示调用次数与 token 汇总，`ReplayPage` 没有任何 usage 渲染；F38 AC-3 要求种子出现在复盘中且可复制，快照里有 `seed` 但界面不显示。
- **契约偏离未记录（DOC-1）**：`ThoughtEntry.kind` 恒为 `'speech'`、`chose` 恒为 `''`（`snapshot.ts:180-186`），而 RFC §2.3 要求 `kind: 'speech' | 'vote' | 'night-action'`、`chose` 是目标或发言摘要；`ThoughtCard` 对非 speech 会直接显示英文 `vote` / `night-action`（`ThoughtCard.tsx:13`）。这是实现决定，但没有写进 §8.2。
- RFC §8.6 的「已知缺口」只写「视角面板只显示事件类型」，没有写「没有推理事件」「没有 usage 展示」这两个更大的缺口。

### 4.2 RULES COMPLIANCE — **FAIL**

| 规则 | 判定 | 证据 |
|---|---|---|
| **AI-5** | **PASS（结构）** | 快照只读 `payload.reason`；`reasoningContent` 不进快照。但由于没有 AI_THOUGHT，这条目前是空真。 |
| **API-1** | **FAIL** | `src/shared/replay-schema.ts` 定义了契约，客户端 `api.ts:67-71` 会 `safeParse`，但服务端 `GET /replay` 直接 `reply.send(record.snapshot)`（`routes/games.ts:346-347`），`GameRecord.snapshot` 还是 `unknown`（`game-registry.ts:36`）；服务端没有 parse，客户端也没有 replay 的正/负用例。与 RFC-013 C-151 是同一模式。见 C-162。 |
| **TEST-1** | **FAIL** | AC-2/3/5/6/8/9/10/11/13 的断言不成立或没有路由级/全链路证据（见 §3）。 |
| **TEST-6** | **部分** | 有一条复盘主路径 e2e，但只覆盖 360px、身份前缀与「再来一局」按钮；没有推理、没有 1024、没有释放后。 |
| **DOC-1** | **FAIL** | `kind`/`chose` 偏离、usage 未渲染、无 AI_THOUGHT 均未记录在 §8.2 / §8.6。 |
| **DATA-6 / ARCH-3** | **PASS** | 快照是值拷贝，不含 `GameState` 引用；`seats` / `timeline` / `thoughts` 都是普通对象与字符串。 |
| **SEC-5 / SEC-6** | **PASS（边界）** | 复盘在终局后才提供全部身份与推理（C-8 的例外）；视角按 observer 投影；路由只允许本会话。 |
| **STYLE-6** | **PASS** | 新增文件均 < 400 行（`snapshot.ts` 191、`ReplayPage.tsx` 140）。 |

### 4.3 SECURITY — **PASS（有边界说明）**

- `GET /replay` / `/replay/seat/:seat` 都校验会话归属，别人的 `gameId` 返回 404；视角按 `observer: seat` 投影，未发现越权事件。
- 快照只在 `FINISHED` 后生成，符合 SEC-6 的时间边界。
- 释放后视角端点 500 不泄漏数据，但会暴露内部错误文案「事件流为空：replay 至少需要一个 GAME_STARTED」（`P-R3`）；生产 `logger` 下虽是 500 抽象响应，建议仍改为 410/空视图，避免把内部状态机错误呈现在 HTTP 上。
- 当前没有测试锁住「视角确实按 observer 过滤」——M-R3 把 observer 换成玩家席位后官方全绿；这属于安全相关的测试缺口（C-159）。

### 4.4 PERFORMANCE — **NEEDS WORK**

- 快照在终局生成一次，`GET /replay` O(1)，方向正确。
- **复盘页每秒轮询 `GET /api/games/:id` 永不停止**（`App.tsx:59-69` 的 `setInterval` 在 `FINISHED` 后没有清理）；每次 `setView` 都让 `ReplayPage` 的 `loadPerspective` 成为新函数（`App.tsx:138`），选中席位后 `useEffect` 每秒重新请求一次完整 `replay + project`（`ReplayPage.tsx:44-57`）。在释放局上这会每秒打一次 500。见 C-172（非阻塞）。
- `usage.ts` 的 `Map<gameId, UsageTotals>` 只增不删（`usage.ts:19`），100 局后线性增长；F37 / NFR-17 的「不随局数线性增长」没有被测试。见 C-165（非阻塞）。
- 视角请求每次从事件流头 `replay`，单机 9 人局可接受；若以后按时间线拖动，需要缓存截断状态。

### 4.5 MAINTAINABILITY — **NEEDS WORK**

- `buildTimeline(state, events)` 的 `state` 参数完全未使用，末尾 `void state;` 的注释声称「没有事件时兜底」，但代码没有兜底（`snapshot.ts:49,165`）。这是误导性死参数。
- `ThoughtEntry.kind` / `chose` 的硬编码让类型看起来支持三类推理，实际全部标成「发言」；测试也从未覆盖非 speech 的渲染（`ThoughtCard.tsx:13`）。
- `tests/server/replay.test.ts:200` 的 `void app;` 是「造了 app 又扔掉」的死代码；`replay.test.ts` 的 AC-3 分支是空真；`tests/server/project/thought.test.ts:29` 的 AI_THOUGHT 夹具仍不带 `seat`，用 `as unknown as GameEvent` 绕过新契约，导致 `AI_THOUGHT.seat` 的类型变更在这条投影用例里没有锁。
- 文档 / 测试计划漂移：`TEST-STRATEGY.md:362-371` 全部仍为 `proposed`，计划中的 `tests/server/replay-perspective.test.ts`、`tests/e2e/replay.spec.ts` 不存在（实际合并进 `game.spec.ts`）；`README.md` 仍写 720 用例、RFC-001~013 Reviewed、剩余 014/015/016；RFC §8.4 把多条空真证据写成 PASS。见 C-167。

---

## 5. 发现汇总

### 阻塞

| # | AC / 规则 | 发现 | 建议 |
|---|---|---|---|
| **C-156** | AC-3、PRD FR-12、F31 AC-3、F16 AC-3/4 | **生产从未产出 `AI_THOUGHT`**：`toThought` 只有定义/测试，没有调用者；`AgentDecision` 不承载 `reason`；真实一局 `AI_THOUGHT=0`、`snapshot.thoughts=0`。AC-3 用例在 0 条时提前返回，M-R2 把 `thoughts` 固定 `[]` 仍 8/8 绿。 | 在每条 AI 决策（发言、投票、夜间动作）把 `toThought()` 写入事件流：需要扩展 `AgentDecision` 或让 `runGame`/`speak` 接收 thought 事件；补一条真实 `decide`（假 fetch，带 `reason`/`claim`）→ `AI_THOUGHT` → 快照逐条比对的用例；把 `thoughts: []` 的变异打红。 |
| **C-157** | AC-8、NFR-13、F20 AC-2 | **usage 不是全部 `CallMeta` 的聚合**：生产 `decide` 无 `metaLog`；只用成功 outcome 的 `meta`；重试/失败少算。AC-8 用例只测累加器；M-R1 删 `recordUsage` 仍 8/8 绿。 | 把 `CallMetaLog` 注入 `decide`（或让 `recordUsage` 在 `decide` 的每条 `CallMeta` 处调用），按 gameId 聚合全部 attempt；用假 fetch 构造「失败一次 + 成功一次」，断言 `snapshot.usage` 等于 `metaLog.all()` 的 calls / 三类 token 之和。 |
| **C-158** | F31 AC-7、F20 AC-2 | **复盘页不显示调用次数与 token 汇总**：`ReplaySnapshot.usage` 存在，但 `ReplayPage.tsx` 只渲染时间线条数与降级次数；`grep -rn "usage\|token\|调用次数" src/client` 无命中。 | 在 `ReplayPage` 头部渲染 calls / input / output / cached（并处理 `usage` 可选），补组件测试断言数字与快照一致。 |
| **C-159** | AC-9、AC-11、TEST-1、SEC 相关 | **视角端点没有真实路由测试**：官方用例 `void app`，只断言 seq 边界；3 席 × 3 seq 属性测试不存在；M-R3 忽略 seq + 换 observer → 官方 8/8 绿。 | 用真实 `buildApp` + 完成局 + 3 席 × 3 seq，逐个 `inject` 并与独立 `project(replay(truncated), truncated, seat, null)` 深度比较；补「越权私有事件不出现」断言；M-R3 必须打红。 |
| **C-160** | AC-10、TEST-1 | **筛选只锁条数不锁内容**：`replay.test.tsx:73,80-81` 只比 listitem 数量；M-R4 改文本仍 7/7 绿。 | 记录筛选前 `Timeline` 的 `data-replay-seq` + `textContent` 数组，筛选后逐项 deep equal；M-R4 打红。 |
| **C-161** | AC-13、TEST-1 | **释放后 `GET /replay` 没有 HTTP 回归锁**：官方只查 `record.snapshot`；M-R5 退化成 410 仍 8/8 绿。 | 补 `buildApp` + `release()` + `GET /replay` 200 / 9 席 / timeline 非空；同时断言别人的会话 404。 |
| **C-162** | API-1 | **共享 schema 只完成一半**：服务端 `routes/games.ts:346-347` 直接 `reply.send(record.snapshot)`，没有 `ReplaySnapshotSchema.parse`；`snapshot?: unknown`；`tests/client/api.test.ts` 只有 truth，没有 replay / perspective 的正负用例。 | 服务端 `ReplaySnapshotSchema.parse(record.snapshot)`（执行层用 `safeParse` 回 500 或空），`GameRecord.snapshot?: ReplaySnapshot`；客户端补 replay 合法 / 缺字段两条用例。 |
| **C-163** | AC-2 / AC-5 / AC-6、TEST-1 | **身份 / 人格 / 结果的断言同义反复**：只检查 9 席、标签非空、result 在集合、condition 非空；M-R6 把所有 `roleLabel` 改成「狼人」、`personaLabel` 改成 `MUTATION`、result 固定 `good`、condition 固定 `MUTATION` → 8/8 仍绿。 | 与 `GAME_STARTED` / `replay(GAME_STARTED+...)` 的实际 roles、persona 分配逐席比较；result / winCondition 与 `GAME_ENDED.payload` 精确相等，并在 timeline 中定位 `GAME_ENDED` 的 seq；补 `result` 双分支（wolf / good）。 |
| **C-171** | AC-13（产品路径）、F33 AC-4、FE-AS-2 | **释放后界面崩、到不了复盘**：`GET /api/games/:id` 对释放局返回 410 后，`App.tsx:49/57` 的 `view?.view.phase` 在 `{error}` 对象上抛 `TypeError`（P-R5）；`view.view` 为 undefined 也会让 `buildBoard` 失败。结果是「快照还在，但人打不开」。 | `refresh` 里先判断 `view` / 410，不要把它当 `GameViewResponse`；当对局已释放时直接走 `client.replay(gameId)` 并以复盘页渲染（或显示「已释放」并给旧局入口）；补一条 client 用例：410 → 不崩溃且能显示快照。 |

### 非阻塞

| # | AC / 规则 | 发现 | 建议 |
|---|---|---|---|
| **C-164** | RFC §2.3、F31 AC-3、DOC-1 | `ThoughtEntry.kind` 恒 `'speech'`、`chose` 恒 `''`；`ThoughtCard` 对非 speech 显示英文 `vote` / `night-action`。 | 从决策载荷派生 kind / chose（或扩展 `AI_THOUGHT` payload），并在 §8.2 记录取舍；补 vote / night-action 的渲染用例。 |
| **C-165** | F37 / NFR-17 | `usage.ts:19` 的 `Map` 永不删除；进程级用量随局数线性增长。 | 在 `release()` 或 retention 时清理该局 usage，或改用有上限的 LRU；补 100 局内存/键数断言。 |
| **C-166** | AC-9 释放后、鲁棒性 | 释放后 `/replay/seat/:seat` 500（`replay([])` 抛错）；`seq=0` 也 500。 | `record.events.length === 0` 时返回 410/空视图；`seq` 必须 ≥ 1 且为整数；补两条路由用例。 |
| **C-167** | DOC-1、TEST-STRATEGY | 文档 / 测试计划漂移：`TEST-STRATEGY.md:362-371` 仍 `proposed`，两个计划文件不存在；`README.md` 仍 720 用例、RFC-014 未 Reviewed；RFC §8.4 的 PASS 与实测不符。 | 回填 `Exists?` 为实际文件，修 README 计数与状态，按本轮发现重写 §8.4 / §8.6。 |
| **C-168** | AC-12 | e2e 只断言「再来一局」回到 Howl，没有断言新 `gameId` / 新种子 / 无旧事件。 | 在 e2e 或 server 用例里记录旧 `gameId` / 事件，重启后断言新 gameId、`GAME_STARTED` 只有一条、旧事件不在新流里。 |
| **C-169** | AC-14 | 1024px 复盘没有用例；e2e 只测 360px。 | 在 `game.spec.ts` 的复盘 describe 加 1024px 视口，断言侧栏/时间线可见且 `scrollWidth <= clientWidth`。 |
| **C-170** | AC-1、F31 AC-1、RFC-002 Q-002-3 | timeline 只做「条目 → 事件」单向检查；真实一局 68 事件 / 54 条 timeline，14 条 `VOTE_CAST` 省略；`REJECTED` 没有分支（Q-002-3 假设应计入）。 | 明确「完整」口径（哪些事件聚合、哪些省略）并写进 RFC；补 `REJECTED`/`VOTE_CAST` 的预期；或做双向一致性断言。 |
| **C-172** | 性能 | 终局后 `App` 仍每秒轮询 `GET /game`；`ReplayPage` 的 `loadPerspective` 是内联新函数，选中席位后每秒重新 `replay + project`。 | `FINISHED` 时停掉轮询；用 `useCallback` 稳定 `loadPerspective`；只在 `selected` / `seq` 变化时请求。 |
| **C-173** | F38 AC-3 | `ReplaySnapshot.seed` 有值但复盘页不显示、不可复制。 | 在 `ReplayPage` 头部显示 seed（等宽、可复制），补组件用例。 |
| **C-174** | 测试债 | `tests/server/project/thought.test.ts:29` 的 `AI_THOUGHT` 夹具仍不带新必需的 `seat`，用 `as unknown as GameEvent` 绕过类型；`AI_THOUGHT.seat` 没有在投影/重放测试里锁住。 | 给夹具补 `seat`，去掉不必要的 cast；补一条缺 `seat` 的 schema 负用例。 |
| **C-175** | UI-2 / 术语 | `ThoughtCard` 的「发言」与 `replay` 文案有硬编码（不属于 `TERMS` 的 13 个术语，风险较低）；非 speech 的 kind 会显示英文。 | 把 kind 映射成中文标签（发言 / 投票 / 夜间行动），与术语表保持同一来源。 |

---

## 6. 探针记录

所有探针均使用文件备份恢复；没有使用 `git checkout` / `git restore`。

| 探针 | 变更 | 结果 |
|---|---|---|
| **M-R1** | `src/server/ai/agent.ts` 删掉 `recordUsage(input.gameId, outcome.meta);` | `replay.test.ts` **8/8 passed** → AC-8 的生产路径无回归锁 |
| **M-R2** | `snapshot.ts` 把 `thoughts: buildThoughts(events)` 改成 `thoughts: []` | `replay.test.ts` **8/8 passed** → AC-3 的整体推理丢失无回归锁 |
| **M-R3** | `routes/games.ts` 的 `truncated` 改成全量事件，`observer` 改成 `record.playerSeat` | 官方 `replay.test.ts` **8/8 passed**；临时真实路由探针 **1 failed**（9 组对照中至少一组不等）→ 探针有牙、官方无锁 |
| **M-R4** | `ReplayPage.tsx` 在选中席位时给 timeline 文本追加 `·MUTATION` | `tests/client/replay.test.tsx` **7/7 passed** → AC-10 只锁条数 |
| **M-R5** | `routes/games.ts` 的 `GET /replay` 在 `events.length === 0` 时返回 410 | `replay.test.ts` **8/8 passed** → AC-13 的路由退化无锁 |
| **M-R6** | `snapshot.ts` 把每席 `roleLabel` 改成「狼人」、`personaLabel` 改成 `MUTATION`、result 固定 `good`、winCondition 固定 `MUTATION` | `replay.test.ts` **8/8 passed** → AC-2/5/6 断言无牙 |

| 正向探针 | 内容 | 结果 |
|---|---|---|
| **P-R1** | 真实 `runGame` 完成局（seed `20_261_117`，playerSeat 1）| `events=68`、`AI_THOUGHT=0`、`snapshot.thoughts=0`；事件类型见 §2.1 |
| **P-R2** | 真实 `buildApp` + 3 席 × 3 seq 视角路由 vs 独立 `project(replay(truncated))` | **9/9 深度相等** |
| **P-R3** | `release()` 后 `GET /replay` / `GET /replay/seat/1?seq=5` / `seq=0` | replay **200 + 9 席**；视角 **500**（空事件流）；`seq=0` **500** |
| **P-R4** | `decide` 假 fetch：第一次 INVALID_OUTPUT + 第二次成功，`metaLog` 收集 | `CallMetaLog` 2 条（17/8），生产式 usage 1 条（10/5） |
| **P-R5** | `App` + 假 client 返回 `{ error:'GAME_EXPIRED' }`（410） | 未捕获 `TypeError: Cannot read properties of undefined (reading 'phase')`，没有复盘页 |
| **P-R6** | `grep -rn "toThought" src` | 仅 `src/server/llm/thought.ts:19` 定义，无生产调用 |

---

## 7. 结论

**Overall Risk Level: High**

**Summary**：快照的形状与终局落盘（D-1）、截断后重新投影（D-4）这两个最关键的架构点是**真的**：真实路由探针 9/9 等价、释放后 `GET /replay` 仍 200。问题在于**「真的」只存在于临时探针，不在仓库里**：AC-3 没有 AI 推理事件可读，AC-8 不是全部 CallMeta 的聚合，AC-9~11 和 AC-13 的官方用例没有打到真实路由，身份/人格/结果的断言是空真。这不是「测试覆盖率差一点」，而是 v1 核心展示资产（PRD G3 / SM-2）在真实对局里无法演示。

**Blocking Issues（必须修复后才能合并）**

1. **C-156**：生产无 `AI_THOUGHT`，复盘推理永远为空（AC-3 / PRD FR-12 / F31 AC-3 / F16 AC-3）。
2. **C-157**：usage 只记成功尝试，不是全部 `CallMeta` 聚合（AC-8 / NFR-13）。
3. **C-158**：复盘页不显示调用次数与 token 汇总（F31 AC-7 / F20 AC-2）。
4. **C-159**：视角端点没有真实路由测试，AC-11 的 3 席 × 3 seq 属性测试缺失（AC-9 / AC-11 / TEST-1）。
5. **C-160**：筛选只锁时间线条数，不锁内容（AC-10 / TEST-1）。
6. **C-161**：释放后 `GET /replay` 没有 HTTP 回归锁（AC-13 / TEST-1）。
7. **C-162**：服务端不校验 `ReplaySnapshotSchema`，客户端没有 replay 负用例（API-1）。
8. **C-163**：AC-2/5/6 的身份/人格/结果断言同义反复（TEST-1）。
9. **C-171**：释放局让 `App` 在 410 上崩溃，用户到不了复盘（AC-13 产品路径 / F33 AC-4 / FE-AS-2）。

**Improvement Suggestions（非阻塞）**：C-164 ~ C-175。优先补 C-166（释放后视角 500）、C-172（复盘页每秒轮询）、C-167（文档与测试计划回填）；C-158 的 usage 展示建议与 F38 的 seed 展示一起做，复盘页头部一次补齐。

**状态**：`RFCS.md` 中 RFC-014 的 Status 置为 **`Changes requested`**。

---

## Round 2 -- 2026-11-19

> 评审时间：2026-11-19 · 被评审提交：`1eb60b5 fix(rfc-014): 真实产出推理、用量含失败与视角路由级用例（Round 1）` · HEAD `1eb60b5`
> 评审方式：全新上下文的 subagent，只读仓库文件；本会话没有写过 RFC-014 的实现代码。
> 结论：**Changes requested**

本轮用户点名复核 Round 1 的六项（C-156 ~ C-161）。先说明编号：你消息里的编号与 Round 1 记录不是同一套，C-158 / C-159 / C-160 / C-161 分别落在 Round 1 的 C-159 / C-171+C-161+C-166 / C-162 / C-158。下面按「你点名的行为」逐项复核，并在括号里标 Round 1 编号。C-164 ~ C-170、C-172 ~ C-175 按指示未重查；C-160（AC-10）与 C-163（AC-2/5/6）是 Round 1 仍 Open 的阻塞项、不在你的六项里，但它们仍会让 RFC 无法通过，所以一并复核。

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `1eb60b5` · 评审开始与探针结束时工作树 clean；最终只有本评审记录（`RFCS.md` 与 `reviews/REVIEW-RFC-014.md`）变更。

```text
$ pnpm typecheck            → exit 0
$ pnpm lint                 → exit 0
$ pnpm format:check         → All matched files use Prettier code style! → exit 0
$ pnpm build                → client 139 modules / server 65 modules → exit 0
$ pnpm test                 → Test Files 87 passed (87) / Tests 743 passed (743) → exit 0
$ pnpm test:e2e             → 10 passed (12.2s) → exit 0
$ coverage（引擎，meta 门禁） → 行 96.96% / 分支 92.85%
```

`pnpm test` 在全部探针恢复后又完整跑了一遍，仍是 **87 files / 743 tests**。`pnpm test:e2e` 的 10/10 里，复盘主路径仍由 `HOWL_FAKE_AI=1` 的脚本 AI 驱动（`playwright.config.ts:22-30`），所以它能证明复盘页面能打开，不能证明「真实模型产出的推理」；这与本轮 C-176 的缺口一致。

本轮所有探针都从 `/tmp/howl-rfc014-r2/backup/` 的**文件备份**恢复，**未使用 `git checkout` / `git restore`**。6 个源码文件 SHA-256 已记录，恢复后逐一核对：

```text
4873dd84c0ec509dfde76c1ce9d9a94576bf194d8c68dedecc48dbf5190b0693  src/server/ai/agent.ts
5f3ffadae78f821f8d3e5f9bd2bf1416af08d31f2006e08c5b308358fcaebbbb  src/server/orchestrator.ts
eb2ff8577f806ef1783a895fb75b99799122bcda17212e8c35b1928f2f1c366c  src/server/routes/games.ts
7b1bb7d8a6d2b26e9162b89c96bf97bb102a27715d12c74fc4f25d237edf8b64  src/server/replay/snapshot.ts
fafadd5a2832a8217145f56e374b7aa46e272aaa572273e83e250f4ea468d3f0  src/client/pages/ReplayPage.tsx
b49353ebf52f3e6e27a09f29882f94ed39a66a0299ed645a11eeccdf6648edae  src/client/api.ts
```

临时探针测试 `tests/server/replay-probe.test.ts` / `tests/client/app-expired-probe.test.tsx` 已删除；探针结束时 `git status --porcelain` 为空；没有 `git commit`。

### 1. 编号对照与结论

| 你点名 | Round 1 | 本轮结论 |
|---|---|---|
| C-156 推理事件 | C-156 | 生产已产出；**终局快照漏最后一条** → C-176 阻塞 |
| C-157 用量含失败 | C-157 | 行为正确；**用例仍是同义反复** → 仍阻塞（测试） |
| C-158 3 席 × 3 seq | C-159 | **闭合**（M2-E 打红） |
| C-159 释放局 App / 410 | C-171 + C-161 + C-166 | 端点闭合；**App 仍崩** → C-171 仍阻塞 |
| C-160 服务端 parse | C-162 | **闭合（行为）**；无回归锁 → C-177 非阻塞 |
| C-161 复盘页用量 | C-158 | **闭合**；cached 未展示 → C-178 非阻塞 |

### 2. 用户点名的六项

#### 2.1 C-156：生产已产出 AI_THOUGHT，但终局快照漏最后一条

核心修复成立：

- `AgentDecision` 已有 `thought`（`src/server/ai/agent.ts:15-20`）；LLM Agent 从 `outcome.decision.reason` 带出 `thought`（`agent.ts:100-108`）；`runGame` 在 `registry.submit` 成功后追加 `AI_THOUGHT`（`src/server/orchestrator.ts:224-241`），payload 含 `seat`（`:236`）。
- 新用例 `tests/server/replay.test.ts:224-271` 有牙：M2-B 删掉追加块后，这条 **1 failed**（`thoughts.length` 为 0），其余 12 条仍绿。与 Round 1 的「`toThought` 没有任何生产调用者」相比，这是实质进展。

**但持久化快照不完整（C-176，阻塞）。** `registry.submit` 在动作导致 `FINISHED` 时生成 `record.snapshot`（`src/server/store/game-registry.ts:217-228`），之后 `runGame` 才 `appendEvents` 追加这条 `AI_THOUGHT`（`orchestrator.ts:224-241`）；`appendEvents` 只改 `events`，不重算 `snapshot`（`game-registry.ts:239-243`）。真实完成局探针（脚本 AI 外层补 `thought`，走真实 `runGame` / `submit`）：

```text
{"status":"finished","totalEvents":108,"aiThoughtsInEvents":40,"thoughtsInSnapshot":39,
 "lastEventType":"AI_THOUGHT","lastThoughtSeq":108,"gameEndedSeq":107,
 "missingReason":"R-8-NIGHT_WOLVES","snapshotHasLastThought":false}
```

即每局最后一条 AI 决策的推理不会出现在 `GET /replay` 返回的 `record.snapshot` 里。AC-3 要求「每条 `reason` 与对应决策的结构化载荷 `reason` 完全一致（逐条比对）」，F31 AC-3 要求「每个 AI 每轮推理与投票动机」；少最后一条不是完整实现。

新加的「完成局里 thoughts 数量等于事件流里的 AI_THOUGHT 数量」（`tests/server/replay.test.ts:372-380`）仍是 **0 = 0**：它用 `finishedGame()`，而 `scriptedAgent` 根本不返回 `thought`（`src/server/ai/agent.ts:37-64`）。M2-B 删掉追加块后这条仍绿，因为它没有 `expect(fromEvents).toBeGreaterThan(0)`。自定义 decide 的那条用例用 `maxSteps: 40` 且从未打到 `FINISHED`，又在 `replay.test.ts:264-268` 自己调用 `buildReplaySnapshot`，所以恰好绕开了「终局落盘」这条真实路径。

#### 2.2 C-157：用量行为正确，回归锁仍是同义反复

行为层面已修：

- `createLlmAgent` 把 `usageMetaLog` 注入 `decide`（`agent.ts:82-85`）；`decide` 在格式失败、成功、异常三条路径都调用 `deps.metaLog?.record`（`src/server/llm/client.ts:141/168/175`）；`usageMetaLog.record` 按 `meta.gameId` 聚合（`src/server/llm/usage.ts:52-55`）。失败与重试会计入。

但新用例（`tests/server/replay.test.ts:274-302`）只是手工 `usageMetaLog.record` 两次再读 `usageOf`；它不经过 `decide`、不经过 `createLlmAgent`，也不经过 `runGame` 或快照。M2-A 把 `agent.ts` 的 `metaLog: usageMetaLog as never` 删掉后，`tests/server/replay.test.ts` **13/13 仍绿**。这正是 Round 1 C-157 批评的「同义反复」换了一层：验证了 sink，没有验证接线。

建议：用假 `fetch` 让第一次返回非 JSON、第二次返回合法决策，走 `decide({ config, metaLog: usageMetaLog })`，并断言 `buildReplaySnapshot(...).usage`（或完成局的 `record.snapshot.usage`）等于两次 attempt 的 calls / input / output / cached 之和；再把 `metaLog` 注入删掉应打红。

#### 2.3 C-158（R1 C-159）：视角端点路由测试闭合

`tests/server/replay.test.ts:305-341` 现在用真实 `buildApp` + 完成局 + 3 个席位（1/3/5）× 3 个 `seq`，逐个 `app.inject`，响应与 `project({ state: replay(truncated), events: truncated, observer: seat, pending: null })` **深度相等**。

M2-E 把路由的 `truncated` 改成全量事件、`observer` 改成 `record.playerSeat` 后，这条 **1 failed**（视图里出现未来的 `GAME_ENDED`、`self.alive` 也变了），其余 12 条绿。AC-9 / AC-11 的 3 席 × 3 `seq` 有真实锁，Round 1 C-159 闭合。

旧用例 `tests/server/replay.test.ts:189-221` 仍保留 `void app;` 和「路线由 e2e/路由测试覆盖」的注释，是死代码 / 误导；非阻塞，建议删除或改成只锁「截断后投影」的单元断言。

#### 2.4 C-159（R1 C-171 + C-161 + C-166）：端点闭合，App 产品路径仍崩

端点部分：

- 释放后 `GET /replay` 200 + 9 席：`tests/server/replay.test.ts:343-361`；M2-F 在路由里对空事件流返回 410 后，这条 **1 failed**，锁成立。R1 C-161 闭合。
- 释放后 `GET /replay/seat/:seat` 410：`src/server/routes/games.ts:144-146`；用例 `replay.test.ts:363-368` 断言 410。R1 C-166 闭合，500 的内部错误文案也不再出现。

**App 路径仍未修（C-171，阻塞）。** RFC §8.7 写「`ApiClient.game` 对非 2xx 抛错」，但 `src/client/api.ts:40-46` 没有 `response.ok` 检查，410 的 JSON 被原样当成 `GameViewResponse` 返回：

```text
[probe] ApiClient.game 410 → {"error":"GAME_EXPIRED","message":"对局已释放"}，hasView=false，没有抛错
```

因此 `App.refresh` 的 `catch`（`src/client/App.tsx:39-49`）永远不会执行，`client.replay()` 的兜底是死代码。用等价 fake client（`game()` 返回同样的 410 对象，`openStream` 为 noop）渲染 `App`：

```text
TypeError: Cannot read properties of undefined (reading 'phase')
  at App src/client/App.tsx:61  （view?.view.phase）
```

页面不出现「复盘」。`tests/client/replay.test.tsx` 新增的只有 usage 用例；`tests/client/app.test.tsx` 没有任何 410 / 释放局用例。RFC §8.7 的「已修」与代码不符。

修复建议：`ApiClient.game` 对非 2xx 抛错（或返回 `{ ok: false, status, error }` 让调用方显式分支）；`App.refresh` 在 410 / 缺失 `view` 时直接走 `client.replay(gameId)`，无快照时显示错误而不是永久「正在载入对局…」；补一条真实 `ApiClient`（410 + 200 快照）或等价 fake client 的 App 用例，断言不抛 `TypeError` 且出现「复盘」。

#### 2.5 C-160（R1 C-162）：服务端 parse 已加，但无回归锁

`src/server/routes/games.ts:350-351` 已改为 `ReplaySnapshotSchema.parse(record.snapshot)`，API-1 的服务端行为闭合。但：

- M2-G 去掉 `parse`、直接 `reply.send(record.snapshot)` 后，`tests/server/replay.test.ts` **13/13 仍绿**；没有「快照缺字段 → 契约错误」的用例。
- `tests/client/api.test.ts` 仍只有 truth 的三条，没有 replay / perspective 的合法 / 缺字段用例；`GameRecord.snapshot` 仍是 `unknown`（`game-registry.ts:36`）。

归 C-177（非阻塞）；R1 C-162 的「服务端 parse」部分闭合。

#### 2.6 C-161（R1 C-158）：复盘页用量已显示

`src/client/pages/ReplayPage.tsx:76-81` 显示「模型调用 N 次，输入 X / 输出 Y tokens」，`usage` 仍按可选处理；`tests/client/replay.test.tsx:132-143` 断言 `模型调用 12 次` 与 `输入 3400`。主路径闭合。

未显示 `cachedTokens`，用例也没有断言 output / cached；F20 AC-1 要求缓存命中 token，F31 AC-7 的「token 汇总」建议补齐。归 C-178（非阻塞）。

### 3. Round 1 其余阻塞项（不在本轮六项里，但仍 Open）

#### 3.1 R1 C-160（AC-10）：筛选仍只锁条数，不锁内容

`tests/client/replay.test.tsx:73-81` 仍只比较 `getAllByRole('listitem').length`，没有比较条目文本 / seq。M2-C 在选中席位时给每条时间线文本追加 `·MUTATION`（条数不变）后，`tests/client/replay.test.tsx` **8/8 仍绿**。AC-10 要求「条目数量**与内容**一致」，内容没有被锁。**仍 Open（阻塞）**。

修复：记录 `Timeline` 每条 `data-replay-seq` + `textContent` 数组，筛选前后 deep equal；或断言具体条目文本。

#### 3.2 R1 C-163（AC-2 / AC-5 / AC-6）：身份 / 人格 / 结果断言仍是同义反复

`tests/server/replay.test.ts:53-60` 仍是 `roleLabel.length > 0`、persona 二选一、`result ∈ {wolf,good}`、condition 非空。M2-D 把每席 `roleLabel` 改成「狼人」、`personaLabel` 改成 `MUTATION`、`result` 固定 `good`、`winCondition` 固定 `MUTATION` 后，**13/13 仍绿**。

RFC §8.7 写「由真实对局快照 + 路由级用例覆盖」，但新增的路由级 3×3 用例只比较 `project()` 的投影视图，没有读 `snapshot.seats` / `result` / `winCondition`；这条声明不成立。**仍 Open（阻塞）**。

修复：把快照 `seats` 与 `GAME_STARTED` / `replay(GAME_STARTED + …)` 的实际 roles / persona 逐席比较；`result` / `winCondition` 与 `GAME_ENDED.payload` 精确相等并定位其 `seq`；补 wolf / good 双分支。

### 4. 全部验收标准

| AC | 本轮结论 | 证据 / 缺口 |
|---|---|---|
| 1 | PASS（沿用 R1） | 时间线升序、每条能在事件流里找到；本轮未重查双向口径（C-170 非阻塞，未重查） |
| 2 | **FAIL（测试）** | `replay.test.ts:53-60` 仍只断言非空；M2-D 全绿。C-163 |
| 3 | **FAIL（行为）** | 生产已产出 `AI_THOUGHT`，但终局快照漏最后一条（40 条事件 / 39 条快照）；「完成局」用例仍是 0=0。C-176 |
| 4 | PASS（沿用 R1） | `buildThoughts` 只读 `payload.reason`；`reasoningContent` 不进快照 |
| 5 | **FAIL（测试）** | persona 只做二选一；M2-D 全绿。C-163 |
| 6 | **FAIL（测试）** | result 只做集合、condition 只做非空；M2-D 全绿。C-163 |
| 7 | PASS（沿用 R1） | `degraded` 与 `DEGRADED` 一一对应 |
| 8 | PASS（行为）/ **FAIL（回归锁）** | `usageMetaLog` 计入全部 attempt；但 M2-A 删生产接线仍 13/13 绿。C-157 |
| 9 | PASS（路由级） | 3 席 × 3 `seq` 真实 `app.inject` 与截断投影深度相等；M2-E 打红。C-159 闭合 |
| 10 | **FAIL（测试）** | 只锁条数；M2-C 改文本仍 8/8 绿。C-160 |
| 11 | PASS（路由级） | 3 席 × 3 `seq`；M2-E 打红。C-159 闭合 |
| 12 | PASS（沿用 R1） | 新 `gameId` + `/play`；C-168 未重查 |
| 13 | **FAIL（产品路径）** | 端点 200 / 410 已锁；App 410 仍抛 `TypeError`，到不了复盘。C-171 |
| 14 | PASS（360）/ 1024 沿用 R1 | e2e 360px 无横滚；C-169 未重查 |

### 5. 工程维度

#### 5.1 RFC ADHERENCE — **NEEDS WORK**

- C-176 使 AC-3 的「每条推理」不完整；C-171 使 AC-13 的产品路径不成立。
- RFC §8.7 的两条声明与代码不符：「`ApiClient.game` 对非 2xx 抛错」没有实现（`api.ts:40-46` 无 `ok` 检查）；「AC-2 / AC-5 / AC-6 由真实对局快照 + 路由级用例覆盖」也不成立（路由级用例只比较投影）。这是错误的实现记录，不只是文档漂移。
- §8.5 仍写 737 tests，实际 743；TEST-STRATEGY 的 RFC-014 小节仍全 `proposed`，计划中的 `tests/server/replay-perspective.test.ts` 不存在。这些属于 R1 C-167（非阻塞、按指示未重查），但 RFC §8.7 的新声明需要一并修正。

#### 5.2 RULES COMPLIANCE — **FAIL（TEST-1 / DOC-1）**

| 规则 | 判定 | 证据 |
|---|---|---|
| **AI-5** | **PASS** | `buildThoughts` 只读 `payload.reason`（`snapshot.ts:170-190`）；`reasoningContent` 不进快照；新 `AI_THOUGHT` payload 只有 `reason` / `claim` |
| **API-1** | **PASS（代码）/ 测试缺口** | 服务端 `ReplaySnapshotSchema.parse`（`routes/games.ts:351`）；客户端 `safeParse`（`api.ts:65-72`）；但两端都没有 replay 正负用例，服务端 parse 无回归锁 → C-177 |
| **TEST-1** | **FAIL** | C-157 / C-160 / C-163 的验收证据不成立；C-176 无完成局锁 |
| **TEST-6** | **PASS（主路径）** | e2e 10/10；但 `HOWL_FAKE_AI=1` 下脚本 AI 不产 `thought`，e2e 的「推理」标题只断言身份与时间线，不能替代 C-176 |
| **DOC-1** | **FAIL** | §8.7 的 C-159 / AC-2/5/6 声明与代码不符；§8.5 计数陈旧 |
| **SEC-5 / SEC-6** | **PASS** | 视角仍按 `observer: seat` 投影；释放后视角 410；`AI_THOUGHT.visibleTo = self:<seat>` |
| **DATA-6 / ARCH-3** | **PASS** | 快照为值拷贝；事件流仍是唯一权威 |
| **STYLE-6** | **PASS** | 本轮新增行数不大；无超 400 行文件 |

#### 5.3 SECURITY — **PASS（有边界说明）**

- 会话归属、视角投影、释放后 410 都保持；未发现新的越权读取。
- `AI_THOUGHT` 仍是 `self:<seat>`，第三人称投影看不到；快照只在终局后提供全部身份与推理（SEC-6 的时间边界）。
- 释放后视角端点从 500 改为 410，不再把内部错误文案暴露在 HTTP 上；这是本轮的改进。
- App 410 崩溃是可用性缺陷，不是数据泄漏。

#### 5.4 PERFORMANCE — **N/A（本轮无新增热点）**

本轮没有新增计算热点；`ReplaySnapshotSchema.parse` 每次 `GET /replay` 对快照做一次线性校验，规模很小。R1 C-172（终局后每秒轮询、视角重复请求）与 C-165（usage Map 不清理）按指示未重查，仍为非阻塞。

#### 5.5 MAINTAINABILITY — **NEEDS WORK**

- `toThought()` 仍没有生产调用者；`runGame` 手工复制了同一套事件构造并 `as EventEnvelope`（`orchestrator.ts:226-240`）。两条构造路径未来可能漂移；`decisionSeq` 用 `result.version`（动作后），而 `toThought` 的注释约定是「决策产生前的 `state.seq`」（`src/server/llm/thought.ts:11-14`）。归 C-179（非阻塞）。
- `usageMetaLog as never` 用强制类型转换掩盖了 `CallMetaLog` 与 sink 的结构差异；`decide` 只用到 `record`，所以现在能跑，但类型契约没有表达出来。归 C-179。
- 测试债：`replay.test.ts:238-242` 的 `deciding` 是声明后 `void` 的死函数；`replay.test.ts:189-221` 的 `void app` 是死用例；`replay.test.ts:148-152` 与 `:372-380` 的空真分支仍在。归 C-180（非阻塞）。
- 没有任何测试经过 `createLlmAgent`：M2-H 把 `reason: outcome.decision.reason` 改成 `'MUTATION'` 后，全套 **743/743 仍绿**。生产推理的来源（AI-5 的核心）没有回归锁。归 C-180（非阻塞）。

### 6. 发现汇总

#### 阻塞

| # | AC / 规则 | 发现 | 建议 |
|---|---|---|---|
| **C-157** | AC-8、NFR-13 | 用量接线正确，但新用例只测 sink；M2-A 删掉 `agent.ts` 的 `metaLog` 注入仍 13/13 绿。 | 走 `decide` + 假 fetch 的「失败 + 成功 = 2 次」用例，并断言快照 usage；删接线应打红。 |
| **C-160** | AC-10、TEST-1 | 筛选只锁时间线条数；M2-C 改文本仍 8/8 绿。 | 记录 `data-replay-seq` + 文本，筛选前后 deep equal。 |
| **C-163** | AC-2 / AC-5 / AC-6、TEST-1 | 身份 / 人格 / 结果断言同义反复；M2-D 全绿；§8.7 的「已覆盖」不成立。 | 与 `GAME_STARTED` / state / `GAME_ENDED.payload` 逐项比较，补双分支。 |
| **C-171** | AC-13 产品路径、F33 AC-4、FE-AS-2 | `ApiClient.game` 对 410 不抛错，App 的 catch 是死代码；真实路径仍在 `App.tsx:61` 抛 `TypeError`，到不了复盘。 | `game()` 对非 2xx 抛错；`App` 退到 `client.replay()`；补 410 → 复盘页的 client 用例。 |
| **C-176** | AC-3、F31 AC-3、PRD FR-12 | 终局时 `snapshot` 先于最后一条 `AI_THOUGHT` 生成；真实完成局 40 条事件推理、快照只有 39 条，最后一条在 `GAME_ENDED` 之后。 | 追加 thought 后若已 `FINISHED` 重新生成快照（或让 `appendEvents` 维护快照）；补完成局「事件流条数 = 快照条数且含最后一条」用例。 |

#### 非阻塞

| # | 规则 / AC | 发现 | 建议 |
|---|---|---|---|
| **C-177** | API-1 | 服务端 parse 已加但无回归锁（M2-G 绿）；客户端 `api.test.ts` 没有 replay / perspective 正负用例；`snapshot` 仍 `unknown`。 | 补非法快照 → 契约错误的 server 用例；补 client 合法 / 缺字段 / 非 2xx 三条用例；收窄 `GameRecord.snapshot` 类型。 |
| **C-178** | F31 AC-7、F20 AC-1 | 复盘页显示 calls / input / output，但未显示 cached；用例未断言 output / cached。 | 在用量行补 cached，并补齐三类 token 断言。 |
| **C-179** | DOC-1 / 维护性 | `toThought` 无生产调用者，`runGame` 手工构造并 cast；`decisionSeq` 是动作后版本，与 helper 的「决策前」注释不一致；`usageMetaLog as never` 隐藏类型契约。 | 让 `runGame` 复用 `toThought`（或明确删除它）；修正 `decisionSeq` 口径；把 `metaLog` 的类型收窄为 `{ record(meta: CallMeta): void }`。 |
| **C-180** | TEST-1 / 测试债 | 没有 `createLlmAgent` 用例，M2-H（reason 改成 `'MUTATION'`）全套 743 绿；`deciding` 死函数、`void app` 死用例、两处 0=0 空真仍在。 | 补假 fetch 的 `createLlmAgent` → `reason` / `claim` → `AI_THOUGHT` 用例；删死代码；完成局用例加 `fromEvents > 0` 与最后一条比对。 |

### 7. 探针记录

所有探针均使用文件备份恢复；没有使用 `git checkout` / `git restore`。

| 探针 | 变更 / 内容 | 结果 |
|---|---|---|
| **P-R2-1** | 真实 `runGame` 完成局（seed `20_261_117`，脚本 AI 外层补 `thought`） | 108 事件 / 事件流 40 条 `AI_THOUGHT` / 快照 39 条；最后一条 seq 108 在 `GAME_ENDED`（107）之后，`snapshotHasLastThought=false` → **C-176** |
| **P-R2-2** | 真实 `ApiClient` + 410 假 `fetch` | 返回 `{error:'GAME_EXPIRED'}`，`hasView=false`，不抛错 → App catch 不可达 |
| **P-R2-3** | `App` + 等价 fake client（410 错误对象、`replay` 返回快照） | 未捕获 `TypeError: Cannot read properties of undefined (reading 'phase')` @ `App.tsx:61`；无复盘页 → **C-171** |
| **M2-A** | `agent.ts` 删 `metaLog: usageMetaLog as never` | `tests/server/replay.test.ts` **13/13 passed** → C-157 接线无锁 |
| **M2-B** | `orchestrator.ts` 删 `AI_THOUGHT` 追加块 | **1 failed / 12 passed**（自定义 decide 用例红）；「完成局」用例仍绿（0=0） |
| **M2-C** | `ReplayPage.tsx` 选中席位时给时间线文本追加 `·MUTATION` | `tests/client/replay.test.tsx` **8/8 passed** → AC-10 仍只锁条数 |
| **M2-D** | `snapshot.ts` 每席 `roleLabel='狼人'`、`personaLabel='MUTATION'`、result 固定 `good`、condition 固定 `MUTATION` | `tests/server/replay.test.ts` **13/13 passed** → AC-2/5/6 断言无牙 |
| **M2-E** | `routes/games.ts` 视角路由忽略 `seq` + 用 `record.playerSeat` 作 observer | **1 failed / 12 passed** → 新 3×3 路由测试有牙 |
| **M2-F** | `GET /replay` 在事件流为空时返回 410 | **1 failed / 12 passed** → 释放后 200 有锁 |
| **M2-G** | `GET /replay` 去掉 `ReplaySnapshotSchema.parse` | **13/13 passed** → 服务端 parse 无回归锁（C-177） |
| **M2-H** | `agent.ts` 的 `thought.reason` 固定为 `'MUTATION'` | 全套 **87 files / 743 tests passed** → `createLlmAgent` 的 reason 映射无锁（C-180） |

### 8. 结论

**Overall Risk Level: High**

**Summary**：这轮修复有真实进展——生产路径现在会产出 `AI_THOUGHT`、视角端点有真实 3 席 × 3 `seq` 路由锁、释放后的 `GET /replay` 与视角端点都锁住了、复盘页显示了用量。但最关键的「释放局仍能看复盘」在产品路径上仍然不成立：`ApiClient.game` 不抛错，App 的 catch 是死代码，410 时仍在 `App.tsx:61` 抛 `TypeError`。同时，最后一条 AI 推理在终局快照生成之后才写入，导致每局复盘少一条推理；C-157 / C-160 / C-163 的验收证据仍是 Round 1 指出的空真 / 同义反复。

**Blocking Issues（必须修复后才能合并）**

1. **C-171**：释放局 410 仍让 App 崩溃，用户到不了复盘页（AC-13 / F33 AC-4）。
2. **C-176**：终局快照漏最后一条 `AI_THOUGHT`（AC-3 / F31 AC-3）。
3. **C-157**：用量生产接线无回归锁；删掉 `metaLog` 注入全套仍绿（AC-8 / TEST-1）。
4. **C-160（R1）**：AC-10 只锁时间线条数，不锁内容（TEST-1）。
5. **C-163（R1）**：AC-2 / AC-5 / AC-6 断言仍与实现同义反复（TEST-1）。

**Improvement Suggestions（非阻塞）**：C-177 ~ C-180。优先修 C-180 的 `createLlmAgent` 用例与 C-179 的 `toThought` 复用；C-178 的 cached token 展示可与 C-173（seed 展示，未重查）一起做进复盘页头部。

**状态**：`RFCS.md` 中 RFC-014 的 Status 置为 **`Changes requested`**。本轮已关闭的 C-158 / C-159 / C-161 / C-162 / C-166 不再重开；C-164 ~ C-170、C-172 ~ C-175 按指示未重查。

---

## Round 3 -- 2026-11-19

> 评审时间：2026-11-19 · 被评审提交：`123133c fix(rfc-014): 410 回落复盘、终局重建快照与逐条比对（Round 2）` · HEAD `123133c`
> 评审方式：全新上下文的 subagent，只读仓库文件；本会话没有写过 RFC-014 的实现代码。
> 结论：**Reviewed**（无阻塞项；三条非阻塞测试/UX 残余见 §5）

本轮用户点名复核 Round 2 的三个编号项与两个 AC：**C-171**（410 抛错 + App 回落）、**C-176**（终局后重建快照）、**C-157**（agent 把 `metaLog` 传给 `decide`）、**AC-10**（筛选前后逐条文本相等）、**AC-2/5/6**（真实对局快照与 `state` / `GAME_ENDED` 比对）。按指示，Round 2 已关闭的 C-156 / C-158 / C-159 / C-161 / C-162 / C-166 未重查；C-164 / C-165 / C-167 ~ C-170 / C-172 ~ C-175 亦未重查。

### 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `123133c` · 评审开始时工作树 clean。最终一轮（探针全部恢复、临时测试删除后）实跑：

```text
$ pnpm typecheck            → exit 0
$ pnpm lint                 → exit 0
$ pnpm format:check         → All matched files use Prettier code style! → exit 0
$ pnpm build                → client 139 modules / server 65 modules → exit 0
$ pnpm test                 → Test Files 87 passed (87) / Tests 748 passed (748) → exit 0（38.51s）
$ pnpm test:e2e             → 10 passed (12.1s) → exit 0
$ coverage（引擎，meta 门禁） → 行 96.96% / 分支 92.85%（coverage-summary.json）
```

说明：第一次 `pnpm test` 在宿主机休眠期间跑，`tests/meta/lint.test.ts` 的嵌套 e2e / lint 子进程踩到 180s 超时（当时 747/748，失败用例为 meta 门禁而非 RFC-014）；机器唤醒后重跑得到上表的 87/748 全绿，`pnpm test:e2e` 单独重跑 10/10。该次超时不是代码失败，但如实记录。

探针全部从 `/tmp/howl-rfc014-r3/backup/` 的**文件备份**恢复（`cp`，**未使用 `git checkout` / `git restore`**）。6 个源码文件在探针前记录、恢复后逐一核对：

```text
f6d84e00efd1cd33da53c79ee2a890af44df2811b9fe03b52c6d563e857f0654  src/client/api.ts
e28306083c1f7c16eca965fded0d7b4aafe1a26f68233123816d2f8044e39583  src/client/App.tsx
fafadd5a2832a8217145f56e374b7aa46e272aaa572273e83e250f4ea468d3f0  src/client/pages/ReplayPage.tsx
39aea26ee6a2e3d9bb9ad4840f488f422fc5c6170f3d5d66a357abd2e470d6cf  src/server/ai/agent.ts
768d5d43c68136d987e1eea38b5221ee21d6c927a9f00ac91eb7783f491515d7  src/server/store/game-registry.ts
7b1bb7d8a6d2b26e9162b89c96bf97bb102a27715d12c74fc4f25d237edf8b64  src/server/replay/snapshot.ts
```

临时探针测试 `tests/server/replay-probe-r3.test.ts`、`tests/server/result-probe.test.ts`、`tests/client/app-expired-probe-r3.test.tsx`、`tests/client/app-loading-probe-r3.test.tsx` 均已删除；探针结束后 `git status --porcelain` 为空；没有 `git commit`。

### 1. 编号对照

| 你点名 | Round 2 / Round 1 编号 | 本轮结论 |
|---|---|---|
| C-171 410 抛错 + App 回落 | C-171 | **Closed**（M3-A / M3-B 打红；P-R3-2 真实 ApiClient 集成通过） |
| C-176 终局后重建快照 | C-176 | **Closed**（M3-C 打红；P-R3-1 真实 runGame 40/40） |
| C-157 用量接线 | C-157 | **Closed**（M3-D 打红） |
| AC-10 筛选不改时间线 | Round 1 C-160 | **Closed**（M3-E 打红） |
| AC-2 / AC-5 / AC-6 真实比对 | Round 1 C-163 | **Closed（核心字段）**；派生标签与 `GAME_ENDED` 定位仍无回归锁 → C-181 / C-182 非阻塞 |

### 2. 逐项复核

#### 2.1 C-171：`ApiClient.game` 真的抛错，App 真的回落

代码这次改在 `game()` 本身：`src/client/api.ts:45-48` 在 `response.ok === false` 时抛 `读取对局失败：<status>`。`App.refresh` 的 `catch`（`src/client/App.tsx:39-49`）捕获后调用 `client.replay(gameId)`，`snapshot !== null` 时 `setReplay`；渲染层在 `view === null || board === null` 且 `replay !== null` 时直接返回 `<ReplayPage>`（`App.tsx:142-147`）。

官方证据：

- `tests/client/api.test.ts:44-51`：410 假响应 → `client.game('g')` rejects `/410/`。
- `tests/client/spectator.test.tsx:324-362`：fake client 的 `game()` 抛错、`replay()` 返回快照 → 渲染「复盘」标题与推理文本。

反向验证：

- **M3-A** 删掉 `api.ts:45-48` 的 `throw` → `tests/client/api.test.ts` **1 failed / 3 passed**（410 用例红）。
- **M3-B** 删掉 `App.tsx` catch 里的 `client.replay` / `setReplay` → `tests/client/spectator.test.tsx -t C-171` **1 failed / 9 skipped**（只剩「正在载入对局…」）。

正向集成探针 **P-R3-2** 用真实 `ApiClient` + 假 410 响应 + 真实 `App`（只把 `openStream` 换成 noop）：`/api/games/g` 返回 410、`/api/games/g/replay` 返回合法快照，页面出现「复盘」与「释放后仍可读」。这比官方「ApiClient 单测 + fake client App 单测」多走了一层真实接线。

**结论：C-171 闭合。** 残余一个非阻塞 UX：`catch` 设置了 `error`，但当 `replay` 也为 `null`（例如 404 / 500 / 未终局就被释放）时，渲染层仍只走「正在载入对局…」，`error` 不会显示（`App.tsx:142-147`；P-R3-3 复现）。见 C-183。

#### 2.2 C-176：终局后追加的推理进入落盘快照

`GameRegistry.appendEvents` 在 `updated.status === 'finished'` 时用 `this.stateOf(updated)` 与 `updated.events` 重建 `updated.snapshot`（`src/server/store/game-registry.ts:239-254`）。`runGame` 在 `registry.submit` 后追加 `AI_THOUGHT`（`src/server/orchestrator.ts:224-241`），因此「submit 先建快照、thought 后追加」的时序现在会被 `appendEvents` 补上。

官方证据：`tests/server/replay.test.ts:383-409` 直接对 finished 记录追加一条 `AI_THOUGHT`，断言 `updated.snapshot.thoughts` 从 `before` 变为 `before + 1`、最后一条 reason 正确，并读回 `registry.getGame` 的持久化快照。

反向验证：**M3-C** 删掉 `appendEvents` 的重建块 → C-176 用例 **1 failed / 15 skipped**（`thoughts.length` 从 1 变 0）。

正向全链路探针 **P-R3-1** 用真实 `runGame`（seed `20_261_117`，`scriptedAgent` 外层补 `thought`）跑完一局：

```text
{"status":"finished","totalEvents":108,"aiThoughtsInEvents":40,"thoughtsInSnapshot":40,
 "lastEventType":"AI_THOUGHT","lastThoughtSeq":108,"gameEndedSeq":107,
 "lastSnapshotThought":"R-NIGHT_WOLVES","lastEventReason":"R-NIGHT_WOLVES",
 "timelineHasGameEnded":true}
```

事件流 40 条推理、快照 40 条，最后一条 seq 108 在 `GAME_ENDED`（107）之后，且持久化记录里仍是 40 条。Round 2 的 39/40 缺口不再出现。

**结论：C-176 闭合。** 官方用例是 registry 级，本轮的 P-R3-1 补了编排层全链路证据；两者合起来足以锁住。

#### 2.3 C-157：`createLlmAgent` 的生产接线有回归锁

`createLlmAgent` 增加测试缝 `decideFn`（`src/server/ai/agent.ts:72-88`），默认仍走真实 `decide`；无论走哪个，deps 都带 `{ config, metaLog: usageMetaLog as never }`（`:84-87`）。`tests/server/replay.test.ts:411-488` 注入一个 `decideFn`，在 fake decide 里读 `deps.metaLog` 并 `record` 一条 meta，然后断言生产 `usageOf('wired')` 的 `calls === 1`、`inputTokens === 7`。

反向验证：**M3-D** 删掉 `metaLog: usageMetaLog as never` → C-157 用例 **1 failed / 15 skipped**（`calls` 从 1 变 0）。

底层「每次 attempt 都记 meta（含失败/重试）」由 `tests/server/llm/client.test.ts` 的 `metaLog` 用例覆盖（例如 5xx 重试 `attempt` 为 `[1,2]`、超时错误码），本轮全量套件通过；因此这次补的是 Round 2 指出的「sink 有测试、生产接线没测试」那一层，而不是重复测 sink。

**结论：C-157 闭合。** 旧的手工 sink 用例仍在（`replay.test.ts:274-302`），但不再承担生产接线的证据，保留无害。

#### 2.4 AC-10：筛选前后逐条文本完全相等

`tests/client/replay.test.tsx:69-86` 现在把时间线的 `textContent` 数组在选中席位前记录为 `before`，选中 1 号后断言 `timelineItems()` 与 `before` **逐项 deep equal**。这同时锁住条数与内容。

反向验证：**M3-E** 在选中席位时给每条时间线文本追加 `·MUT`（条数不变、内容全变）→ 该用例 **1 failed / 7 skipped**，失败差异逐条列出：

```text
- "第 0 天身份分配完成"
+ "第 0 天身份分配完成·MUT"
...
```

**结论：AC-10 闭合。** 用例没有单独断言 `data-replay-seq`，但文本逐条相等已满足 AC-10 的「数量与内容一致」；seq 属性是渲染细节，不构成缺口。

#### 2.5 AC-2 / AC-5 / AC-6：真实对局快照与 `state` / `GAME_ENDED` 比对

`tests/server/replay.test.ts:490-511` 用真实完成局：

- `registry.stateOf(record)` 逐席比对 `snapshot.seats` 的 `role`、`personaId`（`?? null`）、`alive`；
- 用 `record.events` 里的 `GAME_ENDED.payload` 比对 `snapshot.result` / `snapshot.winCondition`；
- 额外断言 `new Set(snapshot.seats.map(seat => seat.role)).size > 1`，避免「全同一角色」也能通过。

这次不再是比较自己构造的对象，而是与事件流重放出的 `GameState` 比较，方向成立。

反向验证：**M3-F2** 把 `result` 固定为 `'good'`、`winCondition` 固定为 `'MUTATION'` → C-163 用例 **1 failed / 15 skipped**（实际 `wolf` / `all-gods-dead`）。说明 result / winCondition 有牙。

但有两处**派生的展示字段/定位**仍没有回归锁：

- **M3-F1** 只把每席 `roleLabel` 改成 `'狼人'`、`personaLabel` 改成 `'MUTATION'`（保持 `role` / `personaId` 正确）→ `tests/server/replay.test.ts` **16/16 仍绿**。当前实现本身正确（`roleLabel: ROLE_LABELS[seat.role]`、`personaLabel: personaOf(seat.personaId).label`，`snapshot.ts:37-39`），且 `ROLE_LABELS` / `personaOf` 各自有共享测试（`tests/shared/terms.test.ts:60-62`、`tests/engine/personas.test.ts:116-121`）；缺的是「快照确实用了这两张表」的断言。AC-2 / AC-5 的用户可见文本因此没有回归锁 → **C-181（非阻塞）**。
- **M3-F3** 删掉 `buildTimeline` 的 `case 'GAME_ENDED'`（快照仍保留 result / winCondition，事件流不变）→ `tests/server/replay.test.ts` **16/16 仍绿**。AC-6 的「能定位到达成胜负的那条事件」在快照里就是 `timeline` 的 `GAME_ENDED` 条目；当前实现正确（`snapshot.ts:151-158`），但没有断言 `snapshot.timeline` 里存在该 seq → **C-182（非阻塞）**。

**结论：C-163 的核心（角色 / 人格分配 / 存活 / result / winCondition）闭合**；派生标签与 `GAME_ENDED` 时间线定位转 C-181 / C-182，非阻塞。判定为非阻塞的理由：这两处当前行为均正确，且它们依赖的共享表/构造器已有各自测试；这是回归锁缺口，不是用户当下会看到的错误。

### 3. 全部验收标准

> 已关闭项按指示未重查；下表只对 Round 3 复核或本轮证据直接相关的条目重新判定，其余沿用 Round 1/2。

| AC | 本轮结论 | 证据 / 缺口 |
|---|---|---|
| 1 | PASS（沿用 R2，未重查） | 时间线升序、每条能在事件流中找到；C-170 非阻塞未重查 |
| 2 | PASS（数据）/ 非阻塞 C-181 | 真实对局逐席 `role` 与 `state` 比对；`roleLabel` 仍只验非空（M3-F1 绿） |
| 3 | PASS（C-176 闭合） | P-R3-1 事件流 40 条 / 快照 40 条，最后一条在 `GAME_ENDED` 后；M3-C 打红 |
| 4 | PASS（沿用 R1/R2，未重查） | `buildThoughts` 只读 `payload.reason`；`reasoningContent` 不进快照 |
| 5 | PASS（数据）/ 非阻塞 C-181 | `personaId` 逐席与 `state` 比对；`personaLabel` 未与 `personaOf(personaId).label` 比对（M3-F1 绿） |
| 6 | PASS（result/condition）/ 非阻塞 C-182 | `result` / `winCondition` 与 `GAME_ENDED.payload` 精确相等（M3-F2 打红）；`timeline` 中 `GAME_ENDED` 条目的定位未断言（M3-F3 绿） |
| 7 | PASS（沿用 R1，未重查） | `degraded` 与 `DEGRADED` 一一对应 |
| 8 | PASS（C-157 闭合） | 生产 `decide` 注入 `usageMetaLog`；M3-D 打红；底层 attempt 聚合由 client 用例覆盖 |
| 9 | PASS（沿用 R2，未重查） | 3 席 × 3 seq 真实路由与截断投影深度相等 |
| 10 | PASS（本轮闭合） | 逐条 `textContent` deep equal；M3-E 打红 |
| 11 | PASS（沿用 R2，未重查） | 3 席 × 3 seq 真实路由；observer 投影 |
| 12 | PASS（沿用 R1，未重查） | 新 `gameId` + `/play`；C-168 非阻塞未重查 |
| 13 | PASS（C-171 闭合） | 端点 200 / 410 沿用 R2；App 410 → replay 由 M3-A/M3-B 与 P-R3-2 锁住 |
| 14 | PASS（360，沿用 R1） | e2e 360px 无横滚；1024px 仍无独立用例（C-169 非阻塞，未重查） |

### 3.1 产品类型

`PRD.md` 的 **Product Type** 是 **game（主）+ web app（交付形态）**。本轮按 game 的核心循环 / 复盘可读性 / 身份揭示 / 信息边界，以及 web app 的语义、键盘、响应式、真实浏览器检查；平台认证、帧预算与目标硬件、手柄、存档 / 读档与存档版本化、账号与登录、按资源的授权、SEO、离线可用按 PRD 的显式跳过表判为不适用。没有真机与屏幕阅读器证据，本轮不宣称这两项通过。

### 4. 工程维度

#### 4.1 RFC ADHERENCE — **PASS**

- 五个点名项的行为都已由会红的测试/真实探针锁住；C-171 / C-176 还各有一条超出官方用例的全链路正向探针。
- RFC §8.8 的处理描述与实测一致：`game()` 非 2xx 抛错、`appendEvents` 重建快照、`decideFn` 测试缝、时间线逐条文本、真实快照逐席比对，均属实；测试计数 748 与实际一致。
- 残余是 AC-2/5/6 的两个**回归锁**缺口（C-181 / C-182），不是已记录偏离未写。§8.8 没有宣称 `roleLabel` / `personaLabel` 或 `GAME_ENDED` 时间线条目被锁住，因此不构成 DOC-1 虚假记录。

#### 4.2 RULES COMPLIANCE — **PASS（有非阻塞 TEST-1 残余）**

| 规则 | 判定 | 证据 |
|---|---|---|
| **AI-5** | PASS | `buildThoughts` 只读 `payload.reason`；本轮未改推理来源 |
| **API-1** | PASS（沿用 R2） | 服务端 `ReplaySnapshotSchema.parse`；客户端 `safeParse`；C-177 非阻塞未重查 |
| **TEST-1** | **PASS（有残余）** | C-171 / C-176 / C-157 / AC-10 / C-163 核心都有会红测试；C-181 / C-182 是非阻塞的派生字段/定位测试缺口 |
| **TEST-6** | PASS（主路径） | e2e 10/10；复盘主路径仍由脚本 AI 驱动，真实模型推理不是 e2e 目标 |
| **DOC-1** | PASS | §8.8 的声明与本轮实测一致；未发现新的未记录偏离 |
| **SEC-5 / SEC-6** | PASS | `AI_THOUGHT` 仍 `self:<seat>`；`GET /replay` 仅终局后；410 回落不暴露额外数据 |
| **DATA-6 / ARCH-3** | PASS | 快照为值拷贝；`appendEvents` 重建仍走 `replay`，不持有 `GameState` |
| **STYLE-6** | PASS | 本轮改动行数小；无新增超 400 行文件 |

#### 4.3 SECURITY — **PASS**

- `ApiClient.game` 抛错后 App 只读取本会话的 replay 端点；没有把 410 错误体塞进渲染层。
- `appendEvents` 在终局后重建快照，但 `GET /replay` 仍要求 `record.status === 'finished'`，未提前暴露身份/推理。
- 视角端点仍按 `observer: seat` 投影（R2 已锁，未重查）；`AI_THOUGHT` 仍为 `self:<seat>`。
- 未发现新的注入、XSS 或密钥泄漏面；错误信息仍只含状态码。

#### 4.4 PERFORMANCE — **PASS / N/A**

- `appendEvents` 对 finished 记录重建快照会重放一次事件流；生产每局至多一次（最后一条 `AI_THOUGHT`），9 人局规模可忽略。
- `ApiClient.game` 的非 2xx 分支没有新增请求；410 时多一次 `GET /replay`，这是产品路径所需。
- 既有 C-172（终局后每秒轮询、视角重复请求）、C-165（usage Map 不清理）非阻塞，按指示未重查。

#### 4.5 MAINTAINABILITY — **PASS（有非阻塞残余）**

- `decideFn` 测试缝小且可选，生产默认路径不变；`appendEvents` 的重建逻辑有注释与单一职责。
- C-180 的既有测试债（`deciding` 死函数、`void app` 死用例、两处 0=0 空真）仍在 `tests/server/replay.test.ts`，按指示未重查；不影响本轮结论。
- C-181 / C-182 是测试债；C-183 是 App 错误态 UX 缺口。均见 §5。

### 5. 发现汇总

#### 阻塞

**无。** C-157 / C-160 / C-163（核心）/ C-171 / C-176 均已闭合。

#### 非阻塞

| # | AC / 规则 | 发现 | 建议 |
|---|---|---|---|
| **C-181** | AC-2 / AC-5、TEST-1 | 快照 `roleLabel` / `personaLabel` 未与 `ROLE_LABELS` / `personaOf(personaId).label` 比对；M3-F1 只改这两个标签 → `replay.test.ts` **16/16 仍绿**。当前实现正确，但用户可见的身份/人格文本没有回归锁。 | 在 C-163 用例中补 `expect(fromSnapshot?.roleLabel).toBe(ROLE_LABELS[seat.role])` 与 `expect(fromSnapshot?.personaLabel).toBe(seat.personaId === undefined ? null : personaOf(seat.personaId).label)`；补一条真实快照的断言即可。 |
| **C-182** | AC-6、TEST-1 | `snapshot.timeline` 中 `GAME_ENDED` 条目没有被断言；M3-F3 删掉 `buildTimeline` 的 `GAME_ENDED` 分支 → `replay.test.ts` **16/16 仍绿**。当前时间线包含该条（P-R3-1 的 `timelineHasGameEnded:true`），但「定位达成胜负的那条事件」没有回归锁。 | 在 C-163 用例中补 `expect(snapshot.timeline.some((entry) => entry.seq === ended?.seq)).toBe(true)`，可再断言该条 `text` 含 `condition`。 |
| **C-183** | 错误处理 / C-171 残余 | `App.refresh` 的 `catch` 会 `setError`，但当 `replay` 也是 `null`（404 / 500 / 非终局被释放）时，渲染层只返回「正在载入对局…」（`App.tsx:142-147`），`error` 永远不显示；P-R3-3 复现。释放局有快照时不受影响。 | 在 `view === null && replay === null` 分支渲染 `error`（或「对局不存在 / 加载失败」+ 重试），不要永久停在 loading。 |
| **C-177 / C-178 / C-179 / C-180** | API-1 / F31 AC-7 / DOC-1 / TEST-1 | Round 2 已登记的非阻塞项，本轮未重查，状态不变。 | 见 Round 2 §6。 |
| **C-167 ~ C-170、C-172 ~ C-175** | DOC / 测试 / 性能 | Round 1 已登记的非阻塞项，按指示未重查，状态不变。 | 见 Round 1 §5。 |

### 6. 探针记录

所有探针均使用文件备份恢复；没有使用 `git checkout` / `git restore`。

| 探针 | 变更 / 内容 | 结果 |
|---|---|---|
| **M3-A** | `api.ts` 删掉 `if (!response.ok) throw`（410 分支） | `tests/client/api.test.ts` **1 failed / 3 passed** → C-171 的 410 抛错有牙 |
| **M3-B** | `App.tsx` 删掉 catch 里的 `client.replay` / `setReplay` | `spectator.test.tsx -t C-171` **1 failed / 9 skipped** → App 回落有牙 |
| **M3-C** | `game-registry.ts` 删掉 `appendEvents` 的 finished 重建块 | `replay.test.ts -t C-176` **1 failed / 15 skipped** → C-176 有牙 |
| **M3-D** | `agent.ts` 删掉 `metaLog: usageMetaLog as never` | `replay.test.ts -t C-157` **1 failed / 15 skipped** → C-157 接线有牙 |
| **M3-E** | `ReplayPage.tsx` 选中席位时给时间线文本追加 `·MUT` | `tests/client/replay.test.tsx` AC-10 **1 failed / 7 skipped** → AC-10 有牙 |
| **M3-F1** | `snapshot.ts` 只把 `roleLabel='狼人'`、`personaLabel='MUTATION'`（role / personaId 保持正确） | `tests/server/replay.test.ts` **16/16 passed** → C-181 缺口 |
| **M3-F2** | `snapshot.ts` 把 `result='good'`、`winCondition='MUTATION'` | `replay.test.ts -t C-163` **1 failed / 15 skipped** → result / condition 有牙 |
| **M3-F3** | `snapshot.ts` 删掉 `buildTimeline` 的 `GAME_ENDED` 分支 | `tests/server/replay.test.ts` **16/16 passed** → C-182 缺口 |
| **P-R3-1** | 真实 `runGame`（seed `20_261_117`，脚本 AI 外层补 `thought`） | 108 事件 / 40 条 `AI_THOUGHT` / 快照 40 条；最后 seq 108 在 `GAME_ENDED` 107 后；持久化仍 40 条 → C-176 闭合 |
| **P-R3-2** | 真实 `ApiClient` + 410 假响应 + 真实 `App`（`openStream` 替换为 noop） | `/game` 410 → `/replay` 200 → 渲染「复盘」与「释放后仍可读」→ C-171 真实接线通过 |
| **P-R3-3** | `App` + fake client（`game` 抛错、`replay` 返回 null） | 只显示「正在载入对局…」，无 `alert` → C-183 |

### 7. 结论

**Overall Risk Level: Low。**

**Summary**：Round 2 的五个阻塞项这次是真的修好了。C-171 在 `game()` 本身抛错，M3-A / M3-B 分别打红，且 P-R3-2 用真实 `ApiClient` + App 验证了 410 → replay 的完整回落；C-176 由 `appendEvents` 在 finished 记录上重建快照，M3-C 打红，P-R3-1 的全链路 40/40（最后一条在 `GAME_ENDED` 后）覆盖了官方 registry 级用例够不到的部分；C-157 的测试缝让「删掉 `metaLog` 注入」会红；AC-10 的逐条文本相等会被 `·MUT` 打红；AC-2/5/6 的 role / personaId / alive / result / winCondition 已与真实 `state` / `GAME_ENDED` 比对，M3-F2 打红。剩余风险只有三条非阻塞项：派生标签与 `GAME_ENDED` 时间线定位的回归锁缺口（C-181 / C-182），以及无快照失败时 App 永久 loading 的 UX 缺口（C-183）。

**Blocking Issues（必须修复后才能合并）**：无。

**Improvement Suggestions（非阻塞）**：优先补 C-181 / C-182 的两条断言（很小）；C-183 在 `view === null && replay === null` 分支显示错误/重试；C-180 的死代码与 0=0 空真可顺手清理。

**状态**：`RFCS.md` 中 RFC-014 的 Status 置为 **`Reviewed`**。C-156 / C-158 / C-159 / C-161 / C-162 / C-166 等 Round 1/2 已关闭项未重查；C-177 ~ C-180 与 C-167 ~ C-175 的非阻塞状态沿用往轮。

## Round 4 -- 2026-12-17（Spec changed 后的窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-014-r4`，全新上下文；未参与 RFC-014 的实现或此前轮次评审。
> **评审时 HEAD**：`520c3d5`（`docs(review): RFC-012 reviewed after layout and focus finalization`）；评审前、门禁后与探针恢复后 `git status --porcelain` 均为空，无 `git commit`。
> **复核范围**：按 lead 指令只核对 Round 3 之后把 RFC-014 从 `Reviewed` 置为 `Spec changed` 的回放 / 重开 / 投影 delta——CR-016 / RFC-022（警长、警徽、1.5 票、首夜竞选）、RFC-024 遗言、RUL-13 / RUL-15 狼队投票与确认、CR-021 / RFC-026（复盘中文化、降级可解释）、`73fec56` 起的「消息记录 + 底部台词卡」重做、CR-020 后的 `aiMode` 重开要求，以及 27 / 18 / 39 共享契约——是否与 RFC-014 正文、RULES、代码和测试一致。**Round 1–3 已关闭的 C-156 ~ C-183 不重查。**
> **结论**：**Changes requested · Overall Risk Level: Medium。不能恢复 `Reviewed`。** 现行代码 / RULES / 新增的 sheriff、遗言、狼队票型、推理标记与中文化测试基本自洽；但 **RFC-014 正文 §1~§7 / AC / §8.4 仍停在 Round 3 之前的旧规格（C-285）**，**`TEST-STRATEGY.md` 的 RFC-014 小节自 2026-11-20 后未改（C-286）**；UI 重做删掉了 **AC-10 的逐条文本相等锁（C-287）**（M-R4-1 全量仍绿），中文化把 **AC-6 的 `winCondition` ↔ `GAME_ENDED` 对应锁**削弱为「非空」（C-288，M-R4-2 全量仍绿），**已释放局的「再来一局」**在 CR-020 引入 `aiMode` 要求后点了没反应（C-289，P-R4-1），**复盘时间线不读 `countedVotes`**（C-290，P-R4-2）。
> 权威顺序：`PRD.md > FEATURES.md > RULES.md > RFC > 计划`。

### R4.1 门禁实跑（真实）

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `520c3d5`，评审前工作树 clean。以下为本轮实跑：

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → client 157 modules / server 83 modules → exit 0
$ pnpm test         → unit+client 128 files / 1224 tests；meta 7 files / 35 tests → exit 0
$ E2E_PORT=4361 pnpm test:e2e → 23 passed (4.7m) → exit 0
$ pnpm exec tsx -e "…PHASES / ACTION_TYPES / GAME_EVENT_TYPES…" → 27 18 39
```

未跑 coverage / selfplay：本轮只对账回放、重开与投影 delta，不改运行时，沿用既有基线。

### R4.2 对账：Round 3 之后的回放 / 重开 / 投影 delta vs RFC-014 正文

`git diff --numstat 123133c..HEAD -- RFCs/RFC-014-replay-and-restart.md` = **`27 0`**：全部是 `1f9d752` / `5c7dda5` 在 §8 末尾追加的 `8.12 ~ 8.14`、`9.x`、`CHANGE-REQUEST-016`、`CR-021` 一行笔记；**§1 ~ §7 与 §8.4 / §8.5 的 AC 证据表 / 测试数字未动**。`TEST-STRATEGY.md:472-483` 的 RFC-014 小节自 2026-11-20（`5e02bed1`）后未改（`git blame` 全部落在这之前）。

| # | 现行代码 / 测试 | RFC-014 正文现状 | 判定 |
|---|---|---|---|
| 1 | `AI_THOUGHT` 新增可选 `phase` / `decisionAction` / `target` / `detail`（`src/shared/events.ts:286-299`）；`buildThoughts` 用它们派生 `ThoughtEntry.kind`（投票 / 夜间行动 / 发言）与 `chose`（投 N 号 / 弃权 / 从 N 号开始 / 移交…，`src/server/replay/snapshot.ts:380-434`）；`tests/server/replay-thoughts.test.ts` 4 条锁住。 | §2.3 的 `ThoughtEntry`（`:44-52`）仍只有原来的 5 个字段，没有任何新字段或 `kind` / `chose` 派生的规则；§8 的 `9.x` 只有一句摘要，连 `detail` 都没写。 | **正文过期** |
| 2 | `DEGRADED` 新增可选 `reason` / `phase` / `fallbackText`（`events.ts:301-307`）；时间线写「模型超时或调用失败…替代发言：…／按该阶段合法默认动作补齐」（`snapshot.ts:345-359`）；`replay.test.ts:126-145`、`replay-i18n.test.tsx` 有锁。 | §2.2（`:38`）只写「降级轮次在时间线上标注（来自 RFC-010 的 `DEGRADED` 事件）」；没有可选字段契约，也没有可解释文案。 | **正文过期** |
| 3 | `winCondition` 已改成 `conditionLabel(...)` 的中文文案（`snapshot.ts:33`）；`GAME_ENDED` 时间线同样走 `conditionLabel`（`:361`）。`tests/server/replay.test.ts:514-520` 把原来的 `toBe(payload.condition)` 改成「非空 + 不含 `-`」两项弱断言。 | §2.1（`:27`）的注释是「达成瞬间的描述」；§5 AC-6 仍只笼统写「包含 result 与 winCondition」；§8.4 的旧证据表没有同步为本地化后的口径。 | **契约变更只留了一句笔记；锁被削弱（C-288）** |
| 4 | 复盘 UI 自 `73fec56` 起改成「消息记录 + 底部台词卡」，身份 / 视角 / 时间线 / 推理 / 赛后拷问进抽屉（`ReplayPage.tsx:1-360`）；新增 `src/client/replay-labels.ts`；`ReplayPageProps` 新增 `postmortem` / `playerSeat` / `voiceEnabled`；赛后拷问（RFC-023）嵌进复盘主流程。 | §2.4（`:56-60`）仍写「按玩家筛选」的静态叠层；§3（`:66-77`）的文件清单没有 `replay-labels.ts`、没有赛后拷问入口，且列了不存在的 `src/server/routes/replay.ts` 与 `tests/e2e/replay.spec.ts`。 | **正文过期（UI 重做无规格归属）** |
| 5 | 时间线新增 sheriff（13 个 `SHERIFF_*` / `BADGE_*` / `SHERIFF_ORDER_CHOSEN` 分支，`snapshot.ts:216-342`）、遗言（`LAST_WORDS_*`，`:188-214`）、wolf vote（`:83-113`）；`tests/server/sheriff-integration.test.ts:556-575`、`tests/server/last-words.test.ts:201-206`、`tests/server/replay.test.ts:545-591` 有直接断言。 | §2.2 没有新增事件 / 票权口径；§5 的 14 条 AC 没有一条覆盖竞选 / 警长 / 1.5 票 / 遗言 / 狼队票型（CR-016 的全部要求只有 §8 一行）。 | **AC 缺项** |
| 6 | 新增 39 个事件中有 6 个仍不进时间线：`AI_THOUGHT` / `REJECTED` / `VOTE_CAST` / `NIGHT_STARTED` / `WOLF_READY_MARKED` / `WOLF_VOTE_CONFIRMED`（`snapshot.ts` 的 `switch` 无这些 case）；`WOLF_VOTE_CAST` 的 `confirmed:false` 试探票与确认票显示成同一句「N 号投 M 号（狼队）」。 | §2.2 仍说「按 `seq` 排列，每条显示…」、AC-1 仍说「与对局事件流一致」；§8 的 `8.12` 还说「显示每条 `WOLF_VOTE_CAST`」。旧漏项（C-170）不重开，但新事件 / 新 `confirmed` 语义没有在正文口径里交代。 | **旧项不重开；delta 未记（见 C-285）** |
| 7 | 新增 / 更新的测试：`replay-thoughts.test.ts`（4）、`replay-i18n.test.tsx`（3）、`sheriff-integration.test.ts` 的复盘断言、`last-words.test.ts:201-206`、`replay.test.ts:126-145`（DEGRADED 文案）。 | `TEST-STRATEGY.md:472-483` 的 RFC-014 小节仍是 14 条旧计划、`tests/server/replay-perspective.test.ts` / `tests/e2e/replay.spec.ts` 两个不存在的文件，一行 delta / 新测试都没有。 | **TEST-STRATEGY 旧计划（C-286）** |

**现行代码 / RULES / 新测试这一侧对得上的（本轮抽检，不是阻塞）**：

- 27 / 18 / 39 共享契约实测一致；`buildTimeline` 对 sheriff、遗言、狼队票型都有分支，`sheriff-integration.test.ts:556-575` 断言「警长竞选开始 / 当选警长 / 把警徽移交给」且所有非开局条目 `day >= 1`；`last-words.test.ts:201-206` 断言复盘时间线有遗言；`replay.test.ts:545-591` 锁狼队票型与弃权中文化。
- `replay-thoughts.test.ts` 的投票 / 弃权 / 夜间行动 / 旧事件缺 `phase` 回退发言 4 条，`replay-i18n.test.tsx` 的枚举中文化与未知事件兜底、方向词本地化、降级解释 3 条，均在 `pnpm test` 中通过。
- `replay.test.ts:113-145` 的 `DEGRADED` 一一对应与文案、`tests/client/replay-i18n.test.tsx` 的降级 `details` 断言通过。
- 按 lead 指示，Round 1–3 已关闭的 C-156 ~ C-183 不重查；本轮不重开 `roleLabel` / `personaLabel`（C-181）、`GAME_ENDED` 时间线条目（C-182）等旧非阻塞。

### R4.3 反向探针（本轮实跑，全部已恢复）

| 探针 | 注入 | 结果 | 结论 |
|---|---|---|---|
| **M-R4-1** | `src/client/pages/ReplayPage.tsx:324`：选中席位后把 `Timeline` 的每条 `entry.text` 追加 `·MUT`（条数不变、内容全变） | unit+client **128 files / 1224 tests 全绿** | **AC-10 的逐条文本相等锁缺失** → C-287 |
| **M-R4-2** | `src/server/replay/snapshot.ts:33`：`winCondition: conditionLabel(...)` 改成常量 `'胜负条件已定'` | unit+client **128 files / 1224 tests 全绿** | **AC-6 的 `winCondition` ↔ `GAME_ENDED` 对应锁缺失** → C-288 |
| **P-R4-1** | 临时 App 测试（`tests/client/_probe-rfc014-r4-released-restart.test.tsx`）：fake client `game()` 抛 410、`replay()` 返回快照，点「再来一局」，断言 `restart` 被调用 | **1 failed / 1**（`restart` 从未被调用） | **已释放局重开断** → C-289 |
| **P-R4-2** | 直接 `buildTimeline` 一条带 `countedVotes` / `sheriffSeat` 的 `VOTE_REVEALED`（警长 3 个半票、其余 2 个半票，原始票 4:4） | 仅输出 `2 号投 1 号，3 号投 2 号，4 号投 2 号，5 号投 1 号`；不含「1.5 / 折算 / 半票」 | **复盘不读折算票** → C-290 |

探针从 `/tmp/howl-rfc014-r4/backup/` 文件备份恢复（`cp`，**未用 `git checkout` / `git restore`**），三个源码文件 SHA-256 一致；临时探针测试已删除；`git status --porcelain` 空；没有 `git commit`：

```text
ffab06e057c4786691ed86b29961c0e459fbf6908009cf89c4bd3d1d260f277b  src/server/replay/snapshot.ts
18325f00e788fe90dfd5d35bbb2f208b0c910e65dc88b37814d9c675c711e3dd  src/client/pages/ReplayPage.tsx
077ce13487fc8e85200f78de5d0e39254cb9c0553e4a0ab4880ffc730aeebb55  src/client/App.tsx
```

### R4.4 阻塞项（必须修复才能恢复 `Reviewed`）

#### B-R4-1 / C-285（阻塞）· RFC-014 正文 / AC / §8.4 未同步 Round 3 之后的回放 / 重开 / 投影 delta

**证据**：R4.2 表第 1–6 行。要点：

- `git diff --numstat 123133c..HEAD -- RFCs/RFC-014-replay-and-restart.md` = `27 0`，全部是 §8 末尾追加的短笔记；§1 ~ §7、§5 的 14 条 AC、§8.4 的 AC 证据表与 §8.5 的 748 tests / 10 e2e 都停在 Round 3 之前。
- 现行 `AI_THOUGHT` 的 `phase` / `decisionAction` / `target` / `detail` 与 `kind` / `chose` 派生（§2.3）、`DEGRADED` 的 `reason` / `phase` / `fallbackText` 与白话文案（§2.2）、`winCondition` 的 `conditionLabel` 本地化、消息记录 + 底部台词卡 + 抽屉菜单 + 赛后拷问嵌入（§2.4 / §3）、sheriff / 遗言 / 狼队票型等新时间线事件（§2.2 / §5）在正文里都没有契约或 AC；§3 还列着不存在的 `src/server/routes/replay.ts` 与 `tests/e2e/replay.spec.ts`。`Rules` 头（`:5`）仍是 `AI-5, ARCH-3, DATA-1, DATA-3, DATA-6, SEC-5`，没有本轮相关的 `TEST-1` / `DOC-1` / `API-1` / `RUL-13` / `RUL-15` / `RUL-18` / `RUL-19`。
- §8 的 `8.12` 写「会显示每条 `WOLF_VOTE_CAST`」，但 RUL-15 之后 `WOLF_VOTE_CAST.confirmed` 可为 false；现行 `buildTimeline` 的 `WOLF_VOTE_CAST` 分支（`snapshot.ts:83-96`）不读 `confirmed`，且 `WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED` / `NIGHT_STARTED` 没有时间线分支。新语义没有写进口径（旧 C-170 的 `REJECTED` / `VOTE_CAST` 漏项不重开）。

**修法（必须）**：§2.1–§2.5 / §3 / §5 按现行 27 / 18 / 39 与 `src/shared/events.ts` / `src/shared/replay.ts` / `ReplayPage.tsx` 补 delta——至少 `AI_THOUGHT` 可选字段与 `kind`/`chose` 派生、`DEGRADED` 三字段与文案、`conditionLabel`、`WOLF_VOTE_CAST.confirmed` 语义与未进时间线的事件口径、消息记录 + 台词卡的现行 UI、新文件清单与赛后拷问入口；§5 补上 sheriff / 1.5 票 / 遗言 / 狼队票型的 AC（可交叉引用 RFC-022 / 024）；§8.4 / §8.5 的数字更新为实测（128 / 1224 + 7 / 35、23 e2e）或把旧数字标历史。

#### B-R4-2 / C-286（阻塞）· `TEST-STRATEGY.md` 的 RFC-014 小节仍是 2026-11-20 的旧计划

`TEST-STRATEGY.md:472-483`：14 条 AC 的旧表、`tests/server/replay-perspective.test.ts` 与 `tests/e2e/replay.spec.ts` 两个**不存在**的文件；没有 `replay-thoughts.test.ts`、`replay-i18n.test.tsx`、`sheriff-integration.test.ts` 的复盘断言、`last-words.test.ts` 的遗言时间线，也没有大改后的 `ReplayPage` 的 AC-10 / AC-9 现行控件的计划。`git blame` 全部落在 2026-11-20 之前的提交。RFC-022 / 024 / 026 自己小节的测试行不能替代 RFC-014 的回放契约。

**修法（必须）**：与 C-285 同一提交重写该节：按 RFC-014 更新后的 AC 逐条列出实际存在的文件与断言（含本轮新增的 `replay-thoughts` / `replay-i18n`），把 `exists` 指到真实文件，更新汇总行 `TEST-STRATEGY.md:128` 的 14 / 6 / 1 及总数。

#### B-R4-3 / C-287（阻塞）· AC-10 的逐条文本相等回归锁在复盘 UI 重做时被删除

Round 3 的 `tests/client/replay.test.tsx:69-86` 曾在选中席位前后比较时间线 `textContent` 数组（`M3-E` 会红）。`73fec56` 重做后，`tests/client/replay.test.tsx:70-81` 只断言「推理」面板的筛选，`timelineItems()` 与 `before` 的 deep equal 整段被删（`git diff 123133c..HEAD -- tests/client/replay.test.tsx`）。**M-R4-1**：选中席位时把 `Timeline` 的文本追加 `·MUT`，`pnpm exec vitest run --project unit --project client` **128 files / 1224 tests 全绿**。当前行为本身对（筛选只过滤 `thoughts`，时间线读 `snapshot.timeline` 不变，`ReplayPage.tsx:82-88,322-327`），但 AC-10 没有会变红的锁（TEST-1）。

**修法（必须）**：在现行抽屉 UI 下回到「筛选前 / 后打开时间线，按 `data-replay-seq` 记录条目文本并 deep equal」，覆盖条数与内容。

#### B-R4-4 / C-288（阻塞）· AC-6 的 `winCondition` ↔ `GAME_ENDED` 对应锁被中文化改成「非空」

`tests/server/replay.test.ts:514-520` 在 CR-021 中文化时把原来的 `expect(snapshot.winCondition).toBe(payload.condition)` 删掉，只留 `not.toBe('')` 与 `not.toContain('-')`（`void payload;`），`snapshot.winCondition` 现在来自 `conditionLabel(...)`（`snapshot.ts:33`）。**M-R4-2** 把 `winCondition` 固定成 `'胜负条件已定'` → **128 files / 1224 tests 全绿**。也就是任意错误文案都能过 AC-6 的现有证据。

**修法（必须）**：断言 `snapshot.winCondition === conditionLabel(payload.condition)`（并对 `GAME_ENDED` 的 timeline seq 做定位，把旧 C-182 一并收口）。

#### B-R4-5 / C-289（阻塞）· 已释放局的「再来一局」在 CR-020 的 `aiMode` 要求后点了没反应

`src/client/App.tsx:252-263` 的 `restart` 先读 `view?.ai?.mode`，`undefined` 时 `reportError('缺少本局 AI 模式，无法确认再来一局')` 后直接 `return`；而 C-171 的已释放局回落分支是 `view === null`、`replay !== null`（`App.tsx:441-447`），只把 `onRestart={restart}` 传给 `ReplayPage`。这条路径没有任何 `aiMode` 来源（`GET /api/games/:id` 在 `events.length === 0` 时返回 410，只有 `{error,message}`，`routes/games.ts:177-180`）。**P-R4-1**（临时 App 测试：410 的 `game()`、有快照的 `replay()`，点「再来一局」）→ `restart` 回调 **1 failed**（从未被调用）；而且该分支不渲染 `error`，用户看不到任何反馈（C-183 的旧非阻塞在此有叠加）。点击前的 `ReplayPage` 也拿不到 `loadPerspective` / `postmortem` / `restarting`（`App.tsx:445`）。

**修法（必须）**：已释放局也要持有并传递原局的 `aiMode`（例如 `ReplaySnapshot` 带 `aiMode`、或会话 / 最近一次 view 留一份，或让 `ApiClient.restart` 接收调用方保存的 mode），不要依赖 `view`；补 C-171 用例：410 回落后点「再来一局」会调用 `restart(mode)`。这条同时覆盖 AC-12 与 AC-13 的组合路径。

#### B-R4-6 / C-290（阻塞）· 复盘时间线没有读 `countedVotes`，不体现警长 1.5 票

CR-016 要求「复盘要记录警长当选、**票权**、移交原因」，RFC-022 §13.4 更明确「`VOTE_REVEALED` 增加 `countedVotes` / `sheriffSeat` … **复盘全部读折算票**」。现行 `buildTimeline` 的 `VOTE_REVEALED` 分支（`snapshot.ts:175-181`）只读 `votes` 的原始票，`grep countedVotes src/server/replay/snapshot.ts` = 0；`replay.test.ts` 没有任何 `countedVotes` / 1.5 票断言。**P-R4-2** 的带 `countedVotes`（警长 3 个半票、其余 2 个半票，原始 4:4）事件输出只有「2 号投 1 号，…」，没有任何折算票 / 半票 / 1.5。警长 1.5 票改变放逐结果时，读者无法从复盘票型看出结果怎么来。

**修法（必须）**：`VOTE_REVEALED` 分支消费 `countedVotes`（每人 `halfVotes` / 警长 1.5 票 / 原始票保留审计），并补一个「原始 4:4、折算后警长一侧胜」的 `buildTimeline` / `buildReplaySnapshot` 断言；同步 C-285 的 AC。

### R4.5 评审维度（仅本轮窄范围）

| 维度 | Verdict | 说明 |
|---|---|---|
| 1. RFC ADHERENCE | **NEEDS WORK（阻塞）** | 现行代码 / RULES / 新测试对 sheriff / lastWords / wolfVote 等 delta 一致且有断言；但 RFC-014 正文 / AC / §8.4 仍是旧规格（C-285）、TEST-STRATEGY 旧（C-286）、AC-10 与 AC-6 的锁在重做 / 中文化时丢失（C-287 / C-288）、已释放局重开断（C-289）、票权 delta 未落地（C-290）。 |
| 2. RULES COMPLIANCE | **NEEDS WORK（TEST-1 / DOC-1）** | `AI-5`（仍只读 `reason`）、`DATA-6`（快照值拷贝）、`SEC-5`（视角仍走 `project`）、`API-1`（fastify 响应 `ReplaySnapshotSchema.parse`）本轮抽查未发现新违反；阻塞在 `TEST-1`（C-287 / C-288）、`DOC-1`（C-285）与 `RUL-15` 语义的未对账（见 C-285；本轮未重开 C-170 旧漏项）。 |
| 3. SECURITY | **PASS（范围内）** | 复查仍由 `project({observer: seat})` 生成；`/replay/seat` 仍校验 session / finished / 410（`routes/games.ts:233-259`），`AI_THOUGHT` 仍 `self:<seat>`；`eventTypeLabel` 只读事件类型名，不导出新数据。未发现新的越权 / 泄漏面。 |
| 4. PERFORMANCE | **N/A** | 本轮只对账文档 / 测试 / 重开路径，无新的运行时性能路径（既有 C-172 未重查）。 |
| 5. MAINTAINABILITY | **NEEDS WORK（阻塞）** | 文档与测试计划旧（C-285 / C-286），两条回归锁丢（C-287 / C-288），重开回归（C-289）与票权缺项（C-290）；新测试 `replay-thoughts` / `replay-i18n` 本身可读。 |

**显式跳过**：PRD Product Type 为 **game（主）+ web app（交付形态）**；本轮无新增认证 / 网络 / 存储 / 性能路径，e2e 已跑（23 passed），未跑 selfplay / coverage；无障碍与响应式沿用既有 e2e 结果（AC-14 的 1024px 旧缺口 C-169 不重查）。

### R4.6 非阻塞（留档）

- **N-R4-1 · 新事件的时间线口径**：`snapshot.ts` 缺 `NIGHT_STARTED` / `WOLF_READY_MARKED` / `WOLF_VOTE_CONFIRMED` 的 case；`WOLF_VOTE_CAST` 不读 `confirmed: false`，试探票与确认票同文（`snapshot.ts:83-96`）。建议在 C-285 的契约同步里明确哪些事件聚合 / 省略，至少把「确认票」和「试探票」区分开，或在 §8.12 说明只显示最终票型。
- **N-R4-2 · 降级 `details` 的硬编码文案**：`Timeline.tsx:32-40` 永远说「系统用一句短话补位」，但 `snapshot.ts:352-356` 已区分「合法默认动作补齐」；票 / 行动类降级时两处文案互相矛盾。建议传入 `DEGRADED` 的 `reason` / `fallbackText` 渲染。
- **N-R4-3 · 旧非阻塞沿用**：C-177 ~ C-183 与 C-167 ~ C-175 的既有非阻塞未重查、不改变状态；Round 1–3 已关闭的 C-156 ~ C-166 / C-171 / C-176 保持 Closed。

### R4.7 最终判断

- **Overall Risk Level: Medium**
- **Summary**：Round 3 之后的 sheriff / 遗言 / 狼队票型 / 推理标记 / 中文化与降级可解释的代码和新增测试基本自洽，探针确认代码侧没有新的越权面；但 RFC-014 自己仍是旧规格（C-285）、`TEST-STRATEGY` 的 RFC-014 小节仍是 2026-11-20 的旧计划（C-286），复盘 UI 重做删掉 AC-10 的逐条锁（C-287）与 AC-6 的 `winCondition` 锁（C-288），CR-020 的 `aiMode` 改动让已释放局的「再来一局」断了（C-289），而 CR-016 的票权 delta 在复盘时间线里完全没有读 `countedVotes`（C-290）。**不能恢复 `Reviewed`。**
- **Blocking Issues**：C-285（RFC-014 正文 / AC / §8.4 未同步）、C-286（TEST-STRATEGY 旧计划）、C-287（AC-10 锁被删）、C-288（AC-6 的 winCondition 锁被削弱）、C-289（已释放局重开断）、C-290（复盘不读 countedVotes）。
- **Improvement Suggestions**：N-R4-1 / N-R4-2；随 C-285 把 §8.4 / §8.5 的旧测试数字 / 旧文件清单标历史。
- **本次评审对仓库的改动**：仅追加本 Round 4 到本文件，更新 `RFCS.md`（RFC-014 Status → `Changes requested`、新增 §8.128 / C-285 ~ C-290 与变更历史 v2.247）；未改 `src/` / `tests/` / `RULES.md` / `TEST-STRATEGY.md` / RFC-014 正文；探针已恢复（SHA-256 一致），工作树仅剩这两个评审文档改动；没有 `git commit`。

## Round 5 -- 2026-12-17（Round 4 阻塞修复的窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-014-r5`，全新上下文；未参与 RFC-014 的实现或此前轮次评审。
> **评审时 HEAD**：`9d51cd8`（`fix(rfc-014): close Round 4 narrow review blockers`）；评审前、门禁后与探针恢复后 `git status --porcelain` 均为空；无 `git commit`。
> **复核范围**：按 lead 指令只逐条复核 Round 4 的 **C-285 ~ C-290** 在 `9d51cd8` 是否闭合、是否引入回归：正文 / 测试计划、AC-10 时间线文本锁、AC-6 `winCondition` 精确锁、已释放局重开、`countedVotes` 折算票。**Round 1–3 已关闭旧项（C-156 ~ C-183）与 Round 4 已记录非阻塞不重查。**
> **结论**：**C-285 ~ C-290 全部 Closed，0 条阻塞 → RFC-014 Status = `Reviewed` · Overall Risk Level: Low。**

### R5.1 门禁实跑（真实）

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `9d51cd8`，工作树 clean。

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test         → unit+client 128 files / 1230 tests；meta 7 files / 35 tests → exit 0
$ E2E_PORT=4372 pnpm test:e2e → 23 passed (4.8m) → exit 0
$ 共享契约实跑 → 27 phases / 18 actions / 39 events
```

e2e 在全部探针恢复之后重新跑（`E2E_PORT=4372`）。本轮未跑 coverage / selfplay（只复核修复与回归，不涉阈值 / 生成器改动）。

### R5.2 C-285 ~ C-290 逐条复核

| # | 复核证据 | 结论 |
|---|---|---|
| **C-285** | RFC-014 不再只追加 §8 笔记：`Rules` 头 `:5` 补 `API-1` / `TEST-1` / `DOC-1` / `RUL-13` / `RUL-15` / `RUL-18` / `RUL-19`；§2.1 `:19` 写 `winCondition = conditionLabel(...)` 与 `aiMode` / `playerSeat`；§2.2 `:45` 写 `countedVotes` / `sheriffSeat`、狼队 `confirmed` 与 `WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED` / 降级 / 警长遗言口径；§2.3 `:58` 写 `kind` / `chose` 派生；§2.4 `:79` 写现行消息记录 + 台词卡 + 抽屉 + 赛后拷问；§2.5 `:89` 写已释放局取 `snapshot.aiMode`；§5 扩为 **19 条 AC**（AC-6 `:134`、AC-10 `:138`、AC-16 `:144`）；§8.4 `:197` 重写为 19 行证据表；§8.5 `:221` 把旧数字标历史并指 §8.15 `:301`；§3 `:95` 改为真实文件（`src/server/routes/games.ts` 等引用文件均存在，删掉不存在的 `replay.ts` / `replay.spec.ts`）。 | **Closed** |
| **C-286** | `TEST-STRATEGY.md:472-494` 的 RFC-014 小节已按 19 条 AC 重写为 19 行；`:128` 总览行 `19 \| 19 \| 1`；逐表重算 25 个 RFC 得 349 / 271 / 6，与 `:140` 合计一致；段落中 10 个测试文件路径全部存在（旧的两个不存在文件已删），补了 `replay-thoughts` / `replay-i18n` / `sheriff-integration` / `last-words` / `spectator` / `postmortem` / `replay.test.ts` 的现行断言计划。 | **Closed** |
| **C-287** | `tests/client/replay.test.tsx:83-109` 在现行抽屉 UI 下：选中席位前后各开「时间线」，按 `data-replay-seq` 记录条数与 `textContent`，`expect(after).toEqual(before)`（先前断言 seq 为 `['1','2','3']`）。**M-R5-1** 只在 `selected !== null` 时给 `ReplayPage.tsx:324` 的 Timeline 每条文本追加 `·MUT` → `tests/client/replay.test.tsx` **1 failed / 11 passed**（`after` 每条多 `·MUT`）；恢复后 12 passed、SHA-256 一致。 | **Closed** |
| **C-288** | `tests/server/replay.test.ts:533-535`：`snapshot.winCondition === conditionLabel(payload.condition)`，并断言同 seq 的 `GAME_ENDED` 条目文案 `对局结束：${expectedCondition}`（顺带覆盖旧 C-182）。**M-R5-2** 把 `snapshot.ts:43` 的 `winCondition` 固定为 `'胜负条件已定'` → `tests/server/replay.test.ts` **1 failed / 22 passed**（expected 狼人全部出局 / received 胜负条件已定）；恢复后 23 passed、SHA-256 一致。 | **Closed** |
| **C-289** | `ReplaySnapshot` 新增可选 `aiMode` / `playerSeat`（`src/shared/replay.ts:42-44`、`replay-schema.ts:29-30`）；`game-registry.ts:246-247,278-279` 在终局 / append 重建时从 `GameRecord` 复制；`App.tsx:258` 的 `restart` 回退 `view?.ai?.mode ?? replay?.aiMode`。410 回落分支（`App.tsx:453-467`）补传 `restarting` / `voiceEnabled` / `postmortem` / `loadPerspective` / `playerSeat` 并渲染 error alert。`tests/client/spectator.test.tsx:341-387`：410 → 复盘 → 点「再来一局」→ `restart('scripted')`；`:389-418`：缺 `aiMode` 显示可见 alert；`tests/server/replay.test.ts:380-381`：`release()` 后 `GET /replay` 仍带 `aiMode` / `playerSeat`（`:527-528` 快照也锁）。**M-R5-3** 删掉 `?? replay?.aiMode` 回退 → `tests/client/spectator.test.tsx` **1 failed / 15 passed**（`restart` 未被调用）；恢复后 16 passed、SHA-256 一致。 | **Closed** |
| **C-290** | `snapshot.ts:206-240` 的 `VOTE_REVEALED` 分支读 `countedVotes` / `sheriffSeat`：逐票 `（1.5 票）` / `（1 票）` 权重 + `折算票（警长 N 号）：… X 票（原始 Y 票）` 合计 + 原始票审计；无字段的旧事件回退原等权文本。`tests/server/replay.test.ts:608-668` 锁住原始 4:4 → 1 号 4.5 : 2 号 4、`3 号投 1 号（1.5 票）`、原始票数与旧事件回退。**M-R5-4** 把 `const counted = payload['countedVotes']` 改为 `undefined` → `tests/server/replay.test.ts` **1 failed / 22 passed**（期望含 `3 号投 1 号（1.5 票）`，实际只有原始票文本）；恢复后 23 passed、SHA-256 一致。 | **Closed** |

**顺带**：N-R4-1 也被本轮修复收口——`WOLF_VOTE_CAST.confirmed` 区分 `·未确认` / `·已确认`，`WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED` 各有条目，`tests/server/replay.test.ts:671-684` 有直接断言。N-R4-2（`Timeline.tsx` 降级 details 文案硬编码）仍在 RFC §8.6 留档，非阻塞；旧非阻塞不改状态。

### R5.3 反向探针（本轮实跑，均已恢复）

| 探针 | 注入 | 结果 | 结论 |
|---|---|---|---|
| **M-R5-1** | `src/client/pages/ReplayPage.tsx:324`：选中席位时给时间线每条文本追加 `·MUT` | `tests/client/replay.test.tsx` **1 failed / 11 passed** | AC-10 文本锁有牙（C-287） |
| **M-R5-2** | `src/server/replay/snapshot.ts:43`：`winCondition` 固定为 `'胜负条件已定'` | `tests/server/replay.test.ts` **1 failed / 22 passed** | AC-6 精确锁有牙（C-288） |
| **M-R5-3** | `src/client/App.tsx:258`：删去 `?? replay?.aiMode` | `tests/client/spectator.test.tsx` **1 failed / 15 passed** | 已释放局重开锁有牙（C-289） |
| **M-R5-4** | `src/server/replay/snapshot.ts:208`：把 `countedVotes` 读值改为 `undefined` | `tests/server/replay.test.ts` **1 failed / 22 passed** | 折算票锁有牙（C-290） |

探针从 `/tmp/howl-rfc014-r5/backup/` 文件备份恢复（`cp`，**未用 `git checkout` / `git restore`**），4 个源码文件 SHA-256 与注入前逐字一致（`src/client/pages/ReplayPage.tsx`、`src/server/replay/snapshot.ts`、`src/client/App.tsx`、`src/server/store/game-registry.ts`）；没有新增临时探针测试文件；`git status --porcelain` 空；没有 `git commit`。

### R5.4 评审维度（仅本轮窄范围）

| 维度 | Verdict | 说明 |
|---|---|---|
| 1. RFC ADHERENCE | **PASS** | C-285 正文 / AC / §8.4 已同步现行实现，C-287 / C-288 / C-289 / C-290 的行为与回归锁经反向探针验证有牙；无新增缺项。 |
| 2. RULES COMPLIANCE | **PASS** | `TEST-1` 的四处锁补回且有牙；`DOC-1` 正文 / 测试计划同步；`API-1` 的 `ReplaySnapshotSchema` 新增字段仍由两端共享；未发现新的违反。 |
| 3. SECURITY | **PASS（范围内）** | 仅新增 `aiMode` / `playerSeat` 两个非敏感标量到既有快照（本局自身信息），`/replay` 仍对 session / finished 校验；没有新的投影 / 私有事件暴露面。 |
| 4. PERFORMANCE | **N/A** | 新增只有两个标量复制与几十行文本拼装，无新的热路径 / I/O。既有 C-172 非阻塞不重查。 |
| 5. MAINTAINABILITY | **PASS** | 文档与代码 / 测试数字对齐（19 AC / 19 行 / 349 / 271 / 1230 tests / 23 e2e）；旧数字已标历史；新增字段可选兼容旧快照。 |

**显式跳过**：PRD Product Type 为 **game（主）+ web app（交付形态）**；本轮只复核 C-285 ~ C-290，未重查 Round 1–3 已关闭的 C-156 ~ C-183 及 Round 4 已记录非阻塞（N-R4-2 等）；未跑 coverage / selfplay；既有 C-169（1024px 复盘 e2e）保留非阻塞。

### R5.5 最终判断

- **Overall Risk Level: Low**
- **Summary**：Round 4 的六条阻塞在 `9d51cd8` 逐条闭合——RFC-014 正文 / AC / §8.4 / §8.5 与 TEST-STRATEGY 已同步（19 AC / 19 行，349 / 271 汇总一致），AC-10 时间线文本锁、AC-6 `winCondition` 精确锁、已释放局 `aiMode` 重开、`countedVotes` 折算票回归锁均由本轮变异探针打红；全量门禁全绿，未发现回归。**RFC-014 可恢复 `Reviewed`。**
- **Blocking Issues**：无。
- **Improvement Suggestions**：无新增；N-R4-2 与既有非阻塞维持原状。
- **本次评审对仓库的改动**：仅追加本 Round 5 到本文件，并更新 `RFCS.md`（RFC-014 Status → `Reviewed`、新增 §8.129 与变更历史 v2.249）；未改 `src/` / `tests/` / `RFCs/` / `TEST-STRATEGY.md`；探针已恢复（SHA-256 一致），工作树仅剩两个评审文档改动；没有 `git commit`。

## Round 6 -- 2026-12-27

**Changes requested · High**。C-497、498 阻塞 AC-7/20。复盘已经能按终局用量计数并限制私密事件。旧关联的证据在读取时仍可能失真，且旧的替代短句会从降级行消失。

本轮与 RFC-010 R23 同人同版，HEAD `c8e370c1bf17632783498bac5fd43f3003b37a00`。独立 D 级[共用实跑](REVIEW-RFC-010.md#第二十三轮共用实跑)、[逐项双向复核与变异](REVIEW-RFC-010.md#第二十三轮双向复核与变异)、[核验与收尾](REVIEW-RFC-010.md#第二十三轮核验与收尾)含范围、命令、环境、原始输出、未验证项、产品类型与不适用项。均为本人实跑，本版引用（仅 C 级）无。 014 写前 Implemented，直接前置 007、008、009、013 均 Reviewed。核查完整交付、CR-032 及 R5 以后变更，R5 已关闭 C-285 至 290，本轮无前次未关闭阻塞。继承的非阻塞建议另列。依据 RFCS §8.158 C-309、D66、F32 和 AC-19，当前界面以选中节点截断，无节点取末条，保持原时间线，§2.4 旧描述不覆盖现行契约。

### 第六轮阻塞及验证

详见[完整旧局复现](REVIEW-RFC-010.md#第二十三轮旧局反例)。P 上在 tests/server/replay-origin.test.ts 的 archive 辅助函数后分别加入 R23L、O，走实际 GET。此处验证历史格式和矛盾输入，未认定正常新对局会写出矛盾快照。两者均违背 §2.6、D68、F31、UI-8。

- **C-497**。R23L 在有效历史原事件 #60 降级、#61 发言时，投影与初建时间线均符合 007 的可信关联。`src/server/replay/normalize.ts:31–44,78–101` 把已核实的倒序历史关联按新格式丢弃。释放前后均标为存疑，`src/client/replay-labels.ts:156–171` 也按方向拒绝。另将已释放快照的第 1 天发言指向第 2 天遗言降级，R23O 仍获 system 和互相引用。建议区分原事件已证实的旧格式与未经验证的前向指针，保存可靠来源，校验双方原日次和阶段。仅对当前节点内可见事件解释来源。
- **C-498**。R23O 的旧归档无 speechSource、degradedSeq 或结构化 degradation。normalize.ts:49、61–63 在无 evidence 时放行“5 号发言：我先过。”且未标疑。有无旧 evidence 都将 #61 整行换为未知提示，原短句无法在对应降级事件查回。建议按历史安全格式保留可读内容、序号和存疑提示，剥离不能作证的字段，勿将原始诊断写回界面。replay-fallback:223 现有标题提到旧快照，实际只验脏结构和伪造标记，漏掉此组合。

### 第六轮逐项验收

T 指 tests/server/replay.test.ts，P1 指同目录 replay-production.test.ts，C 指 tests/client/replay.test.tsx。

| AC | 证据与结果 |
|---|---|
| 1 | 所测通过。T:16 断言每条序号来自原事件、严格升序不重复，T:375、replay-visibility:67 校验 GET 快照，P1:160、178、225、288 验可读事件。未对每种被省略事件独立注入 |
| 2 | 通过。T:16 九席，P1:127–135 逐席等于引擎角色 |
| 3 | 通过。T:176、261、replay-thoughts:20–72、194 核对结构化 reason、投票、弃权、夜间、旧格式回退与损坏关联隔离 |
| 4 | 部分验证。T:42 在事件顶层注入 reasoningContent，仅断言 buildThoughts 的 reason 和无隐藏文本，C:24 验展示。TEST-STRATEGY:531 要求清空 reasoning_content 后整份快照不变，未见两次构建深比较，整份等价 unverified。未发现隐藏推理外露 |
| 5 | 通过。T:16、P1:135 逐席核对 personaId 与标签存在性 |
| 6 | 通过。P1:141–151 精确比较 GAME_ENDED 的 result、conditionLabel、同序号结束文案 |
| 7 | **失败 C-497、498**。T:86、98、replay-fallback:158、223、329 与 M14 验降级序号、默认票和未知原因。旧格式 R23L/O 失去可信署名或短句 |
| 8 | 通过。T:197、304、P1:20、48、replay-usage:32、66、74、replay-summary:26、60、73、93、116 与 M12、15 验重试算两次、最终降级三次、未知用量、缓存、零值、补审和重复读取不多计 |
| 9 | 通过。T:226、335 与 C:170、186 核对截断 project、选席与节点请求。依 C-309，选节点取对应序号 |
| 10 | 通过。C:143 切席前后按 data-replay-seq 比较数量与逐条 textContent |
| 11 | 通过。T:335 的三席三序号与 M13 约束不混入未来事件或无权内容 |
| 12 | 计划路径通过。spectator:300、348 验释放后带原模式重开、缺模式提示，game.spec:127–131 验重开后可见。新局种子及逐事件独立无直接断言，沿用 C-168 的非阻塞缺口 |
| 13 | 当前快照通过。T:164、375、spectator:300、replay-release:119、173 验释放后 GET、模式与本人席位、410 和过时响应不抢局。旧内容失真归 AC-7/20 |
| 14 | 所测通过。game.spec、replay.spec:264、共用实跑 R23V 覆盖 360、1024、1280 的可读范围、横滚与键盘。本轮 1024 为临时样本，C-169 永久用例建议保留 |
| 15 | 所测通过。sheriff-integration:562 检查开始、当选、移交、日次，R23K 对照竞选跳过在复盘有一行 |
| 16 | 通过。P1:225、268 验 1.5 票、原始 4 比 4、折算 4.5 比 4 与旧记录等权 |
| 17 | 通过。last-words:210、R23K #37 验遗言事件与放弃遗言文本 |
| 18 | 通过。P1:178、190、288 区分意向与确认、准备、狼队唱票和中文弃权 |
| 19 | 所测通过。C:24、49、143、242、323、replay-i18n、postmortem、replay.spec 和 postmortem.spec 验谢幕、身份与理由、焦点、中文、唯一拷问面板和问答历史 |
| 20 | **失败 C-497、498**。replay-sources:108–238、replay-origin:46–114、M10、11 验六阶段、同文、过麦、转场和现有存疑分支。旧顺序、旧归档和日次阶段矛盾被 R23L/O 击穿 |
| 21 | 通过。replay-visibility:47–71 分权限对照狼队本人、队友、村民与三个时点。M13、replay-fallback:267 验截止和无拼接，另一会话两路 404，授权整局保留 #2，无内部诊断 |

### 第六轮五维结论

| 维度 | 结论 | 依据及建议 |
|---|---|---|
| RFC 符合度 | FAIL | §2.6、AC-7/20，C-497、498。用同一份旧记录覆盖初建、读取和释放后再读 |
| 规则 | FAIL | normalize.ts:34、49、61，旧记录未按 D68、UI-8 保留可核实事实和存疑提示。坚持 AI-5 只取 reason |
| 安全 | PASS | replay-visibility:47–71 和 M13 约束三席及跨会话。旧短句保留须同时维持 replay-origin:104 的诊断隔离 |
| 性能 | PASS | replay-summary:26、replay-usage:66 未增加模型调用，补写后保留原计数。建议保留线性索引 |
| 可维护性 | NEEDS WORK | 建议对照同一份归档的三种输入。补 T:42 的快照深比较。测试计划 AC-16/18 的实际断言已在 replay-production |

**非阻塞与未验证**。C-168、169 如上，旧 N-R4-2 的默认动作说明由 replay-fallback:158 和 M14 覆盖，新旧格式缺口单列。AC-4 整份等价、AC-12 完整隔离以及 SM-2/M-4 的真实旁观者理解度未作实证，不以自动化替代。

## Round 7 -- 2026-12-27

**Changes requested · High**。直接前置 007、008、009、013 均 Reviewed。C-498 关闭，C-497 仍阻塞旧局读取。按 §8.158 C-309 用选中记录的原序号作节点截止。复核重建、加载、释放、重新开局和浏览器交互。

同批 `f74288fea334fb53790bfb6cb30316a00e2687bd`，同一独立评审者亲跑。环境、两个副本、起止版本、产品类型与不适用项、命令及退出、日志和样本详见 [010 R24 共用实跑](REVIEW-RFC-010.md#第二十四轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十四轮反向验证)和[恢复与收尾](REVIEW-RFC-010.md#第二十四轮恢复与收尾)。按 D 级全部复跑，本版引用（仅 C 级）无。

### 第七轮逐项验收

[原样本与相邻失败](REVIEW-RFC-010.md#第二十四轮旧式凭据)。R23L/O 中原有样本均通过，B1–B5 和 M01–05 撤回保护后命中、还原再过。C-498 关闭。C-497 的直接相邻顺序和冲突日期已修，夹入隐藏故障仍然丢失已核实的关联，依 D68、F19/31、UI-8、C-438 保留本项阻塞。 R24B 在原始投影可核实，经 src/server/replay/normalize.ts:90、164 重算后双向指针消失，src/client/replay-labels.ts:162 对同一合法间隔也标疑。保留已核实关联时仍须挡住跨阶段、重复或真实过麦后的错引。

T、P1 分别指 tests/server/replay.test.ts、replay-production.test.ts，C 指 tests/client/replay.test.tsx。

| AC | 证据与结果 |
|---|---|
| 1 | 所测通过。T:16/375、P1:160/178/225/288、replay-visibility:67 检查原序号、唯一升序、GET 及可读记录。未逐种变异应省略的事件 |
| 2 | 通过。T:16、P1:127–135 将九席身份与终局原值逐一比较 |
| 3 | 通过。T:176/261、replay-thoughts:20–72/194 验结构化 reason、票型、夜间、旧记录和损坏引用 |
| 4 | 通过。T:42、C:24 和新增 replay-origin:218 比较事件顶层和 payload 有无隐藏诊断时的整份 buildReplaySnapshot，补足上轮缺口 |
| 5 | 通过。T:16、P1:135 核对每席 personaId 和标签 |
| 6 | 通过。P1:141–151 将结果、条件与结束行对照 GAME_ENDED |
| 7 | **失败 C-497**。T:86/98、replay-fallback:158/223/329、M21 核对补票、原编号与原因。R24B 读取两次均丢失已核实的旧配对 |
| 8 | 通过。T:197/304、P1:20/48、replay-usage:32/66/74、replay-summary:26/60/73/93/116、M19/20 验重试、降级、未知值、缓存与重复读取不增计数 |
| 9 | 通过。T:226/335、C:170/186 核对按席位与节点重新 project |
| 10 | 通过。C:143 切换席位前后逐条比较记录数量、序号与正文 |
| 11 | 通过。T:335、M16 的三席三节点对照能检出后续记录混入 |
| 12 | 通过。spectator:300/348、game.spec:127–131 检查原模式重开及缺模式提示。P 的 replay-origin 追加 R24J，原局种子 20261117，释放后及释放前各在同一会话 POST /api/games，分别得到种子 2026588882、1012704446，新局 id 不同、模式保留、初始事件全属新局，旧 GET /replay 保持一致。两项通过 |
| 13 | 当前格式通过。T:164/375、spectator:300、replay-release:119/173、R24J 验释放、本人席位、410 和旧响应。旧格式失真计 AC-7/20 |
| 14 | 所测通过。game.spec、replay.spec:264、V 核对 360/1024/1280 视口可读、横滚和键盘。1024 为临时对照 |
| 15 | 所测通过。sheriff-integration:562、R23K 验选举、当选、移交、日次与竞选过麦 |
| 16 | 通过。P1:225/268 比较原票 4 比 4、加权 4.5 比 4 与无权重旧记录 |
| 17 | 通过。last-words:210 和 R23K #37 验遗言及放弃遗言 |
| 18 | 通过。P1:178/190/288 核对狼队意向、确认、准备、唱票与弃权 |
| 19 | 所测通过。C:24/49/143/242/323、replay-i18n、postmortem、replay.spec、postmortem.spec 核对身份、谢幕、理由、焦点、中文与拷问历史。模型输入另见 023 R3 |
| 20 | **失败 C-497**。replay-sources:108–238、replay-origin:46–211、M01–05、R23L/O 通过当前来源、旧顺序、冲突与存疑。R24B 的隐蔽间隔反例仍失败 |
| 21 | 通过。replay-visibility:47–71、replay-fallback:267、M16 核对本人、队友、村民的可见截止，另一会话两路 404，授权整局保留 #2，内部诊断未外露 |

### 第七轮五维结论

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | §2.6、AC-7/20。加入 R24B 的初始、读取、释放三份对照 |
| 规则 | FAIL | UI-8、D68 的可核实记录在读取时被降为存疑。AI-5 的结构化理由已保留 |
| 安全 | PASS | AC-4/21 和 M16 核对整份隔离及会话权限。继续隐藏无权故障 |
| 性能 | PASS | 首屏通过，M19/20 保证重复读取及补审不增加用量 |
| 可维护性 | NEEDS WORK | 保留同一证据的正向、反向、不可见间隔和真正边界样本 |

**非阻塞与未验证**。历史 C-168 的局间隔离本轮有实跑，建议同 C-169 的 1024 视口一起固化。未做 SM-2/M-4 真人旁观理解度测试。

## Round 8 -- 2026-12-27

**Changes requested · High**。C-497 已关闭。已释放快照的原文与结构化发言证据冲突时，读取仍把错误的作者或内容作为本人原话交给复盘，C-503 阻塞。

CR-032，待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。007、008、009、013 均 Reviewed。末轮实施说明引用同批记录，按实际差异核查 normalize、投影标签、证据引用及 037。

本人 D 级同版独立验证。见 010 [共用实跑](REVIEW-RFC-010.md#第二十五轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十五轮反向验证)、[副本收尾](REVIEW-RFC-010.md#第二十五轮收尾)。**本版引用（仅 C 级）无**。下表均据本版断言和另列的探针。

### C-503 归档的原文与发言证据冲突

- **R25B** 在 tests/server/replay-origin.test.ts 的 archive() 真实脚本终局中，#37 为“2 号竞选发言：我上警，请把票给我。”。只改 evidence.seat 为 4，或只把 evidence.text 改成“这句并非该席说过的台词”，原事件清空模拟释放，保留 speechSource=speaker。GET /replay 返回 200，时间线原文仍为 2 号，speechStatus 仍是 speaker，focusOf 分别给出 4 号或替换后的句子。两项同改、将外层正文换成系统代发公告且保留原证据也误认。共 4 败。未改的已释放记录、有原事件时重建各 1 过。postmortemFacts 在四个冲突样本均不引用原话。R25M 的实际界面后果见 [037 R6](REVIEW-RFC-037.md#round-6----2026-12-27)。
- src/server/replay/normalize.ts:130–139 拒绝重复序号、缺来源和故障指针冲突，独立 speaker 行直接返回。建议在有原事件时沿用重建，只有存档时用已知格式核实外层席位、阶段和原文是否与证据相容。矛盾时保留原行、标来源存疑、移除个人证据和动机关联。可对照 src/server/llm/prompts/postmortem-evidence.ts:48–68 的反证。不能只凭文字建立来源，也不能把本人引述“系统代发”误杀。依据 FR-12、D68、F31、UI-8、014 §2.6 与 AC-20。合成损坏档，不代表已观察到线上存档损坏。

以下 T、P1、C 分别指 tests/server/replay.test.ts、tests/server/replay-production.test.ts、tests/client/replay.test.tsx。

### 本轮逐项验收

| AC | 断言与结果 |
|---|---|
| 1 | 所测通过。T:16/375、P1:160/178/225/288、replay-visibility:67 验终局 GET、原序号、升序唯一与可读条目。未对所有省略事件逐类变异。 |
| 2 | 通过。T:16、P1:127–135 逐席比对九个真实角色。 |
| 3 | 通过。T:176/261、replay-thoughts:20–72/194 对比 reason、kind 与动作，含旧值和坏引用。 |
| 4 | 通过。T:42、C:24、replay-origin:230 起比较去掉事件与 payload 诊断前后的整份快照。 |
| 5 | 通过。T:16、P1:135 核对人格编号及标签。 |
| 6 | 通过。P1:141–151 对照 GAME_ENDED 的序号、胜负、条件文案。 |
| 7 | 通过。T:86/98、replay-fallback:158/223/329 与 M21 验原号、默认票和未知说明。R24B 五种顺序/隔断对照及 M01/02、B1/2 关闭 C-497。 |
| 8 | 通过。T:197/304、P1:20/48、replay-usage:32/66/74、replay-summary:26/60/73/93/116，M19/20 验重试及最终次数、缺值、缓存、终局冻结与重读。 |
| 9 | 通过。T:226/335、C:170/186 比较指定节点和席位重新 project 的结果。 |
| 10 | 通过。C:143 核对筛选前后每一条序号和正文相等。 |
| 11 | 通过。T:335、M16 验三席三节点的截止与权限。 |
| 12 | 通过。spectator:300/348、game.spec、R24J。原种子 20261117，释放后及未释放两次 POST /api/games 各得新种子 1011058936、1000457595，模式不变、初始事件仅新局，原复盘仍相等。 |
| 13 | 通过。T:164/375、spectator:300、replay-release:119/173 对照 410、本人席位、模式与快照回落。冲突署名归 AC-20。 |
| 14 | 所测通过。game.spec、replay.spec:265 与 V 检查 360、1024、1280 宽度下内容边界、键盘与横向滚动。 |
| 15 | 所测通过。sheriff-integration:562、P1 与 replay-origin 核对警长流程、竞选、徽章及日期。 |
| 16 | 通过。P1:225/268 核实警长权重、原票 4 比 4、加权 4.5 比 4 和旧记录。 |
| 17 | 通过。last-words:210 检查遗言及放弃记录。 |
| 18 | 通过。P1:178/190/288 对照狼队意向、确认、准备、唱票及弃权。 |
| 19 | 常规通过。C:24/49/143/242/323、replay-i18n、replay.spec、postmortem.spec 验翻牌、身份、中文、单实例、问答历史及焦点。冲突动机见 037。 |
| 20 | **失败 C-503**。replay-sources:108–238、replay-origin:46–225 与 M01–05 守住六阶段、同文、双向降级和旧格式。R25B 的独立 speaker 内容矛盾仍未标疑。 |
| 21 | 通过。replay-visibility:47–71、replay-fallback:267 与 M16 逐席查故障前后、原权限、跨会话 404 与授权复盘保留 #2。 |

### 本轮五维核查

| 维度 | 判定及依据 |
|---|---|
| RFC | FAIL。§2.6、AC-20 需补 R25B 的冲突和重建对照。 |
| RULES | FAIL。UI-8 的来源提示在矛盾档缺失。建议沿用存疑行展示。 |
| 安全 | PASS。games.ts:211 和 replay-visibility 拒越权，AC-4 验隐藏字段不影响输出。C-503 属于事实失真。 |
| 性能 | PASS。replay-usage:66 重建不重复计费，无需再调用模型。 |
| 可维护性 | NEEDS WORK。已有多处对作者有效性的判断，建议用同一组矛盾样本约束服务端、界面和赛后请求。 |

**交接**。修正 C-503 并带同组冲突档回归。未验证真实用户档或跨进程持久化，不据此评价出现频率。

## Round 9 -- 2026-12-27

**Changes requested · High**。C-503 的原文冲突已关闭。已释放旧档在投票后进入遗言、查验后直接终局时损失补位事实（C-505）。本版还会将天亮后不开枪的降级公告记回夜间（C-506），两项均阻塞。

### 第九轮共用实跑

以下证据供 014 R9、023 R5 和 037 R7 共用。三份均由本轮同一独立评审者亲自实跑，**本版引用（仅 C 级）无**。PRD Product Type 为游戏和 Web 应用，按 RULES §1、§3、§7 及 WORKFLOW §6 核查状态机、会话权限、声明来源、键盘、双端、Chrome 和首屏。无原生分发、帧循环、手柄、账号、读档迁移、公开索引或跨端离线交付，相关平台检查 N/A。匿名会话隔离和已释放的历史快照仍在范围内。

- 原仓库 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，基线 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c`，上轮待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`，经 `5f74b5e`、`b7f7538` 到本轮 `122c08de5182c54dce829838898e08a759c432a6`。两段祖先检查、两段 diff --check 均 0。三目标起始 Implemented，原件已跟踪、暂存、未跟踪差异均空。014 的 007、008、009、013 均 Reviewed。前置和原报告最大轮次按 RFCS §2–3 和全文核对。
- `node scripts/review-context.mjs --base <基线> --previous <上轮> --rfc <单号>`。首试同一命令传三次 --rfc 返回用法和 1，改为每份各跑一次均 0。整批 245 个文件，增量 24 个，无删除或改名。核对 §8.223–225、014 R8、023 R4、037 R6、010 R25 及本机 rev-dabb-evidence 原始日志、轮次片段，较早修复追至 rev-f742-evidence。本轮按增量定向探索，整批跨权限、共享协议、提示词、引擎和验证，维持 D 级全量。五个运行时文件为 shared/replay、server/replay/normalize、server/llm/prompts/postmortem-evidence、client/replay-evidence、client/components/ReplayFocus。另核对七个测试文件与实施记录，原有遗言及竞选行样本改为实际前缀，原断言保留。010 本轮仅计时记录，脱敏 meter.jsonl 按局排序取第 ⌈0.95n⌉ 项，23/25 次的完整正文分别 12109.2/27246.6 ms，未达单局 30 次，未签署 010。
- 证据目录 E 为本机 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-122c-evidence`。原件执行 `node scripts/review-sandbox.mjs prepare 2` 成功。独占根 `C:/Users/10713/AppData/Local/Temp/howl-review-4Cdf9y` 下 full（F）和 probe（P）均为同版分离工作树。初始无输出，三方受控清单和字节摘要 `6f9a2ace0d745be45cd64d559fb4261c61e2b4cba18c347c01f90e6c76ed04b7`，索引摘要 `b19c608d319585b992f50e2fb9376907acadadc409556427b4a4b86565104dcf`。两处 `pnpm install --frozen-lockfile --offline` 均 0。Windows、Node 22.24.0、pnpm 10.33.0、Python 3.12.16、ffmpeg/ffprobe 9.0.2、Chrome 159.0.8154.113。HOWL_DIAGNOSTICS=0，模型与语音凭据置空，临时目录分别在各自 node_modules/.tmp-review，缓存和产物分开，E2E 4180/4981，串行验证。
- F 的 commands.txt、skills.log、trace.log、preflight.log、full.log、self.log、ended.log、m7。技能锁 21 份通过，追踪 0 failure(s), 15 warning(s)，主要为功能跨 RFC。按记录的文件过滤运行 `pnpm exec vitest run`，14 文件 166 项。随后 `pnpm verify` 退出 0。pnpm test 156.3 s，客户端 72 文件 728 项、单元 179 文件 2022 项、工程 13 文件 124 项。lint、format:check、三套 tsc、生产 build 各 0，产物扫描及服务健康断言通过。Lines 97.16% (1132/1165)，Branches 90.06% (897/996)。dist sha256 `7d77c8e572b7e3f7747ab3ad3b79ff87cf610b2158dfc64e28623acb6b67f70a`。同产物首屏 3 passed（冷启动 5 次中位数 ≤2 秒），脚本环境重建后 Chrome 164 passed (3.2m)，含语音替身、键盘及双端。保留本轮自动化截图 80 张。另设 HOWL_FAKE_AI=1 跑 `pnpm selfplay --games=10 --seed=42 --out=<F 的临时目录>/self`，退出 0，成 10 / 败 0，42–51 每局恰一条 GAME_ENDED。
- F 全部成功后才在 P 用 `node <E>/run.cjs first nearby rev last`、`node <E>/run.cjs extra`、`node <E>/gate.cjs` 和 `node <E>/run.cjs ui`。命令见 commands.txt、commands-extra.txt，运行器逐项保存子命令退出值。按 plan.json 和 runs.jsonl 逐项读同名 .log。Vitest 用 run + 文件过滤和必要的 -t，Chrome 用 test tests/e2e/replay.spec.ts -g 标题 --workers=1，每轮独立构建。过滤外跳过项不作通过证据。P 的 base 和 after 各 17 文件 133 项均过。gate.log 在 P 分别仅将 014 对 023、014 对 037、023 对 037 改为 Changes requested，`node scripts/task-context.mjs --rfc <下游> --role reviewer` 各为 0→1→0，逐次命中对应直接前置并按摘要还原。
- 本次未调用真实模型或云语音、未读用户对局，不评价真实话术、听感、真实存档发生率或真人复述（SM-2）。仅 Chrome 实测，其他浏览器依 D67 未验。没有做跨进程存储迁移或极端规模压测。

### 第九轮反向验证

P 的运行器先确认 HEAD 与干净状态。合成用例取自 E 的 .fragment 或 plan.json 内插入点。每条产品变异只有一处，保存本次读到的字节，唯一匹配写入，核对改变后的 SHA-256，再恢复并比对。49 次定向执行中含用例准备共 52 次临时写入，逐次恢复一致。下列失败均指子用例退出 1，成功为 0。既有测试的正向和恢复对照为 base/after，旧样本用 before/after 同名组，补充用例分别列出。新发现的 R26X/Y/Z/H 均在产品未变异时失败。

| 探针 | 撤回或改变的保护 | 实际断言与还原 |
|---|---|---|
| B1、R26B、M01 | 去掉 normalize 对独立 speaker 的正文一致性检查 | 原 R25B 6→6→6。日志中 GET 仍返回错误 speaker，客户端二次过滤导致原断言仍绿。R26B 沿用同一组输入直查返回字段，6 过→4 败 2 过→6 过，临时 replay-origin:369–370 收到 speaker 与错误 evidence。永久测试 :19 也因 speaker 取代 uncertain 失败 3 项 |
| B2、M02 | 旧版默认记录 action 一律退回 unknown | R25C 3 过→3 败→3 过。临时 postmortem:843 起重新将 #26 不上警、#42 留警及 #82 弃权写成无补位限定的个人决定。legacy-defaults:126/141/160 三项也失败 |
| B3、M03 | 客户端改回只认字段合法，不比对正文 | R25M 4 过→2 败 2 过→4 过。临时 replay-source:403 起缺存疑标签，重现错误原话、动机和跳转。replay-contradiction:96 错见对照卡，2 败 1 过 |
| B4、R26A | 隐去无投前原话的提示 | R25A 两端正向均过，变异后 1280 的软断言及永久断言均败，硬断言提前结束。另用 R26A-before/undo/after 仅把该检查设为软断言，两端各在 replay-source:243 只读到缺动机，1 过→1 败→1 过。未加探针的 AC-9 前后各 1 过 |
| M04、05 | 忽略旧转场回溯，或放宽共享原话正文比对 | replay-origin:92 旧首夜狼票缺系统说明，1 败。共享检查撤回后 6 败，含服务端 :19、客户端 replay-contradiction:96 和 postmortem:390 的错误归属 |
| M06、07 | 去掉默认操作或放逐补票限定 | 分别 4 败、5 败。legacy-defaults:126/172 收到无系统说明的 #26 和 3 号弃权，其他席位作对照 |
| M08、09 | 投前只看 speech 类型，或忽略当轮投票降级 | 3 败、1 败。replay-contradiction:98 误有入口，replay-source:345 错认个人理由 |
| M10、11 | 席位回放忽略截止，或把对局数据放入 system | 3 败、4 败。replay-visibility:55 出现未来事件，postmortem-input:125 四类消息越界 |
| M12、15、16 | 无表态改送原行，解除同次理由约束，或仅支持直接相邻的旧故障 | 5 败、1 败、2 败。postmortem:348/390 缺无表态事实或借来动机，replay-origin:253 夹一、两条隐藏故障后丢关联 |
| M13、14 | 已填票权不再对照警徽 | R25W 1 过→1 败→1 过，临时 replay-source:387 错误折算仍非 null。现有 client/replay 74 项在同变异下仍绿，保留 C-353 非阻塞追踪 |

### 第九轮转场核验

**C-505，旧档中有明确默认动作外壳却错归发言**。src/server/replay/normalize.ts:30–59、63–87、162–167。priorDefault 仅在降级前一行以“进入”开头时回溯，允许穿过的结算记录遗漏遗言开始和终局。现有 tests/server/legacy-defaults.test.ts:27–43 把本版已校准的 day/phase 直接移到旧格式，replay-origin:44–96 补测部分跨阶段，仍遗漏下列连续事件。

R26X/Y/Z/H 在 tests/server/postmortem.test.ts 末尾先追加 R25C.fragment，再分别追加对应片段并用 -t 选该组。b5a73ba 的 buildTimeline 逐字核对，只改 calendar、evidence 两条导入路径，依赖与编排取本版。用本版引擎产生脚本终局，实际调用 registry.release，确认 events 为空后用旧时间线替换快照进行读取。未运行整套旧程序。R26X 在屠边、真人 1 号跳过、种子 20261117 和 1–9 中按十类阶段逐个注入超时。100 局中 73 局有对应故障，18 局新旧摘要不同（放逐 7、警长 8、查验 2、猎人 1）。这是定向构造，不代表发生率。R26Z 复验以下各链，R26H 用 React 实际渲染 Timeline 并检查节点 entryLabel。

| 触发 | 已核实的结果 |
|---|---|
| 种子 20261117，只让 DAY_VOTE 的 9 号超时 | #81 唱票，#82 放逐，#83 出局，#84 放逐遗言开始，#85 进入遗言，#86 原文明确“9 号投票降级…系统已按该阶段合法默认动作补齐”。旧档归入遗言，动作未知，展开称“无法核实关联原发言”。新格式前后均识别为补票。R26Y 限单次超时，其他 AI 首日投首个非自身合法席位，改为放逐 1 号仍复现。早投的 2 号对照正常 |
| 种子 1，DAY_SHERIFF_VOTE 全部 AI 超时 | #50 警长票型经竞选失败、天亮和出局，#57 首夜遗言开始，#58 进入遗言，#59 末票故障。旧档同样误作遗言存疑，补票只标 3、5、7，漏掉 9 号 |
| 种子 2 和 6，NIGHT_SEER 全部超时 | 分别为 #120 查验→#121 夜间结算→#122 出局→#123 终局→#124 降级，及 #157–161 同序。旧档变成夜间结算、动作未知，误提示无法核实原发言。新格式两条均带系统操作限定 |

按 FR-12、F31、D68、UI-8 与 §2.2/2.6、AC-7，建议仅对能核实日期、连续性、席位、确切旧外壳和阶段顺序的结算链还原。不能跨另一行动、缺号或冲突回借。无法确认时仍须把已知默认事实与未证实的主动性分开，避免在赛后当作本人选择。保留原序号和原票。四类消息见 [023 R5](REVIEW-RFC-023.md#round-5----2026-12-27)。

**C-506，本版天亮后开枪的连带公告回到夜间**。种子 1，除 NIGHT_HUNTER_SHOOT 返回超时外均用 scriptedAgent。9 号首夜死亡，遗言后 #59 猎人没有开枪，#60 进入警长定序，#61 写入降级。src/server/replay/calendar.ts 按实际天亮把 #59 归 DAY_HUNTER_SHOOT。fallback.ts:224–242 在故障发生时已转定序，既非原开枪阶段也非立即入夜，直接沿用内部 NIGHT_HUNTER_SHOOT。R26H 释放前后均渲染“第 1 天”“第 1 夜”，旧格式对照两条均为“第 1 天”。R26Z 新格式的四种赛后消息均无默认限定。依据 UI-8、D68、FR-56、037 AC-1，建议凭本次已核实的 HUNTER_SHOOT 与同次审计边界确定昼夜，覆盖定序等转场，同时保留真正天亮前开枪的夜间日期。

### 第九轮副本收尾

对应 SUBAGENT-REVIEW §3 双副本条件。F 先跑全量，此后未做探针。P 逐条恢复，原件和 F、P 均无受控差异，未应用补丁。只读复查首次受 Git 所有者检查阻止，使用创建副本时身份重新核验，通过，未改全局信任。verify.log 与 prep.txt 的 HEAD、两项摘要、登记一致。逐项核对 ignored 清单、依赖内部联接、测试生成物和两处临时目录。F 有 coverage、dist、node_modules、test-results，P 无 coverage，其他同类。输出摘要 `7b38869f09aeb71e8600e211e5688f9312e0ec88319681132b21681f9a114c60`。cleanup 退出 1，Git 登记已撤但有 Windows 残留。两份绝对路径重新核对，根下各仅真实 node_modules，含该目录共 354 个目录、675 条事前记录的内部 junction、无文件。两份分别移入回收站，核对原位置，finish 退出 0、removed=true，路径和登记均消失，原件同版干净。按双副本规则省去 F 的第二遍全量。额外行为反例仍按失败处理。

### 014 第九轮逐项验收

下列为本版实跑映射。T、P1、C 分别指 tests/server/replay.test.ts、replay-production.test.ts、tests/client/replay.test.tsx。依 §8.158 C-309 处理 AC-9 的历史末条口径。

| AC | 测试与判定 |
|---|---|
| 1 | 通过。T:16/375、P1:160/178/225/288、replay-visibility:67 查终局 GET、原事件序号、升序唯一、唱票聚合及可读行。未对每个省略事件单独变异 |
| 2 | 通过。P1:127 按原局逐席比对 9 人真实角色 |
| 3 | 通过。T:176/261、replay-thoughts:20–72/194 锁定结构化 reason、claim、动作类型与缺值回退 |
| 4 | 通过。T:42、replay-origin:320、C:24 比较去掉诊断字段前后整份快照相等，界面不出现隐藏字段 |
| 5 | 通过。T:16、P1:135 逐席核对人格 ID 和标签 |
| 6 | 通过。P1:141–151 比较 GAME_ENDED、胜方、条件文案和同序号时间线 |
| 7 | **失败 C-505、506**。T:86/98、replay-fallback:158/223/329、replay-origin:26/44 核对原号及说明。R24B 五组、M16 验隐藏故障仍保关联。R26H 遗言和终局前的旧补位说明错误，猎人转场出现错误昼夜 |
| 8 | 通过。T:197/304、P1:20/48、replay-usage:28/74、replay-summary:26/60/73/93/116 核对重试次数、成功恢复、三次降级、缺用量、缓存、重读与终局冻结 |
| 9 | 通过。T:226/335、C:170/186 核对截断 project 及中文名称，选中节点优先，无节点用末条 |
| 10 | 通过。C:143 逐一对照切席前后编号和 textContent |
| 11 | 通过。T:335 核对三席三节点全部视图及截止，M10 |
| 12 | 通过。spectator:300/348、game.spec、R24J。原种子 20261117，释放后与未释放重开分别为 1586932899、1189329165，新局各仅一个初始事件且模式保持，旧快照未变 |
| 13 | 通过。T:164/375、replay-release:119/173 验授权读取、410、本人席位和模式回落。旧动作失真另见 AC-7 |
| 14 | 所测通过。game.spec、replay.spec:265、V 实跑 360、1024、1280 宽度、无横滚及正文可达。C-169 仍建议把临时 1024 断言永久化 |
| 15 | 通过。sheriff-integration:562、P1 和 replay-origin 检查竞选各步、警徽、日期，旧补票归 AC-7 |
| 16 | 通过。P1:225/268 比较原始 4 比 4、加权 4.5 比 4 与旧票回退 |
| 17 | 通过。last-words:210 验首夜与放逐遗言、放弃记录本身 |
| 18 | 通过。P1:178/190/288 验狼票意向、确认、准备、重投及弃权 |
| 19 | 常规通过。C:24/49/143/242/323、replay-i18n、replay.spec、postmortem.spec 检查翻牌、全员身份、中文、单实例、历史和焦点。猎人公告日期另见 C-506 |
| 20 | **C-503 关闭**。replay-sources:101/159/238、replay-origin:9/134/156/206/267/298，R25B、R26B 与 M01/05。六阶段、真实同文和标签、过麦、转场均有对照。#37 只改作者、正文、两项或整行公告，旧档保原行并标疑、无 evidence、无动机，未改档和有原事件重建正常 |
| 21 | 通过。replay-visibility:47–71、M10 检查故障前后、错标公开及 server、三席投影、跨会话 404、授权复盘保留 #2 |

### 014 第九轮五维核查

| 维度 | 判定、发现及建议 |
|---|---|
| RFC | FAIL。AC-7 旧档误把默认票和操作说成无法核实发言。补齐 R26Z 中遗言开始及终局的真实相邻链 |
| RULES | FAIL。UI-8 的天亮后枪权关联日期失真。另有非阻塞 C-507，src/shared/replay.ts:116–139 新增 originalSpeech 运行时判断。依 ARCH-2、C-13/42/57/330，纯函数未自动获得例外。建议保留共享格式常量，或经规则变更统一边界 |
| 安全 | PASS。AC-4、11、21 核实隐藏字段、时点及授权。未见本轮扩大权限 |
| 性能 | PASS。终局重读没有额外模型调用，首屏符合预算。未做异常规模压测 |
| 可维护性 | NEEDS WORK。legacy-defaults:27–43 会沿用已纠正的阶段。建议以旧格式器实际输出固定样本，覆盖自动结算后的延迟审计 |

**交接**。修复 C-505、506，沿同一组事件比对复盘、展开说明与四种赛后输入。未验证项同本轮共用实跑。

## Round 10 -- 2026-12-27

**Changes requested · High**。遗言、查验后终局和猎人未开枪的原反例均已修复。C-505 同根问题仍阻塞 AC-7。警长定序和女巫不用药的旧公告明载系统执行了默认操作，释放后却被解释为无法核实原发言。后者还被归到白天上警。

### 第十轮共用实跑

同一评审者、同一输入，供 014 R10、023 R6、037 R8 共用。**本版引用（仅 C 级）无**。三项起始均为 Implemented，014 的直接前置 007、008、009、013 均 Reviewed。全新上下文，按 PRD Product Type 游戏及 Web 应用查状态机、投影、匿名会话、键盘、响应式、首屏和 Chrome。原生认证、帧预算、手柄、中途存档格式、账号、SEO、离线和多端同步 N/A，理由见 RULES §1。终局旧档与跨会话拒绝在范围内。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，基线 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c`，上轮 `122c08de5182c54dce829838898e08a759c432a6`，经 `37e0aa9c47bdd129e24d808848fe8d9a02ee2574` 到本轮 `dc7bd5a17a97858d1d874f9404e3cbf5f983c606`。三段至 HEAD 的祖先和 diff --check 均 0。分支、索引、受控与未跟踪状态核对无差异。review-context.mjs 同传三个 --rfc 返回用法和 1，按 `node scripts/review-context.mjs --base <基线> --previous <上轮> --rfc <单号>` 分跑 014、023、037 各 0。
- 整批 247 文件，增量 10 文件无删改名，含上轮评审。对照三份实施记录，产品差异仅 `src/server/replay/normalize.ts`，新增 `tests/server/legacy-last-ballot.test.ts`、`replay-legacy-turn.test.ts`，既有断言未删改。按 RFCS §8.223–226、014 R9、023 R5、037 R7 和本机 rev-122c-evidence 的 runs、before-X、R26Z/H 与计划核回增量边界。整批涉及隐私、结算、共享协议及跨模块验证，**D 级独立全量**。增量人工核查覆盖全部未关闭项、同源近邻和原始描述。C-309 沿用 §8.158，C-337 历史 48 局探索见 037 R7。
- 本地证据 E 为 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-dc7b-evidence`。原件运行 `node scripts/review-sandbox.mjs prepare 2`，首次沙箱写 .git 锁 EPERM，改以有权限身份执行成功。独占根 `C:/Users/10713/AppData/Local/Temp/howl-review-dltr46`，以下 F 为 full，P 为 probe，初始均无产物。prep.txt 记录三处同版、受控文件摘要 `50ce3aa245e75ded69212edd323d18fe42748414e1f3999fdd8c43703c4edb98`、索引摘要 `5519e2d9aef17f453f3e0f46f699cdffa44d96e2f867ab0ebc14082b28e7e456`。均 `pnpm install --frozen-lockfile --offline` 退出 0。Windows，Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Python 3.12.16、ffmpeg/ffprobe 9.0.2（aac、libmp3lame）、Chrome 159.0.8154.113。HOWL_DIAGNOSTICS=0，模型和语音凭据置空，临时目录分别在各自 node_modules/.tmp-review，构建、缓存与游戏输出分开，E2E/首屏端口 F 4180/4179、P 4983/4982。串行。
- **亲自实跑 F**。见 E 的 commands.txt、tools-full、skills、trace、preflight、full、self、ended 日志。技能锁 21 份通过。追踪 0 failure(s), 15 warning(s)，14 项功能跨 RFC，另有 F45 延后。先以 `pnpm exec vitest run` 按命令清单过滤 17 文件，177 过。再 `pnpm verify` 退出 0。pnpm test 153.7s，客户端 72 文件 728 过，单元 181 文件 2028 过，工程 13 文件 124 过。lint、format:check、三套 tsc、生产 build 各 0，含产物扫描及启动健康检查。Lines 97.16% (1132/1165)，Branches 90.16% (898/996)。dist SHA-256 `4fe02d12fdf245b9968a9de30a71612992a10f64dc2a5ac27500ad7f61d8e818`。同产物首屏 3 passed，含 5 次冷启动中位数 ≤ 2 秒。脚本构建后 Chrome 164 passed (3.3m)，含桌面、手机及语音回退，无跳过重试。m7 留本轮自动截图 80 张。`HOWL_FAKE_AI=1` 下 `pnpm selfplay --games=10 --seed=42 --out=<F 临时目录>/self` 退出 0，成 10 / 败 0，42–51 每局一次 GAME_ENDED。
- **亲自实跑 P**。F 全部通过后，依 probe-command.txt 执行 E 下 other.cjs other、direct.cjs proof、run.cjs core、gate.cjs、other.cjs nearby，追加 `node <E>/extra.cjs further`。见 tools-probe、各同名 .log 和 runs.jsonl 的逐项 node 参数、退出、命中与还原摘要。四份 JSON 计划为 other、direct、plan、extra，Vitest run 用文件和 -t 过滤，Chrome 用 test tests/e2e/replay.spec.ts -g 标题 --workers=1，过滤外不计通过。V 在 1024×768 和 360×720 跑 AC-7/8/20/21 一项通过。R24B+J 七项、R24P+G+E 十二项通过。gate.log 将 014→023、014→037、023→037 的单个上游暂置 Changes requested，`node scripts/task-context.mjs --rfc <下游> --role reviewer` 各 0→1→0，命中对应直接前置，逐次恢复 RFCS 摘要。
- **未验证**。仅用合成事件、脚本及调用替身，未读真实对局或测真实模型、云端配音、玩家复述 SM-2、软键盘与听感。其他浏览器依 D67 未实测。没有对实际旧档频率、极端规模或线上回复质量作推断。

### 第十轮转场取证

在 P 临时给 tests/server/postmortem.test.ts 追加 E 的 R25C.fragment，再分别追加对应片段。R25C 的 buildTimeline 与 b5a73ba 的 src/server/replay/timeline.ts 逐字核对，仅改两条依赖导入。本版编排及证据生成，旧渲染器生成旧时间线，真实 registry.release 后确认 events 为空再读取。未运行整套旧程序。

**C-505 仍阻塞**。normalize.ts:30–68、72–103、171。旧降级外壳解析已能辨出“操作降级”和“系统已按该阶段合法默认动作补齐”，但 priorDefault 不认定序结果和首夜用药后的竞选开场。丢了前一阶段，legacyFault 将动作置 unknown、来源置 uncertain。shared/degradation.ts:142–144、171–173 将两种情况都解释为“无法核实关联原发言”。这会删掉旧档中明确的默认操作信息。下表只涉及已释放旧格式，有事件及释放后的本版结构化快照正常。

| 复现 | 观察 |
|---|---|
| R27D，屠边，真人 1 号跳过，种子 1，仅首日 DAY_SHERIFF_ORDER 第一次调用超时，其余 scriptedAgent | 4 号当警长，#61 进入定序、#62 警长选择从 5 号开始顺时针、#63 进入轮流发言、#64 操作降级。旧档 entryLabel 为“第 1 天 · 轮流发言”，应为“第 1 天 · 警长定序”。原定序没有被说明为默认执行 |
| R27D，同上只将 NIGHT_WITCH 超时 | 5 号女巫，#15 查验、#16 进入用药、#17 夜间结算、#18 竞选开始、#19 进入上警、#20 操作降级。旧档将“第 1 夜 · 用药”显示为“第 1 天 · 上警”。不能把不用药回借成前一席的查验 |
| R27D 扩展种子 1–9 和 20261117 | 两阶段各十局，20 次都从 action 变 unknown，标签相应错位。临时 :900–901 失败。R26X 比较的是赛后摘要中的系统限定，两种动作原本均未进入摘要，该探针不能发现此退化 |
| R27、R27V，另设首夜全狼弃权，4 号独警定序超时或 5 号女巫超时 | 分别在 #38→40、#15→19 复现。R27V 通过原会话 GET /replay 读取旧档，异会话 404。实际渲染 React Timeline，主文与展开说明都漏“默认动作”且多出“原发言”，临时 :923–924 两例失败。保留原因未知是正确的。R27M 的 24 次请求仍保留真实查验、上警或留警，未把两次默认操作写为主动决定 |

依据 FR-12、F31、UI-5/8、014 §2.2/2.6 和 AC-7，建议分别核对同席警徽及定序结果、同席女巫与连续结算序列。无法证实具体步骤时保留明确的默认操作事实，分开标记原因或阶段不明，勿推断原发言。保留缺号、冲突、跨席、另一项操作和仅有座号的拒配对照。R27 余九组通过，包括三类重投、最后报名与退水、猎人接轮流发言、移交、竞选自曝后入夜和第二夜天亮前开枪。

### 第十轮双向验证与收尾

每条产品变异均在 P 唯一匹配、单处注入并核对 SHA-256，按开始时字节还原。runs.jsonl 记录的 31 次执行含夹具共 34 次写入，全部实际变更且逐次恢复一致。正反对照 before/after 各 18 文件 138 过，before-old/after-old 各 16 过，before-W/after-W 各 1 过，均退出 0。下表中的失败均为子命令退出 1，R27、R27V、R27D 是产品未变异时失败。

| 探针 | 撤回的保护和实测命中 |
|---|---|
| B2、M02 | 旧操作一律退回未知。R25C 三败，临时 :843 起 #26 不上警、#42 留警、#82 弃权重新成个人选择。legacy-defaults:126/141/160 三败。恢复后四类消息均能分开补位 |
| last、last-old | 不再允许穿过两种遗言开场。新增六项中两败，legacy-last-ballot:78 丢 9 号补票，replay-legacy-turn:83 末张警长票阶段错误。R26Y/H/Z 五败七过，9 号末票错误，2 号对照正常。R26Z 四种请求漏 #81 放逐票和 #50 警长票的限定 |
| finish、finish-old | 禁止从终局公告回查。六项中两败，replay-legacy-turn:83。R26H/Z 中种子 2、6 的 #120→124、#157→161 查验被归夜间结算，四败八过 |
| hunter、hunter-old | 去掉 #61 的双阶段校正。六项中一败，replay-legacy-turn:118。R26H/Z 两败十过。种子 1 的 #59 不开枪和 #61 在释放前后分属日夜，旧格式对照正常。恢复后三种读取均为第 1 天，四种请求均有默认限定，C-506 关闭 |
| M05、08 | 撤去原话正文比对、投前只认 speech 类型，分别六败和三败。replay-contradiction:96/98 错见对照或跳转 |
| M06、07 | 移除默认操作或补票说明，分别四败和五败，legacy-defaults:126/172 见无条件的个人行动 |
| M10、11 | 回看不截断、对局数据进入 system，分别三败和四败，replay-visibility:55 包含未来事件，postmortem-input:125 数据越界 |
| M12、15 | 无表态改送原行、动机不再限同一次。postmortem:348/390 分别五败与一败 |
| M13、14 | 已填票权不比警徽。临时 R25W 在 replay-source:387 一败，4 号权重与警徽冲突仍计算。相同变异在既有 client/replay 74 项仍绿，C-353 继续非阻塞 |

R26X 的一百局命中 73，限定差异 0，前后均同。R26Z 五局 × 三种读取 × 四类请求，60/60 都保留限定。last-old、finish-old、hunter-old 每次分别降至 52/60，恢复 60/60。R26H 逐一对照 15 组 UI 与标签，R26Y 另核对两席的 16 份输入。本轮支持关闭 023 的 C-500。

按 SUBAGENT-REVIEW §3 双副本流程。F 先完成全量，此后未作探针。verify.log 核实三处 HEAD、索引、受控字节及登记与 prep 相同，无补丁、未跟踪或受控修改。逐项比对 status-full/probe、trees.json 与生成物，F 有 coverage，双方均有 dist、node_modules、test-results。输出摘要 `3b83bd63761dcd3ca96c48c40e95f82fcccd953f2882e4fc3e4ee439c3dd7dfb`。cleanup 退出 1，Git 登记已撤，Windows 有目录残留。remaining.json、recycled.txt 记录两处各只余真实 node_modules，354 个目录、675 个核对过的内部 junction、零文件。核对绝对路径后分别整体移入回收站并核实原位置。finish 退出 0，removed=true，目录与登记均无，原件和四份评审文件摘要不变。依双副本条款省去第二次全量。额外行为失败仍按阻塞处理。

### 014 第十轮逐项验收

T、P1、C 分别指 tests/server/replay.test.ts、replay-production.test.ts、tests/client/replay.test.tsx。以下除注明失败外均为本轮所测通过。

| AC | 实跑证据与断言 |
|---|---|
| 1 | T:16/375、P1:160/178/225/288、replay-visibility:67 对照原事件序号升序唯一、GET 解析、唱票聚合及逐条展示 |
| 2 | P1:127 与本局状态逐席比较九人角色 |
| 3 | T:176/261、replay-thoughts:20–72/194 比对结构化 reason、claim、kind、chose 与旧字段回退 |
| 4 | T:42、replay-origin:320、C:24 比较移除隐藏字段前后快照相等，页面不暴露诊断 |
| 5 | T:16、P1:135 逐席核对人格 ID、标签 |
| 6 | P1:141–151 核对终局事件与结果、条件、同序号文案 |
| 7 | **失败 C-505**。T:86/98、replay-fallback:158/223/329、replay-origin:26/44、R24B 和新增六项锁定原号、两种遗言、查验终局与枪权。R27D/V 的定序与用药仍丢失默认说明 |
| 8 | T:197/304、P1:20/48、replay-usage:28/74、replay-summary:26/60/73/93/116 核对调用、三类 token、未知用量、连续补位、重试恢复、配音分离及冻结 |
| 9 | T:226/335、C:170/186 对比 project 和中文视角，依 C-309 优先当前节点，无节点末条 |
| 10 | C:143 按原号对齐切席前后全部 textContent |
| 11 | T:335、M10 限三席三截面与当时权限 |
| 12 | spectator:300/348、game.spec、R24J。原种子 20261117，释放与否重开分别为 636410713、521318792。模式保持，各一条本局事件，原局未改 |
| 13 | T:164/375、replay-release:119/173 验已释放复盘、410、本人席和重开模式。旧动作另计 AC-7 |
| 14 | game.spec、replay.spec:265、V 实查 360、1024、1280 宽，无横滚且能读正文。C-169 的 1024 永久用例建议保留 |
| 15 | sheriff-integration:562、P1、R27 核对竞选、警徽和定序原始行。旧档连带公告另计 AC-7 |
| 16 | P1:225/268 对照原始 4 比 4、折算 4.5 比 4、旧票等权 |
| 17 | last-words:210、R26H 核对两种遗言及跳过、开场和转场 |
| 18 | P1:178/190/288、R27 核对狼票意向、确认、准备、弃权、重投 |
| 19 | C:24/49/143/242/323、replay-i18n、replay.spec、postmortem.spec 核对九人谢幕、中文、单一面板、上下文及焦点 |
| 20 | replay-sources:101/159/238、replay-origin:9/134/156/206/267/298、R24B、M05 验六阶段、真实同文与伪标签、过麦、转场、旧档冲突及释放 |
| 21 | replay-visibility:47–71、M10 验故障前三席截断、当时及事后可见性、错误公开、server、异会话 404 和授权复盘保留 #2 |

### 014 第十轮五维核查

| 维度 | 判定与建议 |
|---|---|
| RFC | FAIL。AC-7 仍有两种明确默认操作被解释成发言。按上文加入新旧快照和 GET 对照 |
| RULES | FAIL。UI-5/8 的默认说明、发生时点失真。C-507 仍非阻塞，shared/replay.ts:116–139 的 originalSpeech 运行时判断与 ARCH-2 有差异，建议限制共享常量或另行确认规则 |
| 安全 | PASS。回看截止、授权、异会话、隐藏诊断和赛后用户输入隔离均命中，保留 M10/11 |
| 性能 | PASS。终局读取不追加模型调用，首屏达标。未作极端负载推断 |
| 可维护性 | NEEDS WORK。用 R27D 的旧时间线测试故障本身，覆盖未进入赛后摘要的操作 |

**交接**。先处理 C-505，再验证 023、037。未验证范围见第十轮共用实跑。

## Round 11 -- 2026-12-27

**Changes requested · High**。定序和不带推理记录的用药旧档已通过反向验证。C-505 仍阻塞 AC-7。上一个行动者留下结构化理由时，已释放的旧复盘仍会把女巫的默认操作写成一条无法核实的发言，还会把首夜的用药列到白天上警。

### 第十一轮共用实跑

同一评审者在同一版本亲跑，供 014 R11、023 R7、037 R9 共用。**本版引用（仅 C 级）无**。全新独立上下文，按 PRD Product Type 游戏和 Web 应用、FR-9/12/35/42/56、D66–69、F31–33/58/71、RULES §1/3/5–7 及三份测试计划检查。覆盖匿名会话、投影、状态机、首屏、Chrome、键盘与响应式。无商店上架、实时渲染、手柄、中途存档、账号、公开内容页、离线使用或多端同步，相应检查 N/A。终局归档、不同会话与释放局仍查。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，基线 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c`，上轮 `dc7bd5a17a97858d1d874f9404e3cbf5f983c606`，评审记录 `de94e31ec81874650776885a7d24a9e9bd1f6e3b`，本轮 `a37a463df20d1156efc6214054f07c6c7c15ba09`。前三个提交到 HEAD 的祖先检查、diff --check 均 0，原件索引、受控与未跟踪差异均空。三份均从 Implemented 起评，014 直接前置 007、008、009、013 全部 Reviewed。
- `node scripts/review-context.mjs --base <基线> --previous <上轮> --rfc <单号>` 同传三个编号返回用法、退出 1，单号分别执行均 0。整批 248 文件，含共享契约、隐私、结算和跨模块测试，维持 **D 级独立全量**。增量 10 文件无删除或改名，含上轮记录。对照三份 Implementation Notes、RFCS §8.223–227 与本机 rev-dabb-evidence、rev-122c-evidence、rev-dc7b-evidence 中的旧渲染片段、原始日志、运行清单。唯一产品增量为 `src/server/replay/normalize.ts`，增加 `tests/server/legacy-action-copy.test.ts`，扩充 `tests/server/replay-legacy-turn.test.ts`，既有转场断言仍在。人工增量查 C-505、相关前置、C-353/507、相邻操作和旧版证据，重核全部 AC。
- 本机合成证据 E 在 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-a37a-evidence`。原件运行 `node scripts/review-sandbox.mjs prepare 2` 首次写锁 EPERM，获准后成功。独占根 `C:/Users/10713/AppData/Local/Temp/howl-review-wZHbqw`，F 为 full，P 为 probe，Git 均 detached。prep.txt 记录三处受控文件 SHA-256 `f16564bdac778af43b1d07467d03aa2f6d70f78d250592ad44959c7de2f26e2f`、索引 `2852140ddecbc07b961829f2dd11bee553a06f75c9658f7af08076a4a59613c5`，无已有产物。普通身份首次核对 F 时 Git 拒绝不同属主，未开始安装。用创建副本身份核对后，在两处分别 `pnpm install --frozen-lockfile --offline` 均 0，未改全局配置。
- Windows，Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Python 3.12.16、ffmpeg/ffprobe 9.0.2，aac、libmp3lame 可用，Chrome 159.0.8154.113。tools-full/probe.log 记录依赖锁、包和测试构建配置一致。HOWL_DIAGNOSTICS=0，模型和语音凭据清空。各自 node_modules/.tmp-review、缓存、构建、测试输出和合成局分开，F 4180/4179、P 4913/4912，先 F 后 P。
- **亲自实跑 F**。E 中 commands.txt、install、skills、trace、preflight、full、self、ended 日志。技能锁 21 份一致，追踪 0 failure(s), 15 warning(s)，14 个功能分布多 RFC，另 F45 延后。预检 `pnpm exec vitest run` 按清单的 18 文件 184 过。随后 `pnpm verify` 退出 0，pnpm test 157.0s，客户端 72 文件 728 过、单元 182 文件 2035 过、工程 13 文件 124 过，lint、format:check、三套 tsc、全新生产 build 均 0，含产物扫描与服务健康检查。Lines 97.16% (1132/1165)，Branches 90.16% (898/996)。dist SHA-256 `6d43d99f090757cad3f4917776659c1b10c86a4f77cb0d7aa0ad68009f3f547d`。同一产物首屏 3 passed，含五次冷启中位数 ≤ 2 秒。脚本局重建后 Chrome 164 passed (3.2m)，含语音与回退，无跳过或重试。HOWL_FAKE_AI=1 下 `pnpm selfplay --games=10 --seed=42 --out=<F 临时目录>/self` 退出 0，成 10 / 败 0，种子 42–51 每局各一次 GAME_ENDED。
- **亲自实跑 P**。见 E 的 probe-command.txt、plan.json、edge.json 与 runs.jsonl，node run.cjs entry、edge.cjs edge、run.cjs core、gate.cjs、run.cjs nearby、edge.cjs chrome 依次执行。Vitest run 按文件与 -t 过滤，Chrome test tests/e2e/replay.spec.ts -g 标题 --workers=1。仅计实际执行项。逐项结果见同名日志和下节。未变异的 R28、R29、R32 发现产品错误，区别于故意撤回保护后的断言失败。
- **未验证**。仅合成数据与脚本或请求替身，未取真实对局、真实模型、云配音或线上发生率。未测真人复述 SM-2、软键盘、读屏听感及主观构图。按 D67 其他浏览器未测。010 的单局连续 30 次真实发言 p95 不属于本次签署范围。

### 第十一轮旧档取证

**C-505 仍阻塞**。RFC-014 §2.2 将 AI_THOUGHT 放入 thoughts，时间线按原序号省略该行。旧版 `b5a73ba` 的 orchestrator.ts:677–756 在查验成功、阶段已变成用药后才追加前一席的理由。snapshot.ts、calendar.ts、engine/phases/night.ts 从基线到本版未变。P 在 tests/server/postmortem.test.ts 临时追加 R25C.fragment 与对应组。核对 buildTimeline 为基线 timeline.ts 原文，仅两处导入改用当前测试路径。用本版编排和证据生成，真实 release 后确认 events 为空，用旧渲染结果替代 timeline。未运行整套旧服务。

| 复现与对照 | 结果 |
|---|---|
| R28 seer，屠边种子 1，1 号跳过，脚本仅为成功的 7 号查验附结构化理由，首夜 5 号女巫超时 | #15 查验 9 号，#16 进入用药，#17 为 7 号 AI_THOUGHT，decisionSeq=16。#18 进入夜间结算，#19 竞选开始，#20 进入上警，#21 操作降级明写按合法默认动作补齐。旧档 thoughts 仍有唯一 #17，timeline 由 #16 到 #18。normalize.ts:58 在进入 :60–84 的用药核验前直接返回，:133–148 丢掉原阶段，shared/degradation.ts:142–144、171–173 又提示无法核实关联原发言 |
| R28 全六例 | seer 和为全部成功行动附理由的 all 两败，临时 :932–936。原事件、新格式释放后均为“第 1 夜 · 用药”，旧档经授权 GET 和 React 时间线却成“第 1 天 · 上警”、unknown，主文和详情都丢“默认动作”。无会话 404，授权 200，存档不变。不附理由、查验也超时、警长定序、无故障四项正常 |
| R29，12 个阶段分别注入超时，10 个种子，每个正常行动附理由 | 120 局中 93 局触发，共 316 条补位，临时 :900 报 15 条差异，均为用药。首夜 7 条成白天上警，后续夜 7 条成定序，另 1 条成夜间枪权。前一项理由来自 13 次查验、1 次狼队重投、1 次首轮狼票。种子 8 的第二夜 #180→182 间是 #181 重投理由，#187 错列定序。第三夜 #235→237 间是 #236 狼票理由，#242 同错。种子 5 第二夜 #184 是查验理由，#188 错列枪权。赛后摘要限定差异 0 |
| R30 十二项 | 验正向当选、移交、狼聊，反向撕徽、拿起点当警长、有用药结果、同席重复、真缺号、缺降级索引、错角色、非狼冲突、替代短句。均通过，保留这些拒配 |
| R32 | 从 R28 的授权 GET 取得合成旧档 JSON，在 Chrome 经 410、谢幕、时间线、聚焦“为什么降级？”按 Enter 展开。360×720 与 1280×800 均失败，#21 显示第 1 天，主文与展开说明都含“原发言”并漏“默认动作”。同组无理由 #20 与定序 #95 在两端共四过。见 E/R32.log、R32-360.md、R32-1280.md |

按 FR-12、F31、UI-5/8、014 §2.2/2.6 和 037 §2 核对可证实的默认事实和日期。建议只在旧档进入用药到结算之间核验缺的序号是否由唯一、另一席、符合此前查验或狼票的夜间理由占用。没有相符审计、同席、冲突、跨日或真正缺号仍拒配。勿取 reason 正文作归属依据。旧公告确定是默认操作时，应分开说明原因或阶段缺失，避免将其解释成缺失发言。

### 第十一轮双向验证与收尾

E 的 runs.jsonl 与 audit.log 核对 45 组执行，连同临时测试片段共 51 次写入，均实际改变并逐次按原字节还原、比对 SHA-256。gate.log 的三组另计。before/after 各 19 文件 145 过，before-old/after-old 各 16 过，before-W/after-W 各 1 过，before-27/after-27 各 17 过，退出 0。下表除 M14 外，逐次唯一匹配撤回一处保护，子命令都因所列行为退出 1。E 下各标签 .log 可查过滤项和完整错误。

| 探针 | 注入及实测断言 |
|---|---|
| order、witch、signup | 分别禁止按定序还原、禁止从未用药入口还原、禁止穿过竞选开始。各 2、3、4 败。legacy-action-copy:70/104、replay-legacy-turn:121 的阶段、默认操作或原因说明错误 |
| order-27、witch-27、signup-27 | 原 R27D 的十种子两阶段 20 条，及 R27V 另造无刀、独警等路径的 #40 定序和 #19 用药，正向均保留默认说明。分别撤回时 R27、R27D、R27V 对应阶段每组三败，临时 postmortem:918/974 等，action→unknown，主文和说明重现“原发言”。R27M 请求和其余转场对照保持通过 |
| both、chat、actor、role | 不接受换相后上一席超时、不认狼聊旧标题、放宽警长或女巫身份核对，replay-legacy-turn:169/153/137 各 1、1、1、2 败。前两种丢失默认动作，后两种错认其他席位 |
| B2、M02、M06、M07 | 禁止识别旧默认操作，R25C 临时 :843/845 及 legacy-defaults:126/141/172 各三败。移除赛后操作或补票限定再分别四败、五败。不上警、留警或弃权变成无条件的个人选择 |
| last、finish、hunter | 禁穿遗言开场、不从终局回查、去掉枪权昼夜校正，legacy-last-ballot:78 及 replay-legacy-turn:90/176/198 分别 2、3、1 败 |
| last-old、finish-old、hunter-old | 同样变异运行 R26Y/H/Z，分别 5、4、2 败。末票、终局查验、天亮后未开枪分别使 R26Z 少 8 份系统限定，恢复后 60/60。R26X 的 100 局中 73 局触发，原版及恢复后摘要差异均 0 |
| M05、M08 | 忽略原话正文、投前只认 speech 标签。replay-contradiction:96/98 和 replay-source:250 错见气泡或跳转，分别六败、三败 |
| M10、M11 | 取消回看截断、把事实放进系统指令。replay-visibility:55 三败含未来事件，postmortem-input:125 四败混入个人输入 |
| M12、M15 | 无表态改送正文、动机不再限同一次。postmortem:348/390 分别五败、一败 |
| M13、M14 | 不核对已填票权与警徽，独立 R25W 在 replay-source:387 一败，应拒绝时仍折算。现有 client/replay 74 项仍绿，C-353 保留非阻塞 |

P 其余对照中，R24B+J 七过、R24P+G+E 十二过。V 只把 replay-readability 的桌面宽度改为 1024×768，连同 360×720 跑 AC-7/8/20/21 一过。gate.log 在 P 分别将 014 对 023、014 对 037、023 对 037 的直接上游置 Changes requested，`node scripts/task-context.mjs --rfc <下游> --role reviewer` 均 0→1→0，逐条核对阻断编号和 RFCS.md 的恢复字节。

按 SUBAGENT-REVIEW §3 双副本规则，F 全量后未变异。原件 verify 首次用正斜线参数被拒，改回 prep 的原始 Windows 路径后通过。verify.log 与 prep.txt 三处 HEAD、索引和受控字节一致，未导入补丁，无额外修改。核对 status-full/probe、trees.json，只有各自安装的依赖与本轮缓存、临时数据、dist、test-results 和 F 的 coverage。F 生成 80 张合成截图，P 含两个 R32 失败上下文，后者已另保存在 E。产物摘要 `d910877ccf2fd8e742c009c2edfc0b979a5ca3366f7d08f774c72683dcd3c332`。cleanup 退出 1，Git 已撤两处登记，Windows 仍留目录。remaining.json 核实各处仅余本轮 node_modules，354 个空目录、675 个内部 junction、零文件。再核实真实路径后分别整体送回收站并验证原位置，见 recycled.txt。finish 退出 0，removed=true，原件状态、索引和 HEAD 不变。 符合双副本条件，免恢复后第二次全量。额外反例仍按失败处理。

### 014 第十一轮逐项验收

T、P1、C 分别为 tests/server/replay.test.ts、replay-production.test.ts、tests/client/replay.test.tsx。除 AC-7 外，下表所查范围通过。

| AC | 本版测试与断言 |
|---|---|
| 1 | T:16/375、P1:160/178/225/288、replay-visibility:67 验顺序、唯一、原事件序号、授权解析、聚合票与单行动 |
| 2 | P1:127 和 R31 核九席实际角色和标签 |
| 3 | T:176/261、replay-thoughts:20–72/194 和 R31 逐一比较 85 条结构化 reason、claim，核对 kind、chose 和缺省 |
| 4 | T:42、replay-origin:320、C:24 核对移除隐藏内容后完整快照不变，界面无诊断 |
| 5 | P1:127、R31 验每席人格 ID、personaOf 标签与存活状态 |
| 6 | P1:141–151、C:137 对比终局结果、条件和同号结束行 |
| 7 | **失败 C-505**。T:86/98、replay-fallback:158/223、replay-origin、R27、两份新增或扩充测试及反向验证覆盖常规补位，R28/29/32 仍有上一席留下审计的用药错位 |
| 8 | T:197/304、P1:20/48、replay-usage:28/74、replay-summary:26–116 核对三类 token、失败恢复、连续三次补位、未知用量、配音分离与终局冻结 |
| 9 | T:226/335、C:176/192、replay-i18n 比对 project、中文事件和选席筛选。按 C-309 已选取当前节点，否则末条 |
| 10 | C:149 以 data-replay-seq 逐一比对切换前后数量、文本与次序 |
| 11 | T:335 与 M10 核三席三截面无未来或越权信息 |
| 12 | spectator:300/348、game.spec、R24J。原种子 20261117，释放前新局 1230066410，释放后新局 502349243，均仅一条本局事件、模式保持、旧快照不变 |
| 13 | T:164/375、replay-release:119/173、R31 验释放仍读、410、原席与重开模式。本版 R31 释放后 146 行整份深等，旧格式另见 AC-7 |
| 14 | game.spec、replay.spec:265、V 核 360/1024/1280 的正文与横滚。C-169 保留补永久 1024 回归的建议 |
| 15 | sheriff-integration:562、P1、R27/30 验警长竞选、定序、移交与撕徽 |
| 16 | P1:225/268 对照原始 4 比 4、折算 4.5 比 4、旧票等权 |
| 17 | last-words:210、R26H 比首夜及放逐遗言、跳过、开场与换相 |
| 18 | P1:178/190/288、R27 比较狼票意向、确认、准备、弃权和重投 |
| 19 | C:24/54/149/248/331、replay-i18n、replay.spec、postmortem.spec 验九席谢幕、中文标签、单面板、历史与焦点 |
| 20 | replay-sources:101/159/238、replay-origin:9/134/156/206/267/298、R24B、M05 验六种发言、真实同文、伪标签、过麦、隐藏故障、矛盾旧档与释放 |
| 21 | replay-visibility:8–71、M10 核三种权限标记下三席三截面、私有诊断不外发、授权保留 #2 与跨会话 404 |

### 014 第十一轮五维核查

| 维度 | 结论与建议 |
|---|---|
| RFC | FAIL。§2.2/2.6 与 AC-7 的旧档默认操作仍丢失，按 R28/29 增加正常决定附理由后的用药回归 |
| RULES | FAIL。UI-5/8 的说明与日期失真。C-507 仍非阻塞，shared/replay.ts:116–139 的 originalSpeech 为共享运行时判断，建议按 ARCH-2 缩小至常量或单独明确边界 |
| 安全 | PASS。授权、截止投影、隐藏诊断和模型数据分层均有命中，保留 M10/11 |
| 性能 | PASS。读取未新增模型请求，首屏达标，未推断超长局极限 |
| 可维护性 | NEEDS WORK。测试应同时核对两份按原序号分存的记录，不能只比摘要或用未产生结构化理由的替身 |

**交接**。先处理 C-505，再按前置顺序复核 023 和 037。未验证范围见共用实跑。

## Round 12 -- 2026-12-27

**Changes requested · High**。007、008、009、013 均 Reviewed。C-505 原样本与反向验证已通过，关闭。新阻塞 C-508 发生在可解析但真人席位与服务端记录矛盾的已释放档，导致赛后替真人提问。无正常写入器产生该矛盾的证据。

### 第十二轮共用实跑

014 R12、023 R8、037 R10 共用以下同版亲跑结果。**本版引用（仅 C 级）无**。全新评审上下文，未参与实现。按 PRD Product Type 游戏和 Web 应用、FR-9/12/35/42/56、D66–69、F31–33/58/71、RULES §1/3/5–7，以及 TEST-STRATEGY:524/850/1186 起的计划核查。适用状态机、匿名会话、授权投影、终局、键盘、双端 Chrome 和首屏。无商店上架、手柄、实时渲染预算、成长解锁、公开内容页、账号或跨端存档，相应项目 N/A。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`。整批基线 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c`，上轮 `a37a463df20d1156efc6214054f07c6c7c15ba09`，上轮记录 `54b222d048664c8629201ce11e3660a1039b11f2`，待审 `fae797689f59cba6d537e1e0aa09c96fa5aca5c1`。祖先核对、三个范围 diff --check 均 0。原件已提交，暂存、未暂存、未跟踪均空。三项从 Implemented 起评，直接前置与相应抬头一致。
- 原件执行 `node scripts/review-context.mjs --base <基线> --previous <上轮> --rfc <编号>`，多号同传提示用法退出 1，改为逐号均 0。整批 250 文件涉及权限、结算、共用协议和跨模块改动，按 **D 级独立全量**。增量 11 文件无删除或改名，含四份上轮记录、三份 RFC 备注、新增 legacy-default.ts 和 legacy-gap.test.ts、修改 normalize.ts 与 replay-legacy-turn.test.ts。既有对照仍在，包、锁及构建配置未改。对照三份实施记录、RFCS §8.223–228、rev-122c/dc7b/a37a-evidence 的提交清单和原始反例，人工增量查终局读取、已知未结项与同字段相邻路径，重新映射全部 AC。
- 本机合成证据目录 E 为 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-fae7-evidence`。原件 `node scripts/review-sandbox.mjs prepare 2` 首次写锁 EPERM，授权重试成功。Git detached 双副本根 `C:/Users/10713/AppData/Local/Temp/howl-review-eDNEIe`。F 用 full，P 用 probe。prep.txt 的三处受控字节 SHA-256 为 `5694cf996acda4a4df588bd494b2bd1e204872c1b015a6a450270dc66c644da5`，索引 `56d33907bc8a1adad5826de8e7e6f42387fa919c58f73a38344e5fa73c15db54`，无补丁或初始产物。
- 见 E/fullcommand.txt、install 和 tools 两组日志。两个副本各 `pnpm install --frozen-lockfile --offline` 退出 0，Windows，Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Python 3.12.16、ffmpeg/ffprobe 9.0.2，aac 与 libmp3lame 就绪，Chrome 159.0.8154.113。锁、包、Vite、Vitest、Playwright 配置摘要匹配。HOWL_DIAGNOSTICS=0，模型和语音凭据置空。node_modules/.tmp-review、缓存、生成物、脚本局隔离，F 4180/4179，P 4913/4912，先跑完 F 再在 P 探测。
- **亲自实跑 F**。verify-skills.mjs 的 21 份锁一致，trace-check.mjs . 为 0 failure(s), 15 warning(s)，14 项分属多个 RFC，F45 延后。preflight.log 的 `pnpm exec vitest run tests/server/legacy tests/server/replay tests/server/postmortem tests/client/replay tests/client/postmortem --reporter=verbose` 34 文件 288 过。上述均退出 0。
- E/full.log 的 `pnpm verify` 退出 0。pnpm test 159.0s，客户端 72 文件 728 过、单元 183 文件 2041 过、工程 13 文件 124 过。lint、format:check、三套 tsc、清空重建、产物扫描与启动健康检查均通过。Lines 97.16% (1132/1165)，Branches 90.16% (898/996)。dist SHA-256 `bce35f20f46f59afc30213ec4d01586580a2c2530dc7dc8fab3d9fad7eb09736`。同产物首屏 3 passed，含五次冷启中位数 ≤ 2 秒。脚本重建后 Chrome 164 passed (3.3m)，实际 164 条 ok，含语音与回退，无跳过或重试。HOWL_FAKE_AI=1 下 `pnpm selfplay --games=10 --seed=42 --out=<F 临时目录>/self` 退出 0。self.log 和 ended.log 证实 10 局全成、42–51 每局恰一次 GAME_ENDED。
- **亲自实跑 P**。详见 E/probecommand.txt、latecommand.txt、plan.json、runs.jsonl 和逐标签日志。node run.cjs 的 adjacent、go、late 分组按文件及 -t 选择 Vitest，Chrome 按 tests/e2e/replay.spec.ts -g 标题 --workers=1 筛选。定向过滤外 skipped 均不计。另行 node gate.cjs 检查前置。未变异的冲突样本与故意撤回保护的结果分开。
- **未验证**。仅脚本和请求替身，无付费模型、云语音、真实玩家、真实档案与线上发生率。SM-2 真人复述、读屏体验、实体设备与主观视觉未验证，D67 以外浏览器未实测。010 单局连续 30 次真实发言 p95 不在本次签署范围。

### 第十二轮双向验证

E/audit.log 核对 53 组命令，连同样本加载共 60 次变更，逐次确认唯一替换、文件实际发生变化、还原后 SHA-256 与原件一致。前后 before/after 各 151 过，-W 各 1 过，-27 各 17 过，R34 各 17 过，R28/29/32 分别 6/1/6 过，均为同一过滤条件。下表每次独立撤回一处保护，除 M14 外均因指定行为退出 1。R35–39 是未变异下的额外反例。Chrome 简报只取末行，R32-old 与 R38 失败数按原日志核对。

| 标签 | 探针、目标断言和实际命中 |
|---|---|
| gate、R28-old | 只删除 normalize.ts:60 的 ` && !previousNightReason(snapshot, i, seat)`。legacy-gap:111 和 replay-legacy-turn:214 共四败。重做上一轮 R28，查验附理由和全部附理由两败，临时 postmortem:932–936 旧 #21 又被列为第 1 天上警、动作未知，误报原发言。其余四组正常 |
| R29-old | 同样撤回，12 阶段×10 种子共 120 局，93 局命中 316 条补位。临时 :900 误差 0→15→0，7 条到上警、7 条到定序、1 条到枪权。13 次查验、各一次重投及首轮狼票。四类消息所用摘要的系统限定误差一直为 0 |
| R32-old | 将各次 R28 授权 GET 的实际应答依次用于 Chrome 410→谢幕→时间线→Enter 展开。撤回版本 #21 两端错成第 1 天，主文和详情漏默认动作，两败。无理由 #20 与定序 #95 双端四过。原版与恢复后 360×720 和 1280×800 六项均过 |
| unique、human、seat、night | 分别去除理由唯一、真人排除、查验者角色、夜间动作类型校验。legacy-gap:148/132/148 各一败，replay-legacy-turn:231 三败，错误跨过缺号 |
| thought、more、date | 放宽查验目标、已占用的降级序号、同日检查，R34 临时 legacy-gap:187 各一败，unknown 误变 action |
| wolf、tally、wolf-as-team | 不检查本人末票两败，不查唱票内容一败，将团队刀口代替个人选择一败。R34 同行分别误认未确认、错席、错票与拒绝真实异票 |
| order、witch、signup | 不还原定序、不允许无用药结果、禁止穿过竞选开场。legacy-action-copy:70/104 和 replay-legacy-turn:130/178/214 分别二、六、五败 |
| M02、M06、M07 | 取消旧默认识别、赛后默认操作限定、补票限定。legacy-defaults:126/141/160/172、postmortem-defaults:90、postmortem:348 分别三、四、五败，默认操作误作个人选择 |
| M05、M08 | 取消正文一致、投前只认 speech 标签。replay-contradiction:96/98、replay-source:250 和 postmortem:390，分别六、三败，错误气泡、引用或回查 |
| M10、M11 | 去除席位截止与把对局数据放入系统指令。replay-visibility:55 三败出现未来事件，postmortem-input:125 四败混入原话 |
| M12、M15 | 无表态改为送原文、取消同次决定判断。postmortem:348/390 分别五败、一败 |
| M13、M14 | 放宽已填票权与当时警徽的一致性。M13 在 R25W 临时 replay-source:387 一败，4 号警长被折为一票。M14 既有 74 项仍绿，C-353 保持非阻塞 |

R25C.fragment 的旧 buildTimeline 与 b5a73ba 原文核对，仅改两条导入。calendar、snapshot、engine/phases/night 从基线未变。用本版编排和证据、旧版渲染，真实释放后替换合成快照的时间线，未运行旧版整套服务。R28 三种读法对照查验、全附理由、无理由、双超时、定序和无故障，授权 GET 200、无会话 404，旧 #21 正确归第 1 夜用药。R33 补两种胜利条件各 56 局，轮换真人、前席超时、主动弃权、重投，227+248 条默认动作的时点、席位、种类和摘要限定与未释放记录一致。R30 另核十二项旧定序、未用药、狼聊及拒配，R24B/J 七过。V 只把 replay-readability 桌面尺寸改成 1024×768，连同 360×720 一过。

在 P 另用 E/front.log 分别将 014 对 023、014 对 037、023 对 037 的直接前置置 Changes requested。三组 `node scripts/task-context.mjs --rfc <下游> --role reviewer` 均 0→1→0，拒绝时命中对应编号，每次恢复 RFCS.md 的原 SHA-256。

### 第十二轮席位冲突取证

**C-508 阻塞**。已释放局的 GameRecord 仍然知道真人是谁。其快照允许缺 playerSeat，或在损坏时带有另一位合法席号。src/server/replay/normalize.ts:276–306 解析时只核 gameId。有原事件时按 record.playerSeat 生成引用，事件已清空时只检查可选指针，没有核对已存的两个席位。src/server/routes/games.ts:633、658 均据此读取。

1. **单独一个冲突字段会误发。** E/R37.fragment 在 tests/server/postmortem.test.ts 追加，用实际 finishedGame（种子 20261117、1 号预言家）运行到终局，正常操作由脚本附上合成理由，release 后确认 events 为空。edit=off 三组保留所有投票、证据、动机和原文。只在合成存储中让 snapshot.playerSeat 保持 1、省略或改为 2，record.playerSeat 始终为 1。会话授权 GET 均 200，与独立读取一致，存储前后相同。前两种都能核实 2 号 #55 竞选发言的 #56 理由，四种请求均保留。第三种在客户端 focusOf 和四种消息中同时漏掉该动机。见 R37.log:19/23/27。仅这一字段冲突未凭空生成动机。
2. **点击后果。** E/R38.fragment 追加到 tests/e2e/replay.spec.ts，Chrome 1280×800 用上述三份合成 GET 应答，旧局 410 → 谢幕 → 进入完整复盘 → 有入口时点击开始拷问。拦截 /postmortem，仅回空问题数组，在任何手动提问或结束本轮之前核对实际请求。原值显示轮到 1 号，零请求。缺省无入口，零请求。改为 2 时，页面替真人发出 `{"kind":"questions","seat":1}` 对应的请求，随即显示“轮到 2 号·狼人”。实际记录的是请求的 kind 和 seat 两个字段，见 R38.log:4/17/19/21/34，临时 replay.spec:303 预期空数组却得 `[["questions",1]]`。App.tsx:196–207 在已释放局以快照为准，PostmortemPanel.tsx:128–150 据此自动推进。未向真实模型发送任何消息，未推断实付费用。
3. **附加矛盾才会伪造动机。** R37 的 speech 和 vote 另行构造残缺片段，把一条虚构的真人理由 #102 关联到 1 号 #101 发言或选票。快照为 1 时，客户端和四类请求都拒绝。快照缺省或为 2 时，两类证据各自被当作“本人当时的理由”，共 16 份消息命中。见 R37.log:31–46、临时 postmortem:455–456。客户端 replay-evidence.ts:181–184 与服务端 llm/prompts/postmortem-evidence.ts:104–129 均只排除快照席位。仅有正常旧档缺字段不产生该问题。
4. **夜间同源边界。** R35 复用 legacy-gap 的真人预言家样本。R36 从真实脚本终局的旧渲染时间线出发，在 #20 查验、#21 进入用药之后人工构造一个缺号。连续原档认出默认操作，真缺号拒配，给 #22 填入 1 号真人的矛盾 AI 理由时也拒配。只在后者又缺少或写错快照席位时，#26 主文和展开从存疑变为确定用药。R39 以种子 8 的第二夜重投 #187、第三夜狼票 #242 做类似记录席位组合。legacy-default.ts:7/35 只验证 snapshot.playerSeat，未验证 record.playerSeat。R35/R36/R39 的夜间理由未因此成为下一席的个人动机，R36 的摘要中没有伪造理由。此组不是正常档案的日期回归。
5. **边界与建议。** b5a73ba 的 game-registry 在终局和追加时从原记录复制席位，释放后保留 GameRecord。9d51cd8 已引入快照席位，fbbc3a5 的 decisionRefs 已排除真人。当前 game-registry.ts:133–150、365、413、449–458 和 replay/decisions.ts:143 同样如此。未找到正常写入器制造本例冲突的路径，无用户可自行更改服务端存储的证据。人工损坏是触发条件。按 FR-12/42/56、F31/58/71、UI-8、014 §2.6、023 §3.1、037 §2.1 与评审输入 §4，冲突档明确在审查范围，单字段例已有可观察的错误代问，故列阻塞。建议在读取边界统一以可核实的本局席位判断，冲突时不能据错席启动赛后操作或采信真人理由，无法确认时保留记录并停止相应自动请求。保持旧档缺字段不自行开启入口及正常 AI 原话、票型与可核实动机。

### 第十二轮隔离收尾

E/verify.log 对照 prep.txt，三处 HEAD、索引、受控字节与原输入一致。核查 git status --porcelain --untracked-files=all --ignored 的 status-full/probe.log，各仅本次 node_modules、缓存和临时数据、dist、test-results 及 F 的覆盖产物。F 含 80 份测试截图，P 的 R38 页面上下文另保留在 E。产物摘要 `220cc7d32ed729f7ce7f6a0d7299761a6aeccd93527a3e74f869d1961268c349`。cleanup 返回 1，Git 登记已撤，Windows 目录残留。remaining.json 分别核得只有本轮 node_modules，354 个空目录和 675 个内部 junction，零文件。重核并分别整份送回收站，recycled.txt 验证两个原路径，finish 退出 0、removed=true。原件仍干净。依 SUBAGENT-REVIEW §3 双副本规则，F 全量通过后没有变异，P 逐项恢复，免第二次全量。额外反例按失败记。

### 014 第十二轮逐项验收

以下均核实本次命令及对应测试源。T、P1、C 分别指 tests/server/replay.test.ts、replay-production.test.ts、tests/client/replay.test.tsx。辅助脚本与故障编号见共用证据。

| AC | 行为退化时命中的测试和断言 |
|---|---|
| 1 | T:16/375、P1:160/178/225/288 和 replay-contract:47 核对 GET 解析、原序号单调唯一、唱票聚合以及操作条目 |
| 2 | P1:127 与 R31 比对实际终局状态的九席角色、标签 |
| 3 | T:176/261、replay-thoughts:20/35/50/65 与 R31 逐条核 85 条 reason、claim 及投票、弃权、夜间选择、缺字段回退 |
| 4 | T:42、replay-origin:320、C:24 验去除隐藏推理后快照深等，页面无此字段 |
| 5 | P1:127、R31 按 personaOf 与终局逐席比对人格 ID、标签及生死 |
| 6 | P1:141–151 和 C:137 核结果、条件、结束行的序号与完整文案 |
| 7 | T:86/98、replay-fallback:158/223、legacy-gap:110/128/136、replay-legacy-turn:185–234、R28/29/32–36 检验原故障序号、默认补位与未知原因。原 C-505 样本通过，真人冲突另列 |
| 8 | T:197/304、P1:20/48、replay-usage:28/74、replay-summary:26–116 比失败后恢复两次调用、连续三次最终补位、三种 token、未知用量、配音隔离和终局冻结 |
| 9 | T:226/335、C:176/192、replay-i18n 核截断 project 与选席中文视角，C-309 有节点按所选序号，无节点末条 |
| 10 | C:149 按 data-replay-seq 比较筛选前后条数、顺序、逐行 textContent |
| 11 | T:335、replay-visibility:55 和 M10 核三席三截面无未来信息 |
| 12 | spectator:300/348、game.spec、R24J 验重开与未知模式报错。原种子 20261117，未释放 1627026871、释放 25510099，新局各一条本局事件，脚本模式保留，旧快照一致 |
| 13 | T:164/375、replay-release:119/173 和 R31 核释放后快照、410、模式和原席，146 行深等。人工损坏席位的例外另列 |
| 14 | game.spec、replay.spec:17/265 和 V 检查 360、1024、1280 的正文与整页宽度。C-169 的永久 1024 用例仍建议补入 |
| 15 | sheriff-integration:562、R27、R30 核竞选、定序、移交、撕毁警徽及日期 |
| 16 | P1:225/268 核原始 4 比 4、折算 4.5 比 4 与旧票等权回退 |
| 17 | last-words:210、legacy-last-ballot:78 及 replay-legacy-turn 验首夜和放逐遗言、跳过与唱票转场 |
| 18 | P1:178/190/288、R27、R34 验狼队意向、确认、准备、弃权和重投 |
| 19 | C:24/54/149/248/331、replay-i18n、replay.spec 与 postmortem.spec 核九席谢幕、内心对照、中文标签、键盘抽屉与问答历史 |
| 20 | replay-sources:101/159/238、replay-origin:9/134/156/206/267/298、R24B、M05 核六阶段同文原话、伪系统标签、主动过麦、旧关联、追加与释放 |
| 21 | replay-visibility:8–71、replay-fallback:267 和 M10 核三种旧权限标记下三席三截面，未授权与异会话看不到故障及内部字段，完整终局可读 #2 |

### 014 第十二轮五维核查

| 维度 | 结论与建议 |
|---|---|
| RFC | FAIL。C-508 违反 §2.6、AC-13/20 的释放后归属与矛盾处理。读取时核对两处真人席位 |
| RULES | FAIL。UI-8 的真人动机保护在冲突时失效。C-507 仍非阻塞，shared/replay.ts:116–139 有运行时判断，按 ARCH-2 建议只共享格式常量或另行明确特例 |
| 安全 | PASS。未发现跨局、跨会话或截止视角外泄。C-508 是同局内的错误归属，建议保留 M10 及路由对照 |
| 性能 | PASS。首屏达标，旧档读取无需模型调用。未测极长异常档上界 |
| 可维护性 | NEEDS WORK。应以正常终局只改一字段作永久对照，覆盖 C-508 和 C-169 的固定视口 |

**阻塞与交接**。先修 C-508，分别核查真人与 AI 的动机和赛后资格，保持旧档省略字段时的兼容。未验证项见共用实跑。

## Round 13 -- 2026-12-27

**Reviewed · Medium**。007、008、009、013 均 Reviewed。C-508 通过双向核验，阻塞项无。旧档在本局席位可确认时恢复正确的真人回合，不能借用相互矛盾的理由来确认其他席位的操作。

### 第十三轮共用实跑

014 第十三轮、023 第九轮和 037 第十一轮在本轮共用同一位独立评审者的证据。**本版引用（仅 C 级）无**。没有参与实现或继承实现对话。按 PRD Product Type 游戏与 Web 应用核查核心循环、匿名会话、授权视角、终局、键盘、桌面和移动布局与首屏。依据 FR-9/12/35/42/56、D66–69、F31–33/58/71、RULES §1/3/5–7、TEST-STRATEGY 第 524、850、1186 行起。无上架、手柄、实时帧预算、成长解锁、账号、跨端存档和公开内容页，这些检查 N/A。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，`codex/five-role-playtest-plan`。整批基线 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c` → 上轮 `fae797689f59cba6d537e1e0aa09c96fa5aca5c1` → 上轮报告 `be8a2237c11d5210162bb17a6d78ae60aeb33bfc` → 本版 `8825e38b48a230e3dde9f1b5f3a8ddac1f09a3c0`。核对祖先及直系提交链、三段至 HEAD 的 diff --check 均通过。起评时原件无暂存、未暂存或未跟踪改动，三项均为 Implemented，§3 直接前置与各自抬头相符。
- `node scripts/review-context.mjs --base <整批基线> --previous <上轮> --rfc <编号>` 同传三号仅打印用法退出 1，逐号运行均 0。总差异 252 文件，含权限、公共协议、结算、跨模块的实现与测试，保持 **D 级独立全量**。增量 12 文件中，4 份评审与状态记录、3 份实施备注、normalize.ts 与 legacy-default.ts、追加 legacy-gap 并新增 legacy-human 和 replay-player 两份测试。无删除、改名、依赖或构建配置变化。结合三份实施记录和 RFCS §8.225–229，核对同级 rev-a37a-evidence 与 rev-fae7-evidence 的 prep.txt、全量和原始合成反例，保留前轮已查未变行为的调查边界。人工增量复核集中于真人归属、释放、授权、昼夜转场、赛后回合和同字段消费方。全部 AC 重新对照本版。
- 本地证据目录 E 为 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-8825-evidence`。原件执行 `node scripts/review-sandbox.mjs prepare 2` 写锁 EPERM，获准重试成功。根目录 `C:/Users/10713/AppData/Local/Temp/howl-review-j4E2mB`。F 为 full，P 为 probe，均 detached。E/prep.txt 与 Git 登记确认同一 HEAD、原件与两副本受控字节 SHA-256 `a8e7a810fc22f1f7af885e4f035fe3f2be2592a69b948a62eb278763a453c088`，索引 `91f6072263f72993ede6a205fc4189c58efe622b765af821af6f69e5a97818f4`，无补丁、无初始产物。常规沙箱读取副本 Git 遇所有者检查，改由获准创建副本的环境执行，未设置全局信任。
- **亲跑环境与预检**。E/prepcommand.txt、install-*.log、tools-*.log。双副本分别 `pnpm install --frozen-lockfile --offline`。Windows，Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Python 3.12.16、ffmpeg/ffprobe 9.0.2、aac、libmp3lame、Chrome 159.0.8154.113。包、锁、Vite、Vitest、两套 Playwright 配置摘要一致。HOWL_DIAGNOSTICS=0，模型和语音凭据置空。各自 node_modules/.tmp-review、缓存、输出和脚本局，F 4180/4179，P 4993/4992。F 先运行 `node scripts/verify-skills.mjs` 21 份锁一致，`node scripts/trace-check.mjs .` 为 0 failure(s), 15 warning(s)，14 项多 RFC 分担，F45 延后。E/preflight.log 的 `pnpm exec vitest run tests/server/legacy tests/server/replay tests/server/postmortem tests/client/replay tests/client/postmortem --reporter=verbose` 为 36 文件 292 过。上述均退出 0。
- **亲跑全量 F**。E/fullcommand.txt、full.log。`pnpm verify` 退出 0。pnpm test 162.3s，客户端 72 文件 728 过、单元 185 文件 2045 过、工程 13 文件 124 过。lint、format:check、三个 tsc、清空重建、扫描和服务检查通过。引擎 Lines 97.16% (1132/1165)，Branches 90.16% (898/996)。dist SHA-256 `63cc44044d801d8daa081a94218798bc360e4a43b486842cb1a42ccd21ac48ec`。同产物首屏 3 passed（5.3s），含五次冷启中位数 ≤ 2 秒。脚本环境重建后 Chrome 164 passed（194.3s），逐条 164 个 ok，无跳过或重试。HOWL_FAKE_AI=1 下 `pnpm selfplay --games=10 --seed=42 --out=<F 的临时目录>/self` 退出 0，E/self.log 成 10 败 0，ended.log 核实 42–51 每局一条 GAME_ENDED。
- **亲跑反例 P**。全量通过后才在 P 执行 E/probecommand.txt。E/front.log 三组直接前置均按 `node scripts/task-context.mjs --rfc <下游> --role reviewer`，把 014 对 023、014 对 037、023 对 037 的相应前置各自临时置 Changes requested，均 0→1→0。每次只命中对应的直接前置，恢复 RFCS.md 原摘要。其余见下表及 E/plan.json、runs.jsonl、各标签日志。Vitest 按文件及可选 -t 运行，Chrome 用 `playwright test tests/e2e/replay.spec.ts -g <标题> --workers=1`。标题外跳过的测试不计定向通过。
- **未验证**。本地脚本与请求替身，不读取实际对局。未检验真实模型输出、付费调用、云语音音质、线上旧档发生率、SM-2 未参与开发者复述、实体设备或读屏体验。按 D67 仅自动验收本机 Chrome，其他浏览器无实测结论。010 的真实单局连续 30 次发言延迟不在三项签署范围。

### 第十三轮双向验证

E/audit.log 逐条核对 51 组命令。含加载合成样本共 59 次文件变化，先保存当前字节，字面替换均唯一命中，落盘摘要改变，逐次恢复后 SHA-256 与原件一致。E/before.log、after.log 在相同范围前后各 155 过，before-W、after-W 各 1 过。R35/36/37/38/39 前后分别 5/1/1/6/1 过，R43/44 前后各 1 过。下表除 M14 外，撤回的每条保护均因指定行为退出 1。浏览器结果按各标签完整日志核对，probes.log 仅显示末项通过数。

| 标签 | 各自只改一处，目标断言和命中情况 |
|---|---|
| seat、onlyIfMissing、onlyIfPresent、const1 | 分别删除 normalize.ts:308、仅补缺、仅覆盖已有座号、固定 1 号。前两组各 5 败，legacy-gap:133、legacy-human:45/58、replay-player:32/96/97 错席或动机异常。仅覆盖已有值 2 败（:45、:97），常数 2 败（:133、:58），不能把真人固定为 1 号 |
| R37-old、R38-old | 同样撤去 :308。临时 postmortem:455–456 的 1 个组合用例中，2 号理由消失，破损引用又能冒认真人。两端 Chrome 复用撤回后实际 GET，临时 replay.spec:301/304/305 有 4 败 2 过。错填代问与缺字段不回填各两败，正常两过 |
| R37-ui、R37-prompt | 单独放开 client/replay-evidence.ts:183 或 server/llm/prompts/postmortem-evidence.ts:104 对真人动机的排除。前者只在 :455 的界面判断失败，后者只在 :456 的四类消息失败 |
| player、field | 分别移除 legacy-default.ts:39 的原记录席检查或 :38 的已存席检查。legacy-gap:150 和 :134 各 1 败，错误把来源存疑的间隔用来确认默认动作 |
| R35-old、R36-old、R39-old、R39-field | 前三组撤去原记录席检查，缺省与冲突触发临时 legacy-gap:201 两败、postmortem:911 一败、replay-legacy-turn:289 一败。最后仅撤快照席检查，第二夜和第三夜反向冲突在 :289 同一用例中均由 unknown 错成 action |
| R43-old、R44-old | 各撤去 :308。HTTP 替身在临时 postmortem-route:318–319 一败，错填时四类材料遗漏有效动机，错填与缺省的八份材料错误冒认。重选在临时 accepted-thought:278–279 一败，错填时有事件、无事件两种读取同时失去已采纳理由 |
| gate | 撤去 normalize.ts:61 的 previousNightReason 例外。legacy-gap:111、replay-legacy-turn:214 合计 4 败，可信前一席的孤立理由再次导致用药补位失配，C-505 的保护有效 |
| M05、M08 | 原话不核整行正文或投前只查 speech 类别，分别 6 和 3 败。replay-origin:19、replay-contradiction:96/98、replay-source:250、postmortem:384/390 的署名、跳转或引用错误。C-507 的运行时边界仍在 |
| M07、M15 | 默认补票不标系统，或跳过同次决定核对。legacy-defaults:172、postmortem:348/384/390 分别 5 败、1 败 |
| M10、M11 | 视角不截断，或把对局内容混进系统指令。replay-visibility:55 有 3 败读到未来事件，postmortem-input:125 四类均失败 |
| M13、M14 | 同样将当时警徽和权重核对改成仅查字段存在。M14 已有 74 项仍绿。M13 的 R25W 在临时 replay-source:387 一败，4 号警长投给 9 号被算作 1 票。原版拒绝折算，C-353 保留非阻塞 |

### 第十三轮席位与相邻操作

**C-508 关闭**。核查 src/server/store/game-registry.ts:133–150/365/413/449–458、replay/normalize.ts:276–309、routes/games.ts:633/658、client/App.tsx:196–207、PostmortemPanel.tsx:89/148。可解析的同局快照在读取时先保留两处席位，以免拿矛盾的夜间理由推断他人操作。返回值只带原局真人席，不加临时字段。沿用 014 §2.1/AC-13 和 037 AC-7，快照省略字段时，只要原记录仍有确切席位就能恢复资格。上轮建议保留“省略即不显示”的细节与此有别。未传本人席位的组件继续隐藏入口（replay-release:106）。本轮没有改变无权会话的权限。

1. R37 逐项重放上轮片段，种子 20261117，真人 1 号，释放后 events 为空，快照席位取 1、缺省、2。授权 GET 与直接读取一致，存储不变。正常发言 #55 对应 2 号 #56 原理由，界面判断和四类赛后消息都保留。另把虚构的真人理由 #102 指给 #101 的发言或票，六个破损样本均不予采用。R38 沿 410 → 谢幕 → 完整复盘 → 开始拷问，取 R37 原样输出的三份正常事件 GET，在 1280×800、360×720 都停在“轮到 1 号”，零初始提问。撤回时错填的两组各发出一次 `[["questions",1]]` 并停在 2 号，缺省两组无入口和请求。请求均拦截，未调用真实服务。
2. R35 的首夜和 R36 的 #20 查验、#21 用药、#22 空缺或真人假理由，保留正常 #25 默认操作，#26 的缺口或矛盾不作肯定归属。R39 第二夜重投 #187、第三夜狼票 #242 各测六种组合，7 号被任一处标作真人就不以其理由确认下一席。R25C 的旧渲染器与 b5a73ba 核对，仅两条导入不同，使用本版脚本终局，未运行旧版完整服务。
3. R40 以屠城种子 8 真实生成 6 号真人局。带事件和已释放分别试 6、1、9、缺省，八组无会话 404、同会话 200、读取不改存储，二次释放仍与正确快照深等。R42 以四份释放后 GET 进入浏览器。2 号问到 6 号时等待手动回答，之后恰好收到 1→5 号各一次 questions，轮到 6 号本人，没有替他请求回答。R43 在 HTTP 层另查 3 组 × 4 类，12 次无会话均无调用，授权 12 次只保留 2 号的真实理由。
4. R25F 两种胜利条件共 48 局，1085 次发言、141 次唱票中的 734 张 AI 票共 1819 处动机与赛后摘要一致。零 REJECTED。R44 特意在警长竞选中先让非狼自曝被拒，再由同席改为发言。#28 仅对应 #29 采纳的理由，六种读法均通过。C-337 原先的警长投票预取跨阶段路径未证实完整重现。R31 比对 9 席、85 条动机和释放后 146 行。R24J 由 20261117 分别重开未释放和释放两组，新种子 704730291、437744993 各有 1 条本局事件。R27 的 11 项定序、竞选、狼票及枪权对照通过。V 将 replay-readability 的桌面改为 1024×768，连同 360×720 一过。

**相邻冲突 C-509，非阻塞本轮三项**。R41 用脚本释放局和合成逻辑声线池，只调用 postmortemVoiceRequest，不合成音频。src/server/routes/games.ts:401–410 的配音仍取原快照，voice/postmortem.ts:34/57 遵循未改的 RFC-031:60/86/188，优先使用快照席。原记录真人 1 号，快照同值或缺省时结果与本局一致。仅错填 2 时 2 号被拒，错填 6 时 2 至 5 号分别拿到原 3 至 6 号的位置，6 号被拒。1 号没有人格，始终被拒。用本轮核对过的返回值作对照则全部一致。此为另一路由已有的矛盾档边界，未见正常写入器会造成该冲突，未改变 031 状态或接口。按 PRD FR-42 与 F58 的同局同席要求登记，建议后续单独统一配音契约并补回归。

### 第十三轮隔离收尾

E/verify.log 较 prep.txt 三处 HEAD、索引、受控文件摘要均相同。status-full/probe.log 的 `git status --porcelain --untracked-files=all --ignored` 只含本轮依赖、缓存、测试临时目录、dist、test-results 和 F 的 coverage。F 生成 80 张测试截图。最初清单脚本未识别 Git 引号，自动审核拒绝了一次格式错误的组合命令。分开采集原始清单后已核实为空格路径。verify 使用正斜杠路径被拒，改用 prepare 返回的原生路径成功。产物摘要 `6eb8cc5d9b6049dde28c76e6ea44a7443aefee36560ff65185190b589163cb08`。cleanup 退出 1，Git 登记已撤，Windows 留空目录与联接。remaining.json 核实两处各仅 node_modules 下 354 个目录、675 个内部 junction、零文件。复核后整份移入回收站，recycled.txt 核对两条原路径，finish 退出 0、removed=true。Git 登记与路径均已消失，写报告前原件仍干净。满足 SUBAGENT-REVIEW §3 双副本条件，F 先过且无变异，P 逐次恢复并重跑目标，免第二次全量。

### 014 第十三轮验收对照

以下均核对本版测试与对应断言。T、P1、C 分别是 tests/server/replay.test.ts、tests/server/replay-production.test.ts、tests/client/replay.test.tsx。其余按同名测试文件和行号定位。E/assertions.txt 留存断言索引，执行见共用实跑。

| AC | 退化时会失败的检查 |
|---|---|
| 1 | T:16/375、replay-contract:47、P1:160/178/225/288 检验 GET 契约、序号单调唯一、对应事件、唱票聚合和动作文本 |
| 2 | P1:127–136 和 R31 逐席比对原局角色及标签，game.spec:87 检查九席可读 |
| 3 | T:176/261、replay-thoughts:20/35/50/65 和 R31 对照 85 条原始 reason、claim，检查投票、弃权、夜间和缺字段派生 |
| 4 | T:42、replay-origin:320、C:24 比对移除隐藏推理前后完整快照，页面不得出现隐藏内容 |
| 5 | P1:134–136 和 R31 比对人格 ID、personaOf 标签和终局生死 |
| 6 | P1:141–151 和 C:137 核赢家、conditionLabel、结束序号与精确文案 |
| 7 | T:86/98、replay-fallback:158/223、legacy-gap:79–153、replay-legacy-turn、R35/36/39 核故障原序号、主文及展开、默认动作和原因未知。见 player、field、gate 反向验证 |
| 8 | T:197/304、P1:20/48、replay-usage:28/74、replay-summary:26–116 核调用和三类 token。失败恢复计两次，三次补位后成功仍为三次，缺用量与重选按实计数，重复读不增加调用。配音分开见 voice-postmortem-route:103/192/303 的快照深等与错误类型。未找到同一测试内对配音失败前后 usage 的直接比较，建议补强 |
| 9 | T:226/335、C:176/192、replay-i18n 验选席推理、中文事件、视角响应与截断 project 一致。按已裁决 C-309，选节点取该序号，无节点取末条 |
| 10 | C:149 以 data-replay-seq 对齐前后每一条 textContent、数量和顺序 |
| 11 | T:335、replay-visibility:55 和 M10 比较三席三截面，禁止越过截止序号 |
| 12 | spectator:300/348、game.spec、R24J 核有无事件两次重开，新种子、新局事件、脚本模式、旧快照深等，缺模式有明确错误 |
| 13 | T:164/375、replay-release:119/173、legacy-human:45/58、replay-player:32、R31/37/38/40 检查 410、授权读、释放后模式、席位与不改原档 |
| 14 | game.spec:87、replay.spec:17/205/265、V 对照 360、1024、1280 的横滚、正文首末行与键盘。1024 专项仍建议纳入永久用例（C-169） |
| 15 | sheriff-integration:562、replay-live、replay-chronology:27 和 R27 检查上警、定序、警徽移交与撕毁、日期及失败分支 |
| 16 | P1:225/268 比对原始 4 比 4、警长票折为 4.5 比 4、旧票等权文本 |
| 17 | last-words:210、legacy-last-ballot:78、replay-legacy-turn 检查首夜与放逐遗言、跳过、唱票和后续转场 |
| 18 | P1:178/190/288、R27/39 区分狼票确认、准备、弃权与重投 |
| 19 | C:24/54/149/248/331、replay-i18n、replay.spec、postmortem.spec 对照翻牌、原话与内心、标签、焦点与问答历史 |
| 20 | replay-sources:101/159/238、replay-origin:9/134/156/206/267/298、R37、M05 验六阶段代发与真实同文、过麦、转场后关联、原事件重建及释放，真人不认领虚构动机 |
| 21 | replay-visibility:8–71、replay-fallback:267 和 M10 验旧权限、三席三时点、普通观战及授权终局。无权视角无私密故障、后续或内部字段 |

### 014 第十三轮五维核查

| 维度 | 结论和建议 |
|---|---|
| RFC | PASS。normalize.ts:307–309 统一返回本局席位，保留旧快照兼容和原事实。建议保留 6 号真人与重复释放对照 |
| RULES | NEEDS WORK。UI-8、AI-5 的归属与动机通过。增量未改引擎裁决。C-507 仍非阻塞，shared/replay.ts:116–139 的 originalSpeech 是运行时判断。按 ARCH-2 建议只共享格式常量，或另行明确例外 |
| 安全 | PASS。跨局、异会话和截止序号均有断言。临时核对字段不对外返回，未发现视角扩大 |
| 性能 | PASS。首屏达标。此次读取沿用原处理路径，不增加模型调用。极长损坏档未压测 |
| 可维护性 | NEEDS WORK。现有座号回归能击中三处保护。建议补 1024 专项及配音失败前后用量深等的一体化断言 |

**交接**。无合并前必修项。C-509 仅跟踪配音专属契约。未验证项见共用实跑。
