import { expect, it } from 'vitest';
import { scriptedAgent } from '@server/ai/agent';
import { postmortemFacts } from '@server/llm/prompts/postmortem-evidence';
import { runGame } from '@server/orchestrator';
import { replayCalendar } from '@server/replay/calendar';
import { replayForRead } from '@server/replay/normalize';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import type { ReplaySnapshot } from '@shared/replay';

async function replayWithTimeout(seed: number, phase: string) {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  const { gameId } = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed,
    playerSeat: 1,
    aiMode: 'scripted',
  });
  await runGame({
    registry,
    session,
    input: {
      async read() {
        return { kind: 'skip' };
      },
      close() {},
    },
    output: { emit() {}, async flush() {} },
    maxSteps: 400,
    decide: async (input) =>
      input.phase === phase ? { action: undefined, timedOut: true } : scriptedAgent(input),
  });
  const game = await registry.getGame(gameId);
  if (game?.status !== 'finished') throw new Error('缺少终局');
  const full = replayForRead(game);
  if (!full) throw new Error('缺少完整复盘');
  const calendar = replayCalendar();
  const times = new Map(game.events.map((e) => [e.seq, calendar(e)]));
  await registry.release(gameId);
  const saved = await registry.getGame(gameId);
  if (!saved || saved.events.length) throw new Error('未释放');
  const read = (snapshot: ReplaySnapshot) => {
    const result = replayForRead({ ...saved, snapshot });
    if (!result) throw new Error('缺少归档');
    return result;
  };
  // 旧版把故障显示在写入时的阶段，只保存动作标题，不保存原阶段字段。
  const archive = {
    ...full,
    timeline: full.timeline.map((row) => {
      const fault = row.degradation;
      if (!fault) return row;
      const time = times.get(row.seq);
      if (!time) throw new Error('找不到故障时点');
      const title = fault.action === 'vote' ? '投票' : '操作';
      return {
        seq: row.seq,
        ...time,
        text:
          fault.seat + ' 号' + title + '降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐',
      };
    }),
  };
  return { full, released: replayForRead(saved), old: read(archive), archive, read };
}

it.each([
  ['DAY_SHERIFF_VOTE', 1, '警长票型：', '9 号由系统补票', '首夜遗言开始'],
  ['NIGHT_SEER', 2, '查验 ', '系统默认操作', '对局结束'],
  ['NIGHT_SEER', 6, '查验 ', '系统默认操作', '对局结束'],
] as const)(
  '旧快照 %s 种子 %i 在结算后仍标记最后一次补位',
  async (phase, seed, prefix, note, transition) => {
    const { full, old, archive, read } = await replayWithTimeout(seed, phase);
    const issue = [...archive.timeline]
      .reverse()
      .find((row) => row.text.includes('号') && row.text.includes('降级：'));
    const action = [...archive.timeline].reverse().find((row) => row.text.startsWith(prefix));
    if (!action || !issue) throw new Error('缺少预期操作');
    const between = archive.timeline.filter((row) => row.seq > action.seq && row.seq < issue.seq);
    expect(between.some((row) => row.text.startsWith(transition))).toBe(true);
    expect(old.timeline.find((r) => r.seq === issue.seq)).toMatchObject({ day: action.day, phase });
    const line = (s: ReplaySnapshot) =>
      postmortemFacts(s)
        .split('\n')
        .find((l) => l.includes(' #' + action.seq + ' '));
    expect(line(old)).toContain(note);
    expect(line(old)).toEqual(line(full));
    const gap = read({
      ...archive,
      timeline: archive.timeline.filter((r) => r.seq !== action.seq + 1),
    });
    expect(gap.timeline.find((r) => r.seq === issue.seq)?.degradation?.action).toBe('unknown');
  },
);

it('首夜遗言后未开枪，定序前写入的补位随原动作归白天，旧结构化存档同样可读', async () => {
  const { full, released, old, read } = await replayWithTimeout(1, 'NIGHT_HUNTER_SHOOT');
  const shot = full.timeline.find((r) => r.text.endsWith('没有开枪'));
  if (!shot) throw new Error('缺少枪权结果');
  const seq = shot.seq + 2;
  expect(full.timeline.find((r) => r.seq === seq - 1)?.phase).toBe('DAY_SHERIFF_ORDER');
  const earlier = {
    ...full,
    timeline: full.timeline.map((row) =>
      row.seq === seq && row.degradation
        ? {
            ...row,
            phase: 'NIGHT_HUNTER_SHOOT',
            degradation: { ...row.degradation, phase: 'NIGHT_HUNTER_SHOOT' as const },
          }
        : row,
    ),
  };
  for (const s of [full, released, old, read(earlier)]) {
    if (!s) throw new Error('缺少复盘');
    expect(s.timeline.find((r) => r.seq === seq)).toMatchObject({
      day: 1,
      phase: 'DAY_HUNTER_SHOOT',
      degradation: { seat: 9, action: 'action' },
    });
    expect(postmortemFacts(s)).toContain(
      '第 1 天 #' + shot.seq + ' ' + shot.text + '（系统默认操作，不代表本人选择）',
    );
  }
  const other = read({
    ...earlier,
    timeline: earlier.timeline.map((r) =>
      r.seq === seq && r.degradation ? { ...r, degradation: { ...r.degradation, seat: 2 } } : r,
    ),
  });
  expect(postmortemFacts(other)).not.toContain(shot.text + '（系统默认操作');
});
