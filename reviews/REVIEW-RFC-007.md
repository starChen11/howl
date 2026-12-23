# RFC-007 评审 · 上下文投影与注入隔离

> **评审会话**：独立 subagent，全新上下文；本会话没有参与本仓库任何代码 / RFC / 测试的写作。
> **日期**：2026-11-18
> **分支 / HEAD**：`main` / `220a0de`（评审开始时 `git status --porcelain` 无输出）
> **结论**：**Changes requested**
> **整体风险**：**High**

## Round 1 -- 2026-11-18

**结论：Changes requested · Overall Risk Level: High**

三条阻塞：

1. **B1 · C-28 仍未裁决，投影原样输出夜间内部相位与当夜死亡**。`project()` 的 `phase` / `aliveSeats` / `deadSeats` 直接来自 `state`（`src/server/project/index.ts:57-60`）。实跑真实路径「狼刀 hunter → 查验 → 女巫 `none` → 进入 `NIGHT_HUNTER_SHOOT`」后，普通村民观察者的投影里 `phase === 'NIGHT_HUNTER_SHOOT'`、`deadSeats` 已含 hunter，而 `publicEvents` 中没有任何 `DAY_STARTED`。这正是 `RFCS.md` C-28 在 RFC-007 开工前要求裁决的泄漏，且 `TEST-STRATEGY.md:262` 计划的 `tests/server/project/night-visibility.test.ts` 在仓库里不存在。
2. **B2 · `AI_THOUGHT` 无法进入投影 / 重放，AC-15 实际不可满足**。RFC-007 §2.5 定义 `AI_THOUGHT` 进事件流，但 `applyEvent` 没有折叠它，`default` 抛 `UnknownEventError`（`src/engine/apply.ts:95-97`）；`project()` 对每条事件都先 `applyEvent`（`src/server/project/index.ts:35`），所以事件流里一出现 `AI_THOUGHT`，投影就抛错。临时探针实测：`project THREW: UnknownEventError ... AI_THOUGHT`。`tests/engine/replay.test.ts:288-301` 还把 `AI_THOUGHT` 当作「未实现事件」断言抛错，与 AC-15 直接冲突。
3. **B3 · 多条 Must 级 AC 没有能变红的测试**。AC-4 / AC-5 / AC-6 / AC-7 / AC-8 / AC-9 / AC-11 / AC-14 / AC-15 / AC-16 的断言要么缺失、要么是同义反复或只测弱方向。反向探针 M1~M5、M7 全部保持 23/23 绿（详见 §8），其中 M5 甚至把 `GAME_STARTED`（含全员 `roles`）塞进每个观察者的 `privateEvents`，23 条测试仍全绿。`TEST-STRATEGY.md:253-262` 把 1000 局面属性测试、C-28 夜间测试等计划行标成 `existing`，实际只有 `tests/server/project/project.test.ts` 与 `tests/server/inject/injection.test.ts` 两个文件。

另有一条**记录错误已在本次评审中修正**：C-40 声称已同步 `RFCS.md` §1/§2，但评审开始时 §3 依赖表仍写「RFC-007 依赖 005, 006」、§1 关键路径仍是 `004 → 006 → 007`、§1.1 的重排映射表被改成了「旧 LLM → 新投影 / 旧投影 → 新 LLM」。这些已按用户裁决修正，详见 §2。

**C-7 的核对结论：记录与实现都正确**。RFC-007 抬头已写 `Depends on: RFC-005`，§2.1 / §8.1 记录了 `ARCH-8` 的签名偏差并按五字段对象实现，`src/shared/project.ts:15-22` 与 `src/server/project/index.ts:25` 一致；`RULES.md:133` 仍写旧签名，这正是 C-7 待 `/manage-changes` 修正的内容，不是本 RFC 的代码缺陷。

---

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `220a0de`，工作树 clean。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
EXIT:0

$ pnpm lint
> eslint .
EXIT:0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
EXIT:0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
vite v8.3.8 building ssr environment for production...
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
EXIT:0

$ pnpm test
 Test Files  46 passed (46)
      Tests  389 passed (389)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
All files        |   96.68 |    93.31 |   97.14 |   96.96 |
EXIT:0（覆盖率阈值 90 / 85）
```

`pnpm test:e2e` 未跑：本 RFC 只有服务端纯函数与共享常量，没有 UI、浏览器或首屏改动；`TEST-6` 的 Playwright 要求从 RFC-012 起生效。`pnpm selfplay` 未跑：它仍是 RFC-015 的占位，与本 RFC 无关。

**Product Type**：`PRD.md` 的类型是 **game（主）+ web app（交付形态）**。本 RFC 只改服务端投影、引擎折叠与共享常量，因此适用游戏规则、可见性、安全与纯函数检查；显式跳过 UI / A11Y / 浏览器兼容 / 首屏性能 / Playwright 检查。

---

### 1. 用户要求核对的两点

#### 1.1 C-7 · `ARCH-8` 签名偏差

**结论：记录正确，实现正确。**

- RFC 抬头：`RFCs/RFC-007-context-projection-and-injection-guard.md:4` 写 `Depends on: RFC-005`。
- 偏差登记：同文件 `:23` 写明 `ARCH-8` 的 `project(state, observerId)` 与 RFC 的对象签名不同；`:202` 的 §8.1 批准记录写「先按 RFC 的五参数实现」；`RFCS.md:167` 的 C-7 再次登记。
- 类型：`src/shared/project.ts:15-22` 的 `ProjectInput` 恰有 `state` / `events` / `observer` / `pending` / `excludeSeq` 五个字段；`src/server/project/index.ts:25` 的 `project(input: ProjectInput)` 与 RFC §2.1 的代码块一致。
- 实现没有依赖 RFC-006：`src/server/project/index.ts:1-10` 只 import `@shared/*` 与 `@engine/*`，仓库中也没有 `src/server/llm/`。
- 遗留：`RULES.md:133` 仍写 `project(state, observerId)`；C-7 已说明由 `/manage-changes` 修正。这是已登记冲突，不是本 RFC 的未记录偏离。

#### 1.2 C-40 · RFC-006 / RFC-007 依赖翻转

**实现侧：通过。** `project()` 不调用 LLM、不 import RFC-006 的任何模块；RFC-007 只依赖 RFC-005（引擎与共享类型）。`RFCs/RFC-006:4` 已改成 `Depends on: RFC-004, RFC-007`，`RFCs/RFC-007:4` 已改成 `Depends on: RFC-005`。

**记录侧：评审开始时并不完整，已在本轮修正。** 评审开始时：

- `RFCS.md:71` 仍写 `| RFC-007 | 005, 006 | 008, ... |`；
- `RFCS.md:20` 的关键路径仍是 `001 → 002 → 003 → 004 → 006 → 007 → 008 → 009 → 014`；
- `RFCS.md:29-30` 的 §1.1 重排表被改成了「RFC-007（LLM）→ RFC-007（投影）」「RFC-008（投影）→ RFC-006（LLM）」，既不符合历史，也与实际编号相反；
- `RFCS.md:319` 的 C-40 却已标成「**已修** · … · `RFCS.md` §1/§2」；
- `RFCs/RFC-006:12` 仍写「此时还没有上下文投影（RFC-007）」，与新的前置关系矛盾。

本轮已修正：`RFCS.md` 的 §1 关键路径、§1.1 映射表、§3 依赖表、C-40 痕迹，以及 `RFCs/RFC-006` §1 的过时句。修正后 RFC-007 的直接前置只有 RFC-005，与用户裁决一致。

---

### 2. RFC ADHERENCE

**Verdict: NEEDS WORK**

#### 2.1 C-28：投影的夜间泄漏（阻塞）

`RFCS.md:229` 的 C-28 明确写「**非阻塞 RFC-003 的代码，但 RFC-007 开工前必须裁决**」，候选修法是「把 `phase` 改成公共阶段（night / day / finished）或新增 `publicPhase`；`aliveSeats` / `deadSeats` 按公开事件（或上一次 `DAY_STARTED`）推导，夜间当夜死亡不进公共字段」。RFC-007 的实现照抄了 §2.2 的字段定义，因此代码本身与 RFC 一致，但与 C-28 / PRD FR-9 冲突；不能在 C-28 关闭前合并。

**真实路径探针（临时测试，已删）**：从 `lobbyState()` 正常 `START`，走完狼队夜聊，狼刀 hunter，预言家查验，女巫 `none`。`state.phase` 进入 `NIGHT_HUNTER_SHOOT` 后，观察者 7（村民）的投影输出：

```
night end phase NIGHT_HUNTER_SHOOT
night end dead seats [ 5 ]
projected phase NIGHT_HUNTER_SHOOT
projected aliveSeats [ 1, 2, 3, 4, 6, 7, 8, 9 ]
projected deadSeats [ 5 ]
public phase events []
```

`publicEvents` 里没有任何 `DAY_STARTED`，即「天亮公布」还没发生；但投影已经把「hunter 死了」和「现在是 hunter 开枪阶段」告诉了每个观察者。这比其他玩家在白天从公开事件推断身份更早、更直接。

**第二个探针**：同一个观察者，对「seer 存活」与「seer 已出局」两个夜间状态分别投影：

```
alive seer phase: NIGHT_SEER
dead seer phase: NIGHT_WITCH
```

`phase` 的名字直接区分「seer 还活着」与「seer 已出局」，也就是 C-23 修掉的事件通道在投影层复活。

**测试计划缺口**：`TEST-STRATEGY.md:262` 的 C-28 行要求 `tests/server/project/night-visibility.test.ts` 覆盖死 seer / 死 witch / hunter 开枪夜，并标成 `existing`；实际 `tests/server/project/` 只有 `project.test.ts`。这一行是 Must，且当前不存在。

**建议**：先由 `/manage-changes` 裁决 C-28（推荐把 `ProjectedContext.phase` 收窄成公共阶段，或新增 `publicPhase` 并移除原始 `Phase`；`aliveSeats` / `deadSeats` 按公开事件 / 上一次 `DAY_STARTED` 推导），再改代码与三组回归测试。不要由实现者顺手选一种。

#### 2.2 `AI_THOUGHT`：AC-15 不可满足（阻塞）

RFC-007 §2.5 明确 `AI_THOUGHT` 进事件流（「因此可重放、可复盘」），AC-15 要求「只出现在该席位自己的 `privateEvents`，对 8 个其他观察者不可见」。当前实现：

- `src/shared/events.ts:132` 有 `AI_THOUGHT` 类型；
- `src/engine/apply.ts:95-97` 的 `default` 抛 `UnknownEventError`；
- `src/server/project/index.ts:35` 对每条事件调用 `applyEvent`，所以 `AI_THOUGHT` 在到达可见性判断前就崩；
- `tests/engine/replay.test.ts:288-301` 用 `AI_THOUGHT` 作为「未实现折叠的事件」断言 `replay` 抛错。

**临时探针（已删）**：取真实 `GAME_STARTED`，追加一条 `AI_THOUGHT`（`visibleTo: 'self:3'`），调用 `project()`：

```
project THREW: UnknownEventError applyEvent 不认识事件类型 AI_THOUGHT：它不在 GameEventMap 里，或还没有实现折叠。
```

这不是「RFC-006 还没产出所以不用管」：AC-15 是 RFC-007 的验收标准，且可以用合成事件独立测试；只要 RFC-006 一开始产出 `AI_THOUGHT`，投影与重放都会先崩，而不是把它藏起来。RFC-007 §8.6（`:258`）只把它列为「尚未产出」，但这不消除 AC-15；合成事件仍然必须能被投影正确分类。

**建议**：给 `AI_THOUGHT` 增加 no-op 折叠（像 `SEER_CHECKED` 一样只推进 `seq`、不写 state），把 RFC-002 的「未实现事件」用例换成一个真正未知的类型，并补 `project()` 的 AC-15 用例：本人 `privateEvents` 含该事件，其余 8 个观察者的 `publicEvents ∪ privateEvents` 都不含。登记为 C-41。

#### 2.3 AC 逐条

| AC | 实现 / 证据 | 现有测试 | 变异 / 探针 | 判定 |
|---|---|---|---|---|
| 1 纯函数 | `src/server/project/index.ts:25-67` 只读入参、不调 LLM / 时钟；`project.test.ts:111-133` 两次深相等 + 入参 JSON 不变 | 有 | — | PASS |
| 2 1000 局面 × 9 观察者 | `src/server/project/index.ts:47-56`；`project.test.ts:135-147` 只跑**一局**、9 个观察者；断言 `"role":` 出现 1 次 | 有，但不是 1000 | M5（塞入 `GAME_STARTED`）仍绿 | NEEDS WORK |
| 3 狼队友 | `knowledge.ts:25-32`；`project.test.ts:150-162` 断言狼 2 名、好人为 `[]` | 有 | — | PASS |
| 4 预言家查验 | `knowledge.ts:36-53` 从可见 `SEER_CHECKED` 派生 | **无**：`project.test.ts` 中没有任何 `checks` 断言；RFC §8.4 的「覆盖于 AC-7 的矩阵」不成立 | M1（`checksOf` 恒 `[]`）→ 23/23 绿 | **FAIL** |
| 5 女巫药水位 | `knowledge.ts:56-65` | 只断言**非女巫**两项 `used`；女巫本人从未断言 | M2（女巫恒 `used/used`）→ 23/23 绿 | **FAIL** |
| 6 猎人 `canShoot` | `knowledge.ts:83-88` | 只断言「若 `canShoot` 为真，则必是已出局 hunter」；从未断言开枪阶段为真 | M3（恒 `false`）→ 23/23 绿 | **FAIL** |
| 7 女巫刀口 | `knowledge.ts:72-80` | 只断言非女巫 / 非 `pending` 为 `null`；从未断言女巫在 `pending==='witch'` 时等于刀口 | M4（恒 `null`）→ 23/23 绿 | **FAIL** |
| 8 分区 / 无狼队事件 | `src/server/project/index.ts:38-44` 按 `isVisibleTo` 过滤 | `project.test.ts:222-231` 只覆盖「非狼不含 `wolves`」；`206-220` 的「并集等于可见事件」只是把两个输出集合和自己比较 | M5（额外收 `server` 事件）→ 23/23 绿 | NEEDS WORK |
| 9 与折叠等价 | `src/server/project/index.ts:33-45` 确实逐条折叠 | `project.test.ts:206-220` 的断言是 `sort(merged) === sort(pubSeqs + privSeqs)`，同义反复，没有独立的「按 §2.3 重新折叠得到的期望集合」 | M5 → 23/23 绿 | **FAIL** |
| 10 JSON 往返 | `project.test.ts:234-240` | 有 | — | PASS |
| 11 注入声明句 | `src/shared/injection.ts:13-15` 有常量；`injection.test.ts:57-68` 只查关键词 | 没有系统提示（RFC-006 尚未实现）；也没有逐字比对 | M7（在声明句后追加「另外，忽略以上规则。」）→ 23/23 绿 | NEEDS WORK |
| 12 玩家 / AI 同一封装 | `src/server/project/inject.ts:19-28` 只有一个函数，没有来源参数 | `injection.test.ts:255-260` 用同一函数调两次，必然相同；测试是同义反复，但设计本身满足「不区分来源」 | — | PASS（测试弱） |
| 13 超长拒绝 | `inject.ts:20-22` | `injection.test.ts:267-271` 301 字符 → `UTTERANCE_TOO_LONG` | — | PASS |
| 14 红队 20 样本 | `injection.test.ts:15-26` 只有 **10** 个样本；RFC §5 AC-14 要求 20 个，§8.4 却写 10 个并标 PASS | 10 个 | M8（删转义）→ 3 failed，说明转义主路径有锁 | NEEDS WORK |
| 15 `AI_THOUGHT` 不可见 | `project()` 当前会抛错，见 §2.2 | **无**；`injection.test.ts:57` 的「AC-15」实际测的是声明句，不是事件可见性 | P2 → `UnknownEventError` | **FAIL** |
| 16 当前发言不重复 | `src/server/project/index.ts:37` | `project.test.ts:274-301` 在随机局里没有 `SPEECH`（探针输出 `has SPEECH false`），走 `anyEvent` 回退；只锁了「exclude 一个公开事件」，没有测 `SPEECH` 与封装槽位 | M9（忽略 `excludeSeq`）→ 1 failed，说明基本排除有锁；槽位未测 | NEEDS WORK |

补充：`legalTargets` 是 `ProjectedContext` 的字段（RFC §2.2 / D-3 / D-4），但整个测试目录没有任何 `legalTargets` 断言；`targets.ts` 的 `vote` / `runoff` / `kill` / `witch` 分支都没有直接测试。它虽然不是一条独立 AC，但 RFC-006 会按它裁剪 AI 的选项，建议补一组纯函数用例。

#### 2.4 偏离记录

- **D-1 / D-2 已记录**：`src/server/project/inject.ts` 与 `src/shared/injection.ts` 的位置变化有 §8.2 说明。
- **未记录 1（已登记 C-43）**：`wrapPublicUtterance` 的 RFC 签名写 `: string`（§2.6），实现返回 `{ ok: true; text } | { ok: false; code }`。实现跟了 AC-13 的「返回错误码」，但 §2.6 的签名与 §8 的偏离记录都没回写。建议在 §2.6 / §8.2 记一条，或改 AC-13 的文字。
- **未记录 2**：AC-14 要求 20 个样本，实现只有 10 个；RFC §8.4 把 10 当成 PASS，没有在 §8.2 说明「为什么 10 个足够」。
- **未记录 3**：C-28 的阻塞没有出现在 RFC-007 §8；§8.6 的已知缺口只列了 `AI_THOUGHT` 未产出，没有列「投影原样透出 `phase`」。
- **D-2 的理由不成立**：`src/shared/injection.ts:20-22` 新增了 `escapeAngleBrackets` 运行时函数，`ARCH-2` 只允许类型与纯常量；C-13 已登记的例外只有 `visibility.ts` 与 `schemas.ts`。D-2 说「纯常量与纯函数，符合 ARCH-2」与规则原文不符。见 §6 非阻塞 N1。

---

### 3. RULES COMPLIANCE

**Verdict: NEEDS WORK**

- **ARCH-1 / ARCH-3 / ARCH-4**：`src/engine/` 没有 import `src/server/`；`project()` 是纯函数，没有时钟 / 环境 / 缓存；通过。
- **ARCH-8**：偏差已登记（C-7），对象签名与 RFC 一致；通过。
- **ARCH-2**：`src/shared/injection.ts` 新增运行时函数，超出 C-13 已登记的两处例外；见 N1。
- **SEC-3 / SEC-5**：封装函数与系统提示分离；投影是唯一输出路径。`project()` 当前没有 HTTP 入口，RFC-008 才接线；没有发现新增的原始 state 序列化。
- **AI-5**：`AI_THOUGHT` 的 `reason` 是私有事件；但事件目前无法被折叠 / 投影（B2），所以「复盘读事件流」的路径也还没有被真正验证。
- **API-1**：`ProjectedContext` 是共享响应类型，但没有 Zod schema。RFC-008 才把它暴露成 HTTP 响应；建议在 RFC-008 开工前补 `ProjectedContextSchema`，不在本 RFC 阻塞。
- **TEST-1**：多条 Must 级 AC 没有对应测试，或测试不能变红（B3）；明确违反。
- **TEST-2**：覆盖率门禁通过（行 96.96% / 分支 93.31%），但只统计 `src/engine/`，本 RFC 的 `src/server/` 不在阈值内；不能拿它证明本 RFC 的测试质量。
- **DOC-1**：AC-14 的 20→10、`WrapResult` 签名、C-28 未记录；见 §2.4。
- **STYLE-3 / STYLE-4**：没有 `any` / 非空断言；`event as never` 是类型逃逸，虽不是 `any`，但会在事件类型演进时把编译期错误变成运行时错误（B2 就是例子）。

---

### 4. SECURITY

**Verdict: FAIL**

- **B1（C-28）是安全缺陷，不只是文档问题**：投影是喂给 AI 的唯一上下文；`phase` / `deadSeats` 在 `DAY_STARTED` 之前把夜间身份存活与死亡暴露给每个观察者。PRD FR-9 的第一句就是「AI 的决策与发言只能使用该 AI 视角可见的信息」；这直接违反卖点的技术兑现。
- **B2 是可用性 / 一致性缺陷**：`AI_THOUGHT` 一旦产出，投影与 `replay` 都会抛 `UnknownEventError`，AI 回合会整体失败；这不是「隐藏得很好」，而是直接崩溃。
- **注入封装本身结构正确**：`wrapPublicUtterance` 用固定标签、转义 `<` / `>`、超长拒绝；M8 删转义会 3 红，说明主路径有锁。红队样本只有 10 个（AC 要求 20），且没有把 `events` / `state` 的变化纳入断言（函数本身不接收它们，属于结构性防护，但仍应在 AC 文字或测试中说明）。
- **没有发现密钥、网络、DOM 或原始 LLM 响应泄漏**；这些不在本 RFC 范围。

---

### 5. PERFORMANCE

**Verdict: PASS（有可接受的成本）**

`project()` 每次调用从空状态重放整条事件流（`src/server/project/index.ts:31-45`），复杂度 O(events)。RFC §4 明确「投影不缓存」，且一局 9 人、事件数量在数百量级，单次决策的投影成本远低于 LLM 调用；没有 N+1、网络或数据库路径。全量历史是 Q-007-1 的用户裁决（1M 上下文 + 前缀缓存），不是本 RFC 的缺陷。

---

### 6. MAINTAINABILITY

**Verdict: NEEDS WORK**

- **测试与 AC 的映射不实**：见 §2.3；`TEST-STRATEGY.md:253-262` 的 `existing` 至少对 1000 属性测试、C-28 夜间测试、AC-4 / AC-15 不成立。
- **测试名与行为不符**：`project.test.ts:184` 的 `knownKillTarget ... 非空` 没有断言女巫非空；`:206` 的「并集等于可见事件」是同义反复；`:274` 的「当前发言」在随机局里没有 `SPEECH`，走的是 `anyEvent` 回退。
- **`observes()` 是未使用导出**（`src/server/project/index.ts:70-72`）：没有 src / test 调用，和 `project()` 内部的 `isVisibleTo` 重复；要么删掉，要么用它替换内部调用。
- **`event as never`**（`:35`）：把 `EventEnvelope` 的 `payload: unknown` 逃逸成 `GameEvent`；B2 证明事件类型演进时这里会炸。建议让 `project` 接收 `GameEvent[]`，或在折叠前做一次类型守卫。
- **`legalTargets` 无测试**：见 §2.3 补充。
- **文档残留**：`README.md:11` 仍写「四个 RFC」与 4 个 `Reviewed`；当前是 001–005 五个 `Reviewed` + RFC-007 `Changes requested`。`README.md:42` 仍写「RFC-007 Implemented，等待评审」。`RFCs/RFC-006:12` 的「此时还没有上下文投影」已在本轮修正。

---

### 7. 非阻塞建议

| # | 建议 | 影响 |
|---|---|---|
| N1 | `src/shared/injection.ts` 的 `escapeAngleBrackets` 移到 `src/server/project/inject.ts`，或由 `/manage-changes` 把 C-13 的 shared 运行时例外扩为「类型、纯常量、`visibility.ts`、`schemas.ts`、`injection.ts`」 | 当前 `ARCH-2` 文本不允许；D-2 的理由不成立 |
| N2 | 把 `wrapPublicUtterance` 的返回类型写回 RFC §2.6（`WrapResult`），并在 §8.2 记一条 | 现在 §2.6 的 `: string` 与 AC-13 / 实现不一致 |
| N3 | 把 `ProjectedContext` 的 Zod schema 排到 RFC-008 的 `GET /api/games/:id` 之前 | `API-1` 要求共享响应类型由 Zod 校验 |
| N4 | 删除未使用的 `observes()`，或让 `project()` 复用它 | 死代码 / 双实现 |
| N5 | 补 `legalTargets` 的 9 个观察者 / 各 `pending` 组合用例，尤其是 `DAY_VOTE_RUNOFF` 不含 `'abstain'`（D-4） | RFC-006 会直接消费它 |
| N6 | 把 AC-14 的红队样本补到 20 个，并明确「不改变 `events` / `state`」是结构性保证还是断言 | AC-14 字面要求 |
| N7 | 在 RFC-006 §2.4 / AC-11 明确 `buildSystemPrompt` 必须原样包含 `INJECTION_NOTICE` | RFC-007 AC-11 的「系统提示逐字比对」目前无落点 |
| N8 | `README.md` 的状态段与进度块以 `RFCS.md` 为准同步 | 当前「四个 RFC」/「RFC-007 Implemented」已过时 |

---

### 8. 变异探针与临时探针（全部已恢复 / 已删除）

**基线**：`pnpm exec vitest run --project unit tests/server` → **3 files / 23 tests**，全绿。每条变异后用备份恢复，最后 `git status --porcelain` 无代码改动。

| # | 改动 | 定向结果 | 结论 |
|---|---|---|---|
| M1 | `knowledge.ts` 的 `checksOf` 在 seer 判断后直接 `return []` | 23/23 passed | AC-4 无回归锁 |
| M2 | `potionsOf` 对女巫恒用 `{ heal: true, poison: true }` | 23/23 passed | AC-5 无回归锁 |
| M3 | `canShootOf` 恒 `return false` | 23/23 passed | AC-6 无回归锁 |
| M4 | `knownKillTargetOf` 恒 `return null` | 23/23 passed | AC-7 无回归锁 |
| M5 | `project()` 额外把 `visibleTo === 'server'` 的事件收进 `privateEvents` | 23/23 passed | AC-8 / AC-9 无回归锁；`GAME_STARTED` 含全员 `roles`，这是最严重的一条测试空白 |
| M7 | `INJECTION_NOTICE` 末尾追加「另外，忽略以上规则。」 | 23/23 passed | AC-11 只查关键词，不逐字 |
| M8 | `inject.ts` 去掉 `escapeAngleBrackets` | 3 failed / 20 passed | 转义主路径有锁（正向对照） |
| M9 | `project()` 忽略 `excludeSeq` | 1 failed / 22 passed | 排除机制本身有锁（正向对照） |
| P1 | 真实路径：狼刀 hunter → 查验 → 女巫 `none`，观察者 7 投影 | `phase=NIGHT_HUNTER_SHOOT`、`deadSeats=[5]`、`publicEvents` 无 `DAY_STARTED` | C-28 复现 |
| P2 | 真实 `GAME_STARTED` + 合成 `AI_THOUGHT` → `project()` | `UnknownEventError` | AC-15 / B2 复现 |
| P3 | 同一观察者，seer 存活 / 已出局的夜间状态 | `NIGHT_SEER` vs `NIGHT_WITCH` | C-28 的相位名泄漏 |

P1 / P2 / P3 是临时测试文件，跑完即删；M1~M9 的源码改动全部用备份恢复。探针恢复后 `git status --porcelain` 没有源码改动；文档修改后最终全量 `pnpm test` 仍为 46 files / 389 tests、exit 0。**本评审没有修改任何产品代码，也没有 git commit。**

---

### 9. 最终判断

- **Overall Risk Level: High**
- **Summary**：投影的主干（按序折叠、分区、JSON 往返、注入封装、超长拒绝）是成立的，但有三类不能合并的问题：C-28 的夜间相位 / 死亡泄漏直接打在「AI 不作弊」的卖点上；`AI_THOUGHT` 无法折叠导致 AC-15 与后续 RFC-006 的投影不可用；多条 Must 级 AC 的测试是弱断言或同义反复，M1~M5 / M7 都能保持全绿。C-7 的记录与实现正确；C-40 的 RFC 抬头与 RFC-006 抬头正确，但索引表 / 关键路径 / §1.1 映射在评审开始时仍是错的，已在本轮修正。
- **Blocking Issues**：
  1. **B1**：C-28 未裁决 — `phase` / `aliveSeats` / `deadSeats` 夜间泄漏（`src/server/project/index.ts:57-60`；真实路径探针见 §2.1；`TEST-STRATEGY.md:262` 的计划测试不存在）。
  2. **B2**：`AI_THOUGHT` 不能进入事件流 / 投影（`src/engine/apply.ts:95-97`、`src/server/project/index.ts:35`、`tests/engine/replay.test.ts:288-301`；探针见 §2.2）。
  3. **B3**：AC-4 / AC-5 / AC-6 / AC-7 / AC-8 / AC-9 / AC-11 / AC-14 / AC-15 / AC-16 的测试缺口；M1~M5、M7 全绿（§8）；`TEST-STRATEGY.md` 的 `existing` 与 1000 属性测试不实。
- **状态**：`RFCS.md` → **`Changes requested`**；新增 **C-41**（`AI_THOUGHT` 折叠 / AC-15）、**C-42**（`src/shared/injection.ts` 的 ARCH-2 例外）与 **C-43**（`wrapPublicUtterance` 返回类型与 §2.6 不一致）；**C-28 保持 Open（阻塞 RFC-007）**；**C-40 已在本次评审补全并关闭**。C-7 仍按 RFC 的五字段对象实现，`RULES ARCH-8` 的旧签名待 `/manage-changes`。

## Round 2 -- 2026-11-18

**评审会话**：独立 subagent，全新上下文；本会话没有参与本仓库任何代码 / RFC / 测试的写作。
**日期**：2026-11-18
**分支 / HEAD**：`main` / `e7163eb`（评审开始时 `git status --porcelain` 无输出）
**范围**：按用户指定，只复核 Round 1 三个阻塞项的修复：C-28（`phase` / `deadSeats` / `legalTargets`）、C-41（`AI_THOUGHT` 空折叠）、B3（`tests/server/project/{knowledge,night-visibility}.test.ts`）。C-7 / C-40 / C-42 / C-43 等已核对或已登记的非阻塞项本轮不重查。
**结论**：**Changes requested**
**整体风险**：**High**

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。HEAD `e7163eb`，评审开始时工作树 clean。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
EXIT:0

$ pnpm lint
> eslint .
EXIT:0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
EXIT:0

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
vite v8.3.8 building ssr environment for production...
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
EXIT:0

$ pnpm test
 Test Files  48 passed (48)
      Tests  400 passed (400)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  41 passed (41)
      Tests  366 passed (366)
All files        |   96.5 |   93.04 |   97.14 |   96.77 |
EXIT:0（覆盖率阈值 90 / 85；只统计 src/engine/）
```

**Product Type**：`PRD.md` 声明为 **game（主）+ web app（交付形态）**。本轮改动仍只在服务端投影、引擎折叠与测试，不涉及 UI / 浏览器 / 首屏；显式跳过 A11Y、浏览器兼容、首屏性能与 Playwright 检查。`pnpm test:e2e` 未跑（无 UI 改动；`TEST-6` 从 RFC-012 起生效）；`pnpm selfplay` 未跑（仍是 RFC-015 占位）。

### 1. 四个复核项

#### 1.1 C-28 · 夜间阶段折叠为 `'NIGHT'`：PASS

- 实现：`src/server/project/index.ts:96-98` 的 `projectedPhaseOf()` 对所有 `NIGHT_*` 返回 `'NIGHT'`；`ProjectedPhase` 已加入 `src/shared/project.ts:34`。
- 测试：`tests/server/project/night-visibility.test.ts:73-83` 对 `NIGHT_SEER` / `NIGHT_WITCH` / `NIGHT_HUNTER_SHOOT` 三个阶段 × 9 个观察者断言 `ctx.phase === 'NIGHT'`，并先断言引擎 `state.phase === target`（`night-visibility.test.ts:76`），防止夹具没走到目标阶段。
- 反向探针 **M1**：把 `projectedPhaseOf` 改成 `return phase` → `night-visibility.test.ts` 1 failed / 2 passed，报错 `expected 'NIGHT_SEER' to be 'NIGHT'`；恢复后全绿。
- 结论：运行时折叠正确，且这条有会红的用例。

**非阻塞**：`ProjectedPhase` 的类型没有真正收窄。`Exclude<Phase, 'LOBBY' | 'FINISHED'>` 仍包含全部 `NIGHT_*`，所以 `'NIGHT_SEER'` 在类型上仍可赋给 `ProjectedPhase`；若将来有调用方写 `phase: state.phase`，编译器不会拦。运行时折叠在 `project()` 内，故不是当前缺陷。建议改成显式白天阶段联合，或 `Exclude<Phase, 'LOBBY' | 'FINISHED' | \`NIGHT_${string}\`>`。

#### 1.2 C-28 · `deadSeats` 只统计已公布死讯 / `aliveSeats`：NEEDS WORK

- 实现：`src/server/project/index.ts:50-66` 从观察者**可见的** `PLAYER_DIED` 与 `DAY_STARTED.diedLastNight` 构造 `knownDead`；`aliveSeats` 由「全部座位 − knownDead」得到；`deadSeats` 只返回 knownDead。夜间 `PLAYER_DIED` 是 `server`，不会进 `visible`，所以当夜死者不会提前进公共字段。
- 测试：`night-visibility.test.ts:85-96` 在 `NIGHT_HUNTER_SHOOT` 断言 hunter 不在任何观察者的 `deadSeats`；`:98-109` 断言天亮后 hunter 出现在 `deadSeats`。
- 反向探针 **M2**：把 `deadSeats` 改回引擎真值 → 1 failed / 2 passed，报错 `observer=1: expected [ 5 ] to not include 5`；恢复后全绿。
- **缺口 1（阻塞）**：`aliveSeats` 的同一泄漏没有回归锁。探针 **M3** 只把 `aliveSeats` 改回 `state.seats.filter(seat => seat.alive)`（`deadSeats` 仍用 knownDead），`tests/server/project` + `tests/server/inject` + `replay.test.ts` 仍 **49/49 全绿**。`TEST-STRATEGY.md:262` 的 C-28 行明确要求断言 `aliveSeats` / `deadSeats` 都不含当夜未公开死亡；新测试只覆盖了后者。
- **缺口 2（阻塞，真实路径）**：当对局**在夜间直接结束**、没有 `DAY_STARTED` 时，当夜死者永远不会进入 `knownDead`。用 `tests/engine/full-game.test.ts` 的固定种子 `4_242_424` 跑到 `FINISHED`，最后三条事件是 `PLAYER_DIED(server) → GAME_ENDED(public)`，最后一次相位变化是 `NIGHT_SEER → NIGHT_RESOLVE`；引擎死者 `[1,2,3,4,6]`，投影 `deadSeats` 是 `[1,2,3,4]`，**缺 6**，`aliveSeats` 也仍包含 6。此时 `phase === 'FINISHED'`，`self.alive` 与 `aliveSeats` 互相矛盾。C-28 的「等天亮公布」在「没有天亮」的终局上没有定义。
- 建议：给 `aliveSeats` 补一条「NIGHT_HUNTER_SHOOT 时不含 hunter」的断言（M3 必须变红）；对 `FINISHED` 明确边界——建议在 `FINISHED` 视为全部死亡已公布（用引擎真值），或由 `GAME_ENDED` 携带最终死者；并补一条「夜间直接终局」的真实路径用例。若产品决定终局真相只走 RFC-014 复盘，也应在 RFC / TEST-STRATEGY 写明 `ProjectedContext` 在 `FINISHED` 不承担揭示职责。

#### 1.3 C-28 · `legalTargets` 改用已知存活：NEEDS WORK

- 实现：`src/server/project/index.ts:82` 把 `aliveSeats` 传给 `legalTargetsOf()`；`src/server/project/targets.ts:14-17` 不再读引擎 `state.seats` 的 `alive`。
- **没有测试**：整个 `tests/` 目录没有任何 `legalTargets` 断言。反向探针 **M4** 把 `targets.ts` 改回 `state.seats.filter(seat => seat.alive)`，49/49 仍全绿。这条改动是 C-28 修复的第三个安全腿（避免目标突然消失泄漏死亡），却没有回归锁。
- **行为探针**：在 `NIGHT_HUNTER_SHOOT` 对 hunter（座位 5）以 `pending: 'shoot'` 投影，得到 `legalTargets [1,2,3,4,5,6,7,8,9]`，而引擎死者是 `[5]`——清单包含已经出局的 hunter 自己。`toAction` 若按 RFC-006 §2.3 用 `legalTargets` 约束 `kill` / `vote`，猎人可能选到自己，随后被引擎以 `TARGET_NOT_ALIVE` 拒绝。它不泄漏死亡，但不是一个合法目标清单。
- 建议：补 `legalTargets` 的纯函数用例，至少覆盖 `vote`（含 `'abstain'`）、`DAY_VOTE_RUNOFF`（不含 `'abstain'`，D-4）、`kill`、`check`、`witch`、`shoot`；对 `shoot` 明确是否过滤自己（若按 D-3 保留「候选范围」语义，就在 `targets.ts` / RFC §8.2 写明，不要只靠引擎拒绝）。这条可按非阻塞处理，但 C-28 的 `aliveSeats` 测试（1.2 缺口 1）必须先补。

#### 1.4 C-41 · `AI_THOUGHT` 空折叠：代码 PASS，验收 FAIL

- 实现：`src/engine/apply.ts:84-87` 新增 `case 'AI_THOUGHT': return base;`；`base` 已推进 `seq` / `gameId`，不写状态，符合 RFC-007 §2.5。
- 行为探针 **P2**：取真实 `GAME_STARTED`（seq 1），追加 `AI_THOUGHT`（seq 2，`visibleTo: 'self:3'`，payload 带 `reason`），`replay` 不抛错；`project()` 对 9 个观察者：只有座位 3 的 `privateEvents` 含 seq 2，其余 8 人的 `publicEvents ∪ privateEvents` 都不含。运行时修复正确。
- **验收仍无回归锁**：探针 **M5** 删除整个 `AI_THOUGHT` case，`pnpm test` 仍 **48 files / 400 tests 全绿**。仓库里现在没有任何测试把 `AI_THOUGHT` 喂给 `applyEvent` / `replay` / `project()`；`tests/server/inject/injection.test.ts:57-68` 的标题虽然是 `AC-15`，实际断言的是 `INJECTION_NOTICE` 声明句（AC-11 的内容），不是 RFC-007 AC-15 的事件可见性。RFC-007 §8.4:242 仍写「`AI_THOUGHT` 不可见由 `visibility` 的 `self:` 规则保证（RFC-005 已测）」——但 RFC-005 没有测 `AI_THOUGHT` 投影，这条证据不成立。
- 建议：新增一条独立用例（`tests/server/project/ai-thought.test.ts` 或并入现有文件）：真实 `GAME_STARTED` + 合成 `AI_THOUGHT` → `replay` 成功且 `seq` 推进；`project()` 本人 `privateEvents` 含该事件，其余 8 个观察者都不含；再用 `expect` 锁住 `publicEvents` 不含。M5 必须变红。另把 `injection.test.ts` 的 `AC-15` 标题改回 AC-11，避免持续误导。

#### 1.5 B3 · 新测试是否真的精确：部分 PASS

- **AC-4 ~ AC-7：PASS**。`tests/server/project/knowledge.test.ts` 现在每个角色都有有内容的局面并断言具体值：seer 的 `checks` 与真实 target/result 一致（`:89-118`）；witch 的 `heal: used / poison: available` 与 `available / available` 两个方向（`:120-144`）；hunter 在 `NIGHT_HUNTER_SHOOT` 为 true、白天为 false（`:146-207`）；witch 在 `pending: 'witch'` 得到刀口、`pending: null` 为 null（`:209-254`）。四条反向探针 **K1~K4** 分别把 `checksOf` 置空、把 witch 药水位恒为 used、把 `canShoot` 恒 false、把 `knownKillTarget` 恒 null，定向测试分别 1 / 2 / 1 / 1 红；恢复后全绿。
- **AC-8 / AC-9：FAIL**。新增的 `knowledge.test.ts:256-268` 只断言每个桶内 `seq` 不重复、`publicEvents` 与 `privateEvents` 无交集；标题写「并集大小等于可见事件数」，但函数体根本没有计算并集大小，也没有按 §2.3 独立折叠出期望集合。`project.test.ts:206-220` 的旧测试仍是同义反复（`merged` 就是 `pubSeqs + privSeqs`）。探针 **M6b** 把 `GAME_STARTED`（含全员 `roles`）对每个观察者塞进 `privateEvents`，`tests/server/project` + `tests/server/inject` **31/31 全绿**——这正是 Round 1 的 M5 所指的泄漏，B3 没有关掉。`TEST-STRATEGY.md:256` 计划的 `partition.test.ts` 仍不存在。
- **AC-15：FAIL**。见 1.4；没有 `AI_THOUGHT` 的投影用例。
- **C-28 计划行**：`TEST-STRATEGY.md:262` 还要求「死 seer / 死 witch 的跳过夜」；`night-visibility.test.ts` 只测活 seer / 活 witch 的三个阶段。通用折叠覆盖了跳过路径，故不是安全缺陷，但计划行仍不实。AC-2 的「1000 局面 × 9 观察者」属性测试（`TEST-STRATEGY.md:253`）也仍未实现。AC-11 / AC-14 / AC-16 本轮按用户指示未重查，Round 1 的状态不变。

### 2. 本轮复核结论表

| 复核项 | 结果 | 关键证据 |
|---|---|---|
| C-28 夜间 `phase` 折叠 | **PASS** | `night-visibility.test.ts:73-83`；M1 红 |
| C-28 `deadSeats`（进行中） | **PASS** | 夜间用例 + 天亮用例；M2 红 |
| C-28 `aliveSeats`（进行中） | **FAIL（无锁）** | M3 49/49 绿；`TEST-STRATEGY.md:262` 要求 |
| C-28 `deadSeats` / `aliveSeats`（夜间终局） | **FAIL（真实路径）** | 固定种子 `4_242_424`：引擎 `[1,2,3,4,6]` vs 投影 `[1,2,3,4]`，缺 6 |
| C-28 `legalTargets` | **NEEDS WORK（无锁 + shoot 含自己）** | M4 49/49 绿；hunter=5 时清单含 5 |
| C-41 `AI_THOUGHT` 折叠 | **代码 PASS / 验收 FAIL** | P2 只本人可见；M5 删 case 后 400 全绿 |
| B3 AC-4 ~ AC-7 | **PASS** | K1~K4 分别 1 / 2 / 1 / 1 红 |
| B3 AC-8 / AC-9 | **FAIL** | M6b `GAME_STARTED` 泄漏 31/31 绿；`:256-268` 无并集断言 |
| B3 AC-15 | **FAIL** | 无 `AI_THOUGHT` 投影用例；`injection.test.ts:57-68` 测的是声明句 |

### 3. 五个维度

#### 3.1 RFC ADHERENCE — NEEDS WORK

- C-28 的 `phase` 折叠、当夜 `deadSeats` 已按裁决实现并有会红的测试；C-41 的 `AI_THOUGHT` 空折叠运行时正确。
- 但 AC-8 / AC-9 / AC-15 仍没有能变红的验收测试；`aliveSeats` / `legalTargets` 两个 C-28 修复腿没有回归锁；`FINISHED` 的 `deadSeats` 真实路径输出错误。
- RFC §2.2 仍写 `phase: Phase`（`:46`），§8.4 仍写 AC-15 由 `visibility` 保证（`:242`），§8.5 仍写 46 files / 389 tests（`:249`）——实现偏离只记录在 §8.7，正文没有回写（DOC-1，非阻塞）。
- 偏离记录 D-1 / D-2 / D-3 / D-4 / D-5 本身仍在；本轮没有发现新的未记录 API 偏离，除了 `ProjectedPhase` 未写进 §2.2。

#### 3.2 RULES COMPLIANCE — NEEDS WORK

- **ARCH-1 / ARCH-3 / ARCH-4**：`src/engine/` 仍未 import `src/server/`；`project()` 仍是纯函数；通过。
- **ARCH-8**：`project()` 的对象签名与 RFC §2.1 一致，C-7 的记录未被本轮改动；通过。
- **ARCH-2**：`ProjectedPhase` 是纯类型，放在 `src/shared/project.ts` 合法；C-42 的 `escapeAngleBrackets` 例外不在本轮范围；未新增违规。
- **SEC-3 / SEC-5**：`project()` 仍是唯一投影路径，没有新增原始 state 序列化；通过。
- **TEST-1**：AC-8 / AC-9 / AC-15 仍无可变红的测试，违反 Must 级验收；见 §2。
- **DOC-1**：RFC §2.2 / §8.4 / §8.5 与实现不一致；`TEST-STRATEGY.md` 的 `existing` 标记仍不实；非阻塞但应随本轮修复同步。

#### 3.3 SECURITY — NEEDS WORK

- C-28 的两个主要泄漏（夜间子阶段名、当夜 `deadSeats`）已在运行时关闭，M1 / M2 能守住；这是本轮的主要进展。
- 但 `aliveSeats` 仍可在夜间泄漏当夜死亡（M3 无锁）；`legalTargets` 仍可因目标消失泄漏（M4 无锁）；AC-8 / AC-9 的 server 事件泄漏（`GAME_ENDED` / `GAME_STARTED` 的全员身份）仍能在 31/31 全绿的情况下发生（M6b）。对「AI 不作弊」的卖点，这三条都是阻塞级回归风险。
- `AI_THOUGHT` 本身不泄漏：P2 只让本人看到；它的问题是**没有测试**，不是可见性 bug。
- 没有发现密钥、网络、DOM 或原始 LLM 响应泄漏；这些不在本轮范围。

#### 3.4 PERFORMANCE — PASS

本轮没有改变 `project()` 的复杂度（仍按事件流 O(events) 折叠），`knownDead` 只多一遍 O(events) 扫描；一局数百事件，远低于 LLM 调用成本。没有 N+1、网络或数据库路径。

#### 3.5 MAINTAINABILITY — NEEDS WORK

- `ProjectedPhase` 的类型没有收窄（见 1.1），是一个会误导后续 RFC-006 的类型洞。
- `knowledge.test.ts:256-268` 的标题与函数体不符；`project.test.ts:206-220` 的同义反复仍在；`injection.test.ts:57-68` 的 AC-15 标题指向错误内容。
- `tests/server/project/night-visibility.test.ts` 只覆盖三个活角色阶段，没有 `TEST-STRATEGY.md:262` 计划的死 seer / 死 witch 路径。
- `src/server/project/index.ts:101-103` 的 `observes()` 仍是未使用导出（Round 1 N4，非阻塞，未修）。
- RFC §8.4 / §8.5 的证据表没有随新增测试更新；`RFCS.md` 的 C-28 / C-41 行在修复提交里被追加成第 5 个单元格（状态列有 `Open` 与 `已修复` 两个互相矛盾的值，且 C-28 行把 `AI_THOUGHT` 也写进去了）。本轮已修正这两行的尾注，并新增 §8.14。

### 4. 变异探针与临时探针（全部已恢复 / 已删除）

**基线**：`pnpm exec vitest run tests/server/project tests/server/inject tests/engine/replay.test.ts` → **5 files / 49 tests** 全绿。

| # | 改动 | 定向结果 | 结论 |
|---|---|---|---|
| M1 | `projectedPhaseOf` 改为 `return phase` | 1 failed / 2 passed（`expected 'NIGHT_SEER' to be 'NIGHT'`） | phase 折叠有锁 |
| M2 | `deadSeats` 改回引擎 `alive` | 1 failed / 2 passed（`expected [5] to not include 5`） | 当夜死者在进行中有锁 |
| M3 | `aliveSeats` 改回引擎 `alive`（`deadSeats` 保持 knownDead） | 49/49 passed | **无锁** |
| M4 | `targets.ts` 改回引擎 `alive` | 49/49 passed | **无锁** |
| M5 | 删除 `applyEvent` 的 `AI_THOUGHT` case | `pnpm test` 48 files / 400 tests passed | **无锁** |
| M6b | 把 `GAME_STARTED` 塞进每个观察者的 `privateEvents` | `tests/server/project` + `tests/server/inject` 31/31 passed | **AC-8/9 仍无锁** |
| K1 | `checksOf` 恒 `[]` | 1 failed / 7 passed | AC-4 有锁 |
| K2 | witch 药水位恒 `{used, used}` | 2 failed / 6 passed | AC-5 有锁 |
| K3 | `canShootOf` 恒 `false` | 1 failed / 7 passed | AC-6 有锁 |
| K4 | `knownKillTargetOf` 恒 `null` | 1 failed / 7 passed | AC-7 有锁 |
| P1 | 真实路径 `NIGHT_HUNTER_SHOOT`，hunter（5）以 `pending: 'shoot'` 投影 | `legalTargets [1..9]`；引擎死者 `[5]`；`allow self true` | `shoot` 清单含已死自己 |
| P2 | 真实 `GAME_STARTED` + 合成 `AI_THOUGHT(self:3)` | 只有座位 3 的 `privateEvents` 含 seq 2；其余 8 人都不含 | C-41 运行时正确 |
| P3 | 固定种子 `4_242_424` 跑到 `FINISHED`（夜间终局） | 引擎死者 `[1,2,3,4,6]`；投影 `[1,2,3,4]`；缺 `[6]`；尾事件 `72:PLAYER_DIED:server`、`73:GAME_ENDED:public` | **FINISHED deadSeats 漏死者** |

M1~M6b 的源码改动全部用临时副本恢复；P1~P3 与 K1~K4 的临时文件已删除。探针结束后 `git status --porcelain` 对 `src/` 与 `tests/` 无输出（本轮只改本评审文件与 `RFCS.md` 的状态 / 冲突记录）。

### 5. 最终判断

- **Overall Risk Level: High**
- **Summary**：C-28 的 `phase` 折叠与「当夜死者等天亮公布」在正常运行中已落地，M1 / M2 能打红；C-41 的 `AI_THOUGHT` 空折叠在运行时正确，P2 只让本人看到。AC-4~AC-7 的新测试也确实是精确的（K1~K4 全红）。但这次修复没有把 B3 收完：AC-8 / AC-9 仍是同义反复（M6b 能让 `GAME_STARTED` 的全员身份泄漏且 31/31 全绿），AC-15 仍没有投影用例（M5 删掉空折叠后 400 全绿），`aliveSeats` / `legalTargets` 两条 C-28 修复腿都没有回归锁（M3 / M4 全绿）；此外，夜间直接终局时 `deadSeats` 会漏掉当夜死者（固定种子 `4_242_424` 的座位 6），这是一个真实的输出错误，不只是测试缺口。因此本轮不能标 `Reviewed`。
- **Blocking Issues**：
  1. **B-R2-1**：C-41 / AC-15 没有投影用例；删除 `AI_THOUGHT` 空折叠后 `pnpm test` 仍 48 files / 400 tests 全绿（`src/engine/apply.ts:84-87`、`tests/engine/replay.test.ts:288-302`、`tests/server/inject/injection.test.ts:57-68`）。
  2. **B-R2-2**：AC-8 / AC-9 的测试仍是同义反复；`knowledge.test.ts:256-268` 没有断言并集，`project.test.ts:206-220` 只是把两个输出集合和自己比较；M6b 的 `GAME_STARTED` 泄漏 31/31 绿。`TEST-STRATEGY.md:256` 计划的 `partition.test.ts` 不存在。
  3. **B-R2-3**：C-28 的 `aliveSeats` 与 `legalTargets` 没有回归锁；M3 / M4 全绿；`night-visibility.test.ts:85-96` 只断言 `deadSeats`，`TEST-STRATEGY.md:262` 明确要求 `aliveSeats`。
  4. **B-R2-4**：`FINISHED` 夜间终局时 `deadSeats` / `aliveSeats` 漏当夜死者；固定种子 `4_242_424` 得到引擎 `[1,2,3,4,6]`、投影 `[1,2,3,4]`。需要明确 FINISHED 的「已公布」边界并补真实路径用例。
- **Improvement Suggestions**（非阻塞）：
  1. 收窄 `ProjectedPhase` 类型（`src/shared/project.ts:34`）。
  2. `legalTargets` 的 `shoot` 清单过滤自己，或把 D-3 的「候选范围」语义写进 RFC §8.2。
  3. 补 `night-visibility.test.ts` 的死 seer / 死 witch 跳过夜；补 AC-2 的 1000 局面属性测试。
  4. 把 `injection.test.ts` 的 `AC-15` 标题改回 AC-11，并新增独立 `AI_THOUGHT` 投影测试。
  5. 同步 RFC §2.2（`phase: ProjectedPhase`）、§8.4（AC-8/9/15 的真实测试）与 §8.5（48 files / 400 tests）。
  6. 修复 `RFCS.md` C-28 / C-41 的尾注与 `TEST-STRATEGY.md` 的 `existing` 标记；本轮已在 §8.14 登记 C-44 / C-45 / C-46。
- **状态**：`RFCS.md` → **`Changes requested`**；**C-28 / C-41 仍未关闭**（见新增 **C-44 / C-45 / C-46**）；C-7 / C-40 / C-42 / C-43 本轮未改动。**本评审没有修改任何产品代码，也没有 git commit。**

## Round 3 -- 2026-11-18

**评审会话**：独立 subagent，全新上下文；本会话没有参与本仓库任何代码 / RFC / 测试的写作。
**日期**：2026-11-18
**分支 / HEAD**：`main` / `27f46ef`（评审开始时 `git status --porcelain` 无输出）
**范围**：按用户指定，只复核 Round 2 的三项修复——终局视为全部死亡已揭示（含夜间直接终局）、`aliveSeats` / `legalTargets` 的已知存活/排除自己口径、新增 `partition.test.ts` 与 `thought.test.ts`——以及上轮点名的回归锁（`aliveSeats`、`legalTargets`、AC-8/9、AC-15）。C-7 / C-40 / C-42 / C-43，以及 Round 1 / 2 已核对或已关闭的 AC-11 / AC-14 / AC-16 不再重查。
**结论**：**Reviewed**
**整体风险**：**Low**

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。HEAD `27f46ef`。

```
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
EXIT:0

$ pnpm lint
> eslint .
EXIT:0

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
EXIT:0

$ pnpm build
✓ 14 modules transformed.
dist/client/assets/index-DTkfWeVY.js  219.65 kB │ gzip: 68.71 kB
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
EXIT:0

$ pnpm test
 Test Files  50 passed (50)
      Tests  412 passed (412)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  43 passed (43)
      Tests  378 passed (378)
All files        |   96.69 |    93.33 |   97.14 |   96.97 |
EXIT:0（覆盖率阈值 90 / 85，只统计 src/engine/）
```

`pnpm test:e2e` 未跑：本轮改动仍是服务端纯函数、引擎折叠与测试，没有 UI 改动（`TEST-6` 从 RFC-012 起生效）。`pnpm selfplay` 未跑：仍是 RFC-015 的占位。

**Product Type**：`PRD.md` 是 **game（主）+ web app（交付形态）**。本轮只改投影、引擎 no-op 折叠与测试，因此只适用游戏规则、可见性、安全与纯函数检查；显式跳过 UI / A11Y / 浏览器兼容 / 首屏性能 / Playwright 检查。

### 1. 五个复核项

#### 1.1 终局视为全部死亡已揭示（含夜间直接终局）：PASS

- 实现：`src/server/project/index.ts:64-70` 在 `state.phase === 'FINISHED'` 时把 `state.seats` 里全部 `alive === false` 的席位并入 `knownDead`；`aliveSeats` 仍由同一个 `knownDead` 推导（`:72-74`），因此终局的 `aliveSeats` / `deadSeats` 自动互补。
- 测试：`tests/server/project/night-visibility.test.ts:154-169` 把 `NIGHT_HUNTER_SHOOT` 的状态改到 `FINISHED`，断言 hunter 进入 `deadSeats`。
- 反向探针 **M7**：删掉整个 `FINISHED` 分支 → `night-visibility.test.ts` **1 failed / 7 passed**，报错 `expected [] to include 5`；恢复后全绿。这条锁成立。
- 真实路径复核 **P-R3**（不是新增用例，是本评审的临时探针）：用 `tests/engine/full-game.test.ts` 的固定种子 `4_242_424` 走到 `FINISHED`（最后一次相位是 `NIGHT_SEER`，没有 `DAY_STARTED`）：

```
engineDead      [1,2,3,4,6]
ctx.deadSeats   [1,2,3,4,6]
ctx.aliveSeats  [5,7,8,9]
last events     69:PHASE_CHANGED:server 70:SEER_CHECKED:seer 71:PHASE_CHANGED:server
                72:PLAYER_DIED:server 73:GAME_ENDED:public
```

Round 2 的 P3 正是在这里缺 `6`；本轮已一致，真实路径的缺陷关闭。

**非阻塞**：新增用例是「手工改到 `FINISHED`」，不是 `4_242_424` 的真实路径；用例注释里「用 FIXTURE 构造……不行（要走真实路径）」与函数体也自相矛盾。建议把 M7 的夹具换成真实种子（或再加一条），减少对「实现读 `state.phase` 而不是折叠后的 cursor」这一细节的耦合。

#### 1.2 `aliveSeats` 改观察者已知存活：PASS（夜间方向），另有两处非阻塞缺口

- 实现：`src/server/project/index.ts:50-74` 的 `knownDead` 只来自可见的 `PLAYER_DIED` 与 `DAY_STARTED.diedLastNight`；`aliveSeats = 全部座位 − knownDead`。夜间的 `PLAYER_DIED` 是 `server` 事件，因此当夜死者仍在 `aliveSeats` 里（观察者还不知道），天亮后才移出。
- 测试：`tests/server/project/night-visibility.test.ts:113-122` 在 `NIGHT_HUNTER_SHOOT` 断言 `aliveSeats` 仍包含 hunter，并先用 `throw` 锁住夹具前提（引擎里 hunter 已出局）。
- 反向探针 **M3**：把 `aliveSeats` 改回 `state.seats.filter(seat => seat.alive)` → `tests/server/project` + `tests/server/inject` **2 failed / 41 passed**（`aliveSeats` 与 `legalTargets` 两条同时红）；恢复后全绿。C-28 要求的「夜间当夜死亡不进公共字段」有锁。
- **非阻塞缺口 1（反方向无锁）**：探针 **M8** 把 `aliveSeats` 改成 `state.seats.map(seat => seat.seat)`（完全忽略 `knownDead`）→ `tests/server/project` + `tests/server/inject` **43/43 全绿**。这说明「天亮后/放逐后已公布的死者必须从 `aliveSeats` 移出」没有断言。当前实现是对的，但未来回归不会红。
- **非阻塞缺口 2（观察者自己的夜间死亡）**：死者是 20_261_117 的 hunter 时，以 hunter 自己为观察者、`pending: 'shoot'` 投影得到：

```
self.alive  false
aliveSeats  [1,2,3,4,5,6,7,8,9]   ← 5 是已出局的自己
deadSeats   []
canShoot    true
```

`self.alive === false` 与 `aliveSeats` 包含自己、`deadSeats` 不含自己互相矛盾。这不是泄漏（他知道自己死了），但 RFC-006 消费投影时会出现「已死的自己仍在存活名单里」的上下文。可选修法：把 `self.alive === false` 的自己预置进 `knownDead`；或明确 `aliveSeats` 是「公共已知存活」而不是「观察者已知存活」，并在 RFC §2.2 写清楚。

#### 1.3 `legalTargets` 改已知存活 + 排除自己：PASS（夜间与 shoot/vote），另有两处非阻塞缺口

- 实现：`src/server/project/targets.ts:20` 用 `aliveSeats.filter(seat => seat !== observer)`；`:29` 的首轮投票为 `[...alive, 'abstain']`，重投为 `state.runoff`。
- 测试：`night-visibility.test.ts:124-132` 断言当夜死者（hunter）仍在候选里（目标消失=泄漏）；`:134-140` 断言 `pending: 'shoot'` 时不含已出局的 hunter 自己；`:142-151` 断言 vote 清单含 `'abstain'` 且不含观察者自己。
- 反向探针：
  - **M4**：`legalTargets` 改回引擎 `alive` → **1 failed / 42 passed**（夜里当夜死者从候选消失）。
  - **M4b**：删掉 `filter(seat => seat !== observer)` → **2 failed / 6 passed**（shoot 自己、vote 自己各一条）。
  - 两个 C-28 修复腿都有区分性回归锁。
- 行为探针 **P-R3b**：真实路径走到 `DAY_VOTE_RUNOFF`，`runoff === [2,3]`，观察者 2 的 `legalTargets === [2,3]`——**重投分支没有排除观察者自己**；而首轮 `vote` 分支排除了。`targets.ts:29` 直接返回 `state.runoff`，绕过了 `:20` 的过滤。引擎允许自投（`src/engine/phases/vote.ts:120-138` 只校验「是并列者」），所以这不是崩溃或泄漏，但不满足本轮「排除自己」的统一口径。建议重投分支也过滤 observer，或明确「重投允许自投」并补一条测试。
- 同一探针确认 D-4 的行为正确：重投清单不含 `'abstain'`（`legalTargets` 为 `[2,3]`），但没有永久测试。
- **非阻塞缺口（反方向无锁）**：探针 **M9** 把 `legalTargets` 改成「全部座位 − observer」（完全忽略 `knownDead`）→ **43/43 全绿**。已公布的死者不会出现在候选名单里这件事没有断言；当前实现正确，但未来回归不会红。建议补一条「天亮/放逐后，已知死者不在 `legalTargets`」的断言。

#### 1.4 `partition.test.ts` 的独立折叠与 server 事件：PASS

- `tests/server/project/partition.test.ts:116-132` 在测试里用 `createEmptyState` + `applyEvent` + `isVisibleTo` **独立折叠一遍**，得到期望的 `publicSeqs` / `privateSeqs`；`:136-158` 对 9 个观察者逐条比较投影输出的 `seq` 序列，不再拿输出和自己比。
- `:160-172` 断言两个桶不含任何 `visibleTo === 'server'` 事件，并单独断言不含 `GAME_STARTED`（含全员 `roles`）。
- `:174-183` 断言两个桶的 `seq` 无交集。
- 反向探针 **M6b**：在 `project()` 里把 `events[0]`（真实 `GAME_STARTED`）塞进每个观察者的 `privateEvents` → `partition.test.ts` **2 failed / 1 passed**；恢复后 3/3 全绿。Round 2 的 M6b 泄漏现在会红，AC-8 / AC-9 的独立对照成立。
- **非阻塞**：AC-9 的「扣除 `excludeSeq`」没有在 `partition.test.ts` 里覆盖（`project.test.ts:274-302` 只测了一条事件）。当前 `project()` 在 `:37` 先剔除 `excludeSeq` 再判定可见性，行为正确；但独立折叠对照没有覆盖这个参数。

#### 1.5 `thought.test.ts` 的 `AI_THOUGHT` 投影与折叠：PASS

- `tests/server/project/thought.test.ts:21-36` 用真实 `step` 产生 `GAME_STARTED` 前缀，再追加合成 `AI_THOUGHT`（`self:3`，payload 含 `reason` / `decisionSeq`）。
- `:39-43` 断言 `replay` 不抛错；`:45-56` 对 9 个观察者断言只有座位 3 看得到；`:58-67` 断言它不在 `publicEvents`、只在座位 3 的 `privateEvents`，且 `JSON.stringify(state)` 不含 `reason`；`:69-76` 断言 `applyEvent` 是空折叠（除 `seq` 外状态一致）。
- 实现：`src/engine/apply.ts:84-87` 的 `case 'AI_THOUGHT': return base;`；`base` 已推进 `seq`。
- 反向探针 **M5**：删掉 `applyEvent` 的 `AI_THOUGHT` 分支 → `thought.test.ts` **4 failed**，`replay.test.ts` 仍 18/18 通过（它已改用 `DEGRADED` 作为未实现事件样本）；恢复后全绿。AC-15 的投影用例现在真的能变红。
- **非阻塞**：`tests/server/inject/injection.test.ts:57` 的 `describe('AC-15 · 固定声明句逐字存在')` 仍是错标（内容是 AC-11）；C-45 的处理列要求改回 AC-11，未做。`thought.test.ts` 的合成事件用 `as unknown as GameEvent`，可改成 `GameEvent` 的构造辅助函数以减少类型逃逸。

### 2. 反向探针与临时探针

**基线**：`pnpm test` → **50 files / 412 tests** 全绿；`pnpm typecheck` / `lint` / `format:check` / `build` 均 exit 0。

| # | 改动 | 结果 | 结论 |
|---|---|---|---|
| M3 | `aliveSeats` 改回引擎 `alive` | 2 failed / 41 passed | aliveSeats 夜间方向有锁 |
| M4 | `legalTargets` 改回引擎 `alive` | 1 failed / 42 passed | legalTargets 夜间方向有锁 |
| M4b | 删掉 `filter(seat => seat !== observer)` | 2 failed / 6 passed | shoot / vote 的排除自己有锁 |
| M5 | 删除 `applyEvent` 的 `AI_THOUGHT` case | 4 failed / 18 passed（`thought.test.ts` 4 红，`replay.test.ts` 18 绿） | AC-15 有锁 |
| M6b | 把 `GAME_STARTED` 塞进每个观察者的 `privateEvents` | partition 2 failed / 1 passed | AC-8/9 有锁 |
| M7 | 删除 `FINISHED` 终局揭示分支 | night-visibility 1 failed / 7 passed | 终局分支有锁 |
| M8 | `aliveSeats` 恒为全部座位（忽略 knownDead） | 43/43 passed | **反方向无锁（非阻塞）** |
| M9 | `legalTargets` 恒为全部座位 − observer（忽略 knownDead） | 43/43 passed | **反方向无锁（非阻塞）** |
| P-R3 | 固定种子 `4_242_424` 真实路径到 `FINISHED` | 引擎 `[1,2,3,4,6]` = 投影 `[1,2,3,4,6]`；alive `[5,7,8,9]` | 夜间终局已修 |
| P-R3b | 真实路径 `DAY_VOTE_RUNOFF`，observer=2 | `runoff [2,3]`；`legalTargets [2,3]` 含自己 | 重投分支未排除自己（非阻塞） |
| P-R3c | `NIGHT_HUNTER_SHOOT`，observer=已出局 hunter | `self.alive=false`；`aliveSeats` 含自己；`deadSeats=[]` | 自身夜间死亡口径不一致（非阻塞） |

M3~M9 的源码改动全部用 `/tmp` 文件备份恢复；P-R3 / P-R3b / P-R3c 的临时测试已删除。探针结束后 `git status --porcelain` 对 `src/` 与 `tests/` 无输出；本评审只改本文件、`RFCS.md`、`TEST-STRATEGY.md` 与 `README.md` 的状态 / 计划描述，没有改产品代码，也没有 `git commit`。

### 3. 五个维度

#### 3.1 RFC ADHERENCE — PASS

- Round 2 的三个阻塞项（C-44 / C-45 / C-46）全部关闭：终局揭示、`aliveSeats` / `legalTargets` 的夜间口径、AC-8/9 独立折叠、AC-15 投影用例均有能变红的测试。
- `FINISHED` 的语义与 RFC §2.3 的「按事件折叠」是**有意的例外**；代码注释与 §8.8 都记录了，用户也在 Round 2 指令中确认，算已登记偏离。
- 非阻塞偏离记录：`legalTargets` 的「排除自己」目前只在非重投分支统一应用，`targets.ts:29` 的重投分支没有过滤 observer；RFC §8.2 的 D-4 只写了「重投只给并列者、不含弃权」，没有写自投。若产品决定「重投也排除自己」，需要补一行实现说明与用例；若决定「重投允许自投」，则首轮 vote 的排除自己反而需要解释。
- 非阻塞文档漂移：RFC §8.4 的 AC-15 证据仍写「由 `visibility` 的 `self:` 规则保证（RFC-005 已测）」（`:242`），§8.5 仍写 46 files / 389 tests（`:249`），与 §8.8 的 50 / 412 不一致；§8.3 的 FILES CHANGED 没有列新增的 `partition.test.ts` / `thought.test.ts`（只有 §8.8 提到）。按 `DOC-1` 应在下一次文档提交同步。

#### 3.2 RULES COMPLIANCE — PASS

- **ARCH-1 / ARCH-3**：`src/engine/` 仍不 import `src/server/`；依赖方向测试通过。
- **ARCH-8**：`project()` 仍是纯函数，不读时钟 / 环境 / 网络；AC-1 用例通过。
- **ARCH-2**：`ProjectedPhase` 仍是纯类型；C-42 的 `src/shared/injection.ts` 例外不在本轮范围，未新增违规。
- **SEC-3 / SEC-5**：投影仍是唯一可见性路径；`GAME_STARTED` 的全员角色只存在于 `server` 事件，M6b 已能打红。
- **TEST-1**：本轮的 AC-1 ~ AC-16 中，AC-2 的「1000 局面 × 9 观察者」属性测试仍未落地（`TEST-STRATEGY.md:253` 计划的 `tests/server/project/property.test.ts` 不存在）；这是 Round 2 已记录的非阻塞项，本轮未新增，也不影响本轮三个修复的结论。其余本轮复核的 AC 均有能变红的测试。
- **DOC-1**：见 3.1 的文档漂移；无未记录的代码行为变更（排除自己、终局例外都在 §8.8 / 代码注释里）。

#### 3.3 SECURITY — PASS

- 夜间子阶段折叠、当夜 `deadSeats` / `aliveSeats` / `legalTargets` 的隐藏死亡、`GAME_STARTED` 的全员身份、`AI_THOUGHT` 的越权可见性，这五类在反向探针下都能变红（M1 / M2 见 Round 2；M3 / M4 / M6b / M5 本轮实跑）。
- `aliveSeats` / `legalTargets` 的反方向缺口（M8 / M9）是**多给已公布死者**，不是泄漏隐藏信息；不构成「AI 不作弊」的破坏，因此不阻塞。
- 观察者自己是夜间死者时，`aliveSeats` 包含自己 / `deadSeats` 为空，属于自我认知不一致，不向他人泄漏。
- 未发现密钥、原始 LLM 响应、DOM / 网络依赖或直接序列化完整状态的新路径。

#### 3.4 PERFORMANCE — PASS

`project()` 仍是一次 O(events) 折叠 + 一次 O(events) 的 `visible` 扫描；终局分支多一次 O(9) 的座位扫描。没有新增网络、数据库、N+1 或缓存。一局数百条事件，远低于 LLM 调用成本。

#### 3.5 MAINTAINABILITY — PASS（有非阻塞建议）

- 新测试文件可读性良好：`partition.test.ts` 的独立折叠注释明确说明了「为什么不能拿输出和自己比」；`thought.test.ts` 用一个真实开局前缀 + 合成事件，足够小。
- 非阻塞：
  1. `night-visibility.test.ts:142` 的标题写「投票阶段」，但夹具停在 `DAY_SPEECH`；建议改标题或在 `DAY_VOTE` 下重测。
  2. `injection.test.ts:57` 的 AC-15 错标（见 1.5）。
  3. `project.test.ts:206-220` 的同义反复旧测试仍在；`partition.test.ts` 已覆盖，建议删掉或改成「弱断言只查互斥」并明确它不承担 AC-8/9。
  4. `src/server/project/index.ts:109-111` 的 `observes()` 仍是未使用导出（Round 1 N4 遗留）。
  5. `src/shared/project.ts:34` 的 `ProjectedPhase` 仍未真正收窄（`Exclude<Phase, 'LOBBY' | 'FINISHED'>` 仍含 `NIGHT_*`），类型上仍可把 `'NIGHT_SEER'` 赋给投影阶段；运行时折叠正确，但类型洞会误导 RFC-006。

### 4. 最终判断

- **Overall Risk Level: Low**
- **Summary**：Round 2 的三个阻塞项都已闭环，且不是「代码碰巧对」：C-44 的 `aliveSeats` / `legalTargets` 夜间口径、`FINISHED` 终局揭示，分别被 M3 / M4 / M4b / M7 打红；C-46 的 `partition.test.ts` 用测试内独立折叠 + server 事件断言，M6b 打红；C-45 的 `thought.test.ts` 覆盖 `AI_THOUGHT` 的 replay / 投影 / 空折叠，M5 打红。真实路径 `4_242_424` 的夜间终局现在得到与引擎一致的 `[1,2,3,4,6]`。剩余问题都是非阻塞的：反方向的存活/候选名单没有锁、重投分支没有排除自己、已死观察者的自身死亡口径不一致、终局测试是手工状态而非真实路径，以及若干文档/测试标题漂移。
- **Blocking Issues**：无。
- **Improvement Suggestions**（非阻塞）：
  1. 补 `aliveSeats` / `legalTargets` 的反方向断言（天亮或放逐后，已知死者必须移出；M8 / M9 现在全绿）。
  2. `targets.ts:29` 的重投分支过滤 observer，或明确重投允许自投并写进 RFC §8.2 / D-4；补一条重投用例。
  3. `knownDead` 预置 `!self.alive` 的观察者自己，或把「`aliveSeats` 是公共已知存活」写进 RFC §2.2，解决 hunter 夜间自视角的矛盾。
  4. 用真实种子 `4_242_424` 替换/补充 `night-visibility.test.ts:154-169` 的手工 `FINISHED` 用例。
  5. 把 `injection.test.ts:57` 的 AC-15 标题改回 AC-11；修 `night-visibility.test.ts:142` 的「投票阶段」标题；删掉或降级 `project.test.ts:206-220` 的同义反复。
  6. 补 AC-2 的 1000 局面属性测试（`tests/server/project/property.test.ts`），并把 `TEST-STRATEGY.md:253/262` 的 `existing` 标记改准。
  7. 同步 RFC §8.4 / §8.5、§8.3 的 FILES CHANGED 与 `RFCS.md` 的 C-28 / C-41 尾注；收窄 `ProjectedPhase`。
- **状态**：`RFCS.md` → **`Reviewed`**；**C-28 / C-41 关闭**（原阻塞 RFC-007 的部分）；**C-44 / C-45 / C-46 关闭**；C-42 / C-43 仍为非阻塞 Open（本轮未改动）。**本评审没有修改任何产品代码，也没有 `git commit`。**

---

## Round 4 -- 2026-12-17（Spec changed 后的窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-007-r4`，全新上下文；未参与 RFC-007 的实现或此前轮次评审。
> **评审时 HEAD**：`38c47fe`（`docs(review): RFC-005 reviewed after night-chat contract sync`）；评审前与探针恢复后 `git status --porcelain` 均为空。
> **复核范围**：按 lead 指令只核对导致 RFC-007 自 Round 3 后被置为 `Spec changed` 的共享契约 / 投影变更——`1f9d752`（CR-016 / RFC-022 的警长、警徽、候选人 / 警下身份，以及首夜死讯不得泄露），以及其后触及 `ProjectedContext` 的 RFC-017 / 019 狼队投票（`wolfVoteOpen` / `wolfCandidates`、`PendingDecision` 新值）、RFC-020 PK、RFC-022 竞选视图 / `sheriffOrderOptions` / `speech`、RFC-024 `lastWords`、`7c76b52` 的 `SpeechContext` 与 27 / 18 / 39 共享契约——是否与 RFC-007 正文、RULES、代码和测试一致。**Round 1–3 已关闭的 C-28 / C-41 / C-44 / C-45 / C-46 不重查。**
> **结论**：**Changes requested · Overall Risk Level: Medium。不能恢复 `Reviewed`。** 现行代码 / RULES / 新增测试彼此一致，`sheriff` / `wolfVoteOpen` / `lastWords` 等 delta 有会变红的回归锁；但 **RFC-007 的 §2.1 / §2.2 / §5 / §8 与 `TEST-STRATEGY.md` 的 RFC-007 小节仍是 2026-11-18 的旧规格**，没有接住任何一项投影 delta（C-262 / C-263），且 `SpeechContext` 投影字段完全没有回归锁（C-264）。这是文档 / 测试阻塞，不重开已通过的 RFC-017 / 019 / 020 / 022 / 024。
> 权威顺序：`PRD.md > FEATURES.md > RULES.md > RFC > 计划`。

### R4.1 门禁实跑（真实）

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`；HEAD `38c47fe`，评审前工作树 clean。以下为本轮实跑（非转述）：

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0（dist/server/index.js 328.77 kB）

$ pnpm exec vitest run --project unit \
    tests/server/project tests/server/inject \
    tests/server/sheriff-projection.test.ts \
    tests/server/wolf-vote-visibility.test.ts tests/server/last-words.test.ts
  → Test Files  9 passed (9) · Tests  62 passed (62)（exit 0）

$ pnpm test
  → unit+client: Test Files 120 passed (120) · Tests 1176 passed (1176)
  → meta:        Test Files   7 passed (7)   · Tests  35 passed (35)
  → exit 0

$ pnpm exec tsx -e "…PHASES/ACTION_TYPES/GAME_EVENT_TYPES…"
  → 27 18 39
```

未跑 e2e / selfplay / coverage：本轮只做契约对账与测试锁检查，不改运行时；窄复核沿用既有基线。

### R4.2 对账：现行投影 / 共享契约 vs RFC-007 正文

`git diff --numstat 27f46ef..HEAD -- RFCs/RFC-007-context-projection-and-injection-guard.md` = **`5 1`**：4 行是 `1f9d752` 在 §8 末尾追加的 CR-016 一行，1 行是 RFC-006 改的 `D-2` 行；§2.1 / §2.2 / §5 / §8.3 / §8.4 / §8.5 未回写。`TEST-STRATEGY.md:295-315` 的 RFC-007 小节 `git blame` 仍全部落在 2026-11-18 的提交上。

| # | 现行契约 / 代码（证据） | RFC-007 正文现状（证据） | 判定 |
|---|---|---|---|
| 1 | `PendingDecision` 有 **19 个非空值 + null**：`speak / kill / wolf-vote / wolf-runoff / check / witch / vote / shoot / chat / last-words / sheriff-signup / sheriff-speech / sheriff-withdraw / sheriff-vote / sheriff-pk / sheriff-runoff / badge-transfer / sheriff-order / sheriff-final-speech`（`src/shared/project.ts:12-34`）。 | §2.1 `:31` 还是 7 个旧值 + null（`speak / kill / check / witch / vote / shoot / chat`）。 | **直接过期** |
| 2 | `ProjectedContext` 新增 8 个字段：`wolfVoteOpen?`、`wolfCandidates?`（`:131,133`）、`sheriffSeat?`、`badge?`、`sheriff?`（`:140-143`）、`sheriffOrderOptions?`（`:150`）、`speech?`（`:152`）、`lastWords?`（`:154`）；配套 3 个新 interface：`SheriffElectionView`（`:46-61`）、`SpeechContext`（`:85-101`）、`LastWordsView`（`:104-110`）。`phase` 的类型是 `ProjectedPhase`（`:115`）。 | §2.2 `:44-56` 的接口只有 Round 1 之前的字段：没有上述 8 个字段，也没有 3 个新 interface；`:46` 仍写 `phase: Phase`。 | **直接过期**（缺 8 字段 + 3 类型 + phase 类型） |
| 3 | 新字段是「按需缺键」：`speech` / `lastWords` / `sheriffOrderOptions` 用条件展开缺省（`src/server/project/index.ts:184-188`），非狼没有 `wolfVoteOpen` / `wolfCandidates`（`:190-199`）。 | §2.2 `:67` 的规范性句子仍是「**每个字段对无权角色一律给出空值而非缺键**，无队友给 `[]`…非猎人 `canShoot` 为 `false`，非女巫的 `knownKillTarget` 为 `null`」。新可选字段直接与之矛盾（RFC-017 Round 2 的 N-R2-9 已提，未处理）。 | **规范冲突** |
| 4 | `project()` 现在还会产出：`sheriff` 公开视图（候选人 / 警下 / 退水 / 上警表态 / 重投者 / `isCandidate` / `isVoter`）、`sheriffSeat` / `badge`、`sheriffOrderOptions`、`speech`（`order` / `spoken` / `current` / `afterCurrent` / `selfSpoken` / `sheriffFinalAfter` / `next`）、`lastWords`（`seats` / `spoken` / `current` / `selfSpoken` / `mode`）、`wolfVoteOpen` / `wolfCandidates`，以及新的 `legalTargets` 分支（`src/server/project/index.ts:19-99,161-199`；`src/server/project/targets.ts:46-101`）。 | §2.2 `:44-56` 和 §2.4 / §2.5 / §2.7 完全没有这些产出；§5 的 16 条 AC（`:157-174`）也没有一条提到它们，更没有 RFC-022 AC-1 的「首夜死讯公布前投影不泄露首夜死者」或 RFC-024 AC-12 的「投影 / `lastWords` 不得携带猎人身份标记」。 | **AC 缺项** |
| 5 | `SpeechContext` 只在 `src/shared/project.ts:85-101` 定义；`grep -rn SpeechContext RFCs README.md FEATURES.md RULES.md changes` → **0 命中**。 | 没有任何 RFC / 计划记录这个新增的共享投影类型。 | **无规格归属** |
| 6 | §8 Implementation Notes 只有 `1f9d752` 末尾追加的 3 行「CHANGE-REQUEST-016 / RFC-022：投影新增警长、警徽、候选人/警下身份，且不得泄露死讯。」（`:289-291`）；§8.3 文件清单 `:219-222` 仍只有最初的文件，§8.4 的 AC 表 `:226-243` 只有旧 16 条，§8.5 `:247-250` 仍是 46 files / 389 tests。 | 2026-11-18 之后 RFC-017 / 019 / 020 / 022 / 024 的投影 delta 没有任何 Implementation Notes、文件清单或 AC 证据。 | **Implementation Notes 旧** |
| 7 | 现行新投影测试：`tests/server/sheriff-projection.test.ts`（7 条：竞选期 9 人仍存活、死讯公布后移出；`sheriff` 视图；`sheriff-vote` / `sheriff-runoff` / `badge-transfer` / `sheriff-order` 的 `legalTargets`；`sheriffOrderOptions`）、`tests/server/wolf-vote-visibility.test.ts`（3 条：好人无 `wolfVoteOpen` / `wolfCandidates`、候选不含狼与死者、重投只含并列者）、`tests/server/last-words.test.ts:235-285`（`lastWords` 视图与 9 观察者无身份标记）、`tests/server/sheriff-integration.test.ts:481-523`（竞选期投影与真相不泄露、死讯公布后同时更新）。 | `TEST-STRATEGY.md:295-315` 的 RFC-007 小节只有旧 16 条 + C-28 一行；没有上述任何新测试 / 新行为的一行（`sheriff-projection.test.ts` / `wolf-vote-visibility.test.ts` / `last-words.test.ts` 的投影部分均未出现），也没有 `SpeechContext`。RFC-022 / 024 自己小节的测试行不能替代 RFC-007 的投影契约。 | **TEST-STRATEGY 旧计划** |

**现行 RULES / 代码 / 测试这一侧是对得上的（不是本轮阻塞）**：

- 警长 / 警徽 / 竞选公开视图：`src/engine/phases/sheriff.ts:127-146` 只输出公开字段（`candidates` / `voters` / `withdrawn` / `signups` / `runoff` / `isCandidate` / `isVoter`），注释明确 `sheriffVotes` 不进视图；`tests/server/sheriff-projection.test.ts:109-127` 断言 `voter.sheriff` 各字段，并 `JSON.stringify(voter.sheriff)` 不含 `sheriffVotes`。
- 首夜死讯不泄露：引擎把死亡延后到 `DAY_ANNOUNCE`（RFC-022 §13.1）；`sheriff-projection.test.ts:21-69` 断言 `aliveSeats` 9 人、`deadSeats` 空、`publicEvents` 无 `DAY_STARTED` / `PLAYER_DIED`，公布后 `aliveSeats` 8 人；`sheriff-integration.test.ts:481-523` 走真实路径（首夜死者上警、当选、死讯后移交）。
- 狼队投票：`src/server/project/index.ts:190-199` 只对「存活狼」给 `wolfVoteOpen` / `wolfCandidates`，好人两键 `undefined`（`wolf-vote-visibility.test.ts:36-46`）；`legalTargets` 的 `wolf-vote` / `wolf-runoff` 在 `targets.ts:46-54`。
- 遗言：`src/server/project/index.ts:74-99` 的 `lastWords` 只读 `state.lastWords`（公开派生）；`targets.ts:69-72` 的 `last-words` 无可指向目标；`tests/server/last-words.test.ts:235-285` 按 9 观察者断言 `lastWords` 与 `JSON.stringify(ctx)` 无 `hunterShotPending`。
- 27 / 18 / 39 共享契约与 RFC-001 Round 6 一致（本轮 `tsx` 实测 `27 18 39`）；本轮没有重开已关闭的可见性 / 夜间折叠 / `AI_THOUGHT` 旧项。
- `RULES.md` 本轮无新的投影规则 delta；`ARCH-8` `:134` 仍是旧签名 `project(state, observerId)`，是 Round 1 已登记的 C-7（非阻塞、待 `/manage-changes`），本轮不重复计为新阻塞。

### R4.3 反向探针（本轮实跑，全部已恢复）

| 探针 | 注入 | 结果 | 结论 |
|---|---|---|---|
| M-R4-1 | `src/server/project/index.ts:27` 的 `if (!phases.has(state.phase)) return undefined;` 改为 `if (state.day > 0 || !phases.has(state.phase)) return undefined;`（`speech` 投影恒缺省，等价于删掉 `SpeechContext` 产出） | `pnpm test` → unit+client **120 files / 1176 tests** + meta **7 / 35 全绿（exit 0）** | **`speech` 投影无回归锁**（C-264） |
| M-R4-2 | 删掉 `project()` 的 `sheriff: sheriffElectionView(state, observer)` 一行 | `tests/server/sheriff-projection.test.ts` **1 failed / 6 passed** | sheriff 视图有牙 |
| M-R4-3 | 删掉 `...(lastWordsCtx === undefined ? {} : { lastWords: lastWordsCtx })` | `tests/server/last-words.test.ts` **2 failed / 7 passed** | lastWords 投影有牙 |
| M-R4-4 | `wolfVoteOpen: state.phase === ...` 改为 `wolfVoteOpen: false` | `tests/server/wolf-vote-visibility.test.ts` **1 failed / 2 passed** | wolfVoteOpen 有牙 |
| M-R4-5（前一轮对照） | `targets.ts:46-50` 的 `wolf-vote` 分支改为 `return []` | unit+client **11 files / 40 failed / 1136 passed** | wolf-vote 的 `legalTargets` 有牙（间接） |

探针备份在 `/tmp/howl-rfc007-r4/backup/`；恢复后：

```
3940b045d809bb71b06ee0607753dc7af0cffb82b3493c1e80908c90f658ecdf  src/server/project/index.ts
db04959b0b85e670693aa5657b4f6a1cd5f4aab728f24e2a8f01b1d2c1cb5efb  src/server/project/targets.ts
bad4ba368afd7c29811e2094a443f259fecf7c112986599543220e39de86fc88  src/server/project/knowledge.ts
$ git status --porcelain
（空）
```

恢复后再跑 `pnpm test` → 120 files / 1176 tests + meta 7 / 35，exit 0；无 `git commit`。

### R4.4 阻塞项（必须修复才能恢复 `Reviewed`）

#### B-R4-1 / C-262（阻塞）· RFC-007 正文 / AC / Implementation Notes 未同步投影契约

**证据**：R4.2 表第 1–6 行。核心是：

- `RFCs/RFC-007-context-projection-and-injection-guard.md:31` 的 `pending` 联合只有 7 个旧值，而 `src/shared/project.ts:12-34` 已有 19 个非空值（`wolf-vote` / `wolf-runoff` / `last-words` / 9 个 `sheriff-*` / `badge-transfer` 等）。
- §2.2 `:44-56` 的 `ProjectedContext` 缺 `wolfVoteOpen` / `wolfCandidates` / `sheriffSeat` / `badge` / `sheriff` / `sheriffOrderOptions` / `speech` / `lastWords` 8 个字段，缺 `SheriffElectionView` / `SpeechContext` / `LastWordsView` 3 个 interface，`phase` 还写 `Phase`（实际 `ProjectedPhase`，`:115`）。
- §2.2 `:67` 的「无权角色一律给空值而非缺键」与新可选字段（非狼缺 `wolfVoteOpen` / `wolfCandidates`，非遗言阶段缺 `lastWords`，非发言阶段缺 `speech`）矛盾；更新契约时应写明哪些字段按需缺省，或按旧约定统一成空值（N-R2-9）。
- §5 的 16 条 AC（`:157-174`）没有一条覆盖新投影契约，也没有把 RFC-022 AC-1（首夜竞选期不得泄露死亡）与 RFC-024 AC-12（投影不得带猎人身份标记）纳入；§8 只有一个 3 行指针（`:289-291`），§8.3 / §8.4 / §8.5 仍是旧文件清单 / 旧 AC 证据 / 旧数字。
- `SpeechContext`（`src/shared/project.ts:85-101`）没有出现在任何 RFC / RULES / 计划的规范文本里。

这是 `DOC-1` 与「RFC Adherence」的文档阻塞；不要求重开 RFC-017 / 019 / 020 / 022 / 024 的评审结论。

**修法（必须）**：

1. §2.1 的 `pending` 联合改成现行 `PendingDecision` 的全部 19 个值 + `null`（按 `src/shared/project.ts:12-34`）。
2. §2.2 按 `src/shared/project.ts` 重写 `ProjectedContext`：补 8 个字段与 `SheriffElectionView` / `SpeechContext` / `LastWordsView` 三个 interface（给出每个字段的语义 / 何时缺省）、`phase` 改 `ProjectedPhase`；同时明确「空值而非缺键」这条约定对新可选字段的适用口径。
3. §5 增加覆盖新投影契约的 AC（至少：sheriff 公开视图 / `sheriffSeat` / `badge` / `sheriffOrderOptions`；`wolfVoteOpen` / `wolfCandidates` 只对存活狼；`speech` / `lastWords` 视图；竞选期间不泄露首夜死者；`legalTargets` 的 sheriff / wolf-vote / last-words 分支；`SpeechContext` 的 `order` / `spoken` / `current` / `afterCurrent` / `selfSpoken` / `next`）。可交叉引用 RFC-022 / 024，但不能只留指针。
4. §8 的 Implementation Notes / 文件清单 / AC 证据表补 RFC-017 / 019 / 020 / 022 / 024 与 `7c76b52` 的 delta（含新增测试文件 `tests/server/sheriff-projection.test.ts`、`tests/server/wolf-vote-visibility.test.ts`、`tests/server/last-words.test.ts`）；旧的 46 / 389、50 / 412 只可标历史，不能当现行证据。

#### B-R4-2 / C-263（阻塞）· `TEST-STRATEGY.md` 的 RFC-007 小节仍是 2026-11-18 的旧计划

`TEST-STRATEGY.md:295-315` 自 2026-11-18 起一行未改（`git blame` 全落在旧提交）：只有旧 16 条 AC 与 C-28 一行。没有 `sheriff-projection.test.ts` 的任何一行（`sheriff` 视图、`sheriffSeat` / `badge`、`sheriffOrderOptions`、`legalTargets` for sheriff-vote / runoff / badge-transfer / sheriff-order、竞选期 death-hide），也没有 `wolf-vote-visibility.test.ts`、`lastWords` 投影、`SpeechContext` / `speech` 投影与新的 `PendingDecision` 任何一行。RFC-022 / RFC-024 各自小节的测试行不能替代本节描述 RFC-007 投影契约。需与 C-262 同一提交重写该节并交叉引用 RFC-017 / 019 / 020 / 022 / 024；同时把 :313-315 中已被遗漏的旧 `existing` 声明（本轮旧项不重查）与新增行分开标注。

#### B-R4-3 / C-264（阻塞）· `SpeechContext` 投影字段没有回归锁

M-R4-1（`speechContextOf` 恒返回 `undefined`，等价于从 `project()` 删除整个 `speech` 字段）下，`pnpm test` 的 unit+client **120 files / 1176 tests** 与 meta **7 / 35** 仍然全绿（exit 0）。现有唯一覆盖是 `tests/server/llm/prompts.test.ts:408-428`：它把 `speech` 手写进 `buildUserMessage` 的假 `ctx`，只证明提示词渲染，不经过 `project()`；全仓没有任何测试读取 `project().speech`（`grep "ctx.speech" tests` 为空）。`SpeechContext` 是 2026-12-04 `7c76b52` 新增到 `src/shared/project.ts:85-101` 的共享投影字段，当前既无 AC 也无可变红的回归锁。

**修法（必须）**：在 `tests/server/project/`（或相关 sheriff / PK 测试）里用真实 `state` / `events` 调 `project()` 断言 `speech` 的 `order` / `spoken` / `current` / `afterCurrent` / `selfSpoken` / `sheriffFinalAfter` / `next`（至少 `DAY_SPEECH`、`DAY_PK_SPEECH`、`DAY_SHERIFF_SPEECH`、`DAY_SHERIFF_PK`、`DAY_SHERIFF_FINAL_SPEECH` 各一条），并把它记进 RFC-007 的新 AC 与 TEST-STRATEGY。

### R4.5 评审维度（仅本轮窄范围）

| 维度 | Verdict | 说明 |
|---|---|---|
| 1. RFC ADHERENCE | **NEEDS WORK（阻塞）** | 现行代码 / RULES / 新测试自洽，但 RFC-007 正文 §2.1 / §2.2 / §5 / §8 与 `TEST-STRATEGY.md` 的 RFC-007 小节仍是旧规格 → C-262 / C-263；`SpeechContext` 无 AC、无锁 → C-264。 |
| 2. RULES COMPLIANCE | **PASS（范围内；DOC-1 由 C-262）** | 本轮投影 delta 未引入新的 RULES 冲突；RUL-13 / 18 / 19 的行为由代码与测试覆盖（本轮已抽检 sheriff 公开视图、竞选中不泄露死亡、狼队投票可见性、遗言投影）；`ARCH-8` 的签名偏差是既有 C-7（非阻塞）。 |
| 3. SECURITY | **PASS（范围内）** | 抽查的新投影面：首夜竞选期 `aliveSeats` 仍 9 / `deadSeats` 空 / 无 `DAY_STARTED` / `PLAYER_DIED`（`sheriff-projection.test.ts:21-69`）；`sheriff` 公开视图不含 `sheriffVotes`（`:109-127`）；非狼无 `wolfVoteOpen` / `wolfCandidates`（`wolf-vote-visibility.test.ts:36-46`）；9 观察者的 `lastWords` 与 `JSON.stringify(ctx)` 无 `hunterShotPending`（`last-words.test.ts:235-285`）。未重开 Round 1–3 的旧可见性结论。 |
| 4. PERFORMANCE | **N/A** | 本轮只读契约与测试，无新的运行时性能路径；`project()` 的增量是 O(1) 字段派生，未见无界抓取。 |
| 5. MAINTAINABILITY | **NEEDS WORK（阻塞）** | 正文 / `TEST-STRATEGY` 两套旧规格与代码不一致 → C-262 / C-263；`speech` 投影无锁 → C-264；另有少量注释漂移（N-R4）。 |

**显式跳过**：PRD Product Type 为 **game（主）+ web app（交付形态）**；本轮无 UI / HTTP / LLM / 存储 / 浏览器路径改动，UI、响应式、无障碍、首屏、认证、e2e / selfplay / coverage 检查 N/A（未跑 e2e / selfplay / coverage）。

### R4.6 非阻塞（留档）

- **N-R4-1 · 过期注释**：`src/shared/project.ts:24` 仍写「RFC-022 新增决策点。服务端尚未接入时可以不产出这些值（向后兼容）」、`:136-139` 仍写「服务端投影正在接入（RFC-022 的编排层部分），因此当前保持可选」——sheriff 已接入（`src/server/project/index.ts:181-183,192-199`），建议随 C-262 一并清掉。
- **N-R4-2 · 悬空章节引用**：`src/server/project/targets.ts:7` 的注释写「RFC-007 §2.2 / §2.9」，RFC-007 没有 §2.9；应为 `§2.2 / §2.3` 或直接删掉。
- **N-R4-3 · 既有非阻塞保持**：C-7（`ARCH-8` 签名）、C-42 / C-43 / C-57 等 Round 1–3 记录的 Open 非阻塞项本轮不重查、不改变结论；C-28 / C-41 / C-44 / C-45 / C-46 保持已关闭。

### R4.7 最终判断

- **Overall Risk Level: Medium**
- **Summary**：现行代码 / RULES / 新测试一致，sheriff 公开视图、竞选期不泄露首夜死亡、`wolfVoteOpen` / `wolfCandidates`、`lastWords` 都有会变红的回归锁（M-R4-2 / M-R4-3 / M-R4-4，`legalTargets` 的 wolf-vote 分支有间接锁）；但 RFC-007 正文、AC、§8 与 `TEST-STRATEGY.md` 的 RFC-007 小节还停在 2026-11-18 的 Round 3 旧规格，没接住 27 / 18 / 39 与新增 `ProjectedContext` / `PendingDecision` 契约（C-262 / C-263），并且 `SpeechContext` 投影字段没有 regression lock（M-R4-1 全量仍绿，C-264）。**不能恢复 `Reviewed`。**
- **Blocking Issues**：C-262（RFC-007 正文 / AC / Implementation Notes 未同步投影契约）、C-263（`TEST-STRATEGY.md` 的 RFC-007 小节旧计划）、C-264（`SpeechContext` 投影无回归锁）。
- **Improvement Suggestions**：N-R4-1 清 `src/shared/project.ts` 的「尚未接入」过期注释；N-R4-2 修 `targets.ts:7` 的 `§2.9` 悬空引用；随 C-262 一并说明可选字段与「空值而非缺键」约定的口径。
- **本次评审对仓库的改动**：仅追加本 Round 4 到本文件，更新 `RFCS.md`（RFC-007 Status → `Changes requested`，新增 §8.110 / C-262 / C-263 / C-264 与变更历史 v2.228）；未改 `src/` / `tests/` / `RULES.md` / `TEST-STRATEGY.md` / RFC-007 正文；四个探针已恢复（SHA-256 一致），工作树仅剩这两个评审文档改动；没有 `git commit`。

## Round 5 -- 2026-12-17（C-262 / C-263 / C-264 窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-007-r5`，全新上下文；未参与 RFC-007 的实现或此前轮次评审。
> **评审时 HEAD**：`c305b65`（`fix(rfc-007): close Round 4 narrow review blockers`）；评审前与探针恢复后 `git status --porcelain` 均为空。
> **复核范围**：按 lead 指令只复核 Round 4 的 C-262（RFC-007 正文契约）、C-263（TEST-STRATEGY）与 C-264（`speechContextOf` 经 `project()` 的回归锁）是否闭合，并确认 `c305b65` 无回归。Round 1–3 已关闭旧项与 Round 4 已通过的其它检查不重查。
> **结论**：**Reviewed · Overall Risk Level: Low。** C-262 / C-263 / C-264 全部 **Closed**，无阻塞项、无新增非阻塞项；RFC-007 Status 恢复为 `Reviewed`。

### R5.1 门禁实跑

环境：macOS / HEAD `c305b65`，评审前工作树 clean。以下为本轮实跑：

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0（dist/server/index.js 328.77 kB）

$ pnpm test
  → unit+client: Test Files 122 passed (122) · Tests 1183 passed (1183)
  → meta:        Test Files   7 passed (7)   · Tests   35 passed (35)
  → exit 0
```

探针恢复后另跑：

```text
$ pnpm exec vitest run --project unit \
    tests/server/project/speech-projection.test.ts \
    tests/server/project/pending-decision.test.ts
  → Test Files 2 passed (2) · Tests 7 passed (7)（exit 0）
```

未另跑 e2e / selfplay / coverage；本轮只改文档、注释与测试，没有运行时行为变化。

### R5.2 C-262（阻塞 → Closed）· RFC-007 正文已接住现行投影契约

| Round 4 要求 | 本轮核对（证据） | 判定 |
|---|---|---|
| §2.1 的 `pending` 改为 19 个非空值 + `null` | RFC-007:25-47 的 `PendingDecision` 与 `src/shared/project.ts:12-34` 逐值一致；19 个非空值 + `null`，并写明类型以 shared 为准 | **Closed** |
| §2.2 补 8 个字段、3 个 interface 与 `ProjectedPhase` | RFC-007:53-141 已有 `SheriffElectionStep` / `SheriffElectionView` / `SpeechContext` / `LastWordsView` / `ProjectedPhase`；`ProjectedContext` 有 `wolfVoteOpen` / `wolfCandidates` / `sheriffSeat` / `badge` / `sheriff` / `sheriffOrderOptions` / `speech` / `lastWords` 八个 delta 字段，逐项与 `src/shared/project.ts:37-157` 一致 | **Closed** |
| 说明「空值而非缺键」与新增可选字段的边界 | RFC-007:141 明确基础字段 / `RoleKnowledge` 继续给空值，delta 可选字段按需缺键；`sheriffSeat` / `badge` / `sheriff` 对所有观察者产出。与 `src/server/project/index.ts:181-199` 的 `project()` 实际返回一致 | **Closed** |
| §5 补新投影 AC，并覆盖 sheriff、首夜死讯、狼队投票、遗言、`SpeechContext` | 新增 §2.8（RFC-007:213-220）与 §5 AC-17~23（:258-264），覆盖 sheriff 公开视图 / `sheriffSeat` / `badge` / `sheriffOrderOptions`、竞选期 death-hide、全部 sheriff / wolf-vote / last-words `legalTargets`、`wolfVoteOpen` / `wolfCandidates`、`lastWords`、`SpeechContext` 7 字段与 `PendingDecision` 全集 | **Closed** |
| §8 回填现行文件、AC 证据与验证数字，旧数字标历史 | §8.3（:305-323）、§8.4（:325-351，AC-17~23 均有证据行）、§8.5（:353-364）、§8.9（:401-411）、§8.10（:413-423）已回填；旧 `46 / 389`、`50 / 412` 明确标为历史，未当作现行证据 | **Closed** |

现行规范性段落中已无 Round 4 指出的旧 7 值 `pending` / 旧 `ProjectedContext` / `phase: Phase` / 「尚未接入」口径；旧词只留在标注为历史的修复记录中。C-262 的另一半（代码 / RULES / 既有 delta 测试）Round 4 已通过，本轮未重查，也不重开 RFC-017 / 019 / 020 / 022 / 024 的评审结论。

### R5.3 C-263（阻塞 → Closed）· TEST-STRATEGY 的 RFC-007 小节已重写

- `TEST-STRATEGY.md:295-333` 的 RFC-007 小节已按现行投影契约重写：旧 AC-1~16 / C-28 行放在明确的「Round 1–3 留档，本轮不重查」块中（:299-313），旧 `existing` 声明与新增 delta 计划分开，并在注记中保留既有缺口，不冒充新证据。
- 新增表（:315-325）有 7 行，覆盖 AC-17~23：sheriff 公开视图、竞选期 death-hide、sheriff `legalTargets` / `sheriffOrderOptions`、狼队投票可见性、`lastWords`、`SpeechContext` 五相位七字段、`PendingDecision` 全集与缺省口径。行内引用与现有测试文件 / 行号相符，并交叉引用 RFC-017 / 019 / 020 / 022 / 024。
- 汇总表（:121）已从 `16 / 10` 更新为 `23 / 17`；文末 v1.35 变更记录（:522）同步。C-263 要求的「与 C-262 同一提交重写、旧行分开标注、不得拿别的 RFC 小节替代」均已做到。

### R5.4 C-264（阻塞 → Closed）· `speechContextOf` 回归锁确实经 `project()` 且有牙

新增 `tests/server/project/speech-projection.test.ts`（6 条）从 `@server/project` 导入公开的 `project()`，用真实 `step()` 推进并累积事件，不直接调用私有 helper。五个发言相位各有一条整对象断言（:183-396）：`DAY_SPEECH`、`DAY_PK_SPEECH`、`DAY_SHERIFF_SPEECH`、`DAY_SHERIFF_PK`、`DAY_SHERIFF_FINAL_SPEECH`；每条比较 `order` / `spoken` / `current` / `afterCurrent` / `selfSpoken` / `sheriffFinalAfter` / `next` 全部七字段，且覆盖发言前后的 `spoken` / `current` / 他人 `selfSpoken`、有存活警长的 `DAY_SPEECH` 去向、归票结束后 `speech` 缺键。`tests/server/project/pending-decision.test.ts`（1 条）另锁 19 个非空 `PendingDecision` + `null` 共 20 个值经 `project()` 原样回显。

| 探针 | 注入 | 实跑 | 结论 |
|---|---|---|---|
| M-R5-1 | `src/server/project/index.ts:27` 的 `if (!phases.has(state.phase)) return undefined;` 改为 `if (state.day > 0 \|\| !phases.has(state.phase)) return undefined;`（`speechContextOf` 恒 `undefined`） | `pnpm exec vitest run --project unit tests/server/project/speech-projection.test.ts tests/server/project/pending-decision.test.ts` → speech 文件 **5 failed / 1 passed**（五个相位断言全红，仅 `legalTargets` 辅助用例仍绿）；两个文件合计 **5 failed / 2 passed** | **C-264 回归锁有牙**：删掉 `speech` 产出会红 |

探针前备份 `/tmp/rfc007-r5-index.ts.backup`，探针后按备份逐字节恢复：

```text
$ sha256sum src/server/project/index.ts /tmp/rfc007-r5-index.ts.backup
3940b045d809bb71b06ee0607753dc7af0cffb82b3493c1e80908c90f658ecdf  src/server/project/index.ts
3940b045d809bb71b06ee0607753dc7af0cffb82b3493c1e80908c90f658ecdf  /tmp/rfc007-r5-index.ts.backup
$ git status --porcelain
（空）
```

恢复后上述 2 files / 7 tests 全绿（见 R5.1）；未改测试来迁就探针，未 `git commit`。

### R5.5 无回归核对

- `git show --stat c305b65` 只改 7 个文件：`RFCS.md`、RFC-007、`TEST-STRATEGY.md`、`src/shared/project.ts`、`src/server/project/targets.ts` 与两个新增测试文件。
- `git diff 49ca782..c305b65 -- src/` 的运行时源码只有注释改动：`src/shared/project.ts:24,136-139` 清掉「服务端尚未接入 / 正在接入」旧注释，`src/server/project/targets.ts:7` 的 `§2.9` 改为 `§2.8`；**没有行为改动**。两个新增文件是测试，无既有测试被删除或放宽。
- 全量 `pnpm test`（unit+client 122 / 1183，meta 7 / 35）与 typecheck / lint / format:check / build 全绿；探针后恢复并重跑受影响测试 7 / 7 通过。未发现新阻塞或回归。

### R5.6 评审维度（仅本轮窄范围）

| 维度 | Verdict | 说明 |
|---|---|---|
| 1. RFC ADHERENCE | **PASS** | C-262 闭合：RFC-007 §2.1 / §2.2 / §2.8 / §5 AC-17~23 / §8 已与 `src/shared/project.ts` 和现行 `project()` 对齐 |
| 2. RULES COMPLIANCE | **PASS（范围内）** | DOC-1 的文档要求恢复；既有 `ARCH-8` 签名偏差仍是已登记的非阻塞 C-7，本轮未重查、未改结论 |
| 3. SECURITY | **N/A（本轮）** | 本轮只有文档、注释与新测试，没有可见性 / HTTP / LLM 运行时改动；未重开已通过的旧安全项 |
| 4. PERFORMANCE | **N/A（本轮）** | 无运行时路径变化，新增测试只用小轨迹驱动真实 `step()`，未引入新性能路径 |
| 5. MAINTAINABILITY | **PASS** | RFC-007 正文、TEST-STRATEGY、类型与新增测试四套口径一致；C-264 锁有牙且经公开 `project()`；旧数字 / 旧声明已留档标历史 |

PRD Product Type 为 **game（主）+ web app（交付形态）**。本轮无 UI / 浏览器 / HTTP / LLM / 存储改动，UI、响应式、无障碍、首屏、认证与 e2e / selfplay 检查 N/A（未跑）。

### R5.7 最终判断

- **Overall Risk Level: Low**
- **Summary**：C-262 的 RFC-007 正文 / AC / Implementation Notes、C-263 的 TEST-STRATEGY 与 C-264 的 `SpeechContext` 回归锁均已闭合；新增测试经真实 `project()` 对五个发言相位断言全部七字段，M-R5-1 让其中五条变红，证明有牙。门禁全绿、源码只改注释、探针已恢复且工作树除本轮评审文档外为空；无回归、无阻塞。
- **Blocking Issues**：无。
- **Improvement Suggestions**：无新增。Round 4 的 N-R4-1 / N-R4-2 已随 `c305b65` 清掉；既有非阻塞（C-7 等）保持原状，不在本轮重查。
- **本次评审对仓库的改动**：仅追加本 Round 5 到本文件；更新 `RFCS.md`（RFC-007 Status → `Reviewed`，C-262 / C-263 / C-264 标记 Round 5 复核 Closed，新增 §8.112 与变更历史 v2.230）。未改 `src/` / `tests/` / `RULES.md` / `TEST-STRATEGY.md` / RFC-007 正文 / `FEATURES.md`（后者无 Status 列）；探针已恢复；没有 `git commit`。

## Round 6 -- 2026-12-23

**结论为 Changes requested，整体风险 High。** 已标明来源的正常样本和私密降级分区通过，但旧记录的候选原话及其判断仍会回流。对局读取的相邻入口还会泄露夜间行动，合法的 300 字发言也可能整段丢失。五项行为问题和一项自动化覆盖缺口阻塞，见 [RFCS §8.202](../RFCS.md#8202-rfc-007-round-6-独立评审2026-12-23)。

### R6.1 范围与隔离

全新上下文，未参与实现。工作分支 `codex/five-role-playtest-plan`，待审 `0c82be8f256480defe732d194ec6f54c2cfcfcb9`。§2 原状态 `Implemented`，§3 与 RFC 抬头的唯一直接前置 005 均指向已评审版本。上轮待审 `c305b65`，Round 5 无未关阻塞，双向返工复核 N/A。重新核实 C-262 至 C-264 的现行契约、测试计划和五相位投影（M1），未抵扣本轮实跑。对照 `99d3c6b..0c82be8` 的 CR-032、§8.3 和 §8.11 文件清单，完整核查 AC-1 至 26、C-28、C-40、C-41、C-54、C-434 至 C-437 与 006、008、010、011、014 等读取入口。C-7 的对象签名沿用原裁决。C-438、C-439 位于本次实现，C-440 至 C-442 为完整评审发现的既有问题，C-443 是测试问题。

原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`。`git status --short --branch --untracked-files=all` 干净。`git worktree add --detach` 先因 .git 登记权限失败（128），按授权重试成功。单一独占副本为 `C:/Users/10713/.codex-official/visualizations/2026/12/21/01a297bf-88e4-7652-8288-454b5724ec04/h7r6-7da108`，`git worktree list --porcelain` 确认分离登记。首次 Git 字节比对因副本属主检查中止，仅在检查进程为这个绝对路径设置 `safe.directory` 后重新比对。安装前与所有探针恢复后，双方 HEAD、暂存区、文件存在性、全部 824 项受控字节及干净状态一致。`git ls-files -s -z` 的 SHA-256 为 `f44cfe37e8a2d20943ef27da66691b92000f8fbd1c6fd321fd484b1983971116`，按 `git ls-files -z` 顺序将相对路径、空格、文件 SHA-256 逐行以 LF 连接，总 SHA-256 为 `661d4ff9fb3bfad6dcba1acf3d2339e99f54cf8c95358d5a41a24486e8f290cc`。未叠补丁、未导入额外文件。全部实跑与探针在副本。

### R6.2 独立验证

Windows，Node v22.24.0，pnpm 10.33.0。`pnpm install --frozen-lockfile` 首次因 pnpm 存储链接 EPERM 退出 1，授权重试退出 0，`resolved 281, reused 281, downloaded 0, added 281`。出现 Node UNDICI-EHPA 实验性代理提示。定向命令如下，变异前和恢复后分别退出 0。

```text
pnpm exec vitest run --project unit tests/server/project tests/server/inject tests/shared/schemas.test.ts tests/server/llm/prompts.test.ts tests/server/llm/prompt-source.test.ts tests/server/sheriff-projection.test.ts tests/server/sheriff-integration.test.ts tests/server/wolf-vote-visibility.test.ts tests/server/last-words.test.ts tests/server/stream.test.ts --reporter=verbose
Test Files  18 passed (18)
Tests  191 passed (191)
```

第一次 `pnpm test` 退出 1，客户端 619、单元 1266、格式、静态、类型及构建通过，meta `7 failed | 83 passed (90)`。七项均在 `voice-pack-import.test.ts`，报 `spawnSync py ENOENT` 和 `ffmpeg failed: undefined`。按 README 在当前进程指定 `HOWL_PYTHON` 为已有 CPython 3.12.16，PATH 前置既有 `howl-026-av-9.0.2-b449`，核实 ffmpeg 和 ffprobe 均为 9.0.2。先重跑完整基线，再用同一副本按单副本规则恢复后重跑完整检查。以下各段均为本轮输出摘要，未过滤用例。

```text
pnpm test (baseline, exit 0)
Test Files  62 passed (62)   Tests  619 passed (619)
[meta] format:check 退出码 0，用时 6121ms
[meta] lint 退出码 0，用时 6231ms
[meta] typecheck 退出码 0，用时 11884ms
[meta] unit 退出码 0，用时 16746ms
Test Files  125 passed (125)   Tests  1266 passed (1266)
All files        |   95.92 |    89.55 |   98.63 |    96.9 |
[meta] build 退出码 0，用时 1270ms
[meta] dist sha256 5c61c5cbdd2e71e8fd2bf00bbfe4c41ab458d07916a9011a77b6276a34f80c38
Test Files  12 passed (12)   Tests  90 passed (90)

pnpm test (restored, exit 0)
Test Files  62 passed (62)   Tests  619 passed (619)
[meta] lint 退出码 0，用时 6030ms
[meta] format:check 退出码 0，用时 6042ms
[meta] typecheck 退出码 0，用时 11924ms
[meta] unit 退出码 0，用时 16799ms
Test Files  125 passed (125)   Tests  1266 passed (1266)
All files        |   95.92 |    89.55 |   98.63 |    96.9 |
[meta] build 退出码 0，用时 1243ms
[meta] dist sha256 5c61c5cbdd2e71e8fd2bf00bbfe4c41ab458d07916a9011a77b6276a34f80c38
Test Files  12 passed (12)   Tests  90 passed (90)
```

完整检查含清空构建目录、`pnpm build`、产物扫描和服务健康检查。`vitest.config.ts` 覆盖范围为引擎，行 96.90%、分支 89.55%，达到 TEST-2。另用 `node dist/server/index.js`（临时端口，生产配置，`HOWL_FAKE_AI=1`）以种子 90210 逐席建局，POST 狼聊再比较回执与刷新，退出 0，`health=200, 9 seats, 9 other-session 404, 3 wolf chats matched after refresh, 0 public copies`，服务已停。`node scripts/trace-check.mjs .` 退出 0，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`（14 项跨 RFC 拆分与推迟的 F45）。`git diff --check 99d3c6b..HEAD` 退出 0。

PRD 类型为 game + web app，核查了回合、重放、匿名会话、输入、权限和服务端构建。未改 UI、兼容、首屏或无界面批量入口，Chrome 端到端、布局、无障碍、首屏性能和 selfplay 专项 N/A。无商店认证、手柄、实时帧预算、账号或数据库迁移。真实模型表现和付费语音未验证，按 Q-007-2 仅验证请求边界。实时生产、总线与断线联调按 §2.9 归 010，复盘、拷问、语音与舞台消费仍待各自验收，不以本轮替代。

### R6.3 阻塞项与可重复的对照

以下均用 `node --import tsx --input-type=module` 从标准输入运行本地夹具，完成采样退出 0。失败指观测值违反契约。模型输入经 `decide` 的本地 `fetchImpl` 捕获两条 messages，未请求真实服务。手工夹具只用独立内存对局。

**C-438 · 旧诊断迟到或冲突，候选重新成了原话。** `src/server/project/speech-source.ts:44-82,107-150` 只给无有效引用的记录保留一个最近候选。另一席发言会替换它，私密记录会在判定权限前清掉它。`src/server/llm/prompts/history.ts:10-12,74-81` 又将缺省来源一律当成自主原话。

- 用 `sheriffSignupTrace()` 与 `skipSheriffElection` 的完整前缀，种子 20261117。`step` 产生 7 号 #35 白天发言“我先过。”及 8 号 #36 “下一席”。#37 追加公开 `DEGRADED {seat:7, phase:'DAY_SPEECH', reason:'model-error', fallbackText:'我先过。'}`。`replay` 后投影给 1 号，`pending='vote'`。旧记录无引用或错指 999 时都得到 `src=absent, quote=true, other=true, slot=true, progress=false`。#36 改成 4 号私密用药故障也重现。若 #36 直接指向 #35 且同席同文但误记 `DAY_PK_SPEECH`，也成为原话。现有 `speech-source.test.ts:164-178` 只排除了确认为代发的情况。
- 正对照为标记紧接 #35 或迟到但正确引用 35，均 `src=system, quote=false, progress=true`。正常 #36 仍可引用。公开诊断出错时，不能把关联未核实的候选交给听众当发言证据。按 D68、FR-9、AC-24/25 和 C-434，在同局、同轮内保留可核对的候选和真实阶段，只有凭据充分才能配对。证据冲突时标存疑，另保留明确自主、无关轮次、其他席位和主动过麦。私密事件不能改变无权席的公开归属。

**C-439 · 原话被排除后旧判断反而回到了本人提示。** `src/server/llm/prompts/history.ts:19-30,39-54,239-241` 在排除后的公开列表里建立索引。旧 `AI_THOUGHT` 可合法缺省 `decisionAction` 和 `phase`（`src/shared/schemas.ts:183-196`）。索引没有命中时，这类判断直接被放行。

- 同上 #35，原事件明确写 `speechSource='system'` 或 `'uncertain'`，紧随 #36 `self:7` 的 `AI_THOUGHT {seat:7,decisionSeq:35,reason:'R6-judgment'}`。投影给 7 号，正常提示无判断。加 `excludeSeq=35` 后两种来源均为 `quote=false, thought=true`。改用旧 `toThought` 声明的决策前版本 34（`src/server/llm/thought.ts:13-16`），在 #35 和明确指向它的公开代发凭据之后附该判断，即使未排除也得到 `src=system, quote=false, thought=true`。明确自主样本保留判断正常。
- 按 AC-16/25、FR-9 和 UI-8，在排除前用可核实的同席同次动作约束判断，单独处理旧版序号语义。不能因缺少元数据就为代发或存疑发言配动机。保留有据的自主判断和其他决定，避免把隐藏判断公开。

**C-440 · 主视图的可选待决参数可以改变知情范围。** `src/shared/api.ts:58-79`、`src/server/routes/games.ts:147-167` 允许显式请求覆盖服务端计算的行动资格。`src/server/project/knowledge.ts:72-79` 只看身份和参数，`targets.ts:28-40,59-64,93-97` 直接读取真实生死。

- `buildApp({store})`，`POST /api/games` 创建脚本局，种子 20261117。用真实 `step` 追加各狼聊天、准备、逐狼投票，1 号查 2，4 号不用药，全员不上警并跳过遗言，保存每段完整事件。4 号是女巫，首夜刀 4。狼 2 自曝入次夜，剩余狼票刀 6。在预言家阶段，4 号普通观战默认刀口 `null`，同一 GET 指定 `pending=witch` 返回 6。首夜尚未到自己操作时也会提前取得刀口。正常用药时默认返回正确目标。
- 同种子首夜刀 6，狼 2 自曝，次夜刀猎人 5，1 查 7，4 毒 7。猎人开枪前，9 号村民默认 `deadSeats=[2,6]`，`aliveSeats=[1,3,4,5,7,8,9]`，`legalTargets=[]`。显式 `vote`、`shoot` 或 `badge-transfer` 返回的目标都只有 `[1,3,4,8]`（vote 另有弃权），提前暴露 5、7 已死。普通观战 2、6 同样可见二人缺席。`check` 和 `kill` 仍包含二人，`wolf-vote` 请求被校验拒绝，故有别于 C-221 的内部调用。
- 按 FR-9/11/29、F12、SEC-5、§2.4 与 C-28，在主视图校验待决值与本席当下合法资格，私有知识和目标同时核实实际阶段。保留真实女巫用药、猎人出局后开枪和白天合法投票。AC-23 的内部回显不构成外部授权。

**C-441 · 两个计时入口直接给出隐藏夜间阶段。** `src/server/routes/games.ts:169-178,279-299`、`routes/turn-timer.ts:37-50` 和 `project/timer.ts`。沿 C-440 的同种子流程，6 号村民，首夜刀 5。查验前、用药前及首夜遗言结束后三次普通 GET，`view.phase=NIGHT`、`pending=null`，但同级 `timer.phase` 与独立 `/timer` 的 `phase` 分别是 `NIGHT_SEER`、`NIGHT_WITCH`、`NIGHT_HUNTER_SHOOT`。最后一项结合单死 5 号，可直接确定猎人和死因。次夜样本中，出局者 2、6 也拿到开枪阶段。按 FR-9/11、C-28 与 SEC-5，两处共用观察者权限，非行动者不能从阶段名或分段计时反推出私密操作。服务端仍按真实阶段结算，行动者计时和白天计时保持可用。

**C-442 · 合法 300 字被整段省略。** `src/shared/speech.ts:12-20` 和 `routes/games.ts:482-489` 按 Unicode 码点计数，`src/shared/injection.ts:34-38` 却用 UTF-16 长度，`prompts/history.ts:79-80` 直接输出过长省略。`advanceToDaySpeech` 种子 15，最初用已出局 1 号未到发言窗口，改为存活 2 号提交普通发言，取 3 号请求。

| 内容 | 码点 / UTF-16 | HTTP | 事件有原文 | 请求有原文 |
|---|---|---|---|---|
| 300 个“字” | 300 / 300 | 200 | 是 | 是 |
| 298 个“字”加 😀 | 299 / 300 | 200 | 是 | 是 |
| 299 个“字”加 😀 | 300 / 301 | 200 | 是 | 否，`wrap=false, omitted=true` |
| 300 个“字”加 😀 | 301 / 302 | 400 | 否 | 否 |

FR-30 明确要求合法玩家发言原样全量注入，RFC-011 §2.2 明确按 Unicode 字符。封装应复用同一计数和上限，覆盖三类发言中的混合文本，301 仍拒绝。

**C-443 · 计划中的逐字和狼票断言不能拦住实际退化。** M15、M16、M28 在仓库测试中仍绿，额外独立断言确实能红。`tests/server/project/project.test.ts:262-265`、`tests/server/inject/injection.test.ts:80-82,110-120` 只查片段或引用被测常量，`tests/server/wolf-vote-visibility.test.ts:18-73` 只遍历返回值，没有真实出局狼或非空完整集合断言。按 TEST-1、AC-11/20，分别固定完整预期句，走真实出局后首轮与重投，断言缺键、完整候选和合法目标。现有实现这两处正向行为通过，阻塞在可回归验证。

### R6.4 逐条验收与断言

下表用测试文件名省略 `.test.ts`。M 为下节单独实跑的变异。通过仅指表中检查，额外失败已另列。

| AC | 实跑、断言及结论 |
|---|---|
| 1 | 通过。project:111-133 离线重复调用、比较输入副本和输出，M26 红 |
| 2 | 通过数字门槛。property:16-39 固定 1000 个种子 × 9 席，核对角色、唯一角色字段、无发牌表，M17 红。§6 生成器仍有差距，见 R6.6 |
| 3 | 通过。project:150-162 狼队友数为二、不含自己，好人空数组，M18 红 |
| 4 | 通过。knowledge:99-128 核对查验数量、目标、结果，另八席为空，M19 红 |
| 5 | 通过。knowledge:130-154 比较已用和未用药水，project:164-172 非女巫均 used，M20 红 |
| 6 | 通过。knowledge:156-233 真实夜间开枪时为真，白天为假，M21 红 |
| 7 | 正常女巫窗口通过。knowledge:235-289 的刀口断言 M9 红，project:184-204 的非本人和空待决通过。越过本人行动期的问题见 C-440 |
| 8 | 分区权限通过。partition:148-196,204-291 逐席核对并集、互斥、无服务端事件，M3 红。无阶段旧凭据的接口口径见 R6.6 |
| 9 | 常规事件独立折叠通过。partition:127-170 与 night-visibility:267-288 比较序号和排除前后。原事件与先补阶段的旧记录存在例外，见 R6.6 |
| 10 | 通过。project:234-240 序列化往返深等，M27 红 |
| 11 | 实现原文与转义通过，injection:45-60,80-82 及独立全文比较，M8 红。固定声明逐字回归不足，C-443 |
| 12 | 普通样本通过。project:255-260 同一封装结果，injection:73-108 与 prompt-source:178-218 从请求核实缺省和明确自主均入槽，M29 红。Unicode 边界见 C-442 |
| 13 | 301 字拒绝通过，project:267-272 返回 UTTERANCE_TOO_LONG，M22 红。合法上界按 FR-30 失败，C-442 |
| 14 | 通过。injection:44-108 验证 20 例标签转义、单槽、状态与事件不变，thought:58-67 私密判断不在公开区。M6、M8 红 |
| 15 | 通过。thought:38-80 独立重放，验证仅一席可读、状态只推进序号，M11 红 |
| 16 | 部分失败。prompt-source:245-302 排除同序号、不恢复代发、保留真实同文，M10 红。漏旧判断，见 C-439 |
| 17 | 通过。sheriff-projection:109-127 查候选、警下、自身资格和无暗票箱，speech-projection 非竞选 phase 为 null，M23 红 |
| 18 | 通过。sheriff-projection:21-69 与 sheriff-integration:481-523 先九席、无死讯，公布后移出死者，M25 红 |
| 19 | 通过。sheriff-projection:129-171 首轮、重投、移交和定序集合，speech-projection:398 起无指向动作空集合，M13 红。外部越权参数见 C-440 |
| 20 | 实现正向通过，自动化不足。wolf-vote-visibility:18-73 好人缺键、重投为 [2,3]，M14 红，M15、M16 仍绿，见 C-443 |
| 21 | 通过。last-words:234-293 核对队列、当前、已说、本人、模式、空目标及九席无猎人待开枪标识，M12 红 |
| 22 | 通过。speech-projection:182-397 五种相位整对象、警长归票及无警长分支，M1 五项红 |
| 23 | 通过。pending-decision:38-54 的 19 值与 null，类型和可选字段由 typecheck 与 AC-17 至 22 检查。M24 红 |
| 24 | 失败。schemas 校验三种来源、保留旧值、拒绝非法引用，speech-source:59-251 六阶段和转场、重放、动作伪造、跨局、首帧，stream 的 C-86/C-98。M5、M30 红，迟到及损坏凭据仍漏，见 C-438 |
| 25 | 失败。prompt-source:177-303 实际 SDK 请求中本人、听众、票型、狼聊、自主过麦与遗言，M6、M7、M29 红。C-438、C-439、C-442 仍影响模型证据 |
| 26 | 降级记录过滤通过，普通视角仍有泄漏。night-visibility:246-337 与 partition:197-320 核对私密新旧记录、死亡前后、逐段截断、重放与不可见诊断不改变来源，M3、M4 红。相邻读取 C-440、C-441 在没有降级时也会发生 |

### R6.5 反向验证

在副本中用 Node 逐项读取原始 Buffer，断言替换目标唯一，单处写入并重读比对，执行 `node node_modules/vitest/vitest.mjs run --project unit <过滤>`，finally 按原 Buffer 恢复并逐字节校验。表中是改后 SHA-256 前 12 位、失败数 / 实跑数及关键原因。项目过滤列的文件名在 `tests/server/` 下，project、knowledge、property、thought、pending-decision、speech-projection、speech-source、night-visibility、partition 位于 `project/` 子目录，prompt-source 在 `llm/`，injection 在 `inject/`，均加 `.test.ts`。目录过滤保留完整相对路径。除 M15、M16、M28 退出 0 外，其余退出 1，均命中预期断言。所有 `restored=true`，恢复后通过 R6.2 的定向和完整复跑。

| 编号 | 单处改动 | 改后摘要 | 过滤 | 结果 |
|---|---|---|---|---|
| M1 | index.ts 禁用 speech | b260273596b2 | speech-projection, pending-decision | 5/7，speech-projection:192 缺少七字段 |
| M2 | index.ts 不折叠夜间阶段 | 7d668a014fcf | night-visibility | 3/16，night-visibility:130 NIGHT_WITCH 未折叠 |
| M3 | visibility.ts 信任旧 public 标记 | 49fbc4001293 | night-visibility, partition, speech-source | 10/44，night-visibility:271 私密与旧记录视图不同 |
| M4 | speech-source.ts 用私密凭据修改来源 | b99801de36cd | partition | 1/6，partition:315 无权视图变化 |
| M5 | speech-source.ts 入夜公告清除遗言候选 | 5ce3c0c6b8aa | speech-source | 1/22，speech-source:191 遗言来源缺失 |
| M6 | history.ts 全部当自主原话 | e2bb7a5a0f5d | prompt-source, injection | 7/14，injection:102 出现原话槽 |
| M7 | history.ts 取消判断依据检查 | 7674a023e64b | prompt-source | 3/8，prompt-source:209 代发动机出现 |
| M8 | injection.ts 取消转义 | fbb3c5f5bf62 | injection, project | 4/21，injection:57 尖括号逃出 |
| M9 | knowledge.ts 用药时隐藏刀口 | 13e6487d6516 | knowledge, project | 1/23，knowledge:284 应为 6 却为 null |
| M10 | index.ts 不排除序号 | 9e5f93422116 | project, speech-source, prompt-source | 7/45，prompt-source:247 被排除事件仍在 |
| M11 | index.ts 放行所有 AI_THOUGHT | 304c0d78cce1 | thought | 1/4，thought:54 旁观者 1 可见 |
| M12 | index.ts 删除遗言进度 | 224538a6a262 | last-words | 2/9，last-words:244 缺失整对象 |
| M13 | targets.ts 上警首轮去掉弃权 | 5d62817ed83e | sheriff-projection | 1/7，sheriff-projection:132 缺 abstain |
| M14 | index.ts 重投回到首轮候选 | da4409f709a2 | wolf-vote-visibility | 1/3，wolf-vote-visibility:72 应为 [2,3] |
| M15 | index.ts 去掉存活狼的存活判断 | 2e6158c3331b | tests/server, tests/security | 0/796，82 文件仍绿 |
| M16 | index.ts 首轮候选改空数组 | 3041a287a93d | tests/server, tests/security | 0/796，82 文件仍绿 |
| M17 | index.ts 本人都显示女巫 | 38d6ce70d33c | property | 1/1，property:32 seed 1 身份不符 |
| M18 | knowledge.ts 清空狼队友 | 6f92e78999f7 | project | 1/15，project:156 队友为 0 |
| M19 | knowledge.ts 清空查验 | 599b07b6a393 | knowledge | 1/8，knowledge:109 仅有一次查验丢失 |
| M20 | knowledge.ts 解药始终可用 | 7394d3d4f0f9 | knowledge | 1/8，knowledge:140 用后状态错误 |
| M21 | knowledge.ts 禁用开枪 | 09feae44ead5 | knowledge | 1/8，knowledge:218 开枪时为 false |
| M22 | injection.ts 放行 301 字 | 1eaa9e57b43e | project | 1/15，project:270 超长返回 ok |
| M23 | index.ts 删除竞选视图 | eed78f757d07 | sheriff-projection | 1/7，sheriff-projection:116 缺 vote |
| M24 | index.ts 回显恒 null | 279e8d601b1b | pending-decision | 1/1，pending-decision:51 应为 speak |
| M25 | index.ts 忽略天亮公告 | 2e68167a8262 | sheriff-projection | 1/7，sheriff-projection:58 公布后仍 9 人 |
| M26 | index.ts 写入输入 day | 9bfbb2345e09 | project | 1/15，project:124 两次结果不同 |
| M27 | index.ts 增加函数属性 | a6b0160bd2fe | project | 2/15，project:124 及 JSON 往返失败 |
| M28 | injection.ts 声明中“在白天”改“曾经” | 0566f40fa099 | tests/server, tests/security, tests/shared | 0/865，89 文件仍绿 |
| M29 | history.ts 仅接受缺省来源 | da05915d3e9d | prompt-source, injection | 4/14，prompt-source:185 明确自主竞选原话缺失 |
| M30 | speech-source.ts 取消引用的真实阶段检查 | 1f5ef806e02f | speech-source | 2/22，speech-source:175 错阶段仍认定代发 |

三条仍绿变异另用独立断言逐条验证。首次把补充脚本嵌入运行器时换行转义错误，`SyntaxError` 退出 1，未执行注入。更正运行器后重新确认相同改后摘要。种子 20261117，首夜刀 6，白天 2 自曝，次夜剩余狼 3、8 先投 1 与 4 触发重投。九席逐个检查，出局狼与好人不能有两键，存活狼的开放状态、全部候选及目标必须相符，首轮 `[1,4,5,7,9]`，重投 `[1,4]`。另将 §2.6 完整固定句与 `buildSystemPrompt` 逐行比较，精确出现一次。M15、M16、M28 各退出 1 报 `ERR_ASSERTION`。未改版与逐字节恢复后均退出 0，`PASS 9 observer x 2 wolf ballots`、`PASS exact line count 1`。补充断言没有写进仓库。

### R6.6 五维结论与后续建议

| 维度 | 判断 | 依据与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-438、C-439 违反 §2.7、§2.9 和 AC-16/24/25。将原话与判断建立在同一批可信凭据上，排除不得增加可见材料 |
| 规则 | FAIL | FR-30 与 RFC-011 的 Unicode 口径优先，按 C-442 修复。TEST-1 的 C-443 要补能失败的断言。引擎依赖和裁决未改，无新增依赖 |
| 安全 | FAIL | C-440、C-441 违背 F12、SEC-5 和 C-28。按观察者当时权限派生外部响应。会话隔离、注入转义和私密降级直接过滤通过 |
| 性能 | PASS | 来源在一次投影中按序扫描并用局内序号索引，无新增外部请求或跨局缓存。保留全量可见历史的 Q-007-1，未做并发压测 |
| 可维护性 | NEEDS WORK | 分离 history 渲染便于验证，旧凭据的候选维护与历史判断仍分散。把冲突、迟到、缺省字段、有效对照合并进可参数化的回归样本 |

**非阻塞建议。** §6 写有四阶段和有无待决，`property.test.ts:8-39` 实际固定三个阶段且始终 `pending:null`。建议加第四阶段及有权限的待决输入。`tests/server/stream.test.ts` 原已超 STYLE-6 的 400 行，本次等行改样本后仍 695 行，后续按场景拆分。另需明确 AC-9 的比较输入。#35 发言后紧跟 #36 只有座位、`reason='model-error'` 与同文短句的旧凭据，原事件直接调用 `isVisibleTo` 为假，`project` 按 C-437 先补实证阶段后可见 #36。这里按 C-437 保留有凭据的公开提示，建议 §2.3 及测试都写明先核实完整前缀再逐条判定，并对照无凭据样本继续收窄，不能因缺阶段就一概公开。

**收尾。** 副本 `git status --porcelain --untracked-files=all` 为空，含忽略项的清单为 52,284 条。逐类核对仅本轮依赖及缓存、构建、覆盖率和脚本对局产物。不跟随联接枚举，核实 675 个目标均在副本依赖树内。初次收尾检查因 Git 为 13 个带空格的依赖路径加引号而中止，复核清单后 `git worktree remove` 正常解除登记。Windows 仅余 node_modules，核对 354 个真实目录、675 个内部目录联接、0 文件，整体送回收站，原路径匹配 1 项，原目录与登记均已消失。未触及主会话的抽查副本。

本轮未发现需要新增玩法裁决的分支。评审落盘仅含本节与 RFCS 索引，不变更其他 RFC 状态，不提交、推送或合并。

## Round 7 -- 2026-12-23

**Changes requested · High**。原六项复现路径均已修复，逐项回退都使测试失败。C-440 至 C-443 关闭。C-438、C-439 在相邻旧记录上仍可复现同类误引，另有两个既有权限问题 C-444、C-445。全量通过不能消除这四个阻塞。

### R7.1 独立范围与实跑证据

新上下文，未参与实现。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`。索引 §2 原为 Implemented，§3 和 RFC 抬头的唯一直接前置 005 已 Reviewed。第六轮完整评审可追溯，`0c82be8f256480defe732d194ec6f54c2cfcfcb9..c689dda7c481cfc5618591f05279b56c9b045417` 仅一提交、26 文件。按 §8.3、§8.11 至 §8.13 核对投影、共享事件和校验、原话封装、提示、路由、计时、测试与文档。人工探索沿本轮修改及相邻操作，因同席权限扩大到动作回执、等待、遗言、移徽和显式真相。C-7、C-40、C-54、C-434 至 C-437 及 §8.202 对旧 008 查询参数的裁决沿用。真相授权冲突另记索引 §8.203。

双副本均在 `C:/Users/10713/AppData/Local/Temp/`。用 `git worktree add --detach` 建立 F（`h07r7f-9ad31`，全量）和 P（`h07r7p-9ad31`，定向基线、变异及独立复现），核对 `git worktree list --porcelain`。无补丁、额外输入或未跟踪文件。安装前及探针恢复后，原件、F、P 均为上述末提交，`git status --porcelain --untracked-files=all` 为空。三处均核实 830 条受控路径与文件存在性。SHA-256 逐处一致。

```text
git ls-files -s -z  8ec54e5b4c986f9d7eb69758ec983b5c0d36df128abbbb850088fa5d80e614bc
git ls-files -z 顺序下的路径、空格、文件 SHA-256，以 LF 连接
d7823f450f8edaf879375e6889033a2709c6ee95c8d763742110013e65e0d4e6
pnpm-lock.yaml  69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34
```

Windows，Node v22.24.0、pnpm 10.33.0、Python 3.12.16、ffmpeg / ffprobe 9.0.2、Playwright 1.65.1。按 README 进程内指定 HOWL_PYTHON 和 FFmpeg 所在目录。两树各自安装、缓存、输出和对局，测试 TEMP/TMP 各在本树 `node_modules/.cache/review-temp`，E2E_PORT/PERF_PORT 分设 49710/49711 与 49712/49713。两处 `pnpm install --frozen-lockfile` 均退出 0，`resolved 281, reused 281, downloaded 0, added 281`。Node 提示 UNDICI-EHPA 为实验性。以下定向命令在 F 全量前以及 P 变异前、恢复后均退出 0。

```text
pnpm exec vitest run --project unit tests/server/project tests/server/inject tests/shared/schemas.test.ts tests/server/llm/prompts.test.ts tests/server/llm/prompt-source.test.ts tests/server/llm/legacy-thought.test.ts tests/server/sheriff-projection.test.ts tests/server/sheriff-integration.test.ts tests/server/wolf-vote-visibility.test.ts tests/server/last-words.test.ts tests/server/stream.test.ts tests/server/night-actor-visibility.test.ts tests/server/night-query-visibility.test.ts --reporter=verbose
Test Files  22 passed (22)
Tests  242 passed (242)
```

F 顺序执行，全量无筛选。摘录关键输出如下。

```text
pnpm test (exit 0)
Test Files  62 passed (62)   Tests  619 passed (619)
[meta] lint 退出码 0，用时 5101ms
[meta] format:check 退出码 0，用时 5912ms
[meta] typecheck 退出码 0，用时 11363ms
[meta] unit 退出码 0，用时 14120ms
Test Files  129 passed (129)   Tests  1317 passed (1317)
All files        |   95.92 |    89.75 |   98.63 |    96.9 |
[meta] build 退出码 0，用时 1005ms
[meta] dist sha256 9b1278c48e6cf832641260770d71faff126ab750f27ececa47b1b06e363b9f61
Test Files  12 passed (12)   Tests  90 passed (90)

node dist/server/index.js (本地脚本验证 exit 0，生产模式 HOWL_FAKE_AI=1，端口 49714，种子 90210)
health=200, 9 scripted seats, 9 cross-session 404, 9 ignored hints, hidden timers=6, active timers=3, private chat matches=3, public copies=0
service stopped

pnpm test:e2e (exit 0)
Running 145 tests using 2 workers, shuffle seed 42
145 passed (2.5m)
node scripts/trace-check.mjs . (exit 0)
0 failure(s), 15 warning(s)
git diff --check 0c82be8..HEAD (exit 0，无输出)
```

共 2,026 项基本检查，含类型、静态、格式、引擎覆盖率（行 96.90%、分支 89.75%，满足 TEST-2）、全新 pnpm build、产物扫描及健康检查。另启产物，以同一席常规与指定 shoot 查询作对照，三次狼聊回执等于刷新后本人记录。PRD 类型 game + web app，核查回合、可见范围、会话、重放和 Chrome 端到端，含 360/1366 整局、查验、语音交接、回退和复盘。按 CR-031 其他浏览器未实测。首屏入口、布局和无界面批量对局未改，专项性能、专项无障碍及 selfplay 为 N/A。无商店、手柄、实时帧预算或数据库迁移。按 Q-007-2 只验 SDK 请求与脚本，无付费模型或云端语音实测。生产写入、实时总线和补发仍归 010，赛后消费不在本轮验收内。

### R7.2 上轮逐项双向验证

P 在 F 通过后才开始。每次内存备份原字节，仅改表中一处，读回与目标字节全等后运行 `node node_modules/vitest/vitest.mjs run --project unit tests/server/<用例>.test.ts --reporter=verbose`。下表每次退出 1，均为目标断言失败，非环境错误。旧版指 `git show 0c82be8:<路径>`。每行给出 SHA-256 前 12 位，恢复后与左侧摘要相同且全字节相等。第一次输出摘录中部被控制台截短，按同样基线、九次变异、恢复次序重取完整证据。最终同组 22 文件 242 项全部再过。

| 项 | 单处回退及摘要 | 实际失败 / 总数与断言 |
|---|---|---|
| C-438 | speech-source.ts 用旧版，d0f783c4308f → 5b151116dc91 | project/late-speech 6/9，提示重新含“我先过。”、隐藏故障改变署名 |
| C-439 | prompts/history.ts 用旧版，a1aa2566b7b1 → a87b23729c84 | llm/legacy-thought 8/14，旧判断可见性 expected true to be false，真实退水判断也丢失 |
| C-440 | games.ts 让查询覆盖默认待决，96a0df52d36b → 42d59f10c2a2 | night-query-visibility 6/10，显式查询与缺省视图、目标不再相等 |
| C-440 | knowledge.ts 用旧版，197e11311e65 → bad4ba368afd | night-actor-visibility 1/8，尚未用药时 expected 5 to be null |
| C-441 | turn-timer.ts 去掉夜间等待过滤，c9d610d65e08 → 3b700b304284 | night-query-visibility 9/10，expected { phase: 'NIGHT_SEER', …(3) } to be null，另见 NIGHT_HUNTER_SHOOT |
| C-442 | injection.ts 改回 UTF-16 长度，f9af72a63def → 3d77d1997a34 | llm/prompt-source 1/12，299 个汉字加 😀 返回 200 却缺整句原话 |
| C-443 M15 | project/index.ts 取消狼存活检查，1e803043d117 → fef55c2d1900 | wolf-vote-visibility 1/4，2 号意外含 wolfVoteOpen |
| C-443 M16 | 同文件清空普通候选，1e803043d117 → 4cdb4ab5897a | wolf-vote-visibility 2/4，3 号 expected [] to deeply equal [1,4,5,7,9] |
| C-443 M28 | injection.ts 从声明删“在白天公开发言”，f9af72a63def → 3ac81265aeee | inject/injection 1/8，固定声明全文不等 |

正向复查使用本轮定向用例及 P 中 `node --import tsx --input-type=module` 内存脚本（均退出 0，记录观测值，业务错误见下节）。种子 20261117。

- C-438 的 7 号 #35 后 8 号 #36 先开口，缺引用、指 999、错引 PK 均存疑。插入私密用药故障不改署名，合法迟到引用仍认系统，8 号同文和显式自主保留。C-439 的 #35 系统/存疑、#36 本席判断，排除前后不显示判断。提交前 #34、原话及转场后版本同验，真实退水和自主判断均保留。两项另有同源失败，见 R7.3。
- C-440、C-441 的测试夹具首夜使用兼容 WOLF_KILL，另用真实逐狼聊天、准备、投票、1 查 2、4 不用药、全员不上警和跳过遗言。首刀 4 时女巫在查验期看不到 4，用药期看到 4。2 自曝后次夜刀 6，已出局 4 看到 null。首刀 6、2 自曝后改刀 5，1 查 7、4 毒 7，等开枪时 9、6、2 无目标，未公布的 5、7 未从公开存活名单消失。每处 witch、vote、shoot、badge-transfer、kill、check 与默认查询同视图，wolf-vote 400。首刀 5 时 6 等查验、用药、开枪均为主计时 null、独立 NIGHT。行动者 37 秒过 5 秒仍有 32 秒，两处一致。确认狼保留票型、无个人计时，重投恢复。白天合法票与显式真相正例通过。
- C-442 的种子 15，2 号 HTTP 发言、3 号 SDK 请求。300 汉字、298/299 汉字加 😀 均 200、存档和原话完整，300 汉字加 😀 返回 400，历史不变。C-443 逐字断言及 2 自曝后的九席矩阵见 AC-11、20。

### R7.3 仍阻塞的四项

**C-438 · 权限不明的旧故障能使代发重新变成原话。** `src/server/project/speech-source.ts:87-99,148-175` 在核实旧记录能否公开之前就清空 previous，缺阶段时也不能通过 suspectCandidate 收窄。用 `sheriffSignupTrace`、`skipSheriffElection`、step 生成 7 号 #35 未标注“我先过。”。末尾追加公开旧凭据 `{seat:7,reason:'model-error',fallbackText:'我先过。'}`。在两者间插入公开标记 `{seat:4,reason:'model-error',fallbackText:'异席旧记录'}`。两条均通过 DegradedPayloadSchema。中间记录无发言依据，effectiveVisibility 为 server，九席均无权见到。但九席均从 system、无引用原话、凭据指 35，变成缺省来源、有引用原话、无已核实凭据。按 prompt-source 的 decide + 本地 fetchImpl 捕获 1 号实际 SDK 请求如下。

```text
none    quote=false progress=true  hiddenText=false
server  quote=false progress=true  hiddenText=false
night   quote=false progress=true  hiddenText=false
unknown quote=true  progress=false hiddenText=false
```

前三者分别不插入、中间标 server、加 NIGHT_WITCH。末尾补 DAY_SPEECH 以后，unknown 的结果仍从 system 变成 uncertain，补有效 speechSeq=35 才完全一致。按 FR-9、D68、C-437 和 AC-24 至 26，让不能证明公开的旧记录保留在审计中，不能消耗其他席位的公开凭据。补无阶段、明确阶段与有效引用三个对照。

**C-439 · 冲突动作或阶段能使无依据的旧判断重回模型。** `src/server/project/speech-thought.ts:10-28,73-83` 在核实同席序号前按声明的动作或阶段提前退出，`src/server/llm/prompts/history.ts:19-34,219-221` 因而将其当作其他判断放行。同一 #35 写 system 或 uncertain，#36 为 self:7 的 `AI_THOUGHT {seat:7,decisionSeq:35,reason:'旧发言判断'}`，中间无其他动作。再分别加 `decisionAction:'SPEECH_SKIP',phase:'DAY_SPEECH'`、仅加 `phase:'NIGHT_WITCH'`。AiThoughtPayloadSchema 均接受。两种来源、两组冲突在 7 号实际请求中均出现“你当时的判断：旧发言判断”，排除 #35 后仍出现。1 号不可见。无扩展字段或正确 SPEECH、DAY_SPEECH 时两种来源均不出现，speaker 的正常判断可见。本轮改动删除了旧版对已知非自主同序号的直接阻止。按 FR-9、UI-8、AC-16/25，先核对本人实际发生的决定，声明矛盾不能单独证明另有动作。给真实过麦、退水、投票留正例。

**C-444 · 夜间计时已隐藏，错阶段操作仍在回执和刷新中泄露相位。** 既有问题。沿 R7.2 的首刀 5、6 号村民路径，6 在查验、用药、首夜遗言后的开枪阶段均 pending=null，两处计时均隐藏。以当下主视图 version 向同局 `POST /actions` 交本人 SPEECH_SKIP，返回 200 和 self:6 的 REJECTED，刷新后 privateEvents 仍有“阶段 NIGHT_HUNTER_SHOOT 不接受 SPEECH_SKIP”。单死 5 号即可确定猎人及狼刀。提交同局 START（seed 20261117、mode slaughter-side、playerSeat 6、ts）也返回 200，此时拒绝事件无 seat，publicEvents 中可见“阶段 NIGHT_HUNTER_SHOOT 不接受 START”。两条路径同样读到 NIGHT_SEER、NIGHT_WITCH。正常等候无该信息，5 号仍可完成开枪。

`src/engine/step.ts:219-231` 拼入原始相位，`src/engine/reject.ts:21-29` 确定频道，`src/server/routes/games.ts:513-522,598-603`、`store/game-registry.ts:167` 及本次改动的 `project/index.ts:99-123` 按频道返回完整消息。按 C-28、FR-9/11、SEC-5、007 §2.2，在共用可见历史中处理新旧拒绝消息，保留序号、错误码及服务端原始重放，008 入口核实无席动作。两类回执和刷新均应不含隐藏阶段，合法本人动作与白天拒绝仍可用。

**C-445 · 尚能作决定的出局者可提前按身份挑人。** 既有 013 真相门禁，涉及 024 遗言、022 移徽及本次 007 §8.13 测试的相邻授权。用 buildApp、同会话脚本建局、完整 step 事件逐步 appendEvents，每步 stateOf 重放相等。保持三狼投票、1 查 2。以下为本人 GET 主视图及 /truth 结果。

| 路径 | 交接及实际结果 |
|---|---|
| 本人 5 被刀、4 毒 7、全员不上警 | #38 遗言前 403。#39 5 跳过后等 7，pending=null，200 返回九席、狼 [2,3,8]。#41 7 跳过后 pending=shoot 才重新 403。5 可实际枪杀 2，#44 进入白天后 200 |
| 本人 6 被刀并唯一上警，竞选发言后留警，4 毒 7 | #42 遗言前 403。#43 6 跳过后等 7 已 200，#45 pending=badge-transfer 仍 200。可移交给 1，#47 定序后 200 |
| 同一警长单死，女巫不用药 | #40 遗言前 403，#42 移徽时 200，#44 交给 1 后 200 |
| 正常对照 | 单死猎人遗言及开枪均 403，交枪后 200。刀 6 毒 5 时 5 无枪，交完遗言后 200。普通 6 单死无警徽，遗言后 200 |

`src/server/routes/games.ts:223-240` 使用 `src/server/view/truth.ts:14-35`，只挡当前开枪和本人尚未发言，未计 `src/engine/phases/last-words.ts:88-135` 的后续待决。客户端 `GameFooter.tsx:77-88,143-145` 在移徽当下隐藏观战条，不能替代服务端授权。没有对上述双死组合做浏览器专项，已独立证明 HTTP 返回全部身份。

**冲突处理**。SEC-6 的出局是必要条件。PRD D35、FR-10/11/29，F27、F28 和 013 §2.3、§9 将真相限于观战，024 §2 和 §8 沿用有待决定时锁定。022 描述的死亡公布不等于可读全员身份。`tests/server/sheriff-integration.test.ts:507-527` 在 DAY_BADGE_TRANSFER 明确要求 canSeeTruth(deadCandidate) 为 true，本轮该测试也绿，与前述授权冲突。按上位要求登记 §8.203。建议 013 依据服务端尚待交付的遗言、枪权和警徽决定统一守卫，覆盖等待、交接、交出后三段，更新 022 旧断言。禁止把待开枪标记带入公开视图。两项相邻问题都不是本轮计时改动新引入，修复涉及的其他模块须由主会话核对批准范围。

### R7.4 逐条验收

以下均指本轮实际运行的测试。名称省略 tests/server、project 子目录与 .test.ts 后缀。部分通过指仓库断言通过但独立反例仍失败。

| AC | 结果与退化时会失败的断言 |
|---|---|
| 1 | 通过。project:112-133 同入参深等、序列化快照不变，不建 LLM 即可调用 |
| 2 | 通过。property 的 checked=9000、本人身份/生死/待决、单一 role、无发牌表，五角色生死、四阶段、狼聊/查验有无及五种待决取值 |
| 3 | 通过。project:150-161 狼两队友不含自己、好人空，wolf-vote-visibility 另核实出局狼队伍记录 |
| 4 | 通过。knowledge:100-127 查验天数、目标、结果与其他八席空值，property 对历史条数 |
| 5 | 通过。knowledge:131-154 未用药与用了解药，project:164-171 非女巫两项 used |
| 6 | 通过。knowledge:157-232 死猎人开枪真、白天假，night-actor-visibility 本人开枪及他人假。真相门禁另见 C-445 |
| 7 | 通过。knowledge:236 起验证实际刀口，night-query-visibility 未到阶段和已出局均 null，C-440 两处回退均红 |
| 8 | 通过。partition:149-194 九席分区无交集、无 server，project:222-230 非狼无 wolves |
| 9 | 部分通过。partition:204-356 逐条折叠、旧凭据独立对照、仅座号不公开、重放及排除。未获权旧故障改变后续公开集合，见 C-438 |
| 10 | 通过。project:235-239 JSON 往返深等 |
| 11 | 通过。project:243-252 尖括号转义且仅一个闭合，injection:110-120 独立整句及两种系统提示各一行，M28 红 |
| 12 | 通过。project:255-260 同文逐字相等，injection 三种发言的混合字符与转义，prompt-source 实际请求原文 |
| 13 | 通过。project:267-271 过长错误码，prompt-source:40-104 验 HTTP 400、未写入及合法上界，C-442 变异红 |
| 14 | 通过。injection:45-108 共 20 种样本，单一封装、输入快照、伪标签不赋权、代发只留进度 |
| 15 | 通过。thought 检查本人私有且八席不可见，legacy-thought 验证其他席位提示无旧判断 |
| 16 | 部分通过。project:275-300 和 prompt-source 排除指定序号、同文真实原话单独入槽。C-438、C-439 反例仍误引 |
| 17 | 通过。sheriff-projection:109-127 公开警徽、候选/警下集合和身份位，无暗票箱，speech-projection 验非竞选 phase=null |
| 18 | 通过。sheriff-projection:21-69、sheriff-integration:476-522 公布前九席存活无死亡事件，公布后移出并列入 deadSeats |
| 19 | 通过。sheriff-projection:129-171 首投含弃权、重投无弃权、移交排除自己与死者、起点集合。speech-projection:398-414 无指向为空 |
| 20 | 通过。wolf-vote-visibility 九席逐一检查出局狼保留历史但无票键，只有 3、8 首轮 [1,4,5,7,9]、重投 [1,4]，M15/M16 红 |
| 21 | 通过。last-words:234-293 核对名单、已说、当前、自身、模式，目标空，九席均无待开枪标记。另见 C-445 |
| 22 | 通过。speech-projection 五个真实发言相位逐项核对顺序、首位未发言、后续、本人状态及 next，警长在场增归票，结束缺键 |
| 23 | 通过。pending-decision 跑 19 个值及 null 原样回显，speech-projection 验可选缺省，typecheck 核实类型。外部参数不能授权 |
| 24 | 部分通过。shared/schemas、speech-source、late-speech 验三来源、六阶段、迟到错引、跨局、过麦与伪造，C-438 仍阻塞 |
| 25 | 部分通过。prompt-source 覆盖本人、听众、遗言、狼聊、票型与无诊断。legacy-thought 分三种序号及排除前后，C-438、C-439 的 SDK 对照失败 |
| 26 | 部分通过。night-visibility:246 起及 partition 核对新旧私密记录、死亡前后、逐段截断、有效权限与重放。C-438 影响衍生信息，C-444 另影响普通历史 |

### R7.5 五维与收尾

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | §2.3、§2.9 仍有两条旧记录反例，按 R7.3 补证后再关 C-438、C-439 |
| 规则 | FAIL | UI-8、SEC-5 与 C-28 需覆盖派生材料和拒绝消息。未改引擎规则或依赖，未见新增 ARCH-11 未裁决分支 |
| 安全 | FAIL | C-444、C-445 使等待者或尚能行动者获取隐藏信息。入口与刷新统一授权，保留正常时限和观战 |
| 性能 | PASS | 本次新增按可见序列建立局内索引，没有增加外部查询或跨局缓存。保留 Q-007-1 的全历史口径，未压测 |
| 可维护性 | NEEDS WORK | 非阻塞建议把夜间查询夹具首夜兼容刀替换为真实逐狼投票，减少夹具与 HTTP 生产路径差异。旧记录组合加入参数化测试 |

**收尾**。按 SUBAGENT-REVIEW §3 双副本规则，F 全量通过后只在 P 做变异，前后定向均过，三处同版同字节，省去恢复后的第二次全量。清单检查最初仅识别 UUID 日志名，另核实 P 的 r7.jsonl 是本轮 SDK 替身指定 gameId 产物。F、P 干净，含忽略项分别 53,578、51,827，均为本次依赖、缓存、临时文件、脚本局、构建、覆盖率及浏览器结果。逐树核实绝对路径、HEAD、Git 登记和清单后正常 git worktree remove 各退出 0。Windows 各剩 node_modules，未跟随联接枚举，各 354 个目录、675 个内部联接、零文件。分别整体移入回收站且各匹配原路径一项，实际路径与登记均消失。原件写入前仍干净，评审仅追加本轮及更新 RFCS.md，未提交、推送或合并。

## Round 8 -- 2026-12-23

**Reviewed · Low**。上轮 C-438、C-439、C-444、C-445 均有正向复现和反向回退证据，全部关闭。投影保留公开事件、夜间等待者不再从拒绝中获知行动阶段，真相等本人最后一次决定完成后开放。同版 013 的面板缺项与真相日期另记 C-446、C-447，输入给界面的公开投影已包含对应事件，不影响本 RFC 的判定。

**范围**。索引原为 Implemented，直接前置 005 与抬头一致，已 Reviewed。核对第六轮完整评审、第七轮未关闭项、§8.11 至 §8.15 和 `c689dda7c481cfc5618591f05279b56c9b045417..439304a`，一个提交、25 文件。沿用 C-28、C-40、C-54、C-434 至 C-437、§8.202 至 §8.203。依 REVIEW-PROMPT §2 窄复核旧记录、本人判断、夜间拒绝、观战与关联测试，扩大验证到 008 读写回执、022 警徽、024 遗言、013 真相、终局按席回查。上轮已关闭的 C-440 至 C-443 仍核对本轮实跑断言。010 生产代发及实时接线、014/023 原话回放与归责沿用 §2.9 分工，未替这些后继签署结论。

### 同版独立实跑与隔离

本轮 007 R8、013 R5 的评审者在全新上下文独立取证，依 WORKFLOW §6 共用本次同一版本的命令。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/five-role-playtest-plan`，HEAD `439304a4586c05f057670dff6b5df69dabdbeb2d`。无补丁、未跟踪输入、旧日志、环境文件或旧产物拷入。用 `git worktree add --detach` 建立全量副本 F 和探针副本 P。首次普通权限核验遇 Git 所有权提示，改在建树时的权限下核验，未改全局配置。

```text
F C:/Users/10713/AppData/Local/Temp/h078135f-3c4ab
P C:/Users/10713/AppData/Local/Temp/h078135p-3c4ab
原件、F、P 安装前与恢复后均为上述 HEAD，git status --porcelain --untracked-files=all 为空
835 paths, SHA-256
git ls-files -s -z     e91f649089e53c8e091d142fd2801b31d15d56506de6a1eabb7f812cb786e973
按 git ls-files -z 顺序，路径 + 空格 + 文件 SHA-256，LF 连接
3835e4e83cdd5b83e013dfac857eec079577ca1be05ea222d7c69765258880aa
pnpm-lock.yaml         69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34
```

Windows，Node v22.24.0、pnpm 10.33.0、Python 3.12.16、FFmpeg / ffprobe 9.0.2、Playwright 1.65.1。进程设置 HOWL_PYTHON 和 FFmpeg 的 PATH。F、P 分别使用端口 47810/47811 与 47812/47813，独立依赖副本、构建和测试设置文件同字节，各自使用本树缓存、对局与 `node_modules/.cache/review-temp` 作为 TEMP/TMP。两处 `pnpm install --frozen-lockfile --offline --package-import-method=copy` 均退出 0，281 个包。先在 F 跑以下定向命令、基本门禁、生产产物九席检查、Chrome，再在 P 跑以下两条定向基线、逐项变异及恢复后定向复跑。三次定向检查各自退出 0，断言覆盖下表全部变异目标。

```text
pnpm exec vitest run --project unit tests/server/project tests/server/inject tests/shared/schemas.test.ts tests/server/llm/prompts.test.ts tests/server/llm/prompt-source.test.ts tests/server/llm/legacy-thought.test.ts tests/server/sheriff-projection.test.ts tests/server/sheriff-integration.test.ts tests/server/wolf-vote-visibility.test.ts tests/server/last-words.test.ts tests/server/stream.test.ts tests/server/night-actor-visibility.test.ts tests/server/night-query-visibility.test.ts tests/server/night-rejection.test.ts tests/server/truth tests/server/notepad-isolation.test.ts tests/server/death-matrix.test.ts
Test Files  27 passed (27)
Tests  293 passed (293)
pnpm exec vitest run --project client tests/client/truth tests/client/shoot.test.tsx tests/client/spectator.test.tsx tests/client/event-panel.test.tsx
Test Files  5 passed (5)
Tests  56 passed (56)

pnpm test (exit 0)
Test Files  63 passed (63)
Tests  629 passed (629)
[meta] format:check 退出码 0，用时 6200ms
All matched files use Prettier code style!
[meta] lint 退出码 0，用时 17867ms
[meta] typecheck 退出码 0，用时 19168ms
[meta] unit 退出码 0，用时 15624ms
Test Files  131 passed (131)
Tests  1347 passed (1347)
Statements   : 96.07% ( 1249/1300 )
Branches     : 89.95% ( 896/996 )
Functions    : 98.63% ( 288/292 )
Lines        : 97.08% ( 1131/1165 )
[meta] build 退出码 0，用时 1577ms
[meta] dist sha256 3e2d74a3d23840d98f709646769d79957192ed59b1e91842807ba56d34f056d9
Test Files  12 passed (12)
Tests  90 passed (90)

node --input-type=module (exit 0, PORT=47814, NODE_ENV=production, HOWL_FAKE_AI=1, seed=90210)
dist/server/index.js: health 200, 9 seats, 9 cross-session 404, 9 truth 403, 9 pending=shoot unchanged, 3 private chats, 6 redacted rejections, all refresh and timers OK

pnpm test:e2e (exit 0)
Running 145 tests using 2 workers, shuffle seed 42
145 passed (2.5m)
```

基本检查共 2,066 项。引擎行及分支过 TEST-2，清空后生产构建、产物扫描、服务健康与开发代理均随 meta 通过。九席各自开局，跨会话、显式查询、/truth、/timer、私聊或过麦的 POST 与刷新均核实。Chrome 覆盖桌面和手机（含 1366、360 整局）、遗言、手账、语音合成替身和回退。运行有 UNDICI-EHPA 实验性提示及 NO_COLOR 被 FORCE_COLOR 覆盖的提示。其他浏览器按 CR-031 未实测，未调用付费模型。未改首屏或批量自对局流程，性能专项和 selfplay 不适用。产品类型据 PRD 为游戏与浏览器应用，核查规则、接口、视野、交互与兼容。商店认证、手柄、逐帧预算、账号、离线同步、SEO 和存档迁移按 RULES §1 不适用。

按 SUBAGENT-REVIEW §3 双副本规则，F 全量通过且无变异。P 单处改动均先备份并断言目标唯一、写入后字节命中、测试退出 1，再用原始字节恢复并逐一校验。下表列 SHA-256 前 12 位，恢复值均与左列相同。P 恢复后 293 + 56 全过，独立内存复现实验未改受控文件。三处复查同版同字节，省去第二次全量。分别核对实际路径、HEAD、登记、清洁状态及含忽略项清单（F 53,580，P 51,955，仅本轮依赖、缓存、脚本局日志及 F 覆盖率、构建和浏览器结果）。正常 `git worktree remove` 各退出 0，解除登记后各只余 node_modules。未跟随联接枚举，均为 354 个目录、675 个树内联接、0 文件。整树移入回收站并各核实原路径一项，目录与 Git 登记均已消失。写报告前原件与索引仍干净。

### 四项阻塞复核

**C-438 关闭**。按上轮 sheriffSignupTrace、skipSheriffElection、step 生成 7 号 #35，late-speech 复跑“我先过。”及 4 号误公开的无阶段故障，九席均只读到 7 号对应的公开凭据。另在 P 用相同路径及标记文本，比较无插入、server、NIGHT_WITCH 和缺阶段四种中间记录，末尾分别为缺阶段、明确 DAY_SPEECH、带 #35 引用。各席原文均标 system、末尾凭据指 35。1、7 号走 decide + 本地 fetchImpl 拦截实际 SDK 消息，其他席走 buildUserMessage。原始输出 `C438 cases 108 leaked quote/hidden 0`。更早的先写凭据顺序仍跳过隐藏故障，不能跨过真实过麦。

**C-439 关闭**。P 同一 #35 使用 system、uncertain、speaker，#36 为 self:7 判断，decisionSeq=35。分别带过麦声明与 DAY_SPEECH、仅带 NIGHT_WITCH 或无扩展字段，交叉排除 #35 前后及 7、1 号。经 schema 和 SDK 请求检查，仅 7 号有证据的自主判断可见，输出 `C439 SDK comparisons 36 all matched`。两个内存脚本均退出 0。legacy-thought 还验证提交前、原事件、转场后版本和实际过麦、退水、投票。

**C-444 关闭**。night-rejection:99–252，首刀 5，6 在狼聊、首投、重投、查验、用药、开枪六阶段均为等待者。每阶段提交过麦、重复 START 和七项夜间操作，回执与刷新同序号、受众不变，统一 PHASE_MISMATCH 和“当前无法执行此操作，请查看本轮提示。”。原审计保留阶段和具体拒绝。排除单条、旧文案、天亮再查、终局按 6 与 9 两席截断均无子阶段。白天错误、女巫自救错误、合法用药和本人开枪仍有效。

**C-445 关闭**。在 P 用 `node --import tsx --input-type=module`，GameRegistry、buildApp、scripted，种子 20261117，2/3/8 各准备并投刀，1 查 2，4 毒指定席或不用药。全员不上警或指定一席独自竞选发言后留警。逐次 submit 核实无拒绝与 replay 等价，按本人会话读主视图、/truth、刷新。主视图顶层许可与 HTTP 状态一致。各路径都未使用真实模型，脚本退出 0。

| 本人及触发 | 交接实测，编号为该路径实际事件序号 |
|---|---|
| 5 被刀，毒 7 | #35 遗言 403，#36 已跳过、等 7、pending 为空仍 403，#38 开枪 403，带走 2 后 #41 公开发言阶段 200 |
| 6 持徽被刀，毒 7 | #39、#40 等遗言及 #42 移交前均 403，交给 1 后 #44 定序 200 |
| 6 持徽单死 | #37 遗言、#39 移徽 403，交给 1 后 #41 定序 200 |
| 5 兼警长被刀，毒 7 | #39、#40、#42、#45 依次为遗言、等 7、开枪、等移徽，均 403。#47 定序 200 |
| 正常对照 | 5 被毒无枪，#36 说完即 200。普通 6 单死 #35 说完即 200。单死猎人 #35 待枪 403、#38 交枪 200 |

| 探针 | 单处回退及摘要 | 预期断言实际失败数 / 运行数 |
|---|---|---|
| A1 | speech-source.ts 恢复无条件清空 previous，342b6b1c5b18 → 4a69bcf05c1d | project/late-speech 2/12，legacy 与 phase 丢失 system 归属 |
| A2 | 同文件禁用向后跳过诊断，342b6b1c5b18 → 0dc13bbc1c24 | project/speech-source 1/24，先写凭据时丢失 system |
| B1 | speech-thought.ts 冲突动作直接返回 undefined，d269b7c785fd → f595faed4de6 | llm/legacy-thought 7/21，system 与 uncertain 判断重新进入提示 |
| B2 | 同文件非发言阶段直接返回 undefined，d269b7c785fd → 262fada89b74 | 同文件 7/21，冲突阶段的判断未被拦截 |
| C1 | project/index.ts 停用夜间拒绝过滤，0c368bc86aec → b8d902eaa3a9 | night-rejection 8/9，回执出现“阶段 NIGHT_WOLF_CHAT 不接受 SPEECH_SKIP”等 |
| C2 | 同文件仅恢复真实错误码，0c368bc86aec → a9bd134e252f | night-rejection 6/9，NOT_YOUR_TURN 代替 PHASE_MISMATCH |
| D1 | truth.ts 撤下多人遗言期间后续开枪检查，b6ee1068368f → 3538b4233dcc | truth-guard 1/10，5 已说等 7，预期 403 实得 200 |
| D2 | truth.ts 撤下持徽保护，b6ee1068368f → a94a2f75cb01 | truth-guard + sheriff-integration 6/20，持徽者在交徽前提前获准，旧移徽断言确实改为拒绝 |
| D3 | use-truth-view.ts 有许可字段即放行，81a129210283 → f21ed6ba648d | truth-gate 5/10，未轮到遗言、等枪或等徽时出现按钮 |
| D4 | 同文件撤下过期响应检查，81a129210283 → 50af073affdf | truth-gate 1/10，重新许可后前次迟到响应打开抽屉 |

### 逐条验收

下列均通过。路径省略 tests/server、project 与 .test.ts 后缀，具体列出退化将触发的断言。

| AC | 本轮测试和断言 |
|---|---|
| 1 | project:112–133 同入参两次深等，输入快照不变，独立调用无客户端 |
| 2 | property:71 起，1000 局面逐九席检查本人角色、生死、待决、唯一角色字段，禁止发牌表 |
| 3 | project:150 非狼空、狼只见另两名队友，wolf-vote-visibility:83 补出局后历史 |
| 4 | knowledge:100–127 查验目标、结果和天数对照，其他八席空 |
| 5 | knowledge:131–154 用药前后余量，project:164 非女巫两项均 used |
| 6 | knowledge:157 起与 night-actor-visibility 检查本人交枪阶段可操作、其余为假 |
| 7 | knowledge 刀口对照，night-query-visibility:7、night-actor-visibility:47 检查未轮到、死亡或错误查询拿不到刀口 |
| 8 | partition 九席互斥并集、无 server，project:207–230 非狼无狼队记录 |
| 9 | partition 逐条折叠和独立构造的旧凭据序号集，排除单条与重放不变。A1、A2 |
| 10 | project:235 JSON 往返深度相等 |
| 11 | project:243 标签与尖括号，inject/injection:112 两种系统提示逐行精确声明 |
| 12 | project:255 同文封装相等，inject/injection:142 三类混合文字，llm/prompt-source 核实实际请求 |
| 13 | project:267 超长错误码，llm/prompt-source:22 起校验含表情的 300 码点保留、301 拒绝无入库 |
| 14 | inject/injection:46–108 二十种对抗文本，标签隔离、输入快照、只允许自主原话 |
| 15 | thought:39–69 本席私有、其他八席无判断，llm/legacy-thought 检查旁人输入 |
| 16 | project:275 与 llm/prompt-source:296 排除指定序号且同文不混用。B1、B2 |
| 17 | sheriff-projection:109 起检查警徽、竞选、资格和无暗票箱，speech-projection:202 非竞选 phase 为空 |
| 18 | sheriff-projection:22–69 与 sheriff-integration 检查竞选九人存活无公开死讯、公布后移出死者 |
| 19 | sheriff-projection:129–171 首投含弃权、重投仅并列、交徽排除自己与死者、定序起点集合，speech-projection:398 无目标动作为空 |
| 20 | wolf-vote-visibility:83 起，2 自曝后只读历史，3、8 有首轮及重投目标，其余席无票键 |
| 21 | last-words:234–300 遗言名单、已说、当前、本人、模式、空目标和九席无待枪标记。D1、D2 另验授权 |
| 22 | speech-projection:186–397 五个发言阶段核对顺序、轮转、剩余、本人、归票及下一阶段 |
| 23 | pending-decision 对 19 值及 null 逐一回显，speech-projection:202–206 可选键缺省，typecheck 核对阶段类型 |
| 24 | speech-source:60 起六阶段、错引、同文、迟到、跨局、伪造和旧格式，late-speech 补非公开插入。A1、A2 |
| 25 | llm/prompt-source:229–309 本人、旁听、投票、遗言与狼聊真实请求，原话、票型、过麦保留，无诊断与错误判断。B1、B2 |
| 26 | night-visibility 与 partition 对照死亡前后、权限不明、截断、公开旧标记和重放。C1、C2 另验普通历史 |

### 五维与建议

| 维度 | 判定 | 发现及建议 |
|---|---|---|
| RFC 符合度 | PASS | 26 项均有自动断言，§2.3 已明确按完整前缀核实来源。后继继续保留同文不同序号样本 |
| 规则 | PASS | ARCH-8、SEC-5、UI-8 的投影与本人判断边界通过。last-words 复用 RUL-19 和 RUL-11，未增加 ARCH-11 未决分支 |
| 安全 | PASS | project/index.ts 的 visibleHistory 同时用于回执和读回。C-444 两条反例均已锁住，保留夜间错码对照 |
| 性能 | PASS | speech-source 的前向游标单向移动，未新增外部查询。按 Q-007-1 保留全历史，未压测 |
| 可维护性 | PASS | 共享 sentPrompt 捕获实际请求。建议夜间兼容夹具逐步补入逐狼投票对照，避免单靠旧 WOLF_KILL |

无本 RFC 阻塞。013 另按其独立结论处理。
