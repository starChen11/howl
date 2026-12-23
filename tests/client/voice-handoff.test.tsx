import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { announcementsFrom } from '@client/voice';
import type { GameViewResponse } from '@client/api';
import type { EventEnvelope } from '@shared/events';
import { ballotRounds } from '../fixtures/ballot-rounds';
import { closeResults, poll, speechOutput, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe.each([false, true])('RFC-035 · 听完再投，警长竞选 %s', (sheriff) => {
  const { gameId, startSpeech, initial, pk, runoff, receipt } = ballotRounds(sheriff);

  it.each([false, true])('放行看本人的合法票，不要求串行轮次提示。重投 %s', async (second) => {
    const { spoken } = speechOutput();
    const table = await tableAt(gameId, second ? pk : startSpeech);
    const source = second ? runoff : initial;
    // 名单已下发，去掉串行轮次提示，验证不需要等下一次轮询。
    const fresh = { ...source, view: { ...source.view, pending: null } };
    expect(fresh.view.pending).toBeNull();
    const rows = fresh.view.publicEvents.filter(
      (event) => event.type === (sheriff ? 'SHERIFF_SPEECH' : 'SPEECH'),
    );
    const first = rows.at(second ? -2 : -5);
    if (!first) throw new Error('没有首句');
    const remaining = second ? 1 : 4;
    const message = { id: first.seq, seat: 5, text: '5号发言。' } as const;
    table.emit({ ...message, type: 'delta', text: '5号发' });
    table.emit({ ...message, type: 'delta', text: '言。' });
    await table.update(fresh);
    closeResults();
    table.emit({ ...message, type: 'done' });
    table.emit({ ...message, type: 'done' });
    const stage = table.container.querySelector('.voice-stage');
    expect(stage?.textContent).toContain('还有 ' + remaining + ' 条');
    expect(stage?.getAttribute('data-seq')).toBe(String(first.seq));
    expect(table.container.querySelector('.status')?.textContent).toMatch(/5 号播报中.*你待接手/);
    const active = Array.from(table.container.querySelectorAll('.seat-card--speaking'), (node) =>
      node.getAttribute('data-seat'),
    );
    expect(active).toEqual(['5']);
    expect(table.container.querySelector('[data-seat="1"]')?.textContent).toContain('待接手');
    const notice = table.container.querySelector('.sr-only[role="status"]')?.textContent;
    expect(notice).toContain('还有 ' + remaining + ' 条');
    expect(notice).toContain(second ? '重投' : '投票');
    expect(table.container.querySelector('.feed__list [data-seq="' + first.seq + '"]')).toBeNull();
    const states = () => table.client.turnStatus.mock.calls.map(([, status]) => status);
    expect(states().at(-1)).toBe('blocked');
    const finish = spoken[0]?.onend;
    for (let n = 0; n < remaining + 1; n++) {
      expect(screen.queryByRole('button', { name: /投 \d+ 号|弃权/ })).toBeNull();
      expect(states()).not.toContain('ready');
      if (second) click('下一条');
      else act(() => spoken[n]?.onend?.());
      act(() => finish?.());
    }
    expect(spoken.map((line) => line.text)).toEqual(
      (second ? [5, 8] : [5, 6, 7, 8, 9]).map((n) => n + '号发言。'),
    );
    expect(states().at(-1)).toBe('ready');
    const next = second ? '请重投' : '请投票';
    expect(table.container.querySelector('.status__facts')?.textContent).toContain(next);
    expect(table.container.querySelector('.sr-only[role="status"]')?.textContent).toContain(next);
    expect(screen.getByRole('button', { name: '投 8 号' })).toBeTruthy();
    expect(!!screen.queryByRole('button', { name: '弃权' })).toBe(!second);
    expect(
      table.container.querySelectorAll('.feed__list [data-seq="' + first.seq + '"]'),
    ).toHaveLength(1);
    expect(table.client.submit).not.toHaveBeenCalled();
  });

  it('新一批台词与已投回执同时到达，不重新开放选票', async () => {
    const { spoken } = speechOutput();
    const table = await tableAt(gameId, startSpeech);
    await table.update(receipt);
    closeResults();
    expect(spoken).toHaveLength(1);
    expect(screen.getByRole('region', { name: '投票回执' }).textContent).toContain('投给 5 号');
    expect(table.container.querySelector('.status')?.textContent).not.toContain('你待接手');
    click('快进本轮');
    expect(screen.getByRole('region', { name: '投票回执' }).textContent).toContain('投给 5 号');
    expect(table.client.submit).not.toHaveBeenCalled();
  });
});

function wolfMessage(seq: number, text: string): EventEnvelope {
  return {
    gameId: 'voice',
    type: 'WOLF_CHAT_POSTED',
    seq,
    ts: seq,
    visibleTo: 'wolves',
    payload: { seat: 4, text, round: 'night-chat' },
  };
}
function night(alive: boolean, events: EventEnvelope[]): GameViewResponse {
  const { view } = ballotRounds(false).initial;
  return {
    version: events.at(-1)?.seq ?? 0,
    view: {
      ...view,
      self: { ...view.self, role: 'wolf', alive },
      day: 2,
      phase: 'NIGHT',
      aliveSeats: alive ? [1, 2, 3, 4, 5] : [2, 3, 4, 5],
      deadSeats: alive ? [] : [1],
      legalTargets: [],
      pending: alive ? 'chat' : null,
      publicEvents: [],
      privateEvents: events,
    },
  };
}

it('断线重放同序号且先后交错时，每句只播一次，排除空话、公告与本人', () => {
  const a = wolfMessage(7, '甲');
  const b = wolfMessage(5, '乙');
  const privateEvents = [
    a,
    b,
    { ...a },
    wolfMessage(8, '  '),
    { ...b, seq: 9, payload: { seat: 1, text: '自己' } },
  ];
  const view = night(true, privateEvents).view;
  view.publicEvents = [{ ...a, type: 'PLAYER_DIED', seq: 6, visibleTo: 'public' }];
  expect(announcementsFrom(view, 1).map((item) => item.text)).toEqual(['乙', '甲']);
  for (const self of [
    { ...view.self, alive: false },
    { ...view.self, role: 'seer' as const },
  ]) {
    expect(announcementsFrom({ ...view, self }, 1)).toEqual([]);
  }
});

it('出局立即停止本队台词，后续私聊不进播报且仅在主动查看时出现', async () => {
  const { spoken, cancel } = speechOutput();
  const earlier = [wolfMessage(1, '旧讨论。')];
  const table = await tableAt('voice', night(true, earlier));
  const rows = [...earlier, wolfMessage(2, '正在说的私聊。'), wolfMessage(3, '排队的私聊。')];
  await table.update(night(true, rows));
  expect(spoken.map((line) => line.text)).toEqual(['正在说的私聊。']);
  expect(table.container.querySelector('.voice-stage')?.textContent).toContain('还有 1 条');
  await table.update(night(false, rows));
  expect(cancel).toHaveBeenCalled();
  expect(table.container.textContent).not.toContain('私聊。');
  expect(screen.getByRole('tab', { name: '公开发言' }).getAttribute('aria-selected')).toBe('true');
  const later = [...rows, wolfMessage(4, '出局后的私聊。')];
  await table.update(night(false, later));
  act(() => spoken[0]?.onend?.());
  expect(spoken).toHaveLength(1);
  expect(table.container.querySelector('.voice-stage[data-seq]')).toBeNull();
  expect(table.container.textContent).not.toContain('私聊。');
  fireEvent.click(screen.getByRole('tab', { name: /狼队讨论/ }));
  expect(table.container.textContent).toContain('出局后的私聊。');
  await table.update(night(false, [...later, wolfMessage(5, '再来一条新的。')]));
  expect(table.container.textContent).not.toContain('再来一条新的。');
  expect(spoken).toHaveLength(1);
  click('收起记录');
  click(/展开记录/);
  expect(table.container.textContent).not.toContain('私聊。');
  expect(table.client.submit).not.toHaveBeenCalled();
});

it('观战留下公开发言，移除当前和队列中的狼聊，不误跳下一句', async () => {
  const { spoken } = speechOutput();
  const table = await tableAt('voice', night(true, []));
  const lines = [wolfMessage(1, '私聊一'), wolfMessage(3, '私聊二')];
  const publicEvents: EventEnvelope[] = [2, 4].map((seq) => ({
    ...wolfMessage(seq, '公开' + seq),
    type: 'SPEECH',
    visibleTo: 'public',
  }));
  const next = (alive: boolean) => {
    const r = night(alive, lines);
    return { ...r, version: 4, view: { ...r.view, publicEvents } };
  };
  await table.update(next(true));
  const finish = spoken[0]?.onend;
  await table.update(next(false));
  act(() => finish?.());
  expect(spoken.map((line) => line.text)).toEqual(['私聊一', '公开2']);
  expect(table.container.querySelector('.voice-stage')?.textContent).toContain('还有 1 条');
  click('下一条');
  expect(spoken.map((line) => line.text)).toEqual(['私聊一', '公开2', '公开4']);
  click('下一条');
  await poll();
  expect(table.container.querySelector('.voice-stage[data-seq]')).toBeNull();
});

it.each(['直接失败', '重试失败', '等待开启期间解码失败'])(
  '云端播放%s只回退一次，提示同步，不吞下一批',
  async (path) => {
    const blocked = path !== '直接失败';
    const { spoken } = speechOutput();
    const { gameId, startSpeech, initial, runoff } = ballotRounds(true);
    let signal: (() => void) | null = null;
    let reportEnded: (() => void) | null = null;
    const fail = new Error('无法解码');
    const play = vi.fn(async () => {
      throw fail;
    });
    if (blocked)
      play.mockRejectedValueOnce(Object.assign(new Error('自动播放'), { name: 'NotAllowedError' }));
    class AudioStub {
      set onerror(value: (() => void) | null) {
        if (value) signal = value;
      }
      set onended(value: (() => void) | null) {
        if (value) reportEnded = value;
      }
      play = play;
      pause = vi.fn();
    }
    vi.stubGlobal('Audio', AudioStub);
    class AudioUrl extends URL {
      static override createObjectURL = () => 'blob:voice';
      static override revokeObjectURL = () => {};
    }
    vi.stubGlobal('URL', AudioUrl);
    const table = await tableAt(gameId, { ...startSpeech, voiceTts: true });
    table.client.voiceAudio.mockResolvedValue(new Blob(['audio']));
    await table.update({ ...initial, voiceTts: true });
    closeResults();
    expect(play).toHaveBeenCalledTimes(1);
    if (blocked) {
      expect(spoken).toHaveLength(0);
      expect(screen.getByRole('button', { name: '点击开启声音' })).toBeTruthy();
      if (path === '等待开启期间解码失败') act(() => signal?.());
      else click('点击开启声音');
      await poll(0);
      expect(play).toHaveBeenCalledTimes(path === '等待开启期间解码失败' ? 1 : 2);
    }
    expect(spoken.map((s) => s.text)).toEqual(['5号发言。']);
    act(() => signal?.());
    act(() => reportEnded?.());
    expect(screen.queryByRole('button', { name: /开启声音/ })).toBeNull();
    expect(screen.getByRole('button', { name: '下一条' })).toBeTruthy();
    expect(spoken.map((s) => s.text)).toEqual(['5号发言。']);
    expect(screen.queryByRole('button', { name: '投 8 号' })).toBeNull();
    act(() => spoken[0]?.onerror?.());
    expect(table.client.voiceStatus).toHaveBeenCalledWith(gameId, 'off', 0);
    expect(screen.getByRole('button', { name: '投 8 号' })).toBeTruthy();
    expect(table.container.querySelectorAll('.feed__line')).toHaveLength(5);
    await table.update({ ...runoff, voiceTts: true });
    closeResults();
    expect(spoken).toHaveLength(2);
    act(() => spoken[0]?.onerror?.());
    expect(table.container.querySelector('.voice-stage')?.textContent).toContain('还有 1 条');
    expect(table.client.submit).not.toHaveBeenCalled();
  },
);

it('发言已经计时，迟到的语音在结束那一帧也不能给回用掉的时间', async () => {
  const { spoken } = speechOutput();
  const { gameId, initial } = ballotRounds(false);
  const view: GameViewResponse['view'] = {
    ...initial.view,
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [1, 2, 3, 4, 5],
    deadSeats: [],
    pending: null,
    legalTargets: [],
    publicEvents: [
      {
        gameId,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        seq: 70,
        ts: 10,
        payload: { day: 2, speechStartSeat: 5, diedLastNight: [] },
      },
    ],
  };
  delete view.sheriff;
  const timer = { phase: 'DAY_SPEECH', totalSeconds: 120, remainingSeconds: 89, startedAt: 12345 };
  const table = await tableAt(gameId, { version: 70, view, timer });
  const handoff: GameViewResponse = {
    version: 71,
    view: {
      ...view,
      pending: 'speak',
      publicEvents: [
        ...view.publicEvents,
        {
          gameId,
          seq: 71,
          type: 'SPEECH',
          ts: 11,
          visibleTo: 'public',
          payload: { seat: 5, text: '轮你了。' },
        },
      ],
    },
    timer,
  };
  await table.update(handoff);
  expect(spoken).toHaveLength(1);
  expect(screen.getByRole('timer').textContent).toContain('89 秒');
  await table.update({ ...handoff, timer: { ...timer, remainingSeconds: 86 } });
  expect(screen.getByRole('timer').textContent).toContain('86 秒');
  act(() => spoken[0]?.onend?.());
  expect(screen.getByLabelText('你的发言')).toBeTruthy();
  expect(screen.getByRole('timer').textContent).toContain('86 秒');
  expect(table.client.submit).not.toHaveBeenCalled();
});

it('新一句只有空终稿，不把刚才的发言算给下一个人。开关语音不重放旧句', async () => {
  const { spoken } = speechOutput();
  const { gameId, startSpeech, initial, runoff } = ballotRounds(false);
  const table = await tableAt(gameId, startSpeech);
  await table.update(initial);
  closeResults();
  click('静音');
  const line = initial.view.publicEvents.filter((e) => e.type === 'SPEECH').at(-1);
  if (!line) throw Error('缺少最后一句发言');
  table.emit({ type: 'done', id: line.seq, seat: 9, text: '9号发言。' });
  table.emit({ type: 'done', id: line.seq + 1, seat: 2, text: '' });
  expect(table.container.querySelectorAll('.feed__line')).toHaveLength(5);
  expect(screen.getAllByText('9号发言。')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '投 8 号' })).toBeTruthy();
  click('开启语音');
  await poll(0);
  expect(spoken).toHaveLength(1);
  expect(screen.getByRole('button', { name: '投 8 号' })).toBeTruthy();
  await table.update(runoff);
  closeResults();
  expect(spoken.map((s) => s.text)).toEqual(['5号发言。', '5号发言。']);
  click('快进本轮');
  expect(table.container.querySelectorAll('.feed__line')).toHaveLength(7);
  expect(table.client.submit).not.toHaveBeenCalled();
});

it('只有本人能收到查验提示。两次新事件不让结果消失，也不把查验写进公告或语音', async () => {
  const { spoken } = speechOutput();
  const { gameId, initial } = ballotRounds(false);
  const view = {
    ...initial.view,
    phase: 'NIGHT' as const,
    legalTargets: [],
    pending: null,
    publicEvents: [],
    privateEvents: [],
    self: { ...initial.view.self, role: 'seer' as const },
    knowledge: {
      ...initial.view.knowledge,
      checks: [{ day: 1, target: 6 as const, result: 'wolf' as const }],
    },
  };
  const table = await tableAt(gameId, { view, version: 10 });
  const trigger = screen.getByRole('button', { name: /我的身份.*查验/ });
  const notes = table.container.querySelector('.idcard__star-note');
  expect(trigger.textContent).not.toContain('6 号');
  expect(trigger.textContent).not.toContain('狼人');
  fireEvent.click(trigger);
  expect(screen.getByRole('region', { name: '你的身份' }).className).toContain('mobile-open');
  for (const version of [11, 12]) {
    const speech: EventEnvelope = {
      gameId,
      seq: version,
      type: 'SPEECH',
      visibleTo: 'public',
      ts: version,
      payload: { seat: 5, text: '公开发言' + version },
    };
    await table.update({ view: { ...view, publicEvents: [speech] }, version });
    expect(notes?.isConnected).toBe(true);
    expect(notes?.textContent).toContain('查 6 号：狼人');
    for (const el of table.container.querySelectorAll(
      '.feed,.voice-stage,.sr-only[role="status"],.status',
    )) {
      expect(el.textContent).not.toContain('查 6 号');
    }
  }
  expect(spoken.map((line) => line.text)).not.toContainEqual(expect.stringContaining('查 6 号'));
  table.unmount();
  const other = await tableAt(gameId, {
    version: 10,
    view: { ...view, self: { ...view.self, role: 'villager' } },
  });
  expect(other.container.querySelector('.idcard__star-note')).toBeNull();
  expect(screen.queryByRole('button', { name: /查验/ })).toBeNull();
  expect(other.container.textContent).not.toContain('查 6 号');
});
