# 用 subagent 跑评审：调用方式与等待策略

> 本文件记录**怎么起一次评审**、**怎么等待**、**拿到结论后怎么验证**（Antigravity 优先，兼容 DSH）。
> 评审的**输入规范**在 [`REVIEW-PROMPT.md`](REVIEW-PROMPT.md)；本文件只管**调用**。
> 实测基线数据来自 2026-11-18 的第一次真实使用（RFC-004 Round 1）。

---

## 1. 提示词：两行就够

subagent **不是**空白上下文：它能看到项目技能（Antigravity 经 `.agents/skills.json` 挂载、DSH 原生加载 `.dsh/skills/`，均含 `review-rfc`）与 `AGENTS.md`（自动注入）。所以不需要在提示词里复述流程、约束或交付物——那是**重复**，而且一旦与 `SKILL.md` 不一致，评审者就不知道该听谁的。

**标准写法**（Antigravity 与 DSH 通用）：

```text
按 review-rfc 技能评审 RFC-004（Round N），先读 .dsh/skills/review-rfc/SKILL.md 与 docs/process/REVIEW-PROMPT.md。
不要 git commit；变异探针改过的代码必须恢复。
```

- 第一行：**指针**。指明目标 RFC、轮次以及入口文件（兼容不识别 `/review-rfc` 斜杠命令的运行时）。
- 第二行：**项目约定**，技能正文里没有的两条（评审者不提交、探针必须回滚）。

### 只有这些情况才加内容

| 情况 | 加什么 | 为什么 |
|---|---|---|
| 要指定模型/推理强度 | 见 §2（Antigravity）或 §5（DSH）的参数写法 | 不是提示词能表达的 |
| 上一轮有**未关闭的阻塞项** | 一行：「Round N-1 的 B1/B2 必须复核，不要重查已关闭项」 | 技能是按单轮写的，跨轮次的重点需要点名 |
| 目标不是标准评审（例如只查某个面向） | 一句话说明范围 | 技能默认全覆盖 |

**不要**把 `REVIEW-PROMPT.md` 的内容抄进提示词——评审者会自己读它（技能正文与 `rfc-reviewer.md` 都指向它）。

### 反例（不要学）

- ❌ 逐条列出「必须做的四件事」→ 与技能正文重复，且容易漂移
- ❌ 复述「只改文档、不改 src」→ 技能与 `AGENTS.md` 都有

---

## 2. Antigravity 调用与等待（推荐）

本仓库通过 [`.agents/plugins/howl-workflow/agents/rfc-reviewer.md`](../../.agents/plugins/howl-workflow/agents/rfc-reviewer.md) 提供了专用评审 subagent（具备读写与命令执行权限，禁止 `git commit`）。

```text
invoke_subagent({
  TypeName: "rfc-reviewer",       // 插件不可用时，仅在执行阶段退回 "self"；禁止使用只读 "research"
  Role: "RFC-004 Round 2 Reviewer",
  Model: "pro",                   // 有条件时优先选更强或不同模型；否则用 "inherit" 或用户指定模型
  Workspace: "inherit",
  Prompt: "按 review-rfc 技能评审 RFC-004（Round 2），先读 .dsh/skills/review-rfc/SKILL.md 与 docs/process/REVIEW-PROMPT.md。\n不要 git commit；变异探针改过的代码必须恢复。"
})
```

### 响应式等待（禁止轮询）

- 调用 `invoke_subagent` 后，**结束本轮工具调用，等待系统自动唤醒**。
- **不要**循环轮询状态，**不要**调 `wait_agent`（那是 DSH 专属工具），**不要**用 shell `sleep` 等待。
- **不要**在评审中途 kill 重开：kill 会丢弃已完成的探针，而且新起的 subagent 不知道前一个做到哪。
- 收到评审结论后，如果某条 finding 缺少证据，用 `send_message` 发给同一个评审 `conversationId` 追问，不要另起新评审。
- 仅在需要确认存活状态时调 `manage_subagents(Action="list")`，或用只读命令 `git status --porcelain` 查看是否在跑探针。

---

## 3. 拿到结论后：先验证据，再动手

评审者的结论是**待核实的输入**，不是终审。按顺序抽查：

1. **门禁输出**是不是它自己跑的（贴了真实输出 vs 只说"全绿"）；
2. **阻塞项能不能复现**：自己跑一遍它给的复现路径（RFC-004 的 C-31 我就是这么确认的）；
3. **探针结果是否双向**：它说"改回去会红"，至少挑一条自己试；
4. **它自己承认的"没验证"部分**——那些地方要当作未验证，而不是"应该没问题"。

第一次使用（RFC-004 Round 1）的实际表现，可作参考基线：六条门禁实跑、10 条探针（其中 3 条**不红**并如实报告）、200 种子 fuzz、两个只读探针；找到 2 个不在 AC 覆盖面上的阻塞项，其中一个是实现者自己漏掉的信息泄漏。

---

## 4. 已知会失败的地方

| 现象 | 原因 | 处理 |
|---|---|---|
| Antigravity 里评审者无法跑测试或改探针 | 误用了只读的 `TypeName: "research"`，或在未退出 Plan Mode 时误用 `"self"` | 改用 `TypeName: "rfc-reviewer"`（插件 `.agents/plugins/howl-workflow/`），或确保处于可执行阶段再用 `"self"` |
| Antigravity 里卡在轮询或提前 kill 掉评审 | 沿用了 DSH 的 `wait_agent` 思维或 10 分钟超时强杀 | 改为响应式唤醒（完整评审实测约 20 分钟），结束后再校验 |
| DSH 里直接传 `reasoning_effort` 报错「requires both `provider` and `model`」 | 该字段不能单独使用 | 三个一起传：`provider` + `model` + `reasoning_effort`（见 §5） |
| 评审者不加载技能，自己发明评审流程 | 提示词没给明确入口 | 用 §1 的标准写法，显式写出 `.dsh/skills/review-rfc/SKILL.md` 与 `docs/process/REVIEW-PROMPT.md` |
| 它在 `git status` 里留下探针改动 | 忘了回滚 | 提示词第二行就是这条约定；拿到结论后先看 `git status` |
| 结论全是"通过"，没有一条 finding | 可能没做探针 | 追问「你改了哪几处代码、哪条测试变红」；答不出就重跑 |

---

## 5. DSH 兼容写法（仅 DSH 环境）

在 DSH 成员环境下，沿用原 `subagent` 调用与 `wait_agent` 等待节奏（完整评审实测约 20 分钟，单轮 `wait_agent(900000)` 最多三轮，超时不等于失败，不要 kill 重开）：

```ts
subagent({
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  reasoning_effort: 'max',      // 评审用 max；实现会话是默认档 high
  description: 'RFC-004 Round 2 review',
  prompt: '按 /review-rfc 004 执行（Round 2）。\n不要 git commit；变异探针改过的代码必须恢复。',
})
```

`reasoning_effort` 与实现会话不同档，是 DSH 单模型下这条流程的独立性来源（见 `REVIEW-PROMPT.md` §8.1）。

---

## 6. 什么时候**不要**用 subagent

- 需求裁决、规则冲突取舍 → 那是用户的事，不是评审者的事；
- 修复阶段 → subagent 只评审，修由实现会话做（它在提示词里被禁止改 `src/`）；
- 需要看到中间过程的调试 → subagent 只回最终结论，中间步骤看不到。
