# REVIEW-RFC-029 · RFC-029 Round 1 独立评审

- **评审日期**：2026-12-17
- **评审对象**：HEAD `537275f`；实现提交 `4970dd5`、`224a46c`，文档提交 `537275f`
- **评审依据**：`PRD.md`、`FEATURES.md`、`RULES.md`、`RFCs/RFC-029-voice-reference-profiles.md`、`TEST-STRATEGY.md`、`changes/CHANGE-REQUEST-024.md`
- **评审方式**：全新上下文；仅凭仓库文件并实跑；未把 Implementation Notes 当作证据
- **最终结论**：**Reviewed**

## Round 1 -- 2026-12-17

### 1. 实跑门禁（STEP 0）

环境：macOS，Node `v22.22.2`，pnpm `10.33.0`。开始评审与所有探针恢复后 `git status --porcelain` 均为空。未做 `git commit`。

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

$ pnpm test                      # 独立重跑，无并发负载
 Test Files  134 passed (134)
      Tests  1325 passed (1325)
 Test Files  9 passed (9)
      Tests  50 passed (50)
（exit 0；meta 内含 coverage 门禁）

$ pnpm exec vitest run --project unit --coverage --maxWorkers=2
 Test Files  111 passed (111)
      Tests  1099 passed (1099)
All files        |   95.53 |    88.75 |   98.63 |   96.56 |
（lines 95.53 / branches 88.75，exit 0）

$ pnpm build
✓ built in 142ms
✓ built in 45ms
（client + server，exit 0）

$ pnpm test:e2e
Running 23 tests using 1 worker
  23 passed (4.7m)
（含 tests/e2e/voice-tts.spec.ts 与 voice.spec.ts，exit 0）

$ HOWL_FAKE_AI=1 pnpm selfplay --games=1 --seed=29 --out=/tmp/review-rfc029-selfplay
跑完 1 局：成 1 / 败 0；狼人胜率 100.0%；平均 177.0 条事件、0.1 秒
（exit 0）
```

- 首轮 `pnpm test` 与本次评审的本地 Whisper 全量重验同时运行，`tests/meta/coverage.test.ts` 拉起的子进程里 `selfplay.test.ts` 的 5 秒内存用例超时一次；停止并发重验后单独重跑 `pnpm test` 两次（探针前、探针后）均恢复上面的 `134/1325 + 9/50` 全绿，故按并发负载导致的瞬时波动记录，不判为代码回归。
- 不带 `HOWL_FAKE_AI=1` 的 `pnpm selfplay` 因本会话未载入模型 API key 而按工具本身提示退出 1；改用脚本 AI 的冒烟通过。RFC-029 未改引擎，此命令只作回归冒烟。
- 额外的只读复核：
  - `find audio` 20 条、`git ls-files audio` 20 条；`git ls-files voice-pack` 21 条（manifest + 20 WAV），二者均被跟踪。
  - 独立读取 20 个 WAV：SHA-256 全部等于 manifest，格式全部 16000 Hz / mono / 16-bit，WAV 数据时长全部等于 `durationMs`；重新 `ffprobe` 的 20 个源时长全部等于 `sourceDurationMs`。
  - 用相同 ffmpeg 命令独立解码每个源到 16k/mono PCM，按 manifest 坐标切片并补 `padEndMs` 后，20/20 与交付 WAV 的 PCM 字节完全一致：没有变速/变调，`vpack-20` 尾部 1440 ms 为真实零采样。
  - 用本地 `openai-whisper==20231117` / `small` 对 20 个交付 WAV 重跑自动语言识别：20/20 识别为 `ja`，且 20/20 的转写文本与 manifest 逐字一致；抽查的自定义临时脚本只读文件，不改仓库。
  - 用临时 TS 探针跑 10000 个任意 playerSeat 的 9 人状态：每个状态恰好 8 个互异 `vpack-*`，座位集合等于按升序排列的 `isPlayer === false` 席位，10 个状态各产生不同组合；`deterministicVoiceOrder` 是 20 条全排列。

### 2. Product Type 与检查范围

`PRD.md` 的 Product Type 为 **game（主）+ web app（交付形态）**。按这两类检查核心玩法正确性、玩家可见行为、响应式/回归、可追溯需求、安全隔离和测试；平台认证、帧预算、手柄、存档版本化、账号、按资源授权、SEO/离线与多端同步按 PRD 的显式不适用表跳过。本 RFC 没有 UI 界面、玩家输入面和引擎规则变更，因此相关的 UI/引擎专项检查为 N/A。

### 3. 逐条验收标准

| AC | 结论 | 会红的行为与证据 |
|---|---|---|
| 1 源文件与生成物 | **PASS** | `tests/server/voice-pack.test.ts:88,110,127` 断言 20 条 manifest、字段、§3.1 源映射、20 个 WAV 哈希/格式与 git 跟踪；本轮独立 ffprobe/哈希复核 20/20。**M1** 关掉 `wavSha256` 检查 → `1 failed / 28 passed (29)`；**M4** 关掉 transcript 长度检查 → `2 failed / 27 passed`。 |
| 2 时长、截取、补静音 | **PASS** | `tests/server/voice-pack.test.ts:143,157,174` 断言公式、10 条 >30s 裁切、≤30s 全段、`vpack-20` 的 3560 + 1440 = 5000 及尾部零采样；`tests/meta/voice-pack-import.test.ts:285` 断言 4999 / 30001 ms 失败。**M2** 关掉 WAV 时长与 manifest 一致性检查 → `1 failed / 28 passed`。本轮独立 PCM 切片比对 20/20 逐字节相等，排除变速/变调。 |
| 3 自动转写 | **PASS** | `tests/meta/voice-pack-import.test.ts:184,302,325,351,378` 用 fake ASR 记录最终 WAV 的路径/时长/哈希，覆盖空/失败退出、NFC、坐标固化与无人工 transcript 参数；`tests/server/voice-pack-route.test.ts:133-158` 断言 sidecar 请求只有三个字段。**M3** 让 ASR 读原始源而非最终片段 → `1 failed / 6 skipped (7)`。真实 manifest 20/20 非空、1–500 字，本轮真实 Whisper 复跑 20/20 为日语且文本一致（详见 §1）。 |
| 4 清单校验与启动降级 | **PASS** | `tests/server/voice-pack.test.ts:199` 起逐项覆盖缺/多条、坏 id、顺序、时长、空/超长 transcript、缺失/坏 WAV、错 sha、错格式等；`tests/server/voice-pack-route.test.ts:262,293,316` 覆盖坏包仍能启动、整实例走 `voice-<persona>`、一条不含路径/转写的错误日志、加载后删磁盘不影响已构建实例。**M4** 与 **M2/M1** 均使校验用例变红。 |
| 5 每局 8 条、不重复、固定、可换 | **PASS，附 N1** | `tests/server/voice-pack-selection.test.ts:29-86` 覆盖 60 个 gameId、8 个互异 vpack、同 gameId 稳定、换 seed 不变、同 gameId 对调身份/人格/存活不变、洗牌为全排列。**M5** 每个 AI 都取 `order[0]` → `1 failed / 6 passed`；**M6** 把 seed 混入摘要 → `3 failed / 4 passed`。本轮另直接验证 playerSeat=1…9 与 10000 个状态；但提交的测试只遍历 playerSeat=1，**M11** 把 `isPlayer === false` 改成 `seat !== 1` 后定向 7/7 仍绿（见 N1）。 |
| 6 不写状态、不泄身份 | **PASS** | `tests/server/voice-pack-selection.test.ts:59,91,103` 断言身份/人格/存活对调不变、state 键集/序列化前后不变、源码不读 role/persona/alive/phase/seed 等；`tests/security/voice-pack-isolation.test.ts:18,27,72` 扫 shared/client/AI/projection/truth/replay 无标记与转写；`git diff ea825a2..HEAD -- src/engine src/shared` 为空。**M6**（依赖 seed）会红，说明抽样键被测试锁住。 |
| 7 合成请求接线 | **PASS** | `tests/server/voice-pack-route.test.ts:133,164,209` 断言 200 `audio/wav`、sidecar body 严格 `{text,voiceId,instruction}`、voiceId 等于本局抽样、instruction 与 `voiceDirection` 逐字相同、同席位跨阶段固定、8 个互异、403/404/400 不变且不发 sidecar。**M7** 去掉路由的抽样接线 → `4 failed / 4 passed`。 |
| 8 与旧 12 档共存 | **PASS** | `tests/server/voice-pack-route.test.ts:240,262,293,316` 覆盖无包上下文、坏包整实例降级、有效包全部 vpack 不混用、加载后只读；`tests/server/voice-profiles.test.ts` 保持 12 项与人格映射、`voiceDirection` 不变。**M10** 改 `voice-careful` 的 id → `1 failed / 7 passed`。 |
| 9 sidecar 寻址 | **PASS** | `tests/meta/voice-pack-sidecar.test.ts` 用两个真实 Python 后端的 fake `load_audio` 子进程，覆盖 `vpack-NN → HOWL_VOICE_PACK_DIR/wav/<id>.wav`、旧 `voice-* → HOWL_TTS_REFERENCE_DIR/<id>.wav + .txt`、13 个非法 id 400、白名单缺文件 404、无 `/references`、无删除、`/synthesize` 拒绝 transcript/path、`_refs` 按 voiceId 复用。**M8** 放宽 vpack 白名单正则 → `2 failed / 5 passed`。 |
| 10 音色来自样本 | **PASS** | `tests/meta/voice-pack-sidecar.test.ts` 的 fake model 捕获 `ref_audio` 路径与字节 SHA，逐项等于 manifest 的 `wavSha256`，两个 vpack 不同，非旧 12 条/默认参考。本轮另用真实 MLX CosyVoice 3（`services/voice/.venv-mlx`）对 vpack-01/02 同句冒烟：各自只加载自己的 `voice-pack/wav/<id>.wav`，均 200 `audio/wav`，输出字节不同（170,924 vs 140,204 B；13.2 vs 11.28 s）。两次输出哈希与 §11 所记旧一次运行不同，说明生成非确定；参考路径与双样本不同的核心结论成立。 |
| 11 隔离与不暴露 | **PASS** | `tests/security/voice-pack-isolation.test.ts:18-140` 对源码与客户端构建产物扫描，`tests/meta/build.test.ts` 扫 `dist/client` 无 `vpack-`/`voice-pack`/`HOWL_VOICE_PACK_DIR`/全部转写，并断言 `/voice-pack/...` 404、无静态包路由、无 `voiceId` 响应头；本轮 `pnpm build` 与隔离测试均绿。 |
| 12 无上传 / 授权 / 删除流程 | **PASS** | `tests/security/voice-pack-isolation.test.ts:45,59,118,140` 扫客户端无 file input/consent/voice-profiles/vref，服务端无上传档案分支，`app.printRoutes` 与 `app.inject` 证明没有 `/api/voice-profiles*` 或新增 upload/list/bind/delete 路由；仓库无 `data/voice-profiles` 写入。 |
| 13 失败回退不变 | **PASS** | `tests/server/voice-pack-route.test.ts:334` 断言 sidecar 404/500 → 503 `TTS_ERROR`、state/events 不变；既有 `tests/client/voice-stage.test.tsx` 保持 503 → 浏览器语音 → off 的链；`tests/server/voice-synth-route.test.ts` 与全量 e2e 通过。**M9** 把 503 改 500 → `1 failed / 7 passed`。 |
| 14 旧链路回归 | **PASS** | 全量 `pnpm test`：134 files / 1325 tests + meta 9 / 50；`pnpm test:e2e` 23 passed。既有 voice-profiles / voice-tts / voice-synth-route / voice-stage / voice-gate / voice e2e 全部通过；**M10** 锁住旧人格 ID 回归。 |

### 4. 评审维度

#### 4.1 RFC Adherence — **PASS**

14 条 AC 均有实现与可执行断言；实现没有超出范围（未改 `src/engine/` / `src/shared/`，未新增 action/event/GameState 字段，未新增上传 API/UI）。`## Implementation Notes` 的转写语言偏差（C-299，lead 已裁决）与真实日语结果相符，不是未登记偏差。没有需要新登记的产物冲突。

#### 4.2 RULES Compliance — **PASS（非阻塞见 N1/N2/N3）**

- **ARCH-1 / ARCH-9 / DATA-3 / SEC-5 / RUL-21 / RUL-24**：引擎与 shared 零 diff；抽样是纯函数，不写状态、不读身份、不进入投影/LLM；安全隔离扫描通过；玩家自己的发言仍在 `voiceSynthesisRequest` 的 400 分支被拒绝。
- **TEST-1 / TEST-2 / TEST-5**：全部 AC 有对应测试，覆盖率门禁 95.53% line / 88.75% branch 通过；typecheck、lint、format、test、build、e2e 通过。
- **STYLE-6**：新增的离线导入器 `services/voice/prepare_voice_pack.py` 为 424 行，超过 400 行上限。是新增文件的可维护性违规，非正确性阻塞（N2）。
- **DOC-1 / DOC-2**：转写语言/真实日语、无包旧路径、`HOWL_VOICE_PACK_DIR`、无新 npm 依赖均记入 RFC §11；`openai-whisper` 已存在于 `services/voice/requirements.txt`，未改依赖版本。

#### 4.3 Security — **PASS**

- 两个 sidecar 均只通过白名单解析：`vpack` 严格 `^vpack-(0[1-9]|1[0-9]|20)$`，旧 `voice-*` 只映射到参考目录内的固定文件；分隔符、`..`、绝对路径、其他前缀 400，合法但缺文件 404；无 `/references`、上传、删除或静态包路由。M8 证明白名单测试有牙。
- 服务端只读 `gameId`、`seat`、`isPlayer` 抽样；身份/人格对调不变，client/shared/AI/prompt/projection/truth/replay 与 `dist/client` 无标记或转写。路径、转写、sha 只留在 server/pack 与本地 sidecar，加载失败日志不含转写/绝对路径。
- `/voice/synthesize` 仍只接收 `{seq}`，可见性/未知 seq/非语音事件/玩家本人等 403/404/400 全部保持；sidecar 请求体严格为三字段，响应不带头部 voiceId。

#### 4.4 Performance — **PASS**

包只在 `buildApp` 加载校验一次，之后内存只读；每次合成为 20 条确定性洗牌 O(20)，`ttsCache` 键已包含 voiceId/instruction/text，同句同声线可复用。没有引入每次请求读磁盘 manifest 或重新 ASR 的运行时开销；本轮大样本 10000 状态探针瞬时完成。

#### 4.5 Maintainability — **NEEDS WORK（非阻塞）**

核心模块职责清楚、类型与测试命名可读，文件基本在 400 行内；但离线导入器 424 行（N2），且 AC5 的座位布局测试覆盖不完整（N1）。建议补多样本 seat 测试并把导入器按解码/选段与 ASR/落盘拆开；不改变本轮 Reviewed 判断。

### 5. 变异探针与恢复

所有探针在独立 Python 脚本里执行，**每个替换先用 `count(old) == 1` 断言目标唯一**；写入前保存原始字节，`finally` 逐字节恢复并比对 SHA-256，恢复后 `git status --porcelain` 为空。探针只在评审时临时改文件，没有保留任何代码变更，未 commit。  
恢复后重新执行全量 `pnpm test`：`134 files / 1325 tests` + `meta 9 files / 50 tests` 全绿。

| ID | 对应 AC | 注入 | 定向结果 |
|---|---|---|---|
| M1 | AC1/AC4 | 关闭 WAV 哈希比对 (`voice-pack.ts:233`) | `1 failed / 28 passed (29)` |
| M2 | AC2/AC4 | 关闭 WAV 时长与 manifest 比对 (`voice-pack.ts:248`) | `1 failed / 28 passed (29)` |
| M3 | AC3 | ASR 改读原始 source 而非最终截取 WAV (`prepare_voice_pack.py:358`) | `1 failed / 6 skipped (7)`（定向只跑该条） |
| M4 | AC4 | 关闭 transcript 1–500 长度校验 (`voice-pack.ts:217`) | `2 failed / 27 passed (29)` |
| M5 | AC5 | 每个 AI 都取 `order[0]` (`voice-pack.ts:380`) | `1 failed / 6 passed (7)` |
| M6 | AC5/AC6 | 把 `state.seed` 混进摘要输入 (`voice-pack.ts:378`) | `3 failed / 4 passed (7)` |
| M7 | AC7 | 路由不再传抽到的 voiceId (`games.ts:374`) | `4 failed / 4 passed (8)` |
| M8 | AC9 | 把 vpack 白名单正则放宽为 `^vpack-.*$` (`reference_lookup.py:15`) | `2 failed / 5 passed (7)` |
| M9 | AC13 | sidecar 错误响应从 503 改为 500 (`games.ts:400`) | `1 failed / 7 passed (8)` |
| M10 | AC14 | 把 `voice-careful` 改成 `voice-careful-probe` (`profiles.ts`) | `1 failed / 7 passed (8)` |
| M11 | AC5 测试强度诊断 | 把 `isPlayer === false` 过滤改成 `seat !== 1` (`voice-pack.ts:374`) | **`1 passed (7)`, 7/7 绿——测试只覆盖 playerSeat=1（N1）** |

### 6. 非阻塞问题与改进建议

- **N1（AC5 测试布局缺口）**：`tests/helpers/voice-pack.ts` 的 `voiceGameState()` 固定为 1 号玩家；`tests/server/voice-pack-selection.test.ts:29` 虽覆盖 60 个 gameId，却只使用这一种座位布局。M11 证明把 `isPlayer === false` 硬编码成 `seat !== 1` 不会被现有测试发现。当前实现的 `isPlayer` 过滤本身正确（本轮 playerSeat=1…9 与 10000 状态探针通过）。建议把 playerSeat 1…9 和打乱 input seat 数组纳入表驱动测试，再跑 M11 应有失败用例。
- **N2（STYLE-6）**：`services/voice/prepare_voice_pack.py` 424 行 > 400 行，建议拆分（例如源探测/选段、WAV/ASR 流程、CLI），保留现有 7 条导入器测试。
- **N3（默认目录的启动边界）**：`defaultVoicePackDir()`（`voice-pack.ts:93`）按 `process.cwd()` 向上找 `package.json`，不是按模块/仓库文件位置；本轮在 `/tmp` 用 tsx 探针得到默认目录 `/private/tmp/voice-pack`。按仓库根的 `pnpm start` 正常，但若从仓库外以绝对路径启动服务，Node 会降级到旧 12 档，而 sidecar 默认仍指向 `<repo>/voice-pack`。建议改用模块路径推导 `repo/voice-pack`，或把工作目录约束写进启动文档；不阻塞本轮（RFC 的现有标准启动方式不受影响）。
- **N4（测试加强）**：AC5 测试名称提到「座位布局」而实际未覆盖多个 playerSeat（与 N1 同源）；另建议补一张「同文本、不同 voiceId 的 TTS 缓存在结果上不串音」测试（当前 `tts.ts` 键已包含 voiceId）。

### 7. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：RFC-029 的 14 条 AC 均通过实跑与静态/动态证据；20 条真实 WAV 与日语转写、每局 8 抽 8 互异/稳定、sidecar 寻址/白名单、旧 12 档回退、安全隔离均有会变红的测试。实现仅余非阻塞的测试布局覆盖与一个超长离线脚本。
- **Blocking Issues**：**无**。
- **Improvement Suggestions**：按 N1 把 playerSeat 1…9/乱序 seats 纳入 AC5 正向矩阵；拆分 `prepare_voice_pack.py`；将默认 voice-pack 目录锚定到模块路径（N3）；补 TTS 缓存 voiceId 隔离断言（N4）。
- **状态**：RFC-029 → `Reviewed`。

## Round 2 -- 2026-12-18

- **评审对象**：HEAD `6f35b29`（父 `62b53b8`），CR-025 §9 后续：10 条 Seed TTS 3.0 复刻声线映射，云端改 10 抽 8
- **复核范围**：只复核 `62b53b8..6f35b29` 的 delta（RFC-029 §1 / §4.1–4.3 / §7 / §8 AC5·AC7 的云端补注、Q-029-6、§10 / §11；`availableIds` 抽样池、云端路由接线与文档同步）；Round 1 已通过的 14 条 AC（WAV/manifest、导入器、sidecar 寻址、隔离等）不重查
- **评审方式**：全新上下文；只凭仓库文件并实跑；全量门禁 + 变异探针（唯一锚点、SHA-256 恢复）；未改实现、未 commit
- **最终结论**：**Reviewed**（无阻塞；F65 AC2 的原映射缺口按 CR-025 §9 新口径关闭）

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

- 全部探针恢复后再次 `pnpm test` 仍 135 files / 1345 tests + 9 files / 50 tests 全绿；恢复后的 `src/server/routes/games.ts` / `voice-pack.ts` / `volc-tts.ts` SHA-256 为 `56a3524e…` / `a31c213e…` / `fd292bc2…`，`git status --porcelain` 为空；随后重跑 e2e 23 passed（4.7m）。
- 首轮基线 134 files / 1325 + 9 / 50（Round 1 时点）；本轮 135 / 1345 + 9 / 50，delta 净增 3 tests，与 RFC-029 / RFC-030 的 2026-12-18 记录一致。`trace-check` 0 FAIL / 14 WARN（既有拆分 + F45 延后告警）。
- 本轮 delta 未改 `voice-pack/`、`audio/`、导入器与两个 sidecar（`git diff --stat 62b53b8..6f35b29 -- voice-pack audio services/voice/prepare_voice_pack.py services/voice/reference_lookup.py services/voice/server.py services/voice/mlx_server.py` 为空），20 条 WAV / 日语转写 / 寻址不重审。

### 2. Product Type 与范围

`PRD.md` 的 Product Type 为 **game（主）+ web app（交付形态）**。delta 只改服务端声线映射/选择与路由接线、测试和文档，无客户端、引擎、UI 或 HTTP 请求形状变化；玩法/响应式/无障碍专项 **N/A**。按 service/voice 路径检查：10 条池选择、确定性、隔离、本地 fallback 回归与文档一致性。

### 3. 逐条 delta AC 复核

| AC | 结论 | 会红的证据 |
|---|---|---|
| 5 每局 8 条不重复、同局固定、下一局可换（云端 10 条池补注） | **PASS** | `tests/server/voice-seed-tts.test.ts:321`：60 个 gameId、8 席 `vpack` 互异且都在 `vpack-01`…`vpack-10`、映射后 8 个 `S_` 互异、同局重复/JSON 克隆稳定、`patterns.size > 1`；`:292` 精确表 + 10 个 `S_` 互异；`:359` 本地仍 20 抽 8。**P2–P5** 全打红。 |
| 7 合成请求接线（默认云端补注） | **PASS** | `tests/server/voice-pack-route.test.ts:379` 真实 `buildApp` 对 8 个 AI 席位 POST，捕获 8 个云端 URL 是 8 个互异映射 `S_` 声线、全在 10 条映射内、不是 `S_FALLBACK_SINGLE`；用 20 条池会抽到未映射项的 gameId 作对照。**P1** 让路由忽略池 → 2 failed / 26 passed。 |
| 8 与 12 个旧声线共存 / 本地 fallback | **PASS** | 全量 135 / 1345 + 9 / 50；12 档案 `voice-profiles.test.ts`、显式 local 的 `voice-pack-route.test.ts`（8 席互异 + `audio/wav` + 旧 body）全绿。**P6** 把 10 条池无条件用于 local → `voice-pack-route.test.ts` 3 failed / 6 passed。 |

Round 1 已通过的 AC1–4、6、8–14 的 WAV/manifest、导入器、sidecar 白名单/寻址、隔离与回退路径未改（无对应文件 diff），沿用 Round 1 结论；本轮全量门禁与 e2e 未见回归。

### 4. Delta 判断（对应 lead 四问）

#### 4.1 新映射 + 10 抽 8 是否解决 F65 AC2 — **是（按 CR-025 §9 新口径）**

- `RFC-029` §1 已改写为「默认云端每局从 10 条已复刻映射声线抽 8 条互异、同局稳定；`vpack-11`…`vpack-20` 不进云端池；本地 fallback 仍 20 条」；AC5 第 5 条给出 8 个 `vpack` → 8 个 `S_` → 8 个互异声线的链路；AC7 默认云端补注与 RFC-030 §7/AC7 一致。
- 代码：`src/server/voice/volc-tts.ts:27-53` 的 10 条映射 / 10 条池与 `/tmp/voice-clone-map.json` 逐字一致（只读比对）；`src/server/voice/voice-pack.ts:372-395` 的 `availableIds` 先过滤包内 ID 并去重、池不足 8 抛错，`voiceAssignmentsForGame` 仍只读 `gameId` + seat 序 + `isPlayer`；`src/server/routes/games.ts:377-384` 仅 `resolveTtsProvider() === 'volc'` 传 10 条池，本地传 `undefined` → 20 条。
- 安全边界：既有 AC6 源码不读 role/personaId/alive/phase/seed/夜聊的测试全绿；本轮动态探针 4500 个 `playerSeat=1..9` × 500 布局都是 8 个互异映射值且玩家不分配，2000 个 gameId 的 10 条洗牌都是全排列；`src/shared` / `src/client` / `dist/client` 无 `S_*` 映射或 `SEED_TTS_MAPPED_VOICE_IDS` 标记。

#### 4.2 测试锁 — **核心有牙，新增边界分支无直接锁**

- **8 个映射声线互异**：`voice-seed-tts.test.ts:292/321` + 路由 `voice-pack-route.test.ts:379`；**P2**（映射撞值）→ 2 failed；**P3**（全席同声）→ 5 failed（3 files）。
- **同局固定 / 下一局可换**：同文件 `:344-356` 的重复、克隆、变 seed、patterns 断言；**P5**（`Math.random`）→ 5 failed（2 files）；**P4**（固定 gameId 洗牌）→ 1 failed。
- **无未映射回退**：路由 8 席 URL 断言 + 20 条池对照；**P1**（路由传 `undefined` → 20 条池）→ 2 failed / 26 passed。`resolveSeedTtsVoiceId` 对 `vpack-11`（未映射、无 env）返回 undefined、映射优先与 custom map 断言仍在旧测试中。
- **随机 / 安全边界**：旧 AC6 身份/seed/persona/纯函数测试全绿；本轮 4500 布局与 2000 gameId 动态探针逐项通过。新 `availableIds` 的**过滤 / 去重 / 池不足抛错**没有直接测试：**D1** 删过滤+去重、**D2** 删抛错后 3 个目标文件 28/28 全绿（非阻塞，见 §6）。
- **旧声线 / 本地 fallback**：`voice-seed-tts.test.ts:359` 的 20 条默认抽 8 + 旧 local 路由全绿；**P6** → 3 failed / 6 passed。

#### 4.3 旧声线 / 本地 fallback 是否仍过 — **是**

`pnpm test` 135 / 1345 + 9 / 50 全绿（含 `voice-profiles.test.ts` 的 12 项/映射/`voiceDirection` 不变、旧 local route、`voice-pack-selection` 20 条 8 抽 8 与身份不变），e2e 23 passed，selfplay 1 局 exit 0。**P6** 把云端池无条件用于所有 provider 会让 3 条 local 路由测试变红，证明「local 20 条」仍被锁。12 条旧档案与启动坏包降级未改。

#### 4.4 文档数字 / 状态是否一致 — **一致（1 处旧措辞，非阻塞）**

- 版本头：PRD v0.14、FEATURES v1.8、RULES v1.17、TEST-STRATEGY v1.48、RFCS v2.262；RFC-029 头部 `Implemented`（本轮改 `Reviewed`）。RFC-029 的 §1/§4/§7/§8/Q-029-6 的声线口径与 PRD FR-49/50、FEATURES F65 AC2/AC4、RUL-24、RFC-030 §7 一致；本 RFC 的来源行（`:45`）已更新为 v0.14/v1.8。
- TEST-STRATEGY 顶部 29 行求和实测 = 396 / 319 / 8，未因本轮增删 AC；RFC-029 AC5/AC7 两行改为 10 条池 + 云端补注，全部 `existing`。`trace-check` 实测 0 failure / 14 warning，与文档一致。
- 仍未改：`voice-pack/`、`audio/`、导入器与 sidecar 文件（diff 为空），所以 Round 1 的 20 条 WAV/日语转写/白名单证据仍然有效。
- **非阻塞旧措辞**：`RFC-029:416` 的 Q-029-3 仍写「有效包时全部替换为每局 20 抽 8」，没有写「local fallback」；同文件 §1 与 Q-029-6 已给出 2026-12-18 新口径，建议后续把该 Q 的措辞改成「本地 fallback 20 抽 8；云端 10 抽 8」。`TEST-STRATEGY.md:863/879` 与 RFC-029 / RFC-030 历史补记的「待 reviewer」也是上一时点自述，按 RFCS.md 状态列为准、下次文档同步清掉（非阻塞）。

#### 4.5 真实 API 冒烟只作证据 — **是**

RFC-029 §11（与 RFC-030 §12、CR-025 §9.3）把 2026-12-18 的 `vpack-02 → S_HDSEHLzo2` HTTP 200 / `audio/mpeg` 24621B / 839ms / 不输出 key 记为 **非自动门禁**的证据；它没有替代 fake fetch 的 AC 断言或变异探针，也没有声称 10 条声线都做过真实请求。本轮未读 `.env` key、未重跑真实 API；`/tmp/voice-clone-map.json` 的 10 项与源码一致只作佐证。建议余力时对另外 9 条映射各做一次证据性冒烟（非阻塞）。

### 5. 变异探针与恢复

本轮与 RFC-030 共用同一 delta 的 6 个变异探针 + 2 个诊断探针（完整注入/结果见 `reviews/REVIEW-RFC-030.md` Round 2 §5）；方法：唯一锚点计数 == 1、写后 SHA-256 变化、`finally` 写回原字节并比对、探针后 `git status --porcelain` 为空。重点结果：

| ID | 注入 | 定向结果 |
|---|---|---|
| P1 | `games.ts:378` 路由忽略 10 条池（`selectableVoiceIds = undefined`） | **2 failed / 26 passed（3 files）** |
| P2 | `volc-tts.ts:44` `vpack-02` 映射与 vpack-01 相同 | **2 failed / 13 passed** |
| P3 | `voice-pack.ts:391` 全席取 `order[0]` | **5 failed / 26 passed（3 files）** |
| P4 | `voice-pack.ts:389` 洗牌固定 gameId | **1 failed / 14 passed** |
| P5 | `voice-pack.ts:389` gameId 混入 `Math.random()` | **5 failed / 17 passed（2 files）** |
| P6 | `games.ts:378` local 也无条件用 10 条池 | **3 failed / 6 passed**（`voice-pack-route.test.ts`） |
| D1 | `voice-pack.ts:381-387` 删 `availableIds` 过滤 + 去重 | **28/28 全绿**（无直接锁） |
| D2 | `voice-pack.ts:388` 删池不足抛错 | **28/28 全绿**（无直接锁） |

全部探针已恢复；恢复后源文件 SHA-256 `56a3524e…` / `a31c213e…` / `fd292bc2…`，工作树 clean，复跑 `pnpm test` 全绿。无 commit。

### 6. 评审维度

- **RFC Adherence — PASS**：delta 的 AC5 / AC7 云端补注与 §1 同步正确；未改不该改的 sidecar/导入器/包资产；无范围外功能。
- **RULES Compliance — PASS**：RUL-24 的「云端 10 条池抽 8 / 本地 20 条 / 不依赖隐藏身份」与实现一致；SEC-5 / SEC-8 / ARCH-1 / ARCH-9 不变；`trace-check` 0 FAIL。旧 N1 属原有 non-blocking，不重开。
- **Security — PASS**：映射只在服务端；无新客户端输入面，无 key/转写/路径外泄；`dist/client` / `src/client` / `src/shared` 无映射标记；抽样仍只读 gameId + seat 序 + isPlayer。
- **Performance — PASS**：池 ≤ 20 的确定性洗牌，每请求 O(10–20)；不改缓存键、无额外 I/O。
- **Maintainability — NEEDS WORK（基线已接受的 N 项，不阻塞）**：核心实现与测试清楚，新增 `availableIds` 过滤/去重/不足抛错无直接测试（D1/D2）；旧 N1（提交的座位布局用例只用 playerSeat=1）仍存在；Q-029-3 旧措辞待同步。新增 3 个测试、删 1 个旧空表测试的变更与文档一致。

### 7. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：门禁全绿（typecheck / lint / format:check / build exit 0；135 / 1345 + 9 / 50；e2e 23 passed；selfplay 1 局；trace-check 0 FAIL / 14 WARN）。`6f35b29` 把 10 条复刻声线映射与 `SEED_TTS_MAPPED_VOICE_IDS` 接入云端抽样，实现 10 抽 8 / 同局固定 / 跨局可换 / 不抽 11..20 / 不单声线兜底，且本地 fallback 仍 20 抽 8；核心行为都有会打红的测试（P1–P6）。F65 AC2 的旧缺口在 CR-025 §9 新口径下关闭；真实 API 冒烟只作证据。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：补 `availableIds` 过滤/去重/池不足抛错的直接测试；把 Q-029-3 的 20 抽 8 措辞限定到本地 fallback；旧 N1 可补多 playerSeat 矩阵；可选再对另外 9 个 Seed 声线做真实 API 证据性冒烟。
- **状态**：RFC-029 → **Reviewed**。

## Round 3 -- 2026-12-18

**范围**：仅复核 CR-027（`1ae00e6^..1ae00e6`）中与 RFC-029 相关的窄 delta：默认云端声线来源从源码静态表迁到 `.env` 的 `VOLC_TTS_VOICE_IDS`、同池确定性抽样仍成立、20 条本地包与旧 12 档不变、`.env.example` 与文档 / 测试同步。Round 1–2 的 WAV / manifest / 导入器 / sidecar 寻址不重审。评审时 HEAD `1ae00e6`，初始工作树 clean。

**本轮实跑**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` exit 0；`pnpm test` unit+client **138 / 1378**、meta **9 / 50** 全绿；定向 5 个 voice 测试文件 **55/55**；定向 Chromium e2e **3 passed（41.7s）**；`trace-check.py` **0 FAIL / 15 WARN**。完整探针表与恢复证据见 `REVIEW-RFC-030.md` Round 3 §6（同一 CR-027 delta）。

### 1. RFC Adherence — PASS

- RFC-029 §1 / §4.1 / §4.3 / §7 / §8 AC5 / Q-029-6 的 env 口径已与实际代码一致：合法 env 时 `volcTtsVoicePool(env)` 仍返回同一 10 条逻辑池，由 `voiceIdForSeatInGame` 按 gameId 的确定性洗牌抽 8；非法 env 时 pool 为 null，不进入 `order` 抽样，路由失败而不是用单声线补 8。`voice-seed-tts.test.ts:397-429` 证明合法 env 下 8 个 vpack 互异、8 个 `S_TEST_*` 互异、同局重复 / JSON 克隆稳定、跨局可换；`:431-447` 仍锁本地 20 条池。
- 本地 fallback 未被 env 配置变化影响：`volcTtsVoicePool(env)` 只在 volc provider 分支使用；local selector 或旧无 key local 路径仍不传池。`voice-pack-route.test.ts` 的 local 用例与 `voice-seed-tts.test.ts` 的 20 抽 8 用例全绿；旧 12 档测试未改且全绿。
- 真实 `S_` 字面量扫描：`src/` / `tests/` / `.env.example` / `dist/` 0 命中；本机 `.env` 有 10 个互异值、顺序与旧表一致且未入库（不打印值）。`.env.example` 只放 `S_YOUR_VOICE_*` 占位并明确「按 vpack 顺序、恰好 10 个、不要提交 .env」。
- 文档版本引用与状态：PRD v0.16、FEATURES v1.10、RULES v1.18、TEST-STRATEGY v1.50、RFC-029 / 030 / 031 新补记和 CR-027 都写同一「env 10 抽 8 / 本地 20 抽 8 / 非法 503」口径；旧 Round 1–2 验收未在本轮被误引为 env 行为证据。

### 2. RULES Compliance — PASS

未改引擎 / 状态 / 事件 / 客户端 / 共享契约；ARCH-1、ARCH-9、SEC-5、RUL-21、RUL-24 的既有约束不变。抽样仍只读 `gameId` 与座位顺序；声线值只在服务端，不下发客户端。`trace-check.py` 0 FAIL。

### 3. Security — PASS

新增 env 只服务端读取，真实值只在本机 gitignored `.env`，`.env.example` 无真实 ID；非法配置响应只有固定错误，不泄露数量 / 值 / key；无新增客户端字段或日志。既有 key / 参考音频隔离测试全绿。早期历史文档仍有旧值的问题见 N-R3-2（非阻塞，且不是运行路径）。

### 4. Performance — PASS

每次抽样至多对 10 条池做 O(10) 确定性洗牌；env 解析也是固定 10 项，无新增 I/O、请求或状态。缓存键仍含解析后的 Seed 声线，非法时在缓存 / fetch 前退出。

### 5. Maintainability — PASS（非阻塞）

同一逻辑池、resolver、路由分支和测试夹具集中清楚；新增测试对缺省 / 9 / 11 / 空项 / 重复、顺序 / trim / 8 席互异均有直接锁，10 个定向探针全部打红（含 P4 反转顺序、P5 单声线回落、P7 synth 池、P8/P9 postmortem 池）。非阻塞：N-R3-1（重复值仅测完全相同，未锁 trim 后重复）与 N-R3-2（PRD D61 / `.env.example:1` 的「真实声线 ID 都不进仓库」绝对表述与历史文档保留旧值不符）同 `REVIEW-RFC-030.md` Round 3 §7；不影响本轮验收。

### 6. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-027 只是把 RFC-029 云端 10 条的来源改为 env，逻辑池与确定性 8 抽仍是原路径；合法 env 的 8 席互异 / 同局稳定 / 跨局可换仍有测试，本地 20 条与旧 12 档回归全绿。门禁、全量测试、定向 e2e 与 10 个应红探针均通过，源码 / 测试 / 示例 / dist 无真实 `S_` 字面量；无阻塞，仅有非阻塞测试边界与文档措辞建议。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：补 trim 后重复值的直接用例；后续 docs 收口把「真实值不入仓库」限定为本次运行路径 / 示例不落值并说明历史记录保留。
- **状态**：RFC-029 → **Reviewed**。本轮只追加 Round 3 与状态行，未改源码、未 `git commit`。

## Round 4 -- 2026-12-18

**范围**：仅复核 CR-028（`2fa6857..38cb559`，commit `38cb559`）的窄 delta：`availableIds` 改为必填且只允许 10 条 env 云端池（无 20 条默认池）、`vpack-11`…`vpack-20` 只留数据、坏包 / 非法配置 `voiceTts=false` + 503 + 0 fetch 且不再降级到旧 12 档人格声线、离线导入工具与 `audio/` / `voice-pack/` 的保留，以及测试 / 文档同步。Round 1–3 已闭合的 manifest / WAV / 导入器 / env 解析不重审。评审时 HEAD `38cb559`，初始工作树 clean。

**本轮实跑**：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` exit 0；`pnpm test` unit+client **138 files / 1373 tests passed**、meta **8 files / 43 tests passed**；定向 7 个 voice / isolation 测试文件 **61/61**；定向 Chromium e2e **3 passed（35.1s）**；`trace-check.py` **0 failure(s) / 15 warning(s)**。`du -sk services/voice` = **32 KiB**；`git ls-files audio` = 20、`voice-pack` = 21；`git diff 2fa6857 38cb559 -- audio voice-pack` 为空，`find audio voice-pack -type f | sort` 清单 SHA-256 = `b963e4c645e95461ba862b7830b8e175434c3920579ea004590fa4bd760829b9`（未改字节）。完整探针表与证据见 `REVIEW-RFC-030.md` Round 4 §6。

### 1. RFC Adherence — PASS

| 受影响 AC | 「会红」证据 |
|---|---|
| 1 / 2 / 3 / 10 / 11 / 12（数据与来源） | 仅做保留核对：`audio/` 20 源与 `voice-pack/` 21 生成物 git 跟踪且字节未改（清单摘要同上），`tests/server/voice-pack.test.ts`、`voice-pack-import.test.ts` 全量通过；`vpack-11`…`vpack-20` 只作来源数据（10 条池测试与 AC5 一起锁）。旧内容不重审。 |
| 4 清单校验与启动 fail-safe | `tests/server/voice-pack-route.test.ts:246-325`：坏包 `buildApp` 仍成功、`voiceTts=false`、合成 503 `TTS_UNAVAILABLE`、0 fetch、只记一条不含路径 / 转写的日志；有效包一次性只读；**P2** / **P3** / **P10** 打红（1 failed each）。 |
| 5 每局 10 抽 8、同局固定、下一局可换 | `tests/server/voice-pack-selection.test.ts:29-100`（60 个 gameId × 8 席互异，全部在 10 条池）；`voice-pack-route.test.ts:168-214`（8 个互异 `S_TEST_*`、同席跨阶段同一 `vpack`）；**P7**（忽略 `availableIds`、回退 20 条）→ 12 failed / 5 files；**P5**（未映射回退固定值）→ 8 failed。 |
| 7 合成请求接线（云端） | `tests/server/voice-pack-route.test.ts:135-214`（200 `audio/mpeg`、请求声线 = 该席抽样 env 映射、instruction 一致）；`:215-244`（配置有效时 403 / 404 / 400 保持且 0 fetch）；`voice-synth-route.test.ts:143-202`（无 key / 缺省 / 2 项 / 重复 → `voiceTts=false`、503、0 fetch）。**P1** → 3 failed、**P6** → 1 failed。 |
| 8 旧 12 档与 20 条本地 fallback 已删除 | `tests/server/voice-tts.test.ts:96-105`（空 `packedVoiceId` → 400、不回人格声线，**P6** 打红）；`voice-seed-tts.test.ts:193-215`（`vpack-11` / 旧 `voice-careful` 不明映射 → `TTS_UNAVAILABLE`、0 fetch，**P5** 打红）；`tests/security/voice-isolation.test.ts:62-80` 锁旧标识 0 命中；`src/server/voice/profiles.ts` 已删。 |
| 9 本地 TTS 依赖已清理 | `tests/security/voice-isolation.test.ts:39-100`：`services/voice` 无 `server.py` / `mlx_server.py` / `requirements*.txt` / `download_model.py` / `prepare_references.py` / `reference_lookup.py` / `references/` / `.venv*` / `CosyVoice/` / `models/` / `__pycache__`、`package.json` 无旧 `voice:*` 脚本、e2e 不再读 references、内嵌静音 WAV；`tests/security/voice-pack-isolation.test.ts:87-103` 断言 services/voice 恰余 `README.md` + 两个离线工具；**P10** 重建 `server.py` → 1 failed。磁盘上 32KiB、ignored 无残留。 |
| 13 失败回退不变 | 云端 500 → 503 `TTS_ERROR`（`voice-pack-route.test.ts:327-350`）、超时 / 离线（`voice-synth-route.test.ts:204-300`）、配置非法 → 503 + 0 fetch；客户端既有 `voice-stage.test.tsx` 回退链全量通过，`VoiceStage.tsx` 只改注释。 |
| 14 旧链路回归 | 全量 unit+client 138 / 1373、meta 8 / 43、定向 e2e 3 passed；`voice-direction.test.ts`、`voice-stage`、`voice-gate`、`voice-visibility` 全绿；`audio/`、`voice-pack/` 与离线导入工具保留。 |

文档：§1 / §2 / §4.1–4.3 / §5（标记删除）/ §7 / §8 AC4/5/7/8/9/13/14 已同步到「`availableIds` 必填、仅 10 条池、无 20 条默认池、坏包无旧人格降级」；§8 AC1 的 `audio/` / `voice-pack/` 保留声明与磁盘一致。**N-CR028-2**：§3.2 `:138-139` 还留一句「CosyVoice 的 instruct 模式用 `ref_audio + instruction`」的旧引擎理由（历史 Notes 已按文件头注记属历史），见 `REVIEW-RFC-030.md` Round 4 §7。

### 2. RULES Compliance — PASS

未改引擎 / 状态 / 事件 / 投影 / `src/shared` / 客户端逻辑；ARCH-1 / ARCH-9 / SEC-5 / RUL-21 不变。`availableIds` 必填、无 20 条默认池只有云端 10 条池；抽样纯函数、不读身份 / 人格，AC6 的测试仍绿。RUL-24 的「参考音频 / 转写 / 清单不上云、不入事件 / LLM / client」由 `voice-pack-isolation.test.ts` 与 `voice-seed-tts.test.ts` 的严格 body 锁定。`trace-check.py` 0 FAIL。

### 3. Security — PASS

坏包只记一条不含转写 / 绝对路径的日志并让实例 `voiceTts=false`、503，不再降级到旧声线或本地路径；缺 key / 非法列表都只回固定 503，不泄露数量 / 值 / key。`voice-pack-isolation.test.ts`：`GET /voice-pack/...` 404、无静态 / 上传端点、`src/shared` / client / AI 无 `vpack-` / 转写。`src/server/voice/` 的 `audio/wav` 旧本地路径 0 命中。`VOLC_TTS_VOICE_IDS` 真实值不打印、不入库。

### 4. Performance — PASS

本地模型 / venv / 参考目录全部移除，`services/voice` 32KiB；`availableIds` 池从 20 缩到 10，每次确定性抽样仍 O(10)；坏包 / 非法配置在 fetch 前退出。无新增 I/O 或状态字段，`audio/`、`voice-pack/` 仍只由既有加载器读一次。

### 5. Maintainability — PASS（一处共享非阻塞）

`voiceAssignmentsForGame` / `voiceIdForSeatInGame` 的 `availableIds`、`voiceSynthesisRequest` 的 `packedVoiceId` 都必填；`VOICE_PACK_IDS` 已无默认抽样入口（仅 `deterministicVoiceOrder` 需显式传池）；`profiles.ts` 与旧 12 档测试删除、`voice-direction.test.ts` 保留指令测试。共享非阻塞 **N-CR028-1**（postmortem 坏包分支无测试，P9 全绿）与本文件 **N-CR028-2** 见 `REVIEW-RFC-030.md` Round 4 §7；不影响本轮验收。

### 6. Overall Risk Level, Summary, Blocking Issues

- **Overall Risk Level**：**Low**
- **Summary**：CR-028 让 RFC-029 的声线包只服务云端 10 条池：`availableIds` 必填、20 条默认池 / 旧 12 档 / 本地 fallback 已从规范与代码删除，坏包 fail-safe 与 10 抽 8 都有会红的测试；`audio/` 20 源与 `voice-pack/` 21 生成物、两个离线导入工具按用户取舍保留，清单 SHA-256 与 CR-028 记录一致。门禁、全量测试、定向 e2e、trace-check 与 8 个打红探针通过；无阻塞，只有共享的 postmortem 坏包测试缺口与一句文档残留。
- **Blocking Issues**：**无**。
- **Improvement Suggestions（非阻塞）**：补 N-CR028-1（postmortem 坏包 503 / 0 fetch 用例）；改 N-CR028-2（RFC-029 §3.2 的 CosyVoice 旧理由）。
- **状态**：RFC-029 → **Reviewed**。本轮只追加 Round 4 与状态行，未改源码、未 `git commit`。
