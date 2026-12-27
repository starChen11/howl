import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ReplayPage } from '@client/pages/ReplayPage';
import type { ReplaySnapshot, ThoughtEntry, TimelineEntry } from '@shared/replay';
import { ReplaySnapshotSchema } from '@shared/replay-schema';
import { snapshot as baseSnapshot } from '../helpers/postmortem-voice';

afterEach(cleanup);

const seats = baseSnapshot.seats.map((seat) =>
  seat.seat === 5 ? { ...seat, role: 'seer', roleLabel: '预言家' } : seat,
);

const line = (seq: number, phase: string, text: string) => ({ seq, day: 1, phase, text });

function buildSnapshot(speech: TimelineEntry, thoughts: ThoughtEntry[]): ReplaySnapshot {
  const timeline: TimelineEntry[] = [
    speech,
    line(6, 'DAY_VOTE', '进入放逐投票'),
    {
      ...line(7, 'DAY_VOTE', '唱票 #7'),
      evidence: {
        kind: 'ballot',
        votes: [
          { seat: 2, target: 3, halfVotes: 2 },
          { seat: 5, target: 3, halfVotes: 2 },
        ],
        sheriffSeat: null,
      },
    },
    line(8, 'DAY_LYNCH', '进入放逐'),
    {
      ...line(9, 'DAY_LYNCH', '3 号出局（被放逐）'),
      evidence: { kind: 'exile', seat: 3, ballotSeq: 7 },
    },
    { ...line(10, 'FINISHED', '对局结束：狼人全部出局'), evidence: { kind: 'end' } },
  ];
  return ReplaySnapshotSchema.parse({
    ...baseSnapshot,
    seats,
    timeline,
    thoughts,
    degraded: [],
  }) as ReplaySnapshot;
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

describe('CR-032 · 复盘手选与投前的同源发言对照', () => {
  const rawQuote = '先听警上归票。';
  const rawLine = `5 号发言：${rawQuote}`;

  it.each([
    {
      label: '单改 evidence.seat 为 4 号',
      seat: 4,
      evidenceText: rawQuote,
      reason: '四号伪造动机',
    },
    {
      label: '单改 evidence.text 与原句矛盾',
      seat: 5,
      evidenceText: '我改口投三号。',
      reason: '五号伪造动机',
    },
  ])(
    '已释放记录署名或原句矛盾不得当作可信原话 · $label',
    async ({ seat, evidenceText, reason }) => {
      const speech: TimelineEntry = {
        ...line(3, 'DAY_SPEECH', rawLine),
        speechSource: 'speaker',
        evidence: { kind: 'speech', seat, text: evidenceText, thoughtSeq: 4 },
      };
      const snapshot = buildSnapshot(speech, [{ seq: 4, seat, kind: 'speech', reason, chose: '' }]);
      const user = openPage(snapshot);
      const detail = detailBox();

      expect(detail.querySelector('.os-compare')).toBeNull();
      expect(within(detail).queryByRole('article')).toBeNull();
      expect(within(detail).queryByRole('button', { name: /回看投票前原话/ })).toBeNull();
      expect(detail.textContent).not.toContain(reason);
      expect(detail.textContent).not.toContain(evidenceText);
      expect(rowOf(3).textContent).toContain(rawLine);
      expect(within(rowOf(3)).getByText('来源存疑')).toBeTruthy();

      const inspector = screen.getByRole('region', { name: '发言与内心 OS 对照' });
      expect(within(inspector).queryByRole('button', { name: '定位到节点 #3' })).toBeNull();
      const unlinked = within(inspector).getByText(reason).closest('article');
      expect(unlinked?.querySelector('.os-compare__bubble--public')).toBeNull();

      await user.click(within(detail).getByRole('button', { name: /查看本轮票型/ }));
      expect(rowBtn(7).getAttribute('aria-pressed')).toBe('true');
      expect(within(detail).getByRole('region', { name: '放逐票型' })).toBeTruthy();
      expect(within(detail).queryByRole('button', { name: /回看投票前原话/ })).toBeNull();
      expect(detail.querySelector('.os-compare')).toBeNull();
      expect(detail.textContent).not.toContain(reason);

      await user.click(rowBtn(3));
      expect(rowBtn(3).getAttribute('aria-pressed')).toBe('true');
      expect(detail.textContent).toContain('#3');
      expect(detail.textContent).toContain(rawLine);
      expect(detail.textContent).toContain('来源存疑');
      expect(detail.querySelector('.os-compare')).toBeNull();
      expect(within(detail).queryByRole('article')).toBeNull();
      expect(detail.textContent).not.toMatch(/4 号的原话|5 号的原话|已选 [45] 号发言/);
      expect(detail.textContent).not.toContain(reason);
      if (evidenceText !== rawQuote) expect(detail.textContent).not.toContain(evidenceText);

      await user.click(screen.getByRole('button', { name: '推理' }));
      const drawer = screen.getByRole('dialog', { name: '推理' });
      expect(within(drawer).getByText(reason).closest('button')).toBeNull();
    },
  );

  it('一致的真实同文且原话含引用公告仍可在首屏、投前回查与手选对照出现', async () => {
    const quoted = '刚才公告说「警长票型：4→2」，4 号发言：先出 3 号，但我看 3 号是好人。';
    const reason = '对照公告核实票型';
    const speech: TimelineEntry = {
      ...line(3, 'DAY_SPEECH', `5 号发言：${quoted}`),
      speechSource: 'speaker',
      evidence: { kind: 'speech', seat: 5, text: quoted, thoughtSeq: 4 },
    };
    const snapshot = buildSnapshot(speech, [
      { seq: 4, seat: 5, kind: 'speech', reason, chose: '' },
    ]);
    const user = openPage(snapshot);
    const detail = detailBox();

    expect(within(rowOf(3)).queryByText('来源存疑')).toBeNull();
    const firstCard = within(detail).getByRole('article', { name: /^5 号在/ });
    expect(within(firstCard).getByText('5号', { selector: 'strong' })).toBeTruthy();
    expect(firstCard.textContent).toContain('预言家');
    expect(firstCard.textContent).toContain(quoted);
    expect(firstCard.textContent).toContain(reason);

    await user.click(within(detail).getByRole('button', { name: /查看本轮票型/ }));
    expect(rowBtn(7).getAttribute('aria-pressed')).toBe('true');
    const inspector = screen.getByRole('region', { name: '发言与内心 OS 对照' });
    expect(within(inspector).getByRole('button', { name: '定位到节点 #3' })).toBeTruthy();
    const listCard = within(inspector).getByText(reason).closest('article');
    expect(listCard?.querySelector('.os-compare__bubble--public')?.textContent).toContain(quoted);

    await user.click(within(detail).getByRole('button', { name: /回看投票前原话 · 5号/ }));
    expect(rowBtn(3).getAttribute('aria-pressed')).toBe('true');
    expect(detail.textContent).toContain('#3');
    expect(detail.textContent).not.toContain('来源存疑');
    expect(within(detail).getByRole('article', { name: /^5 号在/ }).textContent).toContain(quoted);

    await user.click(rowBtn(7));
    await user.click(rowBtn(3));
    const picked = within(detail).getByRole('article', { name: /^5 号在/ });
    expect(picked.textContent).toContain(quoted);
    expect(picked.textContent).toContain(reason);

    await user.click(screen.getByRole('button', { name: '推理' }));
    const drawer = screen.getByRole('dialog', { name: '推理' });
    expect(within(drawer).getByText(reason).closest('button')).toBeTruthy();
  });
});
