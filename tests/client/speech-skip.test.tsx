import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildEventTimes, buildSpeechLines } from '@client/app-helpers';
import { assignCharacters } from '@client/characters/roster';
import { buildPanelEntries } from '@client/components/EventPanel';
import { Journal } from '@client/components/Journal';
import { SpeechFeed } from '@client/components/SpeechFeed';
import { fallbackNotices } from '@client/degradation';
import { previousSpeech } from '@client/previous-speech';
import { initialStreamState } from '@client/use-stream';
import { announcementsFrom } from '@client/voice';
import { currentSpeaker } from '@engine/phases/day';
import { nextLastWordsSpeaker } from '@engine/phases/last-words';
import {
  nextSheriffSpeaker,
  pendingSheriffVoters,
  pendingWithdrawals,
} from '@engine/phases/sheriff';
import { pendingVoters } from '@engine/phases/vote';
import { step } from '@engine/step';
import { project } from '@server/project';
import type { Action } from '@shared/actions';
import type { GameState, SeatId } from '@shared/domain';
import type { EventEnvelope, GameEvent } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

import { ballotRounds } from '../fixtures/ballot-rounds';
import { sheriffSignupTrace, signupSeats } from '../fixtures/sheriff';
import { closeResults, speechOutput, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const seqOf = (out: GameEvent[], type: GameEvent['type']) =>
  out.find((event) => event.type === type)?.seq ?? -1;

/** 用真实引擎与投影跑通警上、警上 PK、遗言、白天、归票和放逐 PK 主动过麦。 */
function buildSkipScenario() {
  const trace = sheriffSignupTrace({ seed: 13, killTarget: 5 });
  const sign = signupSeats(trace.state, [1, 4]);
  let state: GameState = sign.state;
  const events: GameEvent[] = [...trace.events, ...sign.events];
  let ts = 300;

  const run = (action: Action) => {
    const result = step(state, action);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    state = result.state;
    events.push(...result.events);
    return result.events;
  };
  const snap = (pending: ProjectedContext['pending'] = null) =>
    project({ state, events, observer: 1, pending });

  // 1. 警上竞选发言：1 号主动过麦，4 号发言
  expect(nextSheriffSpeaker(state)).toBe(1);
  const sheriffSkip = seqOf(
    run({ type: 'SPEECH_SKIP', seat: 1, ts: ts++ }),
    'SHERIFF_SPEECH_SKIPPED',
  );
  const afterSheriffSkip = snap();
  const sheriffSpeech = seqOf(
    run({ type: 'SPEECH', seat: 4, text: '我来竞选警长。', ts: ts++ }),
    'SHERIFF_SPEECH',
  );

  // 2. 退水后首轮投票打平，进入警上 PK
  for (let i = 0; i < 4 && state.phase === 'DAY_SHERIFF_WITHDRAW'; i += 1) {
    const seat = pendingWithdrawals(state)[0];
    if (seat === undefined) break;
    run({ type: 'SHERIFF_WITHDRAW', seat, withdraw: false, ts: ts++ });
  }
  for (let i = 0; i < 9 && state.phase === 'DAY_SHERIFF_VOTE'; i += 1) {
    const seat = pendingSheriffVoters(state)[0];
    if (seat === undefined) break;
    const target: SeatId | 'abstain' = seat === 2 ? 1 : seat === 3 ? 4 : 'abstain';
    run({ type: 'SHERIFF_VOTE', seat, target, ts: ts++ });
  }
  expect(state.phase).toBe('DAY_SHERIFF_PK');
  const sheriffPkSkip = seqOf(
    run({ type: 'SPEECH_SKIP', seat: 1, ts: ts++ }),
    'SHERIFF_SPEECH_SKIPPED',
  );
  run({ type: 'SPEECH', seat: 4, text: '警上 PK 发言。', ts: ts++ });

  // 3. 重投选出 4 号警长，首夜死者 5 号放弃遗言
  for (let i = 0; i < 9 && state.phase === 'DAY_SHERIFF_RUNOFF'; i += 1) {
    const seat = pendingSheriffVoters(state)[0];
    if (seat === undefined) break;
    run({ type: 'SHERIFF_VOTE', seat, target: 4, ts: ts++ });
  }
  expect(state.phase).toBe('DAY_LAST_WORDS');
  expect(nextLastWordsSpeaker(state)).toBe(5);
  const lastWordsSkip = seqOf(
    run({ type: 'SPEECH_SKIP', seat: 5, ts: ts++ }),
    'LAST_WORDS_SKIPPED',
  );

  // 4. 警长定序后白天发言：6 号发言、1 号主动过麦，其余推进至归票
  run({ type: 'SHERIFF_ORDER', seat: 4, startSeat: 6, direction: 'clockwise', ts: ts++ });
  expect(state.phase).toBe('DAY_SPEECH');
  let daySpeech = -1;
  let daySkip = -1;
  let afterDaySkip: ProjectedContext | null = null;
  for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i += 1) {
    const seat = currentSpeaker(state);
    if (seat === undefined) break;
    if (seat === 6) {
      daySpeech = seqOf(run({ type: 'SPEECH', seat, text: '6 号先发言。', ts: ts++ }), 'SPEECH');
    } else if (seat === 1) {
      daySkip = seqOf(run({ type: 'SPEECH_SKIP', seat, ts: ts++ }), 'SPEECH_SKIPPED');
      afterDaySkip = snap();
    } else {
      run({ type: 'SPEECH', seat, text: `${seat} 号表态。`, ts: ts++ });
    }
  }
  if (afterDaySkip === null) throw new Error('未能到达 1 号白天过麦');

  // 5. 警长归票主动过麦
  expect(state.phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
  const finalSkip = seqOf(run({ type: 'SPEECH_SKIP', seat: 4, ts: ts++ }), 'SPEECH_SKIPPED');

  // 6. 放逐投票平票进入 PK，1 号主动过麦，2 号发言
  expect(state.phase).toBe('DAY_VOTE');
  for (let i = 0; i < 9 && state.phase === 'DAY_VOTE'; i += 1) {
    const seat = pendingVoters(state)[0];
    if (seat === undefined) break;
    const target: SeatId | 'abstain' = seat === 6 ? 1 : seat === 7 ? 2 : 'abstain';
    run({ type: 'VOTE', seat, target, ts: ts++ });
  }
  expect(state.phase).toBe('DAY_PK_SPEECH');
  const pkSkip = seqOf(run({ type: 'SPEECH_SKIP', seat: 1, ts: ts++ }), 'SPEECH_SKIPPED');
  const beforePkSecond = snap();
  const pkSpeech = seqOf(run({ type: 'SPEECH', seat: 2, text: 'PK 辩护。', ts: ts++ }), 'SPEECH');

  return {
    gameId: state.gameId,
    view: snap(),
    beforePkSecond,
    afterDaySkip,
    afterSheriffSkip,
    seqs: {
      sheriffSkip,
      sheriffSpeech,
      sheriffPkSkip,
      lastWordsSkip,
      daySpeech,
      daySkip,
      finalSkip,
      pkSkip,
      pkSpeech,
    },
  };
}

describe('主动过麦中性记录 · 数据边界与权限', () => {
  it('普通、PK、归票与警上过麦各留一条，遗言不重复，不当原话、代发、语音或上一句', () => {
    const scenario = buildSkipScenario();
    const { gameId, view, seqs } = scenario;
    const times = buildEventTimes(view);
    const rows = buildSpeechLines(view, times, initialStreamState, gameId);
    const skips = rows.filter((row) => row.kind === 'skip');

    expect(skips.map((row) => [row.id, row.seat, row.text, row.when])).toEqual([
      [seqs.sheriffSkip, 1, '1 号跳过竞选发言', '第 1 天'],
      [seqs.sheriffPkSkip, 1, '1 号跳过竞选发言', '第 1 天'],
      [seqs.daySkip, 1, '1 号过麦', '第 1 天'],
      [seqs.finalSkip, 4, '4 号过麦', '第 1 天'],
      [seqs.pkSkip, 1, '1 号过麦', '第 1 天'],
    ]);

    const ids = rows.map((row) => row.id);
    expect(ids.indexOf(seqs.sheriffSkip)).toBeLessThan(ids.indexOf(seqs.sheriffSpeech));
    expect(ids.indexOf(seqs.daySpeech)).toBeLessThan(ids.indexOf(seqs.daySkip));
    expect(ids.indexOf(seqs.daySkip)).toBeLessThan(ids.indexOf(seqs.finalSkip));
    expect(ids.indexOf(seqs.finalSkip)).toBeLessThan(ids.indexOf(seqs.pkSkip));
    expect(ids.indexOf(seqs.pkSkip)).toBeLessThan(ids.indexOf(seqs.pkSpeech));

    // 遗言跳过不重复进入发言流，只在公开事件面板保留
    expect(ids).not.toContain(seqs.lastWordsSkip);
    const panelEntries = buildPanelEntries(view, gameId);
    expect(panelEntries.some((entry) => entry.seq === seqs.lastWordsSkip)).toBe(true);
    expect(panelEntries.some((entry) => entry.text === '5 号放弃遗言')).toBe(true);

    // 不带来源与降级标记，不进入语音队列、降级提示或上一句
    for (const row of skips) {
      expect(row.speechSource).toBeUndefined();
      expect(row.degraded).toBeUndefined();
      expect(row.tag).toBeUndefined();
    }
    const voiceSeqs = announcementsFrom(view, 2, gameId).map((item) => item.seq);
    const skipSeqs = [
      seqs.sheriffSkip,
      seqs.sheriffPkSkip,
      seqs.daySkip,
      seqs.finalSkip,
      seqs.pkSkip,
    ];
    for (const seq of skipSeqs) {
      expect(voiceSeqs).not.toContain(seq);
    }
    expect(fallbackNotices(view, times, null)).toEqual([]);
    expect(previousSpeech(scenario.afterSheriffSkip)).toBeNull();
    expect(previousSpeech(scenario.afterDaySkip)).toMatchObject({ seat: 9 });
    expect(previousSpeech(scenario.beforePkSecond)).toBeNull();
  });

  it('非公开、跨局、重复序号与非法席位的过麦事件不进入记录', () => {
    const { gameId, view, seqs } = buildSkipScenario();
    const base = { gameId, ts: 900, visibleTo: 'public' as const };
    const polluted: ProjectedContext = {
      ...view,
      publicEvents: [
        ...view.publicEvents,
        { ...base, seq: seqs.daySkip, type: 'SPEECH_SKIPPED', payload: { seat: 1 } },
        { ...base, seq: 901, type: 'SPEECH_SKIPPED', visibleTo: 'wolves', payload: { seat: 2 } },
        {
          ...base,
          seq: 902,
          type: 'SHERIFF_SPEECH_SKIPPED',
          visibleTo: 'server',
          payload: { seat: 3 },
        },
        { ...base, seq: 903, type: 'SPEECH_SKIPPED', visibleTo: 'self:1', payload: { seat: 1 } },
        {
          ...base,
          gameId: 'other-game',
          seq: 904,
          type: 'SPEECH_SKIPPED',
          payload: { seat: 2 },
        },
        {
          ...base,
          seq: 905,
          type: 'SPEECH_SKIPPED',
          payload: { seat: 99 },
        } as unknown as EventEnvelope,
      ],
    };
    const rows = buildSpeechLines(polluted, buildEventTimes(polluted), initialStreamState, gameId);
    const skips = rows.filter((row) => row.kind === 'skip');
    expect(skips.filter((row) => row.id === seqs.daySkip)).toHaveLength(1);
    for (const forbidden of [901, 902, 903, 904, 905]) {
      expect(rows.some((row) => row.id === forbidden)).toBe(false);
    }
  });
});

describe('主动过麦中性记录 · SpeechFeed / Journal / App 展示与刷新', () => {
  it('桌面中性展示一次，不触发高亮或新发言提醒，切换频道与折叠展开保留', () => {
    const { gameId, view, seqs } = buildSkipScenario();
    const characters = assignCharacters(13);
    const lines = buildSpeechLines(view, buildEventTimes(view), initialStreamState, gameId);
    const wolfLines = [{ id: 1, seat: 4, text: '狼队讨论测试', tag: '狼队讨论' }];

    const { container, rerender } = render(
      <SpeechFeed
        lines={lines}
        wolfLines={wolfLines}
        characters={characters}
        jump={{ seq: seqs.daySkip }}
      />,
    );

    expect(container.querySelectorAll('.feed__skip')).toHaveLength(5);
    const daySkipNode = container.querySelector(`.feed__skip[data-seq="${seqs.daySkip}"]`);
    expect(daySkipNode?.textContent).toContain('1 号过麦');
    expect(daySkipNode?.textContent).not.toContain('系统代发');
    expect(daySkipNode?.textContent).not.toContain('来源存疑');
    expect(daySkipNode?.textContent).not.toContain('模型降级');
    expect(daySkipNode?.querySelector('.char-avatar')).toBeNull();
    expect(daySkipNode?.querySelector('.feed__text')).toBeNull();
    expect(daySkipNode?.className).not.toContain('feed__line--highlight');
    expect(container.querySelector('.feed__line--highlight')).toBeNull();

    // 真实发言仍可高亮，原话条数不含过麦记录
    rerender(
      <SpeechFeed
        lines={lines}
        wolfLines={wolfLines}
        characters={characters}
        jump={{ seq: seqs.daySpeech }}
      />,
    );
    expect(container.querySelector('.feed__line--highlight')?.getAttribute('data-seq')).toBe(
      String(seqs.daySpeech),
    );
    expect(container.querySelectorAll('.feed__line')).toHaveLength(
      lines.filter((line) => line.kind !== 'skip').length,
    );

    // 上翻阅读时新增过麦不误报「有新发言」
    const list = screen.getByRole('list', { name: '公开发言记录' });
    Object.defineProperty(list, 'scrollHeight', { value: 900, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 160, configurable: true });
    list.scrollTop = 20;
    fireEvent.scroll(list);
    rerender(
      <SpeechFeed
        lines={[...lines, { id: seqs.pkSpeech + 2, seat: 7, kind: 'skip', text: '7 号过麦' }]}
        wolfLines={wolfLines}
        characters={characters}
      />,
    );
    expect(screen.queryByRole('button', { name: /有新发言/ })).toBeNull();

    // 切换狼队频道与折叠展开后仍保留中性过麦记录
    fireEvent.click(screen.getByRole('tab', { name: /狼队讨论/ }));
    expect(container.querySelectorAll('.feed__skip')).toHaveLength(0);
    fireEvent.click(screen.getByRole('tab', { name: '公开发言' }));
    expect(container.querySelectorAll('.feed__skip')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    fireEvent.click(screen.getByRole('button', { name: /展开记录/ }));
    const sheriffNode = container.querySelector(`.feed__skip[data-seq="${seqs.sheriffSkip}"]`);
    expect(sheriffNode?.textContent).toContain('1 号跳过竞选发言');
  });

  it('手机手账切换收展与 App 刷新重挂载后只保留一次且零语音播报', async () => {
    const { gameId, view } = buildSkipScenario();
    const lines = buildSpeechLines(view, buildEventTimes(view), initialStreamState, gameId);

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') }));
    render(
      <Journal gameId={gameId} display={view} jump={null} onJump={vi.fn()}>
        <SpeechFeed lines={lines} />
      </Journal>,
    );
    fireEvent.click(screen.getByRole('button', { name: '展开记录' }));
    const panel = screen.getByRole('tabpanel', { name: '发言记录' });
    expect(within(panel).getByText('4 号过麦')).toBeTruthy();
    expect(within(panel).getAllByText('1 号跳过竞选发言')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: '票型' }));
    fireEvent.click(screen.getByRole('tab', { name: '发言记录' }));
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    fireEvent.click(screen.getByRole('button', { name: '展开记录' }));
    expect(within(panel).getByText('4 号过麦')).toBeTruthy();
    cleanup();
    vi.unstubAllGlobals();

    // App 刷新重挂载 + 纯过麦增量不触发语音播报
    const { spoken } = speechOutput();
    const { gameId: roundId, initial } = ballotRounds(true);
    const sheriffSkipEvent = initial.view.publicEvents.find(
      (e) => e.type === 'SHERIFF_SPEECH_SKIPPED',
    );
    if (sheriffSkipEvent === undefined) throw new Error('夹具缺少警上过麦事件');

    const first = await tableAt(roundId, initial);
    closeResults();
    const selector = `.feed__skip[data-seq="${sheriffSkipEvent.seq}"]`;
    expect(first.container.querySelectorAll(selector)).toHaveLength(1);
    const skipRow = first.container.querySelector(selector);
    expect(skipRow?.textContent).toContain('2 号跳过竞选发言');

    const extraSeq = initial.version + 1;
    const extraSelector = `.feed__skip[data-seq="${extraSeq}"]`;
    const withExtraSkip = {
      ...initial,
      version: extraSeq,
      view: {
        ...initial.view,
        publicEvents: [
          ...initial.view.publicEvents,
          {
            gameId: roundId,
            seq: extraSeq,
            ts: extraSeq,
            type: 'SPEECH_SKIPPED' as const,
            visibleTo: 'public' as const,
            payload: { seat: 3 as const },
          },
        ],
      },
    };
    await first.update(withExtraSkip);
    expect(first.container.querySelectorAll(extraSelector)).toHaveLength(1);
    expect(spoken).toEqual([]);

    // 模拟刷新：卸载后按同一投影重挂载
    first.unmount();
    const reloaded = await tableAt(roundId, withExtraSkip);
    closeResults();
    expect(reloaded.container.querySelectorAll(selector)).toHaveLength(1);
    expect(reloaded.container.querySelectorAll(extraSelector)).toHaveLength(1);
    expect(spoken).toEqual([]);
  });
});
