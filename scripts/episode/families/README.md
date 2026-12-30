# 《警长，顺序反了！》九家中文对局样片

这是一局**编排试演**，用于听和看角色。九席名称、按社区形象绘制的 Howl 立绘与[中文定选](../../voice-audition/README.md#中文声线定选)对应。Agent 写好各席选择、发言、夜间心声、赛后问答与选票。正式引擎按座次和规则裁决，只有全知视角进入本片。未请求九家模型参赛，不进入真实片库、联赛和角色记忆。

## 在本机看片

打开 `reports/productions/half-vote/index.html`，用章节跳转，或点某席头像，在右侧逐句选听、连续播放该席发言。单席列表不重复收录片头和回看。可单独打开同目录的 `half-vote.mp4`，另有 `half-vote.srt` 和 `chapters.txt`。片内有发言卡，SRT 供剪辑，句内时间按字数估算。

| 约从这里看 | 试听点 |
|---|---|
| 00:00 | DeepSeek 问、GEMINI 抢答、Grok 反问。三句来自正片原声。 |
| 01:45 | 注意 GEMINI 和 DeepSeek 的语气是否容易区分，再听 OPUS 和 KIMI 分别如何抠字眼。 |
| 03:14 | GPT 和 QWEN 轮流商量战术。二者共用基础预设，保留不同音高、表演指导和后期。 |
| 04:58 | DOUBAO 出局前的提醒，紧接两句按原顺序回放的证词。 |
| 05:42 | 九组问答，包含 GLM 的冷笑话、奶茶和火锅的后续。最后是九票评奖和获奖感言。 |

## 看头像和表情

点看片页下方的「头像与表情」进入同目录的 `portraits.html`。选过单席后会直接打开该席。左右键换角色，上下键换常态、自信、失落、狡黠。点头像或立绘可看原尺寸，点「并排看原设」可核对服饰和道具。点「看片与选听」返回这位角色的发言列表。

- 与[原角色表](../../../src/client/characters/roster.ts)一样，每席用一张独立方头像和四张透明半身像。九席共 45 张，均在 `reports/productions/half-vote/art/`。每席文件是 `<key>-avatar.png`、`<key>.png`、`<key>-confident.png`、`<key>-sad.png`、`<key>-smirk.png`。按座次，`key` 取 `gpt`、`claude`、`gemini`、`deepseek`、`grok`、`kimi`、`glm`、`qwen`、`seed`。本机 `prompts.md` 留有重绘输入和提示词。
- [本片选角](portraits.mjs)只替换导出时的角色资料，真人局与其他影片继续使用原有角色。[放映器](stage.mjs)沿用 Howl 的发言卡、夜间行动、投票、复盘和颁奖画面。头像用于座次、名牌和投票。主讲半身像按阶段选表情，[剪辑表](edit.mjs)可逐句调整，预告与回看沿用原句表情。
- GPT 和 Grok 使用横幅立绘，让双翼、龙尾和双刃斧留在画内。建议核对 00:05 的 Grok 反问、05:33 的两人同框和 05:46 的 GPT 回答。看表情变化可对照 04:58 和 07:15 的 DOUBAO。

本轮把 QWEN 的狡黠收成一条细嘴线，保留眨眼。DeepSeek 从常态重新画，双眼睁开，侧发拢向脸颊，闭口微微勾起嘴角。打开 `studio/smiles.jpg` 看两人的前后对比，`studio/deepseek-faces.jpg` 按相同比例并排展示常态、上一稿和新狡黠。`smiles-preview.mp4` 从成片截出两人的局内和复盘发言，共 19.4 秒。原稿在本机 `studio/before-qwen-deepseek/`。

本机另存了上一轮修订的 `studio/expression-update.jpg` 和 `expression-preview.mp4`，前者是四张表情的前后对照，后者按时间顺序从成片截取四句发言，约 24 秒。后续改绘时以各席常态为底图，在发言卡尺寸下检查以下细节。

| 成片时间 | 表情 | 演绎参考 |
|---|---|---|
| 00:40 | GPT · 狡黠 | 看出破绽，目光放松，嘴角轻扬。 |
| 01:23 | GEMINI · 自信 | 直视对方，用一条细线画闭口笑。 |
| 02:03 | OPUS · 狡黠 | 听出措辞里的矛盾，微挑眉，带着礼貌的笑意反问。 |
| 06:49 | GEMINI · 狡黠 | 问起奶茶时轻轻眨眼，保留细嘴线。两张 GEMINI 的下唇都保持自然肤色，去掉厚粉色唇妆和明显唇光。 |

## Grok 原声精修

打开 `reports/productions/half-vote/grok-clarity/index.html`。参考[牢大百科第 10 期约 00:34](https://www.bilibili.com/video/BV1NiHn6RExP/?t=34)里 Grok 的轻快起音、迅速接话和短收尾。只回听公开片段，不将原片声音用于制作。以主创选定的第三轮 C 为基准，保留 Myra 和原台本的演绎提示。旧版 `grok/` 的 A 至 E 仅存档。

| 版本 | 做了哪些处理 | 建议听哪儿 |
|---|---|---|
| 样片原版 | 直接引用本片的七句干声 | 点名的音高、语速和停顿 |
| 精修 01 | 七句都从原始火山录音重新调音。保留原版变调量和剪点，改用窗化 sinc 插值，压柔突出的共鸣，恢复气息细节 | 「小猫」的上扬、「教教我」的尾音 |
| 精修 02 | 以 01 为底，六句在气口后接入同一 Myra 的补录。沿用原提示，补录时火山音高 0、语速 1，逐段调回放速度并对齐响度 | 「我要真是」「怎么一出局」开始的反问 |

- 按 0、1、2 对比同一播放位置。点「从改动处轮听」可从补录前约四分之一秒开始比较。绿色波形标出补录范围。01 和 02 在这些范围外的干声逐样本相同。「猫爬架」沿用整句 01，轮听跳过重复的 02。星标只存在本机。
- `line-6.wav` 和 `line-1.wav` 分别是「九号，教教我」和「小猫」的三版对照。顺序都是原版、01、02。选「实机对话」可比较竞选、质疑归票、次日决断和三人复盘。三段视频均约 65.8 秒，保持原有配乐、发言卡和另外三席的对白。
- [剪点与补录参数](grok.mjs)只对应这七条已听过的录音。[调音处理](grok-master.mjs)沿用原版时长。补录即使使用相同参数，重新生成后也要复听并核对气口。

样片干声就绪后，在仓库根目录运行以下两条离线命令。第一条核对六条入选补录及本片累计用量，第二条将原始录音、本片干声、补录和既有美术装入独立的 `grok-clarity/` 目录。原片保留。

```powershell
node --import tsx scripts/episode/families/record.mjs --grok
node --import tsx scripts/episode/families/pack.mjs --grok
```

本次新增 7 条火山补录，其中「猫爬架」未入选。连同原片 64 次和上一轮试音 45 次，本片累计 116 次。未发起新对局。

## 离线复做

从仓库根目录执行。需要本机 Chrome、上述 45 张 PNG 和本片火山录音缓存（`reports/productions/half-vote/studio/`）。只有立绘室的「并排看原设」会读取 `reports/model-family-casting/reference/` 下的社区原图。媒体与录音不随仓库发布。仅内部非商业试镜，立绘来源与许可登记见看片页和[选角资料](../../voice-audition/families/cast.mjs)，公开发布前另核使用范围。

```powershell
node --import tsx scripts/episode/families/record.mjs
node --import tsx scripts/episode/families/pack.mjs
```

第一条只跑编排对局、核对待录数量和累计用量。第二条从缓存重建成片、看片页与立绘室。为第二条加 `--voice` 可只准备干声，加 `--proof` 则排版并检查分镜，不编码视频。离线流程不调用模型或配音服务。

- [台本与逐句演绎](script.mjs)和[行动表](game.mjs)按剧本种子 2486 重放。通过 `recordMatch`、`assembleFilm`、`projectFilm` 生成镜头。夜间独白取本次行动的 `reason`。对局投票由引擎计数，赛后按九席一人一票计数。
- [选声](casting.mjs)读每家定选首句的参数，替换文本和单句演绎。补录需在已获授权的范围内，由服务端单独运行 `node --env-file-if-exists=.env --import tsx scripts/episode/families/record.mjs --limit=N`。将 N 换为已授权的本片累计上限，失败也计入，缓存命中不重录。此命令会消耗火山额度。
- [剪辑](edit.mjs)的五处原声切点以这版录音为准。更换录音后，先核听切点两侧的气口，再做全片导出，避免混入相邻音节。成片录音与角色的对应关系在本机 `studio/readings.json`，镜头与时间在 `studio/timeline.json`。

本次成片 1920 × 1080，约 448.8 秒，92 个镜头，17 个章节。原片 57 句独立台词共用 64 次火山请求（含 7 次补录）。逐句听过干声，按 MP4 解码结果核对 62 段语音与 92 个镜头的中间帧。已实测在本地 Chrome 切章节、选角、单席连播和立绘室 45 张图的加载与切换。另核对了 Grok 三版精修对照视频的 30 段发言和七句干声长度。
