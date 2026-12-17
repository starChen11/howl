import { describe, expect, it } from 'vitest';

import { collectTypeScriptFiles, findFilesContaining } from '../helpers/source-scan';

/**
 * RFC-027 AC-6：声线档案、reference 音频和 sidecar 地址不得进入事件流、
 * LLM prompt 或 client build。
 */
describe('RFC-027 · 语音资料隔离', () => {
  it('shared 事件和投影不含声线档案或 sidecar 配置', () => {
    const shared = collectTypeScriptFiles('src/shared');
    expect(findFilesContaining(shared, 'voiceId')).toEqual([]);
    expect(findFilesContaining(shared, 'voiceProfile')).toEqual([]);
    expect(findFilesContaining(shared, 'HOWL_TTS')).toEqual([]);
    expect(findFilesContaining(shared, 'VOLC_TTS')).toEqual([]);
  });

  it('AI 决策/prompt 代码不读取 voice 模块', () => {
    const ai = collectTypeScriptFiles('src/server/ai');
    expect(findFilesContaining(ai, 'voice')).toEqual([]);
    expect(findFilesContaining(ai, 'HOWL_TTS')).toEqual([]);
  });

  it('client 源码没有 TTS sidecar 地址或密钥变量', () => {
    const client = collectTypeScriptFiles('src/client');
    expect(findFilesContaining(client, 'HOWL_TTS_URL')).toEqual([]);
    expect(findFilesContaining(client, 'HOWL_TTS_TIMEOUT_MS')).toEqual([]);
    expect(findFilesContaining(client, '8765')).toEqual([]);
    expect(findFilesContaining(client, 'VOLC_TTS')).toEqual([]);
    expect(findFilesContaining(client, 'voice.cn-beijing.volces.com')).toEqual([]);
  });
});
