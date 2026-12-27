import { expect, it } from 'vitest';
import { scriptedAgent } from '@server/ai/agent';
import { postmortemFacts } from '@server/llm/prompts/postmortem-evidence';
import { runGame } from '@server/orchestrator';
import { replayCalendar } from '@server/replay/calendar';
import { replayForRead } from '@server/replay/normalize';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import type { ReplaySnapshot } from '@shared/replay';

async function replayWithTimeout(
  seed: number,
  phase: string,
  adjacent?: string,
  withReasons = false,
) {
  const registry = new GameRegistry(new InMemoryMetaStore());
  const session = await registry.createSession();
  const { gameId } = await registry.createGame(session, {
    mode: 'slaughter-side',
    seed,
    playerSeat: 1,
    aiMode: withReasons ? 'model' : 'scripted',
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
    decide: async (input) => {
      if (input.phase === phase || input.phase === adjacent)
        return { action: undefined, timedOut: true };
      const result = await scriptedAgent(input);
      return withReasons && result.action
        ? { ...result, thought: { reason: '上一席的合成理由' } }
        : result;
    },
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
      const title =
        row.phase === 'NIGHT_WOLF_CHAT'
          ? '发言'
          : fault.action === 'vote' && row.phase !== 'NIGHT_WOLVES'
            ? '投票'
            : '操作';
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

it.each([
  ['DAY_SHERIFF_ORDER', 1, 'DAY_SPEECH'],
  ['NIGHT_WITCH', 1, 'DAY_SHERIFF_SIGNUP'],
  ['NIGHT_WITCH', 20261117, 'NIGHT_HUNTER_SHOOT'],
] as const)(
  '旧版 %s 在种子 %i 转入 %s 才记超时，按原动作归档且不影响后续主动操作',
  async (phase, seed, after) => {
    const { archive, full, old, released, read } = await replayWithTimeout(seed, phase);
    const issues = archive.timeline.filter((row) => archive.degraded.includes(row.seq));
    const hit = issues.find((row) => row.phase === after);
    if (!hit || !released) throw new Error('未触发预期转场');
    if (after === 'NIGHT_HUNTER_SHOOT') expect(hit.day).toBe(2);
    for (const issue of issues) {
      const original = full.timeline.find((t) => t.seq === issue.seq);
      expect(original).toMatchObject({ phase, degradation: { action: 'action' } });
      const restored = old.timeline.find((t) => t.seq === issue.seq);
      expect(restored).toMatchObject({
        day: original?.day,
        phase,
        degradation: { action: 'action', seat: original?.degradation?.seat, reason: 'unknown' },
      });
      expect(restored?.text).toContain('默认动作');
      expect(restored?.degradation?.detail).not.toContain('原发言');
    }
    expect(postmortemFacts(old)).toBe(postmortemFacts(released));
    // 原席位与身份或最近一次警徽归属矛盾时，不能拿隔壁的操作作证。
    const changeSeat = read({
      ...archive,
      timeline: archive.timeline.map((row) =>
        row.seq === hit.seq ? { ...row, text: '1' + row.text.slice(1) } : row,
      ),
    });
    expect(changeSeat.timeline.find((t) => t.seq === hit.seq)?.degradation?.action).toBe('unknown');
    const gap = read({
      ...archive,
      timeline: archive.timeline.filter((row) => row.seq !== hit.seq - 2),
    });
    expect(gap.timeline.find((t) => t.seq === hit.seq)?.degradation?.action).toBe('unknown');
  },
);

it('旧狼聊标题虽写发言，首夜及再次入夜的默认操作不当作代发或前一天的票', async () => {
  const { archive, old, full } = await replayWithTimeout(9, 'NIGHT_WOLF_CHAT');
  const faults = full.timeline.filter((row) => row.degradation);
  expect(new Set(faults.map((r) => r.day)).size).toBeGreaterThan(1);
  for (const fault of faults) {
    expect(archive.timeline.find((r) => r.seq === fault.seq)?.text).toContain('号发言降级');
    const row = old.timeline.find((r) => r.seq === fault.seq);
    expect(row).toMatchObject({
      day: fault.day,
      phase: 'NIGHT_WOLF_CHAT',
      degradation: { action: 'action', seat: fault.degradation?.seat, reason: 'unknown' },
    });
    expect(row?.text).toContain('默认动作');
    expect(row?.degradation?.speechSeq).toBeUndefined();
  }
  expect(postmortemFacts(old)).toBe(postmortemFacts(full));
});
it('查验与不用药连续超时，各自的补位不借用相邻操作', async () => {
  const { archive, old, full } = await replayWithTimeout(1, 'NIGHT_SEER', 'NIGHT_WITCH');
  const list = full.timeline.filter((t) => t.day === 1 && t.degradation);
  expect(list.map((t) => t.phase)).toEqual(['NIGHT_SEER', 'NIGHT_WITCH']);
  for (const t of list) {
    const row = old.timeline.find((r) => r.seq === t.seq);
    expect(row).toMatchObject({
      day: 1,
      phase: t.phase,
      degradation: { action: 'action', seat: t.degradation?.seat, reason: 'unknown' },
    });
  }
  expect(archive.timeline.find((t) => t.seq === list[0]?.seq)?.phase).toBe('NIGHT_WITCH');
  expect(postmortemFacts(old)).toBe(postmortemFacts(full));
});
it.each([
  [1, 1, 'NIGHT_SEER'],
  [8, 2, 'NIGHT_WOLF_RUNOFF'],
  [8, 3, 'NIGHT_WOLVES'],
] as const)(
  '种子 %i 第 %i 夜 %s 理由单独存档，不改变随后不用药的默认归属',
  async (seed, day, prior) => {
    const { archive, read, old, full } = await replayWithTimeout(
      seed,
      'NIGHT_WITCH',
      undefined,
      true,
    );
    const entry = archive.timeline.find(
      (r) => r.day === day && r.phase === 'NIGHT_WITCH' && r.text === '进入用药',
    );
    if (!entry) throw new Error('缺少用药时点');
    expect(archive.timeline.find((r) => r.seq === entry.seq - 1)?.phase).toBe(prior);
    const reason = archive.thoughts.find((t) => t.seq === entry.seq + 1);
    if (!reason) throw new Error('缺少相邻理由');
    expect(archive.timeline.find((r) => r.seq === reason.seq)).toBeUndefined();
    expect(archive.timeline.find((r) => r.seq === reason.seq + 1)?.phase).toBe('NIGHT_RESOLVE');
    const seq = full.timeline.find(
      (r) => r.day === day && r.degradation?.phase === 'NIGHT_WITCH',
    )?.seq;
    if (!seq) throw new Error('缺少默认操作');
    const row = (s: ReplaySnapshot) => s.timeline.find((t) => t.seq === seq);
    expect(row(old)).toMatchObject({
      day,
      phase: 'NIGHT_WITCH',
      degradation: { action: 'action', reason: 'unknown' },
    });
    expect(row(old)?.text).not.toContain(reason.reason);
    expect(old.thoughts).toEqual(full.thoughts);
    expect(postmortemFacts(old)).toEqual(postmortemFacts(full));
    for (const invalid of [
      { ...reason, kind: 'speech' as const },
      { ...reason, chose: '选择 0 号' },
      { ...reason, seat: archive.playerSeat ?? 1 },
    ]) {
      const bad = read({
        ...archive,
        thoughts: archive.thoughts.map((t) => (t.seq === reason.seq ? invalid : t)),
      });
      expect(row(bad)?.degradation?.action).toBe('unknown');
    }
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
