import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { ResultModal } from '@client/components/ResultModal';
import { SpeechInput } from '@client/components/SpeechInput';
import { latestKeyResult } from '@client/key-result';
import type { EventEnvelope } from '@shared/events';
import { hunterView } from '../fixtures/player-views';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const event = (seq: number, type: EventEnvelope['type'], payload: unknown): EventEnvelope =>
  ({
    gameId: 'g',
    visibleTo: 'public',
    ts: seq,
    type,
    seq,
    payload,
  }) as EventEnvelope;
const hunter = event(40, 'HUNTER_SHOOT', { seat: 9, target: 2 });
const death = event(41, 'PLAYER_DIED', { seat: 2, cause: 'shoot' });
const night = event(42, 'NIGHT_STARTED', { day: 2 });
const expose = event(30, 'SELF_EXPOSE', { seat: 1 });
const gone = event(31, 'PLAYER_DIED', { seat: 1, cause: 'self-expose' });
const dawn = event(32, 'DAY_STARTED', { day: 1, diedLastNight: [6] });

it('同批猎人开枪、出局和入夜优先确认公开结果，弥补漏看的选举自曝和天亮死讯', () => {
  const shot = latestKeyResult([hunter, death, night], 2);
  expect(shot?.body).toContain('9 号猎人开枪带走 2 号');
  expect(shot?.tone).toBe('danger');
  expect(shot?.body.split('2 号')).toHaveLength(2);
  const self = latestKeyResult([expose, gone, dawn, night], 2);
  expect(self?.body).toContain('1 号自曝');
  expect(self?.body).toContain('6 号出局');
  expect(self?.tone).toBe('danger');
  expect(self?.body.split('1 号自曝')).toHaveLength(2);
});

it('同一入夜重渲染仍在 2 秒整自动关闭，未确认的危险结果不自动消失', () => {
  vi.useFakeTimers();
  const a = vi.fn(),
    b = vi.fn();
  const info = latestKeyResult([night], 2);
  const critical = latestKeyResult([hunter]);
  if (!info || !critical) throw new Error('测试缺结果');
  const { rerender } = render(<ResultModal result={info} onClose={a} />);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  rerender(<ResultModal result={{ ...info }} onClose={b} />);
  act(() => {
    vi.advanceTimersByTime(999);
  });
  expect(a).not.toHaveBeenCalled();
  expect(b).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(a).not.toHaveBeenCalled();
  expect(b).toHaveBeenCalledTimes(1);
  rerender(<ResultModal result={critical} onClose={b} />);
  act(() => {
    vi.advanceTimersByTime(9000);
  });
  expect(b).toHaveBeenCalledTimes(1);
});

it('已开的阻塞层不会被新到的入夜替走。确认后显示入夜，重复轮询不再补弹', async () => {
  vi.useFakeTimers();
  let events = [hunter, death];
  const turnStatus = vi.fn();
  const client = {
    game: async () => ({
      view: { ...hunterView(), day: 2, publicEvents: events },
      version: events.at(-1)?.seq,
    }),
    openStream: () => () => undefined,
    turnStatus,
  } as unknown as ApiClient;
  await act(async () => {
    render(<App gameId="g" client={client} />);
  });
  expect(screen.getByRole('alertdialog').textContent).toContain('9 号猎人开枪带走 2 号');
  events = [hunter, death, night];
  const tick = async (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await tick(5100);
  expect(screen.getByRole('alertdialog').textContent).toContain('9 号猎人开枪带走 2 号');
  expect(turnStatus).toHaveBeenCalledWith('g', 'blocked');
  expect(turnStatus).not.toHaveBeenCalledWith('g', 'ready');
  fireEvent.click(screen.getByRole('button', { name: '知道了' }), { detail: 1 });
  expect(screen.getByRole('alertdialog').textContent).toContain('第 2 夜');
  fireEvent.click(screen.getByRole('button', { name: '知道了' }), { detail: 2 });
  expect(screen.getByRole('alertdialog').textContent).toContain('第 2 夜');
  await tick(1999);
  expect(turnStatus).not.toHaveBeenCalledWith('g', 'ready');
  await tick(1);
  expect(turnStatus).toHaveBeenCalledWith('g', 'ready');
  await tick(900);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
it.each(['你的发言', '遗言'])('%s 的提示独立于输入值', (heading) => {
  render(
    <SpeechInput
      heading={heading}
      remaining={120}
      hint="说说这一轮最在意的细节。"
      onSubmit={() => undefined}
      onSkip={() => undefined}
    />,
  );
  const box = screen.getByRole('textbox', { name: heading }) as HTMLTextAreaElement;
  expect(box.value).toBe('');
  expect(box.getAttribute('aria-describedby')).toBe('speech-hint');
  expect(document.getElementById('speech-hint')?.textContent).toBe('说说这一轮最在意的细节。');
});
it.each(['Enter', 'Escape'])(
  '关闭键 %s 的自动重复不能触发下层操作，松开后下一次按键可用',
  async (key) => {
    const user = userEvent.setup();
    const client = {
      game: async () => ({ version: 1, view: { ...hunterView(), day: 2, publicEvents: [death] } }),
      openStream: () => () => undefined,
    } as unknown as ApiClient;
    render(<App gameId="g" client={client} />);
    await screen.findByRole('alertdialog');
    await user.keyboard('{' + key + '>}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const target = document.activeElement;
    if (!(target instanceof HTMLButtonElement)) throw new Error('焦点没有回到操作区');
    const received = vi.fn();
    target.addEventListener('keydown', received);
    expect(fireEvent.keyDown(target, { key, repeat: true })).toBe(false);
    expect(received).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('{/' + key + '}');
    fireEvent.keyDown(target, { key, repeat: false });
    expect(received).toHaveBeenCalledTimes(1);
  },
);

it('首次查看只呈现最近一次结果，不把私有死因、已结束的上一天或过时入夜重新补弹', async () => {
  const user = userEvent.setup();
  const hidden = { ...event(47, 'PLAYER_DIED', { seat: 4, cause: 'poison' }), visibleTo: 'server' };
  const events = [
    expose,
    gone,
    dawn,
    night,
    event(45, 'DAY_STARTED', { day: 2, diedLastNight: [3] }),
    hidden,
  ];
  const client = {
    game: async () => ({ version: 47, view: { ...hunterView(), day: 2, publicEvents: events } }),
    openStream: () => () => undefined,
  } as unknown as ApiClient;
  render(<App gameId="g" client={client} />);
  await screen.findByRole('alertdialog');
  expect(screen.getByText('昨晚 3 号出局。')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: '知道了' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('同批的警长、天亮死讯、独立放逐和猎人结果都保留，只合并开枪造成的同一死亡', () => {
  const result = latestKeyResult(
    [
      event(29, 'SHERIFF_ELECTED', { seat: 4 }),
      dawn,
      event(38, 'PLAYER_DIED', { seat: 9, cause: 'lynch' }),
      hunter,
      death,
      night,
    ],
    2,
  );
  expect(result?.body).toContain('4 号当选警长');
  expect(result?.body).toContain('昨晚 6 号出局');
  expect(result?.body).toContain('9 号被放逐');
  expect(result?.body).toContain('9 号猎人开枪带走 2 号');
  expect(result?.body.split('2 号')).toHaveLength(2);
  expect(result?.seq).toBe(41);
});
