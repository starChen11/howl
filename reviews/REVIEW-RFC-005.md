# RFC-005 评审 · 狼人自曝与夜间私聊

> **评审会话**：独立 subagent，全新上下文；本会话没有参与本仓库任何代码 / RFC / 测试的写作。
> **日期**：2026-11-18
> **分支 / HEAD**：`main` / `6c830d8`（评审开始时 `git status --porcelain` 无输出）
> **结论**：**Changes requested**
> **整体风险**：**High**

## Round 1 -- 2026-11-18

**结论：Changes requested · Overall Risk Level: High**

三条阻塞：

1. **B1 · 从白天结束时 `enterNight` 仍然跳过 `NIGHT_WOLF_CHAT`**。第二夜起狼队根本没有夜聊阶段，`WOLF_CHAT` 无法提交；`tests/engine/vote.test.ts` / `lynch.test.ts` 还把「跳过」写成断言，改回正确行为会让 5 条测试变红。这直接违反 RFC-005 §2.2 / §4 / AC-5，也与实现自述 §8.2 D-6、§8.5 相反。
2. **B2 · 自曝不取消已投出的票**。在 `DAY_VOTE` 已经有人投票后自曝，`state.votes` 会跨过夜晚进入下一天；若被投者在夜里出局，下一天会重演 `C-24` 同类的合法输入崩溃：`InvalidEventStreamError: PLAYER_DIED 重复`。违反 AC-10「当日投票被取消」。
3. **B3 · RFC-005 正文没有同步用户的可见性裁决**。§2.1 的 `wolves` 行、§2.4、§7 Q-005-1、§5 AC-3 仍写「死狼看不到死后事件」，与 §8.1 / §8.3 的用户裁决和 `src/shared/visibility.ts` 的 `wolves` 实现相反。用户明确要求核对 §2.1 与实现的一致性：**实现是对的，表是错的**。

---

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。评审开始时 HEAD `6c830d8`，工作树 clean。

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
✓ built in 66ms
vite v8.3.8 building ssr environment for production...
✓ 3 modules transformed.
dist/server/index.js  1.25 kB │ gzip: 0.86 kB
✓ built in 9ms
EXIT:0

$ pnpm test
 Test Files  44 passed (44)
      Tests  366 passed (366)
EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  37 passed (37)
      Tests  332 passed (332)
EXIT:0
-----------------|---------|----------|---------|---------|-------------------
All files        |   96.66 |    93.31 |   97.14 |   96.95 |
-----------------|---------|----------|---------|---------|-------------------
  self-expose.ts |     100 |      100 |      100 |     100 |
  visibility.ts  |     100 |      100 |      100 |     100 |
  wolf-chat.ts   |     100 |      100 |      100 |     100 |
-----------------|---------|----------|---------|---------|-------------------

$ pnpm test:e2e
skipped：tests/e2e/ 下没有用例（Playwright 要求从 RFC-012 起生效）
EXIT:0
```

`pnpm selfplay` 未跑：本 RFC 不涉及 headless 对局，且它仍是 RFC-015 的占位（`OPS-3` / C-5），与本 RFC 的验收无关。

**Product Type**：`PRD.md` 的类型是 **game（主）+ web app（交付形态）**。本 RFC 只改引擎与 `src/shared/` 契约，没有 UI、网络、密钥或首屏改动。因此跳过 UI / A11Y / 浏览器兼容 / 首屏性能与 Playwright 的检查；引擎的规则、状态机、可见性与重放检查全部适用。`project()` 的端到端投影是 RFC-007 的范围，本评审只验证 `isVisibleTo` 层。

---

### 1. 逐条 AC：哪个测试会红？

| AC | 测试 | 反向探针 | 判定 |
|---|---|---|---|
| 1 | `tests/engine/visibility.test.ts` AC-1 · 9 个观察者全真 | M3（`public` 改假）→ 1 红 | PASS |
| 2 | 同文件 AC-2 · 9 个观察者按阵营 | M17（狼事件提前到阵营判断前）→ AC-2 / AC-14 红 | PASS |
| 3 | 同文件 AC-3 · 死在事件前的狼仍可见 | M1（删掉 `wolves` 豁免）→ 1 红 | PASS（按 §8.3 裁决） |
| 4 | 同文件 AC-4 · `self:4` 恰好 1/9 可见、死前可见 / 死后不可见 | M2（删 `self` 死亡收窄）/ M16（删「仅本人」）→ 各 1 红 | PASS |
| 5 | `tests/engine/wolf-chat.test.ts` · 发牌后停在夜聊；未全提交前 `WOLF_KILL` → `PHASE_MISMATCH` | M12（`GAME_STARTED` 直接设 `NIGHT_WOLVES`）→ 5 红 | **FAIL（仅第一夜）**；第二夜起 `enterNight` 跳过夜聊（B1） |
| 6 | 同文件 · `WOLF_CHAT_POSTED` 的 `visibleTo === 'wolves'` 与 payload | M11（改 `public`）→ 1 红 | PASS（第一夜） |
| 7 | 同文件 · 全部提交 → `NIGHT_WOLVES`；未全提交前 `WOLF_KILL` 被拒 | M4（删推进）→ 1 红 | PASS（第一夜）；第二夜起没有可提交的夜聊（B1） |
| 8 | 同文件 · 空串也算提交并推进 | M5（空串改拒绝）→ 1 红 | PASS |
| 9 | 同文件 · 白天 `WOLF_CHAT` → `Rejected`，除 `seq` 外不变 | M10（把 `WOLF_CHAT` 加进 `DAY_SPEECH` 允许集）→ 1 红 | PASS |
| 10 | `tests/engine/self-expose.test.ts` · 两个白天阶段自曝 → 公开事件、进 `NIGHT_WOLF_CHAT` | M6（改去 `NIGHT_WOLVES`）→ 2 红 | **FAIL**：相位与公开事件对，但「当日投票被取消」没有实现（B2） |
| 11 | 同文件 · 自曝这一步不产出 `VOTE_CAST` / `VOTE_REVEALED` | 无单独可打红的探针；见下 | **PASS（字面）/ 覆盖不足**：测试只看 step 产出的本步事件，看不到 `state.votes` 残留（B2） |
| 12 | 同文件 · 好人 → `NOT_A_WOLF`；死狼 → `NOT_ALIVE` | M7 / M8 各 1 红 | PASS |
| 13 | 同文件 · 自曝前后存活计数不变 | M9（自曝顺带 `PLAYER_DIED`）→ 1 红 | PASS（存活计数）；`checkWin` 结论未测（非阻塞） |
| 14 | `tests/engine/visibility.test.ts` AC-14 · 9 个观察者过滤后只有狼能看到夜聊 | M17 → 3 红 | PASS |

**结论**：14 条 AC 中的测试大多真的会在行为退化时变红（上表 13 条有实跑探针）。但 AC-5 / AC-10 的边界没有被测试覆盖，而这两处正是 B1、B2 的真实缺陷。

---

### 2. 阻塞项

#### B1 · 第二夜起没有 `NIGHT_WOLF_CHAT`（C-35）

`src/engine/phases/vote.ts:82-88` 仍然这样进入下一夜：

```ts
export function enterNight(from: Phase): EventDraft[] {
  // `NIGHT_WOLF_CHAT` 归 RFC-005。本 RFC 与 START 一样跳过它：先进入该阶段…
  return [
    phaseChangedDraft(from, 'NIGHT_WOLF_CHAT'),
    phaseChangedDraft('NIGHT_WOLF_CHAT', 'NIGHT_WOLVES'),
  ];
}
```

结果是每一条「白天 → 夜晚」的路径（投票结算、平票、全员弃权、放逐、白天猎人开枪）都直接落在 `NIGHT_WOLVES`，`state.wolfChat` 在进入新夜时被清空，狼人没有机会提交 `WOLF_CHAT`。实测（固定种子 `20261117`，第一天全员弃权）：

```
after start NIGHT_WOLF_CHAT 1
after chat NIGHT_WOLVES 1
...
after all abstain NIGHT_WOLVES 2 wolfChat= undefined
alive wolves should chat now: [2,3,8]
```

`tests/engine/vote.test.ts:113-114`、`:199`、`:215` 与 `tests/engine/lynch.test.ts:44,160` 把「跳过」写成了期望值。把 `enterNight` 改成只发一条 `from → NIGHT_WOLF_CHAT` 后，现有套件有 5 条变红：

```
FAIL tests/engine/lynch.test.ts > 放逐好人后进入下一夜，day 递增
  expected 'NIGHT_WOLF_CHAT' to be 'NIGHT_WOLVES'
FAIL tests/engine/lynch.test.ts > 放弃开枪 → 进入下一夜
FAIL tests/engine/vote.test.ts > AC-7 · 唯一最高票者被放逐
FAIL tests/engine/vote.test.ts > AC-8 / RUL-2 · 重投仍并列
FAIL tests/engine/vote.test.ts > AC-9 · 全员弃权
  Tests  5 failed | 14 passed (19)
```

这与 RFC-005 §2.2（「阶段 `NIGHT_WOLF_CHAT`，位于 `NIGHT_WOLVES` 之前」）、§4（自曝后也必须先进它）、AC-5 / AC-7 冲突；也与 `RFCs/RFC-005...:134` 的 D-6「RFC-003 时代的「跳过夜聊」补丁随之删除」以及 `:151` 的「`vote.ts`（`enterNight` 只发一条相位事件）」直接矛盾。`src/engine/phases/night.ts:18` 仍写着「夜聊由 RFC-005 填，本 RFC 跳过」，属于同一处漏改。

**修法**：`enterNight` 只产出 `from → NIGHT_WOLF_CHAT`；更新 `vote.test.ts` / `lynch.test.ts` 的期望（它们应停在夜聊，或先过夜聊再断言 `NIGHT_WOLVES`）；补一条「第二天正常结束后仍必须停在 `NIGHT_WOLF_CHAT`」的回归用例。`full-game.test.ts` 已经能处理夜聊，修好后会自动覆盖后续夜晚。

#### B2 · `DAY_VOTE` 自曝不取消已投出的票（C-36）

`src/engine/apply.ts:118-126` 在进入 `NIGHT_WOLF_CHAT` 时清空 `night` / `pendingDeaths` / `wolfChat`，但没有清空 `votes`（也没有清 `speech` / `runoff` / `lynched`）。正常白天结束会先有 `VOTE_REVEALED` 把票箱清掉，所以平时看不见；但自曝的路径**没有** `VOTE_REVEALED`：

```
DAY_VOTE: 1 号投 4 号
  votes = [{ seat: 1, target: 4 }]
SELF_EXPOSE（狼 2 号）
  phase = NIGHT_WOLF_CHAT, day = 2
  votes = [{ seat: 1, target: 4 }]   ← 仍留着
夜里 4 号被刀
下一天 DAY_VOTE 开始时：votes 仍是 [{ seat: 1, target: 4 }]
全员弃权 → 旧票把已出局的 4 号算成最高票
DAY_LYNCH → PLAYER_DIED(4) → InvalidEventStreamError: 座位 4 已经出局，PLAYER_DIED 重复
```

这是合法 action 序列（`SELF_EXPOSE` 在 `DAY_VOTE` 明确允许，且不要求轮到该狼发言），却把状态机推进到内部不变量错误，和 `C-24` 同类。即使被投者没有死，旧票也会被下一天计入、让当天已投过票的人无法再投，属于静默错算。

`tests/engine/self-expose.test.ts:16-42` 只断言公开事件与相位；`:44-64` 只检查「自曝这一步的事件里没有 `VOTE_CAST` / `VOTE_REVEALED`」，两者都看不到 `state.votes`。反向验证：在 `applyPhaseChanged` 里加 `delete next.votes` 后，`self-expose.test.ts` 仍是 **7 passed**（M14），说明现有测试完全没锁住这条清理；同一修复下上面的崩溃脚本正常走完。

**修法**：进入 `NIGHT_WOLF_CHAT` 时清空 `votes`（同时清 `speech` / `runoff` / `lynched`，把「发言队列清空、投票取消」真正落到状态），补一条「`DAY_VOTE` 已有人投票 → 自曝 → 下一夜 / 下一天不再有旧票」的回归测试，覆盖「被投者在夜里出局」这一崩溃分支。

#### B3 · RFC 正文的可见性表与用户裁决相反（C-37）

用户裁决是「狼队频道不因成员出局中断」，已记录在 `RFCs/RFC-005...:121`（§8.1）和 `:136-140`（§8.3 AC-3 修正）。`src/shared/visibility.ts:42-46` 也正确实现了它：

```ts
if (self.role !== requiredRole) return false;
if (visibility === 'wolves') return true; // 不看死活
return self.diedSeq === undefined || self.diedSeq > event.seq;
```

但 RFC-005 的**正文**仍保留相反的说法：

- `:27` §2.1 表：`wolves` = 「角色为 wolf 的席位，且该席位的死亡事件不早于本事件（死狼看不到死后发生的事，见 §2.4）」
- `:56-60` §2.4「死狼的可见性收窄」：明确写「死亡之后的事件，该席位不可见——包括狼夜聊」
- `:84` §5 AC-3：仍是「事件前已出局的狼返回 true … 事件之前就死亡的狼返回 false」的自相矛盾原文
- `:107` §7 Q-005-1：仍是「(assumption) 不能；见 §2.4」

因此：**裁决在代码里正确实现，§2.1 的可见性表与 `src/shared/visibility.ts` 不一致**。按 `AGENTS.md` 权威顺序，用户裁决高于 RFC 初稿，且 §8 已记录批准；但 §2.1 是 RFC 的规范性表格，下游 RFC-011 / RFC-013 会读它，不能留成两种相反口径。§8.3 只修正了 AC-3 的解释，没有回写 §5 的 AC-3 原文，也没有回写 §2.1 / §2.4 / §7。

**修法**：把 §2.1 的 `wolves` 行改为「角色为 wolf 的席位；成员出局不中断（用户裁决，见 §8.1 / §8.2 D-1）」；把 §2.4 改成记录裁决而不是旧假设；把 §7 Q-005-1 标为已关闭 / 能；把 §5 AC-3 改成 §8.3 的表述（或直接指向 §8.3）。同时把 §3 交付物表中的 `src/engine/visibility.ts` / `src/engine/actions/self-expose.ts` 改为实际路径（`src/shared/visibility.ts` 已由 §8.1 说明不新建；`self-expose.ts` 实际在 `src/engine/phases/`）。

---

### 3. 变异探针清单（实跑）

所有探针都先断言目标字符串存在、注入后跑定向测试、再用备份恢复。探针结束后 `git status --porcelain` 为空，随后全量 `pnpm test` 44 files / 366 tests 全绿。

| # | 改动 | 定向结果 | 结论 |
|---|---|---|---|
| M1 | `visibility.ts` 删除 `if (visibility === 'wolves') return true` | `visibility.test.ts` 1 failed | AC-3 会红 |
| M2 | `visibility.ts` 去掉 `self` 死亡比较 | `visibility.test.ts` 1 failed | AC-4 死亡时序会红 |
| M3 | `visibility.ts` 把 `public` 改成恒假 | `visibility.test.ts` 1 failed | AC-1 会红 |
| M4 | `wolf-chat.ts` 删掉推进到 `NIGHT_WOLVES` | `wolf-chat.test.ts` 1 failed | AC-7 会红 |
| M5 | `wolf-chat.ts` 拒绝空串 | `wolf-chat.test.ts` 1 failed | AC-8 会红 |
| M6 | `self-expose.ts` 改成进入 `NIGHT_WOLVES` | `self-expose.test.ts` 2 failed | AC-10 相位会红 |
| M7 | `self-expose.ts` 删除 `NOT_A_WOLF` 校验 | `self-expose.test.ts` 1 failed | AC-12 会红 |
| M8 | `self-expose.ts` 删除 `NOT_ALIVE` 校验 | `self-expose.test.ts` 1 failed | AC-12 会红 |
| M9 | `self-expose.ts` 额外产出 `PLAYER_DIED` | `self-expose.test.ts` 1 failed | AC-13 会红 |
| M10 | `transitions.ts` 允许 `DAY_SPEECH` 提交 `WOLF_CHAT` | `wolf-chat.test.ts` 1 failed | AC-9 会红 |
| M11 | `wolf-chat.ts` 把 `visibleTo` 改成 `public` | `wolf-chat.test.ts` 1 failed | AC-6 会红 |
| M12 | `apply.ts` 的 `GAME_STARTED` 直接设 `NIGHT_WOLVES` | `wolf-chat.test.ts` 5 failed | AC-5 开局路径会红 |
| M13 | **把 `enterNight` 改成只发一条相位事件（期望行为）** | `vote.test.ts` + `lynch.test.ts` 5 failed | 现有测试把 B1 的缺陷当成期望 |
| M14 | `apply.ts` 进入夜聊时加 `delete next.votes` | `self-expose.test.ts` 7 passed；崩溃脚本修复 | B2 没有任何测试保护 |
| M16 | `visibility.ts` 让所有 `self` 事件对全员可见 | `visibility.test.ts` 1 failed | AC-4 身份限定会红 |
| M17 | `visibility.ts` 把 `wolves` 返回提前到阵营判断之前 | `visibility.test.ts` 3 failed | AC-2 / AC-3 / AC-14 会红 |
| M18 | `wolf-chat.ts` 去掉 500 字截断 | 全 unit 332 passed | §4 的截断没有测试（非阻塞） |

---

### 4. Review Dimensions

#### 1. RFC ADHERENCE — **NEEDS WORK**

- **B1**：第二夜起缺少 `NIGHT_WOLF_CHAT`，违反 §2.2 / §4 / AC-5，且 §8.5 的文件清单自述不实（见 C-35）。
- **B2**：`SELF_EXPOSE` 在 `DAY_VOTE` 不取消已投票，违反 AC-10「当日投票被取消」（见 C-36）。
- **B3**：RFC 正文 §2.1 / §2.4 / §5 AC-3 / §7 Q-005-1 仍是旧假设，和用户裁决、§8.1 / §8.3、`src/shared/visibility.ts` 相反（见 C-37）。
- 已核对：AC-3 的用户裁决在代码中**正确**（`wolves` 不看死活，`seer` / `witch` / `hunter` / `self` 仍按死亡收窄）；M1 证明测试会为它变红。§2.1 的 `self:<n>` 行与实现一致，`wolves` 行不一致。
- 偏离记录：不新建 `src/engine/visibility.ts` 已在 §8.1 记录（用户同意）；`self-expose.ts` 落在 `phases/` 而非 §3 的 `actions/`，只在 §8.5 的文件表里出现，没有说明理由（非阻塞，C-38）。

#### 2. RULES COMPLIANCE — **NEEDS WORK**

- `ARCH-1`：`src/engine/` 没有 UI / 网络 / DOM import；现有 import-scan 测试通过。
- `ARCH-3` / `ARCH-4`：`GameState` 仍是纯数据；`step` 不读时钟、不写外部状态；`wolfChat` 由 `applyEvent` 折叠。
- `ARCH-11`：`isVisibleTo` 的未知 `visibleTo` 会抛错；但 B2 的旧票导致 `PLAYER_DIED 重复`，是合法输入撞内部不变量，与 `ARCH-11`「不得让合法输入走进未定义分支」的精神冲突（更接近 RFC-002 的错误处理约束）。
- `DATA-2` / `DATA-3`：两个新事件已进 `GAME_EVENT_TYPES` / `GameEventMap`，payload schema 已登记；`replay-parity` 通过。
- `DOC-1`：B1 / B3 是记录不实或未回写；`SELF_EXPOSE` 的路径偏差未说明。
- `TEST-1`：14 条 AC 都有测试，但 AC-5 的「第二夜起」、AC-10 的「投票取消」没有有效用例；按 TEST-1 仍算覆盖不完整。
- `TEST-2`：覆盖率 96.95 / 93.31，达标；三个新文件 100%。
- `STYLE`：无 `any`、无未注释的非空断言；文件长度、具名导出、kebab-case 均符合。

#### 3. SECURITY — **PASS（本 RFC 范围）**

本 RFC 不接触密钥、网络或 DOM；没有新增日志 / 错误响应暴露面。可见性判定是安全边界：M17 证明好人观察者看不到 `wolves` 事件，M1 证明死狼仍可见（用户裁决）。`project()` 还没实现，端到端「好人 AI 上下文不含夜聊」仍由 RFC-007 AC-9 验收（RFC-005 §8.8 已记录，不是本轮缺陷）。`SELF_EXPOSE` 公开是规则要求。`WOLF_CHAT` 文本在引擎侧截断到 500 字，但没有测试（M18，非阻塞）。

#### 4. PERFORMANCE — **PASS / N/A**

本 RFC 只有 9 席的线性扫描（`pendingChatters` / `wolfChat` 过滤）和每次一条事件追加；无 N+1、无无界循环。夜聊有界退出（每只存活狼一条）正是为了避免编排层等待。没有可测量的性能风险。

#### 5. MAINTAINABILITY — **NEEDS WORK**

- `vote.ts:83` 的注释仍说「本 RFC 与 START 一样跳过它」，与 RFC-005 和代码意图相反；`night.ts:18` 仍写「夜聊由 RFC-005 填，本 RFC 跳过」。
- `tests/engine/reject.test.ts:37` 的用例标题仍写「开局后（NIGHT_WOLF_CHAT）所有 action 都被拒」，但现在 `WOLF_CHAT` 是允许的；`tests/engine/transitions.test.ts:53` 的注释仍把夜聊列为「无 action 的阶段」。
- `tests/fixtures/night.ts:8,14-16` 从同一个 `./states` 重复 import；`passWolfChat` 在 `day.test.ts` / `witch.test.ts` / `replay-parity.test.ts` 各复制一份，建议收进 fixture。
- `selfExposeDraft` 只在本文件使用却导出；不影响行为，可收窄。
- 测试覆盖的「自我描述」偏乐观：§8.6 全部 PASS，但 AC-5 / AC-10 的实际边界没有测到；§8.5 声称改了 `vote.ts`，实际没有。

---

### 5. 非阻塞项与建议

1. **N1 · 500 字截断无测试**（M18：去掉截断后 unit 332 全绿）。RFC-005 §4 要求「写入事件前截断到 500 字」；补一条 501 字文本断言 payload 长度 500。非阻塞，但属于 RFC 明写的行为。
2. **N2 · AC-13 的 `checkWin` 断言被从测试计划里删掉**：`TEST-STRATEGY.md:229` 原计划「存活计数不变、`checkWin` 结论不变」，实现只断言了存活计数；改动没有记入 RFC 的 Implementation Notes。建议补一个 `checkWin` 前后相等断言，或明确记录为何不需要。
3. **N3 · 文档残留**：`TEST-STRATEGY.md:3` 仍引用 `RFCS.md v2.32`（RFCS 变更历史已到 v2.33，本轮会到 v2.34）；`README.md` 的「RFC-005 Implemented，等待评审」在评审后应更新；`RFCs/RFC-005...:67-69` 的交付物路径与 §8.5 的实际路径不一致。建议下一次 docs 提交一起同步。
4. **N4 · `SELF_EXPOSE` 的「发言队列清空」没有落到状态**：`state.speech` 在自曝后仍存在，只是下一次 `DAY_STARTED` 会重置；当前没有可观察的读取路径，但 §2.3 明写「发言队列清空」。建议和 B2 的 `votes` 清理一起做。
5. **N5 · `WOLF_CHAT` 的死亡 / 非狼拒绝码**：死狼提交 `WOLF_CHAT` 得到 `NOT_YOUR_TURN`，不是 `NOT_ALIVE`；RFC 没有规定，故不作为缺陷，但若下游 UI 要区分「死人不能操作」与「不是你的回合」，可考虑统一。
6. **N6 · `self-expose.ts` 的位置**：RFC §3 写 `src/engine/actions/self-expose.ts`，实现放在 `src/engine/phases/`；当前目录结构里没有 `actions/`，放在 `phases/` 与其它 handler 一致，建议在 §8 记录为有意偏差，而不是只列文件。

---

### 6. 最终判断

- **Overall Risk Level: High**
- **Summary**：可见性裁决本身实现正确，`isVisibleTo` 的 `wolves` 例外与 `self` 死亡收窄都有会变红的测试；但夜聊只在第一夜存在、`DAY_VOTE` 自曝会留下跨天旧票（可导致合法输入崩溃），且 RFC 正文没有回写用户裁决。核心功能的「每夜夜聊」和「自曝取消投票」两条都没有真正完成。
- **Blocking Issues**：B1（C-35）、B2（C-36）、B3（C-37）。
- **状态**：`RFCS.md` → `Changes requested`。

### 7. 探针后的工作树

```
$ git status --porcelain
（空）

$ pnpm test
 Test Files  44 passed (44)
      Tests  366 passed (366)
EXIT:0
```

---

## Round 2 -- 2026-11-18

> **窄范围复核（用户指定）**：只复核 Round 1 修复的四项——**B1 / C-35** 第二夜起有 `NIGHT_WOLF_CHAT`、**B2 / C-36** 进入 `NIGHT_WOLF_CHAT` 时清空 `votes` / `runoff` / `lynched`、**B3 / C-37** §2.1 / §2.4 / Q-005-1 / AC-3 四处正文回写裁决、**C-38 ③** 500 字截断用例。Round 1 已关闭的 AC-1 ~ AC-4、AC-6 ~ AC-9、AC-12 ~ AC-14 与安全 / 性能维度**未重查**；本轮的 PASS 不重新认证它们。
> **HEAD**：`1cde90e`（Round 1 修复提交），分支 `main`。评审开始 / 结束时 `git status --porcelain` 均为空；四条变异探针与两个临时端到端探针的改动均已恢复，临时测试文件已删除。
> **结论**：**Reviewed**。四项全部成立，无新阻塞项；非阻塞残留登记为本轮 **C-39**。

### 0. STEP 0 · 门禁实跑

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`。

```
$ pnpm typecheck    → EXIT:0
$ pnpm lint         → EXIT:0
$ pnpm format:check → All matched files use Prettier code style!  EXIT:0
$ pnpm build        → dist/client/index.html + dist/server/index.js  EXIT:0
$ pnpm test         → Test Files 44 passed (44) · Tests 369 passed (369)  EXIT:0
$ pnpm test:e2e     → skipped：tests/e2e/ 下没有用例（RFC-012 起生效） EXIT:0

$ pnpm exec vitest run --project unit --coverage
 Test Files  37 passed (37)
      Tests  335 passed (335)
 All files | % Stmts 96.68 | % Branch 93.31 | % Funcs 97.14 | % Lines 96.96
  self-expose.ts 100/100 · wolf-chat.ts 100/100 · visibility.ts 100/100
```

`pnpm selfplay` 未直接运行：它仍是 RFC-015 的占位（`OPS-3` / C-5），与本轮四项无关；`pnpm test` 里的 meta 占位用例已覆盖「退出码 1 + 指向 RFC-015」的既有预期。

**Product Type**：`PRD.md` 的类型是 **game（主）+ web app（交付形态）**。本轮改动只在引擎的状态清理、相位推进、注释与测试，不涉及 UI / HTTP / 密钥 / 首屏，因此跳过 web app 的界面、A11y、浏览器兼容与 Playwright 检查；game 维度只验证 Round 1 的四个阻塞项及其回归锁。

**说明**：Round 1 已把 `pnpm test` 的转录写成 44 files / 366 tests；本轮实跑是 **369**（新增 3 条用例：第二夜 1 条、清票 1 条、截断 1 条）。这不是新发现的行为问题，是 Round 1 修复提交里 §8.9 那段「本轮实跑」转录没有同步；按 DOC-1 的准确性要求登记为 C-39，不影响本轮结论。

---

### 1. 复核点 1（B1 / C-35）：第二夜起确实有夜聊 — PASS

`src/engine/phases/vote.ts:82-86` 现在只产出一条相位事件：

```ts
export function enterNight(from: Phase): EventDraft[] {
  // 只发一条：进入 `NIGHT_WOLF_CHAT` 后由狼队夜聊推进到 `NIGHT_WOLVES`（RFC-005）。
  return [phaseChangedDraft(from, 'NIGHT_WOLF_CHAT')];
}
```

调用方覆盖全部入夜路径：投票结算 / 平票 / 全员弃权（`vote.ts:103,109`）、放逐（`lynch.ts:61`）、白天开枪（`night.ts:334`）。`START` 仍由 `GAME_STARTED` 直接设 `NIGHT_WOLF_CHAT`（`apply.ts:286`）；`grep NIGHT_WOLVES src/` 只剩 `wolf-chat.ts:68` 的「全部提交后推进」，没有第二条跳过路径。

测试：

- `tests/engine/wolf-chat.test.ts:99-116` 新增「放逐之后进入的是 `NIGHT_WOLF_CHAT`」用例：断言相位、`wolfChat` 为空、`pendingChatters > 0`。
- `tests/engine/vote.test.ts:114,199,215`、`tests/engine/lynch.test.ts:44,160` 的 5 条断言从 `NIGHT_WOLVES` 改为 `NIGHT_WOLF_CHAT`。
- `tests/engine/full-game.test.ts:28-36` 的整局脚本原本就会在 `NIGHT_WOLF_CHAT` 提交空串；修复后第二夜起会被真实走到，整局跑到 `FINISHED` 且 `replay` 一致。

**反向探针 M-R2-1（实跑）**：把 `enterNight` 改回两条相位事件 → `vote.test.ts` + `lynch.test.ts` + `wolf-chat.test.ts` **6 failed / 22 passed (28)**，新用例在 `wolf-chat.test.ts:111` 精确变红（收到 `NIGHT_WOLVES`）。恢复后 `git diff` 为空。

**额外端到端探针 P-R2-1（临时测试，已删）**：真实路径 `reachDay → 发言 → 全员投票放逐 → NIGHT_WOLF_CHAT → 全部 wolf 提交 WOLF_CHAT → NIGHT_WOLVES → WOLF_KILL`，2 tests passed，`WOLF_KILL` 不产出 `REJECTED`。这证明第二夜不只「停在夜聊」，还能走完协商进入狼刀。

### 2. 复核点 2（B2 / C-36）：进入夜聊时清空投票状态 — PASS

`src/engine/apply.ts:118-132` 在 `payload.to === 'NIGHT_WOLF_CHAT'` 时清空：

```ts
delete next.votes;
delete next.runoff;
delete next.lynched;
```

`tests/engine/self-expose.test.ts:79-102` 新增「投票阶段先投两票 → 自曝 → 入夜后 `votes` 为空」用例；`tests/engine/wolf-chat.test.ts:112-113` 同时断言第二夜 `wolfChat` 为空。

**反向探针 M-R2-2（实跑）**：只删掉 `delete next.votes` → `self-expose.test.ts` **1 failed / 7 passed**，失败点正是新用例的 `expect(state.votes).toBeUndefined()`（收到两票）。

**反向探针 M-R2-3（实跑）**：删掉 `delete next.runoff` 与 `delete next.lynched` → unit **335 passed**，没有用例变红。这两个字段在合法的 `SELF_EXPOSE` 路径上本来就不会有值：`SELF_EXPOSE` 只允许 `DAY_SPEECH` / `DAY_VOTE`（`transitions.ts:34-35`），`runoff` 只在 `DAY_VOTE_RUNOFF` 有值、`lynched` 只在 `VOTE_REVEALED` 之后有值。因此这是**防御性清理**，不是 Round 1 崩溃路径的一部分；清理本身正确，但没有独立断言。登记为 C-39（非阻塞）。

**额外端到端探针 P-R2-2（临时测试，已删）**：`DAY_VOTE` 先投两票 → wolf 自曝 → 夜间刀掉被投者 → 次日全员弃权。Round 1 记录的旧实现会在这里 `PLAYER_DIED` 重复崩溃；现在正常推进到 `NIGHT_WOLF_CHAT`（day 3），`votes` 为空，无异常。2 tests passed。

**结论**：Round 1 复现的崩溃路径已关闭，根因（旧票跨天）有会变红的用例锁住。

### 3. 复核点 3（B3 / C-37）：四处正文已回写 — PASS

| 位置 | 现在的内容 | 与 `src/shared/visibility.ts` 一致？ |
|---|---|---|
| §2.1 `wolves` 行（`:27`） | 「角色为 `wolf` 的席位，**不看死活**——狼队频道在成员出局后继续（用户裁决，见 §8.1）」 | 一致（`:41-45`：`self.role !== 'wolf'` 拒绝，`wolves` 直接 `true`） |
| §2.4（`:56-62`） | 标题改为「死狼仍然看得到狼队频道」；说明 `wolves` 只校验角色，个人频道仍按死亡时间收窄 | 一致 |
| §5 AC-3（`:86`） | 「只要是 wolf 就返回 `true`，与死亡时间无关」；个人频道「死前可见、死后不可见」 | 一致 |
| §7 Q-005-1（`:109`） | 「**已裁决：能**（用户裁定，与初稿假设相反）」 | 一致 |

`grep '死狼看不到' RFCs/RFC-005...` 现在只命中 §2.4 开头对初稿假设的引述（`:58`）与 §8.9 的 Round 1 历史记录（`:200`），规范性结论没有残留；AC-2（存活狼 true / 存活好人 false）与 §2.1 的 `seer` / `witch` / `hunter` / `self:<n>` 行也未被改坏。

**未关闭的邻近项（非阻塞）**：§3 交付物表（`:67-69`）仍写 `src/engine/visibility.ts` / `src/engine/actions/self-expose.ts`，而实际实现是 `src/shared/visibility.ts` / `src/engine/phases/self-expose.ts`。C-37 的修法里列过这一条，Round 1 修复只回写了四处正文，没有改交付物表。归入 C-38 ① / 本轮 C-39。

### 4. 复核点 4（C-38 ③）：500 字截断用例 — PASS

`src/engine/phases/wolf-chat.ts:16,60` 使用 `WOLF_CHAT_LIMIT = 500` 与 `action.text.slice(0, WOLF_CHAT_LIMIT)`。

`tests/engine/wolf-chat.test.ts:118-135`：600 个 `x` 输入 → `WOLF_CHAT_POSTED.payload.text` 长度恰为 500。

**反向探针 M-R2-4（实跑）**：删掉 `.slice(0, WOLF_CHAT_LIMIT)` → `wolf-chat.test.ts` **1 failed / 8 passed**，失败信息 `expected ... to have a length of 500 but got 600`。

可选加强（非阻塞，C-39）：用例只断言长度；若实现改成 `.slice(-500)`（保留末尾）也会通过。当前实现保留的是**前** 500 字，行为正确；用带位置标记的字符串（如 `a…a` 到 500、`b` 到 600）可以把「保留前 500 字」也锁住。

---

### 5. 变异探针汇总（本轮实跑，全部已恢复）

| # | 改动 | 定向结果 | 结论 |
|---|---|---|---|
| M-R2-1 | `vote.ts` 的 `enterNight` 改回两条相位事件 | 3 files / **6 failed / 22 passed** | B1 回归锁有效；新用例精确变红 |
| M-R2-2 | `apply.ts` 删 `delete next.votes` | self-expose **1 failed / 7 passed** | B2 主崩溃路径有回归锁 |
| M-R2-3 | `apply.ts` 删 `delete next.runoff` + `delete next.lynched` | unit **335 passed** | 防御性清理无独立断言（C-39，非阻塞） |
| M-R2-4 | `wolf-chat.ts` 删 500 字截断 | wolf-chat **1 failed / 8 passed** | C-38 ③ 回归锁有效 |
| P-R2-1 | 临时：第二夜夜聊 → `NIGHT_WOLVES` → `WOLF_KILL` | **2 passed** | 第二夜可走完，不只是停在夜聊 |
| P-R2-2 | 临时：自曝 + 被投者夜死 + 次日弃权 | **2 passed** | Round 1 的完整崩溃序列不再崩 |

探针结束后：

```
$ git status --porcelain
（空）
$ pnpm test
 Test Files  44 passed (44)
      Tests  369 passed (369)
EXIT:0
```

---

### 6. Review Dimensions

#### 1. RFC ADHERENCE — **PASS**

Round 1 的三条阻塞与 500 字测试缺口全部关闭：B1 的第二夜夜聊有真实端到端证据，B2 的清票有会变红的根因用例，B3 的四处正文逐字核对与实现一致，C-38 ③ 有反向探针。未发现新增的越界功能或缺失交付。§3 交付物路径与 §8.9 数字是文档残留，不改变验收结论。

#### 2. RULES COMPLIANCE — **PASS**

- `ARCH-1` / `ARCH-3` / `ARCH-4`：本轮 diff 没有新增 import、时钟或外部状态；`wolfChat` / `votes` 仍由 `applyEvent` 折叠。
- `ARCH-11`：合法 action 序列不再撞内部不变量（P-R2-2）；M-R2-1 / M-R2-2 / M-R2-4 按预期变红，M-R2-3 作为防御性清理保持全绿（C-39）。
- `DATA-2`：两个新事件仍走联合类型；`replay-parity` 全绿。
- `TEST-1`：四项复核都有自动化测试；新增 3 条用例。
- `TEST-2`：行 96.96% / 分支 93.31%，达标；三个相关文件 100%。
- `DOC-1`：行为偏离没有新增；但 §8.9 的「本轮实跑」数字未同步（C-39，非阻塞）。

#### 3. SECURITY — **PASS（本轮范围未触及）**

本轮 diff 不涉及密钥、网络、DOM 或服务端响应；`src/shared/visibility.ts` 的判定未被修改，Round 1 的 M1 / M17（死狼可见、好人不可见）结论仍然有效。`WOLF_CHAT` 的截断是防事件流膨胀，不涉及注入或数据暴露。

#### 4. PERFORMANCE — **N/A**

没有新的循环、查询或缓存路径。相反，`enterNight` 从两条相位事件降为一条，`applyPhaseChanged` 只做常数次字段删除；不存在可测量的性能影响。

#### 5. MAINTAINABILITY — **PASS（有非阻塞 nit）**

代码路径清晰，四条修复都有针对性用例；`WOLF_CHAT_LIMIT` 抽成常量。残留的过时注释、§3 路径、§8.9 数字与两处无独立断言的防御性清理登记为 C-39，不影响合并。

---

### 7. 非阻塞残留（登记为 C-39）

1. `RFCs/RFC-005...:206` 的 §8.9「本轮实跑」仍写 `44 files / 366 tests`、`行 96.95% / 分支 93.31%`；实际是 **369 tests / 行 96.96% / 分支 93.31%**。§8.7 `:182` 的 366 是 Round 1 修复前的历史输出，可以保留。
2. 过时注释：`tests/engine/vote.test.ts:113` 仍写「`NIGHT_WOLF_CHAT` 被跳过，与 START 一致」（下一行断言已改为 `NIGHT_WOLF_CHAT`）；`src/engine/phases/night.ts:15` 仍写「夜聊由 RFC-005 填，本 RFC 跳过」；`tests/engine/reject.test.ts:37` 标题仍说「开局后所有 action 都被拒」（现在 `WOLF_CHAT` 允许）；`tests/engine/transitions.test.ts:52` 注释仍把夜聊列为「无 action 的阶段」；`tests/fixtures/night.ts:12,16` 从 `./states` 重复 import。
3. `RFCs/RFC-005...:67-69` 的交付物路径仍是 `src/engine/visibility.ts` / `src/engine/actions/self-expose.ts`（C-38 ①）。
4. `runoff` / `lynched` 的清理无独立断言（M-R2-3 全绿）；行为正确，但若未来有人删掉这两行，测试不会发现。
5. `TEST-STRATEGY.md:3` 仍引用 `RFCS.md v2.32`；C-38 ② 的 `checkWin` 计划在实现提交 `6c830d8` 里被静默删掉，未在 Implementation Notes 记录理由。
6. 500 字用例只断言长度（见 §4 的可选加强）。

以上均不需要在合并前修；建议下一次 docs / 修复提交一并处理。

---

### 8. 最终判断

- **Overall Risk Level: Low**
- **Summary**：Round 1 的三条阻塞与 500 字截断缺口全部关闭。四项复核的主断言都有会变红的回归锁（B2 的 `runoff` / `lynched` 防御性清理没有独立断言，见 C-39）；额外端到端探针确认第二夜夜聊可以走完并接上狼刀、自曝后的完整崩溃序列不再崩溃。没有发现新的阻塞项，只剩注释、文档与一处防御性清理的测试空白。
- **Blocking Issues**：无。
- **状态**：`RFCS.md` → `Reviewed`；C-35 / C-36 / C-37 关闭，C-38 的 ③ 关闭。

---

## Round 3 -- 2026-12-17（Spec changed 后的窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-005-r3`，全新上下文；未参与 RFC-005 的实现或此前轮次评审。
> **评审时 HEAD**：`b9a6b1d`（`docs(review): RFC-004 reviewed after contract-doc sync`）；评审前与探针恢复后 `git status --porcelain` 为空。
> **复核范围**：按 lead 指令只核对导致 RFC-005 自 Round 2 后 `Spec changed` 的共享契约 / 引擎变更——RFC-018 / RUL-14 的限时聊天室（同一狼可发多条 `WOLF_CHAT`、`WOLF_READY`、`WOLF_READY_MARKED`、`wolfReady`）、RFC-017 / RFC-019 的狼队投票契约、RFC-020 的 PK 期自曝、RFC-022 的竞选期 / 警长自曝、`1c7240f` 的「自曝立即出局」（`PLAYER_DIED cause='self-expose'` + `checkWin`）、RFC-024 之后的现行 27 phase / 18 action / 39 event 共享契约——是否与 RFC-005 正文、RULES、代码和测试一致。**Round 1–2 已关闭的 C-35 / C-36 / C-37 及 C-38 / C-39 的已关闭项不重查。**
> **结论**：**Changes requested · Overall Risk Level: Medium。不能恢复 `Reviewed`。** 现行代码 / RULES / 测试彼此一致，新契约也有会变红的回归锁；但 **RFC-005 的 §2.2 / §2.3 / §4 / §5 / §8 与 `TEST-STRATEGY.md` 的 RFC-005 小节仍是 2026-11-18 的旧规格**，与 RULES（RUL-4 / RUL-14）和现行引擎直接矛盾。这是文档阻塞，不重开已通过的 RFC-018 / 020 / 022。
> 权威顺序：`PRD.md > FEATURES.md > RULES.md > RFC > 计划`。

### R3.1 门禁实跑（真实）

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`；HEAD `b9a6b1d`，评审前工作树 clean。以下为本轮实跑（非转述）：

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → 客户端 + 服务端 build OK（exit 0）

$ pnpm exec vitest run --project unit \
    tests/engine/wolf-chat.test.ts tests/engine/self-expose.test.ts \
    tests/engine/visibility.test.ts tests/engine/sheriff.test.ts \
    tests/server/strengthen.test.ts tests/server/wolf-chat-room.test.ts
  → Test Files  6 passed (6) · Tests  96 passed (96)（exit 0）

$ pnpm test
  → unit+client: Test Files  120 passed (120) · Tests  1173 passed (1173)
  → meta:        Test Files    7 passed (7)   · Tests    35 passed (35)
  → exit 0

$ pnpm exec tsx -e "…PHASES/ACTION_TYPES/GAME_EVENT_TYPES…"
  → 27 18 39（PHASES.length / ACTION_TYPES.length / GAME_EVENT_TYPES.length）
```

未跑 e2e / selfplay / coverage：本轮只读既有契约、未改运行时；窄复核沿用 Round 1–2 已记录的基线。以上计数与 `RFCS.md` v2.224 交付的 120 files / 1173 tests + meta 7 / 35 一致。

### R3.2 对账：现行契约 vs RFC-005 正文

自 Round 2 的归档提交 `2e4107e` 到本轮 HEAD，RFC-005 正文只追加了 **9 行、删 0 行**（`git diff --numstat 2e4107e..HEAD -- RFCs/RFC-005-wolf-self-expose-and-night-chat.md` = `9 0`：§8.10 的 4 行 RFC-018 说明 + CR-021 两行），§2 / §4 / §5 一行都没有改。现行 27 / 18 / 39 由 RFC-001 Round 6 定死（`src/shared/domain.ts:48-77`、`src/shared/actions.ts:16-35`、`src/shared/events.ts:228-307`），其中有 `WOLF_READY`、`WOLF_READY_MARKED` 与 `wolfReady`。

| # | 现行共享契约 / 引擎（证据） | RFC-005 正文现状（证据） | 判定 |
|---|---|---|---|
| 1 | RUL-14 把夜聊定为**限时聊天室**：狼可发任意条消息（`RULES.md:255`）。`wolfChat` handler 不做「每狼一条」限制，只追加 `WOLF_CHAT_POSTED`（`src/engine/phases/wolf-chat.ts:28-56`）；`tests/engine/wolf-chat.test.ts:61-71` 验证同一狼连发两条、相位不动。 | `:37`「每个存活狼人提交且仅提交**一条** `WOLF_CHAT`（`text` 可为空串…）」；`:39`「**当所有存活狼都提交过一条后**，阶段推进到 `NIGHT_WOLVES`」；§8.2 `D-2 :131` 同义。 | **直接矛盾**（RUL-14 / RFC-018） |
| 2 | 现行动作有 `WOLF_READY`（`src/shared/actions.ts:24`），事件有 `WOLF_READY_MARKED`（`src/shared/events.ts:252`），状态有 `wolfReady?: SeatId[]`（`src/shared/domain.ts:197`）；**所有存活狼都准备**才 `PHASE_CHANGED → NIGHT_WOLVES`，重复准备 → `ALREADY_READY`（`src/engine/phases/wolf-chat.ts:58-93`）；`tests/engine/wolf-chat.test.ts:85-112` 锁「全员准备才推进」。 | RFC-005 全文没有 `WOLF_READY` / `WOLF_READY_MARKED` / `wolfReady`；`:133` 的 `D-4` 仍说「夜聊重复提交返回 `ALREADY_SPOKEN`」（现行 `wolf-chat` 不再拒绝重复发言；`ALREADY_SPOKEN` 现在只用于发言类拒绝）。 | **契约与状态缺失**（RFC-018 / 共享契约） |
| 3 | HTTP 路由在写事件之前拒绝空白 `WOLF_CHAT`：`EMPTY_WOLF_CHAT`（`src/server/routes/games.ts:487-497`；`tests/server/strengthen.test.ts:452-483`）。引擎层 `text:''` 仍可写一条消息，但**不准备、不推进**（准备只由 `WOLF_READY` 触发）。 | `:37`「`text` 可为空串，表示『我先听』」；`:90` AC-8「`WOLF_CHAT` 的 `text` 为空串时同样算提交，阶段照常推进」；§8.2 `D-2 :131`、§8.6 `:169` 仍以 PASS 记录。 | **直接矛盾**（RFC-018 Round 1 B3） |
| 4 | `SELF_EXPOSE` 现行允许在 9 个相位：`DAY_SPEECH` / `DAY_VOTE` + 6 个 `DAY_SHERIFF_*`（`SIGNUP` / `SPEECH` / `WITHDRAW` / `VOTE` / `PK` / `RUNOFF`）+ `DAY_PK_SPEECH`（`src/engine/transitions.ts:35-40,50,52,54`；RFC-022 §2.2 `:120`、RFC-020 §2 `:21`、RFC-022 §4.2 `:282`）。 | `:46`「`SELF_EXPOSE` 允许在 `DAY_SPEECH` 与 `DAY_VOTE` **两个**阶段提交」；AC-10 `:92` 同义。 | **范围过期**（RFC-020 / RFC-022 delta） |
| 5 | 自曝现在**立即出局**：`applyEffects(kill)` + `PLAYER_DIED { seat, cause: 'self-expose' }`（`src/engine/phases/self-expose.ts:70-91`），`RULES.md:237` 的 RUL-4 就是「自曝者**立即出局**」；`tests/engine/self-expose.test.ts:134-146` 断言自曝后存活数 `before - 1`、`alive === false`、有 `PLAYER_DIED`。`PLAYER_DIED.cause` 联合与 RFC-001 §2.3 也含 `'self-expose'`。 | `:50-52` 的结算三步只写 `SELF_EXPOSE` 与相位，**没有死亡 / `PLAYER_DIED`**；`:95` AC-13「自曝不改变存活计数，因此不触发任何 `WIN_CHECK` 结论变化」；§8.6 `:174` 仍写 PASS「自曝前后存活计数相同」。 | **直接矛盾**（RUL-4 / `1c7240f`） |
| 6 | 自曝后还要走 `checkWin`，未终局才继续：胜负已分 → `GAME_ENDED`（`src/engine/phases/self-expose.ts:92-96`，RUL-1）；**竞选期**自曝 → `SHERIFF_ELECTION_FAILED { reason: 'self-exposed' }` → `DAY_ANNOUNCE`（`:25-35`；`tests/engine/sheriff.test.ts:698-714`）；**警长**自曝 → `DAY_BADGE_TRANSFER`（`:36-41`；`tests/engine/sheriff.test.ts:825-900`）；其余才 `NIGHT_WOLF_CHAT`。 | `:52`「`phase` 直接进入 `NIGHT_WOLF_CHAT`」、`:77`「自曝后进入的下一阶段是 `NIGHT_WOLF_CHAT`」、AC-5 `:87`、AC-10 `:92` 都写无条件进夜聊；全文没有 `SHERIFF_ELECTION_FAILED` / `DAY_ANNOUNCE` / `DAY_BADGE_TRANSFER` / `GAME_ENDED`。 | **直接矛盾**（RFC-022 / RUL-1） |
| 7 | 现行共享契约规模为 **27 phase / 18 action / 39 event**（本轮 `tsx` 实测），新增 `WOLF_READY` 等由 RFC-001 Round 6 登记在 §2.3 / §8.9；`src/shared/events.ts:252-253` 的 `WOLF_READY_MARKED` / `WOLF_CHAT_POSTED` payload 未变。 | RFC-005 §8.10 `:209-212` 只有 4 行 RFC-018 说明，没有 `WOLF_READY` / 准备契约 / 自曝死亡 / 警长 / PK；§8.5 文件清单 `:149-156` 未列 RFC-018 / 022 触及的文件；Rules 头 `:5` 仍只列 `RUL-4`（缺 RUL-14 / 17 / 18）。 | **Implementation Notes / 元数据未同步**（DOC-1） |
| 8 | `TEST-STRATEGY.md:262-268` 的 RFC-005 小节仍是旧计划：`:264`「未全部提交前 `WOLF_KILL` → `PHASE_MISMATCH`；空串也算提交并推进」、`:267`「自曝前后存活计数不变」；没有 `WOLF_READY`、多条聊天、`EMPTY_WOLF_CHAT`、自曝出局 / 胜负 / 警长 / PK 的任何一行。 | 与第 1–6 行的现行行为相反；RFC-018 / 022 各自的测试行不能替代本节仍断言旧行为。 | **TEST-STRATEGY 旧计划**（见 C-261） |
| 9 | 现行 `wolf-chat.ts:8-13` 的顶部注释仍写「每只存活狼各提交一条就结束……空串也算提交」；`tests/engine/wolf-chat.test.ts:13-15` 同样写旧设计。 | 代码与测试头注释与实现相反（注释不是规范，但会误导下一次改契约）。 | 非阻塞注释残留 |

**现行 RULES / 代码 / 测试这一侧是对得上的**（不是本轮阻塞）：

- RUL-14 / RFC-018 的「多条消息 → 全员 `WOLF_READY` 或服务端时限代准备 → `NIGHT_WOLVES`」在 `wolf-chat.ts:58-93` 落地，`tests/engine/wolf-chat.test.ts:61-112` 与 `tests/server/wolf-chat-room.test.ts` 覆盖；`EMPTY_WOLF_CHAT` 由 `tests/server/strengthen.test.ts:452-483` 锁住。
- RUL-4 / `1c7240f` 的「自曝立即出局」在 `self-expose.ts:70-98` 落地，`tests/engine/self-expose.test.ts:134-146` 锁存活数 / `alive` / `PLAYER_DIED`；RUL-18 的竞选自曝吞警徽、警长自曝移交 / 撕徽分别有 `tests/engine/sheriff.test.ts:698-714,825-900` 的回归锁。
- 27 / 18 / 39 共享契约与 RFC-001 Round 6 一致（本轮 `tsx` 实测 `27 18 39`）；`WOLF_CHAT_POSTED` 的 `visibleTo: 'wolves'` 与 `round: 'night-chat'` 未变，`tests/engine/visibility.test.ts` 与 `tests/engine/wolf-chat.test.ts` 仍通过；本轮没有重开已关闭的可见性 / 第二夜夜聊 / 清票旧项。

### R3.3 反向探针（本轮实跑，全部已恢复）

| 探针 | 注入 | 结果 | 结论 |
|---|---|---|---|
| M-R3-1 | `src/engine/phases/wolf-chat.ts:89` 的 `wolves.every(...)` 条件改为 `if (false)`（全员准备不再推进） | `tests/engine/wolf-chat.test.ts` **2 failed / 8 passed** | RUL-14「全员准备才推进」有牙 |
| M-R3-2 | 删掉 `src/engine/phases/self-expose.ts:86-90` 的 `PLAYER_DIED` 草稿 | `tests/engine/self-expose.test.ts` + `tests/engine/sheriff.test.ts` **2 files，4 failed / 52 passed** | 自曝立即出局 / 自曝死亡事件有牙 |
| M-R3-3 | `src/engine/transitions.ts:35` 的 `DAY_SHERIFF_SIGNUP` 去掉 `SELF_EXPOSE` | `tests/engine/sheriff.test.ts` **3 failed / 45 passed** | 竞选期自曝的相位允许集有牙 |
| M-R3-4 | `src/engine/phases/self-expose.ts:93` 的 `if (win !== null)` 改为 `if (false)`（自曝后不再 `GAME_ENDED`） | `pnpm exec vitest run --project unit --project client --maxWorkers=2` → **120 files / 1173 tests 全绿** | **自曝触及 `checkWin` 的分支没有回归锁**（N-R3-1） |

探针结束：

```
$ sha256sum src/engine/phases/wolf-chat.ts src/engine/phases/self-expose.ts src/engine/transitions.ts
88e4d755…58e6b9  src/engine/phases/wolf-chat.ts
2b7753cc…a4aca5  src/engine/phases/self-expose.ts
f009a201…585d43  src/engine/transitions.ts
$ git status --porcelain
（空）
```

三文件均从 `/tmp/rfc005-r3-probe/` 的备份恢复，SHA-256 与探针前一致；无 `git commit`。

### R3.4 阻塞项（必须修复才能恢复 `Reviewed`）

#### B-R3-1 / C-260（阻塞）· RFC-005 正文 / AC / Implementation Notes 未回写 RUL-14、RUL-4 与 RFC-018 / 020 / 022 的现行契约

**证据**：R3.2 表第 1–7 行。最直接的两条是：

- `:37` / `:39` 的「每只存活狼**仅提交一条**，全部提交后自动进 `NIGHT_WOLVES`」已被 RUL-14（`RULES.md:255`）与 RFC-018 取代：现行允许多条 `WOLF_CHAT`，推进条件是所有存活狼 `WOLF_READY`（`wolf-chat.ts:58-93`），并有 `WOLF_READY_MARKED` / `wolfReady` 两个共享契约成员。
- `:95` AC-13「自曝不改变存活计数，因此不触发任何 `WIN_CHECK` 结论变化」与 RUL-4（`RULES.md:237`）及 `tests/engine/self-expose.test.ts:134-146` **正好相反**；代码 `self-expose.ts:70-96` 写 `PLAYER_DIED cause='self-expose'` 后 `checkWin`，并可在竞选期 / 警长自曝时改走 `DAY_ANNOUNCE` / `DAY_BADGE_TRANSFER`。

`git diff --numstat 2e4107e..HEAD -- RFCs/RFC-005-wolf-self-expose-and-night-chat.md` = `9 0`；除 §8.10 的 RFC-018 摘要与 CR-021 一句外，正文没有任何回写。`§8.6` 的 AC 证据表（`:166-175`）仍把 `:169`「空串同样推进」、`:174`「自曝前后存活计数相同」记为 PASS；`§8.2` 的 D-2 / D-4 / D-5 仍是旧设计；`Rules` 头缺 `RUL-14` / `RUL-17` / `RUL-18`。这是 `DOC-1` 与「RFC Adherence」的文档阻塞，不要求重开 RFC-018 / 020 / 022 的评审结论。

**修法（必须）**：

1. §2.2 按 RUL-14 / RFC-018 重写：`WOLF_CHAT` 可多条、不再有「每狼一句」；退出条件是所有存活狼 `WOLF_READY`（`WOLF_READY_MARKED` / `wolfReady`），服务端时限到代未准备者准备（引擎不读时钟）；`WOLF_READY` 重复 → `ALREADY_READY`；空白 `WOLF_CHAT` 在 HTTP 被 `EMPTY_WOLF_CHAT` 拒绝（引擎 `text:''` 仍可写消息但不算准备）。同时把 `WOLF_READY`、`WOLF_READY_MARKED`、`wolfReady` 写入 §3 / §8.5 文件清单与 Rules 头。
2. §2.3 / §4 按 RUL-4 + 现行 `self-expose.ts` 重写结算：先校验 → `SELF_EXPOSE` + `PLAYER_DIED { cause: 'self-expose' }` → `checkWin`（已分胜负 → `GAME_ENDED`）→（竞选期）`SHERIFF_ELECTION_FAILED{reason:'self-exposed'}` + `DAY_ANNOUNCE` /（警长）`DAY_BADGE_TRANSFER` / 否则 `NIGHT_WOLF_CHAT`；允许集改为 6 个 `DAY_SHERIFF_*` + `DAY_PK_SPEECH` + `DAY_SPEECH` / `DAY_VOTE`（引用 RFC-022 §2.2 与 RFC-020 §2）。
3. 逐条改 §5 AC：AC-5 / 6 / 7 / 8 按多条聊天 + `WOLF_READY` 改（删除「空串自动推进」）；AC-10 改为自曝立即出局并写 `PLAYER_DIED`，补胜 / 竞选 / 警长分支或指向 RFC-022；**AC-13 翻转为「自曝立即出局、存活计数 -1，并在死亡结算后判胜负」**；如果为了简洁，可把 RFC-018 / 022 的测试交叉引用而不是复制。
4. §8 的 Implementation Notes：补 RFC-018 / RFC-020 / RFC-022 与 `1c7240f`（RUL-4 修订）的 delta 和证据，把 §8.6 的旧 AC 证据表标为历史或按现行 AC 回填，§8.7 的 44 / 369 数字标为历史；同时清掉 `wolf-chat.ts:8-13` 与 `tests/engine/wolf-chat.test.ts:13-15` 的旧「每狼一条」注释。

#### B-R3-2 / C-261（阻塞）· `TEST-STRATEGY.md` 的 RFC-005 小节仍是旧计划

`TEST-STRATEGY.md:262-268` 的 RFC-005 表还写「空串也算提交并推进」（`:264`）、「自曝前后存活计数不变」（`:267`）与「未全部提交前 `WOLF_KILL` → `PHASE_MISMATCH`」，与 R3.2 所示 RULES / 代码 / 测试直接相反；该节也没有 `WOLF_READY` 多条聊天 / 准备门槛、`EMPTY_WOLF_CHAT`、自曝出局 / `GAME_ENDED` / 竞选自曝 / 警长移交 / `DAY_PK_SPEECH` 的测试行。RFC-018 与 RFC-022 各自小节的测试行不能替代这一节仍在断言旧行为的行。需与 C-260 同一提交重写该节并交叉引用 RFC-018 / 022 / 020；若 AC 编号重排，`:119` 的 14 条计数也要同步。

### R3.5 评审维度（仅本轮窄范围）

| 维度 | Verdict | 说明 |
|---|---|---|
| 1. RFC ADHERENCE | **NEEDS WORK（阻塞）** | 现行代码 / RULES / 测试自洽；但 RFC-005 正文的 §2.2 / §2.3 / §5 AC-5..8 / 10 / 13 / §8.2 / §8.6 仍是旧规格，直接矛盾 → C-260。 |
| 2. RULES COMPLIANCE | **NEEDS WORK（DOC-1）** | RUL-4 / RUL-14 / RUL-18 的行为在代码与测试中通过；RFC-005 的 Rules 头与 Implementation Notes 未跟 RULES 同步，AC-13 与 RUL-4 相反 → C-260。 |
| 3. SECURITY | **PASS（范围内）** | 本轮只核对夜聊 / 自曝契约；可见性矩阵未变（`src/shared/visibility.ts` 未改，`visibility.test.ts` 9/9 通过），未重开 Round 1–2 的可见性结论。 |
| 4. PERFORMANCE | **N/A** | 本轮无新的运行时性能路径；`wolf-chat.ts` 只做有界的字符串 slice，未改。 |
| 5. MAINTAINABILITY | **NEEDS WORK（阻塞）** | RFC 正文、TEST-STRATEGY、头注释仍有三套口径（现行代码 / RULES 一侧一致，文档一侧旧）；旧注释与无锁的 `checkWin` 分支见 N。 |

**显式跳过**：PRD Product Type 为 game（主）+ web app（交付形态）；本轮无 UI / HTTP / LLM / 存储 / 浏览器路径变更，UI、响应式、无障碍、首屏、认证、e2e 与性能检查 N/A。Round 1–2 已通过的行为（可见性矩阵、第二夜夜聊、清票、500 字截断）按 lead 指令不重查；e2e / selfplay / coverage 未跑。

### R3.6 非阻塞（留档）

- **N-R3-1 · 自曝触发胜负的分支无回归锁**：M-R3-4 把 `self-expose.ts:93` 的 `if (win !== null)` 恒假后，全量 unit+client **120 files / 1173 tests 仍全绿**。自曝立即出局后 `checkWin` → `GAME_ENDED` 是 `1c7240f` 新行为（RUL-1 / RUL-4），建议在重写 AC-13 时补一条「最后一只狼自曝 → `GAME_ENDED`、`FINISHED`」的用例。
- **N-R3-2 · 旧注释 / 悬空 helper**：`src/engine/phases/wolf-chat.ts:8-13`、`tests/engine/wolf-chat.test.ts:13-15` 仍写「每只狼一条 / 空串算提交」；`pendingChatters`（`wolf-chat.ts:19-25`）在 `src/` 已无调用（仅测试用），RFC-018 后语义已不是「未准备」。建议随 C-260 一并清。
- `FEATURES.md:70-71` 的 F9 / F10 也没有写到 RUL-14 聊天室 / 准备流程；这不属于本轮「共享契约 / 引擎变更」的阻塞范围，留给 `/manage-changes` 的既有文档同步。

### R3.7 最终判断

- **Overall Risk Level: Medium**
- **Summary**：现行 RULES 与实现一致：RUL-14 的多条聊天 / `WOLF_READY` / `EMPTY_WOLF_CHAT`，RUL-4 的自曝立即出局（`PLAYER_DIED cause='self-expose'`）、`checkWin`、竞选期吞警徽 / 警长移交都已落地，M-R3-1..3 证明三处新契约有会变红的回归锁。但 `2e4107e..HEAD` 对 RFC-005 只加了 9 行 §8.10 摘要，正文 / AC / 证据表 / TEST-STRATEGY 的 RFC-005 小节仍是旧的「每狼一句 + 空串推进 + 自曝不改变存活计数」；其中 AC-13 与 RUL-4 及现行测试正好相反。**不能恢复 `Reviewed`。**
- **Blocking Issues**：C-260（RFC-005 正文 / AC / Implementation Notes 未同步现行契约）、C-261（TEST-STRATEGY.md 的 RFC-005 小节旧计划）。
- **Improvement Suggestions**：N-R3-1 补自曝触发胜负的回归锁；N-R3-2 清旧注释 / `pendingChatters`；同步 `FEATURES.md` F9 / F10 的 RUL-14 口径。
- **本次评审对仓库的改动**：仅追加本 Round 3 到本文件，更新 `RFCS.md`（RFC-005 Status → `Changes requested`，新增 §8.107 / C-260 / C-261 与变更历史 v2.225）；未改 `src/` / `tests/` / `RULES.md` / `TEST-STRATEGY.md` / RFC 正文；探针已恢复，工作树仅剩这两个评审文档改动；没有 `git commit`。

---

## Round 4 -- 2026-12-17（Round 3 阻塞修复后的窄复核）

> **评审会话**：独立 subagent `reviewer-rfc-005-r4`，全新上下文；未参与 RFC-005 的实现或此前轮次评审。
> **评审时 HEAD**：`bc96536a3040dbee21ec4d4aaa3586973bc25a53`（`fix(rfc-005): close Round 3 narrow review blockers`）；评审前 `git status --porcelain` 为空，探针恢复后也为空。
> **复核范围**：按 lead 指令只逐条复核 Round 3 的 **C-260**（RFC-005 正文 / AC / Implementation Notes 与现行契约同步）与 **C-261**（`TEST-STRATEGY.md` 的 RFC-005 小节）是否闭合、**N-R3-1** 的 `checkWin` 回归锁是否有牙，以及 `bc96536` 是否引入回归。Round 1–3 已通过旧项不重查。
> **结论**：**`Reviewed`**。C-260 / C-261 均闭合，N-R3-1 已补且有牙；0 条阻塞。
> **整体风险**：**Low**。

Product Type 沿用 PRD 的 **game（主）+ web app（交付形态）**。`bc96536` 只改 1 个源文件（`src/engine/phases/wolf-chat.ts`，删无调用的 `pendingChatters` + 改注释，无行为变化）、3 个测试文件与 3 个文档；无 UI / HTTP / LLM / 存储变化。显式跳过 UI、响应式、无障碍、浏览器兼容与性能检查；e2e / selfplay / coverage 未跑（窄复核沿用既有基线）。

### R4.1 门禁实跑（真实）

环境：macOS / Node `v22.22.2` / pnpm `10.33.0`；HEAD `bc96536`，评审前工作树 clean。以下为本轮实跑（非转述）：

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0

$ pnpm exec vitest run --project unit \
    tests/engine/self-expose.test.ts tests/engine/transitions.test.ts \
    tests/engine/wolf-chat.test.ts tests/engine/visibility.test.ts \
    tests/engine/sheriff.test.ts tests/server/strengthen.test.ts \
    tests/server/wolf-chat-room.test.ts
  → Test Files  7 passed (7) · Tests  105 passed (105)（exit 0）

$ pnpm test
  → unit+client: Test Files 120 passed (120) · Tests 1176 passed (1176)
  → meta:        Test Files   7 passed (7)    · Tests 35 passed (35)
  → exit 0
```

以上计数与 `bc96536` 的提交记录 / RFC-005 §8.11 一致（Round 3 的 1173 + 新增 3 条 = 1176）。

### R4.2 C-260（阻塞 → **Closed**）：逐项对账

| Round 3 要求 | 本轮核对（现状） | 判定 |
|---|---|---|
| §2.2 按 RUL-14 / RFC-018 重写：多条 `WOLF_CHAT`、`WOLF_READY` / `WOLF_READY_MARKED` / `wolfReady`、全员准备、`ALREADY_READY`、`EMPTY_WOLF_CHAT`、服务端计时 | RFC-005 `:33-42` 已写全；`src/engine/phases/wolf-chat.ts:18-46`（多条、截断 500）、`:49-84`（准备 / 全员推进 / `ALREADY_READY`）、`src/engine/apply.ts:130-131`（`wolfReady` 派生）、`:245-246`（入夜清空）、`src/server/routes/games.ts:487-497`（400 `EMPTY_WOLF_CHAT`）、`src/server/config/phase-timers.ts:32,65`（100 秒 / `HOWL_WOLF_CHAT_MS`）、`src/client/App.tsx:774` + `NightAction.tsx:76`（30 秒 / 脚本 5 秒门槛）均一致 | **Closed** |
| §2.3 / §4 按 RUL-4 + 现行 self-expose 重写（9 相位、立即出局、`checkWin`、`GAME_ENDED`、竞选 / 警长分支） | RFC-005 `:44-59`、`:83-89` 与 `src/engine/phases/self-expose.ts:25-42,70-98` 一致；9 相位 = `src/engine/transitions.ts:35-40,50,52,54`；`PLAYER_DIED { cause:'self-expose' }` 在 `self-expose.ts:86-90`，`checkWin` → `GAME_ENDED` 在 `:92-96` | **Closed** |
| §5 AC-5..8 / 10 / 13 改写，补 AC-15 / 16 | §5 `:97-108` 已是 16 条；AC-8 改为 `EMPTY_WOLF_CHAT` + 空串不推进，AC-13 改为「死亡后立即 `checkWin` → `GAME_ENDED` / `FINISHED`」；AC-15 / 16 覆盖竞选自曝与警长移交，与 `tests/engine/sheriff.test.ts:697-714,825-900` 一致 | **Closed** |
| Rules 头补 RUL-1 / 14 / 17 / 18（并补 ARCH-4） | `:5` = `ARCH-4, ARCH-5, ARCH-6, ARCH-11, DATA-2, RUL-1, RUL-4, RUL-14, RUL-17, RUL-18`；逐条在 `RULES.md:237,251-255` 有原文 | **Closed** |
| §3 / §8.5 补 RFC-018 / 020 / 022 触及的文件；§8.2 / §8.6 / §8.7 旧结论回写或标历史；Implementation Notes 补 delta | §3 `:73-81` 已列 `wolf-chat.ts` / `self-expose.ts` / shared / transitions / 4 个测试；§8.5 `:173-176` 三行「后续…」；§8.2 `:140,145,147-148` 的 D-2 / D-4 / D-5 已注「原决定，已由 RFC-018 取代」；§8.6 `:180` 按现行 16 条 AC 回填、旧 14 条作废；§8.7 `:201` 标「历史」；§8.10 / §8.11 补 RFC-018 / 020 / 022 / `1c7240f` | **Closed** |
| 清旧注释 / 悬空 `pendingChatters`（N-R3-2） | `wolf-chat.ts:6-12`、`tests/engine/wolf-chat.test.ts:10-14` 已改为限时聊天室口径；全仓 `grep pendingChatters` 0 引用；`tests/engine/wolf-chat.test.ts` 的旧断言改为 `wolfChat` / `wolfReady` 初值为空 | **Closed** |

反查 `RFC-005` 正文只剩两处旧口径，均**显式标为历史 / 被取代**：§8.2 D-2 / D-4 的「原决定，已由 RFC-018 取代」与 §8.10 / §8.11 的修复记录；规范性段落（§2 / §4 / §5）已无「每狼一句」「空串推进」「自曝不改变存活计数」的残留。`§8.6` 的旧数字（44 files / 366 tests）只留在 §8.7 的「历史」标题下。

### R4.3 C-261（阻塞 → **Closed**）

| Round 3 要求 | 本轮核对（现状） | 判定 |
|---|---|---|
| RFC-005 小节重写为现行计划、无旧行 | `TEST-STRATEGY.md:258-274` 已重写；`:260` 写明 C-261 口径；旧「空串也算提交并推进」「自曝前后存活计数不变」等 normative 行已删除（旧词只在该行说明与 v1.17 changelog 引用中出现） | **Closed** |
| 16 条 AC / 汇总表同步 | `:264-274` 共 11 行，覆盖 1、2、3、4、14 / 5、11 / 6 / 7 / 8 / 9 / 10 / 12 / 13 / 15 / 16 全部 16 条；`:119` 汇总表已改 16 / 11 / 0；`:504` v1.34 变更记录 | **Closed** |
| 多条聊天 / `WOLF_READY` / `EMPTY_WOLF_CHAT` / 9 相位 / 立即出局 + `GAME_ENDED` / 竞选自曝 / 警长移交 / `DAY_PK_SPEECH` 各有一行 | 分别在 `:264-274` 的对应行（6 / 7 / 8 / 10 / 13 / 15 / 16）；交叉引用 RFC-018 / 020 / 022 在 `:260` | **Closed** |
| `:119` 的旧 14 条计数同步 | 已改 16；同表 `7 → 11` 与 11 行一致 | **Closed** |

### R4.4 N-R3-1 回归锁与反向探针（本轮实跑，已恢复）

`tests/engine/self-expose.test.ts:153-170` 新增「最后一只狼自曝 → checkWin 判好人胜，GAME_ENDED 且 FINISHED」：用 `stateWithRoles` 构造只剩 1 狼 + 1 神 + 1 民（`deadSeats: [2,3,5,6,8,9]`），先断言 `checkWin(state) === null`，自曝后断言事件恰为 `SELF_EXPOSE → PLAYER_DIED → GAME_ENDED`、`payload` 为 `{ result:'good', condition:'all-wolves-dead' }`、`phase === 'FINISHED'`。同文件 `:172-198` 另有 `DAY_PK_SPEECH` 自曝用例；`tests/engine/transitions.test.ts:84-100` 新增 9 相位允许集断言。

| 探针 | 注入 | 结果 | 结论 |
|---|---|---|---|
| M-R4-1 | `src/engine/phases/self-expose.ts:93` 的 `if (win !== null)` → `if (false)` | `tests/engine/self-expose.test.ts` → **1 failed / 9 passed** | N-R3-1 回归锁有牙；AC-13 胜负分支被锁 |
| M-R4-2 | `src/engine/transitions.ts:54` 的 `DAY_PK_SPEECH` 去掉 `SELF_EXPOSE` | `tests/engine/transitions.test.ts` + `tests/engine/self-expose.test.ts` → **2 files / 2 failed / 15 passed（17）** | 新增 9 相位允许集断言 / PK 自曝用例有牙 |

恢复证据（备份 `/tmp/rfc005-r4-self-expose.ts.bak` / `/tmp/rfc005-r4-transitions.ts.bak`，逐次 `cp` 回原文件）：

```text
$ sha256sum src/engine/phases/self-expose.ts src/engine/transitions.ts
2b7753ccd554303c3837594823838a30c1e1b5402572d8518bbb383384a4aca5  src/engine/phases/self-expose.ts
f009a201adcaf6cb5e1e7f9a7005b2ed31f1208ef73031378c5f764ed8585d43  src/engine/transitions.ts
（与探针前一致；self-expose.ts / transitions.ts 的 SHA 也与 Round 3 记录相同）
$ git status --porcelain
（空）
```

### R4.5 无回归核对

- `bc96536`（`git show --stat`）只改 7 个文件：`RFCS.md`、`RFCs/RFC-005…md`、`TEST-STRATEGY.md`、`src/engine/phases/wolf-chat.ts`、`tests/engine/{self-expose,transitions,wolf-chat}.test.ts`。源文件改动只有删除无调用的 `pendingChatters` 与头注释措辞，**无运行时行为变化**（`git show bc96536 -- src/` 逐行确认）。
- 三种测试改动：`self-expose.test.ts` +51（2 个新用例）、`transitions.test.ts` +18（1 个新用例）、`wolf-chat.test.ts` 6 增 6 删（把 `pendingChatters` 断言改为 `wolfChat` / `wolfReady` 初值断言，语义等价）。
- 门禁见 R4.1：typecheck / lint / format:check / build 全 exit 0；定向 7 files / 105 tests；全量 unit+client 120 files / 1176 tests + meta 7 / 35，exit 0。
- 探针后工作树 clean、SHA-256 一致；写评审文档前未改 `src/` / `tests/` / `RULES.md`。

### R4.6 评审维度（仅本轮窄范围）

| 维度 | Verdict | 说明 |
|---|---|---|
| 1. RFC ADHERENCE | **PASS** | C-260 闭合：RFC-005 §2.2 / §2.3 / §4 / §5（16 条 AC）/ §3 / §8 与 `RULES.md`、现行 `wolf-chat.ts` / `self-expose.ts` / `transitions.ts`、共享契约一致 |
| 2. RULES COMPLIANCE | **PASS（范围内）** | Rules 头对齐现行 RUL-1 / 4 / 14 / 17 / 18 与 ARCH-4；Implementation Notes 已补 RFC-018 / 020 / 022 与 `1c7240f` 的 delta；C-261 的 TEST-STRATEGY 已同步 |
| 3. SECURITY | **N/A（本轮）** | 本轮只改文档与测试 / 注释，未见可见性 / 投影 / HTTP 路径变化（未重开已通过的 R1–3 可见性项） |
| 4. PERFORMANCE | **N/A（本轮）** | 无新的运行时路径（只删无调用 helper） |
| 5. MAINTAINABILITY | **PASS** | 正文、TEST-STRATEGY、代码、测试四套口径一致；旧表标历史；N-R3-1 有牙；旧注释 / 悬空 helper 已清 |

### R4.7 最终判断

- **Overall Risk Level: Low**
- **Summary**：`bc96536` 逐项关闭了 Round 3 的 C-260（RFC-005 §2.2 限时聊天室 / §2.3 自曝结算 / §4 / §5 16 条 AC / Rules 头 / §3 / §8.2 / §8.5 / §8.6 / §8.7 / §8.10）与 C-261（`TEST-STRATEGY.md` 的 RFC-005 小节 16 条 AC / 11 行），并补上了 N-R3-1 的「最后一只狼自曝 → `GAME_ENDED` / `FINISHED`」回归锁。M-R4-1 证明该锁会变红（1 failed / 9 passed），M-R4-2 证明新增的 9 相位 / PK 自曝断言有牙；门禁全绿（全量 120 / 1176 + meta 7 / 35），探针已恢复、SHA-256 一致，无新阻塞。**恢复 `Reviewed`。**
- **Blocking Issues**：无。
- **Improvement Suggestions**（非阻塞）：无新增。Round 3 的 N-R3-2 已随本次修复关闭；`FEATURES.md` F9 / F10 的 RUL-14 口径同步仍留给 `/manage-changes`（R3 已记，未在本轮范围）。
- **本次评审对仓库的改动**：仅追加本 Round 4 到本文件；更新 `RFCS.md`（RFC-005 Status → `Reviewed`、新增 §8.109 / C-260 / C-261 的 Round 4 Closed 标记与变更历史 v2.227）；在 RFC-005 末尾加一行 Round 4 复核记录。未改 `src/` / `tests/` / `RULES.md` / `TEST-STRATEGY.md` / PRD / FEATURES；两条探针已恢复；没有 `git commit`。
