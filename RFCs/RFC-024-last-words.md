# RFC-024 · 首夜与放逐遗言

**Features**: F59
**Depends on**: RFC-004, RFC-022
**Rules**: RUL-19（遗言归属与顺序）、RUL-1（先判胜负、后死亡触发技能）、RUL-18（警长死亡后的警徽处理）
**Complexity**: Medium

---

## 1. 摘要

补齐真实 9 人局的「遗言」：**首夜出局者**与**白天被放逐者**在死讯公布之后、后续流程之前按座位升序发言；第二夜及以后的夜间死亡、猎人枪杀、非首夜毒杀不再额外发言。首夜猎人先遗言再开枪；白天被放逐的猎人同样先遗言再开枪。每人 120 秒（`HOWL_LAST_WORDS_MS` 可配），玩家与 AI 都能发言或跳过。终局跳过遗言。

本 RFC 只增加一个**显式相位** `DAY_LAST_WORDS`，不改变竞选（首夜死讯公布前）与正常白天发言的既有顺序。

## 2. 流程

### 2.1 首夜

```
NIGHT_RESOLVE（只算死亡，不落地）
  → 警长竞选 → DAY_ANNOUNCE
  → DAY_STARTED（公布死讯，按座位升序）
  → PLAYER_DIED*（server 可见）
  → 判胜负（终局则 GAME_ENDED，跳过遗言）
  → DAY_LAST_WORDS（mode = first-night，死者按座位升序）
  → 遗言 / 跳过逐人推进
  → self-expose：hunterShotPending ? NIGHT_HUNTER_SHOOT : NIGHT_WOLF_CHAT
  → hunterShotPending：NIGHT_HUNTER_SHOOT
  → 警长已死：DAY_BADGE_TRANSFER（badgeTransferFrom = DAY_LAST_WORDS）
  → 有存活警长：DAY_SHERIFF_ORDER
  → 否则：DAY_SPEECH
```

首夜所有死亡都给遗言，包括被毒者；被毒死的猎人也先遗言，但**不开枪**（`hunterShotPending = false`）。

### 2.2 白天放逐

```
DAY_VOTE / DAY_VOTE_RUNOFF → VOTE_REVEALED → DAY_LYNCH
  → PLAYER_DIED(lynch) → 判胜负（终局则 GAME_ENDED，跳过遗言）
  → DAY_LAST_WORDS（mode = exile，seats = [lynched]）
  → 遗言 / 跳过
  → lynched 是 hunter：DAY_HUNTER_SHOOT
  → 警长被放逐（且不是 hunter）：DAY_BADGE_TRANSFER（映射为 DAY_LYNCH 语义：移交/撕徽后入夜）
  → 否则：NIGHT_WOLF_CHAT
```

若被放逐者同时是猎人与警长：先遗言 → `DAY_HUNTER_SHOOT` → 开枪后警长已死 → `DAY_BADGE_TRANSFER` → 入夜。

### 2.3 不给遗言的场景

- 第二夜及以后的夜间死亡（刀 / 毒）；
- 被猎人枪杀的席位（无论夜里还是白天）；
- 非首夜被毒杀；
- 已判出胜负的终局。

## 3. 共享契约

### 3.1 Phase

`PHASES` 增加 `DAY_LAST_WORDS`（位于 `DAY_ANNOUNCE` 之后、`DAY_BADGE_TRANSFER` 之前）。允许的 action 只有：

```ts
DAY_LAST_WORDS: ['SPEECH', 'SPEECH_SKIP']
```

不新增 action 类型：玩家与 AI 复用现有 `SPEECH` / `SPEECH_SKIP` 契约。

### 3.2 事件

| 事件 | payload | 可见性 | 折叠 |
|---|---|---|---|
| `LAST_WORDS_STARTED` | `{ day, seats, mode, hunterShotPending }` | `public` | 建立 `lastWords` |
| `LAST_WORDS` | `{ seat, text }` | `public` | `spoken` 追加该席位 |
| `LAST_WORDS_SKIPPED` | `{ seat }` | `public` | `spoken` 追加该席位 |

`mode` 为 `'first-night' | 'exile'`。`seats` 已按座位升序写入；折叠时再排序一次，保证重放安全。

### 3.3 状态

```ts
lastWords?: {
  seats: SeatId[];
  spoken: SeatId[];
  mode: 'first-night' | 'exile';
  hunterShotPending: boolean;
};
```

`lastWords` 是**派生字段**：只能由 `applyEvent` 折叠上述事件写入（`C-18` / `ARCH-3`）。离开遗言后保留到入夜或终局，供 `badgeTransferFrom = DAY_LAST_WORDS` 的移交处理器判断首夜 / 放逐语义；进入新一夜时清空。

### 3.4 阶段时长

- 默认每人 120 秒，`PhaseTimers.lastWordsMs`；
- 环境变量 `HOWL_LAST_WORDS_MS` 覆盖，非法值明确抛错（与 `HOWL_DAY_VOTE_MS` 同一套 `readMs`）；
- 每说完 / 跳过一人，下一位的倒计时重新从 120 秒起算（与白天发言一致）。

## 4. 引擎行为

### 4.1 启动遗言

`dayAnnounceEntry` 在首夜死亡落地并判完胜负后，若死亡名单非空，产出：

1. `LAST_WORDS_STARTED`；
2. `PHASE_CHANGED(DAY_ANNOUNCE → DAY_LAST_WORDS)`。

`lynchEntry` 在放逐死亡落地并判完胜负后，若未终局，产出：

1. `LAST_WORDS_STARTED`（`mode: 'exile'`，`seats: [lynched]`，`hunterShotPending: role === 'hunter'`）；
2. `PHASE_CHANGED(DAY_LYNCH → DAY_LAST_WORDS)`。

### 4.2 发言推进

- 只允许当前遗言顺序中的席位提交 `SPEECH` / `SPEECH_SKIP`；别人的提交走 `NOT_YOUR_TURN`；
- 死人也能提交（这是本阶段与普通白天发言的核心差异），`isAlive` 不参与校验；
- 最后一位说完后，按 §2 的去向产出 `PHASE_CHANGED`（必要时同时设置 `badgeTransferFrom`）。

### 4.3 警徽移交映射

`badgeTransferFrom` 统一写 `'DAY_LAST_WORDS'`，处理器按 `lastWords.mode` 映射：

- `first-night`：与 `DAY_ANNOUNCE` 相同——撕徽 → `DAY_SPEECH`，移交 → `DAY_SHERIFF_ORDER`；
- `exile`：与 `DAY_LYNCH` 相同——移交/撕徽后直接入夜。

### 4.4 胜负与终局

判胜负发生在 `LAST_WORDS_STARTED` 之前。已终局时 `GAME_ENDED` 直接进入 `FINISHED`，不产生任何遗言事件。

## 5. 服务端与 AI

- `pendingForPhase('DAY_LAST_WORDS') = 'last-words'`；
- `isSpeechPhase` / `isPlayerPhase` 包含该相位；`seatToSpeak` 返回当前遗言席位（即使已出局）；
- AI 走现有的 `decide` / `toAction` / `runTurn`：`speak` → `SPEECH`，`skip` → `SPEECH_SKIP`；
- 投影新增 `lastWords: { seats, spoken, current, selfSpoken, mode }`，只读公开事件；
- 提示词明确写出「现在是遗言阶段」「你已出局」「只能发言或跳过」；
- 真相视图：遗言尚未发言的死者不能提前打开真相（沿用「有待决定时锁真相」的既有规则）。

## 6. 前端

- `DAY_LAST_WORDS` 显示「遗言」输入框，无论观察者是否存活，只要轮到自己；
- 状态条显示阶段「遗言」，席位网格标记当前遗言者与已发言者；
- 事件面板与复盘时间线显示 `LAST_WORDS_STARTED` / `LAST_WORDS` / `LAST_WORDS_SKIPPED`；
- 发言流给遗言加「遗言」标签，与普通发言、竞选发言区分。

## 7. 验收标准

1. **AC-1** 首夜所有死者（刀 / 毒）在 `DAY_STARTED` + `PLAYER_DIED*` + 判胜负之后进入 `DAY_LAST_WORDS`，`seats` 按座位升序，`mode = 'first-night'`。
2. **AC-2** 首夜被狼刀死的猎人在遗言结束后进入 `NIGHT_HUNTER_SHOOT`；被毒死的猎人不进入开枪，仍按警长 / 白天流程继续。
3. **AC-3** 首夜遗言结束后按以下优先级转移：竞选期自曝 → 开枪或入夜；`hunterShotPending` → 开枪；警长已死 → `DAY_BADGE_TRANSFER`（`badgeTransferFrom = DAY_LAST_WORDS`）；有存活警长 → `DAY_SHERIFF_ORDER`；否则 `DAY_SPEECH`。
4. **AC-4** 白天放逐先产 `PLAYER_DIED(lynch)` 并判胜负，未终局才进入 `DAY_LAST_WORDS`（`mode = 'exile'`，`seats = [lynched]`）。
5. **AC-5** 放逐遗言结束后：猎人在先 → `DAY_HUNTER_SHOOT`；警长被放逐 → `DAY_BADGE_TRANSFER`（按放逐语义在移交/撕徽后入夜）；否则入夜。
6. **AC-6** 第二夜及以后的夜间死亡、被猎人枪杀、非首夜毒杀都不产生遗言事件。
7. **AC-7** 遗言默认每人 120 秒，`HOWL_LAST_WORDS_MS` 可覆盖；每换一位发言人倒计时重置；非法值明确报错。
8. **AC-8** 玩家与 AI 都能发言或跳过；两种动作都推进顺序并写入公开事件；AI 的发言走现有 `SPEECH` 契约。
9. **AC-9** `LAST_WORDS_*` 事件可完整重放；`replay(events) === state`；`lastWords` 不含不可序列化值。
10. **AC-10** 界面在轮到死者遗言时显示「遗言」输入（死者本人也可输入 / 跳过）；状态条、席位、事件面板、复盘时间线均能显示遗言。
11. **AC-11** 首夜终局（判胜负在遗言之前）与放逐终局都跳过遗言。
12. **AC-12** 遗言是公开信息；未轮到发言的出局者不能提前查看真相视图，AI 上下文只含公开事件与自身私有知识。

## 8. 测试计划

见 `TEST-STRATEGY.md` 的 `## RFC-024: 首夜与放逐遗言`。实现后回填每条 AC 的实际测试文件。

## 9. Implementation Notes

**Status**: Implemented（等待 `/review-rfc`）

### 9.1 实现概要

- 新增相位 `DAY_LAST_WORDS`（`PHASES` 从 26 个变为 27 个），转移表只接受 `SPEECH` / `SPEECH_SKIP`；
- 新增公开事件 `LAST_WORDS_STARTED` / `LAST_WORDS` / `LAST_WORDS_SKIPPED` 与 Zod schema；
- `GameState.lastWords` 由上述事件折叠而来（`apply.ts` 是唯一写入口），可完整 replay；
- `dayAnnounceEntry`：首夜死亡落地并判胜负后，只有未终局才启动 `first-night` 遗言；
- `lynchEntry`：放逐死亡落地并判胜负后，只有未终局才启动 `exile` 遗言；
- `afterLastWordsDrafts` 统一处理两套去向，警徽来源写 `badgeTransferFrom = DAY_LAST_WORDS`，由 `lastWords.mode` 映射首夜 / 放逐语义；
- 复用现有 `SPEECH` / `SPEECH_SKIP`，服务端编排、AI `toAction`、脚本替身、selfplay 与前端输入都走同一条链路；
- 新增 `HOWL_LAST_WORDS_MS`（默认 120000），`phaseTimer` 按每位遗言者重置；
- 投影新增 `lastWords` 公开视图；AI 提示词显示遗言阶段；客户端状态条、席位、事件面板、发言流、复盘时间线均显示遗言。

### 9.2 改动文件

```text
src/shared/domain.ts
src/shared/events.ts
src/shared/schemas.ts
src/shared/project.ts
src/shared/phase-labels.ts
src/engine/apply.ts
src/engine/transitions.ts
src/engine/phases/day.ts
src/engine/phases/lynch.ts
src/engine/phases/last-words.ts
src/engine/phases/sheriff.ts
src/server/config/phase-timers.ts
src/server/project/index.ts
src/server/project/targets.ts
src/server/project/timer.ts
src/server/orchestrator.ts
src/server/ai/agent.ts
src/server/selfplay/scripted-player.ts
src/server/llm/to-action.ts
src/server/llm/prompts/base.ts
src/server/llm/prompts/rules.ts
src/server/routes/games.ts
src/server/view/truth.ts
src/server/replay/snapshot.ts
src/client/App.tsx
src/client/game-state.ts
src/client/components/EventPanel.tsx
src/client/components/IdCard.tsx
src/client/components/SeatGrid.tsx
src/client/components/StatusBar.tsx
.env.example
playwright.config.ts
tests/engine/last-words.test.ts
tests/server/last-words.test.ts
tests/client/last-words.test.tsx
tests/server/phase-timer.test.ts
tests/e2e/helpers.ts
tests/e2e/game.spec.ts
tests/engine/sheriff.test.ts
tests/engine/vote.test.ts
tests/engine/lynch.test.ts
tests/engine/wolf-chat.test.ts
tests/engine/full-game.test.ts
tests/engine/transitions.test.ts
tests/server/death-matrix.test.ts
tests/server/finished-game.test.ts
tests/server/sheriff-integration.test.ts
tests/server/truth.test.ts
tests/server/project/night-visibility.test.ts
tests/server/project/knowledge.test.ts
tests/helpers/sheriff.ts
tests/fixtures/sheriff.ts
tests/shared/events.test.ts
tests/shared/schemas.test.ts
tests/shared/domain.test.ts
PRD.md
FEATURES.md
RULES.md
RFCS.md
TEST-STRATEGY.md
changes/CHANGE-REQUEST-018.md
RFCs/RFC-024-last-words.md
```

### 9.3 验证

- `pnpm typecheck`：exit 0
- `pnpm lint`：exit 0
- `pnpm format:check`：exit 0
- `pnpm build`：exit 0
- `pnpm test`：102 files / 1002 tests + meta 7 files / 35 tests 全绿
- `pnpm test:e2e`：16 passed（chromium + firefox；含 seed=2 首夜猎人「遗言 → 开枪」真实路径）

### 9.4 与计划的偏离

- **`lastWords` 保留到入夜而非遗言阶段结束**：`badgeTransferFrom = DAY_LAST_WORDS` 的移交处理器需要读取 `mode` 区分首夜 / 放逐；进入 `NIGHT_WOLF_CHAT` 与 `FINISHED` 时清空。该字段仍是由事件折叠的派生数据，不是第二权威。
- **真相锁扩展到遗言阶段**：除 hunter 开枪阶段外，尚未发言的遗言者也不能提前查看真相，否则可以按身份决定遗言内容。这是对既有「有待决定时锁真相」规则的沿用，不改变用户确认的遗言规则。
- **`SeatGrid` 的「已出局」与「发表遗言」区分**：死者被轮到遗言时显示状态文字「发表遗言」，其余死者仍显示「已出局」。
- 没有新增 action 类型或依赖；所有旧测试驱动在遇到 `DAY_LAST_WORDS` 时自动跳过遗言，专门的 `last-words` 测试不跳过。
