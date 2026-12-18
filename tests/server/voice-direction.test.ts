import { describe, expect, it } from 'vitest';

import { voiceDirection } from '@server/voice/direction';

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

  it('警长归票阶段有独立语境指令', () => {
    const sheriffFinal = voiceDirection({
      personaId: 'careful',
      phase: 'DAY_SHERIFF_FINAL_SPEECH',
    });
    expect(sheriffFinal).toContain('归票');
  });
});
