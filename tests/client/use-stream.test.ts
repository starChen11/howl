import { describe, expect, it } from 'vitest';
import { StreamMessageSchema } from '@shared/stream';

import {
  initialStreamState,
  markStreamSynced,
  markUnstable,
  reconcileStreamWithVersion,
  streamReducer,
} from '@client/use-stream';

it('只有同一条未定稿能被撤销，已确认的原话、其他席位和告警保留', () => {
  const draft = streamReducer(
    { ...initialStreamState, warned: true },
    { type: 'delta', id: 17, seat: 3, text: '保留' },
  );
  const cancel = StreamMessageSchema.parse({ type: 'thinking', cancelled: true, id: 17, seat: 3 });
  expect(streamReducer(draft, cancel)).toMatchObject({
    phase: 'idle',
    warned: true,
    text: '',
    firstDeltaAt: null,
  });
  expect(streamReducer(draft, { type: 'thinking', id: 17, seat: 4, cancelled: true })).toBe(draft);
  const done = streamReducer(draft, { type: 'done', id: 17, seat: 3, text: '确定' });
  expect(streamReducer(done, cancel)).toBe(done);
});

/**
 * RFC-010 §5 AC-1 / 2 / 4 / 5（客户端侧）：纯状态机。
 *
 * 不依赖 DOM：`useStream` 的实现是 reducer，界面只负责渲染它的字段。
 */

it('首次补位保留本轮原因与阶段，超窗同步不丢失获准的警告', () => {
  const signup = {
    type: 'degraded',
    id: 12,
    seat: 2,
    phase: 'DAY_SHERIFF_SIGNUP',
    reason: 'timeout',
    consecutive: 1,
  } as const;
  const first = streamReducer(initialStreamState, signup);
  expect(first.warned).toBe(false);
  expect(first.latestFallback).toEqual(signup);
  const gap = streamReducer(first, {
    type: 'error',
    id: 12,
    message: 'SNAPSHOT_REQUIRED',
    warned: true,
  });
  const synced = markStreamSynced(gap, { version: 30, streamSeq: 31 });
  expect(synced.warned).toBe(true);
  expect(streamReducer(synced, signup)).toBe(synced);
  expect(streamReducer(first, { type: 'error', id: 12, message: 'SNAPSHOT_REQUIRED' }).warned).toBe(
    false,
  );
});

describe('AC-4 · thinking 与 speaking 可区分', () => {
  it('thinking 之后 phase=thinking，首个 delta 之后变成 speaking', () => {
    let state = streamReducer(initialStreamState, { type: 'thinking', id: 1, seat: 3 });
    expect(state.phase).toBe('thinking');
    expect(state.sawThinking).toBe(true);

    state = streamReducer(state, { type: 'delta', id: 1, seat: 3, text: '我' }, 1_800);
    expect(state.phase).toBe('speaking');
    expect(state.text).toBe('我');
    expect(state.firstDeltaAt).toBe(1_800);
  });
});

describe('AC-2 · 逐字累加，done 之前已有中间态', () => {
  it('两个 delta 之后 text 是中间态，done 才补全', () => {
    let state = streamReducer(initialStreamState, {
      type: 'delta',
      id: 1,
      seat: 3,
      text: '我觉得',
    });
    expect(state.text).toBe('我觉得');

    state = streamReducer(state, { type: 'delta', id: 1, seat: 3, text: ' 2 号像' });
    expect(state.text).toBe('我觉得 2 号像');
    expect(state.phase).toBe('speaking');

    state = streamReducer(state, { type: 'done', id: 2, seat: 3, text: '我觉得 2 号像狼' });
    expect(state.phase).toBe('done');
    expect(state.text).toBe('我觉得 2 号像狼');
  });
});

describe('AC-5 · 重连不重复渲染', () => {
  it('id 不大于已知 id 的消息被丢弃', () => {
    const state = streamReducer(initialStreamState, { type: 'done', id: 5, seat: 1, text: 'a' });
    const replay = streamReducer(state, { type: 'done', id: 5, seat: 1, text: 'b' });

    expect(replay.text).toBe('a');
    expect(replay.lastId).toBe(5);
  });
});

describe('降级与错误', () => {
  it('degraded 把 phase 置为 degraded；error 置为 error', () => {
    const degraded = streamReducer(initialStreamState, { type: 'degraded', id: 1, seat: 2 });
    expect(degraded.phase).toBe('degraded');

    const errored = streamReducer(degraded, { type: 'error', id: 2, message: '超时' });
    expect(errored.phase).toBe('error');
  });

  it('markUnstable 在第 3 次后置位，且只置一次', () => {
    const once = markUnstable(initialStreamState, 3);
    expect(once.warned).toBe(true);
    expect(markUnstable(initialStreamState, 2).warned).toBe(false);
  });
});

describe('C-89 · 跨发言必须重置正文与首字时间', () => {
  it('第二段发言的 text 不含第一段，firstDeltaAt 重新计', () => {
    let state = streamReducer(initialStreamState, { type: 'thinking', id: 1, seat: 3 });
    state = streamReducer(state, { type: 'delta', id: 1, seat: 3, text: '第一段' }, 200);
    state = streamReducer(state, { type: 'done', id: 1, seat: 3, text: '第一段' });

    state = streamReducer(state, { type: 'thinking', id: 2, seat: 4 });
    state = streamReducer(state, { type: 'delta', id: 2, seat: 4, text: '第二' }, 900);

    expect(state.text).toBe('第二');
    expect(state.firstDeltaAt).toBe(900);
  });

  it('没有 thinking 直接来的 delta（缓存命中）也按新发言处理', () => {
    let state = streamReducer(
      initialStreamState,
      { type: 'delta', id: 5, seat: 1, text: '甲' },
      100,
    );
    state = streamReducer(state, { type: 'delta', id: 9, seat: 2, text: '乙' }, 300);

    expect(state.text).toBe('乙');
    expect(state.firstDeltaAt).toBe(300);
  });
});

describe('C-89 · done 也要按段重置，且不抹掉已收到的正文', () => {
  it('上一段有 thinking+delta，下一段只有 done：sawThinking 与 firstDeltaAt 归零', () => {
    let state = streamReducer(initialStreamState, { type: 'thinking', id: 1, seat: 3 });
    state = streamReducer(state, { type: 'delta', id: 1, seat: 3, text: '第一段' }, 200);
    state = streamReducer(state, { type: 'done', id: 1, seat: 3, text: '第一段' });

    state = streamReducer(state, { type: 'done', id: 2, seat: 4, text: '第二段' });

    expect(state.sawThinking).toBe(false);
    expect(state.firstDeltaAt).toBeNull();
    expect(state.text).toBe('第二段');
  });

  it('空文本的 done（跳过发言）不抹掉已收到的正文', () => {
    let state = streamReducer(initialStreamState, {
      type: 'delta',
      id: 5,
      seat: 1,
      text: '我说完',
    });
    state = streamReducer(state, { type: 'done', id: 5, seat: 1, text: '' });

    expect(state.text).toBe('我说完');
  });

  it('不同 id 的 done 会重新开始一段（不是把上一段长文覆盖成一句话就完事）', () => {
    let state = streamReducer(initialStreamState, { type: 'delta', id: 5, seat: 1, text: '甲' });
    state = streamReducer(state, { type: 'done', id: 9, seat: 2, text: '乙' });

    expect(state.text).toBe('乙');
    expect(state.speechId).toBe(9);
  });
});

describe('C-96 · 断线重连时同 id 的 thinking 重置正文（整段重放）', () => {
  it('重放同一段发言不会把正文接成两遍', () => {
    let state = streamReducer(initialStreamState, { type: 'delta', id: 15, seat: 3, text: '我' });
    state = streamReducer(state, { type: 'delta', id: 15, seat: 3, text: '觉得' });

    // 整段重放：先来同 id 的 thinking，再来同样的 delta
    state = streamReducer(state, { type: 'thinking', id: 15, seat: 3 });
    state = streamReducer(state, { type: 'delta', id: 15, seat: 3, text: '我' });
    state = streamReducer(state, { type: 'delta', id: 15, seat: 3, text: '觉得' });

    expect(state.text).toBe('我觉得');
    expect(state.phase).toBe('speaking');
  });
});

describe('C-98 · 降级提示不能清空短句', () => {
  it('done(15, 短句) 后紧接 degraded(16)，正文与最后的 phase 都合理', () => {
    let state = streamReducer(initialStreamState, { type: 'thinking', id: 15, seat: 2 });
    state = streamReducer(state, { type: 'done', id: 15, seat: 2, text: '我先过。' });
    state = streamReducer(state, { type: 'degraded', id: 16, seat: 2 });

    expect(state.text).toBe('我先过。');
    expect(state.phase).toBe('degraded');
    expect(state.lastId).toBe(16);
  });
});

describe('AC-12 · 连续 3 次降级 → warned（降级消息带 consecutive 时调用 markUnstable）', () => {
  it('前两次不告警，第 3 次置 warned', () => {
    let state = streamReducer(initialStreamState, {
      type: 'degraded',
      id: 1,
      seat: 2,
      consecutive: 1,
    });
    expect(state.warned).toBe(false);

    state = streamReducer(state, { type: 'degraded', id: 2, seat: 2, consecutive: 2 });
    expect(state.warned).toBe(false);

    state = streamReducer(state, { type: 'degraded', id: 3, seat: 2, consecutive: 3 });
    expect(state.warned).toBe(true);
    expect(state.phase).toBe('degraded');
  });
});

describe('RFC-010 C1 · 失败草稿与迟到增量', () => {
  it('done 的最终短句替换流式草稿，之后同 id 的迟到 delta 被丢弃', () => {
    let state = streamReducer(initialStreamState, {
      type: 'delta',
      id: 15,
      seat: 3,
      text: '失败草稿',
    });
    expect(state.text).toBe('失败草稿');

    state = streamReducer(state, { type: 'done', id: 15, seat: 3, text: '我先过。' });
    expect(state.phase).toBe('done');
    expect(state.text).toBe('我先过。');

    state = streamReducer(state, { type: 'delta', id: 15, seat: 3, text: '迟到草稿' });
    expect(state.phase).toBe('done');
    expect(state.text).toBe('我先过。');
    expect(state.speechId).toBe(15);
  });

  it('降级消息在短句终稿之后保留正文，并清空草稿残留', () => {
    let state = streamReducer(initialStreamState, {
      type: 'delta',
      id: 15,
      seat: 2,
      text: '半句',
    });
    state = streamReducer(state, { type: 'done', id: 15, seat: 2, text: '我先过。' });
    state = streamReducer(state, {
      type: 'degraded',
      id: 16,
      seat: 2,
      phase: 'DAY_SPEECH',
      fallbackText: '我先过。',
      consecutive: 1,
    });
    expect(state.text).toBe('我先过。');
    expect(state.fallbackText).toBe('我先过。');
    expect(state.phase).toBe('degraded');
    expect(state.lastId).toBe(16);
  });
});

describe('RFC-010 C1 · 连续三次最终补位后的恢复与重复回放', () => {
  it('三次降级告警一次，成功后不清告警；重复回放同一批重连帧状态稳定', () => {
    const frames = [
      { type: 'done', id: 1, seat: 3, text: '我先过。', speechSource: 'system' },
      {
        type: 'degraded',
        id: 2,
        seat: 3,
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        consecutive: 1,
        speechSeq: 1,
      },
      { type: 'done', id: 3, seat: 4, text: '没什么好说的。', speechSource: 'system' },
      {
        type: 'degraded',
        id: 4,
        seat: 4,
        phase: 'DAY_SPEECH',
        fallbackText: '没什么好说的。',
        consecutive: 2,
        speechSeq: 3,
      },
      { type: 'done', id: 5, seat: 5, text: '我再看一轮。', speechSource: 'system' },
      {
        type: 'degraded',
        id: 6,
        seat: 5,
        phase: 'DAY_SPEECH',
        fallbackText: '我再看一轮。',
        consecutive: 3,
        speechSeq: 5,
      },
      { type: 'done', id: 7, seat: 6, text: '我认真说一句。', speechSource: 'speaker' },
      { type: 'done', id: 9, seat: 7, text: '我先过。', speechSource: 'system' },
      {
        type: 'degraded',
        id: 10,
        seat: 7,
        phase: 'DAY_SPEECH',
        fallbackText: '我先过。',
        consecutive: 1,
        speechSeq: 9,
      },
    ] as unknown[];
    let state = initialStreamState;
    for (const message of frames) state = streamReducer(state, message as never, 1);
    expect(state.warned).toBe(true);
    expect(state.text).toBe('我先过。');
    expect(state.phase).toBe('degraded');
    expect(state.lastId).toBe(10);
    expect(state.fallbackText).toBe('我先过。');

    const stable = state;
    for (const message of frames) state = streamReducer(state, message as never, 1);
    expect(state).toEqual(stable);
    expect(state.warned).toBe(true);
  });

  it('中途成功后连续计数从 1 重计，三次之前不误报，第三次才警告', () => {
    const frames = [
      { type: 'degraded', id: 1, seat: 2, consecutive: 1 },
      { type: 'degraded', id: 2, seat: 2, consecutive: 2 },
      { type: 'done', id: 3, seat: 3, text: '恢复发言。' },
      { type: 'degraded', id: 4, seat: 4, consecutive: 1 },
      { type: 'degraded', id: 5, seat: 4, consecutive: 2 },
    ] as unknown[];
    let state = initialStreamState;
    for (const message of frames) state = streamReducer(state, message as never, 1);
    expect(state.warned).toBe(false);
    expect(state.phase).toBe('degraded');

    state = streamReducer(state, { type: 'degraded', id: 6, seat: 4, consecutive: 3 }, 1);
    expect(state.warned).toBe(true);
  });
});

describe('过麦清稿与版本交接 · reconcileStreamWithVersion / markStreamSynced', () => {
  it('半句草稿后直跳：已提交版本覆盖草稿序号时立即清空草稿，迟到 delta 不复活', () => {
    let state = streamReducer(initialStreamState, { type: 'thinking', id: 36, seat: 3 });
    state = streamReducer(state, { type: 'delta', id: 36, seat: 3, text: '我觉得 2 号' }, 100);
    state = markUnstable(state, 3);

    // 仍在流式发言（version=35 < 36）时，正常逐字草稿不得被清掉。
    state = reconcileStreamWithVersion(state, 35);
    expect(state.phase).toBe('speaking');
    expect(state.text).toBe('我觉得 2 号');

    // 引擎提交 SPEECH_SKIPPED(36) → 投影 version=36 到达 → 清空草稿并保留 warned/lastId。
    state = reconcileStreamWithVersion(state, 36);
    expect(state.phase).toBe('idle');
    expect(state.seat).toBeNull();
    expect(state.text).toBe('');
    expect(state.speechId).toBeNull();
    expect(state.warned).toBe(true);
    expect(state.lastId).toBe(36);
    expect(state.committedVersion).toBe(36);

    // 迟到的同序号草稿和思考信号被 committedVersion 拦截。
    state = streamReducer(state, { type: 'delta', id: 36, seat: 3, text: '迟到半句' }, 200);
    expect(state.phase).toBe('idle');
    expect(state.text).toBe('');

    // 下一位发言（id=37 > 36）正常逐字。
    state = streamReducer(state, { type: 'thinking', id: 37, seat: 4 });
    state = streamReducer(state, { type: 'delta', id: 37, seat: 4, text: '轮到我' }, 300);
    expect(state.phase).toBe('speaking');
    expect(state.seat).toBe(4);
    expect(state.text).toBe('轮到我');
  });

  it('过期轮询的旧版本不得倒退 committedVersion，也不得清除更新的草稿', () => {
    let state = reconcileStreamWithVersion(initialStreamState, 36);
    state = streamReducer(state, { type: 'delta', id: 37, seat: 4, text: '新草稿' }, 100);

    state = reconcileStreamWithVersion(state, 30);
    expect(state.committedVersion).toBe(36);
    expect(state.phase).toBe('speaking');
    expect(state.text).toBe('新草稿');

    // 旧草稿（35 <= 36）仍被拦截。
    state = streamReducer(state, { type: 'delta', id: 35, seat: 2, text: '旧草稿' }, 120);
    expect(state.text).toBe('新草稿');
  });

  it('已提交版本不抹掉已定稿的 done / degraded，也不拦截紧随而来的终稿与降级公告', () => {
    let state = streamReducer(initialStreamState, { type: 'delta', id: 36, seat: 3, text: '半句' });
    state = reconcileStreamWithVersion(state, 36);
    expect(state.phase).toBe('idle');

    // 真实发言的 done(36) 与跨转场后的 degraded(38) 晚于轮询到达，仍能完整接收。
    state = streamReducer(state, {
      type: 'done',
      id: 36,
      seat: 3,
      text: '我先过。',
      speechSource: 'system',
    });
    expect(state.phase).toBe('done');
    expect(state.speechSource).toBe('system');

    state = streamReducer(state, {
      type: 'degraded',
      id: 38,
      seat: 3,
      fallbackText: '我先过。',
      speechSeq: 36,
      consecutive: 3,
    });
    expect(state.phase).toBe('degraded');
    expect(state.warned).toBe(true);

    // 后续版本推进不会抹掉 degraded / warned。
    state = reconcileStreamWithVersion(state, 40);
    expect(state.phase).toBe('degraded');
    expect(state.warned).toBe(true);
    expect(state.fallbackText).toBe('我先过。');
  });

  it('超窗 error 即使 id 小于当前 lastId 也能显式进入 error 态且不倒退 lastId，同步后恢复', () => {
    let state = streamReducer(initialStreamState, {
      type: 'done',
      id: 36,
      seat: 3,
      text: '已收发言',
      speechSource: 'speaker',
    });
    state = markUnstable(state, 3);

    state = streamReducer(state, {
      type: 'error',
      id: 1,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 250,
    });
    expect(state.phase).toBe('error');
    expect(state.lastId).toBe(36);
    expect(state.errorMessage).toBe('SNAPSHOT_REQUIRED');
    expect(state.resumeAfter).toBe(250);

    state = markStreamSynced(state, { version: 45, streamSeq: 250 });
    expect(state.phase).toBe('idle');
    expect(state.errorMessage).toBeNull();
    expect(state.resumeAfter).toBeNull();
    expect(state.committedVersion).toBe(45);
    expect(state.lastId).toBe(250);
    expect(state.warned).toBe(true);
  });

  it('C-481 · 快照交接后同序号重说保留否定前缀与首字时间，终稿幂等且不同席位同序号不串字', () => {
    let state = streamReducer(
      initialStreamState,
      { type: 'delta', id: 36, seat: 3, text: '作废旧稿' },
      50,
    );
    state = streamReducer(state, {
      type: 'error',
      id: 1,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 36,
    });
    state = markStreamSynced(state, { version: 35, streamSeq: 36 });
    expect(state.phase).toBe('idle');
    expect(state.text).toBe('');
    expect(state.lastId).toBe(36);

    state = streamReducer(state, { type: 'thinking', id: 36, seat: 3 }, 100);
    expect(state.phase).toBe('thinking');
    state = streamReducer(state, { type: 'delta', id: 36, seat: 3, text: '不是' }, 120);
    expect(state.phase).toBe('speaking');
    expect(state.text).toBe('不是');
    expect(state.firstDeltaAt).toBe(120);

    state = streamReducer(state, { type: 'delta', id: 36, seat: 3, text: '我投的。' }, 180);
    expect(state.text).toBe('不是我投的。');
    expect(state.firstDeltaAt).toBe(120);

    state = streamReducer(
      state,
      { type: 'done', id: 36, seat: 3, text: '不是我投的。', speechSource: 'speaker' },
      240,
    );
    expect(state.phase).toBe('done');
    expect(state.text).toBe('不是我投的。');
    expect(state.firstDeltaAt).toBe(120);

    // 重复终稿幂等，不覆盖也不重置首字时间。
    expect(
      streamReducer(
        state,
        { type: 'done', id: 36, seat: 3, text: '不是我投的。', speechSource: 'speaker' },
        300,
      ),
    ).toBe(state);

    // 不同席位复用同序号 delta 时不拼接上一席位的半句。
    let crossSeat = streamReducer(
      initialStreamState,
      { type: 'delta', id: 40, seat: 3, text: '旧席' },
      10,
    );
    crossSeat = streamReducer(crossSeat, { type: 'delta', id: 40, seat: 4, text: '新席' }, 20);
    expect(crossSeat.seat).toBe(4);
    expect(crossSeat.text).toBe('新席');
    expect(crossSeat.firstDeltaAt).toBe(20);
  });

  it('CR-032 · 断点 37 半句与完整客户端：补回「我不同意」或快照恢复后无缝续播 38 且保留首字时序', () => {
    const done37 = {
      type: 'done',
      id: 37,
      seat: 3,
      text: '我不同意',
      speechSource: 'speaker',
    } as const;
    const done38 = {
      type: 'done',
      id: 38,
      seat: 4,
      text: '首嗯',
      speechSource: 'speaker',
    } as const;
    const half37 = streamReducer(
      streamReducer(initialStreamState, { type: 'thinking', id: 37, seat: 3 }),
      { type: 'delta', id: 37, seat: 3, text: '我' },
      100,
    );
    const full37 = streamReducer(half37, done37, 150);

    // 路径 A：补回 37 终稿后再播 38，半句补全且完整客户端幂等跳过 37。
    const halfDone = streamReducer(half37, done37, 200);
    expect(halfDone).toMatchObject({
      phase: 'done',
      speechId: 37,
      text: '我不同意',
      firstDeltaAt: 100,
    });
    expect(streamReducer(full37, done37, 200)).toBe(full37);

    // 路径 B：37 被 38 的 199 增量挤出后收到 SNAPSHOT_REQUIRED(resumeAfter=38)，快照恢复后续播 38。
    const gap = {
      type: 'error',
      id: 37,
      message: 'SNAPSHOT_REQUIRED',
      resumeAfter: 38,
    } as const;
    for (const start of [half37, full37]) {
      let state = streamReducer(start, gap, 210);
      state = markStreamSynced(state, { version: 37, streamSeq: 38 });
      expect(state).toMatchObject({
        phase: 'idle',
        committedVersion: 37,
        lastId: 38,
        errorMessage: null,
      });
      // 迟到 37 终稿或草稿均被拦截，不回退也不污染 38。
      expect(streamReducer(state, done37, 220)).toBe(state);
      state = streamReducer(state, { type: 'thinking', id: 38, seat: 4 }, 230);
      state = streamReducer(state, { type: 'delta', id: 38, seat: 4, text: '首' }, 240);
      state = streamReducer(state, { type: 'delta', id: 38, seat: 4, text: '嗯' }, 260);
      expect(state).toMatchObject({
        phase: 'speaking',
        seat: 4,
        speechId: 38,
        text: '首嗯',
        firstDeltaAt: 240,
      });
      state = streamReducer(state, done38, 300);
      expect(state).toMatchObject({
        phase: 'done',
        seat: 4,
        speechId: 38,
        text: '首嗯',
        firstDeltaAt: 240,
      });
      // 终稿去重。
      expect(streamReducer(state, done38, 320)).toBe(state);
    }
  });
});
