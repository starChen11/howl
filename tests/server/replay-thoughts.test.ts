import { describe, expect, it } from 'vitest';

import type { EventEnvelope } from '@shared/events';
import { finishedGame } from '../fixtures/finished-replay';
import { buildThoughts } from '@server/replay/snapshot';

function thought(payload: Record<string, unknown>, seq = 10): EventEnvelope {
  return {
    gameId: 'g',
    seq,
    ts: 0,
    type: 'AI_THOUGHT',
    visibleTo: 'self:1',
    payload,
  } as EventEnvelope;
}

describe('RFC-021 · 复盘里的投票/夜间推理', () => {
  it('投票的 AI_THOUGHT 标成「投票」并显示投给谁', () => {
    const [entry] = buildThoughts([
      thought({
        reason: '他的发言在划水',
        decisionSeq: 9,
        seat: 3,
        phase: 'DAY_VOTE',
        decisionAction: 'VOTE',
        target: 5,
      }),
    ]);
    expect(entry?.kind).toBe('vote');
    expect(entry?.chose).toBe('投 5 号');
  });

  it('弃权也记录为投票推理', () => {
    const [entry] = buildThoughts([
      thought({
        reason: '信息不足',
        decisionSeq: 9,
        seat: 3,
        phase: 'DAY_VOTE',
        decisionAction: 'abstain',
        target: 'abstain',
      }),
    ]);
    expect(entry?.kind).toBe('vote');
    expect(entry?.chose).toBe('弃权');
  });

  it('夜间动作标成「夜间行动」', () => {
    const [entry] = buildThoughts([
      thought({
        reason: '验他',
        decisionSeq: 9,
        seat: 4,
        phase: 'NIGHT_SEER',
        decisionAction: 'SEER_CHECK',
        target: 6,
      }),
    ]);
    expect(entry?.kind).toBe('night-action');
    expect(entry?.chose).toBe('选择 6 号');
  });

  it('旧对局没有 phase 字段时仍按发言显示，不崩', () => {
    const [entry] = buildThoughts([thought({ reason: '旧数据', decisionSeq: 9, seat: 2 })]);
    expect(entry?.kind).toBe('speech');
    expect(entry?.chose).toBe('');
  });
});

it('RFC-037 · 真实完整引擎回合产生的原话与每张放逐票均能找回本次结构化理由', async () => {
  const { scriptedAgent } = await import('@server/ai/agent');
  const { ReplaySnapshotSchema } = await import('@shared/replay-schema');
  let count = 0;
  const { record } = await finishedGame(undefined, async (input) => {
    const response = await scriptedAgent(input);
    if (!response.action) return response;
    const action = response.action;
    const choice =
      action.type === 'VOTE'
        ? String(action.target)
        : action.type === 'SPEECH'
          ? action.text
          : '别的决定';
    return {
      ...response,
      thought: { reason: [input.seat, input.phase, choice, ++count].join('|') },
    };
  });
  const s = ReplaySnapshotSchema.parse(record.snapshot);
  let speeches = 0,
    ballots = 0,
    final = 0;
  for (const e of s.timeline) {
    const proof = e.evidence;
    if (proof?.kind === 'speech') {
      if (proof.seat === 1) {
        expect(proof.thoughtSeq).toBeUndefined();
        continue;
      }
      const thought = s.thoughts.find((t) => t.seq === proof.thoughtSeq);
      expect(thought?.kind).toBe('speech');
      expect(thought?.reason).toContain([proof.seat, e.phase, proof.text, ''].join('|'));
      speeches++;
    }
    if (proof?.kind === 'ballot') {
      ballots++;
      for (const v of proof.votes) {
        if (v.seat === 1) {
          expect(v.thoughtSeq).toBeUndefined();
          continue;
        }
        const thought = s.thoughts.find((t) => t.seq === v.thoughtSeq);
        expect(thought?.kind, JSON.stringify({ seq: e.seq, v })).toBe('vote');
        expect(thought?.reason).toContain([v.seat, e.phase, v.target, ''].join('|'));
        if ((v.thoughtSeq ?? 0) > e.seq) final++;
      }
    }
  }
  expect(speeches).toBeGreaterThan(0);
  expect(ballots).toBeGreaterThan(0);
  expect(final).toBeGreaterThan(0);
});
