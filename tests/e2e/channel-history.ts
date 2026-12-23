import { expect, type Page } from '@playwright/test';
import { reachable, readableLine } from './readable-history';

export async function openChannels(
  page: Page,
  mode: 'history' | 'speech' | 'vote' | 'arriving' = 'history',
  reconnecting = false,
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
  // 重连后有时第一条是竞选发言。保留日期、署名和模型降级标记。
  const tagged = reconnecting && mode === 'vote';
  const opening = '我上警，请把票给我。';
  const closing = '我先过。';
  const dayStart = tagged ? 7 : 5;
  const publicEvents = [
    ...(tagged
      ? [
          ev(5, 'SHERIFF_SPEECH', { seat: 2, text: opening }),
          ev(6, 'DEGRADED', { seat: 2, fallbackText: opening }),
        ]
      : []),
    ev(dayStart, 'DAY_STARTED', { day: 1, diedLastNight: [9], speechStartSeat: 2 }),
    ...Array.from({ length: 7 }, (_, k) =>
      ev(dayStart + k + 1, 'SPEECH', {
        seat: k + 2,
        text:
          tagged && k === 6
            ? closing
            : '发言内容 ' +
              k +
              (mode !== 'history' ? '我想再听一下刚才的意见，之后再定。'.repeat(6) : '。。'),
      }),
    ),
  ];
  if (tagged) publicEvents.push(ev(dayStart + 8, 'DEGRADED', { seat: 8, fallbackText: closing }));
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
  if (reconnecting) {
    // 服务端需要客户端重取快照，此时视图轮询仍能返回。
    await page.route(`**/api/games/${gameId}/stream`, (r) =>
      r.fulfill({
        contentType: 'text/event-stream',
        body: 'id: 0\ndata: {"type":"error","id":0,"message":"SNAPSHOT_REQUIRED"}\n\n',
      }),
    );
  }
  await page.goto('/?game=' + gameId);
  await page.getByRole('button', { name: '知道了' }).click();

  const list = page.locator('.feed__list');
  const top = () => list.evaluate((el) => el.scrollTop);
  const chat = page.getByRole('tab', { name: /狼队讨论/ });
  const publicTab = page.getByRole('tab', { name: '公开发言' });
  const latest = page.getByRole('button', { name: /有新发言/ });
  function addSpeech() {
    publicEvents.push(...arriving.splice(0, 1));
  }
  function finishSpeaking() {
    publicEvents.push(...arriving);
    view.pending = 'speak';
  }
  return { list, top, chat, publicTab, latest, addSpeech, finishSpeaking };
}

/** 静音看首条长发言。新消息和输入框同时出现也别把正在读的话挤走。 */
export async function checkDesktopArrival(page: Page) {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.addInitScript(() =>
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined }),
  );
  const { list, top, chat, publicTab, latest, finishSpeaking } = await openChannels(
    page,
    'arriving',
  );
  await expect(page.locator('.feed__text')).toHaveCount(5);
  await expect(page.locator('#speech')).toHaveCount(0);
  await list.press('Home');
  await expect.poll(top).toBe(0);
  await expect.poll(() => readableLine(page, 'first')).toBe(true);
  const offsets = () =>
    page.evaluate(() => [scrollY, document.querySelector('.app__stage-col')?.scrollTop]);
  const before = await offsets();
  finishSpeaking();
  await expect(page.locator('#speech')).toBeVisible();
  await expect(latest).toContainText('2 条');
  await reachable(latest);
  await reachable(list);
  await reachable(publicTab);
  await reachable(chat);
  expect(await top()).toBe(0);
  expect(await offsets()).toEqual(before);
  expect(await readableLine(page, 'first'), '1024×600 输入框出现后仍能看到首条长话').toBe(true);
  await latest.click();
  await expect(latest).toHaveCount(0);
  await expect.poll(() => readableLine(page, 'last')).toBe(true);
}
