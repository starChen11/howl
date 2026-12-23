# Howl 开发流程

本文件定义这个项目**怎么从想法走到代码**，以及每一步由谁、用什么工具、交什么产物。它和 [`AGENTS.md`](../../AGENTS.md) 配套：`AGENTS.md` 是每个会话必读的硬规则，本文件是细则。

改本文件等于改流程，需要单独提交，并在提交信息里写 `docs(process):`。

---

## 1. 适用对象

本项目以 **Codex + GPT-6.3 Astra** 为默认开发环境，保留 Antigravity 和 DSH 的工作方式。macOS 与 Windows 共用阶段、产物、审批和验证标准。游戏中的 AI 仍由服务端独立配置。

### Codex 新会话

1. 从仓库根目录打开项目，先检查 [项目配置](../../.codex/config.toml) 和 [AGENTS.md](../../AGENTS.md)。受信任的项目可加载本地配置。默认模型为 `gpt-6.3-astra`，项目关闭 Codex 记忆功能。配置只影响加载它的新会话，不清除已打开对话的历史，也不修改个人配置、权限或沙箱。
2. 在模型选择器确认实际模型。也可在根目录用 `codex -m gpt-6.3-astra` 启动。模型可用性取决于账号和工作区。目标模型不可用时说明限制，不冒称已用 Astra。推理档位沿用当前会话。
3. 直接描述任务，或显式用 `$howl-workflow`。若配置或技能未加载，按仓库路径读 `AGENTS.md` 和相应技能。缺少新上下文能力时不得执行阶段 8。无需安装全局项目技能。
4. 新任务先看工作区差异、目标状态和相关文档。长任务换会话时从文件核对已批准范围、进行中的改动、实跑证据和未决点。没有记录的结论要复核。不要把整段实施对话、旧日志或无关 RFC 塞进新任务。启用持续模式也要遵守阶段 7、9 的停点。

官方说明见 [模型选择](https://learn.chatgpt.com/docs/models)、[项目配置与信任](https://learn.chatgpt.com/docs/config-file/config-basic)、[项目指令](https://learn.chatgpt.com/docs/agent-configuration/agents-md)、[技能发现](https://learn.chatgpt.com/docs/build-skills) 和 [子代理](https://learn.chatgpt.com/docs/agent-configuration/subagents)。

---

> 向用户提问的写法见 [`ASK-USER.md`](ASK-USER.md)：用牌桌白话，不用技术术语。

## 2. 角色

| 角色 | 职责 |
|------|------|
| 用户（人） | 提供需求、拍板取舍、批准计划、接收评审结论 |
| 主会话 | 识别任务、核实状态、呈交计划、执行获批步骤和验证，发起独立评审，负责提交、合并、远端核验与分支清理 |
| 实现者 | 阶段 1–7、9，按范围写文档与代码。通常由主会话承担 |
| 评审者 | 全新上下文的 subagent 独立核验结果。阶段 8 写 RFC 评审记录并维护状态，流程与工具维护按 §7 返回独立结论 |

写过同一 RFC 的人或会话不得给它作正式评审。实现者可以验证自己的工作，不能给自己写 `Reviewed`。评审者只依据仓库和自己取得的证据，不接收实现者的分析、对话或希望得到的结论。

多人或多代理协作时，先划清可写范围。共享工作区的同一文件同一时间只交给一个写入者。交接前确认实际文件与预期版本一致，禁止覆盖他人改动。评审探针只能在独立副本里做，见 [SUBAGENT-REVIEW.md](SUBAGENT-REVIEW.md)。

针对**纯开发流程、配置或测试工具**的维护，先说明范围与验证计划，代码仍须明确批准。沿用已有验收标准，按[工具验证计划](TOOLING-TESTS.md)复跑。没有产品变更时不新增产品 RFC 或修改状态。若触及玩家行为或验收标准，先进入阶段 9。

---

## 3. 阶段总表

> 下表的 `/xxx` 表示技能。Codex 从 `.dsh/skills/xxx/SKILL.md` 读全文，参数取用户指定的需求或编号。运行时映射见 §9。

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
| 9 | 变更 | `/manage-changes` | `changes/CHANGE-REQUEST-<nnn>.md` | 任何时候需求变化 | 用户逐条决定，获接受的变更同步所有受影响产物，提交另按 §7 |

阶段 1–6 一次性完成。7、8 反复执行，直到最后一个 RFC `Reviewed`。后续变更通过阶段 9 补齐相关产物。项目从零开始，不走阶段 0 的 `document-existing`。随时可按 §5 查进度。

**阶段 6 必须在阶段 7 之前**：代码写完之后再补的测试计划是覆盖率审计，不是计划。

---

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

1. **只做计划**。核对 §5，读 `RULES.md`、相关规格和既有评审，返工优先处理未关闭的阻塞项。列出文件、实施顺序、影响、取舍和逐条验收方法。把 RFC 的 `(assumption)`、依赖的 PRD / FEATURES / RULES 未决问题与相关冲突摆给用户，已经裁决过的按原记录执行。直接展示计划，**停下等用户明确批准**。不要提前写代码或改状态。
2. **按获批范围实现**。开始写代码时把状态置 `In progress`。按测试计划先写或运行能暴露缺口的测试，再改实现，复验并跑 §6。计划或规格偏离写入目标 RFC 末尾的 `## Implementation Notes`，说明改了什么、为什么和用户是否同意。必要的新决定先交用户。
3. **交付给评审者**。在 RFC 记录变更文件（含未跟踪的新文件）、分支或已有提交、验收证据和剩余风险。构建产物至少走通一条端到端路径。必要验证未完成时保留 `In progress`。全部满足后置 `Implemented`，由主会话启动阶段 8，无需用户另开会话。

约束：

- 只实现该 RFC 范围内的东西。发现依赖别的 RFC，记录，不顺手实现。
- 不用 workaround。确实必要：说明原因与取舍，标注 `WORKAROUND:`，并且要用户批准。

#### 按一次操作排查相邻问题

直接写在原计划和验收记录里，无需另设审批步骤。

- 并行分支涉及同一入口时，用 `git worktree list` 找到相关工作树，只读比对共同基线、提交、暂存、未暂存及新增文件。属于已批准前置范围的共同修复，先在前置验证交付。后继重新核实前置、接入差异再验，不夹带未完成改动，不凭旧状态继续。
- 从一次操作列出触发、交接、结果和共用入口。选有依据的组合，用一条会出错的路径和一条应继续成功的路径约束同一原因。例如按住回车选人后移焦，不能顺带确认。松开后重新按，正常确认。
- 明确本轮要保护的行为、同一原因涉及的相邻场景和范围外事项。计划中已明确涵盖并获批的复审修正，核对前置、复现和范围后按原计划继续，补记本轮证据。原批准没有覆盖的入口、跨模块扩项或权限变化须另交计划。规格有变化走阶段 9。
- 界面将改版时，保留能沿用的状态与操作测试。先让一条代表路径在真实界面跑通，验证内容可读、控件命中、焦点与返回位置，以及当前全部硬指标。预定替换的装饰、间距和构图在目标画面集中校准。已有验收项不能推迟。
- 响应式改动保留必测尺寸与已知复现，再取布局断点两侧、正常对照和实际可同时出现的最挤状态。可用同一局验证长话、警徽和补位提示同时出现时，查旧话再接手、选人再确认。无关尺寸不逐一排列。
- 先在相邻入口跑定向检查，按共同原因一起修复。针对性检查稳定后，在同一待交付版本集中跑 §6，记录仍存风险。中途失败保留记录，修正后重新验证受影响的证据。局部通过不能替代交付检查。

### 阶段 8 · `/review-rfc <id>`

- 按 [SUBAGENT-REVIEW.md](SUBAGENT-REVIEW.md) 启动**全新上下文**的评审 subagent。实现者不能自审。工作区可能共享，先核对待审版本，评审期间不并发改动。
- 返工先按[启动规则](SUBAGENT-REVIEW.md#1-启动前)确定复核范围。能追溯完整评审和后续差异时，集中人工探索本轮改动及相邻操作。独立实跑、逐条验收与上轮阻塞项的双向验证保持不变。
- 评审输入是 [`REVIEW-PROMPT.md`](REVIEW-PROMPT.md)——它只写流程要求，不含技术线索。
- 先跑构建、类型检查、测试，贴真实输出。必须执行的命令在阶段 4 的 `RULES.md` 里定义（脚本名、包管理器），评审照抄。探针恢复后按[副本与复跑条件](SUBAGENT-REVIEW.md#3-评审副本与变异探针)核对。
- 逐条验收标准判断"有没有一个测试会在行为退化时失败"，而不是"测试全绿"。
- 每个维度不适用就写 N/A 加一句理由，不要用安慰性结论填充。
- 评审者在 `reviews/REVIEW-RFC-<id>.md` 追加轮次。有阻塞项置 `Changes requested`。必跑项尚未验证时不能标 `Reviewed`，详见[评审输入 §7](REVIEW-PROMPT.md)。

### 阶段 9 · `/manage-changes`

- 先**只写评估**，每条变更标 `Decision: pending`，停下来等用户逐条接受或拒绝。在此之前不动其他产物。
- 评估要查：是否违反 `RULES.md`（引规则 ID）、是否推翻 PRD 的 Decisions 或历史 change request。
- 在变更记录和 PRD Decisions 记录逐条结论与理由。接受后同步 PRD、FEATURES、RULES、RFCS、相关 RFC 与 TEST-STRATEGY。涉及代码仍走阶段 7。按 §7 同步时，同一项获批变更要求联动的产物必须在一个提交中完整交付。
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

先按现行验收标准复现、定位，保留原状态。用户请你查问题不等于批准修复。若只需恢复已明确的行为，复用原 RFC 走阶段 7，核对前置、测试计划和既有评审，提交修复计划等明确批准。真正开始返工时才从 `Reviewed` 转为 `In progress`，补回归测试、验证通过后置 `Implemented`，再由全新上下文追加一轮独立评审。若预期不明确或需要改变玩法，先走阶段 9，不直接改规格。

### 查进度与单个 RFC 的前置

全局进度用 `workflow-status`。先跑 `node scripts/trace-check.mjs .`，按技能逐份核实实现与评审，给出阶段、逐份状态、偏差和下一步。单项任务按下表聚焦相关证据。

| 核实什么 | 到哪里查 |
|---|---|
| 当前状态 | [RFCS.md](../../RFCS.md) §2 的 Status 列，由阶段 7、8、9 维护。表下的历史记录只解释过去的决定 |
| 依赖和影响 | §3 的直接前置与目标 RFC 的 `Depends on`、`Forward contract` 及已裁决例外交叉核对。找后继就反查直接前置和正文的契约引用 |
| 计划与评审 | 在 `TEST-STRATEGY.md` 搜目标 RFC 标题，检查每条验收标准。在对应报告读最后一轮及未关闭项。旧报告存在不能说明本轮已评审 |
| 冲突和变更 | 搜索全篇的目标编号、冲突 ID、上下游契约和变更请求中的逐项决定。按 `PRD.md > FEATURES.md > RULES.md > RFC > 计划` 说明依据并在 `RFCS.md` 的 `Open conflicts` 登记。不确定的产品取舍交用户 |

追踪脚本能检查标识、覆盖、部分依赖和报告文件是否存在。它无法证明某份测试小节齐全、每处引用语义正确、最后一轮没有阻塞项或当前实现通过验收。发现状态与证据不符时报告差异，查进度本身不改状态。

---

## 6. 每个阶段的完成定义（DoD）

提交前逐条对照，缺一条就不算完成：

1. 产物文件存在，且在阶段表指定的位置。
2. 该阶段的"退出条件"由文档本身可验证（不是"我问过了"）。
3. `RFCS.md` 状态与实际一致。
4. 引用的 ID（F / ARCH / SEC / RFC）都存在且指向正确的东西——**引用一个有效但错误的 ID 是最危险的情况**，不会报错，只会误导。
5. 改了流程、`AGENTS.md`、`.codex/`、`.agents/` 或技能治理相关文件时，运行 `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` 和 `git diff --check`。说明每个失败与新增警告。
6. 没有在聊天里做决定却忘了写进文件——评审者只看文件。

### 实现与评审的验证顺序

在仓库根目录依次运行，记录命令、退出码、关键输出和未验证原因。先定向验证，再跑全量。两边都要独立取得证据。所需环境见 [README](../../README.md#开发与测试环境)。

按交付范围选用[已登记的命令](../../RULES.md#3-命令ops-2-的固定集合)。实现和评审各自从头执行，只有同一轮、同一版本的检查可以共用。

- 需要基本检查、首屏和端到端时，执行一次 `pnpm verify`。按基本检查、独占首屏测量、完整 Chrome 对局的顺序核对结果。
- 需要基本检查和端到端、无需首屏时，依次执行 `pnpm test` 和 `pnpm test:e2e`。仅需基本检查时执行 `pnpm test`。
- 同机不同工作树也要错开高负载构建、批量扫描、固定端口和系统朗读。检查内部可并发执行相互独立的任务。完整验证期间仍可核查文档。遇到计时异常，保留原始结果并独占复验，按[副本规则](SUBAGENT-REVIEW.md#何时可以省去恢复后的第二次全量)处理不稳定结果。

| 范围 | 验证 |
|---|---|
| 基本检查 | 核对 `pnpm test` 内的客户端、单元、覆盖率与工程断言。类型、静态和格式检查并发执行，各自必须成功。核实清空产物后执行了 `pnpm build`、产物扫描和服务健康检查 |
| 引擎覆盖率 | 按 TEST-2 核对行 ≥ 90%、分支 ≥ 85%。完整测试包含覆盖率门禁，可单独跑 `pnpm exec vitest run --project unit --coverage` |
| UI、端到端或兼容性 | 实现与独立评审各自在本机 Google Chrome 上用 `pnpm test:e2e` 跑构建产物的全部用例，含桌面与手机视口、语音及回退。兼容命令 `pnpm test:e2e:all` 运行同一套用例。项目名为 `chromium`，`--list` 只列清单。其他浏览器标为未实测，详见 [CR-031](../../changes/CHANGE-REQUEST-031.md) |
| 首屏与性能 | `pnpm verify` 核对本轮生产构建摘要，测量首屏前后必须一致。脚本对局另行构建。单独执行 `pnpm test:perf` 仍先构建再测量 |
| 无界面对局 | 按 RFC 用 `HOWL_FAKE_AI=1` 和新的输出目录跑 `pnpm selfplay`。真实模型可能计费，未获授权不调用，不能把替身结果写成真实模型验收 |

通过、失败、未验证和不适用分别记录。不适用要写明依据。必跑项跳过、缺少依赖或起不来都记 `unverified`。仅有局部测试通过不能宣称完整门禁通过。

---

## 7. 分支与提交

### 何时自动提交并推送

用户已授权**主会话**在每项实质进展完成后主动提交并推送。判断依据是能否说清“改善了什么、如何验证”，以及 §6 和 `RULES.md` 的必跑检查是否通过。按独立成果划分，无需再问用户，也不用等长任务全部结束。

| 当前成果 | 主会话的动作 |
|---|---|
| 功能、缺陷修复、重构或性能优化已按获批计划交付，阶段 7 达到 `Implemented` | 同步工作分支，立即启动独立评审。推送不能替代评审，也不能据此标记 `Reviewed` |
| 独立评审通过，已核对证据、报告和状态 | 主会话同步新增评审记录和状态。评审 subagent 始终禁止提交和推送 |
| 补上可复现的回归测试、改进工具、修正影响开发判断的资料，或改进实际开发流程 | 验证改进有效后同步。无需虚设产品 RFC |
| 讨论、查进度、待批准的计划或变更评估、临时探针、纯排版、空差异 | 不自动提交。阶段 9 的联动产物必须齐全后才能一并提交 |
| 实现尚未完成、必跑检查失败或未验证、评审有阻塞项 | 保留本地进度，解决问题并重新验证。不得把未通过的部分作为成果推送 |

用户当次指令优先。“先不提交”保留工作区，“只本地提交”或“不推送”只做本地提交，后续自动推送也不得夹带这些被保留的提交。“先别合并”停在工作分支，“保留分支”跳过清理。“提交”默认包含推送。以上规则不代替阶段 7 的计划批准和阶段 9 的逐项裁决。

### 怎样同步

1. **确定分支。** 开始时记录当前分支、HEAD、已有差异和暂存内容。用 `git ls-remote --symref origin HEAD` 确认默认分支（此处为 `main`），执行 `git fetch origin`，核对远端基线。新任务从最新 `origin/main` 用 `git switch --no-track -c <工作分支> origin/main` 创建独占分支，一个 RFC 一个分支，命名为 `codex/rfc-<id>-<slug>` 或 `codex/<slug>`。继续同一任务或用户指定了分支时优先复用。不得带走其他任务的改动，必要时用独立工作树。默认分支不同则按实际名称替换下文的 `main`，不要新建同义主分支。
2. **核对范围。** 只暂存本次已核实的文件或改动块。检查 `git diff --cached` 和 `git diff --cached --check`，保留他人的暂存与未暂存内容。排除密钥、私有日志、临时副本和构建产物。无法安全分离时保留现状并说明。
3. **按目的提交。** 每个提交只做一件事。使用 `<type>(<scope>): <subject>`，类型为 `feat|fix|docs|test|refactor|chore|build`，范围用 RFC 号或目录名。流程文档单独用 `docs(process):` 提交。同一项阶段 9 变更需要联动的内容不得拆散。相关提交可以一起推送。
4. **核对并推送。** 比较远端同名分支与 HEAD，首次推送时对照远端基线，核对所有待推送提交。确认没有无关或保留在本地的提交后，只推本工作分支。首次用 `git push -u origin <工作分支>`，后续推到已核实的对应上游。遇到分叉或目标不明不强推，不改写历史。
5. **验证结果。** 用 `git ls-remote --heads <远端> refs/heads/<工作分支>` 与本地 `git rev-parse HEAD` 比较，检查剩余差异。报告分支、提交号、验证结果及未同步内容。网络中断先核对远端，再决定是否重试，避免重复提交。无法确认时明确说明“已本地提交，远端未确认”。

### 合入默认分支

**阶段性同步止于工作分支。整项任务完成后，主会话自动走完下列步骤，无需另等合并指令。** 同一任务下的实现、测试和文档一并核验。评审者只交付证据，不执行 Git 发布操作。

1. **核实评审范围。** 对照远端默认分支，检查全部待合入的提交和文件。必跑项须通过。产品 RFC 须经阶段 8 独立评审达到 `Reviewed`，核对最后一轮证据。开发流程、工具和其他非产品维护按[维护评审](SUBAGENT-REVIEW.md#非产品维护评审)取得全新上下文的独立结论。仅补入本轮评审报告和对应状态时核对这部分差异即可。其他改动均须重新验证和独立复核。记录已核实的基线与工作分支完整提交号。
2. **检查另一台电脑是否有新进展。** 再次取回远端。默认分支、基线和工作分支均未变时进入下一步。若远端已包含交付提交，跳到第 4 步核验。若基线前进但未包含交付，先把最新基线合入工作分支，解决冲突、复验、重新评审并同步。默认分支变更、工作分支有未知提交、归属不明或冲突涉及产品取舍时保留分支并说明情况。
3. **合并并发布。** 工作区干净、本地 `main` 与 `origin/main` 相同或仅落后时，切到 `main`，执行 `git merge --ff-only origin/main`，核对 HEAD 等于记录的基线。确认基线是已核实提交的祖先，再用 `git merge --no-ff <已核实提交号> -m "merge: <本次成果>"` 保留任务历史。核对合并提交的两个父提交，对比文件树与获评版本完全一致，才执行 `git push origin main`。不改写主分支历史。若远端要求 PR 或额外检查，遵循仓库保护规则，保留工作分支直到合入成功。
4. **从远端确认交付。** 重新取回 `origin/main`，核对 `git ls-remote --heads origin refs/heads/main` 和本地远端跟踪引用，用 `git merge-base --is-ancestor <已核实提交号> origin/main` 确认交付已在主分支。流程或 Codex 配置有变动时，从远端默认分支新检出并验证入口。推送失败或核实不通过时保留工作分支和本地提交，不宣称已合并。
5. **仅清理本任务创建的短期分支。** 先切回已同步的默认分支。确认工作分支无人共用、未被其他工作树占用，且本地与远端仍指向已合入的提交。远端删除时用[明确的旧提交号](https://git-scm.com/docs/git-push)防止并发误删，执行 `git push --force-with-lease=refs/heads/<工作分支>:<已核实提交号> origin :refs/heads/<工作分支>`。该条件仅用于删除这个已合入分支，禁止对任何分支强推改写历史。核实远端已无该分支，再用 `git branch -d <工作分支>` 正常删除本地分支。遇到新提交、分支共享或保护规则时保留，禁止强删。
6. **交付。** 核对远端默认分支、当前分支和工作区，报告合并提交、验证范围及尚未清理的分支。换电脑操作见[接手说明](../../README.md#换电脑接手)。

---

## 8. 跨平台约定

| | macOS | Windows |
|---|---|---|
| Shell 工具 | `bash` | Windows PowerShell 5.1 / `pwsh`。5.1 不用 `&&` 或 `||`，命令分条执行并检查 `$LASTEXITCODE`。读中文用 `Get-Content -Encoding UTF8` |
| 追踪校验 | `node scripts/trace-check.mjs .` | `node scripts/trace-check.mjs .`（优先，零 Python 依赖；原 `.py` 仍可用 `python3` / `py -3`） |
| Node | `node` | `node` |
| 换行 | LF | LF（`.gitattributes` 强制） |

规则：

1. **流程门禁不依赖脚本。** 允许写代码、允许合并这类判断只由文档状态决定。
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

### 固化清单

21 个固化技能的唯一来源是 [`.dsh/skills/`](../../.dsh/skills/)。保持只读。以下入口只负责定位技能、传递参数或指定评审角色。禁止复制实现提示词或另建一套阶段定义。

| 运行时 | 读取与调用 |
|---|---|
| Codex | 仓库提供 [`$howl-workflow`](../../.agents/skills/howl-workflow/SKILL.md) 一个路由入口。使用其指向的 `.dsh/skills/<name>/SKILL.md`。评审用 [`howl_reviewer`](../../.codex/agents/howl-reviewer.toml) 或支持等效隔离的全新 subagent |
| Antigravity | [`.agents/skills.json`](../../.agents/skills.json) 挂载同一目录，按裸名匹配并用 `read_file` 读全文。通用执行角色用 `self`，评审见[插件](../../.agents/plugins/howl-workflow/plugin.json)。Plan Mode 展示计划后等批准，批准前禁止 `exit_plan_mode` |
| DSH | 项目级 `.dsh/skills/`（rank 100）覆盖个人同名技能。用 `skill({ name: "workflow-status" })` 或 `/workflow-status` |

固化技能中的 `superpowers:` 前缀去掉后按裸名读取。`$ARGUMENTS` 替换为用户指定参数。`review-rfc` 的 `context: fork`、`agent: general-purpose` 及旧的手动开会话说明以项目硬规则 4 和[各端评审方式](SUBAGENT-REVIEW.md)为准。技能中的提交指示统一按 §7 执行。

| 域 | 技能 |
|----|------|
| 流程（10） | `create-prd` `verify-prd` `extract-features` `generate-rules` `generate-rfcs` `test-strategy` `implement-rfc` `review-rfc` `manage-changes` `workflow-status` |
| 工程护栏（11） | `brainstorming` `writing-plans` `executing-plans` `test-driven-development` `systematic-debugging` `verification-before-completion` `requesting-code-review` `finishing-a-development-branch` `subagent-driven-development` `using-git-worktrees` `writing-skills` |

未固化的项目技能（如 `post-dev-testing-playbook`）先走下方治理流程，不能临时换成个人副本。

### 为什么 vendor 而不是"各自安装"

个人安装的版本会漂移：同一条 `/implement-rfc`，两个人可能跑在不同版本的提示词上，产出不可比。vendor 进 Git 后，技能内容和代码一样有版本、有 diff、有评审。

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

---

## 10. 例外与越权

- **唯一允许跳过的情形**：用户在当前对话里明确说"跳过 X"。跳过必须记进对应产物（`## Open conflicts` 或 `## Implementation Notes`），否则对下一个会话来说没有发生过。
- "时间紧"、"先跑起来再说"、"这个简单不用走流程"都不是理由。这个项目的流程成本主要在阶段 1–6，一次性付出；省下它的代价是后面每个 RFC 都在猜同一个没人确认过的需求。
- 发现流程本身碍事：停下来讨论并改流程（改本文件），不要默默绕过。
