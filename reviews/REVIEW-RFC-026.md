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

## Round 5 -- 2026-12-21

**Reviewed · Medium**。第四轮三项阻塞均经实局和撤回修复两种方式验证，关闭 C-314、C-315、C-316。前一天被自曝取消的票不再锁住次日选票。自曝失效时玩家能读到原因，成功后服务端也会停止等待旧回合。未发现新的合并阻塞。

### 版本、依据与范围

- 独立上下文，分支 `codex/rfc-026-day-vote-handoff`，待审 `155de14d327416c883692d7c7cafb14889ad019b`。原仓库交接时 `git status --short --untracked-files=all` 为空，索引 §2 为 `Implemented`，§3 无直接 RFC 前置。抬头 CR-021 已接受，括号列的是修正范围。直接后继 032、035。
- 核对实现备注和 `git diff --stat fd3c9f9 HEAD` 的 31 个文件。相对 `c727418` 的 15 个文件含客户端和服务端各 3 个、5 个测试或夹具、3 份交付文档和上轮评审原文。另核对 `4be34b7..c727418`，8 个非朗读场景使用逐句结束事件缩短准备时间。三引擎主路径和语音专项继续独立执行。按完整 11 项 AC 复审，追到引擎、投影、HTTP 路由、真人输入通道和复盘。
- 依据 PRD 的 game + web app 分类和 FR-6、9、15、44、47、54、D64，核对 F3、5、8、9、14、19、31、60、69 以及 C-306、313。RUL-2、4、14 至 17、20 至 23 和 UI-6 约束合法动作、计时与播报。无新增引擎规则分支或依赖。通用弹窗焦点由 012 验收，跨阶段历史、警下交接和票据异常恢复由 035 验收。
- N/A 包括原生平台认证、实时帧预算、手柄、存档格式、登录与跨用户资源授权、SEO、离线同步、关系库迁移和独立 SDK、CLI 交付。本项目是单机匿名会话的浏览器回合制游戏。检查了会话内玩家投影、回合推进、计时、键盘、浏览器、布局与首屏。

### 第四轮阻塞项双向复核

**B1 / C-314 已关闭。** `src/client/game-state.ts:290-304` 从公开天亮和唱票事件取最后一个分界，只从分界后的本人私有事件认票。`GameFooter.tsx:292-316` 仍在本轮已投时显示回执。按上轮路径用 `votingGame(3)`，种子 1，真路由提交第一天投给 1 号的票。2 号狼自曝打断放逐，没有唱票，脚本推进至第二天。打开 App，关闭结果，4 个目标和弃权均可用，确认给 4 号仅提交一次。撤掉天亮分界后 M01 在旧回执断言失败。P4 另从同一首轮手动造出 3、4 号平票，经过真实 PK 发言进入重投，同日旧回执清空，无弃权，确认后锁定 4 号。

**B2 / C-315 已关闭。** 种子 13，1 号狼在版本 70 打开自曝确认，停住轮询画面。经 `registry.submit` 让存活席位依次弃权，恢复实时 GET，再点确认。`src/client/use-game-session.ts:160-184` 拦下已入夜的请求。另一组仅在确认前的单次 GET 用旧白天画面配上当前版本 82，强制进入已发送的迟到分支。实际路由按规则拒绝并返回版本 83，`src/client/api.ts:53-81,120-124` 按局号、序号区间、可见性和本人识别结果。两组都在刷新 320 ms 后检查中文提示。M02 去掉资格复查会多发一次，M03 只认 HTTP 成功会把拒绝当成功，M04 去掉版本下界会误用历史事件。

**B3 / C-316 已关闭。** 沿用种子 13 与同一会话的真实通道，启用可控时钟后读取末句序号 69。两组在 t=0 启动单步 `runGame`，一组先报播放，另一组已进 `waitForReady`。t=150 ms 报播放和阻塞，t=450 ms 通过真实路由确认自曝，随即报播完。前者 t=450 ms 结束，后者 t=500 ms 结束。两组到 t=15,950 ms 都未读旧输入，旧计时起点为空。`src/server/orchestrator.ts:1253-1295` 用天数、相位与行动人判断，`channels/turn.ts:61-86` 在消费 ready 前复查，`channels/voice.ts:23-46` 在播放中也复查。M05、M06 撤回相应复查，过期等待重新出现。M07 证明退出不能清掉后续播放，M08 证明续计只补回暂停时间。永久用例另覆盖警下投票和先播报时不报播完的情况。

以下为副本临时观测输出。P1、P2、P4 的命令同后文 Vitest 探针，增加 `--reporter=verbose -t R5_OBS`。P1 与 P4 分别单次插入 `tests/client/expired-day-vote.test.tsx`，P2 插入 `tests/server/expired-turn.test.ts`。原始摘要及注入摘要前缀依次为 `fdc19f454b96 → 3cd1736f5325`、`2f6893c0a26b → 5a76dd39e8ea`、`fdc19f454b96 → d62783bf0686`。三次命令均退出 0，分别通过 3、2、1 项，逐次恢复并核对原字节。

```text
R5_OBS B1 {"first":72,"second":99,"day":2,"events":[[51,"DAY_STARTED"],[73,"VOTE_CAST"],[75,"SELF_EXPOSE"],[88,"DAY_STARTED"]],"old":null,"options":4,"abstain":true,"new":"投票已提交你已投给 4 号，投票已锁定，不可更改。","submits":1}
R5_OBS B2 {"late":false,"first":70,"night":82,"now":82,"reqs":0,"phase":"NIGHT","visible":"当前阶段已无法自曝，牌局已更新。","rejected":null}
R5_OBS B2 {"late":true,"first":70,"night":82,"now":83,"reqs":1,"phase":"NIGHT","visible":"当前阶段已无法自曝，牌局已更新。","rejected":"PHASE_MISMATCH"}
R5_OBS B3 {"early":false,"seq":69,"old":70,"new":73,"phase":"NIGHT_WOLF_CHAT","accepted":true,"after200":1,"done":[500],"reads":0,"started":null}
R5_OBS B3 {"early":true,"seq":69,"old":70,"new":73,"phase":"NIGHT_WOLF_CHAT","accepted":true,"after200":1,"done":[450],"reads":0,"started":null}
R5_OBS runoff {"first":72,"phase":"DAY_VOTE_RUNOFF","player":3,"projected":[3,4],"buttons":["投 4 号"],"abstain":false,"old":false,"new":"投票已提交你已投给 4 号，投票已锁定，不可更改。"}
```

### 实跑与环境

用 `git worktree add --detach` 在 `%TEMP%\howl-026-r5-155de14-901921c` 检出上述提交，检查 `git worktree list --porcelain`。无补丁或另拷文件。两处用 `git ls-files -z` 列出 683 个文件，逐个比较相对路径与原始字节 SHA-256。按路径与摘要对组成的 JSON 数组再取 SHA-256，交接时及恢复探针后均为 `c2caed88783d6407427600e716ef5d30dfac02998fef4e9a168a4a58866bc4bf`，`diff []`。

Windows，Node v22.24.0，pnpm 10.33.0。仅本进程设置 `HOWL_PYTHON=%APPDATA%\uv\python\cpython-3.12.16-windows-x86_64-none\python.exe`，PATH 前置既有 `%TEMP%\howl-026-av-9.0.2-b449`，使用 `E2E_PORT=45265`、`PERF_PORT=45266`。Node 报 `[UNDICI-EHPA]` 实验性代理提示，Playwright 报 `NO_COLOR` 与 `FORCE_COLOR` 同时设置。两次 trace 的 15 条警告相同，14 项是功能跨 RFC 分拆，另 1 项为推迟的 F45。

先跑构建、类型、静态、格式、全量和下列定向测试。全部变异与临时用例恢复后，从定向重新跑到全量、构建、性能、浏览器和脚本对局。下面合并列出两遍相同的关键输出，构建耗时分别记录。定向命令没有名称过滤，包含三项阻塞及相邻功能。

```text
$ pnpm install --offline --frozen-lockfile
Progress: resolved 281, reused 281, downloaded 0, added 281, done
Done in 5s using pnpm v10.33.0
exit=0
$ git diff --check fd3c9f9 HEAD
diff exit=0
$ pnpm exec vitest run --project client --project unit tests/client/app.test.tsx tests/client/playtest-ui.test.tsx tests/client/turn-status.test.tsx tests/client/voice-stage.test.tsx tests/client/shoot.test.tsx tests/client/replay-i18n.test.tsx tests/server/day-vote-visibility.test.ts tests/server/wolf-vote-handoff.test.ts tests/server/wolf-chat-room.test.ts tests/server/voice-gate.test.ts tests/server/turn-gate.test.ts tests/server/llm/prompts.test.ts tests/server/replay.test.ts tests/server/expired-turn.test.ts tests/client/expired-day-vote.test.tsx tests/client/api.test.ts --maxWorkers=2
 Test Files  16 passed (16)
      Tests  170 passed (170)
target exit=0
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
typecheck exit=0
$ pnpm lint
> eslint .
lint exit=0
$ pnpm format:check
All matched files use Prettier code style!
format exit=0
$ pnpm test
 Test Files  152 passed (152)
      Tests  1468 passed (1468)
 Test Files  9 passed (9)
      Tests  70 passed (70)
test exit=0
$ pnpm build
✓ built in 232ms
✓ built in 78ms
build exit=0
$ pnpm build
✓ built in 205ms
✓ built in 93ms
build exit=0
$ node scripts/verify-skills.mjs
OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过
verify exit=0
$ node scripts/trace-check.mjs .
  74 requirements, 71 features, 94 rules, 37 RFCs
  0 failure(s), 15 warning(s)
trace exit=0
$ pnpm test:perf
  ok 1 [perf] › tests\perf\first-paint.spec.ts:15:1 › AC-6 / AC-7 · 首屏入口 chunk 不含复盘、流式接口与模型地址 (10ms)
  ok 2 [perf] › tests\perf\first-paint.spec.ts:35:1 › AC-7 · 全部客户端产物都不含模型调用代码 (6ms)
  ok 3 [perf] › tests\perf\first-paint.spec.ts:45:1 › AC-5 · 首屏可交互 ≤ 2 秒（冷启动 5 次中位数） (926ms)
  3 passed (3.7s)
perf exit=0
$ pnpm test:e2e
Running 34 tests using 1 worker
  ok  1 [chromium] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (44.4s)
  ok 13 [chromium] › tests\e2e\game.spec.ts:346:3 › 整局界面 › 键盘：Tab 能到投票按钮，Enter 能投票 (10.6s)
  ok 17 [chromium] › tests\e2e\game.spec.ts:605:3 › 首页入口（RFC-016） › 确认模式后显示「正在发牌…」，不出现白屏 (1.6s)
  ok 18 [chromium] › tests\e2e\game.spec.ts:622:3 › 首页入口（RFC-016） › ?game= 首次载入在 App 脚本未到时也先显示「正在发牌…」 (1.4s)
  ok 28 [chromium] › tests\e2e\voice.spec.ts:180:1 › RFC-026 · 手机到投票时仍有发言，快进只放行，改选并确认才投一票 (13.2s)
  ok 29 [chromium] › tests\e2e\voice.spec.ts:207:1 › RFC-026 · 等待播报时狼人仍可确认自曝，白天结束且没有代投 (9.3s)
  ok 30 [chromium] › tests\e2e\voice.spec.ts:225:1 › RFC-026 · 只听不点，狼队讨论照常到期，原话仍在播时可以选刀口 (6.9s)
  ok 31 [firefox] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (50.7s)
  ok 33 [webkit] › tests\e2e\browsers.spec.ts:12:1 › 主路径：开始一局 → 发言 → 投票 (11.8s)
  ok 34 [webkit] › tests\e2e\browsers.spec.ts:51:3 › 能力兜底（AC-3） › 缺 EventSource 时显示中文提示，不白屏 (192ms)
  34 passed (4.6m)
e2e exit=0
$ $env:HOWL_FAKE_AI='1'
$ pnpm selfplay --games=100 --seed=1 --out=./reports/026-r5-901921c
跑完 100 局：成 100 / 败 0；狼人胜率 92.0%；平均 154.6 条事件、0.1 秒
selfplay exit=0
```

两次 `pnpm test` 生成的 `coverage/coverage-summary.json` 均为引擎行 1,125/1,165（96.56%），分支 884/996（88.75%），两项 skipped 均为 0，达到 TEST-2 的 90% 和 85%。全量浏览器没有项目或名称过滤，Chrome 30 项，Firefox 和 WebKit 各 2 项。脚本对局仅检查能否结束。

**P5 · 三引擎投票区。** 在副本的 `tests/e2e/browsers.spec.ts` 单次追加观测（`6bb4c8affee2 → fb7300e17536`，结束后恢复原摘要）。复用 `voice.spec.ts` 的可控语音与种子 13，每个引擎同一局分别测 360×720、390×844、1366×768。先在自然落点确认无票，再测可见范围。播报时立绘、名牌、台词、队列提示、等待文字和四个控制键未被裁切。快进后能选、能改，八个候选与两个操作键均在视口及裁切祖先交集内。各宽度按钮中心命中，页面无横滚。选中两次仍无请求，确认后各一票并收到本人 `VOTE_CAST`。可见范围容差为 1.5 CSS 像素。以下摘录每个引擎最小视口及最终请求。

```text
$ node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --grep R5_OBS
R5_OBS chromium 360 blocked {"n":4,"labels":5,"clip":[],"missed":[],"overflow":0}
R5_OBS chromium 360 open {"n":10,"labels":0,"clip":[],"missed":[],"overflow":0}
R5_OBS chromium VOTE 200 [3]
R5_OBS firefox 360 blocked {"n":4,"labels":5,"clip":[],"missed":[],"overflow":0}
R5_OBS firefox 360 open {"n":10,"labels":0,"clip":[],"missed":[],"overflow":0}
R5_OBS firefox VOTE 200 [3]
R5_OBS webkit 360 blocked {"n":4,"labels":5,"clip":[],"missed":[],"overflow":0}
R5_OBS webkit 360 open {"n":10,"labels":0,"clip":[],"missed":[],"overflow":0}
R5_OBS webkit VOTE 200 [3]
  3 passed (37.1s)
P5 exit 0
P5 restored 6bb4c8affee2
```

### 逐项验收与回归断言

下表文件均相对 `tests/`。另见 `TEST-STRATEGY.md` 的 RFC-026 小节，两段新增验证计划分别由 B1–B3 复现和狼队独立计时用例覆盖。

| AC | 结果 | 退化时失败的用例与断言 |
|---|---|---|
| 1 女巫 | PASS | `client/playtest-ui.test.tsx:265-285` 自己是刀口时无自救，显示禁止原因，毒药和不用药仍在。M09 |
| 2 首帧资格 | PASS | `server/day-vote-visibility.test.ts:13-161` 前席 1 号未投时 3 号首投拿到其余存活席位及弃权，7 号重投只见 2、4，POST 后再 GET 无 pending 且有本人私票。已投、出局、非投票阶段也有 helper 反例。M10 |
| 2 播报与交接 | PASS | `client/app.test.tsx:265-356` 首帧及换句时不能提前报 ready，候选、确认、弃权均不存在。快进、静音、出错和两种关弹窗顺序均无代投。M11、M12。P5 与 `e2e/voice.spec.ts:146-205` 检查手机上播报未完时 0 候选，快进改选后才确认并仅投一次 |
| 2 本轮投票 | PASS | `client/playtest-ui.test.tsx:39-167` 改选、弃权在途时按钮禁用，只有一次提交。名单撤回、选中者死亡、本人出局或转重投不保留失效选择。`client/expired-day-vote.test.tsx:15-47` 核对次日新回执。`e2e/game.spec.ts:346-402` 键盘选人不发请求，确认发往所选座号。M01、M13、M14，P1、P4 |
| 2 并行计时 | PASS | `client/turn-status.test.tsx:111-149` 狼聊和两种狼票持续播放时不报 blocked，8 秒到 7 秒。`server/wolf-vote-handoff.test.ts:62-179` 语音中已收票不读旧输入，狼票等弹窗，5,999 ms 尚无票，6,000 ms 按原规则结算，白天仍等播放。`wolf-chat-room.test.ts:327,403` 超时确认暂选。`e2e/voice.spec.ts:225-261` 等本人 WOLF_VOTE_CONFIRMED。M05–M08、M15、M16 |
| 3 自曝 | PASS | `client/shoot.test.tsx:459-550` 提交最新版本 8、拒绝提示和非狼无入口。`client/expired-day-vote.test.tsx:49-98` 核实入夜后零提交及同版本规则拒绝。`client/api.test.ts:22-77` 排除旧拒绝、他局、他席、不可见和越界事件。`server/expired-turn.test.ts:8-102` 先后两种播放顺序均及时结束，旧输入读取 0 次，后续回合起点不变。`e2e/voice.spec.ts:207-223` 自曝成功有本人事件，进入第 2 夜观战，无 VOTE。M02–M07、M17，P1、P2 |
| 4 复盘事件 | PASS | `client/replay-i18n.test.tsx:10-15` 未知类型为「其他事件」。`client/replay.test.tsx:256-283` 抽屉有中文竞选标签且无内部枚举。M18 |
| 5 推理文字 | PASS | `client/replay-i18n.test.tsx:17-38` 预言家、逆时针、天数和阶段均可见，不出现第 17 步或英文角色方向。M19 |
| 6 降级解释 | NEEDS WORK，非阻塞 | `server/replay.test.ts:115-144` 新事件显示原因和替代发言，旧事件只检查序号。`client/replay-i18n.test.tsx:40-57` 检查预填解释文字。M20 红，M26–M28 未捕获，P3 核实 C-317 |
| 7 提示词 | PASS | `server/llm/prompts.test.ts:512-526` 验人计划、非身份结论、引用原话与避免复读。M21 |
| 8 自动推进 | PASS | `client/voice-stage.test.tsx:85-154` 默认续播，关闭后 onend 与 60 秒等待都不进下一句，长句 speaking 时不截断。`client/playtest-ui.test.tsx:309-344` 菜单默认开、可关。M22、M23、M29 |
| 9 发牌占位 | PASS | `e2e/game.spec.ts:605-632` 延迟对局 GET 及 App 脚本分别检查「正在发牌…」。`client/playtest-ui.test.tsx:288-306` 初次失败时占位和错误可见。M24 |
| 10 猎人 | PASS | `client/shoot.test.tsx:21-36` 选择和取消后提交列表为空，确认才得到 [2]。M25 |
| 11 门禁 | PASS | 上述样本和全量命令均运行，未隐藏失败或跳过浏览器项目。AC-6 的补强建议保留，脚本结果不用于评判真人听感或模型语言质量 |

### 单点变异与还原

在副本中用 `node node_modules/vitest/vitest.mjs run --project <项目> tests/<文件>.test.<后缀> --maxWorkers=1`，有过滤时追加 `-t "<过滤>"`。下表 client 用 client 项目和 tsx，唯独 client/api 用 ts。server、shared 用 unit 项目和 ts。逐次先备份原始字节，核对 `git show HEAD:<路径>`，断言唯一命中并回读注入结果。每次均在 finally 中恢复，逐字节比对和 SHA-256 核实。末列为原件及恢复后的共同摘要前缀、变异时摘要前缀。

共 29 次注入，均预期相应测试失败。26 次由目标断言捕获，M26 至 M28 仍绿。无未命中或环境失败。

| 号 | 改动 | 测试与过滤 | 退出码及关键结果 | 摘要 |
|---|---|---|---|---|
| M01 | game-state.ts:295 去掉天亮分界 | client/expired-day-vote · 自曝打断 | 1，1 failed，旧票提示仍存在，`expected <p …> to be null` | `e9fb7ee6e → d82f8a954` |
| M02 | use-game-session.ts:164 略过自曝资格复查 | client/expired-day-vote · 确认时已入夜 | 1，1 failed，submit 实际调用 1 次 | `bec2afd7d → 395018a4f` |
| M03 | api.ts:122 自曝只认 HTTP 成功 | client/expired-day-vote · 确认时已入夜 | 1，1 failed，expected { ok: true } to match object { ok: false, … } | `3f012bdca → 72745ea97` |
| M04 | api.ts:60 自曝不查序号下界 | client/api · RFC-026 | 1，3 failed，旧拒绝或成功覆盖本次结果 | `3f012bdca → 2a736c176` |
| M05 | turn.ts:67 去掉就绪期间复查 | server/expired-turn · 后播报 | 1，2 failed，done 为 0，read 实际 1 次 | `f730155b8 → 503cf341a` |
| M06 | voice.ts:27 去掉播放期间复查 | server/expired-turn · 先播报 | 1，2 failed，done 为 0 | `626f7d760 → 2b76fa8ca` |
| M07 | voice.ts:27 旧回合退出时清播放 | server/expired-turn · 先播报 | 1，2 failed，新一轮播放等待提前结束 | `626f7d760 → 26483d9ca` |
| M08 | turn.ts:43 恢复计时直接回满 | server/turn-gate · 冻结起点 | 1，1 failed，expected 1027 to be 1020 | `f730155b8 → a0d6a149a` |
| M09 | NightAction.tsx:177 允许自救 | client/playtest-ui · 女巫自救 | 1，1 failed，自救按钮仍存在 | `832f2455f → fa398a8de` |
| M10 | games.ts:204 只给当前行动者候选 | server/day-vote-visibility · 全文件 | 1，2 failed，expected null to be 'vote' | `523085d51 → 6320aa7a0` |
| M11 | use-voice-handoff.ts:24 仅看正在播放的句子 | client/app · 先收到候选和两句发言 | 1，2 failed，[ 'ready', 'blocked' ] 提前放行 | `5f2660890 → 2a73cd841` |
| M12 | App.tsx:122 忽略阻塞结果 | client/app · 结果与语音都结束才放行 | 1，1 failed，[ 'blocked', 'ready' ] 提前放行 | `4d9c6bc6d → b3e59a6cf` |
| M13 | GameFooter.tsx:301 去掉日、阶段、席位 key | client/playtest-ui · 首投切到重投 | 1，1 failed，expected 'true' to be 'false' | `8e5f152de → cfe982e6c` |
| M14 | GameFooter.tsx:313 不返回提交 Promise | client/playtest-ui · 在途不可二次 | 1，2 failed，expected false to be true | `8e5f152de → 9cc6d2bb8` |
| M15 | use-voice-handoff.ts:31 狼队也因语音阻塞 | client/turn-status · RFC-026 | 1，3 failed，[ 'ready', 'blocked' ] 暂停计时 | `5f2660890 → f94aa9e55` |
| M16 | orchestrator.ts:1278 狼票也等播放 | server/wolf-vote-handoff · 全文件 | 1，2 failed，read 未如期发生 | `82538b362 → a0176ad87` |
| M17 | use-game-session.ts:171 自曝版本固定为 1 | client/shoot · 自曝入口 | 1，1 failed，expectedVersion 断言失败 | `bec2afd7d → 233ad9d82` |
| M18 | replay-labels.ts:47 未知事件退回英文 | client/replay-i18n · 事件枚举 | 1，1 failed，expected 'SOME_FUTURE_EVENT' to be '其他事件' | `e49a31601 → df8f8e3e7` |
| M19 | ThoughtCard.tsx:25 不翻译方向 | client/replay-i18n · 推理卡 | 1，1 failed，找不到逆时针 | `1055fe2e5 → 1fdf65213` |
| M20 | snapshot.ts:413 删除替代原句 | server/replay · RFC-026 | 1，1 failed，缺替代发言「我先过。」 | `7c2b9a071 → 2f1fd118f` |
| M21 | base.ts:30 去掉警徽流定义 | server/llm/prompts · RFC-026 | 1，1 failed，缺验人计划 | `b13315c75 → 7c88c1ce1` |
| M22 | VoiceStage.tsx:168 onend 忽略手动设置 | client/voice-stage · RFC-026 | 1，1 failed，第二句提前出现 | `cb3d7b969 → 0395bd6a0` |
| M23 | VoiceStage.tsx:249 定时器忽略 speaking | client/voice-stage · 长语音 | 1，1 failed，找不到长句 | `cb3d7b969 → 7ce30203e` |
| M24 | App.tsx:245 改掉加载占位 | client/playtest-ui · 对局加载失败 | 1，1 failed，找不到「正在发牌…」 | `4d9c6bc6d → ae2fbd0eb` |
| M25 | ShootInput.tsx:37 点选直接开枪 | client/shoot · 开枪目标先确认 | 1，1 failed，expected [ 2 ] to deeply equal [] | `fae2fcde5 → 8b22a14ef` |
| M26 | schemas.ts:391 移除可选 fallbackText | server/replay · 全文件 | 0，23 passed，未检出 | `ed5ce208e → c758a8123` |
| M27 | schemas.ts:391 独立重复 M26 | shared/schemas · 全文件 | 0，9 passed，未检出 | `ed5ce208e → c758a8123` |
| M28 | snapshot.ts:414 改掉旧记录通用说明 | server/replay · 全文件 | 0，23 passed，未检出 | `7c2b9a071 → e60b022f5` |
| M29 | App.tsx:366 断开自动推进开关 | client/playtest-ui · 自动推进设置 | 1，1 failed，expected true to be false | `4d9c6bc6d → 10c5a5047` |

### 五个评审维度

| 维度 | 结论 | 证据与建议 |
|---|---|---|
| RFC 符合度 | PASS，保留 N1 | 11 项逐项核对见上，第四轮复现均通过。C-306 与 C-313 的首帧资格、补听阻塞、合法自曝和狼队并行时限能同时成立。N1 的动作降级说明仍需统一 |
| 工程与规则 | NEEDS WORK | `src/server/orchestrator.ts:1276-1283` 和 `src/client/use-voice-handoff.ts:24-31` 保留 RUL-20、23 与并行例外。未改引擎、行为协议或依赖。API-1、STYLE-6 的改进见 N2、N3 |
| 安全与可见性 | PASS，限本次差异 | `src/server/routes/games.ts:204-221,554-575,647-651` 继续按会话与本人投影返回候选和可见事件。客户端只从已有投影提取公告和本人私票，未新增日志、密钥、模型请求、原始状态或推理来源。`ThoughtCard.tsx:23` 展示结构化 reason。保持 SEC-5 和 AI-5，异常回包建议见 N2 |
| 性能 | PASS | 首屏三项通过。上轮等待近 15 秒已消失，先后两种顺序均在 50 ms 内结束。当前 `isCurrentPlayerTurn` 在就绪与播放期间每 100 或 250 ms 重读对局并执行 `stateOf`，后者重放全部事件。本次为单机内存局，若扩大并发可先量测长局成本 |
| 可维护性 | NEEDS WORK | 新夹具复用真实路由和脚本流程，旧回合等待和恢复计时有可失败的断言。建议把 P3 的解析、展开和 N2 的异常输入固化为测试，超长文件按职责拆分 |

### 非阻塞发现与未验证项

**N1 · C-317 保持开放。** `src/server/replay/snapshot.ts:403-415` 在没有替代发言时说明采用合法默认动作，`src/client/components/Timeline.tsx:76-83` 展开后仍统一声称用一句短话补位。P3 在 `tests/client/replay-i18n.test.tsx` 临时追加用例（`75797f6189b5 → a7ce17152f91`，已恢复），用 `PAYLOAD_SCHEMAS.DEGRADED.parse` 处理仅含座号的旧记录、无替代发言的投票和带替代发言的发言记录。调用真实 `buildTimeline` 后渲染，逐条点开说明。可选字段保留，旧记录已有白话原因，三条均能展开。投票的展开正文与摘要矛盾。建议按有无替代发言区分详情，用中性文字解释旧记录。此项是第四轮已登记的 Should 级文案与测试缺口，未影响本次动作和计时。

```text
$ node node_modules/vitest/vitest.mjs run --project client tests/client/replay-i18n.test.tsx --maxWorkers=1 -t R5_OBS --reporter=verbose
R5_OBS replay {"texts":["2 号发言降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐","3 号发言降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐","4 号发言降级：模型超时或调用失败，系统已用短句替代（替代发言：我过。）"],"expanded":[true,true,true],"voteDetail":"为什么降级？模型超时或调用失败，系统用一句短话补位；不是 AI 的原话。对局继续，结果不受影响。"}
Tests  1 failed | 3 skipped (4)
AssertionError: expected '为什么降级？模型超时或调用失败，系统用一句短话补位；不是 AI 的原话。对…' not to contain '一句短话'
exit=1
```

**N2 · C-318，动作响应缺少共享解析。** `src/client/api.ts:53-60,120-123` 为既有响应在客户端内联声明 `{ version, events }` 并直接比较序号。`src/shared/api.ts:83-87` 只有动作请求 schema，`src/server/routes/games.ts:648-651` 返回可见事件。沿用 RFC-008 §2.2 与 API-1，建议集中定义共享响应 schema，在解释回执前检查版本、事件信封及有关载荷，不能确认时给出提示。补齐 `tests/client/api.test.ts:22-77` 样例的时间戳并覆盖格式错误。该路由响应一直缺少共享 schema，见 RFC-008 评审和 C-69。本次已从旧路由正常回包重验 C-315，异常序号只在人工构造的替身中出现，不阻塞真实路由的验收。

P6 无文件改动，向 `ApiClient` 注入返回 HTTP 200 的本地替身。请求版本 8，返回版本 9，事件为本局本人公开 SELF_EXPOSE，只换序号。对照 `src/shared/schemas.ts:186-198` 的 `EventSchema.safeParse`，小数或字符串被客户端判成功。

```text
$ node --import tsx --input-type=module -
{"seq":9,"shared":true,"client":true}
{"seq":8.5,"shared":false,"client":true}
{"seq":"9","shared":false,"client":true}
exit=0
```

**N3 · STYLE-6。** 相对 `fd3c9f9`，`src/client/game-state.ts` 从 694 到 695 行，`src/server/orchestrator.ts` 从 1,925 到 1,927 行，`tests/e2e/game.spec.ts` 从 845 到 848 行。均已超 400 行。可分别提取投票回执、真人等待、投票浏览器场景。

**既有边界。** P4 中重投投影含本人，界面按 `GameFooter.tsx:302-309` 与 RFC-035 §2 的排除本人规则只提供 4 号。沿用索引 §8.15 第 2 项的历史记录，`src/server/project/targets.ts:34-38` 与界面名单的差异仍在。本次未变更投自己是否合法的引擎规则。

**未验证。** 未调用真实付费模型或配音，未测真机、系统读屏听感或各品牌浏览器最近两版。依 CR-021 §2 第 7 项、§5，真实模型话术只作人工观察。此轮只对提示词、脚本对局和浏览器可测行为作结论。没有因环境跳过必跑门禁。

### 收尾

全部命令结束后复查原件与副本，683 个跟踪文件摘要一致，普通状态均为空。用 `git status --porcelain --untracked-files=all --ignored` 两次比对 52,395 项，确认只有本轮安装的依赖、覆盖率、构建、对局诊断、浏览器及 101 个脚本对局产物。核对目录、HEAD、零占用进程与 675 个内部目录联接后，`git worktree remove` 退出 0。Windows 残留目录只含 `node_modules` 下的空目录与相同的内部联接。未跟随联接，核实文件数为 0 后整体移入回收站并查验原位置。路径和 Git 登记均已消失。写入评审前复核原仓库 HEAD、暂存区和文件摘要，未改实现。

## Round 6 -- 2026-12-27

**Changes requested · High。** 已按 CR-032 完整复核，原有操作与手机阅读检查通过。第三次降级与快照重叠时漏告警，原因误报和旧原因原文透传违反现行补位说明契约，阻塞 C-475 至 C-477。

### 范围与判据

核对 026 抬头和索引 §2、§3，CR-021 已接受，括号列的是修正范围，无直接 RFC 前置。按 CR-030 D64 与 CR-032 D68、D69、§8.201 的现行规格完整检查 §3 全部 11 项，覆盖 F3/5/8/9/14/19/31/60 和相邻 F69。优先按 FR-9/35/46/48、UI-5/6/8、RUL-2/20–23、A11Y-5 约束提示、真实动作与交接。原 CR-021 中真实模型话术只作人工观察。

### 补位说明的三项阻塞

按现行 §2、AC-6 与 FR-35、D69、UI-5 评审。以下编号与 010 共用，不重复计数。完整调用链、有效与失败对照、探针摘要见 [010 第十六轮](REVIEW-RFC-010.md#round-16----2026-12-27)。

- **C-475，快照期间错过连续第三次提醒。** `tests/server/stream.test.ts` 取 daySpeechProduction(15,2)，真人 2 号过麦。首位先给 202 个单字再代发，下一位也代发，Last-Event-ID 0 得 SNAPSHOT_REQUIRED 指向 40。第三位在读取快照前代发，GET 版本已为 42。带 `?after=42&version=42&snapshot=1` 恢复，第四位成功的 #43 思考、两个字和定稿都能收到，`warned=false`。重新冷开对应的连续数为 [1,2,3]。第三次改在返回超窗错误前或完成重开后，两个对照均提醒。D 组 `1 failed | 3 passed`，退出 1。`src/server/routes/stream.ts:134–145,167–181` 和 `src/server/routes/games.ts:154–169` 之间没有随快照交接已授权提醒。应同版本恢复，`src/client/components/StatusBar.tsx` 按局去重，不能按隐藏事件推算。
- **C-476，明知格式错误或证据不足却写成服务不可用。** `tests/server/batch-cancel.test.ts` 取种子 3、玩家 1、2 号首发竞选。走生产 agent 与 decide，替换 fetch。两次空正文、两次缺尾 JSON、一次普通未知异常分别记 EMPTY_CONTENT、PARSE_ERROR、UNKNOWN，三组的 `fallbackNotices` 和 `buildReplaySnapshot` 都说“服务暂时不可用”。对照 HTTP 408 正确写等待超时，失败后成功无降级。A 组包含 3 条原因断言失败，组内共 7 失败、8 通过，退出 1。`src/server/ai/agent.ts:369–394` 和 `src/server/orchestrator.ts:1436–1440` 只保留部分原因。建议使用已声明的安全白话映射 `src/shared/degradation.ts:22–32`，明确未知，测试从真实错误分类到首个提示、详情和复盘，而非只注入已分类的公告。
- **C-477，旧原因原文进入玩家响应。** 同一流测试的 setup 中，追加公开上警 DEGRADED，seat=3、reason 为合成哨兵 RAW_STACK_INTERNAL_R16。以本局会话读对局和冷开流，结果按 [状态码,含哨兵] 为 `[[200,true],[200,true]]`。F 组 `1 failed | 2 passed`，退出 1。app:257 能在页面隐藏未知值，§2 和 D69 还要求技术诊断留在服务端。建议 `src/server/project/index.ts:101–129` 与 `src/server/stream/committed.ts:85–102` 在出站时统一按白名单过滤。没有读到真实敏感内容，未观察到页面回显。

### 手机阅读、兼容性与探针

P 重新 `pnpm build` 后以 `node -` 用 Playwright 启动本机无头 Chrome，命令均退出 0。全部请求拦截，仅使用 dist/client 和合成的公开上警 GET、SSE。360×320、360×640、568×320、1440×900 各测首条和第三条。首条“2 号 · 等待超时 · 系统按规则不上警”，1 行 0 警告。第三条为 4 号相同动作，3 行 1 警告。Enter 展开、聚焦列表、End、Esc 后关闭并回到摘要。8 组 `summaryHit=true, listHit=true, inside=true, widthOK=true`。360×320 时可见高 120、内容高 209，568×320 时为 120 和 151，列表可滚动。此项只核实局内提示和焦点，其他页面以实跑组件与 E2E 为准。

对应反向验证各自退出 1。M05 去掉不上警的实际动作标签，app:248 红 1/19。M06 回退成短句警告，app:249、325 红 2/19。M07 取消算成功，batch-cancel:56 等 5/10 红，三次失败被重置。M08、09、15 分别去掉原文序号、强断旧记录动作、去掉系统来源，replay-sources:132、268、121 等红 7/20、1/20、8/20。M03、04 拦住冷开及恢复，stream:1501 和 stream-recovery:151 等红 1/32、5/7。上述断言全部恢复为绿。未将这些针对旧退化的断言算作覆盖 C-475–477。

### 全部验收与测试计划

| AC | 结论及会打红的断言 |
|---|---|
| 1 | 通过。playtest-ui:304 验女巫本人中刀无解药按钮，仍有不能自救的说明、毒药和不用药 |
| 2 | 通过。day-vote-visibility:14、32、95 对照 3、7 号未轮到、死亡、已投、普通和重投的真实候选。app:387–末尾 检查先到票、换句、语音出错、快进、静音、关闭弹窗的两种顺序。playtest-ui:86、148 检查改选、弃权、确认一票与回执，expired-day-vote 检查跨日清票。voice.spec:157 和后续用例验手机听完交接及狼队并行，wolf-vote-handoff 与 turn-gate 把守原截止 |
| 3 | 通过。shoot:232、271 断言发出自曝和拒绝提示。expired-day-vote:53 验入夜后不发和 HTTP 200 内规则拒绝，expired-turn 验旧等待退出。Chrome 语音积压中自曝仍能转夜 |
| 4 | 通过。replay-i18n:13 校验竞选、狼聊和未知事件的中文兜底 |
| 5 | 通过。replay-i18n:19、75 检查预言家、顺逆时针、日期与阶段，不显示内部枚举或第 N 步，旧记录无时间依据不借未来日期 |
| 6 | 失败，C-475–477。app:174、229、257、307 的首次提示、警告一次、Esc 和焦点，replay-i18n:42、83 的展开，replay-sources:43、101、263、299、392 的来源、默认票、旧格式与结构校验，batch-cancel 的采纳清零。M05–09、15。另检上警、真相、重连与实际回复分类 |
| 7 | 通过。llm/prompts:516、523 的原文约束要求警徽流是接下来一至两晚验人计划，引用证据并避免模板句。project 与 inject 判断输入可引用范围。真实模型话术效果未抽样 |
| 8 | 通过。voice-stage:85 的自动换句及关闭后停住，playtest-ui:348 的默认选中与关闭设置 |
| 9 | 通过。game.spec:157、169 分别延迟对局 GET 和 App 脚本，等待中能读到发牌提示。playtest-ui:327 检查首次失败不只剩占位 |
| 10 | 通过。shoot:52、71 首击仅确认，取消零提交，确认有目标，放弃无目标 |
| 11 | 命令全部通过，AC-6 组合回归缺失。核对同轮完整命令的实际输出。§026 的既有浏览器、服务端、组件用例均执行。新增失败路径仍需可检出退化的自动回归 |

上轮没有未关闭的阻塞项。C-314–316 由跨日票、自曝和旧等待用例复验。旧 C-317 的补票与短句文案、可选字段和通用缺证解释已由 replay-sources、replay-i18n 覆盖。C-318 的模拟小数或字符串序号仍应补共享响应校验，现行真实路由所发序号未见异常。

### 同版独立验证

待审 `2edcbae15c4509e7759a62b66d99c86fd120d201`。独立评审上下文在 `codex/five-role-playtest-plan` 核过全部 55 个文件差异，原库普通状态和暂存区干净。原库路径、三个独占树路径、文件与索引摘要、环境、完整命令及原始输出、逐项注入与字节恢复见本轮共用的 [010 Round 16](REVIEW-RFC-010.md#round-16----2026-12-27)。这里引用的是同一次针对三个 RFC 的实跑。

A 先跑 `pnpm exec vitest run` 指定 16 文件，261 通过。初次 `pnpm verify` 因离线导入的 Python 和 FFmpeg 路径问题退出 1，工程 7 红。为当前进程指定本机工具后，`HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42 --out=<根>\self` 为 10 成 0 败。完整重跑 `pnpm verify` 退出 0，客户端 664、单元 1734、工程 90、Chrome 首屏 3、E2E 145 全过，类型、静态、格式、构建均 0。引擎含子目录覆盖行 97.08%、分支 89.95%。`node scripts/verify-skills.mjs` 和 `node scripts/trace-check.mjs .` 均 0，后者 15 个警告。

P 以 `node node_modules/vitest/vitest.mjs run <单个测试文件>` 无名称过滤做每项反向验证。15 文件定向组在变异前、变异后和额外测试恢复后均为 `230 passed (230)`，退出 0。额外行为用例单文件 `-t '^RC-'`，逐处原字节复原。符合 SUBAGENT-REVIEW §3 双副本条件，未重复第二次全量。收尾前原库、A、P 的 877 文件与索引摘要一致，无补丁或额外输入。三个副本均已按约定收回。按 game + web app 审查。主机、商店、手柄、实时帧率、账号、离线同步与多人权限 N/A。未测实体手机、其他浏览器、真实模型和云端听感。

### 五维结论与建议

| 维度 | 判定 | 证据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | 026 §2、AC-6 的连续提醒与原因仍有失败，AC-11 需要补足对应断言。原本的投票、交接、猎人、用药、自曝等路径实跑通过 |
| 规则 | FAIL | UI-5、D69 见 C-475/476。按 D64、RUL-22 核对投票截止与手动快进，未见本轮引擎规则改动 |
| 安全 | FAIL | C-477。普通响应必须只提供已授权的脱敏说明。F 组九席投影、旧误标与实时断点对照未发现查验和药的越权提示。语音 M14 另证系统记录不会直调角色播报 |
| 性能 | PASS | 首屏三项和 Chrome 场景通过，恢复重试有上限，十组模拟回包两版均 16 次，无额外模型请求。保留同版核实授权状态，避免另拉整局。真实模型性能不作结论 |
| 可维护性 | NEEDS WORK | `src/shared/degradation.ts:78–174` 与 ARCH-2 口径相冲突，详见 RFCS §8.216。建议将原因白名单与展示文案职责分开，避免从多处猜测补位原因 |

测试策略中真实话术观察、真实网络与语音结果未验证。上述人工限制与 010 的延迟样本独立。

## Round 7 -- 2026-12-27

**Changes requested · High。** C-475 至 C-477 原复现均通过双向验证。AC-6 仍有两组阻塞。跨夜补位的日期与原操作不一致，狼聊动作被拒后错误归因为等待超时或服务故障。

### 范围和共用实跑

全新上下文，未参与实现。分支 `codex/five-role-playtest-plan`，待审 `7c51e12649247993640321a21dd11d986e497044`。抬头和索引确认按 CR-021 修正过往交付，无直接 RFC 前置。沿用 D64、D68/69、FR-9/35、F19、RUL-22、SEC-5/6、UI-5/8。对照上轮 `2edcbae`、流程同步 `799a09e`、报告 `4a1be66` 及 §4 文件清单，复核流、投影、重选、账本、局内展示、回放和相邻操作。D 级 game + web app，未引用 C 级证据。

同一评审者亲自运行的 [010 第十七轮共用实跑](REVIEW-RFC-010.md#本轮直接实跑与共享依据)、[变异 M6–11、15、16、18](REVIEW-RFC-010.md#反向探针) 和同轮双副本收尾用于本轮。`pnpm verify` 与离线 10 局均退出 0，含 Chrome 首屏、手机视口、播报和回退。两树用途、输入摘要、原始输出、失败与恢复各见该节。新故障使用生产投影、SDK 本地替身、客户端提示数据与复盘数据核对，没有在手机实机逐帧重演。未测真实模型、真实配音话术或其他浏览器。

### 旧项复验及新阻塞

- **C-475 原路径关闭。** 实际超窗恢复时，错误帧为 40，第三次失败在 GET 之前落盘到 42，仅补回 #42 的提醒和 #43 的新发言，不重播 #41。将第三次失败移到错误前、快照后或重开后，四例均显示 warned。M6、7 打红 `stream:1751` 与 `stream-recovery:641`，分别为缺补发、缺可见提醒。M18 在最后一次快照失败后仅连 4 次，:842 预期 5。恢复后通过。
- **C-476 原公开路径关闭。** 种子 3、2 号竞选首发，真实 SDK 只代替 fetch。空回复、格式错和未知错误分别两次、两次和一次请求，#27 系统发言、#28 独立公告。局内和复盘分别为“没有收到内容”“回复格式不对”“原因未知”。对照 408、503 及 500 后成功。M8 在 `batch-cancel:115` 三项 reason 失败，恢复后通过。私密狼聊另见 C-480。
- **C-477 原路径关闭。** 普通 GET、冷开原始响应均 200，原因归 unknown，合成哨兵均消失。预言家和女巫旧误标按九席验证实时、续传、刷新、投影，仅本人收到收窄后的说明。M9、10、15 分别打红 `stream-privacy:201/253`，M11 在 `stream:1865` 检出原错因，M16 在 `night-visibility:275` 等六项检出私密原文，恢复后通过。
- **C-479 · 白天决定被标到次夜。** 具体引擎序列见 [013 第八轮](REVIEW-RFC-013.md#round-8----2026-12-27)。玩家 6 首夜出局，白天 5 被放逐后默认不开枪，或 2 当选警长后自曝并默认撕徽。GET 普通视图交给 `buildEventTimes → fallbackNotices`，#63、#48 详情分别为“第 2 夜 · 猎人开枪”“第 2 夜 · 警徽移交”，账本和复盘均为第 1 天。另让玩家 2 在竞选时自曝，5 首夜死亡后跳过遗言，默认不开枪。此时 #30 私密故障在普通局面无提示，回放却归第 2 天。`src/client/degradation.ts:72–76` 的非发言用公告序号，`src/server/replay/fallback.ts:223–235` 未处理内部枪权名与转夜同时发生。按 UI-8 以核实过的原事件归档，保留授权，不能简单把所有夜间记录提前一日。
- **C-480 · 狼聊拒绝误报。** [010 第十七轮 R17-chat](REVIEW-RFC-010.md#本轮阻塞与复现) 以种子 3、玩家 1、两个成功解析的 kill 请求重演。实际因狼聊不接受该动作而拒绝，4 号 #2 的局内和复盘都称“等待超时或服务暂时不可用”。先拒绝再空回包时最终标签准确，较早的拒绝仍未出现在账本。HTTP 408 也只得到模糊原因。`src/server/orchestrator.ts:1950–1998` 应保留已发送超时和拒绝标志，优先使用最后可证实的分类。按 D69 和 UI-5 补首个提示与展开、回放同时断言，不扩大非狼权限。

### 逐条验收与测试计划

| AC | 本轮结论及断言 |
|---|---|
| 1 | 通过。playtest-ui:304 自己中刀无自救，仍有禁救说明、毒药及不用药 |
| 2 | 通过。day-vote-visibility:14、32、95 验 3/7 号先获候选，重投、已投与死亡限制。app:387 起验换句、静音、快进、弹窗及资格衔接，playtest-ui:86、148 约束一次确认与回执。expired-day-vote、voice.spec、wolf-vote-handoff 和 turn-gate 分别检查跨日、补听、并行及原时限 |
| 3 | 通过。shoot:232、271 和 expired-day-vote:53 查最新版本、自曝拒绝及失败提示，expired-turn 与 Chrome 约束旧等待不能代投 |
| 4 | 通过。replay-i18n:13 核对竞选、狼聊及未知事件中文回退 |
| 5 | 通过原推理展示。replay-i18n:19、75 核对角色、方向、日期和阶段，不用第 N 步。补位说明另见 AC-6 |
| 6 | 失败，C-479、480。app:174、229、257、307 与 replay-i18n:42、83 检查首次提示、三次提醒、焦点和展开，replay-sources:43、101、263、299、392 验新旧来源、默认票与未知。以上三项原缺陷已有反向断言，新增组合缺少保护 |
| 7 | 通过。llm/prompts:516、523 验警徽流为查验计划及引用原话、去模板化，project 和 inject 约束证据范围 |
| 8 | 通过。voice-stage:85 验自动推进和关闭后停住，playtest-ui:348 验设置状态 |
| 9 | 通过。game.spec:157、169 分别延迟 GET 与 App 代码，检查发牌提示，playtest-ui:327 验失败结束等待 |
| 10 | 通过。shoot:52、71 首击确认、取消零提交、开枪目标及放弃无目标 |
| 11 | 命令全部通过。AC-6 新增失败路径尚需回归，真实话术观察未验证 |

### 五维结论与建议

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-6 的标签与原动作日期仍不一致，按 C-479、480 复验 |
| 规则 | FAIL | D69、UI-5、UI-8。建议保留请求错误与动作拒绝两个不同证据 |
| 安全 | PASS | 授权与旧值实测通过，新增日期校正应保持现有可见范围 |
| 性能 | PASS | 既有首屏、浏览器及单局检查通过，无本轮新增持久化查询。保留警告按局去重 |
| 可维护性 | NEEDS WORK | 狼聊与普通决定分类分散，建议复用已核验的原因。ARCH-2 历史差异按 §8.216。C-317 旧补票说明由 replay-sources、replay-i18n 覆盖。C-318 的异常模拟序号仍为非阻塞契约建议，未观察到真实路由产生该值 |

未发现需要新增玩法决定的分支。C-481 的新发言中间态归 010，未据此扩大 026 的验收项。

## Round 8 -- 2026-12-27

**Changes requested · High。** C-479 和 C-480 原路径已通过双向验证。AC-6 尚有两处阻塞，已返回的狼聊回复在重启时过期会漏掉补位提示和复盘记录，首夜开场前的狼聊故障详情还会显示“时间未知”。

### 范围和亲自实跑

全新独立上下文。分支 `codex/five-role-playtest-plan`，版本 `e89d9d839151c8aae933c248d05c793b9f018f85`，CR-021 既有交付修正，无直接 RFC 前置。自 `7c51e12` 对照 §4、010 §8.27 和 013 §8.14 追到权限、真实模型调用入口的本地替身、状态、故障账本、恢复、局内和回放。按 D64、D68/69、FR-9/35/46、F19、RUL-22、SEC-5/6、UI-5/8 与 §8.215–217 的既有裁决。

D 级窄复核，game + web app。本人同版实跑的版本核对、原始输出、适用范围和环境见 [010 第十八轮共用实跑](REVIEW-RFC-010.md#第十八轮共用实跑)，变异、恢复见 [同轮探针](REVIEW-RFC-010.md#第十八轮反向探针) 与该轮收尾。C 级同版引用无。独立全量、首屏、Chrome 145 项、脚本十局和两树专项均退出 0。下列失败为评审临时用例。无付费调用，未验证真实模型话术、其他浏览器和实体手机。

### 旧项关闭与新增阻塞

- **C-479 关闭。** [013 第九轮](REVIEW-RFC-013.md#round-9----2026-12-27) T 的 #60/63、#45/48 为首日枪权与撕徽，局内日期第 1 天，新一夜第 2 夜。#27/30 为自曝后首夜枪权，回放归首日，普通视图无私密提示。M1–5 分别打红真相、局内、回放、重复与错席断言。
- **C-480 关闭原分类。** W = tests/server/orchestrator-wolf-ready.test.ts。W:575–662、712、745、753 与 R18E 恢复双拒绝、拒绝后空、408、拒绝后 408、重选成功、取消及未发送。系统按实际事件解释，技术原因不出站。M6–9 验误报、标志、取消与主动中断。M15、22、23 涉及私密总线及已落盘权限，原版 H 合格，建议固化补测。
- **C-482 阻塞。** 见 [010 第十八轮 R18A、I](REVIEW-RFC-010.md#第十八轮阻塞与最小复现)。4 号回复真实返回，准备提交前中断。以原时限到点或阶段到点重进，仍未采纳或重复请求，却没有任何获权说明、回放或连续计数。提前 1 ms 恢复、实际写入时才过期则三处均有依据。按 D69、FR-35/46、UI-5、AC-6，在删除过期原话前保留一次性的超时结果。不得将未发出请求也算成失败。
- **C-485 阻塞。** UI-8、§2、AC-6。R18G 在 tests/server/llm/wolf-chat-restart.test.ts 使用 `table('NIGHT_WOLF_CHAT',1)`、种子 3、真实引擎、SDK 本地响应。4 号先返回两次 kill，8 号正常开场。实际 #1 GAME_STARTED、#2 DEGRADED（wolves，NIGHT_WOLF_CHAT）、#3 WOLF_CHAT_POSTED。1 号通过 project 获得 day=1、phase=NIGHT 和 #2 狼队故障，回放为 1/NIGHT_WOLF_CHAT。按 App.tsx:175–177 用 buildEventTimes(view) 调用 fallbackNotices，#2 为“时间未知 · 狼队讨论”，#3 却是“第 1 夜”。改为 4 号先正常发言、8 号失败时 #4 故障正确显示“第 1 夜”。非狼 2 号无提示。R18G:420 一败两过，退出 1。R18E 的五类开场故障也都有此现象。
- `src/client/event-date.ts:34–55` 的 openingWolfSeq 只识别已发言或准备，`src/client/app-helpers.ts:151–163` 从那条才校时，`src/client/degradation.ts:72–77` 保留了更早的未知时间。W 的主分类用空 Map，未覆盖给真实投影标时间。建议只在同局获权、明确可证首夜的条件下校准私密补位。保留旧片段没有日次依据时的未知回退，不扩大其他席位权限。

### 逐条验收

| AC | 本次断言与结果 |
|---|---|
| 1 | 通过。playtest-ui:304 不显示自救，有禁救提示，毒药和不用药仍可选 |
| 2 | 通过。day-vote-visibility:14、32、95 验 3、7 号资格及重投限制。app:387 起、playtest-ui:86、129、143 验语音、阻塞、换轮与确认一次。expired-day-vote、voice.spec、turn-gate、wolf-vote-handoff 验跨日、补听、并行与原截止点 |
| 3 | 通过。shoot:232、271、expired-day-vote:53 与 voice.spec:185 验最新版本、拒绝可读、自曝成功且无代投 |
| 4 | 通过。replay-i18n:13 验事件中文与未知兜底 |
| 5 | 通过原推理展示。replay-i18n:19、75 核对角色、方向、发生日次与阶段。补位提示单列 AC-6 |
| 6 | 失败，C-482、485。app:174、229、257、307，replay-i18n:42、83，replay-sources:43、159、263、299、392，W:575–662 核对首次、第三次、授权、来源与默认票。缺上述中断后和开场前的永久断言 |
| 7 | 通过。llm/prompts:516、523 验警徽流为验人计划、引用与去模板化，project 与 inject 验来源 |
| 8 | 通过。voice-stage:85 与 playtest-ui:348 验默认自动推进，关闭后停住且显示设置 |
| 9 | 通过。game.spec:157、169 分别延迟 GET 与 App 代码，playtest-ui:327 验失败结束等待 |
| 10 | 通过。shoot:52、71 验第一次点击只弹窗、取消不提交、确认目标准确 |
| 11 | 所列命令通过。AC-6 两条新增回归仍缺，真实模型人工观察 unverified |

### 五维结论与建议

| 维度 | 结论 | 具体依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-6 缺补位及可证日期，按 R18A、I、G 补回归 |
| 规则 | FAIL | D69、UI-5/8。记录一次实际超时，说明与原动作日期一致 |
| 安全 | PASS | 非狼不获知开场故障。保留 W、H 的普通视角和同号断点对照 |
| 性能 | PASS | 首屏、脚本对局与浏览器通过。日期处理沿用现有遍历，无新增接口 |
| 可维护性 | NEEDS WORK | 空 Map 掩盖时间错误，建议复用 App 的投影与时间组合。超长文件见 010。保留 C-318 对异常序号校验的非阻塞建议 |

C-483、484 分别涉及服务端诊断标志和逐字流终稿，见 010。未改动玩法或提出新的规则取舍。

## Round 9 -- 2026-12-27

**Changes requested · High。** C-482 与 C-485 原场景均已双向核实。新增阻塞 C-489，模型已经两次给出不合规则的动作或格式错误的回复，系统代发在写入前中断，原时限到点后局内和复盘却都显示“等待超时”。

### 范围与亲自实跑

全新独立上下文。分支 `codex/five-role-playtest-plan`，版本 `fb5ec76afadd01eb1aebd1ea9b7875d3751eccc0`。CR-021 的既有交付修正，无直接 RFC 前置。核对 026 §4、010 §8.28、D64、D68/69、FR-9/35/46、F19、RUL-22、SEC-5/6、UI-5/8。对照上版 e89d9d8 和索引 §8.215–218，追到决定、结果、授权投影、首夜日期与复盘。

game + web app，D 级窄复核。详见本人[本版环境、实跑、原始输出及不适用项](REVIEW-RFC-010.md#第十九轮共用实跑)、[变异与恢复](REVIEW-RFC-010.md#第十九轮双向复核及探针)、[双副本核验与收尾](REVIEW-RFC-010.md#第十九轮五维结论与收尾)。仅 C 级允许的同版引用无。全量、首屏 3 项、Chrome 145 项、脚本十局和恢复后 18 文件 320 项均通过。下面的行为缺陷由临时合成回归确认。未调用真实模型或付费云配音，未测真实话术、其他浏览器和实体手机。

### 旧项双向复核与新增阻塞

- C-482 关闭原漏报。R18A、I 各 7 过，4 号开场请求已返回，写前中断后在模型或阶段截止点恢复，获权说明仅一次，连续 1，回放对应 #2。提前 1 ms 及写后到期只保留真实发言。M01–03 分别破坏定时、读取和恢复，得到 3、2、3 个漏报。M11、17、18 验已准备、取消及未实发不误报。狼聊收尾再派问题另见 010 C-486。
- C-485 关闭。R18G 原三例和 R19F 五种日期对照通过。首夜首条 4 号故障 #2、后到 8 号故障 #4 与回放均为第 1 夜，非狼 2 号无提示，无证旧片段不借首夜。M08 撤回 event-date 后 agent-decision:366 三例时间未知，恢复后通过。M09、10、13 核实同号私密、冷开、断点与实时权限。
- **C-489 阻塞。** 见 [010 第十九轮复现](REVIEW-RFC-010.md#第十九轮阻塞与复现)。R19D、L 在 tests/server/llm/wolf-chat-restart.test.ts 临时添加。种子 3，玩家 1，警上 2 号两次 kill 均不合规则或两次 SCHEMA_ERROR，均及时完成。系统 SPEECH 写入前中断一次，时间推进至 3999/4000/4001 ms 后重进。原版和 3999 ms 分别写明“这个动作不合规则”“回复格式不对”，4000/4001 ms 的 #28 局内详情和回放均改成“等待超时”，每组两败两过，退出 1。R19G 早期夹具错在非流式回复，已由 L 分别控制两种响应。依据 D69、NFR-16、UI-5 与 AC-6，要保留已经核实的最终失败原因。不要把等待补位提交的时间当作等待模型的时间。
- 010 C-487 为服务端拒绝账本，C-488 为前一席流式补发。010 C-486 还会让收尾超时后多一次实际请求。未把三者当成 026 独立的文案错误。

### 逐条验收

| AC | 本版测试、退化断言及结果 |
|---|---|
| 1 | 通过。playtest-ui:304 隐藏女巫自救并说明原因，毒药与不用药仍在 |
| 2 | 通过。day-vote-visibility:14、33、93 验 3、7 号并行资格与重投。app:434–460、playtest-ui:85、129、143 验播报、弹窗、改选、弃权、回执和切换。expired-day-vote、turn-gate、wolf-vote-handoff、voice.spec:157、211 验失效、只确认一次与原截止点 |
| 3 | 通过。shoot:232、271、expired-day-vote:53 与 voice.spec:185 验最新版本、可见拒绝、自曝成功、进入夜间且无代投 |
| 4 | 通过。replay-i18n:13 验中文事件与未知兜底 |
| 5 | 通过。replay-i18n:19、75 验角色、方向、发生时间与旧记录不借未来日期 |
| 6 | 失败 C-489。app:174、229、257、307、replay-i18n:42、83、replay-sources:102、159、238、299、392、agent-decision:357–366 校验首见、默认动作、旧记录、计数与首夜。缺最终失败已知、系统补位尚未写入的原因保持断言 |
| 7 | 通过。llm/prompts:516、523 验警徽流代表验人计划，引用与减少模板化，project 和 inject 验可引用来源 |
| 8 | 通过。voice-stage:85 与 playtest-ui:348 验默认自动切换、关闭后停留和设置可见 |
| 9 | 通过。game.spec:157、169 分别延迟 GET 和 App 代码，playtest-ui:327 验失败时结束等待并报错 |
| 10 | 通过。shoot:52、71 核对首次只弹窗、取消不发、确认只交目标 |
| 11 | 自动化命令通过，AC-6 的新增中断回归仍缺。测试计划中的真实模型人工观察 unverified |

### 五维结论和建议

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-489。补两种失败原因与有效回答写前过期的对照 |
| 规则 | FAIL | D69、UI-5 要求真实原因。src/server/ai/decision-delivery.ts:37–53、68–75 与 orchestrator-deadline.ts:143–150 应分开处理已定失败和有效答复过期 |
| 安全 | PASS | 首夜非狼对照、实时、同号双来源权限通过。保留现有出站核验 |
| 性能 | PASS | 本项的首屏、浏览器及日期处理通过。另见 010 C-486 对实际调用次数的影响 |
| 可维护性 | NEEDS WORK | 建议把模型分类、授权投影、日期和回放联测。沿用 C-318 对异常动作回执的非阻塞建议 |

## Round 10 -- 2026-12-27

**Changes requested · High。** C-489 的原写前问题通过正反验证。新增 C-491，系统已经代发却可能找不到故障说明，连续降级提醒既会漏报也会误报。

### 第十轮范围与亲自实跑

独立新上下文，未参与实现。分支 `codex/five-role-playtest-plan`，原状态 Implemented，待审 `da577ca04522617e056b7793e4827a73b3948d08`，上版 fb5ec76 为祖先。按 026 §4 与 010 §8.29 核实差异，026 为 CR-021 既有交付修正，无直接 RFC 前置。D 级窄复核，受影响的是 AC-6 的故障解释、计数、结果与回放。按 D64、D68/69、FR-9/35/46、F19、RUL-22、SEC-5/6、UI-5/8 查至模型请求、提交、观察者投影和复盘。

game + web app。本次本人同一版本的[环境、命令与原始输出](REVIEW-RFC-010.md#第二十轮共用实跑)、[变异和恢复](REVIEW-RFC-010.md#第二十轮双向复核及探针)、[双副本核对与收尾](REVIEW-RFC-010.md#第二十轮五维结论与收尾)集中记录在 010。**本版引用（仅 C 级）无。** 全量 674、1904、124 项，Chrome 首屏 3 项、端到端 145 项，脚本十局及恢复后专项 411 项通过。未测真实模型话术、云配音、实体手机、其他浏览器和读屏听感。纯网页回合制、匿名单人，无商店认证、帧预算、手柄、存档迁移、账号资源、SEO、离线同步或关系库迁移检查。

### 第十轮双向核查与阻塞

- C-489 关闭原场景。R19D/L 分别 4 过。警上 2 号两次非法或两次 SCHEMA_ERROR，在代发**写前**中断，3999/4000/4001 ms 和连续运行均只提交一次短句，#28 的局内与回放详情分别是“这个动作不合规则”“回复格式不对”。M07/08 去到期分类保留或恢复时不读分类，decision-reentry:184 变 timeout。M33、34 直接跑原场景，wolf-chat-restart:425、435 各两败，恢复后各 4 过。
- **C-491 阻塞。** [完整复现、位置和断言](REVIEW-RFC-010.md#第二十轮阻塞与复现)。种子 3、玩家 1，同会话 POST /play，2 号两次动作不合规则或格式错误。在 #27 已存、#28 故障未存时抛错一次，4001 ms 后再进。R20G 的 GET 仍有系统署名，丢失原因、提示和复盘故障，第三席已正常发言。写完故障、未写结果时则有原因却少连续值。两种成功对照同样可丢结果关联。R20A 三败三过，R20G 八败八过。
- R20F/L 分别检查告警的两个方向。种子 3、玩家 1 并行上警，2、3、4 号连续失败，2 号默认不上警或故障刚写入时中断，10 ms 再进只算两次，没有提醒。2、4、5 号失败而 3 号上警成功，3 号成功或理由刚落时中断，10 ms 后补发连续值从 [1,1,2] 变为 [1,2,3]，误触发提醒。各两败三过。中断移到动作写前或结果写完后均正常。
- 010 的 C-490 另有狼聊超时后重新请求，未单列为本 RFC 新的文案问题。无新增产品裁决。

### 第十轮逐条验收

| AC | 实测依据与退化断言 |
|---|---|
| 1 | 通过。playtest-ui:304 验刀口是自己时无解药、说明不能自救，毒药和不用药仍可选 |
| 2 | 通过。day-vote-visibility:14、33、93 验 3、7 号资格、候选和重投。app:434–460、playtest-ui:85、129、143 验语音和弹窗、仅确认一票、弃权与切轮。expired-day-vote、turn-gate、wolf-vote-handoff、voice.spec:157、211 验失效及原截止点 |
| 3 | 通过。shoot:232、271、expired-day-vote:53、voice.spec:185 验最新版本、自曝成功入夜无代投及失败可见 |
| 4 | 通过。replay-i18n:13 验中文事件及未知兜底 |
| 5 | 通过。replay-i18n:19、75 验角色、方向、日次与旧片段不借用未来日期 |
| 6 | 失败 C-491。app:174、194、229、257、replay-i18n:42、83、replay-sources:43、159、238、263、299、392 与 R19F 验默认动作、首见、旧记录与日期。M13–15 验权限。现有用例漏掉生效动作或明细刚落之后中断的 F/L 双向告警和 G 提示 |
| 7 | 通过。llm/prompts:516、523 约束验人计划、引用与去模板化，project 和 inject 验可引用来源 |
| 8 | 通过。voice-stage:85、playtest-ui:348 验播完自动切换、关闭后停留和设置 |
| 9 | 通过。game.spec:157、169 分别延迟 GET 和 App 代码，playtest-ui:327 验失败显示错误 |
| 10 | 通过。shoot:52、71 验第一次只确认，取消不发，确认提交所选目标 |
| 11 | 自动化命令均通过，AC-6 上述场景缺永久回归。测试策略所列真实模型人工观察 unverified |

### 第十轮五维结论

| 维度 | 结论 | 发现及建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-491。局内和复盘应能核对同一次失败，成功后重新计算连续值 |
| 规则 | FAIL | UI-5、D69、AI-7。src/server/orchestrator.ts:873–984、1094–1147、1402–1512 分步保存，建议动作生效同时保留可恢复结果 |
| 安全 | PASS | 实测同号双来源、实时和重连均按权限过滤。继续保留非狼对照 |
| 性能 | PASS | 本项首屏与交互检查通过。010 的额外狼聊请求见 C-490 |
| 可维护性 | NEEDS WORK | 将 F/L 两个方向与 GET、回放联测固化。保留 C-318 对异常回执的建议 |

## Round 11 -- 2026-12-27

**Changes requested · High。** C-491 原写后路径已闭环。中断后若玩家先操作再恢复狼聊，可能丢失一次已确定的超时说明。并行上警在注入主动取消和中断后可能多报超时并误触第三次告警。

### 第十一轮范围与实跑

独立新上下文，未参与实现。`codex/five-role-playtest-plan` 分支，评前 Implemented，待审 `ab371dbad205967a28a6e47343c1488e09fba1ae`。上轮 da577ca 为祖先。026 属 CR-021 已交付修正，无直接 RFC 前置。核对 §4 第十轮后记录、010 §8.30、索引 §8.201 及 215–220。本次 D 级窄复核，重点为 AC-6 和相邻的权限、告警、终局。对照 D64、D68、D69、FR-9/35/46、F19、AI-7、RUL-22、SEC-5/6、UI-5/8 和 TEST-STRATEGY.md:926–944。沿用既有裁决。

本人在相同副本与环境的[全量命令及证据](REVIEW-RFC-010.md#第二十一轮共用实跑)、[双向探针](REVIEW-RFC-010.md#第二十一轮双向复核及探针)、[收尾](REVIEW-RFC-010.md#第二十一轮五维结论与收尾)记录在 010。**本版引用（仅 C 级）无。** 全量 674、1942、124 项，Chrome 首屏 3、端到端 145 项，脚本十局、恢复后专项 460 项通过。game + web app，纯网页回合制、无账号。商店认证、实时帧率、手柄、存档迁移、账号资源、SEO、离线同步和数据库迁移 N/A。真实模型话术、云配音、实体手机、读屏听感和其他浏览器未验证。

### 第十一轮双向复核与阻塞

- **C-491 关闭原路径。** R20G、A 分别 16、6 过，双非法与双格式错误的系统短句均保留该次故障，GET、补发和回放一致。R20F、L 各 5 过，三次连续默认触发一次提醒，中途成功则 [1,1,2]。撤掉故障或结果后 M05–08、18–21 对应 G:79、95、F:125、H:67、Q:571、R:423、430 命中版本、unknown、漏报和误报断言，全部恢复后重做原样本通过。文件代号见共用探针表。
- [阻塞项原始路径、断点和观察值](REVIEW-RFC-010.md#第二十一轮阻塞与复现)。**C-492** 在狼玩家 1 的 4 号队友收尾超时后，追加故障前或记账前注入一次中断，玩家先按准备或发新消息再恢复，#6 的 TIMEOUT 不在提示与回放中。R21H、Q 各有两项漏提示。故障写后仍可能重问的部分归 010。请求中或重进后操作的对照均保留故障。`src/server/ai/decision-delivery.ts:232–268`、`src/server/store/meta-store.ts:77–86` 清除了待结算状态。
- **C-493** 在 7、8 号两次最终失败之后，9 号实发一次且已取消。取消记录写前中断，3999 ms 恢复正常，4000、4001 ms 在原 #27、29 以外多出 #31 等待超时。R21F 两败三过，P 四败八过，含 9 号写后正常对照。`src/server/ai/decision-delivery.ts:40–79` 过期时未保留取消状态。取消通过外部信号注入，按 §2 对仅有取消的处理及 010 §2.4、§6 核验。未发现普通玩家可取消单个 AI 的操作。
- 连续运行对照未观察到上述故障。C-494 需要替身在内存写入成功后再报错，仅为建议，不认定为本 RFC 入口缺陷。

### 第十一轮逐条验收

| AC | 实测与退化断言 |
|---|---|
| 1 | 通过。playtest-ui:304 验自身刀口无解药、说明不能自救，毒药与不用药仍可选 |
| 2 | 通过。day-vote-visibility:14、33、93 验 3、7 号首帧资格、候选与重投。app:434–460、playtest-ui:85、129、143 验语音和弹窗、弃权、重选及只提交一次。expired-day-vote、turn-gate、wolf-vote-handoff、voice.spec:157、211 核对失效与原期限 |
| 3 | 通过。shoot:232、271、expired-day-vote:53 和 voice.spec:185 验最新版本、自曝入夜无代投、被拒仍可见 |
| 4 | 通过。replay-i18n:13 验中文事件和未知兜底 |
| 5 | 通过。replay-i18n:19、75 验角色、方向与日次，旧记录不借未来日期 |
| 6 | 失败 C-492、493。app:174、194、229、257，replay-i18n:42、83，replay-sources:43、159、238、263、299、392，M11、12、14 验来源、默认及旧记录。缺上述断点的永久回归 |
| 7 | 提示词断言通过。llm/prompts:516、523 检查验人计划、引用具体证据和降低模板重复，project 与 inject 约束来源。真实模型观察 unverified |
| 8 | 通过。voice-stage:85、playtest-ui:348 验默认播完切换与关闭后停留 |
| 9 | 通过。game.spec:157、169 验延迟 GET 和入口代码时发牌等待，playtest-ui:327 验失败显示错误 |
| 10 | 通过。shoot:52、71 验先确认、取消不发、确认才提交 |
| 11 | 自动化全量通过，新增反例未入库，测试计划中的真实模型人工观察 unverified |

### 第十一轮五维结论

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-492、493。按实际故障与取消分别核对局内、补发与复盘 |
| 规则 | FAIL | FR-35/46、D69、UI-5。保留已知结果，取消不应推算等待超时 |
| 安全 | PASS | 本版逐席、异会话与诊断隔离通过，M14 命中私密故障补发。继续按原知情范围过滤 |
| 性能 | PASS | 本 RFC 的首屏与交互通过。额外狼聊请求在 010 C-492 单列 |
| 可维护性 | NEEDS WORK | 将获权提示与故障序号、连续值、回看联测，加入 H、Q、P 的边界，保留 C-318 的异常回执建议 |

## Round 12 -- 2026-12-27

**Changes requested · High。** 旧的狼聊请求超时及并行取消问题已经按原样本双向核实。还有两种服务端写前中断会让玩家和复盘都查不到已过期的决定，阻塞 AC-6。

### 第十二轮核查范围与实跑

独立新上下文，未参与实现。评前 Implemented，分支 `codex/five-role-playtest-plan`，待审 `c84e49c7092a82f485ed2ebf5f819365a99bc714`。上轮 ab371db 为祖先。026 属 CR-021 交付修正，无直接 RFC 前置。核对 §4 第十一轮后记录、010 §8.31、索引 §8.201、215–221。按 D64、68、69、FR-9/35/46、F19、AI-7、SEC-5/6、RUL-22、UI-5/8 及 TEST-STRATEGY.md:926–944 做 D 级窄复核，覆盖 AC-6、告警、回放和私密行动。没有新玩法冲突。

本版引用（仅 C 级）无。本人同版的[共用实跑](REVIEW-RFC-010.md#第二十二轮共用实跑)、[双向验证](REVIEW-RFC-010.md#第二十二轮双向复核与变异)及[副本收尾](REVIEW-RFC-010.md#第二十二轮五维结论与收尾)见 010。全量客户端 674、单元 1960、工程 124、Chrome 首屏 3、端到端含语音 145 项均过。离线十局各终局一次，探针前后专项各 436 过。game + web app，单人、回合制、匿名会话。商店、实时帧率、手柄、存档、账号资源、SEO、离线同步与数据库迁移 N/A。实体手机、其他浏览器、读屏听感、云配音和真实模型话术未验证。

### 第十二轮双向复核与阻塞

- C-492 原样关闭。R21H、N、Q 各 21、6、21 过，4 号请求挂起到点，玩家在恢复前按准备或改口，#6 原请求的超时在提示、消息和回放均保留。M01、02、08–10 去掉仅准备或新消息的进度保护，原断点重现丢失或重问，恢复后通过。
- C-493 关闭。R21F、P、L 各 5、12、12 过。9 号取消未产生第三条故障，7、8 号告警计数依次 1、2。M03、04、11、12 恢复旧处理后到点多出第三次超时。R22I 玩家提前表态十二过，M21 重现四败。R22C 原型有六例在下一阶段仍返回报名动作，1 号的真实发言降级不归入取消问题。以 I 为准。取消为单席注入，未观察到普通玩家可以直接取消单席 AI。
- C-494 仅为存储替身异常。R21B、C 各三过，M05–07、13、14、22 命中误推进或重问，未将写完再抛错当成内存实现的实际行为。
- [C-495、496 复现与对照](REVIEW-RFC-010.md#第二十二轮阻塞与复现)。均为真实动作路由，首次提交 4 号的成功回答之前注入一次推进中断。连续运行未复现，没有将单纯重连当作服务端中断。
- **C-495**。R22G 狼玩家 1 在请求发出后 100 ms 按准备，4 号 200 ms 返回，原决定到点或之后恢复，局内、已提交消息与复盘都没有该次超时。先中断再准备则恢复 #8 故障。涉及本 RFC 的为到点或之后四例，3999 ms 额外询问归 010。`src/server/orchestrator.ts:2013–2018` 仅因准备改变版本就未保存决定。
- **C-496**。R22B、D、F 先等待原决定过期，再发消息后恢复，#6 已过期却变为 unknown，三处都少一次等待超时。3999 ms 作废旧意见不应提示，4000、4001 ms 则已过期。R22A 验明状态，B 不直接读取交付记录仍有八例漏报。`src/server/ai/decision-delivery.ts:217–229,252–294` 在新消息到达时只保留部分待结算类型。建议按原决定的截止和实际结果恢复同一份获权记录，允许继续讨论，不给未生效的动作配理由。

### 第十二轮逐条验收

| AC | 本版实测及退化断言 |
|---|---|
| 1 | 通过。playtest-ui:304 自身刀口无自救按钮，保留说明、毒药和不用药 |
| 2 | 通过。day-vote-visibility:14、33、93 验 3、7 号首帧资格与重投候选。playtest-ui:85、129、143，app:434–460，expired-day-vote、turn-gate、wolf-vote-handoff 和 voice.spec:157、211 验语音、弹窗、弃权、重选、单次提交及原截止 |
| 3 | 通过。shoot:232、271，expired-day-vote:53、voice.spec:185 验最新版本、自曝入夜、无代投和拒绝提示 |
| 4 | 通过。replay-i18n:13 验中文事件与未知兜底 |
| 5 | 通过。replay-i18n:19、75 验角色、方向、天数及不借未来日期 |
| 6 | 失败 C-495、496。app:174、194、229、257、307，replay-i18n:42、83，replay-sources:43、159、238、263、392 验署名、实际默认动作、旧记录和展开原因。M15–17 验权限与第三次告警。原事件没写入时三个入口一起遗漏 |
| 7 | 提示词通过。llm/prompts:516、523 验警徽流为验人计划、引用证据和去模板化，project 与 inject 验来源。真实模型观察 unverified |
| 8 | 通过。voice-stage:85、playtest-ui:348 验默认连播和关闭自动推进后停留 |
| 9 | 通过。game.spec:157、169 验延迟 GET 和首屏资源时的发牌等待，playtest-ui:327 验错误 |
| 10 | 通过。shoot:52、71 验先确认、取消不发、确认才提交 |
| 11 | 自动化全量通过，新增断点缺永久回归，计划中的真实模型人工观察 unverified |

### 第十二轮五维结论

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-495、496。补齐同一记录在提示、授权消息和复盘中的结果 |
| 规则 | FAIL | FR-35/46、D69、UI-5。区分新话先到与旧决定先超时，避免已确定的结果变未知 |
| 安全 | PASS | M15 验证无权限的观察者不见狼聊补发。保持原知情范围 |
| 性能 | PASS | 本 RFC 首屏与交互通过。额外模型请求见 010 C-495 |
| 可维护性 | NEEDS WORK | 将 R22G、B、D 纳入回归，保留取消重进和下一阶段合法动作对照。历史 C-318 建议不在本轮关闭范围 |

## Round 13 -- 2026-12-27

**Changes requested · High**。狼聊中断后重问和漏报两项已通过正反核验，关闭 C-495、496。旧局可核实的代发在复盘中变成存疑，证据不足时又可能直接署为玩家发言，C-497、498 阻塞 AC-6 及相应回归。

本轮与 RFC-010 R23 同人同版，HEAD `c8e370c1bf17632783498bac5fd43f3003b37a00`。独立 D 级[共用实跑](REVIEW-RFC-010.md#第二十三轮共用实跑)、[逐项双向复核与变异](REVIEW-RFC-010.md#第二十三轮双向复核与变异)、[核验与收尾](REVIEW-RFC-010.md#第二十三轮核验与收尾)含范围、命令、环境、原始输出、未验证项、产品类型与不适用项。均为本人实跑，本版引用（仅 C 级）无。 本项按 CR-021 无直接 RFC 前置，写前 Implemented。按 R12 到本轮追查 010 的恢复、014 的复盘读取、035 的交接，共用原断点 R22G、B、D、F 与 M01–06，另验 R23R/T 及 M21。旧 C-318 建议维持原状态。

### 第十三轮阻塞与复现

详见[旧局反例与输入](REVIEW-RFC-010.md#第二十三轮旧局反例)，适用 D68、D69、FR-35/46、F19/31、§2 和 AC-6。两条均需同时核对时间线、展开详情和有权视角。

- C-497。R23L 旧局 #60 先写系统凭据、#61 再发言，project 核实后 `src/client/replay-labels.ts:156–171` 却显示来源存疑。释放前后 GET 也丢失两条关联。R23O 将无原事件快照的关联双方置于不同日次和阶段，`src/server/replay/normalize.ts:31–44` 仍确认系统代发。建议用原始证据核实旧顺序，校验原日次阶段，视角必须限于所选截止点。
- C-498。R23O 在无原事件、无新来源字段且无 evidence 的旧快照读到“5 号发言：我先过。”而无存疑提示。带旧 evidence 时正确标疑。两种旧故障行均在 normalize.ts:49、61–63 丢失原短句。建议保留可安全展示的原记录，显式提示未知或存疑，不能根据一句相同文字配对或外发诊断。

### 第十三轮逐项验收

| AC | 本轮结果及退化断言 |
|---|---|
| 1 | 通过。playtest-ui:304 自身刀口无自救按钮，说明、毒药与不用药仍可选 |
| 2 | 通过。day-vote-visibility:14、33、93 检查 3、7 号首帧资格和重投候选。playtest-ui:85、129、143、app、expired-day-vote、turn-gate、wolf-vote-handoff、voice.spec:157、211 验播报与弹窗先后、弃权重选、一次提交及原截止 |
| 3 | 通过。shoot:232、271、expired-day-vote:53、voice.spec:185 核对自曝版本、入夜、拒绝可见和无代投 |
| 4 | 通过。replay-i18n:13 核对中文事件与未知类型兜底 |
| 5 | 通过。replay-i18n:19、75 断言角色、方向和天数，不借用未来日期 |
| 6 | **失败 C-497、498**。app:174、194、229、257、307、replay-i18n:42、83、replay-sources:43、159、238、263、392 与 M07–09、14、17 验新记录署名、默认动作、权限与连续告警。原断点修复，R23L/O 旧记录显示仍不一致 |
| 7 | 提示词检查通过。llm/prompts:516、523 和 project、inject 约束验人计划、引用与去模板化。未验证真实模型话术 |
| 8 | 通过。voice-stage:85、playtest-ui:348 验默认连播与改手动后停留 |
| 9 | 通过。game.spec:157、169 延迟首屏资源及 GET 仍显示发牌中，playtest-ui:327 验失败出口 |
| 10 | 通过。shoot:52、71 取消不发请求，确认后才提交 |
| 11 | 全量工程检查通过。新增反例在原套件无相应断言，AC-6 的回归仍需补齐。计划中的真实模型人工观察 unverified |

### 第十三轮五维结论

| 维度 | 结论 | 依据及建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-6，C-497、498。用历史有效、无证、矛盾三组数据同步核对视角和详情 |
| 规则 | FAIL | D68、UI-8，replay-labels.ts:161 与 normalize.ts:34 的序号假设遗漏旧格式。应保留原文并据可信程度解释 |
| 安全 | PASS | M07、13、17 对权限、未来信息和告警均变红。继续保留无权视角对照 |
| 性能 | PASS | 首屏及交接路径通过，M01、02 约束不额外请求。真实模型响应指标归 010 |
| 可维护性 | NEEDS WORK | 建议把面板与时间线使用的同一记录纳入共享输入对照，避免分散解释来源 |

**非阻塞建议**。保留 R23T 客户端时间偏移的验证，继续分开衡量提示词约束与真实模型表述。

## Round 14 -- 2026-12-27

**Changes requested · High**。C-497 仍影响旧局的来源标注。C-498 关闭。依 CR-021，本项无直接前置。复核旧局补丁、当前桌面操作与历史修复范围。

同批 `f74288fea334fb53790bfb6cb30316a00e2687bd`，同一独立评审者亲跑。环境、两个副本、起止版本、产品类型与不适用项、命令及退出、日志和样本详见 [010 R24 共用实跑](REVIEW-RFC-010.md#第二十四轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十四轮反向验证)和[恢复与收尾](REVIEW-RFC-010.md#第二十四轮恢复与收尾)。按 D 级全部复跑，本版引用（仅 C 级）无。

### 第十四轮逐项验收

[原样本与相邻失败](REVIEW-RFC-010.md#第二十四轮旧式凭据)。R23L/O 中原有样本均通过，B1–B5 和 M01–05 撤回保护后命中、还原再过。C-498 关闭。C-497 的直接相邻顺序和冲突日期已修，夹入隐藏故障仍然丢失已核实的关联，依 D68、F19/31、UI-8、C-438 保留本项阻塞。 前后对照中，同一条 #60 在投影仍指向 #62 或 #63。src/client/replay-labels.ts:162 解释时不认该引用，src/server/replay/normalize.ts:90、164 读取后也丢失。两条路径独立有误，须同时修正并继续拒绝跨过真实操作的引用。

| AC | 证据与结果 |
|---|---|
| 1 | 通过。playtest-ui:304 验女巫自己中刀时无自救入口，仍能选择毒药或不用药 |
| 2 | 通过。day-vote-visibility:14/33/93、playtest-ui:85/129/143、expired-day-vote、voice.spec:157/211 核对首帧与重投资格、播完才选、弃权重选、原截止点及单次提交 |
| 3 | 通过。shoot:232/271、expired-day-vote:53、voice.spec:185 核对自曝版本、切夜、驳回提示与无多余投票 |
| 4 | 通过。replay-i18n:13 核对事件中文名与未知类型回退 |
| 5 | 通过。replay-i18n:19/75 验角色、天数与方向，节点以前不显示后续日次 |
| 6 | **失败 C-497**。app:174/194/229/257/307、replay-i18n:42/83、replay-origin:147–211、M13–15/18 覆盖现行署名、默认动作和告警。R24B 两种隐藏记录间隔均误标，直接相邻、先发言后降级、真实过麦三种对照通过 |
| 7 | 提示词通过。llm/prompts:516/523、project、inject 检查验人计划、公开引用和表达约束，真实对局话术 unverified |
| 8 | 通过。voice-stage:85、playtest-ui:348 对照默认连播和改为手动后停留 |
| 9 | 通过。game.spec:157/169、playtest-ui:327 验资源及请求延迟下的发牌提示和失败出口 |
| 10 | 通过。shoot:52/71 比较取消与确认的请求次数 |
| 11 | 工程检查通过。AC-6 还缺 R24B 的固定断言，未做真实模型的人工观察 |

### 第十四轮五维结论

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-6，保留已获核实的原始编号与可读说明 |
| 规则 | FAIL | 旧记录投影到展示不符合 D68、UI-8。客户端与读取层共用同一份校验结果 |
| 安全 | PASS | M13/16/18 捕获隐藏事件和无权告警。R24B 应保持隐藏内容不可见 |
| 性能 | PASS | 首屏及交接通过，模型延迟的实测缺口归 010 |
| 可维护性 | NEEDS WORK | 建议以同一输入逐次检查席位、完整复盘和释放后读取 |

**非阻塞建议**。沿用历史 C-318 的共享协议建议。人工话术效果与旧局故障分布均未实测。

## Round 15 -- 2026-12-27

**Reviewed · Medium**。C-497 已按原样本和反向撤回复核，旧局隐藏故障不再打断已核实的关联。未发现 026 直接阻塞。

CR-032，待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。§3 无直接前置，CR-021、D64、D68/69。实施记录引用联合验证，补查实际视角标签与终局归一化。C-497 原路径见 [010 复核边界](REVIEW-RFC-010.md#010-复核边界)。

本人 D 级同版独立验证。见 010 [共用实跑](REVIEW-RFC-010.md#第二十五轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十五轮反向验证)、[副本收尾](REVIEW-RFC-010.md#第二十五轮收尾)。**本版引用（仅 C 级）无**。下表均据本版断言和另列的探针。

### 本轮逐项验收

| AC | 断言与结果 |
|---|---|
| 1 | 通过。playtest-ui:304 自己中刀不可自救，毒药和不用药仍可选。 |
| 2 | 通过。day-vote-visibility:14/33/93、playtest-ui:85/129/143、expired-day-vote、voice.spec:157/211 验 3、7 号首帧候选、语音与弹窗解除、初投弃权与重投禁弃权、回执和至多一次请求。 |
| 3 | 通过。shoot:232/271、expired-day-vote:53、voice.spec:185 核实自曝取最新版本、失败提示、成功切夜无代投。 |
| 4 | 通过。replay-i18n:13 对照中文事件名和未知事件兜底。 |
| 5 | 通过。replay-i18n:19/75 验中文角色、方向、时间描述和节点上限。 |
| 6 | 通过。app:174/194/229/257/307、replay-i18n:42/83、replay-origin:158–225 检查动作、原句、原因、告警次数。R24B 五项全过，M01/02、B1/2 能检出误标，M13–15/18 能检出私密、来源或阈值退化。R25C 中展示层仍报动作、原因未知。 |
| 7 | 提示词通过。llm/prompts:516/523、project 与 inject 约束警徽流为验人计划、引用证据及去模板化。 |
| 8 | 通过。voice-stage:85、playtest-ui:348 默认连播，切手动后停在当前句。 |
| 9 | 通过。game.spec:157/169、playtest-ui:327 请求或资源迟到显示发牌，出错有出口。 |
| 10 | 通过。shoot:52/71 查按目标不提交、取消零次、确认一次。 |
| 11 | 通过。完整工程门禁和新增间隔回归均实跑。真实话术的观察口径见下。 |

### 本轮五维核查

| 维度 | 判定及依据 |
|---|---|
| RFC | PASS。§2、AC-6 与 D68/69 一致，保留隐藏故障和真实行动隔断的对照。 |
| RULES | PASS。UI-5/8 的可见说明与可操作性成立，旧时限不改。 |
| 安全 | PASS。committed.ts:66、voice-source.ts:171 按权限过滤，未见私密提示外溢。 |
| 性能 | PASS。首屏、交接及补发路径通过。模型响应时延归 010。 |
| 可维护性 | NEEDS WORK。replay-labels.ts:156–162 和 normalize.ts:86–111 两端上下文不同，建议保留成对测试。 |

**未验证与建议**。TEST-STRATEGY:944 把工程门禁和真实模型观察合在一行。按已接受的 CR-021 第 7 项及 §5、026 AC-7/11 和本报告 R5，硬验收为提示词与工程回归。实际话术 unverified，不判断模型表达。既有 C-318 的异常动作回包未重演，继续建议补共享校验。
