# RFC-033 · 原创萌系角色形象、主屏常驻席位阵与 Galgame 立绘舞台

**Features**: F67
**Depends on**: RFC-012, RFC-013, RFC-025, RFC-032
**Rules**: ARCH-1, ARCH-9, AI-8, SEC-5, UI-1, UI-2, UI-3, UI-4, UI-5, A11Y-1, A11Y-2, A11Y-3, A11Y-4, OPS-4, TEST-5, TEST-6, STYLE-1, STYLE-2, STYLE-5, STYLE-6, STYLE-7, DOC-1, DOC-2, RUL-14, RUL-15, RUL-18, RUL-19, RUL-20, RUL-21, RUL-22, RUL-23, RUL-24
**Complexity**: High

> 来源：`changes/CHANGE-REQUEST-029.md`（C2，2026-12-20 用户接受 1A / 2A / 3A）、`PRD.md` v0.18（FR-52 / D63）、`FEATURES.md` v1.12（F67 / 演进关联 F21, F26, F28, F40, F42, F60）。

---

## 1. 摘要

落地 CR-029 阶段二（C2），彻底解决「10 位萌系女声优云端语音配黑底纯数字编号」的声画割裂与「主屏看不见 9 人桌位」的核心体验断层：

1. **9 位原创二次元萌系角色视觉池**（头像 + 半身立绘 + 应援色 + 纯视觉装饰昵称，对话与规则仍称座位号），按 `seed` 在客户端确定性洗牌映射，严格与隐藏身份、真人席位、`voice-pack/` 解耦，资源放 `public/characters/` 仅进对局懒加载；
2. **主屏常驻 9 人角色席位阵**（桌面端卡片阵、移动端顶部紧凑单行可滑头像条），同步取代并更新 `RFC-012` AC-9（C-281）与 `tests/e2e/game.spec.ts`；
3. **5 种身份魔导风 `IdCard`**（药水瓶图标、预言家星象笔记卡、移动端顶栏快速展开）；
4. **重构真正的 Galgame 剧情舞台**：立绘登场 + 思考云朵气泡 + 半透明柔光名牌台词框 + 声浪与一键静音 / 自动手动 / 下一条 / 快进本轮，消除与上方记录区逐字重复，同时原封不动保留 `VoiceGate` / `TurnGate` 心跳与门闸契约；
5. **统一防误触的带头像点选 + 确认面板**（投票、查验、毒药、开枪、警徽移交/撕徽）、警长定序弧线预览、角落紧凑自曝胶囊，以及**观战真相视图浮层抽屉**。

---

## 2. 技术方案

### 2.1 原创萌系角色视觉池与确定性洗牌映射

- 新增纯前端视觉配置 `src/client/characters/roster.ts`：定义 9 位原创二次元萌系角色（稳定视觉 ID `char-01`…`char-09`、中文萌系装饰昵称、鲜明应援色与对比安全的浅/深徽章色、头像路径 `/characters/avatar-01.webp`、默认半身立绘路径 `/characters/portrait-01.webp`）。
- **静态资源与首屏隔离**：
  - 9 张头像（单张 ≤ 15KB WebP）与 9 张半身立绘（单张 ≤ 70KB WebP）放于 `public/characters/`；
  - 首页 `Home.tsx` **严禁**引用、预加载或导入角色图片；进入对局页（`App.tsx` 懒加载 chunk）后按需渲染，保证 `pnpm test:perf` 5 次冷启动中位数 ≤ 2s（NFR-8 / OPS-4）；
  - 图片加载失败时优雅回退为该角色应援色圆形徽章 + 座位号，不出现破图图标。
- **确定性纯视觉洗牌（零泄密铁律）**：
  - 提供纯函数 `assignCharacters(seed: number): Readonly<Record<SeatId, CharacterProfile>>`，仅以对局 `seed` 做确定性 Fisher-Yates 洗牌映射到 `1..9` 号席位；
  - **绝不读取** `role`、`isPlayer`、`personaId` 或任何私有事件；同一 `seed` 刷新或重放得到完全相同的席位→角色映射；
  - **绝不读取或引用** `voice-pack/`、`vpack-*`、`audio/` 或服务端语音映射（严守 `RUL-24`）。
- **称呼边界（用户 2A 拍板）**：
  - 席位卡与 Galgame 名牌显示为「`3号` · 桃奈」（座位号为主视觉锚点，装饰昵称为副标识）；
  - 规则事件、Prompt、AI 台词、投票回执与语音播报仍保持「3 号」，不修改服务端或引擎。

### 2.2 主屏常驻 9 人萌系席位阵（同步演进 `RFC-012` AC-9）

- 新增 / 升级 `SeatRoster`（或升级 `SeatGrid`）直接常驻对局主屏：
  - **桌面端（≥ 1024px）**：位于主舞台上方（或双排紧凑卡阵），每席展示圆形萌系头像、`N号` + 装饰昵称、应援色边框、状态文字徽章（存活 / 已发言勾章 / 出局柔和去色+文字印章 / 警长金色小皇冠+`1.5票` / 警上 / 退水 / 本人「你」角标）；正在发言者带呼吸光环与声波图标；正在思考者显示 `💭 思考中…` 微标；
  - **移动端（< 1024px）**：顶栏精简为紧凑单行（阶段/天数/倒计时/身份卡按钮/菜单按钮），下方放一行紧凑横向可滑 9 头像条（高度 ≤ 72px，当前发言者自动平滑滚入视口中央，不引发整页横向滚动）；
  - 本 RFC 落地时同步更新 `RFC-012` §2.1 / §2.4 / AC-9 与 `tests/e2e/game.spec.ts`（取代旧的「未开菜单 `.seats` 数量为 0」断言）。

### 2.3 魔导风 `IdCard`

- 为 5 种身份（名称一律取自 `ROLE_LABELS`，严守 `UI-2`）设计原创内联 SVG 魔导/塔罗徽章与阵营色带；
- 女巫剩余药水以「解药魔药瓶 / 毒药魔药瓶 + 可用/已用文字」展示；预言家查验记录以「星象笔记卡片」呈现；
- 桌面端保留在侧栏紧凑卡，移动端收纳为顶栏「我的身份」徽章按钮，点击弹出/收起完整身份卡，释放手机端纵向阅读空间。

### 2.4 重构真 Galgame 立绘舞台（保留 `VoiceGate` / `TurnGate` 契约）

- **舞台呈现**：
  - 中央舞台展示当前发言角色的半身立绘（随说话人切换微弹入场，遵守 `prefers-reduced-motion`）；AI 思考态（`thinking`）时在对应角色位置/舞台区显示萌系 `💭 思考中…` 云朵气泡；
  - 下方为半透明柔光 Galgame 台词框：左上悬浮角色应援色名牌（`N号 · 昵称` + 阶段标签如「竞选发言 / 遗言 / 归票」）、正文逐字流式渲染（`UI-3`）、右下跳动继续小三角光标、左下声浪动效与一键快捷工具栏（**静音/开声**、**自动/手动推进**、**下一条**、**快进本轮**）；
  - 修正非模态舞台区误标 `role="dialog"` 与按钮嵌套问题（`A11Y-4`），保留 `aria-live` 公告与键盘 `Enter`/`Space` 推进；
- **消除与 `SpeechFeed` 逐字重复**：正在舞台聚焦播报的那一条当前台词不在历史讨论记录区重复高亮渲染，播完或跳过后平滑进入可折叠/侧栏的「讨论记录（Log）」；纯文字静音模式下直接显示清爽的讨论记录流；
- **零破坏语音门闸**：原封不动保留 `VoiceStage` 的队列顺序、5 秒 `playing` 心跳、`played` / `off` 回调、`onActiveChange` / `onCurrentChange` 与 `TurnGate` 的 `blocked` / `ready` 接线（`RUL-20`–`RUL-23`）。

### 2.5 统一防误触决策面板与观战真相浮层

- **带头像的卡片点选 + 确认面板**：统一重构 `VoteInput`、`NightAction`（预言家查验、女巫毒药、狼队自由投票）、`ShootInput`、`SheriffPanel`（警下投票、警徽移交/撕徽）——玩家先点选带萌系头像与座位号的候选卡（明确高亮选中框），再点底部主确认按钮提交（如「确认投给 3 号」「确认毒杀 3 号」「确认撕掉警徽」），消除单点误触；`弃权` / `不用药` 作为样式清晰区分的次级按钮单独排布。
- **警长定序可视化**：在 `SheriffPanel` 发言顺序选择处提供迷你座位方向预览，直观标出「顺时针 / 逆时针」的前 3 位发言席位。
- **紧凑狼人自曝入口**：`SelfExposeButton` 从整屏横条收束为身份卡/发言区角落的紧凑危险胶囊（保留两步确认与仅存活狼人白天可见规则）。
- **观战真相视图浮层抽屉**：出局观战点击「打开真相视图」改为居中/右侧独立浮层抽屉（`role="dialog" aria-modal="true"`，含 `Escape` 关闭与焦点陷阱），按狼人阵营 / 神职 / 村民分栏展示头像 + 身份 + 夜间行动线，不再撑爆 `.app__footer`。

---

## 3. 交付物

| 类别 | 文件 |
|---|---|
| 美术资源 | `public/characters/avatar-01.webp`…`09.webp`、`public/characters/portrait-01.webp`…`09.webp` |
| 角色与视觉模块 | `src/client/characters/roster.ts`、`src/client/components/{CharacterAvatar,RoleArtSvg,GalgameStage,SeatRoster,TargetPicker,TruthModal}.tsx` |
| 现有组件重构 | `src/client/App.tsx`、`src/client/components/{StatusBar,IdCard,VoiceStage,SpeechFeed,VoteInput,NightAction,ShootInput,SheriffPanel,SelfExposeButton,SpectatorBar}.tsx`、对应 `src/client/styles/*.css` |
| 规格与测试同步 | `RFCs/RFC-012-game-ui-onboarding-and-responsive.md`（AC-9 / §2 同步）、`tests/client/{characters,galgame-stage,target-picker,truth-modal,voice-stage,turn-status,a11y}.test.tsx`、`tests/e2e/{game,voice,browsers}.spec.ts`、`tests/perf/first-paint.spec.ts` |

---

## 4. 边界与非目标

- **不做**：终局全员翻牌谢幕、复盘首屏改造、立绘多表情差分与 Web Audio 微音效（归 `RFC-034`）；让 LLM 对话改称角色昵称（用户 2A 明确不做）。
- **不改**：`src/engine/`、服务端规则与语音路由、`voice-pack/` 隔离边界、`.env` 配置。

---

## 5. 验收标准

1. **9 角色确定性洗牌与零泄密**：`assignCharacters(seed)` 对 1..9 号产出 9 个互异角色；同一 `seed` 多次调用结果完全一致；对调隐藏身份或 `playerSeat` 不改变映射（`SEC-5` / `AI-8`）。
2. **严守 `voice-pack/` 隔离（RUL-24）**：客户端源码与构建产物零引用 `voice-pack`、`vpack-`、`audio/` 或声线转写；`tests/security/voice-pack-isolation.test.ts` 与 `tests/meta/build.test.ts` 全绿。
3. **美术资源体积与首页冷启动预算（NFR-8 / OPS-4）**：头像 ≤ 15KB/张、半身立绘 ≤ 70KB/张；首页加载到「开始一局」可点期间零 `/characters/` 与 `/api/` 请求；`pnpm test:perf` 5 次中位数 ≤ 2000ms。
4. **主屏常驻 9 席位阵（演进 `RFC-012` AC-9）**：桌面端（≥ 1024px）与移动端（360×720）未打开 ESC 菜单时，主屏即渲染全部 9 席头像与座位号、装饰昵称、存活/出局文字、警长/警上/退水标签、本人标记与当前发言高亮，且 360px 整页无横向滚动。
5. **称呼边界（用户 2A）**：席位与名牌同时显示座位号与装饰昵称（`N号 · 昵称`），但提交给服务端的 action、事件流与 AI 台词不替换为昵称。
6. **魔导风身份卡**：5 种身份使用 `ROLE_LABELS` 且各具视觉徽章；女巫药水与预言家查验记录均有图形 + 文字双表达（`A11Y-3`）；移动端可从顶栏展开/收起身份卡。
7. **真 Galgame 立绘舞台与无重复显示**：语音开启且有当前播报台词时，舞台展示对应角色立绘、应援色名牌、流式正文、声浪与「静音 / 自动手动 / 下一条 / 快进本轮」控件；当前正在播报的该条 `seq` 不在记录区重复展示；点击「快进本轮」清空当前待播队列并触发 `played` 放行。
8. **`VoiceGate` / `TurnGate` 契约零退化（RUL-20–23）**：5 秒 `playing` 心跳、15 秒失联放行、弹窗/语音阻塞期间 `turnStatus('blocked')` 与放行后起算倒计时全部回归通过；舞台容器不误标 `role="dialog"` 且无交互控件嵌套。
9. **统一带头像点选 + 确认面板**：放逐投票、预言家查验、女巫毒药、猎人开枪、警下投票与警徽移交/撕徽均需「点选目标（高亮）→ 点击确认」两步提交；单点候选头像不会直接发出 `POST /actions`；弃权/不用药独立清晰区分。
10. **警长定序可视化与紧凑自曝**：警长选序界面显示顺时针/逆时针的前 3 位发言顺序预览；狼人自曝按钮紧凑收纳（宽度不拉满整屏），保留二次确认与非狼不可见。
11. **观战真相浮层抽屉**：出局后点「打开真相视图」在 `role="dialog" aria-modal="true"` 浮层抽屉中分阵营展示 9 席头像与身份及夜间行动，支持 `Escape` 关闭与焦点管理，不撑高 `.app__footer`；关闭后立即恢复公开视角（F28）。
12. **图片容错与术语合规**：角色图片触发 `onError` 时自动降级为应援色圆形徽章 + 座位号；`tests/security/no-hardcoded-terms.test.ts` 与 `tests/client/a11y.test.tsx` 双态对比度全绿。
13. **同步更新 `RFC-012` 文档与 e2e**：`RFC-012` AC-9 与 `tests/e2e/game.spec.ts` 同步更新为常驻 9 席位契约，无文档与测试矛盾。
14. **全量门禁**：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`、`pnpm build`、`pnpm test:e2e`（含 `browsers.spec.ts` / `voice.spec.ts` / `voice-tts.spec.ts`）、`pnpm test:perf` 与 `node scripts/trace-check.mjs .` 全绿。
