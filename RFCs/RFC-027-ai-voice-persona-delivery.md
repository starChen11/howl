# RFC-027 · AI 发言真人声线与人格语境演绎

**Features**: F65
**Depends on**: RFC-025
**Rules**: ARCH-1, ARCH-9, SEC-1, SEC-5, RUL-21, RUL-24
**Complexity**: Large
**Status**: Implemented

---

## 1. 摘要

把 AI 发言从浏览器 `speechSynthesis` 升级为本地开源 **CosyVoice 3（Fun-CosyVoice3-0.5B）** 合成：
每个 AI 有稳定的真人级音色，语气随人格与当前语境变化；保留现有播放队列、语音门闸和文字回退。
第一版只做内置声线 + 人格/语境演绎（里程碑 A，已实现）。
后续里程碑 B（内置真人参考音频声线包）的范围、设计与全部验收归 RFC-029；本文件只记已实现的
A 阶段事实，并在 §3.6 保留 B 的接口背景，不列 B 的验收。

**2026-12-17 CR-025 起**：默认 AI 语音改为火山引擎 Seed TTS 3.0 云端（新 RFC-030）；
本 RFC 的本地 CosyVoice 3 sidecar 保留为**非默认 developer fallback**（显式
`HOWL_TTS_PROVIDER=local` 或没有云端 key 的旧本地配置）。用户 2026-12-17 推翻了 D55
「本地跑可避免台词与声音出本机」的选择（新决策 D58）：云端路径会把台词文本、声线 ID
与演绎指令发往云端。下文 §4 的验收标准均以本地 fallback 路径为前提；**默认云端路径的
验收归 RFC-030**。

来源：`changes/CHANGE-REQUEST-022.md`（2026-12-15 已接受）；里程碑 B 的范围变更见
`changes/CHANGE-REQUEST-024.md`（2026-12-17 已接受）；调研见 CR-022 第 2 节。

## 2. 边界

- 不改 `src/engine/`，不新增游戏事件。
- 玩家自己的发言不播；只播当前玩家可见的公开/私有发言（RUL-21）。
- 语音关闭、TTS 超时/失败/离线必须回退；播放不能卡住规则推进（RFC-025 的 VoiceGate / 15 秒心跳 / `off`）。
- 原始音频、参考样本、转写不进事件流、不进 LLM 上下文（RUL-24）。
- 本轮不做玩家语音输入的模型替换、不做实时语音房、不做任意人物换声（voice conversion）。
- 2026-12-17 起默认云端 provider（Seed TTS 3.0）归 RFC-030；2026-12-18 起 10 条复刻声线
  已映射（`vpack-01`…`vpack-10`），云端每局从这 10 条中抽 8 条互异。本 RFC 只保留本地
  MLX developer fallback 的 A 阶段事实，不验收云端路径。

## 3. 设计

### 3.1 独立 Python TTS sidecar（本地非默认 developer fallback）

- 2026-12-17 CR-025 后：默认走 RFC-030 的云端 Seed TTS 3.0；本节 sidecar 只在显式
  本地 fallback（`HOWL_TTS_PROVIDER=local` 或无云端 key 的旧配置）时使用。
- 目录：`services/voice/`，独立 Python 3.12 虚拟环境；不把模型装进 Node。
- 环境变量：`HOWL_TTS_URL`（默认 `http://127.0.0.1:8765`）、`HOWL_TTS_TIMEOUT_MS`、`HOWL_TTS_ENABLED`；仅服务端读取。
- `GET /health`：就绪与模型名。
- `POST /synthesize`：`{ text, voiceId, instruction }` → `audio/wav`（首版整句返回；首包/流式优化留待实测）。
- 首版模型：CosyVoice 3 0.5B；`voiceId` 为下节 12 个内置声线档案之一，`instruction` 是中文演绎提示。里程碑 B 的寻址与验收见 RFC-029。
- 结果按 `voiceId + instruction + text` 缓存；相同句不重复合成。

### 3.2 声线档案（里程碑 A）

- `src/server/voice/profiles.ts` 定义 12 个稳定档案：id、显示名、性别/年龄感、音色描述、语调底子。
- 每个 AI 座位按人格固定映射，整局不变；不是按身份。玩家无人格，不分配也不播。
- 里程碑 A 的映射保证同局 8 个 AI 声线不同、整局不变，且不是按身份；纯函数、可测试。
- 里程碑 B（CR-024）的声线来源、分配与验收见 RFC-029；本节的 12 个 A 阶段档案与人格映射不改。

### 3.3 人格 + 语境 → 演绎指令

- `voiceDirection(payload)` 为纯函数：输入发言事件、该发言者自己的 `AI_THOUGHT.claim` 与当轮阶段，
  输出中文 instruction，例如：
  - 普通白天发言：人格底子 + 平稳叙述；
  - 跳预言家/报查杀：笃定、语速稳、少停顿；
  - 警长归票：有分量、句尾收住；
  - 遗言：放慢、平静；
  - 狼队夜聊：压低声音、短句；
  - 赛后拷问：放松、自然。
- 第一版不再增加 LLM 输出字段；用已存在的结构化 `claim`/`accuse`/阶段/人格。若效果不足，另提变更。

### 3.4 服务端合成入口

- `POST /api/games/:id/voice/synthesize`，body `{ seq }`。
- 沿用会话校验；只允许该 `seq` 的事件（公开或当前玩家可见的私有）且为 `SPEECH` / `SHERIFF_SPEECH` /
  `LAST_WORDS` / `WOLF_CHAT_POSTED`；不信任客户端传的文本。
- 用 `voiceProfileForPersona(seat.personaId).id` 与 `voiceDirection(...)` 调 sidecar；返回 `audio/wav`。
  里程碑 B 的 `voiceId` 接线与验收见 RFC-029；本节只记 A 阶段已实现的 `voice-<persona>` 入口。
  **CR-025 起**：`synthesizeVoice` 默认走 RFC-030 的 Seed TTS 3.0 云端并返回
  `audio/mpeg`；只有显式本地 fallback 才调 sidecar 返回 `audio/wav`。这里的
  `voice-<persona>` 入口只适用该本地 fallback；云端用 10 条已复刻声线的映射池（10 抽 8），
  见 RFC-030 §7。
- sidecar 离线/超时 → `503`（带明确 code），客户端回退浏览器语音或纯文字；不影响事件流/状态。
- 不缓存参考音频到事件流；音频只在内存/短期磁盘缓存（按 content hash）。

### 3.5 客户端 `<audio>` 队列

- `VoiceStage` 保留现有当前台词、队列、点击 / Enter / 空格、自动下一条和设置开关。
- 对开启 TTS 的当前发言：`GET/POST` 合成 → `<audio>` 播放；`ended` 触发现有下一条与 `voiceStatus`；
  等待首包时显示「正在准备声音…」，不阻塞阅读。
- 合成失败：自动用 `speakAnnouncement()` 旧浏览器语音（如支持）；浏览器语音也不可用或报错则 `off` 并继续文字流程。
- 继续复用 `VoiceGate` 心跳；用户取消/播放失败时由上一条回退浏览器语音，浏览器语音也失败必须 `off`，不能把真人回合挂住。

### 3.6 参考音频（里程碑 B，接口背景；验收与实现见 RFC-029）

- 里程碑 B 为 RFC-029 的「内置真人参考音频声线包」；范围变更见 `changes/CHANGE-REQUEST-024.md`。
- 接口背景：复用本文件 §3.1 的 sidecar `POST /synthesize` 契约与 §3.4 的
  `POST /api/games/:id/voice/synthesize { seq }` 入口，客户端仍只传 `{ seq }`、`voiceId`
  仍由服务端决定；参考音频与转写不进事件流、LLM prompt、客户端构建或静态路由。
- 里程碑 B 的声线来源、每局分配、隔离与全部验收归 RFC-029（§8 AC1–AC14）；
  本文件不为 B 写验收标准。
- 如将来要「一段录音换声但保留内容」，另用 voice conversion（Seed-VC 等），不混在 TTS 里。

## 4. 验收标准

> **CR-025 起适用前提**：以下 1–8 条只对显式选择的本地 developer fallback
> （`HOWL_TTS_PROVIDER=local` 或无云端 key 的旧本地配置）验收；默认云端 Seed TTS 3.0
> 路径的验收归 RFC-030。RFC-027 的 A 阶段本地路径与旧测试保持不变。

1. 显式启用本地 fallback 且 sidecar 就绪时，AI 一句发言播放 `<audio>` 的 WAV，不走 `speechSynthesis` 系统音色。
2. 8 个 AI 座位各有不同声线档案，整局固定；玩家自己的发言不合成不播。
3. 同一句话在不同人格/语境（普通发言、归票、遗言）生成的 instruction 不同，且测试可直接断言。
4. sidecar 超时/500/离线时自动回退旧语音或文字；游戏事件、计时门闸、下一句队列不挂。
5. 合成仅对当前玩家可见的发言事件成功；不存在的 seq/别人的狼聊返回 404/403，不泄露内容；不信任客户端文本。
6. 事件流中无音频、参考样本或声线内容；LLM prompt 不含这些数据；`HOWL_TTS_URL` 与任何 key 不进入 client 构建。
7. 旧 `speechSynthesis` 语音、Galgame 队列、自动下一条、VoiceGate/TurnGate 全部回归通过；文本模式不受影响。
8. 测试用 fake TTS sidecar 可走完「发言 → 请求 → WAV → ended → 下一条」；真实 CosyVoice 延迟另行实测记录（不是自动硬门槛）。

## 5. 里程碑

- A（已实现并通过评审；2026-12-17 起仅作非默认 developer fallback）：sidecar、12 个内置声线、人格/语境 instruction、`<audio>` 队列、回退、测试。
- B：内置真人参考音频声线包（CR-024 / RFC-029）：由 RFC-029 定义、实现与验收；本文件只记 §3.6 的接口背景。
- C（可选）：voice conversion。

## 6. Implementation Notes

- 2026-12-15 开始实施：新增 `src/server/voice/profiles.ts`（12 人格 → 12 个固定声线档案）
  和 `src/server/voice/direction.ts`（人格 + phase + 结构化 claim → 中文演绎指令）。
  新增 `tests/server/voice-profiles.test.ts`，3 tests 通过，typecheck 通过。
- 尚未完成：CosyVoice 3 sidecar 安装与模型下载（本机磁盘空间不足）、服务端合成路由、
  客户端 `<audio>` 队列、回退和 e2e；因此 RFC-027 仍为 `In progress`，不能宣称验收。

### 2026-12-15 声线链路接通

- 模型已选择性下载（5.1GB，跳过 ONNX/RL 副本）；Python 3.12 + CosyVoice 3 本地环境、
  12 个参考声样、`services/voice/server.py` 就绪；`/api/games/:id` 在配置
  `HOWL_TTS_URL` 时返回 `voiceTts: true`。
- 新增 `src/server/voice/tts.ts`（sidecar HTTP client，超时/错误码）、
  `src/server/voice/request.ts`（按 seq 校验可见性、构造 voiceId+instruction）、
  `POST /api/games/:id/voice/synthesize`、`ApiClient.voiceAudio` 与 `VoiceStage` 的
  `<audio>` 播放/失败回退（`ttsEnabled`）。
- 真实链路实测：seed=1/playerSeat=1 用 API 推进到 `SPEECH` 事件 32（2 号「我上警，请把票给我。」），
  `POST /api/games/:id/voice/synthesize` 返回 `200 audio/wav` 97,964 bytes（2.04s）。
  冷启动含模型加载 33.5s；模型已加载后一条 3.4s 音频用 16.2s（RTF 4.38，M2 CPU）。
- 尚未解决：**合成速度 > 实时**（当前不能自然跟播）；尚未做真实浏览器语音试听、e2e 与
  独立评审；`TEST-STRATEGY` 尚有 planned 验收。`HOWL_TTS_URL` 目前只在 gitignored `.env`。
- 09:57 用户用 `?seed=3&seat=1` 直达（无点击手势）时 sidecar 日志显示多句已 200 合成，
  但浏览器没有声音。为 Chrome 自动播放策略加防护：`audio.play()` 报 `NotAllowedError`
  时保留当前句、停掉 watchdog，并显示「点击开启声音」；一次真实点击后用同一个
  `HTMLAudioElement` 从同一句重试，不切句、不自动跳过。

### 2026-12-16 MLX 性能优化

- 4-bit Python MLX 试验失败：同样的句子在无指令前缀时输出 12.5s，带前缀后 3.6s；
  其数值精度不足，不能作为默认。4-bit 运行中还发生本机 OOM 重启。
- 改用 Python MLX 8-bit（`mlx-audio-plus 0.1.8`，`Fun-CosyVoice3-0.5B-2512-8bit`）：加载后
  连续 7 条请求全部 200；稳定后 3.6s 音频耗时 3.8–4.0s（RTF≈1.05），RSS 稳定
  2.4GB。首次请求含编译 11.5s。比 PyTorch CPU (16.2s) 约快 4 倍，已接近实时。
- 关键：instruct 模式要带 `You are a helpful assistant. ` 前缀；`mlx_server.py`
  会自动补。每次请求后调用 `mx.clear_cache()`，否则 Metal buffer 累积，8-bit 连续
  数次请求后会 OOM kill。旧的 PyTorch/Swift/4-bit 模型已从磁盘删除，只留下
  Python MLX 8-bit 模型（1.3GB）和运行依赖。
- 当前仍 `In progress`：还需独立评审和完整 e2e 回归；实测结果只覆盖这一句。
- 2026-12-16 用户给出 102 字预言家发言（首夜查杀、跳身份、归票）实测：完整 WAV 返回
  15.64s，音频 24.08s（RTF≈0.65）。首声等待仍长，但长句生成已快于播放。
- 增加客户端预取：当前句还在准备/播放时，`VoiceStage` 对队列前两条调用同一个
  `voiceAudio`（`Promise` 缓存在 ref Map，主播放 effect 复用并删除不再需要的项，
  `gameId` 变化时清空；失败统一回退浏览器语音）。大模型提前写入的事件流因此可以
  提前变成已经备好的音频；当前句播放期间的下一条不必再从零等 15.6s。
  `tests/client/voice-stage.test.tsx` 新增预取与去重断言。
- 回归：Chromium e2e 16/16 通过；补装缺失的 Firefox binary 后 Firefox 2/2 通过。
  新增 `tests/security/voice-isolation.test.ts`（shared 无 voiceId/HOWL_TTS、AI 路径无
  voice 引用、client 源码无 TTS 地址）。实现完成，RFC 状态置 `Implemented`，待独立评审。


### 2026-12-16 Round 2 修复

- 2026-12-16 用户选择取消「被查杀反驳/对跳」这两类特殊语气（不再读取其他席位的 AI_THOUGHT）；`voiceDirection` 只保留该发言者自己的结构化 claim 与 phase。
- `voice-synth-route.test.ts` 覆盖 `voiceTts`、WAV、缓存、503 超时/离线、400/404；`api.test.ts` 锁 `voiceAudio` 的 Blob 返回。
- `tests/e2e/voice-tts.spec.ts` 用真实参考 WAV 做 fake TTS，断言 `audio.ended` 后当前台词确实推进。
- 缓存改为普通记录对象（AC-12 guard）；超时统一 503；`HOWL_TTS_ENABLED` 可用。

- 2026-12-16 用户明确选择：取消「被查杀反驳/对跳」这两类特殊语气，避免读取其他席位的内部思考。AC3 语境收窄为普通发言、归票、遗言。

### 2026-12-17 CR-024 范围变更收口（C-297 / C-298）

- 2026-12-17 用户按 `CHANGE-REQUEST-024` 把里程碑 B 改为项目内置真人参考音频声线包。
  5d812d6 曾把 B 口径写进本文件 AC2 / AC6；Round 7 复核指出 B 分支未实现且与 RFC-029 形成
  前置环（C-297 / C-298）。按 lead 裁决，B 的全部验收只归 RFC-029（§8 AC1–AC14），本文件
  回到已实现的 A 阶段事实：12 个 `voice-<persona>` 档案、人格映射、`voiceDirection`、
  合成路由、播放/回退链、客户端 `{seq}` 请求与隔离扫描。
- 同步范围：§1、§3.1、§3.2、§3.4、§3.6、§4 AC2 / AC6、§5 与本 Implementation Notes；
  §3.6 只保留 B 的接口背景，§4 不再列 B 的验收。N7-1 的 §3.1 / §3.4 清单遗漏已补；
  §3.4 的旧措辞改为「参考音频」（N7-2）；RFC-029 不再引用已删的跨局
  档案口径（N7-3）。
- RFC-029 仍 `Depends on: RFC-025, RFC-027`；RFC-027 现只含 A 阶段已实现事实，Status 置
  `Implemented`（待复核），满足硬规则 2 的开工前置，前置环解除。RFC-029 仍 `Planned`。
- 本轮不改代码，不改 `reviews/REVIEW-RFC-027.md` 的 Round 7 结论；C-242 仍为旧非阻塞项，
  本轮不重开。


### 2026-12-17 CR-025 云端默认与本地 fallback 界定

- 用户 2026-12-17 按 `changes/CHANGE-REQUEST-025.md` 把默认 AI 语音改为火山引擎
  Seed TTS 3.0 云端（新 RFC-030），推翻 D55「本地运行不出机」的旧选择（D58）；本 RFC
  只保留 A 阶段本地 CosyVoice 3 sidecar 作为非默认 developer fallback
  （`HOWL_TTS_PROVIDER=local` 或无云端 key 的旧配置）。
- 验收标准 1–8 仍成立，但仅按本地 fallback 路径评（§4 已加上适用前提）；默认云端
  路径不再由本 RFC 验收。Status：Reviewed → Spec changed（验收归属变化）→ 本轮随
  CR-025 收口回 Implemented（待复核）。
- 本轮未改本地 sidecar 代码路径；旧测试仅显式指定 provider 以隔离环境。新增云端
  provider 与证据见 RFC-030 §12。不启动独立评审、不改 `reviews/` 结论。

### 2026-12-18 CR-025 §9 后续：声线数量口径同步（不改验收标准）

- 默认云端改用 10 条已复刻 Seed TTS 3.0 声线、每局 10 抽 8；本地 fallback 的 20 条内置包与
  本 RFC 的 12 档本地路径不变。本 RFC §4 的验收标准（1–8，只针对本地 fallback）未变，
  Status 保持 `Implemented`（CR-025 后待 reviewer）。
- 仅同步 §1 / §2 / §3.4 中指向 RFC-030 的声线数量表述；云端验收归 RFC-030 §7 / §9。
- 本轮不改 `reviews/` 已存在结论，不启动独立评审。
