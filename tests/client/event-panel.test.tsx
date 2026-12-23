import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { EventPanel, buildPanelEntries } from '@client/components/EventPanel';
import { buildEventTimes, buildSpeechLines, LIVE_STREAM_LINE_ID } from '@client/app-helpers';
import { SpectatorBar } from '@client/components/SpectatorBar';
import { initialStreamState } from '@client/use-stream';
import { toggleTruth, initialTruthState } from '@client/state/truth-view';
import type { ProjectedContext } from '@shared/project';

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
