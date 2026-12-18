import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

import { buildApp } from '@server/app';
import { GAME_EVENT_TYPES } from '@shared/events';

import { collectTypeScriptFiles, findFilesContaining } from '../helpers/source-scan';
import { REPO_ROOT, readManifest, voiceGameState } from '../helpers/voice-pack';

const PACK_MARKERS = ['vpack-', 'voice-pack', 'HOWL_VOICE_PACK_DIR', 'voicePack'];

function transcripts(): string[] {
  return readManifest().entries.map((entry) => entry.transcript.trim());
}

describe('RFC-029 AC6 / AC11 · 声线包不进 shared / client / AI / prompt', () => {
  it('src/shared 与 src/client 没有 vpack / voicePack / HOWL_VOICE_PACK_DIR 标记', () => {
    for (const dir of ['src/shared', 'src/client']) {
      const files = collectTypeScriptFiles(dir);
      for (const marker of PACK_MARKERS) {
        expect(findFilesContaining(files, marker), `${dir} ← ${marker}`).toEqual([]);
      }
    }
  });

  it('AI 决策、LLM prompt、projection / truth / replay / shared 没有包标记或转写文本', () => {
    const guardedDirs = [
      'src/server/ai',
      'src/server/llm',
      'src/server/project',
      'src/server/view',
      'src/server/replay',
      'src/shared',
    ];
    const needles = [...PACK_MARKERS, ...transcripts()];
    for (const dir of guardedDirs) {
      const files = collectTypeScriptFiles(dir);
      for (const needle of needles) {
        expect(findFilesContaining(files, needle), `${dir} ← ${needle.slice(0, 16)}`).toEqual([]);
      }
    }
  });

  it('client 源码没有上传控件 / file input / consent / vref / voice-profiles', () => {
    const client = collectTypeScriptFiles('src/client');
    for (const marker of [
      'voice-profiles',
      'voiceProfiles',
      'vref-',
      'consent',
      'type="file"',
      "type='file'",
    ]) {
      expect(findFilesContaining(client, marker), `src/client ← ${marker}`).toEqual([]);
    }
  });

  it('服务端没有 consent / vref- / data/voice-profiles 的上传档案分支', () => {
    const server = collectTypeScriptFiles('src/server');
    for (const marker of [
      'voice-profiles',
      'voiceProfiles',
      'vref-',
      'consent',
      'data/voice-profiles',
    ]) {
      expect(findFilesContaining(server, marker), `src/server ← ${marker}`).toEqual([]);
    }
  });

  it('事件类型与 GameState / 快照中都没有新增声线字段；状态序列化不含 vpack', () => {
    expect(GAME_EVENT_TYPES).toHaveLength(39);
    expect(GAME_EVENT_TYPES.some((type) => type.includes('VOICE'))).toBe(false);
    const state = voiceGameState('game-isolation');
    const snapshot = JSON.stringify(state);
    expect(snapshot).not.toContain('vpack-');
    expect(snapshot).not.toContain('voicePack');
    expect(snapshot).not.toContain('voice-pack');
    for (const entry of readManifest().entries) {
      expect(snapshot).not.toContain(entry.transcript);
    }
    // 账号/事件投影与 LLM 上下文的代码目录（上面已扫）不引用声线包；这里锁事件类型。
    expect(new Set(GAME_EVENT_TYPES).size).toBe(GAME_EVENT_TYPES.length);
  });

  it('运行时（Node + sidecar）没有 ASR / 离线导入调用', () => {
    const runtimeSources = [
      ...collectTypeScriptFiles('src'),
      ...readdirSync(join(REPO_ROOT, 'services/voice'), { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() &&
            entry.name.endsWith('.py') &&
            entry.name !== 'prepare_voice_pack.py' &&
            entry.name !== 'transcribe_voice.py',
        )
        .map((entry) => {
          const absolutePath = join(REPO_ROOT, 'services/voice', entry.name);
          return {
            relativePath: relative(REPO_ROOT, absolutePath),
            absolutePath,
            source: readFileSync(absolutePath, 'utf8'),
          };
        }),
    ];
    for (const needle of ['whisper', 'Whisper', 'prepare_voice_pack', 'transcribe_voice']) {
      expect(findFilesContaining(runtimeSources, needle), `runtime ← ${needle}`).toEqual([]);
    }
    // 离线导入脚本本身不能把 ASR 拉起在服务端运行时里；它只由人工离线执行。
    const importer = readFileSync(join(REPO_ROOT, 'services/voice/prepare_voice_pack.py'), 'utf8');
    expect(importer).not.toContain('--in-place');
    expect(importer).not.toContain('--transcript');
  });
});

describe('RFC-029 AC11 / AC12 · 无静态包路由、无上传/档案端点', () => {
  it('GET /voice-pack/... 404；app.printRoutes 没有 voice-pack / voice-profiles / upload / references', async () => {
    const app = buildApp();
    await app.ready();
    for (const url of [
      '/voice-pack/manifest.json',
      '/voice-pack/wav/vpack-01.wav',
      '/api/voice-profiles',
      '/api/voice-profiles/upload',
      '/api/voice/references',
    ]) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(404);
    }
    const routes = app.printRoutes();
    for (const marker of ['voice-pack', 'voice-profiles', 'vref-', '/references', 'upload']) {
      expect(routes).not.toContain(marker);
    }
    // 合成路由仍存在（不是把整条语音路径也屏蔽了）。
    expect(routes).toContain('voice (POST)');
    // 新增 /voice/postmortem 后 printRoutes 会把 voice 分支展开成树（不再以 / 开头
    // 的单行显示）；这里匹配节点名，避免依赖打印树的缩进/前缀形态（RFC-031）。
    expect(routes).toMatch(/\bsynthesize \(POST\)/);
    expect(routes).toMatch(/\bpostmortem \(POST\)/);
  });

  it('服务端没有注册 voice-pack 静态目录', () => {
    const serverEntry = readFileSync(join(REPO_ROOT, 'src/server/index.ts'), 'utf8');
    expect(serverEntry).not.toContain('voice-pack');
    const appSources = collectTypeScriptFiles('src/server');
    expect(findFilesContaining(appSources, "'/voice-pack")).toEqual([]);
    expect(findFilesContaining(appSources, '"/voice-pack')).toEqual([]);
  });
});
