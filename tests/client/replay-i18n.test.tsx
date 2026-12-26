import { whenLabel } from '@client/replay-helpers';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ThoughtCard } from '@client/components/ThoughtCard';
import { Timeline } from '@client/components/Timeline';
import { eventTypeLabel, localizeChoiceText } from '@client/replay-labels';

afterEach(cleanup);

describe('RFC-026 · 复盘玩家语言', () => {
  it('事件枚举翻成中文，未知事件有中文兜底', () => {
    expect(eventTypeLabel('SHERIFF_ELECTION_STARTED')).toBe('警长竞选开始');
    expect(eventTypeLabel('WOLF_CHAT_POSTED')).toBe('狼队聊天');
    expect(eventTypeLabel('SOME_FUTURE_EVENT')).toBe('其他事件');
  });

  it('推理卡不显示第 N 步、英文角色或方向词', () => {
    render(
      <ThoughtCard
        when="第 1 天 · 竞选发言"
        thought={{
          seq: 17,
          seat: 3,
          kind: 'speech',
          reason: '先看 2 号。',
          chose: '从 1 号开始（方向：counterclockwise）',
          claim: { role: 'seer', checks: [] },
        }}
      />,
    );

    expect(screen.getByText('第 1 天 · 竞选发言')).toBeTruthy();
    expect(screen.getByText(/预言家/)).toBeTruthy();
    expect(screen.getByText(/逆时针/)).toBeTruthy();
    expect(screen.getByLabelText(/3 号在.*的推理/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/第 17 步|seer|counterclockwise/);
    expect(localizeChoiceText('（方向：clockwise）')).toContain('顺时针');
  });

  it('降级时间线用白话解释，且可以展开看到原因', async () => {
    render(
      <Timeline
        entries={[
          {
            seq: 9,
            day: 2,
            phase: 'DAY_SPEECH',
            text: '5 号发言降级，等待超时，系统代发',
            degradation: {
              seat: 5,
              reason: 'timeout',
              reasonLabel: '等待超时',
              phase: 'DAY_SPEECH',
              action: 'speech',
              speechSeq: 8,
              source: 'system',
              fallbackText: '先听。',
              detail: '等待超时，系统代发，不构成本人原话。替代发言为先听。',
            },
          },
        ]}
        degraded={[9]}
      />,
    );
    expect(screen.getByText('5 号发言降级，等待超时，系统代发')).toBeTruthy();
    const summary = screen.getByText('为什么降级？');
    await userEvent.setup().click(summary);
    expect(summary.closest('details')?.open).toBe(true);
    expect(summary.closest('details')?.textContent).toMatch(/等待超时.*系统.*先听/);
  });
});

it('RFC-037 · 旧推理早于第一条可见记录时不能借用未来的日期', () => {
  const t = [{ seq: 7, day: 3, phase: 'DAY_VOTE', text: '唱票' }];
  expect(whenLabel(5, t)).toBe('时间未知');
  expect(whenLabel(8, [])).toBe('时间未知');
  expect(whenLabel(7, t)).toBe('第 3 天');
  expect(whenLabel(5, [{ seq: 1, day: 0, phase: 'SETUP', text: '分配身份' }])).toBe('开局');
});

it('RFC-037 · 操作降级的展开说明不捏造替代发言，旧记录保留通用说明', async () => {
  const raw = '4 号行动降级，系统已按该阶段合法默认动作补齐';
  render(
    <Timeline
      entries={[
        { seq: 1, day: 1, phase: 'DAY_VOTE', text: raw },
        { seq: 2, day: 2, phase: 'DAY_VOTE', text: '5 号降级' },
      ]}
      degraded={[1, 2]}
    />,
  );
  const user = userEvent.setup();
  const summaries = screen.getAllByText('为什么降级？');
  expect(summaries).toHaveLength(2);
  for (const summary of summaries) {
    await user.click(summary);
    const details = summary.closest('details');
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain('原因未知');
    expect(details?.textContent).not.toMatch(/超时|调用失败|补票/);
    expect(details?.textContent).not.toContain('用一句短话补位');
    await user.click(summary);
    expect(details?.open).toBe(false);
  }
  expect(screen.getByText(raw)).toBeTruthy();
  expect(summaries[0]?.closest('details')?.textContent).toContain('动作未知');
  expect(summaries[1]?.closest('details')?.textContent).toContain('按原记录');
});
