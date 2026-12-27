# RFC-014 · 复盘与再来一局

**Features**: F31, F32, F33
**Depends on**: RFC-007, RFC-008, RFC-009, RFC-013
**Rules**: AI-5, AI-7, ARCH-3, DATA-1, DATA-3, DATA-6, API-1, SEC-5, SEC-6, SEC-7, UI-5, UI-8, TEST-1, DOC-1, RUL-13, RUL-15, RUL-18, RUL-19
> 关联需求：NFR-13、NFR-17
**Complexity**: High

---

## 1. 摘要

复盘是 v1 的**核心展示资产**（PRD D10 / D19）。它的唯一职责是让看的人说出「它是真的在推理」。

复盘展示**完整时间线**、**所有身份**和**有据可查的 AI 推理与投票动机**。每轮动机只取同次决定的结构化 `reason`，缺失时明示。系统代发和默认操作保留原记录，不给对应席位补写动机（AI-5、UI-8）。

## 2. 技术方案

### 2.1 数据来源

复盘读的是 **`ReplaySnapshot`**（现行类型见 `src/shared/replay.ts`）：对局结束时从事件流 + 结构化载荷派生出的一份只读快照。它不持有 `GameState` 引用（NFR-17 / DATA-6），因此对局状态释放后仍可查看。

```ts
interface ReplaySnapshot {
  gameId: string; seed: number;
  finishedAt: number; result: 'wolf' | 'good';
  winCondition: string;              // conditionLabel(GAME_ENDED.condition) 的中文文案
  aiMode?: 'model' | 'scripted';     // 开局 AI 模式；已释放局重开用（旧快照可缺）
  playerSeat?: number;               // 本局玩家座位；已释放局复盘 / 赛后拷问用（旧快照可缺）
  timeline: TimelineEntry[];         // 按 seq 严格升序
  seats: {
    seat: SeatId; role: Role; roleLabel: string;
    personaId: string | null; personaLabel: string | null; alive: boolean;
  }[];
  thoughts: ThoughtEntry[];         // 每 AI 每轮的 reason / 投票动机
  degraded: number[];               // 最终降级事件 DEGRADED 自身的 seq
  usage?: { calls: number; inputTokens: number; outputTokens: number; cachedTokens: number };
}
```

- `result` 与 `winCondition` 都来自 `GAME_ENDED`；`winCondition` **不是**原始 `condition` 枚举，而是 `conditionLabel(condition)` 的本地化文案（如「狼人全部出局」）。
- `aiMode` / `playerSeat` 是可选兼容字段：新快照在终局时从 `GameRecord` 复制；旧快照缺字段时 `ReplaySnapshotSchema` 仍能解析。
- 快照只做**值拷贝**（DATA-6）；释放的是 `GameState` / 事件流，快照本身保留（AC-13）。

### 2.2 时间线

`TimelineEntry` 保留 `seq`、`day`、`phase`、`text` 和 RFC-037 的可选证据，按 `seq` 严格升序。`day === 0` 是「开局」（`GAME_STARTED`），其余条目 `day >= 1`。阶段名与死因走 `phaseLabel` / `causeLabel` 的中文文案。现行共享契约是 27 个 phase / 18 个 action / 39 个 event。

时间线只派生自已记录的事件，口径如下：

- **逐条显示**：`GAME_STARTED`、`PHASE_CHANGED`、`DAY_STARTED`、`SPEECH` / `SPEECH_SKIPPED`、`WOLF_CHAT_POSTED`、`WOLF_KILL_CHOSEN`、`SEER_CHECKED`、`WITCH_POTION_USED`、`PLAYER_DIED`、`HUNTER_SHOOT`、`SELF_EXPOSE`、`LAST_WORDS_*`、`SHERIFF_*` / `BADGE_*` / `SHERIFF_ORDER_CHOSEN`、`WOLF_VOTE_CAST` / `WOLF_VOTE_CONFIRMED` / `WOLF_VOTE_REVEALED` / `WOLF_READY_MARKED`、`DEGRADED`、`GAME_ENDED`。
- **聚合 / 省略**：`VOTE_CAST` 不单列，票型由 `VOTE_REVEALED` 一条覆盖；`AI_THOUGHT` 进 `thoughts` 而非时间线；`REJECTED` 是失败尝试，不产生条目；`NIGHT_STARTED` 由相邻的 `PHASE_CHANGED` / `DAY_STARTED` 表达。
- **`VOTE_REVEALED`（RFC-022 §13.4）**：有 `countedVotes` 时逐票显示票权（普通 `（1 票）`、警长 `（1.5 票）`），并附 `｜折算票（警长 N 号）：<目标> 号 X 票（原始 Y 票）…`；没有 `countedVotes` / `sheriffSeat` 的旧事件回退原始票等权文本（不带「折算」）。原始票始终保留供审计。
- **狼队票型（RUL-13 / RUL-15）**：`WOLF_VOTE_CAST` 读 `confirmed`，显示 `（狼队）·未确认` 或 `（狼队）·已确认`；`WOLF_VOTE_CONFIRMED` 单列「N 号确认狼队投票」，`WOLF_READY_MARKED` 显示「N 号准备完成」；`WOLF_VOTE_REVEALED` 显示「狼队票型：…」（平票附「→ 重投」），弃权写「弃权」。
- **降级（RFC-010 / RFC-026）**。保留 `DEGRADED` 的原序号和已记录的替代短句。时间线和展开说明都按已核实的动作区分「系统代发」和「系统按规则执行默认动作」。有可信原因才给出相应白话解释，原因缺失写「原因未知」。旧事件只有 `seat` 时说明该轮降级、具体动作和原因未知，不能从缺少 `fallbackText` 推定补票。
- **警长 / 遗言**：警长竞选、当选 / 失败、发言顺序、警徽移交 / 撕毁，以及首夜 / 放逐遗言（`LAST_WORDS_STARTED` / `LAST_WORDS` / `LAST_WORDS_SKIPPED`）全部进时间线（与 RFC-022 AC-15、RFC-024 AC-10 同一口径）。

### 2.3 推理展示

`ThoughtEntry` 来自 `AI_THOUGHT` 的结构化载荷（现行字段 `reason`、`claim?`、`decisionSeq`、`seat`，以及可选的 `phase`、`decisionAction`、`target`、`detail`）：

```ts
interface ThoughtEntry {
  seq: number; seat: SeatId;
  kind: 'speech' | 'vote' | 'night-action';
  reason: string;            // 模型的 reason 字段
  claim?: Claim;             // 声称与指认，供悍跳 / 狼查杀狼展示（RFC-009；类型见 RFC-001 §2.3）
  chose: string;             // 目标或发言摘要
}
```

`kind` / `chose` 由可选载荷字段派生（`buildThoughts`）：

- `kind`：`phase` 以 `NIGHT` 开头 → `night-action`；`phase` 属于 `DAY_VOTE` / `DAY_VOTE_RUNOFF` / `DAY_SHERIFF_VOTE` / `DAY_SHERIFF_RUNOFF` / `DAY_BADGE_TRANSFER` → `vote`；其余（含没有 `phase` 的旧事件）→ `speech`。
- `chose`：`decisionAction === 'SHERIFF_ORDER'` 且有 `target` → 「从 N 号开始（detail）」；`BADGE_TRANSFER` → 有 `target` 时「移交给 N 号」、否则 `detail`；有 `target` → `abstain` 为「弃权」，`VOTE` / `SHERIFF_VOTE` 为「投 N 号」，其余为「选择 N 号」；只有 `detail` 时直接用 `detail`；都没有时为空串。

禁止用 `reasoning_content` 填充推理或新增诊断记录（AI-5、D69）。保留原有结构化记录供回查，严禁将降级原因填入当事人的 `reason`。

### 2.4 复盘界面与按玩家看视角（F32）

复盘与对局在同一页切换（不引入路由）。现行 `ReplayPage` 是「**消息记录 + 底部台词卡**」：

- 主区 `复盘消息记录` 按 `snapshot.timeline` 逐条显示天数 / 阶段与文本；底部「当前复盘台词」卡显示当前条（初始停在最后一条，可「上一条 / 下一条」）。页头摘要显示胜负、`winCondition`、时间线条数、降级次数、有 `usage` 时的用量与「再来一局」。
- 「复盘菜单」打开抽屉（`role=dialog`、`aria-modal`、可关闭）：「身份」「视角」「时间线」「推理」；传入 `postmortem` 与 `playerSeat` 时还有「赛后拷问」。`ReplayPageProps` 为 `snapshot`、`onRestart`、`restarting?`、`loadPerspective?`、`postmortem?`、`playerSeat?`、`voiceEnabled?`。
- 「视角」选中某个 AI 后只筛「推理」列表为该席位；视角本身由 `loadPerspective(seat, 最后一条 timeline 的 seq)` 调 `GET /api/games/:id/replay/seat/:seat?seq=N`，服务端以 `project({ state: replay(截断事件), events: 截断事件, observer: seat, pending: null })` 重算（RFC-007 纯函数，可重复调用），界面用 `src/client/replay-labels.ts` 的中文事件类型名展示。
- 筛选**不改变时间线本身**：抽屉里的 `Timeline` 永远渲染 `snapshot.timeline` 原条目（AC-10 的逐条文本锁）。
- 「赛后拷问」（RFC-023）的唯一嵌入入口在复盘页：`PostmortemPanel` 嵌在底部台词卡区域，问答历史追加到消息记录。

### 2.5 再来一局（F33）

复盘页有「再来一局」：新建一局、重新随机身份（含随机玩家座位，§8.13）、不继承任何状态。旧局按 RFC-006 的释放策略处理（FE-AS-2：快照保留，状态释放）。

重开必须携带原局的 `aiMode`：通常取 `view.ai.mode`；**已释放局 `view === null` 时**回退到 `snapshot.aiMode`（终局时从 `GameRecord.aiMode` 值拷贝，快照 schema 为可选以兼容旧快照）。`ApiClient.restart(aiMode)` 把 mode 写进新局请求后启动 `/play`。两者都没有时必须在页面显示 error（「缺少本局 AI 模式，无法确认再来一局」），不能点了没反应。

### 2.6 原始记录、权限与统计（D68、D69）

- 快照按本局原事件保留可信来源。发言首次可见时即可辨别系统代发，另以原发言的 `seq` 关联降级记录，允许两者之间发生转场。沿用原发言的日期、阶段和轮次，原发言与降级记录各保留自己的序号。系统代发标明轮到哪席、原短句与来源，只说明该轮已结束、没有可用表态，不作为该席原话。主动过麦按过麦记录。默认操作保留真实结果，包括投票目标、弃权和票权。
- 共享类型和 `ReplaySnapshotSchema` 同步支持可选来源与关联，兼容旧快照。旧记录可由可信原事件唯一核实时沿用真实来源。缺失、矛盾或无法唯一核实时，保留记录并标「来源存疑」，不给原话、动机或归责作证。不能凭座号、文本、位置、缺少推理或玩家写的「系统代发」认定来源。状态释放后仍能由快照区分这些情况。
- 完整时间线仍限获授权的终局复盘。按席位回看只取截止序号内该席当时有权看到的投影，私密故障与原行动同范围。不能将完整复盘的说明、后续降级记录或技术诊断拼入当时视角。切换视角保留原时间线。
- 谢幕与复盘继续按本局实际模型调用汇总 `usage`，包含失败尝试，三类 token 各自只汇总已取得的值。服务端诊断另记缺失用量为未知，不把未返回的用量认定为实际消耗零。合法性重选只按实际追加的调用计用量。失败后成功不计最终降级，配音失败单独统计。技术详情留在服务端，不增加复盘调用。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/shared/replay.ts` / `src/shared/replay-schema.ts` | `ReplaySnapshot` / `TimelineEntry` / `ThoughtEntry` 类型与 Zod 契约（含 `aiMode` / `playerSeat`） |
| `src/server/replay/snapshot.ts` | 生成 `ReplaySnapshot`；`buildTimeline` / `buildThoughts` |
| `src/server/store/game-registry.ts` | 终局生成 / 追加事件后重建快照，复制 `aiMode` / `playerSeat` |
| `src/server/routes/games.ts` | `GET /api/games/:id/replay`、`GET /api/games/:id/replay/seat/:seat` 与 `ReplaySnapshotSchema.parse` |
| `src/client/pages/ReplayPage.tsx` | 复盘主视图：终局 9 人翻牌谢幕（`CurtainCall`）+ 首屏全员身份条 + 双栏聚合时间线与「嘴上发言 vs 内心 OS（仅取 `reason`）」对照 + 节点视角 + 无障碍抽屉（`ReplayDrawer`）+ 唯一赛后拷问宿主（RFC-034 演进） |
| `src/client/components/{Timeline,ThoughtCard,PerspectiveFilter,PostmortemPanel}.tsx` | 时间线、单条推理、视角筛选、嵌入的赛后拷问 |
| `src/client/replay-labels.ts` | 事件类型中文标签与方向词本地化 |
| `src/client/App.tsx` | 终局切入复盘、410 回落复盘、重开（含已释放局）与视角 / 拷问接线 |
| `tests/server/replay.test.ts` | 快照、时间线、AC-6 / AC-16 锁、狼队确认状态 |
| `tests/server/replay-thoughts.test.ts` | `AI_THOUGHT` 的 `kind` / `chose` 派生与旧事件回退 |
| `tests/server/sheriff-integration.test.ts` | 警长事件进复盘时间线 |
| `tests/server/last-words.test.ts` | 遗言进复盘时间线 |
| `tests/client/replay.test.tsx` | 复盘界面、视角筛选与 AC-10 逐条文本锁 |
| `tests/client/replay-i18n.test.tsx` | 中文标签、方向词、降级解释 |
| `tests/client/spectator.test.tsx` | 410 回落复盘与已释放局重开（C-289） |
| `tests/e2e/game.spec.ts` | 360px 复盘端到端与「再来一局」 |
| `tests/e2e/postmortem.spec.ts` | 复盘页嵌入赛后拷问端到端 |

## 4. 实现要点

- 快照生成必须只用**已记录**的数据，不重新调用 LLM——否则同一局的复盘每次都不一样。
- `thoughts` 按 `(seq, seat)` 排序，保证可复现。
- 快照中不含 `GameState` 对象引用，只含值拷贝（NFR-17）。
- token 汇总来自 RFC-007 的 `CallMeta`，按 `gameId` 聚合（NFR-13）。
- 时间线的 `VOTE_REVEALED` 必须读 `countedVotes` / `sheriffSeat` 折算票（RFC-022 §13.4；原始票保留审计）；缺字段的旧事件回退原始票等权。
- 时间线读 `WOLF_VOTE_CAST.confirmed` 区分未确认 / 已确认，并覆盖 `WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED`（RUL-15）；`AI_THOUGHT` / `DEGRADED` 的可选字段缺省时按旧事件回退。
- 终局快照同时保存 `aiMode` 与 `playerSeat`（可选兼容旧快照）；已释放局用 `snapshot.aiMode` 重开，错误必须可见。

## 5. 验收标准

1. `GET /api/games/:id/replay` 返回通过 `ReplaySnapshotSchema` 的快照；其 `timeline` 按 `seq` 严格升序且无重复，每条 `seq` 都能在事件流里找到；时间线只收录 §2.2 列出的可读事件，聚合 / 省略口径与 §2.2 一致
2. 快照 `seats` 揭示全部 9 席的真实角色
3. 快照 `thoughts` 中每条 `reason` 与对应 `AI_THOUGHT` 的结构化载荷 `reason` 完全一致（逐条比对）；`kind` 与 `chose` 按 §2.3 由可选的 `phase` / `decisionAction` / `target` / `detail` 派生，缺字段的旧事件回退为 `speech` 与空 `chose`；`claim` 原样保留
4. 修改或清空任一决策的 `reasoning_content`，快照内容不变（证明复盘不依赖隐藏思维链）
5. 快照 `seats` 中每席带人格标签，且与该局的人格分配一致
6. 快照 `result` 等于 `GAME_ENDED.payload.result`；`winCondition` **精确等于** `conditionLabel(GAME_ENDED.payload.condition)`；时间线中存在同一 `seq` 的 `GAME_ENDED` 条目，文案为「对局结束：<同一个条件文案>」
7. 快照 `degraded` 与本局所有 `DEGRADED` 的 `seq` 逐项相等。时间线和展开说明一致区分系统代发、合法默认动作与旧记录动作未知。替代短句可查，投票不写成发言。已知超时和原因未知有不同的白话说明，均不含内部诊断。
8. 用本局截至终局的 `CallMeta` 逐次核对谢幕与复盘的调用数、已知输入、输出及缓存命中 token。一次失败再成功为两次调用、零次最终降级。连续三次最终补位后第四次成功仍只记三次降级。另加缺用量、重选、配音失败和重复读取快照，按 §2.6 核对，不重复计数。
9. 选择某个 AI 后，界面展示该 AI 的视角：可见事件集合等于 `project({ state, events, observer: seat, pending: null })` 在截断到 `seq` 时的输出；页面选中席位后按最后一条时间线的 `seq` 调用 `GET /replay/seat/:seat?seq=N` 并显示中文事件类型名
10. 视角筛选不改变时间线：筛选前后按 `data-replay-seq` 对齐的条目数量与**每一条 `textContent` 完全相等**
11. 视角筛选下不出现该 AI 当时无权知道的信息（路由级 3 个席位 × 3 个 `seq` 的响应等于对应截断 `project(...)` 输出，且事件 `seq ≤ seq`）
12. 点击「再来一局」创建新局，新局的身份分配与上一局独立（种子不同或结果不同即可），且新局不含上一局任何事件；重开携带原局 `aiMode`，即使 `view === null`（已释放局）也必须走通，缺 `aiMode` 时显示可见错误
13. 对局状态被释放后，`GET /api/games/:id/replay` 仍返回完整快照（含 `aiMode` / `playerSeat`）；`App` 在 `game()` 410 后能进入复盘页并从快照重开
14. 复盘页在 360px 与 1024px 视口下均可完整浏览（无横向滚动、无内容截断）
15. 复盘时间线逐条呈现警长竞选（开始 / 上警 / 候选人 / 竞选发言 / 退水 / 警长投票与唱票 / 当选或失败）、发言顺序、警徽移交与撕毁（与 RFC-022 AC-15 / §13.4 对齐）；除 `GAME_STARTED` 外条目 `day >= 1`
16. `VOTE_REVEALED` 时间线读取 `countedVotes` 与 `sheriffSeat`：逐票显示票权（警长 1.5 票即半票 3、普通 1 票即半票 2）与折算合计，同时保留原始票数审计；原始票 4:4、警长 1.5 票时折算后警长一侧 4.5:4 胜。旧事件无这两个字段时回退原始票等权文本
17. 首夜与放逐遗言（`LAST_WORDS_STARTED` / `LAST_WORDS` / `LAST_WORDS_SKIPPED`）进入复盘时间线（RFC-024 AC-10）
18. 狼队票型进入复盘时间线：`WOLF_VOTE_CAST` 的 `confirmed:false` 与 `true` 可区分（未确认 / 已确认），`WOLF_VOTE_CONFIRMED` 与 `WOLF_READY_MARKED` 各有条目，`WOLF_VOTE_REVEALED` 显示票型、平票重投与中文弃权（RUL-13 / RUL-15）
19. 复盘页现行为「终局 9 人翻牌谢幕（`CurtainCall`）+ 首屏全员身份总览 + 双栏主视图（左栏聚合时间线含票型条与高光标签、右栏『嘴上发言 vs 内心 OS』对照与节点视角）+ 底部唯一赛后拷问宿主 + 无障碍复盘抽屉（`ReplayDrawer`）」（由 RFC-034 演进）：事件类型名与方向词中文化、未知事件有中文兜底；复盘页的赛后拷问保持唯一面板实例，问答历史进入消息记录（与 RFC-023 / RFC-031 / RFC-034 对齐），时间线筛选不变锁（AC-10）与 `AI-5`（仅取 `reason`）严格保留
20. 覆盖六种公开发言阶段，含同席同文、不同轮次以及代发后转场再记降级。系统代发在原发言处可辨，关联到唯一原序号。真实同文、含伪造系统标签的发言、主动过麦与离线脚本各保留原意。刷新、终局追加审计和释放后再读，原文、序号与来源一致。旧快照缺失或冲突的关联按 §2.6 处理。
21. 以私密狼聊失败为例，分别在故障前、发生时与转场后核对狼队、非狼席位的回看响应。无权者看不到故障座号、角色阶段、原文及可推知身份的关联或提示。获授权的完整复盘可回查原记录，其他会话无法读取，任何响应都不新增技术诊断。

## 6. 边界与测试

- **不做**：分享链接与公网只读回放（F51 是 Won't）。
- **不做**：导出为视频/图片。
- **与 RFC-010 的接口**。按实际 `DEGRADED` 事件生成 `degraded`，无事件时为空数组。可用可信原事件与调用样本独立验证快照、路由和展示。
- **测试**：快照生成用「固定事件流 → 断言快照」的黄金文件测试；视角筛选用属性测试。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-014-1 | 快照保留多久 | **(assumption)** 按 RFC-006 的保留策略；快照本身很小，可长期保留 |
| Q-014-2 | 视角筛选是否允许看「未来」 | **(assumption)** 不允许；只能看该 `seq` 及之前的投影 |
| Q-014-3 | 复盘是否需要显示每轮票型的可视化 | **(assumption)** 不需要，列表足够；如有需要另开 RFC |

---

## 8. Implementation Notes

> [CR-032](../changes/CHANGE-REQUEST-032.md)（D68、D69）使本规格置为 `Spec changed`。AC-7、8 修订原因说明和统计口径，新增 AC-20、21 核对来源与授权。以下为原版实现和验证记录，新验收尚待实现与独立评审。

> CR-030（2026-12-21）联动说明，原验收不变。RFC-037 新增终局快照的可选定位信息。保留 AC-1 的序号、原文和旧快照读取，AC-9 无定位时取末条，显式定位后沿用 RFC-034 的按节点查询。AC-10、19 的完整双栏、筛选不改原文与唯一拷问面板继续验收。

> 实现记录（`RULES DOC-1`）。前置 RFC-007 / 008 / 009 / 013 均已 `Reviewed`。

### 8.1 批准记录

| 项 | 结论 |
|---|---|
| 复盘页位置 | **A 方案**（用户选）：对局结束后在**同一个页面**切换成复盘模式，不引入路由 |

### 8.2 偏离与实现决定

| # | 决定 | 为什么 |
|---|---|---|
| **D-1** | 快照在**终局时生成一次**并落盘到 `GameRecord.snapshot` | 复盘要可复现（同一局每次看都一样），且状态释放后仍可读（AC-13） |
| **D-2** | `AI_THOUGHT` 的 payload 增加 `seat` | 复盘要按席位展示推理。从 `visibleTo` 的 `self:N` 反解席位是 CR-003 明确禁止的模式（规则一改就静默错位） |
| **D-3** | 用量来自进程级 `usageOf(gameId)` 累加器，不进 `MetaStore` | 它是运行时统计（NFR-13），不是对局状态；进程重启清零是可接受的 |
| **D-4** | 视角数据由 `GET /replay/seat/:seat?seq=N` 重新投影 | 保证「它当时知道什么」是算出来的，不是界面猜的（AC-9） |
| **D-5** | 复盘的推理只读 `reason`，`reasoning_content` 不进快照 | AI-5：隐藏思维链换模型就没了，那会让复盘整体失效 |

### 8.3 文件清单（FILES CHANGED）

| 类别 | 文件 |
|---|---|
| 共享新增 | `src/shared/replay.ts`（快照类型）、`src/shared/replay-schema.ts`（Zod 契约） |
| 服务端新增 | `src/server/replay/snapshot.ts`、`src/server/llm/usage.ts`、`GET /replay` 与 `GET /replay/seat/:seat` |
| 服务端修改 | `game-registry.ts`（终局生成快照）、`ai/agent.ts`（记录用量）、`shared/events.ts` + `schemas.ts`（`AI_THOUGHT.seat`、`DEGRADED`/`AI_THOUGHT` schema） |
| 客户端新增 | `pages/ReplayPage.tsx`、`components/{Timeline,ThoughtCard,PerspectiveFilter}.tsx` |
| 客户端修改 | `App.tsx`（终局切换 + 再来一局）、`api.ts`（replay / perspective / restart） |
| 测试新增 | `tests/server/replay.test.ts`、`tests/client/replay.test.tsx`、`tests/e2e/game.spec.ts`（复盘用例） |

### 8.4 验收逐条

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `tests/server/replay.test.ts` · 时间线按 `seq` 严格升序、无重复、每条 seq 都在事件流；§2.2 的聚合 / 省略口径有 sheriff / 遗言 / 狼队票型断言 | PASS |
| 2 | `tests/server/replay.test.ts` C-163 · 九席角色逐席与 state 比对（角色种类 > 1） | PASS |
| 3 | `tests/server/replay.test.ts` · `thought.reason` 逐条一致；`tests/server/replay-thoughts.test.ts` · 投票 / 弃权 / 夜间行动 / 旧事件回退的 kind 与 chose | PASS |
| 4 | `tests/server/replay.test.ts` · 清掉 `reasoningContent` 不影响快照，输出不含隐藏思维链 | PASS |
| 5 | `tests/server/replay.test.ts` C-163 · 每席 role / personaId / alive 与 state 一致 | PASS |
| 6 | `tests/server/replay.test.ts` C-163 · `winCondition === conditionLabel(GAME_ENDED.condition)`，同 seq 的 GAME_ENDED 时间线文案一致（C-288 锁） | PASS |
| 7 | `tests/server/replay.test.ts` · `degraded` 与 `DEGRADED` 一一对应、替代发言白话文案；`tests/client/replay-i18n.test.tsx` · 「为什么降级？」可展开 | PASS |
| 8 | `tests/server/replay.test.ts` · `usageOf` 聚合用例（含失败重试） | PASS |
| 9 | `tests/server/replay.test.ts` · 真实 `app.inject` 3 席 × 3 seq 与截断后 `project(...)` 深度相等；`tests/client/replay.test.tsx` · 选席只筛推理；`replay-i18n.test.tsx` · 事件名中文 | PASS |
| 10 | `tests/client/replay.test.tsx` · 选中席位前后按 `data-replay-seq` 记录条数与 `textContent` 逐条 deep equal（C-287 锁，M-R4-1 会红） | PASS |
| 11 | `tests/server/replay.test.ts` · 3 席 × 3 seq 路由响应等于截断 `project`，全部事件 `seq ≤ seq` | PASS |
| 12 | `tests/client/spectator.test.tsx` · 已释放局「再来一局」→ `restart('scripted')`（C-289）；`tests/e2e/game.spec.ts` · 复盘页点「再来一局」进入新局或新局复盘 | PASS |
| 13 | `tests/server/replay.test.ts` · `release()` 后 `GET /replay` 200、9 席、`aiMode` / `playerSeat` 保留；`tests/client/spectator.test.tsx` · 410 回落复盘、缺 aiMode 时可见 alert | PASS |
| 14 | `tests/e2e/game.spec.ts` · 360px 复盘无横滚、菜单抽屉可开；1024px 复盘专项仍缺（旧 C-169 非阻塞） | PASS（360px） |
| 15 | `tests/server/sheriff-integration.test.ts` · 「警长竞选开始 / 当选警长 / 把警徽移交给…」且非开局条目 `day >= 1` | PASS |
| 16 | `tests/server/replay.test.ts` AC-16 · countedVotes / sheriffSeat 显示 1.5 票、折算合计与原始票审计；原始 4:4 → 4.5:4；旧事件回退 | PASS |
| 17 | `tests/server/last-words.test.ts` · 复盘时间线含遗言（LAST_WORDS_* 分支） | PASS |
| 18 | `tests/server/replay.test.ts` · 狼队票型（RUL-13）、弃权中文化、`confirmed` 未确认 / 已确认与 `WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED` 条目 | PASS |
| 19 | `tests/client/replay.test.tsx` · 复盘菜单 / 抽屉与消息记录；`replay-i18n.test.tsx` · 中文事件名 / 方向词 / 降级解释；`tests/client/postmortem.test.tsx` · 复盘页唯一赛后入口；`tests/e2e/postmortem.spec.ts` · 嵌入问答进入消息记录 | PASS |

### 8.5 验证输出（实跑）

```
本轮（2026-12-17 Round 4 修复）的实跑数字见 §8.15。
```

上面旧版本（87 files / 737 tests、10 e2e、引擎覆盖率 96.96% / 92.85%）是 Round 2 之前的验证输出，已标为历史，不作为现行证据；现行数字以 §8.15 为准。

### 8.6 已知缺口

| 缺口 | 说明 | 归属 |
|---|---|---|
| 导出/分享 | 不做（F51 是 Won't） | — |
| 票型可视化 | Q-014-3 的假设是不需要，列表足够 | 后续 |
| 视角面板只显示事件类型 | 没有把每条事件渲染成完整句子 | 后续打磨 |
| 1024px 复盘 e2e | 只有 360px 复盘无横滚；1024px 沿用 RFC-012 断点断言（旧 C-169 非阻塞） | 后续 |
| 时间线降级 details 文案 | `Timeline.tsx` 的「为什么降级？」固定说「一句短话补位」，行动类降级与快照文案不一致（N-R4-2 非阻塞） | 后续 |

### 8.7 Round 1 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-156** 生产路径从不产出 `AI_THOUGHT` | `toThought` 只有定义没有调用，真实对局里 `thoughts = []`——复盘最核心的一项其实是空的 | `AgentDecision` 增加 `thought`；LLM Agent 从结构化 `decision.reason` 带出；`runGame` 提交成功后落一条 `AI_THOUGHT`（含 `seat`）。补用例：带 `thought` 的决策 → 事件流与快照都有；回退会红 |
| **C-157** `usage` 只记成功调用 | 失败/重试没有计入，与 `CallMeta` 聚合不一致 | 改为通过 `usageMetaLog`（实现 `CallMetaLog` 的 `record`）记录**每一次**调用；补「失败 + 成功 = 2 次」用例，只记成功会红 |
| **C-158** 视角端点没有路由级测试 | 用例建了 app 却 `void app`，路由改成忽略 `seq` 仍绿 | 补真实 `app.inject` 用例：3 席 × 3 个 `seq`，响应与 `project(replay(截断事件), …, seat, null)` 深度相等；忽略 `seq` 会红 |
| **C-159** AC-13 用户路径断裂 | 释放局 `GET /games/:id` 返回 410 后 App 崩溃，到不了复盘页 | `ApiClient.game` 对非 2xx 抛错；`App.refresh` 捕获后退到 `client.replay()`，无 view 但有快照时直接渲染复盘页；视角端点在已释放局返回 **410** 而不是 500 |
| **C-160** API-1 服务端不校验 | 只 `reply.send(snapshot)` | 改用 `ReplaySnapshotSchema.parse` |
| **C-161** 复盘页不显示用量 | F31 AC-7 要求展示 | 复盘页显示调用次数与三类 token |
| AC-2 / AC-5 / AC-6 断言同义反复 | 断言的是自己构造的对象 | 由真实对局快照 + 路由级用例覆盖 |

```
$ pnpm test → 87 files / 743 tests
$ pnpm test:e2e → 10 passed
```

### 8.8 Round 2 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-171** 释放局 App 仍崩 | `ApiClient.game` 对 410 不抛错——上一轮我声称改了，实际改到了别处（又一次静默替换） | 这次真的在 `game()` 里对非 2xx 抛错；补 410 用例与「game 失败 → 回落到 replay → 渲染复盘页」的 App 级用例。删掉抛错会红 |
| **C-176** 终局快照漏最后一条推理 | `submit` 先建快照，`runGame` 之后才追加 `AI_THOUGHT` | `appendEvents` 在 `finished` 记录上**重建快照**；补「追加后快照与新事件都在」用例（`appendEvents` 不重建会红） |
| **C-157** 用量接线没有生产锁 | 只手工调 sink | `createLlmAgent` 加测试缝 `decideFn`；用例断言 agent 传给 `decide` 的 deps 里有 `metaLog`，删掉注入会红 |
| **C-160 / AC-10** 只看条数 | 改文本仍绿 | 断言筛选前后**逐条文本完全相等**；给时间线文本加"·MUT"的探针会红 |
| **C-163 / AC-2/5/6** 同义反复 | 断言自己构造的对象 | 真实对局快照逐席与 `state` 比对（角色/人格/存活），`result`/`winCondition` 与 `GAME_ENDED` 比对，并断言角色种类 > 1 |

```
$ pnpm test → 87 files / 748 tests
$ pnpm test:e2e → 10 passed
```

### 8.12 后续补齐：复盘时间线显示狼队票型

RUL-13 之后，复盘的夜间段落会显示每条 `WOLF_VOTE_CAST`（`N 号投 M 号（狼队）`）与
`WOLF_VOTE_REVEALED` 的唱票结果（`狼队票型：1→2、4→2、8→3`；平票时附「→ 重投」）。
RUL-15 的 `confirmed` 如实显示（`（狼队）·未确认` / `（狼队）·已确认`，见 §8.15），
`WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED` 也各有条目。

### 8.13 后续补齐：真相视图的每夜票型与「再来一局」换座位

- 真相视图新增「狼队票型」：按夜列出 `seat→target` 与平票重投标记（来自 `WOLF_VOTE_REVEALED`）。
- 「再来一局」现在会随机一个玩家座位（1–9），不再固定 1 号。

### 8.14 复盘时间线的夜晚标签

时间线条目按其相位显示「第 N 夜」或「第 N 天」；开局显示「开局」。

### 9.x 投票/夜间推理的标记（2026-11-24）

`AI_THOUGHT` 增加可选的 `phase`、`decisionAction`、`target`、`detail`；复盘据此把推理标成
「发言 / 投票 / 夜间行动」，投票还会显示「投 N 号 / 弃权」，警长顺序 / 警徽移交等显示结构化选择。
旧事件缺这些字段时仍按发言处理。逐步派生规则见 §2.3。

### CHANGE-REQUEST-016 / RFC-022

CHANGE-REQUEST-016 / RFC-022：复盘记录竞选、警长、票权与警徽移交。

### CR-021（2026-12-15）

复盘视角事件类型改为中文、推理卡用「第 X 天 · 阶段」代替「第 N 步」；角色与方向词本地化；降级条目可解释。

### 8.15 Round 4 阻塞修复（C-285 ~ C-290，2026-12-17）

> 按 lead 指令修复 Round 4 窄复核的 C-285 ~ C-290；不改 `reviews/REVIEW-RFC-014.md` 的评审结论，不启动独立评审。前置 RFC-022 / 023 / 024 均已 `Reviewed`。

| 项 | 处理 |
|---|---|
| **C-285** 正文 / AC / §8.4 旧 | §1–§5 与 §8.4 / §8.5 重写或补齐：`AI_THOUGHT` 的 `phase` / `decisionAction` / `target` / `detail` 与 `kind` / `chose` 派生（§2.3）；`DEGRADED` 三字段与两句文案（§2.2）；`winCondition = conditionLabel(GAME_ENDED.condition)`（§2.1 / AC-6）；`VOTE_REVEALED` 读 `countedVotes` / `sheriffSeat`（§2.2 / AC-16）；`WOLF_VOTE_CAST.confirmed` 未确认 / 已确认与 `WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED`（§2.2 / AC-18）；警长 / 1.5 票 / 遗言 / 狼队票型 AC-15 ~ AC-18；消息记录 + 底部台词卡 + 抽屉 + 赛后拷问 AC-19；§3 改为真实文件（删两个不存在的计划路径）；Rules 头补 `API-1` / `TEST-1` / `DOC-1` / `RUL-13` / `RUL-15` / `RUL-18` / `RUL-19`。 |
| **C-286** TEST-STRATEGY 旧计划 | `TEST-STRATEGY.md` 的 RFC-014 小节按 19 条 AC 重写为 19 行，`Exists?` 指真实文件（含 `replay-thoughts` / `replay-i18n` / `sheriff-integration` / `last-words` / `spectator` / `postmortem`），删两个不存在文件；总览 14 / 6 → 19 / 19，合计 344 / 258 → 349 / 271；版本升 v1.41 并登记变更历史。 |
| **C-287** AC-10 文本锁 | `tests/client/replay.test.tsx` 恢复：选中席位前 / 后打开「时间线」抽屉，按 `data-replay-seq` 记录条数与 `textContent` 数组并 deep equal（条数先断言 `['1','2','3']`）。探针 M-R4-1（选中席位后给每条文本追加 `·MUT`）→ **1 failed / 11 passed**（12 条）；还原后 12 passed，文件 SHA-256 一致。 |
| **C-288** winCondition 锁 | `tests/server/replay.test.ts` C-163：`snapshot.winCondition === conditionLabel(payload.condition)`，并定位同 seq 的 `GAME_ENDED` 条目，断言文案等于 `对局结束：<同一个条件文案>`（顺带收口 C-182）。探针 M-R4-2（把 `winCondition` 固定为「胜负条件已定」）→ **1 failed / 22 passed**；还原后 23 passed，SHA-256 一致。 |
| **C-289** 已释放局重开 | `ReplaySnapshot` 增加可选 `aiMode` / `playerSeat`（`src/shared/replay.ts` + `replay-schema.ts`）；`buildReplaySnapshot` 从 `GameRecord` 值拷贝，`game-registry` 终局与 append 重建都传。`App.restart` 用 `view?.ai?.mode ?? replay?.aiMode`；已释放分支补齐 `restarting` / `playerSeat` / `postmortem` / `loadPerspective` / `voiceEnabled` 并渲染 error alert；`refresh` 回落成功不再报 410 假错；`api.restart` 返回 null 也有可见 error。新增 `tests/client/spectator.test.tsx`：「410 → 快照复盘 → 点再来一局 → `restart('scripted')`」+「缺 aiMode 给出可见 alert」；`tests/server/replay.test.ts` 锁快照及 release 后 `/replay` 的 `aiMode` / `playerSeat`。 |
| **C-290** 折算票 | `buildTimeline` 的 `VOTE_REVEALED` 读 `countedVotes` / `sheriffSeat`：逐票 `（1 票）` / `（1.5 票）`，附 `｜折算票（警长 N 号）：… X 票（原始 Y 票）`；旧事件无字段回退原始票等权。新增 AC-16 两条：原始 4:4（警长 3 号）→ 1 号 4.5 : 2 号 4；旧事件等权。 |
| **顺带 N-R4-1** | `WOLF_VOTE_CAST` 读 `confirmed`（`·未确认` / `·已确认`）；新增 `WOLF_VOTE_CONFIRMED`「N 号确认狼队投票」与 `WOLF_READY_MARKED`「N 号准备完成」时间线条目 + 测试；§2.2 写明其余省略口径。N-R4-2（`Timeline` details 硬编码）未改，留 §8.6。 |
| **本轮改动文件** | `RFCs/RFC-014-replay-and-restart.md`、`TEST-STRATEGY.md`、`RFCS.md`、`src/shared/replay.ts`、`src/shared/replay-schema.ts`、`src/server/replay/snapshot.ts`、`src/server/store/game-registry.ts`、`src/client/App.tsx`、`tests/server/replay.test.ts`、`tests/client/replay.test.tsx`、`tests/client/spectator.test.tsx`。 |
| **状态** | RFC-014 Status → `Implemented`（等待下一轮独立评审；未改 `reviews/`、未启评审）。 |

实跑（2026-12-17，工作树含本轮改动）：

```
$ pnpm typecheck → exit 0
$ pnpm lint → exit 0
$ pnpm format:check → All matched files use Prettier code style!
$ pnpm exec vitest run --project unit --project client --maxWorkers=2 → 128 files / 1230 tests passed
$ pnpm test（unit + client + meta）→ meta 7 files / 35 tests passed
$ E2E_PORT=4363 pnpm test:e2e → 23 passed (4.7m)
```

实现前同一批新测试的定向运行（TDD 红）：4 failed / 46 passed（`spectator` 的 410 重开 + 缺 aiMode alert 两条、AC-16 折算票、狼队 `confirmed` 条目）；实现后该 3 个文件（加入 AC-19 用例后）51 passed。探针用 `/tmp/howl-rfc014-round4fix/backup/` 文件备份恢复（未用 `git checkout` / `git restore`），`ReplayPage.tsx` 与 `snapshot.ts` 的 SHA-256 还原一致。第一次全量 e2e 的第 18 条猎人用例 60s 超时（页面已到遗言阶段）；孤立重跑 1 passed，空载重新全量 23 passed。

### 8.20 CR-029 演进指针（2026-12-20）

> 用户于 2026-12-20 接受 `changes/CHANGE-REQUEST-029.md`（C3）：本 RFC 保持反映现行已审代码的 `Reviewed` 基线；终局 9 人翻牌谢幕与 AC-19（复盘首屏升级为全员身份总览 + 嘴上发言/内心 OS 对照主视图，保留 AC-10 时间线不变锁与单实例 `PostmortemPanel`）将在 [`RFC-034`](RFC-034-curtain-call-replay-expressions-and-sfx.md) 落地时同步更新本文件 AC 与 `tests/client/replay.test.tsx`。

### 8.21 RFC-034 落地同步（2026-12-21）

- 已按 [`RFC-034`](RFC-034-curtain-call-replay-expressions-and-sfx.md) 同步更新本文件 §3 交付物与 AC-19：
  - 终局先呈现 9 人翻牌谢幕（`CurtainCall`），点击「进入完整复盘」进入双栏主视图（首屏全员身份总览条 + 左栏聚合时间线/票型条 + 右栏「嘴上发言 vs 内心 OS」对照与按节点 `seq` 查询的席位视角正文）；
  - 严格保留 AC-10（切换任意 AI 视角前后 `[data-replay-seq]` 数量与逐条 `textContent` 完全不变）、AC-16（警长 `1.5 票` 折算与原始票审计）、`AI-5`（内心 OS 仅取结构化 `reason` 字段，绝不展示隐藏思维链）以及 `RFC-023` B5 / `RFC-031` 唯一 `PostmortemPanel` 实例与云端克隆声线回退链；
  - `tests/client/replay.test.tsx` 与 `tests/e2e/game.spec.ts` / `tests/e2e/replay.spec.ts` 已同步覆盖演进后的主视图契约，既有 `reviews/REVIEW-RFC-014.md` 保持未改。

### CR-032 · 系统代发、旧局来源和用量（2026-12-27）

`codex/five-role-playtest-plan`，D68、D69，AC-7、8、20、21。原版交付记录保留，本轮更新如下。

- 原事件完整且同局有序时，GET 复盘与释放前均在 `src/server/replay/normalize.ts` 还原真实顺序、发言来源及降级引用。已释放局只有保存的记录。指向重复、前后冲突、没有来源依据的发言保留正文并标明来源存疑，不再提供原话证据。快照绑定错误的对局不返回给请求者。切换席位继续按原有投影视野，事件已释放时不改用全知记录替代。
- `timeline.ts`、`replay-helpers.ts`、`replay-labels.ts`、`Timeline.tsx` 和 `ReplayInspector.tsx` 按已知动作和原序号说明降级。技术字段不显示，旧记录不给具体未知行动补归因。投前和回顾的筛选及赛后拷问另见 037、023。
- `game-registry.ts` 补录终局审计时沿用终局用量，保留中断恢复的写入检查。谢幕与复盘共用 `ReplayUsage.tsx`，按同一快照展示实际调用、输入、输出、缓存命中及最终降级次数。重试后成功不会增加最终降级次数。用量缺失和脚本零调用继续兼容，切换不另取快照。

`replay-origin`、`replay-usage`、`replay-visibility` 核对原事件、两次读取与释放、旧数据、串局、席位及调用边界。最初 8 项反例复现，服务器专项 27 文件 243 项通过。整合时还原旧档署名与降级引用冲突的 2 项反例，修正后复盘及路由 113 项通过。客户端 `replay-summary`、`replay-fallback` 等 8 文件 61 项通过。Chrome 的 `replay.spec.ts` 联合 `replay-readability.ts` 在 360×720 与 1280×800 检查实际键盘展开和收起、署名、可见性和同一份用量。

整合基线 `2cdfc2b`，33 个交付文件逐个核对。`pnpm verify` 通过。客户端 695、单元 1980、工程 124、首屏 3、Chrome 端到端 150 项通过，含语音与复盘。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 十局各有且仅有一次 GAME_ENDED，技能与追踪另行核对。

未实测付费模型、云语音、实体设备和其他浏览器。上述专项有重合。

### 第六轮后的归档兼容（2026-12-27）

AC-4、7、20。C-497、498。终局读取、原始事件释放后读取以及授权视角都区分旧版可信代发与存疑记录。只使用能核实的旧版固定格式保留短句，未知原因不扩展解释。新增整份快照的诊断字段对照。实施与验证见 [010 §8.33](RFC-010-streaming-thinking-indicator-and-degrade.md#833-旧版先报降级再发言的复盘凭据2026-12-27)。

### CR-032 · 释放前后保留同一旧关联（2026-12-27）

旧数据中已核实的代发与其提示中间可能隔着不公开的故障。读取链路不依赖玩家可见事件连续编号。保留原有权限、正文和真实序号。读取和释放均验证 0、1、2 条间隔，含正常行动隔断的负例。验证见 RFC-010 同批记录。

### CR-032 · 已释放旧档的原话与默认操作（2026-12-27）

C-503 与 C-500 的共同读取边界。有原事件时由同局事件还原。只剩快照时，必须同时核实来源、阶段、席位和整句。矛盾时保留原序号、时间线原文并标存疑，不给个人原话或动机。原话里可以引用公告。从旧渲染器完整的默认操作记录恢复动作类别，保留原因未知。旧版首轮狼票曾用“操作”。遇到最后一席转场后才记故障，核实前一项是否为该席行动或该轮票型，不能越过其他行动去关联。没有足够依据时保持未知。抽出原有的赛后原话校验到共享模块，避免消费方与读取方各自使用不同的判断。

隔离副本与上轮同版。R25B、C、M 三组用例原版共 9 败 4 过，修复后 13 项全过。服务端对照单改席号、正文、整条公告，无事件按存疑，有事件按原文。另取原版时间线模板，在七个阶段使用离线终局构造整批超时，覆盖退水、警长票、入夜前最后一票、狼队和女巫。旧报名、退水和弃权的对照不影响同日其他席位和后续主动决定。合并副本 239 项相关回归通过。首次完整检查在身份名硬编码校验失败。转为读取 `ROLE_LABELS.hunter` 并去掉注释中的固定名称。重跑术语和关联 37 项通过，以下为重新完整验证的结果。

`pnpm verify` 通过。客户端 725、单元 2022、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

本次分支 `codex/five-role-playtest-plan` 涉及以下文件。

- `src/server/llm/prompts/postmortem-evidence.ts`
- `src/server/replay/normalize.ts`
- `src/shared/replay.ts`
- `tests/server/replay-origin.test.ts`
- `tests/server/legacy-defaults.test.ts`

### CR-032 · 转场后写入的补位说明（2026-12-27）

处理 C-505、506，供 C-500 的四种赛后请求共用。旧时间线只在原动作与故障之间序号连续、转场可解释、没有另一项独立操作时，穿过首夜或放逐遗言开场及终局公告。旧记录没有故障原因时仍标未知。首夜遗言后未开枪的故障若仍标为夜间，核对同日、角色和连续的未开枪记录，再将条目与结构化阶段一起归到白天。只改终局读取，保留真实时限、引擎操作和观察权限。

在 122c08de 的隔离副本以 Vitest 运行下列两个测试文件，归一化修复前 5 败 1 过，主动弃权对照通过，修复后 6 过。重新运行第九轮 R25C、R26X/Y/Z 片段，7 败 4 过变为 11 过。同日日期和动作说明另经 R26H 实际渲染 5 组通过。旧格式与新格式的系统归属差异由 18/73 降至 0/73，追加种子 10 至 27 命中 154 组未见差异。合成记录仅用于验证，不推定真实旧档的发生率。主会话另按第九轮风险抽查 M02、03、10、11，覆盖旧动作、原话归属、回看时点和赛后输入隔离，分别命中 3、2、3、4 个失败，恢复前后 13 项全过。

分支 `codex/five-role-playtest-plan` 的变更为 `src/server/replay/normalize.ts`、`tests/server/legacy-last-ballot.test.ts`、`tests/server/replay-legacy-turn.test.ts`。014、023、037 在同版按依赖顺序验收。

`pnpm verify` 通过。客户端 728、单元 2028、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.16%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

### CR-032 · 定序、未用药与连续默认操作（2026-12-27）

C-505。已释放旧档保留完整提示时，定序用最近的当选、移交或撕徽核验，定序起点不作为当事人。没有用药结果时，核对席位角色以及用药直接转入结算的记录。上一席可以在进入用药后才记超时，只有连续、带降级索引的另一席默认提示可夹在入口和结算之间。首夜或之后的狼聊标题虽曾写成发言，仍需同时核实阶段、狼队席位与完整的默认提示，不生成代发原句。归档没有给出具体原因时仍标原因未知。只改终局读取。

分支 `codex/five-role-playtest-plan`。在 dc7bd5a 的隔离副本运行 `tests/server/replay-legacy-turn.test.ts`，定序、首夜和次夜未用药三项先失败。加入查验连续超时、再次入夜夜聊对照也先失败。修复 `src/server/replay/normalize.ts` 后全部 9 项通过。`tests/server/legacy-action-copy.test.ts` 两项原版均败，修复后均过，保留真实票型和对原始输入的比对。

用第十轮 R25C、R26Y/Z/H、R27、R27D/V/M 的离线片段复验，6 败 26 过变为 32 过。以旧渲染器逐项对照日期、阶段、动作和赛后系统限定，单阶段 95 组 322 条、含连续失败及狼聊的 50 组 408 条均一致。首次修改未通过跨阶段对照，已修复并重跑。另在 dc7bd5a 原版副本抽查第十轮遗言、终局、枪权、座位截止和赛后输入隔离五处保护。逐处撤回分别命中 1、2、1、3、4 项失败，前后各 13 过。014、023、037 的同版验证共用以下结果。

`pnpm verify` 通过。客户端 728、单元 2035、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.16%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

### CR-032 · 上一席理由与用药补位（2026-12-27）

C-505。旧快照把上一项夜间决定的理由单独保存在 thoughts 中，时间线可能从进入用药跳过一个序号才到夜间结算。只在该序号唯一、未被时间线或降级占用且属于另一位 AI 的夜间操作时核对。查验需对应角色及同次目标，狼票需核对最后实际投票者、投票内容和本轮票型。不能把狼队最终袭击目标直接当作个人选择。该核对不读取理由正文作判断，不将理由送给下一席，不跨过真正缺失的序号。没有原事件且材料不足时保留存疑。

分支 `codex/five-role-playtest-plan` 改动 `src/server/replay/legacy-default.ts`、`src/server/replay/normalize.ts`、`tests/server/replay-legacy-turn.test.ts`、`tests/server/legacy-gap.test.ts`。在 a37a463 隔离副本以 Vitest 复现首夜查验、第二夜重投和第三夜狼票理由三项错位，加入正常与真人、错席、缺号和重复对照。修复前三个实局样本均失败，独立构造的查验样本 1 败 2 过，修复后两份文件均全过。底档真人是查验者，构造 AI 正例时单独使用村民作为真人席，同时保留原真人席的冲突反例。

第十一轮 R28、R29 合成片段原先 3 败 4 过，修复后 7 过。120 局中命中 93 局，316 条默认动作错位从 15 条降至 0。另用种子 8 至 59 覆盖后续夜主动弃权等情况，47 局命中 122 条，未见差异。主会话在 a37a463 的同代码副本抽查第十一轮定序、未用药、连续超时、夜聊、定序资格、用药角色、回看时点、赛后输入隔离，逐项撤回分别命中 1、1、1、1、1、2、3、4 项失败，恢复前后 18 项通过。

`pnpm verify` 通过。客户端 728、单元 2041、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.16%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

### CR-032 · 终局读取以原局真人席为准（2026-12-27）

C-508。真人是 1 号，已释放的合成快照只将本人的座号误填为 2。修复前，点击「开始拷问」直接发出 1 号的提问请求，界面跳到 2 号。仅缺可选字段时旧版没有入口。未发现正常写入器会制造这种冲突。

同一旧档归属计划下，`src/server/replay/normalize.ts` 在通过本局校验后将原记录座号写入返回副本，适用于有事件和释放后两条路径。旧档座号缺失但原记录仍在时也可由本人开始拷问。保留原始快照、权限、完整动机列表及既有赛后配音接口规则。`src/server/replay/legacy-default.ts` 只在用孤立理由推断上一项夜间行动时额外核对两处真人席，任一处将该席标为真人都不用于间接推断。核对字段不对外返回。

在 fae7976 隔离副本复现，`tests/server/replay-player.test.ts` 两项、`tests/server/legacy-human.test.ts` 两项和 `tests/server/legacy-gap.test.ts` 真人对照先失败。单纯覆盖座号后，旧快照将 AI 写为真人时仍会采信游离理由。新增反向首夜对照失败后补齐双向检查，含第二夜重投与第三夜狼票的 R39 通过。第十二轮 R35 至 R37、R39 共 8 项通过。主会话对上一版单独撤回七处保护，均出现目标失败，恢复前后各 22 项通过。

`pnpm verify` 通过。客户端 728、单元 2045、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.16%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。
