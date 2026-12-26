import { describe, expect, it } from 'vitest';

import { initialStreamState, markUnstable, streamReducer } from '@client/use-stream';

/**
 * RFC-010 §5 AC-1 / 2 / 4 / 5（客户端侧）：纯状态机。
 *
 * 不依赖 DOM：`useStream` 的实现是 reducer，界面只负责渲染它的字段。
 */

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
