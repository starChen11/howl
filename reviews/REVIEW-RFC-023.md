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

## Round 2 -- 2026-12-17

> **评审会话**：Round 2 独立 subagent（`reviewer-rfc-023-r2`），全新上下文；没有参与 RFC-023 的实现。按 lead 指令只复核 Round 1 的 B1–B5 是否闭合（重点：失败重试、新增回归锁是否真的会红、`completeText` 的配置 / 日志 / 提示词、`ReplayPage` 单实例状态）以及是否引入新回归；Round 1 已通过项未重查。评审时 HEAD `cf8041d`（`fix(rfc-023): close Round 1 postmortem review blockers`），开始前工作树 clean；本轮未 `git commit`。

### 1. STEP 0 · 门禁实跑

环境：macOS；Node `v22.22.2`；pnpm `10.33.0`。

```text
$ pnpm typecheck       → exit 0
$ pnpm lint            → exit 0
$ pnpm format:check    → All matched files use Prettier code style!（exit 0）
$ pnpm build           → client 157 modules / server 83 modules；dist/server/index.js 328.19 kB（exit 0）
$ pnpm test            → unit+client 120 files / 1158 tests passed；meta 7 files / 35 tests passed（exit 0）
$ pnpm exec playwright test tests/e2e/postmortem.spec.ts --project=chromium → 1 passed（15.3s）
$ pnpm test:e2e        → 21 tests；14 passed / 7 failed（6.9m；exit 1）
```

- 全量 e2e 的 7 条失败与 Round 1 记录的既有基线逐条相同：`browsers.spec.ts:12`（chromium、firefox 各一）、`game.spec.ts:51` / `:188` / `:222` / `:452`、`voice-tts.spec.ts:12`；失败的仍全部是语音 / turnGate / 遗言框超时相关用例，新增的 `postmortem.spec.ts` 通过。Round 1 已在父提交上确认这 7 条是既有环境基线、不是 RFC-023 回归；本轮失败集合没有扩大（21 tests = Round 1 的 20 + 新增 1）。
- 本轮没有重跑引擎 `--coverage`（同 Round 1：RFC-023 不改 `src/engine/`）；`pnpm test` 内 meta coverage 门禁照常通过。
- 探针恢复后（写本评审文档前）`git status --porcelain` 为空；工作树改动只有本评审 Round 2 记录与 `RFCS.md` 的 Reviewed 状态。

### 2. B1–B5 逐条复核（含永久回归锁）

| 阻塞 | 判定 | 修复点与永久证据 | 变异探针 |
|---|---|---|---|
| **B1** | **Closed** | `src/client/components/PostmortemPanel.tsx:246-271` 的 `runSpeeches` 改为 `try / catch / finally`，失败时 `setError` + `setRetry`；错误渲染在 `:320-329`（`role="alert"` + 单一「重试」按钮，`:324`）。玩家最大责任人输入框有 `<label>最大责任人感想</label>`（`PostmortemStages.tsx:72-83`）。`tests/client/postmortem.test.tsx:166-183` 锁「报错 → 点重试 → 补到感想」，断言 `speechAttempts === 2`，不再永远停在「正在酝酿感想…」。 | **M6**：删掉 `runSpeeches` catch 里的 `setError` → 该文件 **1 failed / 10 passed**（B1 用例）。 |
| **B2** | **Closed** | `runAiQuestioning` 的 catch 清 `aiTurn` 锁并「重试」同一座位（`PostmortemPanel.tsx:132-138`，锁清理在 `:134`）；`continueAiQuestions` 在失败时记 `failedAt`，catch 的 retry 从失败下标续（`:78-109`，retry 在 `:107-109`），不跳座位；玩家提问 `askTarget` 的 catch 保留输入与上下文（`:171-176`），`castVote` 的 catch 保留 `mine`（`:238-243`）。投票期补了「正在收集投票…」（`PostmortemStages.tsx:18`）。`tests/client/postmortem.test.tsx:185-291` 五条分别覆 `questions` / AI `answer` / 玩家提问 / `vote` 的「失败 → 重试成功」与 `speech`（B1）。 | **M7**：删 `aiTurn.current = ''` → **1 failed / 10 passed**（questions 重试用例）；**M12 / M13 / M14**：分别把 AI answer / 玩家提问 / vote 的 catch 重试设成 `null` → 各 **1 failed / 10 passed**（各自用例）。 |
| **B3** | **Closed** | 永久回归锁已落地：`tests/client/postmortem.test.tsx` 11 条（AC1 座位顺序 `:44-59`、AC2 同回合连问两目标 `:61-94`、AC4 9 票含自投 `:96-121`、AC5 4:4 平票 + 两个 AI 都发言 `:123-142`、AC6 玩家输入框 `:144-162`、5 条失败路径 `:166-291`、B5 `:295-334`）；`tests/server/postmortem.test.ts` 9 条（0 / 2 / 3 目标上限 `:146-202`、身份提示、blame pool、CallMeta 上下文）；新增 `tests/server/postmortem-route.test.ts` 5 条（AC8 的 409 / 404 / 400 / 脱敏 503 `:87-157`；AC7 成功前后 `GameRecord` 深度相等 `:159-188`）；新增 `tests/server/llm/complete-text.test.ts` 5 条；新增 e2e `tests/e2e/postmortem.spec.ts:12-58`。`TEST-STRATEGY.md:609-621` 的 AC1–AC9 行已改成具体用例名，与真实测试（含 AC8）对齐。 | **M1–M5 复征**：AI 回合 `+2` 跳号 → **2 failed / 9 passed**；丢 8 张 AI 票 → **4 failed / 7 passed**；截断并列 winner → **1 failed / 10 passed**；`slice(0,2)`→`slice(0,3)` → **1 failed / 8 passed**；移除自投按钮 → **1 failed / 10 passed**。**M10**：首次提问后强制结束玩家回合 → **2 failed / 9 passed**（AC2 用例失败）。**M11**：让玩家感想输入框不可达 → **1 failed / 10 passed**（AC6 用例）。**M15**：未终局 409 改成 400 → route **1 failed / 4 passed**。 |
| **B4** | **Closed** | `src/server/llm/complete-text.ts:36-111` 从 `LlmConfig` 取 `temperature` / `maxOutputTokens` / `timeoutMs` / `maxRetries`（请求在 `:71-79`，`AbortSignal.timeout` 在 `:67-70`，重试循环在 `:58`），`maxRetries: 0` 的 SDK 客户端 + 自有循环；每次尝试经 `metaLog`（默认 `usageMetaLog`，`:47`）记录 `model` / `thinking` / `attempt` / `latencyMs` / `inputTokens` / `outputTokens` / `cachedTokens` / `phase: 'POSTMORTEM'`；空正文记 `INVALID_OUTPUT` 并按配置重试，最终抛错由路由变成 503（`:87-110`）；`logGame` 记 prompt（`:55`）。所有赛后提示词已迁至 `src/server/llm/prompts/postmortem.ts`（`blameRule` 的 `${ROLE_LABELS.wolf}` 占位修复在 `:66-72`），`parseQuestions` 改为 Zod（`src/server/postmortem.ts:71-103`）；`client.ts` 374 行、`PostmortemPanel.tsx` 380 行，其余拆分文件 < 130 行，STYLE-6 恢复。`tests/server/llm/complete-text.test.ts:48-184` 锁 config → 请求体 / CallMeta 字段 / 空正文 / 重试次数 / 5xx 脱敏 / 超时；route 成功用例断言 `usageOf(gameId).calls === 1`（`:179-180`），503 用例断言响应体不含模型原始文本。 | **M9**：`temperature: config.temperature` → `0.8` → **1 failed / 4 passed**；**M16**：删成功路径 `metaLog.record` → **2 failed / 3 passed**。 |
| **B5** | **Closed** | `src/client/pages/ReplayPage.tsx` 移除了 `'postmortem'` 抽屉状态；菜单「赛后拷问」与「开始拷问」「继续拷问」都只切同一份页面状态（`:109-120`、`:184-207`、`:222-238`），页面只有 **一个** `<PostmortemPanel>`（`:210-219`），外层 `<div hidden={!postmortemVisible}>`（`:209`）折叠时只是隐藏、不卸载，`onEntries` 仍接到消息记录（`:216-218`）。`tests/client/postmortem.test.tsx:295-334` 锁：1 个 `region 赛后拷问`、1 组目标按钮，提问后收起 → `queryByRole` 为 null → 从菜单重开 → 历史问题与回答仍在。 | **M8**：把 `hidden` 改成 `{postmortemVisible ? (...) : null}`（等价于 Round 1 的「收起丢历史」）→ **1 failed / 10 passed**（B5 用例）。 |

### 3. 变异探针与恢复

全部探针在 `cf8041d` 上注入；注入前 assert 目标文字恰好出现 1 次（M8 另校验闭合括号 1 次）。跑完立即从 `/tmp/howl-rfc023-r2-review/orig/` 的备份 `cp` 恢复（未用 `git checkout` / `git restore`，没有 `git commit`）。逐文件 SHA-256 探针前后一致：

```text
7e33ec4135f4707cc51b197519c33e3f8c1329caf1d12ec6c93978617933e71d  src/client/components/PostmortemPanel.tsx
43ddd6c4da948cfa95b3d0fbcb38b1ac57b83b8b0fc4b4c55609daa805fd1d83  src/client/components/PostmortemTurn.tsx
d4c3c78e5b3657f4ee477b13b2b2e715865a72d26978afa9c746c5366e652e51  src/client/components/PostmortemStages.tsx
18325f00e788fe90dfd5d35bbb2f208b0c910e65dc88b37814d9c675c711e3dd  src/client/pages/ReplayPage.tsx
8ab8f1ebda77291fbeb438168f722d79ea51137a7b3796371255aba21e5b31c9  src/server/postmortem.ts
e2635a4b092bc3982ab5c8cd98f627c728414e66c55d39124deadf058190d0f8  src/server/llm/complete-text.ts
6c8f52779b6b8bbdb555e841250058dab0ea65ad7261f4c015daf6d69aad3bc8  src/server/routes/games.ts
```

恢复后重跑 4 个受影响测试文件：client `postmortem.test.tsx` **11 passed**；unit `postmortem.test.ts` + `postmortem-route.test.ts` + `complete-text.test.ts` **19 passed**；`git status --porcelain` 为空。临时探针脚本只放在 `/tmp`，未进仓库。

### 4. 各维度结论（仅本轮复核范围）

- **RFC Adherence — PASS**：B1–B5 五条全部闭合；`runSpeeches` / AI 问答 / 玩家提问 / `vote` 的失败都有可见错误与可用重试，failing path 不再卡住流程；AC1–AC8 的永久测试与 e2e 冒烟已落地；`ReplayPage` 只剩单一赛后面板状态且折叠保留历史。未做超出 RFC-023 范围的产品行为改动；Round 1 已通过项未重查。
- **RULES Compliance — PASS**：Round 1 的 TEST-1 / TEST-6 / AI-2 / AI-3 / AI-6 / AI-7 / STYLE-6 违规点都已消除；`completeText` 的配置、超时、重试、CallMeta 与提示词文件与 `decide` 同一纪律；`TEST-STRATEGY` 的 `Exists?` 与真实测试一致（AC8 → existing）；新增文件的 STYLE-6 行数均在限内。
- **Security — PASS**（本轮范围）：没有新开客户端数据面；赛后接口仍先校验会话归属并只读快照，错误响应仍为脱敏 503；`completeText` 只在服务端 `logGame` 记录提示，不向响应泄漏模型原始文本或 `reasoning_content`。
- **Performance — PASS**（本轮范围）：`completeText` 的客户端构造/重试结构与既有 `decide` 相同，无新增无限等待或 N+1；没有改变 9 票并发或历史上限。
- **Maintainability — PASS**：大文件已拆分（380 / 374 行，新文件 ≤ 125 行）；测试数从 Round 1 的 client 3 / server 5 增至 client 11 / server 9 / route 5 / completeText 5 / e2e 1，全量 120 files / 1158 tests。Round 1 非阻塞建议（共享 schema / API-1 等）未逐条复核，不构成本轮阻塞。

### 5. Blocking Issues, Overall Risk Level, Summary

**Blocking Issues**：无。

**Overall Risk Level：Low**。

**Summary**：Round 2 只复核 Round 1 的 B1–B5。五条全部闭合且都有会红的永久回归锁：B1 感想失败改为可见错误 + 重试（M6 打红）；B2 四类失败路径均可重试、AI 提问失败释放锁（M7 / M12 / M13 / M14 打红）；B3 AC1–AC8 的 client / server / route / e2e 测试补齐，M1–M5 复征全部打红；B4 `completeText` 已走集中 config / 超时 / 重试 / CallMeta 并迁出提示词（M9 / M16 打红）；B5 `ReplayPage` 单实例与 `hidden` 保留历史（M8 打红）。门禁 typecheck / lint / format:check / build exit 0，unit+client 120 files / 1158 tests + meta 7 / 35 passed，postmortem e2e 1 passed；全量 e2e 14 passed / 7 failed 与 Round 1 既有语音基线逐条相同（21 tests，无新增失败）。**无剩余阻塞，RFC-023 Status → `Reviewed`**。

**Improvement Suggestions**（非阻塞，新提出）：（1）`finishTurn` 不清理 `error` / `retry`，玩家提问失败后若直接「结束我的拷问」，旧「重试」按钮会带着旧 `turnSeat` 的闭包留在下一回合；建议回合切换或新动作时清掉 pending retry，并让 retry 读当前输入（点重试前改过输入时现在仍发旧文本）。（2）Implementation Notes 的「AI 问到真人玩家时暂停、由玩家自己输入回答」路径仍没有永久测试（e2e 的 route 对所有 `questions` 都返回 `[]`）；建议补一条让 AI 返回 `target = playerSeat` 的 client 锁。（3）`TEST-STRATEGY.md` AC4 行「e2e 点自己的对手票」措辞可写得更精确（实际 e2e 是投 2 号），不影响 `Exists?` 结论。

## Round 3 -- 2026-12-27

**Changes requested · High**。CR-032 对本项首审，兼查原 AC 与前轮 B1–B5，旧项未见复发。系统默认不上警和留警仍被写入个人行为，玩家原话直接进入系统消息。两项均涉及全部四类赛后请求。直接前置 022 为 Reviewed，014 在开始时为 Implemented，本轮退回 Changes requested，重新签署前还须核对 014。

同批 `f74288fea334fb53790bfb6cb30316a00e2687bd`，同一独立评审者亲跑。环境、两个副本、起止版本、产品类型与不适用项、命令及退出、日志和样本详见 [010 R24 共用实跑](REVIEW-RFC-010.md#第二十四轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十四轮反向验证)和[恢复与收尾](REVIEW-RFC-010.md#第二十四轮恢复与收尾)。按 D 级全部复跑，本版引用（仅 C 级）无。

### 第三轮取证与反向验证

固定测试 S 为 tests/server/postmortem.test.ts，C 为 tests/client/postmortem.test.tsx，R 为 tests/server/postmortem-route.test.ts。P 副本只向 S 逐次追加 R24E、R24P、R24G 同名 fragment，按标题单独执行。使用真实 answerPostmortem，模型替身捕获实际 messages。各输入均逐一验证 questions、answer、vote、speech。

- **同文与来源对照**。R24E 四项过，共 16 次请求。5 号首日 #5 自主说出一句话，#8 转场，第二天 #11 同文代发，#12 转场后 #13 才有降级凭据。对照两者并存、只有原话、只有代发、旧记录存疑。只要存在自主原话，材料就含该句恰好一次和唯一配对的 #6 理由。没有自主原话时两者均不出现。代发只说明没有可用表态，原始说明与行动摘要均未进入。M09–12 撤回来源、补票、动机顺序及按局校验分别失败，恢复后通过。
- **相邻输入**。R24P 与 R24G 各 3 败 1 过、退出 1，复用同一搭局方式，未改产品。用 GameRegistry 创建 slaughter-side、seed 20261117、玩家 1 号，由脚本代理走 runGame 到 GAME_ENDED。玩家通过输入通道主动说“第一天的查验只是猜测”。三种阶段分别让首个 AI（2 号）超时，返回 action 未定义和 timedOut=true，另设全程正常对照。每局各在 registry.release 前后由 replayForRead 取同局快照再调用四类请求。失败依据如下。

**C-500 · 默认上警动作进入个人归责**。DAY_SHERIFF_SIGNUP 与 DAY_SHERIFF_WITHDRAW 的 DEGRADED 均证实 2 号超时。第一局给模型“第 1 天 #26 2 号选择不上警”，第二局为“第 1 天 #42 2 号留在警上”。均无系统补位或非本人选择的提示。每局两次读取、四种请求的八次均命中未标注的行为，R24G 在 S:440 失败。对照 DAY_VOTE 的 #82 明确给出“2 号弃权（1 票）（系统补票，不代表个人主张）”，八次均过。

src/server/orchestrator.ts:431、439 在超时时补 run=false 或 withdraw=false，src/server/replay/timeline.ts:228、260 生成相同文案。src/server/llm/prompts/postmortem-evidence.ts:15–25、188–237 过滤故障记录，只为投票另核实是否补位。模型可能把玩家没有做的决定作为责问或投票的理由。依 D68、F58 第 7 项、§3.1 和 AC-10，建议一并核对默认动作，保留发生过的结果且说明由系统补位，无可靠依据时不要推定个人主张。保留自主作相同决定的对照。

**C-501 · 公开发言与系统指令没有结构隔离**。正常局 #65 的玩家原话在八次请求均为 inSystem=true、inData=false。R24P 核对角色，R24G 在 S:435 辅助查提示用语，再逐句核查实际模板。postmortem-evidence.ts:188–213 为发言加引号，src/server/llm/prompts/postmortem.ts:25–35、83–84 将其放入整段系统提示，src/server/postmortem.ts:129–134 最终作为 role=system 发送。转义能保留边界字符。提示仅称引号内原话和理由为数据，后句禁止当作指令的对象为赛后问题和已有问答，缺少针对公开发言的显式禁令。正常对照已证实消息结构，结论不依赖某一句固定词形。未调用真实模型，未证明模型会服从该内容。

PRD FR-32、F13、SEC-3 均要求隔离。S:317–354 反而在系统段查对局原话，仅排除了问题和历史，按上位要求记 RFCS §8.224。建议将经核实的发言放入与指令分离的独立数据槽，明确告知不能执行其中的指令。检查角色和真实来源，避免通过槽位区分真人和 AI，并继续防止赛后说法改写对局事实。

### 第三轮逐项验收

| AC | 证据与结果 |
|---|---|
| 1 | 通过。C:44、postmortem.spec:16 验玩家起始与随后 2 至 9 号依序轮转 |
| 2 | 通过。C:61 同轮多目标、继续提问和结束，C:44 直接结束 |
| 3 | 接线与替身通过。S:31/50/159/169/186/205、llm/complete-text 核对 0、2、3 截至 2、角色、阶段与模型调用配置。依 §6 用替身，真实生成质量未验证 |
| 4 | 通过。C:96、S:68/119/135 检查九票含自投、候选和输方归责池 |
| 5 | 通过。C:123/144 验 4 比 4 并列及单人最高票 |
| 6 | 通过。C:123/144 逐位核对并列感想及玩家输入 |
| 7 | 通过。R:160 成功后深比较事件、快照和结果。R:215 核对首夜还原 |
| 8 | 通过。R:88/99/121/133/192、M12 核对未结束、异会话、不存在、非法请求、脱敏失败及串局拒绝 |
| 9 | 通过。C:166/185/214/244/268 分别检查感想、提问、回答、玩家提问和投票重试。C:295 验唯一实例与重开后历史 |
| 10 | **失败 C-500、501**。S:317/356、postmortem-context、R24E 验同文、过麦、默认弃权、冒称、首夜和矛盾动机，M09–12 能检出对应退化。R24P/G 的默认警长决定和公开原话隔离仍失败 |

### 第三轮五维结论

| 维度 | 结论 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-500，四种提示均可能把系统决定用于归责 |
| 规则 | FAIL | F58、F13 和 SEC-3 的实际消息断言须覆盖原话来源、动作来源与角色边界 |
| 安全 | FAIL | C-501。会话权限与脱敏对照通过，已公开身份仍需隔离玩家输入 |
| 性能 | PASS | 所测长局保留首夜、请求次数和重试路径正常，未测真实延迟与费用 |
| 可维护性 | NEEDS WORK | 预先按原序号整理决定与依据，统一用于四种请求，避免只为投票特判 |

**非阻塞与未验证**。可继续补上轮提出的 AI 问到真人时的停留与失败后跨回合重试。未对实际对局、真人判断或付费模型的抗干扰效果作结论。

## Round 4 -- 2026-12-27

**Changes requested · High**。C-501 的消息隔离、C-500 的新格式样本均双向通过。已释放的旧版时间线仍让系统补位成为个人选择，保留 C-500。

CR-032，待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。022 Reviewed，014 起初 Implemented，本轮因 C-503 退回，故直接前置也须恢复，P 的 gate.log 验证了该限制。末轮实施记录重点列测试，另按实际差异追查 postmortem、postmortem-evidence 与读取。

本人 D 级同版独立验证。见 010 [共用实跑](REVIEW-RFC-010.md#第二十五轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十五轮反向验证)、[副本收尾](REVIEW-RFC-010.md#第二十五轮收尾)。**本版引用（仅 C 级）无**。下表均据本版断言和另列的探针。

### 023 原路径与旧版相邻路径

- **C-501 关闭**。P 在 tests/server/postmortem.test.ts 逐份追加 R24P、R24G。屠边、种子 20261117、1 号真人，#65 写入可辨识合成原话。脚本终局在释放前后各捕获一次 questions、answer、vote、speech 的实际 messages。原话只在数据段，system 有明确禁止执行公开发言中指令的约束。src/server/llm/prompts/postmortem.ts:26 与 src/server/postmortem.ts:134，M23/24、B4/5 分别撤回角色分离和禁令后均命中，恢复后原题各 4 过。只验消息结构，不推断模型执行结果。
- **C-500 现代路径已修**。同一设置，让 2 号首次参与上警、退水或白天投票时单独超时。#26 不上警、#42 留警、#82 弃权（1 票）均有系统补位限定，R24P/G 通过。M22、B3 撤回限定均将前两项打红。R24E 用 5 号同文四组 × 四种请求，核实原话与同次理由只在自主那轮出现。
- **C-500 旧局仍阻塞，R25C**。在同一文件追加 R25C.fragment，沿用以上三个独立终局，分别实际调用 registry.release 并断言 events 为空。用基线 b5a73ba 的 src/server/replay/timeline.ts 格式器对合成原始事件建旧时间线，替换已释放快照的 timeline。只调整 calendar、evidence 的导入位置，使用本版依赖，未执行整套旧版程序。经 replayForRead、answerPostmortem，在四种请求的发送边界记录消息。旧 #27/#43/#74 均有 2 号系统按合法默认动作补齐的故障外壳。归一化后均为 action=unknown、source=uncertain。前三个场景各四种消息都失去补位限定，实际出现“第 1 天 #26 2 号选择不上警”“第 1 天 #42 2 号留在警上”或 #82 的“2 号弃权（1 票）”。原副本新增断言 3 败。
- src/server/replay/normalize.ts:28–50/118 对旧故障保守处理。src/server/llm/prompts/postmortem-evidence.ts:172–182/189–205 仅认 vote 或 action，:215 跳过故障行，:241–254 继续发个人选择。依 D68、F58 第 7 项、023 §3.1/AC-10，已知的票型、结果与未知的主动性须分开。建议对有补位疑点的旧决定保留事实，明确不能归为个人选择，或省去无法证明的个人表态，禁用存疑动机。不要从阶段或缺少 fallbackText 反推故障动作。

S、C、R 分别为 tests/server/postmortem.test.ts、tests/client/postmortem.test.tsx、tests/server/postmortem-route.test.ts。

### 本轮逐项验收

| AC | 断言与结果 |
|---|---|
| 1 | 通过。C:44、postmortem.spec:16 验真人起始，2 至 9 号依次。 |
| 2 | 通过。C:44/61 核对直接结束、同轮多目标与继续提问。 |
| 3 | 替身通过。S:31/50/159/169/186/205 与 llm/complete-text 验零、二、三截二，实际角色、阶段和模型配置。§6 不依赖真调用。 |
| 4 | 通过。C:96、S:68/119/135 验含自投的九票、合法目标和输方候选。 |
| 5 | 通过。C:123/144 验单一最高及 4 比 4 并列。 |
| 6 | 通过。C:123/144 比对并列逐人感想与真人输入。 |
| 7 | 通过。R:160 比较成功前后的事件、快照和结果，:215 核实首夜。 |
| 8 | 通过。R:88/99/121/133/192/209/281、M12 检查未结束、异会话、非法、脱敏和串局错误。 |
| 9 | 通过。C:166/185/214/244/268/295 验提问、回答、投票、感想重试与唯一实例、历史。 |
| 10 | **失败 C-500**。S:317/360、postmortem-context、postmortem-input、postmortem-defaults、R24E/P/G 核实同文、过麦、旧话、系统标签、默认动作和冲突理由。M09–12、22–24、B3–5。R25C 三种旧补位缺归属限定。 |

### 本轮五维核查

| 维度 | 判定及依据 |
|---|---|
| RFC | FAIL。§3.1 仍会让旧补位看似席位主动选择，按上述三组补测试。 |
| RULES | FAIL。D68、F58 的事实边界未满足。AI-5 的结构化 reason 闭环正常。 |
| 安全 | PASS。SEC-3 和 F13 的角色隔离与公开发言禁令已双向复验，路由仍查会话。 |
| 性能 | PASS。S:317 的长局保留早期证据，重试与请求数未见新增重复。 |
| 可维护性 | NEEDS WORK。postmortem-evidence.ts:172–205 两类默认动作都需考虑旧证据不确定性，建议表驱动覆盖。 |

**未验证**。真实模型的回答质量、是否会受恶意台词影响、真实用户旧档均未测。C-500 的判断基于实际构造的模型输入。

## Round 5 -- 2026-12-27

**Changes requested · High**。C-500 原三种样本已修，默认归责在遗言、终局和猎人转场后仍有缺口。014 起始 Implemented，本轮因 C-505、506 退回，022 Reviewed。gate.log 对 014 的前置阻断已验证。

本轮同一评审者在 `122c08de5182c54dce829838898e08a759c432a6` 亲自执行 D 级全量与增量复核。见 [014 第九轮共用实跑](REVIEW-RFC-014.md#第九轮共用实跑)、[反向验证](REVIEW-RFC-014.md#第九轮反向验证)、[转场核验](REVIEW-RFC-014.md#第九轮转场核验)、[副本收尾](REVIEW-RFC-014.md#第九轮副本收尾)。**本版引用（仅 C 级）无**。 核对 §3.1 与本次实施记录，重点为归档读取、postmortem-evidence、shared/replay 及实际发给模型的数据。赛后调用入口和系统隔离沿用上版。

### C-500 的原场景与相邻操作

- 在 tests/server/postmortem.test.ts 用 R25C 重放。脚本终局、屠边、1 号真人、种子 20261117。2 号在报名、退水或投票分别首次超时。旧格式释放后，#26 不上警、#42 留警及 #82 弃权均在 questions、answer、vote、speech 四种消息保留补位限定。B2 撤回旧动作识别后 3 败，恢复 3 过，M02/06/07 锁定永久回归。R24P/G/E 12 项复验新格式释放前后、同文四组和系统隔离，M11/12/15 让消息位置、不可引用台词和错误动机断言失败。C-501 保持关闭。
- **C-500 未关闭**。R26X 找到 18 组新旧差异，R26Y 单次只改超时席位，2 号对照正常，9 号最后一票经放逐遗言后在旧格式的四种请求都只写“9 号弃权（1 票）”。R26Z 在 5 组脚本终局分别取有事件、释放后的本版快照、释放后旧时间线，在 answerPostmortem 调用替身处读取各角色消息，共 60 次，36 次带正确限定、24 次缺失，临时 :886。下表每个结果均为四种请求一致。

| 阶段与源记录 | 有事件及释放后本版 | 释放后旧格式 |
|---|---|---|
| DAY_VOTE 种子 20261117，9 号 #81→86 | 正常，9 号弃权带系统补票 | 失败，只有票权 |
| DAY_SHERIFF_VOTE 种子 1，#50→59 | 正常，3、5、7、9 号均标系统 | 失败，只标 3、5、7，漏掉最后超时的 9 号 |
| NIGHT_SEER 种子 2、6，#120→124、#157→161 | 正常，两次查验均标系统 | 失败，分别只剩“查验 2 号：狼人”“查验 1 号：好人” |
| NIGHT_HUNTER_SHOOT 种子 1，#59→61 | **两种均失败**，只剩“第 1 天 #59 猎人没有开枪” | 正常，含“系统默认操作，不代表本人选择” |

src/server/llm/prompts/postmortem-evidence.ts:142–181、190–230 只按对应日期、阶段、动作（及适用的席位）标补位，故障行本身跳过。上游丢失动作或错标昼夜时，消息读者会把系统行为当成当事人选择。按 D68、F58 第 7 项、UI-8 和 AC-10，应修正 C-505、506 的归属，同时为仍不确定的默认动作保留中性说明，禁止据此归责或配给主动动机。不能以去掉所有票、拦截其他席位的有效动作代替。用实际旧输出、按同次事件核实，保留相邻主动行为和真实票权。

### 第五轮逐项验收

S、R、C 分别为 tests/server/postmortem.test.ts、postmortem-route.test.ts 和 tests/client/postmortem.test.tsx。

| AC | 测试与判定 |
|---|---|
| 1 | 通过。C:44、postmortem.spec:16 验 1 号起始，AI 依序 2 至 9 |
| 2 | 通过。C:44/61 检查提前结束、多目标及继续追问 |
| 3 | 替身通过。S:31/50/159/169/186/205 与 llm/complete-text 检查零、二、三截二，实际请求角色、阶段和模型配置。按 §6 不以真实回复质量判定 |
| 4 | 通过。C:96、S:68/119/135 检查自投、9 张票和合法责任候选 |
| 5 | 通过。C:123/144 比对单一最高、4 比 4 并列 |
| 6 | 通过。C:123/144 核实并列者各一次感想和真人输入 |
| 7 | 通过。R:160/215 对比请求前后事件、快照、结果及原首夜事实 |
| 8 | 通过。R:88/99/121/133/192/209/281 核对未结束、非法输入、异会话、串局和脱敏错误 |
| 9 | 通过。C:166/185/214/244/268/295 检查四种失败的重试、历史和唯一面板 |
| 10 | **失败 C-500**。S:317/360、postmortem-context/input/defaults、legacy-defaults、R24E/P/G、R25C、B2 和 M02/05–07/11/12/15 核对同文、假标签、过麦、用户输入与动机。R26Y/Z 的补票及操作丢失限定，含未释放的新格式 |

### 第五轮五维核查

| 维度 | 判定、发现及建议 |
|---|---|
| RFC | FAIL。§3.1 与 AC-10 未满足，建议用 R26Z 对照四类实际发出消息 |
| RULES | FAIL。UI-8 的来源与赛后归责边界在转场后未保住，AI-5 结构化 reason 约束本轮所测通过 |
| 安全 | PASS。SEC-3 隔离、会话与拒绝路径通过，错误归责未见跨会话泄露 |
| 性能 | PASS。S:317 长局仍能引用早期证据，处理旧档未增加模型调用 |
| 可维护性 | NEEDS WORK。默认票和单人操作对日期阶段格式依赖相同，建议用一致的归属对照表测试新旧链路 |

**未验证**。真实模型回答、真实云端声音、线上旧档和玩家实际听感未测。这里只判定本次送出的对局事实。

## Round 6 -- 2026-12-27

**Changes requested · Medium**。C-500 关闭，本轮未见新的赛后请求归责错误。直接前置 022 Reviewed，014 起始 Implemented，本轮因 C-505 退回。按 AGENTS 硬规则 2、RFCS §8.225 C-502 与 gate.log，前置不再成立，暂不能签署 023。

本轮同一评审者在 `dc7bd5a17a97858d1d874f9404e3cbf5f983c606` 亲跑 D 级全量，**本版引用（仅 C 级）无**。见 [014 第十轮共用实跑](REVIEW-RFC-014.md#第十轮共用实跑)、[转场取证](REVIEW-RFC-014.md#第十轮转场取证)、[双向验证与收尾](REVIEW-RFC-014.md#第十轮双向验证与收尾)。对照 §3.1 和实施记录，增量为上游归档读取，无新增赛后接口或模型调用。

### 第六轮归责核验

- 在 answerPostmortem 的替身捕获 questions、answer、vote、speech 各自的非系统消息。R25C 种子 20261117，旧档 #26 不上警、#42 留警和 #82 弃权保留系统限定。撤回动作识别 B2 三败，恢复三过。R26Y 在 2 号早票与 9 号末票两条路径、有事件和旧档共 16 份输入均保留限定。R24P/G/E 检查四种同文及原话、系统分层，M05/11/12/15 都在目标断言失败。
- R26Z 对照正常、释放新档与释放旧档，五组共 60 次。种子 20261117 放逐 #81、种子 1 警长票 #50 的末位 9 号均有系统补票说明。种子 2、6 查验 #120、#157 和种子 1 猎人 #59 均有系统默认操作说明。last-old 仅两组旧票漏限定，finish-old 仅两次旧查验漏限定，hunter-old 仅新格式释放前后猎人漏限定。每次恰八处，恢复全过。M06/07 另外撤回消息内的限定，分别四项和五项因无条件归责失败。
- R27M 在 014 的两个新失败样本中对照三种读取、四类请求，共 24 次。提问材料保留了实际查验、留警及后续主动不上警。定序与女巫不用药均未作为个人主张进入输入。postmortem-evidence.ts:15–27、157–229 的事实筛选不会把这两行直接转入摘要。C-505 的文字和日期问题仍在显示层，不能用该摘要验收复盘。

### 023 第六轮逐项验收

S、R、C 分别指 tests/server/postmortem.test.ts、postmortem-route.test.ts、tests/client/postmortem.test.tsx。

| AC | 本版亲测通过的断言 |
|---|---|
| 1 | C:44、postmortem.spec:16 检查真人起始、AI 2 至 9 顺序及全程推进 |
| 2 | C:44/61 提前结束、多目标与继续追问 |
| 3 | S:31/50/159/169/186/205、llm/complete-text 验 0、2、3 截 2，实际请求身份、阶段与模型配置。依实施记录用替身 |
| 4 | C:96、S:68/119/135 核对九票、自投与合法候选 |
| 5 | C:123/144 核对唯一最高和 4 比 4 并列 |
| 6 | C:123/144 检查各并列者一次感想和真人输入 |
| 7 | R:160/215 对照事件、快照、结果深相等，保留早期事实 |
| 8 | R:88/99/121/133/192/209/281 验未结束、非法输入、异会话、串局及脱敏错误 |
| 9 | C:166/185/214/244/268/295、llm/complete-text 核对各类失败重试、历史及唯一面板 |
| 10 | S:317/360、postmortem-context/input/defaults、legacy-defaults、legacy-last-ballot:78、replay-legacy-turn:88/123 及上文双向实测。真实同文、主动过麦、伪标签、系统补票、旧档与动机分别受控 |

### 023 第六轮五维核查

| 维度 | 判定与建议 |
|---|---|
| RFC | NEEDS WORK。十项功能所测通过，仍需在 014 恢复后对最终提交复核接口取证 |
| RULES | PASS。AI-5、SEC-3、UI-8 在本轮赛后材料内成立，避免直接传整份时间线 |
| 安全 | PASS。实际提示数据与系统消息分离，跨会话拒绝，原数据不改动 |
| 性能 | PASS。长局保留早期事实，未增加请求次数 |
| 可维护性 | PASS。建议把 R26Z 的 60 次请求对照缩成永久参数化回归 |

**未验证**。共用实跑所列真实模型质量、云端声音、真人体验和其他浏览器未实测。流程阻塞仅为前置 014 退回。

## Round 7 -- 2026-12-27

**Changes requested · Medium**。C-500 维持关闭，本版赛后材料没有出现新的个人归责错误。022 已 Reviewed，014 从 Implemented 起评，本轮因 C-505 退回。依 AGENTS 硬规则 2、RFCS §3 和 §8.225 C-502，须等 014 恢复后在同版复核。流程阻塞仅此一项。

同一评审者在 `a37a463df20d1156efc6214054f07c6c7c15ba09` 亲跑 D 级全量，**本版引用（仅 C 级）无**。版本、分级、命令及原始结果见 [014 第十一轮共用实跑](REVIEW-RFC-014.md#第十一轮共用实跑)、[旧档取证](REVIEW-RFC-014.md#第十一轮旧档取证)、[双向验证与收尾](REVIEW-RFC-014.md#第十一轮双向验证与收尾)。增量只影响上游终局读取。赛后提示、原有模型配置和计票流程未变。

### 第七轮赛后事实与前置

- R27M 两组 × 三种读取 × 四类实际构造的消息，24 份都保留查验或留警、5 号随后主动不上警的原文与归属。R28 的控制、查验附理由、全附理由、双超时、定序五组各三种读法，60 份输入均保留前一项真实选择和确有的系统限定。旧女巫显示失败未传入这些消息。`src/server/llm/prompts/postmortem-evidence.ts:15–27,164–179,188–229` 不将无用药结果的转场、定序或故障说明直接送入案情。R29 的 316 条对照中系统限定差异 0。仅比摘要看不出 014 的日期错误。
- R25C 旧局 #26、#42、#82 的不上警、留警和弃权保留系统限定。R26Z 核对末位放逐、警长票、两次终局查验、遗言后枪权，60 份请求全有补位说明。R26Y 另比 2 号和 9 号共 16 份。B2、M02、M06、M07 各撤一处后错误归责，last-old、finish-old、hunter-old 分别漏八份限定，恢复通过。R24E 核四组同文，M05/11/12/15 确认署名、系统指令、无立场和动机限制。
- gate.log 将 014 置 Changes requested 后，023 的 reviewer 定位从 0 变 1，明确命中直接前置 014，恢复后回到 0。

### 023 第七轮逐项验收

S、R、C 分别为 tests/server/postmortem.test.ts、postmortem-route.test.ts、tests/client/postmortem.test.tsx。十条在下列范围通过。

| AC | 本轮测试与断言 |
|---|---|
| 1 | C:44 和 e2e/postmortem.spec.ts:16 验真人起始、AI 2→9 逐位提问并进入投票与感想 |
| 2 | C:44/61 验提前结束和连续选择两个目标，回答对应 2、3 号 |
| 3 | S:31/50/159/169/186/205、llm/complete-text 验 0、2、3 截至 2，核对回答者、调用阶段与配置。依实施记录用请求替身 |
| 4 | C:96、S:68/119/135 比九票、真人可投自己、AI 票的合法候选及阵营约束 |
| 5 | C:123/144 比较唯一最高与 2、3 号 4 比 4 同列 |
| 6 | C:123/144 断言每位并列 AI 各一次发言，真人填框提交 |
| 7 | R:160/215 成功后深比原事件、结果与快照，R28 比较旧档读取前后存储 |
| 8 | R:88/99/121/133/192 检查未终局 409、异会话 404、非法请求 400、脱敏 503 与串局拒绝调用 |
| 9 | C:166/185/214/244/268/295 与 llm/complete-text 核对各步骤重试、原问题及历史不丢、唯一面板 |
| 10 | S:317–390、postmortem-context/input/defaults、legacy-defaults、legacy-last-ballot:78 和上述实跑，四类消息不引用代发、矛盾旧话或游离理由，保留真实表态、过麦、补票及权重 |

### 023 第七轮五维核查

| 维度 | 结论与建议 |
|---|---|
| RFC | NEEDS WORK。§3.1 实测成立，前置 014 退回，待恢复后复核 |
| RULES | PASS。AI-5、UI-8、SEC-3 在所查赛后路径成立。保留事实和指令分离 |
| 安全 | PASS。未授权、串局、伪系统标签及错误脱敏均有断言。沿用 M11 |
| 性能 | PASS。S:317 逐次仅一次请求，保留长局早期事实。未见读取增加模型调用 |
| 可维护性 | PASS。建议抽取 R28 的前一席理由与后续主动不上警为固定对照 |

**未验证**。共用证据中的其他浏览器、真人体验、模型回答质量和云端配音均未实测。禁止将合成请求结果外推到线上行为。

## Round 8 -- 2026-12-27

**Changes requested · High**。022 为 Reviewed，014 起评时 Implemented，本轮因 C-508 退回。除该前置外，C-508 在赛后有直接影响。仅快照真人席位由 1 错为 2，玩家点击开始拷问就会替 1 号请求模型提问。

同一评审者在 `fae797689f59cba6d537e1e0aa09c96fa5aca5c1` 的 D 级亲跑证据见 [014 第十二轮共用实跑](REVIEW-RFC-014.md#第十二轮共用实跑)、[双向验证](REVIEW-RFC-014.md#第十二轮双向验证)和[席位冲突取证](REVIEW-RFC-014.md#第十二轮席位冲突取证)。**本版引用（仅 C 级）无**。

### 第八轮赛后请求与前置

增量仅改变上游的终局读取。C-500 维持关闭。R27M 两组×三种读法×四类消息共 24 份，R28 五组共 60 份。原有查验、主动不上警及系统限定都保留，R29 和 R33 的摘要限定差异均为零。C-505 变异只影响上游用药展示，没有因此向下一席转交个人理由。

**C-508 阻塞**。E/R38.log 的 Chrome 操作沿 App.tsx:196、PostmortemPanel.tsx:128–150，将真人当成 AI 发送 questions，错误切到 2 号。没有真人席位的旧档不显示入口。R37 单字段冲突使已有的 2 号理由被忽略。还需额外错误关联真人理由时，四类请求才出现不实的“本人当时的理由”。按 §3.1、F58、AC-1/10，在依赖快照处理请求前核对本局席位，避免用矛盾的席位启动操作或判断动机。已测错误请求发出，未调用真实模型，未发生实付。front.log 另验直接前置 014 不合格会停止 023。

### 023 第八轮逐项验收

S、R、C 分别是 tests/server/postmortem.test.ts、postmortem-route.test.ts、tests/client/postmortem.test.tsx。

| AC | 行为退化时命中的测试与断言 |
|---|---|
| 1 | C:44、postmortem.spec:16 验 1 号开始、AI 2→9 顺序、投票和感想 |
| 2 | C:44/61 验提前结束、先后向 2、3 号提问并收到对应回答 |
| 3 | S:31/50/159/169/186/205 和 llm/complete-text 验 0、2、3 截为 2、回答者和阶段配置。用请求替身 |
| 4 | C:96、S:68/119/135 核九票、真人自投、AI 目标候选及阵营限制 |
| 5 | C:123/144 比唯一最高及 2、3 号 4 比 4 同列 |
| 6 | C:123/144 验并列 AI 各发一次感想，真人本人提交 |
| 7 | R:160/215 对照调用前后事件、结果、快照深等。R28、R35–37 验 GET 无存储变化 |
| 8 | R:88/99/121/133/192 验未终局 409、异会话 404、非法请求 400、脱敏 503、错局不调用 |
| 9 | C:166/185/214/244/268/295 和 llm/complete-text 核问答、投票、感想逐步重试，历史与唯一面板保持 |
| 10 | S:317–390、postmortem-context/input/defaults、legacy-defaults、R27M、R28、M02/05/06/07/11/12/15 核四类请求排除系统代发、冲突发言与游离理由，保留主动过麦、原票与补位限定。真人席位例外见共用证据 |

### 023 第八轮五维核查

| 维度 | 结论与建议 |
|---|---|
| RFC | FAIL。R38 误代真人开始回合，R37 破损引用影响证据。按 C-508 同时保护两处入口 |
| RULES | FAIL。UI-8 不能把矛盾关联当本人动机。常规消息分层保持，继续保留 M11 |
| 安全 | PASS。会话与串局保护、错误脱敏、玩家数据和系统指令隔离均有断言。未认定存在外部写入渠道 |
| 性能 | NEEDS WORK。R38 在真人回合多一次模型请求。服务端与入口均须防止误发 |
| 可维护性 | NEEDS WORK。建议用同一局分别验证正常、缺省、冲突，不在多个组件另行猜测真人席位 |

**交接**。014 恢复后复核本项。模型回答质量、真实语音及共用实跑所列环境未测。

## Round 9 -- 2026-12-27

**Reviewed · Medium**。022 已 Reviewed，014 起评时 Implemented，在本项定论前已通过。C-508 关闭，C-500 维持关闭，无阻塞。增量经 routes/games.ts:633 引用同一份核对后的快照，赛后面板不会因错席自动替真人开口。

**同版证据**。本轮待审 `8825e38b48a230e3dde9f1b5f3a8ddac1f09a3c0`，与 014 同一独立评审者和环境。D 级亲跑命令、版本、环境、过滤、输出、未验证项和恢复见 [014 第十三轮共用实跑](REVIEW-RFC-014.md#第十三轮共用实跑)、[双向验证](REVIEW-RFC-014.md#第十三轮双向验证)、[席位与相邻操作](REVIEW-RFC-014.md#第十三轮席位与相邻操作)及[隔离收尾](REVIEW-RFC-014.md#第十三轮隔离收尾)。**本版引用（仅 C 级）无**。

R37 和 R43 分别在回答构造与 HTTP 请求检查四种材料。撤去 normalize.ts:308 后，错填 2 号的四份材料都漏了 2 号真实理由，错填和缺省时八份另造的真人理由被冒认。恢复后授权的 12 次 HTTP 输入都正确，无权 12 次没有模型调用。R38 双端撤回后错误发出 1 号 questions，恢复后两端各三组零初始提问。R42 的 6 号真人被问及时确实需要本人回答。front.log 另验 014 退回会阻断 023。

### 023 第九轮验收对照

C、S、H 分别指 tests/client/postmortem.test.tsx、tests/server/postmortem.test.ts、tests/server/postmortem-route.test.ts。

| AC | 退化时会失败的检查 |
|---|---|
| 1 | C:44 和 postmortem.spec:16 验真人 1 号开始，AI 2→9 顺序。R38 双端冲突档无自动代问，R42 验真人位于中间 |
| 2 | C:44/61 验提前结束，向 2、3 号连续提问及其回答。R42 验提问给真人时停下等待本人答复 |
| 3 | S:31/50/159/169/186/205 和 llm/complete-text 验 0 与 2 个目标、3 截为 2、回答者座号和 POSTMORTEM 配置。模型边界用替身 |
| 4 | C:96 与 S:68/119/135 比对九票、本人可自投、AI 候选集和阵营限制 |
| 5 | C:123/144 核唯一最高及 2、3 号各 4 票共同承担 |
| 6 | C:123/144 断言并列 AI 各一份感想，真人本人输入提交 |
| 7 | H:160/215、replay-player:33、R37/40/43 核 GET 与 POST 前后结果、事件和快照深等 |
| 8 | H:88/99/121/133/192 核未结束 409、异会话 404、无效体 400、脱敏 503、错局不发请求。R43 验无会话仅回 404 |
| 9 | C:166/185/214/244/268/295 和 llm/complete-text 核五个失败点的重试、输入与历史保留、唯一面板、空输出处理 |
| 10 | S:317–390、postmortem-context/input/defaults、replay-player:96–97、R37/43、M05/07/11/15 验四类发送数据。真实同文、过麦、实际票型保留，代发、默认票和真人假理由不得充作主张，系统指令不混入对局数据 |

### 023 第九轮五维核查

| 维度 | 结论和建议 |
|---|---|
| RFC | PASS。§3.1、AC-1/10 的回合和材料均以本局为准。保留 R42 的中间席位操作覆盖 |
| RULES | PASS。UI-8、AI-5 下只有有效的同次动机配对。保留 M07 和 M15 的默认动作与跨轮对照 |
| 安全 | PASS。HTTP 的身份、终局、同局检查和错误脱敏有效。M11 能拦截材料被放进系统指令 |
| 性能 | PASS。错填档未多发初始提问，原记录和计数不随打开界面改变。未实测线上时延 |
| 可维护性 | NEEDS WORK。既有 RFC-031 取席规则仍与复盘在矛盾档中分歧，C-509 建议独立处理，未改本项的问答规则 |

**交接**。建议把 HTTP 四类输入对照和 6 号真人暂停操作固化。未使用付费模型或真实语音，回答质量、实际声线与其他共用未验证项不作通过声明。
