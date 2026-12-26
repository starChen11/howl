import { describe, expect, it } from 'vitest';

import type { ReplaySnapshot } from '@shared/replay';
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
  const s = ReplaySnapshotSchema.parse(record.snapshot) as ReplaySnapshot;
  const { recordedThought } = await import('@client/replay-evidence');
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
      expect(recordedThought(s, e, proof.thoughtSeq)).toBe(thought);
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
        expect(recordedThought(s, e, v.thoughtSeq), JSON.stringify({ seq: e.seq, v })).toBe(
          thought,
        );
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

it.each([false, true])(
  'RFC-037 · 1 号重复投票被拒也保留 2 号已投票的理由（重复 %s）',
  async (duplicate) => {
    const { scriptedAgent } = await import('@server/ai/agent');
    const { ReplaySnapshotSchema } = await import('@shared/replay-schema');
    const { recordedThought } = await import('@client/replay-evidence');
    let reasonSeq = 0;
    const { record } = await finishedGame(
      undefined,
      async (input) => {
        const result = await scriptedAgent(input);
        return {
          ...result,
          thought: { reason: [input.seat, input.phase, result.action?.type].join('|') },
        };
      },
      (registry, session) => {
        const append = registry.appendEvents.bind(registry);
        registry.appendEvents = async (game, events) => {
          const updated = await append(game, events);
          const audit = events.find(
            (e) =>
              e.type === 'AI_THOUGHT' &&
              (e.payload as { reason: string }).reason === '2|DAY_VOTE|VOTE',
          );
          if (!audit || reasonSeq) return updated;
          reasonSeq = audit.seq;
          if (!duplicate) return updated;
          const response = await registry.submit(
            session,
            updated,
            {
              type: 'VOTE',
              seat: 1,
              target: 'abstain',
              ts: audit.ts + 1,
            },
            reasonSeq,
          );
          if (!response.ok) throw new Error('测试必须经过引擎裁决');
          expect(response.events).toMatchObject([
            { type: 'REJECTED', payload: { code: 'ALREADY_VOTED' } },
          ]);
          return response.record;
        };
      },
    );
    expect(reasonSeq).toBeGreaterThan(0);
    const s = ReplaySnapshotSchema.parse(record.snapshot) as ReplaySnapshot;
    const reveal = s.timeline.find((e) => e.evidence?.kind === 'ballot' && e.seq > reasonSeq);
    if (!reveal || reveal.evidence?.kind !== 'ballot') throw new Error('没有公开唱票');
    const votes = reveal.evidence.votes;
    expect(votes.filter((v) => v.seat === 1)).toEqual([expect.objectContaining({ seat: 1 })]);
    expect(votes.find((v) => v.seat === 1)?.thoughtSeq).toBeUndefined();
    expect(votes.find((v) => v.seat === 2)).toMatchObject({
      seat: 2,
      target: 3,
      thoughtSeq: reasonSeq,
    });
    expect(recordedThought(s, reveal, reasonSeq)?.reason).toBe('2|DAY_VOTE|VOTE');
  },
);

it('引擎实际降级后的独立理由不能被损坏的旧引用挂回到替代发言', async () => {
  const { scriptedAgent } = await import('@server/ai/agent');
  const { ReplaySnapshotSchema } = await import('@shared/replay-schema');
  const { recordedThought } = await import('@client/replay-evidence');
  let degraded = false;
  const { record } = await finishedGame(undefined, async (input) => {
    const result = await scriptedAgent(input);
    if (degraded || input.phase !== 'DAY_SPEECH' || result.action?.type !== 'SPEECH') return result;
    degraded = true;
    return { ...result, degraded: true, thought: { reason: '实际降级的动机' } };
  });
  const s = ReplaySnapshotSchema.parse(record.snapshot) as ReplaySnapshot;
  const t = s.thoughts.find((t) => t.reason === '实际降级的动机');
  if (!t) throw new Error('缺少原始审计');
  const source = s.timeline.find((e) => e.seq === t.seq - 2);
  if (!source) throw new Error('缺少替代原文');
  expect(s.degraded).toContain(t.seq - 1);
  expect(source.speechSource).toBe('system');
  expect(source.degradedSeq).toBe(t.seq - 1);
  expect(source.evidence).toBeUndefined();
  const marker = s.timeline.find((e) => e.seq === source.degradedSeq)?.degradation;
  expect(marker?.speechSeq).toBe(source.seq);
  if (!marker?.fallbackText) throw new Error('代发短句丢失');
  expect(source.text).toContain(marker.fallbackText);
  // 模拟旧快照把审计里的动机误挂到系统代发。必须同时保留原记录并移除伪造的引用。
  source.evidence = {
    kind: 'speech',
    seat: marker.seat,
    text: marker.fallbackText,
    thoughtSeq: t.seq,
  };
  const parsed = ReplaySnapshotSchema.parse(s) as ReplaySnapshot;
  const copied = parsed.timeline.find((e) => e.seq === source.seq);
  if (!copied) throw new Error('快照丢失了原话');
  expect(copied.evidence).toBeUndefined();
  expect(copied.text).toBe(source.text);
  expect(recordedThought(parsed, copied, t.seq)).toBeNull();
  expect(parsed.thoughts).toContainEqual(t);
});
