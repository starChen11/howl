# 用独立 subagent 做 RFC 评审

主会话负责启动、等待、核验证据。评审者按 [REVIEW-PROMPT.md](REVIEW-PROMPT.md) 取得证据、追加评审轮次并维护状态。**每轮都要隔离两件事**。评审对话不含实现过程，变异探针不接触用户工作区。

## 1. 启动前

1. 核对 `RFCS.md` §2 的目标状态为 `Implemented`，按对应报告最后一个 `## Round` 确定新轮次。旧报告不能代替返工后的复核。
2. 记录仓库根目录、分支、`git rev-parse HEAD`、`git status --short --untracked-files=all` 和待审范围。已有改动和新文件属于基线，不能以工作树干净为前提。暂停对待审文件和共用产物的并发写入。
3. 只发送任务、轮次、工作目录和仓库入口。已有未关闭项可引用编号。窄复核另给明确范围和基线。不要粘贴实现聊天、分析、已有测试结论或预期答案。

交给评审者的最小输入如下，替换编号和轮次即可。

```text
独立评审 Howl RFC-<id>（Round N）。读 AGENTS.md、.dsh/skills/review-rfc/SKILL.md、docs/process/REVIEW-PROMPT.md 和 docs/process/SUBAGENT-REVIEW.md。
只依据仓库和实跑证据。探针仅在隔离副本执行。禁止 git commit 和 git push。
```

## 2. Codex

- 主会话明确请求全新上下文的 subagent。客户端支持自定义角色时选 [`howl_reviewer`](../../.codex/agents/howl-reviewer.toml)。没有角色选择器时，把 §1 的输入直接交给能读写评审记录和运行命令的新 subagent。工具的任务名只负责标识任务。
- 如果当前工具提供 `fork_turns`，**显式选择 `"none"`**。下例仅适用于提供这些字段的工具，使用实际可用的调用名和参数。

```text
spawn_agent(
  task_name="review_004_round_2",
  fork_turns="none",
  message="独立评审 Howl RFC-004（Round 2）。读 AGENTS.md、.dsh/skills/review-rfc/SKILL.md、docs/process/REVIEW-PROMPT.md 和 docs/process/SUBAGENT-REVIEW.md。只依据仓库和实跑证据。探针仅在隔离副本执行。禁止 git commit 和 git push。"
)
```

- 未提供该字段时，只使用明确支持全新上下文的方式。角色名、关闭记忆、改模型、压缩历史或在原对话输入“忘记之前的内容”都不提供这项保证。无法确认隔离时，报告未评审，保留原状态。禁止由实现者补签。
- 默认沿用主会话模型和推理档位。账户、工作区或用户的设置优先。子代理可能继承相同权限、工具和目录，角色说明本身不提供独立沙箱。
- 等待完成通知，或使用当前客户端提供的等待工具。不要循环查状态，不把单次超时当作失败。证据不足时可让本轮评审者按原范围补证。返工后的下一轮必须另起全新上下文。

参考 [Codex 子代理与角色配置](https://learn.chatgpt.com/docs/agent-configuration/subagents)。仅安装 Codex CLI 或静态检查通过，都不足以证明当前宿主支持新上下文和角色选择。

## 3. 评审副本与变异探针

新对话仍可能操作同一个目录。评审者在运行构建、测试和探针前，确保所有可能改动文件的操作都放在**精确反映待审版本的独立副本**中。

1. 先比对 §1 的基线和目标 RFC 的 `Files changed`。区分已提交、已暂存、未暂存、被删除和未跟踪的新文件。工作区有别人的改动时，弄清哪些属于待审范围，保留原件。
2. 从原仓库执行 `git worktree add --detach "<新临时目录>" <基线提交>`。审查未提交改动时用 §1 记录的 HEAD 作基线。目录须在工作区外且为本轮独占。记录实际路径和提交，核对 `git worktree list --porcelain`。这样既能运行依赖 `git ls-files` 的测试，也能让 Git 在结束时撤下副本。
3. 待审内容含未提交修改时，在临时工作树叠加相对 HEAD 的已暂存和未暂存差异。从原仓库用 `git diff --binary --output="<临时补丁路径>" HEAD -- <待审路径>` 导出。补丁非空时，用 `git -C "<副本>" apply --index "<临时补丁路径>"` 应用。已暂存的新文件由补丁处理。对补丁外的待审新文件，只向副本中原本不存在的位置复制，另记相对路径和字节摘要。把补丁、摘要和新文件清单保存在本轮临时工作树之外，禁止改动原仓库索引。
4. 按相对路径、字节摘要和文件存在性比对原件与副本，包含新增、删除及二进制资源。不要复制密钥、`.env`、私有日志或旧构建产物。副本中用 `pnpm install --frozen-lockfile` 准备依赖。若无法准确还原，停下报告缺口，禁止在原处做探针。
5. 在副本实跑基线。每个探针先备份**当前待审字节**，只改一处，确认改动命中，运行定向测试，最后恢复备份并校验摘要。验证报告须能区分测试如期变红、仍绿、注入失败和环境失败。全部恢复后复跑全量，核对副本与待审基线一致。
6. 回到原仓库，确认待审版本在评审中未变化。若已变化，指出哪些证据过期并重新验证。只写评审报告与 `RFCS.md`。比对交接前后的状态和原文件摘要。

### 撤下本轮副本

创建者在正常结束或检查失败时都按[收尾约定](WORKFLOW.md#临时目录收尾)自动执行以下步骤。先保存证据、停止占用副本的进程并恢复探针。副本中可能仍有本轮导入的补丁与新文件。

1. 核对工作树的实际路径、Git 登记、HEAD、补丁摘要和待审字节清单。用 `git -C "<副本>" status --porcelain --untracked-files=all --ignored` 同时检查未跟踪文件和忽略项。逐项核对本轮导入文件与生成的产物，不能依据 `.gitignore` 判定归属。**任何一步不符就保留现场并说明，不强制移除。**
2. 只在已确认的临时副本中撤下本轮实际应用的补丁。先运行 `git -C "<副本>" apply --reverse --check --index "<临时补丁路径>"`，成功后再运行 `git -C "<副本>" apply --reverse --index "<临时补丁路径>"`。未应用过补丁则跳过。
3. 对照单独复制的新文件清单，逐个确认真实路径仍在副本内、文件类型和字节摘要均未改变，只撤下这些文件。禁止按目录通配清理。
4. 确认 `git -C "<副本>" status --porcelain --untracked-files=all` 输出为空，复查忽略项仍只有本轮产物。再从原仓库正常运行 `git worktree remove "<副本>"`。核实目录已消失、`git worktree list --porcelain` 中已无该条目、原件和暂存区保持不变，再收回本轮临时补丁与清单。任何失败都不要加 `--force`。

不要用全仓 `checkout`、`restore`、`reset`、`clean` 或 `stash` 恢复探针。未提交的新旧改动不能靠还原 HEAD 找回。

## 4. 主会话收到结论后

- 对照报告最后一轮、实跑输出、阻塞项和 `RFCS.md` 的状态。必跑项缺证据时不能认定通过。
- 复现阻塞项，抽查至少一条反向探针，沿用 §3 的隔离规则。需要补证时把缺口交回本轮评审者。主会话不替评审者写判断或改评审结论。
- 有阻塞项回到阶段 7 返工。发现产品规格变化转阶段 9。需求取舍交给产品负责人。

## 5. 其他运行时

| 运行时 | 启动与等待 |
|---|---|
| Antigravity | 用 `invoke_subagent` 选[插件](../../.agents/plugins/howl-workflow/agents/rfc-reviewer.md)的 `TypeName: "rfc-reviewer"`。不可用时仅在执行阶段退回 `"self"`，禁用只读 `"research"`。条件允许时选 `Model: "pro"` 或用户指定档。响应式唤醒，不轮询、不调用 DSH 的等待工具 |
| DSH | 用 `subagent` 同时传实际 `provider`、`model` 和 `reasoning_effort: "max"`，用 `wait_agent` 等待。单次超时不等于失败 |

以上入口统一使用 §1 的提示、§3 的隔离与 §4 的核验要求。不要把某个运行时的参数照搬给另一个运行时。
