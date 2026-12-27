# RFC-037 · 复盘关键时刻、事件归属与原话回查

**Features**: F71
**Depends on**: RFC-013, RFC-014, RFC-023, RFC-031, RFC-034
**Rules**: ARCH-1, ARCH-9, AI-5, SEC-5, SEC-6, DATA-1, DATA-3, UI-1, UI-2, UI-7, UI-8, A11Y-1, A11Y-2, A11Y-3, A11Y-4, A11Y-5, RUL-2, RUL-18, RUL-19, RUL-21, RUL-24, TEST-1, TEST-5
**Complexity**: Medium

> [CR-030 C3](../changes/CHANGE-REQUEST-030.md) · D66 · FR-56 · Should

## 1. 从一张票看回当时

九人翻牌后保留全员身份、完整时间线、原话和结构化动机对照。用现有手账式双栏，左侧在时间线上方另放关键时刻，右侧展示所选事实和视角。先纠正日期、署名，再增加快捷定位。使用现有配色与角色资源，独立于观星室改版。快捷入口只是原记录的引用。

## 2. 事件、投票与动机

- 公开记录从按序的可见事件重建日期。带日期的开始事件校准后续条目，首日竞选从第 1 天算，不把查看时的天数套给旧记录。复盘中分配身份标为开局，首个转换前的狼聊与准备按第 1 夜，首次进入该夜不得再加一次。从第 1 夜起算，只有经过白天再进入 `NIGHT_WOLF_CHAT` 才加一。`NIGHT_STARTED` 与同次转场只算一夜，`NIGHT_HUNTER_SHOOT` 不开启新夜。用 `DAY_STARTED.day`、竞选开始时的日数及有日期的入夜记录校准。仅局内可见记录缺少相位时按可见日期和昼夜边界归组，无法确定则标记时间未知。以实际天亮为界。天亮前的猎人开枪和连带事件仍属当夜，天亮后经遗言再开枪及连带事件仍属当天，不按相位名称中的 NIGHT 倒退。首日竞选按第 1 天展示。
- 终局快照的 `TimelineEntry` 沿用 RFC-014 §2.6 的来源和关联，另有可选的 `evidence`。共享类型和 `ReplaySnapshotSchema` 同步。按事件生成，旧快照无字段仍可解析。禁止从昵称、视角、台词内容或胜负猜作者与票权。保持现有路由、授权、序号、正文、完整动机列表与释放后重开路径，不增加局中私密字段、模型请求或日志。
- `evidence` 仅含下表白名单。字段名在前后端一致，枚举只用于判断，不直接展示。所有引用落在同一局。旧快照的 `speech` 标签本身不能证明是本人原话。无法可靠核实来源或关联矛盾时保留原文和可确定的信息，标「来源存疑」，隐藏无证据的署名、动机和跳转。

| 证据种类 | 来源与输出 |
| --- | --- |
| `speech` | 只收来源已核实、确属该席的非空 `SPEECH`、`SHERIFF_SPEECH`、`LAST_WORDS`。保留原作者 `seat`、原文 `text` 和可选 `thoughtSeq`。跳过、系统公告、系统代发和来源存疑的记录不生成原话 |
| `ballot` | 仅 `VOTE_REVEALED`。保存 `votes`，逐票含 `seat`、`target`（座号或 `abstain`）、有依据才有的整数 `halfVotes` 和可选 `thoughtSeq`。`sheriffSeat?` 为当时的座号或明确无警长的 `null`。首次平票转入公开 PK 时才带 `opensPk: true`。狼票和警长竞选不并入放逐 |
| `exile` | 仅限 `PLAYER_DIED` 的 `cause=lynch`。记录 `seat`，有唯一对应关系才带同日、同次、该放逐之前的最后一份放逐唱票 `ballotSeq` |
| `end` | `GAME_ENDED` 只附 `{kind: "end"}`。胜负与原因用既有 `snapshot.result` 和 `snapshot.winCondition` |

### 2.1 核实一次决定

- 证据以 `kind` 区分。座号取 1 至 9，引用为本局实际正整数序号。服务端按原事件和动作结果核对，`AI_THOUGHT.decisionSeq` 是这次决定落盘后的版本，即本次动作产生的最后一个事件序号，可能晚于发言或投票。审计尾部的 `DEGRADED` 和 `AI_THOUGHT` 不计入该版本。
- 从这个边界向前，只穿过这次决定直接生成的结算、唱票及阶段转换。以原动作前的阶段、同一席位、同次行动为准。三种原话对应 `decisionAction=SPEECH`，放逐每票须匹配本轮的 `VOTE_CAST` 和 `decisionAction=VOTE`，目标含弃权完全相同。不能跨过另一人的选择、另一轮、下一次决定或前一次审计。最后一票触发唱票和转场仍按投出时的阶段归属。
- 只有完整且唯一匹配、无降级、含非空 `reason` 的 AI 决策才把原 `thoughts[].seq` 填入 `thoughtSeq`。审计中若有对应降级、只有真人输入、必要字段缺失或归属不清，省略该引用。保留原动机列表，不把未配对条目贴成台词或系统公告的动机。
- 原话来源与有无动机分开核实。系统代发按原发言 `seq` 回查，标明系统代发并保留原短句，不进个人气泡或动机对照。真实同文和离线脚本的实际发言仍按原作者显示，缺理由不影响已核实的原话。主动过麦保留跳过事实。合法默认票保留实际票型和票权，不挂个人动机。

### 2.2 票权与跳转

- `votes` 保留原顺序、原目标。`countedVotes` 必须与每张原票按投票人和目标一一对应，且与投票时的 `sheriffSeat` 相符。只有这时整组票可带 `halfVotes`（警长 3、其他 2），以整数汇总，弃权保留但不加分。缺任一依据、重复或矛盾时整组只列原票并说明无法核验票权，不显示推测的警长或加权结果。
- 首轮唱票后转到 `DAY_PK_SPEECH` 才有 `opensPk`。放逐关联需同轮 `VOTE_REVEALED → PHASE_CHANGED(to=DAY_LYNCH) → PLAYER_DIED(cause=lynch)`，中间允许审计尾部，不要求序号相邻，不得跨入下轮唱票、换日或无关死因。无确定链路保留放逐事实，省略 `ballotSeq`。
- 关键时刻按原序号排序。首次放逐指向首个 `exile`，平票再发言指向对应的 `ballot`，终局指向 `end`。默认优先首次放逐，其次首次平票，再其次终局，无证据保留原时间线入口。投票前的原话取同日该轮唱票之前最近的、按 §2 核实为本人原话的 `SPEECH`。首投限本轮 `DAY_SPEECH` 及 `DAY_SHERIFF_FINAL_SPEECH`，重投只回到本次 `DAY_PK_SPEECH`。不跨轮找竞选、遗言或狼聊。没有原话不显示该跳转。

### 2.3 首屏与返回

- 首次进入，有对应唱票时优先展示上述同轮范围内最近的有效发言与动机对照。没有时取全局按序第一条有效原话配对，独立标明它的日期、阶段与作者，明确为另一段回顾，不暗示与所选结果有关。两者都不改变选中节点或视角。若无配对，展示对应唱票，或独立标注的首份实际放逐唱票，无票则展示原终局事实与缺失说明。点击具体条目后只展示该条证据，不拿首屏示例代替。
- 看谁的视角与事件作者分离。视角查询按当前节点截断，无节点沿用末条兜底，旧请求迟到不得覆盖新选择。完整时间线保持原序号、顺序、数量和逐条正文。视角只影响观察者和推理筛选，独立回顾不能混入当时视角。拷问入口复用同一面板，返回原入口、节点、筛选和位置。手机保留原标签切换，优先展示对照或真实结果，收起装饰。
- 释放局请求视角返回 410 时，显示该视角已不可用并保留已有快照。重开先取当前局模式，释放后取 `snapshot.aiMode`。两者均缺失则明确报错，不自动选模式或建局。

## 3. 验收标准

1. **历史日期**。第一天竞选在第二夜仍为第一天。首次转换前的夜聊和准备标第 1 夜，天亮、后续两夜和首夜无发言时均无错位，开局保持独立标签。局内公开记录不增加私密事件。天亮前开枪与天亮后说完遗言再开枪分别属于当夜、当天，含连带事件。
2. **兼容与来源**。共享类型、解析与终局快照满足 §2 的四类可选证据。真实有序事件可生成并验证引用，旧快照仍可看时间线，重开和查视角依 §2.3 处理。失配引用不展示虚构内容。局中与跨会话权限不变，禁止序列化完整状态。
3. **署名**。点 4 号再点 2 号时「身份分配完成」、死亡、票型、跳过和结束公告都不进入任何人的原话气泡。切换到他人发言时显示真实作者和原文，筛选只改变观察者。
4. **动机**。同一席位多次发言、末位投票跨多个事件、投票重投、真人、降级与缺字段逐一核对。仅同次、同人、同动作且目标相符的唯一结构化 `reason` 可作对照。缺少时明示，不能拿另一段理由补齐。含有效配对时首屏无需打开抽屉即可见对照。
5. **关键时刻**。按 §2 首选顺序定位。放逐、平票、无放逐、自曝结束与缺记录时均有可用的完整时间线。点击关键时刻、票型和投票前原话能看到正确条目并能返回，重投不会跳到首投之前。
6. **票型可核查**。2、9 号投给 3 号共 2 票，警长 4 号投给 9 号为 1.5 票。按原始票、折算票和当时警徽展示，弃权不加分，平票不判放逐。不能用终局警长、票数排名或整局结果推测出局原因。缺票权依据只列原始票并注明。
7. **视角与拷问**。切人、切节点、快速往返和乱序响应均保持完整时间线的数量、顺序、序号和文本。全局仅一个拷问面板。点入口即看见可操作区域并聚焦，返回同一条目、位置与筛选。不重复启动、发声或提交。无入口资格时不显示。
8. **终局路径**。360×720 与 1280×800 从谢幕进入复盘，保留身份、时间线、对照和再次开局。键盘可达、无整页横滚、无正文被截断，抽屉关闭焦点归还。离线局无虚构独白，前后台切换不重复提问。
9. **系统代发与旧局**。同席不同轮次出现相同短句，代发后转场再记降级。首屏、独立回顾、投前回查和手选节点都不能把代发或来源存疑的旧 `speech` 当成原话或个人动机。原序号处仍能查到短句及来源说明。首投末条为代发时回查同轮最近的真实发言，重投只有代发和过麦时无原话入口。另验真实同文、离线无理由、默认票和释放后的旧快照，按 §2.1 保留已核实的事实。

## 4. 验证边界

按同名测试小节先做跨日与同席反例，再验证真实生成的快照和浏览器路径。复用现有拷问语音替身。无外部依赖、引擎规则或计费方式变化。卡片构图和索引算法由实施者选择。

## 5. Implementation Notes

> [CR-032 C1](../changes/CHANGE-REQUEST-032.md)（D68）使本规格置为 `Spec changed`。新增 AC-9，按可信来源筛选原话和动机，对无法核实的旧记录保留原文与提示。可用带原事件来源的样本和旧快照对照。以下为此前版本的实现和验证记录。

### 5.1 范围与批准

CR-030 第三项（D66、C-309）。2026-12-21 在直接前置 013、014、023、031、034 均为 Reviewed 后，产品负责人批准先纠正日期和署名，再补票型、原话与拷问返回，缺少依据时明示。位置用节点序号、选中视角、标签、列表滚动和触发按钮共同保存。没有更改引擎、模型请求、局中可见范围或对局时限。

### 5.2 验收记录

| AC | 实现和实测 |
|---|---|
| 1 | 公开面板按可见日期和昼夜边界校准，缺失日期有提示。终局以实际天亮和换夜推进，开局、首夜、准备、竞选、天亮前后开枪、遗言、连带出局及次夜分别对照。缺少前序记录的旧推理显示“时间未知”。 |
| 2 | 共享类型与校验按事件种类只接受可选白名单。用真实终局日志逐项比对四种证据，检查进行中、其他会话、释放局的视角和缺模式重开。局中视图未增加终局字段。释放后已有有效快照可读，停止重复查询。 |
| 3 | 只有非空原话提供署名。4 号、2 号来回筛选后，系统公告、跳过、票型与出局都保持原样，5 号的原话仍是 5 号所说。移除了靠台词格式或观察者猜作者的路径。 |
| 4 | 先以原动作和决定版本划定范围，再核实阶段、席位、动作、目标、唯一性和降级状态。验证连续发言、竞选、遗言、重投及末位触发转场。只取结构化 reason，未配对的已有推理保留在列表。展开降级说明时按原记录区分短句和默认动作，另补 C-317 的字段解析、缺字段及展开回归。 |
| 5 | 优先首次放逐、首次进入 PK 的唱票、终局。逐级打开票型、归票或 PK 发言，再返回同一序号、列表位置与焦点。缺事件、跨日、重投全跳过时不串轮。有独立对照时明示日期和作者，不改变当前节点。 |
| 6 | 原票和折算逐人逐目标核对。2、9 号投 3 号合计 4 个半票单位，警长 4 号投 9 号计 3 个半票单位，弃权不计分。重复、缺票权、警徽矛盾时仅列原票。放逐只认对应死亡事件。 |
| 7 | 快速切人、切节点及乱序成功或失败均核对实际查询截止序号。保留完整时间线。菜单与快捷入口进入同一拷问面板并聚焦，回到原来筛选和位置，检查无资格、重复发声与请求次数。 |
| 8 | 在构建产物上验证 360×720 与 1280×800 的谢幕、身份、手机标签、完整时间线、对照、长文首尾、键盘、拷问往返和重开。离线局显示已有事实。 |

### 5.3 文件清单（FILES CHANGED）

分支 `codex/rfc-037-replay-evidence`，基线 `28cf103`。快照的日期、证据、审计配对和时间线分别拆出，复盘页将导航、拷问状态和详情拆开。旧快照无需迁移。若以后增加动作或阶段，需先提供同次决定的例证，再扩充允许穿过的事件序列。

- `src/client/api.ts`、`src/client/components/EventPanel.tsx`、`src/client/components/PostmortemPanel.tsx`、`src/client/components/ReplayDrawer.tsx`、`src/client/components/ReplayFocus.tsx`、`src/client/components/ReplayInspector.tsx`、`src/client/components/ReplayMoments.tsx`、`src/client/components/ReplayPostmortemBar.tsx`、`src/client/components/ReplayShell.tsx`、`src/client/components/ThoughtCompareCard.tsx`、`src/client/components/Timeline.tsx`、`src/client/pages/ReplayPage.tsx`、`src/client/replay-evidence.ts`、`src/client/replay-helpers.ts`、`src/client/styles/global.css`、`src/client/styles/replay-drawer.css`、`src/client/styles/replay-moments.css`、`src/client/styles/replay.css`、`src/client/use-game-session.ts`、`src/client/use-replay-navigation.ts`、`src/client/use-replay-postmortem.ts`
- `src/server/replay/calendar.ts`、`src/server/replay/decisions.ts`、`src/server/replay/evidence.ts`、`src/server/replay/snapshot.ts`、`src/server/replay/timeline.ts`
- `src/shared/replay-schema.ts`、`src/shared/replay.ts`
- `tests/client/curtain-call.test.tsx`、`tests/client/event-panel.test.tsx`、`tests/client/postmortem-voice.test.tsx`、`tests/client/replay-evidence.test.tsx`、`tests/client/replay-i18n.test.tsx`、`tests/client/replay-ownership.test.tsx`、`tests/client/replay-release.test.tsx`、`tests/client/replay.test.tsx`
- `tests/e2e/game.spec.ts`、`tests/e2e/postmortem.spec.ts`、`tests/e2e/replay.spec.ts`
- `tests/server/replay-chronology.test.ts`、`tests/server/replay-contract.test.ts`、`tests/server/replay-evidence.test.ts`、`tests/server/replay-thoughts.test.ts`、`tests/server/replay.test.ts`
- `tests/shared/schemas.test.ts`
- `tests/fixtures/finished-replay.ts`
- `RFCS.md`、`RFCs/RFC-037-replay-evidence-and-navigation.md`、`TEST-STRATEGY.md`

### 5.4 验证（2026-12-21，Windows）

先做日期、署名、选择归属、页面回查、过期请求、停轮询与降级的失败用例，再修复。首次全量检查发现身份词表与存储扫描失败，已统一使用 ROLE_LABELS 和本次快照的局部序号索引，保留检查不变。首轮浏览器 33/34，旧身份断言先匹配隐藏时间线的“查验 5 号”。现限定在身份抽屉核对 1 至 9 号，关闭后验证焦点、默认详情和手动切换时间线，保留原横滚和重开断言。

隔离工作树在 `28cf103` 应用实现差异，逐文件核对。首轮撤掉原话的同日限制时测试未失败，补上中间记录缺失的跨天用例。又验证旧推理若早于可见记录，不能套用第一条的日期。第二份副本在 700 个文件一致后实跑 190 项，逐一撤掉票权目标核对、投票动机目标核对、降级原字段、默认动作说明、展开说明、同日限制及未知日期保护，7 次都触发对应断言，按原字节恢复后再过 190 项。

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint        eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  158 passed (158)
      Tests  1538 passed (1538)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1125/1165 (96.56%)   branches 884/996 (88.75%)
pnpm build   client ✓ built in 215ms   server ✓ built in 100ms
pnpm test:perf   3 passed (3.7s)
pnpm test:e2e   34 passed (4.5m)
  game.spec.ts 360px 身份、时间线与重开 12.1s
  postmortem.spec.ts 赛后拷问 12.9s
  replay.spec.ts 双端复盘 14.2s
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)  (In progress)
node scripts/trace-check.mjs .   0 failure(s), 16 warning(s)  (Implemented，新增等待独立评审一项)
```

浏览器为 Chromium、Firefox、WebKit。与优化前同一组 34 个测试名称和项目，原八个加速用例合计 67.0 秒。模型响应、拷问和专项语音使用项目既有替身。未调用付费服务，未用实体手机或系统读屏器。

### 5.5 第一轮返工（2026-12-21，Windows）

产品负责人批准恢复同局复盘、保留旧日期、修正动机的配对及显示，核对不会重复请求。依据 §2、F71、FR-12、FR-22、UI-7、UI-8 与第一轮 C-319 至 C-323。先在 `a227777` 补原验收的反例，再改实现。保留引擎规则、观察范围、结构化 reason 来源和模型调用次数。

| 验收 | 修复与验证 |
|---|---|
| 1 | 公开面板、局中记录与复盘按同一条旧公告中的明确日期标注，保留遗言开始与入夜原日次。无依据时显示时间未知。旧样本在修复前丢日期，另有重复首夜。 |
| 2 | 局中画面错过终局时，410 后仅同局有效终局快照接管。覆盖先前 200 迟到、异局、无记录、仍保有终局视图、已释放和模式重开。修复前旧牌桌反复查询，或误用他局。 |
| 3 | 保留原作者、公开事件及独立动机。主时间线、对照与展开说明区分发言、投票和其他操作的降级，不把默认操作写成台词。 |
| 4 | 实跑种子 20261117，2 号已投的 #110 和理由 #111 后，1 号再次提交被拒 #112。修复前唱票 #126 丢引用，未重复提交的 #125 有引用。现核对两组均能回查，拒绝无新动机。另测其他席位降级、单次遗言转场、同日不同轮、次日、目标不符、降级在动机之前。跨轮、自曝等仍切断关联。 |
| 5 | 128 字原话在 360×720 的初始对照曾把理由首行推到屏外。只在初始长对照提供三行预览，键盘可展开、收起，逐条回查保持全文。检查首行相交、命中及正文首尾。 |
| 6 | 延续原票、半票权重与放逐原证据测试。核对先后两次警徽归属，分别拒绝互相矛盾的目标或重投动机。 |
| 7 | 区分过期 410 与当前请求自报的错误序号。重跑拷问往返、切人、位置与音频次数，对照旧请求不能覆盖新结果。 |
| 8 | 构建产物按 360×720、1280×800 分别直达和恢复复盘，验证局中轮询和流已停止、快照只取一次、长原话与理由同时可读、重开无残留。 |

独立临时工作树按暂存内容校验 716 个文件。12 次故意破坏均触发目标断言，包含首评未拦截的 M13、M14、M15、M17、M18，另有拒绝清空票箱、跨日、降级、错过终局、迟到响应、旧日期与长原话。每次按原字节恢复，恢复后重跑定向 215 项、复盘 E2E 2 项（24.1 秒）和完整单元、组件、元测试。

```text
pnpm typecheck / pnpm lint / pnpm format:check   exit 0
pnpm test   163 files 1580 passed + 9 files 70 passed
coverage-summary.json   lines 1126/1165 (96.65%)   branches 886/996 (88.95%)
pnpm build   client 197ms   server 80ms
pnpm test:perf   3 passed (4.0s)
pnpm test:e2e   36 passed (4.9m)
  replay.spec.ts   谢幕与双栏 15.9s   释放局与长发言 6.7s
node scripts/verify-skills.mjs   21
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)  (In progress)
```

原 34 项浏览器项目、名称与相对顺序不变，另有牌桌状态和本轮释放局各一项。八项加速用例合计 61.5 秒。三种浏览器沿用已有模型及语音替身，未接付费服务、实体设备或系统读屏器。

#### 本轮文件清单（FILES CHANGED）

- `src/client/app-helpers.ts`、`src/client/components/EventPanel.tsx`、`src/client/components/ReplayFocus.tsx`、`src/client/components/ThoughtCompareCard.tsx`、`src/client/event-date.ts`、`src/client/replay-evidence.ts`、`src/client/replay-labels.ts`、`src/client/styles/replay-moments.css`、`src/client/use-game-session.ts`
- `src/server/replay/calendar.ts`、`src/server/replay/decisions.ts`、`src/server/replay/evidence.ts`、`src/server/replay/timeline.ts`
- `src/shared/action-schemas.ts`、`src/shared/replay.ts`、`src/shared/schemas.ts`
- `tests/client/event-panel.test.tsx`、`tests/client/postmortem-voice.test.tsx`、`tests/client/replay-evidence.test.tsx`、`tests/client/replay-integrity.test.tsx`、`tests/client/replay-release.test.tsx`、`tests/client/replay.test.tsx`
- `tests/e2e/replay.spec.ts`
- `tests/server/replay-evidence.test.ts`、`tests/server/replay-production.test.ts`、`tests/server/replay-thoughts.test.ts`、`tests/server/replay.test.ts`
- `tests/fixtures/finished-replay.ts`、`tests/fixtures/replay-view.ts`
- `tests/helpers/postmortem-audio.ts`
- `RFCS.md`、`RFCs/RFC-037-replay-evidence-and-navigation.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-037.md`

### 5.6 第二轮返工（2026-12-21，Windows）

分支 `codex/rfc-037-replay-evidence`。按产品负责人批准的范围处理 C-321、C-329 至 C-331，包括本人首夜私聊、进入复盘的阅读位置和新唱票文案。引擎、事件、可见范围、计票与模型调用不变。沿用 §5.2、§5.5 的重投、原话配对、旧局释放及跨会话检查。

| 验收 | 复现与验证 |
|---|---|
| 1 | 种子 20261117，用 2 号狼在真实对局发出第一句。公开事件 0 条，仅本人可见投影中的狼队记录 #2。修复前局内为「时间未知」，同局复盘为第 1 夜。修复后界面与时间线均为第 1 夜。只在首个已知边界之前查找狼聊和准备，记录序号紧随开局、仍在首日或后续首个白天能证明首日时才校准。另验次夜、带日期公告和缺失早期边界的旧局片段，缺依据仍显示「时间未知」。 |
| 2、3、4 | 发言的合法直接转场由共享只读表提供，两端自行查表。保留引用核验、目标和阶段限制、重复拒绝和跨日反例。视角切换不冒充发言人。重跑共享解析、服务端和客户端兼容性测试。 |
| 4、5、7、8 | 只在明确收起谢幕后定位。读到详情时聚焦并按卡片实际高度给理由留空间。若重看前选中时间线，焦点归还可见的时间线页签，保留原列表位置，不滚到当前选中行。拷问、逐级返回、切换视角和后台恢复不重新触发定位。 |
| 6 | 真实屠城局 0 次拒绝。#53 选出 4 号，#81 其票按 1.5 票折算。#88 撕徽后，#131、#166 都写「当时无警长」。旧快照中「本局无警长」正文原样读取。 |

**浏览器复现**。360×720 滚动 850 像素点按钮中心，旧版 Firefox 与 WebKit 把两段首行都留在视口上方，Chrome 焦点回到网页。终局独立回顾还有 83 次脚本用量和换行标题，旧版 Chrome 即使在顶部也只能看到理由首行中的 14 像素。新的浏览器用例在修复前三引擎均失败，修复后覆盖鼠标进入、按键重看和时间线保位。用真实结算的两份释放快照复测，三引擎 360×720 与 1280×800 共 18 次进入后，直接检查文字首行和中心命中，焦点均在节点详情。独立回顾的手机理由首行分别为 y=682–701、682–701、683–702。保留双端长发言展开首末行、同局请求计数、拷问返回和重开测试。

**反向验证**。隔离副本核对 723 个文件。逐项撤除首夜校准、把残缺记录全归首夜、恢复旧唱票、去掉详情焦点、忽略用量与标题实际高度、继承谢幕滚动量、重置时间线列表。七项分别导致目标测试失败，每次均核对原始文件摘要。恢复后复跑 94 项及三浏览器专项，全部通过。

#### FILES CHANGED

- `src/client/app-helpers.ts`、`src/client/event-date.ts`、`src/client/pages/ReplayPage.tsx`、`src/client/replay-evidence.ts`、`src/client/use-replay-navigation.ts`
- `src/server/replay/decisions.ts`、`src/server/replay/timeline.ts`
- `src/shared/replay.ts`
- `tests/client/curtain-call.test.tsx`、`tests/client/event-panel.test.tsx`
- `tests/e2e/browsers.spec.ts`、`tests/e2e/replay-readability.ts`、`tests/e2e/replay.spec.ts`
- `tests/server/replay-live.test.ts`
- `tests/fixtures/finished-replay.ts`
- `RFCS.md`、`RFCs/RFC-037-replay-evidence-and-navigation.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-037.md`

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1597 passed (1597)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 188ms
✓ built in 80ms
pnpm test:perf   3 passed (3.5s)
pnpm test:e2e tests/e2e/browsers.spec.ts --grep RFC-037   3 passed (14.6s)
pnpm test:e2e   40 passed (5.0m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 67.7 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### 5.7 第三轮返工（2026-12-21，Windows）

分支 `codex/rfc-037-replay-evidence`。产品负责人批准修复 C-335、C-336，保留选中节点、可见性和缺失提示。没有新增接口或数据。C-337 涉及前序决策重试和审计，属于独立的编排层问题。依 AI-5 不从文本或其他行动借用理由。

| 验收 | 修复与验证 |
|---|---|
| 4、5 | 首屏先查本轮发言配对，没有则查全局最早有效配对，再按 §2.3 查票和终局。卡片标题和原话取同一来源，动机仍用该条经核验的引用。首屏选中节点与另一段回顾各自署名。首个配对恰好是当前节点时无需再标另一段。主动选择后只读选中节点。 |
| 7、8 | 点击身份、视角或推理时显式聚焦本次触发按钮，沿用抽屉的焦点循环和正常关闭归还。选择一条可跳转推理时由目标节点接收焦点，不回到菜单。保留视角、拷问和谢幕位置检查。 |
| 1 至 3、6 | 复跑 §5.5、§5.6 的日期、旧记录、事件归属、释放局、合法视角和票权测试。未改投影、计票和快照。 |

按第三轮证据从实际生成的释放快照截取到 #64，保留或移去 #65。改前两组都选中 5 号，回顾写 2 号、正文却为 5 号。原版抽屉 54 组中 WebKit 两个尺寸鼠标打开的 12 组关闭后焦点均掉到页面主体。另撤销首夜归属时原回归 3 项中 2 项失败，恢复后 3 项通过。新增回归首跑错误配对 2 项失败，补无可用动机和同条配对后共 5 项失败。浏览器首跑 WebKit 失败，Chrome 和 Firefox 通过。

修复后在 360×720 和 1280×800 上用三种浏览器逐个打开三个抽屉。键盘打开后按 Escape，鼠标或触屏打开后分别用 Escape 和关闭按钮，共 90 次均回到原按钮。6 次在推理内点发言均由目标详情接收焦点。手机上逐个核对 #64 仍选中，独立回顾取 #37 和 #38 的 2 号原话及动机。重新选 #64 后只显示 5 号自己的内容，缺 #65 时明确缺少动机，两组共 6 次通过。

隔离副本逐文件核对 723 个文件。分别破坏配对优先级、首份有效记录、理由、标题、同条判断、主动选择、无配对唱票、推理跳转和 WebKit 入口聚焦，9 项均触发对应断言，逐次核对字节还原。前后均通过 46 项和三种浏览器的谢幕路径（26.8 / 22.3 秒）。后续并入 012 的遗言保护，再执行下列全量检查。

#### 本轮文件清单（FILES CHANGED）

- `src/client/components/ReplayFocus.tsx`、`src/client/pages/ReplayPage.tsx`、`src/client/replay-evidence.ts`
- `tests/client/replay-evidence.test.tsx`、`tests/client/replay-integrity.test.tsx`
- `tests/e2e/replay-readability.ts`
- `RFCS.md`、`RFCs/RFC-037-replay-evidence-and-navigation.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-037.md`

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1610 passed (1610)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 339ms
✓ built in 111ms
pnpm test:perf   3 passed (6.8s)
pnpm exec vitest run (4 个复盘文件)   46 passed (46)
pnpm test:e2e tests/e2e/browsers.spec.ts --grep 谢幕   3 passed (22.3s)
pnpm test:e2e   43 passed (5.3m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 64.9 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### 5.8 第四轮返工（2026-12-22，Windows）

分支 `codex/rfc-037-replay-evidence`。依已批准的 C-343、C-344 为复盘抽屉接入现有弹层输入保护。保留遮罩关闭、主动重开和推理跳到原话时的焦点处理。没有更改证据生成、权限、动机、局号、请求协议和模式选择。

| 验收 | 修复和复查 |
|---|---|
| 3 至 5 | 选中 5 号而首屏回顾 2 号的旧快照，先读回顾卡内可见的 2 号及无障碍名称，按选中条目后再读 5 号。保留有、无末次动机两组和原有标题、内容、选择断言。 |
| 7、8 | 360×720、1280×800 从已释放局的真实快照进入完整复盘。在遮罩下重开按钮的中心分别单击、双击和连续触屏。关闭后核对同点命中、原入口焦点、原地址和零请求。然后主动键盘或鼠标重开，截获建局和开局各一次，并等到新局顶栏出现、复盘菜单消失且没有错误。身份、视角、推理各验持续回车、松开重按、Escape。规则内的拷问、跳转、正文定位和不重复启动检查沿用。 |
| 1、2、6 | 复跑前三轮涉及的日期、旧记录、释放、查视角、拷问、唱票和隐私边界，保留 C-337 的缺失说明，不为缺记录的原因补写推理。 |

旧版独立诊断中，12 次双击或连续触摸均误发建局和开局请求，18 次按住回车均重开抽屉，6 次单击正常。新增的六项三引擎测试修复前均失败。接入现有弹层保护后六项均通过。另对原 36 条路径复测，所有路径保持当前局、抽屉已关、无重开请求。诊断中建局请求使用测试替身，未发起真实付费调用。

在隔离副本把回顾卡改用已选条目的座位、单改内部可见作者、单改无障碍名称，三次分别都让有无末次动机两组失败。撤回抽屉的弹层标识后，Chrome 两项都失败。逐项还原并核对字节，前后各通过 14 项组件检查和 2 项浏览器检查。

#### 新局首次读取

第一次合并界面修复后的专项 6/6（30.0 秒）。全量 54/55（7.1 分钟）。Firefox 在手机主动重开后，开始切换桌面尺寸时超时，页面显示正在发牌和 JSON 解析出错。此前测试收到新局地址即继续，新局 GET 替身只回 204。补充新牌桌断言后，该替身在 Firefox 确实无法显示顶栏。无法仅凭当时的快照判定浏览器切换尺寸超时的唯一原因。

改用另一局启动前的真实投影响应 GET，核对创建的局号、启动请求、地址、顶栏、原菜单消失和无错误后才切换视口。未调高超时，未增加重试，保留各次操作及零误发断言。Firefox 原路径连跑 3/3（25.7 秒），三引擎专项 6/6（33.0 秒）。简化地址读取后再次在隔离副本比对 727 个文件。移除弹层标识，两项 Chrome 操作都失败。只撤掉新局的投影数据，主动重开时的牌桌可见检查失败。逐次恢复，前后各 2 项通过。

#### 本轮文件清单（FILES CHANGED）

- `src/client/components/ReplayDrawer.tsx`
- `tests/client/replay-integrity.test.tsx`
- `tests/e2e/browsers.spec.ts`、`tests/e2e/replay-gestures.ts`
- `RFCS.md`、`RFCs/RFC-037-replay-evidence-and-navigation.md`、`TEST-STRATEGY.md`、`reviews/REVIEW-RFC-037.md`

#### VERIFICATION

```text
pnpm typecheck   tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit   exit 0
pnpm lint   eslint .   exit 0
pnpm format:check   All matched files use Prettier code style!
pnpm test
 Test Files  166 passed (166)
      Tests  1613 passed (1613)
 Test Files  9 passed (9)
      Tests  70 passed (70)
coverage-summary.json   lines 1129/1165 (96.9%)   branches 890/996 (89.35%)
pnpm build
✓ built in 255ms
✓ built in 122ms
pnpm test:perf   3 passed (4.8s)
pnpm test:e2e tests/e2e/browsers.spec.ts --grep 复盘抽屉   6 passed (32.2s)
pnpm test:e2e   55 passed (5.9m)
node scripts/verify-skills.mjs   OK：21 个固化技能与 lock 一致
node scripts/trace-check.mjs .   0 failure(s), 15 warning(s)   (In progress)
```

原有三引擎 34 项的标题和相对顺序均保留，八项已提速用例合计 62.1 秒。未调用付费模型或生产云语音。未在实体手机、真实 Safari、系统读屏和真人听感环境验证。

### CR-032 · 投票前的原话与个人动机（2026-12-27）

AC-9 与 D68。首屏、独立回顾、手选、时间线和投前回查统一核实作者、阶段、来源和降级指针。只有明确的自主发言才会进入原话气泡。缺来源或有矛盾的旧记录仍能按原序号查看，标明存疑。离线原话缺理由仍有作者。实际补票保留票型与票权，同轮同席有系统补票时不能挂个人理由。保留原动机列表和切换视角的权限。

`replay-integrity.test.tsx` 的旧快照与 `replay-evidence.test.ts` 的跨轮同文分别检查不可认领与可核实的记录。新增组件回归 9 项在旧实现全败，修复后全过。旧正例明确补上本人来源，保留无来源与同序号故障反例。谢幕测试同步核实有无来源时的高光。Chrome 在 1280×800 和 360×720 验首投回查 #6、重投无原话入口、逐条查阅与返回。旧版未能定位 5 号，修复后通过。隔离联合测试 1231 项、Chrome 10 项通过，以下为开发分支合并后的整套结果。

`pnpm verify` 通过。客户端 725、单元 2008、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

本轮分支 `codex/five-role-playtest-plan` 的改动文件如下。

- `src/client/components/ReplayFocus.tsx`
- `src/client/components/ReplayInspector.tsx`
- `src/client/components/Timeline.tsx`
- `src/client/replay-evidence.ts`
- `src/client/replay-helpers.ts`
- `tests/client/replay-evidence.test.tsx`
- `tests/client/replay-integrity.test.tsx`
- `tests/client/replay-ownership.test.tsx`
- `tests/client/replay.test.tsx`
- `tests/fixtures/replay-view.ts`
- `tests/server/replay-evidence.test.ts`
- `tests/client/replay-source.test.tsx`
- `tests/e2e/replay.spec.ts`
- `tests/e2e/replay-source.ts`
- `tests/client/curtain-call.test.tsx`

### CR-032 · 同一条发言的署名、原句和动机（2026-12-27）

C-503、504。复用共享原话判定，首屏、投前回查、手选、时间线和动机均检查整行与结构化席位、正文、阶段是否相符。只有代发、过麦或无法核实的记录时，明确说明本轮投前无可核实的原话，不借用首投之前的发言。直接查看仍有原序号和原文。保留有清楚来源且引用公告的完整发言。修正三份旧测试中竞选发言和遗言的合成标题，与实际时间线一致，保留原断言。

上轮 R25M 旧版 2 败 2 过，修复后 4 项全过。新增组件反例原版两项失败、真实同文对照通过，修复后三项通过。重投前只有过麦和代发的 Chrome 双尺寸旧版缺说明，补充断言后通过。隔离联合实跑 106 文件 1272 项、三套类型及 Chrome 9 项通过。分支全套结果如下。

`pnpm verify` 通过。客户端 728、单元 2022、工程 124、首屏 3、Chrome 164 全部通过。引擎行覆盖 97.16%，分支 90.06%。`pnpm selfplay --games=10 --seed=42` 离线十局各有且仅有一次 GAME_ENDED。技能和追踪检查另行核对。

本次分支 `codex/five-role-playtest-plan` 涉及以下文件。

- `src/client/components/ReplayFocus.tsx`
- `src/client/replay-evidence.ts`
- `tests/client/replay-evidence.test.tsx`
- `tests/client/replay-integrity.test.tsx`
- `tests/client/replay-source.test.tsx`
- `tests/e2e/replay-source.ts`
- `tests/client/replay-contradiction.test.tsx`

### CR-032 · 首夜遗言后未开枪的时间线（2026-12-27）

C-506 的展示与原动作使用同一归档阶段。首夜遗言后 9 号超时没有开枪，进入定序后才写入的说明与原动作同为第 1 天。保留天亮前的记录和缺失提示。第七轮 R26H 用 React 实际渲染五组对局，核对三个存储状态下两行的日期、标签和动作类别。上游 014 和 023 验收后复跑复盘专项。无额外界面改动，完整验证及文件见 014 本轮记录。

### CR-032 · 默认记录随原操作显示（2026-12-27）

C-505。旧档首夜不用药仍列在第 1 夜，定序补位不挂在发言阶段。R27V 通过会话鉴权读取旧档，用 React 核对主文和详情，同一组亦检查无会话的请求被拒。R27D 对照十个种子各两种超时。另核对连续超时、次夜开枪前的用药及跨夜狼聊。实际时间线与详情沿用原组件。014、023 验收后复跑同版复盘专项，文件与全套结果见 014 本轮记录。

### CR-032 · 恢复独立理由后的用药时点（2026-12-27）

C-505。第九轮 R32 取本版 R28 的实际授权 GET 响应，在 360×720、1280×800 的 Chrome 中从旧局进入谢幕及完整复盘，以 Enter 展开故障详情。上一席有理由、无理由及定序三组均保留原昼夜。主文和展开说明都显示默认动作及未知原因，页面没有横向溢出，六项通过。014、023 验收后同版复验复盘专项。文件及完整验证见 014 本轮记录。

### CR-032 · 旧局回看与拷问使用同一真人席（2026-12-27）

C-508。沿用 014 的读取修复。第十轮 R37 通过同会话 GET 核对原始时间线和发言、票型动机，确认错填不再隐藏 2 号的有效理由，真人不认领伪造动机。原档不变。只缺快照座号也可凭本局记录恢复本人入口。

R38 在 1280×800 的 Chrome 用 410 和本版合成 GET 响应进入谢幕、完整复盘和赛后拷问。旧版错填会发送 1 号 questions 并切到 2 号。修复后正确、缺失和错填三种均显示「轮到 1 号」，初始提问请求均为零。拷问接口用替身拦截，未实际发送到模型。023 验收后再验 225 项通过。完整验证见 014 同轮。
