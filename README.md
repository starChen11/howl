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

### 选择 AI

| 模式 | 启动方式 | 用的是什么 |
|---|---|---|
| **真实模型**（默认） | macOS/Linux：`cp .env.example .env`；Windows PowerShell：`Copy-Item .env.example .env`，填入 `DEEPSEEK_API_KEY`，再 `pnpm dev` | DeepSeek API，每个 AI 都在真推理；会产生费用 |
| **OpenAI Codex** | 在本机安装官方 Codex，用 ChatGPT 登录，确保能运行 `codex` | 每局一个本机 App Server，每个 AI 席位独立使用临时对话 |
| **Google Antigravity** | 在本机安装官方 agy，运行 `agy login` 完成登录 | 每个 AI 席位各用一个常驻的 agy 进程 |
| **脚本替身** | macOS/Linux：`HOWL_FAKE_AI=1 pnpm dev`；Windows PowerShell：`$env:HOWL_FAKE_AI='1'; pnpm dev` | 固定台词与规则动作，不调用决策模型。开启已配置的云端配音仍会调用语音服务 |

`.env` 会在启动时自动读取（`dev` 与 `start` 都带 `--env-file-if-exists`）。
未配置 DeepSeek 时，仍可选择本机已登录的客户端或离线演示。通过 `localhost` 或 `127.0.0.1` 打开游戏，点「开始一局」后选择本机模型和思考强度。本机登录使用对应服务的线上模型和账号额度。选择「离线演示」不会调用决策模型。以 `HOWL_FAKE_AI=1` 启动时只提供离线演示。

每局单独建立会话。各席只接收自己的可见信息，正常结算会关闭局内会话。复盘提问使用本局选定的模型，基于复盘记录单独生成，完成后释放。

### 制作九人 AI 对局视频

在本机打开首页右上角的「AI 对局剧场」，或在开发服务启动后直接打开[对局剧场](http://localhost:5173/?studio=1)。剧场与真人局分开运行。

1. **新建对局**。默认的「离线演示」使用脚本和字幕，不调用模型或配音。「真实模型」可以统一设置全员，也可以为每位角色分别选本机 Codex、agy 或已配置的 DeepSeek。选择胜利规则和是否制作日语配音后开始。
2. **等候制作**。模型按实际局势逐步行动，一直进行到身份揭晓、九轮赛后问答、全员票选与感言。没有玩家回合倒计时，也不附加应用层 token 上限。单次模型调用保留 15 分钟故障超时，服务商的额度和上下文限制仍然适用。真实制作会消耗所选服务的额度。片库会显示请求数、配音进度和仅有字幕的条数。
3. **打开本机片库**。可以关掉页面，制作时请保持本机服务运行。点击「停止制作」会中止本次任务，已产生的调用无法撤回。中断的任务不能续做。成片和配音保存在服务端用户目录 `~/.howl/studio` 下。请用同一浏览器、同一主机名返回，保留站点 Cookie。清除 Cookie 后将无法从原片库取回影片，重要视频请另行导出。
4. **选择视角并导出**。默认只看模型。切换视角时播放器暂停，定位到同一幕或随后可见的镜头。没有后续共同镜头时停在本段最后一幕。导出使用所选视角从开局到复盘的整片，复用生成好的日语录音，不再调用模型或配音。请用本机新版 Edge 或 Chrome，保持页面打开直到下载完成。优先导出 1080p MP4，浏览器不支持对应编码时尝试 WebM。

| 视角 | 结算前的身份和模型 | 局内私密内容 |
|---|---|---|
| 角色视角 | 只标出所选角色自己的身份、模型 | 她可见的夜间信息和她自己的关键心声 |
| 只看模型 | 九人模型全部可见，身份均隐藏 | 只看公开内容 |
| 只看身份 | 九人身份全部可见，模型均隐藏 | 夜间行动与狼队讨论 |
| 全部公开 | 九人身份和模型都可见 | 夜间行动与狼队讨论 |

公开发言中的报身份、试探和指认保留原话。结算统一揭晓身份，模型名称仍按所选视角显示。只有角色视角会在局内听见她当时的简短独白。揭晓后直接进入赛后问答，沿用局内发言卡。

警长归票前会单独提示当前警长。警长竞选和放逐投票按得票人汇集投票头像，警长的加权票与弃权分开标注。发言卡快速显示中文，读完后保留片刻再切换镜头。

### 背景音乐

白天讨论和投票播放《窗边的约定》，夜晚播放《星轨之下》，结算与复盘播放《散场以后》。三首原创器乐由 OpenAI Sound 生成，随游戏提供。昼夜切换时曲目交叉淡入淡出，角色开口时音乐自动减弱。播放和导出都在本机完成，无需额外的音乐服务。

- 对局中按 Esc，进入「设置」调整「背景音乐」。默认开启，音量为 32%，浏览器会记住选择。关闭「语音播报」会将本局声音一起静音。复盘菜单可以单独开关配乐。
- 剧场画面下方可调整同一组选项。「静音」仅影响试听。导出使用点下「导出视频」时的配乐开关和音量。想保留纯人声就关闭「背景音乐」，只有字幕的影片也能单独配乐。

### 断线与继续游戏

对局页每 10 秒发送心跳。从最后一次有效心跳起，满 30 秒暂停推进和玩家倒计时，满 5 分钟仍未重连就终止本局并释放会话。在同一浏览器、同一地址的首页点击「继续游戏」可恢复，停在首页不会延长保留时间。对局保存在服务端内存中，重启服务后无法恢复。

确认「退出本局」或成功新建一局会结束之前的未完成对局，不计胜负，也不生成结算复盘。

### 中文台词与日语配音

角色的性格、说话节奏、受质疑时的反应和赛后交流习惯随角色固定。每局仍会重新分配身份、座位和打法。角色会接续本局发生的事，不读取以往私人对局。中文、日语口语稿与演绎提示同轮生成，日语校验失败时保留中文，不额外请求翻译。

游戏菜单里的「语音播报」控制播放。九位角色沿用日语合录的定稿声线，每局随立绘换座位，赛后仍是同一个声音。真人自己的话不播。模型在原来的发言请求里同时给出中文和简短日语，界面、后续决策和复盘只用中文。双语发言的模型输出与超时预算是原来的三倍，仍受阶段剩余时间限制。静音不请求合成，生成双稿仍可能增加模型用量。

火山 Seed TTS 3.0 沿用 `VOLC_TTS_API_KEY`、`VOLC_TTS_VOICE_IDS` 和内置声线包。保留十个互异槽位的原顺序，第一槽用于桃奈，其余角色使用各自的预设音色。未配置、缺稿、校验或播放失败时，正式模型对局保留文字并放行。脚本演示的固定台词自带日语稿，云端未配置时可用浏览器语音。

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

直接说希望改完能怎么玩。默认一个 Agent 负责到可试用、验证和回退，日常不用建 RFC 或另约评审。

| 发给 Codex 的话 | 应该看到什么 |
|---|---|
| “手机菜单里的规则看不全，帮我修好。” | 直接修并在相应尺寸操作，确认能读完、能正常关菜单 |
| “如果换一种平票规则会怎样？先别改。” | 只说明影响和取舍 |
| “按刚才定的方案做，先别合并。” | 直接完成并验证，停在工作分支 |
| “独立看看关闭菜单会不会把遗言发出去。” | 全新上下文只查这个风险，直接返回结果 |
| “对 RFC-012 做正式阶段 8 评审。” | 先查状态。只有 `Implemented` 才能进入阶段 8，若已是 `Reviewed` 就说明现状，不重复写报告 |

[AGENTS.md](AGENTS.md) 是日常入口。[开发流程](docs/process/WORKFLOW.md)说明如何选择验证、复核与正式工作。项目配置关闭 Codex 记忆，已打开的对话仍保留历史。换会话按需核对当前文件、授权与差异。

实质成果验证后，主会话会[提交并同步工作分支](docs/process/WORKFLOW.md#7-分支与提交)，任务完成后自动合入远端默认分支 `main`、核实并收回本次临时分支。讨论、草稿和纯排版不会触发。可指定“先不提交”“只本地提交”“先别合并”或“保留分支”。

明确指定正式阶段或查询全局 RFC 进度时，可用 [`$howl-workflow`](.agents/skills/howl-workflow/SKILL.md) 定位对应技能。各运行时共用[固化技能](docs/process/SKILLS.lock.json)，见[技能治理](docs/process/WORKFLOW.md#9-技能治理)。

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

普通修改按[实际影响](docs/process/WORKFLOW.md#6-每个阶段的完成定义dod)验证。需要完整检查时在仓库根按下列命令执行，无需创建 `.env`。不要与占用同一端口或写入 `dist/` 的服务并行，避免中断用户正在进行的对局。

```text
node scripts/verify-skills.mjs
node scripts/trace-check.mjs .
pnpm verify
```

前两项只需 Node。`pnpm verify` 先执行 `pnpm test`，其中包括组件测试、并行的类型与静态和格式检查、带引擎覆盖率的单元测试、全新构建和服务启动检查。随后用这次构建测首屏，最后在脚本 AI 环境重新构建并执行 `pnpm test:e2e`。中途改动源码或配置后请重新运行。

只查某一项时，仍可单独执行 `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build` 或 `pnpm test:perf`。`pnpm test:e2e` 和兼容入口 `pnpm test:e2e:all` 都只在本机 Google Chrome 运行同一套完整用例，任选其一。独立页面可并行，真实朗读与限时操作按锁调度。排查问题可用 `pnpm test:e2e --workers=1`。

`pnpm test:e2e --list` 仅列清单。Playwright 项目名沿用 `chromium`，例如 `pnpm test:e2e --project=chromium voice-tts.spec.ts` 只跑音频专项。排查命令问题见[工具验证计划](docs/process/TOOLING-TESTS.md)。

