# Howl 声音选秀

手工试听工具，使用虚构对白。试镜与真实对局分开，选声不会改动已上线的声线分配。

## 模型家族中文试镜

### 中文声线定选

主创在「中文试镜 03」确认了九席和一位备选，随后将 Grok 定为 07 × 14 复选 B。后续模型家族配音以[定选表](families/final.mjs)为准。第二轮与第三轮试镜中的 `picks` 仅记录当时的样片推荐，不代表定选。

| 模型 | 试听页选择 | 录音来源 |
|---|---|---|
| GPT、OPUS、GEMINI、DeepSeek、KIMI、GLM、QWEN | C | 第三轮 C |
| Grok | B | 07 × 14 复选 B，使用 14 的原录音并参考 07 调音 |
| DOUBAO | 上轮 | 第二轮实际入片的 A |
| MiniMax（备选） | C | 第三轮 C |

Grok 的[复选 B](../episode/families/README.md#grok-音色复选)保留 14 的气息和连读，逐句略微加速、升调，按 07 调整共鸣。[七句定稿](../episode/families/grok-final.mjs)记录了原始请求、调音参数和文件校验值。新台词沿用 14 的基础配置和 B 的音色方向，另听新录音再决定微调幅度。

配音按模型家族绑定。GPT 与 QWEN 使用同一基础预设，GEMINI 与 DeepSeek、Grok 与 OPUS 也分别共用一个预设。各自的音高、演绎和后期不同，保留完整配置，不按预设 ID 合并。试录中的角色要求和单句补录见[第三轮](families/third.mjs)及[第二轮](families/take-two.mjs)。新台词延续角色要求，按实际语境写单句演绎。

- [九人完整中文对局试演](../episode/families/README.md)位于 `reports/productions/half-vote/index.html`。可按席位连播同一家在局内、心声或赛后问答中的表现。此片由 Agent 编排，使用定选参数录制 57 句新台词。
- 初选短片存档位于 `reports/model-family-casting/final/index.html`。九人主片有 20 句，MiniMax 备选片有 2 句。点右侧头像切到对应模型发言。旧台本中的 Grok 保留初选 C，片内有当前定稿入口。
- 干声位于 `reports/model-family-casting/final/listen.html`。在地址后附加 `#grok` 可直接连听复选 B 的七句原声。历史试听页的浏览器偏好不会改变定选。
- 仓库根目录运行 `node --import tsx scripts/voice-audition/families/pack.mjs --final` 即可离线重建。需要本机原图、图录、`second/audio/` 与 `third/audio/` 中的初选录音，以及 `reports/productions/half-vote/grok-07-14/audio/` 中的 `B-0.wav` 至 `B-6.wav`。不调用配音接口，不改写前几轮。

### 首轮试镜

在本机 Chrome 打开 `reports/model-family-casting/index.html`。点播放可连看三段，点右侧头像跳到该模型下一句，点「重听本句」回到当前发言开头。打开 `listen.html` 可按模型听无配乐录音，打开 `album.html` 可查看完整立绘与出处。

| 本地文件 | 试镜内容 | 听看重点 |
|---|---|---|
| `table.mp4` | 《谁把逗号吃了？》20 句 | GPT、OPUS、GEMINI、DeepSeek、Grok、KIMI、GLM、QWEN、DOUBAO 依次为 1 至 9 号。看谁抢话、谁查原句、谁下判断 |
| `sisters.mp4` | 《谁是姐姐？》5 句 | GPT 6.2 Astra 与 Sol 先念同一句再互相打趣。成熟版和年轻版均为选角示例，型号名称沿用主创示意 |
| `reserve.mp4` | 《这段别剪》2 句 | MiniMax 单独试配导演口吻，保留九人主阵容 |

每句一张静态试镜页。只用模型名、普通话女声与中文台词。曲目复用项目已有的《窗边的约定》和《散场以后》。片中发言均为编写的试音稿，不计作模型实战表现。OPUS 沿用 Claude 家族，DOUBAO 选用带豆包头套的 Seed 形象，Sol 使用原作者视频收录的 Q 版展示帧。

### 本机重做

1. [立绘清单](families/cast.mjs)的 `sources` 把本地文件名映射到 [AI Girls Atlas](https://github.com/HABAI182/ai-girls-atlas/blob/main/THIRD_PARTY_NOTICES.md) 的收录路径和 SHA-256。将获准用于此次试镜的 11 个原文件按清单放入 `reports/model-family-casting/reference/`，打包会逐图核验。主图来自 [ZipZipPipe 设定集](https://www.pixiv.net/artworks/148186519)，Q 版来自[同作者展示视频](https://www.bilibili.com/video/BV1tE9XBbErS/)。DeepSeek 原型由上善无形创作，女仆版为 ZipZipPipe 二创。保留逐图署名与使用说明，仅供本机非商业试镜。公开制作时另核授权。
2. 已有录音时直接运行 `node --import tsx scripts/voice-audition/families/pack.mjs`。脚本从 `studio/` 选择与当前文本和表演参数完全匹配的录音。只读本地素材，合成 MP4、海报、SRT、图册及试听页。录音不齐会停下，打包不会发起付费请求。只检查立绘时可单独运行 `node scripts/voice-audition/families/album.mjs`。
3. [试听稿与表演方向](families/readings.mjs)使用火山 Seed TTS 3.0 的中文女声预设。换行只控制排版。正文、声线、音高、语速或演绎改变才需要新录音。首轮合成 32 条，包含 OPUS、GLM 和 MiniMax 的 5 条重录，成片选用 27 条。现有克隆槽和历史选秀均保留。原图、试听音频、成片及制作缓存都留在本机的 `reports/` 下。

只有需要新录音且已获该批费用授权时才运行下面的命令。第一条只试前五句，第二条补录整套缺失项。调用前确认本机已配置火山密钥。补录后再运行上面的离线打包命令。

```powershell
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --families --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --families
```

### 第二轮同句试听

打开 `reports/model-family-casting/second/index.html`，点「三版连听」依次听旧版、A、B。勾选「盲听」可隐藏入片标记和听感提示。用右侧下拉框记录偏好，在「汇总选择」复制结果。选择保存在当前浏览器，仅供反馈。点「看九人合录」进入 `second/film.html`。主片仍为《谁把逗号吃了？》，片尾可连播 MiniMax。GPT 双型号保留在首轮。

对照牢大百科的公开片段，用听到的语速、音区和句尾变化指导试配。使用[火山中文预设女声](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)，未确认原片具体音色或供应商，未上传、克隆或混入原片录音。下表记录当轮样片的暂选，最终采用版本见[中文声线定选](#中文声线定选)。

| 听感参照 | 本轮入片 | 对照重点 |
|---|---|---|
| [第 10 期 00:22 起](https://www.bilibili.com/video/BV1NiHn6RExP/?t=22) | GPT B、OPUS B、Grok A、GEMINI A | GPT 短句收尾，OPUS 参考 Claude 带笑接话，Grok 高而脆，GEMINI 圆润、拖长尾音 |
| [第 11 期 00:17 起](https://www.bilibili.com/video/BV1ctpD6iE51/?t=17) | DeepSeek A、DOUBAO A | 前者急着辩白，后者用平稳的普通话帮人解围 |
| [第 13 期 00:47 起](https://www.bilibili.com/video/BV116nt63ED1/?t=47) | QWEN B | 千问说话有分寸，反问时咬字干净 |
| 本轮未找到能逐人核对的片段 | KIMI A、GLM B、备选 MiniMax B | 轻声读笔记、冷面拆台、片场叫停，按对话需要试配 |

离线重做用 `node --import tsx scripts/voice-audition/families/pack.mjs --compare`。保留首轮的 `reference/`、`audio/`、页面以及本轮的 `second/studio/`。新片只写入 `second/`。同一模型全程用同一个预设。旧版只平衡音量和首尾留白，新版另收紧句中长停顿，部分长句保调提速。入片版和试听页共用处理后的 WAV。首轮成片和游戏里的声线分配不变。

[第二轮选声](families/take-two.mjs)复用首轮对白。本次共合成 36 条，保留 20 条入围试音和 12 条后续台词。其余 4 条试录不再生成。只有在另获费用授权后才使用 `seed.mjs --families-compare` 补缺，调用方式与上文相同。空缓存时带 `--sample` 只生成 20 条入围试音，不带时生成全部 32 条。已缓存的相同请求会跳过。

### 第三轮中文选声

打开 `reports/model-family-casting/third/index.html`，这轮每人都有 A、B、C 三个候选。字母在同一角色的所有台词中固定。样片用声默认隐藏，勾选后可以看到「入片」。用 `third/film.html` 看九人配乐样片和 MiniMax 备选短片。

1. 点「七人快听」，约 62 秒。每人先听上轮，再听第三轮样片的同一句。右上角链接直达牢大百科的对应时间点，跳转前会停止本地播放。
2. 选人、选台词，点「四版连听」对比上轮和 A、B、C。点字母试听，再连听这条声线的全部台词。留意 GEMINI 从抢话到小声提问的变化，以及 GPT 追问与查杀时的收尾。
3. 用「选 A」等按钮或「都不合适」记录意见，再点「从头听九人对话」。同一人整段跟随选择，未选或都不合适时暂用样片版。MiniMax 单独听。选择保存在当前浏览器，可用「复制选角单」导出，不改动样片或游戏。

| 原片对照 | 第三轮样片暂选 | 重点 |
|---|---|---|
| [第 10 期](https://www.bilibili.com/video/BV1NiHn6RExP/?t=22) | GPT B、OPUS A、Grok B、GEMINI C | GPT 用偏低的轻声，OPUS 参照 Claude 的带笑接话，Grok 尾音短促，GEMINI 语调跳跃 |
| [第 11 期](https://www.bilibili.com/video/BV1ctpD6iE51/?t=17) | DeepSeek B、DOUBAO B | 前者拔高音调、急着辩白，后者用日常音量帮忙理清经过 |
| [第 13 期](https://www.bilibili.com/video/BV116nt63ED1/?t=47) | QWEN C | 先哄人，再轻快反问 |
| 未找到可逐人核对的片段 | KIMI C、GLM A、MiniMax A | 翻出证据、慵懒拆台、突然叫停 |

本轮 200 次请求中有 197 条录音，含 32 条预设音色初筛。另有一次接口试探被拒，两次补录连接超时。只向火山发送自写台词和合成参数。参考片段仅用于本机听辨与音区、音色、节奏对照，原作者使用的供应商与预设未确认。未克隆、上传或混入原片声音。三轮编号相互独立。

[选声表](families/third.mjs)只保留 66 条入围录音的生成参数。每名模型的三版分别用不同预设，样片十人各用一种预设。打包时按每版统一微调回放速率和高频，再平衡音量、收短长静音。GEMINI 最后一句在气口之后调低音量。试听与样片用同一份干声。

- 离线重建用 `node --import tsx scripts/voice-audition/families/pack.mjs --reference`。保留首轮图录与 `reference/` 原图、`third/takes/` 录音缓存。上轮的 `second/audio/` 若不完整，页面只提供 A、B、C，隐藏跨轮快听。
- 空缓存补录会消耗火山额度，需另获授权。沿用上方命令，将 `--families` 换成 `--families-reference`。带 `--sample` 最多 30 条首句，不带时最多 66 条。相同请求复用缓存。仅调整入片选择或后期参数时直接离线打包。

以下保留历史角色的选声记录，包括[三人初选](cast.mjs)、[精修版三人对话](finals.mjs)和[堇雾专场](sumire.mjs)。

## 日语配音定选（九位角色已定稿）

三人对话使用日语配音、中文台词。第四轮的 `reports/voice-audition-sumire-takes/Howl-JA-C.wav` 和同名 MP3 是确认过的完整组合，依次包含闲聊、质疑和推理。以这份录音为听感基准，重新合成时演绎可能略有差异。

| 角色 | 确认版本 | 演绎与处理 |
| --- | --- | --- |
| 桃奈 | [T3 · 日系萌音](finals.mjs) | 第一条克隆声，音高 +2，语速 1.02 倍，轻快、有弹性 |
| 雪音 | [Y2 · 温柔小雅](mix.mjs) | 在 Y1 原录音上提速 6%，缩短部分句中长停顿 |
| 堇雾 | [第四轮 C · 轻声亲近](sumire.mjs) | 沿用第三轮 01「温柔淑女」，音高 +2，语速 0.98 倍，轻柔气声，尾音自然下落，保留句中停顿 |
| 绯樱 | [六人复选 B · 傲娇反问](recast.mjs) | 预置「俏皮女声」，音高 +2，语速 1.05 倍，反问带一点挑衅，收尾利落，缩短部分句中长停顿 |
| 铃兰 | [五人精修 B1 · 暖甜陪伴](refinements.mjs) | 预置「心灵鸡汤」，音高 +2，语速 0.99 倍，温婉连贯，缩短部分句中长停顿 |
| 青岚 | [五人精修 C3 · 轻甜含笑](refinements.mjs) | 预置「流畅女声」，音高 +1，语速 1.02 倍，清爽带笑，只匹配音量，保留自然停顿 |
| 薄荷 | [三人精修 M3 · 灵巧推理](tempo.mjs) | 预置「活力小满」，音高 +2，语速 1.02 倍，发现线索时语气变亮，保留自然停顿 |
| 星璃 | [双人精修 X2 · 轻声耳语](duo.mjs) | 预置「团子」，音高 +2，语速 1.12 倍，轻声带笑，用日语短句，句中连续安静段最多保留 160 毫秒 |
| 柚希 | [短句专场 V1 · 原版短句](yuzu.mjs) | 预置「儿童绘本」，沿用六人复选 A 的音高 +1、1.09 倍语速、元气演绎和停顿处理，使用 U2 的日语短句 |

堇雾的 C 指 `TAKES` 中的 `take: 'C'`。早期选秀的 C 组是文字设计音色，精修页的「推荐组合」是当轮候选，都与本次定选分开保留。

本机 `reports/voice-audition-selected/` 留存定选时的三场对话，均有 WAV 和 MP3。前三人的组合用 `Howl-JA-T3-Y2-C`，星璃、柚希、薄荷、绯樱、铃兰、青岚依次用 `Howl-JA-01-X2`、`Howl-JA-02-V1`、`Howl-JA-03-M3`、`Howl-JA-04-B`、`Howl-JA-05-B1`、`Howl-JA-06-C3`。

## 九人双语对话《谁来洗杯子？》

用 Chrome 打开本机 `reports/voice-audition-ensemble/index.html`。默认选中中文，选「日语配音」从当前句重新开始，两版都显示中文台词。选「中日交替」逐句先听中文再听日语。点「中 → 日」只对比这一句，听完停在原模式的该句开头。点头像跳到该角色的下一次发言，点「从头播放」听当前模式的完整对话。

同目录的 `Howl-ZH`、`Howl-JA`、`Howl-ZH-JA` 分别为中文、日语和逐句对比，每版均有 WAV 与 MP3。页面和导出的三版使用同一批录音。含克隆声的文件只保留在本机。

[虚构台词与配音表](ensemble.mjs)中九位角色各有两句发言。按立绘编号安排这次的座位，中日两版沿用同一套定稿音色、音高、语速、演绎和停顿处理。桃奈使用项目克隆声池第一条，雪音从 Y1 合成结果制作 Y2。日语用简洁的口语表达，保持座位号、查验结果和发言顺序一致。

前两条命令需火山合成授权和额度。第一条可选，试录开头两句的两种语言。第二条跳过已有录音，初次录制含试读共 36 条。第三条只需本地录音和 FFmpeg，不调用云端。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --ensemble --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --ensemble
node scripts/voice-audition/pack.mjs --ensemble
```

## 柚希短句专场

打开 `reports/voice-audition-yuzu/index.html`，默认从「轻松闲聊」开始。点「五版对比」依次听原版 A、V1、V2、V3、上轮 U2。场景旁可切换 A 和 U2，点箭头逐句对照。点「揭晓侧重」看风格和本场柚希的发言时长。首选单独保存在本机，星璃 X2 等五位已定稿角色只供回听。

五版都用「儿童绘本」。A 和 U2 复用原录音。[三条新录音](yuzu.mjs)都用 U2 的日语短句和 A 的音高 +1，中文台词不变。

- V1 沿用 A 的元气演绎、1.09 倍语速和停顿处理，只换台词。
- V2 沿用 A 的演绎，改用 U2 的 1.22 倍语速和句中最多 120 毫秒的安静段。末句的三号用平假名标音。
- V3 沿用 U2 的演绎、语速和停顿处理，只把音高从 0 调回 +1。

同目录的 `Howl-JA-02-compare` 是闲聊首句对比，`Howl-JA-02-question` 是追问对比。柚希最终选定的三场完整对话为 `Howl-JA-02-V1`。保留两组对照、五组定稿和十句固定搭档录音。前两条命令需火山合成授权和额度。第一条可选，先试读三条闲聊首句，第二条跳过已有片段，含试读共 15 句。第三条用 FFmpeg 离线打包。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --yuzu --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --yuzu
node scripts/voice-audition/pack.mjs --yuzu
```

## 双人声线精修

打开 `reports/voice-audition-duo/index.html`，从「互相质疑」开始。点「五版对比」听这一句，或选一个新版本，点台词旁的箭头先听原版再听新版。点「揭晓侧重」可查看风格、音色和该角色在本场景的发言总时长，不含搭档。首选与之前各轮分开保存。

- 星璃按六人复选 B、X1、X2、X3、六人复选 A 排列。逐句对照默认用 B，也可从场景标题旁切换到 A。X1 沿用 B 的音色，X2 沿用 A 的音色，X3 换了预置声。
- 柚希按六人复选 A、U1、U2、U3、U4 排列。U1 和 U2 用 A 的音色，U3 和 U4 分别换了其他预置声。
- [七个新版本](duo.mjs)均重新录制。X1、U1 保留原日语台词。其余版本用意思对应的口语短句，中文台词不变。打包时只缩短句中的安静段，星璃最多保留 160 毫秒，柚希最多保留 120 毫秒。原版与定稿沿用各自前轮处理。
- 单人追问用 `Howl-JA-01-question` 和 `Howl-JA-02-question`。将 `question` 换成 `compare` 听闲聊对比，换成版本号听完整三场对话。薄荷 M3、绯樱 B、铃兰 B1、青岚 C3 只供回听。

保留六人复选的三组原版、四组定稿及十句固定搭档录音。前两条命令需要火山合成授权和额度。第一条可选，先录七条追问，第二条跳过已有片段，含试读共 35 句。第三条用 FFmpeg 离线打包。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --duo --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --duo
node scripts/voice-audition/pack.mjs --duo
```

## 三人声线精修

用 Chrome 打开 `reports/voice-audition-tempo/index.html`。默认从薄荷在「互相质疑」中的长句开始。点台词旁的箭头，对照基准和当前版本。点「四版对比」或「五版对比」听同一句，点「揭晓侧重」看变速比例或演绎方向。绯樱 B、铃兰 B1、青岚 C3 只供回听。本轮首选单独保存在本机。

- 星璃和柚希各用六人复选 A。S1、S2、S3 分别提速 6%、12%、18%。用 FFmpeg 的 `atempo` 对页面里 A 的同一份音频变速，保留音高，不重新合成或另剪停顿。两人的 S 编号与五人精修时的 A1 至 A3 分开。
- 薄荷保留五人精修 02。M1 沿用其音色，音高由 +3 调到 +1，调整语速和表演。M2 至 M4 改用三种其他预置音色。四条新录音保留句中气口，只匹配音量。[版本表](tempo.mjs)记录试听顺序和参数。
- 按角色编号 01、02、03 导出长句对照，如 `Howl-JA-03-question`。同编号的 `-compare` 用闲聊首句并保留搭档的上下句，`Howl-JA-compare` 串起三人的闲聊短版。用版本号替换 `question` 可听三场完整对话，如 `Howl-JA-01-S2`。

保留六组基准和十句固定搭档录音。前两条命令需要火山合成授权和额度，仅为薄荷录音。第一条可选，先听四条长句。第二条跳过已有片段，含试读共 20 句。第三条用 FFmpeg 离线打包。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --tempo --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --tempo
node scripts/voice-audition/pack.mjs --tempo
```

## 五人声线精修

打开 `reports/voice-audition-refinements/index.html`。沿用六人复选编号、三场对话和固定搭档。点「四版对比」听同一句，点「四版连播」听当前场景。每个角色的首选单独存于本机，与复选页分开。绯樱 B 只供回听。点「揭晓侧重」可看[本轮版本](refinements.mjs)的风格和音色来源。

- 星璃 A、柚希 A、铃兰 B 各保留一份上轮录音，用同一预置声新录三个版本。选中某一版后点台词旁的箭头，先听上轮，再听这一版。
- 薄荷用四条不同的预置声重新试配，编号 01 至 04。上轮的 A 和 B 仍可在复选页回听。
- 青岚上轮 C 用克隆声池第 6 条合成，音高 +1，语速 1.03 倍。点「听 C 首句降噪前后」，先听本场青岚第一句只匹配音量的合成结果，再听经过滤波、噪声门、频域降噪和停顿处理的上轮 C。C1 至 C3 均使用火山预置声，保留 C 的表演方向，只匹配音量。
- `Howl-JA-compare` 按编号播放五位待选角色的第一句。单人对照如 `Howl-JA-06-compare`，顺序同页面。将 `compare` 换成版本号可听完整三场对话，如 `Howl-JA-06-C3`。`Howl-JA-06-processing` 单独对照青岚闲聊首句的处理前后。

保留复选的五组录音和十句固定搭档录音。前两条命令需要火山合成授权和额度。第一条可选，每版先试读一句。第二条跳过已有录音，含试读共 16 版 × 5 句。第三条离线打包。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --refinements --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --refinements
node scripts/voice-audition/pack.mjs --refinements
```

## 六人原版初选

打开 `reports/voice-audition-originals/index.html`。六位角色各试配一条现有克隆声，顺序固定为 01 星璃、02 柚希、03 薄荷、04 绯樱、05 铃兰、06 青岚。[试配表](originals.mjs)只用于本轮试听。每条声线读相同的五句日语，使用统一的自然对话提示，保留默认音高、语速、停顿和底噪。打包时只匹配音量。

- 「六人对比」轮流播放同一句，「六组连播」按编号播放当前场景的六组三人对话。闲聊和推理的搭档是桃奈 T3 与雪音 Y2，质疑的搭档是桃奈 T3 与堇雾 C。
- 可以分别标记「可直接用」「待精修」「换声线」，再点一次取消。标记只保存在当前浏览器。「揭晓来源」显示当前角色在项目克隆声池中的序号。
- 同目录的 `Howl-JA-compare` 是第一句反问的六人短版。`Howl-JA-01` 至 `Howl-JA-06` 各含三段完整对话，均有 WAV 和 MP3。

重做时保留第四轮使用的搭档录音和相同的克隆声配置顺序。前两条命令需经授权，消耗火山额度。可选的第一条只录六人的第一句。第二条跳过已录的句子，含试读共 30 次。第三条用 FFmpeg 离线打包。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --originals --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --originals
node scripts/voice-audition/pack.mjs --originals
```

## 六人声线复选

打开 `reports/voice-audition-recast/index.html`。沿用初选的角色编号、三人对话和定稿搭档。点头像切换角色，点台词旁的对比按钮听同一句，点「两版连播」或「四版连播」听当前角色在本场景的所有版本。每位角色单独保存一个首选，再点一次取消。标记与前几轮分开保存，不会改变正式对局。

- 01 星璃、02 柚希、03 薄荷、04 绯樱、05 铃兰各有 A、B 两条不同的[火山预置音色](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)。点「揭晓侧重」看演绎方向和来源。[复选表](recast.mjs)记录了具体参数。
- 06 青岚默认试听 A。原版复用初选录音，A 用同一录音降噪并保留原时长。B、C 用同一克隆声重新演绎并降噪。新录音会缩短部分句中长停顿。选中 A、B 或 C 后，可逐句对照原版。
- 同目录的 `Howl-JA-compare` 按编号播放六人的第一句，角色之间留有较长停顿。`Howl-JA-01-compare` 至 `Howl-JA-06-compare` 是单角色对比。用版本字母替换 `compare` 可听完整三场对话，青岚原版用 `06-original`。均有 WAV 和 MP3。

保留初选的青岚五句原声、十句搭档录音和相同的克隆声配置顺序。前两条命令经授权才运行。第一条可选，每个新版本试读一句，共 12 次。第二条跳过已录的句子，含试读共 60 次合成。打包完全离线，需使用支持下文滤镜的 FFmpeg。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --recast --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --recast
node scripts/voice-audition/pack.mjs --recast
```

## 试听

用桌面 Chrome 打开本机 `reports/voice-audition/index.html`。样音、立绘和播放器已嵌在同一份文件里，播放不发网络请求。请把含克隆声音的页面和录音保留在本机。

日语版打开 `reports/voice-audition-ja/index.html`。配音使用日语，界面和五句台词保留中文。两种语言独立排序、评分和导出，跨页比较同一来源时先点「揭晓来源」。日语的「占い師」「白」「黒」「吊る」分别对应预言家、金水、查杀和投票出局。

1. 选角色和场景，点「连续对比」。编号在同一角色的五句台词里保持一致，各角色分别随机排序。点波形可跳转，点声线名可切换要评分的对象。播放器按同场样音的均方根电平调低较响的录音。
2. 逐句标记「一致」或「有误」，尤其核对座位号、身份、否定词和投票指向。每条声线综合打一次分，甜美度、角色感、自然度、情绪和辨识度依次占 30%、25%、20%、15%、10%。五句都一致且五项都打分才参与该角色排名。
3. 到「评分记录」查看结果。默认导出匿名 CSV，点「揭晓来源」后导出会附带来源。顺序和分数保存在当前浏览器的本地存储里，换文件路径或浏览器前先导出。

## 在仓库根目录生成

以下命令会调用火山语音合成并消耗额度。经授权后才执行，每组最多合成 15 句。只从服务端环境读取 `VOLC_TTS_API_KEY` 和项目已有的 `VOLC_TTS_VOICE_IDS`。传入组别可只做一组，已有同名片段会跳过。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs A B
```

| 组别 | 样音来源 |
| --- | --- |
| A | 按项目配置顺序抽前三条现有克隆声，依次给桃奈、雪音、堇雾，供这次固定对照。实际游戏会分配声线。 |
| B | 火山 3.0 预置的团子、温柔小雅和俏皮女声。 |
| C | 火山文字设计。先在平台确认可用的独立槽位，用角色的 `prompt` 设计声音。通过临时服务端变量 `VOLC_TTS_DESIGN_IDS` 按角色顺序以逗号分隔三项，暂不合成的位置留空。再单独运行上面的命令，将 `A B` 换成 `C`。工具只合成，不训练或覆盖音色。 |
| S | 手工导入的 Sound 预制配音，允许剪辑和补录，不参与接口计时。 |
| D | 仅用于手工导入实际调用 GPT-Live 获得的录音，不能用 S 组代填。 |

火山各组使用相同的游戏表演指令和流式接口。首包从发出请求计至首个音频事件，整段计至收到完整音频并完成服务端解码。两项均包含网络耗时，不含设计声线、生成发言和浏览器播放。

片段保存在 Git 忽略的 `reports/voice-audition/`。文件名为组别、角色下标（0–2）和场景下标（0–4），例如 `S02.json` 是桃奈的反击。JSON 中的 `audio` 为裸 Base64，`format` 为 `wav` 或默认的 `mp3`，`firstMs`、`totalMs` 为可选整数。不要写入密钥、音色 ID 或下载地址。更换台词或音色前先另存整轮目录，并使用新的输出目录和独立的评分记录，避免复用上轮样音和分数。

至少给每个角色准备两组完整的五句样音。以下命令离线重建同目录的 `index.html`，会跳过不完整的候选。样音和评分不随代码同步。

```sh
node scripts/voice-audition/pack.mjs
```

## 日语配音

生成和打包时都把 `--ja` 作为第一个参数。第一条命令同样消耗火山额度。手工导入的日语片段放在 `reports/voice-audition-ja/`，命名沿用上表。服务端用 `cast.mjs` 中按场景编写的日语台词和明确的日语语种参数合成，不会在浏览器里调用翻译。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --ja A B
node scripts/voice-audition/pack.mjs --ja
```

## 日语精修与三人对话

打开 `reports/voice-audition-finals/index.html`。这轮单独保存盲听编号、评分和对话搭配。点「三人对话」可选择原版、推荐组合或分别更换声线，点某一句只听该句。点「揭晓来源」后，单人试听和对话会显示相同的版本代号。

| 角色 | 上轮日语原版 | 精修候选 |
| --- | --- | --- |
| 桃奈 | T0，A 组第一条克隆声 | 同音色重新演绎。T1 自然元气，T2 清甜可爱，T3 日系萌音 |
| 雪音 | Y1，B 组温柔小雅 | Y2 用同一录音加快 6%，另缩短部分句中长停顿 |
| 堇雾 | J0，A 组第三条克隆声 | J1 与 J2 用同一录音分别做轻度、中度降噪 |

生成前确认克隆声顺序与上轮相同，并保留上轮日语的 `A0`、`B1`、`A2` 各五条 MP3 样音 JSON。第一条命令经授权才运行，最多调用火山合成 26 次，包含桃奈的 15 条单句和三人对话的 11 条新录音。已有文件会跳过。其余处理均在本机完成。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --finals
node scripts/voice-audition/pack.mjs --finals
```

仅第二条命令需要可执行的 `ffmpeg`，也可以通过 `HOWL_FFMPEG` 指定路径。需支持 `atempo`、`afftdn`、`agate` 和 `libmp3lame`。打包会在精修目录生成独立试听页，并导出原版组合 `Howl-JA-original`、推荐组合 T2 / Y2 / J2 的 `Howl-JA-dialogue`，均有 WAV 和 MP3 两种格式。单句原版保留上轮的原始音频。对话使用新台词，所有组合都做了音量平衡。

## 堇雾专场

打开 `reports/voice-audition-sumire/index.html`。桃奈固定 T3，雪音固定 Y2。每个场景只有堇雾更换声线。候选来自四个不同的[火山预置音色](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)，编号 01–04 在三个场景、不同浏览器和音频文件中保持一致。

- 选场景后点「四组连播」依次听四组完整对话，也可以点堇雾台词旁的「四声对比」只比较这一句。播放时点声线编号会从当前句切换。
- 点「标为首选」在当前浏览器记住一条声线，点「揭晓音色」查看每个编号的风格与音色名。
- 同目录的 `Howl-JA-compare` 短版保留桃奈的开场和雪音的接话，中间依次播放堇雾的四种反问。`Howl-JA-01` 至 `Howl-JA-04` 分别串联闲聊、质疑和推理，都有 WAV 与 MP3。

重做时保留上轮精修的 `T3-d0.json`、`Y1-d2.json`、`T3-d3.json` 及相同的项目克隆声顺序。前两条命令会消耗火山额度，需事先授权。第一条可选，每个候选试读一句。第二条跳过已有文件，完整一轮共需 24 句堇雾和 6 句固定搭档的新录音。最后一条用上文的 FFmpeg 离线打包，不调用云端。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --sumire --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --sumire
node scripts/voice-audition/pack.mjs --sumire
```

## 堇雾 01 精修

打开 `reports/voice-audition-sumire-takes/index.html`。这一轮沿用专场的三个场景、中文台词和日语配音。桃奈 T3、雪音 Y2 和堇雾原版 01 直接复用上轮录音。四个新版本都用 01 的预置音色，分别调整演绎提示、音高、语速和停顿。含笑版还在反问时加了短促的轻笑。

- 选 A 后，点堇雾台词旁的「原版 → A」先听 01，再听 A。换成其他版本时按钮会跟着变。「五版对比」按 01、A、B、C、D 的顺序播放同一句，「五组连播」按同一顺序播放所选场景的完整对话。
- 字母与音频文件固定对应。点「揭晓侧重」看演绎方向，本轮首选与上轮分开保存。同目录的 `Howl-JA-compare` 是反问短版，`Howl-JA-01` 和 `Howl-JA-A` 至 `Howl-JA-D` 各含三个完整场景，均有 WAV 和 MP3。

保留第三轮 01 组合的 15 条原始录音 JSON（含上文日语精修目录的三条）。前两条命令会消耗火山额度，需事先授权。第一条可选，每版试读同一句，共 4 次。第二条跳过已录的句子，四版各六句，含试读共 24 次。最后一条用上文的 FFmpeg 离线打包。

```sh
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --sumire-takes --sample
node --env-file-if-exists=.env --import tsx scripts/voice-audition/seed.mjs --sumire-takes
node scripts/voice-audition/pack.mjs --sumire-takes
```
