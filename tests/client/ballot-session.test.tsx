import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient, GameViewResponse } from '@client/api';
import { ballotRounds } from '../fixtures/ballot-rounds';
import { closeResults, deferred, poll, tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const choose = () => {
  click('投 2 号');
  click('投 8 号');
};
function submit() {
  choose();
  click('确认投给 8 号');
}
const received = () => screen.queryByRole('region', { name: '投票回执' });
const noChoice = () =>
  expect(screen.queryByRole('button', { name: /^投 \d+ 号$|^确认投给|^弃权$/ })).toBeNull();
const turn = () => document.querySelector('.status__facts')?.textContent;
const choices = () =>
  screen.queryAllByRole('button', { name: /^投 \d+ 号$/ }).map((b) => b.getAttribute('aria-label'));

describe.each([false, true])('RFC-035 · 本人投票核对，警下 %s', (sheriff) => {
  const type = sheriff ? 'SHERIFF_VOTE' : 'VOTE';
  const { gameId, initial, other, receipt, neighbor, runoff, confirmed } = ballotRounds(sheriff);

  it('首帧可以投，未确认不写，在途所有票禁用，最终显示本人收到的那张票', async () => {
    const { client } = await tableAt(gameId, initial);
    expect(turn()).toContain('请投票');
    expect(choices()).toEqual(
      (sheriff ? [2, 5, 7, 8, 9] : [2, 3, 5, 6, 7, 8, 9]).map((n) => '投 ' + n + ' 号'),
    );
    const sent = deferred<Awaited<ReturnType<ApiClient['submit']>>>();
    client.submit.mockReturnValueOnce(sent.promise);
    client.game.mockResolvedValue(receipt);
    choose();
    expect(client.submit).not.toHaveBeenCalled();
    const confirm = button('确认投给 8 号');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    click('弃权');
    expect(turn()).toContain('正在提交');
    expect(button('投 2 号').hasAttribute('disabled')).toBe(true);
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(client.submit.mock.calls[0]).toEqual([
      gameId,
      {
        expectedVersion: initial.version,
        action: { type, seat: 1, ts: expect.any(Number), target: 8 },
      },
    ]);
    sent.resolve({ ok: true });
    await poll(0);
    expect(turn()).toContain('已锁票');
    expect(received()?.textContent).toContain('投给 5 号');
    noChoice();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('确认自己弃权，读取失败也不能解锁。后续收到不同轮次只显示新轮', async () => {
    const { client, update } = await tableAt(gameId, initial);
    const reply = {
      ok: true as const,
      receipt: { seq: initial.version + 1, target: 'abstain' as const },
      version: initial.version + 1,
    };
    client.submit.mockResolvedValueOnce(reply);
    client.game.mockRejectedValueOnce(new Error('网络中断'));
    click('弃权');
    await poll(0);
    expect(received()?.textContent).toContain('已选择弃权');
    noChoice();
    await poll(300);
    expect(received()?.textContent).toContain('已选择弃权');
    await update(runoff);
    closeResults();
    expect(received()).toBeNull();
    expect(choices()).toEqual(['投 5 号', '投 8 号']);
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(client.submit.mock.calls[0]?.[1].action).toMatchObject({ type, target: 'abstain' });
  });

  it('迟到的旧轮询，甚至请求期间的同版本读，都不能撤销核对或覆盖回执', async () => {
    const { client } = await tableAt(gameId, initial);
    const stale = deferred<GameViewResponse>(),
      during = deferred<GameViewResponse>(),
      fresh = deferred<GameViewResponse>();
    const lost = deferred<Awaited<ReturnType<ApiClient['submit']>>>();
    client.game
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(during.promise)
      .mockReturnValueOnce(fresh.promise);
    client.submit.mockReturnValueOnce(lost.promise);
    await poll();
    submit();
    await poll();
    lost.reject(new Error('断开'));
    await poll(0);
    noChoice();
    expect(turn()).toContain('正在核对');
    expect(screen.getByText(/正在核对/, { selector: 'p' })).toBeTruthy();
    expect(received()).toBeNull();
    during.resolve(initial);
    await poll(0);
    noChoice();
    fresh.resolve(receipt);
    await poll(0);
    expect(received()?.textContent).toContain('投给 5 号');
    stale.resolve(initial);
    await poll();
    expect(received()?.textContent).toContain('投给 5 号');
    noChoice();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it.each(['ALREADY_APPLIED', 'VERSION_MISMATCH'] as const)(
    '%s、旧版本、读取失败、再核对都只能读',
    async (code) => {
      const { client } = await tableAt(gameId, initial);
      const failure = {
        ok: false as const,
        version: receipt.version,
        error: { error: code, message: '票箱有变化' },
      };
      client.submit.mockResolvedValueOnce(failure);
      submit();
      await poll(0);
      expect(screen.getByRole('alert').textContent).toContain('票箱有变化');
      expect(received()).toBeNull();
      noChoice();
      client.game.mockRejectedValueOnce(new Error('查票失败'));
      click('重新核对');
      await poll(0);
      noChoice();
      client.game.mockResolvedValueOnce(receipt);
      click('重新核对');
      await poll(0);
      noChoice();
      expect(received()?.textContent).toContain('投给 5 号');
      expect(client.submit).toHaveBeenCalledTimes(1);
    },
  );

  it('提交后新读未收到且可投才允许重选，绝不代重投', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockRejectedValueOnce(new Error('接收超时'));
    const uncertain = { ...initial, view: { ...initial.view, legalTargets: [] } };
    if (sheriff) {
      delete uncertain.view.sheriff;
      uncertain.view.publicEvents = [];
    }
    client.game.mockResolvedValueOnce(uncertain);
    submit();
    await poll(0);
    noChoice();
    expect(received()).toBeNull();
    click('重新核对');
    await poll(0);
    expect(button('投 8 号').getAttribute('aria-pressed')).toBe('false');
    expect(button('请先选择投票目标').hasAttribute('disabled')).toBe(true);
    expect(client.submit).toHaveBeenCalledTimes(1);
    client.game.mockResolvedValueOnce(receipt);
    click('投 5 号');
    click('确认投给 5 号');
    await poll(0);
    expect(received()?.textContent).toContain('投给 5 号');
    expect(client.submit).toHaveBeenCalledTimes(2);
  });

  it('拒绝后已转重投，新目标不继承旧选择。确认后跨日不能沿用上一轮票', async () => {
    const { client, update } = await tableAt(gameId, initial);
    client.submit.mockResolvedValueOnce({ ok: false, error: { message: '投票未生效' } });
    client.game.mockResolvedValueOnce(runoff);
    submit();
    await poll(0);
    closeResults();
    expect(button('投 8 号').getAttribute('aria-pressed')).toBe('false');
    expect(choices()).toEqual(['投 5 号', '投 8 号']);
    expect(screen.queryByRole('button', { name: '弃权' })).toBeNull();
    expect(received()).toBeNull();
    await update(confirmed);
    expect(received()?.textContent).toContain('投给 8 号');
    const marker = {
      gameId,
      type: 'DAY_STARTED' as const,
      visibleTo: 'public' as const,
      seq: confirmed.version + 1,
      ts: 60,
      payload: { day: 2, diedLastNight: [] },
    };
    await update({
      ...initial,
      version: marker.seq,
      view: {
        ...initial.view,
        day: 2,
        publicEvents: [...confirmed.view.publicEvents, marker],
        privateEvents: confirmed.view.privateEvents,
      },
    });
    closeResults();
    expect(received()).toBeNull();
    expect(button('投 8 号').getAttribute('aria-pressed')).toBe('false');
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('读取正好撞上老局响应，换局初始不保留旧票或已选', async () => {
    const { client, switchGame } = await tableAt(gameId, initial);
    const ticket = deferred<GameViewResponse>();
    client.game.mockReturnValueOnce(ticket.promise);
    submit();
    await poll(0);
    const nextId = 'another';
    const copy = (events: typeof initial.view.publicEvents) =>
      events.map((e) => ({ ...e, gameId: nextId }));
    const fresh = {
      ...initial,
      view: {
        ...initial.view,
        publicEvents: copy(initial.view.publicEvents),
        privateEvents: copy(initial.view.privateEvents),
      },
    };
    await switchGame(nextId, fresh);
    closeResults();
    ticket.resolve(receipt);
    await poll(0);
    expect(received()).toBeNull();
    expect(button('投 8 号').getAttribute('aria-pressed')).toBe('false');
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('队友投过票也不影响本人。已死亡或退水不能操作', async () => {
    const table = await tableAt(gameId, neighbor);
    expect(received()).toBeNull();
    expect(choices().length).toBeGreaterThan(0);
    table.unmount();
    await tableAt(gameId, other);
    noChoice();
    expect(received()).toBeNull();
  });

  it('计时到零后撤下已选，旧按钮不能代投', async () => {
    const timer = { phase: initial.view.phase, totalSeconds: 15, remainingSeconds: 1 };
    const { client, update } = await tableAt(gameId, { ...initial, timer });
    choose();
    const confirm = button('确认投给 8 号');
    await update({ ...initial, timer: { ...timer, remainingSeconds: 0 } });
    noChoice();
    expect(turn()).not.toContain('请投票');
    expect(screen.getByText(/时间到，正在/)).toBeTruthy();
    fireEvent.click(confirm);
    expect(client.submit).not.toHaveBeenCalled();
  });

  it('410 且复盘暂不可读，旧牌桌不再允许改票，保留重新查询入口', async () => {
    const { client } = await tableAt(gameId, initial);
    client.submit.mockRejectedValueOnce(new Error('断开'));
    client.game.mockRejectedValueOnce(Object.assign(new Error('对局已释放'), { status: 410 }));
    submit();
    await poll(0);
    noChoice();
    expect(screen.getByRole('alert').textContent).toContain('已结束');
    expect(button('重新核对')).toBeTruthy();
    await poll(300);
    noChoice();
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('提交的回信在重投选人后才抵达，不继承旧回执也不清掉新选择', async () => {
    const { client, update } = await tableAt(gameId, initial);
    const late = deferred<Awaited<ReturnType<ApiClient['submit']>>>();
    client.submit.mockReturnValueOnce(late.promise);
    submit();
    await update(runoff);
    closeResults();
    click('投 5 号');
    late.resolve({
      ok: true,
      version: receipt.version,
      receipt: { seq: receipt.version, target: 8 },
    });
    await poll(0);
    expect(received()).toBeNull();
    expect(button('投 5 号').getAttribute('aria-pressed')).toBe('true');
    client.game.mockResolvedValueOnce(confirmed);
    click('投 8 号');
    click('确认投给 8 号');
    await poll(0);
    expect(received()?.textContent).toContain('投给 8 号');
    expect(client.submit).toHaveBeenCalledTimes(2);
    expect(client.submit.mock.calls[1]?.[1]).toMatchObject({
      expectedVersion: runoff.version,
      action: { type, target: 8 },
    });
  });

  it('别局和残缺的投影不能解除待核对，同版本的后到空白轮询不能撤掉本人回执', async () => {
    const { client } = await tableAt(gameId, initial);
    const uncertain = {
      ...initial,
      view: {
        ...initial.view,
        publicEvents: initial.view.publicEvents.map((e) => ({ ...e, gameId: 'previous' })),
      },
    };
    client.submit.mockRejectedValueOnce(new Error('响应丢失'));
    client.game.mockResolvedValueOnce(uncertain);
    submit();
    await poll(0);
    noChoice();
    client.game.mockResolvedValueOnce({
      ...initial,
      view: { ...initial.view, privateEvents: undefined },
    } as unknown as GameViewResponse);
    click('重新核对');
    await poll(0);
    noChoice();
    const late = deferred<GameViewResponse>();
    client.game.mockReturnValueOnce(late.promise).mockResolvedValueOnce(receipt);
    click('重新核对');
    await poll();
    expect(received()?.textContent).toContain('投给 5 号');
    const blank = { ...initial, version: receipt.version };
    late.resolve(blank);
    client.game.mockResolvedValueOnce(blank);
    await poll();
    expect(received()?.textContent).toContain('投给 5 号');
    expect(client.submit).toHaveBeenCalledTimes(1);
  });

  it('两份列表按序号找本人的票。暗票不出现在公开记录和读屏公告', async () => {
    const own = receipt.view.privateEvents.find((e) => e.type === type + '_CAST');
    if (!own) throw Error('需要本人回执');
    const events = [
      own,
      { ...own, visibleTo: 'self:3' as const, seq: own.seq + 1, payload: { seat: 3, target: 9 } },
      ...initial.view.publicEvents,
    ];
    const { container } = await tableAt(gameId, {
      ...receipt,
      version: own.seq + 1,
      view: { ...initial.view, publicEvents: events },
    });
    expect(received()?.textContent).toContain('投给 5 号');
    expect(container.textContent).not.toContain('投给 9 号');
    expect(container.querySelector('.sr-only[role="status"]')?.textContent).not.toContain('投给');
    expect(container.querySelector('.feed')?.textContent).not.toContain('投给');
    noChoice();
  });

  it('选中的人从本轮可选名单里消失，再回来不会替我确认', async () => {
    const { update, client } = await tableAt(gameId, initial);
    choose();
    const view = {
      ...initial.view,
      legalTargets: initial.view.legalTargets.filter((seat) => seat !== 8),
    };
    if (sheriff && view.sheriff) view.sheriff = { ...view.sheriff, withdrawn: [6, 8] };
    await update({ ...initial, view });
    expect(screen.queryByRole('button', { name: '投 8 号' })).toBeNull();
    await update(initial);
    expect(button('投 8 号').getAttribute('aria-pressed')).toBe('false');
    expect(button('请先选择投票目标').hasAttribute('disabled')).toBe(true);
    expect(client.submit).not.toHaveBeenCalled();
  });
});

it.each([false, true])('警下旧视图只按本局公开的竞选资料还原本人资格，重投 %s', async (second) => {
  const { gameId, initial, runoff } = ballotRounds(true);
  const base = second ? runoff : initial;
  const legacy = { ...base, view: { ...base.view } };
  delete legacy.view.sheriff;
  const { client, update } = await tableAt(gameId, legacy);
  expect(choices()).toEqual((second ? [5, 8] : [2, 5, 7, 8, 9]).map((n) => '投 ' + n + ' 号'));
  await update({
    ...legacy,
    view: {
      ...legacy.view,
      publicEvents: legacy.view.publicEvents.filter(
        (e) => e.type !== 'SHERIFF_CANDIDATES' && e.type !== 'SHERIFF_SIGNUP',
      ),
    },
  });
  noChoice();
  expect(client.submit).not.toHaveBeenCalled();
});
