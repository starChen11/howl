import { StrictMode, useState } from 'react';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { EventPanel, buildPanelEntries } from '@client/components/EventPanel';
import { Journal } from '@client/components/Journal';
import { Notepad, notepadKey } from '@client/components/Notepad';
import { SpeechFeed } from '@client/components/SpeechFeed';
import { ballotRounds } from '../fixtures/ballot-rounds';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const page = (name: string) => screen.getByRole('tab', { name });
const click = (name: string) => fireEvent.click(page(name));
const display = ballotRounds(false).pk.view;
const feed = <SpeechFeed lines={[{ id: 2, seat: 3, text: '先听一下。' }]} />;

it('手账三页使用同一局。菜单与手账中的私人笔记可互相接着写，换局隔离', () => {
  const ui = (gameId: string) => (
    <>
      <Journal gameId={gameId} display={display} jump={null} onJump={vi.fn()}>
        {feed}
      </Journal>
      <Notepad gameId={gameId} />
    </>
  );
  const { rerender } = render(ui('first'));
  expect(page('发言记录').getAttribute('aria-selected')).toBe('true');
  click('笔记');
  const notes = () => screen.getByRole('textbox', { name: '本局笔记' }) as HTMLTextAreaElement;
  const menu = () => screen.getByRole('textbox', { name: '记事板内容' }) as HTMLTextAreaElement;
  fireEvent.change(notes(), { target: { value: '只记手账' } });
  expect(menu().value).toBe('只记手账');
  click('票型');
  fireEvent.change(menu(), { target: { value: '菜单又写了一句' } });
  click('笔记');
  expect(notes().value).toBe('菜单又写了一句');
  expect(localStorage.getItem(notepadKey('first'))).toBe('菜单又写了一句');
  rerender(ui('second'));
  click('笔记');
  expect(notes().value).toBe('');
  expect(menu().value).toBe('');
});

it.each([true, false])('票型只取公开的唱票，最近的原话在唱票之前，警长 %s', (sheriff) => {
  const { pk } = ballotRounds(sheriff);
  const onJump = vi.fn();
  render(
    <Journal gameId="table" display={pk.view} jump={null} onJump={onJump}>
      {feed}
    </Journal>,
  );
  click('票型');
  const page = within(screen.getByRole('tabpanel', { name: '票型' }));
  expect(page.getAllByRole('listitem')).toHaveLength(1);
  const latest = pk.view.publicEvents
    .filter((e) => e.type === 'SPEECH' || e.type === 'SHERIFF_SPEECH')
    .at(-1);
  expect(latest).toBeDefined();
  fireEvent.click(page.getByRole('button', { name: /查看原话/ }));
  expect(onJump).toHaveBeenCalledWith(latest?.seq);
});

it('只有票后发言时禁用定位，不能跳到之后的句子', () => {
  const events = display.publicEvents;
  const vote = events.find((e) => e.type === 'VOTE_REVEALED');
  const speech = events.find((e) => e.type === 'SPEECH');
  if (!vote || !speech) throw Error('缺少公开事件');
  const withoutPrior = { ...display, publicEvents: [vote, { ...speech, seq: vote.seq + 1 }] };
  render(
    <Journal gameId="table" display={withoutPrior} jump={null} onJump={vi.fn()}>
      {feed}
    </Journal>,
  );
  click('票型');
  expect(screen.getByRole('button', { name: /没有更早的公开发言/ }).hasAttribute('disabled')).toBe(
    true,
  );
});

it('禁用本地存储时，严格模式下菜单与手账仍可读写同一份草稿', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('存储不可用');
  });
  const note = (menu: boolean) => (
    <StrictMode>
      <Notepad gameId="same" journal />
      {menu && <Notepad gameId="same" />}
    </StrictMode>
  );
  const { rerender } = render(note(false));
  fireEvent.change(screen.getByLabelText('本局笔记'), { target: { value: '只在本局可读' } });
  rerender(note(true));
  expect((screen.getByLabelText('记事板内容') as HTMLTextAreaElement).value).toBe('只在本局可读');
  fireEvent.change(screen.getByLabelText('记事板内容'), { target: { value: '菜单补充' } });
  rerender(note(false));
  expect((screen.getByLabelText('本局笔记') as HTMLTextAreaElement).value).toBe('菜单补充');
});

const mobileView = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') }));
const button = (name: string) => screen.getByRole('button', { name });

it('同步异常在手机折叠入口直接可读，主动展开记录会让身份卡收回', () => {
  mobileView();
  const onRead = vi.fn();
  render(
    <Journal gameId="g" display={display} jump={null} onJump={vi.fn()} streamError onRead={onRead}>
      <SpeechFeed lines={[]} streamError />
    </Journal>,
  );
  const trigger = button('展开记录');
  expect(trigger.textContent).toContain('正在自动同步最新发言');
  expect(document.querySelectorAll('.feed__thinking--error')).toHaveLength(1);
  expect(document.querySelector('.feed__toggle')).toBe(trigger);
  expect(onRead).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  expect(onRead).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll('.feed__toggle')).toHaveLength(1);
  expect(document.querySelector('.feed__toggle')).toBe(button('收起记录'));
  expect(document.querySelectorAll('.feed__thinking--error')).toHaveLength(1);
});

it('手机手账折叠时继续显示思考者和同步异常，打开后仍能整页查阅', () => {
  mobileView();
  render(
    <Journal gameId="g" display={display} jump={null} onJump={vi.fn()} thinkingSeat={4} streamError>
      <SpeechFeed lines={[]} thinkingSeat={4} streamError />
    </Journal>,
  );
  const status = screen.getByRole('status');
  expect(status.textContent).toContain('4 号');
  expect(status.textContent).toContain('思考');
  expect(status.textContent).toContain('同步');
  fireEvent.click(button('展开记录'));
  expect(screen.getByRole('list', { name: '公开发言记录' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '收起记录' })).toHaveLength(1);
});
it('手机手账收起后恢复原页和草稿，轮到本人发言不抢焦点', async () => {
  mobileView();
  const table = (turn: boolean) => (
    <div className="app">
      <div className="app__stage-col">
        <div className="playfield">
          {turn ? <textarea id="speech" aria-label="你的发言" /> : null}
        </div>
        <Journal gameId="g" display={display} jump={null} onJump={vi.fn()}>
          {feed}
        </Journal>
      </div>
    </div>
  );
  const { rerender } = render(table(false));
  expect(screen.queryByRole('tablist', { name: '手账页' })).toBeNull();
  fireEvent.click(button('展开记录'));
  await waitFor(() => expect(document.activeElement).toBe(page('发言记录')));
  click('笔记');
  const box = screen.getByRole('textbox', { name: '本局笔记' }) as HTMLTextAreaElement;
  box.focus();
  fireEvent.change(box, { target: { value: '先听三号' } });
  box.setSelectionRange(1, 3);
  rerender(table(true));
  expect(document.activeElement).toBe(box);
  expect(document.querySelector('.playfield')?.hasAttribute('inert')).toBe(true);
  fireEvent.click(button('收起记录'));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('你的发言')));
  expect(document.querySelector('.playfield')?.hasAttribute('inert')).toBe(false);
  fireEvent.click(button('展开记录'));
  expect(page('笔记').getAttribute('aria-selected')).toBe('true');
  expect(box.value).toBe('先听三号');
  expect([box.selectionStart, box.selectionEnd]).toEqual([1, 3]);
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(button('展开记录')).toBeTruthy();
});

it.each([false, true])(
  '手机从票型跳到原话再返回，恢复原票型滚动位置和焦点，在舞台上 %s',
  async (onStage) => {
    mobileView();
    const speech = display.publicEvents.filter((e) => e.type === 'SPEECH').at(-1);
    if (!speech) throw Error('没有发言');
    const target = speech.seq;
    function Table() {
      const [jump, setJump] = useState<{ seq: number } | null>(null);
      return (
        <div className="app__stage-col">
          <div className="playfield">{onStage ? <div>唯一一条原话</div> : null}</div>
          <Journal
            gameId="g"
            display={display}
            jump={jump}
            stageSeq={onStage ? target : undefined}
            onJump={(seq) => setJump({ seq })}
          >
            <SpeechFeed
              lines={onStage ? [] : [{ id: target, seat: 3, text: '唯一一条原话' }]}
              jump={jump}
            />
          </Journal>
        </div>
      );
    }
    render(<Table />);
    fireEvent.click(button('展开记录'));
    click('票型');
    const list = screen.getByRole('list', { name: '公开票型' });
    list.scrollTop = 175;
    const source = button('查看原话');
    fireEvent.click(source);
    expect(screen.getAllByText('唯一一条原话')).toHaveLength(1);
    if (onStage) {
      expect(screen.queryByRole('tablist', { name: '手账页' })).toBeNull();
      expect(document.querySelector('.playfield')?.hasAttribute('inert')).toBe(false);
    } else {
      expect(page('发言记录').getAttribute('aria-selected')).toBe('true');
      expect(document.querySelector('.feed__line--highlight')?.textContent).toContain(
        '唯一一条原话',
      );
      // 先收回去处理回合，重开仍在原话，才能决定返回票型。
      fireEvent.click(button('收起记录'));
      fireEvent.click(button('展开记录'));
      expect(page('发言记录').getAttribute('aria-selected')).toBe('true');
    }
    fireEvent.click(button('返回票型'));
    expect(page('票型').getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(source));
    expect(list.scrollTop).toBe(175);
  },
);

it('切到手账后又从菜单发起另一次定位，不带上次票型的返回按钮', () => {
  const onJump = vi.fn();
  const table = (jump: { seq: number } | null) => (
    <Journal gameId="g" display={display} jump={jump} onJump={onJump}>
      {feed}
    </Journal>
  );
  const { rerender } = render(table(null));
  click('票型');
  fireEvent.click(button('查看原话'));
  const requested: unknown = onJump.mock.calls[0]?.[0];
  if (typeof requested !== 'number') throw Error('缺少定位请求');
  rerender(table({ seq: requested }));
  expect(button('返回票型')).toBeTruthy();
  rerender(table({ seq: 2 }));
  expect(screen.queryByRole('button', { name: '返回票型' })).toBeNull();
});

it('手账按方向键切换页签，回访时笔记只从本局本地载入', () => {
  localStorage.setItem(notepadKey('g'), '开局笔记');
  const table = (
    <Journal gameId="g" display={display} jump={null} onJump={vi.fn()}>
      {feed}
    </Journal>
  );
  const { unmount } = render(table);
  const first = page('发言记录');
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(page('票型'));
  expect(page('票型').getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(page('票型'), { key: 'End' });
  expect(document.activeElement).toBe(page('笔记'));
  expect((screen.getByLabelText('本局笔记') as HTMLTextAreaElement).value).toBe('开局笔记');
  fireEvent.change(screen.getByLabelText('本局笔记'), { target: { value: '第一天笔记' } });
  fireEvent.keyDown(page('笔记'), { key: 'ArrowRight' });
  expect(document.activeElement).toBe(first);
  unmount();
  render(table);
  fireEvent.keyDown(page('发言记录'), { key: 'ArrowLeft' });
  expect((screen.getByLabelText('本局笔记') as HTMLTextAreaElement).value).toBe('第一天笔记');
  fireEvent.keyDown(page('笔记'), { key: 'Home' });
  expect(document.activeElement).toBe(page('发言记录'));
});

it('公开事件中的遗言在播报中只展示摘要和定位，播完才写出原话', () => {
  const event = display.publicEvents[0];
  if (!event) throw Error('没有事件');
  const last = {
    ...event,
    type: 'LAST_WORDS' as const,
    seq: 502,
    payload: { seat: 4, text: '最后看好三号' },
  };
  const entries = buildPanelEntries({ ...display, publicEvents: [last] });
  const onJump = vi.fn();
  const { rerender } = render(<EventPanel entries={entries} stageSeq={502} onJump={onJump} />);
  expect(screen.queryByText(/最后看好三号/)).toBeNull();
  expect(screen.getByText(/4 号遗言/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /4 号遗言.*跳到发言/ }));
  expect(onJump).toHaveBeenCalledWith(502);
  rerender(<EventPanel entries={entries} onJump={onJump} />);
  expect(screen.getByText(/4 号遗言：最后看好三号/)).toBeTruthy();
});

it('手账收回时优先还给正在投票的已选座位，不落到同时播报中的下一句', async () => {
  mobileView();
  render(
    <div className="app">
      <div className="app__stage-col">
        <div className="playfield">
          <button className="galgame-stage__surface">下一句</button>
          <footer className="app__footer">
            <button className="target-card" aria-pressed="false">
              2 号
            </button>
            <button className="target-card" aria-pressed="true">
              3 号
            </button>
          </footer>
        </div>
        <Journal gameId="g" display={display} jump={null} onJump={vi.fn()}>
          {feed}
        </Journal>
      </div>
    </div>,
  );
  fireEvent.click(button('展开记录'));
  fireEvent.click(button('收起记录'));
  await waitFor(() => expect(document.activeElement).toBe(button('3 号')));
});

it('从手机手账切到桌面后立刻按 Esc，布局事件尚未送达也应交给菜单', () => {
  let phone = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query.includes('max-width'),
  }));
  const menu = vi.fn();
  render(
    <div onKeyDown={menu}>
      <Journal gameId="resize" display={display} jump={null} onJump={vi.fn()}>
        {feed}
      </Journal>
    </div>,
  );
  fireEvent.click(screen.getByRole('button', { name: '展开记录' }));
  const active = page('发言记录');
  phone = false;
  fireEvent.keyDown(active, { key: 'Escape' });
  expect(menu).toHaveBeenCalledTimes(1);
  expect(page('发言记录')).toBe(active);
});
