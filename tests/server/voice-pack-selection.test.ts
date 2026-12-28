import { describe, expect, it } from 'vitest';

import { assignCharacters } from '@client/characters/roster';
import { SEAT_IDS } from '@shared/domain';
import { characterLine } from '@server/voice/line';
import { resolveSeedTtsVoiceId, seedTtsRequestBody } from '@server/voice/volc-tts';
import { voiceSynthesisRequest } from '@server/voice/request';
import { TEST_SEED_VOICE_MAP, TEST_VOLC_TTS_VOICE_IDS } from '../helpers/voice-seed-env';
import { speechEvent, swappedIdentityState, voiceGameState } from '../helpers/voice-pack';

describe('日语合录定稿与正式游戏', () => {
  it('九名角色与最后一轮合录的音色、音高、语速、起音和基础演绎完全一致', async () => {
    const source = '../../scripts/voice-audition/ensemble.mjs';
    const { ENSEMBLE, TURNS, ensembleRequests } = await import(source);
    const clips = [...ensembleRequests([TEST_SEED_VOICE_MAP['vpack-01']], false)].filter(
      (take) => take.language === 'ja',
    );
    const env = { VOLC_TTS_VOICE_IDS: TEST_VOLC_TTS_VOICE_IDS };
    const characters = assignCharacters(42);
    const seen = new Set<string>();
    for (const seat of SEAT_IDS) {
      const { name, id } = characters[seat];
      const actor = ENSEMBLE.findIndex((item: { name: string }) => item.name === name);
      const turn = TURNS.findIndex(([n]: [number]) => n === actor + 1);
      expect(turn).toBeGreaterThanOrEqual(0);
      const clip = clips[turn];
      const [, zh, ja, cue] = TURNS[turn];
      const line = characterLine(42, seat, zh, 'DAY_SPEECH');
      expect(line.voiceId).toBe(id);
      expect(resolveSeedTtsVoiceId(id, env)).toBe(clip.voiceId);
      seen.add(clip.voiceId);
      const body = seedTtsRequestBody({ ...line, text: ja }, env);
      expect(body).toMatchObject({
        language_code: 'ja',
        text: clip.text,
        voice_settings: { pitch: clip.pitch, speed: clip.speed },
      });
      expect(line.instruction.startsWith(clip.instruction.slice(0, -cue.length))).toBe(true);
    }
    expect(seen.size).toBe(9);
  });

  it('跨种子按立绘匹配，同局八人互异，互换隐藏身份、人格或存活状态没有影响', () => {
    for (let seed = 0; seed < 24; seed++) {
      const characters = assignCharacters(seed);
      const ids = new Set();
      for (const seat of SEAT_IDS.slice(1)) {
        const record = { playerSeat: 1 as const, events: [speechEvent(1, seat, '我先过。')] };
        const result = voiceSynthesisRequest(record, { ...voiceGameState(), seed }, 1);
        expect(result).toEqual(
          voiceSynthesisRequest(record, { ...swappedIdentityState(), seed }, 1),
        );
        expect(result.ok && result.request.voiceId).toBe(characters[seat].id);
        ids.add(result.ok && result.request.voiceId);
      }
      expect(ids.size).toBe(8);
    }
  });

  it.each([
    ['DAY_SPEECH', '好啦，先听你的。', '闲聊'],
    ['DAY_SPEECH', '怎么又改口了？', '质疑'],
    ['DAY_SPEECH', '我不是狼，别投我！', '辩解'],
    ['DAY_SPEECH', '昨晚我验了3号，查杀。', '报查杀'],
    ['DAY_LAST_WORDS', '接下来拜托你们。', '遗言'],
    ['NIGHT_WOLF_CHAT', '今晚刀他', '夜聊'],
    ['DAY_SHERIFF_FINAL_SPEECH', '今天投3号。', '归票'],
  ])('%s %s 只改变演绎', (phase, text, cue) => {
    const line = characterLine(1, 2, text, phase);
    expect(line.voiceId).toBe(assignCharacters(1)[2].id);
    expect(line.instruction).toContain(cue);
  });
});
