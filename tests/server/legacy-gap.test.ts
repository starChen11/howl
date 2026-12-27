import { expect, it } from 'vitest';
import { postmortemFacts } from '@server/llm/prompts/postmortem-evidence';
import { replayForRead } from '@server/replay/normalize';
import type { ReplaySnapshot, ThoughtEntry, TimelineEntry } from '@shared/replay';
import { ROLE_LABELS } from '@shared/terms';
import { finishedGame } from '../fixtures/finished-replay';

const LEGACY_ACTION = '操作降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐';
const SEER_REASON = '首夜先核查关键席位信息';
const DUPLICATE_REASON = '同序号重复的夜间查验理由';

async function releasedArchive(originalSeat = false) {
  const { registry, record } = await finishedGame();
  await registry.release(record.gameId);
  const saved = await registry.getGame(record.gameId);
  const base = saved && !saved.events.length ? replayForRead(saved) : undefined;
  if (!saved || !base) throw new Error('缺少已释放归档');
  // 底档 1 号真人是查验者。正例保留身份分配，将合成真人席移到村民，另以原席作冲突对照。
  const playerSeat = originalSeat ? saved.playerSeat : 6;
  if (!originalSeat) expect(base.seats.find((s) => s.seat === playerSeat)?.role).toBe('villager');
  const read = (snapshot: ReplaySnapshot) => {
    const before = structuredClone(snapshot);
    const result = replayForRead({ ...saved, playerSeat, snapshot });
    expect(snapshot).toEqual(before);
    if (!result) throw new Error('缺少归档');
    return result;
  };
  return { base: { ...base, playerSeat }, read };
}

function firstNightLegacy(base: ReplaySnapshot) {
  const seer = base.seats.find((entry) => entry.role === 'seer')?.seat;
  const witch = base.seats.find((entry) => entry.role === 'witch')?.seat;
  const wolves = base.seats.filter((entry) => entry.role === 'wolf').map((entry) => entry.seat);
  const wolf = wolves[0];
  const target = base.seats.find((entry) => entry.role === 'villager')?.seat;
  if (seer === undefined || witch === undefined || wolf === undefined || target === undefined) {
    throw new Error('缺少首夜角色席位');
  }
  const wolfTally = wolves.map((seat) => `${seat}→${target}`).join('、');
  const timeline: TimelineEntry[] = [
    { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
    { seq: 2, day: 1, phase: 'NIGHT_WOLVES', text: '进入狼队袭击' },
    { seq: 3, day: 1, phase: 'NIGHT_WOLVES', text: `狼队票型：${wolfTally}` },
    { seq: 4, day: 1, phase: 'NIGHT_WOLVES', text: `狼队袭击 ${target} 号` },
    { seq: 5, day: 1, phase: 'NIGHT_SEER', text: '进入查验' },
    { seq: 6, day: 1, phase: 'NIGHT_SEER', text: `查验 ${wolf} 号：${ROLE_LABELS.wolf}` },
    { seq: 7, day: 1, phase: 'NIGHT_WITCH', text: '进入用药' },
    { seq: 9, day: 1, phase: 'NIGHT_RESOLVE', text: '进入夜间结算' },
    { seq: 10, day: 1, phase: 'DAY_SHERIFF_SIGNUP', text: '警长竞选开始' },
    { seq: 11, day: 1, phase: 'DAY_SHERIFF_SIGNUP', text: '进入上警' },
    { seq: 12, day: 1, phase: 'DAY_SHERIFF_SIGNUP', text: `${witch} 号${LEGACY_ACTION}` },
  ];
  const seerThought: ThoughtEntry = {
    seq: 8,
    seat: seer,
    kind: 'night-action',
    reason: SEER_REASON,
    chose: `选择 ${wolf} 号`,
  };
  return { witch, wolf, target, wolfTally, timeline, seerThought };
}

function expectActiveFacts(
  snapshot: ReplaySnapshot,
  wolf: number,
  target: number,
  wolfTally: string,
) {
  const facts = postmortemFacts(snapshot);
  expect(facts).toContain(`第 1 夜 #3 狼队票型：${wolfTally}`);
  expect(facts).toContain(`第 1 夜 #4 狼队袭击 ${target} 号`);
  expect(facts).toContain(`第 1 夜 #6 查验 ${wolf} 号：${ROLE_LABELS.wolf}`);
  expect(facts).not.toMatch(/由系统补票|系统默认操作/);
  expect(facts).not.toContain(SEER_REASON);
  expect(facts).not.toContain(DUPLICATE_REASON);
}

function expectUnknown(snapshot: ReplaySnapshot, seq: number, seat: number) {
  const row = snapshot.timeline.find((entry) => entry.seq === seq);
  expect(row).toMatchObject({
    day: 1,
    phase: 'DAY_SHERIFF_SIGNUP',
    degradation: {
      seat,
      action: 'unknown',
      reason: 'unknown',
      reasonLabel: '原因未知',
      source: 'uncertain',
    },
  });
  expect(row?.phase).not.toBe('NIGHT_WITCH');
  expect(row?.degradation?.phase).toBeUndefined();
  for (const copy of [row?.text, row?.degradation?.detail]) {
    expect(copy).toMatch(/动作未知/);
    expect(copy).toMatch(/来源存疑/);
    expect(copy).not.toMatch(/默认动作/);
    expect(copy).not.toContain(SEER_REASON);
    expect(copy).not.toContain(DUPLICATE_REASON);
  }
  expect(JSON.stringify(snapshot.timeline)).not.toContain(SEER_REASON);
  expect(JSON.stringify(snapshot.timeline)).not.toContain(DUPLICATE_REASON);
}

it('旧存档首夜查验后仅缺上一席有效理由序号时，女巫用药超时仍归回 NIGHT_WITCH 且不透出理由', async () => {
  const { base, read } = await releasedArchive();
  const { witch, wolf, target, wolfTally, timeline, seerThought } = firstNightLegacy(base);

  const out = read({ ...base, timeline, thoughts: [seerThought], degraded: [12] });
  const row = out.timeline.find((entry) => entry.seq === 12);
  expect(row).toMatchObject({
    day: 1,
    phase: 'NIGHT_WITCH',
    degradation: { seat: witch, action: 'action', reason: 'unknown', reasonLabel: '原因未知' },
  });
  expect(row?.degradation?.source).toBeUndefined();
  for (const copy of [row?.text, row?.degradation?.detail]) {
    expect(copy).toMatch(/原因未知.*默认|默认.*原因未知/);
    expect(copy).not.toMatch(/原发言|来源存疑|动作未知/);
    expect(copy).not.toContain(SEER_REASON);
  }
  expect(JSON.stringify(out.timeline)).not.toContain(SEER_REASON);
  expect(out.thoughts).toEqual([seerThought]);
  expectActiveFacts(out, wolf, target, wolfTally);
  // 即便实际是 AI，旧档却将这一席标为真人时，不凭它的游离理由补全别人的操作。
  const conflict = read({
    ...base,
    playerSeat: seerThought.seat,
    timeline,
    thoughts: [seerThought],
    degraded: [12],
  });
  expect(conflict.playerSeat).toBe(base.playerSeat);
  expectUnknown(conflict, 12, witch);
});

it('真人席上的查验理由不能证明另一位的超时归属', async () => {
  const { base, read } = await releasedArchive(true);
  const { witch, timeline, seerThought } = firstNightLegacy(base);
  expect(base.playerSeat).toBe(seerThought.seat);
  const out = read({ ...base, timeline, thoughts: [seerThought], degraded: [12] });
  expectUnknown(out, 12, witch);
  const copy: ReplaySnapshot = {
    ...base,
    timeline,
    thoughts: [seerThought],
    degraded: [12],
    playerSeat: 6,
  };
  expectUnknown(read(copy), 12, witch);
  delete copy.playerSeat;
  expectUnknown(read(copy), 12, witch);
});

it('旧存档首夜缺口缺少唯一理由、序号重复或席位冲突时，不作肯定归属', async () => {
  const { base, read } = await releasedArchive();
  const { witch, wolf, target, wolfTally, timeline, seerThought } = firstNightLegacy(base);

  const cases: ThoughtEntry[][] = [
    [],
    [seerThought, { ...seerThought, reason: DUPLICATE_REASON }],
    [{ ...seerThought, seat: wolf }],
    [{ ...seerThought, seat: witch }],
  ];

  for (const thoughts of cases) {
    const out = read({ ...base, timeline, thoughts, degraded: [12] });
    expectUnknown(out, 12, witch);
    expectActiveFacts(out, wolf, target, wolfTally);
  }
});
