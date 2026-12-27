import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ReplayPage } from '@client/pages/ReplayPage';
import { focusOf, recordedThought } from '@client/replay-evidence';
import type { SpeechSource } from '@shared/degradation';
import type { Phase } from '@shared/domain';
import type { ReplaySnapshot, ReplayVote, ThoughtEntry, TimelineEntry } from '@shared/replay';
import { snapshot as baseSnapshot } from '../helpers/postmortem-voice';

afterEach(cleanup);

const seats = baseSnapshot.seats.map((seat) => {
  if (seat.seat === 2) return { ...seat, role: 'wolf', roleLabel: '狼人' };
  if (seat.seat === 3) return { ...seat, role: 'hunter', roleLabel: '猎人' };
  if (seat.seat === 5) return { ...seat, role: 'seer', roleLabel: '预言家' };
  return seat;
});

const UNTRUSTED: { label: string; source?: SpeechSource; degradedSeq?: number }[] = [
  { label: '缺 speechSource 的旧快照' },
  { label: 'speechSource=system 的未清洗旧快照', source: 'system', degradedSeq: 10 },
  { label: 'speechSource=uncertain 的未清洗旧快照', source: 'uncertain' },
];

const snap = (patch: Partial<ReplaySnapshot>): ReplaySnapshot => ({
  ...baseSnapshot,
  seats,
  timeline: [],
  thoughts: [],
  degraded: [],
  ...patch,
});

const line = (seq: number, phase: string, text: string, day = 1) => ({ seq, day, phase, text });
const endAt = (seq: number, day = 1): TimelineEntry => ({
  ...line(seq, 'FINISHED', '对局结束：狼人全部出局', day),
  evidence: { kind: 'end' },
});
const vote = (
  seat: number,
  target: number | 'abstain',
  halfVotes?: number,
  thoughtSeq?: number,
): ReplayVote => ({
  seat,
  target,
  ...(halfVotes === undefined ? {} : { halfVotes }),
  ...(thoughtSeq === undefined ? {} : { thoughtSeq }),
});
const thought = (
  seq: number,
  seat: number,
  kind: 'speech' | 'vote',
  reason: string,
  chose = '',
): ThoughtEntry => ({ seq, seat, kind, reason, chose });

function ballotAt(
  seq: number,
  phase: string,
  votes: ReplayVote[],
  extra: { sheriffSeat?: number | null; opensPk?: true; day?: number } = {},
): TimelineEntry {
  const { sheriffSeat, opensPk, day = 1 } = extra;
  const proof: TimelineEntry['evidence'] = {
    kind: 'ballot',
    votes,
    ...(sheriffSeat === undefined ? {} : { sheriffSeat }),
    ...(opensPk ? { opensPk: true } : {}),
  };
  return { ...line(seq, phase, `唱票 #${seq}`, day), evidence: proof };
}

function speechAt(
  seq: number,
  phase: string,
  seat: number,
  text: string,
  source?: SpeechSource,
  thoughtSeq?: number,
  degradedSeq?: number,
): TimelineEntry {
  const raw =
    source === 'system'
      ? `系统代发（${seat} 号本轮发言，未收到本人表态）：${text}`
      : source === 'uncertain'
        ? `${seat} 号发言（来源存疑）：${text}`
        : `${seat} 号${phase === 'DAY_SHERIFF_SPEECH' ? '竞选发言' : '发言'}：${text}`;
  return {
    ...line(seq, phase, raw),
    ...(source === undefined ? {} : { speechSource: source }),
    ...(degradedSeq === undefined ? {} : { degradedSeq }),
    evidence: { kind: 'speech', seat, text, ...(thoughtSeq === undefined ? {} : { thoughtSeq }) },
  };
}

function degradeAt(seq: number, seat: number, phase: Phase, speechSeq?: number): TimelineEntry {
  const speech = speechSeq !== undefined;
  const text = speech
    ? `${seat} 号发言降级：等待超时，系统代发，未收到本人表态（替代发言：我先过。）`
    : `${seat} 号投票降级：等待超时，系统已按规则补票（默认动作）`;
  return {
    ...line(seq, phase, text),
    degradation: {
      seat,
      action: speech ? 'speech' : 'vote',
      reason: 'timeout',
      reasonLabel: '等待超时',
      phase,
      ...(speech ? { source: 'system' as const, speechSeq, fallbackText: '我先过。' } : {}),
      detail: `${seat} 号这轮降级（等待超时）。`,
    },
  };
}

const openPage = (snapshot: ReplaySnapshot) => {
  render(<ReplayPage snapshot={snapshot} initialCurtainOpen={false} onRestart={() => undefined} />);
  return userEvent.setup();
};
const detailBox = () => screen.getByRole('region', { name: '节点详情' });
const timelineBox = () => screen.getByRole('region', { name: '复盘时间线' });
const rowOf = (seq: number) => {
  const node = timelineBox().querySelector<HTMLElement>(`[data-replay-seq="${seq}"]`);
  if (!node) throw new Error(`缺少原序号 #${seq}`);
  return node;
};
const rowBtn = (seq: number) => {
  const btn = rowOf(seq).querySelector<HTMLButtonElement>('button.replay-entry');
  if (!btn) throw new Error(`缺少节点按钮 #${seq}`);
  return btn;
};
const timelineRows = () =>
  Array.from(timelineBox().querySelectorAll<HTMLElement>('[data-replay-seq]'), (el) => [
    el.getAttribute('data-replay-seq'),
    el.textContent,
  ]);

function expectCard(detail: HTMLElement, seat: number, role: string, parts: string[]) {
  const card = within(detail).getByRole('article', { name: new RegExp(`^${seat} 号在`) });
  expect(within(card).getByText(`${seat}号`, { selector: 'strong' })).toBeTruthy();
  expect(card.textContent).toContain(role);
  for (const part of parts) expect(card.textContent).toContain(part);
}

function expectRawOnly(detail: HTMLElement, seq: number, text: string, forbidden: RegExp) {
  expect(detail.textContent).toContain(`#${seq}`);
  expect(detail.textContent).toContain(text);
  expect(detail.querySelector('.os-compare')).toBeNull();
  expect(within(detail).queryByRole('article')).toBeNull();
  expect(detail.textContent).not.toMatch(forbidden);
}

describe('RFC-037 AC-9 · 复盘首屏、手选与动机对照来源回归', () => {
  it.each(UNTRUSTED)('不可信 speech 反例 · $label', async ({ source, degradedSeq }) => {
    const early = speechAt(1, 'DAY_SHERIFF_SPEECH', 2, '我先报一下视野。', 'speaker', 2);
    const bad = speechAt(8, 'DAY_SPEECH', 5, '我先过。', source, 9, degradedSeq);
    const s = snap({
      timeline: [early, bad],
      thoughts: [thought(2, 2, 'speech', '先稳住警上'), thought(9, 5, 'speech', '不该绑定的动机')],
      degraded: degradedSeq === undefined ? [] : [degradedSeq],
    });
    expect(recordedThought(s, bad, 9)).toBeNull();
    expect(recordedThought(s, early, 2)?.reason).toBe('先稳住警上');
    const init = focusOf(s, bad, true);
    expect([init.speech?.seq, init.thought?.seq, init.other]).toEqual([1, 2, true]);
    expect(focusOf(s, bad, false)).toMatchObject({ speech: undefined, thought: null });

    const user = openPage(s);
    const detail = detailBox();
    expect(rowBtn(8).getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toContain('#8');
    expectCard(detail, 2, '狼人', ['我先报一下视野。', '先稳住警上']);
    expect(detail.textContent).not.toContain('不该绑定的动机');
    expect(within(detail).queryByRole('article', { name: /^5 号在/ })).toBeNull();

    const inspector = screen.getByRole('region', { name: '发言与内心 OS 对照' });
    expect(within(inspector).queryByRole('button', { name: '定位到节点 #8' })).toBeNull();
    const unlinked = within(inspector).getByText('不该绑定的动机').closest('article');
    expect(unlinked?.querySelector('.os-compare__bubble--public')).toBeNull();

    await user.click(rowBtn(8));
    expectRawOnly(detail, 8, bad.text, /不该绑定的动机|5 号的原话|已选 5 号发言/);
    if (source === 'system') {
      expect(within(rowOf(8)).getByText('系统代发')).toBeTruthy();
      expect(within(rowOf(8)).getByText('对应降级 #10')).toBeTruthy();
    } else if (source === 'uncertain') {
      expect(within(rowOf(8)).getByText('来源存疑')).toBeTruthy();
    }

    await user.click(rowBtn(1));
    expect(detail.textContent).toContain('#1');
    expectCard(detail, 2, '狼人', ['我先报一下视野。', '先稳住警上']);

    await user.click(screen.getByRole('button', { name: '推理' }));
    const drawer = screen.getByRole('dialog', { name: '推理' });
    expect(within(drawer).getByText('不该绑定的动机').closest('button')).toBeNull();
    expect(within(drawer).getByText('先稳住警上').closest('button')).toBeTruthy();
  });

  it.each(UNTRUSTED)('无有效发言时首屏回退终局 · $label', async ({ source }) => {
    const bad = speechAt(3, 'DAY_SPEECH', 5, '我先过。', source, 4);
    const end = endAt(9);
    const s = snap({ timeline: [bad, end], thoughts: [thought(4, 5, 'speech', '不该上首屏')] });
    expect(focusOf(s, end, true)).toMatchObject({ speech: undefined, thought: null });
    const user = openPage(s);
    const detail = detailBox();
    expect(detail.textContent).toContain(s.winCondition);
    expect(detail.querySelector('.os-compare')).toBeNull();
    expect(detail.textContent).not.toMatch(/我先过。|不该上首屏/);
    await user.click(rowBtn(3));
    expectRawOnly(detail, 3, bad.text, /不该上首屏/);
  });

  it('同席同文跨轮与代发转场：首投回查本人原话，重投仅过麦和代发无原话入口', async () => {
    const real = speechAt(3, 'DAY_SPEECH', 5, '我先过。', 'speaker', 4);
    const dayFallback = speechAt(5, 'DAY_SPEECH', 5, '我先过。', 'system', 8, 7);
    const tie = ballotAt(9, 'DAY_VOTE', [vote(2, 3), vote(4, 9)], { opensPk: true });
    const skipPk = line(10, 'DAY_PK_SPEECH', '2 号弃权发言');
    const pkFallback = speechAt(11, 'DAY_PK_SPEECH', 5, '我先过。', 'system', 14, 13);
    const runoff = ballotAt(15, 'DAY_VOTE_RUNOFF', [vote(2, 3), vote(4, 3)]);
    const exile: TimelineEntry = {
      ...line(17, 'DAY_LYNCH', '3 号出局（被放逐）'),
      evidence: { kind: 'exile', seat: 3, ballotSeq: 15 },
    };
    const s = snap({
      timeline: [
        real,
        dayFallback,
        line(6, 'DAY_VOTE', '进入放逐投票'),
        degradeAt(7, 5, 'DAY_SPEECH', 5),
        tie,
        skipPk,
        pkFallback,
        line(12, 'DAY_VOTE_RUNOFF', '进入平票重投'),
        degradeAt(13, 5, 'DAY_PK_SPEECH', 11),
        runoff,
        line(16, 'DAY_LYNCH', '进入放逐'),
        exile,
        endAt(18),
      ],
      thoughts: [
        thought(4, 5, 'speech', '五号真实理由'),
        thought(8, 5, 'speech', '首投代发伪造理由'),
        thought(14, 5, 'speech', '重投代发伪造理由'),
      ],
      degraded: [7, 13],
    });
    expect(focusOf(s, tie, false).previous?.seq).toBe(3);
    expect(focusOf(s, runoff, false).previous).toBeUndefined();
    const init = focusOf(s, exile, true);
    expect([init.speech?.seq, init.other, init.previous]).toEqual([3, true, undefined]);
    const user = openPage(s);
    const before = timelineRows();
    const detail = detailBox();
    expect(rowBtn(17).getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toMatch(/#17.*猎人/);
    expectCard(detail, 5, '预言家', ['我先过。', '五号真实理由']);
    expect(within(detail).queryByRole('button', { name: /回看投票前原话/ })).toBeNull();
    expect(detail.textContent).not.toMatch(/首投代发伪造理由|重投代发伪造理由/);
    await user.click(within(detail).getByRole('button', { name: /查看本轮票型/ }));
    expect(rowBtn(15).getAttribute('aria-pressed')).toBe('true');
    expect(within(detail).queryByRole('button', { name: /回看投票前原话/ })).toBeNull();
    await user.click(rowBtn(9));
    await user.click(within(detail).getByRole('button', { name: /回看投票前原话 · 5号/ }));
    expect(rowBtn(3).getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toContain('#3');
    expectCard(detail, 5, '预言家', ['我先过。', '五号真实理由']);
    await user.click(rowBtn(10));
    expectRawOnly(detail, 10, skipPk.text, /首投代发伪造理由|重投代发伪造理由/);
    await user.click(rowBtn(11));
    expectRawOnly(detail, 11, pkFallback.text, /首投代发伪造理由|重投代发伪造理由/);
    expect(within(rowOf(5)).getByText('系统代发')).toBeTruthy();
    expect(within(rowOf(11)).getByText('系统代发')).toBeTruthy();
    expect(timelineRows()).toEqual(before);
  });

  it('离线同文真实发言无理由仍保留作者与投前回查，同文代发不冒充原话', async () => {
    const sysSame = speechAt(5, 'DAY_SPEECH', 5, '我先过。', 'system', undefined, 6);
    const realSame = speechAt(8, 'DAY_SPEECH', 5, '我先过。', 'speaker');
    const ballot = ballotAt(12, 'DAY_VOTE', [vote(2, 3, 2), vote(5, 3, 2)], { sheriffSeat: null });
    const s = snap({
      timeline: [
        sysSame,
        degradeAt(6, 5, 'DAY_SPEECH', 5),
        realSame,
        line(10, 'DAY_VOTE', '进入放逐投票'),
        ballot,
        endAt(14),
      ],
      degraded: [6],
    });
    expect(focusOf(s, ballot, false).previous?.seq).toBe(8);
    expect(focusOf(s, realSame, false)).toMatchObject({ speech: realSame, thought: null });
    expect(focusOf(s, sysSame, false).speech).toBeUndefined();

    const user = openPage(s);
    const detail = detailBox();
    expect(detail.querySelector('.os-compare')).toBeNull();
    await user.click(rowBtn(12));
    await user.click(within(detail).getByRole('button', { name: /回看投票前原话 · 5号/ }));
    expect(rowBtn(8).getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toContain('#8');
    expectCard(detail, 5, '预言家', ['我先过。', '没有与这次发言对应的 AI 动机记录。']);
    await user.click(rowBtn(5));
    expectRawOnly(detail, 5, sysSame.text, /5 号的原话|已选 5 号发言/);
  });

  it('默认投票同轮同席降级或错目标不挂理由，保留票权、他席与他轮', async () => {
    const b1Votes = [
      vote(2, 3, 2, 21),
      vote(4, 9, 3, 22),
      vote(9, 3, 2, 23),
      vote(5, 'abstain', 2, 26),
    ];
    const b1 = ballotAt(25, 'DAY_VOTE', b1Votes, { sheriffSeat: 4, opensPk: true });
    const runV = [vote(4, 3, 3, 32), vote(2, 3, 2)];
    const d2V = [vote(4, 2, 3, 42), vote(2, 9, 2)];
    const bRun = ballotAt(34, 'DAY_VOTE_RUNOFF', runV, { sheriffSeat: 4 });
    const bDay2 = ballotAt(44, 'DAY_VOTE', d2V, { sheriffSeat: 4, day: 2 });
    const s = snap({
      timeline: [
        line(20, 'DAY_VOTE', '进入放逐投票'),
        degradeAt(24, 4, 'DAY_VOTE'),
        b1,
        line(30, 'DAY_PK_SPEECH', '2 号弃权发言'),
        line(31, 'DAY_VOTE_RUNOFF', '进入平票重投'),
        bRun,
        line(40, 'DAY_STARTED', '第 2 天，平安夜', 2),
        line(41, 'DAY_VOTE', '进入放逐投票', 2),
        bDay2,
        endAt(45, 2),
      ],
      thoughts: [
        thought(21, 2, 'vote', '二号首投理由', '投 3 号'),
        thought(22, 4, 'vote', '四号首投降级误挂理由', '投 9 号'),
        thought(23, 9, 'vote', '九号错目标理由', '投 2 号'),
        thought(26, 5, 'vote', '五号首投弃权理由', '弃权'),
        thought(32, 4, 'vote', '四号同日重投理由', '投 3 号'),
        thought(42, 4, 'vote', '四号次日投票理由', '投 2 号'),
      ],
      degraded: [24],
    });
    expect(recordedThought(s, b1, 22)).toBeNull();
    expect(recordedThought(s, b1, 23)).toBeNull();
    expect(recordedThought(s, b1, 21)?.reason).toBe('二号首投理由');
    expect(recordedThought(s, b1, 26)?.reason).toBe('五号首投弃权理由');
    expect(recordedThought(s, bRun, 32)?.reason).toBe('四号同日重投理由');
    expect(recordedThought(s, bDay2, 42)?.reason).toBe('四号次日投票理由');
    const user = openPage(s);
    const detail = detailBox();
    const ballotBox = () => within(detail).getByRole('region', { name: '放逐票型' });
    const box = ballotBox();
    expect(box.textContent).toContain('当时的警长为 4 号');
    const summary = within(box).getByRole('group', { name: '折算结果' });
    expect(summary.textContent).toMatch(/3号2 票.*9号1\.5 票（原始 1）/);
    expect(summary.textContent).not.toContain('5号');
    const rows = [...box.querySelectorAll('li.ballot__vote')].map((el) => el.textContent ?? '');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatch(/2 号投 3 号.*二号首投理由/);
    expect(rows[1]).toMatch(/4 号投 9 号.*1\.5 票.*未记录投票动机/);
    expect(rows[1]).not.toContain('四号首投降级误挂理由');
    expect(rows[2]).toMatch(/9 号投 3 号.*未记录投票动机/);
    expect(rows[2]).not.toContain('九号错目标理由');
    expect(rows[3]).toMatch(/5 号弃权.*五号首投弃权理由/);
    await user.click(rowBtn(34));
    expect(ballotBox().textContent).toMatch(/4 号投 3 号.*1\.5 票.*四号同日重投理由/);
    await user.click(rowBtn(44));
    expect(ballotBox().textContent).toMatch(/4 号投 2 号.*1\.5 票.*四号次日投票理由/);
    await user.click(screen.getByRole('button', { name: '推理' }));
    const drawer = screen.getByRole('dialog', { name: '推理' });
    for (const blocked of ['四号首投降级误挂理由', '九号错目标理由']) {
      expect(within(drawer).getByText(blocked).closest('button')).toBeNull();
    }
    for (const ok of ['二号首投理由', '五号首投弃权理由', '四号同日重投理由', '四号次日投票理由']) {
      expect(within(drawer).getByText(ok).closest('button')).toBeTruthy();
    }
  });
});
