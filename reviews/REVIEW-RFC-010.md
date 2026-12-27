# RFC-010 评审 · 流式发言、思考指示与降级

> **评审会话**：独立 subagent，全新上下文；本会话没有参与本仓库任何代码 / RFC / 测试的写作。
> **日期**：2026-11-19（Round 11；Round 10 / 9 / 8 / 7 / 6 / 5 / 4 / 3 / 2 / 1 同日）
> **分支 / HEAD**：`main` / `4e3a22c`
> **结论**：**Reviewed**（Round 11）
> **整体风险**：**Low**（Round 10 为 Medium，Round 1 为 High）

## Round 1 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: High**

五条阻塞：

1. **C-85 · `DEGRADED` 事件既产不出来，也折不了。** `GameEventMap` 里有 `DEGRADED`，`applyEvent` 没有对应分支，落到 `UnknownEventError`；`project()` / `replay()` 遇到它即崩。RFC §8.4 的 AC-10 却写「引擎照常消费 `DEGRADED` 事件」，RFC-014 也按这个事件消费降级轮次。当前仓库里没有任何代码产出 `DEGRADED`，`tests/engine/replay.test.ts:288-301` 反而把 `DEGRADED` 当作「未实现折叠」的样本并断言抛错。
2. **C-86 · SSE 端点和客户端 reducer 没有接上。** `messagesFor()` 把**每一个**可见事件都映射成 `{ type: 'done' }`：`thinking` / `delta` / `degraded` 从不出现，`DEGRADED` 也会变成一条空文本的 `done`。客户端又用「`phase === 'done'` 时丢弃所有后续 `done`」去重，于是第二段发言的 `done` 被丢掉，`lastId` 永远停在第一条 —— 这不是可用的流，也不是 AC-5 的「不重复、不丢失」。
3. **C-87 · 降级只交付了纯函数，没有一条生产调用链。** `decideDegrade` / `recordDegradation` / `recordSuccess` / `shouldAttempt` / `degradeSentence` 的调用者全部只在测试里；没有 `DEGRADED` 事件、没有把短句写成 `SPEECH`（引擎的发言 cursor 不会前进），也没有「先重试 1 次，仍失败再降级」的真实路径。AC-8 的用例只是给 `decideDegrade` 传 `failed: false`，没有验证重试。
4. **C-88 · `Last-Event-ID` 补偿窗口会真的丢事件。** `messagesFor(...).filter(id > lastEventId).slice(-200)`：300 条事件、`Last-Event-ID: 50` 时返回 `101..300`，`51..100` 无提示丢失；Q-010-2 要求超出窗口时让客户端重新拉快照，代码没有这个信号。测试只断言了 `REPLAY_WINDOW === 200` 这个常量。
5. **C-89 · 客户端 reducer 跨发言不重置，`text` 和 `firstDeltaAt` 会串台。** 第二段发言第一个 `delta` 之后，`text` 变成上一段 + 新 delta，`firstDeltaAt` 仍是上一段的 200。AC-1 的「单局 ≥ 30 次发言 p95」和 AC-2 的逐字显示在第二段起就不成立。

---

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `cf9c196`，`git status --porcelain` 为空。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
TYPECHECK_EXIT=0

$ pnpm lint
> eslint .
LINT_EXIT=0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
✓ built in 69ms
vite v8.3.8 building ssr environment for production...
✓ 41 modules transformed.
✓ built in 16ms
dist/server/index.js  87.18 kB │ gzip: 29.18 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  68 passed (68)
      Tests  552 passed (552)
TEST_EXIT=0
```

覆盖率来自 `tests/meta/coverage.test.ts` 生成的 `coverage/coverage-summary.json`（只覆盖 `src/engine/**`）：

```
lines: 96.96% (543/560)   branches: 92.80% (361/389)
```

`pnpm test:e2e`：

```
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

`pnpm selfplay` 未跑：它仍是 RFC-015 的占位（`tests/meta/selfplay-placeholder.test.ts` 断言退出码 1），与本 RFC 无关。

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查核心循环 / 事件流 / 重放、服务端 SSE 与可见性、安全、测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / 首屏性能 / Playwright，因为本 RFC 不改 `src/client/` 的界面（A 方案把界面留给 RFC-012），`tests/e2e/` 为空。HTTP 端点与事件流仍然检查，因为本 RFC 新增了 `/api/games/:id/stream`。

**探针后的复跑**：所有变异探针从 `/tmp/howl-rfc010-backup/` 的文件备份恢复（**没有使用 `git checkout`**），三个恢复点的 `md5` 与备份逐一相同；`git status --porcelain` 为空；恢复后全量 `pnpm test` 复跑 **68 files / 552 tests 全绿**。没有 `git commit`。

---

### 1. 用户要求核对的五处实现选择

#### 1.1 ① A 方案：前端纯 reducer，界面留 RFC-012，服务端全做

**结论：前端部分符合；「服务端全做」不成立。**

- `src/client/use-stream.ts` 只 import `@shared/stream` 的 `StreamMessage` 类型，没有 DOM、React、`fetch`、`window`、计时器；`tests/client/use-stream.test.ts` 在 node 环境跑。这是 A 方案要求的不依赖 DOM 的纯 reducer，**符合**。
- 界面留到 RFC-012 记在 §8.1（批准记录）与 §8.6（界面渲染行），**符合**。
- **服务端没有全做**：
  - `src/server/routes/stream.ts:37-45` 把每个可见事件都变成 `done`；`thinking` / `delta` / `error` 从未由服务端产生，`DEGRADED` 也变成空文本 `done`（见 C-86）。
  - `src/server/llm/stream.ts` 的 `consumeStream` 没有任何生产调用者；它解析的是 SSE 文本行，而 OpenAI SDK 返回的是 chunk 对象，二者之间没有适配层。
  - `src/server/llm/degrade.ts` 的所有降级函数没有生产调用者；没有 `DEGRADED` 事件产出，也没有把替换短句写回引擎的路径（见 C-87）。
  - 路由用 `reply.send` 一次性写完整个响应；§8.6 的「持续推送」被记到 RFC-012，但服务端的 `SseOutputChannel` 属于 RFC-011 §2.3 / §3（`RFCs/RFC-011...:55-58,64-76`），RFC-012 只是界面（见 C-86 的归属冲突）。

#### 1.2 ② SSE 可见性复用 `isVisibleTo`，不手写过滤

**结论：代码符合；但测试没有锁住，提交信息里「测试立刻抓到」不成立。**

- `src/server/routes/stream.ts:35` 确实是 `isVisibleTo(event, seat as never, state)`，没有手写 `wolves` 规则，**代码符合 D-2**。
- 但 `tests/server/stream.test.ts:106-108` 的期望集合是 `record.events.filter((event) => event.visibleTo === 'public')`。这个 fixture 的 `playerSeat` 默认 1；我用 `seed: 15` 逐个席位探针，座位 1 是 **witch**，不是 wolf，`advanceToDay` 也没有产生玩家自己的 `WITCH_POTION_USED` / `SEER_CHECKED` 可见事件。因此测试只覆盖 `public` 分支，`wolves` 和 `self:<n>` 分支一个都没碰。
- 反向探针 P1：把 `stream.ts:35` 换成 `record.events.filter((event) => event.visibleTo === 'public')`，`tests/server/stream.test.ts` 仍然 **6/6 全绿**。这正是 D-2 说的「手写漏过 `wolves`」回归，测试抓不到。
- 另：`GameRegistry.visibleEventsOf(record, seat)`（`src/server/store/game-registry.ts:157`）已经按事件逐条折叠并用 `isVisibleTo` 过滤；路由又写了一遍同样的过滤。建议直接复用，减少第二份实现。

#### 1.3 ③ 同一条发言的多个 `delta` 共享 `id`，只在终结类消息上按 `<=` 判重

**结论：单测锁住了「delta 共享 id」；实现不是字面上的「只在终结类消息按 `<=` 判」，而且端到端完全没接上。**

- `src/client/use-stream.ts:40-41` 的实际规则是：
  - 所有消息先按 `message.id < state.lastId` 丢弃；
  - 只有 `phase === 'done' && message.type === 'done'` 再丢一次。
- 这不是「只在终结类消息上按 `<=` 判」：`degraded` / `error` 用相同 `id` 重放时仍会应用（当前是幂等的，所以没暴露）；`done` 用相同 `id` 重放会被 `phase === 'done'` 挡住，效果上接近 `<=`。
- 正向证据：P2 把 `<` 改成 `<=`，`tests/client/use-stream.test.ts` **2 failed / 3 passed**（`expected '我觉得 2 号像' to be '我觉得'`），说明第二个同 id 的 delta 会被错误丢弃，这条性质确实被单测锁住了。
- **但**：`src/server/routes/stream.ts` 从不发 `delta` 或 `thinking`，只发 `done`；客户端 `:41` 会把「下一段发言的 `done`」也当成重复丢掉。P9：两条 `SPEECH`（seq 3、seq 9）经 `messagesFor` 进 reducer，最终 `text` 是 `第一段`，`lastId` 停在 3，第二条 `done` 没有生效。P4：`SPEECH` 之后的 `DEGRADED` 变成 `done`，也被吞掉。note ③ 的规则只在单测的合成消息上成立，端到端不成立。

#### 1.4 ④ `DEGRADE_SENTENCES` 常量、构造时校验 ≤10 字，`shouldAttempt()` 恒 true

**结论：常量与返回值符合；校验点与「可断言位置」没有真正接线。**

- `DEGRADE_SENTENCES` 四条分别 4 / 7 / 6 / 3 字，均 ≤ 10；`degradeSentence` 在取值时检查（`src/server/llm/degrade.ts:22-24`），不是模块构造时。把一条 11 字短句加进常量时，红的是 `tests/server/degrade.test.ts:63-67` 的「句库本身每条都 ≤ 10 字」，不是 `degradeSentence` 的 runtime 检查；那条 `throw` 分支没有任何测试走到。
- `shouldAttempt()` 恒 `true`（`degrade.ts:69-71`），单测 `tests/server/degrade.test.ts:86-92` 通过。但 `grep` 显示它没有生产调用者；AC-12 的「连续 3 次后第 4 次仍尝试真实调用」没有落在任何调用链上，只落在一个函数的返回值上。
- `markUnstable`（`src/client/use-stream.ts:77-80`）又硬编码了 `3`，和 `UNSTABLE_AFTER` 是两个来源；服务端也没有任何「模型不稳定」的 SSE 消息类型（`StreamMessage` 只有 `degraded`，没有 flag）。

#### 1.5 ⑤ 本 RFC 不接真实模型，真实 p95 属手工验收（§8.6）

**结论：这条偏离接受；但测量口径不完整，手工验收也算不出 per-speech p95。**

- `D-6` 与 §8.6 明确「本 RFC 不接真实模型，p95 由测试内的可控 chunk 序列测量；真实 p95 手工验收」。这与 RFC §6「不依赖真实 API」一致，**接受**。
- 缺口在测量点：
  - RFC §4 要求「服务端发出第一个 SSE 事件的时间、客户端渲染首字的时间，两者都记录」。服务端没有记录任何时间；`src/server/routes/stream.ts` 是一次性响应，没有首事件时间戳。
  - 客户端的 `firstDeltaAt` 只在 `state.firstDeltaAt === null` 时赋值（`use-stream.ts:58`），从不按发言重置。P8：第一段 `done` 后开始第二段，`firstDeltaAt` 仍是 200，`text` 是 `第一段第二`。
  - `useReducer` 的 `dispatch` 只能传一个 action；D-1 说「接界面时只是把 `dispatch` 换成 `useReducer`」，但 `streamReducer` 的第三个参数 `now` 在 `useReducer` 下无法传入，会恒为 `0`，`firstDeltaAt` 的记录方式需要改（把时间戳放进 action，或在外面记）。
  - 没有按发言保存的样本数组，也没有 `tests/e2e/stream.spec.ts`（A 方案把 UI 推后，可接受），所以 AC-1 / 3 的 p95 没有可采样的数据源。

---

### 2. 逐条验收标准：哪个测试会红

> 判定按 `RULES TEST-1`：行为退化时测试必须失败。`P*` 是本轮实际注入的探针（§6）。

| AC | 证据 | 变异后会红吗 | 判定 |
|---|---|---|---|
| 1 | `tests/client/use-stream.test.ts:12-21`：`thinking` → `phase='thinking'`，首个 `delta` 记 `firstDeltaAt` | 无服务端首事件时间；`firstDeltaAt` 不按发言重置（P8）；没有 per-speech 样本 | **PARTIAL** |
| 2 | `tests/client/use-stream.test.ts:24-41`：两个 `delta` 后 `text` 是中间态，`done` 补全 | 文本只有 8 字，不是 AC 说的 50 字；第二段起 `text` 串台（P8）；路由不发 delta（C-86） | **PARTIAL** |
| 3 | 手工验收；当前没有可采样的 per-speech 数据（见 AC-1） | p95 是手工项，按 D-6 接受；测量口径未就位 | **PARTIAL（记录）** |
| 4 | `use-stream.test.ts:11-21`：`phase` 在 `thinking` / `speaking` 间可区分；`sawThinking` 记录经历 | UI 在 RFC-012（A 方案，接受）；`sawThinking` 不按发言重置 | **PARTIAL** |
| 5 | `tests/server/stream.test.ts:86-118`：首次请求的 `id` 等于 public 事件 seq；从最后一个 id 重连返回空 | 只测了「从最后重连」；P3 用 300 条事件、`Last-Event-ID: 50` 返回 `101..300`，`51..100` 丢失；P9 第二段 `done` 被客户端丢掉 | **FAIL** |
| 6 | `tests/server/stream.test.ts:126-148`：逐字节喂中文不乱码 | P7 去掉 `TextDecoder` 的 `{ stream: true }` 后 2 条 AC-6 用例均红 | **PASS** |
| 7 | `tests/server/degrade.test.ts:22-67`：超时 → 降级，短句 ≤ 10 | 没有 `DEGRADED` 事件产出；`DEGRADED` 也不能 replay（P5） | **FAIL** |
| 8 | `tests/server/degrade.test.ts:70-83`：`failed: false` → 不降级 | 这只是「调用方传 false」，没有「第一次失败、第二次成功」的重试路径 | **FAIL** |
| 9 | `tests/client/use-stream.test.ts:54-61`：`degraded` 把 phase 置为 degraded | 路由把 `DEGRADED` 变成 `done`（P4）；客户端 `done` 去重会吞掉它；没有 UI（A 方案接受） | **FAIL** |
| 10 | `tests/server/degrade.test.ts` 只证明 `decideDegrade` 返回文本；注释声称引擎照常推进 | 没有 caller，没有 `SPEECH` / `DEGRADED` 产出，发言 cursor 不会前进 | **FAIL** |
| 11 | `degrade.test.ts:85-93` 的 `total` 只是内存计数 | `total` 不知道「哪几轮」；没有 `DEGRADED` 事件，也没有 `tests/server/replay-degrade.test.ts` | **FAIL** |
| 12 | `degrade.test.ts:86-92`：`shouldAttempt()` 返回 true | 没有 caller；没有「第 4 次仍调用真实客户端」的模拟；没有对局未卡死的集成测试 | **FAIL** |

---

### 3. 阻塞发现

#### C-85 · `DEGRADED` 事件无法折叠，也没有产出路径（AC-7 / 10 / 11）

- `src/shared/events.ts:134` 定义了 `DEGRADED: { seat: SeatId }`，`:165` 的 `GAME_EVENT_TYPES` 也包含它。
- `src/engine/apply.ts:99-101` 的 `default` 对未实现类型抛 `UnknownEventError`；`applyEvent` 没有 `DEGRADED` 分支。
- `src/server/project/index.ts:35` 对每条事件先 `applyEvent`；`replay()` 同理。因此任何 `DEGRADED` 事件都会让投影 / 重放 / `GET /api/games/:id` 崩掉。
- `tests/engine/replay.test.ts:288-301` 明确把 `DEGRADED` 当作「未实现折叠的事件类型」并断言抛 `UnknownEventError`。这和 RFC-010 §8.4 AC-10「引擎照常消费 `DEGRADED` 事件」、RFC-014 §2.1 / §2.2 / AC-7 的「降级轮次来自 `DEGRADED` 事件」直接冲突。
- 全仓库 `grep DEGRADED src` 只有 `events.ts` 的定义；`degrade.ts` 没有任何构造 `DEGRADED` 的代码。
- 探针 P5：在真实 `GAME_STARTED` 后追加一条 `DEGRADED` 调 `project()`：
  ```
  project error = UnknownEventError: applyEvent 不认识事件类型 DEGRADED：它不在 GameEventMap 里，或还没有实现折叠。
  ```

**修法**：给 `applyEvent` 加 no-op 的 `DEGRADED` 分支（不写 state，只推进 `seq`）；把 `replay.test.ts` 的「未实现事件」样本换成真正不在 `GameEventMap` 的类型；在 `degrade.ts` 或未来的编排层提供 `degradedEvent(seat, seq, ...)`，并在 §8.4 记录它的可见性；补 `project()` / `replay()` 接受 `DEGRADED` 的用例，以及 `PAYLOAD_SCHEMAS` 的 `DEGRADED`（RFC-001 C-10）。

#### C-86 · SSE 路由只发 `done`，客户端会丢掉后续 `done`（AC-2 / 4 / 5 / 9）

- `src/server/routes/stream.ts:37-45`：`visible.map((event) => ({ type: 'done', id: event.seq, seat: payload.seat ?? seat, text: payload.text ?? '' }))`。它不读 `event.type`，所以：
  - `SPEECH` → `done`（正确方向）；
  - `PHASE_CHANGED` / `VOTE_CAST` / `GAME_ENDED` 等 → 空文本 `done`；
  - `DEGRADED` → 空文本 `done`，不是 `degraded`（P4）；
  - `thinking` / `delta` / `error` 从来不会出现，因为事件流里没有这些消息，路由也不调用 `consumeStream`。
- `src/client/use-stream.ts:41`：`if (state.phase === 'done' && message.type === 'done') return state;`。第一次 `done` 之后，任何后续 `done` 都被丢弃 —— 包括下一段发言的 `done`。P9：两条 `SPEECH`（seq 3、9）最终只渲染 `第一段`，`lastId` 停在 3；重连会从 3 开始重复收到第二条，且再次被丢掉。
- 真实对局里第一条 `public` 事件通常是 `DAY_STARTED`（`src/engine/phases/day.ts:66`），它也会变成空文本 `done`；客户端在第一次发言之前就进入 `done`，之后所有 `SPEECH` 的 `done` 都收不到。这不是只影响 p95，而是根本看不到发言。
- `src/server/routes/stream.ts:78` 用 `reply.send` 一次性写完；§8.6 记录了「真实 SSE 长连接留给 RFC-012」。但 RFC-011 §2.3 / §3 明确 `SseOutputChannel` 是 `OutputChannel` 的服务端实现，RFC-012 是界面；把服务端持续推送归给 RFC-012 与 RFC-011 的交付物冲突，也与用户批准的「服务端全做」冲突。
- 结果：AC-2 的「前端在 `done` 之前已渲染至少 2 个中间态」只能靠单元测试合成消息成立；AC-4 的 thinking / speaking 区分在真实流里只有 thinking 的 reducer 分支，永远收不到 thinking；AC-9 的 `degraded` 永远收不到；AC-5 的「不重复」在客户端侧反而会重复。

**修法**（二选一，并补集成测试）：
1. 让路由按事件类型映射：`SPEECH` → `done`，`DEGRADED` → `degraded`，`SPEECH_SKIPPED` / 非发言事件不发（或定义明确的消息类型）；`thinking` / `delta` / `error` 由 RFC-011 的 `SseOutputChannel` 通过 `consumeStream` 推进来，本 RFC 至少把 `consumeStream` → 消息的适配层做出来并测。
2. 若把持续推送正式交给 RFC-011，就在 §8.6 改正归属，并把 RFC-011 加入 RFC-010 的后续 / 前置说明，更新 `RFCS.md` §3；同时修客户端 `done` 去重，不能按 `phase` 吞掉下一段。

#### C-87 · 降级没有生产调用链（AC-7 / 8 / 10 / 11 / 12）

- `src/server/llm/degrade.ts` 的 `decideDegrade` / `recordDegradation` / `recordSuccess` / `initialDegradation` / `shouldAttempt` / `degradeSentence` 在 `src/` 里没有调用者；`grep` 只命中测试。
- `decideDegrade` 只返回 `{ degrade, sentence, seat }`；它不产出 `DEGRADED` 事件，也不产出 `SPEECH` 事件。引擎的 `DAY_SPEECH` 发言 cursor 由 `SPEECH` / `SPEECH_SKIPPED` 推进（`src/engine/phases/day.ts:124-146`）；只把短句交给调用方、不写 `SPEECH`，下一席位不会前进，AC-10「下一席位正常获得发言机会」无法成立。
- AC-8 的用例（`tests/server/degrade.test.ts:70-83`）直接传 `failed: false`，标题也写「由调用方把 `failed` 传 false」——它验证的是输入映射，不是「第一次调用失败、第二次成功」的重试。RFC-006 的 `decide()` 确实有重试，但没有任何代码把它的失败喂给 `decideDegrade`。
- AC-11 的 `total` 是 `DegradationState` 的内存字段，不持久化、不写事件，无法回答「哪几轮降级」；`tests/server/replay-degrade.test.ts` 在 TEST-STRATEGY 里是 planned，但仓库里不存在。
- AC-12 的 `shouldAttempt()` 没有调用者；`recordDegradation` 的 `warned` 也没有任何 SSE / UI 消费路径。

**修法**：增加一个可测的降级回合函数（例如 `degradeTurn({ seat, ... })`），返回「要写入引擎的替换 `SPEECH`」+「`DEGRADED` 事件」；如果本 RFC 不做编排，就把它明确交给 RFC-011 并在 §8.6 / §8.4 如实记录，不能写成 PASS。补三组测试：① 假客户端第一次失败、第二次成功 → 不降级；② 两次都失败 → 写 `SPEECH(短句)` + `DEGRADED`，下一席位前进，`seq` 连续；③ 连续 3 次降级后第 4 次仍调用假客户端。

#### C-88 · `Last-Event-ID` 窗口在重连时丢事件（AC-5）

- `src/server/routes/stream.ts:68-71`：
  ```ts
  const messages = messagesFor(...)
    .filter((message) => message.id > lastEventId)
    .slice(-REPLAY_WINDOW);
  ```
  `slice(-200)` 是在过滤**之后**取最后 200 条。对于已经累积 300 条事件的对局，`Last-Event-ID: 50` 会返回 `101..300`，`51..100` 丢失；对于新连接（`Last-Event-ID` 缺省为 0），也只返回 `101..300`，`1..100` 丢失。
- Q-010-2 的假设是「保留最近 200 条事件用于补偿，超出则要求客户端重新拉取快照」；代码没有快照提示，也没有判断 `lastEventId` 是否落在窗口外。
- 测试 `tests/server/stream.test.ts:120-123` 只 import 常量并断言它等于 200，没有构造 >200 的事件流，也没有从中间 `seq` 续传。
- 探针 P3（300 条 public 事件、`Last-Event-ID: 50`）：
  ```
  count= 200 first= 101 last= 300
  ```

**修法**：先算窗口起点（最旧保留的 seq），如果 `lastEventId < oldestSeq - 1`，返回一条明确的快照/重置信号（或在 `StreamMessage` 增加 `snapshot_required` / `error` 语义并写进契约）；否则返回 `id > lastEventId` 的**全部**消息（上限从窗口起点开始算，不能截掉客户端应得的前半段）。补 >200 条事件、从中间 id 续传的用例。

#### C-89 · reducer 跨发言不重置 `text` / `firstDeltaAt`（AC-1 / 2 / 4）

- `src/client/use-stream.ts:52-60`：`delta` 分支 `text: state.text + message.text`，`firstDeltaAt: state.firstDeltaAt ?? now`；`thinking` 分支只改 `phase` / `seat` / `lastId` / `sawThinking`，不清 `text`，也不清 `firstDeltaAt`；`done` 分支覆盖 `text`，但下一个发言的第一个 delta 又会把上一段文本带上。
- 探针 P8：
  ```
  state= {"phase":"speaking","text":"第一段第二","firstDeltaAt":200,"lastId":2}
  ```
  第二段发言已经开始，但 `text` 是第一段 + 第二段，`firstDeltaAt` 仍是第一段的 200ms。
- 探针 P9 进一步证明路由 + reducer 的组合在第二段 `done` 上直接停住（`text=第一段`，`lastId=3`）。
- 这不只是 p95 问题：AC-2 要求逐字渲染当前发言，第二段起会显示上一段的残留；AC-4 的 `sawThinking` 也会跨发言保留（第一段经历过 thinking 后，第二段没 thinking 也会是 true）。

**修法**：给 reducer 增加「当前发言的事件 id」概念：当 `thinking` / 第一个 `delta` / `done` 的 `id` 比当前发言 id 大时，重置 `text`、`firstDeltaAt`、`sawThinking`；`delta` 用新的 `text` 开始累加；`done` 用完整文本覆盖。补两段及以上发言的用例，并断言每段的首 delta 时间。

---

### 4. 非阻塞发现

#### C-90 · D-2 的可见性没有回归锁（安全相关，但代码当前正确）

- 见 §1.2 与 P1：把 `isVisibleTo` 换成 `visibleTo === 'public'` 后 `stream.test.ts` 6/6 绿。当前 fixture 的 `playerSeat=1` 是 witch，测试没有覆盖 `wolves` / `self:<n>`。
- 建议：至少造一条 `WOLF_CHAT_POSTED`（`visibleTo: 'wolves'`）并断言它对好人不可见、对狼可见；再造一条 `AI_THOUGHT` 或 `SEER_CHECKED`（`self:<n>`）断言只对本人可见。可以直接调 `messagesFor`，不必起完整对局。另建议路由改用 `registry.visibleEventsOf(record, seat)`，避免第二份过滤实现。

#### C-91 · `src/shared/stream.ts` 的运行时函数扩大了 `ARCH-2` 例外

- `RULES.md:127` 的 `ARCH-2`：`src/shared/` 只放类型与纯常量，不得 import engine/server/client，也不得引入除 `zod` 之外的运行时依赖。
- `src/shared/stream.ts:33-50` 有 `encodeSseFrame` / `parseSseData` 两个运行时函数；它不是类型/常量。C-13（`visibility.ts` / `schemas.ts`）与 C-57（`injection.ts`）已经把这个例外扩到三处，现在又多了第四处，但没有登记。
- 这是「RULES vs RFC」的冲突：按权威顺序应先走 `/manage-changes` 把 `ARCH-2` 的例外扩到 `stream.ts`，或把编解码移到 `src/server/` / `src/client/` 各一份（不推荐，正是要防的重复）。本 RFC 的 §8.2 没有记录这个偏离。

#### C-92 · 文档、测试计划与 RFC §8.4 的过度声明

- `TEST-STRATEGY.md:3` 仍写 `RFCS.md v2.65`（当前 v2.73）；RFC-010 的测试表 `:302-312` 全部还是 `proposed`，且文件名与实现不符：
  - 计划 `tests/server/sse.test.ts`，实际 `tests/server/stream.test.ts`；
  - 计划 `tests/server/replay-degrade.test.ts`，仓库里不存在；
  - 计划 `tests/e2e/stream.spec.ts`，`tests/e2e/` 只有 `.gitkeep`；
  - 实际新增的 `tests/client/use-stream.test.ts` 没有进计划。
- `README.md:11` 仍写「RFC-004 ~ 007 Reviewed」「八个 RFC 已合入（001–008）」「7 Reviewed / 0 Changes requested / 8 Not started」；`:36-38` 仍写「RFC-001 ~ 007 Reviewed」「RFC-008 Implemented，等待评审」「下一步 /review-rfc 008」。RFC-009 / RFC-010 已经合入，状态严重过期。
- RFC-010 §8.4 的 PASS 表格与实现不符：AC-8 只是传 `failed: false`；AC-9 没有服务端 `degraded`；AC-10 声称「引擎照常消费 `DEGRADED`」但 `applyEvent` 抛错；AC-11 的 `total` 不能标轮次；AC-12 的 `shouldAttempt` 没有调用者。`DOC-1` 要求偏离写进 `## Implementation Notes`，这些不是偏离，是未实现。
- RFC-010 §2.3 写「重试 1 次（RFC-007 的重试策略）」，实际重试在 RFC-006 §2.3；RFC-010 §2.3 / §3 与 RFC-007 的职责不符。
- `PAYLOAD_SCHEMAS`（`src/shared/schemas.ts:231-248`）没有 `DEGRADED`；按 RFC-001 C-10「payload 的 schema 由拥有该 payload 的 RFC 追加」，RFC-010 应补 `DegradedPayloadSchema` 并更新 `tests/shared/schemas.test.ts:99-115` 的键集合。

#### C-93 · p95 的测量口径还不完整

- 见 §1.5：服务端首事件时间没有记录；`firstDeltaAt` 不按发言重置；`useReducer` 无法传 `now`；没有 per-speech 样本数组。真实 p95 是手工项（D-6，接受），但当前代码连「手工采样」所需的两个时间点都拿不全。建议至少把 `now` 放进 action（例如 `{ message, receivedAt }`），或在 reducer 外层按发言记录样本；服务端在写出第一帧时记录 `startedAt`，并把它写进日志 / 测试输出。

#### C-94 · `parseSseLine` 绕过 Zod，`parseSseData` 却校验

- `src/server/llm/stream.ts:36-52` 只检查 `type !== undefined`，然后 `return candidate as StreamMessage`；`src/shared/stream.ts:42-50` 的 `parseSseData` 走 `StreamMessageSchema.safeParse`。
- 探针 P6：
  ```
  parseSseLine = {"type":"delta"}
  parseSseData = undefined
  ```
  一条缺 `id` / `seat` / `text` 的行会被 `consumeStream` 当作合法消息回调，未来接上客户端后可能把 `undefined` 拼进 `text`。建议 `parseSseLine` 复用 `StreamMessageSchema`（或直接 `parseSseData(data)`），并补一条 schema 非法行的用例。

#### C-95 · 其他维护性小项

- `degradeSentence` 的「≤ 10 字」检查在取值时，不是模块构造时（D-4 的「构造时校验」字面不成立）；`throw` 分支无测试。建议在模块初始化时遍历 `DEGRADE_SENTENCES` 校验，或至少补一条用戳破常量的测试。
- `markUnstable` 硬编码 `3`，不引用 `UNSTABLE_AFTER`；客户端和服务端各有一份阈值，容易漂移。
- `messagesFor` 的 `seat` 参数是 `number`，内部用 `seat as never` 传给 `SeatId`；`payload.seat ?? seat` 也 `as never`。建议把参数改成 `SeatId`，去掉类型逃逸。
- `src/server/routes/stream.ts` 的 `state` 参数只用于 `isVisibleTo`，但路由用最终状态判全部历史；虽然当前可见性规则下等价，仍建议复用 `visibleEventsOf` 的逐事件折叠，避免未来 `diedSeq` / 相位规则变化时出现第二种口径。
- `messagesFor` 把 `SPEECH_SKIPPED` 映射成空文本 `done`，UI 会显示一个空气泡；`PHASE_CHANGED` / `GAME_ENDED` 同理。应在映射层过滤，或给它们明确的消息类型。

---

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **FAIL**

- 12 条 AC 中只有 AC-6 完全通过；AC-1 / 2 / 3 / 4 是 reducer 单元的 PARTIAL；AC-5、7、8、9、10、11、12 没有端到端实现或没有可失败证据（见 §2）。
- 缺功能：服务端 `thinking` / `delta` / `error`、`DEGRADED` 的产出与折叠、降级后的 `SPEECH` / cursor 推进、`Last-Event-ID` 的窗口语义、per-speech p95 采样。
- 多做的部分：`messagesFor` 把非发言事件也当 `done`，这是协议之外的语义，不是「多做功能」，但会让客户端显示错误内容。

#### 5.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：本提交没有让 `src/engine/` import UI / server / 网络；`applyEvent` 未改。 |
| `ARCH-2` | **NEEDS WORK**：`src/shared/stream.ts` 新增运行时函数，扩大 C-13 / C-57 的例外（C-91）。 |
| `ARCH-4` | **PASS**：没有把时钟 / 网络 / LLM 塞进引擎；降级决策是纯函数。 |
| `DATA-1` | **PASS**：SSE 消息的 `id` 取事件 `seq`；事件本身仍带 `seq` / `ts`。 |
| `DATA-3` | **FAIL（若产出 `DEGRADED`）**：`applyEvent` 拒绝 `DEGRADED`，`replay` 不可能与状态一致（C-85）。 |
| `API-1` | **PARTIAL**：`StreamMessageSchema` 在 shared；但 `parseSseLine` 绕过它（C-94）。 |
| `API-2` | **PARTIAL**：路由的 `done` 消息 `id === seq`；`thinking` / `delta` 没有实现，`error` 没有对应的 seq 语义。 |
| `TEST-1` | **FAIL**：AC-7 ~ 12 的测试只测 helper，没有一条会在「降级不产出 / 不推进」时变红（C-87）。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.80%，未因本 RFC 下降。 |
| `DOC-1` | **NEEDS WORK**：§8.4 把未实现写成 PASS；§8.6 把服务端推送归给 RFC-012；§2.3 的 RFC-007 重试引用错误（C-92）。 |
| `AI-3` / `AI-7` | **PASS**（未改）：`client.ts` 的 timeout 来自 `DEFAULT_LLM_CONFIG.timeoutMs=30_000`、`maxRetries=1`；本 RFC 没有改调用路径。 |
| `SEC-5` | **PASS（就数据面而言）**：SSE 只发可见事件，没有直接序列化完整 `GameState`；但建议复用 `visibleEventsOf`（C-90）。 |

#### 5.3 SECURITY —— **PASS（有一条回归锁缺失）**

- 路由先 `resolveSession` 再检查 `session.gameIds.includes(record.gameId)`（`src/server/routes/stream.ts:52-56`），没有会话不能读别人的局。
- 可见性由 `isVisibleTo` 统一判定；没有手写 `wolves` 规则；当前 fixture 下没有发现泄漏（玩家 1 是 witch，wolf / seer / self 事件不会误发）。
- 没有新增密钥、日志或错误响应里的敏感数据；SSE 的 `data` 是 `JSON.stringify`，换行被转义，不能注入帧。
- **缺口**：D-2 的回归锁不存在（C-90）；如果将来有人把 `isVisibleTo` 换成 `public` 过滤，测试不会红。这不是当前泄漏，是回归风险。

#### 5.4 PERFORMANCE —— **PASS**

- `messagesFor` 对事件流做一次 O(n) 过滤，最多发 200 条；`stateOf` 的 replay 是既有路径。没有新增 LLM / 网络 / 数据库调用。
- `consumeStream` 每收到一个 chunk 立即转发，不攒批；但当前没有生产调用者，性能结论只适用于纯函数本身。
- 一次性 `reply.send` 的字符串拼接最多 200 帧，量级可接受；真正的持续推送留给后续 RFC，但归属需要修正（C-86）。

#### 5.5 MAINTAINABILITY —— **NEEDS WORK**

- 路由重复了 `GameRegistry.visibleEventsOf` 的过滤逻辑（C-90）；`messagesFor` 的 `as never` 和 `payload as { seat?; text? }` 绕过了事件 payload 的类型。
- 降级模块有 5 个导出没有生产消费者；`shouldAttempt` / `markUnstable` 是「可断言位置」，但没有接线，容易被误读为已实现。
- 客户端和服务端各有一份「连续 3 次」阈值；`markUnstable` 和 `UNSTABLE_AFTER` 应共享或至少用测试对齐。
- 测试计划与实现文件名脱节（C-92）；`tests/server/stream.test.ts` 的「补偿窗口」用例是常量自证。
- 正向：`src/shared/stream.ts` 的 Zod discriminated union 清楚；`IncrementalDecoder` 的 `{ stream: true }` 注释准确；AC-6 的逐字节测试是有效回归锁。

---

### 6. 变异探针与恢复

备份在 `/tmp/howl-rfc010-backup/`，覆盖 `src/server/routes/stream.ts`、`src/server/llm/stream.ts`、`src/client/use-stream.ts`。每个探针用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。

| # | 注入 | 跑什么 | 结果 |
|---|---|---|---|
| P1 | `routes/stream.ts:35` 的 `isVisibleTo` 换成 `event.visibleTo === 'public'` | `tests/server/stream.test.ts` | **6/6 全绿**（C-90：D-2 未被锁住） |
| P2 | `use-stream.ts:40` 的 `<` 改成 `<=` | `tests/client/use-stream.test.ts` | **2 failed / 3 passed**（第二个同 id delta 被丢，D-3 被锁住） |
| P3 | 临时 stub registry：300 条 public 事件，`Last-Event-ID: 50` | `registerStreamRoutes` + `app.inject` | `count=200 first=101 last=300`（C-88） |
| P4 | `messagesFor` 处理 `SPEECH` + `PHASE_CHANGED` + `DEGRADED` | 临时测试 | 3 条 `done`；`DEGRADED` 被吞，客户端 `phase=done`（C-86） |
| P5 | 真实 `GAME_STARTED` 后追加 `DEGRADED` | `project()` | `UnknownEventError`（C-85） |
| P6 | `parseSseLine('data: {"type":"delta"}')` | 临时测试 | 返回 `{"type":"delta"}`；`parseSseData` 返回 `undefined`（C-94） |
| P7 | `llm/stream.ts:18` 去掉 `{ stream: true }` | `tests/server/stream.test.ts` AC-6 | **2 failed / 4 skipped**，出现 `\uFFFD`（AC-6 被锁住） |
| P8 | 两段发言走同一个 reducer | 临时测试 | `text=第一段第二`、`firstDeltaAt=200`（C-89） |
| P9 | 两条 `SPEECH` 经 `messagesFor` → reducer | 临时测试 | 最终 `text=第一段`、`lastId=3`（C-86 / C-89） |

**恢复校验**：

```
$ md5 -q src/server/routes/stream.ts src/client/use-stream.ts src/server/llm/stream.ts
b6a4cf0da89f9063ef16428593c0e2b9
b2feb89232e76e42876d9c2e8809a985
6a2b4b64a53b3e454314db78e7812453

$ md5 -q /tmp/howl-rfc010-backup/stream.ts /tmp/howl-rfc010-backup/use-stream.ts /tmp/howl-rfc010-backup/llm-stream.ts
b6a4cf0da89f9063ef16428593c0e2b9
b2feb89232e76e42876d9c2e8809a985
6a2b4b64a53b3e454314db78e7812453

$ git status --porcelain
（空）

$ pnpm test
 Test Files  68 passed (68)
      Tests  552 passed (552)
```

临时探针测试文件已删除；仓库没有新增探针文件。

---

### 7. 结论

- **Overall Risk Level: High**
- **Summary**：前端纯 reducer 的方向符合 A 方案，AC-6 的 UTF-8 增量解码和 D-3 的单测都是有效的；但服务端没有「全做」——SSE 路由只把事件流一次性映射成 `done`，降级只有 helper、没有调用链，`DEGRADED` 甚至不能被 `applyEvent` / `project` 折叠。12 条 AC 里只有 AC-6 完全通过，AC-1 ~ 5 是单元 PARTIAL，AC-7 ~ 12 没有会红的端到端测试。
- **Blocking Issues**：C-85（`DEGRADED` 不能折叠 / 无产出）、C-86（SSE 路由全 `done` + 客户端丢后续 `done`）、C-87（降级无生产调用链 / AC-8 自证）、C-88（`Last-Event-ID` 窗口丢事件）、C-89（reducer 跨发言不重置）。
- **Improvement Suggestions**：C-90（D-2 回归锁）、C-91（`ARCH-2` 例外）、C-92（文档 / 测试计划 / §8.4 回写）、C-93（p95 采样口径）、C-94（`parseSseLine` 校验）、C-95（小项）。
- **Suggested status**：**`Changes requested`**。

---

### 8. Open conflicts（已登记到 `RFCS.md` §8.31）

- **C-91**：`RULES.md:127` 的 `ARCH-2`（`src/shared/` 只放类型与纯常量）vs `src/shared/stream.ts:33-50` 的运行时编解码。按权威顺序先记录冲突；建议 `/manage-changes` 扩展 C-13 / C-57 的例外，或把编解码移到 `src/server/`。
- **C-86（归属部分）**：RFC-010 §8.6 把「持续推送」归给 RFC-012，但 RFC-011 §2.3 / §3 的 `SseOutputChannel` 才是服务端通道，RFC-012 是界面。两处必须选一处，不能把服务端工作记到 UI RFC 上。
- **C-92**：RFC-010 §8.4 的 AC-8 / 9 / 10 / 11 / 12 PASS、§2.3 的「RFC-007 重试」、`TEST-STRATEGY.md` 的 RFC-010 计划、`README.md:11,36-38` 的状态互相不一致；本轮按「代码 + 实测」判，文档待回写。

## Round 2 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: High**

本轮只复核 Round 1 的五条阻塞（C-85 ~ C-89）与 C-86 的持续推送归属；C-90 ~ C-95 按用户要求不重查，状态保持 Round 1 的记录。

一句话：**C-85 已真正修好并有回归锁；C-86 只修了「下一段以 `thinking` / `delta` 开头」的客户端路径，路由仍然把每个可见事件映射成 `done`，Round 1 的 P9 可原样复现；C-87 / C-88 / C-89 都只修到「函数 / 分支存在」，没有修到「行为被端到端锁住」。** 服务端持续推送不是可选项，判断见 §3。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。HEAD `ec24536`，`git status --porcelain` 为空。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
TYPECHECK_EXIT=0

$ pnpm lint
> eslint .
LINT_EXIT=0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
✓ built in 65ms
vite v8.3.8 building ssr environment for production...
✓ 41 modules transformed.
dist/server/index.js  87.62 kB │ gzip: 29.33 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  68 passed (68)
      Tests  559 passed (559)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率来自 `tests/meta/coverage.test.ts` 生成的 `coverage/coverage-summary.json`（只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查核心循环 / 事件流 / 重放、服务端 SSE 与可见性、安全、测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / 首屏性能 / Playwright，因为 A 方案把界面留给 RFC-012，`tests/e2e/` 为空。HTTP 端点与事件流仍然检查，因为 `/api/games/:id/stream` 是本 RFC 的交付物。

**探针后的复跑**：所有变异探针从 `/tmp/howl-rfc010-r2-backup/` 的文件备份恢复（**没有使用 `git checkout`**），四处 `md5` 与备份逐一相同；临时探针文件已删除；`git status --porcelain` 为空；恢复后全量 `pnpm test` 复跑 **68 files / 559 tests 全绿**。没有 `git commit`。

---

### 1. 五条阻塞的复核

#### C-85 · `DEGRADED` 折叠 —— **关闭**

- `src/engine/apply.ts:90-93` 已增加 `DEGRADED` 分支，把席位追加到 `state.degradations`；`src/shared/domain.ts:119` 有字段；`tests/engine/replay.test.ts:292-301` 的「未实现事件」样本换成了真正不存在的 `NOT_A_REAL_EVENT`。
- `tests/server/stream.test.ts:176-200` 用真实 `GAME_STARTED` + 追加 `DEGRADED` 后 `replay()`，断言 `state.degradations === [2]`。**M3** 删掉 `apply.ts` 的 `DEGRADED` 分支后该用例 1 红——行为被锁住。
- 留有两条非阻塞尾巴（归入 C-92 / C-95）：`PAYLOAD_SCHEMAS`（`src/shared/schemas.ts:231-248`）仍没有 `DEGRADED`；`src/shared/domain.ts:118` 的「药水位」注释被 `degradations` 顶替，`potionsUsed` 失去了注释。`project()` 没有专门用例，但它与 `replay()` 共用 `applyEvent`，风险低。

#### C-86 · SSE 路由 / 客户端分段 / 持续推送 —— **仍 Open（阻塞）**

**① 客户端：`use-stream.ts:44` 仍会丢掉下一段发言的 `done`。**

```ts
if (state.phase === 'done' && message.type === 'done') return state;
```

这不是 Round 1 建议的「只在终结类消息上按 `<=` 判」：它按**阶段**判，而不是按**发言 id** 判。只要上一段已经 `done`，任何 id 更大的 `done` 都被吞掉。P-R2-A：

```
两个 done（id=3 "第一段"，id=9 "第二段"）
→ {"phase":"done","seat":1,"text":"第一段","lastId":3,"speechId":3,...}
```

新增的 C-89 用例（`tests/client/use-stream.test.ts:70-93`）只覆盖「新一段以 `thinking` 开头」和「新一段以 `delta` 开头」；`tests/client/use-stream.test.ts:44-52` 只覆盖「同一个 id 的 `done` 重放」。**没有任何用例覆盖「上一段 done 之后，下一段只有一个 done」**，而这正是当前路由实际发出的形状。

**② 路由：`routes/stream.ts:37-45` 仍把每一个可见事件都映射成 `done`，不读事件类型。**

P-R2-D（真实 `messagesFor`）：

```
SPEECH(seq=3,"第一段") / DEGRADED(seq=4) / SPEECH(seq=9,"第二段")
→ [{"type":"done","id":3,"seat":1,"text":"第一段"},
   {"type":"done","id":4,"seat":2,"text":""},
   {"type":"done","id":9,"seat":2,"text":"第二段"}]

经 streamReducer 后：
→ {"phase":"done","text":"第一段","lastId":3,"speechId":3,...}
```

`DEGRADED` 变成空文本 `done`（不是 `degraded`），`PHASE_CHANGED` / `DAY_STARTED` 同样变成空气泡。Round 1 的 P9 与 P4 都还能原样复现。AC-9 的「前端收到 `degraded`」、AC-2 的「done 之前至少 2 个中间态」、AC-4 的「thinking / speaking 可区分」在真实路由上都不成立。

**③ `thinking` / `delta` 根本没有生产源。**

- `src/server/llm/stream.ts` 的 `consumeStream` / `IncrementalDecoder` 只有测试调用；`src/server/llm/client.ts` 没有 `stream: true`，也没有 `reasoning_content` 的任何读取（全仓库 `grep` 零命中）。
- RFC-010 §3 的交付物写的是「`src/server/llm/stream.ts`：**流式调用**与增量解析」；当前文件只有「增量解析」，没有流式调用，也没有 OpenAI chunk → `StreamMessage` 的适配层。
- 因此 F18（Must）的「思考进度 + 逐字发言」在真实对局里没有实现点；reducer 的 `thinking` / `delta` 分支只在单测的合成消息上成立。

**④ 持续推送**：`routes/stream.ts:96` 用一次 `reply.send(...)` 写完补偿窗口；没有保持连接、没有订阅、没有「每收到一个 chunk 立刻转发」。详细归属判断见 §3。

#### C-87 · 降级编排 —— **仍 Open（阻塞，部分修复）**

**已修的部分：**

- `runTurn`（`src/server/llm/turn.ts:57-96`）确实做了「失败后重试 1 次 → 仍失败则写短句」。`tests/server/degrade.test.ts:116-137` 的「第一次失败、第二次成功」现在是真的两次调用，不再是传 `failed: false` 的自证。
- `tests/server/degrade.test.ts:166-190` 连续 4 轮、每轮 2 次调用，`calls === 8`；`canAttempt()` 恒 true。**M4** 把 `index < 2` 改成 `index < 1` 后该文件 3 红——重试与「第 4 次仍调用」被锁住。

**没修的部分：**

1. **真实失败模式会直接抛出，不会重试也不会降级。** `src/server/llm/client.ts:189` 的 `decide()` 在重试用尽后 `throw lastError`；`runTurn` 的 `last = await input.attempt()`（`turn.ts:64`）没有 `try/catch`。P-R2-CC：

   ```
   attempt 抛 Error('LlmError: 调用超时') → calls=1, runTurn rejected（没有第二次调用，没有降级）
   ```

   也就是说，`runTurn` 只适配「返回 `{ failed: true }`」的假客户端；真实调用方的契约是 `throw`。除非调用方每次自己包一层 catch，否则 AC-7/8 的失败路径不成立。这一层适配要么放进 `runTurn`，要么把它明确写成调用方义务并测试。

2. **硬超时预算没有在重试前检查，第二次尝试可以把 30 秒变成 60 秒。** `turn.ts:68-75` 的 `decideDegrade` 在两次 `attempt` **之后**才看 `now()`。P-R2-E：`limitMs=30_000`、每次 `attempt` 消耗 20 秒 →

   ```
   calls=2, attempts=2, clock=40_000, degraded=true
   ```

   真实 `decide()` 的 `AbortSignal.timeout(30_000)` 也是每次调用独立计时，所以「第一次 30 秒超时、第二次再 30 秒」会到 60 秒，违反 NFR-1 的「硬超时 30 秒后必须降级」。需要在每次重试前算剩余预算（或把 `AbortSignal` / `remaining` 传进 attempt），并补一条「第一次已用掉预算时不再重试」的用例。

3. **`degradeEvents` 不是可直接写入引擎的事件。** `turn.ts:98-110`：

   ```ts
   degradeEvents({ gameId: 'g', ts: 1, seat: 2, text: '我先过。', seq: 41 })
   → [{ type: 'DEGRADED', payload: { seat: 2 } },
      { type: 'SPEECH', payload: { seat: 2, text: '我先过。' } }]
   ```

   `gameId` / `ts` / `seq` 三个入参**完全没被使用**（seq=41 与 seq=99 的输出逐字相同），返回值缺 `gameId` / `seq` / `ts` / `visibleTo`，两个事件也没有 `seq` 与 `seq+1` 的区分。`tests/server/degrade.test.ts:139-164` 只断言 `['DEGRADED','SPEECH']`，没有把它喂给 `replay()` / `applyEvent()`，没有断言 `state.speech.spoken` 前进，也没有断言 seq 连续。Round 1 要求的「下一席位前进、seq 连续」仍未验收。**而且写回路径也不存在**：`GameRegistry` 只有 `submit(action)`（`src/server/store/game-registry.ts:178`），没有追加原始事件的入口；降级短句也没有走 `SPEAK` action / `toAction`。即使 helper 返回完整 envelope，当前也没有把它写进 record 的 API。

4. **仍没有生产调用者，且没有按 Round 1 允许的方式记录交接。** `grep runTurn src` 只命中定义本身；RFC-011 的 orchestrator 还没开工。Round 1 说「如果本 RFC 不做编排，就把它明确交给 RFC-011 并在 §8.6 / §8.4 如实记录」；当前 §8.4 仍把 AC-10 写成 `PASS（事件已在 RFC-005 定义）`，§8.6 没有提到 `runTurn` / RFC-011，`RFCS.md` §3 的依赖表里 RFC-010 仍然没有后继。代码接缝可以接受，**声明不能接受**。

5. 次要：`runTurn` 自己重试 1 次，而 `decide()` 的 `maxRetries` 默认也是 1；若调用方自然地把 `decide` 包成 `attempt`，一次发言最多 4 次调用，不是 AC-8 的「重试 1 次」。需要明确「重试只能有一层」，并在文档 / 测试里固定。

#### C-88 · `Last-Event-ID` 超窗信号 —— **仍 Open（阻塞，部分修复）**

**代码逻辑本身是对的：**

- `routes/stream.ts:73-87` 先算窗口起点，`lastEventId < oldestInWindow` 时返回 `SNAPSHOT_REQUIRED`。P-R2-B：`last-event-id: 50` → body 为 `id: 50\ndata: {"type":"error","id":50,"message":"SNAPSHOT_REQUIRED"}`；P-R2-B2：`last-event-id: 100` → 200 帧，第一条 `id: 101`。不再静默丢 51..100。

**两个问题：**

1. **测试没有打到路由。** `tests/server/stream.test.ts:202-232` 只调用 `messagesFor`，然后自己算 `windowStart` / 断言 `50 < 101`；它没有注入 `Last-Event-ID`、没有调 `registerStreamRoutes`、没有读响应。**M1** 把整个 `if (hasGap) { ... }` 删掉后 `tests/server/stream.test.ts` **8/8 全绿**。按 TEST-1，这不是回归锁。
2. **`SNAPSHOT_REQUIRED` 的响应 MIME 是 `text/plain`。** `reply.header('content-type', 'text/event-stream')`（`:91-94`）在 gap 分支之后才设置；gap 分支直接 `reply.send(frame)`，P-R2-B 实测：

   ```
   content-type: text/plain; charset=utf-8
   body: id: 50\ndata: {"type":"error","id":50,"message":"SNAPSHOT_REQUIRED"}\n\n
   ```

   浏览器 `EventSource` 收到非 `text/event-stream` 会中止连接，`SNAPSHOT_REQUIRED` 根本到不了客户端 reducer。修法：把 `content-type` / `cache-control` 头移到 gap 分支之前，并用 `app.inject` 断言 header 与 body。

3. 附带一个策略问题：300 条可见事件、**没有** `Last-Event-ID` 的新连接会得到 `id: 0 ... SNAPSHOT_REQUIRED`（P-R2-B3），而不是最近 200 条。Q-010-2 只写了「断线超出窗口」，没写「新连接」；如果这是有意的（新连接先拉 `GET /api/games/:id` 快照），请写进 §2.2 / §8.6 并补用例；如果不是，需要区分「无 Last-Event-ID」与「有但超窗」。

#### C-89 · 客户端跨发言重置 —— **仍 Open（阻塞，部分修复）**

- `text` / `firstDeltaAt` 的跨发言重置在「`thinking` 开头」和「`delta` 开头」两条路径上已修：P-R2-A2 的第二段 `text` 是 `乙`、`firstDeltaAt` 是 300；**M5** 把 `text: (sameSpeech ? state.text : '') + message.text` 改成 `state.text + message.text` 后 `tests/client/use-stream.test.ts` 1 红。这部分有效。
- **`sawThinking` 仍然跨发言保留。** `use-stream.ts:48-51` 的 `base` 只在 `message.type === 'thinking'` 时重置；`delta` / `done` / `degraded` 的新发言分支都不重置。P-R2-A2：

  ```
  第一段 thinking(id=1) → delta(id=1) → done(id=1)
  第二段 delta(id=2, 没有 thinking)
  → {"phase":"speaking","text":"乙","firstDeltaAt":300,"sawThinking":true}
  ```

  AC-4 的「当前这段发言是否经历过思考」从第二段起就是错的；RFC-012 若用 `sawThinking` 决定是否显示「思考过」的标识，会显示假阳性。
- `done` 分支（`use-stream.ts:76-84`）也没有重置 `sawThinking` / `firstDeltaAt`；对于「只有 done、没有 delta」的发言（恰好是当前路由的形状），`firstDeltaAt` 会停在上一段。`use-stream.ts:81` 还有一个死三元：`state.speechId === message.id ? message.text : message.text`，两个分支相同。
- 补测：① 上一段 `thinking+delta+done`，下一段**只有 delta**，断言 `sawThinking === false`；② 上一段有 delta，下一段**只有 done**，断言 `firstDeltaAt` 被重置（或明确 null 的语义）。

---

### 2. 逐条验收标准（本轮受影响的部分）

> `PASS` 只给「有测试会在行为退化时变红」的项；手工项按 D-6 记录。

| AC | 证据 | 判定 |
|---|---|---|
| 1 | reducer 的 `thinking` / 首 `delta` 口径存在；但服务端没有首事件时间，`thinking` 没有生产源；per-speech `firstDeltaAt` 只在 thinking/delta 开头时正确 | **PARTIAL** |
| 2 | 路由不发 `delta`；只有 `done`；第二段 `done` 被 `:44` 丢掉（P-R2-D）；50 字中间态没有测试 | **FAIL** |
| 3 | 真实 p95 是手工项（D-6，接受）；当前没有可采样的服务端时间点 | **PARTIAL（记录）** |
| 4 | `phase` 可区分，但真实流里没有 `thinking`；`sawThinking` 跨发言不重置（P-R2-A2） | **FAIL** |
| 5 | 窗口信号逻辑正确，但测试没打到路由（M1 全绿）；error 帧 MIME 错；第二段 `done` 丢失 | **FAIL** |
| 6 | 逐字节中文解码；Round 1 的 P7 已锁住 | **PASS** |
| 7 | `decideDegrade` 的超时判定有单测；`runTurn` 没有超时用例，且重试可在 30 秒后再等一轮（P-R2-E）；`DEGRADED` 没有生产产出 | **NEEDS WORK** |
| 8 | `runTurn` 的「失败→成功」是真重试（M4 锁住）；但真实 `decide()` 抛错时直接 reject（P-R2-CC） | **PARTIAL** |
| 9 | 路由把 `DEGRADED` 映射成空 `done`，客户端收不到 `degraded`（P-R2-D） | **FAIL** |
| 10 | `degradeEvents` 不是可直接写入引擎的事件；没有 `speech.spoken` / seq 连续性测试；没有调用者 | **FAIL** |
| 11 | `DEGRADED` 可 replay 且状态累计席位；但没有测试把事件对应到轮次，`degradations` 只记席位不记轮次 | **PARTIAL** |
| 12 | 4 轮 × 2 次调用，`canAttempt` 恒 true（M4 锁住重试） | **PASS** |

> TEST-STRATEGY 把 AC-7/8/9/10/11/12 标成 `Should`；即便如此，本轮仍把 C-87 列为阻塞，因为 §8.4 把 AC-10 写成 PASS、而 F19 的核心路径（真实失败 → 降级 → 推进）没有被任何测试端到端验证。

---

### 3. C-86 的服务端持续推送，是否必须在本 RFC 内完成？

**判断：必须在本 RFC 内完成「服务端把增量推给浏览器的能力」；「谁生产这个增量」的实现（`SseOutputChannel` + orchestrator）可以放在 RFC-011。把整件事记到 RFC-012 是不成立的。**

理由，按权威顺序：

1. **RFC-010 的正文与 AC 就是规范。** §2.1（`RFCs/RFC-010...:21-28`）写「THINKING 一开始就向前端推一个 `thinking` 事件」「正文到达后逐字推送」；§2.2（`:30-35`）定义端点、事件类型和 `Last-Event-ID`；§4（`:65-67`）要求 `delta` 不写入事件流、但要在 `done` 前到达；§6（`:89`）要求「每收到一个 chunk 必须立刻转发，不攒批」。AC-1 / 2 / 4 / 5 / 9 全部依赖这条实时链路。一次性 `reply.send` 无法满足其中任何一条：`delta` 按 §4 不落事件流，路由读 `record.events` 永远读不到它。
2. **用户批准的 A 方案是「服务端全做」。** §8.1（`:105-109`）的记录是「先做服务端（SSE、流式解析、降级），前端做成不依赖 DOM 的纯状态机并单测；界面留到 RFC-012」。被推迟的只有**界面**，不是服务端 SSE。§8.6 把「真实 SSE 长连接」记成 RFC-012，与 §8.1 的批准范围相矛盾。
3. **归属也写错了。** RFC-011 §2.3（`RFCs/RFC-011...:44-58`）明确 `SseOutputChannel` 是「把增量推到 RFC-010 的 SSE 端点」，交付物是 `src/server/channels/sse.ts`；RFC-012 是界面（`SpeechFeed.tsx` 等），它不负责服务端通道。服务端端点的实时能力属于 RFC-010，生产侧通道属于 RFC-011；把两者一起推给 RFC-012，既不符合 RFC-010 的 AC，也不符合 RFC-011 的交付物定义。
4. **依赖表没有交接记录。** `RFCS.md` §3 里 RFC-010 的直接后继是「—」，RFC-011 的直接前置只有 005 / 007。如果正式把持续推送交给 RFC-011，就必须把 RFC-011 加入 RFC-010 的后继 / RFC-010 加入 RFC-011 的前置，并同步 RFC-010 §3 / §5 / §8.4 与 `TEST-STRATEGY.md`。只在 §8.6 写一句「留到 RFC-012」不是交接，是未记录偏离（`DOC-1`）。
5. **可行的最小切分**（既不越到 RFC-011 的 orchestrator，又能验收 AC）：
   - RFC-010：`src/server/llm/client.ts` 的流式调用（`stream: true`）+ `reasoning_content` / content 增量映射；`src/server/llm/stream.ts` 的 OpenAI chunk → `StreamMessage` 适配；`src/server/routes/stream.ts` 的保持连接 / 订阅 / 按 chunk 写帧；测试用 stub 生产者覆盖 `thinking` → `delta` → `done`、`DEGRADED` → `degraded`、`Last-Event-ID` 续传。
   - RFC-011：`SseOutputChannel` 把 orchestrator 的增量交给 RFC-010 的端点/订阅；玩家输入与通道抽象。
   - 这样 RFC-010 不依赖 orchestrator 就能验收「`done` 前至少有 2 个中间态」「`thinking` / `speaking` 可区分」「`degraded` 到达」「断线不重不漏」。
6. **如果产品负责人确实要推迟**：这属于需求/验收范围变更，按 `AGENTS.md` 硬规则 6 走 `/manage-changes`，正式改 RFC-010 的 AC / 交付物 / 依赖表，并把 RFC-010 的状态留在 `Changes requested` 或 `Spec changed`；不能在 §8.4 继续标 PASS 后把 RFC 标成 `Reviewed`。

**一句话回答**：服务端持续推送必须在本 RFC 内完成「端点能实时把增量推给浏览器」这一半；只把 `SseOutputChannel` / orchestrator 放 RFC-011 是可以的，但 RFC-010 必须留下可被它推送的实时端点、适配层和测试。当前一次性 `reply.send` + 没有 `thinking` / `delta` 生产源的实现不满足这条。

---

### 4. 非阻塞发现与未重查项

- **C-90（未重查，仍非阻塞）**：`routes/stream.ts:35` 仍用 `isVisibleTo(event, seat, state)` 对全部历史做最终状态判定；`wolves` / `self:<n>` 分支仍没有回归锁（Round 1 的 P1）。建议复用 `GameRegistry.visibleEventsOf`。
- **C-91（未重查，仍非阻塞）**：`src/shared/stream.ts:33-50` 的运行时编解码仍扩大 `ARCH-2` 例外，未登记到 `RULES.md`。
- **C-92（未重查，仍非阻塞；本轮新增两处证据）**：`TEST-STRATEGY.md:3` 仍引 `RFCS.md v2.65`，`:302-312` 的 RFC-010 计划仍全是 `proposed` 且文件名与实际不符（`sse.test.ts` / `replay-degrade.test.ts` / `stream.spec.ts` 不存在；`stream.test.ts` / `use-stream.test.ts` 未登记）；`README.md:9-13,36-40` 仍写「7 Reviewed / RFC-008 等待评审」；RFC-010 §8.4 仍把 AC-10 / 11 写成 PASS；`PAYLOAD_SCHEMAS` 仍缺 `DEGRADED`。
- **C-93（未重查，仍非阻塞）**：p95 的服务端首事件时间仍未记录；`streamReducer` 的 `now` 仍是第三参数（`useReducer` 下会恒为 0），需要把 `receivedAt` 放进 action 或由外层记录；没有 per-speech 样本数组。
- **C-94（未重查，仍非阻塞）**：`src/server/llm/stream.ts:36-52` 的 `parseSseLine` 仍只检查 `type`，绕过 `StreamMessageSchema`。如果按 §3 的切分补上流式调用，这条会在生产路径上被放大，建议一起修。
- **C-95（未重查，仍非阻塞；新实例）**：`src/shared/domain.ts:118` 的注释错位；`src/client/use-stream.ts:81` 的死三元；`src/server/llm/turn.ts:98-110` 的未使用入参；`markUnstable` 仍硬编码 `3`。

---

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **FAIL**

- 12 条 AC 中 AC-6 完全通过，AC-12 通过；AC-1 / 3 / 11 是 PARTIAL；AC-2 / 4 / 5 / 9 / 10 失败；AC-7 / 8 仍缺真实失败路径与超时预算。
- 缺功能：服务端流式调用（`stream: true`）、`reasoning_content` 映射、`thinking` / `delta` / `degraded` 的产出与路由映射、实时 SSE 订阅、`degradeEvents` 的引擎可写入性、`runTurn` 的异常 / 超时处理。
- 多做的部分：`messagesFor` 继续把非发言事件映射成空 `done`，这是协议之外的语义，会在界面上产生空气泡。

#### 5.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：`src/engine/` 没有新增 UI / server / 网络依赖。 |
| `ARCH-2` | **NEEDS WORK**：`src/shared/stream.ts` 的运行时编解码仍未登记（C-91）。 |
| `ARCH-4` | **PASS**：降级决策仍是纯函数；`runTurn` 的时钟由调用方注入。 |
| `DATA-1` | **PASS**：SSE 消息的 `id` 取事件 `seq`；`DEGRADED` 折叠后 `seq` 仍由 `applyEvent` 统一推进。 |
| `DATA-3` | **PASS（本轮修复）**：`DEGRADED` 可 replay；M3 删掉分支会红。 |
| `API-1` | **PARTIAL**：`StreamMessageSchema` 在 shared；`parseSseLine` 仍绕过它（C-94）。 |
| `API-2` | **PARTIAL**：`id === seq` 只在 `done` 上成立；`thinking` / `delta` / `error` 的生产路径缺失。 |
| `TEST-1` | **FAIL**：C-88 的修复没有会红的测试（M1）；C-87 的引擎推进 / seq 连续没有测试；C-86 的第二段 `done` 没有测试。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未因本 RFC 下降。 |
| `DOC-1` | **FAIL**：§8.4 的 AC-10 / 11 PASS、§8.6 的 RFC-012 归属、§8.7 的「已修复」与实测不符。 |
| `AI-3` / `AI-7` | **PASS（未改）**：本 RFC 没有改调用超时 / 重试配置；但 `runTurn` 的重试与 `decide()` 的 `maxRetries` 叠加风险见 C-87。 |
| `SEC-5` | **PASS（数据面）**：SSE 只发可见事件，没有直接序列化完整 `GameState`；会话检查仍在（`routes/stream.ts:52-57`）。 |

#### 5.3 SECURITY —— **PASS**

- 路由先 `resolveSession` 再检查 `session.gameIds.includes(record.gameId)`，没有会话不能读别人的局。
- 可见性由 `isVisibleTo` 统一判定；没有手写 `wolves` 规则；当前 fixture 下没有发现泄漏。
- `SNAPSHOT_REQUIRED` 帧只回显客户端提供的 `Last-Event-ID`，不泄漏服务端状态。
- 没有新增密钥、日志或错误响应里的敏感数据；SSE 的 `data` 是 `JSON.stringify`，换行被转义，不能注入帧。
- 缺口仍是回归锁：D-2 的 `wolves` / `self:<n>` 用例不存在（C-90，未重查）。

#### 5.4 PERFORMANCE —— **NEEDS WORK**

- 一次性 `reply.send` 每次重连都跑 `registry.stateOf(record)`（完整 replay）+ `messagesFor` 全量过滤；`EventSource` 自动重连会把「历史回放」变成每几秒一次的 O(n) 重算。真正的实时推送没有，所以 p95 无法测。
- `consumeStream` 每 chunk 立即回调，本身不攒批；但它没有生产调用者。
- 没有新增 LLM / 数据库 / 网络调用；`runTurn` 的重试最多 2 次（或 4 次，若与 `decide()` 叠加），需要明确的预算。

#### 5.5 MAINTAINABILITY —— **NEEDS WORK**

- `use-stream.ts` 的 `phase === 'done'` 去重与 `speechId` 语义脱节；`done` 分支有死三元；`sawThinking` 的重置分散在 `base` / `delta` / `done` 三处且不一致。
- `routes/stream.ts` 的 `messagesFor` 用 `payload as { seat?; text? }` 与 `as never` 绕过事件 payload 类型；仍然重复 `visibleEventsOf` 的过滤。
- `turn.ts` 的 `degradeEvents` 入参 / 返回类型与真实 `GameEvent` 脱节；`RunTurnInput` 没有超时 / 取消信号。
- 测试计划与实现文件名脱节（C-92）；`tests/server/stream.test.ts:202-232` 的「窗口」用例是常量 / 算术自证。
- 正向：C-85 的折叠与 M3 锁、`runTurn` 的重试与 M4 锁、C-89 的 `text` / `firstDeltaAt` 与 M5 锁都是有效的；`IncrementalDecoder` 的 `{ stream: true }` 注释与 AC-6 的逐字节测试仍然可靠。

---

### 6. 变异探针与恢复

备份在 `/tmp/howl-rfc010-r2-backup/`，覆盖 `src/server/routes/stream.ts`、`src/client/use-stream.ts`、`src/server/llm/turn.ts`、`src/engine/apply.ts`。每个探针用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。

| # | 注入 / 探针 | 跑什么 | 结果 |
|---|---|---|---|
| P-R2-A | 两个 `done`（id 3 / id 9）经 `streamReducer` | 临时测试 | `text=第一段`、`lastId=3`（C-86 第二段 `done` 被吞） |
| P-R2-A2 | `thinking`+`delta`+`done` 后，新一段只有 `delta` | 临时测试 | `text=乙`、`firstDeltaAt=300`、`sawThinking=true`（C-89） |
| P-R2-B | 300 条可见事件、`Last-Event-ID: 50` 调真实路由 | 临时测试 | body 为 `SNAPSHOT_REQUIRED`，但 `content-type: text/plain; charset=utf-8`（C-88） |
| P-R2-B2 | 同上、`Last-Event-ID: 100` | 临时测试 | 200 帧，首帧 `id: 101`（窗口逻辑正确） |
| P-R2-B3 | 300 条可见事件、无 `Last-Event-ID` | 临时测试 | `id: 0 ... SNAPSHOT_REQUIRED`（策略待定） |
| P-R2-CC | `runTurn` 的 attempt 抛错；`degradeEvents` seq 41 vs 99 | 临时测试 | `calls=1` 且 rejected；两次输出完全相同（C-87） |
| P-R2-D | 真实 `messagesFor`：`SPEECH` / `DEGRADED` / `SPEECH` → reducer | 临时测试 | 3 条 `done`；`DEGRADED` 空文本；最终 `text=第一段`、`lastId=3`（C-86） |
| P-R2-E | `limitMs=30_000`、每次 attempt 20 秒 | 临时测试 | `calls=2`、`clock=40_000`、`degraded=true`（C-87 超时预算） |
| M1 | 删掉 `routes/stream.ts:80-87` 的 `hasGap` 分支 | `tests/server/stream.test.ts` | **8/8 全绿**（C-88 未被锁） |
| M3 | 删掉 `apply.ts:90-93` 的 `DEGRADED` 分支 | `tests/server/stream.test.ts` | **1 failed / 7 passed**（C-85 被锁） |
| M4 | `turn.ts:62` 的 `index < 2` 改成 `index < 1` | `tests/server/degrade.test.ts` | **3 failed / 9 passed**（重试被锁） |
| M5 | `use-stream.ts:70` 去掉 `sameSpeech ? '' : ...` 的重置 | `tests/client/use-stream.test.ts` | **1 failed / 6 passed**（`text` 重置被锁） |

**恢复校验**：

```
$ md5 -q src/server/routes/stream.ts src/client/use-stream.ts src/server/llm/turn.ts src/engine/apply.ts
faa56ac3f4a9964124601575408b7fd4
0496fc460c0e726340cdee6572304563
8ac9ee7d841bd37064002c1892bd4780
a3d30bb6e091ee29cfff48acec20c46f

$ md5 -q /tmp/howl-rfc010-r2-backup/stream.ts /tmp/howl-rfc010-r2-backup/use-stream.ts /tmp/howl-rfc010-r2-backup/turn.ts /tmp/howl-rfc010-r2-backup/apply.ts
faa56ac3f4a9964124601575408b7fd4
0496fc460c0e726340cdee6572304563
8ac9ee7d841bd37064002c1892bd4780
a3d30bb6e091ee29cfff48acec20c46f

$ git status --porcelain
（空）

$ pnpm test
 Test Files  68 passed (68)
      Tests  559 passed (559)
```

临时探针文件 `tests/server/__r2-probe.test.ts` / `tests/server/__r2-timeout-probe.test.ts` 已删除；仓库没有新增探针文件。

---

### 7. 结论

- **Overall Risk Level: High**
- **Summary**：C-85 已修好并有回归锁；C-87 / C-88 / C-89 的代码接缝存在，但关键行为（真实 `decide()` 抛错、30 秒硬超时预算、路由超窗响应、`sawThinking` 跨发言）都没有端到端测试，C-88 的修复在 M1 下完全不受保护。C-86 是最大的缺口：路由仍把每个可见事件变成 `done`，`DEGRADED` 变成空 `done`，第二段 `done` 被客户端吞掉，且没有 `thinking` / `delta` 的生产源；服务端持续推送被错误地记到 RFC-012，而不是 RFC-010 的端点 + RFC-011 的通道。
- **Blocking Issues**：C-86（路由映射 / 第二段 `done` / 实时流与归属）、C-87（真实失败、超时预算、`degradeEvents` 可写入性、未记录的 RFC-011 交接）、C-88（测试未打到路由、`SNAPSHOT_REQUIRED` MIME）、C-89（`sawThinking` / done-only 重置）。
- **Improvement Suggestions**：按 §3 的最小切分补实时端点；把 `use-stream.ts:44` 改成按 `speechId` 去重并在任何新发言起点重置 `sawThinking` / `firstDeltaAt`；把 SSE 头移到 gap 分支之前；让 `degradeEvents` 返回完整 `GameEvent[]` 并用真实 `DAY_SPEECH` 状态断言 `speech.spoken` + `seq`；让 `runTurn` catch 异常并在每次重试前检查剩余预算；补 `DegradedPayloadSchema`、更新 `TEST-STRATEGY.md` / `README.md` / §8.4。
- **Suggested status**：**`Changes requested`**。

---

### 8. Open conflicts（登记到 `RFCS.md` §8.31 Round 2 段）

- **C-86 归属**：RFC-010 §8.6 把持续推送记给 RFC-012；RFC-011 §2.3 / §3 说 `SseOutputChannel` 才是把增量推到 RFC-010 端点的那一层；RFC-012 是界面。本轮按「RFC-010 端点实时能力 + RFC-011 生产通道」判，反对整件事记到 RFC-012。若正式改派，走 `/manage-changes` 并更新依赖表。
- **C-87 交接**：RFC-010 §8.4 把 AC-10 写成 PASS，但 `runTurn` / `degradeEvents` 没有生产调用者，`RFCS.md` §3 里 RFC-010 也没有后继。按「代码 + 实测」判为未验收；若把调用方交给 RFC-011，必须把 RFC-011 加入依赖并改 §8.4 / §8.6。
- **C-88 新连接**：Q-010-2 只规定「断线超出窗口」；当前实现把无 `Last-Event-ID` 的新连接也判成 `SNAPSHOT_REQUIRED`。本轮按保守解释接受，但要求写进协议或区分两种情形。
- **C-92**：`TEST-STRATEGY.md` / `README.md` / RFC-010 §8.4 与实现仍不一致；本轮按代码 + 实测判，文档待回写。

## Round 3 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: High**

本轮只复核 Round 2 的四条阻塞（C-86 / C-87 / C-88 / C-89）与用户点名的四项修复。C-85 已于 Round 2 关闭；C-90 ~ C-95 是非阻塞项，本轮不重查（状态保持 Round 1 / 2 的记录）。

一句话：**C-88 的两条阻塞真正关闭了；C-87 的「接住抛错」和「真实 `EventEnvelope`」成立，但「整体预算」仍不成立；C-86 只修好了「实时管道本身」，补偿 / 重连路径仍把每个可见事件映射成 `done`、客户端仍吞掉第二段 `done`，按路由真实回放后客户端一条发言都看不到；C-89 的 `sawThinking` 只在以 delta 开头的新发言上重置，done-only 的新发言仍保留上一段，且这条修复没有测试锁。**

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。HEAD `066f554`，`git status --porcelain` 为空。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
TYPECHECK_EXIT=0

$ pnpm lint
> eslint .
LINT_EXIT=0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ built in 77ms
vite v8.3.8 building ssr environment for production...
✓ 42 modules transformed.
dist/server/index.js  89.85 kB │ gzip: 29.94 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  68 passed (68)
      Tests  564 passed (564)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率来自 `tests/meta/coverage.test.ts` 生成的 `coverage/coverage-summary.json`（只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查核心循环 / 事件流 / 重放、服务端 SSE 与可见性、安全、测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / 首屏性能 / Playwright，因为 A 方案把界面留给 RFC-012，`tests/e2e/` 为空。HTTP 端点与事件流仍然检查，因为 `/api/games/:id/stream` 是本 RFC 的交付物。

**探针后的复跑**：所有探针都是独立临时测试文件，没有改源码（本轮只做了两次变异 M1 / M2）；M1 / M2 改过的文件从 `/tmp/howl-rfc010-r3-backup/` 的文件备份恢复（**没有使用 `git checkout`**），四处 `md5` 与备份逐一相同；临时探针文件已删除；`git status --porcelain` 为空；恢复后全量 `pnpm test` 复跑 **68 files / 564 tests 全绿**。没有 `git commit`。

---

### 1. C-86 · SSE 实时流 —— **仍 Open（阻塞）**

本轮新增的 `StreamBus` + `PassThrough` **确实把「连接建立之后的实时推送」做出来了**，这是相对 Round 2 的实质进步；但 C-86 的四条旧缺口只关掉了「没有长连接」这一条，另外三条仍在，并新增一条协议级阻塞（C-96）。

#### ① 已修：连接建立后的增量推送

- `src/server/stream/bus.ts:24-85`：`publish` / `subscribe` / `replay` / `end`，200 条窗口。
- `src/server/routes/stream.ts:67-103`：`content-type: text/event-stream` 先设置；`PassThrough` 保持连接；先补 committed、再补 bus 增量（`:82-86`），最后 `subscribe`（`:88-90`）；`request.raw.on('close')` 清理订阅（`:98-101`）。
- `tests/server/stream.test.ts:245-273`：连接后 `bus.publish` 四条消息，断言响应里 `types === ['thinking','delta','delta','done']`。这条用例确实覆盖了「端点能把连接建立后的增量写出去」，Round 2 的「`delta` 按 §4 不落事件流，读 `record.events` 永远读不到」这一半已解决。

#### ② 仍 Open：补偿 / 重连路径没有把 committed 与 bus 增量合并好（P3）

`routes/stream.ts:81-86` 的顺序是「先写全部 committed，再写全部 bus replay」。当 bus 里同一段发言的增量与 committed 里的 `done` 共享同一个 `seq`（D-3）时，重连会先收到 `done`、再收到 `thinking` / `delta`。

P3（真实对局 + 真实 SPEECH seq 15，bus 里发布同 seq 的 `thinking` / 首字 `delta`，带 `Last-Event-ID: 14` 重连）：

```
messages= [["done",15],["thinking",15],["delta",15]]
经 streamReducer 后：
{"phase":"speaking","seat":2,"text":"第","firstDeltaAt":300,"lastId":15,"speechId":15,"sawThinking":true}
```

客户端最终停在 `speaking`，正文只有「第」——完整发言被 committed 的 `done` 写过一次，又被总线增量冲掉。若生产者把 `done` 也发布到总线（bus.ts 的文件注释明确说 `done` 也走总线），则 committed `done` 与总线 `done` 是同一 id 的重复消息；`use-stream.ts:44` 的 phase 去重会让结果取决于消息顺序，而不是协议。

这不是「多收几条」的小问题：**AC-5 的「不重复、不丢失」在这条真实重连路径上不成立**，Round 1 的 P9 / Round 2 的 P-R2-D 仍可复现。

#### ③ 仍 Open：路由继续把每一个可见事件映射成 `done`（P4）

`routes/stream.ts:30-45` 没有读 `event.type`，`SPEECH` / `DEGRADED` / `DAY_STARTED` / `PHASE_CHANGED` 一律变成 `done`，文本取 `payload.text ?? ''`。

P4（真实对局 events + 追加一条 `DEGRADED` seq 16）：

```
last = {"type":"done","id":16,"seat":2,"text":""}
```

`DEGRADED` 仍然到不了客户端的 `degraded` 分支，AC-9 的「降级时前端收到 `degraded`」在历史补偿路径上仍不成立；`DAY_STARTED` 等非发言事件会产出空文本 `done`，把客户端提前置为 `done`（这正是 Round 1 / Round 2 指出的形状）。

`tests/server/stream.test.ts:117-119` 的期望集合是「全部 public 事件的 seq」，它**恰好把「每个事件都是 done」这个错误映射锁成了回归基线**；改成正确的按类型映射时，这条用例会先红。修路由映射时必须同步改这条断言。

#### ④ 仍 Open：客户端仍吞掉下一段 `done`（P1 / P10）

`src/client/use-stream.ts:43-44`：

```ts
if (state.lastId !== null && message.id < state.lastId) return state;
if (state.phase === 'done' && message.type === 'done') return state;
```

P1：

```
done(id=3,"第一段") → done(id=9,"第二段")
→ {"phase":"done","seat":1,"text":"第一段","lastId":3,...}
```

P10（走真实路由、真实一局、8 条已提交 `SPEECH`、无 `Last-Event-ID`）把响应逐条喂给 reducer：

```
P10 state= {"phase":"done","seat":1,"text":"","firstDeltaAt":null,"lastId":12,...}
```

**刷新的客户端一条发言都看不到**：第一条可见事件（空文本 `done`）就把 `phase` 置为 `done`，之后所有 `done` 被 `:44` 吞掉。新增的 C-86 实时用例用 `last-event-id: 9999` 跳过了全部 committed，正好绕开了这条路径；仓库里没有任何用例同时覆盖「路由补偿 + reducer 应用」。

修法：终结类的去重改为按「当前发言 id」的 `<=` 判（同一 id 的重复 `done` 丢弃），下一段更大 id 的 `done` 必须应用；同时修路由映射（③），两者缺一，刷新页面仍然看不到历史发言。

#### ⑤ 仍 Open：生产侧没有发布者，文档归属仍自相矛盾

- 全仓库 `grep bus.publish src/` **零命中**；`publish` 的调用者只有 `tests/server/stream.test.ts:258-261,281`。
- `src/server/llm/client.ts` 仍没有 `stream: true` / `reasoning_content`；`src/server/llm/stream.ts` 的 `consumeStream` 仍只有测试调用；`runTurn` 也没有调用者。也就是说，真实对局里 SSE 端点建立后，除 committed 历史外没有任何增量会被 publish。
- RFC-010 §8.6 仍写「真实 SSE 长连接 | 路由用 `reply.send` 一次写完… | RFC-012」——这句话现在与代码和 §8.8 都相反；`RFCS.md:74` 的依赖表里 RFC-010 的直接后继仍是「—」，RFC-011 没有登记为接收生产侧 / 调用 `runTurn` 的 RFC。§8.8 的散文提到「RFC-011 的 `SseOutputChannel` 才是生产侧落点」，但这没有同步到 §8.6 / §3 / `RFCS.md`，按 `DOC-1` 仍是未记录的交接。
- §8.4 的 AC-2 / 4 / 9 仍写 PASS，与 P1 / P3 / P4 / P10 相反。

**C-86 结论**：端点的「实时能力」这一半已经交付，但「补偿与实时合并」「按类型映射」「客户端不吞下一段」「生产侧 / 交接记录」仍未完成。按 TEST-1，至少还缺一条 route → reducer 的集成用例；P10 就是它应该锁住的行为。

#### C-96（本轮新增，阻塞）· 当前发言中途断线会丢掉剩余 delta —— D-3 与 AC-5 冲突

D-3 规定同一条发言的多个 `delta` **共享同一个 `id`**（该发言事件的 `seq`）。但路由的重连续传按 `message.id > lastEventId` 过滤（`routes/stream.ts:82-86`、`bus.ts:53-60`），客户端的 `lastEventId()` 返回的就是这个 `lastId`。

P11（真实对局 SPEECH seq 15，bus 发布 `thinking` + 首字 `delta` id 15，带 `Last-Event-ID: 15` 重连）：

```
body= "id: 23\ndata: {\"type\":\"done\",\"id\":23,...}\n\n"
ids= [23]
```

**id 15 的所有增量（包括后续 `delta` 和 `done`）都被过滤掉**；客户端停在半句话上，直到下一条更大 id 的事件把页面改写成别的形状。这是 AC-5 的「不丢失」在「断线发生在发言中途」时的直接反例，而现有用例只测了「从最后一条 id 重连返回空」。

这是规范级冲突：AC-5 / API-2 说「每条消息 id 等于对应事件的 seq，从下一个 seq 继续」，D-3 说「多个 delta 共享 seq」。两者在「发言中途断线」下不能同时满足。修法二选一（并走 `/manage-changes` 或记录为正式偏离）：

1. 给每个 `delta` 一个单调递增的 SSE id（例如 `seq * 1000 + chunkIndex`），`done` 用该发言的 seq；但这样 AC-5 / API-2 的「id === seq」需要改写。
2. 重连时对「当前未完成发言」从发言起点重放增量，并在协议里给客户端一个「从零重放该发言」的信号；客户端不能盲目拼接，必须按信号重置该发言的 `text`。

不能只靠「id 相同就过滤」——这正是当前实现丢增量的原因。

---

### 2. C-87 · 降级编排 —— **仍 Open（阻塞，两个子项已修）**

#### 已修（本轮验证通过）

- **接住抛错**：`src/server/llm/turn.ts:64-70` 的 `try/catch` 把 `attempt` 抛出的异常当失败；`tests/server/degrade.test.ts:193-233` 覆盖「第一次抛错、第二次成功」和「两次都抛错」。
- **`degradeEvents` 返回真实事件**：`turn.ts:108-133` 返回带 `gameId` / `seq` / `ts` / `visibleTo` / `payload` 的 `EventEnvelope[]`，`seq` 为 `seq` 与 `seq + 1`。P5 把它接到真实 `replay()`：

  ```
  seq= 16 spoken= [2] degradations= [2]
  ```

  说明这两条事件确实可以被引擎折叠、发言 cursor 前进，Round 2 的「不是可直接写入引擎的事件」这一子项成立。

#### 仍 Open 1：整体预算没有真正封顶（P6）

`turn.ts:71-75` 只在一次**失败之后**检查 `now() - startedAt > limitMs`，然后决定是否重试。它没有把剩余预算传给 `attempt`，也没有在 `startedAt + limitMs` 处中止。

P6（`limitMs = 30_000`，每次 `attempt` 消耗 20 秒）：

```
calls= 2 clock= 40000 degraded= true
```

30 秒硬上限仍被跑到 40 秒；若是真实 `decide()` 的 `AbortSignal.timeout(30_000)`，两次调用就是 60 秒。NFR-1 / AC-7 的「硬超时后必须降级」没有成立。新增的 `tests/server/degrade.test.ts:235-255` 只覆盖「第一次 attempt 结束后就已经超过上限（`now=10_000 > 5_000`）」这种最简单的情形，没有覆盖「第一次没超、第二次把总时长推过上限」。

修法：给 `attempt` 传 `remainingMs` / `AbortSignal`（由 `startedAt + limitMs` 派生），或者至少用「剩余预算不足一次最小超时」来拒绝重试；并补一条 20s + 20s → 只调用 1 次（或总时长 ≤ limit）的用例。

#### 仍 Open 2：没有写回路径，也没有生产调用者

- `GameRegistry` 仍只有 `submit(action)`（`src/server/store/game-registry.ts:178`），没有追加原始事件的入口；`degradeEvents` 返回的 `DEGRADED` 无法通过现有 API 落盘。
- `grep runTurn src/` 仍只命中定义本身；`grep degradeEvents src/` 同理。AC-10 的「降级后对局继续推进：下一席位正常获得发言机会」没有任何生产路径或集成测试。
- `RFCS.md:74` 的依赖表没有把 RFC-011 列为 RFC-010 的后继，§8.6 也没有写交接；§8.4 仍把 AC-10 / 11 写成 PASS。

#### 仍 Open 3：重试层数未收敛（非阻塞但需记录）

`runTurn` 自己重试 1 次，`decide()` 的 `maxRetries` 默认也是 1；如果调用方把 `decide` 直接包成 `attempt`，一次发言最多 4 次调用，不是 AC-8 的「重试 1 次」。本轮没有调用方，因此这是接缝风险，不是当前行为；但必须在 RFC-011 接线时固定「重试只能有一层」。

---

### 3. C-88 · `Last-Event-ID` 超窗 —— **关闭**

本轮的两条阻塞都修好了：

1. **用例走路由**：`tests/server/stream.test.ts:275-293` 先 `bus.publish` 210 条把窗口灌满，再 `app.inject` 带 `last-event-id: 1`，读响应体。**M1** 把 `bus.ts:58` 的窗口越界返回从 `undefined` 改成 `[]`（等价于静默截断）：

   ```
   × 断线位置早于窗口起点时返回 SNAPSHOT_REQUIRED（text/event-stream）
   Tests  1 failed | 9 passed
   ```

   这次测试是真锁。失败耗时约 5 秒（没有 error 帧时连接不会结束，靠 vitest 超时），但会红。
2. **MIME**：`routes/stream.ts:67-70` 在 gap 分支（`:75-79`）之前设置 `text/event-stream; charset=utf-8`；用例 `:291` 断言 `content-type` 包含 `text/event-stream`，`:292` 断言 body 含 `SNAPSHOT_REQUIRED`。P-R2-B 的 `text/plain` 已消失。

**遗留（非阻塞）**：

- `tests/server/stream.test.ts:212-242` 的旧算术用例仍保留，标题写「返回 `SNAPSHOT_REQUIRED`」但实际只算 `committedMessages` 的下标，不看路由、不发请求。它不会误导实现（新用例已覆盖），但建议删除或改成纯 `bus.replay` 单测，避免下一位读者以为窗口逻辑在 `committedMessages` 上。
- **新连接**（无 `Last-Event-ID`）在总线已满时也会得到 `SNAPSHOT_REQUIRED`（P9：`id: 0 ... SNAPSHOT_REQUIRED`）。Q-010-2 只写了「断线超出窗口」，没写「新连接」；若这是有意（先拉 `GET /api/games/:id` 快照），需要写进 §2.2 / §8.6 并补用例；若不是，应区分「无 header」与「有 header 但超窗」。

---

### 4. C-89 · 客户端跨发言重置 —— **仍 Open（阻塞，半修）**

#### 已修

- `use-stream.ts:69`：新一段发言的第一个 `delta` 会把 `sawThinking` 置为 `false`（`sameSpeech ? state.sawThinking : false`）。
- `use-stream.ts:82`：死三元 `state.speechId === message.id ? message.text : message.text` 已删，改成 `text: message.text`。

#### 仍 Open 1：`done` 分支不重置 `sawThinking` / `firstDeltaAt`（P2b）

`use-stream.ts:77-85` 的 `done` 分支没有计算 `sameSpeech`，不碰 `sawThinking` / `firstDeltaAt`。P2b（上一段 `thinking` + `delta` 后，下一段只有 `done`）：

```
{"phase":"done","seat":2,"text":"乙","firstDeltaAt":200,"lastId":2,"speechId":2,"sawThinking":true}
```

第二段没有经历过思考，`sawThinking` 仍是 `true`，`firstDeltaAt` 仍是上一段的 200。AC-4 的「当前这段发言是否经历过思考」在 done-only 的新发言上仍然是错的；而 committed 历史回放恰好是 done-only 的形状（C-86 ③）。

#### 仍 Open 2：这条修复没有测试锁（M2）

**M2** 删掉 `use-stream.ts:69` 的 `sawThinking: sameSpeech ? state.sawThinking : false`：

```
✓ tests/client/use-stream.test.ts (7 tests) 3ms
Tests  7 passed (7)
```

`tests/client/use-stream.test.ts:70-92` 的两条 C-89 用例只断言 `text` / `firstDeltaAt`，没有一条断言第二段的 `sawThinking === false`。Round 2 要求的用例（① 上一段 thinking+delta+done、下一段只有 delta → `sawThinking=false`；② 上一段有 delta、下一段只有 done → `firstDeltaAt` 被重置）至今不存在。按 TEST-1，这条修复目前只是代码形状，不是回归锁。

---

### 5. 逐条验收标准（本轮受影响的部分）

> `PASS` 只给「有测试会在行为退化时变红」的项；手工项按 D-6 记录。

| AC | 证据 | 判定 |
|---|---|---|
| 1 | reducer 的 `thinking` / 首 `delta` 口径存在；但服务端没有首事件时间，`thinking` 没有生产源；per-speech `firstDeltaAt` 在 done-only 新发言上不重置（P2b） | **PARTIAL** |
| 2 | 实时总线能发 `delta`，但无生产发布者；committed 回放全是 `done`，P10 下刷新后 `text=''`；50 字中间态没有测试 | **FAIL** |
| 3 | 真实 p95 是手工项（D-6，接受）；当前没有可采样的服务端时间点 | **PARTIAL（记录）** |
| 4 | `phase` 可区分；`sawThinking` 在 done-only 新发言上跨段（P2b），修复无测试锁（M2） | **FAIL** |
| 5 | 超窗 / MIME 已修（M1 红）；但重连合并顺序错（P3）、下一段 `done` 被吞（P1 / P10）、发言中途断线丢增量（P11 / C-96） | **FAIL** |
| 6 | 逐字节中文解码；Round 1 的 P7 已锁住 | **PASS** |
| 7 | `decideDegrade` 有单测；`runTurn` 的 20s+20s 仍突破 30s 上限（P6） | **NEEDS WORK** |
| 8 | `runTurn` 的失败→重试与抛错路径有真实两次调用（`degrade.test.ts:116-137,193-233`）；重试层数风险见 C-87 | **PASS（helper 级）** |
| 9 | committed `DEGRADED` 仍变成空 `done`（P4）；总线没有生产发布者 | **FAIL** |
| 10 | `degradeEvents` 可被 `replay` 且推进 cursor（P5）；但 `GameRegistry` 无追加入口，`runTurn` 无调用者 | **NEEDS WORK** |
| 11 | `DEGRADED` 可 replay；`degradations` 只记席位不记轮次，没有轮次级测试 | **PARTIAL** |
| 12 | 4 轮 × 2 次调用、`canAttempt` 恒 true（`degrade.test.ts:166-190`）；无生产调用者 / 无「对局未卡死」集成测试 | **PARTIAL** |

---

### 6. 五个审查维度

#### 6.1 RFC ADHERENCE —— **FAIL**

- 12 条 AC 中 AC-6 完全通过；AC-8 在 helper 级通过；AC-1 / 3 / 11 / 12 是 PARTIAL；AC-2 / 4 / 5 / 9 失败；AC-7 / 10 仍未验收。
- 缺功能：生产侧 `thinking` / `delta` / `degraded` 发布者；按事件类型映射的 committed 回放；committed 与总线增量的合并 / 去重；中途断线的 delta 续传；`runTurn` / `degradeEvents` 的写回路径；真实整体预算。
- 多做的部分：`committedMessages` 继续把非发言事件映射成空 `done`，会污染客户端状态（P4 / P10）。

#### 6.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：本提交没有让 `src/engine/` import UI / server / 网络。 |
| `ARCH-2` | **NEEDS WORK**：`src/shared/stream.ts:33-50` 的运行时编解码仍未登记（C-91，未重查）。 |
| `ARCH-4` | **PASS**：`runTurn` 的时钟由调用方注入；引擎未读时钟。 |
| `DATA-1` | **PASS**：SSE 消息的 `id` 取事件 `seq`；`DEGRADED` 折叠后 `seq` 仍由 `applyEvent` 统一推进。 |
| `DATA-3` | **PASS**（Round 2 关闭）：`DEGRADED` 可 replay，M3 仍有效。 |
| `API-2` | **FAIL**：`delta` 共享 `seq` 的语义使中途重连无法按「下一个 seq」续传（C-96）；`done` 的去重不是按 `<=`。 |
| `TEST-1` | **FAIL**：C-89 的修复没有测试锁（M2 全绿）；C-87 的预算只测了「第一次已超」；C-86 没有 route → reducer 的回放用例（P10）。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未因本 RFC 下降。 |
| `DOC-1` | **FAIL**：§8.6 仍把长连接 / 持续推送归给 RFC-012 且说 `reply.send` 一次写完；§8.4 的 AC-2 / 4 / 9 / 10 / 11 仍写 PASS；§8.8 的交接没有同步到 §8.6 / `RFCS.md` §3。 |
| `AI-3` / `AI-7` | **PASS（未改）**：本 RFC 没有改调用超时 / 重试配置；但 `runTurn` 的重试与 `decide()` 的 `maxRetries` 叠加风险见 C-87。 |
| `SEC-5` | **PASS（数据面）**：SSE 只发可见事件，没有直接序列化完整 `GameState`；会话检查仍在（`routes/stream.ts:51-56`）。 |

#### 6.3 SECURITY —— **PASS**

- 路由先 `resolveSession` 再检查 `session.gameIds.includes(record.gameId)`，没有会话不能读别人的局。
- 可见性由 `isVisibleTo` 统一判定；没有手写 `wolves` 规则；当前 fixture 下没有发现泄漏。
- `SNAPSHOT_REQUIRED` 帧只回显客户端提供的 `Last-Event-ID`，不泄漏服务端状态。
- 没有新增密钥、日志或错误响应里的敏感数据；SSE 的 `data` 是 `JSON.stringify`，换行被转义，不能注入帧。
- 缺口仍是回归锁：D-2 的 `wolves` / `self:<n>` 用例不存在（C-90，未重查）。

#### 6.4 PERFORMANCE —— **NEEDS WORK**

- `committedMessages` 现在对**全部**历史可见事件生成 `done`，没有 200 条窗口；每次重连都做一次完整 replay + 全量序列化，长局下是 O(n) 且没有上限。旧实现的 `slice(-200)` 虽然丢事件，但至少有上限；本轮修复超窗时把 committed 侧的上限去掉了，需要用「窗口 + SNAPSHOT_REQUIRED」统一处理。
- committed 与总线增量可能重复发送同一段发言（P3），既增加带宽，也让客户端做无用功。
- `PassThrough` 的 `write` 没有 backpressure 处理；慢客户端会无界缓冲。
- `bus.end` 之后新连接会挂起（P7），每个这样的连接都保留一个 listener 和缓冲。
- 没有新增 LLM / 数据库 / 网络调用；`runTurn` 的重试仍可能到 40s+。

#### 6.5 MAINTAINABILITY —— **NEEDS WORK**

- `use-stream.ts` 的终止消息去重（`:44`）与 `speechId` 语义脱节；`done` 分支（`:77-85`）不重置 per-speech 字段；`startsNewSpeech`（`:48`）的 `base` 只在 `thinking` 分支使用，`delta` 自己又算一遍 `sameSpeech`，三处口径容易漂移。
- `committedMessages` 与 `StreamBus.replay` 是两份「历史」，路由按「先 A 后 B」硬拼，没有统一的 merge / 排序 / 去重函数；这是 P3 的根因，也是下一位维护者最容易踩的地方。
- `turn.ts` 的 `degradeEvents` 已返回真实信封，但 `tests/server/degrade.test.ts:139-164` 仍只断言 `['DEGRADED','SPEECH']`，不喂 `replay()`、不检查 `seq` 连续 / `speech.spoken`；P5 的行为没有进仓库测试。
- `bus.end` 的「已结束后再连接」没有处理：`isEnded()` 存在但路由没用（P7）；`end()` 重复调用会重复 emit。
- 测试用了 20ms `setTimeout` 等待订阅（`stream.test.ts:256`），在慢 CI 上有竞态；建议用可观察信号（例如 subscribe 后的 ready promise）或注入 hook。
- 正向：`StreamBus` 的接口小而清楚；C-88 的 route 用例与 M1 锁有效；C-87 的抛错用例是真实的两次调用；`degradeEvents` 的类型现在与 `EventEnvelope` 对齐。

---

### 7. 变异探针与恢复

备份在 `/tmp/howl-rfc010-r3-backup/`，覆盖 `src/client/use-stream.ts`、`src/server/routes/stream.ts`、`src/server/llm/turn.ts`、`src/server/stream/bus.ts`。每个变异用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。

| # | 注入 / 探针 | 跑什么 | 结果 |
|---|---|---|---|
| P1 | `done(3,"第一段")` → `done(9,"第二段")` 走 `streamReducer` | 临时测试 | `text=第一段`、`lastId=3`（C-86 ④） |
| P2 | 两段发言，第二段只有 `done` | 临时测试 | 第二次 `done` 被 `:44` 吞掉；`done` 分支不重置 per-speech 字段（C-86 / C-89） |
| P2b | 上一段 `thinking`+`delta`，下一段只有 `done` | 临时测试 | `sawThinking=true`、`firstDeltaAt=200` 跨段保留（C-89） |
| P3 | 真实 SPEECH seq 15 + bus 同 seq 增量，`Last-Event-ID: 14` | 真实路由 | `[done 15, thinking 15, delta 15]` → 最终 `text='第'`、`phase='speaking'`（C-86 ②） |
| P4 | 真实对局 + 追加 `DEGRADED` seq 16 | `committedMessages` | 最后一条是 `done id=16 text=''`（C-86 ③ / AC-9） |
| P5 | `degradeEvents` 接到真实 `replay()` | 临时测试 | `seq=16, spoken=[2], degradations=[2]`（C-87 已修子项） |
| P6 | `limitMs=30_000`、每次 attempt 20s | 临时测试 | `calls=2, clock=40_000, degraded=true`（C-87 预算） |
| P7 | `bus.end()` 之后才建立连接 | 真实路由 | 300ms 后仍 `still-open`；再次 `end` 才释放（N-R3-1） |
| P9 | 210 条 bus 消息、无 `Last-Event-ID` | 真实路由 | `id: 0 ... SNAPSHOT_REQUIRED`（C-88 遗留策略） |
| P10 | 真实一局 8 条 SPEECH，无 `Last-Event-ID`，响应逐条喂 reducer | 真实路由 | `{"phase":"done","text":"","lastId":12,...}`（C-86 端到端） |
| P11 | 真实 SPEECH seq 15，bus 增量，`Last-Event-ID: 15` | 真实路由 | `ids=[23]`，没有 id 15 的增量（C-96） |
| M1 | `bus.ts:58` 窗口越界从 `undefined` 改成 `[]` | `tests/server/stream.test.ts` | **1 failed / 9 passed**（C-88 被锁） |
| M2 | 删掉 `use-stream.ts:69` 的 `sawThinking` 重置 | `tests/client/use-stream.test.ts` | **7/7 全绿**（C-89 修复未被锁） |

**恢复校验**：

```
$ md5 -q src/client/use-stream.ts src/server/routes/stream.ts src/server/llm/turn.ts src/server/stream/bus.ts
add9eea2c54b695355f717d5d95e06f7
5c46968782c32c78ad6ddfefe0cc56c4
33fc277088429827f1a8474fa1819ed1
a0f19b6fa68128ca4a94f8480f2f402e

$ md5 -q /tmp/howl-rfc010-r3-backup/use-stream.ts /tmp/howl-rfc010-r3-backup/stream.ts /tmp/howl-rfc010-r3-backup/turn.ts /tmp/howl-rfc010-r3-backup/bus.ts
add9eea2c54b695355f717d5d95e06f7
5c46968782c32c78ad6ddfefe0cc56c4
33fc277088429827f1a8474fa1819ed1
a0f19b6fa68128ca4a94f8480f2f402e

$ git status --porcelain
（空）

$ pnpm test
 Test Files  68 passed (68)
      Tests  564 passed (564)
```

临时探针文件 `tests/server/__r3-probe.test.ts` / `tests/client/__r3-probe.test.ts` 已删除；仓库没有新增探针文件。

---

### 8. 结论

- **Overall Risk Level: High**
- **Summary**：C-88 已修好并有真正的路由回归锁；C-87 的抛错处理与真实 `EventEnvelope` 成立，但 30 秒硬上限仍可被一次重试推过，降级事件仍没有写回路径 / 生产调用者；C-86 的 `StreamBus` + `PassThrough` 只解决了「连接建立后的实时推送」，补偿 / 重连路径仍把每个可见事件映射成 `done`，客户端仍吞掉下一段 `done`，P10 下刷新页面看不到任何发言；C-89 的 `sawThinking` 只在 delta 开头的新发言上重置，done-only 路径仍跨段，且修复无测试锁。
- **Blocking Issues**：
  1. **C-86**：committed 与总线增量的合并 / 排序 / 去重（P3）；按事件类型映射（P4）；客户端 `done` 去重（P1 / P10）。
  2. **C-96**：发言中途断线后剩余 `delta` / `done` 被 `id > lastEventId` 过滤掉（P11），D-3 与 AC-5 / API-2 冲突。
  3. **C-87**：整体预算 20s+20s 仍跑到 40s（P6）；`degradeEvents` 无写回路径、`runTurn` 无生产调用者，RFC-011 交接未登记。
  4. **C-89**：`done` 分支不重置 `sawThinking` / `firstDeltaAt`（P2b）；修复无测试锁（M2）。
- **Improvement Suggestions**：把 committed 与 bus 增量合并成一个按 `id` 排序、同 id 去重的函数；committed 侧只映射 `SPEECH` → `done`、`DEGRADED` → `degraded`，其余跳过；客户端终结消息按 `speechId` 的 `<=` 去重，并在任何新发言起点重置 `sawThinking` / `firstDeltaAt`；给 `delta` 设计可续传的 id 或「当前发言重放」信号（C-96）；`runTurn` 接收 `remainingMs` / `AbortSignal` 并在 `startedAt + limitMs` 中止；给 `GameRegistry` 增加追加原始事件的入口（或把降级写回交给 RFC-011 并在 §8.4 / §8.6 / `RFCS.md` §3 正式登记）；补 route → reducer 集成测试、20s+20s 预算测试、`degradeEvents` → `replay` 测试、`sawThinking` done-only 测试；同步 §8.6 / §8.4 与 `README.md` / `TEST-STRATEGY.md`。
- **Suggested status**：**`Changes requested`**。

---

### 9. Open conflicts（登记到 `RFCS.md` §8.31 Round 3 段）

- **C-96**：AC-5 / API-2「每条消息 id === seq，从下一个 seq 继续」与 D-3「同一条发言的多个 delta 共享 id」在「发言中途断线」下冲突。本轮按「AC-5 的 Must 不丢失」判为阻塞；需要改 id 方案或增加「当前发言重放」信号，并同步 RFC-010 §2.2 / §4 / D-3 与 TEST-STRATEGY。
- **C-86 归属 / 文档**：RFC-010 §8.6 仍把持续推送记给 RFC-012，且说路由 `reply.send` 一次写完；代码已经是 `PassThrough` 长连接，§8.8 也说生产侧在 RFC-011。三处必须统一；若正式把 `runTurn` / 生产侧交给 RFC-011，把 RFC-011 加入 RFC-010 的后继 / RFC-010 加入 RFC-011 的前置，并同步依赖表。
- **C-87 交接**：§8.4 仍把 AC-10 / 11 写成 PASS，但 `degradeEvents` 没有 `GameRegistry` 写回入口、`runTurn` 没有调用者；按「代码 + 实测」判为未验收。若把接线交给 RFC-011，必须改 §8.4 / §8.6 并登记依赖。
- **C-88 新连接**：Q-010-2 只规定「断线超出窗口」；当前无 `Last-Event-ID` 且总线已满时也返回 `SNAPSHOT_REQUIRED`（P9）。本轮按保守解释接受为「先拉快照」，但要求写进 §2.2 / §8.6 或区分两种情形。
- **C-92（未重查）**：`TEST-STRATEGY.md` / `README.md` / RFC-010 §8.4 与实现仍不一致；本轮按代码 + 实测判，文档待回写。

## Round 4 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: High**

本轮只复核用户点名的四项：**C-96 / C-86 / C-89 / C-87**。已关闭的 C-85 / C-88 不重查；C-90 ~ C-95 为非阻塞项，按 Round 1 / 2 / 3 的记录保持，本轮不重查（C-92 的文档漂移在第四项复核时顺带观察到，仍是非阻塞，见 §9）。

一句话：**C-89 真正关闭；C-96 / C-86 / C-87 都没有闭合。** C-96 的 `replay` 只重放 `thinking` / `delta`，历史里的 `done` 不重放，且会让已经看完的发言从 `done` 退回 `speaking`；C-86 的三条新增客户端用例都成立，但 P3 的拼接顺序、P4 的「全事件映射成 `done`」、生产侧发布者一个都没动；C-87 的预算检查与旧实现等价，20s + 20s 仍跑到 40s，且没有任何测试能区分新旧代码。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `c2ec4a0`，`git status --porcelain` 为空。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
TYPECHECK_EXIT=0

$ pnpm lint
> eslint .
LINT_EXIT=0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ built in 65ms
vite v8.3.8 building ssr environment for production...
✓ 42 modules transformed.
dist/server/index.js  89.99 kB │ gzip: 29.98 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  68 passed (68)
      Tests  568 passed (568)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`tests/meta/coverage.test.ts` 生成，只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查服务端 SSE 协议、客户端 reducer、降级编排与测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / 首屏性能 / Playwright（A 方案把界面留给 RFC-012，`tests/e2e/` 为空）。HTTP 端点与事件流仍检查，因为它们是本 RFC 的交付物。

**探针后的复跑**：所有探针都是独立临时测试文件，或从 `/tmp/howl-rfc010-r4-backup/` 的文件备份恢复；源码四处 `md5` 与备份逐一相同（见 §7），临时探针文件已删除，`git status --porcelain` 为空；恢复后全量 `pnpm test` 复跑 **68 files / 568 tests 全绿**。没有 `git commit`。

---

### 1. C-89 · 关闭

**判断：关闭（有真正的回归锁）。**

- `src/client/use-stream.ts:81-93` 的 `done` 分支现在计算 `sameSpeech = state.speechId === message.id`，对 `firstDeltaAt` 与 `sawThinking` 都按段重置；空文本 `done` 也不再覆盖 `text`。
- `tests/client/use-stream.test.ts:96-107` 的用例走「上一段 `thinking` + `delta` + `done` → 下一段只有 `done`」，同时断言 `sawThinking === false`、`firstDeltaAt === null`、`text === '第二段'`。这正是 Round 3 P2b 的反例。
- **M2**（删掉 `done` 分支的 `firstDeltaAt` / `sawThinking` 两行）实跑：

  ```
  FAIL tests/client/use-stream.test.ts > C-89 · done 也要按段重置…
  AssertionError: expected true to be false
  Tests  1 failed | 9 passed (10)
  ```

  Round 3 的「修复无回归锁」不成立；本轮这条阻塞可以关闭。

---

### 2. C-86 · 仍 Open（阻塞）

Round 3 的 C-86 一共有四块：① 客户端吞掉下一段 `done`；② committed 与总线增量的拼接顺序；③ 每个可见事件都映射成 `done`；④ 生产侧没有发布者 / 文档归属矛盾。本轮的修复让 ① 和「空文本抹正文」成立，但 ②③④ 一个都没关。

#### 已修且已被锁住

- **空文本 `done` 不再抹正文**：`use-stream.ts:88`；`tests/client/use-stream.test.ts:109-119`。**M4**（把该行改回 `text: message.text`）实跑 `1 failed | 9 passed`。
- **跨段 `done` 可以进来**：`use-stream.ts:45-47` 把去重收窄为「同 id + 已 done + 是 done」；`tests/client/use-stream.test.ts:121-127` 断言 `done(5)` → `done(9)` 后 `text === '乙'`、`speechId === 9`。**M5**（恢复旧的 `phase === 'done' && type === 'done'` 守卫）实跑 `1 failed | 9 passed`。
- **刷新后正文不再被最后一条空 `done` 清空**：真实一局、两次 `SPEECH`、无 `Last-Event-ID`，把路由响应逐条喂 reducer，最终 `text === '第二段发言'`。Round 3 的 P10「刷新后 `text=''`」在本轮确实消失了。

#### 仍 Open 1：committed 与总线增量仍是「先 A 后 B」硬拼（P-R4-3）

`src/server/routes/stream.ts:81-86` 先写全部 `committedMessages`，再写全部 `bus.replay`，两者没有按 id 合并、排序或去重。

探针（真实一局，真实 `SPEECH` seq 15 已提交，bus 里同一 seq 的 `thinking` / 首字 `delta`，带 `Last-Event-ID: 14`）：

```
messages= [["done",15],["thinking",15],["delta",15]]
经 streamReducer 后：
{"phase":"speaking","seat":2,"text":"我","firstDeltaAt":0,"lastId":15,"speechId":15,...}
```

完整发言先作为 `done` 到达，随后被同一 id 的 `thinking` / `delta` 回退成半句。Round 3 的 P3 可原样复现；AC-5 的「不重复、不丢失」仍不成立。只要生产侧按 §2.2 先发布增量、再提交 `SPEECH`，这个顺序就会出现在真实重连里。

#### 仍 Open 2：`committedMessages` 仍不读事件类型（P-R4-4）

`src/server/routes/stream.ts:34-44` 对每个可见事件一律返回 `{ type: 'done', text: payload.text ?? '' }`。探针（真实对局 + 追加一条 `DEGRADED` seq 15）：

```
last= {"type":"done","id":15,"seat":2,"text":""}
```

`DEGRADED` 到不了客户端的 `degraded` 分支，AC-9 在历史补偿路径上仍失败；`DAY_STARTED` / `PHASE_CHANGED` / `SPEECH_SKIPPED` 也继续冒充空文本 `done`。`tests/server/stream.test.ts:117-119` 的期望集合是「全部 public 事件的 seq」，恰好把这个错误映射锁成了基线；按类型过滤时这条用例会先红。

#### 仍 Open 3：生产侧没有发布者，§8.6 仍与代码相反

- `grep bus.publish src/` **零命中**；`publish` 的调用者只有测试。
- `runTurn` / `degradeEvents` 在 `src/` 里仍无调用者（`grep` 只命中定义与 `bus.ts` 的注释）。
- `RFCs/RFC-010...:163` §8.6 仍写「路由用 `reply.send` 一次写完……持续推送在 RFC-012」，而路由早已是 `PassThrough` 长连接、§8.8 也说生产侧在 RFC-011。三处仍未统一，`RFCS.md` §3 的依赖表里 RFC-010 的后继仍是「—」。

**C-86 结论**：三条新增客户端用例是真的，刷新路径也修好了；但 Round 3 判阻塞的协议侧（②③④）未动，C-86 不能关闭。

---

### 3. C-96 · 仍 Open（阻塞）

`src/server/stream/bus.ts:60-68` 新增了 `trailingSpeech`：重放所有 `id === lastEventId` 的 `thinking` / `delta`，再接 `id > lastEventId` 的消息。它确实让「发言还没结束就断线」能继续收到剩余增量（**M3** 删掉这段后 `tests/server/stream.test.ts` `1 failed | 10 passed`，说明增量这一半有锁），但它没有解决 C-96 的完整语义。

#### P-R4-1：断线期间发言完成 → `done` 永远收不到

探针（真实一局，真实 `SPEECH` seq 15；断线时只收到第一个 delta；断线期间 `thinking` / `delta` / `done` 全部已进总线；带 `Last-Event-ID: 15` 重连）：

```
types= [ 'thinking', 'delta', 'delta' ]
ids=   [ 15, 15, 15 ]
```

`done` 的 id 也是 15（与 `committedMessages` 的 `id = event.seq` 一致），被 `id > lastEventId` 过滤，而 `trailingSpeech` 只收 `thinking` / `delta`。这段发言的终结消息客户端收不到，会停在 `speaking`。这正是 Round 3 P11 的「丢 done」，只是 delta 回来了、done 仍没回来。

**为什么现有用例没抓到**：`tests/server/stream.test.ts:307-314` 是在**连接建立之后**才 `bus.publish(done)`（`:313`），`done` 走的是实时订阅而不是 `replay`。把 `done` 挪到连接之前，`types[types.length - 1]` 会变成 `delta`，用例即红。测试名「重放该段剩余的增量」与实际覆盖不符。

#### P-R4-2：重连会把已经看完的发言从 `done` 拉回 `speaking`

更严重的是反向行为。客户端已完整收到该发言的 `thinking` / `delta` / `done`（`lastId === speechId`），网络断开后 EventSource 自动带 `Last-Event-ID: speechId` 重连；`replay` 因为「id 等于断点且是 thinking/delta」把**整段旧增量从头重放**，客户端重新经历 `thinking` → `speaking`，而 `done` 仍不重放：

```
types= [ 'thinking', 'delta', 'delta' ]
state= {"phase":"speaking","seat":2,"text":"我觉得 2 号像狼","firstDeltaAt":0,"lastId":15,"speechId":15,...}
```

文本这次是完整的（`thinking` 重置后所有 delta 都重放了），但 `phase` 停在 `speaking`（直到下一条更大 id 的消息），且这是一次无意义的整段重播。AC-5 的「不重复」和 UI 的完成态都被破坏。Round 3 建议的「协议信号 + 客户端按信号重置」只做了一半：没有信号，且没有把终结消息纳入重放。

#### 规范仍未同步

`RFCs/RFC-010...:33-35` 仍写「每条消息 id 等于 seq，从下一个 seq 继续」，D-3 仍写多个 delta 共享 id；两者在「发言中途断线」下仍不能同时满足。§8.4 的 AC-5 仍写 PASS（`:141`），与上面两个探针相反。C-96 的修复只是启发式，不是正式偏离，也没有走 `/manage-changes`。

**修法建议**：① 至少把 `done` 纳入 trailing 重放（`id === lastEventId` 的 `done` 排在增量之后）；② 增加明确的「从该发言起点重放」信号，客户端收到后重置 `text` 而不是盲目拼接；③ 或者改 id 方案（每个 `delta` 单调递增，`done` 用 seq），并同步 §2.2 / §4 / D-3 / AC-5 与 `TEST-STRATEGY.md`。无论选哪条，都必须补「发言在断线期间完成」和「已收到 done 后重连」两条用例。

---

### 4. C-87 · 仍 Open（阻塞）

#### 预算「修复」与旧实现等价（P-R4-6）

`src/server/llm/turn.ts:64-75` 把检查从「一次失败之后」挪到「下一次尝试之前」：

```ts
for (let index = 0; index < 2; index += 1) {
  if (index > 0 && input.now() - input.startedAt >= input.limitMs) break;
  ...
}
```

在旧实现里，检查位于 `if (!last.failed) break;` 之后——也就是同一个循环迭代末尾、下一次尝试之前；两者之间只差 `index` 自增和失败判断。因此行为只在「恰好等于上限」这一点上从 `>` 变成 `>=`，20s + 20s 的场景完全没变。

探针（`limitMs = 30_000`，每次 `attempt` 消耗 20 秒）：

```
clock= 40000 calls= 2 degraded= true
```

30 秒硬上限仍被跑到 40 秒；NFR-1 / AC-7 的「硬超时后必须降级」仍不成立。`attempt` 没有收到剩余预算，也没有 `AbortSignal`，第二次一旦开始就必然跑满。

#### 这条「修复」没有任何测试锁（M6）

把 `turn.ts` 临时恢复成 Round 2 的旧检查（失败之后、下一次之前）后：

```
✓ tests/server/degrade.test.ts (15 tests)
Tests  15 passed (15)
```

`tests/server/degrade.test.ts:235-254` 只覆盖「第一次 attempt 结束时就已经超上限」（`now() => 10_000`，`limitMs = 5_000`）——旧代码也会只调用 1 次。Round 3 明确要求的「20s + 20s → 只调用 1 次 / 总时长 ≤ limit」用例至今不存在。

#### 其余 C-87 阻塞项未动

- `GameRegistry` 仍没有追加原始事件的入口（`src/server/store/game-registry.ts` 只有 `submit`）；`degradeEvents` 返回的信封无法落盘。
- `runTurn` / `degradeEvents` 仍无生产调用者；AC-10 的「下一席位正常获得发言机会」没有集成测试。
- §8.4 仍把 AC-10 / 11 / 12 写成 PASS（`:146-148`），§8.6 没有 RFC-011 交接记录。

**C-87 结论**：本轮只改了一处边界（`>` → `>=`），没有让重试守住整体预算，也没有测试锁；Round 3 的三项阻塞全部仍在。

---

### 5. 逐条验收标准（只列本轮受影响的）

| AC | Round 3 | Round 4 | 依据 |
|---|---|---|---|
| 1 | PARTIAL | **PARTIAL** | C-89 的 per-speech `firstDeltaAt` 已修；`thinking` 仍无生产源，≥30 次真实 p95 仍是手工项（D-6） |
| 2 | FAIL | **NEEDS WORK** | reducer 的两个中间态与刷新路径成立；但 live 生产侧仍无发布者，P-R4-3 会让重连回退到半句 |
| 3 | PARTIAL | **PARTIAL** | 真实 p95 手工项，服务端首事件时间仍未记录（C-93） |
| 4 | FAIL | **PASS** | C-89 关闭；`tests/client/use-stream.test.ts:96-107` 锁住 done-only 新发言的 `sawThinking` |
| 5 | FAIL | **FAIL** | P-R4-1 / P-R4-2（C-96）；P-R4-3（committed 与总线顺序）仍不重复、不丢失 |
| 6 | PASS | **PASS** | 未改，Round 1 的逐字节用例仍有效 |
| 7 | NEEDS WORK | **NEEDS WORK** | 20s + 20s 仍到 40s（P-R4-6） |
| 8 | PASS（helper） | **PASS（helper）** | 未改；重试层数风险仍在 C-87 |
| 9 | FAIL | **FAIL** | P-R4-4：`DEGRADED` 仍变成空文本 `done` |
| 10 | NEEDS WORK | **NEEDS WORK** | `degradeEvents` 无写回入口 / 无调用者 |
| 11 | PARTIAL | **PARTIAL** | `DEGRADED` 可 replay；仍只有席位、没有轮次标注，无轮次级测试 |
| 12 | PARTIAL | **PARTIAL** | 4 轮 × 2 次调用的 helper 用例成立；仍无生产调用者 / 无「对局未卡死」集成测试 |

---

### 6. 五个审查维度

#### 6.1 RFC ADHERENCE —— **FAIL**

- 用户点名的四项中，只有 C-89 闭合；C-96 / C-86 / C-87 仍阻塞。
- 缺功能不变：生产侧 `thinking` / `delta` / `degraded` 发布者；按事件类型映射的 committed 回放；committed 与总线增量的合并 / 去重；发言中途断线（含已完成）的完整续传；`runTurn` / `degradeEvents` 的写回路径；真正的整体预算。
- 新代码引入的行为回归：C-96 的 `replay` 会让已完成的发言在每次重连时重播并回退到 `speaking`（P-R4-2）。

#### 6.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：本提交没有让 `src/engine/` import UI / server / 网络。 |
| `ARCH-2` | **未重查**：`src/shared/stream.ts` 的运行时编解码仍归 C-91（非阻塞），本轮不改判。 |
| `ARCH-4` | **PASS**：`runTurn` 的时钟仍由调用方注入。 |
| `DATA-1` | **PASS**：SSE 消息 id 取事件 `seq`；`DEGRADED` 折叠后 `seq` 由 `applyEvent` 推进。 |
| `DATA-3` | **PASS**（Round 2 已关闭）：`DEGRADED` 可 replay。 |
| `API-2` | **FAIL**：`delta` 共享 `seq` 与 AC-5「从下一个 seq 继续」在断线中途仍冲突（C-96），且这次多了一个「重连重播已完成发言」的反向问题。 |
| `TEST-1` | **FAIL**：C-96 的用例没覆盖历史里的 `done`（`done` 是连接后实时发布的）；C-87 的预算修改没有测试能区分新旧代码（M6 全绿）。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未因本 RFC 下降。 |
| `DOC-1` | **FAIL**：§8.6 仍写 `reply.send` 一次写完并归 RFC-012；§8.4 的 AC-5 / 9 / 10 / 11 / 12 仍写 PASS；§8.9 把 C-87 的「第二次前检查」写成已修，但与旧实现等价。 |
| `AI-3` / `AI-7` | **PASS（未改）**：本 RFC 没有改调用超时 / 重试配置；`runTurn` 与 `decide()` 的重试层数叠加风险仍未记录。 |
| `SEC-5` | **PASS（数据面）**：SSE 仍只发可见事件，没有直接序列化完整 `GameState`；会话检查仍在。 |

#### 6.3 SECURITY —— **PASS**

本轮改动没有新增输入面、密钥或日志：`StreamBus.replay` 只重放内存里已发布给该对局的 `StreamMessage`；`Route` 仍在 `resolveSession` 之后校验 `session.gameIds`；`SNAPSHOT_REQUIRED` 只回显客户端提供的 `Last-Event-ID`；`JSON.stringify` 的帧编码不变。C-90 的可见性回归锁仍是未重查的非阻塞项。

#### 6.4 PERFORMANCE —— **NEEDS WORK**

- `committedMessages` 仍对全部历史可见事件生成 `done`，没有 200 条窗口；每次重连都做一次完整 replay + 全量序列化。
- C-96 的 trailing 重放会把整段旧增量再发一遍（P-R4-2），重连带宽和客户端重渲染都翻倍；已完成的发言尤其明显。
- committed 与总线增量可能重复发送同一段发言（P-R4-3），既增加带宽，也让客户端做无用功。
- `PassThrough` 的 `write` 没有 backpressure 处理；`bus.end` 之后的新连接仍会挂起（Round 3 的 P7，非阻塞）。
- 没有新增 LLM / 数据库 / 网络调用；`runTurn` 的重试仍可能到 40s+。

#### 6.5 MAINTAINABILITY —— **NEEDS WORK**

- 两份「历史」（`committedMessages` 与 `StreamBus.replay`）仍由路由按「先 A 后 B」硬拼，没有统一的 merge / 排序 / 去重函数；P-R4-3 的根因未变。
- C-96 的注释说「还没结束的那段发言」，代码却无法判断是否已 `done`；注释与行为不一致，容易让下一位维护者误以为已完成发言不会重放。
- `done` 分支现在同时承担「终结一段真实发言」「非发言事件」「跳过发言」三种语义，`committedMessages` 又不按类型映射；`text` 的保留规则因此依赖调用方永远不发送空文本的跳过事件。
- 测试侧：C-96 用例把 `done` 放在连接后发布，测试名却声称覆盖重放；C-87 的预算用例只覆盖「开始时就已超时」。这两处是「测试看起来存在、实际不设防」的典型。
- 正向：C-89 的修复小而准，既有单测又能反向打红；C-86 的三条客户端用例分别锁住了空文本、跨段、同 id 幂等。

---

### 7. 变异探针与恢复

备份在 `/tmp/howl-rfc010-r4-backup/`，覆盖 `src/client/use-stream.ts`、`src/server/routes/stream.ts`、`src/server/llm/turn.ts`、`src/server/stream/bus.ts`。每个变异用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。临时探针 `tests/server/__r4-probe.test.ts` 已删除。

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R4-1 | 发言在断线期间完成（`thinking` + `delta` + `done` 全在历史），带 `Last-Event-ID = speechId` 重连 | 真实路由 | `types=[thinking,delta,delta]`，**没有 done**（C-96） |
| P-R4-2 | 客户端已收到完整 `done`，再带同一 id 重连，把响应喂 reducer | 真实路由 + reducer | `phase=speaking`，整段旧增量被重播（C-96） |
| P-R4-3 | 真实 `SPEECH` seq 15 已提交 + bus 同 seq 增量，带 `Last-Event-ID: 14` | 真实路由 + reducer | `[done 15, thinking 15, delta 15]` → `phase=speaking`、`text=我`（C-86 ②） |
| P-R4-4 | 真实对局 + 追加 `DEGRADED` seq 15 | `committedMessages` | 最后一条 `{"type":"done","id":15,"text":""}`（C-86 ③ / AC-9） |
| P-R4-5 | 真实一局两次 `SPEECH`、无 `Last-Event-ID`，响应逐条喂 reducer | 真实路由 + reducer | `text=第二段发言`（刷新路径已修） |
| P-R4-6 | `limitMs=30_000`、每次 attempt 20s | `runTurn` | `clock=40_000 calls=2 degraded=true`（C-87） |
| M2 | 删掉 `use-stream.ts:89-90` 的 done 分支重置 | `tests/client/use-stream.test.ts` | **1 failed / 9 passed**（C-89 已锁） |
| M3 | 删掉 `bus.ts:60-68` 的 trailing 重放 | `tests/server/stream.test.ts` | **1 failed / 10 passed**（delta 重放有锁） |
| M4 | `done` 空文本改回 `text: message.text` | `tests/client/use-stream.test.ts` | **1 failed / 9 passed**（空文本不抹有锁） |
| M5 | 恢复旧的 `phase === 'done'` 守卫 | `tests/client/use-stream.test.ts` | **1 failed / 9 passed**（跨段 done 有锁） |
| M6 | 把 `turn.ts` 恢复成 Round 2 的预算检查（失败之后、下一次之前） | `tests/server/degrade.test.ts` | **15/15 全绿**（C-87 的预算修改无锁） |

**恢复校验**：

```
$ md5 -q src/client/use-stream.ts src/server/routes/stream.ts src/server/llm/turn.ts src/server/stream/bus.ts
c952aa1d8d3d3ee6d4e896f850c2bffb
5c46968782c32c78ad6ddfefe0cc56c4
b88351d93a85c7c36eda144d4978118a
25d8f0cddcca50683c907399f4c895b2

$ md5 -q /tmp/howl-rfc010-r4-backup/{use-stream.ts,stream.ts,turn.ts,bus.ts}
c952aa1d8d3d3ee6d4e896f850c2bffb
5c46968782c32c78ad6ddfefe0cc56c4
b88351d93a85c7c36eda144d4978118a
25d8f0cddcca50683c907399f4c895b2

$ git status --porcelain
（空）

$ pnpm test
 Test Files  68 passed (68)
      Tests  568 passed (568)
```

---

### 8. 结论

- **Overall Risk Level: High**
- **Summary**：C-89 的 done 分支重置是真正的修复，且反向探针会红；C-86 的三条新增客户端用例也成立，刷新后能看到最后一段发言。但 C-96 的 `replay` 只补了增量、没有补历史里的 `done`，还会把已完成的发言整段重播并退回 `speaking`；C-86 的 committed/总线拼接、按类型映射、生产侧发布者三项仍是 Round 3 原样；C-87 的预算修改与旧实现等价，20s + 20s 仍到 40s，且 M6 证明没有任何测试锁。
- **Blocking Issues**：
  1. **C-96**：断线期间完成的发言收不到 `done`（P-R4-1）；已完成发言重连后从 `done` 退回 `speaking`（P-R4-2）；测试把 `done` 放在连接后发布，掩盖了这两条。
  2. **C-86**：committed 与总线增量的顺序错（P-R4-3）；每个可见事件仍映射成 `done`（P-R4-4，AC-9）；`bus.publish` / `runTurn` / `degradeEvents` 仍无生产调用者，§8.6 仍归 RFC-012。
  3. **C-87**：整体预算仍可被一次重试推过（P-R4-6）；预算修改无测试锁（M6）；`degradeEvents` 无写回入口、`runTurn` 无调用者、RFC-011 交接未登记。
- **Improvement Suggestions**：① C-96 至少把 `done` 纳入 trailing 重放，并补「断线期间完成」「已收到 done 后重连」两条用例；更好的做法是给客户端一个「从发言起点重放」信号，或改 delta 的 id 方案并同步 AC-5 / D-3。② C-86 把 committed 与 bus 增量合并成一个按 id 排序、同 id 去重、按类型映射的函数：`SPEECH` → `done`、`DEGRADED` → `degraded`、其余跳过；补 route → reducer 的集成用例；把生产侧 / `runTurn` / `degradeEvents` 的归属写进 §8.6 与 `RFCS.md` §3。③ C-87 给 `attempt` 传 `remainingMs` / `AbortSignal`，并补 20s + 20s 的用例；写回入口要么在 `GameRegistry` 增加，要么正式登记给 RFC-011。④ 同步 §8.4 的 AC-5 / 9 / 10 / 11 / 12 与 §8.6，不再把未验收项写成 PASS。
- **Suggested status**：**`Changes requested`**。

---

### 9. Open conflicts（登记到 `RFCS.md` §8.31 Round 4 段）

- **C-96 · AC-5 / API-2 vs D-3**：仍未正式裁决。当前实现用「重放 id 相等的 thinking/delta」做启发式，既没有 `done`，也没有「从起点重放」信号；按 AC-5 的 Must「不重复、不丢失」判为阻塞。需要改 id 方案 / 增加信号 / 走 `/manage-changes`，三选一并同步 §2.2 / §4 / D-3 / AC-5 与 `TEST-STRATEGY.md`。
- **C-86 归属 / 文档**：§8.6 仍把持续推送归给 RFC-012 且说路由 `reply.send` 一次写完；代码已是 `PassThrough` 长连接，§8.8 也说生产侧在 RFC-011。三处仍不一致，`RFCS.md` §3 的依赖表也没有 RFC-011 这个后继。
- **C-87 交接**：§8.4 仍把 AC-10 / 11 / 12 写成 PASS，但 `degradeEvents` 没有 `GameRegistry` 写回入口、`runTurn` 没有调用者；按「代码 + 实测」判为未验收。
- **C-92（未重查，非阻塞）**：`TEST-STRATEGY.md:302-312` 的 RFC-010 计划仍全 `proposed`，文件名（`sse.test.ts` / `replay-degrade.test.ts` / `stream.spec.ts`）与实现不符；`README.md:11` 仍写「7 个 Reviewed、8 个 Not started」（实际 9 个 Reviewed、6 个 Not started）。按 Round 1 记录保持非阻塞，待下一次 docs 提交统一回写。

## Round 5 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: High**

本轮只复核用户点名的四项：**C-96 断点整段重放**、**C-86 合并顺序**、**C-86 无正文事件过滤**、**C-87 尝试级预算**。已关闭的 C-85 / C-88 / C-89 不重查；C-90 ~ C-95 的非阻塞记录保持不变（C-92 的文档漂移本轮未重查，仍是非阻塞）。

一句话：**C-96 服务端与 C-87 预算项成立；C-86 两项都没有闭合。** C-96 的整段重放能收到 `done`、也会以 `done` 收尾，但客户端「同 id `thinking` 重置正文」没有回归锁（M5 改坏后全量 571 仍绿）。C-86 的合并顺序有锁（M3 红），但已提交的 `done` 在同 id 有总线增量时仍被丢掉（P3）；「无正文事件不进发言流」在代码里根本不存在（P4 / P5），而且非发言事件的空 `done` 会把 `lastId` 推过在途发言，使实时 `done` 被丢弃（P7）。C-87 的预算修复有真实计时锁（M1 红），但写回入口 / 调用者 / RFC-011 交接仍未动。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `ac5cbd4`，`git status --porcelain` 为空。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
TYPECHECK_EXIT=0

$ pnpm lint
> eslint .
LINT_EXIT=0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ built in 16ms
dist/server/index.js  90.16 kB │ gzip: 30.02 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  68 passed (68)
      Tests  571 passed (571)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`tests/meta/coverage.test.ts` 生成，只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查服务端 SSE 协议、客户端 reducer、降级编排与测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / 首屏性能 / Playwright（A 方案把界面留给 RFC-012，`tests/e2e/` 为空）。HTTP 端点与事件流仍检查，因为它们是本 RFC 的交付物。

**探针后的复跑**：所有探针都是独立临时测试文件，或从 `/tmp/howl-rfc010-r5-backup/` 的文件备份恢复；源码四处 `md5` 与备份逐一相同（见 §7），临时探针文件已删除，`git status --porcelain` 为空；恢复后全量 `pnpm test` 复跑 **68 files / 571 tests 全绿**。没有 `git commit`。

---

### 1. C-96 · 断点整段重放 —— 功能通过，客户端回归锁缺失

**服务端行为成立。** `src/server/stream/bus.ts:66-72` 现在只要断点处还能找到同 id 的消息，就把该 id 的全部消息（`thinking` → deltas → `done`）重放，再接 `id > lastEventId`。

- **P1**（真实一局、真实 `SPEECH` seq 15 已提交，`thinking` / `delta` / `done` 全在总线，带 `Last-Event-ID: 15` 重连，响应逐条喂 reducer）：

  ```
  P1 speechTypes= ["thinking","delta","done"]
  P1 finalState= {"phase":"done","seat":2,"text":"我觉得 2 号像狼","lastId":15,"speechId":15,"sawThinking":true}
  ```

- **P2**（客户端已经收到完整 `done`，再带同一 id 重连）：最终 `phase=done`、`text=我觉得 2 号像狼`，没有退回 `speaking`。
- **M2**（删掉 `hasSpeechAt` 整段重放，只保留 `id > lastEventId`）：`tests/server/stream.test.ts` **2 failed / 11 passed**——两条 C-96 用例都会红。服务端修复有锁。

**但客户端那一半没有回归锁。** RFC §8.10 说「客户端看到同 id 的 `thinking` 会重置正文」，`src/client/use-stream.ts:52-55` 也确实无条件在 `thinking` 上重置；可是没有任何 reducer 用例覆盖「同 id 的 `thinking` 重放」。**M5** 把这一行改成「只有 id 变化才重置」（`message.type === 'thinking' && state.speechId !== message.id`）后：

```
✓ tests/client/use-stream.test.ts (10 tests)
✓ tests/server/stream.test.ts (13 tests)
Test Files  2 passed (2)
     Tests  23 passed (23)
```

全量 `pnpm test` 复跑也是 **68 files / 571 tests 全绿**。也就是说，下一次有人为了别的目的收紧 `startsNewSpeech` 条件，P1 的重放会在客户端变成「我 + 我觉得」的重复正文，而整套测试仍然全绿。**这是 C-96 的阻塞性测试缺口**：补一条 reducer 用例（先喂 `thinking(15)` + `delta(15,'我')`，再重放同 id 的 `thinking(15)` / `delta(15,'觉得')` / `done(15,...)`，断言中间态是「我觉得」而不是「我我觉得」）。

**规范仍未同步（非阻塞文档债）**：§8.10 已记录整段重放，但 §2.2 仍写「从下一个 `seq` 继续」、D-3 仍只描述共享 id、§8.4 的 AC-5 仍写「带 `Last-Event-ID` 重连返回空（不重复）」。这是有意的偏离，不是缺陷，但下一次 docs 提交应同步 §2.2 / AC-5 / D-3 / `TEST-STRATEGY.md`，否则下一位维护者会按旧口径把整段重放当成 bug。

**非阻塞风险**：整段重放依赖 `thinking` 在 200 条总线窗口内。若一段发言的 `delta` 超过 200 条，`thinking` 被挤出窗口，客户端没有重置信号，会把重放的尾部 `delta` 追加到已有正文上（直到 `done` 才被完整文本覆盖）。建议后续给重放加独立信号，或加一条「窗口内只剩 delta」的用例；本轮不据此阻塞。

---

### 2. C-86 · 合并顺序 —— 部分通过：顺序有锁，`done` 仍会丢

`src/server/routes/stream.ts:86-93` 现在以总线顺序为主干，已提交事件只在该 id 尚无总线消息时插入，再按 id 稳定排序。

- **M3**（恢复 Round 4 的「先 committed 再 bus」）：`tests/server/stream.test.ts` **1 failed / 12 passed**——`ids=[12,13,14,1]` 打红，顺序修复有锁。
- **但 P-R4-3 的场景仍然不完整。** 真实一局、真实 `SPEECH` seq 15 已提交，总线里放同 seq 的 `thinking` / 首字 `delta`，带 `Last-Event-ID: 14` 重连：

  ```
  P3 ids= ["thinking:15","delta:15"]
  P3 finalState= {"phase":"speaking","seat":2,"text":"我觉得","lastId":15,"speechId":15,"sawThinking":true}
  ```

  已提交事件里的完整正文（`我觉得 2 号像狼`）和 `done` **根本不在响应里**：`busIds.has(15)` 把同 id 的 committed `done` 滤掉了，而总线里没有 `done`。客户端因此停在 `speaking` + 半句，直到——并且只有——生产侧再发布一个 `done` 才可能补全。

- 新增的用例 `tests/server/stream.test.ts:356-378` 只断言 `ids` 已排序，既没有构造「真实已提交 `SPEECH` + 同 id 增量」，也没有把响应喂给 reducer 断言最终状态；即使 committed `done` 被丢掉，它仍然全绿。**这正是 Round 4 P-R4-3 的最终用户可见结果**（`phase=speaking`、半句正文），只是失败原因从「done 被 thinking 回退」变成了「done 根本没发」。

**修法建议（二选一，必须配一条 route → reducer 的断言）**：

1. 按 id 合并时，总线消息在前；如果该 id 的总线消息里**没有 `done`**，把 committed 的 `done` 追加在该 id 的末尾（不能放在前面，否则会回到 P-R4-3 的 `done 15 → thinking 15`）；或
2. 明确并测试生产侧不变量：`done` 必须在 `SPEECH` 提交前发布，并在 `tests/server/stream.test.ts` 里按这个顺序构造「committed + bus 全段」，断言最终 `phase=done`、正文完整。

只断言「ids 有序」不够；AC-5 要的是「不重复、不丢失」，这里的 `done` 仍然丢了。

---

### 3. C-86 · 无正文事件不进发言流 —— 未实现（阻塞）

这是本轮最直接的自相矛盾：RFC §8.10、`RFCS.md` v2.80 变更记录和提交说明都写了「过滤掉没有正文的事件 / 无正文事件不进发言流」，但 `src/server/routes/stream.ts:30-45` 的 `committedMessages` **没有任何类型或文本过滤**——每个可见事件仍然一律映射成 `done`，`text` 缺省为空串。

- **P4**（真实一局 + 追加 `DEGRADED` seq 15）：

  ```
  P4 total= 4 emptyDone= 4
  P4 last= {"type":"done","id":15,"seat":2,"text":""}
  ```

- **P5**（把真实已提交的 `DEGRADED` 从路由发给客户端，响应逐条喂 reducer）：

  ```
  P5 types= ["done:12","done:13","done:14","done:15"]
  P5 finalState= {"phase":"done","seat":2,"text":"","lastId":15,"speechId":15,...}
  ```

  历史补偿路径上，`DEGRADED` 到不了 `degraded` 分支（AC-9），`DAY_STARTED` / `PHASE_CHANGED` / `SPEECH_SKIPPED` 也继续冒充空文本 `done`。

- **P7 证明这不是「只是多几条空消息」，而是会丢实时数据。** 真实一局把当天所有席位都发言完，最后一个 `SPEECH` seq 22 已提交，引擎同一步产出 `PHASE_CHANGED` seq 23；总线放该发言的 `thinking` / 首字 `delta`，带 `Last-Event-ID: 21` 重连，**连接建立后**再发布该发言的实时 `done`：

  ```
  P7 nextCommitted= PHASE_CHANGED 23 phase= DAY_VOTE
  P7 types= ["thinking:22","delta:22","done:23","done:22"]
  P7 finalState= {"phase":"done","seat":1,"text":"我觉得","lastId":23,"speechId":23,...}
  ```

  `done:23` 是 `PHASE_CHANGED` 冒充的空 `done`，它先把 `lastId` 推到 23；随后实时 `done:22` 因 `message.id < state.lastId` 被 reducer 丢弃。最终 UI 停在半句「我觉得」，而完整正文「我是 6」就在已提交的 `SPEECH` 里。**这是「无正文事件不进发言流」缺失造成的真实数据丢失，不是清理项。**

- **M4**（把「只保留带 `text` 的事件」这个声称的过滤加进 `committedMessages`）：`tests/server/stream.test.ts` **2 failed / 11 passed**：

  ```
  AC-5 ... frames.length > 0 失败
  C-88 ... expected 0 to be 300
  ```

  AC-5 的期望集合是「全部 public 事件的 seq」（`tests/server/stream.test.ts:117-119`），C-88 的 fixture 又要求 300 条无正文的 `DAY_STARTED` 全部变成消息（`:235-236`）。**当前这套全绿测试恰好把错误映射锁成了基线**；按声称的行为实现，先红的就是这两条。

**修法建议（按事件类型映射，不要只按文本过滤）**：

- `SPEECH` → `done`（用完整正文）；
- `DEGRADED` → `degraded`（不能简单丢弃，否则 AC-9 的历史路径仍然失败）；
- 其他无正文事件 → 不进发言流；
- 同步修改 AC-5 / C-88 的期望，并补三条 route → reducer 用例：P4（空事件不发送）、P5（历史 `DEGRADED` → `degraded`）、P7（非发言事件不推高 `lastId`，实时 `done` 必须被接收）。

---

### 4. C-87 · 尝试级预算 —— 通过，但 C-87 整体仍未闭合

**预算修复成立。** `src/server/llm/turn.ts:56-72` 给每次尝试套上 `raceTimeout`，`:92-94` 只给剩余预算。

- **P6**（`attempt` 永不 resolve，`limitMs=40`）：`elapsed=41ms, attempts=1, degraded=true`，挂起的调用被预算截断。
- **M1**（把 `last = await raceTimeout(input.attempt(), remaining)` 改回 `last = await input.attempt()`）：`tests/server/degrade.test.ts` **1 failed / 15 passed**：

  ```
  AssertionError: expected 82 to be less than 75
  ```

  真实计时用例（`tests/server/degrade.test.ts:257-283`）确实能区分新旧实现，Round 4 的「无回归锁」在本项上关闭。

**但 C-87 的其余 Round 4 阻塞项一个都没动**：

- `GameRegistry` 仍只有 `submit`（`src/server/store/game-registry.ts:178` 起），没有追加原始事件的入口；`degradeEvents()` 返回的 `DEGRADED` + `SPEECH` 信封仍无法落盘。
- `runTurn` / `degradeEvents` 在 `src/` 里仍无调用者（只有定义与 `bus.ts` 的注释）；AC-10「下一席位正常获得发言机会」没有集成测试。
- §8.4 仍把 AC-10 / 11 / 12 写成 PASS（`RFCs/RFC-010...:146-148`），§8.6 仍写「路由用 `reply.send` 一次写完……持续推送在 RFC-012」（`:163`），没有 RFC-011 交接记录。`RFCS.md` §3 的 RFC-010 直接后继仍是「—」，RFC-011 的 `Depends on` 仍只有 005 / 007，却声称 `SseOutputChannel` 推 RFC-010 的端点。

因此**预算项 PASS，C-87 整体仍 Open（阻塞）**：修复只覆盖了「耗时」这一半，没有覆盖「降级能被写入对局、下一席能继续、复盘能标注」的一半。

**非阻塞建议**：真实计时用例用 50ms 上限 + 75ms 断言，在负载高的 CI 上有一定抖动风险；`expect(calls).toBeGreaterThanOrEqual(1)` 也偏弱（不过「第一次失败、第二次成功」用例锁住了重试）。可考虑 fake timers 或把上限/余量做成可注入参数。`raceTimeout` 超时后没有取消仍在跑的请求，生产侧应接 `AbortSignal`（AI-3 / AI-7 的后续）。

---

### 5. 逐条验收标准（只列本轮受影响的）

| AC | Round 4 | Round 5 | 依据 |
|---|---|---|---|
| 1 | PARTIAL | **PARTIAL** | C-96 的 `done` 已能收到；真实 p95 仍是手工项，生产侧仍无发布者 |
| 2 | NEEDS WORK | **NEEDS WORK** | P7 会让实时 `done` 被空 `done` 推高的 `lastId` 丢掉，正文停在半句 |
| 3 | PARTIAL | **PARTIAL** | 真实 p95 手工项；服务端首事件时间仍未记录（C-93，未重查） |
| 4 | PASS | **PASS（未重查）** | C-89 已关闭 |
| 5 | FAIL | **FAIL** | P3（committed `done` 被丢）与 P7（实时 `done` 被丢）；C-96 客户端锁缺失 |
| 6 | PASS | **PASS（未重查）** | Round 1 的逐字节用例仍有效 |
| 7 | NEEDS WORK | **NEEDS WORK** | P6 证明预算截断成立；但仍无写回入口 / 调用者，无法端到端证明「短句替换 + 对局继续」 |
| 8 | PASS（helper） | **PASS（helper，未重查）** | 重试成功不降级的 helper 用例仍在 |
| 9 | FAIL | **FAIL** | P5：历史 `DEGRADED` 仍是空 `done`；生产侧无 `degraded` 发布者 |
| 10 | NEEDS WORK | **NEEDS WORK** | `degradeEvents` 无写回入口；无「下一席位」集成测试 |
| 11 | PARTIAL | **PARTIAL** | `DEGRADED` 可 replay，但仍只有席位、没有轮次标注；无轮次级测试 |
| 12 | PARTIAL | **PARTIAL** | helper 用例成立；无生产调用者 / 无「对局未卡死」集成测试 |

---

### 6. 五个审查维度

#### 6.1 RFC ADHERENCE —— **FAIL**

- 用户点名的四项中，C-96（服务端）与 C-87（预算）成立；C-86 的合并顺序只修了顺序、没有保住 committed `done`；C-86 的无正文过滤没有实现。
- 缺功能不变：按事件类型映射的 committed 回放；非发言事件不进发言流；committed `done` 的保留规则；生产侧 `thinking` / `delta` / `degraded` 发布者；`runTurn` / `degradeEvents` 的写回路径与调用者。
- 文档过度声明：RFC §8.10、`RFCS.md` v2.80 变更记录和提交说明都写「无正文事件不进发言流」，与 `stream.ts:30-45` 相反；§8.4 的 AC-9 / 10 / 11 / 12 仍写 PASS。

#### 6.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：本提交没有让 `src/engine/` import UI / server / 网络。 |
| `ARCH-4` | **PASS**：`runTurn` 的时钟仍由调用方注入，预算用 `now()` 计算。 |
| `DATA-1` | **PASS**：SSE 消息 id 取事件 `seq`；`DEGRADED` 折叠后 `seq` 由 `applyEvent` 推进。 |
| `API-2` | **PASS**（id = seq）；但 AC-5 的「不重复、不丢失」仍 FAIL，见上表。 |
| `TEST-1` | **FAIL**：C-96 的客户端同 id 重置无锁（M5 全绿）；C-86 的 committed `done` 丢失与空 `done` 推高 `lastId` 无 route → reducer 用例；M4 证明现有用例锁的是旧映射。C-87 预算项的锁已补上。 |
| `DOC-1` | **FAIL**：§8.10 / v2.80 变更记录 / 提交说明声称的无正文过滤不存在；§8.6 仍把持续推送归 RFC-012 且说路由一次写完；§8.4 的 AC-9 / 10 / 11 / 12 仍为 PASS。 |
| `AI-3` / `AI-7` | **未重查**：未改调用超时 / 重试配置；`runTurn` 与 `decide()` 的重试层数叠加风险仍按 Round 4 记录。 |
| `SEC-5` | **PASS（数据面）**：SSE 仍只发可见事件，没有直接序列化完整 `GameState`；会话检查仍在。 |

#### 6.3 SECURITY —— **PASS**

本轮改动没有新增输入面、密钥或日志：`StreamBus.replay` 只重放内存里已发布给该对局的 `StreamMessage`；路由仍在 `resolveSession` 之后校验 `session.gameIds`；`SNAPSHOT_REQUIRED` 只回显客户端提供的 `Last-Event-ID`；`JSON.stringify` 的帧编码不变。C-90 的可见性回归锁仍是未重查的非阻塞项。

#### 6.4 PERFORMANCE —— **NEEDS WORK**

- `committedMessages` 仍对全部历史可见事件生成 `done`，没有 200 条窗口；每次重连都做一次完整 replay + 全量序列化。
- P3 / P7 会重复发送同一段发言的增量（总线 + committed），并让客户端做无用功。
- C-96 的整段重放会把整段旧增量再发一遍；已完成的发言尤其明显。
- `PassThrough` 的 `write` 没有 backpressure 处理；`bus.end` 之后的新连接仍会挂起（Round 3 的 P7，非阻塞）。
- `raceTimeout` 超时后底层请求没有取消，仍在跑；最坏情况下两次请求并行占用资源。

#### 6.5 MAINTAINABILITY —— **NEEDS WORK**

- 两份「历史」（`committedMessages` 与 `StreamBus.replay`）仍由路由内联合并，没有单独的可测 merge 函数；P3 / P7 都出在这段内联逻辑里。
- `committedMessages` 同时承担「快照」「发言」「非发言事件」三种语义，`done` 分支又同时承担「终结真实发言」「非发言事件」「跳过发言」三种语义；P5 / P7 的根因都在这里。
- 测试侧：C-86 的新合并用例只断言 id 有序；C-96 的客户端重置没有用例；C-87 的计时用例有抖动风险。正向是 C-87 的 M1 和 C-96 的 M2 都能打红，说明这两处修复本身不是「假测试」。
- 提交说明 / 变更记录 / §8.10 把未实现的过滤写成已实现，会误导下一轮实现者；这属于 DOC-1，不是措辞问题。

---

### 7. 变异探针与恢复

备份在 `/tmp/howl-rfc010-r5-backup/`，覆盖 `src/server/routes/stream.ts`、`src/server/stream/bus.ts`、`src/server/llm/turn.ts`、`src/client/use-stream.ts` 以及被测文件；临时探针在 `/tmp/howl-rfc010-r5-backup/__r5-probe.test.ts`，仓库内副本已删除。每个变异用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P1 | 断线期间发言已完成（`thinking` + `delta` + `done` 全在历史），带 `Last-Event-ID = speechId` 重连，响应喂 reducer | 真实路由 + reducer | `[thinking, delta, done]`；最终 `phase=done`、正文完整（C-96 通过） |
| P2 | 已收到完整 `done` 的客户端再带同一 id 重连，响应喂 reducer | 真实路由 + reducer | 最终 `phase=done`、正文完整，未退回 `speaking`（C-96 通过） |
| M2 | 删掉 `bus.ts:66-72` 的 `hasSpeechAt` 整段重放 | `tests/server/stream.test.ts` | **2 failed / 11 passed**（C-96 服务端有锁） |
| M5 | `use-stream.ts:52` 改成「只有 id 变化才重置」 | `use-stream` + `stream` 测试 + 全量 | **68 files / 571 tests 全绿**（C-96 客户端重置无锁；相关 23 条也绿） |
| P3 | 真实已提交 `SPEECH` seq 15 + 总线同 seq `thinking` / `delta`，带 `Last-Event-ID: 14` | 真实路由 + reducer | `[thinking:15, delta:15]`；无 `done`；最终 `speaking` / 半句（C-86 committed done 丢失） |
| M3 | 恢复「先 committed 再 bus」的旧顺序 | `tests/server/stream.test.ts` | **1 failed / 12 passed**（顺序修复有锁） |
| P4 | 真实一局 + 追加 `DEGRADED` seq 15 | `committedMessages` | 4/4 条都是空 `done`，最后一条 `done:15` text `''`（C-86 过滤未实现） |
| P5 | 把已提交 `DEGRADED` 从路由发给客户端，响应喂 reducer | 真实路由 + reducer | `[done:12..done:15]`；最终 `phase=done`，不是 `degraded`（AC-9 历史路径失败） |
| P7 | 最后一个 `SPEECH` seq 22 + 已提交 `PHASE_CHANGED` seq 23；连接后再发实时 `done:22` | 真实路由 + reducer | `[thinking:22, delta:22, done:23, done:22]`；`done:22` 因 `lastId=23` 被丢；最终半句（C-86 数据丢失） |
| M4 | 把「只保留带 `text` 的事件」加进 `committedMessages` | `tests/server/stream.test.ts` | **2 failed / 11 passed**（AC-5 / C-88 锁定旧映射） |
| P6 | `attempt` 永不 resolve，`limitMs=40` | `runTurn` | `elapsed=41ms, attempts=1, degraded=true`（C-87 预算截断成立） |
| M1 | `turn.ts` 改回 `last = await input.attempt()` | `tests/server/degrade.test.ts` | **1 failed / 15 passed**（`expected 82 to be less than 75`；预算有锁） |

**恢复校验**：

```
$ md5 -q src/server/routes/stream.ts src/server/stream/bus.ts src/server/llm/turn.ts src/client/use-stream.ts
1965468670431c8f95150e2f94e066b6
909921a07050e442204e7cf5c774b818
1a36e8e5003b1a56da66cbf185b4257c
c952aa1d8d3d3ee6d4e896f850c2bffb

$ md5 -q /tmp/howl-rfc010-r5-backup/{stream.ts,bus.ts,turn.ts,use-stream.ts}
1965468670431c8f95150e2f94e066b6
909921a07050e442204e7cf5c774b818
1a36e8e5003b1a56da66cbf185b4257c
c952aa1d8d3d3ee6d4e896f850c2bffb

$ git status --porcelain
（空）

$ pnpm test
 Test Files  68 passed (68)
      Tests  571 passed (571)
```

---

### 8. 结论

- **Overall Risk Level: High**
- **Summary**：C-96 的服务端整段重放和 C-87 的尝试级预算都是真修复，而且 M2 / M1 会打红；但 C-96 的客户端同 id 重置没有锁（M5 全绿）。C-86 的两项都没有闭合：合并顺序虽然修好且有锁，但已提交的 `done` 在同 id 有总线增量时仍被丢掉（P3）；「无正文事件不进发言流」根本没有实现（P4 / P5），并且空 `done` 会把 `lastId` 推过在途发言、让实时 `done` 被丢弃（P7）。C-87 的写回入口 / 调用者 / RFC-011 交接仍未动。
- **Blocking Issues**：
  1. **C-86 无正文过滤未实现**：`committedMessages` 仍把每个可见事件映射成 `done`（P4）；历史 `DEGRADED` 仍是空 `done`（P5，AC-9 失败）；非发言事件的空 `done` 会把 `lastId` 推过在途发言，实时 `done` 被 reducer 丢弃（P7，半句正文）。修复按事件类型映射（`SPEECH → done`、`DEGRADED → degraded`、其余跳过），并同步 AC-5 / C-88 的期望与三条 route → reducer 用例。
  2. **C-86 committed `done` 仍会丢**：`busIds.has(id)` 在同 id 有部分总线增量时把 committed `done` 也滤掉（P3），客户端停在 `speaking` / 半句；现有合并用例只断言 id 有序，覆盖不到。按 id 保留「总线无 `done` 时追加 committed `done`」并补 reducer 断言。
  3. **C-86 生产侧 / 归属未动**：`grep bus.publish src/` 零命中；§8.6 仍写 `reply.send` 一次写完并归 RFC-012；`RFCS.md` §3 没有 RFC-011 后继，RFC-011 也不依赖 010。AC-9 / 10 没有端到端证据。
  4. **C-87 其余阻塞未动**：`GameRegistry` 无追加原始事件入口；`runTurn` / `degradeEvents` 无调用者；§8.4 的 AC-10 / 11 / 12 仍写 PASS，§8.6 无 RFC-011 交接。
  5. **C-96 客户端回归锁缺失**：M5 改坏「同 id thinking 重置」后全量 571 仍绿；补一条 reducer 用例再关闭 C-96。
- **Improvement Suggestions**：① 把 `committedMessages` / `StreamBus.replay` 合成一个可单测的 merge 函数，按 id 分组合并，避免 P3 / P7 这类内联顺序问题。② 给 `raceTimeout` 传 `AbortSignal`，超时后取消真实请求。③ 真实计时用例考虑 fake timers 或可注入时钟，降低 75ms 断言的抖动。④ C-96 的 `thinking` 被挤出 200 条窗口时加独立重放信号或补用例。⑤ 下一次 docs 提交同步 §2.2 / §8.4 / §8.6 / `TEST-STRATEGY.md`（C-92）。
- **Suggested status**：**`Changes requested`**。

---

### 9. Open conflicts（登记到 `RFCS.md` §8.31 Round 5 段）

- **C-96 · AC-5 / D-3 vs 整段重放**：行为已按 §8.10 记录并通过 P1 / P2，但 §2.2 仍写「从下一个 `seq` 继续」、D-3 仍只描述共享 id、§8.4 的 AC-5 仍写「重连返回空（不重复）」。这是有意的偏离，不是缺陷；下一次 docs 提交应同步 §2.2 / AC-5 / D-3 / `TEST-STRATEGY.md`，避免下一位维护者按旧口径回退。
- **C-86 · 无正文过滤 / committed `done` / 归属**：§8.10 与 v2.80 变更记录声称「无正文事件不进发言流」，代码没有实现；P4 / P5 / P7 可复现。合并规则在同 id 有总线增量时会丢掉 committed `done`（P3）。`bus.publish` / `runTurn` / `degradeEvents` 仍无生产调用者，§8.6 仍归 RFC-012，`RFCS.md` §3 没有 RFC-011 后继，RFC-011 也不依赖 010。
- **C-87 · 写回与交接**：预算已修且有锁（P6 / M1）；`GameRegistry` 仍无追加原始事件入口，`degradeEvents` 无法落盘，`runTurn` 无调用者；§8.4 的 AC-10 / 11 / 12 仍写 PASS，§8.6 无 RFC-011 交接。按「代码 + 实测」判为未验收。
- **C-92（未重查，非阻塞）**：`TEST-STRATEGY.md` 的 RFC-010 小节仍全 `proposed`，文件名（`sse.test.ts` / `replay-degrade.test.ts` / `stream.spec.ts`）与实现不符；`README.md` 状态与覆盖数字仍待回写。按 Round 1 记录保持非阻塞。

## Round 6 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: High**

本轮只复核用户点名的 Round 5 五项修复：**C-86 按类型映射**、**C-86 保留 committed `done`**、**C-87 的 `speak.ts` 生产接线**、**`GameRegistry.appendEvents`**、**C-96 同 id 整段重放的客户端回归锁**。已关闭的 C-85 / C-88 / C-89 不重查；C-90 ~ C-95 的非阻塞记录保持（C-92 的文档漂移本轮仍未重查）。C-96 本轮关闭。

一句话：**类型映射本身成立，C-96 的客户端锁也真的能打红；但 committed `done` 在同 id 有增量时被排到了增量之前（P-R6-1），`DEGRADED → degraded` 没有任何回归锁（M-R6-1 全量仍绿）；`speak` / `appendEvents` 的写回路径在夜晚写出不可 replay 的事件流（P-R6-2），在白天最后一位发言后不推进到投票（P-R6-3），并且与 RFC-011「引擎只接收 action」的边界冲突（C-97）。**

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `be4143d`，`git status --porcelain` 为空。

```
$ pnpm typecheck
... TYPECHECK_EXIT=0

$ pnpm lint
... LINT_EXIT=0

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
dist/server/index.js  91.29 kB │ gzip: 30.46 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  69 passed (69)
      Tests  575 passed (575)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`coverage/coverage-summary.json`，只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查服务端 SSE 协议、流式消息合并、降级写回路径与测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / Playwright（A 方案把界面留给 RFC-012，`tests/e2e/` 为空）。HTTP 端点与事件流仍检查，因为它们是本 RFC 的交付物。

**探针后的复跑**：所有探针都使用独立临时测试文件 `tests/server/__r6-probe.test.ts` 或从 `/tmp/howl-rfc010-r6-backup/` 的文件备份恢复；源码四处 `md5` 与备份逐一相同（见 §6），临时探针文件已删除，`git status --porcelain` 为空；恢复后 `pnpm test` 复跑 **69 files / 575 tests 全绿**。没有 `git commit`，也没有使用 `git checkout`。

---

### 1. C-96 · 同 id 整段重放的客户端回归锁 —— 关闭

Round 5 新增的 `tests/client/use-stream.test.ts:130-142` 是有效的回归锁：先喂 `delta(15,'我')`、`delta(15,'觉得')`，再从同 id 的 `thinking(15)` 开始整段重放；断言最终正文仍是「我觉得」，不是「我觉得我觉得」。

- **M-R6-3**（把 `src/client/use-stream.ts:52` 改成「只有 id 变化才重置」）：

  ```
  FAIL  tests/client/use-stream.test.ts > C-96 · 断线重连时同 id 的 thinking 重置正文（整段重放）
  AssertionError: expected '我觉得我觉得' to be '我觉得'
  Tests  1 failed | 10 passed (11)
  ```

  这正好覆盖了 Round 5 指出的「M5 全绿」缺口。**C-96 关闭。**

- 协议文档仍是旧口径：§2.2 写「从下一个 `seq` 继续」、D-3 只描述共享 id、§8.4 的 AC-5 仍写「重连返回空（不重复）」，而实现是整段重放。行为本身已由 P1 / P2 与 M-R6-3 证明，文档同步是非阻塞的 C-92 债务，不据此重开。

---

### 2. C-86 · 类型映射成立；committed `done` 的合并顺序仍然反，且映射无回归锁

**按事件类型映射本身成立。** `src/server/routes/stream.ts:36-55` 现在只把 `SPEECH` 映射成 `done`、`DEGRADED` 映射成 `degraded`，其余事件跳过。用真实对局验证历史路径（P-R6-4）：在 `DAY_SPEECH` 里追加 `DEGRADED(seq 15)` + 短句 `SPEECH(seq 16)`，带 `Last-Event-ID: 14` 走真实路由：

```
P-degraded messages= [ 'degraded:15', 'done:16' ]
P-degraded finalState= {"phase":"done","seat":2,"text":"我先过。", ...}
```

这证明 AC-9 的历史补偿路径现在能到 `degraded`，短句也能到 `done`；非发言事件不再冒充空 `done`。

**但 `DEGRADED → degraded` 没有任何测试锁（M-R6-1）。** 把 `routes/stream.ts` 的 `DEGRADED` 分支改回 Round 4 的空文本 `done` 后：

```
$ pnpm test
 Test Files  69 passed (69)
      Tests  575 passed (575)
```

全量 69/575 仍然全绿。Round 5 的核心改动（类型映射）在测试里只被 AC-5 的「只含 SPEECH」间接覆盖；`DEGRADED` 分支被改坏时没有任何用例会红。这是 TEST-1 的缺口，不是行为缺口——但鉴于本 RFC 前四轮反复出现「声称修了、实际没锁」，本轮把它列为阻塞项。

**committed `done` 的保留逻辑仍然有顺序错误（P-R6-1，阻塞）。** `src/server/routes/stream.ts:104-112` 先算 `extras`，再写：

```ts
const ordered = [...extras, ...fromBus].sort((a, b) => a.id - b.id);
```

同一段发言的所有消息共享 `id = seq`，而 `Array.prototype.sort` 稳定——`extras` 里的 committed `done` 会排在总线里同 id 的 `thinking` / `delta` **之前**。用真实对局复现（真实已提交 `SPEECH` seq 15，总线里只有同 id 的 `thinking` / `delta`，带 `Last-Event-ID: 14` 重连）：

```
P3 messages= [ 'done:15', 'thinking:15', 'delta:15' ]
P3 finalState= {"phase":"speaking","seat":2,"text":"我","lastId":15,"speechId":15,...}
```

客户端处理完重连响应后停在 `speaking` / 半句「我」，完整正文「我觉得 2 号像狼」与 `done` 的语义都被同 id 的 `thinking` / `delta` 覆盖。把这一行换成 `[...fromBus, ...extras]`（稳定排序，同 id 时总线在前）后，同一个探针变成：

```
P3 messages= [ 'thinking:15', 'delta:15', 'done:15' ]
P3 finalState= {"phase":"done","seat":2,"text":"我觉得 2 号像狼",...}
```

这不是只影响测试的边角：`src/server/llm/speak.ts:83-109` 先 `appendEvents` 写入 `SPEECH`，再发布 `delta` / `done`；在这段窗口里重连的客户端会走到上述路径。只有后续 live `done` 才能补全，若连接再次断开 / 流结束，就永远停在半句。

**现有用例覆盖不到。** `tests/server/stream.test.ts:378-400` 只断言 `ids` 排好序；它的总线消息放在 `record.events[0].seq`，与 committed 的 `SPEECH` 不同 id，既没有构造「同 id committed `done` + 部分总线增量」，也没有把响应喂给 reducer。Round 5 要求的 route → reducer 断言仍未补上。

**结论**：C-86 仍 Open（阻塞）——按类型映射已实现，但 committed `done` 的顺序仍然是错的，且类型映射本身没有回归锁。AC-5（不重复、不丢失）在重连路径上仍 FAIL，AC-2（`done` 之前的中间态）在重连路径上仍 NEEDS WORK。

---

### 3. C-87 · `speak` / `appendEvents` 写回路径 —— 接缝存在，但不能作为可用的生产路径

`src/server/llm/speak.ts` 确实把 `runTurn` → `degradeEvents` → `appendEvents` → `bus.publish` 串了起来，纯函数层面能工作：在真实 `DAY_SPEECH` 里对一个席位调用降级 `speak`，事件流 replay 通过，下一席位前进，`seq` 连续，短句 ≤10 字（P-R6-4）：

```
P-degraded-speak phase= DAY_SPEECH next= 3 degradations= [ 2 ] text= 我先过。 seq= 14 16
```

**但这条写回路径绕过了 `engine.step`，P-R6-2 / P-R6-3 证明它不能直接用于生产。**

#### 3.1 P-R6-2 · 夜晚写出的 `SPEECH` 让事件流不可 replay（DATA-3）

在 `createGame` 直接得到的夜晚局面调用一次正常 `speak`：

```
P-speak-night events= [ 'GAME_STARTED:1', 'SPEECH:2' ]
P-speak-night replay ERROR= SPEECH 之前没有 DAY_STARTED，无法记录席位 3
```

降级路径同样：

```
P-speak-night-degraded replay ERROR= SPEECH 之前没有 DAY_STARTED，无法记录席位 2
```

`GameRegistry.appendEvents`（`src/server/store/game-registry.ts:232-236`）只是把事件数组拼上去、`store.set`，既不校验 `seq` / `gameId`，也不调用 `applyEvent` / `replay`；注释写「`seq` 已由调用方保证连续」，但唯一的调用方 `speak` 在开局就会写出相位非法的 `SPEECH`。更糟的是 `tests/server/speak.test.ts` 的三条用例只检查 `result.record.events` / `seen` / 调用次数，从不 `registry.stateOf(result.record)`，所以这些用例全绿；若真实调用发生在错误相位，第一次 `stateOf` / `project()` / `replay()` 才爆炸，且此时事件已经落盘。

#### 3.2 P-R6-3 · 白天最后一位发言后不进入投票（AC-10 / AC-12 / NFR-10）

`advanceIfDone` 只存在于 `SPEECH` / `SPEECH_SKIP` 的 action handler 里（`src/engine/phases/day.ts:118-147`）：它负责在全员发言完后发出 `PHASE_CHANGED(DAY_SPEECH → DAY_VOTE)`。`speak` 直接 `appendEvents`，不经过 handler，因此：

```
P-speak-day speakers= 8 phase= DAY_SPEECH currentSpeaker= undefined
             lastEvents= [ 'SPEECH:19', 'SPEECH:20', 'SPEECH:21', 'SPEECH:22' ]
```

按 `speak.ts:12` 注释的既定用法（每个 AI 回合调用它），真实一局里 8 个 AI 都通过 `speak` 说完后，状态仍停在 `DAY_SPEECH`，`currentSpeaker(state)` 是 `undefined`，没有任何 `PHASE_CHANGED` 去 `DAY_VOTE`。之后 `SPEECH` / `SPEECH_SKIP` 都会因「本日全员已发言」被拒绝，也没有别的 action 能推进——**这一天会永久卡住**。这正是 AC-10「降级后对局继续推进」与 AC-12「对局未卡死」要防的情况；而 AC-12 的 `tests/server/speak.test.ts:72-98` 用的是连续四次夜晚 `speak`，事件流本身不可 replay，`calls=8` 只证明了「attempt 被调用 8 次」，没有证明对局能继续。

#### 3.3 与 RFC-011 的边界冲突（新 C-97）

`src/server/llm/speak.ts:12` 写「RFC-011 的 `SseOutputChannel` 负责在每个 AI 回合调用它」，但：

- RFC-011 §2.3 明确「引擎**只接收 action**、产出事件」，`OutputChannel.emit(chunk)` 只负责把一段 AI 发言的**增量文本**推给 SSE；它不负责写事件流。
- `speak` 在 `src/` 里没有调用者（`grep` 只有定义与注释）；RFC-011 尚未开工，`RFCS.md:74` 的 RFC-010 后继仍是 `—`，RFC-011 的 `Depends on` 也只有 005 / 007。
- 因此当前既没有可用的生产调用链，也没有记录这次跨 RFC 交接的依赖变更；`speak` 不是「接线」，而是一条与 RFC-011 动作层平行的第二条写路径。

**结论**：C-87 仍 Open（阻塞）。`appendEvents` 作为「追加非 action 事件」的入口本身可以保留，但 `speak` 不应同时负责写 `SPEECH` 与推进回合；建议二选一：

1. **动作层方案（推荐）**：`speak` 只负责生成文本与推送增量；写回合仍走 `registry.submit(SPEECH action)`，由引擎校验当前席位、写 `SPEECH` 并在全员发完后自动发 `PHASE_CHANGED`。降级时把 `DEGRADED` 作为 server 事件追加，再用短句提交 `SPEECH` action（或给 registry 一个「append + advance」方法，内部仍调用同一个 handler）。
2. **如果坚持 `appendEvents` 写 `SPEECH`**：`appendEvents` 必须先把事件 `applyEvent` 到一个临时 `GameState` 上（校验 seq / gameId / 相位 / 是否当前发言人），再在写完后执行 `advanceIfDone` 的同一套派生逻辑（不能复制一份判断）；`speak` 必须校验阶段。无论哪条，都要补「replay 通过」「下一席位」「最后一位进 DAY_VOTE」的端到端用例。

---

### 4. 逐条验收标准（只列本轮受影响的）

| AC | Round 5 | Round 6 | 依据 |
|---|---|---|---|
| 1 | PARTIAL | **PARTIAL** | `speak` 在 attempt 之前发 `thinking`（`speak.ts:45`）；真实 p95 仍是手工项（D-6） |
| 2 | NEEDS WORK | **NEEDS WORK** | P-R6-1 让重连后的正文停在半句；live 总线顺序正常 |
| 3 | PARTIAL | **PARTIAL** | 真实 p95 手工项；服务端首事件时间仍未记录（C-93，未重查） |
| 4 | PASS | **PASS（未重查）** | C-89 已关闭 |
| 5 | FAIL | **FAIL** | P-R6-1（`done:15 → thinking:15 → delta:15`）；C-96 客户端锁已关闭 |
| 6 | PASS | **PASS（未重查）** | Round 1 的逐字节解码用例仍有效 |
| 7 | NEEDS WORK | **PASS（日间行为）/ NEEDS WORK（集成）** | P-R6-4 在 `DAY_SPEECH` 里证明 DEGRADED + ≤10 字短句 + seq 连续；但 `speak` 的夜晚路径不可 replay，且没有测试锁 |
| 8 | PASS（helper） | **PASS（helper，未重查）** | 重试成功不降级的用例仍在 |
| 9 | FAIL | **PASS（行为）/ TEST-1 缺失** | P-R6-4 历史路径能到 `degraded`；M-R6-1 把 DEGRADED 分支改回空 `done` 后全量 575 仍绿 |
| 10 | NEEDS WORK | **FAIL** | P-R6-3：全员 `speak` 后停在 `DAY_SPEECH` / `currentSpeaker=undefined`，无 `PHASE_CHANGED` |
| 11 | PARTIAL | **PARTIAL** | `state.degradations` 只记席位，没有轮次 / 天数标记；没有轮次级测试 |
| 12 | PARTIAL | **NEEDS WORK** | 4 次 attempt 的计数成立，但夜晚事件流不可 replay，且最后一位会卡死；「未卡死」未被证明 |

---

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **FAIL**

- 用户点名的五项里：类型映射成立、C-96 回归锁成立；但 committed `done` 的合并顺序仍错（P-R6-1），生产侧 `speak` 路径不可用（P-R6-2 / P-R6-3），`DEGRADED` 映射无锁（M-R6-1）。
- 额外实现了 RFC §3 未列出的 `speak.ts`（`appendEvents` 写回），但 RFC §8.3 的文件清单没有更新，§8.6 仍写「路由用 `reply.send` 一次写完、持续推送在 RFC-012」——这两句在 Round 2 之后就已经不成立，属于 DOC-1。
- §8.11 声称「`extras` 保留…committed `done`」，实际保留了但顺序错误；§8.11 声称「`speak.ts` 串起生产侧」，实际没有 `src/` 调用者，且写出的流不满足 DATA-3。

#### 5.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：没有让 `src/engine/` import UI / server / 网络。 |
| `ARCH-4` / `ARCH-9` | **PASS（未改）**：`runTurn` 的时钟仍由调用方注入；客户端仍不做状态机权威。 |
| `DATA-1` | **NEEDS WORK**：正常日间路径 `seq` 连续；但 `appendEvents` 不校验，调用方在夜晚能写出相位非法的 `SPEECH`。 |
| `DATA-3` | **FAIL**：P-R6-2 的 `stateOf()` 直接抛错；`speak` 在错误相位产出的流不可 `replay`。 |
| `API-2` | **PASS**：SSE 消息 `id` 仍等于事件 `seq`；AC-5 的「不丢失」另判 FAIL（P-R6-1）。 |
| `TEST-1` | **FAIL**：`DEGRADED → degraded` 无锁（M-R6-1）；`speak.test.ts` 的 AC-10 / 11 用例不 replay、不检查下一席位 / 相位；AC-9 没有 route → reducer 用例。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未因本 RFC 下降。 |
| `DOC-1` | **FAIL**：§8.3 文件清单缺 `speak.ts` / `speak.test.ts`；§8.6 仍写 `reply.send` 一次写完并归 RFC-012；§8.4 的 AC-10 / 11 / 12 仍写 PASS；§8.11 的「`extras` 保留 committed done」与「生产侧」均与实测不符。 |
| `AI-3` / `AI-7` | **未重查**：未改调用超时 / 重试配置；`raceTimeout` 超时后不取消底层请求、`speak` 未接日志的旧风险仍按 Round 5 记录。 |
| `SEC-5` | **PASS（数据面）**：SSE 仍只发可见事件，没有直接序列化完整 `GameState`；`speak` 只发文本 / 席位。 |

#### 5.3 SECURITY —— **PASS**

本轮改动没有新增对外输入面、密钥或日志：`speak` 不在 HTTP 路由上，`committedMessages` 仍先过 `isVisibleTo`，路由仍在 `resolveSession` 之后校验 `session.gameIds`，`StreamBus.replay` 只重放该对局已发布的消息。C-90 的可见性回归锁仍是未重查的非阻塞项；这一点不因本轮改动而变化。

#### 5.4 PERFORMANCE —— **NEEDS WORK**

- `committedMessages` 每次连接都扫描全部历史事件并全量序列化，没有 200 条窗口（旧问题）。
- P-R6-1 会把同一段发言的 committed `done` 与总线增量重复发送，重连带宽和客户端重渲染都翻倍。
- `appendEvents` 每次写回都复制完整事件数组（`[...record.events, ...events]`），一局 n 次发言是 O(n²)；当前规模小，非阻塞。
- `chunkText` 在完整文本生成后一次性切块，不是真实流式；`raceTimeout` 超时后底层请求仍在跑（AI-3 的后续）。
- `PassThrough.write` 仍没有 backpressure 处理（旧非阻塞项）。

#### 5.5 MAINTAINABILITY —— **NEEDS WORK**

- 现在有两条写路径：`submit(action)` 负责校验 + 相位推进；`appendEvents` 负责原样写回。二者的不变量完全不同，却没有在类型 / 方法名 / 文档上说明；`speak` 同时使用后者并承担「引擎推进」的语义，正是 P-R6-3 的根因。
- `routes/stream.ts` 的 committed / bus 合并仍是内联逻辑，没有独立可测的 merge 函数；P-R6-1 就出在这段内联的 spread 顺序里。
- `tests/server/speak.test.ts` 的 describe 名写着「AC-10 / 11」，实际只断言事件类型 / 文本长度；不 replay、不检查下一席位 / 相位。这种「标题覆盖了、断言没覆盖」的测试比没有测试更危险。
- `speak` 正常路径返回 `getGame(...)` 再兜底旧 record，降级路径直接返回 `appendEvents` 的结果；两条路径的 `record` 语义不一致。
- 正向：`committedMessages` 的按类型映射代码清晰，P-R6-4 的历史 `degraded` 路径确实工作；C-96 的新 reducer 用例是一条真正会红的锁。

---

### 6. 变异探针与恢复

备份在 `/tmp/howl-rfc010-r6-backup/`，覆盖 `src/client/use-stream.ts`、`src/server/routes/stream.ts`、`src/server/llm/speak.ts`、`src/server/store/game-registry.ts`；临时探针为 `tests/server/__r6-probe.test.ts`，跑完已删除。每个变异用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R6-1 | 真实已提交 `SPEECH` seq 15 + 总线同 id `thinking` / `delta`，带 `Last-Event-ID: 14` | 真实路由 + reducer | `[done:15, thinking:15, delta:15]` → `phase=speaking`、`text='我'`（C-86 顺序错误） |
| P-R6-1b | 同上，把 `[...extras, ...fromBus]` 换成 `[...fromBus, ...extras]` | 真实路由 + reducer | `[thinking:15, delta:15, done:15]` → `phase=done`、正文完整（根因确认） |
| P-R6-2 | 开局（夜晚）正常 / 降级 `speak`，再 `registry.stateOf()` | `speak` + replay | `SPEECH 之前没有 DAY_STARTED，无法记录席位 3 / 2`（DATA-3） |
| P-R6-3 | 真实 `DAY_SPEECH`，8 个 AI 席位全部经 `speak` 发言 | `speak` + replay | `phase=DAY_SPEECH`、`currentSpeaker=undefined`、最后四条都是 `SPEECH`，无 `PHASE_CHANGED` |
| P-R6-4 | `DAY_SPEECH` 里降级 `speak`；以及已提交 `DEGRADED:15` + `SPEECH:16` 走路由 | `speak` / 路由 + reducer | 降级：下一席位 3、`degradations=[2]`、`seq 14→16`、短句 ≤10；路由：`[degraded:15, done:16]` → `phase=done`、`text='我先过。'` |
| M-R6-1 | 把 `routes/stream.ts` 的 `DEGRADED` 分支改回空文本 `done` | 全量 `pnpm test` | **69 files / 575 tests 全绿**（DEGRADED 映射无锁） |
| M-R6-2 | 把 `ordered` 改成 `[...fromBus, ...extras]` | P-R6-1 探针 | 变绿（顺序即根因） |
| M-R6-3 | `use-stream.ts:52` 改成「只有 id 变化才重置」 | `tests/client/use-stream.test.ts` | **1 failed / 10 passed**（C-96 有锁） |

**恢复校验**：

```
$ md5 -q src/client/use-stream.ts src/server/routes/stream.ts src/server/llm/speak.ts src/server/store/game-registry.ts
c952aa1d8d3d3ee6d4e896f850c2bffb
7019be5e13b8ef3951543c66b39ded09
7cf3fb5e266a72071d020db9ac4e6b78
9758257b0723985d95805aa9acb9c828

$ md5 -q /tmp/howl-rfc010-r6-backup/{use-stream.ts,stream.ts,speak.ts,game-registry.ts}
c952aa1d8d3d3ee6d4e896f850c2bffb
7019be5e13b8ef3951543c66b39ded09
7cf3fb5e266a72071d020db9ac4e6b78
9758257b0723985d95805aa9acb9c828

$ git status --porcelain
（空）

$ pnpm test
 Test Files  69 passed (69)
      Tests  575 passed (575)
```

---

### 7. 结论

- **Overall Risk Level: High**
- **Summary**：`committedMessages` 的按类型映射与 C-96 的客户端回归锁是本轮两项真实的修复，M-R6-3 会打红，P-R6-4 也证明历史 `degraded` 路径能工作；但 committed `done` 在合并时被排到同 id 增量之前，重连后仍会停在半句，且 `DEGRADED` 映射被改坏时全量 575 仍绿。`speak` / `appendEvents` 的写回路径在夜晚写出不可 replay 的事件流，在白天最后一位发言后不推进投票，并与 RFC-011 的动作层边界冲突（C-97）；它不是可用的生产接线。
- **Blocking Issues**：
  1. **C-86 · committed `done` 顺序**：P-R6-1，`[...extras, ...fromBus]` 让 `done:15` 排在 `thinking:15` / `delta:15` 之前；应改为同 id 时总线在前（或按 id 分组后把 committed `done` 追加在该组末尾），并补 route → reducer 用例。
  2. **C-86 · 类型映射无锁**：M-R6-1 把 `DEGRADED` 分支改回空 `done` 后全量 69/575 仍绿；补「历史 `DEGRADED` → `degraded` → 短句 `done`」的 route → reducer 用例。
  3. **C-87 / C-97 · `speak` 写回路径**：P-R6-2（夜晚 `SPEECH` 不可 replay）与 P-R6-3（全员发言后停在 `DAY_SPEECH`，无 `PHASE_CHANGED`）。`speak` 不应绕过 `submit` 写 `SPEECH`；降级写回要么走「append DEGRADED + submit 短句 SPEECH」，要么给 `appendEvents` 加 applyEvent 校验与同一套 `advanceIfDone` 派生逻辑。
  4. **DOC-1 · 交接与文档**：`speak.ts` / `speak.test.ts` 未进 §8.3；§8.6 仍写 `reply.send` 一次写完并归 RFC-012；§8.4 的 AC-10 / 11 / 12 仍写 PASS；`RFCS.md:74` 的 RFC-010 后继仍是 `—`，RFC-011 也不依赖 010。
- **Improvement Suggestions**：① 把 committed / bus 合并抽成可单测的 `mergeMessages(committed, replayable, lastEventId)`，用一个显式的「同 id 组」规则，而不是依赖 spread + 稳定排序的隐含顺序。② `appendEvents` 先 `applyEvent` 到临时状态，失败即不落盘；`speak` 进入前校验 `phase === 'DAY_SPEECH'` 且 `currentSpeaker === seat`。③ 给 `raceTimeout` 接 `AbortSignal`，超时后取消底层请求（AI-3 / AI-7 的后续）。④ 补 AC-10 / 12 的端到端用例：一局 8 个 AI 全部经生产路径发言后必须进入 `DAY_VOTE`，且中途一次降级不改变下一席位。⑤ AC-11 的「轮次」标记与 `degradations` 的持久化仍需在 RFC-014 前定案（当前只有席位列表）。⑥ 下一次 docs 提交同步 §2.2 / §8.3 / §8.4 / §8.6 / `TEST-STRATEGY.md`（C-92，非阻塞）。
- **Suggested status**：**`Changes requested`**。

---

### 8. Open conflicts（登记到 `RFCS.md` §8.31 Round 6 段）

- **C-97（新增，阻塞）· RFC-010 `speak` vs RFC-011「引擎只接收 action」**：`src/server/llm/speak.ts:12` 声称 RFC-011 的 `SseOutputChannel` 每回合调用它；RFC-011 §2.3 说 `OutputChannel` 只 `emit` 增量文本，引擎只接收 action。`speak` 直接 `appendEvents` 写 `SPEECH` 并跳过 `advanceIfDone`，与 RFC-011 §2.3 / `src/engine/phases/day.ts:118-147` 冲突。需决定：`speak` 只产出文本、写回合走 `submit`；或给 `appendEvents` 增加 applyEvent 校验与派生推进。
- **C-86（仍阻塞）· committed `done` 与总线顺序**：§8.10 / §8.11 声称合并已按 id 排序、同 id 不重复、committed `done` 保留；实测 P-R6-1 仍得到 `done → thinking → delta`，且 `DEGRADED` 映射无锁（M-R6-1）。这是实现与文档的不一致，不是新的规则冲突。
- **C-87（仍阻塞）· 生产路径与交接**：`appendEvents` / `speak` 已存在，但没有 `src/` 调用者；§8.4 的 AC-10 / 11 / 12 仍为 PASS，§8.6 的 `reply.send` 一次写完 / RFC-012 归属与代码相反；`RFCS.md` §3 没有 RFC-011 后继，RFC-011 的 `Depends on` 也没有 010。若正式交给 RFC-011，按 `AGENTS.md` 硬规则 6 同步依赖表与 §8.6；若不交，AC-10 / 12 必须在本 RFC 内端到端证明。
- **C-96（Round 6 关闭）· 协议文档仍旧口径**：§2.2 / D-3 / §8.4 AC-5 仍写「从下一个 `seq` 继续 / 重连返回空」，实现是整段重放；行为与测试已成立，文档同步归 C-92 非阻塞。
- **C-92（未重查，非阻塞）**：`TEST-STRATEGY.md` 的 RFC-010 小节仍全 `proposed`，文件名（`sse.test.ts` / `replay-degrade.test.ts` / `stream.spec.ts`）与实现不符；`README.md` 状态与覆盖数字仍待回写。

## Round 7 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: Medium**

本轮只复核 Round 6 的两项阻塞修复：**C-97 `speak` 写回走引擎** 与 **C-86 合并顺序 + `DEGRADED` 映射回归锁**。已关闭的 C-85 / C-88 / C-89 / C-96 不重查；C-87 的非 C-97 遗留（AC-11 的轮次标记、无 `src/` 调用者、文档）与 C-90 ~ C-95 非阻塞项按 Round 6 记录保留，本轮未重新审计。

一句话：**两项修复的核心行为都成立**——C-86 的同 id 顺序在真实路由 + reducer 下已是 `thinking → delta → done`，两个反向探针都会打红；C-97 的正常与降级发言都经 `submit` 推进 cursor / 相位，8 个席位与「最后一位降级」都能离开 `DAY_SPEECH`，夜晚也不再写出非法 `SPEECH`。**但 C-97 的降级分支没有任何回归锁（M-R7-4：只把降级分支改回 `appendEvents`，全量 69 / 578 仍绿），且修复改变了 AC-12 用例的语义却没有更新它（P-R7-7：同一席位连说 4 次实际是 1 次 `SPEECH` + 3 次 `REJECTED`，测试仍绿）。** C-86 本轮关闭。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `06667bf`，`git status --porcelain` 为空。

```
$ pnpm typecheck
... TYPECHECK_EXIT=0

$ pnpm lint
... LINT_EXIT=0

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building ssr environment for production...
dist/server/index.js  91.31 kB │ gzip: 30.46 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  69 passed (69)
      Tests  578 passed (578)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`coverage/coverage-summary.json`，只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查服务端 SSE 协议、提交 / 写回路径与测试证据；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / Playwright（A 方案把界面留给 RFC-012，`tests/e2e/` 为空）。HTTP 端点与事件流仍检查，因为它们是本 RFC 的交付物。

**探针方式**：所有探针使用独立临时文件 `tests/server/__r7-probe.test.ts`（跑完已删除）；变异用 `/tmp/howl-rfc010-r7-backup/` 的文件备份恢复，**未使用 `git checkout`**，也没有 `git commit`。恢复后四个源码文件 `md5` 与备份逐一相同，全量 69 / 578 复跑全绿，`git status --porcelain` 为空（见 §5）。

---

### 1. C-86 · 合并顺序与 `DEGRADED` 映射回归锁 —— 关闭

**顺序修复成立。** `src/server/routes/stream.ts:114` 已是 `[...fromBus, ...extras].sort(...)`。用真实对局（已提交 `SPEECH` seq 15、总线里只有同 id 的 `thinking` / `delta`、带 `Last-Event-ID: 14`）走真实路由，再把响应逐条喂给 `streamReducer`（P-R7-1）：

```
P1 messages= [ 'thinking:15', 'delta:15', 'done:15' ]
P1 finalState= {"phase":"done","seat":2,"text":"我觉得 2 号像狼","firstDeltaAt":0,
               "lastId":15,"speechId":15,"warned":false,"sawThinking":true}
```

这证明 Round 6 的 P-R6-1（`done → thinking → delta` → `speaking` / 半句）在真实链路上已经消失。

**两个反向探针都会打红。**

- **M-R7-1**（把 `ordered` 改回 `[...extras, ...fromBus]`）：`tests/server/stream.test.ts` **1 failed / 14 passed**，失败在新增用例「同 id 的增量与 committed done 合并后，done 在最后」：

  ```
  AssertionError: expected 'delta' to be 'done'
  ❯ tests/server/stream.test.ts:465
  ```

  同一变异下 P-R7-1 回到 `[done:15, thinking:15, delta:15]` → `phase=speaking`、`text='我'`，根因与 Round 6 一致。

- **M-R7-2**（把 `DEGRADED` 分支改回空文本 `done`）：同一文件 **1 failed / 14 passed**，失败在新增用例「历史路径里 DEGRADED + SPEECH → [degraded, done]」：

  ```
  - "degraded"
  + "done"
  ```

  这补上了 Round 6 的 M-R6-1（改坏后全量仍绿）缺口。

**历史路径的 route → reducer 也成立（P-R7-8）。** 在真实 `DAY_SPEECH` 里降级发言后，换一个「没有总线历史」的 `StreamBus` 重建 app，只走 committed 事件重放（`Last-Event-ID` 指向降级发言之前），响应逐条喂 reducer：

```
P8 messages= [ 'degraded:15', 'done:16' ]
P8 finalState= {"phase":"done","text":"我先过。"}
```

**遗留（非阻塞）**：Round 6 要求的「route → reducer 断言」在 committed 用例里仍未落地——新用例只断言最后一条消息类型是 `done`，`DEGRADED` 用例只单测 `committedMessages`。但消息顺序本身已被 M-R7-1 锁住、reducer 终态由 C-89 的用例锁住、P-R7-1 / P-R7-8 又独立验证了集成终态，因此不据此阻塞；建议下一次把「最后一条类型」改成 `streamReducer` 终态断言（改动很小）。另一个小项：`tests/server/stream.test.ts:436` 把 `registry.stateOf(record)`（追加 DEGRADED/SPEECH 之前的状态）传给 `committedMessages`，对这两个 `public` 事件无影响，但语义上应传 `withDegraded` 的状态。

**C-86 关闭。**

---

### 2. C-97 · `speak` 走引擎 —— 行为修复成立，测试锁不完整

#### 2.1 正常路径：8 个席位后确实离开 `DAY_SPEECH`

`src/server/llm/speak.ts:100-107` 改为 `registry.submit(SPEECH action)`，由引擎写事件并推进 cursor / 相位。独立探针（P-R7-3）在真实一天里对 8 个 AI 席位逐个调用 `speak`：

```
P3 state= {"phase":"DAY_VOTE","speakers":[2,3,4,5,6,7,8,9],
           "lastEvents":["SPEECH:19","SPEECH:20","SPEECH:21","SPEECH:22","PHASE_CHANGED:23"]}
```

`seq` 为 `1..23` 连续，`state.seq === record.events.length`，`stateOf()` 不抛错。Round 6 的 P-R6-3（停在 `DAY_SPEECH` / `currentSpeaker=undefined`）已不复现。M-R7-3（把 `speak` 整体改回 `appendEvents`）会让 `tests/server/speak.test.ts` 的 C-97 用例变红：

```
AssertionError: expected 'DAY_SPEECH' not to be 'DAY_SPEECH'
❯ tests/server/speak.test.ts:179
```

#### 2.2 降级路径：`DEGRADED` 标记 + 短句 `SPEECH` 也走了引擎

`src/server/llm/speak.ts:61-89` 先用 `appendEvents` 补 `DEGRADED`，再把短句交给 `submit`。独立探针（P-R7-2）在真实 `DAY_SPEECH` 里触发降级：

```
P2 events= [ 'DEGRADED:15', 'SPEECH:16' ]
P2 bus= [ 'thinking:15', 'degraded:15', 'done:16' ]
P2 state= {"phase":"DAY_SPEECH","next":3,"degradations":[2],"text":"我先过。"}
```

`seq` 连续、下一席位推进到 3、`degradations` 记录到席位 2、`done` 的 id 等于短句 `SPEECH` 的 `seq`。**最后一位降级也成立**（P-R7-6）：正常说完 7 位后对第 8 位降级：

```
P6 events= [ 'DEGRADED:22', 'SPEECH:23', 'PHASE_CHANGED:24' ]
P6 phase= DAY_VOTE seq= 24 len= 24
```

这正好覆盖 AC-10 的「降级后对局继续推进」。

#### 2.3 夜晚：不再写出非法 `SPEECH`，但把引擎的 `REJECTED` 当成功

Round 6 的 P-R6-2（开局 `SPEECH:2` 让 replay 抛错）已经不会复现——`submit` 让引擎把夜晚的 `SPEECH` 变成 `REJECTED` 事件，`stateOf()` 正常（P-R7-4 / P-R7-9）：

```
P4 outcome= ok
P4 events= [ 'GAME_STARTED:1', 'REJECTED:2' ]
P4 bus= [ 'thinking:2', 'delta:2', 'done:2' ]
P4 replay= ok

P9 events= [ 'DEGRADED', 'REJECTED' ] phase= NIGHT_WOLF_CHAT
P9 bus= [ 'thinking:2', 'degraded:2', 'done:3' ]
```

事件流变干净了，但 `speak` 仍然返回成功并向总线发了一条**带正文、事件流里并不存在的 `done`**（`speak.ts:106` 只检查 `submitted.ok`，没检查 `submitted.events` 里是否真有 `SPEECH`；降级分支 `speak.ts:75-81` 连 `submitted.ok` 都没检查）。白天对非当前席位调用同样如此（P-R7-5）：

```
P5 outcome= ok
P5 events= [ 'REJECTED' ]
P5 bus= [ 'thinking:15', 'delta:15', 'done:15' ]
```

目前 `speak` 在 `src/` 仍无调用者（RFC-011 未开工），所以这是接缝上的潜在缺陷，不是当前生产事故；但它会让下一个集成者把「抢话 / 夜晚说话」当成成功，刷新后正文消失。**列为阻塞**（见 §6 第 3 项），因为最小修复只需在发布 `done` 前确认引擎真的产出了本席位的 `SPEECH`。

#### 2.4 降级分支没有回归锁（阻塞）

只把**降级分支**改回 Round 6 的写法（`appendEvents` 写短句，正常分支保持 `submit`），全量提交的测试仍然全绿：

```
$ pnpm test
 Test Files  69 passed (69)
      Tests  578 passed (578)
```

也就是说 `tests/server/speak.test.ts:102-125`（AC-7）只断言「事件流里有 DEGRADED / SPEECH、短句 ≤ 10 字」，不检查下一席位或相位；`tests/server/speak.test.ts:157-181`（C-97）只跑正常路径。用临时探针 P-R7-6（最后一位降级）能抓到该变异（`phase` 停在 `DAY_SPEECH`），但它不在仓库里。**这是 TEST-1 缺口，与本 RFC 前几轮「声称修了、实际没锁」是同一类问题**，Round 6 也正因同类缺口（M-R6-1）把 C-86 判为阻塞，因此本轮按同一标准处理。

#### 2.5 AC-12 用例现在「绿得没有意义」（阻塞）

`tests/server/speak.test.ts:127-155` 仍然对**同一个席位**连续调用 4 次降级 `speak`，只断言 `calls === 8` 与 `total === 4`。改走 `submit` 后，同一席位第 2 次起会被引擎拒绝，实际序列是（P-R7-7）：

```
P7 rounds= [
  '#1 events=DEGRADED,SPEECH phase=DAY_SPEECH',
  '#2 events=DEGRADED,REJECTED phase=DAY_SPEECH',
  '#3 events=DEGRADED,REJECTED phase=DAY_SPEECH',
  '#4 events=DEGRADED,REJECTED phase=DAY_SPEECH'
]
P7 calls= 8 total= 4 lastPhase= DAY_SPEECH
```

用例的标题写着「连续 3 次降级后仍尝试真实调用 / 对局未卡死」，但它实际证明的是「1 次降级发言 + 3 次被拒绝的提交仍会计数」，而这 4 次调用结束时相位确实停在 `DAY_SPEECH`。这正是 Round 6 批评过的「标题覆盖了、断言没覆盖」。修复方向：改用 4 个不同席位（或在最后一位降级）并断言每次 `SPEECH` / `DEGRADED` 推进 + 最终离开 `DAY_SPEECH`；若 §2.3 的 `REJECTED` 检查也补上，这个用例就不可能再靠被拒绝的调用凑数。

---

### 3. 逐条验收标准（只列本轮受影响的）

| AC | Round 6 | Round 7 | 依据 |
|---|---|---|---|
| 1 | PARTIAL | **PARTIAL（未重查）** | `speak` 在 attempt 前发 `thinking`；真实 p95 仍是手工项（D-6） |
| 2 | NEEDS WORK | **PASS（本轮）** | P-R7-1：重连后 `thinking → delta → done`，reducer 终态为完整正文 |
| 3 | PARTIAL | **PARTIAL（未重查）** | 真实 p95 手工项；服务端首事件时间仍未记录（C-93，未重查） |
| 4 | PASS | **PASS（未重查）** | C-89 已关闭 |
| 5 | FAIL | **PASS（本轮）** | P-R7-1 + M-R7-1；committed 用例仍未做 reducer 断言（非阻塞） |
| 6 | PASS | **PASS（未重查）** | Round 1 的逐字节解码用例仍有效 |
| 7 | NEEDS WORK（集成） | **PASS（本轮）** | P-R7-2 / P-R7-6 / P-R7-8：DEGRADED + ≤10 字短句 + seq 连续 + 可 replay |
| 8 | PASS（helper） | **PASS（未重查）** | 重试成功不降级的用例仍在 |
| 9 | PASS（行为）/ TEST-1 缺失 | **PASS（本轮）** | P-R7-8 历史 `[degraded, done]` → `done` / `我先过。`；M-R7-2 会红 |
| 10 | FAIL | **PASS（行为）/ NEEDS WORK（测试锁）** | P-R7-2 / P-R7-3 / P-R7-6 行为全部成立；但 M-R7-4 证明降级分支无回归锁 |
| 11 | PARTIAL | **PARTIAL（未重查）** | `state.degradations` 仍只记席位，没有轮次 / 天数；RFC-014 前仍要定案 |
| 12 | NEEDS WORK | **NEEDS WORK（用例语义失效）** | P-R7-7：4 次同席位调用实际是 1 次 SPEECH + 3 次 REJECTED，`DAY_SPEECH` 未离开 |

---

### 4. 五个审查维度

#### 4.1 RFC ADHERENCE —— **NEEDS WORK**

- 用户点名的两项：**C-86 关闭**（顺序 + 映射都有会红的锁）；**C-97 行为修复成立**（正常 / 降级 / 最后一位 / 夜晚可 replay）。
- 仍差两件事：**降级分支没有回归锁**（M-R7-4 全绿），**AC-12 用例语义已失效**（P-R7-7）。两者都是 TEST-1，不是新的行为 bug，但在本 RFC 的评价标准下阻塞。
- 另外 `speak` 把引擎的 `REJECTED` 当成功（§2.3），与「事件流是唯一权威」不一致：UI 收到一条事件流里不存在的 `done`。
- 文档漂移仍在：§8.3 没有 `speak.ts` / `turn.ts` / `speak.test.ts`；§8.6 仍写「路由用 `reply.send` 一次写完（补偿窗口内的历史），持续推送在 RFC-012」；§8.4 的 AC-10 / 11 / 12 仍用旧证据写 PASS；`RFCS.md` §3 的 RFC-010 后继仍是 `—`。归 DOC-1 / C-92 非阻塞债务（本轮不重审），但下一轮改测试时应一并回写。

#### 4.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：`src/engine/` 未新增 UI / server / 网络依赖。 |
| `ARCH-4` / `ARCH-9` | **PASS（未改）**：时钟仍由调用方注入；客户端仍不做状态机权威。 |
| `DATA-1` | **PASS（本轮）**：`submit` 盖 `seq`，P-R7-2 / P-R7-3 / P-R7-6 的 `seq` 全部连续，`state.seq === events.length`。 |
| `DATA-3` | **PASS（本轮）**：P-R7-2 / P-R7-4 / P-R7-6 / P-R7-9 的 `stateOf()` 全部不抛；夜晚不再有非法 `SPEECH`。 |
| `API-2` | **PASS**：`committedMessages` 的 `id` 仍是事件 `seq`，`done` 的 id 等于 `SPEECH` 的 `seq`。 |
| `TEST-1` | **FAIL**：M-R7-4（降级分支改回 `appendEvents` 全量仍绿）；P-R7-7（AC-12 用例可用被拒绝的提交凑数）。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未下降。 |
| `DOC-1` | **NEEDS WORK**：§8.3 / §8.4 / §8.6 / §8.11 的旧口径仍在（DOC-1 / C-92）。 |
| `AI-3` / `AI-7` | **未重查**：未改调用超时 / 重试配置；`raceTimeout` 超时后不取消底层请求的旧风险按 Round 5 记录。 |
| `SEC-5` | **PASS**：SSE 仍只发可见事件；`speak` 只发文本 / 席位，没有新增密钥或完整状态序列化。 |

#### 4.3 SECURITY —— **PASS**

本轮改动没有新增对外输入面、密钥或日志：`speak` 不在 HTTP 路由上；`committedMessages` 仍先过 `isVisibleTo`；路由仍在 `resolveSession` 之后校验 `session.gameIds`。C-90 的可见性回归锁仍是未重查的非阻塞项，不因本轮改动而变化。

#### 4.4 PERFORMANCE —— **NEEDS WORK（旧问题，未加重）**

- `committedMessages` 每次连接仍扫描全部历史事件并全量序列化，没有 200 条窗口（旧问题）。
- 降级路径每次 `speak` 多一次 `appendEvents` + 一次 `stateOf` 全量 replay（`submit` 内部），当前规模可接受；但它把「一次写回」拆成两次存储 `set`。
- `chunkText` 在完整文本生成后一次性切块，不是真实流式；`raceTimeout` 超时后底层请求仍在跑（AI-3 的后续）。
- `PassThrough.write` 仍没有 backpressure 处理（旧非阻塞项）。
- 没有新增 N+1 / 无界拉取。

#### 4.5 MAINTAINABILITY —— **NEEDS WORK**

- **两条写路径仍未在类型 / 命名上收口**：`submit(action)` 有校验 + 相位推进；`appendEvents` 仍是「原样拼接、不校验」。现在 `speak` 只把 `DEGRADED` 交给后者、短句交给前者，比 Round 6 好，但 `degradeEvents()`（`src/server/llm/turn.ts:131-157`）仍会**同时**产出 `DEGRADED` + `SPEECH`，而生产路径只取第一条、第二条丢掉——下一个调用者若照文档把两条都 `appendEvents`，就会重新引入 C-97。建议让 `degradeEvents` 只返回 `DEGRADED`，或明确注释「SPEECH 仅供引擎路径 / 测试 fixture 使用」。
- **`speak` 的返回值没有「引擎是否接受」的结构化信号**（§2.3），调用者只能自己扫 `record.events` 找 `REJECTED`。
- **新增了两处 `as never`**（`speak.ts:78,103`）：`{ type: 'SPEECH', ts, seat, text }` 与 `Action` 的 `SPEECH` 成员形状一致，这两次类型逃逸没有必要（C-95 的同类问题仍在）。
- **测试质量**：`speak.test.ts` 的 AC-12 用例现在名不副实（P-R7-7）；C-86 的新用例只断言 message 类型、没有喂 reducer（P-R7-1 已独立证明正确，但仓库里缺这一行断言）。
- 正向：`submit` 让「引擎推进」重新成为唯一路径，P-R7-3 / P-R7-6 的相位推进是真实修复；C-86 的合并顺序注释与两个回归锁都清晰、会红。

---

### 5. 探针与恢复

备份在 `/tmp/howl-rfc010-r7-backup/`，覆盖 `src/server/llm/speak.ts`、`src/server/routes/stream.ts`、`src/server/store/game-registry.ts`、`src/client/use-stream.ts`；临时探针为 `tests/server/__r7-probe.test.ts`（9 个用例），跑完已删除。每个变异用 `cp` 从备份恢复，`md5` 逐项相同；**没有使用 `git checkout`**，也没有 `git commit`。

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R7-1 | 真实已提交 `SPEECH` seq 15 + 总线同 id `thinking` / `delta`，`Last-Event-ID: 14`，响应逐条喂 `streamReducer` | 真实路由 + reducer | `[thinking:15, delta:15, done:15]` → `phase=done`、`text='我觉得 2 号像狼'`（C-86 顺序成立） |
| P-R7-2 | 真实 `DAY_SPEECH` 里降级 `speak` | `speak` + replay | `DEGRADED:15` + `SPEECH:16`；总线 `thinking:15 / degraded:15 / done:16`；下一席位 3；`degradations=[2]`；短句 ≤10 |
| P-R7-3 | 真实一天 8 个 AI 全部经 `speak` 正常发言 | `speak` + replay | `phase=DAY_VOTE`、`speakers=[2..9]`、`SPEECH:19..22` + `PHASE_CHANGED:23`，`seq 1..23` 连续 |
| P-R7-4 | 开局（夜晚）调用 `speak` | `speak` + replay | `REJECTED:2`，无 `SPEECH`，replay 通过；但 `speak` 返回成功并发布 `done:2` |
| P-R7-5 | 白天对**非当前席位**调用 `speak` | `speak` + replay | `REJECTED`，相位仍 `DAY_SPEECH`；`speak` 仍返回成功并发布 `done:15` |
| P-R7-6 | 正常说完 7 位后对最后一位降级 | `speak` + replay | `DEGRADED:22` + `SPEECH:23` + `PHASE_CHANGED:24` → `DAY_VOTE`，`seq === events.length` |
| P-R7-7 | 同一席位连续 4 次降级（复刻 AC-12 用例） | `speak` | 第 1 次 `DEGRADED+SPEECH`，第 2–4 次 `DEGRADED+REJECTED`；`calls=8`、`total=4`，相位停在 `DAY_SPEECH` |
| P-R7-8 | 降级发言后换无总线历史的 app，仅 committed 重放；响应喂 reducer | 真实路由 + reducer | `[degraded:15, done:16]` → `phase=done`、`text='我先过。'` |
| P-R7-9 | 开局（夜晚）降级 `speak` | `speak` + replay | `DEGRADED` + `REJECTED`，无 `SPEECH`；总线 `thinking:2 / degraded:2 / done:3` |
| M-R7-1 | `routes/stream.ts` 的 `ordered` 改回 `[...extras, ...fromBus]` | `tests/server/stream.test.ts` | **1 failed / 14 passed**（`expected 'delta' to be 'done'`）；P-R7-1 回到 `speaking` / `我` |
| M-R7-2 | `DEGRADED` 分支改回空文本 `done` | `tests/server/stream.test.ts` | **1 failed / 14 passed**（`degraded` → `done`） |
| M-R7-3 | `speak` 整体改回 `appendEvents`（Round 6 写法） | `tests/server/speak.test.ts` | **1 failed / 3 passed**（C-97 用例红） |
| M-R7-4 | **只把降级分支**改回 `appendEvents`，正常分支保持 `submit` | 全量 `pnpm test`（探针文件已移出） | **69 files / 578 tests 全绿**（降级分支无回归锁） |

**恢复校验**：

```
$ md5 -q src/server/llm/speak.ts src/server/routes/stream.ts src/server/store/game-registry.ts src/client/use-stream.ts
22610511df8f7244282722e780a95650
070fdb37d5f118119feb2030addc52b6
9758257b0723985d95805aa9acb9c828
c952aa1d8d3d3ee6d4e896f850c2bffb

$ md5 -q /tmp/howl-rfc010-r7-backup/{speak.ts,stream.ts,game-registry.ts,use-stream.ts}
22610511df8f7244282722e780a95650
070fdb37d5f118119feb2030addc52b6
9758257b0723985d95805aa9acb9c828
c952aa1d8d3d3ee6d4e896f850c2bffb

$ git status --porcelain
（空）

$ pnpm test
 Test Files  69 passed (69)
      Tests  578 passed (578)
```

---

### 6. 结论

- **Overall Risk Level: Medium**
- **Summary**：C-86 的两项修复都是真的：真实路由 + reducer 下同 id 顺序已是 `thinking → delta → done`，M-R7-1 / M-R7-2 都会打红，C-86 关闭。C-97 的行为也真的修好了：正常、降级、最后一位降级都经 `submit` 推进，夜晚不再写出不可 replay 的 `SPEECH`；但**降级分支没有回归锁**（只改回它，69 / 578 全绿），**AC-12 用例靠被拒绝的提交凑数**（1 次 SPEECH + 3 次 REJECTED 仍绿），且 `speak` 把引擎的 `REJECTED` 当成功、会发布事件流中不存在的 `done`。这三处都是可最小修复的接缝 / 测试问题，不是新的大 bug，但在本 RFC 的评审标准下阻塞。
- **Blocking Issues**：
  1. **C-97 · 降级分支无回归锁**：M-R7-4。补一条 committed 用例：在真实 `DAY_SPEECH` 中让**最后一位**剩余发言人降级，断言 `DEGRADED` + `SPEECH` + `PHASE_CHANGED`、相位离开 `DAY_SPEECH`、`seq` 连续、`stateOf()` 通过；该用例必须在「降级分支改回 `appendEvents`」时变红。
  2. **C-97 · AC-12 用例语义失效**：P-R7-7。把同一席位 4 次的写法改成 4 个不同席位（或 8 席位序列、最后一位降级），断言每次 `SPEECH` 真的推进发言 cursor、最终相位前进、`stateOf()` 通过；不能再让 `REJECTED` 计入「降级轮次」。
  3. **C-97 · `speak` 把 `REJECTED` 当成功**：P-R7-4 / P-R7-5 / P-R7-9。`submit` 后检查 `submitted.ok` 且 `submitted.events` 里确有本席位的 `SPEECH`，否则抛错 / 返回明确的拒绝，不要发布 `done`；降级分支同样检查 `submitted.ok`。补「夜晚 / 非当前席位被拒绝」的用例，这也让第 2 项不可能再假绿。
- **Improvement Suggestions**：① 把 C-86 新用例的最后一条断言从「`types[last] === 'done'`」改成 `streamReducer` 终态，顺带把 `committedMessages` 的测试状态参数改成 `registry.stateOf(withDegraded)`。② 让 `degradeEvents` 只返回 `DEGRADED`，或在注释里明确「`SPEECH` 只用于引擎路径，禁止 `appendEvents`」；否则下一个调用者可能重新引入 C-97。③ 去掉 `speak.ts:78,103` 两处没有必要的 `as never`。④ 降级路径的 `appendEvents` 先 `applyEvent` 到临时状态（失败即不落盘），或把 DEGRADED 也变成一种受校验的 server 事件；当前「先写 DEGRADED、再 submit」不是原子的。⑤ 下一次 docs 提交同步 §8.3 / §8.4 / §8.6 / §8.11 / `TEST-STRATEGY.md` / `README.md` 与 `RFCS.md` §3 的 RFC-011 依赖（C-92 / DOC-1，非阻塞）。
- **Suggested status**：**`Changes requested`**。

---

### 7. Open conflicts（登记到 `RFCS.md` §8.31 Round 7 段）

- **C-86（Round 7 关闭）**：合并顺序与 `DEGRADED → degraded` 映射均已有会红的回归锁（M-R7-1 / M-R7-2）；真实路由 + reducer 终态正确（P-R7-1 / P-R7-8）。committed 用例仍未直接喂 reducer（非阻塞）。
- **C-97（仍阻塞，行为已修 / 测试锁不全）**：正常与降级都走 `submit`（P-R7-2 / P-R7-3 / P-R7-6），夜晚不再写非法 `SPEECH`（P-R7-4 / P-R7-9）；但只回退降级分支全量仍绿（M-R7-4），AC-12 用例已变成「1 次 SPEECH + 3 次 REJECTED」（P-R7-7），且 `speak` 把 `REJECTED` 当成功发布 `done`（P-R7-4 / P-R7-5）。需补降级分支的端到端锁、修正 AC-12 用例、让 `speak` 在引擎拒绝时失败。
- **C-87（本轮未重查）**：C-97 的写回路径部分已由修复覆盖；AC-11 的轮次标记、`src/` 调用者、§8.4 / §8.6 文档按 Round 6 记录保留。若正式交给 RFC-011，按 `AGENTS.md` 硬规则 6 同步依赖表与 §8.6。
- **C-92 / DOC-1（未重查，非阻塞）**：`TEST-STRATEGY.md` 的 RFC-010 小节仍全 `proposed`；`README.md` 的 RFC 状态 / 覆盖数字仍待回写；§8.3 / §8.6 / §8.4 的旧口径仍在。

---

## Round 8 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: Medium**

本轮只复核 Round 7 的三项阻塞修复：**`speak` 把引擎 `REJECTED` 当失败**、**降级分支「走引擎」的回归锁**、**AC-12 用例按当前发言者轮转**。已关闭的 C-85 / C-86 / C-88 / C-89 / C-96 不重查；C-87 的非 C-97 遗留（AC-11 轮次标记、`src/` 调用者）与 C-90 ~ C-95 非阻塞项按 Round 7 记录保留，本轮未重新审计。

一句话：**第 1 项和第 3 项是真的修好了**——拒绝路径返回 `ok:false`、不发 `done`（P-R8-B），删掉 `REJECTED` 检查会让两条用例变红（M-R8-2）；AC-12 现在按 `currentSpeaker` 轮转 4 个席位，`spoken=4` / `calls=8` / `total=4`（P-R8-C），同一席位连说 4 次的旧写法会在第 2 轮被拒、`spoken` 变 1，测试会红。**但第 2 项（降级分支回归锁）不成立：把降级分支改回 `appendEvents` 绕开引擎后，全量 69 files / 581 tests 仍然全绿（M-R8-1）。** 此外，这次修复把 `DEGRADED` 事件挪到短句 `SPEECH` **之后**，没有同步总线消息 id 与历史重放顺序，引入一个新回归：live 的 `degraded` id 与事件 seq 不一致（违反 AC-5 / API-2），刷新 / 重连会把刚显示的降级短句抹掉并停在 `degraded` / 空正文（P-R8-A）。**仍为 `Changes requested`。**

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `c160821`，`git status --porcelain` 为空。

```
$ pnpm typecheck
... TYPECHECK_EXIT=0

$ pnpm lint
... LINT_EXIT=0

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building ssr environment for production...
dist/server/index.js  91.31 kB │ gzip: 30.46 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  69 passed (69)
      Tests  581 passed (581)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`coverage/coverage-summary.json`，只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查服务端 `speak` 写回 / `DEGRADED` 事件顺序 / SSE id / 客户端 reducer 重放；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / Playwright（界面归 RFC-012，`tests/e2e/` 为空），以及需要真实模型的 p95 手工验收（D-6）。不把「跳过」当成 PASS。

**探针方式**：临时探针 `tests/server/__r8-probe.test.ts`（4 个用例，跑完已删除）；变异用 `/tmp/howl-rfc010-r8-backup/speak.ts` 的文件备份恢复，**未使用 `git checkout`**，也没有 `git commit`。恢复后 `speak.ts` 的 `md5` 与备份相同（`ed036cca6a21e15bc00d21d81c8493d3`），探针文件已删除，全量 69 / 581 复跑全绿，`git status --porcelain` 为空（见 §7）。

---

### 1. C-97 第 1 项 · `REJECTED` 当失败 —— 关闭

**行为成立。** `src/server/llm/speak.ts:70-85` 现在先看 `submitted.ok`，再扫 `submitted.events` 里的 `REJECTED`；命中就返回 `{ ok: false, code }`，且在任何 `bus.publish(done / degraded)` 之前返回。返回值是真正的可判别联合（`speak.ts:30-40`），`tests/server/speak.test.ts:94,117,250` 等调用点都改为先处理失败。独立探针：

```
P-R8-B night normal=   {"ok":false,"code":"PHASE_MISMATCH",
                        "events":["GAME_STARTED:1","REJECTED:2"],"bus":["thinking:2"]}
P-R8-B night degraded= {"ok":false,"code":"PHASE_MISMATCH",
                        "events":["GAME_STARTED:1","REJECTED:2"],"bus":["thinking:2"]}
P-R8-B day normal wrong seat=   {"ok":false,"code":"NOT_YOUR_TURN",
                                 "newEvents":["REJECTED:15"],"bus":["thinking:15"],
                                 "expectedSpeaker":2,"tried":1}
P-R8-B day degraded wrong seat= {"ok":false,"code":"NOT_YOUR_TURN",
                                 "newEvents":["REJECTED:15"],"bus":["thinking:15"],
                                 "expectedSpeaker":2,"tried":1}
```

夜晚 / 非当前席位、正常 / 降级四条路径都没有 `done`、没有 `degraded`、没有多写 `SPEECH` / `DEGRADED`，只是保留了提交前的 `thinking`。**回归锁成立**：删掉 `speak.ts:76-85` 的 `rejected` 分支后：

```
$ pnpm vitest run tests/server/speak.test.ts --project unit
 Tests  2 failed | 5 passed (7)
  FAIL  夜晚调用返回 ok=false，且不向总线发 done        expected true to be false
  FAIL  非当前发言者返回 ok=false                       expected true to be false
```

这与 Round 7 要求的「夜晚 / 非当前席位被拒绝」一致。**第 1 项关闭。**

**非阻塞小项**：`speak` 在知道会被拒绝之前已经发了 `thinking`，失败后总线留下一条没有终结消息的 `thinking`（`speak.ts:49`）。RFC-011 的调用方必须处理 `ok:false`（例如不要进入 thinking UI），否则界面会停在「思考中」；当前没有生产调用者，不据此阻塞。另外，仓库里没有「夜晚 / 非当前席位 + 降级」的组合用例（P-R8-B 已独立验过行为正确），建议补一条，锁住「被拒绝时连 `DEGRADED` 都不写」。

---

### 2. C-97 第 2 项 · 降级分支「走引擎」的回归锁 —— 不成立（阻塞）

Round 7 新增的用例是 `tests/server/speak.test.ts:236-255`：

```ts
it('降级一轮之后，当前发言者换人', async () => {
  ...
  const before = registry.stateOf(record).speech?.spoken.length ?? 0;
  const result = await speak({ ... attempt: async () => ({ text: '', failed: true }) });
  const after = registry.stateOf(result.record).speech?.spoken.length ?? 0;
  expect(after).toBe(before + 1);
});
```

RFC §8.13 据此声称「绕开引擎时这条会红」（`RFCs/RFC-010...:255`）。**实跑不成立。** 把降级分支改回 Round 6 的写法——不调用 `submit`，直接用 `appendEvents` 写 `DEGRADED` + 短句 `SPEECH`（正常分支保持 `submit`）——全量测试仍然全绿：

```
$ pnpm test
 Test Files  69 passed (69)
      Tests  581 passed (581)
```

**根因**：`speech.spoken` 是 `applyEvent` 折叠出来的，不是 `submit` 的 handler 写的。`src/engine/apply.ts:81-83` 对 `SPEECH` / `SPEECH_SKIPPED` 一律 `appendSpoken(base, seat)`——**只要事件流里有这条 `SPEECH`，不管它是 `submit` 还是 `appendEvents` 写进去的，`spoken` 都会 +1**。降级路径上 `submit` 唯一独有的行为是 `advanceIfDone`（`src/engine/phases/day.ts:118-147`）：**最后一位**发言者说完后补 `PHASE_CHANGED(DAY_SPEECH → DAY_VOTE)`。新用例用的是当天第一位发言人（还有 7 位没说），本来就不会触发相位推进，所以引擎路径和 `appendEvents` 路径在这里没有可观测差异。

这是 TEST-1 缺口，而且与 Round 7 自己的阻塞项要求不一致——Round 7 原文要求「在真实 `DAY_SPEECH` 中让**最后一位**剩余发言人降级，断言 `DEGRADED` + `SPEECH` + `PHASE_CHANGED`、相位离开 `DAY_SPEECH`、`seq` 连续、`stateOf()` 通过；该用例必须在『降级分支改回 `appendEvents`』时变红」。修复方向应回到这条：

1. 先正常说完 7 位，再让第 8 位降级；断言新增事件里有 `SPEECH` + `PHASE_CHANGED`，`registry.stateOf(result.record).phase === 'DAY_VOTE'`，`seq` 连续，`stateOf()` 不抛；
2. 或（更直接）断言 `result.record.applied` 里出现了这次 `SPEECH` 动作（`submit` 会写 `applied`，`appendEvents` 不会）；
3. 用 M-R8-1 验证：改回 `appendEvents` 后该用例必须红。

**第 2 项仍 Open（阻塞）。**

---

### 3. C-97 第 3 项 · AC-12 用例轮转 —— 关闭

`tests/server/speak.test.ts:129-164` 现在每轮先取 `currentSpeaker(registry.stateOf(current))`，再用它调 `speak`，并断言 `spoken === 4`、`calls === 8`、`degradation.total === 4`。独立探针（P-R8-C）在真实一天里跑 4 轮降级：

```
P-R8-C rotated= {"rounds":[
  {"seat":2,"ok":true,"events":["SPEECH:15","DEGRADED:16"],"next":3,"spoken":1},
  {"seat":3,"ok":true,"events":["SPEECH:17","DEGRADED:18"],"next":4,"spoken":2},
  {"seat":4,"ok":true,"events":["SPEECH:19","DEGRADED:20"],"next":5,"spoken":3},
  {"seat":5,"ok":true,"events":["SPEECH:21","DEGRADED:22"],"next":6,"spoken":4}],
  "spoken":4,"calls":8,"total":4,"phase":"DAY_SPEECH","nextSpeaker":6}
```

对照组（Round 7 的旧写法：同一席位连说 4 次）在**当前**正确实现下是：

```
P-R8-C fixed seat= {"rounds":[
  {"ok":true,"events":["SPEECH:15","DEGRADED:16"]},
  {"ok":false,"code":"NOT_YOUR_TURN","events":["REJECTED:17"]}],
  "calls":4,"total":1,"phase":"DAY_SPEECH"}
```

也就是说，旧的同席位写法今天会在第 2 轮 `break`，`spoken` 只有 1，新断言会红。**第 3 项关闭。** 非阻塞建议：顺手断言 4 轮的席位互不相同、第 4 轮之后仍存在下一发言人（`currentSpeaker` 不为 `undefined`），把「对局未卡死」写死，而不是只靠 `spoken` 代理。

---

### 4. C-98（新，阻塞）· 降级事件被挪到 `SPEECH` 之后，id 与重放语义回归

Round 7 为了让 `REJECTED` 检查发生在写 `DEGRADED` 之前，把降级分支改成了：

1. `submit(SPEECH)`（`speak.ts:63-68`）→ `SPEECH` 的 seq 为 `N`；
2. 成功后 `appendEvents(DEGRADED)`（`speak.ts:89-100`）→ `DEGRADED` 的 seq 为 `N+1`（最后一位发言时，`submit` 还会先产出 `PHASE_CHANGED`，于是是 `N+2`）；
3. 总线却仍用 `nextSeq`（= `N`）发 `degraded`（`speak.ts:102`），再用 `nextSeq` 发 `done`（`speak.ts:103-108`）。

这带来三个可观测问题。

**4.1 live 的 `degraded` 消息 id 不等于事件 seq（AC-5 / API-2）**

`src/shared/stream.ts:9` 写得很明确：「`id` 恒等于对应事件的 `seq`（API-2）」。P-R8-A 在真实 `DAY_SPEECH` 里让当前发言人降级：

```
P-R8-A events= ["SPEECH:15","DEGRADED:16"]
P-R8-A bus=    ["thinking:15","degraded:15","done:15(我先过。)"]
P-R8-A committed tail= ["done:15(我先过。)","degraded:16"]
```

`degraded` 的事件 seq 是 16，live 消息 id 是 15；而 `committedMessages`（`src/server/routes/stream.ts:47-51`）按事件 seq 映射出的是 `degraded:16`。同一个标记在 live 与历史里 id 不一致。最后一位降级更明显（P-R8-D）：

```
P-R8-D newEvents= ["SPEECH:22","PHASE_CHANGED:23","DEGRADED:24"]
P-R8-D busTail= [...,"thinking:22","degraded:22","done:22(我先过。)"]
```

`degraded:22` 与 `DEGRADED:24` 相差 2。现有 AC-5 用例（`tests/server/stream.test.ts:130-149`）只把 `SPEECH` 的 seq 拿来比，完全不覆盖 `degraded`，所以套件看不到。

**4.2 刷新 / 重连会把短句抹掉，并停在 `degraded`**

`streamReducer` 的 `degraded` 分支会清空 `text` 并把 `phase` 置为 `degraded`（`src/client/use-stream.ts:95-104`）。Round 6 的顺序是 `DEGRADED → SPEECH`，历史重放 `[degraded, done]` 最终停在 `done` / 短句（P-R7-8）；现在顺序反了，历史是 `[done, degraded]`：

```
P-R8-A refresh(reduce committed)= {"phase":"degraded","text":"","lastId":16}
P-R8-A live(reduce bus)=          {"phase":"done","text":"我先过。","lastId":15}
P-R8-A refresh route tail= ["done:15(我先过。)","degraded:16"]
P-R8-A refresh route state= {"phase":"degraded","text":"","lastId":16}
```

不只是「刷新后看不到」，**在线重连也会把已经显示的短句清掉**：客户端收到 live 的 `done:15` 后 `lastId=15`，重连带 `Last-Event-ID: 15`，总线重放 `id===15` 的那段（thinking / degraded / done），`committedMessages` 又补上 `degraded:16`，最终状态：

```
P-R8-A reconnect frames= ["degraded:16"]
P-R8-A reconnect state=  {"phase":"degraded","text":"","lastId":16}
```

这破坏了 `routes/stream.ts:19-20` 写下的「刷新看到历史、实时看到增量，两路看到同一段对话」，也与 AC-9「降级时前端收到 `degraded` 并显示可见提示」的意图不一致——live 有短句、刷新/重连没有。AC-10 的推进不受影响（见 §5），但这条是用户可见的回归。

**4.3 事件顺序与 RFC 记录不一致（DOC-1）**

RFC §8.12 明确写的是「降级路径**先** `appendEvents` 补 `DEGRADED` 标记，**再**走同一条通道写短句」（`RFCs/RFC-010...:244`）；`src/server/llm/turn.ts:131` 的 `degradeEvents()` 也仍注释「`DEGRADED` 在前，短句 `SPEECH` 在后」。Round 7 的实现反了过来，但 §8.13 只记了「补回归锁 / 改 AC-12」，没有记录这次顺序变更及其后果。测试侧也没跟上：C-86 的历史用例（`tests/server/stream.test.ts:403-439`）仍手工构造 `DEGRADED` 在 `SPEECH` 之前，断言 `['degraded','done']`，**与真实生产顺序相反**，所以它既没抓到 4.1，也没抓到 4.2。

另外，最后一位降级现在把 `DEGRADED` 写在 `PHASE_CHANGED` **之后**（`SPEECH:22, PHASE_CHANGED:23, DEGRADED:24`）。RFC-014 的复盘要按 `DEGRADED` 标「发生降级的轮次」（AC-7 / AC-11），事件落在 `DAY_VOTE` 之后会让「轮次」的归属更难判；AC-11 本来就是未关闭的非阻塞项，这里只提示修复顺序时一并考虑。

**修复方向**（任选其一，但必须让事件顺序、总线 id、committed 重放与 reducer 终态一致）：

- **(a) 恢复 `DEGRADED → SPEECH`**：在写 `DEGRADED` 之前用引擎导出的纯函数做接受性预检（`currentSpeaker` / phase），或把 `DEGRADED` 变成引擎在 `SPEECH` handler 内产出的同批事件（最干净，但改 engine 接口，需登记）。
- **(b) 保留 `SPEECH → DEGRADED`**：总线先发 `done`（id = `SPEECH` seq）、再发 `degraded`（id = `DEGRADED` seq），并调整 reducer / committed 映射，让 `degraded` 不再清空刚显示的短句（否则刷新仍会丢正文）。这等于修改 AC-9 的展示语义，需要写进 RFC。

无论哪条，至少补三组测试：① live 的 `degraded.id === DEGRADED.seq`；② 刷新 / 重连后的终态与 live 一致（`done` + 短句）；③ C-86 的 fixture 使用真实事件顺序。**列为阻塞。**

---

### 5. 逐条验收标准（只列本轮受影响的）

| AC | Round 7 | Round 8 | 依据 |
|---|---|---|---|
| 5 | PASS | **FAIL（回归）** | P-R8-A：live `degraded:15` vs `DEGRADED:16`；AC-5 用例只比 `SPEECH` seq，未覆盖 `degraded` |
| 7 | PASS | **PASS（未变）** | P-R8-C / P-R8-D：`DEGRADED` + ≤10 字短句，`seq` 连续 |
| 9 | PASS | **NEEDS WORK（回归）** | live 有 `degraded` 提示；刷新 / 重连终态 `degraded` / 空正文（P-R8-A） |
| 10 | PASS | **PASS（未变）** | P-R8-C 下一席位 3；P-R8-D 最后一位降级 → `DAY_VOTE`，`seq 24 === len 24` |
| 12 | NEEDS WORK | **PASS（本轮）** | P-R8-C；同席位旧写法在第 2 轮被拒、`spoken=1`，新断言会红 |
| 1/2/3/4/6/8/11 | — | **未重查** | 本轮没有触碰 / 属已关闭或按记录保留的非阻塞项 |

---

### 6. 五个审查维度

#### 6.1 RFC ADHERENCE —— **NEEDS WORK**

- 用户点名的三项：**第 1 项关闭**（P-R8-B + M-R8-2），**第 3 项关闭**（P-R8-C），**第 2 项仍不成立**（M-R8-1 全绿）。
- 新回归 **C-98**：AC-5 / API-2 的 id 契约被破坏，刷新 / 重连丢短句；且 §8.12 的「先 DEGRADED 后短句」被实现反转但未记录（DOC-1）。
- 文档漂移：§8.3 仍没有 `speak.ts` / `turn.ts` / `speak.test.ts`；§8.6 仍写「路由用 `reply.send` 一次写完，持续推送在 RFC-012」；§8.4 的 AC-10 / 11 / 12 仍是旧证据；`RFCS.md` §3 的 RFC-010 后继仍是 `—`。归 C-92 / DOC-1 非阻塞债务（本轮未重审），但 C-98 相关的 §8.12 / §8.13 应在下一次修复中一并回写。

#### 6.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：`src/engine/` 未新增 UI / server / 网络依赖。 |
| `ARCH-4` / `ARCH-9` | **PASS**：引擎仍是唯一权威；客户端 reducer 只是呈现层。 |
| `DATA-1` | **PASS**：P-R8-C / P-R8-D 的事件 `seq` 连续（15,16 / 17,18 / … / 22,23,24），`state.seq === events.length`。 |
| `DATA-3` | **PASS**：P-R8-A / C / D 的 `stateOf()` / `replay` 均不抛。 |
| `API-2` | **FAIL**：live `degraded` 的 `id`（15 / 22）不等于 `DEGRADED` 事件 seq（16 / 24）。 |
| `TEST-1` | **FAIL**：第 2 项的回归锁无效（M-R8-1 全量 581 绿）；C-98 无测试（AC-5 用例只覆盖 `SPEECH`）。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未下降。 |
| `DOC-1` | **NEEDS WORK**：§8.12 / §8.13 与实现不一致（顺序反转、声称会红的锁实际不红）。 |
| `AI-3` / `AI-7` | **未重查**：未改调用超时 / 重试配置。 |
| `SEC-5` | **PASS**：`speak` 不在 HTTP 路由上；SSE 仍先过可见性过滤；没有新增密钥或完整状态序列化。 |

#### 6.3 SECURITY —— **PASS**

本轮改动没有新增对外输入面、密钥或日志：`speak` 仍不在 HTTP 路由上，`committedMessages` 仍先过 `isVisibleTo`，路由仍在 `resolveSession` 之后校验 `session.gameIds`。C-90 的可见性回归锁仍是未重查的非阻塞项，本轮未改变其状态。C-98 只影响发言流消息的 id / 顺序，不泄露非可见事件。

#### 6.4 PERFORMANCE —— **N/A**

本轮是写回路径与测试改动，没有新增循环、查询或 N+1；降级路径现在多一次 `submit` 的 `stateOf` 全量 replay 和一次 `appendEvents`，与 Round 7 同量级，当前规模可接受。既有的「`committedMessages` 每次连接扫描全部历史」「`PassThrough` 无 backpressure」等旧非阻塞项未变，本轮不重新审计。

#### 6.5 MAINTAINABILITY —— **NEEDS WORK**

- **测试名与注释名不副实**：`tests/server/speak.test.ts:236` 的「降级发言也走引擎」只证明「事件流里有 `SPEECH`」，不证明走 `submit`；M-R8-1 就是反证。RFC §8.13 的「绕开引擎时这条会红」也应删掉或改成真实成立的条件。
- **C-86 fixture 失真**：`tests/server/stream.test.ts:403-439` 手工构造的顺序（`DEGRADED` 前、`SPEECH` 后）已不是生产顺序，且只断言消息类型、未喂 reducer；应改成真实顺序并断言 `streamReducer` 终态。
- **两套顺序并存**：`degradeEvents()`（`turn.ts:131-157`）仍产出 `DEGRADED + SPEECH` 且注释「DEGRADED 在前」，生产路径却只取第一条并反向写；下一个调用者很容易照文档写错（Round 7 已提过，仍未处理）。
- **`unstable` 重复计算**：降级返回里用 `turn.degradation.consecutive >= UNSTABLE_AFTER`（`speak.ts:116`），而 `turn` 本身已有 `unstable` 字段；二者等价但容易漂移。
- **两处 `as never`**（`speak.ts:66` 及测试中的注入）仍是 C-95 的同类类型逃逸。
- **AC-12 可再加强**：断言 4 个席位互异、第 4 轮后仍有下一发言人，避免未来「返回 ok 但不写事件」的实现假绿。
- **正向**：第 1 项的实现小而清晰，`ok:false` 路径在发 `done` 之前返回，探针和反向变异都干净；第 3 项的轮转也确实消除了「用被拒绝的提交凑数」。

---

### 7. 探针与恢复

备份在 `/tmp/howl-rfc010-r8-backup/speak.ts`；临时探针为 `tests/server/__r8-probe.test.ts`（4 个用例），跑完已删除。源码变异一律用 `cp` 从备份恢复，**没有使用 `git checkout`**，也没有 `git commit`。

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R8-A | 真实 `DAY_SPEECH` 里降级当前发言人；对比事件、总线、committed、刷新 / 重连 | `speak` + 真实路由 + reducer | `SPEECH:15 + DEGRADED:16`；bus `thinking:15 / degraded:15 / done:15`；刷新 / 重连终态 `degraded` / 空正文（C-98） |
| P-R8-B | 夜晚正常 / 夜晚降级 / 白天非当前席位正常 / 白天非当前席位降级 | `speak` | 四条均 `ok:false`（`PHASE_MISMATCH` / `NOT_YOUR_TURN`），无 `done` / `degraded` / `SPEECH`（第 1 项成立） |
| P-R8-C | 按 `currentSpeaker` 轮转 4 轮降级 vs 同一席位 4 次 | `speak` + replay | 轮转：席位 2/3/4/5、`spoken=4`、`calls=8`、`total=4`、下一席位 6；同席位：第 2 轮 `NOT_YOUR_TURN`、`spoken=1`（第 3 项成立） |
| P-R8-D | 正常说完 7 位后让最后一位降级 | `speak` + replay | `SPEECH:22 + PHASE_CHANGED:23 + DEGRADED:24` → `DAY_VOTE`，`seq===len===24`；bus `degraded:22`（C-98 的 id 偏差更大） |
| M-R8-1 | 只把降级分支改回 `appendEvents([DEGRADED, SPEECH])`，不调 `submit` | **全量 `pnpm test`**（探针已移出） | **69 files / 581 tests 全绿**（第 2 项回归锁不成立） |
| M-R8-2 | 删掉 `speak.ts:76-85` 的 `REJECTED` 检查 | `tests/server/speak.test.ts` | **2 failed / 5 passed**（夜晚、非当前席位，`expected true to be false`） |

**恢复校验**：

```
$ md5 -q src/server/llm/speak.ts
ed036cca6a21e15bc00d21d81c8493d3
$ md5 -q /tmp/howl-rfc010-r8-backup/speak.ts
ed036cca6a21e15bc00d21d81c8493d3

$ ls tests/server/__r8-probe.test.ts
No such file or directory

$ git status --porcelain
（空）

$ pnpm test
 Test Files  69 passed (69)
      Tests  581 passed (581)
```

---

### 8. 结论

- **Overall Risk Level: Medium**
- **Summary**：第 1 项（`REJECTED` 当失败）和第 3 项（AC-12 轮转）都真的修好了，并且第 1 项有会红的反向锁。第 2 项声称的「降级分支绕开引擎会红」不成立——`spoken` 由 `applyEvent` 折叠 `SPEECH` 推进，和写回路径无关，M-R8-1 全量 581 绿；要用最后一位降级 + `PHASE_CHANGED` / 离开 `DAY_SPEECH` 才能锁住。同时，修复把 `DEGRADED` 挪到 `SPEECH` 之后却没同步总线 id 和历史顺序，引入了 C-98：live `degraded` id ≠ 事件 seq（AC-5 / API-2），刷新 / 重连会抹掉短句并停在 `degraded`。
- **Blocking Issues**：
  1. **C-97 第 2 项 · 降级分支回归锁无效**：M-R8-1 全量 69 / 581 绿。改成「7 位正常 + 最后一位降级」并断言 `SPEECH` + `PHASE_CHANGED` + 离开 `DAY_SPEECH` + `seq` 连续 + `stateOf()` 通过；该用例必须在 `appendEvents` 绕开引擎时变红。同步修正 §8.13 的「绕开引擎时这条会红」与测试名。
  2. **C-98 · 降级事件顺序 / id / 重放回归**：`speak.ts:89-108` 在 `submit` 后追加 `DEGRADED`（seq `N+1` / 最后一位 `N+2`），总线却用 `nextSeq`（`N`）发 `degraded`；live 与 committed 的 id 不一致（P-R8-A / P-R8-D），刷新 / 重连终态 `degraded` / 空正文。修复时二选一：恢复 `DEGRADED → SPEECH`（并在写前做接受性预检 / 让引擎同批产出），或保留新顺序并同步 `done` / `degraded` 的 id 与 reducer 语义；补 live id、刷新 / 重连终态、真实 fixture 三组测试，并更新 §8.12 / §8.13。
- **Improvement Suggestions**：① 补「夜晚 / 非当前席位 + 降级」拒绝用例，锁住「拒绝时连 `DEGRADED` 都不写」；② AC-12 断言 4 个席位互异、第 4 轮后仍有下一发言人；③ 消除 `degradeEvents()` 与生产路径的顺序分叉（只返回 `DEGRADED` 或明确注释仅供 fixture）；④ 去掉 `speak.ts:66` 的 `as never`，用 `turn.unstable` 替代重复计算；⑤ 下一次 docs 提交同步 §8.3 / §8.4 / §8.6 / §8.11 / `TEST-STRATEGY.md` / `README.md` 与 `RFCS.md` §3 的 RFC-011 依赖（C-92 / DOC-1，非阻塞）；⑥ 拒绝时已发 `thinking` 的悬挂问题留给 RFC-011 的调用方契约（`ok:false` 必须清掉 thinking UI）。
- **Suggested status**：**`Changes requested`**。

---

### 9. Open conflicts（登记到 `RFCS.md` §8.31 Round 8 段）

- **C-97（第 1 / 3 项关闭，第 2 项仍阻塞）**：`REJECTED` 当失败已实现并有反向锁（M-R8-2 2 failed）；AC-12 轮转成立（P-R8-C，同席位旧写法会红）。但降级分支「走引擎」的回归锁无效（M-R8-1 全量 581 绿），需最后一位降级 + `PHASE_CHANGED` 的断言。
- **C-98（新，阻塞）**：`DEGRADED` 被挪到 `SPEECH` 之后，live `degraded` id 与事件 seq 不一致（AC-5 / API-2），刷新 / 重连丢短句（AC-9）；§8.12 的旧顺序仍写在文档里，C-86 fixture 与真实顺序相反。
- **C-86（Round 7 关闭，本轮不重开）**：类型映射与合并顺序本身未退化；C-98 是**生产侧事件顺序**的新问题，不是 C-86 的映射问题。
- **C-87 / C-90 ~ C-95（未重查，按 Round 7 记录保留）**：AC-11 轮次标记、`src/` 调用者、`TEST-STRATEGY.md` / `README.md` / §8.3 / §8.4 / §8.6 的文档漂移仍是非阻塞债务；其中 §8.12 / §8.13 与 C-98 直接相关，应随 C-98 一起改。

---

## Round 9 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: Medium**

本轮只复核 Round 8 的两项阻塞修复：**C-97 的降级分支回归锁**、**C-98 的降级消息 id / 重放语义**。已关闭的 C-85 / C-86 / C-88 / C-89 / C-96 与 Round 8 关闭的 C-97 第 1 / 3 项不重查；C-87 的非 C-97 遗留、C-90 ~ C-95 非阻塞项按 Round 8 记录保留，本轮未重新审计。

一句话：**C-97 真的修好了**——把降级分支改回 `appendEvents` 绕开引擎后，新用例在 `expect(state.phase).not.toBe('DAY_SPEECH')` 精确打红（M-R9-1：1 failed / 7 passed），`seq` 连续性也在同一条用例里锁住。**C-98 只修好了一半**——普通席位降级时 `done:15` / `degraded:16` 与事件 seq 对齐、刷新与实时终态一致（P-R9-A），但**最后一位发言者降级时 `degraded` 仍是 `nextSeq + 1`，而 `PHASE_CHANGED` 已经占用了那个 seq**（P-R9-B：总线 `degraded:23` vs 事件 `DEGRADED:24`）；真实路由的新连接 / 重连因此各出现两条 `degraded`（`degraded:23` + `degraded:24`）。这正是 AC-5 / API-2 的 id 契约，而全量套件看不到它。**仍为 `Changes requested`。**

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `b08091b`，`git status --porcelain` 为空。

```
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
dist/server/index.js  91.31 kB │ gzip: 30.46 kB
BUILD_EXIT=0

$ pnpm test
 Test Files  69 passed (69)
      Tests  583 passed (583)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`coverage/coverage-summary.json`，只覆盖 `src/engine/**`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮检查 `speak` 写回、SSE id 契约、客户端 reducer 与真实路由的刷新 / 重连；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / Playwright（界面归 RFC-012，`tests/e2e/` 为空），以及需要真实模型的 p95 手工验收（D-6）。不把「跳过」当成 PASS。

**探针方式**：临时探针 `tests/server/__r9-probe.test.ts`（2 个用例，跑完已删除）；变异用 `/tmp/howl-rfc010-r9-backup/` 的文件备份恢复，**未使用 `git checkout`**，也没有 `git commit`。恢复后 `speak.ts` 的 `md5` 为 `f4c3846d453ceb6c17571d262028e71a`、`use-stream.ts` 为 `0429ecccc6f7055c75429040168bfe6b`，均与备份一致；探针已删除，全量 69 / 583 复跑全绿，`git status --porcelain` 为空（见 §6）。

---

### 1. C-97 第 2 项 · 降级分支的回归锁 —— 关闭

**行为与锁都成立。** `tests/server/speak.test.ts:257-294` 现在先按 `currentSpeaker` 正常说完整天，只在最后一位（`isLast = index === total - 1`）让 `attempt` 返回 `failed: true`，然后断言：

- `registry.stateOf(current).phase` 不再是 `DAY_SPEECH`（`:288`）；
- 事件流 `seq` 逐条连续（`:291-292`）。

正向探针 P-R9-B 在真实一天里跑出：

```
events tail = SPEECH:22, PHASE_CHANGED:23, DEGRADED:24
phase       = DAY_VOTE
seq         = 连续（1..24）
```

即最后一位降级确实经 `submit` 触发了 `advanceIfDone` → `PHASE_CHANGED(DAY_SPEECH → DAY_VOTE)`，并补上 `DEGRADED`。

**反向锁成立（M-R9-1）**：只把降级分支改回「`appendEvents([DEGRADED, 短句 SPEECH])` 绕开 `submit`」、正常分支保持原样，`tests/server/speak.test.ts` 变为 **1 failed / 7 passed**，失败点正是新用例的相位断言：

```
FAIL  C-97 · 最后一位席位降级时也要推进相位
AssertionError: expected 'DAY_SPEECH' not to be 'DAY_SPEECH'
 ❯ tests/server/speak.test.ts:288:29
```

`seq` 连续断言本身不会因为绕开引擎而红（`appendEvents` 写的 seq 也连续），真正锁住引擎的是相位断言；当前的组合已经足够——绕开引擎时相位停在 `DAY_SPEECH`。**关闭。**

**非阻塞残项**：① `tests/server/speak.test.ts:236` 的旧用例名「降级发言也走引擎」仍保留，M-R9-1 下它是绿的，名不副实；② RFC §8.13:255 仍写「绕开引擎时这条会红」，指的是那条旧用例，陈述不成立；应一起改名 / 改成「最后一位」的表述，但不影响本轮行为。③ 新用例没有显式断言 `DEGRADED` 事件存在（只有相位与 seq），若将来降级路径只写短句不写 `DEGRADED`，它仍会绿；建议补一条 `DEGRADED` 断言（AC-7 的主路径已有，但这条最后一位路径没有）。

---

### 2. C-98 · 降级消息 id 与重放语义 —— 部分修复，仍 Open（阻塞）

#### 2.1 已修复的部分：普通席位 + 正文保留

P-R9-A 在真实 `DAY_SPEECH` 里让当前（非最后）发言人降级：

```
events     = SPEECH:15, DEGRADED:16
bus        = thinking:15, done:15, degraded:16
live       = { phase: 'degraded', text: '我先过。', lastId: 16 }
committed  = { phase: 'degraded', text: '我先过。', lastId: 16 }
```

`done.id === SPEECH.seq`、`degraded.id === DEGRADED.seq` 在**没有其他事件插在中间**时成立，刷新与实时终态一致（`text` 保留）。M-R9-2 把 `degraded` 分支改回 `text: ''`，`tests/client/use-stream.test.ts` **1 failed / 11 passed**，失败在 `:151` 的 `expect(state.text).toBe('我先过。')`——「不清正文」有回归锁。Round 8 review 的 4.2（刷新 / 重连丢短句）在普通席位这条路径上关闭。

#### 2.2 仍未修复：最后一位降级时 `degraded.id` 差 1

`src/server/llm/speak.ts:113` 仍写死 `id: nextSeq + 1`，注释（`:102-104`）假设 `DEGRADED` 紧跟在 `SPEECH` 之后。但最后一位发言时 `submit` 先产出 `PHASE_CHANGED`（`src/engine/phases/day.ts:140-146` 的 `advanceIfDone`），`DEGRADED` 被 `appendEvents` 追加到 `seq = nextSeq + 2`。P-R9-B：

```
events tail      = SPEECH:22, PHASE_CHANGED:23, DEGRADED:24
bus tail         = thinking:22, done:22, degraded:23
bus done.id      = 22   （= SPEECH.seq，正确）
bus degraded.id  = 23   （≠ DEGRADED.seq 24）
fresh route      = ..., done:22, degraded:23, degraded:24
reconnect from 22= thinking:22, done:22, degraded:23, degraded:24
live state       = { phase: 'degraded', text: '我先过。', lastId: 23 }
refresh state    = { phase: 'degraded', text: '我先过。', lastId: 24 }
```

三个后果：

1. **AC-5 / API-2 仍被违反**：`src/shared/stream.ts:9` 写的是「`id` 恒等于对应事件的 `seq`」；`degraded:23` 对应的是 `PHASE_CHANGED:23`，不是 `DEGRADED:24`。新增的注释和 RFC §8.14 都声称「`degraded` 用 `DEGRADED` 事件的 seq」，在最后一位场景不成立。
2. **同一条降级在真实路由上出现两条 `degraded`**：总线发 `degraded:23`，`committedMessages` 按事件发 `degraded:24`；`routes/stream.ts` 的 `busIds` 去重只按 id，两个 id 不同，于是全新连接与重连都各发两次。`lastId` 被推到 24，虽然 `degraded` 分支幂等、正文不丢，但违反 AC-5 的「不重复」。
3. **live 与历史仍不一致**：`lastId` 23 vs 24；`done` 的 id 恰好对了（`SPEECH` 是 `submit` 的第一条事件），`degraded` 的 id 没有从写入结果回读，而是继续用算术推导。

**根因**：`nextSeq + 1` 假设「`SPEECH` 后面紧邻 `DEGRADED`」，而 `submit` 的事件批里可能先插入 `PHASE_CHANGED`。修复只需一行——用 append 后的真实 seq：

```ts
const degradedEvent = record.events[record.events.length - 1] as EventEnvelope;
input.bus.publish(record.gameId, { type: 'degraded', id: degradedEvent.seq, seat: input.seat });
```

（`done` 也建议从 `submitted.events.find((event) => event.type === 'SPEECH')?.seq` 取，避免同类推导。）

#### 2.3 测试缺口

Round 8 review 要求的三组测试只落实了第三组的一半：

| 要求 | 现状 |
|---|---|
| ① live 的 `degraded.id === DEGRADED.seq` | **没有**。`tests/server/stream.test.ts:121-150` 的 AC-5 用例只取 `record.events.filter(type === 'SPEECH')` 的 seq，完全不看 `DEGRADED` / `degraded`；`tests/server/speak.test.ts:103-127` 只断言总线里有 `degraded`，不断言 id。 |
| ② 刷新 / 重连终态与 live 一致 | **没有**。`tests/client/use-stream.test.ts:145-154` 是手工喂三条消息的 reducer 单测，不经过 `speak`、`committedMessages` 或路由；fixture（`stream.test.ts:403-439`）只测 `committedMessages` 的类型映射，不喂 reducer。 |
| ③ C-86 fixture 使用真实顺序 | **做了**（`SPEECH:16` → `DEGRADED:17`），但 `:404` 的用例名仍是「历史路径里 `DEGRADED + SPEECH` → `[degraded, done]`」，与 fixture 和断言 `['done', 'degraded']` 相反，属误导性命名。 |

M-R9-B 与全绿套件已经证明缺口①真实存在：`degraded:23` vs `DEGRADED:24` 能被 69 files / 583 tests 全部放过。

#### 2.4 文档偏差（随 C-98 一起改）

- RFC §8.14:267 声称「`degraded` 用 `DEGRADED` 事件的 seq」——在最后一位场景不成立；应写明限制或按修复后的实际行为改写。
- RFC §8.12:244 仍写「降级路径先 `appendEvents` 补 `DEGRADED`，再走同一条通道写短句」，与当前生产顺序（`SPEECH → PHASE_CHANGED? → DEGRADED`）相反。
- `src/server/llm/turn.ts:131` 的 `degradeEvents()` 注释仍写「`DEGRADED` 在前，短句 `SPEECH` 在后」；该函数已无生产调用者，只有测试 fixture 在用，两套顺序并存容易让下一个调用者照文档写错（Round 7 / Round 8 已提过，仍未处理）。

**C-98 仍 Open（阻塞）。** 修复时至少补上 2.3 的①②两组测试；②必须走真实 `speak` + `committedMessages` / 路由，并覆盖「最后一位降级」这个已经出现在 C-97 用例里的场景。

---

### 3. 逐条验收标准（只列本轮受影响的）

| AC | Round 8 | Round 9 | 依据 |
|---|---|---|---|
| 5 | FAIL（回归） | **FAIL（部分修复）** | P-R9-A：普通席位 `degraded:16 === DEGRADED:16`；P-R9-B：最后一位 `degraded:23` vs `DEGRADED:24`，真实路由出现两条 `degraded`；AC-5 用例仍只看 `SPEECH` |
| 7 | PASS | **PASS（未变）** | P-R9-B：`DEGRADED` + 短句 ≤ 10、`seq` 连续 |
| 9 | NEEDS WORK（回归） | **PASS（修复）** | P-R9-A / P-R9-B：live / 刷新 / 重连 `text='我先过。'`、`phase='degraded'`；M-R9-2 锁定「不清正文」 |
| 10 | PASS | **PASS（未变）** | P-R9-B：最后一位降级后 `phase=DAY_VOTE`，`seq 24 === events.length` |
| 12 | PASS | **未重查** | Round 8 关闭，本轮未触碰 |
| 1/2/3/4/6/8/11 | — | **未重查** | 本轮没有触碰 / 属已关闭或按记录保留的非阻塞项 |

---

### 4. 五个审查维度

#### 4.1 RFC ADHERENCE —— **NEEDS WORK**

- **C-97：关闭。** 最后一位降级的相位推进有真实路径证据，且有会红的反向锁（M-R9-1）。
- **C-98：仍阻塞。** 普通席位已对齐；最后一位仍差 1，导致 AC-5 / API-2 的 id 契约和 AC-5 的「不重复」在真实路由上不成立；Round 8 要求的三组测试缺两组。
- 文档漂移：§8.12 / §8.14 / `turn.ts:131` 与实现不一致（§2.4）；其余 §8.3 / §8.4 / §8.6 / §8.11 / `TEST-STRATEGY.md` / `README.md` 归 C-92 / DOC-1，本轮未重审。

#### 4.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：`src/engine/` 未新增 UI / server / 网络依赖。 |
| `ARCH-4` / `ARCH-9` | **PASS**：引擎仍是唯一权威；降级短句经 `submit(SPEECH)` 写回。 |
| `DATA-1` | **PASS**：P-R9-B 事件 seq 连续（22, 23, 24），`state.seq === events.length`。 |
| `DATA-3` | **PASS**：P-R9-A / B 的 `stateOf()` 均不抛。 |
| `API-2` | **FAIL**：最后一位降级时 live `degraded.id`（23）≠ `DEGRADED.seq`（24）。 |
| `TEST-1` | **FAIL**：C-98 的 live id / 路由重放两组回归锁缺失；全量 69/583 在 id 错位时仍绿。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未下降。 |
| `DOC-1` | **NEEDS WORK**：§8.14 的「用 `DEGRADED` 事件的 seq」过声明；§8.12 与生产顺序相反；`turn.ts:131` 注释过期。 |
| `AI-3` / `AI-7` | **未重查**：未改调用超时 / 重试配置。 |
| `SEC-5` | **PASS**：`speak` 不在 HTTP 路由上；SSE 仍先过可见性过滤；没有新增密钥或完整状态序列化。 |

#### 4.3 SECURITY —— **PASS**

本轮改动没有新增对外输入面、密钥或日志：`speak` 仍不在 HTTP 路由上；`committedMessages` 仍先过 `isVisibleTo`；`degraded` 的 seat 来自公开事件 payload。C-90 的可见性回归锁仍是未重查的非阻塞项，本轮未改变其状态。

#### 4.4 PERFORMANCE —— **N/A**

本轮是写回路径与测试改动，没有新增循环、查询或 N+1；最后一位降级多一次 `appendEvents` 与一次路由合并，和 Round 8 同量级，当前规模可接受。既有「`committedMessages` 每次连接扫描全部历史」「`PassThrough` 无 backpressure」等旧非阻塞项本轮不重审。

#### 4.5 MAINTAINABILITY —— **NEEDS WORK**

- **id 靠算术推导而不是从写入结果回读**：`nextSeq + 1` 是这次 bug 的直接原因；改成读取 append 后的事件 seq 既正确又更难再错。
- **测试名与断言相反**：`tests/server/stream.test.ts:404` 仍写 `DEGRADED + SPEECH → [degraded, done]`，实际 fixture / 断言已经是 `SPEECH → DEGRADED`、`['done', 'degraded']`。
- **两套顺序并存**：`turn.ts:131-157` 的 `degradeEvents()` 仍返回 `DEGRADED + SPEECH` 且注释「DEGRADED 在前」；生产路径已反向，建议只保留一套或把函数标为仅供 fixture。
- **旧用例名不副实**：`tests/server/speak.test.ts:236` 的「降级发言也走引擎」在绕开引擎的变异下仍是绿的；它不构成 C-97 的锁，真正的锁在 `:257-294`。
- **正向**：C-97 的新用例结构清楚、证据直接；C-98 的 reducer 改动小且 M-R9-2 能精确打红；普通席位的 id / 终态确实修对了。

---

### 5. 探针与变异

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R9-A | 真实 `DAY_SPEECH` 里让当前（非最后）发言人降级；对比事件 / 总线 / committed / reducer | `speak` + `committedMessages` + `streamReducer` | `SPEECH:15 / DEGRADED:16`；bus `done:15 / degraded:16`；live 与 refresh 均 `degraded` / `我先过。` / `lastId 16`（C-98 普通路径修复成立） |
| P-R9-B | 7 位正常 + 最后一位降级；真实路由全新连接 + 从 `done:22` 重连 | `speak` + `app.inject` + `bus.replay` + reducer | 事件 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24` → `DAY_VOTE`；bus `done:22 / degraded:23`；fresh 与 reconnect 都出现 `degraded:23` + `degraded:24`；live `lastId 23` vs refresh 24（C-98 最后一位仍错） |
| M-R9-1 | 把降级分支改回 `appendEvents([DEGRADED, SPEECH])`，不调 `submit` | `tests/server/speak.test.ts` | **1 failed / 7 passed**，失败在 `:288` `expected 'DAY_SPEECH' not to be 'DAY_SPEECH'`（C-97 锁成立） |
| M-R9-2 | 给 `degraded` 分支加回 `text: ''` | `tests/client/use-stream.test.ts` | **1 failed / 11 passed**，失败在 `:151` `expected '' to be '我先过。'`（「不清正文」锁成立） |
| （观察） | 正常实现下跑全量 | `pnpm test` | **69 files / 583 tests 全绿**——说明 §2.2 的 id 错位没有被任何现有用例覆盖 |

---

### 6. 探针与恢复

备份在 `/tmp/howl-rfc010-r9-backup/`（`speak.ts` / `use-stream.ts` / `speak.test.ts` / `stream.test.ts`）；临时探针 `tests/server/__r9-probe.test.ts` 跑完已删除。源码变异一律用 `cp` 从备份恢复，**没有使用 `git checkout`**，也没有 `git commit`。

恢复校验：

```
$ md5 -q src/server/llm/speak.ts
f4c3846d453ceb6c17571d262028e71a
$ md5 -q /tmp/howl-rfc010-r9-backup/speak.ts
f4c3846d453ceb6c17571d262028e71a

$ md5 -q src/client/use-stream.ts
0429ecccc6f7055c75429040168bfe6b
$ md5 -q /tmp/howl-rfc010-r9-backup/use-stream.ts
0429ecccc6f7055c75429040168bfe6b

$ ls tests/server/__r9-probe.test.ts
No such file or directory

$ git status --porcelain
（空）

$ pnpm test
 Test Files  69 passed (69)
      Tests  583 passed (583)
```

---

### 7. 结论

- **Overall Risk Level: Medium**
- **Summary**：C-97 的降级回归锁本轮真的成立——「7 位正常 + 最后一位降级」在绕开引擎时精确打红，相位断言锁住了 `submit` 独有的 `advanceIfDone`。C-98 只修好了普通席位：`done` / `degraded` 的 id 在无插入事件时对齐、正文不再被清空；但最后一位降级时 `DEGRADED` 前多了 `PHASE_CHANGED`，`degraded` 仍发 `nextSeq + 1`，与事件 seq 差 1，真实路由的新连接 / 重连因此重复发两条 `degraded`。AC-5 / API-2 仍是 FAIL，且现有「id 等于 seq」用例只覆盖 `SPEECH`，套件全绿也发现不了。
- **Blocking Issues**：
  1. **C-98 · 最后一位降级时 `degraded` 的 id 与 `DEGRADED` 事件 seq 差 1**：`src/server/llm/speak.ts:113` 用 `nextSeq + 1`，而 `submit` 在最后一位时先产出 `PHASE_CHANGED` 占掉 `nextSeq + 1`；P-R9-B 证明 live `degraded:23` vs `DEGRADED:24`，真实路由出现 `degraded:23` + `degraded:24`。改为从 append 后的事件读取真实 seq，并补①live id、②真实路由刷新 / 重连两组回归测试（覆盖最后一位降级）。
  2. **C-98 的文档回写**：§8.14:267 的「`degraded` 用 `DEGRADED` 事件的 seq」在最后一位场景不成立；§8.12:244 与 `turn.ts:131` 仍是旧的 `DEGRADED → SPEECH` 顺序。随代码修复一起改。
- **Improvement Suggestions**：① 把 `done` / `degraded` 的 id 都改成从 `submitted.events` / append 后的事件回读，删掉 `nextSeq + 1` 的算术假设；② AC-5 的用例改成「每条流消息的 id 必须等于它映射的事件 seq」，至少把 `DEGRADED` 纳入，并用最后一位降级的真实路径；③ 把 `tests/server/stream.test.ts:404` 的用例名改成 `SPEECH + DEGRADED → [done, degraded]`，并直接喂 `streamReducer` 断言终态；④ 修 §8.13:255 与 `tests/server/speak.test.ts:236` 的旧「绕开引擎会红」表述，给最后一位用例补 `DEGRADED` 断言；⑤ `degradeEvents()` 与生产路径的顺序二选一，或在注释里标成仅供 fixture；⑥ C-87 的非 C-97 遗留（AC-11 轮次标记、`src/` 调用者）与 C-90 ~ C-95 非阻塞项按 Round 8 记录继续保留，本轮未重查。
- **Suggested status**：**`Changes requested`**。

---

### 8. Open conflicts（登记到 `RFCS.md` §8.31 Round 9 段）

- **C-97（关闭）**：最后一位降级 + `PHASE_CHANGED` + 离开 `DAY_SPEECH` 的回归锁成立（M-R9-1：1 failed / 7 passed，失败在相位断言）；P-R9-B 正向证明 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24 → DAY_VOTE`。残项：旧用例名 `speak.test.ts:236` 与 §8.13:255 的表述不成立（非阻塞）。
- **C-98（仍 Open，阻塞）**：普通席位已对齐（P-R9-A）；最后一位降级 `degraded:23` vs `DEGRADED:24`（P-R9-B），真实路由 fresh / reconnect 重复 `degraded`，违反 AC-5 / API-2。缺 live id 与真实路由重放两组测试；§8.12 / §8.14 / `turn.ts:131` 的文档需同步。
- **无新增 artifact 冲突**：PRD > FEATURES > RULES > RFC 的权威顺序本轮未遇到需要裁决的矛盾；本节只登记实现与 RFC / 测试计划之间的偏差。

---

## Round 10 -- 2026-11-19

**结论：Changes requested · Overall Risk Level: Medium**

本轮只复核 Round 9 要求的两项：**C-98 的 `degraded.id` 回读修复**、**新补的 live id / 刷新终态用例**。已关闭的 C-85 / C-86 / C-88 / C-89 / C-96 / C-97 不重查；C-87 的非 C-97 遗留、C-90 ~ C-95 非阻塞项按 Round 9 记录保留，本轮未重新审计。

一句话：**id 修复本身成立**——`degraded.id` 改成 append 之后从 `record.events` 回读最后一条的 `seq`，普通席位与最后一位降级都对上了；P-R10-B 在真实路由的新连接 / 重连上只看到一条 `degraded:24`，终态 `degraded` / `我先过。` / `lastId 24`。**live id 回归锁也成立**——M-R10-1 把 id 改回 `nextSeq + 1`，最后一位用例精确打红（expected 24, received 23）；M-R10-2 把 reducer 的 `degraded` 改回清空正文，新刷新用例与 `use-stream` 用例都会红。**但“刷新终态”用例不是真实刷新**：它只手工往总线 publish 两条消息，没有把 `SPEECH` / `DEGRADED` 写进 `record.events`，也不带 `Last-Event-ID`；M-R10-3 删掉 `committedMessages` 的 `DEGRADED` 映射后它仍然绿。Round 9 要求的「真实 `speak` + `committedMessages` / 路由，覆盖最后一位降级」仍未落实，因此**仍为 `Changes requested`**。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `dbb91e7`，`git status --porcelain` 为空。

```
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
 Test Files  69 passed (69)
      Tests  586 passed (586)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`coverage/coverage-summary.json`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮只碰发言写回、SSE id 契约与 reducer 终态；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / Playwright（界面归 RFC-012，`tests/e2e/` 为空），以及需要真实模型的 p95 手工验收（D-6）。不把「跳过」当成 PASS。

**探针方式**：临时探针 `tests/server/__r10-probe.test.ts`（1 个用例，跑完已删除）；变异用 `/tmp/howl-rfc010-r10-backup/` 的文件备份恢复（`speak.ts` / `speak.test.ts` / `stream.test.ts` / `use-stream.ts`），**未使用 `git checkout`**，也没有 `git commit`。M-R10-3 改到的 `src/server/routes/stream.ts` 变异前没有单独备份，已直接改回并验证 `git diff` 为空（见 §6）。恢复后全量 69 / 586 复跑全绿；**代码工作树**在写入本评审前 `git status --porcelain` 为空。

---

### 1. C-98 的 `degraded.id` 回读 —— 关闭

`src/server/llm/speak.ts:105-106` 现在从 append 后的记录回读：

```ts
const degradedEvent = record.events[record.events.length - 1];
const degradedSeq = degradedEvent?.seq ?? nextSeq;
```

`:116` 用它发 `degraded`，`:110` 的 `done` 仍用 `nextSeq`。最后一位降级时 `submit` 的事件批是 `SPEECH(N) → PHASE_CHANGED(N+1)`，`appendEvents` 再把 `DEGRADED` 追加到 `N+2`，所以 `degradedEvent.seq` 正是 `DEGRADED` 的 seq；普通席位没有 `PHASE_CHANGED` 时是 `N+1`，同样正确。

**正向探针 P-R10-B**（真实 `speak` 走完 8 个席位，最后一位降级；真实 `app.inject` 路由）：

```
events tail = SPEECH:21 / SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24
bus tail    = done:21 / thinking:22 / done:22 / degraded:24
committed   = done:20 / done:21 / done:22 / degraded:24
phase       = DAY_VOTE, seq = 24
fresh       = ..., done:22 / degraded:24
            => { phase: 'degraded', text: '我先过。', lastId: 24 }
reconnect   = thinking:22 / done:22 / degraded:24
            => { phase: 'degraded', text: '我先过。', lastId: 24 }
```

`bus.degraded.id === DEGRADED.seq`（24），fresh / reconnect 都**只有一条** `degraded:24`，正文保留，`lastId` 等于 `DEGRADED.seq`。AC-5 / API-2 的行为在本轮已经成立。**代码修复关闭。**

**非阻塞建议**：`done.id` 仍用 `nextSeq` 而不是 `submitted.events` 里 `SPEECH` 的 seq。当前引擎的 `SPEECH` handler 总是把 `SPEECH` 放在批首，所以没问题；但既然本轮已经证明「不能假设事件位置」，把 `done` 也改成从事件回读会更稳。`degradedEvent?.seq ?? nextSeq` 的 fallback 在 append 必有事件时是死分支，建议改成显式断言最后一条 `type === 'DEGRADED'`，避免未来 append 派生事件时静默取错。

---

### 2. 新测试 —— live id 锁成立；刷新 / 重连锁不成立（阻塞）

#### 2.1 live id 两条用例 —— 有效

`tests/server/speak.test.ts:296-317`（普通席位）与 `:319-352`（最后一位降级）：

- 普通席位断言 `done.id === SPEECH.seq`、`degraded.id === DEGRADED.seq`；
- 最后一位用例真实走完当天所有席位，只在最后一位让 `attempt` 失败，然后取 `DEGRADED` 事件与最后一条 `degraded` 消息比较。

**反向锁 M-R10-1**：只把 `speak.ts` 的 `id: degradedSeq` 改回 `id: nextSeq + 1`，`tests/server/speak.test.ts` 变为 **1 failed / 9 passed**，失败点正是最后一位用例：

```
AssertionError: expected 23 to be 24
 ❯ tests/server/speak.test.ts:351:33
```

普通席位用例在变异下仍绿（没有 `PHASE_CHANGED` 时 `nextSeq + 1` 恰好正确），所以**最后一位用例才是这个 bug 的回归锁**；这一条成立。

#### 2.2 刷新终态用例 —— 总线级手工消息，不是真实刷新（阻塞）

`tests/server/stream.test.ts:469-519` 的 new case：

1. 在 `:476-491` 构造 `speechEvent` / `degradedEvent` 两个**局部对象**，`seq` 取 `record.events.length + 1/+2`；
2. 在 `:493-499` 只调用 `bus.publish`，**没有**把这两个事件 append 到 `record.events`；
3. 在 `:501-507` 用 `app.inject` 连路由；
4. 在 `:517-518` 断言 `state.text` 与 `state.lastId`。

它确实能锁住「`degraded` 不清正文」：**M-R10-2** 把 `src/client/use-stream.ts:98` 的 `degraded` 分支加回 `text: ''`，新用例与 `use-stream` 用例一起红（**2 failed / 26 passed**，失败在 `stream.test.ts:517` 与 `use-stream.test.ts:151`）。这一点是好的。

但它**不是 Round 9 要求的刷新 / 重连回归锁**：

- 它没有走真实 `speak`；`SPEECH` / `DEGRADED` 从未写进 `record.events`，`committedMessages` 永远看不到这条降级轮。真实刷新（进程重启、总线为空）只会有 committed 消息；这个用例在那种情况下拿不到任何 degraded 消息。
- 它没有带 `Last-Event-ID`，所以没有测重连；`describe` 叫「刷新与重连终态」，实际只有一个「无 Last-Event-ID」的连接。
- 它没有覆盖最后一位降级的 `PHASE_CHANGED` 插入；手工的事件 seq 直接按 `N` / `N+2` 写，不能证明生产路径的 `N+1` 被跳过。
- 它的 `degraded` 来自 `bus.replay` 的新连接回放，不是来自 `committedMessages`；路由的 `busIds` 去重 / committed 合并对降级轮没有被这条用例锁住。

**M-R10-3** 是直接证据：把 `src/server/routes/stream.ts:49` 的 `event.type === 'DEGRADED'` 改成永假分支（committed 的 `DEGRADED` 不再映射成 `degraded`），然后：

```
$ pnpm exec vitest run --project unit tests/server/stream.test.ts -t "C-98"
 ✓ |unit| tests/server/stream.test.ts (16 tests | 15 skipped) 55ms
      Tests  1 passed | 15 skipped (16)

$ pnpm exec vitest run --project unit tests/server/stream.test.ts -t "已提交的 DEGRADED"
 × C-86 · 已提交的 DEGRADED 必须映射成 degraded，不是空 done
AssertionError: expected [ 'done' ] to deeply equal [ 'done', 'degraded' ]
 ❯ tests/server/stream.test.ts:437:53
      Tests  1 failed | 1 passed | 14 skipped (16)
```

也就是说：**committed 路径坏掉时，新的 C-98 用例照样绿**；它只测了总线到 reducer 的一段。Round 9 的 2.3②要求「必须走真实 `speak` + `committedMessages` / 路由，并覆盖最后一位降级」，这一条**没有落实**。

**建议的补法**（一条用例即可，覆盖刷新 + 重连）：

1. 用真实 `speak` 走完当天，最后一位 `attempt` 失败；断言事件尾是 `SPEECH:N / PHASE_CHANGED:N+1 / DEGRADED:N+2`，bus 是 `done:N / degraded:N+2`。
2. 刷新：新建一个**空的** `StreamBus`（模拟进程重启；或清空当前 bus 的 history），用同一个 store / record 连路由，不带 `Last-Event-ID`；断言返回的 committed 帧里对这条降级轮恰好有一条 `done:N` 和一条 `degraded:N+2`，reduce 后 `phase='degraded'`、`text` 是短句、`lastId=N+2`。
3. 重连：带 `Last-Event-ID: N` 再连一次；断言不会重复发 `degraded:N+2`，终态与刷新一致。若想覆盖「断点落在 `PHASE_CHANGED` 上」，可再带 `Last-Event-ID: N+1`，路由应只给 `degraded:N+2`。

#### 2.3 测试名称 / 覆盖的非阻塞项

- `tests/server/stream.test.ts:469` 的 `describe` 写「刷新与重连终态」，但只有一个刷新用例；要么补重连，要么改名。
- `tests/server/stream.test.ts:404` 的用例名仍写「历史路径里 `DEGRADED + SPEECH` → `[degraded, done]`」，fixture 与断言实际是 `SPEECH → DEGRADED` / `['done', 'degraded']`；Round 9 已提，本轮未改，非阻塞。
- `tests/server/speak.test.ts:236` 的「降级发言也走引擎」旧用例名仍不副实（M-R9-1 下它是绿的）；Round 9 已提，非阻塞。

---

### 3. 文档与非阻塞残项

- `RFCs/RFC-010...:267`（§8.14）现在与实现一致：`done` 用短句 `SPEECH` 的 seq、`degraded` 用 `DEGRADED` 事件的 seq；最后一位场景由 `:277-278` 的 §8.15 补充说明，正确。
- `RFCs/RFC-010...:244`（§8.12）仍写「降级路径先 `appendEvents` 补 `DEGRADED` 标记，再走同一条通道写短句」，与当前生产顺序 `SPEECH → PHASE_CHANGED? → DEGRADED` 相反。它是「Round 6 回应」的历史段落，不是当前实现说明；§8.15 已经记录当前顺序。**本轮按非阻塞文档债务保留**，但建议在 §8.12 标一句「已被 §8.15 取代」，避免下一个读者照旧顺序写。
- `src/server/llm/turn.ts:131-156` 的 `degradeEvents()` 仍返回 `DEGRADED → SPEECH`，注释也写「`DEGRADED` 在前」；该函数只有 `tests/server/degrade.test.ts:156` 的 fixture 在用，没有生产调用者。函数本身与其注释一致，但与生产路径是两套顺序；Round 7 / 8 / 9 已提过，**非阻塞**，建议标成仅供 fixture 或与生产对齐。
- `RFCs/RFC-010...:255`（§8.13）的「绕开引擎时这条会红」仍不成立；Round 9 已提，非阻塞。

---

### 4. 逐条验收标准（只列本轮受影响的）

| AC | Round 9 | Round 10 | 依据 |
|---|---|---|---|
| 5 | FAIL（回归） | **PASS（行为）· 回归锁仍不完整** | P-R10-B：事件 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24`，bus `done:22 / degraded:24`，fresh / reconnect 只有一条 `degraded:24`，`lastId=24`；M-R10-1：回退 `nextSeq+1` → 最后一位用例 1 failed（expected 24, received 23）；但 M-R10-3 证明新刷新用例不覆盖 committed 路径 |
| 9 | PASS | **PASS（行为）** | M-R10-2：`degraded` 清空正文 → 新刷新用例与 `use-stream` 用例同时红；P-R10-B 终态 `text='我先过。'`；`phase='degraded'` |
| 7 | PASS | **未重查** | 本轮未改降级短句 / 事件落盘；Round 9 的 `DEGRADED + 短句 ≤10 + seq 连续` 证据保留 |
| 10 | PASS | **未重查** | 本轮未改相位推进；Round 9 的 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24 → DAY_VOTE` 证据保留 |
| 12 | PASS | **未重查** | Round 8 关闭，本轮未触碰 |
| 1/2/3/4/6/8/11 | — | **未重查** | 本轮没有触碰 / 属已关闭或按记录保留的非阻塞项 |

---

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **NEEDS WORK**

- **C-98 代码修复：关闭。** 最后一位降级的 id 已从事件回读，P-R10-B 的真实路由新连接 / 重连都只有一条 `degraded:24`，AC-5 / API-2 行为成立。
- **C-98 回归锁：仍 Open（阻塞）。** live id 有两条有效用例；`use-stream` 的「不清正文」有反向锁；但 Round 9 要求的真实 `speak` + `committedMessages` / 路由刷新 / 重连用例仍是手工总线消息（M-R10-3 证明它不覆盖 committed 路径）。
- 文档：§8.14 / §8.15 与实现一致；§8.12 / §8.13 / `turn.ts` 的历史表述按非阻塞债务保留（§3）。

#### 5.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `ARCH-1` | **PASS**：`src/engine/` 未新增 UI / server / 网络依赖。 |
| `ARCH-4` / `ARCH-9` | **PASS**：引擎仍是唯一权威；降级短句经 `submit(SPEECH)` 写回。 |
| `DATA-1` | **PASS**：P-R10-B 事件 seq 连续（`22, 23, 24`），`state.seq === 24 === events.length`。 |
| `DATA-3` | **PASS**：`stateOf()` 在最后一位降级后不抛。 |
| `API-2` | **PASS**：`done:22 === SPEECH.seq`，`degraded:24 === DEGRADED.seq`；fresh / reconnect 不重复。 |
| `TEST-1` | **NEEDS WORK**：AC-5 的 live id 有锁；但真实 `committedMessages` / 路由刷新 / 重连（尤其最后一位）没有自动化回归锁，M-R10-3 全绿。 |
| `TEST-2` | **PASS**：引擎覆盖率 96.96% / 92.85%，未下降。 |
| `DOC-1` | **NEEDS WORK（非阻塞）**：§8.15 记录了本轮行为；§8.12:244 与 `turn.ts:131` 的旧顺序仍在，建议下一轮 docs 提交清理。 |
| `SEC-5` | **PASS**：`speak` 仍不在 HTTP 路由上；SSE 仍先过可见性过滤；没有新增密钥或完整状态序列化。 |
| `AI-3` / `AI-7` | **未重查**：未改调用超时 / 重试配置。 |

#### 5.3 SECURITY —— **PASS**

本轮改动没有新增对外输入面、密钥或日志；`degraded` 的 seat 来自公开事件 payload；`committedMessages` 仍先过 `isVisibleTo`。C-90 的可见性回归锁仍是未重查的非阻塞项。

#### 5.4 PERFORMANCE —— **N/A**

本轮是 id 回读与测试改动，没有新增循环、查询或 N+1；多一次 `appendEvents` 与一次路由合并，和 Round 9 同量级。既有「`committedMessages` 每次连接扫描全部历史」「`PassThrough` 无 backpressure」等旧非阻塞项本轮不重审。

#### 5.5 MAINTAINABILITY —— **NEEDS WORK**

- **id 回读方向正确**：`degraded.id` 从 append 后的事件取值，不再用算术推导；`done.id` 仍是 `nextSeq`，建议也改成从 `submitted.events` 的 `SPEECH` 回读。
- **fallback 是死分支**：`degradedEvent?.seq ?? nextSeq` 在 append 必有事件时不会走到；建议显式断言最后一条是 `DEGRADED`，让「取错事件」直接抛错。
- **测试命名 / 覆盖**：`stream.test.ts:469` 的 describe 名与实际覆盖不符；`:404` 的 C-86 用例名仍与 fixture 相反；`speak.test.ts:236` 旧名不副实（均非阻塞）。
- **两套顺序**：生产 `SPEECH → PHASE_CHANGED? → DEGRADED` 与 fixture `degradeEvents()` 的 `DEGRADED → SPEECH` 并存；建议标成 fixture-only 或统一。
- **正向**：最后一位用例的循环结构清楚，M-R10-1 能精确打红；新刷新用例的 reducer 断言能锁住「不清正文」（M-R10-2）；P-R10-B 的真实路由输出与 Round 9 的怀疑完全对上。

---

### 6. 探针与变异

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R10-B | 真实 `speak` 走完 8 个席位，最后一位降级；真实路由 fresh + 从 `done:22` 重连 | `speak` + `app.inject` + `committedMessages` + `streamReducer` | 事件 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24`；bus `done:22 / degraded:24`；fresh = `done:22 / degraded:24`；reconnect = `thinking:22 / done:22 / degraded:24`；两者均 `degraded` / `我先过。` / `lastId 24`，各只有一条 `degraded`（C-98 代码修复成立） |
| M-R10-1 | `speak.ts` 的 `id: degradedSeq` 改回 `id: nextSeq + 1` | `tests/server/speak.test.ts` | **1 failed / 9 passed**，失败在 `:351` `expected 23 to be 24`；普通席位用例仍绿（最后一位用例是有效锁） |
| M-R10-2 | `use-stream.ts` 的 `degraded` 分支加回 `text: ''` | `tests/server/stream.test.ts` + `tests/client/use-stream.test.ts` | **2 failed / 26 passed**，失败在 `stream.test.ts:517` 与 `use-stream.test.ts:151`（「不清正文」有锁） |
| M-R10-3 | `routes/stream.ts:49` 的 committed `DEGRADED` 映射改成永假分支 | 先跑 `stream.test.ts -t "C-98"`，再跑 `-t "已提交的 DEGRADED"` | 新的 C-98 用例 **1 passed / 15 skipped**；C-86 fixture **1 failed**（`expected ['done'] to deeply equal ['done','degraded']`，`:437`）——证明新刷新用例不覆盖 committed 路径 |
| （观察） | 正常实现下跑全量 | `pnpm test` | **69 files / 586 tests 全绿**；全绿套件仍然发现不了 M-R10-3 的测试缺口 |

---

### 7. 探针与恢复

备份在 `/tmp/howl-rfc010-r10-backup/`：

```
speak.ts       686b940f63e905deab4c6f6dbfc1054b
speak.test.ts  e6049627a4f2d7d2fbdc95c0623e6c93
stream.test.ts 451a992491590c8cf4a2ca65a5df05fa
use-stream.ts  0429ecccc6f7055c75429040168bfe6b
```

- M-R10-1 / M-R10-2 的源码与测试均从上述备份 `cp` 恢复，`md5` 与备份一致。
- M-R10-3 改到的 `src/server/routes/stream.ts` 变异前没有单独备份；已把唯一一行从 `DEGRADED_SKIPPED` 直接改回 `DEGRADED`，`git diff -- src/server/routes/stream.ts` 为空，`md5` 为 `070fdb37d5f118119feb2030addc52b6`（未使用 `git checkout`）。
- 临时探针 `tests/server/__r10-probe.test.ts` 已删除；代码恢复后、写入本评审前 `git status --porcelain` 为空（本轮评审的改动只有本文件与 `RFCS.md`）。
- 恢复后复跑 `pnpm test`：**69 files / 586 tests** 全绿；没有 `git commit`。

---

### 8. 结论

- **Overall Risk Level: Medium**
- **Summary**：C-98 的 id 修复真的修好了——最后一位降级时 `degraded.id` 从事件回读为 24，真实路由 fresh / reconnect 都只发一条 `degraded:24`，终态正文与 `lastId` 正确；M-R10-1 能把 `nextSeq + 1` 的旧 bug 精确打红。新加的两条 live id 用例有效，`degraded` 不清正文也有 M-R10-2 的反向锁。**但新的“刷新”用例只是手工总线消息**：事件没有写进 `record.events`，不经过 `committedMessages`、不带 `Last-Event-ID`、也不覆盖最后一位的 `PHASE_CHANGED`；M-R10-3 删掉 committed `DEGRADED` 映射后它仍然绿，Round 9 要求的真实路由刷新 / 重连锁仍未落实。因此不能给 `Reviewed`。
- **Blocking Issues**：
  1. **C-98 · 刷新 / 重连回归锁仍是总线级手工消息**：`tests/server/stream.test.ts:469-519` 只 `bus.publish` 两条局部消息，未写入 `record.events`，未走 `committedMessages` / `Last-Event-ID`，未覆盖最后一位降级的 `PHASE_CHANGED`；M-R10-3 证明 committed `DEGRADED` 映射坏掉时它仍绿。按 §2.2 的补法改用真实 `speak` + 空总线（或清空 history）+ 带 `Last-Event-ID` 的连接，覆盖刷新与重连。
- **Improvement Suggestions**：① 把 `done.id` 也从 `submitted.events` 的 `SPEECH` 回读，删掉 `nextSeq` 假设；② `degradedEvent?.seq ?? nextSeq` 改成显式断言最后一条是 `DEGRADED`；③ 修 `stream.test.ts:469` 的 describe 名（或补重连）、`:404` 的 C-86 用例名、`speak.test.ts:236` 的旧用例名；④ 给 §8.12:244 标「已被 §8.15 取代」，把 `turn.ts:131` 的 `degradeEvents()` 标成 fixture-only 或与生产对齐；⑤ C-87 的非 C-97 遗留与 C-90 ~ C-95 非阻塞项按 Round 9 记录继续保留，本轮未重查。
- **Suggested status**：**`Changes requested`**。

---

### 9. Open conflicts（登记到 `RFCS.md` §8.31 Round 10 段）

- **C-98 代码修复：关闭**：`degraded.id` 从 append 后的事件回读；P-R10-B 证明最后一位降级在真实路由 fresh / reconnect 上都只有一条 `degraded:24`，`lastId=24`，正文保留；M-R10-1 回退旧实现 → 最后一位用例 1 failed（expected 24, received 23）。
- **C-98 回归锁：仍 Open（阻塞）**：新的刷新用例是总线级手工消息，不覆盖 committed 刷新 / 重连 / 最后一位 `PHASE_CHANGED`；M-R10-3 删掉 committed `DEGRADED` 映射后它仍绿。补法见 §2.2。
- **文档（非阻塞）**：§8.14:267 现在与实现一致；§8.15 记录了最后一位的 `PHASE_CHANGED` 占号。§8.12:244 与 `turn.ts:131` 仍写旧顺序，建议下一轮 docs 提交清理。
- **无新增 artifact 冲突**：PRD > FEATURES > RULES > RFC 的权威顺序本轮未遇到需要裁决的矛盾；本节只登记实现与 RFC / 测试计划之间的偏差。

---

## Round 11 -- 2026-11-19

**结论：Reviewed · Overall Risk Level: Low**

本轮只复核 Round 10 的唯一阻塞项：**C-98 的刷新终态用例是否已从「总线级手工消息」改成真实链路**。已关闭的 C-85 / C-86 / C-88 / C-89 / C-96 / C-97 不重查；C-87 的非 C-97 遗留、C-90 ~ C-95 按 Round 10 记录保留，本轮未重新审计。文档债务（§8.12:244、`turn.ts:131`）按非阻塞保留。

一句话：**这一项修好了**。`tests/server/stream.test.ts:522-586` 现在真的用 `speak` 走到最后一位降级，再用同一个 store + 全新 `StreamBus` 建 app、经真实 `GET /api/games/:id/stream` 取帧、逐帧喂 `streamReducer`；P-R11-A 的刷新帧是 `done:15..22 / degraded:24`，终态 `phase='degraded'` / `text='我先过。'` / `lastId=24`，只有一条 `degraded` 且 `id === DEGRADED.seq`。反向探针 **M-R11-1**（删掉 committed 的 `DEGRADED` 映射）现在会红，**M-R11-2**（`degraded` 清空正文）与 **M-R11-3**（committed `degraded.id` 偏移）也都会红。没有阻塞项。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `4e3a22c`，`git status --porcelain` 为空。

```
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
 Test Files  69 passed (69)
      Tests  587 passed (587)
TEST_EXIT=0

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
E2E_EXIT=0
```

覆盖率（`coverage/coverage-summary.json`）：

```
lines: 96.96% (544/561)   branches: 92.85% (364/392)
```

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮只碰测试链路与文档；**显式跳过** UI / A11Y / 响应式 / 浏览器兼容 / Playwright（界面归 RFC-012，`tests/e2e/` 为空），以及需要真实模型的 p95 手工验收（D-6）。不把「跳过」当成 PASS。

**探针方式**：临时探针 `tests/server/__r11-probe.test.ts`（1 个用例，跑完已删除）；变异用 `/tmp/howl-rfc010-r11-backup/` 的文件备份恢复（`stream.ts` / `use-stream.ts` / `speak.ts` / `stream.test.ts`），**未使用 `git checkout`**，也没有 `git commit`。恢复后全量 **69 files / 587 tests** 复跑全绿，`typecheck` / `lint` / `format:check` 复跑 exit 0，代码工作树在写入本评审前 `git status --porcelain` 为空。

---

### 1. 新用例确实是真实刷新 —— 关闭

`tests/server/stream.test.ts:522-586` 的 `C-98 · 真实刷新`：

1. `:524` 从 `setup()` 取**同一个 store**、`registry`、`session` 与 `record`；`setup()` 本身已经用真实 `registry.submit(SPEECH)` 提交了当天第一句。
2. `:529-551` 循环真实调用 `speak`，每个席位都走 `submit(SPEECH)`；`isLast = spoken === alive - 1` 时让 `attempt` 返回 `failed:true`，由 `speak` 写出短句 `SPEECH` + `DEGRADED`。
3. `:556-559` 只新建 **`StreamBus`**（`freshBus`），用 `buildApp({ store, bus: freshBus })` 建一个**新 app**；store 不换、总线为空，这就是刷新（进程重启后只剩已提交事件）。
4. `:561-567` 经真实路由 `GET /api/games/:id/stream` 取帧；`:569-572` 解析 SSE `data:`。
5. `:574-575` 逐帧喂 `streamReducer`；`:577-584` 断言 degraded 帧恰好一条、`id === degraded.seq`、`text` 非空、`lastId === degraded.seq`。

**P-R11-A**（同一条真实链路，打印事件与帧；探针文件已删除）：

```
timeline = seat 3..8 正常、seat 9 isLast=true degraded=true，phaseAfter=DAY_VOTE
events tail = SPEECH:19 / SPEECH:20 / SPEECH:21 / SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24
fresh frames = done:15 / done:16 / done:17 / done:18 / done:19 / done:20 / done:21 / done:22 / degraded:24
refreshState = { phase: 'degraded', text: '我先过。', lastId: 24 }
freshDegradedCount = 1
```

> 注：`setup()` 的第一句是夹具里的真实 `registry.submit`（既有辅助函数），其余 7 个席位由 `speak` 走完；**最后一位（席位 9）确实是 `speak` 的降级路径**。这与用例名「用 speak 造出最后一位降级」一致。

这条用例覆盖了 Round 10 指出的四件事：

- 事件真的写进了 `record.events`（`SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24`）；
- 刷新帧只来自 `committedMessages`（`freshBus` 为空、没有 `Last-Event-ID`）；
- 最后一位的 `PHASE_CHANGED` 占号被真实覆盖（刷新帧从 22 直接跳到 24，没有 23）；
- 断言被真实 reducer 消费，而不是只对总线消息做类型检查。

---

### 2. 反向探针 —— 三条都红

| # | 变异 | 跑什么 | 结果 |
|---|---|---|---|
| **M-R11-1** | `src/server/routes/stream.ts:49` 的 committed `DEGRADED` 分支改成永假 | 新用例 `-t "用 speak 造出"` | **1 failed / 16 skipped**：`expected [] to have a length of 1 but got +0`，`:581`；同文件 C-86 fixture 也红（`:437` `['done']` vs `['done','degraded']`） |
| **M-R11-2** | `src/client/use-stream.ts:98` 的 `degraded` 分支加回 `text: ''` | 同上 | **1 failed / 16 skipped**：`expected 0 to be greater than 0`，`:583` |
| **M-R11-3** | `routes/stream.ts:50` 的 committed degraded `id: event.seq` 改成 `event.seq - 1` | 同上 | **1 failed / 16 skipped**：`expected 23 to be 24`，`:582` |

M-R11-1 就是 Round 10 的 **M-R10-3** 在新用例上的复现：上一轮删掉 committed `DEGRADED` 映射后新用例仍绿，现在精确打红。三条变异都从 `/tmp/howl-rfc010-r11-backup/` 的源文件 `cp` 恢复，`md5` 与备份一致；没有用 `git checkout`。

---

### 3. 非阻塞观察与建议

1. **新用例只覆盖刷新，没有 `Last-Event-ID` 重连**。`:469` 的旧 `describe` 仍叫「降级轮的刷新与重连终态」，但里面仍只有一个「无 Last-Event-ID」用例；新用例标题也明确是「真实刷新」。Round 10 的建议是「一条用例覆盖刷新 + 重连」，这一半没落实。**非阻塞**：AC-5 的通用重连仍由 `tests/server/stream.test.ts:121-150`（真实路由、`Last-Event-ID` 后返回空）与 `:318-376`（C-96 整段重放）覆盖；P-R11-B 从 `Last-Event-ID = SPEECH.seq` 也能拿到 `thinking:22 / done:22 / degraded:24`，终态 `degraded` / `我先过。` / `lastId 24`。建议后续补一条真实 `speak` + `Last-Event-ID` 的降级重连用例，或把 `:469` 的 describe 改窄。
2. **断言强度**：`state.text.length > 0` 只证明「非空」，没有断言「等于那句短句」；也没有断言 `state.phase === 'degraded'`。当前实现下 P-R11-A 的 `text` 正是 `我先过。`；建议把断言收紧为 `state.text === '我先过。'` 且 `state.phase === 'degraded'`，这样「短句被别的发言顶掉」也能红。
3. **附加观察（非阻塞，不属于本轮阻塞项）**：P-R11-B 里 `Last-Event-ID = DEGRADED.seq`（24）重连仍会收到一条 `degraded:24`，因为 `StreamBus.replay` 的 `hasSpeechAt` 把任何同 id 的消息都当成「断点处的未完成发言」（`src/server/stream/bus.ts:66-71`）。这是 C-96 整段重放的既有行为，**不是 Round 10 提交引入的**；客户端 reducer 对同 id `degraded` 幂等，终态不变。若把 AC-5 的「不重复」按字面执行，应另开 change request 只对未完成发言重放；本轮不据此阻塞。
4. **文档**：§8.12:244 仍写「先 `DEGRADED` 再短句」，`turn.ts:131` 的注释仍是 `DEGRADED` 在前；§8.15 / §8.16 已记录当前生产顺序，但仓库里没有找到「已被 §8.15 取代」的显式字样（`grep 取代` 为空）。按 Round 10 的非阻塞文档债务保留，不阻塞 `Reviewed`。
5. `tests/server/stream.test.ts:526` 又动态 `import { currentSpeaker }`，而文件顶部 `:5` 已经导入；无功能影响，顺手可删。

---

### 4. 逐条验收标准（只列本轮受影响的）

| AC | Round 10 | Round 11 | 依据 |
|---|---|---|---|
| 5 | PASS（行为）· 回归锁不完整 | **PASS（行为 + 刷新回归锁）** | P-R11-A：真实路由刷新帧 `done:15..22 / degraded:24`，唯一 `degraded` 的 `id === DEGRADED.seq`，`lastId=24`；M-R11-1 / M-R11-3 均红。通用重连仍由 `:121-150` / `:318-376` 覆盖；降级专用重连未加，非阻塞（§3.1） |
| 9 | PASS | **PASS** | P-R11-A 终态 `text='我先过。'`；M-R11-2（`degraded` 清空正文）→ 新用例 `:583` 红 |
| 7 / 10 / 12 | PASS | **未重查** | 本轮未改降级短句 / 事件落盘 / 相位推进；Round 9 / 10 的 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24 → DAY_VOTE` 证据保留 |
| 1 / 2 / 3 / 4 / 6 / 8 / 11 | — | **未重查** | 本轮没有触碰；属已关闭或按记录保留的非阻塞项 |

---

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **PASS**

- Round 10 的唯一阻塞项（刷新终态用例是总线级手工消息）已关闭：新用例真实走 `speak` → store → 全新总线 → 真实路由 → `committedMessages` → `streamReducer`；M-R11-1 证明 committed `DEGRADED` 映射坏掉会红。
- 没有新增未记录的实现偏离；§8.16 已按本轮实现记录。§8.12 / `turn.ts:131` 的旧顺序是历史文档债务，非阻塞（§3.4）。

#### 5.2 RULES COMPLIANCE —— **PASS**

| 规则 | 结论 |
|---|---|
| `TEST-1` | **PASS（本轮范围）**：AC-5 的刷新终态与 AC-9 的「降级不清正文」都有能红的自动化锁；上一轮 M-R10-3 的洞已补。降级专用重连仍缺，但没有对应的计划测试条目（TEST-STRATEGY 的 RFC-010 AC-5 行本来就归 C-92 非阻塞）。 |
| `TEST-2` | **PASS**：覆盖率行 96.96% / 分支 92.85%，未下降。 |
| `API-2` | **PASS**：刷新帧 `degraded:24 === DEGRADED.seq`；`done:22 === SPEECH.seq`；M-R11-3 改 id 会红。 |
| `DATA-1` | **PASS**：P-R11-A 事件 `22 / 23 / 24` 连续，`state.seq === 24 === events.length`。 |
| `ARCH-1` / `ARCH-4` / `ARCH-9` | **PASS（未变）**：本轮只改测试；`speak` 仍经 `submit(SPEECH)` 写回引擎，引擎仍是唯一权威。 |
| `SEC-5` | **PASS（未变）**：刷新帧仍先过 `isVisibleTo`；没有新增密钥或完整状态序列化。 |
| `DOC-1` | **NEEDS WORK（非阻塞）**：§8.16 已记录本轮；§8.12:244 / `turn.ts:131` 的旧顺序仍在。 |

#### 5.3 SECURITY —— **PASS**

本轮改动只涉及测试与实现记录，没有新增对外输入面、密钥或日志；`freshBus` 为空，刷新帧仍由 `committedMessages` 先过 `isVisibleTo` 生成。C-90 的可见性回归锁仍是未重查的非阻塞项。

#### 5.4 PERFORMANCE —— **N/A**

本轮是测试改动 + 约 70 行用例；没有新增循环、查询或 N+1。既有「`committedMessages` 每次连接扫描全部历史」「`PassThrough` 无 backpressure」等旧非阻塞项本轮不重审。

#### 5.5 MAINTAINABILITY —— **PASS**

- **正向**：新用例用真实链路覆盖了「最后一位降级 + `PHASE_CHANGED` 占号 + 刷新终态」，M-R11-1 / 2 / 3 三条反向探针都能精确打红；测试结构清楚，读者能从事件尾直接看出 `22 / 23 / 24` 的占号关系。
- **可改进（非阻塞）**：断言从「非空」收紧到「等于短句」+ `phase='degraded'`；补降级重连或把 `:469` 的 describe 改窄；删掉 `:526` 的重复动态 import。

---

### 6. 探针与恢复

| # | 探针 / 变异 | 跑什么 | 结果 |
|---|---|---|---|
| P-R11-A | 真实 `speak` 走完当天（最后一位降级），同 store + 全新总线建 app，真实路由 + `streamReducer` | `tests/server/__r11-probe.test.ts`（已删除） | 事件尾 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24`；刷新帧 `done:15..22 / degraded:24`；`phase='degraded'` / `text='我先过。'` / `lastId=24`；`freshDegradedCount=1` |
| P-R11-B | 同一场景，用带历史的总线与 `Last-Event-ID` 重连 | 同上 | 从 22：`thinking:22 / done:22 / degraded:24` → `degraded` / `我先过。` / `lastId 24`；从 23：`degraded:24`；从 24：`degraded:24`（既有 C-96 同 id 整段重放行为，终态不变，见 §3.3） |
| M-R11-1 | 删掉 committed `DEGRADED` 映射 | 新用例 | **1 failed / 16 skipped**，`:581` `expected [] to have a length of 1` |
| M-R11-2 | `degraded` 分支加回 `text: ''` | 新用例 | **1 failed / 16 skipped**，`:583` `expected 0 to be greater than 0` |
| M-R11-3 | committed degraded id 改 `event.seq - 1` | 新用例 | **1 failed / 16 skipped**，`:582` `expected 23 to be 24` |
| （观察） | 正常实现下跑全量 | `pnpm test` | **69 files / 587 tests 全绿**；全绿套件仍然发现不了 §3.3 的重连重复帧（非阻塞） |

备份在 `/tmp/howl-rfc010-r11-backup/`：

```
speak.ts        686b940f63e905deab4c6f6dbfc1054b
stream.ts       070fdb37d5f118119feb2030addc52b6
stream.test.ts  a576b58d45d7bad19f40d54c51749bdf
use-stream.ts   0429ecccc6f7055c75429040168bfe6b
```

- M-R11-1 / M-R11-3 改到的 `src/server/routes/stream.ts`、M-R11-2 改到的 `src/client/use-stream.ts` 均从上述备份 `cp` 恢复；四处 `md5` 与备份一致。
- 临时探针 `tests/server/__r11-probe.test.ts` 已删除；恢复后 `git status --porcelain` 为空。
- 恢复后复跑 `pnpm test`：**69 files / 587 tests** 全绿；`typecheck` / `lint` / `format:check` 复跑 exit 0；没有 `git commit`。

---

### 7. 结论

- **Overall Risk Level: Low**
- **Summary**：Round 10 的唯一阻塞项已真实修复。新用例用真实 `speak` 走到最后一位降级（事件 `SPEECH:22 / PHASE_CHANGED:23 / DEGRADED:24`），用同一个 store + 全新总线经真实路由刷新，帧只来自 `committedMessages`；喂 `streamReducer` 后 `phase='degraded'` / `text='我先过。'` / `lastId=24`，且只有一条 `degraded:24`，`id === DEGRADED.seq`。M-R11-1 删掉 committed `DEGRADED` 映射后新用例精确打红，M-R11-2 / 3 也分别锁住「不清正文」与「id 对齐」。文档旧顺序与「降级专用重连未覆盖」为非阻塞改进项。
- **Blocking Issues**：无。
- **Improvement Suggestions**：① 补一条真实 `speak` + `Last-Event-ID` 的降级重连用例，或把 `stream.test.ts:469` 的 describe 改窄；② 把 `state.text.length > 0` 收紧为 `state.text === '我先过。'` 并断言 `phase='degraded'`；③ 若 AC-5 的「不重复」按字面执行，另开 change request 处理 `StreamBus.replay` 在 `Last-Event-ID = DEGRADED.seq` 时重发同帧的既有行为；④ 给 §8.12:244 标「已被 §8.15 取代」、把 `turn.ts:131` 的 `degradeEvents()` 标成 fixture-only；⑤ C-87 的非 C-97 遗留与 C-90 ~ C-95 非阻塞项按 Round 10 记录继续保留。
- **Suggested status**：**`Reviewed`**。

---

### 8. Open conflicts（登记到 `RFCS.md` §8.31 Round 11 段）

- **C-98 回归锁：关闭**：新用例 `tests/server/stream.test.ts:522-586` 走真实 `speak` → 同 store / 新总线 → 真实路由 → `committedMessages` → `streamReducer`；P-R11-A 刷新帧 `done:15..22 / degraded:24`、`degraded.id === DEGRADED.seq`、正文 `我先过。`、`lastId 24`；M-R11-1 删 committed `DEGRADED` 映射 → 1 failed。
- **无阻塞项**：Round 10 的「刷新终态用例不真实」已关闭；C-85 / C-86 / C-87 / C-88 / C-89 / C-96 / C-97 早已关闭，本轮不重查。
- **非阻塞（测试）**：降级专用 `Last-Event-ID` 重连未加；新用例的正文 / phase 断言可再收紧；`Last-Event-ID = DEGRADED.seq` 会重发同帧（既有 C-96 行为，终态不变）。
- **非阻塞（文档）**：§8.12:244 与 `turn.ts:131` 的旧顺序；§8.15 / §8.16 已记录当前顺序，但没有显式「已被取代」字样。
- **无新增 artifact 冲突**：PRD > FEATURES > RULES > RFC 的权威顺序本轮未遇到需要裁决的矛盾。

---

## Round 12 -- 2026-12-17

> 窄复核（Spec changed 后的 Round 12，`/review-rfc 010`）；HEAD `1551dba`，工作树 clean。
> 范围：只核对 Round 11 之后让 RFC-010 进入 `Spec changed` 的共享契约 / 流式 / 降级 delta 是否与 RFC-010 正文、RULES、代码、测试一致。已关闭的 C-85 ~ C-89 / C-96 / C-97 / C-98 不重开；C-90 ~ C-95 按 Round 11 记录保持非阻塞 Open，本轮不重查。

### 1. 门禁与改动基线

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → exit 0
$ pnpm build → exit 0
$ pnpm test → unit+client 123 files / 1195 tests passed；meta 7 files / 35 tests passed
$ pnpm test:e2e → 21 passed
$ pnpm exec vitest run --project unit --coverage → 103 files / 984 tests passed；95.53% lines / 88.55% branches
```

- 自 Round 11 的 `c83d8c4` 起，`RFCs/RFC-010-streaming-thinking-indicator-and-degrade.md` 只追加了 24 行（`git diff --numstat = 24 0`），全部落在 §8；§1–§7、AC 表与 Rules 头未动。
- 生产路径已换：`src/server/game-loop.ts:69` 调 `runGame`（RFC-011 新增的 `src/server/orchestrator.ts`，+1781 行）；`src/server/llm/speak.ts` / `turn.ts` 在 `src/` 中没有任何调用者（grep 仅命中自身与注释）。
- `2467073` 接上真实模型（thinking / 失败后 `degraded` / 重试 / 取消）；`bff260e` 把日间发言改成 `stream: true` 的 token 级流式；CR-020 的 RUL-22 把到点结算改为 `timeoutActionFor` 默认动作；CR-021 / RFC-026 给 `DEGRADED` 加了可选 `reason` / `phase` / `fallbackText`（`src/shared/events.ts:301-307`、`src/shared/schemas.ts:387-392`）。
- 共享契约实测 27 phase / 18 action / 39 event；其中新增的发言类事件是 `SHERIFF_SPEECH` 与 `LAST_WORDS`，新增的狼票事件是 `WOLF_VOTE_CONFIRMED`。

### 2. 探针（本轮实跑）

| # | 场景 | 结果 |
|---|---|---|
| **P-R12-A** | seed 15（玩家在狼位）推到 `DAY_SPEECH`；`runGame` + 真实 `SseOutputChannel`，首个 AI 发言的 `decide` 调 `onSpeechDelta('你')` / `onSpeechDelta('好')` 后返回 `SPEECH{text:'你好'}` | 首个 SPEECH 是 `seq 36`；总线消息按序为 `thinking:36 / delta:36 / delta:36 / done:36`。token 级流式的生产接线存在、id 等于事件 seq |
| **P-R12-B** | 同上；首个 AI 白天发言的 `decide` 返回 `{ action: undefined, degraded: true }`（模型失败的形态） | 事件为 `SPEECH_SKIPPED:36{seat:3}` → `DEGRADED:37{seat:3, reason:'model-error', phase:'DAY_SPEECH'}`（**无 `fallbackText`**）→ `SPEECH:38{seat:4}`；总线 **0 条 `degraded`**。没有 ≤10 字短句 |
| **P-R12-C** | 同上；首个 AI 白天发言的 `decide` 永不返回，`phaseTimers.daySpeechMs=40` | 事件为 `SPEECH_SKIPPED:36` → `DEGRADED:37{reason:'timeout', phase:'DAY_SPEECH'}` → `SPEECH:38`；总线 **0 条 `degraded`**。到点走的是弃权默认动作，不是短句降级 |
| **P-R12-D** | `committedMessages` 喂 `[SPEECH:1, SHERIFF_SPEECH:2, LAST_WORDS:3]`（均 public） | 只返回 `[{type:'done', id:1, seat:2, text:'a'}]`；`SHERIFF_SPEECH` / `LAST_WORDS` 没有 `done`（刷新 / 重连丢这两类发言终稿） |
| **M-R12-1** | 删掉 `src/server/orchestrator.ts:861-871` 的 `onSpeechDelta` 接线（`speechPhase ? {...} : {}` 整段），重跑全量 unit+client | **123 files / 1195 tests 仍全绿（exit 0）**；新 token 流式接线没有回归锁 |

### 3. 阻塞项

#### C-268 · RFC-010 正文没有接住 Spec changed 的 delta（文档一致性）

- `git diff --numstat c83d8c4..HEAD -- RFCs/RFC-010...md` = `24 0`：只有 §8 追加，§2.1–§2.4 / §4 / §5 AC 未改。
- §2.3 `:42-44`、AC-7 `:77`、AC-9 `:79` 仍写「硬超时 → 降级 → ≤10 字短句替代 → `DEGRADED` → 向 UI 推 `degraded`」。生产实测（P-R12-B / C）是 `SPEECH_SKIPPED` + 纯 `DEGRADED` 事件，没有短句、没有 `degraded` 消息。**正文与现行实现相反。**
- `Rules` 头 `:5` 仍是 `AI-3, AI-7, API-2, UI-3, UI-5, DATA-1`，没有纳入直接约束本轮超时的 **RUL-17**（阶段时长默认 100 / 20 / 120 秒，`RULES.md:252`）与 **RUL-22**（到点硬结算，`RULES.md:247`）。
- §8.9 `:296-298` 只记 RFC-017 首版：现行 RUL-15 有 `WOLF_VOTE_CONFIRM` / `WOLF_VOTE_CONFIRMED`（`src/shared/events.ts:235-236`），文中没有。§8.10 `:302` 的「50 秒讨论、10 秒投票」已被 RUL-17 的默认值 100 / 20 覆盖（`src/server/config/phase-timers.ts:32-33,37`）。
- §8.12 `:307-312` 写「模型最终失败或两次动作被拒时**退回脚本动作**」：现行是 `agent.ts:310-326` 返回 `{ action: undefined, degraded: true }`，再由 `orchestrator.ts:897-903` 用 `timeoutActionFor` 的合法默认动作收尾（发言相位是 `SPEECH_SKIP`）；「AI 白天发言前推 thinking」也已扩到 6 个 speech 相位（`orchestrator.ts:263-275,831-833`）。
- §8.9 / §8.10 的编号与已在用的 §8.9 Round 3 `:197` / §8.10 Round 4 `:210` 重复；§8.3 `:124-131` 与 §8.6 `:161-163` 仍写旧文件清单与「真实 SSE 长连接在 RFC-012 补」（现在是 `PassThrough` 长连接 + `StreamBus`）。
- RFC-026 的 `e7ec005` 把 `DEGRADED` payload 扩成 `{ seat, reason?, phase?, fallbackText? }`，RFC-010 末尾只有 CR-021「未改 DEGRADED payload」` :314-316`，没有记录这次扩展。

**处理**：把正文（不是只追加 §8 笔记）同步到现行规格：`Rules` 头补 RUL-17 / RUL-22，§2.3 / §5 AC-7/9 按权威裁决改写或标出冲突，§8.9/§8.10 并入现行 RUL-15/17 的口径，修 §8.9/§8.10 编号碰撞，§8.12 改为编排层默认动作，补记 `DEGRADED` payload 扩展与 orchestrator 生产路径。**阻塞 RFC-010。**

#### C-269 · 生产路径的降级不再是「短句 + degraded 提示」，AC-7 / AC-9 不成立

- RFC-011 的 `runGame` 取代 `speak()` 之后，`src/server/llm/speak.ts` / `turn.ts` 在 `src/` 中没有调用者。AC-7 / 8 / 9 / 12 的现有证据（`tests/server/speak.test.ts`、`tests/server/degrade.test.ts`）测的都是这条**不可达**的旧路径；生产由 `orchestrator.ts` 驱动。
- 模型失败时 `agent.ts:310-326` 返回 `{ action: undefined, degraded: true }`；`orchestrator.ts:897-903` 走 `timeoutActionFor(state, seat)`。`timeoutActionFor` 对 `DAY_SPEECH` / `DAY_PK_SPEECH` 返回 `SPEECH_SKIP`（`:431-434`），对 `DAY_LAST_WORDS` / 警长发言相位也返回 `SPEECH_SKIP`（`:380-385`，经 `defaultActionFor`）。超时同理（`withDeadline` → `timedOut` → 同一默认动作，`:855-876,897-904`）。
- P-R12-B / C：事件是 `SPEECH_SKIPPED` + `DEGRADED`（无 `fallbackText`），下一席位照常发言；`DEGRADED` 只经 `appendDecisionAudit` 写事件流（`orchestrator.ts:622-638`），**没有一条 `degraded` SSE 消息**。`OutputChannel` 只有 `thinking? / emit / flush`（`src/shared/channels.ts:39-46`），`SseOutputChannel` 也只发 `thinking` / `delta` / `done`（`src/server/channels/sse.ts:20-41`）；全仓唯一 `bus.publish({type:'degraded'})` 在 `speak.ts:114-118`，而它没有生产调用者。
- 因此 **AC-7 失败**（完整发言没有被 ≤10 字短句替换）、**AC-9 失败**（前端收不到 `degraded` 可见提示）。AC-10 仍成立（`SPEECH_SKIP` 照常推进，P-R12-B/C 的下一席有 `SPEECH:38`）；AC-11 的 `DEGRADED` 事件仍在，但复盘时间线固定文案「系统已用短句替代」（`src/server/replay/snapshot.ts:345-357`）对实际是弃权的轮次是假话。AC-12 的「连续 3 次后向 UI 提示」在生产也没有实现：`markUnstable` 没有调用者，编排层没有连续降级计数。
- **这是 PRD FR-21 / FEATURES F19 AC2「仍失败则用一句极短发言替代」与 RUL-22「到点按该阶段合法默认动作补齐」之间的口径冲突。** 代码现在按 RUL-22 的 `SPEECH_SKIP` 走；按权威顺序 PRD > FEATURES > RULES，不能静默选 RULES。

**处理**：必须显式裁决。①若按 PRD / FEATURES 恢复：编排层的发言降级改为写入 ≤10 字 `SPEECH`（短句来源 `degradeSentence`）并补发 `degraded` SSE（id 对齐 `DEGRADED.seq`），补 AC-7 / 9 / 12 的生产回归锁；或 ②走 `/manage-changes` 修 FEATURES F19 / PRD FR-21 的验收口径并同步 RFC-010 AC。无论哪条，都要把冲突登记进 `RFCS.md` 的 Open conflicts。**阻塞 RFC-010。**

#### C-270 · NFR-1 的 30 秒硬超时在现行生产路径上没有执行

- `src/server/llm/client.ts:41-47` 把 `TIMEOUT` 放进 `RETRYABLE`，`:140-160` 按 `1 + maxRetries` 循环；默认 `timeoutMs: 30_000`、`maxRetries: 1`（`src/server/llm/config.ts:26-27`）。`tests/server/llm/client.test.ts:342-355` 明确断言超时会产生两条 `TIMEOUT`（`['TIMEOUT','TIMEOUT']`）——第一次 30 秒超时后会再试一次，最坏约 60 秒。
- 生产 `orchestrator.ts` 的唯一上限是 `phaseBudgetMs` / `withDeadline`（`:564-566,855-874`），`DAY_SPEECH` 等 6 个发言相位默认 120 秒（`phase-timers.ts:37,70,111`）。带 30 秒**总预算**的 `runTurn`（`turn.ts:80-129`）没有生产调用者。
- NFR-1 要求「硬超时 30 秒后必须按 FR-35 降级」且 RFC-010 §2.3 `:42` 的硬超时口径直接引用它；当前超时后还会重试、且要等阶段计时到点（默认 120 秒）才收尾。**NFR-1 / AC-7 的「单轮硬超时」在现行生产路径上不成立。**

**处理**：把 30 秒总预算接回生产（`decide` 内或编排层按 `startedAt` 限总耗时，超时不再重试），并补「超时不再重试、到 30 秒降级」的回归锁；若产品确认改口径，须走 `/manage-changes` 改 NFR-1 / PRD。**阻塞 RFC-010。**

#### C-271 · `committedMessages` 不映射新发言类型 → 刷新 / 重连丢 `SHERIFF_SPEECH` / `LAST_WORDS` 的 `done`

- `src/server/routes/stream.ts:47-51` 只把 `SPEECH` 映射成 `done`、`DEGRADED` 映射成 `degraded`。RFC-022 / RFC-024 新增的 `SHERIFF_SPEECH`（竞选发言）与 `LAST_WORDS`（遗言）在实时路径会被编排层发出 `done`（`orchestrator.ts:1049-1066` 的 `speechEvent` 查找包含两者），但刷新 / `Last-Event-ID` 重连时 `committedMessages` 不产出这两类消息。
- P-R12-D 实测：`[SPEECH:1, SHERIFF_SPEECH:2, LAST_WORDS:3]` → 只有 `done:1`。实时与刷新不一致，违反 AC-5「断线后从下一个 seq 继续，不丢失」对新增发言类型的要求。现有 tests/server/stream.test.ts 没有 `SHERIFF_SPEECH` / `LAST_WORDS` 的 committed 用例。

**处理**：`committedMessages` 覆盖 `SHERIFF_SPEECH` / `LAST_WORDS`（建议抽 `isSpeechEvent`，与 `orchestrator` 的终稿查找共用），补这两类的真实刷新 / 重连用例。**阻塞 RFC-010。**

#### C-272 · token 级流式的生产接线没有回归锁

- `bff260e` 之后新增的测试只有 `tests/server/llm/client.test.ts:436-500` 的 `extractSpeechIncrement` 与 `decide` 级 `stream:true`；没有测试跑 `runGame` → `thinking` / `onSpeechDelta` → `output.emit` / `SseOutputChannel` → 真实路由 → `streamReducer`。
- M-R12-1：删掉 `src/server/orchestrator.ts:861-871` 的 `onSpeechDelta` 整段接线后，unit+client **123 files / 1195 tests 仍全绿**（P-R12-A 证明当前接线是好的，但没有牙）。删掉 `:832` 的 `output.thinking?.()` 也没有测试会红。AC-2 的「逐字渲染」在 `bff260e` 后依赖这条生产接线，TEST-1 要求有能红的自动化证据。

**处理**：补一条编排层 / 路由级流式用例（假 `decide` 调 `onSpeechDelta`，断言 `thinking:seq` → `delta:seq` → `done:seq`，以及 `done.text` 以引擎 `SPEECH` 为准），并对 `thinking` 接线做反向探针。**阻塞 RFC-010。**

### 4. 逐条 AC（只列本轮受影响的）

| AC | Round 11 | Round 12 | 依据 |
|---|---|---|---|
| 2 | PASS | **PASS（行为）· 无回归锁** | P-R12-A 证明 `thinking:36 / delta:36 ×2 / done:36`；M-R12-1 全绿 → C-272 |
| 5 | PASS | **FAIL（新发言类型）** | P-R12-D 丢掉 `SHERIFF_SPEECH` / `LAST_WORDS` 的 `done` → C-271；旧 `SPEECH` 路径未变 |
| 7 | PASS | **FAIL（生产路径）** | P-R12-B / C 是 `SPEECH_SKIPPED` + `DEGRADED`，没有 ≤10 字短句 → C-269；`speak.ts` 已无生产调用者 |
| 8 | PASS | **部分** | `decide` 重试 1 次仍在（AC-8 的一半），但 `TIMEOUT` 也被重试 → C-270 |
| 9 | PASS | **FAIL（生产路径）** | P-R12-B / C 的 `degraded` 消息数为 0；`OutputChannel` 没有 degraded 通路 → C-269 |
| 10 | PASS | **PASS（skip 也推进）** | P-R12-B / C：`SPEECH_SKIPPED` 后下一席 `SPEECH:38`；但这不是 RFC 写的「短句降级」 |
| 11 | PASS | **PASS（事件）· 文案失真** | `DEGRADED` 仍在且 `buildReplaySnapshot.degraded` 能取到；但时间线文案固定写「已用短句替代」→ C-269 |
| 12 | PASS | **FAIL（提示）** | 「第 4 次仍尝试」结构上成立（`decide` 无条件再调）；「连续 3 次降级 → UI 提示」在生产没有接线（`markUnstable` 无调用者）→ C-269 |
| 1 / 3 / 4 / 6 | PASS | 未重查 | 本轮没有改这些路径的语义；`thinking` 已覆盖 6 个 speech 相位 |

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **FAIL**

Spec changed 之后只追加了 24 行 §8 笔记，§2.3 / §5 的 AC-7 / AC-9 与现行 orchestrator 的生产行为相反（C-268 / C-269）；NFR-1 的 30 秒总预算没有接回（C-270）；新增发言类型没有进入 committed 流（C-271）。

#### 5.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `API-2` | **FAIL（新发言类型）**：`SHERIFF_SPEECH` / `LAST_WORDS` 的 `done` 不在刷新帧里（C-271）；旧 `SPEECH` 的 id 仍对齐（P-R12-A） |
| `UI-5` | **FAIL（生产）**：超时 / 模型失败没有 `degraded` 可见提示，只有离线事件流里的 `DEGRADED`（C-269） |
| `TEST-1` | **FAIL**：AC-2 的新 token 流式接线无回归锁（M-R12-1 全绿，C-272）；AC-7 / 9 的现有测试打在无生产调用者的 `speak.ts` |
| `DATA-1` | PASS：P-R12-B / C 的 seq 仍连续（36 → 37 → 38）；`DEGRADED` 可折叠 |
| `ARCH-1` / `ARCH-9` | PASS（未变）：生产仍在服务端编排层推进引擎 |
| `DOC-1` | **NEEDS WORK**：正文与笔记未记录 orchestrator 接管、token 级流式、`DEGRADED` payload 扩展（C-268） |

#### 5.3 SECURITY —— **PASS**

本轮没有新增对外输入面或密钥路径。流式 `onSpeechDelta` 只把模型正文发给该局 SSE（先经 `SseOutputChannel` → `StreamBus`）；`committedMessages` 仍先过 `isVisibleTo`（`routes/stream.ts:43`）。`DEGRADED` 的 `reason` / `phase` / `fallbackText` 是公开字段，不泄漏隐藏身份。未发现新的 SEC-1 / SEC-5 问题。

#### 5.4 PERFORMANCE —— **N/A（本轮只核对契约一致性与回归锁）**

没有新增性能测量。已知但本轮不重查：`committedMessages` 每次连接扫描全量历史；`PassThrough` 无 backpressure（Round 11 既有观察）。

#### 5.5 MAINTAINABILITY —— **NEEDS WORK**

- `speak.ts` / `turn.ts` 已是无生产调用者的旧路径但仍有整组测试，让 AC-7 / 9 / 12 看起来 PASS（C-269）；`turn.ts:131` 的「DEGRADED 在前」注释与 `stream/bus.ts:9` 的「runTurn 发布」注释已过时。
- 流式接线的生产集成只有一个纯函数 / 单测层证据（C-272）；`committedMessages` 的类型判断没有与新事件类型共用的 helper（C-271）。
- `extractSpeechIncrement` 只有一个转义切分用例；`stream:true` 只有一个 happy-path chunk 用例；失败重试时是否重复吐字没有断言（非阻塞建议）。

### 6. 非阻塞（含未重查的旧项）

- `src/server/replay/snapshot.ts:351` 对任何 `DEGRADED` 都写「系统已用短句替代」，与 `SPEECH_SKIPPED` 的实际行为不符（并见 C-269）；`DEGRADED` 流消息也没有带回 `reason` / `fallbackText`。
- `speak.ts` / `turn.ts` / `degradeEvents` 已成为仅 fixture 使用的旧路径；本轮不要求删除，但注释应标清楚，避免下一个 reviewer 再把它们当生产通道。
- `markUnstable` 仍无生产调用者（AC-12 的 UI 侧），无连续降级计数。
- C-92 仍未关闭：`TEST-STRATEGY.md:382-394` 的 RFC-010 小节仍指向不存在的 `tests/e2e/stream.spec.ts` / `tests/server/sse.test.ts` / `tests/server/replay-degrade.test.ts`，且没有新流式 / 新降级 / 新发言类型的计划行。本轮按 Round 11 的非阻塞记录保留，未重查。
- C-90 ~ C-95 其余项、C-85 ~ C-89 / C-96 / C-97 / C-98 按 Round 11 记录保留，本轮不重查。

### 7. 探针与恢复

- 探针文件 `tests/server/__r12-probe.test.ts` 与 `tests/server/__r12-probe2.test.ts` 已删除（备份在 `/tmp/howl-rfc010-r12-backup/`）。
- M-R12-1 只改 `src/server/orchestrator.ts` 的 `onSpeechDelta` 段；改前备份 `/tmp/howl-rfc010-r12-backup/orchestrator.ts`，恢复后 `md5` = `81718da21e1ef7174b24b9c3d411c4ba` 与备份一致（**未用 `git checkout`**）。
- 恢复后 `git status --porcelain` 为空；`pnpm typecheck` / `lint` / `format:check` 复跑 exit 0；`pnpm test` unit+client 123 / 1195 + meta 7 / 35 全绿；`pnpm test:e2e` 21 passed；`git diff --stat` 为空；没有 `git commit`。

### 8. 结论

- **Overall Risk Level: High**
- **Summary**：Spec changed 之后只给 RFC-010 追加了 §8 笔记，正文的 §2.3 / AC-7 / AC-9 与生产实现相反。RFC-011 的 orchestrator 取代 `speak()` 后，模型失败 / 超时在 `DAY_SPEECH` 走 `SPEECH_SKIP`（没有 ≤10 字短句、没有 `degraded` SSE），P-R12-B / C 实测；NFR-1 的 30 秒总预算被 `TIMEOUT` 重试（最坏 60 秒）+ 120 秒阶段计时替代（C-270）；`committedMessages` 没有映射 RFC-022 / 024 的新发言事件（P-R12-D）；新的 token 级流式接线删掉后全量 123 files / 1195 tests 仍绿（M-R12-1）。**不能恢复 `Reviewed`。**
- **Blocking Issues**：C-268（正文 / Rules 头 / 编号与旧笔记未同步）、C-269（生产降级不是短句 + 无 degraded 提示；FEATURES F19 与 RUL-22 的冲突需裁决）、C-270（NFR-1 30 秒硬超时未执行）、C-271（新发言类型的 committed `done` 缺失）、C-272（token 流式生产接线无回归锁）。
- **Improvement Suggestions**：见 §6（`DEGRADED` 文案、旧路径注释、C-92 的 TEST-STRATEGY 小节）。
- **Suggested status**：**`Changes requested`**。

### 9. Open conflicts（登记到 `RFCS.md` §8.116）

- **C-268（阻塞，Round 12）**：RFC-010 正文 / AC / Rules 头未接住 Spec changed 的共享契约、流式与降级 delta；§8.9 / §8.10 编号碰撞、50 / 10 秒与「退回脚本动作」已过时。
- **C-269（阻塞，Round 12）**：生产 orchestrator 的失败 / 超时降级是 `SPEECH_SKIP` + `DEGRADED` 事件，没有 ≤10 字短句与 `degraded` SSE；AC-7 / AC-9 不成立。**PRD FR-21 / FEATURES F19 AC2 与 RUL-22 的默认动作口径需要显式裁决（管理变更或恢复短句降级），不能静默二选一。**
- **C-270（阻塞，Round 12）**：NFR-1 的 30 秒硬超时在生产未执行（`TIMEOUT` 重试 + 120 秒阶段截止）。
- **C-271（阻塞，Round 12）**：`committedMessages` 缺 `SHERIFF_SPEECH` / `LAST_WORDS` → 刷新 / 重连丢 `done`。
- **C-272（阻塞，Round 12）**：token 级流式的生产 `onSpeechDelta` / `thinking` 接线无回归锁（M-R12-1 全绿）。
- **未重查**：C-85 ~ C-89 / C-96 / C-97 / C-98 已关闭；C-90 ~ C-95 保持 Round 11 的非阻塞记录。

## Round 13 -- 2026-12-17

> 窄复核：只核对 Round 12 的 C-268 ~ C-272 在 `a5f667e` 上的修复是否闭合，以及该提交是否引入回归。评审前 HEAD `a5f667e`，工作树 clean。C-85 ~ C-89 / C-96 ~ C-98 已关闭，C-90 ~ C-95 按 Round 11 保留，本轮不重查。

### 1. STEP 0 · 门禁实跑

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → exit 0
$ pnpm build → exit 0
$ pnpm test → unit+client: 124 files / 1203 tests passed；meta: 7 files / 35 tests passed
$ pnpm test:e2e → 21 passed
$ pnpm exec vitest run --project unit --coverage → 104 files / 991 tests passed
  Statements 95.53% / Branches 88.55% / Functions 98.63% / Lines 96.56%
```

- 共享契约实测：27 phase / 18 action / 39 event；`WOLF_VOTE_CONFIRM` / `WOLF_VOTE_CONFIRMED` 均存在。
- 本次 `a5f667e` 共改 23 个文件（+876 / −156），修复测试、文档与源码都在同一个提交中；`git status --porcelain` 为空，未执行 `git commit`。

### 2. Round 12 的五个阻塞

#### C-268 · 关闭

RFC-010 正文与现行契约已对齐：Rules 头补入 `RUL-15` / `RUL-17` / `RUL-22`（`:5`）；§1 / §2.1 写出 `runGame` 生产链路、6 个发言相位与 token 级 `onSpeechDelta`（`:15,29-32`）；§2.2 写出 `isSpeechEvent` 统一的三类发言、`DEGRADED` 可选 payload 与重连语义（`:34-41`）；§2.3 / §5 AC-7 / AC-9 / AC-12 与 §4 的 30 秒总预算、短句 `SPEECH`、`degraded` 提示一致（`:43-56,100-105`）；§8.17 ~ §8.20 已重编号并写入 RUL-15 / 17 / 22、27 / 18 / 39、`DEGRADED` 扩展与编排层合法默认动作（`:329-369`）。`TEST-STRATEGY.md` 的 RFC-010 小节也改为真实存在的测试文件。

故文档同步本身闭合；但 §8.4 的 AC-9 PASS 仍被下面 C-269 的单次降级可见提示缺失推翻，属实现未闭合，不是规范同步不足。

#### C-269 · 仍 Open（部分闭合，阻塞）

已修复的生产行为：

- `orchestrator.ts:875-948` 在 6 个发言相位用 `degradeSentence` 生成 ≤10 字 `SPEECH`（不是 `SPEECH_SKIP`）；`appendDecisionAudit` 追加带 `fallbackText` 的 `DEGRADED` 并把 `degradedSeq` 返回（`:630-719`）。
- `OutputChannel.degraded` → `SseOutputChannel.degraded` → `StreamBus` 已接通（`src/shared/channels.ts:39-55`、`src/server/channels/sse.ts:43-53`）；`degraded.id === DEGRADED.seq`，`done.id === SPEECH.seq`，实时 `consecutive` 经 `streamReducer` 调 `markUnstable`（`src/client/use-stream.ts:95-123`）。
- 反向探针 M-R13-3（禁用短句分支）使 `tests/server/orchestrator-streaming.test.ts` **2 failed / 2 passed**；M-R13-4（禁用主路径的 `output.degraded` 调用）**3 failed / 1 passed**；M-R13-8（`markUnstable` 恒 no-op）使 `tests/client/use-stream.test.ts` **2 failed / 11 passed**。这些回归锁有效。

仍未闭合的是 AC-9 的「并显示可见提示」：`App.tsx:358-359` 只在 `stream.phase === 'speaking'` / `'done'` 时显示直播文字，`degraded` 阶段没有对应渲染；`App.tsx:603-607` 只在 `stream.warned` 时显示「模型已连续 3 次未给出可用结果…」，而 `warned` 由 `markUnstable` 只在 `consecutive >= 3` 时置位（`use-stream.ts:120-122`）。`App.tsx:331-359` 把 `SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` 转成 `SpeechLine` 时没有设 `degraded`，因此 `SpeechFeed.tsx:134` 已支持的「（模型降级）」标记从未在实时页出现；`DEGRADED` 也不在 live event panel 的展示类型内。

临时 App 级探针 P-R13-UI（渲染 `App`，推入一条 `{type:'degraded', id:37, seat:2, consecutive:1, fallbackText:'我先过。'}`，视图含对应 `SPEECH:36` 与 `DEGRADED:37`）：短句「我先过。」出现，但 `document.body.textContent` **不含「降级」/「模型降级」**；推进到 `consecutive=3` 后才出现「模型已连续 3 次…」状态条。现有 `tests/server/orchestrator-streaming.test.ts` 只断言总线消息和 reducer 的 `warned`，没有 App / DOM 级断言，故这个缺口不在测试网内。

**处理**：为单次 `degraded` 显示可见标注（例如按 `DEGRADED` / `fallbackText` 在发言行标「模型降级」，或在 `stream.phase === 'degraded'` 渲染 `role=status` 提示），并补 App 级单次降级用例；AC-9 才能判 PASS、C-269 才能关闭。

#### C-270 · 关闭（原 30 秒总预算 / 不重试超时）

`HARD_TIMEOUT_MS = 30_000`，`decisionBudgetMs = min(phaseBudgetMs, hardTimeoutMs)` 已用于主决策、`prefetchVotes`、拒绝后重试与狼聊模型调用（`orchestrator.ts:584-595,901,1034-1037,1578-1583`）；`decide` 的 `timeoutMs` 被解释为含重试的总 deadline，每次尝试拿剩余时间，`TIMEOUT` 已移出 `RETRYABLE`（`src/server/llm/client.ts:41,132-160,271-273`）；`completeText` 同口径。

反向探针 M-R13-5（让 `decisionBudgetMs` 退回 `phaseBudgetMs`）使 30ms 超时用例在 4s 测试限制内超时变红（**1 failed / 3 passed**）；M-R13-6（把 `TIMEOUT` 放回 `RETRYABLE`）使 `tests/server/llm/client.test.ts` **2 failed / 23 passed**。原阻塞的 30 秒上限与 `TIMEOUT` 重试都被测试锁住。

不过到点后仍有迟到流式副作用，见下方新阻塞 C-273；它与 C-270 的数据决策路径分开记录。

#### C-271 · 关闭

`src/shared/events.ts:368-376` 的 `SPEECH_EVENT_TYPES` / `isSpeechEvent` 为 `SPEECH`、`SHERIFF_SPEECH`、`LAST_WORDS` 的唯一名单；`routes/stream.ts:54-67` 的 `committedMessages` 与 `orchestrator.ts:1128-1137` 的实时终稿查找共用它。新增的 `tests/server/stream.test.ts:603-695` 对三类事件逐条断言 `done` 与其文本、`id`、`seat`，并断言 `DEGRADED` 的 `reason` / `phase` / `fallbackText` 回放。M-R13-7 把 `committedMessages` 退回只认 `SPEECH` 后，该测试 **1 failed / 18 passed**。功能闭合；新测试直接调用 `committedMessages`，未走真实 `/stream` + `Last-Event-ID` 的 HTTP 层，属于测试深度建议（非阻塞）。

#### C-272 · 关闭

`tests/server/orchestrator-streaming.test.ts:124-153` 已用 `runGame` + 真实 `SseOutputChannel` 断言 `thinking → delta → delta → done`、全部消息 `id = SPEECH.seq`，并断言 `done.text` 取引擎事件；`tests/server/orchestrator-streaming.test.ts:157-305` 同时覆盖短句降级、30ms 硬超时与连续降级 → `warned`。M-R13-1（断掉 `onSpeechDelta` 接线）为 **1 failed / 3 passed**，M-R13-2（删 `thinking` 发射）为 **1 failed / 3 passed**；M-R13-8 也证明 `markUnstable` 的行为有牙。没有只靠读代码，测试会在接线被删时变红。

### 3. 新阻塞

#### C-273 · 30 秒到点后，进行中的 `onSpeechDelta` 仍会向总线发迟到 delta（新，阻塞）

- `withDeadline` 只是让调用方提前返回，不会取消 `work`（`orchestrator.ts:599-627`）；`OrchestratorDeps.decide` 的入参没有 `AbortSignal`（`:52-59`），而主决策传入的 `onSpeechDelta` 直接调用 `deps.output.emit`（`:907-917`）。到点后闭包没有失效守卫，任何仍在跑的 decider 还能继续发 `delta`。
- 探针 P-R13-LATE（`reachDaySpeech` → `runGame({ hardTimeoutMs: 30, maxSteps: 2 })`，假 `decide` 捕获 `onSpeechDelta` 后返回永不兑现的 Promise）：`runGame` 返回的事件末尾是 `SPEECH_SKIPPED:35 → SPEECH:36 → DEGRADED:37`（`record.events.length = 37`）；在 `runGame` 返回后调用捕获的回调 `'迟到文字'`，总线仍收到 `{"type":"delta","id":38,"seat":3,"text":"迟到文字"}`。`id=38` 不对应任何事件，违反 API-2 / AC-5；`streamReducer` 在 `lastId=37` 下会接受它（`use-stream.ts:43,67-79`）并进入「speaking」，把迟到的模型文字显示成新发言，违反 RUL-22「迟到结果不得再生效」（`RULES.md:247`）及 RFC-010 §2.3 的同一裁决。
- 生产中 `createLlmAgent` 会把自己的 `onSpeechDelta` 交给低层 `decide`，它自己的 `AbortController` 只由同席位新调用触发（`src/server/ai/agent.ts:248-277`），未被外层 30 秒 deadline 取消；`toAction` 被拒后的重试还会再发起一整轮 30 秒的调用。因此这不是只存在于假 decider 的问题。

**处理**：为每轮决策加「已结束」守卫（deadline 结算后 `onSpeechDelta` 立即 no-op），并把中止信号传给 decider 以真正停止在途调用；补「超时/完成后迟到回调不得发总线」的回归测试（可复用上述 P-R13-LATE）。修复前不能把 30 秒时限视为对副作用也生效。

### 4. 逐条 AC（只列 Round 12 相关）

| AC | Round 12 | Round 13 | 依据 |
|---|---|---|---|
| 2 | PASS（行为）· 无回归锁 | **PASS** | M-R13-1 / 2 变红；新增生产总线断言覆盖 `thinking → delta ×2 → done` |
| 5 | FAIL（新发言类型） | **FAIL（新 C-273）** | C-271 的三类 `committedMessages` 映射已闭合（M-R13-7 变红）；但超时后仍会发 `id=38` 的 delta，无对应事件 |
| 7 | FAIL（生产路径） | **PASS** | 生产短句 + `DEGRADED.fallbackText` + `degraded` SSE；M-R13-3 / 4 变红 |
| 8 | 部分 | **PASS** | `TIMEOUT` 不重试（M-R13-6 变红）；主路径 30ms 硬超时（M-R13-5 变红）；重试在总 deadline 内 |
| 9 | FAIL（生产路径） | **FAIL（仍 C-269）** | SSE / reducer 已收到 `degraded`，但单次降级在 App 无可读标注（P-R13-UI）；仅第 3 次有「模型不稳定」提示 |
| 10 | PASS（skip 也推进） | **PASS** | 短句 `SPEECH` 经 `registry.submit` 推进；`seq` 连续 |
| 11 | PASS（事件）· 文案失真 | **PASS** | 新短句降级带 `fallbackText`，时间线写「替代发言」；无非短句降级时的旧固定文案已改 |
| 12 | FAIL（提示） | **PASS（当前流）** | 1..4 次 `consecutive` → `warned`，App 状态条显示；P-R13-UI 也在第 3 次看到该条。刷新后仍不重放 `warned`，按 §8.6 的已知限制保留 |

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **NEEDS WORK**

C-268 的规范同步、C-270 的预算 / 不重试、C-271 的三类 `committed`、C-272 的流式锁均成立；但 C-269 的 AC-9 可见提示仍未实现，C-273 的迟到 delta 又违反 AC-5 与 §2.3 / RUL-22。两项仍阻塞 `Reviewed`。

#### 5.2 RULES COMPLIANCE —— **NEEDS WORK**

| 规则 | 结论 |
|---|---|
| `API-2` | **FAIL（C-273）**：超时后的迟到 `delta` 会带 `id=38`，记录只到 37，不是对应事件的 `seq` |
| `UI-5` | **FAIL（C-269）**：单次降级的 `degraded` 只改 reducer 状态，页面没有可见提示；UI-5 要求降级 / 超时有可见提示 |
| `TEST-1` | **NEEDS WORK**：主要行为已有新锁（M-R13-1~8 均会红），但 AC-9 的单次 UI 提示与 C-273 的迟到回调都没有自动化回归；C-271 的 HTTP 刷新路径也只是 `committedMessages` 单测 |
| `DATA-1` | **PASS**：正常与降级路径的事件 seq 连续、可折叠 |
| `ARCH-1` / `ARCH-9` | **PASS**：仍由服务端编排层推进引擎，未把权威状态移到客户端 |
| `DOC-1` | **PASS**：RFC §1–§7 / §8.17~§8.20 与现行契约一致；§8.4 AC-9 PASS 的声明因 C-269 而失真 |

#### 5.3 SECURITY —— **PASS（窄范围）**

本轮没有新增对外输入面或密钥路径。`committedMessages` 仍先过 `isVisibleTo`（`routes/stream.ts:43-44`）再映射三类发言与 `DEGRADED`；新增的 `reason` / `phase` / `fallbackText` 为公开字段。C-273 是新造的非法流式消息，不是跨玩家信息泄漏。旧有安全面未重查。

#### 5.4 PERFORMANCE —— **N/A**

窄复核未做新的 p95 测量；本轮是正确性与回归锁检查，`pnpm test:e2e` 的延迟主路径本来就超过 2 秒阈值，不能当 NFR-1 的 p95 证据。已知 p95 手工门禁不改。

#### 5.5 MAINTAINABILITY —— **NEEDS WORK**

新增测试与共享 helper 的可见性好，C-268 的编号修正合理。但 `withDeadline` 的注释「迟到结果被忽略」对 `onSpeechDelta` 不成立，说明定界（deadline）只管了 Promise 返回值，没管流式副作用；另外 AC-9 的实现仍停在 reducer 层，没有接回 `App` / `SpeechFeed` 的标记能力。补 App 级测试与回调失效守卫后再收敛。

### 6. 非阻塞建议

- `tests/server/orchestrator-streaming.test.ts` 的 30 秒硬超时只覆盖主决策路径；`prefetchVotes`、拒绝后重试、`driveWolfChat` 虽已改 `decisionBudgetMs` / `hardTimeoutMs`，没有各自的超时回归锁。
- `decide` 的「整轮总预算在重试间共享」目前只有 `deadlineAt` / `remainingMs` 的代码与总超时外层测试，没有一条「第一次可重试错误耗时接近预算 → 第二次只能拿剩余时间」的计时机测试；把每次尝试改回完整 `timeoutMs` 可能不会让当前单测变红。
- C-271 的新用例是 `committedMessages` 直接调用（合成事件）而非真实路由 + `Last-Event-ID` 的 HTTP 刷新；核心映射已锁，但建议补一条端到端刷新用例。
- App 在 `warned` 时的文案固定说「系统用短句补位」；若第 3 次来自非发言相位（合法默认动作）文案会失真，可在后续 UI 变更中区分。

### 7. 探针与恢复

| 探针 | 改动 | 定向结果 |
|---|---|---|
| M-R13-1 | `orchestrator.ts` 的 `onSpeechDelta` 接线置为 false | `orchestrator-streaming.test.ts` **1 failed / 3 passed**（`[thinking, done]`） |
| M-R13-2 | 删 `orchestrator.ts` 的 `deps.output.thinking?.(...)` | 同文件 **1 failed / 3 passed**（`[delta, delta, done]`） |
| M-R13-3 | 禁用 `speechPhase && failedDecision` 的短句分支 | 同文件 **2 failed / 2 passed** |
| M-R13-4 | 禁用主路径 `deps.output.degraded` 调用 | 同文件 **3 failed / 1 passed** |
| M-R13-5 | `decisionBudgetMs` 退回 `phaseBudgetMs` | 同文件超时用例 **1 failed / 3 passed**（4s 测试限制内超时） |
| M-R13-6 | `RETRYABLE` 加回 `TIMEOUT` | `tests/server/llm/client.test.ts` **2 failed / 23 passed** |
| M-R13-7 | `committedMessages` 改回只认 `SPEECH` | `tests/server/stream.test.ts` **1 failed / 18 passed** |
| M-R13-8 | `markUnstable` 恒 no-op | `tests/client/use-stream.test.ts` **2 failed / 11 passed** |

另跑三条不改源码的临时定向探针（文件均已删除）：

- P-R13-UI：App 级单次 `degraded` 无「降级 / 模型降级」可见文字，第 3 次才出现「模型已连续 3 次…」→ C-269。
- P-R13-LATE 首次：超时后迟到回调向总线发出 `delta id=38`（`record.events.length=37`）→ C-273。
- P-R13-LATE 详细：事件末尾 `SPEECH_SKIPPED:35 / SPEECH:36 / DEGRADED:37`，迟到消息 `{"type":"delta","id":38,"seat":3,"text":"迟到文字"}` → C-273。

所有变异前断言了目标字符串存在，探针后按 `/tmp/howl-rfc010-r13-backup/` 的原文件恢复；`sha256sum -c baseline.sha256` 五项均为 OK：`orchestrator.ts f145bc43…`、`client.ts ec9d6483…`、`stream-route.ts b257bfda…`、`use-stream.ts 06d8e583…`、`sse.ts 38d9c8dd…`。恢复后 `git status --porcelain` 为空；`pnpm test` 重跑 unit+client **124 / 1203** + meta **7 / 35** 全绿，`pnpm test:e2e` **21 passed**；没有 `git commit`。

### 8. 结论

- **Overall Risk Level: High**
- **Summary**：`a5f667e` 确实修好了规范同步、生产短句降级与 `degraded` 广播、30 秒上限 / `TIMEOUT` 不重试、新发言类型的 `committed` 映射和生产流式回归锁，C-268 / C-270 / C-271 / C-272 可以关闭。但 AC-9 的「可见提示」只实现到 reducer 状态，单次降级在 App 仍无任何可读标注（C-269 仍 Open）；此外 30 秒 deadline 只停止等待返回值，不使 `onSpeechDelta` 失效，超时后仍会发 `id=38` 的迟到 delta（新 C-273，违反 API-2 / RUL-22）。**不能恢复 `Reviewed`。**
- **Blocking Issues**：C-269（仍 Open，部分闭合，AC-9 单次降级无 App 可见提示）、C-273（新，30 秒后迟到流式 delta 仍入总线）。
- **Improvement Suggestions**：见 §6（总预算/重试、prefetch/重试/狼聊的超时锁、真实 HTTP 刷新、warned 文案）。
- **Suggested status**：**`Changes requested`**。
- **Open conflicts**：本轮没有新的权威冲突；Round 12 的 C-269 冲突裁决已登记在 `RFCS.md` §8.117，C-269 / C-273 的结果记录在 §8.118。旧已关闭项不重查。

## Round 14 -- 2026-12-17

> 窄复核：只逐条复核 Round 13 的 C-269（单次 `degraded` 可见提示）与 C-273（deadline 后迟到 delta / 重试重新拿预算）在 `b28474e` 上的修复是否闭合，以及该提交是否引入回归。评审时 HEAD `b28474e`，工作树 clean。C-268 / C-270 / C-271 / C-272 已关闭；C-85 ~ C-89 / C-96 ~ C-98 亦已关闭，本轮不重查。

### 1. STEP 0 · 门禁实跑

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → exit 0
$ pnpm build → exit 0
$ pnpm test → unit+client: 124 files / 1210 tests passed；meta: 7 files / 35 tests passed
$ pnpm test:e2e → 21 passed
$ pnpm exec vitest run --project unit --coverage → 104 files / 996 tests passed
  Statements 95.53% / Branches 88.55% / Functions 98.63% / Lines 96.56%
```

- `b28474e` 共改 8 个文件（+552 / −120）：`src/client/App.tsx`、`src/client/use-stream.ts`、`src/server/orchestrator.ts`、`src/server/ai/agent.ts`、两份测试、`RFCS.md`、RFC-010。`git status --porcelain` 为空；未执行 `git commit`。
- 环境记录（非回归）：首轮 `pnpm test` 的 unit 阶段 `tests/server/turn-gate.test.ts:78` 因 1ms 的 `Date.now()` 抖动失败（`expected 1 to be less than or equal to 0`），meta 的 coverage 子进程随之 exit 1、summary 未生成；单独重跑该文件 **7/7 passed**，重跑 `--project meta` **7 files / 35 tests** 全绿，单跑 `--project unit --coverage` **104 files / 996 tests** 全绿。`b28474e` 未触 `turn.ts` / `turn-gate.test.ts`，该计时断言是既有环境抖动。

### 2. Round 13 的两条阻塞

#### C-269 · 关闭

- App 侧把 committed 的 `DEGRADED.fallbackText` 回指同席位、同文的最近一条 `isSpeechEvent`（`App.tsx:332-348`），给对应 `SpeechLine` 设 `degraded: true`（`:368`）；live 的 `stream.phase === 'degraded'` 也把 `stream.fallbackText` 作为带标注的发言行（`:377-393`）；当 live 短句与 committed `SPEECH` 同文时只给既有行补标注、不新增重复行（`:394-406`）。`SpeechFeed.tsx:134` 已把 `degraded === true` 渲染成「（模型降级）」。
- `use-stream.ts` 的 `StreamState.fallbackText` 由 `degraded` 消息带入（`:109,117`），在 `thinking` / `delta` / `done` 时清空（`:57,82,97`）；没有 `fallbackText` 的降级仍不生成 live 行。
- App 级回归锁：`tests/client/app.test.tsx:165-234` 两条 —— 单次 `degraded`（`consecutive: 1`）立即出现「模型降级」且不出现「连续 3 次」；刷新后视图里 committed `SPEECH:36 → DEGRADED:37` 仍给对应发言标「模型降级」。M-R14-4 同时去掉 committed 与 live 的 `degraded` 标记后该文件 **2 failed / 5 passed**，证明锁有牙。

AC-9 的「并显示可见提示」现在在第一次降级就有可读文字，不必等到 `warned`；C-269 闭合。

#### C-273 · 关闭

- `withDecisionDeadline`（`orchestrator.ts:660-674`）为每轮决策建一个 `AbortController`：`withDeadline` 在到点 / 成功 / 异常 / 非有限预算的结算处 abort（`:609-651`），`withDecisionDeadline` 的 `finally` 再兜一次（`:672`），并把同一个 `signal` 交给 decider。
- 四个决策调用点都改用该口径：主决策（`:948-971`）、引擎拒绝后的重试（`:1078-1091`，预算仍是 `decisionDeadlineAt` 的剩余）、`prefetchVotes`（`:551-565`）、狼聊（`:1635-1638`）。主决策的 `onSpeechDelta` 在闭包内先查 `if (signal.aborted) return;`（`:959`）才写总线，因此到点后 / 正常结算后的迟到 token 都不会再 `output.emit`。
- `createLlmAgent` 把外层 `signal` 监听成 `controller.abort()`（`agent.ts:258-262`），低层 `decide` 的 `signal` 与超时经 `AbortSignal.any([...])` 合流（`client.ts:156-159`）；每次 attempt 前（`agent.ts:275`）、`runDecide` 后（`:292`）与 catch 中（`:325`）都查 `controller.signal.aborted`，外层已取消时不再进入 `toAction` 被拒后的第二轮，也不会把迟到结果当成功。`finally` 移除监听（`:341`）。
- `tests/server/orchestrator-streaming.test.ts:310-508` 新增 5 条：超时后 signal 已 abort 且迟到 `onSpeechDelta` 不入总线（总线 id 仍都对应事件）；正常返回后同样失效；外层 abort → 低层 signal abort、调用结束；`toAction` 被拒且外层已中止不再发起第二轮；`runGame(hardTimeoutMs=30)` 经 `createLlmAgent` 中止生产低层 decide。定向该文件 **9 passed**。
- 反向探针：M-R14-1 禁用 `onSpeechDelta` 的 aborted 守卫 → **2 failed / 7 passed**；M-R14-2 去掉 `withDecisionDeadline` 的 abort（`withDeadline` 不传 controller、finally 不 abort）→ **3 failed / 6 passed**；M-R14-3 去掉 `createLlmAgent` 的外层 signal 监听 → **3 failed / 6 passed**。三项都会打红，回归锁有效。

### 3. 回归检查

- 全量 unit+client 124 files / 1210 tests、meta 7 files / 35 tests、e2e 21 passed，typecheck / lint / format:check / build 全 exit 0；`b28474e` 没有破坏 Round 12 已关闭的 4 项（无需重查）。
- `agent.ts` 的 restructure 保持了原语义：`loadLlmConfig` 仍在 attempt 循环外、失败仍返回 `{ action: undefined, degraded: true }`、两次被拒仍 `degraded: true`；新增的早退只在 `signal` 已 abort 时发生。
- `use-stream.ts` 的 `fallbackText` 只在 `degraded` 时非 null；`thinking` / `delta` / `done` 都清空，不会把上一轮的短句带进新发言。`App.tsx` 的 live / committed 去重逻辑原样保留（`matchesLive` → 已有 committed 就不新增行）。
- 窄扫描未在 `b28474e` 的 diff 中发现新的阻塞或越界改动。

### 4. 逐条 AC（只列 Round 13 相关）

| AC | Round 13 | Round 14 | 依据 |
|---|---|---|---|
| 5 | FAIL（新 C-273） | **PASS** | 结算后 `onSpeechDelta` 守卫 + abort；M-R14-1 / 2 打红；新测试断言见到的总线 id 都对应事件 |
| 9 | FAIL（仍 C-269） | **PASS** | 首次 `degraded` 即有「模型降级」行标；刷新后 committed `DEGRADED` 仍标注；App 级用例 + M-R14-4 |

### 5. 五个审查维度

#### 5.1 RFC ADHERENCE —— **PASS**

C-269 的单次降级可见提示与 C-273 的 deadline 失效 / 取消 / 不再重试均落地，并与 RFC-010 §2.3、AC-5 / AC-9 / AC-12 与 RUL-22 一致；AC-9 的证据表（§8.4）现在有对应的 App 级测试。

#### 5.2 RULES COMPLIANCE —— **PASS**

| 规则 | 结论 |
|---|---|
| `API-2` | **PASS**：`signal.aborted` 守卫 + abort 封住迟到 delta；探针 M-R14-1 / 2 打红 |
| `UI-5` | **PASS**：单次 `degraded` 在发言行显示「（模型降级）」，刷新后仍在 |
| `TEST-1` | **PASS**：新增的 7 条用例有反向锁（M-R14-1 ~ 4 均会打红） |
| `RUL-22` | **PASS**：到点后迟到结果不再生效（`withDecisionDeadline` abort） |
| `DOC-1` | **PASS**：RFC-010 §8.22 与 §8.4 AC-5 / AC-9 证据已同步；无新冲突 |
| `DATA-1` / `ARCH-1` | **PASS（未重查）**：本轮未改事件 seq / 引擎边界 |

#### 5.3 SECURITY —— **PASS（窄范围）**

本轮没有新增对外输入面或密钥路径。`signal` 是服务端内部对象；`fallbackText` 已是公开 `DEGRADED` payload。未发现新的信息暴露；旧安全面不重查。

#### 5.4 PERFORMANCE —— **N/A**

窄复核未重测 p95。`degradedSeqs` 的 backward scan 以棋盘事件量为界，实测未见阻塞级开销；NFR-1 的 p95 手工门禁仍按既有口径保留。

#### 5.5 MAINTAINABILITY —— **PASS（有非阻塞建议）**

代码路径清晰：deadline 与 abort 统一到 `withDecisionDeadline`，测试名称直接对应两条阻塞。非阻塞建议见下节。

### 6. 非阻塞建议

- `App.tsx:334-348` 的 `degradedSeqs` 用「同席位 + 同文」向前回指 `SPEECH`。若同一席位在不同轮恰好说了完全相同的短句，且新一轮的 committed 事件尚未随轮询到达，可能短暂把旧行标成「模型降级」；后续可让 `DEGRADED` 带上被替代发言的 seq（或在 payload 中用 seq 关联）来消除这一启发式。
- `withDeadline` 的 `ms <= 0` 分支在 `withDecisionDeadline` 先判 `ms <= 0` 之后已不可达；是可选的清理点，不影响行为。
- Round 13 留下的非阻塞项（prefetch / retry / 狼聊各自的超时锁、跨重试总预算的计时锁、真实 HTTP 刷新路径）本轮未重查，仍按 Round 13 记录为非阻塞。
- `tests/server/turn-gate.test.ts:78` 是既有 1ms 计时抖动，可考虑加容差；与 RFC-010 无关，本轮据实记录为环境记录。

### 7. 探针与恢复

| 探针 | 改动 | 定向结果 |
|---|---|---|
| M-R14-1 | `orchestrator.ts:959` 的 `if (signal.aborted) return;` 改成 `if (false) return;` | `orchestrator-streaming.test.ts` **2 failed / 7 passed** |
| M-R14-2 | `withDecisionDeadline` 的 `withDeadline(run(...), ms, controller)` 去掉 controller，`finally` 不再 `controller.abort()` | 同文件 **3 failed / 6 passed** |
| M-R14-3 | `agent.ts:261-262` 的外层 signal → controller 监听替换为空操作 | 同文件 **3 failed / 6 passed** |
| M-R14-4 | `App.tsx` 同时去掉 committed `degradedSeqs` 标注与 live `degraded` 标注 | `tests/client/app.test.tsx` **2 failed / 5 passed** |

探针前文件备份到 `/tmp/howl-rfc010-r14-backup/`（未用 `git checkout`），记录 `baseline.sha256`；每次探针后从备份恢复。恢复后 `sha256sum -c` 6 个文件全 `OK`：`orchestrator.ts 7243aaf9…`、`agent.ts 72539b06…`、`App.tsx 077ce134…`、`use-stream.ts 6b92f8ad…`、`app.test.tsx 89b4c528…`、`orchestrator-streaming.test.ts 2297a54a…`；`git status --porcelain` 为空；恢复后 `pnpm exec vitest run --project unit --coverage` 104 / 996 全绿。本轮未执行 `git commit`。

### 8. 结论

- **Overall Risk Level: Low**
- **Summary**：`b28474e` 把 C-269 的单次降级可见提示接到 App 发言行（live 与刷新后的 committed 都有「模型降级」），并把 C-273 的决策 deadline 变成真正的 abort：`onSpeechDelta` 在结算后失效，`createLlmAgent` 的在途请求被取消、不再重试。4 个反向探针都会打红，全量 typecheck / lint / format / build / 1210 unit+client / 35 meta / 21 e2e 全绿，未发现回归。**可以恢复 `Reviewed`。**
- **Blocking Issues**：无。
- **Improvement Suggestions**：见 §6（同文回指启发式、不可达的 `ms <= 0` 分支、Round 13 遗留非阻塞项、turn-gate 计时容差）。
- **Suggested status**：**`Reviewed`**。
- **Open conflicts**：本轮没有新的权威冲突（Round 12 的 C-269 裁决见 `RFCS.md` §8.117）；C-269 / C-273 的闭合记录在 §8.120。旧已关闭项不重查。

## Round 15 -- 2026-12-26

**Changes requested，风险 High。** 本轮完整评审 CR-032 C1、C2。生产流已能给六类系统短句标明来源，主路径保住了时限与私密信息。但尝试结束、超窗重连、非发言补位、并行取消和复盘仍有会误导玩家或漏告警的路径。阻塞项为 C-466 至 C-470，另有同一代发在观战入口丢失署名，合并记在 013 第六轮 C-471。

### 阻塞项与复现

**C-466 · 主动过麦后，上一段失败草稿仍在发言。** 违反 §2、AC-5/13、D68 和 UI-3/8。下文 RC-SDK 里，竞选发言先返回缺尾的 `{"speech":"测试废稿",`，解析失败，第二次合法返回 `{"action":"skip","reason":"主动过麦"}`。游戏内只有 #27 SHERIFF_SPEECH_SKIPPED 和 #28 AI_THOUGHT，实时流却停在 `thinking:27 → delta:27`。用已提交的最新投影重建发言，仍有 `[1000000,"测试废稿"]`。直接让 skip 带该文本、令不合法的 kill 带文本后映射重选 skip，两条路径同样失败。单独过麦无正文时没有发言条目。另一次非狼自曝被拒再重选发言，#27 实为 REJECTED，实时从 thinking #27 跳到 done #28，重选正文没有中间态。

`src/server/llm/request-response.ts:66–76` 早于完整校验发增量，`src/server/orchestrator.ts:705–722,1181–1182,1221–1227,1406–1425` 未给这几条尝试明确的结束与替换信号。`src/client/use-stream.ts:61–115`、`app-helpers.ts:184–217` 和 `App.tsx:223–230` 仍展示临时行。应为过麦、取消、拒绝、重选或自曝终止失效草稿，在原截止内按实际新事件继续推送，不能给过麦捏造发言终稿。以过麦后仍停留本阶段、重选期间、刷新和回放逐一约束草稿消失。

**C-467 · 字流撑满窗口后，客户端无法恢复实时订阅。** AC-5/12。RC-overflow 在同一竞选席送出 202 个单字增量后失败。可重建的提交记录为 `[27,done,system]`、`[28,degraded,speechSeq=27]`。实际 `GET /api/games/:id/stream` 不带 Last-Event-ID 连开两次、再带 0 和 26 各一次，四次 HTTP 200 都只有同一游标的 `SNAPSHOT_REQUIRED`。RC-UI 给 App 输入该帧，随后三次快照读取成功，实测 `opens=1, polls=3`，仍提示“实时连接出现波动，正在自动同步最新发言…”。快照能恢复已提交结果，后续流式增量与告警仍无保障。

`src/server/stream/bus.ts:53–59`、`routes/stream.ts:46–63` 把新订阅也按过期 0 处理。`src/client/api.ts:315–324`、`use-game-session.ts:145–156` 和 `use-stream.ts:52–55,140` 未用已验证快照的进度重新建立实时流，同号错误还可能被终稿去重挡住。区分新连接与过期游标，协商已授权快照的续传点，重开并验证这之后的一条真实增量和一次连续告警。覆盖同一轮大量增量、刷新、重复恢复与私密帧。

**C-468 · 上警超时第一次无提示，第三次被说成短句。** FR-35、D68、UI-5、AC-9/12。RC-signup 用种子 3、玩家 1、DAY_SHERIFF_SIGNUP，2、3、4 号分别超时。#16 确有 2 号 `run:false`，#17、19、21 公告带 `timeout`、上警阶段和连续次数 1、2、3，无短句。RC-UI 给 App 同一首个公开动作及公告，再依次送三帧，前两次只有普通上警状态，第三次显示“模型连续 3 次回复无效，系统用短句补位。”玩家既看不出第一席是系统处理，也被错误告知出现过发言。

`src/client/use-stream.ts:117–139` 未保留阶段和原因，`app-helpers.ts:154–166,184–190` 对缺短句的记录无对应说明，`components/StatusBar.tsx:63–65` 固定为短句。按原动作可见范围，从第一次起说明实际默认动作，未知的部分明确保留未知。连续提醒区分发言和其他操作，并用同文、无短句、混合私密事件和断线恢复验证。

**C-469 · 单纯取消被并行上警当作成功，打断有权者的连续告警。** §2.4、§2.6、AC-12/15 和 D69。对 `table('DAY_SHERIFF_SIGNUP',1)` 调 `runGame`，2、3、5 号返回 `{action:undefined,degraded:true}`，4 号返回 `{action:undefined,cancelled:true}`，其余成功。#20 生成 4 号不上警，决策 #15 该席记 `adopted`。#17、19、22 公告连续次数实为 `[1,2,1]`，预期 `[1,2,3]`。只取消 2 号也会出现 #16 和采纳。此为生产编排接入受控取消结果，未假定线上发生频率。

`src/server/orchestrator.ts:1014–1028,1053–1079` 走默认动作后遗漏单纯取消，`:910–925` 落为成功，`ai/decision-outcome.ts:214–240` 随之清零。参考主决策 `:1265–1283`，明确区分单纯取消、阶段到点的规则动作和真正采纳，保留其余已交决定，既不增记取消为降级，也不虚构模型成功。加并行取消夹在三次失败之间的断言，兼验重进与上限。

**C-470 · 复盘数据不能从降级定位原动作，缺证时仍断言原因。** AC-11/13、FR-56、UI-8、D68/D69。对 O 的 `phaseFixture` 逐个让首位决策失败，立即比较提交消息、投影和 `buildReplaySnapshot`。白天、放逐 PK、遗言、竞选、竞选 PK、归票的原序号和公告分别为 36/37、55/57、33/35、27/28、42/43、58/60。前两种输出均可核对系统来源和关联。快照里六条原话一律成 `{kind:"speech",seat,text}`，只列公告序号，无可信来源和原发言指针。#57 已进入 DAY_VOTE_RUNOFF，#60 已进入 DAY_VOTE。013 的 RC-date 中，首日 #60 遗言的 #63 公告又落在次夜狼聊。另在白天样本末尾加入只有 `{seat:5}` 的旧 DEGRADED，输出仍称“5 号操作降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐”。

`src/server/replay/snapshot.ts:34,46,55–57`、`evidence.ts:119–129`、`timeline.ts:355–369` 应分别保存公告本身与经过核实的原事件、日期和来源，区分实际动作、真实票型和未知。明确缺证，不向客户端下发服务端诊断。用同席同文、夹阶段、缺证、旧局和非发言动作断言可定位且不可误用。此项针对 010 明确要求的复盘数据，014 另行验收其完整界面。

### 范围和验收证据

索引 §2、§3 与抬头一致，010 为 Implemented，直接前置 006 已 Reviewed。Round 14 关闭当时 C-269、C-273 后 D68、D69 更新了验收。按 CR-032 全量审查，先查 §8.23、§8.24 的文件和偏差，再比对 `7f32a87..6a946ca`，追到 007 投影、011 编排、013 面板与真相、014 快照、026 提示、035 语音及 036/037 原话消费边界。本轮按现行 010 明确要求判断服务端和玩家实际能读到的结果。014 的详情布局、035 的交接设计、其他后继整份验收均不在本轮签字范围。§8.22 以前的同文回指和只标模型降级的旧判据由 D68/D69 取代。

下表简称 O 为 `tests/server/orchestrator-streaming.test.ts`，S 为 `tests/server/stream.test.ts`，U 为 `tests/client/use-stream.test.ts`，其余省略 tests 路径和后缀。

| AC | 本轮判断与退化会触发的断言 |
|---|---|
| 1 | **unverified**。U 的 thinking、firstDeltaAt 与 O:488 的顺序断言均通过。C-93、D-6 和 M-2 将真实取样独立列为人工验收。没有真实模型下单局连续至少 30 次的浏览器计时，不能判定可见进度 p95 ≤2 秒 |
| 2 | 通过常规路径。O:488 核对真实输出通道的两次 delta 和引擎终稿，`llm/client-output:44,52` 校验转义、stream:true 和正文增量，U 分步断言中间文本。O 与 App 的合成探针分别得到 50 个递增的中间态，终稿 50 字。重选的流式缺口见 C-466。 |
| 3 | **unverified**。与 AC-1 同一取样缺口，未证实完整发言 p95 ≤20 秒。计划中无头三局的口径缺少浏览器渲染时间，不能替代 NFR-1 的起止点 |
| 4 | 通过。U:11 和 galgame-stage:231 区分思考与说话。六个 RC-source 在进入决定前最后一帧均为 thinking |
| 5 | **失败。** C-466 的重选序号与 C-467 的超窗恢复。 S:338,370,397,460,608,881 验同序号重播、三类终稿、夹转场的前缀和后续独立公告，S:316 只验超窗错误帧 |
| 6 | 通过。S:178,189 每个字节切点和逐字节喂入，检查无替换字符，`llm/client-output:44` 验转义切段 |
| 7 | 通过截止与合法默认。O:520,598,672,703,834 约束 10 字、超时取消和迟到增量，`llm/commit-deadline:58,154,217` 以阶段和模型截止交叉验证，O:938 对照主动过麦。残留草稿另见 AC-13 |
| 8 | 通过重试与时限。`llm/request:75–141,193–304` 断言按错误分类重试、到点不再请求，`decision-outcome:77` 断言同次引擎重选和唯一落盘。SDK 样本核对恢复成功零降级 |
| 9 | **失败。** 非发言默认动作的首次提示见 C-468，署名遗漏另见 013 C-471。 `app:174,194,229` 仅约束有短句的首帧和第三次标记，O:873 和 S:881 固定两条记录的独立序号 |
| 10 | 通过已测的截止、并行补票和推进路径。额外的单纯取消缺陷见 C-469。 O:520 检查下一席与连续事件，`llm/commit-deadline-batch` 核对同批快席、408 与拖延，`decision-resume` 验重进不重复，追加脚本对局 10/10 正常终局 |
| 11 | **失败。** 六阶段和旧记录见 C-470。 O:1186 验快照不含草稿，`replay:85` 只断言 DEGRADED 自身序号。检查原发言序号、即使缺证也不推断的测试缺失 |
| 12 | **失败。** C-467、C-468、C-469。 O:634,1241、S:1151、U:165–291 核对 1、2、3、成功、1 和重复回放。服务端账本与配音调用分开，M6 |
| 13 | **失败。** C-466、C-470、013 C-471。 O:873,938,984,1054,1140,1195 核对六阶段代发、主动同文、过麦与失败后代发，`stream-source:17` 核对伪标记，`voice` 验系统和存疑不入播放队列。M3、M5 |
| 14 | 已测授权范围通过。RC-private 补查验和用药，truth-guard 与 spectator 验普通观战和授权边界。 S:1027,1087,1119 与 `stream-source:152` 核对狼队、非狼、混合计数与旧记录误标，M4 |
| 15 | **部分失败。** C-469 误记成功。 `decision-outcome:77,118,147,161,281` 验模型请求、拒绝重选、脱敏、幂等与未知分类，见前后对照 |

### 探针和故障前后对照

| 探针 | 注入与摘要，恢复为箭头左值 | 实跑退出 1 的行为断言 |
|---|---|---|
| M3 | `orchestrator.ts:1340` 把发言失败来源写成 speaker，`c6b05cc7fc5e → 80851b1ab714` | O `11 failed, 11 passed`，首见署名、六阶段、同文、重进等均打红 |
| M4 | `stream/committed.ts:25` 取消逐事件授权，`678b606637d1 → d6f25852fe04` | S 与 stream-source `4 failed, 26 passed`，非狼收到私密补发，旧局误标公开也被检出 |
| M5 | `client/voice.ts:26` 仅跳过 uncertain，`f13f3a0656ad → a1fe1b0aa4c2` | voice `3 failed, 4 passed`，三类同文代发进入待播 |
| M6 | `ai/decision-outcome.ts:237` 补发次数写死为 1，`ce9f222f2975 → b8264bb55e27` | O、S 与 stream-source `5 failed, 47 passed`，收到 `[1,1,1,1]`，预期 `[1,2,3,1]` |

M1、M2 为同轮 013 原阻塞回退，详见其 Round 6。010 上轮结论没有遗留阻塞，本轮对 CR-032 重新验收。以下带 RC 的临时用例均未写入原仓库。定向各组返回码指 Vitest，外层记录工具本身只负责校验和恢复。

**SDK 本地对照。** 另取临时根追加 `b` 的 B 树，`git worktree add --detach <B> 7f32a870a8f91ae33babe5a03300ce21523a9e79` 和 `pnpm install --frozen-lockfile` 均为 0，旧版 866 文件摘要 `e56922f27afdaed1`，独立 tempB。B、P 各临时把 O 替换为同一份 RC-SDK（`2297a54a9132 / 53668fe0afa1 → ea9d7e511669`）。用 `orchestrator-decision-table.table('DAY_SHERIFF_SPEECH', 1, {skipFirstSpeech:false})`，种子 3，2 号先发言。调用 `runGame → createLlmAgent → decide`，只替换 fetch 和时钟，每请求推进 7ms，超时样本单独推进 4000ms。每组从新局开始，听取 SseOutputChannel，交给 streamReducer 和 buildSpeechLines。两版均 `3 failed, 8 passed`，七组常规样本和无正文过麦对照通过，另三组详见 C-466。两版均已按原摘要还原。

| 样本 | 两版实际请求及模拟耗时 | 失败分类与最终结果 |
|---|---|---|
| 正常 | 1 次 7ms | 采纳 #27 |
| 首次 500 后恢复 | 2 次 14ms | SERVER_ERROR 后采纳 #27 |
| 两次空正文 | 2 次 14ms | EMPTY_CONTENT 两次，#27 补位、#28 公告 |
| 两次坏 JSON | 2 次 14ms | PARSE_ERROR 两次，同上 |
| 非狼自曝被拒后重选 | 2 次 14ms | 决策 #26 下 selection 1、2，拒绝 #27 后采纳 #28，无补位 |
| 两次 500 | 2 次 14ms | SERVER_ERROR 两次，#27 补位、#28 公告 |
| 截止 | 1 次 4000ms | TIMEOUT，未重试，#27 补位、#28 公告 |

七组分别只提交一次发言。两版各 12 次实际请求，三次采纳、四次最终降级。八次已知用量合计输入 160、输出 32、缓存 16，四次缺失。B 的首见来源和关联缺失，P 有三条 speaker、四条 system，四条公告均指到正确的原序号。没有把模拟毫秒数用于 p95。

**其他实跑。** O 的 RC-source 等组退出 1（9 失败、2 通过），正向通过 50 字和实际并行上警默认记录。S 新增 RC-private 退出 0（2 通过），种子 3，1 号非神职玩家，分别推进到查验与用药，注入一次失败。九席投影、补发及把故障旧标记改作 public 后，只有 7 号预言家和 3 号女巫各自可见本人的记录。1 号真实路由实时响应与断点补发均无对应帧。原有狼聊、普通观战和真相守卫按原套件核对。App 的 RC-UI 初跑上警场景误等身份按钮，未据此判定。改为等待实际对局状态，再移除会误中普通“不上警”按钮的宽松匹配，最终 `2 failed, 1 passed`，见 C-467、C-468，50 字逐个渲染通过。并行取消单独加测 `1 failed`，见 C-469。每组在 P 单文件追加后均恢复 O `53668fe0afa1`、S `a596b94bab6e` 或 App 测试 `6c18957726d8`。

### 待审输入和实跑

全新上下文，未参与实现。Windows 原仓库 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`， `codex/five-role-playtest-plan`，待审 `6a946ca208e9f3e9d21e4ab6e4435e801da727e7`。开工时 `git status --short --untracked-files=all` 空，无补丁。以下均为本轮亲自实跑，与同一版本的 013 Round 6 依 WORKFLOW §6 共用。PRD 定义为游戏与网页，检查真实引擎、投影、服务、桌面和移动视口。原生应用、持续渲染帧率、数据库查询和多用户压测不适用于本轮回合制单局改动。

临时根 `C:\Users\10713\AppData\Local\Temp\hr6a946ca_mrr08a`。从原仓库对根路径**追加**后缀 `v` 和 `p` 得到两个同级工作树 V、P，分别执行 `git worktree add --detach <目录> 6a946ca…` 和 `pnpm install --frozen-lockfile`，均退出 0，复用 281 个包。V 做干净全量，P 做定向、探针与还原后全量。三处均为同一 HEAD，受控 870 个文件，`git ls-files -s -z` SHA-256 前缀 `c38d3548eebf`，按 Git 顺序拼接路径与各文件 SHA-256 原始字节的摘要 `44166d51d83b3296`，锁文件 `69C467B75540`。Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1。TEMP/TMP 分指根下 tempV、tempP，依赖目录、输出、游戏各自独立，同机串行跑全量，不并发占用 Chrome 和端口。

- V 初跑 `pnpm verify` 退出 1。客户端 643 通过，单元 `1 failed | 1685 passed`。C-188（`tests/server/selfplay.test.ts:234`）5078ms，`Error: Test timed out in 5000ms.`。未调整时限，独占 `pnpm exec vitest run --project unit tests/server/selfplay.test.ts -t C-188 --reporter verbose` 退出 0，`1 passed | 18 skipped`，3288ms。第二次全量该测试已通过，构建通过，工程检查 `7 failed | 83 passed`，六条 `spawnSync py ENOENT`、一条 `ffmpeg failed: undefined`，退出 1。按 README 仅在验证进程配置 HOWL_PYTHON 为本机 Python 3.12.16，PATH 加入同套 FFmpeg/ffprobe 9.0.2。无付费请求。
- V `node scripts/verify-skills.mjs` 与 `node scripts/trace-check.mjs .` 均 0，`21 个固化技能与 lock 一致`、`0 failure(s), 15 warning(s)`。在新目录以 `HOWL_FAKE_AI=1` 运行 `pnpm selfplay --games=10 --seed=42 --out=<根>\games` 退出 0，`成 10 / 败 0`，逐个文件各一个 GAME_ENDED，前三局事件数 158、207、168，脚本对局不提供模型首字样本。
V 第三次 `pnpm verify` 和 P 恢复后的 `pnpm verify` 均退出 0。两次完整命令均未传过滤参数。第一轮出现过计时异常，按 SUBAGENT-REVIEW §3 未采用省略第二次全量的例外。

```text
V / P 两次共有的输出
All matched files use Prettier code style!
Test Files  63 passed (63)
     Tests  643 passed (643)
Test Files  155 passed (155)
     Tests  1686 passed (1686)
Statements   : 96.15% ( 1250/1300 )
Branches     : 89.95% ( 896/996 )
Functions    : 98.97% ( 289/292 )
Lines        : 97.08% ( 1131/1165 )
[meta] dist sha256 42ba96fbde1c373bb0c0c98c0ad784ccb5c1e8860e0656942b892585be5daae6
Test Files  12 passed (12)
     Tests  90 passed (90)

V
[meta] lint 退出码 0，用时 12536ms
[meta] format:check 退出码 0，用时 16503ms
[meta] typecheck 退出码 0，用时 32811ms
[meta] unit 退出码 0，用时 42836ms
[meta] build 退出码 0，用时 2130ms
[verify] pnpm test · 181.4s · 0
3 passed (6.7s)
[verify] pnpm exec playwright test -c playwright.perf.config.ts · 8.2s · 0
145 passed (3.8m)
[verify] pnpm test:e2e · 230.3s · 0

P
[meta] lint 退出码 0，用时 14489ms
[meta] format:check 退出码 0，用时 16880ms
[meta] typecheck 退出码 0，用时 30821ms
[meta] unit 退出码 0，用时 46331ms
[meta] build 退出码 0，用时 2301ms
[verify] pnpm test · 188.4s · 0
3 passed (6.8s)
[verify] pnpm exec playwright test -c playwright.perf.config.ts · 8.6s · 0
145 passed (3.9m)
[verify] pnpm test:e2e · 238.2s · 0
```

V、P 的完整检查均包含类型、ESLint、Prettier、构建前清空、产物扫描和服务启动检查。覆盖率行 1131/1165、分支 896/996，达到 TEST-2。Chrome 按 D67 测桌面和手机视口、语音与回退，其他浏览器未实测。首屏预算与模型生成延迟分别判断。追踪警告为 14 个跨 RFC 功能与已列明的 F45 未分配。

P 运行 `node node_modules/vitest/vitest.mjs run --project unit --project client <文件> --reporter verbose`，定向基线、六条变异逐项还原后和补充探针还原后均退出 0，`19 passed (19)`、`303 passed (303)`。文件为 `tests/server/{truth,orchestrator-streaming,stream,decision-outcome,stream-source,truth-guard,notepad-isolation,degrade,replay,llm/commit-deadline-batch,llm/commit-deadline,llm/request}.test.ts`，`tests/client/{event-panel,app,spectator,truth-gate}.test.tsx` 和 `tests/client/{voice,use-stream,speech-lines}.test.ts`。定向变异使用同一命令只传表内文件，没有 -t。补充行为探针仅对单个文件加 `-t '^RC-'`，其余跳过，不计入全量。每次读取当前文件字节另存，写后校验 SHA-256 改变且 `git diff --name-only` 唯一命中，执行后按备份恢复并校验摘要、版本与干净状态。表中摘要为 SHA-256 前 12 位。

P 的 `trace-check`、`verify-skills` 和同参数脚本对局（HOWL_DIAGNOSTICS=0，输出到根下 gamesP）也各退出 0。0 failure(s)、15 warning(s)，21 个技能，10/10 成功，每局一个 GAME_ENDED。两次 10 局的事件数均为 158、207、168、161、152、197、109、153、167、153。

**收尾。** 原件、V、P 的版本、索引、受控文件字节、工具与锁文件摘要再核一致。另有对照树 B（临时根追加 b，`7f32a870a8f91ae33babe5a03300ce21523a9e79`，866 文件，受控摘要 `e56922f27afdaed1`），也已校验还原。三树 `git status --porcelain --untracked-files=all` 都空。加 `--ignored -z` 核对产物清单后，V、P、B 清单摘要依次为 `1bfe5270113efd57`、`3d930adcbfac63a3`、`02fee8a78e9dd8f7`。除依赖外，V、P 各有覆盖率文件 1、dist 108、测试输出 81。V 另有本次十局诊断文件，逐一以脚本局 ID 核对，无额外文件。三次 `git worktree remove` 均为 0。Git 解除登记后，每树只剩 node_modules 下 354 个目录、675 个指向本树的目录联接、0 文件。逐树不跟随链接复查，连同已核对的临时根移入回收站，核实原位置、登记撤下与原仓库干净状态。

### 五维判断和未验证项

| 维度 | 判断 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-466 至 C-470。§8.24 中“排除取消”只在部分路径成立。补齐生产编排到订阅、渲染、快照的组合断言，保留同文与主动过麦正对照 |
| 规则 | FAIL | FR-35、UI-3/5/8 和 D68、D69 的具体冲突见上。未发现新增引擎依赖或擅自处理 RULES §6 未定规则。保留 ARCH-11 的显式拒绝与 AI-5 的结构化来源限制 |
| 安全 | PASS（已核范围） | M4、RC-private、stream-source、truth-guard 和产物扫描约束 SEC-1/2/5/6/7/8。未发现私密故障越权、原始模型响应进客户端报错或新增 HTML 注入点。按同一权限补超窗和取消用例 |
| 性能 | NEEDS WORK | 首屏冷启五次中位数门禁通过，C-467 存在无进展的重复同步。AC-1/3 仍 unverified，无授权的真实模型、云配音和用量不作结论。仅在授权后按 M-2 实测，禁止把替身、十局汇总或首屏耗时换算成 p95 |
| 可维护性 | NEEDS WORK | 生产编排和 O 已明显超过 STYLE-6 的 400 行，原有长文件继续集中多条边界。建议拆出提交结果、订阅恢复及表驱动用例，保持控制器逐次关闭、动作只生效一次 |

**计划缺口。** TEST-STRATEGY §010 的 AC-2/7/8 所指客户端测试已分散到 llm/client-output、request 和 commit-deadline 等文件。S 当前集中于狼聊，查验和用药用本轮额外探针才核实，建议把这两组、超窗后再订阅和并行取消固化。AC-11 所列的未知动作及原因、AC-13 过麦残稿、AC-15 尝试到结果的跨路径对照均需补回归。

**非阻塞建议。** 六个 RC-source 单独调用 `src/server/voice/request.ts:42–83` 的 `voiceSynthesisRequest(record,state,origin.seq,'test-voice')` 均得到 ok。客户端自动队列能挡住系统记录，M5 已验证。建议 035 同步在服务端按可信来源拒绝这类合成请求。本次没有真的请求云端或听到播报。AC-14 的合成故障经逐席投影、消息和路由核对，未把每一新故障逐一放进真机浏览器重演。权威与范围见 RFCS §8.215，FEATURES 当前无状态列。

## Round 16 -- 2026-12-27

**Changes requested · High。** 第十五轮的 C-466 至 C-470 已双向复核关闭，关联的 C-471、C-472 详见 013。完整检查通过，补充组合实跑仍发现失败草稿残留、快照期间漏警告和原因误报或透传，阻塞 C-473 至 C-477。真实模型的两项延迟未验证。

### 范围与判据

索引 §2、§3 与抬头一致，010 直接前置 006 已 Reviewed。按 §8.25、上轮 C-466–470 及关联 C-471，核查 FR-9/21/35/46/48/56、NFR-1/9/10/16、F18/19、D68/69、AI-3/4/5/7、SEC-5、UI-3/5/8、API-2。沿用 §8.201 与 §8.215 的裁决。对照 007 的来源与权限，追到 011 通道、013 观战、014 快照、026 提示和 035 语音。过麦、取消、拒绝和重选分开核对。

### 阻塞与最小复现

**C-473 · 映射拒绝后，下一份发言仍拼着废稿。** 违反 §2.1、AC-2/13、NFR-9、UI-3/8。取 `tests/server/orchestrator-decision-table.ts` 的 `table('DAY_SHERIFF_SPEECH',1,{skipFirstSpeech:false})`，种子 3，2 号先发言。按 batch-cancel 现有的 mappingSkip 路径接 `createLlmAgent → decide`，仅替换 fetch 为本地 SSE。首轮 JSON 的 action 为 kill，speech 为“测试废稿”，reason 为“无效”。第二轮改为 speak，“新的立场”，“测试”。订阅 `SseOutputChannel`，把每帧交给 `streamReducer`，每个 delta 后读 text。RC-SDK-mapSpeak 得到 `["测试废稿","测试废稿新的立场"]`，末次期望只有“新的立场”。等 #27 终稿后才恢复，#28 为 AI_THOUGHT，未发现重复落盘。

`src/server/llm/request-response.ts:66–76` 在完整校验前送出正文。`src/server/ai/agent.ts:287–325,367` 遇动作映射错误会重选，编排只在 `src/server/orchestrator.ts:1201` 建过一次流。两份增量共用 #27，`src/client/use-stream.ts:140–155` 当成同一段拼接。建议对同序号内的每次替换显式清空上次尝试，测试实时与断点重放时的中间态，保持引擎拒绝后按实际新序号发终稿。此项与 C-466 的过麦后检查分开。

**C-474 · 单席决定取消后旧稿滞留，拒绝后取消也会丢失取消结果。** 同局用受控 decide，调用 `onSpeechDelta('取消旧稿')` 后只交 `{action:undefined,cancelled:true}`。RC-SDK-cancel 实测 `status=cancelled, events=[], lines=["取消旧稿"]`。最新投影仍是版本 26，草稿 #27，`reconcileStreamWithVersion` 后 `buildSpeechLines` 依然显示它。单席 `src/server/orchestrator.ts:1276–1303` 记账后退出循环，`src/server/game-loop.ts:71–96` 结束本次推进，`src/client/use-stream.ts:195–205` 等不到跨过 #27 的提交。AC-13、§2.1 要求失效草稿消失。建议单独通知取消并使补发也跳过已失效草稿，不能给取消伪造终稿。覆盖决定取消后游标不动和仍有后续提交两种情况。

相邻的 RC-SDK-rejectCancel 先让非狼自曝被拒，第二次只返回取消。结果 `#27 REJECTED → #28 SHERIFF_SPEECH → #29 DEGRADED`，账记 degraded、retry-fallback。`orchestrator.ts:760–795` 仅并行报名或退水分支保留重选取消。首个非法动作有依据，应把它、取消和实际规则动作分别记清，不把重选取消抹掉或另计一次故障（§2.4、§2.6、AC-15）。该观察不能推断线上取消频率，也不据此要求取消已经生效的规则动作。另测 fetch 单抛 AbortError、上层 signal 未取消，只有 ABORTED 一次，仍按 model-error 处理。它与明确 `cancelled:true` 条件不同，不以该例的状态断言单独阻塞。

**C-475 · 第三次降级在补快照期间发生，连续提醒消失。** 违反 FR-35、§2.4、AC-5/12，关联 026 AC-6。在 `tests/server/stream.test.ts` 用 `daySpeechProduction(15,2)`，2 号过麦。用同一 registry、bus 和 session 推进，首席送出 202 个“甲”再代发，下一席也代发。向流端点带 Last-Event-ID 0 得到 `SNAPSHOT_REQUIRED,resumeAfter=40`。在读取快照前第三席代发。GET 当前局得 version 42，以 `?after=42&version=42&snapshot=1` 重开，等订阅就绪后让第四席成功发“新”“的”。逐帧用生产 reducer，再比新开局面时的已提交消息。RC-recover-during 实得 `resumed=[thinking:43,delta:43,delta:43,done:43], cold=[1,2,3], warned=false`。移到发错误帧前第三次失败时，错误帧带 warned=true。移到重开后失败时，实时 #42 携带 3。两组都正常告警。

`src/server/routes/stream.ts:134–145,167–181` 错误帧只核实当时的提醒，恢复跳过 ≤ 快照版本的已提交记录。`src/server/routes/games.ts:154–169` 快照缺相应授权状态，`src/client/stream-recovery.ts:121–140,247–265`、`use-stream.ts:213–248` 无从补回。建议从同一份已授权快照交接该标志，按局幂等，覆盖上述三种时序及混合私密事件。不要依据公开事件自行还原隐藏计数。

**C-476 · 输出异常和未知原因被统一说成服务不可用。** 违反 D69、UI-5、AC-9/11/15 和 026 §2、AC-6。沿用 C-473 的首席，两次 HTTP 200 内容均为空、均为缺尾的 `{"speech":"测试废稿",`，或只抛一次普通 Error。经实际分类，分别为 `EMPTY_CONTENT ×2`、`PARSE_ERROR ×2`、`UNKNOWN ×1`。每组仅出现 #27 系统代发和 #28 DEGRADED，三组 reason 全为 model-error，`fallbackNotices` 都说“2 号 · 服务暂时不可用 · 系统代发”，`buildReplaySnapshot` 详情同样错误。对照 HTTP 408 只请求一次，正确显示“等待超时”。HTTP 500 后成功则无降级。

`src/server/ai/agent.ts:369–394` 丢失除 TIMEOUT 之外的错误分类，`src/server/orchestrator.ts:1075–1080,1436–1440` 给出泛化原因，`src/shared/degradation.ts:22–32` 已有对应白话。建议将最终结果能证实的有限分类传到公告，分别写“没有收到内容”“回复格式不对”“原因未知”，不能将某次重试的原因替代最终结果。新增从模型替身到提示和回放的断言，涵盖映射拒绝后服务失败、并行决定和旧记录。

**C-477 · 旧记录中的未知技术原因进入了普通对局响应。** 违反 §2.6、AC-15、D69 和 026 §2。RC-old-reason 在 `tests/server/stream.test.ts` 用 setup 和 `registry.appendEvents` 加一条公开的上警 DEGRADED，座 3，reason 只写合成哨兵 `RAW_STACK_INTERNAL_R16`。按原会话分别读 GET 当前局和无游标流，检查状态码和响应是否含哨兵。结果 `[[200,true],[200,true]]`，期望两个 false。仅验证旧数据读边界，未发现当局正常路径写入真实敏感值，也未证实页面会显示该哨兵。

`src/shared/schemas.ts:201` 允许旧字符串，`src/server/project/index.ts:101–129` 授权后原样投影，`src/server/stream/committed.ts:85–102` 也直接带出。建议在离开服务端前统一按原因白名单收窄，旧值落到 unknown，保留正常原因，覆盖投影、实时、补发和快照。UI 已做的兜底不能保护原始响应。

### 上轮阻塞的双向复核

| 项目 | 重演与结果 | 反向证据 |
|---|---|---|
| C-466 关闭原路径 | A 组直接 skip 带文本、解析失败后 skip、映射拒绝后 skip，均为 #27 SHERIFF_SPEECH_SKIPPED、#28 AI_THOUGHT，最新版本核对后 `lines=[]`。无正文过麦仍无发言。batch-cancel:166–199 非狼自曝被引擎拒绝后 #27 REJECTED，#28 依次思考、竞、选、定稿，截止相同。映射层继续发言及单独取消另见 C-473、474 | M01、02 恢复前出现原来的丢增量和残稿 |
| C-467 关闭原路径 | 同场警上发言首人先送 202 个单字再失败，G 组两次无游标均 HTTP 200，`done 27 system / degraded 28 speechSeq 27`，带 0 和 26 各得 error 指向 28。D 组白天复验 #37/38。stream-recovery:105、463 实跑 App 收到错误帧后取快照、重开、清除横幅和展示下一句，D 的 after 还收到了第三次故障和“新”“的”。另一个时序见 C-475 | M03、04 分别复现冷连退回错误帧、App 只开一次 |
| C-468 关闭 | A 组种子 3 玩家 1 上警，2、3、4 超时。#16 不上警，#17、19、21 计数 [1,2,3]。首条“2 号 · 等待超时 · 系统按规则不上警”。app:229–255 验逐帧、重复第三条及服务恢复。Chrome 见下 | M05、06 分别打红首次动作和连续提示 |
| C-469 关闭 | H 组同局改 2、3、5 失败，4 号只取消。#20 规则不上警，报告为 cancelled，#17、19、22 实得 [1,2,3]。A 组超时组合相同。batch-cancel:56 继续成功后再失败回到 1，另验退水、被拒重选后取消 | M07 复现中间归零 |
| C-470 关闭 | B 组六种真实相位各首席代发。白天、放逐 PK、遗言、竞选、竞选 PK、归票的原事件/公告分别为 36/37、55/57、33/35、27/28、42/43、58/60。原条 speechSource=system，没有本人 evidence，反向 degradedSeq 与公告的 speechSeq 互指，日期阶段相同。旧局追加只含 seat=5 的记录得到“动作未知”“原因未知”。C 组 #60 遗言和 #63 公告复盘均归首日 | M08、09、15 分别丢关联、误断动作、丢来源 |

**Chrome 实测。** P 恢复后 `pnpm build`、`node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` 各退出 0，`built in 186ms`、`21 个固化技能与 lock 一致`、`0 failure(s), 15 warning(s)`。用 `node -` 启动 Playwright 本机无头 Chrome，拦截全部请求，仅提供本地 dist/client 和合成的上警 GET、SSE。分别送首个、连续三个超时，对 360×320、360×640、568×320、1440×900 依次以 Enter 展开，聚焦列表按 End，再按 Esc。8 组输出全部为 `summaryHit=true, listHit=true, inside=true, widthOK=true`，指摘要与列表中心点能命中、列表在视口内、文档未横溢。Esc 收起且焦点回摘要。首次 1 行 0 警告，第三次 3 行 1 警告，360×320 下列表可见 120px、内容 209px。退出 0。未用该替身代替真实路由实测。

### 逐条验收与测试计划

以下简称 O 为 `tests/server/orchestrator-streaming.test.ts`，S 为 `tests/server/stream.test.ts`，U 为 `tests/client/use-stream.test.ts`。表中各行核对本轮运行的断言，AC-1、3 单列人工指标。

| AC | 结论及可检出退化的证据 |
|---|---|
| 1 | **unverified**。U 的 thinking 和首字时间，O:488 先思考再增量均通过。M-2 需要同一局连续至少 30 次真实模型发言，从浏览器首个 SSE 事件到进度渲染的 p95 ≤2 秒。离线对局没有此样本 |
| 2 | 部分失败，C-473、474。O:488 与 llm/client-output 断言两段正文、转义和引擎终稿。额外 RC-50 经 runGame、SSE、reducer、buildSpeechLines 验证 50 字文本的中间态。M01 |
| 3 | **unverified**。同 AC-1，缺少真实浏览器发言完成 p95 ≤20 秒，脚本请求与仿真毫秒数不能代替 |
| 4 | 通过。U 的 thinking 与 speaking，galgame-stage 的舞台中间态，O 六阶段的推送顺序。重选新段的进度见 M01 |
| 5 | 部分失败，C-475。S:338、370、460、608、881、1264–1578 核对断点所在段、三类终稿、夹转场的降级关联、跳过与超窗。stream-recovery 核对旧连接失效、快照、版本交接、有限重试、晚到响应及换局。M02–04 |
| 6 | 通过。S:178、189 在所有切点及逐字节输入中文，不能出现替换字符。llm/client-output 覆盖转义 |
| 7 | 通过截止与过麦。O:520、598、672、703、938 和 llm/commit-deadline 对照阶段与模型截止、迟到增量失效、唯一 ≤10 字短句与真人跳过 |
| 8 | 通过次数与截止。llm/request 区分可恢复错误与 TIMEOUT，decision-outcome 验引擎重选共用原窗口。batch-cancel 核对两次截止相等、采纳一次。RC-SDK 补充回包异常 |
| 9 | 部分失败，C-476、477。app:174、229、257 与 RC-signup 检查单次标注和上警默认动作，S:881 与 O:873 锁定两个序号。M05、06 |
| 10 | 已测的降级后推进通过，单纯取消另见 C-474。O:520 约束下一席与事件连续，llm/commit-deadline-batch、decision-resume 核对并行投票保留已交、逾时结算和重入不重复。10 局脚本对局均终局 |
| 11 | 部分失败，C-476、477。replay-sources:101、159、263、299、392 和 replay-chronology 覆盖六阶段原序号、旧记录动作及原因未知、合法默认票、真实票型、冲突与反序列化。M08、09、15 |
| 12 | 部分失败，C-475。O:634、1241 与 S:1151 核对 1、2、3、成功、1，重复播放不增记，第四次继续请求。batch-cancel 对照真实采纳和取消，voice-pack-route 语音失败单独处理。M07 |
| 13 | 部分失败，C-473、474。O:984、1054、1140、1195 对照六阶段、同文、转场与最终代发，stream-source、speech-lines、voice 与 voice-pack-route 验真实原话、伪标、过麦及禁止代发播报。013 的 M10–14、17 复核面板、真相与直调语音 |
| 14 | 已测的私密权限通过，公开旧值另见 C-477。S:1027、1087、1119、1579 的狼聊授权、旧误标与超窗，stream-source 的混合计数，truth-guard 和 spectator 的观战许可，RC-secret 另查药与验。M16 |
| 15 | 部分失败，C-476、477。decision-outcome 检查按决策归并重选、仅记安全元数据、缺证标记与重复落盘，batch-cancel 锁定取消状态及实际规则动作。两版 SDK 对照见同轮补充行为检查 |

TEST-STRATEGY §010 的请求与输出断言分布在 `llm/client.test.ts`、`llm/client-output.test.ts` 和 `llm/request.test.ts`。查验、用药的 SSE 逐席对照和 50 字全链路建议固定为回归。历史 C-93 与 §8.215 沿用人工验收约定，首字与完整发言实际 p95 仍未测。

### 本轮输入与独立实跑

本次独立上下文未参与实现。原库 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl` 的 `codex/five-role-playtest-plan`，HEAD `2edcbae15c4509e7759a62b66d99c86fd120d201`，开始时 `git status --short --untracked-files=all` 空。三项均为 Implemented。对照 §8.25、§8.12 和 026 §4 的文件清单，核对 `git diff 6a946ca208e9f3e9d21e4ab6e4435e801da727e7 HEAD` 全部 55 个文件（+5178，−350）。010、013 承接上轮完整检查，扩大到共用决策、流、投影、回放、移动界面和语音。026 按 CR-032 完整评审。未对 014、023、035–037 的整份后继交付签字。

按 WORKFLOW §6，以下同轮、同版命令与输出供 010 Round 16、013 Round 7、026 Round 6 共用。临时根为 `C:\Users\10713\AppData\Local\Temp\hr-2edcbae-740c`。名称分别追加 `-a` 和 `-p` 是全量树 A 和探针树 P，追加 `-o` 的 O₀ 只作上轮 SDK 对照。原库执行 `git worktree add --detach <目录> <提交>`，A、P 用待审提交，O₀ 用上轮 6a946ca，均退出 0。各自 `pnpm install --frozen-lockfile --offline` 退出 0。Node 22.24.0，pnpm 10.33.0，Vitest 5.1.0，Playwright 1.65.1。锁 SHA-256 前缀 69c467b75540。原库、A、P 的 877 个受控文件按 Git 顺序拼接路径与各文件 SHA-256 后再摘要，结果均为 c88f359ab2606444，`git ls-files --stage -z` 摘要 aa05fa4d6cfdd526。无补丁。每树独立 node_modules、构建、日志和测试缓存，TEMP/TMP 分指根下 tmpa、tmpp、tmpo。全量及探针顺序运行，浏览器或固定端口无并发使用。未加载本地凭据，未请求付费服务。

- A 的 `pnpm exec vitest run tests/server/stream.test.ts tests/server/orchestrator-streaming.test.ts tests/server/batch-cancel.test.ts tests/server/replay-sources.test.ts tests/server/replay.test.ts tests/server/truth.test.ts tests/server/voice-pack-route.test.ts tests/server/llm/prompts.test.ts tests/client/event-panel.test.tsx tests/client/stream-recovery.test.tsx tests/client/use-stream.test.ts tests/client/app.test.tsx tests/client/replay-i18n.test.tsx tests/client/spectator.test.tsx tests/client/expired-day-vote.test.tsx tests/client/playtest-ui.test.tsx` 退出 0，`16 passed (16)`、`261 passed (261)`。
- 初次 `pnpm verify` 退出 1。客户端 664、单元 1734 通过，工程 `7 failed | 83 passed (90)`。仅离线导入器环境有误，六条 `spawnSync py ENOENT`，一条 `ffmpeg failed: undefined`。按 README 只为当前进程指定 HOWL_PYTHON 为本机 Python 3.12.16，并将配套 FFmpeg/ffprobe 9.0.2 加到 PATH。A、P 后续使用相同环境。
- A 以 `HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42 --out=<根>\self` 退出 0，`跑完 10 局：成 10 / 败 0`。逐个检查 game-42 到 game-51，各含一次 GAME_ENDED，前三局分别 158、207、168 条事件。
- A 修正环境后重跑无过滤 `pnpm verify` 退出 0。实际覆盖客户端、含覆盖率的单元与集成、meta 中的类型、静态、格式、全新生产构建、扫描与健康检查，以及同产物摘要的独占首屏和另建的 Chrome 脚本局。覆盖率取当次完整验证输出。

```text
 Test Files  64 passed (64)
      Tests  664 passed (664)
[meta] lint 退出码 0，用时 13986ms
[meta] format:check 退出码 0，用时 17842ms
All matched files use Prettier code style!
[meta] typecheck 退出码 0，用时 33402ms
[meta] unit 退出码 0，用时 48330ms
 Test Files  157 passed (157)
      Tests  1734 passed (1734)
All files        |   96.15 |    89.95 |   98.97 |   97.08 |
 engine          |   96.55 |    89.71 |     100 |   96.88 |
[meta] build 退出码 0，用时 2863ms
[meta] dist sha256 b551bd30b3266b891a611162275b280010d673f38d22092bbbb08bb086aad1f4
 Test Files  12 passed (12)
      Tests  90 passed (90)
[verify] pnpm test · 197.1s · 0
  3 passed (8.4s)
[verify] pnpm exec playwright test -c playwright.perf.config.ts · 10.1s · 0
Running 145 tests using 2 workers, shuffle seed 42
  145 passed (4.1m)
[verify] pnpm test:e2e · 247.4s · 0
```

**文档校准建议。** 三份实现备注所列的 96.55 / 89.71 / 100 / 96.88 对应 engine 单行。按 vitest.config.ts 和 coverage-summary.json，TEST-2 包括子目录，26 个文件合计行 1131/1165、分支 896/996，报告值 97.08% 和 89.95%，均达标。建议下次用 All files 行。

PRD 的产品类型为 game + web app，核查引擎回合、服务、投影、可访问性、浏览器与布局。N/A 包括主机或商店认证、持续渲染帧预算、手柄、存档格式、账号、多人资源授权、SEO、离线同步与关系库迁移。产品是单人匿名会话的浏览器回合游戏。本轮不涉及新增依赖。未验证真实付费模型、云端配音听感、物理手机和其他浏览器。Chrome 视口按 D67 验证。

### 补充行为检查与恢复

P 暂时追加独立测试，用 `node node_modules/vitest/vitest.mjs run --reporter verbose <单个文件> -t '^RC-'`。首次使用默认报告器，同一 A–F 组复跑详细报告器留存成功对照，结果一致。未命中的测试由前述无过滤组和全量覆盖。每组独立复原并核对原字节。以下文件均在 `tests/server/` 下。

| 组 | 文件、原 SHA-256 前缀 → 注入前缀 | 关键输出与退出 |
|---|---|---|
| A | batch-cancel.test.ts a1bd3d9935b4 → 721f92b4f254 | 7 failed / 8 passed，1。mapSpeak、empty、bad、unknown、cancel、rejectCancel、abort 实测与相应假设的区别见 C-473/474/476 |
| B | orchestrator-streaming.test.ts 53668fe0afa1 → 78e472e306f8 | 7 passed，0。六种代发与 50 字。输出 `50 1 50 done 50` |
| C | truth.test.ts fa855b1bc51d → 92f7a31ab713 | 1 failed / 1 passed，1。原遗言日期正确，最后一张弃权票 `expected 2 to deeply equal 1`，见 013 C-478 |
| D | stream.test.ts 2631394243f9 → 5d9300dba2b0 | 1 failed / 3 passed，1。超窗初始读取、前后两次时序正常，中途 `expected false to be true` |
| F | stream.test.ts 2631394243f9 → ae9cb84b2aff | 1 failed / 2 passed，1。旧原因原样返回。种子 3，1 号玩家，查验与用药各注入一次失败。九席逐个比投影及已提交帧，故障旧标改 public 再比。仅 7 号预言家、3 号女巫各见本人记录。1 号实时及断点恢复均为 0 |
| G | stream.test.ts 2631394243f9 → 179d3d126812 | 1 passed，0。重演 #27 警上 202 字超窗 |
| H | batch-cancel.test.ts a1bd3d9935b4 → 09b3a0ef5d75 | 2 passed，0。上警再以 degraded 代替 timedOut，夹取消与否均核对连续数 |

**两版决策对照。** O₀ 为 870 个文件，文件摘要前缀 1fb8bc62ecab6254，索引 c38d3548eebf2815。O₀ 与 P 临时将 `tests/server/decision-outcome.test.ts` 变为同一份 RC-SDK（7e720591fb77 → 310016b13559 → 7e720591fb77）。同上命令和过滤，默认与 verbose 各跑一次，均退出 0，`10 passed (10)`。此组只断言实际生效一次、代发至多一次，并比较分类和量值，不代表玩家可见原因正确。O₀ 修改前后单跑原文件无过滤均 7 绿，P 在 15 文件组内 3 次通过。

按 C-473 接口依次新开十个样本。只在 fetch 用本地回包并设每次虚拟经过 7ms。逐行核对两版的十份脱敏摘要完全相同。映射被拒再成功、空、截断、未知、单抛 AbortError、截断后成功、408、正常、两次 500、500 后成功，各请求 2、2、2、1、1、2、1、1、2、2 次。两版均共 16 次，正常解析 5 次、空 2 次、解析失败 3 次、未知 1 次、ABORTED 1 次、TIMEOUT 1 次、SERVER_ERROR 3 次。实际采用 4 份，最终代发 6 份，其中 model-error 5、timeout 1。每局仅一条生效发言，另有一条 AI_THOUGHT 或 DEGRADED。用量有据的 10 次合计输入 160、输出 40，其他 6 次及缓存命中未知。累计替身计时 112ms，不能换算为真实网络延迟。

### 反向探针与恢复

P 在变异前、17 项恢复后、额外行为用例恢复后各执行一次下列命令，无名称过滤。每次均退出 0，`Test Files  15 passed (15)`、`Tests  230 passed (230)`。表中所有目标测试均包含在这三次执行中。

```text
node node_modules/vitest/vitest.mjs run tests/server/batch-cancel.test.ts tests/client/use-stream.test.ts tests/server/stream.test.ts tests/client/stream-recovery.test.tsx tests/client/app.test.tsx tests/server/replay-sources.test.ts tests/client/event-panel.test.tsx tests/server/truth.test.ts tests/server/voice-pack-route.test.ts tests/server/stream-source.test.ts tests/client/spectator.test.tsx tests/server/orchestrator-streaming.test.ts tests/server/decision-outcome.test.ts tests/client/replay-i18n.test.tsx tests/client/speech-lines.test.ts
```

每次只改表中一处，要求替换命中恰好一次，重读字节核对，再运行 `node node_modules/vitest/vitest.mjs run <表中单个测试文件>`，无过滤。每次均退出 1，实际失败与目标相符，分数为该次失败数 / 用例数。SHA-256 前 12 位按原件 → 注入列出。每次在 finally 中先确认仍是注入内容，再按原字节恢复，逐项复核左侧摘要和完整字节相等。表中 M10–14、17 同时用于 013，M05–09、15 同时用于 026。

| 探针 | 注入点与预期退化 | 摘要 | 目标断言位置 | 实际 |
|---|---|---|---|---|
| M01 | `src/server/orchestrator.ts` 撤掉引擎重选的新发言段 | 4444e1d375bb → 609699079085 | `tests/server/batch-cancel.test.ts:193` | 1/10，#28 仅剩 done |
| M02 | `src/client/use-stream.ts` 保留过期草稿 | 2dac50478cae → a7e7c29bc73c | `tests/client/use-stream.test.ts:341` | 2/22，应 idle 仍 speaking |
| M03 | `src/server/routes/stream.ts` 让超窗新连接再次要求快照 | 5f4ae887118f → 7409dc2d84f3 | `tests/server/stream.test.ts:1501` | 1/32，收到 SNAPSHOT_REQUIRED |
| M04 | `src/client/stream-recovery.ts` 停掉快照后重连 | 36e1db3abd66 → 3f4449317b86 | `tests/client/stream-recovery.test.tsx:151` | 5/7，连接 1 次，期望 2 |
| M05 | `src/client/degradation.ts` 把不上警写成短句 | 2a72d7db7c36 → 50619229d68d | `tests/client/app.test.tsx:248` | 1/19，首帧不含不上警 |
| M06 | `src/client/components/StatusBar.tsx` 恢复旧连续短句警告 | d90b610ba635 → 3162c7a57a80 | `tests/client/app.test.tsx:249、325` | 2/19，非发言出现短句 |
| M07 | `src/server/orchestrator.ts` 并行取消视为采纳 | 4444e1d375bb → 8ee59b827d1e | `tests/server/batch-cancel.test.ts:56` | 5/10，连续数 [1,2,1,1]，应 [1,2,3,1] |
| M08 | `src/server/replay/fallback.ts` 不记原发言序号 | fe560a8eb43d → d909547518da | `tests/server/replay-sources.test.ts:132` | 7/20，缺 speechSeq |
| M09 | `src/server/replay/fallback.ts` 旧缺证记录写成普通操作 | fe560a8eb43d → bac0bb9e3ae9 | `tests/server/replay-sources.test.ts:263 起` | 1/20，应为动作未知 |
| M10 | `src/client/components/EventPanel.tsx` 遗言直接写本人署名 | 3219da95d53a → 92fdce99686a | `tests/client/event-panel.test.tsx:904、965` | 2/24，代发或存疑错署 |
| M11 | `src/server/view/truth.ts` 竞选代发也写入本人动作 | d81abd1ee10a → fbe7e3e65d7d | `tests/server/truth.test.ts:1003` | 1/19，竞选混入 actions |
| M12 | `src/server/view/truth.ts` 遗言代发也写入本人动作 | d81abd1ee10a → 47bb176479c0 | `tests/server/truth.test.ts:799` | 4/19，代发遗言混入 actions |
| M13 | `src/server/view/truth.ts` 只取公告写入日 | d81abd1ee10a → f38a84cd3dfe | `tests/server/truth.test.ts:794` | 3/19，1 变 2、2 变 3 |
| M14 | `src/server/voice/request.ts` 放行系统代发语音请求 | 61f234fe9bf6 → 2fcca5c8f68d | `tests/server/voice-pack-route.test.ts:461、521` | 2/9，假服务返回 200，应 400 |
| M15 | `src/server/replay/fallback.ts` 撤掉复盘的发言来源 | fe560a8eb43d → 28dc13731a67 | `tests/server/replay-sources.test.ts:121` | 8/20，缺 speechSource |
| M16 | `src/server/stream/committed.ts` 去掉补发的观察者检查 | 02873178582a → d45cb0ce00bf | `tests/server/stream-source.test.ts:226` | 1/6，多出 #5、#6 |
| M17 | `src/client/components/TruthViewPanel.tsx` 真相记录一律署本人 | 29c8da2076f2 → a1901c7358f4 | `tests/client/spectator.test.tsx:463` | 1/17，丢系统和存疑标签 |

### 五维结论与非阻塞建议

| 维度 | 判定 | 证据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-473–477。§8.25 的原修复有效，需补同序号重选、取消、快照期间和原因分类的交叉测试 |
| 规则 | FAIL | NFR-9、UI-3/5/8 与 D69 见 C-473–476。按既有窗口与合法默认规则处理，未见需新增 §6 规则分支。无新增引擎外依赖 |
| 安全 | FAIL | 查验、药、狼聊、观战、投影和同会话语音拒绝通过。旧原因穿过 `project/index.ts:129`、`stream/committed.ts:96`，C-477。建议缩窄输出并补错误值样本，保留会话、非法输入和文字转义断言 |
| 性能 | NEEDS WORK | 首屏三项通过，恢复重试有上限（stream-recovery:214），SDK 对照未增加调用。AC-1、3 unverified。按授权再测真实浏览器 p95 |
| 可维护性 | NEEDS WORK | `src/server/orchestrator.ts` 2298 行，`tests/client/stream-recovery.test.tsx` 531 行、`tests/server/replay-sources.test.ts` 502 行超过 STYLE-6。建议把决定结算、恢复测试与旧记录测试按职责拆开。共享逻辑与 ARCH-2 沿用 RFCS §8.216 的非阻塞登记 |

旧轮提到语音端点可能直达合成。此次 M14 与当前 voice-pack-route 测试能区分系统、存疑和真实同文，原直调风险已受约束。无真实云端播报结论。新增行为用例均在隔离树，返工时应将最小反例固化。

### 副本与原件复核

采用 SUBAGENT-REVIEW §3 双副本条款。完成 A 无过滤全量后才在 P 注入，A 不改动。恢复后重新核对原库、A、P 均为 2edcbae，877 文件、逐文件字节摘要 c88f359ab2606444、索引 aa05fa4d6cfdd526 与开始时一致，普通状态均空。O₀ 870 文件和索引也与开始时一致。无补丁和额外输入。首次环境问题已定位到缺少本机解释器路径和配套媒体工具，补足后同条件完整验证和定向基线通过，探针前后无波动。依据三项条件省去恢复后的第二次全量。

逐树检查绝对路径、独占分离 HEAD、占用进程和 `git status --porcelain --untracked-files=all --ignored`。再次逐行比对清单，A、P、O₀ 分别 52443、51991、51668 项，均为本轮安装依赖、覆盖率、构建、脚本对局日志、测试结果。三个 `git worktree remove` 均退出 0，登记已撤。逐树不跟随联接复查，根下仅 node_modules，各 354 目录、675 个本树内部目录联接、0 文件。按 Windows 约定整目录移入回收站并核实原位置。另核对本轮临时日志与清单，135 目录、1400 文件、无联接，同样回收。原路径均已消失。写报告前再次核对原 HEAD、索引和字节不变。应主会话复验需要，只移交五份合成测试片段到其指定并负责收尾的外部临时目录。未移交原始日志。

## Round 17 -- 2026-12-27

**Changes requested · High。** C-473 至 C-477 的原复现均已通过双向验证。补测发现，跨夜的猎人补位仍可能落错日次，狼聊把动作不合规则说成等待超时或服务故障，长草稿重选后的冷开与超窗续接还会丢掉新稿开头。见 C-479 至 C-481。AC-1、3 的真实模型 p95 仍未验证。

### 本轮阻塞与复现

**C-481 · 有效新稿漏掉否定词，终稿才恢复原意。** FR-20、NFR-9、F18、UI-3、§2.1–2.2、AC-2/5/13。`tests/server/stream.test.ts` 的 R17-SDKwindow 沿用 `daySpeechProduction(15,2)` 和 `observedStream`。2 号过麦后版本 36。3 号经 `runGame → createLlmAgent → decide`，仅用本地 fetch 提供 SDK 流。第一次模型输出 action=kill，speech 分 202 帧各一个“废”，映射失败。第二次用 speak，同为 #37。保持第二次响应流开启，等总线收到“我不”后再冷开 HTTP SSE，订阅就绪再送“同意”、完整 JSON 和结束标记。仅收到 `delta 同意 → done 我不同意`。另一例在重选开始后持 0 请求，得到 SNAPSHOT_REQUIRED，按真实版本用 `?snapshot=1&after=37&version=36` 恢复，同样丢字。两例在终稿前经 `markStreamSynced → streamReducer → buildSpeechLines` 读到的均为 `{id:1000000,seat:3,text:"同意"}`，与实际立场相反。实测至界面用的逐帧数据，未测该帧在屏幕上停留多久。两次请求，一次采纳，未发现重复落盘。

同一用例把首稿缩到 3 帧，或保留长稿只改为 `Last-Event-ID: 37` 原生重连，均按思考、“我不”、“同意”、终稿的顺序送达。`src/server/stream/bus.ts:58–64,144–147` 清除了前次增量，却仍以旧尝试被挤出时的最大序号排除新尝试。`src/server/routes/stream.ts:172–180,198` 又把流恢复位置当作已提交边界。建议区分业务已提交位置和当前尝试的起点。最新一段的思考帧仍完整时补齐该段，缺头时防止半句独立上台，同时保证取消、过麦和旧尝试不复活。

**C-480 · 狼聊丢了动作拒绝的依据，向有权者误报故障。** D69、CR-032 C2、UI-5、§2.4/2.6、AC-9/11/15、026 AC-6。`tests/server/batch-cancel.test.ts` 的 R17-chat 用 `table('NIGHT_WOLF_CHAT',1)`，种子 3，真实 agent、decide、SDK、SSE 通道和复盘，`wolfAiReady='model'`，只替换 fetch。两次 HTTP 200 都给 `{"action":"kill","speech":"测试","reason":"测试"}`。狼聊不允许直接刀人，两次请求分别为 selection 1、2，均解析成功，编排拿到映射失败。4 号 #2 账本却是 `degraded, flags=[], reason=chat-timeout-or-error`。玩家 1 的 `fallbackNotices` 和 `buildReplaySnapshot` 均为“等待超时或服务暂时不可用”。第一次拒绝、第二次选取连续两次空回复时，最终原因正确，账本仍没有 `mapping-rejected`。单独返回 HTTP 408，明确的 TIMEOUT 也被并入同一句模糊原因。连续空回复正确显示“没有收到内容”，正常发言和只取消不增加降级。

`src/server/orchestrator.ts:1950–1953,1986–1998,2108–2114,2181–2191` 把已超时的决定转成空值，写狼聊故障时只取 failureReason，缺值就用旧的合并分类，遗漏映射标志。建议沿用 `ai/failure-reason.ts:39–44` 的最终证据优先顺序，保留较早拒绝和已发送的超时，区分未发请求、取消与未知。保持狼队原权限。该发现涉及归因，未发现上述真实路径向非狼公开原因。

**C-479 · 竞选自曝后，首夜猎人补位的复盘日期晚一天。** UI-8、AC-11、026 AC-6，详见 [013 第八轮](REVIEW-RFC-013.md#round-8----2026-12-27)。种子 20261117，玩家 2 竞选中自曝，5 号被刀并跳过遗言，在 `NIGHT_HUNTER_SHOOT` 由系统按规则不开枪。账本首日 #27，#28/29 转夜，#30 DEGRADED。`buildTimeline` 与授权真相均为第 2 天。普通视图没有这条提醒。`src/server/replay/fallback.ts:216–235` 只在补位仍处于白天枪权阶段时转换内部夜间阶段名，已入夜时也无法匹配前一阶段。建议按原动作核验昼夜、阶段及日期。相关白天猎人与撕徽的复盘为第 1 天，错误发生在真相与局内展开。

### 本轮直接实跑与共享依据

本轮为全新独立上下文，未参与实现。010/013/026 的前置依次为 006 Reviewed、011 Reviewed、无直接 RFC 前置。PRD 指定 game + web app。沿用 RFCS §8.117、8.120、8.203、8.215、8.216，按 PRD、FEATURES、RULES、RFC、测试计划的顺序核对。D 级窄复核，触及权限、共用协议、决策账与投票。**本版引用（仅 C 级）无**。下列均为同一评审者在同一提交上的直接运行，供 013 第八轮、026 第七轮共用。没有真实模型或云配音调用。原生应用、第三方数据库及长连接并发压测不适用于本轮单机网页游戏验收，未实测实体手机与其他浏览器。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，HEAD `7c51e12649247993640321a21dd11d986e497044`。开始时三项 Implemented，状态、暂存、未跟踪均空。核对第一父链 `b727052 → … → 2edcbae → 799a09e → 4a1be66 → 7c51e12`。对照 010 §8.26、013 §8.13、026 §4，整段 108 文件，上轮以来 64 文件，流程同步 23 文件，报告后 38 文件。`review-context` 不接收一次传多个 RFC，且流程同步点晚于上轮，故分别对三个编号执行 `node scripts/review-context.mjs --base b727052 --previous 2edcbae15c4509e7759a62b66d99c86fd120d201 --rfc <编号>`，均 0。另核对 `git diff 799a09e HEAD`、`git diff 4a1be66 HEAD`，检查修改、新增、上轮报告与夜间两处参数化断言，未放宽其余可见字段。
- 原件 `node scripts/review-sandbox.mjs prepare 2`。首次因 .git 锁无写权限，改用授权身份后退出 0。根 `C:/Users/10713/AppData/Local/Temp/howl-review-C9yj2x`，A 为 full，P 为 probe。两个 detached 副本无补丁。三处文件摘要 `4318ce704529b98065872e1a521c216f06e88219e15ef8fe3b501e9411aa011f`、索引摘要 `24a021eaf02eb9653f7a83f4ce18f6c9ef1e11dd5d8b0972ec6d5fa64eb8d1f1`。Node 22.24.0，pnpm 10.33.0，Vitest 5.1.0，Playwright 1.65.1，HOWL_DIAGNOSTICS=0，HOWL_PYTHON 指本机 3.12.16，PATH 前置 howl-026-av-9.0.2-b449。首次安装受 pnpm 存储链接权限限制，改用授权身份各自 `pnpm install --frozen-lockfile --offline` 均 0，各复用 281，下载 0。预检时普通身份 Git 拒绝管理员所有的副本，在原件复查差异，并以副本创建身份复核版本和状态，无全局配置改动。独立 node_modules、构建、输出和测试缓存，全量和 P 的 TEMP/TMP 分属各自 `node_modules/.tmp-review`，仅 A 使用浏览器端口，无并发跑两树测试。
- A 的 `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .`、`git diff --check 799a09e HEAD` 均 0。21 个技能一致，0 failure(s), 15 warning(s)。A 预检及 P 变异前、恢复后分别用 `pnpm exec vitest run` 加以下文件列表，三次均 0，`12 passed (12), 216 passed (216)`。服务端 `tests/server/{batch-cancel,stream,stream-privacy,project/project,project/night-visibility,project/speech-source,replay-chronology,truth-guard}.test.ts`，客户端 `tests/client/{api,use-stream}.test.ts`、`tests/client/{stream-recovery,truth-modal}.test.tsx`。
- A 独占 `pnpm verify` 退出 0。客户端 64 文件 670，单元 162 文件 1789，工程 13 文件 124，均通过。lint、format:check、typecheck、build 均 0，`All matched files use Prettier code style!`。引擎含子目录语句 96.23%，分支 897/996 = 90.06%，函数 98.97%，行 1132/1165 = 97.16%。dist SHA-256 `e4da47c5514fb3f6d5f6592c7755de3617d22c5c51649675e68d60f38202b52f`，产物检查通过。`pnpm exec playwright test -c playwright.perf.config.ts` 为 `3 passed (4.3s)`，含五次冷启中位数。`pnpm test:e2e` 本机 Chrome 桌面、移动视口、播报及回退，`145 passed (3.0m)`，两 worker，seed 42。A 开启 HOWL_FAKE_AI=1，`pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self` 退出 0，成 10 败 0，game-42 至 game-51 分别只有一条 GAME_ENDED。

### 上轮阻塞的双向复核

P 的追加用例只在本轮副本临时写入，均保存、逐字节恢复并复查 SHA-256。运行 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <文件> -t <过滤词>`。B、S、P₁、T 分别指 `tests/server/{batch-cancel,stream,stream-privacy,truth-guard}.test.ts`。本轮重演结果如下。

| 编号 | 重演和对照 | 反向 |
|---|---|---|
| C-473 关闭原路径 | B 的 R17-retry 映射拒绝后，2 号 #27 逐帧正文为 [测试废稿, 新的立场]，终稿仅后者，账本 adopted，带 mapping-rejected。同文、过麦和迟到见 B:21–105、284–371。超窗另见 C-481 | M1–3、17 |
| C-474 关闭原路径 | 同局单独取消为 thinking 27、delta 27、thinking.cancelled 27，版本 26，`buildSpeechLines=[]`。非狼自曝被拒后重选取消，账本 cancelled，flags 为 engine-rejected、reselect、cancelled，原 #28 系统发言保留，无 DEGRADED。B:131–170 | M4、5 |
| C-475 关闭 | S 的 R17-recover，用同一局 15/2、首席 202 个“甲”。在错误帧前、错误与快照间、快照与重开间、重开后分别让第三席失败。四组最终均为 [新的,true]，冷开数 1,2,3。原失效时序为 resumeAfter=40，快照 42，仅补 #42 consecutive=3、speechSeq=41 和 #43 新发言，未重播 #41。客户端另测换局、迟到与恢复尝试次数 | M6、7、18 |
| C-476 关闭原公开路径 | B 的 R17-Reasons 用原 3/1 警上首席，空回复、缺尾 JSON、普通异常分别请求 2、2、1 次，依次为空、格式错、未知，各只出 #27 系统发言和 #28 补位，账本耗时分别为 1、1、1 ms，局内与复盘标签一致。503 两次报服务故障，408 一次报超时，500 后成功共两次零降级。R17-retry 与 R17-Reasons 合计 9 过，退出 0。狼聊另见 C-480 | M8 |
| C-477 关闭 | S 的 R17-old 用 setup 追加 3 号公开上警旧原因 `RAW_STACK_INTERNAL_R16`。首次夹具对未创建通道的 bus.end 无效，流未结束超时 5000ms，前四项恢复通过。先建立并解除订阅再结束，重跑 R17-old 1 过，GET 及冷开 SSE 均为 [200,不含哨兵,含 unknown]。P₁ 的 R17-private 用 20261117 逐席注入旧误标公开的查验、用药故障，普通 GET、实时、冷开及断点均为 [[1],[],[],[4],[],[],[],[],[]]，仅本人可见 unknown。P₁:184、245 同验操作回执、狼聊、私有票与混合计数 | M9–11、15、16 |
| C-478 关闭末票 | T 的 R17-date 还原 5 号观战、9 号末票的 #54–58，真相、账本和复盘均为首日。重投、异会话、存活、遗言与相邻日期详见 013 | M12–14 |

**新增反例的直接结果。** R17-date 在 T 的原摘要 29cfdeb7d0c5 上临时追加，含局内提示的版本 c044aea5f826 为 2 failed / 2 passed，竞选自曝 2f7b6061a4f4 为 1 failed。R17-chat 在 B 的 c72f7fb675ed → e1a7c18e0ebe，3 failed / 3 passed，失败行 418、420、421。R17-SDKwindow 在 S 的 98b542dcc981 → 2fe358a651f1，2 failed / 2 passed，加入真实 GET 与界面行数据后 d7f5cc2a0d61 仍 2 failed / 2 passed，失败行 1932、1935。以上退出 1，未选中用例不计。T、B、S 各次重验回到原摘要。已把三组可重演用例与命令另交主会话。正式回归仍需补入项目。

### 反向探针

P 中用 Node 按唯一字面定位，内存保存原字节，每次只改一处，校对写入后用 `node node_modules/vitest/vitest.mjs run --project <unit 或 client> <文件> -t <对应标题片段>`。下表为源 SHA-256 前缀变化和实际失败位置。每项 Vitest 退出 1，均有目标断言失败。每次 finally 核对变异字节后还原，逐文件复算为箭头左值。U 为 `tests/client/stream-recovery.test.tsx`，N 为 `tests/server/project/night-visibility.test.ts`。

| 号 | 单处变异与摘要前缀 | 实际命中 |
|---|---|---|
| M1 | agent:301 不通知映射重选，9646a33e202c → b9b900c331c5 | B mapping:96 拼成“测试废稿新的立场” |
| M2 | llm/request:92 不通知传输重试，ba2efdcacd9a → 553f611a3096 | B parse:97 第二次发请求时仍有测试废稿 |
| M3 | stream/bus:58 保留先前尝试，6855040e6f52 → bbe86c0d6247 | B mapping:101 断点重放两份草稿 |
| M4 | orchestrator:1284 取消不通知，e066463134f7 → 6886bfcd8966 | B 取消 false:163 仍 speaking、座 2 |
| M5 | orchestrator:798 仅并行保留取消，e066463134f7 → 82c922da22d3 | B 取消 true:149 最终状态非 cancelled |
| M6 | routes/stream:207 跳过快照内提醒，07797ebba08b → fe5b5dcc221d | S 第三次在要求快照前:1751 应有提醒实为 [] |
| M7 | stream-recovery:259 忽略较早的门槛帧，f6719edf5e98 → 7c849b820886 | U 快照前第三次:641 找不到“模型不稳定，系统已按规则补位” |
| M8 | failure-reason:34 统一 model-error，85a4501a6042 → 384ed6281867 | B 分类 empty、bad、unknown:115 三项 reason 均错 |
| M9 | project/index:117 返回原载荷，ec4d691da262 → 0e60a97ca5d8 | P₁ 普通 GET:201 含内部信息 |
| M10 | stream/committed:84 原载荷扩展进流，b8d7f6b3272a → 2d408fa6dc61 | P₁ 冷开流:253 含内部字段。原因还有第二层过滤，另用 M15 验 |
| M11 | routes/stream:64 实时原因直出，07797ebba08b → e5961a89baff | S 实时与重播:1865 含 RAW_UPSTREAM_502_STACK |
| M12 | view/truth:228 只用公告日，684b352d244f → b76e8043c54b | T 9 号末票:306 三项实际第 2 天 |
| M13 | routes/games:245 不传账本，f03142314f2d → b0e269434b88 | T:343 两个有权请求均第 2 天，存活对照通过 |
| M14 | replay/action-moment:21 去掉局号匹配，5ae376973479 → bde9bef03240 | T:296 三项错误使用外局证据，实际第 1 天 |
| M15 | shared/degradation:91 透传原因，7b8785683f45 → 3c7d5f0b7838 | P₁ C-477:201、253 两项 GET/SSE 都检出合成诊断 |
| M16 | project/degradation:11 保留旧私密原文，39fd0a94cb0b → fa908688e900 | N AC-26:275 等六项失败，含本人出局前后的故障 |
| M17 | agent:324 允许上次增量回调，9646a33e202c → 6666146f097d | B mapping:96 出现“迟到的废稿新的立场” |
| M18 | stream-recovery:188 上限改为严格小于，f6719edf5e98 → 897e66ca07dc | U 第三次恢复失败:842 应 5 次连接实为 4 次 |

### 逐条验收

以下 O、L、R 指 `tests/server/orchestrator-streaming.test.ts`、`tests/server/llm/`、`tests/server/replay-sources.test.ts`，V 指 `tests/client/use-stream.test.ts`。文件和断言对照本次实际运行，未把旧版实跑折算成本版结果。

| AC | 本次结果与会捕获退化的断言 |
|---|---|
| 1 | unverified。V 的 thinking、firstDeltaAt 与 O:488 首帧顺序通过。C-93、M-2 要求真实 API 下单局连续至少 30 次发言，缺浏览器收到首 SSE 至可见进度 p95 ≤2 秒样本 |
| 2 | 部分失败，C-481。O:488 约束两次增量和引擎终稿，V:75 核对中间态，L/client-output 核对 JSON 提取。M1–3、17 证普通重说，长稿断点组合缺永久断言 |
| 3 | unverified。同 AC-1，缺真实完整发言 p95 ≤20 秒样本。首屏和脚本用量均不抵扣 |
| 4 | 通过。O 六阶段流式顺序、V:75、121、133 及 galgame-stage 检查思考与说话状态、切段重置 |
| 5 | 部分失败，C-481。S:338–488、608、881、1264–1578 核对流序号、三种终稿、过麦、夹转场和窗口。M6、7、18 锁定提醒与重开，未保护相同序号的完整新尝试 |
| 6 | 通过。S:178、189 每个切点及逐字节还原中文，L/client-output 核对转义 |
| 7 | 通过。O:520、598、672、703、938 与 L/commit-deadline 验较早截止、单次短句、迟到无效和真人过麦 |
| 8 | 通过。L/request 限制可恢复重试及 TIMEOUT 次数，B:340 比较两次截止，R17-Reasons 验恢复后不降级 |
| 9 | 部分失败，C-480。app:174、229、257 验首个提示、上警默认动作和连续提醒。O:873、S:881 核对两个独立序号。狼聊错误分类未覆盖 |
| 10 | 通过。O:520、L/commit-deadline-batch 与 decision-resume 核对后席、序号、已交票与重入。10 局各一次终局 |
| 11 | 失败，C-479、480。R:101、159、263、299、392 和 replay-chronology:90、114、177 约束六阶段来源、实际默认票和旧记录未知。仍缺首夜枪权跨夜与狼聊拒绝后原因 |
| 12 | 通过。O:634、1241、S:1151、B:196、V:270/328 验 1,2,3、成功、1 及取消不清零，配音独立，恢复不重报见 M6、7、18 |
| 13 | 部分失败，C-481。O:984、1054、1140、1195 和 speech-source 锁定同文、转场、脚本、过麦与代发。voice-pack-route 验禁止代发播报。普通重说及撤销见 M1–5、17 |
| 14 | 已测范围通过。S:1027、1087、1119、1579、1762，P₁、N、truth-guard、spectator 约束狼队和非狼、误标旧记录、私密计数、观战与真相。R17-private、M9–11、15–16 补逐席和原始响应 |
| 15 | 部分失败，C-480。decision-outcome 核对尝试、去重、用量与未知，B:21、131、172 及 M4、5、8 检查取消和原因。公开样本原报告的三类 model-error 本版分别为空、格式错和未知，详见上表。未把历史耗时作为同版证据，未做付费前后测 |

TEST-STRATEGY §010 的模型断言还分布在 L/client-output 与 L/request，查验及用药的逐席 SSE 建议固化。原 50 字全链路手工样本见 Round 16，本次未重演该原样本，用映射、增量、重选及 202 帧组合核对增量影响。C-466–472 原双向记录见 §8.216，本版通过 S、B、R、truth、voice-pack-route 核查旧路径。沿用 C-93、D-6 的真实延迟手工项，未获真实调用授权。

### 五维结论与建议

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-479–481。将原席位、原动作日次、重选中间态及最终原因加入真实路由断言 |
| 规则 | FAIL | FR-20、D69、UI-3/5/8。流式恢复与动作分类应按本次已核实依据处理。保留原时限和引擎默认动作 |
| 安全 | PASS | 已测降级权限、未知原因、会话与观战边界通过。保留出站白名单和原始响应断言 |
| 性能 | NEEDS WORK | 首屏通过，BUS_HISTORY 200 有界。AC-1、3 缺真实样本。恢复时需避免重复重放长历史 |
| 可维护性 | NEEDS WORK | 普通决定与狼聊的失败分类不同，日期分散在三处。建议共用已有分类并按原动作归档。STYLE-6 的 orchestrator、stream、stream-recovery 超长文件和 ARCH-2 的 shared/degradation 历史偏离仍按 §8.216 登记，不扩大例外 |

三项均有可复现行为阻塞，无新增玩法冲突。FEATURES 没有状态列，未变更产品规格和实现。

### 两份副本的恢复与收尾

原件 `node scripts/review-sandbox.mjs verify <根>` 返回三处 HEAD、索引、受控清单和实际字节均与开始时相同。两份 `git status --porcelain --untracked-files=all --ignored` 只有本轮生成物。无跟随联接的统计为 A 覆盖率 1、dist 108、test-results 81、node_modules 18396 个文件，P 仅 node_modules 16755 个文件，各 675 个内部联接。核实归属及摘要 `0e9c229e8cd2c62d46e68cd734273a19e7c20affda7f4c20e6beae581940ef3d` 后执行 cleanup。Git 已撤登记，因 Windows 目录残留退出 1。复核根目录、清单与锁，不跟随联接逐项查得每树仅 node_modules 下 354 个目录、675 个内部目录联接、0 文件。整树移至回收站并核实两条原始位置，`finish` 退出 0，removed=true。再次确认登记、目录及评审锁消失，原件 HEAD 不变且状态空。按 SUBAGENT-REVIEW §3 双副本规则，A 先全量且未做变异，P 专项前后均为 216 过，省去第二次全量。按主会话要求移交了六份合成用例片段和 HOWTO，由主会话负责仓库外证据目录的收尾。

## Round 18 -- 2026-12-27

**Changes requested · High。** 上轮 C-479 至 C-481 的原复现均已双向核实。中断后恢复时，已返回却未写入的狼聊回复可能无声过期，警上重选也可能漏记最初的拒绝。另一处断点恰好落在前一席终稿附近时，客户端可能跳到下一席而没有补齐原话。阻塞 C-482 至 C-484。AC-1、3 的真实模型延迟未验证。

### 第十八轮阻塞与最小复现

**C-482 · 已收到狼聊回复，恢复时到期，授权玩家看不到补位。** FR-21/35/46、D69、AI-7、UI-5、§2.3–2.6、AC-9/11/12/15、026 AC-6。在 `tests/server/llm/wolf-chat-restart.test.ts`（下称 R）的 C-462:317–395 补入 R18A。种子 3，玩家 1，4 号开场。经 `modelAgent → createLlmAgent → decide`，只用本地 fetch 返回“先刀五”。第一次 `registry.submit` 写入前抛错一次。确认 4 号在版本 1 实发一次、已返回、未写入，恢复前把配置从 4000 改成 15000 ms。每例都使用原截止点，不再发出同一请求。

| 恢复时刻 | 4 号实际结果 |
|---|---|
| 原预算还剩 1 ms，或写入后一刻到期 | adopted，#2 原话，仅一次，无故障 |
| 恢复时已经到模型截止 4000 ms，或阶段截止 1000 ms | 两例都没有原话。decisionOutcomeReport 为 unknown，授权说明、committedMessages 的降级、复盘 degraded 都是 []。到点后正常自动准备，仍无告警计数依据 |
| 截止前 1 ms 恢复，写入时才到上述两个截止点 | 两例均为 degraded、timeout，有 #2 私密提示、连续计数 1，复盘 [2] |

R18A 用可控 Date，R18I 再让定时回调实际执行。各 2 失败、5 通过，退出 1，:467–470。未开始的决定另用 W:753 的 0 fetch、0 故障和 0 账本作对照。已返回而超过写入时限与没有发出请求的证据不同。`src/server/ai/decision-delivery.ts:122–133` 的定时器和读取检查均可清空回复，`src/server/orchestrator.ts:2239–2275` 只接收还有效的对象，绕过 :2130–2150 的超时记录。建议到期丢弃文本与动机时保留本局同夜同席同版的脱敏结果，交付时只结算一次。继续排除已写入、局面改变、释放、单纯取消及未发请求，不扩大狼队权限。

**C-483 · 重选结果等写入时到期，已发生的映射拒绝从账本消失。** D69、AI-7、§2.6、AC-15。R18B 在 R 使用 `table('DAY_SHERIFF_SPEECH',1,{skipFirstSpeech:false})`，种子 3，虚拟时钟，预算 4000 ms。2 号先返回 kill，映射拒绝后返回 speak，拦截第一次 SPEECH 的写入并抛错一次。分别 `vi.advanceTimersByTimeAsync(3999/4000/4001)` 后重进。同为 #26 上的两次请求。3999 ms 采纳 #27，flags 含 mapping-rejected。后两例 #27 系统代发、#28 timeout 正确，但 flags 仅有 fallback，R18B:413 两败一过，退出 1。`decision-delivery.ts:37–51,68–73,91–98` 定时过期首次保存标志后 close 清零，再次 resolve 对已关闭对象又过期一次，覆盖原结果。建议对已到期交付保留第一次的最终分类和拒绝标志，幂等读取，不能重开预算或留存私有回复。

**C-484 · 同一发言游标在 200 帧窗口边缘漏掉上一席终稿。** F18、FR-20、§2.2、AC-5、既有 C-96。R18C 在 `tests/server/stream.test.ts`（S）用 `daySpeechProduction(15,2)`。2 号过麦，`runGame(maxSteps=2)` 加合成决策器和真实 SseOutputChannel。3 号 #37 顺序为 thinking、delta“我”、delta“不同意”、done“我不同意”。4 号 #38 先发 thinking 和下表数量的单字增量，阻住终稿。此时用同会话 `Last-Event-ID: 37` GET /stream，订阅就绪或收到快照要求后再放行。两条发言均只落盘一次。

| #38 的 delta 数 | 窗口最早 id | 实际 HTTP 帧与 reducer |
|---|---|---|
| 196、197 | 37 | 补一次 #37 done。半句端补成“我不同意”，已定稿端返回同一个状态对象 |
| 198 | 37 | 只剩 #37 done，缺其草稿。响应从 #38 thinking 开始 |
| 199 | 38 | #37 整段被挤出。仍直接从 #38 thinking 开始 |
| 200、201 | 38 | 要求 SNAPSHOT_REQUIRED，可交给快照恢复 |

只收到前两帧与已收齐四帧的客户端游标均为 37。198、199 两例都没有 #37 或快照要求，前者仍为 speaking“我”便切到下一席，后者已是 done“我不同意”。R18C:2729 两败四过，退出 1。该故障发生在 SSE 续传，未断言后续轮询也取不到已落盘文本。`stream/bus.ts:248–280` 把已读游标当作已读完，且只看窗口内是否还存在那段增量。`routes/stream.ts:244–252` 又依赖同条件才补同号 done。建议结合曾经流过的草稿和已提交发言判断，补同号终稿并保留终态去重，或在证据不足时交接快照。保留单帧终态、不复活过麦、草稿缺头与下一席完整重播的对照。

### 第十八轮共用实跑

010、013、026 均由本轮新上下文独立评审，未参与实现。PRD 的产品类型为 game + web app，核对游戏循环、会话隔离、桌面和移动视口、键盘、布局与加载。纯网页、回合制、无账号，仅会话恢复，故商店认证、持续渲染帧预算、手柄、存档迁移、账号资源、SEO、离线同步和关系库迁移 N/A。按 CR-031 只实测本机 Chrome，未测其他浏览器或实体手机。真实模型、真实云配音未调用。

**范围与证据等级。** 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，HEAD `e89d9d839151c8aae933c248d05c793b9f018f85`。三项开始时均 Implemented，前置分别为 006 Reviewed、011 Reviewed、无直接 RFC。工作区含暂存和未跟踪均空。先查整批相对 main 合并基点 `b5a73ba` 的 169 文件和 006 评审后 `b727052` 到 HEAD 的 111 文件。上轮 `7c51e12649247993640321a21dd11d986e497044` 为祖先，增量 27 文件，扣除上轮报告提交 `a81cc8b` 后 24 文件。比对 010 §8.27、013 §8.14、026 §4，涉及 13 份源码、7 份测试、3 份 RFC 与索引。三项分别运行 `node scripts/review-context.mjs --base b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c --previous 7c51e12649247993640321a21dd11d986e497044 --rfc <编号>` 均退出 0。首次合并传三个编号因用法退出 1。检查旧项与前置边界，按 §8.117、8.120、8.201、8.203、8.215–217 已决口径做 D 级窄复核，涉及权限、流协议与不可逆决定，未变路径核对本版全套断言。

**本版引用（仅 C 级）无。** 以下均为本人实跑。除注明外退出 0。由 013 第九轮与 026 第八轮共用。

- `node scripts/review-sandbox.mjs prepare 2` 生成 `C:/Users/10713/AppData/Local/Temp/howl-review-7DuG7B`。A = full，仅用于原版全量。P = probe，专项与变异。两个 detached 同版工作树，无补丁。文件 SHA-256 `3fc7f6a9ef2c06c4593f0067417f975af88659a7f034e3cbfc93f640ed8ac5ff`，索引 `cb4262938e66460c57c4b1ebbe434787018f48cf836721aee81e82c0a54842cf`。分别 `pnpm install --frozen-lockfile --offline`，各 281 复用，0 下载。各自 node_modules 和 TEMP/TMP = 本树 node_modules/.tmp-review，HOWL_DIAGNOSTICS=0。仅 A 占用浏览器端口。Node 22.24.0，pnpm 10.33.0，Vitest 5.1.0，Playwright 1.65.1，Chrome 159.0.8154.113。初查常规 Python 路径不存在，改用 Codex selected-framework 内 Python 3.12.16。FFmpeg 与 ffprobe 9.0.2，libmp3lame 与 aac 可用。普通权限端口枚举拒绝，副本执行身份复核 4179、4180 无占用，未改全局环境。
- A 的 `node scripts/verify-skills.mjs` 21 项一致，`node scripts/trace-check.mjs .` 返回 `0 failure(s), 15 warning(s)`，涉及已有功能跨 RFC 等，数量与上轮一致。`git diff --check b727052 HEAD` 通过。A 全量前、P 探针前与全部恢复后各跑一次 `pnpm exec vitest run <下列 16 文件>`，各 `16 passed (16), 288 passed (288)`。分别用 tests/server 下的 `{orchestrator-wolf-ready,replay-chronology,stream,truth-guard,batch-cancel,stream-privacy,replay-sources,project/speech-source,truth}.test.ts`、`llm/{agent-decision,wolf-chat-restart,wolf-chat-decisions,commit-deadline}.test.ts` 以及 tests/client 下的 `use-stream.test.ts` 和 `{stream-recovery,truth-modal}.test.tsx`。
- A 独占 `pnpm verify`。pnpm test 146.2 秒，客户端 64 文件 672、单元 162 文件 1807、工程 13 文件 124 全通过。lint、format:check、typecheck、build 分项退出 0，格式输出 All matched files use Prettier code style!。引擎行 1132/1165 = 97.16%，分支 897/996 = 90.06%，语句 96.23%，函数 98.97%。产物扫描、健康检查通过，dist SHA-256 `cda8a840d964b8e99015387b709308fc4ab54449904282e446f988fd7798e63a`。独占首屏 `pnpm exec playwright test -c playwright.perf.config.ts` 5.4 秒，3 passed，含五次冷启中位数 ≤2 秒。Chrome `pnpm test:e2e` 182.6 秒，`145 passed (3.0m)`，含桌面、手机视口、语音与回退。日志中 NO_COLOR 被 FORCE_COLOR 覆盖，只涉及颜色。A 另开 HOWL_FAKE_AI=1 执行 `pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self`，成 10 / 败 0，逐查 game-42 至 game-51 各一次 GAME_ENDED。

### 原项双向核实和附加实跑

P 在以下原文件临时附加合成用例，先备份文件，执行 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <文件> -t <标题>`，按字节恢复并复算摘要。标题过滤未选中的用例不计。下文 W = tests/server/orchestrator-wolf-ready.test.ts，T = tests/server/truth-guard.test.ts，B = tests/server/batch-cancel.test.ts，P1 = tests/server/stream-privacy.test.ts。

| 项目 | 亲自复现与对照 | 反向 |
|---|---|---|
| C-479 关闭 | R18F，T 的种子 20261117，默认放逐猎人不开枪 #60/63、自曝警长撕徽 #45/48、报名自曝首夜猎人 #27/30。真相及回放均为首日，前两项局内为第 1 天，后一项仍私密。3 过。见 [013 第九轮](REVIEW-RFC-013.md#round-9----2026-12-27) | M1–5 |
| C-480 关闭原分类 | R18E，W 使用 3/1 的真实 agent 与 SDK，恢复旧例的 kill 加 speech。双拒绝、先拒后空、408、先拒后 408、直接空分别请求 2、3、1、2、2 次。4 号 #2 依次为 retry-fallback、empty-content、timeout、timeout、empty-content，拒绝标志按实际保留。正常与重选成功为 1、2 次且零故障。7 过，模拟时钟耗时为 0，用量不可据此估计。W 另测取消和未发送。重启另见 C-482、483，日期另见 026 的 C-485 | M6–9、18–19 |
| C-481 关闭旧稿漏字 | R18D 还原 15/2、3 号 #37、第一次 kill 的 202 个“废”、第二次 speak 的“我不”与“同意”，首次旧游标为 0。GET 快照 36，恢复 37。冷开、两种快照重开、同号与前号断点五个响应经 markStreamSynced、streamReducer、buildSpeechLines 在终稿前都得到 1000000 号临时行“我不同意”。两次请求、一份原话。1 过。R18J 另验 SDK 模拟逐字 50 字，50 个前缀逐一相等，最终来源 speaker，1 过。未测每帧屏幕停留时长 | M10–14、16–17 |

临时用例 SHA-256 前缀均已核对还原。R 原 a5d5f08d97d1，R18A、I、B、G 分别 d2d912267dde、fca1f7769cbb、ee8e65c77768、2d3bf7b98e39。S 原 0d11d1ff3ef6，R18C、D、J 分别 31de4cb359fd、b183b851d877、08f36b90ed04。W c5ce5f9155d2 → 19ca874c1f49，T ec0bf9377e6f → 63aff079e041。首次缩小样本 R18A/B/C 分别为 d294882843a1、84c4cf6e03c8、eaa5f89d4716，均退出 1，分别 2/7、2/3、2/3 失败，补入上述两端状态与边界后结论相同。移交片段按单独追加到待审原文件计算行号。

### 第十八轮反向探针

在 P 用 Node 对唯一字面单处替换，比较注入字节后执行上节 Vitest 命令，M14 改用 client 项目。每次 finally 校验变异内容、从内存备份逐字节复原并复算 SHA-256。下表为原与变异摘要前缀、标题条件和退化命中。除 M22 所列外，变异命令各退出 1，均打到目标断言。每条正式用例均纳入 P 前后两次 288 项。临时 H 的前后实跑另列。

| 探针 | 单处变化与注入摘要 | 实际命中 |
|---|---|---|
| M1 | action-moment 仅修投票，2f370e921b9c → 85f9f0155cd3 | T C-479:428 三项真相 day=2 |
| M2 | app-helpers 使用公告日期，9bcbb5e38717 → ba97ade20c5b | T C-479:457–458 两项第 2 夜 |
| M3 | replay/fallback 去掉跨夜枪权分支，95e7a5e3f18a → d662eb522e33 | T NIGHT_HUNTER_SHOOT:446 复盘 day=2 |
| M4 | action-moment 接受重复证据，2f370e921b9c → e5259eef25df | T C-479:437 三项重复引用误提前 |
| M5 | 同文件忽略撕徽席位，2f370e921b9c → 224b0972b8d5 | T DAY_BADGE_TRANSFER:442 错席也改日 |
| M6 | orchestrator 恢复合并故障，841152d95c7f → 7533ed748121 | W 种子 3 狼聊场景:613 双拒绝及两种 408 错因，三败 |
| M7 | 同文件删拒绝标志，841152d95c7f → 6f50ab588dd1 | W:628 双拒绝、拒绝后空答与 408 均缺标志 |
| M8 | 同文件将取消记故障，841152d95c7f → 574b0530ec92 | W 种子 3 狼聊取消:712 两项多出公告 |
| M9 | agent 捕获中断时丢拒绝，ff2bb1ec839e → dd51b9b549df | llm/agent-decision C-480:209 实为单纯取消 |
| M10 | bus 超窗后压制完整新尝试，ebc35a0e0764 → 3bef1b22dd74 | S 种子 15 同序号重选:2098 丢“不是” |
| M11 | routes/stream 去掉断点同号新尝试，598fd6b317e0 → bd67f0f5f769 | S:2098 只剩“我投的，2号才是狼。” |
| M12 | 同文件实时不压缺头残句，598fd6b317e0 → bd21f109cf11 | S 实际缺头:2377 多出 delta |
| M13 | bus 快照允许不完整尝试，ebc35a0e0764 → 2db33f5201be | S 边界 199/200/201:2495 多出 delta |
| M14 | use-stream 同号不看座位，0441f52044fa → 978019183302 | use-stream C-481:512 出现“旧席新席” |
| M15 | routes/stream 取消实时鉴权，598fd6b317e0 → 4ec0bae9c22e | S 出站原因:1868 含 NIGHT_WOLF_CHAT |
| M16 | agent 映射重选不清稿，ff2bb1ec839e → a75faf8321a5 | B 分类 mapping:96 拼出“测试废稿新的立场” |
| M17 | orchestrator 取消不发撤销信号，841152d95c7f → 86d5e559aee3 | B 取消未提交:163 仍为 speaking |
| M18 | 同文件不保留待交狼聊，841152d95c7f → f901435789be | R 原模型时限前一毫秒:374 未发言 |
| M19 | 同文件提交截止允许等号，841152d95c7f → 2de53f7ec4aa | R 写入时模型或阶段到期:374 两项均采纳迟到发言 |
| M20 | routes/games 开放真相门闸，f03142314f2d → 923d0ddcc335 | T 真相入口与读取权限同步:79 十项应 403 实 200 |
| M21 | project/speech-source 去掉显式来源保护，342b6b1c5b18 → 0b9a9cb1a7be | project/speech-source 显式原话:155 错误关联 speechSeq |
| M22 | stream/committed 允许已落盘的总线故障直出，b8d7f6b3272a → e0f53942de3b | P1 冷开流与 Last-Event-ID 1 过，S 整文件 41 过，均退出 0。补 R18H 后同一变异才失败 |
| M23 | 同文件仅撤回已提交记录过滤，b8d7f6b3272a → 8255361c2b29 | P1 冷开流与 Last-Event-ID:254 出现 NIGHT_WOLF_CHAT |

M22 的 P1 使用新总线，S 未同时预置同号的私密总线帧和持久化记录。P1 临时追加 R18H，3f4d533772bf → 8de42121d570。用同一 #40 的狼聊故障，村民冷开和 39 断点均应为空，获权狼席各得一条。先跑 2 过，改错后村民两次都出现 2 号和计数 3，:373 一败一过，恢复后 2 过。随后恢复 P1 原字节。原版本未发现泄漏，建议保留此组合，覆盖已有两层防护中独立的总线读取检查。

### 逐条验收与计划差异

O = tests/server/orchestrator-streaming.test.ts，L = tests/server/llm/，V = tests/client/use-stream.test.ts，U = tests/client/stream-recovery.test.tsx。历史 C-466 至 C-478 的原始双向记录在 §8.216–217。本次未重复无关人工场景，以下断言均按本版执行核对。计划中 L/client 的细项还分布在 L/request、L/client-output。

| AC | 本版核对与退化断言 |
|---|---|
| 1 | unverified。O:488 和 V 验思考、首字顺序及 firstDeltaAt。D-6、C-93 和 M-2 的真实 API 同局连续 ≥30 次从浏览器收到首帧至可见进度 p95 ≤2 秒没有样本 |
| 2 | 通过所测路径。O:488 验两次增量、终稿和序号，L/client-output 验提取，R18J 50 个中间态，R18D 与 U:861 验重说显示，M10–14、16 |
| 3 | unverified。同 AC-1，缺真实完整发言 p95 ≤20 秒。首屏和脚本耗时不作推算 |
| 4 | 通过。O 六发言阶段、V:75、121、133 与 galgame-stage 校验思考、说话及切段重置 |
| 5 | 失败，C-484。S:338–488、608、881、1264–1578、1919–2679 验三类发言、过麦、转场、关联、重选和超窗，U:861 验恢复。缺前席部分收取与后一席已占 199 或 200 帧的交叉断言 |
| 6 | 通过。S:178、189 全部切点及逐字节还原，L/client-output 覆盖转义 |
| 7 | 通过原时限处理。O:520、598、672、703、938，L/commit-deadline 验较早截止、一次短句、取消和迟到无效，M17。中断后丢标志见 AC-15 |
| 8 | 通过所测路径。L/request 验可恢复重试与 TIMEOUT，B:21、340 验成功去重与共用截止，W:575 核实请求次数，M18–19 |
| 9 | 失败，C-482。app:174、229、257、O:873 和 W:613–662 约束首次白话、系统标注与独立序号，恢复时超时未出现提示 |
| 10 | 通过所测推进和幂等。O:520、L/commit-deadline-batch、decision-resume、R:317 核对已交票、补齐、下一席与截止，离线十局均终局 |
| 11 | 失败，C-482。replay-sources:43、159、263、299、392 验来源、实际票与未知，T:446、W:655 验跨夜与狼聊原因。过期回复的复盘为空 |
| 12 | 原连续计数通过，C-482 存在漏计。O:634、S:1151、1729、1762、1793，decision-outcome:313、W:745 验 1,2,3、恢复、取消、刷新及私密计数。R18A 没有生成可累计的结果，未实测三次此类中断 |
| 13 | 通过所测来源与清稿。O:984、1054、1140、1195，B:131、284，project/speech-source:142、198、245 与 voice-pack-route 验署名、同文、伪标签、过麦与不播报。M10–17、21 |
| 14 | 已测权限通过。S:1027、1087、1119、1579、1762、2602，P1、project/night-visibility、truth-guard、spectator 分别验逐席、观战、真相和旧误标。M15、20、22、23。建议固化 H |
| 15 | 失败，C-482、483。decision-outcome:118、147、161、281，L/agent-decision:209、240 与 W 验元数据、用量未知、重选与最终失败。R18E 已定向对照上轮误报及本版次数。本版缺两类中断的永久断言，未比较真实模型成本、延迟或付费前后样本 |

### 五维结论与收尾

| 维度 | 结论 | 具体建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-482–484。将先到期再恢复、过期读取两次、相邻两席跨窗补入永久回归 |
| 规则 | FAIL | D69、FR-35/46、AI-7、UI-5 要求可归因的超时不漏报。按 C-96 保留终态去重和缺失补偿 |
| 安全 | PASS | 实测授权、私密原因、异会话和署名保护通过。维持双层检查，补 R18H |
| 性能 | NEEDS WORK | 首屏通过，bus:160–179 保留 200 帧并清理尝试。AC-1/3 仍缺真实样本，建议保持有界恢复 |
| 可维护性 | NEEDS WORK | 狼聊与普通决定过期逻辑分散。orchestrator 2450 行、stream.test 2679 行、orchestrator-wolf-ready.test 940 行，继续偏离 STYLE-6，已见 §8.27。建议拆出交付状态与窗口夹具。沿用 §8.216 的 ARCH-2 历史记录 |

按 SUBAGENT-REVIEW §3 双副本规则，A 先完成全量，未做变异，P 反向前后各 288 过，省去恢复后第二次全量。原件 `node scripts/review-sandbox.mjs verify <根>` 核实三处版本、清单、索引和源文件字节不变，两树 `git status --porcelain --untracked-files=all --ignored` 仅本轮产物。A 的 coverage、dist、test-results、node_modules 分别 1、108、81、18399 文件，P 仅 node_modules 16807 文件。核实各自日志、输出和内部联接后按摘要 `9812eec164677adfd5960e691d226accfc63ec88abf6700f9074bf30fd75dab2` 执行 cleanup。登记已撤，Windows 目录残留退出 1。重查锁、路径及清单，不跟随链接逐项核对两树分别只剩 node_modules 下 354 个目录、675 个内部目录联接、0 文件。两树整体送至回收站并核对原位置，finish 退出 0，removed=true。锁和路径消失，HEAD 不变，原件状态空。应主会话要求，另移交仓库外 `howl-review-e89d9d8-R18-evidence-7vD6kT` 的 A/B/C/G/H/I 合成片段与 HOWTO，由主会话负责其后续收尾。

## Round 19 -- 2026-12-27

**Changes requested · High。** 上轮 C-482 至 C-484 的原复现和 026 的 C-485 已双向验证。另有四个可重现的中断场景违反现有验收标准。最直接的影响是狼聊收尾超时后会再次询问同一席，玩家可能听到本不应出现的新刀口。真实模型 p95 未验证。

### 第十九轮阻塞与复现

下文 R = `tests/server/llm/wolf-chat-restart.test.ts`，E = 同目录 `decision-resume.test.ts`，G = 同目录 `agent-decision.test.ts`，S = `tests/server/stream.test.ts`，P1 = 同目录 `stream-privacy.test.ts`，W = 同目录 `orchestrator-wolf-ready.test.ts`。行号均按本版原文，临时用例按每次只追加对应片段计算。

**C-486 · 狼聊收尾已超时，同一席凭自己的故障公告重开一次收尾。** NFR-9/10/16、D69、AI-3/7、010 §2.3、2.6 及 AC-8/10/15。

1. R19E 在 E 用真实 `POST /api/games` 建模型局，种子 3，玩家 2。开局三狼 1/4/8 各说“先刀五”，最后意见均为准备。GameLoop 限一步，狼聊 10000 ms，模型 4000 ms，SDK 仅本地 fetch。1 号首次收尾准备在 registry.submit 写入前中断一次，原会话第二次 POST /play。
2. 连续运行和 3999 ms 恢复各 6 次请求，1 号只一次收尾。4000 与 4001 ms 两例均为 7 次请求。1 号第一个最终决定依据 #7，写了 #8 超时后，轮到该席的又是相同的收尾指令。两次之间没有新发言。让第二次回答“重新决定刀九”，#9 实际写入此话、#10 写入动机，#11 才准备。2 号的 GET 不见狼聊。到 10000 ms 已无新请求。E:246–247 两败三过。
3. R19A 另用真实计时回调的虚拟时钟，1、4、8 号收尾、玩家是狼和非狼、返回 chat 与 ready 均覆盖。六例在原模型时限到达后重新请求并采纳新话。两例到阶段截止，无重发，实际补准备却缺少与超时记录的 actionType、eventSeq。3999 ms 两例通过。R:426–430 共八败两过。R19K 对照是不中断、首个收尾请求自身跨到截止点。3999、4000、4001、10000 四例均只发一次，后三例同一条结果带 WOLF_READY，关联 #9，#8 是故障。

`src/server/orchestrator.ts:2248–2261` 处理恢复时已超期的回复，未沿用 :2274–2287、2346–2357 对最终意见的补准备和记账。新增故障改变当前 seq，:1942、2311–2321 的判重允许再问。建议按同一份原决定只补一次准备并关联实写事件。保留有新提议才需跟聊、准备后可自愿补充、尚未发起请求时不记失败的区别。

**C-487 · 引擎拒绝后重选，恢复把请求和结果拆成两轮。** D69、NFR-16、AI-7、010 §2.6、AC-15。R19B 在 R 用 `table('DAY_SHERIFF_SPEECH',1,{skipFirstSpeech:false})`、种子 3。2 号先选 expose，引擎拒绝为 #27，再选 speak，在写入前抛一次。3999 ms 恢复，#28 采纳原话。4000 和 4001 ms 恢复，#28 系统短句、#29 超时。三例 `decisionOutcomeReport` 都为 #26 两次请求 unknown、#27 零请求却有结果，均缺 engine-rejected 和 reselect。先 kill 被映射拒绝，再 expose、speak 的 3999 和 4000 两例也拆开，#26 有三次请求。连续运行及只遇映射拒绝正常。R:424–428 五败五过，没有重复写入发言。

`src/server/ai/decision-delivery.ts:164–174` 跟进已落盘拒绝的版本，:69、`ai/agent.ts:238–245` 仍用首次窗口。重进后 `orchestrator.ts:1240–1261,1470–1493` 用新版本填写结果，丢失上次的局部标志。建议保留原决定序号与确已发生的拒绝、重选事实，独立核对新版本的行动资格。不能把新动作的事件序号改成旧序号。

**C-488 · 终稿已写入、尚未上总线时中断，续传仍漏上一句。** F18、FR-20、010 §2.2、AC-5、C-96。R19C 在 S 用种子 15 玩家 2，2 号过麦。3 号 #37 通过真实 SseOutputChannel 发 thinking、我、不同意，registry.submit 原调用成功后立即抛一次，来不及发 done。重进 runGame，阻住 4 号 #38 终稿，发 thinking 和 n 个增量，带原会话和 Last-Event-ID 37 请求流。两条 SPEECH 均只落一次。

| n | 同号恢复结果 |
|---|---|
| 196 | 持久化补出 #37 done，正文“我不同意” |
| 197、198、200、201 | 明示 SNAPSHOT_REQUIRED |
| 199 | 窗口从 38 开始，未要求快照、没有 #37，半句端处于 speaking“我”即进入下一席。S:2777 一败五过 |

`src/server/stream/bus.ts:248–269` 只把已见过总线终稿的草稿算入 lostDraft。此时 #37 在窗口内完全消失，且是最后的已提交版本。`src/server/routes/stream.ts:244–252` 又看不到同号草稿。建议结合仍可核实的已驱逐尝试与已提交发言，补同号终稿或要求快照。保留单帧已定稿去重和过麦不复活。此例验证 SSE 交接，未断言之后刷新也丢原话。

**C-489 · 已确定的失败在系统短句等待写入期间被改成等待超时。** D69、FR-35/46、NFR-16、AI-7、UI-5、010 AC-9/11/15、026 AC-6。沿用 R19B 的警上场景，拦截的是失败后提交的 SPEECH。R19D 两次 kill 均映射拒绝。R19L 用 SDK 本地响应按请求分别提供流式和普通 JSON，两次都记录 SCHEMA_ERROR。重进时没有新请求，#27 系统短句、#28 DEGRADED。未中断及 3999 ms 两组分别是 retry-fallback“这个动作不合规则”、invalid-format“回复格式不对”。4000、4001 ms 均变为 timeout，投影说明与复盘同样显示“等待超时”。R:425 和 :435 各两败两过。初试 R19G 使用只按 onDelta 区分响应的现有夹具，第二次实际为 PARSE_ERROR，四项在夹具断言先失败，不计为行为证据，已用 R19L 分开响应复核。

`src/server/ai/decision-delivery.ts:37–53,68–75` 连已经决定补位的失败也按普通待交动作过期。`ai/orchestrator-deadline.ts:143–150` 在截止后同样统一改为超时。建议只保留最终失败类别与标志并按原决定提交合法补位，及时清除正文、理由。已返回有效答复在写前过期仍须按 C-482/483 结算超时。

### 第十九轮共用实跑

全新独立评审，未参与实现。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，待审 `fb5ec76afadd01eb1aebd1ea9b7875d3751eccc0`，工作区、索引、未跟踪均空。010 和 026 均为 Implemented，前者直接前置 006 Reviewed，后者为 CR-021 既有交付修正，无直接 RFC。整批相对 main 合并基点 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c` 共 170 文件。上次待审 `e89d9d839151c8aae933c248d05c793b9f018f85` 为祖先，至本版共 13 文件，含上轮记录提交 c31667e。对照 010 §8.28、026 §4，实际产品增量是四个源文件、三个测试，另有两个 RFC 与索引。分别运行 `node scripts/review-context.mjs --base <合并基点> --previous <上版> --rfc <010 或 026>` 退出 0。核对上轮完整记录及片段、§8.117、8.120、8.201、8.203、8.215–218，按 D 级窄复核。涉及私密权限、决定是否生效及 SSE 协议，保留全量，扩查同因的写前和写后中断。

PRD 产品类型 game + web app。覆盖回合与结算、会话、键盘、桌面和移动视口及加载。纯网页交付、回合制、匿名单人会话，故商店认证、持续帧率、手柄、存档迁移、登录及账号资源、SEO、离线同步和关系库迁移 N/A。按 CR-031 实测本机 Chrome，未测其他浏览器、真机、读屏听感或单帧停留时长。无真实模型或云配音调用。

**本版引用（仅 C 级）无。** 以下为 010 和 026 本人同版实跑，除注明外退出 0。未用历史执行结果抵扣，原片段用于重建输入。

- `node scripts/review-sandbox.mjs prepare 2` 初次因 .git 锁 EPERM 退出 1，获授权后成功。根目录 `C:/Users/10713/AppData/Local/Temp/howl-review-P5Tfqb`。A = full 仅原版，P = probe 专项和变异。两个同版 detached 工作树。三处文件 SHA-256 `9bb5433146e2616f5a526e2cc7194a1ee878d82e1f80ff33c23dc30f3fdfd518`，索引 `469fbad3787fec9466475fb282247a1f889ae720e5f4ddcd76bc1e5e338b20f0`。各自运行 `pnpm install --frozen-lockfile --offline`，各复用 281、下载 0。HOWL_DIAGNOSTICS=0，独立 node_modules、输出及 TEMP/TMP = 各树 node_modules/.tmp-review。Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1、Chrome 159.0.8154.113。HOWL_PYTHON 指 Codex 配套 3.12.16，进程 PATH 前置 howl-026-av-9.0.2-b449，ffmpeg 与 ffprobe 9.0.2，aac 和 libmp3lame 可用。仅 A 使用浏览器端口，4179、4180 起初均空闲。
- A 的 `node scripts/verify-skills.mjs` 21 项一致，`node scripts/trace-check.mjs .` 返回 0 failure(s), 15 warning(s)，包含 F60、65 跨 RFC，警告数与上版相同。`git diff --check e89d9d8 HEAD` 通过。
- A 全量前，P 初始、变异恢复后、最后补测恢复后，分别执行 `pnpm exec vitest run <以下 18 文件>`，四次均为 `18 passed (18), 320 passed (320)`。文件为 `tests/server/llm/{agent-decision,wolf-chat-restart,wolf-chat-decisions,commit-deadline,release-inflight,decision-delivery}.test.ts`、`tests/server/{orchestrator-wolf-ready,stream,stream-privacy,stream-source,batch-cancel,truth-guard,orchestrator-streaming,decision-outcome,replay-sources}.test.ts`、`tests/client/{stream-recovery,event-panel}.test.tsx` 与 `tests/client/use-stream.test.ts`。逐个传实际路径。
- A 独占 `pnpm verify`。pnpm test 145.4 秒，客户端 64 文件 672，单元 162 文件 1821，工程 13 文件 124 全过。lint、format:check、typecheck、build 退出 0，All matched files use Prettier code style!。引擎行 1132/1165 = 97.16%，分支 897/996 = 90.06%，语句 96.23%，函数 98.97%。产物与健康检查通过，dist SHA-256 `3737684d36823124c609006d2a2f57fa0ee4ddaa4fa15bfd79df82cbbb42d75f`。独占 `pnpm exec playwright test -c playwright.perf.config.ts` 5.5 秒，3 passed，含五次冷启中位数 ≤2 秒。`pnpm test:e2e` 183.5 秒，145 passed (3.0m)，含桌面、移动视口、播报与回退。NO_COLOR 被 FORCE_COLOR 覆盖，仅影响颜色。
- A 设置 HOWL_FAKE_AI=1 后运行 `pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self`，成 10 / 败 0，逐查 game-42 至 game-51 各恰一次 GAME_ENDED。

### 第十九轮双向复核及探针

A 全量通过后才在 P 添加临时用例或变异。每次备份待审字节、检查注入与原文不同并读回复核。以 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <文件> -t <标题>` 运行，M19 用 client。每次 finally 校验注入未变，再从备份还原并复核完整 SHA-256。标题过滤未选中项不计。R18A/I/B/C/G/H 为上轮原片段逐个重跑，分别 7、7、3、6、3、2 过。

| 原项 | 本版复现与结论 | 退化断言 |
|---|---|---|
| C-482 | 关闭开场漏报。R18A 可控 Date 与 I 实际触发定时器，种子 3 玩家 1，4 号只请求一次，4000→15000 ms 配置不续期。模型或阶段到点及落盘时到点均为 #2 timeout，连续 1、授权提示一份、复盘 [2]，无旧文和旧理由。提前 1 ms 或写后才到点则只采纳一次 | M01–03、11、18 |
| C-483 | 关闭原映射拒绝问题。R18B 在 #26 两请求，3999 ms 采纳 #27，4000/4001 ms 系统 #27 和超时 #28，均有 mapping-rejected。引擎拒绝另见 C-487 | M04 |
| C-484 | 关闭总线已发 done 的原路径。R18C 的两端均持游标 37，下一席有 196、197、198 个增量时各得一份终稿“我不同意”，已收齐端对象不变。199、200、201 均要求快照 | M05–07、19 |
| C-485 | 关闭。R18G 首夜 4 号先失败 #2、8 号后失败 #4 均为第 1 夜，回放首夜。2 号非狼无提示。R19F 的首夜、后续边界和无证旧片段 5 过 | M08 |
| 上轮建议 H | R18H 同号 #40 总线与已提交记录并存，冷开与游标 39 均为村民 0，获权狼席各 1。P1 已补永久测试 | M09–10、13 |

R 原 a5d5f08d97d1，R18A、I、B、G 注入分别 d2d912267dde、fca1f7769cbb、ee8e65c77768、2d3bf7b98e39。S 原 ac3a42de92da，R18C f0723b0bf5d9。P1 原 380c12ad40e5，R18H 8dcd062f0858。E 原 403b7cb33644。R19A、B、C、D、E、F、G、J、K、L 依次为 59414b484508、83281751be93、0fa545ee1cc3、09ddf35b8996、2cefb3897720、b95577c853be、86cf5abb4b28、f1da7c49c05e、88cf3fd77472、58e3ee391705。已复算并移交仓库外 `f-new-repros-fb5e` 的合成片段、HOWTO 和 MORE。R19A、E 有重叠。

下表单处变异均退出 1 且命中目标。M05、08 恢复上次提交该文件的单项差异，其余是唯一字面替换。固定回归均在 P 前后 320 项中，M02 用 R18A，变异前后另跑 7 过。

| 编号 | 变化与 SHA-256 前缀 | 实际失败 |
|---|---|---|
| M01 | decision-delivery 到期回调直接 close，2d59031e1b6e → 0219a97d0124 | G 狼聊总时长 :357–363 三例 0 故障、unknown |
| M02 | 同文件读时到期直接 close → 35f1cbfdd177 | R18A:467–470 两例 unknown、无提示与复盘 |
| M03 | orchestrator 忽略已到期的待交付回复，a0a58f387e73 → 68c803338e6b | G:357 三例漏故障 |
| M04 | decision-delivery 删到期幂等返回 → 7412d0a5caa1 | G:314 到点和超点只剩 fallback |
| M05 | bus 回退，6d3822cea1d6 → ebc35a0e0764 | S 断在上一句首字 :2721，198、199 均缺 done |
| M06、07 | bus 分别撤回缺终稿要求快照 → af480c80df7b、仅看窗口内草稿 → 64897ab8d677 | S:2721 分别漏 199、198 |
| M08 | event-date 回退，1ef760b7e58e → 2c5cfc270836 | G:366 三例首夜变时间未知 |
| M09、10 | stream/committed 分别撤回总线和已提交权限过滤，b8d7f6b3272a → e0f53942de3b、00e9f843b2fd | P1:272 总线和对局记录同号，村民多见 #40 |
| M11 | orchestrator 对已准备席也报恢复超时 → d71735bfb651 | R 准备后跟聊到期 :116，4、8 号均多出故障 |
| M12 | 同文件去掉取消时的草稿撤销 → 8c7347aa49a5 | batch-cancel:163 仍为 speaking |
| M13 | routes/stream 去实时权限检查，598fd6b317e0 → 26bf5a67bc44 | S 出站原因 :1868 出现 NIGHT_WOLF_CHAT |
| M14 | 同文件允许已过麦草稿 → 3cb30a1858e0 | S 半句草稿后直跳 :1309 草稿复活 |
| M15 | bus 快照放行缺头草稿 → ae1b773faf3b | S 边界 199/200/201 :2495 多出增量 |
| M16 | routes/stream 快照重开不补同号草稿 → bd67f0f5f769 | S 种子 15 同序号重选 :2098 缺“不是” |
| M17、18 | orchestrator 分别把取消和未开始都记故障 → 3562dcb41d8e、c166fcde7b9e | W 狼聊取消 :712 两败、临界未发请求 :796 多故障 |
| M19 | use-stream 对同号 done 取消幂等，0441f52044fa → 7c42e5bb7743 | use-stream C-481:502 重复终稿对象被替换 |

### 第十九轮逐条验收

O = tests/server/orchestrator-streaming.test.ts，L = tests/server/llm/，V = tests/client/use-stream.test.ts，U = tests/client/stream-recovery.test.tsx。核对 TEST-STRATEGY 010，计划所列 L/client 的部分请求与输出断言实际在 L/request 与 L/client-output。无关旧项不重复人工探索，原依据见索引 §8.215–218，下面的正式测试均在本版全量内。

| AC | 本版核对、退化断言与缺口 |
|---|---|
| 1 | unverified。O:488 断言 thinking 在首个 delta 前，V:75、121 验首字时刻。按 D-6、C-93、M-2 缺真实 API 同局连续 ≥30 次从浏览器收首帧至进度可见的 p95 ≤2 秒证据 |
| 2 | 通过所测路径。O:488 验两次增量、同序号终稿，L/client-output 验提取。R19J 在 S 使用 SDK 本地逐字输出与真实 SseOutputChannel，50 个前缀逐一匹配、终稿为 #37 speaker，1 过。M16 验重说否定词 |
| 3 | unverified。与 AC-1 同口径，完整发言 p95 ≤20 秒没有真实样本，不以 Chrome 首屏或替身耗时代替 |
| 4 | 通过。O:488、984 及 orchestrator、V、galgame-stage 验六相位思考和正文状态切换 |
| 5 | 失败 C-488。S:338–488、881、1264–1578、1919–2729 与 U:861 验三类发言、过麦、关联、补快照和重说。M05–07、14–16、19。仍缺已提交但未发 done 的 199 个增量边界 |
| 6 | 通过。S:178、189 枚举切点及逐字节还原中文，L/client-output 检查转义 |
| 7 | 通过所测时限路径。O:520、598、672、703、938，L/commit-deadline 校验较早截止、短句仅一次、取消与迟到。原因误报见 AC-9 |
| 8 | 失败 C-486。L/request:209、221、284 验去重、取消、超时不重试。batch-cancel、W 验可恢复错误、重选和原预算。收尾重开未被现有断言拦住 |
| 9 | 失败 C-489。app:174、229、257、O:873、G:357–366 验首次来源、独立序号与白话。R19D、L 证实补位等待中原因被改写 |
| 10 | 失败 C-486。O:520、L/commit-deadline-batch、decision-resume 验后续推进、已投票和补齐，脚本十局均终局。R19E 超时后仍追加同席新意见 |
| 11 | 失败 C-489。replay-sources:102、159、238、263、299、392 及 W:655 验原序号、默认票、未知和私密原因，R19D、L 的 #28 复盘误报 |
| 12 | 所测通过。O:634、1241，S:1151、1729、1762、1793，decision-outcome:313、W:712、G 和 R18A/I 验三次仅一次提醒、第四次仍尝试、成功清零和授权恢复。M09–11、17–18。未量化 C-486 额外成功对连续次数的影响 |
| 13 | 所测通过。O:984、1054、1140、1195，batch-cancel:132、340，project/speech-source 与 voice-pack-route 验同文、原序号、系统归属、撤销和不播报，M12、14–16 |
| 14 | 所测通过。S:1027、1087、1119、1579、1763、2602，P1、project/night-visibility、truth-guard、spectator 验逐席、异会话、误标、观战和真相边界。M09、10、13，R18G/H、R19E |
| 15 | 失败 C-486、487、489。decision-outcome:99、197、215、266、292，G:210、314 与 W:579–655 核对用量、重选、未知、最终原因和脱敏。R19A/B/D/E/K/L 复建有无中断的同输入差异。预期 6 实际 7 次请求，部分拒绝后 2 或 3 次尝试未挂上最终事件，格式故障变超时。R19L 两次耗时均为虚拟时间 0 ms，未提供用量，未用来估计真实耗时或费用 |

### 第十九轮五维结论与收尾

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-486 至 C-489。将写入前后两个中断点及相邻截止点纳入永久回归 |
| 规则 | FAIL | NFR-9/16、D69、AI-3/7、UI-5。保留原决策的超时、拒绝与既定失败类别。沿用 C-96 补断点，不改玩法 |
| 安全 | PASS | 已测授权、同号双来源、异会话、诊断和身份保护均通过。保留 P1 对两层过滤的断言 |
| 性能 | NEEDS WORK | C-486 额外模型请求。首屏和脚本通过，真实 NFR-1 两项未验证 |
| 可维护性 | NEEDS WORK | 收尾提交和恢复的逻辑分散，建议共享按结果收尾的分支。orchestrator 2464 行和 stream.test 2729 行延续 STYLE-6 偏离，已见 §8.28。建议按职责拆开，既有 ARCH-2 见 §8.216，历史 C-90 至 C-95 非阻塞项未据此关闭 |

符合 SUBAGENT-REVIEW §3 双副本条件。A 先完成全量且未变异，P 全部恢复后专项通过，省去第二次全量。两树分别核查 `git status --porcelain --untracked-files=all --ignored` 和原件 `node scripts/review-sandbox.mjs verify <根>`，三处版本、清单、源字节和索引不变。A 的 coverage、dist、node_modules、test-results 各 1、108、18399、81 个文件，P 仅 node_modules 16839 个文件，核对本轮日志、构建、截图及缓存归属。以产物摘要 `cde0898486a9f2ee501b80dbc6bcadaa7f3f74723169701daf2a244e24c799bd` 执行 cleanup。Git 登记已撤，Windows 残留目录退出 1。复核独占路径和锁，不跟随联接清点，两树仅余 node_modules，各 354 个目录、675 个内部目录联接、0 文件。按约定整体送回收站并核对原位置，finish 退出 0，removed=true。锁、临时路径消失，原件 HEAD、状态及待写三份原文件摘要复核无异。

## Round 20 -- 2026-12-27

**Changes requested · High。** C-486 至 C-489 的原场景均已通过正反验证。把中断点移到已写入故障或动作、尚未处理完本次决定的位置，同局重进会多问狼队一次，或漏掉代发原因，甚至把有成功穿插的失败算成连续三次。真实模型 p95 未验证。

### 第二十轮阻塞与复现

下文 R = `tests/server/llm/wolf-chat-restart.test.ts`，E、Q、D 依次为同目录 `decision-resume.test.ts`、`decision-reentry.test.ts`、`decision-delivery.test.ts`。S、P、W、O 分别是 `tests/server/` 下的 stream、stream-privacy、orchestrator-wolf-ready、orchestrator-streaming 测试，V 是 `tests/client/use-stream.test.ts`。临时断言行号按只追加该片段计算。均用同一服务进程、本机 SDK 的 fetch 替身和一次性中断。未模拟服务器进程退出。

#### C-490 · 写入收尾故障和补准备之间中断，会再问同一席

依据 NFR-9/10/16、D69、AI-3/7、§2.3、§2.6、AC-8/10/15。C-486 原来拦在模型已有有效回答、提交准备之前。此处第一次请求本身已超时，中断在处理这个超时的过程中。

1. R20J 在 E 经 POST /api/games、POST /play 与同会话 GET 建立种子 3、玩家 2 的模型局。GameLoop 限一步，阶段 10000 ms，模型 4000 ms。1、4、8 各说“先刀五”。1 号的最终准备请求基于 #7，返回时将时钟推进到第 4000 毫秒。
2. 在 registry.appendEvents 追加 #8 DEGRADED 后或 recordDecisionOutcome 记完超时后抛错一次。第 4001 毫秒重新 POST /play。没有新发言，座号序列却由 [1,4,8,1,4,8] 变成 [1,4,8,1,1,4,8]。重问时给出的“重新决定刀九”成为 #9，#11 才准备。前一断点的 #7 结果为 unknown，后一断点的 #7 虽为 timeout，仍缺实际动作关联。村民 GET 不见狼聊。
3. 若在追加 #8 故障**之前**抛错，重进只写准备，超时和关联丢失。连续运行、实际补准备提交前和提交后中断三种对照均只有一次最终请求，#8 超时与 #9 准备对应。E:580–581 三败三过。
4. R20B、K 在 R 分别用非狼玩家 2 和狼玩家 1，经 runGame 增加在 recordDecisionOutcome 之前中断的对照，各四败三过。后者 4 号 #6 决定、#7 故障，异常重问后 #8 出现“再刀九”。两组均进到 NIGHT_WOLVES。R:429–431、430–432。

`src/server/orchestrator.ts:2045–2112,2244–2254,2324–2360` 分步写故障、结果和待准备标记。重进时 `ai/wolf-chat-progress.ts` 只恢复已读请求版本，故障改变 seq，:1959 允许重新询问。建议在写故障前保留本次最终决定的最少信息，使写故障、记结果与补准备可幂等恢复。只在真实新消息改变讨论时重新判断跟聊，继续保留取消、未发请求和已准备席的边界。

#### C-491 · 生效动作与结果分步保存，重进会漏掉原因、漏报或误报

依据 FR-35/46、D68/69、NFR-10/16、AI-7、UI-5/8、010 AC-9/11/12/15 与 026 AC-6。影响玩家的故障解释、回放、连续计数及服务端请求归属。

- R20G 在 Q 用真实 /play 与 GET，种子 3、玩家 1，警上 2 号从 #26 决定。两次 kill 均不合规则或两次 SCHEMA_ERROR，系统短句 #27 写入成功后立即抛错一次。4001 ms 后再进，3 号正常发言占 #28。#27 仍是 system，缺 DEGRADED，局内详情和回放降级列表均为空。两次请求变 unknown。若改在追加故障事件后中断，原因仍在，SSE 补发该事件却缺 consecutive，结果仍为 unknown。正常原话和引擎拒绝后重选完成时也测了动作及结构化理由刚写入两处，已生效的 #27 或 #28 均与 #26 请求失联。未断和写完结果后中断均正常。Q:571–575 八败八过，2、3 号各只写一条发言，重放局面一致。
- R20A 在 R 单独复核两次非法动作，额外在调用终稿输出时抛错。系统短句刚落、调用输出、追加故障后均漏记，写前、连续、写完结果三项对照通过。R:430–433 三败三过。
- R20F 在 R 从 DAY_SHERIFF_SIGNUP #15 开始。玩家 1，2、3、4 号各两次非法，之后均成功。2 号已提交默认不上警 #16 或已追加 DEGRADED #17 时中断，10 ms 后恢复。两例的结果总数都是 2，warned=false。前者复盘仅 [18,20]，后者复盘有 [17,19,21] 但连续值为 [缺失,1,2]。对照均为 [1,2,3]，成功后连续 0、累计 3、warned=true。
- R20L 同一阶段，2、4、5 号各两次非法，3 号成功上警。#18 成功或 #19 理由刚落时中断，10 ms 后该成功被记为 unknown。授权补发连续值从 [1,1,2] 误变 [1,2,3]，warned=true。F、L 在 R:423–426 各两败三过，分别核对 6、7 次实际请求。未断、动作写前及结果写后三组正常。

`src/server/store/game-registry.ts:275–356` 只对狼聊特定动作同时写入结果。其余决定在 `src/server/orchestrator.ts:1094–1147,1402–1512` 先送动作，后经 :873–892、922–984 追加明细与账本。已提交的席位在重进时不再处理，`ai/decision-outcome.ts` 按结果计算连续值。建议在动作生效时同时保留可按原决定和实际事件序号恢复的结果与故障分类，在下一次行动及读视图前完成缺项。成功、取消、未知与补位要分开，保持原可见范围，不再次提交动作或按短句猜原因。

### 第二十轮共用实跑

独立新上下文，未参与实现。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，待审 `da577ca04522617e056b7793e4827a73b3948d08`。HEAD、索引、未暂存和未跟踪核对干净。010、026 原状态 Implemented，直接前置分别为 006 Reviewed 及无（CR-021 交付修正）。最大轮次 19、9。与 origin/main 合并基点 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c` 共 171 文件，上版 `fb5ec76afadd01eb1aebd1ea9b7875d3751eccc0` 为祖先，增量 18 文件，含 bec84f0 的上轮记录。核对 010 §8.29、026 §4 与实际差异，产品为 7 个服务端文件、6 个测试。两次 `node scripts/review-context.mjs --base <基点> --previous <上版> --rfc <010 或 026>` 退出 0。核对 §8.117、120、201、203、215–219 和上轮原始片段。以 D 级窄复核重跑全量，涉及权限、不可逆决定、共享状态与 SSE。扩查提交后的中断和并行席位。未改变旧裁决。

产品为 game + web app。覆盖回合推进、局面重放、匿名会话、权限、键盘和两种视口。纯浏览器回合制、单人无账号，商店认证、实时帧率、手柄、存档版本、账号资源、SEO、离线同步及数据库迁移 N/A。按 D67 用本机 Chrome。未测其他浏览器、实体手机、读屏听感、单帧时长、真实模型或付费云配音。

**本版引用（仅 C 级）无。** 下列均为本次本人实跑，除单列失败和变异外退出 0。本机合成片段、分组摘要与原始日志保存在仓库外 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-da57-evidence/`，见 HOWTO.md、full.log、各 R/M 编号日志及 *-results.log。上轮片段仅作为输入，按上版原文件拼接校验九个摘要均一致。

- `node scripts/review-sandbox.mjs prepare 2` 建立 `C:/Users/10713/AppData/Local/Temp/howl-review-EDUtvT`。A 为 full 只跑原版，P 为 probe。首次 .git 锁和两次 pnpm 注册链接均报 EPERM，改在获准的环境建立并分别运行 `pnpm install --frozen-lockfile --offline`，各复用 281、下载 0。沙箱中的副本 Git 读取一次失败，另一次报告所有者不同，改在创建工作树时的环境完成 Git 检查，未修改全局设置。
- HOWL_DIAGNOSTICS=0，独立 node_modules、缓存和产物，验证 TEMP/TMP 在各自 node_modules/.tmp-review。Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1、Chrome 159.0.8154.113、HOWL_PYTHON 指 Codex 3.12.16，PATH 前置 howl-026-av-9.0.2-b449，ffmpeg/ffprobe 9.0.2，aac、libmp3lame 可用。4179、4180 起初空闲，只有 A 跑 Chrome。
- A 的 `node scripts/verify-skills.mjs` 21 项一致，`node scripts/trace-check.mjs .` 输出 0 failure(s), 15 warning(s)，含 F60、65 跨 RFC，`git diff --check fb5ec76 HEAD` 通过。
- A 全量前、P 变异前、恢复后及追加复核再恢复后分别跑 `pnpm exec vitest run <20 个文件>`，四次均为 `20 passed (20), 411 passed (411)`。传入 `tests/server/llm/{agent-decision,decision-delivery,decision-reentry,decision-resume,wolf-chat-restart,wolf-chat-decisions,commit-deadline,release-inflight}.test.ts`、`tests/server/{orchestrator-wolf-ready,stream,stream-privacy,stream-source,batch-cancel,decision-outcome,truth-guard,orchestrator-streaming,replay-sources}.test.ts`、`tests/client/{stream-recovery,event-panel}.test.tsx` 和 `tests/client/use-stream.test.ts` 的各实际路径。
- A 独占 `pnpm verify`。pnpm test 157.9 秒，客户端 64 文件 674，单元 163 文件 1904，工程 13 文件 124 全过。lint、format:check、typecheck、build 退出 0，All matched files use Prettier code style!。引擎行 1132/1165 = 97.16%，分支 897/996 = 90.06%，语句 96.23%，函数 98.97%。产物与启动检查通过，dist SHA-256 `ba6264f99d7eddec30cb20ebe84c5be51047029983e39b2bd6d336777787b78c`。`pnpm exec playwright test -c playwright.perf.config.ts` 5.7 秒，3 passed，含五次冷开中位数 ≤2 秒。`pnpm test:e2e` 187.4 秒，145 passed (3.1m)。NO_COLOR 覆盖警告仅涉及颜色。
- A 的 `HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self` 成 10 / 败 0，逐局核对 game-42 至 game-51 各一次 GAME_ENDED。

### 第二十轮双向复核及探针

A 完成以上检查后才在 P 同版实跑、注入和恢复。命令 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <路径> -t <标题>`，V 用 client。过滤掉的测试不计。每次按原字节备份、单处注入、读回比对，finally 复核待撤字节、还原并核对 SHA-256。下列前缀对应原文件及变化后的文件。正式测试前后由 411 项覆盖，临时用例另跑变异前后。R19G 按上轮 MORE 剔除，改用 R19L。

| 上轮问题 | 本版原复现 | 反向验证 |
|---|---|---|
| C-486 | 关闭原写前路径。R19A、E、K 分别 10、5、4 过。3999 ms 采纳，4000、4001 和阶段到点按原请求结算，#7 超时对应 #8 故障、#9 准备。E 的连续、3999、4000、4001 各 6 次，阶段已到 4 次。故障写入之间另见 C-490 | M01、02、09–11、22、28 |
| C-487 | 关闭原写前路径。R19B 10 过。引擎拒绝 #27 后，原 #26 两次请求和重选对应 #28 采纳或 #28 代发、#29 超时。叠加映射拒绝时为三次同一决定。R20D 并行上警 3 号 12 过，跨版本仍归 #15 | M03–05、12、32 |
| C-488 | 关闭。R19C 6 过。持游标 37 只收到“我”时，下一席 196 增量补到“我不同意”，197–201 显式要求快照。正式 S:2891 的前句帧数不同，196、197 可直接补发，198–201 要求快照 | M17–21、24–27 |
| C-489 | 关闭原写前路径。R19D、L 各 4 过，正常、3999、4000、4001 都保留 #27 代发、#28 故障，双非法为 retry-fallback，双格式为 invalid-format，详情和回放一致。R19L 两次 SCHEMA_ERROR 的虚拟耗时均 0 ms，未提供用量。写后缺账另见 C-491 | M07、08、33、34 |

R19F 首夜与旧记录日期 5 过，R19J 的 SDK 逐字样本 1 过。R 原 a5d5f08d97d1，E 原 8be713f1df06，Q 原 6dd9f45617a0，S 原 11c9697c7fe6。R19A/B/C/D/E/F/J/K/L 注入后依次为 59414b484508、83281751be93、2cdac127122f、09ddf35b8996、ea19f4150f83、b95577c853be、4d697262b65c、88cf3fd77472、58e3ee391705。R20A/B/D/F/G/I/J/K/L 依次为 76f30a2a8e45、d5c49f971f4f、d52d6afe6706、37e91d34297a、8d3b9687a886、1ca4dbc3ed9c、c895c7679283、ed2687a0815b、0bdaa215012a。试制 R20C 的原型拦截在四个 saved 分支未命中，R20H 的时钟变量作用域错导致 UNKNOWN，均不计，已用 G 和 J 分别复核。

下表除 M06 与 M29–31 外，均退出 1 且命中预期断言。原文与替换见校验记录。M06 原先仅移除已裁剪草稿的序号判断，正式测试只有两个键，没有触发裁剪，仍绿。另测 M25 和 M26 分开核实两个分支。

| 变异 | 注入与 SHA-256 前缀 | 实际退化 |
|---|---|---|
| M01、02 | orchestrator 546578ab23b0 去恢复后的补准备 → 589ba8f4b2e7，game-registry 277838598be6 不关联准备 → e3dcad27b207 | E:288 额外一个 1 号请求，:305 缺 WOLF_READY 和实际序号 |
| M03–05 | orchestrator 分别用新版本及忽略拒绝 → 83da7292197c、1f2ba5ba7380，decision-delivery 9a8ac81c1926 不记重选 → c1382a4dbd2a | Q:183 变两行，:196 分别丢 engine-rejected、reselect |
| M06、25、26 | bus 229a4e6251c3 去已裁剪序号 → f74f812810ba，仅看有终稿草稿 → d8dcac231615 | M06 S:3138 仍过。M25 S:3138 返回 200 帧而应要求快照。M26 重用 M06，R20I S:3516 合成 201 个不同键并证实 199 号已裁剪，返回 200 帧，前后各 1 过。仅为总线测试 |
| M07、08 | decision-delivery 到期丢已知失败 → c1c7668cb087，orchestrator-deadline 70c343a59e6b 不读已知失败 → 4cdf3cb0ab66 | Q:184 双非法、双格式分别改成 timeout，后者单独复测亦红 |
| M09–11 | decision-delivery 去已发言标记 → 179e40e8c1d5，game-registry 去动作结果 → 649a0dd8fb8b，decision-delivery 去待补准备 → e36503561ea9 | D:70–78 最终意见 1 变 2、采纳变 unknown、故障请求 2 变 4 |
| M12 | meta-store b4dd98730bce 取消进度版本校验 → 72b0fe3e11e9 | D:145 其他版本误取决定 |
| M13–15 | routes/stream d67b4cdd67ea 分别去实时、历史权限 → 35954eb2154e、07c6cc25e104，stream/committed b8d7f6b3272a 去已提交权限 → 8255361c2b29 | S:1868 私密阶段出站，P:272 两层分别多出 #40 |
| M16、17 | orchestrator 不撤销取消草稿 → 4a7d95b5d42e，use-stream 0441f52044fa 不拦重复终态 → 31a9322cfa67 | batch-cancel:163 仍在 speaking，V:502、546 同号终稿对象改变 |
| M18–21 | routes/stream 去同号草稿 → edb20117aae9，bus 混同单帧与草稿 → 3fb0cde4a44f，routes/stream 无条件补同号 → 59e3d209c64f，bus 放行缺头 → cfcbfd796a30 | S:2098 少“不是”，:3321 单帧误报快照，:3322 重复终稿，:2495 送出残稿 |
| M22–24 | orchestrator 已准备也记故障、取消也记故障 → 42ea99e738f7、0dcc1232f88d，routes/stream 去迟到终稿去重 → 1be5dc3321f9 | R:116、W:712 各两处多报，S:3215 同号终稿两条 |
| M27、28 | 重用 M25、01 | R19C S:3552 仅 199 退回 speaking“我”，前后 6 过。R19E E:575 两次到点重问，前后 5 过 |
| M29–34 | M29–31 误把临时标题交给 Q，36 跳过，退出 0，无效。改用 R 重做 M32–34，重用 M03、07、07 | R19B:424 五败两行，R19D:425、L:435 各两败误报 timeout。恢复前后原版分别 10、4、4 过 |

### 第二十轮逐条验收

L = tests/server/llm。已对照 TEST-STRATEGY 对应小节，计划中 L/client 的部分重试和提取检查分布于 L/request、L/client-output。以下正式断言均在本版全量内，不重复无关人工探索。

| AC | 本版断言与结论 |
|---|---|
| 1 | unverified。O:488、V:75、121 验先有 thinking 和首字时刻。依 NFR-1、§6、C-93、M-2，缺真实模型同局连续至少 30 次浏览器收首帧至可见进度 p95 ≤2 秒 |
| 2 | 所测通过。O:488、L/client-output 和 R19J 验 50 字逐个前缀、署名及引擎 #37 终稿，M18 验重说不丢否定词 |
| 3 | unverified。同 AC-1 口径的完整发言 p95 ≤20 秒未测。首屏和无界面对局不能替代 |
| 4 | 通过。O:488、984、orchestrator、galgame-stage 与 V 验六阶段调用前思考及正文分态 |
| 5 | 所测通过。S:338–488、881、1264–1578、1919–2729、2891–3504，stream-recovery:861、898 与 V:516 验三种终稿、快照去重、过麦和废稿。R19C、M17–21、24–27。尚未生成故障的缺失归 AC-7/9 |
| 6 | 通过。S:178、189 枚举切点逐字节还原，L/client-output 验转义 |
| 7 | 所测截止路径通过。O:520、598、672、703、938 与 L/commit-deadline 验较早截止、短句、迟到、过麦和取消。R20G 的双非法与双格式错走同一提交路径，写后恢复可缺故障，见 AC-9。未对超时短句单独注入写后中断 |
| 8 | 失败 C-490。L/request:209、221、284，W、batch-cancel、Q 验重试和重选上限，R20J 的最终意见到点后仍有新请求 |
| 9 | 失败 C-491。app:174、194、229、257，O:873 与 Q:183–245 核对首次来源、默认及说明。R20G 已写 #27 却缺 #28 和原因 |
| 10 | 失败 C-490。L/commit-deadline-batch、E 和十局对照验证已投、补齐及推进，R20J/K 仍采纳不应出现的新发言 |
| 11 | 失败 C-491。replay-sources:43、159、238、263、299、392 核对关联、旧记录和未知。R20A/G/F 重进可漏降级轮次 |
| 12 | 失败 C-491。decision-outcome:313、V:270、328，S:1151、1729、1763、1793 与 W:712 验权限、连续、成功清零和取消。R20F/L 三次漏报及间断误报 |
| 13 | 所测通过。O:984、1054、1140、1195，project/speech-source、batch-cancel:132、340、voice-pack-route 验同文、六阶段、原序号及不播报，M16–18。R20G 的 #27 仍为 system，缺故障另列 |
| 14 | 所测通过。P、S:1027、1087、1579、1763、2602、3419，project/night-visibility、truth-guard、spectator 与 R20J 验逐席、误标、异会话、观战、真相、冷开和断点。M13–15 |
| 15 | 失败 C-490、491。decision-outcome:118、147、161、281，Q、E 与 W 核对脱敏、用量、尝试、拒绝和取消。R20J 多一次真实请求路径的本地调用，R20G 已知双格式失败与结果脱节，R20D 的写前对照正常。未推算实际费用 |

### 第二十轮五维结论与收尾

| 维度 | 结论 | 发现及建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-490、491。在动作与故障处理各步保留可恢复的决定归属 |
| 规则 | FAIL | AI-3/7、UI-5、NFR-9/10/16。按实际已生效事件核实，不增加预算或改变结算规则。无新引擎分支待裁决 |
| 安全 | PASS | 受测授权、异会话、诊断隔离均过。补偿逻辑仍须沿用逐席过滤及脱敏 |
| 性能 | NEEDS WORK | C-490 额外请求。首屏通过，真实 NFR-1 未验证 |
| 可维护性 | NEEDS WORK | 建议按提交、故障、准备三步共享恢复判断。S 3504 行、orchestrator 2467 行、Q 446 行，§8.29 已披露超长。STYLE-6 要求拆分，建议先拆新增测试。S:3129 标题提裁剪但仅建两个键，建议固化 R20I。历史 C-90–95、§8.216 ARCH-2 偏离未据此关闭 |

按 SUBAGENT-REVIEW §3 双副本规则免第二次全量。P 全部恢复后最后一次专项 411 过，A 保持原版。两树 `git status --porcelain --untracked-files=all --ignored` 仅有预期产物。原件 `node scripts/review-sandbox.mjs verify <root>` 初传正斜杠被拒，改用 prepare 原始路径退出 0。三处 HEAD、清单、字节 SHA-256 `2d035098181cef4f2ff2a607a8cdf9cecc8a233cee9ddd5d3171eece204dbdcd`、索引 `788a0c3cfae334f8f7b00534beb9de65d347306bd02ce83b9594cf4027db509c` 与初始一致。A 的 coverage、dist、node_modules、test-results 分别 1、108、18397、81 文件，P 仅 node_modules 16812 文件。核对构建、截图、十局和缓存归属，以 `6c3d4c67378583791424528ed9450182ebb2d85f2e97491802991856addbe0d7` 运行 cleanup，登记已撤，Windows 目录残留退出 1。复核锁、清单和绝对路径，不跟随链接，两个副本仅余 node_modules，各 354 目录、675 内部目录联接、0 文件。整体移入回收站并核实各自原位置，finish 退出 0、removed=true，临时根及锁均已消失。落盘前核实原件 HEAD、工作树及三份文档摘要未变。

## Round 21 -- 2026-12-27

**Changes requested · High。** C-490、491 的原复现与回退验证均过。在同局中断后，玩家仍可按准备或发言。这个操作会清除尚未结算的狼聊超时，有时还会让同一席再改一次意见。并行上警的主动取消在特定中断与超时组合下会被误判为第三次失败。

### 第二十一轮阻塞与复现

下列用例均在同一进程和同一内存存储中实跑。原生 HTTP 路由经 Fastify inject、GameLoop、真实编排及本机 SDK 的 fetch 替身执行。种子 3，模型预算 4000 ms，受控时钟。区分两种事实。**正常连续运行及单纯重新连接没有在这些样本中触发问题。** §6 要求注入中断、取消、超时与恢复，§8.30 承诺同一存储生命周期内重入。H、Q、N 沿用 C-490 的推进中断条件，之后由玩家使用现有操作。F、P 还需注入一席主动取消。没有把网络断开等同于服务端推进抛错，也未模拟进程重启。

#### C-492 · 玩家先按准备再恢复，已超时的最终请求会再发一次

010 AC-8/9/10/11/15、026 AC-6。按 NFR-9/10/16、FR-35/46、D69、AI-3/7、F19、UI-5，重试不能增加总预算，实际失败及补位应能查到。本项只追究原决定漏报或重问。玩家提供了新发言时，允许处理新信息。

1. R21H 在 W 末尾追加。POST /api/games 选择狼玩家 1，/turn、/play，阶段长 100 秒。第 16 秒用最新 GET 版本发“建议五号”，4 号回应“认可五号”，最后一条理由为 #6。第 31 秒启动 4 号最终请求，挂起至第 35 秒确认 TIMEOUT。所有按准备的时点均在 UI 的 30 秒限制之后（GameFooter.tsx:205–212、NightAction.tsx:120–155）。测的是动作路由与回执，没有手点浏览器制造故障。
2. 追加故障或写结果前中断一次。第 35001 ms 玩家只 POST /actions 提交 WOLF_READY，再 POST /play。请求序列中多出一次 4 号，#6 只有 TIMEOUT 尝试，结果 unknown。#7 为真人准备，#8 是重新询问后采纳的“改刀九”，#10 才为 4 号准备。GET 的局内提示、committedMessages 的故障和复盘 degraded 均为空。若中断在故障或结果写后，或在补准备提交前，则 #7 已有故障，#8 真人准备，#9 仍采纳了新刀口，原结果缺实际准备关联。
3. 依次测连续、追加前后、记结果前后、补准备前后，各在请求中、重进前或重进后按准备。W:419–424 五败十六过。只有补准备尚未完成且中断后先按准备的五项失败。所有样本都进 NIGHT_WOLVES、无拒绝、重放一致。R21N 在 SseOutputChannel 的真实总线上加一个收到故障便抛错一次的订阅者，不替换提交、记录或存储。同样重问，1 败 5 过。未证实原生订阅者会自行抛错。
4. R21Q 同样七个断点，玩家在上述三种时机发“新信息，改刀六”，然后按准备。两处写前中断，重进前发言时，已超时的 #6 变为 unknown，故障、提示和复盘一起丢失。W:422–425 两败十九过。此组不约束新发言后是否继续讨论。R21A、D、G 的早期路由样本分别 1/6、2/6、2/12 失败，未按 UI 解锁时点设计，以 H、Q、N 为准。R21K、M 各有两项未等满再次静默时间就检查准备断点，未命中，不作为行为证据。Q 等到实际命中。
5. 位置为 `src/server/ai/decision-delivery.ts:171–204,232–268`、`store/game-registry.ts:367–370`、`store/meta-store.ts:77–86`、`orchestrator.ts:1820–1829,1957–1961,2126–2146,2200–2235`（后文省略 src/server）。玩家动作使 advance 返回 false，整批被清掉。`ai/wolf-chat-progress.ts:40–62` 恢复已读版本，无法恢复丢掉的待结算项。建议把已确认的失败与尚可使用的回复分开。仅准备不应触发重问，真有新发言时保留已发生故障和原请求关联，再按新消息判断跟聊。沿用原权限，不凭相邻序号猜补位。

#### C-493 · 并行决定已取消，等到原截止点再交付却报告等待超时

010 AC-9/11/12/15、026 AC-6。依据 §2.4、§2.6、§6、D69、NFR-16、FR-35、F19 和 AI-7。取消不计降级，成功与取消都要保留实际事件关联。**这是明确要求注入的取消与恢复用例失败。** 测试额外接入一席 AbortController，未发现玩家有中止单个 AI 的按钮。释放整局会清空事件，未拿释放作同局恢复。

- R21F 在 F 末尾追加。玩家 2，上警决定 #15。7、8 号各两次非法，9 号请求发出时主动取消。SDK 当时已记录唯一一次 ABORTED，无重试。8 号默认动作落盘后中断，分别等 10、3999、4000、4001 ms 重进，并对照不中断。F:429–433 两败三过。到点及之后，9 号虽仍只提交一次 #30 不上警，却添加 #31 超时，提示和复盘由 [27,29] 变 [27,29,31]，连续值由 [1,2] 变 [1,2,3]，warned 从 false 变 true。
- R21P 改在 **9 号** submit 前后、recordDecisionOutcome 前后中断，原始取消只加在第一次请求，重进不再附上信号。各测 3999/4000/4001 ms。F:442–446 四败八过，两种写前断点在 4000、4001 ms 才失败，写后均保持 cancelled。R21L 保持信号的对照同为四败八过。片段标题沿用 8 号，实际按 at 和 seat=9 判断。
- `ai/decision-delivery.ts:40–79,97–101` 的过期处理仅保留已知故障，取消被替换成 timedOut。`ai/orchestrator-deadline.ts:60–86,154–163` 先匹配故障和时限，`orchestrator.ts:975–1003` 送给 `ai/decision-settlement.ts:32–56` 后按补位写入。建议已确定的取消保留脱敏终态，原期限仍约束可采纳的行动，合法默认动作仅关联实际事件，不记模型失败和第三次告警。

#### C-494 · 非阻塞的存储接口风险

R21B、C 各 1 败 2 过。只在测试中让 InMemoryMetaStore.set 成功改写 Map 后额外抛错一次，落在 `store/game-registry.ts:367–370,419–423` 的写入与 settleBatch 之间。非狼玩家 2 的 1 号最终请求 #3 超时，#4 故障已存，4001 ms 后新发言 #5 被采纳。玩家 GET 不见狼聊。上警第一席 #16 默认、#17 故障同写后 10 ms 恢复，3 至 9 号从 #15 改按 #17 重新请求，实发从 9 次增至 16 次，原有七次结果 unknown。连续及写前均正常。`store/meta-store.ts:98–100` 当前同步写完即返回，没有找到真实存储能主动造成“已存再报错”的入口。此处不新增原子性要求，不据此阻塞。若引入可能丢失写入确认的存储，建议先核实已提交版本和待交付批次。

### 第二十一轮共用实跑

本轮为独立新上下文，未参与实现。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，`codex/five-role-playtest-plan`，HEAD `ab371dbad205967a28a6e47343c1488e09fba1ae`，索引、未暂存、未跟踪均空。010、026 评前 Implemented，006 Reviewed，026 基于 CR-021 无直接前置。核对全历史轮次最大值 20、10，§8.117、120、201、203、215–220，010 §8.30、026 §4，旧轮原始证据及实际 diff。origin/main 合并基点 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c` 共 178 文件。上轮 `da577ca04522617e056b7793e4827a73b3948d08` 为祖先，增量 17 文件，4 个服务端、8 个测试及夹具、5 份记录。commit-deadline 和 decision-resume 的原提交替身现透传全部参数，原断言在。`node scripts/review-context.mjs --base <基点> --previous <上轮> --rfc <编号>` 首次一次传两个编号报用法，分开均 0。`git diff --check da577ca HEAD` 通过。涉及权限、不可逆动作、跨模块的结果记录，D 级窄复核，扩至中断后真人操作、已取消未交付、输出及存储异常。

产品 game + web app，沿 PRD、FEATURES、RULES、RFC、计划顺序，未发现新玩法冲突。覆盖回合、重放、匿名会话、键盘和不同视口。网页回合制、单人无账号，商店认证、实时帧预算、手柄、存档兼容、账号授权、SEO、离线同步、关系库迁移 N/A。按 D67 仅本机 Chrome。真实模型、付费配音、实体手机、读屏听感和其他浏览器未验证。无真实密钥或原件私有记录输入。

**本版引用（仅 C 级）无。下列均为本人亲跑。** 通过项退出 0，定向断言失败为 1。仓库外证据 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-ab37-evidence/` 下的 HOWTO.md、*.fragment、同名日志、runs.jsonl、changes.json、more.json、edge.json、full.log、self.log、trace.log、probe-*.log、verified.log 交主会话保管。临时脚本限定本轮独占副本，不能直接在其他路径执行。

- 原件 `node scripts/review-sandbox.mjs prepare 2`。`C:/Users/10713/AppData/Local/Temp/howl-review-mqjzjF` 的 full 为 A 原版，probe 为 P 定向与变异，均同版 detached、无补丁。分别 `pnpm install --frozen-lockfile --offline` 各复用 281、下载 0。独立 node_modules、产物与缓存。TEMP/TMP 各为该副本 node_modules/.tmp-review，HOWL_DIAGNOSTICS=0，仅 A 用浏览器。Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1、Chrome 159.0.8154.113、HOWL_PYTHON 指 uv Python 3.12.16，PATH 前置 howl-026-av-9.0.2-b449，ffmpeg、ffprobe 9.0.2，aac、libmp3lame 可用。
- A `node scripts/verify-skills.mjs` 21 个技能一致，`node scripts/trace-check.mjs .` 为 `0 failure(s), 15 warning(s)`，含 F60、65 多 RFC 等。先跑 `pnpm exec vitest run <25 个测试文件>`，`25 passed (25), 460 passed (460)`。实际文件为 `tests/server/llm/{decision-after-submit,decision-after-signup,settlement-edges,wolf-final-recovery,decision-reentry,decision-resume,decision-delivery,commit-deadline,commit-deadline-batch,agent-decision,wolf-chat-decisions,wolf-chat-restart,release-inflight}.test.ts`、`tests/server/{stream,stream-privacy,stream-source,batch-cancel,decision-outcome,truth-guard,orchestrator-streaming,orchestrator-wolf-ready,replay-sources}.test.ts`、`tests/client/use-stream.test.ts` 和 `tests/client/{stream-recovery,event-panel}.test.tsx`，花括号逐个展开为实际路径。
- A `pnpm verify` 一次通过。`pnpm test` 165.6 秒，客户端 64 文件 674、单元 167 文件 1942、工程 13 文件 124 项。lint、format:check、typecheck、build 均 0，`All matched files use Prettier code style!`。引擎行 1132/1165 = 97.16%，分支 897/996 = 90.06%，语句 96.23%，函数 98.97%。构建及启动检查通过，dist SHA-256 `62b0fd93750b87a218af0eabf22e85ffbc4e77be691b710a2946d119df374ac3`。`pnpm exec playwright test -c playwright.perf.config.ts` 5.6 秒，3 passed，含五次冷启中位 ≤2 秒。`pnpm test:e2e` 197.6 秒，`145 passed (3.3m)`，含语音检查。NO_COLOR 与 FORCE_COLOR 警告仅为输出颜色。
- A `HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self` 成 10 / 败 0。逐个核对 game-42 到 game-51，仅各一次 GAME_ENDED。
- A 全部通过后在 P 先跑同 25 个文件，460 项全过。每次保留原字节，与 git show HEAD:路径逐字节比对。只注入一份临时用例或在固定用例上变异一处，读回核对，运行 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <文件> -t <标题>`，finally 先确认变异文件未另改，再复原及核对 SHA-256。仅计选中实跑项。所有变异后的专项及两次追加复核恢复后专项均 460 过。采用 §3 双副本免第二次全量规则。

### 第二十一轮双向复核及探针

下文 L 为 `tests/server/llm`。W、G、F、H 分别为 L 下的 wolf-final-recovery、decision-after-submit、decision-after-signup、settlement-edges 测试。R、Q、E 为 wolf-chat-restart、decision-reentry、decision-resume。O、S 是 tests/server 下的 orchestrator-streaming、stream 测试，V 是 tests/client/use-stream。行号按本版或只追加对应片段计算。

- **C-490 关闭原无新操作的断点。** R20J HTTP 6 过，R20B、K 各 7 过。超时只问一次，#7 决定连 #8 故障与 #9 准备，狼玩家样本为 #6、7、8。W:74、171、204 另测真实挂起到时。M01–04、16、17、22 分别验证故障写前、写后及对应的补准备。中间有玩家操作归 C-492。
- **C-491 关闭原写后断点。** R20G 16 过、R20A 6 过。双非法、双格式错误的白话原因、系统原句、结果和回放一致，正常和引擎拒绝重选同样关联原请求。R20F、L 各 5 过，连续 [1,2,3]、间断 [1,1,2]，M05–12、18–21、23。R20D 12 过，R20I 1 过，含并行表态跨截止仍按 #15 和总线合成裁剪。上述九组共 65 项，变异前后各跑一次。上版各原文件拼接摘要与交接 HOWTO 全部一致。本版 R20J 注入后为 19d47a05ddc6，原 E 已改为透传所有参数。其余八组仍与上版相同。
- 追加 R21E 4 过，警上 2 号挂起至 4000 ms，提交、明细、记账刚写后中断与连续运行均为 #27 系统短句、#28 超时、#29 下一席正常发言。R21I 1 过，两次脚本局在服务端提交处选择能进入 FINISHED 的合法超时默认动作，投票 #196 对应 #201 故障，查验 #176 对应 #180。释放后保留快照。此处仅验证提交与终局存储。

下表每行均读回核实注入，除 M24、25 外均因对应行为退化退出 1。原文件和每条变异的完整摘要、替换原文、定向参数与恢复结果见上述证据。M24、25 用另外的断点查明为何未红。

| 编号 | 单处变异 | 命中的断言 |
|---|---|---|
| M01、02、03、04 | 依次忽略待结算、丢掉待准备、不关联实际准备、写故障不带结果 | W:204 缺故障，:171 多问 1 号，:74 缺准备关联，wolf-final-fixture:304 缺 degradedSeq |
| M05、06、07、08 | 依次去故障、去结果、去成功结果、去首席降级结果 | G:79 下一席版本 27 而非 28，G:95 和 F:125 出现 unknown，H:67 第三席从 adopted 变 unknown |
| M09、10、11、12 | 改用拒绝后版本、去重选、系统改本人、强改超时 | G:94 两行变三行，:109 少 reselect，:86 署名错，:144 原因错 |
| M13、14、15 | 不恢复取消关联、不做补发权限检查、不撤销草稿 | H:120 缺取消，stream-privacy:272 村民多见 #40，batch-cancel:163 仍为 speaking |
| M16、17、22 | 在 R20J、K、B 重做 M01、02、02 | E:579 一败无结果，R:430、429 各两败，多问一次 |
| M18、19、20、21 | 在 R20G、A、L、F 重做 M06、05、07、06 | Q:571 结果未知。R:430 缺 #28，R:423 成功或连续失败变 unknown。各组退出 1，分别 16、6、5、5 败，含拦截不到已撤掉写入点的情况，行为依据取命中的断言 |
| M23 | 去引擎拒绝标志 | F:168 双拒绝后丢 engine-rejected |
| M24、26、29 | 去提交时的已准备检查。M26 单独去恢复时的同类判断，M29 用 M24 的相同替换 | M24 R 的 10 项仍绿，恢复路径未走连续提交的临界点。M26 R:116 两处多报故障。M29 追加 R21T，在准备后跟聊的提交取时分别为 20999、21000 ms，R:465 两处到点误报。临时检查前后各 4 过 |
| M25、27 | 把引擎拒绝也先记录为采纳 | M25 G 两项仍绿，重选成功覆盖原条目。M27 追加 R21J 在拒绝后、重选前暂停，G:414–415 多出 adopted。前后各 1 过 |
| M28 | 终局快照省去故障 | R21I G:434 缺 #201，前后各 1 过 |

### 第二十一轮逐条验收

按 TEST-STRATEGY.md:428–448 对照本次全量，文件名简写同上。调用提取与重试还分布在 L/client-output、L/request。与增量无关的断言由同版全量验证，未重复手工操作。

| AC | 本版证据与结论 |
|---|---|
| 1 | unverified。O:488、V:75、121 验 thinking 先发、首字计时。缺 NFR-1、M-2 要求的真实模型单局连续 ≥30 次从收到首个 SSE 到呈现进度 p95 ≤2 秒 |
| 2 | 所测通过。O:488 检查生产逐字回调、thinking、两次增量、done 与引擎同序号同正文，L/client-output 与 V 验提取和中间态。50 字样本沿用第 20 轮 R19J 的历史人工依据，本轮未重做该额外 50 字样本 |
| 3 | unverified。同一口径的真实完整发言 p95 ≤20 秒未测。首屏与假客户端不提供这一指标 |
| 4 | 通过。O:488、984、orchestrator、galgame-stage、V 验六相位先思考及 UI 分态 |
| 5 | 已存记录通过。S:338–488、881、1264–1578、1919–2729、2890–3504 和 stream-recovery:580、651、861、898 核对三种终稿、断点续传、超窗补齐和去重。R20I 是总线合成裁剪对照。C-492 的故障缺存归 AC-9 |
| 6 | 通过。S:178、189 逐一切分中文多字节内容，L/client-output 检查转义 |
| 7 | 通过。O:520、598、672、703、834、938、L/commit-deadline 和 R21E 覆盖阶段、总时限、迟到、取消、过麦、只写一次短句与降级 |
| 8 | 失败 C-492。L/request:182–221、284、304，Q、G 与 batch-cancel 验有限重试和重选。R21H、N 的超时最终意见仍可重问 |
| 9 | 失败 C-492、493。O:873、G:86、144、app:174、194、229、257 验原句署名和白话提示。R21H、Q 漏报，F、P 多报超时 |
| 10 | 失败 C-492。L/commit-deadline-batch、E、R20D、R21E、I 验已投、补齐、终局与重放。R21H、N 恢复后采纳额外请求，未观察到重复准备 |
| 11 | 失败 C-492、493。replay-sources:43、54、159、238、263、299、392 验实际行为、旧记录、未知。R21H、Q 缺原超时，P 多 #31。R21I、M28 核实释放后快照 |
| 12 | 失败 C-493。O:634、decision-outcome:313、V:270、328、stream-recovery:580、651 和 R20F/L 验三次仅一次、后续成功清零、混合权限和重连。R21P 已取消的第 9 席被当作第三次故障 |
| 13 | 所测通过。O:984、1054、1140、1195，project/speech-source、batch-cancel:132、340、voice-pack-route 核对六阶段、同文、过麦、草稿及无播报。M11、15 |
| 14 | 所测通过。S:1027、1087、1579、1763、2602、3419，stream-privacy、project/night-visibility、truth-guard、spectator，W、R20J 及 M14 验逐席、误标、异会话、观战、授权、冷开和续传 |
| 15 | 失败 C-492、493。decision-outcome:118、147、161、281，L/request、G、F、W 核对脱敏、请求及已知用量、拒绝与结果。R21H、N 4 号最终请求由 1 次增至 2 次，R21P 仅有 ABORTED 却记为 timeout。均无真实费用或延迟推断 |

### 第二十一轮五维结论与收尾

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-492、493。把需要结算的原请求与仍可用的回复分开保存，按实际生效事件建立关联 |
| 规则 | FAIL | D69、NFR-9/10/16、AI-3/7、UI-5 要求的失败分类和尝试上限仍可失效。保持原预算，无新增引擎规则分支待裁决 |
| 安全 | PASS | 受测同会话、逐席投影、诊断白名单与输出权限均过，M14 证实真实越权会被检测。后续修复不得缓存模型正文或扩大原权限 |
| 性能 | NEEDS WORK | C-492 多一次模型请求。首屏通过，NFR-1 真实延迟未验证 |
| 可维护性 | NEEDS WORK | 新测试文件至多 395 行。orchestrator 2339、game-registry 472、decision-resume 516、commit-deadline 401 行，§8.30 披露已有长文件。建议按 STYLE-6 拆分，固化 R21T、J，修正 O:873 把推送顺序写成落盘顺序的标题。C-494 为非阻塞风险，既往 C-90–95 与 §8.216 的 ARCH-2 偏离不在本次关闭范围 |

原件 `node scripts/review-sandbox.mjs verify <root>` 退出 0，三处版本、索引、清单和字节与准备时相同，文件 SHA-256 `f3fc6f3f338978ade32b39d7883964bb7a761f5e7f6a79b277e49ee8101033e3`、索引 `5131849295ff5a4ab5f98dc4150d85d74eec67646624ea6e35590efac0b63fdd`。两树 `git status --porcelain --ignored --untracked-files=all` 仅有预期生成物。逐项核对冻结安装、验证缓存、产物、浏览器输出及十局自对弈。A 的 coverage、dist、node_modules、test-results 各 1、108、18408、81 文件，P 仅 node_modules 16822 文件。按摘要 `61f13168426ff91e7c1f31bfd5eaa5777a71976d0c96a9217b59f02826e2b418` 运行 cleanup，Git 登记撤下，Windows 目录残留退出 1。重新核对绝对路径、锁、身份和清单。两树仅剩 node_modules，各 354 目录、675 个内部目录联接、0 文件。 整体移入系统回收站并核对两条原位置，finish 退出 0、removed=true，目录和锁消失。写前原件 HEAD、索引、状态及三份文档原摘要均未变。

## Round 22 -- 2026-12-27

**Changes requested · High。** C-492、493 的原始问题已通过双向复核，C-494 的存储替身反例也已修复。仍有两个狼聊断点会让原决定失去关联。一个会追加模型请求并采纳新刀口，另一个会漏掉已发生的超时。

### 第二十二轮阻塞与复现

**两项都需要注入一次服务端推进中断。** 使用 010 §6 明确要求的受控请求、中断、超时及恢复，沿用 §8.30–31、§8.218–221 的同一进程、同一内存存储边界。正常连续推进未复现。未观察到普通断网、刷新本身能使服务端提交抛错。没有模拟进程重启。新消息允许重新讨论，下列断言只约束旧决定和仅按准备时的行为。

共用步骤。把本轮证据中的单个 R22 片段按原字节追加到独占副本的 `tests/server/llm/wolf-final-recovery.test.ts`（简称 W），按下节命令运行。在 Fastify inject 经真实动作路由、GameLoop、编排器、SDK 本地响应、SSE 输出与重放取证。受控时钟，种子 3，狼玩家 1，阶段 100 秒，模型预算 4000 ms。POST /api/games、/turn、/play，16 秒玩家说“建议五号”，4 号回应“认可五号”。31 秒时 4 号收到最后一次征询，决策序号为 #6。分别返回 ready 和 chat（“仍然刀五号”）。对 4 号本次 registry.submit 在实际写入前抛错一次，核对循环停止与错误命中。玩家每次按最新 GET 的版本 POST /actions，所有准备都在 30 秒解锁之后。用 /play 恢复。两组均核对进入 NIGHT_WOLVES、无拒绝且事件重放一致。测试从路由提交，没有让浏览器制造抛错。

#### C-495 · 玩家在收尾请求期间按准备，写前中断后会再问一次

- R22G，W:426、429、432–435。SDK 迟 200 ms 返回，玩家在 31100 ms 仅按准备，留下 #7。31200 ms 收到成功响应，写入前中断。分别于本次请求开始后 3999、4000、4001 ms 恢复，即实际中断后 3799、3800、3801 ms。片段标题的毫秒数以请求发出为起点。两种动作的六例均失败，4 号被问两次，#6 变 unknown，按 #7 新问后 #8 采纳“改刀九”。到点和到点后也没有故障、提示或复盘记录。请求总数 6 变 7。
- 连续运行，以及改为先在写前中断、再按准备，十二例均过。后者在 3999 ms 采纳原答，4000、4001 ms 关联 #8 超时、#9 补准备，未再问。未拿 SDK 的正常响应当作 TIMEOUT 尝试，超时发生在决策交付阶段。
- `src/server/orchestrator.ts:2013–2018` 要求模型快照与目前版本完全相等才入队。仅准备也会改变版本，导致这份有效回复及原截止点都没保存。:2141–2147 找不到待交付记录，:1823、2217–2247 允许再问。建议首次入队也核对同夜、席位和中间实际事件，区分仅准备与新发言，沿用原决定、原截止和原动作关联。禁止靠新请求给同一轮续时。
- 依据 NFR-9/10/16、FR-35/46、D69、AI-3/7、F19、010 §2.3/2.6、AC-8/9/10/11/15、026 AC-6。026 仅涉及到期后的漏报。

#### C-496 · 待写入的有效回答已过期，玩家先发新消息会抹掉这次超时

- R22B，W:426–429。4 号在 31 秒立即返回成功，原动作提交前中断。4000、4001 ms 后玩家在恢复前说“新消息改刀六”，先准备再发言及反向顺序都测。八例失败，#6 为 unknown，局内提示、committedMessages 的故障及复盘 degraded 都为空。仅准备六例和 3999 ms 新消息四例均过。没有要求使用已过期或已被新信息取代的回答。
- R22A 增加写前状态核对，确认原席、原序号、final 与到点后的 timedOut，八败十过。B 不读待交付状态仍复现。R22D 只把发新话放在 /play 前或后，等 15200 ms 才点准备，四败八过。先恢复能看到 #7 超时，#8 补准备。R22F 统一在请求后 4002 ms 恢复，3999 ms 有新话的四例不报超时，4000、4001 ms 有新话的八例漏报。上述组合有重叠。
- `src/server/ai/decision-delivery.ts:171–175,217–229` 到点时移除正文，把超时保留在 reply。:252–263 对新消息只保留 pendingSettlement，:280–294 在这条路径返回 false，`store/meta-store.ts:77–86` 清除整批。建议在新消息到达时按原截止核实是否已有确定超时，保留最小结算信息及原序号，再让新消息独立触发讨论。继续允许截止前的新话使旧意见失效，避免替已准备者虚构补位。
- 依据 NFR-10/16、FR-35/46、D69、F19、AI-7、UI-5、010 AC-9/11/15、026 AC-6。一次漏报也无法进入连续计数，未将多次中断叠加推算第三次告警。

### 第二十二轮共用实跑

全新上下文，未参与实现。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，待审 `c84e49c7092a82f485ed2ebf5f819365a99bc714`。评前索引、未暂存和未跟踪均空。010 与 026 均 Implemented，006 Reviewed，026 为 CR-021 修正，无直接 RFC 前置。核对 010 §8.30–31、026 §4、历次轮次及冲突 §8.117、120、201、203、215–221，沿用 PRD > FEATURES > RULES > RFC > 计划，未发现新的玩法取舍。两份既往报告最大轮次 21、11。

整批 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c` 起 183 文件。上轮 `ab371dbad205967a28a6e47343c1488e09fba1ae`、评审记录 `b86fd7913d0c55d84c5fc52bbc0f9ee8677d8f8b` 到当前提交的祖先关系均成立。增量 15 文件，五个服务端文件、新增三项测试文件与两份夹具、五份文档。无删改既有断言。按权限、不可逆行动及跨模块结算维持 D 级。窄复核扩展到写前、已入队及新消息的时间关系。核对上轮证据目录和报告，未变部分按本版全量逐项核验。**本版引用（仅 C 级）无。**

产品为 game + web app。覆盖状态机、重放、匿名会话、键盘、手机与桌面视口。纯网页、回合制、单人、无账号或中途存档，商店认证、实时帧预算、手柄、存档兼容、账号资源权限、SEO、离线同步和关系库迁移 N/A。按 D67 仅本机 Chrome。其他浏览器、实体手机、读屏听感、真实模型及云端语音未验证。未读取原件私有对局、.env 或密钥，模型请求均使用替身。

**亲自实跑。** 通过项退出 0，定向断言失败为 1。仓库外证据 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-c84e-evidence/`，HOWTO.md、安装与全量日志、trace.log、self.log、probe-*.log、runs.jsonl、合成片段、变异表及同名日志交主会话保管。日志中的标题过滤跳过项不计为定向已跑。

- 原件分开执行 `node scripts/review-context.mjs --base <整批> --previous <上轮> --rfc 010` 与 026 版本，整批和增量 `git diff --check` 通过。`node scripts/review-sandbox.mjs prepare 2` 得到 `C:/Users/10713/AppData/Local/Temp/howl-review-AqPD6s`，full 为 A 全量，probe 为 P 探针，均同版 detached，原件和两份副本的 HEAD、索引、清单、字节一致，无补丁。
- 各树 `pnpm install --offline --frozen-lockfile`，各复用 281，下载 0。分开的 node_modules、缓存、输出与临时目录，测试 TEMP、TMP 各自指向 node_modules/.tmp-review，HOWL_DIAGNOSTICS=0。仅 A 使用本机浏览器及服务端口。Node 22.24.0，pnpm 10.33.0，Vitest 5.1.0，Playwright 1.65.1，Chrome 159.0.8154.113。uv 不在 PATH，HOWL_PYTHON 指本机 uv 的 Python 3.12.16，PATH 前置 howl-026-av-9.0.2-b449，ffmpeg、ffprobe 9.0.2，aac、libmp3lame 可用。
- A `node scripts/verify-skills.mjs` 21 个一致，`node scripts/trace-check.mjs .` 为 `0 failure(s), 15 warning(s)`，含 F60、65 多 RFC。A、P 的专项命令均为 `pnpm exec vitest run <26 文件>`，实际参数逐一列在 HOWTO。A 预检 `26 passed (26), 436 passed (436)`。
- A `pnpm verify` 一次通过。`pnpm test · 160.4s · 0`，客户端 64 文件 674、单元 170 文件 1960、工程 13 文件 124。lint、format:check、typecheck、build 各退出 0，`All matched files use Prettier code style!`。引擎行 1132/1165 = 97.16%，分支 897/996 = 90.06%，语句 96.23%，函数 98.97%。新构建、产物扫描和启动检查通过，dist SHA-256 `8a3cd42b022804f26b3c943dc5e0a2a3dc380ff82be07bdb6a4c778a76ae63e6`。同轮产物 `pnpm exec playwright test -c playwright.perf.config.ts` 5.6 秒，3 passed，含五次冷启中位数 ≤2 秒。`pnpm test:e2e` 187.1 秒，`145 passed (3.1m)`，含语音。NO_COLOR 与 FORCE_COLOR 仅为终端提示。
- A `HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self` 显示成 10 / 败 0。game-42 至 game-51 各一条 GAME_ENDED。
- A 通过后在 P 先跑专项，436 项全过。每次从待审文件备份并与 git show 逐字节比对，只在 P 追加一份临时样本或对固定用例做一处字面变异。读回核实后执行 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <测试文件> -t <标题>`，M15 不加标题。finally 核实未被另改，恢复并检查 SHA-256 及 git status。采用 §3 双副本规则。

### 第二十二轮双向复核与变异

沿用 `rev-ab37-evidence/HOWTO.md` 的原始片段，注入前后的 SHA-256 与上轮 runs.jsonl 逐项核对。排除上轮未等到预定断点的 R21K、M。R21A–J、L、N、P、Q 共 113 项及 R21T 四项全过。W 为上述测试，F 为同目录 decision-after-signup。下表为同版 P 的实跑。23 项变异均核对唯一替换和读回，因目标行为退出 1。每次立即按原始字节还原。变异前、全部恢复后的 26 文件各 436 过，受影响的 R21H、N、Q、F、P、B、C、R22B 仅准备、E、I 前后各 98 过（有重叠）。R22B 的新发言失败另列，不混入仅准备的对照。完整参数、替换与校验在 mutations.json、more.json、runs.jsonl 及 M01–23.log。

| 问题或边界 | 亲跑与退化断言 |
|---|---|
| C-492 原断点关闭 | 真实请求挂起到 4 秒。H 21 项、N 输出订阅者抛错 6 项、Q 新话 21 项均保留 #6 的超时，H 写前重进前准备时为 #8 故障、#9 代准备。仅准备无重问。Q 允许重新讨论。早期 A、D、G 共 24 项作为路由补充 |
| M01、02、08–10 | 去掉准备或新消息对待结算进度的保护。wolf-ready-reentry:95、165 少降级或多一次 4 号，M01 两败、M02 一败。H、N、Q 重现五、一、两败，W:419、417、422 变为两次询问或 unknown |
| C-493 关闭 | F 片段五过、P 和 L 各十二过，含连续、10/3999/4000/4001 ms、保留与移除外加信号。7、8 号降级 #27、29，9 号一次 ABORTED，#30 不上警，结果 cancelled，无 #31 超时或第三次告警。单席 AbortController 为规格要求的取消注入，未发现普通玩家可直接取消单席 |
| M03、04、11、12 | 移除取消终态，或在交付前只复用故障。signup-recovery-fixture:122 均由二变三，各两败。原 F:429、442（片段 F、P）分别两败、四败，9 号被按超时结算 |
| C-494 非阻塞建议已核实 | R21B、C 写前、写后、连续各三过。仅替身会在 Map 写入成功后再报错，未证实现有内存实现自发触发。M05 不按读回推进、M06 不核对记录、M22 读不到也推进，recovery-store:29、31 各一、二、三败。M07 去补偿，signup-recovery:248、301 多问。M13、14 分别令 W:368 狼聊多问 1 号，F:430 上警调用 9 变 16 |
| M15–17 | 去掉补发权限检查，stream-privacy:272 村民多出 #40，文件两败。改成第二次告警、取消也计失败，signup-recovery-fixture:186 分别 warned 提前和 total 变三，各五败 |
| M18、23 | R22B 仅准备六个正常对照。恢复时只接受完全相同版本，3999 ms 两败。读到过期就清批次，4000/4001 ms 四败。W:420、423、426 重问及原结果 unknown |
| M19、20 | R22E 的 4 号最终请求取消，玩家仅准备或发新话，10/4000/4001 ms 重进九过。撤掉非最终取消的处理或新话仍标最终，W:431 把 #9 准备错误归给先前取消，各六败 |
| M21 | R22I 玩家 2 在恢复前先表态，仍只记两次故障，后续合法发言使连续值归零，十二过。去掉取消终态，F:444–447 四败，9 号多报超时。原型 R22C 六败六过，其替身给警上发言返回报名动作，引发 1 号真实降级 #35。属替身错误，未判产品失败 |

### 第二十二轮逐条验收

按 TEST-STRATEGY.md:428–448。以下 O、S、V 分指 tests/server 的 orchestrator-streaming、stream 及 tests/client 的 use-stream。未改的断言均核对本版全量，不沿用旧版通过结论。

| AC | 本版实测及退化断言 |
|---|---|
| 1 | unverified。O:488、V:62、121 验先思考、首字切换与重置。缺 NFR-1/M-2 的真实单局连续至少 30 次从首 SSE 到可见进度 p95 ≤2 秒 |
| 2 | 所测通过。R22H 在 O 追加，生产 SDK 本地响应经 runGame、真实 SSE、前端 reducer，50 字正文的长度依次 0、16、33、50、50，原话及终稿同 #36。O:488、V:75、llm/client-output 另验提取与中间态。未据此推断真实渲染延迟 |
| 3 | unverified。缺同口径真实完整发言 p95 ≤20 秒。首屏结果不用于该指标 |
| 4 | 通过。O:488、984、orchestrator、V:62、galgame-stage 核对六相位、thinking 在前、首字后 speaking |
| 5 | 现有记录通过。S:338–488、881、1264–1578、1919–2729、2890–3504，stream-recovery:580、651、861、898 断言三种终稿、分段刷新、断点补齐、超窗及去重。新增断点的漏存归 AC-9 |
| 6 | 通过。S:178、189 逐一切分中文，llm/client-output 检查转义无丢字 |
| 7 | 通过。O:520、598、672、703、834、938，llm/commit-deadline 和 R21E 四过，覆盖阶段、总预算、取消、迟到、短句唯一与过麦 |
| 8 | 失败 C-495。llm/request:182–221、284、304，decision-reentry、decision-after-submit 验有限重试、重选与共用截止。R22G 仅准备仍多问同一个决定 |
| 9 | 失败 C-495、496。O:873，app:174、194、229、257 验首见署名与白话原因。R22G 到点及 R22B/D/F 的旧决定缺故障提示 |
| 10 | 失败 C-495。commit-deadline-batch、decision-resume、R21I 验已投、补齐、快照，R22G 可采纳额外决定。事件连续且可重放，不代表该次重问合规 |
| 11 | 失败 C-495、496。replay-sources:43、54、159、238、263、299、392 和 R21I 核对原事件、未知、旧局及终局。两处到点后缺原故障记录 |
| 12 | 已写入记录通过。O:634、1241，decision-outcome:313，V:208、270、328，app:307，R22I 及 M16、17 核对第三次告警、成功清零、刷新与取消。上述漏存会漏计一次，未重演三次同类中断 |
| 13 | 所测通过。O:984、1054、1140、1195，project/speech-source、batch-cancel、voice-pack-route、R21J 核对同文、六阶段、过麦、拒绝、草稿和不播报 |
| 14 | 通过。S:1027、1087、1579、1763、2602、3419，stream-privacy、project/night-visibility、truth-guard、spectator、wolf-ready-reentry-fixture 及 M15，覆盖授权与无权、观战、误标、混合计数及补发 |
| 15 | 失败 C-495、496。decision-outcome:118、147、161、281，llm/request、R21F/P、R22I 验已知用量、脱敏、请求及结果。R22G 原请求成功耗时 200 ms，恢复多一次，R22B 旧 #6 无对应结果。合成时钟与缺失用量均不用于真实费用推算 |

### 第二十二轮五维结论与收尾

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-495、496。把已返回待交付也纳入准备和新消息的恢复检查 |
| 规则 | FAIL | NFR-9/10/16、D69、AI-3/7、UI-5。以原请求截止和实际动作建关联。无新引擎分支待裁决 |
| 安全 | PASS | 逐席、异会话、授权和诊断检查通过。继续限定狼聊权限，过期清除正文及理由 |
| 性能 | NEEDS WORK | C-495 产生额外请求。首屏达标，真实延迟未验证 |
| 可维护性 | NEEDS WORK | 新文件至多 392 行。orchestrator、game-registry 超过 STYLE-6，§8.31 已披露。建议固化 G、B、D 与 E，拆分编排器，修正 O:873 将推送次序写成持久化顺序的标题。C-90–95 等历史建议及 §8.216 既有 ARCH-2 偏离不在本轮关闭范围 |

原件 `node scripts/review-sandbox.mjs verify <root>` 退出 0，三处 HEAD、索引、清单与字节和准备时一致。文件 SHA-256 `f285d106821415aebebcaa8d59a896cbe1f1b37b9d44e6f39f5aa1bb38d2d978`，索引 `3c2e820e8cb82db32b7d6c205fec3d4899db5cd3928b64a7c66d54cddc2463aa`。两树 `git status --porcelain --ignored --untracked-files=all` 仅冻结依赖、缓存、脚本局、覆盖、打包及浏览器产物。A 的 coverage、dist、node_modules、test-results 各 1、108、18413、81 文件，P 仅 node_modules 16789 文件。核对归属后按产物摘要 `630162b223a5894a9108d12f61173fe04f9d61aaf12b12807f18f8ed9cb5a168` 执行 cleanup。Git 登记已撤，Windows 目录残留退出 1。再次核实清单和锁、路径与目录身份，各仅 node_modules 的 354 个目录、675 个内部目录联接、0 文件。整目录移入系统回收站，两个原位置均核对，finish 退出 0，removed=true，目录与锁消失。原件写前仍干净，三份文档 SHA-256 均未变。

## Round 23 -- 2026-12-27

**Changes requested · High**。C-495、496 在原断点均可关闭。旧局中的可信关联和历史短句仍会从复盘数据中丢失，冲突关联又可能被当作确证，C-497、498 阻塞 010 AC-11/13。这里只判定提供给复盘的数据，展示细节按 §6 归 014、026。

### 第二十三轮共用实跑

本节供 010 R23、026 R13、014 R6、035 R4 共用。主会话以全新独立上下文委派，未参与实现或继承实现对话。逐份核对 Implementation Notes、文件清单与实际影响，依 PRD、FEATURES、RULES、RFC 和 TEST-STRATEGY 核验，沿用 RFCS §8.158、201、215–222 及 D66、68、69。四项写前均 Implemented，前置在各报告列出。010 前置 006 已 Reviewed。上轮 010 R22 与 026 R12 未结阻塞只有 C-495、496，C-492 至 494 已结。未用较早轮次替代本次必跑。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，`codex/five-role-playtest-plan`，`git rev-parse HEAD` 为 `c8e370c1bf17632783498bac5fd43f3003b37a00`。`git status --short --branch --untracked-files=all` 仅分支，暂存、未暂存、未跟踪均空。`git diff --check` 对两段范围退出 0。整批 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c..HEAD` 205 文件，+38815/-2578。上轮 `c84e49c7092a82f485ed2ebf5f819365a99bc714..HEAD` 44 文件，+3641/-226，含上轮报告 `bd3dc8e`、狼聊恢复 `2cdfc2b`、复盘与播报 `c8e370c`。核实祖先、文件状态与跨层变更，无删除或未交付补丁。
- 在原件逐份执行 `node scripts/review-context.mjs --base b5a73ba --rfc <编号>`，010、026 另带 `--previous c84e49c`。从整批再到增量，涉及事件可见性、故障归属、旧快照、公用协议、交接与断线恢复，四项均按 **D 完整**。010、026 追至上轮全部阻塞和相邻操作，014、035 按整项核验。下游 023、036、037 的后续交付不在本轮签署范围。
- **本人实跑**。原件 `node scripts/review-sandbox.mjs prepare 2`。首次沙箱无权写本轮 Git 登记，改在获准的同机权限运行，未改 Git 全局配置。`C:/Users/10713/AppData/Local/Temp/howl-review-4op9ME` 下 `full`（A，仅全量）、`probe`（P，仅专项和探针）均为本版 detached 工作树。核对 HEAD、索引、受控文件及字节。各自 `pnpm install --offline --frozen-lockfile` 退出 0，复用 281、下载 0。各树独立安装 node_modules，TEMP/TMP 指向本树 node_modules/.tmp-review，独立构建缓存与脚本局，Chrome 端口 A 4180、P 4875。
- Windows、Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1、Chrome 159.0.8154.113。HOWL_PYTHON 指向本机 uv CPython 3.12.16，PATH 前置临时工具目录 howl-026-av-9.0.2-b449 的 ffmpeg、ffprobe 9.0.2。HOWL_DIAGNOSTICS=0，进程内清空模型与云语音凭据。只用合成局、本机 SDK 响应及音频样本。未读取密钥、私局或调用收费服务。
- **本版引用（仅 C 级）** 无。旧轮原始片段只作输入，核对摘要后亲自重跑。原始材料由主会话本机保管，目录 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-c8e3-evidence`，含 HOWTO.md、prep/verified.json、*-install.log、*-status.log、trace/preflight/full/self/ended.log、probe-before/after.log（各为独立文件）、plan.json、runs.jsonl、每项同名日志和 R23*.fragment。R22 输入取同级 rev-c84e-evidence。无外发。

| 亲跑命令或步骤 | 退出和原始结果 |
|---|---|
| `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs` | 0、0，锁定 21 项。`0 failure(s), 15 warning(s)`，含 F45 延后和 F58、60、65 等跨 RFC 分配，保留警告 |
| 下述专项 | A 预检、P 变异前和还原后各 0，`Test Files 22 passed (22)`、`Tests 230 passed (230)` |
| A `pnpm verify` | 本机 11:23:20–11:29:41，首次退出 0。`pnpm test · 182.7s · 0`，client 67 文件 695 过、unit 175 文件 1980 过、meta 13 文件 124 过 |
| 上述 meta 内部 | `lint`、`format:check`、三配置 `typecheck`、unit、`build` 各 0。`All matched files use Prettier code style!`，引擎语句 1251/1300（96.23%）、行 1132/1165（97.16%）、分支 897/996（90.06%）、函数 98.97%。dist SHA-256 `8c479428ce5a897c3e70728006cc162f757d3e94fc2f61c6eb3ba53c91c46a84` |
| 上述浏览器 | `pnpm exec playwright test -c playwright.perf.config.ts · 5.8s · 0`，3 passed，含 5 次冷启动可交互中位数 ≤2 秒。`pnpm test:e2e · 190.7s · 0`，150 passed，含复盘、语音、身份交接与结果弹窗 |
| A 另设 HOWL_FAKE_AI=1，`pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self` | 0，成 10 / 败 0。逐文件计数 game-42 至 51 各恰好一次 GAME_ENDED |
| P 额外验证 | R23V 把 tests/e2e/replay-readability.ts 的 1280×800 改为 1024×768，保留 360×720 和原测试标题。`node node_modules/@playwright/test/cli.js test tests/e2e/replay.spec.ts -g "RFC-014 AC-7/8/20/21" --workers=1` 退出 0，1 passed，高宽和键盘断言命中。另有未改产品的反例 R23L、O、S、K 各退出 1，分见下文及 035 R4，未以全量通过覆盖 |

专项在各树根目录运行，命令如下。

```text
pnpm exec vitest run tests/server/llm/wolf-ready-inflight.test.ts tests/server/llm/wolf-expired-reply.test.ts tests/server/llm/wolf-ready-reentry.test.ts tests/server/llm/wolf-final-recovery.test.ts tests/server/llm/wolf-chat-restart.test.ts tests/server/llm/signup-recovery.test.ts tests/server/llm/decision-after-signup.test.ts tests/server/orchestrator-streaming.test.ts tests/server/stream-privacy.test.ts tests/server/stream-source.test.ts tests/server/replay-origin.test.ts tests/server/replay-usage.test.ts tests/server/replay-visibility.test.ts tests/server/replay-sources.test.ts tests/client/replay-fallback.test.tsx tests/client/replay-summary.test.tsx tests/client/replay-i18n.test.tsx tests/client/voice-source.test.tsx tests/client/speech-lines.test.ts tests/client/use-stream.test.ts tests/client/stream-recovery.test.tsx tests/client/app.test.tsx
```

PRD 为游戏及浏览器 Web 应用。已验本地 Chrome、桌面手机视口、会话、服务器、可重放性和首屏。按 D67，本轮不设其他浏览器门槛，实体机、其他浏览器、真实模型延迟与对话质量、真人旁观理解度和付费语音自然度均未验证。匿名、回合制、本轮未改账户或数据库，账户权限体系、数据库迁移和 N+1、持续帧率、原生商店、离线同步、SEO 不适用。会话隔离、旧快照读取仍须验证。

### 第二十三轮双向复核与变异

先在 A 完成全量，P 按上述专项和下列附加用例先跑绿。W 指 `tests/server/llm/wolf-final-recovery.test.ts`，O 指 `tests/server/orchestrator-streaming.test.ts`，F 指 `tests/server/llm/decision-after-signup.test.ts`。逐个向原测试临时追加单个旧片段，校验原版、片段和追加后 SHA-256 与旧轮一致。命令为 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <文件> -t <片段名>`。固定测试去掉标题过滤，客户端改用 client。仅计匹配用例。R22C 在竞选发言时由替身误返报名，按原记录剔除，改用 R22I。写后抛错的存储替身 C-494 与下列写前中断有别。

- **C-495 关闭**。R22G，seed 3、1 号狼玩家、100 秒阶段，16 秒发“建议五号”，31 秒 4 号发起第 6 个请求，31100 ms 玩家只按准备，31200 ms 本地 SDK 正常返回 ready 或 chat，提交前注入一次服务端中断。自原请求开始 3999/4000/4001 ms 重进 /play。提前恢复仍采纳原决定，到点及以后留下原超时与准备，各 6 次调用，无重问。与持续运行、先断后准备对照合计 18 过。M01、02 撤销恢复识别即重问。该中断属 010 §6 指定故障注入，未认定单靠刷新会触发。
- **C-496 关闭**。仍用有效回答，写前中断。R22B 在上述时点只准备、先准备再新话或反向，18 过。D 在 /play 前后发话，12 过。F 在上述时点发话、4002 ms 重进，12 过。A 另验内部时限，18 过。截止前新话使旧意见作废，到点或之后新话不能抹去第 6 次决定的故障，后续仍可讨论。M03–06 可使原断言失败。
- 相邻操作 R22E 主动取消后 10/4000/4001 ms 重进 9 过，R22I（F）先表态、取消、两次失败再合法发言，不误作三次故障，12 过。R22H（O）受控 50 字经实际 runGame、SSE 和前端 reducer，正文长度 0、16、33、50、50，终稿与原事件同 #36，1 过。以上 **A/B/D/E/F/G/H/I 在变异前和恢复后各 100 过**。另在 G 加无效 SPEECH_SKIP，R23R 断言一次 REJECTED，前后各 18 过。R23T 在 F 将消息自报时间偏移 ±60 秒，仍按服务端收件计，12 过。
- P 每次备份原字节、单点唯一字面替换、读回确认 SHA-256 改变、运行、按原字节还原、再验摘要与 Git 状态。下表每项均因目标断言退出 1。M02、04–06、21 使用已跑绿的附加测试，其他均落在专项。每个编号的文件、字面差异、过滤、原始失败和恢复分别见 plan.json、runs.jsonl、Mxx.log。45 次定向运行共 50 个文件操作，全部 `hit=true`、`restored=true`，无注入失败、环境失败或改错仍绿。

| 编号 | 单处改动 | 实际变红的测试行与失败数 |
|---|---|---|
| M01、02 | orchestrator 只认完全相同状态序号 | wolf-ready-inflight:116 多问 4 号，3 败。R22G W:426/429/432 原决定丢失且重问，6 败 |
| M03、04、05、06 | decision-delivery 不再结转新话到达时已过期的回复 | wolf-expired-reply:123 狼队超时为空，2 败。R22B W:426、D/F W:427 缺原决定超时，分别 8/4/8 败 |
| M07、08 | stream/committed 取消权限过滤或去掉 done 的来源 | stream-privacy:272 村民多见 #40，2 败。stream-source:35 来源变 undefined，4 败 |
| M09 | use-stream 两次就告警 | use-stream:116 提前告警，3 败 |
| M10、11 | replay/normalize 跳过归档核验或不查原始矛盾引用 | replay-origin:80 未置存疑，4 败。:97 错信 speaker，2 败 |
| M12、13 | registry 不保留终局统计，或 games 路由不按 seq 截断 | replay-usage:66 调用 3 变 4 等，2 败。replay-visibility:55 混入未来事件，3 败 |
| M14、15 | replay-helpers 不显示原序号，或 ReplayUsage 固定缓存值 | replay-fallback:182 缺 #8，1 败。replay-summary:47 缓存 640 不符等，4 败 |
| M16、17 | voice-source 放入代发和存疑台词，或跳过降级流权限 | voice-source:108 代发入队，4 败。:341 私密故障误报不稳定，1 败 |
| M18、19、20 | stream-recovery 不等首帧身份、use-stream 不清草稿、speech-history 不验狼聊局号 | speech-lines:87 丢合法告警、:330 残留半截、:308 混入他局，每项 1 败 |
| M21 | decision-delivery 不认仅 REJECTED 的序号推进 | R23R W:429 错失原决定，6 败 |

### 第二十三轮旧局反例

均为 P 原版产品代码，仅在 `tests/server/replay-origin.test.ts` 末尾逐个加入 R23L 或 R23O。用上述 unit 命令分别按标题过滤。复用 :9–43 的 archive，脚本终局第一次白天发言超时，以本局会话调用实际 GET /api/games/:id/replay，检查 200 响应中的原序号和来源。依据 D68、FR-12、F19/31、UI-8、007 §2.9、010 §2.5 AC-11/13、026 §2 AC-6、014 §2.6 AC-7/20。旧格式兼容与损坏样本属于明文验收，未声称新版正常写入会产生损坏快照。

**C-497 · 有原始证据的旧关联丢失，日期阶段相矛盾的关联却被采信。**

1. R23L 复建旧格式。公开 #60 是 5 号 `DEGRADED`，仅 seat、reason=model-error、fallbackText=“我先过。”，同时间 #61 为 5 号 `SPEECH` 同文，无新式前向引用。此顺序有历史生成路径，且 `tests/server/project/speech-source.test.ts:105` 明确与伪造前向引用区分。真实折叠至 FINISHED，project 和 timelineFromEvents 均确认 #61 系统代发、#60 指向 #61。`src/client/replay-labels.ts:156–171` 按序号方向判存疑。`src/server/replay/normalize.ts:31–44,78–101` 先重建，再无条件要求发言在降级前。释放前及 registry.release 后 GET 均把来源改成 uncertain，双向指针消失。R23L:155、161–164 对应测试失败，现代格式、先发言后旧凭据、显式前向错引三项对照通过。视角只应在其截止范围内使用可核实的证据，不能提前揭示后续发言。
2. R23O 的 mismatch-phase 在无原事件的归档保留 #60、#61 双向引用。发言仍在第 1 天 DAY_SPEECH，降级和其说明改为第 2 天 DAY_LAST_WORDS。:157–159 的断言失败，仍返回 system 及两个指针。上述 matches 未核实原日次和阶段。对照中完整快照不变、缺正向引用撤销、额外错误候选降为存疑、新式错引不建立关系，限定断言均过。
3. 建议沿用原事件校验出的旧格式结论，并在释放时保留可核实的依据。单独处理无原事件的双向指针、日次、阶段与唯一性，无法证实时两端一起降为存疑。不要对全部前向引用放宽限制或根据同文配对。

**C-498 · 旧归档可能把代发短句写成席位发言，原降级记录丢掉可读内容。**

1. R23O 在同对记录模拟旧字段。调用 save([]) 移除原事件，#60 仅旧文案“5 号发言：我先过。”及日次阶段，不含 speechSource、degradedSeq。pre037 无 evidence，pre032 有旧 speech evidence。#61 仍在 degraded 列表，只有旧的“5 号发言降级：模型超时或调用失败，系统已用短句替代（替代发言：我先过。）”而无结构化 degradation。字段与历史 `fbbc3a5^:src/server/replay/snapshot.ts`、`b5a73ba:src/server/replay/timeline.ts` 对照。只复建涉及的两条旧记录。
2. `src/server/replay/normalize.ts:49,61–63` 对无 evidence 的 #60 原样放行，未提示来源存疑。带 evidence 时正确标疑并去掉证据。两种 #61 都只剩“本轮降级（动作未知），原因未知，来源存疑”，原席号、短句丢失。R23O:147、149，连同 C-497 的阶段冲突共 3 败、4 过。
3. 建议为可识别的历史记录保留经白名单处理的玩家可读内容与原号，标明存疑，未知动作与原因维持未知。无法核实的记录不得成为本人原话或动机证据。不要因兼容旧记录直接回传诊断原文，也不要将所有历史事件改作发言。

### 第二十三轮核验与收尾

A、P 和原件在准备与收尾均通过同版校验。`node scripts/review-sandbox.mjs verify <root>` 退出 0，受控文件 SHA-256 `e7cf2ad510103076fd949fdbf39bc51d2fc55573363ac24c30db3632b17454e1`，索引 `a6664f851e1e58577062f29fb8b4123a1c5adb01e4537e6f5950a16c28c9602b`。依 SUBAGENT-REVIEW §3 双副本条件，A 在任何变异前全量通过并保持独立，P 在变异前后通过全部对应目标，逐次还原，故不重复第二遍全量。额外产品反例单列，未改为通过。

`git status --porcelain --untracked-files=all --ignored`、`git worktree list --porcelain` 与清单逐项核对。A 的 coverage、dist、node_modules、test-results 为 1、108、18435、81 文件。P 的 dist、node_modules、test-results 为 108、17079、1 文件。仅本轮依赖、缓存、合成局、覆盖、打包及浏览器产物，无补丁或额外输入。按产物 SHA-256 `37099d4413f8a346d444e5cce10c135830a6d39393fc48e101a01071adb9d6cd` 执行 cleanup，Git 已解除两处登记，Windows 目录残留退出 1。核查锁、清单、绝对路径与目录标识，未跟随联接。各树仅剩 node_modules 下含根 354 个真实目录、675 个树内联接、0 文件。分别整目录送回收站并核对两个原位置，finish 退出 0，`removed=true`。路径与锁消失。原件写前仍在待审 HEAD、状态干净，五份评审文档 SHA-256 均与启动时相同。

### 第二十三轮逐项验收

下表用测试文件名和行号定位，O、W、F 见上，S 为 tests/server/stream.test.ts，V 为 tests/client/use-stream.test.ts。除特别注明，均为本轮实跑的断言。

| AC | 实跑、反例与缺口 |
|---|---|
| 1 | unverified。O:488、V:62、121 验思考提示、首字切换和复位。没有真实单局连续 ≥30 轮自浏览器首个 SSE 至可见进度的 p95 ≤2 秒样本 |
| 2 | 所测通过。R22H 从生产调用、实际 SSE 到 reducer 出现三个中间正文，终稿与事件一致，O:488、V:75 和 llm/client-output 覆盖流式提取。未以合成时钟代替浏览器延迟 |
| 3 | unverified。无同口径完整发言 p95 ≤20 秒。TEST-STRATEGY:445 只跑三局无界面脚本无法取得浏览器渲染时间，依 PRD NFR-1 与 §6，差异记 RFCS §8.223 |
| 4 | 通过。O:488、984、V:62、galgame-stage 核对六阶段在调用前给 thinking、首字后切换 speaking |
| 5 | 通过。S:338–488、881、1264–1578、1919–2729、2890–3504，stream-recovery:580、651、861、898 及 M08 验三类终稿 id、流中和两次落盘边界、补发去重与超窗重拉 |
| 6 | 通过。S:178、189 任意字节切分中文无乱码，llm/client-output 验转义 |
| 7 | 通过。O:520、598、672、703、834、938 与 llm/commit-deadline 验阶段与总预算先后、≤10 字唯一短句、迟到无效、主动过麦和取消 |
| 8 | 通过。llm/request:182–221、284、304、decision-reentry、decision-after-submit、R22G 与 M01、02 验限次、到点禁重试、拒绝后重选、准备不重问 |
| 9 | 本轮实时路径通过。O:873、app:174、194、229、257、stream-source:35 及 R22B/D/F/G 断言首见署名、白话提示、id 和授权默认动作。旧复盘归 AC-11/13 |
| 10 | 通过。O:520、commit-deadline-batch、decision-resume、R22G、R23R 验下一席、连续序号、重放与原票、逾时补齐及拒绝不重复提交 |
| 11 | **失败 C-497、498**。replay-sources:43、54、159、238、263、299、392 与 R22B/D/F/G 对新记录、默认动作和缺原因有约束。R23L/O 的旧关联与短句仍错误 |
| 12 | 通过。O:634、1241、decision-outcome:313、V:208、270、328、app:307、R22E/I、M09、17 验三次才告警、第四次仍尝试、成功清零、取消和刷新续传不多计 |
| 13 | **失败 C-497、498**。O:984、1054、1140、1195、project/speech-source:105、batch-cancel、voice-source:85–295 核实六阶段同文、过麦、失败草稿及无播报。R23L/O 证明旧记录未保持来源。牌桌是否显示跳过另见 035 |
| 14 | 通过。S:1027、1087、1579、1763、2602、3419、stream-privacy、project/night-visibility、truth-guard、spectator、replay-visibility 和 M07、13、17 对照逐席授权、混合计数、误标与断点补发 |
| 15 | 所测通过。decision-outcome:118、147、161、281、llm/request、R22B/D/F/G、R23R/T 核对调用、原耗时、结果、取消、重选、已知用量与脱敏。相较上轮第 6 次决定由重复调用或结果缺失恢复为一次采纳或一次到期，未推算真实费用 |

### 第二十三轮五维结论

| 维度 | 结论 | 依据及建议 |
|---|---|---|
| RFC 符合度 | FAIL | 010 §2.5、AC-11/13，C-497、498。按上文补旧格式双向与缺字段用例 |
| 规则 | FAIL | normalize.ts:34、49、61 与 D68、F19、UI-8 不符。保留可读记录，区分有依据和无依据。R23R 验拒绝路径，无新引擎裁决 |
| 安全 | PASS | stream-privacy:272、decision-outcome:118、M07、13、17 验权限与白名单。保留对私密重连与异常记录的检查 |
| 性能 | NEEDS WORK | 原狼聊重复请求已消除，首屏达标。AC-1/3 缺真实 p95，后续须按 NFR-1 单独测量 |
| 可维护性 | NEEDS WORK | 原事件投影、归档、视角分别判定方向，建议统一对已验证关联的表达。§8.216 既有 ARCH-2 与旧超长文件建议维持原状态 |

**非阻塞建议**。把 R23R、T 的拒绝与时间戳边界保留为回归。C-495、496 的关闭限于已核实的中断组合。新增阻塞为 C-497、498，未验证项单列于 AC-1/3 与共用实跑。

## Round 24 -- 2026-12-27

**Changes requested · High**。初版先记故障、紧接代发的记录现在可以回查，C-498 的旧短句也已补齐。两条公开记录之间如果有一条不可见的旧故障，同一次代发在投影已核实、到了复盘却变成存疑，C-497 尚未完全解决。010 AC-11、13 在此只判定复盘数据，展示归 014、026。

### 第二十四轮共用实跑

本节供 010 R24、026 R14、014 R7、035 R5、023 R3 共用。全新上下文独立评审，无实现对话或实现参与。按 AGENTS、review-rfc、SUBAGENT-REVIEW 和 REVIEW-PROMPT 对照 RFC 抬头、实施记录、交付文件和实际调用，依 PRD、FEATURES、RULES、RFC、测试计划核验。写入前五项均为 Implemented，010 的 006 已 Reviewed，其余前置见各报告。对照 RFCS §8.158、201、204、215–223 及历次结论，涉及本批的上轮未结阻塞为 C-497 至 499。010/026/014/035 查全批和增量，023 对 CR-032 首审，未将旧记录算作本版验证。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，`codex/five-role-playtest-plan`，`git rev-parse HEAD` 为 `f74288fea334fb53790bfb6cb30316a00e2687bd`，`git status --short --branch --untracked-files=all` 只有分支，无暂存、未暂存或未跟踪文件。核对 `git merge-base --is-ancestor` 与 `git diff --stat`、`git diff --check`。整批 `b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c..HEAD` 为 215 文件 +40566/-2619。上轮 `c8e370c1bf17632783498bac5fd43f3003b37a00..HEAD` 为 25 文件 +1773/-63，含 a1616ca 的评审、1bc18da 的旧局修复和 f74288f 的过麦与拷问。祖先与两段差异检查退出 0，无删除、重命名或补丁。
- 原件逐份 `node scripts/review-context.mjs --base b5a73ba --previous c8e370c --rfc <id>` 均退出 0，023 的 previous 只用于核对同批增量。权限、事件归属、自动决策、公共协议、语音与赛后模型输入跨模块，五项均按 **D 完整**。
- **本人实跑**。原件 `node scripts/review-sandbox.mjs prepare 2` 建立 `C:/Users/10713/AppData/Local/Temp/howl-review-S7sfob` 下的 full（A，全量）与 probe（P，专项及探针），均为同版 detached。沙箱第一次无法创建工作树锁，安装时无法创建 pnpm 联接，两次 EPERM 分别经批准在本机权限下完成。独立 `pnpm install --offline --frozen-lockfile` 各 0，复用 281，下载 0。Windows、Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1、Chrome 159.0.8154.113，HOWL_PYTHON 指向 uv Python 3.12.16，PATH 前置 howl-026-av-9.0.2-b449 的 ffmpeg/ffprobe 9.0.2。HOWL_DIAGNOSTICS=0，进程清空模型与云语音凭据，只用脚本、替身、合成样本，未读私局或密钥。两树独立 node_modules、缓存和产物，TMP/TEMP 分别设在本树 node_modules/.tmp-review，A 首屏 4179、E2E 4180，P E2E 4881。
- **本版引用（仅 C 级）** 无。本轮本机材料由主会话保管，`C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-f742-evidence` 下的 context-*.log、prep.txt、*-frozen.log、skills.log、trace.log、preflight.log、full.log、self.log、ended.log、probe-before/after.log、run.cjs、各计划 JSON、runs.jsonl、R24*.fragment、同名日志和核对清单。上轮同级 rev-c8e3-evidence 与 rev-c84e-evidence 只取合成测试输入并校验片段摘要。
- PRD Product Type 为 game + web app。适用游戏结算、重放、权限、桌面/手机视口、交互、服务端与首屏。按 D67 自动验收用本地 Chrome，未实测其他浏览器、实体设备、真实模型延迟或回答准确性、云语音及真人理解度。匿名回合制、无数据库迁移，本批不涉及账户体系、数据库 N+1、持续帧率、原生商店、离线同步或 SEO，以上 N/A。仍须核对会话和终局权限。

| 亲跑步骤 | 退出及原始结果 |
|---|---|
| A `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs` | 各 0，锁定 21 项，`0 failure(s), 15 warning(s)`，保留功能跨 RFC 等警告 |
| A 预检及 P 前后专项 | A 去掉下述末个 replay-usage 文件，0，18 文件 213 过。P 全列前后各 0，19 文件 216 过 |
| A `pnpm verify` | 12:18:47–12:24:50 首遍 0。\[verify\] pnpm test · 157.6s · 0。客户端 68 文件 700 过，unit 176 文件 1998 过，meta 13 文件 124 过 |
| 其中工程检查 | lint、format:check、三配置 typecheck、unit 覆盖、build 均 0。All matched files use Prettier code style! 引擎行 1132/1165（97.16%），分支 897/996（90.06%），语句 1251/1300（96.23%），函数 289/292（98.97%）。dist SHA-256 `ed676f0f9ca87e1068db9eaad5cf5a6a33ce1275778a16b4014a05b7c61b9004` |
| 其中浏览器 | `pnpm exec playwright test -c playwright.perf.config.ts` 5.8s，0，3 passed，含五次冷启动中位数 ≤2 秒。 `pnpm test:e2e` 198.6s，0，152 passed，含新增双端过麦与动态交接 |
| A 另设 HOWL_FAKE_AI=1，`pnpm selfplay --games=10 --seed=42 --out=<A>/node_modules/.tmp-review/self` | 12:24:55 完成，0，成 10 / 败 0。逐份统计 game-42 至 51 均恰好一个 GAME_ENDED |
| P 额外合成对照 | R24D 原样取 R22H，50 字通过本地 SDK、runGame、SSE 与 reducer 得到长度 0/16/33/50/50，均 #36。R24J 同会话另开两局，R24E 四种 5 号同文情形，V 改 1024 宽，分别 1、2、4、1 过，退出 0。另有不改产品的失败见下文及 023 R3 |

专项命令如下。

```text
pnpm exec vitest run tests/server/replay-origin.test.ts tests/server/replay-sources.test.ts tests/server/replay-visibility.test.ts tests/server/postmortem.test.ts tests/server/postmortem-context.test.ts tests/server/postmortem-route.test.ts tests/client/speech-skip.test.tsx tests/client/speech-lines.test.ts tests/client/voice-source.test.tsx tests/client/replay-fallback.test.tsx tests/client/replay-summary.test.tsx tests/client/event-panel.test.tsx tests/server/orchestrator-streaming.test.ts tests/server/stream-source.test.ts tests/server/stream-privacy.test.ts tests/client/use-stream.test.ts tests/client/stream-recovery.test.tsx tests/client/app.test.tsx tests/server/replay-usage.test.ts
```

### 第二十四轮反向验证

P 先跑专项和上轮 R23L、O、K、S，分别 4、7、1、1 项通过，撤回单处保护，逐条按字节还原，再跑相同目标。每次先核对 HEAD 与 Git 状态、现有文件与提交字节，保存备份。替换前确认唯一命中，读回改后 SHA-256，运行后恢复并校验 SHA-256 及状态。脚本 run.cjs 配合 before、reverse、after、edges、extra、edgecheck 各 JSON，逐次实参、文件路径、摘要、退出和断言见 runs.jsonl 与同名 .log，标题过滤只计命中项。M 为固定套件，B 用相同单点撤回加上轮输入，不把改动测试当作产品故障。以下 M/B 各退出 1 均命中预期。

- Vitest 用 `node node_modules/vitest/vitest.mjs run --project unit --disableConsoleIntercept <文件>`，客户端项目换 client。临时样本仅向表述的测试文件末尾逐个追加相应片段，加 `-t <编号>`，R24D 过滤 R22H。R23L、O 在 tests/server/replay-origin.test.ts，K 在 tests/client/event-panel.test.tsx，S 在 tests/e2e/speech-source.spec.ts。片段取上轮 SHA-256 验证。S 只将取行选择器 `.feed__line[data-seq]` 改为 `.feed__list [data-seq]`，允许独立中性记录，其余保留。
- P 浏览器参数为 `node node_modules/@playwright/test/cli.js test <文件> -g <标题> --workers=1`。S 过滤 R23S，V 在 tests/e2e/replay-readability.ts 把 1280×800 调整至 1024×768，保留 360×720，执行 tests/e2e/replay.spec.ts，过滤 `RFC-014 AC-7/8/20/21`。仅更改测试样本，均为当前代码实跑。

| 编号 | 单点撤回 | 实际失败断言及数量 |
|---|---|---|
| M01、B1 | normalize 不认旧式先降级 | replay-origin:152，R23L:287，#61 的 system 消失，各 1 |
| M02、B2 | replay-labels 不认下一条发言 | replay-origin:147，R23L:281 缺系统代发，各 1 |
| M03、B3 | 略过 consistentPair | replay-origin:211 五种冲突仍属系统，5。R23O:283 仍有 #60，1 |
| M04、B4 | 无结构化证据不再识别旧发言 | replay-origin:186 无 uncertain，3。R23O:273 缺来源存疑，1 |
| M05、B5 | 旧故障统一丢弃可读信息 | replay-origin:189 无 5 号，3。R23O:275 短句丢失，2 |
| M06、B6、B7 | speech-history 跳过所有普通及竞选过麦 | speech-skip:168 空列，4。R23K:1013 面板与列表共零条，1。R23S 手机桌面首屏及刷新缺 9、3 号过麦，1 |
| M07、08 | 只记普通过麦，或将过麦计作新发言 | speech-skip:168 缺两条竞选，3。:309 多出新增按钮，1 |
| M09、10、11 | 赛后直发不可靠正文、去除补票标记、取消动机顺序检查 | postmortem:344 缺无可用表态，5。:346 带出默认票理由，4。:385 出现跨轮动机，1 |
| M12 | games 拷问直接读原快照 | postmortem-route:209 串局 409 变 200 及错档未还原，2 |
| M13、14、15 | 取消 committed 权限或来源，告警改为连续两次 | stream-privacy:272 多出 #40，2。stream-source:35 缺来源，4。use-stream:116 提前告警，3 |
| M16 | 去掉席位回看截止 | replay-visibility:55 出现后续事件，3 |
| M17、18 | 不限制可播来源，或取消流权限 | voice-source:108 多播代发，4。:341 无权者收到模型不稳定，1 |
| M19、20、21 | 固定缓存数、追加审计时重算用量、详情移除原序号 | replay-summary:47 缓存错误，4。replay-usage:66 调用数 3 变 4 等，2。replay-fallback:182 缺 #8，1 |

### 第二十四轮旧式凭据

**C-498 关闭**。R23O 从真实终局取同席的公开发言 #60 与故障 #61，模拟已释放快照。移走来源、引用和结构化故障后，旧发言有无 evidence 均保留原句并标疑，不作原话证据。原故障也保留 5 号及“我先过。”，原因未知。replay-origin:165–194 还检查竞选、遗言。撤回任一段保护分别命中 M04/05、B4/5，恢复后过。

**C-497 部分解决，仍阻塞**。R23L 的 #60 先报故障、#61 紧接发言，在授权投影、视角解释、完整复盘、释放后读取均能保留。R23O 的日期阶段矛盾在无原事件时撤销双向引用，另测新式前向错引、缺指针、重复候选及完好快照。M01–03、B1–3 分别命中，恢复后通过。相邻情形如下。

1. 对照 RFCS §8.204 C-438 和 tests/server/project/speech-source.test.ts:124，P 仅向 tests/server/replay-origin.test.ts 追加 R24B.fragment，按标题 R24B 运行，退出 1，2 败 3 过。archive 在脚本局首次白天发言超时。以同毫秒的旧凭据替换该组，#60 公开 5 号 model-error、“我先过。”、无阶段和新式引用。中间插入另一席无阶段、不可向本席展示的旧故障，#62 为 5 号同文 SPEECH，无来源字段。插入两条时原话为 #63。重排后续序号，真实引擎折叠至 FINISHED。
2. 两种情况下，1 号投影均不见 #61，仍声明 #60 指向 #62 或 #63，原发言标 system。timelineFromEvents 同样保留反向指针。可是 `src/client/replay-labels.ts:156–162` 要求正向引用只能等于故障序号加一，视角变成“来源存疑”。`src/server/replay/normalize.ts:90,101,164` 重建后再次应用同一限制。会话内 GET /replay 在 registry.release 前后都把原话改为 uncertain，文案出现“来源存疑 · 系统代发”，两端的指针均消失。失败行 :286、293–296。此处未发现越权读出 #61 的内容。
3. 直接相邻、反向（先原话后故障，中间也有隐藏故障）均正确。真实的过麦应截断配对。首次 R24H 的 barrier 另插一次 6 号动作，折叠时因重复发言失败，剔除该样本。R24B 改为将原 5 号发言替换为过麦、6 号为下一位，过麦确实阻止关联，对照通过。R24H 的两处归属失败均在有效的 R24B 独立重现。
4. 依 D68、FR-12/46、F19/31、UI-8 和 007 §2.9，建议保留按授权原事件核实的结论，释放时存下复核所需依据。不能单靠序号间隔否定已证实的关联，也不能无条件接受任意未来引用。继续挡住跨轮、真实操作、重复候选及从选中节点看未来。

### 第二十四轮恢复与收尾

P 的 R23L/O/K/S 恢复后仍分别 4/7/1/1 过，固定 19 文件 216 过。补查 R24B/G 后恢复并运行 `node node_modules/vitest/vitest.mjs run --project unit tests/server/replay-origin.test.ts tests/server/postmortem.test.ts tests/server/project/speech-source.test.ts`，0，3 文件 58 过。44 次附加调用、51 次文件变更全有 hit、restored 与字节摘要，包含 28 次单点产品变异。未以还原后正常测试冲销新增行为失败。

原件和 A、P 的 HEAD、受控文件和索引经 prepare 与 `node scripts/review-sandbox.mjs verify <root>` 核实一致，文件 SHA-256 `3a48b2ac3fd5b5f3b6da6f9dab62e69ff9dbd328554df994fd5271e86d58a456`，索引 `cd3b1541102f3891c72088a2bdbe3d6cf99a4b751d6f00de571393c7ab9a6a69`。全量先在 A 跑完，变异仅在 P，专项还原后通过，按 SUBAGENT-REVIEW §3 双副本规则省去第二次全量。

清理预检在普通沙箱遇 Git 所有者拒绝，改回创建时的权限。路径初用正斜杠被校验拒绝，改用 prepare 原样路径后 verify 退出 0，无 Git 配置变更。对照 `git status --porcelain --untracked-files=all --ignored` 和工作树登记。A 只有 coverage 1、dist 109、node_modules 18448 和 test-results 81 文件，P 为 dist 109、node_modules 17073、test-results 1。核对各树依赖、编译缓存、脚本与浏览器产物。以输出摘要 `636430c3f594338685f2bc57da9ac3f4e5c2e79b72b8a932293a01f0fa4955a9` 调用 cleanup，已撤登记，Windows 目录残留退出 1。按锁、清单、目录标识重验，不跟随联接，各副本仅 node_modules 下含根 354 个真实目录、675 个内部联接、零文件。目标已随 Git 移除，逐项用撤下前清单确认均为本轮树内依赖。整棵分别送回收站，核对原位置，再用 finish 收回清单和锁，退出 0，removed=true。原件写前仍为同版干净，六个目标文档原始字节均与 HEAD 一致。

### 第二十四轮逐项验收

下文 O 为 tests/server/orchestrator-streaming.test.ts，S 为 tests/server/stream.test.ts，V 为 tests/client/use-stream.test.ts。其余文件按同名测试定位。除明确标注的缺口外均为本版实跑。

| AC | 证据与结论 |
|---|---|
| 1 | unverified。O:488、V:62/121 验首字与提示，未用真实模型取得单局连续至少 30 次从浏览器首个 SSE 到可见进度的 p95 ≤2 秒 |
| 2 | 通过。O:488、V:75、llm/client-output 及 R24D 的 50 字同一序号有三个中间态，终稿等于引擎事件 |
| 3 | unverified。无同口径完整发言 p95 ≤20 秒。沿用 RFCS §8.223，TEST-STRATEGY:445 的无界面三局不能替代 NFR-1，未获准计费 |
| 4 | 通过。O:488/984、V:62、galgame-stage 分别验六相位、thinking 和正文切换 |
| 5 | 通过。S:338–488、881、1264–1578、1919–2729、stream-recovery:580/651/861 及 M14 对照三类终稿、两次落盘之间重连、补发去重和超窗重读 |
| 6 | 通过。S:178/189 逐字节切分中文，llm/client-output 验转义无替代字符 |
| 7 | 通过。O:520/598/672/703/834/938、commit-deadline 验两个截止点、短句长度、单次落盘、迟到与取消 |
| 8 | 通过。llm/request:182–221、284/304、decision-reentry、decision-after-submit 与 wolf-ready-inflight 对照重试、拒绝、到点和准备不重问 |
| 9 | 实时路径通过。O:873、app:174/194/229/257、stream-source:35 验首次署名、说明、默认动作和 id |
| 10 | 通过。O:520、commit-deadline-batch、decision-resume、wolf-expired-reply 断言原票保留、仅补缺票、下一席、序号与重放 |
| 11 | **失败 C-497**。replay-sources:43/54/159/238/263/299/392、R23L/O、M01–05 验现代与相邻旧记录，R24B 仍丢原号 |
| 12 | 通过。O:634/1241、decision-outcome:313、V:208/270/328、app:307、M15/18 核对仅连续三次提示、第四次仍尝试、成功清零及刷新不重报 |
| 13 | **失败 C-497**。O:984/1054/1140/1195、voice-source:85–295、speech-skip、M17 验六阶段同文、过麦、草稿不残留与免播。R24B 的旧关联在读取中丢失 |
| 14 | 所测通过。S:1027/1087/1579/1763/2602、stream-privacy、night-visibility、truth-guard、replay-visibility、M13/16/18 覆盖身份、私密计数、断点和误标。R24B 的隐藏内容本身未进入公开视图 |
| 15 | 合成验证通过。decision-outcome:118/147/161/281、request、wolf-ready-inflight、wolf-expired-reply 核实调用、耗时、拒绝、取消和最终补位。旧轮故障分布仅按 R23 双向记录追溯，未另取真实局用量或外推真实原因 |

### 第二十四轮五维结论

| 维度 | 结论 | 发现及建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-11/13，normalize.ts:90。把 R24B 纳入旧格式回归 |
| 规则 | FAIL | C-497 违反 UI-8 的原序号关联。C-438 已证实的投影结论应在下游保留 |
| 安全 | PASS | M13/16/18 验权限，保留隐藏记录不外显的约束 |
| 性能 | NEEDS WORK | 首屏达标，AC-1/3 仍须另按真实样本计时 |
| 可维护性 | NEEDS WORK | 客户端与归档重复假设相邻序号，建议统一已核实关联的消费方式 |

**非阻塞建议**。沿用 §8.216 的历史共享层与文件行数事项。将可信旧凭据对照放在同一测试内，逐一看授权视角、当前快照及释放后快照。

## Round 25 -- 2026-12-27

**Implemented · Medium · 真实延迟未验证**。C-497 的投影、整局与释放后关联均已恢复，未发现仍需返工的 010 降级链问题。AC-1、3 缺少必需的同局浏览器真实模型实测，不能签署 Reviewed。

CR-032，待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。直接前置 006 Reviewed。核对 §8 末轮与 0e35612，实施摘要未单列完整逐文件清单，补查 normalize、replay-labels 和 replay-origin 及下游。

### 第二十五轮共用实跑

本节、反向验证及收尾供 010 R25、026 R15、014 R8、035 R6、023 R4、036 R3、037 R6 共用。全新上下文，未参与实现，未见实现对话。以下均为**本人实跑**。**本版引用（仅 C 级）无**。旧报告用于核验范围和历次未结项，旧探针只取样本，在本版重新执行。

- 原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`。`git rev-parse HEAD` 为 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。`git status --short --branch --untracked-files=all` 只有分支行。核对 `git worktree list --porcelain`、`RFCS.md` §2、§3，各份抬头和实施记录。七项起初均 Implemented，前置均 Reviewed 或同批 Implemented。对照 PRD FR-9/12/32/35/46/56、D67–69、NFR-1/13/16、FEATURES、RULES、RFCS §8.201/204、§8.216–224 与 TEST-STRATEGY 的七节。
- 对七个编号分别运行 `node scripts/review-context.mjs --base b5a73ba0616e79e6bcc5eaaec54c57543ea8c33c --previous f74288fea334fb53790bfb6cb30316a00e2687bd --rfc <编号>` 均退出 0。整批 241 文件 +43742/-2652，前五项上轮以来 53 文件 +3263/-120。逐项核对 `git merge-base --is-ancestor`、`git diff --check`、文件清单与增量正文，基线、f74288f、评审 0a7d612、0e35612、f370abf 均可追至 HEAD，无删除、改名、暂存、未提交或未跟踪输入。036/037 另从各自 R2/R5 及本批总差异查起。部分最新实施记录只列模块或指向联合验证，按实际 diff 补查。公共协议、视角权限、模型消息、投票与跨层测试相连，维持 **D 完整**。
- 证据在本机 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/rev-dabb-evidence`，由主会话保管。`commands.txt`、`commands-probe.txt` 为实际命令和过滤路径。`runs.jsonl` 按标签保存 argv、退出码、命中、备份/修改摘要及还原校验，`<标签>.log` 为原始输出。`first/nearby/reverse/extra/last/weights.json` 为具体替换和标题。`R24*.fragment` 来自上轮合成样本，逐份核对，R25 系列本轮新增。无真实用户局或线上调用。
- `node scripts/review-sandbox.mjs prepare 2` 从干净提交建 `C:/Users/10713/AppData/Local/Temp/howl-review-SqPKCi` 下的 `full`（F，先全量）和 `probe`（P，后变异）。初次普通权限写 Git 锁、离线安装建联接受限，改用已批准权限，核对两处独立登记、锁文件与 `pnpm install --offline --frozen-lockfile`，各自退出 0，281 复用、0 下载。Windows，Node 22.24.0、pnpm 10.33.0、Vitest 5.1.0、Playwright 1.65.1、Chrome 159.0.8154.113、Python 3.12.16、ffmpeg/ffprobe 9.0.2。副本各用本地依赖与缓存、`node_modules/.tmp-review` 临时目录，F 4179/4180，P 4881，关诊断 `HOWL_DIAGNOSTICS=0`，清空模型与云配音凭据。

| 亲自执行 | 退出与关键输出 |
|---|---|
| F `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs` | 0、0。21 个锁定技能一致。`0 failure(s), 15 warning(s)`，含多 RFC 共用功能与 F45 延后。见 skills、trace 日志 |
| F `pnpm exec vitest run` 后接下列 27 文件 | 0，`27 passed (27)`，`306 passed (306)`，preflight.log |
| F `pnpm verify` 不筛选，full.log | 首次退出 0。`[verify] pnpm test · 173.9s · 0`。客户端 71 文件 725 过，单元 178 文件 2008 过，工程 13 文件 124 过。lint、format:check、typecheck（三份 tsconfig）、build 都退出 0。`All matched files use Prettier code style!`。dist SHA-256 `6ac056f041e8213e00c176d77f6d25b1dfd5f0381ae1fc83fe68dd1190ada997` |
| F 引擎覆盖与同次浏览器 | coverage-summary 行 1132/1165（97.16%）、分支 897/996（90.06%）、语句 1251/1300、函数 289/292。`pnpm exec playwright test -c playwright.perf.config.ts` 用时 5.5 秒，0，3 passed，五次冷启动中位数门槛通过。`pnpm test:e2e` 用时 205.0 秒，0，`164 passed (3.4m)`，含语音、手机桌面和下列两项 P 对照 |
| F `HOWL_FAKE_AI=1` 后 `pnpm selfplay --games=10 --seed=42 --out=<F>/node_modules/.tmp-review/self` | 0，10 局成功，失败 0。另逐份数 42–51，均恰好一个 GAME_ENDED，见 self.log、ended.log |
| P 同 27 文件，probe-before.log、probe-after.log | 退出 0→0，全部 306→306。其间 R24B/P/G 分别 5/4/4 过，反向撤回后按相同标题和片段复跑各 5/4/4 过。R24E 四种同文、R24D（标题 R22H）流式 50 字、R24J 两种重开均 0，共 7 过 |
| P `node node_modules/@playwright/test/cli.js test tests/e2e/replay.spec.ts -g <标题> --workers=1` | V 在 replay-readability.ts 换桌面为 1024×768，保留 360×720，标题 RFC-014 AC-7/8/20/21，0，1 过。R25A 只给 RFC-037 AC-9 加断言，1，1 败。还原后两个标题以 `RFC-037 AC-9\|RFC-014 AC-7/8/20/21` 同跑，0，`2 passed (11.7s)`，after-e2e.log |
| P 只加样本，无产品变异 | R25B 4 败 2 过、R25M 2 败 2 过、R25C 3 败，各退出 1。R25F、R25W 各 1 过，退出 0。见 014 C-503、023 C-500 及 037 C-503/504、C-337/353。均为定向筛选，筛掉的其他测试不计入通过数 |

27 文件为 `tests/server/*.test.ts` 的 replay-origin、replay-sources、replay-visibility、postmortem、postmortem-defaults、postmortem-input、postmortem-context、postmortem-route、orchestrator-streaming、stream-source、stream-privacy、replay-usage、replay-evidence，以及 `tests/client/*.test.tsx` 的 speech-skip、speech-lines、voice-source、replay-fallback、replay-summary、event-panel、use-stream、stream-recovery、app、speech-anchor、observatory-source、replay-source、replay-evidence、previous-speech。其中 speech-lines、use-stream 为 `.test.ts`。下文同名文件按项目路径定位，浏览器在 `tests/e2e`。

PRD 为 game + web app。已查引擎合法动作、重放、投影、鉴权、渲染与键盘、请求时序、回合与重开。无新未裁决规则分支或规则私自兜底。原生应用/商店、独立 SDK、数据管道、SEO、实时帧循环及持久数据库迁移 N/A。D67 按本机 Google Chrome。其他浏览器、实体手机、系统软键盘与读屏听感、真实麦克风、云语音、线上模型、人工旁观及真实用户历史局均 **unverified**。合成数据只证明所列链路，不能推断线上出现频率。

### 第二十五轮反向验证

先完成 F 全量，P 有定向基线。P 用 `node <证据目录>/run.cjs <计划名>` 从 P 根单次改动。逐文件比对 HEAD、备份当前字节、要求唯一替换并回读变动摘要，finally 写还备份、复核 SHA-256 和 Git 状态。每项单独执行 `node node_modules/vitest/vitest.mjs run --project unit` 或 `--project client`，附 `--disableConsoleIntercept <测试路径>`，M 测整份文件，B 另追加已跑绿的独立样本并用 `-t <标题>`。表中数字为 **实际失败项数**，全部退出 1 且命中目标断言，原输入和恢复结果见上表。无注入或环境错误。另有一例撤回仍绿，单列于表后。

| 编号 | 单点撤回或改坏 | 定向断言与实测 |
|---|---|---|
| M01、B1 | normalize.ts:107 旧顺序只收紧邻 | replay-origin:163、R24B:305–308 分别 2、2 项，隔一或两条隐藏故障后误标存疑 |
| M02、B2 | replay-labels.ts:162 视角也只收紧邻 | replay-origin:158、R24B:298 各 2 项，失去系统代发说明 |
| M03–05 | normalize.ts:111/132/118 依次跳过关联核实、关旧发言识别、删旧故障内容 | replay-origin:223/198/201 分别 5/3/3 项，冲突获信、漏存疑、漏座号及短句 |
| M06–08 | speech-history.ts:106/105 全漏过麦、漏竞选，SpeechFeed.tsx:98 把过麦计作发言 | speech-skip:168/246/269/309/334–335 分别 4/3/1 项，历史少行或新增提示多报 |
| M09–11 | postmortem-evidence.ts:224/182/144 直接给出存疑正文、删补票标记、放过动机错配 | postmortem:348/384/390 分别 5/4/1 项，不可引用的内容进入事实或漏系统说明 |
| M12 | routes/games.ts:633 绕过快照重读 | postmortem-route:209/281 共 2 项，串局等本应 409 却 200 |
| M13、14 | stream/committed.ts:66/80 绕过可见性、删来源 | stream-privacy:272/287 共 2 项多出私密记录，stream-source:35/118/259/384 共 4 项来源丢失 |
| M15、16 | use-stream.ts:266 改为两次告警，routes/games.ts:211 取消节点截断 | use-stream:116/218/338 共 3 项提前警告，replay-visibility:55 共 3 项越过所选序号 |
| M17、18 | voice-source.ts:26/171 放行全部来源、取消故障筛选 | voice-source:108/147/189/273 共 4 项入队或等候错误，:341 一项多出私密提示 |
| M19–21 | ReplayUsage.tsx:6 固定缓存，game-registry.ts:415 不保留终局用量，replay-helpers.ts:109 省略原号 | replay-summary:47/70/81/136、replay-usage:66、replay-fallback:182 分别 4/2/1 项数字、冻结用量、定位错误 |
| M22、B3 | postmortem-evidence.ts:241 关默认动作标识 | postmortem-defaults:90/105、R24P:445 各 2 项，不上警与留警缺补位限定 |
| M23、B4 | server/postmortem.ts:134 把对局数据放回 system | postmortem-input:125 四项、R24P:440 一项，玩家原话进入系统段 |
| M24、B5 | llm/prompts/postmortem.ts:26 移除公开发言禁令 | postmortem-input:124 四项、R24G:440 一项，缺明确禁止执行 |
| M25–27 | speech-anchor.ts:31 取消来源限制、previous-speech.ts:86 让无效记录覆盖前句、EventPanel.tsx:232 错指最近记录 | speech-anchor:82/101/174/230 五项误认 #65，previous-speech:37/216/267/355 四项丢前句，speech-anchor:174/230 三项 #63 变 #65 |
| M28–30 | replay-evidence.ts:31/158/261 放行缺来源、忽略补票、回查只看 speech 类型 | replay-source:164/206/345/250 分别 2/1/1 项，无效引用有了理由或投前错跳 |
| M31 | GameFooter.tsx:184 清空上一句 | previous-speech:139/355 两项找不到上一句 |
| B6 | replay-evidence.ts:71 只查半票存在 | R25W:386 一项，4 号警长被错算作普通 1 票。R25W 在变异前后各 1 过 |

- **仍绿**。同 B6 放宽条件，用 `node <证据目录>/weights.cjs weights` 跑 `--project client --disableConsoleIntercept tests/client/replay tests/client/curtain-call.test.tsx --maxWorkers=2`，W-before/loose/after 各 10 文件 73 项、退出 0。已确认注入成功，B6 针对同一变更会失败。原实现校验正确，保留 037 非阻塞 C-353。
- **前置检查**。P 用 gate.cjs 把直接前置单独从 Implemented 改为 Changes requested。`node scripts/task-context.mjs --rfc <后项> --role reviewer` 对 026→035、014→023、035→036、023→037 均 0→1→0，拒绝原因各指所改前置。逐次恢复 RFCS.md 摘要，见 gate.log。结论仍按原文和本轮各项实质结果判定。

### 第二十五轮收尾

两处均由本轮创建，未叠补丁或外来输入。`node scripts/review-sandbox.mjs verify <root>` 退出 0，核实三处版本、登记、干净状态、受控字节及索引与准备时一致。文件 SHA-256 `5faf7311a82cdf0200ba08aa5a8aed9256b0f8c2abcd8ea33b04d13762c8bf6c`，索引 `f1106cc47761b28744fea6a56c3309287fa62e996fa625745f84e3705ea5f707`。满足 SUBAGENT-REVIEW §3 双副本条件，F 不做探针，P 前后实跑目标，省去第二次全量。额外样本显出的产品与测试缺口另列，未以恢复后绿灯覆盖。

逐处 `git status --porcelain --untracked-files=all --ignored -z` 仅本次安装、构建、测试产物。F 覆盖 1、dist 109、依赖及临时文件 18460、测试输出 81，P 的 dist 109、依赖及临时文件 17083、测试输出 1，各 675 个内部联接。先留存清单、链接目标、日志和 80 张 M-7 图，再以已核实摘要 `d101deec6eadcc5f95d939597ea25ef76c9dd578c432d12c048b06df321e8444` 执行 `node scripts/review-sandbox.mjs cleanup <root> <摘要>`。退出 1，Git 登记均已解除，Windows 目录残留。复核目录标识、实际路径、根下仅真实 node_modules、不跟随链接逐项核对，各余 353 个子目录、675 个原内部 junction、零文件。各将整份副本投入系统回收站并逐份核实原位置。`finish <root>` 退出 0，`removed:true`。原件 HEAD 不变，只有分支行。之后仅写七份评审及 RFCS.md。

### 010 复核边界

**C-497 关闭**。R24B 让旧式 #60 先发生，5 号“我先过。”在 #61、62、63 分别出现，间隔只含 0/1/2 条他席隐藏故障。授权视角说明、整局读取和释放后双向序号均指同一条，其他故障内容未进入公开投影。原句 #60 先于故障 #62 也正确。5 号已过麦、6 号同文的对照不冒认。撤回两侧分别见 M01/02、B1/2。R25B 改的是已释放快照中没有降级指针的独立发言证据，R25C 读到的旧故障已明示未知，后续分别在 014/037 的原话核验、023 的模型事实筛选失败。未将其计作流式署名或已配对降级再次失效。

O、S、U 分别指 tests/server/orchestrator-streaming.test.ts、tests/server/stream.test.ts、tests/client/use-stream.test.ts。

### 本轮逐项验收

| AC | 断言与结果 |
|---|---|
| 1 | unverified。O:488、U:62/121 验进度可见。没取得单局连续 ≥30 次真实发言从首个 SSE 起算至可见的 p95 ≤2 秒。 |
| 2 | 通过。O:488、U:75、llm/client-output 与 R24D 走本地 SDK 替身、runGame、SSE 和 reducer。#36 的 50 字长度序列 0/16/33/50/50，终稿与事件相同。 |
| 3 | unverified。缺同口径完成渲染的 p95 ≤20 秒。依 PRD NFR-1 与 §8.223，TEST-STRATEGY:445 三局无界面日志不能替代。 |
| 4 | 通过。O:488/984、U:62 与 galgame-stage 核实六相位先 thinking，再切换为正文。 |
| 5 | 通过。S:338–488/881/1264–1578/1919–2729、stream-recovery:580/651/861 验断在流中、终稿和降级之间及之后的序号、补发、去重、超窗快照。M14。 |
| 6 | 通过。S:178/189、llm/client-output 在字节边界切中文并核对转义后的正文。 |
| 7 | 通过。O:520/598/672/703/834/938 与 commit-deadline 核对阶段和总预算先后、迟到忽略、短句长度与单次提交。 |
| 8 | 通过。llm/request:182–221/284/304、decision-reentry、decision-after-submit、wolf-ready-inflight 对照可恢复错误、超时、拒绝重选和预算耗尽时的请求数。 |
| 9 | 通过。O:873、app:174/194/229/257、stream-source:35 核对首次可见说明、来源、非发言动作与故障 id。 |
| 10 | 通过。O:520、commit-deadline-batch、decision-resume、wolf-expired-reply 比较已投不改、只补未投、后席继续、重放与原序号。 |
| 11 | 通过。replay-sources:43/54/159/238/263/299/392、replay-origin:158–225，R24B、M01–05 验顺序、原短句、旧动作不猜和真实默认票。 |
| 12 | 通过。O:634/1241、decision-outcome:313、U:208/270/328、app:307 与 M15/18 验不提前警告、成功归零、继续尝试及重连不重复。 |
| 13 | 通过。O:984/1054/1140/1195、voice-source:85–295、speech-skip、R24B 和 M17 对照六阶段、同文与伪标签、主动过麦、免播、旧局有无可信关联。 |
| 14 | 通过。S:1027/1087/1579/1763/2602、night-visibility、truth-guard、stream-privacy、replay-visibility 逐席查身份、私密计数、公告与节点权限。M13/16/18。 |
| 15 | 合成范围通过。decision-outcome:118/147/161/281、request、wolf-ready-inflight、wolf-expired-reply 区分请求耗时、取消、拒绝、重选、最终动作及用量。旧故障分布参见 R23 历史，不重取实际用户局或推断未知原因。 |

### 本轮五维核查

| 维度 | 判定及依据 |
|---|---|
| RFC | NEEDS WORK。§6 与 AC-1、3 尚无真实 p95。保留测量口径。 |
| RULES | NEEDS WORK。RUL-22、ARCH-11 相关行为正常。§8.216 已记的 ARCH-2、STYLE-6 长文件仍在，分步拆分。 |
| 安全 | PASS。committed.ts:66、games.ts:211 的可见性和截断限制有效。保留 M13/16 反例。 |
| 性能 | NEEDS WORK。冷启动达标，真实模型首字和整轮仍缺数值。 |
| 可维护性 | NEEDS WORK。normalize.ts:86–111 已区分间隔和行动隔断，建议长期保留过麦隔断与旧顺序两种样本。 |

**未验证与交接**。本轮没有真实付费授权。只在允许实测后记录同一局逐句浏览器时点、样本量与两项 p95，再复核。无已证实的延迟超标或其他 010 阻塞缺陷。
