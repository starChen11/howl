import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PostmortemPanel } from '@client/components/PostmortemPanel';
import { ReplayPage } from '@client/pages/ReplayPage';
import {
  installSpeech,
  installAudio,
  restoreDescriptor,
  originalCreateObjectURL,
  originalRevokeObjectURL,
} from '../helpers/postmortem-audio';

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
 * 没有回调或播放失败时保留文字，不朗读中文；队列串行与清理；
 * ReplayPage 的回调接线。
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreDescriptor(URL, 'createObjectURL', originalCreateObjectURL);
  restoreDescriptor(URL, 'revokeObjectURL', originalRevokeObjectURL);
});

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

    await waitFor(() => expect(voiceAudio).toHaveBeenCalledWith(2, '你为什么投我？'));
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    expect(audioEnv.audios[0]?.src).toBe('blob:postmortem-1');
    await waitFor(() => expect(audioEnv.audios[0]?.play).toHaveBeenCalled());
    expect(speech.speak).not.toHaveBeenCalled();

    act(() => audioEnv.audios[0]?.onended?.());
    await user.type(screen.getByLabelText('你的回答'), '我怀疑 3 号');
    await user.click(screen.getByRole('button', { name: '回答' }));
    expect(voiceAudio).not.toHaveBeenCalledWith(1, '我怀疑 3 号');
    expect(audioEnv.audios).toHaveLength(1);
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
    await waitFor(() => expect(audioEnv.audios[0]?.play).toHaveBeenCalled());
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

describe('RFC-031 · PostmortemPanel 配音缺失', () => {
  it('AC11 · 没有 voiceAudio 时只保留文字', async () => {
    const speech = installSpeech();
    installAudio();
    renderPanel();
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it('AC11 · voiceAudio 返回 null / 抛错时不切换到中文声音', async () => {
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
      expect(speech.speak).not.toHaveBeenCalled();
      expect(audioEnv.audios).toHaveLength(0);
      view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('AC11 · audio.play() 被拒（NotAllowedError）时不切换到中文声音', async () => {
    const speech = installSpeech();
    const audioEnv = installAudio(true);
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio);
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    expect(speech.speak).not.toHaveBeenCalled();
    await waitFor(() => expect(audioEnv.audios[0]?.play).toHaveBeenCalled());
  });

  it('AC11 · audio.onerror 时不切换到中文声音', async () => {
    const speech = installSpeech();
    const audioEnv = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    renderPanel(voiceAudio);
    const user = userEvent.setup();
    await askAsPlayer(user, 2);
    await waitFor(() => expect(audioEnv.audios).toHaveLength(1));
    act(() => audioEnv.audios[0]?.onerror?.());
    expect(speech.speak).not.toHaveBeenCalled();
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
  async function openReplay(voiceAudio: VoiceAudio, ask: Ask = makeAsk()) {
    render(
      <ReplayPage
        snapshot={snapshot}
        playerSeat={1}
        postmortem={ask}
        voiceEnabled
        voicePostmortemAudio={voiceAudio}
        onRestart={() => undefined}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '开始拷问' }));
    return user;
  }

  it('角色互问先显示提问再显示回答，下一句问玩家时交回回答框', async () => {
    const audio = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    const ask: Ask = async (body) =>
      body.kind === 'questions' && body.seat === 2
        ? {
            kind: 'questions',
            questions: [
              { target: 3, question: '为什么退水？' },
              { target: 1, question: '你怎么看？' },
            ],
          }
        : makeAsk()(body);
    const user = await openReplay(voiceAudio, ask);
    await user.click(screen.getByRole('button', { name: '结束我的拷问' }));
    await waitFor(() => expect(audio.audios[0]?.play).toHaveBeenCalled());
    const card = screen.getByRole('status', { name: '赛后发言' });
    expect(card.textContent).toContain('向 3 号提问');
    expect(card.textContent).not.toContain('回答 3 号');
    act(() => audio.audios[0]?.onended?.());
    await waitFor(() => expect(audio.audios[1]?.play).toHaveBeenCalled());
    expect(card.textContent).toContain('回答 2 号');
    expect(card.textContent).toContain('回答 3 号');
    act(() => audio.audios[1]?.onended?.());
    await waitFor(() => expect(audio.audios[2]?.play).toHaveBeenCalled());
    expect(screen.queryByRole('status', { name: '赛后发言' })).toBeNull();
    expect(screen.getByLabelText('你的回答')).toBeTruthy();
    expect(voiceAudio.mock.calls).toEqual([
      [2, '为什么退水？'],
      [3, '回答 3 号'],
      [2, '你怎么看？'],
    ]);
  });

  it('多条回答先写入记录，发言卡跟随正在播报的一条，播放失败仍保留中文', async () => {
    const audio = installAudio();
    const voiceAudio = vi.fn(async () => new Blob(['mp3'], { type: 'audio/mpeg' }));
    const user = await openReplay(voiceAudio);
    await askAsPlayer(user, 2, '第一问');
    await waitFor(() => expect(audio.audios[0]?.play).toHaveBeenCalled());
    const card = screen.getByRole('status', { name: '赛后发言' });
    const log = screen.getByRole('list', { name: '赛后拷问记录' });
    expect(card.textContent).toContain('第一问');
    expect(card.textContent).toContain('回答 2 号');

    await askAsPlayer(user, 3, '第二问');
    expect(log.children).toHaveLength(2);
    expect(log.textContent).toContain('回答 3 号');
    expect(card.textContent).toContain('回答 2 号');
    expect(voiceAudio).toHaveBeenCalledTimes(1);
    act(() => audio.audios[0]?.onended?.());
    await waitFor(() => expect(audio.audios[1]?.play).toHaveBeenCalled());
    expect(card.textContent).toContain('第二问');
    expect(card.textContent).toContain('回答 3 号');
    expect(card.textContent).not.toContain('第一问');
    act(() => audio.audios[1]?.onerror?.());
    expect(screen.getByRole('status', { name: '赛后发言' }).textContent).toContain('回答 3 号');
    expect(voiceAudio).toHaveBeenCalledTimes(2);
  });

  it('AC13 · voicePostmortemAudio 作为 PostmortemPanel 的 voiceAudio 被调用', async () => {
    const voicePostmortemAudio = vi.fn(async () => null);
    const user = await openReplay(voicePostmortemAudio);
    await askAsPlayer(user, 2);
    await waitFor(() => expect(voicePostmortemAudio).toHaveBeenCalledWith(2, '回答 2 号'));
    expect(screen.getByRole('status', { name: '赛后发言' }).textContent).toContain('回答 2 号');
    await user.click(screen.getByRole('button', { name: '收起赛后拷问' }));
    document.dispatchEvent(new Event('visibilitychange'));
    await user.click(screen.getByRole('button', { name: '赛后拷问' }));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(voicePostmortemAudio).toHaveBeenCalledTimes(1);
  });
});
