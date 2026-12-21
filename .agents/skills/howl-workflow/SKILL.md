---
name: howl-workflow
description: 在 Howl 仓库查进度、评估需求变化、计划或实现 RFC、发起独立评审时使用。普通问答无需启动工作流。
---

从仓库根目录读取 `AGENTS.md` 与 `docs/process/WORKFLOW.md` 的阶段表。用 `RFCS.md` 核实目标和状态，按任务选定阶段。

- 查进度用 `workflow-status`，变更需求用 `manage-changes`。
- 做计划、实现和返工用 `implement-rfc`。没获用户明确批准时只交付计划。
- 正式评审按 `docs/process/SUBAGENT-REVIEW.md` 启动全新上下文，由评审者执行 `review-rfc`。

将阶段表中的技能名代入 `.dsh/skills/<name>/SKILL.md`，读取该文件全文并执行，参数取用户指定的 RFC 或需求。入口只负责定位仓库固化版，不调用个人同名技能。跨平台差异以项目约定为准。
