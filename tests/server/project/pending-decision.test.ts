import { describe, expect, it } from 'vitest';

import type { PendingDecision } from '@shared/project';

import { project } from '@server/project';

import { sheriffSignupTrace } from '../../fixtures/sheriff';

/**
 * RFC-007 §2.1：PendingDecision 全集（19 个非空值 + null）。
 *
 * 这是一份编译期 + 运行期的清单：类型若收回某个值，`PendingDecision[]` 会报错；
 * 若 `project()` 不再原样回显 `pending`，下面的断言会红。
 */
const PENDING_DECISIONS: PendingDecision[] = [
  'speak',
  'kill',
  'wolf-vote',
  'wolf-runoff',
  'check',
  'witch',
  'vote',
  'shoot',
  'chat',
  'last-words',
  'sheriff-signup',
  'sheriff-speech',
  'sheriff-withdraw',
  'sheriff-vote',
  'sheriff-pk',
  'sheriff-runoff',
  'badge-transfer',
  'sheriff-order',
  'sheriff-final-speech',
  null,
];

describe('RFC-007 §2.1 · PendingDecision 全集', () => {
  it('19 个非空值 + null 共 20 个决策点，project() 原样回显 pending', () => {
    const trace = sheriffSignupTrace();
    expect(new Set(PENDING_DECISIONS).size).toBe(20);
    expect(PENDING_DECISIONS.filter((value) => value !== null)).toHaveLength(19);

    for (const pending of PENDING_DECISIONS) {
      const ctx = project({
        state: trace.state,
        events: trace.events,
        observer: 1,
        pending,
      });
      expect(ctx.pending).toBe(pending);
    }
  });
});
