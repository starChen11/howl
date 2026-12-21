import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { VOICE_PACK_SOURCE_FILES, VOICE_PACK_IDS } from '@server/voice/voice-pack';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const IMPORTER = join(REPO_ROOT, 'services/voice/prepare_voice_pack.py');
const FAKE_ASR = join(REPO_ROOT, 'tests/meta/fixtures/voice_pack_fake_asr.py');
const SAMPLE_RATE = 16000;
const SOURCE_FILES = VOICE_PACK_SOURCE_FILES;
const SOURCE_NAMES = Object.fromEntries(
  Object.entries(SOURCE_FILES).map(([id, path]) => [id, path.split('/').pop() ?? '']),
) as Record<string, string>;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function pythonPrefix(): string[] {
  const configured = (process.env.HOWL_PYTHON ?? '').trim();
  if (configured !== '') return [configured];
  return process.platform === 'win32' ? ['py', '-3'] : ['python3'];
}

function runCommand(
  command: string,
  args: string[],
  options: { env?: Record<string, string | undefined>; cwd?: string } = {},
): { code: number; stdout: string; stderr: string } {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: { ...process.env, ...options.env },
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (result.error !== undefined) throw result.error;
  return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

function runImporter(
  root: string,
  extraArgs: string[] = [],
  env: Record<string, string | undefined> = {},
): { code: number; stdout: string; stderr: string } {
  const py = pythonPrefix();
  const args = [IMPORTER, '--repo-root', root, ...extraArgs];
  return runCommand(py[0] ?? 'python3', [...py.slice(1), ...args], { env });
}

function withFakeAsr(): string[] {
  return [...pythonPrefix(), FAKE_ASR].flatMap((part) => [`--asr-command=${part}`]);
}

interface WavOptions {
  durationMs: number;
  /** 这些 [startMs, endMs) 区间写入全 0 采样，其余写满幅方波。 */
  silences?: Array<[number, number]>;
}

function wavBytes({ durationMs, silences = [] }: WavOptions): Buffer {
  const frames = Math.round((durationMs * SAMPLE_RATE) / 1000);
  const pcm = Buffer.alloc(frames * 2);
  for (let frame = 0; frame < frames; frame += 1) {
    const ms = (frame * 1000) / SAMPLE_RATE;
    const silent = silences.some(([start, end]) => ms >= start && ms < end);
    pcm.writeInt16LE(silent ? 0 : frame % 2 === 0 ? 12000 : -12000, frame * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function makeRoot(
  overrides: Record<string, WavOptions> = {},
  options: { skip?: string[]; extraFiles?: string[] } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'howl-voice-pack-import-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const audio = join(root, 'audio');
  mkdirSync(audio);
  for (const id of VOICE_PACK_IDS) {
    const name = SOURCE_NAMES[id] ?? '';
    if ((options.skip ?? []).includes(name)) continue;
    const settings =
      overrides[id] ?? ({ durationMs: id === 'vpack-20' ? 3560 : 5200 } satisfies WavOptions);
    writeFileSync(join(audio, name), wavBytes(settings));
  }
  for (const extra of options.extraFiles ?? []) writeFileSync(join(audio, extra), 'extra');
  return root;
}

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function manifestOf(root: string): {
  schemaVersion: number;
  packId: string;
  wavFormat: { sampleRate: number; channels: number; bitsPerSample: number };
  entries: Array<
    Record<string, unknown> & {
      id: string;
      durationMs: number;
      transcript: string;
      wavFile: string;
      wavSha256: string;
      clipStartMs: number;
      clipEndMs: number;
      padEndMs: number;
      sourceDurationMs: number;
    }
  >;
} {
  return JSON.parse(readFileSync(join(root, 'voice-pack', 'manifest.json'), 'utf8'));
}

function readAsrLog(path: string): Array<{ path: string; durationMs: number; sha256: string }> {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { path: string; durationMs: number; sha256: string });
}

function leftOverStaging(root: string): string[] {
  return readdirSync(root).filter(
    (name) => name.includes('voice-pack-tmp') || name.includes('voice-pack.old'),
  );
}

function convertWithFfmpeg(source: string, target: string, extra: string[]): void {
  const result = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', source, ...extra, target], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`);
}

function convertFixtureContainer(root: string, id: string, container: 'mp3' | 'm4a'): void {
  const name = SOURCE_NAMES[id] ?? '';
  const path = join(root, 'audio', name);
  const temporary = `${path}.orig.wav`;
  writeFileSync(temporary, wavBytes({ durationMs: 5200 }));
  const codec =
    container === 'mp3'
      ? ['-codec:a', 'libmp3lame', '-b:a', '48k']
      : ['-codec:a', 'aac', '-b:a', '48k'];
  // 输出路径保持正确扩展名让 ffmpeg 选容器，再改名回 .mp3 名（内容嗅探才是被测行为）。
  const encoded = `${path}.encoded.${container}`;
  convertWithFfmpeg(temporary, encoded, codec);
  rmSync(path);
  renameSync(encoded, path);
  rmSync(temporary);
}

describe('RFC-029 AC1–AC3 · 离线导入器', () => {
  it('在没有既有 manifest 的临时仓库成功生成同构 20 条包；ASR 读最终 WAV；源与无关文件不改', () => {
    const root = makeRoot({
      // 31s 源：静音边界 1000–2000 与 30000–31000，自动选出中段 28000ms。
      'vpack-02': {
        durationMs: 31000,
        silences: [
          [1000, 2000],
          [30000, 31000],
        ],
      },
    });
    const unrelatedDir = join(root, 'services', 'voice', 'old-data');
    mkdirSync(unrelatedDir, { recursive: true });
    writeFileSync(join(unrelatedDir, 'sentinel.txt'), 'do not touch');
    const beforeSource = Object.fromEntries(
      VOICE_PACK_IDS.map((id) => [id, sha(join(root, 'audio', SOURCE_NAMES[id] ?? ''))]),
    );
    const logPath = join(root, 'asr-log.jsonl');

    const result = runImporter(root, withFakeAsr(), {
      HOWL_FAKE_ASR_LOG: logPath,
      HOWL_FAKE_ASR_MODE: 'normal',
      // 模拟中文 Windows 默认管道编码，替身仍须按导入器约定输出 UTF-8。
      PYTHONIOENCODING: 'gbk',
    });
    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);

    const manifest = manifestOf(root);
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.packId).toBe('builtin-20');
    expect(manifest.wavFormat).toEqual({ sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    expect(manifest.entries).toHaveLength(20);
    expect(manifest.entries.map((entry) => entry.id)).toEqual([...VOICE_PACK_IDS]);

    for (const entry of manifest.entries) {
      expect(entry.sourceDurationMs).toBeGreaterThan(0);
      expect(entry.durationMs).toBe(entry.clipEndMs - entry.clipStartMs + entry.padEndMs);
      expect(entry.durationMs).toBeGreaterThanOrEqual(5000);
      expect(entry.durationMs).toBeLessThanOrEqual(30000);
      expect(entry.wavFile).toBe(`wav/${entry.id}.wav`);
      const wav = readFileSync(join(root, 'voice-pack', entry.wavFile));
      expect(createHash('sha256').update(wav).digest('hex')).toBe(entry.wavSha256);
      expect(wav.readUInt32LE(24)).toBe(16000);
      expect(wav.readUInt16LE(22)).toBe(1);
      expect(wav.readUInt16LE(34)).toBe(16);
      expect(entry.transcript).toBe(`café 转写 ${entry.durationMs}`);
    }

    const long = manifest.entries.find((entry) => entry.id === 'vpack-02');
    expect(long).toMatchObject({
      sourceDurationMs: 31000,
      clipStartMs: 2000,
      clipEndMs: 30000,
      padEndMs: 0,
      durationMs: 28000,
    });
    const padded = manifest.entries.find((entry) => entry.id === 'vpack-20');
    expect(padded).toMatchObject({
      clipStartMs: 0,
      clipEndMs: 3560,
      padEndMs: 1440,
      durationMs: 5000,
    });

    // fake ASR 看到的必须正是 manifest 写出的最终 WAV（含 >30s 截取后的 28000ms 与 vpack-20 的 5000ms）。
    const log = readAsrLog(logPath);
    expect(log).toHaveLength(20);
    log.forEach((entry, index) => {
      const expected = manifest.entries[index];
      expect(expected).toBeDefined();
      if (expected === undefined) return;
      expect(entry.path).toBe(`${expected.id}.wav`);
      expect(entry.sha256).toBe(expected.wavSha256);
      expect(entry.durationMs).toBe(expected.durationMs);
    });

    for (const id of VOICE_PACK_IDS) {
      expect(sha(join(root, 'audio', SOURCE_NAMES[id] ?? ''))).toBe(beforeSource[id]);
    }
    expect(readFileSync(join(unrelatedDir, 'sentinel.txt'), 'utf8')).toBe('do not touch');
    expect(readdirSync(unrelatedDir)).toEqual(['sentinel.txt']);
    expect(leftOverStaging(root)).toEqual([]);
    expect(existsSync(join(root, 'reference-lookup.py'))).toBe(false);
  });

  it('来源容器按内容识别：把 .mp3 名下的内容换成 wav / mp3 / m4a 均能导入', () => {
    const root = makeRoot();
    convertFixtureContainer(root, 'vpack-03', 'm4a');
    convertFixtureContainer(root, 'vpack-04', 'mp3');
    // 其余仍是 WAV 内容、.mp3 文件名；三种容器同时存在。
    const result = runImporter(root, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    const manifest = manifestOf(root);
    expect(manifest.entries).toHaveLength(20);
    // mp3/m4a 解码后的实际时长可能因编码 padding 与 5200 略有出入，但都必须合法。
    for (const id of ['vpack-03', 'vpack-04']) {
      const entry = manifest.entries.find((candidate) => candidate.id === id);
      expect(entry).toBeDefined();
      expect(entry?.durationMs).toBeGreaterThanOrEqual(5000);
      expect(entry?.durationMs).toBeLessThanOrEqual(30000);
    }
  });

  it('导入结果 <5000ms（4.999s）或 >30000ms 且无可选窗口（30.001s）→ exit≠0，无 manifest', () => {
    const tooShort = makeRoot({ 'vpack-01': { durationMs: 4999 } });
    const shortRun = runImporter(tooShort, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(shortRun.code).not.toBe(0);
    expect(shortRun.stderr).toContain('vpack-01');
    expect(existsSync(join(tooShort, 'voice-pack', 'manifest.json'))).toBe(false);
    expect(leftOverStaging(tooShort)).toEqual([]);

    // 30.001s、无静音边界：选不出 5–30s 的窗口，不能悄悄截到半秒。
    const tooLong = makeRoot({ 'vpack-01': { durationMs: 30001 } });
    const longRun = runImporter(tooLong, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(longRun.code).not.toBe(0);
    expect(longRun.stderr).toContain('vpack-01');
    expect(existsSync(join(tooLong, 'voice-pack', 'manifest.json'))).toBe(false);
    expect(leftOverStaging(tooLong)).toEqual([]);
  });

  it('ASR 空 / 失败 → exit≠0、无可用半成品 manifest；已有 manifest 不被覆盖', () => {
    const root = makeRoot();
    const empty = runImporter(root, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'empty' });
    expect(empty.code).not.toBe(0);
    expect(empty.stderr).toContain('ASR');
    expect(existsSync(join(root, 'voice-pack', 'manifest.json'))).toBe(false);
    expect(leftOverStaging(root)).toEqual([]);

    const failing = runImporter(root, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'fail' });
    expect(failing.code).not.toBe(0);
    expect(existsSync(join(root, 'voice-pack', 'manifest.json'))).toBe(false);
    expect(leftOverStaging(root)).toEqual([]);

    const ok = runImporter(root, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(ok.code, `${ok.stdout}\n${ok.stderr}`).toBe(0);
    const manifestPath = join(root, 'voice-pack', 'manifest.json');
    const before = readFileSync(manifestPath);
    const rerunFail = runImporter(root, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'fail' });
    expect(rerunFail.code).not.toBe(0);
    expect(readFileSync(manifestPath).equals(before)).toBe(true);
    expect(leftOverStaging(root)).toEqual([]);
  });

  it('缺文件 / 多文件 / 不支持的容器 → exit≠0，并指出哪一条', () => {
    const missing = makeRoot({}, { skip: ['girl7-shuilai.mp3'] });
    const missingRun = runImporter(missing, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(missingRun.code).not.toBe(0);
    expect(missingRun.stderr).toContain('girl7-shuilai.mp3');

    const extra = makeRoot({}, { extraFiles: ['extra-recording.mp3'] });
    const extraRun = runImporter(extra, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(extraRun.code).not.toBe(0);
    expect(extraRun.stderr).toContain('extra-recording.mp3');

    const flac = makeRoot();
    const name = SOURCE_NAMES['vpack-05'] ?? '';
    const flacPath = join(flac, 'audio', name);
    const tempWav = `${flacPath}.tmp.wav`;
    const encodedFlac = `${flacPath}.tmp.flac`;
    writeFileSync(tempWav, wavBytes({ durationMs: 5200 }));
    convertWithFfmpeg(tempWav, encodedFlac, ['-codec:a', 'flac']);
    rmSync(flacPath);
    renameSync(encodedFlac, flacPath);
    rmSync(tempWav);
    const flacRun = runImporter(flac, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(flacRun.code).not.toBe(0);
    expect(flacRun.stderr).toContain(name);
  });

  it('已有 manifest 固化的坐标会被重做沿用（不再自动重新选段）', () => {
    const root = makeRoot();
    const ok = runImporter(root, withFakeAsr(), { HOWL_FAKE_ASR_MODE: 'normal' });
    expect(ok.code, `${ok.stdout}\n${ok.stderr}`).toBe(0);
    const manifestPath = join(root, 'voice-pack', 'manifest.json');
    const manifest = manifestOf(root);
    const first = manifest.entries[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    first.clipStartMs = 100;
    first.clipEndMs = 5100;
    first.durationMs = 5000;
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    const logPath = join(root, 'asr-log-2.jsonl');
    const rerun = runImporter(root, withFakeAsr(), {
      HOWL_FAKE_ASR_MODE: 'normal',
      HOWL_FAKE_ASR_LOG: logPath,
    });
    expect(rerun.code, `${rerun.stdout}\n${rerun.stderr}`).toBe(0);
    const next = manifestOf(root).entries[0];
    expect(next).toMatchObject({ clipStartMs: 100, clipEndMs: 5100, durationMs: 5000 });
    const log = readAsrLog(logPath);
    expect(log[0]?.durationMs).toBe(5000);
    expect(log[0]?.sha256).toBe(next?.wavSha256);
  });

  it('CLI 只有离线导入入口：没有 --in-place，也没有人工 transcript 参数', () => {
    const py = pythonPrefix();
    const help = runCommand(py[0] ?? 'python3', [...py.slice(1), IMPORTER, '--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).not.toContain('--in-place');
    expect(help.stdout).not.toContain('--transcript');
    expect(help.stdout).toContain('--asr-command');
  });
});
