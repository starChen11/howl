import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { EventPanel, buildPanelEntries } from '@client/components/EventPanel';
import { StatusBar } from '@client/components/StatusBar';
import type { SeatId } from '@shared/domain';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

/**
 * RFC-024 · 遗言界面。
 *
 * 从 `App` 进入：只有整页测试才看得到「死者本人也能输入」与「状态条/席位/事件面板
 * 同时显示遗言」，单独测组件会漏掉挂载条件。
 */

afterEach(cleanup);

function ev(seq: number, type: string, payload: unknown): EventEnvelope {
  return { gameId: 'g', seq, ts: 0, type, visibleTo: 'public', payload } as never;
}

function view(partial: Partial<ProjectedContext> = {}): ProjectedContext {
  return {
    self: { seat: 1, role: 'villager', alive: false, personaId: null },
    phase: 'DAY_LAST_WORDS',
    day: 1,
    aliveSeats: [2, 3, 4, 5, 6, 7, 8, 9],
    deadSeats: [1],
    publicEvents: [
      ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [1], speechStartSeat: 2 }),
      ev(2, 'LAST_WORDS_STARTED', {
        day: 1,
        seats: [1],
        mode: 'first-night',
      }),
    ],
    privateEvents: [],
    knowledge: {
      teammates: [],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    pending: 'last-words',
    lastWords: {
      seats: [1],
      spoken: [],
      current: 1,
      selfSpoken: false,
      mode: 'first-night',
    },
    ...partial,
  };
}

/** 两名首夜死者：`spoken` 是已经说完遗言的席位，用来锁住逐人推进后的席位状态。 */
function twoSpeakersView(spoken: SeatId[]): ProjectedContext {
  const seats: SeatId[] = [1, 7];
  const publicEvents = [
    ev(1, 'DAY_STARTED', { day: 1, diedLastNight: seats, speechStartSeat: 2 }),
    ev(2, 'LAST_WORDS_STARTED', { day: 1, seats: [1, 7], mode: 'first-night' }),
  ];
  if (spoken.includes(1)) {
    publicEvents.push(ev(3, 'LAST_WORDS', { seat: 1, text: '我先走了' }));
  }
  if (spoken.includes(7)) {
    publicEvents.push(ev(4, 'LAST_WORDS', { seat: 7, text: '我也走了' }));
  }
  return view({
    aliveSeats: [2, 3, 4, 5, 6, 8, 9],
    deadSeats: [1, 7],
    publicEvents,
    lastWords: {
      seats,
      spoken,
      current: spoken.includes(1) ? (spoken.includes(7) ? null : 7) : 1,
      selfSpoken: spoken.includes(1),
      mode: 'first-night',
    },
  });
}

function fakeClient(ctx: ProjectedContext) {
  const submitted: { action: Record<string, unknown> }[] = [];
  const client = {
    game: async () => ({
      version: 7,
      view: ctx,
      timer: { phase: 'DAY_LAST_WORDS', totalSeconds: 120, remainingSeconds: 90 },
    }),
    openStream: () => () => undefined,
    draft: async () => undefined,
    submit: async (_gameId: string, body: { action: Record<string, unknown> }) => {
      submitted.push(body);
      return { ok: true as const };
    },
    truth: async () => null,
    replay: async () => null,
  } as unknown as ApiClient;
  return { client, submitted };
}

async function renderApp(ctx: ProjectedContext) {
  const { client, submitted } = fakeClient(ctx);
  render(<App gameId="g" client={client} />);
  await screen.findByRole('heading', { name: '你的身份' });
  const confirm = screen.queryByRole('button', { name: '知道了' });
  if (confirm) await userEvent.setup().click(confirm);
  return { submitted };
}

describe('RFC-024 AC-10 · 死者本人的遗言输入', () => {
  it('首夜死讯下连按两次反向 Tab 再回车只确认结果，焦点回到遗言且零动作', async () => {
    const user = userEvent.setup();
    const { client, submitted } = fakeClient(view());
    render(<App gameId="g" client={client} />);
    const confirm = await screen.findByRole('button', { name: '知道了' });
    for (let i = 0; i < 2; i++) {
      await user.tab({ shift: true });
      expect(document.activeElement).toBe(confirm);
    }
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '遗言' }));
    expect(submitted).toEqual([]);
  });

  it('确认后的长按不跳过遗言，松开再按仍能主动跳过一次', async () => {
    const user = userEvent.setup();
    const { client, submitted } = fakeClient(view());
    render(<App gameId="g" client={client} />);
    await screen.findByRole('alertdialog');
    await user.keyboard('{Enter>}');
    const input = screen.getByRole('textbox', { name: '遗言' });
    expect(document.activeElement).toBe(input);
    for (let i = 0; i < 3; i++) fireEvent.keyDown(input, { key: 'Enter', repeat: true });
    await user.keyboard('{/Enter}');
    expect(submitted).toEqual([]);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action).toMatchObject({ type: 'SPEECH_SKIP', seat: 1 });
  });

  it.each(['', '我还没写完这段遗言'])('关菜单时按住回车不能跳过或发送「%s」', async (draft) => {
    const user = userEvent.setup();
    const { submitted } = await renderApp(view());
    const box = screen.getByRole('textbox', { name: '遗言' });
    if (draft) await user.type(box, draft);
    else box.focus();
    await user.keyboard('{Escape}');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭' }));
    await user.keyboard('{Enter>}');
    expect(document.activeElement).toBe(box);
    for (let i = 0; i < 3; i++) fireEvent.keyDown(box, { key: 'Enter', repeat: true });
    await user.keyboard('{/Enter}');
    expect(submitted).toEqual([]);
    expect((box as HTMLTextAreaElement).value).toBe(draft);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action).toMatchObject(
      draft ? { type: 'SPEECH', text: draft } : { type: 'SPEECH_SKIP' },
    );
  });

  it('死讯遮罩不接受确认，点知道了后同次连击不跳过，下一次单击可跳过', async () => {
    const { client, submitted } = fakeClient(view());
    render(<App gameId="g" client={client} />);
    const dialog = await screen.findByRole('alertdialog');
    const confirm = screen.getByRole('button', { name: '知道了' });
    if (!dialog.parentElement) throw Error('缺少结果遮罩');
    fireEvent.click(dialog.parentElement, { detail: 1 });
    expect(screen.queryByRole('alertdialog')).toBe(dialog);
    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm, { detail: 1 });
    const skip = screen.getByRole('button', { name: '跳过' });
    for (const detail of [2, 3]) fireEvent.click(skip, { detail });
    expect(submitted).toEqual([]);
    fireEvent.click(skip, { detail: 1 });
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action.type).toBe('SPEECH_SKIP');
  });

  it('双击菜单外侧不会按下遗言区的发表，主动点击仍只发一条', async () => {
    const user = userEvent.setup();
    const { submitted } = await renderApp(view());
    const box = screen.getByRole('textbox', { name: '遗言' });
    await user.type(box, '先听后面几位');
    await user.keyboard('{Escape}');
    const backdrop = screen.getByRole('dialog', { name: '游戏菜单' }).parentElement;
    if (!backdrop) throw Error('缺少菜单遮罩');
    fireEvent.click(backdrop, { detail: 1 });
    expect(screen.queryByRole('dialog')).toBeNull();
    const submit = screen.getByRole('button', { name: '发表遗言' });
    fireEvent.click(submit, { detail: 2 });
    expect(submitted).toEqual([]);
    await user.click(submit);
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action).toMatchObject({ type: 'SPEECH', text: '先听后面几位' });
  });

  it.each([
    { offset: 42, delay: 100, kind: '移到别处' },
    { offset: 0, delay: 650, kind: '稍后再点原处' },
  ])('触屏邻近连点不能穿过菜单，$kind 后仍可操作', async ({ offset, delay }) => {
    const user = userEvent.setup();
    const { submitted } = await renderApp(view());
    await user.keyboard('{Escape}');
    const cover = screen.getByRole('dialog', { name: '游戏菜单' }).parentElement;
    if (!cover) throw Error('缺少菜单遮罩');
    function tap(target: Element, x: number, time: number, adjustedX = x) {
      const down = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: 600 });
      Object.defineProperty(down, 'pointerType', { value: 'touch' });
      fireEvent(target, down);
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        detail: 1,
        clientX: adjustedX,
        clientY: 600,
      });
      Object.defineProperty(click, 'timeStamp', { value: time });
      fireEvent(target, click);
    }
    tap(cover, 150, 1000);
    const skip = screen.getByRole('button', { name: '跳过' });
    // WebKit 可能把合成点击吸附到附近的控件，真实触点只移了 12px。
    tap(skip, 162, 1070, 175);
    for (const instant of [1270, 1450]) tap(skip, 162, instant);
    expect(submitted).toEqual([]);
    tap(skip, 150 + offset, 1450 + delay);
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action.type).toBe('SPEECH_SKIP');
  });

  it('记事板可连续输入空格与换行，按住 Escape 关闭后不能立刻重开菜单', async () => {
    const user = userEvent.setup();
    const { submitted } = await renderApp(view());
    const words = screen.getByRole('textbox', { name: '遗言' });
    words.focus();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('tab', { name: '记事板' }));
    const notes = screen.getByRole('textbox', { name: '记事板内容' });
    notes.focus();
    for (const key of [' ', 'Enter']) {
      expect(fireEvent.keyDown(notes, { key })).toBe(true);
      expect(fireEvent.keyDown(notes, { key, repeat: true })).toBe(true);
      fireEvent.keyUp(notes, { key });
    }
    await user.keyboard('{Escape>}');
    expect(document.activeElement).toBe(words);
    expect(fireEvent.keyDown(words, { key: 'Escape', repeat: true })).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('{/Escape}{Escape}');
    expect(screen.getByRole('dialog', { name: '游戏菜单' })).toBeTruthy();
    expect(submitted).toEqual([]);
  });

  it.each(['', '这句话还没写完'])(
    '换行、松 Shift 和输入法选字都不能代交遗言「%s」',
    async (draft) => {
      const { submitted } = await renderApp(view());
      const words = screen.getByRole('textbox', { name: '遗言' });
      fireEvent.change(words, { target: { value: draft } });
      expect(fireEvent.keyDown(words, { key: 'Enter', shiftKey: true })).toBe(true);
      fireEvent.keyUp(words, { key: 'Shift' });
      expect(fireEvent.keyDown(words, { key: 'Enter', repeat: true })).toBe(false);
      fireEvent.keyUp(words, { key: 'Enter' });
      for (const candidate of [{ isComposing: true }, { keyCode: 229 }]) {
        expect(fireEvent.keyDown(words, { key: 'Enter', ...candidate })).toBe(true);
        for (const name of ['发表遗言', '跳过']) {
          const button = screen.getByRole('button', { name });
          button.focus();
          expect(fireEvent.keyDown(button, { key: 'Enter', ...candidate })).toBe(false);
          expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
        }
        words.focus();
        fireEvent.keyUp(words, { key: 'Enter' });
      }
      expect(submitted).toEqual([]);
      fireEvent.keyDown(words, { key: 'Enter' });
      await waitFor(() => expect(submitted).toHaveLength(1));
      expect(submitted[0]?.action.type).toBe(draft ? 'SPEECH' : 'SPEECH_SKIP');
    },
  );

  it('死者轮到自己时显示「遗言」输入框，提交 SPEECH', async () => {
    const user = userEvent.setup();
    const { submitted } = await renderApp(view());

    const box = await screen.findByLabelText('遗言');
    expect(box).toBeTruthy();
    await user.type(box, '小心 3 号');
    await user.click(screen.getByRole('button', { name: '发表遗言' }));

    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action).toMatchObject({
      type: 'SPEECH',
      seat: 1,
      text: '小心 3 号',
    });
  });

  it('死者也可以跳过遗言，提交 SPEECH_SKIP', async () => {
    const user = userEvent.setup();
    const { submitted } = await renderApp(view());

    await user.click(await screen.findByRole('button', { name: '跳过' }));

    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.action).toMatchObject({ type: 'SPEECH_SKIP', seat: 1 });
  });

  it('状态条显示「遗言」，席位标记「发表遗言」', async () => {
    await renderApp(view());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    await user.click(screen.getByRole('tab', { name: '席位' }));

    expect(screen.getAllByText('遗言').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('1 号：发表遗言 · 已出局（你）')).toBeTruthy();
  });

  it('两名死者依序发言后：已说完者显示「已发言」，当前者仍是「发表遗言」', async () => {
    const user = userEvent.setup();
    const openSeats = async () => {
      await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
      await user.click(screen.getByRole('tab', { name: '席位' }));
    };

    await renderApp(twoSpeakersView([1]));
    expect(
      document.querySelector('.seat-card[data-seat="1"] .seat-card__status')?.textContent,
    ).toContain('已发言 · 已出局');
    expect(
      document.querySelector('.seat-card[data-seat="7"] .seat-card__status')?.textContent,
    ).toContain('发表遗言 · 已出局');
    await openSeats();
    expect(screen.getByLabelText('1 号：已发言 · 已出局（你）')).toBeTruthy();
    expect(screen.getByLabelText('7 号：发表遗言 · 已出局')).toBeTruthy();

    cleanup();
    await renderApp(twoSpeakersView([1, 7]));
    await openSeats();
    expect(screen.getByLabelText('1 号：已发言 · 已出局（你）')).toBeTruthy();
    expect(screen.getByLabelText('7 号：已发言 · 已出局')).toBeTruthy();
  });

  it('发言流与事件面板都能看到遗言', async () => {
    const ctx = view({
      publicEvents: [...view().publicEvents, ev(3, 'LAST_WORDS', { seat: 1, text: '小心 3 号' })],
    });
    await renderApp(ctx);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '菜单（ESC）' }));
    await user.click(screen.getByRole('tab', { name: '公开事件' }));

    expect(screen.getByText('小心 3 号')).toBeTruthy();
    expect(screen.getByText('1 号遗言：小心 3 号')).toBeTruthy();
  });
});

describe('RFC-024 AC-10 · 状态条 / 事件面板的独立断言', () => {
  it('StatusBar 用 phaseLabel 显示「遗言」', () => {
    render(
      <StatusBar day={1} phase="DAY_LAST_WORDS" aliveCount={8} remaining={90} speakingSeat={1} />,
    );
    expect(screen.getByText('遗言')).toBeTruthy();
    expect(screen.getByText('1 号遗言')).toBeTruthy();
  });

  it('EventPanel 把遗言事件渲染成可读条目', () => {
    const entries = buildPanelEntries(view());
    const labels = entries.map((entry) => entry.text).join('｜');
    expect(labels).toContain('首夜遗言');
    expect(labels).toContain('1 号出局');
  });

  it('EventPanel 显示遗言正文与跳过', () => {
    const entries = buildPanelEntries(
      view({
        publicEvents: [
          ...view().publicEvents,
          ev(3, 'LAST_WORDS', { seat: 1, text: '小心 3 号' }),
          ev(4, 'LAST_WORDS_SKIPPED', { seat: 2 }),
        ],
      }),
    );
    render(<EventPanel entries={entries} />);
    expect(screen.getByText('1 号遗言：小心 3 号')).toBeTruthy();
    expect(screen.getByText('2 号放弃遗言')).toBeTruthy();
  });
});
