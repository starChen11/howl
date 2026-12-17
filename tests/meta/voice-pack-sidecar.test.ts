import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { copyVoicePack, readManifest } from '../helpers/voice-pack';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PROBE = join(REPO_ROOT, 'tests/meta/fixtures/voice_pack_sidecar_probe.py');
const PYTORCH_PYTHON = join(REPO_ROOT, 'services/voice/.venv/bin/python');
const MLX_PYTHON = join(REPO_ROOT, 'services/voice/.venv-mlx/bin/python');
const BACKENDS = [
  { name: 'server', module: join(REPO_ROOT, 'services/voice/server.py'), python: PYTORCH_PYTHON },
  { name: 'mlx', module: join(REPO_ROOT, 'services/voice/mlx_server.py'), python: MLX_PYTHON },
] as const;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface RefResult {
  ok: boolean;
  status?: number;
  path?: string | null;
  sha256?: string;
  text?: string | null;
}

interface SynthResult {
  voiceId: string;
  status?: number;
  mediaType?: string;
  startsWithRiff?: boolean;
  refPath?: string;
  refSha256?: string;
  instruction?: string;
  error?: string;
}

interface ProbeResult {
  backend: string;
  refs: Record<string, RefResult>;
  synthesized: SynthResult[];
  bodyFields: string[];
  routes: string[];
  refsCache: { sameIdLoads?: number; twoIdsLoads?: number };
  extraRejected: boolean;
}

const INVALID_IDS = [
  '',
  'vpack-00',
  'vpack-21',
  'vpack-1',
  'vpack-01/../vpack-02',
  'vpack-01\\vpack-02',
  '../vpack-01',
  '/etc/passwd',
  'voice-',
  'voice-../x',
  'vref-00000000-0000-4000-8000-000000000000',
  'foo',
  'vpack-01.wav',
  'vpack-01/',
] as const;

function runProbe(
  backend: (typeof BACKENDS)[number],
  ids: string[],
  env: Record<string, string>,
): ProbeResult {
  if (!existsSync(backend.python)) {
    throw new Error(`缺少 ${backend.python}；按 services/voice/README.md 建 .venv / .venv-mlx`);
  }
  const result = spawnSync(backend.python, [PROBE, backend.name, backend.module], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    env: {
      ...process.env,
      ...env,
      HOWL_PROBE_IDS: JSON.stringify(ids),
    },
  });
  if (result.status !== 0) {
    throw new Error(
      `${backend.name} sidecar probe failed (${result.status}): ${result.stderr}\n${result.stdout}`,
    );
  }
  const line = result.stdout
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .pop();
  if (line === undefined) throw new Error('sidecar probe 没有输出');
  return JSON.parse(line) as ProbeResult;
}

function makeSidecarDirs(): { packDir: string; refDir: string } {
  const pack = copyVoicePack();
  cleanups.push(pack.cleanup);
  // vpack-20 的白名单仍合法，但故意缺文件 → 404。
  rmSync(join(pack.dir, 'wav/vpack-20.wav'));
  const refDir = mkdtempSync(join(tmpdir(), 'howl-sidecar-refs-'));
  cleanups.push(() => rmSync(refDir, { recursive: true, force: true }));
  writeFileSync(join(refDir, 'voice-careful.wav'), 'legacy wav bytes');
  writeFileSync(join(refDir, 'voice-careful.txt'), 'legacy prompt text');
  writeFileSync(join(refDir, 'voice-blunt.wav'), 'legacy wav bytes without txt');
  return { packDir: pack.dir, refDir };
}

function probeAll(backend: (typeof BACKENDS)[number], dirs: { packDir: string; refDir: string }) {
  const ids = [
    'vpack-01',
    'vpack-02',
    'vpack-20',
    'voice-careful',
    'voice-blunt',
    'voice-sharp',
    ...INVALID_IDS,
  ];
  return {
    ids,
    result: runProbe(backend, ids, {
      HOWL_VOICE_PACK_DIR: dirs.packDir,
      HOWL_TTS_REFERENCE_DIR: dirs.refDir,
    }),
  };
}

describe('RFC-029 AC9 · sidecar 参考文件寻址（两个后端同规则）', () => {
  for (const backend of BACKENDS) {
    it(`${backend.name}: vpack-NN 只解析 $HOWL_VOICE_PACK_DIR/wav/<id>.wav；非法 id 400；白名单缺文件 404；voice-* 旧路径不变`, () => {
      const dirs = makeSidecarDirs();
      const manifest = readManifest();
      const { result } = probeAll(backend, dirs);

      for (const id of ['vpack-01', 'vpack-02']) {
        expect(result.refs[id]?.ok, `${backend.name} ${id}`).toBe(true);
        expect(result.refs[id]?.path).toBe(join(dirs.packDir, 'wav', `${id}.wav`));
        const expected = manifest.entries.find((entry) => entry.id === id);
        expect(result.refs[id]?.sha256).toBe(expected?.wavSha256);
      }
      // 白名单内但文件缺失 → 404。
      expect(result.refs['vpack-20']).toMatchObject({ ok: false, status: 404 });

      // 旧 voice-* 仍读 HOWL_TTS_REFERENCE_DIR 的 .wav + .txt。
      expect(result.refs['voice-careful']?.ok).toBe(true);
      expect(result.refs['voice-careful']?.path).toBe(join(dirs.refDir, 'voice-careful.wav'));
      if (backend.name === 'server') {
        expect(result.refs['voice-careful']?.text).toBe('legacy prompt text');
      }
      expect(result.refs['voice-blunt']).toMatchObject({ ok: false, status: 404 });
      expect(result.refs['voice-sharp']).toMatchObject({ ok: false, status: 404 });

      for (const id of INVALID_IDS) {
        expect(result.refs[id], `${backend.name} invalid ${JSON.stringify(id)}`).toMatchObject({
          ok: false,
          status: 400,
        });
      }
    });

    it(`${backend.name}: 没有 /references 路由，/synthesize 体只有 {text,voiceId,instruction} 且拒绝 transcript`, () => {
      const dirs = makeSidecarDirs();
      const { result } = probeAll(backend, dirs);
      expect(result.bodyFields).toEqual(['instruction', 'text', 'voiceId']);
      expect(result.extraRejected).toBe(true);
      expect(result.routes).toContain('/synthesize');
      expect(result.routes.some((path) => path.includes('references'))).toBe(false);
      expect(result.routes.some((path) => path.includes('voice-profiles'))).toBe(false);
    });
  }

  it('mlx 的 _refs 按 voiceId 复用 load_audio 结果', () => {
    const dirs = makeSidecarDirs();
    const { result } = probeAll(BACKENDS[1], dirs);
    expect(result.refsCache).toEqual({ sameIdLoads: 1, twoIdsLoads: 2 });
  });
});

describe('RFC-029 AC10 · 交给模型的参考音频来自包的 WAV（不是旧 12 条或默认参考）', () => {
  for (const backend of BACKENDS) {
    it(`${backend.name}: fake model 捕获的 ref_audio = voice-pack/wav/<voiceId>.wav，字节 SHA 与 manifest 一致，两个 vpack 不同`, () => {
      const dirs = makeSidecarDirs();
      const manifest = readManifest();
      const { result } = probeAll(backend, dirs);
      const byId = new Map(result.synthesized.map((item) => [item.voiceId, item]));
      const first = byId.get('vpack-01');
      const second = byId.get('vpack-02');
      expect(first).toBeDefined();
      expect(second).toBeDefined();
      if (first === undefined || second === undefined) return;

      expect(first.status).toBe(200);
      expect(first.mediaType).toBe('audio/wav');
      expect(first.startsWithRiff).toBe(true);
      expect(first.refPath).toBe(join(dirs.packDir, 'wav', 'vpack-01.wav'));
      expect(second.refPath).toBe(join(dirs.packDir, 'wav', 'vpack-02.wav'));
      expect(first.refPath).not.toBe(second.refPath);

      expect(first.refSha256).toBe(
        manifest.entries.find((entry) => entry.id === 'vpack-01')?.wavSha256,
      );
      expect(second.refSha256).toBe(
        manifest.entries.find((entry) => entry.id === 'vpack-02')?.wavSha256,
      );
      expect(first.refSha256).not.toBe(second.refSha256);
      expect(first.refPath).not.toContain('references');
      expect(first.refPath).not.toContain('voice-' + 'careful');
      // instruction 仍是 instruct 模式传入的 voiceDirection 文本，不是 transcript。
      expect(String(first.instruction)).toContain('测试演绎指令');
      expect(String(first.instruction)).not.toContain('转写');
    });
  }
});
