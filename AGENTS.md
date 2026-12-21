# Howl · Agent 协作契约

Howl 是在浏览器里与 AI 对战的狼人杀。所有会话遵守本文件。默认用 Codex 和 GPT-6.3 Astra 开发，游戏内的模型配置独立。

## 每次任务从哪里开始

1. 先读 [开发流程 §3 阶段表](docs/process/WORKFLOW.md#3-阶段总表)，核实本次阶段、允许修改的范围与退出条件。用 `git status --short --branch` 了解已有改动并保留它们。
2. 查 [RFC 索引](RFCS.md) §2 的 **Status** 和 §3 的**直接前置**，对照目标 RFC 的 `Depends on`。查当前问题所需的测试小节、冲突和最新评审轮次。编号顺序、直接后继、历史摘要或上次聊天都不能代替核对。
3. 在 Codex 中用自然语言或 `$howl-workflow`。按阶段把技能名代入 `.dsh/skills/<name>/SKILL.md`，从仓库根目录读全文再执行。若没有发现[路由入口](.agents/skills/howl-workflow/SKILL.md)，直接按路径读取。文档中的 `/xxx` 是技能名，Codex 无需安装同名斜杠命令。

| 任务 | 动作与停止点 |
|---|---|
| 查进度 | 按 `workflow-status` 跑 `node scripts/trace-check.mjs .`，逐份核实文档与代码。仅报告，不改状态 |
| 改玩法、行为或规格 | `manage-changes` 先只写评估，等用户逐项裁决 |
| 实现或返工 | `implement-rfc` 先交计划。获批后按测试计划实现并举证，通过后置 `Implemented`，主动发起独立评审 |
| 评审已实现的 RFC | 按[独立评审说明](docs/process/SUBAGENT-REVIEW.md) 交给新 subagent 执行 `review-rfc` |
| 维护开发流程和工具 | 先明确范围，改代码前取得批准并先写验证计划。只改开发工具时不迁移产品 RFC 状态，见[工具验证](docs/process/TOOLING-TESTS.md) |

## 硬规则

缺少前提就停在相应阶段并说明原因。只问需要产品负责人决定的问题。

1. **没有 `PRD.md` 不写产品代码，没有对应 RFC 不开工。** 讨论、调研、写文档不受限。
2. **前置必须全部是 `Implemented` 或 `Reviewed`。** `Changes requested`、`Spec changed` 不算。
3. **测试计划早于实现。** 先找到 [TEST-STRATEGY.md](TEST-STRATEGY.md) 对应该 RFC 的小节，按它写测试。缺失时先回到阶段 6。
4. **正式评审只在全新上下文的 subagent 里做。** 由主会话启动，禁止自审、继承实现对话或转发实现者的判断。Codex 提供 `fork_turns` 时必须显式传 `"none"`，覆盖固化技能的 `context: fork`。只给仓库和[评审输入](docs/process/REVIEW-PROMPT.md)。无法保证隔离时报告未评审，保留原状态。只有评审者可写评审结论。
5. **未获明确批准，不写代码。** 展示计划后等用户批准。持续模式、工具权限、自动批准命令都不能代替产品负责人同意。
6. **需求变化走 `manage-changes`。** 先写 `Decision: pending` 并停下。用户逐项决定前，不改其他产物。接受需求不等于批准实现计划。
7. **冲突不许静默裁决。** 权威顺序为 `PRD.md > FEATURES.md > RULES.md > RFC > 计划`。按哪份走、为什么，登记到 `RFCS.md` 的 `Open conflicts`。
8. **不修改 `.dsh/skills/` 下的任何文件。** 固化技能只从这里读取，去掉 `superpowers:` 前缀。禁止用个人副本替代。升级、未固化技能和 Antigravity / DSH 兼容映射见[开发流程 §9](docs/process/WORKFLOW.md#9-技能治理)。

## 向产品负责人提问

用牌桌白话，先讲这一局发生了什么。每个选项写清规则含义、玩家看到的效果和代价。类型、文件、RFC 编号只能放在括号里做锚点。一次最多三个问题，纯实现选择自己定，已裁决事项不重复问。见[示例](docs/process/ASK-USER.md)。

## 工程与验证

写代码前读 [RULES.md](RULES.md)。尤其注意以下边界。

- **ARCH-1 / ARCH-11**　`src/engine/` 不依赖 UI、网络或 DOM。遇到 §6 未裁决的规则分支必须抛错。
- **SEC-1 / SEC-5 / SEC-8**　密钥仅在服务端，禁止输出 `.env` 和真实密钥。对局视图由 `project(state, observerId)` 生成，禁止直接序列化完整状态。
- **AI-5**　复盘的 AI 推理只取结构化 `reason` 字段。依赖版本以 §2 为准，变更前核对注册表并登记。

命令在仓库根目录运行，路径含空格要加引号。macOS 和 Windows 共用 Node 与 pnpm。Windows PowerShell 5.1 分条执行并查 `$LASTEXITCODE`，勿用 `&&`、`||`。保持 LF。平台细节见[开发流程 §8](docs/process/WORKFLOW.md#8-跨平台约定)。

遵循 `RULES.md` §3、§7 和对应测试计划。改流程或配置还要跑 `node scripts/verify-skills.mjs` 与 `node scripts/trace-check.mjs .`。报告实跑结果，区分失败、未验证和通过。脚本通过不会自动改变阶段。

**本轮临时文件由创建者自动收尾，不另请用户审批。** 验证和评审副本默认用临时 Git 工作树。无论测试成败，先保存证据，再按[临时目录收尾](docs/process/WORKFLOW.md#临时目录收尾)核实归属并回收。遇到未知内容或他人改动就保留现场，禁止强删。

## 提交、评审与合并

**完成一项可独立验收的实质改进，必跑检查通过后，主会话主动提交并推送到当前工作分支，无需再等用户说“提交”。** 包括功能、修复、性能、回归测试、开发工具及改变实际工作方式的流程优化。长任务按成果分次同步。讨论、草稿、纯排版、未完成或验证不足的工作不自动提交。

从最新远端默认分支（本仓库为 `main`）创建短期任务分支。只纳入本次改动。任务完成后，主会话主动发起全新上下文的独立评审。必要验证通过、评审无阻塞且版本一致时，按[开发流程 §7](docs/process/WORKFLOW.md#7-分支与提交)**自动合入并推送默认分支**。确认远端已包含交付提交后，再清理本轮独占且未被推进的临时分支。换电脑时先同步默认分支再开新任务。

“先不提交”“只本地提交”“先别合并”“保留分支”等当次指令优先。需求裁决和实现计划仍须用户批准。评审 subagent 始终禁止提交、推送、合并或删除任务分支。
