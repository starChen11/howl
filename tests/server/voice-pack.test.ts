import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  VOICE_PACK_IDS,
  VOICE_PACK_SOURCE_FILES,
  loadVoicePack,
  readWavInfo,
  voicePackDirFromEnv,
} from '@server/voice/voice-pack';

import {
  REPO_ROOT,
  VOICE_PACK_DIR,
  copyVoicePack,
  readManifest,
  writeManifest,
  type Manifest,
  type ManifestEntry,
} from '../helpers/voice-pack';

function entryAt(manifest: Manifest, index: number): ManifestEntry {
  const entry = manifest.entries[index];
  if (entry === undefined) throw new Error(`manifest entry ${index} missing`);
  return entry;
}

/** RFC-029 §3.1 于 2026-12-17 ffprobe 实测的源时长。 */
const SOURCE_DURATION_MS: Record<string, number> = {
  'vpack-01': 16400,
  'vpack-02': 34240,
  'vpack-03': 25180,
  'vpack-04': 26020,
  'vpack-05': 56540,
  'vpack-06': 19080,
  'vpack-07': 21720,
  'vpack-08': 43560,
  'vpack-09': 27640,
  'vpack-10': 26800,
  'vpack-11': 23360,
  'vpack-12': 22380,
  'vpack-13': 42120,
  'vpack-14': 30440,
  'vpack-15': 53820,
  'vpack-16': 33460,
  'vpack-17': 34560,
  'vpack-18': 34780,
  'vpack-19': 33760,
  'vpack-20': 3560,
};

const LONG_SOURCE_IDS = [
  'vpack-02',
  'vpack-05',
  'vpack-08',
  'vpack-13',
  'vpack-14',
  'vpack-15',
  'vpack-16',
  'vpack-17',
  'vpack-18',
  'vpack-19',
];

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function tempCopy(): string {
  const copy = copyVoicePack();
  cleanups.push(copy.cleanup);
  return copy.dir;
}

function gitLsFiles(pathspec: string): string[] {
  return execFileSync('git', ['ls-files', pathspec], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .sort();
}

describe('RFC-029 AC1 · 内置声线包生成物与来源', () => {
  it('manifest 恰好 20 条、id 固定、字段齐全且与 §3.1 源文件一一对应', () => {
    const manifest = readManifest();
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.packId).toBe('builtin-20');
    expect(manifest.wavFormat).toEqual({ sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    expect(manifest.entries).toHaveLength(20);
    expect(manifest.entries.map((entry) => entry.id)).toEqual([...VOICE_PACK_IDS]);
    expect(new Set(manifest.entries.map((entry) => entry.id)).size).toBe(20);

    for (const entry of manifest.entries) {
      expect(entry.sourceFile).toBe(
        VOICE_PACK_SOURCE_FILES[entry.id as keyof typeof VOICE_PACK_SOURCE_FILES],
      );
      expect(existsSync(join(REPO_ROOT, entry.sourceFile))).toBe(true);
      expect(entry.wavFile).toBe(`wav/${entry.id}.wav`);
      expect(entry.wavSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.transcript.trim().length).toBeGreaterThan(0);
      expect(Array.from(entry.transcript.trim()).length).toBeLessThanOrEqual(500);
    }
    expect(loadVoicePack(VOICE_PACK_DIR)).toMatchObject({ ok: true });
  });

  it('20 个 WAV 的字节哈希 = manifest、格式为 16kHz/mono/PCM16', () => {
    const manifest = readManifest();
    for (const entry of manifest.entries) {
      const bytes = readFileSync(join(VOICE_PACK_DIR, entry.wavFile));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.wavSha256);
      const info = readWavInfo(bytes);
      expect(info).not.toBeNull();
      if (info === null) continue;
      expect(info.audioFormat).toBe(1);
      expect(info.sampleRate).toBe(16000);
      expect(info.channels).toBe(1);
      expect(info.bitsPerSample).toBe(16);
      const wavDurationMs = (info.dataBytes * 1000) / (info.sampleRate * info.channels * 2);
      expect(wavDurationMs).toBeCloseTo(entry.durationMs, 6);
    }
  });

  it('audio/ 20 条源文件与 voice-pack/ 21 个生成物都已 git 跟踪', () => {
    expect(gitLsFiles('audio')).toEqual(
      Object.values(VOICE_PACK_SOURCE_FILES)
        .map((path) => path)
        .sort(),
    );
    const trackedPack = gitLsFiles('voice-pack');
    expect(trackedPack).toHaveLength(21);
    expect(trackedPack).toContain('voice-pack/manifest.json');
    expect(trackedPack).toContain('voice-pack/wav/vpack-20.wav');
    // 生成物必须真的存在（git ls-files 会列出被删除但仍跟踪的路径）。
    for (const path of trackedPack) expect(existsSync(join(REPO_ROOT, path))).toBe(true);
  });
});

describe('RFC-029 AC2 · 时长、截取、补静音与不变速', () => {
  it('durationMs = (clipEndMs − clipStartMs) + padEndMs ∈ [5000, 30000]', () => {
    const manifest = readManifest();
    for (const entry of manifest.entries) {
      expect(entry.sourceDurationMs).toBe(SOURCE_DURATION_MS[entry.id]);
      expect(entry.clipStartMs).toBeGreaterThanOrEqual(0);
      expect(entry.clipStartMs).toBeLessThan(entry.clipEndMs);
      expect(entry.clipEndMs).toBeLessThanOrEqual(entry.sourceDurationMs);
      expect(entry.durationMs).toBe(entry.clipEndMs - entry.clipStartMs + entry.padEndMs);
      expect(entry.durationMs).toBeGreaterThanOrEqual(5000);
      expect(entry.durationMs).toBeLessThanOrEqual(30000);
      expect(entry.padEndMs).toBe(entry.id === 'vpack-20' ? 1440 : 0);
    }
  });

  it('10 条 >30s 的源被截到 ≤30000ms；其余 ≤30s 的全段使用', () => {
    const manifest = readManifest();
    const longEntries = manifest.entries.filter((entry) => entry.sourceDurationMs > 30000);
    expect(longEntries.map((entry) => entry.id)).toEqual(LONG_SOURCE_IDS);
    for (const entry of longEntries) {
      expect(entry.clipEndMs - entry.clipStartMs).toBeLessThanOrEqual(30000);
      expect(entry.clipEndMs - entry.clipStartMs).toBeGreaterThanOrEqual(5000);
      expect(entry.padEndMs).toBe(0);
    }
    for (const entry of manifest.entries) {
      if (entry.sourceDurationMs > 30000 || entry.id === 'vpack-20') continue;
      expect(entry.clipStartMs).toBe(0);
      expect(entry.clipEndMs).toBe(entry.sourceDurationMs);
      expect(entry.padEndMs).toBe(0);
    }
  });

  it('vpack-20 保留 0–3560ms 全段并补 1440ms 尾部静音 = 5000ms', () => {
    const entry = readManifest().entries.find((candidate) => candidate.id === 'vpack-20');
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    expect(entry).toMatchObject({
      sourceDurationMs: 3560,
      clipStartMs: 0,
      clipEndMs: 3560,
      padEndMs: 1440,
      durationMs: 5000,
    });
    // 尾部静音必须是真实的零采样：与源解码切片同一帧数，最后 1440ms 全 0。
    const bytes = readFileSync(join(VOICE_PACK_DIR, entry.wavFile));
    const info = readWavInfo(bytes);
    expect(info).not.toBeNull();
    if (info === null) return;
    const dataStart = bytes.indexOf(Buffer.from('data'));
    const pcm = bytes.subarray(dataStart + 8, dataStart + 8 + info.dataBytes);
    const padBytes = 1440 * 16 * 2;
    expect(pcm.subarray(pcm.length - padBytes).every((byte) => byte === 0)).toBe(true);
    expect(pcm.length).toBe(5000 * 16 * 2);
  });
});

describe('RFC-029 AC4 · manifest 校验：任一条不合法就整包不可用', () => {
  it('合法真实包加载后恰好 20 条且顺序固定', () => {
    const loaded = loadVoicePack(VOICE_PACK_DIR);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.pack.entries.map((entry) => entry.id)).toEqual([...VOICE_PACK_IDS]);
    expect(loaded.pack.entries).toHaveLength(20);
  });

  const rejectCases: Array<{ name: string; mutate: (dir: string, manifest: Manifest) => void }> = [
    { name: '少一条', mutate: (_dir, manifest) => manifest.entries.pop() },
    {
      name: '多一条',
      mutate: (_dir, manifest) => manifest.entries.push({ ...entryAt(manifest, 0) }),
    },
    {
      name: 'id 不合法',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 1).id = 'vpack-21';
      },
    },
    {
      name: 'id 顺序被换',
      mutate: (_dir, manifest) => {
        const first = entryAt(manifest, 0);
        manifest.entries[0] = entryAt(manifest, 1);
        manifest.entries[1] = first;
      },
    },
    {
      name: 'sourceFile 错配',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 0).sourceFile = 'audio/girl2-zuda.mp3';
      },
    },
    {
      name: 'durationMs 越界',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 0).durationMs = 30001;
      },
    },
    {
      name: 'durationMs 与坐标不等',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 0).durationMs += 1;
      },
    },
    {
      name: 'clip 越界',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 0).clipEndMs = entryAt(manifest, 0).sourceDurationMs + 1;
      },
    },
    {
      name: 'padEndMs 不合法',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 0).padEndMs = 1440;
      },
    },
    {
      name: 'transcript 为空',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 2).transcript = '   ';
      },
    },
    {
      name: 'transcript 超长',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 2).transcript = '字'.repeat(501);
      },
    },
    {
      name: 'wavFile 路径非法',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 3).wavFile = '../wav/vpack-04.wav';
      },
    },
    {
      name: 'wavSha256 格式非法',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 4).wavSha256 = 'not-a-sha';
      },
    },
    {
      name: 'wavSha256 与文件不一致',
      mutate: (_dir, manifest) => {
        entryAt(manifest, 4).wavSha256 = '0'.repeat(64);
      },
    },
    {
      name: '缺 WAV 文件',
      mutate: (dir, manifest) => {
        rmSync(join(dir, entryAt(manifest, 5).wavFile));
      },
    },
    {
      name: 'wavFormat 不是 16k/mono/16-bit',
      mutate: (_dir, manifest) => {
        manifest.wavFormat = { sampleRate: 44100, channels: 1, bitsPerSample: 16 };
      },
    },
    {
      name: 'schemaVersion 不是 1',
      mutate: (_dir, manifest) => {
        manifest.schemaVersion = 2;
      },
    },
    {
      name: 'packId 不是 builtin-20',
      mutate: (_dir, manifest) => {
        manifest.packId = 'other';
      },
    },
    {
      name: 'WAV 时长与 durationMs 不一致',
      mutate: (_dir, manifest) => {
        // 同时改坐标让公式成立，只有真实 WAV 样本数能证明不一致。
        entryAt(manifest, 0).clipEndMs = 15000;
        entryAt(manifest, 0).durationMs = 15000;
      },
    },
    {
      name: 'WAV 不是 16kHz PCM16（同时重算 sha 让它过哈希）',
      mutate: (dir, manifest) => {
        const wavPath = join(dir, entryAt(manifest, 6).wavFile);
        const bytes = readFileSync(wavPath);
        bytes.writeUInt32LE(44100, 24);
        writeFileSync(wavPath, bytes);
        entryAt(manifest, 6).wavSha256 = createHash('sha256').update(bytes).digest('hex');
      },
    },
  ];

  for (const testCase of rejectCases) {
    it(`${testCase.name} → 整包不可用`, () => {
      const dir = tempCopy();
      const manifest = readManifest(dir);
      testCase.mutate(dir, manifest);
      writeManifest(dir, manifest);
      const result = loadVoicePack(dir);
      expect(result.ok).toBe(false);
      expect('pack' in result).toBe(false);
      if (!result.ok) {
        // 错误原因会进启动日志：不能带转写、完整 manifest 或绝对路径。
        expect(result.reason).not.toContain(dir);
        for (const entry of readManifest(VOICE_PACK_DIR).entries) {
          expect(result.reason).not.toContain(entry.transcript);
        }
      }
    });
  }

  it('manifest 缺失或不是 JSON → 不可用（不抛异常）', () => {
    const dir = tempCopy();
    writeFileSync(join(dir, 'manifest.json'), '{ definitely not json');
    expect(loadVoicePack(dir).ok).toBe(false);
    rmSync(join(dir, 'manifest.json'));
    expect(loadVoicePack(dir).ok).toBe(false);
  });

  it('voicePackDirFromEnv：默认 cwd/voice-pack，可由 HOWL_VOICE_PACK_DIR 覆盖', () => {
    expect(voicePackDirFromEnv({})).toBe(join(process.cwd(), 'voice-pack'));
    expect(voicePackDirFromEnv({ HOWL_VOICE_PACK_DIR: '  /tmp/pack  ' })).toBe('/tmp/pack');
  });
});
