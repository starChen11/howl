# RFC-036 · 樱花观星室、角色舞台与手账 · 独立评审

## Round 1 -- 2026-12-23

**Changes requested · 总体风险 High**。Chrome 137 项回归和性能、构建、类型、静态检查全部通过，C-429 经正向与反向验证关闭。追加实测发现身份卡能盖住仍可用键盘提交的操作，猎人读手账时可能错过开枪时限，另有原话无法完整阅读和确认按钮尺寸不足，共四项阻塞。退回阶段 7，验收依据已有明确规定，无需新增产品裁决。

### 范围与独立性

全新评审上下文，未参与实现，未接收实现对话。原件 `C:/Users/10713/OneDrive/Desktop/antigravity-project/howl`，`codex/rfc-036-observatory`，基线 `e93d11ae63e36c1d95fcc3682c7d6d6c39d30fe1`，待审 `849c4d81aa9390d8c62e20e2125ed52fa321be1c`。首轮完整评审，无前轮阻塞。`git status --short --branch --untracked-files=all` 仅有 `## codex/rfc-036-observatory...origin/codex/rfc-036-observatory`。`git diff --name-status` 和 `git diff --stat` 对比两提交，`73 files changed, 6766 insertions(+), 1183 deletions(-)`，与 Implementation Notes 清单相符。`git diff --check` 对同一范围退出 0。

核对 §2 状态 `Implemented`，§3 与 RFC 抬头直接前置 012、013、016、028、032、033、034、035 均 `Reviewed`。按 PRD 产品类型游戏和 Web 应用、D65 / D67、FR-9 / FR-55、F40 / F62 / F69 / F70、RULES v1.22、036 §2 至 §4、测试计划 036 十行检查。沿用 C-307、308、310、311、313、426 的既有边界。保留上一轮原始条目，通过 RFCS §8.199 登记此次结果。三角色样板独立脚本、素材复用和局部滚动均在设计权限内。对折叠身份卡的测试调整仍须满足焦点可见，见 C-433。

### 阻塞项和复核方法

下列为独立 Chrome 实测。脚本只在探针副本暂存。除特别说明外，夹具经引擎合法操作及 `project` 生成本人可见帧，仅把视图放到读取当前局的路由。记录动作请求，未调用付费服务。路径相对仓库根目录。

#### C-433 · High · 展开身份卡后，焦点可落入视线外并提交决定

- **复现**。568×320，用 `tests/e2e/action-keys.ts` 的 `openDecision(page, 'vote')`。点 `.status__id-btn`，确认 `.idcard` 得焦。连续按 Tab 10 次，经过收起、阶段提示、投 3 至 9 号，落在「弃权」。5、6、9 号和弃权被遮挡。弃权的 `x=470.796875 y=199.28125 width=74 height=44`，横纵各取 10%、50%、90%，`elementFromPoint` 九点全部落在 `.app__side`。此时 Enter，身份卡仍在，可见区域没有弃权焦点，但已捕获一条 `{type:'VOTE',target:'abstain',seat:1}`。同一尺寸两次复现。
- **扩大检查**。720×360 弃权同样 9 点全被盖住，360×420 中心被盖。568×320 换成 `last-words`，空草稿下 Tab 3 次到「发表遗言」，Enter 发出 `SPEECH_SKIP`。换成 `shoot`，Tab 11 次到「不开枪」，Enter 发出无目标的 `HUNTER_SHOOT`。两按钮亦 9 点全被盖。360×420 遗言输入框也可被挡。1366×768 的记录、收起记录、公开发言和狼队讨论存在遮挡焦点。对照组先按 Escape 收起，再 Tab 到弃权，九点均命中按钮，按 Enter 前零请求，之后恰一票。
- **原因与处理**。`src/client/App.tsx:298–312` 的同级操作区仍可聚焦，`src/client/styles/observatory.css:219–245` 将侧卡绝对定位盖在其上，`src/client/use-mobile-identity.ts:15–31` 只处理打开等焦点切换。违反 AC-8 的焦点清楚与键盘操作要求、UI-7。身份卡可继续是非阻塞层。焦点离开卡片时及时收起，或隔离被挡控件并提供可见返回路径。正反 Tab、Escape、Enter 均须检查实际焦点命中与请求数，不应暂停计时。现有开卡后先收起再操作的路径漏掉这一组合。

#### C-430 · High · 手账打开时，已轮到猎人开枪却只显示「等待」

- **实局**。360×720，`openWithShortNarration(page, '/?seed=2')`，用 `waitForDawn` 经过竞选，点「知道了」。1 号猎人输入遗言「我先走一步」，展开记录、切笔记、输入「先整理笔记」。保持手账展开等测试环境遗言时限结束。`.shoot` 已挂载，笔记仍得焦，牌桌处于 `inert`，顶栏只报「第 1 夜 / 夜晚 / 等待 / 还剩 120 秒」。收起才看到开枪操作。玩家按「等待」继续记笔记可能耗尽决策时间。
- **对照**。`openDecision(page, 'last-words')` 后 `show('shoot')` 亦为「等待 / 还剩 18 秒」，动作列表 `[]`。`sheriffSignupTrace({seed:13,killTarget:5})`，令 1 号上警、发言、选择不退水、跳过遗言。分别投影其 `sheriff-signup`、`sheriff-withdraw`、`sheriff-order`，本人的有效按钮存在，顶栏阶段会变，行动提示仍为「等待」。正常投票交接则显示「请投票」。
- **原因与处理**。`src/client/board-presentation.ts:51–58,110–123` 的无播报提示覆盖选票与部分夜间操作，`src/client/components/StatusBar.tsx:81–90,120` 在没有发言人时回落「等待」。小屏 `src/client/styles/observatory-compact.css:242–245` 隐去技能行，`src/client/components/Journal.tsx:78–84` 使背景不可操作。违反 §2.2、AC-4/6、UI-6。按 RUL-19 的先遗言后开枪顺序，直接用本人投影和当前可操作状态显示决定，核查移交警徽等同类路径。保留已提交、旁观、播报与结果阻塞分支，不推测他人角色，不抢焦点、不重计时。将 `observatory-journal.spec.ts:191` 的投票测试扩到上述切换。

#### C-431 · High · 矮屏从票型跳回原话后，正文显示不下一行

- **复现**。`tests/fixtures/observatory.ts` 的 `observatoryRound(13,false)` 从 `round.vote` 起依次用各存活席位 `round.cast({type:'VOTE',seat,target:seat===4?2:4,ts:400+seat})` 至白天遗言。本人 1 号可看狼队频道。360×320、减少动态效果，关闭结果，展开记录 → 票型 → End → 查看原话。实测 `.feed__list` 的 `[clientHeight,scrollHeight,scrollTop,高亮正文高度]` 为 `[15,470,439,20]`。虽然高亮节点满足 `toBeVisible()`，按 End 后仓库 `readableLine(page,'any')` 和 `'last'` 均为 `false`。
- **对照**。390×320 同为 15px、读不到完整一行。360×356、568×320、360×720 可用高度分别 51、96、385px，末行均可读。`tests/e2e/observatory-journal.spec.ts:252` 已测矮屏切换频道，缺少带「返回」的跳转态。
- **原因与处理**。`src/client/components/Journal.tsx:246–256`、`src/client/styles/journal.css:61–65,102–104,257–262`、`journal-compact.css:51–69` 的返回行和频道行各占 44px，挤占发言列表。违反 §2.2、AC-4/8、UI-7。重排导航或令局部容器滚动，给目标全文至少保留一整行，保留频道、返回入口和原票型位置，验证初始目标和滚至末行均能阅读。

#### C-432 · Medium · 狼票确认触控区小于明确的 44×44 下限

- **复现**。`tests/fixtures/night.ts` 取 `nightTrace(13)`，`step(state,{type:'WOLF_VOTE',seat:1,target:2,confirmed:false,ts:state.seq+1})`。合并事件投影 `observer:1,pending:'wolf-vote'`，余时 19/20。关闭结果后检查可用的「确认」。`getBoundingClientRect()` 在 360×720、390×844、1366×768 均为 `55.453125×34.8125` CSS px，720×360 为 `42.890625×34`。中心可命中，宽高未同时达标。候选、菜单、记录作对照满足下限。
- **相邻操作**。沿用 C-430 警长投影，360×720 的上警和退水决定高 34.8125px，定序选项高 38.03125px。`src/client/components/SheriffPanel.tsx:54,114,201`，应一并检查这些直接提交决定的控件。
- **原因与处理**。`src/client/components/NightAction.tsx:332–345` 狼票确认在 `.night__buttons` 外，`src/client/styles/observatory-night.css:46–51` 的最小尺寸选择器遗漏了它，基础尺寸见 `controls.css:237–240`、`short-table.css:245–249`。仅狼票确认就已违反 AC-8。给关键确认与候选统一应用 44×44 最小命中区，拥挤时允许局部滚动，并复查中心实点。`voice.spec.ts` 验证狼票是否启用，`observatory-night.spec.ts:60` 验证查验候选，均未量这颗确认按钮。

### 逐项验收及退化信号

以下文件在 `tests/client/`、`tests/e2e/`，证据来自本轮全量和隔离补测。标为失败的项目中也保留通过的子路径。

| AC | 结论 | 哪条断言会抓住退化，与未覆盖的组合 |
|---|---|---|
| 1 | 通过 | `observatory.spec.ts:139–215` 在三角色 × 三视口 × 两长度检查头像条与脸部位置、唯一原话、长句两行及 End 到末尾。播完前无投票与弃权，之后 7 个候选。点 3 改 8 均为零请求，具名确认后只产生本人投 8 的一票，版本和私有回执匹配。M-7 见下。 |
| 2 | 通过 | `home.spec.ts` 五视口检查初始位置与中心点、首焦点、禁用说明和重试。`home-entry`、`ux-fixes-home` 检查首页零请求、读取模式后无代选、会话→建局→启动顺序、屠边与屠城载荷、连点次数、失败停止及已知局号复用。变异 M2。 |
| 3 | 通过，身份卡遮挡另见 AC-8 | `observatory-journal.spec.ts:63–179` 在 1024/1366 检查分栏、公开票型跳转、舞台唯一原话、历史高亮和返回、刷新和换局。请求内容不得含笔记。`event-panel` 和 `journal` 检查警徽、竞选、遗言、无锚点禁用、菜单和手账共用草稿与存储异常。变异 M4。 |
| 4 | 失败 | `observatory-seats.spec.ts:100–170` 在 360 键盘与 390 触摸检查 72px、整席数、跳过两次跟随、恢复到当前与 1024 全席。`game.spec.ts:69`、`observatory-journal.spec.ts:191–251` 覆盖 1023 单列、三宽度无整页横滚、交接不抢焦点、计时递减且仅一次 ready、原选中席回焦。`seat-follow:114` 检查无发言人。变异 M5。未见把静音切换和无公开发言者连起来的席位浏览器断言。C-430、431。 |
| 5 | 常规路径通过，叠卡提交失败见 C-433 | `previous-speech` 检查同轮、跨日、跳过、无上一句及私聊。`observatory-speech.spec.ts:109–188` 对四种发言检查引导不代填，299 个 🌸、临时转写不入稿、最终加「好」共 300 字。125% 与 720×360、360×420 草稿不丢，主动 Enter 前零请求、之后一次 SPEECH。`voice-input` 组件与 Chrome 验证录音替身。变异 M3。 |
| 6 | 部分失败 | `observatory-night.spec.ts:15` 三视口核对 3 号首夜八目标两行、8 号选中和具名确认。`observatory`、`target-picker` 组件检查删目标后无旧确认、女巫用药与放弃分离。`wolf-vote-handoff` 与 `voice.spec.ts` 检查讨论、票面、确认和核对后状态。变异 M1、M6。猎人提示 C-430，狼票尺寸 C-432。 |
| 7 | 通过 | `characters:55–56` 固种子换人和身份比对分配，`expression` 检查公开表情，`seat-follow:146` 检查警徽、自曝、遗言、观战文字。`target-picker` 检查选中不代提交和独立放弃入口。昼夜分层另见 M-7。 |
| 8 | 失败 | `a11y`、`game-layout.ts:290–321`、`text-contrast.ts` 检查键盘与实际底面上的 4.5∶1 采样。`home`、`observatory`、`observatory-night` 查常规入座、日间操作、查验的尺寸与中心命中，辅以键盘、关闭和减弱动态路径。不能推出所有控件和叠层达标。C-431 至 433。 |
| 9 | 通过 | `tests/perf/first-paint.spec.ts:45` 五轮中位数门槛 2 秒，`home.spec.ts` 查首屏 API 和角色图，`observatory.spec.ts:223` 分别阻断场景、头像和立绘后仍按号投票。`tests/security/voice-pack-isolation.test.ts` 查声线包隔离，`home-entry`、`browsers`、`voice` 查失败与降级提示。资产复算见五维检查。 |
| 10 | 通过 | `observatory-match.spec.ts:49` 两端同用种子 13 验证上警、冻结恢复不改草稿和请求数、补听前零候选、提交仅 SPEECH 再 VOTE、放逐结果和终局翻牌。同类操作与版本组合不重复。`journal`、`status`、`result-batches` 分查思考、状态与结算。配套 Chrome 回归见下表。 |

**M-7**。全量副本 `test-results` 有 80 张自然视口 PNG。星璃 13、绯樱 37、薄荷 77，360×720、390×844、1366×768，短句和 300 字共 18 组，每组都有 `01-归票`、`02-开始投票`、`03-选中三号`。人工抽看三人手机与桌面、长短句和交接帧。第 1 天 4 号归票，1 号本人，5 号出局，播报受控，选 3 号时尚未投出。脸、视线与表情可辨，长文有两行以上，结束后同区换成投票，勾选对象明确。入座月狼徽、弧窗、望远镜、覆牌与昼夜呼应，首夜 3 号选 8 号为两行候选、金色勾选。缺图仍可按号操作。发丝放大偏软，无需为此阻塞。这里保留截图条件、清单和观察，未把评审临时截图加入原件。

### 独立实跑与输入校验

两次 `git worktree add --detach "<路径>" 849c4d81aa9390d8c62e20e2125ed52fa321be1c`，均退出 0。F 为 `C:/Users/10713/AppData/Local/Temp/howl-R36-849c4d8-6ecad-f`，P 为同级 `howl-R36-849c4d8-6ecad-p`。初次沙箱 Git 访问临时目录因 `dubious ownership` 失败，换经授权的工作树所属用户复查成功，未改全局 Git 配置。无补丁、未跟踪输入、环境文件或旧构建产物。`git worktree list --porcelain` 核对两处 detached。

全量前和所有探针恢复后、落盘前，原件、F、P 的 HEAD 均为上述待审值，`git status --short --untracked-files=all` 均为空，814 个受控文件的下列 SHA-256 在三处前后一致，包含二进制、配置及锁文件。

```text
git ls-files -z 路径按原序以 LF 连接      088f02d252f7ab3093db7d3225d7272fc5ea1244677b21ec7e6451dc8e71d0d3
路径 + 空格 + 文件原始字节 SHA-256 按 LF 连接  1938095f641106a1c6f0487ff35d86dd366e95abde2f0e4b14574fc538a59cba
git ls-files -s -z 原始输出                  9bc5586f8b765646b56258d79fc531f5f14f43d8c8f283bf029750abaa0a16ee
pnpm-lock.yaml                              69c467b75540f09170f03189264c7747e5cd4ecef28f2ee0ad5fccef7d916e34
```

Windows，Node v22.24.0，pnpm 10.33.0，本机 Google Chrome 159.0.8154.113，`HOWL_PYTHON` 指向 CPython 3.12.16，PATH 优先 `howl-026-av-9.0.2-b449`。两处各运行 `pnpm install --frozen-lockfile` 退出 0，`Packages: +281`、`reused 281, downloaded 0`。相同配置，浏览器测试受控语音和本地脚本 AI，`E2E_PORT/PERF_PORT` 分别 44553/44554 与 44555/44556。临时文件在各自 `node_modules/.reviewtmp`，依赖、测试缓存、dist、截图和对局数据各在本工作树，顺序运行。

**F 独立全量**。先执行下文的六文件定向组，退出 0，53/53。随后执行 `pnpm verify`，未筛选用例，仅滤 Node 环境代理警告，退出 0。摘录本轮原始输出。

```text
Test Files  61 passed (61)
Tests  615 passed (615)
[meta] lint 退出码 0，用时 4954ms
[meta] format:check 退出码 0，用时 5691ms
All matched files use Prettier code style!
[meta] typecheck 退出码 0，用时 11459ms
[meta] unit 退出码 0，用时 13154ms
Test Files  122 passed (122)
Tests  1219 passed (1219)
Branches     : 89.35% ( 890/996 )
Lines        : 96.9% ( 1129/1165 )
[meta] build 退出码 0，用时 1027ms
[meta] dist sha256 ed9f281edc55aefdf311cd0440eef3cdac6494c676c9dfeae8381e27cc821287
Test Files  12 passed (12)
Tests  90 passed (90)
[verify] pnpm test · 73.5s · 0
Running 3 tests using 1 worker
ok 3 [perf] › tests\perf\first-paint.spec.ts:45:1 › AC-5 · 首屏可交互 ≤ 2 秒（冷启动 5 次中位数） (779ms)
3 passed (3.6s)
[verify] pnpm exec playwright test -c playwright.perf.config.ts · 4.3s · 0
Running 137 tests using 2 workers, shuffle seed 42
ok 136 [chromium] › tests\e2e\observatory-match.spec.ts:49:3 › 观星室 · 从入座到谢幕 · 1366 (5.3s)
ok 137 [chromium] › tests\e2e\observatory-match.spec.ts:49:3 › 观星室 · 从入座到谢幕 · 360 (5.3s)
137 passed (2.4m)
[verify] pnpm test:e2e · 145.0s · 0
```

引擎覆盖率为分支 89.35%、行 96.90%。779ms 是该用例耗时，输出未打印冷启动中位数。全量 Chrome 无跳过。另在 P 恢复后用 `pnpm exec playwright test --list` 退出 0，`Total: 137 tests in 16 files`，逐文件对照全量执行范围。

| Chrome 文件（省略 `tests/e2e/` 与 `.spec.ts`） | 通过 | 文件 | 通过 |
|---|---:|---|---:|
| browsers | 57 | game | 21 |
| home | 7 | observatory-journal | 6 |
| observatory-match | 2 | observatory-night | 3 |
| observatory-seats | 2 | observatory-speech | 4 |
| observatory | 21 | postmortem | 1 |
| replay | 2 | result-batches | 1 |
| status | 1 | voice-input | 1 |
| voice-tts | 2 | voice | 6 |

### 反向验证和恢复

按 `SUBAGENT-REVIEW.md` §3 双副本规则。F 完成上述全量后不做探针。P 独立先跑以下整组，全部变异恢复后同命令再跑。两次退出 0，均为 `Test Files  6 passed (6)`、`Tests  53 passed (53)`。

```text
pnpm exec vitest run --project client tests/client/home-entry.test.tsx tests/client/previous-speech.test.tsx tests/client/seat-follow.test.tsx tests/client/journal.test.tsx tests/client/observatory.test.tsx tests/client/wolf-vote-handoff.test.tsx
```

每条先备份字节并核对锚点唯一，替换后回读全文并查 `git diff --stat`，均仅目标文件一行增删。运行 `pnpm exec vitest run --project client tests/client/<测试名>.test.tsx`，输出只截取失败、断言和计数行，无用例名过滤。下表每条均命中预期行为断言、退出 1。每次用原字节还原并校验完整 SHA-256，通过后才进入下一条。表中摘要为前 12 位。

| 变异及位置（相对 `src/client/`） | 原值与恢复值 → 变异值 | 测试名、预期退化和实际结果 |
|---|---|---|
| M1 `use-game-session.ts:137` 从 `reportError('尚未核实狼队进度，请重新核对。', wolves.turn.key)` 去掉第二参数 | `421E13F2D819 → 5677CC595DF4` | `wolf-vote-handoff:255` 旧警告残留，1/15 失败，`expected <p class="app__error" role="alert"></p> to be null` |
| M2 `pages/Home.tsx:121` 在 `setModes(info)` 前插入 `setSelected('model')` | `D4334C3AB11A → D2D7FFF1FB79` | `home-entry:49` 自动选中模型，1/6 失败，`expected true to be false` |
| M3 `previous-speech.ts:81` 删日期条件 `date.day !== day` | `E74E0C98BA94 → 1261C4942EAD` | `previous-speech:42` 跨日误取上一句，1/6 失败，`expected { seq: 3, seat: 6, text: '我投 2 号。' } to be null` |
| M4 `components/Journal.tsx:89` 只保留 `VOTE_REVEALED` | `3F52873D1D59 → 9B68EB346E5D` | `journal:65` 警长票型入口丢失，1/15 失败，`Unable to find an accessible element with the role "button" and name /查看原话/` |
| M5 `use-seat-follow.ts:24` 从早退条件移除 `manual` | `F813F4368589 → F7C2B2B7349A` | `seat-follow` 键盘 End、鼠标、键盘和触摸翻看均被拉回，4/9 失败，`expected 312 to be 558` |
| M6 `components/NightAction.tsx:110` 失效目标清理改为 `if (false) setPickedTarget(null)` | `73BE0767FFDD → 32D5714D3CF9` | `observatory:49` 候选移除后仍有 8 号，1/2 失败，`expected <button type="button" …(1)></button> to be null` |

**C-429 关闭**。`wolf-vote-handoff.test.tsx:241–257` 实跑断线、旧响应、重新核对，重查前有警告，之后选中 3 号、警告消失、没有请求复盘且仅提交一次。M1 撤回对应修复确实在清除警告处失败，恢复后再次通过。035 的这条非阻塞建议已满足。

**追加观察**。P 按四组临时脚本运行 `pnpm exec playwright test tests/e2e/r36-review.spec.ts --workers=1`，分别为手账交接和票型、尺寸和矮屏、身份卡遍历、相邻动作及正常收起对照。依次 `4 passed (14.8s)`、`3 passed (8.6s)`、`5 passed (26.0s)`、`7 passed (9.5s)`，均退出 0。脚本断言场景已到达，测量并输出实际行为。四个阻塞依据上文实测读数和拦截到的请求，不能将脚本运行成功等同于行为合格。各次按路径和摘要核对后撤回临时脚本。无隔离外注入。两份副本同一输入、全量先行、定向正反验证和三处复核均满足，按双副本条款省去第二次全量。

### 五维结论与边界

| 维度 | 结论 | 依据及处理建议 |
|---|---|---|
| RFC 符合性 | FAIL | §2.2、AC-4/6/8 的 C-430 至 433。优先修复盲按和错过行动，再逐一补齐短屏与尺寸回归。首页请求顺序和投影接口沿用既有契约。 |
| RULES | FAIL | `StatusBar.tsx:85–89` 待行动显示等待，`Journal.tsx:246–256` 与 `observatory.css:219–245` 有可见性缺口。按 UI-6、UI-7 与 AC-8 统一处理真实可操作状态和可见焦点。未改引擎，未新增未裁决规则分支。 |
| 安全与视野 | PASS | `previous-speech.ts:81` 过滤非本轮记录，`Journal.tsx:89` 只筛公开票型。结合发言、事件、狼队私有回执和笔记的测试，未见增加私有视图、模型上下文、错误日志或密钥路径。保留 React 文本渲染和既有服务端校验，补提示时仅用本人投影。 |
| 性能与预算 | PASS | `first-paint.spec.ts:45` 门槛通过。复算 9 张头像最大 7614 字节，36 张半身含表情最大 33830 字节。`rg` 查 `@font-face` 和远程 URL，`src/client/styles` 所查两类均无外部字体引用，依赖与锁无差异。建议保留同一资产预算。 |
| 可维护性 | NEEDS WORK | `observatory-journal.spec.ts:191,252`、`observatory-night.spec.ts:60` 与 `observatory.test.tsx:12` 分别覆盖单操作，交叉状态仍有缺口。把本人可行动提示和关键按钮最小尺寸集中维护，扩充含覆盖层的焦点、实际文字行和命中断言。 |

**非阻塞建议**。把静音后无公开发言人的浏览器席位停留、1023px 下的席位几何与页面滚动放进同一条路径，补强现有组件与分散浏览器断言。视觉上发丝边缘柔和可留后续观察。

**未验证**。M-3 真读屏听感、M-6 手持设备系统键盘与真实麦克风未实测，影响 AC-5/8 的设备体验判断。未推断外部模型、付费配音质量或其他浏览器结果，D67 只验本机 Google Chrome。**不适用**。无原生客户端、商店安装、手柄、独立帧率指标、登录、数据库或新网络接口，未作对应检查。此次没有引擎或对局编排改动，036 未要求另跑无界面自对局，已实跑双端脚本整局。
