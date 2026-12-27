import { expect, it } from 'vitest';
import { scriptedAgent, type Decider } from '@server/ai/agent';
import { postmortemContextText } from '@server/llm/prompts/postmortem';
import { replayForRead } from '@server/replay/normalize';
import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { finishedGame } from '../fixtures/finished-replay';

const DEFAULT_MARK =
  /系统|默认|补[位齐票]|来源存疑|归属不明|无法(?:核实|确认)|(?:不代表|不构成)[个本]人|(?:非|无|没有|缺乏|未收到)本人|没有可用/;

const lineOf = (text: string, seq: number) =>
  text.split('\n').find((line) => line.includes(`#${seq} `));
const votersIn = (text: string) =>
  [...(text.split('；')[0] ?? '').matchAll(/([1-9])→/g)].map((m) => Number(m[1]));
const byText = (rows: readonly TimelineEntry[], phase: string, text: string) =>
  findEntry(rows, (e) => e.phase === phase && e.text === text);
const byPrefix = (rows: readonly TimelineEntry[], phase: string, prefix: string) =>
  findEntry(rows, (e) => e.phase === phase && e.text.startsWith(prefix));
const hasFault = (rows: readonly TimelineEntry[], seat: number, phase: string) =>
  rows.some((e) => e.degradation?.seat === seat && e.degradation.phase === phase);

function findEntry(rows: readonly TimelineEntry[], match: (e: TimelineEntry) => boolean) {
  const entry = rows.find(match);
  if (!entry) throw new Error('缺少预期记录');
  return entry;
}

function toLegacySnapshot(snapshot: ReplaySnapshot): ReplaySnapshot {
  const faults = new Set(snapshot.degraded);
  return {
    ...snapshot,
    degraded: [...snapshot.degraded],
    timeline: snapshot.timeline.map((entry) => {
      if (!faults.has(entry.seq) && entry.degradation === undefined) return entry;
      const fault = entry.degradation;
      if (!fault) throw new Error(`缺少故障结构 #${entry.seq}`);
      const kind = fault.action === 'vote' && entry.phase !== 'NIGHT_WOLVES' ? '投票' : '操作';
      const body = '降级：模型超时或调用失败，系统已按该阶段合法默认动作补齐';
      const text = `${fault.seat} 号${kind}${body}`;
      return { seq: entry.seq, day: entry.day, phase: entry.phase, text };
    }),
  };
}

function expectActive(text: string, base: string, entry: TimelineEntry, expected = entry.text) {
  const line = lineOf(text, entry.seq);
  if (line === undefined) throw new Error(`缺少主动记录 #${entry.seq}`);
  expect(line).toContain(expected);
  expect(line).not.toMatch(DEFAULT_MARK);
  expect(line).toBe(lineOf(base, entry.seq));
}

function expectVoteFallback(text: string, row: TimelineEntry, fallbackSeat: number) {
  const line = lineOf(text, row.seq);
  if (line === undefined) throw new Error(`缺少票型记录 #${row.seq}`);
  expect(line).toContain(`${fallbackSeat}→弃权`);
  const actives = votersIn(row.text).filter((seat) => seat !== fallbackSeat);
  expect(actives.length).toBeGreaterThan(0);
  if (line.includes(row.text)) {
    const note = line.slice(line.indexOf(row.text) + row.text.length);
    expect(note).toMatch(DEFAULT_MARK);
    expect(note).toContain(String(fallbackSeat));
    for (const seat of actives) expect(note).not.toContain(String(seat));
    return;
  }
  const parts = line.replace(/^.*?(?=[1-9]→)/, '').split('、');
  expect(parts.find((part) => part.startsWith(`${fallbackSeat}→`))).toMatch(DEFAULT_MARK);
  for (const seat of actives)
    expect(parts.find((p) => p.startsWith(`${seat}→`)) ?? '系统').not.toMatch(DEFAULT_MARK);
}

const electionBase: Decider = async (input) => {
  const seat = input.seat as SeatId;
  const ts = Date.now();
  if (input.phase === 'DAY_SHERIFF_SIGNUP' && seat >= 2 && seat <= 6)
    return { action: { type: 'SHERIFF_SIGNUP', ts, seat, run: seat >= 4 } };
  if (input.phase === 'DAY_SHERIFF_WITHDRAW' && seat >= 4 && seat <= 6)
    return { action: { type: 'SHERIFF_WITHDRAW', ts, seat, withdraw: seat === 6 } };
  return scriptedAgent(input);
};

async function runCase(rules: readonly { phase: string; seat?: number; skip?: number }[]) {
  const seats: (number | undefined)[] = rules.map(() => undefined);
  const { record } = await finishedGame(undefined, async (arg) => {
    const idx = rules.findIndex((r, i) => {
      if (seats[i] !== undefined || arg.phase !== r.phase || arg.seat === r.skip) return false;
      return r.seat === undefined || arg.seat === r.seat;
    });
    if (idx < 0) return electionBase(arg);
    seats[idx] = arg.seat;
    return { action: undefined, timedOut: true };
  });
  const hit = seats.filter((s): s is number => s !== undefined);
  if (hit.length !== rules.length) throw new Error('未触发预期超时');
  const full = replayForRead(record);
  if (!full) throw new Error('完整复盘缺失');
  expect(full.degraded).toHaveLength(rules.length);
  for (const [idx, rule] of rules.entries())
    expect(hasFault(full.timeline, hit[idx] ?? 0, rule.phase)).toBe(true);
  const legacy = replayForRead({ ...record, events: [], snapshot: toLegacySnapshot(full) });
  if (!legacy) throw new Error('旧快照复盘缺失');
  expect(legacy.degraded).toEqual(full.degraded);
  for (const seq of full.degraded) {
    const orig = findEntry(full.timeline, (e) => e.seq === seq);
    const restored = findEntry(legacy.timeline, (e) => e.seq === seq);
    expect(restored.day).toBe(orig.day);
    expect(restored.phase).toBe(orig.phase);
    expect(restored.text).toContain(`${orig.degradation?.seat ?? 0} 号`);
    expect(restored.text).toMatch(/降级/);
  }
  return {
    raw: full.timeline,
    timeline: legacy.timeline,
    base: postmortemContextText(full),
    text: postmortemContextText(legacy),
    seat: hit[0] ?? 0,
    second: hit[1] ?? 0,
  };
}

it('已释放旧快照的报名超时不归责本人，保留候选结算与其他主动操作', async () => {
  const res = await runCase([{ phase: 'DAY_SHERIFF_SIGNUP', seat: 2 }]);
  const { raw, timeline, base, text } = res;
  const line = lineOf(text, byText(raw, 'DAY_SHERIFF_SIGNUP', '2 号选择不上警').seq);
  if (line !== undefined) expect(line).toMatch(DEFAULT_MARK);
  const candidates = byPrefix(timeline, 'DAY_SHERIFF_SIGNUP', '警上候选人：');
  expectActive(text, base, candidates);
  expect(candidates.text).not.toContain('2');
  for (const txt of ['1 号选择不上警', '3 号选择不上警', '4 号上警'])
    expectActive(text, base, byText(timeline, 'DAY_SHERIFF_SIGNUP', txt));
  const sheriffVote = byPrefix(timeline, 'DAY_SHERIFF_VOTE', '警长票型：');
  expectActive(text, base, sheriffVote);
  expect(sheriffVote.text).toMatch(/2→[1-9]/);
});

it('已释放旧快照的退水超时不归责本人，保留同阶段与跨阶段主动操作', async () => {
  const res = await runCase([{ phase: 'DAY_SHERIFF_WITHDRAW', seat: 4 }]);
  const { raw, timeline, base, text } = res;
  const line = lineOf(text, byText(raw, 'DAY_SHERIFF_WITHDRAW', '4 号留在警上').seq);
  if (line !== undefined) expect(line).toMatch(DEFAULT_MARK);
  expectActive(text, base, byText(timeline, 'DAY_SHERIFF_WITHDRAW', '5 号留在警上'));
  expectActive(text, base, byText(timeline, 'DAY_SHERIFF_WITHDRAW', '6 号退水'));
  expectActive(text, base, byText(timeline, 'DAY_SHERIFF_SIGNUP', '1 号选择不上警'));
  expectActive(text, base, byText(timeline, 'DAY_SHERIFF_SIGNUP', '4 号上警'));
  const seat4Speech = (e: TimelineEntry) =>
    e.phase === 'DAY_SHERIFF_SPEECH' && e.evidence?.kind === 'speech' && e.evidence.seat === 4;
  expectActive(text, base, findEntry(timeline, seat4Speech), '4 号原话 ');
  expectActive(text, base, byPrefix(timeline, 'DAY_SHERIFF_VOTE', '警长票型：'));
});

it('已释放旧快照的默认投弃权保留实际票型，真人与其他主动操作不算补位', async () => {
  const vote = await runCase([
    { phase: 'DAY_SHERIFF_VOTE', seat: 2 },
    { phase: 'DAY_VOTE', skip: 2 },
  ]);
  const { timeline, base, text, second: daySeat } = vote;
  const sheriffVote = byPrefix(timeline, 'DAY_SHERIFF_VOTE', '警长票型：');
  expect(votersIn(sheriffVote.text)).toEqual(expect.arrayContaining([1, 2, 3]));
  expectVoteFallback(text, sheriffVote, 2);
  const dayBallot = (e: TimelineEntry) =>
    e.day === 1 && e.phase === 'DAY_VOTE' && e.evidence?.kind === 'ballot';
  const ballot = findEntry(timeline, dayBallot);
  const ballotLine = lineOf(text, ballot.seq);
  if (ballot.evidence?.kind !== 'ballot' || !ballotLine) throw new Error('缺少放逐票型');
  const items = ballotLine.replace(/^.*?(?=[1-9] 号)/, '').split(/，(?=[1-9] 号)/);
  const { votes } = ballot.evidence;
  expect(votes.some((v) => v.seat === daySeat && v.target === 'abstain')).toBe(true);
  for (const { seat, target } of votes) {
    const seg = items.find((p) => p.startsWith(`${seat} 号`)) ?? '';
    expect(seg).toContain(`${seat} 号${target === 'abstain' ? '弃权' : `投 ${target} 号`}`);
    if (seat === daySeat) expect(seg).toMatch(DEFAULT_MARK);
    else expect(seg).not.toMatch(DEFAULT_MARK);
  }
  expectActive(text, base, byText(timeline, 'DAY_SHERIFF_SIGNUP', '1 号选择不上警'));
  expectActive(text, base, byText(timeline, 'DAY_SHERIFF_SIGNUP', '2 号选择不上警'));
  for (const other of timeline) {
    if (other.evidence?.kind !== 'ballot' || other.seq === ballot.seq) continue;
    const otherLine = lineOf(text, other.seq);
    expect(otherLine ?? '').not.toMatch(DEFAULT_MARK);
    expect(otherLine).toBe(lineOf(base, other.seq));
  }
  const wolf = await runCase([{ phase: 'NIGHT_WOLVES' }]);
  const { timeline: wt, base: wb, text: wText, seat: wSeat } = wolf;
  const wolfVote = byPrefix(wt, 'NIGHT_WOLVES', '狼队票型：');
  expect(wolfVote.day).toBe(1);
  expectVoteFallback(wText, wolfVote, wSeat);
  expectActive(wText, wb, byText(wt, 'DAY_SHERIFF_SIGNUP', '1 号选择不上警'));
  expectActive(wText, wb, byPrefix(wt, 'DAY_SHERIFF_SIGNUP', `${wSeat} 号`));
});
