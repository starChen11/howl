import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import { App } from '@client/App';
import type { ApiClient, GameViewResponse } from '@client/api';
import type { StreamMessage } from '@shared/stream';

export function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: Error) => void = () => {};
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

export function speechOutput() {
  class Utterance {
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  }
  const spoken: Utterance[] = [];
  const cancel = vi.fn();
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  vi.stubGlobal('speechSynthesis', {
    speaking: true,
    speak: (line: Utterance) => spoken.push(line),
    cancel,
    getVoices: () => [],
  });
  return { spoken, cancel };
}

export async function poll(ms = 150) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export function closeResults() {
  for (let i = 0; i < 6; i++) {
    const close = screen.queryByRole('button', { name: '知道了' });
    if (!close) return;
    fireEvent.click(close);
  }
  throw new Error('还有未关闭的结果');
}

export async function tableAt(gameId: string, first: GameViewResponse) {
  vi.useFakeTimers();
  let current = first;
  let message: (event: StreamMessage) => void = () => {};
  const client = {
    game: vi.fn<ApiClient['game']>(async () => current),
    openStream: vi.fn<ApiClient['openStream']>((_id, receive) => {
      message = receive;
      return () => {};
    }),
    turnStatus: vi.fn<ApiClient['turnStatus']>(async () => undefined),
    voiceStatus: vi.fn<ApiClient['voiceStatus']>(async () => undefined),
    replay: vi.fn<ApiClient['replay']>(async () => null),
    submit: vi.fn<ApiClient['submit']>(async () => ({ ok: true })),
    draft: vi.fn(async () => undefined),
    voiceAudio: vi.fn<ApiClient['voiceAudio']>(async () => null),
  };
  const app = (id: string) => <App gameId={id} client={client as unknown as ApiClient} />;
  const screenView = render(app(gameId));
  await poll(0);
  closeResults();
  client.turnStatus.mockClear();
  return {
    client,
    ...screenView,
    update: async (response: GameViewResponse) => {
      current = response;
      await poll();
    },
    switchGame: async (id: string, response: GameViewResponse) => {
      current = response;
      screenView.rerender(app(id));
      await poll(0);
    },
    emit: (event: StreamMessage) => act(() => message(event)),
  };
}
