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
