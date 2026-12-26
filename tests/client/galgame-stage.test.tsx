import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { assignCharacters } from '@client/characters/roster';
import { VoiceStage } from '@client/components/VoiceStage';
import type { ProjectedContext } from '@shared/project';
import type { StreamMessage } from '@shared/stream';

/**
 * RFC-033 AC-5 / AC-7 / AC-8：
 * - 真 Galgame 立绘舞台渲染角色立绘、应援色名牌（N号 · 昵称）、流式正文、声浪与四枚快捷按钮；
 * - 当前正在舞台播报的 seq 不在 SpeechFeed 重复展示，播完或快进后平滑进入记录流；
 * - 「快进本轮」清空队列并触发 played 放行；
 * - 非模态舞台不误标 role="dialog" 且零交互控件嵌套（A11Y-4）。
 */

class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  pitch = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function installFakeSpeech() {
  const spoken: FakeUtterance[] = [];
  const cancel = vi.fn();
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      get speaking() {
        return true;
      },
      getVoices: () => [],
      speak: (utterance: FakeUtterance) => spoken.push(utterance),
      cancel,
    },
  });
  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: FakeUtterance,
  });
  return { spoken, cancel };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'speechSynthesis');
  Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
});

describe('RFC-033 AC-7 / AC-8 · Galgame 立绘舞台与快进/静音/语义合规', () => {
  it('展示立绘、名牌（N号 · 昵称）、声浪与四枚工具按钮，且无 role=dialog 与控件嵌套', async () => {
    installFakeSpeech();
    const user = userEvent.setup();
    const api = { voiceStatus: vi.fn(async () => undefined) } as unknown as ApiClient;
    const characters = assignCharacters(13);
    const muteSpy = vi.fn();
    const autoSpy = vi.fn();
    const first = {
      seq: 11,
      seat: 2,
      text: '先听我盘逻辑。',
      kind: 'speech' as const,
      label: '公开发言',
    };
    const second = {
      seq: 12,
      seat: 3,
      text: '我觉得 4 号有问题。',
      kind: 'speech' as const,
      label: '公开发言',
    };

    const view = render(
      <VoiceStage
        gameId="g"
        api={api}
        announcements={[]}
        characters={characters}
        autoAdvance
        onMuteToggle={muteSpy}
        onAutoAdvanceToggle={autoSpy}
        onCurrentChange={() => undefined}
        onActiveChange={() => undefined}
      />,
    );

    view.rerender(
      <VoiceStage
        gameId="g"
        api={api}
        announcements={[first, second]}
        characters={characters}
        autoAdvance
        onMuteToggle={muteSpy}
        onAutoAdvanceToggle={autoSpy}
        onCurrentChange={() => undefined}
        onActiveChange={() => undefined}
      />,
    );

    // AC-8：非模态舞台不用 role="dialog"，使用 role="region"
    expect(screen.queryByRole('dialog', { name: '当前发言' })).toBeNull();
    const stage = screen.getByRole('region', { name: '当前发言' });
    expect(stage).toBeTruthy();

    // AC-5 / AC-7：半身立绘 + 应援色名牌（N号 · 昵称）+ 声浪 + 四枚快捷按钮
    const expectedName = characters[2].name;
    expect(screen.getByRole('img', { name: `2号 ${expectedName} 立绘` })).toBeTruthy();
    expect(stage.querySelector('.galgame-stage__nameplate')?.textContent).toContain(`2号`);
    expect(stage.querySelector('.galgame-stage__nameplate')?.textContent).toContain(expectedName);
    expect(stage.querySelector('.galgame-stage__wave')).not.toBeNull();
    expect(screen.getByText('先听我盘逻辑。')).toBeTruthy();

    const toolbar = within(stage).getByRole('toolbar', { name: '播报控制' });
    expect(within(toolbar).getByRole('button', { name: '下一条' })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: '快进本轮' })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: '自动推进' })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: '静音' })).toBeTruthy();

    // AC-8 / A11Y-4：推进交互面必须是原生语义 <button type="button">，且零交互控件嵌套
    const surface = stage.querySelector('.galgame-stage__surface');
    expect(surface).not.toBeNull();
    expect(surface?.tagName).toBe('BUTTON');
    expect((surface as HTMLButtonElement).type).toBe('button');
    expect(surface?.querySelectorAll('button').length).toBe(0);
    for (const button of stage.querySelectorAll('button')) {
      expect(button.parentElement?.closest('button')).toBeNull();
    }

    await user.click(within(toolbar).getByRole('button', { name: '自动推进' }));
    expect(autoSpy).toHaveBeenCalledTimes(1);
    await user.click(within(toolbar).getByRole('button', { name: '静音' }));
    expect(muteSpy).toHaveBeenCalledTimes(1);

    // AC-7：点击「快进本轮」清空剩余队列并触发 played 放行
    (api.voiceStatus as ReturnType<typeof vi.fn>).mockClear();
    await user.click(within(toolbar).getByRole('button', { name: '快进本轮' }));
    expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull();
    expect(api.voiceStatus).toHaveBeenCalledWith('g', 'played', 0);
  });

  it('AC-7：正在舞台播报的当前 seq 不在下方 SpeechFeed 重复展示，播完后平滑进入记录流', async () => {
    installFakeSpeech();
    const user = userEvent.setup();
    const baseCtx: ProjectedContext = {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      day: 2,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      deadSeats: [],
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
    };

    let currentView = baseCtx;
    const client = {
      game: async () => ({ version: 10, seed: 13, view: currentView }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      voiceStatus: vi.fn(async () => undefined),
      turnStatus: vi.fn(async () => undefined),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    await user.click(screen.getByRole('button', { name: '知道了' }));

    // 推进一条新 AI 发言进入舞台队列
    act(() => {
      currentView = {
        ...baseCtx,
        publicEvents: [
          ...baseCtx.publicEvents,
          {
            gameId: 'g',
            seq: 2,
            ts: 0,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 2, text: '独一无二的舞台台词。' },
          } as never,
        ],
      };
    });

    const stage = await screen.findByRole('region', { name: '当前发言' });
    expect(within(stage).getByText('独一无二的舞台台词。')).toBeTruthy();

    // 正在舞台播放时，下方讨论流不得重复渲染 seq=2
    const feed = screen.getByRole('region', { name: '讨论内容' });
    expect(within(feed).queryByText('独一无二的舞台台词。')).toBeNull();

    // 点「快进本轮」或「下一条」结束后，该条平滑进入历史讨论流
    await user.click(within(stage).getByRole('button', { name: '快进本轮' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull());
    expect(within(feed).getByText('独一无二的舞台台词。')).toBeTruthy();
  });

  it('AC-7 / UI-3：SSE 流式增量在 GalgameStage 逐字呈现且不在 SpeechFeed 重复，静音后回落记录流', async () => {
    installFakeSpeech();
    const user = userEvent.setup();
    const baseCtx: ProjectedContext = {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      day: 2,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      deadSeats: [],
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
    };

    let pushStream: ((message: StreamMessage) => void) | undefined;
    const client = {
      // 只提交了 #1，待播报的 #2 仍是草稿。版本达到 #2 后旧帧不得复活。
      game: async () => ({ version: 1, seed: 13, view: baseCtx }),
      openStream: (_gameId: string, onMessage: (message: StreamMessage) => void) => {
        pushStream = onMessage;
        return () => undefined;
      },
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      voiceStatus: vi.fn(async () => undefined),
      turnStatus: vi.fn(async () => undefined),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);
    await screen.findByRole('heading', { name: '你的身份' });
    await user.click(screen.getByRole('button', { name: '知道了' }));

    // 1. 思考态：舞台展示 2 号思考云朵
    act(() => {
      pushStream?.({ type: 'thinking', id: 1, seat: 2 });
    });
    expect(screen.queryByRole('region', { name: '当前思考' })).toBeNull();
    act(() => {
      pushStream?.({ type: 'thinking', id: 2, seat: 2 });
    });
    expect(screen.getByRole('region', { name: '当前思考' })).toBeTruthy();

    // 2. 首个 delta 到达：舞台切入流式立绘台词框，SpeechFeed 不重复展示
    act(() => {
      pushStream?.({ type: 'delta', id: 2, seat: 2, text: '先听' });
    });
    const stage = screen.getByRole('region', { name: '当前发言' });
    const expectedName = assignCharacters(13)[2].name;
    expect(within(stage).getByRole('img', { name: `2号 ${expectedName} 立绘` })).toBeTruthy();
    expect(within(stage).getByText('实时发言')).toBeTruthy();
    expect(within(stage).getByText('先听')).toBeTruthy();
    const feed = screen.getByRole('region', { name: '讨论内容' });
    expect(within(feed).queryByText('先听')).toBeNull();

    // 3. 后续 delta 追加：正文逐字增长
    act(() => {
      pushStream?.({ type: 'delta', id: 2, seat: 2, text: '我盘逻辑。' });
    });
    expect(within(stage).getByText('先听我盘逻辑。')).toBeTruthy();
    expect(within(feed).queryByText('先听我盘逻辑。')).toBeNull();

    // 4. 静音后切回纯文字模式，流式正文平滑由 SpeechFeed 承接
    await user.click(within(stage).getByRole('button', { name: '静音' }));
    expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull();
    expect(within(feed).getByText('先听我盘逻辑。')).toBeTruthy();
  });
});
