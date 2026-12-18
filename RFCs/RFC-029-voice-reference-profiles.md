# RFC-029 · 内置真人参考音频声线包（RFC-027 里程碑 B）

**Features**: F65
**Depends on**: RFC-025, RFC-027
**Rules**: ARCH-1, ARCH-9, SEC-5, DATA-3, RUL-21, RUL-24
**Complexity**: Medium
**Status**: Spec changed

---

## 1. 摘要

> **2026-12-17 CR-025 起（云端口径）/ 2026-12-18 §9 后续**：默认合成引擎改为
> RFC-030 的火山引擎 Seed TTS 3.0 云端（`audio/mpeg`）；本地 CosyVoice 3 sidecar
> 变成显式 `HOWL_TTS_PROVIDER=local` 的 developer fallback。本 RFC 的 20 条内置包、
> manifest、加载校验与旧 12 档兼容仍有效；默认云端每局从 `.env` 的
> `VOLC_TTS_VOICE_IDS` 按 `vpack-01`…`vpack-10` 顺序提供的 10 条 Seed 声线 ID
> 中抽 8 条互异、同局稳定；
> `vpack-11`…`vpack-20` 不进入云端池；本地 fallback 仍从 20 条包中抽 8 条。
> 参考音频、转写、清单与 WAV 仍只在本地使用、不上传云端。详见 RFC-030 §7 与
> `changes/CHANGE-REQUEST-025.md` §9。

2026-12-17 用户改变范围（`changes/CHANGE-REQUEST-024.md`）：RFC-027 里程碑 B 不做
「玩家上传有授权的参考音频」，改为项目**内置真人参考音频声线包**。先前提交的
RFC-029 上传草案尚未实现、未评审，由本文件整体取代（不再有 `vref-<uuid>` 上传档案）。

- 仓库 `audio/` 的 20 条女生录音是唯一声线来源。离线导入把每条裁成 5–30 秒、统一转成
  16 kHz 单声道 PCM16 WAV，并用本地 ASR 对**截取片段**自动转写；生成物入库。
- 运行时本地 fallback 每局为 8 个 AI 座位从 20 条内置档案里抽 8 条互不重复的声线：
  同局固定、下一局可换。默认云端只用其中前 10 条复刻出的 10 条 Seed TTS 3.0 声线
  （`vpack-01`…`vpack-10`），每局从 10 条中抽 8 条互不重复（同局固定、下一局可换，
  见 RFC-030 §7）。分配是 `gameId` 的确定性纯函数，只在服务端计算；不写 `GameState`、
  不发事件、不下发映射、不读身份。
- 合成入口仍是 RFC-027 的 `POST /api/games/:id/voice/synthesize { seq }`。**CR-025 起默认**
  走 RFC-030 的火山引擎 Seed TTS 3.0 云端 → `audio/mpeg`；本地 CosyVoice 3
  sidecar `/synthesize → audio/wav` 只在显式 `HOWL_TTS_PROVIDER=local` fallback 下使用。
  `voiceId` 仍来自包的 `vpack-NN`；sidecar 请求仍是 `{ text, voiceId, instruction }`。
  `voiceDirection` 与客户端队列不变。云端 10 条复刻声线由 `.env` 的
  `VOLC_TTS_VOICE_IDS` 按 `vpack-01`…`vpack-10` 顺序配置（CR-027）；不再从 20 条 vpack
  抽样后让未映射项回退单一的 `VOLC_TTS_VOICE_ID`。配置缺省/格式错时云端 TTS 不可用
  并回退浏览器语音（RFC-030 §7）。
- 原有 12 个 `voice-<persona>` 档案作为 A 阶段兼容层保留；有效包存在时，本地 fallback
  对局从 20 条里抽 8 条，默认云端从已映射的 10 条池抽 8 条，都不与 12 条混用。
- 没有玩家上传 UI、上传/列表/绑定/删除端点或授权声明；参考音频、转写与路径不进事件流、
  LLM prompt、客户端构建或任何静态路由。

来源：`PRD.md` FR-50（v0.14）、`FEATURES.md` F65 AC4（v1.8）、`changes/CHANGE-REQUEST-024.md`、
`changes/CHANGE-REQUEST-025.md`（含 2026-12-18 §9 后续）、
`RFCs/RFC-027-ai-voice-persona-delivery.md` §3.1 sidecar 契约、§3.2 A 阶段声线档案、§3.4 合成入口
与 §3.6 的 B 接口背景。里程碑 B 的验收全部以本 RFC §8 为准；RFC-027 不再列 B 的验收。

## 2. 边界与非目标

- 不改 `src/engine/`，不新增 action / event / `GameState` 字段，不改事件流、重放、复盘、存档或
  LLM 上下文。玩家自己的发言不播，语音可见性规则不变（RUL-21）。
- 不改 RFC-027 的 A 阶段事实：12 个人格声线档案与 `voiceProfileForPersona` 的映射保留；
  `voiceDirection`（人格 + phase + 该发言者自己的 claim）、`VoiceGate` / `TurnGate`、
  `VoiceStage` 队列、合成路由、客户端 `{ seq }` 请求和「503 → 浏览器语音 → 浏览器语音也失败
  才 off」的回退链不变。
- **不做玩家上传**：没有上传入口、文件选择、`consent` 勾选、档案列表、绑定/解绑/删除 API，
  也没有按会话归属的声线资料；不实现旧草案的 `vref-<uuid>`、`/api/voice-profiles*` 或
  `data/voice-profiles`。内置包是项目自带资源，不设用户的授权声明或审核流程。
- 参考音频、转写、清单与 WAV 只在服务端与 sidecar 的本地磁盘上使用：不上传云端、不注册静态 URL、
  不进客户端构建、不进 LLM prompt、不写日志。默认云端 Seed TTS 3.0 只接收台词文本、
  Seed 声线 ID 与演绎指令（D58 已明确接受文本出机）。
- 不做 voice conversion、模型微调或多人声纹分离；不把 ASR / ffmpeg 放进运行时，不新增
  Node/npm 依赖。离线导入只在制作仓库资源时执行。
- 原 A 阶段的 12 条参考文件做法（`services/voice/references/`，gitignored 的本机样本）保持原样；
  新包用独立目录，二者不能互相覆盖。

## 3. 内置声线包数据与离线导入

### 3.1 来源与 20 条档案 ID

`audio/` 下 20 个 mp3 是**入库源文件**（`git ls-files audio/` 应有 20 条），原文件不改。
下表是稳定的 ID ↔ 源文件映射；源时长由 `ffprobe` 于 2026-12-17 实测。截取的精确起止由
导入器写入 §3.2 的 manifest，不在本表硬编码。

| ID | 源文件 | 源时长（ms） | 导入处理 |
|---|---|---:|---|
| vpack-01 | audio/girl1-rili.mp3 | 16400 | 全段 |
| vpack-02 | audio/girl2-zuda.mp3 | 34240 | 截取 ≤30000 |
| vpack-03 | audio/girl3-shangtian.mp3 | 25180 | 全段 |
| vpack-04 | audio/girl4-neitian.mp3 | 26020 | 全段 |
| vpack-05 | audio/girl5-zaojian.mp3 | 56540 | 截取 ≤30000 |
| vpack-06 | audio/girl6-dongshan.mp3 | 19080 | 全段 |
| vpack-07 | audio/girl7-shuilai.mp3 | 21720 | 全段 |
| vpack-08 | audio/girl8-zhongqi.mp3 | 43560 | 截取 ≤30000 |
| vpack-09 | audio/girl9-huaze.mp3 | 27640 | 全段 |
| vpack-10 | audio/girl10-maoye.mp3 | 26800 | 全段 |
| vpack-11 | audio/girl11-dinggon.mp3 | 23360 | 全段 |
| vpack-12 | audio/girl12-yugong.mp3 | 22380 | 全段 |
| vpack-13 | audio/girl13-gaoqiao.mp3 | 42120 | 截取 ≤30000 |
| vpack-14 | audio/girl14-tianchun.mp3 | 30440 | 截取 ≤30000 |
| vpack-15 | audio/girl15-xiaocang.mp3 | 53820 | 截取 ≤30000 |
| vpack-16 | audio/girl16-husong.mp3 | 33460 | 截取 ≤30000 |
| vpack-17 | audio/girl17-shuishu.mp3 | 34560 | 截取 ≤30000 |
| vpack-18 | audio/girl18-youmu.mp3 | 34780 | 截取 ≤30000 |
| vpack-19 | audio/girl19-guitou.mp3 | 33760 | 截取 ≤30000 |
| vpack-20 | audio/girl20-chicheng.mp3 | 3560 | 全段 + 尾部 1440 ms 静音 → 5000 |

20 条源文件都是 44.1 / 48 kHz 双声道 320 kbps mp3。统一解码为 **16 kHz、单声道、16-bit PCM**
WAV 写入包中；不允许变速 / 变调 / 循环拼接。`vpack-01` … `vpack-20` 一一对应源文件，没有别名；
未使用的文件名或源文件不得成为可抽声线。

### 3.2 Manifest：20 条内置档案的元数据

生成 `voice-pack/manifest.json`（UTF-8，数组顺序固定为 `vpack-01` → `vpack-20`）：

```json
{
  "schemaVersion": 1,
  "packId": "builtin-20",
  "wavFormat": { "sampleRate": 16000, "channels": 1, "bitsPerSample": 16 },
  "entries": [
    {
      "id": "vpack-01",
      "sourceFile": "audio/girl1-rili.mp3",
      "sourceDurationMs": 16400,
      "clipStartMs": 0,
      "clipEndMs": 16400,
      "padEndMs": 0,
      "durationMs": 16400,
      "transcript": "<本地 ASR 对该片段的转写>",
      "wavFile": "wav/vpack-01.wav",
      "wavSha256": "<64 位小写 hex>"
    }
  ]
}
```

逐项字段与约束：

| 字段 | 约束 |
|---|---|
| `id` | `vpack-01` … `vpack-20`，唯一且与 §3.1 对应 |
| `sourceFile` | 仓库根相对 POSIX 路径，§3.1 的源文件 |
| `sourceDurationMs` | 源媒体时长（ffprobe），> 0 |
| `clipStartMs` / `clipEndMs` | 源音频半开区间 `[start, end)` 的毫秒坐标；`0 ≤ start < end ≤ sourceDurationMs` |
| `padEndMs` | 片段后补的尾部静音毫秒；仅 `vpack-20` 为 `1440`，其余为 `0` |
| `durationMs` | `(clipEndMs - clipStartMs) + padEndMs`，必须 5000–30000（含） |
| `transcript` | 对 `[clipStartMs, clipEndMs)` 片段自动转写；trim 后 1–500 字；只含原话，不含补静音 |
| `wavFile` | 固定为 `wav/<id>.wav`，相对 manifest 目录；不得由客户端或请求指定 |
| `wavSha256` | 该 WAV 字节的 SHA-256（64 位小写 hex） |

`transcript` 是档案元数据，也是导入结果可复核的证据；**当前不送模型**：CosyVoice 的 instruct
模式用 `ref_audio + instruction`，`voiceDirection` 的语气演绎优先，`/synthesize` 不新增
`transcript` 字段（沿用旧 RFC-029 Q-029-4 的结论，见 Q-029-4）。

### 3.3 离线导入：截取 → 规范化 → ASR → 写清单

新增离线工具 `services/voice/prepare_voice_pack.py`（默认从仓库根运行，读 `audio/`、写
`voice-pack/`；没有 `--in-place`，不修改源文件）：

1. **读源**：按 §3.1 的 20 条映射逐一检查源文件。用 ffprobe / ffmpeg 按内容识别容器，至少接受
   mp3、wav、m4a；其他格式、缺文件、数量不是 20 → 非零退出并说明哪一条，不写半成品。
2. **解码与截取**：用 ffmpeg 解码为 16 kHz 单声道 PCM16。源时长在 5–30 秒的直接用全段；
   > 30 秒的取一段连续、自然的语音窗口（以静音边界选起止，结果必须 5–30 秒），不得变速或变调。
   片段坐标写 `clipStartMs` / `clipEndMs`；选择失败则报错，不能悄悄截断到半秒。为了可复现，
   选段一旦确认就固化在 manifest 中，后续命令按这些坐标重做。
3. **补静音**：`vpack-20` 源只有 3560 ms（低于 5 秒下限）。按 **(assumption) Q-029-1**：保留
   0–3560 ms 全段，尾部补 1440 ms 静音得到 5000 ms，记 `padEndMs: 1440`；转写只覆盖原话。
4. **ASR**：对**最终截取的 WAV**（不是整条源录音）使用本机离线 Whisper 自动转写，语言由 Whisper 自动识别（2026-12-17 实测这批 20 条入库源录音均为日语；lead 裁决按实际语言转写、不造中文文本，见 §11）；
   不联网、不需要人工填写。去首尾空白并按 Unicode 归一化，结果必须 1–500 字；为空、超限或
   ASR 失败 → 整次导入非零退出，不写清单。可把 ASR 命令作为可注入的测试边界，但 CLI 无
   「人工输入 transcript」参数。
5. **输出**：写 `voice-pack/wav/vpack-01.wav` … `vpack-20.wav`（16 kHz / mono / PCM16）与
   `voice-pack/manifest.json`。先写临时文件再整体替换；只允许 20 条全部成功的清单落盘，
   `wavSha256` 与 `durationMs` 必须重算后写入。
6. **入库**：`audio/` 的 20 个源文件和 `voice-pack/` 的 20 个 WAV + manifest 都必须提交到 git
   （不能沿用 `services/voice/references/` 的 gitignore 规则）。运行时不需要重跑导入，不依赖
   ffmpeg 或 ASR 模型；仓库里也不提交 ASR 模型权重。

### 3.4 加载校验

服务端只从受控目录读 `HOWL_VOICE_PACK_DIR`（默认 `<repo>/voice-pack`），在 `buildApp` 时
**加载并校验一次**：恰好 20 条、id 唯一且合法、`durationMs` 与 WAV 时长一致且在 5–30 秒、
`transcript` 非空、`wavFile` 合规、`wavSha256` 与文件一致。任何一条不合法就判整个包不可用，
不挑选部分条目；之后进程内只读（不热重载，保证同局不换声）。加载失败只记不含转写/绝对路径的
错误日志，按 §4.2 的 A 阶段旧路径降级，服务照常启动。

## 4. 运行时：每局抽 8 条、同局固定、不写状态

### 4.1 抽样算法（只服务端派生）

新增纯模块 `src/server/voice/voice-pack.ts`，并按「`gameId` + 包版本 + 座位序」导出抽样。
算法不依赖可变 RNG，也不使用 `Math.random`：

```text
aiSeats = state.seats 中 isPlayer === false 的 8 个 seat，按 seat 升序
digest  = sha256("howl-voice-pack-v1:" + state.gameId)
pool    = 本地 fallback：包内 20 条 ["vpack-01", ..., "vpack-20"]
          默认云端：volcTtsVoicePool(env) = ["vpack-01", ..., "vpack-10"]（10 条逻辑池；S_ 值来自 env VOLC_TTS_VOICE_IDS）
order   = deterministicShuffle(pool, digest)                            // 传入池的确定全排列
assignment = aiSeats[i] -> order[i]  (i = 0..7)
```

`deterministicShuffle` 用 digest 派生的本地伪随机数执行等价于 Fisher–Yates 的洗牌，结果是传入池
的全排列；取前 8 条分给升序 AI 座位。**2026-12-18 CR-025 §9 起**，
`voiceAssignmentsForGame(pack, state, availableIds?)` 只从 `availableIds`（先过滤出包内 ID）
指定的池抽样：本地 fallback 不传（20 条），云端路由传 `volcTtsVoicePool(env)`
（env 合法时即 `SEED_TTS_MAPPED_VOICE_IDS` 的 `vpack-01`…`vpack-10` 10 条逻辑池；映射值来自
`VOLC_TTS_VOICE_IDS`）。因此云端 8 个 `vpack` 都在 10 条内，映射后 8 个 `S_` 声线互异；
`vpack-11`…`vpack-20` 不会进入云端池。选同一 `gameId` 的代表性取值、
重放重建、多次请求都得到同一映射；`gameId` 每个新对局是新的 `randomUUID`，所以下一局独立
重抽——**可换但不保证一定不同**（允许两个连续对局抽到同一组，不应人为「必换」）。同一
`gameId` 即使调用方复用同一个 `seed` 也不影响：抽样键是 `gameId`，不是 `seed`。

**不泄身份**：函数只读取 `state.gameId`、`state.seats[].seat` 与 `isPlayer`。不读
`seat.role`（真实身份/阵营）、`personaId`、存活、阶段、`AI_THOUGHT`、任何夜间信息或音频内容。
把同一 `gameId` 下的身份分配/人格映射对调，抽样结果必须完全一样。抽中的 `vpack-NN` 不通过
HTTP 响应、响应头、投影、快照或共享 API 类型返回；玩家只能像现在一样听到声音，不能据此
获得身份信息。

**不写 `GameState`**：不加字段、不新增事件/action、不改 `applyEvent` / `replay` / `project()` /
`GameEventMap` / `Zod` schema / 存档或复盘快照。`gameId` 是 `GameState` 里已有的稳定字段且会由
事件流重放出来，已足以派生同一映射。与「把映射存进 `GameState`」相比，派生没有第二份真相、
不需要经过投影白名单，也不会因状态序列化/重放而多一个可泄漏面。抽样函数对相同输入必须是
纯函数；不得把结果缓存进模块级可变全局。

### 4.2 与 12 个旧内置声线共存 / 替换

RFC-027 里程碑 A 的 12 个档案（`src/server/voice/profiles.ts` 的 `VOICE_PROFILES`、
`voiceProfileForPersona`）**保留不改**：12 项的数量、id（`voice-<persona>`）、人格映射与
`voiceDirection` 输出都不变；原有单测仍通过。

- **有效包已加载（正常路径）**：所有 AI 席位的 `voiceId` 不再按人格固定；本地 fallback 来自
  `vpack-01`…`vpack-20` 的每局 8 条抽样，默认云端来自 `vpack-01`…`vpack-10` 的 10 条已映射
  声线池每局 8 条抽样（映射后 8 个 `S_` 声线互异），同一人格下一局可抽到另一条。不允许
  一局里一部分 AI 用 `vpack-*`、一部分用 `voice-*`。
- **无包上下文**（直接调用 `voiceSynthesisRequest` 的旧单测、未接包的老代码）仍返回
  `voice-<persona>`，与 A 阶段逐字段一致。
- **启动时包不可用**（缺文件、清单非法）作为降级：该 app 实例整体沿用 A 阶段 12 档
  `voice-<persona>` 映射（行为与 RFC-027 相同），并记录一条错误日志。进程内不中途切换。
- 包有效时旧 12 条不会混入选择；本地 fallback 的「每局从 20 条抽 8 条、下一局可换」是
  里程碑 B 的独立口径；默认云端为「从 10 条已复刻声线抽 8 条、下一局可换」（RFC-030 §7）。
  RFC-027 只记已实现的 A 阶段事实，不再声明跨局固定档案。

### 4.3 合成链路（客户端与 API 不变；CR-025 后默认云端）

```text
VoiceStage → POST /api/games/:id/voice/synthesize { seq }                  （不变）
  → resolveSession、seq/可见性/speaker/玩家自己拒播                          （不变）
  → voiceSynthesisRequest(record, state, seq, voicePack?)                 （新增包参数）
       包有效：voiceId = voiceIdForSeatInGame(pack, state, speakerSeat, availableIds?)
               本地 20 条池 / 云端 env 10 条逻辑池 → vpack-NN
       否则：  voiceId = voiceProfileForPersona(seat.personaId).id        （voice-…）
       text 与 instruction 仍由原事件 + 规则计算                           （不变）
  → synthesizeVoice({ text, voiceId, instruction })                      （形状不变）
  → 默认：RFC-030 Seed TTS 3.0 云端（10 条由 env VOLC_TTS_VOICE_IDS 提供的映射；
         仅直接传未映射 voiceId 才回退 VOLC_TTS_VOICE_ID）→ audio/mpeg
    显式 local fallback：sidecar POST /synthesize → audio/wav
  → VoiceStage/VoiceGate/回退                                            （不变）
```

- `voiceSynthesisRequest` 第四个可选参数只提供「本局该席位的 `voiceId`」；不传时输出与现在
  逐字段相同。解析只在服务端进行；客户端请求仍只有 `{ seq }`，响应仍是音频字节（默认
  `audio/mpeg`，显式本地 fallback `audio/wav`），不加 `voiceId` 响应头或新字段。
  `voiceDirection(personaId, phase, 该发言者自己的 claim)` 不读声线包；包不改人格、语气、
  回合/计时。
- 同一席位的声线在所有相关语音事件（`SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` /
  `WOLF_CHAT_POSTED`）中一致，跨阶段/存活状态不变。
- `tts.ts` 的缓存键已包含 `voiceId + instruction + text`，天然按抽样隔离；RFC-030 起
  云端缓存键再加 provider/model/解析后的 Seed 声线。包在 app 启动时一次性加载，运行期
  只读，所以同局不会中途换声；云端 10 条池均由 env 配置映射，不再有整局回退同一单声线的情况；
  配置缺省/非法时云端 TTS 不可用并回退浏览器语音（RFC-030 §7）。
- 原有可见性 403、未知 seq 404、玩家自己 400、非语音事件 400 等不变。

## 5. sidecar 参考文件寻址

> CR-025 起本节只适用于显式本地 developer fallback；默认云端 Seed TTS 3.0 不会向本地
> sidecar 发送任何请求，也不上传参考音频/转写/清单。

`POST /synthesize` 请求体保持 `{ text, voiceId, instruction }`，**不新增字段**，Node 不向
sidecar 传文件路径、转写或任何表单数据。sidecar 按 `voiceId` 前缀解析到只读本地文件：

| `voiceId` | 参考 WAV | 说明 |
|---|---|---|
| `vpack-01` … `vpack-20` | `$HOWL_VOICE_PACK_DIR/wav/<voiceId>.wav` | 新内置包；16 kHz mono PCM16 |
| `voice-<persona>` | `$HOWL_TTS_REFERENCE_DIR/<voiceId>.wav`（及旧 `.txt`） | A 阶段 12 条，行为不变 |

- `HOWL_VOICE_PACK_DIR` 默认 `<repo>/voice-pack`；`HOWL_TTS_REFERENCE_DIR` 仍默认
  `services/voice/references`。Node 与两个后端（`services/voice/server.py`、
  `services/voice/mlx_server.py`）必须指向同一个 `HOWL_VOICE_PACK_DIR`；只服务端/进程环境
  读取，不进 client。
- `vpack` 白名单用 `^vpack-(0[1-9]|1[0-9]|20)$`；`/`、`\`、`..`、绝对路径、其他前缀一律
  400。白名单内但文件缺失 → 404。不得用客户端字符串拼路径或把路径写到响应里。sidecar 不
  读 manifest 的转写；`vpack` 不要求旧式 `.txt`（只有旧 `voice-*` 路径保持原来的 `.wav` +
  `.txt` 校验）。
- 两个 sidecar 后端都走同一寻址规则，`_refs` 内存缓存按 `voiceId` 复用加载结果即可；包是
  不可变内置资源，**不新增删除/上传/清缓存端点**，也不新增 `/references` 路由。
- `ref_audio` 交给模型的路径必须是上表对应文件，不允许按 `voiceId` 临时改成别的参考或
  旧 12 条。`voiceDirection` 仍通过 `instruction` 传入，模型的 instruct 模式不变；不把
  transcript 传进去。
- `HOWL_VOICE_PACK_DIR` 配错或该文件在运行中丢失：sidecar 返回 404，Node 映射为现有的
  `TTS_ERROR` → 503，客户端走既有「浏览器语音 →（浏览器失败才）off」链；不切换成旧 12 条
  声线，也不阻塞对局。

## 6. 安全与隔离

- **服务端专属**：manifest / 转写 / WAV 只由 `src/server/voice/` 和 sidecar 本地读取；
  `src/shared/` 与客户端不新增任何声线包类型，不新增 API。不得注册 `/voice-pack` 静态路由；
  任何 `GET /voice-pack/...`、清单或 WAV 的 HTTP 路径都是 404；合成响应也不带声线标识头。
- **不进事件 / LLM / 构建**：`src/server/ai/`、prompt 构建、`project()`、truth、复盘快照
  不出现 `vpack-`、`voice-pack`、`HOWL_VOICE_PACK_DIR`、转写或 WAV 路径；`dist/client`
  不含这些字符串；事件流/存档不含任何声线选包内容。错误消息与日志不记录转写文本、完整
  manifest 或绝对路径。`src/shared` 继续不含 `voiceId` / `voiceProfile` / `HOWL_TTS`。
- **只抽样公开稳定数据**：见 §4.1；不读 `role` / `AI_THOUGHT`；映射不下发。
- **云端边界（CR-025）**：默认云端只接收台词文本、Seed 声线 ID 与 `voiceDirection`
  指令；参考音频、转写、清单、WAV 与 `vpack-NN` 不上传。`VOLC_TTS_API_KEY` 仅服务端
  环境变量，不进 client/日志/错误（SEC-8）。
- **无用户输入面**：没有上传、文件名、路径、`consent`、档案 id 之类的客户端输入；`voiceId`
  只由服务端从固定声线池（本地 20 条；云端 10 条已映射）选。`voice-pack` 是仓库受控文件，
  加载前校验结构与 sha256。
- **来源**：20 条内置录音作为项目资源入库（用户 2026-12-17 决定）。本 RFC 不设置运行时
  「授权勾选/公众人物声明」或用户档案删除流程；参考音频与转写的隔离和本地使用约束仍适用
  （RUL-24 已由 CR-024 改为内置包口径）。

## 7. 测试与验证

`TEST-STRATEGY.md` 的 `## RFC-029` 小节给出 AC 1–14 的逐条计划与拟新增测试文件。
**CR-025 起**：下面 §8 的合成相关 AC（AC7 / AC10 / AC13）只在显式本地 fallback 路径验收；
默认云端 Seed TTS 3.0 的请求、JSONL、`audio/mpeg`、超时 503 与 **10 条已映射复刻声线
的 10 抽 8** 见 RFC-030 与 `TEST-STRATEGY.md` 的 `## RFC-030`。要点：

- **自动**：用仓库真实的 manifest/WAV 断言 20 条、时长 5–30 秒、`vpack-20` 的 3560 + 1440 = 5000
  毫秒、转写非空且来自截取片段；用多个 `gameId` 做属性测试，本地 20 条池的 8 个 `vpack`
  互异、同局稳定、跨局可不同、同一 `gameId` 下改身份/人格不改变抽样；默认云端把
  `volcTtsVoicePool(env)`（合法时即 `SEED_TTS_MAPPED_VOICE_IDS`，10 条；测试用 10 个
  `S_TEST_*` fixture 显式 env 注入）传入同一抽样函数，断言 8 个 `vpack` 互异且都在 10 条
  内、映射后的 8 个 `S_` 声线互异；在 app 路由用注入 fake fetch 捕 sidecar / 云端请求，
  断言 `voiceId` 接线、8 席不重复、`instruction` 与 A 阶段一致；
  fake model 捕获 sidecar 实际加载的参考字节并比对其 `wavSha256`。静态扫描 + `app.inject` 证明
  没有新上传端点/静态路由，转录不出现于 client build、LLM 路径与日志。
- **人工（1 行）**：用真实 CosyVoice 3 sidecar（MLX 或 PyTorch）对两个不同的 `vpack` 样本
  合成同一句，确认 sidecar 日志/加载的是各自 WAV、音频确实不同，并记入 Implementation Notes；
  听感相似度是主观观察，不设自动阈值；模型 1.3 GB 不进自动套件。
- 不加载真实 ASR 模型跑普通单测：导入器的 ASR 通过可注入命令测试，manifest 的既有结果用
  文件校验。测试不联网、用 fake sidecar，不要求跑整局真实模型。
- 前置状态（实现开始前）：RFC-027 已回到仅含 A 阶段已实现事实的 `Reviewed`（见 `RFCS.md` §2）；
  按硬规则 2 它满足 RFC-029 的开工前置，无前置环。

## 8. 验收标准

> **CR-025 起适用前提**：AC7 / AC10 / AC13 的 sidecar 与 `audio/wav` 断言只在显式
> `HOWL_TTS_PROVIDER=local`（或无云端 key 的旧本地配置）时验收；默认云端路径归 RFC-030。
> AC5 的 8 条互异：本地 fallback 指 20 条池内 8 个 `vpack-NN`；默认云端由 RFC-030 §7 的
> env `VOLC_TTS_VOICE_IDS` 提供的 10 条已复刻声线池抽 8，映射后 8 个 `S_` 声线互异
> （2026-12-18 已补齐，不再有单声线缺口；CR-027 起 `S_` 值由 `.env` 提供）。

1. **源文件与生成物**：`audio/` 的 20 个源 mp3 由 git 跟踪；`voice-pack/manifest.json` 与
   `voice-pack/wav/vpack-01.wav` … `vpack-20.wav` 生成并入库（不经 `services/voice/references/`）。
   manifest 恰好 20 项、id 唯一且为 `vpack-01`…`vpack-20`，逐项有 `sourceFile`、
   `sourceDurationMs`、`clipStartMs`、`clipEndMs`、`padEndMs`、`durationMs`、`transcript`、
   `wavFile`、`wavSha256`，并与 §3.1 的 20 个源文件一一对应。
2. **时长、截取与补静音**：20 个最终 WAV 都是 16 kHz / 单声道 / 16-bit PCM，`durationMs`
   在 5000–30000（含），且等于 `(clipEndMs − clipStartMs) + padEndMs`、
   `0 ≤ clipStartMs < clipEndMs ≤ sourceDurationMs`；源 >30s 的 10 条被截为 ≤30000ms
   （不变速/变调），其余源 ≤30s 的全段使用；`vpack-20` 为源 0–3560ms 全段加 1440ms 尾部
   静音 = 5000ms，`transcript` 仅对应原话（Q-029-1）。导入结果 <5000 或 >30000 时导入失败。
3. **自动转写**：导入在**截取自源文件后的最终 WAV** 上本地运行 ASR（mp3/wav/m4a 均可作为
   输入，按内容识别），不联网也不需要人工填写；20 条 `transcript` trim 后都非空且 1–500
   字，语义只为该片段；ASR 空/失败会让导入非零退出且不产生可用的半成品 manifest。运行时
   不调用 ASR，Node 发往 sidecar 的 `/synthesize` 请求没有 transcript 字段。
4. **清单校验与启动降级**：加载器校验恰好 20 条、id、时长、转写非空、WAV 存在及
   `wavSha256`；任一项不合法就判整包不可用且不挑选条目。启动时有效包让所有 AI 走包；
   包缺失/非法时服务仍能启动，仅记一条不含转写/绝对路径的错误日志并按 A 阶段的 12 档
   `voice-<persona>` 路径工作。包在进程内只读一次，运行期不换。
5. **每局 8 条声线不重复、同局固定、下一局可换**：任意 9 人局对 AI 座位
   （`isPlayer === false` 的 8 席升序）给出恰好 8 个、互不相同：本地 fallback 为 20 条池的
   `vpack-NN`；默认云端为 env `VOLC_TTS_VOICE_IDS` 按 `vpack-01`…`vpack-10` 顺序提供的
   10 条池的 8 个 `vpack`，映射后 8 个 `S_` 声线互异且都属于 env 这 10 条（见 RFC-030 §7），
   不抽 `vpack-11`…`vpack-20`；配置缺失/非法时不走单声线兜底。同一 `gameId`
   重复调用、重放重建后一致；不同 `gameId` 独立重抽，可出现不同的 8 条（不要求一定不同）。
   同 `gameId` 下交换身份分配/人格映射，结果不变。
6. **不写 GameState，不泄身份**：不新增 `GameState` 字段、action、event 或 `project()` 字段；
   `GameState`、投影、快照、事件流、复盘与 LLM 上下文中都没有 `vpack-*`、声线映射、转写
   或包路径。`src/shared/` 与客户端不出现 `voicePack` / `HOWL_VOICE_PACK_DIR` / `vpack-`；
   抽样不读 `role` / `AI_THOUGHT` 或任何隐藏信息。
7. **合成请求接线（显式本地 fallback）**：`POST /api/games/:id/voice/synthesize` 的请求仍只有
   `{ seq }`；显式 `HOWL_TTS_PROVIDER=local` 时响应 200 `audio/wav`，有效包下 Node 发给
   sidecar 的 `/synthesize` 体仍为 `{ text, voiceId, instruction }`，`voiceId` 等于该 AI
   席位本局的抽取值（`vpack-*`），`text` 是事件原文，`instruction` 与 A 阶段的
   `voiceDirection` 逐字相同。同一席位多句/多阶段不变，同局 8 个 AI 的 `voiceId` 互不
   相同；403/404/400 等可见性错误保持。**默认云端**：响应 200 `audio/mpeg`，请求契约、
   10 条已映射声线抽 8（8 席互异、不抽 `vpack-11`…`vpack-20`）见 RFC-030 §7 / AC7。
8. **与 12 个旧声线共存**：`VOICE_PROFILES` 仍有且仅有 12 项，`voiceProfileForPersona` 与
   `voiceDirection` 输出不变，旧测试全绿。无包上下文的旧调用仍得到 `voice-<persona>`；
   有效包时一律 `vpack-*`、同一局不混用 `voice-<persona>`；启动降级时整实例统一走旧路径。
   旧的 `voice-<persona>` 参考文件与寻址行为不受影响。
9. **sidecar 寻址**：`voiceId` 为合法 `vpack-NN` 时只读
   `HOWL_VOICE_PACK_DIR/wav/<voiceId>.wav`（Node 与两个 sidecar 后端共用此目录，默认
   `<repo>/voice-pack`）；非法 id（含分隔符、`..`、其他前缀）→ 400，白名单内文件缺失 →
   404；`voice-<persona>` 仍读 `HOWL_TTS_REFERENCE_DIR/<voiceId>.wav` 及旧 `.txt`。`/synthesize`
   不接受 transcript/path，不新增 `/references` 端点；缓存按 `voiceId` 复用，无删除端点。
10. **音色来自样本**：sidecar 为 `vpack-NN` 实际交给模型的 `ref_audio` 是
    `voice-pack/wav/<voiceId>.wav`，其字节哈希等于 manifest 的 `wavSha256`（自动测试用注入
    fake model 捕获）；真实 CosyVoice 3 冒烟用两个不同 `vpack` 样本对同一句合成，确实各用自己
    的参考（记 Implementation Notes），不把旧 12 条或默认参考当作包声线。
11. **隔离与不暴露**：`src/server/ai/`、prompt 构建、日志/错误响应不出现转写、WAV 路径或
    `HOWL_VOICE_PACK_DIR`；`dist/client` 不含 `vpack-` / `voice-pack` / `HOWL_VOICE_PACK_DIR` /
    转写；`src/shared` 不含这些；不注册 `voice-pack` 静态或清单路由，`GET /voice-pack/...`
    等直接请求 404；合成响应不带 `voiceId` 头。默认云端只发解析后的 Seed 声线 ID、
    文本与演绎指令，不把 `vpack-NN`、参考音频或转写发上云；显式本地 fallback 时声线
    标识只发给本机 sidecar。
12. **没有上传 / 授权 / 删除流程**：没有 `/api/voice-profiles*` 或新增的上传、列表、绑定、
    删除端点，也没有客户端声线管理 UI、文件选择、`consent` 字段或按会话归属的参考音频存储；
    不写入 `data/voice-profiles`，旧草案的 `vref-<uuid>` 路径不上线。
13. **失败回退不变**：显式本地 fallback 时 sidecar 找不到 `vpack` 文件、超时、离线、500 或
    首包失败，仍按 RFC-027 的 503 → 浏览器语音 → 浏览器语音也失败才 `off` 的链回退；
    默认云端超时/错误同样 503，细节见 RFC-030。不改事件流、计时门闸、GameState 或队列。
    启动时包不可用的整体降级见 AC4，不抛 500、不阻塞对局。
14. **旧链路回归**：既有 `voice-profiles`、`voice-tts`、`voice-synth-route`、`voice-stage`、
    `voice-gate` 与 e2e `voice-tts.spec.ts` 等回归全绿（仅按新口径更新必要的 voiceId 期望）；
    TTS 启用时仍不用 `speechSynthesis`，玩家自己的发言不合成，A 阶段剩余事实保持不变。

## 9. Open Questions（assumption）

| ID | 待定问题 | 当前 assumption |
|---|---|---|
| Q-029-1 | `vpack-20` 的源只有 3.56s，低于 5–30 秒范围 | **(assumption，lead 2026-12-17 已确认)** 保留整段 0–3560ms，尾部补 1440ms 静音到 5000ms；`transcript` 只对应原话；不裁掉该条、不循环、不变速。 |
| Q-029-2 | 10 条 >30s 的源各截哪一段？ | **(assumption)** 导入器按静音边界自动选一段完整的 5–30s 连续语音并写 `clipStartMs` / `clipEndMs`，不固定统一坐标；选不来自动窗口就失败并由导入者手工指定坐标。最终以 manifest 的固定坐标为准。 |
| Q-029-3 | 已有 12 个 `voice-<persona>` 声线怎么处置？ | **(assumption)** 有效包时全部替换为每局 20 抽 8；旧 12 档案与映射保留作为旧调用/启动加载失败的兼容降级，同一局不混用。 |
| Q-029-4 | 参考转写是否进入 CosyVoice 条件？ | **(assumption)** 不进入：只作 manifest 元数据与非空校验；保持 RFC-027 的 instruct 模式与 `voiceDirection`，`/synthesize` 不加 transcript 字段。 |
| Q-029-5 | 「下一局可换」要保证与上一局不同吗？ | **(assumption)** 不保证。每个新 `gameId` 独立重抽；相邻两局可能碰巧相同。 |
| Q-029-6 | 云端 Seed TTS 3.0 如何沿用 20 条 vpack？ | **已解决（2026-12-18）**：10 条 `voice_clone` 全部成功并映射 `vpack-01`…`vpack-10` → `S_*`；默认云端每局只从这 10 条中抽 8 条互异（不抽 `vpack-11`…`vpack-20`），本地 fallback 仍从 20 条中抽 8；见 RFC-030 §7 / CR-025 §9。**CR-027 补**：10 个 `S_` 值改由 `.env` 的 `VOLC_TTS_VOICE_IDS` 按顺序提供 |

## 10. 依据与相关接口

- `PRD.md` FR-50（v0.14）；`FEATURES.md` F65 AC4（v1.8）；`RULES.md` RUL-21、RUL-24（v1.17）、
  SEC-5、SEC-8、ARCH-1、ARCH-9、DATA-3；`changes/CHANGE-REQUEST-024.md`、
  `changes/CHANGE-REQUEST-025.md`；RFC-030。
- `RFCs/RFC-027-ai-voice-persona-delivery.md` §3.1 sidecar 契约、§3.2 A 阶段声线档案、§3.4 合成入口、
  §3.6 B 接口背景、§5；RFC-027 只记已实现的 A 阶段事实与 B 的接口背景，B 的验收全部以本 RFC §8 为准。
- 当前接口：`src/server/voice/profiles.ts`（`VOICE_PROFILES`、`voiceProfileForPersona`）、
  `src/server/voice/request.ts`（`voiceSynthesisRequest`）、`src/server/voice/tts.ts`
  （`TtsRequest`、`synthesizeVoice`、缓存）、`src/server/voice/direction.ts`（`voiceDirection`）、
  `services/voice/server.py` 与 `services/voice/mlx_server.py` 的 `_reference` / `/synthesize`、
  `src/server/routes/games.ts` 的 `POST /api/games/:id/voice/synthesize`。
- 测试计划见 `TEST-STRATEGY.md` 的 `## RFC-029` 小节。旧上传流程的 RFC-029 版本仅存于
  git 历史（2026-12-17 `1741abf`），不得据其实现。

## 11. Implementation Notes

### 2026-12-17 实现（Status → Implemented，待独立评审）

- **生成物**：`voice-pack/manifest.json`（`schemaVersion: 1`、`packId: builtin-20`）与
  `voice-pack/wav/vpack-01.wav` … `vpack-20.wav` 已生成并入库；`audio/` 20 个源文件字节未改。
  20 个 WAV 均为 16 kHz / 单声道 / PCM16，`wavSha256` 与 manifest 一致。
- **离线导入**：新增 `services/voice/prepare_voice_pack.py`（ffprobe 按内容识别 mp3/wav/m4a →
  ffmpeg 解码 → 静音边界自动选 5–30 s → `vpack-20` 补 1440 ms 尾部静音 → 对最终 WAV 做 ASR →
  临时目录整体替换）。默认 ASR 是同一解释器的 `services/voice/transcribe_voice.py`
  （`openai-whisper==20231117`，已列在 `services/voice/requirements.txt`，**无新增 npm 依赖**；
  模型 `small` 首次下载约 461 MB 到 `~/.cache/whisper`，不入库；ffprobe/ffmpeg 只在离线导入时用）。
  可用 `--asr-command <arg>` 注入测试 ASR；CLI 无 `--in-place`、无人工 transcript 参数。
- **实际截取坐标**：10 条 >30 s 源自动选段为 vpack-02 234–28604、05 16201–45640、
  08 15633–43560、13 3793–33565、14 726–30119、15 17309–47248、16 2354–31800、
  17 1646–31226、18 2985–32283、19 371–29590（ms）；`vpack-20` 为 0–3560 + pad 1440 = 5000；
  其余 ≤30 s 的源全段使用。坐标已固化在 manifest，重跑按 manifest 的 `clipStartMs` /
  `clipEndMs` / `padEndMs` 重做。
- **转写语言偏差（lead 已裁决，2026-12-17）**：RFC §3.3 原文写 Whisper「语言中文」，但
  `audio/` 的 20 条入库源录音实际是日语（ID3 标签为日本声优广播节目；Whisper `small` 对
  20/20 条语言识别均为 `ja`，概率 0.97–1.0；强制 `language=zh` 会得到中日英混杂的乱码）。
  按「不造假文本、转写语义只为该片段」与 lead 裁决，改为 **Whisper 自动识别语言（实际为
  日语）** 的真实转写；§3.3 口径已同步，并在 `RFCS.md` §8.136 / C-299 登记。20 条 transcript
  trim 后均 1–500 字，无中文伪造文本。
- **运行时加载/抽样**：新增 `src/server/voice/voice-pack.ts`。`buildApp` 读
  `HOWL_VOICE_PACK_DIR`（默认从 cwd 向上寻找仓库根下的 `voice-pack/`），**加载并校验一次**；
  任一字段/文件/sha 不合法就整包不可用，`console.error` 一条不含转写与绝对路径的日志并让
  整个 app 实例降级到旧 12 档 `voice-<persona>`；服务照常启动。有效包时
  `voiceSynthesisRequest(record, state, seq, voiceId?)` 的第 4 个可选参数只接收已经由
  `voiceIdForSeatInGame(pack, state, speakerSeat)` 算好的本局该席位 `vpack-NN`（不传时与
  A 阶段逐字段一致）；路由 `POST /api/games/:id/voice/synthesize` 校验仍在（403/404/400、
  503 回退不变），响应与响应头不带声线 id。抽样：`sha256("howl-voice-pack-v1:" + gameId)`
  → 哈希链 32-bit 随机流（拒绝采样）→ Fisher–Yates 20 条全排列 → 前 8 条按 seat 升序给
  `isPlayer === false` 的 8 席；只读 `gameId` / `seats[].seat` / `isPlayer`，不写
  `GameState`、不加事件、不缓存。`GameState` 键集与事件类型数（39）未变。
- **sidecar**：新增 `services/voice/reference_lookup.py`，`server.py` 与 `mlx_server.py` 共用同一
  `resolve_reference`：`^vpack-(0[1-9]|1[0-9]|20)$` 只解析
  `$HOWL_VOICE_PACK_DIR/wav/<id>.wav`（不读 manifest/transcript）；`voice-<persona>` 仍解析
  `$HOWL_TTS_REFERENCE_DIR` 的 `.wav` + `.txt`；其它前缀/分隔符/`..`/绝对路径 400；白名单内
  缺文件 404。两个后端都设 `model_config = ConfigDict(extra="forbid")`，请求体仍严格是
  `{text, voiceId, instruction}`，多传 transcript/path 会被拒绝；mlx `_refs` 按 voiceId 复用
  load_audio，未新增 `/references`、上传、清缓存或删除端点。
- **手工冒烟（真实 CosyVoice 3 MLX 8-bit，已执行）**：`Fun-CosyVoice3-0.5B-2512-8bit` /
  `services/voice/.venv-mlx`，同一句「大家好，我是二号，请听我说完。」+ 同一
  instruction「自然陈述，语速中等，吐字清楚。」分别用 vpack-01 / vpack-02 合成；包装
  `mlx_audio.tts.generate.load_audio` 观察到实际加载 `voice-pack/wav/vpack-01.wav` 与
  `voice-pack/wav/vpack-02.wav`（各一次）。两次均 200 `audio/wav`、RIFF：vpack-01 165,164
  bytes、SHA-256 `b19653161683385eb8b37f1c38009b4ac089b43fcb6a5762dd108b5cae99ae48`，
  耗时 12.83 s；vpack-02 140,204 bytes、SHA-256
  `444c4cb50a30aa0ec32b706c604fbc60cbe6de97b38d977b7c55a770621c00ba`，耗时 13.49 s；
  两份输出字节不同。听感相似度为主观观察，不设自动阈值。模型 1.3 GB 不在自动测试里。
- **验证（2026-12-17 实跑）**：`pnpm typecheck` exit 0；`pnpm lint` exit 0；
  `pnpm format:check` exit 0；`pnpm exec vitest run --project unit --project client --maxWorkers=2`
  → **134 files / 1325 tests passed**；`pnpm exec vitest run --project meta` →
  **9 files / 50 tests passed**（含 build 的 dist/client 扫描、导入器 7 条、sidecar 7 条）；
  `pnpm exec playwright test tests/e2e/voice-tts.spec.ts --project=chromium` → **1 passed**；
  `pnpm build` exit 0（meta build test 内）。未启动独立评审，未改 `reviews/` 结论。
- **本轮创建/修改的文件**：
  - 新增：`src/server/voice/voice-pack.ts`、`services/voice/prepare_voice_pack.py`、
    `services/voice/transcribe_voice.py`、`services/voice/reference_lookup.py`、
    `voice-pack/manifest.json`、`voice-pack/wav/vpack-01.wav` … `voice-pack/wav/vpack-20.wav`
    （20 个）、`tests/server/voice-pack.test.ts`、`tests/server/voice-pack-selection.test.ts`、
    `tests/server/voice-pack-route.test.ts`、`tests/security/voice-pack-isolation.test.ts`、
    `tests/meta/voice-pack-import.test.ts`、`tests/meta/voice-pack-sidecar.test.ts`、
    `tests/helpers/voice-pack.ts`、`tests/meta/fixtures/voice_pack_fake_asr.py`、
    `tests/meta/fixtures/voice_pack_sidecar_probe.py`。
  - 修改：`src/server/voice/request.ts`、`src/server/app.ts`、`src/server/routes/games.ts`、
    `services/voice/server.py`、`services/voice/mlx_server.py`、`services/voice/README.md`、
    `.env.example`、`.gitignore`、`tests/meta/build.test.ts`、`TEST-STRATEGY.md`、`RFCS.md`、
    `RFCs/RFC-029-voice-reference-profiles.md`。
  - 提交：`4970dd5`（feat(rfc-029) 实现）+ `224a46c`（test(rfc-029) 收紧日志断言），branch `main`。


### 2026-12-17 CR-025：云端默认与 vpack→Seed 映射缺口（2026-12-18 §9 后续已关闭）

- 用户 2026-12-17 按 `changes/CHANGE-REQUEST-025.md` 把默认 AI 语音
  改为火山引擎 Seed TTS 3.0 云端（RFC-030），推翻 D55「本地运行不出机」的旧选择（D58）。
  本 RFC 的 20 条内置包、加载校验、每局 `vpack` 抽样与旧 12 档兼容保留；`vpack` 仍按
  §4.1 选出 8 条不同 ID，默认合成走云端的 `audio/mpeg`，本地 CosyVoice sidecar 只在显式
  `HOWL_TTS_PROVIDER=local`（或无云端 key 的旧配置）时使用。
- **未完成（显式缺口）**：20 条 `vpack-NN` → Seed TTS 3.0 声线 ID 映射尚未提供
  （`SEED_TTS_VOICE_MAP` 为空、带 TODO）；云端全部回退 `VOLC_TTS_VOICE_ID` 单声线。
  F65 AC2「8 席互异声线」**尚未验收**，不能把本 RFC/RFC-030 的完成当成 F65 全部通过。
- AC7/AC10/AC13 的本地 sidecar / `audio/wav` 断言改为显式本地 fallback；AC5 的 ID 层
  抽样不变；AC11 补云端口径。Status：Reviewed →（CR-025 验收口径变化）Spec changed →
  本轮收口回 Implemented（待复核）。未改 `reviews/` 结论，未启动独立评审。验证结果见
  RFC-030 §12。

### 2026-12-18 CR-025 §9 后续：10 条复刻声线映射补齐，云端改 10 抽 8

- 用户确认 10 条 Seed TTS 3.0 `voice_clone` 全部成功（HTTP 200、status 2、model_type 5）
  并决定「总共 10 条云端声线，每局 8 AI 抽 8 不重复」。`SEED_TTS_VOICE_MAP` 填入
  `vpack-01`…`vpack-10` → 10 个互异 `S_` 声线，`SEED_TTS_MAPPED_VOICE_IDS` 成为云端声线池；
  `vpack-11`…`vpack-20` 不进入云端抽样。上一节「20 条映射未完成 / 云端单声线」缺口关闭。
- `voiceAssignmentsForGame(pack, state, availableIds?)` / `voiceIdForSeatInGame` 新增可选
  池参数：云端路由在 `resolveTtsProvider() === 'volc'` 时传 10 条已映射池，本地 fallback
  不传仍用 20 条包。`availableIds` 只接受包内 ID、去重；池小于 AI 席位数会抛错。
- 验收口径更新（本 RFC §8 AC5 / AC7 的云端附注）：默认云端每局从 10 条已映射声线中抽
  8 条互异、同局稳定，映射后 8 个 `S_` 声线互异且都在 10 条内；本地 fallback 的 20 条
  包抽 8 与旧 12 档兼容不变。Status：Implemented →（CR-025 §9 验收口径变化）Spec changed →
  本轮收口回 **Implemented**（待 reviewer）。
- 验证：`pnpm typecheck` exit 0；`pnpm test` → unit+client **135 files / 1345 tests
  passed**、meta **9 files / 50 tests passed**；真实 API 冒烟（`vpack-02` → `S_HDSEHLzo2`）
  HTTP 200、`audio/mpeg` 24621 bytes、839ms、不输出 key；详见 RFC-030 §12 的 2026-12-18 条。
  未改 `reviews/` 既有结论，未启动独立评审。

### 2026-12-18 CR-027：云端声线映射来源改为 `.env`（Status → Spec changed，待复核）

- 用户批准把 10 条 Seed TTS 3.0 声线 ID 从源码迁到 `.env` 的 `VOLC_TTS_VOICE_IDS`
  （逗号分隔、按 `vpack-01`…`vpack-10` 顺序、必须恰好 10 个互异非空值）。本 RFC 的
  公共包加载/校验/抽样本体不变；云端池仍为 10 条已复刻声线、云端 10 抽 8、本地 20 抽 8。
- 云端路由改用 `volcTtsVoicePool(env)`（合法时即 `SEED_TTS_MAPPED_VOICE_IDS` 逻辑池）；
  缺省/数量不对/空项/重复时 `isVoiceTtsConfigured=false`、路由 503 `TTS_UNAVAILABLE`、
  不发 fetch，客户端回退浏览器语音，不以 `VOLC_TTS_VOICE_ID` 给 8 席兜底。详见
  RFC-030 §7/§14 与 CR-027。
- 测试改用 10 个互异 `S_TEST_*` fixture 并显式注入 env；受影响 RFC-029 / RFC-030 /
  RFC-031 状态按流程记 `Spec changed`（待复核）；`reviews/` 未改，未启动独立评审。
