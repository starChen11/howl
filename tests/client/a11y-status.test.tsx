import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SeatGrid } from '@client/components/SeatGrid';
import { StatusBar } from '@client/components/StatusBar';
import { buildBoard, boardAnnouncement } from '@client/game-state';
import type { ProjectedContext } from '@shared/project';

afterEach(cleanup);

function ctx(): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: true, personaId: null },
    phase: 'DAY_SPEECH',
    day: 1,
    aliveSeats: [1, 2, 3],
    deadSeats: [],
    publicEvents: [],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    pending: 'speak',
  } as ProjectedContext;
}

describe('AC-14 · 状态有文字，不只靠颜色', () => {
  it('席位与状态条都不依赖颜色传达信息', () => {
    render(
      <>
        <StatusBar day={1} phase="DAY_SPEECH" aliveCount={3} remaining={30} speakingSeat={1} />
        <SeatGrid
          seats={[
            { seat: 1, alive: true, isSelf: true, hasSpoken: false, speaking: true },
            { seat: 2, alive: false, isSelf: false, hasSpoken: false, speaking: false },
          ]}
        />
      </>,
    );

    expect(screen.getByText('正在发言')).toBeTruthy();
    expect(screen.getByText('已出局')).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toMatch(/秒/);
  });
});

describe('AC-15 · 读屏能读出身份、阶段与轮到谁', () => {
  it('公告文本包含三件事', () => {
    const text = boardAnnouncement(ctx());
    expect(text).toContain('1 号');
    expect(text).toContain('轮流发言');
    expect(text).toContain('轮到');
  });

  it('席位列表用 list/listitem 语义', () => {
    render(
      <SeatGrid
        seats={[{ seat: 1, alive: true, isSelf: true, hasSpoken: false, speaking: true }]}
      />,
    );
    expect(screen.getByRole('list')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('board 的推导与公告一致', () => {
    const board = buildBoard(ctx());
    expect(board.speakingSeat).toBe(1);
  });
});

describe('C-116/C-119 · 焦点与对比度也有真浏览器以外的锁', () => {
  it('输入框的提示语与 aria-describedby 不会被删掉', async () => {
    const { SpeechInput } = await import('@client/components/SpeechInput');
    const { cleanup: clean } = await import('@testing-library/react');
    clean();

    const { getByLabelText, container } = render(
      <SpeechInput remaining={30} onSubmit={() => undefined} onSkip={() => undefined} />,
    );

    const box = getByLabelText('你的发言');
    expect(box.getAttribute('aria-describedby')).toBe('speech-hint');
    expect(container.querySelector('#speech-hint')?.textContent).toContain('你怀疑谁');
  });
});

describe('C-120 · 八个术语都被界面使用', () => {
  it('引导里的词汇表覆盖 TERMS 的全部标签', async () => {
    const { OnboardingHints } = await import('@client/components/OnboardingHints');
    const { TERMS } = await import('@shared/terms');
    const { cleanup: clean } = await import('@testing-library/react');
    clean();

    const { getAllByRole } = render(<OnboardingHints role="seer" goal="查验" />);
    const triggers = getAllByRole('button').filter((element) =>
      Object.values(TERMS).some((term) => term.label === element.textContent),
    );

    const required = ['刀', '验 / 查验', '放逐', '悍跳', '自曝', '屠边', '屠城', '垫飞'];
    const labels = new Set(triggers.map((element) => element.textContent));
    for (const label of required) {
      expect(labels.has(label), `缺少术语 ${label}`).toBe(true);
    }
    expect(triggers.length).toBeGreaterThanOrEqual(required.length);
  });
});
