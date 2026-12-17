# CHANGE-REQUEST-024 · 参考音频改为项目内置真人参考音频声线包

**状态**: 已接受（2026-12-17，用户确认范围变更，lead 转达）
**提出日期**: 2026-12-17
**依据**: 用户 2026-12-17 改变 RFC-029 的范围：不做玩家上传、授权勾选、绑定或删除流程，
改用仓库 `audio/` 下 20 条女生录音作项目内置声线包
**分类**: Scope Change / Feature Modification；Medium；Should have（F65）
**Decision**: Accepted
**收口**: 2026-12-17 Round 7 后按 lead 裁决：B 的验收只归 RFC-029，RFC-027 只记已实现 A 阶段事实与 B 接口背景（见 §8）；RFC-027 Status → Implemented（待复核）。

## 1. 总结与建议

RFC-027 里程碑 B 原来按「用户上传 5–30 秒有授权的真人参考音频 → 绑定某个 AI → 删除」设计。
用户 2026-12-17 明确改变范围：**不做玩家上传/授权勾选/删除流程，改为项目内置真人参考音频声线包**。
旧 RFC-029 的 370 行上传草案（`1741abf`）尚未实现、未评审，整体重写，不保留上传路径的任何
验收承诺。

已确认的决策：

1. 使用仓库 `audio/` 下 20 条女生录音（mp3）作为内置声线样本；不做上传 UI，不存在用户上传。
2. 每局 8 个 AI 从 20 条里抽 8 条不同声线，同局固定、不重复；下一局可换。
   该口径只属于里程碑 B，验收归 RFC-029；RFC-027 回到已实现的 A 阶段事实，仅保留 B 的接口背景。
3. 20 条中有 10 条超过 30 秒（最长 56.54s）；导入时截取合适一段，最终保持 5–30 秒，
   转写按截取片段。实测另有 `girl20-chicheng.mp3` 仅 3.56s：用户已确认保留它，整段后补
   1.44s 静音到 5.000s，转写只覆盖原话。
4. 离线导入接受常见格式（至少 mp3，可 wav/m4a），自动转写参考文字（本地 ASR），不要求
   玩家填写；运行时不需要 ASR。
5. 无需授权勾选/用户上传安全流程（改为内置资源，不做 upload 端点）。
6. 20 个源 mp3 一起提交到仓库（内置资源，必须跟踪）。

建议并已落地：在同一个 docs 提交里重写 RFC-029，同步 PRD FR-50、FEATURES F65 AC4、
RULES RUL-24、RFC-027 与 RFC-029 相关口径、RFCS 索引和 TEST-STRATEGY 计划。本 CR 不写代码、
不启动评审。

## 2. 影响分析

### 2.1 逐文件修改清单（最终收口口径）

| 文件 | 修改 |
|---|---|
| `PRD.md` | FR-50 改为内置 20 条真人声线包、每局抽 8 不重复、离线 5–30s 与 ASR、无上传；新增决策 **D57**；版本 v0.11 → v0.12，变更记录 |
| `FEATURES.md` | F65 AC4 改为内置声线包口径（无上传/授权/删除）；版本 v1.5 → v1.6，变更记录 |
| `RULES.md` | **RUL-24** 由「授权」改为「声线资料隔离（内置声线包）」：保留隔离、回退、不依赖隐藏身份、每局 8 条不重复同局固定；取消用户上传授权声明要求；版本 v1.14 → v1.15，规则数 89 不变 |
| `RFCs/RFC-029-voice-reference-profiles.md` | 全文件重写为内置真人参考音频声线包（14 条 AC，不新增上传设计） |
| `RFCs/RFC-027-ai-voice-persona-delivery.md` | 回到已实现 A 阶段事实的 Reviewed 口径，Status → `Implemented`（待复核）；§1 / §3.1 / §3.2 / §3.4 / §3.6 / §4 AC2 / AC6 / §5 与 Implementation Notes 同步；B 只留接口背景与 RFC-029 指针，验收归 RFC-029 |
| `RFCS.md` | RFC-027 → `Implemented`（待复核）；RFC-029 标题/复杂度/摘要、索引、依赖表与流程提示；Round 7 收口记录 §8.134 与变更历史 v2.256；v2.253 → v2.256 |
| `TEST-STRATEGY.md` | 重写 `## RFC-029` 为 14 条 AC / 14 行计划（含 1 行人工）；RFC-027 AC2 行回到 A 阶段已实现事实并保持 `existing`；前置说明改为 RFC-027 `Implemented`；v1.43 → v1.45 |
| `changes/CHANGE-REQUEST-022.md` | 顶部交叉引用本 CR：里程碑 B 的上传/授权/绑定/删除口径由 CR-024 取代，A 阶段决定仍有效；原文不整段改写 |
| `audio/girl*.mp3`（20 条） | 从工作树 untracked 变为 git 跟踪的源资源 |
| `changes/CHANGE-REQUEST-024.md`（本文件） | 新建 |

未改：`reviews/REVIEW-RFC-027.md` 的既有评审、RFC-027 A 阶段的实现记录、其他 RFC、索引的
既有未决冲突与历史日志。本 CR 不修改 `src/`、`tests/`、`services/`、`package.json`。
`5d812d6` 首轮同步曾把 B 写进 RFC-027 AC2 / AC6 并置 `Spec changed`；Round 7 后按 §8 收口，本表以最终状态为准。

### 2.2 受影响的未来实现面（仅登记，不在本提交实施）

- 新数据/生成物：`voice-pack/manifest.json`、`voice-pack/wav/vpack-01.wav` … `vpack-20.wav`；
  离线工具 `services/voice/prepare_voice_pack.py`；源 `audio/` 20 条 mp3。
- 服务端：新增 `src/server/voice/voice-pack.ts`（加载校验 + 由 `gameId` 确定的每局抽样）；
  `src/server/voice/request.ts` 的 `voiceSynthesisRequest` 接可选包参数；`buildApp`/路由注入
  已加载的包；不改 `src/shared`、`src/client`、`src/engine`。
- sidecar：`services/voice/server.py`、`services/voice/mlx_server.py` 的 `_reference` 增加
  `vpack-NN` → `$HOWL_VOICE_PACK_DIR/wav/<id>.wav`；`voice-<persona>` 旧寻址不变；`/synthesize`
  请求体不新增字段。
- 测试：按 `TEST-STRATEGY.md` RFC-029 的 14 行新增/调整；现有 `voice-tts.test.ts` 中直接断言
  `voice-careful` 的旧调用只有在不传包上下文时仍成立，路由测试另断言实际抽样结果。
- 部署：`HOWL_VOICE_PACK_DIR`（默认 `<repo>/voice-pack`）由 Node 与 sidecar 共读；无任何新
  HTTP 端点、上传 UI 或客户端设置入口。
- 流程：B 的全部验收归 RFC-029；RFC-027 只含已实现 A 阶段事实并置 `Implemented`（待复核），
  按 `AGENTS.md` 硬规则 2 满足 RFC-029 的开工前置；RFC-029 仍 `Planned`，本 CR 不启动评审。

## 3. 冲突检查

- **PRD 原 FR-50 / D55**：FR-50 是本次变更对象，已改写；D55「本地 CosyVoice 3、参考音频只当
  AI 音色样本、先做内置声线再把参考音频放第二轮」仍然成立，D56（取消被查杀反驳/对跳语气）
  与 D55 补充（失败回退浏览器语音）不受影响。新增 D57 记录取代用户上传的决策。
  原 D55 没有规定必须上传，因此与内置包不冲突。
- **旧 CHANGE-REQUEST-022**：其 §3.2/§4 写了上传、授权、绑定/删除和「同一人格跨局固定」。
  原方向来自 2026-12-15 的用户选择，当前用户已明确改为内置包，旧要求不再成立；原文保留为
  历史，顶部加 CR-024 的交叉引用。**被保留**的是本地 CosyVoice 3、人格/语境演绎、A 阶段
  先行的节奏与失败回退。
- **RFC-027 §3.2 的跨局固定档案口径**：原 rationale 是让玩家跨局认出「同一个声音」；
  新需求要每局从 20 条独立抽 8 条、下一局可换，因此 B 的跨局口径只在 RFC-029 §4.2；
  RFC-027 只记已实现 A 阶段事实（按人格映射、整局固定、同局 8 个 AI 互不重复、不按身份）。
- **RULES RUL-24 旧文**：旧文要求「必须本人同意并确认来源，拒绝未授权/公众人物样本」。
  新范围没有玩家上传，无法再以用户勾选声明为门槛；若不改写会产生直接矛盾。已将 RUL-24
  改为内置声线包口径（隔离、回退、不依赖隐藏身份、每局 8 条不重复同局固定），仍禁止
  参考音频/转写进事件流、LLM 上下文、客户端构建或公网静态路由。
- **PRD-REVIEW.md**：无 FR-50 / 参考音频相关条目；无需更新。
- **产品卖点/严格视野**：声线抽样只读 `gameId` 与座位序，绝不读 `role`、`personaId`、
  `AI_THOUGHT` 或夜间信息，不能成为身份泄漏面；不改变对局状态、计时或语音可见性。
- **不得静默裁决的冲突**：本 CR 把所有受影响口径写回 `PRD > FEATURES > RULES > RFC > 计划`
  各级；没有残留相反要求（详见本轮 grep 与 trace-check）。

## 4. 备选方案与被拒理由

| 方案 | 结论 |
|---|---|
| 保留原上传草案（`vref-<uuid>`、授权勾选、绑定/删除、本地用户档案） | **拒绝**：用户改变范围，明确不做上传。旧草案未实现，整体重写成本最低 |
| 只保留旧 12 个 `voice-<persona>` 声线，不引入 20 条真人录音 | **拒绝**：不能兑现新需求；也无法做到每局 8 条来自 20 条可换 |
| 20 条按人格跨局固定映射（同人格跨局不变） | **拒绝**：用户已确认每局抽 8 条、下一局可换，跨局可重复/更换 |
| 把每局抽样结果存进 `GameState`（或新事件） | **拒绝**：需要扩共享类型、schema、投影白名单、重放快照并多一个泄漏面；`gameId` 已稳定存在，纯函数派生即可覆盖同局固定与重放一致，也没有第二份真相 |
| 用 `state.seed` 或 `state.rng` 抽样 | **拒绝**：`seed` 可由客户端复用、`state.rng` 随事件推进；应以每局唯一且稳定的 `gameId` 为键，不触碰可变 RNG |
| 用 `Math.random()` 在每次合成时抽 | **拒绝**：同一局会换声，违反「同局固定」且无法重放/测试 |
| 排除 `girl20` 或对 3.56s 变速/循环/拼接 | **拒绝**：用户已确认保留第 20 条；采用整段 + 1440ms 尾部静音到 5.000s，不改原音色（Q-029-1） |
| 把生成物放 gitignored 的 `services/voice/references/`，启动时再生成 | **拒绝**：它被称为内置资源，必须在仓库随附即可用；运行时也不应依赖 ffmpeg/ASR。源 `audio/` 和生成 `voice-pack/` 均入库 |
| 给每条长录音逐条硬编码裁剪区间、或全部取前 30s | **未采用**：由静音边界自动选完整语音窗口并由 manifest 固化坐标，验收只看最终时长/转写/manifest 坐标；选段失败就报错，不默默切半句 |
| 侧车读 manifest 的 transcript 或新加 `/voice-pack` 路由 | **拒绝**：无运行时用途，且多一个暴露面；只按 `voiceId` 本地寻址 WAV，沿用同一 `/synthesize` |

## 5. 测试/验证策略

`TEST-STRATEGY.md` 的 `## RFC-029` 已重写为 14 条 AC / 14 行（F65 是 Should，全部优先级 Should）。
计划必须能证明：

- **抽样无重复、同局固定、跨局可换**：多个 `gameId` 下每次恰好 8 个不同 `vpack-NN`、都在 20 条；
  同 `gameId` 稳定（含重放）；不同 `gameId` 可出现不同结果；同一 `gameId` 下交换身份/人格
  映射不改变抽样；不写 `GameState`、不进 `project()`。
- **片段时长、转写非空**：读仓库真实 manifest/WAV 断言 20 条、5000–30000ms、
  `vpack-20` 的 3560 + 1440 = 5000ms、源 >30s 的 10 条被截到 ≤30s；全部 transcript 非空
  且来自截取片段；导入器对空 ASR 失败且不写清单。
- **音色来自样本**：app 路由捕获发给 sidecar 的 `voiceId` 与 8 席互异；sidecar fake model
  捕获实际交给模型的 `ref_audio` 字节哈希等于 manifest 的 `wavSha256`；真实 CosyVoice 3
  人工冒烟（两个 `vpack` 样本同句输出不同语音）记 Implementation Notes。听感相似度不作为
  自动阈值。
- **隔离/无上传**：静态扫描与 HTTP 断言：无 `/api/voice-profiles*`、无上传 UI/consent 字段、
  无静态 `voice-pack` 路由；`src/shared`、`src/server/ai/`、`dist/client` 无转写/路径/`vpack-`；
  事件流、投影、复盘、LLM 无数据。
- **旧回归**：`VOICE_PROFILES` 12 项、`voiceProfileForPersona`、`voiceDirection`、旧
  `voice-<persona>` 兼容调用与 `503 → 浏览器语音 → off` 链保持。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| ASR 错字/空转写导致档案质量差 | 导入要求非空 1–500 字且失败即不写清单；转写只作元数据，不送模型，错误不影响对白内容；可用 manifest 复核 |
| 个人声音/转写进入客户端、日志或 LLM | 仅服务端与本地 sidecar 读；共享/客户端/LLM 扫描、无静态路由、日志只记错误码；`voiceId` 不放响应头 |
| 20 条 WAV 与源 mp3 增大仓库 | 统一 16k mono PCM16；这是内置资源的必要成本；manifest 存 sha256 与坐标便于审查，不提交 ASR 模型 |
| 每局抽样变成身份信号 | 只用 `gameId` 与座位序，不读 role/persona/AI_THOUGHT；测试交换身份不改变结果；映射不下发 |
| 包中途失效造成同一局换声 | 启动时加载并校验一次，进程内只读；失效走 sidecar 404 → 既有 TTS 503 回退，不切旧 12 条 |
| 旧 12 声线与实现回归被误删 | 保留档案/函数/旧寻址，旧测试与回退链纳入 RFC-029 AC8/AC14 回归 |
| `HOWL_VOICE_PACK_DIR` 在 Node 与 sidecar 不一致 | 同一环境变量、同一默认目录；sidecar 400/404 由已有 503 回退接住，测试覆盖错误路径 |

## 7. 决策记录与 Open Questions

2026-12-17：用户确认按上述 1–6 改变范围；本 CR 为 **Accepted**。旧的 RFC-029 上传草案不保留；
B 的验收归 RFC-029，RFC-027 只记 A 阶段已实现事实与 B 的接口背景并置 `Implemented`（待复核）；
RFC-029 仍为 `Planned`（前置已满足，见 §8）。

| ID | 待定问题 | 已采用的 assumption（不阻塞；RFC / 测试按此写） |
|---|---|---|
| Q-029-1 | `girl20-chicheng.mp3` 只有 3.56s，低于 5–30s 下限 | **(assumption，lead 2026-12-17 已确认)** 保留全段 0–3560ms，尾部补 1440ms 静音到 5000ms；`transcript` 只对应原话；不裁掉、不循环、不变速 |
| Q-029-2 | 10 条 >30s 的源截哪段 | **(assumption)** 导入器按静音边界自动选连续 5–30s 片段，并把 `clipStartMs` / `clipEndMs` 固化到 manifest（选不出则报错/手工指定坐标） |
| Q-029-3 | 现有 12 个 `voice-<persona>` 怎么共存 | **(assumption)** 有效包时全部替换为每局 20 抽 8；旧 12 档案/映射保留为旧调用与启动加载失败降级；同一局不混用 |
| Q-029-4 | 参考转写是否进模型 | **(assumption)** 不进；只作 manifest 元数据与非空校验，保持 instruct 模式的 `voiceDirection` |
| Q-029-5 | 下一局一定与上局不同吗 | **(assumption)** 不保证；每个新 `gameId` 独立重抽，可能碰巧相同 |

## 8. Round 7 收口：里程碑 B 验收归属（2026-12-17）

Round 7 窄复核（`reviews/REVIEW-RFC-027.md`）指出 C-297（RFC-027 AC2 / AC6 的 B 分支未实现、
无测试）与 C-298（RFC-029 需实现 B，而 RFC-029 又依赖 RFC-027，形成前置环）。lead 裁决：
**B 的验收全部归 RFC-029，RFC-027 只记已实现 A 阶段事实与 B 的接口背景**；不主张顺序豁免。

- **验收归属**：里程碑 B 的行为与验收只以 RFC-029 §8 AC1–AC14 为准，测试见 `TEST-STRATEGY.md`
  的 `## RFC-029`（planned）。RFC-027 §4 AC2 / AC6 已回收为 A 阶段事实（12 个
  `voice-<persona>` 档案、同局固定、玩家自己的发言不播；事件流无音频/参考样本/声线内容，
  `HOWL_TTS_URL` 不进 client），不再含 20 抽 8、无重复、同局固定/下一局可换、无包降级或
  `HOWL_VOICE_PACK_DIR` 等 B 验收。
- **接口背景**：RFC-027 §3.6 只保留「B 复用 §3.1 sidecar 契约与 §3.4 服务端合成入口、
  参考音频/转写不进事件流/LLM/client/静态路由」的指针；B 的声线来源、每局分配、加载降级与
  隔离验收见 RFC-029。§3.1 / §3.2 / §3.4 / §5 同样只留 A 事实与指针。
- **状态与前置**：RFC-027 Status → `Implemented`（待复核），RFC-029 仍 `Planned` 且
  `Depends on: RFC-025, RFC-027`。按硬规则 2，`Implemented` / `Reviewed` 都算满足前置；
  前置环解除。Round 7 的评审结论不改，`reviews/REVIEW-RFC-027.md` 不改；后续由独立复核确认。
- **同步范围（N7-1）**：RFC-027 §1 / §3.1 / §3.2 / §3.4 / §3.6 / §4 AC2 / AC6 / §5 /
  Implementation Notes；`TEST-STRATEGY.md` RFC-027 AC2 行与 RFC-029 前置说明；RFC-029
  §1 / §4.2 / §7 / §10；`RFCS.md`。旧非阻塞 C-242（PRD D55 的 8 档旧文）本轮不动、不重开。
