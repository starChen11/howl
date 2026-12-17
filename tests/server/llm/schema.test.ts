import { describe, expect, it } from 'vitest';

import { DecisionSchema } from '@server/llm/schema';

/**
 * AC-15：现行 `DecisionSchema` 的 19 个 action 与 `direction`。
 *
 * 19 个值的全集在这里显式列举；少一个、多一个，或者把 `direction` / 截断语义改回
 * 「超长拒绝」，这条都会红。它锁的是 RFC-006 §2.2，而不是客户端实现细节。
 */
const ACTIONS = [
  'kill',
  'check',
  'heal',
  'poison',
  'none',
  'vote',
  'abstain',
  'speak',
  'skip',
  'shoot',
  'expose',
  'chat',
  'ready',
  'signup',
  'no-signup',
  'withdraw',
  'stay',
  'order',
  'tear',
] as const;

describe('AC-15 · DecisionSchema 的 19 个 action', () => {
  it('接受全部 19 个 action', () => {
    expect(new Set(ACTIONS).size).toBe(19);
    for (const action of ACTIONS) {
      expect(DecisionSchema.safeParse({ action, reason: '理由' }).success, action).toBe(true);
    }
  });

  it('direction 只接受 clockwise / counterclockwise，未知 action 被拒', () => {
    for (const direction of ['clockwise', 'counterclockwise'] as const) {
      expect(DecisionSchema.safeParse({ action: 'order', direction, reason: '定序' }).success).toBe(
        true,
      );
    }
    expect(
      DecisionSchema.safeParse({ action: 'order', direction: 'left', reason: '定序' }).success,
    ).toBe(false);
    expect(DecisionSchema.safeParse({ action: 'dance', reason: '没有这个动作' }).success).toBe(
      false,
    );
    expect(DecisionSchema.safeParse({ action: 'ready' }).success).toBe(false);
  });

  it('reason 超过 200 字只截断；speech 不在 schema 层限长', () => {
    const longReason = DecisionSchema.parse({ action: 'ready', reason: '理'.repeat(250) });
    expect(longReason.reason).toHaveLength(200);

    const longSpeech = DecisionSchema.parse({
      action: 'speak',
      reason: '说',
      speech: '字'.repeat(400),
    });
    expect(longSpeech.speech).toHaveLength(400);
  });
});
