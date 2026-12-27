# REVIEW-RFC-035 · 播报交接、锁票回执与记录找回

## Round 1 -- 2026-12-23

**Changes requested · High**。播报交接、回执识别、历史找回、私密结果和猎人顺序的正式检查通过。弃权连点能在冲突后锁票，狼队可确认与画面不同的目标或在结算时继续提交，三项均可能改变对局决定。

首轮完整评审。原状态 Implemented。核对 §3 与 RFC 抬头，直接前置 012、013、019、022、024、025、026、033 为 Reviewed，032 进场时为 Implemented，本轮[第十六轮复核](REVIEW-RFC-032.md#round-16----2026-12-23)通过。核对 Implementation Notes 中拆分专题测试、按并行狼队和普通表决区分播放就绪、同局后半段用合法接口推进的做法。上述安排符合验证边界，但按 AC 仍需补齐跨请求连点和狼队状态变更的反例。部分狼队行为沿用原实现，035 明确要求交接时保留它们，本轮按实际行为验收，不据此认定引入缺陷的提交。

### 取证版本与共用检查

独立上下文，未参与实现、未接收实现会话或预期结论。Windows，原件为 `C:/Users/10713/AppData/Local/Temp/howl-handoff-35-88c1`，分支 `codex/rfc-035-turn-handoff`，`git status --short --branch --untracked-files=all` 仅分支行。核对 `git merge-base --is-ancestor 1cb8cbdf HEAD` 退出 0。自 `1cb8cbdfd8bc002d1c6ebc40d9f9dd4d2858c1c6` 至 `1c4ec2fbe33ad7e026c27602df536f6c3af02304` 两个提交共 56 个文件。按各自 Implementation Notes 的清单复核 035 的 `14f99de` 及 032 的 `1c4ec2f`，包括共享的 App、播报组件、会话、投票和阅读。两份评审在同一输入上共用我本轮亲自执行的一次全量，不引用开发或早期轮次的通过数字。

用 `git worktree add --detach` 在同一临时根目录创建 `rv3532-d7af-full`（F，全量）和 `rv3532-d7af-probe`（P，定向与探针），核对 `git worktree list --porcelain`。起初原件 Git 归属检查和创建工作树登记受权限限制，采用单进程目录信任及本轮临时授权后成功，没有写全局配置。三处 Git 状态干净、HEAD 相同，无补丁、额外输入或复制的环境文件。766 个受控文件，`git ls-files -s -z` 的 SHA-256 均为 `6de6109538f09182ddf55602fb4e0185a0dc8a0258da4859086f49edd1d5a1fd`。按 `git ls-files -z` 顺序连接各路径 UTF-8 和该文件原始字节 SHA-256 的 32 字节，再取 SHA-256，均为 `bb043a01569b95469b3e9d6ef9a0e9cc6c27dc99c39202191d3e917a7839fa70`，含二进制文件、锁和构建测试配置。

Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1，HOWL_PYTHON 指向 CPython 3.12.16，PATH 增加 FFmpeg 目录。F 端口 49450、49451，P 49452、49453。两处独立安装，项目缓存、构建、对局输出分开，P 专用 TEMP/TMP 在其 node_modules/.cache/review-temp。浏览器按配置使用 HOWL_FAKE_AI=1。Node 报 UNDICI-EHPA、颜色变量提示。

| 命令 | 退出码与实际输出节选 |
|---|---|
| F、P 各 `pnpm install --frozen-lockfile`（P 另加 `--reporter=silent`） | 0，F `reused 281, downloaded 0, added 281, done` |
| F `pnpm typecheck`、`pnpm lint`、`pnpm format:check` | 各 0，tsconfig.json、tsconfig.server.json、tsconfig.client.json 均无诊断，`eslint .` 无诊断，`All matched files use Prettier code style!` |
| F `pnpm test` | 0，`Test Files  174 passed (174)`、`Tests  1751 passed (1751)`，72.30s。meta `Test Files  9 passed (9)`、`Tests  70 passed (70)`，72.07s |
| F meta 覆盖率，读 `coverage/coverage-summary.json` | `lines {total:1165,covered:1129,skipped:0,pct:96.9}`，`branches {total:996,covered:890,skipped:0,pct:89.35}`，通过 TEST-2 |
| F `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0，`OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 16 warning(s)`，14 项跨 RFC、F45 延后及 035 待评审 |
| F `git diff --check 1cb8cbdf HEAD`、`git diff --exit-code main -- src/engine`、`git diff --exit-code 1cb8cbdf HEAD -- src/engine src/shared src/server pnpm-lock.yaml package.json` | 各 0，无输出 |
| F `pnpm build` | 0，`index-CfoCJ9bl.css 79.79 kB`、`App-B2q3Oat5.js 232.88 kB`、`dist/server/index.js 368.56 kB`，`built in 207ms`、`built in 79ms` |
| F `pnpm test:perf` | 0，`3 passed (3.7s)`，五次首屏测试合计 829ms，未输出冷启动中位数，已断言不超过 2s |
| F `pnpm test:e2e` | 0，`Running 194 tests using 1 worker`，`194 passed (8.3m)`，Chromium 88、Firefox 53、WebKit 53，无跳过 |

PRD Product Type 为 game + web app。按 FR-9、18、47、51、54，F30、40、66、69，D63–65 及 C-306、308、310、313 保留九席、开始前不取接口和角色图、听完放票及狼队独立时限。没有新增需要裁决的规格矛盾。平台上架、实时帧预算、手柄、存档迁移、账号、商城、联网多人和 SEO 不适用。032、035 均无单列 headless selfplay 验收，已跑含自动对局的 meta。Windows 三引擎、模拟视口和触摸，音频使用替身及受控 WAV。未测独立 Edge、Safari、实体手机、系统读屏和麦克风、真人听感、真实云端合成及付费模型。


### 核对 §035 计划与九项验收

下表的组件相对 `tests/client`，浏览器脚本相对 `tests/e2e`。计划中的组合按 Implementation Notes 拆分到专题测试，逐项核实调用入口。计划第 4 行例举 2 改 8，浏览器实际用首轮 2 改 5、重投 5 改 8，均比对最终目标和请求数。

| AC | 判断 | 实跑检查及退化信号 |
|---|---|---|
| 1 | 通过 | voice-handoff:19–77、122–141、316–340，turn-status:155–237，galgame-stage:289–309 检查本人 1 号待交接、5 号单独高亮、余 4、读屏、菜单和流式终稿同序号去重。轮到本人、静音重开及空终稿不能重播或错署名。 |
| 2 | 通过 | ballot-handoff:14–41、78–156 从 browsers.spec:234–235 进入，普通、警下两轮，三视口查姓名、正文、余数、三键命中，待听无选票、无请求。voice-handoff:19–77 去掉 pending 仍在解除阻塞后立即开放。ballot-session:241 起、377 起检查出局、退水和旧视图。 |
| 3 | 通过 | app:295–381 交换关闭结果与结束播放顺序，两句间禁止 ready。voice-handoff:198–259 查云端自动播放受阻、播放拒绝、解码错误和浏览器出错，每句最多一次回退，清空后下一批仍播。playback-keys、voice-tts.spec、voice-stage 核实手动前进、原生 WAV 末句和迟到回调。 |
| 4 | 失败 | ballot-session:35–90、360 起查改选、在途双击、一票锁定、回执目标或弃权、失效撤选。action-keys:91–136 统计按住 Enter 和移焦的确认次数，ballot-handoff:132–151 查重投无弃权及请求体。漏掉弃权连点跨过快拒绝与核对的情形，见 C-423。 |
| 5 | 失败 | api:188–269 按版本和事件顺序核对两种私票及末票，拒绝不能伪造回执。ballot-session:91–240、251–360，ballot-refresh:40–92，ballot-release:25–140 约束丢响应、两种 409、缺票、读取失败、过时轮询、目标变化、切轮、换局、归零与 410。expired-day-vote 走真实 HTTP，自曝无唱票次日可投。未收票后核对虽只读，同一次手势却能穿过恢复的选票重新提交，见 C-423。 |
| 6 | 失败 | voice.spec:182–250 核对合法自曝、并行暂选及到期确认。shoot:232 起拒绝非狼，wolf-vote:86–148 查顺序改选并确认。turn-status:111–152、253–294 查三种并行状态和 5 秒心跳，server/turn-gate:18–125、267 起及 wolf-chat-room 核实时钟、失联、解除与刷新。顺序成功路径无法覆盖暂选冲突、换夜、继承和已归零仍在原阶段，见 C-424、425。 |
| 7 | 通过 | handoff-history:12–84 在手机和桌面检查展开入口、读旧话、未读 1→2、回到最新、笔记选区 2–6、外层位置和草稿。voice.spec、channel-history、queued-reading 另查静音、快进、换人和原话不被滚走。 |
| 8 | 通过 | handoff-history:91–168 查身份入口、9 号狼人结果、内部首尾、两次新消息与公开区域无查验。voice-handoff:143–195、342–392 查本人身份、非狼、出局停播、移除排队私聊与余数、主动查看后不追新、关闭回公开。 |
| 9 | 通过 | game.spec:333–336 调 hunter-handoff，死讯关闭后焦点在遗言，再到开枪区，未开枪前无真相按钮，动作顺序仅 SPEECH、HUNTER_SHOOT，观战可读结果。ticket-at-replay:9–52 核对原话序号早于唯一私票，终局同局身份、原话、票型与节点详情。后续推进用合法接口，实测含桌面键盘与模拟手机。 |

### 阻塞项与最短复现

以下均在 P 的待审实现上临时加独立用例，未修改生产代码。真实引擎和 Fastify 路由经内存会话与 `app.inject` 运行。刻意控制刷新、消息抵达或到期与结算之间的顺序。正常运行时此类时窗的频率没有实测。

#### C-423 · 一次弃权连点在版本冲突后重新提交并锁票

**依据与影响**　F69、§2 第 4 项、AC-4 和 AC-5。首投时收到 409，本人没投的新版刚读回来，同一连点的第二下就能锁定弃权。组件在请求期间有保护，恢复后没有保留对本次重复点击的判断。核对 GET 本身未发 POST，额外请求由原手势触发。

1. P 中 `node scripts/test-e2e.mjs rv3532-real.browsers.spec.ts --workers=2 --fully-parallel --timeout=15000`，临时文件 `c80d19f5d7a3`。从 `tests/fixtures/day-vote.ts` 的 votingGame 以 1 号、种子 13 推至 DAY_SHERIFF_SIGNUP。普通组无人上警，警下组 5、8 上警且不退。逐个跳过发言，打开该局并关闭结果框，断言 1 号有弃权键。
2. 浏览器 GET 取 api.game，首个 POST 处理前用 registry.submit 让 7 号同轮先弃权，以新版本制造真实冲突。玩家请求原样送动作路由。1366×768 对弃权 `dblclick({delay:120})`，390×844 在同一中心点两次 touchscreen.tap 相隔 145ms。末次后 370ms 查请求、响应和本人私票。三引擎 × 两种票 × 两种操作，退出 1，12 组都观察到 `[409,200]`，预期仅 `[409]`。普通版本 49→50，警下 41→42，实际私票均含 `{seat:1,target:'abstain'}`。
3. 网络替身交叉对照 `node scripts/test-e2e.mjs rv3532-taps.browsers.spec.ts --workers=3 --fully-parallel`，`91f62a1b293c`，退出 1，`12 failed`、`18 passed (24.7s)`。用 ballotRounds(sheriff) 初始视图，409 后取 ballotRounds(sheriff,true) 同局无本人票的新视图，版本 43→50 或 40→42，双击或触摸间隔 130ms 的弃权均出现两个请求。确认投给 5 号的双击、第一次已收到弃权票据均只发一次。拒绝核实未收票后另等 600ms 主动再点，允许第二次请求。重投无弃权和长按回车另由正式测试覆盖。

**位置与建议**　`src/client/components/VoteInput.tsx:37–58,82–90,152–179` 的 inFlight 仅在当前组件有效，核对页替换了选票。`src/client/ballot.ts:124–134,164–172` 在较新 GET 明确无票时重开。把同一手势去重放到能跨过核对与组件重挂载的层，覆盖鼠标、触摸和键盘。保留失败后重选与再次主动弃权，分别断言请求数和实际本人私票。

#### C-424 · 显示选中 2 号却确认 3 号，换夜残留旧票，平票丢掉应继承的选择

**依据与影响**　F69、UI-6、RUL-15、019 §2.1 与 C-249、035 §2 第 1、5 项及 AC-6。玩家在播放中仍能操作，所见意向、可确认状态和最终落票可能不一致，确认后无法撤回。

**共用步骤**　`node node_modules/vitest/vitest.mjs run --project client tests/client/rv3532-wolf.test.tsx --reporter=verbose --testTimeout=8000`，最终脚本 `58e28bf4b38c`，退出 1，`5 failed`、`2 passed (2.23s)`。三项在此，另两项见 C-425。votingGame 取 1 号、种子 13 的 NIGHT_WOLF_CHAT，渲染真实 App。用可控朗读、Date 和 interval，显式取 api.game 的真实投影后驱动轮询，提交转 api.submit，其他席位用 registry.submit。7 号发言后让 1、7、8 号准备，TurnGate.report ready 并 waitForReady。确认语音中有 7 号原话，已开狼票。本人暂选 2 号，刷新看到未确认。

| 情形 | 操作与预期 | 实测 |
|---|---|---|
| 同轮冲突 | 7 号先确认 3，1 号用旧版本改 3 得 VERSION_MISMATCH。刷新后显示和 aria-pressed 都是 2，确认应锁 2 | 点击确认成功，实际 `target:3,confirmed:true` |
| 切到第二夜 | 两名队友投同一名非 2 号村民。到期由服务端 WOLF_VOTE_CONFIRM，预言家查 1，女巫不用药，无人上警，跳过发言，全员弃权。第二夜三狼再准备，服务端 wolfVotes 为空，应先选择 | 仍显示选中 2，直接确认便锁定前一夜目标 |
| 首投平票后重投 | 队友分别确认 3、4，刷新后本人手动确认 2。NIGHT_WOLF_RUNOFF 中引擎正确继承 2、未确认，应可改或直接确认 | 画面提示先选目标，确认键禁用。若直接到期，玩家可能不知道已有意向 |
| 正常对照 | 无冲突时 2 改 3 再确认。相同平票由超时自动确认首投 | 均通过。前者显示和落票同为 3，后者继承 2 且再次确认成功 |

**位置与建议**　`src/client/App.tsx:85,337–338` 的 wolfTarget 未绑定局、夜、轮和席位。`components/NightAction.tsx:228–235,269–309` 先显示服务端票，`components/GameFooter.tsx:241–259` 却先确认本地目标。`app-helpers.ts:65–104` 在唱票处分割事件后没有还原 `src/engine/apply.ts:84–102` 已继承的有效并列意向。让展示、高亮和确认共用本轮有效目标，拒绝、超时或切夜时对齐投影并清除失效本地值。重投仅继承本队可见且目标仍并列的意向，明确未确认，保留改选和确认。正式测试补上述三条和两条对照。

#### C-425 · 已显示零秒结算仍能发言、准备、改票或确认

**依据与影响**　035 §2 第 5 项明确禁止倒计时归零再交本地选择。AC-6、UI-6、RUL-14、15、17、22 要求沿用服务端时限。最后一秒前的意向本应按规则由服务端结算，迟到点击可能改写结果。

- 上述脚本在首投暂选 2 后推进受控系统时间 21 秒，超过默认 20 秒。真实 GET 返回 `remainingSeconds:0`，App 出现 `.settlement`。分别点选 3、确认，预期均无请求。两项都返回成功，前者记录 3 未确认，后者记录 2 已确认。
- 同路径同命令换相邻场景脚本 `690386038d6b`，退出 1，`4 failed (4)`，1.84s。讨论或平票重投分别报告 ready、等时钟起跑，推进 `timer.totalSeconds + 1` 秒后重读，均查零秒及结算提示。讨论输入一条内容点「说」或点「准备完成」，平票重投改选 3 或确认 2，四种仍可发出且路由接受，含 `ENDRUNOFF ... 0 true`。正式到时自动确认、零秒前允许操作和普通日票过期保护仍通过。
- 夹具停在原阶段和版本，未并发跑下一步自动结算，专门检查已归零且结算尚未落地的间隙。足以验证客户端发出了迟到请求及此时路由接受，不能据此推断真实运行时连续可写多久。早期探索脚本 `6ffa41f7b917` 五项因超时或未等到语音而无效。改为仅控制 Date 与 interval 的 `aafad23a35ec` 后看到冲突和归零异常，又按 019 纠正对重投继承的错误预期。只采用上述最终两组断言。

**位置与建议**　`src/client/components/GameFooter.tsx:96–105,125–146,198–261`、`NightAction.tsx:95–168,226–310` 仍给可提交的狼队控件。`src/client/use-game-session.ts:188–229` 只给普通与警下票走含截止检查的 reads.send。`src/server/routes/games.ts:553–569` 在席位及版本有效时交给 registry.submit，以上时序下未阻止迟到动作。将零秒的禁用和实际发送前的最新计时、轮次与资格校验同时覆盖狼聊、准备、首投和重投。保持到期前语音不阻塞操作、保留服务端结算，核实原有权威截止检查的覆盖面。无需引入新阶段、请求字段或延长时限。

### 五维结论与后续

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | AC-4、5、6 未通过。VoteInput:37–58 与 GameFooter:241–259 的确认路径可能违背玩家所见与意图。分别修复 C-423、424、425，保留明确重试和截止前的并行操作。 |
| 规则遵循 | FAIL | UI-6、RUL-14、15、17、22 的时限和目标一致性见 C-424、425。未改引擎或新增未裁决分支。校验沿用已有时钟、合法目标及投影。 |
| 安全 | PASS（本轮数据权限范围） | games:553–569 核验席位，api:188–269、voice-handoff:143–195、342–392 和 handoff-history:91–168 实跑约束本人票据、查验和私聊。未发现新暴露、未转义 HTML、私有日志或新凭据入口。继续对出局与切换视图做负向检查。截止控制另按规则阻塞。 |
| 性能 | PASS | first-paint.spec:15–91、构建和 turn-status:253–294 通过，保留原轮询与心跳。不新增网络通道。C-423 的额外写请求按单次提交正确性阻塞。 |
| 可维护性 | NEEDS WORK | ballot.ts:124–172 按轮核对，另一路狼票显示与确认各自取值。收敛到同一有效意向并为冲突、不同结算顺序和换夜留下正式回归。 |

**阻塞项**　C-423、C-424、C-425。当前协议、引擎与投影保持原样，未发现需要负责人调整产品规则的矛盾。036 直接依赖 035，阻塞关闭前保留前置门槛。037 的同局原话、票型及节点详情已在正式浏览器检查中核对。

**非阻塞建议**　保留回执顺序、读取版本下限和默认观战不追新私聊的独立负例。测试诊断可并列展示可见目标、动作目标和最终本人票据，以便定位跨轮差错。

### 双副本定向复跑

F 正式全量通过后只在 P 注入变异。P 基线与还原后均跑以下两组。逐条以当前文件原始字节备份，比对 HEAD 后单处变异。用 `git diff --name-only` 核对仅目标文件不同。每次从备份恢复并重新比对字节、SHA-256、Git 状态。表中摘要均为 SHA-256 前 12 位，箭头左边同时是恢复后的实测值。变异命令退出 1 为预期断言失败。补充场景只临时添加独占文件，核实字节后逐个撤下。

- `pnpm exec vitest run --project client tests/client/ballot-session.test.tsx tests/client/ballot-refresh.test.tsx tests/client/ballot-release.test.tsx tests/client/voice-handoff.test.tsx tests/client/api.test.ts tests/client/shoot.test.tsx tests/client/ux-fixes.test.tsx tests/client/ux-fixes-home.test.tsx tests/client/wolf-vote.test.tsx tests/client/voice-stage.test.tsx tests/client/turn-status.test.tsx --maxWorkers=2`，前后退出 0，`Test Files  11 passed (11)`、`Tests  175 passed (175)`，12.15s / 11.06s。
- `node scripts/test-e2e.mjs --grep '狼聊同步时收起记录|重开声音和轮到本人|只听不点，狼队讨论|浏览器拦截后音频解码|收起记录查看身份时出现'`，前后退出 0，`13 passed`，46.8s / 44.8s。


变异时只跑表中对应的单文件（`node node_modules/vitest/vitest.mjs run --project client tests/client/<文件>`）或指明的 Playwright 过滤项。H 表示 voice-handoff.test.tsx，R 表示 ballot-refresh.test.tsx，S 表示 ballot-session.test.tsx，T 表示 turn-status.test.tsx。

| 改动与验证目标 | 原值和还原值 → 注入值 | 实际失败 |
|---|---|---|
| board-presentation 把当前人写成本人 | 9b1385f2046a → fad53f3d9fff | H 4/15 失败，1 号替代 5 号 |
| use-voice-handoff 仅等当前句挂载后才挡票 | cbd210cf1715 → 5512582a3d08 | H 4/15，出现 ready 后紧接 blocked |
| VoiceStage 回退不撤开启提示 | 450b4e87189c → 4fb2fc1a2456 | H 2/15，仍有开启声音入口 |
| VoiceStage 去掉同句浏览器回退去重 | 450b4e87189c → 8451cbfed703 | H 3/15，5 号发言调用两次，预期一次 |
| ballot 不看最新零秒 | 580ccca4730f → 9bf4d5cad9fa | R 2/14，过期仍发一次 |
| ballot 不看确认时的版本 | 580ccca4730f → c757593ac338 | R 2/14，新版本仍发一次 |
| ballot 不看最新合法目标 | 580ccca4730f → c1b11bd7f1a2 | R 2/14，失效仍发一次 |
| ballot 忽略提交结束时已经发出的读 | 580ccca4730f → f218f6eb4869 | S 2/32，过时读恢复可投按钮 |
| ballot 不采用返回版本下限 | 580ccca4730f → 3a23c7e7e538 | S 4/32，两个 409 场景错误放票 |
| ballot-receipt 不要求票据早于唱票 | 66755bd2d6a5 → e688239b3e3a | api.test.ts 2/41，把后轮票算成功 |
| use-game-session 心跳延迟到 59s | c652144420f3 → 9b449c09911b | T 1/7，次数 1 未增加 |
| IdCard 去掉结果的身份限制 | eac68cd8f563 → ec2d8ff663e6 | H 1/15，非本人可见查验条目 |
| voice 去掉狼存活条件 | 8a24e35b415a → ee1b4234727f | H 3/15，未取消且多算一条 |
| SpeechFeed 观战时不冻结主动查看的私聊 | 3b5ae76fba42 → 5fb33d4500c4 | H 1/15，新私聊自动显示 |
| ShootInput 去掉遗言后移焦 | ffb5e74c534c → 2ec401c7bebe | shoot.test.tsx 1/11，焦点为 body |
| use-voice-handoff 将并行狼队也标记阻塞 | cbd210cf1715 → ec97741c7f96 | T 3/7，讨论、首投、重投都报 blocked |
| SpeechFeed 新消息上限改为 1 | 3b5ae76fba42 → 25ca39a43665 | `node scripts/test-e2e.mjs --grep '重开声音和轮到本人' --project=chromium`，1 failed，handoff-history.ts:72 预期 2 条仅见 1 条 |

C-408 按正式三引擎真实无效音频解码与受控朗读验证。2 号回退后开启入口消失、朗读调用累计一次，下一条到 3 号、余四条、调用累计两次，零动作。两项回退反例见表。关闭原非阻塞建议，未据此推断真人听感。

### 还原和收尾

采用 [SUBAGENT-REVIEW §3](../docs/process/SUBAGENT-REVIEW.md#何时可以省去恢复后的第二次全量) 的双副本规则。F 先完成全量且未改动，P 前后定向检查均通过，额外发现的行为问题由未变异版本复现。恢复后原件、F、P 均为同一 HEAD，索引、766 个受控文件及字节汇总与起初逐项一致，三处状态为空。无补丁需要撤下。只省去恢复后的第二次全量。

核对端口无监听及两处 detached 登记。按 `git status --porcelain --untracked-files=all --ignored` 清点 F 52,252、P 52,355 项，只有本轮依赖、Vitest/Vite 缓存、P 专属临时项、构建产物、测试对局日志、覆盖率和运行结果。清单 SHA-256 前缀分别为 `6139fbfe4519ac5a`、`23ef195c59f73f71`，两处 dist 均为 98 项且摘要一致。初次路径过滤对带空格的 Git 引号停下，确认均为包内测试资源后重新核对。两次普通 `git worktree remove` 均退出 0，无残余登记。分别核对根目录只余真实 node_modules，不跟随链接清点，各 354 个实目录、675 个仅指向内部依赖树的目录联接、零文件。整体移入回收站并核实两条原位置均在 `C:/Users/10713/AppData/Local/Temp`，原路径和登记已消失。落笔前复核原件 HEAD 与状态、暂存区无变化。

## Round 2 -- 2026-12-23

**Changes requested · High**。C-423 至 C-425 的原复现均已通过，撤去保护后相应断言失败，关闭三项。新增阻塞 C-428。提交之前的一次背景读取失败会引发复盘请求，如果复盘迟迟没有返回，牌桌即使已经可以联网，也无法核对刚才的投票。玩家可能一直等到服务端自动结算。

### C-428 · 重新核对按钮可点，却没有发出对局读取

**依据和影响**　FR-54、F69、UI-6、035 §2 第 4、5 项和 AC-5、6。现有回归模拟写入中或写完后断线。把断线提前到玩家按键之前，结果不同。即使当前局仍在、动作接口已恢复，重新核对和自动刷新都被同一份复盘请求卡住。此时既没有新回执，也不能按核实后的资格主动重选。狼队时限照常流逝。

**最小复现**　以下均在未变异的 P 副本执行。只控制读写次序，未修改产品代码。

1. 用 `ballotRounds(false).initial` 和同局号渲染 `tableAt`，首轮弃权可用。让 `client.replay` 返回未完成的 Promise。仅下一次 `client.game` 拒绝，推进 150 ms。此时游戏读取共两次，复盘读取一次。
2. 下一次提交返回 `VERSION_MISMATCH`，版本 50。恢复游戏读取为 `ballotRounds(false,true).initial`，当前仍能投、没有本人票。点击弃权，刷新任务后点「重新核对」，推进 3,100 ms。预期至少一次新的 GET、没有第二次写入。实际 GET 仍为 2，提示「正在核对」。警下和狼票改选相同。
3. Chrome 中从 `votingGame(1,'NIGHT_WOLF_CHAT')` 以种子 13 建局。分别推进到放逐、警下和狼队首投，打开页面、关结果、等操作可用。下一次对局 GET 给 503，挂起随后发出的 `/replay`，其他对局 GET 用实际 `api.game`。玩家点弃权或选 2 号时先经 `registry.submit` 让 7 号表决，使玩家原请求经 Fastify `app.inject` 得 409。点击可用的「重新核对」后再观察 1,100 ms，三例都没有新 GET。仅放开复盘请求返回 404，三例均立即有第 3 次对局读取并恢复操作。
4. 同样的读失败和复盘延迟配合提交时断线，扩查两种重投、狼聊发言、准备、狼票确认、重投确认。均只交一次，点「重新核对」并推进 1,000 ms 仍无新读，放开复盘再推进 300 ms 读数由 2 增至 4。以上是人为控制的响应顺序，未测真实出现频率。

| P 临时专项与脚本 SHA-256 前缀 | 退出码及关键输出 |
|---|---|
| `node node_modules/vitest/vitest.mjs run --project client tests/client/h35-network.test.tsx --reporter=verbose`，`632598ccbcb8` | 1，`3 failed (3)`。day、sheriff、wolves 都是 `replay 1 GET total before/after 2 2 recheck accessible true` |
| `node scripts/test-e2e.mjs h35-stall.spec.ts --workers=1 --timeout=15000`，`226841ff903c` | 1，`3 failed`。三组 `[ 409 ] 2 2 true`，放开后 `restored day 3`、`restored sheriff 3`、`restored wolves 3`。第 59 行 `Expected: > 2`、`Received: 2` |
| 同一 Vitest 命令换为 `tests/client/h35-adjacent.test.tsx`，`f5f000d894d4` | 1，`6 failed (6)`。六组均为 `2 4`，恢复对照通过，挂起期间 `expected 2 to be greater than 2` |

**原因与建议**　`src/client/use-game-session.ts:122–135` 对正在提交或查票的场景绕开复盘，操作前的普通读取失败仍会调用 `loadReplay`。第 58–74 行持有的 `readingReplay.current` 直到请求完成才清除。第 86–94 行的提前返回连提交后的主动重查也挡住，游戏 GET 根本没有机会执行。建议让仍在进行的对局继续读取，按 410 或已确认终局处理复盘接管，避免未决复盘占用局内刷新。保留局号、版本、写入完成后的读取顺序和禁止重发。对照测试应保留 410、实际结束和丢失回执的分支，新增按键之前已发生短暂读失败、复盘悬挂、游戏 GET 已恢复的交错顺序。

### 版本、范围和隔离

独立上下文，未参与实现，也未接收实现过程。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/rfc-035-turn-handoff`，进场 `git status --short --branch --untracked-files=all` 仅分支行。035 原为 Implemented，§3 和 RFC 抬头的 012、013、019、022、024、025、026、032、033 全为 Reviewed。核对首轮报告和 Implementation Notes 的文件清单。上轮 `1c4ec2fbe33ad7e026c27602df536f6c3af02304` 到本轮 `e81500ff4f54cf7fffe61c1debc6daa2bcce98bd` 共 60 文件。至 `272d7b0` 的 40 文件为 032、016 记录、D67 及验证脚本、并发与缓存调整，无 src 差异。随后返工 23 文件含记录、投票、狼队、计时、动作路由、夹具和测试。两段有重叠。上轮为完整评审，本轮窄复核并按共享的刷新逻辑扩查九种入口。批准的服务端补验使用原 400 与既有错误类型，未改引擎、协议或时限。

两份 `git worktree add --detach` 均来自本轮待审提交。临时根目录 `C:/Users/10713/AppData/Local/Temp/`，F 为 `h35r2-b0d7-f`，P 为 `h35r2-b0d7-p`，独占日志及 TEMP/TMP 在 `h35r2-b0d7-e` 下，分别用 f、p 子目录。Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1，CPython 3.12.16、FFmpeg 目录、诊断关闭。单独安装、缓存、构建和测试数据。F 使用 4179、4180，P 最终使用 45271，错开运行。使用受控语音和脚本模型。

进出均复核 Git 登记、HEAD、状态、索引和 782 个受控文件，三处一致。无补丁或额外复制文件。以下均为 SHA-256。

- `git ls-files -sz` 为 `88c412fca6ce57b1876a3de0183106c219dd5a73ea3a8405f8a8b52207e5b9f2`。
- 按 `git ls-files -z` 顺序逐文件以路径、空格、原始字节散列十六进制组成一行，LF 连接无尾换行，汇总 `0f662a94250b13e4ee0469b8a74a31a850bc24909171e5e62d89d70cde743e31`，含构建和测试设置。
- `pnpm-lock.yaml` 为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。

### 独立实跑

| 位置与命令 | 退出码及输出节选 |
|---|---|
| F、P 各 `pnpm install --frozen-lockfile` | 各 0，`Packages: +281`，`reused 281, downloaded 0, added 281, done` |
| F `pnpm exec vitest run --project client tests/client/ballot-gestures.test.tsx tests/client/wolf-vote-handoff.test.tsx` 及 `pnpm exec vitest run --project unit tests/server/wolf-action-deadline.test.ts` | 各 0，`21 passed (21)`、`19 passed (19)` |
| F `pnpm verify` 无过滤，第一段 `pnpm test` | 0，`[verify] pnpm test · 71.0s · 0`。客户端 55 文件 `572 passed (572)`，常规 122 文件 `1219 passed (1219)`，meta 12 文件 `90 passed (90)` |
| 该段内的 `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build`、扫描和健康检查 | 各通过。三个 tsconfig 和 ESLint 无诊断，`All matched files use Prettier code style!`，`built in 180ms`、`built in 66ms`，`dist/server/index.js 369.63 kB`。读 `coverage/coverage-summary.json`，引擎行 1129/1165（96.90%），分支 890/996（89.35%） |
| 第二段 `pnpm exec playwright test -c playwright.perf.config.ts` | 0，`3 passed (3.7s)`。同轮构建核对通过。入口、全客户端产物与五次冷启动中位数 ≤ 2 秒均通过，未输出中位数值 |
| 第三段 `pnpm test:e2e` | 0，`Running 92 tests using 2 workers, shuffle seed 42`，`92 passed (1.7m)`，`[verify] pnpm test:e2e · 100.3s · 0`。包含语音专题和两种弃权各两种输入，无跳过 |
| F `node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .` | 各 0，`OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`，`0 failure(s), 15 warning(s)`。14 项跨 RFC 和 F45 延后 |
| F `git diff --check 1c4ec2f HEAD`、`git diff --exit-code 1c4ec2f HEAD -- src/engine src/shared pnpm-lock.yaml` | 首次临时目录的 Git 未识别工作树，退出 1、129。按已授权副本路径 `git -C` 重跑，各 0，无差异或空白诊断 |

Node 有 UNDICI-EHPA 和颜色变量提示。PRD Product Type 为 game + web app。D67 只要求自动验收本机 Google Chrome，未测其他浏览器、真机、系统读屏、真人听感、付费合成及外部模型。Windows 的模拟视口与触摸不能代表实体设备。无新增引擎、自对局规则或单列 selfplay 验收，已含工程自动对局。手柄、原生平台、账号、支付、联网多人和 SEO 不适用。

### 上轮三项复现和反向验证

- **C-423 关闭。** P `node scripts/test-e2e.mjs h35-e2e.spec.ts --workers=1 --timeout=15000`，临时脚本 `510eeba5fd6a`。初用端口 49668 时两种启动方式均停在检查服务，确认该端口已有其他监听，仅终止本轮两次挂起的 CLI，退出 -1，均未计入断言。改用空闲的 45271 后退出 0，`4 passed (10.5s)`。沿用上轮种子 13、1 号、7 号在首个请求前先弃权，实际 API 与引擎。普通组无人上警，警下组 5 和 8 上警不退。1366×768 鼠标双击间隔 120 ms，390×844 同点两次触摸间隔 145 ms。370 ms 后四组均只见 `[409]`，本人私票为空。再等 260 ms 主动弃权才出现 `[409,200]` 和唯一 `['abstain']`，版本分别 49→50、41→42。正式 Chrome 网络替身另验证主动改投 8 号。
- **C-424 关闭。** P `node node_modules/vitest/vitest.mjs run --project client tests/client/h35-wolf.test.tsx --reporter=verbose`，脚本 `162739924d44`，退出 0，`11 passed (11)`，含下项六例。真实 App、可控播报、真实会话的投影与提交。先听 7 号的狼聊，1、7、8 号准备，1 号暂选 2。7 号先确认 3，玩家改 3 得版本冲突，刷新后文字、高亮、确认状态和实票均为 2。无冲突改 3 确认则实票为 3。队友投 3、4，本人手动或自动确认 2 后都继承未确认的 2，可再次确认。队友改为都投 5，自动确认本人 2、查 1、不用药、跳过竞选和发言、全员弃权。次夜 2 号仍存活，无旧选择，确认不可用。
- **C-425 关闭。** 同一命令在讨论、首投、重投以实际 TurnGate 起表，推进整段时长再加 1 秒，保留原阶段。GET 为 0 且出现结算提示。发言、准备、首投改选和确认、重投改选和确认六条都无额外写入。正式 HTTP 组另验截止前 1 ms 正常提交，归零及之后 8 种动作均返回 400，伪造时间无效，记录和通知不变。暂停、非整秒、重投新时钟、403 和两种 409 均通过。自动结算走原编排入口。

按 [双副本规则](../docs/process/SUBAGENT-REVIEW.md#何时可以省去恢复后的第二次全量)，F 先完整通过，未在 F 注入任何修改。P 整组前后均用 `node node_modules/vitest/vitest.mjs run --project client tests/client/ballot-gestures.test.tsx tests/client/wolf-vote-handoff.test.tsx` 和 `node node_modules/vitest/vitest.mjs run --project unit tests/server/wolf-action-deadline.test.ts`，两次各退出 0，分别 `21 passed (21)` 和 `19 passed (19)`。下表 G、W、D 依次对应这三份文件。变异时保持项目参数只跑对应单文件。各次从当前字节独立备份，核实单处命中、`git diff --name-only` 仅目标文件，测试后按备份恢复、逐字节比较并复核状态为空。原值即恢复后的 SHA-256 前 12 位。每行退出 1，均为预期断言失败。

| 保护与临时退化 | 原值 → 注入值 | 失败信号 |
|---|---|---|
| use-dialog-input 不记录选票按钮 | 16d41ea1430e → 2bce4ef0e6ef | G 6/6，鼠标 3 次、触摸 2 次，预期各 1。复核输出重做一次结果相同 |
| use-game-session 确认时优先使用此前点击的本地选择 | 1bf487ebd4ec → 0f413c86d3a2 | W 1/15，改 3 冲突后提交数组与画面 2 不同。另将确认 2 强制改为 3，8752228f8e5b，3/15 |
| app-helpers 唱票后不继承并列目标 | 6332c9c3e87c → 5b5aac164e79 | W 6/15，手动及自动确认后都找不到未确认意向 |
| wolf-turn 新夜沿用上轮选择 | a38d328a9170 → 7d76dccc3768 | W 1/15，2 号仍被选中，`expected 'true' to be 'false'` |
| use-game-session 绕开狼票写后读取顺序与版本限制 | 1bf487ebd4ec → 739ef8f2e5fe | W 3/15，过时结果放开 7 个按钮，预期 0 |
| NightAction 归零仍开放控件 | ba1c9ffd2e5e → 6248c49c358a | W 4/15，讨论和两轮票仍可操作 |
| use-game-session 切轮不更新本地时钟 | 1bf487ebd4ec → 4bde0e438a2f | W 1/15，新轮最后一秒提前禁用 |
| routes/games 不拦迟到动作 | 51b9a0df680e → 02bc2e6c3a53 | D 9/19，8 种到期请求与非整秒控制均失败。复核输出重做一次结果相同 |
| project/timer 狼队用时四舍五入至秒 | c24935575190 → e3476e355d0e | D 1/19，末毫秒 `expected +0 to be 1` |

新发现 C-428 由未变异版本直接复现，不影响上述还原比对。各临时脚本先确认路径不存在，执行后核对字节再单独撤下。仅省去第二次全量，补充失败仍按阻塞报告。

### 九项验收与计划核对

以下为本轮全量实际运行的断言。客户端和浏览器脚本分别相对 `tests/client`、`tests/e2e`。

| AC | 判断 | 回归时会失败的检查 |
|---|---|---|
| 1 | PASS | voice-handoff:19–77、122–134、316–339 和 turn-status:155 起，1 号待接手、5 号唯一播报标识、余 4、读屏、流式终稿与空稿不重算。 |
| 2 | PASS | browsers.spec:239–240 进入 ballot-handoff:14–156。三视口四轮票查姓名、正文、余数、三键裁切和命中。积压时无决定，结束后可选。ballot-session:35、241 区分首帧、死亡和退水。 |
| 3 | PASS | app:295–381、voice-handoff:198–259、playback-keys、voice-tts.spec 检查结果关闭与播完两种顺序、连续换句无临时 ready、手动推进、真实 WAV 结束、解码回退不重播、快进不自动投。 |
| 4 | PASS | ballot-session:35–90、ballot-refresh:53 起、action-keys、ballot-handoff:85–156 和 G 核对改选与请求体、长按、禁弃权、过时目标、首票回执和点击穿透。C-423 正反验证见上。 |
| 5 | FAIL | api:188–269、ballot-session:91–278、ballot-release:25–140 约束丢响应、过时轮询、明确未收、切轮换局、失效与 410。写后读失败有覆盖，写前启动的复盘阻断重查，见 C-428。 |
| 6 | FAIL | voice.spec:185、211、自曝与非狼入口、turn-status:253、server/turn-gate:18–105、wolf-chat-room:265、328、403 及 W、D 验证 5 秒心跳、15 秒断联、平票改选、截止和自动结算。狼队在 C-428 期间无法重新核对，实际可操作时间受损。 |
| 7 | PASS | handoff-history:13–86 在 360×720、1280×800 核实展开、未读 1→2、回到最新、选择区、外层偏移和草稿不动。 |
| 8 | PASS | handoff-history:90–168、voice-handoff:143–195、342–391 检查本人查验、两次更新、内部滚动与公开区无结果。出局即停私聊、保留公开语音和主动查阅。 |
| 9 | PASS | hunter-handoff:7–136 断言死讯、遗言、开枪和观战焦点及仅 SPEECH、HUNTER_SHOOT。ticket-at-replay:8–52 要求同局、发言在唯一票据之前、复盘票型与节点吻合。 |

### 五维结论

| 维度 | 判断 | 发现与建议 |
|---|---|---|
| RFC 符合度 | FAIL | C-428 使 §2 和 AC-5、6 中的核对操作无效。优先恢复对局读取。 |
| 规则遵循 | NEEDS WORK | UI-6 依赖服务端最新进度。use-game-session:87 拦下刷新可能令当前轮一直不可操作。RUL-15、17、22 的截止及结算复验通过。无新增未裁决引擎分支。 |
| 安全 | PASS | games:510–530 和 turn-timer:56–70 保留席位与版本检查，沿用投影和既有错误。私票、查验、观战和构建扫描通过。继续保留权限负例。 |
| 性能 | PASS | 首屏、产物及心跳通过，未新增依赖或常驻网络通道。修正 C-428 时保留复盘请求去重。 |
| 可维护性 | NEEDS WORK | use-game-session:58–95、122–135 把复盘请求在途与牌桌停止刷新绑在一起。用独立状态表达终局接管和请求进行中，覆盖两种断线时序。 |

唯一阻塞为 C-428。无新增规格取舍。036 仍依赖 035，按阶段 7 返工后另起独立复核。非阻塞建议为网络专题同时打印 GET、POST 和复盘读取次数，便于定位请求被哪一层挡住。

### 还原与收尾

按 `git status --porcelain --untracked-files=all --ignored -z` 核对完整清单。F 共 52,216 项，摘要前缀 `af5eafbdd8885f1e`，P 共 51,953 项，`d72e0a03c22d93e8`。只有本轮依赖、缓存、构建、覆盖率和测试结果。两处 dist 各 98 项，内容汇总一致。确认本轮端口已无监听、登记和路径正确、普通状态为空，复查清单摘要后两次 `git worktree remove` 都退出 0。Windows 各剩真实 node_modules，未跟随链接清点，均为 354 个实目录、675 个指向内部的目录联接、零文件。另核对独占临时目录内 1,550 个本轮文件且零链接。三个目录分别移至回收站，核实原位置和原路径消失。两份临时工作树登记已撤，未动其余工作树。落笔前原件 HEAD 和暂存区未变，仅追加本报告并更新 RFCS.md。

## Round 3 -- 2026-12-23

**Reviewed · Low**。C-428 已关闭。投票前断线后，放逐、警下、狼票和六个相邻操作都能重新取回本局状态。暂时撤回修复，九个入口和三组 Chrome 路由都重现了原故障。恢复后没有重发决定，真实释放和终局仍可接管复盘。无阻塞项，另记一条短暂残留的狼队提示建议 C-429。

### 版本与隔离

本轮独立上下文，未参与实现，未接收实现对话。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，分支 `codex/rfc-035-turn-handoff`。核对 `git status --short --branch --untracked-files=all` 仅有分支行。035 进场为 Implemented。索引 §3、RFC 抬头及测试计划所列 012、013、019、022、024、025、026、032、033 都已 Reviewed。对照首轮完整评审、第二轮报告与冲突表，C-408、423 至 425 已关闭，第二轮唯一阻塞为 C-428。

本轮窄复核 `e81500ff4f54cf7fffe61c1debc6daa2bcce98bd..668f11aefec9a78055e68e11931c2c883d17ada9`。全差异 1 提交 7 文件，对上 Implementation Notes 的清单。产品代码只变更 `src/client/use-game-session.ts:122–139`。其余为 `tests/client/ballot-offline.test.tsx`、`tests/e2e/ballot-handoff.ts`、测试计划、035、索引和第二轮报告。按共享读取路径扩查首帧、普通轮询、两种重投、狼聊、准备、狼票确认、错误分类和终局。保留全部验收与全量实跑。

两份 `git worktree add --detach` 均来自本轮待审提交。目录均在 `C:/Users/10713/AppData/Local/Temp/`，F 为 `h35r3-5c14-f`，P 为 `h35r3-5c14-p`。日志、TEMP/TMP 与依赖缓存独占 `h35r3-5c14-e` 及其 f、p 子目录。分别安装依赖、构建、计测及存放对局数据。F 用 4179、4180，P 用 45384，依次运行。两处 Node v22.24.0、pnpm 10.33.0、Playwright 1.65.1，相同 Python 3.12.16、FFmpeg 路径，关闭诊断。无补丁和导入文件。

准备和收尾均确认三处 HEAD、索引、状态、文件存在性、构建测试设置和全部 783 个受控文件字节一致。以下均为 SHA-256。

- `git ls-files -sz` 为 `ba68df2f711d7c3c882c7c871e1ffa2dc2ca1793098ba92971389a747977ab1c`。
- 按 `git ls-files -z` 顺序，每行用路径、空格和原始字节散列十六进制，LF 连接无尾换行，汇总 `99d0896f413adb03823a976f83329564440da655829cd17f7178648369f1f8ea`。
- `pnpm-lock.yaml` 为 `69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34`。

### 独立实跑

| 命令及范围 | 退出码与原始输出节选 |
|---|---|
| F、P 各 `pnpm install --frozen-lockfile` | 均 0，`Packages: +281`，`downloaded 281, added 281, done` |
| F `pnpm exec vitest run --project client tests/client/ballot-offline.test.tsx --reporter=verbose` | 0，`5 passed (5)`，含三种投票、空闲轮询与首次进入 |
| F `pnpm verify` 不加过滤，第一段 `pnpm test` | 0，`[verify] pnpm test · 72.9s · 0`。客户端 56 文件 `577 passed (577)`，unit 122 文件 `1219 passed (1219)`，meta 12 文件 `90 passed (90)` |
| 同段的 `pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build`、产物扫描和健康检查 | 类型、静态、格式、构建分别退出 0，三个 tsconfig 与 ESLint 无诊断，`All matched files use Prettier code style!`，`built in 186ms`、`built in 64ms`。扫描和服务启动断言通过。`[meta] dist sha256 b5017f060797e7f04c0098003a2a7cfc548eb84e5bb6bfdab2d9c58cd2ef326d` |
| 同段 V8 覆盖率 | `coverage/coverage-summary.json` 总计引擎行 1129/1165（96.90%），分支 890/996（89.35%），满足 TEST-2 |
| 第二段 `pnpm exec playwright test -c playwright.perf.config.ts` | 0，`3 passed (4.0s)`。核对同轮构建、入口和全部客户端产物，五次冷启动中位数 ≤ 2 秒通过，未输出具体中位数 |
| 第三段 `pnpm test:e2e` | 0，`Running 92 tests using 2 workers, shuffle seed 42`、`92 passed (1.7m)`、`[verify] pnpm test:e2e · 102.1s · 0`。含语音、放逐与警下断网、触摸和鼠标弃权，无跳过 |
| F `node scripts/verify-skills.mjs` 和 `node scripts/trace-check.mjs .` | 各 0，`OK：21 个固化技能与 lock 一致`，`74 requirements, 71 features, 94 rules, 37 RFCs`、`0 failure(s), 15 warning(s)`。14 项跨 RFC 和 F45 延后 |
| `git -C <F> diff --check e81500f HEAD`、`git -C <F> diff --exit-code e81500f HEAD -- src/server src/engine src/shared pnpm-lock.yaml` | 初次沙箱内 Git 未识别临时工作树，退出 1、129。授权访问副本后原命令各 0，无空白问题或上述范围差异 |

Node 提示 UNDICI-EHPA 实验特性。根据 PRD Product Type，按回合制游戏和浏览器应用核查。平台上架、实时帧率、手柄、存档迁移、账号、联网多人及 SEO 不适用。无引擎改动或独立 selfplay 验收，工程测试已含无界面对局。按 D67 仅实测本机 Google Chrome。未验证其他浏览器、实体手机、系统读屏、真人听感、付费合成或外部模型。视口、触控、音频与网络故障均为受控条件。

### C-428 双向复核

先在 F 完成全量且不注入变异。P 的下列两组在变异前、撤回修复时和恢复后各执行一次。临时文件事先确认不存在，记录原始字节，结束时逐份核对后撤下。文件散列下列取 SHA-256 前 12 位。

- A　`node node_modules/vitest/vitest.mjs run --project client tests/client/ballot-offline.test.tsx tests/client/h35-c428.test.tsx --reporter=verbose --maxWorkers=1`。后者 `4fa8d00759dd`。含正式 5 项、九种操作和五个错误分类对照。
- B　`node scripts/test-e2e.mjs h35-c428.spec.ts --workers=1 --timeout=15000`。临时脚本 `0b9387e29897`。本机 Chrome 走构建产物和 Fastify 实际动作路由。
- 单处反例。备份 P 中 `use-game-session.ts` 待审字节，仅把此文件换回 `e81500f` 的内容。Git 对象校验命中，`git diff --stat` 唯一受控变化为 1 文件 6 增 9 删。SHA-256 前缀 `4c0bd3a8e866 → 1bf487ebd4ec → 4c0bd3a8e866`。从备份逐字节还原后再次核验 Git 对象与受控差异。

| 组别 | 待审 | 撤回修复 | 还原 |
|---|---|---|---|
| A | 0，`19 passed (19)` | 1，`19 failed (19)` | 0，`19 passed (19)` |
| B | 0，`3 passed (12.1s)` | 1，`3 failed` | 0，`3 passed (10.7s)` |

**A 的复现与断言**　用 `tableAt` 和引擎投影，令复盘读取持续未决，先让下次游戏读取中断，推进 150 ms。放逐和警下点弃权，狼票选 2 号，三种首投让其他人先投使版本冲突。另六例用提交断线，分别从放逐重投、警下重投确认 8 号，狼聊发言、准备、狼票首投及重投确认进入。再让自动核对失败，恢复网络，点「重新核对」。每次均核实只写一次。

| 路径 | 修复在场，变异前后相同 | 撤去修复 |
|---|---|---|
| 放逐、警下、狼票首投 | 点前、点击后、3100 ms 后的 GET 各为 3、4、24。复盘 0，原操作重新可用 | 三例 2、2、2，复盘 1，解除悬挂后再过 300 ms 才到 4。`expected 2 to be 3` |
| 六个相邻操作 | 点前、点击后、1000 ms 后各为 3、4、10。复盘 0，原操作重新可用 | 六例 2、2、2，放开复盘后到 4。同一条立即增加一次读取的断言失败 |
| 正式 `ballot-offline:48–109` | 手动读加一，自动轮询继续，普通中断零复盘，真 410 收回选票并只取一次复盘 | 三类票 `expected 2 to be 3`，空闲读 `called 3 times, but got 2 times`，首次进入找不到「投 5 号」 |
| 分类对照 | 旧版 `410` 和 `读取对局失败：410` 两个精确文案撤票并只查同局复盘。在途去重，查不到后可再查。404、带 503 状态的 410 文案、仅以 410 结尾的其他错误均保留轮询 | 旧文案两例未撤票。其余三例 900 ms 应有 7 次读取，实际仅 2 次 |

**B 的复现与断言**　由 `votingGame(1,'NIGHT_WOLF_CHAT')`、种子 13 沿引擎动作推进，关闭结果并等到操作可用。一次对局 GET 返回 503，若出现复盘请求就挂起。玩家点弃权或选 2 号时，先用 `registry.submit` 让 7 号投票，再用 `app.inject` 处理玩家原请求，三组均只有一次 409。让后续真实 `api.game` 响应稍迟返回，确保能按下「重新核对」，观察 1100 ms，再放行对局读取，最后才允许复盘返回 404。

按放逐、警下、狼票顺序，点击前后 GET 为 `7→16、5→13、7→15`，恢复后 `8→16、5→13、7→15`。全都在释放复盘前恢复操作，零复盘请求。撤回修复后 `5→5、2→2、2→2`，第 76 行 `Expected: > 5 / Received: 5` 或 `Expected: > 2 / Received: 2`。复盘各调用一次，放行后 GET 才到 6、3、3。未见重复提交。该对照验证了主动核对和后台读取均不会被操作前的失败占住。

### 九项验收与测试计划

逐项对照 `TEST-STRATEGY.md:1112–1131` 的 Must 场景。下列入口均在本轮 F 执行。省略目录时按 `tests/client` 或 `tests/e2e` 查找。

| AC | 结论 | 退化时会失败的断言 |
|---|---|---|
| 1 | PASS | `voice-handoff:19–76、122–139、316–339` 与 `turn-status:155` 检查唯一亮起的 5 号、1 号待接手、余 4 和读屏提示。当前序号不进历史，乱序、空终稿或重放不会多算。 |
| 2 | PASS | `browsers.spec:239–240` 调用 `ballot-handoff:14–166`，在 360×720、390×844、1366×768 的两类首投与重投核对姓名、正文、余数和三键命中。听完前选票不可用，提交数组为空。`ballot-session:35、241` 验证首帧、死亡和退水。 |
| 3 | PASS | `app:295–381` 交换弹窗关闭与播完次序，换句间不出现 ready，两项全解除才可投。`voice-handoff:198–259`、`playback-keys`、`voice-tts.spec:60–67` 验证手动推进、快进、静音、解码和朗读相继失败、迟到回调与真实 WAV 结束，零代投。 |
| 4 | PASS | `ballot-refresh:53–78`、`ballot-session:35–90、360`、`ballot-gestures:44–103`、`ballot-handoff:85–166、169 起` 对照最终目标、版本、请求数量和私票，检查按住回车、重投无弃权、鼠标连击、触摸穿透与另一次主动确认。 |
| 5 | PASS | `api:188–269`、`ballot-session:91–246、264–358`、`ballot-release:25–140` 约束拒绝、失联、旧读、已收与未收、两种 409、换轮换局、失效和隐藏他人暗票。`ballot-handoff:102–128` 在 503 后丢响应，确认本人 5 号票、旧提示清除和零复盘。`replay-release:30–61、119–188` 约束同局接管、过时响应与停止轮询。C-428 正反证据见上。 |
| 6 | PASS | `voice.spec:185、211` 验证播放中合法自曝与狼队并行。`turn-status:253`、`server/voice-gate:29–52`、`server/turn-gate:18–105` 看 5 秒心跳、15 秒失联和时钟起点。`wolf-vote-handoff`、`server/wolf-action-deadline:80–125`、`server/wolf-chat-room:265、328、403` 检查平票意向、跨夜、归零拒绝与按原票结算。复核操作见 A、B。 |
| 7 | PASS | `handoff-history:13–86` 在 360×720 与 1280×800 核查折叠、恢复声音、跟随与翻阅。新增计数 1→2，笔记焦点、选区、外层偏移和草稿不动，回最新后提示清空。 |
| 8 | PASS | `handoff-history:90–168` 和 `voice-handoff:143–195、342–391` 核实本人查验经两次刷新仍可读、卡片内部可滚、公共区和自动朗读无查验。出局后停止当前及后续狼聊播报，主动查看仍可用。 |
| 9 | PASS | `hunter-handoff:7–136` 核对死讯、遗言、开枪、观战的焦点与请求顺序，仅发 SPEECH 和 HUNTER_SHOOT。`ticket-at-replay:8–52` 检查同局发言在唯一投票之前、票型与原话一致、能打开节点详情。 |

### 五维结论与非阻塞建议

| 维度 | 判断 | 核查与建议 |
|---|---|---|
| RFC 符合度 | PASS | `use-game-session.ts:86–139` 只在 FINISHED 或明确释放时转复盘。未发现超出批准范围的变更。保留先断网再提交的顺序回归。 |
| 规则遵循 | PASS | 服务端版本和本人投影仍决定交互，`ballot.ts:87–175` 保留起读顺序和版本下限。UI-6、RUL-15、22、23 相关时限通过。未新增引擎分支或改变 ARCH-11 裁决。 |
| 安全 | PASS | `games.ts:132–176` 仍按会话及观察者投影，`use-game-session.ts:58–74` 核实快照局号。未增加授权入口、原始状态渲染、密钥或日志通道。复盘 AI-5 及 FR-9 的数据来源未改动。继续保留跨局与非本人反例。 |
| 性能 | PASS | `use-game-session.ts:86–94、142–157` 沿用 150 ms 轮询和复盘在途去重。普通断线不发复盘，快照接管后停止轮询。本轮首屏预算通过。 |
| 可维护性 | PASS | 新错误分类集中在一个读取分支，补测起始加载、轮询和三类提交。建议将狼队待核对提示也关联本轮状态，见下。 |

**C-429 · 非阻塞**　`use-game-session.ts:99–100、135–137、320–332` 的狼队核对提示沿用普通错误的 3 秒保留时间。`NightAction.tsx:90–101、290–300` 已按新投影撤下重查按钮并正确显示是否确认，短时间内仍可同时看到「尚未核实狼队进度，请重新核对」。建议收到对应新投影就撤下这句待查提示，明确拒绝等错误继续按原时长展示。

P 未变异时执行 `node node_modules/vitest/vitest.mjs run --project client tests/client/h35-readback.test.tsx --reporter=verbose --maxWorkers=1`（临时脚本 `0012d0286320`），退出 0，`2 passed (2)`。种子 13 狼队暂选 2 号，先中断轮询，再丢确认响应和自动核对，主动重查分别取已确认及未确认投影。0、2850 ms 仍有旧提示，3150 ms 消失。已确认时显示「你已确认投 2 号，不能再改」，未确认时保留 2 号并允许确认。两例均只有一次写入、零复盘，未损失操作或改变锁票结果，故作为提示改进建议。无规格冲突或待裁决分支。

### 还原与收尾

按双副本规则省去第二次全量。F 始终未做探针，P 逐项恢复核验并复跑对应定向断言。上述三处受控摘要在收尾复核时仍一致。用 `git status --porcelain --untracked-files=all --ignored -z` 核实本轮依赖、缓存、构建、覆盖率和测试产物，F 为 52,229 项，P 为 51,806 项，清单摘要前缀分别为 `82f88bff78a67f59`、`9b2c8bdc467084d7`。最终脚本构建各 98 个 dist 文件，汇总相同。三个端口无监听。复核实际路径、Git 登记、普通状态和清单后，两个 `git worktree remove` 均退出 0。

Windows 各剩一个真实 node_modules，分别清点 354 个实目录、675 个指向内部的联接，零文件。独占日志与缓存共 33,054 个文件，仅两处 pnpm 项目联接，分别指向本轮 F 和 P。三个目录均已移入系统回收站并核实原位置及原路径消失。两份副本登记已撤，其他工作树保持原样。原件落笔前仍为待审版本且工作区和暂存区干净。本轮只追加评审及更新索引。

## Round 4 -- 2026-12-27

**Changes requested · High**。C-499 阻塞 AC-7。经引擎合法过麦后，竞选、普通发言和警长归票的跳过记录都可能从牌桌上消失。放弃遗言、复盘和免播处理正确。

本轮与 RFC-010 R23 同人同版，HEAD `c8e370c1bf17632783498bac5fd43f3003b37a00`。独立 D 级[共用实跑](REVIEW-RFC-010.md#第二十三轮共用实跑)、[逐项双向复核与变异](REVIEW-RFC-010.md#第二十三轮双向复核与变异)、[核验与收尾](REVIEW-RFC-010.md#第二十三轮核验与收尾)含范围、命令、环境、原始输出、未验证项、产品类型与不适用项。均为本人实跑，本版引用（仅 C 级）无。 写前 035 为 Implemented，前置 012、013、019、022、024、025、032、033 均 Reviewed，026 当时 Implemented。本轮 026 因独立问题退回，联动验收须在其返工后重核。R3 已关闭 C-428，C-429 为非阻塞，无上轮未结阻塞。核对 CR-032、完整交付及下游 036 的可见历史。

### 第四轮阻塞与复现

**C-499 · 合法过麦无处回查**。据 FR-54、F69、035 §2 第 3 项、AC-7 和 UI-8。两个探针只添加验证，产品代码原样，未注入服务器故障。

1. R23S。P 的 `tests/e2e/speech-source.spec.ts` 追加 R23S.fragment，`node node_modules/@playwright/test/cli.js test tests/e2e/speech-source.spec.ts -g R23S --workers=1`，端口 4875。seed 13 原夹具经引擎及投影产生的投票首帧由本机 HTTP 拦截返回。publicEvents 明确含 #46 的 9 号和 #49 的 3 号 SPEECH_SKIPPED。1280×800、360×720 两种宽度均在初次进入和刷新后关弹窗、展开记录。真实同文与系统代发可读，但发言行只有 #27、42、44、45、47、48、50、52，整个页面亦无跳过、过麦、弃权发言说明。八次应有一条均为零，退出 1，见 edge-R23S.log。
2. R23K。为排除另有事件面板展示，在 `tests/client/event-panel.test.tsx` 追加 R23K.fragment，按共用 client 命令 `-t R23K`。seed 13 首夜 5 号，4 号竞选、当选后指定 6 号先发言。主动跳过竞选 #27（4）、遗言 #37（5）、普通 #44（9）、#47（3）及警长归票 #50（4）。从 1 号投影取 buildPanelEntries 与 buildSpeechLines 合计，:1013 仅 #37 出现一次，余四条均为零，退出 1，见 adjacent-R23K.log。五条均未入播报队列，复盘每个对应序号均有跳过、弃权或放弃文案。
3. `src/client/speech-history.ts:29–31,86–106` 识别过麦以撤下残稿，未生成可查行。`src/client/components/EventPanel.tsx:200` 对遗言单独处理。`tests/client/speech-lines.test.ts:157–162` 只约束同序号残稿消失，未检查两个区域合计是否留下记录。建议在公开记录的合适位置按局号和事件序号保留一次中性说明，标出席位与阶段，无原话、无语音、无等待。合并快照和续传时去重，保留真实同文及残稿清理。测试可按两个区域合计断言，无须限定某个组件。

### 第四轮逐项验收

| AC | 本轮结果及退化断言 |
|---|---|
| 1 | 所测通过。voice-handoff:19–79、122、316、turn-status:155 检查真轮次、唯一播报者、余数、读屏与重放。voice-source:85、225、speech-lines:117–154、191–234、speech-source.spec:17、M08、16、19 验六阶段同文、来源、残稿及去重。主动过麦记录归 AC-7 |
| 2 | 通过。browsers.spec:244–245 调 ballot-handoff:14–166 核对手机与桌面的放逐、警长首投及重投、姓名正文、余数和三个按键，播完前请求为空。ballot-session:35、241 验资格 |
| 3 | 通过。voice-source:116、165、225、speech-source.spec:17、87、voice-handoff:198–259、playback-keys、voice-tts.spec、M16 验系统与存疑零预取、合成、朗读及等待，手动、静音、快进、失败回退与结果弹窗互不放宽 |
| 4 | 通过。ballot-refresh:53–78、ballot-session:35–90、ballot-gestures:44–103、ballot-handoff:85–166、browsers.spec:251、256 验最终目标、版本、私票、键盘重复、双击、连点和再次主动确认 |
| 5 | 通过。api:188–269、ballot-session:91–246、264–358、ballot-release、replay-release:119、173 验拒绝、丢响应、在途旧读、换轮换局、409 及释放。ballot-handoff:102–128 核对 503 后本人 5 号票、无错误重投或提前复盘 |
| 6 | 通过。voice.spec:185、211、turn-status:253、server/voice-gate、turn-gate、wolf-action-deadline:80–125、wolf-chat-room、wolf-vote-handoff 核对自曝、5 秒心跳、15 秒失联、平票与截止。相邻狼聊恢复另见 R22G/B/D/F 与 M01–06 |
| 7 | **失败 C-499**。handoff-history:13–86 验折叠、重开、跟随、新增条数、外层与笔记草稿不动。speech-lines:117–234、315、stream-recovery、M18–20 验刷新、补发、跨局隔离和残稿。R23S、K 证实公开过麦记录丢失 |
| 8 | 通过。handoff-history:90–168、voice-handoff:143、172、342、voice-source:295、348、M17、20 核对查验两次刷新、出局停播、授权查阅，私聊与无权告警不外放 |
| 9 | 通过。hunter-handoff:7–136 验死讯、遗言、开枪、观战的焦点和仅两次预期动作。ticket-at-replay:8–52 检查手机桌面发言后唯一投票、票型、原话与复盘详情 |

### 第四轮五维结论

| 维度 | 结论 | 依据及建议 |
|---|---|---|
| RFC 符合度 | FAIL | §2、AC-7，C-499。补可回查且不发声的跳过记录 |
| 规则 | FAIL | FR-54、F69 与 UI-8 所需的可读历史不完整。沿用引擎原事件和 project，不为跳过编台词 |
| 安全 | PASS | voice-source:295、348、M17、20 能捕获越权告警与异局内容。继续以本人投影为准 |
| 性能 | PASS | speech-source.spec:87、voice-source:116 核对零多余语音请求和无额外等待。首屏通过 |
| 可维护性 | NEEDS WORK | speech-lines:157–162 和 EventPanel:200 分别维护草稿、跳过。建议固化 R23K 合计断言及 R23S 两种宽度 |

**非阻塞与未验证**。建议在同一操作中对照历史、复盘与无播报，保留遗言对照。未启用付费语音，未做真实设备听感或多浏览器结论。R23S 用实际 Chrome 和引擎投影，网络为受控响应，不据此推断在线请求时序。

## Round 5 -- 2026-12-27

**Changes requested · Medium，流程阻塞 C-502**。过麦丢失 C-499 已关闭，035 自身无新增实现阻塞。直接前置 012、013、019、022、024、025、032、033 已 Reviewed。开始时 026 为 Implemented，本轮因 C-497 退至 Changes requested。按 AGENTS 硬规则 2、RFCS 的 C-229、241 先例，须在前置恢复有效后再签署 035。无须为 C-502 修改 035 产品代码。

同批 `f74288fea334fb53790bfb6cb30316a00e2687bd`，同一独立评审者亲跑。环境、两个副本、起止版本、产品类型与不适用项、命令及退出、日志和样本详见 [010 R24 共用实跑](REVIEW-RFC-010.md#第二十四轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十四轮反向验证)和[恢复与收尾](REVIEW-RFC-010.md#第二十四轮恢复与收尾)。按 D 级全部复跑，本版引用（仅 C 级）无。

### 第五轮双向验证与逐项验收

C-499 的两条失败路径均有反证。P 上 R23K 合计事件面板与历史列表，#27 竞选跳过、#37 放弃遗言、#44 和 #47 普通发言过麦、#50 警长归票过麦各一次，复盘有原记录，没有对应朗读。R23S 用真实 Chrome、引擎投影和受控响应。因过麦用独立样式，改以列表内的原序号找记录，断言仍检查席位、文案及次数。1280 与 360 初次和刷新均有 #46 的 9 号与 #49 的 3 号过麦，同文原话、代发和存疑各自保留。B6/7 撤销后再次缺行。固定测试 M06–08 能查出全丢、仅缺竞选、误增发言数。还原后专项和两条原样本均过。

| AC | 证据与结果 |
|---|---|
| 1 | 通过。voice-handoff:19–79/122/316、turn-status:155、voice-source:85/225、speech-lines:117–234、speech-source.spec:17 与 M17 核对真实轮次、唯一播报、余数、读屏、同文及去重 |
| 2 | 通过。browsers.spec:244–245、ballot-handoff:14–166、ballot-session:35/241 验手机和桌面放逐及警长首投、重投、三键与播完前请求为空 |
| 3 | 通过。voice-source:116/165/225、speech-source.spec:17/87、voice-handoff:198–259、playback-keys、voice-tts.spec、M17 核对来源限制、免预取与免等候、手动、静音、快进、失败回退和结果弹窗 |
| 4 | 通过。ballot-refresh:53–78、ballot-session:35–90、ballot-gestures:44–103、browsers.spec:251/256 验私票、最终目标、版本、键盘重复、双击和重新确认 |
| 5 | 通过。api:188–269、ballot-session:91–246/264–358、ballot-release、replay-release:119/173、ballot-handoff:102–128 验拒绝、丢响应、换局、在途旧读、409、释放和 503 后本人原票 |
| 6 | 通过。voice.spec:185/211、turn-status:253、voice-gate、turn-gate、wolf-action-deadline:80–125、wolf-chat-room、wolf-vote-handoff 验自曝、心跳、失联、平票与截止。旧 C-495/496 的额外样本见 §8.223，未用其代替此次套件 |
| 7 | 通过。上述两条原样本和 M06–08、B6/7，加 handoff-history:13–86、speech-lines:117–234/315、stream-recovery 验跟随、补发、刷新、草稿、外层位置及新发言计数 |
| 8 | 通过。handoff-history:90–168、voice-handoff:143/172/342、voice-source:295/348、M18 检查查验双刷新、出局停播和仅本人获授权的信息 |
| 9 | 通过。hunter-handoff:7–136 验死讯、遗言、开枪、观战焦点与两次动作。ticket-at-replay:8–52 对照两端唯一投票、票型、原话和详情 |

### 第五轮五维结论

| 维度 | 结论 | 依据与建议 |
|---|---|---|
| RFC 符合度 | PASS | 九项所测通过。FR-54、F69 要求的可读历史恢复 |
| 规则 | NEEDS WORK | UI-8 的过麦可查，C-502 唯一阻塞为直接前置状态 |
| 安全 | PASS | M18 捕获越权提示，记录仍须按本席投影 |
| 性能 | PASS | 免播样本无语音请求或多余等待，首屏达标 |
| 可维护性 | PASS | 专项区分发言条数与过麦记录，三种撤回均命中 |

**非阻塞与未验证**。建议保留跨面板总数与双宽度刷新对照。未启用云语音，未评估实际设备的听感及跨浏览器表现。

## Round 6 -- 2026-12-27

**Reviewed · Low**。C-502 已关闭。026 恢复有效，前置核验与交接、回执、历史回查均通过。未见需修改 035 实现的阻塞。

CR-032，待审 `dabbf02f5c73734d99e69c0ed37d0f1489f85755`。012、013、019、022、024、025、032、033 Reviewed，026 从 Implemented 经本轮 R15 到 Reviewed。末轮记录只处理前置，另追查手账调整与共享语音历史。

本人 D 级同版独立验证。见 010 [共用实跑](REVIEW-RFC-010.md#第二十五轮共用实跑)、[反向验证](REVIEW-RFC-010.md#第二十五轮反向验证)、[副本收尾](REVIEW-RFC-010.md#第二十五轮收尾)。**本版引用（仅 C 级）无**。下表均据本版断言和另列的探针。

**C-502 双向复核**。P 将唯一的 026 状态改为 Changes requested，035 在同一输入上明确拒绝，恢复后正常。实际 C-497 见 010 R25 的 R24B、M01/02 与 B1/2。023、014 并非 035 的直接前置。C-499 历史问题本轮另由 M06–08 检查。

### 本轮逐项验收

| AC | 断言与结果 |
|---|---|
| 1 | 通过。voice-handoff:19–79/122/316、turn-status:155、voice-source:85/225、speech-lines:117–234、speech-source.spec:17 验轮次、语音、剩余数、读屏和同文去重。M17。 |
| 2 | 通过。browsers.spec、ballot-handoff:14–166、ballot-session:35/241 覆盖手机与桌面四种表决，播放期间按键和点击无写入。 |
| 3 | 通过。voice-source:116/165/225、speech-source.spec:17/87、voice-handoff:198–259、playback-keys、voice-tts.spec 核对手动、静音、快进、失败与结果框先后。M17 验代发不入队。 |
| 4 | 通过。ballot-refresh:53–78、ballot-session:35–90、ballot-gestures:44–103 断言版本和私票匹配，双击与按住不多发。 |
| 5 | 通过。api:188–269、ballot-session:91–246/264–358、ballot-release、replay-release:119/173 复核断网、冲突、换局、过期读取及释放，原票不重投。 |
| 6 | 通过。voice.spec:185/211、turn-status:253、voice-gate、turn-gate、wolf-action-deadline:80–125、wolf-chat-room、wolf-vote-handoff 查自曝、失联、平票与截止。 |
| 7 | 通过。speech-skip:168–335、handoff-history:13–86、speech-lines:117–234/315、stream-recovery 验跳过、来源、断线恢复、历史跟随、草稿与外层位置。M06–08。 |
| 8 | 通过。handoff-history:90–168、voice-handoff:143/172/342、voice-source:295/348 和 M18 核对查验回读、出局停播、私密故障不外显。 |
| 9 | 通过。hunter-handoff:7–136 检查死亡、遗言、开枪及观战焦点。ticket-at-replay:8–52 比较双端票据和回查。 |

### 本轮五维核查

| 维度 | 判定及依据 |
|---|---|
| RFC | PASS。§2 与 AC-7 的过麦留行和发言计数已分离，保留刷新样本。 |
| RULES | PASS。D64、RUL-17 的到期行为不随语音延后。保留毫秒边界测试。 |
| 安全 | PASS。voice-source.ts:171 限定可见提醒，私票和观战仍按本人资格。 |
| 性能 | PASS。voice-source.ts:26 排除无须播报的记录，未增加交接等待。 |
| 可维护性 | PASS。speech-history.ts:105–106 与 SpeechFeed.tsx:98 各有反向检查。建议持续覆盖同号快照与流混排。 |

**未验证**。实体手机、真人听感与付费语音未测。D67 仅对本机 Chrome 结论负责。
