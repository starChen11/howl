import { vi } from 'vitest';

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

export const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
export const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

export function restoreDescriptor(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined,
) {
  if (descriptor === undefined) Reflect.deleteProperty(target, key);
  else Object.defineProperty(target, key, descriptor);
}

export function installSpeech(): {
  spoken: FakeUtterance[];
  speak: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
} {
  const spoken: FakeUtterance[] = [];
  const speak = vi.fn((utterance: FakeUtterance) => {
    spoken.push(utterance);
  });
  const cancel = vi.fn();
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => [],
    speak,
    cancel,
    speaking: false,
  });
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return { spoken, speak, cancel };
}

export function installAudio(blocked = false): {
  audios: Array<{
    src: string;
    onended: (() => void) | null;
    onerror: (() => void) | null;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
  }>;
  createObjectURL: ReturnType<typeof vi.fn>;
  revokeObjectURL: ReturnType<typeof vi.fn>;
} {
  const audios: Array<{
    src: string;
    onended: (() => void) | null;
    onerror: (() => void) | null;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
  }> = [];
  class FakeAudio {
    src: string;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    play = vi.fn(async () => {
      if (blocked) throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
    });
    pause = vi.fn();
    constructor(src: string) {
      this.src = src;
      audios.push(this);
    }
  }
  vi.stubGlobal('Audio', FakeAudio);
  let created = 0;
  const createObjectURL = vi.fn(() => `blob:postmortem-${(created += 1)}`);
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
  return { audios, createObjectURL, revokeObjectURL };
}
