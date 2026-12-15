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
