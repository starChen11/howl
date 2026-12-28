import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { collectTypeScriptFiles, findFilesContaining } from '../helpers/source-scan';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/**
 * RFC-027 AC-6 / CR-028：声线档案、reference 音频和 TTS 配置不得进入事件流、
 * LLM prompt 或 client build；本地 TTS 的代码、环境变量与脚本必须全部消失。
 */
describe('RFC-027 · 语音资料隔离', () => {
  it('shared 事件和投影不含声线档案或 TTS 配置', () => {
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

  it('client 源码没有 TTS 地址或密钥变量', () => {
    const client = collectTypeScriptFiles('src/client');
    expect(findFilesContaining(client, 'HOWL_TTS')).toEqual([]);
    expect(findFilesContaining(client, '8765')).toEqual([]);
    expect(findFilesContaining(client, 'VOLC_TTS')).toEqual([]);
    expect(findFilesContaining(client, 'voice.cn-beijing.volces.com')).toEqual([]);
  });
});

describe('CR-028 · 本地 TTS 已删除，云端是唯一引擎', () => {
  it('services/voice 只保留离线声线包工具与 README；本地 sidecar 与模型产物全部不存在', () => {
    const root = join(REPO_ROOT, 'services/voice');
    for (const name of [
      'server.py',
      'mlx_server.py',
      'requirements.txt',
      'requirements-mlx.txt',
      'download_model.py',
      'prepare_references.py',
      'reference_lookup.py',
      '.venv',
      '.venv-mlx',
      'CosyVoice',
      'models',
      'references',
      '__pycache__',
    ]) {
      expect(existsSync(join(root, name)), name).toBe(false);
    }
    expect(existsSync(join(root, 'prepare_voice_pack.py'))).toBe(true);
    expect(existsSync(join(root, 'transcribe_voice.py'))).toBe(true);
  });

  it('src 不认识已删除的本地 TTS 环境变量、provider 分支或单声线兜底', () => {
    const server = collectTypeScriptFiles('src');
    for (const legacy of [
      'HOWL_TTS_PROVIDER',
      'HOWL_TTS_URL',
      'HOWL_TTS_ENABLED',
      'synthesizeLocalVoice',
      'resolveTtsProvider',
      'voiceProfileForPersona',
    ]) {
      expect(findFilesContaining(server, legacy), legacy).toEqual([]);
    }
    // 精确匹配旧的单声线兜底变量（不要误伤合法的 VOLC_TTS_VOICE_IDS 列表）。
    expect(
      server
        .filter((file) => /\bVOLC_TTS_VOICE_ID\b/.test(file.source))
        .map((file) => file.relativePath),
    ).toEqual([]);
    // 只有浏览器在本地把已返回的 MP3 做停顿和响度处理，服务端仍只合成 MP3。
    expect(findFilesContaining(server, 'audio/wav')).toEqual(['client/voice-audio.ts']);
  });

  it('package.json 不含本地 voice:* 脚本；sidecar meta 测试已删除', () => {
    const packageJson = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    for (const name of ['voice:sidecar', 'voice:sidecar:pytorch', 'voice:references']) {
      expect(packageJson.scripts?.[name]).toBeUndefined();
    }
    expect(existsSync(join(REPO_ROOT, 'tests/meta/voice-pack-sidecar.test.ts'))).toBe(false);
    expect(existsSync(join(REPO_ROOT, 'tests/meta/fixtures/voice_pack_sidecar_probe.py'))).toBe(
      false,
    );
    expect(readFileSync(join(REPO_ROOT, 'tests/e2e/voice-tts.spec.ts'), 'utf8')).not.toContain(
      'services/voice/references',
    );
  });
});
