import { readFileSync } from 'node:fs';

import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReplayPage } from '@client/pages/ReplayPage';
import { deriveHighlights, detectMilestoneTag } from '@client/replay-helpers';
import type { ReplaySnapshot } from '@shared/replay';

/**
 * RFC-034 AC-1：终局 9 人翻牌谢幕视图（CurtainCall）。
 */

afterEach(cleanup);

function fullNineSeatSnapshot(): ReplaySnapshot {
  return {
    gameId: 'curtain-g',
    seed: 13,
    finishedAt: 0,
    result: 'good',
    winCondition: '全部狼人已出局',
    timeline: [
      { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
      { seq: 2, day: 1, phase: 'NIGHT_SEER', text: '查验 2 号：狼人' },
      { seq: 3, day: 1, phase: 'NIGHT_WITCH', text: '毒药 → 3 号' },
      { seq: 4, day: 1, phase: 'DAY_SPEECH', text: '2 号发言：我是真预言家，1 号金水。' },
      { seq: 5, day: 1, phase: 'DAY_SPEECH', text: '4 号自曝' },
      { seq: 6, day: 2, phase: 'FINISHED', text: '对局结束：全部狼人已出局' },
    ],
    seats: [
      {
        seat: 1,
        role: 'seer',
        roleLabel: '预言家',
        personaId: null,
        personaLabel: null,
        alive: true,
      },
      {
        seat: 2,
        role: 'wolf',
        roleLabel: '狼人',
        personaId: 'bold',
        personaLabel: '强势带队',
        alive: false,
      },
      {
        seat: 3,
        role: 'wolf',
        roleLabel: '狼人',
        personaId: 'calm',
        personaLabel: '冷静分析',
        alive: false,
      },
      {
        seat: 4,
        role: 'wolf',
        roleLabel: '狼人',
        personaId: 'chaos',
        personaLabel: '爱搅局',
        alive: false,
      },
      {
        seat: 5,
        role: 'witch',
        roleLabel: '女巫',
        personaId: 'careful',
        personaLabel: '谨慎派',
        alive: true,
      },
      {
        seat: 6,
        role: 'hunter',
        roleLabel: '猎人',
        personaId: 'blunt',
        personaLabel: '直来直去',
        alive: true,
      },
      {
        seat: 7,
        role: 'villager',
        roleLabel: '村民',
        personaId: 'shy',
        personaLabel: '温和观察',
        alive: true,
      },
      {
        seat: 8,
        role: 'villager',
        roleLabel: '村民',
        personaId: 'sharp',
        personaLabel: '犀利质疑',
        alive: false,
      },
      {
        seat: 9,
        role: 'villager',
        roleLabel: '村民',
        personaId: 'steady',
        personaLabel: '稳健派',
        alive: true,
      },
    ],
    thoughts: [
      {
        seq: 4,
        seat: 2,
        kind: 'speech',
        reason: '必须悍跳抢警徽',
        chose: '',
        claim: { role: 'seer', checks: [{ target: 1, result: 'not-wolf' }] },
      },
    ],
    degraded: [],
  };
}

describe('RFC-034 AC-1 · 终局 9 人翻牌谢幕', () => {
  it('进入 FINISHED 展示 9 位角色翻牌（身份、人格、存活/出局与高光勋章），可进入完整复盘与重看谢幕', async () => {
    const user = userEvent.setup();
    const restart = vi.fn();
    render(<ReplayPage snapshot={fullNineSeatSnapshot()} onRestart={restart} />);

    const curtain = screen.getByRole('region', { name: '终局翻牌谢幕' });
    expect(within(curtain).getByText('好人阵营胜利')).toBeTruthy();
    expect(within(curtain).getByText('全部狼人已出局')).toBeTruthy();

    // 9 张角色翻牌卡全部呈现真实身份、人格与存活/出局文字
    const grid = within(curtain).getByRole('list', { name: '全员真实身份翻牌' });
    const cards = within(grid).getAllByRole('listitem');
    expect(cards).toHaveLength(9);
    expect(within(grid).getByText('强势带队')).toBeTruthy();
    expect(within(grid).getByText('谨慎派')).toBeTruthy();
    expect(within(grid).getAllByText('存活').length).toBe(5);
    expect(within(grid).getAllByText('已出局').length).toBe(4);

    // 本局高光勋章（悍跳演技、精准查杀、一毒定音、决绝自曝）
    const medals = within(curtain).getByRole('list', { name: '本局高光勋章' });
    expect(medals.textContent).toContain('悍跳演技');
    expect(medals.textContent).toContain('精准查杀');
    expect(medals.textContent).toContain('一毒定音');
    expect(medals.textContent).toContain('决绝自曝');

    // 提供「再来一局」入口
    await user.click(within(curtain).getByRole('button', { name: '再来一局' }));
    expect(restart).toHaveBeenCalledTimes(1);

    // 点击「进入完整复盘」收起谢幕板，顶部出现「重看谢幕」可再次展开
    await user.click(within(curtain).getByRole('button', { name: '进入完整复盘' }));
    expect(screen.queryByRole('region', { name: '终局翻牌谢幕' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('region', { name: '节点详情' }));
    await user.click(screen.getByRole('button', { name: '重看谢幕' }));
    expect(screen.getByRole('region', { name: '终局翻牌谢幕' })).toBeTruthy();

    // prefers-reduced-motion 下显式关闭翻牌动画，无阻塞
    const curtainCss = readFileSync('src/client/styles/curtain.css', 'utf8');
    expect(curtainCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.curtain__card[\s\S]*animation:\s*none/,
    );
  });

  it('B1 回归锁：悍跳严格对齐权威定义（狼跳预言家且给查验），反水查杀支持 accuses 且排除自指', () => {
    const base = fullNineSeatSnapshot();

    // 1) 狼人仅自称村民或无查验空跳预言家：不得标「悍跳」也不得颁「悍跳演技」
    const villagerSpeech = {
      seq: 10,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '2 号发言：我是普通平民。',
      speechSource: 'speaker' as const,
      evidence: { kind: 'speech' as const, seat: 2, text: '我是普通平民。', thoughtSeq: 11 },
    };
    const emptySeerSpeech = {
      seq: 14,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '3 号发言：我是预言家但还没查。',
      speechSource: 'speaker' as const,
      evidence: { kind: 'speech' as const, seat: 3, text: '我是预言家但还没查。', thoughtSeq: 15 },
    };
    const fakeVillagerSnap: ReplaySnapshot = {
      ...base,
      timeline: [
        villagerSpeech,
        emptySeerSpeech,
        {
          seq: 18,
          day: 1,
          phase: 'DAY_VOTE',
          evidence: {
            kind: 'ballot',
            sheriffSeat: null,
            votes: [
              { seat: 1, target: 2, halfVotes: 2 },
              { seat: 5, target: 2, halfVotes: 2 },
            ],
          },
          text: '1 号投 2 号（1 票），5 号投 2 号（1 票）｜折算票：2 号 2 票（原始 2 票）',
        },
      ],
      thoughts: [
        {
          seq: 11,
          seat: 2,
          kind: 'speech',
          reason: '装好人混过去',
          chose: '',
          claim: { role: 'villager' },
        },
        {
          seq: 15,
          seat: 3,
          kind: 'speech',
          reason: '嘴上提一句预言家不报查验',
          chose: '',
          claim: { role: 'seer', checks: [] },
        },
      ],
    };
    expect(detectMilestoneTag(villagerSpeech, fakeVillagerSnap)).toBeNull();
    expect(detectMilestoneTag(emptySeerSpeech, fakeVillagerSnap)).toBeNull();
    const badges = deriveHighlights(fakeVillagerSnap);
    expect(badges.some((b) => b.badge.includes('悍跳'))).toBe(false);
    expect(badges.some((b) => b.badge === '最大票王' && b.seat === 2)).toBe(true);

    // 2) 狼人自指自己为狼：不得误标「反水查杀」
    const selfAccuseEntry = {
      seq: 20,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '2 号发言：怀疑自己。',
      speechSource: 'speaker' as const,
      evidence: { kind: 'speech' as const, seat: 2, text: '怀疑自己。', thoughtSeq: 21 },
    };
    const selfAccuseSnap: ReplaySnapshot = {
      ...base,
      timeline: [selfAccuseEntry],
      thoughts: [
        {
          seq: 21,
          seat: 2,
          kind: 'speech',
          reason: '测试自指边界',
          chose: '',
          claim: {
            role: 'villager',
            checks: [{ target: 2, result: 'wolf' }],
            accuses: [{ target: 2, as: 'wolf' }],
          },
        },
      ],
    };
    expect(detectMilestoneTag(selfAccuseEntry, selfAccuseSnap)).toBeNull();

    // 3) 狼人通过 claim.accuses 指认同伴 3 号为狼：正确标出「反水查杀」
    const teammateAccuseEntry = {
      seq: 30,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '2 号发言：3 号像狼。',
      speechSource: 'speaker' as const,
      evidence: { kind: 'speech' as const, seat: 2, text: '3 号像狼。', thoughtSeq: 31 },
    };
    const teammateAccuseSnap: ReplaySnapshot = {
      ...base,
      timeline: [teammateAccuseEntry],
      thoughts: [
        {
          seq: 31,
          seat: 2,
          kind: 'speech',
          reason: '故意倒钩卖队友做身份',
          chose: '',
          claim: { role: 'villager', accuses: [{ target: 3, as: 'wolf' }] },
        },
      ],
    };
    const { speechSource, ...legacy } = teammateAccuseEntry;
    expect(speechSource).toBe('speaker');
    expect(detectMilestoneTag(legacy, { ...teammateAccuseSnap, timeline: [legacy] })).toBeNull();
    expect(detectMilestoneTag(teammateAccuseEntry, teammateAccuseSnap)).toEqual({
      label: '反水查杀',
      tone: 'wolf',
    });
  });
});
