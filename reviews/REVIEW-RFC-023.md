# REVIEW-RFC-023 · 赛后拷问与最大责任投票

- **评审日期**：2026-12-16
- **评审对象**：HEAD `f09ae49ae0f7a132faa808261909b881cf5cbbdc`（`main`）；RFC-023 实现 `e3eedd1`，后续修复 `ba3056d` / `13d1de5` / `450beea` / `06766e7`
- **评审依据**：`PRD.md`（Product Type / FR-42）、`FEATURES.md`（F58）、`RULES.md`（ARCH / AI / SEC / DATA / API / UI / A11Y / TEST / STYLE）、`RFCs/RFC-023-postmortem-interrogation.md`、`TEST-STRATEGY.md`（RFC-023 小节）、`changes/CHANGE-REQUEST-017.md`
- **评审方式**：全新上下文；只读仓库并实跑，没有参与 RFC-023 的实现；没有 `git commit`
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-16

### 1. STEP 0 · 门禁实跑

环境：macOS；Node `v22.22.2`；pnpm `10.33.0`；评审开始时工作树 clean。

```text
$ pnpm typecheck
tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
eslint .
（无诊断，exit 0）

$ pnpm format:check
Checking formatting...
All matched files use Prettier code style!（exit 0）

$ pnpm build
✓ 155 modules transformed（client）
dist/server/index.js  325.31 kB │ gzip: 93.38 kB
✓ built in 29ms（server）
（exit 0）

$ pnpm test
 Test Files  118 passed (118)
      Tests  1136 passed (1136)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（unit+client 1136，meta 35；exit 0）

$ pnpm test:e2e
Running 20 tests using 1 worker
  13 passed／7 failed（6.6m；exit 1）
```

- e2e 的 7 条失败为 `browsers.spec.ts:12`（chromium / firefox）、`game.spec.ts:51`、`:188`、`:222`、`:452`、`voice-tts.spec.ts:12`；快照全部卡在第 1 夜的语音 / turnGate，导致 `waitForMyTurn` 超时或遗言框不出现。**这与 RFC-022 Round 2 在代码父提交 `17f48bf` 上记录的同 7 条一致**；`17f48bf..f09ae49` 只改了文档与本评审无关的 RFC-022 说明。本轮单跑 `browsers.spec.ts:12` 仍同样超时。因此我不把它归因于 RFC-023。
- `HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=42`：跑完 1 局；成 1 / 败 0；平均 158.0 条事件、0.1 秒（exit 0）。
- 未另跑引擎 `--coverage`：本 RFC 不改 `src/engine/`，`TEST-2` 的引擎覆盖率门禁不适用；`pnpm test` 内已有 meta coverage 门禁运行。

### 2. Product Type 与检查范围

`PRD.md:20-22` 写明 **game（主）+ web app（交付形态）**。本轮对赛后功能检查了服务端模型接口、只读快照边界、客户端状态机、键盘/语义入口与测试门禁；没有改动引擎规则循环，未对引擎核心循环另加检查。

按 PRD 显式跳过且对 RFC-023 也无新增契约的项目：平台认证、帧预算与目标硬件、手柄等专用设备、存档 / 读档版本化、账号与登录、按资源的授权（单人对局，但本接口仍有会话归属检查）、SEO、离线可用与多端同步。赛后环节新出现的语音播放（`speakAnnouncement`）属于 RFC-025 的既有能力，本轮只确认它没有阻断主流程，不重新评审语音能力本身。

### 3. 逐条验收标准：会红 / 不会红

| AC | 实现与证据 | 测试锁判定 |
|---|---|---|
| 1 · 9 个座位按 1→9 顺序 | `PostmortemPanel.tsx:97-98,164,186` 每次 `turnSeat + 1`，实现常规路径正确。 | **FAIL（无有效锁）**：`tests/client/postmortem.test.tsx:54-74` 只等投票出现，不记录/断言 `questions.seat` 顺序。M1 把 AI 回合推进改成 `+2`、跳过 3/5/7/9 号，3 条客户端测试仍全绿。 |
| 2 · 玩家可多目标提问，也可提前结束 | 单个玩家回合内每次提问后清空目标与输入（`PostmortemPanel.tsx:147-153`），可再次选择；结束按钮存在（`:352-354`）。 | **部分 FAIL**：`postmortem.test.tsx:65` 锁了提前结束；`:31-51` 只问了一个目标，没有第二轮提问。把提问一次后强制结束回合的回归不会被任何测试发现。 |
| 3 · AI 问 0～2 个目标，回答来自真实模型 | `parseQuestions` 过滤后 `.slice(0, 2)`（`postmortem.ts:158`）；客户端逐条请求 `answer`（`PostmortemPanel.tsx:84-95`）；server 用注入的 `complete` 断言回答与身份提示。 | **FAIL（上限无锁）**：有 0 目标（`postmortem.test.tsx:57` 的 `[]`）、1 目标解析（`tests/server/postmortem.test.ts:31`）、回答身份（`:50-66`）测试；没有 2 目标与上限测试。M4 把 `slice(0, 2)` 改为 `slice(0, 3)`，5 条 server 测试全绿。真实模型调用仅由假 `complete` 注入验证，属常规边界。 |
| 4 · 9 人各一票，可投自己 | `PostmortemPanel.tsx:193-208` 对 8 个 AI 席位并发请求 `vote`，加上玩家自己的票；`:370-380` 列出含自己的 9 个投票按钮。 | **FAIL（无有效锁）**：唯一投票测试只点「投 2 号·狼人」，不校验 8 个 AI 票请求、总票数或自投。M2 把 8 个 AI 投票全部过滤掉，3 条客户端测试仍绿；M5 从投票按钮里删掉玩家自己，仍 3 条全绿。 |
| 5 · 最高票 / 并列者共同承担 | `PostmortemPanel.tsx:210-216,387` 汇总票数、保留所有最高票；`winners` 数组逐个渲染。 | **FAIL（平票无锁）**：唯一流程测试 9 票全投 2 号，只有一个 winner。M3 把 `topSeats` 截成 `.slice(0, 1)`、丢掉平票并列者，3 条客户端测试仍绿。没有并列 winner 测试。 |
| 6 · 最高票者（并列者）发表感想，玩家用输入框 | `PostmortemPanel.tsx:225-250,385-421` 对并列 AI winner 各发 `speech`，玩家 winner 显示输入框；单个 AI 感想路径有测试（`postmortem.test.tsx:55-73`）。 | **FAIL（只锁单 AI winner）**：没有玩家输入框提交断言，也没有多个并列者都发言的断言。删掉玩家输入框或只让第一个并列者发言，现有测试都不会红。 |
| 7 · 不改变原对局结果 | 路由只 `registry.getGame` 读 `record.snapshot`，把快照传给 `answerPostmortem`；不见写事件流或改记录（`games.ts:600-626`、`postmortem.ts:165-235`）。 | **FAIL（无 integration 测试）**：`TEST-STRATEGY.md:617` 写 integration / existing，但 `tests/server/postmortem.test.ts` 只直接调用 `answerPostmortem`，没有经过 HTTP 路由，也没有前后 `events` / `snapshot` / `result` 不变断言。 |
| 8 · 非终局 / 无权限返回错误 | `games.ts:601-608`：无会话归属或不存在统一 404；未结束返回 409；`:609-616` 非法 body 400；`:618-625` 模型异常 503。逻辑看起来成立。 | **FAIL（无测试）**：没有任何 route 测试；`TEST-STRATEGY.md:618` 还标 `planned`。AC8 是 Should，但它的计划测试没有落地，按 TEST-1 仍是 finding。 |
| 9 · 模型失败显示可见错误，不破坏复盘 | 普通战败路径部分显示 `error`（`PostmortemPanel.tsx:99-103,121-123,154-156,218-220`），但 AI winner 感想 effect（`:225-244`）没有 `catch`；首个 AI 提问失败后无重试且状态机停住。见 P-FAIL-SPEECH / P-FAIL-AI-QUESTION。 | **FAIL（实际行为）**：没有永久失败测试。P-FAIL-SPEECH：可见错误 `false`、unhandled rejection 1、一直显示「正在酝酿感想…」；P-FAIL-AI-QUESTION：报错后请求数不再增加、无任何可用按钮、仍在 `questioning`。 |

**TEST-6 的 e2e**：`grep -RIn "postmortem\|赛后拷问" tests/e2e` 无命中；F58 是 Must 级用户可见功能，却没有任何 Playwright 冒烟。现有 e2e 不覆盖 AC1–AC9 的任何一条，也不验证「开始拷问 → 提问 → 投票 → 感想」在真实页面上可走通。

### 4. 行为探针与变异探针

所有源码探针注入前都 `assert` 目标文字恰好存在 1 次；跑完立即用 `/tmp/howl-rfc023-review/backup/` 的备份以 `cp` 恢复，未用 `git checkout` / `git restore`，没有提交。探针前后哈希：

```text
cd873a5c71e135ab003a5936c607b38db724cab7e64ffe83cd541848e596971e  src/client/components/PostmortemPanel.tsx
9110fc00017ea8dfc8ce5ca8af87130f6af446df5bd27d84f9aa2e4f58049a84  src/server/postmortem.ts
```

临时测试已删除；恢复后 `git status --porcelain` 为空，重跑 `pnpm test` 仍为 **118 files / 1136 tests + 7 files / 35 tests 全绿**。

#### 行为探针（临时组件测试，均已删）

- **P-FAIL-SPEECH**：让 AI winner 的 `speech` 请求 reject。输出 `{"visibleError":false,"unhandledCount":1,"hasPendingSpeech":true}`；断言「有可见错误、无 unhandled」失败。根因是 `PostmortemPanel.tsx:230-240` 的 `Promise.all(...).then(...)` 没有 `catch`，也没有 `finally` / `setError`。
- **P-FAIL-AI-QUESTION**：玩家 1 号结束回合，2 号 AI 的首次 `questions` 请求抛错。输出 `{"requestsAtError":1,"requestsAfterWait":1,"retryButtons":[],"visibleError":true,"votingVisible":false}`；错误可见但永久停在 AI 回合，无重试或继续入口。`aiTurn.current` 已锁定 `q:2`，effect 依赖未变化不会重跑。
- **P-DUP**：从菜单的「赛后拷问」入口打开抽屉、问一问后关闭再打开：输出 `{"historyBeforeClose":1,"historyAfterReopen":0,"targetButtons":2}`。抽屉的 `PostmortemPanel` 随抽屉卸载丢光历史；在已点「开始拷问」打开嵌入式面板后再点菜单，会同时出现两个互相独立的 `PostmortemPanel`（两个「2 号·狼人」目标按钮）。见 `ReplayPage.tsx:108-111,174-182,316-322`。

#### 变异探针（均只跑定向测试）

| 探针 | 注入 | 定向测试结果 | 证明 |
|---|---|---|---|
| M1 | `PostmortemPanel.tsx:98` AI 回合 `turnSeat + 1` → `+ 2`（跳号） | `tests/client/postmortem.test.tsx` 3 passed | AC1 顺序无回归锁 |
| M2 | `castVote` 中 `.filter((seat) => seat !== playerSeat)` → `.filter(() => false)`（不发 8 个 AI 票请求） | 3 passed | AC4 「9 人各一票」无锁 |
| M3 | `winners` 的 `topSeats` 加 `.slice(0, 1)`（只留第一个并列者） | 3 passed | AC5 平票共同承担无锁 |
| M4 | `postmortem.ts:158` `.slice(0, 2)` → `.slice(0, 3)` | `tests/server/postmortem.test.ts` 5 passed | AC3 0～2 上限无锁 |
| M5 | 投票按钮 `SEATS.map` → `SEATS.filter((seat) => seat !== playerSeat).map`（去掉自投） | 3 passed | AC4 可投自己无锁 |

### 5. 评审维度

#### 5.1 RFC Adherence — **NEEDS WORK**

- AC9 的实际行为失败：AI winner 感想请求失败时 unhandled rejection、没有可见错误，界面永远「正在酝酿感想…」（B1）。
- 同一「两个入口」问题同时违反 §4「所有提问与回答保留在页面上」：菜单里的抽屉路径关掉就丢历史，而且可以和嵌入面板并存为两套独立状态机（B5）。
- AC1～AC8 的常规路径在代码上基本成立，但 TEST-1 要求的「会红」测试大量缺失或更弱（B3）。`TEST-STRATEGY.md` 把 AC1～7、AC9 标成 `existing`，与实际测试不符；AC8 标成 `planned` 却没有落地。
- 没有未记录的、可以接受的实现偏离；刷新后对话不保留已在 Implementation Notes 明示。RFC 未要求在页面刷新后保留。

#### 5.2 RULES Compliance — **NEEDS WORK**

- **TEST-1 / TEST-6**：见 §3、§4 和 B3——9 条 AC 无一条具备完整的回归锁；无 F58 的 Playwright 冒烟。
- **AI-2 / AI-3 / AI-7**：RFC-023 新增的 `completeText`（`src/server/llm/client.ts:269-280`）把 `temperature: 0.8`、`max_tokens: 800` 写死，忽略 `config.temperature` / `config.maxOutputTokens`；SDK `maxRetries: 0` 且没有自己的重试循环，忽略 `config.maxRetries`；没有记录模型名、模式、耗时、输入/输出/缓存 token。`src/server/llm/config.ts:24-25` 的注释还专门说明 800 容易只够思维链而没正文，这里却再次把 800 写死，且 `content === ''` 时静默返回空串。
- **AI-6**：`src/server/postmortem.ts:173-235` 的所有赛后提示词都以模板字符串内联在调用处，没有放进独立提示词文件。
- **STYLE-6**：`src/client/components/PostmortemPanel.tsx` 444 行，超过 400 行上限。
- **STYLE-7 / 文档漂移**：`TEST-STRATEGY.md:611-619` 的 `Exists?` 与真实测试不符（AC8 仍为 planned）；RFC Implementation Notes 中「99 文件 / 970 用例 / e2e 16」是历史快照，本轮 gate 实测是 118 / 1136 / 35 与 e2e 13 passed。
- **API-1**（较早既有模式，非本轮新引入但新端点仍沿用）：请求 schema 写在 `src/server/postmortem.ts:12-63` 而非 `src/shared/`；`api.ts:141` 把响应直接 `as PostmortemResponse`，没有 Zod。建议至少把新端点的共享请求/响应 schema 放到 `src/shared/postmortem.ts`。
- SEC-1 / SEC-5 / SEC-7、ARCH-1 / ARCH-2：本轮未发现违规。没有写事件流，没有把完整状态交给客户端；错误响应是脱敏的 503 文本。

#### 5.3 Security — **PASS**

路径为 `POST /api/games/:id/postmortem`，先 `resolveSession`，再要求 `session.gameIds.includes(record.gameId)`；非法归属和不存在同为 404，不泄露存在性。只有 `finished` 且有 `snapshot` 才读快照；没有写状态、事件流或返回 `reasoning_content`。玩家输入只进入模型提示与 React 文本节点（自动转义），服务端用 Zod 校验长度与座位范围；错误响应不含模型原始响应体。会话/未结束/503 分支没有永久测试，已记入 B3，而不是安全漏洞。

#### 5.4 Performance — **PASS**

投票用一次 `Promise.all` 并发请求 8 个 AI 票，没有逐席串行；`contextText` 只取时间线最近 80 条、推理最近 30 条，有界。没有发现 N+1 或无限等待。重复入口会重复发起模型调用，归入 B5 的 UI 状态问题。`completeText` 忽略重试配置、且写死 800 的可靠性问题归入 B4 / 5.2。

#### 5.5 Maintainability — **NEEDS WORK**

- 测试覆盖（B3）和两套独立状态机（B5）是主要维护风险；修复应优先合并状态来源、补齐 AC 级测试。
- `PostmortemPanel.tsx` 超过 400 行，可把投票 / 感想 / 历史列表拆出。
- `src/server/postmortem.ts:116` 是单引号字符串，`${ROLE_LABELS.wolf}` 不会被插值，模型实际看到字面量 `${ROLE_LABELS.wolf}悍跳…`。语义还能读通，但显然不是作者想写的提示词；建议改成模板字符串并补一条提示词断言。
- 玩家最大责任人的感想输入框（`PostmortemPanel.tsx:400-405`）没有 `<label>` / `aria-label`，无障碍名称为空；同文件其它输入框都有 label。建议为它补可访问标签，并纳入键盘路径 e2e。
- `speech` effect 无错误分支；`busy` 只在选区投票期间禁用按钮，没有「正在收集投票…」的可见文字（UI-5 的可见进度在投票阶段缺一条文字提示）。可与 B1 一并处理。

### 6. Blocking Issues

1. **B1（阻塞，AC9）— 模型失败在「最大责任人感想」路径成为 unhandled rejection，界面没有可见错误且永远停在等待中。**
   `PostmortemPanel.tsx:225-244` 的 `Promise.all(...).then(...)` 没有 `catch`，`error` 不会设置，`speeches` 也不会落值，页面一直显示「正在酝酿感想…」。P-FAIL-SPEECH 实测 `visibleError:false / unhandledCount:1 / hasPendingSpeech:true`，现有永久测试无失败用例。
   建议：给该 `then` 加 `catch`（`setError`），并定义可重试/结束赛后的降级路径；失败后保留手动重试入口或明确允许跳过。

2. **B2（阻塞，AC9 及 AI 回合容错）— 首个 AI 提问失败后，错误虽可见，但流程不可恢复。**
   `PostmortemPanel.tsx:108-125` 的 `catch` 只 `setError`；`aiTurn.current` 已是 `q:<seat>`，effect 依赖 `[phase, turnSeat, playerSeat]` 没变，不会重调，也没有重试按钮。P-FAIL-AI-QUESTION 实测 300ms 后仍只有 1 次请求、0 个按钮、`votingVisible:false`。
   建议：失败时清除或允许重试 `aiTurn` 锁，提供「重试本轮」并保持回合；为提问 / 回答 / 投票 / 感想四类失败各补永久测试。

3. **B3（阻塞，TEST-1 / TEST-5 / TEST-6）— AC1～AC8 没有形成有效回归锁，TEST-STRATEGY 的 `existing` 声明与代码不符，且完全没有 F58 的 e2e。**
   M1～M5 分别证明：跳过半数座位、删掉 8 个 AI 票、丢掉平票并列者、允许 AI 一问三目标、删掉玩家自投，现有测试全绿。另缺 AC2 多目标、AC4 总票数/自投、AC5 平票、AC6 玩家发言/并列者发言、AC7 原对局不变、AC8 权限/非终局的任何测试；`tests/server/postmortem.test.ts` 没经过 HTTP 路由，`tests/e2e/` 无 `postmortem` / `赛后拷问` 命中。
   建议：逐条补永久测试并修正 `TEST-STRATEGY.md:607-619` 的证据；补一条 F58 的 Playwright 冒烟（开始拷问 → 玩家提问 → 自动轮到 AI → 投票 → 感想）。路由测试至少覆盖：未结束 409、不存在/他人 404、非法 body 400、模型抛错 503，以及成功前后 `record.events` / `snapshot` / `result` 不变。

4. **B4（阻塞，RULES AI-2 / AI-3 / AI-6 / AI-7，并带来 AC9 的静默退化）— RFC-023 新增的纯文本调用绕过集中 LLM 配置、重试、日志与提示词文件约束。**
   `src/server/llm/client.ts:269-280` 硬编码 `temperature:0.8, max_tokens:800` 与 `maxRetries:0`，没有使用 `config.maxRetries` / 日志 / 调用元数据；`src/server/postmortem.ts:173-235` 的提示词全部内联。硬编码 800 还可能只耗尽思考预算，`content === ''` 被静默变成空正文，直接变成空白回答而没有错误。
   建议：从 `config` 读取参数、走与 `decide` 相同的超时+重试+`CallMetaLog` 记录（记录的 `phase` 可用独立 postmortem 标识），将提示词迁到独立文件；空正文按失败抛出，让 AC9 的错误路径显示。若确需 800 的短预算，应在 RFC / 配置里说明依据并处理空正文。

5. **B5（阻塞，AC「所有提问与回答保留在页面上」与 §4）— 复盘页同时存在两个独立赛后入口，抽屉关闭后历史丢失。**
   `ReplayPage.tsx:108-111` 的导航按钮始终开启抽屉里的 `PostmortemPanel`（`:316-322`），而 `:174-182` 又有「开始拷问」后的嵌入式 `PostmortemPanel`；两处各有自己的 state。P-DUP 实测：抽屉里问完后关闭再打开，历史 1 → 0；嵌入面板已开始时再点菜单，出现 2 个「2 号·狼人」目标按钮（两套并行状态机）。
   建议：保留一个权威入口 / 把赛后状态提升到 `ReplayPage`（或只在抽屉内，但保持挂载与历史）；不要在已有嵌入面板时再挂第二个实例。补一个入口唯一性与关闭后仍保留历史的回归测试。

### 7. Improvement Suggestions（非阻塞）

- 修正 `src/server/postmortem.ts:116` 的单引号模板占位：`${ROLE_LABELS.wolf}` 当前是字面量；用模板字符串，并用测试断言提示词含实际身份词。
- 拆分 444 行的 `PostmortemPanel.tsx`（投票阶段 / 感想阶段 / 历史列表），满足 STYLE-6。
- 给玩家感想输入框（`PostmortemPanel.tsx:400-405`）加显式 `<label>` 或 `aria-label`，并加键盘路径 e2e。
- 投票期间补充可见「正在收集投票…」状态（目前只有 `aria-busy` 与 disabled 按钮），与 UI-5 的思考进度口径一致。
- `src/shared/postmortem.ts` 只有类型；建议把请求/响应 Zod schema 放共享层，客户端解析响应后再交给面板，避免 `api.ts:141` 的直接类型断言。
- `parseQuestions` 的模型 JSON 只经过手写 `JSON.parse`/字段过滤，没有 Zod 校验；模型返回非空但畸形对象时容易落成 `[object Object]` 问题或静默返回 0 个问题。建议把该返回结构纳入 `AI-4` 的 Zod 校验。
- 给 `completeText` 和 `parseQuestions` 加单测（真实 fetch 用 stub）：能同时锁住 timeout、重试、Token 元数据、空正文与 0/2 上限。

### 8. Overall Risk Level 与 Summary

**Overall Risk Level: High。**

**Summary**：RFC-023 的常规主路径代码基本可用：9 人状态机、提问/回答、投票、最高票与 AI 感想都能在代码中走通，`typecheck / lint / format:check / build` 与 unit+client 118 files / 1136、meta 7 / 35 为绿（e2e 13 passed / 7 failed 是 RFC-022 Round 2 已记录的既有语音基线，不是本 RFC 引入）。但验收测试只有 8 条、没有 F58 的 Playwright 冒烟，5 个变异探针证明 AC1/3/4/5 的核心行为失去回归保护；AC9 的 AI 感想失败会 unhandled rejection 且没有可见错误，AI 提问失败后无法重试；此外存在两套并行赛后状态机会丢历史，以及新增 LLM 调用绕过 RULES 的配置/重试/日志/提示词契约。存在需要先修的阻塞项，**RFC-023 不应置 `Reviewed`，本轮置 `Changes requested`**。
