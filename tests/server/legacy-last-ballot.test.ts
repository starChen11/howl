import { describe, expect, it } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';
import { scriptedAgent, type Decider } from '@server/ai/agent';
import { postmortemContextText } from '@server/llm/prompts/postmortem';
import { replayForRead } from '@server/replay/normalize';
import { finishedGame } from '../fixtures/finished-replay';

const LEGACY_FAULT = '9 号投票降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐';

function dayOneDecider(seatNine: 'timeout' | 'abstain'): Decider {
  return async (input) => {
    const seat = input.seat as SeatId;
    const ts = Date.now();
    if (input.ctx.day === 1 && input.phase === 'NIGHT_WOLVES') {
      return { action: { type: 'WOLF_VOTE', ts, seat, target: 'abstain', confirmed: true } };
    }
    if (input.ctx.day === 1 && input.phase === 'NIGHT_WITCH') {
      return { action: { type: 'WITCH_ACT', ts, seat, potion: 'none' } };
    }
    if (input.ctx.day === 1 && input.phase === 'DAY_VOTE') {
      if (seat === 9) {
        return seatNine === 'timeout'
          ? { action: undefined, degraded: true, timedOut: true }
          : { action: { type: 'VOTE', ts, seat, target: 'abstain' } };
      }
      const target = input.ctx.legalTargets.find(
        (item): item is SeatId => typeof item === 'number' && item !== seat,
      );
      return { action: { type: 'VOTE', ts, seat, target: target ?? 'abstain' } };
    }
    return scriptedAgent(input);
  };
}

function readBallotLine(gameId: string, playerSeat: SeatId, snapshot: ReplaySnapshot): string {
  const normalized = replayForRead({ gameId, playerSeat, events: [], snapshot });
  if (normalized === undefined) throw new Error('旧快照解析失败');
  const ballot = normalized.timeline.find(
    (entry) => entry.day === 1 && entry.phase === 'DAY_VOTE' && entry.evidence?.kind === 'ballot',
  );
  if (ballot === undefined) throw new Error('缺少首日唱票记录');
  const prefix = `第 1 天 #${ballot.seq} 放逐票型 `;
  const lines = postmortemContextText(normalized).split('\n');
  const line = lines.find((item) => item.startsWith(prefix));
  if (line === undefined) throw new Error('缺少首日票型摘要');
  return line;
}

describe('CR-032 · 已释放旧快照首日末票与主动弃权对照', () => {
  it('首日 9 号末票超时经放逐与遗言转场后，仅 9 号标系统补票', async () => {
    const { record } = await finishedGame(undefined, dayOneDecider('timeout'));
    const snapshot = record.snapshot as ReplaySnapshot;
    const faultSeq = snapshot.degraded[0];
    expect(snapshot.degraded).toHaveLength(1);
    if (faultSeq === undefined) throw new Error('缺少降级索引');
    const faultIndex = snapshot.timeline.findIndex((entry) => entry.seq === faultSeq);
    const legacyTimeline = snapshot.timeline.map((entry, index) =>
      index === faultIndex
        ? { seq: entry.seq, day: 1, phase: 'DAY_LAST_WORDS', text: LEGACY_FAULT }
        : entry,
    );
    expect(legacyTimeline[faultIndex - 5]?.evidence?.kind).toBe('ballot');
    expect(legacyTimeline.slice(faultIndex - 4, faultIndex + 1).map((e) => e.text)).toEqual([
      '进入放逐',
      '1 号出局（被放逐）',
      '放逐遗言开始：1 号按座位顺序发言',
      '进入遗言',
      LEGACY_FAULT,
    ]);

    const line = readBallotLine(record.gameId, record.playerSeat, {
      ...snapshot,
      timeline: legacyTimeline,
      degraded: [faultSeq],
    });
    expect(line).toMatch(/9 号弃权（(?:1|1\.5) 票）（系统补票，不代表个人主张）/);
    expect(line).toMatch(/1 号弃权（(?:1|1\.5) 票）(?!（系统补票)/);
    for (const seat of [2, 3, 4, 5, 6, 7, 8]) {
      expect(line).toMatch(new RegExp(`${seat} 号投 1 号（(?:1|1\\.5) 票）(?!（系统补票)`));
    }
    expect(line.match(/系统补票/g)).toHaveLength(1);
  });

  it('对照：9 号主动弃权且无降级记录时，不误标系统补票', async () => {
    const { record } = await finishedGame(undefined, dayOneDecider('abstain'));
    const snapshot = record.snapshot as ReplaySnapshot;
    expect(snapshot.degraded).toEqual([]);
    const line = readBallotLine(record.gameId, record.playerSeat, snapshot);
    expect(line).toMatch(/1 号弃权（(?:1|1\.5) 票）/);
    expect(line).toMatch(/9 号弃权（(?:1|1\.5) 票）/);
    for (const seat of [2, 3, 4, 5, 6, 7, 8]) {
      expect(line).toMatch(new RegExp(`${seat} 号投 1 号（(?:1|1\\.5) 票）`));
    }
    expect(line).not.toContain('系统补票');
  });
});
