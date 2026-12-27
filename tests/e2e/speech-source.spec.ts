import { expect, test } from '@playwright/test';

import { encodeSseFrame } from '../../src/shared/stream';
import { dismissResultModal } from './helpers';
import { closeJournal, openJournal } from './readable-history';
import { installSpeech } from './speech-fixture';
import {
  buildOriginFixture,
  checkFoldedOriginLookup,
  FORGED_WORDS,
  SAME_WORDS,
  silentWav,
} from './voice-origin';

test.describe.configure({ mode: 'parallel' });

test('RFC-035 AC-1/3 · 混排语音只合成与播报真实原话，系统代发与存疑不占待播或延后投票', async ({
  page,
}) => {
  const { gameId, initial, voteFrame, recorded, speakerSeqs } = await buildOriginFixture();
  await installSpeech(page, false);
  const synthesized: number[] = [];
  const turnReports: string[] = [];
  let frame = initial;

  await page.route(`**/api/games/${gameId}**`, (route) => {
    const req = route.request();
    const url = req.url();
    if (url.endsWith(`/${gameId}`)) return route.fulfill({ json: frame });
    if (url.endsWith('/voice/synthesize')) {
      const { seq } = req.postDataJSON() as { seq: number };
      synthesized.push(seq);
      return route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav(seq) });
    }
    if (url.endsWith('/turn')) {
      const { status } = req.postDataJSON() as { status: string };
      turnReports.push(status);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 204 });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/?game=${gameId}`);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  // 切到包含系统代发、存疑、真同文、伪标签与跨转场归票代发的投票轮。
  frame = voteFrame;
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toBeVisible();
  await expect(stage).toContainText(`还有 ${speakerSeqs.length - 1} 条`);
  await expect(page.getByRole('button', { name: /^投 \d+ 号$/ })).toHaveCount(0);

  // 等真实原话发起合成与预取后点「快进本轮」解除阻塞；全程绝不合成系统代发或存疑序号。
  await expect.poll(() => synthesized.length).toBe(speakerSeqs.length);
  await stage.getByRole('button', { name: '快进本轮' }).click();
  await expect(stage).toHaveCount(0);
  await expect(page.getByRole('button', { name: '弃权', exact: true })).toBeEnabled();
  expect(turnReports.at(-1)).toBe('ready');

  const excluded = [
    recorded['sheriffSystem'],
    recorded['daySystem'],
    recorded['legacyUncertain'],
    recorded['finalSystem'],
  ];
  for (const seq of excluded) {
    expect(synthesized).not.toContain(seq);
  }
  expect(synthesized.every((seq) => speakerSeqs.includes(seq))).toBe(true);

  await expect(page.locator(`.feed__line[data-seq="${recorded['daySystem']}"]`)).toContainText(
    '系统代发',
  );
  await expect(page.locator(`.feed__line[data-seq="${recorded['realSame']}"]`)).toContainText(
    SAME_WORDS,
  );
  await expect(page.locator(`.feed__line[data-seq="${recorded['forgedLabel']}"]`)).toContainText(
    FORGED_WORDS,
  );
  await expect(
    page.locator(`.feed__line[data-seq="${recorded['legacyUncertain']}"]`),
  ).toContainText('来源存疑');
});

test('RFC-035 AC-3 · 纯系统代发与存疑短句不阻塞投票、零合成，仍遵守结果弹窗顺序', async ({
  page,
}) => {
  const { gameId, initial, voteFrame } = await buildOriginFixture();
  await installSpeech(page, false);
  const synthesized: number[] = [];
  const onlySystemEvents: typeof initial.view.publicEvents = [
    ...initial.view.publicEvents,
    {
      gameId,
      seq: initial.version + 1,
      ts: 400,
      type: 'SPEECH',
      visibleTo: 'public' as const,
      payload: { seat: 6, text: SAME_WORDS, speechSource: 'system' as const },
    },
    {
      gameId,
      seq: initial.version + 2,
      ts: 401,
      type: 'SPEECH',
      visibleTo: 'public' as const,
      payload: { seat: 7, text: SAME_WORDS, speechSource: 'uncertain' as const },
    },
  ];
  let frame = initial;

  await page.route(`**/api/games/${gameId}**`, (route) => {
    const url = route.request().url();
    if (url.endsWith(`/${gameId}`)) return route.fulfill({ json: frame });
    if (url.endsWith('/voice/synthesize')) {
      synthesized.push((route.request().postDataJSON() as { seq: number }).seq);
      return route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav(1) });
    }
    return route.fulfill({ status: 204 });
  });

  await page.goto(`/?game=${gameId}`);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  frame = {
    ...voteFrame,
    version: initial.version + 2,
    view: { ...voteFrame.view, publicEvents: onlySystemEvents },
  };
  await expect(page.getByRole('button', { name: '弃权', exact: true })).toBeEnabled();
  await expect(page.getByRole('region', { name: '当前发言' })).toHaveCount(0);
  expect(synthesized).toEqual([]);
});

test('RFC-035 AC-7 · 360×720 与 1280×800 折叠后按序回查，保护草稿、未读和笔记光标', async ({
  page,
}) => {
  await checkFoldedOriginLookup(page);
});

test('RFC-035 AC-8 · 无权者不可见私密故障提示，狼出局停播私聊且保留主动回查权限', async ({
  page,
}) => {
  const gameId = 'privacy-origin';
  await installSpeech(page, false);
  const villagerView = {
    version: 5,
    seed: 13,
    ai: { mode: 'model', model: 'deepseek-flash' },
    view: {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'NIGHT',
      day: 1,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      deadSeats: [] as number[],
      publicEvents: [
        {
          gameId,
          seq: 2,
          ts: 2,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: { seat: 3, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout', fallbackText: '密语' },
        },
        {
          gameId,
          seq: 3,
          ts: 3,
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: { seat: 4, phase: 'NIGHT_SEER', reason: 'timeout' },
        },
      ],
      privateEvents: [],
      legalTargets: [],
      pending: null,
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
    },
  };

  await page.route(`**/api/games/${gameId}**`, (route) => {
    const url = route.request().url();
    if (url.endsWith(`/${gameId}`)) return route.fulfill({ json: villagerView });
    if (url.includes('/stream')) {
      return route.fulfill({
        contentType: 'text/event-stream',
        body: encodeSseFrame({
          type: 'degraded',
          id: 6,
          seat: 5,
          phase: 'NIGHT_WITCH',
          reason: 'timeout',
          fallbackText: '绝密',
          consecutive: 3,
        }),
      });
    }
    return route.fulfill({ status: 204 });
  });

  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(`/?game=${gameId}`);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await expect(page.locator('.status__fallback')).toHaveCount(0);
  await expect(page.locator('.status')).not.toContainText('模型不稳定');
  await expect(page.locator('body')).not.toContainText('密语');
  await expect(page.locator('body')).not.toContainText('绝密');

  // 狼出局观战：停播私聊、默认只看公开、主动可查狼队记录与故障。
  const wolfId = 'wolf-spectator-origin';
  let wolfFrame = {
    version: 1,
    seed: 13,
    ai: { mode: 'model', model: 'deepseek-flash' },
    view: {
      ...villagerView.view,
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      pending: 'chat' as 'chat' | null,
      publicEvents: [],
      privateEvents: [] as Record<string, unknown>[],
      knowledge: { ...villagerView.view.knowledge, teammates: [4, 5] },
    },
  };
  await page.route(`**/api/games/${wolfId}**`, (route) =>
    route.request().url().endsWith(`/${wolfId}`)
      ? route.fulfill({ json: wolfFrame })
      : route.fulfill({ status: 204 }),
  );
  await page.goto(`/?game=${wolfId}`);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);

  wolfFrame = {
    ...wolfFrame,
    version: 3,
    view: {
      ...wolfFrame.view,
      privateEvents: [
        {
          gameId: wolfId,
          seq: 2,
          ts: 2,
          type: 'WOLF_CHAT_POSTED',
          visibleTo: 'wolves',
          payload: { seat: 4, text: '先刀 6 号。', round: 'night-chat' },
        },
        {
          gameId: wolfId,
          seq: 3,
          ts: 3,
          type: 'DEGRADED',
          visibleTo: 'wolves',
          payload: { seat: 5, phase: 'NIGHT_WOLF_CHAT', reason: 'timeout' },
        },
      ],
    },
  };
  const stage = page.getByRole('region', { name: '当前发言' });
  await expect(stage).toContainText('先刀 6 号。');
  await expect(stage).toContainText('还有 0 条');

  wolfFrame = {
    ...wolfFrame,
    version: 5,
    view: {
      ...wolfFrame.view,
      self: { seat: 1, role: 'wolf', alive: false, personaId: null },
      aliveSeats: [2, 3, 4, 5, 6, 7, 8, 9],
      deadSeats: [1],
      pending: null,
      privateEvents: [
        ...wolfFrame.view.privateEvents,
        {
          gameId: wolfId,
          seq: 4,
          ts: 4,
          type: 'WOLF_CHAT_POSTED',
          visibleTo: 'wolves',
          payload: { seat: 4, text: '死后私聊。', round: 'night-chat' },
        },
      ],
    },
  };
  await expect(stage).toHaveCount(0);
  await expect(page.locator('.status__fallback')).toHaveCount(0);
  await openJournal(page);
  await expect(page.locator('.feed')).not.toContainText('死后私聊。');
  await page.getByRole('tab', { name: /狼队讨论/ }).click();
  await expect(page.locator('.feed')).toContainText('死后私聊。');
  await expect(page.locator('.feed')).toContainText('讨论补位');
  await closeJournal(page);
});
