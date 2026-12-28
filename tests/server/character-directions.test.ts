import { describe, expect, it } from 'vitest';

import { createInitialState } from '@engine/init';
import { CHARACTERS } from '@shared/characters';
import { project } from '@server/project';
import { DIRECTIONS } from '@server/character';
import { buildSystemPrompt } from '@server/llm/prompts/base';
import { postmortemSystemPrompt } from '@server/llm/prompts/postmortem';
import { DecisionSchema } from '@server/llm/schema';
import { buildReplaySnapshot } from '@server/replay/snapshot';
import { characterLine } from '@server/voice/line';
import { Dialogue } from '@server/voice/dialogue';

describe('固定的角色与每局的打法', () => {
  it('同一位在不同身份和座位时保持中文、日语、受压反应与复盘习惯', () => {
    const styles = new Map<string, Set<string>>();
    for (let seed = 1; seed <= 24; seed++) {
      const gameId = 'cast';
      const state = createInitialState({ gameId, seed, mode: 'slaughter-side', playerSeat: 1 });
      const snapshot = buildReplaySnapshot(state, [], { gameId, seed, finishedAt: 0 });
      for (const actor of state.seats) {
        if (actor.isPlayer) continue;
        const { self } = project({ state, events: [], observer: actor.seat, pending: null });
        const id = self.characterId;
        if (!id) throw new Error('角色缺失');
        const base = buildSystemPrompt({
          characterId: id,
          personaId: self.personaId,
          mode: state.mode,
        });
        const review = postmortemSystemPrompt(snapshot, actor.seat);
        for (const text of [base, review]) {
          expect(text).toContain(CHARACTERS[id].name);
          expect(text).toContain(DIRECTIONS[id].japanese);
          expect(text).toContain('这局的打法倾向');
          expect(text).not.toContain('你的性格设定');
        }
        expect(review).toContain(DIRECTIONS[id].review);
        expect(snapshot.seats.find((s) => s.seat === actor.seat)?.personaLabel).toBe(
          CHARACTERS[id].trait,
        );
        for (const phase of ['DAY_SPEECH', 'POSTMORTEM']) {
          const line = characterLine(seed, actor.seat, '怎么改票了？', phase);
          expect(line.voiceId).toBe(id);
          expect(line.instruction).toContain(DIRECTIONS[id].pressure);
        }
        const set = styles.get(id) ?? new Set<string>();
        set.add(self.personaId ?? '');
        styles.set(id, set);
      }
    }
    expect(styles.size).toBe(9);
    for (const set of styles.values()) expect(set.size).toBeGreaterThan(2);
  });

  it('演绎只跟随同一条合格稿，非法指令不影响行动', () => {
    const decision = {
      action: 'speak',
      speech: '怎么了？',
      speechJa: 'どうしたの？',
      reason: '仅内部可见',
    };
    const invalid = DecisionSchema.parse({
      ...decision,
      delivery: { emotion: '说出身份', intensity: 5 },
    });
    expect(invalid.delivery).toBeUndefined();
    expect(invalid.speech).toBe(decision.speech);
    const lines = new Dialogue();
    const delivery = { emotion: 'curious', intensity: 2 } as const;
    lines.remember('g', 3, 2, decision.speech, decision.speechJa, delivery);
    expect(lines.take('g', 3, 2, decision.speech)).toEqual({ ja: decision.speechJa, delivery });
    expect(lines.take('g', 3, 1, decision.speech)).toBeUndefined();
    lines.remember('g', 4, 2, '我投3号', '4番に入れる。', delivery);
    expect(lines.take('g', 4, 2, '我投3号')).toBeUndefined();
  });
});
