import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SpeechFeed } from '@client/components/SpeechFeed';

const chat = Array.from({ length: 4 }, (_, i) => ({ id: i + 1, seat: 8, text: '队友 ' + i }));
const publicLines = Array.from({ length: 7 }, (_, i) => ({
  id: i + 5,
  seat: 4,
  text: '公开 ' + i,
}));
const openChat = () => fireEvent.click(screen.getByRole('tab', { name: /狼队讨论/ }));
const openPublic = () => fireEvent.click(screen.getByRole('tab', { name: '公开发言' }));
const list = () => screen.getByRole('list');

function readAt(offset: number) {
  const feed = list();
  Object.defineProperty(feed, 'scrollHeight', { value: 650, configurable: true });
  Object.defineProperty(feed, 'clientHeight', { value: 100, configurable: true });
  feed.scrollTop = offset;
  fireEvent.scroll(feed);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('手机记录的实时状态和分栏阅读', () => {
  it('只有主动展开、切换频道和回到最新才向外请求阅读空间', () => {
    const onRead = vi.fn();
    const panel = (lines = publicLines, wolfActive = false) => (
      <SpeechFeed lines={lines} wolfLines={chat} wolfActive={wolfActive} onRead={onRead} />
    );
    const { rerender } = render(panel());
    rerender(panel(publicLines, true));
    rerender(panel());
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    expect(onRead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /展开记录/ }));
    expect(onRead).toHaveBeenCalledTimes(1);
    openChat();
    openPublic();
    expect(onRead).toHaveBeenCalledTimes(3);
    readAt(50);
    rerender(panel([...publicLines, { id: 12, seat: 7, text: '新的一条' }]));
    expect(onRead).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole('button', { name: /有新发言/ }));
    expect(onRead).toHaveBeenCalledTimes(4);
  });

  it('收起不隐藏思考与异常，恢复后不再提示', () => {
    const { rerender } = render(<SpeechFeed lines={publicLines} thinkingSeat={4} />);
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('4 号正在思考…')).toBeTruthy();
    rerender(<SpeechFeed lines={publicLines} streamError />);
    expect(screen.getByText(/正在自动同步最新发言/)).toBeTruthy();
    expect(screen.queryByText(/正在思考/)).toBeNull();
    rerender(<SpeechFeed lines={publicLines} />);
    expect(screen.queryByText(/正在自动同步/)).toBeNull();
    expect(screen.getByRole('button', { name: /展开记录/ })).toBeTruthy();
  });

  it('4 条狼聊与 7 条公开发言独立记住位置，切换不误报，新增与暂时隐藏的尾行只算一次', () => {
    const { rerender } = render(<SpeechFeed lines={publicLines} wolfLines={chat} />);
    openChat();
    readAt(30);
    openPublic();
    expect(screen.queryByText(/有新发言/)).toBeNull();
    readAt(95);
    openChat();
    expect(list().scrollTop).toBe(30);
    expect(screen.queryByText(/有新发言/)).toBeNull();
    const updated = [...publicLines, { id: 12, seat: 6, text: '新增发言' }];
    rerender(<SpeechFeed lines={updated} wolfLines={chat} />);
    expect(screen.queryByText(/有新发言/)).toBeNull();
    openPublic();
    expect(list().scrollTop).toBe(95);
    expect(screen.getByText(/有新发言 · 1 条/)).toBeTruthy();
    rerender(<SpeechFeed lines={publicLines} wolfLines={chat} />);
    expect(screen.queryByText(/有新发言/)).toBeNull();
    rerender(<SpeechFeed lines={updated} wolfLines={chat} />);
    fireEvent.click(screen.getByRole('button', { name: /有新发言 · 1 条/ }));
    openChat();
    expect(list().scrollTop).toBe(30);
    expect(screen.queryByText(/有新发言/)).toBeNull();
  });

  it('轮次切回公开时保留狼聊离开前的进度，不把私聊当作公开新增', () => {
    const { rerender } = render(<SpeechFeed lines={publicLines} wolfLines={chat} wolfActive />);
    expect(list().getAttribute('aria-label')).toBe('狼队发言记录');
    readAt(84);
    const next = [...chat, { id: 12, seat: 7, text: '队友更新' }];
    rerender(<SpeechFeed lines={publicLines} wolfLines={next} />);
    expect(list().getAttribute('aria-label')).toBe('公开发言记录');
    expect(screen.queryByText('队友更新')).toBeNull();
    expect(screen.queryByText(/有新发言/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    fireEvent.click(screen.getByRole('button', { name: /展开记录/ }));
    openChat();
    expect(list().scrollTop).toBe(84);
    expect(screen.getByText(/有新发言 · 1 条/)).toBeTruthy();
  });

  it('平滑跳到旧话刚离开末尾一像素时收到新句，保留未读，主动按 End 才跟随', () => {
    const { rerender } = render(<SpeechFeed lines={publicLines.slice(0, -1)} />);
    readAt(550);
    rerender(<SpeechFeed lines={publicLines} />);
    readAt(550);
    const first = list().firstElementChild;
    if (!first) throw new Error('测试缺少第一条原话');
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -540, 100, 24));
    const jump = { seq: 5 };
    rerender(<SpeechFeed lines={publicLines} jump={jump} />);
    readAt(549);
    const more = [...publicLines, { id: 12, seat: 6, text: '新一句' }];
    rerender(<SpeechFeed lines={more} jump={jump} />);
    expect(screen.getByText(/有新发言 · 1 条/)).toBeTruthy();

    fireEvent.keyDown(list(), { key: 'End' });
    rerender(<SpeechFeed lines={[...more, { id: 13, seat: 7, text: '又一句' }]} jump={jump} />);
    expect(screen.queryByText(/有新发言/)).toBeNull();
  });

  it('同一句重复跳转时重新取动效偏好，展开公开记录并保留原来的私聊位置', () => {
    const original = HTMLElement.prototype.scrollIntoView;
    const jumpToLine = vi.fn();
    HTMLElement.prototype.scrollIntoView = jumpToLine;
    let reduce = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduce && query === '(prefers-reduced-motion: reduce)',
    }));
    try {
      const { rerender } = render(<SpeechFeed lines={publicLines} wolfLines={chat} />);
      openChat();
      readAt(19);
      fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
      const jump = () =>
        rerender(<SpeechFeed lines={publicLines} wolfLines={chat} jump={{ seq: 5 }} />);
      jump();
      expect(list().getAttribute('aria-label')).toBe('公开发言记录');
      expect(jumpToLine).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
      reduce = true;
      jump();
      expect(jumpToLine).toHaveBeenCalledTimes(2);
      expect(jumpToLine).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'instant' }));
      openChat();
      expect(list().scrollTop).toBe(19);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});
