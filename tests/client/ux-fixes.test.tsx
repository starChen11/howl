import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { NightAction } from '@client/components/NightAction';
import { SpeechInput } from '@client/components/SpeechInput';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';

/**
 * RFC-032 AC-1 / AC-4 ~ AC-10：双态主题切换与 P0/P1 交互缺陷回归锁。
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.dataset.theme = 'day';
});

function baseCtx(partial: Partial<ProjectedContext> = {}): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 2,
    aliveSeats: [1, 2, 3, 4],
    deadSeats: [],
    publicEvents: [
      {
        gameId: 'g',
        seq: 1,
        ts: 0,
        type: 'DAY_STARTED',
        visibleTo: 'public',
        payload: { day: 2, diedLastNight: [], speechStartSeat: 1 },
      } as never,
    ],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [2, 3, 4],
    pending: 'speak',
    ...partial,
  } as ProjectedContext;
}

function makeClient(ctx: ProjectedContext) {
  let push: ((message: StreamMessage) => void) | undefined;
  let current = ctx;
  const client = {
    game: async () => ({ version: 10, view: current }),
    openStream: (_gameId: string, onMessage: (message: StreamMessage) => void) => {
      push = onMessage;
      return () => undefined;
    },
    draft: async () => undefined,
    submit: async () => ({ ok: true as const }),
    truth: async () => null,
    replay: async () => null,
    voiceStatus: async () => undefined,
    turnStatus: async () => undefined,
  } as unknown as ApiClient;
  return {
    client,
    push: (message: StreamMessage) => push?.(message),
    setView: (next: ProjectedContext) => {
      current = next;
    },
  };
}

describe('RFC-032 AC-1 · 昼夜主题自动切换', () => {
  it('NIGHT 阶段挂 data-theme="night"，白天阶段挂 data-theme="day"', async () => {
    const { client: nightClient } = makeClient(baseCtx({ phase: 'NIGHT', day: 1, pending: null }));
    const { container, unmount } = render(<App gameId="g" client={nightClient} />);
    await waitFor(() => expect(container.querySelector('.app')).not.toBeNull());
    expect(container.querySelector('.app')?.getAttribute('data-theme')).toBe('night');
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('night'));
    unmount();

    const { client: dayClient } = makeClient(baseCtx({ phase: 'DAY_SPEECH', day: 2 }));
    const dayView = render(<App gameId="g" client={dayClient} />);
    await waitFor(() => expect(dayView.container.querySelector('.app')).not.toBeNull());
    expect(dayView.container.querySelector('.app')?.getAttribute('data-theme')).toBe('day');
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('day'));
  });
});

describe('RFC-032 AC-5 · AI 思考进度可见（UI-5）', () => {
  it('收到 stream.phase === thinking 时展示席位思考提示，done 后消失', async () => {
    const { client, push } = makeClient(baseCtx({ pending: null }));
    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });

    expect(screen.queryByText(/正在思考/)).toBeNull();
    act(() => {
      push({ type: 'thinking', id: 42, seat: 4 });
    });
    expect(screen.getByText('4 号正在思考…')).toBeTruthy();

    act(() => {
      push({ type: 'done', id: 42, seat: 4, text: '我觉得 2 号可疑。' });
    });
    expect(screen.queryByText('4 号正在思考…')).toBeNull();
  });
});

describe('RFC-032 AC-6 · 狼人夜聊与自由投票修复（RUL-14 / RUL-17）', () => {
  it('狼票倒计时跟随 currentRemaining（不写死 10 秒），且选中按钮应用全局 .button--selected', () => {
    render(
      <NightAction
        pending="wolf-vote"
        targets={[2, 3]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        selfSeat={1}
        localTarget={2}
        currentRemaining={18}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onConfirmVote={() => undefined}
      />,
    );

    expect(screen.getByText(/还剩 18 秒/)).toBeTruthy();
    expect(screen.queryByText(/还剩 10 秒/)).toBeNull();
    expect(screen.getByRole('button', { name: '选 2 号' }).className).toContain('button--selected');
    const controlsCss = readFileSync('src/client/styles/controls.css', 'utf8');
    expect(controlsCss).toMatch(/^\.button--selected\s*\{/m);
  });

  it('狼聊输入框使用标准输入样式类，且刷新后按服务端剩余/起点保留准备门槛进度', () => {
    const { rerender } = render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        chatSeconds={100}
        currentRemaining={75}
        readyAfterSeconds={30}
        readySeats={[]}
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );

    const input = screen.getByLabelText('狼队讨论');
    expect(input.className).toContain('night__input');
    expect(input.className).not.toBe('input');
    expect(screen.getByRole('button', { name: '准备完成（5 秒后可点）' })).toBeTruthy();

    rerender(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        chatSeconds={100}
        currentRemaining={null}
        timerStartedAt={Date.now() - 35_000}
        readyAfterSeconds={30}
        readySeats={[]}
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );
    const ready = screen.getByRole('button', { name: '准备完成' }) as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
  });
});

describe('RFC-032 AC-7 · 语音输入录音中可点击停止', () => {
  it('开始录音后按钮不禁用，再次点击调用 stop()', async () => {
    const user = userEvent.setup();
    const start = vi.fn();
    const stop = vi.fn();

    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start = start;
      stop = () => {
        stop();
        this.onend?.();
      };
    }

    const scope = window as unknown as { SpeechRecognition?: unknown };
    const prev = scope.SpeechRecognition;
    scope.SpeechRecognition = FakeRecognition;
    try {
      render(<SpeechInput remaining={60} onSubmit={() => undefined} onSkip={() => undefined} />);
      const button = screen.getByRole('button', { name: '语音输入' }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);

      await user.click(button);
      expect(start).toHaveBeenCalledTimes(1);
      const stopBtn = screen.getByRole('button', { name: '停止录音' }) as HTMLButtonElement;
      expect(stopBtn.disabled).toBe(false);

      await user.click(stopBtn);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();
    } finally {
      scope.SpeechRecognition = prev;
    }
  });
});

describe('RFC-032 AC-8 · Escape 键分层优先级', () => {
  it('ResultModal 打开时按 Escape 只关弹窗，不弹出 GameMenu', async () => {
    const { client } = makeClient(baseCtx({ phase: 'NIGHT', day: 1, pending: null }));
    render(<App gameId="g" client={client} />);

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull();
  });

  it.each(['当前发言台词', '下一条', '快进本轮', '自动推进', '静音'])(
    '焦点在 VoiceStage 的 %s 按 Escape 推进下一条且不弹出 GameMenu',
    async (name) => {
      const speakSpy = vi.fn();
      const cancelSpy = vi.fn();
      const origSynth = window.speechSynthesis;
      const origUtt = globalThis.SpeechSynthesisUtterance;
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          speak: speakSpy,
          cancel: cancelSpy,
          getVoices: () => [],
          speaking: true,
        },
      });
      class FakeUtterance {
        text: string;
        lang = '';
        rate = 1;
        pitch = 1;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(text: string) {
          this.text = text;
        }
      }
      globalThis.SpeechSynthesisUtterance =
        FakeUtterance as unknown as typeof SpeechSynthesisUtterance;

      try {
        const initial = baseCtx({
          publicEvents: [
            {
              gameId: 'g',
              seq: 1,
              ts: 0,
              type: 'DAY_STARTED',
              visibleTo: 'public',
              payload: { day: 2, diedLastNight: [], speechStartSeat: 2 },
            } as never,
          ],
          pending: null,
        });
        const { client, setView } = makeClient(initial);
        render(<App gameId="g" client={client} />);
        await screen.findByRole('heading', { name: '你的身份' });
        // 先关掉可能存在的结果弹窗
        const okBtn = screen.queryByRole('button', { name: '知道了' });
        if (okBtn !== null) fireEvent.click(okBtn);

        setView(
          baseCtx({
            publicEvents: [
              ...initial.publicEvents,
              {
                gameId: 'g',
                seq: 2,
                ts: 1,
                type: 'SPEECH',
                visibleTo: 'public',
                payload: { seat: 2, text: '第一条语音台词' },
              } as never,
              {
                gameId: 'g',
                seq: 3,
                ts: 2,
                type: 'SPEECH',
                visibleTo: 'public',
                payload: { seat: 3, text: '第二条语音台词' },
              } as never,
            ],
            pending: null,
          }),
        );

        const stage = await screen.findByRole('region', { name: '当前发言' });
        expect(stage.textContent).toContain('第一条语音台词');
        const surface = screen.getByRole('button', { name: new RegExp('^' + name) });
        surface.focus();
        fireEvent.keyDown(surface, { key: 'Escape', isComposing: true });
        expect(stage.textContent).toContain('第一条语音台词');
        expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull();
        fireEvent.keyDown(surface, { key: 'Escape' });
        fireEvent.keyDown(surface, { key: 'Escape', repeat: true });

        await waitFor(() =>
          expect(screen.getByRole('region', { name: '当前发言' }).textContent).toContain(
            '第二条语音台词',
          ),
        );
        expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull();
      } finally {
        Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: origSynth });
        globalThis.SpeechSynthesisUtterance = origUtt;
      }
    },
  );
});

describe('RFC-032 AC-9 · 菜单跳转自动关菜单', () => {
  it('在 GameMenu 公开事件点「跳到发言」后自动关闭菜单并定位目标', async () => {
    const user = userEvent.setup();
    const scrolled: Element[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) {
      scrolled.push(this);
    };

    try {
      const ctx = baseCtx({
        publicEvents: [
          {
            gameId: 'g',
            seq: 1,
            ts: 0,
            type: 'DAY_STARTED',
            visibleTo: 'public',
            payload: { day: 2, diedLastNight: [], speechStartSeat: 2 },
          } as never,
          {
            gameId: 'g',
            seq: 5,
            ts: 1,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 2, text: '我是好人。' },
          } as never,
          {
            gameId: 'g',
            seq: 6,
            ts: 2,
            type: 'PLAYER_DIED',
            visibleTo: 'public',
            payload: { seat: 3, cause: 'lynch' },
          } as never,
        ],
      });
      const { client } = makeClient(ctx);
      render(<App gameId="g" client={client} />);
      await screen.findByRole('heading', { name: '你的身份' });
      const okBtn = screen.queryByRole('button', { name: '知道了' });
      if (okBtn !== null) await user.click(okBtn);

      await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
      await user.click(screen.getByRole('tab', { name: '公开事件' }));
      await user.click(screen.getByRole('button', { name: /跳到发言/ }));

      await waitFor(() => expect(screen.queryByRole('dialog', { name: '游戏菜单' })).toBeNull());
      expect(scrolled.some((el) => el.getAttribute('data-seq') === '5')).toBe(true);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});
