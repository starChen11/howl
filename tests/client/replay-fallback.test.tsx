import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Timeline } from '@client/components/Timeline';
import { ReplayPage } from '@client/pages/ReplayPage';
import {
  extractSpeechSpeaker,
  formatDegradationExplain,
  speechForThought,
} from '@client/replay-helpers';
import { formatPerspectiveEvent } from '@client/replay-labels';
import type { ReplayDegradation, ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { snapshot as baseSnapshot } from '../fixtures/replay-view';

/**
 * RFC-014 AC-7 / AC-20 / AC-21：系统代发、正常同文、主动过麦、合法默认票、未知动作/原因与来源存疑
 * 在主文、展开说明与席位视角的一致性；固定原序号、不按同文/名字判来源、不把后续说明拼入当时视角。
 */

afterEach(cleanup);

function makeFallbackSnapshot(): ReplaySnapshot {
  const timeline: TimelineEntry[] = [
    { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
    {
      seq: 8,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '系统代发（5 号本轮发言，未收到本人表态）：我先过。',
      speechSource: 'system',
      degradedSeq: 10,
    },
    { seq: 9, day: 1, phase: 'DAY_VOTE', text: '进入白天投票' },
    {
      seq: 10,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '5 号发言降级：等待超时，系统代发，未收到本人表态（替代发言：我先过。）',
      degradation: {
        seat: 5,
        action: 'speech',
        reason: 'timeout',
        reasonLabel: '等待超时',
        source: 'system',
        speechSeq: 8,
        fallbackText: '我先过。',
        phase: 'DAY_SPEECH',
        detail: '5 号这轮发言降级（等待超时），系统已用短句代发（替代发言：我先过。）。',
      },
    },
    {
      seq: 11,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '5 号发言：我先过。',
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 5, text: '我先过。' },
    },
    {
      seq: 12,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '3 号发言：系统代发（5 号本轮发言）：我先过。',
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 3, text: '系统代发（5 号本轮发言）：我先过。' },
    },
    { seq: 13, day: 1, phase: 'DAY_SPEECH', text: '3 号弃权发言' },
    {
      seq: 14,
      day: 1,
      phase: 'DAY_VOTE',
      text: '5 号弃权（1 票），1 号投 3 号（1.5 票）｜折算票：3 号 1.5 票',
      evidence: {
        kind: 'ballot',
        sheriffSeat: 1,
        votes: [
          { seat: 5, target: 'abstain', halfVotes: 2 },
          { seat: 1, target: 3, halfVotes: 3 },
        ],
      },
    },
    {
      seq: 15,
      day: 1,
      phase: 'DAY_VOTE',
      text: '5 号投票降级：等待超时，系统已按规则补票（默认动作）',
      degradation: {
        seat: 5,
        action: 'vote',
        reason: 'timeout',
        reasonLabel: '等待超时',
        phase: 'DAY_VOTE',
        detail: '5 号这轮投票降级（等待超时），系统已按该阶段规则补票（默认动作）。',
      },
    },
    {
      seq: 16,
      day: 2,
      phase: 'NIGHT_WOLF_CHAT',
      text: '1 号操作降级：服务暂时不可用，系统已按该阶段合法默认动作补齐',
      degradation: {
        seat: 1,
        action: 'action',
        reason: 'model-error',
        reasonLabel: '服务暂时不可用',
        phase: 'NIGHT_WOLF_CHAT',
        detail: '1 号这轮操作降级（服务暂时不可用），系统已按该阶段合法默认动作继续对局。',
      },
    },
    {
      seq: 17,
      day: 2,
      phase: 'DAY_SPEECH',
      text: '5 号发言（来源存疑）：我先过。',
      speechSource: 'uncertain',
    },
    {
      seq: 18,
      day: 2,
      phase: 'DAY_SPEECH',
      text: '5 号发言降级：原因未知，来源存疑，无法核实关联原发言（替代发言：我先过。）',
      degradation: {
        seat: 5,
        action: 'speech',
        reason: 'unknown',
        reasonLabel: '原因未知',
        source: 'uncertain',
        fallbackText: '我先过。',
        phase: 'DAY_SPEECH',
        detail: '5 号这轮发言降级（原因未知），原发言关联缺失或矛盾，来源存疑。',
      },
    },
    {
      seq: 19,
      day: 2,
      phase: 'DAY_VOTE',
      text: '2 号降级（动作未知）：原因未知，具体处理方式无法核实',
      degradation: {
        seat: 2,
        action: 'unknown',
        reason: 'unknown',
        reasonLabel: '原因未知',
        detail: '2 号该轮发生降级（原因未知），动作未知，具体处理方式无法核实。',
      },
    },
  ];
  return {
    ...baseSnapshot,
    timeline,
    thoughts: [],
    degraded: [10, 15, 16, 18, 19],
    usage: { calls: 9, inputTokens: 2100, outputTokens: 430, cachedTokens: 120 },
  };
}

describe('RFC-014 AC-7 / AC-20 · 新旧数据来源标识、原序号、代发短句、同文与默认票一致', () => {
  it('区分系统代发、正常同文、伪造标签、主动过麦、默认票、来源存疑与未知动作，且保留原序号', async () => {
    const user = userEvent.setup();
    const data = makeFallbackSnapshot();
    render(<Timeline entries={data.timeline} degraded={data.degraded} />);

    const row = (seq: number) => {
      const node = document.querySelector<HTMLElement>(`[data-replay-seq="${seq}"]`);
      if (!node) throw new Error(`缺少原序号 #${seq}`);
      return node;
    };

    const fallbackSpeech = row(8);
    expect(within(fallbackSpeech).getByText('系统代发')).toBeTruthy();
    expect(within(fallbackSpeech).getByText('对应降级 #10')).toBeTruthy();
    expect(fallbackSpeech.textContent).toContain('我先过。');
    expect(within(fallbackSpeech).queryByText('为什么降级？')).toBeNull();

    const speechSummary = within(row(10)).getByText('为什么降级？');
    await user.click(speechSummary);
    const speechDetails = speechSummary.closest('details');
    expect(speechDetails?.open).toBe(true);
    expect(speechDetails?.textContent).toContain('等待超时');
    expect(speechDetails?.textContent).toContain('系统已用短句代发');
    expect(speechDetails?.textContent).toContain('替代发言：我先过。');
    expect(speechDetails?.textContent).toContain('关联原发言 #8');

    for (const seq of [11, 12, 13]) {
      const normal = row(seq);
      expect(within(normal).queryByText('系统代发')).toBeNull();
      expect(within(normal).queryByText('来源存疑')).toBeNull();
      expect(within(normal).queryByText('降级')).toBeNull();
    }

    const voteSummary = within(row(15)).getByText('为什么降级？');
    await user.click(voteSummary);
    const voteDetails = voteSummary.closest('details');
    expect(voteDetails?.textContent).toContain('投票降级（等待超时）');
    expect(voteDetails?.textContent).toContain('补票（默认动作）');
    expect(voteDetails?.textContent).not.toMatch(/替代发言|短句|关联原发言/);

    expect(within(row(17)).getByText('来源存疑')).toBeTruthy();
    expect(within(row(17)).queryByText('系统代发')).toBeNull();
    const uncertainSummary = within(row(18)).getByText('为什么降级？');
    await user.click(uncertainSummary);
    const uncertainDetails = uncertainSummary.closest('details');
    expect(uncertainDetails?.textContent).toContain('原因未知');
    expect(uncertainDetails?.textContent).toContain('来源存疑');
    expect(uncertainDetails?.textContent).toContain('替代发言：我先过。');
    expect(uncertainDetails?.textContent).not.toContain('关联原发言');

    const unknownSummary = within(row(19)).getByText('为什么降级？');
    // 原生 summary 的回车默认行为由双视口 Chrome 场景验证。
    await user.click(unknownSummary);
    const unknownDetails = unknownSummary.closest('details');
    expect(unknownDetails?.open).toBe(true);
    expect(unknownDetails?.textContent).toContain('原因未知');
    expect(unknownDetails?.textContent).toContain('动作未知');
    expect(unknownDetails?.textContent).not.toMatch(/补票|替代发言|等待超时/);
    await user.click(unknownSummary);
    expect(unknownDetails?.open).toBe(false);

    const allText = document.body.textContent ?? '';
    expect(allText).not.toMatch(/DAY_SPEECH|DAY_VOTE|NIGHT_WOLF_CHAT|model-error|timeout/);
  });

  it('旧快照（无 degradation、无 speechSource）与脏字段均安全回退且不泄内部字段', () => {
    const corrupted = {
      seat: 5,
      action: 'vote',
      reason: 'RAW_HTTP_502_ERROR',
      reasonLabel: 'RAW_HTTP_502_ERROR',
      source: 'system',
      speechSeq: 8,
      fallbackText: '伪造短句',
      detail: 'SHOULD_NOT_LEAK_STACK_TRACE',
    } as unknown as ReplayDegradation;

    const explain = formatDegradationExplain(corrupted);
    expect(explain).toContain('原因未知');
    expect(explain).toContain('补票（默认动作）');
    expect(explain).not.toContain('RAW_HTTP_502_ERROR');
    expect(explain).not.toContain('SHOULD_NOT_LEAK_STACK_TRACE');
    expect(explain).not.toContain('伪造短句');
    expect(explain).not.toContain('#8');

    const forgedSystem: TimelineEntry = {
      seq: 20,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '5 号发言：我先过。',
      speechSource: 'system',
      evidence: { kind: 'speech', seat: 5, text: '我先过。', thoughtSeq: 21 },
    };
    const forgedUncertain: TimelineEntry = {
      seq: 22,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '5 号发言：我先过。',
      speechSource: 'uncertain',
      evidence: { kind: 'speech', seat: 5, text: '我先过。', thoughtSeq: 23 },
    };
    const thought = { seq: 21, seat: 5, kind: 'speech' as const, reason: '不应配对', chose: '' };
    expect(extractSpeechSpeaker(forgedSystem)).toBeNull();
    expect(extractSpeechSpeaker(forgedUncertain)).toBeNull();
    expect(speechForThought(thought, [forgedSystem])).toBeNull();
  });
});

describe('RFC-014 AC-20 / AC-21 · 切换席位视角不把后续说明或私密故障拼入当时视角', () => {
  it('按节点回看只渲染该席在截止序号内有权看到的事件，不拼接后续降级或私密狼聊故障', async () => {
    const user = userEvent.setup();
    const data = makeFallbackSnapshot();

    const loadPerspective = vi.fn(async (seat: number, seq: number) => ({
      seat,
      seq,
      view: {
        publicEvents: [
          {
            seq: 8,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 5, text: '我先过。', speechSource: 'system' },
          },
          {
            seq: 10,
            type: 'DEGRADED',
            visibleTo: 'public',
            payload: {
              seat: 5,
              phase: 'DAY_SPEECH',
              reason: 'timeout',
              speechSeq: 8,
              fallbackText: '我先过。',
            },
          },
        ],
        privateEvents: [],
      } as never,
    }));

    render(
      <ReplayPage
        snapshot={data}
        onRestart={() => undefined}
        loadPerspective={loadPerspective}
        initialCurtainOpen={false}
      />,
    );

    const timeline = screen.getByRole('region', { name: '复盘时间线' });
    const readTimeline = () =>
      [...timeline.querySelectorAll<HTMLElement>('[data-replay-seq]')].map((el) => [
        el.getAttribute('data-replay-seq'),
        el.textContent,
      ]);
    const before = readTimeline();

    const speechText = '系统代发（5 号本轮发言，未收到本人表态）：我先过。';
    await user.click(within(timeline).getByRole('button', { name: speechText }));
    await user.click(screen.getByRole('button', { name: '视角 3号' }));

    await waitFor(() => expect(loadPerspective).toHaveBeenCalledWith(3, 8));
    const box = await screen.findByRole('region', { name: '席位视角' });
    expect(box.textContent).toContain(`公开：${speechText}`);
    expect(box.textContent).not.toContain('等待超时');
    expect(box.textContent).not.toContain('服务暂时不可用');
    expect(box.textContent).not.toContain('NIGHT_WOLF_CHAT');
    expect(readTimeline()).toEqual(before);
  });

  it('视角事件格式化准确区分代发、存疑、正常同文、主动过麦、默认票与未知原因', () => {
    const cases: [number, string, Record<string, unknown>, string][] = [
      [
        8,
        'SHERIFF_SPEECH',
        { seat: 5, text: '我先过。', speechSource: 'system' },
        '系统代发（5 号本轮竞选发言，未收到本人表态）：我先过。',
      ],
      [
        9,
        'LAST_WORDS',
        { seat: 5, text: '我先过。', speechSource: 'uncertain' },
        '遗言 · 5 号（来源存疑）：我先过。',
      ],
      [
        10,
        'SPEECH',
        { seat: 5, text: '系统代发：我先过。', speechSource: 'speaker' },
        '发言 · 5 号：系统代发：我先过。',
      ],
      [11, 'SPEECH_SKIPPED', { seat: 4 }, '跳过发言 · 4 号'],
      [
        12,
        'DEGRADED',
        { seat: 5, phase: 'DAY_VOTE', reason: 'timeout' },
        '5 号投票降级：等待超时，系统已按规则补票（默认动作）',
      ],
      [
        13,
        'DEGRADED',
        { seat: 2, reason: 'RAW_ERR_CODE' },
        '2 号降级（动作未知）：原因未知，具体处理方式无法核实',
      ],
    ];
    for (const [seq, type, payload, expected] of cases) {
      expect(formatPerspectiveEvent({ seq, type, payload })).toBe(expected);
    }
  });
});
