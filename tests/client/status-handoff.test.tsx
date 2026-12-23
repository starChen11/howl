import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { StatusBar } from '@client/components/StatusBar';

afterEach(cleanup);
const model = 'example/Qwen3-235B-A22B-Instruct-2507-long-context';
const base = {
  day: 1,
  aliveCount: 9,
  speakingSeat: null,
  remaining: 58,
  sheriffSeat: null,
  badge: 'none',
} as const;

it.each([
  'NIGHT',
  'NIGHT_WOLF_CHAT',
  'DAY_SHERIFF_SIGNUP',
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_WITHDRAW',
  'DAY_SHERIFF_PK',
  'DAY_SHERIFF_VOTE',
  'DAY_SHERIFF_RUNOFF',
])('结果未定时不提前宣布无警长 · %s', (phase) => {
  render(<StatusBar {...base} phase={phase} aiMode="scripted" />);
  const facts = screen.getByRole('banner').textContent;
  expect(facts).not.toContain('本局无警长');
  expect(facts).toContain(phase.startsWith('NIGHT') ? '尚未产生' : '竞选中');
  expect(facts).toContain('离线演示');
  expect(screen.getByRole('timer').getAttribute('aria-live')).toBe('off');
});

it('当选、移交、撕徽、流选和旧投影分别表达，模型名完整', () => {
  const props = { ...base, phase: 'DAY_SPEECH', aiMode: 'model', aiModel: model } as const;
  const { rerender } = render(<StatusBar {...props} sheriffSeat={4} badge="held" />);
  const facts = () => screen.getByRole('banner').textContent;
  expect(facts()).toContain(model);
  expect(facts()).toContain('4 号（1.5 票）');
  rerender(<StatusBar {...props} phase="DAY_BADGE_TRANSFER" sheriffSeat={4} badge="held" />);
  expect(facts()).toContain('移交');
  rerender(<StatusBar {...props} sheriffSeat={6} badge="held" />);
  expect(facts()).toContain('6 号（1.5 票）');
  rerender(<StatusBar {...props} badge="destroyed" />);
  expect(facts()).toContain('警徽已撕');
  rerender(<StatusBar {...props} />);
  expect(facts()).toContain('本局无警长');
  rerender(<StatusBar {...props} sheriffSeat={undefined} badge={undefined} />);
  expect(facts()).toContain('尚未产生');
});
