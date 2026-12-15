import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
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
});
