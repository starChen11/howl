import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  UNSUPPORTED_VOICE_MESSAGE,
  browserSpeechEngine,
  mapRecognitionError,
} from '@client/audio/speech-input';

/**
 * RFC-028 AC-5 / AC-6 · 语音识别引擎适配层、错误映射全分支与递归隔离锁。
 */

function collectClientTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectClientTsFiles(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('RFC-028 AC-5 / AC-6 · browserSpeechEngine 与错误映射', () => {
  it('全部已知与未知浏览器错误码映射为通俗中文，不裸露英文错误码；aborted 静默', () => {
    const known = ['not-allowed', 'service-not-allowed', 'no-speech', 'audio-capture', 'network'];
    for (const raw of known) {
      const mapped = mapRecognitionError(raw);
      expect(mapped.code).not.toBe('unknown');
      expect(mapped.message.length).toBeGreaterThan(6);
      expect(mapped.message).not.toContain(raw);
    }
    expect(mapRecognitionError('aborted')).toEqual({ code: 'aborted', message: '' });

    // M21：未知错误码与 undefined 统一映射为 unknown 中文降级提示
    const unknownMapped = mapRecognitionError('weird-vendor-code');
    expect(unknownMapped.code).toBe('unknown');
    expect(unknownMapped.message).toContain('暂时不可用');
    expect(unknownMapped.message).not.toContain('weird-vendor-code');
    expect(mapRecognitionError(undefined).code).toBe('unknown');
  });

  it('不支持时直接调用 start() 回调 unsupported + onEnd 且不抛错；new Ctor() 抛错同理兜底', () => {
    const unsupported = browserSpeechEngine({});
    expect(unsupported.isSupported()).toBe(false);
    const onError = vi.fn();
    const onEnd = vi.fn();
    unsupported.start({}, { onInterim: () => undefined, onFinal: () => undefined, onError, onEnd });
    expect(onError).toHaveBeenCalledWith('unsupported', UNSUPPORTED_VOICE_MESSAGE);
    expect(onEnd).toHaveBeenCalledTimes(1);

    // 构造函数同步抛错
    class ThrowingCtor {
      constructor() {
        throw new Error('blocked');
      }
    }
    const throwingEngine = browserSpeechEngine({ SpeechRecognition: ThrowingCtor as never });
    const err2 = vi.fn();
    const end2 = vi.fn();
    throwingEngine.start(
      {},
      { onInterim: () => undefined, onFinal: () => undefined, onError: err2, onEnd: end2 },
    );
    expect(err2).toHaveBeenCalledWith('start-failed', expect.stringContaining('无法启动麦克风'));
    expect(end2).toHaveBeenCalledTimes(1);
  });

  it('单次混合结果保留最终片段与临时预览；abort() 后迟到 onresult/onend 被严格忽略（M17 / N2）', () => {
    const instances: FakeRec[] = [];
    class FakeRec {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        instances.push(this);
      }
      stop() {}
      abort() {}
    }

    const engine = browserSpeechEngine({ SpeechRecognition: FakeRec as never });
    const onInterim = vi.fn();
    const onFinal = vi.fn();
    const onError = vi.fn();
    const onEnd = vi.fn();

    const session = engine.start({}, { onInterim, onFinal, onError, onEnd });
    const inst = instances.at(-1);
    inst?.onresult?.({
      resultIndex: 0,
      results: [
        { isFinal: true, 0: { transcript: '前半句。' } },
        { isFinal: false, 0: { transcript: '后半句预览' } },
      ],
    });
    expect(onFinal).toHaveBeenCalledWith('前半句。');
    expect(onInterim).toHaveBeenCalledWith('后半句预览');

    // abort() 后即使底层延迟触发 onresult / onend，也不得再调用 onFinal 或重复触发 onEnd
    onFinal.mockClear();
    onInterim.mockClear();
    session.abort();
    expect(onEnd).toHaveBeenCalledTimes(1);

    inst?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: '迟到内容' } }],
    });
    inst?.onend?.();
    expect(onFinal).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);

    // 经适配器回调验证 service-not-allowed / no-speech / audio-capture 路径
    for (const [raw, expectedCode] of [
      ['service-not-allowed', 'permission-denied'],
      ['no-speech', 'no-speech'],
      ['audio-capture', 'audio-capture'],
    ] as const) {
      const errCb = vi.fn();
      const endCb = vi.fn();
      engine.start(
        {},
        { onInterim: () => undefined, onFinal: () => undefined, onError: errCb, onEnd: endCb },
      );
      instances.at(-1)?.onerror?.({ error: raw });
      expect(errCb).toHaveBeenCalledWith(expectedCode, expect.any(String));
      expect(endCb).toHaveBeenCalledTimes(1);
    }
  });

  it('AC-6 递归静态锁（N4）：全 src/client 除 speech-input.ts 外零直接引用 SpeechRecognition', () => {
    const files = collectClientTsFiles('src/client').filter(
      (file) => !file.replaceAll('\\', '/').endsWith('src/client/audio/speech-input.ts'),
    );
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} 不得直接耦合原生 SpeechRecognition`).not.toMatch(
        /webkitSpeechRecognition|\bSpeechRecognition\b/,
      );
    }
  });
});
