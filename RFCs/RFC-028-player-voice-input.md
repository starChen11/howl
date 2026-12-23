# RFC-028 · 玩家语音输入

**Features**: F61
**Depends on**: RFC-025
**Rules**: ARCH-1, ARCH-9, SEC-4, UI-2, UI-4, A11Y-1, A11Y-2, A11Y-3, A11Y-4, OPS-4, TEST-1, TEST-5, TEST-6, STYLE-1, STYLE-2, STYLE-3, STYLE-4, STYLE-5, STYLE-6, STYLE-7, DOC-1, DOC-2, RUL-20, RUL-23, RUL-24
**Complexity**: Medium

> 来源：`changes/CHANGE-REQUEST-019.md`、`PRD.md` v0.18（FR-45 / D2 / FR-19）、`FEATURES.md` v1.12（F61，从 RFC-025 拆出，关闭 C-243）。
> 2026-12-21 用户拍板确认：① 先采用浏览器自带语音识别（零新密钥与费用），预留可替换识别适配器，后续如体感不佳再走变更接入云端 ASR；② 覆盖全部牌桌发言处（白天发言 / 警长竞选 / PK / 警长归票 / 遗言 + 狼队夜聊 + 赛后拷问提问 / 回答 / 责任人感想，私密记事板保持纯文字）；③ 说话时实时预览，最终识别结果接着往后拼接进草稿，绝不自动提交。

---

## 1. 摘要

将此前散落在 `SpeechInput.tsx` 的实验性浏览器语音输入原型升级为完整、统一、可测试且易扩展的 **玩家语音输入通道（F61）**：

1. **统一可替换识别适配层**（`src/client/audio/speech-input.ts`）：封装 `SpeechInputEngine` 抽象与默认 `browserSpeechEngine`（Web Speech API `SpeechRecognition` / `webkitSpeechRecognition`），中文识别（`zh-CN`）、开启实时临时预览（`interimResults: true`）、把全部原始浏览器错误码映射为通俗中文提示，为后续按需切换云端 ASR 保留零 UI 改动替换缝；
2. **统一 Hook 与按钮组件**（`src/client/use-voice-input.ts`、`src/client/components/VoiceInputButton.tsx`）：支持实时字幕预览、最终结果**追加拼接**至现有草稿（绝不自动提交）、表单提交/跳过/卸载自动停麦、以及无障碍键盘与屏幕阅读器状态播报；
3. **全牌桌发言处覆盖**：统一接入主发言区（`SpeechInput`，覆盖白天发言、警长竞选发言、PK 发言、警长归票与首夜/放逐遗言）、狼队夜间聊天（`NightAction` `pending="chat"`）以及赛后拷问与责任人感想（`PostmortemTurn` / `PostmortemStages`）；私密记事板（`Notepad`）保持纯文字输入。

---

## 2. 技术方案

### 2.1 可替换语音识别适配层（`src/client/audio/speech-input.ts`）

- 定义引擎无关接口：
  - `SpeechInputErrorCode = 'unsupported' | 'permission-denied' | 'no-speech' | 'audio-capture' | 'network' | 'aborted' | 'start-failed' | 'unknown'`
  - `SpeechInputSession = { stop(): void; abort(): void }`
  - `SpeechInputCallbacks = { onInterim(text: string): void; onFinal(text: string): void; onError(code: SpeechInputErrorCode, message: string): void; onEnd(): void }`
  - `SpeechInputEngine = { readonly id: string; isSupported(): boolean; start(options: { lang?: string }, callbacks: SpeechInputCallbacks): SpeechInputSession }`
- 提供默认 `browserSpeechEngine(scope?: unknown): SpeechInputEngine`：
  - 检测 `SpeechRecognition ?? webkitSpeechRecognition`；不支持时 `isSupported()` 返回 `false`，调用 `start()` 通过 `onError('unsupported', ...)` 与 `onEnd()` 安全返回空会话，绝不抛错；
  - 启动识别配置 `lang = 'zh-CN'`、`interimResults = true`、`continuous = false`；
  - 解析 `onresult`（从 `event.resultIndex ?? 0` 遍历 `event.results`）：
    - `isFinal === false` 的片段合并回调 `onInterim(interim)`；
    - `isFinal !== false` 的片段合并回调 `onFinal(finalText)` 并清空临时预览（同时兼容只传 `0.transcript` 的简化测试夹具）；
  - 统一中文错误映射 `mapRecognitionError(rawError: string)`：
    - `not-allowed` / `service-not-allowed` → `permission-denied`（「麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问，或直接打字输入。」）
    - `no-speech` → `no-speech`（「没有听到说话声，请靠近麦克风重试，或直接打字输入。」）
    - `audio-capture` → `audio-capture`（「未检测到可用麦克风，请检查设备连接，或直接打字输入。」）
    - `network` → `network`（「浏览器语音识别服务暂时无法连接，请检查网络或直接打字输入。」）
    - `aborted` → `aborted`（视为用户主动取消，不展示误导性错误警告）
    - 其他 → `unknown`（「语音识别暂时不可用，已保留现有草稿，你可以继续打字输入。」）
  - 对 `instance.start()` / `stop()` / `abort()` 全量 `try/catch` 兜底：同步异常时触发 `onError('start-failed', ...)` + `onEnd()`，永不崩溃或卡死按钮。

### 2.2 统一 Hook 与按钮组件

- **`src/client/use-voice-input.ts`**：
  - `useVoiceInput({ onAppend, engine? })` 返回 `{ supported, listening, interimText, error, toggle, stop, clearError }`；
  - 收到最终识别片段时通过函数式追加回调 `onAppend(segment)` 拼到当前草稿之后，绝不自动触发表单提交；
  - 收到 `aborted` 时静默恢复非录音态不设 `error`；收到其他错误时记录中文提示、恢复非录音态、保留原草稿与打字能力；
  - 组件卸载时自动调用 `abort()` / `stop()` 清理底层识别会话，防止跨阶段麦克风泄漏。
- **`src/client/components/VoiceInputButton.tsx`**：
  - 使用原生 `<button type="button">`（`A11Y-4`），带 `aria-pressed={listening}`、清晰状态文字（「语音输入」/「停止录音」）与 `title` 说明（不支持时禁用并写明「当前浏览器不支持语音输入」）；
  - 可选 `compact` 布局模式适配狼队夜聊与赛后拷问工具条；
  - 录音产生临时识别文字时展示 `role="status" aria-live="polite"` 实时预览胶囊（不提前写脏草稿与 `onDraft`）；
  - 出现错误时通过 `role="alert"` 展示友好中文提示，并提供独立的文字输入通道不受影响。

### 2.3 全牌桌输入点接入

| 输入场景 | 组件 | 拼接与提交行为 |
|---|---|---|
| 白天公开发言、警长竞选发言、PK 发言、警长归票、首夜/放逐遗言 | `src/client/components/SpeechInput.tsx` | 替换内置原型逻辑为 `useVoiceInput` + `VoiceInputButton`；最终文本追加到 `text` 并调用 `onDraft(next)`；超过 `SPEECH_MAX_CHARS`（300 字）沿用红字警告并禁用提交，由玩家删改后手动点「发言」；点「发言」/「过」或按 Enter 提交前先调用 `stop()` |
| 狼队夜间聊天室 | `src/client/components/NightAction.tsx`（`pending="chat"`） | 在 `#wolf-chat` 输入条旁增加紧凑型 `VoiceInputButton`；最终文本追加到 `chatDraft`（按 `SPEECH_MAX_CHARS` 计数并保留超长提示/上限防护），点击「说」发送前先 `stop()`，不自动发送 |
| 赛后拷问（提问 / 回答） | `src/client/components/PostmortemTurn.tsx` | 在「拷问内容」与「你的回答」操作行各配紧凑型 `VoiceInputButton`，追加到 `question` / `humanAnswer`（不超 `maxLength=500` 提醒/裁剪边界由输入框与用户把关，不自动提交），点击「提问」/「回答」/「结束我的拷问」或切换题目时自动 `stop()` |
| 赛后最大责任人感想 | `src/client/components/PostmortemStages.tsx` | 在「最大责任人感想」提交按钮旁配紧凑型 `VoiceInputButton`，追加到 `speechDraft`，点击「发表感想」前先 `stop()` |
| 局内私密记事板 | `src/client/components/Notepad.tsx` | 保持纯文字输入，不添加语音输入按钮 |

### 2.4 样式与无障碍（`src/client/styles/controls.css`、`postmortem.css`、`game.css`）

- 保留 `.button--recording` 录音高亮样式并补充 `@media (prefers-reduced-motion: reduce) { .button--recording { animation: none; } }`；
- 新增 `.voice-input__preview`（实时临时预览胶囊）与 `.voice-input__error`（紧凑报错行），全部使用既有主题 CSS 变量，双态对比度 ≥ 4.5:1；
- 360×720 手机端与 1280×800 桌面端下，狼队夜聊与赛后拷问操作条可自然换行，无横向滚动、按钮不被裁切。

---

## 3. 交付物

| 类别 | 文件 |
|---|---|
| 识别适配层与 Hook | `src/client/audio/speech-input.ts`、`src/client/use-voice-input.ts`、`src/client/components/VoiceInputButton.tsx` |
| 输入组件改造 | `src/client/components/SpeechInput.tsx`、`src/client/components/NightAction.tsx`、`src/client/components/PostmortemTurn.tsx`、`src/client/components/PostmortemStages.tsx` |
| 样式更新 | `src/client/styles/controls.css`、`src/client/styles/game.css`、`src/client/styles/postmortem.css` |
| 自动化测试 | `tests/client/voice-input.test.tsx`、`tests/client/a11y.test.tsx`（`STYLE-6` 清单补充）、`tests/e2e/voice-input.spec.ts` |

---

## 4. 边界与非目标

- **不做**：本 RFC 不接入云端 ASR / 不新增外部 API Key、不向服务端上传或存储玩家录音、不做真人实时语音房（`F48` 仍 `Won't`）、零新增 npm 依赖（`DOC-2`）；若用户实测后决定升级云端 ASR，可基于 `SpeechInputEngine` 另走 `/manage-changes` 扩展。
- **不改**：`src/engine/`、`src/server/`、`voice-pack/`、`VoiceGate` / `TurnGate` 心跳与门闸、`Notepad.tsx`、既有 `reviews/`。

---

## 5. 验收标准

1. **主发言区语音入口与启停闭环（F61 AC-1）**：白天发言、警长竞选发言、PK 发言、警长归票与遗言（共享 `SpeechInput`）均呈现原生「语音输入」按钮（`aria-pressed`）；支持环境下点击进入录音态并显示「停止录音」，再次点击调用 `stop()` 恢复非录音态。
2. **全牌桌发言处覆盖（F61 AC-1，用户确认 A2）**：狼队夜间讨论（`NightAction` `pending="chat"`）以及赛后拷问的「提问」「回答」「最大责任人感想」（`PostmortemTurn` / `PostmortemStages`）均提供可用语音输入入口且可独立起停；私密记事板（`Notepad`）不含语音输入入口。
3. **实时预览、续拼草稿与手动确认提交（F61 AC-2，用户确认 A3）**：识别产生中间结果时展示 `role="status"` 实时预览且不自动提交、不污染 `onDraft`；最终识别结果**追加拼接**至已有草稿之后（保留原有手打或前一段语音文字）并同步 `onDraft`；在玩家主动点击提交前，任何提交回调调用次数均为 0。
4. **超字数与提交/卸载停麦保护**：语音续拼导致 `SpeechInput` 超过 `SPEECH_MAX_CHARS`（300 字）时禁用主提交按钮并提示超字数，删减后可正常提交；录音中点击提交、跳过或组件卸载时自动停止识别会话。
5. **不支持浏览器与失败路径中文友好降级（F61 AC-3）**：缺少 `SpeechRecognition`/`webkitSpeechRecognition` 时按钮禁用并带中文不支持说明，打字与提交不受影响；发生 `not-allowed` / `no-speech` / `audio-capture` / `network` 或 `start()` 同步抛错时，展示对应中文 `role="alert"` 提示（不含裸英文错误码）、保留原草稿、恢复非录音态且不阻塞打字提交；`aborted` 静默收尾不弹误导报错。
6. **可替换识别引擎适配层（用户确认 A1）**：`src/client/audio/speech-input.ts` 导出独立 `SpeechInputEngine` 抽象与 `browserSpeechEngine` 默认实现，`SpeechInput` / `NightAction` / `PostmortemTurn` / `PostmortemStages` 均不直接访问 `window.SpeechRecognition`，可通过注入自定义引擎完成识别流程。
7. **无障碍、动效与响应式（A11Y-1~4 / F40 / NFR-6）**：语音按钮均为原生 `<button type="button">`、键盘可达且同时具文字与 `aria-pressed` 状态；`controls.css` `.button--recording` 遵守 `prefers-reduced-motion`；360×720 与 1280×800 视口下输入区无横向滚动、按钮不裁切；双态对比度 ≥ 4.5:1。
8. **架构与隔离守卫（ARCH-1 / ARCH-9 / RUL-20 / RUL-23 / RUL-24 / STYLE-6 / DOC-2）**：`src/engine/`、`src/server/`、`voice-pack/`、`package.json` 零改动；客户端与构建产物零 `voice-pack`/`vpack-` 引用；`VoiceGate` / `TurnGate` 测试全绿；全部新增与修改前端文件单文件 ≤ 400 行。
9. **浏览器端到端验证（TEST-5 / TEST-6）**：Playwright 注入模拟 `SpeechRecognition` 覆盖真浏览器主路径（点「语音输入」→ 实时预览 → 最终结果追加到原草稿且未自动提交 → 手动点「发言」提交成功；以及识别失败报错后仍可打字提交；360×720 与 1280×800 零横滚）。
10. **全量门禁与追踪**：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`（client + 过滤 unit + meta/build）、`pnpm build`、`pnpm test:perf`、`pnpm test:e2e`、`node scripts/verify-skills.mjs`、`node scripts/trace-check.mjs .`（0 FAIL）全绿。

---

## 6. Implementation Notes

> CR-030（2026-12-21）联动说明，原验收不变。RFC-036 在观星室发言区复用既有识别与草稿通道，不把识别结果自动提交，也不把语音控件加到笔记。

### 6.1 实现决定与偏离记录（DOC-1）

- **D-1（柔和停麦 `stop()` 与立即中止 `abort()` 分离）**：`SpeechInputSession` 与 `useVoiceInput` 明确区分 `stop()`（用户点「停止录音」时调用，允许浏览器将尾句最终结果继续冲刷并续拼进草稿）与 `abort()`（表单提交、跳过、切换阶段/题目或组件卸载时调用，递增 `sessionTokenRef` 立即丢弃后续迟到回调），避免真实 Chrome Web Speech API 下点击停止丢尾句，也防止提交/卸载后迟到回调污染下一轮状态。
- **D-2（单次 `onresult` 混合最终片段与临时预览）**：`browserSpeechEngine` 遍历 `event.results` 时不再用 `else if` 互斥，而是先对非空 `finalText` 回调 `onFinal`，再同步通过 `onInterim(interim)` 更新尾段实时预览（无尾段则传 `''` 清空），兼容连续讲话流与简化单测夹具。
- **D-3（控制流组件最新草稿闭包安全）**：`useVoiceInput` 通过 `onAppendRef` 持有最新回调，使受控组件（`PostmortemTurn` / `PostmortemStages`）与非受控组件（`SpeechInput` / `NightAction`）都能稳定把分段语音追加到最新草稿后；同时在 `NightAction`（300 字）与 `PostmortemTurn`/`PostmortemStages`（500 字）补齐超字数禁用提交与红字提示，防止语音续拼绕过 `<input>`/`<textarea>` `maxLength` 键盘上限。
- **D-4（样式收敛至 `controls.css`，未改 `game.css` / `postmortem.css`）**：核查发现 `actions.css` 的 `.night__chat` 与 `postmortem.css` 的 `.postmortem__actions` 原已具备 `display: flex; flex-wrap: wrap; gap: 8px;`，因此仅在 `src/client/styles/controls.css` 新增 `.button--compact`、`.voice-input__preview`、`.voice-input__error` 与 `@media (prefers-reduced-motion: reduce)` 减动效规则即满足双视口排版与对比度要求，无需改动 `game.css` 或 `postmortem.css`。

### 6.2 改动文件清单（分支 `rfc/028-player-voice-input`）

- **新增源码**：`src/client/audio/speech-input.ts`（232 行）、`src/client/use-voice-input.ts`（139 行）、`src/client/components/VoiceInputButton.tsx`（62 行）。
- **改造源码与样式**：`src/client/components/SpeechInput.tsx`（131 行）、`src/client/components/NightAction.tsx`（356 行）、`src/client/components/PostmortemTurn.tsx`（228 行）、`src/client/components/PostmortemStages.tsx`（247 行）、`src/client/styles/controls.css`（285 行）、`src/client/styles/actions.css`（154 行）。
- **新增与更新测试**：`tests/client/voice-input-engine.test.ts`（4 条，153 行）、`tests/client/voice-input.test.tsx`（5 条，495 行）、`tests/client/a11y.test.tsx`（`STYLE-6` 清单补充 + `.button--recording` 减动效锁，16/16）、`tests/e2e/voice-input.spec.ts`（1 条真浏览器端到端主路径）。
- **未触碰范围**：`src/engine/`、`src/server/`、`voice-pack/`、`src/client/components/Notepad.tsx`、`.dsh/skills/`、`PRD.md`、`FEATURES.md`、`RULES.md`、`reviews/`、`package.json`（零新增依赖）。

### 6.3 验收标准对照（AC-1 ~ AC-10）

| AC | 验证证据 | 状态 |
|---|---|---|
| AC-1 | `tests/client/voice-input.test.tsx` + `tests/client/ux-fixes.test.tsx`（`SpeechInput` 原生按钮、`aria-pressed`、录音切「停止录音」、再点 `stop()` 恢复并保留尾句冲刷） | Verified |
| AC-2 | `tests/client/voice-input.test.tsx`：`NightAction`（`pending="chat"` 狼队夜聊）、`PostmortemTurn`（拷问提问/回答）与 `PostmortemResult`（最大责任人感想）均有可用语音入口并续拼不自动发；`Notepad` 无语音按钮 | Verified |
| AC-3 | `tests/client/voice-input.test.tsx` + `tests/e2e/voice-input.spec.ts`：中间结果展示 `role="status"` 实时预览且不触发 `onDraft`/提交；混合事件保留双方；最终结果追加到已有草稿并同步 `onDraft`；手动提交前 0 次提交 | Verified |
| AC-4 | `tests/client/voice-input.test.tsx`：语音续拼超 300 字禁用「发言」并弹出 `role="alert"`；录音中点提交/「过」/切换阶段/卸载均自动调用 `abort()` 清理会话 | Verified |
| AC-5 | `tests/client/voice-input.test.tsx` + `tests/e2e/voice-input.spec.ts`：无 `SpeechRecognition` 时按钮禁用且有中文说明、打字正常；`not-allowed`/`service-not-allowed`/`no-speech`/`audio-capture`/`network`/`start()` 同步抛错均输出中文 `role="alert"`（无裸英文码）、保留草稿、恢复按钮且不阻塞打字；`aborted` 静默不误报 | Verified |
| AC-6 | `tests/client/voice-input.test.tsx`：`SpeechInputEngine` 自定义引擎与 `browserSpeechEngine` 适配器独立测试；静态扫描断言全部 UI 组件与 Hook 不直接引用 `SpeechRecognition`/`webkitSpeechRecognition` | Verified |
| AC-7 | `tests/client/a11y.test.tsx`（16/16，双态对比度 ≥ 4.5:1、`--accent-soft` 前景守卫、`controls.css` `.button--recording` 减动效锁）+ `tests/e2e/voice-input.spec.ts`（1280×800 与 360×720 零横滚、按钮不裁切） | Verified |
| AC-8 | `git diff main -- src/engine src/server voice-pack package.json` 为空；`tests/security/voice-pack-isolation.test.ts`（8/8）、`tests/security/no-hardcoded-terms.test.ts`（3/3）、`tests/client/voice-stage.test.tsx`（14/14）、`tests/client/turn-status.test.tsx`（3/3）、`tests/client/a11y.test.tsx`（`STYLE-6` 全模块 ≤ 400 行）全绿 | Verified |
| AC-9 | `tests/e2e/voice-input.spec.ts`（Chromium 1/1，37.0s）：注入可控假 `SpeechRecognition`，跑通手打 → 语音实时预览 → 续拼草稿不自动提交 → `network` 报错中文降级并保留草稿 → 补打手动提交成功 + 双视口零横滚 | Verified |
| AC-10 | 实跑门禁见 §6.4 | Verified |

### 6.4 实跑验证命令与结果（2026-12-21，分支 `rfc/028-player-voice-input`）

```
$ pnpm typecheck                                                  → exit 0
$ pnpm lint                                                       → exit 0
$ pnpm format:check                                               → exit 0 (All matched files use Prettier code style!)
$ pnpm exec vitest run --project client                           → 35 files / 303 tests passed
$ pnpm exec vitest run --project unit tests/server tests/shared tests/engine tests/security
                                                                  → 110 files / 1109 tests passed
$ pnpm exec vitest run --project meta tests/meta/build.test.ts    → 1 file / 6 tests passed
$ pnpm build                                                      → exit 0 (CSS 55.67 kB / gzip 10.30 kB, ReplayPage 42.69 kB, App 204.51 kB, index 231.97 kB, server 358.15 kB)
$ pnpm test:perf                                                  → 3 passed (4.3s; 5 次冷启动中位数 1.3s ≤ 2000ms)
$ E2E_PORT=4295 pnpm exec playwright test tests/e2e/voice-input.spec.ts tests/e2e/voice.spec.ts tests/e2e/postmortem.spec.ts tests/e2e/replay.spec.ts tests/e2e/browsers.spec.ts --project=chromium
                                                                  → 6 passed (1.9m)
$ E2E_PORT=4296 pnpm exec playwright test tests/e2e/voice-input.spec.ts tests/e2e/game.spec.ts --project=chromium
                                                                  → 21 passed (5.2m)
$ E2E_PORT=4295 pnpm exec playwright test tests/e2e/browsers.spec.ts --project=firefox
                                                                  → 2 passed (47.7s)
$ node scripts/verify-skills.mjs                                  → exit 0 (21 固化技能与 .agents/ 桥接一致)
$ node scripts/trace-check.mjs .                                  → 0 failure(s), 16 warning(s)（Implemented 态含待评审提醒）
```

> **Windows 既有环境基线说明（与 RFC-028 无关）**：同 RFC-032/033/034 基线——未过滤 `pnpm test` 时 `tests/helpers/source-scan.test.ts:60`（NTFS 遍历顺序差异，级联影响 `meta/commands.test.ts` 与 `meta/coverage.test.ts`）与 `tests/meta/voice-pack-import.test.ts`（缺 `py`/`ffmpeg`）、`tests/e2e/voice-tts.spec.ts:33`（50ms WAV 时序）与 WebKit（未安装）为既有基线；另 `tests/e2e/game.spec.ts:70` 在并行高负载下可能因语音播报尚未结束触发 `waitForMyTurn` 超时波动，单跑稳定通过。

### 6.5 Round 1 阻塞项（B1–B2）与非阻塞项（N1–N8）修复记录（2026-12-21）

| 编号 | 修复内容与回归锁 |
|---|---|
| **B1** | 补齐 AC-4 全部回归锁：`tests/client/voice-input.test.tsx` 显式锁住 `SpeechInput` 点提交按钮与按 `Enter` 键中止录音（`M10`）、超 300 字删减后恢复可提交、`NightAction` 狼队夜聊超 300 字禁用「说」与红字提示及恢复（`M11`）、`PostmortemTurn` `questionKey` 切题停麦（`M12`）、点击「结束我的拷问」停麦（`M24`）、提问/回答超 500 字禁用（`M13`）及 `PostmortemStages` 感想超 500 字禁用（`M22`） |
| **B2** | `PostmortemTurn.tsx` 与 `PostmortemStages.tsx` 改用 `humanAnswerRef`/`questionRef`/`speechDraftRef` 同步累计草稿，同 tick 连发多次 `onFinal` 绝不丢段；`voice-input.test.tsx` 新增 `emitRawFinals` 同 tick 连续两段回归锁 |
| **N1 / N2 / N3 / N4** | `use-voice-input.ts` 的 `stop()` 保留 `sessionRef.current` 直到 `onEnd`/重开/`abort()`，确保 `stop()` 后 `onend` 前触发 `abort()` 或重开时中止底层会话；`speech-input.ts` `instance.onend` 补 `if (ended) return;`；拆出 `tests/client/voice-input-engine.test.ts` 补齐 `abort()` 后迟到 `onresult`/`onend` 忽略锁（`M17`）、未知错误码锁（`M21`）、`service-not-allowed`/`no-speech`/`audio-capture`/`new Ctor()` 抛错与不支持 `start()` 路径，以及全 `src/client/**/*.{ts,tsx}` 递归静态隔离锁 |
| **N5 / N6 / N7 / N8** | `actions.css` 将 `.app__footer .night__input` 调整为 `flex: 1 1 160px; min-width: 140px;` 防止窄屏被压扁；`PostmortemStages.tsx` 在「结束赛后环节」与外部写入 `speeches[playerSeat]` 时显式调 `voice.abort()`；补副输入点 `stop()` 断言；同步 §6.2 按 `\n` 统计精确行数与 §6.4 高负载波动说明 |

Round 1 修复后实跑（2026-12-21，提交前）：
- `pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm build`：全部 exit 0；
- `vitest --project client`：**36 files / 305 tests passed**；
- `vitest --project unit tests/server tests/shared tests/engine tests/security`：**110 files / 1109 tests passed**；
- `vitest --project meta tests/meta/build.test.ts`：**1 file / 6 tests passed**；
- `pnpm test:perf`：**3 passed (3.8s; 5 次冷启动中位数 882ms ≤ 2000ms)**；
- Chromium 定向 e2e（`voice-input.spec.ts` + `postmortem.spec.ts`）：**2 passed (52.6s)**。
