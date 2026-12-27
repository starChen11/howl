# RFC-010 · 流式发言、思考指示与降级

**Features**: F18, F19
**Depends on**: RFC-006
**Rules**: AI-3, AI-4, AI-5, AI-7, AI-8, AI-9, SEC-1, SEC-5, SEC-6, SEC-7, SEC-8, API-2, API-3, UI-3, UI-5, UI-8, DATA-1, DATA-3, RUL-15, RUL-17, RUL-20, RUL-21, RUL-22, RUL-23
> 关联需求见 FR-9、FR-21、FR-35、FR-46、FR-48、NFR-1、NFR-9、NFR-10、NFR-13、NFR-16 与 D68、D69。
**Complexity**: High

---

## 1. 摘要

解决「等 AI 说话」这段最伤体验的时间。三件事：**流式逐字呈现**、**思考阶段的可见进度**、**失败时看得见的降级**。

现行生产链路是 RFC-011 的编排层：`game-loop.ts` → `runGame`（`src/server/orchestrator.ts`）→ `SseOutputChannel` → `StreamBus` → `GET /api/games/:id/stream`。正文以引擎的发言事件（`SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS`）为准；`delta` 只走 SSE，不写事件流。`src/server/llm/speak.ts` / `turn.ts` 是早期无生产调用者的旧路径（仅测试保留）。

延迟数字以 `NFR-1` 为唯一来源。[CR-032](../changes/CHANGE-REQUEST-032.md) 要求在生产链路落实两项可分别验收的变更。C1 让每句系统代发从首次可见起就有明确来源。C2 让服务端能从一次决策追到实际请求及最终动作。判断代发来源无需读取诊断日志。

## 2. 技术方案

### 2.1 两个阶段与 token 级生产接线

DeepSeek 的思考模式会先输出 `reasoning_content`，再输出正文。UI 据此分两段：

```
THINKING（有 reasoning_content 流入） → SPEAKING（正文流入） → DONE
```

生产链路须满足以下约定。

- 每个 AI 发言回合开始前，编排层先向 `OutputChannel.thinking()` 推一条 `thinking`（覆盖 6 个发言相位：`DAY_SPEECH` / `DAY_PK_SPEECH` / `DAY_LAST_WORDS` / `DAY_SHERIFF_SPEECH` / `DAY_SHERIFF_PK` / `DAY_SHERIFF_FINAL_SPEECH`）。思考指示或首字渲染出来即为可见进度。消息不携带隐藏推理。
- 发言相位调用 `decide` 时，编排层提供 `onSpeechDelta`；`decide` 走 `stream: true` 分支，用 `extractSpeechIncrement` 从未完成的 JSON 里提取 `speech` 字段增量并回传 → `output.emit(..., final: false)` → `SseOutputChannel` → `delta` 消息。前端逐字渲染（UI-3）。
- 定稿以引擎发言事件为准。`done` 同时体现该事件的正文与可信来源。未完成、被拒或取消的流式草稿不进入原话、播报或复盘证据。失败后用最终结果替换草稿，结算后丢弃迟到增量。

### 2.2 SSE 协议

- 端点：`GET /api/games/:id/stream`
- 每条消息 `id` 等于对应事件的 `seq`（API-2）。
- 事件类型：`thinking`、`delta`（正文增量）、`done`、`degraded`、`error`。
- `done` 的发言类型由共享 helper `isSpeechEvent` 统一：`SPEECH`、`SHERIFF_SPEECH`、`LAST_WORDS`（`committedMessages` 与编排层的终稿查找共用同一份名单）。
- `degraded` 使用 `DEGRADED` 自己的 `seq` 作 `id`。代发时另关联本局原发言的实际 `seq`。按权限提供可用的 `reason`、`phase`、`fallbackText` 和连续告警信息（§2.4）。权限检查同样适用于实时流、补发和快照（§2.5）。
- 断线后客户端带 `Last-Event-ID` 重连：`StreamBus` 保留最近 200 条，窗口内按 id 续传（同 id 的 `thinking` / `delta` 整段补齐），已提交事件通过 `committedMessages` 补 `done` / `degraded`；断点早于窗口起点时返回 `error`（`SNAPSHOT_REQUIRED`），要求客户端重拉快照。

### 2.3 超时与降级

| 情形 | 处理 |
|---|---|
| 可见进度迟迟不来（> 2s p95 目标） | 不中断，只记录延迟样本 |
| 单轮 AI 决策或发言到期 | 以阶段权威截止和本轮原总预算（含重试和重选，最长 30 秒）中较早者为准。到点即结算，已提交的票照计，迟到结果无效 |
| 调用失败或不可解析 | 按 RFC-006 §4 只在剩余预算内对可重试错误重试，默认最多一次。**`TIMEOUT` 不重试**。最终仍须补位时才记降级 |
| 降级（6 个发言相位） | 以 ≤10 字系统短句提交 `SPEECH` 动作。保留引擎按相位生成的实际发言事件及其来源，再追加关联该事件的 `DEGRADED`。按权限推送 `done` 和 `degraded` |
| 降级（非发言相位） | 仍按该阶段合法默认规则收尾（RUL-22），保留真实结果。降级记录和提示仅限有权者，不给默认选择编造动机 |
| 玩家到点 / 跳过 | 仍按 RUL-22 / `playerAction` 的合法默认动作（发言相位是 `SPEECH_SKIP`，不替玩家编话） |

降级不得中断对局（NFR-10）：降级后引擎照常推进，继续下一个席位；事件 `seq` 连续。

沿用 `RFCS.md` §8.117、§8.120 对 C-269、C-270、C-273 的裁决。AI 发言失败采用短句作为 RUL-22 的合法默认动作。真人到点仍用 `SPEECH_SKIP`。D68、D69 补充来源、权限和失败归因，保留时限及胜负规则。

### 2.4 连续失败

编排层按同局决策最终结果维护 `DegradationState`。每次最终降级只计一次，重试或重选后成功也算一次成功，连续计数清零，累计降级数不减。单次尝试失败、单纯取消、配音失败和重放消息均不额外计降级。

连续 3 次最终降级时向有权者提示一次「模型不稳定」，第 4 次仍按原模式尝试调用（`shouldAttempt()` 恒 `true`）。刷新或续传可恢复已授权告警，不能重复触发。不得静默换脚本、切非思考模式或跳过余下决策。

### 2.5 代发来源与可见范围（D68）

- 服务端按 RFC-007 的来源契约，在原发言首次可供投影、推送或回放时就能识别系统代发。即使尚未追加 `DEGRADED`，也不得暂时归到本人名下。两条记录各保留自己的序号。原发言与降级之间可能穿插转场，必须按本局原事件序号核对，沿用原日次、阶段和席位。
- 玩家能查到轮到哪席、原短句和「系统代发」标注。代发不作角色台词播报，不增加交接等待。本人及听众后续决策只获知该轮已结束、没有可用表态。真实同文、主动过麦和离线演示按原意处理。不得从文案、座号、相邻位置或玩家自写标签推定来源，也不得借来源标识暴露真人席位。旧局缺失或冲突的关联无法核实时保留记录，注明「来源存疑」，不作本人原话或动机证据。
- 私密故障在写入时就按原行动或更窄的范围授权，读取时仍按观察者核验。狼聊失败不能因转场变成公开事件。旧记录即使误标公开也要核验，权限不明时不向普通视图提供详情。无权者不能从消息、事件关联、正文、原因、提示时机或连续计数推知行动者、角色阶段或选择。实时流与补发都不得绕过投影权限。已出局但未开启真相的观战仍按普通视野处理，获授权的真相与终局复盘沿用原边界。

### 2.6 从决策追到结果（D69）

主决策、并行投票、狼聊与动作被拒后的重选都要能在服务端按同一决策核对 RFC-006 的各次尝试、耗时、模型、思考模式和可得用量。分别记清请求或输出失败、动作映射被拒、引擎拒绝、重选、最终采纳或补位及后续恢复。能追到实际生效的动作、对应事件和降级记录。只有取消或没有生效动作时不得虚构提交。证据不足则记「未知」，不从成功响应头或最后的短句倒推原因。

调用详情只留在服务端。玩家只看已授权的结果和白话原因，技术诊断不进入对局证据。新增记录和导出遵守 RFC-006 §2.5 的脱敏要求。配音失败另列，不增加模型调用次数或降级数。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/shared/stream.ts` | SSE 消息契约（含 `degraded` 可选字段） |
| `src/shared/events.ts`、`schemas.ts` | 三类发言的可信来源、降级关联和旧事件兼容，沿用 RFC-007 契约 |
| `src/shared/channels.ts` | `OutputChannel`（`thinking` / `emit` / `degraded`） |
| `src/server/llm/client.ts` | 模型调用、流式 `speech` 增量、30 秒总预算与重试分类 |
| `src/server/llm/speech-increment.ts` | 从未完成 JSON 提取 `speech` 增量 |
| `src/server/llm/degrade.ts` | 超时判定、降级短句、连续失败计数、`HARD_TIMEOUT_MS` |
| `src/server/orchestrator.ts`、`src/server/ai/agent.ts` | 生产编排、原发言与代发关联、私密故障权限、调用到最终动作的核对 |
| `src/server/channels/sse.ts` | `SseOutputChannel` 把四类发言消息推到总线 |
| `src/server/stream/bus.ts` | 200 条补偿窗口的 `StreamBus` |
| `src/server/routes/stream.ts` | SSE 端点与 `committedMessages` 按观察者授权恢复发言、代发和告警 |
| `src/server/config/phase-timers.ts` | RUL-17 阶段计时（默认 100 / 20 / 120 秒） |
| `src/client/use-stream.ts` | 前端订阅与逐字渲染 reducer（含 `markUnstable`） |
| `src/server/llm/speak.ts`、`turn.ts` | **旧路径，无生产调用者**（仅测试 / fixture） |
| `tests/server/orchestrator-streaming.test.ts` | 生产 token 流式 / 降级 / 30 秒总预算 / 连续降级回归锁 |
| `tests/server/stream.test.ts` | SSE 协议、新发言类型、重连与补偿 |
| `tests/server/llm/client.test.ts` | 流式解析、超时不重试、总预算 |
| `tests/client/use-stream.test.ts` | 前端状态机与 `markUnstable` |

## 4. 实现要点

- token 级增量从**未完成的 JSON** 里提取 `speech` 字段（`extractSpeechIncrement`），并正确解码被切开的转义与 UTF-16 代理对；旧的 `llm/stream.ts` 的 `TextDecoder({ stream: true })` 仍保留给历史测试。
- `delta` 事件不写入对局事件流（它们是 UI 层增量）；只有 `done` 时的完整发言写入引擎（DATA-1）。`done.text` 取引擎发言事件，不取模型原文。
- 降级短句来自 `DEGRADE_SENTENCES`，提交前校验长度 ≤ 10。用实际写入的事件序号作关联，不能用动作提交后的版本号或推算的下一个序号替代。
- 按 NFR-1 从浏览器收到首个 SSE 事件起，分别测至可见进度和完整发言渲染完成。服务端尝试耗时单独记录。
- 编排层按 §2.3 统一截止。到点或结算时取消在途工作，阻止迟到增量、结果与后续尝试。并行投票、狼聊、拒绝后重选均不得重开整段计时。

## 5. 验收标准

1. AI 开始生成后 2 秒内，前端收到并渲染出可见进度（`thinking` 或首个 `delta`）；单局内连续 ≥ 30 次发言的 p95 满足 NFR-1 的第一级目标
2. 发言正文逐字渲染：生产路径 `runGame` 提供 `onSpeechDelta` → `decide` 的 `stream: true` 分支按 `speech` 增量回调 → SSE `delta`；`done` 前已渲染出至少 2 个中间态（注入 50 字文本的测试；`done.text` 以引擎 `SPEECH` 为准）
3. 单轮完整发言的 p95 满足 NFR-1 的第二级目标
4. `thinking` 阶段与 `speaking` 阶段在 UI 上可区分（不同的状态标识）；6 个发言相位都会在调用模型前推 `thinking`
5. SSE 消息的 `id` 等于对应事件的 `seq`。在流式中途、原发言已提交而降级记录未到、两者都已提交时分别刷新或用 `Last-Event-ID` 续传。三类发言和可见的 `DEGRADED` 分别恢复为 `done`、`degraded`，终稿和关联不重不漏。超窗重拉快照仍一致
6. 多字节字符（中文）在任意切分位置都不出现乱码
7. 分别让阶段截止和本轮总预算先到。未完成的 AI 公开发言到点只提交一次 ≤10 字系统短句及对应 `DEGRADED`。取消在途请求，迟到增量和结果无效。主动过麦、真人到点仍按原规则处理
8. 仅在剩余预算内按 RFC-006 重试（默认最多一次），`TIMEOUT` 不重试。注入可恢复错误后成功，核对两次尝试、一次生效、零次降级。动作被拒后重选成功同样不计降级，预算耗尽不再请求
9. 第一次最终降级就向有权者显示白话说明。代发短句从首次展示即标「系统代发」，`degraded.id` 等于对应 `DEGRADED.seq`。非发言默认动作照实标注，不猜动机或未知原因
10. 降级后下一席位正常行动，服务端事件 `seq` 连续，重放状态一致。并行投票中已提交的票照计，其余到点按原规则补齐。重连、迟到和重选均不重复发言、补票或延长阶段
11. 复盘数据能按原事件序号定位降级轮次，并核对短句、实际默认动作和票型。旧记录证据不足时明确来源、动作或原因未知，不从缺少 `fallbackText` 推断补票
12. 连续三次最终降级仅向有权者告警一次。第 4 次仍按原模式尝试，成功后连续计数清零，累计仍为 3。对照中途成功、配音失败、刷新和断线续传，验证不误报、不重复告警
13. 六种公开发言阶段均用同席同文、不同轮次及中间转场的样本验证 §2.5。对照自主发言、主动过麦、系统代发、离线脚本和伪造系统标签。原发言首次可读时即能核实来源，之后的降级记录只关联那一条。失败草稿不残留，代发不触发角色播报或额外等待。旧局无法配对时保留原记录并标明来源存疑
14. 注入私密狼聊与夜间个人行动故障，逐席核对首次投影、实时流、重连、刷新、普通观战和授权回看。原知情范围外不得出现座号、角色阶段、原文、选择或可反推身份的关联与提示。混合公开、私密降级触发连续告警及旧局误标公开时同验
15. 在生产编排中按 §2.6 复建同批故障及恢复。逐次追到请求、解析、动作拒绝或重选与最终生效结果，比较修复前后的原因分布、耗时、实际调用和最终降级次数、已知用量及重复提交检查。确认技术详情不出服务端，证据不足的原因标「未定位」

## 6. 边界与测试

- **不做**：复盘的降级展示细节（RFC-014 消费 `DEGRADED` 事件）。
- **与 NFR-1 的关系**：本 RFC 是 NFR-1 的**唯一实现点**；验收时必须产出真实的 p95 数字，不接受「看起来很快」。
- **当前契约基线**：27 phase / 18 action / 39 event；相关新增见 §8.17 ~ §8.21。
- **测试**使用可控的 chunk 序列和假客户端，经 `runGame` 与真实 `SseOutputChannel` 注入中断、空正文、解析失败、动作被拒、取消、超时及恢复。只对已复现且在获批计划内的原因修复复测，不额外发起付费请求。真实模型复测另列样本量、时段与用量，NFR-1 独立取样，不能用试玩汇总或替身数据推算 p95。
- **性能**：流式解析不得引入明显的额外延迟——每收到一个 chunk 必须立刻转发，不攒批。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-010-1 | 降级用的短句文案 | **(assumption)** 从 `degrade.ts` 的 `DEGRADE_SENTENCES` 取，长度 ≤ 10 字，写死校验 |
| Q-010-2 | 断线重连的补偿窗口 | **(assumption)** 保留最近 200 条事件用于补偿，超出则要求客户端重新拉取快照 |
| Q-010-3 | 「可见进度」是 `thinking` 事件还是首字 | **(assumption)** 任一到达即算，NFR-1 口径如此 |

---

## 8. Implementation Notes

> [CR-032 C1、C2](../changes/CHANGE-REQUEST-032.md)（D68、D69）后为 **Spec changed**。§8.1 至 §8.22 保留当时的实现和验证，旧证据不覆盖本轮变更。

### 8.1 批准记录

| 项 | 结论 |
|---|---|
| 客户端范围 | **A 方案**（用户选）：先做服务端（SSE、流式解析、降级），前端做成**不依赖 DOM 的纯状态机**并单测；界面留到 RFC-012 |

### 8.2 偏离与实现决定

| # | 决定 | 为什么 |
|---|---|---|
| **D-1** | 前端交付成 `src/client/use-stream.ts` 的 **reducer**，不是 React hook | RFC-012 才装测试环境；纯函数现在就能测，接界面时只是把 `dispatch` 换成 `useReducer` |
| **D-2** | SSE 的可见性判定复用引擎的 `isVisibleTo`，**不手写过滤** | 实现时先手写了一遍，「wolves」那条漏了——测试立刻抓到（流里出现了不该给好人看的 seq）。这正是 RFC-007 的教训：可见性只能有一个实现 |
| **D-3** | 同一条发言的多个 `delta` **共享同一个 `id`**（是该事件的 `seq`），所以去重只在终结类消息上按 `<=` 判 | 按 `<=` 一刀切会把第二个 delta 挡掉；按 `<` 则不重复渲染 `done` |
| **D-4** | 降级短句从 `DEGRADE_SENTENCES` 取，构造时校验长度 ≤ 10 | AC-7 的「不超过 10 个字」是硬约束；写死在常量里，越界时抛错而不是悄悄发出去 |
| **D-5** | `shouldAttempt()` 恒 `true` | AC-12 的「不许全跳过」需要一个**可断言的位置**；写成函数而不是注释 |
| **D-6** | 本 RFC 不接真实模型：p95 数字由测试内的可控 chunk 序列测量 | §6 明确「不依赖真实 API」；真实 p95 属于手工验收（§8.6） |

### 8.3 文件清单（FILES CHANGED）

> 2026-12-17 按现行生产接线更新（下表是当前交付物，不再是 Round 0 的初版）。

| 类别 | 文件 |
|---|---|
| 共享契约 | `src/shared/stream.ts`（SSE 消息契约，`degraded` 可选字段）、`src/shared/channels.ts`（`OutputChannel.thinking/emit/degraded`）、`src/shared/events.ts`（`SPEECH_EVENT_TYPES` / `isSpeechEvent`、`DEGRADED` 可选 payload） |
| 服务端 | `src/server/llm/client.ts`（token 级 `speech` 增量、30 秒总预算）、`src/server/llm/speech-increment.ts`（`extractSpeechIncrement`）、`src/server/llm/degrade.ts`、`src/server/orchestrator.ts`（生产接线；每轮决策 deadline 的 `AbortSignal`）、`src/server/channels/sse.ts`、`src/server/stream/bus.ts`、`src/server/routes/stream.ts`、`src/server/config/phase-timers.ts`、`src/server/ai/agent.ts`（外层取消 → 低层 `decide`）、`src/server/replay/snapshot.ts`、`src/server/llm/stream.ts`（历史 `IncrementalDecoder`）、`src/server/llm/speak.ts` / `turn.ts`（**旧路径，无生产调用者**，仅测试） |
| 客户端 | `src/client/use-stream.ts`（reducer + `markUnstable` + `degraded.fallbackText`）、`src/client/App.tsx`（单次降级的「模型降级」发言标注 / `warned` 提示） |
| 测试 | `tests/server/orchestrator-streaming.test.ts`、`tests/server/stream.test.ts`、`tests/server/llm/client.test.ts`、`tests/server/degrade.test.ts`、`tests/server/speak.test.ts`、`tests/server/channels.test.ts`、`tests/client/use-stream.test.ts`、`tests/client/app.test.tsx` |
| 文档 | 本文件 §8、`RFCS.md` §8.117、`TEST-STRATEGY.md` |

### 8.4 验收逐条

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `use-stream.test.ts` · `thinking` 到达即 `phase='thinking'`，首个 `delta` 记录 `firstDeltaAt`（NFR-1 的测量口径）；`orchestrator-streaming.test.ts` · 生产 `thinking` 在首个 `delta` 前 | PASS（口径就位；真实 p95 见 §8.6） |
| 2 | `orchestrator-streaming.test.ts` · `runGame` + 真实 `SseOutputChannel` → `thinking → delta ×2 → done`，每个 id 都等于 `SPEECH.seq`，`done.text` 以引擎事件为准；`use-stream.test.ts` 中间态 | PASS |
| 3 | — | 同 AC-1，真实 p95 属手工验收 |
| 4 | `use-stream.test.ts` · `phase` 在 `thinking` 与 `speaking` 之间可区分；`orchestrator.test.ts` 的 `isSpeechPhase` 覆盖 6 个发言相位，`orchestrator-streaming.test.ts` 断言 `thinking` 先到 | PASS |
| 5 | `stream.test.ts` · 消息 `id` 与可见事件的 `seq` 逐条相等；带 `Last-Event-ID` 重连不重复；C-271：`SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` → `done`，`DEGRADED` → `degraded`（带可选字段）；C-273：deadline 结算后迟到 `onSpeechDelta` 不再入总线 | PASS |
| 6 | `stream.test.ts` · 逐字节喂入中文不出现 `\uFFFD`，按字节切开仍能解码 | PASS |
| 7 | `orchestrator-streaming.test.ts` · 模型失败 / 30ms 硬超时 → ≤10 字 `SPEECH`（不是 `SPEECH_SKIP`）+ `DEGRADED { reason, phase, fallbackText }` | PASS |
| 8 | `llm/client.test.ts` · 可重试错误重试、`TIMEOUT` 不重试、整轮总预算；`degrade.test.ts` 的旧路径判定 | PASS |
| 9 | `orchestrator-streaming.test.ts` · 真实 `SseOutputChannel` → 总线 `degraded`（id = `DEGRADED.seq`，带 `fallbackText`）；`use-stream.test.ts` · `phase='degraded'`；`app.test.tsx` · 单次 `degraded`（`consecutive: 1`）或 committed `DEGRADED` 在发言行立刻显示「模型降级」，刷新后仍在 | PASS |
| 10 | `orchestrator-streaming.test.ts` · 降级后下一席位正常 `SPEECH`，seq 连续 | PASS |
| 11 | `orchestrator-streaming.test.ts` · `buildReplaySnapshot.degraded` 含该轮 + 时间线 `替代发言`；`replay.test.ts` | PASS |
| 12 | `orchestrator-streaming.test.ts` · 连续 3 次降级后第 4 次仍调用；`consecutive` 1..4；`streamReducer` → `warned` | PASS |

### 8.5 验证输出（实跑）

> 2026-12-17 Round 13 阻塞修复后实跑（新增 7 例在实现前先红，实现后转绿）。

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → exit 0
$ pnpm build → exit 0
$ pnpm test → unit+client 124 files / 1210 tests passed；meta 7 files / 35 tests passed
```

Round 13 定向实跑：`tests/server/orchestrator-streaming.test.ts` 9 passed、`tests/server/llm/client.test.ts` 25 passed；`tests/client/app.test.tsx` 7 passed、`tests/client/use-stream.test.ts` 13 passed。实现前新增 7 例全红（5 个服务端：signal 未传入 / 未 abort / 迟到 delta / 重试 2 次 / 低层 signal 未 abort；2 个 App：找不到「模型降级」），实现后全绿。

前轮（Round 12）反向探针：删 `onSpeechDelta` 接线 → `orchestrator-streaming.test.ts` 1 failed / 3 passed；删 `thinking` 一行 → 1 failed / 3 passed；`committedMessages` 退回只认 `SPEECH` → `stream.test.ts` 1 failed / 18 passed；`streamReducer` 不调 `markUnstable` → `use-stream.test.ts` 1 failed / 12 passed；去掉 30 秒硬超时（`decisionBudgetMs` 退回 `phaseBudgetMs`）→ `orchestrator-streaming.test.ts` 1 failed / 3 passed（2s 测试超时）。探针后均已恢复并复跑绿。

### 8.6 已知缺口

| 缺口 | 说明 | 归属 |
|---|---|---|
| 真实 p95 | AC-1 / 3 的 p95 需要真实模型采样，本 RFC 只交付测量口径与可控流测试 | 手工验收 |
| 连续降级计数是进程内状态 | `runGame` 的 `DegradationState` 不跨进程重启 / 重新进入持久化；`warned` 也只在当前 SSE 流里保留 | v1 已知限制 |
| 流式终稿的「半句」恢复 | `delta` 不写事件流（DATA-1），刷新只能看到整句 `done`；发言中途重连靠 `StreamBus` 的 200 条窗口 | 设计如此 |

### 8.7 Round 1 回应（Changes requested · High）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-85** `DEGRADED` 没有折叠分支 | 事件在 `GameEventMap` 里，但 `applyEvent` 遇它就抛 `UnknownEventError`；`project()` / `replay()` 全线不可用。AC-7/10/11 与 RFC-014 都依赖它 | `applyEvent` 增加 `DEGRADED` 分支：状态里累计 `degradations: SeatId[]`（供复盘统计），局面不变。原来那条「未实现折叠」的用例改用真正的未知类型 |
| **C-86** SSE 只发 `done`，且客户端吞掉后续 | 路由把每个可见事件映射成 `done`，`thinking` / `delta` 从不产生；客户端在 `phase === 'done'` 后再也不收 `done` | 客户端去重改为「只在终结类消息上判重」；`thinking` 触发新一段发言并重置正文。服务端持续推送留到 RFC-012 接界面时补（§8.6），本轮用 `runTurn` 提供可推进的发言 |
| **C-87** 降级没有生产调用者 | 纯函数没人调，短句不写成 `SPEECH` → 发言 cursor 不前进 | 新增 `src/server/llm/turn.ts`：`runTurn()` 做「重试 1 次 → 降级 → 产出可推进文本」，`degradeEvents()` 给出 `DEGRADED` + `SPEECH` 两条事件。补端到端用例：两次失败降级、一次失败一次成功不降级、连续 4 轮仍在真实调用 |
| **C-88** 断线超窗静默丢事件 | `filter(...).slice(-200)` 在 300 条事件、`Last-Event-ID: 50` 时返回 101..300，51..100 无声丢失 | 计算窗口起点；断线位置早于起点时返回一条 `error` 帧（`SNAPSHOT_REQUIRED`），要求客户端重新拉快照。补用例锁定 `101` 这个边界 |
| **C-89** reducer 跨发言不重置 | 第二段 `text` 变成「第一段第二」，`firstDeltaAt` 停在上一段 | `thinking` 与「不同的 id 的 delta」都视为新一段发言：重置 `text` / `firstDeltaAt` / `sawThinking`。补两条用例 |
| **C-90** D-2 回归锁缺失 | 把过滤改成只看 `public` 仍全绿 | 见 §8.8（下一轮处理） |

```
$ pnpm test → 68 files / 559 tests
```

### 8.8 Round 2 回应（Changes requested · High）

评审对 C-86 的判断成立：**一次性 `reply.send` 读 `record.events` 永远读不到 `delta`**，而 `delta` 按 §4 不写入事件流。把「端点能实时把增量推给浏览器」推到 RFC-012 不成立——RFC-011 的 `SseOutputChannel` 才是生产侧落点，本 RFC 必须先把管子铺通。

| 项 | 问题 | 处理 |
|---|---|---|
| **C-86** SSE 没有实时增量 | 路由把每个可见事件映射成 `done`；`thinking` / `delta` 无生产源；客户端在 `done` 后吞掉下一段 | 新增 `src/server/stream/bus.ts`：`StreamBus` 负责 `publish` / `subscribe` / `replay`（200 条窗口）与 `end`。路由改为 **`PassThrough` 长连接**：先补已提交事件，再补总线增量，最后进入实时订阅；客户端断开时清理订阅。测试用「发起 inject → 发布 thinking/delta/done → `bus.end()`」验证增量先于 `done` 到达 |
| **C-88** 超窗测试打不红、MIME 不对 | 只测了算术；`SNAPSHOT_REQUIRED` 返回 `text/plain` | 改为**走路由**的用例：灌满 210 条后带 `last-event-id: 1` 请求，断言 `content-type` 是 `text/event-stream` 且响应含 `SNAPSHOT_REQUIRED`。删除整个 `hasGap` 分支会红 |
| **C-87** `runTurn` 不接抛错、预算可被重试突破 | `attempt` 抛异常直接 reject；两次各 20s 会突破 30s 上限 | `try/catch` 把异常当失败；每次失败后用 `now() - startedAt > limitMs` 检查整体预算，超了就不再重试。补三条用例（抛错后成功 / 两次抛错 / 首次即超时不再重试） |
| **C-87** `degradeEvents` 返回的不是事件 | 入参 `gameId` / `ts` / `seq` 完全没用 | 返回真正的 `EventEnvelope[]`（`DEGRADED` + `SPEECH`，`seq` 连续） |
| **C-89** `sawThinking` 跨发言、死三元 | delta-only 的新发言仍保留上一段的 `sawThinking` | `delta` 分支按 `sameSpeech` 决定是否保留；删掉 `done` 里的死三元 |
| **C-92** 静态扫描误报 | `StreamBus` 的 `Map` 被当成「自建存储」 | 扫描排除 `stream/bus.ts`，并写明理由：进程内事件总线不持久、不是真值来源 |

```
$ pnpm test → 68 files / 564 tests
```

### 8.9 Round 3 回应（Changes requested · High）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-96**（新）发言中途断线丢增量 | `delta` 共享 `id = seq`，而 `id > Last-Event-ID` 会把这条发言剩下的增量全过滤掉——客户端永远等不到 `done` | `StreamBus.replay` 额外重放「id 等于断点、且仍是 `thinking`/`delta`」的尾部消息，从这段发言的开头补齐。补用例：断在发言中途、带当前发言 id 重连，必须收到 `delta` 且最后是 `done`。反向探针会红 |
| **C-86** 刷新后一条发言都看不到 | `committedMessages` 把每个可见事件都映射成 `done`（大多没有文本），最后一条空文本把正文抹掉；且 `phase === 'done'` 后不再接收下一段 | `done` 只在文本非空时替换正文；去掉「已经 done 就不再收」的守卫，改为「同一 id 的 done 幂等」。补三条用例（空文本不抹、跨段重置、同 id 幂等） |
| **C-89** `done` 分支不重置、修复无回归锁 | 上一段有 thinking+delta、下一段只有 done 时 `sawThinking` 仍为 true；删掉重置行测试仍全绿 | `done` 分支按 `sameSpeech` 重置 `sawThinking` 与 `firstDeltaAt`；补「跨段 done」用例。反向探针（删掉该行）会红 |
| **C-87** 重试可突破整体预算 | 只在第一次失败**之后**检查，第二次仍会跑满 | 第二次尝试**之前**检查 `now() - startedAt >= limitMs` |

```
$ pnpm test → 68 files / 568 tests
```

### 8.10 Round 4 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-96** 断线期间发言已完成 | 只重放 `thinking`/`delta`，`done` 被过滤，客户端永远等不到结束 | 改为**整段重放**：只要断点处还能找到同 id 的消息，就把该 id 的全部消息（thinking → deltas → done）从头发一遍。客户端看到同 id 的 `thinking` 会重置正文，所以不会重复显示。补用例：断线期间发言已完成，重连必须收到 `done` |
| **C-96** 已完成发言重连退回 speaking | 旧增量被整段重放 | 同上——整段重放以 `done` 收尾，最终状态是 `done` |
| **C-86** 已提交事件与增量顺序错乱 | 分两批写会出现 `done 15 → thinking 15 → delta 15` | 合并后按 `id` 排序；**同一段发言的多个消息共享 id，不能按 id 去重**（会丢 delta），因此以总线顺序为主干、已提交事件只在该 id 尚无总线消息时插入 |
| **C-86** `committedMessages` 把无文本事件映射成 `done` | `DEGRADED` 等最后一条空文本把正文抹掉 | 过滤掉没有正文的事件：它们属于快照，不属于发言流 |
| **C-87** 20s + 20s 仍跑到 40s | 检查发生在尝试之后 | 每次尝试都只给**剩余预算**（`raceTimeout`），超预算即判失败；补真实计时用例（上限 50ms，整体 < 75ms） |

```
$ pnpm test → 68 files / 571 tests
```

### 8.11 Round 5 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-86** 无正文过滤**没真的改** | 上一轮声称加了过滤，`committedMessages` 仍是一律 `done`；`DEGRADED` 变成空 `done`，阶段切换把 `lastId` 推高、后续实时消息被丢 | 改成按类型映射：`SPEECH → done`（带正文）、`DEGRADED → degraded`、其余跳过。同步 AC-5 的期望（发言流只含 `SPEECH`） |
| **C-86** committed `done` 被 `busIds` 滤掉 | 同 id 有部分增量时，已提交的 `done` 也丢了，客户端停在 speaking 半句 | `extras` 保留「总线里还没有 `done` 的同 id committed `done`」 |
| **C-86** 生产侧零调用 | `bus.publish` 在 `src/` 无调用者 | 新增 `src/server/llm/speak.ts`：把 `runTurn` + `degradeEvents` + `appendEvents` + `bus.publish` 串成一次完整发言（thinking → delta → 落盘 → done）。RFC-011 的 `SseOutputChannel` 每回合调用它 |
| **C-87** 没有追加原始事件的入口 | 降级事件不是玩家动作，`submit` 走不通 | `GameRegistry.appendEvents()`：不经过动作校验，只追加已编号的事件 |
| **C-96** 客户端回归锁缺失 | 改坏「同 id `thinking` 重置」全量仍绿 | 补 reducer 用例：同 id 整段重放后正文仍是「我觉得」，不是「我觉得我觉得」 |

```
$ pnpm test → 69 files / 575 tests
```

### 8.12 Round 6 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-86** committed `done` 被排到增量之前 | `[...extras, ...fromBus]` 在同 id 时把 committed `done` 排在 `thinking`/`delta` 前面，客户端最终停在 `speaking` 半句 | 改为 `[...fromBus, ...extras]`：同 id 时增量在前、`done` 在最后。补用例：同 id 的 thinking/delta 与 committed done 合并后，最后一条必须是 `done` |
| **C-86** 类型映射没有回归锁 | 把 `DEGRADED` 改回空 `done` 全量仍绿 | 补用例：历史路径 `DEGRADED + SPEECH` → `[degraded, done]`，且 `done` 带正文。反向探针会红 |
| **C-97**（新）`speak` 绕过引擎 | 直接 `appendEvents` 写 `SPEECH`：夜晚会写出非法的 `SPEECH`（replay 抛错），白天说完一圈也不会切到投票（永久卡住） | `speak` 改为**走 `registry.submit(SPEECH)`**：引擎负责推进发言 cursor 与相位。降级路径先 `appendEvents` 补 `DEGRADED` 标记，再走同一条通道写短句。补用例：8 个席位说完后相位必须离开 `DAY_SPEECH`；反向探针（改回直接写事件）会红 |

```
$ pnpm test → 69 files / 578 tests
```

> 历史记录：本轮「先 `appendEvents` 补 `DEGRADED`、再走引擎写短句」的顺序已被 §8.15 的
> `SPEECH → PHASE_CHANGED? → DEGRADED` 取代；`speak.ts` 也不再是生产调用者（见 §8.21）。

### 8.13 Round 7 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-97** 引擎的 `REJECTED` 被当成功 | `submit` 的 `ok` 只表示版本对得上；引擎拒绝会以 `REJECTED` **事件**出现。夜晚调用 `speak` 仍返回成功，并向总线发一句从未发生过的话 | `speak` 检查返回事件里是否有 `REJECTED`，有则返回 `{ ok: false, code }` 且不发 `done`。返回值改成可判别联合，调用方必须处理失败 |
| **C-97** 降级分支没有回归锁 | 只把降级分支改回 `appendEvents`，全量仍绿 | 补用例：降级一轮之后「当前发言者换人」（`speech.spoken` 长度 +1）——绕开引擎时这条会红 |
| **AC-12** 用例语义失效 | 同一席位连说 4 次，后 3 次实际被拒，只数 `calls` 所以仍绿 | 每轮取 `currentSpeaker` 再发言，并断言 `spoken === 4`、`total === 4` |

```
$ pnpm test → 69 files / 581 tests
```

### 8.14 Round 8 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-97** 降级分支的回归锁无效 | 用例只看 `speech.spoken` +1，而它由 `applyEvent` 折叠 `SPEECH` 推进，绕开引擎也成立 | 改成「**7 位正常 + 最后一位降级**」：最后一位才会触发 `advanceIfDone` → `PHASE_CHANGED`。断言相位离开 `DAY_SPEECH` 且 `seq` 连续。反向探针（降级分支改回 `appendEvents`）会红 |
| **C-98**（新）降级轮的 id 与事件流错位 | `degraded` 用 `SPEECH` 的 seq、`DEGRADED` 事件却是下一个 seq；刷新后 `degraded` 以更大的 id 清掉正文 | `done` 用短句 `SPEECH` 的 seq、`degraded` 用 `DEGRADED` 事件的 seq（与 AC-5 / API-2 对齐）；`degraded` 分支不再清空正文。补 reducer 用例与 fixture |

```
$ pnpm test → 69 files / 583 tests
```

### 8.15 Round 9 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-98** 最后一位降级时 id 仍差 1 | `submit` 会先产出一条 `PHASE_CHANGED` 占掉 `nextSeq + 1`，`degraded` 还用 `nextSeq + 1` 就指向了相位事件 | 不再推算：append 之后从 `record.events` 回读最后一条（就是那条 `DEGRADED`）的 `seq`。补两条用例：普通席位与**最后一位**降级，`degraded.id` 都必须等于 `DEGRADED.seq` |
| 缺刷新终态用例 | 没有断言「刷新后短句还在」 | 补 reducer 级用例：`done(短句)` → `degraded` 之后 `text` 仍为短句、`lastId` 指向 `DEGRADED` |

```
$ pnpm test → 69 files / 586 tests
```

### 8.16 Round 10 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| 刷新终态用例不是真实刷新 | 手工 `bus.publish` 两条消息，没过 `committedMessages`、没有 `Last-Event-ID`、也没覆盖最后一位的 `PHASE_CHANGED` | 改成真实链路：用 `speak` 走完一天（最后一位降级）→ 用**同一个 store、全新总线**建 app 模拟刷新 → 经真实路由取帧 → 喂 reducer。断言只有一条 `degraded`、`id === DEGRADED.seq`、正文非空、`lastId` 对齐。反向探针（删掉 committed 的 `DEGRADED` 映射）会红 |

```
$ pnpm test → 69 files / 587 tests
```

### 8.17 Spec changed（CHANGE-REQUEST-011 / RFC-017；2026-12-17 同步）

**狼队击杀改为狼队投票**（RUL-13 / RUL-15）：`NIGHT_WOLVES` / `NIGHT_WOLF_RUNOFF` 接受
`WOLF_VOTE`（可带 `confirmed`）与 `WOLF_VOTE_CONFIRM`；事件为 `WOLF_VOTE_CAST`、
`WOLF_VOTE_CONFIRMED`、`WOLF_VOTE_REVEALED`；RUL-15 的自由投票：未确认的意向可改，只统计
确认票，RUL-17 默认 20 秒到点自动确认当前选择（无选择弃权；重投不能弃权）。`WOLF_KILL`
保持兼容但不再是产品流程。现行共享契约 **27 phase / 18 action / 39 event**；相关契约由
RFC-017 / RFC-019 定义。**旧文本漏掉的 `WOLF_VOTE_CONFIRM`（action）与
`WOLF_VOTE_CONFIRMED`（event）就是本轮补齐的契约。**

### 8.18 Spec changed（CHANGE-REQUEST-012 / RFC-018；2026-12-17 同步 RUL-17）

夜间讨论 / 投票阶段增加了服务端时限。**RUL-17 的默认值是狼队讨论 100 秒、狼队投票 20 秒、
其余（白天发言 / PK 发言 / 白天投票 / 重投 / 预言家 / 女巫 / 猎人 / 遗言 / 警长各相位）
120 秒**，全部可用环境变量覆盖（`HOWL_*_MS`）。原记录的「50 秒讨论、10 秒投票」已被
RUL-17 覆盖，只留在历史里。时限配置见 RFC-018 / RFC-021；到点结算按 RUL-22，见 §2.3。

### 8.19 真实模型接线（2026-11-23；2026-12-17 按现行实现同步）

- 6 个发言相位（`DAY_SPEECH` / `DAY_PK_SPEECH` / `DAY_LAST_WORDS` / `DAY_SHERIFF_SPEECH` /
  `DAY_SHERIFF_PK` / `DAY_SHERIFF_FINAL_SPEECH`）的 AI 回合开始前都推 `thinking`。
- 模型调用改为 `stream: true`，从**未完成的 JSON** 里增量提取 `speech` 字段并逐 token
  推 `delta`；发言文本仍以引擎的 `SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` 事件为准。
- 模型最终失败或两次动作被拒时，`agent.ts` 返回 `{ action: undefined, degraded: true }`；
  编排层在发言相位写入 ≤10 字 `SPEECH` 短句（`degradeSentence`），追加
  `DEGRADED { reason, phase, fallbackText }` 并广播 `degraded` SSE（id = `DEGRADED.seq`）。
  非发言相位用 `timeoutActionFor` 的合法默认动作（RUL-22）；**不再「退回脚本动作」**。
- 动作被 `toAction` 或引擎拒绝时，把原因回喂模型重试一次；重试仍降级时 `reason` 为
  `retry-fallback`。
- 狼队讨论过半给真实模型一次明确的 `ready` 决策点。
- 同一席位的新调用会用 AbortController 取消未完成的旧调用。
- **NFR-1**：`decide` 的 `timeoutMs` 是整轮总预算（不是每次尝试各一份），`TIMEOUT` 不再
  进入重试；编排层用 `min(phaseBudgetMs, HARD_TIMEOUT_MS = 30_000)` 兜底。

### 8.20 CR-021 / RFC-026 降级 payload 扩展（2026-12-15，2026-12-17 同步）

复盘时间线的降级条目改成白话并可展开说明。RFC-026（`e7ec005`）把 `DEGRADED` payload
扩成 `{ seat, reason?, phase?, fallbackText? }`：`reason` 为 `timeout` / `model-error` /
`retry-fallback` 等，`phase` 记相位，`fallbackText` 是替代短句。`degraded` SSE 消息也带
这三个可选字段（另有实时 `consecutive`）。时间线只在有 `fallbackText` 时写「已用短句
替代」，否则写「按该阶段合法默认动作补齐」。

### 8.21 Round 12 阻塞修复（C-268 ~ C-272，2026-12-17）

> 按 lead 指令：只处理 Round 12 的五条阻塞；不重开已关闭项，不改 `reviews/` 结论，不启动独立评审。

| 项 | 处理 |
|---|---|
| **C-268** 文档 | §1–§7 按现行契约重写：27 phase / 18 action / 39 event、6 个发声相位、`WOLF_VOTE_CONFIRM` / `WOLF_VOTE_CONFIRMED`、RUL-15 / RUL-17（100 / 20 / 120 秒）/ RUL-22、`DEGRADED` 可选扩展、§8.19 的编排层默认动作；Rules 头补 RUL-15 / 17 / 22；§8.9 / §8.10 / §8.12 / CR-021 的编号碰撞改为 §8.17 ~ §8.20；§8.3 / §8.4 / §8.6 同步现行文件与证据 |
| **C-269** 生产降级 | `orchestrator.ts` 在 6 个发言相位失败 / 超时时写 ≤10 字 `SPEECH`（`degradedSpeechAction`），经 `registry.submit` 推进 cursor；`appendDecisionAudit` 返回 `degradedSeq`，`DEGRADED` payload 带 `fallbackText`；`OutputChannel.degraded` → `SseOutputChannel` → `degraded` SSE（id = `DEGRADED.seq`）；`runGame` 维护 `DegradationState`，带 `consecutive` 到客户端；`streamReducer` 调 `markUnstable`，`App` 显示 `warned` 提示；冲突按 `PRD > FEATURES > RULES > RFC` 裁决并登记在 `RFCS.md` §8.117 |
| **C-270** NFR-1 | `HARD_TIMEOUT_MS = 30_000`；`decisionBudgetMs = min(phaseBudgetMs, hardTimeoutMs)` 用于主决策、`prefetchVotes`、拒绝后重试与狼聊调用；`llm/client.ts` 的 `timeoutMs` 是含重试的总预算（deadline），`TIMEOUT` 移出 `RETRYABLE`；`completeText` 同口径 |
| **C-271** committed | `src/shared/events.ts` 抽 `SPEECH_EVENT_TYPES` / `isSpeechEvent`；`routes/stream.ts` 的 `committedMessages` 与 `orchestrator.ts` 终稿查找共用；`SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` 都映射 `done`；`DEGRADED` 的 `reason` / `phase` / `fallbackText` 回放 |
| **C-272** 流式回归锁 | 新增 `tests/server/orchestrator-streaming.test.ts`：`runGame` + 真实 `SseOutputChannel`，锁 `thinking → delta → done` 的 id 与 `SPEECH.seq` 对齐，并补超时 / 连续降级 / `warned` 的生产回归锁 |

**验证（实跑）**：见 §8.5。

### 8.22 Round 13 阻塞修复（C-269 / C-273，2026-12-17）

> 按 lead 指令：只处理 Round 13 的两条阻塞；不重开已关闭项，不改 `reviews/` 结论，不启动独立评审。

| 项 | 处理 |
|---|---|
| **C-269** 单次降级可见标注 | `src/client/use-stream.ts` 的 `StreamState` 增 `fallbackText`（`degraded` 消息带入，`thinking` / `delta` / `done` 清掉）；`App.tsx` 用 committed `DEGRADED.fallbackText` 回指同席位、同文的 `SPEECH` 并给 `SpeechLine.degraded=true`，live `degraded` 的短句同样标「模型降级」；`SpeechFeed.tsx` 已有的「（模型降级）」标注因此第 1 次降级就可见，不必等第 3 次 `warned`，刷新后仍在 |
| **C-273** deadline 取消与迟到守卫 | `orchestrator.ts`：`decide` 入参加 `signal?`；新增 `withDecisionDeadline`，把 `AbortController` 交给 `withDeadline`，到点 / 结算（含异常）立即 abort。主决策的 `onSpeechDelta` 检查 `signal.aborted`，迟到 token 不再 `output.emit`；主决策、`prefetchVotes`、拒绝后重试、狼聊共用这一口径。`agent.ts`：`Decider` 入参加 `signal?`，监听外层信号并 abort 自己的 controller（低层 `decide` 的在途请求随之收到 abort），每次 attempt 前与 `runDecide` 后检查 aborted；外层已取消后不再开始 `toAction` 被拒的第二轮 |
| **回归锁** | `tests/server/orchestrator-streaming.test.ts` 新增 5 例：硬超时后 signal aborted 且迟到 `onSpeechDelta` 不发 delta（总线所有 id 仍对应事件）；正常返回后同样失效；`createLlmAgent` 外层 abort 终止低层调用；`toAction` 被拒且外层已中止不再重试；`runGame(hardTimeoutMs=30)` 经 `createLlmAgent` 中止生产低层 decide。`tests/client/app.test.tsx` 新增 2 例：单次 `degraded` SSE（`consecutive: 1`）立刻有「模型降级」；刷新后 committed `DEGRADED` 仍给对应发言标注 |
| **状态** | RFC-010 Status → `Implemented`（等待下一轮独立评审，不自行改回 `Reviewed`） |

**先红后绿（实跑）**：实现前新增的 7 例全红——5 个服务端例分别因 `signal` 未传入、超时 / 正常结算未 abort、迟到 delta 仍入总线、`toAction` 被拒后重试 2 次、低层 signal 未 abort 失败；2 个 App 例找不到「模型降级」。实现后全绿。

### 8.23 CR-032 C1、C2 · 代发归属与连续降级（Spec changed）

原评审第 14 轮覆盖旧版。AC-5、7 至 12 和新增 AC-13 至 15 要求生产编排从首次可见起标记代发，按实际原事件序号关联，替换同席同文回找。实时与重连均须隔离私密故障。调用重试、动作重选和最终降级分开核对，在原有截止内验证连续告警和恢复。本轮仅更新规格，返工前须核实 RFC-006 并另交实现计划。

### 8.24 CR-032 实时写入与重连（2026-12-26）

- `GameRegistry.submit` 在存储前标明来源。真人、脚本和模型的主动发言统一标作 `speaker`。系统短句从原事件起即带 `system`。后续公告用独立序号并附原发言的 `speechSeq`。不采信动作自带标签。旧版调用缺少证据时仍交由原有来源解析器核对。
- `orchestrator`、`SseOutputChannel` 与 `stream/committed` 让实时和补发沿用同一来源，按观察者的可见范围计算连续降级。计入最终结果，排除取消、配音及中间失败。前两次失败后重新进入同一局，实测实时和补发都为 1、2、3、成功、1。旧记录没有计数依据时不补造。
- `use-stream` 丢弃终稿后的迟到增量。`buildSpeechLines` 和 `SpeechFeed` 从首次显示就区分系统代发、来源存疑与本人原话，按原事件序号合并。语音入队跳过代发和存疑记录。回看上一句、舞台和复盘仍按各自规格继续验收。
- `ai/decision-outcome` 按同一局的决策序号和席位核对实际请求、引擎拒绝、重选、最终动作和事件序号。缺失用量或结果保留未知。技术字段仅在服务端。回归见 `tests/server/{orchestrator-streaming,stream,decision-outcome,stream-source,degrade}.test.ts` 和 `tests/client/{use-stream,speech-lines,voice}.test.ts`、`tests/client/app.test.tsx`。

使用相同的 7 组本地 SDK 响应与模拟时钟对照修改前后。两版每组都只提交一条发言，合计 12 次请求、3 次采纳、4 次最终补位，没有重复提交。旧版缺少可直接核对的首见来源。新版 3 条自主发言与 4 条代发都可按实际事件序号核对。新增两组竞选和并行上警的真实引擎拒绝用例，两次拒绝均只落一次补位。

| 样本 | 请求次数 | 模拟耗时（毫秒） | 已知输入 / 输出 / 缓存命中 | 最终结果 |
|---|---:|---:|---|---|
| 正常 | 1 | 7 | 20 / 4 / 2 | 采纳 |
| 首次服务错误，重试成功 | 2 | 14 | 20 / 4 / 2，首次未知 | 采纳 |
| 两次空输出 | 2 | 14 | 40 / 8 / 4 | 代发 |
| 两次解析失败 | 2 | 14 | 40 / 8 / 4 | 代发 |
| 非法自曝后重选 | 2 | 14 | 40 / 8 / 4 | 采纳重选 |
| 两次服务错误 | 2 | 14 | 未知 | 代发 |
| 到达测试截止点 | 1 | 4000 | 未知 | 超时代发 |

已知用量合计 160 / 32 / 16，有四次请求未返回用量。这里的 4000 毫秒为注入的测试预算。真实游戏的时限、推理模式和服务调用预算保持原值。未发起线上游戏模型或云配音请求。上述时间不用于真实模型 NFR-1 统计，真实首字和整局延迟仍未实测。

同版 `pnpm verify` 退出 0，422.3 秒。643 项客户端、1,686 项单元和 90 项工程检查通过，引擎行覆盖 97.08%，分支覆盖 89.95%。3 项首屏及 Chrome 桌面、移动视口、语音与回退等 145 项通过。未跑其他浏览器。`HOWL_FAKE_AI=1` 下 `pnpm selfplay --games=10 --seed=42` 十局各有一次终局。前三局各 158、207、168 条事件，脚本无模型首字记录，不能用于真实延迟统计。

工作分支 `codex/five-role-playtest-plan`。依照本轮已批准的来源和消费方联动范围，额外核对第一帧的署名、角色语音入队、遗言及旧 `speak` 测试入口。未改变游戏规则。还更新本文件和 `RFCS.md`。

- `src/shared/channels.ts`、`src/shared/stream.ts`
- `src/server/ai/agent.ts`、`src/server/ai/decision-outcome.ts`、`src/server/channels/sse.ts`、`src/server/llm/meta.ts`、`src/server/llm/speak.ts`、`src/server/orchestrator.ts`、`src/server/routes/stream.ts`、`src/server/store/game-registry.ts`、`src/server/stream/committed.ts`
- `src/client/app-helpers.ts`、`src/client/components/SpeechFeed.tsx`、`src/client/use-stream.ts`、`src/client/voice.ts`
- `tests/server/decision-outcome.test.ts`、`tests/server/degrade.test.ts`、`tests/server/last-words.test.ts`、`tests/server/orchestrator-streaming.test.ts`、`tests/server/speak.test.ts`、`tests/server/stream-source.test.ts`、`tests/server/stream.test.ts`
- `tests/client/app.test.tsx`、`tests/client/speech-lines.test.ts`、`tests/client/use-stream.test.ts`、`tests/client/voice.test.ts`

### 8.25 过麦、恢复订阅及补位来源（2026-12-26，C-466 至 C-470）

负责人选择并批准 Star 方案 D。基线 `6a946ca`，工作分支 `codex/five-role-playtest-plan`。对照 CR-032 的 D68、D69 和索引 §8.215。保留阶段截止、AI 调用次数、200 帧补偿窗口和投影权限。

- **过麦与重选（AC-2、4、5、7、8、13）**。引擎拒绝一次后，重选使用下一条真实序号及原截止。已提交的投影覆盖草稿序号时撤下思考与半句，迟到增量无效。无须编造终稿。测试分别观察直跳、重试后跳过、被拒后改选、本人同文与后续正常发言。
- **断线（AC-5、6、12、14）**。冷启动合并可见终稿与完整增量。按投影对应的本局状态，在来源配对前隔离其他局的事件。旧断点超窗仍明确要求快照，客户端关闭旧连接，交接业务版本和流位置，连续恢复最多三次。换局与关闭后旧回调失效。连续告警只取服务端对该观察者的判定，快照补回已触发的告警。
- **并发决定（AC-7 至 10、12、15）**。上警与退水分别记录引擎结果和模型是否被采纳。单纯取消不计成功或新增故障，连续失败两次、取消、再失败得到 1、2、3。有效采纳后下一次从 1 开始。检查被拒重选、规则默认动作、原截止与投票。
- **复盘数据（AC-9、11、13）**。用同局序号和核实过的来源保留原发言与后置公告。六种发言阶段的代发或存疑正文仍可读，不生成本人证据，不能挂回动机。原因和动作缺证据时明确未知。局内首次说明、连续告警和展开详情见 RFC-026 本轮记录，真相及语音入口见 RFC-013 §8.12。

**整合差异**。方案分工列出的文件之外，主管同步四处旧测试，均属已批准验收。复盘测试先确认代发正文仍在，再伪造旧引用，确认反序列化后正文与独立审计仍在、本人证据被剔除。舞台测试将只提交第 1 条的快照版本从 10 校正到 1，增加旧帧不复活的反例，保留第 2 条实时增量、静音和去重检查。浏览器模拟流从刚收到的对局版本取下一条事件序号，避免把座号当作断点。浏览器文案和小屏阅读见 RFC-026。没有变更玩法或减少用例。

**本轮文件**（同批还维护本节、索引和前次独立评审记录，界面关联文件分别见 013 和 026）

- `src/client/api.ts`、`src/client/app-helpers.ts`、`src/client/stream-recovery.ts`、`src/client/use-game-session.ts`、`src/client/use-stream.ts`、`src/server/ai/orchestrator-deadline.ts`、`src/server/orchestrator.ts`、`src/server/replay/decisions.ts`、`src/server/replay/evidence.ts`、`src/server/replay/fallback.ts`、`src/server/replay/timeline.ts`、`src/server/routes/stream.ts`、`src/server/stream/bus.ts`、`src/server/stream/committed.ts`、`src/shared/degradation.ts`、`src/shared/replay-schema.ts`、`src/shared/replay.ts`、`src/shared/stream.ts`
- `tests/client/api.test.ts`、`tests/client/galgame-stage.test.tsx`、`tests/e2e/mobile-reading.ts`、`tests/client/speech-lines.test.ts`、`tests/client/stream-recovery.test.tsx`、`tests/client/use-stream.test.ts`、`tests/server/batch-cancel.test.ts`、`tests/server/replay-chronology.test.ts`、`tests/server/replay-evidence.test.ts`、`tests/server/replay-sources.test.ts`、`tests/server/replay-thoughts.test.ts`、`tests/server/replay.test.ts`、`tests/server/stream-source.test.ts`、`tests/server/stream.test.ts`

**同版实跑记录**（010、013、026 共用，独立评审另跑）

- 合并初验 19 个文件 332 过、1 败。旧测试要求代发拥有本人证据。保留损坏引用反例并改按 D68 断言。初次全量 663 过、1 败，暴露舞台夹具用版本 10 接收草稿 2。第二次全量单元 1733 过、1 败，按本局投影状态在来源解析前隔离他局记录。定向复验 `21 passed (21)`、`360 passed (360)`。
- 首次完整 Chrome 141 过、4 败。三项夹具错误地用座号当流序号，另有 360×320 下首行被裁切。修正后矮屏样例通过，样式兼容检查仍拦截了不兼容选择器。改用页面属性后，重新核验组件及兼容性 `29 passed (29)`、原四项与超时相邻路径 `5 passed (29.0s)`。
- 最终 `pnpm verify` 退出 0。客户端 `664 passed (664)`，单元 `1734 passed (1734)`，工程检查 `90 passed (90)`。类型、静态、格式、生产构建与产物检查通过。引擎语句 96.55%，分支 89.71%，函数 100%，行 96.88%。本机 Chrome 首屏 `3 passed`，完整端到端 `145 passed (3.9m)`，含短屏按键与语音专项。单独用本地合成记录在 360×640、568×320、1440×900 查看首次上警超时及三次警告，菜单可点，无横向溢出。
- `HOWL_FAKE_AI=1` 下 `pnpm selfplay --games=10 --seed=42` 使用独立输出目录，10 局完成，失败 0。真实模型和云配音未调用。010 AC-1、3 的真实 p95 仍为 `unverified`，需另获真实调用授权后按 M-2 在同局连续至少 30 次发言采样。未实测其他浏览器或物理手机。

### 8.26 重说、撤销、连续提醒与旧记录（2026-12-27，C-473 至 C-477）

分支 `codex/five-role-playtest-plan`，基线 `799a09e`。本轮依据索引 §8.216 及已批准的 CR-032 返工计划，沿用原回合时限、默认动作和观察者权限。与 013、026 共用以下验证记录。

- 同一个业务序号内，映射拒绝、引擎拒绝和传输重试都要区分每一次尝试。新尝试立即清稿，迟到的增量不能追加到新稿。撤销使用兼容的 `thinking.cancelled` 标记，按席位与序号清除未定稿。保留已有终稿、实际执行的规则动作及取消记录。
- 补快照时，服务端按当前席位可见的已提交记录核对连续降级。若第三次失败已进入快照，恢复订阅只补原事件的提醒，不再发送台词。较早的提醒不改变当前草稿，原生重连位置不能退到旧发言。换局或关闭后忽略旧回调。
- 请求失败按最后可证实的结果归类，保留较早拒绝的标记。先核对来源和访问权限，再让投影与已提交补发共用出站字段清单。实时和重播总线同样收窄原因。保留合法分类、旧记录缺省、玩家同文原话和服务端原件。
- 文件涉及 `src/server/ai/{agent,decision-outcome,failure-reason,orchestrator-deadline}.ts`、`src/server/llm/{client,request}.ts`、`src/server/orchestrator.ts`、`src/server/channels/sse.ts`、`src/server/stream/{bus,committed}.ts`、`src/server/project/{degradation,index}.ts`、`src/server/replay/fallback.ts`、`src/server/routes/stream.ts`、`src/shared/{channels,stream}.ts`、`src/client/{api,stream-recovery,use-stream}.ts`。测试涉及 `tests/server/{batch-cancel,stream,stream-privacy}.test.ts`、`tests/server/project/{project,speech-source}.test.ts`、`tests/client/{api,use-stream}.test.ts`、`tests/client/stream-recovery.test.tsx`。

**本轮联合验证**

- 33 个源码与测试文件和四组交付逐一核对。联合专项 39 个单元文件 584 项、5 个客户端文件 84 项通过，类型、静态、格式通过。隔离副本复跑第十六轮的超窗、第三次失败时序、预言家与女巫权限、旧原因泄漏，加上撤销后同序号重说，8 项通过，副本还原。
- 在联合版本 `77e978a` 上复验关键路径，单元 108 项、客户端 79 项通过。上述两次专项有重叠。`HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42` 在独立目录得到 10 局成功、0 失败，每局各一次 GAME_ENDED。未使用真实付费模型和云配音，AC-1、3 的真实模型 p95 仍未验证。
- 开发分支首次 `pnpm verify` 退出 1。客户端 670 通过，类型、静态、格式通过。单元初验 1782 通过、7 失败，工程检查未跑完。存储约束检查把日期函数的临时 Map 一并拦截，集成时将 `action-moment.ts`、`truth.ts` 与 `replay-chronology.test.ts` 改为按序号查询的局部对象，保留原检查。相关 43 项通过，复查类型、静态和格式通过。
- 集成后单独执行 `pnpm build`、`pnpm exec playwright test -c playwright.perf.config.ts`、`pnpm test:e2e`，退出码均为 0。Chrome 首屏 3 通过，完整端到端 145 通过（约 181 秒）。技能校验通过，追踪检查 0 失败、15 警告。
- `pnpm exec vitest run --project unit --coverage` 复验 1783 通过、6 失败。均在 `tests/server/project/night-visibility.test.ts`，旧用例比较整条私密事件，预期含未分类原因原文。按 D69 和 §8.216，原始事件仍留在服务端，观察者只收到 `unknown`。经负责人确认，仅在本机更新上述文件的两处参数化预期，保留身份、时间、序号与整条记录比较，新增两处原始原因不变断言。未放宽对外读取或写入权限。
- 调整后先对夜间可见性、投影、原话来源、普通读取、动作回执与 SSE 执行 6 文件 103 条专项，全部通过。再在同一工作树执行 `pnpm verify`，退出 0。客户端 670、单元 1789、工程 124 项全部通过。类型、静态、格式、生产构建及产物检查通过，引擎覆盖率行 97.16%、分支 90.06%。Chrome 首屏 3 项通过，完整端到端 145 项通过（181.4 秒）。集成版以同一命令再完成 10 局离线对局，每局各一次终局事件。

### 8.27 断线重说与狼聊故障（2026-12-27）

按索引 §8.217，在 `codex/five-role-playtest-plan` 的 `7c51e12` 上返工。沿用 D68、D69 和 200 帧窗口，未变更发言、重选、取消、自动准备或投票时限。

- C-481（AC-2、5、13）。以对局、序号、席位和本次尝试区分旧稿与新稿。完整重说在冷开、快照续接和普通断点都能恢复否定词。当前尝试真的丢了开头时，新连接不展示后续残句，等新尝试或完整终稿。已有连接继续逐字接收。覆盖同序号和后序号、199/200/201 帧、取消、刷新、私密记录、异会话与终稿去重。
- C-480（AC-9、11、15）。狼聊沿用最终可核实原因。两次动作不合规则、拒绝后空答和请求超时分开呈现，最初的拒绝保留在内部记录。取消、未实际发出的请求不计为故障。只对有权者展示，不发送诊断原文。C-479 的跨夜枪权及 AC-11 见 [013 §8.14](RFC-013-event-panel-spectator-and-truth-view.md#814-枪权与警徽转夜2026-12-27)。
- 修改 `src/server/ai/{agent,decision-delivery,failure-reason,orchestrator-deadline}.ts`、`src/server/llm/client.ts`、`src/server/orchestrator.ts`、`src/server/routes/stream.ts`、`src/server/stream/bus.ts` 和 `src/client/use-stream.ts`。回归涉及 `tests/server/{llm/agent-decision,orchestrator-wolf-ready,stream}.test.ts`、`tests/client/use-stream.test.ts` 和 `tests/client/stream-recovery.test.tsx`。其余文件见 013 §8.14。

**联合验证**

在同版隔离副本实跑上轮评审新增的 15 个本地合成场景，修前 8 个失败、7 个通过。修后对 Star 合并版 `602969a` 原样复跑 15 个均通过。冷开、快照恢复、短稿和原断点在终稿前的台词均为“我不同意”。另跑合并专项 21 文件 325 项和项目类型检查，均通过。各次专项存在重叠，不累计为总数。

狼聊首版专项通过，扩大范围后有 8 项重启和截止回归。恢复向上传递中断，避免入队多读一次注入时钟，按原断言复验 42 文件 590 项通过。重连首版 3 项新测试超时，改为等待订阅就绪再释放尾句，校正私密场景的旧游标。保留原测试超时，接入本地流式响应替身，修正清理回调类型和格式后 6 文件 107 项通过。

开发分支完整 `pnpm verify` 退出 0。客户端 672、单元 1807、工程 124 项通过，格式、静态、类型、构建和产物检查通过。引擎行覆盖率 97.16%，分支 90.06%。Chrome 首屏 3 项和端到端 145 项通过，三段依次为 142.7、5.3、180.3 秒。`HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42` 使用新目录，10 局成功，每局仅一次 GAME_ENDED。前后核对源码和测试与联合版本完全一致。

未调用真实付费模型或云配音。AC-1、3 的真实模型 p95 和单帧停留时长未验证。沿用现有模块边界，部分实现和测试超过 STYLE-6 的 400 行，仍有拆分工作。

### 8.28 中断时保留原时限与终稿（2026-12-27）

`codex/five-role-playtest-plan`，上一待审 `e89d9d8`。按 §8.218 的 C-482 至 C-485 复核同一批已批准的狼聊、拒绝重选、断线恢复和首夜提示。由主会话承接 Star D 组合验证后的修正，没有新增派发。原时限、200 帧窗口、模型调用次数上限、播报设置和可见范围不变。

- `src/server/ai/decision-delivery.ts`、`src/server/orchestrator.ts` 到期即丢弃待写入的狼聊正文与理由。同局同版本恢复时，在原期限内使用原决定，超时后只结算一次。已经准备后可选的补充发言过期不代发。映射拒绝后重选，即使定时回调已先执行，再读取到期决定也保留首次被拒的标志。
- `src/server/stream/bus.ts` 区分从未流式发送的单帧终稿和增量已全部离开窗口的发言。后者仍能取到终稿就按原序号补齐，无法补齐时要求快照。已定稿客户端沿用原有去重。
- `src/client/event-date.ts` 将有权限且有开局依据的首个狼聊补位纳入首夜定位。缺少时间依据仍不猜测。
- 回归文件为 `tests/server/llm/agent-decision.test.ts`、`tests/server/stream.test.ts`、`tests/server/stream-privacy.test.ts`。覆盖到期前、恰好到期和过期，狼聊阶段先结束，相邻发言挤出上句，断点终稿和同号私密故障在总线及对局记录同时存在时的冷开与续传。

在上版隔离副本先跑新增的 12 项，7 项失败。首批修复扩大到 606 项时两项原回归指出已准备者补充发言到期不应代发，保留原断言并修正。补齐村民和狼席两组权限对照后，42 文件 608 项通过。原样复跑 R18A/B/C/G/H/I 的 28 项和上轮 15 项均通过。各组存在重叠，不叠加计数。七份实现与测试文件导入后逐字节核对一致。

开发分支 `pnpm verify` 退出 0。格式、静态、类型、构建与产物检查通过。客户端 672、单元 1821、工程 124、Chrome 首屏 3 项和端到端 145 项通过，三段用时 136.3、5.4 和 181.0 秒。引擎行覆盖率 97.16%，分支 90.06%。新目录 `HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42` 成功 10 局，逐局均只有一次 GAME_ENDED。验收前后核对实现与测试差异一致。

真实付费模型延迟 p95、实际云配音及单帧停留时间未验证。沿用原有模块边界，部分既有文件仍超过 STYLE-6 建议长度。

### 8.29 同局中断前后的决定与终稿（2026-12-27）

分支 `codex/five-role-playtest-plan`，基线 `fb5ec76`。按索引 §8.219 的 C-486 至 C-489 和 Star D 计划处理。原时限、同一决定可用的重试次数、权限、语音及 200 帧窗口不变。覆盖同一服务进程内的对局重入。

- 狼队最后一次表态到期，在没有新消息时按原请求结算，实际准备和该次超时能对应。发言或准备已经生效时，随动作记录原决定。最终发言后中断只补准备。已有新消息时沿用原规则判断是否还需回应。
- 引擎拒绝产生新的事件序号，重选仍在原决定的账上。到期后清空正文和理由，保留已确定的失败分类。仍可用的回答到期未提交则按原预算处理，不接纳迟到的动作。
- 上一句已存但尚未发出终稿，下一席增量挤出上句时补齐或要求读取快照。冷开、按原游标续传、废稿和正常单帧终稿分别核对，保留去重和权限检查。

服务端改动涉及 `src/server/` 下的 `orchestrator.ts`、`ai/decision-delivery.ts`、`ai/orchestrator-deadline.ts`、`store/game-registry.ts`、`store/meta-store.ts`、`routes/stream.ts`、`stream/bus.ts`。测试涉及 `tests/server/llm/` 下的 `decision-delivery.test.ts`、`decision-resume.test.ts`、新增 `decision-reentry.test.ts`，以及 `tests/server/stream.test.ts`、`tests/client/stream-recovery.test.tsx`、`tests/client/use-stream.test.ts`。

旧版九组独立复现共 20 项失败、29 项通过，已剔除初版响应格式不对的夹具。通过本地 SDK 和 HTTP 入口复现种子 3 玩家 2 的狼人收尾在第 4000 毫秒重进时多问一次，整局调用由 6 次变 7 次，出现没有新提议却改刀的情况。修后按原时限只处理一次。另有 6 项拒绝和错误分类、5 项动作写入前后中断的新增测试先失败后通过。

两份入口测试在旧版 25 败、31 过。第一版拦截器漏传提交选项，接续修正后在整合版本 56 项全过。流式组先有 4 项失败，修正冷开游标 0 与初始值混淆后 138 项全过。联合验证 `2ef141a` 的 13 份文件与三组交付逐一一致，复跑本轮 49 项和前两轮 28、15 项原始场景，另跑 47 文件 746 项及项目类型、静态和格式检查，均通过。上述组间有重合，不累计。

开发分支与 Star 联合提交 `38bdad2` 的源码和测试前后核对一致。`pnpm verify` 退出 0。格式、静态、类型、构建及产物检查通过。客户端 674、单元 1904、工程 124、Chrome 首屏 3 项与端到端 145 项通过，三段用时 144.5、5.5 和 183.5 秒。引擎行覆盖率 97.16%，分支 90.06%。新目录 `HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42` 成功 10 局，每局只有一次 GAME_ENDED。

尚未测真实付费模型的 p95、实体手机及实际云配音。已有编排和流式测试等文件仍超过 STYLE-6，新增 `decision-reentry.test.ts` 也超过 400 行建议值。

### 8.30 中断后的狼队准备和降级记录（2026-12-27）

分支 `codex/five-role-playtest-plan`，代码基线 `da577ca`，评审材料 `d0059f2`。依照索引 §8.220 的 C-490、C-491 处理。适用于现有存储生命周期内的同局重入，未改变原时限、模型次数预算、语音和身份权限。

- C-490。最终意见已超时且没有新消息时，写前只暂存原请求序号、席位、收尾状态及已知原因，不保存回复正文。写入故障和结果后只补准备，新消息仍以实际局面为准。取消时的默认准备保留取消结果，不计入失败。
- C-491。普通发言、批量表态和拒绝后重选都在同一次写入中保存生效动作、相应故障和最终结果。失败沿用本次决定的原序号、动作与可见性，成功清零已连续的故障。只有另行写入的结构化理由进入复盘，没写入的理由不从原话推断。

服务端修改 `src/server/orchestrator.ts`、`src/server/store/game-registry.ts` 和 `src/server/ai/` 下的 `decision-delivery.ts`、`decision-settlement.ts`。测试在 `tests/server/llm/` 下，新增 `decision-after-signup.test.ts`、`decision-after-submit.test.ts`、`interrupted-table.ts`、`settlement-edges.test.ts`、`wolf-final-fixture.ts`、`wolf-final-recovery.test.ts`。集成阶段另将 `decision-resume.test.ts`、`commit-deadline.test.ts` 的提交替身改为透传所有参数。原来丢了结算选项，导致 4 次失败。仅改转发，原断言全部保留，同版 58 个文件 858 项通过。

用本地 SDK 替身与真实 HTTP 入口核对两种玩家身份、原决定与准备引用、提交前后、计数和终局。R20A/B/F/G/J/K/L 原版 26 败、26 过，修复后 52 项全过。R19 的 9 组对照 49 项、同版组合 62 文件 896 项通过。各组有重合，不相加。全部新文件最多 395 行。已有编排器、存储等文件仍超 STYLE-6。

在上述实际集成版实跑 `pnpm verify` 通过。客户端 674、单元 1942、工程 124、Chrome 首屏 3、端到端含语音 145 项通过。引擎行覆盖率 97.16%，分支 90.06%。三段用时 199.8、5.8、184.9 秒。`HOWL_FAKE_AI=1 pnpm selfplay --games=10 --seed=42` 十局各有一次终局。

未验证真实模型延迟、付费云配音、实体手机或进程重启后恢复。

### 8.31 玩家先准备与并行取消（2026-12-27）

分支 `codex/five-role-playtest-plan`，代码基线 `ab371db`，评审材料 `b86fd79`。按索引 §8.221 处理 010 AC-8、9、10、11、12、15 和 026 AC-6。沿用现有存储生命周期、原始发言权限和时限。

- C-492。4 号最后一次狼聊请求超时，游戏推进中断。玩家仅按准备，恢复后仍是原来那次决定，只补欠下的准备。玩家补发新意见时，先记原故障，仍可针对新信息作答。`decision-delivery.ts` 和 `orchestrator.ts` 分别维护同夜进度与重新提交时的事件检查。不会因普通重连多申请一次决定。
- C-493。9 号的主动取消若已确认，和已知故障一样保留最小结果。重进时 `orchestrator-deadline.ts` 先看已确认结果。7、8 号两次失败后，9 号取消不构成第三次。受控测试使用额外的单席取消信号，未发现玩家能直接取消单席 AI 的入口。
- C-494。`game-registry.ts` 和 `meta-store.ts` 写后收到异常时，核对能否原样读回该记录。读回同一份时才推进内存批次，继续上抛原错误。写后报错仅在存储替身中注入，普通内存实现未观察到此故障。

回归文件在 `tests/server/llm/`。两组 `wolf-ready-reentry` 与 `signup-recovery` 及其夹具分别验证只按准备、真新话与 10、3999、4000、4001 ms 预算边界。旧版分别 3 败 3 过和 4 败 3 过，修复后 13 项全过。另有 `recovery-store.test.ts` 的 5 项写前、写后、不同记录、读异常与正常写入。新文件最多 392 行，既有编排和存储长文件仍超过 STYLE-6。

评审合成片段初跑 155 项，33 败 122 过。R21K/M 两版在补发消息后有用例未等到预设中断，排除这 42 项，按 R21Q 的时间验证。交付源码下 R21A–J、L、N、P、Q 共 113 项通过，含 R21H 实际界面时间及 R21N 输出订阅者异常。R20 的 9 组 65 项通过。服务端 44 文件 699 项、三组交付版本 83 文件 1118 项通过。各组有重合。

本机 `pnpm verify` 通过。客户端 674、单元 1960、工程 124，类型、lint、格式和构建通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm test` 228.6 秒、Chrome 首屏 3 项 8.5 秒、Chrome 端到端 145 项含语音 237.2 秒。`HOWL_FAKE_AI=1` 的十局对战使用种子 42–51，每局恰好一个 GAME_ENDED。

未验证真实模型延迟、付费配音、实体手机与进程重启恢复。

### 8.32 准备期间的最终意见与已到期的回复（2026-12-27）

分支 `codex/five-role-playtest-plan`，基线 `c84e49c`，评审记录 `bd3dc8e`。按索引 §8.222 处理 010 AC-8、9、10、11、15 及 026 AC-6。两项均需注入一次服务端写前中断，同进程内再推进。无中断对照正常，未据此认定普通刷新能触发。

- C-495。4 号还在考虑最后一句时，玩家先按了准备。`orchestrator.ts` 先核对原请求之后的事件。如果只有准备或被拒的动作，已收到的回复仍按原请求编号和截止时间保存到当前版本。恢复时不用重新问 4 号。3999 ms 沿用原回答，4000 和 4001 ms 按超时处理。
- C-496。新消息到来之前若旧回复已经超时，`decision-delivery.ts` 只保留待结算的超时和关联信息，不再保存正文或理由。先结算旧请求，新消息仍能触发重新讨论。若发言在期限内先到，即使稍后才恢复也不补报超时。已准备的 AI 自愿跟聊过期仍静默丢弃。时间采用服务端判定，玩家传入的时间戳不参与。

原版合成样本 R22B、D、F、G 共 26 败 34 过。修复后 R22A、B、D、E、F、G、H、I 共 100 项通过。初跑额外包含 R22C，因该替身切换到竞选发言后仍返回报名动作，6 项断言不适用，改以 R22I 的 12 项为准。另将新消息的客户端时间偏移正负 60 秒，12 项通过。R21 的 113 项和 R20 的 65 项通过。各组有重合。

新增 `tests/server/llm/wolf-ready-inflight.test.ts` 和 `wolf-expired-reply.test.ts`。原版前者三项失败，后者两败一过，修复后六项全部通过。保留请求号、动作、原发言理由、已用次数、恢复后视角与降级统计的断言。组合回归 85 文件 1124 项、三份类型检查及变更格式和静态检查通过。`orchestrator.ts` 仍为既有超长文件。

`pnpm verify` 通过。客户端 674、单元 1966、工程 124、首屏 3、Chrome 端到端 145 项通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED，技能和追踪检查另行核对。

未验真实模型延迟、付费配音、实体手机与进程重启恢复。

### 8.33 旧版先报降级再发言的复盘凭据（2026-12-27）

分支 `codex/five-role-playtest-plan`，基线 `c8e370c`，评审记录 `a1616ca`。010 AC-11、13，026 AC-6，014 AC-4、7、20。按索引 §8.223 处理 C-497、498。

- `normalize.ts` 对投影已核准的老版本连续两条记录同时核对正反引用、日次、原阶段、席号和正文。先报故障、紧接着写短句也能保留。`replay-labels.ts` 对经授权的旧格式投影使用相同顺序。直接读取和原事件释放后保留相同来源。日期、阶段、引用、席位和短句矛盾时均不署为本人，也不展示无依据的确定归因。
- 旧快照缺少 `speechSource` 和 `evidence`，只在旧版已知格式上提示来源存疑并保留原文。旧降级行仅从旧渲染器的固定格式保留席位和短句，原因未知，不从同文推导作者。不透传任意技术文案。
- `tests/server/replay-origin.test.ts` 先有 9 败 9 过，修复后相邻服务端 23 文件 234 项、客户端 8 文件 61 项通过。独立片段 R23L、O 的 11 个样本全部通过。补充 AC-4 诊断字段从事件与载荷去掉前后整份终局快照的相等断言，保留原 `reason` 检查。

`pnpm verify` 通过。客户端 695、单元 1990、工程 124、首屏 3、Chrome 150 全部通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

未实测付费模型、云语音、用户实际旧局、实体手机或其他浏览器。

### CR-032 · 旧版先报错，后代发（2026-12-27）

修复上轮复现的跨序号问题。公开视角读取投影已核实的原序号，不再用相差一条限制关联。旧快照仍须双向唯一、同日同轮、席位和正文相符。故障先于短句时，仅允许中间逐条为其他席位的故障，不跨过正常操作，不据此向公开视角补入隐藏内容。

在 `tests/server/replay-origin.test.ts` 沿用先报错的真实终局，间隔 0、1、2 个其他席位的私密故障。核对公开投影、缺少隐私文字、视角摘要、读取与释放。旧版两项失败。有效 R24B 五项含反向顺序、过麦隔断均通过。连同赛后输入与默认行动，R24B/P/G 旧版 8 败 5 过，隔离修复版 13 项通过。无效的 R24H 隔断样本不计。开发分支仅纳入本组三个文件。

`pnpm verify` 通过。客户端 700、单元 2000、工程 124、首屏 3、Chrome 152 全部通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

### CR-032 · 真实模型浏览器计时（2026-12-27）

AC-1、AC-3 与 NFR-1 仍缺合格样本。按本次实测授权，最多 2 局，合计最多 200 次模型请求。两局自然结束，实际共 180 次，含非发言决策和重试。没有继续开局或使用付费语音。

在 `5f74b5e`（产品同 `dabbf02`）按项目服务端配置和真实 DeepSeek 接口运行，独立内存存储、本机 Chrome、屠城、种子 15、1 号、关闭语音。浏览器监听本局 SSE，从该席该序号首次思考或增量到思考提示或首字可见，以及收到终稿且完整正文可见。连续两帧核实，严格按每局升序第 ⌈0.95n⌉ 位计算。播报关闭，本次不验证声音。两局均为单条连接，未观察到断线、浏览器错误或未配对草稿。

| 局次 | 模型请求 | 发言轮次 | 其中代发 | 可见进度 p95 | 完整正文 p95（含代发） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 92 | 23 | 0 | 9.5 ms | 12,109.2 ms |
| 2 | 88 | 25 | 1 | 10.4 ms | 27,246.6 ms |

这里的进度均为思考提示。第二局第 17 次未观察到首字增量，30,006.4 ms 收到系统代发，30,060.3 ms 可见。第 24 次首字在 26,839.3 ms 到达，27,231.1 ms 收到终稿，27,246.6 ms 显示完整正文。不能从浏览器时钟反推服务端请求截止点。两局都不足单局连续 30 次，不拼局、不排除超时后宣称通过。第二局的观测值超过 20 秒目标。原始计时和计数明细只留在本机，未导出对局原文。

### CR-032 · 追加两局浏览器实测（2026-12-27）

版本 `72e5685`，同一台 Windows、Chrome 1600×1200 与项目服务端 DeepSeek 配置。两局独立内存对局，屠城、1 号女巫、语音关闭。按上节相同的首个 SSE 至两帧可见计时，序号和席位匹配。样本包括系统代发，未过滤慢句。两局均自然终局，单连接，未观察到错误、重连、漏配或取消。未使用付费配音，未保存对局正文。

| 本地时段（UTC+8） | 种子 | 模型请求 | 发言回合 | 其中代发 | 进度 p95 | 完整正文 p95 |
|---|---:|---:|---:|---:|---:|---:|
| 18:25:36–18:28:28 | 31 | 71 | 18 | 1 | 155 ms | 30,853.2 ms |
| 18:29:17–18:34:34 | 32 | 90 | 23 | 0 | 31 ms | 19,032 ms |

第一局第 4 次在 30,016.4 ms 收到系统代发，30,853.2 ms 可读。第二局第 22 次在 24,228.5 ms 收到终稿，24,363.8 ms 可读。浏览器计时不能证明服务端越过截止。两局分别取升序第 18、22 位，前者观察值超过 20 秒。按采集时的单局连续 30 次要求，两局都不足，AC-1、3 暂未验证。与上次不同版本分开。此次授权的两局用完，合计 161 次请求，未用完的请求额度不另开局。

本机仅留元数据。核对请求和样本连续性，移除任一类记录的首行均使核对失败。原始计时文件 SHA-256 为 `18e8d2ab2bd205f6fe37b0355d76c2885ce91478d6dfa158a54bf6170e815de0`。

### CR-032 · 同一局连续 30 个公开发言回合（2026-12-27）

同版 `72e5685`，本地时间 18:36:45–18:46:34（UTC+8），Windows、Chrome 1600×1200、项目配置的 DeepSeek，关闭配音。新建独立内存局，屠城，种子 34，1 号女巫，本局首轮白天主动报身份。规则、时限、模型配置、思考模式和观测点未改。追加授权最多 3 局，实际用了 1 局和 92 次模型请求，记录第 30 次即停。此次与上节共 3 局、253 次请求，各局单独计算。请求计数包括非发言决定，金额未知。

**完整发言未达标。** 30 个连续 AI 发言回合中有 25 次角色发言、5 次系统代发。第 29 顺位的首个 SSE 至可见进度为 111.3 ms（目标 ≤ 2 秒），至完整可见为 30,151.4 ms（目标 ≤ 20 秒）。22 次在 20 秒内。5 次代发均纳入失败体验，不能把它们写成角色原话或据此声称取得 30 次成功生成。仅供定位的 25 次正常回复，完整可见第 24 顺位为 22,717.1 ms，仍超过 20 秒。不拼接短局，不剔除慢句，不以此签收 AC-1、3。第 30 次就停止采样，不能由本局推断自然终局用时。

| 局内第几次 | 来源 | 至首段正文（ms） | 至收到终稿（ms） | 至完整可见（ms） |
|---:|---|---:|---:|---:|
| 2 | 系统代发 | 无 | 30011.9 | 30135.2 |
| 7 | 角色 | 27823.2 | 28224.1 | 28260.2 |
| 12 | 角色 | 20778.7 | 21316.9 | 21467.1 |
| 20 | 系统代发 | 无 | 30008.2 | 30053.6 |
| 21 | 系统代发 | 无 | 30014.9 | 30151.4 |
| 23 | 系统代发 | 无 | 30017.4 | 30174.5 |
| 24 | 系统代发 | 无 | 30001.7 | 30105.7 |
| 26 | 角色 | 22348.8 | 22624.1 | 22717.1 |

八次慢句均只有一次思考事件，终稿到达时已超过 20 秒。对应时段未见中途另发模型请求。正常慢句的首个公开正文片段也都晚于 20 秒。全局收到终稿至可读的差值 p95 为 157.1 ms。浏览器收包时间不等于服务端截止时刻，不能从这些数字区分服务排队、网络、思考或正文生成各自的耗时。没有更改重试、提前补位或放宽验收。

原始计时文件 SHA-256 为 `75438f4f6cab6993e91bfdef231bffbcaad5fbba7397355078a7d2cb41619543`。单连接，30 条公开终稿均与可见记录匹配，无取消、失配、跳过、页面或流错误。复算请求计数、顺序和两项 p95 与记录相符，分别删除首条请求、首条样本的反例均被检出。只保存脱敏元数据。

### CR-033 · 公开发言思考强度隔离试验（2026-12-27）

D70 仅批准两局本地试验。低强度下两局分别在 26、24 次发言回合自然结束。全文 p95 分别为 30,019.7、9,251.6 ms。前者有 2 次超时补位及 1 次正常慢句，后者有 1 次超过 20 秒。均不满足单局连续至少 30 次的采样长度。详见 [CR-033 试验结果](../changes/CHANGE-REQUEST-033.md#隔离试验结果)。正式游戏保持 D36。该对照不改变 AC-1、3 结论或 RFC 状态。
