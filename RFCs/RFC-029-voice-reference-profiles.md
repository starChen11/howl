# RFC-029 · 参考音频声线档案（RFC-027 里程碑 B）

**Features**: F65
**Depends on**: RFC-025, RFC-027
**Rules**: ARCH-1, ARCH-9, SEC-1, SEC-2, SEC-4, SEC-5, API-1, A11Y-1, RUL-21, RUL-24
**Complexity**: Large
**Status**: Planned

---

## 1. 摘要

RFC-027 里程碑 B（尚未实施）：用户上传一段**有授权、5–30 秒的真人参考音频**，作为某个 AI 的声线样本。
服务端校验并保存在本地目录，绑定到该 AI 后，该 AI 的发言继续走 RFC-027 的
`POST /api/games/:id/voice/synthesize` → 本地 CosyVoice 3 sidecar `/synthesize` 链路，只是 `voiceId`
由内置的 `voice-<persona>` 换成本档案的 `vref-<uuid>`；sidecar 用这段参考音频做零样本音色克隆，
`voiceDirection` 生成的演绎指令不变。解绑、删除或参考失效时，该 AI 自动回到内置声线，不阻塞对局。

来源：`PRD.md` FR-50；`FEATURES.md` F65 AC4；`changes/CHANGE-REQUEST-022.md` §3.2 / §4 / §5；
`RFCs/RFC-027-ai-voice-persona-delivery.md` §3.6 / §5。

## 2. 边界

- 不改 `src/engine/`，不新增 action / event / `GameState` 字段，不写事件流、存档、复盘或 LLM 上下文。
- 不改 RFC-027 的 12 个内置声线、`voiceDirection`、`VoiceGate` / `TurnGate`、`VoiceStage` 队列与回退链；
  客户端合成请求仍只带 `{ seq }`，不传文本、音频或声线标识。
- 参考音频只用于本机 sidecar 的这一个声线；不上传云端、不放公网 CDN、不注册静态资源、不进客户端构建。
- 不做 voice conversion、模型微调、ASR、多人声纹分离或伴奏检测；第一版「单人、无伴奏」靠上传者声明。
- 不新增账号；档案归属于上传时的匿名会话 cookie；其他会话不可见、不可改、不可删。
- 不新增 npm 依赖：上传使用 JSON + base64，不引入 multipart 解析器。

## 3. 数据模型与本地存储

### 3.1 ReferenceVoiceProfile

上传档案是服务端的独立记录（不是 `VoiceProfile` 常量，也不进 `GameState`）：

| 字段 | 类型 / 约束 | 说明 |
|---|---|---|
| `id` | `vref-<uuid>`，服务端生成 | **同时就是传给 sidecar 的 `voiceId`**；删除后不复用 |
| `label` | 去掉首尾空白后 1–40 字 | 仅用于显示，绝不参与路径拼接 |
| `transcript` | 去掉首尾空白后 1–500 字 | 用户填写的参考转写 |
| `durationMs` | 5 000–30 000（含端点） | 由 WAV 帧数 / 采样率算出 |
| `sampleRate` | 16 000–48 000 Hz | 第一版接受范围（assumption） |
| `channels` | 1 | 第一版只收单声道（assumption） |
| `bitsPerSample` | 16 | 第一版只收 16-bit PCM（assumption） |
| `sizeBytes` | ≤ 4 MiB | 原始 WAV 字节数 |
| `sha256` | 64 位 hex | 原始 WAV 的校验和 |
| `createdAt` | epoch ms | 服务端时间 |
| `ownerSessionId` | 匿名会话 id | **只在服务端存储，永不下发** |
| `boundPersonaId` | `string \| null` | 绑定的 AI 人格；未绑定为 `null` |
| `consent` | `{ rightToUse: true, notPublicFigure: true, singleSpeakerNoAccompaniment: true }` | 三个声明都必须为肯定；缺一拒收 |

对外 `ReferenceVoiceProfileView` 只包含
`{ id, label, transcript, durationMs, createdAt, boundPersonaId, boundPersonaLabel }`，不含
`ownerSessionId`、文件路径、`sha256` 或任何音频字节。`boundPersonaLabel` 由 `personaOf(boundPersonaId).label`
给出（未绑定为 `null`）；人格不是隐藏身份，不进任何投影规则。

档案 id 与现有内置 id 空间互不相交：内置是 `voice-<persona>`，上传是 `vref-<uuid>`。
`src/server/voice/profiles.ts` 的 `VOICE_PROFILES` / `voiceProfileForPersona` 保持原样（仍是 12 个内置档案），
上传档案不并入该常量，也不改变「同一人格换局仍同一内置档案」的默认行为。

### 3.2 本地目录与元数据

- 服务端配置 `HOWL_VOICE_PROFILES_DIR`（仅服务端与 sidecar 读取；默认 `<repo>/data/voice-profiles`，
  该目录写入 `.gitignore`；不注册给 `@fastify/static`，不在 `dist/client`）。
- 每个档案一个目录：`<HOWL_VOICE_PROFILES_DIR>/<id>/reference.wav` 与 `.../meta.json`。
  `reference.wav` 原样保存上传字节（不转码、不改写，`sha256` 对得上）；`meta.json` 存 §3.1 的全部字段。
  合成的 WAV 不落这个目录（仍按 RFC-027 只在内存缓存）。
- 目录名只用服务端生成的 `id`。不把 `label`、原文件名、任何客户端字符串拼进路径；`id` 必须匹配
  `^vref-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`。目录权限 0700、文件 0600。
- 写入先写临时目录、完整后再改名；失败清掉临时目录并返回 503 `VOICE_PROFILE_STORAGE_FAILED`，不留下半成品。
  启动时扫描目录读取 `meta.json`；缺 `meta.json`、JSON 坏或 `reference.wav` 缺失的条目跳过并告警，不使服务崩溃。
- 每会话最多 10 个档案；超过时 409 `VOICE_PROFILE_LIMIT_REACHED`。
- 档案用本地磁盘持久化，**跨服务重启仍在**（与 NFR-4 对局状态的「不要求重启后仍在」不冲突）：
  重启后重扫目录即可列出并继续解析绑定。存储实现通过 `buildApp` 注入（测试传临时目录），
  不使用模块级可变单例。档案不随对局释放而删除，也不自动过期；删除见 §5.3。

### 3.3 绑定

- 绑定存在 `meta.json` 的 `boundPersonaId`。**绑定的键是会话内的人格 `personaId`**，不是座位号、不是
  `gameId`：同一会话里同一人格在后续对局继续使用这个参考声线，直到解绑或删除（assumption Q-029-1）。
- 一个会话内同一人格至多一个绑定档案，一个档案同时至多绑定一个人格；把另一个档案绑到同一人格会
  自动解绑前一个，把同一档案改绑到另一个人格会解绑旧人格。未绑定的人格用内置声线。
- 绑定 API 只接收 `gameId + seat`（用户选的是「当前对局的某个 AI 座位」），服务端从该局
  `state.seats[seat].personaId` 换算成人格 id，不信任客户端传 personaId。
- 绑定只改 `meta.json`，不改 `GameState`、事件流或 `project()` 输出；不新增事件。

## 4. API

所有接口沿用 `resolveSession` 的匿名会话 cookie。响应失败时仍用
`{ "error": "CODE", "message": "中文说明" }`；`message` 不回显文件路径、转写或音频字节。
除下列新错误码外，游戏相关接口沿用现有 `GAME_NOT_FOUND` / `GAME_EXPIRED` / `TTS_*`。
公开的请求/响应类型（`ReferenceVoiceProfileView` 及其 Zod schema）放 `src/shared/api.ts`（API-1）；
对外只用 `id`，不把内部名称 `voiceId` / `voiceProfile` 写进 shared，RFC-027 AC-6 的隔离扫描保持为绿。

### 4.1 列出当前会话的档案

```http
GET /api/voice-profiles
→ 200 { "profiles": ReferenceVoiceProfileView[] }
```

只返回 `ownerSessionId` 等于当前会话的档案（含未绑定）；其他会话的档案既不在列表里，也不能按 id 访问。
没有 cookie 时按现有 `resolveSession` 语义新建会话并返回空列表。

### 4.2 上传

```http
POST /api/voice-profiles
Content-Type: application/json

{
  "label": "朋友的声线",
  "transcript": "这是这一段里说的话。",
  "audioBase64": "<WAV 的 base64>",
  "consent": {
    "rightToUse": true,
    "notPublicFigure": true,
    "singleSpeakerNoAccompaniment": true
  }
}
→ 201 { "profile": ReferenceVoiceProfileView }
```

- 只此路由放宽 bodyLimit 到 6 MiB（base64 后的上限；解码后音频 ≤ 4 MiB），其他路由的限额不变。
- `audioBase64` 严格解码；不接收文件名、不信任 MIME。服务端必须解析 RIFF/WAVE：
  PCM（format tag 1）、16-bit、单声道、16–48 kHz、至少一帧、峰值不全为零；时长按
  `帧数 / sampleRate` 计算，5.000 秒与 30.000 秒（含）都通过。`<5 s` 或 `>30 s` →
  422 `VOICE_PROFILE_DURATION_OUT_OF_RANGE`；不是上面这种 WAV → 415 `VOICE_PROFILE_FORMAT_UNSUPPORTED`；
  全零/空音频 → 422 `VOICE_PROFILE_SILENT`。
- 三个 consent 字段必须分别是 `true`：`rightToUse !== true` → 422 `VOICE_PROFILE_CONSENT_REQUIRED`；
  `notPublicFigure !== true` → 422 `VOICE_PROFILE_PUBLIC_FIGURE`；`singleSpeakerNoAccompaniment !== true`
  → 422 `VOICE_PROFILE_NOT_SINGLE_SPEAKER`。这就是「拒绝未授权/公众人物声明」的服务端口径：
  系统不做法务尽调、不验证录音到底是谁；用户不肯定声明就拒收（assumption Q-029-3）。
- `label` / `transcript` 缺失、为空、超长或 base64 无效 → 400 `VOICE_PROFILE_INVALID_BODY`。
  **不做 ASR**：`transcript` 必填且只取用户输入。第一版也不把 `transcript` 送给 sidecar 或作模型条件
  （见 §5.2 与 Q-029-4）。
- 任何拒绝都不得落盘或出现在列表里；同一会话第 11 个档案 → 409 `VOICE_PROFILE_LIMIT_REACHED`。

### 4.3 绑定、解绑

```http
PUT /api/voice-profiles/:id/binding
Content-Type: application/json

{ "gameId": "<本会话的对局>", "seat": 2 }
→ 200 { "profile": ReferenceVoiceProfileView }

DELETE /api/voice-profiles/:id/binding
→ 200 { "ok": true }        // 幂等；未绑定也成功
```

- `gameId` 必须是当前会话的对局；否则 404 `GAME_NOT_FOUND`。已释放的对局（事件流空）→ 410 `GAME_EXPIRED`。
  `seat` 必须是该局的 **AI 座位**（非玩家自己的座位，且 `personaId` 非空）；否则
  400 `VOICE_PROFILE_BINDING_INVALID`。绑定读 `state.seats[seat].personaId`，同 §3.3 的替换规则。
- 档案 id 不存在或属于别的会话一律 404 `VOICE_PROFILE_NOT_FOUND`（与「不认识」同一个响应，不泄露存在性）。

### 4.4 删除

```http
DELETE /api/voice-profiles/:id
→ 200 { "ok": true }
```

见 §5.3：同时删 `reference.wav`、`meta.json`、目录与绑定，清服务端缓存，并尽量通知 sidecar 清内存缓存。
重复删除或访问别的会话的档案 → 404 `VOICE_PROFILE_NOT_FOUND`。

### 4.5 错误码汇总

| HTTP | `error` | 触发 |
|---|---|---|
| 400 | `VOICE_PROFILE_INVALID_BODY` | 字段缺失/类型错、`label` 或 `transcript` 为空/超长、base64 无效 |
| 400 | `VOICE_PROFILE_BINDING_INVALID` | `seat` 不存在、是玩家席位或不是 AI 座位 |
| 404 | `VOICE_PROFILE_NOT_FOUND` | 档案不存在或属于别的会话（不区分，避免存在性泄露） |
| 404 | `GAME_NOT_FOUND` | 对局不存在或不属于当前会话（沿用现行） |
| 410 | `GAME_EXPIRED` | 对局已释放（沿用现行） |
| 409 | `VOICE_PROFILE_LIMIT_REACHED` | 当前会话已有 10 个档案 |
| 413 | `VOICE_PROFILE_TOO_LARGE` | 解码后音频 > 4 MiB，或 JSON body > 6 MiB |
| 415 | `VOICE_PROFILE_FORMAT_UNSUPPORTED` | 不是 PCM 16-bit / mono / 16–48 kHz 的 RIFF/WAVE |
| 422 | `VOICE_PROFILE_DURATION_OUT_OF_RANGE` | 时长 < 5 s 或 > 30 s |
| 422 | `VOICE_PROFILE_SILENT` | 无可解码帧或峰值全为零 |
| 422 | `VOICE_PROFILE_CONSENT_REQUIRED` | `consent.rightToUse !== true` |
| 422 | `VOICE_PROFILE_PUBLIC_FIGURE` | `consent.notPublicFigure !== true`（不愿声明不是公众人物） |
| 422 | `VOICE_PROFILE_NOT_SINGLE_SPEAKER` | `consent.singleSpeakerNoAccompaniment !== true` |
| 503 | `VOICE_PROFILE_STORAGE_FAILED` | 本地目录写入/删除失败且未能留下完整档案 |
| 503 | `TTS_UNAVAILABLE` / `TTS_TIMEOUT` / `TTS_ERROR` | sidecar 未配、超时或失败（沿用 RFC-027，客户端回退） |

## 5. 数据流与 RFC-027 的衔接

### 5.1 一次合成的路径（客户端不变）

```text
VoiceStage → POST /api/games/:id/voice/synthesize { seq }        （完全不变）
  → resolveSession / 校验 seq、事件可见性、speaker、玩家自己拒播   （完全不变）
  → voiceSynthesisRequest(...) 得到 text + instruction            （instruction 完全不变）
  → 新增解析：当前 session + speaker 的 personaId
       有可用绑定档案 → voiceId = profile.id（vref-…）
       否则          → voiceId = voiceProfileForPersona(personaId).id（内置 voice-…）
  → synthesizeVoice({ text, voiceId, instruction })               （TtsRequest 形状不变）
  → sidecar POST /synthesize → audio/wav
  → 原 VoiceStage `<audio>` / VoiceGate / 回退链不变
```

- `voiceId` 的解析**只在服务端**加一条「会话 + personaId 是否有可用档案」：实现上把解析器注入
  `voiceSynthesisRequest`（或等价的参数），后者仍负责可见性、文本与 `voiceDirection`；
  不把 `ownerSessionId` 或任何音频字段放进事件/投影。没有绑定解析器时，输出必须与现在逐字段相同。
- `voiceDirection(personaId + phase + 该发言者自己的 claim)` 不读档案；参考音频不改 instruction、不改
  人格、不改回合/计时。`voiceId` 只决定 sidecar 载入哪段参考音频。
- `tts.ts` 的缓存 key 已包含 `voiceId + instruction + text`（并含 sidecar base）；上传档案使用独立
  `vref-` 后天然与内置缓存隔离。删除/换绑后不得再命中旧档案的缓存（§5.3）。
- `voiceProfileForPersona(personaId).id` 仍是唯一内置声线映射，也是所有回退的目的地；`VOICE_PROFILES`
  保持 12 项，不把上传档案加入该数组。

### 5.2 sidecar 的参考音频寻址

RFC-027 的 `POST /synthesize` **请求体形状不变**：`{ text, voiceId, instruction }` → `audio/wav`。
不新增音频上传请求、不新增模型；只把 `voiceId` 到参考音频的解析扩一条本地路径：

| `voiceId` | 参考音频 | 说明 |
|---|---|---|
| `voice-<persona>` | `HOWL_TTS_REFERENCE_DIR/<voiceId>.wav`（现状） | 内置 12 声线，行为不变 |
| `vref-<uuid>` | `HOWL_VOICE_PROFILES_DIR/<voiceId>/reference.wav` | 上传档案；与 Node 共用同一个目录，只读 |

- 两个进程须指向同一 `HOWL_VOICE_PROFILES_DIR`（默认同一 repo 路径；显式配置时同值）。
  sidecar 对 `vref-` 的 `voiceId` 先校验 §3.2 的格式，拒绝 `/`、`..` 与任何别的前缀；
  文件缺失返回 404（Node 再按 503 回退）。Node 不向 sidecar 传路径。
- sidecar 只读 `reference.wav`，**不读 `meta.json`**，所以同意声明、会话 id、转写都不出 Node。
  `_refs` 现有内存缓存按 `voiceId` 扩容即可；新增幂等 `DELETE /references/:voiceId` 清一条
  （只清内存缓存，不删磁盘；由 Node 在删除档案时 best-effort 调用，失败不影响删除结果）。
- **第一版不使用参考转写做模型条件**：当前 CosyVoice 3 的 `generate()` 里 `ref_text`（zero-shot）
  与 `instruct_text` 是互斥分支，同时传会走 `ref_text` 而丢掉 RFC-027 的语气演绎；本 RFC 保留
  instruct 模式（`ref_audio + instruction`），转写只做必填档案元数据并展示给上传者。
  `assumption Q-029-4` 列为待确认；不因此引入 ASR 或改动现有模型路径。

### 5.3 删除、失效与回退

- **换绑/解绑**：每次合成实时解析，不缓存 `personaId → voiceId`；下一次合成请求就用新档案或内置。
  已在浏览器里的旧音频（`voiceAudio` 的 `Promise` 缓存）无法收回，最多播完当前已发出的句子。
- **删除**：`DELETE /api/voice-profiles/:id` 先校验归属，再删整个 `<dir>/<id>`（含
  `reference.wav` 与 `meta.json`，绑定随之消失）、清 `ttsCache` 中该 `voiceId` 的所有条目、
  best-effort 调 sidecar `DELETE /references/:voiceId`。sidecar 不在线时删除仍成功。
- **失效**：绑定指向的 `reference.wav` 不存在/不可读、`meta.json` 丢失或坏、目录读取失败时，
  解析器一律回退到该 persona 的内置 `voiceId`，不抛 500、不改游戏状态或计时；列表继续显示档案
  可让用户删除/重传。若 sidecar 自己失败/超时（含它找不到参考文件），沿用 RFC-027 的
  `503 TTS_*` → 浏览器语音 → 浏览器语音也失败才 `off` 的既有回退链。
- 删除不会删事件流里的任何东西——因为声线资料从未进入事件流；已合成过的句子在历史文本中仍存在，
  但音频不进入事件流、存档或复盘。

## 6. 安全与隔离

- **归属**：每次读写先 `resolveSession`；以 `ownerSessionId === session.id` 判定。列表不混入他人档案；
  按 id 访问不属于自己的档案统一 404，不返回「存在但无权」的区别。无账号、cookie 丢失即无法再访问；
  档案仍留在磁盘直到用户删除或运维清理（assumption Q-029-5）。
- **不进事件流 / LLM**：不新增事件类型、action 或 state 字段；`src/server/ai/` 与提示词构建不得 import
  档案模块，也不得出现 `vref-` / 转写 / `reference.wav` / `HOWL_VOICE_PROFILES_DIR`；投影、快照、复盘
  都不含这些数据（沿用 RFC-027 AC-6 的扫描方式并加新断言）。
- **不进客户端构建 / 公网**：`HOWL_VOICE_PROFILES_DIR` 与任何绝对路径只在服务端；`dist/client` 不含该
  变量、`vref-`、`reference.wav` 或 base64 音频。不将目录注册给静态服务，不提供下载原始音频的路由；
  `/api/voice-profiles` 只返回元数据，`<id>/reference.wav` 必须 404。sidecar 只在 `127.0.0.1`。
- **输入安全**：限制 JSON 6 MiB / 解码后 4 MiB / 每会话 10 个；WAV 解析按帧数、格式标签与时长校验；
  路径只由服务端 uuid 生成并做正则白名单，不接受文件名/标签进入路径；错误和日志不写转写、音频字节
  或绝对路径。上传内容永远不执行、不进 `eval` / 模板。
- **授权与残余风险**：`rightToUse` / `notPublicFigure` / `singleSpeakerNoAccompaniment` 是用户声明；
  系统不做本人身份核验、公众人物识别、声纹比对或伴奏检测（Q-029-3）。用户可随时删除；发现违规由
  上传者承担责任。这与 PRD FR-50「未勾选授权、无授权或公众人物样本必须拒绝」的服务端口径一致：
  **不肯定声明就拒绝**，而不是声称能技术鉴别。

## 7. 上传 UI

- 入口：对局内设置菜单（与现有语音开关同一处）新增「音色档案」。点开是独立面板/对话框，文案说明
  「上传一段 5–30 秒、单人、无伴奏的 WAV 作为某个 AI 的声线样本；仅本机用于这个 AI」。
- 表单：文件选择（`accept=".wav,audio/wav"`，仅 WAV）；档案名称 `label`；参考转写 `transcript` 必填；
  三个**默认未勾选**的确认框——①「我确认已获本人同意或已经取得使用授权」②「我确认这不是公众人物的声音」
  ③「我确认录音只有一个人、没有伴奏」。未选文件、名称/转写为空或任一框未勾选时上传按钮不可用；
  客户端校验只是便利，服务端仍按 §4.2 拒绝。客户端把文件读成 base64 发 JSON，不显示原始音频字节。
- 上传成功刷新列表：每条显示 `label`、时长、转写、绑定状态（`boundPersonaLabel` 或「未绑定」）与
  「绑定到 AI」「解除绑定」「删除」。绑定座位选择只列当前对局的 8 个 AI 座位（不含玩家自己），
  提交 `gameId + seat`；删除必须二次确认并明确说「会删除参考音频并恢复内置声线」。
- 收到 `VOICE_PROFILE_*` 4xx/5xx 时显示对应中文错误（415 格式、422 时长/声明、413 过大等），
  表单内容保留可改；不把内部错误原文或路径展示出来。无对局时不显示绑定操作。
- 全部按钮/输入/确认框有可访问名称，可只靠键盘到达并触发；错误区域用可见文字，不只用颜色。

## 8. 验收标准

1. **上传成功落盘**：同会话 `POST /api/voice-profiles` 提交合法 WAV + `label` + `transcript` + 三个
   consent 为真 → `201`，响应的 `id` 形如 `vref-<uuid>`；`GET /api/voice-profiles` 能列出该
   `ReferenceVoiceProfileView`（`boundPersonaId: null`、`boundPersonaLabel: null`），响应**不含**
   `ownerSessionId`、路径或音频字节；磁盘 `<HOWL_VOICE_PROFILES_DIR>/<id>/reference.wav` 字节与上传
   一致（`sha256` 相符），`meta.json` 含 §3.1 全部字段。
2. **格式、时长与数量边界**：恰好 5.000 s 与 30.000 s 通过；<5 s / >30 s → 422
   `VOICE_PROFILE_DURATION_OUT_OF_RANGE`；非 WAV、压缩/非 PCM16、立体声、采样率不在 16–48 kHz →
   415 `VOICE_PROFILE_FORMAT_UNSUPPORTED`；全零音频 → 422 `VOICE_PROFILE_SILENT`；解码后 >4 MiB 或
   JSON body >6 MiB → 413 `VOICE_PROFILE_TOO_LARGE`；字段缺失/`label` 或 `transcript` 为空或超长/
   base64 不合法 → 400 `VOICE_PROFILE_INVALID_BODY`；同会话第 11 个档案 → 409
   `VOICE_PROFILE_LIMIT_REACHED`；任何拒绝都不产生目录/列表项，写入失败 → 503
   `VOICE_PROFILE_STORAGE_FAILED` 且不留半成品。
3. **授权与声明拒绝**：`consent.rightToUse !== true` → 422 `VOICE_PROFILE_CONSENT_REQUIRED`；
   `consent.notPublicFigure !== true` → 422 `VOICE_PROFILE_PUBLIC_FIGURE`；
   `consent.singleSpeakerNoAccompaniment !== true` → 422 `VOICE_PROFILE_NOT_SINGLE_SPEAKER`；
   三种拒绝都不落盘、不进列表。服务端只按声明判定，不声称做了自动化身份核验。
4. **参考转写**：`transcript` 必须由用户提供（缺省/空白/超过 500 字 → 400
   `VOICE_PROFILE_INVALID_BODY`）；通过后按 trim 后的原文存储并随列表返回；本 RFC 不调用 ASR /
   Whisper / 任何转写服务，也不因缺转写而自动生成。
5. **会话归属隔离**：另一会话的列表不含本会话档案；用另一会话 cookie 对档案执行 `PUT .../binding`、
   `DELETE /api/voice-profiles/:id`、`DELETE .../binding` 都得到 404 `VOICE_PROFILE_NOT_FOUND`（与
   不存在的 id 相同），原会话仍能列出和操作自己的档案。
6. **绑定、换绑与解绑**：`PUT /api/voice-profiles/:id/binding {gameId, seat}` 对当前会话对局的 AI
   座位成功（200），返回/列表的 `boundPersonaId` 等于 `state.seats[seat].personaId`；玩家自己的座位或
   非法座位 → 400 `VOICE_PROFILE_BINDING_INVALID`；对局不属本会话 → 404；已释放 → 410；同一人格
   只保留一个绑定（另一个档案绑同一人格会解绑旧的），同一档案改绑会离开旧人格；
   `DELETE .../binding` 幂等成功。绑定持久存在，并在**下一次**合成请求立即生效（不缓存旧映射）。
7. **合成仍走同一 TTS**：绑定后，对该 AI 的可见发言调用原 `POST /api/games/:id/voice/synthesize {seq}`
   返回 200 `audio/wav`；服务端调用 sidecar 的 `POST /synthesize` 时 `voiceId === profile.id`（`vref-…`）、
   `text` 是该事件文本、`instruction` 与未绑定时由同一 `voiceDirection` 算出的完全一致；未绑定（或已
   解绑）时 `voiceId === voiceProfileForPersona(personaId).id`。原有的可见性 403、不存在 404、玩家自己
   发言 400 与客户端只传 `{seq}` 不变。
8. **sidecar 契约**：`POST /synthesize` 请求体仍是 `{text, voiceId, instruction}`，没有新增字段、没有
   转写或同意数据；sidecar 对 `vref-*` 只从 `HOWL_VOICE_PROFILES_DIR/<id>/reference.wav` 读取，拒绝
   路径分隔符/`..`/非白名单 id，`voice-*` 仍读原 `HOWL_TTS_REFERENCE_DIR`；参考文件缺失时 sidecar
   不成功返回，Node 先把 sidecar 的 404/400 记为现有 `TTS_ERROR` 并走 503 回退（解析阶段已发现的
   缺档按 AC-11 先回退内置）；不新增模型或 npm 依赖。真实 CosyVoice 的寻址用人工冒烟记录
   （模型不在自动测试里加载），服务端请求形状由 fake sidecar 自动断言。
9. **不进事件流、LLM 与客户端构建**：不新增事件/action/`GameState` 字段；`src/server/ai` 与提示词
   不引用档案、转写或 `HOWL_VOICE_PROFILES_DIR`；`src/shared` 仍不含 `voiceId` / `voiceProfile` /
   `HOWL_TTS`（沿用 RFC-027 隔离扫描）；`dist/client` 不含 `HOWL_VOICE_PROFILES_DIR`、`vref-`、
   `reference.wav` 或上传音频；没有任何路由/静态路径可读取 `reference.wav`（直接 GET 该路径 404），
   日志也不得包含转写或音频字节。
10. **删除即删音频**：档案所有者 `DELETE /api/voice-profiles/:id` 成功后，整个 `<dir>/<id>` 目录
    （`reference.wav`、`meta.json`）不存在、列表不再出现、绑定消失，`ttsCache` 中该 `voiceId` 的条目
    被清除，并 best-effort 调用 sidecar `DELETE /references/:id`（sidecar 离线时删除仍成功）；再次
    删除或由别的会话删除 → 404；随后该人格的合成使用内置 `voiceId`。
11. **失效回退**：解绑/删除后，或绑定的 `reference.wav` 缺失/不可读、`meta.json` 损坏时，下一次合成
    解析为内置 `voiceId`，不抛 500、不改变对局状态/计时；若这次合成仍遇到 sidecar 离线/超时/500/
    首包失败，沿用 RFC-027 的 503 → 浏览器语音 →（浏览器语音也失败）`off` 的既有回退，不阻塞对局。
12. **持久化与坏数据**：用同一个 `HOWL_VOICE_PROFILES_DIR` 重建服务（模拟重启）后，列表、转写、
    绑定仍在，绑定人格仍解析为 `vref-…`；缺失 `meta.json`、坏 JSON 或缺 `reference.wav` 的档案
    被安全跳过/不可用，不使启动崩溃，也不影响其他档案；存储以临时目录注入而非模块级全局。
13. **UI**：设置菜单有「音色档案」入口；表单含 WAV 文件选择、`label`、`transcript` 和三个**初始
    未勾选**的授权/非公众人物/单人无伴奏确认框，未齐备时不能提交；服务端错误映射为可见中文提示
    且不会把失败档案加入列表；成功后列表展示并可选择当前对局的 AI 座位绑定、解除绑定、二次确认
    删除；全部控件有可访问名称、可键盘操作。
14. **旧链路回归**：`VOICE_PROFILES` 仍有且仅有 12 项、`voiceProfileForPersona` 与 `voiceDirection`
    输出不变；未上传/未绑定时 RFC-025/027 的合成请求逐字段与现在相同；既有
    `voice-profiles` / `voice-tts` / `voice-synth-route` / `voice-stage` / `voice-tts.spec.ts` 等回归全绿，
    客户端 `voiceAudio(gameId, seq)` 的请求体仍只有 `{ seq }`。

## 9. Open Questions（assumption，开工前需用户确认）

| ID | 待定问题 | 本 RFC 暂用的 assumption |
|---|---|---|
| Q-029-1 | 绑定跟「这一局的某个座位」还是跟「AI 人格」？换局/下一局是否还生效？ | **(assumption)** 跟人格、属于当前匿名会话：UI 选当前对局的 AI 座位，服务端换成 `personaId` 存；同一会话后续对局同人格继续生效，直到解绑/删除。只对单局定位需改 `boundPersonaId` 的键。 |
| Q-029-2 | 第一版接受哪些音频？ | **(assumption)** WAV only：RIFF/WAVE PCM 16-bit、单声道、16–48 kHz、5.000–30.000 s 含端点、解码后 ≤4 MiB；mp3/ogg/m4a/webm、立体声、浮点等一律 415。 |
| Q-029-3 | 「单人、无伴奏」和「有授权/非公众人物」怎么核验？ | **(assumption)** 只校验用户在 UI 勾选并随请求提交的声明；服务端不自动识别说话人数/伴奏/公众人物/身份。不肯定声明即拒收，不声称技术鉴别。 |
| Q-029-4 | 参考转写是否要参与音色条件？ | **(assumption)** 由用户填写、必填、存元数据并在列表展示；第一版不做 ASR，也不把它送 sidecar/模型（保留 `instruct_text` 的 RFC-027 语气演绎；`ref_text` 与 `instruct_text` 当前互斥）。日后要原生 zero-shot 转写条件，另走变更。 |
| Q-029-5 | 档案保留多久、会话 cookie 丢了怎么办？ | **(assumption)** 本地磁盘持久保存，直到用户删除或运维清理；不随对局释放/会话过期/清 cookie 自动删除（无账号版只能靠原 cookie 管理；运维可清目录）。 |
| Q-029-6 | 上传数量和体积上限、传输方式 | **(assumption)** 每会话最多 10 个；JSON + base64 单次上传（body 6 MiB、解码 4 MiB），不新增 multipart 依赖。 |
| Q-029-7 | 是否需要上传后的独立「试听」或转写编辑？ | **(assumption)** 第一版不做；绑定后下一句合成即用该声线，想换只能删档重传。 |

## 10. 依据与相关接口

- `PRD.md` FR-50；`FEATURES.md` F65 AC4；`RULES.md` RUL-21、RUL-24、SEC-1/2/4/5、API-1、A11Y-1。
- `RFCs/RFC-027-ai-voice-persona-delivery.md` §3.1 sidecar 契约、§3.2 声线档案、§3.4 合成入口、
  §3.6 参考音频（里程碑 B）、§4 AC3/AC5/AC6/AC8。
- 现状接口：`src/server/voice/profiles.ts`（`VoiceProfile`、`VOICE_PROFILES`、`voiceProfileForPersona`）、
  `src/server/voice/request.ts`（`voiceSynthesisRequest`）、`src/server/voice/tts.ts`
  （`TtsRequest`、`synthesizeVoice`、缓存）、`src/server/voice/direction.ts`（`voiceDirection`）、
  `services/voice/mlx_server.py` 与 `services/voice/server.py` 的 `_reference` / `/synthesize`、
  `src/server/routes/games.ts` 的 `POST /api/games/:id/voice/synthesize`。
- 测试计划见 `TEST-STRATEGY.md` 的 `## RFC-029` 小节。
