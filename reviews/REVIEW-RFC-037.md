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

## Round 2 -- 2026-12-21

**Changes requested · Medium**。首轮的重复投票、错误动机引用和已释放对局恢复已通过双向复核。手机上，玩家把谢幕按钮滚到屏幕中部再点击时，Firefox 和 WebKit 可能把原话和理由都留在视口上方。另有首夜狼聊日期回归。本轮保留 C-321，新增 C-329，均需返工。

### 范围与基线

- 全新上下文，未参与实现。阶段 8 全量复核。原件为 `C:\Users\10713\AppData\Local\Temp\howl-r37-evidence-a427`，分支 `codex/rfc-037-replay-evidence`，待审 `6cec9a387876e91710574f2fd21333fbb6b6f519`。原件启动时 `git status --short --untracked-files=all` 为空，无待叠加的修改、删除或新增文件。
- `RFCS.md` §2 原为 `Implemented`。§3 与 RFC 抬头均列 013、014、023、031、034，五项均为 `Reviewed`。037 暂无直接后继。按 PRD 的 game + web app、FR-9/12/22/26/42/53/56、NFR-7、D19、D66、F25/F31–33/F58/F68/F71、CR-030 C3、C-8、C-309 与 `TEST-STRATEGY.md:1088–1107` 核查。按 C-309 使用当前节点的截止序号，保持 014 的完整记录，按 C-8 仅在终局从事件生成快照。
- `git diff --name-only <提交>^ <提交>` 对照 RFC §5.3、§5.5，`fbbc3a5` 的 49 项和 `6cec9a3` 的 34 项均无遗漏或多列，去重共 59 项。中间的 `a227777` 属于 012，交叉文件为索引、测试策略及 `tests/e2e/game.spec.ts`。本轮检查合并后的实际交互，不替代 012 的独立评审。
- 以 `git worktree add --detach` 在 `C:\Users\10713\AppData\Local\Temp\howl-r37-r2-6742fa` 创建同一提交的副本，核对工作树登记。按 `git ls-files -z` 的顺序拼接每个相对路径与文件 SHA-256 十六进制值再取 SHA-256，双方 716 个文件总摘要均为 `d1d86dd5597e7583a070d1ff2f1a2f8ab5ad6bb4f2e732ec2a9a16c544d2561d`。以下运行、反例和变异均限该副本。独立诊断按 `HOWL_DIAGNOSTICS=0`、`HOWL_FAKE_AI=1` 用 `node --import tsx --input-type=module` 从标准输入执行。浏览器读取本轮 `dist/client`，仅使用内存响应和脚本替身。

### 尚未关闭的阻塞项

#### B3 · C-321 · 360×720 的谢幕滚动位置会带进复盘（AC-4、8）

原 P3 路径在 Chrome 已修复。`finishedGame` 使用种子 20261117、屠边、1 号真人跳过，保留 `scriptedAgent` 的选择，给每次发言写入“昨晚听到前面几个人都在躲开关键问题，所以今天我一定会投三号一票。”四遍及结构化理由“这票能够看清二号的立场。”。快照解析后 146 条时间线、79 条动机。按同一局读取 410、终局快照 200 的路径打开页面，点击“进入完整复盘”后等两帧，不滚动复盘。手机原话首行 y=497.48–516.48，理由首行 y=620.36–639.36，桌面两行分别为 425.13–444.13 和 548–567。两端均完整可见、中心命中、横滚 0。M05 撤掉预览，原测试在第 313 行的理由首行断言失败。恢复后单独重跑该浏览器用例通过。

**P3b**。用同一份快照，从 360×720 的谢幕页顶部把指针移到 (180,450)，滚轮向下滚 600、850 或 1050 CSS 像素，每组刷新页面。等 300 ms，点已经在视口里的“进入完整复盘”按钮中心，等谢幕移除及 600 ms。用 `Range.getClientRects()[0]` 对照 `.replay-focus` 中两段正文、裁切祖先、视口和 `elementFromPoint`。按钮初始 y≈1209，滚 850 后在 y≈359。没有在进入后代为滚动。

| 引擎 | 滚 600 后进入 | 滚 850 后进入 | 滚 1050 后进入 |
|---|---|---|---|
| Chrome 158.0.8127.108 | scrollY 0，均可见 19px | 0，均 19px | 0，均 19px |
| Firefox 159.0 | 0，均 19px | 738.23，均 0px | 738.23，均 0px |
| WebKit 27.2 | 0，均 19px | 745，均 0px | 745，均 0px |

断言 9 组均命中，实际 `4 !== 0`，退出 1。另在 1280×800 三个引擎均可见。`src/client/components/CurtainCall.tsx:117–119` 调用 `src/client/pages/ReplayPage.tsx:200–205`，仅收起谢幕。`src/client/use-replay-navigation.ts:92–102` 只在选中节点时定位，当前没有确保首次进入后回到对照区。`playwright.config.ts` 仅让 Firefox/WebKit 跑 `browsers.spec.ts`，`tests/e2e/replay.spec.ts:245–329` 的正文交集断言只在 Chrome 执行。

**P3c**。Chrome 手机另有部分裁切。保留上例发言和种子，让所有普通放逐票均合法弃权，用 `recordUsage` 记录脚本替身的测试用量，不调用真实模型。结果为 83 次、输入 210820、输出 42330，时间线 140 条，选中终局 #231，独立回顾 #52。`scrollY=0`，理由首行 y=706.05–725.05，可见 13.95/19px。完整首行断言退出 1。只去掉用量摘要后可见 19px，桌面也可见 19px。`ReplayPage.tsx:170–187` 的用量会占用额外高度，`ReplayFocus.tsx:139–165` 的终局和独立回顾也占一行。建议首次收起谢幕后显式定位到所选详情并保留键盘焦点，分别验证直接配对、终局独立回顾和标题换行，保留重看、拷问和逐级返回的已有位置。

#### B5 · C-329 · 第一夜本人发出的狼聊在局内变成“时间未知”（AC-1）

**P5**。`GameRegistry` 建屠边局，种子 20261117，真人座位 2 为狼人。第 1 夜通过 Fastify `app.inject` 对本人局提交 `WOLF_CHAT`，随后取同会话投影并在 Chrome 1280×800 显示。操作和读取均为 200。最小样本实际结果如下，`.feed__when` 断言退出 1。

```text
events [[1,"GAME_STARTED","server"],[2,"WOLF_CHAT_POSTED","wolves"]]
day 1  phase NIGHT  public []  private ["WOLF_CHAT_POSTED"]
buildWolfLines [[2,"时间未知"]]  buildTimeline [[1,0,"开局"],[2,1,"NIGHT_WOLF_CHAT"]]
actual ["时间未知"]  expected ["第 1 夜"]
```

另用真实完整脚本局投影给 2 号，#2–4 狼聊与 #5–7 准备仍被记为“时间未知”，#91、92 正常显示第 2 夜。这里有明确的第 1 夜可用。`src/engine/step.ts:119–134` 只创建服务端可见的开局事件，首夜没有额外转场。`src/client/app-helpers.ts:108–116,194–207` 由空日期开始，`src/client/event-date.ts:16–30` 等待开局或公告，`src/client/components/SpeechFeed.tsx:154` 原样展示。`tests/client/event-panel.test.tsx:128–150` 把 `GAME_STARTED` 放进公开数组，真实投影不会这样做。请用真实狼席投影测试首夜及次夜回查，依据可见的首日、首夜及后续昼夜边界校准。保留无法判定的历史片段为“时间未知”，禁止把身份分配事件开放给局中玩家。

### 首轮其余发现的双向复核

| 首轮项 | 同路径复跑与实测 | 反向与结论 |
|---|---|---|
| B1 · C-319 | P1 同种子，2 号投给 3 号后，让 1 号再投弃权。无重复时唱票 #125。`registry.submit` 和 Fastify 的 `GET /api/games/:id` → `POST /actions` 两种重复路径均为 #110 暗投、#111 审计、#112 `REJECTED/ALREADY_VOTED`、#126 唱票。HTTP 输出 `{"get":200,"version":111,"post":200,"after":112}`。三次 `GET /replay` 均为 200，2 号票均有 `thoughtSeq:111`，原因均为 `2\|DAY_VOTE\|VOTE\|3`，1 号仅一票且无动机。三组均为 79 项动机。退出 0 | M01 因原票缺 #111 失败，M09 区分另一席降级。恢复后通过，关闭 |
| B2 · C-320 | P2 在 Chrome 360×720 选择“时间线与票型”及 #3 的 5 号原话。#4 正常原因显示一次。另设 #3 指向 #9 且中间有自曝、第二夜、次日和转场，及 #3 指向 #5 且 #4 已降级。两组均保留原话且 `reasons:[]`。另跑首个 DAY_SPEECH 同时返回降级和结构化理由的实局，实际 `{"quote":60,"seat":5,"degraded":[61],"reasonSeq":62,"result":null}`，服务端未附引用。人为只给快照 #60 增加对 #62 的引用，重新解析后仍拒绝配对，推理列表未变。次日 #180 引用首日同人同目标 #111 也为 `null`。均退出 0 | M02–04、M13、M22–24 分别拦住跨日、降级、错轮与目标，恢复后通过，关闭 |
| B4 · C-322 | P4 同一会话跑完四局，原始 `scriptedAgent`、真人跳过，保留第一局开始的实际响应。事件数 `[0,167,167,167]`，第一局读取依次为 `200 NIGHT → 410 → /replay 200`。将实际局中视图及终局快照交给 Chrome 360×720。首次即 410 与首次读到局中两组的局中请求分别为 1、2，快照均 1 次。1.8 秒内出现入口，再等 500 ms 数量稳定，均能读到 146 条记录，退出 0 | M06、M07 退回过时画面，恢复后入口、关闭流、重开模式和次数均通过，关闭 |
| N1 · C-323 | 重放 #81 有日期的遗言开始、#82 遗言、#83 无日期入夜和 #84 枪杀。面板 `[[81,3,false],[82,3,false],[84,4,true]]`，局中和终局一致。`NIGHT_STARTED` 的 `{day:3}` 与 `{}` 原样往返，退出 0 | M08、M21 分别撤掉遗言校准和日次解析后失败。关闭。P5 另列 |
| N2、N3、C-317 | 首轮仍绿的 M13/14/15/17/18 由本轮 M09/10/25/12/13 逐项复核。`tests/server/replay-evidence.test.ts:154–172` 同局移交前后分别为 4、2 号权重 3。`postmortem-voice.test.tsx`、客户端 `replay.test.tsx`、`game.spec.ts` 和服务端 `replay.test.ts` 分别为 323、377、387、361 行。`game.spec.ts` 的拆分来自 012 | 五项变异均失败后恢复通过，原过长文件已拆分。M20 锁定“投票降级”，另有 `tests/shared/schemas.test.ts:30–34` 和 `tests/client/replay-i18n.test.tsx` 验证字段与详情。037 范围内已核实，保留 026 既有评审和状态 |

### 按测试计划逐条核对

下表路径相对 `tests/`。只有对应退化时会失败的断言才计入，额外失败在上文单列。

| AC | 断言与覆盖边界 | 结论 |
|---|---|---|
| 1 历史日期 | `server/replay-chronology.test.ts:23–85` 逐条比对开局、夜聊、准备、换夜和天亮前后开枪。`client/event-panel.test.tsx:17–56,128–164` 核对首日竞选、未知片段及有日期的旧遗言。M08、17、21 如期失败。缺真实首夜狼席投影用例，见 P5 | FAIL |
| 2 兼容与来源 | `shared/schemas.test.ts:156–196` 校验旧格式和白名单。`server/replay-contract.test.ts:23–77` 逐个比对四类证据、异会话和局中 404、释放后视角 410 与快照不变，M18。`client/replay-release.test.tsx:30–61,119–189`、`client/spectator.test.tsx:362` 检查模式、缺失报错、其他局和迟到请求，P2、P4 | PASS |
| 3 署名 | `client/replay-ownership.test.tsx` 切换 4、2 号后查找 5 号文章和原文，公告、跳过、放逐与唱票不出现冒名气泡。M16 命中第 59 行 | PASS |
| 4 动机 | `server/replay-evidence.test.ts:54–150,173–180,210–273` 验同席多次、竞选、遗言、末票、重投、降级和缺字段。`server/replay-thoughts.test.ts:72–218` 使用真实决定和拒绝。`client/replay-integrity.test.tsx:41–132,157–165` 断言错配仍可独立查看且无跳转。配对通过，手机直接可见性在 P3b、P3c 失败 | FAIL |
| 5 关键时刻 | `client/replay-evidence.test.tsx:112–301,352–366` 断言放逐优先、仅平票、PK 全跳过、自曝与无证据的落点。`e2e/replay.spec.ts:82–159` 对照真实唱票、原文序号及返回焦点、位置。M15 | PASS |
| 6 票型 | `client/replay-evidence.test.tsx:112–136,230–250` 断言 3 号得 2 票、9 号得 1.5 票、弃权不计分。`server/replay-evidence.test.ts:154–172,237–315` 核对移交前后、平票、不完整和冲突时只列原票。M14、23。主时间线旧文案见本轮 N2 | PASS |
| 7 视角与拷问 | `client/replay-evidence.test.tsx:302–350` 逐条比较顺序和正文，核对 [4,16]、[2,16]、[2,29] 乱序返回。`client/replay-integrity.test.tsx:133–155` 拒绝当前请求错序号。`client/replay-release.test.tsx:64–117`、`client/postmortem-voice.test.tsx:300–323`、`e2e/postmortem.spec.ts:38–101` 比对入口、聚焦、位置、请求、音频和资格。M10、12、19 | PASS |
| 8 终局路径 | `e2e/game.spec.ts:64–112` 与 `e2e/replay.spec.ts:11–197,245–329` 覆盖翻牌、离线事实、焦点、长文首尾、无横滚与重开。`e2e/postmortem.spec.ts` 覆盖可见性事件与请求次数。Chrome 的 M05 会红。现有套件漏掉两种浏览器的手机滚动和有用量的独立回顾，见 P3b、P3c | FAIL |

### 实跑门禁与范围

Windows，Node `v22.24.0`，pnpm `10.33.0`。按 README 仅为验证进程设置 `HOWL_PYTHON` 指向已有 Python 3.12.16，PATH 加入同套 FFmpeg、ffprobe 9.0.2。E2E_PORT=46137，PERF_PORT=46237。基线与探针恢复后均从副本根目录串行运行，表中斜杠两边分别为两次结果。省略无关的依赖明细、颜色和代理警告。没有失败的项目门禁，独立诊断与故意引入的失败另列。

```text
pnpm install --frozen-lockfile                                               exit 0
Lockfile is up to date, resolution step is skipped
Progress: resolved 281, reused 281, downloaded 0, added 281, done

pnpm exec vitest run --project unit --project client --maxWorkers=2 tests/server/replay tests/client/replay tests/client/event-panel.test.tsx tests/shared/schemas.test.ts tests/client/curtain-call.test.tsx tests/client/postmortem-voice.test.tsx tests/client/spectator.test.tsx
Test Files  17 passed (17)
     Tests  183 passed (183)                                                 exit 0 / 0

pnpm typecheck                                                               exit 0 / 0
tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
pnpm lint            eslint .                                                exit 0 / 0
pnpm format:check    All matched files use Prettier code style!               exit 0 / 0

pnpm test                                                                    exit 0 / 0
Test Files  163 passed (163)
     Tests  1580 passed (1580)
Test Files  9 passed (9)
     Tests  70 passed (70)
coverage/coverage-summary.json   lines 1126/1165 (96.65%), branches 886/996 (88.95%)

pnpm build                                                                   exit 0 / 0
client 196 modules transformed.  built in 245ms / 273ms
server  92 modules transformed.  built in 94ms / 104ms
pnpm test:perf       3 passed (3.9s) / 3 passed (4.3s)                         exit 0 / 0
pnpm test:e2e        36 passed (5.0m) / 36 passed (4.7m)                                exit 0 / 0
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致                 exit 0 / 0
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)                  exit 0 / 0
git diff --check                                                             exit 0 / 0

pnpm test:e2e tests/e2e/replay.spec.ts --project=chromium -g '释放局的长发言'
1 passed (9.2s)                                                              exit 0（M05 恢复后）
```

浏览器全量无过滤。Chrome 全量，Firefox、WebKit 各跑主路径及能力回退。基线 `game.spec.ts:64`、`postmortem.spec.ts:13`、`replay.spec.ts:12,245` 分别为 12.5、13.4、14.8、4.6 秒。追踪警告为 14 个跨 RFC 功能和 F45 未分配。独立诊断 P3b 另覆盖两个引擎的复盘路径，不能由项目套件通过推断这些路径也通过。

### 隔离副本的单点变异

每次先备份当前字节，确认目标仅出现一次、变更后字节精确命中，执行定向测试，再于 `finally` 比对并写回原字节。表内为 SHA-256 前十位，恢复后均与原值相同。M22 只回退 `sourceFor` 至 `recordedThought` 的连续代码段。下表 25 个不同变异的对应命令均退出 1，恢复后相关用例均通过。M21 初次误用 `-t "旧记录从遗言"` 只跑到日期推算，退出 0，1 passed、35 skipped。恢复后重新注入同一变异，使用下表实际解析用例验证。没有注入失败或环境失败。

- U、C 分别为 `node node_modules/vitest/vitest.mjs run --project unit`、`node node_modules/vitest/vitest.mjs run --project client`，每个测试文件加 `tests/` 前缀。未列 `-t` 即跑所列文件内全部用例。报错行号指对应测试。
- E 为 `node scripts/test-e2e.mjs tests/e2e/replay.spec.ts --project=chromium -g "释放局的长发言"`，由项目脚本重建客户端。

| 编号 | `src/` 下的位置与单点退化 | 摘要 | 定向命令与过滤条件 | 实际失败 |
|---|---|---|---|---|
| M01 | `server/replay/evidence.ts:87` 拒绝后清空暗投 | `71409b027d → eca3603739 → 原` | U `server/replay-thoughts.test.ts` `-t "重复投票"` | 185，重复组缺 thoughtSeq 111，对照仍绿 |
| M02 | `client/replay-evidence.ts:122` 跨日只拦带证据的中间事件 | `46ca3a1d3c → 91a982c564 → 原` | C `client/replay-integrity.test.tsx` `-t "次日同席发言"` | 77，次日理由误入原话 |
| M03 | `client/replay-evidence.ts:159` 降级只查理由同序号 | `46ca3a1d3c → ea1fc07687 → 原` | C `client/replay-integrity.test.tsx` `-t "缺失降级正文"` | 77，缺降级正文时错误配对 |
| M04 | `client/replay-evidence.ts:79` 忽略理由前的日次和阶段 | `46ca3a1d3c → 1675bbfc14 → 原` | C `client/replay-integrity.test.tsx` `-t "同日新轮起点"` | 164，同日新轮接受旧理由 |
| M05 | `client/components/ReplayFocus.tsx:164` 关闭初始原话预览 | `22b6cd90bb → 6e657bc0aa → 原` | E | 313，理由首行 Expected true / Received false |
| M06 | `client/use-game-session.ts:50` 快照到达仍保留局中视图 | `e4eccd6206 → e861e99b4c → 原` | C `client/replay-release.test.tsx` `-t "错过终局"` | 156，找不到“进入完整复盘” |
| M07 | `client/use-game-session.ts:66` 接纳迟到的旧视图 | `e4eccd6206 → 72755a8556 → 原` | C `client/replay-release.test.tsx` `-t "错过终局"` | 166，“你的身份”又出现 |
| M08 | `client/event-date.ts:18` 遗言开始不校准 | `0daa53d510 → 6094fb299c → 原` | C `client/event-panel.test.tsx` `-t "旧记录只有遗言"` | 164，第 3 天变 null |
| M09 | `server/replay/evidence.ts:87` 其他席位降级时清空暗投 | `71409b027d → 37cb81ae39 → 原` | U `server/replay-evidence.test.ts` | 145，首票缺 thoughtSeq 3 |
| M10 | `client/pages/ReplayPage.tsx:92` 过期 410 仍显示 | `11aa0ca62e → 0993bd901f → 原` | C `client/replay-evidence.test.tsx` `-t "快速切视角"` | 343，过期提示未消失 |
| M11 | `server/replay/decisions.ts:26` 去掉单次转场 | `8922c51395 → 9be670ce45 → 原` | U `server/replay-evidence.test.ts server/replay-thoughts.test.ts` | 首文件 76、180，另有实局失败，共 3 项 |
| M12 | `client/pages/ReplayPage.tsx:87` 不核对响应节点 | `11aa0ca62e → b28dc0c2f4 → 原` | C `client/replay-integrity.test.tsx` `-t "节点不符"` | 154，错误节点视角可见 |
| M13 | `client/replay-evidence.ts:134` 不核对目标 | `46ca3a1d3c → 5c18228ec0 → 原` | C `client/replay-integrity.test.tsx` `-t "投票引用单独核对"` | 98，错目标 #8 返回对象 |
| M14 | `server/replay/evidence.ts:29` 忽略折算票的目标 | `71409b027d → c4de955e7c → 原` | U `server/replay-evidence.test.ts` `-t "投票目标冲突"` | 285，失配票仍获半票权重 |
| M15 | `client/replay-evidence.ts:220` 回查原话不核日次 | `46ca3a1d3c → 6c94a314c4 → 原` | C `client/replay-evidence.test.tsx` | 175，未标“另一段回顾” |
| M16 | `client/components/ReplayFocus.tsx:158` 作者固定为 2 号 | `22b6cd90bb → 2545fe2b69 → 原` | C `client/replay-ownership.test.tsx` | 59，找不到 5 号原话 |
| M17 | `server/replay/calendar.ts:36` 天亮后开枪仍按夜间 | `1dc9ab238a → adf7e49d99 → 原` | U `server/replay-chronology.test.ts` | 72，第 2 天变第 2 夜 |
| M18 | `shared/replay-schema.ts:64` 解析丢掉所有证据 | `28efdd6759 → b228413a1e → 原` | U `server/replay-contract.test.ts` | 快照不等，2 项失败 |
| M19 | `client/use-replay-postmortem.ts:48` 返回时列表归零 | `1dd0e197b3 → 4aa87efde5 → 原` | C `client/replay-release.test.tsx` | 93，expected +0 to be 111 |
| M20 | `server/replay/timeline.ts:14` 投票降级改称发言 | `2b10543445 → aa13517e1d → 原` | U `server/replay-evidence.test.ts` `-t "公开记录区分"` | 205，缺“3 号投票降级” |
| M21 | `shared/schemas.ts:241` 恢复空入夜解析 | `f28fe267ed → e0d7d5c118 → 原` | U `server/replay-evidence.test.ts` `-t "入夜公告的可选日次"` | 195，{ day: 3 } 变 {} |
| M22 | `client/replay-evidence.ts:100–165` 仅将引用核对段回退至 HEAD^ | `46ca3a1d3c → c433678fb3 → 原` | U `server/replay-thoughts.test.ts` `-t "实际降级"` | 216，降级后错误引用返回 #62 |
| M23 | `server/replay/decisions.ts:112` 服务端不核对投票目标 | `8922c51395 → 7b64505c9a → 原` | U `server/replay-evidence.test.ts` `-t "重投不能借用"` | 268，重投多出错误引用 9 |
| M24 | `client/replay-evidence.ts:136` 放行跨日投票理由 | `46ca3a1d3c → e09c482731 → 原` | C `client/replay-integrity.test.tsx` `-t "投票引用单独核对"` | 116，第二天接受首日 #8 |
| M25 | `server/replay/decisions.ts:26` 仅排除遗言后的单次转场 | `8922c51395 → 551705a7ba → 原` | U `server/replay-evidence.test.ts server/replay-thoughts.test.ts` | 首文件 180，丢失 thoughtSeq 4，其余 43 绿 |

### 五个维度、相邻影响与非阻塞建议

| 维度 | 结论 | 核查与建议 |
|---|---|---|
| RFC 契合 | FAIL | P3b、P3c 和 P5 涉及首屏及日期。按 FR-53、FR-56、UI-7、UI-8 保留完整原文、日期和动机，先修首次进入的位置及首夜标注 |
| 工程规则 | NEEDS WORK | 缺少真实首夜狼席和跨引擎的手机复盘回归。另见 N1。未改引擎和动作合法性，未新增 ARCH-11 未裁决分支。原有平票、重投、警徽、猎人与遗言按 RUL-2、9、16、18、19 实跑或对照 |
| 可见性与数据保护 | PASS | `src/server/routes/games.ts:176–216,242–275,683` 的局内视图和节点查询沿用投影，已释放视角不可读取且快照可读。`src/server/replay/snapshot.ts:61–115` 的推理只取结构化 reason。`tests/server/replay-contract.test.ts` 与性能产物检查通过。没有新增局中私有字段、模型调用、密钥通路或语音来源。保持 RUL-21、24 |
| 性能 | PASS | 首屏预算三项均通过。P4 的恢复、停止轮询和过期响应已有正反证据。`src/client/components/ReplayInspector.tsx:89–99` 仍逐条扫描时间线。可按快照序号建立局部索引，保持重复引用检测。未测出影响本轮验收的性能超限 |
| 可维护性 | NEEDS WORK | 生产文件与上轮超长测试均在 400 行内，拆分边界清晰。`TEST-STRATEGY.md:1105` 把拒绝、同轮降级和遗言转场指向 `server/replay-production.test.ts` 与 `client/replay-integrity.test.tsx`，实际分别在 `server/replay-thoughts.test.ts:131–192`、`server/replay-evidence.test.ts:127–152,173–181`。建议补准路径 |

- **N1 · C-330，非阻塞**。`src/shared/replay.ts:74–92` 新增 `exitsAfterSpeech` 运行时函数，供前后端核对发言转场使用。ARCH-2 只允许类型与纯常量，C-13 记录的 Zod 与可见性例外不覆盖此函数。沿用 C-42、C-57、C-91 的处理口径。建议共享只读的转场映射，由各端在各自边界做安全查询。无新增运行时依赖。
- **N2 · C-331，非阻塞**。`src/server/replay/timeline.ts:181–189` 只凭这一轮没有警长就写“本局无警长”，与 `src/client/components/ReplayFocus.tsx:29–33` 的“当时没有警长”冲突。P6 用种子 20261117、真人 1 跳过、AI 普通票投当前警长、警长死后选撕徽。屠边局撕徽后没有下一轮，退出 0，不计作验证。改用屠城，#53 选出 4 号，#81 仍加权，#83 放逐，#88 撕毁，#131 和 #166 都写“折算票（本局无警长）”，检查不得误称整局无警长，退出 1。票权和详情均正确。`28cf103` 已有同样措辞。按 F71 和 UI-8 建议新快照改写为“当时无警长”，旧快照正文原样保留。

**不适用（N/A）与未验证**。纯浏览器的单人回合制游戏，商店认证、实时渲染帧率、手柄、账号登录、SEO、中途存档和跨端同步按 RULES §1 不适用。未改变批量对局入口和引擎规则，037 无 `pnpm selfplay` 批次要求，各组独立诊断使用本地引擎、脚本替身、合法投影或手工构造的可解析历史快照。未验证付费模型、生产云语音、实体手机、系统读屏、实际 Safari 和 Edge 以及各浏览器最近两版全矩阵。WebKit 是自动化近似。M-3、M-6 没有真人证据，M-7 的 036 构图不在本轮范围。

### 工作区核对

恢复全部变异并复跑后，副本与原件 716 个受控文件的总摘要仍与基线相同。两处 `git status --porcelain --untracked-files=all` 为空，暂存区均无变化。逐项核对副本的 52256 个忽略项，只有本轮安装依赖、构建、覆盖率、测试对局记录与 Playwright 结果。未导入补丁和新增文件。

`git worktree remove` 退出 0，登记消失。Windows 剩余目录只有真实的 `node_modules` 目录及其下 353 个目录与 675 个指向本轮依赖树内部的目录联接，无其他文件。整体移入系统回收站并核实原始位置。副本路径和登记均已消失。再核对原件完整摘要、状态与暂存区后，仅追加本报告及更新 `RFCS.md`。未改原件实现，未提交、推送、合并或删除任务分支。

## Round 3 -- 2026-12-21

**Changes requested · Medium**。上轮的手机首屏和首夜狼聊均已修复。新增两项阻塞。WebKit 中用鼠标或触屏打开抽屉再关闭，玩家接着按 Tab 会跳过相邻菜单。另在可解析的残缺快照中，首屏可能把 2 号的回顾标题放到 5 号的发言上。

### 范围、基线与隔离

- 全新评审上下文，未参与实现，阶段 8 全量复核。原件 `C:\Users\10713\AppData\Local\Temp\howl-r37-evidence-a427`，分支 `codex/rfc-037-replay-evidence`，待审提交 `33366ab794586f78dc796bff347594d3cd02be0e`。交接时 `git status --short --untracked-files=all` 为空，未叠加补丁或新文件。
- `RFCS.md` §2 原为 `Implemented`，§3 与 037 抬头均为 013、014、023、031、034，均已 `Reviewed`，无直接后继。按 PRD 的 game + web app、FR-9/12/22/26/42/53/56、NFR-7、D19/D66、F25/F31–33/F58/F68/F71、CR-030 C3、C-8、C-309、`TEST-STRATEGY.md:1090–1111` 核对。终局快照按 C-8 从事件生成，观察视角按 C-309 截断到当前节点。FEATURES 无 Status 列。
- 各次 `git diff --name-only <提交>^ <提交>` 对照 §5.3、§5.5、§5.6。037 的 `fbbc3a5`、`6cec9a3`、`33366ab` 分别 49、34、19 个文件，均无遗漏、多列，去重 62 项。中间两次 012 的 `a227777`、`6b67346` 交叉处为索引、测试策略和 `tests/e2e/game.spec.ts`，后者另涉及 `tests/e2e/browsers.spec.ts`。仅核对与 037 的交互。
- `git worktree add --detach` 在 `C:\Users\10713\AppData\Local\Temp\howl-r37-r3-690cf3` 创建同一提交的独占副本，核实登记。按 `git ls-files -z` 顺序拼接每个相对路径和文件 SHA-256 十六进制值再取 SHA-256。双方 723 个文件均为 `37203dbe94e1db2858d83a6f8e2e658ba81daa989a69c35c4876ef71b8131e9b`。运行均限副本。
- 独立诊断用 `HOWL_FAKE_AI=1`、`HOWL_DIAGNOSTICS=0`、`node --import tsx --input-type=module` 从标准输入执行。Playwright 读取副本 `dist/client`，内存拦截页面资源和测试响应。释放局按同一局号返回 410、快照 200、流 204。下述 P7、P8 的退出 1 是独立验收失败。故意破坏的测试与环境重试另列。

### 新阻塞与复现

**C-335 · 抽屉关闭后焦点丢失（AC-8，034 AC-5）**

P7 以 `tests/e2e/replay-readability.ts:releasedSpeech` 生成 128 字发言及短理由的释放局。从“进入完整复盘”开始，在 360×720 和 1280×800 的 Chrome、Firefox、WebKit 上分别打开身份、视角和推理。每项测键盘打开加 Escape、点击打开加 Escape、点击打开加点击关闭。等对话框实际聚焦，关闭后等移除及 100 ms，断言触发按钮等于 `document.activeElement`。

| 引擎 | 键盘打开 | 鼠标打开后按 Escape | 鼠标打开后点关闭 |
|---|---|---|---|
| Chrome 158.0.8127.108 | 6/6 | 6/6 | 6/6 |
| Firefox 159.0 | 6/6 | 6/6 | 6/6 |
| WebKit 27.2 | 6/6 | 0/6 | 0/6 |

54 组中 12 组落在 BODY，断言 `12 !== 0`，退出 1。另在 WebKit 360×720 每次新建页面，进入后首个操作直接打开“视角”，用按钮坐标中心的鼠标点击、`hasTouch: true` 的 `touchscreen.tap` 和键盘分别验证。按 Escape 后等 450 ms，再按 Tab。两组指针操作均失败，`2 !== 0`，退出 1。

```text
keyboard  节点详情 → click(BUTTON, active=BUTTON) → 视角抽屉 → BUTTON 视角 → Tab 推理
mouse     节点详情 → click(BUTTON, active=BODY)   → 视角抽屉 → BODY       → Tab 展开原话
touch     节点详情 → click(BUTTON, active=BODY)   → 视角抽屉 → BODY       → Tab 展开原话
```

`src/client/pages/ReplayPage.tsx:150–158` 只保存打开哪个抽屉。到 `src/client/components/ReplayDrawer.tsx:35–46` 再取当前焦点时，WebKit 的指针点击已把焦点移到 BODY，关闭时无触发按钮可归还。依据 A11Y-5、NFR-7、034 AC-5 和 037 AC-8，在触发时保留实际按钮引用。正常关闭归还给该按钮，选中推理主动跳转时保留新节点焦点。`tests/client/replay.test.tsx:242–281` 的 jsdom 点击和 `tests/e2e/replay.spec.ts` 中显式 focus 再按 Enter 都不能覆盖该路径。建议在三引擎共用用例加入直接点击和触屏，分开检查返回和主动跳转。

**C-336 · 残缺时间线末条为发言时，独立回顾的标题和原话分属两人（AC-2、3、4、5）**

P8 以 `finishedGame`、种子 20261117、屠边、1 号跳过和 `scriptedAgent` 生成有区分度的台词及结构化动机，释放后读快照。首个配对是 #37 竞选发言、2 号“2号，我想拿警徽。”和 #38。首条普通发言是 #64、5 号，理由 #65。用内存副本构造残缺历史，只保留至 #64 的时间线及至 #65 的动机。另一组去掉 #64 的可选引用并只留此前动机。两组 `ReplaySnapshotSchema.parse` 均通过。Chrome 360×720 收起谢幕后直接读取 `.replay-focus`，未点击任何时间线记录。

```text
完整快照     selected=96  source=82  reason=84  警长归票 4号
保留 #65     selected=64  other=37   source=64  reason=65
另一段回顾 · 第 1 天 · 竞选发言 · 2 号
5号 · 堇雾   猎人 · 直来直去 · 第 1 天 · 轮流发言
5号，这一轮我先听别人怎么说。
5号的对应理由。
去掉 #65     selected=64  other=37   source=64  没有与这次发言对应的 AI 动机记录。
无证据旧格式 selected=64  当前记录，保留原文，无配对气泡
```

初次作者断言 `2 !== 5`，区分台词并增加两组对照后，选择与回顾的来源一致性断言 `2 !== 0`，均退出 1。没有在完整的正常生成快照中观察到错署名。问题发生在可读的历史片段，属 §2、§2.3 和 AC-5 的缺记录处理范围。

`src/client/replay-evidence.ts:179,244–257` 在缺少放逐、平票、终局证据时选末条。它先找出独立回顾 `other`，再让已经选中的原话优先成为 `speech`。`src/client/components/ReplayFocus.tsx:149–165` 用前者写标题，用后者写作者、正文与理由。按 FR-12/56、F71、UI-8 和 C-309，应保留原节点与其视角，首次展示独立回顾时让标题、卡片、动机都取同一份可核验配对。主动选中 #64 后再展示 #64 本身。有无末条动机、无证据旧版和完整版本都需覆盖。

### 第二轮双向复核

**C-321 已关闭（P3、P3b、P3c）**。按上轮原路径，`finishedGame` 屠边、种子 20261117、真人 1 号跳过。给脚本 AI 每次行动提供结构化理由，发言为“昨晚听到前面几个人都在躲开关键问题，所以今天我一定会投三号一票。”四遍，理由为“这票能够看清二号的立场。”。直接配对样本 146 条时间线、79 条动机，选中放逐 #127，原话 #106。独立回顾样本把普通放逐票设为弃权，`recordUsage` 记录 83 次替身调用、输入 210820、输出 42330，140 条时间线、74 条动机，选中终局 #231、回顾 #52。

360×720 下直接点击，另从顶部把指针放在 (180,450)，分别滚 600、850、1050 像素，等 300 ms 点已可见按钮中心。每组重载。独立回顾和 1280×800 两种样本直接点击。谢幕移除后等 600 ms，未主动滚动复盘。用 `Range.getClientRects()[0]` 检查两段首行在视口和每个裁切祖先内，并用 `elementFromPoint` 检查首行中心。下表为 y 坐标，四舍五入至像素。

| 浏览器 | 手机直接配对的四种进入方式 | 手机独立回顾 | 桌面直接配对 / 独立回顾 |
|---|---|---|---|
| Chrome | 滚动归零，原话 497–516，理由 620–639 | scrollY=24，原话 559–578，理由 682–701 | 理由 548–567 / 619–638 |
| Firefox | 滚动归零，原话 498–517，理由 620–639 | scrollY≈24.13，原话 559–578，理由 682–701 | 理由 548–567 / 619–638 |
| WebKit | 滚动归零，原话 504–523，理由 627–646 | scrollY=30，原话 560–579，理由 683–702 | 理由 548–567 / 619–638 |

`{issues:0, measured:21}`，退出 0，每行可见 19px，焦点均在节点详情，横滚均为 0。另用仓库的 `releasedSpeech` 只给发言写理由，直接配对 27 条动机、独立回顾 20 条，另 21 组同样通过。M20–M24 分别撤回焦点、定位及列表保位后对应断言失败。恢复后三引擎同一专项 `3 passed (18.6s)`。

**C-329 已关闭（P5）**。用 `GameRegistry` 建屠边局、种子 20261117、2 号狼人，Fastify `app.inject` 从同一会话提交第一句 `WOLF_CHAT` 再取投影。原件未增加可见事件。将实际响应交给 Chrome 1280×800，结果如下。

```text
POST /actions 200，GET 200，NIGHT 1，public=[]，private=[[WOLF_CHAT_POSTED,2]]
events [[1,GAME_STARTED,server],[2,WOLF_CHAT_POSTED,wolves]]
buildWolfLines [[2,第 1 夜]]，buildTimeline [[1,0,开局],[2,1,NIGHT_WOLF_CHAT]]
.feed__when ["第 1 夜"]
```

完整脚本局 2 号投影中 #2–7、#89–92、#138–139 分属第 1、2、3 夜，每条与同局时间线一致，退出 0。M01 恢复“时间未知”的错误，M02、M03 分别验证证据不足和首日边界，恢复后均通过。

**C-330、C-331 已关闭**。`src/shared/replay.ts:74–88` 只导出只读转场表，前后端各自查表，未引入新运行时函数。M13 移除单次转场后丢失合法理由。P6 在屠城实局用 20261117、1 号跳过，让警长以外的脚本 AI 优先投 4 号，警徽操作选撕毁。0 次拒绝，#53 选出 4 号，#81 的 4 号票权为 3 个半票单位。#88 撕徽，#131、#166 的警长字段为 null，均写“当时无警长”，退出 0。`server/replay-live.test.ts:109–113` 验证旧正文原样读取，M04 恢复旧措辞后相应断言失败。`TEST-STRATEGY.md:1107–1111` 的拒绝、同轮降级、遗言转场路径也已对应实际测试。

### 相邻问题 C-337（P9，非阻塞 037）

从 `GameRegistry` + `runGame` 分别跑屠边、屠城各 24 局，种子 1–24，真人座位 `(seed - 1) % 9 + 1`，真人跳过，`scriptedAgent` 给行动添加席位、阶段、动作与内容组成的结构化理由。141 次唱票、18 次进入 PK、123 次放逐、27 次猎人行动和 49 次警徽变动。逐张比对 AI 放逐票和原话的来源及理由，对照各狼席投影和同局时间线中的狼聊日期。

初次断言每次 AI 发言都有动机，`32 !== 0`，退出 1。缩小至屠边种子 2、3，仍有 2 条，退出 1。逐次核对前一条拒绝、重试输入、重试结果和审计，发现这 32 条均为重试成功但未记入 `AI_THOUGHT`。下表为用 WeakMap 记录脚本动作对象的生成阶段，再在 `registry.submit` 观察实交阶段的结果。

```text
seed 2  player 2   #84 REJECTED SHERIFF_VOTE → DAY_LAST_WORDS / PHASE_MISMATCH
#85 LAST_WORDS seat=1  retry.reason=1|DAY_LAST_WORDS|SPEECH|我先走了，后面靠你们了。
#86 LAST_WORDS  audit=null  thoughtSeq=null
seed 3  player 3   #84 REJECTED SHERIFF_VOTE → DAY_SPEECH / PHASE_MISMATCH
#85 SPEECH seat=1  retry.reason=1|DAY_SPEECH|SPEECH|我先过，听后面的。
#86 SPEECH  audit=null  thoughtSeq=null
```

两组跟踪退出 0。区分“无审计”与“有审计未配对”后复跑 48 局，`speeches:1085, votes:734, rejected:32, successfulRetry:32, unlogged:32, errors:[]`，退出 0。其余 1053 条发言和全部 734 张 AI 放逐票的动机符合预期。跨狼席首夜共核对 816 条可见记录，后续夜聊也未发现日期差异。

`src/server/orchestrator.ts:795–800,939–945` 预取的警长票可能在发言阶段继续取用。成功重试分支在 `:1099–1155` 推进后直接继续循环，没走 `:1193–1201` 的正常审计路径。于是玩家会看到确有发言、但没有可核验理由。与 `28cf103` 对照，该文件未改，037 §2 要求没有事件记录时不得补写，复盘在这一点上正确。按 FR-12、F31 和 014 §8 中 C-156 的既有要求，建议独立修复预取结果的阶段限制和重试成功后的审计，保留拒绝动作无动机、降级不配对的检查。未调整相邻 RFC 状态。

### 标准命令与原始结果

Windows，Node v22.24.0、pnpm 10.33.0，端口 E2E_PORT=42379、PERF_PORT=42380。除列明的定向组之外均无测试过滤。表中左为基线，右为反向探针完全恢复后，数字为退出码。

| 命令 | 基线 | 恢复后 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0，`Lockfile is up to date, resolution step is skipped`，`resolved 281, reused 281, downloaded 0, added 281, done` | 沿用同一份依赖 |
| `pnpm typecheck` | 0，`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` | 0，同命令无诊断 |
| `pnpm lint` | 0，`eslint .` | 0，无诊断 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同左 |
| `pnpm test` | 1，`Test Files 166 passed (166)`，`Tests 1597 passed (1597)`。meta `Test Files 1 failed \| 8 passed (9)`，`Tests 7 failed \| 63 passed (70)`，见下 | 0，`Test Files 166 passed (166)`，`Tests 1597 passed (1597)`，`Test Files 9 passed (9)`，`Tests 70 passed (70)` |
| `node -e "console.log(require('./coverage/coverage-summary.json').total)"` | 0，lines 1129/1165 96.9%，branches 890/996 89.35% | 0，同左。按仓库覆盖率配置的统计范围 |
| `pnpm build` | 0，client `197 modules transformed.`，`built in 206ms`，server `92 modules transformed.`，`built in 85ms` | 0，197 / 92，`built in 272ms` / `built in 104ms` |
| `pnpm test:perf` | 0，`3 passed (3.7s)` | 0，`3 passed (4.3s)`，首轮恢复输出被截断后独立重跑 |
| `pnpm test:e2e` | 0，`40 passed (5.2m)` | 0，`40 passed (5.3m)` |
| `node scripts/verify-skills.mjs` | 0，`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` | 0，同左 |
| `node scripts/trace-check.mjs .` | 0，`0 failure(s), 15 warning(s)`，14 条拆分提醒及 F45 | 0，同左 |
| `git diff --check` | 0，无输出 | 0，无输出 |

首次 meta 的 7 个失败都来自 `tests/meta/voice-pack-import.test.ts`，`Error: spawnSync py ENOENT`、`Error: ffmpeg failed: undefined`。仅为评审进程指定现有 Python 3.12.16（HOWL_PYTHON）和 FFmpeg、ffprobe 9.0.2（PATH）。未修改源码或跳过用例。`pnpm exec vitest run --project meta tests/meta/voice-pack-import.test.ts` 退出 0，`Test Files 1 passed (1)`，`Tests 7 passed (7)`，17.93s。后续全量也已复跑。

专项先后各执行下列命令，均退出 0。两次均为 `Test Files 18 passed (18)`、`Tests 187 passed (187)`，17.37s / 16.76s。

```text
pnpm exec vitest run --project unit --project client --maxWorkers=2 tests/server/replay tests/client/replay tests/client/event-panel.test.tsx tests/shared/schemas.test.ts tests/client/curtain-call.test.tsx tests/client/postmortem-voice.test.tsx tests/client/spectator.test.tsx
```

浏览器基线包括 chromium 34 项、firefox 和 webkit 各 3 项。`game.spec.ts:64` 12.3s，`postmortem.spec.ts:13` 13.0s，`replay.spec.ts:13,201` 14.5s / 3.4s，`browsers.spec.ts:74` 三引擎 2.2s / 3.9s / 4.6s。M21–24 恢复后，另跑 `pnpm test:e2e tests/e2e/browsers.spec.ts -g RFC-037` 退出 0，`3 passed (18.6s)`，3.4s / 3.9s / 3.8s。

**未验证**。M-3 的真人读屏、M-6 的实体手机与软键盘、实际 Safari、Edge 和最近两版的完整矩阵未测。P7 是 Playwright WebKit 结果。未调用收费模型或生产语音，AC-7、8 使用本地替身和已有音频用例，不能据此判断真实听感或线上延迟。

**不适用**。单人回合制网页游戏不验商店认证、手柄、实时渲染帧率、账号同步或 SEO。M-7 是 036 的构图复核。037 未修改引擎和批跑入口，未要求 `pnpm selfplay` 的独立批次。P9 使用脚本对局专查证据与日期。

### 24 项反向探针

每次从副本当时的文件字节备份，只允许目标片段命中一次。写入后逐字节检查，`git status --porcelain --untracked-files=all` 仅出现该源文件。下表路径从 `src/` 起，摘要是 SHA-256 前十位。每行均在 finally 中确认注入内容未被另改，恢复备份后核对完整原摘要和空状态。24 项都在目标行为上变红，子进程均退出 1，无仍绿、注入失败或环境失败。M09、M10 因终端截断另跑一次留取断言，结果相同。

U、C 分别执行 `node node_modules/vitest/vitest.mjs run --project unit` 与 `node node_modules/vitest/vitest.mjs run --project client`，随后是 `tests/<路径>` 和表中引号内的 `-t` 过滤词。M08 不加过滤。E 执行 `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts -g RFC-037 --project=<引擎>`，每次重新构建。末列标出预期失败的断言位置及实际偏差，E 行号指 `tests/e2e/replay-readability.ts`。

| 编号 | 目标与所撤保护 | 原 / 注入 | 命令与过滤 | 断言与实测 |
|---|---|---|---|---|
| M01 | client/app-helpers.ts:115 首夜校准 | 2fb5897798 / 43f390cd87 | U server/replay-live.test.ts “首夜” | :46 应为第 1 夜，实为时间未知，共两例失败 |
| M02 | client/event-date.ts:46 无条件当首夜 | 2c5cfc2708 / 322b600bf7 | C client/event-panel.test.tsx “首条可见狼聊” | :140 应为时间未知，实为第 1 夜 |
| M03 | client/event-date.ts:51 去首日回推 | 2c5cfc2708 / 96296597d2 | C client/event-panel.test.tsx “首条可见狼聊” | :148 应为第 1 夜，实为时间未知 |
| M04 | server/replay/timeline.ts:183 当时改本局 | e1f476ed7c / e479736599 | U server/replay-live.test.ts “撕徽” | :106 缺少当时无警长 |
| M05 | server/replay/calendar.ts:36 去天亮后开枪修正 | 1dc9ab238a / 9bae879140 | U server/replay-chronology.test.ts “天亮” | 第 2 天误归第 2 夜 |
| M06 | shared/replay-schema.ts:64 解析丢弃证据 | 28efdd6759 / b228413a1e | U server/replay-contract.test.ts “真实终局” | :51 四种证据集合变空 |
| M07 | client/use-game-session.ts:50 留住进行中的旧页 | e4eccd6206 / e861e99b4c | C client/replay-release.test.tsx “错过终局” | :156 找不到进入完整复盘 |
| M08 | client/components/ReplayFocus.tsx:158 写死 4 号 | 22b6cd90bb / 533aab9db7 | C client/replay-ownership.test.tsx | :59 找不到 5 号原话 |
| M09 | server/replay/evidence.ts:87 拒绝时清票 | 71409b027d / eca3603739 | U server/replay-thoughts.test.ts “重复投票” | :185 true 分支少 thoughtSeq 111，false 对照通过 |
| M10 | client/replay-evidence.ts:124 跳过同次发言判断 | d89e29c72c / 49e36b74f6 | C client/replay-integrity.test.tsx “次日同席发言” | :77 应为 false，收到 true |
| M11 | client/replay-evidence.ts:161 忽略相邻降级 | d89e29c72c / a9c291bd0e | C client/replay-integrity.test.tsx “缺失降级正文” | :77 应为 false，收到 true |
| M12 | server/replay/decisions.ts:112 不核对目标 | 99a867a7be / 8e54728231 | U server/replay-evidence.test.ts “重投不能借用” | :268 多出 thoughtSeq 9 |
| M13 | shared/replay.ts:85 去遗言到发言的转场 | a7f5dc30d3 / 7eded4a758 | U server/replay-evidence.test.ts “遗言后仅一次转场” | :180 少 thoughtSeq 4 |
| M14 | client/replay-evidence.ts:179 终局优先 | d89e29c72c / 5eeb32e1c9 | C client/replay-evidence.test.tsx “首屏选首次放逐” | :114 首次放逐变好人胜利 |
| M15 | client/replay-evidence.ts:213 重投查普通发言 | d89e29c72c / bfb2bb46c5 | C client/replay-evidence.test.tsx “同日重投有发言” | :226 缺回看投票前原话 |
| M16 | server/replay/evidence.ts:29 忽略折算目标冲突 | 71409b027d / a35445690d | U server/replay-evidence.test.ts “投票目标冲突” | 应无票权，实给警长 4 和 [2,2,3,2] |
| M17 | client/pages/ReplayPage.tsx:87 忽略响应序号 | 3e5ee485d8 / 472ffbd8d3 | C client/replay-integrity.test.tsx “视角答复人对了” | :154 应为 null，收到 section |
| M18 | client/use-replay-postmortem.ts:48 清空返回滚动 | 1dd0e197b3 / 4aa87efde5 | C client/replay-release.test.tsx “通过菜单和快捷入口” | :93 应为 111，收到 0 |
| M19 | client/components/ReplayDrawer.tsx:40 移除焦点归还 | f387d86805 / 9042eb4898 | C client/replay.test.tsx “归还焦点” | :281 应为 button，收到 body |
| M20 | client/use-replay-navigation.ts:20 移除详情聚焦 | a5faeca0aa / cc8c800be1 | C client/curtain-call.test.tsx “进入 FINISHED” | :153 应为 section，收到 body |
| M21 | client/use-replay-navigation.ts:31 禁止窗口定位 | a5faeca0aa / dc036988ec | E firefox | :141 断言原话首行在视口内，收到 false |
| M22 | client/use-replay-navigation.ts:31 禁止窗口定位 | a5faeca0aa / dc036988ec | E webkit | :141 断言原话首行在视口内，收到 false |
| M23 | client/use-replay-navigation.ts:30 忽略所需高度 | a5faeca0aa / 72c33763c8 | E chromium | :142 断言理由首行在视口内，收到 false |
| M24 | client/use-replay-navigation.ts:65 切标签清零 | a5faeca0aa / 93169d827c | E chromium | :170 应为 117，收到 0 |

此前已关闭的 C-319、C-320、C-322 在 M09–11 和 M07 仍有约束，C-323 的旧公告日期在完整用例内复跑。M08 能发现直接错署名，M19 能发现完全不归还焦点。两者都漏掉本轮 P7、P8 中的具体条件。

### 八项验收与计划核对

文件从 `tests/` 起。判定依据包括前述实局、独立浏览器测量和反向探针。标准套件通过不能消除 P7、P8。

| AC | 判定 | 回归会在哪个断言暴露，现有缺口 |
|---|---|---|
| 1 历史日期 | PASS | `server/replay-chronology.test.ts:24–85` 对照开局、首夜准备、竞选、空夜、次夜与开枪连带的日夜。`client/event-panel.test.tsx:17–56,128–193` 核对公告与不可校准片段。`server/replay-live.test.ts:13–76` 对照真实投影，见 P5、M01–03、M05。 |
| 2 兼容与来源 | NEEDS WORK | `shared/schemas.test.ts:156–196`、`server/replay-contract.test.ts:5–77` 断言旧版可读、四类证据与逐项实际序号。`server/replay.test.ts:180,289,329` 核对在局、异会话 404、释放后视角 410 与快照可读。`client/replay-release.test.tsx:22–61,119–189`、`client/spectator.test.tsx:362` 覆盖释放、停轮询、无模式拒绝重开。M06、M07 会失败。P8 的两条引用各自可解析，组合展示时没有核验标题和原话的来源一致。 |
| 3 署名 | NEEDS WORK | `client/replay-ownership.test.tsx:41–61` 从 4 号切到 2 号，公告无原话，5 号发言仍署 5 号，M08 会失败。主动选中符合要求。首次回顾的标题未与卡片一起检查，见 C-336。 |
| 4 动机 | FAIL | `server/replay-evidence.test.ts:58–152,173–180,211–273`、`server/replay-thoughts.test.ts:72–218`、`client/replay-integrity.test.tsx:41–132,157–165` 断言同席多次发言、遗言、重投、连带转场的精确序号，真人、降级和缺字段时不配对，见 M09–13。P8 去掉 #65 时明明有 #37 与 #38，首屏却显示无动机。P9 另列上游缺审计。 |
| 5 关键时刻 | FAIL | `client/replay-evidence.test.tsx:112–301,352–366`、`e2e/replay.spec.ts:82–159` 对照首次放逐、PK、终局、自曝、回归原序号及重投禁跨轮，见 M14、M15。没有关键证据且末条为发言时，独立回顾需保持同一来源，另测主动点选后的区别，见 P8。 |
| 6 票型 | PASS | `server/replay-evidence.test.ts:155–172,237–315`、`client/replay-evidence.test.tsx:112–136,230–250` 核对 2、9 投 3 折 4 个半票，警长 4 投 9 折 3 个半票，弃权不计，缺失、重复或冲突时整轮无折算。`server/replay-live.test.ts:78–114` 对照撕徽前后和旧文，见 P6、M04、M16。 |
| 7 视角与拷问 | PASS | `client/replay-evidence.test.tsx:302–350` 逐条比数量、序号与正文，对照 [4,16]、[2,16]、[2,29] 的迟到结果。`client/replay-integrity.test.tsx:133–155` 拒收座位正确但序号错误的结果。`client/replay-release.test.tsx:64–117`、`client/postmortem-voice.test.tsx:300–323`、`e2e/postmortem.spec.ts:38–101` 断言单面板、入口资格、聚焦、返回位置、请求与语音次数，见 M17、M18、M24。 |
| 8 终局路径 | FAIL | `e2e/game.spec.ts:64–112`、`e2e/replay.spec.ts:13–197,201 起`、`e2e/browsers.spec.ts:74`、`e2e/replay-readability.ts:105–176` 核对双端翻牌、两段首行和末行、无横滚、列表、键盘、离线与重开。`client/replay.test.tsx:242–281` 可抓住去掉归还焦点的改动，见 M19–24。P7 证明真实引擎的指针路径仍失败。 |

### 五维判断、风险与范围

| 维度 | 判定 | 实际依据与处理 |
|---|---|---|
| RFC 一致性 | FAIL | §2.3 要求首次独立回顾清楚标明同一条原话与动机，AC-8 要求归还焦点。按 C-335、C-336 修复并补上述反例。未看到获批偏差可豁免这两项。 |
| RULES | NEEDS WORK | `ReplayDrawer.tsx:35–46` 的归还目标与 A11Y-5 不符，`ReplayFocus.tsx:149–165` 的标题违反 UI-8。沿用现有触发按钮和证据序号即可修复。未改引擎、依赖、裁决或动作协议，未观察到触碰 §6 未裁决分支。P9 单列。 |
| 可见性与数据边界 | PASS | `src/server/routes/games.ts:176–216,242–275` 延续会话、阶段校验与截止序号投影。按 C-8、SEC-5、SEC-6、AI-5，`src/server/replay/snapshot.ts:61–115` 只把结构化 reason 写作动机，复盘证据随终局提供。P5、P9 和服务端契约测试未见新增行动、语音、收费、密钥或私密字段外露。保留投影与释放局的反例。 |
| 性能 | PASS | 入口分包、产物扫描、五次冷启动中位数不超过 2 秒的断言均通过。非阻塞建议为 `src/client/components/ReplayInspector.tsx:89–99` 的逐条来源查询做长局测量，若出现卡顿，可复用每份快照的序号索引。未据此推断无限长记录的耗时。 |
| 可维护性 | NEEDS WORK | 第二次返工的共享只读常量与两端职责合理，相关源码均在 400 行内。已有多数测试能捕获字段和顺序退化。建议分别用三引擎直接点击和带不同作者的残缺快照覆盖两个缺口，后者同时断言标题、正文、理由、选中节点和观察序号。 |

**总体风险 Medium**。主要影响使用 WebKit 关闭抽屉后继续键盘操作的人，以及回看缺失记录的玩家。两处均能按既有规则判定，无新增产品取舍。C-335、C-336 阻塞，退回阶段 7。C-337 与长局性能建议不阻塞 037。直接前置、引擎与计费方式不变，未迁移其他状态。

### 工作区交还

复跑结束后，原件及副本 HEAD、723 个受控文件的总摘要均与基线一致，工作区和暂存区均为空。没有导入补丁或另行复制新文件。两次按 `git status --porcelain --untracked-files=all --ignored -z` 核对 52287 个忽略项，分别为本轮依赖与测试缓存 52094 项、dist 98 项、测试对局日志 93 项、覆盖率和 Playwright 结果各一项。按依赖清单核对顶层包、缓存和内部联接，未发现外部目标或未知内容。

`git worktree remove` 退出 0。Windows 注销登记后仅剩真实的 node_modules 及其下的 353 个目录和 675 个指向本轮依赖树内的目录联接，无文件。核对两遍后整体移入系统回收站，核实原位置为 `C:\Users\10713\AppData\Local\Temp\howl-r37-r3-690cf3`。副本目录和登记均已消失。原件仅追加本轮评审并更新 `RFCS.md` 的状态、冲突与版本记录，未动实现、暂存或提交，未推送、合并或删除任务分支。

## Round 4 -- 2026-12-21

**Changes requested · High**。C-335、C-336 已通过双向复核。新增阻塞 C-343。玩家双击遮罩关闭复盘抽屉时，第二击会点到背景的“再来一局”，发出建局与启动请求，随后离开当前复盘。两种尺寸和三种浏览器都能复现。另有一处非阻塞的署名断言缺口 C-344。

### 待审范围与隔离

- 阶段 8，全新上下文，未参与实现。原件 `C:\Users\10713\AppData\Local\Temp\howl-r37-evidence-a427`，分支 `codex/rfc-037-replay-evidence`，HEAD `5c1364fe9ba2abde15634466164e486248b17756`。交接时 `git status --short --untracked-files=all` 为空，暂存区无差异。没有补丁、待复制文件或删除项。
- `RFCS.md` §2 为 `Implemented`，§3 与 RFC 抬头一致，013、014、023、031、034 都是 `Reviewed`，无直接后继。PRD 的产品类型是 game + web app。按 FR-9、12、22、33、53、56、NFR-7、D19、D66、F25、F31–33、F58、F68、F71、CR-030 C3、RULES §5–7 和 `TEST-STRATEGY.md:1092` 起的 037 小节核实八项验收。依 C-8 仅在终局从事件生成快照，依 C-309 按当前节点截断视角，保留完整时间线。FEATURES 无 Status 列。
- 从 `28cf103` 起核对各次 `git diff --name-only <提交>^ <提交>` 与 §5.3、§5.5–5.7。037 的 `fbbc3a5`、`6cec9a3`、`33366ab`、`5c1364f` 依次为 49、34、19、10 项，逐项一致，去重 62 个文件。穿插的 012 提交 `a227777`、`6b67346`、`f7c1d8c` 按与复盘的衔接核对，特别是 App 的输入保护。未变更相邻 RFC 的状态。
- `git worktree add --detach` 在 `C:\Users\10713\AppData\Local\Temp\howl-r37v04-7fa2` 建立同提交独占副本，核对 Git 登记。按 `git -c core.quotePath=false ls-files` 顺序，对“相对路径、空格、文件 SHA-256 大写十六进制”以 LF 连接后再取 SHA-256。原件与副本 `Count=725 Diff=0 SHA=8A7C57F10476665FE7FE24EA7D1DB80B310AD7961B26C560614FEC6B7A232DB7`。§5.7 所述 723 项是在合入 012 前验证的数量，当前提交另含 012 的两个新增文件。
- 浏览器独立诊断均在副本用 `HOWL_FAKE_AI=1`、`HOWL_DIAGNOSTICS=0`、`node --import tsx --input-type=module` 从标准输入执行。Playwright 用本轮构建的 `dist/client`，只提供本地资源和内存响应。同局读取 410、快照 200、流 204。脚本终局后先释放，确认活动事件为空，再用 `ReplaySnapshotSchema.parse` 解析快照。Chrome 158.0.8127.108、Firefox 159.0、WebKit 27.2。下述 P10、P11 的退出 1 是对未变异版本的独立断言失败。

### C-343 · 阻塞 · 关闭抽屉的同一次操作可以重开对局

**P10 · 鼠标和触屏**。用 `tests/e2e/replay-readability.ts:releasedSpeech` 生成已释放的脚本局，发言“我准备参选。”，理由“动机。”。进入完整复盘后，滚回页首，打开指定抽屉并等 250 ms。取得背景“再来一局”按钮矩形中心，在点击前用 `document.elementFromPoint` 确认那里实际命中 `.replay__drawer-backdrop`。保留遮罩直接按坐标操作。每个组合新建页面，鼠标组 `hasTouch=false`，触屏组 `hasTouch=true`。建局响应由测试替身返回 201 和 `gameId=new-round`，启动返回 202，均未接触真实服务。

| 视口、抽屉和本次坐标 | 输入 | Chrome | Firefox | WebKit |
|---|---|---|---|---|
| 1280×800 身份 (1213, 37) | `page.mouse.dblclick(x,y,{delay:35})` | 误重开 | 误重开 | 误重开 |
| 1280×800 身份 (1213, 37) | 两次 `page.touchscreen.tap(x,y)`，间隔 90 ms | 误重开 | 误重开 | 误重开 |
| 360×720 视角 (211, 112) | 同上鼠标双击 | 误重开 | 误重开 | 误重开 |
| 360×720 视角 (211, 112) | 同上触屏连点 | 误重开 | 误重开 | 误重开 |

```text
chromium 1280 身份 mouse 1213 37 redirect true posts [["POST","/api/games","scripted"],["POST","/play"]]
webkit 360 视角 touch 211 112 redirect true posts [["POST","/api/games","scripted"],["POST","/play"]]
geometry skips 0 unexpected 12
AssertionError [ERR_ASSERTION] 12 !== 0
```

启动请求的完整路径为 `/api/games/new-round/play`，跳转为 `?game=new-round`。预期两次请求均为 0，12 组均依次各发一次，退出 1。首次定位时将建局拦为 410，用身份抽屉、鼠标 delay 50 和触屏间隔 90 ms，桌面三引擎单击对照均 0 次建局，双击和连点共 6 组均发出建局。捕获到 Firefox 触屏两次 click 的 detail 都为 1，鼠标为 1、2。手机身份抽屉在部分位置会盖住目标，共 3 组发出建局，合计 `9 !== 0`，退出 1。故上表手机统一用较短的视角抽屉，逐次检查遮罩命中。

**P11 · 按住回车**。两个视口分别用键盘打开身份、视角、推理，Tab 到“关闭”，按下 Enter。确认对话框已消失且入口重新聚焦。保持按键按下，300 ms 后再次 `keyboard.down('Enter')` 产生重复事件，最后 `keyboard.up('Enter')`。三引擎共 18 组均先还焦点又重新开启抽屉。原始输出含 `webkit 360 推理 returned true reopened 1`、`18 unexpected`、`18 !== 0`，退出 1。这条路径没有发出建局请求。

**原因与建议**。037 AC-8、034 AC-5 要求关闭后归还焦点。A11Y-5 还明确要求同一按键或手势不得继续提交下一步。`src/client/App.tsx:109` 已挂载 `useDialogInput`，但 `src/client/components/ReplayDrawer.tsx:87` 的遮罩未声明 `data-dialog-layer`。`src/client/use-dialog-input.ts:23–29,43–62` 因此不能识别该层及关闭前后的切换。第二击落在 `src/client/pages/ReplayPage.tsx:204–212`，沿 `src/client/use-game-session.ts:141–155` 和 `src/client/api.ts:220–244` 重开。底层按钮与遮罩关闭行为在旧版已存在，本轮对复盘弹层的验收仍须遵守该规则。建议让复盘抽屉接入既有输入保护。保留正常的焦点归还和推理跳转，补单击、双击、触屏连点、长按、松键后主动操作的三引擎回归。遮罩关闭后断言建局和启动请求均为 0，另一次主动重开各一次。可复用 `tests/e2e/dialog-gestures.ts` 的坐标与实际覆盖层核验。

### 上轮两项阻塞的双向复核

**C-335 已关闭，P7**。从仓库的 `releasedSpeech` 生成 128 字长原话和“这票能够看清二号的立场。”。每个尺寸、引擎组合从谢幕进入复盘，等节点详情聚焦。360×720、1280×800 下依次检查三个抽屉。每个入口用键盘、鼠标坐标中心或 `touchscreen.tap` 打开，再分别用 Escape 和对应输入方式激活“关闭”。开时检查抽屉获得焦点，等对话框移除后再等 100 ms，视角抽屉等 450 ms 并追加 Tab 到“推理”。推理中的首个可跳转按钮另做主动跳转，检查焦点在对应节点详情且原话存在。

| 浏览器 | 键盘归还 | 鼠标归还 | 触屏归还 | 视角关闭后 Tab 到推理 | 推理主动跳转到详情 |
|---|---|---|---|---|---|
| Chrome | 12/12 | 12/12 | 12/12 | 12/12 | 2/2 |
| Firefox | 12/12 | 12/12 | 12/12 | 12/12 | 2/2 |
| WebKit | 12/12 | 12/12 | 12/12 | 12/12 | 2/2 |

原始输出含 `{"engine":"webkit","version":"27.2","width":360,"keyboard":6,"mouse":6,"touch":6,"jump":1,"tab":6}`、`errors []`，退出 0。涵盖上轮 54 组，扩到 108 组。M01 撤回入口聚焦后，WebKit 的原按钮焦点断言失败。M08 撤回跳转聚焦，焦点落在按钮。恢复后 192 项与三引擎专项均通过。P11 另核对尚未松开的按键，不影响单次关闭会正确归还的事实。

**C-336 已关闭，P8**。用 `finishedGame`、种子 20261117、屠边、1 号跳过，给 `scriptedAgent` 的 SPEECH 加上座号前缀和“座号的对应理由。”。释放后取完整快照。按上轮截到 #64，分别保留 #65，或删去 #64 的可选引用与 #65。另有删除全部 evidence 的旧版。三引擎 360×720 各测四组。

```text
完整      selected=96 source=82 reason=84  4号，警长归票：听清楚再投。
保留 #65  selected=64 source=37 reason=38  已选 5 号发言 / 另一段回顾 · 第 1 天 · 竞选发言 · 2 号
去掉 #65  selected=64 source=37 reason=38  2号 / 2号，我上警，请把票给我。 / 2号的对应理由。
旧版      selected=64 source=undefined reason=undefined  当前记录
```

两组片段的独立回顾作者、原话和理由均为 2 号。切 4 号视角时访问 `/replay/seat/4?seq=64`，410 提示出现，详情不变。再点时间线 #64 后，只见 5 号“5号，我先过，听后面的。”。保留 #65 时显示“5号的对应理由。”，移除时明示缺失。12 组无错误，退出 0。M02、M04–07、M21–23 各自触发来源、正文或动机断言，恢复后通过。M03 接口不匹配不计入关闭证据。

**C-337 跟踪，P9**。在副本中以 `HOWL_DIAGNOSTICS=0 node --import tsx --input-type=module` 从标准输入运行。初次脚本误指向 `src/server/project.ts`，退出 1，`ERR_MODULE_NOT_FOUND`，没有对局。改用 `src/server/project/index.ts` 后，分别按屠边、屠城从种子 1 跑到 24，玩家座号按种子从 1 至 9 循环，固定跳过，`runGame` 最多 400 步。给 `scriptedAgent` 的动作附上由座号、阶段、动作、正文或目标组成的可追溯理由。仅在内存中观察 `registry.submit` 接受动作时是否刚有阶段拒绝。每局确认 FINISHED、快照解析成功，核对 AI 动机和对应原话、投票、唱票明细、放逐与较早的同日票型，以及每个狼席投影中聊天和准备的日期。

```text
retry 2 85 1|DAY_LAST_WORDS|SPEECH|我先走了，后面靠你们了。 LAST_WORDS null
retry 3 85 1|DAY_SPEECH|SPEECH|我先过，听后面的。 SPEECH null
{"games":48,"speech":1085,"missingAudit":32,"aiVotes":734,"ballots":141,"runoff":18,"exile":123,"firstNight":816,"otherNights":1053,"fail":[]}
```

退出 0。1,085 条 AI 发言中 32 条紧随 `PHASE_MISMATCH` 后的成功重试，已生成结构化理由，却没有同座、同次决定的 `AI_THOUGHT`，也没有 `thoughtSeq`。与上轮 C-337 一致，归入既有编排问题。其余发言和 734 张 AI 票的理由核对一致。首夜 816、其余夜 1,053 是按观察席累计的条数。

**C-344 · 非阻塞 · 卡片座号缺独立断言**。`tests/client/replay-integrity.test.tsx:185–196` 检查另段标题中的 2 号、原话、动机和当前 5 号，未核对卡片自己的署名。M24 只让 `src/client/components/ReplayFocus.tsx:160` 在当前记录为发言时传该记录的座号，保留标题、日期、正文、理由。两项定向测试仍过。建议在详情区域对 `article` 的可访问名称或 `.os-compare__name strong` 分别断言首屏 2 号、主动选中后 5 号。P8 在正常版本已直接核对，未发现实际署名错误。

### 单点变异与恢复

每次只在副本读取当前目标字节备份，原片段唯一命中才写入。逐字节核对注入结果，`git status --porcelain --untracked-files=all` 必须仅列目标文件。定向子进程结束后在 `finally` 确认变异文件未被再改，恢复原始字节并校验整个 SHA-256 和空状态。下表摘要取前十位。24 项均成功注入并还原，22 项命中预期行为，M03 因接口差异失败，M24 仍绿。除 M24 退出 0 外其余子进程均退出 1。没有把环境异常或不相干报错当成回归证据。

U、C 为 `node node_modules/vitest/vitest.mjs run --project unit`、`node node_modules/vitest/vitest.mjs run --project client`，后接 `tests/` 下的文件及引号内的 `-t` 过滤词。M12 跑文件内全部测试。I 代表 C `client/replay-integrity.test.tsx`，R 代表 C `client/replay-evidence.test.tsx`。E 运行 `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --project=webkit -g 谢幕`，会重新构建。

| 编号 | 目标与变异，相对 `src/` | 原 / 注入 | 定向范围与结果 |
|---|---|---|---|
| M01 | client/pages/ReplayPage.tsx:62 取消入口聚焦 | 159925c1b3 / cd4bd320d8 | E，replay-readability.ts:165，`Expected: focused`、`Received: inactive` |
| M02 | client/replay-evidence.ts 回退到 HEAD^ 的首屏选择 | d3aee21718 / d89e29c72c | I “快照停在”，两组均误选 5 号卡，缺“已选 5 号发言” |
| M03 | client/components/ReplayFocus.tsx 单独回退到 HEAD^ | 78df8c058c / 22b6cd90bb | I “快照停在”，旧组件把布尔值当旧条目，`TypeError: Cannot read properties of undefined (reading 'seat')`，不计，改做 M21–24 |
| M04 | client/replay-evidence.ts:247 最早配对改为最后 | d3aee21718 / eb1a7df06a | I “快照停在”，有 #65 时错误显示 5 号 |
| M05 | 同文件:251 允许当前原话标另一段 | d3aee21718 / 2ad479c8db | I “首个有效配对”，误显“另一段回顾” |
| M06 | 同文件:254 不回退首份实际唱票 | d3aee21718 / dad5fa7406 | I “末条是未配对发言”，缺“首轮放逐唱票” |
| M07 | 同文件:246 主动选择仍使用首屏示例 | d3aee21718 / e772ae007d | I “快照停在”，两组主动选择后仍有“请听我说” |
| M08 | client/use-replay-navigation.ts:135 跳转不聚焦详情 | a5faeca0aa / 3f5199a418 | R “独立推理保留”，:390 期望 section，实为 button |
| M09 | server/replay/calendar.ts:36 天亮后仍按夜间开枪 | 1dc9ab238a / 63072992d9 | U server/replay-chronology.test.ts “天亮”，:72 日夜数组不等 |
| M10 | shared/replay-schema.ts:64 解析丢证据 | 28efdd6759 / c93f383f85 | U server/replay-contract.test.ts “真实终局”，:51 四种证据变空集 |
| M11 | client/use-game-session.ts:50 保留过期局中视图 | e4eccd6206 / e861e99b4c | C client/replay-release.test.tsx “错过终局”，:156 找不到“进入完整复盘” |
| M12 | client/components/ReplayFocus.tsx:160 固定作者为 2 号 | 78df8c058c / 587d24ad8d | C client/replay-ownership.test.tsx，:59 找不到 5 号的 article |
| M13 | server/replay/evidence.ts:87 被拒后清空已投票 | 71409b027d / eca3603739 | U server/replay-thoughts.test.ts “重复投票”，:185 重复组丢 thoughtSeq 111 |
| M14 | server/replay/decisions.ts:112 不比对投票目标 | 99a867a7be / e3321a9a77 | U server/replay-evidence.test.ts “重投不能借用”，:268 票型证据不等 |
| M15 | client/replay-evidence.ts:124 略过同次决定核验 | d3aee21718 / ef0d4db221 | I “次日同席发言”，:77 期望 false，收到 true |
| M16 | 同文件:179 默认优先终局 | d3aee21718 / 86503f1a85 | R “首屏选首次放逐”，:114 放逐变“好人胜利” |
| M17 | 同文件:213 重投回查普通发言 | d3aee21718 / 5d7a66405b | R “同日重投有发言”，:226 缺回看原话按钮 |
| M18 | server/replay/evidence.ts:29 忽略折算票目标冲突 | 71409b027d / c4de955e7c | U server/replay-evidence.test.ts “投票目标冲突”，:285 错误保留警长和权重 |
| M19 | client/pages/ReplayPage.tsx:92 接受序号不符的答复 | 159925c1b3 / bd1fd95d74 | I “视角答复人对了”，:154 错误显示席位视角 section |
| M20 | client/use-replay-postmortem.ts:48 收起时列表归零 | 1dd0e197b3 / 4aa87efde5 | C client/replay-release.test.tsx “通过菜单和快捷入口”，:93 期望 111，实为 0 |
| M21 | client/components/ReplayFocus.tsx:154 回顾标题借所选座号 | 78df8c058c / a757a966bb | I “快照停在”，:188 两组都找不到 2 号标题 |
| M22 | 同文件:165 原话借所选正文 | 78df8c058c / 762859078e | I “快照停在”，:189 两组都缺“请听我说” |
| M23 | 同文件:167 理由借所选引用 | 78df8c058c / 998f1d0b92 | I “快照停在”，:190 两组都缺“先拿警徽” |
| M24 | 同文件:160 仅卡片署名借所选座号 | 78df8c058c / 264584dc72 | I “快照停在”，`2 passed / 12 skipped`，见 C-344 |

### 标准命令与实跑输出

Windows，Node v22.24.0、pnpm 10.33.0。仅在隔离副本运行，`E2E_PORT=47374`、`PERF_PORT=47375`、`HOWL_FAKE_AI=1`。阶段 8 的基线先跑定向、标准检查和三引擎专项，变异恢复后跑全量。省略依赖列表、实验性代理与终端色彩提示。只有下方明确给过滤项的命令限于局部。

| 命令 | 基线 | 恢复后 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0，`Lockfile is up to date, resolution step is skipped`，`resolved 281, reused 281, downloaded 0, added 281, done` | 沿用安装结果 |
| `pnpm typecheck` | 0，`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` | 0，无诊断 |
| `pnpm lint` | 0，`eslint .` | 0，无诊断 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同左 |
| `pnpm test` | 1，meta `Test Files 1 failed / 8 passed (9)`、`Tests 7 failed / 63 passed (70)`，见下 | 第四次 0，`166 passed (166)`、`1610 passed (1610)`，再 `9 passed (9)`、`70 passed (70)` |
| `node -e "console.log(JSON.stringify(require('./coverage/coverage-summary.json').total))"` | 0，lines 1129/1165 96.9%，branches 890/996 89.35% | 0，lines 1129/1165 96.9%，branches 890/996 89.35% |
| `pnpm build` | 0，`built in 290ms`、`built in 92ms` | 0，`built in 311ms`、`built in 150ms` |
| `pnpm test:perf` | 0，`3 passed (5.8s)` | 0，`3 passed (5.2s)` |
| `pnpm test:e2e tests/e2e/browsers.spec.ts --grep 谢幕` | 0，`3 passed (24.0s)` | 0，M01–20 恢复后 `3 passed (24.2s)` |
| `pnpm test:e2e` | 仅上述专项 | 0，`Running 43 tests using 1 worker`、`43 passed (5.5m)`，Chrome 35 项，Firefox、WebKit 各 4 项。`browsers.spec.ts:75` 依次 3.8s、5.0s、4.9s，`:82` 遗言保护三引擎通过。`postmortem.spec.ts:13` 13.8s，`replay.spec.ts:13,201` 15.2s、4.0s |
| `node scripts/verify-skills.mjs` | 0，`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` | 0，同左 |
| `node scripts/trace-check.mjs .` | 0，`0 failure(s), 15 warning(s)` | 0，同左，索引变更前 |
| `git diff --check` | 交接无差异 | 0，无输出 |

```text
pnpm exec vitest run tests/client/replay-integrity.test.tsx tests/client/replay-evidence.test.tsx tests/client/curtain-call.test.tsx tests/server/replay-live.test.ts --maxWorkers=2
Test Files 4 passed (4)   Tests 33 passed (33)   exit 0

pnpm exec vitest run --project unit --project client --maxWorkers=2 tests/server/replay tests/client/replay tests/client/event-panel.test.tsx tests/shared/schemas.test.ts tests/client/curtain-call.test.tsx tests/client/postmortem-voice.test.tsx tests/client/spectator.test.tsx
Test Files 18 passed (18)   Tests 192 passed (192)   exit 0
基线 17.91s，M01–20 恢复后 19.05s，M21–24 恢复后 21.42s
```

**失败与重试**。第一次全量的离线声线导入出现 `Error: spawnSync py ENOENT` 和 `Error: ffmpeg failed: undefined`。只给验证进程设置 `HOWL_PYTHON` 指向现有 Python 3.12.16，在 PATH 前加入同套 FFmpeg、ffprobe 9.0.2。按 README 执行 `pnpm exec vitest run --project meta tests/meta/voice-pack-import.test.ts`，退出 0，`1 passed (1)`、`7 passed (7)`，18.51s。

恢复后第二次全量先过 `Test Files 166 passed (166)`、`Tests 1610 passed (1610)`，再在 `tests/meta/commands.test.ts` 和 `tests/meta/coverage.test.ts` 两次启动的 unit 内遇到 `tests/server/selfplay.test.ts:330` 的 C-186，`30 局的堆增长在合理范围内`、`Error: Test timed out in 5000ms.`。未生成覆盖率文件，引起第三项失败。meta 汇总为 `2 failed / 7 passed (9)`、`3 failed / 67 passed (70)`，退出 1。随后读取覆盖率也报 `MODULE_NOT_FOUND`。

第三次仅对该进程设 `VITEST_MAX_WORKERS=2`。先跑 `pnpm exec vitest run --project unit tests/server/selfplay.test.ts -t '30 局的堆增长'`，退出 0，`1 passed / 18 skipped (19)`，3.98s。再跑 `pnpm test`，退出 1，`1610 passed (1610)`，meta `2 failed / 68 passed (70)`。内层普通 unit 已通过，带覆盖率的内层仍在 C-186 超时，报告文件缺失。另设 `VITEST_MAX_WORKERS=1` 跑 `pnpm exec vitest run --project unit --coverage tests/server/selfplay.test.ts -t '30 局的堆增长'`，`1 passed / 18 skipped (19)`，4.88s。该命令仅跑一项，行覆盖 72.7%、分支 62.85% 低于全量阈值，故进程退出 1，仅作超时诊断。

第四次保持声线工具配置，进程内设 `VITEST_MAX_WORKERS=1` 再执行完整 `pnpm test`。未修改测试、超时或阈值。所有项目通过。最后 `git diff --check` 退出 0，`git status --short --untracked-files=all` 为空。

```text
Test Files 166 passed (166)  Tests 1610 passed (1610)  Duration 168.07s
Test Files   9 passed (9)    Tests   70 passed (70)    Duration 205.33s
pnpm test EXIT 0
"lines":{"total":1165,"covered":1129,"skipped":0,"pct":96.9}
"branches":{"total":996,"covered":890,"skipped":0,"pct":89.35}
```

### 八项验收与测试计划

下列路径从 `tests/` 起。结合运行、断言和反向验证判定。正常的单次返回与同一手势继续触发分开判断。

| AC | 结论 | 关键断言及范围 |
|---|---|---|
| 1 历史日期 | PASS | `client/event-panel.test.tsx:17–55,128–193` 对照当前日、旧公告和缺失日期，`server/replay-live.test.ts:13–76` 以实际狼席投影核对首夜 #2、后续狼聊和准备，不向公开数组补开局。`server/replay-chronology.test.ts:23–85` 核对开局、竞选、空夜、换夜、天亮前后开枪及连带记录，M09 会失败。 |
| 2 兼容与来源 | PASS | `shared/schemas.test.ts:156–196`、`server/replay-contract.test.ts:23–77` 检查旧版、可选证据和逐条来源、局中无 evidence、异会话 404、释放后视角 410 与快照仍可读。`client/replay-release.test.tsx:22–61,119–189` 和 `client/spectator.test.tsx:284` 起覆盖迟到响应、停止读取、模式和无模式错误。M10、M11、P8。 |
| 3 署名 | PASS | `client/replay-ownership.test.tsx:41–61` 切换 4、2 号后断言公告、跳过、票型、出局、终局没有冒名气泡，5 号原话仍为 5 号。M12、P8。C-344 限于独立回顾卡片的座号断言。 |
| 4 动机 | PASS | `server/replay-thoughts.test.ts:72–218`、`server/replay-evidence.test.ts:58–180,211–273`、`client/replay-integrity.test.tsx:41–132,157–198` 对照同席多次、竞选、遗言、拒绝、重投、末票连带结算，排除不同目标、降级、真人和缺字段。P8、M02、M13–15、M21–23 核对有无 #65 时都能看到 #37、#38。C-337 属于上游无审计，维持原记录。 |
| 5 关键时刻 | PASS | `client/replay-evidence.test.tsx:112–272,352–366` 核对首次放逐、仅平票、PK 跳过、自曝、无证据、原话回查和逐级返回。`client/replay-integrity.test.tsx:167–233` 验独立回顾不改选中项、无配对时回退唱票或终局。`e2e/replay.spec.ts:82–159` 对照实际节点，M04–07、M16、M17。 |
| 6 票型 | PASS | `server/replay-evidence.test.ts:154–172,237–315`、`client/replay-evidence.test.tsx:112–136,230–250` 断言 2、9 投 3 合计 2 票，警长 4 投 9 计 1.5 票，弃权不计分。移交前后分开，冲突或重复时整组不折算，放逐另认死亡事件。M18 及 `server/replay-live.test.ts:78–114` 撕徽与旧正文。 |
| 7 视角与拷问 | PASS | `server/replay.test.ts:180,289,329` 与截断投影对照。`client/replay-evidence.test.tsx:302–350,369–390`、`client/replay-integrity.test.tsx:133–155`、`client/replay-release.test.tsx:64–117`、`client/postmortem-voice.test.tsx:300–323`、`e2e/postmortem.spec.ts:38–97` 检查乱序、完整时间线、单实例、无资格、入口聚焦、返回位置与问答和声音次数。M08、M19、M20、P7、P8。 |
| 8 终局路径 | FAIL，A11Y-5 | `e2e/game.spec.ts:65–112`、`e2e/replay.spec.ts:13,201`、`e2e/browsers.spec.ts:75`、`e2e/replay-readability.ts:105–189` 覆盖双端翻牌、身份、长文与理由首末行、离线、横滚、重看和正常重开。M01、P7 验单次关闭。现有用例未在关复盘抽屉时监测同次手势的后续请求。P10、P11 失败，见 C-343。 |

### 五维判断

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 一致性 | NEEDS WORK | §2.3 的作者和节点已分离，首屏与主动选择路径通过。AC-8 的弹层允许误重开，按 C-343 增加操作隔离及浏览器反例。 |
| RULES | FAIL | `ReplayDrawer.tsx:87` 没有纳入现有弹层保护，违反 A11Y-5。首屏署名符合 UI-8。与 `28cf103` 相比引擎、依赖、锁文件未变，未新增 ARCH-11 未裁决分支。平票、重投、折算、开枪与遗言继续依引擎事件处理。 |
| 可见性与数据保护 | PASS | `src/server/routes/games.ts:176–216,242–275` 延用会话、终局及投影边界。`src/server/replay/snapshot.ts:61–115` 按 AI-5 只取结构化 reason。局中未新增终局证据、私密字段或语音来源。未见新增密钥或日志输出。保留 SEC-5、SEC-6、RUL-21、RUL-24 的既有回归。 |
| 性能 | PASS | 首屏入口分包、产物扫描及 5 次冷启动中位数不超过 2 秒的断言通过。释放局有停止轮询、迟到响应和请求次数检查。`src/client/components/ReplayInspector.tsx:89–99` 随推理条数多次查时间线，长局可单独测量再决定是否按快照建索引。 |
| 可维护性 | NEEDS WORK | 62 个涉及文件中本轮生产源码、样式、测试均未越过 400 行，最长测试 397 行。建议用 C-344 的独立座号断言防止卡片与标题分离，输入保护继续共用现成逻辑。 |

**总体风险 High**。正常关闭、回顾署名和节点保持均已核实。玩家仅想离开一次抽屉却会启动另一局，且当前重开沿用原局 AI 模式，因此 C-343 阻塞交付。实测使用 scripted 模式和请求替身，未触发付费调用。C-344 不阻塞。已有 C-337 涉及 `src/server/orchestrator.ts:1099–1155,1193–1201` 重试成功后的审计，该文件相对 `28cf103` 无差异。P9 确认 48 局中有 32 条缺审计，仍单独跟踪，复盘不补写理由。没有新增产品裁决。

**未验证**。M-3 真人读屏、M-6 实体手机和软键盘、实际 Safari 和 Edge、最近两版完整浏览器矩阵、真实付费模型、生产云语音与真人听感均未验证。前后台切换用浏览器事件复现，未模拟操作系统冻结进程。WebKit 只提供引擎级证据。

**N/A**。纯浏览器单人回合制游戏不涉及商店认证、实时帧率、手柄、登录账号、公开 SEO、中途存档格式和跨端同步。M-7 是 036 的场景构图。037 无批量自对局指标，未改引擎和批跑入口，除标准测试外用 P9 直接跑 48 局，未另行执行 `pnpm selfplay`。P7–11 及服务端整合测试均使用脚本替身。

### 工作区交还

全量复跑后，确认本轮进程已退出，两边 HEAD 和全部 725 个受控文件与交接时逐字节一致，总摘要未变。工作区和暂存区均无差异。两次按 `git status --porcelain --untracked-files=all --ignored -z` 核对忽略项共 52,245 个，包含依赖及缓存 52,098 个、构建产物 98 个、测试对局日志 47 个、覆盖率及 Playwright 结果各一个。核对顶层、锁文件中的 281 个安装包及 675 个内部联接，无未知项。两次路径清单的 SHA-256 都是 `601ea1a6fdc6949ed800a78c13b4c80a25cef0893d3fd43bdd93d453d301d49b`。无额外导入项，未动共享工具目录。

`git worktree remove` 退出 0，Git 登记已消失。核对真实目录和唯一的 node_modules 后，两次不跟随联接检查均为 `Verified empty dirs=353 junctions=675 files=0`，所有联接指向本轮依赖树内部。整体移入系统回收站，核实原位置为 `C:\Users\10713\AppData\Local\Temp\howl-r37v04-7fa2`，副本路径和登记均已撤下。再次确认原件与暂存区无变化后，仅追加本轮报告并更新 `RFCS.md`。没有提交、推送、合并或删除任务分支。

## Round 5 -- 2026-12-22

**Reviewed · Low**。关闭 C-343 和 C-344。在手机和桌面上，连续点遮罩都只关抽屉，按住回车没有再次打开。回顾卡片的可见座号和无障碍名称均与原话对应。本轮无阻塞，C-337 和新增的 C-353 作为非阻塞项跟踪。

### 基线与范围

- 阶段 8，独立上下文，未见实现对话，未参与实现。原件 `C:\Users\10713\AppData\Local\Temp\howl-r37-evidence-a427`，分支 `codex/rfc-037-replay-evidence`，待审 `5f5a6374087fe1b7104079a83fd95cdf2db747ab`。交接时 `git status --short --branch --untracked-files=all` 仅列分支，暂存区无差异。无待导入补丁、新文件或删除项。
- `RFCS.md` §2 为 `Implemented`，§3 和 RFC 抬头均列 013、014、023、031、034，全部 `Reviewed`。按 PRD 的 game + web app、FR-9、12、22、33、53、56、D19、D66、NFR-6 至 8，F25、F31 至 33、F58、F68、F71，CR-030 C3，RULES §5–7、`TEST-STRATEGY.md:1094` 起的八项验收和旧报告复核。按 C-8 在终局从事件构造快照，按 C-309 在选中节点截断查询，不改变完整时间线。未发现需要产品裁决的新分歧。FEATURES 表无 Status 列。
- 自 `28cf103` 起，逐项对照 RFC §5 的 FILES CHANGED 和各次 `git diff --name-only <commit>^ <commit>`。`fbbc3a5`、`6cec9a3`、`33366ab`、`5c1364f`、`5f5a637` 分别为 49、34、19、10、8 项，均 `missing [] extra []`，去重 63 项。本次返工的生产差异限于 `ReplayDrawer.tsx`，另核对穿插的 012 共享输入保护、测试入口和复盘衔接。自上述基线起，`src/engine`、`orchestrator.ts`、依赖及锁文件无差异。
- `git worktree add --detach` 建立同提交的独占副本 `C:\Users\10713\AppData\Local\Temp\howl-r37-review5-31de`，核对登记和 HEAD。按 `git -c core.quotePath=false ls-files -z` 顺序，逐个路径加空格和大写文件 SHA-256，以 LF 连接后取 SHA-256。两边 `countA: 727, countB: 727, diff: 0`，总摘要 `AE946F05C27FAAFAB1C305E94E1155E4DBE2CB8293D9562EB859146BD5AB7226`。

### C-343 · 关闭手势双向复核

独立 P10、P11 在副本以 `HOWL_FAKE_AI=1`、`HOWL_DIAGNOSTICS=0`、`node --import tsx --input-type=module -` 从标准输入执行。使用 `tests/e2e/replay-readability.ts` 的 `releasedSpeech('我准备参选。','动机。')` 跑脚本局，释放后检查事件为空并解析快照。Playwright 只读取副本构建产物和内存响应。原局读取 410，快照 200，流 204，主动新建返回 201 和 `new-round`，启动 202，新局读取另一次脚本局启动前的真实投影。没有实际发出付费请求。

- P10 每组使用新页面，进入完整复盘并滚回页首。1280×800 开身份，360×720 开视角，等 250 ms 后取背景“再来一局”中心，四舍五入分别为 (1213,37)、(211,112)。`elementFromPoint` 必须先命中 `.replay__drawer-backdrop`。单击和鼠标双击组 `hasTouch=false`，双击 delay 35 ms。触摸组 `hasTouch=true`，两次 `touchscreen.tap` 间隔 90 ms。350 ms 后检查抽屉消失、原位命中重开按钮、入口获焦、地址不变、无 POST。触屏组随后主动按 Enter 重开，等待新地址、旧菜单消失、新牌桌顶栏出现且无报错。核对建局和启动各一次。
- P11 三个抽屉各用键盘打开，Tab 到“关闭”，按下 Enter，等关闭并归还焦点。300 ms 后再次 `keyboard.down('Enter')` 触发自动重复，再松开。检查抽屉数 0、原入口聚焦、无 POST，松键后再按可以重新打开。另做正反向 Tab 循环、持续 Escape、连续 Space、点按关闭与推理跳转。

| 本轮实际浏览器 | 单击 | 双击 | 触屏连点 | 按住 Enter | 主动重开 |
|---|---|---|---|---|---|
| Chrome 158.0.8127.108 | 2/2 | 2/2 | 2/2 | 6/6 | 2/2 |
| Firefox 159.0 | 2/2 | 2/2 | 2/2 | 6/6 | 2/2 |
| WebKit 27.2 | 2/2 | 2/2 | 2/2 | 6/6 | 2/2 |

```text
webkit 360 touch 211 112 { closed: true, focused: true, same: true, redirect: false, posts: [] }
webkit 360 推理 { reopened: 0, focused: true, posts: [] }
stats: { single: 6, double: 6, touch: 6, hold: 18, deliberate: 6 }, failures: []
{ tabs: 18, shift: 18, esc: 18, space: 18, active: 12, jump: 6 }
```

独立脚本前两次在**主动重开对照**退出 1。第一次只等 `banner`，旧复盘也有这个元素，读取地址早于跳转。改为等新地址、旧菜单消失和牌桌顶栏。第二次把新牌桌初始化时的 `POST /api/games/new-round/voice` 也当成建局。仅在主动重开后单独区分该语音状态请求，关抽屉期间仍要求全部 POST 为 0。修正脚本后上述两组检查均退出 0，未改仓库用例。

**撤回与复原**。M01 只去掉 `src/client/components/ReplayDrawer.tsx:89` 的 `data-dialog-layer="replay"`。三引擎专项 6 项均失败，`tests/e2e/replay-gestures.ts:65` 找不到应获焦的按钮，`:101` 显示 `Expected: 0 / Received: 1`。对同份变异构建再跑 P10、P11，独立断言也退出 1。6 次单击正常，12 次双击或触摸均误发建局、启动并跳转，18 次按住回车均重新打开。恢复后 重新构建，P10、P11 36 组关闭检查及 6 组主动重开对照均退出 0，三引擎专项也重新通过。据 A11Y-5、034 AC-5、037 AC-8 关闭 C-343。

```text
chromium 1280 double 1213 37  closed: true, focused: false, same: false, redirect: true
[ 'POST', '/api/games', 'scripted' ], [ 'POST', '/api/games/new-round/play', undefined ]
webkit 360 推理 { reopened: 1, focused: false, posts: [] }
stats: { single: 6, double: 0, touch: 0, hold: 0, deliberate: 0 }
```

### 署名与事件复查

**C-344 已关闭，P8**。同一隔离方式用 `finishedGame` 生成屠边局，种子 20261117，真人 1 号跳过。脚本 AI 发言加座号，理由写“座号的对应理由。”。释放后回读真实快照，测完整、截至 #64 保留 #65、截至 #64 去掉 #65 及相应引用、截至 #64 去掉全部 evidence 四种样本。三引擎 360×720 共 `{ groups: 12 }`，退出 0。

- 完整样本选中 #96，配对 #82、#84，作者 4 号。两份片段选中 #64，回顾卡内 `strong` 和 `article` 名称均为 2 号，引用 #37、#38。切到 4 号后 `reads: [ '/replay/seat/4?seq=64' ], errors: []`，视角已释放的提示可见，署名不变。点时间线 #64 后显示 5 号“5号，我先过，听后面的。”，按 #65 是否存在显示本条理由或缺失说明。旧版没有冒名原话卡。
- M02 单独把卡片座号换成选中项，M03、M04 分别只改可见座号或无障碍名称，M05 单改选中后的可见座号。每次有无 #65 两条均失败，见 `tests/client/replay-integrity.test.tsx:192–196`。M07 另证主动选择后验证了 5 号的名称。恢复后 192 项定向通过，含这两条。

**C-337 维持非阻塞，P9**。`GameRegistry` + `InMemoryMetaStore` + `runGame` 分别跑屠边、屠城各 24 局，种子 1–24，真人 `(seed-1)%9+1`，跳过，最多 400 步。用 WeakMap 保存脚本返回动作及结构化理由，观察 `registry.submit` 接受行动前的拒绝事件。逐局核实 FINISHED、快照解析、原话和票型的动作来源、目标、权重、同轮放逐、结构化理由、各狼席投影日期。统计中首夜和后续夜聊含准备，按观察席累计。

```text
record missing [ 'slaughter-side', 2, 85 ] { why: '1|DAY_LAST_WORDS|SPEECH|我先走了，后面靠你们了。', retried: true } LAST_WORDS undefined
games: 48, speeches: 1085, aiVotes: 734, ballots: 141, retry: 32, missingAudit: 32, rejected: 32
exile: 123, pk: 18, hunter: 27, badge: 49, firstNight: 816, laterNight: 1053
errors: 0, first: []
```

退出 0。单独统计了 32 条紧随 `PHASE_MISMATCH` 的成功重试。它们有脚本理由却无对应 `AI_THOUGHT`，复盘正确留空。其余 1,053 条 AI 原话和 734 张 AI 票分别核对通过。`src/server/orchestrator.ts:1099–1155,1193–1201` 的成功重试没有经过正常审计，仍建议在编排层单独处理，不给 037 补造动机。

### 单点变异与测试缺口

逐项在副本备份待审文件字节，断言原片段唯一命中、注入字节完全一致，`git status --porcelain --untracked-files=all` 仅列目标。子进程结束后在 `finally` 复核注入字节，按备份还原，核对完整 SHA-256 与无差异状态。26 项都输出 `restored OK`。下表为原始和变异 SHA-256 前十位。除 M21 的仓库组件测试退出 0 外，定向测试均退出 1，25 项按行为退化而失败，无注入或环境失败。

U 和 C 分别为 `node node_modules/vitest/vitest.mjs run --project unit` 和 `node node_modules/vitest/vitest.mjs run --project client`，后接 `tests/` 下的路径和 `-t` 过滤词。I、R、L 分别指 C 的 `client/replay-integrity.test.tsx`、`client/replay-evidence.test.tsx`、`client/replay-release.test.tsx`。E 用 `node scripts/test-e2e.mjs tests/e2e/browsers.spec.ts --grep`，M08 另加 `--project=webkit`。M21 范围另列。文件位置从 `src/` 起。

| 编号 | 位置与单点改动 | 原始 / 变异 | 过滤及关键失败 |
|---|---|---|---|
| M01 | client/components/ReplayDrawer.tsx:89 撤下弹层标识 | 1bb618dce2 / f6e7d9fd56 | E 复盘抽屉，三引擎各 2 项均红，见 P10、P11 |
| M02 | client/components/ReplayFocus.tsx:160 仅卡片借当前发言座号 | 78df8c058c / 14a7ffb197 | I 快照停在，:192 两组缺 `/^2 号在/` |
| M03 | client/components/ThoughtCompareCard.tsx:52 可见座号固定为 5 | cf09bf0866 / ed08618079 | I 快照停在，:193 两组 `strong` 缺 2号 |
| M04 | 同文件:41 无障碍名称固定为 5 | cf09bf0866 / 2d4473f40f | I 快照停在，:192 两组缺 2 号 article |
| M05 | 同文件:52 可见座号固定为 2 | cf09bf0866 / 097c847e29 | I 快照停在，:196 两组点选后缺 5号 |
| M06 | client/replay-evidence.ts:247 从后查找首份配对 | d3aee21718 / eb1a7df06a | I 快照停在，:187 有 #65 时误选 5 号 |
| M07 | 同文件:246 主动点选仍用首屏示例 | d3aee21718 / e772ae007d | I 快照停在，:195 两组缺 5 号 article |
| M08 | client/pages/ReplayPage.tsx:62 删除入口聚焦 | 159925c1b3 / 3ff1e88dd8 | E 谢幕，WebKit replay-readability.ts:165 `Expected: focused / Received: inactive` |
| M09 | server/replay/calendar.ts:36 天亮后仍标作夜间开枪 | 1dc9ab238a / 9bae879140 | U server/replay-chronology.test.ts 天亮，:72 日夜序列不等 |
| M10 | client/app-helpers.ts:115 去掉首夜校准 | 2fb5897798 / 43f390cd87 | U server/replay-live.test.ts 首夜只有本人，:46 狼聊 #2 不再显示第 1 夜 |
| M11 | shared/replay-schema.ts:64 丢弃全部可选证据 | 28efdd6759 / a63ba04de3 | U server/replay-contract.test.ts 真实终局，:51 四种证据变 `Set{}` |
| M12 | client/use-game-session.ts:50 保留过期局中画面 | e4eccd6206 / ce182c8eed | L 错过终局，:156 找不到“进入完整复盘” |
| M13 | client/components/ReplayFocus.tsx:160 固定作者为 2 | 78df8c058c / 587d24ad8d | C client/replay-ownership.test.tsx 观察者不能，:59 缺 5 号 article |
| M14 | server/replay/evidence.ts:87 拒绝事件清空票箱 | 71409b027d / eca3603739 | U server/replay-thoughts.test.ts 重复投票，:185 重复组丢 `thoughtSeq: 111` |
| M15 | server/replay/decisions.ts:112 不核对动机目标 | 99a867a7be / e3321a9a77 | U server/replay-evidence.test.ts 重投不能借用，:268 多出 `thoughtSeq: 9` |
| M16 | client/replay-evidence.ts:124 跳过同次发言核对 | d3aee21718 / ef0d4db221 | I 次日同席发言，:77 `expected true to be false` |
| M17 | 同文件:161 不核对审计前一条降级 | d3aee21718 / 9e005d52b7 | I 投票引用单独核对，:99 应为空却返回 #8 |
| M18 | 同文件:179 默认优先终局 | d3aee21718 / 86503f1a85 | R 首屏选首次放逐，:114 首次放逐变“好人胜利” |
| M19 | 同文件:213 重投回查普通发言 | d3aee21718 / 5d7a66405b | R 同日重投有发言，:226 缺回看原话按钮 |
| M20 | server/replay/evidence.ts:29 不核对折算目标 | 71409b027d / c4de955e7c | U server/replay-evidence.test.ts 投票目标冲突，:285 多出警长和四张票的权重 |
| M21 | client/replay-evidence.ts:50 仅检查半票是否缺失 | d3aee21718 / c6dd71d9dd | C 7 文件 54 项全绿，独立 P12 则错误折算为 1 票 |
| M22 | client/pages/ReplayPage.tsx:92 接受错序号视角 | 159925c1b3 / bd1fd95d74 | I 视角答复人对了，:154 意外出现席位视角 |
| M23 | client/use-replay-postmortem.ts:48 收起拷问时列表归零 | 1dd0e197b3 / 4aa87efde5 | L 通过菜单和快捷入口，:93 `expected +0 to be 111` |
| M24 | client/use-replay-navigation.ts:134 跳转不聚焦详情 | a5faeca0aa / a1cd9637db | R 独立推理保留，:390 焦点仍在 button |
| M25 | client/replay-evidence.ts:222 跨天回查 | d3aee21718 / cab767cb9f | R 缺失中间事件，:175 昨天的归票被写成今天投票前的发言 |
| M26 | 同文件:136 跳过投票目标匹配 | d3aee21718 / 574cdd0eb5 | I 投票引用单独核对，:98 错目标仍能读到 #8 |

**C-353 · 非阻塞 · 客户端没有锁住警徽与已填票重的冲突**。`tests/client/replay-evidence.test.tsx:230–243` 在 4 号是警长的样本里漏掉该票权重，能检查缺项。`tests/server/replay-evidence.test.ts:275–287` 也已检查服务端原始唱票的冲突。M21 只放宽客户端，`node node_modules/vitest/vitest.mjs run --project client tests/client/replay tests/client/curtain-call.test.tsx --maxWorkers=2` 得 `Test Files 7 passed (7) / Tests 54 passed (54)`。

P12 使用已释放局的可解析快照，用 2、9 投 3，警长 4 投 9，5 弃权的样本调用 `tallyOf`。正常原票折算分别为 2 票和 1.5 票。单独把 4 号票重从 3 个半票降成 2 个，保留 `sheriffSeat=4`。基线及恢复后均退出 0，`wrongBadge: null, duplicate: null, missing: null`。在 M21 中得到 `wrongBadge: [..., { target: 9, weightText: '1', weightValue: 1, rawVotes: 1 }]`，独立断言退出 1。当前行为正确，建议在该组件用例增加“权重齐全但和警徽矛盾”一组，同时核对原票、无法核验提示、详情和时间线均无折算结果。

### 门禁与复跑

副本 Windows，Node 22.24.0，pnpm 10.33.0，Python 3.12.16，FFmpeg / ffprobe 9.0.2。仅给验证进程设置 `HOWL_PYTHON` 和共享工具路径，`HOWL_FAKE_AI=1`、`VITEST_MAX_WORKERS=1`、`E2E_PORT=49230`、`PERF_PORT=49231`，Vitest 首段沿用项目 `--maxWorkers=2`。未改超时、覆盖率阈值或重试配置。省去依赖清单、实验性代理和颜色提示。以下均为本轮实跑，未列过滤的命令按项目默认完整范围执行。

| 命令 | 基线退出码及输出 | 变异恢复后退出码及输出 |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0，`Lockfile is up to date, resolution step is skipped`，`resolved 281, reused 281, downloaded 0, added 281, done` | 沿用同一安装 |
| `pnpm typecheck` | 0，`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` | 0，无诊断 |
| `pnpm lint` | 0，`eslint .` 无诊断 | 0，无诊断 |
| `pnpm format:check` | 0，`All matched files use Prettier code style!` | 0，同左 |
| `pnpm test` | 0，`166 passed (166) / 1613 passed (1613)`，177.10s。meta `9 passed (9) / 70 passed (70)`，228.93s | 0，`166 passed (166) / 1613 passed (1613)`，177.34s。meta `9 passed (9) / 70 passed (70)`，229.27s |
| `node -e "console.log(JSON.stringify(require('./coverage/coverage-summary.json').total))"` | 0，lines 1129/1165 (96.9%)，branches 890/996 (89.35%) | 0，同左 |
| `pnpm build` | 0，客户端 `built in 369ms`，服务端 `built in 95ms` | 0，`built in 198ms` 和 `built in 93ms` |
| `pnpm test:perf` | 0，`3 passed (4.6s)` | 0，`3 passed (3.9s)` |
| `pnpm test:e2e tests/e2e/browsers.spec.ts --grep '谢幕\|复盘抽屉'` | 0，`9 passed (44.1s)` | 0，`9 passed (42.4s)` |
| `pnpm test:e2e` | 基线仅跑上行专项 | 0，`Running 55 tests using 1 worker`，`55 passed (5.4m)` |
| `node scripts/verify-skills.mjs` | 0，`OK：21 个固化技能与 lock 一致，Codex / Antigravity 桥接检查通过` | 0，同左 |
| `node scripts/trace-check.mjs .` | 0，`0 failure(s), 15 warning(s)` | 0，同左，14 项跨 RFC 分配及 F45 延后，无新增警告 |
| `git diff --check` | 启动时工作区无差异 | 0，无输出 |

```text
pnpm exec vitest run --project unit --project client --maxWorkers=2 tests/server/replay tests/client/replay tests/client/event-panel.test.tsx tests/shared/schemas.test.ts tests/client/curtain-call.test.tsx tests/client/postmortem-voice.test.tsx tests/client/spectator.test.tsx
Test Files 18 passed (18)   Tests 192 passed (192)
基线 39.26s，恢复后 36.51s，均退出 0
```

Chrome 39 项，Firefox 和 WebKit 各 8 项。Chrome 的 `game.spec.ts:65` 12.3s，`postmortem.spec.ts:13` 13.3s，`replay.spec.ts:13,201` 16.7s 和 3.4s，`voice.spec.ts:207` 自曝 9.3s。`browsers.spec.ts:77,84,85` 在 Chrome 各 2.8 / 3.8 / 2.2s，Firefox 各 3.7 / 4.8 / 3.0s，WebKit 各 4.7 / 5.7 / 3.4s。全量无跳过或重试。

### 八项验收和测试计划

测试路径从 `tests/` 起，列出行为退化时应失败的关键断言。P 为独立诊断，M 为上表反向探针。

| AC | 结论 | 回归依据 |
|---|---|---|
| 1 历史日期 | PASS | `server/replay-chronology.test.ts:23–85` 比对开局、空夜、后续昼夜和天亮前后开枪与连带事件。`server/replay-live.test.ts:13–76` 对照真实 2 号狼席的 #2 和后续夜聊，公开数组无开局私密事件。`client/event-panel.test.tsx:17–55,128–193` 保留首日竞选和明确日次，残片未知。P9、M09、M10。 |
| 2 兼容与来源 | PASS | `shared/schemas.test.ts:156–196`、`server/replay-contract.test.ts:5–77` 对照四类证据及来源，旧版解析、局中无 evidence、进行中与异会话 404、释放后 410 和快照不变。`client/replay-release.test.tsx:22–61,119–189`、`client/spectator.test.tsx:284` 起检查丢终局、同局、迟到、停轮询、模式优先与缺模式不重开。P8、M11、M12、M16、M26。 |
| 3 署名 | PASS | `client/replay-ownership.test.tsx:41–61` 切换 4、2 号后核实 5 号原话，公告、跳过、死亡、唱票和结束均无冒名气泡。`client/replay-integrity.test.tsx:167–202` 分别验可见座号和无障碍名称。P8、M02–05、M13。 |
| 4 动机 | PASS | `server/replay-thoughts.test.ts:72–218`、`server/replay-evidence.test.ts:57–180,211–273` 核对同席多次、竞选、遗言、末票连带、重投和拒绝，排除降级、真人、错目标和缺字段。`client/replay-integrity.test.tsx:41–132,157–202` 检查无效引用不出现理由及跳转。`e2e/replay-readability.ts:105–189` 检查入口初始两段首行及展开后末行。P8、P9、M14–17、M26。C-337 属于上游缺审计。 |
| 5 关键时刻 | PASS | `client/replay-evidence.test.tsx:112–272,352–366`、`client/replay-integrity.test.tsx:167–236` 对照放逐优先、平票、PK 跳过、自曝、终局和旧版，独立回顾不改选择。`e2e/replay.spec.ts:82–159` 逐级核对唱票和原话的序号、正文、返回和列表位置。P8、M06、M07、M18、M19、M25。 |
| 6 票型 | PASS | `client/replay-evidence.test.tsx:112–136,230–243` 断言 3 号共 2 票、9 号 1.5 票、弃权不计分，缺项不折算。`server/replay-evidence.test.ts:155–172,237–315` 与 `server/replay-live.test.ts:78–114` 检查移交、撕徽、重复、目标或票权矛盾，平票和放逐分离。P9、P12、M20、M21。见 C-353。 |
| 7 视角与拷问 | PASS | `server/replay.test.ts:180,289,329` 对照截断投影。`client/replay-evidence.test.tsx:302–350,369–390`、`client/replay-integrity.test.tsx:133–155` 比对乱序成功与失败、完整时间线。`client/replay-release.test.tsx:64–117`、`client/postmortem-voice.test.tsx:300–323`、`e2e/postmortem.spec.ts:38–97` 验入口、单实例、无资格、定位、返回焦点、筛选、问答及声音次数。M22–24。 |
| 8 终局路径 | PASS | `e2e/game.spec.ts:65–112`、`e2e/replay.spec.ts:13,201`、`e2e/browsers.spec.ts:77–85`、`e2e/replay-readability.ts:105–189` 与 `e2e/replay-gestures.ts:39–109` 检查双端翻牌、身份、时间线、无横滚、长文首末行、离线、主动重开与输入保护。`e2e/postmortem.spec.ts` 验前后台切换请求次数。P10、P11、M01、M08。 |

### 五维判断

| 维度 | 结论 | 依据和建议 |
|---|---|---|
| RFC 一致性 | PASS | 八项验收见上表。旧记录、已释放局、切视角、原话及返回路径均沿用既有契约。没有新增未记录的规格偏离。 |
| RULES | PASS | `src/client/App.tsx:109`、`src/client/use-dialog-input.ts:23–62` 与 `ReplayDrawer.tsx:87–93` 共用输入保护，满足 A11Y-5。未改引擎或新增未决规则分支。平票、重投、警徽和遗言仍依据原事件及 RUL-2、9、16、18、19。 |
| 数据可见性 | PASS | `src/server/routes/games.ts:176–216,242–275` 沿用会话范围、终局和投影检查。`src/server/replay/snapshot.ts:61–115` 从结构化 reason 构造推理。实测局中没有新证据，未见新增身份、私有消息、死因、模型或云语音数据输出。保留 SEC-5、6、AI-5 与 RUL-21、24 的边界。 |
| 性能 | PASS | 产物扫描、首屏分包和 5 次冷启动中位数不超过 2 秒的断言通过。释放后停止轮询。`src/client/components/ReplayInspector.tsx:89–99` 逐条查找时间线的成本随记录增加，可在长局量测后决定是否建索引。 |
| 可维护性 | NEEDS WORK | 59 个涉及的代码、样式和测试文件最长 397 行。C-344 已补足，C-353 建议增加一条独立于服务端的反例。 |

**总体风险 Low**。全部必跑门禁均通过，无阻塞项。C-343 原路径、撤回和恢复均有实测，C-344 验证了两种署名和主动选择。当前版本对矛盾权重的降级正确，建议按 C-353 固定这项检查。既有 C-337 保持单独跟踪。

**未验证**。M-3 真人读屏听感、M-6 实体手机与软键盘、实际 Safari 与 Edge、最近两版完整浏览器矩阵、付费模型、生产云语音和真人听感均未验证。WebKit 只作引擎验证。页面前后台通过浏览器事件模拟，未模拟操作系统冻结。

**不适用**。纯浏览器单人回合制游戏不涉及商店认证、实时帧预算、手柄、账号登录、公开 SEO、中途存档和多端同步。M-7 属于 036 的场景构图。037 不含批量对局指标，未改批跑入口和引擎，未另行执行 `pnpm selfplay`，P9 直接跑了 48 局脚本对局。

### 工作区交还

撤下前两次核对双方 727 个文件，均与交接时 SHA-256 清单一致。暂存、未暂存、未跟踪改动均为空，本轮进程已结束。按 `git status --porcelain --untracked-files=all --ignored -z` 逐项核对 52,276 个忽略路径，依赖及缓存 52,099、构建产物 98、测试对局日志 77、覆盖率与 Playwright 结果各 1。路径记录以 NUL 连接，SHA-256 为 `7fa83b65008b63e5f33eb0abaf72c741d2c093cc9b9f559d42da6cf4cba66f8b`。

首次仅按目录名核对依赖时，6 个被 pnpm 截短并加摘要的包名未识别，清单检查退出 1。改为逐项读取实际安装包的名称与版本并对照锁文件，两次都得到 `matched: 281, outsideLock: [], extraPaths: [], invalid: 0, links: 675, external: 0, lockEqual: true`，退出 0。未触碰共享工具目录。

`git worktree remove` 退出 0，Git 登记消失。Windows 留下唯一的 node_modules 子目录。复核副本根和子目录均为真实目录，不跟随联接遍历，连续检查 `directories=354 junctions=675 files=0`。全部联接均指向副本内的依赖树。整体移入系统回收站后，核实唯一对应条目的原始位置为 `C:\Users\10713\AppData\Local\Temp\howl-r37-review5-31de`，原路径和登记均已消失。再核实原件与交接时一致，仅追加本轮报告并更新 `RFCS.md`。未提交、推送、合并或删除任务分支。

## Round 6 -- 2026-12-27

**Changes requested · High**。两处阻塞。C-503 会让矛盾旧档中的错误台词和真实动机出现在同一张卡片上。C-504 在两端都隐藏了无效跳转，却未说明重投前没有可核实的原话。

CR-032，待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。013、031、034 Reviewed，014、023 起初 Implemented，本轮分别因 C-503、C-500 退回。直接前置均须恢复。按实施记录和实际差异核对 replay-evidence、ReplayFocus、Timeline、复盘组件、票型和浏览器导航。

本人 D 级同版独立验证。见 010 [共用实跑](REVIEW-RFC-010.md#第二十五轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十五轮反向验证)、[副本收尾](REVIEW-RFC-010.md#第二十五轮收尾)。**本版引用（仅 C 级）无**。下表均据本版断言和另列的探针。

### 037 阻塞与修复建议

- **C-503**。服务端见 [014 R8](REVIEW-RFC-014.md#round-8----2026-12-27)。P 将 R25M.fragment 加到 tests/client/replay-source.test.tsx 经 schema 解析并渲染。#6 为“5 号发言：我先过。”，#7 为其结构化理由，#9 为票型。只换 evidence.seat 为 4，时间线仍为 5 号，票型却出现“回看投票前原话 · 4号”，手选 #6 也称 4 号原话。只换 evidence.text 为“错误原话”，首屏独立回顾和手选均把“错误原话”与“五号原动机”配对，票型仍有跳转。原样与本人原话自带“【系统代发】”的对照都正常。2 败 2 过。
- src/client/replay-evidence.ts:26–47/185–190/241–291 只用来源、字段有效性、引用与重复序号等检查，未排除行文和证据的直接矛盾。Timeline.tsx:43/90/98 显示原行，ReplayFocus.tsx:93–118/155–210 另用证据，导致两个入口署名不同。按 FR-12、D68、F71 与 §2/2.1，建议和服务端共用矛盾检查，首屏、手选、投前和动机只认同一份可信证据。原行保留并明确存疑，禁止从文字猜作者。
- **C-504**。在 tests/e2e/replay-source.ts:241 现有平票重投断言后，R25A 读取详情全文并断言提示没有合适发言。Chrome 1280、360 均从 #21 放逐点“查看本轮票型”到 #19。PK 仅 #15 过麦和 #16 代发，回查键正确消失。两端只见逐票事实及“本轮没有可核实的投票动机。”，没有说明缺失投前原话。原用例 :231/242 只验无入口，:254–258 的首投 #13 正常回到 #6。src/client/components/ReplayFocus.tsx:67/180–214 将没有 previous 的分支渲染为空。动机记录与公开原话是两种证据。按 FEATURES F71、RFCS §8.201 C-434，§2.2 与 AC-9 的无跳转需同时明确缺失。建议在对应票型及其放逐回查处提示“本轮投票前没有可核实的原话”，保留无入口和首投的有效跳转。无需扩大找话范围。

### 037 非阻塞跟踪

- C-337。本轮 R25F 使用屠边、屠城各 24 局，种子 1–24，真人席位轮转并跳过，最多 400 步。给脚本决定加座号、阶段、动作和正文或目标组成的结构化签名。48 局各唯一终局，1085 条 AI 发言、141 轮票型、734 张 AI 票。recordedThought 与 postmortemFacts 各核对 1819 个签名，错配 0。还检查整轮票权可核实、首投与 PK 回查序号。没有复现旧轮 32 条缺审计。此样本未截取 registry.submit 内部阶段拒绝，不能证明旧重试分支均触发，不签署独立编排修复。
- C-353。原版 R25W 在 4 号为警长时拒绝已填普通权重，B6 会失败，现有 73 项在相同变异下仍绿。建议把 R25W 的有效、漏填和已填冲突三例放入 tests/client/replay-evidence.test.tsx:230–243。R5 已关闭的 C-343、344 继续由手势、回顾署名和焦点回归保护。

### 本轮逐项验收

| AC | 断言与结果 |
|---|---|
| 1 | 通过。replay-chronology:23–85、replay-live:13–76、event-panel 对照开局、前后夜、竞选、夜间准备和天亮前后枪权与连带事件，私密事件不进公开列表。 |
| 2 | **失败 C-503**。schemas:156–196、replay-contract:5–77、replay-release:22–61/119–189 检查类型、兼容、隔局 404、释放 410 与模式。R25B/M 的矛盾发言仍可作原话。 |
| 3 | **失败 C-503**。replay-ownership:41–61、replay-integrity:167–202 保证切席不冒名。R25M 显示同一 #6 出现两个席位。 |
| 4 | **失败 C-503**。replay-thoughts:72–218、server/replay-evidence:57–180/211–273、replay-integrity:41–132、R25F 与 M28/29 守住同次、同人、同动作、默认票。R25M 的错误原句仍取得真实理由。 |
| 5 | 正常记录通过，矛盾档受 C-503 影响。client/replay-evidence:112–272/352–366、replay.spec:82–159 核实放逐优先、平票、终局、返回和滚动位置。M30 验同轮回查。 |
| 6 | 通过。client/replay-evidence:112–136/230–243、server/replay-evidence:155–172/237–315、R25W 验 3 号 2 票、9 号 1.5 票、弃权、移交、撕徽、证据不足不折算。另见 C-353。 |
| 7 | 通过。server/replay:180/289/329、client/replay-evidence:302–350/369–390、replay-release:64–117、postmortem-voice:300–323、postmortem.spec 核对切节点、乱序、唯一入口、筛选与回焦。M16。 |
| 8 | 通过。game.spec、replay.spec:17/205、replay-readability:105–189、replay-gestures:39–109、postmortem.spec 核对双端翻牌、对照、无横滚、长文可读、关闭回焦和主动重开。 |
| 9 | **失败 C-503、504**。replay-source:164/206/250/345、replay.spec:270 与 M28–30 能拦无来源、系统补票及误跳代发。R25M 与 R25A 分别暴露冲突旧档误认和重投缺少说明。 |

### 本轮五维核查

| 维度 | 判定及依据 |
|---|---|
| RFC | FAIL。§2/2.1 和 F71 仍有上述缺口。建议用两组对照作永久回归。 |
| RULES | FAIL。UI-8 的署名及缺失说明不完整。AI-5 未发现取隐藏推理，但错误台词仍误挂理由。 |
| 安全 | PASS。replay-visibility:47–71、games.ts:211 守住跨会话和时点权限。这里的归属失真未显示越权读取。 |
| 性能 | PASS。首屏、两端导航和 48 局合成对照可完成。未作异常超大存档压测。 |
| 可维护性 | NEEDS WORK。replay-evidence.ts:26–47 与服务端 original 的条件分离。建议共享一致性样本，补 C-353。 |

**交接**。整改 C-503、504，核实直接前置后复审。实际旧局、真实模型及其他浏览器未测。

## Round 7 -- 2026-12-27

**Changes requested · High**。C-503、504 双向核验通过。C-506 使天亮后猎人行动和该次降级分属白天与夜晚，违反 AC-1。013、031、034 Reviewed，014、023 起始 Implemented，本轮均退回。gate.log 分别撤回两条直接前置，均确实阻断 037。

本轮同一评审者在 `122c08de5182c54dce829838898e08a759c432a6` 亲自执行 D 级全量与增量复核。见 [014 第九轮共用实跑](REVIEW-RFC-014.md#第九轮共用实跑)、[反向验证](REVIEW-RFC-014.md#第九轮反向验证)、[转场核验](REVIEW-RFC-014.md#第九轮转场核验)、[副本收尾](REVIEW-RFC-014.md#第九轮副本收尾)。**本版引用（仅 C 级）无**。 依据实施记录及实际差异核对 ReplayFocus、client/replay-evidence、shared/replay、相关测试与上游快照。未改警徽、投票规则或原始票权。

### 复现与结论

- **C-503 关闭**。R25M 用 #6 的 5 号发言、#7 原理由和 #9 唱票，经 schema 后渲染。单改席位或正文都在原记录处标疑，无错误回顾、投前跳转或个人动机。原样与本人引述“【系统代发】”仍可回查原句和动机。B3 退回旧判定后 2 败 2 过，恢复 4 过。replay-contradiction:96–132 还核对详情、对照栏、抽屉和跳转，M03/05/08 均命中。上游 GET 由 R26B、M01 直接断言。
- **C-504 关闭**。R25A 与 R26A 在 Chrome 1280×800、360×720 从 #21 放逐到 #19 重投，PK 只有 #15 过麦和 #16 代发。两处均明示“本轮投票前没有可核实的原话。”且无跳转，#13 首投仍能回 #6。撤回 ReplayFocus.tsx:180–182 的提示后，B4 在首视口触发永久断言，R26A-undo 在两个视口均只剩投票动机缺失说明。恢复后原 AC-9 和软断言两端通过。
- **C-506 阻塞**。种子 1、真人 1 号跳过，脚本 AI 仅在 NIGHT_HUNTER_SHOOT 超时。首夜遗言后 #59 猎人没有开枪，#60 进入警长定序，#61 系统补位。R26H 在 React 渲染 Timeline.tsx:66–69 和调用 entryLabel，未释放和释放后的现代记录均显示“第 1 天 · 猎人开枪”与“第 1 夜 · 猎人开枪”。旧输出对照均为第 1 天。前者在四种赛后请求也丢失补位限定。见 [014 第九轮转场核验](REVIEW-RFC-014.md#第九轮转场核验)。应在 server/replay/fallback.ts:224–242 按可信原动作统一昼夜，验天亮前、天亮后立即定序和直接入夜三种对照。不可把所有夜间开枪都改为白天。
- C-337 继续非阻塞。R25F 在屠边、屠城各 24 局，种子 1–24、玩家轮转并跳过，逐条检查脚本决定签名。48 局各一次终局，1085 条 AI 发言、141 轮票型、734 张 AI 票，界面和赛后材料各核对 1819 个引用，无错配。未证明旧版内部拒绝重试路径均触发。C-353 仍为非阻塞测试缺口。放宽已填半票校验后 74 项仍绿，R25W 能拦住警长被按普通一票折算的错误，建议纳入永久断言。

### 第七轮逐项验收

| AC | 测试与判定 |
|---|---|
| 1 | **失败 C-506**。replay-chronology:23–85、replay-live:13–76、event-panel 验开局、前后夜、竞选、天亮前后枪权、私密记录不公开。R26H 新增天亮后接定序的连带降级日夜不一致 |
| 2 | 所测通过。schemas:156–196、replay-contract:5–77、replay-release:22–61/119–189 验四种证据、旧格式、错引、410、同局模式和隔局拒绝，R26B 矛盾行保留且不可引用。旧默认动作说明另见 014 AC-7 |
| 3 | 通过。replay-ownership:41–61、replay-integrity:168–202、R25M 和 M03 检查切席 4→2 不改变署名，冲突台词不进入气泡 |
| 4 | 通过。replay-thoughts:72–218、server/replay-evidence:57–180/211–273、replay-integrity:42–132、R25F/M 与 M05/09 验同人同次同目标、默认票、真实无理由和错配 |
| 5 | 通过。client/replay-evidence:113–229/352–366、replay.spec:82–159、M08 验放逐优先、平票、终局回落、投前原句、返回与位置 |
| 6 | 所测通过。两端 replay-evidence、R25W、M13/14 验 3 号 2 票、9 号 1.5 票、弃权、移交、撕徽、缺失或冲突时不折算。见 C-353 |
| 7 | 通过。server/replay:226/335、client/replay-evidence:302–350/369–390、replay-release:64–117、postmortem-voice:300–323、postmortem.spec 验截断、乱序、筛选、唯一面板、回焦与发声 |
| 8 | 通过。game.spec、replay.spec:17/205、replay-readability:105–189、replay-gestures:39–109、postmortem.spec 覆盖两端翻牌、键盘、长文可读、无横滚、关闭和重开 |
| 9 | **C-503、504 关闭**。replay-source:164/206/250/345、replay-contradiction、replay.spec:270、R25M/A、R26A、B3/4、M03/08/09 核实首屏、手选、投前入口、真实同文、无理由与缺失说明。默认票未补个人动机，赛后丢限定在 023 AC-10 单列 |

### 第七轮五维核查

| 维度 | 判定、发现及建议 |
|---|---|
| RFC | FAIL。AC-1 仍有连带日期错误。建议锁定 R26H 的原序号及日夜标签 |
| RULES | FAIL。UI-8 按实际发生时刻显示未完全满足。AI-5 的结构化动机与原文核实正常。共享代码规则见 C-507 |
| 安全 | PASS。replay-visibility:47–71、M10 核对会话权限和截止，未见新增泄露 |
| 性能 | PASS。首屏预算和 48 局回查通过。未做异常规模压测 |
| 可维护性 | NEEDS WORK。建议加入 C-353 样本和自动转场后降级的配对样本 |

**交接**。修正 C-506 并复核 014、023 直接前置后再签署。未实测真人旧档、线上模型或其他浏览器，特殊猎人案例用本版 React 组件静态渲染核对，未另行走 Chrome。

## Round 8 -- 2026-12-27

**Changes requested · High**。C-506 关闭。C-505 的相邻旧档仍将首夜女巫的补位列到白天上警，阻塞 AC-1。013、031、034 Reviewed，014、023 起始 Implemented，本轮均退回。gate.log 确认这两项前置任一撤回都会阻断 037。

本轮同一评审者在 `dc7bd5a17a97858d1d874f9404e3cbf5f983c606` 亲跑 D 级全量，**本版引用（仅 C 级）无**。见 [014 第十轮共用实跑](REVIEW-RFC-014.md#第十轮共用实跑)、[转场取证](REVIEW-RFC-014.md#第十轮转场取证)、[双向验证与收尾](REVIEW-RFC-014.md#第十轮双向验证与收尾)。对照实施记录，增量在上游 normalize.ts，无界面、警徽或投票规则修改。

### 第八轮日期和入口复核

- R26H 种子 1，真人 1 号跳过，9 号首夜死亡，遗言后 #59 猎人不开枪、#60 进入定序、#61 操作降级。用 React 渲染 Timeline 并比较 entryLabel，三种读取同为“第 1 天 · 猎人开枪”。hunter-old 去掉 normalize.ts:189 的日期校正，新格式释放前后 #61 变成第 1 夜，旧格式仍正常，恢复三种均通过。replay-legacy-turn:118 也在同处撤回时失败。R27 另核对未开枪后无警长转发言、死警长转移交、自曝后直接入夜和第二夜天亮前开枪，日期与赛后说明均匹配。
- **C-505 同根阻塞**。R27D 仅首夜女巫超时，种子 1 在 #16 用药至 #20 降级之间进入夜间结算和上警。旧档按写入阶段展示“第 1 天 · 上警”，新档为“第 1 夜 · 用药”。首日定序超时也把 #64 列成轮流发言。R27V 另用 #19 和 #40 经授权 GET 实际渲染两种旧档，主文、详情都提及无法核实原发言。依据 §2、UI-8 和 AC-1，应校验连续的原动作和转场，缺依据时明示未知，不能把夜间操作改列为次日竞选。两种特例用组件静态渲染，未再经 Chrome 逐一注入。
- C-353 仍为非阻塞测试缺口。M14 放宽半票与当时警徽的核对后 74 项仍绿，M13 同样变异使临时 R25W:387 返回错误合计，恢复通过。C-337 保留上轮 48 局签名探索的历史依据，未证明每一种内部重试均触发。

### 037 第八轮逐项验收

| AC | 本版实跑与判断 |
|---|---|
| 1 | **失败 C-505**。replay-chronology:23–85、replay-live:13–76、event-panel 核对开局、前后夜、竞选、枪权与公开可见性，R26H 与 R27 通过枪权对照，R27D/V 旧女巫仍回到白天 |
| 2 | 通过。schemas:156–196、replay-contract:5–77、replay-release:22–61/119–189、R24B+J 验四类可选证据、旧档、错引、410、跨局权限与重开模式。旧公告另计 AC-1 |
| 3 | 通过。replay-ownership:41–61、replay-integrity:168–202、M05 验 4→2 切席、真实 5 号署名和矛盾行不进气泡 |
| 4 | 通过。replay-thoughts:72–218、server/replay-evidence:57–180/211–273、replay-integrity:42–132 核对同人同次、目标、重投、缺失及默认票无动机 |
| 5 | 通过。client/replay-evidence:113–229/352–366、replay.spec:82–159、M08 验放逐、平票、终局兜底、投前原话与返回原位置 |
| 6 | 通过。两端 replay-evidence、R25W、M13/14 验 3 号共 2 票、9 号 1.5 票、弃权、移交、撕徽和缺失或冲突不折算。保留 C-353 |
| 7 | 通过。server/replay:226/335、client/replay-evidence:302–350/369–390、replay-release:64–117、postmortem-voice:300–323、postmortem.spec 验截断、乱序、唯一面板、回焦和语音次数 |
| 8 | 通过。game.spec、replay.spec:17/205、replay-readability:105–189、replay-gestures:39–109、V 验双端谢幕、长文、键盘、无横滚、抽屉焦点与重开 |
| 9 | 通过。replay-source:164/206/250/345、replay-contradiction、replay.spec:270、M05/08 验同文、过麦、手选、重投无原话提示和默认票无动机 |

### 037 第八轮五维核查

| 维度 | 判定与建议 |
|---|---|
| RFC | FAIL。AC-1 旧档仍存在跨昼夜的操作标注，按 R27D 补日期与阶段对照 |
| RULES | FAIL。UI-8 未完全满足。共享运行时判断 C-507 保持非阻塞 |
| 安全 | PASS。M10 与 R27V 的截止、跨会话拒绝均符合权限 |
| 性能 | PASS。首屏达标，未增加服务或模型调用 |
| 可维护性 | NEEDS WORK。保留 C-353 的永久测试建议，另应分别断言界面日期和赛后输入 |

**交接**。先处理 014 C-505 并恢复 023，再复核 AC-1 和直接前置。未实测真实玩家体验、历史存档发生率、云端声音或其他浏览器。

## Round 9 -- 2026-12-27

**Changes requested · High**。C-505 仍阻塞 AC-1。旧局中，上一席行动的理由存入 thoughts 后，女巫的补位在时间线上会从夜间移到上警或定序。013、031、034 已 Reviewed，014、023 从 Implemented 起评，本轮均退回。gate.log 分别撤回任一直接前置，037 定位由成功变为拒绝，逐项恢复后通过。

同一评审者在 `a37a463df20d1156efc6214054f07c6c7c15ba09` 亲跑 D 级全量，**本版引用（仅 C 级）无**。见 [014 第十一轮共用实跑](REVIEW-RFC-014.md#第十一轮共用实跑)、[旧档取证](REVIEW-RFC-014.md#第十一轮旧档取证)、[双向验证与收尾](REVIEW-RFC-014.md#第十一轮双向验证与收尾)。产品增量仅有上游 normalize.ts 的终局读取。客户端和投票规则未改。

### 第九轮日期与证据

- R27D 十种子各一次用药和一次定序，20 条均回到原阶段。R27V 旧档 #19、#40 的授权读取、主文和展开说明都通过。order-27、witch-27、signup-27 独立撤回时，相应 R27、R27D、R27V 各三败。恢复后 17 项均过。R26H 与 hunter-old 另验天亮后 #59 不开枪、#61 补位，C-506 维持关闭。
- **C-505 仍阻塞**。R28 种子 1，7 号查验后附一条理由，5 号女巫超时。#16 用药和 #18 结算之间的 #17 在 thoughts 有记录。normalize.ts:58 仍按时间线缺号退出，#21 在旧档按写入时的“第 1 天 · 上警”展示，正确为“第 1 夜 · 用药”。R32 用实际合成 GET 的同份 JSON 验证 Chrome 展开结果，见共用取证。R29 另含第二、第三夜的前一席狼票理由。按 FR-56、F71、UI-8 与 §2，应在有唯一证据时沿用原时点，不能让白天标题替代夜间操作。
- C-353 保留非阻塞。M14 放松警徽与已填权重的一致性后，既有 74 项仍过。M13 的 R25W 单独传入警长 4 号仅 2 个半票单位，断言应拒绝折算，变异后失败。C-337 用 R25F 跑两种胜利条件各 24 局，1085 次发言、141 轮唱票内 734 张 AI 票，1819 处理由签名与赛后引用均对上。无 REJECTED，无法证明旧内部重试均触发。

### 037 第九轮逐项验收

| AC | 结果与断言 |
|---|---|
| 1 | **失败**。replay-chronology:27/61/90/114/177、replay-live:13/52、event-panel 验公开可见性、初夜、竞选、遗言与枪权，R28/29 的旧档用药日期仍错 |
| 2 | 通过。shared/schemas:156–196、replay-contract:5–77、replay-release:22–61/119–189、R24B/J 核对可选证据、错引、授权、410 和重开。日期缺陷见 AC-1 |
| 3 | 通过。replay-ownership:42、replay-integrity:168–228、M05 验 4→2 切换视角仍由 5 号说原话，其他公告无个人气泡 |
| 4 | 通过。replay-thoughts:72–218、server/replay-evidence:58–173/215–385 和 R25F 对照同人同次、目标、跨轮、默认票和缺动机 |
| 5 | 通过。client/replay-evidence:113–245/353、replay.spec:82–159、M08 核对放逐、平票、终局、自曝、首投与重投的跳转和返回 |
| 6 | 通过。两端 replay-evidence、replay-live:78 和 R25W 检查 3 号合计 2 票、9 号 1.5 票、弃权、移交、撕徽与冲突禁折算，回归缺口 C-353 |
| 7 | 通过。client/replay-evidence:303–390、replay-release:64–117、postmortem-voice:300–323、postmortem.spec 比较乱序、截止、唯一面板、位置、焦点和语音次数 |
| 8 | 通过。game.spec、replay.spec:17/205、replay-readability:105–189、replay-gestures:39–109、V 验 360/1280、键盘、抽屉、长文、后台恢复与新局隔离 |
| 9 | 通过。replay-source:156–345、replay-contradiction:71/133、replay.spec:270、M05/08，首屏、独立回顾、投前、手选均排除存疑原话，重投缺失明示，默认票无动机 |

### 037 第九轮五维核查

| 维度 | 结论与建议 |
|---|---|
| RFC | FAIL。AC-1 旧局用药错日。补附理由的查验及狼票对照 |
| RULES | FAIL。UI-8 的发生时点失真。C-507 另按非阻塞处理 |
| 安全 | PASS。截断投影、缺凭据和异会话均有拒绝对照，保留 M10 |
| 性能 | PASS。首屏和脚本 Chrome 全套通过，未新增模型调用 |
| 可维护性 | NEEDS WORK。补 R25W 的票权冲突和 R28 的时间线与推理序号对照 |

**交接**。先处理 014 C-505，再按直接前置复核 023、037。共用证据所列其他浏览器、云配音、真人主观体验和线上发生率均未实测。

## Round 10 -- 2026-12-27

**Changes requested · High**。013、031、034 为 Reviewed，014、023 由 Implemented 起评后均退回。C-505 的历史日期已双向核实。C-508 阻塞已释放局的动机与赛后操作。

同一评审者在 `fae797689f59cba6d537e1e0aa09c96fa5aca5c1` 的 D 级亲跑证据见 [014 第十二轮共用实跑](REVIEW-RFC-014.md#第十二轮共用实跑)、[双向验证](REVIEW-RFC-014.md#第十二轮双向验证)和[席位冲突取证](REVIEW-RFC-014.md#第十二轮席位冲突取证)。**本版引用（仅 C 级）无**。

### 第十轮事件日期与归属

唯一产品增量位于服务端旧档读取。种子 1 首夜 #21 及种子 8 第二夜 #187、第三夜 #242 等均回到用药。R28/29/32 在撤回保护时重现错列上警、定序或枪权，恢复后双端实际主文与展开说明保持默认动作和原因未知。C-505 关闭。R25F 两种胜利条件各 24 局，1085 次发言、141 轮唱票中的 734 张 AI 票共 1819 处动机和赛后引用相符。无 REJECTED，C-337 原重试分支未证实全覆盖。C-353、C-507 保留非阻塞。

**C-508 阻塞**。R37/R38 表明完整终局仅快照席位矛盾时，replay-evidence.ts:181–184 忽略 #55 真实 AI 的 #56 动机，打开赛后面板误让模型替真人提问。再有真人假理由引用时，发言与投票两类对照均能冒认。按 §2.1、AC-4/7，保留真实原话和票型，拒绝不可靠的动机，用已核实的真人席位决定操作。front.log 分别验证 014、023 任一退回即阻断本项。

### 037 第十轮逐项验收

| AC | 行为退化时命中的测试与断言 |
|---|---|
| 1 | replay-chronology:27/61/90/114/177、replay-live:13/52、event-panel 与 R28/29/32–34 验初夜、竞选、枪权和遗言前后日期、可见范围，复核用药与定序说明。C-505 原样本通过 |
| 2 | shared/schemas:156–196、replay-contract:5/47、replay-release:22–61/119/173、R24B/J 核四类可选证据、错误引用、授权、410 与重开 |
| 3 | replay-ownership:42、replay-integrity:168–228 和 M05 验 4→2 切换后 5 号原话作者不变，公告和票型不显示个人气泡 |
| 4 | replay-thoughts:72–218、server/replay-evidence:58–173/215–385 与 R25F 核同席、同次、同目标、默认和缺失。真人席位冲突另列 |
| 5 | client/replay-evidence:113–245/353、replay.spec:82–159 和 M08 核首次放逐、平票、终局、自曝、首投与 PK 的跳转返回 |
| 6 | 两端 replay-evidence、replay-live:78、R25W 核 3 号合计 2 票、9 号 1.5 票、弃权、移交、撕毁和冲突不折算。C-353 仍为测试缺口 |
| 7 | client/replay-evidence:303–390、replay-release:64–117、postmortem-voice:300–323、postmortem.spec 核乱序、截止、单面板、焦点、位置及请求次数。真人席位冲突另列 |
| 8 | game.spec、replay.spec:17/205、replay-readability:105–189、replay-gestures:39–109 和 V 验双端长文、键盘、抽屉、回前台与重开 |
| 9 | replay-source:156–345、replay-contradiction:71/133、replay.spec:270 和 M05/08 核首屏、单独回顾、手选与投前均排除代发和存疑，重投无原话有说明，默认票无动机 |

### 037 第十轮五维核查

| 维度 | 结论与建议 |
|---|---|
| RFC | FAIL。AC-4/7 见 C-508。保持缺席位局无拷问入口与正常局原定位 |
| RULES | FAIL。UI-8 在席位矛盾时未可靠区分人和 AI，建议从上游校准 |
| 安全 | PASS。授权与多视角截断有 M10 反向证据，未见额外诊断或跨局记录 |
| 性能 | NEEDS WORK。首屏达标，冲突档赛后入口有误发一次的实证 |
| 可维护性 | NEEDS WORK。补同局席位不一致的组件和 Chrome 回归，同时保留 C-353 的票权冲突建议 |

**交接**。待 014、023 均恢复后复核。本轮其他浏览器、付费模型、云配音及真人体验未验证。

## Round 11 -- 2026-12-27

**Reviewed · Medium**。013、031、034 已 Reviewed。014、023 均由 Implemented 起评，在本项定论前已通过。C-508 关闭，无阻塞。增量修正服务端返回席位，客户端维持同一套原话、动机和赛后面板规则。

**同版证据**。本轮待审 `8825e38b48a230e3dde9f1b5f3a8ddac1f09a3c0`，与 014 同一独立评审者和环境。D 级亲跑命令、版本、环境、过滤、输出、未验证项和恢复见 [014 第十三轮共用实跑](REVIEW-RFC-014.md#第十三轮共用实跑)、[双向验证](REVIEW-RFC-014.md#第十三轮双向验证)、[席位与相邻操作](REVIEW-RFC-014.md#第十三轮席位与相邻操作)及[隔离收尾](REVIEW-RFC-014.md#第十三轮隔离收尾)。**本版引用（仅 C 级）无**。

R37 的原发言 #55 恢复 2 号 #56 真实理由。撤回 normalize.ts:308 即失配，单独放开 replay-evidence.ts:183 则会展示虚构给真人的动机。两者分别恢复后同一断言均过。R38 实测冲突档从错误切到 2 号并代问恢复到 1 号本人，R42 验证 6 号真人在中间被问与轮到本人的两个停点。R35/36/39 在相互矛盾的夜间转场中不推断缺失动作。front.log 另验 014、023 任一退回会阻断 037。

### 037 第十一轮验收对照

| AC | 退化时会失败的检查 |
|---|---|
| 1 | replay-chronology:27/61/90/114/177、replay-live:13/52、event-panel、R27/35/36/39 验初夜、跨日、竞选、天亮前后枪权、遗言与用药。无法证实的序号缺口不得改变动作 |
| 2 | shared/schemas:156–196、replay-contract:5/47、replay-release:22/119/173 和 R24J/40 核四类可选证据、错误引用、410、授权、重开与不透出临时核对字段 |
| 3 | replay-ownership:42、replay-integrity:168–228、M05 检查切换 4→2 不改 5 号署名，公告、死亡、跳过、唱票与终局不显示个人气泡 |
| 4 | replay-thoughts:72–218、server/replay-evidence:58–173/215–385、R25F/37/44 核同次、同席、同目标、首投及重投、缺失和真人。R37-ui 放开排除时确会错配 |
| 5 | client/replay-evidence:113–245/353、replay.spec:82–159 和 M08 验首次放逐、平票、终局、自曝、缺证据、首投与 PK 同轮原话的跳转返回 |
| 6 | 两端 replay-evidence、replay-live:78、R25W 核 3 号得 2 票、9 号得 1.5 票、弃权、移交与撕徽。错权重不折算，永久断言缺口见 C-353 |
| 7 | client/replay-evidence:303–390、replay-release:64–117、postmortem-voice:300–323、postmortem.spec、R38/42 核乱序、筛选、唯一面板、焦点与位置、请求次数和席位 |
| 8 | game.spec、replay.spec:17/205、replay-readability:105–189、replay-gestures:39–109、V 验双端翻牌、长文、键盘抽屉、回前台与重开 |
| 9 | replay-source:156–345、replay-contradiction:71/133、replay.spec:270 和 M05/08 验首屏、独立回顾、手选、投前排除代发和存疑，重投无原话有说明，默认票不挂动机 |

### 037 第十一轮五维核查

| 维度 | 结论和建议 |
|---|---|
| RFC | PASS。§2.1 的真人与 AI 区分、§2.3 的单面板和返回路径通过，未改变观察者或原话作者 |
| RULES | PASS。UI-8 和 AI-5 下按事件序号取事实，动机只认结构化理由。共享函数的位置另按 014 的 C-507 跟踪 |
| 安全 | PASS。M10 核实视角截止有效，授权终局外没有新增字段。保留旧权限样本 |
| 性能 | PASS。双端首屏与长文可读性通过，R38/42 的同一回合没有重复请求。未测真实语音时延 |
| 可维护性 | NEEDS WORK。C-353 的已填权重矛盾仍仅由额外探针命中，建议把 R25W 纳入组件回归 |

**交接**。C-337 的旧预取跨阶段条件未证实完整触发。R44 覆盖一类明确的重选，不以此关闭所有旧路径。C-509 为 031 的独立边界。其余未验证项见共用实跑。
