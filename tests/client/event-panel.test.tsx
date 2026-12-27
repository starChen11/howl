import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { EventPanel, buildPanelEntries } from '@client/components/EventPanel';
import { buildEventTimes, buildSpeechLines, LIVE_STREAM_LINE_ID } from '@client/app-helpers';
import { SpectatorBar } from '@client/components/SpectatorBar';
import { initialStreamState } from '@client/use-stream';
import { toggleTruth, initialTruthState } from '@client/state/truth-view';
import { applyEvent } from '@engine/apply';
import { currentSpeaker } from '@engine/phases/day';
import { nextLastWordsSpeaker } from '@engine/phases/last-words';
import { pendingSignups } from '@engine/phases/sheriff';
import { pendingVoters } from '@engine/phases/vote';
import { step } from '@engine/step';
import { project } from '@server/project';
import type { Action } from '@shared/actions';
import type { GameState, SeatId } from '@shared/domain';
import type { GameEvent } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { ROLE_LABELS } from '@shared/terms';
import { sheriffSignupTrace, signupSeats, skipLastWords } from '../fixtures/sheriff';
import { lobbyState, startActionOf } from '../fixtures/states';

/**
 * RFC-013 §5 AC-1 ~ AC-3 / AC-8 ~ AC-10：事件面板与真相开关。
 */

afterEach(cleanup);

it('RFC-037 · 跨日后不改首日警长的日期，只有可见的入夜和天亮公告才推进日期', () => {
  const ev = (seq: number, type: string, payload: unknown) => ({
    seq,
    type,
    payload,
    visibleTo: 'public',
  });
  const events = [
    ev(1, 'SHERIFF_ELECTION_STARTED', { day: 1 }),
    ev(2, 'SHERIFF_ELECTED', { seat: 4 }),
    ev(3, 'DAY_STARTED', { day: 1, diedLastNight: [] }),
    ev(4, 'NIGHT_STARTED', {}),
    ev(5, 'PLAYER_DIED', { seat: 2, cause: 'shoot' }),
    ev(6, 'DAY_STARTED', { day: 2, diedLastNight: [5] }),
    ev(7, 'PLAYER_DIED', { seat: 3, cause: 'shoot' }),
    ev(8, 'NIGHT_STARTED', { day: 3 }),
    ev(9, 'PLAYER_DIED', { seat: 6, cause: 'shoot' }),
  ];
  const entries = buildPanelEntries({ ...ctx(events), day: 3, phase: 'NIGHT' });
  expect(entries.map((e) => [e.seq, e.day])).toEqual([
    [2, 1],
    [5, 2],
    [6, 2],
    [7, 2],
    [9, 3],
  ]);
  render(<EventPanel entries={entries} />);
  for (const label of [
    '第 1 天 · #2',
    '第 2 夜 · #5',
    '第 2 天 · #6',
    '第 2 天 · #7',
    '第 3 夜 · #9',
  ])
    expect(screen.getByText(label)).toBeTruthy();
});
it('RFC-037 · 没有日期依据的旧片段不能套用当前日期', () => {
  render(<EventPanel entries={buildPanelEntries(ctx([votes]))} />);
  expect(screen.getByText('时间未知 · #3')).toBeTruthy();
});

function ctx(events: unknown[] = []): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: false, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [2, 3],
    deadSeats: [1],
    publicEvents: events as never,
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    pending: null,
  } as ProjectedContext;
}

const dayStarted = {
  gameId: 'g',
  seq: 1,
  ts: 0,
  type: 'DAY_STARTED',
  visibleTo: 'public',
  payload: { day: 2, diedLastNight: [1], speechStartSeat: 2 },
};
const died = {
  gameId: 'g',
  seq: 2,
  ts: 0,
  type: 'PLAYER_DIED',
  visibleTo: 'public',
  payload: { seat: 1, cause: 'wolf' },
};
const votes = {
  gameId: 'g',
  seq: 3,
  ts: 0,
  type: 'VOTE_REVEALED',
  visibleTo: 'public',
  payload: {
    votes: [
      { seat: 2, target: 3 },
      { seat: 3, target: 'abstain' },
    ],
  },
};
const speech = {
  gameId: 'g',
  seq: 4,
  ts: 0,
  type: 'SPEECH',
  visibleTo: 'public',
  payload: { seat: 2, text: '我觉得 3 号像' },
};

describe('AC-1 / AC-2 · 面板只有三类公开事件', () => {
  it('发言与角色不出现在面板里', () => {
    const entries = buildPanelEntries(ctx([dayStarted, died, votes, speech]));

    // 天亮播报 + 票型；夜间那条 PLAYER_DIED 不重复计入
    expect(entries.map((entry) => entry.kind)).toEqual(['death', 'vote']);
    expect(JSON.stringify(entries)).not.toContain('我觉得');
    expect(JSON.stringify(entries)).not.toContain('role');
  });
});

it('首条可见狼聊的序号可以晚于 2，第一天的公告可校准此前的首夜，残缺旧片段不套用当前日次', () => {
  const chat = {
    gameId: 'g',
    seq: 12,
    ts: 0,
    type: 'WOLF_CHAT_POSTED',
    visibleTo: 'wolves',
    payload: { seat: 2, text: '先听听。' },
  } as const;
  const first = { ...ctx([]), privateEvents: [chat], day: 1 };
  expect(buildEventTimes(first).get(12)).toBe('第 1 夜');
  const later = { ...first, day: 4 };
  expect(buildEventTimes(later).get(12)).toBe('时间未知');
  const newDay = {
    ...chat,
    seq: 15,
    type: 'DAY_STARTED',
    visibleTo: 'public',
    payload: { day: 1, diedLastNight: [] },
  } as const;
  expect(buildEventTimes({ ...later, publicEvents: [newDay] }).get(12)).toBe('第 1 夜');
  const unproven = { ...newDay, payload: { day: 3, diedLastNight: [] } };
  expect(buildEventTimes({ ...later, publicEvents: [unproven] }).get(12)).toBe('时间未知');
});

it('同一条记录在讨论区和面板同日，不重复计首夜，不覆盖旧公告的明确日次', () => {
  const records = [
    { ...dayStarted, type: 'GAME_STARTED', payload: {} },
    { ...dayStarted, seq: 2, type: 'NIGHT_STARTED', payload: {} },
    {
      ...dayStarted,
      seq: 3,
      type: 'LAST_WORDS_STARTED',
      payload: { day: 3, seats: [7], mode: 'exile' },
    },
    { ...dayStarted, seq: 4, type: 'LAST_WORDS', payload: { seat: 7, text: '前面两天…' } },
    { ...dayStarted, seq: 5, type: 'NIGHT_STARTED', payload: { day: 5 } },
    { ...dayStarted, seq: 6, type: 'PHASE_CHANGED', payload: { to: 'NIGHT_WOLF_CHAT' } },
  ];
  expect([...buildEventTimes(ctx(records)).values()]).toEqual([
    '第 1 夜',
    '第 1 夜',
    '第 3 天',
    '第 3 天',
    '第 5 夜',
    '第 5 夜',
  ]);
  expect(buildEventTimes(ctx([votes])).get(3)).toBe('时间未知');
});

it('旧记录只有遗言开始事件时，沿用它声明的第 3 天，下一夜从第 4 夜开始', () => {
  const events = [
    { ...dayStarted, type: 'LAST_WORDS_STARTED', payload: { day: 3, mode: 'exile', seats: [5] } },
    { ...dayStarted, seq: 2, type: 'LAST_WORDS', payload: { seat: 5, text: '守好警徽' } },
    { ...dayStarted, seq: 3, type: 'NIGHT_STARTED', payload: {} },
    { ...died, seq: 4, payload: { seat: 2, cause: 'shoot' } },
  ];
  expect(
    buildPanelEntries(ctx(events))
      .filter((e) => [1, 2, 4].includes(e.seq))
      .map((e) => [e.seq, e.day, e.night]),
  ).toEqual([
    [1, 3, false],
    [2, 3, false],
    [4, 4, true],
  ]);
});

describe('AC-3 · 每条显示 seq 与第 N 天', () => {
  it('条目带 seq 与天数', () => {
    const entries = buildPanelEntries(ctx([dayStarted, died]));
    expect(entries[0]).toMatchObject({ seq: 1, day: 2, kind: 'death', text: '1 号出局' });
  });
});

describe('AC-4 · 点条目能定位到发言流', () => {
  it('点击回调带上对应 seq', async () => {
    const user = userEvent.setup();
    const jumped: number[] = [];
    render(
      <EventPanel
        entries={buildPanelEntries(ctx([dayStarted, died, speech]))}
        onJump={(seq) => jumped.push(seq)}
      />,
    );

    await user.click(screen.getByRole('button', { name: /1 号出局/ }));
    // 锚点是「此前最近的一条发言」：这里 `speech` 是 seq 4。
    expect(jumped).toEqual([4]);
  });
});

describe('AC-8 / AC-10 · 真相开关默认关闭、可开可关', () => {
  it('默认 false；切换两次回到 false', () => {
    expect(initialTruthState.enabled).toBe(false);
    const on = toggleTruth(initialTruthState);
    expect(on.enabled).toBe(true);
    expect(toggleTruth(on).enabled).toBe(false);
  });

  it('观战条按钮的 aria-pressed 反映当前状态', () => {
    render(<SpectatorBar truthEnabled={false} onToggleTruth={() => undefined} />);
    expect(screen.getByRole('button', { name: '打开真相视图' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    cleanup();
    render(<SpectatorBar truthEnabled onToggleTruth={() => undefined} />);
    expect(screen.getByRole('button', { name: '关闭真相视图' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});

describe('AC-4 · 没有可定位的发言时按钮不可点', () => {
  it('anchor 为 null 时禁用，不会静默跳到错误位置', () => {
    render(<EventPanel entries={buildPanelEntries(ctx([dayStarted]))} onJump={() => undefined} />);
    expect((screen.getByRole('button', { name: /1 号出局/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe('AC-1 · 放逐与枪杀也是独立条目', () => {
  it('lynch 与 shoot 都进入面板，且不重复计夜间死亡', () => {
    const banish = {
      gameId: 'g',
      seq: 5,
      ts: 0,
      type: 'PLAYER_DIED',
      visibleTo: 'public',
      payload: { seat: 3, cause: 'lynch' },
    };
    const shoot = {
      gameId: 'g',
      seq: 6,
      ts: 0,
      type: 'PLAYER_DIED',
      visibleTo: 'public',
      payload: { seat: 4, cause: 'shoot' },
    };
    const entries = buildPanelEntries(ctx([dayStarted, banish, shoot]));

    expect(entries.map((entry) => entry.kind)).toEqual(['death', 'banish', 'death']);
    expect(entries.some((entry) => entry.text.includes('被放逐'))).toBe(true);
    expect(entries.some((entry) => entry.text.includes('被开枪带走'))).toBe(true);
  });

  it('同一天两名夜间死者不会产生重复 key', () => {
    const twoDeaths = {
      gameId: 'g',
      seq: 1,
      ts: 0,
      type: 'DAY_STARTED',
      visibleTo: 'public',
      payload: { day: 2, diedLastNight: [1, 4], speechStartSeat: 2 },
    };
    const entries = buildPanelEntries(ctx([twoDeaths]));
    const keys = entries.map((entry) => `${entry.seq}-${entry.kind}-${entry.text}`);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('C-135 · 锚点取「此前最近」的发言', () => {
  it('事件之前有发言、之后也有发言时，跳到此前最近的那条', () => {
    const before = {
      gameId: 'g',
      seq: 2,
      ts: 0,
      type: 'SPEECH',
      visibleTo: 'public',
      payload: { seat: 2, text: '前面的发言' },
    };
    const event = {
      gameId: 'g',
      seq: 3,
      ts: 0,
      type: 'VOTE_REVEALED',
      visibleTo: 'public',
      payload: { votes: [{ seat: 2, target: 3 }] },
    };
    const after = {
      gameId: 'g',
      seq: 5,
      ts: 0,
      type: 'SPEECH',
      visibleTo: 'public',
      payload: { seat: 3, text: '后面的发言' },
    };
    const entries = buildPanelEntries(ctx([dayStarted, before, event, after]));

    expect(entries.find((entry) => entry.kind === 'vote')?.anchor).toBe(2);
  });
});

describe('C-149 · 同天两名死者不会触发重复 key 告警', () => {
  it('渲染时不输出 "same key" 警告', () => {
    const errors: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    };
    try {
      const twoDeaths = {
        gameId: 'g',
        seq: 1,
        ts: 0,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        payload: { day: 2, diedLastNight: [1, 4], speechStartSeat: 2 },
      };
      render(<EventPanel entries={buildPanelEntries(ctx([twoDeaths]))} />);
      expect(errors.filter((line) => line.includes('same key'))).toEqual([]);
    } finally {
      console.error = original;
    }
  });
});

it('跳过遗言只定位可见的原话，既没有前文也没有后文时禁用', async () => {
  const skipped = { ...died, type: 'LAST_WORDS_SKIPPED', seq: 6, payload: { seat: 1 } };
  const prior = { ...speech, seq: 5, type: 'SHERIFF_SPEECH' };
  const after = { ...speech, seq: 7, type: 'LAST_WORDS' };
  const user = userEvent.setup();
  const jumps: number[] = [];
  const panel = (events: unknown[]) => (
    <EventPanel entries={buildPanelEntries(ctx(events))} onJump={(seq) => jumps.push(seq)} />
  );
  const { rerender } = render(panel([skipped]));
  const trigger = () => screen.getByRole('button', { name: /1 号放弃遗言/ });
  expect(trigger().hasAttribute('disabled')).toBe(true);
  await user.click(trigger());
  expect(jumps).toEqual([]);
  rerender(panel([skipped, after]));
  await user.click(trigger());
  rerender(panel([speech, prior, skipped, after]));
  await user.click(trigger());
  expect(jumps).toEqual([7, 5]);
});

it('同一席位重复原话，发言、遗言各留一条，重复事件和流式尾声不再追加', () => {
  const words = { ...speech, seq: 7, type: 'LAST_WORDS' };
  const view = ctx([speech, speech, words]);
  const lines = buildSpeechLines(view, buildEventTimes(view), {
    ...initialStreamState,
    phase: 'done',
    seat: 2,
    text: speech.payload.text,
  });
  expect(lines.map((line) => [line.id, line.tag])).toEqual([
    [4, undefined],
    [7, '遗言'],
  ]);
  const later = buildSpeechLines(view, buildEventTimes(view), {
    ...initialStreamState,
    phase: 'speaking',
    seat: 2,
    speechId: 9,
    text: speech.payload.text,
  });
  expect(later.map((line) => line.id)).toEqual([4, 7, LIVE_STREAM_LINE_ID]);
  const degraded = buildSpeechLines(view, buildEventTimes(view), {
    ...initialStreamState,
    phase: 'degraded',
    seat: 2,
    lastId: 8,
    fallbackText: speech.payload.text,
  });
  expect(degraded.filter((line) => line.degraded).map((line) => line.id)).toEqual([7]);
});

/** 固定种子（20261117）：狼 [2,3,8]、预言家 1、女巫 4、猎人 5、村民 [6,7,9]。 */
function realProjectionTable(observer: SeatId = 6) {
  const lobby = lobbyState({ seed: 20_261_117, playerSeat: observer });
  const started = step(lobby, startActionOf(lobby));
  let state: GameState = started.state;
  const events: GameEvent[] = [...started.events];
  let ts = 2_000;

  const act = (action: Action) => {
    const result = step(state, action);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    state = result.state;
    events.push(...result.events);
  };

  const runNight = (kill: SeatId, poison?: SeatId) => {
    const wolves = state.seats.filter((seat) => seat.alive && seat.role === 'wolf');
    for (const wolf of wolves) act({ type: 'WOLF_READY', seat: wolf.seat, ts: ts++ });
    for (const wolf of wolves) {
      act({ type: 'WOLF_VOTE', seat: wolf.seat, target: kill, ts: ts++ });
    }
    const seer = state.seats.find((seat) => seat.alive && seat.role === 'seer');
    const target = state.seats.find((seat) => seat.alive && seat.seat !== seer?.seat);
    if (seer && target) {
      act({ type: 'SEER_CHECK', seat: seer.seat, target: target.seat, ts: ts++ });
    }
    const witch = state.seats.find((seat) => seat.alive && seat.role === 'witch');
    if (witch) {
      act(
        poison === undefined
          ? { type: 'WITCH_ACT', seat: witch.seat, potion: 'none', ts: ts++ }
          : { type: 'WITCH_ACT', seat: witch.seat, potion: 'poison', target: poison, ts: ts++ },
      );
    }
  };

  const skipElection = () => {
    for (let guard = 0; guard < 12 && state.phase === 'DAY_SHERIFF_SIGNUP'; guard += 1) {
      const seat = pendingSignups(state)[0];
      if (seat === undefined) break;
      act({ type: 'SHERIFF_SIGNUP', seat, run: false, ts: ts++ });
    }
  };

  const skipAllLastWords = () => {
    for (let guard = 0; guard < 10 && state.phase === 'DAY_LAST_WORDS'; guard += 1) {
      const seat = nextLastWordsSpeaker(state);
      if (seat === undefined) break;
      act({ type: 'SPEECH_SKIP', seat, ts: ts++ });
    }
  };

  const finishDaySpeech = () => {
    for (let guard = 0; guard < 12 && state.phase === 'DAY_SPEECH'; guard += 1) {
      const seat = currentSpeaker(state);
      if (seat === undefined) break;
      act({ type: 'SPEECH_SKIP', seat, ts: ts++ });
    }
  };

  const voteAll = (target: SeatId | 'abstain') => {
    for (let guard = 0; guard < 12 && state.phase === 'DAY_VOTE'; guard += 1) {
      const seat = pendingVoters(state)[0];
      if (seat === undefined) break;
      act({ type: 'VOTE', seat, target: seat === target ? 'abstain' : target, ts: ts++ });
    }
  };

  const viewFor = (seat: SeatId = observer) =>
    project({ state, events, observer: seat, pending: null });
  const nextTs = () => ts++;
  return {
    act,
    runNight,
    skipElection,
    skipAllLastWords,
    finishDaySpeech,
    voteAll,
    viewFor,
    nextTs,
    stateOf: () => state,
  };
}

function publicSeqOf(
  projected: ProjectedContext,
  predicate: (event: ProjectedContext['publicEvents'][number]) => boolean,
): number {
  const found = projected.publicEvents.find(predicate);
  expect(found).toBeDefined();
  return found?.seq ?? -1;
}

function deathEntriesOf(projected: ProjectedContext) {
  return buildPanelEntries(projected).filter(
    (entry) => entry.kind === 'death' || entry.kind === 'banish',
  );
}

describe('RFC-013 C-446 · 真实投影下的公开出局记录', () => {
  it('首日普通自曝后第二夜开枪终局，未天亮也能确定枪杀日期', () => {
    const table = realProjectionTable(6);
    table.runNight(6);
    table.skipElection();
    table.skipAllLastWords();
    table.act({ type: 'SELF_EXPOSE', seat: 3, ts: table.nextTs() });
    table.runNight(5, 7);
    table.act({ type: 'HUNTER_SHOOT', seat: 5, target: 9, ts: table.nextTs() });
    expect(table.stateOf().phase).toBe('FINISHED');
    const projected = table.viewFor(6);
    const shot = publicSeqOf(projected, (e) => e.type === 'HUNTER_SHOOT');
    const rows = deathEntriesOf(projected);
    expect(rows.map((row) => row.text)).toEqual(['6 号出局', '3 号自曝出局', '9 号被开枪带走']);
    expect(rows.at(-1)).toMatchObject({ seq: shot, day: 2, night: true });
    const fragment = projected.publicEvents.filter((event) => event.type === 'HUNTER_SHOOT');
    expect(deathEntriesOf({ ...projected, phase: 'NIGHT', publicEvents: fragment })).toEqual([]);
    expect(deathEntriesOf({ ...projected, publicEvents: fragment })[0]?.day).toBeNull();
  });

  it('首夜遗言后开枪与白天自曝都按原序号、日期和锚点进入面板，不泄漏刀毒或身份', () => {
    const table = realProjectionTable(6);
    table.runNight(5);
    table.skipElection();
    table.act({ type: 'SPEECH', seat: 5, text: '我带走 2 号', ts: table.nextTs() });
    table.act({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts: table.nextTs() });
    const speaker = currentSpeaker(table.stateOf());
    expect(speaker).toBeDefined();
    if (speaker !== undefined) {
      table.act({ type: 'SPEECH', seat: speaker, text: '先记一下场上信息', ts: table.nextTs() });
    }
    table.act({ type: 'SELF_EXPOSE', seat: 3, ts: table.nextTs() });
    table.runNight(7);

    const projected = table.viewFor(6);
    const entries = buildPanelEntries(projected);
    const deaths = deathEntriesOf(projected);

    const day1Seq = publicSeqOf(
      projected,
      (e) => e.type === 'DAY_STARTED' && (e.payload as { day: number }).day === 1,
    );
    const lastWordsSeq = publicSeqOf(projected, (e) => e.type === 'LAST_WORDS');
    const shootSeq = publicSeqOf(projected, (e) => e.type === 'HUNTER_SHOOT');
    const daySpeechSeq = publicSeqOf(projected, (e) => e.type === 'SPEECH');
    const exposeDiedSeq = publicSeqOf(
      projected,
      (e) =>
        e.type === 'PLAYER_DIED' &&
        (e.payload as { seat: number; cause: string }).seat === 3 &&
        (e.payload as { cause: string }).cause === 'self-expose',
    );
    const day2Seq = publicSeqOf(
      projected,
      (e) => e.type === 'DAY_STARTED' && (e.payload as { day: number }).day === 2,
    );

    expect(deaths).toEqual([
      {
        seq: day1Seq,
        day: 1,
        night: false,
        kind: 'death',
        text: '5 号出局',
        anchor: lastWordsSeq,
      },
      {
        seq: shootSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '2 号被开枪带走',
        anchor: lastWordsSeq,
      },
      {
        seq: exposeDiedSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '3 号自曝出局',
        anchor: daySpeechSeq,
      },
      {
        seq: day2Seq,
        day: 2,
        night: false,
        kind: 'death',
        text: '7 号出局',
        anchor: daySpeechSeq,
      },
    ]);

    const serialized = JSON.stringify(entries);
    for (const word of Object.values(ROLE_LABELS)) expect(serialized).not.toContain(word);
    expect(serialized).not.toContain('被狼刀');
    expect(serialized).not.toContain('被毒');
  });

  it('首夜放弃开枪不生成目标；普通、竞选中及仅 SELF_EXPOSE 自曝各有一条记录', () => {
    const declined = realProjectionTable(6);
    declined.runNight(5);
    declined.skipElection();
    declined.skipAllLastWords();
    declined.act({ type: 'HUNTER_SHOOT', seat: 5, ts: declined.nextTs() });
    declined.act({ type: 'SELF_EXPOSE', seat: 3, ts: declined.nextTs() });

    const declinedView = declined.viewFor(6);
    const day1Seq = publicSeqOf(declinedView, (e) => e.type === 'DAY_STARTED');
    const exposeSeq = publicSeqOf(
      declinedView,
      (e) => e.type === 'PLAYER_DIED' && (e.payload as { cause: string }).cause === 'self-expose',
    );
    expect(deathEntriesOf(declinedView)).toEqual([
      { seq: day1Seq, day: 1, night: false, kind: 'death', text: '5 号出局', anchor: null },
      {
        seq: exposeSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '3 号自曝出局',
        anchor: null,
      },
    ]);

    const election = realProjectionTable(7);
    election.runNight(6);
    election.act({ type: 'SELF_EXPOSE', seat: 3, ts: election.nextTs() });
    const electionView = election.viewFor(7);
    const elecExposeSeq = publicSeqOf(
      electionView,
      (e) => e.type === 'PLAYER_DIED' && (e.payload as { cause: string }).cause === 'self-expose',
    );
    const elecDawnSeq = publicSeqOf(electionView, (e) => e.type === 'DAY_STARTED');
    expect(deathEntriesOf(electionView)).toEqual([
      {
        seq: elecExposeSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '3 号自曝出局',
        anchor: null,
      },
      {
        seq: elecDawnSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '6 号出局',
        anchor: null,
      },
    ]);

    const onlyExpose = ctx([
      { ...dayStarted, seq: 1, payload: { day: 1, diedLastNight: [], speechStartSeat: 2 } },
      { ...dayStarted, seq: 8, type: 'SELF_EXPOSE', payload: { seat: 3 } },
    ]);
    expect(deathEntriesOf(onlyExpose)).toEqual([
      { seq: 8, day: 1, night: false, kind: 'death', text: '3 号自曝出局', anchor: null },
    ]);
  });

  it('第二夜开枪直接终局时只补齐公开的开枪目标，不提前泄漏未公布的刀毒死亡与身份', () => {
    const table = realProjectionTable(6);
    table.runNight(6);
    table.skipElection();
    table.skipAllLastWords();
    table.finishDaySpeech();
    table.voteAll('abstain');
    table.runNight(5, 7);
    table.act({ type: 'HUNTER_SHOOT', seat: 5, target: 9, ts: table.nextTs() });
    expect(table.stateOf().phase).toBe('FINISHED');

    const projected = table.viewFor(6);
    const day1Seq = publicSeqOf(projected, (e) => e.type === 'DAY_STARTED');
    const shootSeq = publicSeqOf(projected, (e) => e.type === 'HUNTER_SHOOT');
    const deaths = deathEntriesOf(projected);
    expect(deaths).toEqual([
      { seq: day1Seq, day: 1, night: false, kind: 'death', text: '6 号出局', anchor: null },
      {
        seq: shootSeq,
        day: 2,
        night: true,
        kind: 'death',
        text: '9 号被开枪带走',
        anchor: null,
      },
    ]);

    const serialized = JSON.stringify(buildPanelEntries(projected));
    for (const word of Object.values(ROLE_LABELS)) expect(serialized).not.toContain(word);
    expect(serialized).not.toContain('被狼刀');
    expect(serialized).not.toContain('被毒');
    expect(deaths.some((entry) => entry.text.includes('5 号') || entry.text.includes('7 号'))).toBe(
      false,
    );

    // 未天亮且未终局的夜间片段不得提前暴露夜间开枪目标或刀毒死亡。
    const premature = {
      ...projected,
      phase: 'NIGHT' as const,
      publicEvents: [
        ...projected.publicEvents.filter((event) => event.type !== 'GAME_ENDED'),
        { ...died, seq: 99, payload: { seat: 5, cause: 'wolf' } } as never,
        { ...died, seq: 100, payload: { seat: 7, cause: 'poison' } } as never,
      ],
    };
    expect(deathEntriesOf(premature)).toEqual([
      { seq: day1Seq, day: 1, night: false, kind: 'death', text: '6 号出局', anchor: null },
    ]);
  });

  it('白天放逐后开枪只记公开死亡序号，次夜开枪继续天亮只记天亮合报，不重复也不漏记', () => {
    const exile = realProjectionTable(6);
    exile.runNight(6);
    exile.skipElection();
    exile.skipAllLastWords();
    exile.finishDaySpeech();
    exile.voteAll(5);
    exile.skipAllLastWords();
    exile.act({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts: exile.nextTs() });

    const exileView = exile.viewFor(6);
    const exileDawnSeq = publicSeqOf(exileView, (e) => e.type === 'DAY_STARTED');
    const lynchSeq = publicSeqOf(
      exileView,
      (e) => e.type === 'PLAYER_DIED' && (e.payload as { cause: string }).cause === 'lynch',
    );
    const shootDiedSeq = publicSeqOf(
      exileView,
      (e) => e.type === 'PLAYER_DIED' && (e.payload as { cause: string }).cause === 'shoot',
    );
    expect(deathEntriesOf(exileView)).toEqual([
      {
        seq: exileDawnSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '6 号出局',
        anchor: null,
      },
      {
        seq: lynchSeq,
        day: 1,
        night: false,
        kind: 'banish',
        text: '5 号被放逐',
        anchor: null,
      },
      {
        seq: shootDiedSeq,
        day: 1,
        night: false,
        kind: 'death',
        text: '2 号被开枪带走',
        anchor: null,
      },
    ]);

    const dawnShot = realProjectionTable(6);
    dawnShot.runNight(6);
    dawnShot.skipElection();
    dawnShot.skipAllLastWords();
    dawnShot.finishDaySpeech();
    dawnShot.voteAll('abstain');
    dawnShot.runNight(5);
    dawnShot.act({ type: 'HUNTER_SHOOT', seat: 5, target: 2, ts: dawnShot.nextTs() });

    const dawnShotView = dawnShot.viewFor(6);
    const d1Seq = publicSeqOf(
      dawnShotView,
      (e) => e.type === 'DAY_STARTED' && (e.payload as { day: number }).day === 1,
    );
    const d2Seq = publicSeqOf(
      dawnShotView,
      (e) => e.type === 'DAY_STARTED' && (e.payload as { day: number }).day === 2,
    );
    expect(deathEntriesOf(dawnShotView)).toEqual([
      { seq: d1Seq, day: 1, night: false, kind: 'death', text: '6 号出局', anchor: null },
      { seq: d2Seq, day: 2, night: false, kind: 'death', text: '2 号出局', anchor: null },
      { seq: d2Seq, day: 2, night: false, kind: 'death', text: '5 号出局', anchor: null },
    ]);

    const dawnDecline = realProjectionTable(6);
    dawnDecline.runNight(6);
    dawnDecline.skipElection();
    dawnDecline.skipAllLastWords();
    dawnDecline.finishDaySpeech();
    dawnDecline.voteAll('abstain');
    dawnDecline.runNight(5);
    dawnDecline.act({ type: 'HUNTER_SHOOT', seat: 5, ts: dawnDecline.nextTs() });

    const dawnDeclineView = dawnDecline.viewFor(6);
    const dd1Seq = publicSeqOf(
      dawnDeclineView,
      (e) => e.type === 'DAY_STARTED' && (e.payload as { day: number }).day === 1,
    );
    const dd2Seq = publicSeqOf(
      dawnDeclineView,
      (e) => e.type === 'DAY_STARTED' && (e.payload as { day: number }).day === 2,
    );
    expect(deathEntriesOf(dawnDeclineView)).toEqual([
      { seq: dd1Seq, day: 1, night: false, kind: 'death', text: '6 号出局', anchor: null },
      { seq: dd2Seq, day: 2, night: false, kind: 'death', text: '5 号出局', anchor: null },
    ]);
  });
});

describe('CR-032 · 遗言转夜与来源署名：公开面板不给系统记录署玩家名', () => {
  const phrase = '我先过。';

  function exileTurnNight(mode: 'explicit' | 'legacy' | 'conflict') {
    const lobby = lobbyState({ seed: 20_261_117, playerSeat: 6 });
    const started = step(lobby, startActionOf(lobby));
    let state: GameState = started.state;
    const events: GameEvent[] = [...started.events];
    let ts = 3_000;
    const act = (action: Action, speechSource?: 'speaker' | 'system' | 'uncertain') => {
      const result = step(state, action);
      expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
      state = result.state;
      events.push(
        ...result.events.map((event) =>
          speechSource !== undefined && event.type === 'LAST_WORDS'
            ? ({ ...event, payload: { ...event.payload, speechSource } } as GameEvent)
            : event,
        ),
      );
      return result.events;
    };

    for (const seat of [2, 3, 8] as const) act({ type: 'WOLF_READY', seat, ts: ts++ });
    for (const seat of [2, 3, 8] as const) act({ type: 'WOLF_VOTE', seat, target: 6, ts: ts++ });
    act({ type: 'SEER_CHECK', seat: 1, target: 2, ts: ts++ });
    act({ type: 'WITCH_ACT', seat: 4, potion: 'none', ts: ts++ });
    for (let guard = 0; guard < 12 && state.phase === 'DAY_SHERIFF_SIGNUP'; guard += 1) {
      const seat = pendingSignups(state)[0];
      if (seat === undefined) break;
      act({ type: 'SHERIFF_SIGNUP', seat, run: false, ts: ts++ });
    }
    // 6 号真实遗言故意带伪系统标签，验证不凭中文匹配猜作者。
    const realEvents = act(
      { type: 'SPEECH', seat: 6, text: `【系统代发】${phrase}`, ts: ts++ },
      'speaker',
    );
    const realSeq = realEvents.find((event) => event.type === 'LAST_WORDS')?.seq ?? -1;
    for (let guard = 0; guard < 12 && state.phase === 'DAY_SPEECH'; guard += 1) {
      const seat = currentSpeaker(state);
      if (seat === undefined) break;
      act({ type: 'SPEECH_SKIP', seat, ts: ts++ });
    }
    for (let guard = 0; guard < 12 && state.phase === 'DAY_VOTE'; guard += 1) {
      const seat = pendingVoters(state)[0];
      if (seat === undefined) break;
      act({ type: 'VOTE', seat, target: seat === 7 ? 'abstain' : 7, ts: ts++ });
    }
    expect(state.phase).toBe('DAY_LAST_WORDS');
    const exileEvents = act(
      { type: 'SPEECH', seat: 7, text: phrase, ts: ts++ },
      mode === 'explicit' ? 'system' : undefined,
    );
    const exileSeq = exileEvents.find((event) => event.type === 'LAST_WORDS')?.seq ?? -1;
    expect(state.phase).toBe('NIGHT_WOLF_CHAT');
    expect(state.day).toBe(2);

    events.push({
      gameId: state.gameId,
      seq: state.seq + 1,
      ts: ts++,
      type: 'DEGRADED',
      visibleTo: 'public',
      payload:
        mode === 'explicit'
          ? { seat: 7, phase: 'DAY_LAST_WORDS', fallbackText: phrase, speechSeq: exileSeq }
          : mode === 'legacy'
            ? { seat: 7, phase: 'DAY_LAST_WORDS', fallbackText: phrase }
            : { seat: 7, phase: 'DAY_LAST_WORDS', fallbackText: '冲突短句' },
    } as GameEvent);

    const projected = project({ state, events, observer: 6, pending: null });
    return { projected, realSeq, exileSeq };
  }

  it('放逐遗言转夜后，新旧系统代发与存疑记录保留第 1 天且不署玩家名，真实同文与伪标签仍署玩家名', () => {
    const explicit = exileTurnNight('explicit');
    const explicitEntries = buildPanelEntries(explicit.projected);
    expect(explicitEntries.find((entry) => entry.seq === explicit.realSeq)).toEqual({
      seq: explicit.realSeq,
      day: 1,
      night: false,
      kind: 'last-words',
      text: `6 号遗言：【系统代发】${phrase}`,
      stageSummary: '6 号遗言（正在播报）',
      anchor: explicit.realSeq,
    });
    expect(explicitEntries.find((entry) => entry.seq === explicit.exileSeq)).toEqual({
      seq: explicit.exileSeq,
      day: 1,
      night: false,
      kind: 'last-words',
      text: `系统代发（7 号遗言轮次）：${phrase}`,
      anchor: explicit.exileSeq,
    });

    // 舞台播报序号即使撞上代发序号，也不能渲染成「7 号遗言（正在播报）」。
    render(<EventPanel entries={explicitEntries} stageSeq={explicit.exileSeq} />);
    expect(screen.getByText(`系统代发（7 号遗言轮次）：${phrase}`)).toBeTruthy();
    expect(screen.queryByText('7 号遗言（正在播报）')).toBeNull();
    expect(screen.queryByText(`7 号遗言：${phrase}`)).toBeNull();
    cleanup();

    const legacy = exileTurnNight('legacy');
    const legacyEntry = buildPanelEntries(legacy.projected).find((e) => e.seq === legacy.exileSeq);
    expect(legacyEntry).toEqual({
      seq: legacy.exileSeq,
      day: 1,
      night: false,
      kind: 'last-words',
      text: `系统代发（7 号遗言轮次）：${phrase}`,
      anchor: legacy.exileSeq,
    });

    const conflict = exileTurnNight('conflict');
    const conflictEntry = buildPanelEntries(conflict.projected).find(
      (e) => e.seq === conflict.exileSeq,
    );
    expect(conflictEntry).toEqual({
      seq: conflict.exileSeq,
      day: 1,
      night: false,
      kind: 'last-words',
      text: `来源存疑（7 号遗言轮次）：${phrase}`,
      anchor: conflict.exileSeq,
    });
  });

  it('同席原话、脚本、主动放弃、系统代发与存疑在面板中清晰分开', () => {
    const lw = (seq: number, payload: unknown) => ({
      ...dayStarted,
      seq,
      type: 'LAST_WORDS',
      payload,
    });
    const events = [
      {
        ...dayStarted,
        seq: 1,
        payload: { day: 1, diedLastNight: [2, 3, 4, 5], speechStartSeat: 6 },
      },
      lw(2, { seat: 2, text: phrase, speechSource: 'speaker' }),
      lw(3, { seat: 3, text: phrase }),
      { ...dayStarted, seq: 4, type: 'LAST_WORDS_SKIPPED', payload: { seat: 4 } },
      lw(5, { seat: 5, text: phrase, speechSource: 'system' }),
      lw(6, { seat: 6, text: phrase, speechSource: 'uncertain' }),
    ];
    const entries = buildPanelEntries(ctx(events)).filter((entry) => entry.kind === 'last-words');
    expect(entries.map((entry) => [entry.seq, entry.text, entry.stageSummary])).toEqual([
      [2, `2 号遗言：${phrase}`, '2 号遗言（正在播报）'],
      [3, `3 号遗言：${phrase}`, '3 号遗言（正在播报）'],
      [4, '4 号放弃遗言', undefined],
      [5, `系统代发（5 号遗言轮次）：${phrase}`, undefined],
      [6, `来源存疑（6 号遗言轮次）：${phrase}`, undefined],
    ]);
  });
});

describe('CR-032 / RFC-036 AC-3 · 票型锚点跳过代发与存疑，保留直接查记录与非票型定位', () => {
  const phrase = '我先过。';
  const forged = '【系统代发】我先过。';

  it('C-406 真实投影：归票系统代发被票型跳过并回查 #63 原话，非票型定位与直接查代发保留', () => {
    const trace = sheriffSignupTrace({ seed: 13, killTarget: 5 });
    const sign = signupSeats(trace.state, [4]);
    let state = sign.state;
    const events: GameEvent[] = [...trace.events, ...sign.events];
    const run = (action: Action) => {
      const result = step(state, action);
      expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
      state = result.state;
      events.push(...result.events);
    };

    run({ type: 'SPEECH', seat: 4, text: phrase, ts: 110 });
    run({ type: 'SHERIFF_WITHDRAW', seat: 4, withdraw: false, ts: 120 });
    const day = skipLastWords(state);
    state = day.state;
    events.push(...day.events);
    run({ type: 'SHERIFF_ORDER', seat: 4, startSeat: 6, direction: 'clockwise', ts: 190 });
    for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i += 1) {
      const seat = currentSpeaker(state);
      if (seat === undefined) break;
      run({ type: 'SPEECH', seat, ts: 200 + i, text: seat === 4 ? phrase : '先听完再投。' });
    }
    expect(state.phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
    run({ type: 'SPEECH', seat: 4, text: phrase, ts: 300 });
    expect(state.phase).toBe('DAY_VOTE');

    // 旧式未带 speechSeq 的 DEGRADED：服务端 project() 会将归票标为 system，保留普通同文原话。
    const marker: GameEvent = {
      type: 'DEGRADED',
      gameId: state.gameId,
      seq: state.seq + 1,
      ts: 301,
      visibleTo: 'public',
      payload: { seat: 4, phase: 'DAY_SHERIFF_FINAL_SPEECH', fallbackText: phrase },
    };
    state = applyEvent(state, marker);
    events.push(marker);
    for (const { seat, alive } of state.seats) {
      if (alive) run({ type: 'VOTE', seat, target: seat === 3 ? 'abstain' : 3, ts: 400 + seat });
    }

    const projected = project({ state, events, observer: 1, pending: null });
    const seat4Speeches = projected.publicEvents
      .filter(
        (event) =>
          (event.type === 'SPEECH' || event.type === 'SHERIFF_SPEECH') &&
          (event.payload as { seat: number }).seat === 4,
      )
      .map((event) => event.seq);
    expect(seat4Speeches).toHaveLength(3);
    const dayNormalSeq = seat4Speeches[1];
    const finalDegradedSeq = seat4Speeches[2];
    expect(dayNormalSeq).toBeDefined();
    expect(finalDegradedSeq).toBeDefined();

    const entries = buildPanelEntries(projected, state.gameId);
    const voteEntry = entries.find((entry) => entry.kind === 'vote');
    const banishEntry = entries.find((entry) => entry.kind === 'banish');
    expect(voteEntry?.anchor).toBe(dayNormalSeq);
    expect(voteEntry?.anchor).not.toBe(finalDegradedSeq);
    // 非票型放逐记录保留既有定位，不被票型规则改动。
    expect(banishEntry?.anchor).toBe(finalDegradedSeq);
  });

  it('警长票型与放逐票型保留伪造标签与旧记录，跳过代发、存疑、空白与主动跳过；无原话时禁用并说明', async () => {
    const user = userEvent.setup();
    const mixedEvents = [
      { ...dayStarted, seq: 1, type: 'SHERIFF_ELECTION_STARTED', payload: { day: 1 } },
      {
        ...dayStarted,
        seq: 2,
        type: 'SHERIFF_SPEECH',
        payload: { seat: 2, text: forged, speechSource: 'speaker' },
      },
      {
        ...dayStarted,
        seq: 3,
        type: 'SHERIFF_SPEECH',
        payload: { seat: 3, text: phrase, speechSource: 'system' },
      },
      {
        ...dayStarted,
        seq: 4,
        type: 'SHERIFF_SPEECH',
        payload: { seat: 4, text: phrase, speechSource: 'uncertain' },
      },
      {
        ...dayStarted,
        seq: 5,
        type: 'SHERIFF_SPEECH',
        payload: { seat: 5, text: '   ', speechSource: 'speaker' },
      },
      { ...dayStarted, seq: 6, type: 'SHERIFF_SPEECH_SKIPPED', payload: { seat: 6 } },
      {
        ...dayStarted,
        seq: 7,
        type: 'SHERIFF_VOTE_REVEALED',
        payload: { round: 'initial', votes: [{ seat: 1, target: 2 }] },
      },
      // 无标记旧记录被同局 DEGRADED.speechSeq 关联后也须跳过。
      { ...dayStarted, seq: 8, type: 'SPEECH', payload: { seat: 7, text: phrase } },
      {
        ...dayStarted,
        seq: 9,
        type: 'DEGRADED',
        payload: { seat: 7, phase: 'DAY_SPEECH', speechSeq: 8, fallbackText: phrase },
      },
      {
        ...dayStarted,
        seq: 10,
        type: 'SPEECH',
        payload: { seat: 8, text: '冲突记录' },
      },
      {
        ...dayStarted,
        seq: 11,
        type: 'DEGRADED',
        payload: { seat: 8, phase: 'DAY_SPEECH', speechSeq: 10, fallbackText: phrase },
      },
      {
        ...dayStarted,
        seq: 12,
        type: 'VOTE_REVEALED',
        payload: { votes: [{ seat: 1, target: 3 }] },
      },
      {
        ...dayStarted,
        seq: 13,
        type: 'LAST_WORDS',
        payload: { seat: 3, text: phrase, speechSource: 'system' },
      },
    ];
    const entries = buildPanelEntries(ctx(mixedEvents), 'g');
    expect(entries.find((entry) => entry.seq === 7)?.anchor).toBe(2);
    expect(entries.find((entry) => entry.seq === 12)?.anchor).toBe(2);
    // 直接查代发遗言仍定位原序号 #13。
    expect(entries.find((entry) => entry.seq === 13)?.anchor).toBe(13);

    // 投前全为代发、存疑、跳过或空白时，票型锚点为 null 且按钮禁用并给出说明。
    const onlyUnreliable = [
      { ...dayStarted, seq: 1, payload: { day: 1, diedLastNight: [], speechStartSeat: 2 } },
      {
        ...dayStarted,
        seq: 2,
        type: 'SPEECH',
        payload: { seat: 2, text: phrase, speechSource: 'system' },
      },
      {
        ...dayStarted,
        seq: 3,
        type: 'SPEECH',
        payload: { seat: 3, text: phrase, speechSource: 'uncertain' },
      },
      { ...dayStarted, seq: 4, type: 'SPEECH_SKIPPED', payload: { seat: 4 } },
      {
        ...dayStarted,
        seq: 5,
        type: 'VOTE_REVEALED',
        payload: { votes: [{ seat: 1, target: 2 }] },
      },
      {
        ...dayStarted,
        seq: 6,
        type: 'SPEECH',
        payload: { seat: 5, text: '投后发言', speechSource: 'speaker' },
      },
    ];
    const noAnchorEntries = buildPanelEntries(ctx(onlyUnreliable), 'g');
    expect(noAnchorEntries.find((entry) => entry.kind === 'vote')?.anchor).toBeNull();
    const jumped: number[] = [];
    render(<EventPanel entries={noAnchorEntries} onJump={(seq) => jumped.push(seq)} />);
    const voteBtn = screen.getByRole<HTMLButtonElement>('button', {
      name: /1 号投 2 号.*没有可回查的公开发言/,
    });
    expect(voteBtn.disabled).toBe(true);
    await user.click(voteBtn);
    expect(jumped).toEqual([]);
  });
});
