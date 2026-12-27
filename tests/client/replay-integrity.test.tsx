import { cleanup, render, screen, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import { ReplayPage } from '@client/pages/ReplayPage';
import { recordedThought } from '@client/replay-evidence';
import type { ReplaySnapshot, TimelineEntry } from '@shared/replay';
import { gameView, snapshot } from '../helpers/postmortem-voice';

afterEach(cleanup);
const line = (seq: number, phase: string, day = 1): TimelineEntry => ({
  seq,
  phase,
  day,
  text: '公开事件 ' + seq,
});
const quote = (seq: number, ref: number, phase = 'DAY_SPEECH'): TimelineEntry => ({
  ...line(seq, phase),
  speechSource: 'speaker',
  text: phase === 'DAY_LAST_WORDS' ? '5 号遗言：第一天的原话' : '5 号发言：第一天的原话',
  evidence: { kind: 'speech', seat: 5, text: '第一天的原话', thoughtSeq: ref },
});
const speech = (seq: number) => ({
  seq,
  kind: 'speech' as const,
  seat: 5,
  reason: '这一条动机',
  chose: '',
});
const vote = (seq: number, ref: number, day = 1): TimelineEntry => ({
  ...line(seq, 'DAY_VOTE', day),
  evidence: { kind: 'ballot', votes: [{ seat: 2, target: 3, thoughtSeq: ref }] },
});
const why = (seq: number, chose = '投 3 号') => ({
  seq,
  kind: 'vote' as const,
  seat: 2,
  chose,
  reason: '投票时的理由',
});

it.each([
  { label: '同次正确引用', ref: 4, events: [], degraded: [], valid: true },
  {
    label: '次日同席发言',
    ref: 9,
    events: [
      line(4, 'DAY_SPEECH'),
      line(5, 'NIGHT_WOLF_CHAT', 2),
      line(6, 'DAY_ANNOUNCE', 2),
      line(7, 'DAY_SPEECH', 2),
    ],
    degraded: [],
    valid: false,
  },
  { label: '同席降级审计', ref: 5, events: [line(4, 'DAY_SPEECH')], degraded: [4], valid: false },
  { label: '缺失降级正文，保留审计序号', ref: 5, events: [], degraded: [4], valid: false },
  {
    label: '投票后跨天的同席',
    ref: 6,
    events: [line(4, 'NIGHT_WOLF_CHAT', 2), line(5, 'DAY_SPEECH', 2)],
    degraded: [],
    valid: false,
  },
])('快照可解析仍要核对引用 · $label', async ({ ref, events, degraded, valid }) => {
  const user = userEvent.setup();
  const source = quote(3, ref);
  const s = ReplaySnapshotSchema.parse({
    ...snapshot,
    timeline: [source, ...events, line(10, 'FINISHED', 2)],
    thoughts: [speech(ref)],
    degraded,
  }) as ReplaySnapshot;
  render(<ReplayPage snapshot={s} initialCurtainOpen={false} onRestart={() => undefined} />);
  await user.click(screen.getByRole('button', { name: source.text }));
  const detail = screen.getByRole('region', { name: '节点详情' });
  expect(detail.textContent).toContain('第一天的原话');
  expect(detail.textContent?.includes('这一条动机')).toBe(valid);
  if (!valid) expect(detail.textContent).toContain('没有与这次发言对应');
  await user.click(screen.getByRole('button', { name: '推理' }));
  const drawer = screen.getByRole('dialog', { name: '推理' });
  expect(Boolean(within(drawer).getByText('这一条动机').closest('button'))).toBe(valid);
});
it('有效遗言可转入次夜，普通发言不能套用这个例外', () => {
  for (const phase of ['DAY_LAST_WORDS', 'DAY_SPEECH']) {
    const source = quote(4, 7, phase);
    const s = {
      ...snapshot,
      timeline: [source, line(6, 'NIGHT_WOLF_CHAT', 2)],
      thoughts: [speech(7)],
    };
    expect(Boolean(recordedThought(s, source, 7))).toBe(phase === 'DAY_LAST_WORDS');
  }
});
it('投票引用单独核对目标、日期、同轮和降级，保留其他人之后的独立降级', () => {
  const source = vote(14, 8);
  const s = { ...snapshot, timeline: [line(6, 'DAY_VOTE'), source], thoughts: [why(8)] };
  expect(recordedThought(s, source, 8)?.reason).toBe('投票时的理由');
  expect(recordedThought({ ...s, thoughts: [why(8, '投 4 号')] }, source, 8)).toBeNull();
  expect(recordedThought({ ...s, degraded: [7] }, source, 8)).toBeNull();
  expect(recordedThought({ ...s, degraded: [11] }, source, 8)?.reason).toBe('投票时的理由');
  const other = vote(14, 8, 2);
  expect(
    recordedThought(
      {
        ...s,
        timeline: [
          line(6, 'DAY_VOTE'),
          line(9, 'NIGHT_WOLF_CHAT', 2),
          line(11, 'DAY_VOTE', 2),
          other,
        ],
      },
      other,
      8,
    ),
  ).toBeNull();
  expect(
    recordedThought(
      { ...s, timeline: [line(6, 'DAY_VOTE'), line(9, 'DAY_PK_SPEECH'), source] },
      source,
      8,
    ),
  ).toBeNull();
  const late = vote(6, 14);
  expect(
    recordedThought(
      { ...s, timeline: [late, line(10, 'DAY_SPEECH', 2)], thoughts: [why(14)] },
      late,
      14,
    ),
  ).toBeNull();
});
it('视角答复人对了但节点不符，不能展示为当前记录', async () => {
  const user = userEvent.setup();
  const read = vi.fn(async () => ({ seat: 2, seq: 6, view: gameView() }));
  const s = {
    ...snapshot,
    timeline: [
      line(6, 'DAY_SPEECH'),
      { ...line(10, 'FINISHED'), evidence: { kind: 'end' as const } },
    ],
  };
  render(
    <ReplayPage
      snapshot={s}
      initialCurtainOpen={false}
      onRestart={() => undefined}
      loadPerspective={read}
    />,
  );
  await user.click(screen.getByRole('button', { name: '视角 2号' }));
  expect(read).toHaveBeenCalledWith(2, 10);
  await act(async () => await Promise.resolve());
  expect(screen.queryByRole('region', { name: '席位视角' })).toBeNull();
});

it('原话与投票理由之间出现同日新轮起点，不能回借上一阶段的理由', () => {
  const source = vote(14, 8);
  const s = {
    ...snapshot,
    timeline: [line(6, 'DAY_SPEECH'), line(10, 'DAY_VOTE'), source],
    thoughts: [why(8)],
  };
  expect(recordedThought(s, source, 8)).toBeNull();
});

it.each([true, false])(
  '快照停在 5 号原话，首屏回顾的标题、内容和动机同属较早的 2 号，保留第 65 条动机 = %s',
  async (withLast) => {
    const user = userEvent.setup();
    const early = {
      ...line(37, 'DAY_SHERIFF_SPEECH'),
      speechSource: 'speaker',
      text: '2 号竞选发言：请听我说',
      evidence: { kind: 'speech', seat: 2, text: '请听我说', thoughtSeq: 38 },
    };
    const last = quote(64, 65);
    const s = ReplaySnapshotSchema.parse({
      ...snapshot,
      timeline: [early, last],
      thoughts: [{ ...speech(38), seat: 2, reason: '先拿警徽' }, ...(withLast ? [speech(65)] : [])],
    }) as ReplaySnapshot;
    render(<ReplayPage snapshot={s} initialCurtainOpen={false} onRestart={() => undefined} />);
    const detail = screen.getByRole('region', { name: '节点详情' });
    const selected = screen.getByRole('button', { name: last.text });
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toContain('#64');
    expect(detail.textContent).toContain('已选 5 号发言');
    expect(within(detail).getByRole('heading', { name: /另一段回顾.*竞选.*2 号/ })).toBeTruthy();
    expect(detail.textContent).toContain('请听我说');
    expect(detail.textContent).toContain('先拿警徽');
    expect(detail.textContent).not.toMatch(/第一天的原话|这一条动机/);
    const earlier = within(detail).getByRole('article', { name: /^2 号在/ });
    expect(within(earlier).getByText('2号', { selector: 'strong' })).toBeTruthy();
    await user.click(selected);
    const chosen = within(detail).getByRole('article', { name: /^5 号在/ });
    expect(within(chosen).getByText('5号', { selector: 'strong' })).toBeTruthy();
    expect(detail.textContent).not.toMatch(/另一段回顾|请听我说|先拿警徽/);
    expect(detail.textContent).toContain('第一天的原话');
    expect(detail.textContent).toContain(withLast ? '这一条动机' : '没有与这次发言对应');
    expect(selected.getAttribute('aria-pressed')).toBe('true');
  },
);

it.each([true, false])(
  '末条是未配对发言时，先按证据展示已有票型或终局，主动选择才显示原话，含唱票 = %s',
  async (withVote) => {
    const last = quote(64, 65);
    const s = ReplaySnapshotSchema.parse({
      ...snapshot,
      timeline: [...(withVote ? [vote(14, 8)] : []), last],
      thoughts: [],
    }) as ReplaySnapshot;
    const user = userEvent.setup();
    render(<ReplayPage snapshot={s} initialCurtainOpen={false} onRestart={() => undefined} />);
    const detail = screen.getByRole('region', { name: '节点详情' });
    expect(detail.textContent).toContain(
      withVote ? '首轮放逐唱票' : '没有可核实的发言对照或放逐唱票',
    );
    expect(detail.textContent).not.toContain('第一天的原话');
    await user.click(screen.getByRole('button', { name: last.text }));
    expect(detail.textContent).toContain('第一天的原话');
    expect(detail.textContent).toContain('没有与这次发言对应');
  },
);

it('CR-032 · 无来源的旧 speech 即使有配对理由也仅能按原序号回看', async () => {
  const user = userEvent.setup();
  const legacy = quote(37, 38);
  delete legacy.speechSource;
  const s = ReplaySnapshotSchema.parse({
    ...snapshot,
    timeline: [legacy, vote(44, 42)],
    thoughts: [speech(38)],
    degraded: [],
  }) as ReplaySnapshot;
  render(<ReplayPage snapshot={s} initialCurtainOpen={false} onRestart={() => undefined} />);
  const detail = screen.getByRole('region', { name: '节点详情' });
  expect(detail.textContent).not.toMatch(/第一天的原话|这一条动机|回看投票前原话/);
  const row = document.querySelector('[data-replay-seq="37"]');
  expect(row?.textContent).toContain('来源存疑');
  await user.click(screen.getByRole('button', { name: legacy.text }));
  expect(detail.textContent).toContain(legacy.text);
  expect(detail.textContent).toContain('来源存疑');
  expect(detail.querySelector('.os-compare')).toBeNull();
  expect(detail.textContent).not.toContain('这一条动机');
  const rowSource = s.timeline[0];
  if (!rowSource) throw new Error('缺少旧发言');
  expect(recordedThought(s, rowSource, 38)).toBeNull();
});

it('选中的发言就是首个有效配对时，不把它标成另一条记录', () => {
  const s = ReplaySnapshotSchema.parse({
    ...snapshot,
    timeline: [quote(64, 65)],
    thoughts: [speech(65)],
  }) as ReplaySnapshot;
  render(<ReplayPage snapshot={s} initialCurtainOpen={false} onRestart={() => undefined} />);
  const detail = screen.getByRole('region', { name: '节点详情' });
  expect(detail.textContent).toContain('第一天的原话');
  expect(detail.textContent).toContain('这一条动机');
  expect(detail.textContent).not.toContain('另一段回顾');
});
