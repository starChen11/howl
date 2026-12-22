import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { dismissResultModal } from './helpers';
import { installSpeech } from './speech-fixture';

type Decision = 'chat' | 'wolf-vote' | 'last-words' | 'shoot' | 'speak' | 'vote' | 'sheriff-speech';

/** 从真实首夜推进到指定动作，只把本人可见的投影交给浏览器。 */
async function decisionAt(point: Decision | 'first-line') {
  const pending = point === 'first-line' ? 'chat' : point;
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { lobbyState, startActionOf } = await import('../fixtures/states');
  const { sheriffSignupTrace, skipSheriffElection, signupSeats } =
    await import('../fixtures/sheriff');
  const { project } = await import('../../src/server/project');
  const hunter = pending === 'shoot' || pending === 'last-words';
  const seed = hunter ? 2 : 13;
  const lobby = lobbyState({ seed });
  let { state, events } = step(lobby, startActionOf(lobby));
  if (point === 'first-line') {
    const first = step(state, { type: 'WOLF_CHAT', ts: 1, seat: 7, text: '这晚先看看大家的意见' });
    state = first.state;
    events = [...events, ...first.events];
  } else if (pending === 'wolf-vote') {
    const { nightTrace } = await import('../fixtures/night');
    ({ state, events } = nightTrace(seed));
  } else if (pending !== 'chat') {
    const trace = sheriffSignupTrace(hunter ? { seed, killTarget: 1 } : { seed });
    const day =
      pending === 'sheriff-speech'
        ? signupSeats(trace.state, [1, 3])
        : skipSheriffElection(trace.state, { skipLastWords: pending !== 'last-words' });
    state = day.state;
    events = [...trace.events, ...day.events];
    for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i++) {
      const seat = currentSpeaker(state);
      if (seat === undefined || (pending === 'speak' && seat === 1)) break;
      const next = step(state, { type: 'SPEECH_SKIP', seat, ts: 300 + i });
      state = next.state;
      events.push(...next.events);
    }
  }
  return {
    gameId: state.gameId,
    seed,
    view: project({ state, events, observer: 1, pending }),
    version: state.seq,
    ai: { mode: 'scripted' },
    timer: { phase: state.phase, totalSeconds: 30, remainingSeconds: 18 },
  };
}

export async function openDecision(page: Page, pending: Decision) {
  let data = await decisionAt(pending);
  const game = data.gameId;
  const actions: unknown[] = [];
  await page.route('**/api/games/' + game + '**', (route) => {
    const request = route.request();
    if (request.url().endsWith('/' + game)) return route.fulfill({ json: data });
    if (request.url().endsWith('/actions')) {
      actions.push(request.postDataJSON().action);
      return route.fulfill({ json: { ok: true, events: [] } });
    }
    return route.fulfill({ status: 204 });
  });
  await page.goto('/?game=' + game);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  return {
    actions,
    async show(next: 'wolf-vote' | 'shoot' | 'first-line') {
      const updated = await decisionAt(next);
      expect(updated.seed).toBe(data.seed);
      expect(updated.version).toBeGreaterThan(data.version);
      data = updated;
    },
  };
}

export async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  await expect(target).toBeVisible();
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

/** 原生点击先于网络请求。监听确认按钮，避免误点后请求还在路上时就判定为通过。 */
export async function watchClicks(button: Locator) {
  const clicks = await button.evaluateHandle((el) => {
    const result = { count: 0 };
    el.addEventListener('click', () => result.count++);
    return result;
  });
  return () => clicks.evaluate((state) => state.count);
}

export async function holdChoice(page: Page, pick: Locator, confirm: Locator) {
  await tabTo(page, pick);
  await page.keyboard.down('Enter');
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  const clicks = await watchClicks(confirm);
  await page.keyboard.down('Enter');
  expect(await clicks(), '按住选号的回车不能确认').toBe(0);
  await page.keyboard.up('Enter');
  await page.keyboard.press('Shift+Tab');
  await expect(pick).toBeFocused();
  await page.keyboard.down('Space');
  await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  expect(await clicks(), '移焦后抬起空格也不能确认').toBe(0);
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  return clicks;
}

export async function checkChoiceKeys({ page }: { page: Page }) {
  for (const hunter of [true, false]) {
    const { actions } = await openDecision(page, hunter ? 'shoot' : 'vote');
    const pick = page.getByRole('button', {
      name: hunter ? '开枪带走 9 号' : '投 9 号',
      exact: true,
    });
    const confirm = page.getByRole('button', { name: hunter ? '确认开枪' : '确认投给 9 号' });
    const clicks = await holdChoice(page, pick, confirm);
    expect(actions).toEqual([]);
    const key = hunter ? 'Space' : 'Enter';
    await page.keyboard.down(key);
    await page.keyboard.down(key);
    expect(await clicks()).toBe(hunter ? 0 : 1);
    await page.keyboard.up(key);
    expect(await clicks()).toBe(1);
    await expect
      .poll(() => actions)
      .toMatchObject([{ type: hunter ? 'HUNTER_SHOOT' : 'VOTE', seat: 1, target: 9 }]);
  }
}

export async function checkExposeKeys({ page }: { page: Page }) {
  const { actions } = await openDecision(page, 'speak');
  const words = page.getByRole('textbox', { name: '你的发言' });
  const expose = page.getByRole('button', { name: /自曝身份/ });
  const confirm = page.getByRole('button', { name: '确认自曝' });
  await words.fill('我还没说完');
  await page.keyboard.down('Shift');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Shift');
  await tabTo(page, expose);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(confirm).toHaveCount(0);
  await expect(words).toHaveValue('我还没说完\n');
  await page.keyboard.down('Enter');
  await tabTo(page, confirm);
  const clicks = await watchClicks(confirm);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await clicks()).toBe(0);
  expect(actions).toEqual([]);
  await page.keyboard.press('Enter');
  expect(await clicks()).toBe(1);
  await expect.poll(() => actions).toMatchObject([{ type: 'SELF_EXPOSE', seat: 1 }]);
}

export async function checkChatKeys({ page }: { page: Page }) {
  const { actions } = await openDecision(page, 'chat');
  const box = page.locator('#wolf-chat');
  await box.fill('还在想');
  await page.keyboard.down('Space');
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await page.keyboard.type('呢');
  await page.locator('.night__hint').first().click();
  await expect(box).not.toBeFocused();
  await page.keyboard.down('Enter');
  await tabTo(page, box);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(box).toHaveValue('还在想  呢');
  expect(actions).toEqual([]);
  await page.keyboard.press('Enter');
  await expect.poll(() => actions).toMatchObject([{ type: 'WOLF_CHAT', text: '还在想  呢' }]);
}

/** 实局必须确认请求对象和本人本轮的新增事件，对局已推进不能代替这个检查。 */
export async function checkChoiceReceipt(
  response: Response,
  type: 'VOTE' | 'HUNTER_SHOOT',
  target: number,
) {
  expect(response.status()).toBe(200);
  const request = response.request().postDataJSON() as { expectedVersion: number; action: unknown };
  expect(request.action).toMatchObject({ type, seat: 1, target });
  const { events } = (await response.json()) as {
    events: { seq: number; type: string; payload: { seat?: number; target?: number } }[];
  };
  const eventType = type === 'VOTE' ? 'VOTE_CAST' : 'HUNTER_SHOOT';
  expect(
    events.filter(
      (e) => e.seq > request.expectedVersion && e.type === eventType && e.payload.seat === 1,
    ),
  ).toMatchObject([{ payload: { target } }]);
}

/** 实局按键选 9 号但不确认，仍能改选首位并通过鼠标开枪。 */
export async function chooseThenShoot(page: Page, actions: string[], before: number) {
  const shoot = page.getByRole('button', { name: /开枪带走 \d+ 号/ }).first();
  await expect(shoot).toBeVisible();
  const fire = page.getByRole('button', { name: '确认开枪' });
  await holdChoice(page, page.getByRole('button', { name: '开枪带走 9 号' }), fire);
  expect(actions.slice(before)).toEqual(['SPEECH']);
  await shoot.click();
  const target = Number((await shoot.getAttribute('aria-label'))?.match(/\d+/)?.[0]);
  const shot = page.waitForResponse((r) => r.url().endsWith('/actions'));
  await fire.click();
  await checkChoiceReceipt(await shot, 'HUNTER_SHOOT', target);
  expect(actions.slice(before)).toEqual(['SPEECH', 'HUNTER_SHOOT']);
}

/** 不能只看元素在页面中，焦点圈和中心点都要在当前可操作的层上。 */
export async function checkKeyboardFocus(target: Locator) {
  await expect(target).toBeFocused();
  const focused = await target.evaluate((el) => {
    const style = getComputedStyle(el);
    const { left, top, width, height } = el.getBoundingClientRect();
    return {
      ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
      reachable: el.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
    };
  });
  expect(focused).toEqual({ ring: true, reachable: true });
}

/** 同一局的投影交接由下一次轮询送达，避免在固定秒数内抢着按键。 */
export async function checkMenuFocus(page: Page, from: 'chat' | 'last-words', pointer = false) {
  const wolf = from === 'chat';
  const { actions, show } = await openDecision(page, from);
  const input = wolf ? page.locator('#wolf-chat') : page.getByRole('textbox', { name: '遗言' });
  const opener = page.getByRole('button', { name: '菜单（ESC）' });
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  if (pointer) {
    await input.click();
    await input.fill('draft');
  } else {
    await tabTo(page, input);
    await page.keyboard.type('draft');
  }
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(input);
  await expect(input).toHaveValue('draft');

  if (pointer) await input.click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await show(wolf ? 'wolf-vote' : 'shoot');
  const target = page.getByRole('button', { name: wolf ? '选 2 号' : '开枪带走 2 号' });
  await expect(target).toBeEnabled();
  await expect(input).toHaveCount(0);
  await expect(menu).toBeFocused();
  const key = wolf || pointer ? 'Escape' : 'Enter';
  if (key === 'Enter') {
    await page.keyboard.press('Tab');
    await expect(menu.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
  }
  await page.keyboard.down(key);
  await expect(menu).toHaveCount(0);
  await page.keyboard.down(key);
  await page.keyboard.up(key);
  await checkKeyboardFocus(opener);
  await expect(menu).toHaveCount(0);
  expect(actions).toEqual([]);
  await page.keyboard.press('Enter');
  await checkKeyboardFocus(menu);
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(opener);
  await tabTo(page, target);
  await page.keyboard.press('Enter');
  if (wolf) {
    await expect
      .poll(() => actions)
      .toMatchObject([{ type: 'WOLF_VOTE', target: 2, confirmed: false }]);
  } else {
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(actions).toEqual([]);
  }
}

/** 按字检查自然落点。整块容器在视口中仍可能被台词或吸顶标题遮住。 */
export async function checkCardText(text: Locator) {
  await expect(text).toBeVisible();
  const readable = await text.evaluate((el) => {
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = new Range();
    let count = 0;
    while (nodes.nextNode()) {
      const node = nodes.currentNode;
      const value = node.textContent ?? '';
      for (let i = 0; i < value.length; i++) {
        if (!value[i]?.trim()) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = range.getBoundingClientRect();
        if (
          !r.width ||
          !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        )
          return false;
        count++;
      }
    }
    return count > 0;
  });
  expect(readable).toBe(true);
}

/** 在同一条首夜狼聊停留。卡片、键盘返回和真实点击缺一不可。 */
export async function checkNightMenu({ page }: { page: Page }) {
  await installSpeech(page, false);
  const { actions, show } = await openDecision(page, 'chat');
  await show('first-line');
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toContainText('这晚先看看大家的意见');
  const toggle = page.getByRole('button', { name: /我的身份/ });
  const card = page.getByRole('region', { name: '你的身份' });
  const opener = page.getByRole('button', { name: '菜单（ESC）' });
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  // 知道了之后焦点在页尾的「准备完成」。逆向到顶栏，正向到菜单，全程留在牌桌。
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __voiceCount?: number }).__voiceCount))
    .toBe(1);
  await tabTo(page, toggle, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(card).toBeFocused();
  await checkCardText(card.locator('.idcard__role'));
  await checkCardText(card.locator('.idcard__goal'));
  await page.keyboard.press('End');
  await expect
    .poll(() => card.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThanOrEqual(1);
  await checkCardText(card.locator('.idcard__skills'));
  await checkCardText(card.getByText(/队友：/));
  await tabTo(page, opener);
  await page.keyboard.press('Enter');
  await expect(menu).toBeFocused();
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(opener);
  await expect(card).toBeVisible();
  const point = await opener.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (const x of [0.1, 0.5, 0.9])
      for (const y of [0.1, 0.5, 0.9]) {
        if (!el.contains(document.elementFromPoint(r.x + x * r.width, r.y + y * r.height)))
          throw Error('菜单被遮住');
      }
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await expect(menu).toBeFocused();
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(opener);
  await page.keyboard.press('Escape');
  await checkKeyboardFocus(toggle);
  await expect(card).toBeHidden();
  await expect(stage).toContainText('这晚先看看大家的意见');
  expect(actions).toEqual([]);
}
