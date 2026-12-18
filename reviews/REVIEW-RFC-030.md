# REVIEW-RFC-030 · RFC-030 Round 1 独立评审

- **评审日期**：2026-12-17
- **评审对象**：HEAD `1578ffd`（实现提交 `1578ffd`，父提交 `13088c0`）
- **评审依据**：`PRD.md` v0.13、`FEATURES.md` v1.7、`RULES.md` v1.16、`RFCs/RFC-030-seed-tts-cloud-provider.md`、`TEST-STRATEGY.md` v1.47、`changes/CHANGE-REQUEST-025.md`
- **评审方式**：全新上下文；只凭仓库文件并实跑，未把 `## Implementation Notes` 的自述当作证据
- **最终结论**：**Reviewed**（**仅** RFC-030 的 9 条 AC，按 CR-025 的缩放口径；**F65 AC2「8 个 AI 互异声线」仍未验收，不因本 RFC 的 Reviewed 而关闭**）

## Round 1 -- 2026-12-17

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`。评审开始与所有探针恢复后 `git status --porcelain` 均为空；未 `git commit`。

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

$ pnpm test                     # 探针前，独立重跑
 Test Files  135 passed (135)
      Tests  1342 passed (1342)          # unit + client
 Test Files  9 passed (9)
      Tests  50 passed (50)              # meta（含 build、coverage、lint/format 子检查）
（exit 0）

$ pnpm build
✓ built in 118ms                 # client
✓ built in 30ms                  # server
（exit 0）

$ python3 .dsh/skills/manage-changes/scripts/trace-check.py .
  68 requirements, 65 features, 90 rules, 30 RFCs
  WARN  RFC-030 is implemented but not reviewed -- run /review-rfc 030
  0 failure(s), 15 warning(s)     # 评审前；其余 14 条是既有 F3…F60 拆分告警
```

- **e2e（环境受限，未作为判定依据）**：RFC-030 只改服务端 voice 模块/注释与测试，`git diff --name-only 13088c0..1578ffd -- src/client tests/e2e src/engine src/shared` 为空，按 RULES TEST-5「涉及 UI 才必须 e2e」不属必跑。本轮仍额外跑了 `pnpm exec playwright test tests/e2e/voice-tts.spec.ts --project=chromium` 两次，**两次都失败，但失败形态不同且都在环境**：第一次在 42 行 15s 内舞台文字未推进（诊断快照显示音频「播放中」但未 ended）；第二次整次 15.3 分钟后在 page setup 处 `Test timeout of 60000ms exceeded while setting up "page"`。同一提交的上一轮 RFC-029 评审记录是 23 passed（4.7m）。两次 16 分钟级耗时与稍后 `pnpm test` 的异常慢一致，判为宿主机负载/浏览器不可用，不是 RFC-030 回归；全量 e2e/selfplay 本轮未跑（无客户端/引擎 diff）。**建议 lead 在合并前用全套 e2e 复核一次。**
- **真实凭据不重跑**：未读取 `.env` 的 `VOLC_TTS_API_KEY` 向火山引擎发真实请求；真实链路只来自 Implementation Notes 自述，未作为本轮判定依据。另外用本机临时 key 值扫描：`git ls-files` 全部跟踪文件中真实 key 0 命中、`dist/client` 无 `VOLC_TTS`/`volces` 标记，`.env` 不在跟踪列表（`.gitignore:24`）。测试里的 key 全是假值。
- **额外动态验证（临时脚本，不改仓库）**：
  - 起本机 `127.0.0.1` HTTP server，`timeoutMs: 200`、读完 1 个 audio 分片后服务端挂住不结束：真实 `fetch` 的响应体 `reader.read()` 被 `AbortSignal.timeout` 打断，`synthesizeSeedTts` 返回 `{ok:false,code:'TTS_TIMEOUT'}`（约 209ms）—— RFC §5「包含读体时被中断」成立。
  - 单 chunk 内 4 个 JSONL 事件且末尾无换行符：`synthesizeSeedTts` 返回 `ok:true`，字节 `[1,2,3,4]` —— RFC §5「一个 chunk 多个事件」与「流结束空缓冲残行也要解析」成立。
- **探针后复跑（环境变慢，如实记录）**：`git status --porcelain` 为空后复跑 `pnpm test`，`unit+client` 通过（退出 0 后才进入 meta），meta 9 文件中 `tests/meta/voice-pack-import.test.ts` 1 条 RFC-029 导入器用例以 `spawnSync python3 ETIMEDOUT` 超时，49/50 passed，整套耗时 991s（首轮仅 57s）。同一时段单独复跑 `vitest run --project unit --project client --maxWorkers=2` 也出现 2 failed / 1340 passed / 968s（首轮 24s），输出只保留到汇总行、未留住这两条的名字。失败与 16 分钟级耗时同时出现、无代码 diff、探针逐字节 SHA-256 恢复，判为宿主机负载超时；以稍早完整通过的 135/1342 + 9/50 为准，没有发现与 RFC-030 有关的断言失败。

### 2. Product Type 与检查范围

`PRD.md` 的 Product Type 为 **game（主）+ web app（交付形态）**。RFC-030 只改服务端 TTS provider/配置/测试与文档，**不改**核心循环、事件、状态机、UI、投影、客户端请求契约，故核心玩法与响应式/无障碍/浏览器专项检查为 **N/A**；按 service/API 侧检查：协议契约、配置选择与降级、流解析、超时/错误分类、缓存、密钥隔离与需求追溯。PRD 显式列出的平台认证、帧预算、手柄、存档版本化、账号、按资源授权、SEO/离线与多端同步继续跳过。

### 3. 逐条验收标准（会红 / 不会红）

| AC | 结论 | 会红的行为与证据 |
|---|---|---|
| 1 默认云端 / provider 选择 | **PASS** | `tests/server/voice-tts.test.ts:172-201` 断言 key 默认 volc（即使旧 `HOWL_TTS_URL` 在）、显式 local、无 key 旧 URL/ENABLED=1 仍 local、ENABLED=0 全关、显式 volc 无 key → null；`:203-228` 断言有 key+旧 URL 时只打云端 URL；`tests/server/voice-synth-route.test.ts:193` 断言 `voiceTts:true`。**M1**（有 key 时旧 URL 抢回 local）→ `4 failed / 26 passed (30)`；**M2**（删掉显式 local 分支）→ `2 failed / 28 passed`。 |
| 2 官方请求契约 | **PASS** | `tests/server/voice-seed-tts.test.ts:69-99` 断言 URL、`X-Api-Key`、`content-type`、body 严格五字段/`output_format`/`enable_subtitle:false`；`:101-116` 断言 `VOLC_TTS_MODEL` 覆盖与空 instruction 也传 `[""]`。**M3**（`bit_rate` 64000→128000）→ `1 failed / 29 passed`；**M4**（`X-Api-Key` 换 `Authorization: Bearer`）→ `1 failed / 29 passed`；AC2 的两项 key 不在 URL/body 断言在 `:91-92`。路径编码的测试缺口见 N1（**D1 绿**）。 |
| 3 JSONL 流式拼接 | **PASS** | `tests/server/voice-seed-tts.test.ts:69-99` 用 7 字节 chunk 拆分（含多字节 `ready` 行）、`ready`/`alignment` 忽略、两片 audio 解码后 `[0,1,2,3,4]`、`contentType === 'audio/mpeg'`；`tests/server/voice-synth-route.test.ts:180-204` 的整块字符串 Response 覆盖「一个 chunk 多行」。**M5**（只留最后一片）→ `1 failed / 29 passed`；**M6**（不再要求 `final`）→ 缺 final 用例 `1 failed / 29 passed`；**D2**（每 chunk 只处理一行）→ route 用例 `1 failed / 29 passed`（证明多行有锁）。无换行尾行的测试缺口见 N2（**D3 绿**，本轮手工动态验证通过）。 |
| 4 错误 / 超时 / 503 | **PASS** | `tests/server/voice-seed-tts.test.ts:124-137` 五类 `TTS_ERROR`（error 事件、坏 JSON、非法 base64、缺 final、空音频）、`:139-158` 非 2xx→TTS_ERROR 且不回传体 / 网络错→TTS_UNAVAILABLE、`:160-176` AbortSignal 超时→TTS_TIMEOUT、`:178-197` 缺 key/声线不发 fetch；`tests/server/voice-synth-route.test.ts:220-244` 云端超时 503 `TTS_TIMEOUT` 不泄 key；既有 `tests/client/voice-stage.test.tsx:440` 覆盖 503→浏览器语音回退，`tests/server/voice-pack-route.test.ts:336-369` 覆盖 sidecar 失败不改 state/events。**M7**（去掉 TimeoutError/AbortError 分类）→ `2 failed / 28 passed`。读体超时无自动锁见 N5。 |
| 5 缓存 | **PASS** | `tests/server/voice-seed-tts.test.ts:201-243` 同请求第二次不再 fetch、换 instruction/text/provider 会重新 fetch、失败不缓存；`tests/server/voice-synth-route.test.ts:192-204` 路由命中缓存。**M8**（缓存键去掉 provider/model/声线，仅请求三元组）→ `1 failed / 29 passed`。`TEST-STRATEGY` 行 5 承诺的「缓存仍最多 64 条」没有测试（**D5 绿**，见 N3）。 |
| 6 安全 / key 隔离 | **PASS** | `tests/server/voice-seed-tts.test.ts:91-92,148,245-256`：key 不在 URL/body、结果 JSON 无 key、非 2xx 不回传 body、`console.error/log` 未调用；`tests/security/voice-isolation.test.ts:15,29-30` 扫 shared/client 无 `VOLC_TTS` 与 volces 域名；`tests/meta/build.test.ts:45-64` 扫 `dist/client` 无 `VOLC_TTS_API_KEY` / 域名。**M9**（网络错消息拼入 apiKey）→ `1 failed / 29 passed`；本轮跟踪文件/dist 真实 key 扫描 0 命中。缓存键含 key 的断言缺口见 N4（**D4 绿**）。 |
| 7 声线选择与映射缺口 | **PASS（仅本轮缩放口径）** | `tests/server/voice-seed-tts.test.ts:258-280` 断言 `SEED_TTS_VOICE_MAP` 当前为空、20 个 vpack 都回退同一 `VOLC_TTS_VOICE_ID`、注入映射优先、两者皆缺 → `TTS_UNAVAILABLE` 且不发 fetch（`:178-197`）；vpack 抽样仍由 RFC-029 的既有测试覆盖。**M10**（映射命中不生效）→ `1 failed / 29 passed`。**当前 20 条映射为空，全部 vpack 同一云端声线，F65 AC2 未验收；不得当成 20 条声线完成。** 详见下节。 |
| 8 本地 fallback 不回归 | **PASS** | `tests/server/voice-tts.test.ts:92-169` 旧 sidecar 请求、`audio/wav`、旧缓存、超时/失败码、ENABLED 语义全部仍跑；`tests/server/voice-synth-route.test.ts:72-163`、`tests/server/voice-pack-route.test.ts`（vpack/12 档案）凡本地用例显式 `HOWL_TTS_PROVIDER=local`（`voice-pack-route.test.ts:105-110`）；云端默认下不请求本地 sidecar 由 `voice-tts.test.ts:203` 与 route 用例断言。**M11**（本地 body 只发 text）→ `4 failed / 34 passed (38)`（含 `voice-pack-route`）。全量套件通过表明旧 12 档案与可见性测试未回归。 |
| 9 文档与状态同步 | **PASS** | 逐文件核对 PRD FR-44/49/50 + D55/D57/D58（v0.13）、FEATURES F65 + F60 AC5（v1.7）、RULES SEC-8 + RUL-24（v1.16）、RFC-027 / RFC-029、`RFCS.md` §8.138、TEST-STRATEGY v1.47 的 `## RFC-030` 9 行均写云端口径并显式写「20 条映射未完成 / F65 AC2 未验收」；`.env.example` 与 `services/voice/README.md` 同步。实现提交 `1578ffd` 未改 `reviews/`（`git show --name-only` 无 reviews）；`trace-check` 0 fail。本评审随后把该 warning 消掉。 |

**关于 F65 AC2 缺口是否阻塞 RFC-030 的 Reviewed**：**不阻塞 RFC-030 本身，也不能因此说 F65 已通过。** 依据权威顺序 PRD D58（「20 条映射未提供是已知缺口，不能假称 F65 AC2 已验收」）→ FEATURES F65 AC2 注 → RULES RUL-24 括注 → RFC-030 §7/AC7（把本轮验收缩到「可注入映射优先 + 未映射回退 `VOLC_TTS_VOICE_ID` + 缺口显式」）。CR-025 已接受该范围变更。RFC-030 的 9 条 AC 全部满足，故 `Reviewed`；但 **F65 AC2 仍是不合格项，后续要补 20 条 Seed 官方声线 ID 映射与「8 席互异」断言，不能把 「RFC-030 Reviewed」写成「F65 全部 AC 通过」**。这不是重开已说明的缺口，而是明确它留在 F65 层、不随本 RFC 收口而消失。

### 4. 评审维度

#### 4.1 RFC Adherence — **PASS**

9 条 AC 均有实现与可执行断言（见 §3）；无范围外功能：未改 `src/engine/` / `src/shared/` / `src/client/` / 事件、未新增端点/依赖（package.json 不在 diff），未改 `voiceSynthesisRequest` 可见性、`voiceDirection`、vpack 抽样与 12 档案兼容路径。Implementation Notes 没有未登记的偏差。`SEED_TTS_VOICE_MAP` 的空表 + TODO 与 RFC §7 一致；F65 AC2 的已知缺口按原文保留。

#### 4.2 RULES Compliance — **PASS（非阻塞测试缺口见 N1–N5）**

- **ARCH-1 / ARCH-9 / SEC-5 / RUL-21**：引擎、shared、client 零 diff；路由仍只接受 `{seq}`、鉴权/可见性/400/403/404 不变，只把服务端事件文本交给合成；音频不进事件流/状态/LLM/客户端。
- **SEC-1 / SEC-2 / SEC-8 / RUL-24**：key 只在服务端 env→`X-Api-Key`；不进 URL/body/缓存键（代码核对）/结果 message/日志；非 2xx 不读 body，`error` 事件 message 不回传；client/shared/dist 无标记。新代码无新增依赖、无新增日志。参考音频/转写/清单不上传云端，云端只收 text/voiceId/instruction。
- **TEST-1 / TEST-2 / TEST-5 / DOC-1 / DOC-2**：AC 对应测试存在；typecheck/lint/format/test 通过（e2e 环境异常见 §1）；STYLE-6 下 `volc-tts.ts` 212 行、`tts.ts` 161 行都 <400；RFC-030 正文与文档同步。
- 规则总数/计数未被本 RFC 改乱：RULES 头部仍为 SEC 8 / RUL 24 / 合计 90，`trace-check` 0 fail。

#### 4.3 Security — **PASS**

- 只从服务端 env 读 `VOLC_TTS_API_KEY`，仅放请求头 `X-Api-Key`；URL 只用 `encodeURIComponent(voiceId)`（voiceId 来自静态映射/`VOLC_TTS_VOICE_ID`，不是用户输入）；body 严格五字段。
- 失败路径统一固定中文消息；不把上游 error 事件 message、非 2xx 响应体或异常细节回传（M9 证明有锁）；路由继续 503 + `{error}` 让客户端走既有浏览器语音→off。
- 客户端/共享/构建物扫描有牙（测试本身在套件中）；本地真实 `.env` key 不在被跟踪文件或 `dist/client`。未发现 XSS/注入/授权面变化：无新增 HTTP 端点，路由可见性校验未改。

#### 4.4 Performance — **PASS（附 1 条非阻塞建议 N6）**

- 逐块 `reader.read()` + `TextDecoder(stream:true)` + 行缓冲，不把整条流 `text()`；按到达顺序拼接，无重复解码/额外网络。
- 缓存按 provider/model/解析后声线/voiceId/instruction/text 分键；失败不入缓存；64 条上限仍在源码。预算只发一次整句 HTTP 请求。
- N6：早失败（坏 JSON / error 事件）时 `finally` 只 `reader.releaseLock()` 而不 `cancel()`，真实响应体可能继续被下载占用连接；建议 `await reader.cancel()`。非 AC 要求，不阻塞。

#### 4.5 Maintainability — **NEEDS WORK（非阻塞）**

- 职责清晰：`volc-tts.ts` 负责协议/流，`tts.ts` 负责 provider 选择/缓存/本地 fallback；`TtsRequest`/`TtsResult`/`VoiceTtsCache` 形状未变；注释/常量命名清楚；新增测试集中在 `voice-seed-tts.test.ts`（13 条）。
- 问题集中在**测试没有钉住若干 RFC 明文分支**（N1–N5），以及 `reader.cancel()`（N6）。都可通过补测试/一行改动解决，不影响已实现的正确行为。

### 5. 变异探针与恢复

方法：临时 Python 脚本对目标文件做**唯一锚点计数 == 1** 的字符串替换（替换前断言、改动后断言 SHA-256 变化），跑 `pnpm exec vitest run --project unit <4 个目标测试文件> --maxWorkers=2`（30 条；M11 另加 `voice-pack-route.test.ts` 共 38 条），`finally` 写回原字节并比对 SHA-256。**所有探针已恢复，`git status --porcelain` 为空，无 commit。** 恢复后复跑见 §1（无 RFC-030 相关失败；环境超时如实记录）。

| ID | AC | 注入 | 定向结果 |
|---|---|---|---|
| M1 | AC1 | 只在无旧 `HOWL_TTS_URL` 时才有 key 默认 volc | **4 failed / 26 passed (30)** |
| M2 | AC1 | 删掉显式 `local` 分支 | **2 failed / 28 passed** |
| M3 | AC2 | `bit_rate` 64000 → 128000 | **1 failed / 29 passed** |
| M4 | AC2 | `X-Api-Key` 换 `Authorization: Bearer` | **1 failed / 29 passed** |
| M5 | AC3 | 只保留最后一片 audio | **1 failed / 29 passed** |
| M6 | AC3 | 不再要求收到 `final` | **1 failed / 29 passed** |
| M7 | AC4 | 不再把 TimeoutError/AbortError 归为 `TTS_TIMEOUT` | **2 failed / 28 passed** |
| M8 | AC5 | 缓存键去掉 provider/model/声线，只剩请求三元组 | **1 failed / 29 passed** |
| M9 | AC6 | 网络错 message 拼入 apiKey | **1 failed / 29 passed** |
| M10 | AC7 | 映射命中被禁用，永远回退 | **1 failed / 29 passed** |
| M11 | AC8 | 本地 sidecar body 只发 `{text}` | **4 failed / 34 passed (38)**（含 voice-pack-route） |
| D1 | AC2 诊断 | 去掉 URL 的 `encodeURIComponent` | **30 passed — 未被检出（N1）** |
| D2 | AC3 诊断 | 每个 chunk 只处理一行 | **1 failed / 29 passed**（route 用例的多行 Response 抓到，有锁） |
| D3 | AC3 诊断 | 删掉末尾无换行残行的解析 | **30 passed — 未被检出（N2）** |
| D4 | AC6 诊断 | 云端缓存键加入 apiKey | **30 passed — 未被检出（N4）** |
| D5 | AC5 诊断 | 去掉 64 条缓存淘汰 | **30 passed — 未被检出（N3）** |

（D1–D5 是「如果删掉/破坏该要求，测试会不会红」的诊断；D1/D3/D4/D5 绿说明这几条明文分支当前**没有**回归锁，但代码实现本身经读码与动态验证正确。）

### 6. 非阻塞问题与改进建议

- **N1（AC2 测试缺口 / 名不副实）**：`tests/server/voice-seed-tts.test.ts:101-116` 的用例名写「voice_id 做路径编码」，但只断言 `resolveSeedTtsVoiceId(...)` 返回原字符串 `'voice/with space'`，没有走 `synthesizeSeedTts` 看 URL 变成了 `voice%2Fwith%20space`。**D1** 删掉 `encodeURIComponent` 后 30/30 仍绿。建议补一条 fake fetch 用例（map 入 `voice/with space`，断言 URL 中为 `%2F`/`%20`），让这条有牙。
- **N2（AC3 明文分支无锁）**：RFC §5「流结束空缓冲若还有非空行也要解析」没有用例（`jsonlStream` 永远补 `\n`）。**D3** 删掉该分支后 30/30 仍绿；本轮手工单 chunk 无尾换行探针确认实现正确。建议加一条不补尾换行的成功用例。
- **N3（AC5 测试计划未落地）**：`TEST-STRATEGY.md` 行 5 写了「缓存仍最多 64 条」，仓库无对应测试（`TTS_CACHE_LIMIT` 只出现于 `tts.ts`）。**D5** 去掉淘汰逻辑后 30/30 仍绿。建议填 65 个不同 key 断言最早一条被驱逐。该行为在 RFC-027 前已存在，非本次引入。
- **N4（AC6 安全断言缺口）**：没有断言缓存键不含 `VOLC_TTS_API_KEY`；**D4** 把 key 塞进云端缓存键后 30/30 仍绿。另 `tests/server/voice-seed-tts.test.ts:246-255` 只 spy 了 `console.error/log`，`console.warn/info` 未覆盖。建议用可注入的记录型 `VoiceTtsCache` 捕获 `set(key)` 断言含字段但不含 key，并把 console spy 扩到全部方法。
- **N5（AC4 读体超时的自动锁缺失）**：唯一超时用例是 fetch 在拿到响应前就 reject（`:160-176`），没有「已收到 200/部分 JSONL、`reader.read()` 被 AbortSignal 打断」的用例。本轮本机 HTTP 动态探针确认现有实现会 `TTS_TIMEOUT`（~209ms）；建议用 stalled body + 信号 abort 的 fake fetch 锁住。
- **N6（资源释放小建议）**：`readSeedTtsAudioStream` 早失败时只 `reader.releaseLock()`，未 `cancel()` 底层 body；建议在 `finally` 里 `await reader.cancel()`（或失败分支），避免把未消费的响应连接挂到自然结束。非 RFC 要求、非阻塞。
- **环境备注**：见 §1 的 e2e 两次失败与探针后 16 分钟级慢跑；与 `13088c0..1578ffd` 无 `src/client`/e2e/引擎 diff、无代码改动恢复证据一致。建议 lead 合并前在较空闲的机器上重跑全套 `pnpm test`/`pnpm test:e2e` 留一份干净记录。

### 7. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：RFC-030 的默认云端 Seed TTS 3.0 provider、官方 `X-Api-Key`/严格 body 契约、分块 JSONL→按序 base64 拼接→`audio/mpeg`、错误/超时→503、按 provider 分键的缓存、key 隔离与本地 fallback 均有实现和会打红的测试（M1–M11）；9 条 AC 按 CR-025 的缩放口径通过。**F65 AC2 的 20 条 vpack→Seed 映射缺口仍开放（单声线兜底），不计入本轮 Reviewed 的通过范围，必须继续按未验收追踪**；另有 4 处明文分支缺回归锁（N1–N4）和 1 处读体超时无自动锁（N5），均非阻塞。
- **Blocking Issues**：**无**。
- **Improvement Suggestions**：补 N1 路径编码、N2 无尾换行残行、N3 64 条缓存上限、N4 缓存键无 key（及 console 全 spy）、N5 读体超时用例；失败分支 `reader.cancel()`（N6）；空闲时复跑 e2e/全量 test。
- **状态**：**RFC-030 → `Reviewed`（仅 RFC-030 的 9 条 AC；F65 AC2 互异声线仍未验收，不因 Reviewed 关闭）**。按 skill 要求：`FEATURES.md` 没有 Status 列，不改；本评审只新增 `reviews/REVIEW-RFC-030.md`、把 RFC-030 文件状态与 `RFCS.md` 状态改为 Reviewed，并登记 §8.139 与本轮变更历史行。

## Round 2 -- 2026-12-18

- **评审对象**：HEAD `6f35b29`（父 `62b53b8`），CR-025 §9 后续：`SEED_TTS_VOICE_MAP` 填入 10 条 Seed TTS 3.0 复刻声线，云端改 10 抽 8
- **复核范围**：只复核 `62b53b8..6f35b29` 的 delta（10 条映射、`SEED_TTS_MAPPED_VOICE_IDS`、`availableIds` 可选池、云端路由接线、测试与文档同步）；Round 1 已通过的 AC1 / AC3 / AC4 / AC5 / AC6 与旧非阻塞 N1–N6 不重查
- **评审方式**：全新上下文；只凭仓库文件并实跑；全量门禁 + 变异探针（唯一锚点断言、逐字节 SHA-256 恢复）；未改实现、未 commit
- **最终结论**：**Reviewed**（无阻塞；F65 AC2 的原映射缺口在 CR-025 §9 新口径下关闭）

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

- 探针全部恢复后再次 `pnpm test`：135 files / 1345 tests + 9 files / 50 tests 全绿；恢复后的 `src/server/routes/games.ts` / `voice-pack.ts` / `volc-tts.ts` SHA-256 分别为 `56a3524e…` / `a31c213e…` / `fd292bc2…`，`git status --porcelain` 为空。随后重跑 e2e 23 passed（4.7m）。
- 首轮基线 135 / 1342；本轮 delta 净增 3 tests 到 135 / 1345，与 `RFC-030` §12 与 `RFCS.md` v2.262 的记录一致。`trace-check` 14 warning 均为既有跨 RFC 拆分 / F45 延后告警，0 fail。
- 未重跑真实 API；本轮只读 `.env` 是否存在（被 gitignore）、未读/未输出其 key。文档里的真实 API 冒烟按下面 §4.5 只作证据。

### 2. Product Type 与范围

`PRD.md` 的 Product Type 仍为 **game（主）+ web app（交付形态）**。delta 只改服务端声线映射/选择、路由接线与测试、文档；不改客户端、引擎、状态机、HTTP 请求体或 UI，玩法与响应式/无障碍专项为 **N/A**。本轮按 service/voice 路径检查：映射正确性、10 抽 8 的确定性/边界、本地 fallback 回归、key/隔离与文档一致性。

### 3. 逐条 AC 复核（仅 delta 触及的 AC）

| AC | 结论 | 会红的证据 |
|---|---|---|
| 2 官方契约（URL 的 voice 改为映射后的 `S_`） | **PASS** | `tests/server/voice-seed-tts.test.ts:89` 改为期望 `SEED_TTS_VOICE_MAP['vpack-01']`；`voice-tts.test.ts:226` 期望 `S_ZWdFHLzo2`；`voice-synth-route.test.ts:224-227` 期望本席位映射值。**P2**（vpack-02 映射成与 vpack-01 相同的 `S_`）→ **2 failed / 13 passed**，URL 断言与映射互异一起锁。 |
| 7 声线选择：10 条已映射声线，10 抽 8 | **PASS** | 精确映射/列表/互异：`voice-seed-tts.test.ts:292`；60 个 gameId 的 8 席互异、映射后 8 个 `S_` 互异、同局稳定、跨局可换：`:321`；本地 20 条：`:359`；真实云端路由 8 席：`voice-pack-route.test.ts:379`。**P1–P5** 都打红（见 §5）。 |
| 8 本地 fallback 不回归 | **PASS** | 全量 135/1345 含旧 local sidecar / `audio/wav` / 12 档案 / 可见性与回退测试；旧 12 档案 `voice-profiles.test.ts` 全绿；**P6**（把 10 条池误用于 local）→ `voice-pack-route.test.ts` **3 failed / 6 passed**。 |
| 9 文档与状态同步 | **PASS** | 版本与数字逐项核对见 §4.4；`trace-check` 0 FAIL / 14 WARN；旧「未完成」残留均为带日期的历史记录并标已关闭。 |

AC1 / AC3 / AC4 / AC5 / AC6 的 provider 选择、JSONL 协议、错误/超时、缓存路径未改，沿用 Round 1 已通过结论；delta 仍通过 `voice-isolation` / `build` 的共享/客户端标记扫描。`FEATURES.md` 没有 Status 列，不改。

### 4. 四个判断

#### 4.1 新映射 + 10 抽 8 是否解决 F65 AC2 — **是（按 CR-025 §9 的新口径）**

- 权威链一致：`PRD.md` v0.14 的 FR-49 / FR-50 / D59（10 条已复刻声线、每局 10 抽 8、不抽 11..20、本地 fallback 20 抽 8）→ `FEATURES.md:111` F65 AC2 / AC4 → `RULES.md:250` RUL-24 → RFC-030 §9 AC7 → RFC-029 §8 AC5/AC7 补注。此前「20 条映射未完成、`VOLC_TTS_VOICE_ID` 单声线兜底」的 F65 AC2 缺口，按用户 2026-12-18 决定改为 10 条池后关闭；不是宣称已经做了 20 条全映射。
- `src/server/voice/volc-tts.ts:27-53`：`SEED_TTS_MAPPED_VOICE_IDS` 恰为 `vpack-01`…`vpack-10`；`SEED_TTS_VOICE_MAP` 恰为 10 条互异 `S_` 复刻声线。值与 `/tmp/voice-clone-map.json` 的 10 项逐字一致（本轮只读比对）。
- `src/server/voice/voice-pack.ts:372-395`：`voiceAssignmentsForGame(pack, state, availableIds?)` 先过滤出包内 ID 并去重，池不足 `min(aiSeats, 8)` 抛错；`deterministicVoiceOrder` 仍是 gameId + 池顺序的确定性洗牌，8 位 `isPlayer === false` 的 AI 取前 8 条。
- `src/server/routes/games.ts:377-384`：仅 `resolveTtsProvider() === 'volc'` 时传 10 条池给 `voiceIdForSeatInGame`；本地 fallback 不传（`availableIds === undefined` → 20 条包）；`voiceProvider === null` 才 503，与旧 `isVoiceTtsConfigured()` 等价。
- 因此当前 F65 AC2 的每一条可观察要求都有实现：每局 8 个 AI 从 10 条已映射声线中不重复抽 8、映射后 8 个 `S_` 声线互异、同局固定、下一局可换、不抽 `vpack-11`…`vpack-20`、不以 `VOLC_TTS_VOICE_ID` 单声线兜底；本地 fallback 20 抽 8 与旧 12 档兼容保留。

#### 4.2 测试锁 — **有牙（并列出边界缺口）**

| 要求 | 现有测试 / 动态证据 | 反向探针结果 |
|---|---|---|
| 10 条映射精确且 10 个 `S_` 互异、列表与表一致 | `voice-seed-tts.test.ts:292` 精确 `toEqual` + 集合大小 10 + `^S_`；`SEED_TTS_MAPPED_VOICE_IDS` 与 `Object.keys` 相等 | **P2** 映射撞值 → 2 failed；**P3** 全席同声 → 5 failed |
| 云端 8 席 `vpack` 互异且都在 10 条内，映射后 8 个 `S_` 互异 | `voice-seed-tts.test.ts:321`（60 gameId）；`voice-pack-route.test.ts:379`（真实 8 席 URL） | **P1** 路由忽略池 → 2 failed；**P3** → 5 failed（3 files） |
| 同局固定（重复调用/克隆重建） | `voice-seed-tts.test.ts:344` 等值断言 | **P5** 混入 `Math.random()` → 5 failed（2 files） |
| 下一局可换（不要求必换） | `voice-seed-tts.test.ts:355` `patterns.size > 1`；RFC-029 Q-029-5 保留「不保证必换」 | **P4** 洗牌恒用固定 gameId → 1 failed |
| 无未映射回退 / 路由确实用 10 条池而非 20 条 | `voice-pack-route.test.ts:379` 逐条 URL 断言 `^S_`、属于映射值、非 `S_FALLBACK_SINGLE`，并挑了一个 20 条池会抽到未映射项的 gameId 作对照 | **P1** `selectableVoiceIds = undefined`（= 20 条池）→ 2 failed / 26 passed |
| 本地 fallback 仍 20 条抽 8 | `voice-seed-tts.test.ts:359`；既有 local 路由 / 12 档测试 | **P6** 把 10 条池也用于 local → `voice-pack-route.test.ts` 3 failed / 6 passed |
| 随机 / 安全边界 | 既有 AC6 源码扫描与身份/seed/persona 对调测试全绿；本轮动态探针：4500 个 playerSeat=1..9 × 500 布局全部 8 条互异且池内映射、玩家不分配；2000 gameId 的 10-pool 均为全排列、2000 个互异签名（相邻 0 相同）；`dist/client` / `src/client` / `src/shared` 无 `S_*` 映射或 `SEED_TTS_MAPPED_VOICE_IDS` 标记 | 既有测试加本轮动态探针覆盖；见下段 |

新增 `availableIds` 的防御分支（过滤非包内 ID、去重、池不足抛错）有实现但**无直接测试锁**：**D1** 删掉过滤+去重、**D2** 删掉池不足抛错后，3 个目标测试文件仍 28/28 全绿。这是非阻塞测试缺口（本轮动态探针确认当前实现会去重、过滤、对不足池抛 `voice assignment 越界`）；不改变 Reviewed 判断。

#### 4.3 旧声线 / 本地 fallback 是否仍过 — **是**

全量 `pnpm test` 135 / 1345 + 9 / 50 通过，e2e 23 passed，selfplay 1 局 exit 0；`voice-profiles.test.ts` 的 12 项/映射/`voiceDirection` 未变，`voice-pack-route.test.ts` 旧显式 local 用例全绿。**P6** 证明这些 local 用例确实锁住了「local 用 20 条池」：把云端 10 条池无条件下发会打红 3 条。旧 `voice-<persona>` 启动降级与无包上下文路径未改，仍由既有测试覆盖。

#### 4.4 文档数字 / 状态是否一致 — **一致（1 处旧措辞，非阻塞）**

| 核对项 | HEAD 证据 | 判定 |
|---|---|---|
| 版本头 | PRD v0.14、FEATURES v1.8、RULES v1.17、TEST-STRATEGY v1.48、RFCS v2.262；RFC-030 头部 `**Status**: Implemented`（本轮改 Reviewed） | ✅ |
| 映射表 | RFC-030 §7（`:167` 起）、PRD D59（`:378`）、CR-025 §9.1（`:226`）、`src/server/voice/volc-tts.ts:42`、`/tmp/voice-clone-map.json` 10 条逐字一致，值全为互异 `S_` | ✅ |
| 口径 | PRD FR-49/50、FEATURES F65 AC2/AC4、RUL-24、RFC-027/029/030 都写「云端 10 抽 8 / 本地 20 抽 8 / 不抽 11..20」；当前无仍生效的「映射未补齐 / 单声线兜底」表述 | ✅ |
| 计数 | TEST-STRATEGY 顶部 29 行求和实测 = 396 / 319 / 8（AC / 行 / 待补），与摘要一致；本轮只改 RFC-029 AC5/7 与 RFC-030 AC2/7/9 的行，数量不变 | ✅ |
| 测试 / 检查数 | `pnpm test` 实测 135 files / 1345 + 9 / 50；`trace-check` 实测 0 FAIL / 14 WARN；均与 RFC-030 §12 和 RFCS v2.262 一致 | ✅ |
| 文档同步清单 | RFC-030 §12 列出的 `.env.example`、`services/voice/README.md`、`changes/CHANGE-REQUEST-025.md` 均已改；`reviews/` 实现提交未改（本轮评审才追加） | ✅ |

非阻塞：RFC-029 `:416` 的 Q-029-3 仍写「有效包时全部替换为每局 20 抽 8」，未加「本地 fallback」限定；已有 Q-029-6 与 §1 的 2026-12-18 更新可消除歧义，建议同步，不影响本轮判定。`TEST-STRATEGY.md:863/879` 与 RFC-029 / RFC-030 历史补记里的「待 reviewer 按新口径复核」是上一时点的自述，RFCS.md 状态列已是唯一事实来源，建议下次文档同步顺手清掉（非阻塞）。

#### 4.5 真实 API 冒烟是否只作为证据 — **是**

RFC-030 §12（`:393`）明确标「非自动门禁、不输出 key」，只记录了 2026-12-18 一次 `vpack-02 → S_HDSEHLzo2` 的真实上游 HTTP 200 / `audio/mpeg` / 24621 bytes / 839ms；它没有替代任何测试结论（AC2 / AC7 仍由 fake fetch 的静态断言与变异探针证明），也未被写成 10 条声线全部做过真实请求。本轮没有读 `.env` key、未重跑真实 API，因此「10 条 `voice_clone` 全部成功」只有用户提供、文档记录与 `/tmp/voice-clone-map.json` 作为佐证；建议有余力时再对另外 9 个映射 ID 各做一条冒烟（非阻塞、非 AC 门槛）。

### 5. 变异探针与恢复

方法：临时 Python 脚本对目标文件做**唯一锚点计数 == 1** 的替换（替换前断言、写后 SHA-256 变化、`finally` 写回原字节并比对 SHA-256）；每步跑 `pnpm exec vitest run --project unit <目标文件> --maxWorkers=2`。全部探针已恢复、`git status --porcelain` 为空，无 commit。

| ID | 注入 | 定向结果 |
|---|---|---|
| P1 | `games.ts:378` 的 `selectableVoiceIds` 恒 `undefined`（云端退回 20 条池） | **2 failed / 26 passed（3 files）**：云端整路由 + synth route 都红 |
| P2 | `volc-tts.ts:44` 把 `vpack-02` 映射改成与 `vpack-01` 相同 | **2 failed / 13 passed**：精确映射/互异断言红 |
| P3 | `voice-pack.ts:391` `const voiceId = order[0]`（全席同声） | **5 failed / 26 passed（3 files）** |
| P4 | `voice-pack.ts:389` 洗牌 gameId 固定为 `fixed-game` | **1 failed / 14 passed**：跨局可换断言红 |
| P5 | `voice-pack.ts:389` gameId 混入 `Math.random()` | **5 failed / 17 passed（2 files）**：同局稳定与纯函数断言红 |
| P6 | `games.ts:378` 无条件用 10 条池（local 也缩小） | **3 failed / 6 passed**：`voice-pack-route.test.ts` 本地用例红 |
| D1 | `voice-pack.ts:381-387` 删 `availableIds` 的包内过滤与去重 | **28/28 全绿**（无直接测试锁，非阻塞） |
| D2 | `voice-pack.ts:388` 删池不足抛错 | **28/28 全绿**（无直接测试锁，非阻塞） |

### 6. 评审维度

- **RFC Adherence — PASS**：delta 的 AC2 / AC7 / AC8 / AC9 全过；F65 AC2 原缺口按 CR-025 §9 新口径关闭；未超出范围（没有新增依赖、端点、事件或客户端输入面）。
- **RULES Compliance — PASS**：RUL-24 / RUL-21 / SEC-8 / SEC-5 / ARCH-1 / ARCH-9 不变；`src/engine` / `src/shared` / `src/client` 无 diff；`trace-check` 0 FAIL。
- **Security — PASS**：映射只在服务端 `volc-tts.ts`；`src/shared`、`src/client`、`dist/client` 无 S_ 映射 / `SEED_TTS_MAPPED_VOICE_IDS` 标记（本轮 grep 0 命中）；key 仍只走 `X-Api-Key`，无新日志或错误面。
- **Performance — PASS**：抽样每次只是 10–20 条数组的确定性洗牌（O(池大小)）；无新增 I/O、缓存键仍含 voiceId/instruction/text；不引入每请求读盘。
- **Maintainability — PASS（非阻塞建议）**：映射、池、路由三层清晰且有精确测试；新增 `availableIds` 的过滤/去重/不足池分支无直接测试（D1/D2）；旧非阻塞 N1（提交的座位布局用例只用 playerSeat=1）仍存在（本轮动态探针已覆盖 1..9），不重开。

### 7. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：门禁全绿（typecheck / lint / format:check / build exit 0；135 / 1345 + 9 / 50；e2e 23 passed；selfplay 1 局；trace-check 0 FAIL / 14 WARN）。`6f35b29` 把 10 条复刻 Seed 声线填表并新增云端 10 条池，路由仅在 `volc` 时把池传入同一个确定性抽样函数；8 席互异、同局固定、跨局可换、不落未映射兜底、本地仍 20 抽 8 都有会打红的测试（P1–P6）；Round 1 的 F65 AC2 缺口按 CR-025 §9 新口径关闭。真实 API 冒烟只作为证据，不替代门禁。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：为 `availableIds` 的过滤/去重/池不足抛错补直接单测（D1 / D2）；有空时对另外 9 个已映射 Seed 声线各做一次真实 API 冒烟并只记作证据；同步 RFC-029 Q-029-3 的「20 抽 8」措辞；旧 N1（playerSeat 仅 1）可随下次测试加强一并补 1..9。
- **状态**：RFC-030 → **Reviewed**。

## Round 3 -- 2026-12-18

**范围**：仅复核 CR-027（`1ae00e6^..1ae00e6`）的窄 delta——10 条 Seed 声线从源码 `SEED_TTS_VOICE_MAP` 迁到 `VOLC_TTS_VOICE_IDS`，以及与失败语义、路由接线、测试、`.env.example`、文档同步有关的改动。Round 1–2 的流式解析、官方请求契约、缓存、本地 fallback 与旧验收不重审；旧 Round 的结论只适用于当时规格，**不作为本轮 env 配置验收的证据**。评审时 HEAD `1ae00e6`，初始工作树 clean。

**本轮实跑门禁**：`pnpm typecheck`、`pnpm lint`、`pnpm format:check` 均 exit 0；`pnpm test` → unit+client **138 files / 1378 tests passed**、meta **9 files / 50 tests passed**（含 build / lint / format / commands）；定向 `voice-seed-tts`、`voice-tts`、`voice-synth-route`、`voice-postmortem-route`、`voice-pack-route` **5 files / 55 tests passed**；定向 Chromium e2e（postmortem / voice / voice-tts）**3 passed（41.7s）**；`trace-check.py` **0 failure / 15 warning**（均为既有拆分 / defer 告警）。

### 1. RFC Adherence — PASS

- `src/server/voice/volc-tts.ts:54-79` 的 `volcTtsVoiceConfig` / `volcTtsVoiceMap` / `volcTtsVoicePool` 按 `vpack-01`…`vpack-10` 顺序解析去掉两端空白的 10 项；缺省 / 纯空白 → `missing`、9 或 11 项 → `count`、空项 → `empty`、重复 → `duplicate`，四种失败均返回 `null`，没有默认表。`volc-tts.ts:96-105` 只对未映射 voiceId 才用 `VOLC_TTS_VOICE_ID`；逻辑池内的 `vpack-01`…`vpack-10` 在 map 非法时返回 `undefined`，不落单声线。
- 失败链不是只靠文案：`tts.ts:76-80` 让 `isVoiceTtsConfigured` 在 volc 且 map 非法时为 false；`tts.ts:150-152` 与 `volc-tts.ts:233-239` 在取缓存 / 发 fetch 之前返回 `TTS_UNAVAILABLE`；`routes/games.ts:383-407` 的 `/voice/synthesize` 在 volc pool 为空时直接 503，`routes/games.ts:462-480` 的 `/voice/postmortem` 把 `voicePool` 的 null 转成 503 `TTS_UNAVAILABLE`。两种失败都没有 fetch、没有以 `VOLC_TTS_VOICE_ID` 填八席。
- 合法 env 的接线保持同一条路：`routes/games.ts:383-391` 只把 `volcTtsVoicePool()` 交给 `voiceIdForSeatInGame`，`postmortem.ts:62-67` 同样把 env 解析池交给 `voiceIdForSeatInGame`，随后仍由 `resolveSeedTtsVoiceId` 映射到同顺序的 env 值。合法时云端仍是 10 抽 8，本地不传池仍是 20 抽 8，未引入新的抽样身份输入。
- 测试锁有牙：`voice-seed-tts.test.ts:287-331,333-365` 覆盖顺序 / trim / 六种解析失败，`:367-395` 覆盖配置非法时 `isVoiceTtsConfigured=false`、`synthesizeVoice` 失败且 0 fetch，`:397-447` 覆盖云端 8 席互异 / 稳定 / 跨局可换与本地 20 抽 8；`voice-tts.test.ts:202-237`、`voice-synth-route.test.ts:265-297`、`voice-postmortem-route.test.ts:360-380` 锁了配置路由与 `voiceTts=false`。测试只用 10 个互异 `S_TEST_*` fixture 显式注入 env。
- `.env.example:6-88` 与代码默认值逐项对过：LLM model `deepseek-flash` / timeout 30000 / retries 1 / max output 20480，狼聊 100000 / 狼票 20000 / 其余含警长九项及 last-words 120000，TTS timeout 30000，PORT 3000，`HOWL_WOLF_READY_MS=5000` / `HOWL_WOLF_VOTE_DELAY_MS=0`，`HOWL_DIAGNOSTICS` 注释也与 `llm/config.ts:20-28`、`phase-timers.ts:31-51`、`tts.ts:50,158`、`index.ts:17`、`game-loop.ts:31-32,85`、`diagnostics.ts:19-21` 一致。`:52-60` 只给 `S_YOUR_VOICE_*` 占位并明说不要提交 `.env`，没有鼓励把真实值入库。
- 动态扫描（按旧源码的 10 个值比对，不打印值）：`src/`、`tests/`、`.env.example`、构建后的 `dist/` **0 命中**；本机 gitignored `.env` 存在 10 个互异值且顺序与旧表一致，`git ls-files .env` 为空。默认运行路径不再含真实 `S_` 字面量。历史文档中保留的旧值及措辞问题见非阻塞 N-R3-2。

### 2. RULES Compliance — PASS

改动只在服务端 voice / route 与测试：没有改 `src/engine/`、事件流、`GameState`、投影、`src/shared/` 或客户端，ARCH-1 / ARCH-9 / SEC-5 不变；RUL-21 的音频不写状态、RUL-24 的「云端 10 条互异、本地 20 条、抽样不读隐藏身份」均保持。`SEC-8` 的 key 边界与脱敏路径未改；`trace-check.py` 0 FAIL。文档侧的 PRD D61、FEATURES F65 AC2、RULES RUL-24、TEST-STRATEGY v1.50、三份 RFC 新补记与 CR-027 的 env 10 抽 8 / 配置非法回退口径一致；实施提交的旧状态 `Spec changed` 只描述评审前时点。

### 3. Security — PASS

`VOLC_TTS_API_KEY` 仍只从服务端 env 读、只走 `X-Api-Key`；新增错误只回固定 `TTS_UNAVAILABLE`，不携带声线列表、数量、重复值或 key；解析函数不日志、不 fetch。真实值只在本机 `.env` 且不入库；`src/shared` / `src/client` / `dist/client` 没有 `VOLC_TTS_*` 标记（既有安全测试仍绿）。本机 `.env` 的现有 10 项未被测试或路由回显。

### 4. Performance — PASS

每个请求仅多次做固定 10 项的 split / trim / Set 检查，O(10)，无新增网络或磁盘 I/O；缓存 key 仍含 provider / model / 解析后 Seed 声线 / voiceId / instruction / text，map 非法时在缓存查询前退出，不能命中旧单声线缓存。合法 env 的 10 抽 8 不增加状态或额外 fetch。

### 5. Maintainability — PASS（非阻塞测试 / 文档建议）

解析 / 映射 / 池分 helper，失败 reason 和调用方 null 语义清楚，测试夹具集中，路由与 postmortem 的接线可读。核心 10 项互异、顺序、trim、缺省 / 9 / 11 / 空项 / 重复、无单声线兜底均有测试并以探针确认会红；仍有两个非阻塞小缺口（见下），不动摇本轮结论。

### 6. 反向探针与恢复

方法：对唯一锚点做单文件替换，写后确认 SHA-256 变化，运行上述 5 个定向测试文件，`finally` 写回原始字节并核对 SHA-256；全部恢复后 `git status --porcelain` 为空，定向 **55/55** 复跑通过，无 `git commit`。

| ID | 注入 | 定向结果 |
|---|---|---|
| P1 | 删掉数量校验 | **4 failed / 51 passed** |
| P2 | 删掉空项校验 | **1 failed / 54 passed** |
| P3 | 删掉重复校验 | **5 failed / 50 passed** |
| P4 | 反转 env 顺序映射 | **9 failed / 46 passed** |
| P5 | 允许逻辑池 vpack 在 map 非法时回落单声线 | **6 failed / 49 passed** |
| P6 | `isVoiceTtsConfigured` 忽略 env map | **4 failed / 51 passed** |
| P7 | `/voice/synthesize` 忽略 env 10 条池 | **2 failed / 53 passed** |
| P8 | `/voice/postmortem` 不传 env pool | **4 failed / 51 passed** |
| P9 | postmortem 映射丢弃传入的 env pool | **4 failed / 51 passed** |
| P10 | map 非法时把所有 vpack 映成同一个 `VOLC_TTS_VOICE_ID` | **9 failed / 26 passed**（3 files / 35 tests） |

诊断 **D1（不阻塞）**：把重复检查改成按未 trim 的原始项比较后，55/55 仍绿——当前只有「完全相同的重复值」用例，缺少「同一值只差两端空白」的重复锁；实现本身在 `parts = raw.split(',').map(trim)` 之后检查，行为正确。另有只读探针：非法 env + 未映射 `voice-careful` 经 `synthesizeVoice` 仍返回 `TTS_UNAVAILABLE`、`calls=0`（虽然解析 helper 单独调用仍可返回 `VOLC_TTS_VOICE_ID`），证明 route 之外的最后一道防线也有效。

### 7. 非阻塞问题与改进建议

- **N-R3-1（测试边界）**：补一条 `VOLC_TTS_VOICE_IDS` 含「去空白后重复」的用例，锁住 `duplicate` 判定在 trim 之后；D1 显示当前测试集未锁此边界。
- **N-R3-2（文档措辞）**：`.env.example:1` 与新 PRD D61 的「真实声线 ID 都不进仓库」是绝对表述，但入库的 `PRD.md` D59 旧决策、RFC-030 旧 Implementation Notes 与旧 Round 评审仍含历史 10 个值（本轮新增/运行路径没有新增字面量，源码/测试/示例/dist 扫描均为 0）。建议后续 docs / CR 收口把措辞限定为「本次源码与示例不落真实值；历史决策记录保留不改」，不要把「历史文件」误称已清除。
- **非阻塞时点措辞**：RFC / TEST-STRATEGY / CR 里「待 reviewer」「`Spec changed`」是评审前快照，本轮不改历史正文；以 `RFCS.md` 状态列为唯一事实来源。
- **Open conflicts**：无新增冲突。

### 8. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-027 的 env 声线配置实现符合更新后的 RFC-030：10 项严格解析、失败明确、mapped vpack 不回落单声线、合法时仍 10 抽 8 且同局稳定；路由 / postmortem 同用 env pool，旧本地 20 条路径不变。门禁与全量测试全绿，10 个应红探针全部打红，工作树恢复干净；无阻塞，只有 trim 重复的测试边界与历史文档绝对措辞两条非阻塞建议。
- **Blocking Issues**：**无**。
- **状态**：RFC-030 → **Reviewed**。本轮只追加本 Round、改 RFC 状态与 `RFCS.md`，未改源码、未 `git commit`。

## Round 4 -- 2026-12-18

**范围**：仅复核 CR-028（`2fa6857..38cb559`，commit `38cb559`）的窄 delta——云端 Seed TTS 3.0 成为唯一 TTS 引擎，`isVoiceTtsConfigured` 收紧为「key + 合法 10 条 env 映射」，两条合成路由在缺 key / 非法列表 / 坏包时 503 且 0 fetch，`GET /api/games/:id` 的 `voiceTts` 增加声线包条件，`resolveSeedTtsVoiceId` 删除单声线兜底，本地 provider / 环境变量 / 旧 12 档人格声线删除及其测试 / 文档同步。Round 1–3 的官方请求契约、JSONL 流、缓存、env 10 项解析和旧验收不重审；旧 Round 只作为既有回归基线。评审时 HEAD `38cb559`，初始工作树 clean。

**本轮实跑**：

- `pnpm typecheck` → exit 0；`pnpm lint` → exit 0；`pnpm format:check` → exit 0。
- `pnpm test` → unit+client **138 files / 1373 tests passed**；meta **8 files / 43 tests passed**（较 CR-027 时少 sidecar meta 测试 1 文件 / 7 用例，符合删除预期）。
- 定向 7 个 voice / isolation 测试文件 → **61/61 passed**（voice-tts / voice-seed-tts / voice-synth-route / voice-pack-route / voice-pack-selection / voice-postmortem-route / voice-isolation）。
- 定向 Chromium e2e（`postmortem.spec.ts` / `voice.spec.ts` / `voice-tts.spec.ts`）→ **3 passed（35.1s）**。
- `python3 .dsh/skills/manage-changes/scripts/trace-check.py .` → **0 failure(s) / 15 warning(s)**。
- `du -sk services/voice` = **32 KiB**，目录只剩 `README.md`、`prepare_voice_pack.py`、`transcribe_voice.py`；`git ls-files audio` = 20、`voice-pack` = 21；`git diff 2fa6857 38cb559 -- audio voice-pack` 为空；`find audio voice-pack -type f | sort` 的清单 SHA-256 = **b963e4c645e95461ba862b7830b8e175434c3920579ea004590fa4bd760829b9**（与 CR-028 记录一致）。`.env` 键名只剩 `DEEPSEEK_API_KEY` / `LLM_*` / `HOWL_TTS_TIMEOUT_MS` / `VOLC_TTS_API_KEY` / `VOLC_TTS_MODEL` / `VOLC_TTS_VOICE_IDS`，`git ls-files .env` 为空，未打印任何值。`git status --porcelain` 为空。

### 1. RFC Adherence — PASS（两处非阻塞，见 §7）

| 受影响 AC | 判定 | 「会红」证据 |
|---|---|---|
| 1 云端启用判定 / 503 / voiceTts | **PASS** | `tests/server/voice-tts.test.ts:107-149`（key + 合法 10 条才 true、缺一项 false、`synthesizeVoice` 0 fetch）；`tests/server/voice-synth-route.test.ts:143-202`（无 key / 空 / 2 项 / 重复列表 → `voiceTts=false`、503、0 fetch）；`tests/server/voice-pack-route.test.ts:246-280`（坏包 → `voiceTts=false`、503、0 fetch）。**P1**（`isVoiceTtsConfigured` 忽略 env map）→ 3 failed / 58 passed；**P2**（`voiceTts` 去掉 `voicePack !== null`）→ 1 failed；**P3**（路由去掉 `voicePack === null` 条件）→ 1 failed；**P10**（重建 `services/voice/server.py`）→ 1 failed。 |
| 7 10 条 env 声线、10 抽 8、未映射不兜底 | **PASS** | `tests/server/voice-seed-tts.test.ts:193-215`（`vpack-11` / 旧 `voice-careful` → `TTS_UNAVAILABLE`、0 fetch）、`:340-366`（缺省 / 9 / 重复 → 0 fetch）、`:368-429`（10 抽 8、`S_TEST_*` 互异）；`tests/server/voice-pack-selection.test.ts`（10 条池）；`tests/server/voice-pack-route.test.ts:135-245`（route 8 席恰为池的 8 个映射、403/404/400 保持）。**P5**（未映射回退 `S_TEST_FALLBACK`）→ 8 failed；**P7**（`voiceAssignmentsForGame` 忽略 `availableIds`）→ 12 failed / 5 files；**P6**（`voiceSynthesisRequest` 空 `packedVoiceId` 不回 400）→ 1 failed。 |
| 8 本地 TTS 已删除 | **PASS** | `tests/security/voice-isolation.test.ts:38-100`：`services/voice` 的 sidecar / requirements / venv / 模型目录均不存在、`src` 无旧 6 个记号与 `\bVOLC_TTS_VOICE_ID\b`、package 无旧 `voice:*` 脚本、sidecar meta 文件不存在、e2e 不读 `services/voice/references`；`tests/security/voice-pack-isolation.test.ts:87-103` 断言 `services/voice` 恰余 3 个文件。仓库 / 磁盘扫描和 du 见上；e2e 已用内嵌 50ms 静音 WAV，`services/voice` / 旧 `profiles.ts` 全量 diff 中删除。 |
| 9 文档 / 状态同步 | **PASS（时点快照措辞按惯例不重写）** | PRD v0.17 / FEATURES v1.11 / RULES v1.19 / TEST-STRATEGY v1.51、四份 RFC 的 CR-028 规范小节与本次状态：文档一致；`trace-check.py` 0 FAIL。CR / RFC 中「待复核」「`Reviewed → Spec changed → Implemented`」是评审前时点快照，按既例不改历史正文，以 `RFCS.md` 状态列为唯一事实来源。 |

CR-028 未改 AC2–6 的请求契约本身；它们由既有测试继续覆盖且在本次全量套件中通过，未重审内容。**路由顺序变化说明**：缺 key / 非法列表 / 坏包时，两条合成路由先返回 503，早于 seq 可见性校验；这是 CR-028 明确要求的「前置 503 且 0 fetch」。在云端配置有效时 403 / 404 / 400 仍由 `voice-pack-route.test.ts:215-244` 与 `voice-synth-route.test.ts:204-244` 锁定。

### 2. RULES Compliance — PASS

未改 `src/engine/`、事件流、`GameState`、`src/shared/`、客户端或 `voiceDirection`；ARCH-1 / ARCH-9 / SEC-5 / RUL-21 的既有约束不变。RUL-24 的「声线资料隔离、云端 10 条互异、不依赖隐藏身份」仍有 `voice-pack-selection.test.ts:102-126` 与 `voice-pack-isolation.test.ts` 锁定。`SEC-8` 的 key 边界与 503 脱敏未改；`trace-check.py` 0 FAIL。

### 3. Security — PASS

`VOLC_TTS_API_KEY` 只从服务端 env 读、只放 `X-Api-Key`；缺 key / 非法列表 / 坏包只回固定 `TTS_UNAVAILABLE`，不泄露数量和值；`voiceTts` 只是布尔。静态隔离扫描把 `src/shared`、`src/client`、`src/server/ai` 的 `HOWL_TTS` / `VOLC_TTS` / 域名命中锁为 0；`VOLC_TTS_VOICE_IDS` 的真实值没有出现在源码、测试、示例、dist（本轮未打印）。`.env` 仍 gitignored。无新增输入面、端点或客户端可见声线映射。

### 4. Performance — PASS

删除本地 provider / 本地缓存键后只保留云端 `synthesizeVoice`；缺配置的分支在缓存 / fetch 前退出（0 fetch）。合法路径仍是每请求一次确定性 10 抽 8（O(10)）与一次 `synthesizeVoice`，缓存键仍含解析后的声线，无新增磁盘 / 网络 I/O、轮询或心跳。`services/voice` 磁盘从约 3.6GB 降到 32KiB。

### 5. Maintainability — PASS（两处非阻塞）

删除是成体系的：本地分支、`TtsProvider` / `resolveTtsProvider` / `synthesizeLocalVoice` / `localBaseUrl` / `local` 缓存键 / `profiles.ts` / 旧声线 / 旧 env 与 scripts 同时消失，`availableIds` 与第 4 个 `packedVoiceId` 都变为必填（typecheck 0）。新增删除锁和 fail-safe 锁有牙：P1 / P2 / P3 / P5 / P6 / P7 / P8 / P10 全部打红；P4 / P9 见 §6。非阻塞 N-CR028-1 / N-CR028-2 见 §7。

### 6. 反向探针与恢复

方法：对单文件唯一锚点做精确替换，写后断言 SHA-256 变化，运行上述 7 个定向测试文件，`finally` 写回原始字节并核对 SHA-256；全部完成后 `git status --porcelain` 为空、定向 61/61 复跑通过。无 `git commit`。

| ID | 注入 | 定向结果 |
|---|---|---|
| P1 | `isVoiceTtsConfigured` 只查 API key、忽略 env map | **3 failed / 58 passed**（3 files failed） |
| P2 | `voiceTts` 去掉 `voicePack !== null` | **1 failed / 60 passed** |
| P3 | `/voice/synthesize` fail-safe 去掉 `voicePack === null` | **1 failed / 60 passed** |
| P4 | `/voice/synthesize` fail-safe 去掉 `voicePool === null` | 61 passed（诊断：与 `!isVoiceTtsConfigured()` 冗余，非缺口；map 非法时后者必为 false） |
| P5 | `resolveSeedTtsVoiceId` 未映射返回固定 `S_TEST_FALLBACK` | **8 failed / 53 passed** |
| P6 | `voiceSynthesisRequest` 空 `packedVoiceId` 不返回 400 | **1 failed / 60 passed** |
| P7 | `voiceAssignmentsForGame` 忽略 `availableIds` 改回 20 条 | **12 failed / 49 passed**（5 files failed） |
| P8 | postmortem `voicePool === null` 的 503 改 400 | **1 failed / 60 passed** |
| P9 | **诊断**：postmortem `voicePack === null` 的 503 改 400 | **61 passed（全绿）→ 该分支无测试（N-CR028-1）** |
| P10 | 重新建 `services/voice/server.py` | **1 failed / 60 passed**（删除锁有牙） |

### 7. 非阻塞问题与改进建议

- **N-CR028-1（测试缺口，非阻塞）**：RFC-031 AC5 / AC8 与 `TEST-STRATEGY.md:899` 都承诺「声线包不可用 → 503 `TTS_UNAVAILABLE`」，`src/server/voice/postmortem.ts:48-51` 也有对应分支，但 `tests/server/voice-postmortem-route.test.ts` 的 harness 始终用有效包，没有任何用例走到它。**P9** 把该分支 503 改成 400 后 7 files / 61 tests 仍全绿。实现本身正确（无旧人格降级、status 503、0 fetch），建议补「用坏包 / 空目录 `buildApp` → 赛后 POST 503 `TTS_UNAVAILABLE` 且 0 fetch、`voiceTts=false`」用例。因它是现有正确实现的一条窄分支缺回归锁、主 fail-safe 路径（无 key / 非法列表 / 对局坏包）都有会红的测试，不阻塞本轮。
- **N-CR028-2（文档残留，非阻塞）**：`RFCs/RFC-029-voice-reference-profiles.md:138-139`（规范小节，非历史 Notes）仍写「**当前不送模型**：CosyVoice 的 instruct 模式用 `ref_audio + instruction`…」，是已删本地引擎的理由残留。结论（transcript 不进云端请求）正确且被 `voice-seed-tts.test.ts` 的严格 body 锁定，建议改成云端口径（transcript 仅作 manifest 元数据，Seed TTS 请求不发送）。
- **诊断项 P4**：路由的 `voicePool === null` 是冗余守卫（`isVoiceTtsConfigured()` 本身要求 map 合法，map 非法时必为 false），去掉后所有用例仍绿；保留冗余守卫无害，不是测试缺口。
- 其余历史 Notes / 旧 Round 里的「本地 fallback / 20 抽 8」均已由文件头注记和 CR-028 取代说明标识，不再作为现行规范引用。
- Open conflicts：无新增。

### 8. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-028 把 RFC-030 的 provider 路径收成云端唯一：配置判定、`voiceTts`、两条合成路由的 503 / 0 fetch 与 10 条 env 声线池都有会红的测试；本地 sidecar / 模型 / venv / references / 旧 12 档 / 旧 env 与脚本在代码、磁盘、文档规范小节全部清掉，`audio/`、`voice-pack/` 与离线导入工具按取舍保留且字节未变。门禁、全量测试、定向 e2e、trace-check 与 8 个打红探针通过（另有 P4 冗余守卫 / P9 测试缺口两条诊断）；工作树恢复干净。无阻塞，仅一条 postmortem 坏包分支的测试缺口和一条文档残留。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：补 N-CR028-1 的坏包赛后 503 用例；改 N-CR028-2 的 CosyVoice 残留表述。
- **状态**：RFC-030 → **Reviewed**。本轮只追加 Round 4、四份 RFC 的 Status 与 `RFCS.md` 状态 / 记录，未改源码、未 `git commit`。
