import { expect, test } from '@playwright/test';

import { dismissResultModal, playUntilFinished, startFromHome, waitForMyTurn } from './helpers';
import {
  checkPhoneWidth,
  checkDesktopColumns,
  checkSeatRoster,
  checkSingleColumn,
  checkMenuKeyboard,
  checkInputBounds,
  checkTruthHidden,
  checkFocusRing,
  checkContrast,
} from './game-layout';
import { doubleClickDawn, holdMenuClose } from './dialog-gestures';
import { voteByKeyboard, speakByKeyboard, waitForDawn } from './game-keyboard';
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

  test('360px 视口没有横向滚动', checkPhoneWidth);

  test(
    '1100×800 桌面布局：常驻 9 席位阵 + 身份卡侧栏与讨论主栏两栏，菜单席位仍可用',
    checkDesktopColumns,
  );

  test('RFC-033 AC-4 · 1280×800 与 360×720 未开菜单即常驻 9 席角色阵且手机零横滚', checkSeatRoster);

  test('1023px 视口是单列布局（<1024px 断点）', checkSingleColumn);

  test('ESC 菜单：初始焦点在对话框内，Tab 不逃逸，关闭后焦点归还原按钮', checkMenuKeyboard);

  test('手机视口下输入区不遮挡状态条', checkInputBounds);

  test('对局进行中不出现真相视图入口（SEC-6）', checkTruthHidden);

  test('焦点可见：Tab 之后焦点元素有可见 outline', checkFocusRing);

  test('对比度：正文与次要文字达到 AA', checkContrast);

  test('键盘：Tab 能到投票按钮，Enter 能投票', voteByKeyboard);

  test('键盘：Tab 能到发言区，Enter 能提交', speakByKeyboard);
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

    await playUntilFinished(page, gameId);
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
    const actions: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/actions')) {
        actions.push(request.postDataJSON().action.type);
      }
    });
    // seed=2：1 号固定是猎人，并在第一夜被刀。
    await openWithShortNarration(page, '/?seed=2');
    await expect(page.locator('.app')).toBeVisible();
    // 保留天亮结果，用真实按键复现“反向 Tab 两次后误跳过遗言”。
    const dawn = await waitForDawn(page);
    const confirm = dawn.getByRole('button', { name: '知道了' });
    await expect(confirm).toBeFocused();
    const before = actions.length;
    await doubleClickDawn(page);
    await page.keyboard.press('Shift+Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.down('Enter');
    await expect(dawn).toBeHidden();
    await expect(page.locator('#speech')).toBeFocused();
    // 同一次长按产生的 repeat 不能被当作第二次回车，松开后照常输入。
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');

    // RFC-024：首夜猎人先遗言，再决定是否开枪。死者本人也能输入。
    const lastWords = page.getByRole('textbox', { name: '遗言' });
    await expect(lastWords).toBeVisible({ timeout: 30_000 });
    await expect(lastWords).toBeFocused();
    expect(actions.slice(before)).toEqual([]);
    await expect(page.getByText('遗言').first()).toBeVisible();
    await holdMenuClose(page);
    expect(actions.slice(before), '按住回车关闭菜单时遗言仍为空').toEqual([]);
    await lastWords.fill('我先走一步，3 号像狼。');
    await holdMenuClose(page);
    expect(actions.slice(before)).toEqual([]);
    await page.getByRole('button', { name: '发表遗言', exact: true }).click();
    await expect(page.getByText('我先走一步，3 号像狼。')).toBeVisible({ timeout: 10_000 });

    expect(actions.slice(before)).toEqual(['SPEECH']);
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
