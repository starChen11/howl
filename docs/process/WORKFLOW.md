# Howl 开发流程

[AGENTS.md](../../AGENTS.md) 是日常入口。工作目标是让用户尽早亲手玩到本次改动。按需查[验证](#6-每个阶段的完成定义dod)和[交付](#7-分支与提交)。§3–5 仅供明确委托的正式工作。

## 1. 适用对象

### Codex 新会话

默认开发环境为 Codex + GPT-6.3 Astra。仅新环境或配置变化时核对[项目配置](../../.codex/config.toml)、项目信任与实际模型，推理档位沿用当前设置。游戏模型独立。项目关闭记忆，不会清除已打开的对话。宿主权限与用户当次限制始终有效。

### 日常开发

先判断要交付什么。只要求调查、方案或评估时按问题查原文，答完停止，不搭环境、写文件或启动正式阶段。接受想法、谈论某个方案本身不授权实施。用户明确说做、改、修或已批准实施，就在该范围直接完成，无须再请示计划、实现方法和同因返工。

- 从用户能看到或操作的入口出发，只查相关源码、[规则](../../RULES.md)、原规格和测试。已有 RFC 与评审可帮助定位。旧交接中的待办、审批要求或里程碑只描述当时任务。无需以 RFC 存在、前置状态、测试计划或独立签字作为日常开工条件。
- 大改先打通一条实际路径，尽早提供试用方式。它是中间结果，按原授权继续做完，不等待新一轮确认。未完成的草稿不自动发布。
- 默认沿用当前模式，在负责的边界校验。异步等待后状态可能改变就重读，已提交的决定不重复执行。没有具体调用者或可达故障，就不加兼容层、重试或长期用例。对受支持的旧数据保住原始事实，证据不足不虚构归属。
- 原要求有冲突时按 PRD > FEATURES > RULES > RFC > 计划追溯有效裁决。只有无法自行判定的产品取舍、扩大授权、费用或不可逆后果才用[牌桌白话](ASK-USER.md)问一次。只暂停受影响部分。用户明确要求改变玩法时同步必要的现行依据，保留历史。不擅改目标、契约或旧验收结果。

## 2. 角色

主会话负责目标、授权、整合与 Git 交付。默认自己实现和验证。只有独立查漏能覆盖重要盲点或用户要求时才发起[独立复核](SUBAGENT-REVIEW.md)。自测不冒充独立意见。

### 局部任务交接

只有用户要求或独立并行工作足以抵消交接成本时再拆分。Star 默认不用。派发前核实宿主权限、允许提供的材料、服务和费用上限，不把源码、私有日志或对话发给未获准的服务。

- 交接只用现有任务描述，给目标、角色、版本、必要原文和读写范围。执行者另知授权和不变项。按实际差异核对输入，不能确定版本或授权只调查。共享状态和同一文件仅一个写入者。
- 受委派者只做本项，不另起阶段、审批或发布。返回差异、实际命中及缺口。能由原执行者补证就原地继续，使用完成通知或等待，避免轮询。正式独立评审只传[中立输入](SUBAGENT-REVIEW.md#1-启动前)。

## 3. 阶段总表

**仅用户明确指定正式规划、某个正式阶段、全局 RFC 进度或具名阶段技能时**，读对应的 `.dsh/skills/<name>/SKILL.md` 全文。仅完成所选范围。仅提到编号、提出新功能、改动较大、检查失败或调用路由技能都不自动选用正式阶段。只问某项现状时直接查该项。明确要求全局正式进度才用 `workflow-status`，只读不改状态。

| # | 阶段 | 命令 / 技能 | 产物 | 进入条件 | 退出条件 |
|---|------|------|------|----------|----------|
| 1 | 产品需求 | `/create-prd` | `PRD.md` | 无 | 用户确认 PRD 内容与 Open Questions |
| 2 | 需求校验 | `/verify-prd` | `PRD.md`(改) + `PRD-REVIEW.md` | `PRD.md` | 所有 High-impact 缺口已关闭或标 `(assumption)` |
| 3 | 功能清单 | `/extract-features` | `FEATURES.md` | `PRD.md` | 每条需求都有功能或者明确 Won't |
| 4 | 工程规则 | `/generate-rules` | `RULES.md` | `FEATURES.md` | 依赖版本已核对，规则 ID 可引用 |
| 5 | 拆分 RFC | `/generate-rfcs` | `RFCs/` + `RFCS.md` | `RULES.md` | 每个 Must Have 功能落在某个 RFC；cold read 完成 |
| 6 | 测试策略 | `/test-strategy` | `TEST-STRATEGY.md` | `RFCS.md` | 每个 RFC 都有测试小节 |
| 7 | 实现 | `/implement-rfc <id>` | 代码 + RFC 状态 | 有 PRD、目标 RFC 和测试小节，前置均为 `Implemented` 或 `Reviewed` | 先获批准再实现，实跑验证、逐条演示后置 `Implemented` |
| 8 | 评审 | `/review-rfc <id>` | `reviews/REVIEW-RFC-<id>.md` | 状态为 `Implemented`，评审上下文独立 | 必跑项已验证且无阻塞才置 `Reviewed`，有阻塞置 `Changes requested` |
| 9 | 变更 | `/manage-changes` | `changes/CHANGE-REQUEST-<nnn>.md` | 明确委托正式变更登记 | 用户逐条决定，获接受的变更同步所有受影响产物，提交另按 §7 |

阶段 1–6 是建档工具，不要求项目从头再走。正式实现才核对 §5 和测试计划，缺失时先补齐。正式实施包含约定的验收与阶段 8。仅委托规划、变更评估或评审不附带开发与发布权限。

### 局部维护

日常维护与开发共用 §1、§6、§7。新功能、功能返工和已评审功能的小修均按当前目标和实际影响判断。正式记录只代表当时的范围与版本。

## 4. 各阶段细则

### 阶段 1 · `/create-prd`

- 交互式访谈，不猜需求。用户答不上来的，标 `(assumption)` 放进 `## Open Questions`。
- PRD 必须含 **Product Type** 段（web app / game / …）。后续每个阶段靠它决定该做哪些检查，缺了就会被重新分类，产生不一致。
- **PRD 里写下的猜测会成为最高权威**，被后面所有阶段继承。所以宁可留空并标假设，也不要写成结论。

### 阶段 2 · `/verify-prd`

- 产出 `PRD-REVIEW.md`（缺口、建议、评分、每处改动的原因）并就地改进 `PRD.md`。
- High-impact 缺口先问用户，问不到才记为 `(assumption)`。
- 后续阶段遇到 `PRD-REVIEW.md` 必须读：其中每条 High-impact 结论要么落进功能/验收标准，要么明确 deferred。

### 阶段 3 · `/extract-features`

- 功能 ID 永久：`F1`、`F2`……只增不改，删除标 `[REMOVED]`，不复用编号。
- 优先级用 MoSCoW。每个 Must Have 后续必须落在某个 RFC 里。

### 阶段 4 · `/generate-rules`

- 规则 ID 永久、按类别编号（`ARCH-1`、`SEC-2`……），同样只增不删。
- 依赖版本必须**核对注册表**，不能凭记忆写版本号。
- `AGENTS.md` 是规则进上下文的通道：RULES.md 定稿后，在本文件与 `AGENTS.md` 之间建立引用，不要各写一份。

### 阶段 5 · `/generate-rfcs`

RFC 文件命名 `RFCs/RFC-001-Short-Title.md`，标题下四行固定格式（工具依赖它做追踪）：

```
**Features**: F3, F7
**Depends on**: RFC-001, RFC-002   (或 none)
**Rules**: ARCH-1, SEC-2
**Complexity**: Low | Medium | High
```

- 新编号按依赖顺序追加。实际开工必须核对前置，历史越号依赖按已记录的裁决执行（例如 C-40）。
- `RFCS.md` 维护 Status 列 + 依赖表 + `## Open conflicts`。
- 每个 RFC 的验收标准要能被测试观测；超过约 15 条就拆 RFC。
- 写完做 **cold read**：让只有 PRD/FEATURES/RULES/该 RFC 及其前置的读者回答"要猜什么才能实现"。优先用独立 subagent 跑。
- 判重：已有 RFC 且状态超过 `Not started` 的，不重编号、不重写、不删除。

### 阶段 6 · `/test-strategy`

- `TEST-STRATEGY.md` **按 RFC 分节**，标题必须是 `## RFC-[ID]: [title]`，这是 7/8 阶段找测试计划的锚点。
- 不按测试类型分节（"安全测试"这种章节在实现时没人读）。
- 一个计划项如果实现中证明是错的：说明原因并在 RFC 的 `## Implementation Notes` 记为偏差，不许悄悄换测别的。

### 阶段 7 · `/implement-rfc <id>`

正式实施先核对 §5、原规格、测试小节和未结问题。把范围、文件、取舍和验收方法放在同一份计划里。只提出仍待决定的相关问题，已有明确批准即沿用。未获批准只交计划。获批后置 `In progress`，先用失败例和正常对照定位，完成后按 §6 验证并记录实施、差异、偏离和未验证项。不得静默绕过规则。符合正式阶段条件后置 `Implemented`，进入阶段 8。

#### 按批交付

同一次可独立验收的操作共用计划和任务分支。各 RFC 核实自己的前置与验收。同范围修正按原授权处理，不因多轮改动重复提案。仅按文件相同不能推断有共同原因。

### 阶段 8 · `/review-rfc <id>`

主会话按[正式评审输入](REVIEW-PROMPT.md)发起全新上下文独立评审。评审者核实本版证据，按各自结果更新报告与状态。已知阻塞优先验证，先补证再判断。阶段要求只约束所选的正式交付。

### 阶段 9 · `/manage-changes`

- 只讨论或要口头评估时不写文件。受托正式登记时先写评估，尚未裁决的条目标 `Decision: pending`，等待对应决定。已有明确裁决按原记录执行。
- 评估要查：是否违反 `RULES.md`（引规则 ID）、是否推翻 PRD 的 Decisions 或历史 change request。
- 在变更记录和 PRD Decisions 记录逐条结论与理由，同步受影响的 PRD、FEATURES、RULES、RFCS、RFC 与测试计划。登记本身不授权实施。已获实施授权时按所选范围继续，仅正式 RFC 实施走阶段 7。按 §7 同步时，同项正式变更的联动产物放在一个提交中。
- 验收标准变了的 RFC，若已 `Implemented`/`Reviewed`，状态改 `Spec changed` 并在 `## Implementation Notes` 说明改了什么——否则 RFCS.md 会显示"已评审的代码对应一个已不存在的规格"。
- 编号 `changes/CHANGE-REQUEST-001.md` 顺序递增，不要跳号。

---

## 5. RFC 状态机

```
Not started ──(开始实现)──> In progress ──(实现完成)──> Implemented
                                   ▲                          │
                                   │                     (评审)
                     (返工)        │                          ▼
                             Changes requested <──阻塞─── 评审中
                                                              │
                                                        (无阻塞)
                                                              ▼
                                                          Reviewed

Implemented / Reviewed ──(manage-changes 改了验收标准)──> Spec changed ──> In progress
```

### 已评审的功能出了问题

日常修正按 §1 直接处理，不能把历史 `Reviewed` 当作新版本通过的证明。只有受托正式返工才重启阶段 7、8。

### 查进度与单个 RFC 的前置

| 核实什么 | 到哪里查 |
|---|---|
| 当前状态 | [RFCS.md](../../RFCS.md) §2 的 Status 列，由阶段 7、8、9 维护。表下的历史记录只解释过去的决定 |
| 依赖和影响 | §3 的直接前置与目标 RFC 的 `Depends on`、`Forward contract` 及已裁决例外交叉核对。找后继就反查直接前置和正文的契约引用 |
| 计划与评审 | 查对应测试小节、报告最大轮号与历次未关闭项。历史结论不代替本版验收 |
| 冲突和变更 | 按 §1 所列依据核对相关决策，正式阶段在 `RFCS.md` 的 Open conflicts 登记未决冲突 |

可选的只读定位命令 `node scripts/task-context.mjs --rfc 013 --role worker` 从当前工作树读取目标，角色为 `lead`、`worker`、`explorer` 或 `reviewer`。输出提交号、Git 差异计数、索引和材料行号。摘要只覆盖工作树的索引、目标规格、测试策略和现有评审原文字节，不是代码、授权或暂存区的摘要。隔离副本和原件分开运行，差异按 §2 核对。角色提示不能授予权限。缺材料、前置不符或评审状态不合规时非零退出，按对应原文核实。脚本不判断冲突语义和哪些问题已关闭，也不代替追踪和正式评审。历史轮次可能乱序或缺首轮标题。搜全文，尤其核对 §10 之后的 8.x 以及实施记录之后的补充条款。

追踪脚本能检查标识、覆盖、部分依赖和报告文件是否存在。它无法证明某份测试小节齐全、每处引用语义正确、最后一轮没有阻塞项或当前实现通过验收。发现状态与证据不符时报告差异，查进度本身不改状态。

## 6. 每个阶段的完成定义（DoD）

### 实现与评审的验证顺序

- **日常。** 按 [RULES §7](../../RULES.md#7-门禁)优先直接验证本次目标和指定验收项。结合本轮差异（含未提交部分），按后果、可见性和回退代价判断风险。仅在出现具体故障、重要风险或证据不足时补查正常对照、调用者或相邻消费者。不要以文件数量或历史总范围推断本轮风险。
- **先找能推翻结论的情形。** 同因再现就回到共同的写入、读出或恢复位置，一起修验。真实失败输入能证明行为问题。人为撤回保护用于诊断断言盲点，按需在[副本](SUBAGENT-REVIEW.md#3-评审副本与变异探针)做。遇到已知阻塞先修，不让任何一方反复跑全量。
- **能证明就停。** 按实际影响选择已有单元、组件、构建、类型、静态、性能或脚本对局。界面看实际入口和适用尺寸。验证从操作到后果，例如关菜单没有误发、下一次主动提交仅一次。先核实用例确实命中，清单不等于执行。测试默认离线，真实费用须另有授权。
- **最终版本。** 广泛耦合、共享验证机制变化或明确要求全量时指定一人跑一次 `pnpm verify`。它含基本检查、覆盖、构建、首屏和 Chrome 对局。避免占用同一端口、构建目录或并发干扰计时。按[预检](TOOLING-TESTS.md#环境预检与证据汇总)准备。相关输入改变、证据不可信、执行异常或独立性确有要求才补跑受影响范围。失败要查原因。
- **正式工作。** 另核对所选阶段的产物、引用、验收与状态。正式产品评审按[阶段 8](REVIEW-PROMPT.md)满足固化技能的独立取证要求。工具改动按[工具验证](TOOLING-TESTS.md#复跑)，不进入产品阶段。

实际准备给朋友展示时，在目标设备短走开局和展示路径。当面展示不预设公网服务。明确要分发副本才另核实分发权、密钥与私有资料，托管和公网开放单独授权。

报告本次效果、实际验证和重要缺口即可。区分未跑、失败和通过。与目标无关的普通瑕疵可以后修。发现会泄密、越权、损档或误收费的真实风险时停下相关发布，说明具体后果，不擅自扩项。

## 7. 分支与提交

### 何时自动提交并推送

用户已授权主会话在实质成果达到适用验收后，主动提交、推送工作分支，整项目标完成后自动合入并核实远端。仅讨论、只读评估、未批准计划、临时探针、纯排版和空差异不自动发布。可先做可回退的本地候选提交再验证。必要检查未通过或未完成时不推送该成果，保留现场。

用户当次指令优先。「先不提交」保留工作区，「只本地提交」或「不推送」不得在后续夹带，「先别合并」停在工作分支，「保留分支」不清理。仅要求提交默认包含推送。用户明确限制发布时遵守限制。需要回退时只撤销本次确认归属的改动，不重写共享历史。

### 怎样同步

1. **确定分支。** 开始时记录当前分支、HEAD、已有差异和暂存内容。用 `git ls-remote --symref origin HEAD` 确认默认分支（此处为 `main`），执行 `git fetch origin`，核对远端基线。新任务从最新 `origin/main` 用 `git switch --no-track -c <工作分支> origin/main` 创建独占分支，一个可独立交付的目标一个分支，同批可包含多份已就绪的 RFC，命名为 `codex/rfc-<id>-<slug>` 或 `codex/<slug>`。继续同一任务或用户指定了分支时优先复用。不得带走其他任务的改动，必要时用独立工作树。默认分支不同则按实际名称替换下文的 `main`，不要新建同义主分支。
2. **核对范围。** 只暂存本次已核实的文件或改动块。检查 `git diff --cached` 和 `git diff --cached --check`，保留他人的暂存与未暂存内容。排除密钥、私有日志、临时副本和构建产物。无法安全分离时保留现状并说明。
3. **按目的提交。** 每个提交只做一件事。使用 `<type>(<scope>): <subject>`，类型为 `feat|fix|docs|test|refactor|chore|build`，范围用 RFC 号或目录名。流程文档单独用 `docs(process):` 提交。同一项阶段 9 变更需要联动的内容不得拆散。相关提交可以一起推送。
4. **核对并推送。** 比较远端同名分支与 HEAD，首次推送时对照远端基线，核对所有待推送提交。确认没有无关或保留在本地的提交后，只推本工作分支。首次用 `git push -u origin <工作分支>`，后续推到已核实的对应上游。遇到分叉或目标不明不强推，不改写历史。
5. **验证结果。** 用 `git ls-remote --heads <远端> refs/heads/<工作分支>` 与本地 `git rev-parse HEAD` 比较，检查剩余差异。报告分支、提交号、验证结果及未同步内容。网络中断先核对远端，再决定是否重试，避免重复提交。无法确认时明确说明“已本地提交，远端未确认”。

### 合入默认分支

1. **看整批。** 检查相对远端默认分支的提交、文件、共享入口及集成后果。日常按 §6 核实必要证据和实际委托的复核结论，无需 `Reviewed` 或专门凭证。只有明确选用正式 RFC 交付的范围才需对应阶段 8 通过。保留发布基线和工作分支完整提交号。
2. **核对远端。** 再次取回，若已包含交付则直接核实。基线前进时先合入工作分支，只重验实际受影响部分，再同步。无关变化不触发自动重审。遇到未知提交、分支归属不明、冲突牵涉新产品取舍或默认分支变化，保留现场并说明。
3. **合并并发布。** 工作区干净、本地 `main` 与 `origin/main` 相同或仅落后时，切到 `main`，执行 `git merge --ff-only origin/main`，核对 HEAD 等于记录的基线。确认基线是已核实提交的祖先，再用 `git merge --no-ff <已核实提交号> -m "merge: <本次成果>"` 保留任务历史。核对合并提交的两个父提交，对比文件树与验收版本完全一致，才执行 `git push origin main`。不改写主分支历史。若远端要求 PR 或额外检查，遵循仓库保护规则，保留工作分支直到合入成功。
4. **从远端确认交付。** 重新取回 `origin/main`，核对 `git ls-remote --heads origin refs/heads/main` 和本地远端跟踪引用，用 `git merge-base --is-ancestor <已核实提交号> origin/main` 确认交付已在主分支。流程或 Codex 配置有变动时，从远端默认分支新检出并验证入口。推送失败或核实不通过时保留工作分支和本地提交，不宣称已合并。
5. **仅清理本任务创建的短期分支。** 先切回已同步的默认分支。确认工作分支无人共用、未被其他工作树占用，且本地与远端仍指向已合入的提交。远端删除时用[明确的旧提交号](https://git-scm.com/docs/git-push)防止并发误删，执行 `git push --force-with-lease=refs/heads/<工作分支>:<已核实提交号> origin :refs/heads/<工作分支>`。该条件仅用于删除这个已合入分支，禁止对任何分支强推改写历史。核实远端已无该分支，再用 `git branch -d <工作分支>` 正常删除本地分支。遇到新提交、分支共享或保护规则时保留，禁止强删。
6. **交付。** 核对远端默认分支、当前分支和工作区，报告合并提交、验证范围及尚未清理的分支。换电脑操作见[接手说明](../../README.md#换电脑接手)。

## 8. 跨平台约定

| | macOS | Windows |
|---|---|---|
| Shell 工具 | `bash` | Windows PowerShell 5.1 / `pwsh`。5.1 不用 `&&` 或 `||`，命令分条执行并检查 `$LASTEXITCODE`。读中文用 `Get-Content -Encoding UTF8` |
| 追踪校验 | `node scripts/trace-check.mjs .` | `node scripts/trace-check.mjs .`（优先，零 Python 依赖；原 `.py` 仍可用 `python3` / `py -3`） |
| Node | `node` | `node` |
| 换行 | LF | LF（`.gitattributes` 强制） |

1. 权限取决于用户指令和当前任务，脚本、历史状态与旧交接均不授予权限。
2. 技能自带的 `.sh` 帮助脚本（`executing-plans/scripts/*`、`subagent-driven-development/scripts/*`、`brainstorming/scripts/*`、`systematic-debugging/find-polluter.sh`）是 POSIX bash。Windows 上用 `& "C:\Program Files\Git\bin\bash.exe" <script>` 跑；没有就按对应 `SKILL.md` 手工等价执行。
3. 可追踪性校验优先用 `node scripts/trace-check.mjs .`（macOS / Windows 同一条命令，无需 Python）；若直接跑各技能自带的 `trace-check.py`，在 Windows 上用 `py -3`（无则 `python`）调用。
4. 新增工具优先 Node：`node scripts/xxx.mjs`，两平台命令完全相同。
5. 别提交 CRLF 文件；也别在无提示的情况下改 `.gitattributes`。
6. 每次指定仓库根目录或绝对路径。路径含空格时按 shell 规则加引号。环境变量在各自的终端设置，例如 Windows 用 `$env:HOWL_FAKE_AI='1'`。不要为测试写全局配置或覆盖已有报告。

### 临时目录收尾

在已获授权的任务中，创建临时文件的会话负责自动收尾。主会话接手子代理的临时目录时，先核对交接清单。常规清理不另请用户确认，也不调整 Codex 权限。

1. **创建时划清范围。** 记录本次新建且独占的绝对路径、用途和预期产物。需要项目副本时默认用[临时 Git 工作树](SUBAGENT-REVIEW.md#3-评审副本与变异探针)。临时工具、补丁和日志放在工作树外的独占目录。用户文件、保留的报告、共享缓存和预先存在的目录不在清理范围内。
2. **结束时自动执行。** 成功、测试失败或中途退出时都先保留必要证据、停止本轮启动的服务并恢复探针。工作树按[撤下步骤](SUBAGENT-REVIEW.md#撤下本轮副本)处理。一次性工具等普通临时目录核对实际路径、清单和链接后，优先移入系统回收站。复核原路径已撤下，不能把一次成功的清理当成测试通过。
3. **有疑点时保留。** 实际路径越界、链接指向外部、内容无法确认归属、遇到其他写入或宿主阻止操作时，保留相关目录并说明原因，继续其他工作。不按目录名前缀批量清理，不强制删除，不清空回收站，不放宽全局命令规则。

---

## 9. 技能治理

下列映射只供明确选择的技能使用。安装、自动匹配或路由提示不改变任务范围，日常实现不加载整套技能。

### 固化清单

21 个固化技能的唯一来源是 [`.dsh/skills/`](../../.dsh/skills/)。保持只读。以下入口只负责定位技能、传递参数或指定评审角色。禁止复制实现提示词或另建一套阶段定义。

| 运行时 | 读取与调用 |
|---|---|
| Codex | 仓库提供 [`$howl-workflow`](../../.agents/skills/howl-workflow/SKILL.md) 一个路由入口。正式阶段使用其指向的 `.dsh/skills/<name>/SKILL.md`。评审用 [`howl_reviewer`](../../.codex/agents/howl-reviewer.toml) 或支持等效隔离的全新 subagent |
| Antigravity | [`.agents/skills.json`](../../.agents/skills.json) 挂载同一目录，按裸名匹配并用 `read_file` 读全文。通用执行角色用 `self`，评审见[插件](../../.agents/plugins/howl-workflow/plugin.json)。Plan Mode 展示计划后等批准，批准前禁止 `exit_plan_mode` |
| DSH | 项目级 `.dsh/skills/`（rank 100）覆盖个人同名技能。用 `skill({ name: "workflow-status" })` 或 `/workflow-status` |

固化技能中的 `superpowers:` 前缀去掉后按裸名读取。`$ARGUMENTS` 替换为用户指定参数。`review-rfc` 的 `context: fork`、`agent: general-purpose` 及旧的手动开会话说明以[各端评审方式](SUBAGENT-REVIEW.md)为准。技能中的提交指示统一按 §7 执行。

| 域 | 技能 |
|----|------|
| 流程（10） | `create-prd` `verify-prd` `extract-features` `generate-rules` `generate-rfcs` `test-strategy` `implement-rfc` `review-rfc` `manage-changes` `workflow-status` |
| 工程护栏（11） | `brainstorming` `writing-plans` `executing-plans` `test-driven-development` `systematic-debugging` `verification-before-completion` `requesting-code-review` `finishing-a-development-branch` `subagent-driven-development` `using-git-worktrees` `writing-skills` |

未固化的项目技能（如 `post-dev-testing-playbook`）先走下方治理流程，不能临时换成个人副本。

### 为什么 vendor 而不是"各自安装"

个人安装的版本会漂移：同一条 `/implement-rfc`，两个人可能跑在不同版本的提示词上，产出不可比。vendor 进 Git 后，技能内容和代码一样有版本、有 diff、有评审。

本仓库 `review-rfc` 的 `3.1.0-howl.1` 是一次明确获准的项目修订。仅替换 STEP 0 的重复执行条件，保留上游版本、来源与原始校验信息。今后升级先对照此差异，不能静默覆盖。其他技能与日常只读要求不变。

### 新增或升级技能

1. 从本机 `~/.dsh/skills/<name>/` 整目录复制到 `.dsh/skills/<name>/`（不带 `.DS_Store`）。
2. `node scripts/verify-skills.mjs --update` 重写 `docs/process/SKILLS.lock.json`。
3. 更新本文件第 9 节的清单表；若是新技能，说明它属于哪个阶段、什么条件下使用。
4. 一个提交，信息 `chore(skills): add|upgrade <name> <old>→<new>`。
5. **不修改技能正文**。项目差异写进 `AGENTS.md` 或本文件，保留技能内容与上游版本和锁文件的一致性。
6. 技能里的 `metadata.version` / `source` 由 lock 记录；没有这两个字段的技能，靠逐文件 sha256 追踪。

### 校验

```
node scripts/verify-skills.mjs          # 检查技能锁、Codex 入口与 Antigravity 桥接
node scripts/verify-skills.mjs --update # 仅限已授权的固化技能升级，重写 lock 后另跑常规校验
```

普通流程改动不更新技能锁。静态校验只检查项目约定的文件、字段和引用，无法证明配置已被当前客户端加载。可在受信任的副本用本地 CLI 运行 `codex app-server --strict-config --print-startup-config` 校验配置，再在新会话确认实际模型与技能。未实测的能力如实注明。
