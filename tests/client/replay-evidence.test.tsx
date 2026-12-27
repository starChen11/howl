import { cleanup, render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ReplayPage } from '@client/pages/ReplayPage';
import type { ReplaySnapshot, TimelineEntry, ThoughtEntry } from '@shared/replay';
import { pairThoughtForEntry, speechForThought, detectMilestoneTag } from '@client/replay-helpers';

afterEach(cleanup);
const line = (
  seq: number,
  phase: string,
  text: string,
  evidence?: TimelineEntry['evidence'],
  day = 1,
): TimelineEntry => ({
  seq,
  day,
  phase,
  text,
  ...(evidence ? { evidence } : {}),
  ...(evidence?.kind === 'speech' ? { speechSource: 'speaker' as const } : {}),
});
const speech = (
  seq: number,
  phase: string,
  seat: number,
  text: string,
  thoughtSeq?: number,
  day = 1,
) =>
  line(
    seq,
    phase,
    seat + (phase === 'DAY_SHERIFF_SPEECH' ? ' 号竞选发言：' : ' 号发言：') + text,
    { kind: 'speech', seat, text, ...(thoughtSeq ? { thoughtSeq } : {}) },
    day,
  );
const reason = (seq: number, seat: number, text: string): ThoughtEntry => ({
  seq,
  seat,
  reason: text,
  kind: 'speech',
  chose: '',
});
const ballot = line(14, 'DAY_VOTE', '原始放逐唱票', {
  kind: 'ballot',
  sheriffSeat: 4,
  votes: [
    { seat: 2, target: 3, halfVotes: 2, thoughtSeq: 10 },
    { seat: 9, target: 3, halfVotes: 2 },
    { seat: 4, target: 9, halfVotes: 3, thoughtSeq: 17 },
    { seat: 5, target: 'abstain', halfVotes: 2 },
  ],
});
const exile = line(16, 'DAY_LYNCH', '3 号出局（被放逐）', {
  kind: 'exile',
  seat: 3,
  ballotSeq: 14,
});
const end = line(29, 'FINISHED', '好人胜利', { kind: 'end' }, 2);
const initial = [
  speech(1, 'DAY_SHERIFF_SPEECH', 2, '我来竞选。', 2),
  speech(3, 'DAY_SPEECH', 3, '我有疑问。', 4),
  speech(5, 'DAY_SHERIFF_FINAL_SPEECH', 4, '再听一轮。', 7),
  line(6, 'DAY_VOTE', '进入放逐投票'),
  ballot,
  line(15, 'DAY_LYNCH', '进入放逐'),
  exile,
  end,
];
const core: ReplaySnapshot = {
  gameId: 'a',
  seed: 3,
  result: 'good',
  winCondition: '狼人全部出局',
  finishedAt: 99,
  playerSeat: 1,
  seats: [1, 2, 3, 4, 5, 9].map((seat) => ({
    seat,
    alive: seat !== 3,
    role: 'villager',
    roleLabel: '村民',
    personaId: null,
    personaLabel: null,
  })),
  thoughts: [
    reason(2, 2, '先拿警徽'),
    reason(4, 3, '目前存疑'),
    reason(7, 4, '不能误伤'),
    { ...reason(10, 2, '我赞同警长'), kind: 'vote', chose: '投 3 号' },
    { ...reason(17, 4, '我仍然投九号'), kind: 'vote', chose: '投 9 号' },
  ],
  timeline: initial,
  degraded: [],
};
const page = (patch: Partial<ReplaySnapshot> = {}) => {
  render(
    <ReplayPage
      snapshot={{ ...core, ...patch }}
      initialCurtainOpen={false}
      onRestart={() => undefined}
    />,
  );
  return userEvent.setup();
};
const details = () => screen.getByRole('region', { name: '节点详情' });
const active = () =>
  screen.getByRole('region', { name: '复盘时间线' }).querySelector('[aria-pressed=true]')
    ?.textContent;
const action = (name: RegExp) => within(details()).getByRole('button', { name });
const moments = () => within(screen.getByRole('navigation', { name: '关键时刻' }));

it('首屏选首次放逐，优先展示同轮警长归票理由。查原票和原话后能逐级返回', async () => {
  const user = page();
  expect(active()).toBe(exile.text);
  expect(details().textContent).toContain('再听一轮。');
  expect(details().textContent).toContain('不能误伤');
  expect(details().textContent).not.toMatch(/目前存疑|先拿警徽/);
  await user.click(action(/查看本轮票型/));
  expect(active()).toBe(ballot.text);
  const box = within(details()).getByRole('region', { name: '放逐票型' });
  expect(box.textContent).toContain('当时的警长为 4 号');
  for (const text of [
    '2 号投 3 号',
    '9 号投 3 号',
    '4 号投 9 号',
    '5 号弃权',
    '我赞同警长',
    '我仍然投九号',
  ])
    expect(box.textContent).toContain(text);
  const summary = within(box).getByRole('group', { name: '折算结果' });
  expect(summary.textContent).toContain('3号2 票');
  expect(summary.textContent).toContain('9号1.5 票（原始 1）');
  expect(summary.textContent).not.toContain('5号');
  expect(box.textContent).not.toMatch(/abstain|DAY_|4 号被放逐/);
  expect(details().textContent).not.toContain('不能误伤');
  await user.click(action(/回看投票前原话/));
  expect(active()).toContain('4 号发言');
  expect(details().textContent).toContain('不能误伤');
  await user.click(action(/返回.*票型/));
  expect(active()).toBe(ballot.text);
  await user.click(action(/返回.*放逐/));
  expect(active()).toBe(exile.text);
  await user.click(moments().getByRole('button', { name: /终局/ }));
  expect(active()).toBe(end.text);
  expect(details().textContent).toContain('狼人全部出局');
  expect(details().textContent).not.toMatch(/不能误伤|票型|目前存疑/);
});

const tie = line(8, 'DAY_VOTE', '这轮平票', {
  kind: 'ballot',
  votes: [
    { seat: 4, target: 9 },
    { seat: 2, target: 3 },
  ],
  opensPk: true,
});
const retry = line(14, 'DAY_VOTE_RUNOFF', '再投一次', {
  kind: 'ballot',
  votes: [
    { seat: 4, target: 3 },
    { seat: 2, target: 3 },
  ],
});
it('缺失中间事件也不跨天查原话，昨天的警长归票只能另作回顾', () => {
  page({
    timeline: [
      speech(5, 'DAY_SHERIFF_FINAL_SPEECH', 4, '再听一轮。', 7, 1),
      { ...ballot, day: 2 },
      line(15, 'DAY_LYNCH', '进入放逐', undefined, 2),
      { ...exile, day: 2 },
      end,
    ],
  });
  expect(details().textContent).toContain('另一段回顾');
  expect(details().textContent).toContain('查看本轮票型');
  expect(details().textContent).not.toMatch(/回看投票前原话|投票前的发言/);
});

it('重投只能跳到 PK 原话，PK 全跳过时，另标一段独立回顾，不改变当下节点或视角', async () => {
  const user = page({
    timeline: [
      ...initial.slice(0, 4),
      tie,
      line(10, 'DAY_PK_SPEECH', '跳过发言'),
      retry,
      initial[5] as TimelineEntry,
      exile,
      end,
    ],
  });
  expect(active()).toBe(exile.text);
  expect(details().textContent).toMatch(/另一段回顾.*第 1 天.*竞选/s);
  expect(details().textContent).toContain('先拿警徽');
  expect(
    moments()
      .getAllByRole('button')
      .map((b) => b.textContent?.trim())
      .join(' '),
  ).toMatch(/平票.*首次放逐.*终局/);
  expect(within(details()).queryByRole('button', { name: /回看投票前原话/ })).toBeNull();
  await user.click(action(/查看本轮票型/));
  expect(active()).toBe(retry.text);
  expect(details().textContent).not.toMatch(/不能误伤|先拿警徽|回看投票前原话/);
  expect(details().textContent).toContain('无法核验票权');
  await user.click(moments().getByRole('button', { name: /平票/ }));
  expect(active()).toBe(tie.text);
  await user.click(action(/回看投票前原话/));
  expect(active()).toContain('再听一轮。');
});
it('同日重投有发言时限本次 PK。无放逐时优先第一次平票', async () => {
  const user = page({
    timeline: [
      ...initial.slice(0, 4),
      tie,
      speech(11, 'DAY_PK_SPEECH', 5, '这回要看清。'),
      retry,
      end,
    ],
    thoughts: [],
  });
  expect(active()).toBe(tie.text);
  expect(details().textContent).toContain('4 号投 9 号');
  expect(details().textContent).not.toContain('被放逐');
  await user.click(screen.getByRole('button', { name: retry.text }));
  await user.click(action(/回看投票前原话/));
  expect(active()).toContain('这回要看清。');
  expect(details().textContent).toMatch(/没有.*动机/);
});
it('没有配对，选终局时独立展示首份真实唱票。缺票权整轮无加权结果，系统不会宣判放逐', () => {
  const wrong = line(6, 'DAY_VOTE', '旧唱票', {
    kind: 'ballot',
    sheriffSeat: 4,
    votes: [
      { seat: 2, target: 3, halfVotes: 2 },
      { seat: 4, target: 3 },
    ],
  });
  page({ timeline: [wrong, end], thoughts: [] });
  expect(active()).toBe(end.text);
  expect(details().textContent).toMatch(/首轮放逐唱票.*无法核验票权/s);
  expect(details().textContent).not.toMatch(/折算|当时的警长|3 号被放逐/);
});
it('自曝收场无票时选终局，旧记录无依据时不猜作者、票权、关键时刻', async () => {
  const user = page({ timeline: [line(1, 'DAY_SPEECH', '4 号自曝'), end], thoughts: [] });
  expect(active()).toBe(end.text);
  expect(details().textContent).toContain('狼人全部出局');
  expect(details().textContent).toMatch(/没有.*唱票/);
  cleanup();
  const legacy = line(6, 'DAY_SPEECH', '4 号发言：1 号投 2 号，3 号投 2 号');
  page({ timeline: [line(1, 'LOBBY', '身份分配完成'), legacy] });
  expect(active()).toBe(legacy.text);
  expect(screen.queryByRole('navigation', { name: '关键时刻' })).toBeNull();
  expect(screen.queryByRole('group', { name: '本轮票型汇总' })).toBeNull();
  await user.click(
    within(screen.getByRole('region', { name: '复盘时间线' })).getByRole('button', {
      name: legacy.text,
    }),
  );
  expect(details().querySelector('.os-compare')).toBeNull();
  expect(details().textContent).toContain(legacy.text);
  expect(details().textContent).toMatch(/缺少|没有/);
});
it.each([
  [line(14, 'DAY_VOTE', '旧唱票'), exile],
  [ballot, line(15, 'DAY_VOTE', '第二份唱票', { kind: 'ballot', votes: [] }), exile],
  [ballot, line(16, 'DAY_LYNCH', '隔天放逐', { kind: 'exile', seat: 3, ballotSeq: 14 }, 2)],
  [exile, ballot],
])('无效放逐引用只保留放逐事实 %j', (...timeline) => {
  page({ timeline, thoughts: [] });
  expect(details().textContent).toContain('3 号被放逐');
  expect(within(details()).queryByRole('button', { name: /查看本轮票型/ })).toBeNull();
});
it('近邻、其他席位、重复、其他动作和没有引用的动机都不能冒充配对', () => {
  const t = reason(10, 5, '不应借用');
  const unlinked = speech(9, 'DAY_SPEECH', 5, '好。');
  const linked = speech(3, 'DAY_SPEECH', 5, '早。', 10);
  expect(pairThoughtForEntry(unlinked, [t], [unlinked])).toBeNull();
  expect(speechForThought(t, [unlinked])).toBeNull();
  expect(pairThoughtForEntry(linked, [t], [linked])?.seq).toBe(10);
  for (const invalid of [
    [t, t],
    [{ ...t, seat: 3 }],
    [{ ...t, reason: ' ' }],
    [{ ...t, kind: 'vote' as const }],
  ]) {
    expect(pairThoughtForEntry(linked, invalid, [linked])).toBeNull();
  }
  expect(pairThoughtForEntry(linked, [t], [linked, unlinked])).toBeNull();
  const forged = speech(9, 'DAY_SPEECH', 2, '冒名。');
  expect(
    detectMilestoneTag(forged, {
      ...core,
      timeline: [forged],
      seats: core.seats.map((s) => ({ ...s, role: 'wolf' })),
      thoughts: [
        { ...t, seat: 2, claim: { role: 'seer', checks: [{ target: 1, result: 'wolf' }] } },
      ],
    }),
  ).toBeNull();
});
it('快速切视角，过期的成功和错误不能覆盖当前结果，释放后仍可查看整局快照', async () => {
  const user = userEvent.setup();
  type Answer = { seat: number; seq: number; view: never };
  const promises: Array<{ resolve: (v: Answer) => void; reject: (e: Error) => void }> = [];
  const loadPerspective = vi.fn(
    () =>
      new Promise<Answer>((resolve, reject) => {
        promises.push({ resolve, reject });
      }),
  );
  render(
    <ReplayPage
      snapshot={core}
      initialCurtainOpen={false}
      onRestart={() => undefined}
      loadPerspective={loadPerspective}
    />,
  );
  const click = async (n: number) =>
    user.click(screen.getByRole('button', { name: '视角 ' + n + '号' }));
  const read = () =>
    [...document.querySelectorAll('[data-replay-seq]')].map((el) => [
      el.getAttribute('data-replay-seq'),
      el.textContent,
    ]);
  const before = read();
  await click(4);
  await click(2);
  await user.click(moments().getByRole('button', { name: /终局/ }));
  expect(loadPerspective.mock.calls).toEqual([
    [4, 16],
    [2, 16],
    [2, 29],
  ]);
  const view = { privateEvents: [], publicEvents: [] } as never;
  await act(async () => {
    promises[2]?.resolve({ seat: 2, seq: 29, view });
    promises[1]?.reject(Object.assign(new Error('失效'), { status: 410 }));
    promises[0]?.resolve({ seat: 4, seq: 16, view });
  });
  expect(screen.getByRole('region', { name: '席位视角' }).textContent).toContain('2 号在节点 #29');
  expect(screen.queryByText(/该视角已不可用/)).toBeNull();
  await click(4);
  expect(screen.queryByRole('region', { name: '席位视角' })).toBeNull();
  await act(async () => promises[3]?.reject(Object.assign(new Error('gone'), { status: 410 })));
  await waitFor(() => expect(screen.getByText(/该视角已不可用/)).toBeTruthy());
  expect(read()).toEqual(before);
  expect(active()).toBe(end.text);
});

it('关键时刻也可返回，从时间线跳到终局之后，恢复所选原话、列表位置与按键焦点', async () => {
  const user = page();
  const open = moments().getByRole('button', { name: /终局/ });
  await user.click(screen.getByRole('button', { name: '3 号发言：我有疑问。' }));
  const list = screen.getByRole('region', { name: '复盘时间线' }).querySelector('ol');
  if (!list) throw new Error('没有完整记录');
  list.scrollTop = 228;
  await user.click(open);
  expect(active()).toBe(end.text);
  list.scrollTop = 4;
  await user.click(action(/返回原记录/));
  expect(active()).toContain('我有疑问。');
  expect(details().textContent).toContain('目前存疑');
  expect(list.scrollTop).toBe(228);
  expect(document.activeElement).toBe(open);
});

it('独立推理保留在抽屉中，错目标、降级和真人不能伪造跳转', async () => {
  const user = page({
    thoughts: [
      { ...reason(17, 4, '目标不符'), kind: 'vote', chose: '投 2 号' },
      reason(4, 3, '降级记录'),
      reason(7, 4, '真人记录'),
      reason(2, 2, '有效唯一配对'),
    ],
    playerSeat: 4,
    degraded: [4],
  });
  await user.click(screen.getByRole('button', { name: '推理' }));
  const drawer = screen.getByRole('dialog', { name: '推理' });
  for (const reason of ['目标不符', '降级记录', '真人记录']) {
    expect(within(drawer).getByText(reason).closest('button')).toBeNull();
  }
  const jump = within(drawer).getByText('有效唯一配对').closest('button');
  if (!jump) throw new Error('缺少已核实的跳转');
  await user.click(jump);
  expect(active()).toContain('我来竞选');
  expect(details().textContent).toContain('有效唯一配对');
  expect(document.activeElement).toBe(details());
});
