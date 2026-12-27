---
name: howl-workflow
description: 在 Howl 仓库查进度、评估需求变化、计划或实现 RFC、发起独立评审时使用。普通问答无需启动工作流。
---

按 AGENTS.md 先分角色。调查和受委派开发只按 docs/process/WORKFLOW.md §2 交接，不重复启动整批阶段。正式评审按 docs/process/SUBAGENT-REVIEW.md 独立取证。

主会话每批读 docs/process/WORKFLOW.md 阶段表。产品任务核对 RFCS.md §2、§3 和流程 §5 所需证据。先按实际影响分流。已 Reviewed 且不改变契约、无未结事项、范围可验证的局部维护直接执行流程 §3「局部维护」、docs/process/SUBAGENT-REVIEW.md「局部独立复核」及 §7。发现高风险、未评审、需求变化或影响不明回到对应正式阶段。正式阶段从仓库根目录读对应 `.dsh/skills/<name>/SKILL.md` 全文，禁止个人副本。

- 全局进度用 `workflow-status`，变更用 `manage-changes`，正式计划及开发用 `implement-rfc`。按流程 §4「按批交付」合并同次操作，一次呈交计划。未批准的部分只交计划，已批准的同范围修正按原计划继续。
- 正式阶段发生失败先查共同原因。稳定后按流程 §6、§7 集中验收、发布并发起独立评审。正式产品用 `review-rfc`，非产品维护按 docs/process/TOOLING-TESTS.md。通过后核实版本、合入默认分支并清理。
