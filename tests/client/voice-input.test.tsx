import { readFileSync } from 'node:fs';
import { useState } from 'react';

import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  browserSpeechEngine,
  mapRecognitionError,
  type SpeechInputCallbacks,
  type SpeechInputEngine,
} from '@client/audio/speech-input';
import { NightAction } from '@client/components/NightAction';
import { Notepad } from '@client/components/Notepad';
import { PostmortemResult } from '@client/components/PostmortemStages';
import { PostmortemTurn } from '@client/components/PostmortemTurn';
import { SpeechInput } from '@client/components/SpeechInput';

/**
 * RFC-028 AC-1 ~ AC-6：玩家语音输入（F61）——
 * 可替换引擎适配层、全牌桌覆盖、实时预览与续拼草稿、超字数/停麦保护与中文友好降级。
 */

interface FakeEngineController {
  engine: SpeechInputEngine;
  startCalls: number;
  stopCalls: number;
  abortCalls: number;
  emitInterim(text: string): void;
  emitFinal(text: string): void;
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

describe('RFC-028 AC-1 / AC-3 / AC-4 · 主发言区语音输入、实时预览、续拼草稿与停麦保护', () => {
  it('实时预览不污染 onDraft/提交，最终结果续拼已有草稿，点击停止柔和收尾，手动点提交才发', async () => {
    const user = userEvent.setup();
    const ctrl = createControllableEngine();
    const onSubmit = vi.fn();
    const onSkip = vi.fn();
    const onDraft = vi.fn();

    render(
      <SpeechInput
        remaining={90}
        heading="你的遗言"
        submitLabel="发表遗言"
        onSubmit={onSubmit}
        onSkip={onSkip}
        onDraft={onDraft}
        voiceEngine={ctrl.engine}
      />,
    );

    const box = screen.getByLabelText('你的遗言') as HTMLTextAreaElement;
    await user.type(box, '我觉得3号有问题，');
    onDraft.mockClear();

    const voiceBtn = screen.getByRole('button', { name: '语音输入' }) as HTMLButtonElement;
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('false');
    expect(voiceBtn.disabled).toBe(false);

    // 开始录音 → 显示停止录音 + aria-pressed="true"
    await user.click(voiceBtn);
    expect(ctrl.startCalls).toBe(1);
    const stopBtn = screen.getByRole('button', { name: '停止录音' });
    expect(stopBtn.getAttribute('aria-pressed')).toBe('true');

    // 中间结果只显示实时预览，不提前污染 onDraft，也不自动提交
    ctrl.emitInterim('他昨天发言');
    expect(screen.getByRole('status').textContent).toContain('正在识别：他昨天发言');
    expect(onDraft).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();

    // 最终结果追加拼接在手打内容后，预览消失，同步 onDraft，但绝不自动提交
    ctrl.emitFinal('他昨天发言前后矛盾。');
    expect(screen.queryByRole('status')).toBeNull();
    expect(box.value).toBe('我觉得3号有问题，他昨天发言前后矛盾。');
    expect(onDraft).toHaveBeenLastCalledWith('我觉得3号有问题，他昨天发言前后矛盾。');
    expect(onSubmit).not.toHaveBeenCalled();

    // 同一轮录音中若既有最终片段又有后续临时预览，browserSpeechEngine 两者都保留
    const mixedOnFinal = vi.fn();
    const mixedOnInterim = vi.fn();
    const mixedInstances: MixedRecognition[] = [];
    class MixedRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror = null;
      onend = null;
      start() {
        mixedInstances.push(this);
      }
      stop() {}
    }
    const mixedEngine = browserSpeechEngine({
      SpeechRecognition: MixedRecognition as never,
    });
    mixedEngine.start(
      {},
      {
        onInterim: mixedOnInterim,
        onFinal: mixedOnFinal,
        onError: () => undefined,
        onEnd: () => undefined,
      },
    );
    mixedInstances.at(-1)?.onresult?.({
      resultIndex: 0,
      results: [
        { isFinal: true, 0: { transcript: '前半句。' } },
        { isFinal: false, 0: { transcript: '后半句预览' } },
      ],
    });
    expect(mixedOnFinal).toHaveBeenCalledWith('前半句。');
    expect(mixedOnInterim).toHaveBeenCalledWith('后半句预览');

    // 点击「停止录音」柔和停麦；若底层在 stop 后冲刷尾句最终结果，仍正确续拼进草稿
    await user.click(stopBtn);
    expect(ctrl.stopCalls).toBe(1);
    expect(screen.getByRole('button', { name: '语音输入' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    ctrl.emitFinal('建议投3号。');
    expect(box.value).toBe('我觉得3号有问题，他昨天发言前后矛盾。建议投3号。');
    expect(onSubmit).not.toHaveBeenCalled();

    // 只有玩家手动点击提交才真正发出
    await user.click(screen.getByRole('button', { name: '发表遗言' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('我觉得3号有问题，他昨天发言前后矛盾。建议投3号。');
  });

  it('语音续拼超 300 字时禁用提交并提示，删减后可提交；录音中点提交/跳过或卸载自动停麦', async () => {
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

    // 点「过」立即中止录音
    await user.click(screen.getByRole('button', { name: '过' }));
    expect(ctrl.abortCalls).toBe(1);
    expect(onSkip).toHaveBeenCalledTimes(1);

    // 再次开录后直接卸载组件：自动调用 abort() 防止麦克风泄漏
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    unmount();
    expect(ctrl.abortCalls).toBe(2);
    // 卸载后的延迟回调不抛错
    ctrl.emitFinal('迟到片段');
  });
});

describe('RFC-028 AC-2 · 全牌桌覆盖（狼队夜聊、赛后拷问与感想）且记事板不加语音入口', () => {
  it('狼队夜聊支持语音续拼草稿、不自动发送、超 300 字拦截与离场停麦', async () => {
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
    await user.type(input, '今晚');
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    ctrl.emitInterim('先刀');
    expect(screen.getByRole('status').textContent).toContain('正在识别：先刀');
    ctrl.emitFinal('先刀5号');
    expect(input.value).toBe('今晚先刀5号');
    expect(onChat).not.toHaveBeenCalled();

    // 提交时才发出并自动中止会话
    await user.click(screen.getByRole('button', { name: '说' }));
    expect(onChat).toHaveBeenCalledWith('今晚先刀5号');
    expect(ctrl.abortCalls).toBe(1);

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
    expect(ctrl.abortCalls).toBe(2);
  });

  it('赛后拷问（提问/回答）与最大责任人感想均支持语音续拼且不自动提交；记事板无语音按钮', async () => {
    const user = userEvent.setup();
    const askCtrl = createControllableEngine();
    const ansCtrl = createControllableEngine();
    const speechCtrl = createControllableEngine();
    const onAsk = vi.fn();
    const onAnswer = vi.fn();
    const onSubmitSpeech = vi.fn();

    function PostmortemHarness() {
      const [question, setQuestion] = useState('你为什么');
      const [answer, setAnswer] = useState('因为');
      const [speech, setSpeech] = useState('这局');
      return (
        <>
          <div data-testid="ask-box">
            <PostmortemTurn
              turnSeat={1}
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
              onFinish={() => undefined}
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
              speeches={{}}
              playerSeat={1}
              label={(s) => `${s} 号`}
              speechDraft={speech}
              onSpeechDraftChange={setSpeech}
              onSubmitSpeech={onSubmitSpeech}
              onEnd={() => undefined}
              voiceEngine={speechCtrl.engine}
            />
          </div>
          <div data-testid="notepad-box">
            <Notepad gameId="g1" />
          </div>
        </>
      );
    }

    render(<PostmortemHarness />);

    // 1) 赛后拷问提问
    const askBox = screen.getByTestId('ask-box');
    await user.click(within(askBox).getByRole('button', { name: '语音输入' }));
    askCtrl.emitFinal('第一天不拍身份？');
    expect((within(askBox).getByLabelText('拷问内容') as HTMLTextAreaElement).value).toBe(
      '你为什么第一天不拍身份？',
    );
    expect(onAsk).not.toHaveBeenCalled();
    await user.click(within(askBox).getByRole('button', { name: '提问' }));
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(askCtrl.abortCalls).toBe(1);

    // 2) 赛后被问回答
    const answerBox = screen.getByTestId('answer-box');
    await user.click(within(answerBox).getByRole('button', { name: '语音输入' }));
    ansCtrl.emitFinal('我看他发言挺真诚的。');
    expect((within(answerBox).getByLabelText('你的回答') as HTMLTextAreaElement).value).toBe(
      '因为我看他发言挺真诚的。',
    );
    expect(onAnswer).not.toHaveBeenCalled();
    await user.click(within(answerBox).getByRole('button', { name: '回答' }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(ansCtrl.abortCalls).toBe(1);

    // 3) 最大责任人感想
    const resultBox = screen.getByTestId('result-box');
    await user.click(within(resultBox).getByRole('button', { name: '语音输入' }));
    speechCtrl.emitFinal('确实是我站错边了。');
    expect((within(resultBox).getByLabelText('最大责任人感想') as HTMLTextAreaElement).value).toBe(
      '这局确实是我站错边了。',
    );
    expect(onSubmitSpeech).not.toHaveBeenCalled();
    await user.click(within(resultBox).getByRole('button', { name: '发表感想' }));
    expect(onSubmitSpeech).toHaveBeenCalledTimes(1);
    expect(speechCtrl.abortCalls).toBe(1);

    // 4) 私密记事板不含语音输入入口
    const notepadBox = screen.getByTestId('notepad-box');
    expect(within(notepadBox).queryByRole('button', { name: /语音输入|停止录音/ })).toBeNull();
  });
});

describe('RFC-028 AC-5 / AC-6 · 中文错误降级、不支持浏览器与可替换引擎适配层', () => {
  it('不支持 SpeechRecognition 时禁用按钮并给中文提示，打字输入与提交完全正常', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<SpeechInput remaining={60} onSubmit={onSubmit} onSkip={() => undefined} />);

    const btn = screen.getByRole('button', { name: '语音输入' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toContain('不支持语音输入');

    await user.type(screen.getByLabelText('你的发言'), '不支持麦克风照常打字');
    await user.click(screen.getByRole('button', { name: '发言' }));
    expect(onSubmit).toHaveBeenCalledWith('不支持麦克风照常打字');
  });

  it('全部浏览器错误码映射为通俗中文（无裸英文码），报错后保留草稿并可继续打字提交，aborted 不误报', async () => {
    const rawErrors = [
      'not-allowed',
      'service-not-allowed',
      'no-speech',
      'audio-capture',
      'network',
    ];
    for (const raw of rawErrors) {
      const mapped = mapRecognitionError(raw);
      expect(mapped.message.length).toBeGreaterThan(6);
      expect(mapped.message).not.toContain(raw);
    }
    expect(mapRecognitionError('aborted')).toEqual({ code: 'aborted', message: '' });

    // 通过 browserSpeechEngine 端到端验证：not-allowed、start() 抛错与 aborted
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

    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const engine = browserSpeechEngine({
      webkitSpeechRecognition: FakeBrowserRecognition as never,
    });
    expect(engine.isSupported()).toBe(true);

    render(
      <SpeechInput
        remaining={60}
        onSubmit={onSubmit}
        onSkip={() => undefined}
        voiceEngine={engine}
      />,
    );

    const box = screen.getByLabelText('你的发言') as HTMLTextAreaElement;
    await user.type(box, '已有草稿');

    // 1) 麦克风权限被拒 → 展示中文提示，不含 not-allowed，保留已有草稿，按钮恢复
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    act(() => {
      instances.at(-1)?.onerror?.({ error: 'not-allowed' });
    });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('麦克风权限被拒绝');
    expect(alert.textContent).not.toContain('not-allowed');
    expect(box.value).toBe('已有草稿');
    expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();

    // 2) aborted → 静默收尾，不展示 alert
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    act(() => {
      instances.at(-1)?.onerror?.({ error: 'aborted' });
    });
    expect(screen.queryByRole('alert')).toBeNull();

    // 3) start() 同步抛错 → 不崩溃，给出中文提示，且仍可继续打字并提交
    shouldThrowStart = true;
    await user.click(screen.getByRole('button', { name: '语音输入' }));
    expect(screen.getByRole('alert').textContent).toContain('无法启动麦克风录音');
    expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();

    await user.type(box, '，继续手打提交');
    await user.click(screen.getByRole('button', { name: '发言' }));
    expect(onSubmit).toHaveBeenCalledWith('已有草稿，继续手打提交');
  });

  it('AC-6 静态架构锁：全部 UI 组件不直接访问 SpeechRecognition，识别逻辑收口在 speech-input.ts', () => {
    const uiFiles = [
      'src/client/components/SpeechInput.tsx',
      'src/client/components/NightAction.tsx',
      'src/client/components/PostmortemTurn.tsx',
      'src/client/components/PostmortemStages.tsx',
      'src/client/components/VoiceInputButton.tsx',
      'src/client/use-voice-input.ts',
    ];
    for (const file of uiFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} 不得直接耦合原生 SpeechRecognition`).not.toMatch(
        /webkitSpeechRecognition|\bSpeechRecognition\b/,
      );
    }
  });
});
