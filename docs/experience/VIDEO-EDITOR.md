# 由 Agent 主导制作一局视频

对局、复盘问答和评奖都由当局参赛者完成。Agent 负责选片、[逐句逻辑审片](#agent-逻辑审片)、听校和定剪。剧场仍支持直接播放和导出自动剪辑。下面的命令用于本地制作副本，不访问浏览器的私人片库。项目和素材保存在 `reports/productions/<项目名>/`，仓库不包含影片、录音或私有剪辑单。

## 先判断这一局值得剪什么

1. 先看公开发言。试着用一句话问出观众愿意思考的问题。找出直接冲突和原话，确认对话发生的先后。不要先看结局再用底牌倒推“伏笔”。没选到好主线就留下素材，允许这一局不出正片。
2. 听实际混音后的台词，分别核对中文、日语、语气与座号。截取要在停顿处起落，保留足以理解下一句的前提。剪掉上下文后如果使人物立场反转，放弃这个切点。开场给观众留下问题，先不剪入裁决和结果。
3. 再看揭晓后的九组问答。选出能追问关键动作、回应片头争议的四组。保留问答配对和现场顺序。不要用赛后解释替换当时的心声。原版保留全部问答。比赛投票、责任票和 MVP 票都不能改。
4. 用目标视角试看片头、转折、揭晓和获奖感言。先看字幕是否来得及读，换人有没有截尾，再检查片头和正片之间有没有泄露隐藏信息。最终复核 MP4，不以网页静帧代替播放。不要把脚本检查通过写成观众认可。

## 录制新项目

从项目根目录执行。下列示例用 `sample` 演示项目名，使用小写英文、数字或连字符，集号从 01 起。每个项目和集号只录一次。已有目录会阻止新开局，后续工作都复用该局。不要删除原局重抽结果。离线演示不消耗模型或配音，只供验证流程。

```powershell
node --import tsx scripts/episode/record.ts --project=sample --episode=01 --demo
node --import tsx scripts/episode/export.ts --project=sample --episode=01 --draft original strategy suspense story
node --import tsx scripts/episode/screening.ts --project=sample --episode=01 --draft --stories
```

真实录制前核对用户已授权的模型、局数、套餐及火山用量。每局在常规复盘后另有九次 MVP 票选和每位获奖者各一次感言请求。启用配音后，合格感言各录一条。额外补录会消耗配音额度。指定模型不可用时停下排查，不能自行切到收费替代渠道。

真实项目以 `show` 为例。首发九家先按[兼容接入清单](VIDEO-OPENAI.md)配置，在仓库根执行下列命令生成字幕版选角单。此命令不调用模型或配音，不覆盖旧单。

```powershell
node --import tsx scripts/episode/record.ts --project=show --episode=01 --plan
```

先审阅 `reports/productions/show/episode-01-cast.json`。内容为 [StudioRequest](../../src/shared/studio.ts) 中的 `mode` 和 `source`。不填 `id`、`previewFirst` 或密钥。自定义选项使用服务器生成的公开标识，更换地址或型号后重新选角。可在其他阵容中使用本机目录的 `{provider,model,effort}` 或已授权的 `"deepseek"`。每人一款。九家中文阵容用 `voice=false`，旧阵容需要同时做日语配音时用 `voice=true`。浏览器中的分段配音仍只适用于旧阵容。

**以下命令会实际开局并消耗模型用量。** 只有确认已获得本局授权且核对了选角单才运行。

```powershell
node --env-file-if-exists=.env --import tsx scripts/episode/record.ts --project=show --episode=01 --models
```

录制结果保存在 `episode-01-check/` 下。阶段中断时保留最近成功保存的比赛或复盘，不自动重开。仅用 OpenAI 兼容接口的字幕局另存本局的 `recording.json`，逐步保存引擎接受的决定和校验后的赛后结果。文件含未公开的身份信息和结构化心声，和 `film.json` 一样只供本机制作，不能分享。端点和密钥不写入，选角单只记公开型号、分组和渠道标识。

若命令已退出并报告中断，先消除中断原因。在本局剩余授权内执行以下命令。已完成或正在录制时不得续录。选角或胜负模式已变更时也会拒绝。保持原项目、集号、席位和种子，重放已确认动作时不请求模型，从首个缺失步骤开始发新请求。个别请求若在供应商收到后、结果落盘前意外中止，可能已收费。异常断电留下 `recording.lock` 时先核实其中的进程是否仍在运行，禁止并行录制。常驻会话、网页剧场、配音任务不支持这条续录命令。

```powershell
node --import tsx scripts/episode/record.ts --project=show --episode=01 --resume
```

### 指定狼队的主题局

若本期选题已指定三位狼人，在首次 `--models` 时附加 `--wolves`，代替上面的普通开局命令。同一项目、集号只选一种开局。示例假定第 02 集的九家中文字幕选角单已经核准。

```powershell
node --env-file-if-exists=.env --import tsx scripts/episode/record.ts --project=show --episode=02 --models --wolves=GPT,Claude,Gemini
```

[开局脚本](../../scripts/episode/wolf-team.ts)在本机随机取满足这三个狼位的发牌种子，不筛选座号、其余身份、对战表现或胜负。名单用三个不同的家族名，不写入选角单、往事和赛前提示。六位好人收到各自正常的身份信息，三位狼人按规则知道队友。发言、夜间商量、独立投票、复盘和获奖感言由参赛模型给出。续录只用原项目、集号和 `--resume`，不能再次指定阵营。Windows 同步目录短暂占用存档时，只重试替换同一份文件。

在成片片头向观众交代指定阵营的前提。悬疑版不说出三位名字，结算时揭晓。想先听夜间计划，再对照白天实际打法，可从同一剪辑单另出[狼队视角](#狼队视角)。

## 选片和剪辑单

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --sheet
node --import tsx scripts/episode/export.ts --project=show --episode=01 --listen=1,2
node --import tsx scripts/episode/export.ts --project=show --episode=01 --questions
```

全自定义接口的字幕局已存下比赛、还在复盘时，就可以用 `--sheet` 选公开发言、用 `--opening` 看开场。此时暂不读 `--questions`，完整导出等录制状态为 `ready`。后续阶段沿用已经落盘的镜头标识。

`episode-01-check/editor/public.json` 只列可用的白天发言。按 `line` 序号选听，`line-1.wav` 等文件采用成片实际对白时间轴，包含调速和静音处理。最后一条命令另存 `review.json` 和 `speeches.json`，含赛后信息，不能带到局内画面。

把选择写入同目录的 `edit.json`。下表对应[剪辑单校验](../../scripts/episode/editor.ts)，仅填需要调整的项目。

| 字段 | 内容 |
|---|---|
| `version` | 固定为 1 |
| `opening` | B、C 两版共用的预告段落，按对局顺序排列。字幕原片每段填 `marker`、`text`、`subtitle: true`，一条公开发言最多取一段，沿用发言卡自动计算阅读时间。有声原片每段含 `marker`、`text`、`from`、`to` 和 `seconds`。从公开表复制原句标识和连续的中文字串。起止秒取试听 WAV 的实际切点，镜头秒数须覆盖原声及 0.18 秒起音余量 |
| `story` | 单人版的 `character` 和独立 `opening`，其中必须有主角本人的公开发言。封面、片名和收尾选用主角与片头中首位与她同场发言的角色，只有主角发言时仅展示她本人 |
| `interviews` | 四个不同问题的 `marker`。若没有主角的问题，单人版沿用以她为主的问答选择 |
| `feature` | 悬疑和全知博弈共用的节目卡。两位主角用公开发言 `leads` 的两个标识确定。用 `title`、`hook`、`outro` 设片名、问题和收尾。用 `pause` 的 `before`、`title`、`question` 指定在哪次公开发言前留出判断时间。悬疑版揭晓后直接进入问答。旧单的 `replay` 可省略，保留时只指定全知版局内心声的位置。题签不能剧透或代角色说话 |
| `notes` | 每项用 `at` 指向发言、`label` 标注前情、`quotes` 放一至两条更早的白天原话或已公布的单票。每条填 `marker` 和 `text`。引用票型时使用投票公告的标识和完整的 `7→6` 形式。程序同时核对公告原文与结构化票板，显示日期、警长票或放逐票、投票方向和得票人头像。引文不能使用后面的证词或私聊 |
| `subtitles` | 供无声原片试剪和定剪后另录中文使用。用 `charactersPerSecond` 设置每秒阅读字数（5 至 10），`trims` 中每项以 `marker` 指向白天发言或遗言，`keep` 放按顺序截出的连续原文。镜头标明“节选”，多段中间加省略号。全知原版保留原句与默认速度。做有声剪辑前重新听校原声切点，不复用无声切点 |
| `adjustments` | 无原声的公开对白或赛后发言，每句最多一处。用 `marker` 定位，用 `from` 指定唯一原串，`to` 指定同席名字或登记过的昵称、自称。局内优先保留座号，直接接话才考虑替换。补引前文时用 `cite` 指向被点名者的 `marker` 与逐字 `text`，只能在直接称呼后逐字接话，例如「Qwen，你说她“给自己留了一晚回旋”。可」。可选「你说」「你刚才说」及其带「她」的形式，引文后用句号，按原句语境决定是否接「可」 |
| `pickups` | 试听选中的补录编号数组，同一句只能选一个，删除该项即可回到原声 |

脚本核对来源、文字包含关系、顺序和录音范围。先用公开投影完成主线和所有局内题签，检查每一张提示卡有无提前暴露手牌或使用未来信息。语义是否连贯、录音与摘录的中文是否逐句对应，仍由 Agent 听校。无 `--edit` 时使用自动剪辑和原声。指定镜头没有可用配音时，先核对来源，不能以别人的录音顶替。

## Agent 逻辑审片

每集节目剪辑都在付费配音前过一遍公开对白，定剪后再听实际混音。先在本机读取目标视角的公开投影。判断某人当时知道什么，只看轮到她之前的公开内容。把复盘和揭晓留到第二轮。单人和全知版还要单独检查各自获准呈现的私密镜头，不能用观众已经看到的夜间消息替在场玩家作证。

九家中文桌使用[对局策略](../../src/server/llm/prompts/rules.ts)和[本席提示](../../src/server/llm/prompts/studio.ts)。只有本人的角色与当前持徽情况进入本席提醒。白天选 `speak` 时在同一份 JSON 里先写简短的 `table`，标出公开事实、立场有无变化、关注对象和发言目的。它只辅助组织台词，解析后丢弃。发言仍取 `speech`，复盘动机仍只取 `reason`。不靠脚本认定谁是真预言家，不替模型改票或重抽失误。

**先判断值不值得配音。** 找出对跳成立前后各人最后一次能开口的时间，核对谁有警徽、谁改变查验计划、为什么还值得查这个人。区分普通人未判明真假和真预言家自己高度怀疑对手。先查验人是否有信息收益，再看警徽传递假设。警长票、放逐票和赛后解释分开记。若多数人都接受明显错误的前提，剪辑不能替人补救，审片结论应明确写出观感损失和是否建议配音。没发生的情境不算验证通过。

| 检查点 | Agent 要回答的问题 | 剪辑处理 |
|---|---|---|
| 发言顺序 | 她是在先手报计划，还是已经听到对方跳身份？当时谁已经发言？ | 逐字保留报验、承诺与对跳的先后。片头预告不计入角色已知信息 |
| 因果与立场 | 她究竟反驳谁的哪句话？删掉一句后，下一位还能接得上吗？ | 先恢复被剪掉的前提，再考虑缩句。保留条件、否定、推测和票型变化，分清警票与放逐票 |
| 回应机会 | 被点名后，到指责成立之前，有没有轮到她再发言？观众漏看了哪轮？ | 若原局有答复就保留。没有轮次时保留原局争议，标出发言顺序，题签不能认定她故意躲答 |
| 称呼与语气 | 这是试探、交换、对抗，还是复盘时的熟人玩笑？ | 原句优先。直接接话才考虑名字。报验、归票和重点指认保留座号。外号和口癖没有配额。不能靠语气凭空补出亲近、敌意或确定性 |
| 原局与后期 | 矛盾来自原话，还是剪掉条件、挪错对象或读错语气？ | 后期造成的断点先返修。角色自己的误判、谎话、口误原样保留，用同屏原话或时间定位供观众判断。禁止替选手补推理、改行动、改票或重写赛果 |
| 赛后与声音 | 复盘是否回答了当场的问题？揭晓后是否直接接首问？片头、正片和字幕是否仍是同一版？ | 保留原问答配对。只用当时记录的心声。听完干声再听前后相接的混音，重点核对读音、停顿、截尾、跨页与反问重音 |

以 `show` 的独立剪辑 `cut-b` 为例。把 `edit.json` 放到本集 `editor/cut-b/`，执行以下离线步骤。每版选一个视角。命名试剪的字幕片写入 `episode-01-check/cut-b/subtitles/`，与有声版分开。下一版另取名字，保留上一版供对照。

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --cut=cut-b suspense --logic-sheet
```

1. 先看 `suspense.public.json`。把 `publicCut` 每句的 `original` 和成片 `text` 对读，回看 `omitted` 及提示卡的 `references`。只把此前确实播出的发言和公告当作可引用证据。再看 `suspense.post.json` 的赛后对白。悬疑版核对揭晓后第一句为赛后提问，每组回答紧跟对应问题。两个文件均只留在本机。
2. 用 `suspense.pending.json` 做工作底稿，另存为 `suspense.decisions.json`。重新出底稿不覆盖旧决定。保留 `version`、`revision` 和从零开始的镜头编号 `i`。逐句填写 `reasoning`（依据及判断）、`delivery`（语气与重音）和 `status`（通过或原局争议）。有后期错误时先改剪辑单再出底稿，不能用“原局争议”放过后期错误。
3. `evidence` 填更早镜头的 `i` 与其中连续原文 `text`，重要接话要主动补证据。底稿只预填可定位的提示卡与转述引文，逐个核对。涉及回应机会时加 `reply`，其中 `after` 是先前提醒或提问的镜头号，`seat` 是应答席位，`evidence` 要含该提醒。程序会查明这之间是没有发言、正常发言还是剪掉了发言。它只识别部分典型措辞，其他改口、答非所问或倒推由 Agent 主动标出。
4. 运行核对。剪辑、称呼、选段或依据变化后重审受影响的上下文。不要只换版本号。剪辑器不自动填写结论，空表、串用旧表、引用没播出的前文、缺审和重复审都会失败。

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --cut=cut-b suspense --check-logic
```

普通制作沿用 `--edit` 及本集 `editor/`，自动选片省略 `--edit`。分别用同一组选项给 `suspense`、`strategy` 和每个选中的 `story` 生成与核对决定。换主角时保持相同的 `--character` 完成该版审核和导出，再切换到下一位。正式节目导出会重新核对。完整原版 `original`、网页剧场和试剪预览不需要剪辑决定。

### 中文有声精剪

现有中文制作入口支持九家无声原片的悬疑主剪和狼队视角。先确认有本次配音授权，使用[定选声线](../../scripts/voice-audition/README.md#中文声线定选)录音、听校。只把这句要播出的文字及演绎提示交给合成服务。为读音写的中文读法只用于干声。镜头、字幕和选手名字仍与审片稿一致。片头截取相应发言的原声，不能另外改词。结算后不插入局内心声和公开发言的回放。

将选定的 24 kHz 单声道干声放在 `episode-01-check/cut-b/audio/<i>.wav`，把录音表保存在 `editor/cut-b/suspense.zh.json`。表内 `revision` 取自当版审片单。按定剪顺序填写 `clips` 数组，每幕一项，非发言填 `null`。有声项填 `seat`、`text`、`starts`、`sha256`。字界 `starts` 是从干声起点计算的秒数，按屏幕原文每个 Unicode 码点一项，最后再加一句读完的时刻。`sha256` 是听校通过的整份 WAV 文件的十六进制摘要。

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --cut=cut-b suspense --check-logic --mandarin
node --import tsx scripts/episode/export.ts --project=show --episode=01 --cut=cut-b suspense --mandarin
```

第一条只查决定、镜头、台词与录音文件。第二条还会解码校验音频和字界，混音并导出同目录的 MP4、海报、SRT、章节和时间表。两条命令都不联网合成。成片按正常速度放完，对照上版时按同一发言定位，不能混用时间码。改了录音就重听并重做关联切点和字幕。剪辑稿、听校表与复盘材料不写回比赛、模型记忆或公开目录。

### 狼队视角

指定推理三强当狼，且前两天各有一名狼人被放逐时，可以单独制作[两次放逐开场的狼队专题](#第二集狼队有声精剪)。下文为常规双视角的做法。

`pack` 仅供本机独立剪辑导出。它沿用同名悬疑版的片头、公开发言、引文、停顿和赛后问答。阵容先介绍三位狼人。[狼队镜头](../../scripts/episode/pack.ts)按原始顺序合并三名狼人的个人投影，在规则速览和后续入夜处插入狼队密谈、刀票、重投及最终刀口。好人的具体身份、查验、药物操作和个人心声不在局内展示。已出局的狼无法再看夜聊，影片会继续跟随在场的队友。

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=02 --cut=premiere pack --logic-sheet
```

先独立看公开单，另看 `editor/premiere/pack.night.json` 的计划和实际投票，最后看赛后单。夜聊需要逐句审片，不能拿它做白天质疑的公开依据。决定写入 `pack.decisions.json`。使用 `pack.zh.json` 和 `premiere/wolf-view/audio/<i>.wav`。两版镜头号和审片版本不同，复用同一句时按来源标识、发言人、正文和是否为片头节选核对干声与字界。

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=02 --cut=premiere pack --check-logic --mandarin
node --import tsx scripts/episode/export.ts --project=show --episode=02 --cut=premiere pack --mandarin
```

狼队版保存在 `episode-02-check/premiere/wolf-view/`。悬疑版把上面三条命令里的 `pack` 换成 `suspense`，在 `premiere/` 单独输出。面向猜身份的观众时，只选悬疑版及其无剧透封面。不要把另一版的封面、章节、夜间审片单或整个制作目录一并发布。

### 可选的主创后记

先定剪和审片。由主创撰写返场角色的台词，向观众说明制作过程，用本期证据聊判断，最后征集下期选题。第一人称独白可以有角色口吻和玩笑，画面写明“片尾后记”和“主创撰稿”。不要把新对白塞进原局、赛后拷问或选手记忆。评论只归纳本场表现，别替选手补造当时的动机。征集方案不改变赛制。

在 `editor/<剪辑名>/afterword/script.json` 放[片尾稿](../../scripts/episode/afterword.ts)。根字段 `revision` 取正片审片单的版本，`seat` 为本局讲述人。按播出顺序写 `lines`，每段有章节 `chapter`、画面标题 `title`、表情 `expression` 和台词 `text`。表情可选 `neutral`、`smirk`、`confident`、`sad`。可选的 `panel` 支持下表中的形式。

| 旁卡 | 片尾稿的写法 | 取材约定 |
| --- | --- | --- |
| 引文 | `{"kind":"quotes","label":"当时的说法","notes":[{"i":33,"text":"5号既然是村民"}]}` | 用本版正片从零计的镜头编号，一到两句可见原话。署名来自被引用的镜头，不引用私密心声 |
| 票型 | `{"kind":"votes","i":38}` | 选本版已展示的投票。由镜头取出每一票，保留原票权。小卡可容纳三个得票组 |
| 选题 | `{"kind":"poll","pick":1}` | 在稿件根部用 `options` 列出三对标题与说明。依次用 0、1、2 点亮选项。观众在发布平台评论，影片不收集数据 |

先加 `--afterword --check-logic` 检查正片、引用、票型和选项，记录输出的片尾版本。去掉 `--check-logic` 后可以试剪字幕。获准配音后另行录制、听校，将干声依片尾从零计的序号放在 `<剪辑名>/afterword/audio/<i>.wav`。同一版的 `editor/<剪辑名>/afterword/voices.json` 用上文中文录音表格式，`revision` 使用片尾版本。每段台词、字界、讲述人和文件摘要要对应最终录音。片尾独立编号，合片时自动按正片长度调整位置。

以下命令在本机使用现有的首集素材，不调用配音或对战服务。先验片，再按需导出独立片尾与含片尾全片。

```powershell
node --import tsx scripts/episode/export.ts --project=nine-table --episode=01 --cut=direct suspense --afterword --mandarin --check-logic
node --import tsx scripts/episode/export.ts --project=nine-table --episode=01 --cut=direct suspense --afterword-only --mandarin
node --import tsx scripts/episode/export.ts --project=nine-table --episode=01 --cut=direct suspense --afterword --mandarin
```

含片尾导出会在原来的散场卡上提示讲述人即将返场。整片沿用赛后配乐进度，片尾独立播放时配乐从头开始。两个版本使用相同的人声和字界。带配音的文件都输出到 `<剪辑名>/afterword/`，仅字幕写到 `<剪辑名>/subtitles/afterword/`。不加片尾开关仍按原流程导出。

## 只补录听错的一句

九家中文节目另有两张供审听的清单。`--sheet` 生成 `editor/voice-public.zh.json`，只列公开发言。`--questions` 生成 `editor/voice-review.zh.json`，用于结算后的问答及感言。逐句列出镜头、说话人、定选版本与语气，缺失的语气留空。Grok 的新台词需要按复选 B 听校。清单不发起合成，不能拿旧句干声顶替新对白。以下日语补录仅用于旧角色。

用原有公开发言或赛后发言的 `marker` 运行 `scripts/episode/pickup.ts`，指定 `--project=show --episode=01 --marker=<原句标识>`。从标准输入送入一行 UTF-8 日语口语稿，避免保存台词文件。保持中文、座号、事实与人物立场原样。默认只核对，确认已获配音授权后才加 `--record` 并使用与录制命令相同的环境。录音写入 `sound/<补录编号>.mp3`。听过后再选入 `pickups`，原录音和比赛素材均保留。更换片头原声时重新试听并调整切点。此入口不处理夜间私聊、底牌或私人对局。

## 试剪和交付

无配音的字幕试剪也随 MP4 导出同名 SRT 和分章时间。画面仍使用发言卡，外挂字幕按本次编码时长估算。后配音时改按录音字界对齐。

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --edit --opening suspense strategy story
node --import tsx scripts/episode/export.ts --project=show --episode=01 --edit --awards suspense
node --import tsx scripts/episode/export.ts --project=show --episode=01 --edit --draft original strategy suspense story
node --import tsx scripts/episode/screening.ts --project=show --episode=01 --draft --stories
```

打开 `episode-01-check/draft/index.html` 比较四版。四版全程公开参赛型号，悬疑版等到结算才揭晓底牌。可用 `--preview` 出静帧。字幕版请保留 `--draft`。带原声的节目先按视角完成[逻辑审片](#agent-逻辑审片)，核对原声切点后再去掉 `--draft` 分别导出和组装。中文后配音走[独立剪辑](#中文有声精剪)，保留旧片。先核对目的地以免覆盖同名文件。系列目录使用 `screening.ts --project=show --series=01,02 --stories`，只列同一项目已定稿的集号。

发布时只交付获选视角的影片、封面、对应字幕章节和投稿简介。多视角目录包含全部身份。内部目录有完整素材、录音和对照文件，不外发。成片不自动上传。

### 投稿简介

使用九家定选立绘时，**投稿简介只保留【角色形象及素材声明】**。各集、各视角共用[同一份纯文本](../../src/shared/studio-description.ts)，包含原作者、改绘说明、原设与图集链接、DeepSeek 双重署名和许可链接。标题、看点、名单、配音配乐说明、章节和置顶留言均单独处理。Agent 交片时核对声明只出现一次，勿将本机备忘整份贴入简介。

命令行导出完整影片时，同目录自动生成 `<视角>-description.txt`。放映厅随当前剪法提供「投稿简介 TXT」，网页剧场在视频导出成功后可下载。旧角色阵容沿用原有导出内容。片头、颁奖、单独片尾等预览不生成整片简介。

已有完整影片需要单独更新简介时，在原导出命令后加 `--description-only`，每次指定一个视角。下面的命令只更新首集后记版的 `suspense-description.txt`，无需重新渲染或请求配音。

```powershell
node --import tsx scripts/episode/export.ts --project=nine-table --episode=01 --cut=direct suspense --mandarin --afterword --description-only
```

## 历史素材归档

后续归档默认只在制作人 Google 云端硬盘的「我的云端硬盘 / Howl 历史归档」长期保存。按日期分目录，同日有多个批次时追加项目名或批次号。制作机的 `reports/ARCHIVE.md` 保存私有入口，云盘链接和归档文件都不提交到 Git。

1. 只选已停用的试制片、旧剪辑、试音成品和审片截图。先核对脚本及制作依赖，保留投稿版、现役素材、付费录音缓存和仍需复做的工程。密钥、私有对局和日志不上传。
2. 分包无损压缩，保留项目相对路径、文件清单、SHA-256 和恢复说明。校验本地压缩包，确认目标账号和目录，保持私有访问。
3. 上传完成后重新打开云盘目录，对照清单核对文件数量、名称和页面显示的大小。确认传输成功、本地文件未变动后，清理本地归档及临时副本，通常无需整批下载。上传失败或清单不符时保留对应本地资料。
4. 需要旧素材时，先下载该批次的检索页或清单，按需取回对应包。解压到项目根目录时跳过同名文件，避免覆盖新的制作成果。

## 往期公开见闻

同一桌的九个人都听得到公开发言和赛后问答。比如首局 Grok 白天提过奶茶，赛后回答 Qwen 时又提到。下次同桌时豆包也能先问一句“上回那杯奶茶，Qwen 请了没？”当事人和在场者只在叙述角度上有区别。换型号的选手也能提往期节目，但不能说自己当时在场。

- 命令行从同一项目更早的集数取材，剧场只查当前片库。最多取最近 5 局，须已完成九组问答、MVP 及感言。演示局、未完成的录像和其他片库不参与。首次开录固定取材范围，断点续录沿用原记录。
- [公开见闻](../../src/server/studio/memory.ts)只留可核对的白天话题标签、已计入的公开选票和配对的赛后问答关系。能逐字对上词表的白天短句也会注明说话人，例如“奶茶我请”和“奶茶先记账”。不能从只提过奶茶推断谁承诺了什么，更不能推断有人已经付过钱。核对时用本机 `recording.json` 中的 `history[].id` 找到原片，按 `moments[].marker` 定位镜头。换座按实际型号对人，不沿用旧座号。底牌、夜聊、行动、心声和原始输出都不带入新局。
- [当前发言](../../src/server/llm/prompts/table.ts)最多带三条全桌相同、话题不重复的往事，再按最近发言补一条相关内容。有人提过就提示顺着说。自然接话可用名字或外号，查验、归票和点刀仍说清座号。没有配额要求，不替换录好的台词。评责任票和 MVP 只看本局。
- 提示词会多用一些输入 token，没有增加单独的记忆请求。本机 `reports/productions/nine-table/regulars/table.mp4` 是 65 秒的编排试戏，`witness.json` 是首局材料换座后逐席核对的结果。下一局真实拍摄时再看模型会不会自然接梗、是否抢话或认错人。

## 九家首场实战的审片记录

2026-12-31，项目 `nine-table` 第 01 集《她来得及答吗？》。九款各控制一席，同一局只录一次，使用既有配乐，未合成人声。[渠道与用量](VIDEO-OPENAI.md#首场九家实战)单列。首次观看先按公开进度记录站边，再看结算和夜间行动。盲看笔记及审片证据只在本机项目下的 `inspection/` 中。

打开 `reports/productions/nine-table/episode-01-check/draft/index.html` 选版。第一次看建议用悬疑推理。要核对判断，打开同目录 `review.html`，11 个时间点可切回原镜头，含结局的部分默认折叠。不要把整份制作目录发给观众。

| 版本 | 时长 | 镜头 | 适合检查的内容 |
|---|---:|---:|---|
| 悬疑推理 | 08:26 | 70 | 结算才揭晓身份，第一次看能否选边 |
| 全知博弈 | 10:16 | 87 | 狼队讨论、验人、用药和决策心声 |
| GPT 视角 | 09:26 | 80 | 全桌型号公开，跟随 GPT 的底牌、心声和可见的夜间信息 |
| 全知原版 | 15:34 | 95 | 全文、夜间行动、完整九组问答 |

**取舍**　自动方案找到了第一天的警徽争夺，重点在 Qwen 和 DeepSeek。按顺序看下去，多次出现先说完的人被后来的人追问，又被说成没有回答。复剪让 GPT 和 Gemini 同框，用三段公开原话交代警上先后，在 06:02 停下来让观众判断，揭晓后回放原话和当时生成的理由。前情卡只引用更早的公开台词。赛后留四组完整问答，把投票、夜间选择和开场玩笑接起来。原版保留所有问答。

**节奏**　三版试剪按每秒 8.2 字估算阅读时间，另留换人停顿。五段长话用原文顺序节选，镜头标注节选，完整版本按默认每秒 6 字。长句优先在句末或分句后翻页，得票人姓名与头像分区。四版都保留 26 次公开发言和 4 次公开投票，另有责任票和 MVP。重导四份 1080p MP4 及对应 SRT 和章节，逐镜定位核对 332 个镜头的 355 个采样点，音视频轨时长差 5 至 14 毫秒。抽帧和数据校验覆盖四版。悬疑版此前做过正常倍速通播，这次保留原有发言、投票与时间轴。

**判断**　按[路线图九项权重](../../ROADMAP.md#怎样判断值得追更)内部试评 8.2 / 10。首看愿意回查原话，模型之间的追问有记忆点。三轮放逐票差大，部分发言重复，模型也会说错发言顺序或用药的夜晚。保留这些原话，避免将没有再次发言机会解读成故意回避。真实观众评分及续看未测。

**首轮审片建议**　仅为悬疑主剪配音。该集本机的 `editor/voice-suspense.zh.json` 已按来源列出 37 段候选，含 26 次公开发言、揭晓后引用的一次心声、4 组问答及 2 段感言。3 段片头与 1 段回放可复用正片录音。清单用于估算工作量，不代表调用次数或授权。获准后先听 Grok B 和长句，按普通话录音时长重新校准字幕、节选、预告及停顿。沿用本局素材，不调用比赛模型重演。

### 首集称呼版

同一场悬疑主剪另存一版。打开本机 `reports/productions/nine-table/episode-01-check/address/index.html`，可按相同发言切换 08:45 的称呼版和 08:26 的原版。右侧逐句对照，底部五段连看约 97 秒，最后两段含复盘。称呼版影片是同目录的 `suspense.mp4`，另有对应的 SRT、章节表和 `release-notes.txt`。两版时长不同，勿混用字幕。

这次经主创指定进行后期改写。先按原剪辑单投影，再对 26 次公开发言、4 组问答和 2 段感言润色。查验和归票仍报座号，接话可叫名字。Gemini 在被两边列入验人顺序时自称「本喵」，Kimi 听见 GLM 报救人时叫「嘎啦嘛」，GPT 在复盘被 DeepSeek 追问时回了句「大肥鱼」。三处各一次。片头注明后期润色，原局判断和口误照留。未重开对局，未合成人声，未往跨局记忆里写入改词。

**核对**　两版 70 幕顺序相同。局内前 54 幕使用公开视角，结算揭晓后才回放当时的心声，心声逐字保留。4 次公开投票、责任票和 MVP 未改。3 段片头和 1 段回放都取自对应的新版发言，9 张提示卡的 14 处引文逐字匹配。实际排版发现 Claude 在第二天归票时被拆成两行，修正了[英文名换行](../../src/client/studio/render.ts)。重导后核对 44 页发言卡、129 条字幕和 75 处画面，音视频轨时长相差 6 毫秒。

**再剪与回退**　在本机项目 `reports/productions/nine-table/inspection/` 保留 `address-dialogue.json` 的原句和改句。仓库根运行 `node --import tsx reports/productions/nine-table/inspection/address.ts --check` 可复核来源。换稿后重新导出称呼版，同时更新对照页内的时间和文字。原版和原始配音候选仍在 `draft/` 与 `editor/`。本版的中文录音按 `inspection/address-voice-plan.json` 中的 37 段与 4 处复用执行。对外发布前核对[立绘使用范围与署名](../../scripts/voice-audition/README.md)，另保留原始对局和制作资料在本机。

### 首集中文配音

这版保留作历史对照，最新交付请看下方[GPT 片尾后记](#首集-gpt-片尾后记)。

在本机打开 `reports/productions/nine-table/episode-01-check/voiced/index.html`。右上角可切换整片和九人串听。下方头像跳到对应发言，右边可单听无配乐的整句，再听成片。同目录 `suspense.mp4` 是悬疑推理版，时长约 11:03，1080p，中文配音。请搭配此目录的字幕和章节表。`highlights.wav` 从成片摘出 12 段，约 57 秒，末段含复盘。`address/` 与 `draft/` 保留作对照。

**听审重点**　01:29 听 Grok B 接奶茶的语气，02:49 听 Gemini 的「本喵」，03:05 听 Qwen 连读 GLM，05:25 听 Kimi 念 Claude，07:41 听「嘎啦嘛」，08:58 听 GPT 在复盘说「大肥鱼」。画面沿用原有英文名，Qwen、Doubao、Claude 分别读千问、豆包、克劳德。GPT、GLM 分字母读，Kimi 的外号台词用「嘎拉玛」引导读音，屏幕仍写「嘎啦嘛」。

**制作记录**　本轮获准后使用火山中文语音合成 52 次，含 37 条选用的主声、Grok 三次发言各两条同句调音参考、9 次补录。Grok B 沿用定选调音参数。片头三句截自当次正式录音，结算回放复用原发言。未调用对战模型，未改原局和记忆。听审与投稿分开，未取得新的立绘发布许可。

**剪辑接口**　[制作端渲染器](../../scripts/episode/render.ts) 的第六个参数可接收与定剪镜头一一对应的中文配音清单。先投影再绑定，非发言填 `null`。每条提供座号、画面原文和以秒计的字界数组，末项为读完时刻。制作端只为本次选中的镜头提供 `/dubbing/{镜头下标}.wav`，使用 24 kHz 单声道干声。音高与速度在混音前已确定。发言卡按下一页首字翻页，外挂字幕按录音分句，整片音轨标记为中文。旧日语导出和不带人声的剪辑沿用原流程。

**本机复查**　`reports/productions/nine-table/inspection/` 下的 `voice-export.ts --check` 可通过 `node --import tsx` 离线核对原局和引文。录音选择和字界存于 `dubbing/`。仅改字幕时运行该目录的 `subtitles.mjs` 核对差异，加 `--save` 写回。换录音时依次重做 `master.mjs`、`align.mjs`、`../voice-export.ts`，随后用 `qc.mjs` 从 MP4 核对 41 处人声并更新串听，`listening.mjs` 更新页面，`listen-test.mjs` 验证操作。时间变化后另核串听切点和投稿备忘。上述步骤可复用本机录音，不用重开对局。新合成单独通过本机 `volc-take.mjs` 的 `--record` 开关执行。

**本次核对**　整片正常播放至结束。按时间戳逐帧解码 7,690 帧，核对 75 处画面。混音后的 41 处人声与干声逐一比对，未发现错位或截断。132 条外挂字幕与镜头逐字相符，最短 1.24 秒，另附 16 个章节。

### 首集有声精剪对照

本机打开 `reports/productions/nine-table/episode-01-check/logic/index.html`。A 为保留的 `voiced/` 中文称呼版（11:03），B 为 `logic/` 精剪版（11:44）。可按同一幕切换，点“连听三人争论”对比两版 Grok、Qwen、GPT。在侧栏展开“查看原局逐字稿与前文”，点引文回看 B 版对应镜头，关闭后主片保留原位。`logic/highlights.wav` 是从新版混音截出的 35 秒无结局选段。对外使用前核对 `logic/release-notes.txt` 和立绘授权范围。尚未投稿。

**判断与剪法**　00:34 Grok 是先发言的竞选人，照原话讽刺警下，报先验 8 后验 9。00:44 Qwen 才对跳，恢复她主张白天解决对跳的整句理由。01:44 GPT 先复述 Qwen 的“给自己留了一晚回旋”，再反问 7 号事先是否知情。补入的称呼和引文在片头注明。06:16 与 08:45 的归票用发言顺序和在先原话作对照，保留选手对答复机会的争议。GLM 在第三天报用毒时间的口误也保留，画面同时列出第二天已公开的出局时间。

**实际范围**　沿用原局、九席声线、70 幕与全部投票。37 段独立发言中 21 段逐字保留，13 段仅改称呼或自称，2 段长发言按原序节选，1 段补引在先原话。17 张提示卡与接话共核对 29 处引文，逐段审片记录含 113 条前文依据。四处追问或归票时当事人尚未再次发言，均按原局争议处理。36 段重录、1 段心声沿用原声，另有 3 段片头、1 段结算回放。获准使用的火山合成共 46 次，含 6 条 Grok 调音参考和 4 次补录。没有新增对局、对战模型请求或记忆写入。

**复查和回退**　以下为历史版本，重新生成含回放的旧剪辑请使用当时的代码 `199b1a0`。将上方命令的项目改成 `nine-table`、剪辑名改成 `logic`。使用 `--check-logic --mandarin` 可只读核对本版 37 条决定和 41 处录音。制作资料在本机 `inspection/recut/`，使用 `node --import tsx` 运行其中的 `regression.mjs`，可复验删除 Qwen 那句理由、丢失引文、错判发言机会都会被阻止。重新导出后依次运行 `report.mjs`、`qc.mjs`、`decode.mjs` 检查时间表、混音、字幕和完整视频帧。`compare.mjs` 只读校验对照页，加 `--save` 按两版时间表与审片决定重建本机页面。变更时间码时再核对审听切点和投稿备忘，使用 `listen-test.mjs` 核对同段切换、连听与回看原话。回退时直接打开上一版 `voiced/index.html`，不替换原片。

**验片依据**　1080p 正片已从头连续放至结尾，按时间定位和顺序播放各核对 78 处画面，覆盖 70 幕与全部跨页。独立解码 9,040 帧，时间戳无缺口。对照 41 处干声核验成片混音，全部能定位，未检出削波。140 条外挂字幕逐字对应口播稿，最短 1.28 秒，附 16 个章节。

### 首集揭晓后直接问答版

打开本机 `reports/productions/nine-table/episode-01-check/direct/index.html`。A 是上一版 `logic/`（11:44），B 是新版 `direct/`（11:26）。点“从新版结算看”或“对比结算 A → B”。单独看新版用同目录的 `suspense.mp4`、`suspense.srt` 和 `suspense-chapters.txt`。旧版的时间码在揭晓后不再适用。

**镜头与依据**　上一版揭晓后的 GPT 心声与公开发言都来自第一天的警徽票争议。实际首问讨论的是放逐票与被查验的压力。新版去掉中间两段回放，保留局内原发言。09:08 揭晓，09:14 DeepSeek 提问，09:23.55 GPT 回应。四组问答、责任票选、MVP 票选与感言均沿用原顺序。缩短 17.95 秒，原局、模型记忆和两版旧片均未改动。

**型号**　[画面名称](../../src/shared/studio-cast.ts)仅将五种已知型号中分隔版本数字的横线显示为小数点。保留渠道的日期、档位和其他后缀。首集带日期的四个 ID 均来自方舟，见[实际请求记录汇总](VIDEO-OPENAI.md#首场九家实战)。对战请求、响应比对和统计始终使用完整原始型号。

**复验**　在仓库根目录运行 `node --import tsx scripts/episode/export.ts --project=nine-table --episode=01 --cut=direct suspense --check-logic --mandarin`。按新顺序核验 36 段独立发言、29 处引文和 111 条前文依据。39 处人声均匹配上一版录音，含 3 处片头摘录。无新增模型或配音调用。核对 68 幕、135 条字幕和 16 个章节，定位检查 76 处画面，连续解码 8,770 帧，并在播放器原速复查揭晓到第一组问答的切换。制作核验脚本在本机 `inspection/direct/`。回退时直接打开 `logic/index.html`。

### 首集 GPT 片尾后记

本机打开 `reports/productions/nine-table/episode-01-check/direct/afterword/index.html`。默认先看独立片尾（01:58）。点“从散场卡看”检查合片衔接。点下方头像回看正片原话，再回到之前的留言。投稿候选为同目录的 `suspense.mp4`（13:23）、`suspense.srt` 和 `suspense-chapters.txt`。点击「投稿简介」打开只含声明的 `suspense-description.txt`。标题、置顶留言和核对资料见 `release-notes.txt`。无后记版保留在上一级目录。

**内容与证据**　11:25.75 起，GPT 用首集的责任票开场，向观众道谢，聊剪辑中被剪短的论据、名字排版和读音、片头切点与错位回放。12:13.65 起，用第二天放逐票和场上原话讨论 Claude 如何把自报当成既定前提。再从女巫能看到刀口和狼不能自刀的规则回看 GPT 的夜间选择，区分别人追问后没有轮次与自己原本能先表态。12:55.75 起，邀请观众留言选视角、点名三位推理强手组成狼队或提议新游戏。这三项均为征集。

**制作与验片**　获准新增火山配音后合成 16 次，含 3 次补录，选用 13 段。没有重开对局或新增对战模型请求。原有 68 幕的时刻、台词和投票保持不变。全片 81 幕，核对 52 处人声、165 条外挂字幕、19 章及 89 个画面采样点。完整解码 10,195 帧。独立片尾 13 幕、30 条字幕、3 章，原速连续播放至结尾，完整解码 1,425 帧。脚本和验片记录在本机 `inspection/afterword/`。

## 第二集狼队有声精剪

2027-01-02，《只剩本喵了？》。本集只采用狼队视角，沿用下方重录局的对战、复盘与投票。打开本机 `reports/productions/nine-table-take2/episode-02-check/last-wolf/index.html`。放映页只连接这一版和对应附件。投稿候选是 `last-wolf/wolf-view/pack.mp4`。同目录的 `pack-description.txt` 只含素材声明。剪辑单、时间表和分轨留在内部。

| 时间 | 画面与听校重点 |
| --- | --- |
| 00:00 | 第一天的最终票板、第二天的重投票板，各接本人遗言片段。按原票权计数，依次标记两位出局者，再给剩下的队员单人题签。11.3 秒进入阵容，暂不揭晓胜负。 |
| 03:14 | DeepSeek 说到原录制断点为止。只在最后一页和对应字幕显示「（发言超时，没说完）」，不把她第二天解释的选择补进第一天。 |
| 11:35 | 保留 3 比 3、双方 PK、重投及 GPT 遗言。分清别人说不再追究哪一条、投票时实际选谁，以及哪一位两轮间换了票。 |
| 13:00 | 四人发言全留。对照 Qwen 的条件、Gemini 的反问、GLM 的口头归票和 Grok 最后的提醒，观众先做判断，再看到实际投票。 |
| 16:31 | Gemini 的末夜心声先于刀票和袭击。她对好人底牌的判断带有推测，不能按后来翻开的身份修正它。 |
| 18:53 | 先播责任票板，19:01 接 DeepSeek 自投心声。旧版责任票只收座号，引用她刚才回答 Gemini 的完整末句，并标明「复盘原话」。原回答其余部分保留，末句只播一次。 |

**可复用的专题剪辑**　在[狼队视角](#狼队视角)的独立剪辑单中选填 `packStory`。该选项限于前两天各放逐一名狼、末夜有一名狼单独投刀、赛后存在本人自投和对应回答的素材。只允许 `pack` 导出，不与普通 `opening` 预告混用。没有该选项的剪辑仍走原流程。

- `exits` 依次给出第一、二天遗言的 `marker` 和原句 `text`。程序检查出局公告、最后一轮票板及最高票是否对应。镜头重用本局投票组件，取配音时按 `cut.source` 定位完整遗言，再按同一录音的字界裁切。
- `lastKnife` 只填最后一位狼人本人投影中的心声标识。逐项检查本人的夜间判断、紧接的单人票和实际刀口。不允许选择其他身份的心声，狼队审片单与公开单分开。
- `selfVote` 填该角色赛后回答的 `marker`、末句 `text` 及新镜头的独立 UUID `echo`。先检查本人自投和完整句界。没有投票动机记录时只可标明引用来源，不补写动机。两段心声均须过逻辑审片和声音核对。

**复核与回退**　9 段白天发言按原文顺序节选，原 4,711 个字符保留 4,122 个。27 次公开发言、8 段狼聊、4 组问答均在。逐项回查 125 处依据，核过 49 处人声、276 条字幕和 17 个配套章节。1080p 成片 83 幕，视频 1,187.7 秒，音轨 1,187.712 秒，14,915 帧完整解码。放映页另外提供 15 个观影跳转。下列命令只复查本地素材。需要调整时另建剪辑名，保留 `last-wolf`、字幕试剪 `festival` 和原局。

```powershell
node --import tsx scripts/episode/export.ts --project=nine-table-take2 --episode=02 --cut=last-wolf pack --check-logic --mandarin
node --import tsx reports/productions/nine-table-take2/inspection/wolfcut/qc.mjs pack
node --import tsx reports/productions/nine-table-take2/inspection/wolfcut/room-test.mjs
```

## 第二集重录字幕审片

2027-01-02，《你护她，怎么又投她？》。沿用 GPT、Claude、Gemini 狼队，其他六席不知选题。新项目只继承首集的公开经历，未带入第二集初版。九家完成[新一局实战](VIDEO-OPENAI.md#第二集重录实测)，包含九组问答。放映厅选入四组，分别追问临场换票、转移目标、平票重投和前后理由。未另写对白，未配音、未投稿。

本机打开 `reports/productions/nine-table-take2/episode-02-check/festival/index.html`。默认隐藏底牌，切换视角跟随同一段公开发言的进度。从狼队密谈切回悬疑版时跳到下一段公开画面。「审片笔记」含剧透，点选回看对应镜头。「对照上一局」可打开初版。

| 视角与文件 | 时长 | 幕 | SRT 条数 | 分章文件 | 放映厅跳转点 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 悬疑推理 `subtitles/suspense.mp4` | 15:05.7 | 65 | 259 | 15 | 25 |
| 狼队视角 `wolf-view/subtitles/pack.mp4` | 17:28.0 | 81 | 295 | 16 | 26 |

**原话和剪辑**　片头直接选取本局两句原话。两版按顺序保留 27 段公开发言，狼队版另含 8 段夜聊、4 次投票和 4 次袭击。17 处同屏提示只用当时已有的原话和已公布的票板。先分清警长票和放逐票，再分清首投和重投。指责某人没回应之前，先看她还有没有下一轮发言。

**未完的发言**　悬疑版 01:34 开始的 DeepSeek 发言在旧程序写入行动前按整段截断。三段分别为 102、113、81 个字符，另有 4 个换行。录像停在「3号没出局就毒3号，出局」。新版恢复到录像里最后一个字，按主创要求在句末加「……（发言超时，没说完）」。这是节目括注，实际原因是旧版截字。只在剪辑单用 `timeoutCaption` 指向这一条公开发言的 `marker`，画面只在最后一页显示，SRT 仅在最后一条另起一行。括注不写入角色台词、录音文本或字界。保留前版 `festival-before-note` 供对照。第一天归票和第二天的解释各有时间前提，不能把后来的用毒目标补进第一天。当前按 [RUL-25](../../RULES.md#L268) 完整保留局内发言。

**内部试评**　对局 8.6 分，字幕版 8.0 分。值得先精剪再配音，悬疑版优先。00:27 起对照竞选时的条件句，08:13 听 Grok 能否把原话讲清。09:03 的 PK 最值得保留，重投时只有一人换票。10:31 开始的反问把第二天的发言和票型变成第三天的关键证据。12:56 起的复盘补回当时来不及回答的问题。首日多人重复等女巫对跳，建议缩短同义表态，保留每个改变立场的条件。不把选手的争议当作已证实的事实。

**验证和回退**　两版通过逻辑审片。按投影核对正文、座位和顺序，逐段核对字幕文字及时轴，复查 1080p 画面与配乐轨时长。狼队版按幕抽帧，悬疑版重点复核长发言、PK 与最终对质。在 Chrome 测过两版跳转、暂停与播放中切换、片尾及直接进入狼队版。下列命令只检查本机现有素材。重新剪辑用新名称，保留 `festival` 和初版 `premiere`。

```powershell
node --import tsx scripts/episode/export.ts --project=nine-table-take2 --episode=02 --cut=festival suspense --check-logic
node --import tsx scripts/episode/export.ts --project=nine-table-take2 --episode=02 --cut=festival pack --check-logic
node --import tsx reports/productions/nine-table-take2/inspection/confirm.mjs
node --import tsx reports/productions/nine-table-take2/inspection/room-test.mjs
```

## 第二集指定狼队实录

2027-01-02，《投走了，还怎么验？》沿用首集九家模型。指定 GPT、Claude、Gemini 当狼，其余六席开局不知情。只录一局。两版都保留 22 段公开发言及遗言。开头三段直接截取同局原话和录音。围绕“今晚要验的人，今天该不该投出去”串起前后两天的发言与票型。投票提示只取当时已公布的票板，角色当时说错的话保留原样。

本机打开 `reports/productions/nine-table/episode-02-check/premiere/index.html`。默认为悬疑版，在公开发言中可按相同的发言进度换视角。直接进入狼队版可用 `index.html#pack`。只有局内展示的信息不同，两版都在结算亮牌后直接进入四组拷问，保留票选和感言。

| 文件 | 内容 | 时长 | 幕 | 人声 | SRT 字幕 | 解码帧 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `suspense.mp4` | 只看公开信息，猜谁在说谎 | 09:23 | 57 | 35 | 118 | 6,865 |
| `wolf-view/pack.mp4` | 多看八段夜聊、三轮刀票和三次刀口 | 11:59 | 71 | 43 | 154 | 8,581 |
| `extra.mp4` | 剩余五组原局问答，开头含赛果 | 02:24 | 14 | 10 | 31 | 1,477 |

**赛后加映**　00:38 单列警长票、白天发言和放逐票的先后，避免把 GLM 的事后解释当作当时就知道的信息。01:27 可听 Kimi 解释“若是好人”这句。Grok 另答了两次女巫的选择。加映与正片互补，合计九组原局问答，未代写台词。

**声音和画面**　50 段独立对白，含两版共用的 32 段、狼队专有 8 段和加映 10 段。火山配音共尝试 72 次，71 次取得音频，含 Grok B 共鸣参照和补录。试听校正人名、座号及“先验对跳”等断句。三支影片均为 1920 × 1080，中文立体声和同名字幕。按每段干声比对成片音轨，再核对字幕字界。本机原速播放均自然结束，无停滞、缓冲或播放错误。并行播放期间浏览器分别报告 27、27、10 帧丢弃，另行逐帧解码无缺帧或时间戳错位。

**复核与回退**　在仓库根目录用以下命令复核两个版本的审片决定、证据和中文配音，无需外部调用。各版有独立清单。公开对白不能以夜聊作证。重剪用新的 `--cut` 名称，保留 `premiere`。本机 `reports/productions/nine-table/inspection/second/PRODUCTION.md` 记录本集选片、独立加映与验片步骤。素材和工作文件均在本机，不提交到代码仓库。

```powershell
node --import tsx scripts/episode/export.ts --project=nine-table --episode=02 --cut=premiere suspense --check-logic --mandarin
node --import tsx scripts/episode/export.ts --project=nine-table --episode=02 --cut=premiere pack --check-logic --mandarin
```

放映页分别提供同版 MP4、字幕、章节、投稿简介和两种比例的封面。悬疑版使用 `covers/suspense-16x9.jpg` 或 `covers/suspense-4x3.jpg`。狼队版使用 `covers/pack-16x9.jpg` 或 `covers/pack-4x3.jpg`。加映需在正片后观看。第二集尚未投稿。
