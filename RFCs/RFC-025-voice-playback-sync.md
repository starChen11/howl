# RFC-025 · 语音播报同步与 Galgame 发言界面

**Features**: F60
**Depends on**: RFC-011, RFC-012, RFC-018
**Rules**: ARCH-1, ARCH-9, SEC-1, SEC-5, RUL-20, RUL-21
**Complexity**: Large
**Status**: Reviewed

## 1. 摘要

让 AI 语音播报与回合推进同步：AI 轮次照常由服务端计时推进；只有把操作权交给真人玩家前，才等待客户端播放完成。语音播放期间客户端发心跳，连续 15 秒无心跳自动放行；真人行动计时从放行后开始。界面改为 Galgame 式当前台词视图，点击/Enter/空格切到下一条。

## 2. 边界

- 不改 `src/engine/`；不新增游戏规则事件。
- 服务端只等待**真人操作前**；AI 轮次、狼聊、投票、夜间行动不等待。
- 语音关闭、浏览器不支持、播放失败 -> 不等待，保持纯文字流程。
- 只播当前玩家可见的事件：public + 自己的 private；狼聊只给狼。
- 音频数据不进入事件流、不进入 AI 上下文、不改变对局状态。

## 3. 服务端设计

### 3.1 VoiceGate

每个对局一个内存门闸：

```text
enabled  语音同步是否开启
playing  浏览器是否仍在播
lastSeen 最近心跳时间
lastSeq  已播到的公开事件序号
```

客户端上报：

```http
POST /api/games/:id/voice
{ "status": "playing" | "played" | "off", "seq": 42 }
```

- `playing`：更新心跳，服务端继续等；
- `played`：队列清空，放行；
- `off`：关闭同步，立即放行；
- 超过 15 秒无心跳：视为客户端失联，自动放行。

### 3.2 等待点

只在 `playerAction` 读取输入前调用 `VoiceGate.waitForPlayback()`：

- 下一位是 AI：不经过该函数；
- 下一位是真人：等待；
- 放行后才启动/计算真人本轮计时；
- 测试不注入 gate 时行为与现在完全一致。

### 3.3 鉴权

沿用游戏会话；只允许当前 session 的 gameId。非法 status/seq 返回 400；不存在或不属于会话返回 404。

## 4. 客户端设计

### 4.1 语音队列

- 从 `publicEvents` + 可见 `privateEvents` 取 `SPEECH` / `LAST_WORDS` / `WOLF_CHAT_POSTED`；
- 跳过玩家自己的输入；
- 按 `seq` 排序，维护 `current` + `queue`；
- `utterance.onend` / 音频 `ended` -> 下一条；
- 队列空 -> `POST voice {status:'played'}`；
- 播放中每 5 秒 `POST voice {status:'playing'}`；
- 关闭开关 -> `cancel()` + `POST voice {status:'off'}`；
- 浏览器无 `speechSynthesis` 或浏览器语音报错 -> `off`，不影响文字。
  RFC-027 的本地 TTS 失败可按已接受的 CR-022 回退浏览器语音；只有回退也不可用/失败才 `off`。

### 4.2 Galgame 界面

- 当前发言者座位 + 台词作为主内容；
- 点击/Enter/空格：`cancel()` 当前 -> 下一条；
- 显示「第 i / n 条」；
- 队列未清空时不显示真人输入区（服务端门闸兜底）；
- 保留字幕、身份侧栏、事件面板；关键结果弹窗不抢语音焦点；
- 无障碍：按钮可聚焦、键盘可推进；不隐藏读屏公告。

## 5. 验收标准

1. AI 阶段仍按原计时推进；进入真人操作前才等待。
2. 客户端 `playing` 心跳期间服务端保持等待；正常长语音不被固定时长切断。
3. 15 秒无心跳自动放行，并可在界面提示“语音同步超时，已继续”。
4. `played` 后真人计时从头开始，不把播报时间算进玩家 120 秒。
5. 点击/Enter/空格会停止当前播报并播下一条；队列空后不再发送 `playing`。
6. 语音关闭、浏览器不支持、浏览器语音失败立即 `off`，对局不阻塞；
   sidecar/音频失败时按 RFC-027 先回退浏览器语音。
7. 只播当前玩家可见内容；非狼玩家永远收不到狼聊语音。
8. 不改 `src/engine/`；引擎测试不受影响。
9. 现有文字流程、复盘、投票、夜间行动回归全绿。

## 6. 测试计划

见 `TEST-STRATEGY.md` 的 RFC-025 小节。

## 7. 非目标

- 不做真人实时语音房；
- 不做 CosyVoice/FunASR 模型部署（浏览器语音是当前实现，后续可替换为音频接口）；
- 不做语音克隆/音色训练；
- 不做服务端保存音频。

## Implementation Notes

> CR-030（2026-12-21）联动说明，原验收不变。RFC-026、035 复用既有语音状态，改变普通投票的客户端可操作时点与补听提示。播放心跳、失联放行、非本人阶段的时钟与降级链沿用现有约定。上方队列清单还应含竞选和警长 PK 的 `SHERIFF_SPEECH`，仍排除本人发言与跳过，按 RFC-022 和 RFC-035 §2 处理。

2026-12-09 首轮实现：

- 新增 `src/server/channels/voice.ts` 的 `VoiceGate` 与 `ChannelRegistry.voiceFor`；
- 新增 `POST /api/games/:id/voice`（鉴权沿用游戏会话）；
- `playerAction` 在真人输入前等待 `VoiceGate`；放行后使用完整阶段时长；
- `GameLoop` 注入每局 gate；
- 客户端新增 `ApiClient.voiceStatus`、`VoiceStage` 队列与 Galgame 主内容；
- 语音只在当前玩家可见的 public/private 事件里取，跳过玩家自己的发言；
- 当前仍使用浏览器 `speechSynthesis`，CosyVoice/FunASR 模型 sidecar 不在本 RFC 范围内。

未完成 / 待评审：
- `TEST-STRATEGY.md` 中部分 planned 测试（e2e、完整 UI 队列）尚未落；
- 浏览器真人流程需要手工验收；
- 因此状态保持 `In progress`，不标 `Implemented`。

### CR-020（2026-12-15）

把「语音播完才计时」扩展为完整的真人回合门闸：新增 `TurnGate` 与
`POST /api/games/:id/turn`（`ready` / `blocked`，blocked 兼心跳）；`playerAction`
在语音播完后等客户端确认阻塞弹窗关闭、输入区可操作，再开始本轮倒计时。连续 15 秒无
心跳按失联放行；刷新不重置已开始的回合。

### CR-021（2026-12-15）

语音默认自动下一条：每 500ms 检查 `speechSynthesis.speaking`，不在播时才推进（不再按文本长度硬切）；
设置菜单可关闭，关闭后语音结束与看门狗也不自动切。另补了女巫等阻塞门闸和回合计时接线。

### 2026-12-16 收口送审

用户选择先补 RFC-025 的收尾/评审再继续 RFC-027。既有实现（VoiceGate、`/voice`、
`/turn`、VoiceStage/TurnGate、可见性过滤和自动下一条）已在 main；本轮将其状态置
`Implemented` 送独立评审核验。`TEST-STRATEGY.md` 的 RFC-025 小节仍按最初计划记录，
评审会按当前测试实际覆盖逐条指出缺口。

### 2026-12-16 Round 1 阻塞修复（进行中）

- 删除按字数的 watchdog：长时间 `speechSynthesis.speaking === true` 不再被 60s/120s 截断；
  `tests/client/voice-stage.test.tsx` 加 300 字、120s 的回归锁。
- `VoiceGate.waitForPlayback()` 不再重置 `lastSeen`；静默 16s 后再等待会立即按超时放行。
- 无语音能力/`speak()` 抛错时立即 `off`、清空队列并退出舞台；`autoAdvance=false` 也不再挂着
  playing 心跳。卸载时 `onCurrentChange(null)`，关闭语音不会把后续文字永久过滤；
  current 切换不再经 effect cleanup 瞬时清 `voiceActive`。
- 删除 AI `SPEECH` 提交前的 `waitForPlayback()`：AI 轮次不再被客户端语音阻塞。
- `/voice` 与 `/turn` 缺 body 返回 400，`/voice` 的非整数/负 seq 返回 400（`games.ts`）。
- 新增 `voice-gate.test.ts` 的失联后 wait 用例与 `voice-stage.test.tsx` 三个阻塞回归用例；
  unit/client 114 files / 1071 tests 通过。测试计划中 orchestrator、路由、e2e 的缺口仍待补。
- Round 2 送审补充：新增 `voice-http.test.ts`（缺 body/非法 seq 400、合法 200、跨会话 404，
  `/turn` 缺 body 400）；修复已覆盖原 B1–B6；unit/client 115 files / 1073 tests 通过。
- Round 3 送审补充：`speechSynthesis.onerror` 立即 off；队列非空时不短暂报
  `onActiveChange(false)`；`/voice` `/turn` 共用 `VoiceStatusBodySchema` /
  `TurnStatusBodySchema`，客户端复用共享状态类型；新增
  `voice-wait-placement.test.ts` 锁住 AI 路径无 `waitForPlayback`。
- C-245 的口径按已接受的 CR-022 统一：本地 TTS/音频失败先回退浏览器语音；
  浏览器语音本身不可用、抛错或 `onerror` 才 `off`。已同步 §4.1 / AC6。
- Round 4 送审补充：`PRD.md` FR-44、`FEATURES.md` F60 AC5、`RFCs/RFC-027` §3.5、
  `changes/CHANGE-REQUEST-022.md` §7 已按同一口径同步，修复 C-246 的文档冲突。
- Round 5 送审补充：`voice-stage.test.tsx` 新增点击/Enter 推进并 `played` 的回归锁；
  TEST-STRATEGY 的语音心跳、失联、点击推进、无语音/异常 off 条目改为 existing。
- Round 6 送审补充：心跳等待期间先断言 Promise 未 settle；VoiceStage 用 3 条消息
  覆盖点击/Enter/空格，断言 `cancel()` 被调用；新增 `speak()` 抛错立即 off 的用例。
- Round 7 送审补充：cancel 断言改为次数 2（advance + cleanup）；心跳跨过 15 秒截止线
  后仍 pending（验证续期）；orchestrator 源码守卫先剥注释再匹配。
- Round 8 送审补充：新增 `voice-visibility.test.ts`（狼聊只对狼、预言家信息不可见），
  TEST-STRATEGY 第 7 行改为 existing，RFC-025 测试统计改为 10 | 6 | 4。
- 2026-12-16 用户确认：**F61「玩家语音输入」从 RFC-025 移出，另立 RFC-028**。
  RFC-025 只覆盖 F60 的语音播报同步与 Galgame 界面；C-243 随此次范围裁决关闭。
