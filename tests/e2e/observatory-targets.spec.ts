import { expect, test, type Page } from '@playwright/test';

import { step } from '../../src/engine/step';
import { project } from '../../src/server/project';
import { nightTrace, type NightRun } from '../fixtures/night';
import { sheriffSignupTrace, signupSeats, skipLastWords } from '../fixtures/sheriff';
import { lobbyState, startActionOf } from '../fixtures/states';
import { checkCardText, tabTo } from './action-keys';
import { dismissResultModal, nextFrame } from './helpers';
import { reachable } from './readable-history';
import { installRecognition } from './speech-fixture';

test.describe.configure({ mode: 'parallel' });

const cues = {
  chat: '可讨论',
  'wolf-vote': '狼票待确认',
  'sheriff-signup': '请决定是否上警',
  'sheriff-withdraw': '请决定是否退水',
  'sheriff-order': '请选择发言顺序',
};

function next(before: NightRun, after: NightRun): NightRun {
  return { state: after.state, events: [...before.events, ...after.events] };
}

/** 用同一份真实投影转屏。常规视口量自然落点，矮横屏由 Tab 逐项到达。 */
async function inspect(
  page: Page,
  { state, events }: NightRun,
  pending: keyof typeof cues,
  count: number,
) {
  const seconds = pending === 'wolf-vote' ? 20 : pending === 'chat' ? 100 : 120;
  const frame = {
    seed: 13,
    version: state.seq,
    view: project({ state, events, observer: 1, pending }),
    ai: { mode: 'scripted', model: null },
    timer: {
      phase: state.phase,
      totalSeconds: seconds,
      remainingSeconds: pending === 'wolf-vote' ? 19 : 86,
    },
  };
  await page.route('**/api/games/' + state.gameId + '**', (route) =>
    route
      .request()
      .url()
      .endsWith('/' + state.gameId)
      ? route.fulfill({ json: frame })
      : route.fulfill({ status: 204 }),
  );

  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?game=' + state.gameId);
  const controls = page.locator('.app__footer button');
  await expect(controls).toHaveCount(count);
  await dismissResultModal(page);
  if (pending === 'wolf-vote') {
    await expect(page.getByRole('button', { name: '选 2 号' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: '确认', exact: true })).toBeEnabled();
  }

  for (const [width, height] of [
    [360, 720],
    [390, 844],
    [1366, 768],
    [720, 360],
    [568, 320],
  ] as const) {
    await test.step(pending + ' ' + width + '×' + height, async () => {
      await page.setViewportSize({ width, height });
      const footer = page.locator('.app__footer');
      expect(await footer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      const small = await controls.evaluateAll((buttons) =>
        buttons
          .map((el) => {
            const { width, height } = el.getBoundingClientRect();
            return { text: el.textContent, width, height };
          })
          .filter(({ width, height }) => Math.min(width, height) < 44),
      );
      expect.soft(small).toEqual([]);
      for (const button of await controls.all()) {
        await expect(button).toBeEnabled();
        if (height <= 360) {
          await tabTo(page, button);
          await nextFrame(page);
        }
        await reachable(button);
      }
      const cue = page.locator('.status__turn dd');
      expect.soft(await cue.textContent()).toBe(cues[pending]);
      await checkCardText(cue);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });
  }
}

test('观星室 · 狼聊准备和发送、狼票暂选与确认均可点中', async ({ page }) => {
  await installRecognition(page);
  const lobby = lobbyState({ seed: 13 });
  await inspect(page, step(lobby, startActionOf(lobby)), 'chat', 3);
  const vote = nightTrace(13);
  const picked = step(vote.state, {
    type: 'WOLF_VOTE',
    ts: vote.state.seq + 1,
    seat: 1,
    target: 2,
    confirmed: false,
  });
  await inspect(page, next(vote, picked), 'wolf-vote', 7);
});

test('观星室 · 上警与退水正反选项、两种定序均可点中', async ({ page }) => {
  const signup = sheriffSignupTrace({ seed: 13, killTarget: 5 });
  await inspect(page, signup, 'sheriff-signup', 2);
  const signed = next(signup, signupSeats(signup.state, [1]));
  const withdraw = next(signed, step(signed.state, { type: 'SPEECH_SKIP', ts: 110, seat: 1 }));
  await inspect(page, withdraw, 'sheriff-withdraw', 2);
  const elected = next(
    withdraw,
    step(withdraw.state, { type: 'SHERIFF_WITHDRAW', ts: 120, seat: 1, withdraw: false }),
  );
  await inspect(page, next(elected, skipLastWords(elected.state)), 'sheriff-order', 2);
});
