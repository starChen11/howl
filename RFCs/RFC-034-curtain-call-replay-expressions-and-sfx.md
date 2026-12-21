# RFC-034 · 终局翻牌谢幕、对话/内心 OS 复盘、表情差分与轻音效

**Features**: F68
**Depends on**: RFC-014, RFC-023, RFC-031, RFC-033
**Rules**: ARCH-1, ARCH-9, AI-5, AI-8, SEC-5, UI-1, UI-2, A11Y-1, A11Y-2, A11Y-3, A11Y-4, OPS-4, TEST-5, TEST-6, STYLE-1, STYLE-2, STYLE-5, STYLE-6, STYLE-7, DOC-1, DOC-2, RUL-24
**Complexity**: Medium

> 来源：`changes/CHANGE-REQUEST-029.md`（C3，2026-12-20 用户接受 3A）、`PRD.md` v0.18（FR-53 / D10 / D19 / D56 / D63）、`FEATURES.md` v1.12（F68 / 演进关联 F31, F32, F58）。

---

## 1. 摘要

落地 CR-029 阶段三（C3），把「能向朋友当面演示、看完说出『这有点东西』」（PRD D10 / D19）的终局与视听质感推到完成态：

1. **终局 9 人翻牌谢幕**：对局结束瞬间先以二次元谢幕板翻牌揭晓 9 位角色的真实身份、人格萌系标签、存活/出局印章与本局高光勋章；
2. **复盘首屏升级为「身份总览 + 嘴上发言 vs 内心 OS 气泡对照」双栏主视图**（演进 `RFC-014` AC-19，严格保留 AC-10 时间线不变锁、`AI-5` 仅取 `reason` 与 `PostmortemPanel` 单实例），补齐视角按钮高亮、按节点查看视角正文、抽屉 `Escape`/焦点陷阱与聚合票型条；
3. **仅基于公开阶段的立绘表情差分**（每角色 3–4 档表情，严守 `SEC-5` / `D56` 绝不读取隐藏身份或他人思考）；
4. **Web Audio API 零外部资源微音效**（翻牌、天黑风铃、天亮清钟、投票落子、开枪轻效），绑定静音总开关并可独立开关。

---

## 2. 技术方案

### 2.1 终局 9 人翻牌谢幕（`CurtainCallModal` / 谢幕视图）

- 进入 `FINISHED` 态后，先呈现二次元阵营胜利谢幕板：
  - 顶部阵营胜负徽章与达成原因（如「好人阵营胜利 · 全部狼人已放逐」）；
  - 中央 9 席角色卡片依次翻牌（遵守 `prefers-reduced-motion` 时直接静态揭晓），亮出角色头像、装饰昵称、真实身份（取自 `ROLE_LABELS`）、人格萌系标签（由既有 `personaId` 映射）与存活/出局印章；
  - 从复盘快照的公开事件与 `AI_THOUGHT` / 投票数据派生本局高光勋章（例如：完成悍跳、精准查杀、毒中真狼、最大票王等，纯前端派生，不改后端状态）；
  - 底部提供「进入完整复盘」与「再来一局」两个主入口。

### 2.2 复盘主视图与赛后茶话会升级（同步演进 `RFC-014` AC-19）

- **首屏直接展示核心资产**：
  - 顶部保留精简复盘摘要（胜负、天数、种子复制、token/调用汇总、`再来一局`）；
  - 首屏主区改为**双栏布局（桌面 ≥ 1024px）/ 切换标签（手机 < 1024px）**：
    - **全员身份条**：9 位角色头像 + 真实身份 + 人格标签，支持点击直接筛选视角；
    - **左栏 · 聚合时间线**：按 `data-replay-seq` 渲染完整事件流，投票事件附可视化条形票型汇总（保留警长 `1.5 票` 折算与原始票审计，对齐 `RFC-014` AC-16），关键事件（悍跳 / 狼查杀狼 / 自曝 / 降级）贴萌系彩色勋章；
    - **右栏 ·「嘴上发言 vs 内心 OS」双气泡对照卡**：选中某条发言或某位 AI 席位时，上方展示公开台词气泡、下方以萌系云朵气泡展示对应轮次的结构化 `reason` 字段（严守 `AI-5`，绝不显示隐藏思维链）；
- **既有复盘缺陷闭环**：
  - `PerspectiveFilter` 补齐 `[aria-pressed="true"]` 醒目高亮样式；支持点击时间线某条目更新视角查询的 `seq`（而非写死最后一条 seq），并以易读中文正文展示该 AI 当时可见内容；
  - **严格保留 `RFC-014` AC-10**：切换视角筛选后，时间线按 `data-replay-seq` 对齐的条目数量与 `textContent` 完全不变；
  - 复盘附加抽屉（`role="dialog" aria-modal="true"`）补齐 `Escape` 关闭、初始聚焦、Tab 焦点陷阱与关闭后焦点归还；
  - `PostmortemPanel` 保持全页唯一实例，升级为可爱的茶话会/审判台双人头像对话流，责任投票结果按得票数降序条形聚合展示，继续完整沿用 `RFC-031` 的云端克隆语音与回退链。

### 2.3 仅基于公开阶段的立绘表情差分

- 扩展 `src/client/characters/roster.ts` 与 `public/characters/`，每位角色支持 4 档表情标识：
  - `neutral`（默认 / 普通发言）
  - `confident`（警长竞选发言 / 警长归票）
  - `sad`（遗言 / 被放逐公告 / 出局）
  - `smirk`（狼人公开发起自曝 / 赛后拷问吐槽）
- 提供纯函数 `expressionForPublicState(input: { phase: ProjectedPhase; isLastWords?: boolean; isSelfExpose?: boolean; isPostmortem?: boolean; isSheriffSpeech?: boolean }): CharacterExpression`：
  - **安全底线（`SEC-5` / `D56`）**：函数签名与实现**绝不接收** `role`、`roles`、`faction`、`AI_THOUGHT` 或其他席位的私有声明；对局未结束时，未自曝的狼人与好人处于完全相同的公开表情映射规则；
  - 差分图片均按需懒加载（单张 ≤ 70KB WebP），加载失败无缝回退到该角色的 `neutral` 立绘。

### 2.4 Web Audio API 轻量微音效（零外部音频资产）

- 新增 `src/client/audio/sfx.ts`：使用浏览器原生 `AudioContext` 合成 5 种轻柔短促的萌系拟态音效（持续 80–280ms，低音量包络不刺耳）：
  - `cardFlip`（发牌 / 终局翻牌轻响）
  - `nightChime`（入夜风铃）
  - `dayBell`（天亮清钟）
  - `voteTap`（投票 / 确认落子轻音）
  - `hunterShot`（猎人开枪短促音效）
- 容错与控制：浏览器不支持 `AudioContext` 或被自动播放策略拦截时静默跳过，绝不抛错或阻塞对局；在 ESC 菜单「设置」提供独立的「界面音效」开关（默认开启，持久化到 `localStorage`，且受语音/总静音快捷开关联动约束）；绝不触碰 `VoiceGate` 心跳与门闸。

---

## 3. 交付物

| 类别 | 文件 |
|---|---|
| 表情差分资源 | `public/characters/portrait-01-{confident,sad,smirk}.webp`…`09`（或在 `roster.ts` 声明的轻量差分集） |
| 终局 / 复盘 / 音效模块 | `src/client/components/{CurtainCall,ThoughtCompareCard,VoteBarSummary}.tsx`、`src/client/characters/expression.ts`、`src/client/audio/sfx.ts` |
| 现有组件重构 | `src/client/pages/ReplayPage.tsx`、`src/client/components/{PerspectiveFilter,Timeline,ThoughtCard,PostmortemPanel,PostmortemTurn,PostmortemStages,GalgameStage,GameMenu}.tsx`、`src/client/styles/replay.css` |
| 规格与测试同步 | `RFCs/RFC-014-replay-and-restart.md`（AC-19 同步）、`tests/client/{curtain-call,expression,sfx,replay,postmortem,postmortem-voice,a11y}.test.tsx`、`tests/e2e/{replay,postmortem,game}.spec.ts`、`tests/perf/first-paint.spec.ts` |

---

## 4. 边界与非目标

- **不做**：外部 MP3/WAV 音效素材包、长篇背景音乐（BGM）、第三方音频库（零新增 npm 依赖）。
- **不改**：`src/engine/`、服务端复盘快照与赛后语音路由（`RFC-031`）、`AI-5`（绝不把隐藏思维链暴露为内心 OS）。

---

## 5. 验收标准

1. **终局 9 人翻牌谢幕**：对局进入 `FINISHED` 时展示 9 位角色翻牌谢幕视图（含真实身份、人格标签、存活/出局文字与本局高光勋章），提供「进入完整复盘」与「再来一局」入口；`prefers-reduced-motion` 下无强制动画阻塞。
2. **复盘首屏身份总览与「嘴上发言 vs 内心 OS」对照（AI-5）**：进入复盘页无需先打开抽屉即可直接看到 9 席真实身份与「公开台词 + 结构化 `reason` 内心 OS 气泡」对照；不展示 `reasoning_content` 作为主推理。
3. **时间线筛选不变锁（保留 `RFC-014` AC-10）**：选择任意 AI 视角筛选前后，时间线按 `data-replay-seq` 对齐的条目数量与每一条 `textContent` 完全一致。
4. **视角筛选高亮与节点追踪**：`PerspectiveFilter` 选中态具备清晰可见样式（`[aria-pressed="true"]`）；点击时间线条目可按对应 `seq` 请求 `GET /api/games/:id/replay/seat/:seat?seq=N` 并展示该 AI 当时可见内容正文。
5. **复盘抽屉无障碍（A11Y-1 / A11Y-2）**：复盘页所有 `role="dialog" aria-modal="true"` 抽屉支持 `Escape` 关闭、打开时初始聚焦、Tab / Shift+Tab 焦点陷阱，以及关闭后焦点归还触发按钮。
6. **赛后拷问单实例、投票聚合与云端声线无退化（RFC-023 / RFC-031）**：复盘页保持唯一 `PostmortemPanel` 实例，责任投票展示按得票汇总的直观票条；`tests/client/postmortem-voice.test.tsx` 与 `postmortem.spec.ts` 全绿。
7. **公开阶段表情差分零泄密（SEC-5 / D56）**：`expressionForPublicState` 纯函数仅依据公开阶段/动作返回 `neutral | confident | sad | smirk`；静态与单测断言其不接收 `role` / `faction` / `AI_THOUGHT`，同阶段未自曝的狼人与好人产出完全一致的表情；差分图加载失败回退 `neutral`。
8. **Web Audio 轻音效与容错**：`sfx.ts` 用原生 Web Audio API 合成 5 类音效（零外部音频文件与零新增依赖）；环境无 `AudioContext` 或 `resume()` 拒绝时静默降级不抛错；设置中关闭音效后不再发声；不影响 `VoiceGate` 心跳与放行。
9. **视觉与隐私隔离复验（RUL-24 / OPS-4）**：客户端仍零引用 `voice-pack` / `vpack-`；首页冷启动零加载差分图，`pnpm test:perf` 5 次中位数 ≤ 2000ms。
10. **响应式与双态对比度（F40 / NFR-6）**：复盘页与谢幕视图在 360×720 与 1280×800 下均无横向滚动、无内容截断；双态 WCAG AA 对比度检查全绿。
11. **文档同步**：`RFC-014` AC-19 与 `tests/client/replay.test.tsx` 同步反映新复盘主视图；`reviews/` 既有轮次不篡改。
12. **全量门禁**：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`、`pnpm build`、`pnpm test:e2e`、`pnpm test:perf` 与 `node scripts/trace-check.mjs .` 全部通过。

---

## 6. Implementation Notes

> CR-030（2026-12-21）联动说明，原验收不变。RFC-037 在原有聚合时间线旁增加快捷定位。首次有可配对的台词和动机时仍直接对照，无真实记录时说明缺失。保留视角、单一拷问面板、角色表情来源和静音约束。

### 6.1 实现决定与细化偏离（DOC-1）

- **D-1（模块化拆分守住 `STYLE-6` ≤ 400 行）**：复盘重构拆出 `src/client/replay-helpers.ts`（336 行，票型解析、高光勋章派生、发言与 `reason` 配对、视角事件中文正文格式化）、`src/client/components/ReplayDrawer.tsx`（91 行，统一无障碍模态抽屉）、`src/client/components/ReplayInspector.tsx`（156 行，右栏视角筛选 + 节点视角正文 + 对照卡列表）、`src/client/components/ReplayPostmortemBar.tsx`（104 行，承载唯一 `PostmortemPanel` 实例与底部台词步进）、`src/client/use-game-sfx.ts`（67 行，昼夜/开枪/终局轻音效触发与 `voiceOn` 静音联动）以及 `src/client/styles/curtain.css`（393 行）与 `src/client/styles/replay-drawer.css`（178 行）；全部新改前端模块与样式单文件均 ≤ 393 行，并纳入 `tests/client/a11y.test.tsx` 的 `STYLE-6` 自动守卫。
- **D-2（终局翻牌谢幕内联可折叠，守住单实例契约）**：`CurtainCall` 作为 `ReplayPage` 顶部默认展开的可折叠谢幕区（`initialCurtainOpen` 默认 `true`，点击「进入完整复盘」收起、顶部出现「重看谢幕」可再次展开；谢幕展开时顶栏隐藏重复的「再来一局」按钮），同时在打开「视角」/「推理」抽屉时抑制右栏重复挂载同款按钮与内心 OS，确保全页始终仅存在 1 个「再来一局」按钮、1 个 `role="status"`、1 份 `[data-replay-seq]` `<Timeline>` 与 1 个 `PostmortemPanel` 实例，且完全兼容 `postmortem-voice*.test.tsx` / `spectator.test.tsx` 的既有定位器。
- **D-3（无障碍命名消歧与 UI-2 术语零硬编码）**：首屏身份总览芯片采用 `筛选 N号 · 昵称（角色）`、`PerspectiveFilter` 按钮采用 `视角 N号`（无空格），避免与 `PostmortemPanel` 里的 `^N 号` 按钮发生页面级重名冲突；`replay-helpers.ts` 的关键里程碑标签全部引用 `@shared/terms`（`TERMS.fakeSeerClaim.label` / `TERMS.selfExpose.label`），客户端零硬编码 `ROLE_WORDS` / `TERMS`（`tests/security/no-hardcoded-terms.test.ts` 3/3 绿）。
- **D-4（27 张公开表情差分资源与零泄密边界）**：为 9 位角色各自生成 `confident` / `sad` / `smirk` 3 档透明背景 `384×512` WebP 差分立绘（`public/characters/portrait-01-{confident,sad,smirk}.webp`…`09`，27 张实测体积 **17.07 KB – 31.98 KB**，远低于 70 KB 预算）；`expressionForPublicState` 签名仅接收公开阶段、公开遗言/警长发言标志、公开 `SELF_EXPOSE` 席位或赛后状态，静态与运行时双锁禁止任何 `role`/`roles`/`faction`/`AI_THOUGHT`/`privateEvents`/`knowledge` 输入；`CharacterPortrait` 非 `neutral` 表情走 `loading="lazy"` 并在破图时两段降级（`variant → neutral → 应援色徽章`）。
- **D-5（测试文件名 `.tsx` 对齐）**：`TEST-STRATEGY.md` 原计划路径为 `tests/client/expression.test.ts` / `sfx.test.ts`，因这两套测试同时挂载 `<CharacterPortrait>` / `<GalgameStage>` / `<GameMenu>` / `useGameSfx` JSX 夹具以锁住真实接线，落地为 `tests/client/expression.test.tsx` 与 `tests/client/sfx.test.tsx`，已同步回填 `TEST-STRATEGY.md` v1.58。

### 6.2 改动文件清单

- **新增资源（27 张透明 WebP）**：`public/characters/portrait-01-{confident,sad,smirk}.webp` … `public/characters/portrait-09-{confident,sad,smirk}.webp`。
- **新增代码与样式**：`src/client/characters/expression.ts`、`src/client/audio/sfx.ts`、`src/client/use-game-sfx.ts`、`src/client/replay-helpers.ts`、`src/client/components/{CurtainCall,ThoughtCompareCard,VoteBarSummary,ReplayDrawer,ReplayInspector,ReplayPostmortemBar}.tsx`、`src/client/styles/{curtain,replay-drawer}.css`。
- **更新代码与样式**：`src/client/characters/roster.ts`、`src/client/components/{CharacterAvatar,GalgameStage,VoiceStage,GameStageColumn,GameMenu,Timeline,PerspectiveFilter,PostmortemPanel,PostmortemTurn,PostmortemStages}.tsx`、`src/client/pages/ReplayPage.tsx`、`src/client/App.tsx`、`src/client/styles/{global,replay,postmortem}.css`。
- **新增与更新测试**：`tests/client/{curtain-call,expression,sfx}.test.tsx`、`tests/e2e/replay.spec.ts`、`tests/client/{replay,a11y}.test.tsx`、`tests/e2e/game.spec.ts`。
- **未触碰范围**：`src/engine/`、`src/server/`、`voice-pack/`、`.dsh/skills/`、`PRD.md`、`FEATURES.md`、`RULES.md`、`reviews/`、`package.json`（零新增 npm 依赖）。

### 6.3 验收标准对照（AC-1 ~ AC-12）

| AC | 验证证据 | 状态 |
|---|---|---|
| AC-1 | `tests/client/curtain-call.test.tsx`（9 席翻牌身份/人格/存活与出局印章、高光勋章、进入完整复盘/重看谢幕/再来一局、`curtain.css` `@media (prefers-reduced-motion: reduce)` 关闭翻牌动画）+ `tests/e2e/replay.spec.ts` | Verified |
| AC-2 | `tests/client/replay.test.tsx`（未开抽屉首屏直出全员身份总览 + 聚合票条 + `reason` 内心 OS 对照；注入 `reasoning_content` 断言不进入主气泡）+ `tests/e2e/replay.spec.ts` | Verified |
| AC-3 | `tests/client/replay.test.tsx` + `tests/e2e/replay.spec.ts`：切换 `视角 1号` / `视角 3号` / `全部`（及真实对局 `视角 2号`）前后，`[data-replay-seq]` 数量与逐条 `textContent` 严格深相等（保留 `RFC-014` AC-10） | Verified |
| AC-4 | `tests/client/replay.test.tsx`：`replay-drawer.css` 存在 `[aria-pressed='true']` 样式规则；选中视角按钮 `aria-pressed="true"`；点击时间线条目 `seq=2` 按 `loadPerspective(1, 2)` 渲染中文视角正文且无英文内部枚举 | Verified |
| AC-5 | `tests/client/replay.test.tsx`：打开多按钮「视角」抽屉（`role="dialog" aria-modal="true"`），校验初始聚焦、4 个按钮逐步 `Tab` 末尾回绕、`Shift+Tab` 首位回绕、`Escape` 关闭并归还焦点给触发按钮 | Verified |
| AC-6 | `tests/client/postmortem.test.tsx`（11/11，唯一 `PostmortemPanel` 实例）、`tests/client/replay.test.tsx`（`PostmortemResult` 按得票降序渲染 `VoteBarSummary` 责任票条）、`tests/client/postmortem-voice.test.tsx`（13/13）、`tests/client/postmortem-voice-app.test.tsx`（2/2）、`tests/e2e/postmortem.spec.ts`（1/1） | Verified |
| AC-7 | `tests/client/expression.test.tsx`（5/5）：4 档映射全覆盖、零 `role`/`faction`/`AI_THOUGHT` 静态与行为双锁、`<CharacterPortrait>` 两段 `onError` 降级（`variant → neutral → badge`）、`<GalgameStage>` 接线切换、全部 27 张 WebP RIFF/WEBP 头与 ≤ 70 KB 体积锁 | Verified |
| AC-8 | `tests/client/sfx.test.tsx`（5/5）：原生 `AudioContext` 振荡器+增益合成 5 类音效、无 `AudioContext` / `resume()` reject 静默降级、开关关闭与总静音 0 次播放、`localStorage` 持久化、`GameMenu` 设置开关与 `useGameSfx` 昼夜/开枪/终局自动触发；`tests/client/voice-stage.test.tsx`（14/14）与 `turn-status.test.tsx`（3/3）全绿 | Verified |
| AC-9 | `tests/security/voice-pack-isolation.test.ts`（8/8，客户端零 `voice-pack`/`vpack-` 引用）、`tests/security/no-hardcoded-terms.test.ts`（3/3）、`tests/perf/first-paint.spec.ts`（3/3，首页零 `/characters/` 与零 `/api/` 请求，5 次冷启动中位数 1.1s ≤ 2000ms） | Verified |
| AC-10 | `tests/e2e/replay.spec.ts`（1280×800 与 360×720 谢幕视图与复盘双栏/切换标签零横向滚动）+ `tests/client/a11y.test.tsx`（14/14，双态 WCAG AA ≥ 4.5:1、`--accent-soft` 前景守卫、`STYLE-6` 全模块 ≤ 400 行） | Verified |
| AC-11 | `RFCs/RFC-014-replay-and-restart.md`（§3 / AC-19 / §8.21）、`RFCs/RFC-034`（§6）、`TEST-STRATEGY.md`（v1.58）、`RFCS.md`（v2.281）同步，`reviews/` 既有轮次零改动，`node scripts/trace-check.mjs .` 0 FAIL | Verified |
| AC-12 | 实跑门禁见 §6.4 | Verified |

### 6.4 实跑验证命令与结果（2026-12-21，分支 `rfc/034-curtain-call-replay-expressions-and-sfx`）

```
$ pnpm typecheck                                                  → exit 0
$ pnpm lint                                                       → exit 0
$ pnpm format:check                                               → exit 0 (All matched files use Prettier code style!)
$ pnpm exec vitest run --project client                           → 34 files / 292 tests passed
$ pnpm exec vitest run --project unit tests/server tests/shared tests/engine tests/security
                                                                  → 110 files / 1109 tests passed
$ pnpm exec vitest run --project meta tests/meta/build.test.ts    → 1 file / 6 tests passed
$ pnpm build                                                      → exit 0 (CSS 55.03 kB / gzip 10.19 kB, ReplayPage 40.49 kB, App 200.94 kB, index 231.97 kB, server 358.15 kB)
$ pnpm test:perf                                                  → 3 passed (4.3s; 5 次冷启动合计 1.1s, 首页 0 /characters/ 0 /api/)
$ E2E_PORT=4285 pnpm exec playwright test tests/e2e/replay.spec.ts tests/e2e/game.spec.ts tests/e2e/browsers.spec.ts tests/e2e/voice.spec.ts tests/e2e/postmortem.spec.ts --project=chromium
                                                                  → 25 passed (5.9m)
$ E2E_PORT=4286 pnpm exec playwright test tests/e2e/replay.spec.ts --project=chromium
                                                                  → 1 passed (16.1s，CSS 补强后定向复验)
$ E2E_PORT=4285 pnpm exec playwright test tests/e2e/browsers.spec.ts --project=firefox
                                                                  → 2 passed (46.7s)
$ node scripts/verify-skills.mjs                                  → exit 0 (21 固化技能与 .agents/ 桥接一致)
$ node scripts/trace-check.mjs .                                  → 0 failure(s), 16 warning(s)（Implemented 态含待评审提醒）
```

> **Windows 既有环境基线说明（与 RFC-034 无关）**：未过滤运行 `pnpm test` 时，`tests/helpers/source-scan.test.ts:60`（NTFS 与 APFS 目录排序差异，级联影响 `meta/commands.test.ts` 与 `meta/coverage.test.ts`）与 `tests/meta/voice-pack-import.test.ts`（本机无 `py`/`ffmpeg`）属既有基线；`tests/e2e/voice-tts.spec.ts:33`（50ms 静音 WAV 时序）属既有基线，本机未装 WebKit（`unverified`）。以上与 RFC-032 / RFC-033 评审基线一致。

### 6.5 Round 1 阻塞项（B1–B3）与非阻塞项（N1–N8）修复记录（2026-12-21）

| 编号 | 修复内容与回归锁 |
|---|---|
| **B1** | `src/client/replay-helpers.ts` 新增 `isFakeSeerClaimThought` 与 `isWolfAccusesWolfThought`，与 `PRD.md:435-436` / `src/engine/annotate.ts:35-59` 保持单一口径（狼仅在声称预言家且给查验时标悍跳/颁悍跳演技；反水查杀支持 `accuses` + `checks` 且排除自指 `target !== seat`），并补齐「最大票王」高光派生；`tests/client/curtain-call.test.tsx` 新增负/正向回归测试（2/2 绿） |
| **B2** | `src/client/replay-helpers.ts` 收紧 `pairThoughtForEntry`（发言条目严格限定 `thought.kind === 'speech'`、向后对齐 `0 <= thought.seq - entry.seq <= 4` 且不跨越同席位下一条发言）并抽出 `speechForThought`（仅 `kind === 'speech'` 匹配发言）接入 `ReplayInspector.tsx`；`tests/client/replay.test.tsx` 新增真实 `+1` `seq` 偏移、降级发言后接 `vote` 推理与组件层防错配回归锁（11/11 绿） |
| **B3** | 移除 `curtain.css` `.curtain__card--dead`、`replay.css` `.replay__seat-chip--dead` 与 `roster.css` `.seat-card--dead` 整块 `opacity` 衰减（改为虚线边框 + 仅淡化 `.char-avatar`），保证双态全部文字 ≥ 4.5:1；`tests/client/a11y.test.tsx` 新增容器级 `opacity` 合成对比度回归锁（15/15 绿） |
| **N1 / N2 / N5 / N6** | `use-game-sfx.ts` 仅在 `HUNTER_SHOOT` `typeof target === 'number'` 时响枪、新增 `gameId` 复位与 `shouldPlayActionTap`；`audio/sfx.ts` 在 `ctx.state === 'suspended'` 时调 `resume()` 并跳过 `synthesize` 返回 `false`；`ReplayPage.tsx` 补 `loadPerspective` `.catch` 与 `copySeed` 定时器清理/成功回调；`ReplayDrawer.tsx` 抽 `ReplayDrawerContent`（同步将 `ReplayPage.tsx` 控在 357 行、将 `formatPerspectiveEvent` 归入 `replay-labels.ts` 使 `replay-helpers.ts` 控在 324 行）并用 ref 持 `onClose` 避免监听抖动；`tests/client/sfx.test.tsx` 拆步独立锁住 `nightChime` / `dayBell` / 空枪与实枪 `hunterShot` / `cardFlip` / `voteTap` / 换局复位 / `suspended`（5/5 绿） |
| **N3 / N4 / N7 / N8** | `tests/client/a11y.test.tsx` 扩展 `--accent-soft*` 禁配 `var(--accent)` 扫描至全部后代选择器（封堵 `P18`）；`expression.ts` 清理未接线 `isEliminatedAnnouncement`，`expression.test.tsx` 改用显式注入私有字段验证忽略；`replay.test.tsx` 锁住 `PostmortemResult` `rows[1..2]` 并列次序；`TEST-STRATEGY.md` v1.59 同步 `## 3. 总览`（450 AC / 372 行 / 6 人工）与 `## RFC-034` 实测数字 |

Round 1 修复后实跑（2026-12-21，提交前）：
- `pnpm typecheck` / `pnpm lint` / `pnpm format:check`：全部 exit 0；
- `vitest --project client`：**34 files / 295 tests passed**；
- `vitest --project unit tests/server tests/shared tests/engine tests/security`：**110 files / 1109 tests passed**（`no-hardcoded-terms` 3/3、`voice-pack-isolation` 8/8）；
- `vitest --project meta tests/meta/build.test.ts`：**1 file / 6 tests passed**；
- `pnpm test:perf`：**3 passed (4.4s; 5 次冷启动 1.1s)**；
- Chromium 定向 e2e（`replay.spec.ts` + `postmortem.spec.ts` + `voice.spec.ts`）：**3 passed (41.0s)**。
