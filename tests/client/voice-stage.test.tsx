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
      const props = {
        gameId: 'g',
        api,
        ttsEnabled: true,
        onCurrentChange: () => undefined,
        onActiveChange: () => undefined,
      };
      const view = render(<VoiceStage {...props} announcements={[]} />);
      view.rerender(<VoiceStage {...props} announcements={[first]} />);
      await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith('g', 1));
      await waitFor(() => expect(audios).toHaveLength(1));
      expect(audios[0]?.src).toBe('blob:mock');
      expect(spoken).toEqual([]);
      expect(screen.getByText('第一句')).toBeTruthy();
      act(() => audios[0]?.onended?.());
      await waitFor(() => expect(screen.queryByText('第一句')).toBeNull());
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

  it('RFC-027：voiceAudio 失败/返回 null 时回退浏览器 speech', async () => {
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
    await waitFor(() => expect(spoken.map((item) => item.text)).toEqual(['第一句']));
  });
});
