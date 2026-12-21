import { expect, test, type Locator } from '@playwright/test';
import { ReplaySnapshotSchema } from '../../src/shared/replay-schema';

import { finishGameByApi } from './helpers';

/**
 * RFC-034 AC-1 / AC-2 / AC-3 / AC-4 / AC-10：
 * 终局 9 人翻牌谢幕、双栏复盘首屏、视角节点追踪与 1280×800 / 360×720 响应式零横滚。
 */

test.describe('RFC-034 终局谢幕与双栏复盘（AC-1 / AC-2 / AC-10）', () => {
  test('1280×800 与 360×720 展示 9 人翻牌谢幕与双栏复盘，无横向滚动且视角不改时间线', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const gameId = await finishGameByApi(page, 13);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/?game=${gameId}`);
    await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 30_000 });

    // AC-1：终局先展示 9 人翻牌谢幕板，无横向溢出
    const curtain = page.getByRole('region', { name: '终局翻牌谢幕' });
    await expect(curtain).toBeVisible();
    await expect(curtain.locator('.curtain__card')).toHaveCount(9);
    const curtainOverflowDesktop = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(curtainOverflowDesktop).toBeLessThanOrEqual(0);

    // 切到 360×720 验证谢幕视图无横滚
    await page.setViewportSize({ width: 360, height: 720 });
    const curtainOverflowMobile = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(curtainOverflowMobile).toBeLessThanOrEqual(0);

    // 点击「进入完整复盘」进入双栏主视图
    await page.setViewportSize({ width: 1280, height: 800 });
    await curtain.getByRole('button', { name: '进入完整复盘' }).click();
    await expect(curtain).toHaveCount(0);

    // AC-2：无需开抽屉即可见全员身份总览、时间线与「嘴上发言 vs 内心 OS」对照
    await expect(page.getByRole('region', { name: '全员身份总览' })).toBeVisible();
    await expect(page.getByRole('region', { name: '复盘时间线' })).toBeVisible();
    await expect(page.getByRole('region', { name: '发言与内心 OS 对照' })).toBeVisible();

    // AC-3：切换视角前后 [data-replay-seq] 数量与文本完全不变
    const readTimeline = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-replay-seq]')).map((el) => ({
          seq: el.getAttribute('data-replay-seq'),
          text: el.textContent,
        })),
      );
    const before = await readTimeline();
    expect(before.length).toBeGreaterThan(0);

    const seat2Btn = page.getByRole('button', { name: '视角 2号' });
    await seat2Btn.click();
    await expect(seat2Btn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: '席位视角' })).toBeVisible({ timeout: 10_000 });
    const after = await readTimeline();
    expect(after).toEqual(before);

    // 1280×800 与 360×720 双视口复盘主视图均无横向滚动
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 360, height: 720 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${vp.width}px 复盘页出现横向滚动`).toBeLessThanOrEqual(0);
    }

    // 手机端可切换至「发言与内心 OS」栏目查看对照卡
    await page.getByRole('tab', { name: '发言与内心 OS' }).click();
    await expect(page.getByRole('region', { name: '发言与内心 OS 对照' })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    // RFC-037 · 对照服务端原记录，放逐、唱票和发言均回到原序号。
    const raw = await page.request.get('/api/games/' + gameId + '/replay');
    const snapshot = ReplaySnapshotSchema.parse(await raw.json());
    expect(snapshot.thoughts).toEqual([]);
    expect(before.map((row) => Number(row.seq))).toEqual(snapshot.timeline.map((e) => e.seq));
    const exile = snapshot.timeline.find((e) => e.evidence?.kind === 'exile');
    if (exile?.evidence?.kind !== 'exile' || !exile.evidence.ballotSeq)
      throw new Error('本局没有找到对应唱票');
    const ballotSeq = exile.evidence.ballotSeq;
    const detail = page.getByRole('region', { name: '节点详情' });
    const selected = page.locator('[data-replay-seq]:has(.replay-entry[aria-pressed="true"])');
    const timeline = page.locator('.replay-timeline__list');
    const noScroll = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    const checkLink = async () => {
      const link = detail.getByRole('button', { name: '查看本轮票型' });
      await expect(link).toBeVisible();
      await expectInFrame(link);
      const pos = await timeline.evaluate((el) => el.scrollTop);
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(detail).toBeFocused();
      await expect(selected).toHaveAttribute('data-replay-seq', String(ballotSeq));
      await expect(detail.getByRole('region', { name: '放逐票型' })).toBeVisible();
      await detail.getByRole('button', { name: /回看投票前原话/ }).click();
      const utterance = snapshot.timeline
        .filter(
          (e) =>
            e.day === exile.day &&
            e.seq < ballotSeq &&
            (e.phase === 'DAY_SPEECH' || e.phase === 'DAY_SHERIFF_FINAL_SPEECH') &&
            e.evidence?.kind === 'speech',
        )
        .at(-1);
      if (utterance?.evidence?.kind !== 'speech') throw new Error('预期首轮有发言');
      await expect(selected).toHaveAttribute('data-replay-seq', String(utterance.seq));
      await expect(detail.locator('.os-compare__bubble--public p')).toHaveText(
        utterance.evidence.text,
      );
      await expect(detail.locator('.os-compare__bubble--os')).toHaveCount(0);
      await expect(detail).toContainText('没有与这次发言对应的 AI 动机记录');
      await detail.getByRole('button', { name: '返回票型' }).click();
      await detail.getByRole('button', { name: '返回放逐记录' }).click();
      await expect(link).toBeFocused();
      await expect(selected).toHaveAttribute('data-replay-seq', String(exile.seq));
      expect(await timeline.evaluate((el) => el.scrollTop)).toBe(pos);
      expect(await readTimeline()).toEqual(before);
      await noScroll();
    };
    await expect(selected).toHaveAttribute('data-replay-seq', String(exile.seq));
    await page.keyboard.press('Home');
    await page.evaluate(() => window.scrollTo(0, 0));
    await checkLink();
    await page.setViewportSize({ width: 360, height: 720 });
    await page.getByRole('button', { name: '重看谢幕' }).click();
    await page.getByRole('button', { name: '进入完整复盘' }).click();
    await expect(detail.getByRole('heading', { name: /被放逐/ })).toBeVisible();
    await expectInFrame(detail.getByRole('heading', { name: /被放逐/ }));
    await checkLink();
    const inspector = page.getByRole('button', { name: '视角', exact: true });
    await inspector.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog', { name: '视角' });
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(drawer.getByRole('button', { name: '关闭' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(inspector).toBeFocused();
    await page.getByRole('tab', { name: '时间线与票型' }).click();
    await page
      .getByRole('navigation', { name: '关键时刻' })
      .getByRole('button', { name: /首次放逐/ })
      .click();
    await expect(detail).toBeFocused();
    await expectInFrame(detail.getByRole('heading', { name: /被放逐/ }));
    await noScroll();

    // 在实际终局快照上只延长一段原话，核实首尾均能在视口和裁切祖先中读到。
    const long =
      '开头这一句我听见了。' +
      '这轮要把每个人的选择和前后发言核对一下。'.repeat(38) +
      '这里才是末句。';
    const latest = snapshot.timeline
      .filter((e) => e.day === exile.day && e.seq < ballotSeq && e.evidence?.kind === 'speech')
      .at(-1);
    if (latest?.evidence?.kind !== 'speech') throw new Error('缺少原话');
    latest.evidence.text = long;
    latest.text = latest.evidence.seat + ' 号发言：' + long;
    await page.route('**/api/games/' + gameId + '/replay', (route) =>
      route.fulfill({ json: snapshot }),
    );
    await page.reload();
    await page.getByRole('button', { name: '进入完整复盘' }).click();
    await detail.getByRole('button', { name: /回看投票前原话/ }).click();
    const words = detail.locator('.os-compare__bubble--public p');
    await expect(words).toHaveText(long);
    for (const [width, height] of [
      [360, 720],
      [1280, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      await noScroll();
      for (const edge of ['start', 'end'] as const) {
        await words.evaluate((el, where) => el.scrollIntoView({ block: where }), edge);
        await expectInFrame(words, edge);
      }
    }
    const restart = page.getByRole('button', { name: '再来一局' });
    await restart.click();
    await expect(page).not.toHaveURL(new RegExp(gameId));
    await expect(page.getByRole('heading', { name: '复盘', exact: true })).toHaveCount(0);
    await expect(page.getByText(long)).toHaveCount(0);
    await expect(page.locator('[data-replay-seq]')).toHaveCount(0);
  });
});

/** 检查正文的真实首行或末行是否既落在视口内，也落在每一层裁切容器内。 */
async function expectInFrame(locator: Locator, edge?: 'start' | 'end') {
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

test('RFC-037 · 释放局的长发言与动机同屏，错过终局仍能进入原局，键盘可读全文', async ({ page }) => {
  const { finishedGame } = await import('../fixtures/finished-replay');
  const { scriptedAgent } = await import('../../src/server/ai/agent');
  const { project } = await import('../../src/server/project');
  const speech = '昨晚听到前面几个人都在躲开关键问题，所以今天我先听完大家再判断。'
    .repeat(4)
    .slice(0, 128);
  const reason = '我想听清前后几轮是否一致，才知道这轮要相信谁。'.repeat(6);
  let active: unknown;
  const { record, registry } = await finishedGame(
    undefined,
    async (input) => {
      const result = await scriptedAgent(input);
      if (result.action?.type !== 'SPEECH') return result;
      return { ...result, action: { ...result.action, text: speech }, thought: { reason } };
    },
    (games, _session, game) => {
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
  let reads = 0,
    snapshots = 0,
    showOld = false;
  await page.route(url, (route) => {
    reads++;
    return showOld
      ? route.fulfill({ json: active })
      : route.fulfill({ status: 410, json: { error: 'GAME_EXPIRED' } });
  });
  await page.route(url + '/replay', (route) => {
    snapshots++;
    return route.fulfill({ json: data });
  });
  await page.route(url + '/stream**', (route) => route.fulfill({ status: 204 }));
  for (const [width, height, lapsed] of [
    [360, 720, false],
    [1280, 800, true],
    [360, 720, true],
  ] as const) {
    await page.setViewportSize({ width, height });
    const before = snapshots;
    showOld = lapsed;
    await page.goto('/?game=' + id);
    if (lapsed) {
      await expect(page.getByRole('banner')).toBeVisible();
      showOld = false;
    }
    await page.getByRole('button', { name: '进入完整复盘' }).click({ timeout: 6000 });
    const views = reads;
    expect(snapshots - before).toBe(1);
    const detail = page.getByRole('region', { name: '节点详情' });
    const quote = detail.locator('.os-compare__bubble--public p');
    const why = detail.locator('.os-compare__bubble--os p').first();
    await expect(quote).toHaveText(speech);
    await expect(why).toHaveText(reason);
    await expectInFrame(quote, 'start');
    await expectInFrame(why, 'start');
    const expand = detail.getByRole('button', { name: '展开原话' });
    await expand.focus();
    await page.keyboard.press('Enter');
    await expect(detail.getByRole('button', { name: '收起原话' })).toBeFocused();
    for (const body of [quote, why]) {
      for (const edge of ['start', 'end'] as const) {
        await body.evaluate((el, block) => el.scrollIntoView({ block }), edge);
        await expectInFrame(body, edge);
      }
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    expect([reads, snapshots]).toEqual([views, before + 1]);
  }
});
