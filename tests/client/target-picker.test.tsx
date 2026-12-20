import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { assignCharacters } from '@client/characters/roster';
import { NightAction } from '@client/components/NightAction';
import { SelfExposeButton } from '@client/components/SelfExposeButton';
import {
  BadgeTransferPanel,
  SheriffOrderPicker,
  SheriffVoteInput,
} from '@client/components/SheriffPanel';
import { ShootInput } from '@client/components/ShootInput';
import { VoteInput } from '@client/components/VoteInput';

/**
 * RFC-033 AC-9 / AC-10：
 * - 放逐投票、警下投票、预言家查验、女巫毒药、猎人开枪、警徽移交与撕徽全部走「点选高亮 → 确认提交」；
 * - 单点候选头像绝不触发 onSubmit，弃权/不用药/不开枪独立按钮清晰可用；
 * - 警长选序界面显示顺/逆时针前 3 位席位预览；
 * - SelfExposeButton 为紧凑胶囊并保留二次确认。
 */

afterEach(cleanup);

const CHARS = assignCharacters(13);

describe('RFC-033 AC-9 · 统一带头像两步防误触面板', () => {
  it('放逐投票：单点候选只高亮（0 提交），点确认才提交；弃权独立可用', async () => {
    const user = userEvent.setup();
    const onVote = vi.fn();
    render(<VoteInput targets={[2, 3]} allowAbstain characters={CHARS} onVote={onVote} />);

    const card2 = screen.getByRole('button', { name: '投 2 号' });
    expect(card2.getAttribute('aria-pressed')).toBe('false');
    await user.click(card2);
    expect(card2.getAttribute('aria-pressed')).toBe('true');
    expect(card2.className).toContain('target-card--selected');
    expect(onVote).not.toHaveBeenCalled();

    // 改选 3 号同样不提交
    const card3 = screen.getByRole('button', { name: '投 3 号' });
    await user.click(card3);
    expect(card3.getAttribute('aria-pressed')).toBe('true');
    expect(card2.getAttribute('aria-pressed')).toBe('false');
    expect(onVote).not.toHaveBeenCalled();

    // 点击底部主确认键才提交
    await user.click(screen.getByRole('button', { name: '确认投给 3 号' }));
    expect(onVote).toHaveBeenCalledTimes(1);
    expect(onVote).toHaveBeenCalledWith(3);

    // 弃权作为次级按钮独立可用
    await user.click(screen.getByRole('button', { name: '弃权' }));
    expect(onVote).toHaveBeenLastCalledWith(-1);
  });

  it('警下投票：单点候选不提交，点确认才提交', async () => {
    const user = userEvent.setup();
    const onVote = vi.fn();
    render(
      <SheriffVoteInput
        election={{
          phase: 'vote',
          candidates: [1, 2],
          voters: [3, 4],
          withdrawn: [],
          signups: [],
          runoff: [],
          isCandidate: false,
          isVoter: true,
        }}
        selfSeat={3}
        characters={CHARS}
        onVote={onVote}
      />,
    );

    await user.click(screen.getByRole('button', { name: '投 2 号' }));
    expect(onVote).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认投给 2 号' }));
    expect(onVote).toHaveBeenCalledWith(2);
  });

  it('预言家查验：单点候选不提交，点确认查验才提交', async () => {
    const user = userEvent.setup();
    const onTarget = vi.fn();
    render(
      <NightAction
        pending="check"
        targets={[4, 5]}
        potions={{ heal: 'used', poison: 'used' }}
        killTarget={null}
        wolfVotes={[]}
        characters={CHARS}
        onChat={() => undefined}
        onTarget={onTarget}
        onWitch={() => undefined}
      />,
    );

    const card4 = screen.getByRole('button', { name: /4 号/ });
    await user.click(card4);
    expect(card4.getAttribute('aria-pressed')).toBe('true');
    expect(onTarget).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '确认查验 4 号' }));
    expect(onTarget).toHaveBeenCalledTimes(1);
    expect(onTarget).toHaveBeenCalledWith(4);
  });

  it('女巫毒药：单点候选只高亮（0 提交），点确认毒杀才提交；不用药与解药独立可用', async () => {
    const user = userEvent.setup();
    const onWitch = vi.fn();
    render(
      <NightAction
        pending="witch"
        targets={[2, 6]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={3}
        selfSeat={1}
        wolfVotes={[]}
        characters={CHARS}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={onWitch}
      />,
    );

    await user.click(screen.getByRole('button', { name: '用毒药毒 6 号' }));
    expect(onWitch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认毒杀 6 号' }));
    expect(onWitch).toHaveBeenCalledWith('poison:6');

    await user.click(screen.getByRole('button', { name: '用解药救 3 号' }));
    expect(onWitch).toHaveBeenCalledWith('heal:3');

    await user.click(screen.getByRole('button', { name: '不用药' }));
    expect(onWitch).toHaveBeenCalledWith('none');
  });

  it('猎人开枪：单点目标仅高亮，点击确认开枪才提交；不开枪独立可用', async () => {
    const user = userEvent.setup();
    const onShoot = vi.fn();
    render(<ShootInput targets={[5, 8]} characters={CHARS} onShoot={onShoot} />);

    await user.click(screen.getByRole('button', { name: '开枪带走 5 号' }));
    expect(onShoot).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认开枪' }));
    expect(onShoot).toHaveBeenCalledWith(5);

    await user.click(screen.getByRole('button', { name: '不开枪' }));
    expect(onShoot).toHaveBeenCalledWith(null);
  });

  it('警徽移交与撕徽：单点移交目标或撕徽均不直接提交，点击确认才提交', async () => {
    const user = userEvent.setup();
    const onTransfer = vi.fn();
    render(<BadgeTransferPanel targets={[2, 7]} characters={CHARS} onTransfer={onTransfer} />);

    await user.click(screen.getByRole('button', { name: '移交给 7 号' }));
    expect(onTransfer).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认移交给 7 号' }));
    expect(onTransfer).toHaveBeenCalledWith(7);

    await user.click(screen.getByRole('button', { name: '撕掉警徽' }));
    expect(onTransfer).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '确认撕掉警徽' }));
    expect(onTransfer).toHaveBeenCalledWith('tear');
  });
});

describe('RFC-033 AC-10 · 警长定序前 3 位预览与紧凑自曝胶囊', () => {
  it('SheriffOrderPicker 为顺/逆时针选项展示真实的前 3 位发言顺序预览', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <SheriffOrderPicker
        options={[
          { startSeat: 4, direction: 'clockwise' },
          { startSeat: 2, direction: 'counterclockwise' },
        ]}
        aliveSeats={[1, 2, 4, 6, 8]}
        characters={CHARS}
        onChoose={onChoose}
      />,
    );

    expect(screen.getByLabelText('前三位发言顺序：4号、6号、8号')).toBeTruthy();
    expect(screen.getByLabelText('前三位发言顺序：2号、1号、8号')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /从 4 号开始（顺时针）/ }));
    expect(onChoose).toHaveBeenCalledWith(4, 'clockwise');
  });

  it('SelfExposeButton 为紧凑胶囊并保留两步确认', async () => {
    const user = userEvent.setup();
    const onExpose = vi.fn();
    const { container } = render(<SelfExposeButton onExpose={onExpose} />);

    const wrapper = container.querySelector('.self-expose');
    expect(wrapper).not.toBeNull();
    const trigger = screen.getByRole('button', { name: /自曝身份/ });
    expect(trigger.className).toContain('self-expose__pill');

    await user.click(trigger);
    expect(onExpose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(onExpose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /自曝身份/ }));
    await user.click(screen.getByRole('button', { name: '确认自曝' }));
    expect(onExpose).toHaveBeenCalledTimes(1);
  });
});
