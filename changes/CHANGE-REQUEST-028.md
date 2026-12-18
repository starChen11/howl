# CHANGE-REQUEST-028 · 删除本地 TTS，云端 Seed TTS 3.0 成唯一引擎

**状态**: 已接受（2026-12-18，用户确认、lead 转达）
**提出日期**: 2026-12-18
**依据**: 用户确认「项目如已不依赖本地语音模型就删除相关代码和本地模型，太占磁盘」；现状已确认默认
云端 Seed TTS 3.0，仍保留 RFC-027/029 的本地 CosyVoice sidecar fallback 代码与 3.6GB ignored 产物。
**分类**: Feature Removal / Technical Change；Medium；Should have（F65）
**Decision**: Accepted
**收口**: 删除本地 TTS 代码、模型、venv 与旧 12 档人格声线；保留 `audio/`、`voice-pack/`（20 条）、
离线 `prepare_voice_pack.py` / `transcribe_voice.py`；云端唯一，无 key / 非法声线配置 / 坏包
`voiceTts=false`、合成 503、浏览器语音回退；RFC-027 / 029 / 030 / 031 同步后 `Reviewed → Spec changed → Implemented`
（待复核）。不改 `reviews/`，不启动 reviewer。

## 1. 总结与决定

用户确认项目已不依赖本地语音模型并同意清理。按要求执行：

1. **删除本地 sidecar 代码与支持本地路径的代码**：`services/voice/server.py`、`mlx_server.py`、
   `requirements.txt`、`requirements-mlx.txt`、`download_model.py`、`prepare_references.py`、
   `reference_lookup.py`、`references/`、`.venv`、`.venv-mlx`、`CosyVoice`、`models`、
   `__pycache__` 全部删除；`tests/meta/voice-pack-sidecar.test.ts` 与
   `tests/meta/fixtures/voice_pack_sidecar_probe.py` 删除；`package.json` 的 `voice:sidecar`、
   `voice:sidecar:pytorch`、`voice:references` 删除。
2. **保留离线声线包导入工具**：`prepare_voice_pack.py` / `transcribe_voice.py` 是制作仓库资源时
   的离线工具，不是 TTS 引擎、不进运行时、不引入 NPM 依赖；保留并把注释/README 改为
   「离线工具 + 可选 Whisper」，删除它们对 `.venv` / requirements 的引用。这样继续能重建 20 条
   `voice-pack/`，而不留任何本地 TTS 模型或运行时路径。
3. **保护仓库数据**：`audio/`（20 条源录音）与 `voice-pack/`（manifest + 20 个 WAV）字节未改、
   均仍在 git 中；清理前后二者合集的 SHA-256 清单摘要均为
   `b963e4c645e95461ba862b7830b8e175434c3920579ea004590fa4bd760829b9`。`.env` 保留（gitignored、
   `git ls-files .env` 为空），只删本地 TTS 键与单声线兜底键；不删 `.git`。
4. **代码云端-only**：删除 `TtsProvider` / `resolveTtsProvider` / `synthesizeLocalVoice` /
   `localBaseUrl` / 本地缓存键、本地 env（`HOWL_TTS_PROVIDER`、`HOWL_TTS_URL`、
   `HOWL_TTS_ENABLED`）、`VOLC_TTS_VOICE_ID` 单声线兜底与旧 12 档 `voice-<persona>` 声线（含
   `src/server/voice/profiles.ts`、`VOICE_PROFILES`、`voiceProfileForPersona`）。
   `resolveSeedTtsVoiceId` 只查 env 的 10 条 vpack→Seed 映射；未映射返回 `undefined`。
   `isVoiceTtsConfigured(env)` 仅在 `VOLC_TTS_API_KEY` 非空且 `VOLC_TTS_VOICE_IDS` 恰好 10 条互异
   非空时 true；`GET /api/games/:id` 的 `voiceTts` 还要求声线包成功加载。缺任一项 → 503
   `TTS_UNAVAILABLE` 且 0 fetch，客户端回退浏览器语音。`VOLC_TTS_*` 与
   `HOWL_TTS_TIMEOUT_MS` 全部保留（TTS 原本仅超时、无重试配置，本轮不新增行为）。
5. **路由/请求收紧**：`voiceSynthesisRequest` 第 4 个参数 `packedVoiceId` 必填（空串 400，
   不再回退人格声线）；`voiceAssignmentsForGame` / `voiceIdForSeatInGame` 的 `availableIds`
   改为必填且路由只传 `volcTtsVoicePool(env)` 的 10 条池（无 20 条默认池）；
   `postmortemVoiceRequest` 的 `voicePool` 必填，`voicePack === null` 或 `voicePool === null`
   均 503；`/voice/synthesize`、`/voice/postmortem` 在坏包/缺 key/非法声线列表时前置 503 且不发
   fetch。`voice-pack/` 的 `vpack-11`…`vpack-20` 只保留为来源数据，永不参与运行时抽样。
6. **测试与扫描**：删除本地 fallback 测试（`voice-tts`、`voice-synth-route`、
   `voice-pack-route`、`voice-postmortem-route` 的本地分支与 20 抽 8 用例）；补云端-only
   fail-safe 锁：无 API key / `VOLC_TTS_VOICE_IDS` 缺省·格式错·重复 / 坏包 → `voiceTts=false`、
   503、0 fetch；`voiceSynthesisRequest` 缺 `packedVoiceId` → 400；未映射 voiceId（含
   `vpack-11`…`vpack-20`）→ `TTS_UNAVAILABLE` 且 0 fetch。`tests/security/voice-isolation.test.ts`
   新增 CR-028 扫描：`services/voice` 无 sidecar/venv/模型/requirements/references，`src` 无旧
   本地 env / `synthesizeLocalVoice` / `resolveTtsProvider` / `voiceProfileForPersona`，`package.json`
   无本地语音脚本。e2e `voice-tts.spec.ts` 从 `services/voice/references/*.wav` 改为**内嵌
   50ms 静音 WAV 夹具**，不依赖任何本地模型样本。
7. **文档同步**：PRD v0.17（FR-44/49/50、D55–D61 补注、新增 D62）、FEATURES v1.11（F65、F60 AC5）、
   RULES v1.19（RUL-24）、RFC-027 / 029 / 030 / 031（AC 与规范性小节同步）、TEST-STRATEGY v1.51、
   RFCS v2.268（四份 RFC → `Implemented`，§8.146）、`.env.example`、`services/voice/README.md`。
   `changes/CHANGE-REQUEST-027.md` 等历史记录与 `reviews/` 一律不改。

## 2. 影响分析

### 2.1 逐文件修改清单

| 文件 / 目录 | 修改 |
|---|---|
| `services/voice/server.py`、`mlx_server.py`、`requirements*.txt`、`download_model.py`、`prepare_references.py`、`reference_lookup.py`、`references/` | 删除（本地 CosyVoice TTS sidecar 及模型环境） |
| `services/voice/.venv`、`.venv-mlx`、`CosyVoice`、`models`、`__pycache__` | 删除 ignored 本地目录（见 §8 du） |
| `services/voice/prepare_voice_pack.py`、`transcribe_voice.py`、`README.md` | **保留**为离线声线包导入工具并改读 README / 文档：无本地 TTS 引擎，无 `.venv` / requirements 路径，Whisper 是可选离线 ASR；README 说明保留原因 |
| `tests/meta/voice-pack-sidecar.test.ts`、`tests/meta/fixtures/voice_pack_sidecar_probe.py` | 删除（无 sidecar 可测） |
| `package.json` | 删除 `voice:sidecar`、`voice:sidecar:pytorch`、`voice:references` 脚本 |
| `src/server/voice/tts.ts` | 删除 `TtsProvider` / `resolveTtsProvider` / `synthesizeLocalVoice` / 本地缓存键；`isVoiceTtsConfigured` 为 key + 10 条 map 合法；只调 `synthesizeSeedTts` |
| `src/server/voice/volc-tts.ts` | `resolveSeedTtsVoiceId` 只查 env map；删除 `VOLC_TTS_VOICE_ID` 未映射兜底与本地 fallback 注释；保留 10 条 map / `HOWL_TTS_TIMEOUT_MS` |
| `src/server/voice/request.ts` | 删除 `voiceProfileForPersona` 回退；`packedVoiceId` 必填，空串 400 |
| `src/server/voice/postmortem.ts` | `voicePool` 必填；`voicePool===null` / `voicePack===null` → 503；删除人格声线降级 |
| `src/server/voice/voice-pack.ts` | `voiceAssignmentsForGame` / `voiceIdForSeatInGame` 的 `availableIds` 必填；删除 20 条默认池与本地 fallback 注释 |
| `src/server/voice/profiles.ts`、`tests/server/voice-profiles.test.ts` | 删除 profiles；测试改名 `tests/server/voice-direction.test.ts` 并只留 `voiceDirection` 测试 |
| `src/server/routes/games.ts` | 去掉 provider 分支；三条件 fail-safe（`voicePack` / `voicePool` / `isVoiceTtsConfigured`）→ 503 0 fetch；`voiceTts=voicePack!==null && isVoiceTtsConfigured()`；postmortem 传 `voicePool` |
| `src/server/app.ts` | 坏包仍启动但日志改为「语音将回退浏览器」，不再降级人格声线 |
| `tests/server/voice-tts.test.ts`、`voice-seed-tts.test.ts`、`voice-synth-route.test.ts`、`voice-pack-route.test.ts`、`voice-pack-selection.test.ts`、`voice-postmortem-route.test.ts`、`voice-visibility.test.ts`、`tests/helpers/voice-postmortem-route.ts` | 删除本地 fallback / `VOLC_TTS_VOICE_ID` / 人格声线 fixture；改为云端-only，新增 fail-safe / 删除锁；改名后的 direction 测试补 `packedVoiceId`；所有 `voiceAssignmentsForGame` 调用传 10 条池 |
| `tests/e2e/voice-tts.spec.ts` | 不再读 `services/voice/references`；内嵌生成的 50ms 静音 WAV |
| `tests/e2e/voice.spec.ts`、`src/client/api.ts`、`src/client/components/VoiceStage.tsx` | 删除 sidecar/本地 TTS 过时注释 |
| `tests/security/voice-isolation.test.ts`、`tests/security/voice-pack-isolation.test.ts` | 新增 CR-028 删除扫描；运行时扫描只扫 `src`；`services/voice` 仅剩 3 个文件 |
| `tests/meta/voice-pack-import.test.ts` | 去掉对旧 references 的临时 fixture 命名，保留离线导入测试 |
| `.env.example`、`.env`（本机 gitignored） | 删除本地 sidecar 变量与 `VOLC_TTS_VOICE_ID`；保留 `VOLC_TTS_*`、`HOWL_TTS_TIMEOUT_MS` 等 |
| `.gitignore`、`.prettierignore`、`eslint.config.js` | 删除已不存在本地 sidecar 目录的 ignore 条目 |
| `PRD.md`、`FEATURES.md`、`RULES.md`、`TEST-STRATEGY.md`、`RFCS.md`、RFC-027/029/030/031、`services/voice/README.md` | 按 §1.7 同步；新增 D62、CR-028 记录与实现备注 |

### 2.2 受影响的既有 RFC / 状态

- **RFC-027**（Reviewed）：§3.1 改为「本地 sidecar 已删除」；§3.2 声线分配改 RFC-029/030；
  §3.4 合成入口云端-only；§3.6 B 接口背景；§4 AC1–8 与 §5 同步 → `Implemented`（待复核）。
- **RFC-029**（Reviewed）：§1/2/3.4/4.1–4.3/5/6/7/8/9/10 去掉 12 档人格声线与 20 抽 8 本地
  fallback，`availableIds` 必填、坏包 503 fail-safe、保留声线包与 `vpack-11`…`vpack-20` 数据
  → `Implemented`（待复核）。
- **RFC-030**（Reviewed）：§1–§11 云端口径；删除本地 provider 选择，`isVoiceTtsConfigured`
  = key + 10 条 map；新增 `VOLC_TTS_VOICE_ID` / local env 删除说明；§15 记录 CR-028 →
  `Implemented`（待复核）。
- **RFC-031**（Reviewed）：§3.2 `voicePack===null` → 503；§5/§6 AC5/AC8/§8 Q-031-6 同步；新增
  CR-028 实现备注 → `Implemented`（待复核）。
- **RFC-025**：语音播报/回退契约未改，状态与 AC 不变，保持 `Reviewed`。
- **RFC-023 / 026**：无新增改动。
- **reviews/**：未改任何既有结论；未启动独立 reviewer。

## 3. 冲突检查

- **RULES**：不违反；按 CR 同步 **RUL-24**（`v1.19`）为云端唯一、删除本地 fallback、保留
  声线包数据。SEC-8 不变（`VOLC_TTS_API_KEY` 只服务端）；SEC-1 / SEC-5 仍成立（client / shared
  无 TTS 配置/声线）。不需要新增规则 ID，也不改任何规则编号。
- **PRD 历史决策**：用户 2026-12-17 的 D58 曾把本地 MLX 保留为非默认 developer fallback（旧
  备选表还把「只留云端并删除本地 fallback」列为未选）。本次用户 2026-12-18 明确确认项目已
  不依赖本地模型并批准删除，**推翻的是「保留本地 fallback」这一条，不是云端默认/10 抽 8/
  隐私边界**；因此新增 D62 并回写 D55/D57/D58/D59/D61 的现行口径，旧记录保留。旧备选里
  「只留云端并删除本地 fallback」正是本轮采用，冲突已记录在 D62。
- **旧 CR-025 / CR-026 / CR-027**：不改其历史记录或结论；10 条 env 映射、10 抽 8、赛后同席
  复用与 fail-safe 继续有效。本轮额外删除 `VOLC_TTS_VOICE_ID` 未映射兜底（CR-027 原「仅未映射
  兜底」的语义现在没有正常用途；所有正常路径只用 `vpack-01`…`vpack-10` 的 env 映射）。
- **旧 12 档人格声线**：原 RFC-027 A 阶段的事实与 D57「保留旧 12 条为兼容降级」被本轮删除；
  删除后没有正常入口，继续保留只会是死代码；文档用 CR-028 明确记录。
- **未违反流程硬规则**：本变更走 `/manage-changes`，CR-028 已记录用户确认；受影响 RFC 的 AC
  改变后状态记 `Implemented`（待复核），未改 `reviews/`、未启动 reviewer。更新在同一个提交。

## 4. 备选方案与被拒理由

| 方案 | 结论 |
|---|---|
| 保留本地 CosyVoice fallback 与模型 | **拒绝**：用户明确要求清理约 3.6GB 且已不依赖本地模型；保留会继续占磁盘并维持分叉路径 |
| 一并删除 `prepare_voice_pack.py` / `transcribe_voice.py` 与 meta 测试 | **不选**：它们是离线声线包导入工具（不是本地 TTS 模型），保留可继续从 `audio/` 重建 `voice-pack/`；README 已明确离线、非运行时依赖 |
| 保留 `VOLC_TTS_VOICE_ID` 单声线兜底给旧 `voice-<persona>` | **拒绝**：本地/旧 persona 路径已删除，正常云端 8 席只应来自 10 条 env 映射；保留会为「配置非法也能出声」留后门 |
| 保留旧 12 档人格声线 / `profiles.ts` 作为坏包降级 | **拒绝**：没有云端 12 声线映射，也无本地引擎；坏包时正确行为是 `voiceTts=false` + 503 + 浏览器回退 |
| 删除 `audio/` 或 `voice-pack/` 以回收更多磁盘 | **拒绝**：云端 10 条声线池仍用 `voice-pack` 的 entries 与 manifest 校验；`audio/` 是入库源数据，用户明确保留 |
| 同时删除 voice-pack 中未使用的 `vpack-11`…`vpack-20` | **拒绝**：用户明确不删 `voice-pack/`；20 条是声线包来源数据，`vpack-11`…`20` 只是不进入云端抽样 |
| 只删 ignored 产物、不改代码 | **拒绝**：sidecar 代码/本地 env/旧 fallback 测试仍在会误导后续部署；必须同步 RFC/测试并 fail-safe |
| 配置缺失/坏包时保留旧单声线 / 启动即崩溃 | **拒绝**：违反既有 fail-safe 口径；应为 `voiceTts=false`、503 且 0 fetch，客户端回退浏览器 |
| 改 `reviews/` 结论或跳过 reviewer | **拒绝**：流程要求不改评审；四份 RFC 记 `Implemented` 等待独立复核 |

## 5. 测试 / 验证策略

- **单测**：删除本地 fallback / provider 选择用例；新增/保留云端-only：
  `isVoiceTtsConfigured` key+10 map 矩阵、缺失/9/11/空项/重复、未映射 voiceId 0 fetch、
  `voiceSynthesisRequest` missing id 400、`voiceAssignmentsForGame` 必填池、
  8 席 `S_TEST_*` 互异、坏包/无 key -> `voiceTts=false` + 503、云端 200 `audio/mpeg`、
  403/404/400 校验、缓存、超时/网络错、key 不泄漏。
- **安全/删除锁**：`tests/security/voice-isolation.test.ts` 断言 `services/voice` 无 sidecar / venv /
  模型 / requirements / references；`src` 无旧本地 env、`synthesizeLocalVoice`、
  `resolveTtsProvider`、`voiceProfileForPersona`；`package.json` 无 `voice:sidecar*` /
  `voice:references`；e2e 不读 `services/voice/references`。
- **e2e**：`voice-tts.spec.ts` 用内嵌 50ms 静音 WAV（8kHz/mono/PCM16）跑
  「发言 → synthesize → audio.ended → 下一条」，不再依赖本地模型样本。
- **回归门禁**：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`
  （unit + client + meta）、voice 相关 e2e、`trace-check.py`、`du` / `git status`、dev API
  `voiceTts` 读取（只核布尔，不打印 key / 声线列表）。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 误删 `audio/`、`voice-pack/` 或 `.env` | 删除前只针对经 `realpath` 验证的 services/voice 下 ignored 目录；清理前后 `audio/`+`voice-pack/` SHA 摘要一致；`.env` 只按键名过滤，保留 `VOLC_*` 与 `HOWL_TTS_TIMEOUT_MS`；`git ls-files .env` 为空 |
| 删掉 `.venv` 后离线导入跑不起来 | 离线工具文档改为通用 `python3` + 可选 `openai-whisper`；测试用 `--asr-command` 注入 fake ASR，不依赖 venv；ffmpeg/ffprobe 与 Whisper 仅是制作资源时可选工具 |
| 删除旧 persona 后坏包没有声线 | 明确 fail-safe：`voiceTts=false`、503、0 fetch、浏览器语音；测试锁坏包/缺 key 场景 |
| `VOLC_TTS_VOICE_ID` 仍有部署环境值 | 代码不再读取；`.env` 和 `.env.example` 已删；src 扫描锁无残留 |
| 静态注释/文档仍声称保留本地 fallback | 全面 grep；RFC 规范小节、PRD/FEATURES/RULES/TEST-STRATEGY/RFCS/README 同步；历史 Implementation Notes 保留为 dated 记录 |
| 本地 dev server 仍持旧 env/旧进程 | tsx watch 重启后实际 `GET /api/games/:id` 返回 `voiceTts:true`（只核布尔，不打印值）；`.env` 保留 `VOLC_*`；生产启动仍需 .env |
| 删掉 sidecar 测试降低覆盖 | 增加云端失败、坏包、配置缺失与删除锁；全量门禁回归；`reviews/` 既有结论不改，待 reviewer 复核 |
| `.env` 中误留旧 key / 误提交 | `.env` ignored，`git ls-files .env` 为空；验证只读键名不读值；不打印 key |

## 7. 决策记录

- 2026-12-18：用户确认（lead 转达）项目已不依赖本地语音模型、要求删除本地代码与约 3.6GB 本地
  模型产物。本 CR **Accepted**。选择：删除本地 TTS（sidecar、模型、venv、参考、旧 12 档人格声线、
  `VOLC_TTS_VOICE_ID`、本地 env/脚本）；保留云端 Seed TTS 3.0（`VOLC_TTS_*` + `HOWL_TTS_TIMEOUT_MS`）、
  浏览器语音回退、`audio/`、`voice-pack/` 与离线导入工具。
- 说明：TTS 代码以来只有 `HOWL_TTS_TIMEOUT_MS` 超时，无独立 TTS retry/重试配置；本轮不新增重试，
  云端 `TTS_TIMEOUT` / `TTS_ERROR` / `TTS_UNAVAILABLE` 行为与浏览器回退链保持。
- 受影响 RFC 的 AC 改变：`Reviewed → Spec changed → Implemented`（待复核）；`reviews/` 不改、未启动
  reviewer。`RFC-025` 与 AC 未变，保持 `Reviewed`。
- 未启动 reviewer；需要后续独立 reviewer 按 CR-028 复核（重点见 §8）。

## 8. 验证（2026-12-18 本机实跑）

- **磁盘**：清理前 `du -sk services/voice` = **3,753,920 KiB**；其中 `.venv` 1,458,168、`.venv-mlx`
  911,064、`models` 1,374,532、`CosyVoice` 7,472、`references` 2,596、`__pycache__` 20（KiB）。
  清理后 `du -sk services/voice` = **32 KiB**；回收 **3,753,888 KiB ≈ 3.58 GiB / 3.84 GB**。
  剩余仅 `README.md`（8KiB）+ `prepare_voice_pack.py`（20KiB）+ `transcribe_voice.py`（4KiB）；
  ignored 目录已无（`git status --ignored=matching services/voice` 无 `!!`，仅 tracked 删除/修改）。
- **受保护数据**：清理前后 `find audio voice-pack -type f | sort | shasum` 的合集 SHA-256 均为
  `b963e4c645e95461ba862b7830b8e175434c3920579ea004590fa4bd760829b9`；`audio/` 20 源与
  `voice-pack/` 21 生成物仍在 git；`.env` 仍 ignored（`git ls-files .env` 为空），剩余键
  `DEEPSEEK_API_KEY`、`LLM_*`、`HOWL_TTS_TIMEOUT_MS`、`VOLC_TTS_API_KEY`、`VOLC_TTS_MODEL`、
  `VOLC_TTS_VOICE_IDS`；未打印任何值。
- **门禁**：`pnpm typecheck` exit 0；`pnpm lint` exit 0；`pnpm format:check` exit 0。
  `pnpm test` → unit+client **138 files / 1373 tests passed**；meta **8 files / 43 tests passed**
  （较前少 5 个本地/旧人格测试与 1 个 sidecar meta 文件 / 7 个用例）。定向 e2e
  `playwright test tests/e2e/postmortem.spec.ts tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --project=chromium`
  → **3 passed（35.0s）**。
  `python3 .dsh/skills/manage-changes/scripts/trace-check.py .` → **0 FAIL / 15 WARN**（既有跨 RFC
  拆分与 F45 Could 延后 warning）。`pnpm build` 由 meta `build.test` 跑过。
- **dev API（只核布尔）**：tsx watch 重启后创建 `aiMode:scripted` 对局，`GET /api/games/:id` 返回
  `voiceTts:true`（说明源码与 `.env` 重新加载成功；未打印 key 或声线列表）。
- **待独立 reviewer 复核**：四份 RFC 的新 AC / §8.146 / CR-028；重点核对本地 TTS 代码与模型文件
  0 残留、`voiceTts=false`（无 key / 10 条非法 / 坏包）+ 503 + 0 fetch、浏览器回退未变、`voice-pack/`
  与 `audio/` 完好、旧 `VOLC_TTS_VOICE_ID` 无读取路径、`reviews/` 未改；并确认 `services/voice`
  仅保留离线导入工具与 README 这一取舍。
