import type { Page } from '@playwright/test';

export async function openChannels(
  page: Page,
  mode: 'history' | 'speech' | 'vote' | 'arriving' = 'history',
) {
  const reading = mode === 'arriving';
  const phase = mode === 'vote' ? 'DAY_VOTE' : 'DAY_SPEECH';
  const gameId = mode === 'history' ? 'two-channels' : 'reading-' + mode;
  const ev = (seq: number, type: string, payload: object) => ({
    gameId,
    seq,
    ts: seq,
    type,
    payload,
    visibleTo: type === 'WOLF_CHAT_POSTED' ? 'wolves' : 'public',
  });
  const publicEvents = [
    ev(5, 'DAY_STARTED', { day: 1, diedLastNight: [9], speechStartSeat: 2 }),
    ...Array.from({ length: 7 }, (_, k) =>
      ev(6 + k, 'SPEECH', {
        seat: k + 2,
        text:
          '发言内容 ' +
          k +
          (mode !== 'history' ? '我想再听一下刚才的意见，之后再定。'.repeat(6) : '。。'),
      }),
    ),
  ];
  const arriving = reading ? publicEvents.splice(-2) : [];
  const privateEvents = Array.from({ length: 4 }, (_, k) =>
    ev(k + 1, 'WOLF_CHAT_POSTED', {
      seat: k % 2 ? 7 : 8,
      text: '狼队讨论 ' + k + '。听过第一位的发言以后，再确定最后的选择。',
      round: 'night-chat',
    }),
  );
  const view = {
    self: { seat: 1, role: 'wolf', alive: true, personaId: null },
    phase,
    day: 1,
    aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8],
    deadSeats: [9],
    sheriffSeat: 6,
    badge: 'held',
    pending: reading ? null : mode === 'vote' ? 'vote' : 'speak',
    publicEvents,
    privateEvents,
    legalTargets: mode === 'vote' ? [2, 3, 4, 5, 6, 7, 8, 'abstain'] : [],
    knowledge: {
      teammates: [7, 8],
      checks: [],
      potions: { heal: 'used', poison: 'used' },
      canShoot: false,
      knownKillTarget: null,
    },
  };
  await page.route(`**/api/games/${gameId}**`, (r) =>
    r
      .request()
      .url()
      .endsWith('/' + gameId)
      ? r.fulfill({
          json: {
            view,
            version: publicEvents.length + privateEvents.length,
            seed: 13,
            ai: { mode: 'scripted', model: null },
            timer: { phase, totalSeconds: 120, remainingSeconds: 91 },
          },
        })
      : r.fulfill({ status: 204 }),
  );
  await page.goto('/?game=' + gameId);
  await page.getByRole('button', { name: '知道了' }).click();

  const list = page.locator('.feed__list');
  const top = () => list.evaluate((el) => el.scrollTop);
  const chat = page.getByRole('tab', { name: /狼队讨论/ });
  const publicTab = page.getByRole('tab', { name: '公开发言' });
  const latest = page.getByRole('button', { name: /有新发言/ });
  function finishSpeaking() {
    publicEvents.push(...arriving);
    view.pending = 'speak';
  }
  return { list, top, chat, publicTab, latest, finishSpeaking };
}
