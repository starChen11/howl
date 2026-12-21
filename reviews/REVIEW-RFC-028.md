# REVIEW · RFC-028（玩家语音输入）

## Round 1 -- 2026-12-21

- **评审范围**：分支 `rfc/028-player-voice-input`，提交 `c0a7429`（规格与测试计划）与 `fff61d1`（实现与测试）
- **评审身份**：全新上下文独立评审 subagent（未参与本 RFC 实现）
- **依据文件**：`PRD.md` v0.18（FR-45 / D2 / FR-19）、`FEATURES.md` v1.12（F61）、`RULES.md` v1.19、`RFCS.md` v2.286、`RFCs/RFC-028-player-voice-input.md`、`TEST-STRATEGY.md` v1.61（`## RFC-028`）
- **整体结论**：**Changes requested**（存在 **2 项阻塞项 B1、B2** 与 8 项非阻塞建议 N1–N8）
- **Product Type**：依据 `PRD.md` 的 Product Type 段（**game + web app**）。
  - **适用并已检查**：通道隔离与纯前端边界（`ARCH-1`/`ARCH-9`/`RUL-20`/`RUL-23`/`RUL-24`）、响应式布局（360×720 与 1280×800）、无障碍（`A11Y-1~4`、双态对比度、`prefers-reduced-motion`）、浏览器支持与不支持降级、首屏加载预算（`pnpm test:perf`）、输入校验与防绕过、零密钥/零声线包泄漏。
  - **显式跳过**：平台认证（纯浏览器交付）、帧预算与目标硬件（无实时渲染循环）、手柄等专用输入设备（仅键盘/鼠标/触屏）、存档/读档版本化（无中途存档）、账号与登录（匿名会话）、按资源授权（单人对局）、SEO（无公开内容页）、离线可用/多端同步（依赖 LLM API）、引擎规则裁决 `ARCH-11`（本 RFC 未触碰 `src/engine/` 与规则逻辑）。

---

## 1. 实跑验证输出

> 注：本机 PowerShell 默认 PATH 未含 `pnpm`，所有命令显式注入 `C:\Users\10713\AppData\Local\Programs\nodejs` 后执行；使用 Node 进程验证时均确认使用该目录的 `node.exe`。

| 命令 | 结果 | 关键真实输出 |
|---|---|---|
| `pnpm typecheck` | PASS (`exit 0`) | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint` | PASS (`exit 0`) | `eslint .` |
| `pnpm format:check` | PASS (`exit 0`) | `All matched files use Prettier code style!` |
| `pnpm build` | PASS (`exit 0`) | `dist/client/assets/index-CjFSgFXK.css 55.67 kB \| gzip: 10.30 kB`, `ReplayPage-CnpUoRgd.js 42.69 kB`, `App-97bE2_Nb.js 204.51 kB`, `index-xYn05ZCo.js 231.97 kB`, `dist/server/index.js 358.15 kB` |
| `pnpm exec vitest run --project client` | PASS (`exit 0`) | `Test Files 35 passed (35) / Tests 303 passed (303)`（探针前 `7.60s`，探针后复跑 `6.62s`） |
| `pnpm exec vitest run --project unit tests/server tests/shared tests/engine tests/security` | PASS (`exit 0`) | `Test Files 110 passed (110) / Tests 1109 passed (1109)`（探针前 `11.01s`，探针后复跑 `9.36s`） |
| `pnpm test`（未过滤全量） | FAIL (`exit 1`, 既有 Windows 基线) | `Test Files 1 failed \| 147 passed (148) / Tests 1 failed \| 1433 passed (1434)`；唯一失败：`tests/helpers/source-scan.test.ts:60`（NTFS 遍历大小写排序：`expected [ 'a.ts', 'B.tsx' ] to deeply equal [ 'B.tsx', 'a.ts' ]`），短路导致未跑 `--project meta` |
| `pnpm exec vitest run --project meta tests/meta/build.test.ts` | PASS (`exit 0`) | `Test Files 1 passed (1) / Tests 6 passed (6)`（探针后复跑 `1.41s`） |
| `pnpm test:perf` | PASS (`exit 0`) | `3 passed (4.2s)`；首屏无复盘/流式/模型地址，冷启动 5 次中位数 `1.2s ≤ 2000ms` |
| Playwright Chromium（`browsers` / `postmortem` / `replay` / `voice-input` / `voice`） | PASS (`exit 0`) | `6 passed (2.2m)`，其中 `voice-input.spec.ts` `53.8s` |
| Playwright Chromium `tests/e2e/game.spec.ts` | 首次 19/20，单跑重测 PASS | 首次三路并行负载下 `game.spec.ts:70` 因语音播报尚未结束（`error-context.md` 显示 `播放中 · 还有 1 条`、`语音播报结束后自动显示输入区…`）触发 `waitForMyTurn` 超时；单独重跑 `-g "RFC-033 AC-4"` → `1 passed (41.1s, 用例 37.2s)` |
| Playwright Firefox `tests/e2e/browsers.spec.ts` | PASS (`exit 0`) | `2 passed (32.9s)` |
| `node scripts/verify-skills.mjs` | PASS (`exit 0`) | `OK：21 个固化技能与 lock 一致，Antigravity 桥接配置完整` |
| `node scripts/trace-check.mjs .` | PASS (`exit 0`) | `71 requirements, 68 features, 90 rules, 34 RFCs / 0 failure(s), 16 warning(s)`（含 `RFC-028 is implemented but not reviewed`） |
| `git diff main -- src/engine src/server voice-pack package.json` | PASS（空输出） | 引擎、服务端、内置声线包、`package.json` 零改动 |
| 完整 `meta`（含 `voice-pack-import.test.ts`、`commands.test.ts`、`coverage.test.ts`） | **unverified** | 既有 Windows 基线（缺 `py`/`ffmpeg` 及 NTFS 排序差异致级联） |
| `--coverage`（`TEST-2`） | **unverified** | `src/engine/` 零改动，本机 `coverage.test.ts` 受 `source-scan.test.ts:60` 影响 |
| `tests/e2e/voice-tts.spec.ts` / WebKit | **unverified** | 既有 Windows 时序基线与未安装 WebKit（RFC-028 未触碰 TTS 合成路径） |
| `pnpm selfplay` | **unverified**（N/A） | 本 RFC 零改 `src/engine/` 与 `src/server/` |

---

## 2. 逐条验收标准核对（AC-1 ~ AC-10：「会红 / 不会红」）

| AC | 要求摘要 | 对应测试与实际断言 | 退化时会红吗？ | 结论 |
|---|---|---|---|---|
| AC-1 | `SpeechInput`（覆盖白天/警长/PK/归票/遗言）原生「语音输入」按钮（`aria-pressed`），点击切「停止录音」，再点 `stop()` 恢复 | `voice-input.test.tsx:93-191`、`ux-fixes.test.tsx:195-230`、`GameFooter.tsx:179` 统一复用 `SpeechInput` | **会红**（M4/M7/M15 RED） | PASS |
| AC-2 | `NightAction`（`pending="chat"`）与 `PostmortemTurn`（提问/回答）/`PostmortemStages`（感想）均提供语音入口且可独立起停；`Notepad` 无语音按钮 | `voice-input.test.tsx:225-393`；全客户端 `<input>`/`<textarea>` 静态排查确认无遗漏发言处 | 入口/续拼/记事板排斥 **会红**（M4/M14/M23 RED）；三个副输入点未单独断言点击「停止录音」调 `stop()`（轻微，见 N5） | PASS（附 N5） |
| AC-3 | 实时预览 `role="status"` 不污染 `onDraft`/提交；最终结果追加拼接已有草稿并同步 `onDraft`；手动提交前 0 次提交 | `voice-input.test.tsx:93-191`、`voice-input.spec.ts:117-167` | 单次 `onFinal` 与混合 `onresult` **会红**（M2/M4/M8/M14/M19/M23 RED）；但受控组件同 tick 连续 `onFinal` **存在代码缺陷会丢段**（见 **B2**） | **FAIL（B2）** |
| AC-4 | `SpeechInput` 超 300 字禁用主提交并提示，**删减后可正常提交**；**录音中点击提交、跳过或组件卸载时自动停止识别会话** | `voice-input.test.tsx:193-222, 226-275` | **部分不会红！** 点「过」（M26）、卸载（M6）、`SpeechInput` 超 300 字禁用（M9）、`NightAction` 离场（M18）与提交（M25）会红；**但 `SpeechInput` 主提交/Enter 停麦（M10）、`SpeechInput` 删减后可提交、`NightAction` 超 300 字禁用（M11，标题声称已测但正文空缺）、`PostmortemTurn` 切题停麦（M12）/ 结束拷问停麦（M24）/ 回答超 500 字禁用（M13）/`PostmortemStages` 感想超 500 字禁用（M22）全部 GREEN！** | **FAIL（B1）** |
| AC-5 | 不支持浏览器禁用并带中文说明且打字正常；`not-allowed`/`service-not-allowed`/`no-speech`/`audio-capture`/`network`/`start()` 抛错均输出中文 `role="alert"`（无裸英文码）、保留草稿、恢复非录音态且不阻塞打字；`aborted` 静默 | `voice-input.test.tsx:396-492`、`voice-input.spec.ts:144-155` | **会红**（M1/M3/M5/M20 RED）；仅 `default`/`unknown` 分支未测（M21 GREEN）且 `service-not-allowed`/`no-speech`/`audio-capture` 未经适配器端到端跑一遍（见 N3） | PASS（附 N3） |
| AC-6 | `speech-input.ts` 导出 `SpeechInputEngine` 与 `browserSpeechEngine`；UI 组件不直接引用 `SpeechRecognition` | `voice-input.test.tsx:494-509` + 评审手工全仓扫描 `src/` | **会红**（静态扫描仅列 6 文件，建议扩为全 `src/client/`，见 N4） | PASS（附 N4） |
| AC-7 | 原生 `<button type="button">`、`aria-pressed`、`.button--recording` 遵守 `prefers-reduced-motion`、双态对比度 ≥ 4.5:1、360×720 与 1280×800 无横滚不裁切 | `a11y.test.tsx:142-307, 338-343`、`voice-input.spec.ts:92-113` | 减动效与 `aria-pressed` **会红**（M15/M16 RED）；`voice-input.spec.ts` 仅校验 `DAY_SPEECH`，未检狼聊与赛后操作条 360px 视口（见 N5） | PASS（附 N5） |
| AC-8 | `src/engine/`、`src/server/`、`voice-pack/`、`package.json` 零改动；客户端与构建产物零 `voice-pack`/`vpack-`；`VoiceGate`/`TurnGate` 回归全绿；新增与修改前端文件 ≤ 400 行 | `git diff` 为空；`src/client` 与 `dist/client` 正则扫描 0 命中；`voice-pack-isolation`、`no-hardcoded-terms`、`voice-stage`、`turn-status`、`a11y` `STYLE-6` 全绿；实际最高 `NightAction.tsx` 355 行 | **会红**（既有安全与 `STYLE-6` 测试）；`RFC-028 §6.2` 记录的 8 个文件行数轻微漂移（见 N7） | PASS（附 N7） |
| AC-9 | Playwright 注入假 `SpeechRecognition` 跑通真浏览器主路径与双视口零横滚 | `tests/e2e/voice-input.spec.ts`（Chromium `53.8s` PASS） | 覆盖手打 → 预览 → 续拼不自动提交 → `network` 中文报错保留草稿 → 手动提交 → 1280×800/360×720 零横滚 | PASS |
| AC-10 | 全量门禁与追踪脚本全绿 | 见第 1 节实跑表 | 本机可跑门禁均通过；未过滤 `pnpm test`、完整 `meta`、`--coverage`、`voice-tts.spec.ts`、WebKit 如实记录既有 Windows 基线 | PASS（含既有 Windows `unverified`） |

---

## 3. 上一轮阻塞项双向验证

**N/A** —— 本轮为 RFC-028 Round 1 首次独立评审，无往轮 `reviews/REVIEW-RFC-028.md` 记录。

---

## 4. 变异探针清单与结果

> 探针脚本对每个目标文本校验**唯一命中**并确认注入后文件 SHA-256 变更；执行完毕在 `finally` 中按原始字节恢复并断言 SHA-256 完全一致。探针前曾出现一次未加 `nodejs` PATH 的运行错误，已立即识别丢弃并在正确 PATH 下完整重跑全部 26 项真实 Vitest 探针。探针完成后 `git status --porcelain` 与 `git diff -- src tests` 为空，并重跑 `client`（35/35，303/303）、过滤 `unit`（110/110，1109/1109）、`meta/build`（1/1，6/6）全部通过。

| ID | 文件与注入改动 | 定向测试 | 结果 | 判读 |
|---|---|---|---|---|
| M1 | `speech-input.ts`: `'network'` 错误消息改为 `rawError ?? 'network'` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 中文映射有锁 |
| M2 | `speech-input.ts`: `onresult` 去掉 `finalText` 分支，全进 `interim` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 混合结果拆分有锁 |
| M3 | `speech-input.ts`: 去掉 `instance.start()` 的 `try/catch` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 同步启动异常兜底有锁 |
| M4 | `use-voice-input.ts`: `onFinal` 移除 `onAppendRef.current(text)` | `voice-input.test.tsx` | **RED** (`4 failed / 3 passed`) | 追加链路有强锁 |
| M5 | `use-voice-input.ts`: `aborted` 也调用 `setError` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | `aborted` 静默收尾有锁 |
| M6 | `use-voice-input.ts`: 卸载 cleanup 移除 `current?.abort()` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 卸载停麦有锁 |
| M7 | `use-voice-input.ts`: `stop()` 改为也递增 `sessionTokenRef` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 柔和停麦冲刷尾句有锁（D-1） |
| M8 | `SpeechInput.tsx`: `${previous}${segment}` 改为覆盖 `segment` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 主发言区续拼有锁 |
| M9 | `SpeechInput.tsx`: 主提交 `disabled={over}` 改为 `false` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 主发言区超 300 字禁用有锁 |
| **M10** | `SpeechInput.tsx`: `submitDraft()` 移除 `voice.abort()` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | **盲区（B1）**：AC-4 主提交/Enter 停麦无锁 |
| **M11** | `NightAction.tsx`: 狼聊 `disabled={charCount(chatDraft) > SPEECH_MAX_CHARS}` 改为 `false` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | **盲区（B1）**：测试标题称「超 300 字拦截」，实际未测 |
| **M12** | `PostmortemTurn.tsx`: `useEffect([questionKey])` 置空不调 `abortVoice()` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | **盲区（B1）**：切题/切轮次停麦无锁 |
| **M13** | `PostmortemTurn.tsx`: 回答按钮移除 `answerOver \|\|` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | **盲区（B1）**：赛后回答超 500 字拦截无锁 |
| M14 | `PostmortemStages.tsx`: 感想 `onAppend` 改为覆盖 `segment` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 感想续拼有锁 |
| M15 | `VoiceInputButton.tsx`: `aria-pressed={listening}` 改为 `undefined` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | `aria-pressed` 有锁 |
| M16 | `controls.css`: 移除 `@media (prefers-reduced-motion: reduce)` 下 `.button--recording` 规则 | `a11y.test.tsx` | **RED** (`1 failed / 15 passed`) | 减动效规则有锁 |
| **M17** | `speech-input.ts`: `onresult` 移除 `if (ended) return;` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | 诊断（N2）：适配器结束后迟到结果防护无锁 |
| M18 | `NightAction.tsx`: 移除 `if (pending !== 'chat') abortChatVoice();` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 狼聊离场停麦有锁 |
| M19 | `SpeechInput.tsx`: 移除 `onDraft?.(next);` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 草稿同步有锁 |
| M20 | `VoiceInputButton.tsx`: `disabled={unavailable \|\| disabled}` 改为 `disabled={disabled}` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 不支持禁用有锁 |
| **M21** | `speech-input.ts`: `default`/`unknown` 错误消息改为 `rawError ?? 'unknown'` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | 诊断（N3）：未知错误码映射分支无测试 |
| **M22** | `PostmortemStages.tsx`: 感想按钮 `disabled={speechOver}` 改为 `false` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | **盲区（B1）**：感想超 500 字拦截无锁 |
| M23 | `PostmortemTurn.tsx`: 回答 `onAppend` 改为覆盖 `segment` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 回答续拼有锁 |
| **M24** | `PostmortemTurn.tsx`: 「结束我的拷问」移除 `voice.abort()` | `voice-input.test.tsx` | **GREEN** (`7 passed`) | **盲区（B1）**：结束拷问停麦无锁 |
| M25 | `NightAction.tsx`: 狼聊 `onSubmit` 移除 `chatVoice.abort()` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 狼聊提交停麦有锁 |
| M26 | `SpeechInput.tsx`: 「过」按钮移除 `voice.abort()` | `voice-input.test.tsx` | **RED** (`1 failed / 6 passed`) | 主发言区跳过停麦有锁 |

汇总：**26 项探针中 18 项 RED（有效捕获）、8 项 GREEN（M10/M11/M12/M13/M22/M24 归入 B1；M17 归入 N2；M21 归入 N3）**。

---

## 5. AC 之外的风险排查（`REVIEW-PROMPT.md` §4）

- **合法时序/并发**：
  1. **受控组件同 tick 连续 `onFinal` 丢段（B2）**：`PostmortemTurn.tsx:50-59` 与 `PostmortemStages.tsx:99-104` 在 `onAppend` 内直接拼接 render 闭包 prop（`humanAnswer` / `question` / `speechDraft`），`useVoiceInput` 的 `onAppendRef` 只在 re-render 后更新，挡不住同一事件循环连续派发两次 `onFinal`，后一段会覆盖前一段。
  2. **`stop()` 清空 `sessionRef` 致后续 `abort()` 漏调底层（N1）**：`use-voice-input.ts:51-66` 中 `stop()` 在浏览器触发 `onend` 前就把 `sessionRef.current` 置为 `null`；此时若用户立即提交/跳过/卸载或再点「语音输入」，虽然 `sessionTokenRef` 丢掉了 JS 侧回调，但旧识别实例的 `instance.abort()` 不会被调用，可能短暂占用麦克风或与新实例并发冲突。
  3. **`instance.onend` 缺 `ended` 守卫（N2）**：`speech-input.ts:191-194` 未检查 `if (ended) return;`，真实浏览器在 `onerror`（置 `ended = true`）后紧接着派发 `onend` 时，会重复触发一次 `callbacks.onInterim('')`。
- **可见性泄漏**：无。本 RFC 纯客户端且不改变任何事件流、投影、服务端状态或 `VoiceGate`/`TurnGate`；全量排查确认 `src/client` 与 `dist/client` 零 `voice-pack`/`vpack-` 引用；`Notepad` 保持纯文字且无语音入口。
- **规则缺口（`ARCH-11`）**：N/A（未改引擎与规则逻辑）。
- **跨 RFC 契约**：与 `RFC-025`（语音播报同步）、`RFC-023`/`RFC-031`（赛后拷问与克隆声线）、`RFC-032`/`RFC-033`/`RFC-034`（视觉与无障碍）完全正交，无冲突。`TEST-STRATEGY.md` 总览表独立求和确认 `34 RFC / 460 AC / 382 计划行 / 6 人工` 精确匹配。
- **文档与数字漂移（N7）**：`RFC-028 §6.2` 记录的 8 个文件行数全部偏小 1–12 行（真实行数：`speech-input.ts` 230、`use-voice-input.ts` 133、`VoiceInputButton.tsx` 61、`SpeechInput.tsx` 130、`NightAction.tsx` 355、`PostmortemTurn.tsx` 218、`PostmortemStages.tsx` 228、`controls.css` 284），均仍远低于 400 行上限。`RFC-028 §6.3` 对 AC-4 的 `Verified` 描述与实际测试覆盖不符（见 B1）。

---

## 6. 各维度结论

### 1. RFC ADHERENCE
- **Verdict**: **FAIL**
- **Findings**:
  - `RFC-028` AC-4 要求「删减后可正常提交；录音中点击提交、跳过或组件卸载时自动停止识别会话」，`§6.3` 标 `Verified` 并声称「录音中点提交/『过』/切换阶段/卸载均自动调用 `abort()`」；实际 `tests/client/voice-input.test.tsx:193-275` 存在多处未锁/空缺（M10/M11/M12/M13/M22/M24 全 GREEN，详见 B1）。
  - `RFC-028 §6.1 D-3` 承诺受控组件（`PostmortemTurn` / `PostmortemStages`）也能稳定把分段语音追加到最新草稿后，但 `PostmortemTurn.tsx:50-59` 与 `PostmortemStages.tsx:99-104` 非函数式拼接在同 tick 连续 `onFinal` 时会丢段（详见 B2）。
  - `RFC-028 §6.2` 文件行数有 1–12 行轻微漂移（N7）。
  - 偏离记录 D-1 ~ D-4 清晰合理，尤其是 D-4（复用既有 `actions.css`/`postmortem.css` 的 `flex-wrap: wrap` 而未动 `game.css`/`postmortem.css`）核查属实。
- **Suggestions**: 修复 B1 与 B2，并同步更新 `RFC-028 §6.2` 真实行数。

### 2. RULES COMPLIANCE
- **Verdict**: **NEEDS WORK**
- **Findings**:
  - `ARCH-1` / `ARCH-9` / `SEC-4` / `RUL-20` / `RUL-23` / `RUL-24` / `DOC-2` 均严格遵守（零改引擎/服务端/依赖，服务端字数上限仍兜底）。
  - `TEST-1` 违背：AC-4 的核心条款（主提交停麦、删减后可提交）及 `voice-input.test.tsx:226` 标题宣称的 `NightAction` 超 300 字拦截缺乏对应断言（B1）。
  - `STYLE-6`：全部新增与修改 `src/client/` 文件 ≤ 355 行达标；仅 `tests/client/voice-input.test.tsx` 510 行（与仓库内 28 个既有 >400 行测试文件一致，AC-8 限定前端文件，不阻塞）。
- **Suggestions**: 补齐 B1 缺失测试；`N4` 扩充 AC-6 静态扫描到整个 `src/client/`。

### 3. SECURITY
- **Verdict**: **PASS**
- **Findings**: 零新增 API Key、零音频上传服务端、零 `voice-pack`/`vpack-` 引用、不改变 `project()` 视野与 `Notepad` 隐私隔离；错误消息全部映射为固定中文文案，不回显浏览器原始报错字符串（仅 `default` 分支缺测试 lock，见 N3）。
- **Suggestions**: 补一条 `unknown` 错误码分支测试（N3）。

### 4. PERFORMANCE
- **Verdict**: **PASS**
- **Findings**: `pnpm test:perf` 3/3 通过，5 次冷启动中位数 `1.2s ≤ 2000ms`；零新增依赖与网络请求；`App` chunk 增量极小。
- **Suggestions**: 无。

### 5. MAINTAINABILITY
- **Verdict**: **NEEDS WORK**
- **Findings**:
  - `speech-input.ts` / `use-voice-input.ts` / `VoiceInputButton.tsx` 职责清晰、复用良好、零死代码。
  - `PostmortemTurn.tsx:50-59` / `PostmortemStages.tsx:99-104` 非函数式草稿拼接存在同 tick 丢段风险（B2）；`use-voice-input.ts:51-66` `stop()` 清空 `sessionRef` 致后续 `abort()` 漏调底层（N1）；`speech-input.ts:191-194` `onend` 缺 `ended` 守卫（N2）；`PostmortemStages.tsx:181` 结束按钮未显式 `abort()` 且无 `speeches[playerSeat]` 变更停麦保护（N6）；`actions.css:82-87` 在 360px 窄屏狼聊场景下输入框易被压窄（N5）。
- **Suggestions**: 修复 B2，并在方便时一并优化 N1、N2、N5、N6。

---

## 7. 总结与问题清单

- **Overall Risk Level**: **Medium**
- **Summary**: RFC-028 的整体架构、适配层抽象、全牌桌输入点覆盖、零越界隔离与真浏览器主路径（Chromium + Firefox）均已扎实落地，26 项变异探针中 18 项有效打红。但 AC-4 存在多处核心测试盲区与标题/自述失实（M10/M11/M12/M13/M22/M24 均 GREEN），且受控组件 `PostmortemTurn`/`PostmortemStages` 在同一 tick 连续触发 `onFinal` 时会静默覆盖前一段草稿，因此结论为 **Changes requested**。

### Blocking Issues（必须修复后复核）

1. **B1 · AC-4 / `TEST-1` 核心回归锁缺失且测试标题/`§6.3` 自述失实**
   - `tests/client/voice-input.test.tsx:193-222` 标题宣称覆盖「删减后可提交；录音中点提交/跳过或卸载自动停麦」，`RFC-028 §6.3` 标 `Verified` 称「录音中点提交/『过』/切换阶段/卸载均自动调用 `abort()`」，但实测：
     - **M10** 移除 `SpeechInput.tsx:59` `submitDraft()` 中的 `voice.abort()` → `7/7 GREEN`（主提交按钮与 Enter 键均未锁）；
     - 「超 300 字后删减回到 ≤ 300 字可重新启用并成功提交」完全无断言。
   - `tests/client/voice-input.test.tsx:226-275` 标题宣称覆盖「超 300 字拦截」，但 **M11** 移除 `NightAction.tsx:161` 的 `disabled={charCount(chatDraft) > SPEECH_MAX_CHARS}` → `7/7 GREEN`（测试体未断言）。
   - `PostmortemTurn` / `PostmortemStages` 的停麦与超 500 字拦截同样缺乏回归锁：**M12**（`questionKey` 切换停麦）、**M24**（「结束我的拷问」停麦）、**M13**（回答超 500 字禁用）、**M22**（感想超 500 字禁用）均 `7/7 GREEN`（`questionOver` 同样未测）。
   - **修复要求**：为 `SpeechInput`（提交按钮 + Enter 停麦、超 300 字删减后可提交）、`NightAction`（超 300 字禁用与红字 alert）、`PostmortemTurn`（切题/结束拷问停麦、提问/回答超 500 字禁用与 alert）、`PostmortemStages`（感想超 500 字禁用与 alert）补齐可被打红的回归测试，确保对应变异探针全部变红。

2. **B2 · 受控组件 `PostmortemTurn` / `PostmortemStages` 非函数式拼接在同 tick 连续 `onFinal` 时丢段（AC-3 / D-3）**
   - 位置：`src/client/components/PostmortemTurn.tsx:50-59`、`src/client/components/PostmortemStages.tsx:99-104`（父组件为 `PostmortemPanel.tsx:338-382`）。
   - 原因：`onAppend` 直接拼接当前 render 的闭包 `humanAnswer` / `question` / `speechDraft`；虽然 `useVoiceInput` 使用了 `onAppendRef`，但在 React 完成下一次 render 前若连续触发两次 `onFinal`，后一段会覆盖前一段，与 `RFC-028 §6.1 D-3` 承诺不符。
   - **修复要求**：在受控回调链支持函数式 updater（或在组件内用 ref 维护最新草稿并随 prop 同步、每次 `onAppend` 先更新 ref 再传新值），并补一条「同一 `act` 内连续调用两次 `emitFinal` 后两段均保留」的回归测试。

### Improvement Suggestions（非阻塞）

- **N1**（`src/client/use-voice-input.ts:51-66`）：`stop()` 立即将 `sessionRef.current` 清为 `null`；若玩家在点「停止录音」后、浏览器 `onend` 前触发提交/跳过/卸载/再开录，`abort()` 不会调用底层 `instance.abort()`，可能短暂占麦或与新实例并发冲突。建议保留 `sessionRef` 至 `onEnd`/`onError`/`abort()`，并在 `toggle()` 启动新会话前对旧残留会话调 `abort()`。
- **N2**（`src/client/audio/speech-input.ts:160, 191-194`）：`instance.onend` 开头补 `if (ended) return;`，避免 `onerror` 后真实浏览器再派发 `onend` 时重复调用 `callbacks.onInterim('')`；并补单测覆盖结束后迟到 `onresult` 不触发回调（锁住 **M17**）。
- **N3**（`src/client/audio/speech-input.ts:76-113`）：补 `mapRecognitionError` 未知错误码（`default`/`unknown`）单测（锁住 **M21**），以及 `service-not-allowed`/`no-speech`/`audio-capture` 经 `browserSpeechEngine` 回调、`new Ctor()` 抛错、`isSupported() === false` 直接调用 `start()` 的用例。
- **N4**（`tests/client/voice-input.test.tsx:494-509`）：将 AC-6 静态扫描从 6 个硬编码路径改为递归扫描全部 `src/client/**/*.{ts,tsx}`（排除 `src/client/audio/speech-input.ts`）。
- **N5**（响应式与无障碍细节）：
  - `tests/e2e/voice-input.spec.ts` 补 `NightAction`（狼队夜聊）与赛后拷问操作条在 360×720 下的零横滚/换行验证；
  - `src/client/styles/actions.css:82-87` `.app__footer .night__input` 当前 `flex: 1 1 0; min-width: 0;`，在 360px 叠加倒计时/准备按钮与「停止录音」时易压窄输入框，建议改为 `flex: 1 1 140px` 以自然换行；
  - `VoiceInputButton.tsx:27-31` 不支持浏览器时 `disabled` 按钮仅靠 `title` 提示，建议补充 `aria-describedby` 或紧凑可见说明；
  - `NightAction` / `PostmortemTurn` / `PostmortemStages` 补单独断言点击「停止录音」调 `stop()` 并恢复非录音态。
- **N6**（`src/client/components/PostmortemStages.tsx:181`）：「结束赛后环节」按钮可显式调用 `voice.abort()`（与 `PostmortemTurn` 等保持一致），并可在 `speeches[playerSeat] !== undefined` 时触发 `abort()` 防御外部写入。
- **N7**（文档数字同步）：更新 `RFC-028 §6.2` 8 个文件实际行数（当前各少记 1–12 行，仍全部 ≤ 355 行）；`tests/client/voice-input.test.tsx` 510 行可按需拆分（当前不阻塞）。
- **N8**（`RFC-028 §6.4`）：记录 `tests/e2e/game.spec.ts:70` 在高并行 CPU 负载下可能因语音播放未完触发 `waitForMyTurn` 超时（单跑 `37.2s` 通过，非本 RFC 回归）。


---

## Round 2 -- 2026-12-21

- **复核范围**：窄复核 `3f49856..4f575cd`（提交 `4f575cd` `fix(rfc-028): 修复 Round 1 阻塞项 B1-B2 与非阻塞项 N1-N8`）
- **评审身份**：全新上下文独立评审 subagent（未参与本 RFC 实现与修复）
- **依据文件**：`PRD.md` v0.18（FR-45 / D2 / FR-19）、`FEATURES.md` v1.12（F61）、`RULES.md` v1.19、`RFCS.md` v2.288、`RFCs/RFC-028-player-voice-input.md`、`TEST-STRATEGY.md` v1.62（`## RFC-028`）、`reviews/REVIEW-RFC-028.md` Round 1
- **整体结论**：**Reviewed**（Round 1 阻塞项 **B1、B2 双向验证全部 Closed**，无新阻塞项；剩余 3 个轻微断言缺口与 N5/N7 文档细节列为非阻塞项）
- **Product Type**：同 Round 1（`game + web app`）；适用与显式跳过范围未变化（本轮零改 `src/engine/`、`src/server/`、`voice-pack/`、`package.json`）。

---

### 1. 实跑验证输出

> 注：显式注入 `C:\Users\10713\AppData\Local\Programs\nodejs` 至 PATH（实测 `node v22.24.0`、`pnpm 10.33.0`）。

| 命令 | 结果 | 关键真实输出 |
|---|---|---|
| `pnpm typecheck` | PASS (`exit 0`) | `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.server.json --noEmit && tsc -p tsconfig.client.json --noEmit` |
| `pnpm lint` | PASS (`exit 0`) | `eslint .` |
| `pnpm format:check` | PASS (`exit 0`) | `All matched files use Prettier code style!` |
| `pnpm build` | PASS (`exit 0`) | `dist/client/index.html 0.49 kB`, `dist/client/assets/index-CeSWu_89.css 55.67 kB \| gzip: 10.30 kB`, `ReplayPage-rcLqXuLy.js 42.97 kB`, `App-B-4XKOki.js 204.55 kB`, `index-BrlxGGjh.js 231.97 kB`, `dist/server/index.js 358.15 kB` |
| `pnpm exec vitest run --project client` | PASS (`exit 0`) | 探针前：`Test Files 36 passed (36) / Tests 305 passed (305)`（`6.77s`）；探针后复跑：`36 passed (36) / 305 passed (305)`（`6.66s`） |
| `pnpm exec vitest run --project unit tests/server tests/shared tests/engine tests/security` | PASS (`exit 0`) | 探针前：`Test Files 110 passed (110) / Tests 1109 passed (1109)`（`8.13s`）；探针后复跑：`110 passed (110) / 1109 passed (1109)`（`8.09s`） |
| `pnpm exec vitest run --project meta tests/meta/build.test.ts` | PASS (`exit 0`) | 探针前：`Test Files 1 passed (1) / Tests 6 passed (6)`（`1.33s`）；探针后复跑：`1 passed (1) / 6 passed (6)`（`1.31s`） |
| `pnpm test:perf` | PASS (`exit 0`) | `3 passed (3.7s)`；`5 次冷启动中位数 873ms`（`≤ 2000ms`） |
| Playwright Chromium（`E2E_PORT=4297`：`browsers` / `postmortem` / `voice-input` / `voice`） | PASS (`exit 0`) | `5 passed (1.7m)`：`browsers.spec.ts` `37.7s` + `143ms`、`postmortem.spec.ts` `12.0s`、`voice-input.spec.ts` `36.9s`、`voice.spec.ts` `13.1s` |
| `node scripts/verify-skills.mjs` | PASS (`exit 0`) | `OK：21 个固化技能与 lock 一致，Antigravity 桥接配置完整` |
| `node scripts/trace-check.mjs .` | PASS (`exit 0`) | `71 requirements, 68 features, 90 rules, 34 RFCs / 0 failure(s), 15 warning(s)`（`RFC-028` 仍 `Implemented` 时无 fail） |
| `git diff main --name-only -- src/engine src/server voice-pack package.json src/client/components/Notepad.tsx .dsh/skills PRD.md FEATURES.md RULES.md` | PASS（空输出） | 保护边界零改动 |
| 未过滤 `pnpm test` / 完整 `meta` / `--coverage` | **unverified** | 既有 Windows 基线（`tests/helpers/source-scan.test.ts:60` NTFS 排序差异及缺 `py`/`ffmpeg`；`src/engine/` 零改动） |
| `tests/e2e/voice-tts.spec.ts` / WebKit | **unverified** | 既有 Windows 时序基线与未安装 WebKit（本 RFC 未触碰 TTS 合成） |
| Firefox `browsers.spec.ts` / Chromium `game.spec.ts` | **unverified**（Round 2 未重跑） | 窄复核范围仅涉 `speech-input.ts` / `use-voice-input.ts` / `Postmortem*` / `actions.css`（Round 1 已通过） |
| `pnpm selfplay` | **unverified**（N/A） | 本 RFC 零改 `src/engine/` 与 `src/server/` |

---

### 2. 上一轮阻塞项双向验证（`REVIEW-PROMPT.md` §3）

| 阻塞项 | 正向验证（原缺陷不再发生 / 套件全绿） | 反向验证（还原缺陷 → 定向测试必红 → 恢复） | 结论 |
|---|---|---|---|
| **B1 · AC-4 / `TEST-1` 核心回归锁缺失** | `voice-input.test.tsx`（5/5）实跑通过：覆盖 `SpeechInput` 提交按钮与 Enter 停麦、超 300 字删减后恢复可提交、`NightAction` 超 300 字禁用与红字 alert、`PostmortemTurn` 切题/结束拷问停麦与提问/回答超 500 字禁用、`PostmortemStages` 感想超 500 字禁用 | `M10-btn-and-enter` **RED**（2/5 fail）、`M10b-enter-bypass` **RED**（1/5 fail）、`M10c-speech-over-btn` **RED**（1/5 fail）、`M11-night-over-btn` **RED**（1/5 fail）、`M12-turn-switch-abort` **RED**（1/5 fail）、`M13-answer-over-btn` **RED**（1/5 fail）、`M13b-question-over-btn` **RED**（1/5 fail）、`M22-speech-result-over-btn` **RED**（1/5 fail）、`M24-finish-turn-abort` **RED**（1/5 fail） | **Closed** |
| **B2 · 受控组件同 tick 连续 `onFinal` 丢段** | `PostmortemTurn.tsx:50-68` 引入 `humanAnswerRef`/`questionRef`、`PostmortemStages.tsx:101-110` 引入 `speechDraftRef` 同步累计草稿；`voice-input.test.tsx` 新增 `emitRawFinals` 同 tick 连发两段均完整保留（`你为什么第一天不拍身份，第二天还划水？` / `因为我看他发言真诚，所以先保了一轮。` / `这局确实站错边了，下局一定听清逻辑。`） | 分别改回 Round 1 render 闭包拼接：`B2-answer-closure` **RED**（1/5 fail）、`B2-question-closure` **RED**（1/5 fail）、`B2-speech-closure` **RED**（1/5 fail） | **Closed** |

---

### 3. 非阻塞项 N1–N8 核查结果

| 编号 | 代码与测试核查 | 对应探针 | 状态 |
|---|---|---|---|
| **N1** | `use-voice-input.ts:51-56` `stop()` 保留 `sessionRef.current` 至 `onEnd`/`abort`/重开；`:88-92` `toggle()` 重开前先 `previous?.abort()` | `N1a-stop-clears-ref` **RED**（2/5 fail）、`N1b-toggle-no-prev-abort` **RED**（1/5 fail） | **Closed** |
| **N2** | `speech-input.ts:192` `instance.onend` 已补 `if (ended) return;`；`voice-input-engine.test.ts:108-120` 锁住 `abort()` 后迟到 `onresult` 与 `onEnd` 计数，但未断言 `expect(onInterim).not.toHaveBeenCalled()` | `M17-onresult-no-ended-guard` **RED**（1/4 fail）；`N2b-onend-no-ended-guard` **GREEN**（4/4） | 代码 Closed（附 `N-R2-1`） |
| **N3** | `voice-input-engine.test.ts:30-138` 补齐 `unknown`/`undefined`、`service-not-allowed`/`no-speech`/`audio-capture` 经适配器回调、`new Ctor()` 抛错与不支持直接调 `start()` | `M21-unknown-error-leaks` **RED**（1/4 fail） | **Closed** |
| **N4** | `voice-input-engine.test.ts:140-151` 递归扫描全 `src/client/**/*.{ts,tsx}`（排除 `src/client/audio/speech-input.ts`）并断言 `files.length > 20` | —（已读码并实跑） | **Closed** |
| **N5** | `actions.css:82-87` `.app__footer .night__input` 已改为 `flex: 1 1 160px; min-width: 140px;`；`voice-input.test.tsx:227-228` 已补 `NightAction` 手动 `stop()` 断言；其余 3 项（`VoiceInputButton` `aria-describedby`、e2e 狼聊与赛后 360px 视口、`PostmortemTurn`/`PostmortemStages` 手动 `stop()`）未实施 | — | 部分收口（附 `N-R2-2`） |
| **N6** | `PostmortemStages.tsx:111-115, 195-198` 已加「结束赛后环节」显式 `voice.abort()` 及 `playerSpeechDone` `useEffect`；测试锁住前者，未构造 `speeches={{ 1: '...' }}` 变更测后者 | `N6a-end-postmortem-abort` **RED**（1/5 fail）；`N6b-player-speech-done-abort` **GREEN**（5/5） | 代码 Closed（附 `N-R2-1`） |
| **N7** | 实测 `split(/\r?\n/).length` 精确等于 `RFC-028 §6.2`（`232 / 139 / 62 / 131 / 356 / 228 / 247 / 285 / 154 / 153 / 495`）；因文件末尾含 `\n`，换行符计数各少 1（如 `231 / 138 / ... / 494`）；`§6.5` 写「按 `\n` 统计精确行数」措辞微偏；源码最高 `NightAction.tsx` 355/356 行 ≤ 400（`STYLE-6` 达标） | — | Closed（附 `N-R2-3`） |
| **N8** | `RFC-028 §6.4` 已记录 `tests/e2e/game.spec.ts:70` 并行高负载下 `waitForMyTurn` 波动说明 | — | **Closed** |

---

### 4. 变异探针清单与结果（22 项）

> 全部探针通过 scratch 脚本执行：替换前断言目标文本在文件内**唯一命中（count === 1）**并校验注入后 SHA-256 变更；执行后在 `finally` 中以原始字节恢复并断言 SHA-256 完全一致。全部探针结束后 `git status --porcelain` 与 `git diff -- src tests` 均为空，并重跑 `client`（36/36，305/305）、过滤 `unit`（110/110，1109/1109）、`meta/build`（1/1，6/6）全部通过。

| ID | 文件与注入改动 | 定向测试 | 结果 | 判读 |
|---|---|---|---|---|
| `M10-btn-and-enter` | `SpeechInput.tsx`: `submitDraft()` 移除 `voice.abort();` | `voice-input.test.tsx` | **RED** (`2 failed \| 3 passed`) | B1 双向验证通过 |
| `M10b-enter-bypass` | `SpeechInput.tsx`: `onKeyDown` Enter 绕过 `submitDraft()` 直接 `if (!over) onSubmit(text)` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 Enter 路径独立有锁 |
| `M10c-speech-over-btn` | `SpeechInput.tsx`: 主提交 `disabled={over}` → `false` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 超 300 字禁用有锁 |
| `M11-night-over-btn` | `NightAction.tsx`: 狼聊 `disabled={charCount(chatDraft) > SPEECH_MAX_CHARS}` → `false` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 双向验证通过 |
| `M12-turn-switch-abort` | `PostmortemTurn.tsx`: `useEffect([questionKey])` 去掉 `abortVoice()` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 双向验证通过 |
| `M13-answer-over-btn` | `PostmortemTurn.tsx`: 回答按钮移除 `answerOver \|\|` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 双向验证通过 |
| `M13b-question-over-btn` | `PostmortemTurn.tsx`: 提问按钮移除 `questionOver \|\|` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 提问超 500 字有锁 |
| `M22-speech-result-over-btn` | `PostmortemStages.tsx`: 感想按钮 `disabled={speechOver}` → `false` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 双向验证通过 |
| `M24-finish-turn-abort` | `PostmortemTurn.tsx`: 「结束我的拷问」移除 `voice.abort()` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B1 双向验证通过 |
| `X-ask-submit-abort` | `PostmortemTurn.tsx`: 「提问」按钮移除 `voice.abort()` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | 后续 `askCtrl.abortCalls` 断言间接锁住 |
| `X-ans-submit-abort` | `PostmortemTurn.tsx`: 「回答」按钮移除 `voice.abort()` | `voice-input.test.tsx` | **GREEN** (`5 passed`) | 非阻塞：`N-R2-1`（代码已调 `voice.abort()`） |
| `X-speech-submit-abort` | `PostmortemStages.tsx`: 「发表感想」按钮移除 `voice.abort()` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | 后续 `speechCtrl.abortCalls` 断言间接锁住 |
| `B2-answer-closure` | `PostmortemTurn.tsx`: 回答分支改回 `onHumanAnswerChange(\`${humanAnswer}${segment}\`)` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B2 双向验证通过 |
| `B2-question-closure` | `PostmortemTurn.tsx`: 提问分支改回 `onQuestionChange(\`${question}${segment}\`)` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B2 双向验证通过 |
| `B2-speech-closure` | `PostmortemStages.tsx`: 感想分支改回 `onSpeechDraftChange(\`${speechDraft}${segment}\`)` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | B2 双向验证通过 |
| `N1a-stop-clears-ref` | `use-voice-input.ts`: `stop()` 改回提前清空 `sessionRef.current = null` | `voice-input.test.tsx` | **RED** (`2 failed \| 3 passed`) | N1 锁住 |
| `N1b-toggle-no-prev-abort` | `use-voice-input.ts`: `toggle()` 移除 `previous?.abort()` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | N1 重开前中止旧会话锁住 |
| `M17-onresult-no-ended-guard` | `speech-input.ts`: `onresult` 移除 `if (ended) return;` | `voice-input-engine.test.ts` | **RED** (`1 failed \| 3 passed`) | N2 `onresult` 迟到防护锁住 |
| `N2b-onend-no-ended-guard` | `speech-input.ts`: `onend` 移除 `if (ended) return;` | `voice-input-engine.test.ts` | **GREEN** (`4 passed`) | 非阻塞：`N-R2-1`（`onInterim` 未断言未调用） |
| `M21-unknown-error-leaks` | `speech-input.ts`: `default` 消息改为 `rawError ?? 'unknown'` | `voice-input-engine.test.ts` | **RED** (`1 failed \| 3 passed`) | N3 未知错误码脱敏锁住 |
| `N6a-end-postmortem-abort` | `PostmortemStages.tsx`: 「结束赛后环节」移除 `voice.abort()` | `voice-input.test.tsx` | **RED** (`1 failed \| 4 passed`) | N6 锁住 |
| `N6b-player-speech-done-abort` | `PostmortemStages.tsx`: `if (playerSpeechDone) abortVoice();` 置空 | `voice-input.test.tsx` | **GREEN** (`5 passed`) | 非阻塞：`N-R2-1`（代码已存在，无外部写入用例） |

汇总：**22 项探针中 19 项 RED、3 项 GREEN**（B1/B2 全部 12 项双向验证探针 100% RED）。

---

### 5. 逐条验收标准复核结论（`3f49856..4f575cd` 变更影响面）

- **AC-1 ~ AC-3**：PASS（Round 1 既有 PASS 项未退化；B2 同 tick 多段续拼三处受控分支全部打红）
- **AC-4**：PASS（B1 全部 9 项回归探针与删减恢复全部打红；仅 `PostmortemTurn`「回答」提交按钮停麦为 `N-R2-1` 非阻塞断言建议）
- **AC-5 ~ AC-10**：PASS（N2/N3/N4 强化适配器与递归扫描；Chromium 5/5、`test:perf` 3/3 `873ms`、`build` / `typecheck` / `lint` / `format:check` / `verify-skills` / `trace-check` 均通过；`unverified` 项如第 1 节表所述）

---

### 6. 各维度结论

- **1. RFC ADHERENCE**: **PASS** —— Round 1 B1、B2 全部按要求修复并经双向验证关闭；`RFC-028 §6.5` 措辞略乐观（见 `N-R2-2`/`N-R2-3`），不影响规格达成。
- **2. RULES COMPLIANCE**: **PASS** —— `ARCH-1`/`ARCH-9`/`SEC-4`/`TEST-1`/`RUL-20`/`RUL-23`/`RUL-24`/`STYLE-6`/`DOC-2` 均满足；零改 `src/engine/`、`src/server/`、`voice-pack/`、`package.json`。
- **3. SECURITY**: **PASS** —— 无新密钥、无音频上传、错误码全中文映射且 `M21` 未知码脱敏已锁住、`Notepad` 保持纯文字且无语音入口。
- **4. PERFORMANCE**: **PASS** —— `pnpm test:perf` 3/3 通过，5 次冷启动中位数 `873ms ≤ 2000ms`。
- **5. MAINTAINABILITY**: **PASS** —— ref 同步累计草稿与 `stop()` 延迟清空 `sessionRef` 实现干净简洁；`voice-input-engine.test.ts` 独立拆出后职责清晰（`voice-input.test.tsx` 494/495 行仍略超 400 行，测试文件不阻塞）。

---

### 7. 总结与剩余非阻塞项

- **Overall Risk Level**: **Low**
- **Summary**: `4f575cd` 完整闭环了 Round 1 的两项阻塞（B1 全部 9 项 AC-4 回归探针与删减恢复、B2 三处受控组件同 tick 连续 `onFinal` 丢段均通过正向复测与反向打红），并收口了 N1、N3、N4、N8 及 N2/N5/N6/N7 的核心部分。22 项真实变异探针（19 RED / 3 GREEN）全部 SHA-256 还原且探针后复跑干净全绿，**结论为 `Reviewed`**。
- **Blocking Issues**: 无。
- **Remaining Non-blocking Items（后续顺手优化即可）**:
  - **N-R2-1（3 处轻微断言缺口）**：① `tests/client/voice-input.test.tsx:389-390` 补断言 `ansCtrl.abortCalls` 递增（锁 `X-ans-submit-abort`）；② `tests/client/voice-input-engine.test.ts:118-120` 补断言 `expect(onInterim).not.toHaveBeenCalled()`（锁 `N2b` `onend` 的 `if (ended) return;`）；③ `tests/client/voice-input.test.tsx` 补 `rerender(<PostmortemHarness speeches={{ 1: '外部写入' }} />)` 断言 `speechCtrl.abortCalls` 递增（锁 `N6b`）。
  - **N-R2-2（原 N5 未采纳部分）**：`VoiceInputButton.tsx:27-31` 不支持浏览器时补 `aria-describedby` 或紧凑可见文案；`tests/e2e/voice-input.spec.ts` 扩展验证狼队夜聊与赛后操作条 360×720 视口；`PostmortemTurn`/`PostmortemStages` 补手动点击「停止录音」调 `stop()` 的断言。
  - **N-R2-3（文档措辞微调）**：`RFC-028 §6.5` 写「按 `\n` 统计精确行数」，实际 `§6.2` 记录为 `split(/\r?\n/).length`（含末尾空行，比 `\n` 数多 1）；`§6.5`「N1–N8 同步收口」建议注记 N5 的 3 项未实施。`tests/client/voice-input.test.tsx`（494/495 行）如后续新增用例可继续拆分。
  - **提醒**：本评审仅更新 `reviews/REVIEW-RFC-028.md` 与 `RFCS.md`；如 `FEATURES.md` 有 Status 列，F61 状态（仅关联 RFC-028）可由后续流程同步为 `Implemented`。
