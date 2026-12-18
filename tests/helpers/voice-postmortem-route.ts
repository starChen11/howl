import { expect, vi } from 'vitest';

import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';
import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { scriptedAgent } from '@server/ai/agent';
import { GameRegistry, type GameRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { loadVoicePack, type VoicePack } from '@server/voice/voice-pack';

import { PERSONA_BY_SEAT, VOICE_PACK_DIR, voiceGameState } from './voice-pack';
import { TEST_VOLC_TTS_VOICE_IDS } from './voice-seed-env';

/**
 * RFC-031 · 赛后拷问的云端克隆声线端点。
 *
 * 全部用真实 buildApp + 真实 voice-pack 的确定性抽样；只有 fetch 是假的（返回最小
 * Seed TTS JSONL）。不发真网络、不读真实 key。
 */

export const loadedPack = loadVoicePack(VOICE_PACK_DIR);
if (!loadedPack.ok) throw new Error(`real voice pack invalid: ${loadedPack.reason}`);
export const realPack: VoicePack = loadedPack.pack;

export const TEST_KEY = 'postmortem-test-key-NOT-A-REAL-KEY';
export const FALLBACK_SINGLE = 'S_FALLBACK_SINGLE';
export const AUDIO_BYTES = [7, 8, 9] as const;

export async function harness() {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const registry = new GameRegistry(store);
  const channels = new ChannelRegistry(bus);
  const loop = new GameLoop({ registry, channels, makeDecider: () => scriptedAgent });
  const app = buildApp({ store, bus, channels, loop });
  await app.ready();
  return { app, store };
}

export function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers['set-cookie'];
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0] ?? '';
}

export async function createGame(
  app: Awaited<ReturnType<typeof buildApp>>,
  playerSeat = 1,
): Promise<{ gameId: string; cookie: string }> {
  const created = await app.inject({
    method: 'POST',
    url: '/api/games',
    payload: { mode: 'slaughter-side', seed: 1, playerSeat, aiMode: 'scripted' },
  });
  expect(created.statusCode).toBe(201);
  return { gameId: created.json<{ gameId: string }>().gameId, cookie: cookieOf(created) };
}

/** 与真实对局一致：玩家席没有 persona，8 个 AI 各有 persona。 */
export function stateFor(gameId: string, playerSeat: number) {
  const state = voiceGameState(gameId);
  state.seats = state.seats.map((seat) => ({
    seat: seat.seat,
    role: seat.role,
    alive: seat.alive,
    isPlayer: seat.seat === playerSeat,
    ...(seat.seat === playerSeat ? {} : { personaId: PERSONA_BY_SEAT[seat.seat - 1] ?? 'plain' }),
  }));
  return state;
}

export interface FinishedFixture {
  state: ReturnType<typeof stateFor>;
  snapshot: ReplaySnapshot;
  record: GameRecord;
}

export async function finishGame(
  store: InMemoryMetaStore,
  gameId: string,
  options: { playerSeat?: number; omitSnapshotPlayerSeat?: boolean; releaseEvents?: boolean } = {},
): Promise<FinishedFixture> {
  const playerSeat = options.playerSeat ?? 1;
  const record = await store.get<GameRecord>(`game:${gameId}`);
  if (record === undefined) throw new Error('记录丢失');
  const state = stateFor(gameId, playerSeat);
  const snapshot = buildReplaySnapshot(state, [], {
    gameId,
    seed: record.seed,
    finishedAt: 1_000,
    ...(options.omitSnapshotPlayerSeat === true ? {} : { playerSeat }),
  });
  const finished: GameRecord = {
    ...record,
    status: 'finished',
    snapshot,
    ...(options.releaseEvents === true ? { events: [] } : {}),
  };
  await store.set(`game:${gameId}`, finished);
  return { state, snapshot, record: finished };
}

export interface CapturedCall {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

export function enableCloud(): void {
  vi.stubEnv('HOWL_TTS_PROVIDER', 'volc');
  vi.stubEnv('HOWL_TTS_ENABLED', '1');
  vi.stubEnv('VOLC_TTS_API_KEY', TEST_KEY);
  vi.stubEnv('VOLC_TTS_VOICE_IDS', TEST_VOLC_TTS_VOICE_IDS);
  vi.stubEnv('VOLC_TTS_VOICE_ID', FALLBACK_SINGLE);
}

export function cloudResponse(bytes: readonly number[] = AUDIO_BYTES): Response {
  const lines = [
    JSON.stringify({ event: 'ready', session_id: 'postmortem-test' }),
    JSON.stringify({ event: 'audio', audio: Buffer.from(bytes).toString('base64') }),
    JSON.stringify({ event: 'final', is_final: true }),
  ].join('\n');
  return new Response(`${lines}\n`, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

export function stubCloudFetch(calls: CapturedCall[]): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return cloudResponse();
    }),
  );
}

export function seedIdFromUrl(url: string): string {
  const matched = /\/text-to-speech\/([^/]+)\/streaming$/.exec(url)?.[1];
  return decodeURIComponent(matched ?? '');
}

export function postVoice(
  app: Awaited<ReturnType<typeof buildApp>>,
  gameId: string,
  cookie: string | undefined,
  payload: unknown,
) {
  return app.inject({
    method: 'POST',
    url: `/api/games/${gameId}/voice/postmortem`,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload: payload as Record<string, unknown>,
  });
}

export function snapshotSeatView(
  gameId: string,
  snapshot: ReplaySnapshot,
  recordPlayerSeat: number,
) {
  const playerSeat = snapshot.playerSeat ?? recordPlayerSeat;
  return {
    gameId,
    seats: snapshot.seats.map((seat) => ({
      seat: seat.seat as SeatId,
      isPlayer: seat.seat === playerSeat,
    })),
  };
}
