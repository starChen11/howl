import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 内置参考声线包的加载与校验。转写、音频与路径只在服务端使用。 */
export const VOICE_PACK_IDS = [
  'vpack-01',
  'vpack-02',
  'vpack-03',
  'vpack-04',
  'vpack-05',
  'vpack-06',
  'vpack-07',
  'vpack-08',
  'vpack-09',
  'vpack-10',
  'vpack-11',
  'vpack-12',
  'vpack-13',
  'vpack-14',
  'vpack-15',
  'vpack-16',
  'vpack-17',
  'vpack-18',
  'vpack-19',
  'vpack-20',
] as const;

export type VoicePackId = (typeof VOICE_PACK_IDS)[number];

export const VOICE_PACK_FORMAT = {
  sampleRate: 16000,
  channels: 1,
  bitsPerSample: 16,
} as const;

/** RFC-029 §3.1：稳定 ID ↔ 入库源文件。loader 用它拒绝错配的 manifest。 */
export const VOICE_PACK_SOURCE_FILES: Readonly<Record<VoicePackId, string>> = {
  'vpack-01': 'audio/girl1-rili.mp3',
  'vpack-02': 'audio/girl2-zuda.mp3',
  'vpack-03': 'audio/girl3-shangtian.mp3',
  'vpack-04': 'audio/girl4-neitian.mp3',
  'vpack-05': 'audio/girl5-zaojian.mp3',
  'vpack-06': 'audio/girl6-dongshan.mp3',
  'vpack-07': 'audio/girl7-shuilai.mp3',
  'vpack-08': 'audio/girl8-zhongqi.mp3',
  'vpack-09': 'audio/girl9-huaze.mp3',
  'vpack-10': 'audio/girl10-maoye.mp3',
  'vpack-11': 'audio/girl11-dinggon.mp3',
  'vpack-12': 'audio/girl12-yugong.mp3',
  'vpack-13': 'audio/girl13-gaoqiao.mp3',
  'vpack-14': 'audio/girl14-tianchun.mp3',
  'vpack-15': 'audio/girl15-xiaocang.mp3',
  'vpack-16': 'audio/girl16-husong.mp3',
  'vpack-17': 'audio/girl17-shuishu.mp3',
  'vpack-18': 'audio/girl18-youmu.mp3',
  'vpack-19': 'audio/girl19-guitou.mp3',
  'vpack-20': 'audio/girl20-chicheng.mp3',
};

export interface VoicePackEntry {
  id: VoicePackId;
  sourceFile: string;
  sourceDurationMs: number;
  clipStartMs: number;
  clipEndMs: number;
  padEndMs: number;
  durationMs: number;
  transcript: string;
  wavFile: string;
  wavSha256: string;
}

export interface VoicePack {
  schemaVersion: 1;
  packId: 'builtin-20';
  wavFormat: { sampleRate: 16000; channels: 1; bitsPerSample: 16 };
  entries: readonly VoicePackEntry[];
}

export type VoicePackLoadResult = { ok: true; pack: VoicePack } | { ok: false; reason: string };

/** 向上找带 package.json 的仓库根；找不到就退回 cwd（默认 `<repo>/voice-pack`）。 */
function defaultVoicePackDir(): string {
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return join(dir, 'voice-pack');
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(process.cwd(), 'voice-pack');
}

/** 读 `HOWL_VOICE_PACK_DIR`；未设置时默认仓库根的 `voice-pack/`（从 cwd 向上找仓库根）。 */
export function voicePackDirFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.HOWL_VOICE_PACK_DIR ?? '').trim();
  return configured === '' ? defaultVoicePackDir() : configured;
}

export function loadVoicePackFromEnv(env: NodeJS.ProcessEnv = process.env): VoicePackLoadResult {
  return loadVoicePack(voicePackDirFromEnv(env));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

interface WavInfo {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
}

/** 读 RIFF/WAVE 头：只接受未压缩 PCM（audioFormat=1）。 */
export function readWavInfo(wav: Uint8Array): WavInfo | null {
  const buf = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength);
  if (
    buf.length < 12 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return null;
  }
  let offset = 12;
  let fmt: Omit<WavInfo, 'dataBytes'> | null = null;
  let dataBytes: number | null = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (body + size > buf.length) return null;
    if (id === 'fmt ') {
      if (size < 16) return null;
      fmt = {
        audioFormat: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataBytes = size;
    }
    offset = body + size + (size % 2);
  }
  if (fmt === null || dataBytes === null) return null;
  return { ...fmt, dataBytes };
}

function failure(reason: string): VoicePackLoadResult {
  return { ok: false, reason };
}

type EntryResult = { ok: true; entry: VoicePackEntry } | { ok: false; reason: string };

function entryFailure(reason: string): EntryResult {
  return { ok: false, reason };
}

function validateEntry(value: unknown, index: number, dir: string): EntryResult {
  if (!isRecord(value)) return entryFailure(`条目 #${index + 1} 不是对象`);
  const id = value.id;
  if (typeof id !== 'string' || id !== VOICE_PACK_IDS[index]) {
    return entryFailure(`第 ${index + 1} 条 id 不是 vpack 白名单中对应的值`);
  }
  if (value.sourceFile !== VOICE_PACK_SOURCE_FILES[id]) {
    return entryFailure(`条目 ${id} 的 sourceFile 与内置来源表不一致`);
  }
  const sourceDurationMs = value.sourceDurationMs;
  if (!isInteger(sourceDurationMs) || sourceDurationMs <= 0) {
    return entryFailure(`条目 ${id} 的 sourceDurationMs 不合法`);
  }
  const clipStartMs = value.clipStartMs;
  const clipEndMs = value.clipEndMs;
  if (
    !isInteger(clipStartMs) ||
    !isInteger(clipEndMs) ||
    clipStartMs < 0 ||
    clipEndMs <= clipStartMs ||
    clipEndMs > sourceDurationMs
  ) {
    return entryFailure(`条目 ${id} 的 clipStartMs / clipEndMs 不合法`);
  }
  const padEndMs = value.padEndMs;
  const expectedPadEnd = id === 'vpack-20' ? 1440 : 0;
  if (!isInteger(padEndMs) || padEndMs !== expectedPadEnd) {
    return entryFailure(`条目 ${id} 的 padEndMs 不合法`);
  }
  const durationMs = value.durationMs;
  if (
    !isInteger(durationMs) ||
    durationMs !== clipEndMs - clipStartMs + padEndMs ||
    durationMs < 5000 ||
    durationMs > 30000
  ) {
    return entryFailure(`条目 ${id} 的 durationMs 不合法`);
  }
  const transcript = value.transcript;
  if (typeof transcript !== 'string') return entryFailure(`条目 ${id} 的 transcript 不合法`);
  const trimmedTranscript = transcript.trim();
  const transcriptLength = Array.from(trimmedTranscript).length;
  if (transcriptLength < 1 || transcriptLength > 500) {
    return entryFailure(`条目 ${id} 的 transcript 为空或超长`);
  }
  const wavFile = value.wavFile;
  if (wavFile !== `wav/${id}.wav`) return entryFailure(`条目 ${id} 的 wavFile 不合法`);
  const wavSha256 = value.wavSha256;
  if (typeof wavSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(wavSha256)) {
    return entryFailure(`条目 ${id} 的 wavSha256 不合法`);
  }

  let wav: Buffer;
  try {
    wav = readFileSync(join(dir, wavFile));
  } catch {
    return entryFailure(`条目 ${id} 的 WAV 缺失或不可读`);
  }
  if (createHash('sha256').update(wav).digest('hex') !== wavSha256) {
    return entryFailure(`条目 ${id} 的 wavSha256 与文件不一致`);
  }
  const info = readWavInfo(wav);
  if (
    info === null ||
    info.audioFormat !== 1 ||
    info.sampleRate !== VOICE_PACK_FORMAT.sampleRate ||
    info.channels !== VOICE_PACK_FORMAT.channels ||
    info.bitsPerSample !== VOICE_PACK_FORMAT.bitsPerSample
  ) {
    return entryFailure(`条目 ${id} 的 WAV 不是 16 kHz / 单声道 / PCM16`);
  }
  const wavDurationMs =
    (info.dataBytes * 1000) / (info.sampleRate * info.channels * (info.bitsPerSample / 8));
  if (Math.abs(wavDurationMs - durationMs) > 0.001) {
    return entryFailure(`条目 ${id} 的 WAV 时长与 durationMs 不一致`);
  }

  return {
    ok: true,
    entry: {
      id,
      sourceFile: value.sourceFile,
      sourceDurationMs,
      clipStartMs,
      clipEndMs,
      padEndMs,
      durationMs,
      transcript,
      wavFile,
      wavSha256,
    },
  };
}

/** 读取并完整校验一个声线包；任何一条不合法都判整包不可用，不挑选子集。 */
export function loadVoicePack(dir: string): VoicePackLoadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return failure('manifest.json 缺失或不可解析');
  }
  if (!isRecord(parsed)) return failure('manifest.json 顶层不是对象');
  if (parsed.schemaVersion !== 1) return failure('manifest.json 的 schemaVersion 必须为 1');
  if (parsed.packId !== 'builtin-20') return failure('manifest.json 的 packId 必须为 builtin-20');
  const format = parsed.wavFormat;
  if (
    !isRecord(format) ||
    format.sampleRate !== VOICE_PACK_FORMAT.sampleRate ||
    format.channels !== VOICE_PACK_FORMAT.channels ||
    format.bitsPerSample !== VOICE_PACK_FORMAT.bitsPerSample
  ) {
    return failure('manifest.json 的 wavFormat 必须为 16 kHz / 单声道 / 16-bit');
  }
  const entries = parsed.entries;
  if (!Array.isArray(entries) || entries.length !== VOICE_PACK_IDS.length) {
    return failure('manifest.json 的 entries 必须是恰好 20 条');
  }

  const checked: VoicePackEntry[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const result = validateEntry(entries[index], index, dir);
    if (!result.ok) return result;
    checked.push(result.entry);
  }
  if (new Set(checked.map((entry) => entry.id)).size !== VOICE_PACK_IDS.length) {
    return failure('manifest.json 的条目 id 不唯一');
  }
  return {
    ok: true,
    pack: {
      schemaVersion: 1,
      packId: 'builtin-20',
      wavFormat: { ...VOICE_PACK_FORMAT },
      entries: checked,
    },
  };
}
