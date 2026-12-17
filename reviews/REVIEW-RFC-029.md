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
