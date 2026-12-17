# RFC-011 · 玩家视角、发言输入与通道抽象

**Features**: F21, F22, F23, F63, F64
**Depends on**: RFC-005, RFC-007
**Rules**: ARCH-1, SEC-4, SEC-5, UI-1, UI-2, UI-4, STYLE-2, RUL-14, RUL-15, RUL-17, RUL-18, RUL-19, RUL-22, RUL-23
**Complexity**: Medium

---

## 1. 摘要

交付玩家与对局之间的**接口层**：玩家能看到什么（身份卡与信息视图）、能说什么（受约束的自由发言）、以及这两件事如何与规则引擎隔离（通道抽象）。

通道抽象把文本输入输出与规则引擎隔开：引擎只接收 action、产出事件（ARCH-1），服务端用 `InputChannel` / `OutputChannel` 等待玩家输入、推送 AI 增量。现行共享契约是 **27 个 phase / 18 类 action / 39 类 event**（`src/shared/domain.ts` / `actions.ts` / `events.ts`）。RFC-018 / RFC-022 / RFC-024 / RFC-025 / CR-020 在这一层叠上了狼队聊天室、竞选与警徽、遗言、语音播放门闸 `VoiceGate` 与真人回合可操作门闸 `TurnGate`。

## 2. 技术方案

### 2.1 玩家信息视图

玩家视图完全由 `project({ state, events, observer: playerSeat, pending })` 驱动（UI-1 / SEC-5），本 RFC 不另写一套裁剪逻辑。现行投影还带 `sheriffSeat` / `badge` / `sheriff` / `sheriffOrderOptions` / `speech` 等公开派生字段，以及 19 个 pending 值 + `null`（`src/shared/project.ts`）。

身份卡展示三件事：**技能**、**目标**、**剩余次数**。角色差异通过读取投影的 `roleKnowledge` 决定展示项：

| 角色 | 额外展示 |
|---|---|
| 预言家 | 历史查验列表（目标 + 结论） |
| 女巫 | 解药 / 毒药是否已用 |
| 猎人 | 开枪条件是否满足（存活且非被毒杀） |
| 狼人 | 队友席位 |

### 2.2 玩家输入与阶段计时

- **时长来自 RUL-17**：`src/server/config/phase-timers.ts` 的 `PhaseTimers` 是各阶段时长的唯一来源；`timeoutForPhase(phase)` 是相位 → 毫秒的唯一映射。默认白天发言 / PK 发言 / 遗言 / 竞选 / 夜间技能等 120 秒，狼队讨论 100 秒、狼队投票 20 秒；全部可用环境变量覆盖（`HOWL_DAY_SPEECH_MS`、`HOWL_LAST_WORDS_MS` 等）。旧的 60 秒固定值已被 RUL-17 取代。
- 单轮最多 **300 字**；前端限制与后端校验**都**要做（SEC-4）。字数按 Unicode 字符数算。
- 超时：自动提交当前已输入内容（UI-4）；草稿通过 `POST /api/games/:id/input` 同步到服务端，由 `HttpInputChannel` 在到期时归一为 `timeout`。
- 空输入：超时且无草稿 / 空白 → `skip`，产出 `SPEECH_SKIPPED` 事件（RUL-7）。真实路由对空文本 `SPEECH` 返回 `400 VALIDATION_FAILED`，要求客户端改发 `SPEECH_SKIP`；`SPEECH_SKIP` 被接受后同样兑现挂起的输入（`submit('')` → `skip`）。
- 提交后文本原样进入 action，由投影与注入层负责把它安全地送进 AI 上下文（RFC-007）。
- **输入范围是现行 27 phase**：除白天发言 / 投票、夜间行动外，还包括 RFC-024 的 `DAY_LAST_WORDS`、RFC-020 的 `DAY_PK_SPEECH`、RFC-018 的狼队聊天室 `NIGHT_WOLF_CHAT`，以及 RFC-022 的 `DAY_SHERIFF_SIGNUP` / `SPEECH` / `WITHDRAW` / `VOTE` / `PK` / `RUNOFF` / `FINAL_SPEECH` / `DAY_BADGE_TRANSFER` / `DAY_SHERIFF_ORDER`。`InputPrompt.kind` 区分 `speech` / `vote` / `action`。
- **多类 action 的兑现**：`POST /api/games/:id/actions` 在引擎**接受**（结果事件中没有 `REJECTED`）之后，才把 `channels.submit` 交给挂起的输入；校验失败或被引擎拒绝时不兑现。当前接受→文本映射见 §2.3。RFC-018 的狼聊可多次 `WOLF_CHAT`、`WOLF_READY` 会唤醒等待；RFC-022 的竞选 / 警徽输入也逐条兑现。`WOLF_VOTE` 的确认 / 改票不走 `channels.submit`，由编排层重读状态与 `stale → null` 处理。
- **真人回合门闸（RUL-23）**：`playerAction` 先 `await voiceGate.waitForPlayback()`（RFC-025 语音播完 / 15 秒心跳失联自动放行），再 `await turnGate.waitForReady(turnKey(phase, day, seat))`（语音播完 + 阻塞弹窗关闭 + 输入区可操作）之后才 `input.read(...)`。blocked 时不调 `read`；计时开始后客户端报 blocked 会调用 `HttpInputChannel.pause()`、ready 再 `resume()`。起点用 `TurnGate.startedAtFor`（放行时刻），刷新不回满。
- **`stale → null`**：玩家已在路由抢先提交或相位 / 行动者已变时，`playerAction` 的 100ms 轮询返回 `stale`，函数返回 `null`，`runGame` 重读记录后 `continue`，不把「这一回合已由服务端处理」当成「没有动作」而退出（CR-020）。
- **到点必须结算（RUL-22）**：限时阶段到达服务端权威截止点后用该相位的合法默认动作补齐，不能无限等挂起的输入。

### 2.3 通道抽象

```ts
export type PlayerInput =
  | { kind: 'speak'; text: string }
  | { kind: 'skip' }
  | { kind: 'timeout'; text: string };

export interface InputPrompt {
  seat: SeatId;
  timeoutMs: number;
  kind: 'speech' | 'vote' | 'action';
}

export interface InputChannel {
  read(prompt: InputPrompt): Promise<PlayerInput>;
  close(): void;
}

export interface OutputChannel {
  thinking?(seat: SeatId, id: number): void;
  emit(chunk: SpeechChunk): void;
  degraded?(seat: SeatId, id: number, detail?: DegradedDetail): void;
  flush(): Promise<void>;
}
```

**通道住在服务端**，不在浏览器里——这是 `ARCH-9`（服务端持有全部对局状态）的直接后果：

- `InputChannel` 的实现是 `HttpInputChannel`（`channels/http.ts`）：挂起 Promise；`submit(text)` 由 `POST /actions` 兑现并返回是否有人真的在等；超时由服务端计时器触发；`setDraft()` 让超时交回草稿；`pause()` / `resume()` 给门闸停表 / 续表；`close()` 清理挂起。`kind: 'action'` 的空超时返回 `{ kind: 'timeout', text: '' }`，不是 `skip`（狼队聊天室每 200ms 轮询不能自动准备）。
- `OutputChannel` 的实现是 `SseOutputChannel`（`channels/sse.ts`）：把 `thinking` / `emit` / `degraded` 推到 RFC-010 的 SSE 端点。
- `TurnGate`（`channels/turn.ts`）与 `VoiceGate`（`channels/voice.ts`）是上述等待的服务器侧门闸：`turnKey(phase, day, seat)` 做 key，`report(key, 'ready' | 'blocked')` 心跳，`waitForReady(key)` 放行并记录 `startedAtFor(key)`；连续 15 秒无心跳自动放行。
- `ChannelRegistry`（`channels/session.ts`）为每局持有 input / output / voiceGate / turnGate 实例。
- `POST /api/games/:id/actions` 接受后的兑现映射：

| action | 交给 `channels.submit` 的文本 |
|---|---|
| `SPEECH` | `text` |
| `SPEECH_SKIP` | `''`（→ `skip`） |
| `VOTE` | `target`，弃权为 `''` |
| `SELF_EXPOSE` | `''` |
| `WOLF_CHAT` | `text` |
| `WOLF_READY` | `''` |
| `SEER_CHECK` | `target` |
| `WITCH_ACT` | `potion` 或 `potion:target`（`potion === 'none'` 时为 `'none'`） |
| `HUNTER_SHOOT` | `target`，不开枪为 `''` |
| `SHERIFF_SIGNUP` | `'run'` / `'no'` |
| `SHERIFF_WITHDRAW` | `'withdraw'` / `'stay'` |
| `SHERIFF_VOTE` | `target`，弃权为 `''` |
| `BADGE_TRANSFER` | `target` / `'tear'` |
| `SHERIFF_ORDER` | `${startSeat}:${direction}` |

- 浏览器只做两件事：渲染投影、把玩家输入 POST 上去。它**不推进状态机**。
- RFC-015 的 headless 用 `ScriptedChannel` 替换 `HttpInputChannel`；引擎**不知道**通道的存在（ARCH-1）。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/shared/channels.ts` | `InputChannel` / `OutputChannel` / `InputPrompt` / `PlayerInput` / `SpeechChunk` / `DegradedDetail` 类型 |
| `src/server/orchestrator.ts` | 编排层 `runGame` / `playerAction`：推进引擎、调用通道、串起 AI 与玩家；`VoiceGate` → `TurnGate` → `input.read`；`stale → null` |
| `src/server/channels/http.ts` | `HttpInputChannel`（挂起 Promise + 超时 + `pause` / `resume` + 草稿） |
| `src/server/channels/sse.ts` | `SseOutputChannel` |
| `src/server/channels/turn.ts` | `TurnGate` / `turnKey`（RUL-23） |
| `src/server/channels/voice.ts` | `VoiceGate`（RFC-025） |
| `src/server/channels/session.ts` | `ChannelRegistry`（每局一份通道与门闸） |
| `src/server/config/phase-timers.ts`、`src/server/project/timer.ts` | RUL-17 可配置阶段时长；`phaseTimer` |
| `src/server/routes/games.ts` | 多类 action 的通道兑现；`/input` 草稿；`/turn` / `/voice`；`/timer` 与主视图同一口径 |
| `src/server/game-loop.ts` | 生产接线：`runGame` 传 `voiceGate` / `turnGate` |
| `src/server/view/id-card.ts` | 身份卡数据（只读投影） |
| `src/client/components/IdCard.tsx`、`src/client/components/SpeechInput.tsx`、`src/client/api.ts` | 身份卡、发言输入（界面主体由 RFC-012 验收）、投影 / 输入 API |
| `tests/server/channels.test.ts`、`tests/server/speech.test.ts`、`tests/server/id-card.test.ts`、`tests/server/orchestrator.test.ts`、`tests/server/orchestrator-full.test.ts`、`tests/server/turn-gate.test.ts`、`tests/server/voice-gate.test.ts`、`tests/server/phase-timer.test.ts`、`tests/server/sheriff-integration.test.ts`、`tests/server/channel-fulfillment.test.ts` | 本 RFC 的单元 / 集成证据 |
| `tests/security/channel-isolation.test.ts` | AC-9 / 10 / 14 的静态方向断言 |
| 文档 | 本文件 §8、`RFCS.md`、`TEST-STRATEGY.md`、`README.md` |

## 4. 实现要点

- **倒计时以服务端为准（RUL-17 / RUL-23）**：`HttpInputChannel` 持有超时计时器，到点自行产出超时输入；客户端的倒计时只是显示。玩家回合先等 `VoiceGate.waitForPlayback()`，再等 `TurnGate.waitForReady(turnKey(phase, day, seat))`，放行时刻由 `startedAtFor` 记住——刷新页面不会重置或回满计时。`GET /api/games/:id` 的 `timer` 与 `GET /api/games/:id/timer` 共用 `phaseTimer(record, phase, loadPhaseTimers(), now, startedAt ?? now)`：**全相位**（含 `DAY_PK_SPEECH`、竞选、遗言）统一，没有旧 60 秒快路径。
- **暂停 / 继续**：计时开始后客户端报 `blocked`，编排层调用 `HttpInputChannel.pause()`；恢复 `ready` 后 `resume()`，剩余时间不清零；15 秒无心跳由 `TurnGate` 自动放行。
- 输入通道的计时用单调时钟（`performance.now()` 或 `process.hrtime.bigint()`）计算剩余时间，不用 `setInterval` 累加——后者在后台标签页会漂移；阶段级倒计时由 `phaseTimer` 按事件时间戳计算。
- 字数上限按 **Unicode 字符数**计算（`[...text].length`），不是 `String.length`（后者把 emoji 算两个）。
- 输入框在倒计时最后 10 秒切换视觉状态，但**不得只靠颜色**表达（A11Y-3，RFC-012 落实）。
- 弃权事件必须带明确类型，便于复盘的 AI 阅读（「3 号弃权」本身是信息）。
- 浏览器端不得持有可推进的状态机副本：它只渲染 `GET /api/games/:id` 返回的投影。
- **`stale → null`**：路由已经接受玩家动作（或相位 / 行动者已变）后，`playerAction` 返回 `null`，`runGame` 重读后 `continue`；不能当成「没有动作」而 `break`。

## 5. 验收标准

1. 玩家视图只包含自己的角色；对全部 9 个席位各跑一次，断言视图中出现的角色字段只有观察者自己的
2. 身份卡展示当前技能、目标与剩余次数；预言家额外展示查验历史，女巫额外展示剩余药水，猎人额外展示开枪条件，狼人额外展示队友席位
3. 用 DOM 扫描断言界面上不出现其他玩家的角色名或角色 id
4. 发言 / 遗言 / PK / 竞选等玩家相位有可配置倒计时：默认 120 秒（RUL-17，`HOWL_DAY_SPEECH_MS` 等可覆盖），界面可见剩余秒数
5. 单轮输入超过 300 个 Unicode 字符时无法继续输入；直接向后端提交超长文本时被拒绝（返回 4xx）
6. 倒计时归零时自动提交已输入内容，且该内容完整进入事件流
7. 超时且输入为空时产出 `SPEECH_SKIPPED` 事件，对局继续；空文本 `SPEECH` 路由返回 400，须改发 `SPEECH_SKIP`
8. 玩家提交的发言原样出现在投影给其他 AI 的上下文中，并带 `seat` 标记（复用 RFC-007 的 `<public_utterance>` 注入格式）
9. 输入与输出都经过 `InputChannel` / `OutputChannel` 接口：静态断言 `src/engine/` 中不出现这两个类型；**服务端存在兑现路径**——`POST /actions` 在引擎接受（响应无 `REJECTED`）后通知挂起的输入通道，被拒绝时不通知；覆盖现行多类 action（`SPEECH` / `SPEECH_SKIP` / `VOTE` / `SELF_EXPOSE` / `WOLF_CHAT` / `WOLF_READY` / `SEER_CHECK` / `WITCH_ACT` / `HUNTER_SHOOT` / `SHERIFF_SIGNUP` / `SHERIFF_WITHDRAW` / `SHERIFF_VOTE` / `BADGE_TRANSFER` / `SHERIFF_ORDER`）；七条新路径各有路由级回归锁
10. 编排层在服务端：静态断言 `src/client/` 不 import `src/engine/`，且客户端代码中不出现 `reduce(`（ARCH-9）
11. 用 stub 通道（预置输入序列）能在**无浏览器、无 LLM** 的情况下把一局跑完
12. 新增一个通道实现（如 `ScriptedChannel`）不需要修改 `src/engine/` 与 `src/shared/` 之外的任何文件
13. 倒计时以服务端为准且与 RUL-17 / RUL-23 一致：`GET /api/games/:id` 与 `GET /api/games/:id/timer` 同口径，所有相位走 `phaseTimer`（含 `DAY_PK_SPEECH` / 竞选 / 遗言，无旧 60 秒快路径）；玩家回合用 `TurnGate.startedAtFor` 的放行点覆盖起点，刷新不回满，超时仍按原起点触发
14. 引擎依赖方向不变：`src/engine/` 仍只依赖 `src/shared/`
15. 真人回合门闸接线：`runGame` 在 `input.read` 之前依次等 `VoiceGate.waitForPlayback()` 与 `TurnGate.waitForReady(turnKey(phase, day, seat))`；blocked 时不调 `read`，ready 后才放行，放行点即计时起点；计时开始后 blocked → `HttpInputChannel.pause()`，ready → `resume()`
16. 编排层 `playerAction` 在路由已抢先提交（或相位 / 行动者已变）时返回 `null`，`runGame` 重读记录后继续主循环而不是退出；`stale` 不能变成 `break` 或重复提交 `REJECTED`
17. 共享契约与输入相位同步：27 个 phase / 18 类 action / 39 类 event；`InputPrompt.kind` 覆盖 `speech` / `vote` / `action`，输入等待覆盖 `DAY_LAST_WORDS`、`DAY_PK_SPEECH`、`NIGHT_WOLF_CHAT` 与 RFC-022 的全部竞选 / 警徽相位

> **边界说明（`CHANGE-REQUEST-010`，用户选 A）**：「启动整局循环的生产入口」迁移到 **RFC-012**。本 RFC 只保证接线与兑现；`runGame` 是编排层的能力，由 RFC-012 的入口驱动。`RFCS.md` 的依赖表已登记 RFC-012 → RFC-011。AC-3 / AC-4 的界面部件与 DOM 断言（D-5）同样由 RFC-012 验收。

## 6. 边界与测试

- **语音**：语音播报同步与 AI 声线已由 RFC-025 / RFC-027 交付：`VoiceGate`（`src/server/channels/voice.ts`）在真人回合前等播放结束，15 秒心跳失联自动放行。**玩家语音识别**归 `RFC-028`（Planned）；本 RFC 的 `InputChannel` 仍只传文本，不预设音频 API。
- **不做**：新手引导（RFC-012）、事件面板（RFC-013）。
- **测试**：stub 通道是本 RFC 的关键测试工具，也是 RFC-015（headless）的复用基础。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-011-1 | 发言倒计时与 300 字上限 | **(assumption)** 时长按 RUL-17 可配置（默认 120 秒，原 60 秒假设已由 RUL-17 取代）；300 字沿用 PRD OQ-12 |
| Q-011-2 | 超时后是否允许撤回已自动提交的内容 | **(assumption)** 不允许；提交即生效 |
| Q-011-3 | 通道接口是否需要支持「中途打断」 | **(assumption)** v1 不支持；语音播报由 `VoiceGate` 等待、计时可 `pause` / `resume`，语音输入接口（RFC-028）再扩展 |

---

## 8. Implementation Notes

> 实现记录（`RULES DOC-1`）。前置 RFC-005 / RFC-007 均已 `Reviewed`。

### 8.1 批准记录

| 项 | 结论 |
|---|---|
| 客户端范围 | **A 方案**（用户选）：服务端的通道、编排、玩家视图与发言规则先做；身份卡与输入框两个界面部件留到 RFC-012 |

### 8.2 偏离与实现决定

| # | 决定 | 为什么 |
|---|---|---|
| **D-1** | 发言规则（字数、弃权、倒计时）做成 `src/server/speech.ts` 的**纯函数** | 前端限制与后端校验要共用同一组判据（SEC-4）；纯函数现在就能测，也方便界面直接导入 |
| **D-2** | `HttpInputChannel` 用注入的单调时钟，超时用 `setTimeout` | 「刷新不回满」的前提是起点在服务端；用 `setInterval` 累加会在后台标签页漂移 |
| **D-3** | 身份卡 `buildIdCard(ctx)` **只读投影** | UI-1 / SEC-5：玩家能看到的只能是投影里有的。另写一套裁剪逻辑就等于开了第二个真相来源 |
| **D-4** | 编排层 `runGame` 通过注入的 `decide` 拿 AI 决策，**不在这一层判断角色** | 引擎与通道都只认 action；决策来源（模型 / 脚本）属于可替换件 |
| **D-5** | 界面部件与 DOM 断言（AC-3 / AC-4）不在本 RFC | 用户选 A；`tests/client/` 目前仍是无 DOM 环境 |
| **D-6** | `seatToAct` 从公开事件的发言游标推断「轮到谁」 | 投影的 `publicEvents` 里有 `SPEECH` / `SPEECH_SKIPPED`；不另传一份游标，避免第三份真相 |

### 8.3 文件清单（FILES CHANGED）

> 2026-12-17 按现行共享契约更新（27 phase / 18 action / 39 event；含 RFC-018 / 022 / 024 / 025 与 CR-020 的接线）。

| 类别 | 文件 |
|---|---|
| 共享 | `src/shared/channels.ts`（`InputChannel` / `OutputChannel` / `InputPrompt` / `PlayerInput` / `SpeechChunk` / `DegradedDetail`）、`src/shared/speech.ts`（默认 120 秒） |
| 服务端 | `src/server/speech.ts`、`src/server/orchestrator.ts`、`src/server/channels/{http,sse,turn,voice,session}.ts`、`src/server/config/phase-timers.ts`、`src/server/project/timer.ts`、`src/server/routes/games.ts`、`src/server/game-loop.ts`、`src/server/view/id-card.ts` |
| 客户端 | `src/client/components/{IdCard,SpeechInput}.tsx`、`src/client/api.ts` |
| 测试 | `tests/server/{channels,speech,id-card,orchestrator,orchestrator-full,turn-gate,voice-gate,phase-timer,sheriff-integration,channel-fulfillment}.test.ts`、`tests/security/channel-isolation.test.ts`、`tests/helpers/day.ts` |
| 文档 | 本文件 §8、`RFCS.md`、`TEST-STRATEGY.md`、`README.md` |

Round 11 修复（C-274 ~ C-278）改动的文件：`RFCs/RFC-011-…md`、`TEST-STRATEGY.md`、`RFCS.md`、`src/server/routes/games.ts`、`src/server/project/timer.ts`、`src/shared/speech.ts`、`tests/server/speech.test.ts`、`tests/server/channels.test.ts`、`tests/server/turn-gate.test.ts`；新增 `tests/server/channel-fulfillment.test.ts`、`tests/helpers/day.ts`；本轮提交：`fix(rfc-011): close Round 11 review blockers`（`main`）。

### 8.4 验收逐条

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `id-card.test.ts` · 9 个席位的投影里 `"role":` 只出现一次，结构扫描无他人角色值 | PASS |
| 2 | 同上 · 五种角色的技能 / 目标；预言家查验史 / 女巫两瓶药 / 狼人队友 / 猎人开枪条件 | PASS |
| 3 | — | 推迟到 RFC-012（D-5） |
| 4 | `phase-timer.test.ts` · 全相位默认值与 `HOWL_DAY_SPEECH_MS` 覆盖；`speech.test.ts` · `DAY_SPEECH` / `DAY_PK_SPEECH` 的 `/timer` 120 秒；界面的剩余秒数读投影 timer | PASS（服务端；界面 D-5 归 RFC-012） |
| 5 | `speech.test.ts` · emoji 算一个字符；300 可、301 不可；真实路由 301 字 → 400 | PASS |
| 6 | `speech.test.ts` + `channels.test.ts` · 超时用已输入内容（`normalizeInput` 的 `timeout` 分支） | PASS |
| 7 | 同上 · 超时且为空 → `skip`，编排层产出 `SPEECH_SKIPPED`；空文本 `SPEECH` → 400，`SPEECH_SKIP` 兑现挂起输入 | PASS |
| 8 | `llm/prompts.test.ts` · `public_utterance seat="5"` 进入 AI 上下文；`orchestrator.test.ts` · 玩家原话进入 `SPEECH` 事件 | PASS |
| 9 | `channel-isolation.test.ts` · engine 无通道类型；`channels.test.ts` · 接受后通知 / 拒绝不通知；`channel-fulfillment.test.ts` · 7 条新路径逐条；`sheriff-integration.test.ts` · signup | PASS |
| 10 | 同上 · `src/client` 不 import `@engine/`、不出现 `reduce(` | PASS |
| 11 | `orchestrator.test.ts` + `orchestrator-full.test.ts` + `channels.test.ts` · stub 通道整局 → FINISHED | PASS |
| 12 | `channels.test.ts` · 脚本化 `InputChannel` 推进对局，引擎零改动 | PASS |
| 13 | `speech.test.ts` C-278（120 秒 / `DAY_PK_SPEECH` / 递减 / `SPEECH_SKIPPED` / 410）；`turn-gate.test.ts` · `startedAtFor` 覆盖主视图与 `/timer` | PASS |
| 14 | `channel-isolation.test.ts` · `src/engine` 不 import `@server/` / `@client/` | PASS |
| 15 | `turn-gate.test.ts` · blocked 不 `read` / ready 放行 / 放行点起算 / pause → resume；`channels.test.ts` · `HttpInputChannel.pause` / `resume` | PASS |
| 16 | `playtest-regressions.test.ts` · 路由已落盘后继续计票；`orchestrator.test.ts` · 相位已变不重复提交 | PASS |
| 17 | `tests/shared/{domain,actions,events}.test.ts` · 27 / 18 / 39；`orchestrator.test.ts` · 玩家相位覆盖 | PASS |

### 8.5 验证输出（实跑）

```
$ pnpm typecheck → exit 0
$ pnpm exec vitest run --project unit tests/server/{speech,channels,channel-fulfillment,turn-gate,phase-timer,sheriff-integration,orchestrator,orchestrator-full,voice-gate,game-loop,voice-http}.test.ts → 11 files / 144 tests passed
$ pnpm test → unit+client 125 files / 1217 tests passed；meta 7 files / 35 tests passed
$ pnpm lint → exit 0
$ pnpm format:check → exit 0
```

### 8.6 已知缺口

> 2026-12-17 更新：旧的「`HttpInputChannel` 超时交空文本」已由 Round 1 的 `setDraft()` 关闭；「生产入口」已由 RFC-012 的 `game-loop.ts` + `runGame` 交付。当前只剩本 RFC 范围外的事项：

| 缺口 | 说明 | 归属 |
|---|---|---|
| 界面部件与 DOM 断言 | AC-3 / AC-4 的界面可见部分（D-5 顺延） | RFC-012 |
| 玩家语音输入 | F61 / RFC-028（Planned）；本 RFC 的 `InputChannel` 仍只传文本 | RFC-028 |

### 8.7 Round 1 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **AC-5** 后端接受 301 字 | 真实 `POST /actions` 返回 200，发言原样进事件流 | 路由层加校验：`SPEECH` 超过 300 个 Unicode 字符返回 `400 VALIDATION_FAILED`。补走路由的用例；反向探针会红 |
| **AC-6** 超时丢内容 | `HttpInputChannel` 超时永远交空文本 | 新增 `setDraft()`：客户端同步草稿，超时与 `submit` 都用它。补用例（超时交出草稿）；反向探针会红 |
| **AC-6/7/11** 编排层空转 | `runGame` 传 `pending: null`，`seatToAct` 恒 `undefined`，`playerAction` 不可达；测试里 `steps >= 0` 恒真 | 新增 `seatToSpeak(state)`：从 `DAY_SPEECH` 与发言游标推断该谁说话；`project` 的 `pending` 按阶段给出。补「玩家是 wolf 的席位推进到白天」用例，断言 `input.read` 被调用且产出 `SPEECH` |
| **AC-1/2** 证据空转 | 身份卡用例只测种子里恰好是预言家的 1 号；`IdCard` 没有「目标」字段 | 新增 `goal`（每个角色一句目标）；测试按种子扫出五种角色各验一次。补「每个角色都有技能与目标」的总用例 |
| **AC-12** 没有生产调用者 | `src/client/api.ts` 未交付；通道只被测试引用 | 交付 `src/client/api.ts`（读投影、提交输入、订阅流）；`SseOutputChannel` 与 `HttpInputChannel` 的接口由编排层消费，界面接线在 RFC-012 |
| **AC-13** 只有纯函数 | 没有「服务端起点」的集成证据 | `HttpInputChannel` 用注入的单调时钟；补「没有挂起时 `submit` 返回 false」用例，证明输入不会跨轮串位 |

```
$ pnpm test → 74 files / 616 tests
```

### 8.8 Round 2 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **SEC-5 违规**（最严重） | `runGame` 用玩家席位投影后，把同一个 `ctx` 递给 AI 的 `decide`——AI 能看到玩家的角色与私有知识 | 改成 `ctxFor(observer)`：每个席位投影自己。补用例断言 `decide` 收到的 `ctx.self.seat` 恒等于被问的席位；反向探针（换成玩家投影）会红 |
| **AC-11 没跑到终局** | 旧用例 `steps >= 0` 恒真，非发言阶段也只问玩家席位 | 新增 `nextActor(state)`：夜间按角色、白天投票按未投者找该行动的席位；编排层据此问正确的席位。补**整局**用例：脚本化 AI 从开局打到 `FINISHED`，`seq` 连续 |
| **AC-1/2 身份卡用例没改** | 上一轮声称改成按角色扫，实际文件与旧版逐字相同 | 这次真的重写：`ctxOfRole(role)` 按种子扫出五种角色；补「五种角色都有技能与非空目标」。反向探针（`goal` 置空）会红 |
| **AC-6 玩家发言原文没锁** | 用例只断言「有任意 SPEECH」，把 `playerAction` 改成恒 `SPEECH_SKIP` 仍绿 | 改为断言玩家通过通道输入的那句话**原样**进入事件流 |
| **AC-9/12 通道无生产调用者** | 路由直接 `registry.submit` | `HttpInputChannel` / `SseOutputChannel` 由编排层消费；真正的请求接线（`POST` 兑现挂起 Promise）属于 RFC-012 的界面回路，已记 §8.6 |

```
$ pnpm test → 75 files / 619 tests
```

### 8.9 Round 3 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **B-R3-1** AC-6 没有「原文进事件流」的断言 | 上一轮声称加了，实际文件里没有；把玩家文本换成错的仍全绿 | 这次用 `grep -c playerSpeech` 确认写入：断言「玩家席位的 `SPEECH.payload.text` 等于输入的那句话」。反向探针（换成 `'错误文本'`）会红 |
| **B-R3-2** AC-1 只数 `"role":` | 投影里加 `leakedRoles[].roleId` 仍全绿 | 改成结构检查：遍历五种角色值，凡是**不是自己**的角色值出现在视图 JSON 里就失败 |
| **B-R3-3** 通道没有生产调用者 | `POST /actions` 直接 `registry.submit`，通道只被测试引用 | 新增 `ChannelRegistry`（每局一个 `HttpInputChannel` + `SseOutputChannel`）并接进 `buildApp`；`POST /actions` 的发言先交给挂起的输入通道，新增 `POST /api/games/:id/input` 同步草稿。用例：先挂起 `read()`，再 POST，断言挂起的 Promise 收到玩家原话；反向探针（删掉接线）会超时红 |

```
$ pnpm test → 75 files / 620 tests
```

### 8.10 Round 4 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **B-R3-1** 玩家原文 | 已真写入并实跑探针 | 关闭 |
| **B-R3-2** roleId 泄漏 | 结构检查已生效 | 关闭 |
| **C-107** 双写 / 被拒也通知 | `channels.submit` 原来在 `registry.submit` **之前**，夜间被拒的发言也会让编排层以为玩家说过话；路由与 `runGame` 同时写会丢更新 | 改成**引擎接受之后**才通知（响应里无 `REJECTED` 时）。补用例：夜间提交 `SPEECH` → 引擎拒绝、挂起通道**未**被兑现 |
| **C-108** 草稿绕过 300 字 | `POST /input` 没有校验 | 草稿同样过 `isWithinLimit`，301 字返回 400。补用例 |
| **C-103** 生产回路 | 通道、兑现、草稿都在，但没有生产入口启动整局循环 | 这是**边界问题**：启动循环需要界面（谁发起、等的时候页面显示什么），属 RFC-012。已按 `AGENTS.md` 硬规则 6 提 `CHANGE-REQUEST-010`，等你裁决是否把这条迁到 RFC-012 |

```
$ pnpm test → 75 files / 622 tests
```

### 8.11 Round 5 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-113** 双写丢更新 | 路由写入的 `SPEECH` 被编排层用读前的旧记录覆盖 | `runGame` **每轮从存储重读记录**再推进；补用例断言编排层不会缩短或改写已有事件 |
| **C-109** 接受分支没有正向锁 / 输出通道没人测 | 删掉接受分支的 `channels.submit` 全量仍绿；`SseOutputChannel.emit` 改成空操作也全绿 | 补两条：①真实路由 + 真实白天发言 → 挂起通道收到原话（删掉通知接线会超时红）；②`SseOutputChannel` 推 `delta` 与 `done`（空实现会红） |
| **C-110** AC-6 / AC-7 无锁 | 超时当弃权、`skip` 分支都无用例 | 补「超时且有草稿 → `timeout` 分支；草稿为空 → `skip`」的用例 |
| **C-111** AC-13 没有服务端路径 | `remainingSeconds` 在 `src/` 无调用者 | 新增 `GET /api/games/:id/timer`：起点来自事件流（最近 `DAY_STARTED` / `SPEECH` 的 `ts`），返回剩余秒数；补路由用例 |
| **C-112** 迁移接收侧缺失 | RFC-012 没有承接 | RFC-012 的验收标准补两条（整局入口 + 不与 `POST /actions` 双写） |

```
$ pnpm test → 75 files / 628 tests
```

### 8.12 Round 6 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **B-R6-1** 双写仍存在 | 重读发生在 `await playerAction` **之前**，等待期间路由写入的发言仍被覆盖 | 改成**提交前**重读：`latest = getGame()` → 用 `stateOf(latest).seq` 提交。补「编排层不缩短/改写已有事件」用例 |
| **B-R6-2** AC-6/7 没有编排层证据 | 只测了通道层，把 `skip` 分支改成 `undefined`、把超时当弃权都全绿 | 补两条编排层用例：①输入 `skip` → 事件流出现 `SPEECH_SKIPPED`（反向探针会红）；②输入 `timeout` 带文本 → 事件流出现该文本的 `SPEECH` |
| **B-R6-3** timer 不可信 | 只断 200 / `>=0`，常量 60 也绿；忽略 `SPEECH_SKIPPED`；已释放对局 500 | 起点也看 `SPEECH_SKIPPED`；释放局返回 410；补「120 秒前的发言 → 剩余 0」用例（常量实现会红） |

```
$ pnpm test → 75 files / 631 tests
```

### 8.13 Round 7 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **B-R7-1** 同席位重复提交 | 编排层唤醒后又提交同一席位，产生 `REJECTED / NOT_YOUR_TURN` | 重读之后先看「该谁行动」：如果已经不是这个席位（玩家刚从路由提交过），就 `continue`，不再提交 |
| **B-R7-2** timer 用例没有真实发言事件 | 删 `SPEECH` 分支也绿 | 重写：用 `SPEECH` / `SPEECH_SKIPPED` 事件构造三种起点（刚刚 / 120 秒前 / 跳过），并补释放局 410。四个分支出错都会红（已实跑） |
| **B-R7-3 / C-115** 真实 HTTP 弃权路径没接通道 | `POST SPEECH_SKIP` 后挂起通道仍等 60 秒；空文本 `SPEECH` 写了一条空发言 | 路由在引擎接受后把 `SPEECH_SKIP` 也交给通道（`submit('')` → `skip`）；空文本 `SPEECH` 返回 400，要求改用弃权。两条用例 + 反向探针都会红 |

```
$ pnpm test → 75 files / 637 tests
```

### 8.14 Round 8 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **B-R8-1** 最后一位发言者仍重复提交 | 路由写入后相位切到 `DAY_VOTE`，而投票第一个行动者仍是同一席位，`(seatToSpeak ?? nextActor) === seat` 仍为真 | 把守卫抽成 `isStillTheirTurn(previousPhase, latest, seat)`：**相位也必须没变**。补三条纯函数用例；去掉相位比较会红 |
| **B-R8-2** `DAY_STARTED` 起点与递减没有锁 | 删 `DAY_STARTED` 分支仍全绿 | 补两条：只有 `DAY_STARTED`（刚发生）→ 60；两次读取之间递减。删分支会红（已实跑） |

```
$ pnpm test → 75 files / 642 tests
```

### 8.15 Round 9 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **B-R9-1** 缺端到端回归锁 | 纯函数锁成立，但把调用点换回旧表达式全量仍绿；仓库没有 `buildApp` + `runGame` 的并发路由用例 | 补端到端用例：按种子搜索「**最后一位发言者 == 投票第一个行动者**」的拓扑（`startSeat = 2` 时最后一位正好是 1 号），用真实路由提交最后一句、同时兑现编排层挂起的输入，断言**没有 `REJECTED`**、该席位只有一条 `SPEECH`。把守卫换回旧表达式会红（已实跑） |

```
$ pnpm test → 75 files / 643 tests
```

### 8.16 Spec changed（CHANGE-REQUEST-012 / RFC-018）

狼队讨论改成限时聊天室（RUL-14）：`driveWolfChat` 在 `NIGHT_WOLF_CHAT` 内多次读同一个 `InputChannel`（轮询 `timeoutMs: 200, kind: 'action'`）；`kind: 'action'` 的空超时返回 `timeout` 而不是 `skip`，避免轮询把玩家自动当成准备。路由在引擎接受 `WOLF_CHAT` 后把原文、接受 `WOLF_READY` 后把空文本提交给挂起输入（`WOLF_READY` 唤醒等待）。`VoiceGate` / `TurnGate` 同样作用于狼聊的真人回合（`turnKey(NIGHT_WOLF_CHAT, ...)`）。见 RFC-018。

### 8.17 Spec changed（CHANGE-REQUEST-016 / RFC-022）

新增竞选与警徽的输入相位：`DAY_SHERIFF_SIGNUP` / `SPEECH` / `WITHDRAW` / `VOTE` / `PK` / `RUNOFF` / `FINAL_SPEECH` / `DAY_BADGE_TRANSFER` / `DAY_SHERIFF_ORDER`，全部接入 `InputPrompt.kind` 与 `phaseTimer`（默认 120 秒）。路由在引擎接受 `SHERIFF_SIGNUP` / `SHERIFF_WITHDRAW` / `SHERIFF_VOTE` / `BADGE_TRANSFER` / `SHERIFF_ORDER` 后分别提交 `run|no` / `withdraw|stay` / 目标 / 目标|tear / `startSeat:direction` 给挂起输入。投影新增 `sheriffSeat` / `badge` / `sheriff` / `sheriffOrderOptions` / `speech` 等字段。回归锁见 `tests/server/sheriff-integration.test.ts` 与 `tests/server/channel-fulfillment.test.ts`。

### 8.18 CR-020（2026-12-15）

`playerAction` 的 `stale` 结果与「AI 没给动作」曾共用 `{ action: undefined }`：路由先收下玩家投票、轮询先看见状态变化时，`runGame` 误以为本回合无动作而退出。现在 `playerAction` 返回 `null` 表示本回合已由服务端处理，编排循环重读后继续；`stale` 轮询在相位 / 行动者变化时立即返回。玩家回合计时由 `TurnGate` 在「语音结束、阻塞弹窗关闭、输入区可操作」后放行，并从此起算完整时长（`startedAtFor` 覆盖 `phaseTimer` 起点，`GET /api/games/:id` 与 `/timer` 同口径）；`VoiceGate.waitForPlayback()` 在 `waitForReady` 之前。计时开始前 blocked 会让 `HttpInputChannel.pause()`，ready 后 `resume()`；无心跳 15 秒自动放行。`stale → null` 分支与接线锁见 `tests/server/playtest-regressions.test.ts` / `tests/server/turn-gate.test.ts`。

### 8.19 Round 11 阻塞修复（C-274 ~ C-278，2026-12-17）

> 按 lead 指令处理 Round 11 窄复核的 5 条阻塞；不重开旧项，不改 `reviews/REVIEW-RFC-011.md` 结论，不启动独立评审。

| 项 | 处理 |
|---|---|
| **C-274** 规范同步 | §1–§7 回写现行 27 phase / 18 action / 39 event：§2.2 改 RUL-17 可配置（默认 120 秒 / 100 秒 / 20 秒）与空 `SPEECH` 400 → `SPEECH_SKIP`、多类 action 兑现、`WOLF_READY`、`VoiceGate` / `TurnGate`、`stale → null`、RUL-22；§2.3 换成 `InputPrompt.kind` + `read(prompt)` + `OutputChannel.thinking?/degraded?` + 兑现映射表；Rules 头补 RUL-14/15/17/18/19/22/23；§4 改「门闸放行后起算」；§6 改语音现状（RFC-025 / 027 已交付，玩家语音输入 RFC-028）；§3 / §8.3 / §8.4 / §8.6 回写现行文件与证据；§8 重复的 8.9 顺号，`Spec changed` 三条变 8.16–8.18。 |
| **C-275** TEST-STRATEGY | 重写 RFC-011 小节：17 条现行 AC、真实存在的测试文件与 `Exists?`、120 秒、`InputPrompt.kind`、RFC-018 / 022 / 024 / 025 输入相位、`TurnGate` / `VoiceGate`、7 条兑现与 `/timer`；总览同步为 17 / 13 / 0。 |
| **C-276** 通道兑现回归锁 | 新增 `tests/server/channel-fulfillment.test.ts`：对 `WOLF_CHAT` / `WOLF_READY` / `SHERIFF_SIGNUP` / `SHERIFF_WITHDRAW` / `SHERIFF_VOTE` / `BADGE_TRANSFER` / `SHERIFF_ORDER` 逐条先挂起 `input.read` 再走真实 `POST /actions`，断言接受后 Promise 收到对应文本；另测 400 拒绝不兑现。逐条把 `channels.submit` 分支短路为 `false` 的变异探针均红（7 / 7：各 1 failed；WOLF_CHAT 连同拒绝用例 2 failed）。 |
| **C-277** TurnGate 接线回归锁 | `tests/server/turn-gate.test.ts` 新增 `runGame` + `TurnGate`：blocked 时 80ms 内不调 `input.read`、ready 后 `read` 收到 120 秒 prompt，`startedAtFor` 即起点且 `/api/games/:id` 与 `/api/games/:id/timer` 都从该点给 120 秒；计时开始后 blocked → `input.pause()`，ready → `resume()`。`tests/server/channels.test.ts` 补 `HttpInputChannel.pause` / `resume`。删掉 `waitForReady` → 2 failed；删掉 pause / resume 接线 → 1 failed。 |
| **C-278** `/timer` 统一 | `routes/games.ts` 抽出 `viewerActionActor` / `viewTimer`：主视图与 `/timer` 共用 `phaseTimer(record, phase, loadPhaseTimers(), now, startedAt ?? now)`，全相位（含 `DAY_PK_SPEECH` / 竞选 / 遗言）+ `TurnGate.startedAtFor`；`phaseTimer` 返回 `startedAt`；`SPEECH_TIMEOUT_MS` 对齐 120_000；`speech.test.ts` 重写为真实 `DAY_SPEECH` 记录（120 秒、`DAY_PK_SPEECH`、旧起点归零、递减、`SPEECH_SKIPPED` 重回满、410）。 |
| **验证（实跑）** | 见 §8.5。 |
| **状态** | RFC-011 Status → `Implemented`（等待下一轮独立评审；本次不改 `reviews/`）。 |
