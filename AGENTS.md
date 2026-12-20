# Howl · Agent 协作契约

在浏览器里与 AI 对战的狼人杀。本文件对**每一个**在本仓库工作的 agent 生效，每个会话自动注入。流程细则在 [`docs/process/WORKFLOW.md`](docs/process/WORKFLOW.md)。

## 动手之前

先读 `docs/process/WORKFLOW.md` 的阶段表，确认当前阶段、以及你这一步被允许做什么。阶段不要凭记忆判断：按 `workflow-status` 技能检查（DSH 中可跑 `/workflow-status`），或直接看仓库里有 `PRD.md` / `RFCs/` / `RFCS.md` 到哪一步。

## 硬规则

违反任何一条就停下来问，不要"先做起来再说"。

1. **没有 `PRD.md` 不写产品代码；没有对应 RFC 不开工。** 讨论、调研、写文档不受限。
2. **前置未完成不开工。** 开工某 RFC 前，它在 `RFCS.md` 里声明的前置 RFC 必须是 `Implemented` 或 `Reviewed`；`Changes requested` / `Spec changed` 不算。
3. **测试计划早于实现。** `TEST-STRATEGY.md` 中该 RFC 的小节必须已存在，实现阶段按它写测试，而不是写完代码再补计划。
4. **评审只在 subagent 里做。** 写过该 RFC 代码的会话不得自审：由实现会话起一个**全新上下文**的评审 subagent（**不是** `fork`），只凭仓库文件进行，输入用 [`docs/process/REVIEW-PROMPT.md`](docs/process/REVIEW-PROMPT.md)。**Antigravity** 用 `invoke_subagent`（`TypeName: "rfc-reviewer"`，来自 `.agents/plugins/howl-workflow/`；或执行阶段的 `"self"`，禁止用只读 `research`；响应式唤醒，禁止轮询；有条件时优先 `Model: "pro"` 或与实现者不同的模型）；**DSH** 用 `subagent`（`reasoning_effort: max`）。细节见 [`docs/process/SUBAGENT-REVIEW.md`](docs/process/SUBAGENT-REVIEW.md)。用户不再手动开评审会话。
5. **未获用户明确批准，不写代码。** `implement-rfc` 的第一阶段只出计划，等用户明确批准。在 **Antigravity** Plan Mode 下，必须直接向用户展示计划并**停下来等待批准**，禁止在未获批准前调用 `exit_plan_mode` 进入执行。
6. **需求变化走 `manage-changes`（DSH: `/manage-changes`）。** 不许直接改 `PRD.md` / `FEATURES.md` / `RULES.md` / RFC 来"顺手支持新需求"。在 **Antigravity** 中，产出 `Decision: pending` 评估后必须停下来等用户逐条拍板，禁止自动进入修改阶段。
7. **冲突不许静默裁决。** 权威顺序 `PRD.md > FEATURES.md > RULES.md > RFC > 计划`；按哪个走、为什么，写进 `RFCS.md` 的 `## Open conflicts`。
8. **不修改 `.dsh/skills/` 下的任何文件。** 见下方「技能」；Antigravity 通过 `.agents/skills.json` 自动挂载同一套技能。

## 怎么向用户提问

用户是**产品负责人**，不是代码维护者。所有需要他拍板的问题，一律**用牌桌白话**写：

- 先说「这一局里会发生什么」，再说要定什么；
- 每个选项写清**规则上等于什么**、**玩家会看到什么**、**代价是什么**；
- 类型名 / 文件名 / RFC 编号只能放括号里当锚点，不能要求用户理解它们才能回答；
- 一次最多三个问题；纯实现选择自己定，不问。

细则与真实反例见 [`docs/process/ASK-USER.md`](docs/process/ASK-USER.md)。**退回来的提问要重问一遍，代价是一整轮。**

## 工程规则

写代码前读 [`RULES.md`](RULES.md)。它有 90 条带永久 ID 的规则（以 `RULES.md` §4 索引为准），权威在那一份，这里**不复制**，只点出四条最容易被违反、且违反后最贵的：

- **ARCH-1** —— `src/engine/` 不得 import 任何 UI、网络或 DOM 依赖。规则引擎必须能脱离浏览器与 LLM 单独跑。
- **SEC-1 / SEC-5** —— API key 不出服务端；发给客户端的对局视图必须由 `project(state, observerId)` 生成，禁止直接序列化完整状态。这两条一起守住了「AI 不作弊」这个卖点。
- **AI-5** —— 复盘展示的 AI 推理只能来自结构化载荷的 `reason` 字段，不许用模型的隐藏思维链。否则换模型或改参数时，复盘会整体崩掉。
- **RUL-1 ~ RUL-24** —— 狼人杀的规则歧义已在 `RULES.md` §6 裁决。引擎遇到**未裁决**的分支必须抛错（ARCH-11），不许默认选一个。

依赖版本一律以 `RULES.md` §2 为准，且那一节的数字是核对过 npm 注册表的；改版本必须重新核对并登记。

## 阶段

| # | 阶段 | 技能 | 产物 |
|---|------|------|------|
| 1 | 产品需求 | `create-prd` | `PRD.md` |
| 2 | 需求校验 | `verify-prd` | `PRD.md`(改) + `PRD-REVIEW.md` |
| 3 | 功能清单 | `extract-features` | `FEATURES.md` |
| 4 | 工程规则 | `generate-rules` | `RULES.md` |
| 5 | 拆分 RFC | `generate-rfcs` | `RFCs/` + `RFCS.md` |
| 6 | 测试策略 | `test-strategy` | `TEST-STRATEGY.md` |
| 7 | 实现 | `implement-rfc <id>` | 代码 + `RFCS.md` 状态 |
| 8 | 评审 | `review-rfc <id>` | `reviews/REVIEW-RFC-<id>.md` |
| 9 | 变更 | `manage-changes` | `changes/CHANGE-REQUEST-<nnn>.md` |

阶段 0（`document-existing`）只用于已有代码库的项目；本项目从零开始，不走。

阶段 1–6 是**一次性**的：产物稳定后，只有阶段 7/8 会反复执行，直到最后一个 RFC 通过评审。

## 技能

- **唯一来源是 `.dsh/skills/`。** DSH 原生以项目级（rank 100）加载并压过 `~/.dsh/skills` 同名技能；**Antigravity** 通过 [`.agents/skills.json`](.agents/skills.json) 自动发现并挂载同一目录（零拷贝，避免版本漂移）。不要在项目里用个人版本替代。
- **按运行时调用技能**（技能正文里的 `superpowers:writing-plans` 一律去掉前缀取裸名 `writing-plans`）：
  - **Antigravity**：在 `<skills>` 列表中按裸名匹配，用 `read_file` 读取对应 `SKILL.md` 全文再执行。文档里的 `/implement-rfc`、`/review-rfc` 等表示技能名，不是 Antigravity 内置斜杠命令；也不存在 `skill()` 工具。
  - **DSH**：用裸名调用 `skill({ name: "create-prd" })` 或 `/<name>`。
- **固化技能在 Antigravity 里的兼容映射**（不改 `.dsh/skills/` 正文）：
  - 技能正文里的 `general-purpose` subagent：评审场景映射为 `invoke_subagent` 的 `TypeName: "rfc-reviewer"`（插件 `.agents/plugins/howl-workflow/`），通用执行场景映射为 `"self"`。
  - `review-rfc` frontmatter 里的 `context: fork` 被硬规则 #4 覆盖：评审必须起**全新上下文**的 subagent，禁止 `fork`。
- **校验与追踪脚本**：
  - `node scripts/verify-skills.mjs`：同时校验 `docs/process/SKILLS.lock.json` 与 `.agents/` 桥接配置（无第三方依赖，macOS 与 Windows 同一条命令）。
  - `node scripts/trace-check.mjs .`：零 Python 依赖的跨平台可追踪性检查（等价移植自固化技能自带的 `trace-check.py`）。
- **要用未固化的技能**（例如 `document-existing`、`post-dev-testing-playbook`）时，先按 WORKFLOW.md「技能治理」把它纳入仓库，再使用；不要临时用个人副本。

## 跨平台

本项目支持 **Antigravity** 与 **DSH**，macOS 与 Windows 必须能跑完同一套流程。

| | macOS | Windows |
|---|---|---|
| Shell 工具 | `bash` | **Windows PowerShell 5.1**（Antigravity `run_command`：禁用 `&&`/`||`，用 `;` 并检查 `$LASTEXITCODE`，环境变量用 `$env:KEY='val'`）/ `pwsh`（DSH） |
| 追踪校验 | `node scripts/trace-check.mjs .` | `node scripts/trace-check.mjs .`（优先；仅跑固化技能自带 `.py` 时才用 `python3` / `py -3`） |
| 换行 | LF | LF（`.gitattributes` 强制，不要改） |
| 路径 | 含空格必须加引号 | 反斜杠路径，同样加引号 |

- **流程门禁只由文档状态决定，不依赖任何脚本。** `.sh` 帮助脚本（`executing-plans`、`subagent-driven-development`、`brainstorming` 等自带）在 Windows 上用 `& "C:\Program Files\Git\bin\bash.exe" <script>` 执行；跑不了就按对应 `SKILL.md` 里的步骤**手工等价执行**，不要因此跳过步骤。
- 新增工具优先用 Node（两平台一致）；不要把只支持 bash 或 Python 的必需步骤塞进流程。
- 命令一律写绝对路径或明确的工作目录，不要依赖 `cd` 之后的状态。

## 目录

```
PRD.md  PRD-REVIEW.md  FEATURES.md  RULES.md
RFCS.md  RFCs/  TEST-STRATEGY.md
reviews/  changes/  docs/
.agents/            Antigravity 桥接：skills.json 挂载 + plugins/howl-workflow/ 评审 subagent
.dsh/skills/        固化的技能唯一源，只读
scripts/            跨平台校验与工具脚本（verify-skills.mjs / trace-check.mjs 等）
```

## 状态从哪看

`RFCS.md` 的 Status 列是唯一事实来源。任何时刻想知道进度，按 `workflow-status` 技能检查（跑 `node scripts/trace-check.mjs .` 并核对 `RFCS.md`；DSH 中可跑 `/workflow-status`）。

## 提交与推送

用户明确要求「提交」时，完成 `git commit` 后默认一并 `git push` 到当前分支对应的远端分支（除非用户明确说明只本地提交）；评审 subagent 仍严禁 `git commit` 与 `git push`。
