import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ballotRounds } from '../fixtures/ballot-rounds';
import { poll, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });

function tap(name: string, time: number, x: number) {
  const el = button(name);
  const down = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: 400 });
  Object.defineProperty(down, 'pointerType', { value: 'touch' });
  fireEvent(el, down);
  const click = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    detail: 1,
    clientX: x + 25,
    clientY: 410,
  });
  Object.defineProperty(click, 'timeStamp', { value: time });
  fireEvent(el, click);
}

describe.each([false, true])('核对后仍只接受新的一次点击，警下 %s', (sheriff) => {
  const { gameId, initial } = ballotRounds(sheriff);
  const next = ballotRounds(sheriff, true).initial;
  const conflict = {
    ok: false as const,
    version: next.version,
    error: { error: 'VERSION_MISMATCH', message: '票箱有变化' },
  };
  async function setup() {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockResolvedValueOnce(conflict);
    client.game.mockResolvedValue(next);
    return client;
  }

  it('立即重新放票，原来的鼠标二三击不再弃权，键盘仍能主动选择并确认', async () => {
    const client = await setup();
    fireEvent.click(button('弃权'), { detail: 1 });
    await poll(0);
    expect(button('弃权').hasAttribute('disabled')).toBe(false);
    for (const detail of [2, 3]) {
      fireEvent.click(button('弃权'), { detail });
      await poll(0);
    }
    expect(client.submit).toHaveBeenCalledTimes(1);
    fireEvent.click(button('投 8 号'), { detail: 0 });
    fireEvent.click(button('确认投给 8 号'), { detail: 0 });
    await poll(0);
    expect(client.submit).toHaveBeenCalledTimes(2);
    expect(client.submit.mock.calls[1]?.[1]).toMatchObject({
      expectedVersion: next.version,
      action: { target: 8 },
    });
  });

  it('确认后同一手势不能穿到弃权，新位置的选人和主动确认不受影响', async () => {
    const client = await setup();
    tap('投 5 号', 900, 210);
    tap('确认投给 5 号', 1000, 80);
    await poll(0);
    tap('弃权', 1140, 92);
    await poll(0);
    expect(client.submit).toHaveBeenCalledTimes(1);
    tap('投 8 号', 1190, 210);
    tap('确认投给 8 号', 1220, 80);
    await poll(0);
    expect(client.submit.mock.calls.map(([, data]) => data.action)).toMatchObject([
      { target: 5 },
      { target: 8 },
    ]);
  });

  it('重新核对只读，连点不能穿到已开放的弃权，稍后可主动弃权', async () => {
    const client = await setup();
    client.game.mockRejectedValueOnce(new Error('未读到'));
    fireEvent.click(button('弃权'));
    await poll(0);
    tap('重新核对', 1000, 160);
    await poll(0);
    tap('弃权', 1130, 164);
    await poll(0);
    expect(client.submit).toHaveBeenCalledTimes(1);
    tap('弃权', 1740, 164);
    await poll(0);
    expect(client.submit).toHaveBeenCalledTimes(2);
    expect(client.submit.mock.calls[1]?.[1]).toMatchObject({
      expectedVersion: next.version,
      action: { target: 'abstain' },
    });
  });
});
