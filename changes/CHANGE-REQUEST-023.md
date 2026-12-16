# CHANGE-REQUEST-023 · RFC-024 严格视野与已发言席位纠偏

**状态**: Accepted（2026-12-17，按既有更高权威规则直接对齐，无需新增产品决定）
**提出日期**: 2026-12-17
**依据**: `reviews/REVIEW-RFC-024.md` Round 1 B1 / B2；`RFCS.md` §8.95 C-253；`PRD.md` FR-9 / FR-43 / D17 / D52；`FEATURES.md` F12 AC2 / F59；`RULES.md` RUL-19
**分类**: Technical Change（合规纠偏）/ Bug fix；Small；Must have

## 1. 总结与建议

RFC-024 首次评审的两条阻塞都来自实现 / RFC 与既有更高权威规则不一致，不是新的产品需求：

1. **B1（AC-10）**：席位格先判 `!seat.alive` 为「已出局」，导致已经发完遗言的死者永远到不了「已发言」；
2. **B2（AC-12 / C-253）**：公开事件 `LAST_WORDS_STARTED` 携带 `hunterShotPending`，把尚未公开的猎人身份泄露给所有观察者，违反严格视野。

两条都应立即修正。它们不改 PRD、FEATURES、RULES 的规范文本——这些文件已经给出正确且更高的权威；也不需要新的用户决定。建议按本 CR 修订 RFC-024、实现、测试计划与 RFC 状态，不新开 RFC。

## 2. 逐项评估

| # | 分类 / 大小 / 优先级 | 影响与问题 | 方案 |
|---|---|---|---|
| B1 | Feature Modification（界面状态纠偏）/ Small / Must | 已发完遗言的死者被「已出局」覆盖，不能显示已发言；是 AC-10 的可见状态缺陷，不改规则或状态机 | `SeatGrid` 的状态优先级改为「当前发言 / 发表遗言 → 已发言 → 已出局 → 未发言」；补两名死者依序发言后的客户端回归锁：第一位说完显示「已发言」、第二位仍显示「发表遗言」，全部说完后两者都显示「已发言」 |
| B2 | Technical Change（共享事件契约纠偏）/ Small / Must | 公开 payload 的 `hunterShotPending` 可在猎人开枪前暴露死者身份，违反 FR-9、F12 AC2、RUL-19；`lastWords` 投影虽未顶层透出该字段，`publicEvents` 仍原样携带 | 从 `LAST_WORDS_STARTED` payload、Zod schema、`LastWordsContext` 删除 `hunterShotPending`；遗言结束时由引擎只用服务端已有状态（`lastWords.seats`、当夜刀 / 毒输入、角色）重推枪杀去向。公开事件与所有观察者投影都不再出现该标记，同时保留「遗言后进入开枪」的行为 |

### 2.1 B2 的方案比较

| 方案 | 判断 |
|---|---|
| 保留公开字段，只在 `project()` 或提示词里过滤 | **拒绝**：公开事件本身仍携带隐藏身份；任何直接读事件流的消费方都会再次泄露 |
| 新增一个 `visibleTo: 'server'` 的事件承载该 boolean | **可行但多余**：会为可由已有服务端状态重新推导的判定扩展事件全集 / schema；派生值不需要第二份存储 |
| 从公开事件与 `lastWords` 状态中删除，遗言结束时在引擎内重算 | **采用**：`night` 的刀 / 毒输入与座位角色本来就在服务端状态中，`resolveNight` 已能表达解药抵消与毒药优先；不新增事件类型、不新增状态副本，也不进入任何投影 |

消费方核查：`lastWordsContextOf` 只构造公开白名单 `seats / spoken / current / selfSpoken / mode`；`afterLastWordsDrafts` 是唯一需要「是否开枪」的引擎消费方，改为内部重算；复盘时间线、提示词渲染、事件面板、客户端 `lastWordsViewOf` 回退都只读取 `seats / mode / text` 等公开字段，删除该字段不影响它们。

## 3. 冲突检查与影响面

- **PRD.md**：FR-9 明确未公开结果不得进入视角，D17 要求 AI 严格视野，D52 / FR-43 的遗言规则不改变严格视野。本 CR 只是让 RFC 与实现服从这些既有规则，不推翻任何 D 项，不新增 D 项或 FR。
- **FEATURES.md**：F12 AC2「输出不含无权知道的身份字段」、F59 的遗言规则不变；无需改功能清单。
- **RULES.md**：RUL-19 已写「遗言是公开信息，不改变严格视野（FR-9）」。不违反任何规则，也不新增 RUL；无需改规则正文。
- **RFCs/RFC-024-last-words.md**：是本次冲突的唯一规范性来源，需同步 §2.1 / §3.2 / §3.3 / §4.1 / §6 / §7 的 AC-3、AC-10、AC-12 / §10 Implementation Notes。
- **RFCS.md**：RFC-024 Status 从 `Changes requested` 改回 `Implemented`（待 Round 2 复核）；C-253 登记修复（不提前标 Closed）；新增 §8.96 与变更历史，不动 `reviews/` 的评审结论。
- **TEST-STRATEGY.md**：AC-10 补已发言席位文案回归；AC-12 补公开事件 / 全部观察者投影无猎人标记的回归，并记录本轮补锁。
- **changes/CHANGE-REQUEST-018.md**：历史实现细节中的 `hunterShotPending` 字段说明由本 CR 取代；追加交叉引用，不改原始用户确认的遗言规则。
- **共享契约 / 引擎 / 客户端**：`src/shared/events.ts`、`schemas.ts`、`domain.ts`、`engine/apply.ts`、`engine/phases/last-words.ts`、`engine/phases/day.ts`、`engine/phases/lynch.ts`、`client/components/SeatGrid.tsx`；对应测试与夹具同步。

## 4. 验证策略

- **B1**：`tests/client/last-words.test.tsx` 两名首夜死者依序发言后的座位文案断言；修复前「已发言」查不到（实测失败），修复后通过。
- **B2**：`tests/engine/last-words.test.ts` 对首夜狼刀 hunter 与放逐 hunter 的 `LAST_WORDS_STARTED` payload 做严格对象断言；`tests/server/last-words.test.ts` 沿真实首夜路径对 9 个观察者的 `publicEvents`、`lastWords` 与 `JSON.stringify(ctx)` 断言不含 `hunterShotPending`；两者同时断言遗言后仍进入 `NIGHT_HUNTER_SHOOT` / `DAY_HUNTER_SHOOT`，并保留毒死 / 同目标毒优先不开枪的原有回归。
- **门禁**：`pnpm typecheck`；受影响 unit + client 测试；全量 `--project unit --project client`。本轮按 lead 指令不改 e2e。

## 5. 决策记录

2026-12-17：按权威顺序（PRD > FEATURES > RULES > RFC）采用严格视野，按既有 FR-9 / F12 AC2 / RUL-19 直接修复；这是对已确认规则的合规纠偏，不新增、不推翻任何产品决策。RFC-024 修复后 Status 置 `Implemented`，等待后续独立复核；评审结论与 `reviews/REVIEW-RFC-024.md` 原文不改。
