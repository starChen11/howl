import { useState } from 'react';

import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  browserSpeechEngine,
  type SpeechInputCallbacks,
  type SpeechInputEngine,
} from '@client/audio/speech-input';
import { NightAction } from '@client/components/NightAction';
import { Notepad } from '@client/components/Notepad';
import { PostmortemResult } from '@client/components/PostmortemStages';
import { PostmortemTurn } from '@client/components/PostmortemTurn';
import { SpeechInput } from '@client/components/SpeechInput';

/**
 * RFC-028 AC-1 ~ AC-5 · 组件级语音输入回归锁（覆盖主发言区、狼队夜聊、赛后拷问/感想与记事板隔离）。
 */

interface FakeEngineController {
  engine: SpeechInputEngine;
  startCalls: number;
  stopCalls: number;
  abortCalls: number;
  emitInterim(text: string): void;
  emitFinal(text: string): void;
  emitRawFinals(segments: string[]): void;
  emitError(code: Parameters<SpeechInputCallbacks['onError']>[0], message: string): void;
  emitEnd(): void;
}

function createControllableEngine({ supported = true } = {}): FakeEngineController {
  let latestCallbacks: SpeechInputCallbacks | null = null;
  const controller: FakeEngineController = {
    startCalls: 0,
    stopCalls: 0,
    abortCalls: 0,
    engine: {
      id: 'test-controllable',
      isSupported: () => supported,
      start(_options, callbacks) {
        controller.startCalls += 1;
        latestCallbacks = callbacks;
        return {
          stop() {
            controller.stopCalls += 1;
          },
          abort() {
            controller.abortCalls += 1;
          },
        };
      },
    },
    emitInterim(text) {
      act(() => {
        latestCallbacks?.onInterim(text);
      });
    },
    emitFinal(text) {
      act(() => {
        latestCallbacks?.onFinal(text);
      });
    },
    emitRawFinals(segments) {
      act(() => {
        for (const seg of segments) latestCallbacks?.onFinal(seg);
      });
    },
    emitError(code, message) {
      act(() => {
        latestCallbacks?.onError(code, message);
      });
    },
    emitEnd() {
      act(() => {
        latestCallbacks?.onEnd();
      });
    },
  };
  return controller;
}

afterEach(() => {
  cleanup();
  const scope = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  delete scope.SpeechRecognition;
  delete scope.webkitSpeechRecognition;
});

describe('RFC-028 AC-1 / AC-3 / AC-4 · 主发言区语音输入、预览、续拼、超字恢复与停麦锁', () => {
  it('实时预览不污染 onDraft/提交，最终结果续拼，点停止保留尾句且提交/Enter 均中止底层会话（M10/N1）', async () => {
    const user = userEvent.setup();
    const ctrl = createControllableEngine();
    const onSubmit = vi.fn();
    const onDraft = vi.fn();

    render(
      <SpeechInput
        remaining={90}
        heading="你的遗言"
        submitLabel="发表遗言"
        onSubmit={onSubmit}
        onSkip={() => undefined}
        onDraft={onDraft}
        voiceEngine={ctrl.engine}
      />,
    );

    const box = screen.getByLabelText('你的遗言') as HTMLTextAreaElement;
    await user.type(box, '我觉得3号有问题，');
    onDraft.mockClear();

    const voiceBtn = screen.getByRole('button', { name: '语音输入' }) as HTMLButtonElement;
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('false');

    await user.click(voiceBtn);
    const stopBtn = screen.getByRole('button', { name: '停止录音' });
    expect(stopBtn.getAttribute('aria-pressed')).toBe('true');

    ctrl.emitInterim('他昨天发言');
    expect(screen.getByRole('status').textContent).toContain('正在识别：他昨天发言');
    expect(onDraft).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();

    ctrl.emitFinal('他昨天发言前后矛盾。');
    expect(screen.queryByRole('status')).toBeNull();
    expect(box.value).toBe('我觉得3号有问题，他昨天发言前后矛盾。');
    expect(onDraft).toHaveBeenLastCalledWith('我觉得3号有问题，他昨天发言前后矛盾。');
    expect(onSubmit).not.toHaveBeenCalled();

    // 点击「停止录音」柔和停麦；未收到 onend 前冲刷尾句仍能落草稿
    await user.click(stopBtn);
    expect(ctrl.stopCalls).toBe(1);
    ctrl.emitFinal('建议投3号。');
    expect(box.value).toBe('我觉得3号有问题，他昨天发言前后矛盾。建议投3号。');

    // N1 + M10：stop() 后尚未 onend 时点提交按钮，必须调用底层 abort() 并提交
    await user.click(screen.getByRole('button', { name: '发表遗言' }));
    expect(ctrl.abortCalls).toBe(1);
    expect(onSubmit).toHaveBeenCalledWith('我觉得3号有问题，他昨天发言前后矛盾。建议投3号。');

    // M10：录音中直接按 Enter 提交也必须中止录音
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    await user.click(box);
    await user.keyboard('{Enter}');
    expect(ctrl.abortCalls).toBe(2);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('语音续拼超 300 字禁用提交，删减后重新启用可提交；点「过」与卸载均自动中止录音', async () => {
    const user = userEvent.setup();
    const ctrl = createControllableEngine();
    const onSubmit = vi.fn();
    const onSkip = vi.fn();

    const { unmount } = render(
      <SpeechInput remaining={60} onSubmit={onSubmit} onSkip={onSkip} voiceEngine={ctrl.engine} />,
    );

    await user.click(screen.getByRole('button', { name: '语音输入' }));
    ctrl.emitFinal('字'.repeat(305));

    const submitBtn = screen.getByRole('button', { name: '发言' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('超过 300 字');
    expect(onSubmit).not.toHaveBeenCalled();

    // 删减至 ≤ 300 字后按钮恢复可用并可提交（同时自动 abort 仍在进行的录音）
    const box = screen.getByLabelText('你的发言') as HTMLTextAreaElement;
    await user.clear(box);
    await user.type(box, '删减后的发言');
    expect(submitBtn.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(submitBtn);
    expect(ctrl.abortCalls).toBe(1);
    expect(onSubmit).toHaveBeenCalledWith('删减后的发言');

    // 再次开录点「过」自动中止
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    await user.click(screen.getByRole('button', { name: '过' }));
    expect(ctrl.abortCalls).toBe(2);
    expect(onSkip).toHaveBeenCalledTimes(1);

    // 再次开录直接卸载自动中止
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    unmount();
    expect(ctrl.abortCalls).toBe(3);
  });
});

describe('RFC-028 AC-2 / B1 / B2 · 狼队夜聊与赛后拷问/感想（含超字拦截、切题停麦与同 tick 多段续拼）', () => {
  it('狼队夜聊支持语音续拼、手动停止、超 300 字拦截与恢复、提交及离场停麦（M11）', async () => {
    const user = userEvent.setup();
    const ctrl = createControllableEngine();
    const onChat = vi.fn();

    const { rerender } = render(
      <NightAction
        pending="chat"
        targets={[1, 2]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        onChat={onChat}
        onTarget={() => undefined}
        onWitch={() => undefined}
        voiceEngine={ctrl.engine}
      />,
    );

    const input = screen.getByLabelText('狼队讨论') as HTMLInputElement;
    const sendBtn = screen.getByRole('button', { name: '说' }) as HTMLButtonElement;
    await user.type(input, '今晚');
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    ctrl.emitInterim('先刀');
    expect(screen.getByRole('status').textContent).toContain('正在识别：先刀');
    ctrl.emitFinal('先刀5号');
    expect(input.value).toBe('今晚先刀5号');
    expect(onChat).not.toHaveBeenCalled();

    // 副输入点手动点停止录音（N5）
    await user.click(screen.getByRole('button', { name: '停止录音' }));
    expect(ctrl.stopCalls).toBe(1);

    // M11：超 300 字禁用「说」并展示超字 alert，删减后恢复可发
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    ctrl.emitFinal('字'.repeat(305));
    expect(sendBtn.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('超过 300 字');
    await user.clear(input);
    await user.type(input, '今晚先刀5号');
    expect(sendBtn.disabled).toBe(false);

    await user.click(sendBtn);
    expect(onChat).toHaveBeenCalledWith('今晚先刀5号');
    expect(ctrl.abortCalls).toBe(2);

    // 切离 chat 阶段自动中止进行中的录音
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    rerender(
      <NightAction
        pending="wolf-vote"
        targets={[1, 2]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        onChat={onChat}
        onTarget={() => undefined}
        onWitch={() => undefined}
        voiceEngine={ctrl.engine}
      />,
    );
    expect(ctrl.abortCalls).toBe(3);
  });

  it('赛后拷问/感想支持同 tick 连续续拼（B2）、超 500 字拦截（M13/M22）与切题/结束停麦（M12/M24/N6）；记事板无按钮', async () => {
    const user = userEvent.setup();
    const askCtrl = createControllableEngine();
    const ansCtrl = createControllableEngine();
    const speechCtrl = createControllableEngine();
    const onAsk = vi.fn();
    const onFinish = vi.fn();
    const onAnswer = vi.fn();
    const onSubmitSpeech = vi.fn();
    const onEnd = vi.fn();

    function PostmortemHarness({
      turnSeat = 1,
      speeches = {} as Record<number, string>,
    }: {
      turnSeat?: number;
      speeches?: Record<number, string>;
    }) {
      const [question, setQuestion] = useState('你为什么');
      const [answer, setAnswer] = useState('因为');
      const [speech, setSpeech] = useState('这局');
      return (
        <>
          <div data-testid="ask-box">
            <PostmortemTurn
              turnSeat={turnSeat}
              playerSeat={1}
              label={(s) => `${s} 号`}
              busy={false}
              pendingQuestion={null}
              humanAnswer=""
              onHumanAnswerChange={() => undefined}
              onAnswerHuman={() => undefined}
              target={2}
              onSelectTarget={() => undefined}
              question={question}
              onQuestionChange={setQuestion}
              onAsk={onAsk}
              onFinish={onFinish}
              voiceEngine={askCtrl.engine}
            />
          </div>
          <div data-testid="answer-box">
            <PostmortemTurn
              turnSeat={2}
              playerSeat={1}
              label={(s) => `${s} 号`}
              busy={false}
              pendingQuestion={{ seat: 2, target: 1, question: '你为啥保他？' }}
              humanAnswer={answer}
              onHumanAnswerChange={setAnswer}
              onAnswerHuman={onAnswer}
              target={null}
              onSelectTarget={() => undefined}
              question=""
              onQuestionChange={() => undefined}
              onAsk={() => undefined}
              onFinish={() => undefined}
              voiceEngine={ansCtrl.engine}
            />
          </div>
          <div data-testid="result-box">
            <PostmortemResult
              winners={[1]}
              votes={{ 1: 1, 2: 1 }}
              speeches={speeches}
              playerSeat={1}
              label={(s) => `${s} 号`}
              speechDraft={speech}
              onSpeechDraftChange={setSpeech}
              onSubmitSpeech={onSubmitSpeech}
              onEnd={onEnd}
              voiceEngine={speechCtrl.engine}
            />
          </div>
          <div data-testid="notepad-box">
            <Notepad gameId="g1" />
          </div>
        </>
      );
    }

    const { rerender } = render(<PostmortemHarness />);

    // 1) 赛后提问：B2 同 tick 连发两段不丢段 + questionOver 拦截 + M24 结束拷问停麦
    const askBox = screen.getByTestId('ask-box');
    const askInput = within(askBox).getByLabelText('拷问内容') as HTMLTextAreaElement;
    const askBtn = within(askBox).getByRole('button', { name: '提问' }) as HTMLButtonElement;
    await user.click(within(askBox).getByRole('button', { name: '语音输入' }));
    askCtrl.emitRawFinals(['第一天不拍身份，', '第二天还划水？']);
    expect(askInput.value).toBe('你为什么第一天不拍身份，第二天还划水？');
    expect(onAsk).not.toHaveBeenCalled();

    // 超过 500 字禁用「提问」并报错，删减后正常提问
    askCtrl.emitFinal('字'.repeat(505));
    expect(askBtn.disabled).toBe(true);
    expect(within(askBox).getByRole('alert').textContent).toContain('超过 500 字');
    await user.clear(askInput);
    await user.type(askInput, '你为什么不拍身份？');
    expect(askBtn.disabled).toBe(false);
    await user.click(askBtn);
    expect(onAsk).toHaveBeenCalledTimes(1);
    const askAbortsAfterSubmit = askCtrl.abortCalls;

    // M24：录音中点击「结束我的拷问」自动中止录音
    await user.click(within(askBox).getByRole('button', { name: '语音输入' }));
    await user.click(within(askBox).getByRole('button', { name: '结束我的拷问' }));
    expect(askCtrl.abortCalls).toBe(askAbortsAfterSubmit + 1);
    expect(onFinish).toHaveBeenCalledTimes(1);

    // M12：录音中 turnSeat 切题自动中止录音
    await user.click(within(askBox).getByRole('button', { name: '语音输入' }));
    const askAbortsBeforeSwitch = askCtrl.abortCalls;
    rerender(<PostmortemHarness turnSeat={2} />);
    expect(askCtrl.abortCalls).toBe(askAbortsBeforeSwitch + 1);

    // 2) 赛后回答：B2 同 tick 连发两段 + M13 超 500 字禁用「回答」
    const answerBox = screen.getByTestId('answer-box');
    const ansInput = within(answerBox).getByLabelText('你的回答') as HTMLTextAreaElement;
    const ansBtn = within(answerBox).getByRole('button', { name: '回答' }) as HTMLButtonElement;
    await user.click(within(answerBox).getByRole('button', { name: '语音输入' }));
    ansCtrl.emitRawFinals(['我看他发言真诚，', '所以先保了一轮。']);
    expect(ansInput.value).toBe('因为我看他发言真诚，所以先保了一轮。');
    ansCtrl.emitFinal('字'.repeat(505));
    expect(ansBtn.disabled).toBe(true);
    expect(within(answerBox).getByRole('alert').textContent).toContain('超过 500 字');
    await user.clear(ansInput);
    await user.type(ansInput, '我看他挺真诚的。');
    await user.click(ansBtn);
    expect(onAnswer).toHaveBeenCalledTimes(1);

    // 3) 责任人感想：B2 同 tick 连发两段 + M22 超 500 字禁用「发表感想」+ N6 结束赛后环节停麦
    const resultBox = screen.getByTestId('result-box');
    const speechInput = within(resultBox).getByLabelText('最大责任人感想') as HTMLTextAreaElement;
    const speechBtn = within(resultBox).getByRole('button', {
      name: '发表感想',
    }) as HTMLButtonElement;
    await user.click(within(resultBox).getByRole('button', { name: '语音输入' }));
    speechCtrl.emitRawFinals(['确实站错边了，', '下局一定听清逻辑。']);
    expect(speechInput.value).toBe('这局确实站错边了，下局一定听清逻辑。');
    speechCtrl.emitFinal('字'.repeat(505));
    expect(speechBtn.disabled).toBe(true);
    expect(within(resultBox).getByRole('alert').textContent).toContain('超过 500 字');
    await user.clear(speechInput);
    await user.type(speechInput, '确实站错边了。');
    await user.click(speechBtn);
    expect(onSubmitSpeech).toHaveBeenCalledTimes(1);

    // N6：录音中点「结束赛后环节」自动中止录音
    await user.click(within(resultBox).getByRole('button', { name: '语音输入' }));
    const speechAbortsBeforeEnd = speechCtrl.abortCalls;
    await user.click(within(resultBox).getByRole('button', { name: '结束赛后环节' }));
    expect(speechCtrl.abortCalls).toBe(speechAbortsBeforeEnd + 1);
    expect(onEnd).toHaveBeenCalledTimes(1);

    // 4) 私密记事板不含语音输入入口
    expect(
      within(screen.getByTestId('notepad-box')).queryByRole('button', { name: /语音输入/ }),
    ).toBeNull();
  });
});

describe('RFC-028 AC-5 · 不支持浏览器与报错中文降级且不阻塞打字', () => {
  it('不支持时禁用按钮并给中文说明，打字正常；not-allowed / aborted / start() 抛错均不阻塞打字', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    const { unmount } = render(
      <SpeechInput remaining={60} onSubmit={onSubmit} onSkip={() => undefined} />,
    );
    const disabledBtn = screen.getByRole('button', { name: '语音输入' }) as HTMLButtonElement;
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.title).toContain('不支持语音输入');
    await user.type(screen.getByLabelText('你的发言'), '不支持照常打字');
    await user.click(screen.getByRole('button', { name: '发言' }));
    expect(onSubmit).toHaveBeenCalledWith('不支持照常打字');
    unmount();

    const instances: FakeBrowserRecognition[] = [];
    let shouldThrowStart = false;
    class FakeBrowserRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        instances.push(this);
        if (shouldThrowStart) throw new Error('InvalidStateError');
      }
      stop() {
        this.onend?.();
      }
    }

    const onSubmit2 = vi.fn();
    const engine = browserSpeechEngine({
      webkitSpeechRecognition: FakeBrowserRecognition as never,
    });
    render(
      <SpeechInput
        remaining={60}
        onSubmit={onSubmit2}
        onSkip={() => undefined}
        voiceEngine={engine}
      />,
    );

    const box = screen.getByLabelText('你的发言') as HTMLTextAreaElement;
    await user.type(box, '已有草稿');

    await user.click(screen.getByRole('button', { name: '语音输入' }));
    act(() => {
      instances.at(-1)?.onerror?.({ error: 'not-allowed' });
    });
    expect(screen.getByRole('alert').textContent).toContain('麦克风权限被拒绝');
    expect(screen.getByRole('alert').textContent).not.toContain('not-allowed');
    expect(box.value).toBe('已有草稿');

    await user.click(screen.getByRole('button', { name: '语音输入' }));
    act(() => {
      instances.at(-1)?.onerror?.({ error: 'aborted' });
    });
    expect(screen.queryByRole('alert')).toBeNull();

    shouldThrowStart = true;
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    expect(screen.getByRole('alert').textContent).toContain('无法启动麦克风录音');
    await user.type(box, '，继续手打提交');
    await user.click(screen.getByRole('button', { name: '发言' }));
    expect(onSubmit2).toHaveBeenCalledWith('已有草稿，继续手打提交');
  });
});
