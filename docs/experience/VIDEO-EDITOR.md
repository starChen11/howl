# 由 Agent 主导制作一局视频

对局、复盘问答和评奖都由当局参赛者完成。Agent 做选片、听校、试剪和取舍。剧场仍支持直接播放和导出自动剪辑。下面的命令用于本地制作副本，不访问浏览器的私人片库。项目和素材保存在 `reports/productions/<项目名>/`，仓库不包含影片、录音或私有剪辑单。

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
| `feature` | 悬疑和全知博弈共用的节目卡。两位主角用公开发言 `leads` 的两个标识确定。用 `title`、`hook`、`outro` 设片名、问题和收尾。用 `pause` 的 `before`、`title`、`question` 指定在哪次公开发言前留出判断时间。用 `replay` 指向揭晓后要回放的原话。悬疑版只回放有当时心声的原话。题签不能剧透或代角色说话 |
| `notes` | 每项用 `at` 指向发言、`label` 标注前情、`quotes` 放一至两条更早的白天发言原句。每条填 `marker` 和 `text`，引文不能倒用后面的证词。各版均公开型号，保留原话的称呼，不替换座号 |
| `subtitles` | 仅无配音试剪。用 `charactersPerSecond` 设置每秒阅读字数（5 至 10），`trims` 中每项以 `marker` 指向白天发言或遗言，`keep` 放按顺序截出的连续原文。镜头标明“节选”，多段中间加省略号。全知原版保留原句与默认速度。做有声剪辑前重新听校原声切点，不复用无声切点 |
| `pickups` | 试听选中的补录编号数组，同一句只能选一个，删除该项即可回到原声 |

脚本核对来源、文字包含关系、顺序和录音范围。先用公开投影完成主线和所有局内题签，检查每一张提示卡有无提前暴露手牌或使用未来信息。语义是否连贯、录音与摘录的中文是否逐句对应，仍由 Agent 听校。无 `--edit` 时使用自动剪辑和原声。指定镜头没有可用配音时，先核对来源，不能以别人的录音顶替。

## 只补录听错的一句

九家中文节目另有两张供审听的清单。`--sheet` 生成 `editor/voice-public.zh.json`，只列公开发言。`--questions` 生成 `editor/voice-review.zh.json`，用于结算后的问答及感言。逐句列出镜头、说话人、定选版本与语气，缺失的语气留空。Grok 的新台词需要按复选 B 听校。清单不发起合成，不能拿旧句干声顶替新对白。以下日语补录仅用于旧角色。

用原有公开发言或赛后发言的 `marker` 运行 `scripts/episode/pickup.ts`，指定 `--project=show --episode=01 --marker=<原句标识>`。从标准输入送入一行 UTF-8 日语口语稿，避免保存台词文件。保持中文、座号、事实与人物立场原样。默认只核对，确认已获配音授权后才加 `--record` 并使用与录制命令相同的环境。录音写入 `sound/<补录编号>.mp3`。听过后再选入 `pickups`，原录音和比赛素材均保留。更换片头原声时重新试听并调整切点。此入口不处理夜间私聊、底牌或私人对局。

## 试剪和交付

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --edit --opening suspense strategy story
node --import tsx scripts/episode/export.ts --project=show --episode=01 --edit --awards suspense
node --import tsx scripts/episode/export.ts --project=show --episode=01 --edit --draft original strategy suspense story
node --import tsx scripts/episode/screening.ts --project=show --episode=01 --draft --stories
```

打开 `episode-01-check/draft/index.html` 比较四版。四版全程公开参赛型号，悬疑版等到结算才揭晓底牌。可用 `--preview` 出静帧。字幕版请保留 `--draft`。仅当已有完整配音并将字幕节选替换为核过切点的有声剪辑单，才去掉 `--draft` 分别执行导出和组装。先核对目的地以免覆盖同名文件。系列目录使用 `screening.ts --project=show --series=01,02 --stories`，只列同一项目已定稿的集号。

发布时只交付获选视角的影片、封面与对应字幕章节。多视角目录包含全部身份。内部目录有完整素材、录音和对照文件，不外发。成片不自动上传。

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

在本机打开 `reports/productions/nine-table/episode-01-check/voiced/index.html`。右上角可切换整片和九人串听。下方头像跳到对应发言，右边可单听无配乐的整句，再听成片。同目录 `suspense.mp4` 是悬疑推理版，时长约 11:03，1080p，中文配音。请搭配此目录的字幕和章节表。`highlights.wav` 从成片摘出 12 段，约 57 秒，末段含复盘。`address/` 与 `draft/` 保留作对照。

**听审重点**　01:29 听 Grok B 接奶茶的语气，02:49 听 Gemini 的「本喵」，03:05 听 Qwen 连读 GLM，05:25 听 Kimi 念 Claude，07:41 听「嘎啦嘛」，08:58 听 GPT 在复盘说「大肥鱼」。画面沿用原有英文名，Qwen、Doubao、Claude 分别读千问、豆包、克劳德。GPT、GLM 分字母读，Kimi 的外号台词用「嘎拉玛」引导读音，屏幕仍写「嘎啦嘛」。

**制作记录**　本轮获准后使用火山中文语音合成 52 次，含 37 条选用的主声、Grok 三次发言各两条同句调音参考、9 次补录。Grok B 沿用定选调音参数。片头三句截自当次正式录音，结算回放复用原发言。未调用对战模型，未改原局和记忆。听审与投稿分开，未取得新的立绘发布许可。

**剪辑接口**　[制作端渲染器](../../scripts/episode/render.ts) 的第六个参数可接收与定剪镜头一一对应的中文配音清单。先投影再绑定，非发言填 `null`。每条提供座号、画面原文和以秒计的字界数组，末项为读完时刻。制作端只为本次选中的镜头提供 `/dubbing/{镜头下标}.wav`，使用 24 kHz 单声道干声。音高与速度在混音前已确定。发言卡按下一页首字翻页，外挂字幕按录音分句，整片音轨标记为中文。旧日语导出和不带人声的剪辑沿用原流程。

**本机复查**　`reports/productions/nine-table/inspection/` 下的 `voice-export.ts --check` 可通过 `node --import tsx` 离线核对原局和引文。录音选择和字界存于 `dubbing/`。仅改字幕时运行该目录的 `subtitles.mjs` 核对差异，加 `--save` 写回。换录音时依次重做 `master.mjs`、`align.mjs`、`../voice-export.ts`，随后用 `qc.mjs` 从 MP4 核对 41 处人声并更新串听，`listening.mjs` 更新页面，`listen-test.mjs` 验证操作。时间变化后另核串听切点和投稿备忘。上述步骤可复用本机录音，不用重开对局。新合成单独通过本机 `volc-take.mjs` 的 `--record` 开关执行。

**本次核对**　整片正常播放至结束。按时间戳逐帧解码 7,690 帧，核对 75 处画面。混音后的 41 处人声与干声逐一比对，未发现错位或截断。132 条外挂字幕与镜头逐字相符，最短 1.24 秒，另附 16 个章节。
