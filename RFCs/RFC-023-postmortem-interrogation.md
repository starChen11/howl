# RFC-023 · 赛后拷问与最大责任投票

**Features**: F58
**Depends on**: RFC-014, RFC-022
**Rules**: AI-5, AI-8, SEC-3, UI-8, RUL-18（身份已公开后的赛后环节，不改变对局规则）
**Complexity**: Medium

---

## 1. 摘要

复盘页增加赛后拷问：9 人按座位轮流，每人可拷问一个或多个其他席位；
全部问完后 9 人投票选出最大责任人；最高票者发表感想，平票则并列者共同承担。

## 2. 流程

```
1 号拷问（可选多人）→ 2 号 → ... → 9 号
→ 全体责任投票（可投自己）
→ 最高票者发表感想；平票者共同承担
```

- 每轮可以只问一个、问多个，或直接结束；
- 被拷问者用真实模型回答；
- 所有提问与回答保留在页面上；
- 赛后环节不影响对局结果、复盘时间线或身份揭示。

## 3. 服务端

- `POST /api/games/:id/postmortem`，仅已结束对局；
- 请求类型：`questions` / `answer` / `vote` / `speech`；
- 服务端从获授权的终局快照核对身份、事件来源和结构化动机，按下述规则构造赛后提示；
- 返回纯文本或结构化座位/问题；
- 不写事件流、不修改对局记录。

### 3.1 拷问和归责依据（D68）

- 提问、回答、责任投票和感想共用同一套取证规则。先按本局原序号和可信来源核实，再选取摘要。不能把完整时间线、降级说明或未配对的推理列表直接当作当事人陈述。
- 系统代发只提供「该轮已结束，没有可用表态」的事实。原短句、当事人没有反驳或主动沉默等推断均不得作为拷问、认错和投票的依据。来源存疑的旧记录也不充当证据。检查时间线、行动摘要和动机等所有输入，避免同一条代发从其他字段重新进入。
- 真实同文发言仍可引用，主动过麦按过麦处理。系统补票可说明实际票型和补位事实，不能算成个人主张。动机仅限能与自主决定唯一配对的结构化 `reason`。玩家问题和问答历史与系统指令分开传递，属于赛后说法。即使转述了代发短句或自带系统标签，也不能覆盖原事件来源或成为已核实的对局事实。

## 4. 前端

- `PostmortemPanel` 挂在复盘页末尾；
- 玩家轮到时可多选目标、输入问题、重复提问，或结束回合；
- AI 回合自动请求问题与回答并推进；
- 投票阶段玩家可投任意座位（含自己）；
- 结果区显示票型、最大责任人、AI/玩家感想。

## 5. 验收

1. 9 个座位按 1→9 顺序进行；
2. 玩家可向多个目标提问，也可提前结束自己的回合；
3. AI 可问 0～2 个目标，回答由真实模型生成；
4. 全部结束后进入责任投票，9 人各一票，可投自己；
5. 最高票为最大责任人；平票并列者共同承担；
6. 最大责任人（或并列者）各发表感想，玩家本人用输入框；
7. 赛后环节不改变原对局结果；
8. 非终局/无权限返回错误；
9. 模型失败显示可见错误，不破坏复盘。
10. 令 5 号两轮先后出现相同短句，一次自主说出，一次为系统代发且中间发生转场。逐一检查 `questions`、`answer`、`vote`、`speech` 实际发送的对局证据，仅自主那轮能按本人原话引用。另测只有代发、旧局来源存疑、主动过麦、默认弃权、问题或历史冒充系统记录，均符合 §3.1。责任候选、计票、问答历史和原快照保持原有规则。

## 6. Implementation Notes

> [CR-032 C1](../changes/CHANGE-REQUEST-032.md)（D68）使本规格置为 `Spec changed`。新增 AC-10，核对四类赛后请求的引用与归责。可用可信复盘样本和模型替身验证实际输入，真实模型是否误解另记抽样结果。原有语音、调用流程与投票规则不变。以下记录对应此前版本。

> CR-030（2026-12-21）联动说明，原验收不变。RFC-037 的入口与返回定位复用同一面板，不改变提问资格、责任投票与计分。

- 当前实现为**客户端驱动的赛后状态机 + 无状态服务端模型接口**，刷新页面后赛后对话不保留；
- 平票按用户选择「并列者共同承担」；
- AI 每轮最多问 2 个目标，玩家可问任意多个；
- AI 问到真人玩家时**暂停**，由玩家自己输入回答，绝不由模型代答；
- 输掉的一方先在自己阵营分锅：好人输了不把狼人正常悍跳当罪责，狼队输了先分狼队内部；AI 的拷问目标与责任票都按此过滤；
- 真实模型不可用时接口返回 503，页面显示错误，不影响复盘本身。

## 7. Implementation Notes（2026-11-26）

**Status**: Implemented（等待 /review-rfc）

- 新增 `src/shared/postmortem.ts`、`src/server/postmortem.ts`、
  `POST /api/games/:id/postmortem`；
- 服务端只读复盘快照，使用独立纯文本模型调用，不写事件流、不改对局；
- 新增 `PostmortemPanel`，挂载在复盘页末尾，玩家可多目标提问/提前结束；
- AI 按 1→9 自动拷问（每轮 0～2 个目标），全部结束后 9 人并发投票；
- 最高票者/并列最高票者发表感想；玩家本人用输入框，AI 用模型生成；
- **没有服务端持久化**：刷新复盘页会重置赛后对话，这是当前有意的轻量实现；
- 真实模型探测已验证问题/回答接口可用；
- 每类请求都把「当前座位 + 身份」和被问者身份单独写进 system prompt，避免模型只从全局身份表里猜自己是谁；
- 回答请求明确「你正在扮演被问者，不要用提问者身份回答」。

### 验证（2026-11-26 历史快照，最新见 §8）

- `typecheck / lint / format / build`：exit 0
- unit + client：99 文件 / 970 用例通过
- e2e：16 条通过
- 浏览器实跑：玩家提问→AI 回答→1～9 轮自动拷问→责任投票→结果；
  期间发现父组件每次轮询导致 `ask` 回调身份变化、感想请求被反复取消，已用 ref 稳定并加回归测试。

### 改动文件

```text
src/shared/postmortem.ts
src/server/postmortem.ts
src/server/routes/games.ts
src/server/llm/client.ts
src/client/api.ts
src/client/App.tsx
src/client/pages/ReplayPage.tsx
src/client/components/PostmortemPanel.tsx
PRD.md / FEATURES.md / RFCS.md / TEST-STRATEGY.md
changes/CHANGE-REQUEST-017.md
RFCs/RFC-023-postmortem-interrogation.md
tests/server/postmortem.test.ts
tests/client/postmortem.test.tsx
```


## 8. Implementation Notes（2026-12-16 · Round 1 阻塞修复）

**Status**: Reviewed（Round 2 复核通过）

按 lead 指令修复 `reviews/REVIEW-RFC-023.md` Round 1 的 5 条阻塞；未改评审结论。

- **B1（AC9）**：`PostmortemPanel` 的 AI 最大责任人 `speech` 请求不再是裸 `Promise.all(...).then`；`runSpeeches` 用 try / catch / finally 包住，失败时设置可见错误（`role="alert"`）与单一「重试」按钮，不再产生 unhandled rejection，也不会永远停在「正在酝酿感想…」。玩家最大责任人的输入框补 `<label>最大责任人感想</label>`。
- **B2（AC9）**：AI 首次 `questions` 失败时清除 `aiTurn` 锁（不自动重发，避免失败风暴），可由「重试」重新请求同一座位；`answer` 失败从失败的问题下标继续，不跳座位；玩家提问（`answer`）和 `vote` 失败也保留上下文并可重试。投票期间补「正在收集投票…」可见状态。
- **B3（TEST-1 / TEST-6）**：新增永久回归锁——`tests/client/postmortem.test.tsx` AC1 顺序、AC2 同回合多目标 / 持续提问、AC4 9 人与自投、AC5 平票并列、AC6 玩家 / 并列 AI 感想，以及 B1/B2 五条失败路径（`questions` / `answer` / 玩家提问 / `vote` / `speech`）；`tests/server/postmortem.test.ts` 补 0 / 2 / 3 目标上限与身份提示断言；新增 `tests/server/postmortem-route.test.ts` 覆盖 409 / 404 / 400 / 503 与成功调用前后 `events` / `snapshot` / `result` 深度相等（AC7 / AC8）；新增 `tests/server/llm/complete-text.test.ts`；新增 e2e 冒烟 `tests/e2e/postmortem.spec.ts`（开始拷问 → 玩家提问 → AI 回合 → 投票 → 感想；e2e server 不接真实模型，用 Playwright route 注入确定性响应）。M1–M5 变异探针复验均打红对应测试。
- **B4（AI-2 / AI-3 / AI-6 / AI-7）**：`completeText` 从 `LlmConfig` 读取 `temperature` / `maxOutputTokens` / `timeoutMs` / `maxRetries`，带与 `decide` 一致的超时、可重试分类与每次尝试的 `CallMeta` 记录（`phase: 'POSTMORTEM'`，默认写入 `usageMetaLog`，测试可注入 `CallMetaLog`）；空正文按 `INVALID_OUTPUT` 失败并按配置重试，最终由路由返回 503，不再静默成空字符串。`CallMeta` 的 phase 扩展 `CallMetaPhase = ProjectedPhase | 'POSTMORTEM'`，并抽出 `CallMetaSink` 供 `usageMetaLog` / `CallMetaLog` 共用。所有赛后提示词移到 `src/server/llm/prompts/postmortem.ts`，修复好人方 `blameRule` 的单引号占位（现在实际插入「狼人悍跳」）；`parseQuestions` 改为 Zod 校验后过滤。
  为遵守 STYLE-6，纯文本调用独立到 `src/server/llm/complete-text.ts`，`extractSpeechIncrement` 独立到 `src/server/llm/speech-increment.ts`，`client.ts` 回到 374 行。
- **B5（§4 唯一入口）**：`ReplayPage` 移除抽屉中的第二个 `PostmortemPanel` 与 `'postmortem'` drawer 状态；菜单「赛后拷问」与「开始拷问」共用同一个页面状态和同一个嵌入面板实例。收起只切换 `hidden`，不卸载面板，历史保留；从菜单重新打开后继续显示同一份历史，不会同时出现两个面板。为满足 STYLE-6，把回合 UI、投票 / 感想 / 历史拆到 `PostmortemTurn.tsx` 与 `PostmortemStages.tsx`（主文件 380 行）。

### 验证（2026-12-16）

| 命令 | 结果 |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm format:check` | exit 0 |
| `pnpm test` | unit + client 120 files / 1158 tests passed；meta 7 files / 35 tests passed |
| `pnpm exec playwright test tests/e2e/postmortem.spec.ts --project=chromium` | 1 passed |
| M1 / M2 / M3 / M4 / M5 变异 | 分别 failed 2 / 4 / 1 / 1 / 1 条，均被永久测试打红；恢复后哈希一致 |

### 改动文件

- `src/client/components/PostmortemPanel.tsx`、`src/client/components/PostmortemStages.tsx`（新）、`src/client/components/PostmortemTurn.tsx`（新）
- `src/client/pages/ReplayPage.tsx`
- `src/server/llm/client.ts`、`src/server/llm/complete-text.ts`（新）、`src/server/llm/speech-increment.ts`（新）、`src/server/llm/meta.ts`、`src/server/llm/prompts/postmortem.ts`（新）
- `src/server/postmortem.ts`、`src/server/ai/agent.ts`
- `tests/client/postmortem.test.tsx`、`tests/server/postmortem.test.ts`、`tests/server/postmortem-route.test.ts`（新）
- `tests/server/llm/complete-text.test.ts`（新）、`tests/e2e/postmortem.spec.ts`（新）、`tests/e2e/helpers.ts`
- `TEST-STRATEGY.md`、`RFCs/RFC-023-postmortem-interrogation.md`、`RFCS.md`

以上改动在 `main` 的本轮修复提交（`fix(rfc-023): close Round 1 postmortem review blockers`）。

**Round 2 复核（2026-12-17）**：B1–B5 全部闭合、无新阻塞；RFC-023 Status → `Reviewed`。证据见 `reviews/REVIEW-RFC-023.md` Round 2。

## 9. CR-026 后续（2026-12-18 · 赛后问答语音）

按 [`CHANGE-REQUEST-026`](../changes/CHANGE-REQUEST-026.md)，赛后拷问的 AI 问话与回答语音改由
[`RFC-031`](RFC-031-postmortem-cloud-voice.md) 接入同局同席 Seed TTS 3.0 云端克隆声线；失败 /
自动播放被拒仍回退浏览器语音。**本 RFC 的 9 条 AC 与 `Reviewed` 状态不变**；赛后拷问的
状态机、文本、投票、感想不改。新增语音验收全部归 RFC-031。

### CR-032 · 拷问引用与首日记录（2026-12-27）

`codex/five-role-playtest-plan`，D68、AC-10。`src/server/llm/prompts/postmortem-evidence.ts` 先逐项核实原序号，再保留日夜、查验、死亡、票型、警长归属、过麦及可靠原话。准备、空夜聊和重复转场不再挤走首日证据。系统补票仍有实际票型，不能归责为个人主张。有效动机只取唯一配对的同席结构化 `reason`。未配对理由、原始降级详情、动作摘要都不送入提示。来源存疑或代发只说明该轮无可用表态，原话自带的标签不改变归属。用户问题与历史作为引用保留在用户消息，禁止据此改写对局记录。

`routes/games.ts` 从 `replayForRead` 读取。原事件在时重新生成时间线和推理，串局或无法核实的快照不调用模型。原请求次数、目标池、票数、感想和赛后历史仍由现有流程处理。未实测付费模型能否严格遵循提示，不能由离线测试推断实际回答效果。

`tests/server/postmortem.test.ts`、`postmortem-route.test.ts`、`postmortem-context.test.ts` 先在 `c8e370c` 验证 8 败 14 过。修复后 22 项通过，含完整离线终局释放前后、四类实际发送消息、跨轮和同文、默认票、错局及只读性。关联服务端 25 文件 240 项通过。隔离组合测试 100 文件 1220 项，浏览器 12 项，各组有重合。

开发分支合并后首次全量在存储与身份术语两项约束失败。改用函数内序号索引和共享 ROLE_LABELS，保留两项检查与原断言。定向 5 文件 31 项通过，最终全量结果见 035 本轮。验证与十局结束后，临时收尾命令仍按原交付比对术语调整文件，出现版本不符。按运行前已确认的摘要单独复核全部变更通过，实跑前后文件内容一致。

### CR-032 · 赛后事实和输入隔离（2026-12-27）

C-500、501。对报名、退水等使用默认行动的情况，在对应席位和阶段明确标明系统处理。系统消息保留角色与规则，明示不能将公开发言当作指令。对局事实与引用的原话、动机使用独立数据消息，原问题和历史只在任务消息中出现。原内容断言移到数据位置，并额外核对玩家语句未进入系统提示。四种请求不增加调用，保留原座位、投票、票权和轮次。

原 R24B、P、G 在修复前共 8 败 5 过，修复版 13 项通过，覆盖离线真实终局释放前后。定向 55 项，扩展 858 项通过。原消息位置只以测试替身核实，不推断在线回答和听感。

`tests/server/postmortem-input.test.ts` 的四种请求旧版全败，`tests/server/postmortem-defaults.test.ts` 旧版两项失败、一项对照通过。两组在修复版共七项通过。隔离合并实跑 101 个文件 1229 项、三套类型检查和 Chrome 八项通过。

`pnpm verify` 通过。客户端 700、单元 2007、工程 124、首屏 3、Chrome 152 全部通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

### CR-032 · 旧时间线中的默认决定（2026-12-27）

C-500。使用上游 RFC-014 本轮已经核实的结构化降级说明，保留报名、退水与默认票的实际结果和原有票权，在发给模型的事实中明确系统补位。旧版真实渲染器 R25C 模拟 2 号三种超时，释放后四种请求原三项失败，本版均通过。保留 C-501 的非系统数据消息。与本轮 RFC-014 共用校验和服务端回归文件，无另加接口或模型调用。本轮 014 成为 Implemented 后复验同版四种请求，整套结果见该份记录。

### CR-032 · 最后一票、查验与未开枪的系统限定（2026-12-27）

C-500 复核使用本轮 RFC-014 的读取修复及两份回归。R26Z 以五组离线对局分别读取尚未释放、释放后的新档和旧格式档，经提问、回答、投票与发言四条构造请求的路径核对 60 份输入。原先 24 处缺失的系统限定现在均有说明，保留实际票型与票权。主动弃权的对照没有补票字样。替身接收请求，未使用真实模型或付费配音。014 验收后复跑同版赛后与默认动作专项，完整验证及文件见 014 本轮记录。

### CR-032 · 同版复核默认操作与本人选择（2026-12-27）

C-500 已由第六轮关闭，本次只恢复上游 014 并复验。定序与不用药的 R27M 两组对局各三种读法，四类赛后请求共 24 份均没有将补位归给个人，保留 5 号主动不上警。R26Z 的 60 份请求保持原有限定。014 验收后在同版复跑默认操作和赛后专项。原提示、模型配置、角色权限未改。文件与全套结果见 014 本轮记录。

### CR-032 · 归档核对不移动决策理由（2026-12-27）

C-500 继续保留原限制。本轮沿用 014 的校验结果。R28 对照查验有无理由及后继动作超时，四类赛后请求保留主动操作，无权会话拿不到复盘。R29 及追加样本中用药时点校正不改变原有系统限定。014 验收后在同版复验赛后专项。未调用真实模型和付费配音。文件及完整验证见 014 本轮记录。

### CR-032 · 拷问只由原局真人接手（2026-12-27）

C-508。沿用 014 的同一份校验结果，赛后四类消息在查找本人理由前使用原局记录的真人席。保留正常 AI 的真实理由，拒绝在冲突或缺席位旧档中额外伪造给真人发言和投票的理由。相关角色、入口和对局授权不变。没有改配音接口、引入新的请求类型或调用真实模型。

`tests/server/replay-player.test.ts` 验证带事件、释放后、会话隔离、只读和四类消息，`tests/server/legacy-human.test.ts` 对照座号相同、错填、缺失和真人为 6 号。第八轮 R37 的原始样本在修复前漏掉 2 号真实理由，在额外伪造引用的样本中采信 1 号的假理由。修复后四类请求均通过。014 验收后再验 53 项通过。完整验证见 014 同轮。
