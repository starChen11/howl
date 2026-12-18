import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  VOICE_PACK_IDS,
  deterministicVoiceOrder,
  loadVoicePack,
  voiceAssignmentsForGame,
  voiceIdForSeatInGame,
  type VoicePack,
} from '@server/voice/voice-pack';
import { SEED_TTS_MAPPED_VOICE_IDS } from '@server/voice/volc-tts';

import { VOICE_PACK_DIR, swappedIdentityState, voiceGameState } from '../helpers/voice-pack';

function realPack(): VoicePack {
  const loaded = loadVoicePack(VOICE_PACK_DIR);
  if (!loaded.ok) throw new Error(`real voice pack invalid: ${loaded.reason}`);
  return loaded.pack;
}

function signature(assignments: ReturnType<typeof voiceAssignmentsForGame>): string {
  return assignments.map((item) => `${item.seat}:${item.voiceId}`).join(',');
}

const pack = realPack();

describe('RFC-029 AC5 · 每局 10 抽 8 不重复、同局固定、下一局可换', () => {
  it('多个 gameId × 座位布局：8 个 AI 席位各得 1 条互异 vpack，且都在 10 条云端池内', () => {
    const patterns = new Set<string>();
    for (let index = 0; index < 60; index += 1) {
      const state = voiceGameState(`game-selection-${index}`);
      const aiSeats = state.seats
        .filter((seat) => seat.isPlayer === false)
        .map((seat) => seat.seat)
        .sort((a, b) => a - b);
      const assignments = voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS);
      expect(assignments.map((item) => item.seat)).toEqual(aiSeats);
      expect(assignments).toHaveLength(8);
      expect(new Set(assignments.map((item) => item.voiceId)).size).toBe(8);
      for (const item of assignments)
        expect(SEED_TTS_MAPPED_VOICE_IDS as readonly string[]).toContain(item.voiceId);
      patterns.add(signature(assignments));
    }
    // gameId 每次新对局都是新的 randomUUID；不同局可以抽到不同组合（不要求必换）。
    expect(patterns.size).toBeGreaterThan(1);
  });

  it('同一 gameId 重复调用、克隆重建、换 seed 都得到同一映射', () => {
    const state = voiceGameState('game-stable');
    const first = voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS);
    expect(voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(first);
    expect(voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(first);
    expect(
      voiceAssignmentsForGame(pack, JSON.parse(JSON.stringify(state)), SEED_TTS_MAPPED_VOICE_IDS),
    ).toEqual(first);

    const reseeded = { ...state, seed: 987654, rng: { __rng: 42 } };
    expect(voiceAssignmentsForGame(pack, reseeded, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(first);
  });

  it('同一 gameId 下对调身份分配 / 人格映射 / 存活，抽样完全不变', () => {
    const original = voiceGameState('game-identity-swap');
    const swapped = swappedIdentityState('game-identity-swap');
    expect(voiceAssignmentsForGame(pack, swapped, SEED_TTS_MAPPED_VOICE_IDS)).toEqual(
      voiceAssignmentsForGame(pack, original, SEED_TTS_MAPPED_VOICE_IDS),
    );

    const minimal = voiceAssignmentsForGame(
      pack,
      {
        gameId: 'game-identity-swap',
        seats: original.seats.map((seat) => ({ seat: seat.seat, isPlayer: seat.isPlayer })),
      },
      SEED_TTS_MAPPED_VOICE_IDS,
    );
    expect(minimal).toEqual(voiceAssignmentsForGame(pack, original, SEED_TTS_MAPPED_VOICE_IDS));
  });

  it('deterministicVoiceOrder 是给定 20 条池的全排列且同 gameId 稳定', () => {
    const order = deterministicVoiceOrder('game-order', VOICE_PACK_IDS);
    expect(order).toHaveLength(20);
    expect(new Set(order).size).toBe(20);
    expect([...order].sort()).toEqual([...VOICE_PACK_IDS].sort());
    expect(deterministicVoiceOrder('game-order', VOICE_PACK_IDS)).toEqual(order);
  });

  it('voiceIdForSeatInGame 对 8 个 AI 席位返回本局抽样值；玩家 / 非法席位没有', () => {
    const state = voiceGameState('game-lookup');
    const assignments = voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS);
    for (const item of assignments) {
      expect(voiceIdForSeatInGame(pack, state, item.seat, SEED_TTS_MAPPED_VOICE_IDS)).toBe(
        item.voiceId,
      );
    }
    expect(voiceIdForSeatInGame(pack, state, 1, SEED_TTS_MAPPED_VOICE_IDS)).toBeUndefined();
    expect(voiceIdForSeatInGame(pack, state, 99, SEED_TTS_MAPPED_VOICE_IDS)).toBeUndefined();
  });
});

describe('RFC-029 AC6 · 抽样是只读纯函数，不读隐藏信息', () => {
  it('调用前后 GameState 完全不变，键集没有新增 voicePack / vpack 字段', () => {
    const state = voiceGameState('game-pure');
    const before = JSON.stringify(state);
    const keysBefore = Object.keys(state).sort();
    voiceAssignmentsForGame(pack, state, SEED_TTS_MAPPED_VOICE_IDS);
    voiceIdForSeatInGame(pack, state, 2, SEED_TTS_MAPPED_VOICE_IDS);
    expect(JSON.stringify(state)).toBe(before);
    expect(Object.keys(state).sort()).toEqual(keysBefore);
    expect(keysBefore).toEqual(['day', 'gameId', 'mode', 'phase', 'rng', 'seats', 'seed', 'seq']);
    expect(before).not.toContain('vpack-');
  });

  it('抽样模块源码不引用身份、人格、存活、阶段、种子或夜间信息', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../../src/server/voice/voice-pack.ts', import.meta.url)),
      'utf8',
    );
    expect(source).not.toContain('Math.random(');
    expect(source).not.toMatch(/\.(role|personaId|alive|phase|day|seed|night)\b/);
    expect(source).not.toContain('AI_THOUGHT');
  });
});
