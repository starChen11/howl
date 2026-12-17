# RFC-005 · 狼人自曝与夜间私聊

**Features**: F9, F10
**Depends on**: RFC-004
**Rules**: ARCH-4, ARCH-5, ARCH-6, ARCH-11, DATA-2, RUL-1, RUL-4, RUL-14, RUL-17, RUL-18
**Complexity**: Medium
> 关联需求：FR-15、FR-31

---

## 1. 摘要

给狼阵营补上两种只有他们才有的行为：**白天自曝**（用一天换一夜；自曝者立即出局，死亡后按 RUL-1 判胜负）与**夜间私聊**（动手前先把话说清楚）。

两者共同依赖 RFC-001 已定义的**可见性**（`EventEnvelope.visibleTo` + `isVisibleTo`）。本 RFC 负责把可见性从「有个类型」变成「有经过测试的判定」，并保证所有狼专属事件都不会漏给好人。

## 2. 技术方案

### 2.1 可见性的落点

- `visibleTo` 是**事件信封**的必填字段（RFC-001 §2.3），不在 payload 里。
- `isVisibleTo(event, observer, state)` 定义在 `src/shared/visibility.ts`（RFC-001 已交付），本 RFC 负责**行为规则**与测试矩阵：

| `visibleTo` | 谁可见 |
|---|---|
| `public` | 所有观察者 |
| `wolves` | 角色为 `wolf` 的席位，**不看死活**——狼队频道在成员出局后继续（用户裁决，见 §8.1） |
| `seer` / `witch` / `hunter` | 对应角色的席位，且死亡不早于本事件 |
| `self:<n>` | 仅席位 n，且死亡不早于本事件 |

「死亡不早于本事件」用 `state` 中该席位的出局事件 `seq` 与当前事件 `seq` 比较得出。

### 2.2 狼人夜间私聊（限时聊天室，RUL-14 / RFC-018）

阶段 `NIGHT_WOLF_CHAT`（RFC-003 中占位跳过），位于 `NIGHT_WOLVES` 之前。RFC-018 把原来的「每人一句」改成**限时聊天室**：

- 存活狼可提交**任意多条** `WOLF_CHAT`。每条只追加 `WOLF_CHAT_POSTED`（`visibleTo: 'wolves'`，payload `{ seat, text, round: 'night-chat' }`），**不推进相位**；同一个狼可以连发。文本超过 500 字截断（§4）。非存活狼提交 → `Rejected`（`code: 'NOT_YOUR_TURN'`）。
- 空白 `WOLF_CHAT` 不再承担「跳过」：HTTP 路由在写事件之前对 `text.trim() === ''` 返回 400 `EMPTY_WOLF_CHAT`。引擎层仍接受 `text: ''` 并写入一条 `WOLF_CHAT_POSTED`，但它**不算准备、不推进相位**。
- 提前结束讨论用 `WOLF_READY`：产出 `WOLF_READY_MARKED`（`visibleTo: 'wolves'`，payload `{ seat }`），并把席位记入派生状态 `wolfReady`（只由 `applyEvent` 写、可从事件流重建）。**所有存活狼都准备**后产出 `PHASE_CHANGED` → `NIGHT_WOLVES`；只有部分狼准备好了则留在 `NIGHT_WOLF_CHAT`。同一席位重复准备 → `Rejected`（`code: 'ALREADY_READY'`）。
- 计时在服务端（RUL-14 / RUL-17）：讨论时限到，服务端为未准备的存活狼提交 `WOLF_READY`（系统动作）；引擎不读时钟。RUL-17 默认讨论 100 秒（`HOWL_WOLF_CHAT_MS` 可覆盖）；「开始 30 秒后可准备」的 UI 门槛与纯脚本局的 5 秒例外由服务端 / 客户端执行。
- `NIGHT_WOLF_CHAT` 的允许 action 只有 `WOLF_CHAT` / `WOLF_READY`：夜聊阶段提交旧的直接下刀 `WOLF_KILL` → `Rejected`（`code: 'PHASE_MISMATCH'`）；白天提交 `WOLF_CHAT` 同样 `PHASE_MISMATCH`。
- 进入新的一夜时（`PHASE_CHANGED → NIGHT_WOLF_CHAT`）清空 `wolfChat` 与 `wolfReady`。

### 2.3 狼人自曝（RUL-4 / RUL-18 / RFC-020 / RFC-022）

`SELF_EXPOSE` 的允许集是 9 个相位：`DAY_SPEECH`、`DAY_VOTE`、`DAY_PK_SPEECH`（RFC-020 §2），以及 6 个可行动的竞选相位 `DAY_SHERIFF_SIGNUP` / `DAY_SHERIFF_SPEECH` / `DAY_SHERIFF_WITHDRAW` / `DAY_SHERIFF_VOTE` / `DAY_SHERIFF_PK` / `DAY_SHERIFF_RUNOFF`（RFC-022 §2.2）。**不要求轮到该狼发言**——真实局里自曝常常是插话。`DAY_ANNOUNCE` / `DAY_SHERIFF_RESULT` / `DAY_SHERIFF_FINAL_SPEECH` 等相位不允许。

结算（`src/engine/phases/self-expose.ts`）：

1. 校验：提交者必须是**存活**的 `wolf` 席位，否则 `Rejected`（`code: 'NOT_A_WOLF'` / `'NOT_ALIVE'`）。
2. 产出 `SELF_EXPOSE` 事件（`visibleTo: 'public'`，payload `{ seat }`）；自曝者**立即出局**，同时产出 `PLAYER_DIED`（`visibleTo: 'public'`，payload `{ seat, cause: 'self-expose' }`）（RUL-4）。
3. 死亡结算完成后立即 `checkWin`（RUL-1）；若已分出胜负，产出 `GAME_ENDED`（`visibleTo: 'public'`，payload 为 `WinResult`）并停止——不再推进其他相位，折叠后 `phase === 'FINISHED'`。最后一只狼自曝即走此分支（好人胜 `all-wolves-dead`）。
4. 未终局时：
   - 处于竞选相位 → 产出 `SHERIFF_ELECTION_FAILED`（`reason: 'self-exposed'`）并推进 `DAY_ANNOUNCE`；本局无警长。`DAY_ANNOUNCE` 仍公布首夜死讯、处理猎人开枪，然后入夜（RFC-022）；
   - 自曝者是现任警长 → 推进 `DAY_BADGE_TRANSFER`（移交 / 撕徽后才入夜，RUL-18 / RFC-022 §3.3）；
   - 其余 → 推进 `NIGHT_WOLF_CHAT`（不是 `NIGHT_WOLVES`）。
5. **当日立即结束**：不结算投票，产出的事件里没有 `VOTE_CAST` / `VOTE_REVEALED`；已投出的票在进入下一夜时清空（`votes` / `runoff` / `lynched`），此前的发言事件保留。

自曝日不产生任何投票相关事件。

### 2.4 死狼仍然看得到狼队频道

初稿假设「死狼看不到死后的夜聊」，用户裁决**反过来**：狼队是队伍频道，成员出局后仍可旁观，信息流不因出局中断。

- 实现上：`isVisibleTo` 对 `wolves` **只校验角色**，不比较 `diedSeq`；
- `seer` / `witch` / `hunter` / `self:<n>` 是**个人频道**，人死了就不会再有新内容，仍按死亡时间收窄；
- 这**不给观战态开口子**：观战者不是狼，`wolves` 事件对他仍不可见；真相视图（RFC-013）不写事件流。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/engine/phases/wolf-chat.ts` | `NIGHT_WOLF_CHAT`：多条 `WOLF_CHAT`、`WOLF_READY` / 全员准备推进（RFC-018） |
| `src/engine/phases/self-expose.ts` | 自曝结算：出局 → `checkWin` → `GAME_ENDED` / 竞选 / 警长 / 夜聊分支 |
| `src/shared/{actions,events,domain}.ts` | `WOLF_READY`、`WOLF_READY_MARKED`、`wolfReady`（RFC-018） |
| `src/engine/transitions.ts` | `NIGHT_WOLF_CHAT` 允许 `WOLF_CHAT` / `WOLF_READY`；`SELF_EXPOSE` 的 9 相位允许集（RFC-020 / 022） |
| `tests/engine/visibility.test.ts` | 可见性矩阵 |
| `tests/engine/wolf-chat.test.ts` | 夜聊、连发、全员 `WOLF_READY` 推进 |
| `tests/engine/self-expose.test.ts` | 自曝、立即出局、`checkWin` → `GAME_ENDED`、PK 自曝 |
| `tests/engine/sheriff.test.ts` | 竞选期自曝、警长自曝移交（RFC-022） |
| `tests/server/strengthen.test.ts` | 空白 `WOLF_CHAT` → `EMPTY_WOLF_CHAT` |

## 4. 实现要点

- `isVisibleTo` 的判定逻辑只写一份（`src/shared/visibility.ts`），`src/engine/visibility.ts` 只做状态相关的补充（死亡时间比较），不得复制角色判断。
- 自曝结算后先 `checkWin`（RUL-1）；未终局时按 §2.3 分流：竞选期 → `DAY_ANNOUNCE`、警长 → `DAY_BADGE_TRANSFER`，其余才进入 `NIGHT_WOLF_CHAT`（不是直接 `NIGHT_WOLVES`），否则会跳过狼队协商。
- 夜聊推进只由 `WOLF_READY` 的「全员准备」触发；`WOLF_CHAT` 可多条、不推进，空串在引擎里只写消息不算准备，空白消息在 HTTP 入口被 `EMPTY_WOLF_CHAT` 拒绝；计时在服务端、引擎不读时钟（ARCH-4 / RUL-14 / RUL-17）。
- 夜聊文本长度不限（PRD 只约束白天玩家发言的 300 字），但写入事件前截断到 500 字，避免事件流膨胀。
- 自曝校验的角色与存活判定走 RFC-003 的 `Rejected` 机制，不抛异常。

## 5. 验收标准

1. `isVisibleTo` 对 `public` 事件对所有观察者返回 `true`
2. 对 `wolves` 事件：存活狼返回 `true`、存活好人返回 `false`
3. 对 `wolves` 事件：**只要是 wolf 就返回 `true`，与死亡时间无关**（死狼仍能看狼队频道，见 §2.4）。`seer` / `witch` / `hunter` / `self:<n>` 仍按死亡时间收窄（死前的事件可见、死后的不可见）
4. 对 `self:<n>` 事件：仅席位 n 返回 `true`，其余 8 席返回 `false`
5. 夜晚存在 `NIGHT_WOLF_CHAT`，且排在 `NIGHT_WOLVES` 之前；发牌后停在 `NIGHT_WOLF_CHAT`，非终局 / 非竞选 / 非警长时自曝后的下一阶段也是它
6. 同一存活狼可提交任意多条 `WOLF_CHAT`：每条产出 `WOLF_CHAT_POSTED`（`visibleTo === 'wolves'`，payload `{ seat, text, round: 'night-chat' }`）且不推进相位；超过 500 字的文本截断到 500 字
7. 准备由 `WOLF_READY` 表达：产出 `WOLF_READY_MARKED`（`visibleTo === 'wolves'`）并记入 `wolfReady`；只有部分狼准备时仍在 `NIGHT_WOLF_CHAT`，**所有存活狼都准备**后进入 `NIGHT_WOLVES`；重复准备 → `Rejected`（`code === 'ALREADY_READY'`）；夜聊阶段提交 `WOLF_KILL` → `Rejected`（`code === 'PHASE_MISMATCH'`）
8. 空白 `WOLF_CHAT` 不是准备：HTTP 对 `text.trim() === ''` 返回 400 `EMPTY_WOLF_CHAT` 且不写事件；引擎层的 `text: ''` 仍写一条 `WOLF_CHAT_POSTED`，但不标记准备、不推进。讨论时限到由服务端为未准备者提交 `WOLF_READY`（引擎不读时钟，RUL-14 / RUL-17）
9. 白天提交 `WOLF_CHAT` 产出 `Rejected`（`code === 'PHASE_MISMATCH'`），除 `seq` 外状态不变
10. `SELF_EXPOSE` 在 9 个相位被允许（`DAY_SPEECH` / `DAY_VOTE` / `DAY_PK_SPEECH` + 6 个 `DAY_SHERIFF_*` 可行动相位）；存活狼提交后产出公开 `SELF_EXPOSE` 与 `PLAYER_DIED { seat, cause: 'self-expose' }`，自曝者立即出局（存活数 -1）
11. 自曝后当日立即结束：不产出任何 `VOTE_CAST` / `VOTE_REVEALED`，已投出的票清空，此前的发言事件保留；非终局 / 非竞选 / 非警长时 `phase` 进入 `NIGHT_WOLF_CHAT`
12. 非狼人提交 `SELF_EXPOSE` 产出 `Rejected`（`code === 'NOT_A_WOLF'`）；已出局狼提交产出 `Rejected`（`code === 'NOT_ALIVE'`）
13. 自曝的死亡结算后立即 `checkWin`：若分出胜负 → `GAME_ENDED` 且 `phase === 'FINISHED'`（例如最后一只狼自曝 → 好人胜 `all-wolves-dead`），不再推进其他相位
14. 对任意狼夜聊事件，好人观察者经 `isVisibleTo` 过滤后得到的事件集合中不含该事件（对 9 个观察者全覆盖）
15. 竞选期（6 个 `DAY_SHERIFF_*` 可行动相位）自曝 → `SHERIFF_ELECTION_FAILED { reason: 'self-exposed' }` → `DAY_ANNOUNCE`；本局无警长，仍公布首夜死讯 / 处理猎人开枪后入夜
16. 现任警长自曝 → `DAY_BADGE_TRANSFER`；移交或撕徽后才入夜

## 6. 边界与测试

- **不做**：AI 狼是否/何时自曝（RFC-009）、夜聊内容生成（RFC-006）、夜聊 UI（RFC-011）。
- **与 RFC-007 的接口**：`project()` 必须调用 `isVisibleTo`，否则夜聊会漏给好人。该集成断言写在 RFC-007 的验收标准里（本 RFC 的前置不包含 007，故不在本 RFC 断言）。
- **测试**：可见性用「事件类型 × 观察者角色 × 死亡时序」三维矩阵参数化；自曝断言当日不再有投票事件、立即出局与胜负 / 竞选 / 警长分支；夜聊断言多条消息与全员准备门槛。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-005-1 | 死狼能否看见死后的夜聊 | **已裁决：能**（用户裁定，与初稿假设相反）。见 §2.4 与 §8.2 D-1 |
| Q-005-2 | 自曝后当日已产生的发言事件是否保留 | **(assumption)** 保留，它们是已发生的公开事实 |
| Q-005-3 | 狼人能否在 `DAY_ANNOUNCE` 阶段自曝 | **(assumption)** 不能；该阶段玩家尚未发言，自曝没有信息价值 |

---

## 8. Implementation Notes

> 实现记录（`RULES DOC-1`）。分支 `main`。

### 8.1 批准记录

| 项 | 结论 |
|---|---|
| 死狼能否看见死后的夜聊（Q-005-1） | **能**（用户裁决，与 RFC 初稿假设相反）：狼队频道不因成员出局中断 |
| TODO 3 的交付物 | 不新建 `src/engine/visibility.ts`（用户同意）：`isVisibleTo` 已在 `src/shared/visibility.ts` 里实现并经测试 |
| Q-005-2 / Q-005-3 | Q-005-2 保持（自曝前的发言事件保留）；Q-005-3 **关闭**——`DAY_ANNOUNCE` 是自动阶段，玩家停不在那里，问题在机制上不存在 |

### 8.2 偏离与决定

> 2026-12-17（C-260）已按 RUL-14 / RUL-4 与 RFC-018 / 020 / 022 回写 D-2 / D-4 / D-5；现行口径以 §2.2 / §2.3 为准。

| # | 决定 | 为什么 |
|---|---|---|
| **D-1** | 可见性里 `wolves` **不看死活**；`seer` / `witch` / `hunter` / `self:<n>` 仍按死亡时间收窄 | 只有狼有「队伍频道」这种死后仍在继续的信息流；个人频道人死了就不会再有新内容。**`self:<n>` 原本没有做死亡收窄**（RFC-001 的实现只在角色分支之后判断），本 RFC 补齐——否则 RFC-005 §2.1 的表与实现不一致 |
| **D-2** | **（原决定，已由 RFC-018 / RUL-14 取代）** 原「每只**存活**狼各提交一条、空串也算」。现行：限时聊天室，`WOLF_CHAT` 可多条但不推进；只有所有存活狼 `WOLF_READY` 才进入 `NIGHT_WOLVES`，时限到由服务端代未准备者准备 | 有界、确定，不依赖编排层判断「AI 说完了没有」（RUL-14） |
| **D-3** | 文本超长**截断**到 500 字，不拒绝 | 狼队内部发言不该因为太长而卡住流程（§4） |
| **D-4** | **（原决定，已由 RFC-018 取代）** 原「夜聊重复提交返回 `ALREADY_SPOKEN`」。现行同一狼可连发多条 `WOLF_CHAT`；重复 `WOLF_READY` → `ALREADY_READY` | 限时聊天室不再限制发言条数；准备是状态，重复要明确拒绝 |
| **D-5** | 自曝后，非终局 / 非竞选 / 非警长时进 `NIGHT_WOLF_CHAT`，**不是** `NIGHT_WOLVES`；终局 → `GAME_ENDED`，竞选期 → `SHERIFF_ELECTION_FAILED` + `DAY_ANNOUNCE`，警长 → `DAY_BADGE_TRANSFER` | 否则跳过狼队协商；死亡与警徽分支由 RUL-1 / RUL-18 / RFC-022 决定 |
| **D-6** | `START` 不再产出相位推进事件 | `GAME_STARTED` 已把相位设成 `NIGHT_WOLF_CHAT`；RFC-003 时代的「跳过夜聊」补丁随之删除 |

### 8.3 AC 修正

> 以下为 Round 1 的历史记录；现行 16 条 AC 见 §5 与 §8.6。

| AC | 原文 | 问题 | 改为 |
|---|---|---|---|
| **AC-3** | 「在事件发生**前**已出局的狼返回 `true`，在事件发生后出局的狼返回 `true`，在事件**之前就死亡**的狼返回 `false`」 | 第一句与第三句**说的是同一种情形、结论相反**（「事件前已出局」= 「事件之前就死亡」），实现无法同时满足 | 按用户裁决统一为：**只要是狼就能看狼队事件，与死亡时间无关**；`seer` / `witch` / `hunter` / `self` 仍是「死前可见、死后不可见」 |

### 8.4 连带改动：RFC-001 §2.4 的规则文字

RFC-001 的 `isVisibleTo` 判定说明里写着 `wolves` 要求 `seat.diedSeq` 未定义或 `> event.seq`。D-1 之后这句不再成立，已在 RFC-001 §2.4 注明「`wolves` 的死亡收窄由 RFC-005 的裁决取消」。**RFC-001 的验收标准没有变化**（它没有断言死亡时序），所以状态保持 `Reviewed`。

### 8.5 文件清单（FILES CHANGED）

| 类别 | 文件 |
|---|---|
| 引擎新增 | `src/engine/phases/wolf-chat.ts`、`src/engine/phases/self-expose.ts` |
| 引擎修改 | `src/engine/step.ts`（`START` 停在夜聊、并入两组 handler）、`src/engine/transitions.ts`（夜聊与自曝的允许集）、`src/engine/phases/vote.ts`（`enterNight` 只发一条相位事件）、`src/engine/apply.ts`（折叠两个新事件、入夜清空 `wolfChat`） |
| 共享修改 | `src/shared/visibility.ts`（wolves 豁免死亡收窄、self 补齐死亡收窄）、`src/shared/domain.ts`（`wolfChat`）、`src/shared/schemas.ts`（两个 schema） |
| 测试新增 | `tests/engine/{visibility,wolf-chat,self-expose}.test.ts` |
| 测试修改 | `tests/fixtures/night.ts`（`nightStart` 先过夜聊）、`tests/engine/{full-game,replay-parity,witch,day,events,reject,replay,transitions}.test.ts`、`tests/shared/schemas.test.ts` |
| 文档 | 本文件 §8、`RFCs/RFC-001` §2.4、`RFCS.md`、`TEST-STRATEGY.md`、`README.md` |
| 后续共享修改（RFC-018） | `src/shared/actions.ts`（`WOLF_READY`）、`src/shared/events.ts`（`WOLF_READY_MARKED`）、`src/shared/domain.ts`（`wolfReady`） |
| 后续引擎修改（RFC-018 / 020 / 022 / `1c7240f`） | `src/engine/phases/wolf-chat.ts`（多条消息、全员准备）、`src/engine/phases/self-expose.ts`（立即出局 → `checkWin` → 分支）、`src/engine/transitions.ts`（9 个可自曝相位） |
| 后续测试（RFC-018 / 020 / 022） | `tests/engine/sheriff.test.ts`（竞选期 / 警长自曝）、`tests/engine/transitions.test.ts`（9 相位允许集）、`tests/server/strengthen.test.ts`（`EMPTY_WOLF_CHAT`）、`tests/server/wolf-chat-room.test.ts`（聊天室 / 准备门槛） |
| 文档（Round 3） | 本文件 §2–§5 / §8、`TEST-STRATEGY.md`、`RFCS.md`；未改 `reviews/` |

### 8.6 验收逐条

> 按现行 16 条 AC 回填（2026-12-17，C-260）；旧 14 条证据表已作废。

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `visibility.test.ts` · `public` 对 9 个观察者全真；`server` 全假 | PASS |
| 2 | 同上 · `wolves` 对 9 个观察者按阵营判定 | PASS |
| 3 | 同上 · 死在事件之前的 wolf 仍可见（反向探针：去掉豁免 → 变红） | PASS |
| 4 | 同上 · `self:4` 恰好 1/9 可见；死前的事件可见、死后的不可见 | PASS |
| 5 | `wolf-chat.test.ts` · 发牌后停在 `NIGHT_WOLF_CHAT`；`self-expose.test.ts` · 普通白天自曝 → `NIGHT_WOLF_CHAT` | PASS |
| 6 | `wolf-chat.test.ts` · 同一狼连发两条；`WOLF_CHAT_POSTED` 的 `visibleTo: 'wolves'` / payload 带 `round`；600 字 → 500 字 | PASS |
| 7 | 同上 · 部分狼准备时仍在 `NIGHT_WOLF_CHAT`、全员准备 → `NIGHT_WOLVES`；重复准备 → `ALREADY_READY`；`WOLF_KILL` → `PHASE_MISMATCH` | PASS |
| 8 | `strengthen.test.ts` · 空白 `WOLF_CHAT` → 400 `EMPTY_WOLF_CHAT` 且不写事件；`wolf-chat.test.ts` · 引擎 `text: ''` 只写消息、不推进 | PASS |
| 9 | 同上 · 白天提交 → `Rejected`，除 `seq` 外不变 | PASS |
| 10 | `transitions.test.ts` · `SELF_EXPOSE` 恰在 9 个相位允许；`self-expose.test.ts` · `DAY_SPEECH` / `DAY_VOTE` / `DAY_PK_SPEECH` 自曝 → `SELF_EXPOSE` + `PLAYER_DIED cause='self-expose'`、存活数 -1 | PASS |
| 11 | `self-expose.test.ts` · 自曝事件流无 `VOTE_CAST` / `VOTE_REVEALED`；旧票清空、此前发言保留；普通白天 → `NIGHT_WOLF_CHAT` | PASS |
| 12 | 同上 · 非狼 → `NOT_A_WOLF`；出局狼 → `NOT_ALIVE` | PASS |
| 13 | 同上 · 立即出局；新增「最后一只狼自曝 → `GAME_ENDED` / `FINISHED`（`all-wolves-dead`）」；反向探针（`if (win !== null)` → `if (false)`）→ 1 failed / 9 passed | PASS |
| 14 | `visibility.test.ts` · 9 个观察者过滤后只有狼能看到夜聊 | PASS |
| 15 | `sheriff.test.ts` AC-13 · 竞选期自曝 → `SHERIFF_ELECTION_FAILED` → `DAY_ANNOUNCE`、无警长、仍公布首夜死讯 / 猎人开枪 | PASS |
| 16 | `sheriff.test.ts` Round 1 B5 · 警长自曝 → `DAY_BADGE_TRANSFER`，移交 / 撕徽后才入夜 | PASS |

### 8.7 验证输出（历史：2026-11-18 首轮实现，数字已过时）

> 现行契约的验证输出见 §8.11。

```
$ pnpm typecheck / lint / format:check / build → 全 exit 0
$ pnpm test → Test Files 44 passed (44) · Tests 366 passed (366)
$ coverage → 行 96.95% / 分支 93.31%；新文件 wolf-chat.ts / self-expose.ts / visibility.ts 均 100%
```

### 8.8 已知缺口

> 这是 RFC-005 实现当时的记录；`project()` 已由 RFC-007、夜聊生成由 RFC-006、夜聊 UI 由 RFC-011 覆盖。

| 缺口 | 说明 | 归属 |
|---|---|---|
| `project()` 没有实现 | AC-14 只在 `isVisibleTo` 层验证；投影必须调用它，否则夜聊会漏给好人 | RFC-007 |
| 夜聊内容生成 | 本 RFC 只定义通道与有界退出 | RFC-006 |
| 死狼能看夜聊的观感 | 观战态（RFC-013）与玩家视角（RFC-011）都要注意别把这层"死人视角"显示给活人 | RFC-011 / 013 |

### 8.9 Round 1 回应（Changes requested · High）

| 项 | 问题 | 处理 |
|---|---|---|
| **B1 / C-35** 第二夜起没有夜聊 | `vote.ts` 的 `enterNight` 仍发两条相位事件，直接跳到 `NIGHT_WOLVES`；而 `vote.test.ts` / `lynch.test.ts` 把「跳过夜聊」写成断言，所以这条错误行为被测试锁住了。我上一轮声称改过它——**替换是静默失败的**（目标串被 prettier 重排过），和 C-30 / C-34 是同一类错误 | `enterNight` 只发 `→NIGHT_WOLF_CHAT`；5 条把「跳过」当预期的断言改为 `NIGHT_WOLF_CHAT`。新增用例：放逐后进入 `NIGHT_WOLF_CHAT` 且 `wolfChat` 为空 |
| **B2 / C-36** 自曝不取消已投出的票 | 入夜时没清 `votes`，旧票会带到下一天，把已出局席位算成最高票 → `PLAYER_DIED 重复` 崩溃。合法 action 序列 | `applyPhaseChanged` 进入 `NIGHT_WOLF_CHAT` 时清空 `votes` / `runoff` / `lynched`。新增用例：投票阶段先投两票再自曝，入夜后 `votes` 为空 |
| **B3 / C-37** 正文没回写裁决 | §2.1 的 `wolves` 行、§2.4、Q-005-1、AC-3 仍是初稿的「死狼看不到」 | 四处全部改写为「wolf 频道不中断」，并在 AC-3 写明个人频道仍按死亡时间收窄 |
| **C-38**（非阻塞） | 500 字截断无测试 | 补用例：600 字输入 → 事件 payload 恰好 500 字 |

反向探针（本轮实跑）：把 `enterNight` 改回两条 → 第二夜用例变红；去掉 `delete next.votes` → 自曝清票用例变红。

```
$ pnpm test → 44 files / 369 tests 全绿
$ coverage → 行 96.96% / 分支 93.31%
```

### 8.10 Spec changed（CHANGE-REQUEST-012 / RFC-018；后续 RFC-020 / 022 / `1c7240f`）

- **RFC-018 / RUL-14（限时聊天室）**：`WOLF_CHAT` 可多条、不推进；新增 `WOLF_READY` → `WOLF_READY_MARKED` / `wolfReady`；全员准备或服务端时限到（为未准备者代提交 `WOLF_READY`）才进入 `NIGHT_WOLVES`；重复准备 → `ALREADY_READY`；HTTP 空白 `WOLF_CHAT` → `EMPTY_WOLF_CHAT`（引擎 `text:''` 仍写消息，不算准备）。见 RFC-018 / RUL-14 / RUL-17。
- **RFC-020 §2（PK 自曝）**：`DAY_PK_SPEECH` 允许 `SELF_EXPOSE`。
- **RFC-022 §2.2 / §3.3、RUL-18**：6 个 `DAY_SHERIFF_*` 可行动相位允许自曝；竞选期自曝 → `SHERIFF_ELECTION_FAILED { reason: 'self-exposed' }` → `DAY_ANNOUNCE`；警长自曝 → `DAY_BADGE_TRANSFER`。
- **`1c7240f`（RUL-4 修订 / RUL-1）**：自曝立即出局，产出 `PLAYER_DIED { cause: 'self-expose' }`；随后 `checkWin`，已分胜负 → `GAME_ENDED` / `FINISHED`。
- **回归锁**：`tests/engine/self-expose.test.ts`（立即出局 / 胜负 / PK）、`tests/engine/sheriff.test.ts`、`tests/engine/transitions.test.ts`、`tests/server/strengthen.test.ts`、`tests/server/wolf-chat-room.test.ts`。

### CR-021（2026-12-15）

修复狼人「确认自曝」无反馈：提交前重新取最新视图版本，错误保留不再被轮询清掉；见 RFC-026。

### 8.11 Round 3 阻塞修复（C-260 / C-261 / N-R3-1，2026-12-17）

按 lead 指令修复 [`reviews/REVIEW-RFC-005.md`](../reviews/REVIEW-RFC-005.md) Round 3 的两条阻塞与一条非阻塞建议；**未改 `reviews/` 的评审结论，未启动独立评审**。Status 改回 `Implemented`（复核另起）。

- **C-260**：`Rules` 头补 `ARCH-4` / `RUL-1` / `RUL-14` / `RUL-17` / `RUL-18`；§2.2 按 RUL-14 / RFC-018 重写（多条 `WOLF_CHAT`、`WOLF_READY` / `WOLF_READY_MARKED` / `wolfReady`、全员准备、`ALREADY_READY`、`EMPTY_WOLF_CHAT`、服务端计时）；§2.3 / §4 按 RUL-4 / RUL-1 / RUL-18 重写（9 个可自曝相位、`PLAYER_DIED cause='self-expose'` → `checkWin` → `GAME_ENDED` / 竞选 `DAY_ANNOUNCE` / 警长 `DAY_BADGE_TRANSFER` / 否则 `NIGHT_WOLF_CHAT`）；§5 重写为 16 条 AC（AC-8 不再写空串推进；AC-13 改为立即出局 + 判胜负，新增 AC-15 / 16 覆盖竞选与警长）；§3 / §8.2 / §8.5 / §8.6 / §8.7 / §8.10 按现行契约回填，旧实跑数字标为历史；清理 `wolf-chat.ts` / `wolf-chat.test.ts` 的旧注释与无调用的 `pendingChatters`（N-R3-2）。
- **C-261**：`TEST-STRATEGY.md` 的 RFC-005 小节整体重写为 16 条 AC 的现行计划；汇总表 14 → 16，并新增 v1.34 变更记录；交叉引用 RFC-018 / 020 / 022 小节。
- **N-R3-1**：`tests/engine/self-expose.test.ts` 新增「最后一只狼自曝 → `GAME_ENDED`、`FINISHED`」回归锁；反向探针把 `self-expose.ts` 的 `if (win !== null)` 改为 `if (false)` → 该文件 **1 failed / 9 passed**，恢复后 **10 passed**（源码与共享契约一致）。另补 `DAY_PK_SPEECH` 自曝用例与 `transitions.test.ts` 的 9 相位允许集断言。

**验证（实跑，2026-12-17）**：`pnpm typecheck` → exit 0；受影响 7 files / 105 tests passed（`tests/engine/{self-expose,transitions,wolf-chat,visibility,sheriff}.test.ts`、`tests/server/{strengthen,wolf-chat-room}.test.ts`）；全量 unit+client 120 files / 1176 tests passed；`pnpm lint` / `pnpm format:check` → exit 0。

**Round 4 复核（2026-12-17）**：C-260、C-261 均闭合，N-R3-1 回归锁已验证有牙，无新阻塞；`bc96536` 的修复经 `/review-rfc 005` 复核通过，RFC-005 Status → `Reviewed`。证据见 `reviews/REVIEW-RFC-005.md` Round 4。
