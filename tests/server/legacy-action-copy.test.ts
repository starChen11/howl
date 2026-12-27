import { expect, it } from 'vitest';
import { postmortemFacts } from '@server/llm/prompts/postmortem-evidence';
import { replayForRead } from '@server/replay/normalize';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';
import { finishedGame } from '../fixtures/finished-replay';

const LEGACY_ACTION = '操作降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐';

async function releasedArchive() {
  const { registry, record } = await finishedGame();
  await registry.release(record.gameId);
  const saved = await registry.getGame(record.gameId);
  const base = saved && !saved.events.length ? replayForRead(saved) : undefined;
  if (!saved || !base) throw new Error('缺少已释放归档');
  const read = (snapshot: ReplaySnapshot) => {
    const before = structuredClone(snapshot);
    const result = replayForRead({ ...saved, snapshot });
    expect(snapshot).toEqual(before);
    if (!result) throw new Error('缺少归档');
    return result;
  };
  return { base, read };
}

function expectDefault(snapshot: ReplaySnapshot, seq: number, phase: string, seat: number) {
  const row = snapshot.timeline.find((entry) => entry.seq === seq);
  expect(row).toMatchObject({
    day: 1,
    phase,
    degradation: { seat, action: 'action', reason: 'unknown', reasonLabel: '原因未知' },
  });
  expect(row?.degradation?.source).toBeUndefined();
  for (const copy of [row?.text, row?.degradation?.detail]) {
    expect(copy).toMatch(/原因未知.*默认|默认.*原因未知/);
    expect(copy).not.toMatch(/原发言|来源存疑|动作未知/);
  }
}

it('旧存档 4 号定序超时在转场后归回警长定序，保留真实票型', async () => {
  const { base, read } = await releasedArchive();
  const timeline: TimelineEntry[] = [
    { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
    { seq: 2, day: 1, phase: 'DAY_SHERIFF_VOTE', text: '警长票型：1→4、2→4' },
    { seq: 3, day: 1, phase: 'DAY_SHERIFF_VOTE', text: '4 号当选警长（放逐票 1.5 票）' },
    { seq: 4, day: 1, phase: 'DAY_SHERIFF_RESULT', text: '进入警长结果' },
    { seq: 5, day: 1, phase: 'DAY_ANNOUNCE', text: '进入天亮公布' },
    { seq: 6, day: 1, phase: 'DAY_ANNOUNCE', text: '第 1 天，平安夜' },
    { seq: 7, day: 1, phase: 'DAY_SHERIFF_ORDER', text: '进入警长定序' },
    { seq: 8, day: 1, phase: 'DAY_SHERIFF_ORDER', text: '警长选择从 5 号开始，顺时针发言' },
    { seq: 9, day: 1, phase: 'DAY_SPEECH', text: '进入轮流发言' },
    { seq: 10, day: 1, phase: 'DAY_SPEECH', text: '4 号' + LEGACY_ACTION },
    { seq: 11, day: 1, phase: 'DAY_VOTE', text: '进入投票' },
    {
      seq: 12,
      day: 1,
      phase: 'DAY_VOTE',
      text: '1 号投 2 号（1 票），4 号投 2 号（1.5 票）',
      evidence: {
        kind: 'ballot',
        sheriffSeat: 4,
        votes: [
          { seat: 1, target: 2, halfVotes: 2 },
          { seat: 4, target: 2, halfVotes: 3 },
        ],
      },
    },
  ];
  const out = read({ ...base, timeline, thoughts: [], degraded: [10] });
  expectDefault(out, 10, 'DAY_SHERIFF_ORDER', 4);
  const facts = postmortemFacts(out);
  expect(facts).toContain('第 1 天 #2 警长票型：1→4、2→4');
  expect(facts).toContain('第 1 天 #12 放逐票型 1 号投 2 号（1 票），4 号投 2 号（1.5 票）');
  expect(facts).not.toContain('系统补票');
});

it('旧存档 5 号首夜未用药在进入上警后归回首夜用药，不误借查验或狼票', async () => {
  const { base, read } = await releasedArchive();
  const seats = base.seats.map((entry) => ({ ...entry }));
  const witch = seats.find((entry) => entry.role === 'witch');
  const five = seats.find((entry) => entry.seat === 5);
  if (!witch || !five) throw new Error('缺少席位');
  [witch.role, five.role] = [five.role, witch.role];
  [witch.roleLabel, five.roleLabel] = [five.roleLabel, witch.roleLabel];
  const wolves = seats.filter((entry) => entry.role === 'wolf').map((entry) => entry.seat);
  const wolf = wolves[0];
  const target = seats.find((entry) => entry.role === 'villager')?.seat;
  if (wolf === undefined || target === undefined) throw new Error('缺少阵营席位');
  const wolfTally = wolves.map((seat) => `${seat}→${target}`).join('、');
  const timeline: TimelineEntry[] = [
    { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
    { seq: 2, day: 1, phase: 'NIGHT_WOLVES', text: '进入狼队袭击' },
    { seq: 3, day: 1, phase: 'NIGHT_WOLVES', text: `狼队票型：${wolfTally}` },
    { seq: 4, day: 1, phase: 'NIGHT_WOLVES', text: `狼队袭击 ${target} 号` },
    { seq: 5, day: 1, phase: 'NIGHT_SEER', text: '进入查验' },
    { seq: 6, day: 1, phase: 'NIGHT_SEER', text: `查验 ${wolf} 号：${ROLE_LABELS.wolf}` },
    { seq: 7, day: 1, phase: 'NIGHT_WITCH', text: '进入用药' },
    { seq: 8, day: 1, phase: 'NIGHT_RESOLVE', text: '进入夜间结算' },
    { seq: 9, day: 1, phase: 'DAY_SHERIFF_SIGNUP', text: '警长竞选开始' },
    { seq: 10, day: 1, phase: 'DAY_SHERIFF_SIGNUP', text: '进入上警' },
    { seq: 11, day: 1, phase: 'DAY_SHERIFF_SIGNUP', text: '5 号' + LEGACY_ACTION },
  ];
  const out = read({ ...base, seats, timeline, thoughts: [], degraded: [11] });
  expectDefault(out, 11, 'NIGHT_WITCH', 5);
  const facts = postmortemFacts(out);
  expect(facts).toContain(`第 1 夜 #3 狼队票型：${wolfTally}`);
  expect(facts).toContain(`第 1 夜 #6 查验 ${wolf} 号：${ROLE_LABELS.wolf}`);
  expect(facts).not.toMatch(/由系统补票|系统默认操作/);
});
