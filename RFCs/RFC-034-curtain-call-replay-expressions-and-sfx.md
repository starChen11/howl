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
