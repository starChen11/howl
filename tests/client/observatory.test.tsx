import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NightAction } from '@client/components/NightAction';
import { ballotRounds } from '../fixtures/ballot-rounds';
import { tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('白天舞台保留顶栏身份与菜单，查看身份不清空待确认的目标', async () => {
  const { gameId, initial } = ballotRounds(false);
  const { client } = await tableAt(gameId, initial);
  const header = within(screen.getByRole('banner', { name: '对局状态' }));
  const myRole = header.getByRole('button', { name: /我的身份/ });
  expect(myRole.textContent).toContain('1 号');
  expect(header.getByRole('button', { name: '菜单（ESC）' })).toBeTruthy();
  const pick = screen.getByRole('button', { name: '投 3 号' });
  fireEvent.click(pick);
  fireEvent.click(myRole);
  expect(myRole.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '收起' }));
  expect(document.activeElement).toBe(myRole);
  expect(pick.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: '确认投给 3 号' })).toBeTruthy();
  expect(client.submit).not.toHaveBeenCalled();
});

it('查验只接受这一轮的目标，8 号离开候选又恢复时也不恢复旧勾选', () => {
  const onTarget = vi.fn();
  const renderChoice = (targets: number[]) => (
    <NightAction
      pending="check"
      targets={targets}
      potions={{ heal: 'used', poison: 'used' }}
      killTarget={null}
      wolfVotes={[]}
      onChat={vi.fn()}
      onTarget={onTarget}
      onWitch={vi.fn()}
    />
  );
  const seats = [1, 2, 4, 5, 6, 7, 8, 9];
  const { rerender, container } = render(renderChoice(seats));
  fireEvent.click(screen.getByRole('button', { name: '验 / 查验 8 号' }));
  expect(screen.getByRole('button', { name: '确认查验 8 号' })).toBeTruthy();
  rerender(renderChoice(seats.filter((seat) => seat !== 8)));
  expect(screen.queryByRole('button', { name: /8 号/ })).toBeNull();
  expect(container.querySelector('.target-picker__confirm:disabled')).toBeTruthy();
  rerender(renderChoice(seats));
  expect(screen.getByRole('button', { name: '验 / 查验 8 号' }).getAttribute('aria-pressed')).toBe(
    'false',
  );
  expect(onTarget).not.toHaveBeenCalled();
});
