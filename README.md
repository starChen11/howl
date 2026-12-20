# Howl

在浏览器里与 AI 对战的狼人杀。

## 关于名字

Howl 是狼在夜里的长嚎，也是玩家在白天的"喊话"——两个词义正好对应狼人杀的昼夜两套规则。四个字母，好记，也好放进 URL。

## 项目状态与规格

README 只保留**启动、操作、排障**这类需要直接看的说明。项目进度和会不断变化的规格不在 README 里重复，统一看权威文档：

| 想了解 | 权威文档 |
|---|---|
| 产品需求与决策 | [`PRD.md`](PRD.md) |
| 功能清单与优先级 | [`FEATURES.md`](FEATURES.md) |
| 工程规则、规则裁决 | [`RULES.md`](RULES.md) |
| RFC 列表、实现/评审状态 | [`RFCS.md`](RFCS.md) |
| 每个 RFC 的测试计划 | [`TEST-STRATEGY.md`](TEST-STRATEGY.md) |

当前代码包含：共享契约、纯函数事件流引擎、Fastify 服务端、LLM 编排与投影、React 对局界面、警长竞选、遗言、复盘和赛后拷问。具体完成到哪一步以 [`RFCS.md`](RFCS.md) 为准。

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm test       # 单元 + 客户端 + meta
pnpm test:e2e   # Playwright 端到端
```

### 两种 AI 模式

| 模式 | 启动方式 | 用的是什么 |
|---|---|---|
| **真实模型**（默认） | macOS/Linux：`cp .env.example .env`；Windows PowerShell：`Copy-Item .env.example .env`，填入 `DEEPSEEK_API_KEY`，再 `pnpm dev` | DeepSeek API，每个 AI 都在真推理；会产生费用 |
| **脚本替身** | macOS/Linux：`HOWL_FAKE_AI=1 pnpm dev`；Windows PowerShell：`$env:HOWL_FAKE_AI='1'; pnpm dev` | 固定台词与规则动作，不花钱，适合先看界面 |

`.env` 会在启动时自动读取（`dev` 与 `start` 都带 `--env-file-if-exists`）。
没有 key 且没有开替身时，服务端会**直接退出并给出上面两种启动方式**，而不是起来后卡在对局中。

### 以固定身份开局（测试用）

对局 URL 支持两个查询参数：

| 参数 | 作用 |
|---|---|
| `seed` | 固定发牌种子；同一 seed + 同一玩家座位，身份和狼队友固定 |
| `seat` | 玩家坐几号（1–9）；省略时由服务端决定 |

以下 URL 的身份与狼队友固定；前五条让**玩家坐 1 号**，最后一条专门让玩家坐 9 号当预言家。这些种子在**脚本替身**下验证过首夜存活，真实模型的狼刀目标可能不同：

| 身份 | URL |
|---|---|
| 村民 | <http://localhost:5173/?seed=1&seat=1> |
| 狼人 | <http://localhost:5173/?seed=3&seat=1> |
| 预言家 | <http://localhost:5173/?seed=12&seat=1> |
| 女巫 | <http://localhost:5173/?seed=31&seat=1> |
| 猎人 | <http://localhost:5173/?seed=11&seat=1> |
| 9 号预言家 | <http://localhost:5173/?seed=18&seat=9> |

说明：

- 身份和狼队友由 seed + seat 固定；**AI 的发言、投票和狼刀目标在真实模型下不会完全复现**。想复现完全相同的整局行为，用脚本替身：`HOWL_FAKE_AI=1 pnpm dev`。
- `seat` 不写时服务端会选一个座位；上表除 9 号预言家用 `seat=9` 外，其余都显式写了 `seat=1`。
- 换 `seed` 会换身份/队友；要测“同一身份、不同发言”时保留 seed、换模型或改 prompt 即可。
- `seed` 固定的是**整局身份表**：同一 seed 下所有座位身份都不变。上表里 `seed=1` 和 `seed=3` 恰好都让 7 号是预言家；这不是代码写死，而是这两个 seed 的确定性发牌结果。
- 想要每局随机身份，直接打开不带 `seed` 的页面（例如 <http://localhost:5173/>），服务端会生成随机 seed。

批量跑真实模型（会产生费用，先看清局数）：

```bash
DEEPSEEK_API_KEY=sk-... pnpm selfplay --games=10 --seed=42 --out=./reports
```

## 诊断日志

每局会在本地 `logs/games/<gameId>.jsonl` 写一份 JSONL 诊断记录（默认开启，测试环境关闭）：

- `action`：每次提交的动作、席位、阶段、版本；
- `rejected`：被拒绝的动作与错误码；
- `events`：服务端实际写入的事件流（含 payload）；
- `llm-prompt`：每次 AI 调用实际看到的 system/user 消息。

请求失败或 AI“理解错局面”时，优先查这里：

```bash
ls -lt logs/games | head
tail -n 20 logs/games/<gameId>.jsonl
```

Windows PowerShell 等价命令：

```powershell
Get-ChildItem logs/games | Sort-Object LastWriteTime -Descending | Select-Object -First 10
Get-Content logs/games/<gameId>.jsonl -Tail 20
```

用 `HOWL_DIAGNOSTICS=0` 关闭，`HOWL_DIAGNOSTICS=1` 在测试环境强制开启。日志只落本地，不发送到网络，也不包含 API key。

## 怎么参与开发

本项目由人和 AI agent 协作完成，**同时兼容 Antigravity 与 DeepSeek Harness（DSH）**，流程与工具已固定在仓库内，不依赖个人环境。

| 先读 | 内容 |
|------|------|
| [`AGENTS.md`](AGENTS.md) | 硬规则：阶段门禁、技能来源、跨平台约定（每个会话自动加载） |
| [`docs/process/WORKFLOW.md`](docs/process/WORKFLOW.md) | 完整流程：9 个阶段、RFC 状态机、完成定义、技能治理 |
| [`docs/process/SKILLS.lock.json`](docs/process/SKILLS.lock.json) | 21 个固化技能的版本与校验和 |
| [`.agents/skills.json`](.agents/skills.json) | Antigravity 技能挂载配置（直接引用 `.dsh/skills/`，零重复拷贝） |
| [`.agents/plugins/howl-workflow/plugin.json`](.agents/plugins/howl-workflow/plugin.json) | Antigravity 专用评审 subagent（`rfc-reviewer`） |

用 **DSH** 打开本仓库后，`.dsh/skills/` 会自动生效并覆盖个人同名技能；用 **Antigravity** 打开本仓库后，`.agents/skills.json` 与 `.agents/plugins/howl-workflow/` 会自动挂载同一套 21 个技能与 `rfc-reviewer` 评审 subagent。

常用校验与进度命令（macOS / Windows 通用，零 Python 依赖）：

```bash
node scripts/verify-skills.mjs     # 校验 21 个固化技能 lock 与 .agents/ 桥接配置
node scripts/trace-check.mjs .     # 检查 PRD/FEATURES/RULES/RFC/review 可追踪性
```

随时查看全局进度：按 `workflow-status` 技能检查（DSH 中可跑 `/workflow-status`）。

