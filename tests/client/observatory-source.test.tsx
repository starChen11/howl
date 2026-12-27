import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameViewResponse } from '@client/api';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { closeResults, speechOutput, tableAt } from './handoff-table';

const SAME_TEXT = '我先过。';
const FORGED_TEXT = '【系统代发】我先过。';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function ev(
  seq: number,
  type: EventEnvelope['type'],
  payload: Record<string, unknown>,
  visibleTo: EventEnvelope['visibleTo'] = 'public',
  gameId = 'g-obs',
): EventEnvelope {
  return { gameId, seq, ts: seq, type, visibleTo, payload };
}

function makeFrame(partial: Partial<ProjectedContext> = {}, version = 10): GameViewResponse {
  return {
    version,
    seed: 13,
    voiceTts: false,
    ai: { mode: 'model', model: 'deepseek-flash' },
    timer: { phase: partial.phase ?? 'DAY_VOTE', totalSeconds: 120, remainingSeconds: 90 },
    view: {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_VOTE',
      day: 1,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7],
      deadSeats: [8, 9],
      publicEvents: [],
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
      ...partial,
    } as ProjectedContext,
  };
}

describe('RFC-036 AC-3 / AC-4 / AC-5 · 观星室舞台、席位跟随、上一句与票型定位', () => {
  it('代发与存疑不触发角色表情、舞台台词或席位跟随；伪造标签真实原话正常上台且不重复', async () => {
    const { spoken } = speechOutput();
    const start = makeFrame(
      {
        phase: 'DAY_SPEECH',
        pending: null,
        legalTargets: [],
        publicEvents: [ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 })],
      },
      1,
    );
    const table = await tableAt('g-obs', start);

    // 仅到达系统代发与存疑记录并进入投票：舞台无立绘/表情，席位无播报高亮/跟随。
    await table.update(
      makeFrame(
        {
          phase: 'DAY_VOTE',
          pending: 'vote',
          publicEvents: [
            ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
            ev(2, 'SPEECH', { seat: 6, text: SAME_TEXT, speechSource: 'system' }),
            ev(3, 'SPEECH', { seat: 7, text: SAME_TEXT, speechSource: 'uncertain' }),
          ],
        },
        3,
      ),
    );
    expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull();
    expect(table.container.querySelector('.char-portrait')).toBeNull();
    expect(table.container.querySelector('.seat-card--speaking')).toBeNull();
    expect(table.container.querySelector('[data-cue="playing"]')).toBeNull();
    expect(spoken).toEqual([]);
    expect(table.container.querySelector('.feed__line[data-seq="2"]')?.textContent).toContain(
      '系统代发',
    );
    expect(table.container.querySelector('.feed__line[data-seq="3"]')?.textContent).toContain(
      '来源存疑',
    );

    // 真实发言带伪造标签：正常上台展示立绘表情、席位跟随且不在记录流重复。
    await table.update(
      makeFrame(
        {
          phase: 'DAY_VOTE',
          pending: 'vote',
          publicEvents: [
            ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
            ev(2, 'SPEECH', { seat: 6, text: SAME_TEXT, speechSource: 'system' }),
            ev(3, 'SPEECH', { seat: 7, text: SAME_TEXT, speechSource: 'uncertain' }),
            ev(4, 'SPEECH', { seat: 5, text: FORGED_TEXT, speechSource: 'speaker' }),
          ],
        },
        4,
      ),
    );
    const stage = screen.getByRole('region', { name: '当前发言' });
    expect(stage.getAttribute('data-seq')).toBe('4');
    expect(stage.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe('neutral');
    expect(table.container.querySelector('.seat-card--speaking')?.getAttribute('data-seat')).toBe(
      '5',
    );
    expect(table.container.querySelector('.feed__line[data-seq="4"]')).toBeNull();
    expect(spoken.map((item) => item.text)).toEqual([FORGED_TEXT]);
  });

  it('C-406 完整牌桌：票型查原话跳过 #65 回到 #63（在台去重/入史高亮），菜单仍可直接查代发遗言', async () => {
    const { spoken } = speechOutput();
    const initial = makeFrame(
      {
        phase: 'DAY_SPEECH',
        pending: null,
        legalTargets: [],
        sheriffSeat: 4,
        badge: 'held',
        publicEvents: [
          ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 4 }),
          ev(60, 'SPEECH', { seat: 2, text: '先听四号发言。', speechSource: 'speaker' }),
        ],
      },
      60,
    );
    const table = await tableAt('g-obs', initial);

    const voteEvents: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 4 }),
      ev(60, 'SPEECH', { seat: 2, text: '先听四号发言。', speechSource: 'speaker' }),
      ev(63, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'speaker' }),
      ev(64, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SHERIFF_FINAL_SPEECH' }),
      ev(65, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'system' }),
      ev(66, 'PHASE_CHANGED', { from: 'DAY_SHERIFF_FINAL_SPEECH', to: 'DAY_VOTE' }),
      ev(67, 'DEGRADED', {
        seat: 4,
        phase: 'DAY_SHERIFF_FINAL_SPEECH',
        reason: 'timeout',
        speechSeq: 65,
        fallbackText: SAME_TEXT,
      }),
      ev(70, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 4 }] }),
      ev(71, 'PLAYER_DIED', { seat: 4, cause: 'lynch' }),
      ev(72, 'LAST_WORDS', { seat: 4, text: SAME_TEXT, speechSource: 'system' }),
    ];

    await table.update(
      makeFrame(
        {
          phase: 'DAY_LAST_WORDS',
          pending: null,
          legalTargets: [],
          sheriffSeat: 4,
          badge: 'held',
          publicEvents: voteEvents,
        },
        72,
      ),
    );
    closeResults();

    // 1. 仅 #63 在台播报，#65 与 #72 系统代发绝不进舞台。
    const stage = screen.getByRole('region', { name: '当前发言' });
    expect(stage.getAttribute('data-seq')).toBe('63');
    expect(spoken.map((item) => item.text)).toEqual([SAME_TEXT]);
    expect(table.container.querySelector('.feed__line[data-seq="63"]')).toBeNull();

    // 2. 在手账票型页点「查看原话」：跳过 #65 定位到舞台上的 #63，且历史不重复。
    fireEvent.click(screen.getByRole('tab', { name: '票型' }));
    const voteList = screen.getByRole('list', { name: '公开票型' });
    fireEvent.click(within(voteList).getByRole('button', { name: '查看原话' }));
    expect(stage.getAttribute('aria-current')).toBe('true');
    expect(table.container.querySelector('.feed__line[data-seq="63"]')).toBeNull();
    expect(screen.getByRole('button', { name: '返回票型' })).toBeTruthy();

    // 3. #63 播完入历史后，再点「查看原话」高亮历史中的 #63（不是 #65）。
    act(() => spoken[0]?.onend?.());
    expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回票型' }));
    fireEvent.click(within(voteList).getByRole('button', { name: '查看原话' }));
    expect(table.container.querySelector('.feed__line--highlight')?.getAttribute('data-seq')).toBe(
      '63',
    );

    // 4. 从菜单公开事件直接点代发遗言 #72：仍可直接定位并高亮 #72 代发记录。
    fireEvent.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    fireEvent.click(screen.getByRole('tab', { name: '公开事件' }));
    fireEvent.click(screen.getByRole('button', { name: /系统代发（4 号遗言轮次）/ }));
    const highlightedDegraded = table.container.querySelector('.feed__line--highlight');
    expect(highlightedDegraded?.getAttribute('data-seq')).toBe('72');
    expect(highlightedDegraded?.textContent).toContain('系统代发');
  });

  it('手机视口下代发不触发席位跟随，票型无可靠原话时禁用并说明', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') }));
    const { spoken } = speechOutput();
    const frame = makeFrame(
      {
        phase: 'DAY_VOTE',
        pending: 'vote',
        publicEvents: [
          ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
          ev(2, 'SPEECH', { seat: 6, text: SAME_TEXT, speechSource: 'system' }),
          ev(3, 'SPEECH', { seat: 7, text: SAME_TEXT, speechSource: 'uncertain' }),
          ev(4, 'VOTE_REVEALED', { votes: [{ seat: 1, target: 6 }] }),
        ],
      },
      4,
    );
    const table = await tableAt('g-obs', frame);
    expect(spoken).toEqual([]);
    expect(table.container.querySelector('.seat-card--speaking')).toBeNull();
    expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '展开记录' }));
    fireEvent.click(screen.getByRole('tab', { name: '票型' }));
    const disabledBtn = screen.getByRole<HTMLButtonElement>('button', {
      name: '没有更早的公开发言',
    });
    expect(disabledBtn.disabled).toBe(true);

    // 切到自己发言轮时，若本轮仅有代发与存疑则省略上一句；有可靠同文原话时保留。
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    await table.update(
      makeFrame(
        {
          phase: 'DAY_SPEECH',
          pending: 'speak',
          legalTargets: [],
          publicEvents: [
            ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
            ev(2, 'SPEECH', { seat: 2, text: SAME_TEXT, speechSource: 'system' }),
            ev(3, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'uncertain' }),
            ev(4, 'SPEECH_SKIPPED', { seat: 4 }),
            ev(5, 'SPEECH_SKIPPED', { seat: 5 }),
            ev(6, 'SPEECH_SKIPPED', { seat: 6 }),
            ev(7, 'SPEECH_SKIPPED', { seat: 7 }),
          ],
        },
        7,
      ),
    );
    expect(screen.getByRole('form', { name: '发言区' })).toBeTruthy();
    expect(screen.queryByLabelText('上一句')).toBeNull();
  });
});
