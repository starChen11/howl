import { expect, type Page, type Locator } from '@playwright/test';
import { ReplaySnapshotSchema } from '../../src/shared/replay-schema';

/** 检查正文的真实首行或末行是否既落在视口内，也落在每一层裁切容器内。 */
export async function expectInFrame(locator: Locator, edge?: 'start' | 'end') {
  await expect
    .poll(() =>
      locator.evaluate((el, where) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = Array.from(range.getClientRects());
        const line =
          where === 'start'
            ? lines[0]
            : where === 'end'
              ? lines.at(-1)
              : el.getBoundingClientRect();
        if (!line || line.width <= 0 || line.height <= 0) return false;
        let top = 0,
          left = 0,
          right = innerWidth,
          bottom = innerHeight;
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          const box = parent.getBoundingClientRect();
          if (style.overflowY !== 'visible') {
            top = Math.max(top, box.top);
            bottom = Math.min(bottom, box.bottom);
          }
          if (style.overflowX !== 'visible') {
            left = Math.max(left, box.left);
            right = Math.min(right, box.right);
          }
        }
        return (
          line.top >= top - 1 &&
          line.bottom <= bottom + 1 &&
          line.left >= left - 1 &&
          line.right <= right + 1 &&
          el.contains(
            document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2),
          )
        );
      }, edge),
    )
    .toBe(true);
}

/** 用真实结算与释放路径，控制原话、理由与页首用量摘要的高度。 */
export async function releasedSpeech(speech: string, reason: string, withUsage = false) {
  const { finishedGame } = await import('../fixtures/finished-replay');
  const { scriptedAgent } = await import('../../src/server/ai/agent');
  const { project } = await import('../../src/server/project');
  const { recordUsage } = await import('../../src/server/llm/usage');
  let active: unknown,
    gameId = '',
    calls = 0;
  const { record, registry } = await finishedGame(
    undefined,
    async (input) => {
      const result = await scriptedAgent(input);
      if (withUsage) {
        recordUsage(gameId, {
          gameId,
          seat: input.ctx.self.seat,
          seq: ++calls,
          day: input.ctx.day,
          phase: input.ctx.phase,
          model: 'scripted',
          thinking: false,
          latencyMs: 0,
          inputTokens: 2540,
          outputTokens: 510,
          cachedTokens: 0,
          attempt: 1,
          ok: true,
        });
        // 放逐票全弃，让第一组有原话和理由的对照以独立回顾出现。
        if (input.phase === 'DAY_VOTE' && result.action?.type === 'VOTE')
          return { ...result, action: { ...result.action, target: 'abstain' as const } };
      }
      if (result.action?.type !== 'SPEECH') return result;
      return { ...result, action: { ...result.action, text: speech }, thought: { reason } };
    },
    (games, _session, game) => {
      gameId = game.gameId;
      const state = games.stateOf(game);
      active = {
        view: project({ state, events: game.events, observer: game.playerSeat, pending: null }),
        version: state.seq,
        ai: { mode: game.aiMode },
        timer: null,
      };
    },
  );
  const id = record.gameId;
  const url = '**/api/games/' + id;
  await registry.release(id);
  const released = await registry.getGame(id);
  expect(released?.events).toHaveLength(0);
  const data = ReplaySnapshotSchema.parse(released?.snapshot);
  return { id, url, data, active };
}

export async function inspectReplayEntry({ page }: { page: Page }) {
  const speech = '昨晚听到前面几个人都在躲开关键问题，所以今天我一定会投三号一票。'
    .repeat(4)
    .slice(0, 128);
  const reason = '这票能够看清二号的立场。';
  await page.setViewportSize({ width: 360, height: 720 });
  for (const withUsage of [false, true]) {
    const { id, url, data } = await releasedSpeech(speech, reason, withUsage);
    await page.route(url, (route) =>
      route.fulfill({ status: 410, json: { error: 'GAME_EXPIRED' } }),
    );
    await page.route(url + '/replay', (route) => route.fulfill({ json: data }));
    await page.route(url + '/stream**', (route) => route.fulfill({ status: 204 }));
    await page.goto('/?game=' + id);
    const enter = page.getByRole('button', { name: '进入完整复盘' });
    await expect(enter).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    if (withUsage) {
      await expect(page.getByText(/模型调用 \d+ 次，输入/)).toBeVisible();
      await expect(page.getByText(/缓存命中 0 tokens/)).toBeVisible();
      await enter.click();
      await expect(page.getByText(/缓存命中 0 tokens/)).toBeVisible();
    } else {
      await expect(page.getByText(/模型调用/)).toHaveCount(0);
      await expect(page.getByText(/降级 0 次/)).toBeVisible();
      // Playwright 的 click 会自动滚到元素。改用实际滚轮和鼠标，保留用户读完谢幕后的落点。
      await page.mouse.move(180, 450);
      await page.mouse.wheel(0, 850);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(800);
      await expect(enter).toBeInViewport({ ratio: 1 });
      const box = await enter.boundingBox();
      if (!box) throw Error('进入完整复盘按钮没有尺寸');
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await expect(enter).toHaveCount(0);
    const detail = page.getByRole('region', { name: '节点详情' });
    const quote = detail.locator('.os-compare__bubble--public p');
    const why = detail.locator('.os-compare__bubble--os p').first();
    await expect(quote).toHaveText(speech);
    await expect(why).toHaveText(reason);
    await expectInFrame(quote, 'start');
    await expectInFrame(why, 'start');
    await expect(detail).toBeFocused();
    // 键盘重看保留同一条记录和翻牌前的正文位置。
    const heading = await detail.getByRole('heading').first().innerText();
    const back = page.getByRole('button', { name: '重看谢幕' });
    await back.focus();
    await page.keyboard.press('Enter');
    await enter.focus();
    await page.keyboard.press('Enter');
    await expect(detail).toBeFocused();
    await expect(detail.getByRole('heading').first()).toHaveText(heading);
    await expectInFrame(quote, 'start');
    await expectInFrame(why, 'start');
    // 保留实际点击路径。WebKit 鼠标点击按钮后未必让它获得焦点。
    const menu = page.getByRole('navigation', { name: '复盘菜单' });
    for (const name of ['身份', '视角', '推理']) {
      const opener = menu.getByRole('button', { name, exact: true });
      await opener.click();
      const dialog = page.getByRole('dialog', { name, exact: true });
      await expect(dialog).toBeFocused();
      if (withUsage) await dialog.getByRole('button', { name: '关闭', exact: true }).click();
      else await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
    await page.keyboard.press('Shift+Tab');
    await expect(menu.getByRole('button', { name: '视角', exact: true })).toBeFocused();
    if (!withUsage) {
      const timeline = page.getByRole('tab', { name: '时间线与票型' });
      await timeline.click();
      const list = page.locator('.replay-timeline__list');
      await list.focus();
      await list.evaluate((el) => {
        el.scrollTop = 117;
      });
      const listTop = await list.evaluate((el) => el.scrollTop);
      expect(listTop).toBeGreaterThan(100);
      await back.click();
      await page.getByRole('button', { name: '收起谢幕' }).click();
      await expect(timeline).toBeFocused();
      await expect(timeline).toBeInViewport({ ratio: 1 });
      await expect(timeline).toHaveAttribute('aria-selected', 'true');
      expect(await list.evaluate((el) => el.scrollTop)).toBe(listTop);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
  }
}

export async function inspectReplayFallback({ page }: { page: Page }) {
  const id = 'replay-ac7-ac8-ac20-ac21';
  const roleDefs: [string, string, string | null, string | null, boolean][] = [
    ['wolf', '狼人', 'bold', '强势带队', false],
    ['villager', '村民', 'calm', '冷静分析', true],
    ['seer', '预言家', null, null, true],
    ['witch', '女巫', 'careful', '谨慎派', true],
    ['villager', '村民', 'blunt', '直来直去', true],
    ['hunter', '猎人', 'shy', '温和观察', true],
    ['wolf', '狼人', 'sharp', '犀利质疑', false],
    ['villager', '村民', 'steady', '稳健派', true],
    ['wolf', '狼人', 'chaos', '爱搅局', false],
  ];
  const snapshot = ReplaySnapshotSchema.parse({
    gameId: id,
    seed: 17,
    finishedAt: 100,
    result: 'good',
    winCondition: '狼人全部出局',
    aiMode: 'model',
    seats: roleDefs.map(([role, roleLabel, personaId, personaLabel, alive], index) => ({
      seat: index + 1,
      role,
      roleLabel,
      personaId,
      personaLabel,
      alive,
    })),
    timeline: [
      { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
      {
        seq: 8,
        day: 1,
        phase: 'DAY_SPEECH',
        text: '系统代发（5 号本轮发言，未收到本人表态）：我先过。',
        speechSource: 'system',
        degradedSeq: 10,
      },
      { seq: 9, day: 1, phase: 'DAY_VOTE', text: '进入白天投票' },
      {
        seq: 10,
        day: 1,
        phase: 'DAY_SPEECH',
        text: '5 号发言降级：等待超时，系统代发，未收到本人表态（替代发言：我先过。）',
        degradation: {
          seat: 5,
          action: 'speech',
          reason: 'timeout',
          reasonLabel: '等待超时',
          source: 'system',
          speechSeq: 8,
          fallbackText: '我先过。',
          phase: 'DAY_SPEECH',
          detail: '5 号这轮发言降级（等待超时），系统已用短句代发（替代发言：我先过。）。',
        },
      },
      {
        seq: 11,
        day: 1,
        phase: 'DAY_SPEECH',
        text: '5 号发言：我先过。',
        speechSource: 'speaker',
        evidence: { kind: 'speech', seat: 5, text: '我先过。' },
      },
      { seq: 12, day: 1, phase: 'DAY_SPEECH', text: '2 号弃权发言' },
      {
        seq: 13,
        day: 1,
        phase: 'DAY_VOTE',
        text: '5 号投票降级：等待超时，系统已按规则补票（默认动作）',
        degradation: {
          seat: 5,
          action: 'vote',
          reason: 'timeout',
          reasonLabel: '等待超时',
          phase: 'DAY_VOTE',
          detail: '5 号这轮投票降级（等待超时），系统已按该阶段规则补票（默认动作）。',
        },
      },
      {
        seq: 14,
        day: 2,
        phase: 'DAY_SPEECH',
        text: '2 号降级（动作未知）：原因未知，具体处理方式无法核实',
        degradation: {
          seat: 2,
          action: 'unknown',
          reason: 'unknown',
          reasonLabel: '原因未知',
          detail: '2 号该轮发生降级（原因未知），动作未知，具体处理方式无法核实。',
        },
      },
      {
        seq: 15,
        day: 2,
        phase: 'FINISHED',
        text: '对局结束：狼人全部出局',
        evidence: { kind: 'end' },
      },
    ],
    thoughts: [],
    degraded: [10, 13, 14],
    usage: { calls: 8, inputTokens: 1800, outputTokens: 420, cachedTokens: 160 },
  });

  let replayReads = 0;
  const url = '**/api/games/' + id;
  await page.route(url, (route) => route.fulfill({ status: 410, json: { error: 'GAME_EXPIRED' } }));
  await page.route(url + '/replay', (route) => {
    replayReads += 1;
    return route.fulfill({ json: snapshot });
  });
  await page.route(url + '/replay/seat/**', (route) =>
    route.fulfill({
      json: {
        seat: 3,
        seq: 8,
        view: {
          publicEvents: [
            {
              seq: 8,
              type: 'SPEECH',
              visibleTo: 'public',
              payload: { seat: 5, text: '我先过。', speechSource: 'system' },
            },
          ],
          privateEvents: [],
        },
      },
    }),
  );
  await page.route(url + '/stream**', (route) => route.fulfill({ status: 204 }));

  const usageLine = '模型调用 8 次，输入 1800 / 输出 420 / 缓存命中 160 tokens';
  for (const [width, height] of [
    [1280, 800],
    [360, 720],
  ] as const) {
    const beforeReads = replayReads;
    await page.setViewportSize({ width, height });
    await page.goto('/?game=' + id);

    const status = page.getByRole('status');
    await expect(status).toContainText('共 9 条记录 · 降级 3 次');
    await expect(status).toContainText(usageLine);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: '进入完整复盘' }).click();
    await expect(status).toContainText(usageLine);
    expect(replayReads - beforeReads).toBe(1);

    if (width < 1024) await page.getByRole('tab', { name: '时间线与票型' }).click();
    const row8 = page.locator('[data-replay-seq="8"]');
    const row10 = page.locator('[data-replay-seq="10"]');
    const row11 = page.locator('[data-replay-seq="11"]');
    await expect(row8).toContainText('系统代发');
    await expect(row8).toContainText('对应降级 #10');
    await expect(row11.locator('.replay-timeline__badge')).toHaveCount(0);

    const summary = row10.locator('summary');
    await summary.scrollIntoViewIfNeeded();
    await summary.focus();
    await page.keyboard.press('Enter');
    const explain = row10.locator('details p');
    await expect(explain).toContainText('等待超时');
    await expect(explain).toContainText('关联原发言 #8');
    await expectInFrame(explain, 'start');
    await page.keyboard.press('Enter');
    await expect(row10.locator('details')).toHaveJSProperty('open', false);

    const unknown = page.locator('[data-replay-seq="14"] details');
    await unknown.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(unknown).toHaveJSProperty('open', true);
    await expect(unknown.locator('p')).toBeVisible();
    await expect(unknown).toContainText('原因未知');
    await expect(unknown).toContainText('动作未知');
    await page.keyboard.press('Enter');
    await expect(unknown).toHaveJSProperty('open', false);

    await row8.getByRole('button').click();
    await page.getByRole('button', { name: '视角 3号' }).click();
    const box = page.getByRole('region', { name: '席位视角' });
    await expect(box).toContainText('公开：系统代发（5 号本轮发言，未收到本人表态）：我先过。');
    await expect(box).not.toContainText('等待超时');
    await expect(box).not.toContainText('动作未知');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  }
}
