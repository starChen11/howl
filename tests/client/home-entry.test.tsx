import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Home } from '@client/pages/Home';

const MODES = { model: 'night-model', defaultMode: 'model', modelAvailable: true };
const SESSION = { sessionId: 'my-session', games: [] };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });

function setup(...responses: (Response | Promise<Response> | Error)[]) {
  const calls: string[] = [];
  const payloads: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push((init.method ?? 'GET') + ' ' + url);
    if (init.body) payloads.push(JSON.parse(String(init.body)));
    const answer = responses.shift();
    if (answer instanceof Error) throw answer;
    if (!answer) throw new Error('意外请求 ' + url);
    return answer;
  });
  const user = userEvent.setup();
  render(<Home seed={null} />);
  return { user, calls, payloads };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RFC-036 · 入座和开局重试', () => {
  it('首屏零请求，读取失败可重试，不按默认模式代选，返回后可再次选择', async () => {
    const { calls, user } = setup(
      new TypeError('offline'),
      Response.json(MODES),
      Response.json({ ...MODES, modelAvailable: false }),
    );
    expect(calls).toEqual([]);
    expect(screen.getByText(/九人狼人杀/)).toBeTruthy();
    expect(screen.getByText(/8 位 AI/)).toBeTruthy();
    await user.click(button('开始一局'));
    expect((await screen.findByRole('alert')).textContent).toContain('读取');
    await user.click(button('重新读取模式'));
    const model = radio(/真实大模型对战/);
    expect(document.activeElement).toBe(model);
    expect(screen.getByText(MODES.model)).toBeTruthy();
    expect(model.checked).toBe(false);
    expect(radio(/离线演示/).checked).toBe(false);
    expect(button('请先选择一种模式').hasAttribute('disabled')).toBe(true);
    await user.click(model);
    await user.click(button('返回'));
    expect(document.activeElement).toBe(button('开始一局'));
    await user.click(button('开始一局'));
    expect(radio(/真实大模型对战/).disabled).toBe(true);
    expect(screen.getByText(/暂不可用/)).toBeTruthy();
    expect(radio(/离线演示/).checked).toBe(false);
    expect(calls).toEqual(Array(3).fill('GET /api/ai-modes'));
  });

  it.each([
    ['会话失败', [new Response(null, { status: 503 })], '会话', 2],
    ['会话丢失', [Response.json({})], '会话', 2],
    ['建局断网', [Response.json(SESSION), new TypeError('lost')], '未能确认', 3],
    ['局号丢失', [Response.json(SESSION), Response.json({ gameId: ' ' })], '未能确认', 3],
  ] as const)('%s 时结束等待，保留选项，绝不自行再建一局', async (_, replies, notice, count) => {
    const { user, calls } = setup(Response.json(MODES), ...replies);
    await user.click(button('开始一局'));
    await user.click(radio(/真实大模型对战/));
    await user.click(radio(/屠城/));
    await user.click(button('确认用「真实大模型对战」开局'));
    expect((await screen.findByRole('alert')).textContent).toContain(notice);
    expect(calls).toEqual(
      ['GET /api/ai-modes', 'GET /api/session', 'POST /api/games'].slice(0, count),
    );
    expect(radio(/真实大模型对战/).checked).toBe(true);
    expect(radio(/屠城/).checked).toBe(true);
    expect(screen.queryByText('正在发牌…')).toBeNull();
    expect(button(/确认.*开局/).hasAttribute('disabled')).toBe(false);
  });

  it('连点只启动一次，断线后的重试沿用已知局号，已启动响应也能进原局', async () => {
    let finish: (response: Response) => void = () => undefined;
    const starting = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const { user, calls, payloads } = setup(
      Response.json(MODES),
      Response.json(SESSION),
      Response.json({ gameId: 'same' }),
      starting,
      Response.json({ started: false }),
    );
    const location = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { search: '' } });
    try {
      await user.click(button('开始一局'));
      await user.click(radio(/真实大模型对战/));
      const confirm = button('确认用「真实大模型对战」开局');
      await user.dblClick(confirm);
      await waitFor(() => expect(calls.at(-1)).toBe('POST /api/games/same/play'));
      expect(button('正在发牌…').hasAttribute('disabled')).toBe(true);
      expect(radio(/离线演示/).disabled).toBe(true);
      finish(new Response(null, { status: 503 }));
      expect((await screen.findByRole('alert')).textContent).toContain('启动');
      expect(radio(/屠城/).disabled).toBe(true);
      const retry = button('重试启动本局');
      fireEvent.click(retry, { detail: 2 });
      expect(calls).toHaveLength(4);
      await user.click(retry);
      await waitFor(() => expect(window.location.search).toBe('?game=same'));
      expect(calls).toEqual([
        'GET /api/ai-modes',
        'GET /api/session',
        'POST /api/games',
        'POST /api/games/same/play',
        'POST /api/games/same/play',
      ]);
      expect(payloads).toEqual([{ mode: 'slaughter-side', aiMode: 'model' }]);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: location });
    }
  });
});
