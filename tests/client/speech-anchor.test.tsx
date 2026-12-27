import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EventPanel, buildPanelEntries } from '@client/components/EventPanel';
import { Journal } from '@client/components/Journal';
import { SpeechFeed } from '@client/components/SpeechFeed';
import { verifiedPublicSpeech, voteSpeechAnchor } from '@client/speech-anchor';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SAME_TEXT = '我先过。';
const FORGED_TEXT = '【系统代发】我先过。';

function ev(
  seq: number,
  type: EventEnvelope['type'],
  payload: Record<string, unknown>,
  visibleTo: EventEnvelope['visibleTo'] = 'public',
  gameId = 'g-anchor',
): EventEnvelope {
  return { gameId, seq, ts: seq, type, visibleTo, payload };
}

function makeView(publicEvents: EventEnvelope[]): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_VOTE',
    day: 1,
    aliveSeats: [1, 2, 3, 4, 5, 6, 7],
    deadSeats: [8, 9],
    publicEvents,
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [2, 3, 4, 5, 6, 7, 'abstain'],
    pending: 'vote',
  };
}

describe('RFC-036 §2.2 · verifiedPublicSpeech 与 voteSpeechAnchor 来源核实', () => {
  it('区分本人同文、伪造标签、旧记录与代发/存疑/空白/私密/跨局记录', () => {
    const events: EventEnvelope[] = [
      ev(60, 'SPEECH', { seat: 2, text: '   ', speechSource: 'speaker' }),
      ev(61, 'SPEECH', { seat: 2, text: '私密', speechSource: 'speaker' }, 'wolves'),
      ev(62, 'SPEECH', { seat: 3, text: FORGED_TEXT, speechSource: 'speaker' }),
      ev(63, 'SPEECH', { seat: 4, text: SAME_TEXT }),
      ev(64, 'SPEECH', { seat: 5, text: SAME_TEXT }, 'public', 'other-game'),
      ev(65, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'system' }),
      ev(66, 'SPEECH', { seat: 6, text: SAME_TEXT, speechSource: 'uncertain' }),
      ev(67, 'SPEECH', { seat: 7, text: SAME_TEXT, speechSource: 'bogus' }),
      ev(68, 'SPEECH', { seat: 8, text: SAME_TEXT }),
      ev(69, 'DEGRADED', { seat: 8, phase: 'DAY_SPEECH', speechSeq: 68, fallbackText: SAME_TEXT }),
      ev(70, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 3 }] }),
      ev(71, 'SPEECH', { seat: 9, text: '投后发言', speechSource: 'speaker' }),
    ];

    expect(verifiedPublicSpeech(events[0] as EventEnvelope, events, 'g-anchor')).toBeNull();
    expect(verifiedPublicSpeech(events[1] as EventEnvelope, events, 'g-anchor')).toBeNull();
    expect(verifiedPublicSpeech(events[2] as EventEnvelope, events, 'g-anchor')).toEqual({
      seq: 62,
      seat: 3,
      text: FORGED_TEXT,
    });
    expect(verifiedPublicSpeech(events[3] as EventEnvelope, events, 'g-anchor')).toEqual({
      seq: 63,
      seat: 4,
      text: SAME_TEXT,
    });
    expect(verifiedPublicSpeech(events[4] as EventEnvelope, events, 'g-anchor')).toBeNull();
    expect(verifiedPublicSpeech(events[5] as EventEnvelope, events, 'g-anchor')).toBeNull();
    expect(verifiedPublicSpeech(events[6] as EventEnvelope, events, 'g-anchor')).toBeNull();
    expect(verifiedPublicSpeech(events[7] as EventEnvelope, events, 'g-anchor')).toBeNull();
    expect(verifiedPublicSpeech(events[8] as EventEnvelope, events, 'g-anchor')).toBeNull();

    expect(voteSpeechAnchor(events, 70, 'g-anchor')).toBe(63);
    // 乱序输入也按 seq 找投前最近可靠原话。
    expect(voteSpeechAnchor([...events].reverse(), 70, 'g-anchor')).toBe(63);
  });

  it('仅有代发、存疑、主动跳过或投后发言时返回 null', () => {
    const events: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
      ev(2, 'SPEECH_SKIPPED', { seat: 2 }),
      ev(3, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'system' }),
      ev(4, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'uncertain' }),
      ev(5, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 3 }] }),
      ev(6, 'SPEECH', { seat: 5, text: '投后发言', speechSource: 'speaker' }),
    ];
    expect(voteSpeechAnchor(events, 5, 'g-anchor')).toBeNull();
  });
});

describe('RFC-036 AC-3 · 手账票型回查原话、直接查代发与舞台去重', () => {
  it.each([false, true])(
    '手账票型跳过 #65 代发回到 #63 原话，支持返回原位置与舞台去重（手机=%s）',
    async (mobile) => {
      if (mobile) {
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') }));
      }
      const events: EventEnvelope[] = [
        ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 4 }),
        ev(63, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'speaker' }),
        ev(65, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'system' }),
        ev(67, 'DEGRADED', {
          seat: 4,
          phase: 'DAY_SHERIFF_FINAL_SPEECH',
          speechSeq: 65,
          fallbackText: SAME_TEXT,
        }),
        ev(70, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 4 }] }),
        ev(72, 'LAST_WORDS', { seat: 4, text: SAME_TEXT, speechSource: 'system' }),
      ];
      const display = makeView(events);
      const entries = buildPanelEntries(display, 'g-anchor');

      function Harness({ stageSeq }: { stageSeq?: number | undefined }) {
        const [jump, setJump] = useState<{ seq: number } | null>(null);
        const lines = [
          ...(stageSeq === 63
            ? []
            : [{ id: 63, seat: 4, text: SAME_TEXT, speechSource: 'speaker' as const }]),
          { id: 65, seat: 4, text: SAME_TEXT, speechSource: 'system' as const, degraded: true },
          {
            id: 72,
            seat: 4,
            text: SAME_TEXT,
            tag: '遗言',
            speechSource: 'system' as const,
            degraded: true,
          },
        ];
        return (
          <div className="app__stage-col">
            <div className="playfield">
              {stageSeq === 63 ? <div data-testid="stage-63">{SAME_TEXT}</div> : null}
            </div>
            <Journal
              gameId="g-anchor"
              display={display}
              panelEntries={entries}
              stageSeq={stageSeq}
              jump={jump}
              onJump={(seq) => setJump({ seq })}
            >
              <SpeechFeed lines={lines} jump={jump} />
            </Journal>
            <EventPanel entries={entries} stageSeq={stageSeq} onJump={(seq) => setJump({ seq })} />
          </div>
        );
      }

      // 1. #63 已入历史：点票型「查看原话」跳到 #63（跳过 #65 代发），点「返回票型」还原位置和焦点。
      const { rerender } = render(<Harness />);
      if (mobile) fireEvent.click(screen.getByRole('button', { name: '展开记录' }));
      fireEvent.click(screen.getByRole('tab', { name: '票型' }));
      const voteList = screen.getByRole('list', { name: '公开票型' });
      voteList.scrollTop = 120;
      const viewOriginal = within(voteList).getByRole('button', { name: '查看原话' });
      fireEvent.click(viewOriginal);

      const highlighted = document.querySelector('.feed__line--highlight');
      expect(highlighted?.getAttribute('data-seq')).toBe('63');
      expect(highlighted?.textContent).not.toContain('系统代发');

      fireEvent.click(screen.getByRole('button', { name: '返回票型' }));
      expect(screen.getByRole('tab', { name: '票型' }).getAttribute('aria-selected')).toBe('true');
      await waitFor(() => expect(document.activeElement).toBe(viewOriginal));
      expect(voteList.scrollTop).toBe(120);

      // 2. 直接点公开事件里的代发遗言 #72：仍直接定位并高亮 #72 代发记录。
      const directLastWords = screen.getByRole('button', { name: /系统代发（4 号遗言轮次）/ });
      fireEvent.click(directLastWords);
      const degradedTarget = document.querySelector('.feed__line--highlight');
      expect(degradedTarget?.getAttribute('data-seq')).toBe('72');
      expect(degradedTarget?.textContent).toContain('系统代发');
      expect(degradedTarget?.textContent).toContain('（模型降级）');

      // 3. #63 仍在舞台播报：点「查看原话」定位舞台，历史记录不重复渲染 #63。
      rerender(<Harness stageSeq={63} />);
      fireEvent.click(screen.getByRole('tab', { name: '票型' }));
      fireEvent.click(
        within(screen.getByRole('list', { name: '公开票型' })).getByRole('button', {
          name: '查看原话',
        }),
      );
      expect(screen.getByTestId('stage-63')).toBeTruthy();
      expect(document.querySelector('.feed__line[data-seq="63"]')).toBeNull();
      expect(screen.getByRole('button', { name: '返回票型' })).toBeTruthy();
    },
  );

  it('投前全为代发或存疑时，手账票型禁用按钮并说明无更早公开发言', () => {
    const events: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
      ev(2, 'SPEECH', { seat: 2, text: SAME_TEXT, speechSource: 'system' }),
      ev(3, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'uncertain' }),
      ev(4, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 2 }] }),
    ];
    const display = makeView(events);
    const onJump = vi.fn();
    render(
      <Journal
        gameId="g-anchor"
        display={display}
        panelEntries={buildPanelEntries(display, 'g-anchor')}
        jump={null}
        onJump={onJump}
      >
        <SpeechFeed
          lines={[
            { id: 2, seat: 2, text: SAME_TEXT, speechSource: 'system', degraded: true },
            { id: 3, seat: 3, text: SAME_TEXT, speechSource: 'uncertain' },
          ]}
        />
      </Journal>,
    );
    fireEvent.click(screen.getByRole('tab', { name: '票型' }));
    const disabledBtn = screen.getByRole<HTMLButtonElement>('button', {
      name: '没有更早的公开发言',
    });
    expect(disabledBtn.disabled).toBe(true);
    fireEvent.click(disabledBtn);
    expect(onJump).not.toHaveBeenCalled();
  });
});
