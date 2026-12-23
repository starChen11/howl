import { describe, expect, it } from 'vitest';
import type { GameEvent, SpeechPayload } from '@shared/events';
import { applyEvent } from '@engine/apply';
import { currentSpeaker, speechOrder } from '@engine/phases/day';
import { replay } from '@engine/replay';
import { step } from '@engine/step';
import { buildUserMessage } from '@server/llm/prompts/base';
import { project } from '@server/project';
import { roleSeat } from '../../fixtures/night';
import { sheriffSignupTrace, signupSeats, skipSheriffElection } from '../../fixtures/sheriff';
import { sentPrompt } from '../../helpers/sent-prompt';

/** 旧格式可能记录提交前版本，也可能记录提交后的末尾（含自动转场）。 */
function speechAudit(
  source: SpeechPayload['speechSource'],
  version: 'before' | 'event' | 'after',
  transition: boolean,
) {
  const start = sheriffSignupTrace();
  const prefix = transition
    ? signupSeats(start.state, [roleSeat(start.state, 'seer')])
    : skipSheriffElection(start.state);
  const seat = currentSpeaker(prefix.state);
  if (seat === undefined) throw new Error('缺少发言人');
  const turn = step(prefix.state, { type: 'SPEECH', seat, text: '我先过。', ts: 300 });
  const speech = turn.events.find((e) => e.type === 'SHERIFF_SPEECH' || e.type === 'SPEECH');
  if (speech === undefined) throw new Error('缺少原始发言');
  if (source !== undefined) speech.payload.speechSource = source;
  if (transition) expect(turn.state.phase).toBe('DAY_SHERIFF_WITHDRAW');
  const events = [...start.events, ...prefix.events, ...turn.events];
  let state = turn.state;
  const gameId = state.gameId;
  if (version === 'before' && source === 'system') {
    const fault: GameEvent = {
      gameId,
      seq: state.seq + 1,
      ts: 301,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload: { seat, phase: prefix.state.phase, speechSeq: speech.seq, fallbackText: '我先过。' },
    };
    events.push(fault);
    state = applyEvent(state, fault);
  }
  const decisionSeq =
    version === 'before' ? prefix.state.seq : version === 'event' ? speech.seq : turn.state.seq;
  const audit: GameEvent = {
    gameId,
    seq: state.seq + 1,
    ts: 302,
    type: 'AI_THOUGHT',
    visibleTo: `self:${seat}`,
    payload: { seat, decisionSeq, reason: '旧版判断' },
  };
  events.push(audit);
  state = applyEvent(state, audit);
  return { state, events, seat, speech, audit };
}

describe('C-439 · 旧判断缺动作和阶段时，在排除原话前核实其归属', () => {
  for (const source of ['system', 'uncertain'] as const) {
    it.each(['before', 'event', 'after'] as const)(
      `来源 ${source}、版本 %s，错误的动作或阶段不能把判断带回实际请求`,
      async (version) => {
        for (const transition of [false, true]) {
          for (const conflict of [
            {
              decisionAction: 'SPEECH_SKIP',
              phase: transition ? 'DAY_SHERIFF_SPEECH' : 'DAY_SPEECH',
            },
            { phase: 'NIGHT_WITCH' },
            { decisionAction: 'VOTE' },
            { decisionAction: 'SHERIFF_WITHDRAW', phase: 'DAY_SHERIFF_WITHDRAW' },
          ]) {
            const { state, events, seat, speech, audit } = speechAudit(source, version, transition);
            Object.assign(audit.payload, conflict);
            for (const exclude of [false, true]) {
              const input = {
                state,
                events,
                observer: seat,
                pending: null,
                ...(exclude ? { excludeSeq: speech.seq } : {}),
              };
              const ctx = project(input);
              expect(ctx.privateEvents.some((event) => event.seq === audit.seq)).toBe(true);
              expect(await sentPrompt(ctx)).not.toContain('旧版判断');
              const other = project({ ...input, observer: seat === 1 ? 2 : 1 });
              expect(buildUserMessage(other)).not.toContain('旧版判断');
            }
          }
        }
      },
    );
  }

  it('实际过麦与实际投票保留本席判断，动作声明与原记录一致', () => {
    const start = sheriffSignupTrace();
    const day = skipSheriffElection(start.state);
    const seat = currentSpeaker(day.state);
    if (seat === undefined) throw new Error('缺少发言人');
    let state = day.state;
    const events = [...start.events, ...day.events];
    const audit = (decisionAction: 'SPEECH_SKIP' | 'VOTE', reason: string) => {
      const event: GameEvent = {
        type: 'AI_THOUGHT',
        gameId: state.gameId,
        ts: 302,
        seq: state.seq + 1,
        visibleTo: `self:${seat}`,
        payload: { seat, decisionSeq: state.seq, phase: state.phase, decisionAction, reason },
      };
      state = applyEvent(state, event);
      events.push(event);
    };
    for (const speaker of speechOrder(state)) {
      const skipped = step(state, { type: 'SPEECH_SKIP', seat: speaker, ts: 301 });
      expect(skipped.events[0]?.type).toBe('SPEECH_SKIPPED');
      events.push(...skipped.events);
      state = skipped.state;
      if (speaker === seat) audit('SPEECH_SKIP', '主动过麦判断');
    }
    const vote = step(state, { type: 'VOTE', seat, ts: 302, target: 'abstain' });
    expect(vote.events[0]?.type).toBe('VOTE_CAST');
    state = vote.state;
    events.push(...vote.events);
    audit('VOTE', '真实投票判断');
    const message = buildUserMessage(project({ state, events, observer: seat, pending: null }));
    expect(message).toContain('主动过麦判断');
    expect(message).toContain('真实投票判断');
  });

  for (const source of ['system', 'uncertain', 'speaker', undefined] as const) {
    it.each(['before', 'event', 'after'] as const)(
      `来源 ${String(source)}、版本 %s，普通发言和竞选末位均按同一条原话核实`,
      (version) => {
        for (const transition of [false, true]) {
          const { state, events, seat, speech, audit } = speechAudit(source, version, transition);
          const genuine = source === undefined || source === 'speaker';
          const original = structuredClone(events);
          for (const exclude of [false, true]) {
            const input = {
              events,
              state,
              observer: seat,
              pending: null,
              ...(exclude ? { excludeSeq: speech.seq } : {}),
            };
            const ctx = project(input);
            const message = buildUserMessage(ctx);
            expect(ctx.privateEvents.some((event) => event.seq === audit.seq)).toBe(true);
            expect(message.includes('旧版判断')).toBe(genuine);
            expect(message.includes('我先过。')).toBe(genuine && !exclude);
            const other = project({ ...input, observer: seat === 1 ? 2 : 1 });
            expect(buildUserMessage(other)).not.toContain('旧版判断');
          }
          expect(events).toEqual(original);
        }
      },
    );
  }

  it('判断自带的来源不能伪造证据，同席后续真实退水的判断仍保留', () => {
    const { state, events, seat, speech, audit } = speechAudit('system', 'before', true);
    Object.assign(audit.payload, { speechSource: 'speaker' });
    const withdrawal = step(state, { type: 'SHERIFF_WITHDRAW', seat, withdraw: true, ts: 305 });
    expect(withdrawal.events.some((event) => event.type === 'SHERIFF_WITHDRAWN')).toBe(true);
    const decision: GameEvent = {
      gameId: state.gameId,
      seq: withdrawal.state.seq + 1,
      ts: 306,
      type: 'AI_THOUGHT',
      visibleTo: `self:${seat}`,
      payload: { seat, decisionSeq: withdrawal.state.seq, reason: '真实退水判断' },
    };
    const ctx = project({
      state: applyEvent(withdrawal.state, decision),
      events: [...events, ...withdrawal.events, decision],
      excludeSeq: speech.seq,
      observer: seat,
      pending: null,
    });
    const message = buildUserMessage(ctx);
    expect(message).not.toContain('旧版判断');
    expect(message).toContain('真实退水判断');
  });

  it('同席紧接着退水时，旧退水决策的提交前版本恰好是上次竞选代发的结算版本', () => {
    const { events, seat } = speechAudit('system', 'event', true);
    const previous = events.slice(0, -1);
    const state = replay(previous);
    const withdrawal = step(state, { type: 'SHERIFF_WITHDRAW', seat, withdraw: true, ts: 303 });
    expect(withdrawal.events[0]?.type).toBe('SHERIFF_WITHDRAWN');
    const decision: GameEvent = {
      gameId: state.gameId,
      seq: withdrawal.state.seq + 1,
      ts: 304,
      type: 'AI_THOUGHT',
      visibleTo: `self:${seat}`,
      payload: { seat, decisionSeq: state.seq, reason: '不再竞选' },
    };
    const ctx = project({
      state: applyEvent(withdrawal.state, decision),
      events: [...previous, ...withdrawal.events, decision],
      observer: seat,
      pending: null,
    });
    expect(buildUserMessage(ctx)).toContain('不再竞选');
    expect(buildUserMessage(ctx)).not.toContain('我先过。');
    for (const [declaration, valid] of [
      [{ decisionAction: 'SHERIFF_WITHDRAW', phase: 'DAY_SHERIFF_WITHDRAW' }, true],
      [{ decisionAction: 'SPEECH_SKIP', phase: 'DAY_SHERIFF_SPEECH' }, false],
      [{ phase: 'NIGHT_WITCH' }, false],
    ] as const) {
      const changed = { ...decision, payload: { ...decision.payload, ...declaration } };
      const view = project({
        state: applyEvent(withdrawal.state, decision),
        events: [...previous, ...withdrawal.events, changed],
        observer: seat,
        pending: null,
      });
      expect(buildUserMessage(view).includes('不再竞选')).toBe(valid);
    }
  });
});
