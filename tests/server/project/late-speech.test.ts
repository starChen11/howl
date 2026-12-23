import { expect, it } from 'vitest';
import { step } from '@engine/step';
import { replay } from '@engine/replay';
import { SEAT_IDS } from '@shared/domain';
import type { GameEventMap } from '@shared/events';
import { project } from '@server/project';
import { buildUserMessage } from '@server/llm/prompts/base';
import { sheriffSignupTrace, skipSheriffElection } from '../../fixtures/sheriff';
import { sentPrompt } from '../../helpers/sent-prompt';

function trace(source?: 'speaker' | 'system' | 'uncertain') {
  const start = sheriffSignupTrace();
  const day = skipSheriffElection(start.state);
  const turn = step(day.state, { type: 'SPEECH', ts: 300, seat: 7, text: '我先过。' });
  const first = turn.events[0];
  if (first?.type !== 'SPEECH') throw Error('需完整发言');
  if (source) first.payload.speechSource = source;
  const events = [...start.events, ...day.events, ...turn.events];
  function read() {
    const ctx = project({ state: replay(events), events, observer: 1, pending: 'vote' });
    return { ctx, message: buildUserMessage(ctx) };
  }
  function marker(payload: Partial<GameEventMap['DEGRADED']>) {
    events.push({
      gameId: turn.state.gameId,
      type: 'DEGRADED',
      visibleTo: 'public',
      seq: events.length + 1,
      ts: 302,
      payload: {
        seat: 7,
        phase: 'DAY_SPEECH',
        reason: 'model-error',
        fallbackText: '我先过。',
        ...payload,
      },
    });
  }
  return { events, first, read, marker, turn };
}

it.each(['late', 'invalid', 'private', 'wrongPhase'] as const)(
  '来源凭据不完整的候选不能进入原话 %s',
  (mode) => {
    const { events, first, read, marker, turn } = trace();
    if (mode === 'private') {
      events.push({
        gameId: first.gameId,
        seq: events.length + 1,
        ts: 301,
        type: 'DEGRADED',
        visibleTo: 'server',
        payload: { seat: 2, phase: 'NIGHT_WOLF_CHAT' },
      });
    } else if (mode !== 'wrongPhase') {
      const next = step(turn.state, { type: 'SPEECH', ts: 301, seat: 8, text: '下一席' });
      expect(next.events[0]?.type).toBe('SPEECH');
      events.push(...next.events);
    }
    marker(
      mode === 'invalid'
        ? { speechSeq: 999 }
        : mode === 'wrongPhase'
          ? { speechSeq: first.seq, phase: 'DAY_PK_SPEECH' }
          : {},
    );
    const { ctx, message } = read();
    expect(message).not.toContain('我先过。');
    expect(ctx.publicEvents.find((e) => e.seq === first.seq)?.payload).toMatchObject({
      speechSource: mode === 'private' ? 'system' : 'uncertain',
    });
    if (mode === 'invalid' || mode === 'late') expect(message).toContain('下一席');
  },
);

it.each(['legacy', 'phase', 'reference'] as const)(
  '未核实的旧故障不能占用另一条公开凭据的配对窗口 %s',
  async (format) => {
    for (const hidden of [false, true]) {
      const { events, first, marker } = trace();
      if (hidden) {
        events.push({
          gameId: first.gameId,
          seq: events.length + 1,
          ts: 301,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: { seat: 4, reason: 'model-error', fallbackText: '异席旧记录' },
        });
      }
      marker(format === 'reference' ? { speechSeq: first.seq } : {});
      const evidence = events.at(-1);
      if (evidence?.type !== 'DEGRADED') throw new Error('缺少代发记录');
      if (format === 'legacy') delete evidence.payload.phase;
      const original = structuredClone(events);
      const state = replay(events);
      for (const observer of SEAT_IDS) {
        const ctx = project({ state, events, observer, pending: null });
        expect(ctx.publicEvents.find((event) => event.seq === first.seq)?.payload).toMatchObject({
          speechSource: 'system',
        });
        const faults = [...ctx.publicEvents, ...ctx.privateEvents].filter(
          (e) => e.type === 'DEGRADED',
        );
        expect(faults).toEqual([
          expect.objectContaining({
            seq: evidence.seq,
            visibleTo: 'public',
            payload: expect.objectContaining({
              seat: 7,
              phase: 'DAY_SPEECH',
              speechSeq: first.seq,
            }),
          }),
        ]);
        const message = observer === 1 ? await sentPrompt(ctx) : buildUserMessage(ctx);
        expect(message).toContain('7 号本轮结束');
        expect(message).not.toMatch(/我先过。|异席旧记录/);
      }
      expect(events).toEqual(original);
    }
  },
);

it('排在中间的隐藏故障不能改变无权视角中的署名', () => {
  function run(hidden: boolean) {
    const { events, first, read, marker } = trace();
    if (hidden)
      events.push({
        gameId: first.gameId,
        seq: events.length + 1,
        ts: 301,
        type: 'DEGRADED',
        visibleTo: 'public',
        payload: { seat: 4, phase: 'NIGHT_WITCH' },
      });
    marker({});
    const { ctx, message } = read();
    return { source: ctx.publicEvents.find((e) => e.seq === first.seq)?.payload, message };
  }
  expect(run(true)).toEqual(run(false));
  expect(run(true).source).toMatchObject({ speechSource: 'system' });
});

it.each(['late', 'explicit', 'wrongPhase'] as const)(
  '可信自主原话不受归属冲突或过期标记影响 %s',
  (mode) => {
    const { first, events, marker, read, turn } = trace('speaker');
    events.push(...step(turn.state, { type: 'SPEECH', ts: 301, seat: 8, text: '下一席' }).events);
    marker(
      mode === 'late'
        ? {}
        : { speechSeq: first.seq, phase: mode === 'wrongPhase' ? 'DAY_PK_SPEECH' : 'DAY_SPEECH' },
    );
    expect(read().message).toContain('<public_utterance seat="7">我先过。</public_utterance>');
    expect(read().message).toContain('下一席');
  },
);

it('白天有多名候选时，合法引用不靠近邻，错引到其他席位也只将本席标存疑', () => {
  for (const valid of [true, false]) {
    const { first, events, marker, read, turn } = trace();
    events.push(...step(turn.state, { type: 'SPEECH', ts: 301, seat: 8, text: '我先过。' }).events);
    marker({ speechSeq: first.seq + (valid ? 0 : 1) });
    const { ctx, message } = read();
    expect(ctx.publicEvents.find((e) => e.seq === first.seq)?.payload).toMatchObject({
      speechSource: valid ? 'system' : 'uncertain',
    });
    expect(message).toContain('<public_utterance seat="8">我先过。</public_utterance>');
    expect(message).not.toContain('<public_utterance seat="7">');
  }
});
