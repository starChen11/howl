# RFC-001 · 工程骨架与共享契约

**Features**: F43
**Depends on**: none
**Rules**: OPS-1, OPS-2, OPS-4, OPS-5, STYLE-1, STYLE-2, STYLE-3, STYLE-5, ARCH-2, API-1, UI-2, DOC-2
**Complexity**: Low
**Status**: Reviewed
> 关联需求：NFR-2、NFR-11

---

## 1. 摘要

建立可运行的工程骨架，并**把全部跨层类型收进 `src/shared/`**。

本 RFC 不实现任何游戏逻辑，但它是唯一有权定义「对局长什么样」的地方。后续 15 个 RFC 都从这里 import 类型；如果这些类型散落在各处，它们之间的接口就会各说各话——这正是冷读发现的最大问题。

## 2. 技术方案

### 2.1 包结构

单包，四个源码目录 + 一个测试目录：

```
src/
  shared/    纯类型、常量、Zod schema、术语表   ← 类型唯一归属
  engine/    规则引擎（只依赖 shared）
  server/    Fastify、LLM 客户端、会话（依赖 engine + shared）
  client/    React（依赖 shared）
tests/       跨模块测试与 Playwright 用例
```

依赖方向单向：`client → shared`、`server → engine → shared`。`client` 与 `server` 互不引用，`shared` 不引用任何层（ARCH-2）。

### 2.2 编译与模块

- 模块格式 **ESM**（`"type": "module"`），`moduleResolution: "bundler"`，`target: ES2022`。
- 路径别名 `@shared/*`、`@engine/*`、`@server/*`、`@client/*`，映射到 `src/*`；tsconfig 与 Vite 各配一份，必须一致。
- 三份 tsconfig 的边界（**只用于类型检查，不产出 JS**）：根 `tsconfig.json` 覆盖 `src/**` 与 `tests/**`（供 `pnpm typecheck`）；`tsconfig.server.json` 只含 `src/server`、`src/engine`、`src/shared`；`tsconfig.client.json` 只含 `src/client`、`src/shared`。三份都用 `extends` 继承根的编译选项，子配置只覆盖 `include` / `lib` / `types`，且**不覆盖** `moduleResolution` / `target` 与五个严格开关。
- **产物的生产方式**：服务端由 `vite.server.config.ts` 打包成单文件 `dist/server/index.js`，前端由 `vite.config.ts` 产出 `dist/client`。三份 tsconfig 里**没有** `rootDir` / `outDir` 字段——`tsc` 不重写 `paths`，用 `tsc` 直出会让产物里留着 `@shared/*` 说明符、`node dist/server/index.js` 直接 `ERR_MODULE_NOT_FOUND`（C-9）。
- 根配置开启：`strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride`、`verbatimModuleSyntax`。

### 2.3 共享契约（本 RFC 的核心交付物）

所有跨层类型定义在 `src/shared/`。该目录**以类型与 `as const` 常量为主**，只有 `visibility.ts`（可见性判定）与 `schemas.ts`（Zod 校验）两处运行时逻辑，均为 `ARCH-2` 的例外，见 `RFCS.md` C-13。

**现行规模（Round 5 同步，2026-12-17）**：`Phase` **27** 个取值、`Action` **18** 个 `type`（19 个联合分支，`WITCH_ACT` 分两支）、`GameEventMap` **39** 个事件 type。三者的运行时清单分别是 `PHASES`、`ACTION_TYPES`、`GAME_EVENT_TYPES`，测试要求它们与类型联合双向等值。共享契约由 RFC-017（狼队投票）、RFC-018（夜聊准备）、RFC-019（确认票）、RFC-020（PK 发言）、RFC-022（警长与警徽）、RFC-024（遗言）扩展而来；逐项登记见 §8.9。

#### `src/shared/domain.ts`

```ts
export type SeatId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type Role = 'wolf' | 'seer' | 'witch' | 'hunter' | 'villager';
export type Faction = 'wolf' | 'good';
export type WinMode = 'slaughter-side' | 'slaughter-all';
export const FACTION_OF: Record<Role, Faction> = {
  wolf: 'wolf', seer: 'good', witch: 'good', hunter: 'good', villager: 'good',
} as const;

export const PHASES = [
  'LOBBY',
  'NIGHT_WOLF_CHAT', 'NIGHT_WOLVES', 'NIGHT_WOLF_RUNOFF', 'NIGHT_SEER',
  'NIGHT_WITCH', 'NIGHT_RESOLVE', 'NIGHT_HUNTER_SHOOT',
  'DAY_SHERIFF_SIGNUP', 'DAY_SHERIFF_SPEECH', 'DAY_SHERIFF_WITHDRAW', 'DAY_SHERIFF_VOTE',
  'DAY_SHERIFF_PK', 'DAY_SHERIFF_RUNOFF', 'DAY_SHERIFF_RESULT',
  'DAY_ANNOUNCE', 'DAY_LAST_WORDS', 'DAY_BADGE_TRANSFER', 'DAY_SHERIFF_ORDER',
  'DAY_SPEECH', 'DAY_SHERIFF_FINAL_SPEECH', 'DAY_VOTE', 'DAY_PK_SPEECH',
  'DAY_VOTE_RUNOFF', 'DAY_LYNCH', 'DAY_HUNTER_SHOOT', 'FINISHED',
] as const;
export type Phase = (typeof PHASES)[number];

export interface Seat {
  seat: SeatId;
  role: Role;
  alive: boolean;
  personaId?: string;   // 仅 AI 席位
  isPlayer: boolean;    // 引擎内不得据此改变规则行为；投影必须剥离（AI-8 / F17）
  diedSeq?: number;     // 出局事件的 seq；可见性判定需要（RFC-005）
}

/** 不透明：外部不得解释其内部结构 */
export interface RngState { readonly __rng: number }

export interface GameState {
  gameId: string;
  seed: number;
  mode: WinMode;
  rng: RngState;
  phase: Phase;
  day: number;            // 从 1 开始
  seats: Seat[];          // 恒 9 项，按 seat 升序
  seq: number;            // 已产生事件的最大 seq
  // 注：无 stalemateDays。RUL-10 已移除平局兜底（见 RULES.md §6）
}
```

`Phase` 现行 27 个取值以上面的 `PHASES` 为准：RFC-017 加 `NIGHT_WOLF_RUNOFF`；RFC-020 加 `DAY_PK_SPEECH`；RFC-022 加 9 个 `DAY_SHERIFF_*`（`SIGNUP` / `SPEECH` / `WITHDRAW` / `VOTE` / `PK` / `RUNOFF` / `RESULT` / `ORDER` / `FINAL_SPEECH`）与 `DAY_BADGE_TRANSFER`；RFC-024 加 `DAY_LAST_WORDS`。

**派生字段（C-18 的裁决）**：`GameState` 可以包含由事件折叠出的**派生字段**——发言 cursor、票箱、药水位、夜聊提交集合等。它们必须同时满足两条：

1. **只由 `applyEvent` 写入**，且写入逻辑能从事件 payload 完整重算，不得依赖调用时的外部信息；
2. 它们是事件的**物化视图**，不是第二权威；与事件流冲突时以事件流为准（`DATA-3`）。

因此「不在 `state` 里另存」的准确含义是**不在 `state` 里另存不可重建的副本**。`ARCH-3` 禁止的仍然是 `Map` / `Set` / `Date` / 类实例，不是普通数组。当前 `GameState` 的派生字段（`night`、`potionsUsed`、`speech`、`votes`、`runoff`、`wolfChat`、`wolfVotes`、`wolfReady`、`sheriff*`、`lastWords` 等）的完整形状见 `src/shared/domain.ts`。

**本 RFC 不预设这些字段的形状**：谁是相关事件的拥有者，谁就在加事件的同时加字段与 `applyEvent` 分支（药水位 → RFC-003，cursor 与票箱 → RFC-004，夜聊提交集合 → RFC-005）。RFC-001 只定规则，因为形状取决于那些 RFC 的结算逻辑。

为什么不让 `step` 直接读事件流（`step(state, events, action)`）：那会与 `RULES ARCH-4` 的 `reduce(state, action) => state` 字面签名冲突，要把 `step` 从 `O(1)` 变成 `O(N)`，并把「纯函数 = 状态 + 动作」的验收标准退化成「纯函数 = 整条历史」。裁决过程与备选方案见 `changes/CHANGE-REQUEST-004.md`。

#### `src/shared/actions.ts`

`Action` 是判别联合，`type` 为判别键。**每个 action 必带 `ts`**（引擎不读时钟，ARCH-4）。现行 18 个 `type` 取值（19 个联合分支）如下，`ACTION_TYPES` 在运行时逐项列出它们，并由测试与 `Action['type']` 双向等值。

```ts
export type Action =
  | { type: 'START'; ts: number; seed: number; mode: WinMode; playerSeat: SeatId }
  | { type: 'WOLF_CHAT'; ts: number; seat: SeatId; text: string }
  | { type: 'WOLF_READY'; ts: number; seat: SeatId }
  | { type: 'WOLF_KILL'; ts: number; seat: SeatId; target: SeatId }
  | { type: 'WOLF_VOTE'; ts: number; seat: SeatId; target: SeatId | 'abstain'; confirmed?: boolean }
  | { type: 'WOLF_VOTE_CONFIRM'; ts: number; seat: SeatId }
  | { type: 'SEER_CHECK'; ts: number; seat: SeatId; target: SeatId }
  | { type: 'WITCH_ACT'; ts: number; seat: SeatId; potion: 'heal' | 'poison'; target: SeatId }
  | { type: 'WITCH_ACT'; ts: number; seat: SeatId; potion: 'none' }
  | { type: 'HUNTER_SHOOT'; ts: number; seat: SeatId; target?: SeatId }
  | { type: 'SPEECH'; ts: number; seat: SeatId; text: string }
  | { type: 'SPEECH_SKIP'; ts: number; seat: SeatId }
  | { type: 'VOTE'; ts: number; seat: SeatId; target: SeatId | 'abstain' }
  | { type: 'SELF_EXPOSE'; ts: number; seat: SeatId }
  | { type: 'SHERIFF_SIGNUP'; ts: number; seat: SeatId; run: boolean }
  | { type: 'SHERIFF_WITHDRAW'; ts: number; seat: SeatId; withdraw: boolean }
  | { type: 'SHERIFF_VOTE'; ts: number; seat: SeatId; target: SeatId | 'abstain' }
  | { type: 'BADGE_TRANSFER'; ts: number; seat: SeatId; target: SeatId | 'tear' }
  | {
      type: 'SHERIFF_ORDER';
      ts: number;
      seat: SeatId;
      startSeat: SeatId;
      direction: SpeechDirection;
    };
```

约束：`WITCH_ACT` 的 `potion: 'none'` 与「没有 `target`」配套、`'heal'` / `'poison'` 必须带 `target`。**一条 `target?: SeatId` 表达不出这条约束**，所以类型拆成上面两条分支（C-16）；Zod 侧用 `.refine` 表达同一条语义，两侧都要拒绝。`HUNTER_SHOOT` 省略 `target` 表示放弃开枪；`VOTE.target: 'abstain'` 表示弃权。

新增动作的来源：`WOLF_READY` 来自 RFC-018；`WOLF_VOTE`（`confirmed?: boolean`，省略按 `true`）与 `WOLF_VOTE_CONFIRM` 来自 RFC-017 / RFC-019（RFC-017 的 `WOLF_KILL` 保留兼容但不再是产品流程）；`SHERIFF_SIGNUP` / `SHERIFF_WITHDRAW` / `SHERIFF_VOTE` / `BADGE_TRANSFER`（`target: 'tear'` = 撕徽）/ `SHERIFF_ORDER`（`startSeat` + `direction`）来自 RFC-022。

#### `src/shared/events.ts`

```ts
export type Visibility =
  | 'public' | 'wolves' | 'seer' | 'witch' | 'hunter'
  | 'server'                 // 服务端专用：任何席位都不可见（如全员身份）
  | `self:${SeatId}`;

export interface EventEnvelope<T extends GameEventType = GameEventType, P = unknown> {
  gameId: string;
  seq: number;          // 单局内从 1 严格递增
  ts: number;
  type: T;
  visibleTo: Visibility;   // 必填，公开事件写 'public'
  rngAfter?: RngState;     // 产生该事件时若消耗了随机数，必须记录抽取后的生成器状态
  payload: P;
}
```

`seq` 的作用域是**单局**（不是会话），SSE 的 `id` 因此也按局唯一（API-2）。

`EventEnvelope` 的默认 `type` 是 `GameEventType` 而不是 `string`：**凭空写一个不存在的事件类型必须编译失败**（C-15）。「只能确定是一条事件」的位置用它；**真正构造事件**的地方用 `GameEvent`，它把 `type` 与 `payload` 静态绑定到 `GameEventMap`：

```ts
export type GameEvent = {
  [K in GameEventType]: EventEnvelope<K, GameEventMap[K]>;
}[GameEventType];

/** 运行时可枚举的 type 集合（Zod 校验需要），由测试断言与 keyof GameEventMap 完全相等 */
export const GAME_EVENT_TYPES = [...] as const satisfies readonly GameEventType[];
```

事件 `type` 必须是下面这个联合的成员（DATA-2），payload 形状由 `GameEventMap` 约束。本 RFC 定义**全集与扩展规则**：

- 后续 RFC 可以**新增** `GameEventMap` 成员（同时补 `GAME_EVENT_TYPES` 与 `src/shared/schemas.ts` 的 payload schema）。
- 既有成员的 payload **不得静默改写**。确需扩宽时，必须由拥有该事件的 RFC 明确裁定、在本节与 §8.9 登记，并同步 `src/shared/events.ts` 与 `src/shared/schemas.ts`。现行已登记的既有 payload 扩展共 **4** 处：
  1. `PLAYER_DIED.cause`：联合追加 `'self-expose'`（RUL-4 修订：自曝立即出局）；
  2. `VOTE_REVEALED`：追加可选 `countedVotes?`（每位投票者的折算半票）与 `sheriffSeat?`（投票时的警长快照）（RFC-022）；
  3. `AI_THOUGHT`：追加 `seat`（RFC-014 D-2）与可选 `phase?` / `decisionAction?` / `target?`（RFC-014 §9.x）、`detail?`（RFC-022）；`seat` 是必填，因为复盘不能从 `visibleTo` 反解席位；
  4. `DEGRADED`：追加可选 `reason?` / `phase?` / `fallbackText?`（RFC-026）。
- 除这 4 处已登记扩展外，不得改写既有成员的 payload。4 处扩展里新增的字段只有 `AI_THOUGHT.seat` 是必填，其余均为可选；可选字段缺省时仍按旧语义处理（如 `VOTE_REVEALED` 缺 `countedVotes` 时回退原始票等权计票）。

现行 `GameEventMap`（**39** 个成员，与 `src/shared/events.ts` 当前定义等价；下面把 `GameStartedPayload` / `DayStartedPayload` / `VoteRevealedPayload` / `Sheriff*Payload` / `LastWords*Payload` 等具名别名展开为字段字面量）：

```ts
export interface GameEventMap {
  GAME_STARTED: {
    seed: number;
    mode: WinMode;
    playerSeat: SeatId;
    roles: Role[];
    personas: (string | null)[];
  };
  REJECTED: { actionType: Action['type']; code: string; message: string }; // RFC-002（CR-003 C1）
  WOLF_KILL_CHOSEN: { target: SeatId }; // RFC-003
  WOLF_VOTE_CAST: { seat: SeatId; target: SeatId | 'abstain'; confirmed: boolean }; // RFC-017 / RFC-019
  WOLF_VOTE_CONFIRMED: { seat: SeatId }; // RFC-019
  WOLF_VOTE_REVEALED: {
    votes: { seat: SeatId; target: SeatId | 'abstain'; confirmed?: boolean }[];
    tied?: SeatId[];
  };
  SEER_CHECKED: { target: SeatId; result: 'wolf' | 'not-wolf' };
  WITCH_POTION_USED: { potion: 'heal' | 'poison'; target: SeatId };
  PLAYER_DIED: { seat: SeatId; cause: 'wolf' | 'poison' | 'lynch' | 'shoot' | 'self-expose' };
  HUNTER_SHOOT: { seat: SeatId; target: SeatId | null };
  DAY_STARTED: { day: number; diedLastNight: SeatId[]; speechStartSeat: SeatId }; // RFC-004
  NIGHT_STARTED: { day?: number };
  SPEECH: { seat: SeatId; text: string };
  SPEECH_SKIPPED: { seat: SeatId };
  VOTE_CAST: { seat: SeatId; target: SeatId | 'abstain' };
  VOTE_REVEALED: {
    votes: { seat: SeatId; target: SeatId | 'abstain' }[];
    countedVotes?: { seat: SeatId; target: SeatId | 'abstain'; halfVotes: number }[];
    sheriffSeat?: SeatId | null;
  };
  WOLF_READY_MARKED: { seat: SeatId }; // RFC-018
  WOLF_CHAT_POSTED: { seat: SeatId; text: string; round: 'night-chat' };
  SELF_EXPOSE: { seat: SeatId };

  /* RFC-022 · 警长竞选与警徽（13 个） */
  SHERIFF_ELECTION_STARTED: { day: number };
  SHERIFF_SIGNUP: { seat: SeatId; run: boolean };
  SHERIFF_CANDIDATES: { candidates: SeatId[] };
  SHERIFF_SPEECH: { seat: SeatId; text: string };
  SHERIFF_SPEECH_SKIPPED: { seat: SeatId };
  SHERIFF_WITHDRAWN: { seat: SeatId; withdraw: boolean };
  SHERIFF_VOTE_CAST: { seat: SeatId; target: SeatId | 'abstain' };
  SHERIFF_VOTE_REVEALED: {
    votes: { seat: SeatId; target: SeatId | 'abstain' }[];
    round: 'initial' | 'runoff';
    tied?: SeatId[];
  };
  SHERIFF_ELECTED: { seat: SeatId };
  SHERIFF_ELECTION_FAILED: {
    reason:
      | 'no-candidates'
      | 'all-withdrawn'
      | 'no-voters'
      | 'no-valid-votes'
      | 'double-tie'
      | 'self-exposed';
  };
  BADGE_TRANSFERRED: { from: SeatId; to: SeatId };
  BADGE_DESTROYED: { seat: SeatId };
  SHERIFF_ORDER_CHOSEN: { startSeat: SeatId; direction: SpeechDirection };

  /* RFC-024 · 首夜与放逐遗言（3 个） */
  LAST_WORDS_STARTED: { day: number; seats: SeatId[]; mode: 'first-night' | 'exile' };
  LAST_WORDS: { seat: SeatId; text: string };
  LAST_WORDS_SKIPPED: { seat: SeatId };

  PHASE_CHANGED: { from: Phase; to: Phase };
  AI_THOUGHT: {
    reason: string;
    claim?: Claim;
    decisionSeq: number;
    seat: SeatId;
    phase?: Phase;
    decisionAction?: string;
    target?: SeatId | 'abstain';
    detail?: string;
  };
  GAME_ENDED: { result: 'wolf' | 'good'; condition: string };
  DEGRADED: { seat: SeatId; reason?: string; phase?: string; fallbackText?: string };
}
export type GameEventType = keyof GameEventMap;
```

`AI_THOUGHT.claim` 的类型（RFC-006 §2.2 的 `DecisionSchema.claim` 与本文件同一份）：

```ts
export interface ClaimedCheck { target: SeatId; result: 'wolf' | 'not-wolf' }
export interface ClaimedAccusation { target: SeatId; as: 'wolf' | 'seer' }
export interface Claim {
  role?: Role;
  checks?: ClaimedCheck[];
  accuses?: ClaimedAccusation[];
}
```

`SpeechDirection = 'clockwise' | 'counterclockwise'` 在 `src/shared/domain.ts`；上表的 `round: 'initial' | 'runoff'`、失败原因枚举、`mode: 'first-night' | 'exile'` 分别是该文件的 `SheriffVoteRound`、`SheriffElectionFailureReason`、`LastWordsMode`，`countedVotes` 的元素是 `src/shared/votes.ts` 的 `CountedVote`。`GameStartedPayload` / `DayStartedPayload` / `VoteRevealedPayload` / `Sheriff*Payload` / `LastWords*Payload` 等具名别名也仍由 `src/shared/events.ts` 导出，测试按这些名字引用。

> **payload 形状的权威来源是拥有该事件的 RFC**（`GAME_STARTED` → RFC-002，`DAY_STARTED` → RFC-004，`AI_THOUGHT` 的 `claim` → RFC-006）。本文件负责「同一份形状只有一处定义」；形状本身由那些 RFC 裁定。CR-003 修的就是这条规则没被遵守时发生的事：`REJECTED.actionType` 写成 `string`、`AI_THOUGHT.claim` 写成 `unknown`，而下游 RFC 各写了第三、第四种形状。

**Zod 归属**：`src/shared/schemas.ts` 为每个 payload 导出对应的 Zod schema，并导出 `EventSchema` / `ActionSchema`（API-1 / NFR-14）。服务端校验入站 action、校验出站事件与响应。`PAYLOAD_SCHEMAS` 当前覆盖全部 **39** 个事件类型（键集合由 `tests/shared/schemas.test.ts` 锁定）。

#### `src/shared/effects.ts`

```ts
export type EffectSource = 'role' | 'system' | 'extension';

export interface Effect {
  id: string;                       // 稳定唯一，供测试与日志引用
  source: EffectSource;
  type: string;                     // 受限枚举，由 RFC-003/004 扩充
  target: SeatId | null;            // F7 AC-1：target 必存
  payload: Record<string, unknown>; // 效果参数（如「无效的票」）
  order: number;
}
```

**`order` 的分配约定**（落实 RUL-1 / RUL-8 的结算次序）：

| 区间 | 阶段语义 | 例 |
|---|---|---|
| 0–99 | 抵消与保护 | 女巫解药（必须在击杀之前，RUL-8） |
| 100–199 | 死亡生效 | 狼刀、女巫毒药 |
| 200–299 | 死亡触发技能 | 猎人开枪（RUL-1：先于胜负判定） |
| 900–999 | 扩展（modifier） | 未来遗物；v1 无 |

同一 `order` 内按 `id` 字典序。效果是**结算过程中的中间产物，不写入事件流**；其结果以事件形式记录。

#### `src/shared/visibility.ts`

```ts
export function isVisibleTo(
  event: EventEnvelope,
  observer: SeatId,
  state: GameState,          // 事件发生「之后」的状态快照
): boolean;
```

判定：`public` 恒真；`server` 对**所有**席位恒假（只用于服务端重建状态，如 `GAME_STARTED` 的全员身份）；`wolves` 仅 `Role === 'wolf'` 的席位；`seer`/`witch`/`hunter` 同理；`self:<n>` 仅席位 n。**死亡收窄**（`seat.diedSeq` 未定义或 `> event.seq`）适用于 `seer`/`witch`/`hunter`/`self:<n>`；**`wolves` 不适用**——狼队频道在成员出局后继续（RFC-005 的用户裁决，见该 RFC §8.2 D-1）。

**真相视图不走这个函数**：它是复盘/观战时的前端展示开关（RFC-013），数据来自复盘快照（RFC-014），不参与 `project()`，因此不会给 AI 开任何口子。

### 2.4 术语唯一来源

`src/shared/terms.ts` 导出冻结术语表，是 UI 文案的唯一来源（UI-2）。结构：

```ts
export interface Term { label: string; definition: string }
export const TERMS = { knife: {...}, check: {...}, ... } as const;
export type TermKey = keyof typeof TERMS;
export const ROLE_LABELS = { wolf: '狼人', ... } as const;
```

覆盖 PRD 术语表的**全部 13 个条目**（刀、验/查验、票、放逐、悍跳、悍跳事件、狼查杀狼事件、自曝事件、自曝、警长/警徽流、屠边、屠城、垫飞），其中「警长/警徽流」的定义注明 v1 不实现。身份名（狼人/预言家/女巫/猎人/村民）由 `ROLE_LABELS` 单独导出。

### 2.5 入口与端口

- 服务端入口 `src/server/index.ts`（监听端口、注册插件、启动），`src/server/app.ts` 只负责构建 Fastify 实例（便于测试注入）。
- 端口来自环境变量：`PORT`（Fastify，默认 3000）、`VITE_PORT`（Vite，默认 5173）。Vite 把 `/api` 代理到 `http://localhost:${PORT}`。
- 生产由 `@fastify/static` 托管 `dist/client`。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `package.json` | `packageManager: pnpm@10.33.0`、`engines.node: >=22.13.0`、RULES §3 的命令集合、`"type": "module"` |
| `tsconfig.json` / `tsconfig.server.json` / `tsconfig.client.json` | 三份，边界如 §2.2 |
| `vite.config.ts` | React 插件、别名、`/api` 代理 |
| `eslint.config.js` | flat config |
| `.prettierrc` | 格式化规则 |
| `src/shared/domain.ts` | 领域类型（§2.3） |
| `src/shared/actions.ts` | `Action` 联合 |
| `src/shared/events.ts` | `EventEnvelope`、`Visibility` |
| `src/shared/effects.ts` | `Effect`、`EffectSource` |
| `src/shared/visibility.ts` | `isVisibleTo`（共享的可见性判定，`shared` 内两处运行时逻辑之一） |
| `src/shared/schemas.ts` | Zod schema（信封 + `ActionSchema`；事件 payload 的 schema 由拥有它的 RFC 追加，见 C-10） |
| `src/shared/terms.ts` | 术语表与身份名 |
| `src/server/app.ts` | Fastify 实例与 `GET /api/health` |
| `src/server/index.ts` | 启动入口 |
| `src/client/main.tsx` | React 挂载点，占位页 |
| `tests/dependency-direction.test.ts` | 依赖方向断言 |
| `tests/shared/domain.test.ts`、`actions.test.ts`、`events.test.ts` | 共享契约断言（按领域 / 动作 / 事件拆开，避免单文件逼近 `STYLE-6` 的 400 行） |

## 4. 实现要点

- `src/shared/` 里有**两处**运行时逻辑，都受 `ARCH-2` 的例外覆盖（C-13），其余文件只放类型与常量：
  - `visibility.ts` —— 客户端与服务端必须共用同一份可见性判定，各写一份就是「AI 不作弊」的漏洞；
  - `schemas.ts` —— 跨层契约的 Zod 校验（`API-1` 要求共享类型由 Zod 校验），它无法只靠类型表达。
- `pnpm selfplay` 在本 RFC 阶段只打印「未实现（RFC-015）」并以退出码 1 结束。这是对 `OPS-3` 的**临时偏离**，已记入 `RFCS.md` 的 Open conflicts，由 RFC-015 消除。
- `pnpm test:e2e` 在无用例时退出码 0 并打印 skipped；`TEST-6` 的 Playwright 要求从 RFC-012（首个用户可见功能）起生效。
- 依赖方向测试读取各目录的 `import` 语句做断言，不依赖打包器解析。

## 5. 验收标准

1. `pnpm install` 后，`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`、`pnpm start` 五条命令全部以退出码 0 结束（`start` 启动后能响应健康检查再被测试关闭）
2. `package.json` 含 `"packageManager": "pnpm@10.33.0"`、`"engines": { "node": ">=22.13.0" }`、`"type": "module"`
3. 三份 tsconfig 存在，且 `pnpm typecheck` 的模式 `moduleResolution` 为 `bundler`、`target` 为 `ES2022`
4. `tsconfig.json` 开启 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride`、`verbatimModuleSyntax`，且五个选项的任一项被关闭时 `pnpm typecheck` 会报错（用一次反向验证证明）
5. `src/shared/domain.ts` 导出的 `Phase` 联合恰含 §2.3 列出的 **27** 个取值（`LOBBY`、7 个 `NIGHT_*`、9 个 `DAY_SHERIFF_*`、`DAY_ANNOUNCE`、`DAY_LAST_WORDS`、`DAY_BADGE_TRANSFER`、`DAY_SPEECH`、`DAY_VOTE`、`DAY_PK_SPEECH`、`DAY_VOTE_RUNOFF`、`DAY_LYNCH`、`DAY_HUNTER_SHOOT`、`FINISHED`）；`WITCH_ACT` 的 `potion` 只允许三个取值。§2.3 的 `Action['type']` 恰 **18** 个、`GameEventMap` 恰 **39** 个成员，分别与 `ACTION_TYPES` / `GAME_EVENT_TYPES` 双向等值（`tests/shared/actions.test.ts`、`events.test.ts`）
6. `src/shared/effects.ts` 的 `Effect` 中 `target` 为必填（类型层面：去掉该字段会编译失败），且 `order` 的分区常量（0/100/900）以 `as const` 导出
7. `src/shared/events.ts` 的 `EventEnvelope` 中 `visibleTo` 为必填，`seq` 与 `gameId` 均为必填
8. `src/shared/terms.ts` 导出 `TERMS` 与 `ROLE_LABELS`，`TERMS` 的键集合包含 PRD 术语表的 13 个条目对应的键；`TermKey` 能穷举这些键
9. 存在测试：扫描 `src/` 下除 `terms.ts` 之外的 `.ts`/`.tsx`，断言不出现「狼人」「预言家」「女巫」「猎人」「村民」五个身份名字面量
10. 存在测试：断言 `src/shared/` 内不存在指向 `src/engine/`、`src/server/`、`src/client/` 的 import，且 `shared` 除 `zod` 外无运行时依赖
11. 存在测试：`src/client/` 只 import `@shared/*`、`src/server/` 只 import `@engine/*` 与 `@shared/*`、`src/engine/` 只 import `@shared/*`
12. `pnpm dev` 启动后，`GET http://localhost:5173/api/health` 经 Vite 代理返回 200 且响应体含 `{"ok":true}`；`GET http://localhost:3000/api/health` 直连同样返回 200
13. `pnpm build` 产出 `dist/client/index.html` 与 `dist/server/index.js`；`dist/client` 下不存在字符串 `DEEPSEEK_API_KEY`
14. ESLint 把 `@typescript-eslint/no-explicit-any` 与 `@typescript-eslint/no-non-null-assertion` 设为 `error`；`pnpm lint` 通过（`STYLE-4` 的逃生方式为同行 `eslint-disable-next-line` 加理由注释）
15. `pnpm format:check` 与 `pnpm test:e2e`（无用例时打印 skipped）均以退出码 0 结束
16. `pnpm selfplay` 以退出码 1 结束并打印「未实现（RFC-015）」

## 6. 边界与测试

- **不做**：任何游戏逻辑。`GameState` 只有字段定义，`reduce` 在 RFC-002。
- **不做**：`isVisibleTo` 的完整测试矩阵——它只在这里定义，行为验收在 RFC-005。
- **实现者选择**：Prettier 规则细节、`TERMS` 的键名（只要覆盖 13 条）、Vite 插件选项、共享目录是否再分子目录。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-001-1 | 环境变量名 | **(assumption)** `PORT` / `VITE_PORT`，已写入 §2.5 与 AC-12 |
| Q-001-2 | `shared` 是否允许 `visibility.ts` 带逻辑 | **(assumption)** 允许，且仅此一个文件；理由是客户端与服务端必须共用同一判定 |
| Q-001-3 | `RngState` 是否要暴露字段 | **(assumption)** 不暴露，标为不透明，算法在 RFC-002 决定 |

---

## 8. Implementation Notes

> 实现记录（`RULES DOC-1`）。评审在**新会话**里只凭仓库文件判断，所以这里写清：改了什么、为什么、用户是否批准。分支 `rfc/001-project-scaffold-and-shared-contracts`。

### 8.1 批准记录

实现前先把「三处按字面无法实现」与「四处文档对不齐」摆出来，逐项取得用户确认：

| 项 | 结论 |
|---|---|
| 整体计划（含 F-4 ~ F-7 的默认处理） | 批准 |
| 服务端构建方式（F-2） | 选**方案 B：Vite SSR 打包** |
| `schemas.ts` 范围（F-3） | 选**信封 + `ActionSchema`** |

### 8.2 偏离与裁定（同时登记在 `RFCS.md` §8.1）

| # | 偏离 / 裁定 | 为什么 | 批准 |
|---|---|---|---|
| **C-9** | 服务端不用 `tsc` 直出，改用 `vite build --ssr`（`vite.server.config.ts`）；产物仍是 `dist/server/index.js` | `tsc` **不重写** `paths`。别名 + `tsc` 产物 + `node dist/server/index.js` 三者不可共存：编译产物里会留着 `@shared/*`，Node 直接 `ERR_MODULE_NOT_FOUND`。Vite 打包零新增依赖、别名保持单一来源、`fastify` 等保持 external。实证：`grep -c '@shared/' dist/server/index.js` → `0` | 用户批准 |
| **C-10** | `schemas.ts` 只做信封 + `ActionSchema`；事件 payload 的 schema 由拥有该 payload 的 RFC 追加 | `GameStartedPayload`（RFC-002）与 `DayStartedPayload`（RFC-004）此刻还不存在，§2.3 的「为每个 payload 导出 schema」今天写不出来 | 用户批准 |
| **C-11** | AC-4 的「五个开关任一项被关闭时 `pnpm typecheck` 会报错」改为**两向夹具** | 该断言方向是反的：严格开关关闭只会**减少**错误。实测 TypeScript 6.0.3——`strict: true` 且另外四个全关 → 退出码 0；五个全关 → 退出码 0。改后的做法是：每个开关配一份「只在开启时违规」的夹具，开启必编译失败、关闭必通过。比原文更强，也真的能证明开关有约束力 | 用户批准（计划中的 F-1） |
| **C-12** | `EFFECT_ORDER` 导出**四个**分区起点 `0/100/200/900` | §2.3 的表是四个区间，而 AC-6 只点了三个（0/100/900）。漏掉的 `200–299` 正是承载 RUL-1 的死亡触发技能区，少了它猎人结算就没有落点。四个全导出，AC-6 点的三个是其子集 | 用户批准（F-4） |

### 8.3 补充决定（未改任何验收标准）

- **`GameStartedPayload` / `DayStartedPayload` 定义在 `src/shared/events.ts`**。§2.3 的 `GameEventMap` 引用了这两个名字却没定义，不定义就编译不过；字段按 RFC-002 §2 与 RFC-004 §2 原样搬入。跨层类型只能有一个归属。
- **`SeatId` / `Phase` / `WITCH_POTIONS` 由 `as const` 数组派生**。AC-5 要在**运行时**数出「`Phase` 恰好 27 个取值」，纯类型擦除后数不出来；`ACTION_TYPES`（18）与 `GAME_EVENT_TYPES`（39）同样是运行时数组，并与类型联合双向等值。
- **`FACTION_OF` / `ROLE_LABELS` 用 `as const satisfies Record<Role, …>`**：保留字面量类型的同时，漏掉一个身份会直接编译失败。
- **三份 tsconfig 分层**：`tsconfig.server.json` 的 `lib` 不含 DOM、`tsconfig.client.json` 的 `types` 为空。「引擎不碰 DOM、前端不碰 Node」由编译器守着，而不是靠人看。`pnpm typecheck` 三条都跑。
- **`allowImportingTsExtensions`**：Vite 的配置加载器要求显式扩展名，三个 config 用 `./configs/alias.ts`；源码里仍是 extensionless（`import { buildApp } from './app'`）。
- **`configs/alias.ts` 是路径别名的单一来源**，三个 Vite 配置共用，避免三处各写一份。
- **不加 `@eslint/js`**：未定义变量由 TypeScript 负责，而 `RULES §2` 的依赖表里没有这个包；为一个 preset 新增依赖不值得（DOC-2）。
- **`.dsh/**` 与文档层不参与 lint / format**：`.dsh/` 是只读技能资产（AGENTS.md），Markdown 由人工维护排版，让 Prettier 碰它们只会产生零语义的巨大 diff。
- **`scripts/verify-skills.mjs` 被 Prettier 重排**（73 行纯格式差异），并删掉一个未使用的 `statSync` 导入。原因：`lint` / `format:check` 是本次新引入的门禁，仓库已有的 JS 必须过门禁。重排后 `node scripts/verify-skills.mjs` 仍输出「OK：21 个固化技能与 lock 一致」。
- **`test:e2e` = `node scripts/test-e2e.mjs`**：Playwright 1.65 的 `--pass-with-no-tests` 在零用例时**静默**退出 0，事后分不清「跑过了」与「一个用例都没有」。包装脚本在无用例时打印 `skipped` 并退出 0，有用例时转交 Playwright。两条路径都实证过（临时 spec 跑通后已删除）。
- **`pnpm.onlyBuiltDependencies: ["esbuild"]`**：pnpm 10 默认拦 esbuild 的 postinstall，`pnpm install` 会打印 "Ignored build scripts"，看起来像装坏了。登记进 `package.json`，让新机器安装结果一致。
- **依赖只装本 RFC 用得到的**：`openai`（RFC-006）、`@fastify/cookie`（RFC-008）、`jsdom` + `@testing-library/react`（RFC-012）、`@vitest/coverage-v8`（RFC-002）留到各自的 RFC 按 DOC-2 登记。
- **命名：`STYLE-2` 与 §2.3 点名的标识符冲突时按 RFC 走**。`TERMS` / `ROLE_LABELS` / `ActionSchema` / `EventSchema` 是 §2.3 指定的名字，本 RFC 的实现与测试都按这些名字导入；`STYLE-2` 的「常量 SCREAMING_SNAKE_CASE」按纯量常量执行（`SEAT_IDS` / `PHASES` / `EFFECT_ORDER`）。
- **`ActionSchema` 不做「输出类型 = `Action`」的静态桥接**。zod 的 `.optional()` 推出 `target?: SeatId | undefined`，而 `exactOptionalPropertyTypes` 下 `Action` 的 `target?: SeatId` 不接受显式 `undefined`；用 `as` 架桥会把不兼容藏起来。改为在 `tests/shared/actions.test.ts` 用 `@ts-expect-error` 夹具证明 `Action` 的严格性。

### 8.4 文件清单（FILES CHANGED）

全部在分支 `rfc/001-project-scaffold-and-shared-contracts` 上。

| 类别 | 文件 |
|---|---|
| 工程配置 | `package.json`、`pnpm-lock.yaml`、`tsconfig.json`、`tsconfig.server.json`、`tsconfig.client.json`、`vite.config.ts`、`vite.server.config.ts`、`vitest.config.ts`、`playwright.config.ts`、`eslint.config.js`、`.prettierrc`、`.prettierignore`、`index.html`、`configs/alias.ts` |
| 改动既有文件 | `.gitignore`（+ 依赖/产物/测试产物/`.env` 忽略项）、`scripts/verify-skills.mjs`（格式化 + 删未用导入） |
| 共享契约 | `src/shared/domain.ts`、`src/shared/actions.ts`、`src/shared/events.ts`、`src/shared/effects.ts`、`src/shared/visibility.ts`、`src/shared/terms.ts`、`src/shared/schemas.ts` |
| 服务端 | `src/server/app.ts`、`src/server/index.ts` |
| 前端 | `src/client/main.tsx`、`tests/e2e/.gitkeep` |
| 脚本 | `scripts/selfplay.ts`、`scripts/test-e2e.mjs` |
| 测试 | `tests/shared/domain.test.ts`、`tests/shared/actions.test.ts`、`tests/shared/events.test.ts`、`tests/shared/effects.test.ts`、`tests/shared/terms.test.ts`、`tests/dependency-direction.test.ts`、`tests/helpers/import-scan.ts`、`tests/helpers/import-scan.test.ts`、`tests/security/no-hardcoded-terms.test.ts`、`tests/server/health.test.ts`、`tests/meta/commands.test.ts`、`tests/meta/tsconfig.test.ts`、`tests/meta/build.test.ts`、`tests/meta/lint.test.ts`、`tests/meta/dev-proxy.test.ts`、`tests/meta/selfplay-placeholder.test.ts`、`tests/meta/helpers/run.ts`、`tests/meta/fixtures/{strict,no-unchecked-indexed-access,exact-optional-property-types,no-implicit-override,verbatim-module-syntax,dep}.ts` |
| 文档 | 本文件 §8、`RFCS.md`（状态 + C-9 ~ C-20）、`TEST-STRATEGY.md` §7（T-4~T-7）、`README.md` |

§3 的交付物表没列、但实际必须存在的 8 个文件：`index.html`（Vite 入口）、`vite.server.config.ts`（C-9）、`vitest.config.ts`、`playwright.config.ts`、`.prettierignore`、`configs/alias.ts`、`scripts/selfplay.ts`、`scripts/test-e2e.mjs`。

### 8.5 验收逐条

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `tests/meta/commands.test.ts`（5 条命令各一条用例，`start` 用 3999 端口起真实进程探活后关掉） | PASS |
| 2 | `tests/meta/tsconfig.test.ts` · `package.json` 的 `packageManager` / `engines.node` / `type` | PASS |
| 3 | `tests/meta/tsconfig.test.ts` · 三份配置存在、`moduleResolution: bundler`、`target: ES2022`、子配置不覆盖 `moduleResolution`/`target` **以及全部五个严格开关**、`include` 各自划清边界（server 不含 client、client 不含 server、都含 shared）、**别名与 `configs/alias.ts` 逐项一致** | PASS |
| 4 | `tests/meta/tsconfig.test.ts` · 五个开关全开 + **五份两向夹具**（开启必失败、关闭必通过）。见 C-11 | PASS |
| 5 | `tests/shared/domain.test.ts` · `PHASES` 恰 27 项且逐项等于 RFC 列表；`WITCH_POTIONS` 恰 3 项；`NIGHT_MOON` 用 `@ts-expect-error` 证明联合封闭；**`expectTypeOf<Phase>().toEqualTypeOf<(typeof EXPECTED_PHASES)[number]>()`** 让「只加类型成员」也会编译失败（评审 M1）；`tests/shared/actions.test.ts` 锁 18 个 `ACTION_TYPES`、`tests/shared/events.test.ts` 锁 39 个 `GAME_EVENT_TYPES` | PASS |
| 6 | `tests/shared/effects.test.ts` · 省略 `target` 的夹具编译失败、`target: null` 合法、四个分区边界 + 升序等价于 RUL-8/RUL-1；**`expectTypeOf<typeof EFFECT_ORDER>()` 断言四个字面量**，删掉 `as const` 会编译失败（评审 M2） | PASS |
| 7 | `tests/shared/events.test.ts` · 三个字段各有一份缺失夹具（`@ts-expect-error`） | PASS |
| 8 | `tests/shared/terms.test.ts` · 13 条键与标签逐项等于 PRD 术语表；`TERMS[key]` 的类型索引本身就是穷举断言；`ROLE_LABELS` 5 项且顺序等于 `ROLES` | PASS |
| 9 | `tests/security/no-hardcoded-terms.test.ts` · 扫 `src/**/*.{ts,tsx}`（排除 `terms.ts`），身份名集合从 `ROLE_LABELS` 反查，测试里不抄第二份 | PASS |
| 10 | `tests/dependency-direction.test.ts` + `tests/helpers/import-scan.ts` · `shared` 无跨层 import（静态、动态 `import()`、`require()` 三种写法都扫）；外部依赖白名单只含 `zod`（且不允许 `node:*`） | PASS |
| 11 | `tests/dependency-direction.test.ts` + 扫描器自身的 `tests/helpers/import-scan.test.ts`（含动态导入与带注释的动态导入） · 跨层只走别名且方向在白名单内、相对路径不得跨层逃逸、`node:*` 只给服务端 | PASS（`src/engine/` 尚不存在，相关断言当前恒真，见 §8.6） |
| 12 | `tests/server/health.test.ts`（`inject` 打 `/api/health`）+ `tests/meta/dev-proxy.test.ts`（`pnpm dev` 起真实进程，`localhost:3000` 直连与 `localhost:5173` 代理都要 200 且 `{"ok":true}`） | PASS |
| 13 | `tests/meta/build.test.ts` · `dist/client/index.html` 与 `dist/server/index.js` 存在；递归扫 `dist/client` 无 `DEEPSEEK_API_KEY`；另加一条「无服务端模块」扫描（`@fastify/static`） | PASS |
| 14 | `tests/meta/lint.test.ts` · 用 ESLint API 问 `.ts` **与 `.tsx`** 文件的**生效**等级（不是解析配置文本），两条规则均为 error；`pnpm lint` 退出 0。`.tsx` 是评审 M8 的缺口（配置只留 `**/*.ts` 时原断言不会红） | PASS |
| 15 | `tests/meta/lint.test.ts` · `pnpm format:check` 与 `pnpm test:e2e` 均退出 0；后者**断言 stdout 含 `skipped` 且不含 `Running `**——只看退出码的话把文案改成 `done` 也不会红（评审 M9） | PASS |
| 16 | `tests/meta/selfplay-placeholder.test.ts` · `pnpm selfplay` 退出码 1，stderr 同时含「未实现」与 `RFC-015`（评审 M10：只断言 `RFC-015` 时删掉「未实现」不会红） | PASS |

评审新增的阻塞项（不是原始 AC）：

| 项 | 证据 | 结果 |
|---|---|---|
| **F1 / C-15** 事件 type 与 payload 静态绑定 | `src/shared/events.ts` 的 `GameEvent` 映射类型 + `GAME_EVENT_TYPES`；`EventEnvelope` 的默认 `type` 收紧为 `GameEventType`；`EventSchema` 用 `z.enum(GAME_EVENT_TYPES)`。`tests/shared/events.test.ts` 里有「未知 type」「错误 payload」两份夹具与 `expectTypeOf<keyof GameEventMap>()` 的双向等值断言；评审的 M11 探针（直接用 `EventEnvelope` 写假 type）现在编译失败 | PASS |
| **F2 / C-16** `WITCH_ACT` 的 potion/target 配对 | 类型拆成两条分支、Zod 加 `.refine`；`tests/shared/actions.test.ts` 覆盖三种非法组合（类型层 `@ts-expect-error` + `ActionSchema` 拒绝）与三种合法组合 | PASS |
| **C-255（Round 5）** `WOLF_VOTE_REVEALED.votes[].confirmed` | `src/shared/events.ts` 的 `votes` 项补 `confirmed?: boolean`；`tests/shared/events.test.ts` 用 `expectTypeOf` 锁 `confirmed` 为 `boolean | undefined`，并有带 / 不带该字段的两个 `GameEvent` 夹具 | PASS |

**全量输出**（Round 3 修复后实跑，非转述）：

```
$ pnpm typecheck   → exit 0
$ pnpm lint        → exit 0
$ pnpm format:check → "All matched files use Prettier code style!"      exit 0
$ pnpm build       → dist/client/index.html + assets + dist/server/index.js   exit 0
$ pnpm test        → Test Files 15 passed (15) · Tests 87 passed (87)   exit 0
$ pnpm test:e2e    → "skipped：tests/e2e/ 下没有用例"                    exit 0
$ pnpm selfplay    → "pnpm selfplay 未实现（RFC-015）"                   exit 1
```

> 这里是**当前**证据，不是历史快照。Round 1 时是 57 个用例、Round 2 是 78/86 个；数字随修复变化，以本节为准。

**构建产物上的端到端验证**（AC-1 要求 `start` 能响应健康检查，且产物必须真能跑）：

```
$ node dist/server/index.js   (PORT=3998)
  Server listening at http://127.0.0.1:3998
$ curl -s http://127.0.0.1:3998/api/health   → {"ok":true}  HTTP 200
$ curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3998/  → 200   (index.html 由 @fastify/static 托管)
$ grep -c '@shared/' dist/server/index.js    → 0        (C-9：别名已在构建期解析)
$ grep -rl DEEPSEEK_API_KEY dist/client | wc -l → 0
```

**全新安装验证**（评审 §0.4 列为 `unverified`，本轮补上）：

```
$ D=$(mktemp -d) && git archive HEAD | tar -x -C "$D" && cd "$D"
$ CI=true pnpm install --frozen-lockfile   → exit 0
$ pnpm typecheck → 0   $ pnpm lint → 0   $ pnpm format:check → 0
$ pnpm build     → 0   $ pnpm test → 0   Test Files 15 passed / Tests 87 passed
```

不是只验证锁文件完整，而是从**提交树**（不是当前工作目录）重装一遍再跑全部门禁。`HEAD` 指的是含本轮修复的那个提交；数字仍与上面一致，否则说明工作树有未提交的改动。

### 8.6 已知缺口（交给后续 RFC，不隐藏）

| 缺口 | 说明 | 归属 |
|---|---|---|
| ~~别名一致性无自动化断言~~ | **已关闭**：`tests/meta/tsconfig.test.ts` 的「别名单一来源」逐项比对 `paths` 与 `configs/alias.ts` | — |
| `src/engine/` 尚不存在 | AC-11 里关于 `engine` 只 import `shared` 的断言当前恒真。目录由 RFC-002 建，届时自动生效 | RFC-002 |
| `isVisibleTo` 的行为矩阵 | 本 RFC 只定义与实现，**行为验收在 RFC-005**（§6 已声明） | RFC-005 |
| `TEST-6` 的 Playwright 覆盖 | 从 RFC-012（首个用户可见功能）起生效（`TEST-STRATEGY` T-1） | RFC-012 |
| `SEC-2` 的完整产物扫描 | 本 RFC 只扫了密钥字符串与 `@fastify/static`；完整的服务端模块泄漏检查 | RFC-016 |
| zod 输出与 `Action` 的类型桥接 | `.optional()` 与 `exactOptionalPropertyTypes` 的兼容方式，等真正写路由校验时定（RFC-011） | RFC-011 |
| F43 的全量术语扫描 | `tests/security/no-hardcoded-terms.test.ts` 只扫 5 个身份名。扩展成 13 条术语需要按**字符串字面量与 JSX 文本**扫描（`刀` / `票` 是单字，纯文本扫描会把「投票按钮」这类正常注释算成违规）。AC-9 只要求身份名，全量扫描等真实 UI 文案出现时做 | RFC-012（或独立小 RFC） |
| `configs/alias.ts` 与 `tsconfig` 的 `paths` 之外 | 新增别名时两边仍要手工同步；测试只覆盖当前四个键 | 有需要时再说 |
| `ActionSchema` / `EventSchema` 不是 `.strict()`，`SPEECH.text` 无长度上限 | 本 RFC 没有入站 action 端点，所以不是可利用面。但 RFC-011 一旦把它当服务端校验器，`SEC-4` 的「长度与类型必须在服务端校验」就会漏——`.strict()` 是否作为入站策略、发言上限用 `.max(300)` 还是单独 schema，**必须在 RFC-011 开工时决定并写进那个 RFC**，不能默认沿用当前的宽 schema | RFC-011（评审 N5） |

### 8.7 评审回应（Round 1 · Changes requested → 本轮修复）

评审见 `reviews/REVIEW-RFC-001.md`。六个阻塞项的处理，全部落实到代码与测试，不是只改文档：

| 评审项 | 处理 | 证据 |
|---|---|---|
| **F1** 事件 type/payload 未绑定（C-15） | 新增 `GameEvent` 映射类型与 `GAME_EVENT_TYPES`；`EventEnvelope` 默认 `type` 由 `string` 收紧为 `GameEventType`；`EventSchema` 的 `type` 改为 `z.enum(GAME_EVENT_TYPES)`；`GAME_EVENT_TYPES` 与 `keyof GameEventMap` 用 `toEqualTypeOf` 双向锁定 | 评审 M11 探针从「exit 0」变为编译失败；`tests/shared/events.test.ts` 有正负五条用例 |
| **F2** `WITCH_ACT` 的 potion/target 无约束（C-16） | `Action` 拆成两条分支（`none` 无 target / `heal`+`poison` 必须有 target）；`ActionSchema` 加 `.refine` 表达同一语义 | 三种非法组合在类型与 Zod 两侧都被拒绝；三种合法组合通过 |
| **F3** AC-5 / AC-6 缺类型层测试 | `expectTypeOf<Phase>()` 与 `expectTypeOf<typeof EFFECT_ORDER>()` 各加等值断言 | 评审 M1、M2 探针均从「exit 0」变为失败 |
| **F4** AC-15 未断言 `skipped` | 断言 stdout 含 `skipped` 且不含 `Running ` | 评审 M9 探针（改成 `done`）变为失败 |
| **F5** 动态 import 可绕过依赖检查 | 抽出 `tests/helpers/import-scan.ts`，覆盖静态 / 仅副作用 / 动态 `import()` / `require()`，并允许中间夹注释；扫描器自身有 6 条回归用例 | 评审 M5 探针（`shared` 里 `import('@server/app')`）现在让 2 条断言变红 |
| **F6** ARCH-2 / STYLE-2 冲突未登记 + RFC 正文不实 | 评审已登记 C-13 / C-14；本轮改正 §2.3 / §3 / §4 中「`visibility.ts` 是唯一带逻辑的文件」与 §8.3 的「后 15 个 RFC 都引用」两处不实描述 | 见 §2.3、§3 交付物表、§4、§8.3 |

### 8.8 评审回应（Round 2 · Changes requested → 本轮修复）

Round 2 的结论是「F2/F3/F4/F5 已闭合，但契约的下游可用性没闭合、F1 的回归夹具缺失、F6 只修了一半」。三项阻塞：

| 评审项 | 处理 | 证据 |
|---|---|---|
| **B1 / C-17** `GameEventMap` 与下游 RFC 的 payload 形状不一致（三个） | 走 `/manage-changes`：`changes/CHANGE-REQUEST-003.md` 提出三个候选并由用户裁决——**C1** `REJECTED.actionType` 按 RFC-002 收窄为 `Action['type']`；**C2** `VOTE_CAST` 保留 `{ seat, target }`、改 RFC-004 的 `{ target }`；**C3** `AI_THOUGHT` 统一为嵌套 `claim`（改 RFC-007/009/014 的字段路径，RFC-006 形状不动）。同步改了 RFC-001 §2.3、RFC-002、RFC-004、RFC-006、RFC-007、RFC-009、RFC-014 | P21（`actionType: 'NOT_AN_ACTION'`）、P22（顶层 `claimedRole`）、P23（`VOTE_CAST` 缺 `seat`）三者在 `tests/shared/events.test.ts` 里都是 `@ts-expect-error` 夹具；新形状有一条正向夹具 |
| **B2** RFC 正文与三处注释仍说不实的话 | §2.3 的「只含类型与 `as const` 常量，不含运行时逻辑」改为「以类型与 `as const` 为主，`visibility.ts` 与 `schemas.ts` 两处运行时逻辑是 `ARCH-2` 的例外（C-13）」；`visibility.ts` / `events.ts` 的注释同步；§8.7 声称「已改正 §2.3」这次是真的 | 见 §2.3 首段、`src/shared/visibility.ts` 文件头、`src/shared/events.ts` 的 `EventEnvelope` 注释 |
| **B3** `EventEnvelope` 默认类型的回归没有夹具（P1 证明可静默回退） | `tests/shared/events.test.ts` 新增一条直接用 `EventEnvelope` 写假 type 的 `@ts-expect-error` 夹具 | 把默认参数改回 `string` 后 `pnpm typecheck` 立刻报「未使用的指令」（本轮实跑 P1） |

### 8.9 评审回应（Round 3 · Changes requested → 本轮修复）

Round 3 的结论是「代码与 16 条 AC 都是好的，Round 2 的 B1 / B3 / N1 / N2 / N3 已闭合」，剩余三项阻塞：

| 评审项 | 处理 | 证据 |
|---|---|---|
| **F1 / B2 残留** `events.ts` 里仍写「默认类型参数（`type: string`）」、两处指向已删除的 `contracts.test.ts` | 三处都改：默认 `type` 是 `GameEventType`、默认 `payload` 仍是 `unknown`（所以构造必须走 `GameEvent`）；引用改指 `tests/shared/events.test.ts` 与 `actions.test.ts` | 全仓库 `grep contracts.test src/` 为空 |
| **F2 / 状态漂移** RFC §8.5 的「全量输出」还是 57 / 78 个用例与 `b5285a0` | 换成当前证据（15 文件 / 87 用例）并注明「这里是当前证据，不是历史快照」；全新安装验证改为 `git archive HEAD`，并写明数字必须与本节一致、否则说明工作树有未提交改动；AC-3 的描述补上「全部五个严格开关」（N1 之后测试已扩到五个） | 见 §8.5 |
| **F3 / C-18** `step(state, action)` 看不到事件，而 RFC-003/004/005 要求药水位 / cursor / 票箱 / 夜聊提交由事件流推导 | 走 `/manage-changes`：`changes/CHANGE-REQUEST-004.md` 提出方案 A / B 并由用户选 A——**`GameState` 允许派生字段，但只能由 `applyEvent` 从事件折叠、必须可完整重建、与事件冲突时以事件流为准**。规则写进 §2.3；唯一写入口写进 RFC-002 §2.1；RFC-003/004 的「不在 `state` 里另存」改成「不另存**不可重建**的副本」；TEST-STRATEGY 的 RFC-002 小节加一条 `replay` 一致性测试（`tests/engine/replay-parity.test.ts`） | RFC §2.3、RFC-002 §2.1 / §2.4、RFC-003 §2.5、RFC-004 §2.3、RFC-005 §2.2、TEST-STRATEGY RFC-002 |
| **F4 / C-19** `DAY_VOTE_RESOLVE` 不在 14 个 `Phase` 里 | 定为 `DAY_VOTE` 阶段内部的结算点 `VOTE_RESOLVE`（RFC-002 §2.4 已有的 `ResolutionPoint`），`Phase` 保持 14、AC-5 不动；RFC-002 §2.4 旁加一行说明「结算点不是 Phase」 | RFC-004 §2.3、RFC-002 §2.4 |
| **F5** health 单测自指 `HEALTH_PATH`（P-ac12 证明改成 `/api/health2` 仍全绿） | 加一条断言 `HEALTH_PATH === '/api/health'`，让 unit 用例自己就能证明 AC-12 的字面路径 | `tests/server/health.test.ts` |

未做的（评审已确认是延后项，不是遗漏）：**F6** `isVisibleTo` 行为矩阵归 RFC-005（§6 已声明，且评审同意「RFC-005 第一个提交就补」）；**F7** F43 全量术语扫描归 RFC-012（§8.6 已记录理由）。

非阻塞项一并处理：

| # | 处理 | 复验 |
|---|---|---|
| **N1** 子配置只断言了 `strict` | 五个严格开关全部断言 `undefined` | P14（给 client 加 `noUncheckedIndexedAccess: false`）现在变红 |
| **N2** 构建前不清理 `dist`（P18 用旧产物骗过断言） | `tests/meta/build.test.ts` 先删 `dist` 再构建 | P18（改 server `outDir` 并留旧产物）现在变红 |
| **N3** `EFFECT_SOURCES` / `SELF_VISIBILITY_PREFIX` 无断言 | 各补一条取值断言 | — |
| **N4** `RFCS.md` 表格断行 | 评审会话已修；本轮的 C-17 与其同表 | — |
| **N5** `.strict()` / 长度上限 | 不在本 RFC 决定，写进 §8.6 并指名 RFC-011 | — |
| **N7** TEST-STRATEGY 的 F1 行 | 回填为「`GameEvent` + `EventEnvelope` 两份夹具」，并补 CR-003 一行 | — |
| **可维护性 5** `contracts.test.ts` 已 317 行 | 拆成 `domain.test.ts` / `actions.test.ts` / `events.test.ts`，每份职责单一 | — |

非阻塞项也顺手清掉了：`.tsx` 的 ESLint 等级（M8）、`playwright.config.ts` 的 `baseURL` 与注释、`commands.test.ts` 的 T-2→T-4 与 `VERIFICATION`→§8.5、`tsconfig.test.ts` 过强的用例名并补上 `include` 断言、`configs/alias.ts` 那句「测试会断言」（现在真的有测试了）、`FACTION_OF` 等契约常量断言（F7）。**未做**：F8 的全量术语扫描，理由见 §8.6。

### 8.9 Spec changed（CHANGE-REQUEST-011 / RFC-017 起；Round 5 同步现行共享契约）

**狼队击杀改为狼队投票**（RUL-13）：`NIGHT_WOLVES` 现在接受 `WOLF_VOTE`（每名存活狼一票），
新增 `WOLF_VOTE_CAST` / `WOLF_VOTE_REVEALED` 事件与 `NIGHT_WOLF_RUNOFF` 相位；`WOLF_KILL`
保持兼容但不再是产品流程。相关契约（动作表、相位表、事件流）由 RFC-017 重新定义。

其后同一批共享契约（§2.3 的 `Phase` / `Action` / `GameEventMap` / `GameState`）继续被以下 RFC 扩展；Round 5 按代码现行实现补记（现行 **27 / 18 / 39**）：

| RFC | 共享契约扩展（现行） |
|---|---|
| **RFC-018** | `WOLF_VOTE.target` 从 `SeatId` 扩为 `SeatId \| 'abstain'`，`wolfVotes` 同步；新增 `WOLF_READY` 动作、`WOLF_READY_MARKED` 事件、`GameState.wolfReady`。 |
| **RFC-019** | `WOLF_VOTE.confirmed?: boolean`；新增 `WOLF_VOTE_CONFIRM` 动作、`WOLF_VOTE_CONFIRMED` 事件；`WOLF_VOTE_CAST.confirmed: boolean`；`wolfVotes[].confirmed?`；`WOLF_VOTE_REVEALED.votes[].confirmed?`（Zod 自 RFC-019 起允许，TS 类型由本轮 C-255 补齐）。 |
| **RFC-020** | 新增 `DAY_PK_SPEECH` 相位（仍复用 `SPEECH` / `SPEECH_SKIP` / `SELF_EXPOSE`）；同一批修复让 `AI_THOUGHT` 带可选 `phase?` / `decisionAction?` / `target?`（RFC-014 §9.x 已记）。 |
| **RFC-022** | 新增 5 个动作：`SHERIFF_SIGNUP`、`SHERIFF_WITHDRAW`、`SHERIFF_VOTE`、`BADGE_TRANSFER`、`SHERIFF_ORDER`；13 个事件：`SHERIFF_ELECTION_STARTED`、`SHERIFF_SIGNUP`、`SHERIFF_CANDIDATES`、`SHERIFF_SPEECH`、`SHERIFF_SPEECH_SKIPPED`、`SHERIFF_WITHDRAWN`、`SHERIFF_VOTE_CAST`、`SHERIFF_VOTE_REVEALED`、`SHERIFF_ELECTED`、`SHERIFF_ELECTION_FAILED`、`BADGE_TRANSFERRED`、`BADGE_DESTROYED`、`SHERIFF_ORDER_CHOSEN`；10 个相位：9 个 `DAY_SHERIFF_*` 加 `DAY_BADGE_TRANSFER`；警长 / 警徽相关 `GameState` 字段（`sheriffSeat`、`badge`、`sheriffSignups`、`sheriffCandidates`、`sheriffVoters`、`sheriffWithdrawals`、`sheriffWithdrawn`、`sheriffVotes`、`sheriffRunoff`、`sheriffSpeech`、`sheriffFinalSpeechDone`、`sheriffElectionFailure`、`sheriffOrder`、`speechDirection`、`lastNightDeaths`、`deathsToday`、`dayAnnounced`、`badgeTransferFrom`）与 `SpeechDirection` / `SheriffBadgeState` / `SheriffVoteRound` / `SheriffElectionFailureReason` / `CountedVote` 类型；`VOTE_REVEALED` 的 `countedVotes?` / `sheriffSeat?` 与 `AI_THOUGHT.detail?`。 |
| **RFC-024** | 新增 `DAY_LAST_WORDS` 相位；3 个事件 `LAST_WORDS_STARTED` / `LAST_WORDS` / `LAST_WORDS_SKIPPED`；`GameState.lastWords`（`LastWordsContext`）与 `LastWordsMode`；`LAST_WORDS_STARTED` 的公开 payload 只有 `day` / `seats` / `mode`（CR-023 后不含 `hunterShotPending`）。 |

**既有 payload 的 4 处扩展**（§2.3 已写进规则，逐项登记）：

| # | 事件 | 扩展 | 来源 |
|---|---|---|---|
| 1 | `PLAYER_DIED` | `cause` 追加 `'self-expose'` | RUL-4 修订（自曝立即出局） |
| 2 | `VOTE_REVEALED` | 追加 `countedVotes?`、`sheriffSeat?` | RFC-022 §13.4 |
| 3 | `AI_THOUGHT` | 加 `seat`；再追加 `phase?` / `decisionAction?` / `target?` / `detail?` | RFC-014 D-2、§9.x；RFC-022 |
| 4 | `DEGRADED` | 追加 `reason?` / `phase?` / `fallbackText?` | RFC-026（CR-021） |

### 8.10 评审回应（Round 5 · Changes requested → 本轮修复）

Round 5 窄复核（`reviews/REVIEW-RFC-001.md`）只有两条阻塞：**C-254**（§2.3 仍是 14 / 10 / 17 的旧契约，AC-5 / §8.3 / §8.5 仍写 14，payload 规则与现行 4 处扩展相反，§8.9 只记 RFC-017）与 **C-255**（`WOLF_VOTE_REVEALED.votes[].confirmed` 的 TS 类型缺失）。本轮按 lead 指令修复，**未改 `reviews/` 的评审结论**。

| 评审项 | 处理 | 证据 |
|---|---|---|
| **C-254** | §2.3 的 `Phase` 同步为 `PHASES` 的 **27** 个取值；`Action` 补全 **18** 个 `type`（19 个联合分支）；`GameEventMap` 补全 **39** 个成员（含 RFC-022 的 13 个警长事件与 RFC-024 的 3 个遗言事件）。payload 扩展规则改为「可新增成员；改写既有 payload 须由拥有者 RFC 裁定，并在本节 / §8.9 登记」，逐项登记 4 处扩展。§8.9 补记 RFC-018 / 019 / 020 / 022 / 024 的共享契约扩展。AC-5、§8.3、§8.5 的数字同步；`TEST-STRATEGY.md:153`、`tests/shared/domain.test.ts:45` 的用例名与 `tests/shared/schemas.test.ts:71` 的旧「14 个阶段」用例名同步。 | §2.3、AC-5、§8.3、§8.5、§8.9、`TEST-STRATEGY.md`；`src/shared/domain.ts:5` 的注释同步为 27 |
| **C-255** | `src/shared/events.ts` 的 `WOLF_VOTE_REVEALED.votes` 项补 `confirmed?: boolean`（与 `WolfVoteRevealedPayloadSchema` / `GameState.wolfVotes` 同形）。`tests/shared/events.test.ts` 新增 `C-255 · WOLF_VOTE_REVEALED.votes[].confirmed` 类型级回归测试：`expectTypeOf<GameEventMap['WOLF_VOTE_REVEALED']['votes'][number]['confirmed']>()` 等值于 `boolean | undefined`，并构造带 / 不带 `confirmed` 的两个 `GameEvent`。 | `src/shared/events.ts`、`tests/shared/events.test.ts` |

**验证（实跑，2026-12-17）**：`pnpm typecheck` → exit 0；`pnpm exec vitest run --project unit tests/shared/domain.test.ts tests/shared/actions.test.ts tests/shared/events.test.ts tests/shared/schemas.test.ts` → 4 files / 38 tests passed；`pnpm exec vitest run --project unit` → 100 files / 953 tests passed；`pnpm lint` → exit 0；`pnpm format:check` → exit 0。

**RFC-001 Status** 由 `Changes requested` 改回 **`Implemented`**。

**Round 6 复核（2026-12-17）**：C-254、C-255 均闭合，无新阻塞；`b31c741` 的修复经 `/review-rfc 001` 复核通过，RFC-001 Status → `Reviewed`。证据见 `reviews/REVIEW-RFC-001.md` Round 6。
