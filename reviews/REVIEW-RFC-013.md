# REVIEW · RFC-013 · Round 1

> 评审时间：2026-11-19 · 被评审提交：`14cf5d7 feat(rfc-013): 事件面板、观战与真相视图`
> 评审方式：全新上下文的 subagent，只读仓库文件；本会话没有写过 RFC-013 的实现代码。
> 结论：**Changes requested**

本轮用户点名四件事：**AC-11 零副作用、AC-12 对局中拒绝真相、AC-13/14 记事板不进投影与提示词、ACL 8/9/10 的「关→开→关」是否真的断言过**，外加已批准的 A 方案（点面板条目 → 发言流高亮/定位到对应 `seq`）。先给这五项的直接回答，再展开完整 AC 审查。

| 用户点名项 | 结论 | 最短证据 |
|---|---|---|
| **A 方案 / AC-4** | **功能不成立，不只是测试弱** | 面板条目的 `seq` 全部来自 `PLAYER_DIED` / `VOTE_REVEALED` / `PHASE_CHANGED`；发言流的行 id 只来自 `SPEECH`。事件 `seq` 全局唯一，因此面板条目的 `seq` **永远不可能等于**某条发言的行 id，`highlightSeq` 永远匹配不到。临时探针：feed id `["4"]`，面板按钮对应 seq 2 / 3，逐个点击后 `highlighted=0`。测试只断言 `onJump` 收到 seq，没有断言 DOM 高亮。 |
| **AC-11 零副作用** | **未验证** | 只断言 `client.submit` 调用 0 次、`client.truth` 调用 1 次（`tests/client/spectator.test.tsx:101-103`）；没有任何「切换前后事件流深度相等」或事件快照断言。RFC §6 明文要求「切换前后事件流快照相等」，计划中的该测试不存在。 |
| **AC-12 对局中拒绝真相** | **服务端一半有牙；客户端入口一半未验证** | `canSeeTruth` 改成永远 true → `truth.test.ts` **1 failed**（`expected 200 to be 403`），所以 403 是真的。但没有测试断言「活着的玩家界面没有真相入口」；把 `App` 的 `ctx.self.alive ? null : <SpectatorBar>` 改成永远渲染 → `app.test.tsx` + `spectator.test.tsx` + `event-panel.test.tsx` **12/12 全绿**。 |
| **AC-13 / AC-14 记事板隔离** | **未验证** | `tests/client/spectator.test.tsx:107-126` 只断言写入 `localStorage`、`calls.submits === 0`，没有构造投影、没有构造一次发言、没有断言注入上下文。计划里的 `tests/client/notepad.test.tsx`（`TEST-STRATEGY.md:358`）不存在。 |
| **ACL 8/9/10「关→开→关」** | **只断言了标题，没断言内容** | 测试只检查 `heading 真相视图`：默认没有（`:92`）、开启后有（`:95`）、关闭后没有（`:99`）；开启时只检查一个假席位 `2 号：狼人`（`:96`）。变异探针：关闭时不清 `truthData`，把 `<ul>` 移到 `truth.enabled` 条件外（标题仍会消失、角色列表仍可见）→ **`spectator.test.tsx` 3/3 仍绿**；加入「关闭后 `2 号：狼人` 必须消失」的断言才变红。即：**AC-10 的内容恢复没有被现有测试锁住**。此外 AC-9 的「夜间行动结果」在实现里是空的（见 §4.2）。 |

---

## 0. STEP 0 · 实跑门禁

环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `14cf5d7` · 评审开始时工作树 clean。

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment...
✓ built in 112ms
vite v8.3.8 building ssr environment...
✓ built in 19ms
BUILD_EXIT=0

$ pnpm test
 Test Files  83 passed (83)
      Tests  700 passed (700)
   Duration  33.11s
FINAL_TEST_EXIT=0

$ pnpm test:e2e
Running 8 tests using 1 worker
  8 passed (5.3s)
FINAL_E2E_EXIT=0
```

`pnpm test` 的 83 个文件包含 `tests/meta/*` 的构建、五条命令与覆盖率门禁；全绿。`pnpm test:e2e` 的 8/8 里**没有一条覆盖 RFC-013**——事件面板、观战、真相、记事板都不在 Playwright 用例中，所以它不能为这 15 条 AC 提供任何证据。

本轮所有探针都从 `/tmp/howl-rfc013-probes/backup/` 的**文件备份**恢复，**未使用 `git checkout` / `git restore`**。探针前 8 个源码文件的 SHA-256 已记录，恢复后 `sha256sum -c` 全部 `OK`：

```text
56d6e4e759d557bf5709710c2c4d9d45ef5b0dea6ce2435b7d97a7a3fb1f5273  src/client/App.tsx
79989dc0f5595ed5e435d3eebc1f49b00c53bce742a677eb15393f247b8c399d  src/client/components/EventPanel.tsx
c072e5287e23ec6b91d6f4c4c5d1f95ec92d0bdc9828980aadaa28bd68d4eb4a  src/client/components/SpeechFeed.tsx
45def05c1bbbdc0efa39317cfa60774b126d946c805a9105b5df5e59ecd4eab1  src/client/components/SpectatorBar.tsx
52f4b38af6d4de46fcf94087496ea8e64d1cef1a2520fe0146fb47fa7f4c60a5  src/client/components/Notepad.tsx
a2a50ee928fdd16ef82b9ffb34a1ddea91003e31160da3b3b12a5b2e9b1d7d69  src/server/view/truth.ts
a6f75f902ae2a69a8dec153cc2617745b38d23759b3ded34a03dfc5847121acb  src/server/routes/games.ts
584fca8e3427e426940ed66b1bcaf157e57c2ea9ca73684466c9d370035beae4  src/client/api.ts
```

临时探针测试 `tests/client/probe-rfc013.test.tsx` 已删除；探针结束后 `git status --porcelain` 为空，没有 `git commit`。本文件与 `RFCS.md` 的评审记录是唯一新增/修改。

---

## 1. 产品类型

`PRD.md` 的 **Product Type** 为 **game（主）+ web app（交付形态）**。本轮按 game 的「玩家是否真的能继续玩、公开信息是否完整」和 web app 的「语义、键盘、内容隔离、真实浏览器」检查；mobile app / library / CLI / service 的检查不适用，跳过。没有可用的真机（M-6）与屏幕阅读器（M-3）证据，本轮不宣称这两项通过。

---

## 2. 用户点名的五项

### 2.1 A 方案 / AC-4：点击面板条目 → 高亮对应发言，实际永远不会发生

`buildPanelEntries()` 只把三类事件变成条目：

- `PLAYER_DIED` → `kind: 'death'`（`EventPanel.tsx:28-32`）
- `VOTE_REVEALED` → `kind: 'vote'`（`:34-42`）
- `PHASE_CHANGED → DAY_LYNCH` → `kind: 'banish'`（`:44-51`，但这条分支永远进不去，见 §4.1）

`App` 把整张发言流映射成 `SpeechLine` 时，行 id 只来自 `SPEECH` 事件：

```ts
// App.tsx:95-100
const committed = view.view.publicEvents
  .filter((event) => event.type === 'SPEECH')
  .map((event) => ({ id: event.seq, ... }));
```

`DATA-1` 保证事件 `seq` 单调且唯一，所以一个**死亡/投票/放逐事件**的 `seq` 不可能同时是某条 `SPEECH` 事件的 `seq`。面板条目全部是非发言事件，`line.id === highlightSeq`（`SpeechFeed.tsx:43`）永远为 false。

实测探针（真实 `App` + 假 client，`publicEvents` 含 `DAY_STARTED seq1`、`PLAYER_DIED seq2`、`VOTE_REVEALED seq3`、`SPEECH seq4`）：

```text
PROBE_FEED_IDS ["4"]
PROBE_PANEL_BUTTONS ["第 1 天，2 号出局，跳到发言","第 1 天，3 号投 2 号，4 号弃权，跳到发言"]
PROBE_AFTER_CLICK 第 1 天，2 号出局，跳到发言 highlighted= 0
PROBE_AFTER_CLICK 第 1 天，3 号投 2 号，4 号弃权，跳到发言 highlighted= 0
```

另外，即使 `highlight` 匹配到了，`SpeechFeed` 也**没有滚动到高亮行**：唯一 `scrollIntoView` 在 `lines.length` 变化时滚到底部（`SpeechFeed.tsx:25-34`），点击面板条目不会改变 `lines.length`。RFC §2.1 写的是「点面板条目能滚到对应发言」，用户批准的 A 方案也写「滚动/高亮到对应 seq」（RFC §8.1）。当前只有「设一个没人能匹配的 state」，连高亮都没有发生，更没有滚动。

测试为什么没抓到：`tests/client/event-panel.test.tsx:92-105` 只渲染孤立的 `EventPanel`，断言 `onJump` 收到 `[2]`。它没有渲染 `App`、没有 `SPEECH` 行、没有断言 `feed__line--highlight`、没有断言滚动。RFC §8.4 却把这条写成 PASS（`RFCs/RFC-013...:135`），不成立。

**结论：AC-4 FAIL；A 方案未交付。** 建议修法：把「面板条目的 seq」映射到发言流的时间锚点——例如取「该 seq 之后的第一条 SPEECH」或「该 seq 之前最近的一条 SPEECH」并按产品语义二选一；渲染后用 `scrollIntoView` / `focus` 到该行，并加一条 `App` 级集成测试，断言目标 `data-seq` 的行获得高亮且 `scrollIntoView` 被调用。不要只测回调。

### 2.2 AC-11：零副作用没有被验证

现有证据：

- `tests/client/spectator.test.tsx:101-103`：`calls.submits === 0`、`calls.truth === 1`。
- `tests/server/truth.test.ts:142-150`：`buildTruth(registry.stateOf(record))` 前后比较 `JSON.stringify`。

这两条都不是 AC-11 要求的「切换前后事件流深度相等」：

1. `submits === 0` 只证明没有调用「提交 action」这一条路径。任何**不经过** `client.submit` 的副作用（直接改本地 `view`、改事件数组、调用其它写接口）都不会被发现；测试也没有记录切换前的 `publicEvents.length` / 事件流长度。
2. `truth.test.ts:142-150` 是**同义反复**：它名为「改它不影响引擎状态」，但根本没有修改 `buildTruth` 的返回值；`registry.stateOf(record)` 每次都从 `record.events` 重新 replay，返回一份全新状态；`buildTruth` 即使原地改掉传入对象，下一次 `stateOf(record)` 仍然从事件流重建，前后 JSON 必然相等。它既没有读事件流长度，也没有检查 `record.events`。
3. RFC §6（`:86`）明确写了「真相视图用『切换前后事件流快照相等』断言零副作用」；`TEST-STRATEGY.md:356` 也计划了「开关前后事件流深相等」。**这两处承诺的测试都没有落地。**

实现本身看起来确实是只读的：`onToggleTruth` 只 `setTruth` / `setTruthData` / `client.truth`，`GET /truth` 只 `stateOf(record)` 后 `buildTruth`，没有写入点。但「看起来没有」不是验收证据。**结论：AC-11 未验证。**

建议：在服务端路由测试里记录 `record.events.length` 与 `JSON.stringify(state)`，开启/关闭前后各取一次并断言完全相等；同时补一条客户端「切换不增加 `publicEvents` 长度」的集成断言。两条都要能在存在真实写路径时变红。

### 2.3 AC-12：403 有牙，客户端「没有入口」没有牙

**服务端一半是好的。** `tests/server/truth.test.ts:94-117` 创建一局（玩家仍活着），直接 `GET /api/games/:id/truth`，断言 403 + `TRUTH_LOCKED`。探针把 `canSeeTruth` 改成「只要席位存在就返回 true」：

```text
FAIL  tests/server/truth.test.ts > AC-12 · 活着的玩家请求真相 → 403
AssertionError: expected 200 to be 403
```

所以「对局中拒绝真相」这条安全线**确实被服务端测试锁住了**。这是本轮少数有真实牙的安全断言。

**但 AC-12 的另一半没有验证：**「对局进行中不存在真相视图的入口」。`App.tsx:170-172` 用 `ctx.self.alive ? null : <SpectatorBar>` 实现；`tests/client/spectator.test.tsx` 只渲染**已出局**的玩家，`tests/client/app.test.tsx` 渲染活着的玩家但从不查询「打开真相视图」。探针把条件删掉、永远渲染 `SpectatorBar`：

```text
Test Files  3 passed (3)
     Tests  12 passed (12)
```

`app.test.tsx`、`spectator.test.tsx`、`event-panel.test.tsx` 全部没反应。也就是说，一个「活着也能点开真相」的回归可以全绿通过。**结论：AC-12 部分通过（服务端拒绝），前半条未验证。**

另有一个契约问题（见 §4.4）：`TRUTH_LOCKED` 不在 `src/shared/api.ts` 的 `ApiErrorCode` 联合类型里，`/truth` 也没有共享的响应 schema。

### 2.4 AC-13 / AC-14：记事板隔离没有被验证

`tests/client/spectator.test.tsx:107-126` 的实际断言只有：

```ts
expect(localStorage.getItem(notepadKey('g'))).toBe('3 号发言太急，可疑。');
expect(calls.submits).toBe(0);
// cleanup + rerender Notepad → textarea.value 仍在（AC-15）
```

它**没有**：

- 构造 `project()` 的输出并断言任何观察者的投影里不含记事板文本（AC-13）；
- 在记事板输入后构造一次真正的发言，检查 `client.draft` / `client.submit` / LLM 提示词里不含记事板文本（AC-14）；
- 检查 `src/shared/` 或服务端类型中不存在记事板字段（结构证明）。

计划中的 `tests/client/notepad.test.tsx`（`TEST-STRATEGY.md:358`，明确写「不进 AI 上下文（断言注入文本不含）」）**不存在**；RFC §8.4 的 AC-13/14 证据（`RFCs/RFC-013...:144-145`）把「只写 localStorage + `submits === 0`」当成了隔离证明，但这两条既不涉及投影也不涉及提示词。

公平地说，实现的设计方向是对的：`grep -rn "notepad" src/server src/shared` 无命中，记事板只存在于 `src/client/components/Notepad.tsx` 与浏览器 `localStorage`，服务端「根本拿不到」。这是结构上的安全优势。但**AC-13/14 要求的是被测试锁住**，当前只是「实现看起来不会泄漏」；如果未来有人把记事板接进 `syncDraft`、会话状态或投影，现有测试不会变红。**结论：AC-13/14 未验证。**

建议：
1. 服务端测试：构造 9 个观察者的 `project()`，断言序列化结果不含记事板哨兵字符串；如服务端没有记事板输入，也至少断言 `ProjectedContext` 的字段集合/序列化中不存在该哨兵。
2. 客户端测试：在记事板输入哨兵文本 → 切到发言 → 断言 `client.draft` / `client.submit` 的 body 不含哨兵；再走一次真实的 `prompt`/`inject` 组装，断言注入文本不含哨兵。

### 2.5 ACL 8/9/10：「关→开→关」只在标题层断言

`tests/client/spectator.test.tsx:85-105` 的顺序确实是：默认关（`:92` 标题为 null）→ 开（`:95` 标题出现，`:96` 一个角色）→ 关（`:99` 标题为 null）。但它只断言**标题**，没有断言**真相内容**：

- 默认关闭时没有断言 `2 号：狼人`（或任何角色文本）不在 DOM；如果初始就渲染了角色列表但没渲染标题，测试会绿。
- 关闭后没有断言角色文本消失；`waitFor` 只等标题消失。
- 开启时只断言一个假席位；fake `truth()` 只返回 2 个席位，不是 9 个；也没有断言「所有席位」。
- `aria-pressed` 的测试在 `event-panel.test.tsx:116-126` 单独渲染 `SpectatorBar`，没有在 `App` 里断言点击后的 `aria-pressed` 变化。

我做了内容泄漏探针：删掉关闭分支的 `setTruthData(null)`，并把 `<ul>` 移到 `truth.enabled` 条件之外（标题仍由 `truth.enabled` 控制，角色列表只要 `truthData` 还在就渲染）。结果：

```text
tests/client/spectator.test.tsx (3 tests)  3 passed
临时探针「关闭后 2 号：狼人 必须消失」  1 failed
AssertionError: expected <li> to be null
+ Received: <li> 2 号：狼人 </li>
```

也就是说：**「关闭后立即恢复为只有公开信息」（AC-10）没有被现有测试保护**，一个标题隐藏而内容泄漏的回归会全绿。AC-8 的「默认关闭时只含公开信息」同样只有标题级断言。

AC-9 还有更实质的问题：`buildTruth` 的 `actions` 恒为 `[]`（`truth.ts:46`），`deaths` 只从 `pendingDeaths` 取且 `cause: 'unknown'`（`:33-38`）；客户端只渲染 `roleLabel`（`App.tsx:177-183`）。所以「开启后显示所有席位的角色与夜间行动结果」只有角色，没有夜间行动结果；RFC §8.6 把这点记为「已知缺口／归 RFC-014」，但 AC-9 本身没有豁免，`FEATURES.md` F28 AC-2 也明确要求夜间行动。详见 §4.2。

**结论：ACL 8/9/10 不是「有过完整断言」；只完成了标题级开关，内容级恢复与所有席位/夜间行动都没有锁。**

---

## 3. 全量验收标准对照

| AC | 结果 | 证据 / 缺口 |
|---|---|---|
| 1 · 三类公开事件、按 seq | **FAIL** | 夜间死亡只存在于 `DAY_STARTED.diedLastNight`，面板忽略（`EventPanel.tsx:23-26`）；`banish` 分支永远进不去（`banished` 从未赋值，`:20,44-55`）；测试只期望 `death` / `vote` 两类（`event-panel.test.tsx:79`）。排序也没有显式 `sort`，测试用顺序输入，不构成排序断言。 |
| 2 · 不显示角色/夜间细节 | **PASS（弱证据）** | builder 只处理三类事件；测试断言序列化不含发言文本，但 `not.toContain('role')` 只是字符串级检查，不是字段级。实现路径本身没有角色字段。 |
| 3 · seq + 第 N 天 | **PASS** | `event-panel.test.tsx:85-90` 逐字段断言。 |
| 4 · 点击定位到发言流 | **FAIL** | 见 §2.1：seq 永不匹配、无滚动、测试只测回调。 |
| 5 · 出局后仍见后续发言与公开事件 | **未验证** | `spectator.test.tsx:73-82` 只断言「没有输入框、没有投票、观战提示」；fixture 的 `publicEvents` 只有 `DAY_STARTED`，没有 SPEECH，也没有断言 `SpeechFeed` / `EventPanel` 渲染。RFC §8.4:136 声称「仍渲染发言流与面板」不成立。 |
| 6 · 输入区不可用 + 提示 | **PASS** | `:79-81` 断言观战提示、无发言框、无投票按钮。 |
| 7 · 观战态推进到 FINISHED | **未验证** | `tests/server/game-loop.test.ts` 只测服务端整局循环，没有渲染 `App` 的观战态；没有任何「玩家出局后仍推进到 FINISHED」的组件/集成用例。RFC §8.4:138 把它算作 PASS，不成立。 |
| 8 · 默认关闭 + 只含公开信息 | **PARTIAL** | 默认状态纯函数 `event-panel.test.tsx:109-114` 有断言；集成只断言标题不在（`spectator.test.tsx:92`），没有断言角色内容不在。 |
| 9 · 所有席位角色 + 夜间行动 | **FAIL** | 只有角色，`actions: []`；测试只检查一个假席位（`spectator.test.tsx:96`）；服务端测试只检查 9 个 `roleLabel`（`truth.test.ts:136-139`），没有夜间行动。 |
| 10 · 关闭后立即恢复 | **PARTIAL / 未被锁** | 只断言标题消失（`spectator.test.tsx:99`）；内容泄漏变异全绿（§2.5）。 |
| 11 · 零事件（深度相等） | **未验证** | 只有 `submits === 0`（`:102`）；没有事件流深度/快照断言；`truth.test.ts:142-150` 是同义反复。 |
| 12 · 对局中无入口 + 请求被拒 | **PARTIAL** | 服务端 403 有牙（探针变红）；客户端无入口无测试（探针全绿）。 |
| 13 · 其他席位投影不含记事板 | **未验证** | 没有投影断言；计划中的 notepad 测试缺失。 |
| 14 · 提示词不含记事板 | **未验证** | 没有构造发言/读取注入文本的测试；`submits === 0` 不是提示词断言。 |
| 15 · 刷新后仍在 | **PASS** | `spectator.test.tsx:117-125` 用 `cleanup` + 重新挂载模拟刷新，`localStorage` 读取成立。严格说不是真页面刷新，但等价覆盖；可接受。 |

**总览：只有 AC-2 / 3 / 6 / 15 是完整通过；AC-1 / 4 / 9 是功能失败；AC-8 / 10 / 12 是部分通过；AC-5 / 7 / 11 / 13 / 14 没有真正的验收证据。**

---

## 4. 其他发现

### 4.1 AC-1：夜间死亡与放逐结果（阻塞）

`EventPanel.tsx:23-26` 遇到 `DAY_STARTED` 只更新 `day`，完全忽略 `payload.diedLastNight`。而夜间死亡按 RFC-003 D-3 是 `visibleTo: 'server'`（`src/engine/phases/night.ts:75-80`），公开渠道只有 `DAY_STARTED.diedLastNight`。因此**每个夜晚的死亡都不会出现在面板里**；面板只在白天放逐（公开 `PLAYER_DIED`）或投票时才有条目。

实测（真实事件形状，`DAY_STARTED.diedLastNight:[2]`，没有公开 `PLAYER_DIED`）：

```text
PROBE_NIGHT_DEATH_ENTRIES []
```

`banish` 分支同样不可能触发：`let banished = null`（`:20`）之后没有任何赋值，只有 `banished = null`（`:48,54`）。`PHASE_CHANGED` 的 payload 只有 `{from,to}`（`src/shared/schemas.ts:189-192`），没有放逐席位；D-5 假设「放逐结果通过相位表达」在现有 payload 下无法得到「谁被放逐」。

实测：

```text
PROBE_BANISH_ENTRIES [{"seq":3,"day":1,"kind":"vote","text":"3 号投 2 号，4 号弃权"}]
```

AC-1 要求三类条目，当前只有 `death`（而且只是白天放逐的死亡）和 `vote`。修法：从 `DAY_STARTED.diedLastNight` 生成夜间死亡条目（同一条事件的多个死者要避免 `key` 冲突，`EventPanel.tsx:73` 的 `${seq}-${kind}` 不够）；放逐结果要么从 `VOTE_REVEALED` 的唯一最高票推导（并区分平票/弃权），要么让引擎产出带席位的放逐事件；不要留不可达分支。测试要覆盖真实 `DAY_STARTED` 形状和一次真实放逐，而不是手造公开 `PLAYER_DIED`。

### 4.2 AC-9：夜间行动结果未实现（阻塞）

`TruthSeat.actions` 的类型注释说「该席位这一局的夜间/白天动作摘要」（`truth.ts:16-17`），但 `buildTruth` 总是返回 `actions: []`（`:46`）。`TruthView.deaths` 来自 `state.pendingDeaths`（`:33-38`），而 `pendingDeaths` 会在下一个 `DAY_STARTED` 被清空（`apply.ts:75-80`），所以玩家在天亮后打开真相看不到死亡列表；`cause` 也恒为 `'unknown'`。客户端只显示 `roleLabel`（`App.tsx:177-183`），即使服务器将来填了 `actions`/`deaths` 也不会渲染。

RFC §8.6 把「真相里的夜间行动结果」记为「当前只给角色……归 RFC-014」。这是**已记录的已知缺口**，但不是用户批准的偏离，而且 RFC-014 是复盘页，不是局内真相视图；AC-9 与 F28 AC-2 仍然成立。要么在本 RFC 补上「所有席位的角色 + 夜间行动结果」，要么由用户明确批准降级并同步修改 AC/FEATURES/测试计划（`DOC-1` / `/manage-changes`）。当前 Implementation Notes 直接写 AC-9 PASS（`:140`），与 `:161` 的已知缺口自相矛盾。

### 4.3 AC-5 / AC-7：观战内容与推进没有测试（阻塞，测试）

`spectator.test.tsx` 的观战用例只覆盖「没有输入、没有投票、有提示」。它没有把一条 `SPEECH` 放进 `publicEvents`，没有断言 `SpeechFeed` 仍显示后续 AI 发言，没有断言 `EventPanel` 仍显示公开事件，也没有把对局推进到 `FINISHED`。RFC §8.4:136/138 声称的「仍渲染发言流与面板」「GameLoop 推进到 FINISHED」都不是这条测试的证据；`game-loop.test.ts` 是服务端循环测试，不经过 `App` 的观战分支。需要一条 `App` 级用例：出局 fixture 含出局后的 `SPEECH`/`VOTE_REVEALED`，断言渲染；再用真实 `runGame` 或可控 fixture 把状态推到 `FINISHED`，断言观战态仍可渲染。TEST-1 要求每条 AC 有测试，当前不满足。

### 4.4 API-1 / 错误码：`/truth` 是「两头各写一份」的新接口（阻塞，规则）

`RULES API-1`：客户端与服务端共享的请求/响应类型必须定义在 `src/shared/` 并由 Zod 校验，不得两头各写一份。当前：

- 服务端的 `TruthSeat` / `TruthView` 在 `src/server/view/truth.ts:11-24`；
- 客户端在 `src/client/api.ts:62-71` 自己写了一份更窄的 inline 返回类型；
- `GET /truth` 没有共享响应 schema / Zod 校验；
- 服务端 403 返回 `error: 'TRUTH_LOCKED'`（`routes/games.ts:139-142`），但 `src/shared/api.ts:56-64` 的 `ApiErrorCode` 不包含它。

这会出现字段漂移：服务端返回 `deaths` / `actions`，客户端类型却只认识 `seats`；以后改字段时两边不会同时报错。修法：把 `TruthView`、`TruthSeat` 及响应 schema 放进 `src/shared/`，用 `z.infer` 推导两端类型；把 `TRUTH_LOCKED` 加进 `ApiErrorCode`（或统一错误码类型）；路由用 schema 校验响应。

### 4.5 e2e：本提交把投票用例改弱了（阻塞，测试回归）

本提交把 `tests/e2e/game.spec.ts:195-196` 从「投票按钮消失」改成「公开事件面板出现任意 `号投 N 号`/`号弃权`」。这条断言可以被 **AI 的票**满足，与玩家按 Enter 是否真的提交无关。探针把 `App` 的 `vote()` 改成 no-op（不调用 `client.submit`），定向 e2e：

```text
Running 1 test using 1 worker
  ✓  1 tests/e2e/game.spec.ts:172:3 › 键盘：Tab 能到投票按钮，Enter 能投票 (502ms)
  1 passed (3.2s)
```

即「Enter 能投票」完全不验证玩家投票。建议断言玩家席位的 `VOTE_CAST`（通过事件/网络或页面上的可区分状态），或至少断言该按钮在玩家投票后进入 disabled/已投状态；仅看「面板出现票型」不够。

### 4.6 文档 / 测试计划漂移（非阻塞）

- RFC §8.4（`RFCs/RFC-013...:132-145`）把 AC-1 / 4 / 5 / 7 / 9 / 10 / 11 / 13 / 14 标成 PASS，但实际证据在 §2–§4 里明确不成立；应按真实结果重写，不能在 Implementation Notes 里把「计划」写成「已验证」（`DOC-1`）。
- `TEST-STRATEGY.md:353-358` 的 RFC-013 六行仍全部 `proposed`，`tests/server/truth-guard.test.ts` 实际叫 `tests/server/truth.test.ts`，`tests/client/notepad.test.tsx` 不存在；应回填 `Exists?`、实际文件名，并记录等价覆盖或补测。
- `README.md:11` 的 RFC 计数仍是「11 Reviewed、1 Changes requested、4 Not started」，与当前「12 Reviewed、RFC-013 Changes requested、3 Not started」不符；`README.md:33-38` 的「RFC-001~012 全部 Reviewed；剩余 013…」也没有 013 已实现的状态。这是非阻塞文档项。
- `EventPanel` 的注释说「只显示三类」，实际只有两类；`truth.ts` 的 `actions` 注释与恒空实现矛盾。注释不能当验收证据。

### 4.7 排序 / 阶段标记（非阻塞）

`buildPanelEntries` 直接按 `ctx.publicEvents` 顺序追加，没有 `sort((a,b)=>a.seq-b.seq)`。`project()` 目前按事件流顺序输出，所以正常路径是升序；但 AC-1 的「按 seq 顺序」没有独立测试，测试也只喂顺序输入。RFC §4 要求「第 N 天 + 阶段」，条目只显示「第 N 天」，没有阶段标记（AC-3 只要求 seq + 第 N 天，故非阻塞）。

---

## 5. 审查维度

| 维度 | 结论 | 说明 |
|---|---|---|
| **1. RFC ADHERENCE** | **NEEDS WORK** | AC-1 / 4 / 9 功能失败；AC-5 / 7 / 11 / 13 / 14 未验证；AC-8 / 10 / 12 部分。A 方案（点击高亮）实际不可达。 |
| **2. RULES COMPLIANCE** | **NEEDS WORK** | API-1（`/truth` 响应两头各写、无 Zod、`TRUTH_LOCKED` 不在错误码）；DOC-1（§8.4 把未验证写成 PASS）；TEST-1（多条 AC 无对应测试）。ARCH/SEC-1/SEC-5 未发现新增违规；`GET /truth` 只在 SEC-6 边界内返回。 |
| **3. SECURITY** | **PASS（服务端）/ NEEDS WORK（证据）** | 服务端「活着 → 403」经变异确认有牙；`/truth` 只在 `record.playerSeat` 已出局时返回，未见越权/投影泄漏。客户端「活着不显示入口」没有测试；记事板没有投影/提示词隔离测试。属于证据缺口，不是已观察到的泄漏。 |
| **4. PERFORMANCE** | **PASS / N/A** | 真相只在开关时请求一次；`buildPanelEntries` 线性扫描；没有新的 N+1 或无限请求。`App` 的 1s 轮询是 RFC-012 遗留，不在本 RFC 新增范围内。 |
| **5. MAINTAINABILITY** | **NEEDS WORK** | `banish` 不可达分支；`actions` 恒空；`resetTruth` 未被使用；`EventPanel`/`truth.ts` 注释与行为相反；e2e 投票断言被改弱；测试计划/README 漂移。 |

**Overall Risk Level：High。** 这是一个「看似全绿、实际核心用户可见功能不可用」的实现：事件面板缺夜间死亡/放逐，点击高亮永远不生效，真相视图缺夜间行动结果，三条安全线里只有服务端 403 有真实回归锁。门禁全绿不能降低风险，因为测试本身把计划中的关键断言漏掉了。

---

## 6. 阻塞问题（合并前必须修复）

1. **C-134（AC-1）**：夜间死亡（`DAY_STARTED.diedLastNight`）未进面板；`banish` 分支不可达；测试只期望 `death`/`vote` 两类。需补真实事件形状的夜间死亡与放逐条目，并修测试。
2. **C-135（AC-4 / A 方案）**：面板条目 seq 与发言行 id 永不相等，点击不可能高亮；也没有滚动。需定义「面板 seq → 发言锚点」映射、真正滚动/高亮，并加 `App` 级集成测试。
3. **C-136（AC-9）**：真相只有角色，`actions` 恒空、`deaths` 不可用；夜间行动结果未实现，且 Implementation Notes 同时写 PASS 和已知缺口。需实现或由用户正式批准范围变更。
4. **C-137（AC-8/9/10 测试）**：ACL 只在标题层断言；关闭后内容泄漏的变异 3/3 全绿。需断言默认/开启/关闭三个阶段的**内容**（角色列表、所有席位、关闭后角色文本消失），并让 AC-9 覆盖 9 席。
5. **C-138（AC-11）**：没有事件流深度/快照断言，只有 `submits===0`；`truth.test.ts` 的只读用例是同义反复。需补服务端事件流深度相等测试与客户端集成断言。
6. **C-139（AC-12）**：服务端 403 有牙，但客户端「活着无入口」没有测试；永远渲染 `SpectatorBar` 的变异 12/12 全绿。需在 `app.test.tsx` 断言活着时没有真相按钮/入口。
7. **C-140（AC-13/14）**：没有投影/提示词隔离测试；计划中的 `tests/client/notepad.test.tsx` 不存在。需构造 9 个 observer 的投影与一次真实发言注入，断言哨兵文本不出现。
8. **C-141（AC-5/7）**：观战测试没有断言后续发言/公开事件，也没有推进到 `FINISHED`；RFC §8.4 的 PASS 不成立。需补 `App` 级观战内容与终局测试。
9. **C-142（API-1）**：`/truth` 响应类型两端各写一份、无共享 schema/Zod；`TRUTH_LOCKED` 不在 `ApiErrorCode`。需收进 `src/shared/` 并统一错误码。
10. **C-143（TEST-5 / e2e 回归）**：本提交把投票 e2e 改成「面板出现任意票型」，no-op `vote()` 仍 1 passed。需断言玩家席位的 `VOTE_CAST` 或等价的可区分状态。

---

## 7. 非阻塞建议

1. **C-144（排序/阶段）**：`buildPanelEntries` 显式按 `seq` 排序；条目补 RFC §4 的「第 N 天 + 阶段」标记；测试喂乱序事件，确保排序断言有牙。
2. **C-145（测试计划/文档）**：回填 `TEST-STRATEGY.md` 的 RFC-013 `Exists?` 与实际文件名；修正 RFC §8.4 的 PASS 表；同步 `README.md:11,33-38`；删除 `resetTruth` 或接进真实重置路径；修正 `EventPanel`/`truth.ts` 的过时注释。
3. **C-146（`buildTruth` 数据）**：如果保留 `deaths` / `actions` 字段，至少让它们来自可重建的事件（而不是会被 `DAY_STARTED` 清空的 `pendingDeaths`），并让客户端渲染；否则先删字段，避免类型承诺与实际返回不符。
4. **C-147（观战真相刷新）**：真相数据只在开关时拉一次；玩家在观战期间死亡人数/存活状态会变化。若真相视图要显示存活状态，应在投影轮询时刷新或明确「快照」语义。当前不阻塞 AC，但会影响后续 RFC-014 的一致性。

---

## 8. 已用探针与恢复记录

| 探针 | 改动 | 结果 | 结论 |
|---|---|---|---|
| **P-13-1** | 临时 `tests/client/probe-rfc013.test.tsx`：真实 `App` + `publicEvents` 含 DAY_STARTED/PLAYER_DIED/VOTE_REVEALED/SPEECH | feed ids `["4"]`；点击 seq 2/3 后 `highlighted=0` | AC-4 功能不成立 |
| **P-13-2** | 同上，`buildPanelEntries` 只给 `DAY_STARTED{diedLastNight:[2]}` | 条目 `[]` | 夜间死亡缺失 |
| **P-13-3** | 同上，`VOTE_REVEALED + PHASE_CHANGED(DAY_LYNCH)` | 只有 `vote` 条目，没有 `banish` | 放逐结果缺失 |
| **M-13-1** | `canSeeTruth` 改成 `return player !== undefined` | `truth.test.ts` **1 failed**（200 ≠ 403） | AC-12 服务端有牙 |
| **M-13-2** | 删 `ctx.self.alive ? null : ...`（永远渲染 SpectatorBar） | app + spectator + event-panel **12/12 绿** | AC-12 客户端入口无锁 |
| **M-13-3** | 关闭时不清 `truthData`，角色 `<ul>` 移到 `truth.enabled` 外 | `spectator.test.tsx` **3/3 绿**；临时断言「角色文本关闭后消失」**1 failed** | AC-10 内容未锁 |
| **M-13-4** | `vote()` 改成 no-op | e2e `-g "Enter 能投票"` **1 passed** | e2e 投票断言被改弱 |

恢复：上述源码改动全部从 `/tmp/howl-rfc013-probes/backup/` 文件备份复制回，`sha256sum -c` 八个文件全部 `OK`；临时探针测试删除；没有 `git checkout`、`git restore` 或 `git commit`。

---

## 9. 结论

**Changes requested。** RFC-013 的门禁、页面骨架和「服务端拒绝活人看真相」这条安全线是有价值的；但用户点名的三件事里，只有 AC-12 的服务端半边被真实验证，AC-11 与 AC-13/14 没有验收证据，ACL 8/9/10 只测了标题；已批准的 A 方案在真实事件序列下根本无法触发高亮。事件面板还漏掉夜间死亡与放逐结果，真相视图缺夜间行动结果。建议先修 C-134 ~ C-143，再重新走 Round 2；在修完之前不要把 RFC-013 标为 Reviewed。

## Round 2 -- 2026-11-19

> 被评审提交：`13400d2 fix(rfc-013): 面板锚点、真相行动与隔离用例（Round 1）`
> 评审方式：全新上下文的 subagent，只读仓库文件 + 实跑 + 文件备份变异探针；本会话没有写过 RFC-013 的实现代码。
> 环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `13400d2` · 评审开始时工作树 clean。
> 结论：**Changes requested**。Round 1 的 10 个阻塞项中 **C-137 / C-139 / C-143 已关闭**；其余 7 项仍未闭合，其中 **AC-9 仍是功能失败**（不是测试弱）。

### 0. 用户点名的七项：直接回答

| 用户点名项 | 结论 | 最短证据 |
|---|---|---|
| **AC-4 面板锚点** | **功能已可用，但验收仍无测试** | 探针：真实 `App` 点击 `9 号出局` 后 `.feed__line--highlight[data-seq="2"]` 命中，`scrollIntoView` 收到 `data-seq=2`。但把 `App.jumpTo` 改成 no-op 后，官方 `event-panel + spectator + app` **14/14 全绿**；新增的 `event-panel.test.tsx:93-107` 只渲染孤立 `EventPanel` 并断言 `onJump` 回调，没有渲染 `App`、没有断言 DOM 高亮、没有断言滚动。 |
| **AC-1 夜间死亡/放逐** | **代码已补，测试只覆盖了一半** | `DAY_STARTED.diedLastNight` 生成死亡条目、`PLAYER_DIED(cause:'lynch'/'shoot')` 生成放逐/枪杀条目，探针均成立。但官方测试只期望 `['death','vote']`（`event-panel.test.tsx:80`），没有 lynch/shoot 夹具；把 lynch 分支删掉后 `event-panel.test.tsx` **6/6 仍绿**。另外，同一次 `DAY_STARTED` 公布两名死者时 `key={`${seq}-${kind}`}` 冲突（`EventPanel.tsx:104`），React 实测告警 `Encountered two children with the same key ... 1-death`。 |
| **AC-9 夜间行动结果** | **仍失败，且比 Round 1 更清楚** | `buildTruth` 仍拿不到刀人/查验/用药的动作者：`WOLF_KILL_CHOSEN` / `SEER_CHECKED` / `WITCH_POTION_USED` 的 payload **没有 `seat`**（`schemas.ts:167-177`），而 `actionsOf` 用 `payload['seat']` 过滤（`truth.ts:25`）。真实对局探针：场上确有 `WOLF_KILL_CHOSEN{target:3}` 与 `SEER_CHECKED{target:1,result:'not-wolf'}`，但九个席位的 `actions` **全部为 `[]`**。客户端 `App.tsx:180-191` 也只渲染 `roleLabel`，从不渲染 `actions` / `deaths`。 |
| **AC-12 活人没有入口** | **已关闭** | 新增 `spectator.test.tsx:75-86`。变异：把 `ctx.self.alive ? null : <SpectatorBar>` 改成永远渲染 → `spectator.test.tsx` **1 failed**（`expected <p class="spectator__notice"> to be null`）。服务端 403 本轮重做：`canSeeTruth` 改成 `return player !== undefined` → `truth.test.ts` **1 failed**（`expected 200 to be 403`）。 |
| **AC-11 零副作用** | **只补了客户端写调用，事件流深度仍未验证** | 新增 `calls.drafts === 0` 与关闭后内容消失（`spectator.test.tsx:112-120`），这部分成立。但 RFC §6 要求的「切换前后事件流快照相等」仍不存在；变异：在 `GET /truth` 里 `record.events.push(...)` 后返回 → `truth.test.ts` **3/3 仍绿**。`truth.test.ts:142-150` 仍只比较 `stateOf()` 重建出的状态，既没读 `record.events` 也没读长度。 |
| **AC-13/14 记事板隔离** | **测试仍抓不到真实泄漏路径** | 新文件确实存在，且 `src/server` 源码扫描、投影/提示词哨兵断言通过。但 `NOTEPAD_MARKER` **从未输入过 Notepad**（`notepad-isolation.test.ts:21-37` 只创建一局并 `buildUserMessage(初始 ctx)`），所以它不是「在记事板输入哨兵 → 构造一次发言 → 断言注入上下文不含」的测试。变异：让 `App.syncDraft` 把 `localStorage['howl.notepad.g']` 拼进每次 `client.draft` → 官方 `spectator + app` **8/8 全绿**；同一变异下，一条「先输入记事板再发言」的临时探针 **1 failed**，draft body 为 `"我怀疑 2 号。\nNOTEPAD_SENTINEL"`。恢复后该探针通过（draft body 只有 `"我怀疑 2 号。"`）。 |
| **e2e 投票断言** | **已关闭** | 变异：`App.vote()` 改成 no-op → `pnpm exec playwright test -g "Enter 能投票"` **1 failed**，`page.waitForResponse` 25s 超时。新 e2e「进行中没有真相入口」也通过。 |

### 1. STEP 0 · 实跑门禁

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment...
✓ 133 modules transformed.
✓ built in 78ms
vite v8.3.8 building ssr environment...
✓ 61 modules transformed.
✓ built in 18ms
BUILD_EXIT=0

$ pnpm test
 Test Files  84 passed (84)
      Tests  704 passed (704)
   Duration  33.05s
TEST_EXIT=0

$ pnpm test:e2e
Running 9 tests using 1 worker
  9 passed (5.5s)
E2E_EXIT=0
```

门禁全绿，但**测试全绿不是 AC 证据**：本轮 7 个变异探针里，5 个在官方套件里是绿的（见 §7）。`pnpm test` 的 84 个文件里，RFC-013 只有 `tests/client/event-panel.test.tsx`、`tests/client/spectator.test.tsx`、`tests/server/truth.test.ts`、`tests/server/notepad-isolation.test.ts` 四个文件，合计 15 个用例。

### 2. 产品类型

`PRD.md` 的 **Product Type** 为 **game（主）+ web app（交付形态）**。本轮按 game 的「玩家真的能继续看/继续玩、公开信息完整」和 web app 的「内容隔离、DOM 行为、真实浏览器」检查；mobile app / library / CLI / service 的检查不适用，跳过。没有真机与屏幕阅读器证据，本轮不宣称这两项通过。

### 3. 全量验收标准对照（Round 2）

| AC | 结果 | 证据 / 缺口 |
|---|---|---|
| 1 · 三类公开事件、按 seq | **PARTIAL** | 代码已从 `DAY_STARTED.diedLastNight` 取夜间死亡、从 `PLAYER_DIED.cause` 取 lynch/shoot（`EventPanel.tsx:41-71`），探针得到 `death / vote / banish` 三类。但测试只覆盖 death + vote；删掉 lynch 分支 6/6 仍绿；同 seq 多死者 key 冲突（`:104`），React 告警实测。 |
| 2 · 不显示角色/夜间细节 | **PASS（证据弱）** | 构建路径只处理三类公开事件；测试用 `JSON.stringify(...).not.toContain('role')`，是字符串级而非字段级，但实现路径本身没有角色字段。 |
| 3 · seq + 第 N 天 | **PASS** | `event-panel.test.tsx:86-90` 逐字段断言。 |
| 4 · 点击定位到发言流 | **PARTIAL** | **行为已成立**：探针 `PROBE_HIGHLIGHTED 2 ...`、`PROBE_SCROLLED ['?', '2']`。**测试不成立**：只测孤立组件的 `onJump` 回调；`jumpTo` 改 no-op 后 14/14 绿。测试也只覆盖「没有更早发言 → 跳到第一条发言」的回退分支（死亡 seq 1、发言 seq 4），没有覆盖「此前已有发言」的主路径。 |
| 5 · 出局后仍见后续发言与公开事件 | **PARTIAL** | 行为探针成立（出局 fixture 含 `SPEECH` 时，`我觉得 3 号像狼。` 与「公开事件」标题都在）。官方 `spectator.test.tsx:89-97` 只断言无输入/无投票/有观战提示；把 `SpeechFeed` 与 `EventPanel` 都改成只在 `ctx.self.alive` 时渲染 → `spectator.test.tsx` **4/4 仍绿**。 |
| 6 · 输入区不可用 + 提示 | **PASS** | `spectator.test.tsx:89-97`。 |
| 7 · 观战态推进到 FINISHED | **UNVERIFIED** | 没有一条 App 级用例把出局玩家推进到 `FINISHED` 后断言观战 UI 仍可渲染；`game-loop.test.ts` 是服务端循环，不经过 `App` 的观战分支。RFC §8.4:138 的 PASS 不成立。 |
| 8 · 默认关闭 + 只含公开信息 | **PASS（弱）** | `initialTruthState.enabled === false`；集成只断言标题不在（`spectator.test.tsx:107`），没有断言默认时任何角色文本不在 DOM。实现初始 `truthData = null`，风险低，但测试没有内容级锁。 |
| 9 · 所有席位角色 + 夜间行动 | **FAIL** | 服务端：真实对局九个席位 `actions` 全空（见 §0 AC-9）；客户端：只渲染 `roleLabel` 与「已出局」，不渲染 `actions` / `deaths`（`App.tsx:180-191`）。服务端测试只断言 9 个 `roleLabel`（`truth.test.ts:137-139`），没有任何 actions 断言；把 `actionsOf` 改成永远返回 `['伪造行动']`，`truth.test.ts` **3/3 仍绿**。 |
| 10 · 关闭后立即恢复 | **PASS** | 新增 `spectator.test.tsx:112-115`。变异：关闭时不清 `truthData` 且 `<ul>` 继续渲染 → `spectator.test.tsx` **1 failed**（`2 号：狼人` 仍在）。Round 1 的 M-13-3 关闭。 |
| 11 · 切换不产生任何事件 | **PARTIAL / 未验证** | 新增 `calls.drafts === 0`（`:119`）成立。但 RFC §6 的「事件流深度/快照相等」仍没有；服务端路由变异（返回前 `record.events.push(...)`）后 `truth.test.ts` 3/3 绿。`truth.test.ts:142-150` 仍是同义反复。 |
| 12 · 对局中无入口 + 请求被拒 | **PASS** | 服务端 403 本轮重做：`canSeeTruth` 改 `return player !== undefined` → 1 failed（`expected 200 to be 403`）；客户端新用例经变异打红；e2e `game.spec.ts:113-118` 也断言进行中无入口。 |
| 13 · 其他席位投影不含记事板 | **PARTIAL** | `project()` 的单观察者序列化不含哨兵，`src/server` 源码无 `notepad`；但只用了 `record.playerSeat` 一个 observer，不是 AC 写的「其他席位」，且哨兵从未经过真实 Notepad。 |
| 14 · 提示词不含记事板 | **UNVERIFIED** | 哨兵从未输入 Notepad、没有构造一次真实发言；官方套件在「App 把记事板拼进 draft」的变异下 8/8 绿。见 §0。 |
| 15 · 刷新后仍在 | **PASS** | `spectator.test.tsx:137-142`，Round 1 已接受等价覆盖。 |

**总览**：完整通过 2 / 3 / 6 / 8 / 10 / 12 / 15（其中 8 为弱证据）；PARTIAL 1 / 4 / 5 / 11 / 13；FAIL 9；UNVERIFIED 7 / 14。

### 4. Round 1 阻塞项双向复核（C-134 ~ C-143）

| # | Round 1 项 | Round 2 状态 | 本轮证据 |
|---|---|---|---|
| **C-134** | AC-1 夜间死亡/放逐 | **Open（部分修复）** | 夜间死亡、lynch/shoot 代码已补；探针得到三类。仍未闭合：没有 lynch/shoot 测试（删 lynch 分支 6/6 绿）；多死者 duplicate key（`EventPanel.tsx:104`）；测试仍只期望 `['death','vote']`。 |
| **C-135** | AC-4 面板 → 发言定位 | **Open（部分修复）** | anchor/highlight/scroll 实现已成立（探针打红）；但官方没有 App 级断言，`jumpTo` 改 no-op 后 14/14 绿；测试只覆盖回退分支；无滚动断言。 |
| **C-136** | AC-9 夜间行动结果 | **Open（功能失败）** | `actions` 仍空（payload 无 seat）；客户端不渲染 actions/deaths；`truth.test.ts` 无 actions 断言。新增 **C-148**。 |
| **C-137** | ACL 8/9/10 只断言标题 | **Closed** | 关闭后内容消失的变异现在打红（§0 AC-10）；`spectator.test.tsx:112-115` 有内容级断言。残余：默认内容、9 席 UI 仍未断言（非阻塞）。 |
| **C-138** | AC-11 零事件 | **Open（部分修复）** | `drafts === 0` 已补；事件流深度/快照仍无；路由加事件变异 3/3 绿。 |
| **C-139** | AC-12 客户端入口无锁 | **Closed** | 客户端：永远渲染 SpectatorBar → `spectator.test.tsx` 1 failed；服务端：`canSeeTruth` 放宽 → `truth.test.ts` 1 failed（§0）。 |
| **C-140** | AC-13/14 记事板隔离 | **Open（部分修复）** | 新测试存在，但哨兵从未进入 Notepad；客户端泄漏变异下官方 8/8 绿；一个真实「记事板 → 发言」探针才打红。见 §0。 |
| **C-141** | AC-5/7 观战内容与终局 | **Open** | 观战 fixture 仍只有 `DAY_STARTED`；把 feed/panel 对死者隐藏 → 4/4 绿；没有 FINISHED 的 UI 用例。 |
| **C-142** | API-1 `/truth` 契约 | **Open（部分修复）** | 新增 `src/shared/truth.ts`，服务端改用共享 `TruthView`，`TRUTH_LOCKED` 已进 `ApiErrorCode`；但客户端仍是 inline 类型（`api.ts:62-72`），`TruthViewSchema` 从未被 import / `.parse`（`grep` 只有声明处），路由 `games.ts:145` 直接 `reply.send(buildTruth(...))`。新增 **C-151**。 |
| **C-143** | e2e 投票断言被改弱 | **Closed** | no-op `vote()` → e2e 1 failed，25s `waitForResponse` 超时（§0）。 |

**关闭 3 项：C-137 / C-139 / C-143。仍 Open 7 项：C-134 / C-135 / C-136 / C-138 / C-140 / C-141 / C-142。**

### 5. 新发现（Round 2）

#### 5.1 C-148（阻塞，AC-9）· `actionsOf` 的动作者字段与事件 payload 不匹配

`truth.ts:20-46` 用 `payload['seat']` 当动作者，但：

- `WOLF_KILL_CHOSEN` 只有 `{ target }`（`schemas.ts:167`）；
- `SEER_CHECKED` 只有 `{ target, result }`（`:169-172`）；
- `WITCH_POTION_USED` 只有 `{ potion, target }`（`:174-177`）；
- 只有 `HUNTER_SHOOT` 有 `{ seat, target }`（`:184-187`）。

因此真实对局里狼刀、查验、用药三条都不会记到任何席位。探针输出：

```text
EVENTS ... '6:WOLF_KILL_CHOSEN:wolves:{"target":3}', '8:SEER_CHECKED:seer:{"target":1,"result":"not-wolf"}'
TRUTH_ACTIONS [
  { seat: 1, role: 'witch', actions: [], alive: true },
  { seat: 2, role: 'wolf', actions: [], alive: true },
  ... 九个席位全部 []
]
```

这不是「测试没断言」那么简单：九席里恰恰有 `wolf` / `seer` / `witch`，但动作摘要为空。修法必须二选一：由引擎在事件里记录动作者（会改共享 payload，需走 `/manage-changes`），或在 `buildTruth` 里按角色/存活状态归属（狼刀归狼队还是归每只狼，需要产品语义）。同时客户端必须把 `actions` 渲染出来（目前 `truthData` 的类型里根本没有这个字段，`App.tsx:31-33`）。

#### 5.2 C-149（阻塞，AC-1）· 同一次 `DAY_STARTED` 的多名死者产生重复 React key

`EventPanel.tsx:104` 的 key 是 `${entry.seq}-${entry.kind}`，同一条 `DAY_STARTED` 的 `diedLastNight:[8,9]` 会生成两个 `1-death`。探针实测：

```text
PROBE_KEYS [ '1-death', '1-death' ]
PROBE_KEY_WARNING Encountered two children with the same key, `%s`. ... 1-death
```

两名死者都会显示，但 React 明确告警「行为不受支持」。key 至少应包含席位/文本（例如 `${seq}-${kind}-${text}`）。

#### 5.3 C-150（非阻塞，AC-9 数据质量）· `deaths` 的天数全部取当前天；拒绝开枪会写「null 号」

`truth.ts:49-54` 对每条 `PLAYER_DIED` 都写 `day: state.day`，所以第 1 天死的人在第 3 天打开真相会显示第 3 天死。`HUNTER_SHOOT` 的 `target` 允许 `null`（`schemas.ts:184-187`），而 `actionsOf` 直接 `` `开枪带走了 ${String(payload['target'])} 号` `` → 拒绝开枪的猎人会显示「开枪带走了 null 号」。这两条都不在 AC-9 的字面里，但属于同一个真相数据面，建议在修 C-136 时一起处理。

#### 5.4 C-151（阻塞，API-1）· 共享 schema 只完成了一半

`src/shared/truth.ts:18-30` 定义了 `TruthViewSchema` / `TruthView`，但 `grep -rn TruthViewSchema src tests` 只命中声明本身：路由没有 `.parse`，客户端没有 import。`api.ts:62-72` 仍自己写了一份更窄的 `{ seats: { seat, roleLabel, alive }[] }`，把 `actions` / `deaths` 在类型层丢掉。API-1 的「不得两头各写一份」仍未满足；服务端返回的 `buildTruth` 也没有运行时 Zod 校验。修法：客户端 `truth()` 返回 `TruthView`；路由 `TruthViewSchema.parse(buildTruth(...))`；补 schema 的正/负用例。

#### 5.5 C-152（非阻塞，文档）· Implementation Notes / TEST-STRATEGY / README 仍漂移

- RFC §8.4:132 仍写「面板只有 death / vote 两类（放逐由相位触发）」，与现在的 lynch 分支矛盾；:140 仍写 AC-9 PASS；:145 仍把 `submits === 0` 当 AC-14 证据。
- RFC §8.7:170 写「现在会汇总刀人、查验、用药、开枪」，与 C-148 的实测相反；§8.6:161 又写「当前只给角色」——两处自相矛盾。
- `TEST-STRATEGY.md:353-358` 的 RFC-013 六行仍全部 `proposed`，文件名仍是 `truth-guard.test.ts` / `notepad.test.tsx`；实际是 `truth.test.ts` / `spectator.test.tsx`。
- `README.md:11` 仍写「11 个 Reviewed、1 个 Changes requested、4 个 Not started」，与当前 12 Reviewed / 1 Changes requested / 3 Not started 不符。

#### 5.6 C-153（非阻塞，产品语义）· `anchorFor` 的「此前最近」与回退到「之后第一条」混用

`EventPanel.tsx:31-38` 注释写「此前最近的发言」，`found === null` 时却回退到 `speeches[0]`（之后第一条）。探针的 `DAY_STARTED seq1` + `SPEECH seq4` 正是回退分支，测试把它当成正常路径（`event-panel.test.tsx:104-106`），注释也因此不准确。若产品要「没有更早发言就禁用」，这里应返回 `null`；若接受「第一条未来发言」，注释和测试名要改，并补一条真正「此前已有发言」的用例。按 A 方案「点条目 → 跳到对应 seq」两种都可解释，但必须二选一并写清楚。

### 6. 审查维度

| 维度 | 结论 | 说明 |
|---|---|---|
| **1. RFC ADHERENCE** | **NEEDS WORK** | AC-9 FAIL；AC-7/14 UNVERIFIED；AC-1/4/5/11/13 PARTIAL；AC-2/3/6/10/12/15 PASS。A 方案行为已成立，但验收测试仍缺；C-134/135/136/138/140/141 五项 Round 1 阻塞未闭合。 |
| **2. RULES COMPLIANCE** | **NEEDS WORK** | `API-1`（客户端的 `/truth` 类型仍两头各写、`TruthViewSchema` 未使用、路由无响应校验）；`TEST-1`（AC-4/5/7/11/14 无对应测试）；`DOC-1`（§8.4 / §8.7 把未实现/未验证写成 PASS 或「已汇总」）。ARCH-1 / SEC-1 / SEC-5 未发现新增违规；`GET /truth` 仍只在 `canSeeTruth` 后返回。 |
| **3. SECURITY** | **PASS（服务端）/ NEEDS WORK（证据）** | 服务端「活着 → 403」继续有牙（Round 1 探针，代码未变）；客户端活人入口经新用例 + 变异确认。记事板在服务端无字段、投影/提示词无哨兵，结构安全；但 AC-14 缺少真实「记事板 → 发言」的测试，客户端泄漏变异可全绿。未观察到实际泄漏。 |
| **4. PERFORMANCE** | **PASS / N/A** | `buildTruth` 线性扫事件；真相只在开关时 GET 一次；面板构建线性；没有新增 N+1 或无限请求。App 的 1s 轮询是 RFC-012 遗留。 |
| **5. MAINTAINABILITY** | **NEEDS WORK** | 重复 key；`buildTruth` 的动作者提取与 payload 契约不符；`deaths` 天数/`null` 号文本；客户端 `truth()` 与共享契约漂移；RFC/README/TEST-STRATEGY 文档漂移；`resetTruth` 仍未被使用（Round 1 非阻塞项）。 |

**Overall Risk Level：High。**

**Summary**：Round 1 的锚点、夜间死亡/放逐、客户端入口锁、内容级关闭与 e2e 投票都有实质进展，门禁 84/704 + 9/9 全绿。但 **AC-9 的夜间行动结果仍是功能失败**：三个核心夜间事件的 payload 没有动作者，`actionsOf` 拿不到人，客户端又完全不渲染 actions/deaths；同时 AC-4 / AC-5 / AC-7 / AC-11 / AC-14 的关键测试仍没有锁，官方套件在多个合理回归下全绿。现在不能标 `Reviewed`。

### 7. 变异探针与结果

所有探针都从 `/tmp/howl-rfc013-r2/backup/` 的**文件备份**恢复，**未使用 `git checkout` / `git restore`**。每个探针前都断言目标字符串存在（注入非 no-op）；恢复后 SHA-256 与备份逐一一致，工作树 clean。

| 探针 | 改动 | 结果 | 结论 |
|---|---|---|---|
| **M-R2-1** | `App.jumpTo` 改成 no-op（不 setHighlight、不 scroll） | `event-panel + spectator + app` **14/14 passed** | AC-4 的 App 级高亮/滚动无锁（C-135） |
| **M-R2-2** | `SpectatorBar` 永远渲染（删 `ctx.self.alive ? null`） | `spectator.test.tsx` **1 failed / 3 passed** | AC-12 客户端入口有锁（C-139 关闭） |
| **M-R2-3** | `SpeechFeed` 与 `EventPanel` 只在 `ctx.self.alive` 时渲染 | `spectator.test.tsx` **4/4 passed** | AC-5 的观战内容无锁（C-141） |
| **M-R2-4** | `truth.actionsOf` 永远返回 `['伪造行动']` | `truth.test.ts` **3/3 passed** | AC-9 的 actions 无断言（C-136） |
| **M-R2-5** | `GET /truth` 返回前 `record.events.push(record.events[0])` | `truth.test.ts` **3/3 passed** | AC-11 的事件流深度无锁（C-138） |
| **M-R2-6** | `App.syncDraft` 把 `localStorage['howl.notepad.g']` 拼进 draft | 官方 `spectator + app` **8/8 passed**；临时「记事板 → 发言」探针 **1 failed**，body `"我怀疑 2 号。\nNOTEPAD_SENTINEL"` | AC-14 的测试不覆盖真实泄漏路径（C-140） |
| **M-R2-7** | `EventPanel` 删除 `cause === 'lynch'` 分支 | `event-panel.test.tsx` **6/6 passed** | AC-1 的放逐条目无测试（C-134） |
| **M-R2-8** | 关闭真相时不清 `truthData`，且内容继续渲染 | `spectator.test.tsx` **1 failed** | AC-10 内容恢复有锁（C-137 关闭） |
| **M-R2-9** | `App.vote` 改成 no-op | e2e `-g "Enter 能投票"` **1 failed**（`waitForResponse` 25s 超时） | e2e 投票断言有锁（C-143 关闭） |
| **M-R2-10** | `canSeeTruth` 改成 `return player !== undefined` | `truth.test.ts` **1 failed**（`expected 200 to be 403`） | AC-12 服务端 403 有锁（C-139 关闭，重做 Round 1 探针） |

另外两个**不改源码**的探针：

- 真实对局 `buildTruth`：`WOLF_KILL_CHOSEN` / `SEER_CHECKED` 存在但九席 `actions` 全空（C-148）。
- `EventPanel` 同 seq 两名死者：`PROBE_KEYS ['1-death','1-death']` + React duplicate key 告警（C-149）。

### 8. 探针恢复记录

备份与哈希：

```text
304e4f1...  src/server/view/truth.ts
1aae6e7...  src/server/routes/games.ts
4ed33a0...  src/client/App.tsx
584fca8...  src/client/api.ts
45def05...  src/client/components/SpectatorBar.tsx
52f4b38...  src/client/components/Notepad.tsx
1c6ae1d...  src/client/components/EventPanel.tsx
```

恢复后 `cmp` 七个文件全部 `OK`，`git status --porcelain` 为空；临时探针测试 `tests/server/probe-rfc013-r2.test.ts` 与 `tests/client/probe-rfc013-r2.test.tsx` 已删除。没有 `git commit`，没有 `git checkout` / `git restore`。

### 9. 结论

**Changes requested。** 本轮确实关掉了 C-137 / C-139 / C-143 三个 Round 1 阻塞项；AC-4 的锚点、AC-1 的夜间死亡/放逐、AC-10 的内容恢复在行为上已经成立。但 **C-134 / C-135 / C-136 / C-138 / C-140 / C-141 / C-142 仍未闭合**，其中 AC-9 是功能失败（不是测试问题）：夜间行动的 payload 里没有动作者，`actionsOf` 永远拿不到狼/预言家/女巫的动作，客户端也从不渲染 `actions` / `deaths`。在修完下列阻塞项之前，RFC-013 不能标 `Reviewed`。

**Blocking Issues（合并前必须修复）**

1. **C-136 / C-148（AC-9）**：让 `buildTruth` 真的产出狼刀/查验/用药/开枪；在 `App` 渲染 `actions` 与 `deaths`；用真实对局断言具体动作，而不是只断言 9 个 `roleLabel`。
2. **C-138（AC-11）**：服务端记录 `record.events.length` 与事件快照，`GET /truth` 前后相等；客户端补 `publicEvents.length` 不变；删掉同义反复的只读用例或改成真实断言。
3. **C-141（AC-5/7）**：补 App 级观战 fixture（含后续 `SPEECH` / `VOTE_REVEALED`），断言发言流与面板仍渲染；把出局玩家推进到 `FINISHED` 并断言观战 UI 仍可用。
4. **C-135（AC-4）**：补 App 级点击用例，断言目标 `.feed__line--highlight[data-seq]` 与 `scrollIntoView` 调用；覆盖「此前已有发言」的主路径与「没有可定位发言」的禁用。
5. **C-134 / C-149（AC-1）**：补 lynch / shoot 条目的真实事件测试；同 seq 多死者使用唯一 key；补一条两名死者的渲染用例并断言无 React key 告警。
6. **C-140（AC-13/14）**：在真实 `App` 里输入记事板哨兵，再构造一次发言，断言 `client.draft` / `client.submit` 与 `buildUserMessage(project(...))` 都不含哨兵；用 9 个 observer 至少覆盖自己与其他席位；保留 `src/server` 源码扫描作为结构证明。
7. **C-142 / C-151（API-1）**：客户端 `truth()` 返回 `@shared/truth` 的 `TruthView`；路由用 `TruthViewSchema.parse(...)`；补 schema 的正/负用例，确保两端不再各写一份。

**Improvement Suggestions（非阻塞）**

- C-150：`deaths` 的天数按事件发生时的天数记录；`HUNTER_SHOOT.target === null` 时不要输出「null 号」。
- C-152：回填 `TEST-STRATEGY.md:353-358` 的 `Exists?` 与实际文件名（`truth.test.ts` / `spectator.test.tsx` / `notepad-isolation.test.ts`），修正 RFC §8.4 / §8.6 / §8.7，同步 `README.md:11` 的 RFC 计数。
- C-153：明确 `anchorFor` 的「此前最近」与「之后第一条」回退语义，补对应用例，修正注释/测试名。
- 补 `publicEvents` 的显式 `sort((a,b)=>a.seq-b.seq)` 并喂乱序夹具（Round 1 C-144 仍未做）。
- 删除未使用的 `resetTruth`，或接进真实重置路径。
- 让 `truthData` 使用共享 `TruthView` 类型，而不是本地 `{ seats: ... }` 子集。


## Round 3 -- 2026-11-19

> 被评审提交：`98c9262 fix(rfc-013): 真相动作归因、面板 key 与 App 级用例（Round 2）`
> 评审方式：全新上下文的 subagent，只读仓库文件 + 实跑 + 文件备份变异探针；本会话没有写过 RFC-013 的实现代码。
> 环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `98c9262` · 评审开始时工作树 clean。
> 结论：**Changes requested**。用户点名的 C-148、客户端 `actions`/`deaths` 渲染代码、App 级定位/观战、记事板 `draft`、`lynch`/`shoot`、面板 key 代码均成立；但 **C-138 / C-141（AC-7）/ C-151 / C-136（客户端断言）/ C-135（主路径）/ C-149（回归锁）仍未闭合**。C-137 / C-139 / C-143 按用户指示未重查，沿用 Round 2 的关闭证据。

### 0. 用户点名的修复 + C-138 / C-141：直接回答

| 点名项 | 结论 | 最短证据 |
|---|---|---|
| **C-148 按角色归因 + 狼/预言家用例** | **已修，关闭** | `truth.ts:28-63` 不再读 `payload.seat`；真实对局探针 `P-R3-7` 得到 `2/5/9:wolf:袭击了 3 号`、`8:seer:查验了 1 号：好人`。把 `actionsBySeat` 回退成空 Map（M-R3-1）→ `truth.test.ts` **1 failed**（`wolf 2: expected false to be true`），用例有牙。 |
| **客户端渲染 `actions` / `deaths`** | **代码已渲染，但验收没有断言** | `App.tsx:179-200` 渲染动作、出局记录与死因。把这两段 JSX 删掉（M-R3-6）→ 官方 `event-panel + spectator + app` **19/19 仍绿**；临时探针 P-R3-2 **1 failed**。**C-136 仍 Open（测试）**。 |
| **App 级点击 → `data-seq` 高亮 + `scrollIntoView`** | **用例有牙，但只覆盖回退分支** | `spectator.test.tsx:147-191` 真实渲染 `App`；`jumpTo` 改 no-op（M-R3-3）→ `spectator.test.tsx` **1 failed**。但夹具是 `DAY_STARTED seq1` + `SPEECH seq2`（没有「此前已有发言」），主路径没有覆盖；把 `anchorFor` 改成永远取最后一条发言（M-R3-7）→ 官方 **15/15 仍绿**，临时探针 P-R3-3 **1 failed**。**C-135 仍 Open（主路径测试）**。 |
| **App 级观战内容（出局后发言 + 公开事件）** | **已修，关闭 AC-5 部分** | `spectator.test.tsx:193-222` 断言 `后面这局我看完了` 与「公开事件」标题；把 feed/panel 改成只在 `ctx.self.alive` 时渲染（M-R3-8）→ **2 failed**。AC-7 的 `FINISHED` 仍没有 App 级用例（见下）。 |
| **面板 key 加 `text` 消除同天两名死者重复** | **代码已修，测试是自证的** | `EventPanel.tsx:104` 的 key 为 `${seq}-${kind}-${text}`；但 `event-panel.test.tsx:165-178` 自己用同一公式算 key，**没有渲染 `EventPanel`**。把组件 key 回退成 `${seq}-${kind}`（M-R3-2）→ 官方 **15/15 仍绿**，临时探针 P-R3-1 **1 failed**（React `Encountered two children with the same key ... 1-death`）。**C-149 仍 Open（仅测试；代码已修）**。 |
| **记事板泄漏断言扩到 `draft`** | **已修，关闭** | `spectator.test.tsx:224-274` 在真实 `App` 里输入记事板哨兵再发言，同时收集 `draft` / `submit`；把记事板拼进 `syncDraft`（M-R3-4）→ `spectator.test.tsx` **1 failed**，body 为 `"我只说公开的话。\n3 号可疑（私密）"`。残余：AC-13 的 9 个 observer 投影仍未构造（见 §5）。 |
| **`ApiClient.truth` 用 `TruthViewSchema.safeParse`** | **代码已用，测试没有锁；服务端仍不 `parse`** | `api.ts:62-73` 确实 `safeParse`。去掉 `safeParse`（M-R3-12）→ 官方 **19/19 仍绿**，临时探针 P-R3-9 **1 failed**（非法 `{seats:"nope"}` 被原样返回）。`routes/games.ts:145` 仍是 `reply.send(buildTruth(...))`，没有 `TruthViewSchema.parse`；没有任何 `TruthViewSchema` 正/负用例。**C-151 仍 Open**。 |
| **补 `lynch` / `shoot` 面板条目用例** | **已修，关闭** | `event-panel.test.tsx:140-163` 覆盖 `lynch` 与 `shoot`；删掉 lynch 分支（M-R3-5）→ **1 failed**。 |
| **C-138 事件流深度（RFC §8.8 声称补了 version 断言）** | **未修，仍有同义反复** | 没有任何用例读 `record.events.length` / `JSON.stringify(record.events)` / `/truth` 前后 `version`；`truth.test.ts:142-150` 仍只比较 `stateOf()` 重建出的新状态。把 `/truth` 改成返回前**真的写回 store**（M-R3-10）→ 官方 `truth.test.ts` **4/4 仍绿**，临时探针 P-R3-6 **1 failed**（`expected 15 to be 14`）。**C-138 仍 Open**。 |
| **C-141 AC-7 推进到 `FINISHED`** | **未修，没有 App 级终局用例** | 把 `SpectatorBar` / `SpeechFeed` / `EventPanel` 在 `phase === 'FINISHED'` 时隐藏（M-R3-9）→ 官方 `event-panel + app + spectator` **19/19 仍绿**，临时探针 P-R3-4 **1 failed**（找不到「你已出局，正在观战」）。`game-loop.test.ts` 只证明服务端能跑到 `FINISHED`，不经过 `App` 的观战分支。**C-141 仍 Open（AC-7）**。 |

### 1. STEP 0 · 实跑门禁

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment...
✓ built in ...
vite v8.3.8 building ssr environment...
✓ built in 17ms
BUILD_EXIT=0

$ pnpm test
 Test Files  84 passed (84)
      Tests  710 passed (710)
FINAL_TEST_EXIT=0

$ pnpm test:e2e
Running 9 tests using 1 worker
  9 passed (5.8s)
E2E_EXIT=0
```

注意：RFC §8.8 写「85 files / 710 tests」；`README.md:11` 只写「710 个用例」。实际 `pnpm test` 是 **84 files / 710 tests**（9 条 Playwright 单独计）。这不影响结论，登记在 C-152。

### 2. 产品类型

`PRD.md` 的 **Product Type** 为 **game（主）+ web app（交付形态）**。本轮按 game 的「玩家真的能继续看/继续玩、公开信息完整、真相数据准确」和 web app 的「内容隔离、DOM 行为、真实浏览器」检查；mobile app / library / CLI / service 的检查不适用，跳过。没有真机与屏幕阅读器证据，本轮不宣称这两项通过。

### 3. 全量验收标准对照（Round 3）

| AC | 结果 | 证据 / 缺口 |
|---|---|---|
| 1 · 三类公开事件、按 seq | **PASS** | 夜间死亡从 `DAY_STARTED.diedLastNight` 生成（`event-panel.test.tsx:75-90`），`lynch` / `shoot` 从 `PLAYER_DIED.cause` 生成（`:140-163`，M-R3-5 打红）。排序仍没有显式 `sort`、条目没有「阶段」标记（非阻塞 C-144）；同天两名死者的 **key 回归锁**仍缺（C-149）。 |
| 2 · 不显示角色/夜间细节 | **PASS（弱证据）** | builder 只处理三类公开事件；测试用 `JSON.stringify(...).not.toContain('role')`，是字符串级检查，但实现路径本身没有角色字段。 |
| 3 · seq + 第 N 天 | **PASS** | `event-panel.test.tsx:86-90` 逐字段断言。 |
| 4 · 点击定位到发言流 | **PARTIAL** | App 级高亮 + `scrollIntoView` 用例有牙（M-R3-3 打红），但只覆盖「没有更早发言 → 跳之后第一条」的回退分支；把 `anchorFor` 改成永远取最后一条发言，官方 15/15 仍绿（M-R3-7），主路径未锁。禁用分支有测试（`:131-138`）。**C-135 Open**。 |
| 5 · 出局后仍见后续发言与公开事件 | **PASS** | 新 App 级用例 `spectator.test.tsx:193-222`；M-R3-8 打红。 |
| 6 · 输入区不可用 + 提示 | **PASS** | `spectator.test.tsx:89-97`。 |
| 7 · 观战态推进到 FINISHED | **UNVERIFIED** | 没有 App 级 `FINISHED` 用例；M-R3-9 下官方全绿。`game-loop.test.ts` 是服务端循环，不渲染观战态。**C-141 Open**。 |
| 8 · 默认关闭 + 只含公开信息 | **PASS（继承 Round 2）** | Round 2 已关闭 C-137；本轮按指示未重查。 |
| 9 · 所有席位角色 + 夜间行动 | **PARTIAL** | 服务端 `actions` 已修并有狼/预言家断言（M-R3-1 打红）；客户端 `actions` / `deaths` 渲染没有断言（M-R3-6 官方全绿、探针打红）；女巫/猎人/开枪分支没有官方用例（M-R3-11 下官方仍绿）。**C-136 Open**；C-148 关闭。 |
| 10 · 关闭后立即恢复 | **PASS（继承 Round 2）** | Round 2 已关闭 C-137；本轮未重查。 |
| 11 · 切换不产生任何事件 | **PARTIAL / UNVERIFIED** | `submits === 0`、`drafts === 0` 有断言；事件流深度/快照仍没有（M-R3-10 官方全绿、探针打红）。RFC §8.8 声称的「version 不变」断言不存在。**C-138 Open**。 |
| 12 · 对局中无入口 + 请求被拒 | **PASS（继承 Round 2）** | Round 2 已关闭 C-139；本轮未重查。e2e `game.spec.ts:113-118` 仍覆盖「进行中没有真相入口」。 |
| 13 · 其他席位投影不含记事板 | **PASS（结构证明）** | 记事板只写 `localStorage`，服务端源码扫描无 `notepad`；`notepad-isolation.test.ts:18-39` 的投影/提示词断言通过。残余：只用了 `record.playerSeat` 一个 observer，没有构造 9 个 observer（非阻塞）。 |
| 14 · 提示词不含记事板 | **PASS（真实泄漏路径）** | `spectator.test.tsx:224-274` 在真实 `App` 里输入哨兵再发言，`draft` / `submit` 都不含；服务端 `buildUserMessage` 与源码扫描作为结构证明。未直接构造「记事板 → 投影 → buildUserMessage」的单一用例，但服务端根本收不到记事板，泄漏路径已被客户端用例锁住。 |
| 15 · 刷新后仍在 | **PASS** | `spectator.test.tsx:137-142`，Round 1 已接受等价覆盖。 |

**总览**：PASS 2 / 3 / 5 / 6 / 8 / 10 / 12 / 13 / 14 / 15（8、10、12 为继承），PARTIAL 1 / 4 / 9 / 11，UNVERIFIED 7。

### 4. Round 2 阻塞项双向复核（C-134 ~ C-151）

| # | Round 2 项 | Round 3 状态 | 本轮证据 |
|---|---|---|---|
| **C-134** | AC-1 夜间死亡/放逐 | **Closed** | 夜间死亡、`lynch`、`shoot` 都有真实事件用例；删 lynch 分支 M-R3-5 **1 failed**。排序/阶段标记仍是非阻塞 C-144。 |
| **C-135** | AC-4 面板 → 发言定位 | **Open（主路径测试）** | App 级 `scrollIntoView` + `data-seq` 高亮用例存在且有牙（M-R3-3 打红）；但只测回退分支，M-R3-7 下官方 15/15 仍绿。 |
| **C-136** | AC-9 夜间行动结果 | **Open（客户端断言）** | C-148 已关闭；服务端动作有真实对局断言。客户端 `actions` / `deaths` 渲染没有断言：M-R3-6 删掉两段 JSX 后官方 19/19 仍绿。 |
| **C-137** | ACL 8/9/10 内容级断言 | **Closed（Round 2）** | 按用户指示未重查。 |
| **C-138** | AC-11 零事件/事件流深度 | **Open** | 没有事件流快照或深度断言；M-R3-10 真实写回 store 后官方 4/4 仍绿。`truth.test.ts:142-150` 仍是同义反复。 |
| **C-139** | AC-12 客户端入口 | **Closed（Round 2）** | 按用户指示未重查。 |
| **C-140** | AC-13/14 记事板隔离 | **Closed** | 真实「记事板 → 发言」用例存在，M-R3-4 打红；`draft` 也覆盖。残余：AC-13 只用一个 observer（非阻塞）。 |
| **C-141** | AC-5/7 观战内容与终局 | **Open（AC-7）** | AC-5 已有 App 级用例且 M-R3-8 打红；AC-7 没有 `FINISHED` 用例，M-R3-9 下官方全绿。 |
| **C-142** | API-1 `/truth` 契约 | **Closed** | `src/shared/truth.ts` 定义 `TruthView` / `TruthViewSchema`，`ApiErrorCode` 含 `TRUTH_LOCKED`，客户端返回 `TruthView`。服务端响应校验归 C-151。 |
| **C-143** | e2e 投票断言 | **Closed（Round 2）** | 按用户指示未重查。 |
| **C-148** | AC-9 动作者字段 | **Closed** | `actionsBySeat` 改为按角色归因；真实对局探针 + M-R3-1 空 Map 打红。残余：只断言狼/预言家正向动作，未断言女巫/猎人/非狼不沾狼刀（非阻塞）。 |
| **C-149** | 同 seq 多死者重复 key | **Open（仅测试）** | 组件 key 已包含 `text`；但官方用例自己算 key、不渲染组件；M-R3-2 回退 key 后官方 15/15 仍绿，临时探针才打红。 |
| **C-150** | deaths 天数 / null 号 | **Open（非阻塞）** | `truth.ts:70` 仍对所有死者写 `day: state.day`；App 渲染后会把第 1 天死亡显示成打开真相的当天。`HUNTER_SHOOT` 的 null 已改「没有开枪」。死因仍显示原始英文 `wolf` 等。 |
| **C-151** | 共享 schema 只完成一半 | **Open** | 客户端 `safeParse` 已用（M-R3-12 去掉后官方全绿、探针打红，说明没有测试）；`routes/games.ts:145` 仍不 `parse`；没有 `TruthViewSchema` 正/负用例。 |
| **C-152** | 文档漂移 | **Open（非阻塞）** | RFC §8.4:132 仍写「面板只有 death / vote 两类」、:140 仍写 AC-9 PASS、:142 仍只写 submit；§8.6:161 仍写「当前只给角色」；§8.8:187 声称补了 version 断言，实际不存在。`TEST-STRATEGY.md:353-358` 仍全部 `proposed`、文件名仍是 `truth-guard.test.ts` / `notepad.test.tsx`；`README.md:11` 仍写「11 Reviewed、1 Changes requested、4 Not started」，`:36` 仍写「RFC-001 ~ 012」。RFC §8.5 写 83/700、§8.8 写 85/710，实际 **84/710**。 |
| **C-153** | anchor 语义 | **Open（非阻塞）** | `EventPanel.tsx:31-38` 注释写「此前最近」，无更早发言时回退 `speeches[0]`；新 App 用例正好走回退分支，主路径未测（与 C-135 同一处）。 |

> **Round 3 后状态**：**C-134 / C-140 / C-142 / C-148 关闭**；**C-135 / C-136 / C-138 / C-141 / C-149 / C-151 仍 Open（阻塞）**；C-137 / C-139 / C-143 按用户指示未重查，沿用 Round 2 关闭。C-150 / C-152 / C-153 为非阻塞。

### 5. 新发现（非阻塞）

#### 5.1 C-154 · 死狼仍被记「袭击」

`truth.ts:36-45` 先取**全部**狼席位（不看 `alive`），再对每条 `WOLF_KILL_CHOSEN` 给每只狼 `push`。如果一只狼在第 1 天被放逐/毒死，之后其他狼继续刀人，真相视图仍会把后续刀记到死狼头上。临时探针 P-R3-8 把一只狼改成 `alive:false` 后追加一条 `WOLF_KILL_CHOSEN`，得到：

```text
P-R3-8 dead wolf actions [ '袭击了 3 号', '袭击了 2 号' ]
```

这不阻塞 AC-9 的字面（动作确实显示了），但真相数据是错的。修法：按事件发生时的 `seq` 判断该狼是否还活着，或把狼刀明确标成「狼队」而不是逐狼归属。

#### 5.2 其他残余

- **C-150**：`deaths.day` 仍取 `state.day`；`deaths.cause` 在 UI 里显示 `wolf` / `poison` / `lynch` / `shoot` 原始英文，建议映射成中文并在事件循环里记录当天。
- **C-152**：见上；`DOC-1` 要求实现记录真实，当前 §8.4 / §8.6 / §8.8 互相矛盾。
- **C-153**：`anchorFor` 的回退语义与注释不一致；与 C-135 的主路径一起定。
- **C-144**：`buildPanelEntries` 没有显式 `sort((a,b)=>a.seq-b.seq)`，测试只喂顺序输入；条目也没有 RFC §4 的「阶段」标记（AC-3 只要求 seq + 第 N 天，故非阻塞）。
- `resetTruth()` 仍未被任何代码使用（Round 1 C-145 遗留）。
- `EventPanel` 的 key 测试应改成真实渲染 + `console.error` 断言（这正是 C-149 的修法）。

### 6. 审查维度

| 维度 | 结论 | 说明 |
|---|---|---|
| **1. RFC ADHERENCE** | **NEEDS WORK** | AC-7 / 9 / 11 未完整验证；AC-4 只覆盖回退分支。核心行为大多已实现，但验收测试没有全部锁住。 |
| **2. RULES COMPLIANCE** | **NEEDS WORK** | `API-1`：服务端 `/truth` 仍不 `parse`，共享 schema 无正/负用例；`TEST-1`：AC-4 主路径、AC-7、AC-9 客户端、AC-11 事件流深度、C-149 重复 key 都没有有牙的测试；`DOC-1`：§8.4 / §8.6 / §8.8 与实现/实测不一致。ARCH-1 / SEC-1 / SEC-5 未见新增违规。 |
| **3. SECURITY** | **PASS（证据沿用）** | 服务端「活着 → 403」是 Round 2 已确认有牙的断言，本轮未重查；`/truth` 只对已出局者返回；记事板的真实客户端泄漏路径（`draft` / `submit`）已被 M-R3-4 锁住；`src/server` 无 notepad 字段。没有观察到新的越权或投影泄漏。 |
| **4. PERFORMANCE** | **PASS / N/A** | `buildTruth` 线性扫事件 × 狼数（9 席规模可忽略）；真相只在开关时请求一次；面板构建线性；没有新增 N+1 或无限请求。App 的 1s 轮询是 RFC-012 遗留。 |
| **5. MAINTAINABILITY** | **NEEDS WORK** | 多个测试「看起来有、实际不锁」：key 用例自算 key、actions/deaths 渲染无断言、safeParse 无断言、事件流深度无断言、主锚点无断言。另有死狼归因、`resetTruth` 未使用、文档漂移。 |

**Overall Risk Level：Medium。** 功能面比 Round 2 完整得多：C-148 的动作归因、观战内容、记事板草稿、lynch/shoot 都有真实回归锁；但 6 个关键行为仍可在官方套件全绿的情况下被改坏，其中 C-138/C-151 是 Round 2 就明确要求的阻塞项。风险不是「功能又坏了」，而是「下一轮改坏时没人知道」。

### 7. 阻塞问题（合并前必须修复）

1. **C-138（AC-11）**：补服务端 `/truth` 前后 `record.events.length`、`JSON.stringify(record.events)`、`version` 相等断言；客户端补 `publicEvents.length` 不变。删掉或改写 `truth.test.ts:142-150` 的同义反复用例。M-R3-10 必须变红。
2. **C-141（AC-7）**：补一条 App 级 `phase === 'FINISHED'` 用例，断言观战条、发言流、公开事件仍渲染；或由用户明确批准「AC-7 由 RFC-012 的服务端循环覆盖」并同步 RFC/FEATURES/TEST-STRATEGY。M-R3-9 必须变红。
3. **C-151（API-1）**：`routes/games.ts:145` 改为 `TruthViewSchema.parse(buildTruth(...))`；补 `TruthViewSchema` 正/负用例（缺 `actions`、坏 `seat`、坏 `deaths`），以及 `ApiClient.truth` 非法响应 → `null` 的测试。M-R3-12 必须变红。
4. **C-136（AC-9 客户端）**：在 `spectator.test.tsx` 的真相用例里断言 `袭击了 1 号` 与 `1 号（第 2 天，wolf）`（或等价的 `actions` / `deaths` 文本）；让 M-R3-6 变红。同时补女巫/猎人/开枪分支的官方断言（至少一条）。
5. **C-135（AC-4 主路径）**：补夹具 `SPEECH seq1` + `DAY_STARTED seq2` + `SPEECH seq3`，点击死亡条目后断言高亮 `data-seq=1` 且 `scrollIntoView` 收到 `1`；保留回退分支与禁用分支。M-R3-7 必须变红。
6. **C-149（AC-1 回归锁）**：把「两名夜间死者 key 唯一」改成真实 `render(<EventPanel .../>)` + `console.error` 断言（不得自算 key）；让 M-R3-2 变红。

### 8. 非阻塞建议

- **C-150**：`deaths.day` 按事件发生时的天数记录；`cause` 映射成中文（`wolf → 狼人袭击` 等）；保留 `HUNTER_SHOOT.target === null` 的「没有开枪」。
- **C-154**：死狼不再获得其死亡后的狼刀；按事件 `seq` 计算存活，或标成狼队动作。
- **C-152**：回填 `TEST-STRATEGY.md:353-358` 的 `Exists?` 与实际文件名（`truth.test.ts` / `spectator.test.tsx` / `notepad-isolation.test.ts`），修正 RFC §8.4 / §8.6 / §8.8 与 `README.md:11,36`，把测试计数改成 84/710。
- **C-153 / C-144**：明确 `anchorFor` 的「此前最近」语义；没有更早发言时要么禁用、要么把注释和测试名改成「之后第一条」。补显式 `sort` 与乱序夹具，补「第 N 天 + 阶段」标记。
- **AC-13 残余**：把 `notepad-isolation.test.ts` 扩展成 9 个 observer 的投影断言（即使服务端结构上不可能有，也让 AC-13 的字面有直接证据）。
- **AC-9 残余**：服务端动作测试补「非狼席位不沾狼刀」的负向断言，避免归因实现过宽；9 席 UI 的渲染断言也可一并补。
- 删除未使用的 `resetTruth`，或接进真实重置路径。
- 排查 `GET /truth` 在已释放对局（`record.events.length === 0`）下 `stateOf` 抛错的 500 路径；`GET /api/games/:id` 已有 410，真相路由没有对应分支（非阻塞，未列入本轮阻塞）。

### 9. 探针与恢复记录

所有源码探针都从 `/tmp/howl-rfc013-r3/backup/` 的**文件备份**恢复，**未使用 `git checkout` / `git restore`**。每个探针前都断言目标字符串存在；恢复后 `shasum -a 256 -c` 六个文件全部 `OK`；临时探针测试已删除；`git status --porcelain` 为空；没有 `git commit`。

| 探针 | 改动 | 结果 | 结论 |
|---|---|---|---|
| **M-R3-1** | `buildTruth` 的 actions 改成空 `Map` | `truth.test.ts` **1 failed**（`wolf 2: expected false to be true`） | C-148 有牙 |
| **M-R3-2** | `EventPanel` key 回退成 `${seq}-${kind}` | 官方 `event-panel + spectator` **15/15 passed**；临时渲染探针 **1 failed**（duplicate key `1-death`） | C-149 测试无牙 |
| **M-R3-3** | `App.jumpTo` 改 no-op | `spectator.test.tsx` **1 failed**（`scrolls` 不含 `2`） | C-135 回退分支有牙 |
| **M-R3-4** | `App.syncDraft` 拼入 `localStorage` 记事板 | `spectator.test.tsx` **1 failed**（draft 含 `3 号可疑`） | C-140 有牙 |
| **M-R3-5** | 删除 `PLAYER_DIED.cause === 'lynch'` 分支 | `event-panel.test.tsx` **1 failed**（缺 `banish`） | C-134 有牙 |
| **M-R3-6** | 删除 `App` 的 `actions` / `deaths` JSX | 官方 `event-panel + spectator + app` **19/19 passed**；临时探针 P-R3-2 **1 failed** | C-136 客户端无牙 |
| **M-R3-7** | `anchorFor` 改成永远返回最后一条发言 | 官方 `event-panel + spectator` **15/15 passed**；临时探针 P-R3-3 **1 failed**（收到 `3`，期望 `1`） | C-135 主路径无牙 |
| **M-R3-8** | feed/panel 只在 `ctx.self.alive` 时渲染 | `spectator.test.tsx` **2 failed** | AC-5 有牙 |
| **M-R3-9** | `FINISHED` 时隐藏观战条/feed/panel | 官方 `event-panel + app + spectator` **19/19 passed**；临时探针 P-R3-4 **1 failed** | C-141 AC-7 无牙 |
| **M-R3-10** | `/truth` 返回前把带一条额外事件的记录**写回 store** | 官方 `truth.test.ts` **4/4 passed**；临时探针 P-R3-6 **1 failed**（`expected 15 to be 14`） | C-138 无牙 |
| **M-R3-11** | 删除 `WITCH_POTION_USED` 的 `push` | 官方 `truth.test.ts` **4/4 passed**；临时探针 P-R3-8 **1 failed**（女巫 actions 为空） | 女巫分支无官方断言 |
| **M-R3-12** | 去掉 `ApiClient.truth` 的 `safeParse` | 官方 `event-panel + app + spectator` **19/19 passed**；临时探针 P-R3-9 **1 failed**（非法响应被原样返回） | C-151 客户端无牙 |

> 控制项：`GET /truth` 里只 `record.events.push(...)`（M-R3-10a）不会持久化，因为 `GameRegistry.getGame()` 返回 `MetaStore` 的副本；该探针官方与临时用例都绿。因此本轮改用「写回 store」的 M-R3-10 证明 C-138 的测试缺口。这一点也说明：Round 2 的 `record.events.push` 探针本身不足以证明写路径，但不影响“没有事件流断言”的结论。

两个不改源码的探针：

- **P-R3-7**：真实对局 `buildTruth` 输出 `2/5/9:wolf:袭击了 3 号`、`8:seer:查验了 1 号：好人`，证明 C-148 的代码修复在真实事件流上成立。
- **P-R3-8**：女巫/猎人动作可正确归因（`使用解药（目标 2 号）`、`没有开枪`），但死狼仍得到 `['袭击了 3 号', '袭击了 2 号']`（C-154）。

### 10. 结论

**Changes requested。** 本轮确实关掉了 C-134 / C-140 / C-142 / C-148，并且用户点名的 App 级定位、观战内容、记事板 `draft`、`lynch`/`shoot`、客户端 `truth` 契约代码都已落地；C-137 / C-139 / C-143 按指示未重查。但 **C-135 / C-136 / C-138 / C-141（AC-7）/ C-149 / C-151** 仍没有能在行为退化时变红的验收证据：其中 C-138 是 Round 2 明确要求的「事件流快照相等」，C-151 是 `API-1` 的服务端一半，C-136/C-135 是用户可见路径的客户端断言。现在不能标 `Reviewed`。

## Round 4 -- 2026-11-19

> 被评审提交：`1d09e38 fix(rfc-013): 零副作用快照、双端 schema 与终局观战用例（Round 3）`
> 评审方式：全新上下文的 subagent，只读仓库文件 + 实跑 + 文件备份变异探针；本会话没有写过 RFC-013 的实现代码。
> 环境：macOS · Node `v22.22.2` · pnpm `10.33.0` · HEAD `1d09e38` · 评审开始时工作树 clean。
> 结论：**Reviewed**。Round 3 的六条阻塞项 **C-135 / C-136 / C-138 / C-141 / C-149 / C-151 全部闭合**，C-154 闭合。新发现 **C-155（非阻塞）**：C-150 的「死亡天数」修复对**夜间死亡**系统性偏早一天（第一夜显示「第 0 天」），且没有测试。C-137 / C-139 / C-143 与其余已关闭项按用户指示未重查。

### 0. 用户点名项：直接回答

| 点名项 | 结论 | 最短证据 |
|---|---|---|
| **C-138 事件流快照相等** | **已修，关闭** | `tests/server/truth.test.ts:184-200` 先读 `JSON.stringify((await registry.getGame(...))?.events)`，注入 `/truth` 后再读并 `toBe`。把路由改成真的 `registry.appendEvents(record, [额外一条事件])`（M-R4-6）→ `truth.test.ts` **1 failed**（`expected ... to be ...`，多出 `seq 15` 的事件）。 |
| **C-141 FINISHED App 级用例** | **已修，关闭** | `spectator.test.tsx:276-307` 渲染 `phase:'FINISHED'` 的 `App`，断言「这局打完了」「公开事件」标题与「你已出局，正在观战」。FINISHED 时隐藏观战条 / feed / panel（M-R4-4）→ **1 failed**（找不到发言）。 |
| **C-151 双端 schema** | **已修，关闭；服务端 parse 本身无回归锁（非阻塞）** | 服务端 `routes/games.ts:147` 已 `TruthViewSchema.parse(...)`；`api.test.ts:22-42` 三条用例。去掉客户端 `safeParse`（M-R4-5）→ **1 failed**（「缺字段返回 null」拿到半个对象）。去掉服务端 `parse`（M-R4-7）→ `truth + api` **10/10 仍绿**，见 §5.2。 |
| **C-136 真相动作/死因渲染** | **已修，关闭** | `spectator.test.tsx:309-320` 打开真相后断言 `袭击了 1 号` 与 `第 2 天，wolf`。删掉 App 的 `actions` / `deaths` 两段 JSX（M-R4-3）→ **1 failed**。 |
| **C-135 锚点主路径** | **已修，关闭（覆盖方式见下）** | `event-panel.test.tsx:181-211`：`SPEECH seq2` + `VOTE_REVEALED seq3` + `SPEECH seq5`，断言 `anchor === 2`。`anchorFor` 改成永远取最后一条发言（M-R4-1）→ **1 failed**。Round 3 要求的「App 级点击主路径」没有逐字添加：现有 App 级用例覆盖「点击 → 高亮 + `scrollIntoView`」的回退分支（`spectator.test.tsx:147-191`），主路径的锚点值由新用例锁定，二者组合覆盖 AC-4。 |
| **C-149 重复 key 回归锁** | **已修，关闭** | `event-panel.test.tsx:213-235` 真实 `render(<EventPanel .../>)` 并捕获 `console.error`。key 回退成 `${seq}-${kind}`（M-R4-2）→ **1 failed**（React `Encountered two children with the same key ... 1-death`）。 |
| **C-154 死狼不再记「袭击」** | **已修，关闭** | `truth.ts:38-58` 记录每个席位的首个 `PLAYER_DIED.seq`，`aliveAt` 过滤死后事件；`truth.test.ts:223-241` 覆盖。去掉狼刀的 `aliveAt` 守卫（M-R4-8）→ **1 failed**（死狼仍得到 `['袭击了 3 号']`）。 |
| **C-150 死亡天数** | **部分修复，未达预期；新 C-155（非阻塞）** | 代码按「此前最后一个 `DAY_STARTED`」实现（`truth.ts:80-91`），但夜间 `PLAYER_DIED` 发生在同夜 `DAY_STARTED` **之前**：P-R4-1 真实夜间死亡得到 `day: 0`（`DAY_STARTED` day 1）；P-R4-2 合成第 2 夜死亡得到 `day: 1`（随后 `DAY_STARTED` day 2）。也没有测试：回退成 `day: state.day`（M-R4-9）→ `truth.test.ts` **7/7 仍绿**。详见 §5.1。 |

### 1. STEP 0 · 实跑门禁

```text
$ pnpm typecheck
TYPECHECK_EXIT=0

$ pnpm lint
LINT_EXIT=0

$ pnpm format:check
All matched files use Prettier code style!
FORMAT_EXIT=0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ built in ...
BUILD_EXIT=0

$ pnpm test
 Test Files  85 passed (85)
      Tests  720 passed (720)
TEST_EXIT=0

$ pnpm test:e2e
  9 passed (5.1s)
E2E_EXIT=0
```

与 RFC §8.9 的「85 files / 720 tests」「9 passed」一致；`README.md:11` 的 720 也已同步。工作树在评审开始时 clean。

### 2. 产品类型

`PRD.md` 的 **Product Type** 为 **game（主）+ web app（交付形态）**。本轮按 game 的「玩家真的能继续看/继续玩、公开信息完整、真相数据准确」和 web app 的「内容隔离、DOM 行为、真实浏览器」检查；mobile app / library / CLI / service 的检查不适用，跳过。没有真机与屏幕阅读器证据，本轮不宣称这两项通过。

### 3. 全量验收标准对照（Round 4）

| AC | 结果 | 证据 / 缺口 |
|---|---|---|
| 1 · 三类公开事件、按 seq | **PASS（继承 + C-149）** | Round 3 已关闭 C-134；本轮 C-149 的真实渲染用例锁住同 seq 双死者 key。排序的显式 `sort` 仍是已知非阻塞（C-144），未重查。 |
| 2 · 不显示角色/夜间细节 | **PASS（继承）** | Round 3 已核；未重查。 |
| 3 · seq + 第 N 天 | **PASS（继承）** | Round 3 已核；新 C-135 用例不影响。 |
| 4 · 点击面板条目定位到发言流 | **PASS** | App 级点击/高亮/`scrollIntoView` 在回退分支有牙（M-R4-1 只变异锚点算法仍能打红主路径断言）；主路径锚点由 `event-panel.test.tsx:181-211` 锁定。残余：没有「主路径 + App 点击」的单条用例（非阻塞）。 |
| 5 · 出局后仍见后续发言与公开事件 | **PASS（继承）** | Round 3 已核（M-R3-8）；未重查。 |
| 6 · 输入区不可用 + 提示 | **PASS（继承）** | Round 3 已核；未重查。 |
| 7 · 观战态推进到 FINISHED | **PASS** | 新 App 级 `FINISHED` 用例（`spectator.test.tsx:276-307`）+ M-R4-4 打红；服务端推进由 `game-loop.test.ts` 继承。 |
| 8 · 默认关闭 + 只含公开信息 | **PASS（继承）** | Round 2 已关闭 C-137；未重查。 |
| 9 · 所有席位角色 + 夜间行动 | **PASS** | 服务端动作归因（C-148 继承）+ 本轮客户端 `actions`/`deaths` 渲染断言（C-136 关闭）；女巫/猎人分支有官方用例。C-155 影响的是死亡天数显示，不影响角色/动作。 |
| 10 · 关闭后立即恢复 | **PASS（继承）** | Round 2 已关闭 C-137；未重查。 |
| 11 · 切换不产生任何事件 | **PASS** | 服务端 `/truth` 前后事件流 JSON 相等（C-138 关闭，M-R4-6 打红）；客户端 `submits` / `drafts` 为 0。客户端没有断言 `publicEvents.length`（非阻塞，见 §5.2）。 |
| 12 · 对局中无入口 + 请求被拒 | **PASS（继承）** | Round 2 已关闭 C-139；未重查。 |
| 13 · 其他席位投影不含记事板 | **PASS（继承）** | Round 3 已关闭 C-140；未重查。残余：只构造一个 observer（非阻塞）。 |
| 14 · 提示词不含记事板 | **PASS（继承）** | Round 3 已关闭 C-140；未重查。 |
| 15 · 刷新后仍在 | **PASS（继承）** | Round 1 已接受等价覆盖；未重查。 |

**总览**：15/15 PASS；无阻塞项。C-155 是 AC 之外的真相数据质量问题。

### 4. Round 3 阻塞项双向复核

| # | Round 3 状态 | Round 4 状态 | 本轮证据 |
|---|---|---|---|
| **C-134** | Closed | **Closed（继承）** | 按用户指示未重查。 |
| **C-135** | Open（主路径测试） | **Closed** | 新主路径锚点用例；M-R4-1 → **1 failed**。 |
| **C-136** | Open（客户端断言） | **Closed** | 新真相渲染用例；M-R4-3 → **1 failed**。 |
| **C-137** | Closed（Round 2） | **Closed（继承）** | 按用户指示未重查。 |
| **C-138** | Open | **Closed** | 新事件流快照用例；M-R4-6 → **1 failed**。 |
| **C-139** | Closed（Round 2） | **Closed（继承）** | 按用户指示未重查。 |
| **C-140** | Closed | **Closed（继承）** | 按用户指示未重查。 |
| **C-141** | Open（AC-7） | **Closed** | 新 `FINISHED` App 用例；M-R4-4 → **1 failed**。 |
| **C-142** | Closed | **Closed（继承）** | 按用户指示未重查。 |
| **C-143** | Closed（Round 2） | **Closed（继承）** | 按用户指示未重查。 |
| **C-148** | Closed | **Closed（继承）** | 按用户指示未重查。 |
| **C-149** | Open（仅测试） | **Closed** | 真实渲染 + `console.error`；M-R4-2 → **1 failed**。 |
| **C-150** | Open（非阻塞） | **Open（非阻塞，改为 C-155）** | 夜间死亡天数偏早一天；无测试（M-R4-9 全绿）。 |
| **C-151** | Open | **Closed** | 服务端 `parse` + 客户端三条用例；M-R4-5 → **1 failed**；服务端 parse 无回归锁（非阻塞）。 |
| **C-152** | Open（非阻塞） | **Open（非阻塞，未重查）** | 文档漂移仍在；见 §5.2。 |
| **C-153** | Open（非阻塞） | **Open（非阻塞，未重查）** | `anchorFor` 的「此前最近 / 之后第一条」语义仍未统一；新用例只锁主路径。 |
| **C-154** | Open（非阻塞） | **Closed** | 死后动作过滤 + 用例；M-R4-8 → **1 failed**。 |

### 5. 新发现

#### 5.1 C-155 · 夜间死亡的天数系统性偏早一天（非阻塞，数据质量）

`truth.ts:80-91` 对每条 `PLAYER_DIED` 取**此前**最后一个 `DAY_STARTED` 的 `day`。夜间死亡的排布恰好相反：`resolveNightEntry` 先产出 `PLAYER_DIED`（`visibleTo:'server'`），再经 `DAY_ANNOUNCE` 产出 `DAY_STARTED`（`night.ts:55-80`、`day.ts:59-77`）。所以夜 N 的死者拿到的是夜 N-1 的 `DAY_STARTED`：

- **P-R4-1**（真实对局 seed 15，玩家 3 号第一夜被刀）：`state.day = 1`、`DAY_STARTED` 天数为 `[1]`，`buildTruth(...).deaths` 为 `[{"seat":3,"day":0,"cause":"wolf"}]` → UI 渲染成「第 0 天」。
- **P-R4-2**（合成第 2 夜）：第 2 夜被刀者 `day: 1`，紧随其后的 `DAY_STARTED` 是 `day 2`；App 在 `App.tsx:196` 写「第 1 天」，事件面板在 `EventPanel.tsx:43` 写「第 2 天」，同一名死者两处矛盾。

影响：第一夜死亡（最常见的出局方式之一）显示「第 0 天」；其余夜间死亡显示前一天。白天的放逐/枪杀不受影响（`PLAYER_DIED` 在当天 `DAY_STARTED` 之后）。这条不在任何 AC 的字面里，按 C-150 的历史口径仍归**非阻塞**，但建议在标 `Reviewed` 后尽快修。修法：别取「此前最后一个」，而是维护「夜 N = 第 N 天」的计数器——`GAME_STARTED` 后为 1，遇到 `PHASE_CHANGED(to: 'NIGHT_WOLF_CHAT')` 递增（与 `apply.ts:127-138` 的 `day` 语义一致），`PLAYER_DIED` 直接用当前值；这样夜间游戏结束（没有后续 `DAY_STARTED`）也不会退化成 0。补一条真实对局用例：第 1 夜死者 `day:1`、第 2 夜死者 `day:2`。

#### 5.2 非阻塞残余

- **服务端 `TruthViewSchema.parse` 没有回归锁**：M-R4-7 删掉 `routes/games.ts:147` 的 `parse` 后 `truth + api` **10/10 仍绿**。代码本身符合 API-1，客户端 `safeParse` 也锁住了共享 schema；但「服务端这一行」可以静默消失。建议补一条路由级契约用例（例如 mock `buildTruth` 返回坏 shape，断言 500 / 或至少断言 `parse` 在调用链上）。
- **C-138 的客户端半边**：`spectator` 的真相开关用例断言了 `submits === 0`、`drafts === 0`、`truth === 1`，但没有断言 `ctx.publicEvents.length` 不变。服务端快照是权威，客户端也拿不到事件流写入口；这是理论风险，非阻塞。
- **C-135 的 App 级主路径**：Round 3 要求「`SPEECH seq1` + `DAY_STARTED seq2` + `SPEECH seq3`，点击后高亮 `data-seq=1`」的用例没有逐字添加；现有 App 用例只走回退分支。主路径锚点值已被单测锁定，App 的点击/高亮路径也被回退分支锁定，组合上覆盖 AC-4；若想完全照 Round 3 的清单，可再补一条，非阻塞。
- **C-152 文档漂移（未重查）**：`TEST-STRATEGY.md:353-358` 仍是 `proposed` 且文件名是 `truth-guard.test.ts` / `notepad.test.tsx`；RFC §8.4 第 1 行仍写「面板只有 `death` / `vote` 两类（放逐由相位触发）」、§8.6 仍写「真相里的夜间行动结果 当前只给角色」；`README.md:11,37` 仍写「11 Reviewed、1 Changes requested」与「剩余：013 …」。本轮 `Reviewed` 后这两处会再漂一格。均不影响本轮结论。
- **C-153 语义**：`anchorFor` 的注释写「此前最近」，没有更早发言时回退 `speeches[0]`；新用例只覆盖主路径，回退语义仍未由产品拍板。
- **C-144**：`buildPanelEntries` 仍没有显式 `sort((a,b)=>a.seq-b.seq)`，测试只喂顺序输入；条目仍没有 RFC §4 的「阶段」标记。未重查，非阻塞。

### 6. 审查维度

| 维度 | 结论 | Findings | Suggestions |
|---|---|---|---|
| **1. RFC ADHERENCE** | **PASS** | 15 条 AC 均有本轮或此前已复核的证据；六条 Round 3 阻塞项全部闭合并经变异探针确认。C-155 是 AC 之外的真相数据质量问题（非阻塞）。 | 修 C-155 的夜间死亡天数并补用例；其余 AC 无需补测。 |
| **2. RULES COMPLIANCE** | **PASS** | API-1：共享 `TruthViewSchema` 现在服务端 `parse`、客户端 `safeParse`；TEST-1：六条阻塞项都补了会红的测试；DOC-1：§8.9 的八条处理与实测一致。残余：服务端 parse 无回归锁、C-152 文档漂移（非阻塞）。ARCH-1 / SEC-1 / SEC-5 未见新增违规。 | 补路由级 schema 用例；回填 C-152 的文档与测试文件名。 |
| **3. SECURITY** | **PASS** | `/truth` 仍只对已出局者返回（`canSeeTruth` + 403 `TRUTH_LOCKED`，Round 2 证据未重查）；记事板仍只写 `localStorage`，`src/server` 无对应字段；本轮新增的 `TruthViewSchema.parse` 只收窄响应形状，不扩大可见范围。没有观察到新的越权、投影或提示词泄漏。 | 无。 |
| **4. PERFORMANCE** | **PASS** | `buildTruth` 现在对事件流做两次线性扫描 + 每刀遍历 9 席；真相只在开关时请求一次；面板构建线性。没有新增 N+1、缓存或轮询问题（App 的 1s 轮询是 RFC-012 遗留）。 | 无。 |
| **5. MAINTAINABILITY** | **PASS** | 新增测试都直接断言用户可见行为，不再自算 key / 只测回调；死狼与死因等数据修正有回归锁。残余：C-155 的日期算法与「夜 N = 第 N 天」语义不一致且无测试、服务端 parse 无回归锁。 | 把死亡天数统一成单一日计数器；补 schema 回归锁。 |

**Overall Risk Level：Low。** 六条阻塞项的实现都已由「会红的测试」锁住，且本轮每条探针都在官方套件里打红；安全边界没有变化。剩余风险集中在一处非阻塞数据质量问题（夜间死亡天数）和几处已知文档/测试残余。

### 7. 阻塞问题（合并前必须修复）

无。

### 8. 非阻塞建议

1. **C-155**：把死亡天数改成「夜 N = 第 N 天」的计数器（或对 `server` 可见的夜间死亡取下一条 `DAY_STARTED`），补真实对局断言；第一夜不应出现「第 0 天」。
2. **服务端 schema 回归锁**：补一条 `/truth` 的路由级契约用例，避免 `TruthViewSchema.parse` 被静默删掉。
3. **C-152**：回填 `TEST-STRATEGY.md:353-358` 的 `Exists?` 与实际文件名（`truth.test.ts` / `event-panel.test.tsx` / `spectator.test.tsx` / `notepad-isolation.test.ts`），修正 RFC §8.4 / §8.6 与 `README.md:11,37` 的计数/状态。
4. **可选**：补 Round 3 原清单中的「App 级主路径」用例（点击死亡条目 → 高亮 `data-seq=1` + `scrollIntoView(1)`），让 AC-4 的单条证据更直观。
5. **C-153 / C-144**：明确 `anchorFor` 的回退语义；补显式 `sort` 与乱序夹具。

### 9. 探针与恢复记录

所有源码探针都从 `/tmp/howl-rfc013-r4/backup/` 的**文件备份**恢复，**未使用 `git checkout` / `git restore`**。每个探针前都断言目标字符串恰好存在一次；恢复后 `shasum -a 256 -c` 五个文件全部 `OK`；临时探针测试 `tests/server/__probe-r4.test.ts` 与 `__probe-r4b.test.ts` 已删除；探针全部恢复后（写本评审文件之前）`git status --porcelain` 为空；没有 `git commit`。评审只新增/修改了 `reviews/REVIEW-RFC-013.md` 与 `RFCS.md` 两处文档。

| 探针 | 改动 | 结果 | 结论 |
|---|---|---|---|
| **M-R4-1** | `anchorFor` 永远返回最后一条发言 | `event-panel.test.tsx` **1 failed | 9 passed**（`anchor` 期望 2，实得 5） | C-135 主路径有牙 |
| **M-R4-2** | `EventPanel` key 回退成 `${seq}-${kind}` | `event-panel.test.tsx` **1 failed | 9 passed**（React duplicate key `1-death`） | C-149 有牙 |
| **M-R4-3** | 删除 App 的 `actions` / `deaths` JSX | `spectator.test.tsx` **1 failed | 8 passed**（找不到 `袭击了 1 号`） | C-136 有牙 |
| **M-R4-4** | `FINISHED` 时隐藏观战条 / feed / panel | `spectator.test.tsx` **1 failed | 8 passed**（找不到「这局打完了」） | C-141 有牙 |
| **M-R4-5** | 去掉 `ApiClient.truth` 的 `safeParse` | `api.test.ts` **1 failed | 2 passed**（缺字段返回非 null） | C-151 客户端有牙 |
| **M-R4-6** | `/truth` 返回前 `registry.appendEvents(record, [额外事件])` 真写回 store | `truth.test.ts` **1 failed | 6 passed**（事件流多出 `seq 15`） | C-138 有牙 |
| **M-R4-7** | 去掉服务端 `TruthViewSchema.parse` | `truth + api` **10/10 passed** | 服务端 parse 无回归锁（非阻塞） |
| **M-R4-8** | 去掉狼刀的 `aliveAt` 守卫 | `truth.test.ts` **1 failed | 6 passed**（死狼仍得到 `袭击了 3 号`） | C-154 有牙 |
| **M-R4-9** | `deaths.day` 回退成 `state.day` | `truth.test.ts` **7/7 passed** | C-150/C-155 无测试（非阻塞） |

两个不改源码的探针：

- **P-R4-1**（真实对局 seed 15，玩家 3 号第一夜被刀）：`state.day = 1`，`DAY_STARTED` 天数为 `[1]`，`truth.deaths = [{"seat":3,"day":0,"cause":"wolf"}]`。
- **P-R4-2**（合成第 1 天放逐 + 第 2 夜狼刀 + `DAY_STARTED day 2`）：`truth.deaths = [{"seat":2,"day":1,"cause":"lynch"},{"seat":3,"day":1,"cause":"wolf"}]`，夜间死者与随后的 `DAY_STARTED day 2` 相差一天。

### 10. 结论

**Reviewed。** Round 3 的六条阻塞项全部闭合：C-138 的事件流快照、C-141 的 `FINISHED` App 用例、C-151 的双端 schema、C-136 的真相渲染断言、C-135 的锚点主路径、C-149 的真实渲染 key 告警，每一条都在对应变异下打红；C-154 的死狼归因也已修复并锁定。C-137 / C-139 / C-143 及已关闭项按指示未重查。唯一实质残余是 **C-155**：C-150 的「死亡天数」修复对夜间死亡偏早一天（第一夜显示第 0 天）且无测试，归非阻塞。RFC-013 可以标 `Reviewed`；建议下一轮顺手清掉 C-155、服务端 schema 回归锁与 C-152 文档漂移。

## Round 5 -- 2026-12-23

**Changes requested · Medium**。C-445 关闭。猎人、警长和兼任者都无法在最后一个决定前按身份挑人。但完整评审发现两个既有阻塞。首夜遗言后带走的人、自曝者等公开出局没有完整进入面板（C-446），真相中首日枪杀与其后自曝晚一天、后续狼票早一夜（C-447）。

**范围**。索引原为 Implemented，直接前置 011 已 Reviewed，与抬头一致。第四轮待审 `1d09e38` 无未关闭阻塞，至今已有 676 文件变化，涉及服务端真相、事件面板、观战条、记事板及抽屉。依 REVIEW-PROMPT §2 本轮做完整评审。核查 §8.3 至 §8.10、§9、§10，关联 005 自曝、007 公开投影、022 竞选、024 遗言、033 真相抽屉和 037 跨日。按 PRD FR-22/24/27/29、D35、F25/27/28/29、§8 联动说明，AC-1 三类基础信息以外保留公开竞选、警徽和遗言。按 §8.7 至 §8.9 的定位裁决核验 AC-4。按索引 §8.203 处理旧移徽断言，保留本人有待决时关闭真相。

### 同版独立实跑与隔离

本轮 007 R8、013 R5 的评审者在全新上下文独立取证，依 WORKFLOW §6 共用本次同一版本的命令。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，HEAD `439304a4586c05f057670dff6b5df69dabdbeb2d`。无补丁、未跟踪输入、旧日志、环境文件或旧产物拷入。用 `git worktree add --detach` 建立全量副本 F 和探针副本 P。首次普通权限核验遇 Git 所有权提示，改在建树时的权限下核验，未改全局配置。

```text
F C:/Users/10713/AppData/Local/Temp/h078135f-3c4ab
P C:/Users/10713/AppData/Local/Temp/h078135p-3c4ab
原件、F、P 安装前与恢复后均为上述 HEAD，git status --porcelain --untracked-files=all 为空
835 paths, SHA-256
git ls-files -s -z     e91f649089e53c8e091d142fd2801b31d15d56506de6a1eabb7f812cb786e973
按 git ls-files -z 顺序，路径 + 空格 + 文件 SHA-256，LF 连接
3835e4e83cdd5b83e013dfac857eec079577ca1be05ea222d7c69765258880aa
pnpm-lock.yaml         69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34
```

Windows，Node v22.24.0、pnpm 10.33.0、Python 3.12.16、FFmpeg / ffprobe 9.0.2、Playwright 1.65.1。进程设置 HOWL_PYTHON 和 FFmpeg 的 PATH。F、P 分别使用端口 47810/47811 与 47812/47813，独立依赖副本、构建和测试设置文件同字节，各自使用本树缓存、对局与 `node_modules/.cache/review-temp` 作为 TEMP/TMP。两处 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 均退出 0，281 个包。先在 F 跑以下定向命令、基本门禁、生产产物九席检查、Chrome，再在 P 跑以下两条定向基线、逐项变异及恢复后定向复跑。三次定向检查各自退出 0，断言覆盖下表全部变异目标。

```text
pnpm exec vitest run --project unit tests/server/project tests/server/inject tests/shared/schemas.test.ts tests/server/llm/prompts.test.ts tests/server/llm/prompt-source.test.ts tests/server/llm/legacy-thought.test.ts tests/server/sheriff-projection.test.ts tests/server/sheriff-integration.test.ts tests/server/wolf-vote-visibility.test.ts tests/server/last-words.test.ts tests/server/stream.test.ts tests/server/night-actor-visibility.test.ts tests/server/night-query-visibility.test.ts tests/server/night-rejection.test.ts tests/server/truth tests/server/notepad-isolation.test.ts tests/server/death-matrix.test.ts
Test Files  27 passed (27)
Tests  293 passed (293)
pnpm exec vitest run --project client tests/client/truth tests/client/shoot.test.tsx tests/client/spectator.test.tsx tests/client/event-panel.test.tsx
Test Files  5 passed (5)
Tests  56 passed (56)

pnpm test (exit 0)
Test Files  63 passed (63)
Tests  629 passed (629)
[meta] format:check 退出码 0，用时 6200ms
All matched files use Prettier code style!
[meta] lint 退出码 0，用时 17867ms
[meta] typecheck 退出码 0，用时 19168ms
[meta] unit 退出码 0，用时 15624ms
Test Files  131 passed (131)
Tests  1347 passed (1347)
Statements   : 96.07% ( 1249/1300 )
Branches     : 89.95% ( 896/996 )
Functions    : 98.63% ( 288/292 )
Lines        : 97.08% ( 1131/1165 )
[meta] build 退出码 0，用时 1577ms
[meta] dist sha256 3e2d74a3d23840d98f709646769d79957192ed59b1e91842807ba56d34f056d9
Test Files  12 passed (12)
Tests  90 passed (90)

node --input-type=module (exit 0, PORT=47814, NODE_ENV=production, HOWL_FAKE_AI=1, seed=90210)
dist/server/index.js: health 200, 9 seats, 9 cross-session 404, 9 truth 403, 9 pending=shoot unchanged, 3 private chats, 6 redacted rejections, all refresh and timers OK

pnpm test:e2e (exit 0)
Running 145 tests using 2 workers, shuffle seed 42
145 passed (2.5m)
```

基本检查共 2,066 项。引擎行及分支过 TEST-2，清空后生产构建、产物扫描、服务健康与开发代理均随 meta 通过。九席各自开局，跨会话、显式查询、/truth、/timer、私聊或过麦的 POST 与刷新均核实。Chrome 覆盖桌面和手机（含 1366、360 整局）、遗言、手账、语音合成替身和回退。运行有 UNDICI-EHPA 实验性提示及 NO_COLOR 被 FORCE_COLOR 覆盖的提示。其他浏览器按 CR-031 未实测，未调用付费模型。未改首屏或批量自对局流程，性能专项和 selfplay 不适用。产品类型据 PRD 为游戏与浏览器应用，核查规则、接口、视野、交互与兼容。商店认证、手柄、逐帧预算、账号、离线同步、SEO 和存档迁移按 RULES §1 不适用。

按 SUBAGENT-REVIEW §3 双副本规则，F 全量通过且无变异。P 单处改动均先备份并断言目标唯一、写入后字节命中、测试退出 1，再用原始字节恢复并逐一校验。下表列 SHA-256 前 12 位，恢复值均与左列相同。P 恢复后 293 + 56 全过，独立内存复现实验未改受控文件。三处复查同版同字节，省去第二次全量。分别核对实际路径、HEAD、登记、清洁状态及含忽略项清单（F 53,580，P 51,955，仅本轮依赖、缓存、脚本局日志及 F 覆盖率、构建和浏览器结果）。正常 `git worktree remove` 各退出 0，解除登记后各只余 node_modules。未跟随联接枚举，均为 354 个目录、675 个树内联接、0 文件。整树移入回收站并各核实原路径一项，目录与 Git 登记均已消失。写报告前原件与索引仍干净。

### C-445 正反复核与其他变异

在 P 用 `node --import tsx --input-type=module`，GameRegistry、buildApp、scripted，种子 20261117，2/3/8 各准备并投刀，1 查 2，4 毒指定席或不用药。全员不上警或指定一席独自竞选发言后留警。逐次 submit 核实无拒绝与 replay 等价，按本人会话读主视图、/truth、刷新。主视图顶层许可与 HTTP 状态一致。各路径都未使用真实模型，脚本退出 0。

| 本人及触发 | 交接实测，编号为该路径实际事件序号 |
|---|---|
| 5 被刀，毒 7 | #35 遗言 403，#36 已跳过、等 7、pending 为空仍 403，#38 开枪 403，带走 2 后 #41 公开发言阶段 200 |
| 6 持徽被刀，毒 7 | #39、#40 等遗言及 #42 移交前均 403，交给 1 后 #44 定序 200 |
| 6 持徽单死 | #37 遗言、#39 移徽 403，交给 1 后 #41 定序 200 |
| 5 兼警长被刀，毒 7 | #39、#40、#42、#45 依次为遗言、等 7、开枪、等移徽，均 403。#47 定序 200 |
| 正常对照 | 5 被毒无枪，#36 说完即 200。普通 6 单死 #35 说完即 200。单死猎人 #35 待枪 403、#38 交枪 200 |

实跑 truth-guard:85–163 另验撕徽、开枪即终局、猎人带走警长、别人仍有决定，truth-gate:75–206 验旧响应、刷新、取消、权限撤回、403、断网和迟到响应。公开视图内不多出许可。新字段只在会话主响应顶层，主动请求仍经独立授权。第四轮 C-155 的普通夜间死亡已修正，D5 证明原路径有回归测试。下节另列此前没有覆盖的首夜转场与狼票日期。

| 探针 | 单处回退及摘要 | 预期断言实际失败数 / 运行数 |
|---|---|---|
| D1 | truth.ts 撤下多人遗言期间后续开枪检查，b6ee1068368f → 3538b4233dcc | truth-guard 1/10，5 已说等 7，预期 403 实得 200 |
| D2 | truth.ts 撤下持徽保护，b6ee1068368f → a94a2f75cb01 | truth-guard + sheriff-integration 6/20，持徽者在交徽前提前获准，旧移徽断言确实改为拒绝 |
| D3 | use-truth-view.ts 有许可字段即放行，81a129210283 → f21ed6ba648d | truth-gate 5/10，未轮到遗言、等枪或等徽时出现按钮 |
| D4 | 同文件撤下过期响应检查，81a129210283 → 50af073affdf | truth-gate 1/10，重新许可后前次迟到响应打开抽屉 |
| D5 | truth.ts 死亡天数仅取最近 DAY_STARTED，b6ee1068368f → 803693c221f6 | truth 1/11，C-155 首个夜间样本退为第 0 天 |
| D6 | EventPanel.tsx 抹去此前发言锚点，09a85ec0cacc → c7d72cb971ca | event-panel 2/17，原应锚定 2 却为空，跳过遗言的锚点也错 |
| D7 | Notepad.tsx 去掉本地写入，40b8a24190d9 → b0440a37eb64 | spectator 1/16，记事板本地内容返回 null |

### 两项阻塞与最短重现

在 P 延续上述 5 号单死路径。5 跳过遗言，开枪带走 2，3 当天自曝。8 准备并投 7，1 查 8，4 不用药。用同一会话读取主视图和 /truth，将前者的 view 交给 buildPanelEntries，后者交给 TruthViewPanel 做 React 静态渲染。脚本退出 0，以下为观察到的行为失败。两处均为原有实现，未由本次改动引入。

```text
phase DAY_SPEECH day 2
#30 DAY_STARTED [5]    #36 HUNTER_SHOOT 5 → 2
#39 SELF_EXPOSE 3      #40 PLAYER_DIED 3 self-expose
#53 DAY_STARTED [7]    dead [2, 3, 5, 7]
panel 死亡条目 #30 5 号出局，#53 7 号出局
狼队票型第 1 夜：2→5、3→5、8→5第 1 夜：8→7
出局5 号（第 1 夜，被狼刀）2 号（第 2 天，被枪杀）3 号（第 2 天，自曝出局）7 号（第 2 夜，被狼刀）
```

**C-446 · 已公开死亡在面板中缺席，阻塞 AC-1、FR-22、F25。** 5 号开枪时已公布首夜死讯。引擎 `src/engine/phases/night.ts:564–580` 公开 HUNTER_SHOOT，后续 PLAYER_DIED 在该阶段仅服务端可见。投影 `src/server/project/index.ts:104–109,151–168` 能读出 2 的死亡。3 自曝另有一条公开 PLAYER_DIED。`src/client/components/EventPanel.tsx:40–81` 仅读 DAY_STARTED 名单和死因为 lynch、shoot 的公开 PLAYER_DIED，因此面板失去两条已知事实。瞬时结果弹窗或席位灰显不能补回可查记录。event-panel:252 的枪杀样本直接给了公开 PLAYER_DIED，未覆盖实际首夜路径。

- 首夜 5 放弃开枪时，3 自曝仍缺，不能创建虚假的枪杀。首夜改刀 6 后，3 普通自曝或竞选中自曝仍缺。第二夜刀 5、毒 7、5 带走 9 直接终局，公开的开枪目标 9 也缺。不得为补面板公开仅服务端掌握的 5、7 死因。
- 正常对照为首刀 6。白天放逐 5 再带 2 时，#55 放逐、#61 枪杀各一次。白天全弃权，第二夜刀 5 带 2，#74 天亮合报 2、5 各一次，不开枪只有 #73 的 5。不得把同一人同时记为枪杀和天亮出局。
- 建议按已公开的事件及席位归并，以公开死亡或天亮公告为准。若只有已公开的实际开枪目标或自曝，补齐相应原序号与当时日期。保留不可提前公布和无目标的分支，测试同时核对顺序、个数、日期及定位。

**C-447 · 真相日次错位，阻塞 UI-8 与 AC-9 结果准确性。** `src/server/view/truth.ts:157–176` 见任意 NIGHT_ 前缀即认为进入下一夜，首日公布后的 NIGHT_HUNTER_SHOOT 并未换日。故无论开枪还是放弃，之后同日自曝都被记为第 2 天。首刀 6 没有开枪阶段时相同自曝正确记第 1 天。:206–223 的狼票仅用上次天亮日次，第 2 夜标第 1 夜。实际渲染见 `TruthViewPanel.tsx:70–96`。

- 第二夜三狼分别投 1、4、7，再全投 7，第三夜投 5。四轮实得 `[1,1,1,2]`，应为 `[1,2,2,3]`。次夜正常合报和白天放逐开枪的死亡日次正确。truth:262–285 只覆盖一般换夜，:373 起检查票型存在，未约束多夜与重投日次。
- 建议按 `src/engine/apply.ts:240–275,615–617` 的真实换日规则统一统计，开局为首夜，只在实际开启新夜时递增，以 DAY_STARTED 校准。首日枪权、同夜重投不换日。:185–200 的补位日期也有同样判断，应一并补对照。该补位分支仅静态核对，未将其列为另一个实测失败。

### 逐条验收

下表基于本轮实跑，名称省略 tests/client 或 tests/server 和扩展名。

| AC | 判定与退化时失败的断言 |
|---|---|
| 1 | **失败**。event-panel:119、252、276、325 核对类型、放逐、公开枪杀、多人死亡不重复，真实缺项见 C-446 |
| 2 | 通过。event-panel:119 排除角色和普通发言，死亡摘要无刀毒细节，真实第二夜只合报席位 |
| 3 | 已有条目通过。event-panel:18、54、154、179、198 对照历史日期、无依据旧片段和序号。缺项见 AC-1 |
| 4 | 已有条目通过。event-panel:205、243、293、348 查最近发言、无锚禁用，spectator:95 查 data-seq 高亮与滚动。D6 |
| 5 | 通过。spectator:156、247 下游发言及公开面板仍在。面板内容完整性见 AC-1 |
| 6 | 通过。spectator:33、382 检查出局提示、无普通发言投票，truth-gate 和 shoot 保留本人未交决定 |
| 7 | 通过。spectator:247 终局可看，truth-guard 真实开枪终局，Chrome 整局从入座到谢幕 |
| 8 | 通过。spectator:20、45 默认无真相内容，truth-gate 验刷新、重新许可不会自动开启 |
| 9 | **部分失败**。truth:138、172、222、242 断言九席与刀验药枪、死狼不再行动，spectator:283 验渲染动作和票型。C-447 复现日期误报 |
| 10 | 通过。spectator:45 关闭后身份和标题都消失。truth-gate:146–206 失权或取消后旧响应无效。D4 |
| 11 | 通过。truth:203 比对读回事件流前后 JSON，spectator:45 验 0 提交、0 草稿、一次只读请求 |
| 12 | 通过。truth:113、spectator:20、truth-guard 与 truth-gate，存活无入口且 403，遗言、等枪、移徽及刷新见 D1–D4 |
| 13 | 通过。spectator:69、190 本地写入不提交，notepad-isolation:18、41 核对投影无笔记、服务端无笔记字段 |
| 14 | 通过。spectator:190 写字后实际发言提交分离，notepad-isolation:18 的 buildUserMessage 无标记文本 |
| 15 | 通过。spectator:69 核对按 gameId 的 localStorage 及卸载重挂内容，D7 |

### 五维、风险及建议

| 维度 | 判定 | 发现及建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-1 与 AC-9 的实际组合见 C-446、C-447。按本轮原始事件路径补回归 |
| 规则 | FAIL | UI-8 日期违反已复现。RUL-1/11/18/19 的胜负、枪权与警徽守卫未见新增未决规则。沿用 C-69 的非阻塞建议，将 api.ts:33–39、110–121 的主视图许可纳入 API-1 共享响应校验 |
| 安全 | PASS | games.ts:225–242 仍用独立服务端授权并解析 TruthViewSchema。D1–D4 双向通过。修面板时不得展示夜间隐藏死因 |
| 性能 | PASS | use-truth-view.ts:41–62 只在允许且主动打开时请求，403 不随轮询重复请求，未做负载测试 |
| 可维护性 | NEEDS WORK | 真相多处独立算日次，建议复用同一演进逻辑。C-152 仍有测试位置漂移，计划写 notepad.test.tsx，实际为 spectator 和 notepad-isolation。C-144 的稳定顺序依赖单调 seq，保留同一公告多人出局的对照 |

除 C-446、C-447 外无其他确认阻塞。建议补一个从真实事件流进入公开面板、再进入真相抽屉的跨日集成测试，避免只用人工组装的公开枪杀和单夜票型。

## Round 6 -- 2026-12-26

**Changes requested，风险 Medium。** 按上轮第 5 轮的真实路径验证并分别撤回修复，原 C-446、C-447 均关闭。扩大检查发现代发遗言与竞选发言在观战入口仍会被当作玩家所说，另有遗言对应的补位被记到次日。新增阻塞 C-471、C-472。未发现借此次改动绕过真相许可的路径。

### 原阻塞项双向验证

用原报告同一组合，P 临时在 `tests/server/truth.test.ts` 追加两例，按下文命令加 `-t '^RC-'`。`204cf458645d → efb2c019bb61 → 204cf458645d`。真实引擎、内存 GameRegistry、种子 20261117、屠边，玩家 5 号猎人。2、3、8 准备后均刀 5，1 验 2，4 不用药，无人上警，5 跳过遗言。此刻同会话 GET 真相返回 403。5 开枪带走 2，3 自曝，8 单狼准备后刀 7，1 验 8，4 不用药。取 `GET /api/games/:id` 的 view 给 `buildPanelEntries`，取 `/truth` 给 `TruthViewPanel` React 静态渲染。

**RC-013 通过。** 第 2 天 DAY_SPEECH，truthAvailable 为 true，读前后原事件字节一致。公开面板依序为 #30 首日“5 号出局”、#36 首日“2 号被开枪带走”、#40 首日“3 号自曝出局”、#53 次日“7 号出局”。这一路无人发言，四项的 anchor 都为 null。真相实际渲染为“狼队票型第 1 夜：2→5、3→5、8→5第 2 夜：8→7出局5 号（第 1 夜，被狼刀）2 号（第 1 天，被枪杀）3 号（第 1 天，自曝出局）7 号（第 2 夜，被狼刀）”。两个用例合跑退出 1，`1 failed | 1 passed | 14 skipped`，仅下文 RC-date 失败。

逐项临时用 `git show 439304a4586c05f057670dff6b5df69dabdbeb2d:<路径>` 旧字节替换一个实现文件，保留当前测试。表内只跑所列文件，前后各在 303 项定向中实跑面板 22、真相 14，全部通过。M3–M6 检查同轮 010 的来源、流式权限、语音和连续次数，见其第十五轮。

| 阻塞 | 注入、还原摘要 | 行为退化时的实际结果 |
|---|---|---|
| C-446 关闭，M1 | `src/client/components/EventPanel.tsx`，`1b6ebddc3898 → 09a85ec0cacc → 1b6ebddc3898` | event-panel 退出 1，`4 failed, 18 passed`。:523 期望 6 出局、3 自曝、9 被开枪带走，实际只见 6。:567、622、686 分别漏首日枪杀和自曝、放弃开枪后的自曝、未天亮即终局的开枪目标。白天放逐后带人及次夜天亮合报的对照保持通过 |
| C-447 关闭，M2 | `src/server/view/truth.ts`，`dff7c0ce2bb8 → b6ee1068368f → dff7c0ce2bb8` | truth 退出 1，`3 failed, 11 passed`。:553、624 首日开枪或不打后日期再次漂移，:690 三夜四轮狼票由 `[1,2,2,3]` 错为 `[1,1,1,2]`。正常夜晚死亡对照通过 |

### 新阻塞项

**C-471 · 代发遗言和竞选发言在面板或真相里变成玩家主动发言。** PRD FR-35、D68、RULES UI-5/8，涉及 AC-1、9。P 在 `tests/server/orchestrator-streaming.test.ts` 追加 RC-source 等合成用例（`53668fe0afa1 → 1c69ca47f2ea → 53668fe0afa1`，`9 failed, 2 passed`，退出 1，其他观察详见 010 第十五轮）。依次取六个 `phaseFixture`，`runGame` 运行一步，令决策失败。遗言 #33 已有 system 来源，发言区也保留 system，公开面板却写“1 号遗言：我先过。”，真相动作只写“遗言：我先过。”。竞选 #27、竞选 PK #42 在真相中均只写“竞选发言：我先过。”。下条 #60 同样可见问题。普通发言在该面板没有额外条目，不能据此判作署名通过。

`src/client/components/EventPanel.tsx:176–185` 直接拼接座号与遗言，`src/server/view/truth.ts:103–112` 把两类文本装进该席动作，`src/client/components/TruthViewPanel.tsx:50–55` 原样列出。后续另一处笼统的补位说明无法证明具体是哪一条。建议按可信源与原序号逐条给出系统标识，旧局无凭据标存疑。补“同一席同一句，真话和系统短句各一次”及旧记录对照，仍可定位本人原话，且不把系统短句描述成角色播报。

**C-472 · 放逐后的代发遗言算到下一天。** AC-9 相邻真相记录、UI-8、D68。RC-date 从上述首夜同局重开，5 号放弃开枪，白天全过，放逐时一致投 6。DAY_LAST_WORDS 轮到 6 时令 `runGame` 的一次决定返回 `{action:undefined,degraded:true}`。账本决策 #59 明确是首日。实际次序为 `#60 LAST_WORDS → #61 NIGHT_STARTED → #62 PHASE_CHANGED → #63 DEGRADED(speechSeq=60)`。面板 #60 正确为首日，真相 HTTP 200 却返回 `degraded:[{seat:6,day:2}]`，断言期望 1 实得 2。公告在次夜才追加可以成立，但“系统补位”指向的是首日遗言。与旧 C-447 的首日射击相位误换日、重投错夜不同。

`src/server/view/truth.ts:168–185` 给补位直接使用公告日次，`src/client/components/TruthViewPanel.tsx:102–109` 固定显示第 N 天。建议分开保留公告时间和实际默认动作的时间，从已核实关联的原事件取昼夜与阶段，不靠相邻、文案或当前日推断。另测普通换夜、无短句、旧记录缺证和拒绝重选，保留已有狼票与射击对照。

### 复核范围

核对 RFCS §2、§3，013 为 Implemented，直接前置 011 已 Reviewed。按 §8.11 的 Files changed 逐项比对 `7f32a87`。从 Round 5 待审 `439304a4586c05f057670dff6b5df69dabdbeb2d` 到本轮共 89 个文件。除面板、真相数据和渲染，006、010 也改动了决策、事件、投影输入与流式展示。因此保留窄复核的 C-446、C-447 原路径和双向验证，并扩大到共用的事件写入、授权、晚到的代发记录与原话归属。未改引擎、`project/index.ts`、`routes/games.ts`、`use-truth-view.ts` 的权限实现，按 C-445、PRD D35 和 §9 继续检查本人未交完的决定。§8.2 D-1 至 D-4 沿用，D-5 早期相位方案已由后续的公开放逐事件校准。按 022/024 扩展保留警长和遗言，§10 依 033 使用真相浮层。

### 逐项验收

缩写取 `tests/client`、`tests/server` 内同名测试。每项列出本轮实跑中退化会打红的具体条件。D68、UI-8 同时约束扩展条目的署名与事件时间。

| AC | 结论和证据 |
|---|---|
| 1 | 原漏项通过，扩展遗言署名失败，见 C-471。 `event-panel:263–321,511–810` 按公开序号核对天亮合报、放逐、开枪、自曝、票型和人数，不漏不重。M1 |
| 2 | 通过。面板 `:130,530,671` 排除角色、刀毒细节与未公开死者，未开枪无目标 |
| 3 | 通过。面板 `:29,65,165,190,511,671` 固定原序号和昼夜，残片未知，普通自曝次夜终局仍归次夜。真相日期另见 AC-9 |
| 4 | 通过。面板 `:215–262,304,530–608` 对照最近原话、首条回退与无锚点禁用，`spectator:95` 点后检查 data-seq、高亮和滚动 |
| 5 | 通过。`spectator:156,247` 验后续发言、公开面板和终局仍可读。署名问题另列 |
| 6 | 通过。`spectator:33` 验出局提示且没有普通发言和投票框，`truth-gate:75` 保留未履行遗言 |
| 7 | 通过。`spectator:247` 核对 FINISHED，`truth-guard:107` 从开枪直达终局，Chrome 验整局 |
| 8 | 通过。`spectator:20,45` 默认没有角色真相，`truth-gate:146` 撤回后重获许可不自动开 |
| 9 | 角色、夜间动作及原日期问题通过，扩展的动作归属、补位日次失败，见 C-471/C-472。 `truth:146,179–302,503–末尾` 核对九席、刀验药枪、死狼、首日枪后自曝、三夜重投，`spectator:283` 验动作、票型与出局渲染。M2 |
| 10 | 通过。`spectator:45` 关闭后隐藏身份，`truth-gate:146–末尾` 拒绝、失权、取消及旧响应不能重开 |
| 11 | 通过。`truth:210–228` 读前后事件深相等，`spectator:45` 只读无提交，无草稿，另有原路径 HTTP 复验 |
| 12 | 通过。`truth:121` 活人 403，`spectator:20` 无入口，`truth-guard:82–末尾`、`truth-gate:74–末尾` 核对遗言、开枪、兼警长、交徽或撕徽前后的双向授权 |
| 13 | 通过。`spectator:69,190` 本机写入无提交，`notepad-isolation:18,41` 搜投影及服务端存储，无笔记字段及标志文本 |
| 14 | 通过。`spectator:190` 发言提交体与笔记分离，`notepad-isolation:18` 断言模型实际输入不含标志文本 |
| 15 | 通过。`spectator:69` 以 gameId 为键，卸载再挂载后笔记保留 |

### 待审输入和实跑

全新上下文，未参与实现。Windows 原仓库 `C:\Users\10713\OneDrive\Desktop\antigravity-project\howl`， `codex/five-role-playtest-plan`，待审 `6a946ca208e9f3e9d21e4ab6e4435e801da727e7`。开工时 `git status --short --untracked-files=all` 空，无补丁。以下均为本轮亲自实跑，与同一版本的 010 Round 15 依 WORKFLOW §6 共用。PRD 定义为游戏与网页，检查真实引擎、投影、服务、桌面和移动视口。原生应用、持续渲染帧率、数据库查询和多用户压测不适用于本轮回合制单局改动。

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

**收尾。** 原件、V、P 的版本、索引、受控文件字节、工具与锁文件摘要再核一致。另有同轮 010 对照树 B（临时根追加 b，`7f32a870a8f91ae33babe5a03300ce21523a9e79`，866 文件，受控摘要 `e56922f27afdaed1`），也已校验还原。三树 `git status --porcelain --untracked-files=all` 都空。加 `--ignored -z` 核对产物清单后，V、P、B 清单摘要依次为 `1bfe5270113efd57`、`3d930adcbfac63a3`、`02fee8a78e9dd8f7`。除依赖外，V、P 各有覆盖率文件 1、dist 108、测试输出 81。V 另有本次十局诊断文件，逐一以脚本局 ID 核对，无额外文件。三次 `git worktree remove` 均为 0。Git 解除登记后，每树只剩 node_modules 下 354 个目录、675 个指向本树的目录联接、0 文件。逐树不跟随链接复查，连同已核对的临时根移入回收站，核实原位置、登记撤下与原仓库干净状态。

### 五维判断和未验证项

| 维度 | 判断 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-446、C-447 两向通过。C-471、C-472 表明把实际遗言和后补公告拆在不同阶段后，面板与真相仍无法正确说明该轮发生了什么。按真实事件链回归 |
| 规则 | FAIL | D68、UI-5/8 见两项新阻塞。未见绕过 ARCH-1、ARCH-11 或新增对 §6 未决动作的默认裁决。保留可见死亡合并和不能确定时的未知值 |
| 安全 | PASS（已核范围） | SEC-5/6、FR-9、D35 的守卫和笔记隔离有正反断言，公开行不带未公布夜死细节。合成请求与产物扫描未见密钥、模型原响应或新 HTML 注入入口。修补署名时仍须保留原授权边界 |
| 性能 | PASS（本范围） | 首屏与 Chrome 检查通过。真相按需显式读取，事件归档不逐席发请求。建议用本次遍历中按序号保存的日期核对补位，避免逐条回扫 |
| 可维护性 | NEEDS WORK | C-472 说明共用换日逻辑仍需同时保留原动作与公告时间。建议把上轮真实事件到 HTTP、面板与真相的跨日组合固化。C-152 的计划文件名与实际测试位置仍有出入，面板、真相测试文件已超过 STYLE-6 的 400 行，可按场景拆分 |

C-471、C-472 的附加组合实跑到投影、组件数据和 HTTP，其中 RC-013 还做了 React 静态渲染。未在实体手机手动重放这两组，现有桌面与手机视口用例实跑见上。无付费模型、真实配音与网络环境延迟结论。013 无须承接 010 的 NFR-1 手工取样。权威与范围见 RFCS §8.215，FEATURES 当前无状态列。

## Round 7 -- 2026-12-27

**Changes requested · High。** 第六轮 C-471、C-472 原复现均已通过并有反向证据。最后一票由系统弃权并直接入夜时，真相视图把首日补位记为第二天，新增阻塞 C-478。

### 范围与判据

013 的直接前置 011 已 Reviewed，与索引 §2、§3 及抬头一致。按原报告第六轮 C-471、C-472 对照 §8.12 和整批差异，将人工检查扩至语音合成、补位资料、转夜、投票和其他同类记录。按 PRD D35、D68、FR-9/24/29/35，F25/27/28/29，SEC-5/6、UI-5/8 与 §8.203、§8.215。原三类事件按 022、024 保留公开警长及遗言扩展，033 使用真相抽屉，真相入口以本人是否尚有遗言、枪或警徽决定为准。

### 双向复核与新阻塞

**C-471 关闭。** 在 `tests/server/orchestrator-streaming.test.ts` 的 phaseFixture 六个相位各令首席失败。B 组原文件 53668fe0afa1 → 78e472e306f8，7 绿，退出 0。#33 面板为“系统代发（1 号遗言轮次）：我先过。”，该条和竞选 #27、竞选 PK #42 均出现在真相 speechRecords，来源 system。#60 放逐遗言见下。普通发言和归票通过来源与复盘记录核对，没有要求真相面板新增动作。S:405–475 渲染中保留真实同文，独立展示系统和存疑，旧快照缺字段不显示虚构内容。M10 单独恢复本人遗言署名，E:904、965 两项红。M11、12 单独让竞选、遗言混入本人动作，T:1003、799 等分别 1、4 项红。M17 真相代发署本人，S:463 失败。相邻语音 M14 绕过系统检查，voice-pack-route:461、521 两项从 400 变 200。各次退出 1、逐次还原，前后均通过。

**C-472 关闭原路径。** 在 `tests/server/truth.test.ts` 用 `createRealEngineTable(5)`，种子 20261117，2、3、8 号准备并刀 5，1 验 2，4 不用药，无人上警。5 号跳过遗言、放弃开枪。白天全过，所有人投 6，6 号遗言由 `runGame` 推进一步返回 `{action:undefined,degraded:true}`。#60 LAST_WORDS、#61 NIGHT_STARTED、#62 PHASE_CHANGED、#63 DEGRADED。授权会话 GET 真相 HTTP 200，`degraded=[{seat:6,day:1}]`，speechRecords #60 也为第 1 天 system，面板、账本及复盘同日。M13 只把 `src/server/view/truth.ts:218` 的 originDay 换回公告日，T:794 等 3/19 红，首日变次日、次日变第三日，退出 1，恢复后绿。

**C-478 阻塞 · 最后一张默认弃权票的补位日期仍会落在次夜。** UI-8 规定日期取动作发生时刻，影响 AC-9 的相邻系统记录。沿用上例，只把白天放逐改为前七席全弃权，留最后一名 9 号给 `runGame` 一次失败。此时版本 53。实际事件为 #54 VOTE_CAST、#55 VOTE_REVEALED、#56 NIGHT_STARTED、#57 PHASE_CHANGED、#58 DEGRADED。以出局的 5 号同一会话读取 `/api/games/:id/truth`，HTTP 200，`truth=[{"seat":9,"day":2}]`，同条账本与复盘均 day 1。面板八人均弃权。C 组合成代码注入到 T（fa855b1bc51d → 92f7a31ab713 → fa855b1bc51d），实跑 `1 failed | 1 passed`，退出 1。RC-date-vote 报 `expected 2 to deeply equal 1`。

`src/server/view/truth.ts:215–220` 仅有 speechSeq 才取原日期，非发言沿用公告时的 day，`src/client/components/TruthViewPanel.tsx:119–128` 直接显示给玩家。建议按经核实的原动作关联取日次，保留公告自身序号，缺证时不要推断。补末票直接入夜与不转夜、重投、同席跨日、旧记录对照。不能仅将全部日期减 1。

### 逐条验收

以下用 E、T、S 分别指 `tests/client/event-panel.test.tsx`、`tests/server/truth.test.ts`、`tests/client/spectator.test.tsx`。

| AC | 结论与行为退化时会触发的断言 |
|---|---|
| 1 | 通过。E:263、511–816 核对天亮、票型、放逐、开枪和自曝事件按原序号显示且不重。E:892、945 约束遗言署名，M10 |
| 2 | 通过。E:130、530、671 核对角色、刀毒和未公开夜死均不进面板 |
| 3 | 通过。E:29、65、165、190、209、892 检查原序号、发生时的日期、残片未知、次夜不重计和遗言转夜 |
| 4 | 通过。E:216、254、304、359 断言最近可见发言和空锚点禁用，S:97 实点后检查原 data-seq 高亮及滚动 |
| 5 | 通过。S:158、249 检查出局后后续发言与公开记录仍在 |
| 6 | 通过。S:35、382 检查出局提示、没有普通发言输入与投票。truth-gate 保留未交遗言 |
| 7 | 通过。S:249 核对 FINISHED，truth-guard 覆盖开枪直达终局，Chrome 全局流程和脚本终局另证 |
| 8 | 通过。E:233、240、S:47 断言默认关闭，truth-gate 检查重新获权不会自动开启 |
| 9 | 身份及夜间动作通过，相邻补位日期失败，C-478。T:147–298、510、600、644 核实九席标签、刀验药枪、出局时间与重投夜次，T:769、834、882、951 及 S:405 区分本人动作、系统记录与存疑。M11–13、17 |
| 10 | 通过。S:47 关闭后区域消失，truth-gate 的失权、拒绝、取消和过期响应均不能重开 |
| 11 | 通过。T:212 与 T:769 前后事件深相等，S:47 切换没有提交 |
| 12 | 通过。T:122、S:22 验存活无入口和 403。truth-guard、truth-gate 对照双遗言等枪、猎人兼警长、移徽和撕徽前后授权 |
| 13 | 通过。S:71、192 本局本地存储不提交，server/notepad-isolation:18、41 核对投影及服务端无笔记 |
| 14 | 通过。S:192 发言请求不含笔记，server/notepad-isolation:18 断言生成的提示中无笔记标记 |
| 15 | 通过。S:71 卸载再挂载后恢复，journal 对照不同局键和入口同步 |

测试策略 §013 仍写 `notepad.test.tsx`。实际覆盖在 S、journal、notepad-isolation。建议更新索引并保留按局隔离、提交体和实际提示三类断言。

### 同版独立验证

待审 `2edcbae15c4509e7759a62b66d99c86fd120d201`。独立评审上下文在 `codex/five-role-playtest-plan` 核过全部 55 个文件差异，原库普通状态和暂存区干净。原库路径、三个独占树路径、文件与索引摘要、环境、完整命令及原始输出、逐项注入与字节恢复见本轮共用的 [010 Round 16](REVIEW-RFC-010.md#round-16----2026-12-27)。这里引用的是同一次针对三个 RFC 的实跑。

A 先跑 `pnpm exec vitest run` 指定 16 文件，261 通过。初次 `pnpm verify` 因离线导入的 Python 和 FFmpeg 路径问题退出 1，工程 7 红。为当前进程指定本机工具后，`HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42 --out=<根>\self` 为 10 成 0 败。完整重跑 `pnpm verify` 退出 0，客户端 664、单元 1734、工程 90、Chrome 首屏 3、E2E 145 全过，类型、静态、格式、构建均 0。引擎含子目录覆盖行 97.08%、分支 89.95%。`node scripts/verify-skills.mjs` 和 `node scripts/trace-check.mjs .` 均 0，后者 15 个警告。

P 以 `node node_modules/vitest/vitest.mjs run <单个测试文件>` 无名称过滤做每项反向验证。15 文件定向组在变异前、变异后和额外测试恢复后均为 `230 passed (230)`，退出 0。额外行为用例单文件 `-t '^RC-'`，逐处原字节复原。符合 SUBAGENT-REVIEW §3 双副本条件，未重复第二次全量。收尾前原库、A、P 的 877 文件与索引摘要一致，无补丁或额外输入。三个副本均已按约定收回。按 game + web app 审查。主机、商店、手柄、实时帧率、账号、离线同步与多人权限 N/A。未测实体手机、其他浏览器、真实模型和云端听感。

### 五维结论与建议

| 维度 | 判定 | 证据与建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | AC-1 与 9 的原署名修复已证。C-478 要求补齐相邻非发言记录的日期 |
| 规则 | FAIL | UI-8，`truth.ts:215–220` 错用公告日期。遵循 RFCS §8.216 的现行公开范围和日期依据 |
| 安全 | PASS | 本项新增真相字段随原授权，T:122 与 truth-guard 核对拒绝和身份授权，M14 核对语音。保留既有审计，另见 010 旧公开原因 C-477 |
| 性能 | PASS | 已测 Chrome 门禁通过。真相逐事件建表查发言序号，无需为每席请求。扩展日期时宜同次建索引，避免逐行再扫全局 |
| 可维护性 | NEEDS WORK | 日期处理在 truth 与 replay/fallback.ts:216–235 分叉。建议共用可测的原动作查找并拆分过长测试，更新 §013 测试路径 |

本轮没有新增产品裁决。新增最后弃权票的复现在授权 HTTP、生产投影和回放层完成，面板展示模板另由 S:405–475 核实。未以该局在手机上实际点击真相开关。

## Round 8 -- 2026-12-27

**Changes requested · High。** C-478 的普通弃权和重投末票均已双向复核。相邻的三种跨夜补位仍记错日期，阻塞 C-479。真相授权边界保持原判定。

### 范围和证据

全新上下文，未参与实现。`codex/five-role-playtest-plan`，待审 `7c51e12649247993640321a21dd11d986e497044`，直接前置 011 已 Reviewed。对照上轮 `2edcbae`、流程同步 `799a09e`、报告 `4a1be66` 及 §8.13 的六个文件，扩到真实结算、公告、普通视图、回放和权限。按 D35、FR-9/24/29/35、F25/27/28/29、SEC-5/6、UI-8 与 RFCS §8.203、8.215、8.216。沿用既有扩展的公开警长与遗言、本人仍有决定时锁真相、033 抽屉展示。

D 级窄复核，game + web app。本人同版亲跑的命令、输出、环境、适用性和收尾见 [010 第十七轮共用实跑](REVIEW-RFC-010.md#本轮直接实跑与共享依据)，上轮反向与恢复见该轮 [探针表 M12–14](REVIEW-RFC-010.md#反向探针)。C 级同版引用无。验证到 HTTP、真实结算、组件数据与回放。另跑全量 Chrome，未在实体手机或其他浏览器重放新增三组，无付费模型、配音或真实网络延迟结论。

### C-478 原路径关闭，C-479 相邻日期阻塞

以 `tests/server/truth-guard.test.ts` 为 T。P 中临时追加 R17-date，种子 20261117，2、3、8 准备并投同一刀口，1 验 2，4 不用药。除特别说明外无人参选，真人死亡后过麦。到目标步骤时 `runGame` 只走一步，脚本决定 `{action:undefined,degraded:true}`，读取同会话 GET 普通局面与真相，核对账本、`buildTimeline` 和 `fallbackNotices(view,buildEventTimes(view),null)`。T 的输入摘要 29cfdeb7d0c5，带局内说明的临时版 c044aea5f826 为 2 failed / 2 passed，首夜分支 2f7b6061a4f4 为 1 failed，各退出 1 并已恢复。

| 路径 | 账本和引擎 | 实际对照 |
|---|---|---|
| C-478 原复现通过 | 刀 5，玩家 5 放弃开枪，白天过麦，前七票弃权。版本 53，9 号 #54 VOTE_CAST、#55 揭票、#56–57 入夜、#58 DEGRADED | 账本、真相 200 及复盘均为第 1 天，普通观战没有该私票通知。T:171–349 另验 6 号出局、7 号存活、异会话及重投再平票。M12 回退原日次查找打红 T:306 三项，M13 去掉路由账本打红 T:343 两项。M14 去掉局号复核，T:296 三项不再拒绝异局证据。恢复后通过 |
| 遗言对照通过 | 同上改为放逐 6，#60 LAST_WORDS、#61–62 入夜、#63 DEGRADED | 真相、局内说明和复盘均为首日，代发独立署名 |
| C-479a 放逐猎人 | 玩家 6 被刀，白天放逐 5，5 过麦。#60 HUNTER_SHOOT 默认不开枪、#61–62 入夜、#63 DEGRADED | 账本及复盘第 1 天，真相 200 的 5 号 day=2，局内说明“第 2 夜 · 猎人开枪” |
| C-479b 警长自曝 | 玩家 6 被刀，2 独自上警发言、不退水，当选后选首个合法定序并自曝。#45 BADGE_DESTROYED、#46–47 入夜、#48 DEGRADED | 账本及复盘第 1 天，真相 200 的 2 号 day=2，局内说明“第 2 夜 · 警徽移交” |
| C-479c 竞选自曝后首夜枪权 | 玩家 2，刀 5，2 在报名时自曝，5 过麦。内部阶段 NIGHT_HUNTER_SHOOT，#27 HUNTER_SHOOT、#28–29 入夜、#30 DEGRADED | 账本第 1 天，真相 200 和复盘均为第 2 天。普通视图无该私密故障，保留此边界 |

C-479 违反 UI-8 对发生日期的要求，涉及 AC-9 相邻记录。T 临时版 :390、397，首夜分支 :380–381。`src/server/replay/action-moment.ts:45–65` 只识别放逐与重投，`src/server/view/truth.ts:222–229` 对其余非发言用公告日期。`src/client/degradation.ts:72–76` 也只为发言回指原序号。`src/server/replay/fallback.ts:223–235` 未覆盖内部枪权名和归一后的原阶段不同且已跨夜的组合。建议用核实过的同局原动作事件、席位、阶段和生效证据为补位定日。补上以上三种跨夜和正常不跨夜对照，保留缺证、重复、错局保护。禁止把私密动作关联直接发给无权者。

### 逐条验收

E 为 `tests/client/event-panel.test.tsx`，S 为 `tests/client/spectator.test.tsx`，H 为 `tests/server/truth.test.ts`。

| AC | 本轮结论与断言 |
|---|---|
| 1 | 通过。E:263、511–816 按序核对天亮、票型、放逐、开枪与自曝，不重复。E:892、945 另验遗言署名 |
| 2 | 通过。E:130、530、671 排除角色、刀毒和未公布死亡 |
| 3 | 通过面板。E:29、65、165、190、209、892 核对序号、跨日、未知片段及遗言 |
| 4 | 通过。E:216、254、304、359 验最近可见发言与空锚点，S:97 验滚动和高亮 |
| 5 | 通过。S:158、249 出局后仍显示后续公开记录与发言 |
| 6 | 通过。S:35、382 排除普通发言和投票。truth-gate 保留待说遗言 |
| 7 | 通过。S:249 检查 FINISHED，T 另验开枪直接终局，脚本十局均终局 |
| 8 | 通过。E:233、240、S:47 验默认关闭，失权后不自动重开 |
| 9 | 原身份、行动通过。H:147–298、510、600、644 核对九席与刀验药枪、狼票重投，H:769–951、S:405 验代发独立署名。truth-modal:147 核对末票。相邻补位日次失败见 C-479 |
| 10 | 通过。S:47 关闭即隐藏，truth-gate 拒绝和过期响应不重开 |
| 11 | 通过。H:212、769、T:293–307 深比较前后事件，S:47 切换不提交 |
| 12 | 通过。S:22、H:122 与 T 核实存活 403、异局 404，待遗言、开枪、移徽期间都锁定 |
| 13 | 通过。S:71、192、server/notepad-isolation:18、41 验局内本地存储和投影隔离 |
| 14 | 通过。S:192 核对动作请求，notepad-isolation:18 验模型提示不含笔记 |
| 15 | 通过。S:71 重挂恢复，journal 另验跨局存储键 |

### 五维判断与建议

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | NEEDS WORK | AC-9 关联补位记录，C-479。补齐行动后立刻入夜的三类断言 |
| 规则 | FAIL | UI-8 要求按发生时刻归档。统一校验原事件，勿以当前阶段推断 |
| 安全 | PASS | 授权后才取账本，投票和首夜枪权未进入普通提示，保持 T 的 403/404 对照 |
| 性能 | PASS | action-moment:21–81 仅在有账本时顺序遍历，首屏通过。保留同局序号索引 |
| 可维护性 | NEEDS WORK | C-152 的 TEST-STRATEGY §013 笔记测试路径仍旧，建议改为 S、journal、notepad-isolation。C-144/153 的顺序与锚点回退沿用 E 的顺序输入，建议单列乱序夹具。C-155 普通夜死已有 H 和第五轮 D5 锁定 |

无新玩法取舍，建议同批修复局内提示、真相和回放。未对其他后继 RFC 作整体验收。

## Round 9 -- 2026-12-27

**Reviewed · Medium。** C-479 的两种枪权和撕徽均已按原动作日期显示，错席和重复引用均未提前改日。真相授权、普通观战与系统署名回归通过。未发现本 RFC 的新阻塞项。

### 范围与证据

全新独立上下文，前置 011 Reviewed。分支 `codex/five-role-playtest-plan`，待审 `e89d9d839151c8aae933c248d05c793b9f018f85`。从上轮 `7c51e12`、§8.14 六份文件及 010 §8.27 查到真实引擎、权限、原始事件、局内说明和回放。按 PRD D35、D68、FR-9/22/24/29、F25/27/28/29、SEC-5/6、UI-8 及 RFCS §8.203、8.215–217 复核。沿用已裁决的公开警长、遗言、本人还有待办时锁定真相与抽屉显示规则。

D 级窄复核，game + web app。本人亲跑的版本、环境、命令、退出码、输出和适用范围见 [010 第十八轮共用实跑](REVIEW-RFC-010.md#第十八轮共用实跑)，变异和恢复见 [反向探针 M1–5、20–21](REVIEW-RFC-010.md#第十八轮反向探针) 及该轮收尾。C 级同版引用无。包括两树专项各阶段 288 过、独立全量、Chrome 首屏 3、端到端 145 与离线十局。新增日期组合经真实 HTTP、投影与界面数据实测，未在实体手机或其他浏览器单独重演。无真实模型、云配音或网络时延结论。

### C-479 双向结果

T = tests/server/truth-guard.test.ts。T:382–474 与 R18F 在种子 20261117 的真实引擎跑到目标步骤，`runGame` 故障决定只走一步。`GET /truth` 均为 200，账本和真相都是第 1 天。核对普通 GET 的 `buildEventTimes → fallbackNotices`、回放和新一夜。

| 触发条件 | 原动作与补位序号 | 所测结果 |
|---|---|---|
| 玩家 6 被刀，放逐 5，过麦后默认不开枪 | #60、#63 | 真相 5 号，局内第 1 天，回放 DAY_HUNTER_SHOOT |
| 玩家 6 被刀，2 独自竞选当选，定序、自曝后默认撕徽 | #45、#48 | 真相 2 号，局内第 1 天，回放 DAY_BADGE_TRANSFER |
| 玩家 2 报名时自曝，5 首夜中刀后过麦，默认不开枪 | #27、#30 | 真相 5 号。内部 NIGHT_HUNTER_SHOOT 在回放归首日 DAY_HUNTER_SHOOT，普通局面无该补位和日期 |

三例后续 NIGHT_STARTED 均为第 2 夜。T:428、437、442、446、457–458 分别检查真相、重复、错席、回放和局内日期。M1 回退为只校正投票，三例真相全晚一天。M2 退回公告日期，两项公开说明晚一天。M3 去掉跨夜枪权修正，首夜回放变第 2 天。M4、5 分别让重复引用、错席证据误改日。M20 越权时 10 项应拒绝却返回 200。M21 把错引附在显式原话上。全部恢复后通过。C-478 的末票、重投、异会话及旧记录对照见 T:202–379 与 replay-chronology:177–250。

### 逐条验收

E = tests/client/event-panel.test.tsx，S = tests/client/spectator.test.tsx，H = tests/server/truth.test.ts。以下断言均在本版执行。

| AC | 结果与退化断言 |
|---|---|
| 1 | 通过。E:263、511–721、892 核实播报、票型、放逐、开枪与自曝的原序及去重 |
| 2 | 通过。E:130、530、671 剔除身份、刀毒与尚未公布的夜死 |
| 3 | 通过。E:29、65、140、165、530 核对序号、日夜及旧片段未知，T 的跨夜说明与真相另见上表 |
| 4 | 通过。E:216、254、304、359 检查发言锚点和无目标禁用，S:97 核对滚动与高亮 |
| 5 | 通过。S:158、249 在观战中保留发言和公开事件 |
| 6 | 通过。S:35、384 检查普通输入与投票缺席，truth-gate 仍保留本人遗言等决定 |
| 7 | 通过。S:249 校验 FINISHED，T:145 验枪杀直接终局，离线十局均终局 |
| 8 | 通过。E:233、240 与 S:47 验初始关闭，truth-gate 失权不自动重开 |
| 9 | 通过。H:147–298、510、600、644 核对九席、刀验药枪、重投和日期，H:769–951、S:405 核对系统独立署名，T:382–474、truth-modal:147 锁定末票与本轮跨夜 |
| 10 | 通过。S:47 关后隐藏，truth-gate 拦迟到响应和拒绝后的重开 |
| 11 | 通过。H:212、769 及 T:293–307 验原事件深相等，S:47 无动作请求 |
| 12 | 通过。S:22、H:122、T:79、202 验存活 403、跨会话 404、本人待遗言或枪徽期间锁定 |
| 13 | 通过。S:71、192 与 server/notepad-isolation:18、41 核对本地可见、投影隔离 |
| 14 | 通过。S:192 与 notepad-isolation:18 检查提交与模型输入均无笔记 |
| 15 | 通过。S:71 重挂恢复，journal 覆盖跨局存储键 |

### 五维结论与建议

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | PASS | T:382–474 对应 AC-9 相邻记录，真实路由三例均通过，保留错席对照 |
| 规则 | PASS | view/truth:162–228 和 replay/action-moment:50–130 按同局账本与实际动作定日，保持日历与原事件分开 |
| 安全 | PASS | routes/games:225–245 先验会话及本人待办，T:79、346–376 验拒绝，M20 验门闸 |
| 性能 | PASS | action-moment:58–122 按序索引并扫描账本，未增加轮询。保持授权后读取 |
| 可维护性 | NEEDS WORK | T 474 行，建议按 STYLE-6 分出跨夜夹具。C-152 的计划仍指旧 notepad 测试路径，实际见 S、journal 与 notepad-isolation。沿用 C-144、153 的额外乱序夹具建议 |

C-482 的狼聊故障未生成记录、C-483 的诊断标志、C-484 的流窗口及 C-485 的授权提示时间分别归 010、026。本轮核实的 013 面板、真相和观战只读已生成的行动与记录，未把其他模块未生成的补位视作已经显示。无新增玩法裁决。FEATURES 无状态列。
