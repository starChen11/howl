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

录制结果保存在 `episode-01-check/` 下。阶段中断时保留最近成功保存的比赛或复盘，不自动重开。日语稿不落盘。命令行不支持恢复中断的比赛或问答。

## 选片和剪辑单

```powershell
node --import tsx scripts/episode/export.ts --project=show --episode=01 --sheet
node --import tsx scripts/episode/export.ts --project=show --episode=01 --listen=1,2
node --import tsx scripts/episode/export.ts --project=show --episode=01 --questions
```

`episode-01-check/editor/public.json` 只列可用的白天发言。按 `line` 序号选听，`line-1.wav` 等文件采用成片实际对白时间轴，包含调速和静音处理。最后一条命令另存 `review.json` 和 `speeches.json`，含赛后信息，不能带到局内画面。

把选择写入同目录的 `edit.json`。下表对应[剪辑单校验](../../scripts/episode/editor.ts)，仅填需要调整的项目。

| 字段 | 内容 |
|---|---|
| `version` | 固定为 1 |
| `opening` | B、C 两版共用的预告段落，按对局顺序排列。每段含 `marker`、`text`、`from`、`to` 和 `seconds`。从公开表复制原句标识和连续的中文字串。起止秒取试听 WAV 的实际切点，镜头秒数须覆盖原声及 0.18 秒起音余量 |
| `story` | 单人版的 `character` 和独立 `opening`，其中必须有主角本人的公开发言。封面、片名和收尾选用主角与片头中首位与她同场发言的角色，只有主角发言时仅展示她本人 |
| `interviews` | 四个不同问题的 `marker`。若没有主角的问题，单人版沿用以她为主的问答选择 |
| `pickups` | 试听选中的补录编号数组，同一句只能选一个，删除该项即可回到原声 |

脚本核对来源、文字包含关系、顺序和录音范围。语义是否连贯、录音与摘录的中文是否逐句对应，仍由 Agent 听校。无 `--edit` 时使用自动剪辑和原声。指定镜头没有可用配音时，先核对来源，不能以别人的录音顶替。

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

打开 `episode-01-check/draft/index.html` 比较四版。另可用 `--opening roles` 只预览隐藏模型的身份版，或用 `--preview` 出静帧。定稿时去掉 `--draft` 分别执行导出和组装，先核对目的地以免覆盖同名文件。系列目录使用 `screening.ts --project=show --series=01,02 --stories`，只列同一项目已定稿的集号。

发布时只交付获选视角的影片、封面与对应字幕章节。多视角目录包含全部身份。内部目录有完整素材、录音和对照文件，不外发。成片不自动上传。
