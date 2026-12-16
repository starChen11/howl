import { describe, expect, it } from 'vitest';

import { PERSONAS } from '@engine/personas';
import { VOICE_PROFILES, voiceProfileForPersona } from '@server/voice/profiles';
import { voiceDirection } from '@server/voice/direction';

describe('RFC-027 · 内置声线档案', () => {
  it('12 个人格各有唯一且非空的声线，人格映射稳定', () => {
    expect(VOICE_PROFILES).toHaveLength(PERSONAS.length);
    const ids = PERSONAS.map((persona) => voiceProfileForPersona(persona.id).id);
    expect(new Set(ids).size).toBe(new Set(PERSONAS.map((persona) => persona.id)).size);
    for (const persona of PERSONAS) {
      const profile = voiceProfileForPersona(persona.id);
      expect(profile.id).toBeTruthy();
      expect(profile.description.length).toBeGreaterThan(8);
      expect(voiceProfileForPersona(persona.id)).toBe(profile);
    }
  });
});

describe('RFC-027 · 人格 + 语境 → 演绎指令', () => {
  it('同一人格在遗言/夜聊/普通发言得到不同的演绎指令', () => {
    const day = voiceDirection({ personaId: 'plain', phase: 'DAY_SPEECH' });
    const lastWords = voiceDirection({ personaId: 'plain', phase: 'DAY_LAST_WORDS' });
    const night = voiceDirection({ personaId: 'plain', phase: 'NIGHT_WOLF_CHAT' });
    expect(new Set([day, lastWords, night]).size).toBe(3);
    expect(lastWords).toContain('遗言');
    expect(night).toContain('压低声音');
  });

  it('结构化 claim 的查杀与指认会改变演绎，同一阶段也可区分', () => {
    const plain = voiceDirection({ personaId: 'careful', phase: 'DAY_SPEECH' });
    const accused = voiceDirection({
      personaId: 'careful',
      phase: 'DAY_SPEECH',
      claim: {
        role: 'seer',
        checks: [{ target: 3, result: 'wolf' }],
        accuses: [{ target: 3, as: 'wolf' }],
      },
    });
    expect(accused).not.toBe(plain);
    expect(accused).toContain('查杀');
    expect(accused).toContain('指认');
  });

  it('被查杀反驳与对跳有独立语境指令', () => {
    const defend = voiceDirection({
      personaId: 'careful',
      phase: 'DAY_SPEECH',
      speakerSeat: 2,
      otherClaims: [{ seat: 3, claim: { role: 'seer', checks: [{ target: 2, result: 'wolf' }] } }],
    });
    expect(defend).toContain('被查杀后的反驳');

    const duel = voiceDirection({
      personaId: 'careful',
      phase: 'DAY_SPEECH',
      speakerSeat: 2,
      claim: { role: 'seer' },
      otherClaims: [{ seat: 3, claim: { role: 'seer' } }],
    });
    expect(duel).toContain('对跳');

    const sheriffFinal = voiceDirection({
      personaId: 'careful',
      phase: 'DAY_SHERIFF_FINAL_SPEECH',
    });
    expect(sheriffFinal).toContain('归票');
  });
});
