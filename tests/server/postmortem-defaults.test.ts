import { expect, it } from 'vitest';
import { scriptedAgent, type Decider } from '@server/ai/agent';
import { postmortemContextText } from '@server/llm/prompts/postmortem';
import { replayForRead } from '@server/replay/normalize';
import type { SeatId } from '@shared/domain';
import type { TimelineEntry } from '@shared/replay';
import { finishedGame } from '../fixtures/finished-replay';

const DEFAULT_MARK = /系统|(?:不代表|不构成)个人|(?:非|无|没有|缺乏|未收到)本人|没有可用/;
const NO_FALLBACK =
  /系统|默认|补[位齐票]|(?:不代表|不构成)个人|(?:非|无|没有|缺乏|未收到)本人|没有可用/;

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

function expectActive(text: string, entry: TimelineEntry, expected = entry.text) {
  const line = lineOf(text, entry.seq);
  if (line === undefined) throw new Error(`缺少主动记录 #${entry.seq}`);
  expect(line).toContain(expected);
  expect(line).not.toMatch(NO_FALLBACK);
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
    expect(parts.find((p) => p.startsWith(`${seat}→`)) ?? '系统').not.toMatch(NO_FALLBACK);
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
  const [full, released] = [replayForRead(record), replayForRead({ ...record, events: [] })];
  if (!full || !released) throw new Error('复盘缺失');
  const text = postmortemContextText(full);
  expect(postmortemContextText(released)).toBe(text);
  return { timeline: full.timeline, text, seat: hit[0] ?? 0, second: hit[1] ?? 0 };
}

it('报名超时释放前后不归责给本人，保留候选结算与其他主动选择', async () => {
  const { timeline, text } = await runCase([{ phase: 'DAY_SHERIFF_SIGNUP', seat: 2 }]);
  expect(hasFault(timeline, 2, 'DAY_SHERIFF_SIGNUP')).toBe(true);
  const line = lineOf(text, byText(timeline, 'DAY_SHERIFF_SIGNUP', '2 号选择不上警').seq);
  if (line !== undefined) expect(line).toMatch(DEFAULT_MARK);
  const candidates = byPrefix(timeline, 'DAY_SHERIFF_SIGNUP', '警上候选人：');
  expectActive(text, candidates);
  expect(candidates.text).not.toContain('2');
  for (const txt of ['1 号选择不上警', '3 号选择不上警', '4 号上警'])
    expectActive(text, byText(timeline, 'DAY_SHERIFF_SIGNUP', txt));
  const sheriffVote = byPrefix(timeline, 'DAY_SHERIFF_VOTE', '警长票型：');
  expectActive(text, sheriffVote);
  expect(sheriffVote.text).toMatch(/2→[1-9]/);
});

it('退水超时释放前后不归责给本人，保留同阶段与跨阶段主动选择', async () => {
  const { timeline, text } = await runCase([{ phase: 'DAY_SHERIFF_WITHDRAW', seat: 4 }]);
  expect(hasFault(timeline, 4, 'DAY_SHERIFF_WITHDRAW')).toBe(true);
  const line = lineOf(text, byText(timeline, 'DAY_SHERIFF_WITHDRAW', '4 号留在警上').seq);
  if (line !== undefined) expect(line).toMatch(DEFAULT_MARK);
  expectActive(text, byText(timeline, 'DAY_SHERIFF_WITHDRAW', '5 号留在警上'));
  expectActive(text, byText(timeline, 'DAY_SHERIFF_WITHDRAW', '6 号退水'));
  expectActive(text, byText(timeline, 'DAY_SHERIFF_SIGNUP', '1 号选择不上警'));
  expectActive(text, byText(timeline, 'DAY_SHERIFF_SIGNUP', '4 号上警'));
  const seat4Speech = (e: TimelineEntry) =>
    e.phase === 'DAY_SHERIFF_SPEECH' && e.evidence?.kind === 'speech' && e.evidence.seat === 4;
  expectActive(text, findEntry(timeline, seat4Speech), '4 号原话 ');
  expectActive(text, byPrefix(timeline, 'DAY_SHERIFF_VOTE', '警长票型：'));
});

it('投票超时释放前后保留补票事实，真人与其他主动投票不算补位', async () => {
  const vote = await runCase([
    { phase: 'DAY_SHERIFF_VOTE', seat: 2 },
    { phase: 'DAY_VOTE', skip: 2 },
  ]);
  const { timeline, text, second: daySeat } = vote;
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
    else expect(seg).not.toMatch(NO_FALLBACK);
  }
  expectActive(text, byText(timeline, 'DAY_SHERIFF_SIGNUP', '1 号选择不上警'));
  expectActive(text, byText(timeline, 'DAY_SHERIFF_SIGNUP', '2 号选择不上警'));
  for (const other of timeline)
    if (other.evidence?.kind === 'ballot' && other.seq !== ballot.seq)
      expect(lineOf(text, other.seq) ?? '').not.toMatch(NO_FALLBACK);
  const wolf = await runCase([{ phase: 'NIGHT_WOLVES' }]);
  const wolfVote = byPrefix(wolf.timeline, 'NIGHT_WOLVES', '狼队票型：');
  expect(wolfVote.day).toBe(1);
  expectVoteFallback(wolf.text, wolfVote, wolf.seat);
  expectActive(wolf.text, byPrefix(wolf.timeline, 'DAY_SHERIFF_SIGNUP', `${wolf.seat} 号`));
});
