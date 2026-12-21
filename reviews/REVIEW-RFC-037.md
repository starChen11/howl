# RFC-037 · 复盘关键时刻、事件归属与原话回查 · 独立评审

## Round 1 -- 2026-12-21

**Changes requested · High**。一张已被接受的票会因为另一人的重复提交遭拒而失去动机引用。可解析的快照中，跨日或经过降级的错误引用也会被当作真实对照，且手机首屏可能看不到理由正文。当标签页最后显示局中状态、恢复时对局已释放，页面还会反复读取快照，无法进入复盘。

### 版本与独立性

- 全新评审上下文，未参与实现，无前轮报告。按阶段 8 复核 F71、FR-12/22/26/42/53/56、D19、D66、CR-030 C3、C-309 和测试策略 037 的八行。§2 状态原为 `Implemented`。§3 与 RFC 抬头的 013、014、023、031、034 均为 `Reviewed`。没有 037 直接后继。沿用 014 的完整时间线和授权、034 的按节点查询及 023/031 的单实例语音。
- 原件 `C:\Users\10713\AppData\Local\Temp\howl-r37-evidence-a427`，分支 `codex/rfc-037-replay-evidence`。审查 `28cf103b49f6a0fc4bec65f98d3a7243a124ee8a..fbbc3a5f4cc543e569b14878cfc8a1b215e7115d` 全部 49 个变动文件，均在 RFC §5.3。交接时原件无暂存、未暂存、删除或未跟踪差异。
- 在 `C:\Users\10713\AppData\Local\Temp\howl-037-r1-4bf329` 建立精确指向待审提交的 detached 工作树。无需补丁或额外复制。700 个受控文件逐一比对路径、存在性与字节，按 `git ls-files -z` 顺序累加相对路径与文件 SHA-256 的总摘要为 `3b8ab3d125b1630f2553256e2268bee2e8dc52f0c0c931c35c10e18842fd53d1`，注入前、恢复后和收尾时一致。
- 产品类型为 game + web app。检查游戏事件、投影、可访问性、响应式和生产构建。商店、手柄、实时渲染帧率、账号、SEO、中途存档和多端同步按 RULES §1 不适用。没有更改引擎裁决或批量对局入口，`pnpm selfplay` 不适用，实际跑了脚本替身的完整对局。未调用付费模型或真实云端语音。M-3 真人读屏和 M-6 实体手机输入法未验证，M-7 是 036 构图检查，不属于本项。

### 阻塞项与独立复现

以下 P1–P4 均未修改仓库源码，使用 `HOWL_DIAGNOSTICS=0`、`HOWL_FAKE_AI=1` 和 `node --import tsx --input-type=module` 从标准输入执行。浏览器补验用本轮 `dist/client` 和 Playwright 的 Chrome，将本地文件与测试响应直接交给页面。定向诊断的退出 1 表示观察结果不符合验收，区别于后文环境原因和变异如期失败。

**B1 · C-319 · 同轮被拒绝的重复投票抹掉其他人的有效引用（AC-4）**

- `src/server/replay/evidence.ts:85-116` 只跳过两类审计，除暗投以外的事件都会执行 `casts = []`。`REJECTED` 不会改变已有票、阶段或轮次，却清空用来核实先前投票的记录。此时 `proofOfBallot` 第 47–56 行无法再把已有动机还给原票。
- P1 用 `GameRegistry`、内存存储和 `runGame` 跑 `slaughter-side`，种子 `20261117`，1 号真人每次输入 `skip`。用 `scriptedAgent` 的原行动，给每次 AI 行动加入由席位、阶段、动作、目标构成的结构化 `reason`。当 1 号已投、2 号投给 3 号且审计刚追加时，以当时版本让 1 号再投一次 `abstain`。引擎正常记录 `ALREADY_VOTED`，对局仍可到达终局。解析实际快照并断言 2 号的 `thoughtSeq`。
- 对照组不重复提交，唱票 #125 含 `{"seat":2,"target":3,"halfVotes":2,"thoughtSeq":111}`，退出 0。重复提交组得到 `VOTE_CAST #110 → AI_THOUGHT #111 → REJECTED #112`，唱票 #126 只剩 `{"seat":2,"target":3,"halfVotes":2}`，动机列表仍有 `#111 2|DAY_VOTE|VOTE|3`，`recordedThought` 为 `null`，退出 1。同会话再用 Fastify `app.inject` 调用 `GET /api/games/:id` 和 `POST /api/games/:id/actions`，使用 GET 给出的当前版本。实际输出 `{"get":200,"version":111,"post":200,"after":112}`。终局 `GET /replay` 200 再现同一缺失，断言退出 1。
- 以同一投票轮次维护已接受的暗投，跳过不修改票箱的规则拒绝，仍在换日、换轮、自曝、唱票时隔断。按上述完整引擎路径锁住拒绝前后同一张票的动机，并验证被拒动作没有新动机。

**B2 · C-320 · 有错误引用的快照能把别的决定当成本次原话的动机（AC-2、4）**

- `src/client/replay-evidence.ts:55-100,116-119` 只把有 `speech` 或 `ballot` 证据的中间条目当作阻断。`snapshot.degraded` 记录的是 `DEGRADED` 自身的序号，`recordedThought` 却仅检查理由的序号。`src/server/orchestrator.ts:698-715,746-760` 先记降级、再记理由，两者序号不同。
- P2 给 `ReplaySnapshotSchema.parse` 输入可解析的历史快照，点击 360×720 的“时间线与票型”，再点 #3 的 5 号原话。对照组 #3 引用紧随其后的 #4，显示“该次的动机”。反例一让 #3 指向同席 #9，中间明确有 #4 自曝、#5 第二夜、#6 第二天天亮和 #7 轮流发言，实际输出 `{"key":"day","quote":"第一天的原话","reasons":["第二天的动机"]}`。反例二 #3 引用 #5，#4 是 5 号的降级记录，`degraded=[4]`，实际输出 `{"key":"degraded","quote":"第一天的原话","reasons":["降级后的动机"]}`。两项合并断言退出 1。
- 用 `finishedGame` 再跑完整对局，给首次 `DAY_SPEECH` 的 AI 行动同时返回 `degraded:true` 与结构化理由。实测 5 号原话 #60、降级 #61、动机 #62，服务端正确省略引用，原 `recordedThought` 为 `null`。只在这份内存快照的 #60 添加错误字段 `thoughtSeq:62`，重新解析后，客户端实际返回 `{"seq":62,"seat":5,"kind":"speech","reason":"实局降级的动机","chose":""}`，断言退出 1。
- 在纯函数探针中，第二天的投票也能错误引用第一天同席、同目标的旧理由。原始引擎正常生成的完整日志未观察到这类错配，此项依据是 RFC §2 对已失配引用的明确降级要求。建议在客户端拒绝可明确证伪的跨轮引用，按引用所跨的审计和实际阶段判断，保留合法的末票结算和遗言转场。不能把任何跨夜都一律拒绝。保留动机原列表，只移除失配对照及跳转。

**B3 · C-321 · 手机上常规长度的原话会把整段理由推到首屏外（AC-4、8）**

- `src/client/components/ReplayFocus.tsx:148-165` 和 `ThoughtCompareCard.tsx:65-86` 顺排原话与动机。`src/client/styles/replay-moments.css:79-88,139-147,229-305` 手机仅收窄间距，原话高度没有为动机保留空间。首屏检测目前只覆盖无理由的脚本局，`tests/e2e/replay.spec.ts:85,161-189` 的长文断言还会先主动滚到正文。
- P3 用 `tests/fixtures/finished-replay.ts` 的 `finishedGame` 和原脚本行动，给 AI 每次 `SPEECH` 写入 32 字“昨晚听到前面几个人都在躲开关键问题，所以今天我一定会投三号一票。”重复四次，结构化理由为“这票能够看清二号的立场。”。真实终局快照有 146 条时间线、79 条动机。128 字在 `src/server/llm/prompts/base.ts:48` 建议的 100–150 字内。
- 用同一份已解析快照从谢幕点“进入完整复盘”，等两帧，不滚屏、不开抽屉。360×720 时 `scrollY=0`，原话正文 y=483–683，理由正文 y=731–756，可见高度 **0**，票型按钮 y=788–832。1280×800 时理由正文 y=559–584，可见 25 px，两个视口整页横滚均为 0。首屏理由可见断言退出 1。另用短句样本，手机理由可见 25 px。
- 建议给首屏两段正文各留可读区域，对长原话提供键盘可达的展开或内部滚动。保留全文，测试应在未代玩家滚动时检查两段正文与视口、裁切祖先的交集。另测展开后的末行。

**B4 · C-322 · 局中页面错过终局后，已释放对局的有效快照无法接管（AC-2、014 AC-13）**

- `src/client/use-game-session.ts:39-77,90-104` 在局内读取失败后写入快照，但旧视图仍是局中阶段。此时 `replayReady` 为假，150 ms 的定时器继续拉取。旧视图也让 `src/client/App.tsx:225-236` 跳过复盘分支。原 014 规定释放后能进入复盘，037 §5.2 第 2 行还声称停止重复查询。`tests/client/replay-release.test.tsx:30-62` 只覆盖第一次就 410 或第一次就 FINISHED。
- P4 在同一内存会话以 P1 的种子、玩法和席位跑四局，使用原始 `scriptedAgent`、真人输入 `skip`。第一局刚开始保留 `app.inject` 的局中读取结果。四局终局后，`src/server/store/game-registry.ts:55,257,287-308` 自动释放最早一局，事件数实测 `[0,167,167,167]`。再取第一局和快照，依次得到 `200 NIGHT → 410 → /replay 200`，快照时间线 146 条。将这些实际响应交给 Chrome 的 360×720 页面，模拟标签页在局中暂停，恢复时错过终局。独立调用 `release` 也得到了相同结果。
- 从首次读取就是 410 的页面进入，局中和快照请求各 1 次，出现“进入完整复盘”。同一局首次返回 NIGHT，之后全部 410，快照始终 200，等待入口最多 1.8 秒再等 500 ms，得到 `{"firstActive":true,"reads":16,"replays":15,"enter":0,"errors":[],"headings":["Howl","你的身份","讨论内容"]}`，退出 1。用户停在过时的局中页面，无法进入复盘和重开。
- 建议在释放后由匹配同一局的有效终局快照接管，停止轮询和流订阅，防止过期的局中响应重新覆盖。测试应从已加载的非终局开始，随后返回 410 与快照，断言入口可见、请求数停止增长、按快照模式重开。保留首次 410、终局视图优先及缺模式明确报错的原断言。

### 门禁实跑

Windows，Node `v22.24.0`、pnpm `10.33.0`，仅用本轮副本。下列为关键输出。门禁从副本根目录串行运行，展示时省去依赖及资源清单、成功文件逐条进度、代理提示及部分浏览器进度。除专列的定向命令外没有限制测试选择。变异恢复后整套重跑。表中双列为基线与恢复后的成功结果。

```text
pnpm install --frozen-lockfile                                         exit 0
Lockfile is up to date, resolution step is skipped
Progress: resolved 281, reused 281, downloaded 0, added 281, done

pnpm exec vitest run --project unit --project client --maxWorkers=2 tests/server/replay tests/client/replay tests/client/event-panel.test.tsx tests/shared/schemas.test.ts tests/client/curtain-call.test.tsx tests/client/postmortem-voice.test.tsx tests/client/spectator.test.tsx
Test Files  15 passed (15)
     Tests  161 passed (161)                                          exit 0 / 0

pnpm typecheck                                                         exit 0 / 0
tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
pnpm lint      eslint .                                                exit 0 / 0
pnpm format:check    All matched files use Prettier code style!         exit 0 / 0

pnpm test                                                              exit 1
Test Files  158 passed (158)
     Tests  1538 passed (1538)
Test Files  1 failed | 8 passed (9)
     Tests  7 failed | 63 passed (70)
tests/meta/voice-pack-import.test.ts
Error: spawnSync py ENOENT
Error: ffmpeg failed: undefined

pnpm exec vitest run --project meta tests/meta/voice-pack-import.test.ts
Test Files  1 passed (1)
     Tests  7 passed (7)                                              exit 0
pnpm test                                                              exit 0
Test Files  158 passed (158)
     Tests  1538 passed (1538)
Test Files  9 passed (9)
     Tests  70 passed (70)

pnpm build                                                             exit 0 / 0
client ✓ 191 modules transformed. ✓ built in 333ms / 263ms
server ✓ 90 modules transformed.  ✓ built in 98ms / 108ms
pnpm test:perf   3 passed (3.8s) / 3 passed (4.1s)                     exit 0 / 0
pnpm test:e2e    34 passed (4.5m) / 34 passed (4.7m)                             exit 0 / 0
node scripts/verify-skills.mjs  OK：21 个固化技能与 lock 一致           exit 0 / 0
node scripts/trace-check.mjs .  0 failure(s), 16 warning(s)            exit 0 / 0
git diff --check                                                       exit 0 / 0
```

- 第一次完整测试的 7 个导入用例因工具不在当前进程 PATH 失败。依据 README 只给验证进程设置 `HOWL_PYTHON` 指向现有 Python `3.12.16`，将已有配套 `ffmpeg` 和 `ffprobe` `9.0.2-essentials_build-www.gyan.dev` 加入 PATH。定向及恢复后的全量均转绿，没有修改测试、全局环境或导入器。
- `coverage/coverage-summary.json` 实测行 `1125/1165 (96.56%)`、分支 `884/996 (88.75%)`。恢复后的整套浏览器运行记录 `test-results/.last-run.json` 显示 `{"status":"passed","failedTests":[]}`，另重跑一次完整 `pnpm test:e2e` 留存表中右侧退出码和耗时。Chrome 跑全部路径，Firefox 和 WebKit 各跑主路径与能力回退。基线的手机整局、拷问、双端复盘分别为 `12.2s`、`12.8s`、`14.6s`。16 条追踪警告包含 14 个历史跨 RFC 功能、F45 未分配以及本轮评审前的 037 等待评审。工具另有 Node 代理实验性与颜色输出提示，未影响断言。

### 八项验收与回归断言

| AC | 结论 | 实跑断言和缺口（路径均相对 `tests/`） |
|---|---|---|
| 1 历史日期 | NEEDS WORK | `client/event-panel.test.tsx:16-55` 对照首日竞选、第二夜过渡、第三夜与未知日期。`server/replay-chronology.test.ts:23-84` 对照开局、初夜准备、重复入夜、天亮前后开枪和连带死亡，M01、M02 均红。旧片段仍漏用已知的遗言日期，见 N1 |
| 2 兼容与来源 | FAIL | `server/replay-contract.test.ts:5-77` 比较原事件、四类证据、进行中和其他会话 404、释放后视角 410 与完整快照。`shared/schemas.test.ts:149-192` 检查旧快照、白名单与范围。`client/replay-release.test.tsx:22-61` 和 `client/spectator.test.tsx` 断言模式优先级、缺模式不得重开，M03、M16 均红。B2 的引用失配与 B4 从局中到释放的切换未被现有回归覆盖 |
| 3 署名 | PASS | `client/replay-ownership.test.tsx:41-62` 对 4、2 号分别点公告、跳过、唱票、出局与结束，均无对照，点 5 号则有真实作者、原文并逐字比对时间线，M04 红 |
| 4 动机 | FAIL | `server/replay-evidence.test.ts:57-190` 断言连续多次发言、竞选、PK、遗言、真人、缺字段、重复、降级、重投和最后一票，`server/replay-thoughts.test.ts` 用引擎实局逐项对理由。M05、M06、M19 红。B1、B2、B3 未被现有断言挡住。M13、M15、M18 仍绿 |
| 5 关键时刻 | PASS | `client/replay-evidence.test.tsx:112-273,351-366` 断言首次放逐优先、平票优先于终局、正确归票、PK 缺发言不回首投、自曝、无记录、独立回顾和返回位置。`e2e/replay.spec.ts:83-159` 对照真实节点及原文，M07 红 |
| 6 票型 | PASS | `server/replay-evidence.test.ts:127-231` 对照投票时 4 号持徽和终局 7 号、原票顺序、整组失效、跨轮和无警长。`client/replay-evidence.test.tsx:119-136,230-243` 查 3 号 2 票、9 号 1.5 票、弃权不计及失证回退，M08 红。另有 022 的 `server/sheriff-integration.test.ts:543` 验证警徽移交，037 快照仅用不同终局警长模拟，见 N2 |
| 7 视角与拷问 | NEEDS WORK | `client/replay-evidence.test.tsx:302-349` 比较 4/#16、2/#16、2/#29 乱序响应及完整时间线。`client/replay-release.test.tsx:64-117`、`client/postmortem-voice.test.tsx` 和 `e2e/postmortem.spec.ts:39-97` 查唯一面板、焦点、提问/播报次数、双入口、收起后位置，无资格无入口。M09、M10 红，M14、M17 仍绿，见 N2 |
| 8 终局路径 | FAIL | `e2e/game.spec.ts:431`、`e2e/replay.spec.ts:11-243` 针对双端谢幕、键盘、身份、原话、横滚、长文首尾和重开，`client/replay.test.tsx:307-347` 查抽屉焦点，M11 红。`e2e/postmortem.spec.ts:80` 派发 visibilitychange 后核请求次数，未实测操作系统暂停进程。带配对的首屏见 B3 |

### 逐项反向验证

每次只改副本中一处，注入前保存实际字节，要求原串唯一命中且改后全文精确匹配，读取新的 SHA-256，测试后无论结果如何都恢复原字节并比对完整 SHA-256。表中展示各摘要前十位。`U` 与 `C` 分别表示 `pnpm exec vitest run --project unit` 与 `pnpm exec vitest run --project client`，其后是 `tests/` 下的相对路径。`快速` 为 `-t "快速切视角"`，只跑该项。21 种变异中 16 种如期失败，5 种仍绿。M05–08 因终端输出截断另跑一次。没有注入失败或未还原。

| 编号 | `src/` 下的注入位置 | 单点变异 | 原 → 变异 → 恢复原摘要 | 定向范围与实际退出码 |
|---|---|---|---|---|
| M01 | `server/replay/calendar.ts:32` | 遗言后开枪仍按夜里显示 | 10F60DE072 → FBBBA24096 → 原 | U server/replay-chronology.test.ts，1，:72 昼夜断言失败 |
| M02 | `client/components/EventPanel.tsx:49` | 强行把竞选开始设为第二天 | A6AAA5E022 → 23DCDBE2EB → 原 | C client/event-panel.test.tsx，1，:35 首日变第二天 |
| M03 | `shared/replay-schema.ts:64` | 解析时丢掉所有证据 | 28EFDD6759 → C93F383F85 → 原 | U shared/schemas.test.ts server/replay-contract.test.ts，1，3 failed，:36 快照不等 |
| M04 | `client/components/ReplayFocus.tsx:158` | 详情发言人固定为 2 号 | C2819419C2 → 9C15D36A44 → 原 | C client/replay-ownership.test.tsx，1，:59 找不到 5 号原话 |
| M05 | `server/replay/decisions.ts:127` | 服务端略过审计目标匹配 | E177D18818 → 4E1B9C5BE9 → 原 | U server/replay-evidence.test.ts，1，:185 重投引用不等 |
| M06 | `server/replay/decisions.ts:111` | 不检查审计唯一性 | E177D18818 → 37973BF72C → 原 | U server/replay-evidence.test.ts，1，:102 重复审计错误配对 |
| M07 | `client/replay-evidence.ts:176` | 回查原话忽略日期 | C5D1BDDD97 → 0749E4CDA8 → 原 | C client/replay-evidence.test.tsx，1，:175 未标“另一段回顾” |
| M08 | `server/replay/evidence.ts:29` | 折算核验忽略票的目标 | AAF00CF38F → CD18E582C3 → 原 | U server/replay-evidence.test.ts，1，:202 矛盾票没有回退 |
| M09 | `client/pages/ReplayPage.tsx:87` | 接受过期成功响应 | 11AA0CA62E → 50920D6DEA → 原 | C client/replay-evidence.test.tsx 快速，1，:342 `4 号在节点 #16` 覆盖 `2 号在节点 #29` |
| M10 | `client/use-replay-postmortem.ts:48` | 拷问收起时列表回到 0 | 1DD0E197B3 → 4AA87EFDE5 → 原 | C client/replay-release.test.tsx，1，:93 `expected +0 to be 111` |
| M11 | `client/components/ReplayDrawer.tsx:40` | 关闭抽屉不还焦点 | F387D86805 → A2F78C16BD → 原 | C client/curtain-call.test.tsx client/replay.test.tsx，1，:347 实际焦点在 body |
| M12 | `client/components/Timeline.tsx:85` | 展开默认动作说明误称短话 | 9CB865C0FC → C737AF9AE9 → 原 | C client/replay-i18n.test.tsx，1，:91 错称短句 |
| M13 | `server/replay/evidence.ts:86` | 降级审计也清除本轮已投票 | AAF00CF38F → 15908301D1 → 原 | U server/replay-evidence.test.ts server/replay-thoughts.test.ts，0，35 passed，未覆盖其他席位的降级穿插 |
| M14 | `client/pages/ReplayPage.tsx:92` | 不拦过期 410 | 11AA0CA62E → DA70E39D0D → 原 | C client/replay-evidence.test.tsx 快速，0，1 passed，13 skipped，旧错误无 status |
| M15 | `server/replay/decisions.ts:28` | 遗言单次转场后丢弃动机 | E177D18818 → 31CFF97AFB → 原 | U server/replay-evidence.test.ts server/replay-thoughts.test.ts，0，35 passed，未覆盖单次转去开枪等分支 |
| M16 | `client/use-game-session.ts:94` | 终局继续轮询 | 6CAEC63A39 → B3CF13D4A2 → 原 | C client/replay-release.test.tsx，1，:54 已释放与未释放两项皆红 |
| M17 | `client/pages/ReplayPage.tsx:87` | 忽略成功响应自报的节点序号 | 11AA0CA62E → B28DC0C2F4 → 原 | C client/replay-evidence.test.tsx client/replay-release.test.tsx client/replay.test.tsx，0，30 passed，未覆盖当前请求返回错序号 |
| M18 | `client/replay-evidence.ts:94` | 客户端不核对投票理由的目标 | C5D1BDDD97 → 2BB5F8317F → 原 | C client/replay-evidence.test.tsx，0，14 passed，错目标样本同时属于真人 |
| M19 | `client/replay-evidence.ts:118` | 忽略与理由同序号的降级标记 | C5D1BDDD97 → 4D14B02AEE → 原 | C client/replay-evidence.test.tsx，1，:382 意外产生跳转。与 B2 中的真实相邻序号有区别 |
| M20 | `shared/schemas.ts:391` | 解析降级事件时丢弃替代发言字段 | ED5CE208E5 → 55810A66E3 → 原 | U shared/schemas.test.ts，1，:32 结构不等 |
| M21 | `server/replay/timeline.ts:358` | 默认动作时间线改称短句 | 3C0D4CA639 → A3049D7FB0 → 原 | U server/replay-chronology.test.ts，1，:102 缺“默认动作” |

M14 对应 `tests/client/replay-evidence.test.tsx:337-346`，迟到的异常只是一条普通错误，应用仅显示 `status=410`，所以应让迟到的 410 在新结果后返回并断言没有过期提示。M18 在同文件第 371、376 行将错目标和真人都设为 4 号，建议只改变一个条件，先验证同席同目标有跳转。其余仍绿的分支应各自补正反例。

### 其他发现与跨 RFC 核对

- **N1（非阻塞）· 局内片段遗漏明确的遗言日期。** `src/shared/events.ts:188-192` 的 `LAST_WORDS_STARTED.day` 为必填。P2 的纯函数补验将通过共享 payload 解析的 #81 `LAST_WORDS_STARTED {day:3,seats:[4],mode:"exile"}`、#82 `LAST_WORDS`、#83 `NIGHT_STARTED {}`、#84 枪杀交给 `buildPanelEntries`。得到 `[ [81,null,null], [82,null,null], [84,null,true] ]`（序号、日期、是否夜间，诊断打印退出 0）。`src/client/components/EventPanel.tsx:39-61` 忽略了已有的第 3 天，`src/server/replay/calendar.ts:15-34` 在相同残缺片段中默认为第一夜。完整新局之前有天亮记录，本次正常整局未见错位。建议用遗言开始的显式日次校准，缺乏依据时才显示未知。另在同一诊断中 `PAYLOAD_SCHEMAS.NIGHT_STARTED.parse({day:3})` 得到 `{}`，与 `src/shared/events.ts:247` 可选日次及 RFC 的有日期入夜校准要求存在历史偏差。当前真实引擎的入夜公告为空对象。若修订共享事件解析，按事件契约补往返测试。
- **N2（非阻塞）· 反例没有独立隔离变量。** 详见 M13–M15、M17、M18。`TEST-STRATEGY.md:1097` 计划另造警徽移交。037 的 `tests/server/replay-evidence.test.ts:17,50-53` 用终局警长与投票时警长不同验证，`tests/server/sheriff-integration.test.ts:543` 另断言实际移交。建议补在同一快照中移交前后的两次唱票，直接断言旧票权不随警徽变化。
- **N3（非阻塞）· STYLE-6。** 按 `git show HEAD~:<path>` 与当前实文件逐行对比，`tests/client/postmortem-voice.test.tsx` 从 396 增到 401 行。`tests/client/replay.test.tsx` 429→443，`tests/e2e/game.spec.ts` 848→854，`tests/server/replay.test.ts` 718→690，后三个原已超限。本轮新增越限应按 STYLE-6 处理，可把拷问在复盘中的往返测试拆到单独文件。未发现本轮生产代码超过 400 行。
- **C-317（026 第五轮非阻塞项）**。M12、M20、M21 与恢复后的正向断言证明旧字段回退、结构化降级字段、默认动作和展开说明均有回归保护。`src/server/replay/timeline.ts:347-359` 在 `phase=DAY_VOTE` 时主文仍为“3 号发言降级……系统已按该阶段合法默认动作补齐”，虽已正确解释默认动作，标题仍会误导。建议按有依据的阶段用“投票降级”，未记录阶段用中性说法。保留 026 历史评审及状态。

### 五个维度与处理建议

| 维度 | 结论 | 依据与处理 |
|---|---|---|
| RFC 与契约 | FAIL | B1–B4 影响复盘可核实性和直接可见性。依 FR-12、FR-56、F71、C-309 保留全部原票、真实理由列表与历史正文，只给确定匹配建立跳转 |
| 工程与规则 | NEEDS WORK | UI-7、UI-8 和 TEST-1 的缺口见复现与变异，STYLE-6 见 N3。没有引擎规则、依赖或计费变更，ARCH-11 未出现新分支。RUL-2、9、16、18、19 的结算仍由原引擎决定 |
| 可见性与数据保护 | PASS | `tests/server/replay-contract.test.ts:23-41` 的实路由验证在局无证据、异会话拒绝、释放后仅保留快照。`src/server/replay/snapshot.ts:61-115` 只使用结构化 `reason`。未改发言、投影、声线或对局的授权渠道。密钥和服务端构建边界见原有 meta 与性能实跑。本站无账号登录 |
| 性能 | NEEDS WORK | 首屏 3 项预算通过。B4 中快照已返回，页面仍按 150 ms 间隔重复读取。`src/client/components/ReplayInspector.tsx:89-95` 按理由多次扫描时间线，`sourceFor` 和 `matchingThought` 重复查找。长局可按本局序号缓存关联以减少切换时重算，本轮没有测出 CPU 预算超标 |
| 可维护性 | NEEDS WORK | 时间线、日期、证据和交互分文件便于追查。建议按 N2 补异常样本，恢复原行为后原测试与新回归都须通过，再复核 B1–B4 |

本轮为首次独立评审，无同 RFC 的上轮阻塞待关闭。保留原规则和已接受的产品决定，返工应在阶段 7 处理上述阻塞并由下一轮独立复核。评审者不变更实现、测试或规格，未提交、推送、合并或删除任务分支。

### 工作区核对

恢复后原件与副本仍为相同的 700 个受控文件。副本无暂存、未暂存和未跟踪差异。逐项核对 52,265 个忽略项，均为本轮安装依赖、构建、覆盖率、测试结果或脚本局产物。未另加补丁。原件执行 `git worktree remove` 退出 0，Git 登记已撤下。剩余目录下只有 `node_modules`，不跟随联接逐项核实 353 个子目录、675 个指向本轮依赖树内部的目录联接且无文件。已将整个剩余目录移入回收站，核实原始路径、磁盘目录消失、无 Git 登记。交付前再次检查原件仍指向 `fbbc3a5` 且工作区干净，交付只写本报告和 `RFCS.md`。 写入后重新核对 700 个原始文件的摘要，排除本轮索引修改后与交接时相同。暂存区无改动。`git diff --check` 退出 0，`node scripts/trace-check.mjs .` 输出 `0 failure(s), 15 warning(s)`，已不含等待评审提示。
