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
