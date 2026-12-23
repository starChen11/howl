import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { NightAction } from '@client/components/NightAction';
import { PostmortemTurn } from '@client/components/PostmortemTurn';
import { SpeechFeed } from '@client/components/SpeechFeed';
import { TermHint } from '@client/components/TermHint';
import { Home } from '@client/pages/Home';
import type { ProjectedContext } from '@shared/project';
import { TERMS } from '@shared/terms';

/**
 * RFC-032 AC-9（拷问标签）/ AC-10（首页屠边屠城与禁用模式卡）/ TermHint 交互锁。
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RFC-032 AC-9 · 赛后拷问提问者标签修复', () => {
  it('PostmortemTurn 提问正文前缀显示提问者（pendingQuestion.seat）而非被问者（target）', () => {
    render(
      <PostmortemTurn
        turnSeat={5}
        playerSeat={1}
        label={(seat) => (seat === 1 ? '1 号（你）' : `${seat} 号`)}
        busy={false}
        pendingQuestion={{ seat: 5, target: 1, question: '你当时为什么投错票？' }}
        humanAnswer=""
        onHumanAnswerChange={() => undefined}
        onAnswerHuman={() => undefined}
        target={null}
        onSelectTarget={() => undefined}
        question=""
        onQuestionChange={() => undefined}
        onAsk={() => undefined}
        onFinish={() => undefined}
      />,
    );

    const directed = document.querySelector('.postmortem__directed');
    expect(directed?.querySelector('strong')?.textContent).toBe('5 号：');
    expect(directed?.querySelector('strong')?.textContent).not.toContain('1 号');
  });
});

describe('RFC-032 AC-10 · 首页屠边 / 屠城开关与禁用模式卡', () => {
  it('默认屠边，切换屠城后 POST /api/games 携带 mode: slaughter-all，且禁用卡带 .mode-card--disabled', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/ai-modes') {
          return new Response(
            JSON.stringify({
              defaultMode: 'scripted',
              model: 'deepseek-flash',
              modelAvailable: false,
              unavailableReason: '未配置密钥',
            }),
            { status: 200 },
          );
        }
        if (url === '/api/games' && init?.method === 'POST') {
          bodies.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ gameId: 'g-1' }), { status: 201 });
        }
        if (url === '/api/session') return Response.json({ sessionId: 'session', games: [] });
        if (url === '/api/games/g-1/play') return Response.json({ started: true }, { status: 202 });
        throw new Error('意外请求 ' + url);
      }),
    );

    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, search: '' },
    });

    try {
      render(<Home seed={13} />);
      await user.click(screen.getByRole('button', { name: '开始一局' }));

      const disabledLabel = screen.getByText('真实大模型对战').closest('label');
      expect(disabledLabel?.className).toContain('mode-card--disabled');
      expect(disabledLabel?.textContent).toContain('未配置密钥');
      expect(document.activeElement).toBe(screen.getByRole('radio', { name: /离线演示/ }));

      const sideRadio = screen.getByRole('radio', {
        name: new RegExp(TERMS.slaughterSide.label),
      }) as HTMLInputElement;
      const allRadio = screen.getByRole('radio', {
        name: new RegExp(TERMS.slaughterAll.label),
      }) as HTMLInputElement;
      expect(sideRadio.checked).toBe(true);
      expect(allRadio.checked).toBe(false);

      await user.click(allRadio);
      expect(allRadio.checked).toBe(true);

      await user.click(screen.getByRole('radio', { name: /离线演示/ }));
      await user.click(screen.getByRole('button', { name: '确认用「离线演示」开局' }));

      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(bodies[0]).toMatchObject({
        mode: 'slaughter-all',
        aiMode: 'scripted',
        seed: 13,
      });
      await waitFor(() => expect(window.location.search).toBe('?game=g-1'));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });
});

describe('RFC-032 · TermHint 点击可交替开闭', () => {
  it('第一次点击打开、第二次点击关闭', async () => {
    const user = userEvent.setup();
    render(
      <TermHint termKey="knife">
        <span>{TERMS.knife.label}</span>
      </TermHint>,
    );
    const trigger = screen.getByRole('button', { name: TERMS.knife.label });
    await user.click(trigger);
    expect(screen.getByRole('tooltip')).toBeTruthy();

    await user.click(trigger);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('RFC-032 N1 / N3 · 狼聊字数提示与双层弹窗 Escape 优先级', () => {
  it('#wolf-chat 实时显示字数提示，提交后清空', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        chatSeconds={100}
        readyAfterSeconds={30}
        onChat={(text) => sent.push(text)}
        onTarget={() => undefined}
        onWitch={() => undefined}
      />,
    );

    expect(screen.getByText('0/300 字')).toBeTruthy();
    await user.type(screen.getByLabelText('狼队讨论'), '今晚刀二号');
    expect(screen.getByText('5/300 字')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '说' }));
    expect(sent).toEqual(['今晚刀二号']);
    expect(screen.getByText('0/300 字')).toBeTruthy();
  });

  it('GameMenu 与 ResultModal 同时打开时，按 Escape 只关 ResultModal，GameMenu 保持打开', async () => {
    const user = userEvent.setup();
    const ctx = {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'NIGHT',
      day: 1,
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
    } as ProjectedContext;
    const client = {
      game: async () => ({ version: 1, view: ctx }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
      voiceStatus: async () => undefined,
      turnStatus: async () => undefined,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    // 强制同时打开 GameMenu 按钮（模拟弹窗弹出前菜单已开）
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    expect(screen.getByRole('dialog', { name: '游戏菜单' })).toBeTruthy();
    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('dialog', { name: '游戏菜单' })).toBeTruthy();
  });

  it('SpeechFeed 在狼聊 tab 选中后切回空公开态时按 effectiveTab 显示公开发言空提示', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <SpeechFeed lines={[]} wolfActive wolfLines={[{ id: 1, seat: 4, text: '夜聊测试' }]} />,
    );
    await user.click(screen.getByRole('tab', { name: /狼队讨论/ }));
    expect(screen.getByText(/夜聊测试/)).toBeTruthy();

    rerender(<SpeechFeed lines={[]} wolfActive wolfLines={[]} />);
    expect(screen.getByText('还没有人发言。')).toBeTruthy();
    expect(screen.queryByText('狼队还没有讨论。')).toBeNull();
  });
});
