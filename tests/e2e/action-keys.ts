import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { dismissResultModal } from './helpers';

type Decision = 'chat' | 'shoot' | 'speak' | 'vote';

/** 从真实首夜推进到指定动作，只把本人可见的投影交给浏览器。 */
async function decisionAt(pending: Decision) {
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { lobbyState, startActionOf } = await import('../fixtures/states');
  const { sheriffSignupTrace, skipSheriffElection } = await import('../fixtures/sheriff');
  const { project } = await import('../../src/server/project');
  const seed = pending === 'shoot' ? 2 : 13;
  const lobby = lobbyState({ seed });
  let { state, events } = step(lobby, startActionOf(lobby));
  if (pending !== 'chat') {
    const trace = sheriffSignupTrace(pending === 'shoot' ? { seed, killTarget: 1 } : { seed });
    const day = skipSheriffElection(trace.state);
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
    seed,
    view: project({ state, events, observer: 1, pending }),
    version: state.seq,
    ai: { mode: 'scripted' },
    timer: { phase: state.phase, totalSeconds: 30, remainingSeconds: 18 },
  };
}

async function openDecision(page: Page, pending: Decision) {
  const game = 'keys-' + pending;
  const data = await decisionAt(pending);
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
  return actions;
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

/** 原生点击先于网络请求。监听确认按钮，避免误点后请求还在路上时就判定为通过。 */
async function watchClicks(button: Locator) {
  const clicks = await button.evaluateHandle((el) => {
    const result = { count: 0 };
    el.addEventListener('click', () => result.count++);
    return result;
  });
  return () => clicks.evaluate((state) => state.count);
}

async function holdChoice(page: Page, pick: Locator, confirm: Locator) {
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
    const actions = await openDecision(page, hunter ? 'shoot' : 'vote');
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
  const actions = await openDecision(page, 'speak');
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
  const actions = await openDecision(page, 'chat');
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
