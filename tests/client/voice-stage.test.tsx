import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { VoiceStage } from '@client/components/VoiceStage';
import type { ApiClient } from '@client/api';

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

function setup(): { spoken: FakeUtterance[]; api: ApiClient } {
  const spoken: FakeUtterance[] = [];
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      getVoices: () => [],
      speak: (utterance: FakeUtterance) => spoken.push(utterance),
      cancel: () => undefined,
    },
  });
  globalThis.SpeechSynthesisUtterance = FakeUtterance as never;
  const api = { voiceStatus: vi.fn(async () => undefined) } as unknown as ApiClient;
  return { spoken, api };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RFC-025 · VoiceStage 队列', () => {
  it('队列长度变化不会重启当前句', () => {
    const { spoken, api } = setup();
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const second = { seq: 2, seat: 3, text: '第二句', kind: 'wolf-chat' as const };
    const view = render(
      <StrictMode>
        <VoiceStage
          gameId="g"
          api={api}
          announcements={[]}
          onCurrentChange={() => undefined}
          onActiveChange={() => undefined}
        />
      </StrictMode>,
    );
    view.rerender(
      <StrictMode>
        <VoiceStage
          gameId="g"
          api={api}
          announcements={[first]}
          onCurrentChange={() => undefined}
          onActiveChange={() => undefined}
        />
      </StrictMode>,
    );
    expect(spoken.map((item) => item.text)).toEqual(['第一句']);

    // 新事件进入 queue，queue 从 0 变 1；当前句不能被 cancel 后重播。
    view.rerender(
      <StrictMode>
        <VoiceStage
          gameId="g"
          api={api}
          announcements={[first, second]}
          onCurrentChange={() => undefined}
          onActiveChange={() => undefined}
        />
      </StrictMode>,
    );
    expect(spoken.map((item) => item.text)).toEqual(['第一句']);
  });

  it('RFC-026：默认自动推进下一条，关闭后同时间内仍停在本句', () => {
    vi.useFakeTimers();
    try {
      const { spoken, api } = setup();
      const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
      const second = { seq: 2, seat: 3, text: '第二句', kind: 'wolf-chat' as const };
      const props = {
        gameId: 'g',
        api,
        onCurrentChange: () => undefined,
        onActiveChange: () => undefined,
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      view.rerender(<VoiceStage {...props} announcements={[first, second]} />);
      expect(spoken.map((item) => item.text)).toEqual(['第一句']);

      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(spoken.map((item) => item.text)).toEqual(['第一句', '第二句']);
      view.unmount();

      spoken.length = 0;
      const manual = render(<VoiceStage {...props} autoAdvance={false} announcements={[]} />);
      manual.rerender(
        <VoiceStage {...props} autoAdvance={false} announcements={[first, second]} />,
      );
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(spoken.map((item) => item.text)).toEqual(['第一句']);
      act(() => {
        spoken[0]?.onend?.();
      });
      expect(spoken.map((item) => item.text)).toEqual(['第一句']);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(spoken.map((item) => item.text)).toEqual(['第一句']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('RFC-025：语音仍在 speaking 时，长语音不会被固定 watchdog 截断', () => {
    vi.useFakeTimers();
    try {
      const { spoken, api } = setup();
      Object.defineProperty(window.speechSynthesis, 'speaking', {
        configurable: true,
        value: true,
      });
      const long = { seq: 1, seat: 2, text: '长'.repeat(300), kind: 'wolf-chat' as const };
      const props = {
        gameId: 'g',
        api,
        onCurrentChange: () => undefined,
        onActiveChange: () => undefined,
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      view.rerender(<VoiceStage {...props} announcements={[long]} />);
      act(() => {
        vi.advanceTimersByTime(120_000);
      });
      expect(spoken).toHaveLength(1);
      expect(screen.getByText('长'.repeat(300))).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('RFC-025 / RFC-033 AC-8：播报期间每 5 秒续报一次 playing 心跳', () => {
    vi.useFakeTimers();
    try {
      const { api } = setup();
      Object.defineProperty(window.speechSynthesis, 'speaking', {
        configurable: true,
        value: true,
      });
      const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
      const props = {
        gameId: 'g',
        api,
        onCurrentChange: () => undefined,
        onActiveChange: () => undefined,
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      (api.voiceStatus as ReturnType<typeof vi.fn>).mockClear();
      view.rerender(<VoiceStage {...props} announcements={[first]} />);

      const playingCalls = () =>
        (api.voiceStatus as ReturnType<typeof vi.fn>).mock.calls.filter(
          ([, status, seq]) => status === 'playing' && seq === 1,
        ).length;

      expect(playingCalls()).toBe(1);
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(playingCalls()).toBe(2);
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(playingCalls()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('RFC-025：没有语音能力且关闭自动推进时仍会 off，并退出语音舞台', () => {
    const { api } = setup();
    const originalSynth = window.speechSynthesis;
    const originalUtterance = globalThis.SpeechSynthesisUtterance;
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
    Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
    try {
      const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
      const active: boolean[] = [];
      const props = {
        gameId: 'g',
        api,
        autoAdvance: false,
        onCurrentChange: () => undefined,
        onActiveChange: (value: boolean) => active.push(value),
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      view.rerender(<VoiceStage {...props} announcements={[first]} />);
      expect(api.voiceStatus).toHaveBeenCalledWith('g', 'off', 0);
      expect(screen.queryByText('第一句')).toBeNull();
      expect(active.at(-1)).toBe(false);
    } finally {
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: originalSynth,
      });
      globalThis.SpeechSynthesisUtterance = originalUtterance;
    }
  });

  it('RFC-025：speechSynthesis.speak() 抛错时不会崩，也会 off 并退出声音舞台', () => {
    const { api } = setup();
    vi.spyOn(window.speechSynthesis, 'speak').mockImplementation(() => {
      throw new Error('speak failed');
    });
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const props = {
      gameId: 'g',
      api,
      onCurrentChange: () => undefined,
      onActiveChange: () => undefined,
    };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    expect(() => view.rerender(<VoiceStage {...props} announcements={[first]} />)).not.toThrow();
    expect(api.voiceStatus).toHaveBeenCalledWith('g', 'off', 0);
    expect(screen.queryByText('第一句')).toBeNull();
  });

  it('RFC-025：speechSynthesis.onerror 也会立即 off，不继续 heartbeat', () => {
    const { spoken, api } = setup();
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const props = {
      gameId: 'g',
      api,
      autoAdvance: false,
      onCurrentChange: () => undefined,
      onActiveChange: () => undefined,
    };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    view.rerender(<VoiceStage {...props} announcements={[first]} />);
    act(() => spoken[0]?.onerror?.());
    expect(api.voiceStatus).toHaveBeenCalledWith('g', 'off', 0);
    expect(screen.queryByText('第一句')).toBeNull();
  });

  it('RFC-025：播完当前句且队列非空时，不会短暂把 voiceActive 报成 false', () => {
    const { spoken, api } = setup();
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const second = { seq: 2, seat: 3, text: '第二句', kind: 'wolf-chat' as const };
    const active: boolean[] = [];
    const props = {
      gameId: 'g',
      api,
      onCurrentChange: () => undefined,
      onActiveChange: (value: boolean) => active.push(value),
    };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    view.rerender(<VoiceStage {...props} announcements={[first, second]} />);
    const next = screen.getByRole('button', { name: '下一条' });
    next.focus();
    active.length = 0;
    act(() => spoken[0]?.onend?.());
    expect(screen.getByRole('button', { name: '下一条' })).toBe(document.activeElement);
    expect(active).not.toContain(false);
    expect(active.at(-1)).toBe(true);
  });

  it('RFC-025：点击/Enter/空格会停当前并播下一条，队列空后发 played', () => {
    const { spoken, api } = setup();
    const cancel = vi.spyOn(window.speechSynthesis, 'cancel');
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const second = { seq: 2, seat: 3, text: '第二句', kind: 'wolf-chat' as const };
    const third = { seq: 3, seat: 4, text: '第三句', kind: 'wolf-chat' as const };
    const props = {
      gameId: 'g',
      api,
      onCurrentChange: () => undefined,
      onActiveChange: () => undefined,
    };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    view.rerender(<VoiceStage {...props} announcements={[first, second, third]} />);
    expect(spoken.map((item) => item.text)).toEqual(['第一句']);
    cancel.mockClear();
    const surface = screen
      .getByRole('region', { name: '当前发言' })
      .querySelector('.galgame-stage__surface') as HTMLElement;
    act(() => {
      surface.click();
    });
    expect(spoken.map((item) => item.text)).toEqual(['第一句', '第二句']);
    // 一次来自 advance 的显式 cancel，一次来自旧 utterance 的 effect cleanup；
    // 如果 advance 不 cancel，只剩 cleanup 的 1 次（评审 M-R6-3）。
    expect(cancel).toHaveBeenCalledTimes(2);
    act(() => {
      surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(spoken.map((item) => item.text)).toEqual(['第一句', '第二句', '第三句']);
    act(() => {
      surface.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(screen.queryByText('第三句')).toBeNull();
    expect(api.voiceStatus).toHaveBeenCalledWith('g', 'played', 0);
  });

  it('RFC-025：卸载时清空 voiceCurrent，避免文字被永久过滤', () => {
    const { api } = setup();
    const seen: (number | null)[] = [];
    const props = {
      gameId: 'g',
      api,
      onCurrentChange: (current: { seq: number } | null) => seen.push(current?.seq ?? null),
      onActiveChange: () => undefined,
    };
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    view.rerender(<VoiceStage {...props} announcements={[first]} />);
    expect(seen.at(-1)).toBe(1);
    view.unmount();
    expect(seen.at(-1)).toBeNull();
  });

  it('RFC-027：ttsEnabled 时请求 voiceAudio 并用 <audio> 播放，不走浏览器 speech', async () => {
    const { spoken, api } = setup();
    const audios: FakeAudio[] = [];
    class FakeAudio {
      src: string;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = vi.fn(async () => undefined);
      pause = vi.fn();
      constructor(src: string) {
        this.src = src;
        audios.push(this);
      }
    }
    const originalAudio = globalThis.Audio;
    Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    try {
      const voiceAudio = vi.fn(async () => new Blob(['wav'], { type: 'audio/wav' }));
      (api as unknown as { voiceAudio: typeof voiceAudio }).voiceAudio = voiceAudio;
      const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
      const second = { seq: 2, seat: 3, text: '第二句', kind: 'wolf-chat' as const };
      const props = {
        gameId: 'g',
        api,
        ttsEnabled: true,
        onCurrentChange: () => undefined,
        onActiveChange: () => undefined,
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      view.rerender(<VoiceStage {...props} announcements={[first, second]} />);
      await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith('g', 1));
      await waitFor(() => expect(audios).toHaveLength(1));
      expect(audios[0]?.src).toBe('blob:mock');
      expect(spoken).toEqual([]);
      expect(screen.getByText('第一句')).toBeTruthy();
      act(() => audios[0]?.onended?.());
      await waitFor(() => expect(screen.queryByText('第一句')).toBeNull());
      await waitFor(() => expect(audios).toHaveLength(2));
      expect(screen.getByText('第二句')).toBeTruthy();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: originalCreate,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: originalRevoke,
      });
      Object.defineProperty(globalThis, 'Audio', { configurable: true, value: originalAudio });
    }
  });

  it('RFC-027：第一句还在合成时预告下一条，且同一句只请求一次', async () => {
    const { api } = setup();
    const voiceAudio = vi.fn((gameId: string, seq: number) => {
      void gameId;
      void seq;
      return new Promise<Blob | null>(() => undefined);
    });
    (api as unknown as { voiceAudio: typeof voiceAudio }).voiceAudio = voiceAudio;
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const second = { seq: 2, seat: 3, text: '第二句', kind: 'wolf-chat' as const };
    const props = {
      gameId: 'g',
      api,
      ttsEnabled: true,
      onCurrentChange: () => undefined,
      onActiveChange: () => undefined,
    };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    view.rerender(<VoiceStage {...props} announcements={[first, second]} />);
    await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith('g', 2));
    expect(voiceAudio.mock.calls.map((call) => call[1])).toEqual([1, 2]);
  });

  it('RFC-027：Chrome 拒绝自动播放时保留当前句，点击后从同一句恢复', async () => {
    const { spoken, api } = setup();
    const audios: FakeAudio[] = [];
    const play = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }))
      .mockResolvedValueOnce(undefined);
    class FakeAudio {
      src: string;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = play;
      pause = vi.fn();
      constructor(src: string) {
        this.src = src;
        audios.push(this);
      }
    }
    const originalAudio = globalThis.Audio;
    Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:blocked',
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    try {
      (api as unknown as { voiceAudio: () => Promise<Blob> }).voiceAudio = async () =>
        new Blob(['wav'], { type: 'audio/wav' });
      const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
      const props = {
        gameId: 'g',
        api,
        ttsEnabled: true,
        onCurrentChange: () => undefined,
        onActiveChange: () => undefined,
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      view.rerender(<VoiceStage {...props} announcements={[first]} />);
      await waitFor(() => expect(audios).toHaveLength(1));
      const unlock = await screen.findByRole('button', { name: '点击开启声音' });
      expect(spoken).toEqual([]);
      expect(screen.getByText('第一句')).toBeTruthy();
      act(() => unlock.click());
      await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: '点击开启声音' })).toBeNull(),
      );
      expect(screen.getByText('第一句')).toBeTruthy();
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: originalCreate,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: originalRevoke,
      });
      Object.defineProperty(globalThis, 'Audio', { configurable: true, value: originalAudio });
    }
  });

  it('日语语音失败时保留中文记录并放行，禁止突然换成浏览器中文语音', async () => {
    const { spoken, api } = setup();
    (api as unknown as { voiceAudio: () => Promise<null> }).voiceAudio = async () => null;
    const first = { seq: 1, seat: 2, text: '第一句', kind: 'wolf-chat' as const };
    const props = {
      gameId: 'g',
      api,
      ttsEnabled: true,
      onCurrentChange: () => undefined,
      onActiveChange: () => undefined,
    };
    const view = render(<VoiceStage {...props} announcements={[]} />);
    view.rerender(<VoiceStage {...props} announcements={[first]} />);
    await waitFor(() => expect(api.voiceStatus).toHaveBeenLastCalledWith('g', 'played', 0));
    expect(spoken).toEqual([]);
  });
});
