import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PostmortemPanel } from '@client/components/PostmortemPanel';
import { ReplayPage } from '@client/pages/ReplayPage';
import { voiceStyleFor } from '@client/voice';

import {
  askAsPlayer,
  makeAsk,
  snapshot,
  type Ask,
  type VoiceAudio,
} from '../helpers/postmortem-voice';

/**
 * RFC-031 · 赛后拷问的云端声线（客户端）。
 *
 * 这里只验证客户端行为：成功时走 voiceAudio 的 Blob 播放且不碰 speechSynthesis；
 * 没有回调 / null / 抛错 / 自动播放被拒 / onerror 时回退浏览器语音；队列串行与清理；
 * ReplayPage 的回调接线。
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreDescriptor(URL, 'createObjectURL', originalCreateObjectURL);
  restoreDescriptor(URL, 'revokeObjectURL', originalRevokeObjectURL);
});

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

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

function restoreDescriptor(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined,
) {
  if (descriptor === undefined) Reflect.deleteProperty(target, key);
  else Object.defineProperty(target, key, descriptor);
}

function installSpeech(): {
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

function installAudio(blocked = false): {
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

function renderPanel(voiceAudio?: VoiceAudio, voiceEnabled = true) {
  return render(
    <PostmortemPanel
      snapshot={snapshot}
      playerSeat={1}
      ask={makeAsk()}
      voiceEnabled={voiceEnabled}
      {...(voiceAudio === undefined ? {} : { voiceAudio })}
    />,
  );
}

describe('RFC-031 · PostmortemPanel 云端音频优先', () => {
  it('AC9/10 · pendingQuestion 用 asker seat 请求 voiceAudio；成功后不调用 speechSynthesis', async () => {
    const speech = installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') {
        return body.seat === 2
          ? { kind: 'questions', questions: [{ target: 1, question: '你为什么投我？' }] }
          : { kind: 'questions', questions: [] };
      }
      if (body.kind === 'answer') return { kind: 'answer', text: '我的回答' };
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };
    render(
      <PostmortemPanel
        snapshot={snapshot}
        playerSeat={1}
        ask={ask}
        voiceEnabled
        voiceAudio={voiceAudio}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '结束我的拷问' }));

    await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith(2, '2 号问 1 号：你为什么投我？'));
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    expect(audioEnv.audios[0]?.src).toBe('blob:postmortem-1');
    expect(audioEnv.audios[0]?.play).toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();

    act(() => audioEnv.audios[0]?.onended?.());
    await user.type(screen.getByLabelText('你的回答'), '我怀疑 3 号');
    await user.click(screen.getByRole('button', { name: '回答' }));
    await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith(1, '我怀疑 3 号'));
    await waitFor(() => expect(audioEnv.audios).toHaveLength(2));
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it('AC9/10 · history 新增 answer 用 target seat 请求 voiceAudio', async () => {
    installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio);
    const user = userEvent.setup();

    await askAsPlayer(user, 2);

    await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith(2, '回答 2 号'));
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    expect(audioEnv.audios[0]?.play).toHaveBeenCalled();
  });

  it('AC9 · voiceEnabled=false 时不请求不播（两个触发点）', async () => {
    const speech = installSpeech();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio, false);
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(screen.getByText('回答 2 号')).toBeTruthy());
    expect(voiceAudio).not.toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it('AC9 · voiceEnabled=false 时 pendingQuestion 也不请求不播', async () => {
    const speech = installSpeech();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') {
        return body.seat === 2
          ? { kind: 'questions', questions: [{ target: 1, question: '你为什么投我？' }] }
          : { kind: 'questions', questions: [] };
      }
      if (body.kind === 'answer') return { kind: 'answer', text: '我的回答' };
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };
    render(
      <PostmortemPanel
        snapshot={snapshot}
        playerSeat={1}
        ask={ask}
        voiceEnabled={false}
        voiceAudio={voiceAudio}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '结束我的拷问' }));
    await waitFor(() => expect(screen.getByLabelText('你的回答')).toBeTruthy());
    expect(voiceAudio).not.toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();
  });
});

describe('RFC-031 · PostmortemPanel 浏览器语音回退', () => {
  it('AC11 · 没有 voiceAudio 回退浏览器 speakAnnouncement（同 seat 的旋律）', async () => {
    const speech = installSpeech();
    installAudio();
    renderPanel();
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(speech.spoken[0]?.text).toBe('回答 2 号'));
    expect(speech.spoken[0]?.rate).toBe(voiceStyleFor(2).rate);
    expect(speech.spoken[0]?.pitch).toBe(voiceStyleFor(2).pitch);
  });

  it('AC11 · voiceAudio 返回 null / 抛错都回退浏览器语音', async () => {
    for (const voiceAudio of [
      vi.fn(async () => null),
      vi.fn(async () => {
        throw new Error('postmortem tts failed');
      }),
    ]) {
      const speech = installSpeech();
      const audioEnv = installAudio();
      const view = renderPanel(voiceAudio);
      const user = userEvent.setup();
      await askAsPlayer(user, 2);
      await waitFor(() => expect(speech.spoken[0]?.text).toBe('回答 2 号'));
      expect(audioEnv.audios).toHaveLength(0);
      view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('AC11 · audio.play() 被拒（NotAllowedError）回退浏览器语音', async () => {
    const speech = installSpeech();
    const audioEnv = installAudio(true);
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio);
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(speech.spoken[0]?.text).toBe('回答 2 号'));
    expect(audioEnv.audios[0]?.play).toHaveBeenCalled();
  });

  it('AC11 · audio.onerror 回退浏览器语音', async () => {
    const speech = installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio);
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    act(() => audioEnv.audios[0]?.onerror?.());
    await waitFor(() => expect(speech.spoken[0]?.text).toBe('回答 2 号'));
  });
});

describe('RFC-031 · 队列与取消清理', () => {
  it('AC12 · 两条回答串行：第一条未 ended 前不播第二条，不叠音', async () => {
    const speech = installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio);
    const user = userEvent.setup();

    await askAsPlayer(user, 2);
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('回答 2 号')).toBeTruthy());

    await askAsPlayer(user, 3);
    await waitFor(() => expect(screen.getByText('回答 3 号')).toBeTruthy());
    expect(audioEnv.audios).toHaveLength(1);
    expect(voiceAudio).toHaveBeenCalledTimes(1);
    expect(speech.speak).not.toHaveBeenCalled();

    act(() => audioEnv.audios[0]?.onended?.());
    await waitFor(() => expect(audioEnv.audios).toHaveLength(2));
    await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith(3, '回答 3 号'));
    expect(audioEnv.audios[1]?.src).toBe('blob:postmortem-2');
  });

  it('AC12 · 卸载时暂停当前音频、释放 object URL，不播已排队项', async () => {
    installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    const view = renderPanel(voiceAudio);
    const user = userEvent.setup();

    await askAsPlayer(user, 2);
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    await askAsPlayer(user, 3);
    await waitFor(() => expect(screen.getByText('回答 3 号')).toBeTruthy());

    view.unmount();
    expect(audioEnv.audios[0]?.pause).toHaveBeenCalled();
    expect(audioEnv.revokeObjectURL).toHaveBeenCalledWith('blob:postmortem-1');
    act(() => audioEnv.audios[0]?.onended?.());
    expect(audioEnv.audios).toHaveLength(1);
  });

  it('AC12 · 卸载后迟到的 voiceAudio resolve 不再 new Audio', async () => {
    installSpeech();
    const audioEnv = installAudio();
    let resolveBlob: ((value: Blob | null) => void) | undefined;
    const voiceAudio = vi.fn(
      () =>
        new Promise<Blob | null>((resolve) => {
          resolveBlob = resolve;
        }),
    );
    const view = renderPanel(voiceAudio);
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(voiceAudio).toHaveBeenCalledTimes(1));

    view.unmount();
    resolveBlob?.(new Blob(['mp3'], { type: 'audio/mpeg' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(audioEnv.audios).toHaveLength(0);
  });

  it('AC12 · voiceEnabled 变 false 时停止当前音频并释放 object URL', async () => {
    installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    const view = render(
      <PostmortemPanel
        snapshot={snapshot}
        playerSeat={1}
        ask={makeAsk()}
        voiceEnabled
        voiceAudio={voiceAudio}
      />,
    );
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));

    view.rerender(
      <PostmortemPanel
        snapshot={snapshot}
        playerSeat={1}
        ask={makeAsk()}
        voiceEnabled={false}
        voiceAudio={voiceAudio}
      />,
    );
    expect(audioEnv.audios[0]?.pause).toHaveBeenCalled();
    expect(audioEnv.revokeObjectURL).toHaveBeenCalledWith('blob:postmortem-1');
  });
});

describe('RFC-031 · ReplayPage 回调接线', () => {
  it('AC13 · voicePostmortemAudio 作为 PostmortemPanel 的 voiceAudio 被调用', async () => {
    const voicePostmortemAudio = vi.fn(async () => null);
    render(
      <ReplayPage
        snapshot={snapshot}
        playerSeat={1}
        postmortem={makeAsk()}
        voiceEnabled
        voicePostmortemAudio={voicePostmortemAudio}
        onRestart={() => undefined}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '开始拷问' }));
    await askAsPlayer(user, 2);
    await waitFor(() => expect(voicePostmortemAudio).toHaveBeenCalledWith(2, '回答 2 号'));
    await user.click(screen.getByRole('button', { name: '收起赛后拷问' }));
    document.dispatchEvent(new Event('visibilitychange'));
    await user.click(screen.getByRole('button', { name: '赛后拷问' }));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(voicePostmortemAudio).toHaveBeenCalledTimes(1);
  });
});
