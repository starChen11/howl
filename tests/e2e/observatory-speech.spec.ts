import { expect, test, type Page } from '@playwright/test';
import type { GameViewResponse } from '../../src/client/api';
import type { EventEnvelope } from '../../src/shared/events';
import type { ProjectedContext } from '../../src/shared/project';
import { checkKeyboardFocus } from './action-keys';
import { dismissResultModal } from './helpers';
import { paint } from './mobile-reading';
import { reachable } from './readable-history';
import { installRecognition, installSpeech, type MockSpeechControl } from './speech-fixture';

test.describe.configure({ mode: 'parallel' });

const turns = [
  ['DAY_SPEECH', 'speak', '你的发言', '发言'],
  ['DAY_SHERIFF_SPEECH', 'sheriff-speech', '竞选发言', '发言'],
  ['DAY_SHERIFF_FINAL_SPEECH', 'sheriff-final-speech', '警长归票发言', '归票发言'],
  ['DAY_LAST_WORDS', 'last-words', '遗言', '发表遗言'],
] as const;
type Turn = (typeof turns)[number];
const gameId = 'observatory-speech';
const line = '我想听你解释第一个判断。'.repeat(24) + '到你了。';

function ev(seq: number, type: EventEnvelope['type'], payload: unknown): EventEnvelope {
  return { gameId, seq, ts: seq, type, visibleTo: 'public', payload };
}

// 3 号接话。首日竞选先于天亮，另三种场景分别保留上一天或上一轮的干扰项。
function frameFor([phase, pending]: Turn): GameViewResponse {
  const election = phase === 'DAY_SHERIFF_SPEECH';
  const dead = phase === 'DAY_LAST_WORDS';
  const final = phase === 'DAY_SHERIFF_FINAL_SPEECH';
  const day = election || dead ? 1 : 2;
  const events = election
    ? [
        ev(1, 'SHERIFF_ELECTION_STARTED', { day }),
        ev(2, 'SHERIFF_CANDIDATES', { candidates: [1, 2, 3] }),
      ]
    : [
        ...(dead
          ? [
              ev(1, 'SHERIFF_ELECTION_STARTED', { day }),
              ev(2, 'SHERIFF_SPEECH', { seat: 7, text: '竞选时的发言' }),
            ]
          : [
              ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 9 }),
              ev(2, 'SPEECH', { seat: 9, text: '昨天的话' }),
            ]),
        ev(3, 'DAY_STARTED', { day, diedLastNight: dead ? [1, 3] : [], speechStartSeat: 1 }),
      ];
  if (dead) events.push(ev(4, 'LAST_WORDS_STARTED', { day, seats: [1, 3], mode: 'first-night' }));
  events.push(
    ev(5, dead ? 'LAST_WORDS' : election ? 'SHERIFF_SPEECH' : 'SPEECH', { seat: 1, text: line }),
  );
  if (!dead)
    events.push(ev(6, election ? 'SHERIFF_SPEECH_SKIPPED' : 'SPEECH_SKIPPED', { seat: 2 }));
  if (final) events.push(ev(7, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: phase }));
  const view: ProjectedContext = {
    self: { seat: 3, role: 'wolf', alive: !dead, personaId: null },
    day,
    phase,
    pending,
    aliveSeats: dead ? [2, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6, 7, 8, 9],
    deadSeats: dead ? [1, 3] : [],
    publicEvents: events,
    privateEvents: [
      { ...ev(8, 'WOLF_CHAT_POSTED', { seat: 6, text: '只在夜聊里出现' }), visibleTo: 'wolves' },
    ],
    knowledge: {
      teammates: [6, 8],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
    legalTargets: [],
    ...(final ? { sheriffSeat: 3, badge: 'held' } : {}),
  };
  return {
    version: 8,
    seed: 13,
    view,
    ai: { mode: 'model', model: 'LongModelName'.repeat(12) },
    timer: { phase, remainingSeconds: 85, totalSeconds: 120 },
  };
}

async function openTurn(page: Page, turn: Turn) {
  const actions: unknown[] = [];
  const frame = frameFor(turn);
  await installSpeech(page, true);
  await installRecognition(page);
  await page.route('**/api/games/' + gameId + '**', (route) => {
    const request = route.request();
    if (request.url().endsWith('/' + gameId)) return route.fulfill({ json: frame });
    if (request.url().endsWith('/actions')) {
      actions.push(request.postDataJSON().action);
      return route.fulfill({ json: { ok: true, events: [] } });
    }
    return route.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/?game=' + gameId);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  return actions;
}

for (const turn of turns) {
  test('观星室 · ' + turn[2] + ' · 上一句、录音、缩高和主动提交', async ({ page }, info) => {
    const actions = await openTurn(page, turn);
    const form = page.getByRole('form', { name: '发言区' });
    const quote = form.getByLabel('上一句');
    await expect(quote).toHaveText('上一句 · 1 号“' + line + '”');
    const draft = form.getByRole('textbox', { name: turn[2] });
    await expect(draft).toHaveValue('');
    await reachable(quote);
    await reachable(form.locator('#speech-hint'));
    await quote.focus();
    await page.keyboard.press('End');
    await expect
      .poll(() =>
        quote.evaluate(
          (el) => el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2,
        ),
      )
      .toBe(true);
    await page.keyboard.press('Tab');
    await checkKeyboardFocus(draft);
    const text = '🌸'.repeat(299);
    await page.keyboard.insertText(text);
    await expect(form.locator('.input__meta')).toContainText('299/300 字');
    await form.getByRole('button', { name: '语音输入' }).click();
    await page.evaluate(() =>
      (window as unknown as { __howlMockSpeech: MockSpeechControl }).__howlMockSpeech.emitInterim(
        '先想一想。'.repeat(60),
      ),
    );
    const preview = form.getByRole('status');
    await reachable(preview);
    await reachable(form.getByRole('button', { name: '停止录音' }));
    await page.screenshot({
      path: info.outputPath('手机-' + turn[2] + '-录音.png'),
      animations: 'disabled',
    });
    await expect(draft).toHaveValue(text);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '125%';
    });
    await paint(page);
    await reachable(preview);
    await reachable(draft);
    await reachable(form.getByRole('button', { name: '停止录音' }));
    await page.screenshot({
      path: info.outputPath('桌面-' + turn[2] + '-录音.png'),
      animations: 'disabled',
    });
    await page.evaluate(() =>
      (window as unknown as { __howlMockSpeech: MockSpeechControl }).__howlMockSpeech.emitFinal(
        '好',
      ),
    );
    await expect(form.locator('.input__meta')).toContainText('300/300 字');
    await expect(preview).toHaveCount(0);
    await draft.focus();
    for (const [width, height] of [
      [720, 360],
      [360, 420],
    ] as const) {
      await page.setViewportSize({ width, height });
      await paint(page);
      await reachable(draft);
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue(text + '好');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    }
    await page.keyboard.press('Tab');
    const submit = form.getByRole('button', { name: turn[3], exact: true });
    await paint(page);
    await checkKeyboardFocus(submit);
    await reachable(submit);
    expect(actions).toEqual([]);
    await page.keyboard.press('Enter');
    await expect.poll(() => actions.length).toBe(1);
    expect(actions[0]).toMatchObject({ type: 'SPEECH', text: text + '好', seat: 3 });
  });
}
