import assert from 'node:assert/strict';
import { describe, it, expect } from 'vitest';
import { CHARACTERS, CHARACTER_IDS } from '@shared/characters';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import { DEFAULT_LLM_CONFIG, studioConfig } from '@server/llm/config';
import { DIRECTIONS } from '@server/character';
import { recordMvp } from '@server/studio/mvp';
import { castLine } from '@server/voice/line';

function fixture() {
  const signal = new AbortController().signal;
  const cast = SEAT_IDS.map((seat) => ({
    seat,
    character: CHARACTER_IDS[seat - 1] ?? assert.fail(),
    roleLabel: seat <= 3 ? '狼人' : '村民',
  }));
  return {
    gameId: 'unit-mvp',
    cast,
    signal,
    context: '好人胜。首夜的行动和最后一轮的投票。判断依据只取已记录的理由。',
    history: SEAT_IDS.map((seat) => ({
      seat,
      target: (seat % 9) + 1,
      question: '提问' + seat,
      answer: '原话' + seat,
    })),
    configFor: (seat: SeatId) =>
      studioConfig(
        { ...DEFAULT_LLM_CONFIG, apiKey: '', model: 'model' + seat },
        { signal, beforeRequest() {} },
      ),
    progress() {},
  };
}

describe('赛后 MVP', () => {
  it('同一份整局复盘交给原席位模型，一人一票。两位并列者各自接话、核验口播并保留角色演绎', async () => {
    const job = fixture();
    const records = new Set<string>(),
      voters: number[] = [],
      speakers: number[] = [];
    const lines = await recordMvp(job, async (config, [system, material], ctx) => {
      const actor = job.cast[ctx.seat - 1];
      assert(actor && material);
      expect(ctx.gameId).toBe(job.gameId);
      expect(ctx.phase).toBe('POSTMORTEM');
      expect(ctx.signal).toBe(job.signal);
      expect(config.model).toBe('model' + ctx.seat);
      expect(system?.content).toContain(CHARACTERS[actor.character].name);
      expect(system?.content).toContain(DIRECTIONS[actor.character].review);
      expect(material.content).toContain(job.context);
      for (const row of job.history) expect(material.content).toContain(row.answer);
      if (ctx.task === 'vote') {
        voters.push(ctx.seat);
        expect(material.content).not.toMatch(/→|最大责任人|投票结果/);
        records.add(material.content.slice(0, material.content.indexOf('现在由')));
        return JSON.stringify({ target: ctx.seat === 9 ? 3 : ctx.seat % 2 === 0 ? 1 : 8 });
      }
      expect(voters).toEqual(SEAT_IDS);
      expect(ctx.task).toBe('speech');
      expect(material.content).toContain('1号、8号并列最高');
      expect(material.content).toContain('得票数为 4');
      speakers.push(ctx.seat);
      return JSON.stringify({
        text: '还好有3号相信我。',
        speechJa: ctx.seat === 1 ? '3番が信じてくれたね。' : '7番ありがとう。',
        delivery: { emotion: 'delighted', intensity: 2 },
      });
    });
    expect(records.size).toBe(1);
    expect(speakers).toEqual([1, 8]);
    const board = lines[0]?.board;
    expect(board?.votes.map((v) => v.seat)).toEqual(SEAT_IDS);
    expect(board?.votes.every((v) => v.halfVotes === 2)).toBe(true);
    expect(lines[0]?.text).toContain('并列本局 MVP');
    expect(lines[1]).toMatchObject({
      kind: 'acceptance',
      seat: 1,
      take: { ja: '3番が信じてくれたね。', delivery: { emotion: 'delighted' } },
    });
    expect(lines[2]).toEqual({ kind: 'acceptance', seat: 8, text: '还好有3号相信我。' });
    for (const line of lines.slice(1)) {
      assert(line.seat);
      const id = job.cast[line.seat - 1]?.character;
      assert(id);
      const cue = castLine(id, line.seat, line.text, 'MVP_SPEECH');
      expect(cue.voiceId).toBe(id);
      expect(cue.instruction).toContain(DIRECTIONS[id].relaxed);
      expect(cue.instruction).toContain('获奖');
    }
  });
  it.each([1, 3, 9])('最高票有 %i 人时全部当选，票数相同时不靠座次决胜', async (count) => {
    const lines = await recordMvp(fixture(), async (_config, _messages, ctx) =>
      ctx.task === 'vote'
        ? JSON.stringify({ target: 1 + (ctx.seat % count) })
        : JSON.stringify({ text: '谢谢大家！' }),
    );
    expect(lines.slice(1).map((l) => l.seat)).toEqual(SEAT_IDS.slice(0, count));
  });
  it.each(['{"target":0}', '{"target":10}', '{"target":1,"other":2}', '1 和 2 号'])(
    '拒绝坏票 %s，不指定默认获奖人',
    async (raw) => {
      await expect(recordMvp(fixture(), async () => raw)).rejects.toThrow();
    },
  );
  it('取消后不再请求余下模型', async () => {
    const ctrl = new AbortController();
    let calls = 0;
    await expect(
      recordMvp({ ...fixture(), signal: ctrl.signal }, async () => {
        calls++;
        ctrl.abort();
        return '{"target":3}';
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
