import { expect, test } from '@playwright/test';

import { dismissResultModal, passSheriffElection, startFromHome, waitForMyTurn } from './helpers';
import { openWithShortNarration } from './short-narration';

/**
 * RFC-012 §5 AC-1 / AC-8 / AC-9 / AC-10 / AC-11。
 *
 * 覆盖两条真浏览器才测得出的东西：
 * - 布局（360px 无横滚、1100px 两栏 / 1023px 单列、输入区不遮挡状态）；
 * - 键盘（Tab 可达、Enter 可触发）。
 */

test.describe('整局界面', () => {
  test('主路径：能开一局、看到状态条与席位、发言区可达', async ({ page }) => {
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();

    await expect(page.getByRole('heading', { name: 'Howl' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '讨论内容' })).toBeVisible();
    await expect(page.getByRole('button', { name: /菜单/ })).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();
  });

  test('360px 视口没有横向滚动', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 720 });
    await page.goto('/?seed=13');

    // 等界面真的挂载：加载屏只有一行字，永远不会溢出（评审 C-116 的假绿）。
    await expect(page.locator('.app')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('1100×800 桌面布局：常驻 9 席位阵 + 身份卡侧栏与讨论主栏两栏，菜单席位仍可用', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);

    const columns = await page.evaluate(() => {
      const main = document.querySelector('.app__main');
      if (main === null) return '';
      return getComputedStyle(main).gridTemplateColumns;
    });
    // 侧栏 280px + 主栏
    expect(columns.split(' ').filter(Boolean)).toHaveLength(2);
    await expect(page.locator('.app__side .idcard')).toBeVisible();
    await expect(page.locator('.feed')).toBeVisible();

    // RFC-033 AC-4 / 演进 RFC-012 AC-9：未开 ESC 菜单时，主屏即常驻渲染全部 9 席角色卡。
    const roster = page.locator('.seat-roster');
    await expect(roster).toBeVisible();
    await expect(roster.locator('.seat-card')).toHaveCount(9);
    await expect(roster.locator('.seat-card .char-avatar')).toHaveCount(9);
    await expect(roster.locator('.seat-card__you')).toHaveCount(1);

    // ESC 菜单的「席位」tab 同步保留带头像只读列表。
    await page.getByRole('button', { name: '菜单（ESC）' }).click();
    await page.getByRole('tab', { name: '席位' }).click();
    await expect(page.locator('.seats')).toBeVisible();
    await expect(page.locator('.seat__button')).toHaveCount(9);
    await expect(page.getByRole('button', { name: /^1 号：/ })).toBeVisible();
  });

  test('RFC-033 AC-4 · 1280×800 与 360×720 未开菜单即常驻 9 席角色阵且手机零横滚', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWithShortNarration(page, '/?seed=13');
    await expect(page.locator('.app')).toBeVisible();
    await waitForMyTurn(page);
    await dismissResultModal(page);

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 360, height: 720 },
    ]) {
      await page.setViewportSize(viewport);
      const roster = page.locator('.seat-roster');
      await expect(roster).toBeVisible();
      const cards = roster.locator('.seat-card');
      await expect(cards).toHaveCount(9);

      const snapshot = await page.evaluate(() => {
        const rosterEl = document.querySelector('.seat-roster');
        const statusEl = document.querySelector('.status');
        const items = Array.from(document.querySelectorAll('.seat-roster .seat-card'));
        const texts = items.map((el) => el.textContent ?? '');
        const hasAvatar = items.every(
          (el) => el.querySelector('.char-avatar img, .char-avatar__fallback') !== null,
        );
        const hasNick = items.every(
          (el) => (el.querySelector('.seat-card__nick')?.textContent?.trim().length ?? 0) > 0,
        );
        const hasStatus = items.every(
          (el) => (el.querySelector('.seat-card__status')?.textContent?.trim().length ?? 0) > 0,
        );
        const aliveNickDecorations = items
          .filter((el) => !el.classList.contains('seat-card--dead'))
          .map((el) => {
            const nick = el.querySelector('.seat-card__nick');
            return nick === null ? '' : getComputedStyle(nick).textDecorationLine;
          });
        const deadNickDecorations = items
          .filter((el) => el.classList.contains('seat-card--dead'))
          .map((el) => {
            const nick = el.querySelector('.seat-card__nick');
            return nick === null ? '' : getComputedStyle(nick).textDecorationLine;
          });
        const speakingCount = items.filter((el) =>
          el.classList.contains('seat-card--speaking'),
        ).length;
        const selfCount = items.filter((el) => el.querySelector('.seat-card__you') !== null).length;
        return {
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          rosterHeight: rosterEl?.getBoundingClientRect().height ?? 0,
          statusHeight: statusEl?.getBoundingClientRect().height ?? 0,
          hasAvatar,
          hasNick,
          hasStatus,
          aliveNickDecorations,
          deadNickDecorations,
          speakingCount,
          selfCount,
          texts,
        };
      });

      expect(snapshot.overflowX, `${viewport.width}px 整页横向溢出`).toBeLessThanOrEqual(0);
      expect(snapshot.hasAvatar).toBe(true);
      expect(snapshot.hasNick).toBe(true);
      expect(snapshot.hasStatus).toBe(true);
      expect(snapshot.aliveNickDecorations.length).toBeGreaterThan(0);
      expect(
        snapshot.aliveNickDecorations.every((line) => line === 'none'),
        `${viewport.width}px 存活席位昵称不应被划删除线: ${JSON.stringify(snapshot.aliveNickDecorations)}`,
      ).toBe(true);
      expect(
        snapshot.deadNickDecorations.every((line) => line.includes('line-through')),
        `${viewport.width}px 出局席位昵称应保留删除线`,
      ).toBe(true);
      expect(snapshot.selfCount).toBe(1);
      expect(snapshot.speakingCount).toBeGreaterThanOrEqual(1);
      for (let seat = 1; seat <= 9; seat += 1) {
        expect(snapshot.texts[seat - 1]).toContain(`${seat}号`);
      }
      if (viewport.width < 1024) {
        expect(snapshot.rosterHeight).toBeLessThanOrEqual(72);
        expect(snapshot.statusHeight).toBeLessThanOrEqual(84);
      }
    }
  });

  test('1023px 视口是单列布局（<1024px 断点）', async ({ page }) => {
    await page.setViewportSize({ width: 1023, height: 800 });
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);

    const columns = await page.evaluate(() => {
      const main = document.querySelector('.app__main');
      if (main === null) return '';
      return getComputedStyle(main).gridTemplateColumns;
    });
    expect(columns.split(' ').filter(Boolean)).toHaveLength(1);
  });

  test('ESC 菜单：初始焦点在对话框内，Tab 不逃逸，关闭后焦点归还原按钮', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);

    const opener = page.getByRole('button', { name: '菜单（ESC）' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: '游戏菜单' });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() => dialog.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);

    let escaped = false;
    for (let hop = 0; hop < 24; hop += 1) {
      await page.keyboard.press('Tab');
      if (!(await dialog.evaluate((element) => element.contains(document.activeElement)))) {
        escaped = true;
        break;
      }
    }
    expect(escaped, 'Tab 焦点逃出了 aria-modal 对话框').toBe(false);
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() => opener.evaluate((element) => element === document.activeElement))
      .toBe(true);
  });

  test('手机视口下输入区不遮挡状态条', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await openWithShortNarration(page, '/?seed=13');
    await expect(page.locator('.app')).toBeVisible();

    // 等到输入区真的出现（玩家轮）
    await waitForMyTurn(page);
    await dismissResultModal(page);
    const box = page.getByLabel('你的发言');

    // 三段式布局：状态条 / 主区 / 底部，互不重叠。
    // 注意：主区内部滚动，席位可能滚到主区之外——它被主区裁剪，不算遮挡。
    const regions = await page.evaluate(() => {
      const rect = (selector: string) => {
        const element = document.querySelector(selector);
        if (element === null) return null;
        const { top, bottom, left, right } = element.getBoundingClientRect();
        return { top, bottom, left, right };
      };
      return {
        banner: rect('.status'),
        main: rect('.app__main'),
        footer: rect('.app__footer'),
      };
    });

    type Box = { top: number; bottom: number; left: number; right: number };
    const toBox = (
      box: { x: number; y: number; width: number; height: number } | null,
    ): Box | null =>
      box === null
        ? null
        : { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width };

    const overlap = (a: Box | null, b: Box | null): number => {
      if (a === null || b === null) return 0;
      const vertical = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      const horizontal = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      return vertical > 0 && horizontal > 0 ? vertical : 0;
    };

    expect(overlap(regions.banner, regions.footer)).toBeLessThanOrEqual(0);
    expect(overlap(regions.main, regions.footer)).toBeLessThanOrEqual(0);

    // 输入框自身也不能盖住状态条与计时器（C-118：只比 banner/footer 会漏）。
    const input = await box.boundingBox();
    const bannerBox = await page.getByRole('banner').boundingBox();
    const timerBox = await page.getByRole('timer').boundingBox();
    expect(input).not.toBeNull();
    if (input !== null && bannerBox !== null) {
      expect(overlap(toBox(input), toBox(bannerBox))).toBeLessThanOrEqual(0);
    }
    if (input !== null && timerBox !== null) {
      expect(overlap(toBox(input), toBox(timerBox))).toBeLessThanOrEqual(0);
    }

    // 底部区域里的输入框必须真的可点（没被别的东西盖住）
    const hit = await box.evaluate((element) => {
      const { top, left, width, height } = element.getBoundingClientRect();
      const topElement = document.elementFromPoint(left + width / 2, top + height / 2);
      return element.contains(topElement) || element === topElement;
    });
    expect(hit).toBe(true);
  });

  test('对局进行中不出现真相视图入口（SEC-6）', async ({ page }) => {
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();

    await expect(page.getByRole('button', { name: /真相视图/ })).toHaveCount(0);
  });

  test('焦点可见：Tab 之后焦点元素有可见 outline', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);

    // 弹窗关闭后焦点可能落在 body 或禁用控件上；连续 Tab，直到落到可聚焦元素。
    let outline: { width: string; style: string } | null = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await page.keyboard.press('Tab');
      outline = await page.evaluate(() => {
        const element = document.activeElement;
        if (element === null || element === document.body) return null;
        const style = getComputedStyle(element);
        return { width: style.outlineWidth, style: style.outlineStyle };
      });
      if (outline !== null && Number.parseFloat(outline.width) > 0) break;
    }

    expect(outline).not.toBeNull();
    expect(Number.parseFloat(outline?.width ?? '0')).toBeGreaterThan(0);
    expect(outline?.style).not.toBe('none');
  });

  test('对比度：正文与次要文字达到 AA', async ({ page }) => {
    await page.goto('/?seed=13');
    await expect(page.locator('.app')).toBeVisible();

    const ratios = await page.evaluate(() => {
      const parse = (value: string): [number, number, number] => {
        const match = /rgba?\(([^)]+)\)/.exec(value);
        const parts = (match?.[1] ?? '0,0,0')
          .split(',')
          .map((part) => Number.parseFloat(part.trim()));
        return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
      };
      const luminance = ([r, g, b]: [number, number, number]): number => {
        const channel = (value: number): number => {
          const scaled = value / 255;
          return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      const ratio = (a: string, b: string): number => {
        const [x, y] = [luminance(parse(a)), luminance(parse(b))].sort((m, n) => n - m);
        return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
      };

      const samples: number[] = [];
      for (const selector of ['.status__facts dt', '.seat__status', '.feed__seat']) {
        const element = document.querySelector(selector);
        if (element === null) continue;
        const style = getComputedStyle(element);
        const background = getComputedStyle(
          element.closest('section, header, article') ?? document.body,
        ).backgroundColor;
        samples.push(ratio(style.color, background));
      }
      return samples;
    });

    expect(ratios.length).toBeGreaterThan(0);
    for (const value of ratios) expect(value).toBeGreaterThanOrEqual(4.5);
  });

  test('键盘：Tab 能到投票按钮，Enter 能投票', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await openWithShortNarration(page, '/?seed=13');
    await expect(page.locator('.app')).toBeVisible();

    // 先发言，推进到投票阶段
    await waitForMyTurn(page);
    const box = page.getByLabel('你的发言');
    await box.fill('我来说一句。');
    await box.press('Enter');

    // 投票按钮出现后，**真的按 Tab** 走过去并按 Enter 选中，再 Tab 到确认按钮提交（RFC-033 AC-9 两步确认）
    const voteButton = page.getByRole('button', { name: /^投 \d+ 号$/ }).first();
    await expect(voteButton).toBeVisible({ timeout: 25_000 });

    let reached = false;
    for (let hop = 0; hop < 45 && !reached; hop += 1) {
      await page.keyboard.press('Tab');
      reached = await voteButton.evaluate((element) => element === document.activeElement);
    }
    expect(reached, 'Tab 到不了投票按钮').toBe(true);

    // 第一次按 Enter 仅选中候选头像，不提交 POST /actions
    let submittedEarly = false;
    const onReq = (req: { url: () => string; method: () => string }) => {
      if (req.url().includes('/actions') && req.method() === 'POST') submittedEarly = true;
    };
    page.on('request', onReq);
    await page.keyboard.press('Enter');
    await expect(voteButton).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(200);
    page.off('request', onReq);
    expect(submittedEarly, '单点投票候选不应直接提交动作').toBe(false);

    // 继续 Tab 走到确认按钮并按 Enter 提交
    const confirmButton = page.getByRole('button', { name: /^确认投给 \d+ 号$/ });
    await expect(confirmButton).toBeEnabled();
    let reachedConfirm = false;
    for (let hop = 0; hop < 20 && !reachedConfirm; hop += 1) {
      await page.keyboard.press('Tab');
      reachedConfirm = await confirmButton.evaluate(
        (element) => element === document.activeElement,
      );
    }
    expect(reachedConfirm, 'Tab 到不了投票确认按钮').toBe(true);

    // 核对本人选中的目标，不能仅凭其他动作返回 200 判定成功（评审 C-143）。
    const target = Number((await voteButton.getAttribute('aria-label'))?.match(/\d+/)?.[0]);
    const submitted = page.waitForResponse(
      (response) =>
        response.url().includes('/actions') &&
        response.request().method() === 'POST' &&
        response.status() === 200,
      { timeout: 25_000 },
    );
    await page.keyboard.press('Enter');
    const request = (await submitted).request();
    expect(request.postDataJSON().action).toMatchObject({ type: 'VOTE', target });
  });

  test('键盘：Tab 能到发言区，Enter 能提交', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1100, height: 800 });
    await openWithShortNarration(page, '/?seed=13');

    // 等到轮到玩家（脚本 AI 会很快说完前面几位；夜间行动也点掉）
    await waitForMyTurn(page, 90_000);
    const box = page.getByLabel('你的发言');

    // 真的用 Tab 走到输入框，而不是 focus()（评审 C-119 的同一条要求）
    let reached = false;
    for (let hop = 0; hop < 40 && !reached; hop += 1) {
      await page.keyboard.press('Tab');
      reached = await box.evaluate((element) => element === document.activeElement);
    }
    expect(reached, 'Tab 到不了发言框').toBe(true);

    await page.keyboard.type('我觉得 2 号像狼。');
    await page.keyboard.press('Enter');
    // 提交后这条发言会出现在记录里（或输入框消失表示该轮结束）
    await expect(box).toBeHidden({ timeout: 10_000 });
  });
});

test.describe('复盘（RFC-014）', () => {
  test('打完后出现复盘：时间线、身份与推理，360px 无横滚', async ({ page }) => {
    test.setTimeout(150_000);

    // 用 API 把一局打完（玩家每次都用合法动作过掉），再打开页面看复盘。
    // 用 `page.request`：它与页面共享 cookie，否则后面 goto 会没有会话。
    const created = await page.request.post('/api/games', {
      data: { mode: 'slaughter-side', seed: 13 },
    });
    const { gameId } = (await created.json()) as { gameId: string };
    await page.request.post(`/api/games/${gameId}/play`);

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
      if (body.view.phase === 'FINISHED') break;
      // 这是用 API 模拟「客户端已可操作」；与浏览器界面发送的是同一个门闸信号。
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

    await page.setViewportSize({ width: 360, height: 720 });
    await page.goto(`/?game=${gameId}`);

    await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 30_000 });
    // RFC-034 AC-1 / AC-2 / 演进 RFC-014 AC-19：首屏可见 9 人翻牌谢幕、全员身份总览与聚合时间线
    await expect(page.getByRole('region', { name: '终局翻牌谢幕' })).toBeVisible();
    await page.getByRole('button', { name: '进入完整复盘' }).click();
    await expect(page.getByRole('region', { name: '全员身份总览' })).toBeVisible();
    const identity = page.getByRole('button', { name: '身份', exact: true });
    await identity.click();
    const drawer = page.getByRole('dialog', { name: '身份' });
    await expect(drawer.getByRole('listitem')).toHaveCount(9);
    for (let seat = 1; seat <= 9; seat++) {
      await expect(drawer.getByText(new RegExp(`^${seat} 号：\\S`))).toBeVisible();
    }
    await drawer.getByRole('button', { name: '关闭' }).click();
    await expect(identity).toBeFocused();
    await expect(page.getByRole('region', { name: '节点详情' })).toBeVisible();
    await page.getByRole('tab', { name: '时间线与票型' }).click();
    await expect(
      page.getByRole('region', { name: '复盘时间线' }).getByRole('heading', { name: '时间线' }),
    ).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // 再来一局：新局可能立刻进对局页，也可能（玩家第一夜就死）直接进复盘。
    await page.getByRole('button', { name: '再来一局' }).click();
    await expect(page.locator('.app').or(page.getByRole('heading', { name: '复盘' }))).toBeVisible({
      timeout: 30_000,
    });
  });
});

test.describe('首页入口（RFC-016）', () => {
  test('默认 / 是首页，首屏无 API 请求，点「开始一局」才进对局', async ({ page }) => {
    const apiCalls: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/')) apiCalls.push(request.url());
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Howl' })).toBeVisible();
    await expect(page.getByRole('button', { name: '开始一局' })).toBeEnabled();
    expect(apiCalls).toEqual([]);

    await startFromHome(page);
    // 先确认导航真的发生了（比直接等 .app 更容易定位「点了没反应」）
    await expect(page).toHaveURL(/game=/, { timeout: 30_000 });
    // 随机身份下玩家可能第一夜就出局，整局会被脚本 AI 一口气跑完直接进复盘，
    // 所以「开始一局成功」的判据是「进了对局页或复盘页」。
    await expect(page.locator('.app').or(page.getByRole('heading', { name: '复盘' }))).toBeVisible({
      timeout: 60_000,
    });
  });

  test('确认模式后显示「正在发牌…」，不出现白屏', async ({ page }) => {
    await page.goto('/?home=1');
    await page.getByRole('button', { name: '开始一局' }).click();
    await page.locator('input[name="ai-mode"][value="scripted"]').check();
    await page.route('**/api/games/*', async (route) => {
      if (route.request().method() === 'GET') {
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      await route.continue();
    });
    await page.getByRole('button', { name: '确认用「离线演示」开局' }).click();
    await expect(page.getByText('正在发牌…')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('.app').or(page.getByRole('heading', { name: '复盘' }))).toBeVisible({
      timeout: 60_000,
    });
  });

  test('?game= 首次载入在 App 脚本未到时也先显示「正在发牌…」', async ({ page }) => {
    const created = await page.request.post('/api/games', {
      data: { mode: 'slaughter-side', seed: 13, aiMode: 'scripted' },
    });
    const { gameId } = (await created.json()) as { gameId: string };
    await page.route(/\/assets\/App-.*\.js$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue();
    });
    await page.goto(`/?game=${gameId}`);
    await expect(page.getByText('正在发牌…')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });
  });

  test('RFC-032 AC-10 · 首页切换「屠城」规则后建局请求携带 slaughter-all', async ({ page }) => {
    let createdBody: { mode?: string; aiMode?: string } | null = null;
    await page.route('**/api/games', async (route) => {
      if (route.request().method() === 'POST') {
        createdBody = route.request().postDataJSON() as { mode?: string; aiMode?: string };
      }
      await route.continue();
    });

    await page.goto('/?home=1&seed=13');
    await page.getByRole('button', { name: '开始一局' }).click();
    await page.locator('.mode-pill', { hasText: '屠城' }).click();
    await page.locator('input[name="ai-mode"][value="scripted"]').check();
    await page.getByRole('button', { name: '确认用「离线演示」开局' }).click();

    await expect(page).toHaveURL(/game=/, { timeout: 30_000 });
    expect(createdBody).toMatchObject({ mode: 'slaughter-all', aiMode: 'scripted' });
  });
});

test.describe('RFC-032 响应式布局与新手引导回归（AC-2 / AC-3 / AC-4）', () => {
  test('AC-2 / AC-4 · 360×720 手机端发言与投票态：无横滚、讨论流裁剪后可视且可滚、新手引导可见、菜单可点', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 360, height: 720 });
    await openWithShortNarration(page, '/?seed=13');
    await expect(page.locator('.app')).toBeVisible();

    const drainVoice = async () => {
      for (let hop = 0; hop < 16; hop += 1) {
        const nextBtn = page.getByRole('button', { name: '下一条' });
        if ((await nextBtn.count()) === 0) break;
        await nextBtn
          .first()
          .click({ timeout: 1_000 })
          .catch(() => undefined);
      }
    };

    const measureClippedFeed = async () =>
      page.evaluate(() => {
        const main = document.querySelector('.app__main');
        const feed = document.querySelector('.feed');
        const list = document.querySelector('.feed__list');
        if (main === null || feed === null || list === null) return null;
        const mainOverflowY = getComputedStyle(main).overflowY;
        const listOverflowY = getComputedStyle(list).overflowY;
        const userScrollable = (ov: string) => ov === 'auto' || ov === 'scroll';

        // 先让用户可滚的 .app__main 滚动到讨论区，检验真实裁剪交集可视高度与滚动能力。
        if (userScrollable(mainOverflowY)) main.scrollTop = main.scrollHeight;
        const mainRect = main.getBoundingClientRect();
        const feedRect = feed.getBoundingClientRect();
        const visibleTop = Math.max(feedRect.top, mainRect.top, 0);
        const visibleBottom = Math.min(feedRect.bottom, mainRect.bottom, window.innerHeight);
        const clippedHeight = Math.max(0, visibleBottom - visibleTop);

        let scrolledOffset = 0;
        if (userScrollable(listOverflowY) && list.scrollHeight > list.clientHeight) {
          list.scrollTop = 0;
          list.scrollTop = list.scrollHeight;
          scrolledOffset = list.scrollTop;
        } else if (userScrollable(mainOverflowY) && main.scrollHeight > main.clientHeight) {
          main.scrollTop = 0;
          main.scrollTop = main.scrollHeight;
          scrolledOffset = main.scrollTop;
        }
        return {
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          mainOverflowY,
          listOverflowY,
          clippedHeight,
          lineCount: list.querySelectorAll('.feed__line').length,
          scrolledOffset,
        };
      });

    // 1. 发言态（DAY_SPEECH）
    await waitForMyTurn(page);
    await dismissResultModal(page);
    await drainVoice();

    const speechMetrics = await measureClippedFeed();
    expect(speechMetrics).not.toBeNull();
    expect(speechMetrics?.overflowX ?? 99).toBeLessThanOrEqual(0);
    expect(['auto', 'scroll']).toContain(speechMetrics?.mainOverflowY);
    expect(['auto', 'scroll']).toContain(speechMetrics?.listOverflowY);
    expect(speechMetrics?.clippedHeight ?? 0).toBeGreaterThan(60);
    expect(speechMetrics?.lineCount ?? 0).toBeGreaterThan(0);
    expect(speechMetrics?.scrolledOffset ?? 0).toBeGreaterThan(0);

    const hint = page.locator('#speech-hint');
    await expect(hint).toBeVisible({ timeout: 10_000 });
    const hintDisplay = await hint.evaluate((el) => getComputedStyle(el).display);
    expect(hintDisplay).not.toBe('none');
    const speechBox = page.getByLabel('你的发言');
    await expect(speechBox).toHaveValue('');

    const menuButton = page.getByRole('button', { name: '菜单（ESC）' });
    await menuButton.scrollIntoViewIfNeeded();
    await expect(menuButton).toBeVisible();
    await menuButton.click();
    await expect(page.getByRole('dialog', { name: '游戏菜单' })).toBeVisible();
    await page.keyboard.press('Escape');

    // 2. 提交发言推进到投票态（DAY_VOTE），复测 360×720 无横滚与讨论区裁剪后可视
    await speechBox.fill('我来说一句。');
    await speechBox.press('Enter');
    await dismissResultModal(page);
    await drainVoice();
    const voteButton = page.getByRole('button', { name: /^投 \d+ 号$/ }).first();
    await expect(voteButton).toBeVisible({ timeout: 30_000 });
    await drainVoice();

    const voteMetrics = await measureClippedFeed();
    expect(voteMetrics).not.toBeNull();
    expect(voteMetrics?.overflowX ?? 99).toBeLessThanOrEqual(0);
    expect(['auto', 'scroll']).toContain(voteMetrics?.mainOverflowY);
    expect(['auto', 'scroll']).toContain(voteMetrics?.listOverflowY);
    expect(voteMetrics?.clippedHeight ?? 0).toBeGreaterThan(60);
    expect(voteMetrics?.lineCount ?? 0).toBeGreaterThan(0);
    expect(voteMetrics?.scrolledOffset ?? 0).toBeGreaterThan(0);
  });

  test('AC-3 · 1280×800 与 1100×800 桌面端左侧菜单按钮完整留在视口与侧栏内不被裁切', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWithShortNarration(page, '/?seed=13');
    await expect(page.locator('.app')).toBeVisible();
    await waitForMyTurn(page);
    await dismissResultModal(page);

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 1100, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      const menuButton = page.getByRole('button', { name: '菜单（ESC）' });
      const check = await menuButton.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const mainRect = document.querySelector('.app__main')?.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return {
          bottom: rect.bottom,
          mainBottom: mainRect?.bottom ?? 0,
          hit: hit !== null && (element === hit || element.contains(hit)),
        };
      });
      expect(check.bottom, `${viewport.width}×${viewport.height} 按钮超出视口`).toBeLessThanOrEqual(
        viewport.height,
      );
      expect(
        check.bottom,
        `${viewport.width}×${viewport.height} 按钮被 .app__main 裁切`,
      ).toBeLessThanOrEqual(check.mainBottom + 1);
      expect(check.hit, `${viewport.width}×${viewport.height} 菜单按钮未直接命中`).toBe(true);
    }
  });
});

test.describe('猎人出局（回归：曾经卡死）', () => {
  test('玩家是猎人、夜里被杀后先发表遗言，再自己选开枪，且对局继续', async ({ page }) => {
    test.setTimeout(90_000);
    // seed=2：1 号固定是猎人，并在第一夜被刀。
    await openWithShortNarration(page, '/?seed=2');
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);

    // 首夜死讯公布前先过警长竞选；之后进入遗言，再进入猎人开枪。
    for (let guard = 0; guard < 300; guard += 1) {
      await dismissResultModal(page);
      if ((await page.getByRole('button', { name: '不开枪' }).count()) > 0) break;
      if ((await page.getByRole('textbox', { name: '遗言' }).count()) > 0) break;
      if (await passSheriffElection(page)) continue;
      await page.waitForTimeout(100);
    }

    // RFC-024：首夜猎人先遗言，再决定是否开枪。死者本人也能输入。
    const lastWords = page.getByRole('textbox', { name: '遗言' });
    await expect(lastWords).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('遗言').first()).toBeVisible();
    await lastWords.fill('我先走一步，3 号像狼。');
    await page.getByRole('button', { name: '发表遗言', exact: true }).click();
    await expect(page.getByText('我先走一步，3 号像狼。')).toBeVisible({ timeout: 10_000 });

    // 出局后出现开枪选择（不是只剩「打开真相视图」）
    await expect(page.getByRole('button', { name: '不开枪' })).toBeVisible({ timeout: 30_000 });

    // 但还没交枪之前**不能**看真相：否则可以直接按身份挑人（用户实测发现的漏洞）
    await expect(page.getByRole('button', { name: /真相视图/ })).toHaveCount(0);

    const shoot = page.getByRole('button', { name: /开枪带走 \d+ 号/ }).first();
    await expect(shoot).toBeVisible();
    await shoot.click();
    await page.getByRole('button', { name: '确认开枪' }).click();

    // 交枪之后才恢复观战条与真相入口；这局也可能直接结束（seed=2 常在第一晚就终局）
    await expect(
      page
        .getByRole('button', { name: /真相视图/ })
        .or(page.getByRole('heading', { name: '复盘' })),
    ).toBeVisible({ timeout: 30_000 });

    // 对局继续推进并走到终局（seed=2 这局会在第一天结束，所以不能只等「第 2 天」）
    await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 60_000 });
  });
});
