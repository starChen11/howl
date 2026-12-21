import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { EventEnvelope } from '@shared/events';
import type { GameState, Role, SeatId } from '@shared/domain';

import { stateWithRoles, FIXTURE_ROLES } from '../fixtures/states';
import { copyFixture } from './copy-fixture';

export const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const VOICE_PACK_DIR = join(REPO_ROOT, 'voice-pack');

export interface ManifestEntry {
  id: string;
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

export interface Manifest {
  schemaVersion: number;
  packId: string;
  wavFormat: { sampleRate: number; channels: number; bitsPerSample: number };
  entries: ManifestEntry[];
}

export function readManifest(dir: string = VOICE_PACK_DIR): Manifest {
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
}

export function writeManifest(dir: string, manifest: Manifest): void {
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

/** 每个测试自己拿一份真实的 voice-pack 临时副本，绝不改仓库资源。 */
export function copyVoicePack(): { dir: string; cleanup: () => void } {
  const parent = mkdtempSync(join(tmpdir(), 'howl-voice-pack-test-'));
  const dir = join(parent, 'voice-pack');
  const cleanup = () => rmSync(parent, { recursive: true, force: true });
  try {
    copyFixture(VOICE_PACK_DIR, dir);
    return { dir, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export const PERSONA_BY_SEAT: readonly string[] = [
  'blunt',
  'careful',
  'smirk',
  'plain',
  'pushy',
  'doubtful',
  'calm',
  'quiet',
  'chatty',
];

/** 9 人、1 号玩家、8 个 AI；给每个 AI 配上合法 persona（voiceDirection 需要）。 */
export function voiceGameState(gameId = 'game-voice-pack'): GameState {
  const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
  state.gameId = gameId;
  state.phase = 'DAY_SPEECH';
  state.seats = state.seats.map((seat, index) => ({
    ...seat,
    personaId: PERSONA_BY_SEAT[index] ?? 'plain',
  }));
  return state;
}

export function speechEvent(seq: number, seat: SeatId | number, text: string): EventEnvelope {
  return {
    gameId: 'game-voice-pack',
    seq,
    ts: seq,
    type: 'SPEECH',
    visibleTo: 'public',
    payload: { seat, text },
  } as EventEnvelope;
}

export function swappedIdentityState(gameId = 'game-voice-pack'): GameState {
  const state = voiceGameState(gameId);
  const roles: Role[] = [...FIXTURE_ROLES].reverse();
  state.seats = state.seats.map((seat, index) => ({
    ...seat,
    role: roles[index] ?? seat.role,
    personaId: PERSONA_BY_SEAT[8 - index] ?? 'plain',
    alive: index < 5,
  }));
  return state;
}
