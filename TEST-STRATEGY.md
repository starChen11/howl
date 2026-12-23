# Howl · 测试计划（TEST-STRATEGY）

> 版本 v1.119 · 来源 `PRD.md` v0.21 / `FEATURES.md` v1.15 / `RULES.md` v1.23 / `RFCS.md` v2.405 · 最后更新 2026-12-23
> **按 RFC 分节**，标题格式 `## RFC-NNN: 标题` —— `/implement-rfc` 与 `/review-rfc` 靠它找到对应计划。不按测试类型分节。

---

> [CR-031](changes/CHANGE-REQUEST-031.md) 生效后，端到端和首屏性能只在本机 Google Chrome 实跑。历史基线和旧版实测保留当时的运行环境。

## 0. STEP 0 · 基线

### 0.1 制定计划时（2026-11-17，阶段 6）

当时仓库里没有任何代码，实测：

```
$ ls package.json src tests
  ✗ 无 package.json
  ✗ 无 src/
  ✗ 无 tests/

$ pnpm test
ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND
```

所以本文件初稿里 `Exists?` 列全部是 `proposed`。

### 0.2 RFC-001/002 落地后（v1.2 / v1.7 回填）

RFC-001 / RFC-002 已实现并通过评审修复，`Exists?` 按实际落地情况回填（`existing: <文件>`）。当前实测：

```
$ pnpm test
 Test Files  89 passed (89)     # unit 72 + client 9 + meta 7
      Tests  794 passed (794)

$ pnpm typecheck   ⇒ 0    $ pnpm lint ⇒ 0    $ pnpm format:check ⇒ 0    $ pnpm build ⇒ 0
```

覆盖统计（初版）：16 个 RFC、222 条验收标准，RFC-001 ~ 016 的用例已落地；后续 RFC / CR 的验证见各小节。

### 0.3 RFC-024 实施后的基线（2026-12-04）

```
$ pnpm test
 Test Files  102 passed (102)   # unit 86 + client 16
      Tests  1002 passed (1002)
 Test Files  7 passed (7)      # meta
      Tests  35 passed (35)

$ pnpm typecheck   ⇒ 0
$ pnpm lint        ⇒ 0
$ pnpm format:check ⇒ 0
$ pnpm build       ⇒ 0
$ pnpm test:e2e    ⇒ 16 passed
```

RFC-024 的 14 条引擎用例、7 条服务端用例、7 条客户端用例与 e2e 猎人遗言路径已落地；
其 `## RFC-024` 小节中的 `Exists?` 已从 `proposed` 回填为 `existing`。

---

### 0.4 观星室改版前（2026-12-21，CR-030）

在提交 `96977c1` 的独立工作树用锁文件安装依赖。已有 Vitest 单元及集成文件 113 个，分布在 `tests/` 的引擎、共享、服务端、安全等目录。另有 `tests/client/` 36 个、`tests/meta/` 9 个，Playwright 在 `tests/e2e/` 7 个、`tests/perf/` 1 个。以下为完整复跑的输出节选，覆盖已有测试。下文 `proposed` 表示尚待实现的断言，即使同名文件已存在也不能按新标准判通过。

```text
pnpm test
 Test Files  149 passed (149)
      Tests  1436 passed (1436)
   Duration  54.31s (tests 57%, environment 23%, import 17%, setup 1%, transform 1%, worker 1%)
 Test Files  9 passed (9)
      Tests  70 passed (70)
   Duration  70.80s (tests 100%)

pnpm test:e2e
  31 passed (7.5m)
```

首跑 `tests/server/turn-gate.test.ts:90` 在预期最多 0 毫秒时测到 1 毫秒，覆盖率子进程也曾复现。单文件重跑 10 条均通过，保留计时波动记录。环境缺少默认 Python 启动器和音视频工具时有 7 项声线检查失败。在测试进程指定本机 Python 与临时 FFmpeg / ffprobe 后，声线检查、覆盖率检查及上述完整命令通过。新计时断言优先用可控时钟。三引擎结果包含主路径及各项目已配置的专用用例，不等于每例在三引擎都执行过。

本次只扩展浏览器游戏的界面、交互及终局数据检查。按 §1 略过原生客户端、数据库迁移与命令行产品测试。无真实模型、付费配音、真机或真人体验结论。下列验证应先补失败用例，记录修正前后的同一动作与证据，再按规则回归。

---

## 1. Product Type 与测试范围

依据 `PRD.md` 的 **Product Type**（game + web app），只规划适用的检查：

| 适用 | 对应层级 |
|---|---|
| 核心循环 / 状态机 | unit（引擎）+ integration（编排） |
| 响应式布局 | e2e（视口断言） |
| 无障碍 | e2e（键盘路径、语义、对比度） |
| 浏览器支持 | e2e（Playwright projects） |
| 页面加载预算 | performance（首屏预算） |
| 数据模型 / 事件流 | unit（重放、序列化） |
| 安全（密钥、注入、视野） | security（静态扫描 + 红队） |

**显式跳过**（理由同 PRD）：

| 跳过 | 理由 |
|---|---|
| 平台认证测试 | 纯浏览器交付，不上架商店 |
| 帧率 / 渲染性能 | 无实时渲染循环，性能只有首屏与 LLM 延迟 |
| 手柄 / 专用输入设备 | 只有键盘、鼠标、触屏 |
| 存档格式兼容性 | 无中途存档 |
| 账号 / 权限矩阵 | 无账号 |
| 多端同步 | 离线不可用，无同步 |
| SEO / 可抓取性 | 无公开内容页 |

---

## 2. 测试层级与工具

| 层级 | 工具 | 位置 | 跑在哪条命令 |
|---|---|---|---|
| unit | Vitest（node 环境） | `tests/engine/`、`tests/shared/` | `pnpm test` |
| integration | Vitest + `fastify.inject()` | `tests/server/` | `pnpm test` |
| component | Vitest + jsdom + Testing Library | `tests/client/` | `pnpm test` |
| security | Vitest（静态扫描 + 红队样本） | `tests/security/` | `pnpm test` |
| end-to-end | Playwright | `tests/e2e/` | `pnpm test:e2e` |
| performance | Playwright + `performance.now()` | `tests/perf/` | `pnpm test:e2e`（单独 project） |

**门禁（来自 RULES，不在此另立百分比）**：
- `TEST-2`：`src/engine/` 行覆盖率 ≥ 90%、分支 ≥ 85%，不得用忽略注释排除未测分支。
- `TEST-5`：提交前 `pnpm typecheck && pnpm lint && pnpm test`；涉及 UI 再加 `pnpm test:e2e`。
- `TEST-6`：每条 Must 级用户可见功能至少一条 Playwright 冒烟。

**通用替身**：LLM 一律用注入的假客户端（RFC-006 §4），测试不联网（`TEST-4`）；时间用显式 `ts` 注入，不读真实时钟；随机用显式 `seed`。

---

## 3. 总览

> 数字由逐节表格统计得出（测试行数），不是估算。

| RFC | 验收标准 | 计划测试行 | 需人工检查 |
|---|---|---|---|
| RFC-001 工程骨架与共享契约 | 16 | 16 | 0 |
| RFC-002 引擎内核 | 16 | 12 | 0 |
| RFC-003 板子与夜晚 | 16 | 21 | 0 |
| RFC-004 白天与胜负 | 16 | 14 | 0 |
| RFC-005 自曝与夜聊 | 16 | 11 | 0 |
| RFC-006 LLM 客户端 | 23 | 17 | 0 |
| RFC-007 投影与注入 | 26 | 21 | 0 |
| RFC-008 会话与存储 | 16 | 9 | 0 |
| RFC-009 人格与打法 | 11 | 7 | 1 |
| RFC-010 流式与降级 | 15 | 12 | 1 |
| RFC-011 玩家视角与通道 | 17 | 13 | 0 |
| RFC-012 界面与引导 | 29 | 23 | 2 |
| RFC-013 面板与观战 | 15 | 6 | 0 |
| RFC-014 复盘 | 21 | 21 | 1 |
| RFC-015 headless | 9 | 5 | 1 |
| RFC-016 浏览器与首屏 | 8 | 6 | 0 |
| RFC-017 狼队投票决定刀谁 | 9 | 15 | 0 |
| RFC-018 狼队夜间讨论改为限时聊天室 | 8 | 8 | 0 |
| RFC-019 狼队自由投票与确认 | 8 | 8 | 0 |
| RFC-020 放逐平票的 PK 发言 | 5 | 5 | 0 |
| RFC-021 可配置的阶段倒计时 | 10 | 10 | 0 |
| RFC-022 完整警长竞选与警徽 | 16 | 16 | 0 |
| RFC-023 赛后拷问与最大责任投票 | 10 | 10 | 0 |
| RFC-024 首夜与放逐遗言 | 12 | 12 | 0 |
| RFC-025 语音播报同步与 Galgame 界面 | 9 | 10 | 0 |
| RFC-026 第二轮体验报告后的修复 | 11 | 11 | 0 |
| RFC-027 AI 发言真人声线与人格语境演绎 | 8 | 8 | 0 |
| RFC-028 玩家语音输入 | 10 | 10 | 0 |
| RFC-029 内置真人参考音频声线包（RFC-027 里程碑 B） | 14 | 14 | 0 |
| RFC-030 火山引擎 Seed TTS 3.0 云端语音 provider | 9 | 9 | 0 |
| RFC-031 赛后拷问沿用云端克隆声线 | 14 | 14 | 0 |
| RFC-032 二次元萌系双态视觉体系与核心交互体验修复 | 14 | 14 | 0 |
| RFC-033 原创萌系角色形象、主屏常驻席位阵与 Galgame 立绘舞台 | 14 | 14 | 0 |
| RFC-034 终局翻牌谢幕、对话/内心 OS 复盘、表情差分与轻音效 | 12 | 12 | 0 |
| RFC-035 播报交接、锁票回执与记录找回 | 9 | 9 | 0 |
| RFC-036 樱花观星室、角色舞台与手账 | 10 | 10 | 1 |
| RFC-037 复盘关键时刻、事件归属与原话回查 | 9 | 9 | 0 |
| **合计** | **491** | **442** | **7** |

**统计口径**　按 37 份 RFC 的验收主编号计数，4b、13a 等附号归入对应主项。计划行按各节测试表的实际数据行计数，一行可覆盖多项，同一项也可有多条回归。RFC-017 的第 10 至 15 行编号和 RFC-025 的第 10 行编号保留为补充回归，不增加产品验收项。人工项按 §4 去重，复用 M-3 与 M-6 不重计。这里不推断通过率。CR-032 增加 11 条验收及对应计划行，其他变动合入已有行。`proposed` 为待补的增量，沿用的旧用例只证明原覆盖。详见 [CR-032](changes/CHANGE-REQUEST-032.md) 和 RFCS §8.201。

2026-12-18 起 10 条 Seed TTS 3.0 复刻声线已全部成功并映射至 `vpack-01`…`vpack-10`，云端每局从 10 条中抽 8 条互异（同局稳定、无重复），F65 AC2 的原「20 条映射未完成 / 单声线兜底」缺口已关闭；`vpack-11`…`vpack-20` 只保留为声线包数据、不参与运行时抽样。**2026-12-18 CR-028：本地 TTS 与 20 抽 8 fallback 已删除，云端是唯一 TTS 引擎。**

## RFC-001: 工程骨架与共享契约

> v1.2 回填：本 RFC 已实现，`Exists?` 一律为 `existing`。测试分成两个 Vitest project：
> `unit`（纯函数与静态扫描，毫秒级）与 `meta`（起子进程跑 `pnpm` 命令，串行）。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/meta/commands.test.ts`（5 例）：跑 `typecheck` / `lint` / `vitest --project unit` / `build`，再用 3999 端口起 `pnpm start` 探活并关掉。内层用 `--project unit` 避免递归（T-4） | integration | existing: tests/meta/commands.test.ts | Must |
| 2、3、4 | `tests/meta/tsconfig.test.ts`：`package.json` 三个字段、三份配置存在与 `moduleResolution`/`target`、`include` 边界、别名与 `configs/alias.ts` 一致；五个严格开关用**两向夹具**证明（开启必失败、关闭必通过，C-11 已推翻原文方向） | unit | existing: tests/meta/tsconfig.test.ts + tests/meta/fixtures/ | Must |
| 5、7 | `tests/shared/domain.test.ts`（`PHASES` 恰 27 且逐项相等、`expectTypeOf<Phase>()` 等值）+ `tests/shared/events.test.ts`（`EventEnvelope` 三字段缺失夹具） | unit | existing: domain.test.ts, events.test.ts | Must |
| 6 | `tests/shared/effects.test.ts`：省略 `target` 编译失败、`target: null` 合法、四个分区边界（C-12 由三改四）+ `expectTypeOf<typeof EFFECT_ORDER>()` 字面量断言 | unit | existing: tests/shared/effects.test.ts | Must |
| 8 | `tests/shared/terms.test.ts`：13 条键与标签逐项等于 PRD 术语表、`ROLE_LABELS` 5 项顺序等于 `ROLES` | unit | existing: tests/shared/terms.test.ts | Must |
| 9 | `tests/security/no-hardcoded-terms.test.ts`：扫 `src/**/*.{ts,tsx}`（排除 `terms.ts`），身份名集合从 `ROLE_LABELS` 反查 | security | existing: tests/security/no-hardcoded-terms.test.ts | Must |
| 10、11 | `tests/dependency-direction.test.ts`（路径按 RFC §3，T-6）+ `tests/helpers/import-scan.ts` 及其回归测试：静态 / 仅副作用 / 动态 `import()` / `require()` 四种写法都扫，防的是「动态导入绕过 `shared → server`」（评审 F5） | unit | existing: tests/dependency-direction.test.ts, tests/helpers/import-scan.test.ts | Must |
| 12 | `tests/server/health.test.ts`（`inject`）+ `tests/meta/dev-proxy.test.ts`：起真实 `pnpm dev`，`localhost:3000` 直连与 `localhost:5173` 代理都要 200 且 `{"ok":true}`。**不用 Playwright**（T-5：代理规则不需要浏览器内核） | integration | existing: 两文件 | Must |
| 13 | `tests/meta/build.test.ts`：跑 `pnpm build` 后断言 `dist/client/index.html` 与 `dist/server/index.js` 存在；递归扫 `dist/client` 无 `DEEPSEEK_API_KEY`、无 `@fastify/static` | integration | existing: tests/meta/build.test.ts | Must |
| 14、15 | `tests/meta/lint.test.ts`：用 ESLint API 问 `.ts` 与 `.tsx` 的**生效**等级（M8 的缺口）、`pnpm lint` / `format:check` / `test:e2e` 退出 0，且 `test:e2e` 的 stdout 含 `skipped`（M9） | integration | existing: tests/meta/lint.test.ts | Must |
| 16 | `tests/meta/selfplay-entry.test.ts`：退出码 1，stderr 同时含「未实现」与 `RFC-015`（M10） | integration | existing: tests/meta/selfplay-entry.test.ts | Must |
| F1（评审新增） | `tests/shared/events.test.ts`：`GameEvent` 的未知 type / 错误 payload 负向夹具、`GameEvent` 与 `EventEnvelope` 各一份（B3）、`GAME_EVENT_TYPES` 与 `keyof GameEventMap` 双向等值、`EventSchema` 拒绝假 type | unit | existing: tests/shared/events.test.ts | Must |
| F2（评审新增） | `tests/shared/actions.test.ts`：`WITCH_ACT` 三种非法组合在类型与 Zod 两侧都被拒、三种合法组合通过 | unit | existing: tests/shared/actions.test.ts | Must |
| F7（评审新增） | `domain.test.ts`（`SEAT_IDS` / `ROLES` / `FACTION_OF` / `FACTIONS` / `WIN_MODES`）、`effects.test.ts`（`EFFECT_SOURCES`）、`events.test.ts`（`SELF_VISIBILITY_PREFIX`） | unit | existing: 三个文件 | Should |
| CR-003（变更） | `tests/shared/events.test.ts`：三个 payload 形状——`REJECTED.actionType` 非法值编译失败、`VOTE_CAST` 缺 `seat` 编译失败、`AI_THOUGHT` 顶层 `claimedRole` 编译失败、嵌套 `claim` 通过 | unit | existing: tests/shared/events.test.ts | Must |
| C-254 / C-255（Round 5） | 现行共享契约 27 `Phase` / 18 `Action['type']` / 39 `GameEventMap` 的集合断言（`domain.test.ts`、`actions.test.ts`、`events.test.ts`）；`tests/shared/events.test.ts` 用 `expectTypeOf` 锁 `WOLF_VOTE_REVEALED.votes[].confirmed?: boolean`，并构造带 / 不带 `confirmed` 的两个 `GameEvent` | unit | existing: 三个 shared 测试文件 | Must |

**依赖与夹具**：无前置。`tests/meta/` 会起子进程，两个 wait 超时分别是 30s（`start`）与 60s（`dev`），单例上限 180s。

---

## RFC-002: 引擎内核：状态机、事件流、种子与效果管道

> v1.5 回填：RFC-002 已实现，`Exists?` 全部 `existing`。计划 10 个文件，实际 12 个（多了
> `replay-parity.test.ts` 与 `no-network.test.ts`，少了独立的 `coverage.test.ts`——覆盖率
> 门禁挪进了 `tests/meta/`，因为它是会起子进程的门禁而不是引擎单测）。
> v1.32（2026-12-17）：Round 5 阻塞修复后同步 AC-1 的 18 种 action 样本与 AC-9 的 27 phase。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2 | `tests/engine/step.test.ts`：`SAMPLE_ACTIONS_BY_TYPE` 以 `satisfies Record<Action['type'], Action>` 编译期穷举 18 个 `ACTION_TYPES`（键集合与 `ACTION_TYPES` 双向等值），18 种 action 样本逐一断言 `reduce === step().state`；`Object.freeze` 后调用不抛；不修改 action | unit | existing: tests/engine/step.test.ts | Must |
| 3 | `tests/engine/serialization.test.ts`：JSON 往返 + 递归原型断言（含 `Date`/`Map`/`Set` 反例） | unit | existing: tests/engine/serialization.test.ts | Must |
| 4 | `tests/engine/replay.test.ts`：只传事件流重建；seq 跳号 / 首事件不对 / 缺 `rngAfter` / 未知类型 / gameId 混流各有否定用例 | unit | existing: tests/engine/replay.test.ts | Must |
| 5 | `tests/engine/determinism.test.ts`：同 seed + 同序列两次事件流逐条相等；不同 seed 发牌不同 | unit | existing: tests/engine/determinism.test.ts | Must |
| 6、7 | `tests/engine/events.test.ts`：seq 严格递增无跳号；首事件 `GAME_STARTED` 且 payload 四个字段齐全、可见性 `server`、带 `rngAfter` | unit | existing: tests/engine/events.test.ts | Must |
| 8 | `tests/engine/reject.test.ts`：phase 不匹配 → `Rejected`（`PHASE_MISMATCH`）且除 seq 外状态不变；另覆盖 `START_STATE_MISMATCH` | unit | existing: tests/engine/reject.test.ts | Must |
| 9 | `tests/engine/transitions.test.ts`：表覆盖全部 27 个 phase（22 个有允许对）、每个允许对都有 handler、假表缺 handler 抛 `UnhandledTransitionError` | unit | existing: tests/engine/transitions.test.ts | Must |
| 10、11、12 | `tests/engine/effects.test.ts`：顺序（order + id）、两次应用相等、假 modifier 注入改变终态、无 modifier 时仅规范化 | unit | existing: tests/engine/effects.test.ts | Must |
| 13 | `tests/engine/rng.test.ts`（递归扫描 + 接线可注入，含临时目录嵌套用例）+ `tests/helpers/source-scan.ts` / `source-scan.test.ts`（helper 的递归能力与 POSIX 归一化）：扫描 `src/engine` 无 `Math.random(`（含反空转断言）+ PRNG 确定性 | unit | existing: 三个文件 | Must |
| 14、16 | `tests/meta/coverage.test.ts`（阈值 + 无忽略注释）+ `tests/setup/no-network.ts` 与 `tests/engine/no-network.test.ts`（`fetch` 抛错桩） | integration / unit | existing: 三个文件 | Must |
| 15 | `tests/engine/win.test.ts`：屠边/屠城各断言、RUL-5 只数存活、纯谓词（调用前后状态相等） | unit | existing: tests/engine/win.test.ts | Must |
| C-18（变更） | `tests/engine/replay-parity.test.ts`：`replay` 后用重建状态继续 `step`，事件/终态/胜负判定都与实时一致。比较的是整个 state，RFC-003 起加派生字段会自动覆盖 | unit | existing: tests/engine/replay-parity.test.ts | Must |

**夹具**：`tests/fixtures/states.ts`（`lobbyState` / `startedState` / `stateWithRoles`）。

---

## RFC-003: 板子分配、夜晚阶段与严格规则

> v1.7 回填：已实现，`Exists?` 全部 `existing`。计划 5 个文件，实际 6 个（多 `queries.test.ts`）。
> AC-8 / AC-16 的措辞已按 RFC-002 §2.3 的机械判据修正，见 RFC-003 §8.3。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/engine/deal.test.ts`：50 个固定种子，角色计数恒为 3/1/1/1/3 | unit | existing: tests/engine/deal.test.ts | Must |
| 2 | `deal.test.ts`：同 seed 两次发牌一致、座位角色由发牌决定；`events.test.ts`：`GAME_STARTED.payload.roles` 与发牌结果及 `state` 一致 | unit | existing: tests/engine/deal.test.ts + tests/engine/events.test.ts | Must |
| 3 | 同上：玩家席位三类身份各出现 ≥1 次 | unit | existing: tests/engine/deal.test.ts | Must |
| 4 | `tests/engine/night.test.ts`：`WOLF_KILL_CHOSEN` 的 `visibleTo === 'wolves'` | unit | existing: tests/engine/night.test.ts | Must |
| 5 | 同上：`TARGET_NOT_ALIVE` / `WOLF_KILL_WOLF`，状态除 `seq` 外不变；非狼提交 → `NOT_YOUR_TURN` | unit | existing: tests/engine/night.test.ts | Must |
| 6 | `tests/engine/seer.test.ts`：三种目标、`visibleTo === 'seer'`、`result` 与阵营一致 | unit | existing: tests/engine/seer.test.ts | Must |
| 7 | `tests/engine/witch.test.ts`：自救 → `WITCH_SELF_SAVE`；毒自己合法 | unit | existing: tests/engine/witch.test.ts | Must |
| 8 | 同上：第二次用药 → `PHASE_MISMATCH`（**AC 已修正**）；非女巫 → `NOT_YOUR_TURN` | unit | existing: tests/engine/witch.test.ts | Must |
| 9 | 同上：次夜复用已用药 → `POTION_ALREADY_USED`（构造的第二夜状态） | unit | existing: tests/engine/witch.test.ts | Must |
| 10 | 同上：解药命中刀口 → 无 `PLAYER_DIED` | unit | existing: tests/engine/witch.test.ts | Must |
| 11 | 同上：解药未命中 → 只有刀口出局；毒药另加一条 | unit | existing: tests/engine/witch.test.ts | Must |
| 12 | `tests/engine/death-resolve.test.ts`：被刀出局的 hunter 进 `NIGHT_HUNTER_SHOOT`；开枪效果 `source: 'role'`、order 在 200 区；带走最后一狼 → 好人胜 | unit | existing: tests/engine/death-resolve.test.ts | Must |
| 13 | 同上：被毒杀的 hunter 不进开枪阶段、无 `HUNTER_SHOOT` 事件 | unit | existing: tests/engine/death-resolve.test.ts | Must |
| 14 | 同上：hunter 是最后一个神 → 同一步内 `GAME_ENDED`、相位 `FINISHED`、无开枪（RUL-1） | unit | existing: tests/engine/death-resolve.test.ts | Must |
| 15 | 同上：解药 < 击杀 < 开枪的 order；夜晚效果 `source` 全为 `role`；效果存活集与事件集一致 | unit | existing: tests/engine/death-resolve.test.ts | Must |
| 16 | `tests/engine/night.test.ts`：夜晚结束停在 `DAY_SPEECH`（`DAY_ANNOUNCE` 是自动阶段，不停留）；对 `DAY_SPEECH` 提交 `VOTE` → `Rejected`（`PHASE_MISMATCH`）且除 `seq` 外状态不变（**AC 经两次修正，见 RFC-003 §5**） | unit | existing: tests/engine/night.test.ts | Must |
| 查询（§3 交付物） | `tests/engine/queries.test.ts`：`aliveSeats` / `countAliveByFaction` / `findAliveByRole` / `seatAt` 的语义 | unit | existing: tests/engine/queries.test.ts | Should |
| C-23（评审 B2） | `tests/engine/night-visibility.test.ts`：夜间相位一律 `server`；一整夜的公开事件只允许「天亮推进」、`GAME_ENDED` 与合法的 `HUNTER_SHOOT` | unit | existing: tests/engine/night-visibility.test.ts | Must |
| C-24（评审 B1） | `tests/engine/death-resolve.test.ts`：毒药指向狼刀目标时只出局一次、死因 `poison`；目标是 hunter 时不进开枪阶段 | unit | existing: tests/engine/death-resolve.test.ts | Must |
| B3（评审） | `tests/shared/schemas.test.ts`：6 个事件 payload + `GAME_ENDED` 的正反例 | unit | existing: tests/shared/schemas.test.ts | Must |
| C-27（评审 → RUL-12） | `tests/engine/win.test.ts`：直接构造「两阵营同时达成」（屠边的神/民、屠城）断言 **wolf 胜**；`tests/engine/death-resolve.test.ts`：走真实夜间路径（最后一名神被刀 + 最后一只狼被毒）断言 `GAME_ENDED { result: 'wolf' }` | unit | existing: 两个文件 | Must |

**依赖与夹具**：`tests/fixtures/night.ts`（沿真实路径推进到女巫阶段 + `makeNightState` 构造残局）。

---

## RFC-004: 白天发言、投票与胜负判定（16 条 AC + AC-4b；现行 27 phase / 18 action / 39 event）

> 2026-12-17 Round 5 阻塞修复回填：RFC-004 正文已按 CR-014 / 016 / 018 与现行共享契约同步。下表 **1–4 是无警长回退口径**；PK、1.5 票 / 警长定序归票 / 移交、遗言是 RFC-020 / 022 / 024 的 delta（完整验收见 `## RFC-020` / `## RFC-022` / `## RFC-024` 小节），不重开它们的评审结论。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2、3、4 | `tests/engine/day.test.ts`：**无警长回退**时发言序列从 `DAY_STARTED.speechStartSeat` 起顺时针单循环不重不漏；有死者时起点为「座位最小的死者」的下一位存活者；无死者时同 seed 起点相同且写在 `DAY_STARTED.payload`；起点不是死者 | unit | existing: tests/engine/day.test.ts | Must |
| 1、7（警长定序 / 归票） | `tests/engine/sheriff.test.ts`：`DAY_SHERIFF_ORDER` 写入起点与方向（`SHERIFF_ORDER_CHOSEN`）；正常轮转后 `DAY_SHERIFF_FINAL_SPEECH` 额外归票一次再进 `DAY_VOTE`；无警长回退 `DAY_STARTED.speechStartSeat` 顺时针、无归票（AC-7 用例） | unit | existing: tests/engine/sheriff.test.ts | Must |
| 4b（C-31） | `tests/engine/day.test.ts`：真实夜间路径下 `diedLastNight` 按座位升序；`pendingDeaths` 两种顺序得到同一 `speechStartSeat`（按结算顺序会是另一个值） | unit | existing: tests/engine/day.test.ts | Must |
| 5、6 | `tests/engine/vote.test.ts`：`VOTE_CAST.visibleTo === 'self:<seat>'`；最后一张票之前没有任何公开事件；`VOTE_REVEALED` 覆盖全部存活席位与 `abstain`（「投影」用 `isVisibleTo` 表达，见 RFC-004 §8.1） | unit | existing: tests/engine/vote.test.ts | Must |
| 6（1.5 票 / 折算票型） | `tests/shared/votes.test.ts` + `tests/engine/sheriff.test.ts` AC-6：普通票 2 / 警长 3 个半票单位；`VOTE_REVEALED.countedVotes` 与 `sheriffSeat` 快照；原始票数打平时由 1.5 票决定唯一最高，平票按 `halfVotes` 判定；旧事件流缺字段时按原始票等权回退 | unit | existing: 两个文件 | Must |
| 7 | 同上：唯一最高票出局，`PLAYER_DIED.cause === 'lynch'` | unit | existing: tests/engine/vote.test.ts | Must |
| 8（PK，RUL-16） | `tests/engine/vote.test.ts`「RUL-16 · 平票后的 PK 发言」与 AC-8：首轮平票 → `DAY_PK_SPEECH`（只有并列者能发言、非并列者被拒、各一次）→ `DAY_VOTE_RUNOFF` | unit | existing: tests/engine/vote.test.ts | Must |
| 8、9 | 同上：`runoff` 仅并列者；弃权或投非并列者 → `INVALID_RUNOFF_TARGET`；重投仍并列 / 全员弃权 → 当日无人出局入夜（按 `halfVotes` 判） | unit | existing: tests/engine/vote.test.ts | Must |
| 10、11 | `tests/engine/win.test.ts` + `tests/engine/lynch.test.ts`：屠边三种（狼死于刀 / 毒 / 放逐）与屠城两种 | unit | existing: 两个文件 | Must |
| 12、13 | `tests/engine/lynch.test.ts`：放逐最后一名神（hunter）→ 第一次判定狼胜、无 `HUNTER_SHOOT` 且无 `DAY_LAST_WORDS`；放逐 hunter 先遗言、再开枪带走最后一狼 → 第二次判定好人胜 | unit | existing: tests/engine/lynch.test.ts | Must |
| 14 | `tests/engine/lynch.test.ts`：无 `draw`；`GameState` 无 `stalemateDays` | unit | existing: tests/engine/lynch.test.ts | Must |
| 15、16 | `tests/engine/full-game.test.ts`：固定 seed 脚本从 `LOBBY` 跑到 `FINISHED`；终局后提交 → `PHASE_MISMATCH` 且除 `seq` 外不变；`replay` 得同一终局 | integration | existing: tests/engine/full-game.test.ts | Must |
| 遗言（RUL-19，CR-018） | `tests/engine/last-words.test.ts`：首夜 / 放逐先死亡、判胜负再进 `DAY_LAST_WORDS`（`mode` / `seats` 按座位升序）；首夜 hunter 先遗言再 `NIGHT_HUNTER_SHOOT`、被毒不开枪；放逐 hunter / 警长在遗言后才 `DAY_HUNTER_SHOOT` / `DAY_BADGE_TRANSFER`；终局跳过；`tests/server/last-words.test.ts`、`tests/client/last-words.test.tsx`、`tests/server/phase-timer.test.ts`（`HOWL_LAST_WORDS_MS`） | unit / integration / client | existing | Must |
| 警长死亡 / 警徽移交（RUL-18，CR-016） | `tests/engine/sheriff.test.ts`：首夜警长死亡 → 死讯后 `DAY_BADGE_TRANSFER`；放逐 / 开枪致警长死亡 → 先结算再移交或撕徽；只能移交存活他人；`BADGE_TRANSFERRED` / `BADGE_DESTROYED` | unit | existing: tests/engine/sheriff.test.ts | Must |

> CR-014 / 016 / 018 的完整 delta 验收见 `## RFC-020`（PK 发言 5 条 AC）、`## RFC-022`（警长竞选 / 1.5 票 / 定序归票 / 移交 16 条 AC）与 `## RFC-024`（首夜与放逐遗言 12 条 AC）。本表只回填 RFC-004 已失效的旧口径，不重开三份 RFC 的评审结论。

**依赖与夹具**：RFC-003 的夜晚。实际用 `tests/fixtures/day.ts`（沿真实路径走到 `DAY_SPEECH` / 投票）与 `tests/fixtures/sheriff.ts`（警长竞选 / 移交），没有 `scripted-game.ts`——脚本内联在 `full-game.test.ts` 里，因为它只服务那一条用例。

---

## RFC-005: 狼人自曝与夜间私聊

> 2026-12-17（C-261）按现行 RUL-14 / RUL-4 / RFC-018 / RFC-020 / RFC-022 重写为 16 条 AC 的计划；旧口径（每狼一句、空串推进、自曝不改变存活计数）已删除。夜聊 / PK / 竞选的完整 delta 另见 `RFC-018` / `RFC-020` / `RFC-022` 小节。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2、3、4、14 | `tests/engine/visibility.test.ts`：`public` / `server` / `wolves` / `self:<n>` × 9 观察者 × 死亡时序；`wolves` 不因出局中断，`seer` / `witch` / `hunter` / `self` 按死亡收窄；夜聊过滤后只有狼可见 | unit | existing: tests/engine/visibility.test.ts | Must |
| 5、11 | `tests/engine/wolf-chat.test.ts`：发牌后停在 `NIGHT_WOLF_CHAT`（排在 `NIGHT_WOLVES` 前）；`tests/engine/self-expose.test.ts`：普通白天自曝 → `NIGHT_WOLF_CHAT`、当日无 `VOTE_CAST` / `VOTE_REVEALED`、旧票清空、此前发言保留 | unit | existing | Must |
| 6 | `tests/engine/wolf-chat.test.ts`：同一狼可连发两条（相位不动）；`WOLF_CHAT_POSTED` 的 `visibleTo === 'wolves'` / `round: 'night-chat'`；600 字输入截断为 500 字 | unit | existing | Must |
| 7 | 同上：只有部分狼 `WOLF_READY` 时留在讨论，全员准备才 `NIGHT_WOLVES`；`WOLF_READY_MARKED` / `wolfReady`；重复准备 → `ALREADY_READY`；夜聊阶段 `WOLF_KILL` → `PHASE_MISMATCH` | unit | existing | Must |
| 8 | `tests/server/strengthen.test.ts`：空白 `WOLF_CHAT` → 400 `EMPTY_WOLF_CHAT`，不写事件；`tests/engine/wolf-chat.test.ts`：引擎 `text:''` 只写 `WOLF_CHAT_POSTED`、不算准备也不推进；时限到由服务端代未准备者准备（见 RFC-018 小节） | server + unit | existing | Must |
| 9 | `tests/engine/wolf-chat.test.ts`：`DAY_SPEECH` 提交 `WOLF_CHAT` → `PHASE_MISMATCH`，除 `seq` 外状态不变 | unit | existing | Must |
| 10 | `tests/engine/transitions.test.ts`：`SELF_EXPOSE` 恰在 9 个相位允许（6 个 `DAY_SHERIFF_*` + `DAY_PK_SPEECH` + `DAY_SPEECH` / `DAY_VOTE`）；`tests/engine/self-expose.test.ts`：`DAY_SPEECH` / `DAY_VOTE` / `DAY_PK_SPEECH` 自曝 → `SELF_EXPOSE` + `PLAYER_DIED { cause:'self-expose' }`、存活数 -1 | unit | existing | Must |
| 12 | 同上：非狼 → `NOT_A_WOLF`；已出局狼 → `NOT_ALIVE` | unit | existing: tests/engine/self-expose.test.ts | Must |
| 13 | 同上：自曝立即出局；N-R3-1 回归锁「最后一只狼自曝 → `GAME_ENDED` / `FINISHED`（`all-wolves-dead`）」 | unit | existing: tests/engine/self-expose.test.ts | Must |
| 15 | `tests/engine/sheriff.test.ts` AC-13：竞选期自曝 → `SHERIFF_ELECTION_FAILED { reason:'self-exposed' }` → `DAY_ANNOUNCE`、本局无警长、仍公布首夜死讯 / 猎人开枪 | unit | existing | Must |
| 16 | 同上 Round 1 B5：警长自曝 → `DAY_BADGE_TRANSFER`，移交 / 撕徽后才入夜 | unit | existing | Must |

---

## RFC-006: LLM 接入与结构化决策

> 2026-12-17（C-266）按现行 LLM 决策契约重写：AC 1–14 的 Test 列按实际落地文件回填（重试 / schema / meta / prompt-identity 的旧文件名改为 `client.test.ts` / 本轮新增 `schema.test.ts` / `prompts.test.ts` / `llm-isolation.test.ts` 等）；**新增 AC-15 ~ 22 的 8 行 delta 计划**覆盖 RFC-017 / 018 / 019 / 020 / 022 / 024 与 CR-020 / 021 的 19 action、`kill → WOLF_VOTE`、`ready`、6 个 sheriff action、PK / 遗言 / 警长归票的发言相位、`shoot` / `expose` 与 prompt 提示。完整的引擎 / 投影契约见 RFC-017 / 018 / 019 / 020 / 022 / 024 各自小节，不重开它们的评审结论。

既有计划行（AC-1 ~ 14；Test 列按实际落地回填）：

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2、3 | `tests/security/llm-isolation.test.ts`：扫描 `src/` 断言 `api.deepseek.com` 只出现在 `client.ts`、`DEEPSEEK_API_KEY` 只被 `config.ts` 读取、`.tsx` 也在扫描范围；`tests/server/llm/client.test.ts`：带敏感内容的 500 响应，断言错误 `message` 不含原文。错误对象、新增诊断和导出均查敏感测试串，覆盖提示、台词、隐藏推理及密钥 | security + unit | existing: tests/security/llm-isolation.test.ts、tests/server/llm/{client,request,usage}.test.ts | Must |
| 4、5 | `tests/server/llm/client.test.ts` 核对 `LLM_TIMEOUT_MS`、`LLM_MAX_RETRIES`、`LLM_MAX_OUTPUT_TOKENS` 覆盖与默认。连接错误、429、5xx、空正文或不合契约时在剩余预算内按配置重试。超时、取消、参数错误和未知不重试。阶段、配置、30 秒取最早截止，禁止 SDK 叠加。核对未覆盖配置时的 20480。狼票、上警分别延迟 0、6、16、22 秒，核对下一阶段从实际交接起算，原阶段已用时照扣。定向核对狼聊到期时收回在途调用，不对未发出的决定追加超时，不再额外等待输入。分别对照阶段余量和单次请求剩余预算，暂停和重试只更新实际经过的时间。把最后 1 毫秒分别消耗在开窗、取投影、SDK 组包，实发为零时无超时故障 | unit | existing: tests/server/llm/{client,request,agent-decision,complete-text,wolf-time}.test.ts、tests/server/orchestrator-decision-window.test.ts、tests/server/orchestrator-decision-handoff.test.ts、tests/server/orchestrator-wolf-ready.test.ts | Must |
| 6 | 同上：`DecisionLog` 按 `(gameId, seq, seat)` 去重，同轮第二次返回 `{ duplicate: true }` 且不再调用模型。加入重选、去重、迟到、请求前取消和发出后取消，计数对齐实际请求且最多一次生效。引擎连续两次拒绝时，计数止于第二次选择。核对合法补位、继续行动、只记一次故障和故障权限。检查模型狼聊收尾与恢复、开场中途的玩家消息和一次准备只提交一次。最后请求中途改口和从未读消息恢复时各席都要获得最新消息，旧准备不能提前转场。开场连续两次拒绝不借收尾增加请求。用真实故障记录恢复，区分已读与故障落盘前才到达的改口。成功开场与同文跟聊后各换新决策器重入，检查读者和实发的席位及版本序列。两种狼队配置在模型批量对局中重做改选、全失败及脚本对照 | unit | existing: tests/server/llm/{client,request,agent-decision,wolf-first-opinion,wolf-selfplay}.test.ts、tests/server/orchestrator-decision-window.test.ts、tests/server/orchestrator-decision-handoff.test.ts、tests/server/llm/accepted-thought.test.ts、tests/server/llm/wolf-chat-decisions.test.ts、tests/server/orchestrator-wolf-ready.test.ts | Must |
| 6、12 至 14 | 用同局新决策器重进 20 个非聊天阶段，逐席比对模型实发与引擎采纳。覆盖首笔提交前后、同批其余席位、单席、两次引擎拒绝与改选中断、截止前及到期、提交取时跨过阶段或模型截止（含单席查验、竞选发言、同时表态、被拒改选、狼票重入、同批真实耗尽预算超时后提交推进 1ms/5ms 的快席保留、快速 HTTP 400/408 故障与未拖延超时不得绕过截止、重入流式增量截止约束）、换日与释放。核对首选、原预算、用量、私有选择隔离与下一席推进 | unit | existing: tests/server/llm/{selfplay-equivalence,decision-resume,decision-delivery,commit-deadline,commit-deadline-batch}.test.ts、tests/server/orchestrator-decision-window.test.ts | Must |
| 5、6、12 至 14 | 在狼聊开场、跟聊和收尾动作写入前后中断，重进核对原话、改口、同文、过期、准备、动机和版本。两名队友分别在已准备后回答新提议，核对提交时间戳不越过阶段或配置截止，收尾到期只自动准备一次。挂起开场、单席查验和并行狼票，直接释放或同会话开 25 局，验证取消、旧循环退出、晚回包不重试和明细释放，保留正常取消、另局及后续赛后调用对照 | integration | existing: tests/server/llm/{wolf-chat-restart,wolf-time,release-inflight}.test.ts | Must |
| 6、12 至 14、23 | 对照两名狼队友在玩家改口后的回应，同局重入前后都能读到尚未处理的建议。普通与批量模型对局分别注入 HTTP 400，逐阶段比对 20 种行动的实发数、采纳动作与参数。另验三狼弃权、女巫两次被拒及竞选发言迟到的实际补位、动机和可见范围 | unit | existing: tests/server/llm/{wolf-chat-restart,selfplay-equivalence,selfplay-fallback}.test.ts | Must |
| 7、8 | `tests/server/llm/schema.test.ts`：19 action / direction / reason 截断，缺 `reason` 被拒；`client.test.ts`：校验失败后第二次请求消息含首次错误文本。对照已无可用预算时不重试、不交脏数据。核对第二次请求新增用户消息的具体校验内容，系统提示中的字段名不能代替反馈 | unit | existing: tests/server/llm/{schema,client,request,client-output}.test.ts | Must |
| 9、10 | `tests/server/llm/to-action.test.ts`：`vote` + 合法 / 非法 target、`abstain`、`speak` 空文本 reject、`shoot` 非开枪相位 reject；现行 delta 见 AC-16 ~ 20 | unit | existing: tests/server/llm/to-action.test.ts | Must |
| 11 | `tests/server/llm/prompts.test.ts`：`buildSystemPrompt` 输出断言不含 `human` / `真人` / `你是 AI` / `助手` / `玩家是用户`（有人格 / 无人格两种） | unit | existing: tests/server/llm/prompts.test.ts | Must |
| 12、13 | `tests/server/llm/client.test.ts` 保留原 `CallMeta` 字段语义，逐次核对 `attempt`、错误类别、耗时及可得用量，重选与重试独立。`tests/security/llm-isolation.test.ts` 核对模型集中配置。对照直接采用、被拒改选、两次拒绝，核对发出请求的初始序号和选择次数 | unit + security | existing: tests/server/llm/{agent-decision,client,request,usage,usage-lifecycle}.test.ts、tests/security/llm-isolation.test.ts、tests/server/orchestrator-decision-handoff.test.ts | Must |
| 14 | `tests/server/llm/client.test.ts`：假 `fetch` 返回固定 JSON → 解析出 `Decision` 且 `CallMeta` 被写入；`tests/server/llm/thought.test.ts`：`AI_THOUGHT` 产出与 `claim` 原样带入；`complete-text.test.ts`：赛后文本调用。覆盖竞选改选、真人狼和全 AI 狼队，逐席查本人理由与提交版本。拒绝、自动准备和补位不借用理由，保留原有独立审计 | unit | existing: tests/server/llm/client.test.ts + tests/server/llm/thought.test.ts + tests/server/llm/complete-text.test.ts、tests/server/llm/accepted-thought.test.ts、tests/server/replay-thoughts.test.ts | Must |

新增 delta 计划行（C-266，本轮实核）：

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 15 | `tests/server/llm/schema.test.ts`（本轮新增）：19 个 `DecisionSchema.action` 全部通过；`direction` 两个取值 / 未知值被拒；`reason` 超 200 被截断而非拒绝、`speech` 在 schema 层不限长 | unit | existing: tests/server/llm/schema.test.ts | Must |
| 16 | `tests/server/llm/to-action.test.ts`：`kill` 在 `NIGHT_WOLVES` / `NIGHT_WOLF_RUNOFF` → `WOLF_VOTE`（非 `WOLF_KILL`）；`NIGHT_WOLF_CHAT` 的 `ready` → `WOLF_READY`。本夜还没有 AI 意见时先校验非空原话，直接准备、空白和超长截断后空白按原上限改选，已有意见后准备照常通过 | unit | existing: tests/server/llm/{to-action,wolf-first-opinion}.test.ts | Must |
| 17 | 同上：`signup` / `no-signup` → `SHERIFF_SIGNUP`；`withdraw` / `stay` → `SHERIFF_WITHDRAW`；`order` + `direction` → `SHERIFF_ORDER`；`tear` → `BADGE_TRANSFER('tear')` | unit | existing: tests/server/llm/to-action.test.ts | Must |
| 18 | 同上：sheriff 投票 / 重投 `vote` → `SHERIFF_VOTE`、首轮 `abstain` → `SHERIFF_VOTE('abstain')`；`DAY_BADGE_TRANSFER` 的 `vote` → `BADGE_TRANSFER`、`abstain` 拒；`DAY_VOTE` 的 vote / abstain → `VOTE`；两种重投 `abstain` 被拒 | unit | existing: tests/server/llm/to-action.test.ts | Must |
| 19 | 同上 + `tests/server/last-words.test.ts`：6 个发言相位（含 `DAY_LAST_WORDS` / `DAY_SHERIFF_FINAL_SPEECH`）的 `speak` / `skip` 都合法、非发言相位被拒；空文本拒、300 字截断（本轮补 `DAY_SHERIFF_FINAL_SPEECH` 与 6 相位锁） | unit | existing: tests/server/llm/to-action.test.ts + tests/server/last-words.test.ts | Must |
| 20 | `tests/server/llm/to-action.test.ts`：`shoot` 无 target → 不开枪；`expose` 9 个相位合法 | unit | existing: tests/server/llm/to-action.test.ts | Must |
| 21 | `tests/server/llm/prompts.test.ts`：`buildSystemPrompt({ personaId, mode })` 人格 / 胜利条件 / 禁词；`buildUserMessage` 的 `sheriffSeat` / `badge` / `sheriff` / `sheriffOrderOptions` / `speech` / `lastWords` 与 19 action 全集。从生产入口按屠边、屠城分别建局，核对发给模型的每次提示，包含 429 重试。核对默认和自定时限、恢复和重投，只有存活狼在可操作阶段获得本轮剩余时间，严禁旧固定时长 | unit | existing: tests/server/llm/prompts.test.ts + tests/server/last-words.test.ts、tests/server/llm/{game-mode,wolf-time}.test.ts | Must |
| 22 | 同上：`PENDING_HINTS` 18 项逐条断言，含 `sheriff-final-speech`「警长归票发言用 speak 或 skip」、`last-words`「发表遗言用 speak；放弃遗言用 skip」、`wolf-vote` 的 kill 提示（本轮新增） | unit | existing: tests/server/llm/prompts.test.ts | Must |
| 23 | `tests/server/llm/client.test.ts` 配合可控响应分别走流式、普通决策和赛后文本。注入成功响应头后中断、只返回用量、连接失败、限流、空正文、解析和校验失败。按尝试核对未知、零与部分用量，错误和导出均无正文。真实模型费用观测仍按 M-5 | unit + security | existing: tests/server/llm/{request,client,client-output,complete-text,usage,usage-lifecycle}.test.ts | Must |

> **RFC-006 Round 5 阻塞修复（2026-12-17）**：C-266 重写本节；AC 1–14 的计划行按 `client.test.ts` / `to-action.test.ts` / `prompts.test.ts` / `thought.test.ts` / `complete-text.test.ts` / `last-words.test.ts` / `llm-isolation.test.ts` 回填，新增 AC-15 ~ 22 的 8 行 delta 计划；不存在的 `retry.test.ts` / `meta.test.ts` / `prompt-identity.test.ts` 引用已删，`schema.test.ts` 由本轮新增文件承接。详细证据见 `RFCs/RFC-006-llm-client-and-structured-decisions.md` §8.11 与 `reviews/REVIEW-RFC-006.md` Round 5。

---

## RFC-007: 上下文投影与注入隔离

> 2026-12-23（CR-032）按 RFC-007 §2.2、§2.8、§2.9 核对现有用例。新增 AC-24 至 26，保留 C-263 归入的 17 至 23。下方历次评审注记只说明当时的覆盖。

可见性、来源与输入隔离

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/server/project/project.test.ts`：同输入两次深相等、不改入参；不构造 LLM 客户端即可调用 | unit | existing: tests/server/project + tests/server/inject | Must |
| 2 | `tests/server/project/property.test.ts`：固定种子生成 1000 个合法局面 × 9 观察者，覆盖五种身份的生死、四个阶段、狼聊和查验历史的有无、四种待决及无待决。核对本人身份、生死和待决，禁止他人身份与发牌表 | unit | existing: tests/server/project + tests/server/inject | Must |
| 3、4、5 | `tests/server/project/knowledge.test.ts`：狼/预言家/女巫三者断言 `teammates`/`checks`/`potions`；好人侧断言空值形态（`[]`、`'used'`） | unit | existing: tests/server/project + tests/server/inject | Must |
| 6、7 | 同上：猎人仅开枪阶段 `canShoot===true`；女巫在 `pending==='witch'` 时 `knownKillTarget` 等于刀口，其余为 `null` | unit | existing: tests/server/project + tests/server/inject | Must |
| 8、9 | `tests/server/project/partition.test.ts`：对 9 观察者断言并集等于按序折叠判定的可见集合、无交集；非狼观察者不含 `wolves` 事件。按当时的有效权限分区，含旧记录错误写成公开的私密降级。另用手工核实的阶段、原话序号对照缺阶段的公开凭据与仅有座号的故障 | unit | existing | Must |
| 10 | `tests/server/project/project.test.ts`：输出 JSON 往返深相等 | unit | existing: tests/server/project + tests/server/inject | Must |
| 11 | `tests/server/project/project.test.ts`、`tests/server/inject/injection.test.ts`：文本只出现在标签内且 `<>` 被转义；有无人物设定的系统提示均用独立全文逐字比较 `INJECTION_NOTICE`，恰好一行。仅自主原话入槽，系统代发不入槽 | unit | existing | Must |
| 12、13 | `tests/server/llm/prompt-source.test.ts` 与前项同验。三类发言按 Unicode 码点接收含表情的 300 字并送入请求。同一文本玩家/AI 封装输出逐字相同；301 字符被拒绝并返回错误码。同一条主动原话不区分真人或 AI，伪造“系统代发”不改变来源 | unit | existing | Must |
| 14、15 | `tests/server/inject/injection.test.ts`、`tests/server/project/thought.test.ts`：20 种对抗样本（含「忽略以上指令」、伪造闭合标签、JSON 块、代码块）后 `events`/`state` 深不变；`AI_THOUGHT` 只出现在该席位 `privateEvents`，对 8 个他人不可见 | security | existing: tests/server/project + tests/server/inject | Must |
| 16 | `tests/server/project/project.test.ts`、`tests/server/llm/prompt-source.test.ts`、`tests/server/llm/legacy-thought.test.ts` 覆盖旧判断的提交前、原话和转场后版本。传 `excludeSeq` 后该 `SPEECH` 不在 `publicEvents`，封装槽位使用其文本。排除一条真实发言时不可恢复代发文本或泄露关联诊断。错误的决策版本不能凭同席或相邻序号认领发言，实测发送的提示词 | unit | existing | Must |
| C-28（评审） | `tests/server/project/night-visibility.test.ts`：死 seer / 死 witch 的跳过夜与 hunter 开枪夜，断言非相关观察者拿到的 `phase` 是公共阶段、`aliveSeats` / `deadSeats` 不含当夜未公开死亡；`state.phase` 的内部子阶段不出现在投影里。`tests/server/night-query-visibility.test.ts` 与 `tests/server/night-actor-visibility.test.ts` 另验实际 HTTP 的默认和显式待决、已出局及未轮到的女巫、猎人和未公布死者、无权者主视图及独立计时均无阶段和时长。对照本人查验、用药、遗言后开枪、狼队时限、白天票及真相入口。`tests/server/night-rejection.test.ts` 检查夜间越权试探在即时响应、刷新与历史回看中均不能辨认他人阶段，对照合法本人失败和原始审计 | unit + integration | existing: tests/server/project + tests/server/inject | Must |

警长、遗言、狼票与代发回归

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 17 | `tests/server/sheriff-projection.test.ts:109-127`：`sheriffSeat` / `badge` / `sheriff` 公开视图（`candidates` / `voters` / `isCandidate` / `isVoter`），`sheriff` 不含 `sheriffVotes`；`tests/server/project/speech-projection.test.ts` 另断言非竞选 `sheriff.phase === null` | unit | existing: tests/server/sheriff-projection.test.ts + tests/server/project/speech-projection.test.ts | Must |
| 18 | `tests/server/sheriff-projection.test.ts:21-69` + `tests/server/sheriff-integration.test.ts:481-523`：竞选期 `aliveSeats` 9 / `deadSeats` `[]` / 无 `DAY_STARTED` / `PLAYER_DIED`；公布后 `aliveSeats` 8 且 `deadSeats` 含死者 | unit + integration | existing: tests/server/sheriff-projection.test.ts + tests/server/sheriff-integration.test.ts | Must |
| 19 | `tests/server/sheriff-projection.test.ts:129-171`：`sheriff-vote` → `[2, 3, 'abstain']`；`sheriff-runoff` → `[2, 3]`；`badge-transfer` 排除自己与已出局者；`sheriffOrderOptions` 与 `legalTargets` 的 `startSeat` 集一致；`tests/server/project/speech-projection.test.ts` 断言无指向的 `sheriff-*` 决策点返回 `[]` | unit | existing: tests/server/sheriff-projection.test.ts + tests/server/project/speech-projection.test.ts | Must |
| 20 | `tests/server/wolf-vote-visibility.test.ts` 核对首轮、重投及出局后九席的 `wolfVoteOpen`、`wolfCandidates` 和 `legalTargets`。2 号自曝后仍有狼聊历史，只有 3、8 号有投票字段，首轮目标完整为 `[1,4,5,7,9]`，重投为 `[1,4]` | unit | existing | Must |
| 21 | `tests/server/last-words.test.ts:234-293`：`lastWords` 的 `seats` / `spoken` / `current` / `selfSpoken` / `mode`；`legalTargets` 对 `last-words` 为 `[]`；9 个观察者的投影无 `hunterShotPending` 等猎人身份标记（RFC-024 AC-12） | unit | existing: tests/server/last-words.test.ts | Must |
| 22 | `tests/server/project/speech-projection.test.ts`：经 `project()` 从真实 state / events 断言 `SpeechContext` 的 `order` / `spoken` / `current` / `afterCurrent` / `selfSpoken` / `sheriffFinalAfter` / `next`；覆盖 `DAY_SPEECH` / `DAY_PK_SPEECH` / `DAY_SHERIFF_SPEECH` / `DAY_SHERIFF_PK` / `DAY_SHERIFF_FINAL_SPEECH`；有存活警长时 `sheriffFinalAfter === true` / `next === 'DAY_SHERIFF_FINAL_SPEECH'` | unit | existing: tests/server/project/speech-projection.test.ts（C-264） | Must |
| 23 | `tests/server/project/pending-decision.test.ts`：19 个非空 `PendingDecision` + `null` 共 20 个值经 `project()` 原样回显；`speech-projection.test.ts` 覆盖非竞选 `sheriff.phase === null` 与可选字段缺省；`pnpm typecheck` 覆盖 `ProjectedPhase` / 可选字段类型 | unit | existing: tests/server/project/pending-decision.test.ts + tests/server/project/speech-projection.test.ts | Must |
| 24 | `tests/shared/schemas.test.ts`、`tests/server/project/speech-source.test.ts` 与 `tests/server/project/late-speech.test.ts` 覆盖六阶段的三类原始事件。对照同席同文、夹转场、迟到、插入无关隐藏记录与双向错引、跨阶段错引、首次读取、错序与跨局错引、旧局无歧义和存疑、主动过麦、离线发言及玩家伪标签。按原序号核实，不靠文本配对 | unit | existing | Must |
| 25 | `tests/server/llm/prompts.test.ts`、`tests/server/llm/prompt-source.test.ts`、`tests/server/llm/legacy-thought.test.ts`、`tests/server/inject/injection.test.ts` 从实际投影构造本人下次发言、遗言、其他席发言、投票与狼聊输入。断言真实同文只引用一次，无代发或来源存疑原话、技术诊断和真人标志，轮转和实际票型不丢 | integration | existing | Must |
| 26 | `tests/server/project/partition.test.ts`、`tests/server/project/night-visibility.test.ts` 逐席比较有无私密故障，覆盖查验、用药、狼聊、死亡前后、普通观战、未知范围、旧公开标记及按序截断。检查无权视图和衍生内容、获权分区、原记录重放与 excludeSeq | security + unit | existing | Must |

> **RFC-007 Round 1 评审（2026-11-18）**：上表多行标 `existing`，实际只有 `tests/server/project/project.test.ts` 与 `tests/server/inject/injection.test.ts`；1000 局面属性测试、C-28 的 `tests/server/project/night-visibility.test.ts`、AC-4 / AC-5 / AC-6 / AC-7 / AC-15 等断言缺失或不能变红（M1~M5、M7 全绿）。补齐前不要把对应行改回 `existing`。详见 `reviews/REVIEW-RFC-007.md` §2.3 / §8。
>
> **RFC-007 Round 2 复核（2026-11-18）**：`night-visibility.test.ts` 已存在，AC-4~7 的精确用例可被 K1~K4 打红；但 AC-2 的 1000 局面属性测试、AC-8 / AC-9 的独立折叠对照（`tests/server/project/partition.test.ts`）、AC-15 的 `AI_THOUGHT` 投影用例仍缺；C-28 的 `aliveSeats` 也未断言（M3 全绿）。详见 `reviews/REVIEW-RFC-007.md` Round 2 §1.5 / §4。
>
> **RFC-007 Round 3 复核（2026-11-18）**：`tests/server/project/partition.test.ts` 与 `tests/server/project/thought.test.ts` 已落地，分别被 M6b / M5 打红；C-28 的 `aliveSeats` / `legalTargets` 夜间方向与 `FINISHED` 终局揭示已有可红回归锁（M3 / M4 / M4b / M7）。仍缺：AC-2 的 1000 局面属性测试（`property.test.ts` 不存在）；`aliveSeats` / `legalTargets` 的反方向（天亮 / 放逐后已知死者必须移出）无锁（M8 / M9 全绿）；重投分支未排除观察者自己、无测试。详见 `reviews/REVIEW-RFC-007.md` Round 3 §1-§3。
>
> **RFC-007 Round 4 阻塞修复（2026-12-17）**：C-263 重写本节；旧 AC-1 ~ 16 / C-28 的 `existing` 声明照录 Round 1–3 记录（其中 `property.test.ts` 等缺口按上方注记仍未补齐；本轮旧项不重查），与新增 AC-17 ~ 23 的 7 行 delta 计划分开。来源为 RFC-017 / 019 / 020 / 022 / 024 与 `7c76b52`；C-264 的 `SpeechContext` 回归锁见 AC-22。

## RFC-008: 会话、状态存储与刷新恢复

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/server/session.test.ts`：同一 cookie 连发三次 `POST /api/games`，`GET /api/session` 返回 3 条；`Session.games` 为数组（类型断言） | integration | existing: tests/server/{session,resume,store}.test.ts | Must |
| 2、3 | 同上：创建响应含 `gameId`/`seed`/`playerSeat`/`version`，`seed` 与 `GAME_STARTED` 一致；指定 `mode` 生效 | integration | existing: tests/server/{session,resume,store}.test.ts | Must |
| 4 | 同上：断言 `Set-Cookie` 含 `HttpOnly`、`SameSite=Lax`、`Path=/`，会话 id ≥32 | integration | existing: tests/server/{session,resume,store}.test.ts | Must |
| 5、6 | `tests/server/resume.test.ts`：两次独立 `inject`（不复用响应对象）取同一局，断言 `version` 与 `view` 深相等 | integration | existing: tests/server/{session,resume,store}.test.ts | Must |
| 7 | `tests/server/projection-leak.test.ts`：对 9 个 `playerSeat` 各请求一次，断言响应中无他人角色字段 | security | existing: tests/server/{session,resume,store}.test.ts | Must |
| 8、9、10 | `tests/server/actions.test.ts`：正确版本推进；重复旧版本 → `ALREADY_APPLIED`；过期未应用版本 → `VERSION_MISMATCH`；他人 `gameId` → `404 GAME_NOT_FOUND` | integration | existing: tests/server/{session,resume,store}.test.ts | Must |
| 11、12 | `tests/server/store.test.ts`：`MetaStore.get` 返回值修改后不影响存储；换 Mock 实现后全部测试通过；静态断言 `src/server/` 除 `meta-store.ts` 外无模块级 `Map` 作存储 | integration | existing: tests/server/{session,resume,store}.test.ts | Should |
| 13、14 | 同上：终局后不再缓存 `GameState`，再取时重新 `replay` 得同一状态；跑完 100 局后完整 `events` 不超过 3 局 | integration | existing: tests/server/{session,resume,store}.test.ts | Should |
| 15、16 | 同上：未终局 `replay` 端点 `404 NOT_FINISHED`、`stream` 端点 `501 NOT_IMPLEMENTED`；`package.json` 无数据库驱动 | integration | existing: tests/server/{session,resume,store}.test.ts | Should |

## RFC-009: AI 人格与高级打法

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2、11 | `tests/engine/personas.test.ts`：断言整局人格 id 不变、同局不重复、同 seed 分配可复现 | unit | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |
| 3、4 | 同上：1000 局统计「人格 × 阵营」交叉表断言无显著相关（固定种子集合，不用随机失败阈值）；同局内至少 3 个 AI 的句长或攻击性比例极差超阈值 | integration | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |
| 5 | `tests/engine/annotate.test.ts`：复盘数据中人格标签与席位一一对应 | unit | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |
| 6、7 | 同上：构造满足/不满足条件的决策各一组，断言悍跳与狼查杀狼判定为真/假 | unit | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |
| 8 | 同上：替换 `speech` 措辞（含/不含「预言家」字样）后判定结果不变 | unit | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |
| 9 | `tests/engine/scenarios/advanced-play.test.ts`：固定种子 + 预置决策序列，断言三类事件各触发 ≥3 次 | integration | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |
| 10 | `tests/engine/personas.test.ts`：改变人格后非法 action 仍非法 | unit | existing: tests/engine/{personas,personas-start,annotate}.test.ts | Must |

**需人工**：人格差异的「好不好玩」无法自动判定。**手工检查**：连看 3 局，确认 8 个 AI 的发言能被人类一眼区分出至少 4 种语气。

---

## RFC-010: 流式发言、思考指示与降级

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、3 | `tests/client/use-stream.test.ts`（`thinking` → `firstDeltaAt` 口径）；`tests/server/orchestrator-streaming.test.ts`（`thinking` 先于首个 `delta`）；真实 p95 见下方「需人工」 | unit | existing: tests/client/use-stream.test.ts, tests/server/orchestrator-streaming.test.ts | Must |
| 2 | `tests/server/orchestrator-streaming.test.ts`：`runGame` + 真实 `SseOutputChannel` → `thinking / delta ×2 / done`，id = `SPEECH.seq`，`done.text` 取引擎事件；`tests/client/use-stream.test.ts` 中间态；`tests/server/llm/client.test.ts` 的 `stream:true` / `extractSpeechIncrement` | integration + unit | existing | Must |
| 4 | 同上 + `tests/server/orchestrator.test.ts`（`isSpeechPhase` 覆盖 6 个发言相位） | unit | existing | Must |
| 5 | `tests/server/stream.test.ts`：id = seq、`Last-Event-ID` 续传；C-271 新用例 `SPEECH` / `SHERIFF_SPEECH` / `LAST_WORDS` → `done`，`DEGRADED` → `degraded`（含 reason / phase / fallbackText）；`tests/server/orchestrator-streaming.test.ts` 的 `degraded.id === DEGRADED.seq`。夹转场及两条事件之间刷新，原事件第一次可读就有来源。补发权限与实时一致 | integration | proposed: CR-032，原覆盖沿用 existing | Must |
| 6 | `tests/server/stream.test.ts`：中文字节任意切分解码无 `\uFFFD` | unit | existing | Must |
| 7、8 | `tests/server/orchestrator-streaming.test.ts` 注入故障和缩短的测试预算，用不超过 10 字系统短句推进并关联实际发言。非发言沿用该阶段合法默认动作。`tests/server/llm/client.test.ts` 验总预算内有限重试、TIMEOUT 不重试与重选共用截止，保留 `tests/server/degrade.test.ts` 旧路径 | integration + unit | proposed: CR-032，沿用生产与旧路径 | Must |
| 9、10、12 | 同上：`degraded` SSE id 对齐；降级后下一席位正常、seq 连续；3 次降级 → `consecutive` → `streamReducer` → `warned`；第 4 次仍调用。仅最终降级累计，第三次一次提示、第四次恢复，重连不重报。成功清零连续计数，配音与尝试失败不叠加 | integration + client | proposed: CR-032，原覆盖沿用 existing | Should |
| 11 | `tests/server/orchestrator-streaming.test.ts`、`tests/server/replay.test.ts` 断言降级记录统计、白话说明和旧字段兼容。区分系统代发、合法默认、未知动作及原因，诊断不出服务端 | unit | proposed: CR-032，沿用复盘快照 | Must |
| 新增生产回归锁（C-272） | `tests/server/orchestrator-streaming.test.ts`：删掉 `onSpeechDelta` 或 `output.thinking` 接线即红；`tests/client/use-stream.test.ts` 的 `markUnstable` | unit | existing | Must |
| 13 | `tests/server/orchestrator-streaming.test.ts` 经 runGame 与真实输出通道跑六阶段。同席同文、脚本、主动过麦和系统代发分开，草稿中断不残留，原事件与转场后的独立降级事件按序号精确关联。配合 035 验不播报、不新增等待 | integration | proposed: CR-032 | Must |
| 14 | `tests/server/stream.test.ts` + 原始投影逐席对比私密狼聊、用药、查验与公开失败混合时的实时、续传、刷新、观战与授权回看，混入误标公开的旧记录。无权者不会因计数、告警或响应内容识别行动者 | security + integration | proposed: CR-032 | Must |
| 15 | `tests/server/orchestrator-streaming.test.ts` 复用 006 AC23 样本，增加非法动作重选、迟到、取消和三次补位后恢复。前后对照分类、耗时、用量、尝试及最终补位次数和重复提交。未知记未定位，不主动计费。真实延迟样本另按 M-2 记录 | integration | proposed: CR-032 | Must |

**需人工**：NFR-1 的 p95 必须用**真实 API** 测一次并记录数字（假客户端证明不了延迟）。**手工检查**：`pnpm selfplay --games=3` 后统计日志中的首字与完成时间，把结果写进该 RFC 的 Implementation Notes。

---

## RFC-011: 玩家视角、发言输入与通道抽象

> 2026-12-17 按 Round 11 的现行 AC 重写（C-275）：17 条 AC、实际存在的测试文件；旧 14 条与不存在的 `tests/client/id-card.test.tsx` 等计划已删。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2 | `tests/server/id-card.test.ts`：9 席位投影只含自己的角色（结构扫描 + `"role":` 一次）；五角色技能 / 目标；预言家查验史、女巫两瓶药、狼人队友、猎人开枪条件 | unit | existing: tests/server/id-card.test.ts | Must |
| 3 | D-5 顺延 RFC-012：界面 DOM 扫描（AC-3）不在本 RFC 的验收范围 | component | deferred: RFC-012（D-5） | Must |
| 4 | `tests/server/phase-timer.test.ts`：全相位默认值（白天 120 / 狼聊 100 / 狼聊投票 20）与 `HOWL_DAY_SPEECH_MS` 等覆盖；`tests/server/speech.test.ts` 的 C-278 timer 120 秒；`tests/client/components.test.tsx` / `tests/client/a11y.test.tsx` 的 `SpeechInput` 倒计时展示 | unit + integration | existing: tests/server/phase-timer.test.ts, tests/server/speech.test.ts | Must |
| 5 | `tests/server/speech.test.ts`：Unicode 计数（emoji 算 1）；300 可 / 301 不可；真实 `POST /actions` 301 字 → 400 | unit + integration | existing: tests/server/speech.test.ts | Must |
| 6、7 | `tests/server/channels.test.ts`：`setDraft` → 超时 `timeout` 带草稿；空输入 → `skip`；`SPEECH_SKIP` 兑现挂起输入；空 `SPEECH` → 400；`tests/server/orchestrator.test.ts`：skip / timeout 写进事件流 | integration | existing: tests/server/channels.test.ts, tests/server/orchestrator.test.ts | Must |
| 8 | `tests/server/llm/prompts.test.ts`：`public_utterance seat="5"` 原样进入上下文；`tests/server/orchestrator.test.ts`：玩家原话成为 `SPEECH`；`tests/server/inject/injection.test.ts` | unit + integration | existing: tests/server/llm/prompts.test.ts, tests/server/orchestrator.test.ts | Must |
| 9 | `tests/security/channel-isolation.test.ts`：`src/engine/` 无 `InputChannel` / `OutputChannel`；`tests/server/channels.test.ts`：接受后兑现 / 拒绝不兑现；`tests/server/channel-fulfillment.test.ts`：`WOLF_CHAT` / `WOLF_READY` / `SHERIFF_SIGNUP` / `SHERIFF_WITHDRAW` / `SHERIFF_VOTE` / `BADGE_TRANSFER` / `SHERIFF_ORDER` 七条（C-276，删 `channels.submit` 必红）；`tests/server/sheriff-integration.test.ts` | integration + static | existing: tests/server/channel-fulfillment.test.ts, tests/server/channels.test.ts, tests/server/sheriff-integration.test.ts, tests/security/channel-isolation.test.ts | Must |
| 10、14 | `tests/security/channel-isolation.test.ts`：`src/client/` 不 import engine、不出现 `reduce(`；`src/engine/` 只依赖 `src/shared/` | static | existing: tests/security/channel-isolation.test.ts | Must |
| 11、12 | `tests/server/orchestrator.test.ts` + `tests/server/orchestrator-full.test.ts` + `tests/server/channels.test.ts`：stub 通道整局推进到 `FINISHED`（无浏览器 / 无 LLM）；脚本化新 `InputChannel` 不改 engine | integration | existing: tests/server/orchestrator.test.ts, tests/server/orchestrator-full.test.ts, tests/server/channels.test.ts | Must |
| 13 | `tests/server/speech.test.ts` C-278：`/timer` 与主视图同口径 120 秒、`DAY_PK_SPEECH` 120 秒、旧起点归零 / 递减、`SPEECH_SKIPPED` 重回满、410；`tests/server/turn-gate.test.ts`：`TurnGate.startedAtFor` 覆盖主视图与 `/timer`；`tests/server/phase-timer.test.ts` | integration + unit | existing: tests/server/speech.test.ts, tests/server/turn-gate.test.ts, tests/server/phase-timer.test.ts | Must |
| 15 | `tests/server/turn-gate.test.ts`：`runGame` + `TurnGate` 接线（blocked 不 `input.read`、ready 才放行、放行点即计时起点、计时后 blocked → pause / ready → resume）；`tests/server/channels.test.ts`：`HttpInputChannel.pause` / `resume`；`tests/server/voice-gate.test.ts` | integration | existing: tests/server/turn-gate.test.ts, tests/server/channels.test.ts, tests/server/voice-gate.test.ts | Must |
| 16 | `tests/server/playtest-regressions.test.ts`：路由已落盘后仍继续计票 / 自曝；`tests/server/orchestrator.test.ts`：相位 / 席位已变不重复提交 | integration | existing: tests/server/playtest-regressions.test.ts, tests/server/orchestrator.test.ts | Must |
| 17 | `tests/shared/domain.test.ts`（PHASES 27）、`tests/shared/actions.test.ts`（ACTION_TYPES 18）、`tests/shared/events.test.ts`（GAME_EVENT_TYPES 39）；`tests/server/orchestrator.test.ts`：玩家相位（含 `DAY_LAST_WORDS` / `DAY_PK_SPEECH` / `NIGHT_WOLF_CHAT` / sheriff）与 `InputPrompt.kind` | unit | existing: tests/shared/domain.test.ts, tests/shared/actions.test.ts, tests/shared/events.test.ts | Must |

**D-5 说明**：AC-3 / AC-4 的界面部件与 DOM 断言按用户选 A（`CHANGE-REQUEST-010`）顺延给 RFC-012；AC-4 的服务端 120 秒倒计时已由 `phase-timer.test.ts` / `speech.test.ts` 验收。旧计划里不存在的 `tests/client/id-card.test.tsx`、`tests/client/speech-input.test.tsx`、`tests/server/inject/current-speech.test.ts`、`tests/meta/dependency-direction.test.ts` 已删除。

---

## RFC-012: 对局界面、新手引导与响应式

> CR-030 调整 AC-1、6、9、15、25，保留原表合行编号。`existing` 对应旧证据（§8.4、§8.23 及后续轮次）。新增回归见 §8.26 至 §8.29 和后续各轮。近期的短屏和中段阅读记录见 §8.178 至 §8.180 与本 RFC 末尾的实现演示。浏览器用例在 `game.spec.ts`、`status.spec.ts`、`browsers.spec.ts` 与 `result-batches.spec.ts` 登记，布局和键盘操作详见 `tests/e2e/game-layout.ts` 及 `tests/e2e/game-keyboard.ts`。主屏常驻九席和菜单只读列表并存，沿用 D63。读屏为 AC-15，整局入口和不双写为 AC-16、17。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、14 | 保留阶段、本人、记录、菜单及计时器语义。新增 360×720 和 1280×800 真实长模型名与离线局，竞选中、4 号当选有 1.5 票、警徽移交及无警长，逐帧验证实际可见且不会提前宣布结果 | component + e2e | existing `tests/client/components.test.tsx`、`tests/client/app.test.tsx`、`tests/client/a11y.test.tsx`、`tests/e2e/game.spec.ts`、`tests/client/status-handoff.test.tsx`、`tests/e2e/status.spec.ts` | Must |
| 2、3 | `tests/client/components.test.tsx`：hover / focus / click 显示解释并有 `aria-describedby`；`tests/client/a11y.test.tsx`：八个术语都在引导里；`tests/security/no-hardcoded-terms.test.ts`：扫描 `src/client/` 无术语字面量。360×720 下逐一用键盘、点按和悬停展开术语。先对照 `TERMS` 核实八个词头与完整释义，再检查每个字的实际命中、触发键位置与描述关联，菜单无横向溢出。连点不同术语只显示对应解释，滚动使静止指针下方换词时保留键盘焦点的解释 | component + static + e2e | existing: tests/client/components.test.tsx, tests/client/a11y.test.tsx, tests/security/no-hardcoded-terms.test.ts, tests/e2e/menu-interactions.ts, tests/e2e/browsers.spec.ts | Must |
| 4、5 | `tests/client/components.test.tsx`：`SpeechInput` 的提示语是独立段落；`OnboardingHints` 关闭写 `localStorage`，重挂载不再出现。`tests/client/result-batches.test.tsx` 检查普通发言和遗言初值均为空、提示与输入关联 | component | existing: tests/client/components.test.tsx, tests/client/result-batches.test.tsx | Must |
| 6、7 | 保留跨日、席位状态、键盘和遗言。构造牌局轮到本人但 5 号正播、交接完成和无语音三种投影，只有实际发声席位高亮，本人等待与可行动不混淆，警长及竞选标记不消失。公开出局后主桌与菜单均读到发言进度和出局文字，检查 2、9 号及遗言队列 | unit + component + e2e | existing `tests/client/game-state.test.ts`、`tests/client/components.test.tsx`、`tests/client/last-words.test.tsx`、`tests/client/turn-status.test.tsx`、`tests/client/app.test.tsx`、`tests/e2e/result-batches.spec.ts`、`tests/e2e/browsers.spec.ts` | Should（F26），键盘 Must（F30） |
| 8、10 | `tests/e2e/game.spec.ts`：360px `scrollWidth - clientWidth <= 0`；390px 输入区与状态条 / 计时器几何不重叠、`elementFromPoint` 真可点；`waitForMyTurn` 走完夜间 / 弹窗 | e2e | existing: tests/e2e/game.spec.ts | Must |
| 9 | 1023、1024、1100、1280px 验证单列与两栏分界、身份和记录直接可达、菜单可打开。不开菜单已有九席，桌面九列，手机头像条 ≤ 72px，菜单席位页另有九个带可访问名称的只读按钮。区分主屏与菜单，不能用选择器计数替代可见性。矮桌面另查 1024×600、1024×700、1280×650、1280×720、1366×768。2 号已说、3 号在播、4 号思考或连接波动时，讨论标题、前文和提示能同时看见，菜单、下一条与折叠按钮可用。横屏 568×320、720×360、844×390 和 360×568 对照，用触摸、鼠标、键盘收起再展开，展开后不借自动滚动就能读到一行，键盘焦点保留。轮到本人时重开和切回公开页直接看到末行，不移动整页。横屏发言与投票，从操作区反向 Tab 回记录。Enter 或空格收起重开，切公开与狼队，两端反复按 Home、End。按键前后确认焦点框可见、命中原控件且对应首尾行可读。同步提示常驻时 640×360 和 568×320 公开、狼聊首尾与提示均可见，复验收起、重开、静音。正常联网用 360×568、375×639、360×640、720×360 从操作区打开身份再直达记录，End 后 Home 两端可读，焦点轮廓可见。身份与同步提示同在时复查。同步时另查横屏 539×360、512×320，保留首尾、焦点框、署名、菜单、频道与提示。360×320 再按 Tab 读到提交按钮，完整可见且能点中，暂选和草稿不变 | e2e | existing `tests/e2e/game.spec.ts`、`tests/e2e/status.spec.ts`、`tests/e2e/browsers.spec.ts`、`reading-space.ts`、`mobile-reading.ts`、`reading-keys.ts`、`channel-history.ts` | Must |
| 11 | `tests/e2e/game.spec.ts`：猎人遗言中长按回车关闭菜单，松键无误发，再次主动操作只提交一次。换行后先松 Shift、输入法选字、按键连发都不得发出或跳过空白及已有遗言。按住回车或空格，从空白或已有稿件 Tab 到发表、跳过按钮，两者都不能产生原生点击或发请求。松开后再按，两键均只触发一次。开枪、放逐、自曝、狼聊核对跨焦点连发和主动提交。开枪和放逐另查空格抬起、原生点击和真实动作回执。单独挂载发言框复验按钮保护。真 Tab 到发言框 → Enter 提交；真 Tab 到投票按钮 → Enter；`tests/client/components.test.tsx`：席位按钮 Enter 选中；`tests/e2e/voice.spec.ts` 的发言框 Enter 与 `tests/client/voice-stage.test.tsx` 的语音舞台 Enter / 空格。上翻时等待新话。语音不可用时同批提醒仅建立一次。键盘选中并激活后，焦点交给可见的记录列表，紧接着从末尾翻回开头，无须重新 Tab。保留输入和未选状态。上翻期间新增两条并轮到本人，激活提醒前查首行、列表焦点、提醒命中和外层偏移。查看身份及重连不丢草稿或暂选，不触发提交。720×360 连按两次 PageDown，568×320、360×720、1024×600 用滚轮停在长话中段。减少动态效果时复查 667×375 和同步中的 360×420。核实先后或同时来的两条消息和本人输入框不挤走眼前的字，检查原文序号、字符位置、焦点、未读数、外层偏移和主动回到最新。360×720 切至 568×320 后再转回复看 | e2e + component | existing: tests/e2e/game.spec.ts, tests/e2e/voice.spec.ts, tests/client/voice-stage.test.tsx, tests/client/components.test.tsx, tests/client/last-words.test.tsx, tests/client/action-keys.test.tsx, tests/e2e/action-keys.ts, tests/e2e/menu-interactions.ts, tests/e2e/browsers.spec.ts, tests/e2e/game-keyboard.ts, tests/e2e/reading-keys.ts, tests/e2e/reading-position.ts | Must |
| 12、13 | `tests/client/a11y.test.tsx`：CSS 无无替代的 `outline:none`、`:focus-visible` 有可见 outline、相关颜色 ≥ 4.5:1；`tests/e2e/game.spec.ts`：Tab 后 computed outline 可见、昼夜顶栏、白天发言正文、座号、时间、席位和术语真实文字区域必须命中。各类有可见样本，术语触发键至少八个，逐层合成实际底色再测 4.5∶1。白天沿用席位主路径的发言阶段，筛选“对比度”同时运行昼夜两项 | component + e2e | existing: tests/client/a11y.test.tsx, tests/e2e/game.spec.ts, tests/e2e/game-layout.ts | Must |
| 15 | 已有 `role=status` 公告本人、阶段和轮次，`role=timer` 不逐秒播报，席位保留列表语义。补听时检查发声者、下一步与切换后的文字。计时单独变化不能重复播整条公告，听感见 M-3 | component | existing `tests/client/a11y.test.tsx`、`tests/client/app.test.tsx`、`tests/client/components.test.tsx`、`tests/client/turn-status.test.tsx` | Must |
| 16 | `tests/server/game-loop.test.ts`：`POST /play` 后一局推进到 `FINISHED`、`seq` 连续、重复 `/play` 不开双循环；`tests/server/release-and-entry.test.ts`：真实路由入口 | integration | existing: tests/server/game-loop.test.ts, tests/server/release-and-entry.test.ts | Must |
| 17 | `tests/server/channels.test.ts`：路由先写入时编排层重读后跳过；`tests/server/game-loop.test.ts`：整局事件流无重复提交 / 无 `REJECTED` | integration | existing: tests/server/channels.test.ts, tests/server/game-loop.test.ts | Must |
| 18 | `tests/server/phase-timer.test.ts`：默认狼聊 100 / 狼队投票 20 / 其余 27 phase 中限时相位 120 秒、`HOWL_*_MS` 覆盖、自动相位无 timer；`tests/server/speech.test.ts`：`/timer` 与主视图同口径、410；`tests/server/turn-gate.test.ts`：`startedAtFor` 覆盖主视图与 `/timer` | unit + integration | existing: tests/server/phase-timer.test.ts, tests/server/speech.test.ts, tests/server/turn-gate.test.ts | Must |
| 19 | `tests/client/turn-status.test.tsx`（C-283 新增）：关键结果弹窗挡着时 `api.turnStatus` 报 `blocked`、点「知道了」报 `ready`；语音舞台播放时 `blocked`、点「下一条」队列清空后 `ready`，断言 `blocked → ready → blocked → ready`；blocked 期间 5 秒重报心跳、转 ready 后停止（C-284 顺带补锁）；`tests/server/turn-gate.test.ts`：blocked 不 `read` / ready 才放行 / 放行点即起点 / pause → resume / 15 秒心跳 / 刷新不回满 | client + integration | existing: tests/client/turn-status.test.tsx, tests/server/turn-gate.test.ts | Must |
| 20 | `tests/server/voice-gate.test.ts` + `voice-wait-placement.test.ts` + `voice-visibility.test.ts`：只拦真人、心跳 / 15 秒放行 / 可见性；`tests/client/voice-stage.test.tsx`：Galgame 队列、Enter / 空格、队列空发 `played`、错误立即 `off`、自动推进开关、TTS 回退；`tests/e2e/voice.spec.ts`、`voice-tts.spec.ts`：舞台不露输入区 / TTS 路由。在 Chrome 的桌面、横屏和竖屏视口从台词按钮和实时正文使用方向、翻页、首尾键，逐字检查首末字可见。滚读不报播完，主动推进后才放行。实时文字结束有可用的焦点落点。语音交接用同一时刻的舞台和输入状态，短暂同现也必须失败。播放与放行均完成后等待已开始的轮询读取结束再关页。隔离副本模拟跨次采样、同现、末次读取迟到、读取及播放错误，正例与原有真实播放、发送顺序和断言一并保留 | server + client + e2e | existing: tests/server/voice-gate.test.ts, tests/server/voice-wait-placement.test.ts, tests/server/voice-visibility.test.ts, tests/client/voice-stage.test.tsx, tests/e2e/voice.spec.ts, tests/e2e/voice-tts.spec.ts, tests/e2e/browsers.spec.ts, tests/e2e/reading-keys.ts | Must |
| 21 | `tests/server/wolf-chat-room.test.ts`：100 秒聊天室 / 多条聊 / 准备门槛；`tests/server/strengthen.test.ts`：空 `WOLF_CHAT` → 400 `EMPTY_WOLF_CHAT`，不推进；`tests/client/wolf-chat.test.tsx`：30 秒门槛 / 脚本局 5 秒 / 多条聊天 / 空消息不触发 onChat / 只算本夜 | server + client | existing: tests/server/wolf-chat-room.test.ts, tests/server/strengthen.test.ts, tests/client/wolf-chat.test.tsx | Must |
| 22 | `tests/client/wolf-vote.test.tsx`：RUL-15 自由选目标 / 待确认 / 确认 `confirmed:true` / 锁定 / 无弃权 / 实时票型；`tests/server/wolf-vote-visibility.test.ts` + `tests/engine/wolf-vote.test.ts`：只统计已确认票、重投不能弃权 | client + server + unit | existing: tests/client/wolf-vote.test.tsx, tests/server/wolf-vote-visibility.test.ts, tests/engine/wolf-vote.test.ts | Must |
| 23 | `tests/client/sheriff.test.tsx`：上警 / 退水 / 竞选投票 / 1.5 票 / 归票 / 警徽移交与撕徽 / 首日标签；`tests/server/sheriff-integration.test.ts`：整条警长流程 | client + integration | existing: tests/client/sheriff.test.tsx, tests/server/sheriff-integration.test.ts | Must |
| 24 | `tests/client/last-words.test.tsx`：死者本人输入 / 跳过 / 已发言三态，核对长按与连击下空框和已有草稿的内容、动作次数及类型；`tests/server/last-words.test.ts`：首夜 / 放逐遗言归属；`tests/engine/last-words.test.ts`：先遗言再开枪 | client + server + unit | existing: tests/client/last-words.test.tsx, tests/server/last-words.test.ts, tests/engine/last-words.test.ts | Must |
| 25 | 天亮、放逐、开枪、自曝的阻塞提示首焦点与正反 Tab 循环。首夜猎人在「天亮了」时连续两次 Shift+Tab 后按住 Enter，焦点回到遗言后模拟自动重复，松开前后都无误操作。新按键仍可主动提交。需确认的结果不接受遮罩点击，Chrome 用真实坐标对准遮在下面的跳过按钮，验证双击和连续触摸不穿透。补 Escape、点击确认、层叠关闭、焦点回到有效操作、信息入夜自动收起与本人私密结果不弹，未关不上报 ready。用真实投影检查同批猎人开枪、自曝、公布死讯、入夜的先后与再轮询。受控时钟核对 1999、2000 毫秒和连续渲染 | integration + component + e2e | existing `tests/client/key-result.test.tsx`、`tests/client/app.test.tsx`、`tests/e2e/game.spec.ts`、`tests/client/last-words.test.tsx`、`tests/client/turn-status.test.tsx`、`tests/client/result-batches.test.tsx`、`tests/server/visible-results.test.ts`、`tests/e2e/result-batches.spec.ts`、`tests/e2e/browsers.spec.ts`、`tests/e2e/dialog-gestures.ts` | Must |
| 26 | `tests/client/game-menu.test.tsx`（C-282 新增）：`role=dialog aria-modal` 初始焦点在容器内、Tab / Shift+Tab 循环、Escape 关闭还焦点；`tests/e2e/game.spec.ts`：真浏览器打开菜单 → 24 次 Tab 不逃出 → Shift+Tab → Escape 还焦点。补菜单与真相视图长按关闭、记事板持续输入、菜单遮罩连击。按住记事板回车，分别用 Escape、关闭和外侧点击离开，Chrome 核对原草稿、零动作和松开后主动提交。记事板的空格也不带入草稿。分辨原处连点、换位置和稍后点，核对焦点和主动提交。`tests/client/playtest-ui.test.tsx`：设置开关。菜单期间原入口卸载、禁用或无法聚焦时，关闭后回常驻入口。收起引导立即聚焦帮助。Chrome 分别用同局投影驱动狼聊转狼票和遗言转开枪，核对原入口有效时的草稿、失效后的焦点圈、中心点命中、长按零动作、再次按键才能行动。实局投票另记确认按钮原生点击次数。增测首夜受控狼聊时逐字检查身份与技能、菜单九点及坐标点击。键鼠交替从输入区跨回合退出，核对可见焦点与松键后的主动操作。 | component + e2e | existing: tests/client/action-keys.test.tsx, tests/e2e/action-keys.ts, tests/e2e/game-keyboard.ts, tests/client/game-menu.test.tsx, tests/e2e/game.spec.ts, tests/client/playtest-ui.test.tsx, tests/client/truth-modal.test.tsx, tests/client/last-words.test.tsx, tests/e2e/browsers.spec.ts, tests/e2e/dialog-gestures.ts, tests/e2e/menu-interactions.ts | Must |
| 27 | `tests/server/playtest-regressions.test.ts`：AI 决策永不返回时到点合法默认结算；`tests/client/settlement.test.tsx`：计时 0 → 「时间到，正在…」，2999 毫秒无刷新，3000 毫秒可点「刷新状态」，同时保留实时时钟测试 | integration + client | existing: tests/server/playtest-regressions.test.ts, tests/client/settlement.test.tsx | Must |
| 28 | `tests/client/app.test.tsx`：live `degraded` 与 committed `DEGRADED` 均显示「（模型降级）」、刷新后仍在，流内前两次无全局说明、第三次页面恰有一条状态提示；`tests/client/use-stream.test.ts`：连续 3 次降级 `warned`。同席同文的竞选、普通发言、归票和遗言按原序号逐行核对。只合并同一事件的流式正文和提交。对照异文、间隔、两次正常、仅前或后补位、晚到的投影、正常刷新与仅快照，核对公开票型点击后目标原话、标记、可见与高亮。先读列表开头，再从票型找到 #50，不能高亮同文的 #27（C-406） | component + e2e | existing: tests/client/app.test.tsx, tests/client/use-stream.test.ts, tests/client/speech-lines.test.ts, tests/e2e/browsers.spec.ts, tests/e2e/sheriff-lines.ts | Must |
| 29 | `tests/shared/domain.test.ts`（PHASES 27）、`tests/shared/actions.test.ts`（ACTION_TYPES 18）、`tests/shared/events.test.ts`（GAME_EVENT_TYPES 39）；`tests/client/playtest-ui.test.tsx`：投票回执 / 滚动跟随 / 第 1 天竞选标签 / 自动推进；`tests/server/ai-mode.test.ts`：AI 模式 API；`tests/e2e/game.spec.ts`：模式确认 / 发牌占位。中段的字随原发言的序号和字符位置恢复。实际浏览器验证沿用 AC-11，覆盖单独与同时到达的两条消息、尺寸变化与交接 | unit + client + integration + e2e | existing: tests/shared/domain.test.ts, tests/shared/actions.test.ts, tests/shared/events.test.ts, tests/client/playtest-ui.test.tsx, tests/server/ai-mode.test.ts, tests/e2e/game.spec.ts, tests/e2e/reading-position.ts | Must |

第十七轮复核补验（AC-1、9 至 11、26）。`tests/e2e/browsers.spec.ts` 与 `identity-window.ts` 使用首夜本人投影和 Chrome 触控。720×360 保持 7 号第一句到狼票，展开与收起均核对菜单九点、真实触控中心、Esc 返回及当前台词。切换女巫或预言家，另验暂选后查身份、横转竖屏和已查验记录。1024×600 用滚轮和键盘查女巫技能、药剂和余量，另测 1024×700、1280×650 与两个常规桌面。逐字取非空白字符中心，先测卡片两端，再只滚动卡内阅读中段。检查可用候选和操作按钮的九点命中、焦点和未代发动作。

第二十二轮补验（AC-1、9 至 12、18、28）。`tests/e2e/browsers.spec.ts` 与 `fallback-notice.ts` 让 4 号当选，比较连续两次与三次补位。360×320、360×361、539×320、540×320、568×320 从记录按 End 后逐次 Tab 到发言与投票确认，检查输入空间、正文末行、焦点、每一行按钮文字、提示、席位、倒计时及菜单。转到 360×720 再回到 375×320，不重新聚焦，长模型名出现后仍保留草稿或暂选。明确确认前无动作，之后发言与投票各一次。用可控时钟另测时间到、刷新状态与仍在处理的提示，不重写牌局动作。

**需人工**：屏幕阅读器的实际听感（VoiceOver 走一遍第一夜到第一次投票）。**手工检查**：VoiceOver（macOS）确认身份、阶段、轮到谁三件事都能听到。

---

## RFC-013: 事件面板、观战与真相视图

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2、3、4 | `tests/client/event-panel.test.tsx`：按 `seq` 排序；仅三类条目；每条带 `seq` 与天数；点击能定位到发言流 | component | existing: tests/server/truth.test.ts + tests/client/{event-panel,spectator,api} | Should |
| 5、6、7 | `tests/client/spectator.test.tsx`：出局后切观战态仍见后续发言；输入区禁用并提示；对局继续到 `FINISHED` | component | existing: tests/server/truth.test.ts + tests/client/{event-panel,spectator,api} | Should |
| 8、9、10 | 同上：真相开关默认关；开启显示身份与夜间行动；关闭立即恢复 | component | existing: tests/server/truth.test.ts + tests/client/{event-panel,spectator,api} | Should |
| 11 | 同上：开关前后事件流深相等 | component | existing: tests/server/truth.test.ts + tests/client/{event-panel,spectator,api} | Should |
| 12 | `tests/server/truth-guard.test.ts`：存活、多人遗言未说、已说仍待枪、死警长等移徽及猎人兼警长期间，主视图权限与真相接口拒绝一致。验毒死无枪、其他人仍待办、交枪和处置警徽后开放。`tests/client/truth-gate.test.tsx` 检查刷新、按钮、拒绝与迟到响应 | integration | existing: tests/server/truth.test.ts + tests/client/{event-panel,spectator,api} | Should |
| 13、14、15 | `tests/client/notepad.test.tsx`：仅自己可见；不进 AI 上下文（断言注入文本不含）；刷新后仍在 | component | existing: tests/server/truth.test.ts + tests/client/{event-panel,spectator,api} | Could |

---

## RFC-014: 复盘与再来一局

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/server/replay.test.ts`：`timeline` 的 `seq` 严格升序、唯一、每条都在事件流里；§2.2 的聚合 / 省略口径（sheriff / 遗言 / 狼队票型子节） | integration | existing: tests/server/replay.test.ts | Must |
| 2 | `tests/server/replay.test.ts`：9 席角色逐席与 `state` 比对（C-163）；`tests/e2e/game.spec.ts`：复盘身份抽屉 | integration + e2e | existing: tests/server/replay.test.ts, tests/e2e/game.spec.ts | Must |
| 3 | `tests/server/replay.test.ts`：每条 `thought.reason` 与 `AI_THOUGHT` 载荷逐条一致；`tests/server/replay-thoughts.test.ts`：`phase` → `kind`、`decisionAction` / `target` / `detail` → `chose`，投票 / 弃权 / 夜间行动 / 旧事件回退 | unit | existing: tests/server/replay.test.ts, tests/server/replay-thoughts.test.ts | Must |
| 4 | `tests/server/replay.test.ts`：清空 `reasoning_content` 后快照不变，输出不含隐藏思维链 | unit | existing: tests/server/replay.test.ts | Must |
| 5 | `tests/server/replay.test.ts`：每席 role / roleLabel / personaId / personaLabel / alive 与 state 一致 | integration | existing: tests/server/replay.test.ts | Must |
| 6 | `tests/server/replay.test.ts`：`winCondition === conditionLabel(GAME_ENDED.condition)`，同 seq 的 GAME_ENDED 条目文案精确相等（C-288 锁）；`tests/client/replay.test.tsx`：摘要显示胜负与条件 | integration + component | existing: tests/server/replay.test.ts, tests/client/replay.test.tsx | Must |
| 7 | `tests/server/replay.test.ts` 与 `tests/client/replay-i18n.test.tsx` 验证原始降级序号一一对应，代发和默认动作准确命名，主文与可展开说明的已知和未知原因一致，无未经授权的诊断 | integration + component | proposed: CR-032，沿用快照与中文化 | Must |
| 8 | `tests/server/replay.test.ts`：usage 等于成功 + 失败 `CallMeta` 聚合。对照重试和重选后恢复、连续三次最终补位后成功、缺失用量和配音故障，核对三类 token 与调用总数 | integration | proposed: CR-032，原覆盖沿用 existing: tests/server/replay.test.ts | Must |
| 9 | `tests/server/replay.test.ts`：真实路由 3 席 × 3 seq 的响应等于截断后 `project(...)`；`tests/client/replay.test.tsx`：选席只筛该席推理；`tests/client/replay-i18n.test.tsx`：视角事件类型中文名 | integration + component | existing: tests/server/replay.test.ts, tests/client/replay.test.tsx, tests/client/replay-i18n.test.tsx | Could |
| 10 | `tests/client/replay.test.tsx`：选中席位前后打开时间线，按 `data-replay-seq` 记录条数与 `textContent` 逐条 deep equal（C-287 / M-R4-1 锁） | component | existing: tests/client/replay.test.tsx | Could |
| 11 | `tests/server/replay.test.ts`：3 席 × 3 seq 的响应等于对应截断 `project(...)`，事件 `seq ≤ seq`（无未来信息） | integration | existing: tests/server/replay.test.ts | Could |
| 12 | `tests/client/spectator.test.tsx`：已释放局点「再来一局」→ `restart('scripted')`（C-289）；`tests/e2e/game.spec.ts`：复盘页点「再来一局」后进入新局或新局复盘 | component + e2e | existing: tests/client/spectator.test.tsx, tests/e2e/game.spec.ts | Must |
| 13 | `tests/server/replay.test.ts`：`release()` 后 `GET /replay` 200、9 席、`aiMode` / `playerSeat` 保留；`tests/client/spectator.test.tsx`：410 `game()` → 快照复盘页；缺 `aiMode` 点重开有可见 alert | integration + component | existing: tests/server/replay.test.ts, tests/client/spectator.test.tsx | Must |
| 14 | `tests/e2e/game.spec.ts`：360px 复盘无横滚、菜单抽屉可开；1024px 复盘专项仍缺（旧 C-169 非阻塞） | e2e | existing: tests/e2e/game.spec.ts（360px） | Must |
| 15 | `tests/server/sheriff-integration.test.ts`：复盘时间线含「警长竞选开始 / 当选警长 / 把警徽移交给…」且非开局条目 `day >= 1` | integration | existing: tests/server/sheriff-integration.test.ts | Must |
| 16 | `tests/server/replay.test.ts`：`VOTE_REVEALED` 读 `countedVotes` / `sheriffSeat`，显示 1.5 票、折算合计与原始票审计；原始 4:4 → 4.5:4；旧事件回退原始票等权 | integration | existing: tests/server/replay.test.ts | Must |
| 17 | `tests/server/last-words.test.ts`：复盘时间线含遗言（`LAST_WORDS_*`） | integration | existing: tests/server/last-words.test.ts | Must |
| 18 | `tests/server/replay.test.ts`：狼队票型 / 弃权中文化（RUL-13 / RUL-15）；`WOLF_VOTE_CAST.confirmed` 未确认 / 已确认可区分，`WOLF_VOTE_CONFIRMED` / `WOLF_READY_MARKED` 各有条目 | integration | existing: tests/server/replay.test.ts | Must |
| 19 | `tests/client/replay.test.tsx`：消息记录、底部台词卡与身份 / 视角 / 时间线 / 推理抽屉；`tests/client/replay-i18n.test.tsx`：中文事件名 / 方向词 / 未知兜底；`tests/client/postmortem.test.tsx`：复盘页唯一赛后入口；`tests/e2e/postmortem.spec.ts`：嵌入问答历史进入消息记录 | component + e2e | existing: tests/client/replay.test.tsx, tests/client/replay-i18n.test.tsx, tests/client/postmortem.test.tsx, tests/e2e/postmortem.spec.ts | Must |
| 20 | `tests/server/replay-evidence.test.ts` 与 `tests/server/replay.test.ts` 对比六阶段同文原话、代发、过麦和实际票型。插入转场，重载与释放后再读含旧格式和来源存疑的快照，核对序号、证据及无虚构动机 | integration | proposed: CR-032 | Must |
| 21 | `tests/server/replay.test.ts` 取私密降级前、当时与之后三个截面，比较有权席、无权席、普通观战和终局授权。旧记录误标公开与未知权限不越权，私密审计不得随无权视角返回 | security + integration | proposed: CR-032 | Must |

**需人工**：SM-2「观察者看完能复述 2 个 AI 的意图」。**手工检查**：找一个没参与开发的人看一局复盘，记录他能复述的 AI 意图数量。

---

## RFC-015: headless 自动对局

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2、3 | `tests/server/selfplay.test.ts`：假 LLM 下跑 3 局，断言退出码 0、种子为 `seed+N`、输出含 `summary.json` 与每局事件流 | integration | existing: tests/server/selfplay.test.ts + tests/meta/selfplay-entry.test.ts | Must |
| 4 | 同上：`summary.json` 含总局数/成功/失败/原因/胜负分布/降级次数/token | integration | existing: tests/server/selfplay.test.ts + tests/meta/selfplay-entry.test.ts | Must |
| 5、6 | 同上：注入必抛错的假客户端，断言其余局仍跑完且失败局单独记录；脚本化玩家产生非法行动时归类为「实现缺陷」 | integration | existing: tests/server/selfplay.test.ts + tests/meta/selfplay-entry.test.ts | Must |
| 7 | 同上：跑 100 局后断言进程内存峰值不随局数线性增长（采样 `process.memoryUsage().heapUsed`） | performance | existing: tests/server/selfplay.test.ts + tests/meta/selfplay-entry.test.ts | Must |
| 8、9 | 同上：命令不再以「未实现」退出；每局事件流 `seq` 连续且 `replay` 通过 | integration | existing: tests/server/selfplay.test.ts + tests/meta/selfplay-entry.test.ts | Must |

**需人工**：SM-1 的真实 100 局。**手工检查**：用真实 API 跑一次 `pnpm selfplay --games=100`，记录成功率与 token 合计（费用估算见 `PRD-REVIEW.md` §2，flash 约 ¥30–80）。

---

## RFC-016: 浏览器兼容与首屏性能

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1、2 | 使用本机 Google Chrome 跑通开局、发言与投票，保留全部界面和语音用例。逐项对比两个命令和显式选择 chromium 的清单。检查项目唯一且使用 chrome 通道，指定已移除或未知的项目须失败 | e2e + meta | existing: tests/e2e/browsers.spec.ts + tests/meta/workflow.test.ts，另见[入口验证](docs/process/TOOLING-TESTS.md) | Should |
| 3 | `tests/e2e/browsers.spec.ts`：注入删掉 `EventSource` 的脚本，断言显示中文提示且不白屏 | e2e | existing: tests/e2e/browsers.spec.ts | Should |
| 4 | 复用 RFC-010 的 `Last-Event-ID` 断言 | integration | existing: tests/server/stream.test.ts | Should |
| 5 | `tests/perf/first-paint.spec.ts`：5 次取中位数断言 ≤2 秒 | performance | existing: tests/perf/first-paint.spec.ts | Should |
| 6、7 | `tests/perf/first-paint.spec.ts`：断言首屏 JS 不含复盘页与流式模块标识；全部产物不含 LLM 调用代码或密钥 | security | existing: tests/perf/first-paint.spec.ts + tests/meta/build.test.ts | Should |
| 8 | `tests/e2e/browsers.spec.ts`：从加载到按钮可点期间网络请求不含 `/api/` 和 `/characters/` | e2e | existing: tests/e2e/browsers.spec.ts | Should |

---

## 4. 需要人工测试的部分（全量清单）

| # | 项目 | 为什么不能自动化 | 谁来做 |
|---|---|---|---|
| M-1 | 人格差异「好不好玩」 | 主观观感 | 开发者，连看 3 局 |
| M-2 | NFR-1 的真实 p95 | 需要真实 API 与网络 | 开发者在 M5 实测并记录 |
| M-3 | 屏幕阅读器听感 | 需要真人用读屏软件 | 开发者，VoiceOver 走一遍 |
| M-4 | SM-2 观察者能否复述 AI 意图 | 需要真实人类观察者 | 找一个未参与开发的人 |
| M-5 | SM-1 的真实 100 局成功率 | 真实 API + 费用 | 开发者在 M7 后执行一次 |
| M-6 | 移动端真机手感 | 模拟器不覆盖真实输入法与键盘弹起 | 开发者，一部真机 |
| M-7 | 三位角色发言转投票的双端截图与昼夜构图（RFC-036） | 人物表情是否清晰、视线先落到谁、同一房间能否辨认要看实际画面 | 开发者并排检查短句、长句、操作态、夜间与缺图，对照几何和键盘结果 |

这些必须在对应 RFC 的 `## Implementation Notes` 中记录结果，否则等于没做。

---

## 5. 覆盖缺口

| 缺口 | 说明 | 处置 |
|---|---|---|
| 旧测试无法证明本次新增目标 | 初版无代码的记录见 §0.1，当前已有测试见 §0.4 | 同一问题先复现，再验证 `proposed` 行，人工未验如实记录 |
| NFR 的量化指标 | NFR-8（首屏）有测试；NFR-1（延迟）只能靠 M-2 人工实测 | 接受，已在 M-2 记录 |
| 成本观测 | 只能靠 M-5 的真实跑 | 接受 |
| 非 Chrome 浏览器和真机 | Chrome 视口模拟不能证明其他浏览器或实体设备兼容 | D67 接受此风险，未实测平台单列。真机手感见 M-6 |

---

## 6. Open Questions

| ID | 问题 | 假设 |
|---|---|---|
| TS-1 | `tests/meta/` 的构建类测试是否进 `pnpm test` | **(assumption)** 进，但用 `describe.skipIf(!process.env.CI)` 之外的条件跳过较慢的 `pnpm build`（本机约 20s） |
| TS-2 | 属性测试是否引入 `fast-check` | **(assumption)** 不引入，用固定种子 + 手写生成器，避免新增依赖（`DOC-2` 要求登记） |
| TS-3 | E2E 是否在提交门禁里 | **(assumption)** 是；`TEST-5` 要求涉及 UI 的改动跑 `pnpm test:e2e` |
| TS-4 | 100 局内存测试的阈值 | **(assumption)** `heapUsed` 峰值不超过首局的 2 倍 |

---

## 7. Open conflicts

| # | 冲突 | 处置 |
|---|---|---|
| T-1 | `RULES TEST-6` 要求「每条 Must 级**用户可见**功能至少一条 Playwright 冒烟」，但 RFC-001/002/003/004/005 没有任何用户可见功能 | 按 RULES 的本意解释：TEST-6 从 RFC-012（首个用户可见功能）起生效。已在 RFC-001 的 §4 与本文件 §2 注明 |
| T-2 | `FEATURES F2` 的 AC 曾要求「10000 步内必达终局」，而 RUL-10 已移除平局兜底 | 已由 `CHANGE-REQUEST-002` 解决：终止性由「解药唯一 + 死亡单调累积」保证；测试改为断言 `replay` 一致与随机输入不挂起，不设固定步数上限 |
| T-3 | `RFC-013` 的 F29/F32 是 Could，但计划里仍给了测试 | 保留：Could 功能一旦实现就必须有验收，若被砍则不执行这些测试行 |
| T-4 | RFC-001 第 1 行要求「依次执行 5 条 `pnpm` 命令」含 `pnpm test` 自己——**在本测试里跑完整 `pnpm test` 会无限递归** | 内层改为 `pnpm exec vitest run --project unit`（`tests/meta/commands.test.ts`）。完整套件的结果由实现会话在 RFC 的 `## Implementation Notes` 里贴原始输出 |
| T-5 | RFC-001 第 12 行要求「用 Playwright 请求 `localhost:5173/api/health` 断言代理生效」，但同一 RFC §4 又要求 `test:e2e` 在无用例时退出 0——两条互斥，且为一条代理规则装浏览器内核不划算 | 代理验证改为 `tests/meta/dev-proxy.test.ts`：起真实 `pnpm dev`，用 HTTP 请求打 `:3000` 与 `:5173`。本阶段不引入 Playwright 浏览器依赖；`test:e2e` 由 `scripts/test-e2e.mjs` 保证零用例时打印 `skipped` 并退出 0 |
| T-6 | `tests/dependency-direction.test.ts` 的路径：RFC-001 §3 写 `tests/`，本文件写 `tests/meta/` | 按 RFC 走（权威顺序 `RULES > RFC > 计划`）：放 `tests/dependency-direction.test.ts`，它属于快的 `unit` project；其余 5 个新增门禁测试按本文件放 `tests/meta/` |
| T-7 | `TS-1` 假设「构建类测试进 `pnpm test` 但跳过较慢的 `pnpm build`」 | 实测 `pnpm build` 在本项目只要约 0.5s（客户端产物 220 kB），**不跳过**：`pnpm test` 全量 57 个用例约 14s，可以接受。若后续变慢再引入跳过条件 |

---

## 变更历史

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-23 | v1.119 | 取消并行批次 `settledAt` 启发式，改为逐席实测 `budgetExpiredAt`；补记上警与狼票同批立即返回 HTTP 408 不可绕过阶段截止（C-465 收口）。 |
| 2026-12-23 | v1.118 | 补记非狼聊提交取时截止、同批真实超时 1ms/5ms 墙钟推进保留快席、快速降级与未拖延超时不得绕过截止及重入流式增量截止约束（C-465、M11）。 |
| 2026-12-23 | v1.117 | 补记狼队已准备席位的跟聊、连续推进及恢复提交在截止点的对照（C-462、C-464）。 |
| 2026-12-23 | v1.116 | 补记狼聊写入中断、在途释放和迟到记账验证（C-462、C-463）。 |
| 2026-12-23 | v1.115 | 补记同局未提交选择的中断恢复、原截止与释放验证（C-461）。 |
| 2026-12-23 | v1.114 | 同局恢复时区分开场与跟聊。逐阶段比对批量模型对局与普通编排的故障后行动（C-456、C-460）。 |
| 2026-12-23 | v1.113 | 逐席核对中断后读到的消息与同版本实发次数、调用前到期和同种子批量对局两条模型路径（C-456、C-457、C-459）。 |
| 2026-12-23 | v1.112 | 狼队模型提示与实际剩余时间一致，覆盖首次有效意见、同轮改选及故障恢复（C-458、C-459）。 |
| 2026-12-23 | v1.111 | 模型狼聊继续补验最终请求期间的改口、重入与截止处理（C-456、C-457）。 |
| 2026-12-23 | v1.110 | RFC-006 狼聊回归对照 RFC-018、019 的准备、当夜消息、重入与最终意见约束（C-453 至 C-455）。 |
| 2026-12-23 | v1.109 | RFC-006 补齐并发计时、拒绝后补位、理由留存、生产胜利条件和错误反馈的回归对照（C-448 至 C-452）。 |
| 2026-12-23 | v1.108 | RFC-006 补齐请求与改选计数、流式中断、错误分类、阶段剩余时限、可得用量与释放的实跑文件。 |
| 2026-12-23 | v1.107 | RFC-007、013 联合验证旧判断归属、夜间拒绝、遗言与开枪及移徽之间的真相权限。 |
| 2026-12-23 | v1.106 | RFC-007 复评补充旧来源和判断、混合文本长度、独立全文比较、狼票完整集合及夜间查询与计时权限。 |
| 2026-12-23 | v1.105 | RFC-007 补齐九席属性、跳过夜间行动、代发、实际模型请求和故障隔离回归。核对 21 行的测试路径。 |
| 2026-12-23 | v1.104 | CR-032 同步代发来源、私密范围、重试与脱敏归因。新增 11 条验收和计划行，其余回归并入原行。 |
| 2026-12-23 | v1.103 | RFC-036 首轮复验覆盖短屏读原话、待行动提示、身份卡下的键盘操作和直接确认按钮。 |
| 2026-12-23 | v1.102 | RFC-036 回填发言交接样板、九席、手账、入座、夜间与整局测试位置。 |
| 2026-12-23 | v1.101 | RFC-035 AC-5、6 增加提交以前的读取中断、跨请求重试及真实释放的请求次数检查。 |
| 2026-12-23 | v1.100 | RFC-035 AC-6 增加服务端收到迟到动作时的截止判断和结算对照。 |
| 2026-12-23 | v1.99 | RFC-035 补充弃权冲突后的连续操作、狼队暂选与归零前后的客户端验证。 |
| 2026-12-23 | v1.98 | CR-031 统一 Chrome 自动验收，保留原有桌面、手机和语音场景。 |
| 2026-12-23 | v1.97 | RFC-035 回填九项交接、票据、读取与连续操作的验证入口，区分狼队并行和白天放票。 |
| 2026-12-23 | v1.96 | RFC-032 在狼聊播报和折叠记录时加入断线同步，验证身份、正文和焦点（AC-2、5、8）。 |
| 2026-12-23 | v1.95 | RFC-032 验证舞台查原话时的换句、短屏折叠时的身份正文和操作（AC-2、8、9）。 |
| 2026-12-23 | v1.94 | RFC-032 验证查看身份后收放记录与播报中途跳转（AC-2、8、9）。 |
| 2026-12-22 | v1.93 | RFC-032 验证滚回台词后再次翻读与收起展开入口（AC-2、8、9）。 |
| 2026-12-22 | v1.92 | RFC-032 验证播报空档的阅读位置与重新回到舞台（AC-2、8、9）。 |
| 2026-12-22 | v1.91 | RFC-032 验证短屏主动滚回舞台和换人时保留阅读位置（AC-2、8、9）。 |
| 2026-12-22 | v1.90 | RFC-032 验证跳转中换人播报及主动回到末尾（AC-2、8、9）。 |
| 2026-12-22 | v1.89 | RFC-032 联合验证菜单跳转后原话可读、焦点、折叠和播报队列（AC-2、8、9）。 |
| 2026-12-22 | v1.88 | RFC-032 补充播报按键、口述预览、短句与降级提示、公开发言定位和文件行数检查（AC-2、5、7 至 9、12）。 |
| 2026-12-22 | v1.87 | RFC-012 补同席同文的事件序号、流与投影交接、补位标记与票型跳转检查（AC-23、28、29）。 |
| 2026-12-22 | v1.86 | RFC-012 补连续降级后的完整输入与选择、按钮文字、转屏和结算刷新（AC-1、9 至 12、18、28）。 |
| 2026-12-22 | v1.85 | RFC-012 补小于 540px 的同步、首尾和提交入口。查中段翻页、滚轮、减少动态效果、转屏和交接后的原字、未读数及焦点（AC-9、11、29）。 |
| 2026-12-22 | v1.84 | RFC-012 补短屏同步、身份与新发言的首尾和焦点检查，以及语音交接与真实音频结束后的读请求检查（AC-9、11、20）。 |
| 2026-12-22 | v1.83 | RFC-012 补横屏展开、换频道、最新发言的焦点和正式或流式台词键盘翻读（AC-9、11、20）。 |
| 2026-12-22 | v1.82 | RFC-012 补充矮桌面原话与实时提示、横屏重开与频道切换后的直接阅读（AC-9）。 |
| 2026-12-22 | v1.81 | RFC-012 补横屏狼票与用药、查验、桌面卡片滚动和菜单触控回焦（AC-1、9 至 11、26）。 |
| 2026-12-22 | v1.80 | RFC-012 补首夜身份与菜单实际命中、鼠标转键盘跨回合焦点（AC-9、26）。 |
| 2026-12-22 | v1.79 | RFC-032 新增查阅身份、短屏思考与长发言、频道切换及减少动态效果时的公开事件定位（AC-2 至 5、8、9）。 |
| 2026-12-22 | v1.78 | RFC-012 补动态移除菜单控件、狼聊与遗言跨操作焦点、投票即时点击（AC-11、26）。 |
| 2026-12-22 | v1.77 | RFC-012 AC-11 至 13 补跨焦点按键、单行表单、本人确认回执与可见文字对比度检查。 |
| 2026-12-22 | v1.76 | RFC-032 AC-2、3 补充字号不变时的短屏读首尾、折叠恢复、长发言、确认区、重绘、连续定位和菜单自然落点。 |
| 2026-12-22 | v1.75 | RFC-012 AC-2、3、11 补齐词表与释义全文、回车和空格移焦、原生点击、提交回执和松键后主动操作。 |
| 2026-12-22 | v1.74 | RFC-037 AC-4、5、7、8 核对回顾卡作者、三引擎的抽屉连击与回车、主动重开后的新局显示。 |
| 2026-12-22 | v1.73 | RFC-012 补 AC-2、3、11、26、28，核对手机术语的逐字命中、输入法、跨区长按与连续降级提示。 |
| 2026-12-21 | v1.72 | RFC-037 AC-4、5、7、8 补末条发言配对、同条与跨条署名、主动重选和三引擎抽屉返回路径。 |
| 2026-12-21 | v1.71 | RFC-012 AC-11、24 至 26 补菜单长按、遮罩与触屏连击、松开后主动操作和真相视图回归。 |
| 2026-12-21 | v1.70 | RFC-037 补真实首夜和撕徽样本，三引擎验手机谢幕进入、长原话与理由首行、键盘重看及时间线位置，修正拒绝和转场测试路径。 |
| 2026-12-21 | v1.69 | RFC-012 补齐同批结果、长按、席位状态、两秒播报和三秒宽限，以及原生三引擎核对放逐再查票等回归。 |
| 2026-12-21 | v1.68 | RFC-037 按首轮反例补齐旧日期、同轮投票动机、失配、长文首屏与释放局的验证位置。 |
| 2026-12-21 | v1.67 | RFC-012 补交接、状态可见性及键盘验证，更新拆分后的狼队回归路径。 |
| 2026-12-21 | v1.66 | RFC-037 回填八条验收的日期、署名、唱票权重、动机配对、视角释放和双端返回测试 |
| 2026-12-21 | v1.65 | RFC-026 按第四轮评审补真实路由到界面的跨天回执、自曝拒绝，以及先后收到播报时的过期回合测试 |
| 2026-12-21 | v1.64 | RFC-026 补齐 AC-2 的候选、播报与投票交接回归，补测独立狼队时限和 AC-3 在补听时自曝进入夜晚的路径 |
| 2026-12-21 | v1.63 | CR-030 增列 035 至 037 的 27 项计划和 M-7。修订 012、026、032 验收用例，按现行主编号与表格重算总览。新增用例均待实施 |
| 2026-12-21 | v1.62 | RFC-028 Round 1 阻塞项（B1–B2）与非阻塞项（N1–N8）修复同步：拆出 `tests/client/voice-input-engine.test.ts`（4/4，补齐 M17/M21/递归静态锁），`tests/client/voice-input.test.tsx`（5/5）补齐 M10/M11/M12/M13/M22/M24/超字恢复/同 tick 多段续拼与 `stop()→abort()` 锁；同步 client 36/36（305/305）与 `test:perf` 882ms 实测结果；引用 `RFCS.md` v2.288 |
| 2026-12-21 | v1.61 | RFC-028 实现完成回填：`## RFC-028` 10 条测试行全部改为 `existing`，指向 `tests/client/voice-input.test.tsx`、`tests/client/ux-fixes.test.tsx`、`tests/client/a11y.test.tsx`、`tests/e2e/voice-input.spec.ts` 与既有安全/性能/E2E 回归（client 35/35 303 条、过滤 unit 110/110 1109 条、Chromium 26/26、Firefox 2/2）；引用 `RFCS.md` v2.286 |
| 2026-12-21 | v1.60 | 补齐 `## RFC-028: 玩家语音输入`（10 条 AC / 10 行，全部 `proposed`，测试计划先于实现），总览升至 460 AC / 382 行 / 6 人工（全部 34 个 RFC 齐备）；引用 `RFCS.md` v2.285 |
| 2026-12-21 | v1.59 | RFC-034 Round 1 阻塞项（B1–B3）与非阻塞项（N1–N8）修复同步：`## 3. 总览` 补齐 RFC-032/033/034（合计 450 AC / 372 行 / 6 人工）；`## RFC-034` 更新 B1 悍跳/反水查杀权威口径锁、B2 真实 `seq` 偏移与降级防错配锁、B3 容器 `opacity` 合成对比度与 N3 后代选择器扫描、N1/N2/N5/N6 音效拆步锁、N4 私有字段注入锁与 N7 `rows[1..2]` 锁；同步客户端 34/34（295/295）实测数字；引用 `RFCS.md` v2.283 |
| 2026-12-21 | v1.58 | RFC-034 实现完成回填：`## RFC-034` 12 条测试行全部改为 `existing`，指向 `tests/client/curtain-call.test.tsx`、`tests/client/replay.test.tsx`、`tests/client/expression.test.tsx`、`tests/client/sfx.test.tsx`、`tests/client/a11y.test.tsx`、`tests/client/postmortem*.test.tsx`、`tests/e2e/replay.spec.ts`、`tests/e2e/postmortem.spec.ts` 与 `tests/perf/first-paint.spec.ts`；补记客户端 34/34（292/292）与 Chromium 25/25 / Firefox 2/2 实测结果；引用 `RFCS.md` v2.281 |
| 2026-12-21 | v1.57 | RFC-033 Round 1 阻塞修复回填：`## RFC-033` 14 条测试行同步流式舞台、语义按钮、多步 Tab 回绕、对比度解析与 5s 心跳假时钟；引用 `RFCS.md` v2.279 |
| 2026-12-20 | v1.55 | RFC-032 Round 2 阻塞修复同步：AC-2 补 `.app__main` 与 `.feed__list` 计算样式 `overflowY ∈ ['auto','scroll']` 断言锁死 `B2-scroll`；同步 `client`（27/27，260/260）与 `test:perf`（5 次合计 903ms）实测数字；引用 `RFCS.md` v2.275 |
| 2026-12-20 | v1.54 | RFC-032 Round 1 阻塞修复同步：AC-1 补半透明 `--accent-soft*` 合成对比度与 `--accent-grad` 起止色断言（B1/N2）；AC-2 扩为 360×720 发言+投票两态真实裁剪交集高 > 60px 与滚动偏移锁（B2）；AC-3 补 `bottom <= main.bottom` 与 `elementFromPoint` 命中（N4）；AC-6/AC-8/AC-11 补字数提示、双开 `Escape` 与 `overlays.css` 零硬编码 hex 锁（N1/N2/N3）；引用 `RFCS.md` v2.273 |
| 2026-12-20 | v1.53 | RFC-032 实现完成回填：`## RFC-032` 14 条测试行全部改为 `existing`，指向 `tests/client/a11y.test.tsx`、`tests/client/ux-fixes.test.tsx`、`tests/client/ux-fixes-home.test.tsx`、`tests/e2e/game.spec.ts`、`tests/security/no-hardcoded-terms.test.ts` 与 `tests/perf/first-paint.spec.ts`；引用 `RFCS.md` v2.271 |
| 2026-12-20 | v1.52 | 按 CR-029 新增 `## RFC-032`（14 行）、`## RFC-033`（14 行）、`## RFC-034`（12 行）共 40 条计划测试；引用 PRD v0.18 / FEATURES v1.12 / RFCS v2.270 |
| 2026-12-18 | v1.51 | 按 CR-028 重写 RFC-027 / 029 / 030 / 031 小节的测试行：本地 sidecar / CosyVoice / 20 抽 8 / 人格声线删除，新增删除锁、坏包 503 fail-safe、云端 10 抽 8、内嵌静音 WAV e2e 夹具；AC 410 / 计划行 332 / 人工 6；引用 PRD v0.17 / FEATURES v1.11 / RULES v1.19 |
| 2026-12-18 | v1.50 | 按 CR-027：`VOLC_TTS_VOICE_IDS` 按 `vpack-01`…`vpack-10` 顺序配置 10 条互异非空 Seed 声线；测试用 10 个 `S_TEST_*` fixture 与显式 env 注入，新增缺省 / 9 条 / 11 条 / 空项 / 重复与路由 503 回归锁；RFC-029 / 030 / 031 的测试行同步，AC 数不变（410 / 333 / 8）；引用 PRD v0.16 / FEATURES v1.10 / RULES v1.18 / RFCS v2.266 |
| 2026-12-18 | v1.48 | 按 CR-025 §9 更新：10 条复刻声线 `vpack-01`…`vpack-10` → `S_*` 已填表，云端每局从 10 条池抽 8 条互异（不抽 `vpack-11`…`vpack-20`，不再回退单声线），本地 fallback 仍 20 条抽 8；RFC-029 AC5/AC7 与 RFC-030 AC2/AC7/AC9 的测试行同步，AC 数不变（396 / 319 / 8）；引用 PRD v0.14 / FEATURES v1.8 / RULES v1.17 / RFCS v2.262 |
| 2026-12-17 | v1.47 | 按 CR-025 新增 `## RFC-030`（9 AC / 9 行，先写计划，全部 fake fetch）：Seed TTS 3.0 云端 provider（`X-Api-Key`、JSONL 解析/拼接、`audio/mpeg`、超时/503、缓存、key 隔离、`VOLC_TTS_VOICE_ID` 单声线兜底与未完成声明）；RFC-027 / RFC-029 的本地 sidecar 行改为显式 developer fallback 前提；总览 387/310/8 → 396/319/8；引用 PRD v0.13 / FEATURES v1.7 / RULES v1.16 / RFCS v2.260；**20 条 vpack→Seed 映射未完成、F65 AC2 未验收** |
| 2026-12-17 | v1.46 | RFC-029 实现后回填：14 条 AC 的测试行全部 `existing`（含 AC-10 的真实 CosyVoice 3 人工冒烟，结果见 RFC-029 §11）；转写语言口径按实际源录音改为 Whisper 自动识别（日语，见 RFC-029 §11 / RFCS C-299）；引用 RFCS v2.258 |
| 2026-12-17 | v1.45 | RFC-027 Round 7 收口（C-297 / C-298）：AC2 行回到 A 阶段已实现事实（12 个档案、`voice-<persona>` 接线、玩家自己发言不播）并保持 `existing`；B 的每局抽样等验收只在 RFC-029；RFC-029 前置说明改为 RFC-027 `Implemented`（待复核）；引用 RFCS v2.256 |
| 2026-12-17 | v1.44 | 按 CR-024 重写 RFC-029 小节为内置真人参考音频声线包（14 AC / 14 行 / 1 人工，除既有回归外全部 planned）；新增 voice-pack manifest/导入/抽样/路由/sidecar/隔离计划；RFC-027 AC2 行补新口径指向；总览标题改、合计仍 387 / 310 / 8；引用 PRD v0.12 / FEATURES v1.6 / RULES v1.15 / RFCS v2.254 |
| 2026-12-17 | v1.43 | 新增 RFC-029 小节（14 AC / 14 行，planned，F65 AC4）；补总览此前漏列的 RFC-026 / RFC-027 并加 RFC-029，合计 354 / 276 / 6 → 387 / 310 / 8；RFCS 引用 v2.253 |
| 2026-12-17 | v1.42 | RFC-021 Round 1 阻塞修复回填（C-291 ~ C-296）：按现行 19 env / 21 个有时长相位 / 6 个自动相位重写 RFC-021 小节为 10 AC / 10 行（含 9 个 sheriff env、`HOWL_LAST_WORDS_MS`、CR-020 的 RUL-22 / RUL-23 delta 与前端服务端 timer）；总览 5 / 5 → 10 / 10，合计 349 / 271 → 354 / 276 |
| 2026-12-17 | v1.41 | RFC-014 Round 4 阻塞修复回填（C-286）：按更新后的 19 条 AC 重写 RFC-014 小节为 19 行，删除不存在的两个旧计划文件，补 `replay-thoughts` / `replay-i18n` / `sheriff-integration` / `last-words` / `spectator` 的 410 重开锁与 AC-16 `countedVotes` 锁；总览 14 / 6 → 19 / 19，合计 344 / 258 → 349 / 271 |
| 2026-12-17 | v1.40 | RFC-012 Round 8 阻塞修复回填（C-284）：AC-9 删去「可键盘访问」，席位改为只读展示（`disabled` + `aria-label`）；补 1023px 单列的 e2e 计划；AC-19 心跳客户端锁（`turn-status.test.tsx`）写入计划；清理「31 delta」笔误 |
| 2026-12-17 | v1.39 | RFC-012 Round 7 阻塞修复回填（C-280 / C-281）：重写 RFC-012 小节为 29 条现行 AC / 23 行计划，删除 6 个不存在的 `tests/e2e/*.spec.ts`，回填真实文件；补整局入口 / 不双写、服务端计时 100/20/120 秒、TurnGate 客户端接线、VoiceGate / VoiceStage、狼聊 / 自由投票 / 警长 / 遗言 / 结果弹窗 / GameMenu 焦点 / RUL-22 / UI-5 的 delta 行；AC-9 改为 1100×800 两栏 + 菜单内席位面板；总览 15 / 8 → 29 / 23，合计 330 / 243 → 344 / 258 |
| 2026-12-17 | v1.38 | RFC-011 Round 11 阻塞修复回填（C-275）：按现行 AC 重写 RFC-011 小节——14→17 条 AC、7→13 行计划；回填真实文件（`channel-fulfillment` / `turn-gate` / `speech` / `phase-timer` / `sheriff-integration` 等），删除不存在的 `tests/client/id-card.test.tsx` / `speech-input.test.tsx` / `tests/server/inject/current-speech.test.ts` / `tests/meta/dependency-direction.test.ts` 计划；120 秒、`InputPrompt.kind`、RFC-018 / 022 / 024 相位、`TurnGate` / `VoiceGate`、7 条兑现与 `/timer` 同口径；总览 14 / 7 → 17 / 13，并按逐节合计校正 330 / 243 |
| 2026-12-17 | v1.37 | RFC-010 Round 12 阻塞修复回填（C-268 ~ C-272）：RFC-010 小节删掉不存在的 `stream.spec.ts` / `sse.test.ts` / `replay-degrade.test.ts`，8 行计划全部指向实际文件；新增生产 token 流式回归锁（`tests/server/orchestrator-streaming.test.ts`）、`SHERIFF_SPEECH` / `LAST_WORDS` 的 committed `done`、30 秒总预算 / `TIMEOUT` 不重试、短句降级 + `degraded` SSE + `consecutive → markUnstable` 的计划行；汇总 12 / 7 → 12 / 8 |
| 2026-12-17 | v1.36 | RFC-006 Round 5 阻塞修复回填（C-266）：RFC-006 小节按现行 LLM 决策契约重写——AC 1–14 的 Test 列回填实际文件，新增 AC-15 ~ 22 的 8 行 delta 计划（19 action `DecisionSchema` / `direction`、`kill → WOLF_VOTE`、`ready`、6 个 sheriff action、vote / abstain 分派、6 个发言相位、shoot 无 target / expose 9 相位、prompt 的 sheriff / speech / lastWords / pending 提示）；汇总表 14 / 8 → 22 / 16 |
| 2026-12-17 | v1.35 | RFC-007 Round 4 阻塞修复回填（C-263）：RFC-007 小节按现行投影契约重写——旧 AC-1 ~ 16 / C-28 留档不重查，新增 AC-17 ~ 23 的 7 行 delta 计划（警长公开视图 / 首夜死讯不泄露 / sheriff `legalTargets` / 狼队投票可见性 / `lastWords` / `SpeechContext` 5 相位全字段 / `PendingDecision` 全集与缺省口径）；汇总表 16 / 10 → 23 / 17 |
| 2026-12-17 | v1.34 | RFC-005 Round 3 阻塞修复回填（C-261）：RFC-005 小节按现行 RUL-14 / RUL-4 / RFC-018 / 020 / 022 重写为 16 条 AC、11 行计划（多条 `WOLF_CHAT` / `WOLF_READY` / `EMPTY_WOLF_CHAT` / 9 个可自曝相位 / 自曝立即出局 + `GAME_ENDED` / 竞选自曝 / 警长移交 / `DAY_PK_SPEECH`）；汇总表 14 → 16、7 → 11 |
| 2026-12-17 | v1.33 | RFC-004 Round 5 阻塞修复回填（C-259）：RFC-004 计划行同步现行 27 / 18 / 39 与 CR-014 / 016 / 018——无警长回退的 AC-1、PK（`DAY_PK_SPEECH` → `DAY_VOTE_RUNOFF`）、1.5 票 / `countedVotes` / `sheriffSeat`、警长定序 / 归票 / 移交、`DAY_LAST_WORDS` 各补一行；交叉引用 RFC-020 / 022 / 024 小节 |
| 2026-12-17 | v1.32 | RFC-002 Round 5 阻塞修复回填：AC-1 改为 18 种 action（`SAMPLE_ACTIONS_BY_TYPE` 编译期穷举，补 8 种）；AC-9 phase 数 14 → 27；基线 unit+client 120 files / 1173 tests + meta 7 / 35 |
| 2026-12-16 | v1.30 | RFC-022 Round 1 阻塞修复回填：AC7 补 hunter 枪杀后定序基准锁；AC13 补首夜被毒狼竞选期自曝不重复 `PLAYER_DIED` 锁；AC14 补 9 个 `HOWL_*_MS` 可配置 / 非法值测试；AC15 补 AI 上警 / 退水 `AI_THOUGHT` 集成锁 |
| 2026-12-16 | v1.29 | RFC-020 Round 1 B1 回填：AC5 补 `runGame` 永久集成锁（seed 15 / 玩家 2 号 / runoff [2,3]；PK 的 `input.read(kind='speech')`、玩家席不调用 `decide`、重投 `kind='vote'`）；`isPlayerPhase` 相位清单补 `DAY_PK_SPEECH` |
| 2026-12-16 | v1.28 | RFC-019 Round 1 修复回填：AC3 真 `confirmed:false` 计票过滤；AC4 普通轮/重投 P-TIMEOUT 自动确认；AC5 平票重投继承并列者未确认选择；AC6 App 选择→改选→确认 `confirmed:true` 与玩家确认后不再询问；AC7 脚本局 5 秒准备（C-248，RFC-018 同步）；AC8 同文不重复、每 AI 每夜 3 条（开场计入） |
| 2026-11-18 | v1.19 | RFC-007 Round 1 评审回填：C-28 / 1000 属性 / AC-4 / AC-5 / AC-6 / AC-7 / AC-15 等计划行并非 `existing`；C-28 仍 Open，阻塞 RFC-007。详见 `reviews/REVIEW-RFC-007.md` |
| 2026-11-19 | v1.20 | RFC-008 多轮修复后回填：测试文件拆分（strengthen / release-and-entry / finished-game）；基线 498 → 500 |
| 2026-11-19 | v1.19 | RFC-008 实现后回填：16 条 AC 全部 `existing`；基线 458 → 477 |
| 2026-11-18 | v1.18 | RFC-007 实现后回填：16 条 AC 全部 `existing`（`tests/server/project` + `tests/server/inject`）；基线 369 → 389 |
| 2026-11-18 | v1.17 | RFC-005 实现后回填：14 条 AC 全部 `existing`；基线 342 → 366 |
| 2026-11-18 | v1.16 | RFC-004 Round 2 回填：补 AC-4b 行（C-31 的第二条路径）、同步版本引用 |
| 2026-11-18 | v1.15 | RFC-004 Round 1 回填：C-31 / B2 / 三条不设防测试补齐；基线 337 → 342 |
| 2026-11-18 | v1.14 | RFC-004 实现后回填：16 条 AC 全部 `existing`；夹具改为 `tests/fixtures/day.ts`（无 `scripted-game.ts`）；基线用例数 309 → 337 |
| 2026-11-18 | v1.13 | RFC-003 Round 4 回填（C-30 / 测试缺口）：基线用例数 307 → 309；AC-2 的证据归属改为「`events.test.ts` 真实事件」 |
| 2026-11-18 | v1.12 | RFC-003 Round 3 修复后回填：C-27 落榜为 RUL-12（wolf 胜）并补真实路径用例；基线用例数 295 → 307 |
| 2026-11-18 | v1.11 | RFC-003 Round 3 评审回填：C-23 的公开白名单补合法的 `HUNTER_SHOOT`；RFC-003 加 **C-27**（同时满足两阵营胜利条件）计划行，RFC-007 加 **C-28**（投影的夜间相位 / 死亡泄漏）计划行；引用 `RFCS.md` v2.22 |
| 2026-11-18 | v1.10 | RFC-003 Round 2 修复后回填：RUL-11 落榜、C-26 死亡顺序、hunter 真实路径可见性、PAYLOAD_SCHEMAS 完整性；基线用例数 291 → 295 |
| 2026-11-18 | v1.9 | RFC-003 Round 1 修复后回填：新增三行（C-23 / C-24 / B3）；基线用例数 270 → 291 |
| 2026-11-18 | v1.8 | RFC-003 实现后回填：16 行 + 查询一行全部 `existing`；AC-8 / AC-16 措辞按 RFC-002 §2.3 修正；基线用例数 209 → 270 |
| 2026-11-18 | v1.7 | RFC-002 Round 3 评审同步：基线用例数 206 → 209；AC-13 行补递归扫描与接线可注入；`RFCS.md` 引用更新为 v2.16 |
| 2026-11-17 | v1.6 | RFC-002 Round 1/2 评审修复后回填：基线用例数 186 → 206；AC-13 的扫描改为递归且接线可注入；补 `tests/helpers/source-scan.ts` 一行 |
| 2026-11-17 | v1.5 | RFC-002 实现后回填：10 行全部 `existing`，文件数从计划的 10 改为实际 12（覆盖率门禁移入 `tests/meta/`）；基线用例数 87 → 186 |
| 2026-11-17 | v1.4 | RFC-001 Round 4 后同步：用例数 86 → 87，`RFCS.md` 引用由 v2.7 更新为 v2.10（C-20） |
| 2026-11-17 | v1.3 | RFC-001 Round 2 修复后回填：`contracts.test.ts` 拆成 domain / actions / events 三个文件；补 B3（`EventEnvelope` 夹具）、N1（五个严格开关）、N2（构建前清 `dist`）、N3（`EFFECT_SOURCES` / `SELF_VISIBILITY_PREFIX`）与 CR-003 一行 |
| 2026-11-17 | v1.1 | RFC-001 实现后按实际落地的测试回填：新增 T-4（自递归）、T-5（代理改用 HTTP）、T-6（路径按 RFC）、T-7（构建测试不跳过）；RFC-001 小节的实际用例数以 `RFCs/RFC-001-*.md` §8.5 为准 |
| 2026-11-17 | v1.0 | 初次生成：16 个 RFC 小节、222 条验收标准的逐条落表、126 条计划测试、6 项人工检查 |

## RFC-017: 狼队投票决定刀谁

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/engine/wolf-vote.test.ts`：三票 2:1 → `WOLF_KILL_CHOSEN` 与相位推进 | unit | existing | Must |
| 2 | 同上：三票各不同 → `WOLF_VOTE_REVEALED.tied` 非空、进入 `NIGHT_WOLF_RUNOFF` | unit | existing | Must |
| 3 | 同上：重投投并列者以外 → `INVALID_RUNOFF_TARGET`，相位不变 | unit | existing | Must |
| 4 | 同上：重投僵持 → 取最小席位，对局继续 | unit | existing | Must |
| 5 | 同上：未确认可改、确认锁定；`WOLF_VOTE_LOCKED` / `NO_WOLF_VOTE` / `WOLF_KILL_WOLF` / `NOT_YOUR_TURN`；未确认票不计票 | unit | existing | Must |
| 6 | `tests/engine/wolf-vote.test.ts` + `tests/server/wolf-vote-visibility.test.ts`：票型事件仅狼可见（含 `WOLF_VOTE_CONFIRMED` 的狼 / 民 / 死者投影矩阵） | unit + integration | existing | Must |
| 7 | `tests/server/wolf-chat-room.test.ts`：玩家是狼时随时选择/确认；等待开始后才提交的未确认票，超时自动确认当前选择（普通轮 / 重投） | integration | existing | Must |
| 8 | `tests/client/wolf-vote.test.tsx`：投票界面显示实时票型并区分未确认/已确认；重投只有并列者；投完显示等待态 | unit(jsdom) | existing | Must |
| 10 | `tests/server/llm/to-action.test.ts`：`kill` 在 `NIGHT_WOLVES` 与 `NIGHT_WOLF_RUNOFF` 都翻译成 `WOLF_VOTE` | unit | existing | Must |
| 11 | `tests/server/orchestrator.test.ts`：LLM 形状的决策在重投也能推进，不停住 | integration | existing | Must |
| 9 | `tests/engine/wolf-vote.test.ts`：旧 `WOLF_KILL` 仍能推进（兼容） | unit | existing | Should |
| 12 | `tests/client/shoot.test.tsx`：存活狼白天有自曝入口、两步确认后提交；非狼没有 | unit(jsdom) | existing | Must |
| 13 | `tests/server/replay.test.ts`：复盘时间线包含狼队票与唱票 | unit | existing | Must |
| 14 | `tests/server/truth.test.ts`：真相视图的 `wolfVotes` 含每夜票型 | unit | existing | Must |
| 15 | `tests/server/llm/prompts.test.ts`：提示词渲染狼队票与唱票 | unit | existing | Must |

**已知时序偏离**：本小节与实现同批落地（先代码后计划），违反 RULES 硬规则 3；
记录在 `CHANGE-REQUEST-011` §8 与 `RFCs/RFC-017` §8。

## RFC-018: 狼队夜间讨论改为限时聊天室

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/engine/wolf-chat.test.ts`：同一狼连发两条，相位仍为 NIGHT_WOLF_CHAT | unit | existing | Must |
| 2 | 同上：部分狼准备不推进；全员准备 → NIGHT_WOLVES | unit | existing | Must |
| 3 | `tests/server/wolf-chat-room.test.ts`：短时限下自动准备并推进。`tests/server/orchestrator-wolf-ready.test.ts` 从第 1、8 席对照路由唤醒和 100 秒到期只补未准备者。核对剩 37 毫秒的输入等待、最终请求与 20 秒截止同刻、最后 1 毫秒只发出一席的请求 | integration | existing | Must |
| 4 | `tests/client/wolf-chat.test.tsx`：倒计时、`已准备 x/y`、30 秒前按钮禁用 | unit(jsdom) | existing | Must |
| 5 | 同上：30 秒前不可点；App 脚本局传 5（C-248，`HOWL_WOLF_READY_MS=0` 仅 e2e 压时） | unit(jsdom) | existing | Must |
| 6 | `tests/engine/wolf-vote.test.ts` + `tests/server/wolf-chat-room.test.ts`：弃权票不计；全员弃权不产生刀口 | unit | existing | Must |
| 7 | `tests/engine/wolf-vote.test.ts`：重投阶段弃权被拒 | unit | existing | Must |
| 8 | `tests/server/wolf-chat-room.test.ts`：AI 在讨论阶段能推进/回应（脚本路径）。`tests/server/llm/wolf-chat-decisions.test.ts` 比较两名队友开场中及结束后收到的消息，`tests/server/orchestrator-wolf-ready.test.ts` 对照前夜玩家是否说过话。补验玩家在最后一名队友决定时改口并准备、已发开场后恢复本夜未读消息。用 `tests/server/llm/wolf-first-opinion.test.ts` 对照玩家与模型开场、前夜同文、逐席失败和全员故障时的合法补位与私密记录 | integration | existing | Must |

## RFC-019: 狼队自由投票与确认

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/engine/wolf-vote.test.ts`：未确认可改；`tests/server/wolf-vote-visibility.test.ts`：未确认 / 已确认事件仅狼可见（真实 step 投影矩阵） | unit | existing | Must |
| 2 | 同上：确认后锁定，再改被拒；`WOLF_VOTE_CONFIRMED` 仅狼可见 | unit | existing | Must |
| 3 | `tests/engine/wolf-vote.test.ts`：`confirmed:false` 的未确认票不计票，全员确认才结算 | unit | existing | Must |
| 4 | `tests/server/wolf-chat-room.test.ts`：到点自动确认当前选择（普通轮 / 重投，含等待开始后才写入的选择；P-TIMEOUT） | integration | existing | Must |
| 5 | `tests/engine/wolf-vote.test.ts`：重投不能弃权；平票继承并列者的未确认选择（`confirmed:false`、可改），确认后才计票 | unit | existing | Must |
| 6 | `tests/client/wolf-vote.test.tsx`：`pending:null` 且 `wolfVoteOpen` 时点选发 `WOLF_VOTE`；选目标 → 改选 → 确认提交 `confirmed:true` → 确认后不再询问；`tests/server/orchestrator.test.ts`：玩家确认后同一投票阶段不再被询问 | unit(jsdom) + integration | existing | Must |
| 7 | `tests/client/wolf-chat.test.tsx` + `tests/server/game-loop.test.ts`：脚本局准备门槛 5 秒（`HOWL_WOLF_READY_MS` 可压时）；脚本狼随机选择并确认 | unit(jsdom) + integration | existing | Must |
| 8 | `tests/server/wolf-chat-room.test.ts`：固定 `decide` 返回同文不重复；每句不同时每 AI 每夜最多 3 条（开场计入，玩家发言不能绕过）。`tests/server/llm/wolf-chat-decisions.test.ts` 覆盖真人参聊和全 AI 狼队的最终意见、恢复、同文和三条上限，保留主动准备和实际理由 | integration | existing | Must |

## RFC-020: 放逐平票的 PK 发言

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/engine/vote.test.ts`：平票进入 DAY_PK_SPEECH | unit | existing | Must |
| 2 | 同上：非并列者发言被拒 | unit | existing | Must |
| 3 | 同上：并列者各说完后进入 DAY_VOTE_RUNOFF | unit | existing | Must |
| 4 | 同上：重投仍平票则入夜 | unit | existing | Must |
| 5 | `tests/server/orchestrator.test.ts`：平票夹具 → `runGame` 在 `DAY_PK_SPEECH` 对并列玩家 `input.read(kind='speech')`，玩家席不走 `decide`，随后 `DAY_VOTE_RUNOFF` `input.read(kind='vote')` | integration | existing | Must |

## RFC-021: 可配置的阶段倒计时

> v1.42 回填：按现行 19 个 env / 21 个有时长的相位 / 6 个自动相位重写，并补 RFC-022、RFC-024 与 CR-020 的 delta；旧 5 条 AC 计划留档不重查。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/server/phase-timer.test.ts`：「默认值全部是原来的两倍」19 个字段、21 个有时长相位的默认上限、6 个自动 / 终局相位 `phaseTimer === null` | unit | existing | Must |
| 2 | `tests/server/phase-timer.test.ts`：9 个原 env 的 table-driven 正向 / 非法值（含 `HOWL_SEER_MS`、`HOWL_DAY_VOTE_MS`）、`NIGHT_WOLF_RUNOFF` / `DAY_HUNTER_SHOOT` 复用；`tests/server/game-loop.test.ts`：`HOWL_DAY_SPEECH_MS=37000` → `input.read({ timeoutMs: 37000 })` | unit + integration | existing | Must |
| 3 | `tests/server/phase-timer.test.ts`：自动相位清单含 `DAY_SHERIFF_RESULT`；21 + 6 个相位与 `PHASES` 全量分区 | unit | existing | Must |
| 4 | `tests/server/phase-timer.test.ts`：第一夜 / 第二夜起点、`DAY_PK_SPEECH` 只读 `HOWL_PK_SPEECH_MS`（37s vs 30s）、`DAY_VOTE_RUNOFF` 只读 `HOWL_DAY_VOTE_RUNOFF_MS`（37s vs 30s）、PK 两位发言人各自重置（17 → 32）、白天 / 遗言 / 警长竞选发言逐发言人重置 | unit | existing | Must |
| 5 | `tests/server/startup.test.ts`：真实启动入口在 `HOWL_DAY_SPEECH_MS=abc` / `HOWL_SEER_MS=0` / `HOWL_SHERIFF_SIGNUP_MS=-5` 时监听前非零退出并指出变量名 | integration | existing | Must |
| 6 | `tests/server/phase-timer.test.ts`「RFC-022 · 警长相位倒计时可配置」：9 个 sheriff env 默认 / 正向 / 非法值；自动相位清单覆盖 `DAY_SHERIFF_RESULT === null` | unit | existing | Must |
| 7 | `tests/server/phase-timer.test.ts`：「单个环境变量会同时改变倒计时上限」`HOWL_LAST_WORDS_MS`、「非法值明确报错」、「遗言按…重新计时」 | unit | existing | Must |
| 8 | `tests/server/playtest-regressions.test.ts`「CR-020 · 限时阶段到点必须结算」（白天投票 AI 永不返回 → 合法默认票）；`tests/server/timeout-action.test.ts`：`timeoutActionFor` 8 个旧相位 + sheriff 默认 + 重投缺候选不猜 | unit + integration | existing | Must |
| 9 | `tests/server/turn-gate.test.ts`：未 ready 的 `/timer` 与主视图返回整轮 120，ready 后按 env override 从门闸放行点起算 37 并带同一 `startedAt`；既有 ready → 120 用例 | integration | existing | Must |
| 10 | `tests/client/app.test.tsx`：服务端 `totalSeconds=120 / remainingSeconds=90` 时 status timer 显示 90；`tests/client/wolf-chat.test.tsx`：`currentRemaining=42` 覆盖本地 `chatSeconds=100` | client | existing | Must |

## RFC-022: 完整警长竞选与警徽

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | 首夜结算后、死讯前进入竞选；投影不含首夜死者 | integration | existing | Must |
| 2 | 9 人上警/不上警、警上按座位发言 | engine/integration | existing | Must |
| 3 | 退水者无投票权；只有从未上警者可投 | engine | existing | Must |
| 4 | 平票 PK、二次平票无警长 | engine | existing | Must |
| 5 | 无人上警/全员上警/无有效票 → 无警长 | engine | existing | Must |
| 6 | 1.5 票半票整数计票与票型显示 | engine/unit | existing | Must |
| 7 | 警长定发言起点/方向并最后发言；首夜 hunter 枪杀后按 ≥2 名死者以警长为基准（`tests/engine/sheriff.test.ts`「Round 1 B4」） | engine | existing | Must |
| 8 | 无警长回退 RFC-004 顺序 | engine | existing | Must |
| 9 | 警长夜间死亡：死讯后移交/撕徽再发言 | integration | existing | Must |
| 10 | 警长白天被放逐/被枪：死亡后移交 | integration | existing | Must |
| 11 | 移交只能存活他人；撕徽后无警长 | engine | existing | Must |
| 12 | 首夜死者可竞选；当选后死亡按第 9 条 | engine/integration | existing | Must |
| 13 | 竞选期狼人自曝 → 吞警徽入夜；首夜被毒的狼在竞选期自曝不重复 `PLAYER_DIED`（`tests/engine/sheriff.test.ts`「Round 1 B1」） | engine | existing | Must |
| 14 | 9 个新相位默认 120 秒 + 9 个 `HOWL_*_MS` 覆盖 + `timeoutForPhase` / `phaseTimer` + 非法值抛错（`tests/server/phase-timer.test.ts`「RFC-022 · 警长相位倒计时可配置」）；超时默认动作 | unit | existing | Must |
| 15 | 事件流与复盘记录竞选/票权/移交；AI 上警 / 退水成功决策逐条 `AI_THOUGHT`（`tests/server/sheriff-integration.test.ts`「RFC-022 AC-15 · AI 上警 / 退水决策写入 AI_THOUGHT」） | integration | existing | Must |
| 16 | 脚本与真实模型都能走完整流程，不卡死 | e2e/manual | existing | Must |

> 2026-12-16 Round 1 阻塞修复补锁：AC7 / AC13 / AC14 / AC15 的永久回归锁见上；AC7 的
> 「首夜 hunter 被刀 → 枪杀他人 → 以警长为基准」、AC13 的「首夜被毒的狼竞选期自曝 →
> 不重复 `PLAYER_DIED`」、AC14 的 9 个 `HOWL_*_MS` 可配置/非法值、AC15 的 AI 上警 /
> 退水 `AI_THOUGHT`（`decisionSeq` / `detail`）均由新增用例覆盖。

## RFC-023: 赛后拷问与最大责任投票

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/postmortem.test.tsx`「AC1 · 9 个座位按 1→9 顺序进行，AI 回合不跳号」断言 `questions.seat` 严格为 2→9；`tests/e2e/postmortem.spec.ts` 走开始拷问→提问→AI 回合→投票→感想 | client + e2e | existing | Must |
| 2 | `tests/client/postmortem.test.tsx`「AC2 · 玩家同一回合可连续向多个目标提问，然后才结束回合」两次 `answer` 的 target = [2,3]，且结束后进入投票；「结束我的拷问」提前结束路径也保留 | client | existing | Must |
| 3 | `tests/server/postmortem.test.ts`「AI 一轮最多问 2 个目标（0～2）」三条：0 个为空数组、2 个全保留、3 个只留前 2 个；answer / vote / speech 的身份与模型调用断言；`tests/server/llm/complete-text.test.ts` 锁模型调用配置 | server | existing | Must |
| 4 | `tests/client/postmortem.test.tsx`「AC4 · 9 人各投一票，玩家可以投自己」断言 9 个投票按钮、8 个 AI `vote` 请求座位 2→9 且 candidates = 1→9、总票数 9、玩家票计入；e2e 点自己的对手票走全流程 | client + e2e | existing | Must |
| 5 | `tests/client/postmortem.test.tsx`「AC5 / AC6 · 并列最高票者共同承担并各自发表感想」造 2/3 号 4:4 平票，断言两个 winner 同列且都发 `speech` | client | existing | Must |
| 6 | 同上：并列 AI 的 `speech` 各发一次；「AC6 · 玩家是最大责任人时用输入框发表感想」断言 `最大责任人感想` label 可填并提交、不调模型 | client | existing | Must |
| 7 | `tests/server/postmortem-route.test.ts`「成功调用后 events / snapshot / result 与调用前深度相等」经真实 HTTP 路由注入成功模型响应，前后 `GameRecord` 深度相等 | integration | existing | Must |
| 8 | `tests/server/postmortem-route.test.ts`：未结束 409、不存在 / 别的会话 404、非法 body 400、模型失败脱敏 503 | server/integration | existing | Should |
| 9 | `tests/client/postmortem.test.tsx` B1/B2 五条：最大责任人 `speech` 失败（可见错误 + 重试 + 无 unhandled）、AI `questions` 失败重试、AI `answer` 失败重试、玩家提问失败重试、`vote` 失败重试；`tests/server/llm/complete-text.test.ts` 锁空正文 `INVALID_OUTPUT` 与重试 | client + server | existing | Must |
| 10 | `tests/server/postmortem.test.ts` 捕获提问、回答、投票、感想四类实际请求，在截断边界混合同文、代发、旧记录、伪造标签和默认票。保留原始票型，禁止代发或来源存疑的归责证据，问答与费用路径不变 | integration | proposed: CR-032 | Must |

> 2026-12-16 Round 1 阻塞修复补锁：M1–M5 对应的 AC1 / AC3 / AC4 / AC5 已由 `tests/client/postmortem.test.tsx` 与 `tests/server/postmortem.test.ts` 打红（`+2` 跳号、过滤 AI 票、截断并列 winner、3 目标、去掉自投）。AC2 / AC6 / AC7 / AC8 / AC9 的缺失锁补齐；新增 `tests/server/postmortem-route.test.ts`（AC7 / AC8）、`tests/server/llm/complete-text.test.ts`（AI-2 / AI-3 / AI-7 与空正文重试）、`tests/e2e/postmortem.spec.ts`（F58 冒烟，Playwright route 注入确定性模型响应）。`TEST-STRATEGY.md:611-619` 的 `Exists?` 已与真实测试对齐（AC8 为 existing）。

## RFC-024: 首夜与放逐遗言

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/engine/last-words.test.ts`：首夜单死/多死（刀 + 毒）在死讯与判胜负后进入 DAY_LAST_WORDS；seats 按座位升序、mode=first-night | engine | existing | Must |
| 2 | 同上：首夜猎人被狼刀 → 遗言后 NIGHT_HUNTER_SHOOT；被毒 → 不开枪；同目标毒优先（RUL-11）不开枪 | engine | existing | Must |
| 3 | 同上：遗言结束后的五种去向——自曝、首夜被狼刀出局的 hunter → 开枪、警长死亡（badgeTransferFrom=DAY_LAST_WORDS）、存活警长、无警长 | engine | existing | Must |
| 4 | 同上：放逐先 PLAYER_DIED/判胜负再进 DAY_LAST_WORDS；mode=exile、seats=[lynched] | engine | existing | Must |
| 5 | 同上：放逐猎人 → DAY_HUNTER_SHOOT；放逐警长 → DAY_BADGE_TRANSFER 后入夜；普通放逐 → 入夜 | engine | existing | Must |
| 6 | 同上：第二夜起夜间死亡、枪杀、非首夜毒杀都不产生 LAST_WORDS_* | engine | existing | Must |
| 7 | `tests/server/phase-timer.test.ts`：DAY_LAST_WORDS 默认 120 秒、HOWL_LAST_WORDS_MS 覆盖、逐发言人重置、非法值抛错 | unit | existing | Must |
| 8 | `tests/engine/last-words.test.ts` + `tests/server/last-words.test.ts`：玩家与 AI 的 SPEECH/SPEECH_SKIP 都推进顺序，写入公开事件 | engine/integration | existing | Must |
| 9 | `tests/engine/last-words.test.ts`：LAST_WORDS_* 可 replay，最终状态深度相等；状态可 JSON 序列化 | engine | existing | Must |
| 10 | `tests/client/last-words.test.tsx`：死者轮到遗言时出现「遗言」输入并可提交/跳过；状态条、事件面板显示遗言；席位当前者显示「发表遗言」，已发完遗言的死者显示「已发言」（两名死者依序发言的回归） | client | existing | Must |
| 11 | `tests/engine/last-words.test.ts`：首夜终局与放逐终局都不产生 LAST_WORDS_* | engine | existing | Must |
| 12 | `tests/server/last-words.test.ts` + `tests/server/truth.test.ts`：遗言是公开事件；`LAST_WORDS_STARTED` 只含 `{ day, seats, mode }`，所有观察者的公开投影与 `JSON.stringify(ctx)` 不含 `hunterShotPending` 或等价猎人标记；未发言的死者不能提前打开真相；AI 提示只含公开信息并显示遗言阶段 | integration | existing | Must |

测试数据：首夜用 `sheriffSignupTrace` / `nightTrace` 的真实路径，必要时直接构造 `DAY_LAST_WORDS` 残局；放逐用 `reachDay` + 全票；猎人 / 警长场景用 `stateWithRoles` 或真实竞选。全量旧测试驱动（`fixtures/day.ts`、`selfplay`、e2e API 循环）在遇到 `DAY_LAST_WORDS` 时自动提交 `SPEECH_SKIP`，专门的遗言测试不跳过。

> 2026-12-17 Round 1 B1 / B2 补锁：`tests/client/last-words.test.tsx` 两名首夜死者依序发言后，死去的已发言者显示「已发言」、当前者仍显示「发表遗言」；`tests/engine/last-words.test.ts` 对首夜狼刀 hunter / 放逐 hunter 的 `LAST_WORDS_STARTED` payload 做严格对象断言；`tests/server/last-words.test.ts` 沿真实首夜路径对 9 个观察者的 `publicEvents`、`lastWords` 与 `JSON.stringify(ctx)` 断言无猎人身份标记，并同时锁住遗言后仍进入开枪与毒杀 / 同目标毒优先不开枪。

## RFC-025: 语音播报同步与 Galgame 发言界面

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/server/orchestrator-full.test.ts` + `voice-wait-placement.test.ts`：AI 阶段不等待；voiceGate 调用次数等于 input.read（只拦真人） | server | existing | Must |
| 2 | `tests/server/voice-gate.test.ts`：playing 心跳持续时等待；`played` 后放行 | server | existing | Must |
| 3 | `tests/server/voice-gate.test.ts`：15 秒无心跳自动放行；先静默 16 秒再 wait 也立即超时 | server | existing | Must |
| 4 | `tests/server/phase-timer.test.ts`：startedAtOverride 从放行时刻重新计时；另有 orchestrator gate-before-read 顺序断言 | server | existing | Must |
| 5 | `tests/client/voice-stage.test.tsx`：点击/Enter/空格停当前并播下一条；队列空发 played | client | existing | Must |
| 6 | `tests/client/voice-stage.test.tsx`：无语音能力、`speak()` 抛错、`onerror` 立即 off，并退出舞台 | client | existing | Must |
| 7 | `tests/server/voice-visibility.test.ts`：狼聊只给狼；预言家/女巫私有信息不进入他人语音 | server | existing | Must |
| 8 | `tests/engine/**`：引擎不 import DOM/网络，语音改动不改变引擎测试 | engine | existing | Must |
| 9 | `tests/server/voice-http.test.ts`：voice 接口缺 body、非法 status/seq 400，合法 200，跨会话 404；`/turn` 缺 body 400 | server | existing | Must |
| 10 | `tests/e2e/voice.spec.ts`：假 speechSynthesis 强制点击；waitForMyTurn 期间轮询 voice stage 与输入区互斥，门闸泄漏即 fail | e2e | existing | Must |

测试数据：使用脚本化 decider + 可控 InputChannel 到达真人回合；VoiceGate 用注入时钟/心跳避免真实 15 秒等待；客户端用假 `speechSynthesis`/音频队列，不依赖真实声卡。

> 2026-12-16：F61 玩家语音输入已从 RFC-025 移出，另立 RFC-028；本节只覆盖 F60。

## CR-020: 2026-12-15 体验修复回归计划

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/server/playtest-regressions.test.ts`：路由已接受玩家票而轮询先看到状态变化时，循环必须继续，AI 票提交并产生 `VOTE_REVEALED`；整局走到 `FINISHED` | server | existing | Must |
| 2 | 同上：玩家自曝后循环自动推进到下一夜，直到终局 | server | existing | Must |
| 3 | `tests/server/playtest-regressions.test.ts`：永不返回的 `decide` 到点仍按合法默认动作结算 | server | existing | Must |
| 4 | 倒计时归零显示计票中/结算中与「刷新状态」；不承诺强制重启（产品负责人 2026-12-15 接受现状；无独立计时集成测试） | client | accepted | Should |
| 5 | `tests/server/ai-mode.test.ts` + `tests/e2e/browsers.spec.ts` / `game.spec.ts`：模式卡显示模型名与离线演示、确认后开局、顶栏持续显示 | server + e2e | existing | Must |
| 6 | 不泄露：模式 API 不含 key；真实模型失败不得静默切换脚本 | server | planned | Must |
| 7 | `tests/server/playtest-regressions.test.ts` + `tests/server/llm/prompts.test.ts`：`wolf-vote` 只提示 `kill`；两次被拒后不得用随机脚本目标 | server | existing | Must |
| 8 | `tests/server/playtest-regressions.test.ts`：到点降级产生 `DEGRADED`；truth 的 `degraded` 由事件流生成 | server | existing | Must |
| 9 | `tests/server/turn-gate.test.ts`：阻塞后需 ready 才放行；连续 blocked 超时放行；下个 key 的 ready 不抹掉上一个；刷新不复位 | server | existing | Must |
| 10 | `tests/client/playtest-ui.test.tsx`：投票成功后显示已投给谁的回执，无按钮；`ownDayVote` 按最近唱票判断 | client | existing | Must |
| 11 | `tests/client/playtest-ui.test.tsx`：第 1 天竞选发言标「第 1 天·竞选发言」；上翻不抢滚动并出现「有新发言」；点后回到底部 | client | existing | Must |
| 12 | `tests/server/llm/prompts.test.ts`：普通发言有结论—理由—投票结构与分人格长度预算；真实模型效果需手工复测 | unit + manual | partially | Should |
| 13 | `tests/client/spectator.test.tsx` 已断言死因显为中文；`causeLabel` 覆盖 5 种枚举 | client | existing | Must |
| 14 | `pnpm typecheck && pnpm lint && pnpm test` + 本轮已跑 Chromium e2e；真实模型手工复测列为后续 | 门禁 + 手工 | partially | Must |

## RFC-026: 第二轮体验报告后的修复

> 2026-12-21 · 第四轮返工（C-314 至 C-316）。AC-2、3 用脚本决策逐步推进真实对局（`tests/fixtures/day-vote.ts`）。在 `tests/client/expired-day-vote.test.tsx` 通过实际路由和 App 验证放逐被自曝打断，次日可选、弃权入口可用、确认后仅锁当日新票。确认自曝前已失去资格时不发送，显示原因。已发请求在 HTTP 200 内被拒后仍显示中文提示，旧拒绝不得干扰新成功。补查 `tests/client/api.test.ts`。在 `tests/server/expired-turn.test.ts` 交换播报和等待就绪的先后顺序。自曝或已提交的警下票应使旧等待退出，不读输入也不覆盖后续计时。用 `tests/server/turn-gate.test.ts` 的可控时钟复验暂停与恢复的精确起点。正常等待、真实失联与狼队时限均沿用原测试。

> 2026-12-21 · AC-2 的并行操作回归（C-313）。在 `tests/client/turn-status.test.tsx` 和 `tests/e2e/voice.spec.ts` 持续播放队友语音，狼聊到期仍可选刀口。在 `tests/server/wolf-vote-handoff.test.ts` 保持语音心跳，用可控时钟验证狼票首投和重投仍等阻塞结果关闭，放行后按原截止点结算，白天投票仍等语音。若语音等待中本人已通过路由完成动作，不等旧回合的放行信号，不二次读取输入。沿用 `tests/server/wolf-chat-room.test.ts` 验证超时确认暂选目标。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/playtest-ui.test.tsx`：女巫刀口是自己时无自救按钮、说明不能自救，毒药与不用药仍可用 | client | existing | Must |
| 2 | 3、7 号在前席未投时从真实 GET 取得全部候选，验普通放逐和重投、已投、死亡与非投票期。让语音替身停在最后数条，测试首次绘制、换句空隙及结果叠加。关闭与听完两种顺序、快进、静音和失败后才可选。选中及快进零投票，连按确认仅一票且有回执，首投可单独弃权，重投无弃权，切轮和资格丢失清空过期目标 | server + component + e2e | existing `tests/server/day-vote-visibility.test.ts`、`tests/client/playtest-ui.test.tsx`、`tests/client/app.test.tsx`、`tests/e2e/game.spec.ts`、`tests/e2e/voice.spec.ts`，复用 `tests/e2e/helpers.ts` | Must |
| 3 | 自曝确认前重新抓取最新版本，被拒后刷新仍显示错误。放逐时保持语音积压，确认自曝后收到本人 SELF_EXPOSE、白天结束、进入夜间观战，未代投 | client + e2e | existing `tests/client/shoot.test.tsx`、`tests/e2e/voice.spec.ts` | Must |
| 4 | `tests/client/replay-i18n.test.tsx`：视角无裸英文事件枚举，未知事件中文兜底 | client | existing | Should |
| 5 | 同上：推理角色/方向为中文，「第 N 步」显示为天数/阶段 | client | existing | Should |
| 6 | `tests/server/replay.test.ts`、`tests/client/replay-i18n.test.tsx`、`tests/client/app.test.tsx` 对照新旧记录、代发、默认票和其他动作的主文与展开说明，未知不猜。三次连续最终降级后恢复、刷新、私密混入时计数与提示不泄密 | server + client | proposed: CR-032，沿用降级说明 | Must |
| 7 | `tests/server/llm/prompts.test.ts`：警徽流是验人计划、引用原话、去模板化约束。引用范围遵守 007 的来源判定 | server | proposed: CR-032，原覆盖沿用 existing | Should |
| 8 | `tests/client/voice-stage.test.tsx`：语音播完自动下一条；关闭开关后需手动 | client | existing | Should |
| 9 | `tests/e2e/game.spec.ts`：确认模式后立即显示「正在发牌…」（延迟 GET 制造窗口）；延迟 App chunk 单独验证 `?game=` 首次载入的 main 初始占位，不白屏 | e2e | existing | Should |
| 10 | `tests/client/shoot.test.tsx`：猎人开枪第一次点击只弹确认，确认才提交，取消不提交 | client | existing | Should |
| 11 | `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm test:e2e`；真实模型人工观察 | 门禁 + 手工 | existing | Must |

## RFC-027: AI 发言真人声线与人格语境演绎

> v1.51（按 CR-028 重写，计划先于实现）：本地 CosyVoice sidecar / `audio/wav` / 12 档人格声线已删除，
> 保留云端口径的人格语境演绎、`<audio>` 队列、可见性、回退链。云端口径的 10 抽 8 与请求契约
> 由 `## RFC-029` / `## RFC-030` 验收。8 条 AC / 8 行，全部 `existing`。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/voice-stage.test.tsx` + `tests/client/api.test.ts` + `tests/server/voice-synth-route.test.ts`：voiceAudio 返回 Blob、预取去重；云端配置 200 `audio/mpeg`；`voiceTts` 开关接线 | server + client | existing | Must |
| 2 | `tests/server/voice-seed-tts.test.ts` + `tests/server/voice-pack-selection.test.ts`：10 个 `S_TEST_*` fixture 显式 env 注入；每局 8 个 AI 从 10 条 env 声线抽 8 互异、同局稳定；玩家自己发言不合成不播 | server | existing | Should |
| 3 | `tests/server/voice-direction.test.ts`：同一人格在遗言/夜聊/普通发言得到不同演绎指令；结构化 claim 的查杀/指认会改变指令 | server | existing | Must |
| 4 | `tests/client/voice-stage.test.tsx`：voiceAudio 返回 null 回退浏览器 speech；`NotAllowedError` 保留当前句、点击后重试；`tests/server/voice-synth-route.test.ts`：503 超时/离线；缓存 | client + server | existing | Must |
| 5 | `tests/server/voice-visibility.test.ts` + `tests/server/voice-tts.test.ts`：只可合成当前玩家可见的发言事件；无效 seq/别人的狼聊 404/403；玩家自己的发言被拒 | server | existing | Must |
| 6 | `tests/security/voice-isolation.test.ts`：shared 无 voiceId/声线档案/TTS 配置；AI 决策/prompt 无 voice 引用；client/shared 无 TTS 地址/密钥；`services/voice` 无本地 sidecar/venv/模型、`package.json` 无本地语音脚本、`src` 无旧本地环境变量/单声线兜底；构建扫描见 RFC-030 | security | existing | Must |
| 7 | 既有 `voice-gate.test.ts`、`voice-stage.test.tsx`、`turn-gate.test.ts` 与 e2e 回归全绿 | 回归 | existing | Must |
| 8 | `tests/e2e/voice-tts.spec.ts`：fake 云端 TTS（内嵌静音 WAV 夹具，不读 `services/voice/references`）走「发言 → synthesize → `<audio>` 播放 → 下一条」 | e2e | existing | Should |

## RFC-029: 内置真人参考音频声线包（RFC-027 里程碑 B）

> v1.51（按 CR-028 重写，计划先于实现）：本地 sidecar / CosyVoice / 20 抽 8 已删除；声线包仍是云端 10 条声线的来源与运行时校验对象。14 条 AC / 14 行，全部 `existing`；F65 是 Should，优先级均为 Should。转写语言按源录音实际语言自动识别（这批 20 条是日语；见 RFC-029 §11 与 RFCS C-299），不造中文文本。
>
> CR-027 补：10 个 `S_` 值改由 `.env` 的 `VOLC_TTS_VOICE_IDS`（按 `vpack-01`…`vpack-10` 顺序、恰好 10 个互异非空值）提供；测试用 10 个互异 `S_TEST_*` fixture 并显式 env 注入，配置非法时云端 TTS 不可用并回退浏览器语音。**CR-028 补**：`voiceAssignmentsForGame` 的 `availableIds` 必填，只允许 10 条云端池；`vpack-11`…`vpack-20` 只留作数据，旧 12 档人格声线与本地 fallback 不再存在。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/server/voice-pack.test.ts`：读 `voice-pack/manifest.json` 断言 20 项、`id` 为 `vpack-01`…`vpack-20`、与 §3.1 的源文件一一对应、字段齐全；逐条比 `wavSha256` 与 `voice-pack/wav/<id>.wav` 字节并读 RIFF 头断言 16 kHz / mono / 16-bit；`audio/` 20 个源文件存在且有 git 跟踪；`tests/meta/voice-pack-import.test.ts` 临时目录重跑导入、输出同构 manifest；`audio/`、`voice-pack/` 在 CR-028 清理后仍完整 | unit + integration | existing | Should |
| 2 | `tests/server/voice-pack.test.ts`：20 条 `durationMs` ∈ [5000,30000]，`durationMs=(clipEndMs−clipStartMs)+padEndMs` 且 `0≤clipStartMs<clipEndMs≤sourceDurationMs`；源 >30s 的正好 10 条且最终 ≤30000ms（不变速/变调）；`vpack-20` 为 `0–3560 + padEnd 1440 = 5000`；`tests/meta/voice-pack-import.test.ts` 用合成夹具证明 4.999s / 30.001s 结果使导入 exit≠0、mp3/wav/m4a 按内容均可读、源文件字节不改 | unit + integration | existing | Should |
| 3 | `tests/meta/voice-pack-import.test.ts`：注入 fake ASR 命令，断言它读的是**截取后**的最终 WAV（比较时长/片段哈希），输出 trim 后写 `transcript`；ASR 空/失败 → 非零退出且无 manifest；真实 manifest 20 条 transcript 非空且 1–500 字。`tests/server/voice-seed-tts.test.ts`：云端请求体无 transcript 字段；`tests/security/voice-pack-isolation.test.ts` 静态扫描运行时无 ASR 调用 | integration + security | existing | Should |
| 4 | `tests/server/voice-pack.test.ts`：缺/多一条、坏 id、时长越界、空 transcript、错 `wavSha256`、缺 WAV 分别使 loader 整包不可用（不取子集）；`tests/server/voice-pack-route.test.ts`：坏包时 `buildApp` 仍启动并 `voiceTts=false`、合成 503 不发 fetch、只记一条无路径/转写日志（**不再降级到 `voice-<persona>`**）；有效包走 `vpack-*`；有效包加载后改磁盘不影响已构建实例（一次性只读） | integration | existing | Should |
| 5 | `tests/server/voice-pack-selection.test.ts` + `tests/server/voice-seed-tts.test.ts`：10 个互异 `S_TEST_*` fixture 显式注入 env；`voiceAssignmentsForGame(realPack, state, volcTtsVoicePool(env))` 遍历多个 `gameId` × 座位布局：8 个 `isPlayer=false` 座位各得 1 条 `vpack-*`、8 条互异且都在 `vpack-01`…`vpack-10` 内；映射后 8 个 `S_TEST_*` 互异且等于 fixture；同局稳定、跨局可换；同一 `gameId` 重复调用/重放后相同；同 `gameId` 对调 role / personaId 不改变抽样；`availableIds` 必填，不存在 20 条默认池 | unit | existing | Should |
| 6 | 同文件 + `tests/security/voice-pack-isolation.test.ts`：比较 `GameState` 键集/投影快照/事件类型集合，无新增 voicePack/vpack 映射字段；抽样函数只引 `gameId` 与座位序（不读 role/personaId/AI_THOUGHT）；`src/shared`、`src/client` 无 `voicePack`/`vpack-`/`HOWL_VOICE_PACK_DIR` | unit + security | existing | Should |
| 7 | **云端（CR-028 唯一引擎）**：`tests/server/voice-pack-route.test.ts`：有效包走真实 `buildApp`，对 AI 可见发言 POST `{seq}` → 200 `audio/mpeg`；fake fetch 捕 URL 中映射后的 Seed 声线（该席位抽样 `vpack-*` → env `S_TEST_*`），body text 等于事件文本，`voice_settings.instructions[0]` 与 `voiceDirection` 逐字相同；同席多句/多阶段不变、8 席映射后声线互异；原 403/404/400 不变。缺 key / 声线列表非法 / 坏包 → 503 `TTS_UNAVAILABLE` 且 0 fetch | integration | existing | Should |
| 8 | **旧 12 档与本地 fallback 已删除（CR-028）**：`tests/server/voice-tts.test.ts`：`voiceSynthesisRequest` 第 4 参数缺失/空串 → 400 且不回退人格声线；`tests/security/voice-isolation.test.ts`：`src` 无 `voiceProfileForPersona` / `profiles.ts` / `voice-<persona>`；`voiceAssignmentsForGame` 必填池、无 20 条默认；`vpack-11`…`vpack-20` 永不选中 | unit + security | existing | Should |
| 9 | **本地 TTS 依赖清理**：`tests/security/voice-isolation.test.ts` 断言 `services/voice` 不存在 `server.py` / `mlx_server.py` / `requirements*.txt` / `download_model.py` / `prepare_references.py` / `reference_lookup.py` / `references/` / `.venv*` / `CosyVoice/` / `models/`；README 与 `prepare_voice_pack.py` / `transcribe_voice.py` 保留且仅离线；`package.json` 无 `voice:sidecar` / `voice:sidecar:pytorch` / `voice:references`；e2e 不读 `services/voice/references` | security | existing | Should |
| 10 | **云端声线来源**：`tests/server/voice-pack.test.ts` 锁 `voice-pack/wav/vpack-01.wav`…`vpack-20.wav` 仍为入库数据；`tests/server/voice-seed-tts.test.ts` 锁 `vpack-01`…`vpack-10` 到 env `VOLC_TTS_VOICE_IDS` 的顺序映射；`vpack-11`…`vpack-20` 只作包数据、永不参与运行时抽样；参考音频不上传云端，云端只发文本、解析后的 Seed 声线 ID 与指令 | unit + security | existing | Should |
| 11 | `tests/security/voice-pack-isolation.test.ts`：`src/server/ai/`、prompt 构建与 logger 无 transcript / `vpack-` / `HOWL_VOICE_PACK_DIR` / wav 路径；`tests/meta/build.test.ts` 扫 `dist/client` 无这些串；`src/shared` 无；`app.inject(GET /voice-pack/manifest.json 或 ...wav)` → 404、`app.printRoutes` 无静态包路由；合成响应无 `voiceId` 头 | security | existing | Should |
| 12 | `tests/security/voice-pack-isolation.test.ts` + `tests/server/voice-pack-route.test.ts`：`app.printRoutes` 无 `/api/voice-profiles*` 及新增上传/列表/绑定/删除路由；客户端源码无上传控件、file input 或 consent 文案/字段；服务端无 consent / `vref-` / `data/voice-profiles` 存储分支 | security + integration | existing | Should |
| 13 | **云端失败回退**：`tests/server/voice-synth-route.test.ts` / `voice-pack-route.test.ts`：云端 500 → 503 `TTS_ERROR`、超时 → 503 `TTS_TIMEOUT`、无 key/非法声线列表 → 503 `TTS_UNAVAILABLE`；这些失败路径不改 state/事件/计时；`tests/client/voice-stage.test.tsx` 既有 503 → 浏览器语音 → off 回归；坏包不 500 | integration + client | existing | Should |
| 14 | 既有回归：`tests/server/voice-direction.test.ts`、`voice-tts.test.ts`、`voice-synth-route.test.ts`、`voice-visibility.test.ts`、`tests/client/voice-stage.test.tsx`、`tests/e2e/voice-tts.spec.ts` 全绿；e2e fake 音频改为内嵌静音 WAV；`voiceDirection`、可见性与回退链保持 | regression | existing | Should |

**测试数据与替身**：直接读仓库 `voice-pack/manifest.json` 与 20 个 WAV（真实内置资源）做一致性断言；需要坏包/导入边界时复制到 `mkdtemp` 的临时目录，绝不改仓库资源。导入测试注入 fake ASR 命令，避免加载 Whisper；路由测试用 fake 云端 `fetch` 返回 JSONL，不联网、不读真实 key；e2e 用内嵌 50ms 静音 WAV，不读本地模型样本。**CR-028 后不再有 sidecar 测试、CosyVoice 冒烟、`voice-<persona>` 参考或 20 抽 8。** 前置（实现时点）：RFC-025 为 `Reviewed`；2026-12-18 CR-027 后 RFC-029 / 030 / 031 为 `Spec changed`（待复核），CR-028 本轮实现后 RFC-027 / 029 / 030 / 031 统一 `Implemented`（待复核）。转写语言按实际源录音自动识别（日语，lead 2026-12-17 裁决）。


## RFC-030: 火山引擎 Seed TTS 3.0 云端语音 provider

> v1.51（按 CR-028 重写；计划先于实现）：9 条 AC / 9 行，全部 `existing`；F65 是 Should，优先级均为 Should。全部用 fake fetch / fake `ReadableStream`，不用真实 key、不发网络。云端是唯一 TTS 引擎；`VOLC_TTS_API_KEY` + 合法 `VOLC_TTS_VOICE_IDS` + 声线包成功加载才 `voiceTts=true`。10 条 `vpack`→Seed 3.0 复刻声线已映射；每局从 10 条池抽 8 条互异，不抽 `vpack-11`…`vpack-20`。本地 fallback、单声线兜底与旧本地环境变量已按 CR-028 删除。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/server/voice-tts.test.ts`：`isVoiceTtsConfigured` 只在 `VOLC_TTS_API_KEY` 非空且 `VOLC_TTS_VOICE_IDS` 合法时为 true；缺 key / 缺列表 / 列表非法 → false、`synthesizeVoice` `TTS_UNAVAILABLE` 且 0 fetch；`tests/server/voice-synth-route.test.ts`：云端配置下 `GET /api/games/:id` 的 `voiceTts:true`，无 API key / 配置非法 / 坏包时 `voiceTts:false`、POST 503 且 0 fetch。`resolveTtsProvider` 与本地 provider 分支已删除（无本地 env 可重开） | unit + server | existing | Should |
| 2 | `tests/server/voice-seed-tts.test.ts`：fake fetch 捕 URL `https://voice.cn-beijing.volces.com/api/v3/text-to-speech/<映射后的 S_ 声线>/streaming`（10 个互异 `S_TEST_*` fixture 经显式 env 注入；未映射 voiceId → `TTS_UNAVAILABLE` 且 0 fetch）、`X-Api-Key` = env、`content-type: application/json`；body 严格为 `{text, model_id, voice_settings:{instructions:[instruction]}, output_format:{format:'mp3',sample_rate:24000,bit_rate:64000}, enable_subtitle:false}`；`VOLC_TTS_MODEL` 默认与覆盖；key 不在 URL/body | server | existing | Should |
| 3 | `tests/server/voice-seed-tts.test.ts`：`ReadableStream` 把 JSONL 行拆到多个 chunk（含多字节字符、一次多行）；`ready` + 两个 base64 `audio` + `final` 按序解码拼接；`alignment` 忽略；`contentType === 'audio/mpeg'`；无 final / 空音频 / 坏 JSON / 非法 base64 / `error` 事件 → `TTS_ERROR` | server | existing | Should |
| 4 | 同文件：非 2xx → `TTS_ERROR`、网络错 → `TTS_UNAVAILABLE`、AbortSignal 超时 → `TTS_TIMEOUT`（`timeoutMs` 注入）；`tests/server/voice-synth-route.test.ts`：云端路由 200 `audio/mpeg`，超时/错误 → 503 `TTS_*`；既有 `tests/client/voice-stage.test.tsx` 503 → 浏览器语音 → off 回归；失败不改 state/事件/计时 | server + client | existing | Should |
| 5 | 同文件：同 model/voice/instruction/text 第二次命中 `createVoiceTtsCache()` 不再 fetch；改 instruction / text 重新 fetch；失败不缓存；缓存仍最多 64 条；CR-028 后仅云端缓存键 | server | existing | Should |
| 6 | `tests/server/voice-seed-tts.test.ts`：`JSON.stringify(result)` / `result.message` 不含 key，`console.*` spy 未被调用，非 2xx 不回传 body；`tests/security/voice-isolation.test.ts`：`src/shared` / `src/client` 无 TTS 配置与 volces 域名；`tests/meta/build.test.ts`：`dist/client` 扫描无 `VOLC_TTS_API_KEY` / `voice.cn-beijing.volces.com`（本轮跑 meta） | server + security | existing | Should |
| 7 | `tests/server/voice-seed-tts.test.ts`：`volcTtsVoiceConfig` / `volcTtsVoiceMap(env)` 按 `vpack-01`…`vpack-10` 顺序映射 10 个 `S_TEST_*`、trim 去空白；缺省 → `missing`、只有 9 条或 11 条 → `count`、含空项 → `empty`、重复 → `duplicate`（map/pool 为 null）；`resolveSeedTtsVoiceId` 只用 env map，未映射（含 `vpack-11`…`vpack-20`）→ undefined；无 key/map 非法时 `isVoiceTtsConfigured=false`、`synthesizeVoice` 返回 `TTS_UNAVAILABLE` 且不发 fetch；多个 `gameId`：`voiceAssignmentsForGame(pack, state, volcTtsVoicePool(env))` 8 席互异、都属于 10 条、映射后 8 个 `S_TEST_*` 声线互异且等于 fixture 值、同局稳定（克隆/重放一致）、跨局可换；`tests/server/voice-synth-route.test.ts` / `voice-postmortem-route.test.ts` / `voice-pack-route.test.ts`：真实云端路由 8 席请求 URL 是 8 个互异映射声线且路由确实用 10 条池；缺省/格式错/重复 → 503 `TTS_UNAVAILABLE` 且不发 fetch、`voiceTts=false` | server | existing | Should |
| 8 | **本地 TTS 已删除（CR-028）**：`tests/security/voice-isolation.test.ts` 断言 `services/voice` 无 sidecar/venv/模型/requirements/references，只剩 README + 两个维护离线声线包的 Python 工具；`package.json` 无 `voice:sidecar` / `voice:sidecar:pytorch` / `voice:references`；`src` 不认旧本地 provider 环境变量、无 `synthesizeLocalVoice` / `resolveTtsProvider` / `audio/wav`；e2e 用内嵌静音 WAV；`tests/server/voice-tts.test.ts` 无旧本地测试，`isVoiceTtsConfigured` 仅由 key+10 ids 决定 | security + server | existing | Should |
| 9 | 文档/状态核对：`python3 .dsh/skills/manage-changes/scripts/trace-check.py .`（0 FAIL）；PRD v0.17 / FEATURES v1.11 / RULES v1.19 / RFC-027 / RFC-029 / RFC-030 / RFC-031 / RFCS / TEST-STRATEGY v1.51 写同一「云端唯一 TTS、无 key/非法配置 503 回退浏览器、保留声线包」口径；RFC-027 / 029 / 030 / 031 按 CR-028 `Implemented`（待复核）；`reviews/` 无修改 | docs | existing | Should |

**测试数据与替身**：全部用 fake `fetchImpl` 或 `globalThis.fetch` stub 返回 `Response`（`ReadableStream` 分块 JSONL）；`afterEach` 还原 `vi.stubEnv` / `vi.stubGlobal`，绝不读取真实 `VOLC_TTS_API_KEY`、不发网络。用来锁定 `X-Api-Key`、body 与字节拼接的字符串都是测试专用假值（如 `test-key-…`），不得来自 `.env`；CR-027 起声线映射只用 10 个互异 `S_TEST_*` fixture 并显式注入 env。前置（实现时点）：RFC-025 / RFC-027 / RFC-029 均已 `Implemented`（CR-025 后待 reviewer）；本轮不启动独立评审、不改 `reviews/`。2026-12-18 CR-027 后 RFC-029 / 030 / 031 为 `Spec changed`（待复核）；CR-028 本轮实现后 RFC-027 / 029 / 030 / 031 → `Implemented`（待复核）。


## RFC-031: 赛后拷问沿用云端克隆声线

> v1.49（按 CR-026 新增；计划先于实现写入）：14 条 AC / 14 行，全部 `existing`；F58 为 Must、F65 为 Should。默认云端走 Seed TTS 3.0 的同一局同席映射；全部用 fake fetch / fake Audio / fake speechSynthesis，不发真网络、不读真实 key。客户端成功时不调 `speechSynthesis`，失败/自动播放被拒回退浏览器语音；队列串行、卸载清理。赛后只读 `record.snapshot`（`record.events` 可已释放），不挂 `VoiceStage`。CR-027 起声线列表由 `.env` 的 `VOLC_TTS_VOICE_IDS` 提供（10 个 `S_TEST_*` fixture 显式 env 注入，按 `vpack-01`…`vpack-10` 顺序）；配置缺省/格式错/重复 → 503 且不发 fetch，不落单声线。**CR-028 补**：云端是唯一 TTS 引擎；声线包不可用 / 无 API key → 503 且不发 fetch，旧 12 档人格声线与单声线兜底已删除。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/server/voice-postmortem-route.test.ts`：`POST /api/games/:id/voice/postmortem` 严格只收 `{seat,text}`（带 `voiceId` 额外字段 400）；200 返回 `audio/mpeg` + `cache-control:no-store` + 拼接后的音频字节；响应体不含 voiceId / key | integration | existing | Must |
| 2 | 同文件：不存在 / 别的会话 404；未结束 409；finished 但无 snapshot 409；成功 / 失败前后 `GameRecord` 深度相等（events / snapshot 不改）；不写状态、不调 `voiceStatus` | integration | existing | Must |
| 3 | 同文件：seat=玩家座 → 400；seat 0 / 99 / 缺失 → 400；`snapshot.playerSeat` 缺失时用 `record.playerSeat` 判玩家座（仍 400）；合法 AI 席 200 | integration | existing | Must |
| 4 | 同文件：空白 / 空 text → 400；1001 字符 → 400；1000 字符 → 200；trim 后合格；错误 400 不调 fetch | integration | existing | Must |
| 5 | 同文件：真实 voice-pack，10 个 `S_TEST_*` fixture 显式注入 env；snapshot 座位视图（`isPlayer = seat === effectivePlayerSeat`）的 `voiceAssignmentsForGame(..., volcTtsVoicePool(env))` 8 抽 8 与游戏内 state 8 抽 8 完全一致；8 个请求 URL 的 `S_TEST_*` 互异、全在 env 10 条内、无单声线兜底；同席重复仍同一 S_ | integration | existing | Must |
| 6 | 同文件：`record.events=[]`（已释放）仍 200；snapshot 无 `playerSeat` 时回退 `record.playerSeat` 且映射仍一致；spy `registry.stateOf` 不被调用；不读事件流 / 不 replay | integration | existing | Must |
| 7 | 同文件：fake fetch 捕获上游 URL/体/头；instruction 等于 `voiceDirection({personaId, phase:'POSTMORTEM'})`，含「放松自然」与人格 tone 且无 claim；`voice_settings.instructions[0]` 一致；text / `X-Api-Key` 正确；无额外请求字段 | server | existing | Should |
| 8 | 同文件：同 seat/text 第二次命中 ttsCache 不再 fetch；换 text 再 fetch；无 API key / 云端声线列表缺省·格式错·重复 / 声线包不可用 / 上游非 2xx / 超时 → 503 `TTS_UNAVAILABLE` / `TTS_ERROR` / `TTS_TIMEOUT`；响应、console / stdout 不含 `VOLC_TTS_API_KEY` 与上游回显；未配置或声线配置非法时不发 fetch | integration + security | existing | Should |
| 9 | `tests/client/postmortem-voice.test.tsx`：`pendingQuestion` 触发 `voiceAudio(asker, 'N 号问 M 号：…')`；history 新增 answer 触发 `voiceAudio(target, answer)`；`voiceEnabled=false` 两者都不请求不播 | client | existing | Must |
| 10 | 同文件：`voiceAudio` 返回 Blob → 创建 `Audio`、`play()`、`onended` 推进；成功时 `window.speechSynthesis.speak` 零调用；未出现 object URL 泄漏 | client | existing | Must |
| 11 | 同文件：未传 `voiceAudio`、returns null、promise reject、`audio.onerror`、`play()` 被 `NotAllowedError` 拒绝，都回退 `speakAnnouncement`（同文本、同 seat）；`voiceEnabled=false` 不播 | client | existing | Must |
| 12 | 同文件：两条 history answer 串行（第一条未 `ended` 前只有 1 个 `Audio`）；第一条结束才播第二条；卸载（或 `voiceEnabled=false`）pause + revoke object URL、取消 speech、迟到 promise 不再 `new Audio`；不叠音 | client | existing | Must |
| 13 | `tests/client/api.test.ts`：`voicePostmortemAudio` POST `/api/games/:id/voice/postmortem`，body 仅 `{seat,text}`，成功返回 Blob，非 2xx / 网络异常 null；`tests/client/postmortem-voice.test.tsx`：`ReplayPage` 的 `voicePostmortemAudio` 传到 `PostmortemPanel` 的 `voiceAudio`；`tests/client/postmortem-voice-app.test.tsx`：`App` 两处 `ReplayPage`（已释放局 / FINISHED）均传 `api.voicePostmortemAudio` 回调 | client + integration | existing | Must |
| 14 | 文档/状态核对：`python3 .dsh/skills/manage-changes/scripts/trace-check.py .`（0 FAIL）；PRD v0.17 / FEATURES v1.11 / RULES v1.19 / RFC-031 / RFCS / TEST-STRATEGY v1.51 / CR-026 + CR-027 + CR-028 同一口径；RFC-027 / 029 / 030 / 031 按 CR-028 为 `Implemented`（待复核）；`reviews/` 不改、未启动 reviewer；既有 `postmortem.test.tsx` / `voice-stage.test.tsx` / voice server 测试全绿 | docs | existing | Should |

**测试数据与替身**：`tests/server/voice-postmortem-route.test.ts` 用真实 `buildApp` + 真实 `voice-pack` 的确定性抽样，fake `fetch` 只返回最小 seed-TTS JSONL（`audio` + `final`）；key 用测试假值，不读 `.env`、不发网络；`afterEach` 还原 `vi.stubEnv` / `vi.stubGlobal`。客户端用 fake `Audio` / `URL.createObjectURL` / `speechSynthesis` / `SpeechSynthesisUtterance`；断言成功调用 `voiceAudio` 时 `speak` 0 次，回退时同 text / 同 seat。前置（实现时点）：RFC-023 / 025 / 027 / 029 / 030 均 `Reviewed`；本轮不启动独立评审。2026-12-18 CR-027 后 RFC-029 / 030 / 031 为 `Spec changed`（待复核）；CR-028 本轮实现后 RFC-027 / 029 / 030 / 031 → `Implemented`（待复核）。


## RFC-032: 二次元萌系双态视觉体系与核心交互体验修复

> v1.55 的 14 行旧验收已有覆盖。CR-030 更新 AC-2、3，新增正文、滚动和点击断言已落实，F66 的产品优先级为 Should。保留原交互回归、首屏预算与引擎隔离。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/a11y.test.tsx`：解析 `global.css` 的白天 `:root` 与黑夜 `[data-theme='night']` 六位 hex Token（含 `--border`、`--selected-fg`）、`--accent-grad` 两端与半透明 `--accent-soft*` 合成背景，断言实色/渐变/合成选中与悬停态对比度均 ≥ 4.5:1 且无 `--accent-soft`+`--accent` 配对；`tests/client/ux-fixes.test.tsx` 断言昼夜 `data-theme` 切换 | client + a11y | existing | Must |
| 2 | 360×720 同局发言态和投票态，先量自然布局再滚动列表。检验无整页横滚、菜单能点击、记录首行正文见于视口及所有裁切祖先交集。另测主动折叠和短屏时的展开入口、展开后至少一行完整正文、能滚至首尾。只剩标题或只能脚本强滚都失败 | e2e | existing `tests/e2e/game.spec.ts`、`tests/e2e/voice.spec.ts`、`tests/e2e/readable-history.ts` | Should |
| 3 | 1100×800 和 1280×800 两种桌面宽度，用视口和裁切祖先交集量完整菜单入口。验证中心点命中按钮或其子元素并实际点击打开，再用 Escape 关闭，布局不能依赖某侧身份栏的选择器 | e2e | existing `tests/e2e/game.spec.ts`、`tests/e2e/readable-history.ts` | Should |
| 4 | `tests/client/a11y.test.tsx`（无隐藏 `.input__hint` 规则）+ `tests/e2e/game.spec.ts`（`AC-2 / AC-4`）：轮到玩家发言时 `#speech-hint` 可见且计算样式 `display !== 'none'`、输入框不代填 | client + e2e | existing | Must |
| 5 | `tests/client/ux-fixes.test.tsx`：向 `App` 注入 `stream.phase === 'thinking'`（`seat: 4`），断言渲染「4 号正在思考…」；切到 `done` 后提示消失 | client | existing | Must |
| 6 | `tests/client/ux-fixes.test.tsx`：`NightAction` 传入 `currentRemaining=18` 断言显示 18 秒而非 10 秒；选中目标带 `.button--selected` 且 `controls.css` 全局定义 `.button--selected`；`#wolf-chat` 具 `.night__input` 类；传入 `currentRemaining=75` / `timerStartedAt` 模拟刷新后准备门槛保留已流逝进度 | client | existing | Must |
| 7 | `tests/client/ux-fixes.test.tsx`：`SpeechInput` 进入 `listening === true` 后按钮切为「停止录音」且 `disabled === false`，再次点击调用 `stop()` | client | existing | Should |
| 8 | `tests/client/ux-fixes.test.tsx`：`ResultModal` 打开时派发 `Escape` 只关闭 `ResultModal`、`GameMenu` 保持关闭；焦点在 `VoiceStage` 时派发 `Escape` 推进下一条且不打开 `GameMenu` | client | existing | Should |
| 9 | `tests/client/ux-fixes.test.tsx`（`GameMenu` 公开事件点「跳到发言」自动关闭菜单并定位）+ `tests/client/ux-fixes-home.test.tsx`（`PostmortemTurn` 提问正文前缀显示 `pendingQuestion.seat` 而非 `target`） | client | existing | Should |
| 10 | `tests/client/ux-fixes-home.test.tsx` + `tests/e2e/game.spec.ts`：`Home` 渲染「屠边 / 屠城」切换（默认 `slaughter-side`，文案取自 `TERMS`），选「屠城」后建局请求 body 携带 `mode: 'slaughter-all'`，禁用模式卡带 `.mode-card--disabled` | client + e2e | existing | Must |
| 11 | `tests/client/a11y.test.tsx`：扫描全部 `src/client/styles/*.css` 断言无 `:has(`、无裸 `outline: none`、无 `.night__stage` 与 `#fffdf8` 残留；断言 `PhaseClock.tsx` 已删除且 `VoiceStage.tsx` 无 `console.log` | client + static | existing | Should |
| 12 | `tests/security/no-hardcoded-terms.test.ts` 全绿；`tests/client/a11y.test.tsx` 静态扫描全部 `src/client/styles/*.css`、`App.tsx`、拆出模块与 `Home.tsx` 单文件均 ≤ 400 行（`STYLE-6`） | security + static | existing | Must |
| 13 | `pnpm test:perf` 3/3 通过（5 次冷启动合计 903ms ≪ 2000ms，首页零 `/api/` 请求）；`git diff main --name-only -- src/engine` 为空 | perf + static | existing | Must |
| 14 | 门禁验证：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `pnpm build` / `vitest --project client`（27/27，260/260）/ Chromium + Firefox e2e / `pnpm test:perf` / `node scripts/trace-check.mjs .` 全绿（3 处既有未改文件的 Windows 环境差异如实记入 `RFC-032 ## Implementation Notes`） | regression | existing | Must |

**测试数据与替身**：客户端单测在 jsdom 中使用既有 fake API / fake SSE / fake SpeechRecognition；e2e 沿用 `HOWL_FAKE_AI=1` 固定 seed；`a11y.test.tsx` 直接解析真实 CSS 源码计算 WCAG 相对亮度比值。直接前置为 `RFC-012`、`RFC-016`、`RFC-025`、`RFC-026`，当前状态见 `RFCS.md` §2。

CR-030 把实际正文和可操作性纳入 AC-2、3。用文字范围逐行检查祖先交集与左右和中心命中，列表滚轮读到首条，键盘 End 到末条，再执行原有高度和滚动检查。补 360×568、640、701、720 高度，狼人和村民长发言、展开与静音后正文。检查阅读首行时切换投票与自曝确认，回到底部后取消确认仍能读末行，保留两档桌面宽度的自然位置点击、Escape 和焦点。`tests/client/playtest-ui.test.tsx` 核对只跟随列表、往回读时折叠和展开维持原位、同批数据重绘和暂时移走的尾行不重复累计，`tests/client/spectator.test.tsx` 核对连续两次跳到同一条时也能展开并定位。

第四轮返工在原计划补齐联合场景。`tests/e2e/browsers.spec.ts` 调用 `mobile-reading.ts`，以共享的 `speech-fixture.ts` 和受控事件驱动 Chrome。发言者和思考者不同，360×568、640、720 检查完整可读的一行、展开收起、同步异常与恢复、静音、自曝确认和取消。展开身份时实测角色、技能、队友、菜单命中和回焦，长内容用 End 阅读。另测 390×844、横屏、切到桌面再返回。实局发言与投票检查草稿、选票和记录位置。另从折叠后打开身份返回正文，点击及回车展开、手动切换频道和点新增提示会收起身份。核实思考、发言和待确认仍在，自动切换、到达新话和主动折叠不关身份。减少动态效果时跳转首个绘制帧就定位，高亮原话且整页不动。狼聊 4 条与公开 7 条来回切换不报新增。`tests/client/reading-state.test.tsx` 另验真实新增、尾行重现、轮次变化、普通动效和重复跳转。验收 13、14 中的用例数、体积与耗时为历史样本，当前证据以对应轮次的实施记录及评审报告为准。

第五轮返工沿用上述验收，补短屏、语音与遗言的交叉路径。从 `tests/e2e/browsers.spec.ts` 驱动。接续前置的滚读和原话焦点检查，播放区的台词和四个工具按钮分别短按、连按和松开再按，模拟自动播放受阻、上一句恢复成功或失败的迟到回调，验证队列、菜单和焦点（`playback-keys.ts`）。360×720 打开身份卡时，带降级标记的短句与署名应同时可读。短屏有降级提示或先按 Home 再折叠，检查首尾真实字形和作者命中（`mobile-reading.ts`）。在 568×320、720×360 写发言时，先回到最旧记录。收起重开、公开与狼队频道来回切换，核对两页各自的首行直接可读、末行不丢失、整页不被滚走。1024×600 关闭浏览器合成能力读首条，7、8 号追加发言并轮到本人时计数两条、首行不丢、完整列表和两频道都能命中，不移动外层，点提醒后能读末尾（`channel-history.ts`）。从口述短句增长到 301 字，查预览滚动、草稿、实时操作、停止、失败、横屏 Tab 读预览、读开头或末尾时不追加按键转到 360×320 再回 720×360 核对聚焦与原端点、结束或报错时的焦点回落、留在草稿时不抢焦点、横向溢出及发言中保留确认入口，另测遗言、竞选和狼聊（`recording-layout.ts`）。同一席位同文的发言与遗言分别定位。放弃时使用最近可见的原话，无话禁用，播放中主动查原话不能推进或重复显示（`record-jumps.ts`、`tests/client/event-panel.test.tsx`）。组件另测选字、重复键、流式收尾与标记归属。按实际客户端目录检查文件行数。读屏文案、术语与提示保留在 `tests/client/a11y-status.test.tsx`。


第六轮返工沿用 AC-2、8、9 的公开事件定位。Chrome 执行 `tests/e2e/record-jumps.ts` 的「翻到末尾后查之前的原话」。6 号正在说，另有一句排队，读者先按 End 到记录末尾，再由 Esc、点击或回车打开菜单，查找 2 号放弃遗言时对应的 3 号原话。验证菜单关闭、焦点、首字与所有裁切祖先的交集、实际点命中、事件序号、播报队列、页面位置和零操作请求。覆盖 360×720、1366×768、568×320、720×360、折叠后再找、重复定位、两种动效偏好及普通关闭。

第七轮返工沿用 AC-2、8、9。复用 Chrome 的「翻到末尾后查之前的原话」，在 360×720 普通动效下从末尾跳到序号 35，等列表开始移动时结束 6 号的播报。验证 7 号接续、38 号记录进入历史、队列和焦点正确、35 号记录的首字仍完整可见且能命中。再次跳转中主动按 End，下一句回到历史后仍留在末尾。保留静止队列、减少动态效果、菜单两种入口、折叠及零请求断言。另查窄横屏和桌面，撤回新增保护须能重新触发故障。

第八轮返工沿用 AC-2、8、9。继续用 Chrome 的「翻到末尾后查之前的原话」检查第 35 条原话和后续换人，再在 568×320 从公开频道向上滚回舞台，保留列表焦点。播报从 8 号交给 9 号后，主区仍留在玩家主动选择的位置，台词首字能完整看见并点中，上一句进入历史，未发出行动。继续检查主动按 End 返回末尾。在队列非空的组件用例中，聚焦「下一条」后自然换句，控制键仍应有焦点。对照 Home、End、事件跳转、滚到半屏和不同短屏高度，保留原有动效、聚焦、计数和语音路径。对照横屏变宽时滚轮到达末尾前后的按钮中心，保留单次实点、实际命中和展开后不再滚动的检查。撤回保护须能重现问题。

第九轮返工（AC-2、8、9）。沿用第 5 轮和相邻返工的记录与舞台范围。用菜单、Home、滚轮和返回末行四种操作比较播报直接切换、播报空档、思考提示、先查再听与先空闲后主动查阅。Chrome 保留 568×320、720×360、360×420、普通和减少动态效果、360×568/720 及桌面对照。保留第 35 条开头或主动停留处、未读计数、当前语音和键盘焦点。新消息不写外层位置。拖回舞台或继续翻页后不抢位置，确认上滚仍能返回新句与快进等控件。另核对折叠、菜单、重新展开和切频道及无动作请求。保留独立核验与全部自动化。桌面列表原先能装下全部记录时，查到旧话后也要保证舞台展开时能读到该条，仍在看末行时保留跟随。用实际滚轮事件与键盘检查两种意图，核对实际首字可见、命中以及文档位置。

第十轮返工（AC-2、8、9）。沿用第五轮与相邻返工范围。覆盖先查旧话、主动返回播报、空档中再次翻读与继续等下一人的不同选择。用滚轮、PageDown、PageUp、Home、End、新消息、重开记录、菜单与舞台焦点逐项实际操作。对比普通与减少动态效果、已排队与稍后到达、思考提示、列表和外层分别滚动、移动到末尾后是否继续跟随、滚动或跳转中遇到播报切换。同时以触屏核对收起时换句、菜单与重新展开。360×420 验证双频道、未读和同步提示同时显示仍可完整读首行。记录选择时检验实际可见的正文行与命中，不依赖焦点或高亮推断。未重新翻读仍看台词，不让自动重排或恢复滚动抢走玩家选择。保持原有键盘、未读计数、时限、语音和权限。逐项反证、完整自动化与全新上下文评审。

第十一轮返工（AC-2、8、9）。同一组阅读和键盘操作沿用第五轮的批准。补查「身份卡打开」与折叠、展开、阅读及返回的组合。核对按键、鼠标和触屏收起前后，6 号与 7 号直接交接、先空闲再播、思考与同步、静音和重开声音、短屏横竖切换。检查焦点和展开键完整命中，身份信息仍可读，菜单与语音操作不会失联。对照 720×435 上只露列表空白、上下各档高度、部分正文、完整首行与已回到播报开头的差别。验证滚轮、键盘、没有继续翻读、随后再翻读和普通与减少动态效果。保留先查旧话再回舞台、再次翻到正文、停在原话、主动查看身份与收起后的相邻状态。再查原话平滑滚动首帧、到达前后依次结束播报，再送入下一句。若滚动通知晚于播报切换，用收起前的位置辨别玩家是否已回到台词。查找期间保留选中和未读状态，主动终止跳转仍可改选。消息不能挪动整页，不替玩家关闭仍在查看的信息、提交或快进。先复现，撤回单处保护核实回归，跑完整验证并交独立评审。

第十二轮返工（AC-2、8、9）。沿用第五轮已批准的原话、菜单和播报范围。第 35 条原话从菜单可达时，分别从正在听发言、正在翻读发言列表、折叠记录、打开身份卡或切换频道进入。对照点菜单和从列表按 Esc，经点击、键盘与触屏定位。让第 38 条在原话选择、首帧和到达后结束，检查已有下一句或先空档再开口，也检查短句接长句、主动滚回舞台再看原话。核对发言、焦点、未读、整页位置和操作次数，包含两种浏览器动效偏好及横竖短屏。旧的展开、查当前句、到末尾、手动改选和本人控制仍然有效。先跑原路径对照，复用原有供玩家主动查阅的定位逻辑。对本人发言、投票、夜间与遗言等共享操作区，在先看身份或先收记录、两种尺寸方向和换人时，用实际可见边缘与命中核实角色、长内容末行、菜单与展开入口，不允许固定标题遮字。首夜狼聊有台词时，回到声音按钮和台词，检查能完整看到首字和控制。改动限短屏身份布局、列表、定位辅助、受影响的入口和对应测试。反向验证后还原，实跑完整验证，再交全新上下文复核。

第十三轮返工（AC-2、5、8）。沿用第五轮获批的手机身份、折叠、同步和舞台按键范围。用 13 号种子走到第二夜，白天公开发言的增量超出回补窗口。狼队 7 号开始播报时，1 号查看身份并收起讨论。先查看正常联网下的末个播报按钮，再经浏览器原生事件流收到同步提示。保持对该按钮的焦点和实际命中，逆向切换四个控制，台词 Home、End 和再次 Home 能看到首字与末字，全程不触发游戏行动。另测白天第 38 条长句，翻到句尾再回到首字，按键时核实可见范围和实际命中。核对 540×320、568×320、360×420、812×375 的身份、菜单、展开和同步提示。相邻检查覆盖先收记录、思考后失联、短句与长句、投票和本人发言等共用区域，保留草稿、选中项、同步全文、原播放与时限。先在目标版本复现，再按字节还原反向探针并重验。保留原有验收场景，运行完整 Chrome 套件。

## RFC-033: 原创萌系角色形象、主屏常驻席位阵与 Galgame 立绘舞台

> v1.57（Round 1 修复回填）：14 条 AC / 14 行，全部 `existing`；F67 为 Should。重点锁定角色零泄密、声线包隔离、首屏零预加载、`VoiceGate`/`TurnGate` 门闸不退化、流式舞台与语义按钮、`RFC-012` AC-9 同步演进。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/characters.test.tsx` + `tests/server/session.test.ts`：`assignCharacters(seed)` 覆盖多组 seed，断言 1..9 席产出 9 个互异角色；同 seed 多次调用深度相等；`assignCharacters.length === 1` 不接收 `role`/`playerSeat`，对调身份或真人席位映射不变；`GET /api/games/:id` 返回与开局一致的公开 `seed` | unit + integration | existing | Must |
| 2 | `tests/security/voice-pack-isolation.test.ts`（8/8）+ `tests/meta/build.test.ts`（6/6）：扫描 `src/client/` 与 `dist/client/` 零出现 `voice-pack` / `vpack-` / `audio/` 源文件名或转写 | security | existing | Must |
| 3 | `tests/client/characters.test.tsx`（校验 `public/characters/*.webp` 单张体积与 `RIFF`/`WEBP` 魔数头：头像 4.9–7.6KB ≤ 15KB、立绘 19.4–33.8KB ≤ 70KB）+ `tests/perf/first-paint.spec.ts`（3/3）：首页入口 chunk 零 `/characters/`，5 次冷启动零 `/characters/` 与 `/api/` 请求且中位数 ≤ 2000ms（合计 991ms） | static + perf | existing | Must |
| 4 | `tests/e2e/game.spec.ts`（`1100×800` 与 `RFC-033 AC-4`）：未开 ESC 菜单时，1280×800 与 360×720 下主屏均渲染 9 席头像、座位号、装饰昵称（存活无删除线、出局有删除线）、存活/出局文字、本人标记与当前发言高亮，360px 零整页横向滚动、席位条高 ≤ 72px 且顶栏高 ≤ 84px | e2e | existing | Must |
| 5 | `tests/client/characters.test.tsx` + `tests/client/galgame-stage.test.tsx` + `tests/client/target-picker.test.tsx`：名牌与席位卡同时展示 `N号 · 昵称`，提交 `POST /actions` 的 payload 与事件文案仍用座位号 | client | existing | Should |
| 6 | `tests/client/components.test.tsx`：5 种身份 `IdCard` 使用 `ROLE_LABELS` 且各具互异 SVG 徽章；女巫药水瓶与预言家星象笔记同时含图形与文字；移动端可从顶栏「我的身份」按钮展开/收起身份卡 | client | existing | Should |
| 7 | `tests/client/galgame-stage.test.tsx`：语音开启且有当前台词或 SSE `speaking` 增量时渲染对应立绘、名牌、流式正文、声浪与快捷控件；当前 `seq` 与实时流式发言均不在 `SpeechFeed` 重复渲染，播完/快进/静音后平滑回落记录流；点「快进本轮」清空队列并发 `played` | client | existing | Must |
| 8 | `tests/client/voice-stage.test.tsx`（14/14，含假时钟 5s `playing` 心跳间隔断言）+ `tests/client/turn-status.test.tsx`（3/3）+ `tests/client/galgame-stage.test.tsx`（舞台 `role="region"`、推进面为原生 `<button type="button">` 且零交互控件嵌套）+ `tests/e2e/voice.spec.ts` | client + e2e | existing | Must |
| 9 | `tests/client/target-picker.test.tsx` + `tests/client/sheriff.test.tsx` + `tests/client/shoot.test.tsx` + `tests/e2e/game.spec.ts`：放逐投票 / 警下投票 / 预言家查验 / 女巫毒药 / 猎人开枪 / 警徽移交与撕徽，单点候选头像仅高亮（0 次提交），点确认键才提交；弃权/不用药/不开枪独立按钮可用 | client + e2e | existing | Must |
| 10 | `tests/client/target-picker.test.tsx`：警长选序界面显示顺/逆时针前 3 位席位预览；`SelfExposeButton` 为紧凑胶囊（`.self-expose` / `.self-expose__pill`）并保留两步确认与非狼隐藏 | client | existing | Should |
| 11 | `tests/client/truth-modal.test.tsx` + `tests/client/spectator.test.tsx`：出局后点「打开真相视图」弹出 `role="dialog" aria-modal="true"` 分阵营抽屉展示 9 席头像与身份，多步 Tab / Shift+Tab 回绕焦点陷阱与 `Escape` 关闭还焦点，`.app__footer` 不再渲染长真相列表 | client | existing | Should |
| 12 | `tests/client/characters.test.tsx`（头像与立绘 `onError` 降级）+ `tests/security/no-hardcoded-terms.test.ts`（3/3）+ `tests/client/a11y.test.tsx`（14/14，直接解析 `characters.css` 校验与 `roster.ts` 同步且 9 角色双态应援色 ≥ 4.5:1，全模块 `STYLE-6` ≤ 400 行） | client + security | existing | Must |
| 13 | `RFCs/RFC-012-game-ui-onboarding-and-responsive.md`（§2.1 / §2.4 / AC-9 / §8.25 同步）+ `tests/e2e/game.spec.ts` + `node scripts/trace-check.mjs .`（0 FAIL） | docs + e2e | existing | Should |
| 14 | 全量门禁：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `vitest --project client`（31/31，283/283）/ `vitest --project unit tests/server tests/shared tests/engine tests/security`（110/110，1109/1109；排除既有 Windows NTFS 基线 `tests/helpers/source-scan.test.ts:60`）/ `tests/meta/build.test.ts`（6/6）/ `pnpm build` / `pnpm test:perf`（3/3）/ Chromium + Firefox e2e / `trace-check`（0 FAIL）全绿（Windows 既有基线如实记入 `RFC-033 §6.4`） | regression | existing | Must |

**测试数据与替身**：角色映射与 UI 组件用确定性 seed 与 jsdom；e2e 沿用 `HOWL_FAKE_AI=1` 与既有内嵌静音 WAV 夹具；严禁在客户端测试中读取 `voice-pack/`。前置：`RFC-012` / `RFC-013` / `RFC-025` / `RFC-032` 均须 `Reviewed`。


## RFC-034: 终局翻牌谢幕、对话/内心 OS 复盘、表情差分与轻音效

> v1.59（Round 1 阻塞与非阻塞修复回填）：12 条 AC / 12 行，全部 `existing`；F68 为 Should。重点锁定 `AI-5`（内心 OS 仅取 `reason`）、`RFC-014` AC-10 时间线不变锁、B1 悍跳/反水查杀权威口径、B2 真实 `seq` 偏移防错配、B3 容器对比度、`SEC-5`/`D56` 表情差分零泄密与 Web Audio 容错。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/curtain-call.test.tsx`（2/2）+ `tests/e2e/replay.spec.ts`：进入 `FINISHED` 展示 9 席翻牌谢幕（真实身份、人格标签、存活/出局文字与高光勋章含「最大票王」），提供「进入完整复盘」「重看谢幕」与「再来一局」；`curtain.css` `@media (prefers-reduced-motion: reduce)` 关闭翻牌动画；B1 回归锁（狼自称村民/无查验空跳不标悍跳，反水查杀覆盖 `accuses` 且排除自指） | client + e2e | existing | Should |
| 2 | `tests/client/replay.test.tsx`（11/11）+ `tests/e2e/replay.spec.ts`：复盘首屏不打开抽屉即可见全员身份总览、聚合票条与「公开台词 + `reason` 内心 OS 气泡」对照；注入 `reasoning_content` 断言不进入主气泡；B2 回归锁（真实 `+1` `seq` 偏移双向匹配、降级发言不误配 `vote` 推理、投票推理卡不混入无关发言） | client + e2e | existing | Must |
| 3 | `tests/client/replay.test.tsx` + `tests/e2e/replay.spec.ts`（保留 `RFC-014` AC-10）：切换任意 AI 视角前后，按 `data-replay-seq` 对齐的时间线条目数与每条 `textContent` 完全相等 | client + e2e | existing | Must |
| 4 | `tests/client/replay.test.tsx`：`PerspectiveFilter` 选中按钮带 `aria-pressed="true"` 且 `replay-drawer.css` 存在 `[aria-pressed='true']` 样式规则；点击某时间线条目（`seq=2`）按该 `seq` 调 `loadPerspective(seat, seq)` 并显示中文化可见正文；请求失败静默回落 | client | existing | Should |
| 5 | `tests/client/replay.test.tsx`：复盘多按钮「视角」`role="dialog" aria-modal="true"` 抽屉支持打开聚焦、4 按钮逐步 `Tab` 末尾回绕、`Shift+Tab` 首位回绕、`Escape` 关闭与焦点归还触发按钮 | client + a11y | existing | Must |
| 6 | `tests/client/postmortem.test.tsx`（11/11）+ `tests/client/replay.test.tsx`（`PostmortemResult` 降序责任票条含 `rows[0..2]` 次序锁）+ `tests/client/postmortem-voice.test.tsx`（13/13）+ `tests/client/postmortem-voice-app.test.tsx`（2/2）+ `tests/e2e/postmortem.spec.ts`（1/1）：保持唯一 `PostmortemPanel` 实例、责任票条聚合正确、云端克隆声线与回退全绿 | client + e2e | existing | Must |
| 7 | `tests/client/expression.test.tsx`（5/5）：`expressionForPublicState` 覆盖普通/警长/遗言/自曝/赛后 4 档返回；静态扫描与显式私有字段注入断言不接收/忽略 `role`/`faction`/`AI_THOUGHT`；`<CharacterPortrait>` 两段 `onError` 回退（`variant → neutral → badge`）；`<GalgameStage>` 接线切换；全部 27 张 WebP RIFF/WEBP 头与 ≤ 70 KB 体积锁 | unit + client | existing | Must |
| 8 | `tests/client/sfx.test.tsx`（5/5）+ `tests/client/voice-stage.test.tsx`（14/14）+ `tests/client/turn-status.test.tsx`（3/3）：mock `AudioContext` 断言 5 类音效合成；无 `AudioContext` 或 `suspended`/`resume()` reject 静默跳过不积压；拆步独立锁住 `nightChime`/`dayBell`/空枪与实枪 `hunterShot`/`cardFlip`/`voteTap`/换局复位/关闭与静音 0 次播放；不影响 `VoiceGate` 心跳 | unit + client | existing | Should |
| 9 | `tests/security/voice-pack-isolation.test.ts`（8/8）+ `tests/security/no-hardcoded-terms.test.ts`（3/3）+ `tests/perf/first-paint.spec.ts`（3/3）：客户端零 `voice-pack`/`vpack-` 引用；首页零差分图请求，5 次冷启动合计 1.1s ≤ 2000ms | security + perf | existing | Must |
| 10 | `tests/e2e/replay.spec.ts` + `tests/client/a11y.test.tsx`（15/15）：360×720 与 1280×800 谢幕与复盘无横向滚动、无裁切；双态对比度 ≥ 4.5:1、B3 容器 `opacity` 合成对比度锁、N3 `--accent-soft` 同块与后代选择器扫描及全模块 `STYLE-6` ≤ 400 行 | e2e + a11y | existing | Must |
| 11 | 文档同步：`RFC-014`（§3 / AC-19 / §8.21）、`RFC-034`（§6 / §6.5）、`TEST-STRATEGY.md`（v1.59）、`RFCS.md`（v2.283）与 `tests/client/replay.test.tsx` 对齐新复盘主视图；`reviews/` 既有轮次无篡改；`node scripts/trace-check.mjs .` 0 FAIL | docs | existing | Should |
| 12 | 全量门禁：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `vitest --project client`（34/34，295/295）/ `vitest --project unit tests/server tests/shared tests/engine tests/security`（110/110，1109/1109；排除既有 Windows NTFS 基线 `tests/helpers/source-scan.test.ts:60`）/ `tests/meta/build.test.ts`（6/6）/ `pnpm build` / `pnpm test:perf`（3/3）/ Chromium + Firefox e2e / `trace-check`（0 FAIL）全绿（Windows 既有基线如实记入 `RFC-034 §6.4`） | regression | existing | Must |

**测试数据与替身**：Web Audio 测试使用 mock `AudioContext`（不发真实声音、无音频文件依赖）；表情差分测试用纯公开阶段夹具验证零身份输入；复盘与拷问复用既有 `ReplaySnapshot` 夹具与 fake `Audio` / `speechSynthesis`。前置：`RFC-014` / `RFC-023` / `RFC-031` / `RFC-033` 均须 `Reviewed`。


## RFC-028: 玩家语音输入

> v1.62（Round 1 阻塞与非阻塞修复回填）：10 条 AC / 10 行，全部 `existing`；F61 为 Should。重点锁定可替换识别引擎适配层、全牌桌发言处覆盖（含主发言区、狼队夜聊与赛后拷问/感想，排除记事板）、同 tick 连续续拼与超字/停麦全闭环（B1–B2 / N1–N8）、友好中文报错不阻塞打字，以及 `ARCH-1`/`RUL-20`/`RUL-24` 零越界。

| AC | 计划测试 | 层级 | Exists? | 优先级 |
|---|---|---|---|---|
| 1 | `tests/client/voice-input.test.tsx`（5/5）+ `tests/client/ux-fixes.test.tsx`（8/8）：`SpeechInput`（覆盖白天发言/警长竞选/PK/归票/遗言）渲染原生「语音输入」按钮（`aria-pressed`），点击进入录音态并切为「停止录音」，再次点击调用 `stop()` 恢复并保留尾句冲刷 | client | existing | Must |
| 2 | `tests/client/voice-input.test.tsx`：`NightAction`（`pending="chat"` 狼队夜聊，含手动 `stop()` 与超 300 字拦截）与 `PostmortemTurn`（拷问提问、回答，含切题/结束停麦与超 500 字拦截）/`PostmortemStages`（最大责任人感想，含超 500 字拦截与结束赛后停麦）均具备语音输入入口并能追加识别文本且不自动提交；`Notepad` 不含语音输入按钮 | client | existing | Should |
| 3 | `tests/client/voice-input.test.tsx` + `tests/client/voice-input-engine.test.ts` + `tests/e2e/voice-input.spec.ts`：说话产生中间结果时显示 `role="status"` 实时预览且不触发 `onDraft` / 提交回调；单次混合结果保留双方；最终识别结果**追加拼接**在已有草稿之后并同步 `onDraft`（含受控组件同 tick 连发两段不丢段锁 B2）；玩家未点提交前提交回调调用次数为 0 | client + e2e | existing | Must |
| 4 | `tests/client/voice-input.test.tsx` + `tests/client/voice-input-engine.test.ts`：主发言区/狼队夜聊超 300 字与赛后超 500 字禁用提交并提示，删减后恢复可提交；点提交/Enter/跳过/结束拷问/结束赛后/切阶段/切题/卸载均自动调用 `abort()` 清理会话（含 `stop()` 后 `onend` 前触发 `abort()` 锁） | client | existing | Must |
| 5 | `tests/client/voice-input.test.tsx` + `tests/client/voice-input-engine.test.ts` + `tests/e2e/voice-input.spec.ts`：无 `SpeechRecognition` 时按钮禁用且有中文说明，打字提交正常；`not-allowed`/`service-not-allowed`/`no-speech`/`audio-capture`/`network`/未知码/`new Ctor()` 与 `start()` 同步抛错均输出中文 `role="alert"`（无裸英文错误码）、保留原草稿、恢复非录音态且不阻塞打字提交；`aborted` 不弹误导错误 | client + e2e | existing | Must |
| 6 | `tests/client/voice-input-engine.test.ts`（4/4）：递归扫描全 `src/client/**/*.{ts,tsx}`（排除 `speech-input.ts`）断言零直接引用 `SpeechRecognition` / `webkitSpeechRecognition`，并测试 `SpeechInputEngine` 抽象与 `browserSpeechEngine` 适配器独立替换及 `abort()` 后迟到事件忽略 | unit + client | existing | Should |
| 7 | `tests/client/a11y.test.tsx`（16/16）+ `tests/e2e/voice-input.spec.ts`：按钮为原生 `<button>`、键盘可达、`controls.css` `.button--recording` 含 `@media (prefers-reduced-motion: reduce)`；`actions.css` 窄屏 `.night__input` 保底宽度；双态对比度 ≥ 4.5:1；360×720 与 1280×800 无横向滚动与按钮裁切 | a11y + e2e | existing | Must |
| 8 | `tests/security/voice-pack-isolation.test.ts`（8/8）+ `tests/security/no-hardcoded-terms.test.ts`（3/3）+ `tests/client/voice-stage.test.tsx`（14/14）+ `tests/client/turn-status.test.tsx`（3/3）+ `tests/client/a11y.test.tsx`（`STYLE-6` ≤ 400 行）：零改 `src/engine/`/`src/server/`/`package.json`，客户端零 `voice-pack`/`vpack-`，`VoiceGate`/`TurnGate` 不退化 | security + client | existing | Must |
| 9 | `tests/e2e/voice-input.spec.ts`（Chromium 1/1）：Playwright 经 `addInitScript` 注入可控假 `SpeechRecognition`，跑通真浏览器主路径（手打半句 → 点语音输入 → 实时预览 → 最终结果续拼草稿且不自动发 → `network` 报错中文降级且保留草稿 → 手动点「发言」提交成功；双视口零横滚） | e2e | existing | Must |
| 10 | 全量门禁：`pnpm typecheck` / `pnpm lint` / `pnpm format:check` / `vitest --project client`（36/36，305/305）/ 过滤 `unit`（110/110，1109/1109）/ `meta/build`（6/6）/ `pnpm build` / `pnpm test:perf`（3/3，882ms）/ Chromium + Firefox e2e / `verify-skills` / `trace-check`（0 FAIL）全绿（Windows 既有基线记入 `RFC-028 §6.4`） | regression | existing | Must |

**测试数据与替身**：单测与 e2e 均使用注入的假 `SpeechRecognition` / 自定义 `SpeechInputEngine`（不请求真实麦克风、不联网、符合 `TEST-4`）；前置：`RFC-025` 须 `Reviewed`（已满足）。

## RFC-035: 播报交接、锁票回执与记录找回

F69 · CR-030。沿用 `tests/client/voice-stage.test.tsx`、`tests/client/turn-status.test.tsx` 和 `tests/e2e/voice.spec.ts` 的替身与现有用例，下列交叉场景按测试主题拆分。Exists 列的补充路径相对 `tests/`，Chrome 用例从 `e2e/browsers.spec.ts` 进入。

AC-5、6 核对补验（C-428，Must）。在 `tests/client/ballot-offline.test.tsx` 与 `tests/e2e/ballot-handoff.ts` 交错提交前背景读取失败、提交冲突或断线、核对失败和网络恢复。放逐、警下及狼队各验证可继续读本局、恢复本人操作，禁止重复提交。覆盖首次进局时中断，普通断线零复盘请求，明确收到 410 后只读同局复盘，沿用终局及重投断言。

AC-6 服务端补验（C-425，Must）。先在 `tests/server/wolf-action-deadline.test.ts` 使用真实会话、HTTP 路由与可控时钟，停在尚未自动结算的原阶段。分别验证狼聊、准备、首投与平票重投的暂选、直接确认和确认已有意向。按本轮服务端正式起点计时，截止前 1 毫秒可操作，恰好归零及之后拒收，伪造动作时间无效。迟到时版本、事件和意向不变，不唤醒通道。保留版本冲突及席位校验、未开始和暂停时段、换轮计时与非整秒配置。对照 `tests/server/wolf-chat-room.test.ts` 和 `tests/server/wolf-vote-handoff.test.ts` 确认到时仍自动结算截止前已收到的意向。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/client/app.test.tsx`、`tests/client/voice-stage.test.tsx` 注入 5 号及四条后续，投影轮到 1 号。比较状态栏、席位、读屏与台词序号。追加流式片段和重复终稿，不得重复计数、重复逐字出现或误标本人发言。六阶段对照同文、脚本、伪造标记和流中断，首次可见即分清来源 | component | proposed: CR-032，原覆盖沿用 existing `client/voice-handoff.test.tsx` | Must |
| 2 | `tests/e2e/voice.spec.ts` 按三种视口拦停普通、警长竞选、两种 PK 的本人前一句。在清队列前检查姓名、至少可读的正文、余数与三个控制键的裁切及命中。组合在场、已退水、死亡、已投与并列候选，越权、提前放票或弃权请求均失败 | e2e | existing `e2e/ballot-handoff.ts`、`e2e/action-keys.ts` | Must |
| 3 | `tests/client/voice-stage.test.tsx`、`tests/client/turn-status.test.tsx` 控制结束回调、手动下一条、快进、静音、合成拒绝和浏览器出错。互换弹窗关闭顺序，检查队列换句无瞬时 ready，最后一次阻塞消失才交接。重开声音、刷新及迟到回调不重放旧句。代发无 TTS 预取、合成、排队或额外等待。前后真实发言与弹窗仍能阻塞 | component | proposed: CR-032，原覆盖沿用 existing `client/voice-handoff.test.tsx`、`e2e/voice-tts.spec.ts`、`e2e/playback-keys.ts` | Must |
| 4 | `tests/client/playtest-ui.test.tsx`、`tests/client/sheriff.test.tsx` 先选 2 改 8，再按住回车及重复点击。比对两类动作数组和本人票据。首轮弃权独立提交，重投、失效候选和点击穿透零误发。鼠标双击及触屏连点弃权，首个请求冲突后复核明确未收，第二下不能锁票，另一次主动改投可成功 | component + e2e | existing `client/ballot-session.test.tsx`、`client/ballot-gestures.test.tsx`、`e2e/action-keys.ts`、`e2e/ballot-handoff.ts` | Must |
| 5 | `tests/client/api.test.ts`、`tests/client/app.test.tsx` 排列提交前轮询、提交后读、丢响应、两种 409、200 带拒绝、网络中断和 410。模拟首投切重投、换日和换局，核实旧响应不能解锁，查票无写入，明确未收才恢复，未公开他人票不得渲染 | integration | existing `client/ballot-session.test.tsx`、`client/ballot-refresh.test.tsx`、`client/ballot-release.test.tsx`、`client/ballot-offline.test.tsx`、`client/ballot-gestures.test.tsx`、`e2e/ballot-handoff.ts` | Must |
| 6 | `tests/client/shoot.test.tsx`、`tests/client/wolf-vote.test.tsx`、`tests/client/wolf-chat.test.tsx`、`tests/server/turn-gate.test.ts`、`tests/server/wolf-chat-room.test.ts` 用假时钟推进至 5 秒心跳、失联 15 秒前后和原截止点，检查自曝二次确认、狼票改选及超时。结果弹窗盖住时键鼠不能穿透，单有语音时不拖延狼队时限。核对改选冲突后选中与确认一致，平票只继承合法意向，跨夜不继承。归零后狼聊、准备、首投和重投均不得发出 | integration | existing `client/expired-day-vote.test.tsx`、`client/wolf-vote-handoff.test.tsx`、`server/wolf-action-deadline.test.ts`、`e2e/voice.spec.ts` | Must |
| 7 | `tests/e2e/game.spec.ts` 在双端折叠、静音、重开声音并向上阅读，插入两条新记录。检查新增数、最新锚点、首尾可达，比较页面偏移、笔记选择区与草稿，拒绝外层滚动。查同文跨转场、旧局存疑、刷新和直接按序定位。区分代发、主动过麦与自主发言 | e2e | proposed: CR-032，原覆盖沿用 existing `e2e/handoff-history.ts` | Must |
| 8 | `tests/client/app.test.tsx`、`tests/e2e/game.spec.ts` 注入本人查验及两次刷新、超高身份卡、狼聊转投票、狼出局默认观战。本人可主动找回，公开记录、播报及非狼视图不含私密文本，出局后私聊停播且不进余数。故障与重连同验，未经授权无私密原因、座号、阶段或代发声音 | component + e2e | proposed: CR-032，原覆盖沿用 existing `client/voice-handoff.test.tsx`、`e2e/handoff-history.ts` | Must |
| 9 | `tests/e2e/game.spec.ts` 以可重演首夜猎人局走键盘和触屏。记录死讯、遗言、开枪、观战的先后与焦点。另跑存活局至复盘，对照动作日志，按键重复、提前开枪、跳过或锁票两次都失败 | e2e | existing `e2e/hunter-handoff.ts`、`e2e/ticket-at-replay.ts` | Must |

直接前置为 012、013、019、022、024、025、026、032、033。使用固定种子、可控音频和时钟、同一局按版本排序的投影。区分读、心跳与写动作，按事件序号核验整条记录，不能用等待超时猜测放行。

## RFC-036: 樱花观星室、角色舞台与手账

F70 · CR-030。新截图与受控场景独立放在 observatory 系列文件，避免占用真实朗读的专用执行时段。保留 `tests/e2e/browsers.spec.ts`、`tests/perf/first-paint.spec.ts` 的现有回归。先完成第 1 行的过渡样板和 M-7 对照，保留自然布局的浏览器原图，再扩展到其他阶段。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/e2e/observatory.spec.ts` 固定三种轮廓、三种宽高和短句、300 字各一组，保存同局播放、结束、选中截图。检查可见行、可滚至句尾、逐字层唯一、选中后零写入，按 M-7 复核脸部、视线和选中对象 | e2e + M-7 | existing: tests/e2e/observatory.spec.ts | Should |
| 2 | `tests/client/ux-fixes-home.test.tsx`、`tests/e2e/home.spec.ts` 用五组视口检查自然落点、首焦点及手指命中。拦截模式读取失败、模型不可用、长名称、屠城切换、会话失败、重复确认和启动失败，核对请求顺序、载荷、次数及已知局号复用 | component + e2e | existing: tests/e2e/home.spec.ts | Should |
| 3 | `tests/client/event-panel.test.tsx`、`tests/e2e/observatory-journal.spec.ts` 在 1024、1366px 轮换三页，分别定位已入历史和仍在舞台的发言、无锚点票型。检查菜单另保留竞选、遗言与警徽。原位置返回、刷新笔记、同浏览器换局，复查请求不带私人笔记。复建 C-406，直接查 #65 仍能定位代发，找投前原话则跳过 #65，按本轮范围核实 #63 或明示缺失 | component + e2e | proposed: CR-032，原覆盖沿用 existing: tests/e2e/observatory-journal.spec.ts | Should |
| 4 | `tests/e2e/observatory-seats.spec.ts` 验证 360、390、1023px 无整页横滚，量 72px 上限和完整可见席数。手滑后连续换两名播报者，主动恢复跟随。静音无公开发言者时不得乱跳。打开手账后交接，操作提示和余时仍可见，焦点、草稿和时钟连续。含遗言转开枪、同时表态与警长专属行动，查 320px 高度下带频道与返回按钮时能读到原话。代发没有对应角色的台词、表情和发言高亮。双端保留标记及直接回查 | e2e | proposed: CR-032，原覆盖沿用 existing: tests/e2e/observatory-seats.spec.ts、tests/e2e/observatory-journal.spec.ts、tests/e2e/observatory-turn.spec.ts、tests/client/observatory-turn.test.ts | Should |
| 5 | `tests/client/previous-speech.test.tsx`、`tests/client/voice-input.test.tsx`、`tests/e2e/voice-input.spec.ts` 在四种发言阶段插入同轮、跨日、跳过及私密记录，核对上一句。假转写、299 至 300 字、长模型名、放大、横竖切换及可用高度缩小后均能编辑提交。真实软键盘另见 M-6。上一句不能取代发或来源存疑项，不跨轮凑句 | component + e2e | proposed: CR-032，原覆盖沿用 existing: tests/e2e/observatory-speech.spec.ts | Should |
| 6 | `tests/client/target-picker.test.tsx`、`tests/e2e/observatory-night.spec.ts` 输入 3 号预言家与八目标，实测两行，选 8 再移除。比对药量、独狼和多狼讨论、改票与非行动者等候，不能残留失效目标或表露他人身份。私密故障对无权席不产生可识别提示，真相与普通观战不混用 | component + e2e | proposed: CR-032，原覆盖沿用 existing: tests/e2e/observatory-night.spec.ts | Should |
| 7 | `tests/client/characters.test.tsx`、`tests/client/expression.test.tsx` 固定种子换身份与玩家席位，比对素材分配、可见状态及文字。检查危险操作与普通确认可区分，昼夜图层对照见 M-7 | component + M-7 | existing: tests/e2e/observatory.spec.ts | Should |
| 8 | `tests/client/a11y.test.tsx`、`tests/e2e/game-layout.ts` 采样昼夜文字实际合成底色，检查 4.5∶1、关键控件 44×44 CSS 像素和中心命中，含狼聊、狼票、上警、退水与定序。查身份卡后不能盲按提交，收起后主动操作一次仍只提交一次。只用键盘走通，含正反 Tab、Escape、减少动态效果及关闭后焦点。听感见 M-3 | component + e2e | existing: tests/e2e/game-layout.ts、tests/e2e/text-contrast.ts、tests/e2e/observatory-night.spec.ts、tests/e2e/observatory-turn.spec.ts、tests/e2e/observatory-targets.spec.ts | Should |
| 9 | `tests/perf/first-paint.spec.ts`、`tests/e2e/observatory.spec.ts` 、`tests/security/voice-pack-isolation.test.ts` 检查五次冷启动中位数、首屏网络与角色体积，分别拒绝头像、立绘和场景图，验证替代操作可用。模型和语音失败给出对应提示，审查字体与依赖清单 | performance + e2e | existing: tests/e2e/home.spec.ts、tests/e2e/observatory.spec.ts | Should |
| 10 | `tests/e2e/observatory-match.spec.ts` 用同一固定种子跑双端整局并切换前后台，存档阶段、思考、结算与动作次数。复跑 `browsers.spec.ts`、`voice.spec.ts`、`voice-tts.spec.ts`、`voice-input.spec.ts`、`replay.spec.ts`、`postmortem.spec.ts`，在 Chrome 上逐项报告 | e2e | existing: tests/e2e/observatory-match.spec.ts | Should |

组件验证补充 `tests/client/observatory.test.tsx`、`tests/client/home-entry.test.tsx`、`tests/client/journal.test.tsx`、`tests/client/seat-follow.test.tsx`，原有 Chrome 主路径和语音专项仍独立运行。

直接前置为 012、013、016、028、032、033、034、035。语音识别与播放使用替身，模型模式验证用本地协议响应。截图必须来自可操作页面，留下视口、浏览器、种子、语音与动作状态。先测自然视口，不能靠定位器自动滚动后截图掩盖初始遮挡。

## RFC-037: 复盘关键时刻、事件归属与原话回查

F71 · CR-030。沿用 `tests/server/replay.test.ts` 和 `tests/client/replay.test.tsx` 中的终局、旧快照及视角对照。新增证据只在终局构造，不能在局中接口上多出字段。

| Criterion | Test | Level | Exists? | Priority |
|---|---|---|---|---|
| 1 | `tests/client/event-panel.test.tsx`、`tests/server/replay.test.ts` 使用首夜无相位前的狼聊、准备、空夜、首日竞选、天亮前后开枪及连带事件、第二夜和第三夜。对照每条日期和可见性，不能用当前天数覆盖早期记录，也不能按相位前缀回到昨夜 | unit + component | existing | Should |
| 2 | `tests/shared/schemas.test.ts`、`tests/server/replay.test.ts` 用真实终局事件构造并解析四类证据，覆盖旧快照、错误引用、在局、未授权、释放局 410、无重开模式。比较每个接口的字段与错误，缺失不得触发收费或丢失历史 | integration | existing | Should |
| 3 | `tests/client/replay.test.tsx` 在身份分配、跳过、唱票、死亡及终局上依次筛选 4、2 号，确认无冒名气泡。另选 5 号发言，断言作者和原文不随观察者变化 | component | existing | Should |
| 4 | `tests/server/replay-thoughts.test.ts`、`tests/client/replay.test.tsx` 造同人多次发言、竞选、遗言、末票连带转场、投票重投、真人、降级、重复或缺少决策字段。以实际审计尾部的序号核对唯一配对，错误目标或仅有其他自由文本均不能出现对应动机 | integration + component | existing | Should |
| 5 | `tests/client/replay.test.tsx`、`tests/e2e/replay.spec.ts` 放逐前插入阶段切换与审计。验警长归票、PK 全跳过、连续平票、自曝、无证据各自默认落点。检查首屏对照优先级、独立回顾不改变选中节点，往返还原同一记录和位置 | component + e2e | existing | Should |
| 6 | `tests/server/replay.test.ts`、`tests/client/replay.test.tsx` 对照 2、9 投 3，警长 4 投 9 与一张弃权。另造移交警徽、重投、权重缺项、矛盾或重复，核对 4 与 3 个半票单位。缺证据时整轮只列原票，不能自行宣判放逐 | unit + component | existing | Should |
| 7 | `tests/client/replay.test.tsx`、`tests/e2e/postmortem.spec.ts` 注入不同截止序号的乱序响应。逐条对照 `data-replay-seq` 和正文，分别从菜单和快捷入口进入，核对单个面板、聚焦、提问与语音次数、返回位置和无资格局 | integration + e2e | existing | Should |
| 8 | `tests/e2e/replay.spec.ts`、`tests/client/spectator.test.tsx` 双端从翻牌进入，覆盖长文、离线无动机、键盘开关抽屉、后台恢复和再次开局。实际量正文与视口交集，确认翻牌不遮挡、未另开提问、重开不带上局记录 | e2e + component | existing | Should |
| 9 | `tests/server/replay-evidence.test.ts`、`tests/client/replay-integrity.test.tsx`、`tests/e2e/replay.spec.ts` 查首屏、独立回顾、手选、首投和重投。直接查看原记录仍可定位，代发与存疑项不作投前原话，不给默认动作补动机。对照离线同文与旧局歧义 | integration + component + e2e | proposed: CR-032 | Must |

补充文件均在 `tests/` 下。AC-1 见 `server/replay-chronology.test.ts` 和 `client/replay-i18n.test.tsx`，AC-2 见 `server/replay-contract.test.ts` 和 `fixtures/finished-replay.ts`，AC-3 见 `client/replay-ownership.test.tsx`，AC-4 至 6 见 `server/replay-evidence.test.ts` 与 `client/replay-evidence.test.tsx`。AC-7、8 另见 `client/replay-release.test.tsx`、`client/postmortem-voice.test.tsx` 及 `e2e/game.spec.ts`。保留旧快照用例，明确区分有引用和无引用的样本。

首轮返工补测仍按以上八项验收。AC-1 用带日期和无日期的旧公告。AC-2、4 的实际拒绝见 `tests/server/replay-thoughts.test.ts`，同轮降级和遗言转场见 `tests/server/replay-evidence.test.ts`，生产快照及错目标、跨日错配见 `tests/server/replay-production.test.ts` 和 `tests/client/replay-integrity.test.tsx`。AC-5 至 7 加入警徽移交、当前请求错序号及过期 410。AC-8 在 `tests/client/replay-release.test.tsx` 与 `tests/e2e/replay.spec.ts` 核对错过终局后的请求数、同局校验、128 字原话与理由首行同屏、键盘展开及重开。终局样本与音频替身见 `tests/fixtures/replay-view.ts` 和 `tests/helpers/postmortem-audio.ts`。

直接前置为 013、014、023、031、034。用可重放的事件序列和旧版快照各一套，并保留真实服务端生成快照的整合样例。复用已有赛后语音和请求替身，禁止新增模型推理。

第二轮返工补测仍沿用八项验收。AC-1、6 在 `tests/server/replay-live.test.ts` 用真实局内投影对照首夜、后续夜聊与准备，另测屠城撕徽前后的唱票和旧快照正文。在 `tests/client/event-panel.test.tsx` 区分可校准的旧记录与缺少日期的片段。AC-4、5、7、8 在 `tests/client/curtain-call.test.tsx` 检查收起后的焦点，`tests/e2e/browsers.spec.ts` 调用 `tests/e2e/replay-readability.ts`，用 Chrome 检查滚轮点入、键盘重看、时间线保位、长原话配短理由、用量摘要加独立回顾。与 `tests/e2e/replay.spec.ts` 共用真实结算、释放快照及首末行可读性断言。进入后先验两段首行及焦点，再主动滚动。

第三轮返工在 `tests/client/replay-integrity.test.tsx` 追加 AC-4、5，覆盖末条仍是发言的可解析快照，分别保留和移除末次动机。核对首屏独立配对、当前节点、本人主动选择、没有配对时的唱票或终局、同一条原话不误标为另一段。AC-7、8 在 `tests/client/replay-evidence.test.tsx` 断言推理跳转焦点，在 `tests/e2e/replay-readability.ts` 的真实谢幕路径上逐个点击身份、视角和推理，覆盖 Escape 与关闭键还焦点、下次键盘导航。沿用 Chrome 原始用例。

第四轮返工补 AC-4、5、7、8 的回归。`tests/client/replay-integrity.test.tsx` 同时断言回顾卡片和主动选择后卡片内部的可见作者与无障碍名称。`tests/e2e/browsers.spec.ts` 调用 `tests/e2e/replay-gestures.ts`，用释放后的真实快照进入完整复盘，在 360×720、1280×800 下查验重开按钮中心上方的遮罩和关后原位命中，单击、双击、连续触摸都不得建局。三个抽屉按住回车关闭后焦点归还，松开再按能重开，主动再来一局只建局和启动各一次，并确认新牌桌可见、旧菜单已关且没有报错。

### 本批仍需人工核对

自动化不能判定真人读屏听感、软键盘手感或人物表情是否清晰。分别按 §4 的 M-3、M-6、M-7 留证，未做的环境逐项写明。可邀请五位新玩家尝试辨认当前说话者、找到旧发言并解释一次锁票，四位能独立完成可作为观察参考。该试玩建议不替代可复现用例，也不增加发布门槛。
