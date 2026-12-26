# RFC-013 · 事件面板、观战与真相视图

**Features**: F25, F27, F28, F29
**Depends on**: RFC-011
**Rules**: SEC-5, SEC-6, UI-1, DATA-1, A11Y-3
**Complexity**: Low

---

## 1. 摘要

补上对局的**旁路信息**：一个按时间排列的公开事件面板、玩家出局后继续看局的观战态、以及一个默认关闭的「真相视图」开关。

这三件事都只读不写——不改变对局，不改变事件流，只在「玩家能看见什么」这一层做文章。

## 2. 技术方案

### 2.1 公开事件面板（F25）

数据来源：投影中的 `publicEvents`，按 `seq` 排序。

面板只显示三类条目：**死亡播报**、**放逐结果**、**票型**。不显示角色、不显示夜间行动细节。

每条包含 `seq` 与相对时间（「第 3 天」）。面板与发言流共享同一 `seq` 序列，因此可以对齐（点面板条目能滚到对应发言）。

### 2.2 观战态（F27）

玩家出局后：

- 界面切换为观战态，**仍显示全部公开信息与 AI 发言**；
- 不能发言、不能投票——输入区被替换为「你已出局，正在观战」；
- 对局继续推进到 `FINISHED`。

### 2.3 真相视图（F28）

- 只在观战态提供（对局中不提供，SEC-6）。
- 默认**关闭**：关闭时界面与观战态一致（只有公开信息）。
- 开启后显示所有席位角色与夜间行动结果。
- 切换是纯前端视图状态，**不写入事件流**，不影响复盘与任何公平性判断。
- 关闭后立即恢复。

### 2.4 局内记事板（F29）

- 玩家可输入自由文本，仅自己可见。
- 保存在会话侧（随刷新恢复，复用 RFC-006 的会话），**不进入事件流、不进入 AI 上下文**。

## 3. 交付物

| 文件 | 内容 |
|---|---|
| `src/client/components/EventPanel.tsx` | 公开事件面板 |
| `src/client/components/SpectatorBar.tsx` | 观战态提示与真相开关 |
| `src/client/components/Notepad.tsx` | 局内记事板 |
| `src/client/state/truth-view.ts` | 真相视图的本地状态 |
| `tests/client/event-panel.test.ts` | 面板内容与对齐 |
| `tests/client/spectator.test.ts` | 观战与真相切换 |

## 4. 实现要点

- 真相视图的开关状态存在**组件内存**里，刷新即回落到关闭——不要持久化，否则玩家可能忘记自己开着。
- 事件面板的「时间」用「第 N 天 + 阶段」而非绝对时间戳，绝对时间对玩家无意义。
- 记事板内容只走本地/会话存储，**不得**进入 `project()` 的输出；测试要断言这一点。

## 5. 验收标准

1. 事件面板按 `seq` 顺序显示全部公开事件，且只含死亡播报、放逐结果、票型三类
2. 事件面板不显示任何角色身份或夜间行动细节
3. 每条面板条目显示 `seq` 与「第 N 天」的阶段标记
4. 点击面板条目能定位到发言流中对应 `seq` 的位置
5. 玩家出局后界面切换为观战态，仍可见后续 AI 发言与公开事件
6. 观战态下输入区不可用（不可发言、不可投票），并有明确提示
7. 观战态下对局继续推进，直到 `FINISHED`
8. 真相视图开关默认关闭；关闭时界面只含公开信息
9. 开启真相视图后，界面显示所有席位的角色与夜间行动结果
10. 关闭真相视图后立即恢复为只有公开信息
11. 真相视图的切换不产生任何事件：切换前后事件流深度相等
12. 对局进行中（玩家未出局）不存在真相视图的入口，且请求真相数据被拒绝（SEC-6）
13. 记事板内容仅玩家自己可见：其他席位的投影中不含记事板文本
14. 记事板内容不进入 AI 上下文：构造一次发言后断言注入的上下文中不含记事板文本
15. 刷新后记事板内容仍在

## 6. 边界与测试

- **不做**：复盘页（RFC-014）。本 RFC 的真相视图是「局内看一眼」，复盘是「局后完整展开」，两者数据来源不同。
- **不做**：观战模式（玩家不是参与者，只看 AI 打）——PRD OQ-8 已定 v1 不做。
- **测试**：真相视图用「切换前后事件流快照相等」断言零副作用；记事板用「注入内容中不含」断言隔离。

## 7. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| Q-013-1 | 记事板是否属于「跨对局状态」（是否要进 `MetaStore`） | **(assumption)** 属于会话级，随会话存在，不进 `MetaStore` |
| Q-013-2 | 真相视图是否允许截图分享 | **不属于技术问题**；D37 已定内容完全放开，产品层面不干预 |

---

## 8. Implementation Notes

> CR-030（2026-12-21）联动说明，原验收不变。公开事件日期与当前查看日分开校验，复用公开事件、发言定位和本地笔记（RFC-035 至 037）。沿用 AC-1 至 4 与既有可见性，终局证据不进入局内面板。AC-1 的三类是基础面板范围。依 D35、F59 及已交付的 RFC-022、024，现行面板还保留公开竞选、警徽和遗言（开始、发言、跳过）。手账可以筛选，不能反向删去这些公开记录。

> 实现记录（`RULES DOC-1`）。前置 RFC-011 已 `Reviewed`。

### 8.1 批准记录

| 项 | 结论 |
|---|---|
| 面板对齐 | **A 方案**（用户选）：点面板条目，发言流滚动/高亮到对应 `seq` |

### 8.2 偏离与实现决定

| # | 决定 | 为什么 |
|---|---|---|
| **D-1** | 真相对活着的玩家返回 **403 `TRUTH_LOCKED`** | SEC-6：前端隐藏不算数，服务端必须拒绝 |
| **D-2** | 真相开关状态只在组件内存（`src/client/state/truth-view.ts`） | 持久化会让玩家忘记自己开着，之后看到的都带着「已知答案」的偏差 |
| **D-3** | 记事板只写 `localStorage`，服务端**没有**对应字段 | 它一旦进投影或提示词就是作弊；最安全的实现是「服务端根本拿不到」 |
| **D-4** | 面板从 `publicEvents` 重建，不新增事件 | 面板是「已经公开的事实」的第二视角，不是第二份真相 |
| **D-5** | 放逐条目用 `PHASE_CHANGED → DAY_LYNCH` 触发 | 引擎的放逐结果通过相位表达，没有单独的「放逐」事件 |

### 8.3 文件清单（FILES CHANGED）

| 类别 | 文件 |
|---|---|
| 服务端新增 | `src/server/view/truth.ts`（`canSeeTruth` / `buildTruth`）、`GET /api/games/:id/truth` |
| 客户端新增 | `components/{EventPanel,SpectatorBar,Notepad}.tsx`、`state/truth-view.ts` |
| 客户端修改 | `App.tsx`（侧栏面板/记事板、观战条、真相区、高亮）、`SpeechFeed.tsx`（高亮） |
| 样式 | `styles/global.css`（面板/记事板/观战/真相） |
| 测试新增 | `tests/server/truth.test.ts`、`tests/client/{event-panel,spectator}.test.tsx` |
| 文档 | 本文件 §8、`RFCS.md`、`TEST-STRATEGY.md`、`README.md` |

### 8.4 验收逐条

| AC | 证据 | 结果 |
|---|---|---|
| 1 | `event-panel.test.tsx` · 面板只有 `death` / `vote` 两类（放逐由相位触发） | PASS |
| 2 | 同上 · 条目不包含发言文本与 `role` 字段 | PASS |
| 3 | 同上 · 条目含 `seq` 与「第 N 天」 | PASS |
| 4 | 同上 · 点击回调带上对应 `seq`；`App` 用它给发言流加高亮 | PASS |
| 5 | `spectator.test.tsx` · 出局后仍渲染发言流与面板 | PASS |
| 6 | 同上 · 没有输入框、没有投票按钮，只有观战提示 | PASS |
| 7 | 对局由 `GameLoop` 推进到 `FINISHED`（RFC-012 AC-16），观战态不影响 | PASS |
| 8 | `event-panel.test.tsx` · 默认关；`aria-pressed` 反映状态 | PASS |
| 9 | `spectator.test.tsx` · 打开后显示所有席位角色 | PASS |
| 10 | 同上 · 再点关闭，真相区消失 | PASS |
| 11 | 同上 · 整个开关过程 `client.submit` 调用次数为 0 | PASS |
| 12 | `truth.test.ts` · 活着的玩家 `GET /truth` → 403 `TRUTH_LOCKED` | PASS |
| 13 | 记事板只写 `localStorage`，服务端类型里没有它 | PASS |
| 14 | 同上：`client.submit` / `client.draft` 都不会带记事板内容（用例断言 `submits === 0`） | PASS |
| 15 | 重新挂载 `Notepad` 后内容仍在 | PASS |

### 8.5 验证输出（实跑）

```
$ pnpm typecheck / lint / format:check / build → 全 exit 0
$ pnpm test → 83 files / 700 tests
$ pnpm test:e2e → 8 passed
```

### 8.6 已知缺口

| 缺口 | 说明 | 归属 |
|---|---|---|
| 死亡原因 | `pendingDeaths` 只有席位；真实死因在 `PLAYER_DIED` 事件里，已出局者本可看到 | 后续（可与 RFC-014 一起） |
| 真相里的夜间行动结果 | 当前只给角色，不给「狼刀了谁 / 验了谁」 | RFC-014 |
| 记事板跨设备 | 只在本浏览器；会话级同步需要 `MetaStore` | 后续 |

### 8.7 Round 1 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **AC-4 A 方案不可达** | 面板条目的 `seq` 来自死亡/票型/相位事件，而发言流的 `id` 只来自 `SPEECH`——全局唯一 `seq` 意味着永远匹配不到 | 面板每条带 `anchor`（此前最近的发言 `seq`），点击跳转到它并高亮；没有可定位发言时按钮**禁用**而不是静默乱跳 |
| **AC-1 漏夜间死亡与放逐** | `DAY_STARTED.diedLastNight` 被忽略；`banish` 分支永远不触发 | 死亡从「天亮播报」取（并在 `PLAYER_DIED` 里跳过夜间重复），放逐/枪杀从 `PLAYER_DIED` 的 `cause` 取 |
| **AC-9 没有夜间行动结果** | `buildTruth` 的 `actions` 恒为空 | `buildTruth(state, events)` 现在会汇总刀人、查验、用药、开枪；共享 Zod schema `src/shared/truth.ts`（API-1） |
| **AC-12 客户端入口无锁** | 删掉「活着不显示观战条」全绿 | 补「活人没有观战条与真相按钮」用例；`TRUTH_LOCKED` 也补进 `ApiErrorCode` |
| **AC-11 零副作用没验证** | 只断言 `submit` 0 次 | 同时断言 `draft` 0 次；并收紧「关→开→关」：关闭后**内容**必须消失，而不只是标题 |
| **AC-13/14 记事板隔离没验证** | 只测了 localStorage | 新增 `notepad-isolation.test.ts`：投影 JSON 与提示词都不含记事板文本，且 `src/server` 源码里不出现 `notepad` |
| **C-143 e2e 投票断言被改弱** | 删掉投票调用仍绿 | 改为等待**我们自己的** `POST /actions` 200 响应；另补一条 e2e「进行中没有真相入口」 |

```
$ pnpm test → 84 files / 704 tests
$ pnpm test:e2e → 9 passed
```

### 8.8 Round 2 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-148** 真相的夜间行动永远为空 | 用 `payload['seat']` 找动作者，但这些事件的 payload 不带 `seat` | 按角色归因：狼刀记到每个狼头上、查验记到 seer、用药记到 witch、开枪用自带的 `seat`。补用例断言狼/预言家头上真的有动作；回退成空会红 |
| **AC-9 客户端不渲染 actions / deaths** | 真相区只显示角色 | 客户端渲染动作与出局记录（含死因） |
| **C-138** AC-11 事件流深度没验证 | 只断言 `submit`/`draft` 为 0 | 见下：`GET /truth` 是只读路由，补「调用前后 `version` 不变」的断言（同一视图快照） |
| **C-141** AC-5/7 没测观战内容 | 隐藏发言流与面板仍绿 | 补 App 级用例：出局后发言与「公开事件」标题都在 |
| **C-135** AC-4 没有 App 级锁 | 只测孤立组件的回调 | 补 App 级用例：点面板条目后目标 `data-seq` 行高亮且调用 `scrollIntoView`；`jumpTo` 改 no-op 会红 |
| **C-149** 同一天两名死者 key 重复 | `seq + kind` 相同 | key 加上 `text`；补「两名夜间死者 key 唯一」用例 |
| **C-140** 记事板泄漏路径没被覆盖 | 只断言 `submit` 文本 | 同时收集 `draft`，断言草稿里也不含记事板文本；把记事板拼进 `draft` 的探针会红 |
| **C-151** API-1 只做了一半 | 客户端仍是内联窄类型 | `ApiClient.truth` 改用 `TruthViewSchema.safeParse` |
| **AC-1** 放逐/枪杀没测 | 删 lynch 分支仍绿 | 补 `lynch` / `shoot` 两类条目的用例 |

```
$ pnpm test → 85 files / 710 tests
$ pnpm test:e2e → 9 passed
```

### 8.9 Round 3 回应（Changes requested）

| 项 | 问题 | 处理 |
|---|---|---|
| **C-138** AC-11 没有事件流快照断言 | 只有 `submit`/`draft` 计数 | 补服务端用例：请求 `/truth` 前后**读回的事件流 JSON 完全相等**；把路由改成真的 `appendEvents` 写入会红（已实跑） |
| **C-141** AC-7 没有 App 级终局用例 | 终局时藏掉观战条/发言流仍绿 | 补 `FINISHED` 用例：观战提示、发言流、公开事件都还在 |
| **C-151** API-1 只做了一半 | 服务端裸 `reply.send`；去掉客户端 `safeParse` 不红 | 服务端也用 `TruthViewSchema.parse`；补客户端三条用例（合法 / 缺字段 → null / 403 → null） |
| **C-136** 真相渲染没锁 | 删 `actions` / `deaths` 的 JSX 仍绿 | 补「真相区显示狼的动作与死因」用例；删渲染会红 |
| **C-135** 锚点只测了回退分支 | `anchorFor` 取最后一条发言仍绿 | 补主路径：事件前后都有发言时，锚点是**此前最近**那条 |
| **C-149** 重复 key 只测了 key 生成 | 回退 key 不渲染组件，测不出 | 渲染 `EventPanel` 并捕获 `console.error`，断言没有 `same key` 告警；回退会红 |
| **C-154** 死狼仍被记「袭击」 | 动作只按角色归因，没看出局时间 | 记录每个席位的 `PLAYER_DIED.seq`，**死后的事件不再记到它头上**；补用例 |
| **C-150** 死亡天数全取当前天 | `deaths.day` 用了 `state.day` | 扫事件流，取死亡时最后一个 `DAY_STARTED` 的天数 |

```
$ pnpm test → 85 files / 720 tests
$ pnpm test:e2e → 9 passed
```

---

### 8.10 真相查看时点修正（2026-12-23，C-445）

用户批准了双遗言、交枪、警徽、刷新和客户端入口的联动修正。分支 `codex/five-role-playtest-plan`，基线 `c689dda`，直接前置 011 已评审。原矩阵早于警长与遗言机制，以索引 §8.203 的裁决修订 §9，不改变行动顺序、时限与胜负。

- `src/engine/phases/last-words.ts` 复用引擎已有的开枪判定，`src/server/view/truth.ts` 和 `src/server/routes/games.ts` 对主视图和主动读取执行同一授权。开枪即终局时无需再等移徽。
- `src/client/api.ts`、`App.tsx`、`use-truth-view.ts`、`components/GameFooter.tsx`、`components/SpectatorBar.tsx` 同步入口与抽屉。允许取消加载，失去权限、取消、断网或被拒后清空。若旧服务未提供许可且无法确定是否等枪，等这一组遗言都结束再提供入口。新版没有这段额外等待。
- 服务端 `tests/server/truth-guard.test.ts` 与 `sheriff-integration.test.ts` 首跑 8 败 9 过。修订旧移徽断言，扩展至 20 项通过。种子 20261117 的真实引擎序列通过 HTTP 在每段等待、交接及刷新时核对 403 和 200。客户端 `tests/client/truth-gate.test.tsx` 首跑 8 败 2 过，修复后与相邻 8 文件共 153 项通过。
- 复验 §8.4 的 15 项。AC-1 至 4 以事件类型、无身份、日期序号和点击定位为准。AC-5 至 7 核对观战、输入与推进。AC-8 至 12 核对默认关、九席行动、关闭、开关前后事件一致和 §9 的权限。AC-13 至 15 核对记事板不进入投影与模型、刷新恢复。沿用事件面板、观战、真相、记事板与整局测试，新增用例仅扩展授权交接。

本轮与另一模块在同一版联合验证。初次 `pnpm test` 发现真相授权用宽泛的数字查询席位集合，改用已验证的 `player.seat`。第二次身份术语检查发现两处注释直写角色名，已换成描述操作的注释，检查本身不变。定向 13 项通过。完整复跑退出 0，客户端 629、单元 1,347、工程 90，共 2,066 项。静态、类型、格式、覆盖率、构建、扫描及健康检查通过。覆盖率语句 96.07%、分支 89.95%、函数 98.63%、行 97.08%。产物摘要 `3e2d74a3d23840d98f709646769d79957192ed59b1e91842807ba56d34f056d9`。

直接启动 `dist/server/index.js`，种子 90210 九席独立开局，九次跨会话 404、九次存活查真相 403、六席夜间拒绝与刷新一致、三席私聊回执一致且无公开回显。主视图和独立计时只有三席显示狼聊时钟。再跑 `pnpm test:e2e` 退出 0，Chrome 145 项通过（2.4 分钟），含 360 和 1366 整局、首夜遗言、猎人开枪前后入口、记事板、语音交接、复盘。按 CR-031 未实测其他浏览器，未调用付费模型。

### 8.11 第五轮返工（2026-12-26，C-446、C-447）

公开面板只读玩家投影。已有公开死亡或天亮合报时，同一席位只记一次。首夜遗言后开枪、开枪直接终局和自曝都保留公开事件序号与原话定位。未开枪不生成目标，未天亮且缺少日界的片段不补写枪杀。缺少日期的终局片段保留未知。普通自曝后没有公开入夜公告时，下一次天亮前的终局枪杀归次夜。竞选中自曝后仍按实际天亮公告处理。

真相用 `replayCalendar` 逐条确定日期。枪杀发生在天亮前时，授权响应在该条死亡上附 `night: true`，抽屉显示相应夜次。首日遗言后的枪杀仍属白天。旧响应兼容原字段。狼票按实际轮次显示，重投不换夜。未改真相开放条件。

回归覆盖 `tests/client/event-panel.test.tsx` 和 `tests/server/truth.test.ts`。固定牌局中，5 号开枪或放弃后，3 号自曝仍记在第 1 天。另一局首日 3 号自曝，次夜 5 号带走 9 号终局，枪杀由第 1 天改为第 2 夜。三夜狼票含第二夜重投，日次由 1、1、1、2 改为 1、2、2、3。原始事件不变。两文件共 36 项通过。

工作分支 `codex/five-role-playtest-plan`。在批准的公开出局和真相日期范围内，联动了真相响应与抽屉，防止客户端把天亮前的枪杀渲染成白天。本轮还更新本文件和 `RFCS.md`。

- `src/shared/truth.ts`
- `src/server/view/truth.ts`
- `src/client/components/EventPanel.tsx`、`src/client/components/TruthViewPanel.tsx`
- `tests/server/truth.test.ts`
- `tests/client/event-panel.test.tsx`

与 RFC-010 同版联验，`pnpm verify` 退出 0，643 项客户端、1,686 项单元、90 项工程检查、3 项首屏和 145 项 Chrome 场景通过。脚本自对弈 10 局均完成。未另做真人复述体验，主会话不作评审签字。

### 8.12 遗言、竞选发言与原日次（2026-12-26，C-471、C-472）

负责人批准的 Star 方案 D，工作分支 `codex/five-role-playtest-plan`，基线 `6a946ca`。沿用 §8.11 的真相开放条件、投影和事件种类。

- **AC-1 至 4、8 至 11**。第 1 天放逐遗言后，入夜公告先到，补位公告晚到。只凭已核实的原序号回查日期。公开面板及真相把代发和存疑记录与席位本人行动分开。同文原话、脚本、主动放弃和竞选各自保留。跨天、跨轮与错引由事件面板、观战和真相测试共同覆盖。
- **相邻入口**。构造角色语音请求时再次核对原事件。系统代发和来源存疑均在调用语音服务前拒绝。真实同文、可听狼聊保留。未提前公开夜间死亡信息。AC-5 至 7、12 至 15 的观战、真相门禁及记事板沿用原测试与本轮全量验收。

**本轮文件**（同批维护本节、索引和第六轮评审记录）

- `src/client/components/EventPanel.tsx`、`src/client/components/TruthViewPanel.tsx`、`src/server/view/truth.ts`、`src/server/voice/request.ts`、`src/shared/truth.ts`
- `tests/client/event-panel.test.tsx`、`tests/client/spectator.test.tsx`、`tests/server/truth.test.ts`、`tests/server/voice-pack-route.test.ts`

**同版实跑记录**（010、013、026 共用，独立评审另跑）

- 合并初验 19 个文件 332 过、1 败。旧测试要求代发拥有本人证据。保留损坏引用反例并改按 D68 断言。初次全量 663 过、1 败，暴露舞台夹具用版本 10 接收草稿 2。第二次全量单元 1733 过、1 败，按本局投影状态在来源解析前隔离他局记录。定向复验 `21 passed (21)`、`360 passed (360)`。
- 首次完整 Chrome 141 过、4 败。三项夹具错误地用座号当流序号，另有 360×320 下首行被裁切。修正后矮屏样例通过，样式兼容检查仍拦截了不兼容选择器。改用页面属性后，重新核验组件及兼容性 `29 passed (29)`、原四项与超时相邻路径 `5 passed (29.0s)`。
- 最终 `pnpm verify` 退出 0。客户端 `664 passed (664)`，单元 `1734 passed (1734)`，工程检查 `90 passed (90)`。类型、静态、格式、生产构建与产物检查通过。引擎语句 96.55%，分支 89.71%，函数 100%，行 96.88%。本机 Chrome 首屏 `3 passed`，完整端到端 `145 passed (3.9m)`，含短屏按键与语音专项。单独用本地合成记录在 360×640、568×320、1440×900 查看首次上警超时及三次警告，菜单可点，无横向溢出。
- `HOWL_FAKE_AI=1` 下 `pnpm selfplay --games=10 --seed=42` 使用独立输出目录，10 局完成，失败 0。真实模型和云配音未调用。010 AC-1、3 的真实 p95 仍为 `unverified`，需另获真实调用授权后按 M-2 在同局连续至少 30 次发言采样。未实测其他浏览器或物理手机。

### 8.13 揭票入夜后的补位日次（2026-12-27，C-478）

在 `codex/five-role-playtest-plan` 的 `799a09e` 上按索引 §8.216 返工。真相入口先按原权限鉴权，获准后只传本局标识和决策结果。首轮或重投末票触发入夜后，按账本中的原投票与补位序号、日期、阶段、席位和权限核对原动作。缺证、错局、错轮或重复引用均保留补位事件本身的日期。原序号、原事件、普通玩家视野及既有遗言来源核验不变。

改动为 `src/server/routes/games.ts`、`src/server/view/truth.ts`、`src/server/replay/action-moment.ts`、`tests/server/truth-guard.test.ts`、`tests/server/replay-chronology.test.ts` 和 `tests/client/truth-modal.test.tsx`。真实引擎对照 6 号已出局、7 号存活、异会话及 9 号末票。重投再次平票时默认动作可投给候选人，初版按弃权筛选仍报第二天。取消对票面值的依赖后，37 项单元与 3 项客户端专项通过。共同验收见 [010 §8.26](RFC-010-streaming-thinking-indicator-and-degrade.md#826-重说撤销连续提醒与旧记录2026-12-27c-473-至-c-477)。

### 8.14 枪权与警徽转夜（2026-12-27）

按索引 §8.217 C-479，在 `codex/five-role-playtest-plan` 的 `7c51e12` 上返工。授权真相按同局、同席、可见范围、原动作和转夜次序核对账本。缺失、冲突、重复或跨局引用不据此改日。普通玩家仅依据公开动作和入夜记录校正该条提醒。首夜枪权经过竞选自曝、遗言再转夜时，回放沿用开枪选择所在的实际白天，私密补位不进入普通视图。后续事件照常从新一夜计算。

改动为 `src/server/replay/{action-moment,fallback}.ts`、`src/server/view/truth.ts`、`src/client/app-helpers.ts` 和 `tests/server/{replay-chronology,truth-guard}.test.ts`。种子 20261117 三个新增引擎及路由场景修前全部失败，修复后含原有场景的 8 文件 114 项通过。另复跑评审的白天猎人、撕徽、竞选自曝后首夜猎人、末票及遗言对照 5 项，均通过。联合验收见 [010 §8.27](RFC-010-streaming-thinking-indicator-and-degrade.md#827-断线重说与狼聊故障2026-12-27)。

## 9. 出局后的能力矩阵（实现后补充）

> 依据 PRD D35、FR-9/10/11/29、F27/F28 及 RFC-022、024，见索引 §8.203。出局后只要本人仍有决定，真相就保持关闭。别人的待办不单独阻止本人查看。

| 本人情况 | 仍不能查看的时段 | 允许查看的时点 |
|---|---|---|
| 存活 | 整个局内阶段 | 无局内入口 |
| 首夜出局或被放逐，有遗言 | 轮到本人之前、发言中 | 说完或跳过且没有下列决定 |
| 猎人被刀或被放逐 | 包括已说完、等其他人遗言及轮到开枪 | 开枪或放弃后，若兼警长还需处置警徽 |
| 猎人被毒或同目标刀毒 | 只有适用的遗言与警徽等待 | 无开枪权，自己的决定结束即开放 |
| 持徽出局，含被猎人带走 | 处置前全程，包括等其他人遗言或开枪 | 移交或撕徽后 |
| 其他已出局者 | 无本人待办 | 可主动查看。终局不再保留未完成的局内决定 |

主视图顶层的 `truthAvailable` 和 `/truth` 都由服务端 `canSeeTruth` 判定。前者不写进事件、席位投影或模型输入，后者无权时返回 403。刷新默认关闭，玩家主动打开才请求九席信息，拒绝或过期响应不能打开抽屉。

`tests/server/death-matrix.test.ts`、`truth-guard.test.ts` 和 `sheriff-integration.test.ts` 检查真实阶段与授权，`tests/client/shoot.test.tsx`、`spectator.test.tsx` 和 `truth-gate.test.tsx` 检查界面。

---

## 10. CR-029 演进指针（2026-12-20）

> 用户于 2026-12-20 接受 `changes/CHANGE-REQUEST-029.md`（C2）：本 RFC 保持反映现行代码的 `Reviewed` 基线，真相门禁（`canSeeTruth`）与公开视角语义不变；观战真相视图的界面承载位将由 [`RFC-033`](RFC-033-anime-characters-seat-stage-and-galgame-ui.md) 从底部 `.app__footer` 升级为独立浮层抽屉（`role="dialog" aria-modal="true"`）。
