# REVIEW-RFC-026 · RFC-026 Round 1 独立评审

- **评审日期**：2026-12-15
- **评审对象**：`5c7dda5`（父提交 `f6c1107`）相对父提交的实现；以 `changes/CHANGE-REQUEST-021.md`、`RFCs/RFC-026-round2-experience-fixes.md` 为准
- **评审方式**：全新上下文；只读仓库并实跑；未使用实现者的推理作为证据
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-15

### 1. 实跑门禁（STEP 0）

环境：macOS，`node v22.22.2`，`pnpm 10.33.0`，工作目录 `/Users/chenxin/Desktop/project/dsh-project/howl`，HEAD `5c7dda5`；开始及探针恢复后 `git status --porcelain` 均为空。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
> eslint .
（无诊断，exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!
（exit 0）

$ pnpm test
 Test Files  111 passed (111)
      Tests  1046 passed (1046)
（unit + client，exit 0）

 Test Files  7 passed (7)
      Tests  35 passed (35)
（meta，exit 0）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 155 modules transformed.
✓ built in 123ms
vite v8.3.8 building ssr environment for production...
✓ 77 modules transformed.
✓ built in 32ms
（exit 0）

$ pnpm test:e2e
  17 passed (4.1m)
（Chromium 15 + Firefox 2，exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=2 --seed=1
跑完 2 局：成 2 / 败 0；狼人胜率 50.0%；平均 120.5 条事件、0.1 秒
（exit 0；selfplay 不是本 RFC 的验收项，只作冒烟）
```

- 单元、客户端、meta 用例均通过；`tests/meta/coverage.test.ts` 的引擎覆盖率门禁也通过，当前总覆盖为行 1104/1151（95.91%）、分支 852/972（87.65%）。
- 本 RFC 没有性能验收项，`pnpm test:perf` 未跑。
- 审查开始时工作树 clean，未做 `git commit`。没有 `src/engine/` 改动。
- 探针后恢复证据见第 5 节；恢复后重新跑 `pnpm test`（111 files / 1046 tests + meta 7 files / 35 tests）与 `pnpm test:e2e`（17 passed）均通过。

### 2. Product Type 与检查范围

`PRD.md` 的 Product Type 是 **game（主）+ web app（交付形态）**。本轮按这两类检查玩家可见行为、测试证据、安全性与浏览器/无障碍主路径；没有 mobile app、library/SDK、CLI、service/API、data pipeline 的独立交付检查，故这些维度 N/A。真实模型质量不自动化（RFC-026 Implementation Notes 第 4 条）；本轮没有使用真实 API key 复跑模型。

### 3. 逐条验收标准矩阵

| AC | 结论 | 行为与“会红”的证据 |
|---|---|---|
| 1 女巫自救 | **PASS** | `tests/client/playtest-ui.test.tsx` 断言无解药按钮、有「女巫不能自救」、毒药与不用药仍在。M1 去掉 `killTarget !== selfSeat` 后 1 failed / 4 passed（AC1 用例变红）。 |
| 2 白天投票候选 | **PARTIAL（行为通过，回归锁不足）** | 审查者临时路由探针（未留文件）用玩家 3 号：进入 `DAY_VOTE` 时 `nextActor(state)=1`，`GET /api/games/:id` 仍返回 `pending='vote'`、`legalTargets=[1,2,4,5,6,'abstain']`。但新增的 `tests/server/day-vote-visibility.test.ts` 只调用 helper；M2 删掉 `routes/games.ts:167` 的 `canVoteNow` 接线后该测试仍 1/1 green。 |
| 3 狼人自曝 | **PARTIAL** | M3 把 `expectedVersion` 改回旧 `view.version` → 用例 1 failed（期望 8，收到 5）；M4 在 `refresh()` 加回 `setError(null)` → 「自曝被拒绝」用例 1 failed（找不到 alert）。这两点有锁。但成功路径没有断言 `SELF_EXPOSE` 留下、白天结束的真实 UI 回归（RFC-026:63 自己承认）；现有测试只断言提交载荷与错误保留。 |
| 4 复盘视角本地化 | **PARTIAL（行为通过，集成锁不足）** | `replay-labels.ts` 覆盖 `GAME_EVENT_TYPES` 全部 39 个类型，并有未知类型「其他事件」直接单测。M5 把 `ReplayPage.tsx:271-275` 改回裸 `event.type` 后，`replay-i18n` + `replay` 共 12/12 仍 green——测试只调用 helper，没有渲染「视角」面板。 |
| 5 推理中文化 | **PARTIAL（行为通过，集成锁不足）** | `ThoughtCard` 单测能拦住角色和目标方向英文；`ReplayPage.tsx:31-39,308-310` 的 `whenLabel` 接线未被测试覆盖。M5 同时把这里改回「第 N 步」仍 12/12 green。 |
| 6 降级可解释 | **NEEDS WORK / 规范退化** | `Timeline.tsx:39-45` 的 `<details>` 与白话文案有单测；但 `DEGRADED` 仍是 `{ seat }`（`src/shared/events.ts:301`），没有 RFC §2 与 CR-021 要求的可选原因/阶段/替代短句，所有降级都只显示同一条通用句。M8 把服务端 `snapshot.ts:350` 的说明改回旧文案后相关 31 个测试仍 green。 |
| 7 提示词约束 | **PASS** | `prompts.test.ts` 的新断言；M6 删掉两条新增约束后 RFC-026 两个用例 2 failed。 |
| 8 自动推进 | **FAIL** | 关闭开关后仍会经 TTS `onend` 与旧 watchdog 自动下一条；默认的新定时器还可能在真实语音播完前截断。详见 B1。 |
| 9 发牌等待与错误 | **FAIL** | 初始 GET 失败时 `App` 永远停在「正在发牌…」，错误不显示；「确认模式后立即」的文案只在导航后出现。详见 B2。 |
| 10 猎人二次确认 | **PASS** | `shoot.test.tsx` 的取消/确认断言；M7 首次点击直接提交后用例 1 failed；e2e 也点击了确认按钮。 |
| 11 回归测试与门禁 | **FAIL** | 五条门禁确实全绿，但「上述回归全部补测试」未成立：多个新增行为可在测试全绿时被改回（B4）。 |

### 4. Review Dimensions

#### 4.1 RFC Adherence — **FAIL**

**B1 · AC8 直接失败：关闭自动推进仍会自动下一条，并可能截断正在播的语音**

- `VoiceStage.tsx:89-101` 的 watchdog 和 `speakAnnouncement` 的 `onend` 回调都无条件 `setCurrent(null)`，完全没有看 `autoAdvance`。`VoiceStage.tsx:110-120` 只控制新增的计时器。
- 审查者临时测试（`autoAdvance={false}`，两条 announcements）实跑：调用 `spoken[0].onend()` 后 spoken 变成 `['第一句','第二句']`；推进 8 秒后 watchdog 也把第二条播出来。两条期望「仍需手动」的断言 2/2 failed。
- 现有 `voice-stage.test.tsx:85-113` 的关闭分支只推进 4 秒，低于 watchdog 最小值 8 秒；它把「4 秒内未推进」误当作「关闭自动推进」。
- 默认分支同样不是「语音播完」：`VoiceStage.tsx:115-118` 在 4–20 秒后无条件 `setCurrent(null)`，随后 cleanup 的 `speechSynthesis.cancel()`（`:103-107`）会取消还没播完的 utterance。现有测试在未触发 `onend` 的情况下推进 4000ms 就断言已经播第二条，本身就是这个行为的证据。普通发言预算 40–150 字（`prompts/base.ts:44-48`），按该公式约 4.4–11 秒，长句很容易先被计时器截断。
- Implementation Notes:65 自认「非严格等待语音 onend……关闭开关时仍保留旧 watchdog」，但没有用户同意；这不是批准的偏差。修法：让 `onend` 与 watchdog 都受 `autoAdvance` 控制；默认路径不要在语音实际结束前抢跑（若保留兜底，应只在无 TTS/失败时使用）；测试覆盖关闭后 `onend`、≥8 秒与默认长句未播完的场景。

**B2 · AC9 失败：加载失败没有错误；「立即出现正在发牌…」也只是导航之后**

- `App.tsx:120-125` 的 `refresh` 捕获 GET 错误后 `setError(...)`，再去 `await api.replay(gameId)`；但 `App.tsx:389-397` 在 `view === null || board === null` 且没有 replay 时只返回 `<p role="status">正在发牌…</p>`，永远走不到 `App.tsx:868-871` 的错误渲染。临时组件探针让 `client.game` 抛「读取对局失败：500」、`replay` 返回 null，结果 DOM 只有「正在发牌…」，找不到 `role=alert`。
- 该 catch 里 `api.replay` 自身抛错也没有再捕获，`void refresh()` 会产生未处理的拒绝。
- RFC-026:45 要求「直到对局首屏或错误」；`changes/CHANGE-REQUEST-021.md` 也写「开局失败也继续显示错误」。失败路径未满足。
- 另外，点确认按钮后的等待期 `Home.tsx:34,59,123-124` 显示的是按钮上的「正在开局…」，`main.tsx:84-96` 的「正在发牌…」只在跳转后出现；新增 e2e（`tests/e2e/game.spec.ts:419-434`）只延迟导航后的 GET，没有测量或断言点确认后的即时态。若坚持 AC9 的原文，还需要把这段等待期的文案改成「正在发牌…」或补上对应断言。

**B3 · AC6 / DOC-1：降级的“实际原因”字段被缩掉，且没有用户同意记录**

- RFC-026:26-27、42 与 CR-021 第 5 条要求 `DEGRADED` 允许携带可选的原因/阶段/替代短句；旧事件无字段时才用通用说明。
- 实现只保留 `DEGRADED: { seat: SeatId }`（`src/shared/events.ts:301`），`orchestrator.ts` 与 payload schema 都没有新增字段；`Timeline.tsx:39-45` 和 `snapshot.ts:345-351` 对每一次降级都显示同一句通用解释。这样「旧事件无原因」和「新事件有原因」的区分不存在。
- RFC-026:61 承认「没有改 `DEGRADED` event payload……原始短句仍无法还原」，但未写用户是否同意（`RULES.md` DOC-1 要求写清）。按当前提交这属于未经批准的规格缩减：要么补 schema + 编排层写入原因/阶段 + 复盘展示，要么拿到用户对缩减的明确接受并把它写进 Implementation Notes（涉及规格变更走 `/manage-changes`）。若只按 AC6 的字面读，可展开的通用说明已经存在；但相较于已接受的 CR-021，这仍是需要决策的偏差。

**B4 · AC11 / TEST-1：多条“回归锁”并不锁真实接线，门禁全绿掩盖可逆回归**

除上文 M1/M3/M4/M6/M7 这些有效的红锁外，以下改动在同一条（或最相关的）新增测试下仍全绿：

- **AC2**：M2 删除 `src/server/routes/games.ts:167` 的 `|| canVoteNow` → `tests/server/day-vote-visibility.test.ts` 1/1 passed。该测试仅调用 `playerCanCastDayVote` helper（`:11-17`），不调用路由、不检查 `view.pending`/`view.legalTargets`；本轮审查者的临时路由探针确实能返回正确值，但它不在仓库里。
- **AC4/5**：M5 把 `ReplayPage.tsx:271-275` 改回裸 `event.type`，并把 `:308-310` 改回「第 N 步」→ `tests/client/replay-i18n.test.tsx` + `tests/client/replay.test.tsx` 12/12 passed。两个文件只直接调用 `eventTypeLabel` / `ThoughtCard`，从未渲染「视角」面板或 `whenLabel`。
- **AC6**：M8 把 `src/server/replay/snapshot.ts:350` 的新文案改回旧的「N 号发言降级」→ server replay + 两份 client replay 共 31/31 passed。`replay-i18n` 的时间线用例自己传入文案，不检查服务端快照。
- **AC8 的设置入口**：全仓找不到渲染 `GameMenu` 的测试，也没有对 `App` 的 `autoAdvance` 默认值、`onAutoAdvanceChange` 接线、设置 checkbox 可见性的断言；只直接测 `VoiceStage` 的 prop，改坏设置菜单测试不会红。
- **AC9 的加载占位**：M9 删除 `main.tsx:88-96` 的整段发牌占位后，新增 e2e 仍 1/1 passed（`App.tsx:397` 的旧占位掩盖了它）；同时没有任何错误路径 e2e。
- **AC3 的成功路径**：新增的两个单测只验证「带最新版本号提交」与「拒绝后错误保留」，没有断言真正留下 `SELF_EXPOSE`、白天结束，更没有覆盖成功点击后的界面；RFC-026:63 说明「原有 e2e 无自曝成功路径的完整回归」。

这些缺口违反 `RULES.md` TEST-1（每条 AC 必须有会随行为退化而变红的自动化测试；不可自动化要写明理由）以及本 RFC AC11。至少补：一条实际 GET 路由响应测试（player 3、actor ≠ 3、`pending/legalTargets` 断言）；渲染 ReplayPage 视角/推理的集成测试；服务端 DEGRADED 快照文案断言；设置菜单开关/默认值测试；加载失败 alert 测试；自曝成功路径的 e2e 或等价集成测试。完成后回填 `TEST-STRATEGY.md` 的 `Exists?`。

**B5 · 新回归：`refresh()` 不再清错误后，普通动作失败的错误永远留在屏幕上**

- 旧实现 `refresh()` 每秒轮询都会 `setError(null)`；本轮为了保留自曝错误把这一行删了（`App.tsx:92-126`），但只有 `expose` 成功分支新增了 `setError(null)`（`:451`）。
- 其他所有错误写入点（`:464` 起的 `sheriffAction` / `nightAction` / `shoot` / `submit` / `vote` 等）在后续成功轮询或下一次成功提交时都不再清错误。一次 409 或瞬时网络失败后，即使界面已更新、后续动作成功，`role=alert` 的旧错误仍会挂着，直到刷新页面或碰巧成功自曝。
- 建议用独立的自曝错误状态，或在新动作提交/成功后清除；不要以「永远不清错误」来修复 150ms 轮询清空错误的问题。需要补一条「失败 → 下一次成功刷新/动作后 alert 消失」的测试。

#### 4.2 RULES Compliance — **NEEDS WORK**

- **DOC-1**：RFC-026:61 与 :65 记录了未实现/缩小的范围，但没有记录用户同意；B1 的 `autoAdvance` 偏差和 B3 的 `DEGRADED` schema 缩减不能按“已批准偏差”放行。
- **TEST-1**：B4 列出的多条 AC 没有会变红的回归测试。
- **ARCH/SEC/SEC-5/DATA**：未改 `src/engine/`；没有新依赖；新增的 `pending='vote'` 与 `legalTargets` 都由 `state.phase`/存活/已投票这类公开状态派生，未新增越权字段；未触碰 API key、日志或原始状态序列化。此部分 PASS。
- **STYLE-6**：变更没有触及超过 400 行的新增文件；`ShootInput.tsx` 的 `import { useState }` 放在文件末尾属可读性小问题，lint 通过。

#### 4.3 Security — **PASS**

本轮没有新增身份、死因、夜间行动或其他私有信息进入客户端。`playerCanCastDayVote` 只读公共的 phase/alive/votes；`legalTargetsOf` 仍用 `project()` 既有路径生成。没有新增外部请求、密钥读取或日志正文；未引入 raw state 响应。跳过 mobile/native 和独立服务渗透测试，因为本轮没有这类改动。

#### 4.4 Performance — **PASS**

新增的 `api.game` 只在玩家主动点「确认自曝」时多一次 GET，不在轮询热路径；`whenLabel` 对每条推理线性扫一次时间线，量级很小（thoughts × timeline，一局几十到几百条），无明显 N+1 或额外渲染爆炸。没有性能验收项，`test:perf` 不适用。

#### 4.5 Maintainability — **NEEDS WORK**

- 全局错误状态回归（B5）增加后续维护风险。
- 新增多个直接测 helper 的测试，却没有测真正接线（B4）；测试名/`Exists?` 的 `existing` 容易让后来者误以为行为已锁。
- `TEST-STRATEGY.md:3` 仍写 `RFCS.md` v2.167，而本轮评审时为 v2.168（登记本评审后为 v2.169）；头部“16 个 RFC、222 条验收标准”的基线也已旧。这是非阻塞文档漂移。
- 建议将 `ShootInput.tsx` 的 `useState` import 移回文件头（只影响可读性），并给 `whenLabel` 加「无更早 timeline」的用例或明确 `timeline[0]` 的约定。

### 5. 变异探针与恢复

所有源码改动都在注入前断言目标字符串存在；运行后从 `/tmp/howl-rfc026-review/backup/` 文件备份恢复（未用 `git checkout` / `git restore`，没有 commit）。恢复后 9 个文件的 SHA-256 全部与备份一致，临时探针测试已删除，`git status --porcelain` 为空；随后重跑全量 `pnpm test` 与 `pnpm test:e2e` 均通过。

| 探针 | 注入（已断言目标存在） | 定向测试 | 结果 |
|---|---|---|---|
| M1（AC1） | `NightAction.tsx` 去掉 `&& killTarget !== selfSeat` | `client/playtest-ui.test.tsx` | **1 failed / 4 passed**（有效红锁） |
| M2（AC2） | `routes/games.ts:167` 去掉 `|| canVoteNow` | `unit/day-vote-visibility.test.ts` | **1 passed**（未设防） |
| M3（AC3） | `App.tsx:444` `expectedVersion: latest.version` → `view.version` | `client/shoot.test.tsx -t 狼人自曝入口` | **1 failed**（expected 8 received 5；有效红锁） |
| M4（AC3） | 在 `refresh` 成功路径加回 `setError(null)` | `client/shoot.test.tsx -t 自曝被服务端拒绝` | **1 failed**（找不到 alert；有效红锁） |
| M5（AC4/5） | `ReplayPage.tsx` 改回裸 `event.type` 与「第 N 步」 | `client/replay-i18n.test.tsx` + `client/replay.test.tsx` | **12 passed**（未锁集成） |
| M6（AC7） | 从 `prompts/base.ts` 删掉两条新增约束 | `unit/prompts.test.ts -t RFC-026` | **2 failed**（有效红锁） |
| M7（AC10） | `ShootInput.tsx` 首次点击改为直接 `onShoot(seat)` | `client/shoot.test.tsx -t 开枪目标先确认` | **1 failed**（有效红锁） |
| M8（AC6） | `snapshot.ts:350` 改回「N 号发言降级」 | server `replay.test.ts` + client replay 两份 | **31 passed**（未锁） |
| M9（AC9） | 删除 `main.tsx:88-96` 发牌占位 block | `e2e/game.spec.ts -g 确认模式后显示` | **1 passed**（未锁） |

行为探针（未留仓库）：

- `autoAdvance={false}` + 调用 `spoken[0].onend()` → 第二条被朗读；advance 8000ms 同样推进到第二条（2/2 期望失败）。
- 初始 `client.game` 抛错、`replay:null` → 只有 `role=status`「正在发牌…」，`getByRole('alert')` 失败。
- 临时 `DAY_VOTE` 路由探针：player 3，`nextActor(state)=1`，GET 200，`pending='vote'`，`legalTargets=[1,2,4,5,6,'abstain']`；证明 AC2 的接线行为本身成立，但该测试未入库。

### 6. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: High**

**Summary（2–3 句）**：构建、类型、lint、格式、单元/客户端/meta 与 17 条 e2e 全绿，女巫自救、白天投票、自曝最新版本、复盘中文化、提示词与猎人确认的主路径大多成立；但 AC8 的「关闭自动推进仍需手动」实际不成立，AC9 的加载失败路径会把错误吞掉，`DEGRADED` 的实际原因字段被未经批准地删减，且多条 AC 的测试只锁 helper 而不锁接线。本轮不能宣告 `Reviewed`，状态应为 `Changes requested`。

**Blocking Issues**：

1. **B1 / AC8** — `autoAdvance=false` 仍被 `onend` 与 8 秒 watchdog 自动推进；默认 timer 也会在语音未播完时取消当前语音。`VoiceStage.tsx:89-120`；临时测试 2/2 failed。
2. **B2 / AC9** — 初始 GET 失败时 `App` 只显示「正在发牌…」、不显示错误；`api.replay` 抛错未处理；点确认后的等待态文案是「正在开局…」且新增 e2e 只延迟导航后的 GET。`App.tsx:120-125,389-397`、`Home.tsx:123-124`、`main.tsx:84-96`。
3. **B3 / AC6 + DOC-1** — `DEGRADED` 仍是 `{ seat }`，没有可选原因/阶段/替代短句；统一通用说明不满足已接受的 CR-021，第 61 行的偏差没有用户同意。`src/shared/events.ts:301`、`RFCs/RFC-026-round2-experience-fixes.md:26-27,42,61`。
4. **B4 / AC11 + TEST-1** — M2/M5/M8/M9 均证明门禁全绿可回退相关接线/文案；设置入口与自曝成功路径也没有回归锁。`tests/server/day-vote-visibility.test.ts`、`tests/client/replay-i18n.test.tsx`、`tests/client/voice-stage.test.tsx:85-113` 等。
5. **B5 / 新回归** — `refresh()` 删掉 `setError(null)` 后，除自曝成功外所有动作错误都不会被后续成功轮询/动作清除。`App.tsx:92-126,451,464-543,868-871`。

**Improvement Suggestions（非阻塞）**：

- 修 B1 后补「关闭 autoAdvance + `onend`」、「关闭 autoAdvance + 超过 8 秒」、「默认长句未触发 onend 前不推进」三组测试。
- AC2/4/5/6/9 至少各加一条走真实组件/路由的集成测试，并把 `TEST-STRATEGY.md` 的 `Exists?` 从 `existing` 按实际回填；设置菜单和自曝成功路径建议加 Playwright 冒烟。
- `TEST-STRATEGY.md:3` 的 `RFCS.md` 版本仍为 v2.167（登记本评审后 RFCS 为 v2.169），基线「16 个 RFC、222 条验收标准」也未随新增 RFC 更新。
- `ShootInput.tsx` 的 `useState` import 放到文件顶部；`whenLabel` 可补无更早 timeline 的边界用例。

---

## Round 2 -- 2026-12-15

**复核对象**：`e7ec005`（父提交 `5c7dda5`）对 Round 1 B1–B5 的修复。**只做窄复核**：只检查 B1–B5 及其回归锁，未重新全量审阅 11 条 AC。**结论：Changes requested（B1、B4 仍未完全闭合；B2、B3、B5 行为闭合）。**

### 1. 实跑

```text
$ pnpm typecheck        exit 0
$ pnpm lint             exit 0
$ pnpm format:check     All matched files use Prettier code style!（exit 0）
$ pnpm test
 Test Files  111 passed (111)
      Tests  1049 passed (1049)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e
  18 passed (4.1m)
```

- HEAD `e7ec005`，开工时 `git status --porcelain` 为空；未做 `git commit`。
- 探针全部从 `/tmp/howl-rfc026-review-r2/backup/` 文件备份恢复；7 个文件的 SHA-256 与备份一致，临时探针文件已删除，`git status --porcelain` 为空。恢复后重跑 `pnpm test` 为 111 files / 1049 tests + meta 35 tests。
- 恢复后的一次 `pnpm test:e2e` 出现 Firefox 主路径 `waitForMyTurn` 超时（1 failed / 17 passed）；该用例单独重试 1 passed，随后重跑全量 18 passed（4.1m）。这是一次不可复现的波动，不作为本轮代码阻塞。

### 2. B1–B5 闭合结论

| 项 | 状态 | 复核结论 |
|---|---|---|
| **B1 / AC8 关闭自动推进** | **部分闭合（阻塞）** | `autoAdvance=false` 时 `onend`/watchdog 的行为已修（带两条播报的临时探针 2/2 passed），但新增测试没有真的锁住它，且 Round 1 同一条中的默认 timer 提前截断语音仍原样存在。 |
| **B2 / AC9 加载错误** | **闭合** | `App.tsx:410-418` 在 `view === null` 的分支也渲染 `role=alert`；`refresh` 的 `api.replay` 异常被内层 catch（`:132-137`）；`Home.tsx:123-124` 等待态为「正在发牌…」；`tests/e2e/game.spec.ts:436-448` 的延迟 App chunk e2e 能打红 `main.tsx:88-96` 的删除。 |
| **B3 / AC6 DEGRADED 字段** | **闭合（行为/契约）** | 可选 `reason` / `phase` / `fallbackText` 已进 `GameEventMap`（`src/shared/events.ts:301-307`）与 Zod schema（`src/shared/schemas.ts:388-393`）；`orchestrator`、`speak`、`turn` 的主要降级发射点带上字段；`snapshot` 展示 `fallbackText`（`snapshot.ts:345-356`），新测试 `tests/server/replay.test.ts:126-142` 会红。非阻塞观察：`snapshot` 不消费 `reason`/`phase`，白话理由仍是通用句；旧事件用通用说明的兜底仍保留。 |
| **B4 / AC11 + TEST-1 回归锁** | **部分闭合（阻塞）** | ReplayPage DOM 锁、buildTimeline 文案锁、main 初始占位 e2e 锁已成立（M4/M4b/M6/M7 均打红）；但 AC2 的路由接线锁、AC8 设置菜单锁、AC3 自曝成功路径锁仍不存在，B1 的新 onend/watchdog 断言是空断言，B5 也没有永久回归测试。 |
| **B5 / 错误状态清理** | **行为闭合** | `errorAt` + `reportError`（`App.tsx:92-96`）使成功轮询 3 秒后清错（`:102-104`），各成功动作也 `setError(null)`。临时 fake-timer 探针：初始 GET 失败后恢复成功、推进 3.5s，`role=alert` 消失且射击界面出现（1 passed）。**但没有新增永久测试**。 |

### 3. 仍未闭合的阻塞项

#### R2-B1a · AC8：默认自动推进仍在真实语音结束前触发，且未获用户接受

`VoiceStage.tsx:112-122` 的 4–20 秒定时器仍是「按文本长度」在 `autoAdvance` 为真时直接 `setCurrent(null)`，不看 utterance 的 `onend`；随后播报 effect 的 cleanup 在 `:105-108` 调用 `speechSynthesis.cancel()`，会取消尚未播完的 utterance。默认测试 `tests/client/voice-stage.test.tsx:101-104` 在**没有触发 onend** 的情况下推进 4,000ms 就断言第二条开始，正是该行为。普通发言预算 40–150 字（`prompts/base.ts:44-48`）换算的 timer 只有约 4.4–11 秒，长句会被提前截断。RFC-026:65 的 Implementation Notes 仍自认「如果语音播放慢于该预算会提前取消当前语音」。

Round 1 的 B1 就包含这一点，本轮只修了关闭开关的分支；AC8 的「默认语音播完自动推进」仍不成立，也没有用户对该缩减的同意。**关闭 B1 需改为以真实播放结束为主、仅在没有可用 TTS 时兜底，或拿到明确的产品接受并记录。**

#### R2-B1b · 新加的关闭分支回归断言是空断言

`tests/client/voice-stage.test.tsx:108-121` 的 manual 分支只传 `announcements={[first]}`（`first` 是仅有的一条），所以无论 `onend`、8 秒 watchdog 或 60 秒定时器是否被 `autoAdvance` 把关，之后都没有第二条可播，`expect(spoken).toEqual(['第一句'])` 永远成立。实跑 R2-M1：同时删掉 `VoiceStage.tsx:93,102` 两处 `&& autoAdvanceRef.current`，`voice-stage.test.tsx` 仍 2/2 passed。

行为探针则确认源码修复本身有效：带 `[first, second]` 的 manual `autoAdvance=false` 临时测试，`onend` 后与推进 60s 后均只有「第一句」（2/2 passed）。但回归锁必须把 manual 分支改成 `announcements={[first, second]}`（或断言 `spoken` 无第二条）才有牙。

#### R2-B4a · AC2 的路由调用点仍未被测试锁住

`defaultPendingForViewer`（`src/server/routes/games.ts:44-52`）本身已有单测，但 `tests/server/day-vote-visibility.test.ts:7-21` 只调用这个 helper，不调用 `GET /api/games/:id`。实跑 R2-M5：把 `src/server/routes/games.ts:175` 的接线换回旧式 `actor === record.playerSeat ? pendingForPhase(state.phase) : null`，该测试仍 1/1 passed。Round 1 要求的「实际 GET 路由响应」仍缺；按 TEST-1，「玩家 3/7 号首帧有候选」这一接线回归不会变红。

#### R2-B4b · 其余 Round 1 B4 子项未补，B5 无永久测试

- AC8 设置入口：全仓 `grep autoAdvance` 仍只命中 `tests/client/voice-stage.test.tsx` 的 `VoiceStage` prop；没有渲染 `GameMenu`、没有测 checkbox 可见/可切换、没有测 `App` 的默认值 true 与 `onAutoAdvanceChange` 接线。改坏设置菜单不会红。
- AC3 成功路径：`tests/client/shoot.test.tsx` 仍是「提交最新版本」和「失败错误保留」两个单测；没有断言成功点击后留下 `SELF_EXPOSE`、白天结束或出现轮转。RFC-026:63 仍承认「原有 e2e 无自曝成功路径的完整回归」。
- B5 的 3 秒自动清除与动作成功清错没有留在仓库的测试；只有审查者临时探针验证。

### 4. Round 2 变异探针（均已恢复）

| 探针 | 注入（断言目标存在后替换） | 定向测试 | 结果 |
|---|---|---|---|
| R2-M1 | `VoiceStage.tsx:93,102` 删掉两处 `&& autoAdvanceRef.current` | `client/voice-stage.test.tsx` | **2 passed** → 新断言无牙 |
| R2-M2 | `App.tsx:410-418` 删除加载错误块，回旧 `<p>正在发牌…</p>` | `client/playtest-ui.test.tsx` | **1 failed / 5 passed** → B2 锁有效 |
| R2-M4 | `ReplayPage.tsx` 改回裸 `event.type` +「第 N 步」 | `client/replay.test.tsx` | **1 failed / 9 passed** → 集成锁有效 |
| R2-M4b | 只把 `when` 改回「第 N 步」 | `client/replay.test.tsx` | **1 failed / 9 passed** → `when` 锁有效 |
| R2-M5 | `routes/games.ts:175` 绕过 `defaultPendingForViewer` | `unit/day-vote-visibility.test.ts` | **1 passed** → 路由接线未锁 |
| R2-M6 | `snapshot.ts:350` 降级文案改回旧「N 号发言降级」 | `unit/replay.test.ts` | **1 failed / 19 passed** → B3 文案锁有效 |
| R2-M7 | 删除 `main.tsx:88-96` 初始占位 | `e2e -g 首次载入在 App 脚本未到` | **1 failed** → 新 e2e 锁有效 |

行为探针（未留仓库）：

- manual `autoAdvance=false` + `[first, second]`：`onend` 与推进 60s 均不播第二条（2/2 passed）——B1 的关闭分支行为已修。
- 初始 GET 失败、恢复成功并推进 3.5s：alert 清空、射击按钮出现（1 passed）——B5 行为已修。

### 5. 最终结论

- **Overall Risk Level：High**（B1 的默认语音截断仍在；B4 的回归锁仍不完整）。
- **B2、B3 闭合；B5 行为闭合但无永久测试；B1、B4 仍阻塞。** 虽然 `typecheck` / `lint` / `format:check` / `test` / `e2e` 全绿，仍不能置 `Reviewed`；`RFCS.md` 状态为 `Changes requested`。
- 主要修复方向：默认语音等待 `onend`（不要把会先于 TTS 完成的长度估算 timer 当作提前清空的理由）；把 manual 测试改成两条队列；给实际 GET 路由补一条 `pending/legalTargets` 回归；补 GameMenu/autoAdvance 与自曝成功路径的回归测试及 B5 的永久测试。

---

## Round 3 -- 2026-12-15

**复核对象**：`4c434ad`（父提交 `e7ec005`）对 Round 2 剩余 B1、B4 的修复。**只做窄复核**，未重审无关 AC。**结论：Reviewed（无阻塞）。** Round 2 两项阻塞行为均已修复；剩余的是不影响本轮通过的非阻塞测试补强建议。

### 1. 实跑

```text
$ pnpm typecheck        exit 0
$ pnpm lint             exit 0
$ pnpm format:check     All matched files use Prettier code style!（exit 0）
$ pnpm test
 Test Files  111 passed (111)
      Tests  1051 passed (1051)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e
  18 passed (4.0m)
```

- HEAD `4c434ad`，开工时 `git status --porcelain` 为空；未做 `git commit`。
- 探针全部从 `/tmp/howl-rfc026-review-r3/backup/` 恢复；4 个文件 SHA-256 全 OK，临时探针测试已删除，工作树恢复为空。恢复后重跑 `pnpm test` 111 files / 1051 tests + meta 35 tests，重跑 `pnpm test:e2e` 18 passed（4.0m）。

### 2. Round 2 阻塞闭合

- **B1 默认自动推进 — 闭合。** `VoiceStage.tsx:112-120` 删掉了按文本长度的 4–20 秒 timer，改成每 500ms 轮询 `window.speechSynthesis.speaking`；`speaking === true` 时不推进，变假后才 `setCurrent(null)`。审查者临时探针把 fake `speechSynthesis.speaking` 设为 true，推进 4s 仍只有「第一句」；切成 false 再推进 600ms 才出现「第二句」（1 passed）。旧的关闭分支回归锁现在带 `[first, second]`（`tests/client/voice-stage.test.tsx:108-123`）；实跑 R3-M1 删掉 `:93,102` 两处 `&& autoAdvanceRef.current` 后，该测试 1 failed / 1 passed，确实会红。
- **B4 实际路由 GET 锁 — 闭合。** `tests/server/day-vote-visibility.test.ts:30-82` 现在用真实 `buildApp`、真实 `runGame`（停在 `DAY_VOTE` 的 decide）和 HTTP GET `/api/games/:id`，断言 `pending='vote'` 且 `legalTargets` 含弃权和候选。实跑 R3-M3 把 `src/server/routes/games.ts:175` 绕过 `defaultPendingForViewer`（换回旧 actor-only 逻辑），该测试 1 failed / 1 passed。
- **B4 设置菜单锁 — 闭合。** `tests/client/playtest-ui.test.tsx:179-214` 渲染真实 `App`，打开「设置」tab，断言 checkbox 默认勾选、点击后变未勾选。实跑 R3-M4 把 `App.tsx` 的 `onAutoAdvanceChange={setAutoAdvance}` 断线后，该用例 1 failed。
- **B2 / B3 / B5** 上一轮已闭合的代码未回退，本轮全量测试保持通过。

### 3. Round 3 探针（均已恢复）

| 探针 | 注入（断言目标存在后替换） | 定向测试 | 结果 |
|---|---|---|---|
| R3-M1 | `VoiceStage.tsx:93,102` 删掉两处 `&& autoAdvanceRef.current` | `client/voice-stage.test.tsx` | **1 failed / 1 passed** → manual 回归锁有效 |
| R3-M2 | `VoiceStage.tsx:117` 改 `if (true) setCurrent(null)`（忽略 `speaking`） | `client/voice-stage.test.tsx` | **2 passed** → 新 `speaking` 行为未被测试锁住（非阻塞） |
| R3-M3 | `routes/games.ts:175` 绕过 `defaultPendingForViewer` | `unit/day-vote-visibility.test.ts` | **1 failed / 1 passed** → GET 路由锁有效 |
| R3-M4 | `App.tsx` 的 `onAutoAdvanceChange={setAutoAdvance}` 断线 | `client/playtest-ui.test.tsx -t 自动推进设置` | **1 failed / 6 skipped** → 设置锁有效 |

行为探针（未留仓库）：`speechSynthesis.speaking=true` 时推进 4s 仍停第一句；改为 false 后 600ms 播第二句（1 passed）。

### 4. Final Conclusion

- **Overall Risk Level：Medium**（无确认的行为阻塞；下列为测试补强建议）。
- **Blocking Issues：无。** B1、B4 的 Round 2 阻塞闭合；B2、B3、B5 保持闭合。RFC-026 状态置 `Reviewed`。
- **非阻塞建议**：
  1. `tests/client/voice-stage.test.tsx` 的默认分支仍没有把 `speechSynthesis.speaking` 设为 true 的断言；R3-M2 表明忽略 `speaking` 的回归仍能 2/2 绿。建议补「true 4s 不推进 → false 500ms 推进」用例。
  2. `tests/server/day-vote-visibility.test.ts:30` 的标题说「nextActor 尚未轮到玩家 3 号」，但断言没有显式验证 `nextActor !== 3`；当前 seed 1 / playerSeat 3 下该条件成立，建议直接锁定。
  3. Round 2 曾提到的 AC3 自曝成功端到端用例、B5 的 3 秒清错永久测试仍可补；前者的各层行为已分别有引擎/编排/客户端断言，后者的行为已由本轮审查者探针验证，不阻塞。
  4. `TEST-STRATEGY.md:673-679` 的 RFC-026 计划表尚未同步本轮：AC2 仍写「路线调用点接线只做类型检查」、AC6 仍写「未改 DEGRADED payload」，且没有列出新增的设置菜单/路由测试；建议下一轮文档顺手回填 `Exists?` 与测试描述。

## Round 4 -- 2026-12-21

**Changes requested · High**。首投与重投在换句、快进、静音和关闭结果时的常规交接通过。放逐过程中发生自曝时，一张已取消的票仍能锁住次日投票，确认自曝也可能静默失败。自曝成功时另有一种上报顺序会让编排器继续等待旧回合将近 15 秒。

### 范围与证据来源

全新上下文独立评审。原仓库 `codex/rfc-026-day-vote-handoff`，HEAD `4be34b7e09bf4687652c0cb7a7833d45c9a8e16a`，交接时 `git status --short --untracked-files=all` 为空。对照 `fd3c9f95707c66b06079e46a65f167315efa7e41`，实现备注与实际 17 个文件一致（7 个源码、7 个测试、3 份文档）。复核 11 项 AC，重点为 CR-030、C-306、C-313 的放逐交接与独立时限，另追至引擎清票、投影、输入通道和真实 HTTP 回执。

- 原状态 `Implemented`。索引 §3 无直接 RFC 前置，抬头 CR-021 已接受，括号列的是修正范围。直接后继 032、035。Round 3 的 B1–B5 全部关闭，无待撤回的上轮阻塞修复。本轮仍重测自动推进、设置、真实 GET、自曝、加载错误及复盘等旧路径。
- 依据 PRD 的 game + web app 类型，检查规则、投影、时钟、键盘、响应式、浏览器和首屏。原生平台认证、手柄、实时帧率、存档迁移、账号登录、SEO、离线同步、数据库查询及独立 SDK、CLI 或数据管道交付均为 N/A。没有这些功能或交付形态。用脚本模型、可控语音及本地注入，未调用付费服务。
- 依 PRD FR-6、FR-15、FR-47、FR-54、D64，F5、F9、F60、F69，RUL-2、4、14、15、20–23 与 UI-6 判定。警下交接、异常收票核对和跨阶段记录入口留给 035，通用弹窗焦点另由 012 验收。下列 B1 是当前普通放逐已有完整合法投影仍无法操作，B2 是明确的规则拒绝，二者均在本 RFC 范围内。

### 阻塞项与复现

**B1 · AC-2，狼人自曝取消放逐后，存活玩家次日仍被锁票。** `src/client/game-state.ts:290-303` 的 `ownDayVote` 仅按最近一次 `VOTE_REVEALED` 分轮。`src/client/components/GameFooter.tsx:84,100-103,292-315` 优先显示该回执，连新一日的合法选票也会被遮掉。入夜时引擎已清空票箱（`src/engine/apply.ts:240-254`，原 C-36），自曝不会为已取消的放逐再发一条唱票。本轮 `key` 重置仅覆盖选项组件，解决不了旧票据。

1. 在 `tests/client/app.test.tsx` 临时接入 `InMemoryMetaStore`、`GameRegistry`、`buildApp({store})` 和 `ApiClient`。用 `app.inject` 转接同一会话的请求，关闭 SSE。种子 1、屠边、3 号。每次 `runGame` 设 `maxSteps: 1`，`scriptedAgent`、输入返回 `skip`，狼聊 20 ms、狼票 50 ms、准备与投票间隔 0，逐步跑到第一天放逐。
2. 真实 GET 版本 72，POST 本人投 1 号，版本 73。再跑两步，让 1 号沿用脚本，2 号狼在其行动时 `SELF_EXPOSE`（允许路径见 `src/server/llm/to-action.ts:73-77,195-196`）。阶段进夜间。继续按前述脚本跑到第二天放逐，GET 后挂载 App 并关闭「知道了」。
3. 预期出现 4 个目标和独立弃权，旧回执消失。实测引擎无当日票，界面显示「你已投给 1 号，投票已锁定，不可更改。」。在新投票期间，玩家既无法选人，也无法弃权。

```text
PROBE A {"first":72,"wolf":2,"target":1,"day":2,"version":99,"pending":"vote","legalTargets":[1,4,5,6,"abstain"],"receipt":{"seat":3,"target":1},"seatAlive":true,"types":[[51,"DAY_STARTED"],[73,"VOTE_CAST"],[75,"SELF_EXPOSE"],[88,"DAY_STARTED"]]}
PROBE A DOM {"calls":[{"status":200,"req":"VOTE","requested":72,"version":73,"latest":"VOTE_CAST"}],"receipt":"投票已提交你已投给 1 号，投票已锁定，不可更改。","candidates":0,"abstain":false}
AssertionError: expected <section …(2)>…(2)</section> to be null
```

修复建议是把回执限定在本日、本轮及本人可见的事件中。跨日须越过最近一次 `DAY_STARTED`，同日重投仍按唱票分界。保留上日历史，补上「投票 → 另一狼自曝 → 次日可选且可确认新票」和本轮已投仍锁定的正反用例。

**B2 · AC-3，自曝确认遇到阶段切换，HTTP 200 中的规则拒绝被当成成功。** `src/client/use-game-session.ts:159-175` 取最新版本后未核实该席位此刻还能否自曝。`src/client/api.ts:78-90` 在 HTTP 成功时直接返回 `ok: true`。`src/server/routes/games.ts:578,593-594,648-651` 对引擎拒绝也会返回版本与可见事件（RFC-008 的 C-72）。因此客户端清掉错误，弹窗消失，狼没有出局，也没有提示。

1. 同一套真实客户端与路由，种子 13、1 号狼。第一天投票版本 70，关闭结果后点「自曝身份」，保留最近一次轮询画面。让本轮存活席位依次通过 `registry.submit` 弃权至进入下一夜，再让确认时的 GET 读取实时状态。这模拟最后几张票结算快于界面轮询。
2. 点「确认自曝」，GET 取得 82，POST 使用 82。收到规则拒绝并刷新后再等 320 ms。预期有玩家能读懂的失败提示，实测无提示。

```text
PROBE B {"oldVersion":70,"latest":83,"calls":[{"status":200,"req":"SELF_EXPOSE","requested":82,"version":83,"latest":"REJECTED","detail":"PHASE_MISMATCH"}],"alert":null,"failureCopy":null,"roleAlive":true,"phase":"NIGHT"}
AssertionError: expected null to be truthy
```

建议确认前按最新存活、身份及阶段检查资格，失效时提示并更新画面。对已发请求核对本次新增、本人可见的 `SELF_EXPOSE` 或 `REJECTED`，不能被历史事件误导。向玩家显示中文说明，避免暴露内部阶段名。`tests/client/shoot.test.tsx:499-527` 的替身只返回 `ok: false`，请保留并加上上述真实 HTTP 200 分支。

**B3 · AC-2 并行回归与 AC-3，先等就绪再收到播放上报时，成功自曝后编排器仍在等失效的投票。** `src/server/orchestrator.ts:1263-1296,1334-1339` 在语音等待之后检查了行动席位。已启动的失效检测只能在 `waitForReady` 完成并读取输入后才生效。自曝到达时 `src/server/channels/http.ts:105-108` 尚无挂起输入，路由唤不醒它。玩家已经进入观战，新阶段不会再给旧投票报就绪。

1. 沿用种子 13、1 号狼，真实脚本跑至放逐版本 70。在 `tests/server/wolf-vote-handoff.test.ts` 让 `buildApp` 和 `runGame` 共用 `ChannelRegistry`、同一存储与会话。在首次 GET 创建 TurnGate 之前启用假时钟（Date、超时、间隔），读本人可见最后一句的序号。监视 `input.read` 与本步退出时刻。
2. t=0 启动单步 `runGame`，确认已进 `waitForReady`。t=150 ms 通过真实路由上报 `playing` 和 `blocked`。t=450 ms 确认自曝，收到 200、版本 73，立即报 `played`。引擎确认已到 `NIGHT_WOLF_CHAT`。此后不向旧阶段发 `ready`。
3. 先上报语音再开始等待的对照组，在自曝和播完后 200 ms 内退出且没有读票。上报稍晚时，连续两次均到 t=15,200 ms 才退出，并读取一次过期输入。实测无第二张票落盘，影响是下一夜迟迟不推进。既有 `tests/server/wolf-vote-handoff.test.ts:62-111` 只测了先上报语音。

```text
PROBE C REAL {"voiceFirst":false,"calls":[{"status":200,"req":"SELF_EXPOSE","requested":70,"version":73,"latest":"PLAYER_DIED"}],"after200":0,"after14200":0,"finished":[[15200]],"reads":1}
Tests  1 failed | 1 passed | 4 skipped (6)
AssertionError: expected "read" to not be called at all, but actually been called 1 times
{ "kind": "vote", "seat": 1, "timeoutMs": 120000 }
```

建议在等待就绪期间也能取消已失效的回合，退出前撤销旧等待，避免后台回调日后改写新回合起点。读输入前再核对日、阶段及行动席位。覆盖上述两种先后顺序并保留真实失联的 15 秒放行。

### 环境与门禁

使用 `git worktree add --detach` 在 `%TEMP%\howl-026-r4-4be34b7-5b230e` 检出待审 HEAD，核对 `git worktree list --porcelain` 及全部 679 个跟踪文件。相对路径和文件 SHA-256 清单的总摘要为 `ca8ec0b0b1f8075360875b223e2de7dada8fbb473d73eba6ec21827551dfa096`，与原件逐一对照无差异。无补丁、无另拷文件。Windows、Node 22.24.0、pnpm 10.33.0。进程使用 `HOWL_PYTHON=%APPDATA%\uv\python\cpython-3.12.16-windows-x86_64-none\python.exe`，PATH 前置现有 `%TEMP%\howl-026-av-9.0.2-b449`。设置 `E2E_PORT=45126`、`PERF_PORT=45127`。运行时有 `[UNDICI-EHPA] Warning: EnvHttpProxyAgent is experimental`，未改全局配置。

初次依次执行以下命令。恢复全部临时改动后从定向测试开始复跑。两次定向均跑完 13 个文件，无名称过滤。

```text
$ pnpm install --offline --frozen-lockfile
Progress: resolved 281, reused 281, downloaded 0, added 281, done
Done in 4.7s using pnpm v10.33.0
exit=0
$ git diff --check HEAD^ HEAD
diff exit=0
$ pnpm exec vitest run --project client --project unit tests/client/app.test.tsx tests/client/playtest-ui.test.tsx tests/client/turn-status.test.tsx tests/client/voice-stage.test.tsx tests/client/shoot.test.tsx tests/client/replay-i18n.test.tsx tests/server/day-vote-visibility.test.ts tests/server/wolf-vote-handoff.test.ts tests/server/wolf-chat-room.test.ts tests/server/voice-gate.test.ts tests/server/turn-gate.test.ts tests/server/llm/prompts.test.ts tests/server/replay.test.ts --maxWorkers=2
 Test Files  13 passed (13)
      Tests  151 passed (151)
target exit=0
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
typecheck exit=0
$ pnpm lint
> eslint .
lint exit=0
$ pnpm format:check
All matched files use Prettier code style!
format:check exit=0
$ pnpm test
 Test Files  150 passed (150)
      Tests  1455 passed (1455)
 Test Files  9 passed (9)
      Tests  70 passed (70)
test exit=0
$ pnpm build
vite v8.3.8 building client environment for production...
✓ built in 314ms
vite v8.3.8 building ssr environment for production...
✓ built in 85ms
build exit=0
```

初次构建耗时见上。覆盖率从 meta 门禁产生的 `coverage/coverage-summary.json` 读取，引擎行 1,125/1,165（96.56%）、分支 884/996（88.75%），达到 TEST-2 的 90% / 85%。

恢复后复跑上述定向、类型、静态检查、格式、测试及构建，退出码与通过数相同。另跑完整性能、浏览器与脚本自对局。浏览器根据 `playwright.config.ts` 在 Chromium 跑全部用例，Firefox 和 WebKit 各跑 `browsers.spec.ts` 两项。三个项目使用同一份副本、一个 worker，无名称或项目过滤。

```text
$ pnpm build
✓ built in 244ms
✓ built in 100ms
build exit=0
$ pnpm test:perf
  ok 1 [perf] › tests\perf\first-paint.spec.ts:15:1 › AC-6 / AC-7 · 首屏入口 chunk 不含复盘、流式接口与模型地址 (34ms)
  ok 2 [perf] › tests\perf\first-paint.spec.ts:35:1 › AC-7 · 全部客户端产物都不含模型调用代码 (37ms)
  ok 3 [perf] › tests\perf\first-paint.spec.ts:45:1 › AC-5 · 首屏可交互 ≤ 2 秒（冷启动 5 次中位数） (1.8s)
  3 passed (7.2s)
test:perf exit=0
$ pnpm test:e2e
Running 34 tests using 1 worker
  ok 28 [chromium] › tests\e2e\voice.spec.ts:180:1 › RFC-026 · 手机到投票时仍有发言，快进只放行，改选并确认才投一票 (9.3s)
  ok 29 [chromium] › tests\e2e\voice.spec.ts:207:1 › RFC-026 · 等待播报时狼人仍可确认自曝，白天结束且没有代投 (22.3s)
  ok 30 [chromium] › tests\e2e\voice.spec.ts:225:1 › RFC-026 · 只听不点，狼队讨论照常到期，原话仍在播时可以选刀口 (6.9s)
  ok 31 [firefox] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (47.0s)
  ok 32 [firefox] › tests\e2e\browsers.spec.ts:51:3 › 能力兜底（AC-3） › 缺 EventSource 时显示中文提示，不白屏 (707ms)
  ok 33 [webkit] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (11.8s)
  ok 34 [webkit] › tests\e2e\browsers.spec.ts:51:3 › 能力兜底（AC-3） › 缺 EventSource 时显示中文提示，不白屏 (203ms)

  34 passed (8.7m)
test:e2e exit=0
$ $env:HOWL_FAKE_AI='1'
$ pnpm selfplay --games=100 --seed=1 --out=./reports/026-r4-new-5b230e
跑完 100 局：成 100 / 败 0；狼人胜率 92.0%；平均 154.6 条事件、0.1 秒
selfplay exit=0
```

浏览器合计 Chromium 30 项、Firefox 2 项、WebKit 2 项。自对局仅验证能否跑完，不据此评价模型强度。恢复后及全部命令结束时，副本与原件的 679 个跟踪文件逐个比对差异均为 `[]`，总摘要与交接时相同。

### 逐项验收

| AC | 结论 | 回归时应失败的断言 |
|---|---|---|
| 1 女巫自救 | PASS | `tests/client/playtest-ui.test.tsx:265-285` 不存在自救按钮，显示禁自救，毒药和不用药仍有入口。M01 |
| 2 放逐和重投 | FAIL，B1、B3 | `tests/server/day-vote-visibility.test.ts:13-161` 前席 1 号未投，3 号首投完整名单及弃权、7 号重投仅 2 和 4、本席回执、死者及已投资格。后两类否定条件含 helper 断言。`tests/client/app.test.tsx:265-356` 首帧和换句无 ready 或选票、两种解除顺序、快进静音与语音失败零动作。`playtest-ui.test.tsx:39-167` 在途按钮禁用、仅投一次、撤回及切轮重选。`tests/e2e/game.spec.ts:357-402` 键盘选中零 POST，确认目标与所选同号。`voice.spec.ts:140-205` 360×720 持续播放、改选后一次 VOTE 和本人 VOTE_CAST。M02–M06 |
| 2 并行计时 | 狼聊及两种狼票 PASS，失效衔接见 B3 | `tests/client/turn-status.test.tsx:111-149` 语音持续时倒计时从 8 到 7，不报 blocked。`tests/server/wolf-vote-handoff.test.ts:113-179` 弹窗关闭才读取，5,999 ms 尚无票，6,000 ms 按首轮弃权或重投并列者，放逐仍等播放。`wolf-chat-room.test.ts:327,403` 超时确认暂选。`tests/e2e/voice.spec.ts:225-261` 等本人 WOLF_VOTE_CONFIRMED。M07–M09 |
| 3 自曝 | FAIL，B2、B3 | `tests/client/shoot.test.tsx:459-550` 重新取版本 8、拒绝提示与非狼无入口。`tests/e2e/voice.spec.ts:207-223` 确认返回本人 SELF_EXPOSE，第二夜观战、未代投。M10 |
| 4 复盘事件 | PASS | `tests/client/replay-i18n.test.tsx:10-15` 未知类型使用「其他事件」，`replay.test.tsx:239-284` 真实抽屉有中文竞选标签且无枚举。M11 |
| 5 推理中文化 | PASS | `tests/client/replay-i18n.test.tsx:17-38` 预言家、逆时针、天数与阶段均可见，不出第 17 步及内部英文。M12 |
| 6 降级说明 | NEEDS WORK，N1 | `tests/server/replay.test.ts:115-144` 检查旧条目序号、新条目白话原因和替代发言。`tests/client/replay-i18n.test.tsx:40-57` 检查摘要及解释内容。M13 变红，M19–M21 仍绿 |
| 7 提示词 | PASS | `tests/server/llm/prompts.test.ts:512-526` 检查验人计划、非身份结论、引用原话和避免复读措辞。M14 |
| 8 自动推进 | PASS | `tests/client/voice-stage.test.tsx:85-154` 关闭后触发 onend 再推进 60 秒仍只播首句，默认长语音仍 speaking 时不会切走。`playtest-ui.test.tsx:309-344` 设置默认为开并能关闭。M15、M16、M22 |
| 9 发牌等待 | PASS | `tests/e2e/game.spec.ts:604-632` 分别延迟 GET 和 App 脚本，均看到「正在发牌…」。`tests/client/playtest-ui.test.tsx:288-306` 首次失败时同时出现错误。M17 |
| 10 猎人 | PASS | `tests/client/shoot.test.tsx:21-36` 点目标、取消均为空数组，确认后恰为 [2]。M18 |
| 11 回归与门禁 | NEEDS WORK | 常规命令见上。B1–B3 在现有通过用例之外仍能复现，补上永久断言后重验。手工真实模型仅是 CR-021 §2 第 7 项及 §5 的观察项，未作质量结论 |

### 反向验证

命令为 `node node_modules/vitest/vitest.mjs run --project <client 或 unit> <文件> --maxWorkers=1`，有名称的行追加 `-t "<过滤>"`。下表文件缩写均在 `tests/client/`、`tests/server/` 或 `tests/shared/`，前者用 client，后两者用 unit。每次先备份待审字节并核对 HEAD，确认唯一替换命中及改后字节，再执行，最后恢复并重新读取校验 SHA-256。摘要列为恢复前后相同的原始摘要前缀及注入后的前缀。22 次注入均命中并还原，19 次达到预期失败，3 次仍绿。

| 编号 | 单点改动 | 测试文件和过滤 | 实际退出码与关键输出 | 摘要 |
|---|---|---|---|---|
| M01 | NightAction:177 移除自救限制 | playtest-ui · 女巫自救 | 1，1 failed，按钮仍存在 | 832f2455fd → 741a034fbb |
| M02 | routes/games:204 只给当前行动者 pending | day-vote-visibility 全文件 | 1，2 failed，`expected null to be 'vote'` | 523085d518 → 03259e105e |
| M03 | use-voice-handoff:24 只看已播放中的句子 | app · 先收到候选和两句发言 | 1，2 failed，`[ 'ready', 'blocked' ]` | 5f26608908 → db22a64369 |
| M04 | App:122 忽略结果弹窗 | app · RFC-026 | 1，1 failed，先听完时提前 ready | 4d9c6bc6d2 → b3e59a6cf5 |
| M05 | GameFooter:301 移除日、阶段和本人 key | playtest-ui · 首投切到重投 | 1，1 failed，`expected 'true' to be 'false'` | 8e5f152de4 → cfe982e6c7 |
| M06 | GameFooter:313 不返回提交 Promise | playtest-ui · 在途不可二次 | 1，2 failed，禁用状态变 false | 8e5f152de4 → 9cc6d2bb8f |
| M07 | orchestrator:1263 恢复狼票等待音频 | wolf-vote-handoff 全文件 | 1，2 failed，两轮均未按时 read | 7471420a12 → 9501b24cb8 |
| M08 | orchestrator:1268 撤掉语音后核对 | wolf-vote-handoff · 失效回合 | 1，1 failed，`called once, but got 0 times` | 7471420a12 → aa0bc91e4e |
| M09 | use-voice-handoff:31 取消狼队并行 | turn-status · RFC-026 | 1，3 failed，`[ 'ready', 'blocked' ]` | 5f26608908 → f94aa9e556 |
| M10 | use-game-session:164 固定自曝版本为 1 | shoot · 自曝入口 | 1，1 failed，版本断言失败 | 6a6f6c48a3 → 51501fbf89 |
| M11 | replay-labels:47 回退英文事件名 | replay-i18n 全文件 | 1，1 failed，`SOME_FUTURE_EVENT` | e49a316018 → df8f8e3e75 |
| M12 | ThoughtCard 去掉方向本地化 | replay-i18n 全文件 | 1，1 failed，无法找到逆时针 | 1055fe2e55 → 1fdf652136 |
| M13 | replay/snapshot:413 去掉替代原句 | server/replay · RFC-026 | 1，1 failed，缺「替代发言：我先过。」 | 7c2b9a0716 → 2f1fd118f4 |
| M14 | prompts/base:30 删掉验人计划 | llm/prompts · RFC-026 | 1，1 failed，缺警徽流定义 | b13315c752 → 7c88c1ce10 |
| M15 | VoiceStage:168 跳过自动推进设置 | voice-stage · RFC-026 | 1，1 failed，手动模式多播第二句 | cb3d7b9691 → 0395bd6a01 |
| M16 | VoiceStage:249 忽略 speaking | voice-stage · 长语音 | 1，1 failed，丢失长句 | cb3d7b9691 → 7ce30203e3 |
| M17 | App:245 替换发牌占位 | playtest-ui · 对局加载失败 | 1，1 failed，找不到「正在发牌…」 | 4d9c6bc6d2 → 29d2218780 |
| M18 | ShootInput:37 第一次选择就提交 | shoot · 开枪目标先确认 | 1，1 failed，`expected [ 2 ] to deeply equal []` | fae2fcde56 → 8b22a14ef6 |
| M19 | schemas:391 去掉 fallbackText | server/replay 全文件 | 0，23 passed | ed5ce208e5 → d81f51d5c8 |
| M20 | 同 M19，独立注入 | shared/schemas 全文件 | 0，9 passed | ed5ce208e5 → d81f51d5c8 |
| M21 | replay/snapshot:414 无替代发言时改写默认说明 | server/replay 全文件 | 0，23 passed | 7c2b9a0716 → 5c0f6df67c |
| M22 | App:365 断开菜单自动推进设置 | playtest-ui · 自动推进设置 | 1，1 failed，`expected true to be false` | 4d9c6bc6d2 → 3fa3f875c3 |

另在测试文件末尾逐次追加行为探针，按上述命令过滤 `PROBE`，均退出 1。B1、B2 的 `app.test.tsx` 初次用直接提交引擎的路径，`2 failed | 15 skipped`，内容摘要 `9997fe0354 → 3dc5708651`。换为实际 POST、脚本推进及 DOM 检查仍为 `2 failed | 15 skipped`，`9997fe0354 → e7a50be720`。B3 的 `wolf-vote-handoff.test.ts` 先用原夹具直接提交，`1 failed | 4 skipped`，`713fa575e1 → 719e397fd1`。接入真实路由后首次 GET 早于假时钟，15 秒时仍未完成，`1 failed | 1 passed | 4 skipped`，`713fa575e1 → 4e8f90ee30`。该次不采信精确耗时。更正夹具顺序后连跑两次均得到 B3 所列时刻和读票次数，`713fa575e1 → 62bcdcf97a`。全部恢复至原摘要。

### 五维结论与改进

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | B1 在解除阻塞且最新资格有效时剥夺正常投票。B2 违反任何失败有提示。B3 不符合 `TEST-STRATEGY.md:854` 和实施备注的失效回合退出承诺。保留已有首帧资格和 C-313 的狼队并行例外，补三条路径再复核 |
| 工程与规则 | NEEDS WORK | B1、B3 影响 F5、F9 和 UI-6，B2 缺少 AC-3 规定的错误反馈。沿用 RUL-4 的取消与 RUL-23 的失联放行，不能把失联宽限套到已结束的回合。引擎、依赖和接口未改，未引入需 §6 裁决的规则分支。STYLE-6 见 N2 |
| 安全与可见性 | PASS（限本次差异） | `src/client/App.tsx` 与 `use-voice-handoff.ts` 从当前投影派生可播台词和阻塞条件，`src/server/routes/games.ts:648-651` 的响应仍是本席可见事件。未扩展投影、凭据、日志、复盘推理来源或渲染入口。修 B1、B2 时只读本人当轮可见事件，保持 SEC-5 和 AI-5 |
| 性能 | NEEDS WORK | 首屏检查通过。B3 的延迟发生在服务端等待，已收到合法自曝仍多等约 14.75 秒。应取消已失效的等待，保留正常阶段截止点 |
| 可维护性 | NEEDS WORK | 新 Hook 42 行，投票与放行共享阻塞条件。B1–B3 需要在真实投影、路由和输入通道上保留回归。N1、N2 可另行改进 |

**N1 · AC-6 的测试范围和玩家说明。** `TEST-STRATEGY.md:863` 将可选字段及展开详情列为已有覆盖，实施备注第 103 行另称核对了旧事件兜底。实际 `tests/shared/schemas.test.ts:94-105` 只检查登记键，`tests/server/replay.test.ts:115-144` 的旧记录仅核对序号，新记录直接构造，未经过解析。客户端测试给出预填文本，未操作展开。M19–M21 所跑的指定测试均未捕获变更。`tests/server/orchestrator-streaming.test.ts:181-233` 另有对实际替代发言的断言，仍需分别验证可选字段解析和旧记录的说明。另见 `src/server/replay/snapshot.ts:405-415`，无替代发言时说明采用合法默认动作，`src/client/components/Timeline.tsx:76-83` 展开后却一律称用了短话。建议用带字段及旧格式分别解析并生成时间线，实际展开核对文案。没有替代发言证据时沿用通用原因。

**N2 · STYLE-6 既有超长文件。** `src/server/orchestrator.ts` 由 1,925 行降至 1,923 行，`tests/e2e/game.spec.ts` 由 845 行增至 847 行。两个文件原已超过 400 行。建议后续按玩家等待与投票用例分别拆出，避免再集中扩写。

**未验证与交接。** 未作真实模型话术抽测、真机及系统语音听感评价。CR-021 §2 第 7 项及 §5 将真实模型列为人工观察，AC-7 只对提示词内容作结论。跨阶段历史入口与票据异常恢复属 RFC-035，未借本次结果为其验收。按 `RFCS.md` §8.159 记录 C-314 至 C-317，B1–B3 均需返工，N1、N2 非阻塞。无新增玩法取舍。

**副本收尾。** 用 `git status --porcelain --untracked-files=all --ignored` 核对依赖、构建、覆盖率、脚本对局诊断、Playwright 和 101 个自对局产物。普通状态为空，未导入补丁或新文件。两次忽略项清单摘要一致。`git worktree remove` 退出 0 后登记已消失，残余只有 `node_modules` 内的空目录和 675 个指向本轮依赖目录内部的联接。未跟随联接，核实无文件后整体移至回收站，核实原位置、路径与登记。原仓库 HEAD、暂存区和写入评审前的全量摘要不变。
