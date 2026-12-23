import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PresentedSeat } from '@client/board-presentation';
import { assignCharacters } from '@client/characters/roster';
import { SeatRoster } from '@client/components/SeatRoster';
import { SEAT_IDS } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';

const characters = assignCharacters(13);

function seats(speaker: number | null): PresentedSeat[] {
  return SEAT_IDS.map((seat) => ({
    seat,
    alive: seat !== 5,
    isSelf: seat === 1,
    speaking: seat === speaker,
    sheriff: seat === 4,
    hasSpoken: false,
  }));
}

// 只模拟可滚动的几何量。自然视口、脸部和标签的裁切由 Chrome 验收。
function strip(card = 72, width = card * 5, resumeWidth = 0) {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return this.tagName === 'UL'
      ? width - (this.hasAttribute('data-paused') ? resumeWidth : 0)
      : card;
  });
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(card * 9);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(card);
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return ((Number(this.dataset.seat) || 1) - 1) * card;
  });
  const roster = (speaker: number | null, game = 'first') => (
    <SeatRoster key={game} characters={characters} seats={seats(speaker)} thinkingSeat={9} />
  );
  const { rerender } = render(roster(4));
  return {
    list: screen.getByRole('list'),
    next: (speaker: number | null, game?: string) => rerender(roster(speaker, game)),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RFC-036 · 席位条只跟随当前可见发言人', () => {
  it.each([
    [62, 360],
    [68, 390],
  ])('靠近首尾时贴边，避免首屏从半张头像开始（席宽 %d）', (card, width) => {
    const { list, next } = strip(card, width);
    expect(list.scrollLeft).toBe(0);
    next(6);
    expect(list.scrollLeft).toBe(card * 9 - width);
    next(5);
    expect(list.scrollLeft).toBe((card * 9 - width) / 2);
    next(4);
    expect(list.scrollLeft).toBe(0);
  });

  it('程序滚动不暂停，播报间隙与只有思考提示时原地等待', () => {
    const { list, next } = strip();
    expect(list.scrollLeft).toBe(72);
    fireEvent.scroll(list);
    next(null);
    expect(list.scrollLeft).toBe(72);
    next(9);
    expect(list.scrollLeft).toBe(288);
    fireEvent.scroll(list);
    next(1);
    expect(list.scrollLeft).toBe(0);
    expect(screen.queryByRole('button', { name: '回到当前' })).toBeNull();
  });

  it('首次按 End 时按“回到当前”按钮占位后的可见宽度显示完整末席', () => {
    const { list, next } = strip(62, 360, 48);
    fireEvent.keyDown(list, { key: 'End' });
    expect(list.scrollLeft + list.clientWidth).toBe(list.scrollWidth);
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    next(1);
    expect(list.scrollLeft + list.clientWidth).toBe(list.scrollWidth - 62);
  });

  it('左右键按席浏览，首尾键只在席位条里跳，换两人后由本人恢复跟随', () => {
    const { list, next } = strip();
    expect(list.tabIndex).toBe(0);
    list.focus();
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(list.scrollLeft).toBe(144);
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(list.scrollLeft).toBe(72);
    fireEvent.keyDown(list, { key: 'End' });
    expect(list.scrollLeft).toBe(288);
    fireEvent.keyDown(list, { key: 'Home' });
    expect(list.scrollLeft).toBe(0);
    next(8);
    next(7);
    expect(list.scrollLeft).toBe(0);
    const resume = screen.getByRole('button', { name: '回到当前' });
    resume.focus();
    fireEvent.click(resume);
    expect(document.activeElement).toBe(list);
    expect(list.scrollLeft).toBe(288);
    next(5);
    expect(list.scrollLeft).toBe(144);
  });

  it('触摸横滑后不抢位置，主动恢复时没有发言人就等下一句', () => {
    const { list, next } = strip();
    fireEvent.touchStart(list, { touches: [{ clientX: 195, clientY: 30 }] });
    fireEvent.touchMove(list, { touches: [{ clientX: 90, clientY: 31 }] });
    list.scrollLeft = 177;
    fireEvent.scroll(list);
    fireEvent.touchEnd(list);
    next(1);
    next(2);
    next(null);
    expect(list.scrollLeft).toBe(177);
    fireEvent.click(screen.getByRole('button', { name: '回到当前' }));
    expect(list.scrollLeft).toBe(177);
    next(6);
    expect(list.scrollLeft).toBe(216);
  });

  it('单击头像不暂停，横向滚轮暂停，换局重置', () => {
    const { list, next } = strip();
    fireEvent.click(screen.getAllByRole('listitem')[0] ?? list);
    next(8);
    expect(list.scrollLeft).toBe(288);
    fireEvent.wheel(list, { deltaX: -72 });
    list.scrollLeft = 216;
    fireEvent.scroll(list);
    next(1);
    expect(list.scrollLeft).toBe(216);
    next(5, 'second');
    expect(screen.getByRole('list').scrollLeft).toBe(144);
    expect(screen.queryByRole('button', { name: '回到当前' })).toBeNull();
  });

  it('公开自曝和遗言均保留文字，警徽跟着真实席位，遗言阶段不抢先写成观战', () => {
    const publicEvents: EventEnvelope[] = [
      {
        type: 'SELF_EXPOSE',
        gameId: 'one',
        seq: 1,
        ts: 1,
        visibleTo: 'public',
        payload: { seat: 5 },
      },
    ];
    const dead = seats(1).map((seat) => (seat.isSelf ? { ...seat, alive: false } : seat));
    render(<SeatRoster characters={characters} seats={dead} publicEvents={publicEvents} />);
    const me = screen.getByRole('listitem', { name: /1 号.*发表遗言 · 已出局/ });
    expect(within(me).queryByText(/观战/)).toBeNull();
    const exposed = screen.getByRole('listitem', { name: /5 号.*已出局.*自曝/ });
    expect(within(exposed).getByText(/自曝/)).toBeTruthy();
    expect(screen.getByRole('listitem', { name: /4 号.*警长 · 1\.5 票/ })).toBeTruthy();
    expect(screen.getAllByText(/自曝/)).toHaveLength(1);
  });

  it('私有信封与无座号的旧事件都不能标记自曝', () => {
    const event: EventEnvelope = {
      type: 'SELF_EXPOSE',
      gameId: 'one',
      seq: 1,
      ts: 1,
      visibleTo: 'wolves',
      payload: { seat: 5 },
    };
    render(
      <SeatRoster
        characters={characters}
        seats={seats(null)}
        publicEvents={[event, { ...event, seq: 2, visibleTo: 'public', payload: {} }]}
      />,
    );
    expect(screen.queryByText(/自曝/)).toBeNull();
    expect(screen.queryByRole('listitem', { name: /自曝/ })).toBeNull();
  });
});
