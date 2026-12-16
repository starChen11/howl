# RFC-020 · 放逐平票的 PK 发言

**Features**: F5, F6
**Depends on**: RFC-004
**Rules**: RUL-2, RUL-9, RUL-16
**Complexity**: Medium
**Status**: Reviewed

---

## 1. 摘要

放逐投票首轮平票时，并列者先依次做一轮 PK 发言（说明为什么自己不是狼），
然后进入重投；重投仍平票则当日无人出局、直接入夜。

## 2. 设计

- 新增相位 `DAY_PK_SPEECH`：只有 `runoff`（并列者）能发言，各一次；
- 首轮 `DAY_VOTE` 平票 → `DAY_PK_SPEECH`；所有人说完 → `DAY_VOTE_RUNOFF`；
- 重投仍平票 → 入夜（RUL-9 不变）；
- PK 阶段允许自曝（与白天发言一致）；
- 投影 `pending='speak'`，`seatToSpeak` 把发言顺序限制在并列者内。

## 3. 验收标准

1. 首轮平票进入 `DAY_PK_SPEECH`，不是直接重投；
2. 只有并列者能发言，非并列者提交被拒；
3. 并列者各说完后进入 `DAY_VOTE_RUNOFF`；
4. 重投只有并列者、不能弃权；仍平票则入夜无人出局；
5. 玩家是并列者时能亲自 PK 发言。

## 4. Implementation Notes

- 相位标签「PK 发言」；状态条、复盘时间线自动复用；
- 脚本 AI 在 PK 阶段说一句自证；玩家输入走 `SPEECH`/`SPEECH_SKIP`；
- 测试：`tests/engine/vote.test.ts` 的 PK 用例、编排/全流程驱动已适配。

### 4.1 客户端 PK 发言人（2026-11-24）

修复：`speakingSeat` 原先只认 `DAY_SPEECH`，PK 阶段玩家看不到发言框。
现在从最近一次唱票算出并列者，并在 PK 发言事件里推进，玩家能在 PK 阶段亲自发言。

### 4.2 `toAction` 漏掉 PK 相位（2026-11-24）

真实模型局每轮 PK 发言都被 `toAction` 以「阶段不接受 speak」拒绝，重试后降级成脚本短句。
现在 `speak`/`skip`/`expose` 都接受 `DAY_PK_SPEECH`，并有单测。

### 4.3 Round 1 修复 · AC5 永久回归锁（2026-12-16，待复核）

- 针对 `reviews/REVIEW-RFC-020.md` Round 1 的唯一阻塞 **B1（AC5 / TEST-1）**：
  `tests/server/orchestrator.test.ts` 新增 `RFC-020 AC5 · 玩家是并列者时亲自 PK 发言（回归锁）`。
  从 seed 15 / 玩家 2 号 / `runoff = [2, 3]` 的 `DAY_PK_SPEECH` 夹具调用 `runGame`，断言
  `input.read` 在 `DAY_PK_SPEECH` 收到 `kind='speech'`（`seat=2`）、`decide` 从未被用于玩家席，
  随后在 `DAY_VOTE_RUNOFF` 收到 `kind='vote'`；玩家的 PK 发言与重投票都落盘。
  同一夹具抽取为 `reachTiePkSpeechFixture()`，C-127 复用。
- `isPlayerPhase` 原本已包含 `DAY_PK_SPEECH`（行为无改动）；相位清单单测补上
  `'DAY_PK_SPEECH'`。变异验证：从 `src/server/orchestrator.ts` 的 `isPlayerPhase` 去掉
  `phase === 'DAY_PK_SPEECH'` 后，`tests/server/orchestrator.test.ts` **2 failed / 15 passed**
  （相位清单 + AC5 集成锁都变红）；恢复后 SHA-256 与探针前一致，17 passed。
- 未改评审文件 `reviews/REVIEW-RFC-020.md`；非阻塞项未动。

**本轮文件**（提交：main 分支 `fix(rfc-020): close Round 1 PK player input blocker`）

- `tests/server/orchestrator.test.ts`
- `RFCs/RFC-020-tie-pk-speech.md`
- `TEST-STRATEGY.md`
- `RFCS.md`

**验证（实跑，2026-12-16）**

```text
pnpm typecheck → exit 0
pnpm exec vitest run --project unit tests/server/orchestrator.test.ts → 17 passed
pnpm exec vitest run --project unit → 98 files / 901 tests passed
pnpm test → 118 files / 1103 tests + meta 7 files / 35 tests passed
pnpm lint → exit 0
pnpm format:check → exit 0
```

**Round 2 复核（2026-12-16）**：B1 闭合、无新阻塞；RFC-020 Status → `Reviewed`。证据见 `reviews/REVIEW-RFC-020.md` Round 2。
