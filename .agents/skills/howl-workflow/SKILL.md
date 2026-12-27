---
name: howl-workflow
description: 在 Howl 仓库按明确要求做正式规划、变更登记、RFC 评审或查历史状态。普通开发直接按 AGENTS.md 实施。
---

先按 AGENTS.md 判断用户要讨论、实施还是正式工作。调用本入口、看到 RFC 编号或发现高风险，都不自动开启正式阶段。

- 只问、只查、只出方案时只读，回答后停。明确要求开发时由主会话直接做到可玩、验证和同步，按需查 docs/process/WORKFLOW.md。受委派者只处理交接范围。
- 定向复核直达 docs/process/SUBAGENT-REVIEW.md，按指定风险返回证据。
- 只有明确选择正式阶段时，按 docs/process/WORKFLOW.md §3 从仓库根读对应 .dsh/skills/<name>/SKILL.md 全文。全局正式进度用 `workflow-status`，状态依据见 RFCS.md。仅做所选工作，保留已有授权，不顺带实施或发布。
