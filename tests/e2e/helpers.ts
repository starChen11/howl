import type { Page } from '@playwright/test';

/** 从首页走到一局：先读模式卡，选择离线演示（e2e 服务不接真实模型），主动确认。 */
export async function startFromHome(page: Page): Promise<void> {
  await page.getByRole('button', { name: '开始一局' }).click();
  const offline = page.locator('input[name="ai-mode"][value="scripted"]');
  await offline.waitFor();
  await offline.check();
  await page.getByRole('button', { name: '确认用「离线演示」开局' }).click();
}

/**
 * 把夜间行动点掉（e2e 用）。
 *
 * 夜间现在也由玩家操作：狼要讨论与刀人、神职要查验或用药。测试只关心白天流程时，
 * 用这个把夜间推进过去。返回是否点到了东西。
 */
/** 关键结果弹窗会盖住页面；测试里一律点「知道了」关掉。 */
export async function dismissResultModal(page: Page): Promise<void> {
  // 轮询/自动收起都可能让弹窗在下一刻才出现：多试几轮，直到真的没有遮罩。
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const button = page.getByRole('button', { name: '知道了' });
    if ((await button.count()) === 0) return;
    await button
      .first()
      .click({ timeout: 1_000 })
      .catch(() => undefined);
    if ((await page.locator('[role="alertdialog"]').count()) === 0) return;
    await page.waitForTimeout(100);
  }
}

export async function passNight(page: Page): Promise<boolean> {
  await dismissResultModal(page);
  for (let guard = 0; guard < 6; guard += 1) {
    const skipChat = page.getByRole('button', { name: '跳过' });
    if ((await skipChat.count()) > 0) {
      await skipChat
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      continue;
    }

    const target = page.getByRole('button', { name: /^(刀|验 \/ 查验|查验|选) \d+ 号$/ });
    if ((await target.count()) > 0) {
      await target
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      const confirm = page.getByRole('button', { name: /^确认(查验|刀)?/ });
      await confirm
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      continue;
    }

    // 狼队投票（RUL-13）：点第一个候选
    // 狼队自由投票：选目标 → 确认
    const wolfVote = page.getByRole('button', { name: /^选 \d+ 号$/ });
    if ((await wolfVote.count()) > 0) {
      await wolfVote
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      const confirm = page.getByRole('button', { name: '确认' });
      await confirm.click({ timeout: 2_000 }).catch(() => undefined);
      continue;
    }

    const noPotion = page.getByRole('button', { name: '不用药' });
    if ((await noPotion.count()) > 0) {
      await noPotion
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      continue;
    }

    return guard > 0;
  }
  return true;
}

/** 等到「轮到我发言」的输入框出现，途中把夜间行动点掉。 */

/**
 * 警长竞选：e2e 里玩家统一选择「不上警」，然后投第一票。
 * 返回是否点到了选举相关按钮（让 waitForMyTurn 继续下一轮）。
 */
export async function passSheriffElection(page: Page): Promise<boolean> {
  const noRun = page.getByRole('button', { name: '不上警' });
  if ((await noRun.count()) > 0) {
    await noRun
      .first()
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    return true;
  }

  const stay = page.getByRole('button', { name: '不退水' });
  if ((await stay.count()) > 0) {
    await stay
      .first()
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    return true;
  }

  const order = page.getByRole('button', { name: /^从 \d+ 号开始/ }).first();
  if ((await order.count()) > 0) {
    await order.click({ timeout: 2_000 }).catch(() => undefined);
    return true;
  }

  const tear = page.getByRole('button', { name: '撕掉警徽' });
  if ((await tear.count()) > 0) {
    await tear
      .first()
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    await page
      .getByRole('button', { name: '确认撕掉警徽' })
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    return true;
  }

  // 警下投票：点选候选 → 点确认投给（RFC-033 AC-9 两步防误触）。
  const sheriffVote = page.getByRole('button', { name: /^投 \d+ 号$/ }).first();
  if ((await sheriffVote.count()) > 0) {
    await sheriffVote.click({ timeout: 2_000 }).catch(() => undefined);
    await page
      .getByRole('button', { name: /^确认投给 \d+ 号$/ })
      .click({ timeout: 2_000 })
      .catch(() => undefined);
    return true;
  }
  return false;
}

/**
 * 遗言：轮到玩家时跳过。返回是否点到了遗言输入框。
 *
 * 专门的遗言用例（猎人出局）不会调用它，而是真的输入一句话。
 */
export async function passLastWords(page: Page): Promise<boolean> {
  const box = page.getByRole('textbox', { name: '遗言' });
  if ((await box.count()) === 0 || !(await box.first().isVisible())) return false;
  const skip = page.getByRole('button', { name: '跳过' }).last();
  await skip.click({ timeout: 2_000 }).catch(() => undefined);
  return true;
}

export async function waitForMyTurn(page: Page, timeoutMs = 45_000): Promise<void> {
  const box = page.getByLabel('你的发言');
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await dismissResultModal(page);
    if ((await box.count()) > 0 && (await box.first().isVisible())) return;
    if (await passLastWords(page)) continue;
    if (await passSheriffElection(page)) continue;
    if (await page.getByRole('heading', { name: '复盘' }).count()) {
      throw new Error('对局已经结束，等不到发言输入框');
    }

    // 轮到我投票时先投掉，否则等不到下一次发言（平票重投不能弃权）
    const abstain = page.getByRole('button', { name: '弃权' });
    if ((await abstain.count()) > 0) {
      await abstain
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      continue;
    }
    const vote = page.getByRole('button', { name: /^(投|选) \d+ 号$/ });
    if ((await vote.count()) > 0) {
      await vote
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      const confirm = page.getByRole('button', { name: /^确认(投给 \d+ 号)?$/ });
      await confirm
        .first()
        .click({ timeout: 2_000 })
        .catch(() => undefined);
      continue;
    }

    await passNight(page);
    await page.waitForTimeout(250);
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
export async function playUntilFinished(page: Page, gameId: string): Promise<string> {
  const act = async (version: number, action: unknown) => {
    await page.request.post(`/api/games/${gameId}/actions`, {
      data: { action, expectedVersion: version },
    });
  };

  for (let step = 0; step < 4000; step += 1) {
    const res = await page.request.get(`/api/games/${gameId}`);
    const body = (await res.json()) as {
      version: number;
      view: {
        phase: string;
        pending: string | null;
        self: { seat: number };
        legalTargets: (number | string)[];
        sheriffOrderOptions?: {
          startSeat: number;
          direction: 'clockwise' | 'counterclockwise';
        }[];
      };
    };
    if (body.view.phase === 'FINISHED') return gameId;
    await page.request.post(`/api/games/${gameId}/turn`, { data: { status: 'ready' } });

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
        await act(body.version, { type: 'WOLF_CHAT', ts, seat, text: '过' });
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
      default:
        await page.waitForTimeout(50);
    }
  }
  throw new Error('API 对局在 4000 步内没有终局');
}
