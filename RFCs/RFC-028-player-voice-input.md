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
