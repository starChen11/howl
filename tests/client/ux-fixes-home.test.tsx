import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PostmortemTurn } from '@client/components/PostmortemTurn';
import { TermHint } from '@client/components/TermHint';
import { Home } from '@client/pages/Home';
import { TERMS } from '@shared/terms';

/**
 * RFC-032 AC-9（拷问标签）/ AC-10（首页屠边屠城与禁用模式卡）/ TermHint 交互锁。
 */

afterEach(() => {
  cleanup();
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
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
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
