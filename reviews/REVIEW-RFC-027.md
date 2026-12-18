# REVIEW-RFC-027 · RFC-027 Round 1 独立评审

- **评审日期**：2026-12-16
- **评审对象**：HEAD `a1995c5`；RFC-027 提交 `633aba6`、`ed1b599`、`1c53a8b`、`6d87f46`、`15ed0aa`、`a1995c5`
- **评审依据**：`PRD.md`、`FEATURES.md`、`RULES.md`、`RFCs/RFC-027-ai-voice-persona-delivery.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-022.md`
- **评审方式**：全新上下文；只读仓库并实跑；未把实现者的 Implementation Notes 当作证据
- **最终结论**：**Changes requested**

## Round 1 -- 2026-12-16

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`；开始与所有探针恢复后 `git status --porcelain` 均为空。未做 `git commit`。

```text
$ pnpm typecheck
> tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit
（无诊断，exit 0）

$ pnpm lint
> eslint .
（无诊断，exit 0）

$ pnpm format:check
> prettier --check .
Checking formatting...
All matched files use Prettier code style!
（exit 0）

$ pnpm test
 Test Files  114 passed (114)
      Tests  1067 passed (1067)

 Test Files  7 passed (7)
      Tests  35 passed (35)
（unit/client 与 meta 均 exit 0；含 tests/meta/coverage.test.ts）

$ pnpm build
vite v8.3.8 building client environment for production...
✓ 155 modules transformed.
...
vite v8.3.8 building ssr environment for production...
✓ 81 modules transformed.
...
✓ built in 29ms
（exit 0）

$ pnpm test:e2e
Running 18 tests using 1 worker
...
  18 passed (4.1m)
（Chromium 16 + Firefox 2，exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
（exit 0；RFC 未改引擎，仅作冒烟）
```

- 首次 `pnpm test`、`pnpm build`、`pnpm test:e2e` 与探针全部恢复后的复跑：`pnpm test` 仍 114 files / 1067 tests + meta 7 files / 35 tests，`pnpm test:e2e` 仍 18 passed（4.0m）。
- 另跑 `grep -RIl --exclude='*.map' -E 'HOWL_TTS|127\.0\.0\.1:8765|8765|voiceId|voiceProfile' dist/client`：无匹配；`voiceTts` 只出现在 `dist/client/assets/App-*.js`。这是 AC6 的本轮实测补充。
- 本地 `127.0.0.1:8765` 没有 sidecar 在跑，本轮没有重跑真实 CosyVoice 合成或 RTF 实测；这部分只能是 Implementation Notes 的自述，不能当作独立验证。
- `src/engine/` 在 RFC-027 的提交范围内为零改动。

### 2. Product Type 与检查范围

`PRD.md:20-22` 的 Product Type 是 **game（主）+ web app（交付形态）**。按这两类检查玩家可见行为、可追溯需求、测试、安全隔离与浏览器主路径。mobile app、library/SDK、CLI、service/API、data pipeline 没有独立交付物，相关专项检查 N/A；平台认证、帧预算、手柄、存档、账号、SEO、离线与多端同步同样按 PRD 的显式跳过表不适用。

### 3. 逐条验收标准矩阵

| AC | 结论 | 行为与“会红”的证据 |
|---|---|---|
| 1 TTS 音频替代系统音色 | **PARTIAL** | `tests/client/voice-stage.test.tsx:129-183` 断言 `voiceAudio(gameId, seq)`、使用 `new Audio`/blob URL、`spoken === []`、`onended` 后清空当前句；M1 禁用 TTS 分支 → **2 failed / 4 passed**。但这是 mock 掉 `ApiClient` 之后的组件测试：真实 `ApiClient.voiceAudio` 与 `voiceTts` 接线没有被锁——M3 让 `voiceAudio` 永远返回 null，整套测试仍全绿；M5 让 GET 永远返回 `voiceTts:false`，unit+client 仍 114 files / 1067 tests 全绿。 |
| 2 8 个 AI 声线不同且固定，玩家不播 | **PARTIAL** | `tests/server/voice-profiles.test.ts:8-18` 断言 12 张档案 id 唯一、同人格返回同一对象；`tests/server/voice-tts.test.ts:29-40,131-137` 断言座位 2 用 `voice-careful`、seat persona 接线存在。**但**没有测试从真实开局走一遍校验 8 个 AI 各自的 `voiceProfileId` 互不相同；`TEST-STRATEGY.md:689` 自己写“座位分配接线待实现”。玩家本人合成走 `request.ts:61-63` 拒绝，但没有独立测试证明即使该座位有 persona 也仍拒绝。 |
| 3 人格/语境 instruction 不同 | **FAIL** | `voiceDirection` 只收 `{ personaId, phase, claim? }`（`direction.ts:29-33,40-57`），不接收 PRD/RFC 要求的“最近公开结果”，看不到其他席位的指控或对跳信息；因此“被查杀后的反驳”和“对跳”没有可区分的输入，只有 `DAY_PK_SPEECH` / `DAY_SHERIFF_PK` 这类阶段文案。测试只覆盖普通白天、遗言、夜聊与自己的 claim（`tests/server/voice-profiles.test.ts:21-45`），没有 AC3 列举的对跳/被查杀反驳/归票分支；M2 把查杀判断改坏虽有 2 条红，但补不上未实现的语境。 |
| 4 超时/500/离线回退且不挂 | **FAIL** | 组件在 `voiceAudio` 返回 null 时会调 `speakAnnouncement`（`voice-stage.test.tsx:271-285`），`synthesizeVoice` 的 500 单测也有（`voice-tts.test.ts:120-128`）。但没有任何测试走 500/超时/离线 → 路由 → `voiceAudio` → 浏览器回退的完整链；没有测试验证语音门闸/心跳/下一句队列在失败下不挂。更直接的是超时路由返回 `504`，而 RFC §3.4 写的是 `503`（`src/server/routes/games.ts:414`）。 |
| 5 只合成本玩家可见的发言；404/403；不信客户端文本 | **PARTIAL** | `tests/server/voice-tts.test.ts:60-83` 对 helper 测了别人的狼聊 403、自己的发言 400、非发言 400、缺 seq 404；M4 禁用 `isVisibleTo` → **1 failed / 5 passed**，helper 的可见性锁有效。没有路由级测试（`grep -RIn 'voice/synthesize' tests` 无结果），没有测试带 `text` 字段的伪造 body 被忽略，也没有测会话校验/游戏归属。 |
| 6 事件流/LLM prompt/client build 隔离 | **PASS**（本轮实测） | `tests/security/voice-isolation.test.ts` 扫 `src/shared`、`src/server/ai`、`src/client` 的 voice 标识并通过；本轮直接扫构建产物也未见 `HOWL_TTS`、`8765`、`voiceId`、`voiceProfile`。`src/engine` 零改动。测试只扫源码、不扫 dist，是本条测试覆盖的余量，非当前行为缺陷。 |
| 7 旧语音/队列/门闸回归 | **PASS** | `pnpm test` 含既有 `voice-gate` / `turn-gate` / `voice-stage` / `voice.test`；`pnpm test:e2e` 两条浏览器共 18 passed。文本模式没有新增回归。 |
| 8 fake TTS sidecar 全链 | **FAIL** | `tests/e2e/` 只有 `browsers.spec.ts` 与 `game.spec.ts`，没有任何 voice/tts 用例；`tests/e2e/voice-tts.spec.ts` 不存在，`TEST-STRATEGY.md:695` 仍标 `planned`。`voice-stage.test.tsx:129-183` 只有一条 announcement，触发 `onended` 后只断言当前句消失，**没有断言下一条被播**。因此「发言 → 请求 → WAV → ended → 下一条」的完整链没有自动化证据。 |

### 4. 评审维度

#### 4.1 RFC Adherence — **FAIL**

**B1 · 硬规则 2：RFC-027 的前置 RFC-025 仍未完成（阻塞）**

- `RFCs/RFC-027...:4` 写 `Depends on: RFC-025`；`RFCS.md:66` 的 RFC-025 仍是 **In progress**，`RFCs/RFC-025-voice-playback-sync.md:7` 也写 In progress，`reviews/` 下没有 `REVIEW-RFC-025.md`。
- 这不是无人知晓：`changes/CHANGE-REQUEST-022.md:90` 明确写“**先补 RFC-025 的收尾**……先把它补齐/评审”。RFC-027 的 Implementation Notes 没有记录用户对跳过前置的明确豁免，`RFCS.md §8` 也没有对应登记。
- 按 `AGENTS.md` 硬规则 2，`In progress` 不是 `Implemented` 或 `Reviewed`，不能开工，更不能把 RFC-027 标为 `Reviewed`。先完成并评审 RFC-025，或由用户明确豁免并写入 RFC/冲突表。

**B2 · AC3：人格 + 上下文指令没有覆盖 RFC 点名要区分的语境（阻塞）**

- `voiceDirection` 的入参只有 `personaId` / `phase` / `claim`（`src/server/voice/direction.ts:29-33`）。`claim` 是发言者**自己**的结构化声明（`src/shared/events.ts:104-108` 只有 role/checks/accuses），所以它能区分“我跳预言家/我报查杀”，却不能区分“我被人查杀后反驳”或“我在和另一个预言家对跳”；`request.ts` 也从未把最近公开结果传进来。
- RFC §3.3 的输入明确包含“当轮阶段与**最近公开结果**”，AC3 明确列出普通发言、对跳、被查杀反驳、归票、遗言五种要产生不同 instruction 的语境。现在“对跳”最多借用平票 PK 的阶段文案，“被查杀反驳”没有输入可表达；测试 `tests/server/voice-profiles.test.ts:21-45` 也只测普通白天、遗言、夜聊和自身 claim，没有对跳/被查杀反驳/归票。
- 需要补：把结构化的“最近公开结果/他人指控/对跳”纳入 `voiceDirection` 的输入与分支，并让每条 AC3 列举的语境都有可断言测试。若认为第一版只做 `phase + claim` 即可，必须走 `/manage-changes` 改验收口径并取得用户同意，不能由实现 silently 缩小。

**B3 · AC4 / AC8 / TEST-1：全链测试缺失，且实际接线可被改坏后门禁仍全绿（阻塞）**

- `tests/e2e/voice-tts.spec.ts` 不存在；`TEST-STRATEGY.md:695` 自己仍写 `planned`。`tests/e2e/` 对 voice/tts 零搜索命中；现有 `voice-stage.test.tsx:129-183` 只有一条 announcement，`onended` 后没有“下一条”断言。
- 真实路由没有测试：全仓 `tests/` 中没有 `voice/synthesize` 或 `voiceTts`。实际路由 `src/server/routes/games.ts:383-423` 的 400/403/404、503/504 及 `voiceTts: isVoiceTtsConfigured()`（`:206`）都没有锁。
- 两个变异探针说明这不是“多补一条小断言”：
  - **M3**：把 `ApiClient.voiceAudio` 的 `return await response.blob()` 改成 `return null` 后，`pnpm test` **114 files / 1067 tests + meta 7 files / 35 tests 全部通过**。
  - **M5**：把 GET 的 `voiceTts: isVoiceTtsConfigured()` 改成 `voiceTts: false` 后，unit+client **114 files / 1067 tests 全部通过**。
- 因此 AC1 的传输/开关接线、AC4 的 500/超时/离线回退链、AC8 的 fake TTS 全链都没有回归保护；这也违反 `RULES.md:193` 的 TEST-1。需要按 `TEST-STRATEGY.md` 落地 `voice-tts.spec.ts`（fake sidecar + Chromium 主路径），并补路由级集成断言以锁住上述接线。

**B4 · 设计契约缺口：没有结果缓存、缺 `HOWL_TTS_ENABLED`、超时返回 504（阻塞）**

以下都是 RFC 第 3 节的明确行为，Implementation Notes 没有把它们登记为“未做/偏差”：

- **结果缓存不存在**：RFC §3.1 要求“结果按 `voiceId + instruction + text` 缓存；相同句不重复合成”。`src/server/voice/tts.ts:20-61` 每次都直接 `fetch`；`services/voice/mlx_server.py:41,73-79` 的 `_refs` 只缓存参考音频，`synthesize` 每次都 `model.generate`；`services/voice/server.py` 连参考缓存都没有。`VoiceStage.tsx:176-178` 的 Promise Map 只复用进行中的请求，`delete(current.seq)` 后同一句再次出现仍会重新合成。没有缓存测试。
- **环境变量契约不成立**：RFC §3.1 列了 `HOWL_TTS_ENABLED` 与默认 `HOWL_TTS_URL=http://127.0.0.1:8765`；全仓没有任何代码读取 `HOWL_TTS_ENABLED`，`tts.ts:25-28` 在 URL 未设置时直接 `TTS_UNAVAILABLE`，`.env.example:26-28` 也没有 `ENABLED`。这意味着现状是“设 URL 才启用”，不是 RFC 写的配置面，且未按 DOC-1 记偏差。
- **超时 HTTP 契约不符**：RFC §3.4 规定“离线/超时 → `503`（带明确 code）”，`src/server/routes/games.ts:414` 对 `TTS_TIMEOUT` 返回 `504`，其他错误才 `503`。客户端不看状态码所以回退不被阻断，但 API 合同和断言缺失。

**N1 · 12 个声线档案 vs RFC 的 8 个档案（非阻塞，但需同步）**

RFC §3.1/§3.2 和 AC2 的文案是 8 个内置声线；实现 `src/server/voice/profiles.ts:15-78` 有 12 个，`tests/server/voice-profiles.test.ts:9` 断言等于 `PERSONAS.length`。每局 `assignPersonas` 仍只抽 8 个不同人格，实际 8 席不重声线，因此功能等价且覆盖更多人格；但数量契约与测试期望已和 RFC 不同，Implementation Notes 只写“12 人格 → 12 档案”没有写用户同意。下一次修订/`manage-changes` 需要把 RFC 改成 12，或说明为何保留 8 的旧措辞。

#### 4.2 RULES Compliance — **FAIL**

- **TEST-1**：AC 1/2/4/5/8 的测试只覆盖 helper 或 mock，或仍为 `planned`；B2–B3 的事实、M3/M5 的全绿证明不满足“每条 AC 有自动化测试或在测试计划说明不可自动化”。`TEST-STRATEGY.md:688-695` 的多行 `partially` / `planned` 就是自认。
- **DOC-1**：缺失的结果缓存、`HOWL_TTS_ENABLED`、超时 503 与 12 vs 8 的档案数均未在 `## Implementation Notes` 记为偏离/未完成/用户同意。
- **DOC-2**：`services/voice/requirements.txt` 与 `requirements-mlx.txt` 的 Python/MLX 依赖（含 `mlx-audio-plus 0.1.8`）没有在 `RULES.md §2` 依赖表登记核对日期；`voice:sidecar` / `voice:sidecar:pytorch` / `voice:references` 也没有登记到 §3 固定命令集合（OPS-2）。
- **ARCH-1 / ARCH-9 / SEC-1 / SEC-5 / RUL-21 / RUL-24**：未改 `src/engine/`；新增产物只在 server/client；无密钥进入前端。可见性 helper 的锁有效（M4 会红），构建产物本轮扫描无 TTS 地址/声线字段。此部分 PASS。
- **测试文件名/计划文案**：`TEST-STRATEGY` 仍把 AC2 写“座位分配接线待实现”，但实现已接线；这是计划与实现不同步（非阻塞文档，不能替代上面缺的接线测试）。

#### 4.3 Security — **PASS**

- `voiceSynthesisRequest` 先查事件存在与类型，再以 `isVisibleTo(event, record.playerSeat, state)` 拒绝越权（`src/server/voice/request.ts:48-55`）；M4 禁用后现有 403 用例变红。请求体只取 `seq`，没有读取客户端文本；sidecar 的 `voiceId` 来自 `state.seats` 的人格，不从客户端传入。
- 没有发现新增的身份/死因/夜聊内容泄漏路径：事件流没有 audio/voice 字段；`AI_THOUGHT.claim` 只用于服务端选 instruction，客户端从未收到 instruction。路径穿越检查在 `server.py` / `mlx_server.py` 的 `_reference` 中（拒绝 `/` 与 `..`）。
- 声明：没有做独立渗透测试或审查真实 sidecar 模型服务的安全边界；本轮只审查仓库内代码与构建产物。非阻塞细节：`tts.ts:51-60` 把 `cause.message` 作为错误 message 返回给客户端，建议只回受控 code/固定文案，避免本机细节进用户响应。

#### 4.4 Performance — **NEEDS WORK**

- 结果缓存缺失（B4）：相同文本/声线/instruction 在后续轮次、刷新、多局中都会重新走整句神经合成；在 MLX 每次 3.8–4.0 秒（自述）的基线前，这不是微优化。
- sidecar 用全局 `_inference_lock` 串行推理（`mlx_server.py:43,102`）；客户端会预取 queue 前两条且没有 abort（`VoiceStage.tsx:118-123`），用户点“下一条”/切局后旧请求仍占着串行队列，可能让下一句排队。建议至少加客户端 abort/服务端去重，并把结果缓存放在 sidecar 或 Node 内存层。
- 单次 `currentPhaseForSeq` / `claimNear` 是事件流 O(n) 扫描；一局几十到几百条事件，本身不构成问题，但在播放热路径每次请求都扫。可后续用索引，不是阻塞。

#### 4.5 Maintainability — **NEEDS WORK**

- **B3 的测试盲区**：M3/M5 说明现有测试套件无法防止音频 HTTP 响应或总开关被改回死路；`tests/server/voice-tts.test.ts` 只测 helper，`tests/client/voice-stage.test.tsx` mock 掉 `ApiClient`。这会让后续回归“全绿但功能已断”。
- `claimNear`（`request.ts:31-38`）取 `seq` 之后**第一条同席 AI_THOUGHT**，不检查 phase，也没有 `decisionSeq` 绑定；降级发言没有自己的 `AI_THOUGHT` 时，会把未来轮次/未来动作的 claim 拿来给当前句子选语气。建议绑定本次 `SPEECH` 的 thought（或限制同一 phase 与 decisionSeq）；补一条“无本次 thought 时不借用未来 claim”的测试。
- `VoiceStage.tsx:257-270` 的 `resumeBlockedAudio` 在用户点击后 `audio.play()` 抛出非 `NotAllowedError` 时只 `setAudioBlocked(false)`，`blockedRef` 仍为 true 且不会调用浏览器语音回退，watchdog 的自动推进继续被挡住；属于边缘失败路径，建议在拒绝时调用 `useBrowserSpeech()` 并复位 blockedRef。类似地，`request.ts:31-38` 的 claim 借用问题应在 AC3 修复时一起收口。
- 文档漂移（非阻塞）：`RULES.md:118-119` 还写 RUL 23 条 / 合计 88 条，但 v1.13 已新增 RUL-24（应为 24 / 89）；`TEST-STRATEGY.md:3` 的来源版本仍写 RFCS v2.176（本轮开始前已是 v2.178）。建议下一次 docs 同步更新。
- 另：相对 CR-022 §3.4 的“**可见的『语音引擎不可用，已回退』提示**”，实现只有静默回退到 `speechSynthesis`/空默认。RFC 3.5 未把它写成 AC，因此此处列为非阻塞；若 CR 的承诺仍有效，应补一条轻量可见提示或在 RFC 里说明缩窄并取得同意。

### 5. 变异探针与恢复

每次探针都用 Python `assert s.count(old) == 1` 断言注入目标存在（不是 no-op）；源码备份在 `/tmp/rfc027-review/backup/`，探针后 `cp` 恢复并逐个 `cmp -s` 通过（未用 `git checkout`/`git restore`，没有 commit）。恢复后 `git status --porcelain` 为空，随后重跑全量 `pnpm test` 与 `pnpm test:e2e` 均通过（见 §1）。

| 探针 | 注入（目标已断言存在） | 定向测试 | 结果 |
|---|---|---|---|
| M1（AC1/AC4） | `src/client/components/VoiceStage.tsx` 将 TTS 主分支条件改为 `false && …` | `vitest run --project client tests/client/voice-stage.test.tsx` | **2 failed / 4 passed**（`voiceAudio` 没被调用、Autoplay 用例失败；有效红锁） |
| M2（AC3） | `src/server/voice/direction.ts` 将 `check.result === 'wolf'` 改成 `'not-wolf'` | `vitest run --project unit tests/server/voice-profiles.test.ts tests/server/voice-tts.test.ts` | **2 failed / 7 passed**（两个“查杀”断言失败；有效红锁） |
| M3（AC1/AC4/AC8） | `src/client/api.ts` 将 `return await response.blob()` 改为 `return null` | `pnpm test` | **exit 0；114 files / 1067 tests + meta 7 files / 35 tests 全绿**（接线无锁） |
| M4（AC5） | `src/server/voice/request.ts` 将 `isVisibleTo` 守卫条件改成 `false && …` | `vitest run --project unit tests/server/voice-tts.test.ts` | **1 failed / 5 passed**（403 用例失败；有效红锁） |
| M5（AC1/AC2） | `src/server/routes/games.ts` 将 `voiceTts: isVoiceTtsConfigured()` 改为 `voiceTts: false` | `vitest run --project unit --project client --maxWorkers=2` | **exit 0；114 files / 1067 tests 全绿**（总开关没有回归锁） |

补充静态/行为检查（未改仓库）：`grep -RIn 'voice/synthesize\\|voiceTts' tests` 无命中；`tests/e2e` 没有 voice/tts 文本；`grep -RIn 'HOWL_TTS_ENABLED' src services .env.example` 无实现。`curl http://127.0.0.1:8765/health` 连接失败，说明本轮无法用真实 sidecar 复核 AC1/性能自述。

### 6. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: High**

**Summary（2–3 句）**：构建、类型、lint、格式、114 个 unit/client 文件（1067 tests）+ 7 个 meta 文件（35 tests）与 18 条跨浏览器 e2e 全绿，mock `Audio` 的组件路径、12 张声线档案、可见性 helper 与构建隔离都有有效红锁。但前置 RFC-025 仍是 `In progress`，AC3 的语境输入与测试缺失，AC4/AC8 的 HTTP/fake-sidecar 全链没有任何测试（M3/M5 全绿证明接线可无声坏掉），缓存、`HOWL_TTS_ENABLED` 与超时 503 也未按 RFC 落地。本轮不能 `Reviewed`，状态应为 `Changes requested`。

**Blocking Issues**：

1. **B1 / 硬规则 2** — RFC-027 依赖的 RFC-025 仍是 `In progress` 且无评审；CR-022 还明确要求先补完 RFC-025。`RFCS.md:66`、`RFCs/RFC-025...:7`、`changes/CHANGE-REQUEST-022.md:90`。
2. **B2 / AC3** — `voiceDirection` 只接受 `personaId + phase + claim`，不接最近公开结果/他人指控，无法区分“被查杀反驳”“对跳”；对应测试也缺。`src/server/voice/direction.ts:29-33,40-57`、`tests/server/voice-profiles.test.ts:21-45`。
3. **B3 / AC4、AC8、TEST-1** — 没有 `tests/e2e/voice-tts.spec.ts`，没有路由级测试，`onended` 用例不检查下一条；M3 和 M5 分别让 HTTP 响应永远 null、总开关永远 false，全部测试仍绿。`TEST-STRATEGY.md:688-695`、`tests/e2e/`。
4. **B4 / RFC §3.1、§3.4** — 没有结果缓存；没有 `HOWL_TTS_ENABLED`；未按 RFC 的 503 返回超时（实际 504）。`src/server/voice/tts.ts:20-61`、`services/voice/mlx_server.py:41-119`、`src/server/routes/games.ts:414`、`.env.example:26-28`。

**Improvement Suggestions（非阻塞）**：

- 把 12 个内置声线 vs RFC 的 8 个档案同步到规格/变更记录，或让测试改为只断言“每局抽出的 8 个声线唯一”；现在断言 12 全部唯一但没走开局。
- `claimNear` 绑定本次发言的 thought；不要从未来轮次拿 claim。`resumeBlockedAudio` 非 `NotAllowedError` 失败时应回退并复位 `blockedRef`。
- 结果缓存与取消：对 `voiceAudio` 请求加 AbortSignal，或服务端缓存/去重，避免预取与跳句后旧推理占住 `_inference_lock`。
- 真实 sidecar 的 `/health`、缓存命中、超时 503 路由可各补一条独立服务测试；CR-022 的“可见回退提示”若仍要求，补上 UI 并在 RFC 写明。
- 同步 `RULES.md` 的 RUL 计数与依赖/命令登记，以及 `TEST-STRATEGY.md` 的版本头与 `Exists?` 列。

## Round 2 -- 2026-12-16

- **评审对象**：HEAD `2aa01f3`（Round 1 之后相关提交：`936a601`、`b679e2c`、`b8a3320`、`41ce60e`、`8fdf2b0`、`cd71149`、`2aa01f3`）
- **复核范围**：按 lead 指令只逐条复核 Round 1 的 B1–B4；已闭合项（AC6 隔离、AC7 回归等）不重查
- **评审方式**：全新上下文；只读仓库并实跑与变异探针；未改实现、未 commit
- **最终结论**：**Changes requested**

### 1. 实跑门禁（STEP 0）

环境：macOS；开始与所有探针恢复后 `git status --porcelain` 均为空。

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test         → exit 1
  FAIL |unit| tests/server/store.test.ts > AC-12 · 不自建存储 > 除 meta-store.ts 外，src/server 没有模块级 Map 当存储
  AssertionError: expected [ 'voice/tts.ts' ] to deeply equal []
  Test Files  1 failed | 117 passed (118)
       Tests  1 failed | 1088 passed (1089)

$ pnpm exec vitest run --project meta → exit 1（`pnpm test` 的 && 在 unit 失败后短路，正常门禁跑不到 meta）
  Test Files  2 failed | 5 passed (7)
       Tests  3 failed | 32 passed (35)
  （commands.test.ts 的「pnpm test 退出 0」1 条、coverage.test.ts 调 pnpm test 的 2 条——都由 store.test.ts 连锁失败）

$ pnpm test:e2e → 20 passed (4.3m)（Chromium 18 + Firefox 2）
$ pnpm exec playwright test tests/e2e/voice-tts.spec.ts --project=chromium → 恢复源码后 1 passed (2.8s)
```

Round 1 的基线是 114 files / 1067 tests + meta 7 files / 35 tests 全绿；本轮为 118 files / 1089 tests（+meta 7 / 35），唯一失败来自新缓存。

### 2. Round 1 阻塞逐条复核

| Round 1 项 | 本轮结论 |
|---|---|
| B1 前置 RFC-025 未完成 | **CLOSED** |
| B2 AC3 语境输入与测试 | **PARTIAL（残项阻塞）** |
| B3 AC4/AC8 全链与接线锁 | **PARTIAL（残项阻塞）** |
| B4 缓存 / HOWL_TTS_ENABLED / 503 | **行为落地，但缓存打红门禁（阻塞）** |

**B1 — CLOSED。** `RFCS.md:66` 的 RFC-025 已是 `Reviewed`，`RFCs/RFC-025-voice-playback-sync.md:7` 为 `Reviewed`，`reviews/REVIEW-RFC-025.md` 存在，`RFCS.md` §8.78 记录 Round 13 关闭 B7 → Reviewed / C-241 Closed。RFC-027 声明的前置已满足；本轮不重开 RFC-025 的内容。

**B2 — PARTIAL（残项阻塞）。** 纯函数确有补齐：`src/server/voice/direction.ts:33-36,59-82` 接收 `speakerSeat` + `otherClaims`，给出「被查杀后的反驳」「对跳」分支；`tests/server/voice-profiles.test.ts:47-70` 对「被查杀反驳 / 对跳 / 归票」有可直接断言的用例（前一条用例仍覆盖普通发言 / 遗言 / 夜聊 / 自身 claim）。但：

- **生产接线无锁**：`src/server/voice/request.ts:40-58,97` 新增的 `otherClaimsNear` 只在 `voiceSynthesisRequest` 调用。**M-R2-6** 把 `request.ts:97` 的 `otherClaims: otherClaimsNear(record, seq, speakerSeat)` 改成 `otherClaims: []` 后，全量 unit+client **117 files 通过 / 1088 tests 通过**（唯一失败仍是无关的 `store.test.ts`）。Round 1 的「测试只锁纯函数、生产路径可无声退回 phase+claim」原样存在，只是把用例直接喂给 `voiceDirection`。
- **输入口径偏离 RFC §3.3**：`otherClaimsNear` 扫的是此前**全部**其他席位的 `AI_THOUGHT`，而该事件 `visibleTo: self:<seat>`（`src/server/orchestrator.ts:1017`、`src/server/llm/thought.ts:37`），并且跨全历史，不是「当轮阶段与最近公开结果」；`direction.ts:42` 的「不读未公开信息」注释已不成立，还可能把私下查杀/未公开 claim 变成语气差异。需改为公开、当轮/近期窗口的输入，或写明来源与范围，并补 `voiceSynthesisRequest` 层的接线与语境测试。

**B3 — PARTIAL（残项阻塞）。**

- 新增 `tests/e2e/voice-tts.spec.ts`（通过）、`tests/server/voice-synth-route.test.ts`（GET `voiceTts:true`、WAV、缓存、超时/离线 503、缺 seq 400 / 未知 seq 404）、`tests/client/api.test.ts` 的真实 Blob 断言。
- Round 1 的 M3/M5 现在有牙：**M-R2-4**（`return await response.blob()` → `null`）→ `client/api.test.ts` **1 failed / 4 passed**；**M-R2-5**（GET `voiceTts` → `false`）→ route **1 failed / 1 passed**。这两项闭合。
- **AC8 仍未闭合**：e2e 只等 `seqs.length > 0`、点一次解锁后等 `seqs.length > 1`（`tests/e2e/voice-tts.spec.ts:50-57`），而 `VoiceStage` 的预取本来就在当前句播放前对 queue 前两条发请求（`src/client/components/VoiceStage.tsx:131-136`）。**M-R2-7** 把 `VoiceStage.tsx:210` 的 `audio.onended = finish` 改成 `audio.onended = null` → `tests/e2e/voice-tts.spec.ts` 仍 **1 passed（3.1s）**。测试名里的「播放 → 下一条」没有证据：`seqs.length > 1` 来自预取而非 ended。需断言第二句确实上屏/进入播放（或 `voiceStatus played` / `ended` 后当前句变化）并让该探针打红。
- 路由级测试仍未覆盖 Round 1 点名的 403（别人的狼聊）、跨会话 404、伪造 `text` 字段被忽略；helper 的 403 锁仍在，故列为非阻塞残余。

**B4 — 行为已落地，但新缓存打红门禁（阻塞）。**

- 缓存：`src/server/voice/tts.ts:16-22,40-44,61-67`，key 为 base + voiceId + instruction + text；**M-R2-1** 禁用读命中（`tts.ts:42`）→ `voice-tts.test.ts` 与 `voice-synth-route.test.ts` **2 failed / 8 passed**，锁有效。
- `HOWL_TTS_ENABLED`：`tts.ts:24-29`（`0/false/off` 关；`1/true/on` 开并用默认 URL；未设回退 URL 是否存在），`.env.example:27` 已补；**M-R2-2** 让 `=1` 分支返回 false → `voice-tts.test.ts` **1 failed / 7 passed**，锁有效。
- 超时 503：`src/server/routes/games.ts:412` 统一 503；**M-R2-3** 改回 504 → route **1 failed / 1 passed**，锁有效。
- **新阻塞**：`tts.ts:18` 的模块级 `audioCache = new Map(...)` 被 RFC-008 AC-12「除 `meta-store.ts` 外，`src/server` 没有模块级 Map 当存储」的静态门禁抓住：`tests/server/store.test.ts:61-78` 失败（expected `[]`，received `['voice/tts.ts']`）。这既是 RFC-008 的回归，也让 `pnpm test` 从 Round 1 的 exit 0 变成 exit 1。需要把缓存移入按 app/实例创建并释放的依赖（不走模块级 Map），或按既有 allowlist 方式给出理由并同步文档——不能以修测试为名悄悄放宽 AC-12。

### 3. 评审维度

- **RFC Adherence — FAIL**：B2 的公开/近期语境与生产接线、B3 的 AC8 e2e 证据不足；B1 已闭合；B4 行为落地但破了既有 AC。
- **RULES Compliance — FAIL**：`pnpm test` 红（TEST-1 / RFC-008 AC-12）；`TEST-STRATEGY.md:692` 的 AC3 计划仍未写新增语境测试（文档漂移，非阻塞）；RFC-027 的 Implementation Notes 没有 Round 2 修改记录（非阻塞）。
- **Security — PASS（本轮无新增越权/泄漏）**：未发现新的 client 泄漏；但把 `self:<seat>` 的 `AI_THOUGHT.claim` 用于语气指令超出 RFC §3.3 输入口径（见 B2），`instruction` 不进响应，因此本轮不判泄漏。
- **Performance — PASS**：结果缓存命中与 64 条上限落地；非阻塞：并发同句仍会重复打 sidecar、FIFO 非 LRU、无 TTL。
- **Maintainability — NEEDS WORK**：B2/B3 两个新接线/全链断言可被无声销毁；RFC Implementation Notes 未记本轮修改。

### 4. 本轮变异探针与恢复

每次探针用 Python `assert s.count(old) == 1` 断言目标存在，源码先备份到 `/tmp/rfc027-review-r2/backup/`，跑完 `cp` 恢复并 `cmp -s` 通过；`git status --porcelain` 为空、无 commit。

| 探针 | 注入 | 定向测试 | 结果 |
|---|---|---|---|
| M-R2-1（B4 缓存） | `tts.ts:42` 的缓存命中分支加 `false &&` | `vitest run --project unit` 的 voice-tts + voice-synth-route | **2 failed / 8 passed**（有效） |
| M-R2-2（B4 ENABLED） | `tts.ts:27` 的 `=1` 分支 `return true` → `return false` | `voice-tts.test.ts` | **1 failed / 7 passed**（有效） |
| M-R2-3（B4 503） | `games.ts:412` `reply.code(503)` → `504` | `voice-synth-route.test.ts` | **1 failed / 1 passed**（有效） |
| M-R2-4（ApiClient 锁） | `api.ts:105` `return await response.blob()` → `return null` | `client/api.test.ts` | **1 failed / 4 passed**（有效） |
| M-R2-5（voiceTts 锁） | `games.ts:208` `voiceTts: isVoiceTtsConfigured()` → `false` | `voice-synth-route.test.ts` | **1 failed / 1 passed**（有效） |
| M-R2-6（B2 接线） | `request.ts:97` `otherClaims: otherClaimsNear(...)` → `[]` | 全量 `--project unit --project client` | **1 failed / 1088 passed**：唯一失败仍是 `store.test.ts`，RFC-027 相关测试全绿（**无锁**） |
| M-R2-7（B3 e2e） | `VoiceStage.tsx:210` `audio.onended = finish` → `null` | `playwright test tests/e2e/voice-tts.spec.ts --project=chromium` | **1 passed**（**无锁**） |

补充：`vitest run --project unit tests/server/store.test.ts` → **1 failed / 5 passed**；`--project meta` → **3 failed / 32 passed**；`pnpm test:e2e` 全量 20 passed（探针前）。所有探针已恢复：`cmp -s` 通过、`git status --porcelain` 为空、`pnpm build` 成功；重跑 `pnpm test` 仍是同一条 store.test.ts 失败（118 files：1 failed / 117 passed；1089 tests：1 failed / 1088 passed）。

### 5. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: High**

**Summary**：Round 1 的 B1 已闭合；B2 的纯函数语境与测试、B3 的路由/API 锁、B4 的缓存/ENABLED/503 行为都有真实进展，M-R2-1 到 M-R2-5 均能打红。但新缓存用一个模块级 Map，直接触发 RFC-008 AC-12 的既有测试，令 `pnpm test` 从全绿变红；同时新语境的 `otherClaims` 生产接线和 fake TTS e2e 的「ended → 下一条」都没有回归锁（M-R2-6 / M-R2-7 全绿）。本轮不能 `Reviewed`，Status 应为 `Changes requested`。

**Blocking Issues**：

1. **B4-R2 / 门禁红**：`src/server/voice/tts.ts:18` 模块级 `audioCache = new Map` → `tests/server/store.test.ts:61-78` 失败（`expected ['voice/tts.ts'] to deeply equal []`），`pnpm test` exit 1，meta 连锁 3 failed。把缓存改为按实例/依赖注入的存储，或走有记录的 allowlist 裁决，并重新跑全部门禁。
2. **B3-R2 / AC8**：`tests/e2e/voice-tts.spec.ts:50-57` 只等 `seqs.length > 1`，而预取 `VoiceStage.tsx:131-136` 已能在不播完时发出第二条请求；M-R2-7（`audio.onended = null`）仍 1 passed。需断言 ended 后当前句切到下一句 / `voiceStatus played`，并打红该探针。
3. **B2-R2 / AC3**：`request.ts:97` 的 `otherClaims` 接线无锁（M-R2-6 全量相关测试绿），且 `otherClaimsNear` 读取所有其他席位的 `self:<seat>` `AI_THOUGHT` 全历史，不是 RFC §3.3 的「最近公开结果」。需锁生产接线并改用公开、当轮/近期的语境输入（或记录偏差）。

**Improvement Suggestions（非阻塞）**：

- 路由级再补 403（别人的狼聊）、跨会话 404、伪造 `text` 字段被忽略三条；可把 helper 的 403 断言抬到 route。
- 缓存：并发同句合并（single-flight）；FIFO → LRU 或加 TTL；明确 64 条上限的依据。
- 文档：`TEST-STRATEGY.md:692` 的 AC3 行未提新测试；RFC-027 Implementation Notes 未记 Round 2 的修改（语境输入、缓存、ENABLED、503、测试）；Round 1 非阻塞 C-242（12 vs 8）仍未处理。
- `direction.ts:42` 的注释「不读未公开信息」与当前 `otherClaimsNear` 行为不符，需随 B2 一起修。

## Round 3 -- 2026-12-16

- **评审对象**：HEAD `adafc39`（Round 2 之后相关提交：`08e7dbb`、`7a1b0da`、`9428aff`、`adafc39`）
- **复核范围**：按 lead 指令逐条复核 Round 2 的三个阻塞（AC-12 缓存门禁、AC8 e2e ended→下一条、otherClaims 生产接线与来源），并检查本轮修复是否引入回归；已闭合项不重开
- **评审方式**：全新上下文；只读仓库并实跑与变异探针；未改实现、未 commit
- **最终结论**：**Changes requested**

### 1. 实跑门禁（STEP 0）

环境：macOS；开始与所有探针恢复后 `git status --porcelain` 均为空。

```text
$ pnpm typecheck    → exit 0
$ pnpm lint         → exit 0
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test
 Test Files  118 passed (118)
      Tests  1090 passed (1090)

 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e → 20 passed (4.5m)（Chromium 18 + Firefox 2，exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
（exit 0）
```

Round 2 时为 118 files / 1089 tests（1 failed）+ meta 35（3 failed）+ e2e 20 passed；本轮 unit/client 增至 1090 tests（新增 1 条 otherClaims 接线测试），全部门禁恢复全绿，e2e 仍 20 passed。

### 2. Round 2 阻塞逐条复核

| Round 2 阻塞 | 本轮结论 |
|---|---|
| 1. B4-R2 / AC-12 缓存门禁 | **未闭合（阻塞）**——门禁恢复绿，但只是把 `Map` 换成同义的模块级 `Record` 以绕过 `/new Map</` 静态扫描，实质未修 |
| 2. B3-R2 / AC8 e2e ended→下一条 | **CLOSED**——新断言经 P-R3-1 打红 |
| 3. B2-R2 / otherClaims 生产接线与来源 | **部分闭合（残项阻塞）**——生产接线锁已有牙（P-R3-2 打红）；来源仍是别席 `self:` 的全历史 `AI_THOUGHT`，未改 |

**B4-R2 —— 门禁绿了，但 AC-12 的实质未闭合（阻塞）。**
`src/server/voice/tts.ts:18-19` 现在是 `const audioCache: Record<...> = Object.create(null)`；相对 Round 2 的 `new Map(...)`，语义、生命周期、64 条上限（`:64-68`）都没变，仍是进程级、无 game/session 作用域、无释放挂钩的可变存储。它从红变绿的唯一原因是 `tests/server/store.test.ts:74` 的扫描只匹配 `/new Map</`；该测试 `:61-78` 的既有 allowlist（bus / channels / truth / usage）没有 `voice/tts.ts`，本轮也没有新增 allowlist 项或同步任何 RFC/文档说明。Round 2 明确要求「移入按 app/实例创建并释放的依赖，或走有记录的 allowlist 裁决——不能以修测试为名悄悄放宽 AC-12」，两条路都没走。这属于换数据结构规避静态门禁，仍是阻塞：请按 Round 2 的两条路之一落地（app/registry 实例作用域、可注入、可释放的缓存；或在 `store.test.ts` 的 allowlist 里写明理由并同步 RFC-008/RFC-027 文档，说明它是非权威、可丢、有界的结果缓存），然后重跑全部门禁。

**B3-R2 —— CLOSED。**
`tests/e2e/voice-tts.spec.ts:36-42` 在第一个合成请求后抓 `stage.innerText()` 为 `before`，解锁点击后断言它变化；预取只发请求不改台词，不再被 `seqs.length > 1` 冒充。探针 **P-R3-1**：`src/client/components/VoiceStage.tsx:210` 的 `audio.onended = finish;` 改成 `audio.onended = null;` → `pnpm exec playwright test tests/e2e/voice-tts.spec.ts --project=chromium` **1 failed**（Timeout 15000ms，`innerText` 停在「7 号·今晚刀他·播放中 · 还有 1 条 · 点击 / Enter 继续」）。恢复后定向 e2e 重跑 1 passed（本轮基线全量 e2e 20 passed）。ended → 下一条现在有回归锁。

**B2-R2 —— 接线锁 CLOSED；来源仍 OPEN（阻塞）。**
- 接线：新增 `tests/server/voice-tts.test.ts:60-76`，用座位 3 的 `seer` 查杀声明给座位 2 的 SPEECH 定向，断言 instruction 含「被查杀后的反驳」。探针 **P-R3-2**：`src/server/voice/request.ts:97` 的 `otherClaims: otherClaimsNear(...)` 改成 `otherClaims: []` → `vitest run --project unit tests/server/voice-tts.test.ts tests/server/voice-profiles.test.ts` **1 failed / 12 passed**，锁有效。
- 来源未改：`src/server/voice/request.ts:40-59` 的 `otherClaimsNear` 仍扫描 `seq` 之前**全部**席位的 `AI_THOUGHT`，没有 `isVisibleTo(...)`、没有 phase/当轮、没有近期窗口；这些事件的 `visibleTo` 是 `self:<seat>`（`src/server/llm/thought.ts:37`、`src/server/orchestrator.ts:1017`）。新测试本身就构造 `visibleTo: 'self:3'` 的隐藏事件、以 `playerSeat: 1` 断言其改变语气——等于把 Round 2 指出的「用玩家不可见的信息生成 TTS 语气」固化成了测试期望。RFC §3.3 的输入是「该席 `AI_THOUGHT.claim`、当轮阶段与**最近公开结果**」，不是别席的私有内心声明。本轮相关源码改动只有 `direction.ts:42` 的注释（删掉「不读未公开信息」），行为与范围都没改。
- 仍需：从公开/玩家可见事件（`isVisibleTo(event, record.playerSeat, state)`）取「当轮/近期」语境，或改读公开的指控/对跳来源；并补「私有/跨 phase 的 claim 不改变 instruction」的断言。若坚持用别席私有 AI_THOUGHT，须按 `/manage-changes` 改 RFC §3.3 的输入口径，说明为何不构成泄漏。

### 3. 本轮变异探针与恢复

每次探针用 Python `assert s.count(old) == 1` 断言注入成功；源码先备份到 `/tmp/rfc027-review-r3/backup/`，跑完 `cp` 恢复并逐一 `sha256sum` 一致；恢复后 `git status --porcelain` 为空，无 commit，定向 4 files / 21 tests 通过。

| 探针 | 注入 | 定向测试 | 结果 |
|---|---|---|---|
| P-R3-1（AC8） | `VoiceStage.tsx:210` `audio.onended = finish;` → `audio.onended = null;` | `playwright test tests/e2e/voice-tts.spec.ts --project=chromium` | **1 failed**（15s timeout，停在「播放中」；有效红锁） |
| P-R3-2（B2 接线） | `request.ts:97` `otherClaims: otherClaimsNear(record, seq, speakerSeat)` → `otherClaims: []` | vitest unit voice-tts + voice-profiles | **1 failed / 12 passed**（有效红锁） |
| P-R3-3（缓存命中锁） | `tts.ts:43` `if (cached !== undefined)` → `if (false && cached !== undefined)` | vitest unit voice-tts + voice-synth-route | **2 failed / 9 passed**（有效红锁） |

### 4. 回归检查

- 全量门禁全绿：typecheck / lint / format:check / build exit 0；unit+client 118 files / 1090 tests；meta 7 files / 35 tests；e2e 20 passed；selfplay 1 局 exit 0。
- `git diff --stat 2aa01f3..HEAD` 只触达 `RFCS.md`、RFC-027、REVIEW-RFC-027、`src/server/voice/tts.ts`、`src/server/voice/direction.ts`（仅注释）、`tests/e2e/voice-tts.spec.ts`、`tests/server/voice-tts.test.ts`。`tests/server/store.test.ts` 未改（没有被放宽）；上一轮已闭合的 api / voiceTts / 503 / ENABLED 锁仍在全量套件中通过；B1（RFC-025 仍 Reviewed）未回退。
- 非阻塞文档漂移仍在：`TEST-STRATEGY.md:692` 的 AC3 行未提新增的被查杀/对跳测试；RFC-027 Implementation Notes 没有 Round 3 修改记录；C-242（12 vs 8 档案）仍 Open。

### 5. 评审维度

- **RFC Adherence — FAIL**：B2-R2 来源仍违反 RFC §3.3「最近公开结果」的口径，且读的是玩家不可见的 `self:` 事件。
- **RULES Compliance — FAIL**：AC-12「不自建存储」的实质未落，修复仅规避静态扫描；AC8 与接线锁已闭合。
- **Security — NEEDS WORK**：TTS instruction 仍由其他席位的私有 `AI_THOUGHT` 派生（instruction 不回传客户端，不是直接内容泄漏，但属于用不可见信息影响玩家可感知的语气）。
- **Performance — PASS**：缓存行为与 Round 2 相同（64 条、FIFO、无 TTL）；无新增问题。
- **Maintainability — NEEDS WORK**：静态门禁被换皮绕过；文档漂移未清。

### 6. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: High**

**Summary**：门禁恢复全绿（118 files / 1090 tests + meta 7 / 35；e2e 20 passed），AC8 的 e2e ended→下一条已由 P-R3-1 打红锁住、otherClaims 生产接线已由 P-R3-2 打红锁住，缓存命中锁在 Record 改写后仍有效。但 B4-R2 只是将模块级 `Map` 换成同义的模块级 `Record` 以绕开 `/new Map</` 扫描，未按 Round 2 的实例化依赖或 documented allowlist 修复；`otherClaimsNear` 仍读取别席 `self:` 的全历史 `AI_THOUGHT`，不是「最近公开结果」，新测试还把该行为固化。两项残项阻塞，Status 应为 `Changes requested`。

**Blocking Issues**：

1. **B4-R2 未闭合 / AC-12** — `src/server/voice/tts.ts:18-19` 的模块级 `Record` 缓存与 Round 2 的模块级 `Map` 同义，仅因 `tests/server/store.test.ts:74` 只扫 `/new Map</` 而过；无实例作用域/释放，也无 allowlist 或文档裁决。
2. **B2-R2 残项 / RFC §3.3** — `src/server/voice/request.ts:40-59` 的 `otherClaimsNear` 仍扫全历史、别席 `visibleTo: self:<seat>` 的 `AI_THOUGHT`（`thought.ts:37`、`orchestrator.ts:1017`）；`tests/server/voice-tts.test.ts:60-76` 用 `visibleTo:'self:3'` 固化该行为，而非 RFC 的「最近公开结果」。

**Improvement Suggestions（非阻塞）**：

- 路由级再补 403（别人的狼聊）、跨会话 404、伪造 `text` 字段被忽略三条。
- 缓存：并发同句 single-flight；FIFO → LRU 或 TTL；补 64 条上限依据。
- 文档：`TEST-STRATEGY.md:692` AC3 行、RFC-027 Implementation Notes Round 3 记录、C-242（12 vs 8）。

## Round 4 -- 2026-12-16

- **评审对象**：HEAD `9c27523`；Round 3 之后的两笔实现修复 `0a7c5ef`（AC-12 app 作用域缓存）、`00a60f2`（otherClaims 当前阶段近期），以及重提评审的 `9c27523`
- **复核范围**：按 lead 指令只逐条复核 Round 3 仅剩的两个阻塞；已闭合项（AC8 e2e ended→下一条、otherClaims 生产接线、缓存命中锁等）不重开，只确认全量回归
- **评审方式**：全新上下文；只读仓库 + 全量门禁 + 变异探针；未改实现、未 commit
- **最终结论**：**Changes requested**

### 1. 实跑门禁（STEP 0）

环境：macOS。开始、全部探针恢复后 `git status --porcelain` 均为空。

```text
$ pnpm typecheck    → exit 0（无诊断）
$ pnpm lint         → exit 0（无诊断）
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test
 Test Files  118 passed (118)
      Tests  1091 passed (1091)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e → 20 passed (4.5m)（Chromium 18 + Firefox 2，exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒
（exit 0）
```

Round 3 为 118 files / 1090 tests；本轮新增 `voice-tts.test.ts` 的旧 phase 断言（+1 test），meta 35 与 e2e 20 不变。

### 2. Round 3 的两个阻塞逐条复核

| Round 3 阻塞 | 本轮结论 |
|---|---|
| AC-12 缓存改为 app 作用域注入 | **CLOSED** |
| otherClaims 改为当前阶段近期 | **部分闭合（残项仍阻塞）**——当前 phase 与近期窗口已加；仍读别席不可见的 `AI_THOUGHT`，「最近公开结果」口径未满足，且「近期」窗口无测试锁 |

**B4-R3 / AC-12 —— CLOSED。**

`src/server/voice/tts.ts:25-35` 新导出 `createVoiceTtsCache()` 工厂：`entries` 在每个工厂返回对象的闭包里，不再是模块级变量；`VoiceTtsCache` 接口 `:19-22` 暴露 `get/set`。`synthesizeVoice` 的 options 新增 `cache?: VoiceTtsCache`（`:44-51`），只在传入时 `get`（`:59`）/`set`（`:81`），缓存键仍是 `base+voiceId+instruction+text`（`:58`），未传 cache 的调用直接不缓存。`src/server/routes/games.ts:95` 在 `registerGameRoutes` 内 `createVoiceTtsCache()`，每条 Fastify 实例（`src/server/app.ts:34-50` 调一次 `registerGameRoutes`）各一份，经 `games.ts:410` 以 `{ cache: ttsCache }` 注入 `synthesizeVoice`。`clearVoiceTtsCache` 与模块级 `audioCache` 已删（grep 无残留）；`tests/server/store.test.ts` 的 AC-12 静态门禁通过（6 tests）。这符合 Round 2 给的第一条路径「按 app/实例创建并释放依赖」，不再需要 allowlist。

探针 **P-R4-1**：`tts.ts:60` `if (cached !== undefined)` → `if (false && cached !== undefined)` → `voice-tts` + `voice-synth-route` **2 failed / 10 passed**（unit 缓存命中 `called===1`、route `fetchMock` 调用次数 1 各一条打红）→ 缓存命中锁仍有效。恢复后 `sha256sum` 一致。

非阻塞缺口：现有测试没有任何一条能区分「app 实例缓存」与「模块级共享缓存」——**P-R4-4**：把 `ttsCache` 提为 `games.ts` 模块级 `sharedTtsCache` 后，`voice-tts + voice-synth-route + store` 仍 **18 passed**，`store.test.ts:74` 只匹配 `/new Map</`。实现本身正确，建议补「两个 buildApp 不共享缓存」的行为锁。

**B2-R3 / otherClaims —— 部分闭合，仍阻塞。**

- 本轮已改对的部分：`request.ts:40-62` 新增 `phase` 参数，`:54` 只收 `payload.phase === phase` 的 `AI_THOUGHT`，`:61` `claims.slice(-8)`。live 写入端 `src/server/orchestrator.ts:1016-1027` 确实写入 `phase: state.phase`（`:1022`），生产路径能按当前 phase 过滤。新测试 `tests/server/voice-tts.test.ts:80-97` 覆盖「旧阶段 claim 不进入 otherClaims」。探针 **P-R4-2**：删掉 `request.ts:54` 的 `payload.phase !== phase` 条件 → `voice-tts` **1 failed / 9 passed**（旧 phase 断言打红）→ phase 门有锁。
- 「近期」窗口无测试锁：探针 **P-R4-3**：`request.ts:61` 的 `return claims.slice(-8)` → `return claims` → `voice-tts` **10 passed**。建议补一条同 phase ≥9 条 claim 只保留最近 8 条的断言。
- **仍阻塞**：`:47-58` 的循环没有调用 `isVisibleTo`，按 `event.type === 'AI_THOUGHT'` 和 `payload.seat !== speakerSeat` 就收别席声明。这些事件由 `orchestrator.ts:1017` 写成 `visibleTo: self:<seat>`——`playerSeat: 1` 的玩家看不到 3 号的 `AI_THOUGHT`。`tests/server/voice-tts.test.ts:61-78` 仍用 `visibleTo:'self:3'` 的隐藏声明生成 2 号（playerSeat 1）的「被查杀后的反驳」语气，把 Round 3 指出的行为继续固化成测试期望。RFC §3.3（`RFCs/RFC-027-ai-voice-persona-delivery.md:46-47`）的输入是「该席 `AI_THOUGHT.claim`、当轮阶段与**最近公开结果**」，不是别席私有想法；`RULES.md:246` RUL-21 明确「声音是另一条输出通道，不能成为信息泄漏面」。本轮没有 `/manage-changes`（changes/ 下无 RFC-027 新单），RFC §3.3 也未改。
- 结论：Round 3 要求的「从公开/玩家可见事件取当轮/近期语境」或「按 `/manage-changes` 改口径」二选一都未做；只修了 phase/近期，未修可见性来源。

### 3. 本轮变异探针与恢复

备份 `/tmp/rfc027-review-r4/backup/{tts.ts,request.ts,games.ts}`；每次用 `assert count==1` 注入，跑完 `cp` 恢复并 `sha256sum -c` 全部 OK；最终 `git status --porcelain` 为空，无 commit。

| 探针 | 注入 | 定向测试 | 结果 |
|---|---|---|---|
| P-R4-1（缓存命中） | `tts.ts:60` `if (cached !== undefined)` → `if (false && cached !== undefined)` | vitest unit `voice-tts` + `voice-synth-route` | **2 failed / 10 passed**（有效） |
| P-R4-2（phase 过滤） | `request.ts:54` 删去 `payload.phase !== phase` | vitest unit `voice-tts` | **1 failed / 9 passed**（有效） |
| P-R4-3（近期窗口） | `request.ts:61` `claims.slice(-8)` → `claims` | vitest unit `voice-tts` | **10 passed**（无锁） |
| P-R4-4（app 作用域） | `games.ts` 提为模块级 `sharedTtsCache` | `voice-tts` + `voice-synth-route` + `store` | **18 passed**（无锁） |

（P-R4-4 第一次注错因 `sharedTtsCache` 未定义得 ReferenceError，已丢弃并重做为在 `games.ts` 模块作用域定义；不计入结论。）

### 4. 回归检查

- 全量门禁全绿：typecheck / lint / format:check / build exit 0；unit+client 118 files / 1091 tests；meta 7 files / 35 tests；e2e 20 passed；selfplay 1 局 exit 0。
- Round 4 的两次实现提交（`0a7c5ef`、`00a60f2`）只改 `src/server/voice/tts.ts`、`src/server/routes/games.ts`、`src/server/voice/request.ts`、`tests/server/voice-tts.test.ts`、`tests/server/voice-synth-route.test.ts`；`9c27523` 只把 RFC-027 / `RFCS.md` 的 Status 改回 Implemented。没有碰 engine/shared 契约。已闭合的 AC8 e2e ended→下一条在 20 passed 中；路由 400/404/503、voiceTts、ENABLED 等仍通过。
- 旧事件兼容提示（非阻塞）：`AI_THOUGHT.phase` 是可选字段（`src/shared/events.ts:291`），`toThought`（`src/server/llm/thought.ts:24-39`）不写 phase；live 编排写入 phase，但若今后从 `toThought` 产事件或读取无 phase 的旧记录，otherClaims 会全部为空。应把 phase 作为统一字段或在缺省时有明确 fallback。
- 文档漂移（非阻塞）：RFC-027 Implementation Notes 未记 Round 4 两笔修复；TEST-STRATEGY 未提本轮。C-242（12 vs 8）仍 Open，未重开。

### 5. 评审维度

- **RFC Adherence — FAIL**：AC-12 已按 app 作用域注入闭合；但 otherClaims 仍从别席 `self:` 私有 `AI_THOUGHT` 取语境，不是 §3.3 的「最近公开结果」，且「近期」窗口无测试锁。
- **RULES Compliance — FAIL**：AC-12 的实质已修（静态门禁通过）；仍违反 RUL-21（语音是输出通道，不能用玩家看不到的私有声明影响其可感知的声音语气）。
- **Security — NEEDS WORK**：不是文本内容泄漏（instruction 不回客户端），但玩家可听出的语气由别席 `self:` 私有 `AI_THOUGHT` 决定。
- **Performance — PASS**：缓存与 Round 3 同（64 条 FIFO，app 作用域），无新问题；single-flight/TTL 仍为可选改进。
- **Maintainability — NEEDS WORK**：phase 过滤有锁；「近期」窗口和 app 作用域无行为锁；旧 AI_THOUGHT 无 phase 的兼容口径未说明；Implementation Notes / TEST-STRATEGY 未同步。

### 6. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: High**

**Summary**：全量门禁全绿（118 files / 1091 tests + meta 7 / 35；e2e 20 passed；selfplay 1 局）。Round 3 的 AC-12 已真正闭合：`createVoiceTtsCache()` 在 `registerGameRoutes` 内按 app 实例创建并经参数注入 `synthesizeVoice`，模块级缓存已删，缓存命中锁仍经 P-R4-1 打红。otherClaims 已按当前 phase 过滤（P-R4-2 打红）并 `slice(-8)`，但循环仍未按 `isVisibleTo` 过滤，继续用别席 `visibleTo:'self:3'` 的私有 `AI_THOUGHT` 生成玩家可听出的反驳语气，且测试仍固化该行为，「近期」窗口也无测试锁 → 仍为阻塞，Status 应为 `Changes requested`。

**Blocking Issues**：

1. **B2-R3 残项 / RFC §3.3 + RUL-21** — `src/server/voice/request.ts:47-58` 的 `otherClaimsNear` 仍不过 `isVisibleTo`，只按 phase + seat 收别席私有 `AI_THOUGHT`（`orchestrator.ts:1017` `visibleTo: self:<seat>`）；`tests/server/voice-tts.test.ts:61-78` 仍以 `visibleTo:'self:3'` 生成 playerSeat 1 的「被查杀后的反驳」语气。请改为从公开/玩家可见事件取近期语境，或按 `/manage-changes` 改 RFC §3.3 的输入口径并说明不构成泄漏。

**Improvement Suggestions（非阻塞）**：

- 为「近期」窗口与 app 作用域缓存各补一条会打红的测试（P-R4-3 / P-R4-4 现在均无锁）。
- 说明 `AI_THOUGHT.phase` 缺失（旧事件 / `toThought`）时的口径，或统一由 `toThought` 补 phase。
- 同步 RFC-027 Implementation Notes 的 Round 4 记录与 TEST-STRATEGY。

## Round 5 -- 2026-12-16

- **评审对象**：HEAD `6e051ce`；Round 4（`9c27523`）之后为 `447058c`（按用户裁决移除「被查杀反驳/对跳」）与 `6e051ce`（重提评审）
- **复核范围**：按 lead 指令只复核用户裁决与 RFC/代码/测试的一致性、Round 4 的唯一阻塞 `otherClaims` 来源是否消除，以及 AC-12 缓存是否保持闭合；已闭合项不重开，只确认全量回归
- **评审方式**：全新上下文；只读仓库 + 全量门禁 + 变异探针；未改实现、未 commit
- **最终结论**：**Changes requested**（行为已按用户裁决收窄；用户裁决尚未同步 PRD / CR-022，按 PRD > RFC 判为阻塞）

### 1. 实跑门禁（STEP 0）

环境：macOS。开始、探针恢复后 `git status --porcelain` 均为空。

```text
$ pnpm typecheck    → exit 0（无诊断）
$ pnpm lint         → exit 0（无诊断）
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test
 Test Files  118 passed (118)
      Tests  1089 passed (1089)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e → 首跑 19 passed / 1 failed（tests/e2e/voice-tts.spec.ts:20 `apiResponse.json: Response has been disposed`）；单跑该用例 1 passed (9.7s)，随后全量重跑 20 passed (4.5m)（Chromium 18 + Firefox 2，exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒（exit 0）
```

`pnpm test` 由 Round 4 的 118 files / 1091 tests 变为 118 files / 1089 tests：删去 `voice-tts.test.ts` 两条 `otherClaims` 用例与 `voice-profiles.test.ts` 一条「被查杀反驳/对跳」用例，补回一条「警长归票阶段有独立语境指令」——净 -2，与 diff 相符。e2e 首跑失败在未改动的 `tests/e2e/voice-tts.spec.ts:20`（`route.fetch()` 后 Response 被 dispose）；单跑与全量重跑均绿，记为既有偶发，不构成阻塞。

### 2. 用户裁决 / Round 4 唯一阻塞复核 — CLOSED

- **用户裁决已写入 RFC**：`RFCs/RFC-027-ai-voice-persona-delivery.md:46-54` 的 §3.3 输入改为「发言事件、该发言者自己的 `AI_THOUGHT.claim` 与当轮阶段」，删掉「最近公开结果」与被查杀反驳/对跳两条；AC3 `:85` 收窄为「普通发言、归票、遗言」；Implementation Notes `:151,156` 写明 2026-12-16 用户选择取消两类语气、不再读取其他席位的 `AI_THOUGHT`。
- **代码已按裁决删除**：`src/server/voice/direction.ts:29-33` 的 `VoiceDirectionInput` 只剩 `personaId/phase/claim`，无 `speakerSeat`/`otherClaims`；`:40-58` 只剩人格、phase、本人 claim 的指令分支，没有「被查杀后的反驳」「对跳」分支。`src/server/voice/request.ts:40-76` 的 `otherClaimsNear` 已删，构造 `voiceDirection` 只传 personaId、phase、`claimNear`（同一发言者 AI_THOUGHT 的 claim）。`grep -rn 'otherClaims' src tests` 为 0；`speakerSeat` 只剩 request 内部局部变量。原实现「用别席 `self:` 私有 `AI_THOUGHT` 生成 playerSeat 可听出的语气」的路径已随功能一起移除，RUL-21 不再被违反。
- **测试与新裁决一致**：删掉 `tests/server/voice-tts.test.ts` 的「otherClaims 产生被查杀反驳」与「旧阶段 claim 不进 otherClaims」两条、`tests/server/voice-profiles.test.ts` 的「被查杀反驳与对跳有独立语境指令」一条；后者改为 `:47-53`「警长归票阶段有独立语境指令」。AC3 现有覆盖：`:22-29` 同一人格在普通发言/遗言/夜聊三段指令互异；`:31-45` 本人 claim 查杀/指认改变指令；`:47-53` 归票有独立指令。
- **探针 P-R5-2**（新归票测试有牙）：`direction.ts:18` 的 `警长归票：` 改 `警长总结：` → `vitest run --project unit tests/server/voice-profiles.test.ts` **1 failed / 3 passed**（`toContain('归票')` 失败）。恢复后 `sha256sum -c` OK。
- **缺口（非阻塞）**：没有一条测试锁「其他席位的 `AI_THOUGHT.claim` 不改变当前发言的 instruction」。**P-R5-3**：把 `request.ts:35` 的 `if (payload.seat === seat) return payload.claim;` 改为 `if (payload.claim !== undefined) return payload.claim;` → `voice-tts` **8 passed**。行为现在是对的，但建议补一条负向断言（别席 claim 不改变 instruction / 不出现旧语气）。

### 3. AC-12 缓存保持闭合 — CLOSED

`git diff 9c27523..HEAD -- src/server/voice/tts.ts src/server/routes/games.ts` 为空，本轮没有回退 Round 4 的修复：

- `src/server/voice/tts.ts:19-35` 的 `createVoiceTtsCache()` 仍是闭包内 `entries`（每个工厂调用一份），不是模块级；`synthesizeVoice` 只在传 `options.cache` 时 `get`（`:59-62`）与 `set`（`:81`）；`grep 'new Map<' src/server/voice/tts.ts` 无命中。
- `src/server/routes/games.ts:93-95` 在 `registerGameRoutes` 内 `createVoiceTtsCache()`，`:410` 以 `{ cache: ttsCache }` 传 `synthesizeVoice`；`src/server/app.ts:44` 每个 `buildApp` 调一次 `registerGameRoutes` → 每 app 一份。
- 全量 `pnpm test` 中 `tests/server/store.test.ts` 的 AC-12 静态门禁 6 tests 通过。**P-R5-1**：`tts.ts:60` `if (cached !== undefined)` → `if (false && cached !== undefined)` → `vitest run --project unit tests/server/voice-tts.test.ts tests/server/voice-synth-route.test.ts tests/server/store.test.ts` **2 failed / 14 passed**（缓存命中 `called===1`、路由 `fetchMock` 次数各一条打红）→ 缓存命中锁仍有效。Round 4 已注明的「app 作用域无行为锁」是非阻塞建议，本轮未要求、未重开。

### 4. 新阻塞：用户裁决没有同步 PRD / CR-022

按 lead 的转述，用户 2026-12-16 明确选择取消「被查杀反驳/对跳」两类语气。RFC §3.3 / AC3、代码、测试与这项裁决一致；但这项需求变更只写进了 RFC Implementation Notes（`:151,156`）和提交信息，没有走 `/manage-changes`，也没有同步更高权威：

- `PRD.md:192` FR-49 仍要求「按人格与当场语境（阶段、**对跳、被查杀**、归票、遗言等）调整语气、语速与情绪」；`PRD.md:373` D55 与 PRD 变更记录也没有这次裁决/tone 收窄。
- `changes/CHANGE-REQUEST-022.md:15,77-78,100` 仍把「对跳、被查杀后的反驳／被查杀后克制地提高语速、带压迫感」列为已接受的需求与验收；没有新 CR 记录用户这次决定。
- 按权威顺序 `PRD > FEATURES > RULES > RFC`（AGENTS 硬规则 6 / WORKFLOW 阶段 9），RFC 不能静默把 PRD 列出的两类语境删掉：按 PRD 读，代码缺这两类语气；按用户最新裁决读，PRD/CR 是过期文本。两种读法都说明该变更还没闭环。
- 处理：请 `/manage-changes` 在同一处同步 PRD FR-49（和 Decisions / 变更记录）与 CR-022（或新增 CR 记录用户 2026-12-16 的裁决），并按需更新 `TEST-STRATEGY.md:692` AC3 计划行；在 RFCS 的 C-247 关闭前，RFC-027 不能置 `Reviewed`。本轮按 lead 转述的「用户已选择取消」评估代码行为，但按权威顺序把未同步记为阻塞。

（文档小项，非阻塞：RFC Implementation Notes 把同一条用户裁决重复写了两次，其中 `:151` 被放进「Round 2 修复」小节，`:156` 是文末独立 bullet；建议合并到一个 Round 5 小节。另外 `RFCS.md:28-29` 的 v2.177/v2.178 两行早先被误插入 §1.1 的「原编号/新编号」表，也建议归位——与本轮 diff 无关。）

### 5. 评审维度

- **RFC Adherence — FAIL**：AC3 / §3.3 / 代码 / 测试与用户裁决一致，`otherClaims` 阻塞闭合；但 AC3 的收窄没有同步 PRD FR-49 与 CR-022，形成 C-247。
- **RULES Compliance — PASS**（代码）：RUL-21 的私有声明语气来源已移除；AC-12 的缓存实质与静态门禁仍闭合。需求变更未走 `/manage-changes` 记入 C-247。
- **Security — PASS**：不再读取别席 `self:` 的 `AI_THOUGHT`；保留的 `claimNear` 只取同一发言者的 claim，符合改后的 §3.3；未新增数据出口。
- **Performance — PASS**：缓存路径未变，无新开销；删除 otherClaims 扫描还省了每句一遍全事件扫描。
- **Maintainability — NEEDS WORK**：PRD/CR 漂移；缺「别席 claim 不进入 instruction」负向锁；Implementation Notes 裁决重复且位置不当。

### 6. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: Medium**

**Summary**：全量门禁全绿（118 files / 1089 tests + meta 7 / 35；e2e 20 passed；selfplay 1 局）。用户裁决让 Round 4 的 `otherClaims` 来源阻塞闭合：RFC §3.3 / AC3 收窄为普通发言、归票、遗言，`voiceDirection` 只收本人 claim + phase，`otherClaimsNear` 与别席 `AI_THOUGHT` 路径一并删除，相关旧测试删去，新归票测试经 P-R5-2 打红；AC-12 缓存未回退，P-R5-1 打红、静态门禁绿。唯一阻塞是流程/文档闭环：这项用户裁决只写在 RFC Implementation Notes，PRD FR-49 与 CR-022 仍明确要求「对跳、被查杀」语气，且无 `/manage-changes` 记录 → 新增 C-247，Status 应为 `Changes requested`。

**Blocking Issues**：

1. **B5-1 / 用户裁决未同步 PRD FR-49 与 CR-022（C-247）** — `PRD.md:192` 仍列「对跳、被查杀」语境，`changes/CHANGE-REQUEST-022.md:15,77-78,100` 仍要求对应语气；RFC / 代码 / 测试已删，但只有 `RFCs/RFC-027-ai-voice-persona-delivery.md:151,156` 的 Implementation Notes 与提交信息为证，无 `/manage-changes`、PRD Decisions/变更记录也未更新。按 PRD > RFC 判为规格冲突。请 `/manage-changes` 同步受影响产物并关闭 C-247，再重提评审。

**Improvement Suggestions（非阻塞）**：

- 补一条「别席 `AI_THOUGHT.claim` 不改变 instruction」的负向锁（P-R5-3 目前 8 passed）。
- 合并重复的 Implementation Notes 用户裁决记录并放到单独的 Round 5 小节；顺手把 RFCS §1.1 里误插入的 v2.177/v2.178 行归位。
- C-242（8 vs 12 档案）仍 Open，未在本轮重开。

## Round 6 -- 2026-12-16

- **评审对象**：HEAD `c828542`；Round 5（`d1426fe`）之后为 `04c8885`（按用户裁决同步 PRD / FEATURES / CR-022）与 `c828542`（RFC-027 / RFCS 状态改回 `Implemented`，重提 Round 6）
- **复核范围**：按 lead 指令只核对 Round 5 的唯一阻塞 C-247 的 `/manage-changes` 闭环，以及是否新引入漂移；已闭合项不重开（本轮 `src` / `tests` / `TEST-STRATEGY.md` 无 diff），只回归全量门禁
- **评审方式**：全新上下文；只读仓库 + 全量门禁；未改实现、未 commit；本轮无代码 diff，未做新的变异探针
- **最终结论**：**Reviewed**（C-247 Closed，无新阻塞）

### 1. 实跑门禁（STEP 0）

`git diff d1426fe..HEAD --name-only`：`FEATURES.md`、`PRD.md`、`RFCS.md`、`RFCs/RFC-027-ai-voice-persona-delivery.md`、`changes/CHANGE-REQUEST-022.md`；纯文档，无 `src` / `tests` / `TEST-STRATEGY.md` diff。开始与门禁结束后（评审写入前）`git status --porcelain` 为空。

```text
$ pnpm typecheck    → exit 0（无诊断）
$ pnpm lint         → exit 0（无诊断）
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test         → 118 files / 1089 tests passed；meta 7 files / 35 tests passed（exit 0）
$ pnpm test:e2e     → 20 passed (4.5m)（Chromium 18 + Firefox 2，exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1 → 成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件（exit 0）
```

测试数量与 Round 5 相同（1089 + meta 35），本轮没有新增/删除测试；上轮已闭合的 `otherClaims` 移除与 AC-12 缓存作用域没有回退（`src` 无 diff）。

### 2. C-247 `/manage-changes` 闭环复核 — CLOSED

| 复核项 | HEAD 证据 | 判定 |
|---|---|---|
| PRD FR-49 | `PRD.md:192` 的语境列表改为「阶段、普通发言、归票、遗言等」，并加上「不读取其他席位的内部思考」；「对跳、被查杀」不再作为要求 | ✅ |
| PRD Decisions / 变更记录 | `PRD.md:375` 新增 D56：取消两类语气，只按该发言者自己的结构化 claim 与阶段；`PRD.md:450` 新增 v0.11 变更记录 | ✅ |
| FEATURES F65 AC3 | `FEATURES.md:111` 改为「人格 + 阶段 + 该发言者自己的结构化 claim 生成不同的情绪/语速演绎（不含被查杀反驳/对跳）」 | ✅ |
| CR-022 | `changes/CHANGE-REQUEST-022.md:15,77,100` 已删掉两类旧语境并写明不读其他席位 AI_THOUGHT；`:125-127` 新增 §8，记录 2026-12-16 用户裁决及同步范围（PRD v0.11 / D56、F65 AC3、RFC-027 §3.3/AC3 与测试） | ✅ |
| TEST-STRATEGY AC3 | `TEST-STRATEGY.md:692` 的 AC3 行原本就没有「被查杀/对跳」措辞（写的是遗言/夜聊/普通发言 + claim 查杀/指认），本轮无需改、无 diff | ✅（无需改） |
| 残留措辞 | 全仓检索 `对跳\|被查杀\|反驳\|otherClaims`：除历史评审 / 体验记录 / 规则 prompt 的无关文本外，只剩 PRD D56 与变更记录、CR-022 §8、RFC Implementation Notes 中「已取消」的说明；`src` 无 `otherClaims` | ✅ |

**判定**：Round 5 要求的四项（PRD FR-49 + Decisions / 变更记录、CR-022 记录、TEST-STRATEGY「按需」、RFCS C-247 关闭）都有落点；现行文本与用户 2026-12-16 的裁决、RFC-027 §3.3 / AC3、实现与测试一致。C-247 本轮标 **Closed**，RFC-027 可以置 `Reviewed`。

### 3. 新引入漂移检查

- 本轮五文件 diff 只有文档措辞、D56 / v0.11 / CR-022 §8 与状态；没有把已闭合的代码行为改回去：`src/server/voice/direction.ts:29-57` 的 `VoiceDirectionInput` 仍只有 `personaId/phase/claim`；`src/server/voice/request.ts:31-38` 的 `claimNear` 只取 `payload.seat === seat` 的该发言者 claim，`:69-76` 只传该 claim + phase。与 PRD FR-49 新增的「不读取其他席位的内部思考」一致。
- 新文本没有引入范围冲突：PRD「普通发言、归票、遗言等」、FEATURES AC3「不含被查杀反驳/对跳」、CR-022 §3.3「不读其他席位的 AI_THOUGHT」与 RFC §3.3 / AC3 同向；RFC §3.3 示例里的「跳预言家/报查杀」仍属于发言者自己的 claim，不是被取消的两类语气。
- 簿记（非阻塞，本轮同步）：`RFCS.md:3` 头部来源仍写 PRD v0.10（PRD 已是 v0.11），本轮评审写入时同步为 v0.11、版本 bump v2.198 并补 Round 6 变更历史行。`FEATURES.md:3` 来源仍写 PRD v0.10，且本轮修改沿用 v1.5、变更历史（`:280-288`）止于 v1.4，建议下次 docs 同步回填。`TEST-STRATEGY.md:3` 来源版本仍停在 v1.26 / PRD v0.9（Round 2 起未更新），同为旧账。
- C-242（8 vs 12 档案）仍 Open，非阻塞，本轮未重开。

### 4. 评审维度

- **RFC Adherence — PASS**：C-247 闭环补齐；PRD > FEATURES > RFC 的口径已统一到「取消被查杀反驳 / 对跳，只按该发言者自己的结构化 claim 与阶段」，RFC §3.3 / AC3 与实现、测试一致。已闭合的 AC 与缓存不重开。
- **RULES Compliance — PASS**：需求变更已按 `/manage-changes` 留痕（CR-022 §8、PRD D56 + v0.11 变更记录、FEATURES F65 AC3、RFC §3.3 / AC3）；本轮无代码 diff，RUL-21 结论不变。
- **Security — PASS**：新文本「不读取其他席位的内部思考」与实现一致（只取该发言者的 claim），未新增数据出口；不重开。
- **Performance — PASS**：本轮无代码 diff，不重开。
- **Maintainability — PASS（附簿记建议）**：FEATURES / TEST-STRATEGY 的版本来源头、FEATURES 变更历史滞后；建议顺手回填。

### 5. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: Low**

**Summary**：Round 6 门禁全绿（typecheck / lint / format / build / 118 files / 1089 tests + meta 7 / 35；e2e 20 passed；selfplay 1 局），本轮 `src` / `tests` / `TEST-STRATEGY` 无 diff。C-247 的 `/manage-changes` 闭环已由 `04c8885` 补齐：PRD FR-49 收窄并新增「不读取其他席位的内部思考」、D56 与 v0.11 变更记录、FEATURES F65 AC3、CR-022 §1/§3.3/§5/§8 全部同步，残留检索无现行相反要求；未发现新引入的需求漂移。C-247 → Closed，RFC-027 → Reviewed。

**Blocking Issues**：无。

**Improvement Suggestions（非阻塞）**：

- 回填 `FEATURES.md:3` 的来源 PRD 版本与变更历史（本轮改动沿用 v1.5）；`TEST-STRATEGY.md:3` 来源版本同旧账。
- 沿用 Round 5 的非阻塞项：补一条「别席 `AI_THOUGHT.claim` 不改变 instruction」负向锁（P-R5-3）；合并 RFC-027 Implementation Notes 里重复的用户裁决 bullet（`:151,156`）；`RFCS.md` §1.1 误插入的 v2.177/v2.178 两行归位；`TEST-STRATEGY.md:692` AC3 行可补「归票」测试。均未在本轮重开。

## Round 7 -- 2026-12-17

- **评审对象**：HEAD `5d812d6`（父 `206ba9f`），即 CR-024 的文档同步提交；`git diff 1741abf..5d812d6 --name-only` 只有文档、变更请求与 20 条 `audio/*.mp3`，无 `src/`、`tests/`、`services/`、`package.json`
- **复核范围**：按 lead 指令只核对 `5d812d6` 对 RFC-027 的修改（§1 / §3.1 / §3.2 / §3.4 / §3.6 / AC2 / AC6 / §5 / Implementation Notes）与 `PRD.md` FR-50 / D57、`FEATURES.md` F65 AC4、`RULES.md` RUL-24、`TEST-STRATEGY.md` 是否一致，以及 RFC-027 能否恢复 `Reviewed`。Round 1–6 已闭合旧项不重查
- **评审方式**：全新上下文；只读仓库 + 全量门禁；本轮纯文档（无代码 diff，未做变异探针）；未改实现、未 commit
- **最终结论**：**Changes requested**（文档口径一致；但新 AC2 / AC6 的里程碑 B 分支没有实现与测试，且与 RFC-029 形成前置环，不能恢复 `Reviewed`）

### 1. 实跑门禁（STEP 0）

环境：macOS，HEAD `5d812d6`；开始与结束时 `git status --porcelain` 均为空。

```text
$ pnpm typecheck    → exit 0（无诊断）
$ pnpm lint         → exit 0（无诊断）
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test
 Test Files  130 passed (130)
      Tests  1273 passed (1273)

 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e → 23 passed (4.8m)（exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒（exit 0）
```

`git ls-files audio | wc -l` → 20，20 条源 mp3 已入库。仓库内没有可执行的 `trace-check.py`，提交信息里的「trace-check 0 failures」无法重跑；手动核对本轮引用到的 FR-50 / F65 / RUL-24 / RFC-029 / §4.2 等 ID 与节号均存在。本轮没有代码改动，也没有变异探针，因此无探针恢复项。

### 2. Product Type 与范围

`PRD.md` 的 Product Type 仍为 **game（主）+ web app（交付形态）**。本轮只有规格文本变更：核对需求可追溯性、规格一致性、安全/隔离口径与测试计划；无运行时/性能改动，Performance 记 N/A；Round 1–6 已评审的 A 阶段代码事实与已闭合阻塞不重查。

### 3. CR-024 文档口径一致性 — PASS

| 核对项 | HEAD 证据 | 判定 |
|---|---|---|
| PRD FR-50 | `PRD.md:193`：仓库 `audio/` 20 条真人录音、离线 5–30 秒截取 + 自动转写、每局 8 个 AI 从 20 条抽 8 条不重复、同局固定/下一局可换、无上传/授权勾选/绑定/删除 | ✅ |
| PRD 决策与版本 | `PRD.md:376` D57；`:3` v0.12；`:452` 变更记录 | ✅ |
| FEATURES F65 AC4 | `FEATURES.md:111`：同一口径，补「自动转写参考文字非空」；`:3` v1.6；`:288` 变更记录 | ✅ |
| RULES RUL-24 | `RULES.md:249`：声线资料隔离 + 不依赖隐藏身份 + 每局 8 条互不重复同局固定 + 回退 + 无上传/授权/绑定/删除；`:3` v1.15；`:325` 变更记录 | ✅ |
| RFC-027 正文 | `:45-47` 里程碑 B 每局 8 抽 8、同局固定、下局可换、旧 12 档兼容降级；`:64-68` §3.4 的 `vpack-*`；`:82-89` §3.6；`:95-97` AC2；`:101-102` AC6；`:109` §5 | ✅ 互相一致 |
| TEST-STRATEGY | `:821` AC2 行指向 RFC-029 AC-5/7/8；`:830-849` RFC-029 14 条 AC / 14 行；`:142-145` 总览仍 387 / 310 / 8；`:585` v1.44 变更记录 | ✅ 计数与口径一致 |
| 残留旧要求 | `grep -n "上传\|授权\|vref\|consent"` 的现行命中均为「不提供上传/授权/绑定/删除」或 RFC-029 的非目标；旧上传要求在 git 历史与 CR-024 的「被拒理由」中，不再是现行要求 | ✅ |
| CR-024 | `changes/CHANGE-REQUEST-024.md:1-153`：Accepted；逐文件清单与 5d812d6 实际改动对应；CR-022 顶部已加交叉引用 | ✅ |

`RFC-029` 的正文细节不在本轮范围（它仍 `Planned`）；仅确认 `RFC-027:88` 指向的 RFC-029 §4.2 存在，`RFC-029:30-31` 引用的 PRD FR-50 / FEATURES F65 AC4 / RFC-027 AC2、AC6 也都存在。

### 4. 阻塞项 — 不能恢复 Reviewed

**B7-1 / C-297（阻塞，RFC Adherence / TEST-1）——新 AC2 / AC6 的里程碑 B 分支没有实现，也没有可执行的测试。**

- 5d812d6 没有改 `src/` / `tests/`；`grep -rn "voice-pack\|vpack-\|HOWL_VOICE_PACK_DIR" src tests` 为 0 命中，`voice-pack/` 目录也不存在。即目前没有声线包、每局 8 抽 8 或 `HOWL_VOICE_PACK_DIR` 的代码。
- 但 `RFC-027:95-97` AC2 与 `:101-102` AC6 现在把「有效包时每局从 20 条抽 8 条不重复、同局固定下一局可换」「无包/加载失败按 A 的 12 档」「`HOWL_VOICE_PACK_DIR` 不进 client 构建」写进验收标准；`TEST-STRATEGY:821` 自己注明新口径的测试在 `## RFC-029` 的 **planned** 行（AC-5/7/8 等；`TEST-STRATEGY:832` 说除 AC-14 外全部 planned）。
- 所以「行为退化成红」的测试不存在；本轮不能按实现事实确认 AC2 / AC6 的新分支。按 `/review-rfc` 的验收标准，只有文字同步不能置 `Reviewed`。A 阶段分支（12 档人格档案与 `voice-<persona>` 接线）Round 6 已确认，不重开。
- 可选收口：把里程碑 B 的新增验收只留在 RFC-029、RFC-027 的 AC2 / AC6 回收为 A 阶段事实（然后可恢复 `Reviewed`）；或由用户明确授权执行顺序的豁免并在 RFCS 登记。

**B7-2 / C-298（阻塞，流程前置）——RFC-029 依赖 RFC-027，但只有 RFC-029 能实现 RFC-027 的新 AC，形成前置环。**

- `RFC-029:4` 声明 `Depends on: RFC-025, RFC-027`（`RFCS.md:110` 同）；其 `:7` 为 `Planned`。RFC-027 在 CR-024 后为 `Spec changed`、本轮复核置 `Changes requested`（`RFCS.md:68`、`RFC-027:7`），`AGENTS.md` 硬规则 2 要求前置为 `Implemented` / `Reviewed`。
- `RFC-029:291-292` 自己写「在它重新满足前置前……不开始 RFC-029 的实现或评审」；`RFC-027:176-181` 又把新增 AC 的实现与复核留给 `/implement-rfc 029`。照现行文档没有任何合法的下一步：想实现 029 必须 027 先 Reviewed，但 027 的 029-only 能力未实现前又不能 Reviewed。
- 不能由评审静默豁免：需要 lead / 用户在「把 B 的 AC 移回 029 并让 027 收口到 A 后恢复 Reviewed」与「登记明确的顺序例外/豁免（并说明 029 的评审覆盖 027 的 AC2、AC6 分支）」之间裁决。裁决前 RFC-027 Status 应为 `Changes requested`，不能恢复 `Reviewed`。

### 5. 非阻塞

- N7-1：RFC-027 的同步清单不完整：`:17` 列了 §3.2 / §3.6 / AC2 / AC6 / §5，漏了实际也改的 §3.1 / §3.4；`:176` 列了 §3.2 / §3.4 / §3.6 / AC2 / AC6 / §5，漏了 §3.1。
- N7-2：`RFC-027:70` 仍写「不缓存用户原始录音到事件流」；上传流程已取消，「用户原始录音」是旧口径，建议改成「参考音频」。
- N7-3：`RFC-029:207-208` 仍引「RFC-027 所称『同一人格跨局仍同一档案』」，但 5d812d6 已把 RFC-027 的这句删掉/改成「不再按人格固定」；这是 RFC-029 重写里的旧引文。可按需同步。
- N7-4：`TEST-STRATEGY:821` 的 AC2 行 Exists? 仍是 `existing`，但该行末尾把新口径指向 RFC-029 的 planned 测试；标 `partially` 更准确（不影响一致性判定）。
- N7-5：`RFCS.md:1898` 的 v2.254 变更行说改了「§3.2 / §3.6 / AC2 / AC6」，未提同样改动的 §3.1 / §3.4 / §1 / §5 / Implementation Notes；历史行可不改。
- N7-6：C-242 仍非阻塞未关闭：`PRD.md:373` D55 仍写「第一版先做 8 个内置声线」，而 5d812d6 已把 RFC-027 §3.1 / §3.2 改成 12 个、AC2 写「12 档人格映射」，新增 D57 也写 12。此为本轮前遗留（本轮未改 D55），不重开、不阻塞。

### 6. 评审维度

- **RFC Adherence — NEEDS WORK**：PRD / FEATURES / RULES / RFC-027 / TEST-STRATEGY 对 CR-024 的文字口径一致（PASS）；但新 AC2 / AC6 的 B 分支尚未实现，只有 RFC-029 的 planned 测试，不能确认验收。
- **RULES Compliance — PASS（文档）**：RUL-24 已改为内置声线包口径，与 RFC-027 AC6 / RFC-029 的隔离描述一致；本轮无代码 diff，未发现新规则冲突。
- **Security — PASS（文字）**：新文本继续禁止参考音频/转写/声线映射进事件流、LLM、client 构建与静态路由；没有新增客户端输入面。没有新代码可审计，不重查旧实现。
- **Performance — N/A**：纯文档提交，无运行时改动。
- **Maintainability — NEEDS WORK**：文档一致性好，但同步清单有省略、旧引文残留；且存在 B7-2 的流程前置环。

### 7. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: Medium**

**Summary**：门禁全绿（typecheck / lint / format / build exit 0；unit+client 130 files / 1273 tests + meta 7 files / 35 tests；e2e 23 passed；selfplay 1 局）。CR-024 对 PRD FR-50 / D57、FEATURES F65 AC4、RULES RUL-24、RFC-027 §3.2 / §3.4 / §3.6 / AC2 / AC6 / §5 与 TEST-STRATEGY 的同步在文字上一致，旧上传要求已无现行残留。但改后的 AC2 / AC6 包含只有 RFC-029 才能实现的里程碑 B 行为，当前无实现、无测试（仅 planned）；同时 RFC-029 又依赖 RFC-027，而 RFC-027 本轮不能恢复 `Reviewed`，形成前置环。故本轮 **Changes requested**，不能恢复 `Reviewed`。

**Blocking Issues**：

1. **B7-1 / C-297** — 新 AC2 / AC6 的 B 分支没有实现与可执行测试；`TEST-STRATEGY:821` 指向 `## RFC-029` AC-5/7/8 的 planned 测试，`5d812d6` 无 `src` / `tests` diff，`grep ... voice-pack ... src tests` 为 0。不能据文字同步置 `Reviewed`。
2. **B7-2 / C-298** — RFC-029 依赖 RFC-027（`RFC-029:4`、`RFCS.md:110`），RFC-027 本轮前为 `Spec changed`、本轮置 `Changes requested`（`RFCS.md:68`）；新增 AC 的实现又只留给 `/implement-rfc 029`（`RFC-027:176-181`、`RFC-029:291-292`）→ 死锁，需 lead / 用户裁决。

**Improvement Suggestions（非阻塞）**：N7-1 ~ N7-6 如上。

## Round 8 -- 2026-12-17

- **评审对象**：HEAD `629f736`（Round 7 后唯一提交，父 `a34ac3f`）
- **复核范围**：按 lead 指令只复核 Round 7 的 **C-297 / C-298** 是否闭合、RFC-027 能否恢复 `Reviewed`，以及是否引入回归；Round 1–6 已通过旧项不重查
- **评审方式**：全新上下文；只读仓库 + 全量门禁；本轮纯文档（`a34ac3f..629f736` 只有 5 个文档文件，无 `src/` / `tests/` / `services/` / `package.json` diff），未做变异探针；未改实现、未 commit
- **最终结论**：**Reviewed**（C-297 / C-298 Closed，无新阻塞）

### 1. 实跑门禁（STEP 0）

环境：macOS，HEAD `629f736`。评审开始与门禁结束后（写入评审文件前）`git status --porcelain` 为空。

```text
$ pnpm typecheck    → exit 0（无诊断）
$ pnpm lint         → exit 0（无诊断）
$ pnpm format:check → All matched files use Prettier code style!（exit 0）
$ pnpm build        → exit 0
$ pnpm test
 Test Files  130 passed (130)
      Tests  1273 passed (1273)
 Test Files  7 passed (7)
      Tests  35 passed (35)
（exit 0）
$ pnpm test:e2e → 23 passed (4.8m)（exit 0）
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=1
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 82.0 条事件、0.0 秒（exit 0）
```

测试数量与 Round 7 一致；本轮没有代码 diff，无新增 / 删除 / 跳过测试。无变异探针，因此无源码恢复项。

评审文件写入后复跑 `pnpm test` 曾出现一次既有 1 ms 时序抖动：`tests/server/turn-gate.test.ts:90` 报 `expected 1 to be less than or equal to 0`，并使 meta 的 `coverage.test.ts` 两条连锁失败。定向重跑该文件 10/10 通过，随后全量 `pnpm test` 再次 130 files / 1273 tests + 7 files / 35 tests 全绿；这是 `RFCS.md` §8.132 已登记的既有 flake，本轮无代码 diff，不构成回归或阻塞。

### 2. Product Type 与范围

`PRD.md` 的 Product Type 仍为 **game（主）+ web app（交付形态）**。本轮只改文档：核对验收标准归属、文档口径、依赖状态与回归；没有运行时改动，Security / Performance 不重审（N/A）；Round 1–6 已通过及已闭合旧项不重查。

### 3. Round 7 的两个阻塞逐条复核

| Round 7 阻塞 | 本轮结论 |
|---|---|
| C-297：RFC-027 AC2 / AC6 的 B 分支无实现、无测试 | **CLOSED** |
| C-298：RFC-029 需实现 B 而 RFC-029 又依赖 RFC-027，前置环 | **CLOSED** |

**C-297 — CLOSED。** `629f736` 把 B 的验收从 RFC-027 §4 移除：当前 AC2 回到「8 个 AI 座位各有不同声线档案，整局固定；玩家自己的发言不合成不播」，AC6 只保留既有的隔离口径，与 CR-024 前已评审 A 阶段文本一致；`vpack-*` / `HOWL_VOICE_PACK_DIR` / 20 抽 8 / 无包降级等只作为 B 指针出现在 §3.6，§4 不再有 B 验收。B 的全部验收仍在 RFC-029 §8 AC1–AC14，`TEST-STRATEGY.md` 的 RFC-029 小节仍保留 14 条 planned 测试；没有要求被静默删除。RFC-027 剩余 8 条 A 阶段 AC 沿用 Round 1–6 的已实现事实与已通过测试，本轮不重开。`grep` 检查 RFC-027 已无 `vpack` / `HOWL_VOICE_PACK_DIR` / 20 抽 8 / 无包降级等验收措辞，只有边界与 §3.6 接口背景。

**C-298 — CLOSED。** 提交前 RFC-027 已置 `Implemented`（RFC-027 头、`RFCS.md` 状态表）；硬规则 2 明确 `Implemented` / `Reviewed` 都算满足开工前置，所以 RFC-029（`Depends on: RFC-025, RFC-027`）的合法下一步已经解锁，无需顺序豁免。本轮按本评审结论把 RFC-027 置 `Reviewed`；RFC-025 仍 `Reviewed`，RFC-029 仍 `Planned`。且 B 验收只在 RFC-029，RFC-027 不含需要用 RFC-029 才能实现的 AC，内容依赖不再形成环。`RFCS.md` 依赖表与两份 RFC 的 Depends on 行一致。

### 4. 新回归检查

- `git diff --name-only a34ac3f..629f736` → `RFCS.md`、`RFCs/RFC-027-ai-voice-persona-delivery.md`、`RFCs/RFC-029-voice-reference-profiles.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-024.md`；`git diff --stat a34ac3f..629f736 -- src tests services package.json pnpm-lock.yaml` 为空。没有运行时行为改变。
- 全量门禁全绿，测试计数与 Round 7 一致（130 / 1273 + 7 / 35；e2e 23；selfplay 1 局），无回归。
- B 验收的唯一归属为 RFC-029；RFC-027 AC2 / AC6 与 CR-024 前已评审的 A 阶段文本逐字一致（对照 `1741abf` 版本）。
- Round 7 的 N7-1–N7-3（§3.1 / §3.4 同步清单、参考音频措辞、RFC-029 旧引文）已顺带补齐；旧非阻塞 C-242（PRD D55 的 8 档旧文）未重开、未改。
- RFC-029 §7 与 `TEST-STRATEGY.md` 中「Implemented（待复核）」是 629f736 时点的说明；本轮以 `RFCS.md` Status 列（唯一事实来源）置 `Reviewed`，不影响前置。可在下次文档同步时顺手更新这两处措辞（非阻塞）。

### 5. 评审维度

- **RFC Adherence — PASS**：C-297 / C-298 闭合；B 验收只归 RFC-029，RFC-027 AC2 / AC6 回到已实现 A 阶段事实。
- **RULES Compliance — PASS**：硬规则 2 的 RFC-027 前置已满足（`Implemented` → 本轮 `Reviewed`）；仅文档变更，遵循 `/review-rfc` 记录。
- **Security — N/A**：本轮无代码 / 运行时改动，不重开已通过的 A 阶段安全审计；现行文字保留 RUL-21 / RUL-24 隔离口径。
- **Performance — N/A**：纯文档。
- **Maintainability — PASS**：B 验收只在 RFC-029 一处维护，依赖关系无环；仅见上述「待复核」时点性说明。

### 6. Overall Risk Level, Summary, Blocking Issues

**Overall Risk Level: Low**

**Summary**：门禁全绿（typecheck / lint / format / build exit 0；unit+client 130 files / 1273 tests + meta 7 files / 35 tests；e2e 23 passed；selfplay 1 局），本轮为纯文档提交。`629f736` 把里程碑 B 的全部验收归 RFC-029 §8（AC1–AC14），RFC-027 §4 AC2 / AC6 回到已实现且已评审的 A 阶段事实；RFC-027 已置 `Implemented` 满足前置、本轮恢复 `Reviewed`，C-297 / C-298 均闭合，无新阻塞。

**Blocking Issues**：无。

**Improvement Suggestions（非阻塞）**：更新 RFC-029 §7 与 `TEST-STRATEGY.md` 的 RFC-029 前置说明中「待复核」措辞（Status 列已更新）；沿用旧非阻塞 C-242，本轮未重开。

## Round 9 -- 2026-12-18

- **评审对象**：HEAD `6f35b29`（父 `62b53b8`），CR-025 §9 后续：10 条 Seed TTS 3.0 复刻声线映射，云端改 10 抽 8
- **复核范围**：按 lead 指令只复核 `62b53b8..6f35b29` 的 delta。RFC-027 的 delta 只有指向 RFC-030 的声线数量措辞（§1 / §2 / §3.4）与本文件 Implementation Notes；§4 的 8 条 AC **未变**，仍只对显式本地 fallback 验收；Round 1–8 已闭合项与旧代码事实不重查
- **评审方式**：全新上下文；只凭仓库文件并实跑；全量门禁 + 共用 delta 的变异探针（SHA-256 恢复）；未改实现、未 commit
- **最终结论**：**Reviewed**（无阻塞；草稿时 Status 为 `Implemented`，本轮恢复为 `Reviewed`）

### 1. 实跑门禁（STEP 0）

环境：macOS，HEAD `6f35b29`。评审开始与全部探针恢复后 `git status --porcelain` 为空；此后只写 `reviews/` 与索引/状态文档。

```text
$ pnpm typecheck        → exit 0（无诊断）
$ pnpm lint             → exit 0
$ pnpm format:check     → All matched files use Prettier code style!（exit 0）
$ pnpm build            → client + server built（exit 0）
$ pnpm test
 Test Files  135 passed (135)
      Tests  1345 passed (1345)
 Test Files  9 passed (9)
      Tests  50 passed (50)
（exit 0）
$ pnpm test:e2e         → 23 passed (4.7m)
$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=30
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 186.0 条事件、0.1 秒（exit 0）
$ python3 .dsh/skills/manage-changes/scripts/trace-check.py .
  68 requirements, 65 features, 90 rules, 30 RFCs
  0 failure(s), 14 warning(s)
```

- 全部探针恢复后再次 `pnpm test` 仍 135 / 1345 + 9 / 50 全绿；三个改动源文件 SHA-256 恢复为 `56a3524e…` / `a31c213e…` / `fd292bc2…`，`git status --porcelain` 为空；随后重跑 e2e 23 passed（4.7m）。本轮无实现或测试文件改动，无 commit。

### 2. Product Type 与范围

`PRD.md` 的 Product Type 仍为 **game（主）+ web app（交付形态）**。本轮对 RFC-027 只有文档指针同步与对共享 voice 路径的回归验证（无 §4 AC 变化）；玩法/响应式等 UI 专项 **N/A**，Performance **N/A**（RFC-027 本地 fallback 路径的运行时算法未变，池上限 10–20 只是同一 O(n) 排序）。

### 3. 逐条 AC / delta 核对

| 核对项 | 结论 | 证据 |
|---|---|---|
| §4 AC 1–8 是否被改动 | **未改，沿用 Round 8 已通过** | `git diff 62b53b8..6f35b29 -- RFCs/RFC-027-ai-voice-persona-delivery.md` 只有 3 个 hunk（§1 / §2 / §3.4 + Implementation Notes），§4 无 hunk；AC 文本仍带「只对显式本地 fallback 验收」前提，默认云端归 RFC-030 |
| §1 / §2 / §3.4 指针是否与 RFC-030 一致 | **PASS** | 三处都只说「10 条已复刻声线（`vpack-01`…`vpack-10`）映射、云端每局 10 抽 8、本地 fallback 20 条 / 12 档兼容」；与 PRD v0.14 D59、FEATURES v1.8 F65、RULES v1.17 RUL-24、RFC-030 §7/AC7、RFC-029 §8 AC5 同口径 |
| 本地 fallback / 旧 12 档是否仍过 | **PASS** | 全量 `pnpm test` 135 / 1345 + 9 / 50（含 `voice-profiles.test.ts` 12 项与映射、显式 local 的 `voice-pack-route.test.ts` 8 席互异 WAV 用例）；e2e 23 passed。共用探针 **P6**（`games.ts:378` 无条件把云端 10 条池用于所有 provider）→ `voice-pack-route.test.ts` **3 failed / 6 passed**，证明本地 fallback 的 20 条行为仍被锁。 |
| 文档数字 / 版本是否一致 | **PASS** | RFC-027 引用的 10 条映射与 RFC-030 §7 表 / 源码 / `/tmp/voice-clone-map.json` 一致；它的来源版本口径与 PRD v0.14 / FEATURES v1.8 / RULES v1.17 / TEST-STRATEGY v1.48 / RFCS v2.262 对齐；TEST-STRATEGY 29 行求和 396 / 319 / 8；实测 135 / 1345 + 9 / 50、trace-check 0 FAIL / 14 WARN 与文档一致 |

### 4. 变异的共享证据与维度

本轮与 RFC-029 / RFC-030 共用同一 delta 的探针（完整注入见 `reviews/REVIEW-RFC-030.md` Round 2 §5）：**P1–P6 均打红**（路由忽略 10 条池 2 failed、映射撞值 2 failed、全席同声 5 failed、同局不稳 5 failed、跨局不变 1 failed、local 误用 10 条池 3 failed），**D1 / D2** 显示新 `availableIds` 的过滤/去重/不足池抛错无直接测试（非阻塞）。探针恢复后 SHA-256 与 `git status` 均干净。

- **RFC Adherence — PASS**：只同步指针，未改 RFC-027 的 8 条本地 fallback AC；没有把云端验收重新塞回 RFC-027；F65 AC2 / 云端 10 抽 8 的验收落在 RFC-030（本轮 RFC-030 Round 2 通过）。
- **RULES Compliance — PASS**：RUL-24 / RUL-21 / SEC-5 / SEC-8 与既有 A 阶段约束不变；无 `src/engine` / `src/shared` / `src/client` diff；trace-check 0 FAIL。
- **Security — PASS**：无新增输入面或泄漏路径；本轮 delta 的 `S_*` 映射标记只在服务端（`src/shared`/`src/client`/`dist/client` grep 0 命中）；既有隔离扫描全绿。
- **Performance — N/A**：RFC-027 本轮无运行时算法变化；共享的池选择是同规模确定性洗牌。
- **Maintainability — PASS**：指针同步范围明确（3 个 hunk），未触碰已闭合的 A 阶段细节。非阻塞：旧 C-242（PRD D55 的旧 8 档措辞）仍按旧记录未重开；RFC-029 Q-029-3 旧「20 抽 8」措辞在 RFC-029 Round 2 记为非阻塞。

### 5. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：门禁全绿（typecheck / lint / format:check / build exit 0；135 / 1345 + 9 / 50；e2e 23 passed；selfplay 1 局；trace-check 0 FAIL / 14 WARN）。`6f35b29` 对 RFC-027 只同步声线数量指针（§1 / §2 / §3.4 与 Notes）；§4 AC1–8 逐字未变且仍限定本地 fallback，旧 12 档/本地 20 条行为经全量测试、e2e 与 P6 证明仍被锁，文档版本/数字一致；无新冲突、无阻塞。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：仅按 RFC-029 Round 2 的同批建议（`availableIds` 边界测试、Q-029-3 措辞、可选多 playerSeat 矩阵）；旧 C-242 未重开。
- **状态**：RFC-027 → **Reviewed**。

## Round 10 -- 2026-12-18

**范围**：仅复核 CR-028（`2fa6857..38cb559`，commit `38cb559`）对本 RFC 的窄 delta：§1–§5 改为「云端唯一」、§4 AC1–8 重写、本地 sidecar / 旧 12 档 `voice-<persona>` 路径删除与 `packedVoiceId` 必填的同步、测试与文档。Round 1–9 已闭合内容不重审。评审时 HEAD `38cb559`，初始工作树 clean。

**本轮实跑**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` exit 0；`pnpm test` unit+client **138 files / 1373 tests passed**、meta **8 files / 43 tests passed**；定向 7 个 voice / isolation 测试文件 **61/61**；定向 Chromium e2e **3 passed（35.1s）**；`trace-check.py` **0 failure(s) / 15 warning(s)**。完整探针表、门禁数字与磁盘证据见 `REVIEW-RFC-030.md` Round 4 §6（同一 CR-028 delta）。

### 1. RFC Adherence — PASS

| AC（CR-028 后） | 「会红」证据 |
|---|---|
| 1 云端音频 / `audio/mpeg`、未配置回退浏览器语音 | `tests/server/voice-synth-route.test.ts:89-142` 云端 200 `audio/mpeg`、缓存；`:143-202` 无 key / 非法列表 `voiceTts=false` + 503 + 0 fetch；客户端 `voice-stage.test.tsx`（既有）回退链全量通过。**P1** → 3 failed、**P5** → 8 failed。 |
| 2 8 席声线互异固定、玩家不播 | `tests/server/voice-pack-selection.test.ts`（10 条池、8 席互异 / 稳定 / 不读身份）；`voice-pack-route.test.ts:168-244` 8 席、`S_TEST_*` 互异、同席复用、玩家座 400。**P7**（忽略 10 条池用回 20 条）→ 12 failed / 5 files。 |
| 3 人格 + 语境指令可断言 | `tests/server/voice-direction.test.ts`（原 `voice-profiles.test.ts` 改名后 3 tests）全量通过；本 delta 未改 `direction.ts`。 |
| 4 云端超时 / 500 / 离线 / 配置非法回退文字，不挂队列 | `tests/server/voice-synth-route.test.ts:204-300` 503 `TTS_TIMEOUT` / `TTS_UNAVAILABLE` / `TTS_ERROR` 且不改 state；客户端 `voice-stage.test.tsx` 既有回退全量通过。 |
| 5 可见性 403/404/400、不信任客户端文本 | `tests/server/voice-visibility.test.ts`、`voice-pack-route.test.ts:215-244`（云端配置有效时 403 / 404 / 400 且 0 fetch）、`voice-tts.test.ts:71-94`（玩家 / 狼聊 / 非发言）。**P6**（空 `packedVoiceId` 不拒）→ 1 failed。 |
| 6 事件 / LLM / client 无音频数据；本地 TTS 全删 | `tests/security/voice-isolation.test.ts:14-100`：旧本地 env / `synthesizeLocalVoice` / `resolveTtsProvider` / `voiceProfileForPersona` 在 `src` 0 命中、services/voice 只剩 3 个离线文件、旧脚本消失、e2e 不读 `services/voice/references`。**P10** 重建 `server.py` → 1 failed。 |
| 7 浏览器语音 / Galgame 队列 / 门闸回归 | `pnpm test` 全绿 + 定向 e2e 3 passed（voice / voice-tts / postmortem）；客户端 diff 仅注释（`api.ts` / `VoiceStage.tsx`），`ttsEnabled={view.voiceTts === true}` 未改。 |
| 8 e2e 用内嵌静音 WAV | `tests/e2e/voice-tts.spec.ts:5-30` 手工生成 50ms 8kHz mono PCM16；e2e 实跑 3 passed，不再读本地模型样本。 |

§3.1 / §3.2 / §3.4 已无本地引擎规范（本地 sidecar / `audio/wav` 仅作为「已删除」说明或带日期历史 Notes 出现）；客户端回退链（§3.5）没有改动。**路由顺序**：CR-028 明确让两条合成路由在缺 key / 非法列表 / 坏包时「前置 503」，因此在配置无效时它早于 seq 可见性校验；配置有效时 403 / 404 / 400 仍有测试锁定（见 AC5）。

### 2. RULES Compliance — PASS

未改 `src/engine/`、事件流、`GameState`、投影、`src/shared`、客户端逻辑；ARCH-1 / ARCH-9 / SEC-1 / SEC-5 / RUL-21 / RUL-24 的约束不变。RUL-24 的「内部参考数据不进事件流 / LLM / client、云端只收台词 / Seed 声线 / instruction、抽样不读隐藏身份」仍由 `voice-pack-isolation.test.ts` 与 `voice-pack-selection.test.ts` 锁定；`trace-check.py` 0 FAIL。

### 3. Security — PASS

删除本地 sidecar 后不再有 `127.0.0.1:8765` / `HOWL_TTS_*`（本地）旧路径；`VOLC_TTS_API_KEY` 只在服务端 env 经 `X-Api-Key` 发出，错误只回固定脱敏码。client / shared / dist 无 TTS 配置或域名（既有扫描全绿）；真实 `VOLC_TTS_VOICE_IDS` 未打印、未进源码 / 测试 / 示例；`.env` 仍 gitignored。

### 4. Performance — PASS

删除本地 provider 与 ~3.6GB 磁盘产物（`services/voice` 32KiB），无新增运行路径；缺配置在缓存 / fetch 前退出（0 fetch）。每局仍是 O(10) 的确定性抽样 + 一次云端请求 / 缓存命中。

### 5. Maintainability — PASS（非阻塞）

`voiceSynthesisRequest` 第 4 参数与 `voiceAssignmentsForGame` 的 `availableIds` 变为必填（typecheck 0），`profiles.ts` / `VOICE_PROFILES` / `voiceProfileForPersona` 删除后无残留引用；`voice-direction.test.ts` 只改名 / 删旧人格声线用例，仍锁 `voiceDirection`。沿用共享的非阻塞 **N-CR028-1**（postmortem `voicePack === null` 分支无测试，P9 改 503→400 仍 61/61 绿）与 **N-CR028-2**（RFC-029 §3.2 一句 CosyVoice 残留），详见 `REVIEW-RFC-030.md` Round 4 §7。客户端的 `VoiceStage` 只改注释、回退链未改，全量 client 测试通过。

### 6. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-028 对本 RFC 的改动是范围收缩而非新增：本地 sidecar、旧 12 档声线与 `audio/wav` 验收从规范中删除，保留的云端 200 `audio/mpeg`、可见性、语境演绎、队列 / 门闸 / 浏览器回退链均有现有会红的测试，e2e 改用内嵌静音 WAV。门禁、全量测试、定向 e2e、trace-check 与探针通过，`audio/` / `voice-pack/` 字节未变；无阻塞，只有共享的 postmortem 坏包测试缺口与一句文档残留。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：同 `REVIEW-RFC-030.md` Round 4 §7 的 N-CR028-1 / N-CR028-2；旧 Round 的非阻塞建议不重开。
- **状态**：RFC-027 → **Reviewed**。本轮只追加 Round 10 与状态行，未改源码、未 `git commit`。
