# CHANGE-REQUEST-027 · 10 条 Seed TTS 3.0 声线 ID 从源码迁到 `.env`

**状态**: 已接受（2026-12-18，用户批准、lead 转达）
**提出日期**: 2026-12-18
**依据**: 用户批准把 10 条 Seed TTS 3.0 声线 ID 从源码硬编码迁到 `.env`，并「整理一下当前 `.env.example` 的内容」。
**分类**: Technical Change（配置外部化）/ Feature Modification；Small–Medium；Should have（F65）
**Decision**: Accepted
**收口**: `.env`（本机、gitignored）新增 `VOLC_TTS_VOICE_IDS`；代码 / 测试 / 文档同提交；
RFC-029 / RFC-030 / RFC-031 的规格与 AC 同步后 `Reviewed` → `Spec changed`（待复核）；
不改 `reviews/`，不启动 reviewer。

## 1. 总结与决定

用户 2026-12-18 批准把云端 Seed TTS 3.0 的 10 条声线 ID 从源码常量迁到部署配置，并整理
`.env.example`。目标不是把声线 ID 当密钥，而是让声线列表成为可填、可换的部署配置，且
配置缺失 / 错误时必须 fail-safe，不能用一条兜底声线让 8 个 AI 听起来一样。

**已落地**：

1. 新增 `VOLC_TTS_VOICE_IDS`：逗号分隔、按 `vpack-01`…`vpack-10` 顺序一一对应、必须
   **恰好 10 个互异非空值**。`.env.example` 只放 `S_YOUR_VOICE_01`…`S_YOUR_VOICE_10`
   占位示例并写清顺序；真实值只在本机 `.env`（gitignored）。
2. `src/server/voice/volc-tts.ts` 删除 `SEED_TTS_VOICE_MAP` 与真实 `S_` 字面量，新增
   `volcTtsVoiceConfig(env)` / `volcTtsVoiceMap(env)` / `volcTtsVoicePool(env)`；保留
   `SEED_TTS_MAPPED_VOICE_IDS` 仅作 `vpack-01`…`vpack-10` 逻辑池。解析明确区分
   `missing` / `count`（不足或超过）/ `empty` / `duplicate`，失败一律返回 `null`。
3. `resolveSeedTtsVoiceId(voiceId, env)` 运行时查 env 解析出的 map；只有未映射 voiceId
   （如旧 `voice-<persona>`、`vpack-11`…`vpack-20`）才回退 `VOLC_TTS_VOICE_ID`；逻辑池
   `vpack-01`…`vpack-10` 在 map 缺省/非法时为 `undefined`，不落到单声线。
   `VOLC_TTS_VOICE_ID` 的兼容兜底语义保留。
4. 正常云端 8 席改用 env 解析池：`routes/games.ts` 的 `/voice/synthesize` 与
   `/voice/postmortem`、`voice/postmortem.ts` 的 `postmortemVoiceRequest` 不再 import
   静态映射；`tts.ts` 的 `isVoiceTtsConfigured` / `synthesizeVoice` 在 volc 且 map 非法时
   前置 `TTS_UNAVAILABLE`。**fail-safe**：配置非法时 `voiceTts=false`，两条云端合成路由
   返回 503 `TTS_UNAVAILABLE` 且**不发 fetch**，客户端按既有回退链走浏览器语音；绝不以
   `VOLC_TTS_VOICE_ID` 给 8 席同一兜底、不记录错误详情或 key。
5. 测试改用 `tests/helpers/voice-seed-env.ts` 的 10 个互异 `S_TEST_*` fixture + 显式 env
   注入；新增缺省 / 9 条 / 11 条 / 空项 / 重复 / trim 的解析测试，以及 `isVoiceTtsConfigured`
   为 false、`synthesizeVoice` 与两条云端路由 503 且不发 fetch 的回归锁。`src`、`tests`
   清除真实 `S_` 字面量。
6. 重写 `.env.example`：LLM 必填 / 可调、演示模式（`HOWL_FAKE_AI`）、阶段时限（补齐
   sheriff 与 last-words 变量及其默认值）、默认云端 Seed TTS 3.0、本地 sidecar fallback
   （明确默认不启用）、诊断 / 端口、开发者离线参数（简略）。不再说「内置映射」。
7. 同步 PRD v0.16（FR-49/50、D59 补注、新增 D61）、FEATURES v1.10（F65 AC2）、
   RULES v1.18（RUL-24）、TEST-STRATEGY v1.50、RFC-029 / 030 / 031 与 RFCS v2.266；
   `reviews/` 既有结论不改。

## 2. 影响分析

### 2.1 逐文件修改清单

| 文件 | 修改 |
|---|---|
| `src/server/voice/volc-tts.ts` | 删 `SEED_TTS_VOICE_MAP` 与真实 `S_`；新增 `volcTtsVoiceConfig` / `volcTtsVoiceMap` / `volcTtsVoicePool`；`resolveSeedTtsVoiceId(voiceId, env)` 用 env map；`synthesizeSeedTts` 对非法 map 前置 `TTS_UNAVAILABLE` |
| `src/server/voice/tts.ts` | `isVoiceTtsConfigured` 在 volc 时要求 `volcTtsVoiceMap` 合法；`synthesizeVoice` 对非法 map 前置 `TTS_UNAVAILABLE`（不发 fetch / 不用缓存） |
| `src/server/voice/postmortem.ts` | `PostmortemVoiceInput.provider` → 可选 `voicePool`（env 解析的池）；`PostmortemVoiceResult` 失败带 `status`（400 / 503），非法 pool 返回 503 |
| `src/server/routes/games.ts` | `/voice/synthesize` 用 `volcTtsVoicePool()`，非法 → 503 且不发 fetch；`/voice/postmortem` 传 env 解析的 `voicePool`，非法 → 503 `TTS_UNAVAILABLE` |
| `tests/helpers/voice-seed-env.ts`（新） | 10 个互异 `S_TEST_*` fixture、`TEST_SEED_VOICE_MAP`、`TEST_VOLC_TTS_VOICE_IDS` |
| `tests/server/voice-seed-tts.test.ts` | 改用 fixture + 显式 env；新增缺省 / 9 条 / 11 条 / 空项 / 重复 / trim；`synthesizeVoice` 非法 map 不发 fetch；8 抽 8 用 env 池 |
| `tests/server/voice-tts.test.ts` | provider 选择补 env map 条件；新增 key 在但声线列表非法 → 不可用且不发 fetch；不 assert 真实 S_ |
| `tests/server/voice-synth-route.test.ts` | 云端测试显式注入 fixture env；新增 `VOLC_TTS_VOICE_IDS` 缺省/格式错/重复 → 503 + `voiceTts=false` + 不发 fetch |
| `tests/server/voice-postmortem-route.test.ts` + `tests/helpers/voice-postmortem-route.ts` | `enableCloud()` 注入 `VOLC_TTS_VOICE_IDS`；用 `TEST_SEED_VOICE_MAP`；新增缺省/格式错/重复 → 503 不发 fetch、不落单声线 |
| `tests/server/voice-pack-route.test.ts` | 云端 8 席用例显式注入 10 条 `S_TEST_*` env；断言 8 个互异 S_TEST_ 值、不等于单声线兜底 |
| `.env`（本机、gitignored） | 加 `VOLC_TTS_VOICE_IDS=<10 条按 vpack 顺序的真实 ID>`；保留 `VOLC_TTS_VOICE_ID` 兼容兜底；未入库、未打印 key |
| `.env.example` | 分区重写（LLM、演示模式、阶段时限含 sheriff / last-words、默认云端 Seed TTS、本地 sidecar fallback、诊断/端口、开发者离线参数）；`VOLC_TTS_VOICE_IDS` 占位示例 + 顺序与失败语义，不含真实值 |
| `services/voice/README.md` | 云端默认段补 `VOLC_TTS_VOICE_IDS` 与 fail-safe 口径 |
| `PRD.md`（v0.16） | FR-49 / FR-50 / D59 补注；新增 D61；变更记录 |
| `FEATURES.md`（v1.10） | F65 AC2 改为 env 配置的 10 条互异声线 + 配置非法 fail-safe；变更记录 |
| `RULES.md`（v1.18） | RUL-24 写 env `VOLC_TTS_VOICE_IDS` 与非法配置不可用；变更记录 |
| `RFCs/RFC-030-seed-tts-cloud-provider.md` | §3 新增 `VOLC_TTS_VOICE_IDS` 行、`VOLC_TTS_VOICE_ID` 改为仅未映射兜底；§4 / §7 / §8 / §9 AC1/AC7/AC9 / Q-030-1 / §11 同步；§14 实现记录；Status → `Spec changed` |
| `RFCs/RFC-031-postmortem-cloud-voice.md` | §3.2 / §5 / §6 AC5/AC8/AC14 / §7 / §9 / Q-031-6 同步；§10 实现记录；Status → `Spec changed` |
| `RFCs/RFC-029-voice-reference-profiles.md` | §1 / §4.1 / §4.3 / §7 / §8 AC5 / Q-029-6 同步；实现记录；Status → `Spec changed` |
| `TEST-STRATEGY.md`（v1.50） | RFC-029 / 030 / 031 测试行改用 env fixture + fail-safe；总览 AC 数不变（410 / 333 / 8）；变更记录 |
| `RFCS.md`（v2.266） | RFC-029 / 030 / 031 状态 `Reviewed` → `Spec changed`；§8.144 记录；摘要补 CR-027；变更历史 |
| `changes/CHANGE-REQUEST-027.md` | 本文件 |

**明确不改**：`reviews/` 既有结论、`src/client/`、`src/engine/`、`src/shared/`、任何真实
key 或真实声线 ID 写入入库文件、`.gitignore`。

### 2.2 受影响的既有 RFC / 状态

- **RFC-030**（原 Reviewed）：§3 环境变量、§4 API 契约、§7 声线选择、§8 测试计划、
  §9 AC1 / AC7 / AC9 均改为 env 声线列表 + fail-safe，→ `Spec changed`（待复核）。
- **RFC-031**（原 Reviewed）：§3.2 声线映射来源、§5 边界、AC5 / AC8、测试计划改 env
  `voicePool` / 配置非法 503，→ `Spec changed`（待复核）。
- **RFC-029**（原 Reviewed）：§1 摘要、§4.1 / §4.3、§7、AC5 的云端映射来源改 env，
  → `Spec changed`（待复核）。
- **RFC-027**：无硬编码声线 ID / 映射表，未改，保持 `Reviewed`。
- **RFC-023 / 025 / 026**：无验收标准变化，不改。

## 3. 冲突检查

- **RULES**：不违反。SEC-8 仍要求 `VOLC_TTS_API_KEY` 只在服务端、不入日志/错误/构建；
  RUL-24 的「每局 8 个 AI 声线互异、同局固定、不以单声线兜底、本地 20 抽 8」继续成立
  并补上配置失败时的不可用口径。SEC-1 / SEC-5：新增的只是服务端 env，`src/client` /
  `src/shared` 不出现 `VOLC_TTS_*`。不需要新增规则 ID。
- **PRD / FEATURES**：原 D59 只写「10 条已映射声线」，未限定映射来源；D61 明确改由
  `.env` 提供，不推翻 10 抽 8、本地 20 抽 8 或 D58「默认云端」。FR-49 / FR-50、F65 AC2
  同步，不改变验收的 10 抽 8 语义。`F65 AC2` 缺口维持关闭。
- **旧 CHANGE-REQUEST-025 / 026**：不改其历史记录或结论；其「10 条映射、10 抽 8、赛后
  同席复用」继续有效；本轮只改映射的配置来源并补 fail-safe。`VOLC_TTS_VOICE_ID` 的
  未映射兜底语义与旧记录兼容（不再被正常云端 8 席依赖）。
- **RFC-030 / 031 / 029 既有 reviews**：未改任何评审文档/结论。按 `/manage-changes`
  三份 Reviewed RFC 改 AC 后 Status 记 `Spec changed`，等待独立 reviewer 复核（本会话
  不启动 reviewer）。
- **用户安全担忧**：S_ 声线 ID 不被当作密钥；但既然用户要求配置化，真实值只在本机
  `.env`（gitignored），`.env.example` 与源码只留占位 / 逻辑池；日志中不出现配置错误
  详情或 key。

## 4. 备选方案与被拒理由

| 方案 | 结论 |
|---|---|
| 保留源码 `SEED_TTS_VOICE_MAP` 硬编码，只改 `.env.example` | **拒绝**：用户明确要求把 10 条 ID 迁到 `.env` 并可换 |
| 把 10 条放进一个 JSON env 变量 | **拒绝**：手填更易错；逗号分隔 + 明确顺序更简单可复制，且只需一个变量 |
| 一个 `VOLC_TTS_VOICES` 带 `vpack=voice` 配对 | **拒绝**：用户明确「逗号分隔、按 vpack-01…vpack-10 顺序」；顺序语义写入文档 + 校验 |
| env 缺省 / 坏格式时沿用 `VOLC_TTS_VOICE_ID` 给 8 席 | **拒绝**：正是用户不允许的「8 席同一兜底」；改为 `voiceTts=false` + 路由 503，回退浏览器语音 |
| env 缺省时自动从 `vpack-01` 顺序取前 10 个？ | 不适用：`vpack` 是逻辑 ID 不是 Seed 声线 ID，绝不可当 URL 用 |
| 只改代码，不改 RFC / PRD / 测试 | **拒绝**：违反 `/manage-changes`；而且 AC 里明确写了旧 `SEED_TTS_VOICE_MAP`，必须同步 |
| 配置缺失时启动即 crash | **拒绝**：本地演示 / 无云端 key 的本地 sidecar 路径仍需可用；按请求 fail-safe 503 + 客户端浏览器语音回退更符合既有失败链 |
| 把无效值详情（数量、重复值）写日志 | **拒绝**：可能带入 env 内容；仅内部 reason 测试断言，路由只回脱敏 `TTS_UNAVAILABLE` |
| 真实 S_ 写入 `.env.example` | **拒绝**：示例要可复制但不含真实部署值；只放 `S_YOUR_VOICE_*` 占位 |

## 5. 测试 / 验证策略

测试全部用 10 个互异 `S_TEST_*` fixture 与显式 env 注入，不联网、不读 `.env`、不用真实
key / 真实 S_。先写失败断言再改实现（TDD）。计划（`TEST-STRATEGY.md`）在实现前同步：

- **解析**：`volcTtsVoiceConfig(env)` / `volcTtsVoiceMap(env)` / `volcTtsVoicePool(env)`：
  合法 10 条 + 两侧空白 trim、按 `vpack-01`…`vpack-10` 顺序映射；缺省 / 只有空白 →
  `missing`；9 条 / 11 条 → `count`；含空项 → `empty`；重复 → `duplicate`；失败时
  map/pool 为 null 且不为 `vpack-01` 回退单声线。
- **解析接线**：`resolveSeedTtsVoiceId(voiceId, env)` 用 env map；未映射 voiceId
  （`voice-<persona>` / `vpack-11`…`vpack-20`）才回退 `VOLC_TTS_VOICE_ID`；非法 map 时
  `vpack-01` → undefined。
- **fail-safe**：非法 map 时 `isVoiceTtsConfigured` false（即使有 `VOLC_TTS_API_KEY` +
  `VOLC_TTS_VOICE_ID`）、`synthesizeVoice` 返回 `TTS_UNAVAILABLE` 且 0 fetch；路由
  `/voice/synthesize` 与 `/voice/postmortem` 503 `TTS_UNAVAILABLE` 且 0 fetch；
  `GET /api/games/:id` 的 `voiceTts=false`；响应不含 fallback 值。
- **云端 8 席**：`voiceAssignmentsForGame(pack, state, volcTtsVoicePool(env))` 8 席互异、
  都在 10 条内、映射后 8 个 `S_TEST_*` 互异、同局稳定、跨局可换；云端路由 8 个请求 URL
  互异且等于 env fixture 映射；本地 fallback 仍 20 抽 8。
- **回归 / 门禁**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check`；受影响测试 + 全量
  `pnpm test`；`trace-check.py`（0 FAIL）；`reviews/` 无 diff；`git ls-files .env` 为空。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 用户 `.env` 里列表顺序填错 → 声音换人 | 文档 + `.env.example` 明确「按 vpack-01…10 顺序」；测试锁定顺序映射；不自行猜测排序 |
| `.env` 漏填 / 复制占位 / 少一条 / 重复 → 8 席同一声音 | 严格解析（数量 / 空项 / 重复）+ `voiceTts=false` + 503 + 浏览器回退；绝不用 `VOLC_TTS_VOICE_ID` 给 8 席兜底 |
| 现有 dev server 持有旧 env | 改完代码后 tsx watch 重启；确认进程重新加载 `.env` 并核对 `voiceTts`（见 §8） |
| 错误详情 / key 泄露 | 路由只回脱敏 `TTS_UNAVAILABLE`；解析函数不 fetch、不写日志；不打印 key / 声线列表 |
| 仅 `.env` 本机有值，换机器后忘配 | `.env.example` 占位可复制；配置缺失 fail-safe 为不可用而不是假成功；文档写清 10 条要求 |
| 已 Reviewed RFC 与代码不一致 | RFC-029 / 030 / 031 同步改规格并写 Implementation Notes；状态 → `Spec changed`，待独立 reviewer 复核 |
| 改动 `SERVER` 环境判断破坏本地 / 无 key 路径 | `isVoiceTtsConfigured` 仅对 volc 要求 map；local provider 行为不变；全量测试回归 |

## 7. 决策记录

- 2026-12-18：用户批准「10 条声线 ID 迁到 `.env`，并整理 `.env.example`」，lead 转达并
  要求 fail-safe、测试、文档同步、同一提交；本 CR **Accepted**。选择
  `VOLC_TTS_VOICE_IDS` 逗号分隔（按 vpack 顺序、10 个互异非空）+ `volcTtsVoiceMap(env)`
  运行时解析 + 非法配置 `voiceTts=false` / 503 且不发 fetch；拒绝对照表中备选。
- 未启动 reviewer；RFC-029 / 030 / 031 → `Spec changed`，等独立 reviewer 复核。独立评审由
  后续流程另行启动，不属本 CR 的实现范围。

## 8. 验证（2026-12-18 本机实跑）

- `pnpm typecheck` / `pnpm lint` / `pnpm format:check` → exit 0。
- `pnpm test` → unit+client **138 files / 1378 tests passed**；meta **9 files / 50 tests passed**（含 build）。
- 定向 e2e：`pnpm exec playwright test tests/e2e/postmortem.spec.ts tests/e2e/voice.spec.ts tests/e2e/voice-tts.spec.ts --project=chromium` → **3 passed（42.0s）**。
- `python3 .dsh/skills/manage-changes/scripts/trace-check.py .` → **0 FAIL / 15 WARN**（既有跨 RFC 拆分与 F45 Could 延后 warning）。
- 本机 dev：源码与 `.env` 更新后 tsx watch 重启服务；创建脚本局后 `GET /api/games/:id` 返回 `voiceTts: true`（说明新 env 列表已被读取；只核对布尔，不打印 key 或声线 ID）。
- `git ls-files .env` 为空；`.env` 仍被 `.gitignore` 忽略；工作树在提交后保持 clean。
