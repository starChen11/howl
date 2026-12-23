import { expect, type Page } from '@playwright/test';

import type { GameViewResponse } from '../../src/client/api';

/** 连击之间留出约一次 60Hz 刷新，用第二击检查遮罩后的控件。 */
export const CLICK_DELAY_MS = Math.ceil(1000 / 60);

/** 只在状态没变时让出一帧，不为每个操作额外睡眠。 */
export async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

/** 请求实际到达且发牌提示可见后就放行，慢机器也不会错过提示。 */
export async function checkDealingDuringLoad(
  page: Page,
  url: RegExp,
  start: () => Promise<unknown>,
) {
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() === 'GET') await pending;
    await route.continue();
  });
  try {
    await Promise.all([
      page.waitForRequest((req) => req.method() === 'GET' && url.test(req.url()), {
        timeout: 5_000,
      }),
      start(),
    ]);
    await expect(page.getByText('正在发牌…')).toBeVisible({ timeout: 5_000 });
  } finally {
    release();
  }
}

/** 从首页走到一局：先读模式卡，选择离线演示（e2e 服务不接真实模型），主动确认。 */
export async function startFromHome(page: Page): Promise<void> {
  await page.getByRole('button', { name: '开始一局' }).click();
  const offline = page.locator('input[name="ai-mode"][value="scripted"]');
  await offline.waitFor();
  await offline.check();
  await page.getByRole('button', { name: '确认用「离线演示」开局' }).click();
}

/** 关键结果弹窗会盖住页面；测试里一律点「知道了」关掉。 */
export async function dismissResultModal(page: Page): Promise<void> {
  // 轮询/自动收起都可能让弹窗在下一刻才出现：多试几轮，直到真的没有遮罩。
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const layer = await page.evaluate(() =>
      document.querySelector('.result-modal__backdrop')?.getAttribute('data-dialog-layer'),
    );
    if (!layer) return;
    const card = page.locator(`[data-dialog-layer="${layer}"]`);
    await card
      .getByRole('button', { name: '知道了' })
      .click({ timeout: 1_000 })
      .catch(() => undefined);
    await card.waitFor({ state: 'detached', timeout: 1_000 });
  }
}

// 只用于需要推进到白天或终局的准备步骤。保留按人、按版本校验和引擎的全员准备结算。
async function readyForWolfVote(page: Page, path: string, { version, view }: GameViewResponse) {
  const seat = view.self.seat;
  const result = await page.request.post(`${path}/actions`, {
    data: { action: { type: 'WOLF_READY', seat, ts: Date.now() }, expectedVersion: version },
  });
  if (result.status() === 409) return false;
  if (!result.ok()) throw new Error(`狼队准备失败：${result.status()}`);
  const { events } = (await result.json()) as {
    events: { type: string; seq: number; payload: { seat?: number } }[];
  };
  const marked = events.some(
    (e) => e.seq > version && e.type === 'WOLF_READY_MARKED' && e.payload.seat === seat,
  );
  if (!marked) {
    throw new Error('未收到本轮本人的狼队准备事件');
  }
  return true;
}

/** 使用本页自己的轮询响应确定局号，兼容 ?seed= 直达页。只听不点的到期专项不走这里。 */
async function finishOpeningChat(page: Page) {
  const chat = page.locator('#wolf-chat');
  if (!(await chat.isVisible())) return false;
  // 首次渲染可能落在外层检查之后。此时输入框虽可见，入夜卡仍让牌桌处于
  // inert，队友尚未开口。先关卡片，让页面自己报告 ready，再提交本人的准备。
  await dismissResultModal(page);
  const response = await page.waitForResponse(
    (res) =>
      res.request().method() === 'GET' &&
      res.ok() &&
      /^\/api\/games\/[^/]+$/.test(new URL(res.url()).pathname),
    { timeout: 2_000 },
  );
  const body = (await response.json()) as GameViewResponse;
  if (body.view.pending !== 'chat') return true;
  if (await readyForWolfVote(page, new URL(response.url()).pathname, body)) {
    await chat.waitFor({ state: 'hidden', timeout: 2_000 });
  }
  return true;
}

/** 只操作当前可用的按钮。若动作期间换了回合，返回牌桌重新找目标。 */
async function clickAvailable(page: Page, name: RegExp): Promise<boolean> {
  const button = page.getByRole('button', { name, disabled: false }).first();
  if (!(await button.isVisible())) return false;
  try {
    await button.click({ timeout: 2_000 });
    return true;
  } catch (error) {
    if (!(await button.isVisible()) || (await page.getByRole('alertdialog').isVisible())) {
      return false;
    }
    throw error;
  }
}

export async function passNight(page: Page): Promise<boolean> {
  if (await finishOpeningChat(page)) return true;
  // 选人和确认分开处理。优先完成已选的动作，避免切换阶段后又点一次旧候选。
  if (await clickAvailable(page, /^确认((查验|刀|验 \/ 查验|验) \d+ 号)?$/)) return true;
  if (await clickAvailable(page, /^(刀|验 \/ 查验|查验|选) \d+ 号$/)) return true;
  return clickAvailable(page, /^不用药$/);
}

/** 警长竞选时不上警，警下选第一位候选。 */
export async function passSheriffElection(page: Page): Promise<boolean> {
  if (await clickAvailable(page, /^(确认撕掉警徽|确认投给 \d+ 号)$/)) return true;
  if (await clickAvailable(page, /^(不上警|不退水|撕掉警徽)$|^从 \d+ 号开始/)) return true;
  return clickAvailable(page, /^投 \d+ 号$/);
}

/** 专门的遗言用例自行输入，这里只处理走到普通发言前的准备。 */
export async function passLastWords(page: Page): Promise<boolean> {
  if (!(await page.getByRole('textbox', { name: '遗言' }).isVisible())) return false;
  return clickAvailable(page, /^跳过/);
}

export async function waitForMyTurn(page: Page, timeoutMs = 45_000): Promise<void> {
  const box = page.getByLabel('你的发言');
  const deadline = Date.now() + timeoutMs;
  // 确认开局后会跳转。等新牌桌挂载，再在页内读弹窗和绘制帧。
  await page.locator('.app').waitFor({ timeout: timeoutMs });
  while (Date.now() < deadline) {
    await dismissResultModal(page);
    if (await box.isVisible()) return;
    if (await page.getByRole('heading', { name: '复盘' }).count()) {
      throw new Error('对局已经结束，等不到发言输入框');
    }

    if (await passLastWords(page)) continue;
    if (await passSheriffElection(page)) continue;
    if (await clickAvailable(page, /^弃权$/)) continue;
    if (await passNight(page)) continue;
    await nextFrame(page);
  }
  throw new Error('等到超时也没轮到我发言');
}

/**
 * 用 API 把一局打完（玩家每次都用合法动作过掉），返回终局 gameId。
 * 赛后拷问的 e2e 只需要一个真实的终局快照，不需要再在浏览器里打完整一局。
 */
export async function finishGameByApi(page: Page, seed = 13): Promise<string> {
  const created = await page.request.post('/api/games', {
    data: { mode: 'slaughter-side', seed, playerSeat: 1, aiMode: 'scripted' },
  });
  if (!created.ok()) throw new Error(`创建对局失败：${created.status()}`);
  const { gameId } = (await created.json()) as { gameId: string };
  await page.request.post(`/api/games/${gameId}/play`);

  return playUntilFinished(page, gameId);
}

/** 沿用建局页的会话。每轮通过同一套合法动作推进，明确收到终局才返回。 */
export async function playUntilFinished(
  page: Page,
  gameId: string,
  activeTable = false,
): Promise<string> {
  const path = `/api/games/${gameId}`;
  let preparedNight: number | undefined;
  let lastVersion: number | undefined;
  const act = async (version: number, action: unknown) => {
    const result = await page.request.post(`${path}/actions`, {
      data: { action, expectedVersion: version },
    });
    if (!result.ok() && result.status() !== 409)
      throw new Error(`对局操作失败：${result.status()}`);
  };

  for (let step = 0; step < 4000; step += 1) {
    const res = await page.request.get(path, { failOnStatusCode: true });
    const body = (await res.json()) as GameViewResponse;
    if (body.view.phase === 'FINISHED') return gameId;
    // 从真人交票接着打时，牌桌仍在轮询。结果卡可能晚于接口响应出现，
    // 同一版本也要在页面上确认。界面自行报告是否可操作，脚本不与它抢报。
    if (activeTable) await dismissResultModal(page);
    if (body.version === lastVersion) {
      // 对局没有推进时让出一帧，避免重复上报和重复操作。
      await nextFrame(page);
      continue;
    }
    lastVersion = body.version;
    if (!activeTable) {
      await page.request.post(`${path}/turn`, {
        data: { status: 'ready' },
        failOnStatusCode: true,
      });
    }

    const seat = body.view.self.seat;
    const target = body.view.legalTargets.find(
      (candidate) => typeof candidate === 'number' && candidate !== seat,
    );
    const ts = 0;

    switch (body.view.pending) {
      case 'speak':
        await act(body.version, { type: 'SPEECH_SKIP', ts, seat });
        break;
      case 'vote':
        await act(body.version, {
          type: 'VOTE',
          ts,
          seat,
          target: typeof target === 'number' ? target : 'abstain',
        });
        break;
      case 'chat':
        if (preparedNight !== body.view.day && (await readyForWolfVote(page, path, body))) {
          preparedNight = body.view.day;
        }
        break;
      case 'wolf-vote':
      case 'wolf-runoff':
        if (typeof target === 'number') {
          await act(body.version, { type: 'WOLF_VOTE', ts, seat, target });
        }
        break;
      case 'check':
        if (typeof target === 'number') {
          await act(body.version, { type: 'SEER_CHECK', ts, seat, target });
        }
        break;
      case 'witch':
        await act(body.version, { type: 'WITCH_ACT', ts, seat, potion: 'none' });
        break;
      case 'shoot':
        await act(body.version, { type: 'HUNTER_SHOOT', ts, seat });
        break;
      case 'last-words':
        await act(body.version, { type: 'SPEECH_SKIP', ts, seat });
        break;
      case 'sheriff-signup':
        await act(body.version, { type: 'SHERIFF_SIGNUP', ts, seat, run: false });
        break;
      case 'sheriff-speech':
      case 'sheriff-pk':
      case 'sheriff-final-speech':
        await act(body.version, { type: 'SPEECH_SKIP', ts, seat });
        break;
      case 'sheriff-withdraw':
        await act(body.version, { type: 'SHERIFF_WITHDRAW', ts, seat, withdraw: false });
        break;
      case 'sheriff-vote':
        await act(body.version, {
          type: 'SHERIFF_VOTE',
          ts,
          seat,
          target: typeof target === 'number' ? target : 'abstain',
        });
        break;
      case 'sheriff-runoff':
        if (typeof target === 'number') {
          await act(body.version, { type: 'SHERIFF_VOTE', ts, seat, target });
        }
        break;
      case 'sheriff-order': {
        const option = body.view.sheriffOrderOptions?.[0];
        if (option !== undefined) {
          await act(body.version, {
            type: 'SHERIFF_ORDER',
            ts,
            seat,
            startSeat: option.startSeat,
            direction: option.direction,
          });
        }
        break;
      }
      case 'badge-transfer':
        await act(body.version, { type: 'BADGE_TRANSFER', ts, seat, target: 'tear' });
        break;
    }
  }
  throw new Error('API 对局在 4000 步内没有终局');
}
