import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { OnboardingHints, ONBOARDING_KEY } from '@client/components/OnboardingHints';
import { SeatGrid } from '@client/components/SeatGrid';
import { SpeechFeed } from '@client/components/SpeechFeed';
import { SpeechInput } from '@client/components/SpeechInput';
import { StatusBar } from '@client/components/StatusBar';
import { TermHint } from '@client/components/TermHint';

/**
 * RFC-012 §5 AC-1 / 2 / 4 / 5 / 6 / 11 / 14 / 15：组件与可访问性。
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('AC-1 · 状态条', () => {
  it('天数、阶段、存活、轮次都以文字显示', () => {
    render(<StatusBar day={3} phase="DAY_SPEECH" aliveCount={5} remaining={42} speakingSeat={2} />);

    expect(screen.getByText('第 3 天')).toBeTruthy();
    expect(screen.getByText('轮流发言')).toBeTruthy();
    expect(screen.getByText('5 人')).toBeTruthy();
    expect(screen.getByText('2 号发言')).toBeTruthy();
    expect(screen.getByText(/42 秒/)).toBeTruthy();
  });

  it('夜间显示「第 N 夜」而不是「第 N 天」', () => {
    render(<StatusBar day={1} phase="NIGHT" aliveCount={9} remaining={30} speakingSeat={null} />);

    expect(screen.getByText('第 1 夜')).toBeTruthy();
    expect(screen.queryByText('第 1 天')).toBeNull();
  });

  it('倒计时用 role=timer 且不逐秒播报', () => {
    render(<StatusBar day={1} phase="DAY_SPEECH" aliveCount={9} remaining={30} speakingSeat={1} />);

    const timer = screen.getByRole('timer');
    expect(timer.getAttribute('aria-live')).toBe('off');
    expect(timer.textContent).toContain('30');
  });
});

describe('AC-6 · 席位状态', () => {
  const seats = [
    { seat: 1, alive: true, isSelf: true, hasSpoken: false, speaking: true },
    { seat: 2, alive: true, isSelf: false, hasSpoken: true, speaking: false },
    { seat: 3, alive: false, isSelf: false, hasSpoken: false, speaking: false },
  ];

  it('三种状态都有文字，不只靠颜色', () => {
    render(<SeatGrid seats={seats} />);

    expect(screen.getByText('正在发言')).toBeTruthy();
    expect(screen.getByText('已发言')).toBeTruthy();
    expect(screen.getByText('已出局')).toBeTruthy();
  });

  it('每个席位有可访问名称，含「你」的标记', () => {
    render(<SeatGrid seats={seats} />);

    expect(screen.getByLabelText('1 号：正在发言（你）')).toBeTruthy();
    expect(screen.getByLabelText('3 号：已出局')).toBeTruthy();
  });

  it('提供 onSelect 时按钮可用（键盘可达）', async () => {
    const user = userEvent.setup();
    let picked = 0;
    render(<SeatGrid seats={seats} onSelect={(seat) => (picked = seat)} />);

    const list = screen.getByRole('list');
    const first = within(list).getAllByRole('button')[0];
    if (first === undefined) throw new Error('没有席位按钮');
    first.focus();
    await user.keyboard('{Enter}');

    expect(picked).toBe(1);
  });
});

describe('AC-2 · 术语解释', () => {
  it('点击或聚焦时显示解释，且有 aria-describedby', async () => {
    const user = userEvent.setup();
    render(
      <TermHint termKey="knife">
        <span>刀</span>
      </TermHint>,
    );

    const trigger = screen.getByRole('button', { name: '刀' });
    await user.click(trigger);

    const hint = screen.getByRole('tooltip');
    expect(hint.textContent).toContain('狼人夜间击杀');
    expect(trigger.getAttribute('aria-describedby')).toBe(hint.id);
  });
});

describe('AC-4 / AC-5 · 新手提示', () => {
  it('显示身份说明，提示语不代填', () => {
    render(<OnboardingHints role="seer" goal="今晚挑一个人查验。" />);

    expect(screen.getByText(/你的身份是 预言家/)).toBeTruthy();
    expect(screen.getByText(/今晚挑一个人查验/)).toBeTruthy();
  });

  it('关闭后写入本地标记，重新挂载不再出现', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<OnboardingHints role="seer" goal="查验" />);

    await user.click(screen.getByRole('button', { name: '知道了，不再提示' }));
    expect(localStorage.getItem(ONBOARDING_KEY)).toBe('1');

    unmount();
    render(<OnboardingHints role="seer" goal="查验" />);
    expect(screen.queryByRole('heading', { name: '怎么看' })).toBeNull();
  });
});

describe('AC-11 · 输入区键盘可用', () => {
  it('长发言可完整粘贴和提交，计数只作提示', async () => {
    const user = userEvent.setup();
    let submitted = '';
    render(
      <SpeechInput
        remaining={30}
        onSubmit={(text) => (submitted = text)}
        onSkip={() => undefined}
      />,
    );

    const box = screen.getByLabelText(/你的发言/);
    await user.click(box);
    const text = '字'.repeat(720) + '🌸句尾';
    await user.paste(text);
    expect(box.hasAttribute('maxlength')).toBe(false);
    expect(screen.getByText('723 字 · 30 秒')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: '发言' }));
    expect(submitted).toBe(text);
  });

  it('空白输入按「过」处理', async () => {
    const user = userEvent.setup();
    let skipped = false;
    render(
      <SpeechInput
        remaining={30}
        onSubmit={() => undefined}
        onSkip={() => {
          skipped = true;
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: '过' }));
    expect(skipped).toBe(true);
  });
});

describe('讨论 tab · 狼队/公开切换', () => {
  it('首夜狼聊晚到时也会自动切到狼队讨论', async () => {
    const { rerender } = render(<SpeechFeed lines={[]} wolfActive wolfLines={[]} />);
    rerender(
      <SpeechFeed lines={[]} wolfActive wolfLines={[{ id: 1, seat: 4, text: '第一条狼聊' }]} />,
    );
    expect(await screen.findByText(/第一条狼聊/)).toBeTruthy();
  });

  it('白天狼队 tab 消失时自动回落到公开发言', async () => {
    const { rerender } = render(
      <SpeechFeed
        lines={[]}
        wolfActive
        wolfLines={[{ id: 1, seat: 4, text: '夜里刀 6 号', tag: '狼队讨论' }]}
      />,
    );
    expect(await screen.findByText(/夜里刀 6 号/)).toBeTruthy();

    rerender(
      <SpeechFeed
        lines={[{ id: 2, seat: 3, text: '白天我先发言' }]}
        wolfActive={false}
        wolfLines={[]}
      />,
    );
    expect(await screen.findByText('白天我先发言')).toBeTruthy();
  });
});

describe('AC-1 · 发言流', () => {
  it('空状态有提示；有内容时按席位显示', () => {
    const { rerender } = render(<SpeechFeed lines={[]} />);
    expect(screen.getByText('还没有人发言。')).toBeTruthy();

    rerender(<SpeechFeed lines={[{ id: 1, seat: 2, text: '我觉得 3 号像' }]} />);
    expect(screen.getByText('2 号')).toBeTruthy();
    expect(screen.getByText('我觉得 3 号像')).toBeTruthy();
  });
});

describe('C-122 · 草稿同步', () => {
  it('输入变化会回调 onDraft', async () => {
    const user = userEvent.setup();
    const drafts: string[] = [];
    render(
      <SpeechInput
        remaining={30}
        onSubmit={() => undefined}
        onSkip={() => undefined}
        onDraft={(text) => drafts.push(text)}
      />,
    );

    await user.click(screen.getByLabelText('你的发言'));
    await user.paste('我怀疑 7 号。');

    expect(drafts.at(-1)).toBe('我怀疑 7 号。');
  });
});

describe('C-123 · 身份卡有技能与目标', () => {
  it('渲染技能、目标与身份标签', async () => {
    const { IdCard } = await import('@client/components/IdCard');
    const ctx = {
      self: { seat: 3, role: 'witch', alive: true, personaId: null },
      phase: 'NIGHT_WITCH',
      day: 1,
      aliveSeats: [1, 2, 3],
      deadSeats: [],
      publicEvents: [],
      privateEvents: [
        {
          gameId: 'g',
          seq: 10,
          ts: 0,
          type: 'WITCH_POTION_USED',
          visibleTo: 'witch',
          payload: { potion: 'poison', target: 2 },
        },
      ],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'available', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [1, 2],
      pending: 'witch',
    } as never;

    render(<IdCard ctx={ctx} />);

    expect(screen.getByText(/女巫/)).toBeTruthy();
    expect(screen.getByText(/一瓶解药/)).toBeTruthy();
    expect(screen.getByText(/解药 1 次/)).toBeTruthy();
    expect(screen.getByText(/毒药已用：毒 2 号/)).toBeTruthy();
    expect(screen.getByText(/决定用不用解药/)).toBeTruthy();
  });
});

describe('C-116 · 词汇表里的术语悬停/聚焦可见', () => {
  it('hover 与 focus 都能打开解释', async () => {
    const user = userEvent.setup();
    render(<OnboardingHints role="seer" goal="查验" />);

    const trigger = screen.getByRole('button', { name: '放逐' });
    await user.hover(trigger);
    expect(
      screen.getAllByRole('tooltip').some((tip) => tip.textContent?.includes('白天投票出局')),
    ).toBe(true);

    // 悬停离开后关闭；再聚焦打开
    await user.unhover(trigger);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    trigger.focus();
    await waitFor(() => expect(screen.getAllByRole('tooltip').length).toBeGreaterThan(0));
    // 短屏上 Tab 引起菜单滚动，静止指针正好落到相邻术语时也不能盖过当前焦点。
    const other = screen.getByRole('button', { name: '刀' });
    fireEvent.pointerOver(other, { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').textContent).toContain('白天投票出局');
    await user.hover(other);
    expect(screen.getByRole('tooltip').textContent).toContain('狼人夜间击杀');
  });
});

describe('RFC-033 AC-6 · 魔导风 IdCard（5 身份 SVG 徽章、药水瓶/星象笔记、移动端顶栏展开）', () => {
  it('5 种身份均使用 ROLE_LABELS 并渲染独立魔导 SVG 徽章；女巫药水与预言家查验双表达', async () => {
    const { IdCard } = await import('@client/components/IdCard');
    const { ROLE_LABELS } = await import('@shared/terms');
    const { assignCharacters } = await import('@client/characters/roster');
    const chars = assignCharacters(13);

    const svgSnapshots = new Set<string>();
    for (const role of ['wolf', 'seer', 'witch', 'hunter', 'villager'] as const) {
      cleanup();
      const { container } = render(
        <IdCard
          ctx={
            {
              self: { seat: 2, role, alive: true, personaId: null },
              phase: 'DAY_SPEECH',
              day: 2,
              aliveSeats: [1, 2, 3],
              deadSeats: [],
              publicEvents: [],
              privateEvents: [],
              knowledge: {
                teammates: role === 'wolf' ? [4] : [],
                checks: role === 'seer' ? [{ day: 1, target: 4, result: 'wolf' }] : [],
                potions: { heal: 'available', poison: 'used' },
                canShoot: role === 'hunter',
                knownKillTarget: null,
              },
              legalTargets: [],
              pending: null,
            } as never
          }
          character={chars[2]}
        />,
      );
      expect(screen.getByText(new RegExp(`2 号 · ${ROLE_LABELS[role]}`))).toBeTruthy();
      const emblem = container.querySelector('svg.idcard__emblem');
      expect(emblem).not.toBeNull();
      svgSnapshots.add(emblem?.innerHTML ?? '');

      if (role === 'witch') {
        expect(container.querySelectorAll('svg.potion-icon')).toHaveLength(2);
        expect(screen.getByText('解药可用')).toBeTruthy();
        expect(screen.getByText(/毒药已用/)).toBeTruthy();
      }
      if (role === 'seer') {
        expect(container.querySelectorAll('svg.star-note__icon')).toHaveLength(1);
        expect(screen.getByText(/第 1 夜查 4 号：狼人/)).toBeTruthy();
      }
    }
    // 5 种身份各具不同 SVG 图形（防共用一张图假绿）
    expect(svgSnapshots.size).toBe(5);
  });

  it('移动端可经顶栏「我的身份」按钮切换展开/收起身份卡', async () => {
    const user = userEvent.setup();
    const { App } = await import('@client/App');
    const client = {
      game: async () => ({
        version: 4,
        seed: 13,
        view: {
          self: { seat: 1, role: 'seer', alive: true, personaId: null },
          phase: 'DAY_SPEECH',
          day: 2,
          aliveSeats: [1, 2, 3],
          deadSeats: [],
          publicEvents: [],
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
        },
      }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as never;

    const { container } = render(<App gameId="g" client={client} />);
    const toggle = await screen.findByRole('button', { name: /我的身份 · 预言家/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('#player-idcard-panel')?.className).not.toContain(
      'idcard--mobile-open',
    );

    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('#player-idcard-panel')?.className).toContain(
      'idcard--mobile-open',
    );

    await user.click(screen.getByRole('button', { name: '收起' }));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('#player-idcard-panel')?.className).not.toContain(
      'idcard--mobile-open',
    );
  });
});
