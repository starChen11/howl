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

在仓库根目录执行。首次运行和完整测试的依赖见[开发与测试环境](#开发与测试环境)。

```bash
pnpm install --frozen-lockfile
pnpm dev        # http://localhost:5173
pnpm test       # 单元 + 客户端 + meta
pnpm verify     # 完整检查、首屏性能和 Chrome 端到端
pnpm test:e2e   # Playwright 使用本机 Google Chrome 跑完整端到端测试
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

### 在 Codex 里开始

用 Codex 打开仓库根目录。检查 [项目配置](.codex/config.toml) 后，在你信任的项目中新建会话。确认模型选择器显示 **GPT-6.3 Astra**。CLI 也可用 `codex -m gpt-6.3-astra` 启动，实际可用性取决于账号和工作区。开发模型与牌局中的 DeepSeek 分开配置。

可以直接说下面这些话，也可以用 [`$howl-workflow`](.agents/skills/howl-workflow/SKILL.md) 指定仓库工作流。

| 想做的事 | 发给 Codex 的话 | 应该看到什么 |
|---|---|---|
| 接手项目 | “查一下哪些功能做完了，哪些还没独立验过。先不改文件。” | 对照当前状态、测试证据和最后一轮评审的进度报告 |
| 调整玩法 | “我想让平票时换一种投法。先评估会影响哪些局面，等我逐条决定。” | 变更评估，尚未改玩法 |
| 做一项实现 | “为我指定的这项功能出计划，先列出要我确认的场景。” | 核对前置与测试计划，等明确批准再写代码 |
| 评审已实现的功能 | “启动全新上下文的独立评审，核对这项功能的每条验收标准。” | 评审者自己跑验证并追加评审记录，主会话核验证据 |

新任务开新会话，按 [AGENTS.md](AGENTS.md) 和 [开发流程](docs/process/WORKFLOW.md) 从仓库恢复上下文。项目配置关闭 Codex 记忆，不会清除已打开的对话。独立评审还要求隔离对话与探针副本，详见[评审说明](docs/process/SUBAGENT-REVIEW.md)。

一项实质改进验证通过后，Codex 会[提交并同步工作分支](docs/process/WORKFLOW.md#7-分支与提交)。任务完成并通过独立评审后，主会话会自动合入远端默认分支 `main`，核实结果，再收回本次临时分支。讨论、草稿和纯排版不会触发。可以随时说明“先不提交”“只本地提交”“先别合并”或“保留分支”。

若技能菜单没有列出入口，直接让 Codex 读取 `AGENTS.md` 并按路径执行对应技能。Codex、Antigravity 和 DSH 共用 [21 个固化技能](docs/process/SKILLS.lock.json)。运行时差异见[技能治理](docs/process/WORKFLOW.md#9-技能治理)。

### 换电脑接手

新电脑正常克隆仓库即可取得已合并的流程、技能和 Codex 配置。已有副本先运行 `git status --short --branch`，确认工作区干净且没有未同步的本地提交，再依次执行 `git switch main` 和 `git pull --ff-only origin main`。如有改动或分叉，先保留现状，别重置覆盖。想继续尚未合并的任务，使用交付记录中的工作分支。

同步后，运行 `node scripts/verify-skills.mjs` 并在信任的仓库根目录新建 Codex 会话。项目配置随 Git 同步。账号登录、项目信任、推理档位和本机工具仍由每台电脑分别管理。

### 开发与测试环境

| 范围 | 准备工作 |
|---|---|
| 工程 | Git 检出的仓库、Node.js ≥ 22.13.0、pnpm 10.33.0。根目录运行 `pnpm install --frozen-lockfile`，版本见 [RULES.md §2](RULES.md) |
| Playwright | 安装本机 Google Chrome。端到端和首屏性能测试均使用 `channel: 'chrome'`，无需另行下载其他浏览器 |
| 完整 `pnpm test` | meta 包含[离线声线导入测试](tests/meta/voice-pack-import.test.ts)，要求 Python 3 和同一套 FFmpeg 的 `ffmpeg` / `ffprobe` 在 PATH，支持 MP3（libmp3lame）和 AAC。测试使用替身转写，不需要下载语音模型 |
| Python 选择 | Windows 默认 `py -3`，macOS 默认 `python3`。也可给当前终端的 `HOWL_PYTHON` 指定解释器可执行文件的绝对路径，不带参数 |

### 无密钥的本机检查

完整检查从仓库根目录依次执行，不必创建 `.env`。已评审功能的局部维护可按[影响范围](docs/process/WORKFLOW.md#局部维护)验证，先查原契约与实际入口。先关闭占用测试端口的本项目开发服务。完整检查会自行安排并行任务，运行时不要另开会写入同一份 `dist/` 或占用测试端口的命令。

```text
node scripts/verify-skills.mjs
node scripts/trace-check.mjs .
pnpm verify
```

前两项只需 Node。`pnpm verify` 先执行 `pnpm test`，其中包括组件测试、并行的类型与静态和格式检查、带引擎覆盖率的单元测试、全新构建和服务启动检查。随后用这次构建测首屏，最后在脚本 AI 环境重新构建并执行 `pnpm test:e2e`。中途改动源码或配置后请重新运行。

只查某一项时，仍可单独执行 `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build` 或 `pnpm test:perf`。`pnpm test:e2e` 和兼容入口 `pnpm test:e2e:all` 都只在本机 Google Chrome 运行同一套完整用例，任选其一。独立页面可并行，真实朗读与限时操作按锁调度。排查问题可用 `pnpm test:e2e --workers=1`。

`pnpm test:e2e --list` 仅列清单。Playwright 项目名沿用 `chromium`，例如 `pnpm test:e2e --project=chromium voice-tts.spec.ts` 只跑音频专项。排查命令问题见[工具验证计划](docs/process/TOOLING-TESTS.md)。

