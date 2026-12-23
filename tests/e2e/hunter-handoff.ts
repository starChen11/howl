import { expect, test, type Page } from '@playwright/test';
import { chooseThenShoot, checkChoiceReceipt } from './action-keys';
import { doubleClickDawn, holdMenuClose } from './dialog-gestures';
import { waitForDawn } from './game-keyboard';
import { openWithShortNarration } from './short-narration';

export async function hunterByKeyboard({ page }: { page: Page }) {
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

  await expect(page.getByRole('region', { name: '开枪' })).toBeFocused();
  // 但还没交枪之前**不能**看真相：否则可以直接按身份挑人（用户实测发现的漏洞）
  await expect(page.getByRole('button', { name: /真相视图/ })).toHaveCount(0);

  await chooseThenShoot(page, actions, before);

  // 交枪后才出现真相入口或复盘。
  await expect(
    page.getByRole('button', { name: /真相视图/ }).or(page.getByRole('heading', { name: '复盘' })),
  ).toBeVisible({ timeout: 30_000 });

  // 脚本有可能在浏览器两次读取之间结束，必须看到终局。
  await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 60_000 });
}

export async function hunterByTouch({ page }: { page: Page }) {
  test.setTimeout(90_000);
  const actions: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/actions') && r.method() === 'POST')
      actions.push(r.postDataJSON().action.type);
  });
  await openWithShortNarration(page, '/?seed=2');
  await expect(page.locator('.app')).toBeVisible();
  const dawn = await waitForDawn(page);
  const received = () => page.waitForResponse((r) => r.url().endsWith('/actions'));
  const confirm = dawn.getByRole('button', { name: '知道了' });
  await expect(confirm).toBeFocused();
  const before = actions.length;
  const point = await confirm.boundingBox();
  if (!point) throw Error('必须能确认死讯');
  await confirm.tap();
  await page.touchscreen.tap(point.x + point.width / 2, point.y + point.height / 2);
  const words = page.getByRole('textbox', { name: '遗言' });
  await expect(words).toBeFocused();
  const text = '请留意第三轮发言。';
  await words.fill(text);
  await expect(page.getByRole('button', { name: /真相视图|确认开枪/ })).toHaveCount(0);
  expect(actions.slice(before)).toEqual([]);
  const last = received();
  await page.getByRole('button', { name: '发表遗言', exact: true }).tap();
  const reply = await last;
  expect(reply.status()).toBe(200);
  expect((await reply.json()).events).toContainEqual(
    expect.objectContaining({
      type: 'LAST_WORDS',
      payload: expect.objectContaining({ seat: 1, text }),
    }),
  );
  const target = page.getByRole('button', { name: /开枪带走 \d+ 号/ }).first();
  await expect(target).toBeVisible();
  await expect(page.locator('.app__footer :focus')).toHaveCount(1);
  await expect(page.getByRole('region', { name: '开枪' })).toBeFocused();
  await target.tap();
  await expect(target).toHaveAttribute('aria-pressed', 'true');
  expect(actions.slice(before)).toEqual(['SPEECH']);
  const seat = Number((await target.getAttribute('aria-label'))?.match(/\d+/)?.[0]);
  // 真实脚本局会在两次轮询之间打完。沿用同局的第 2 夜观战点，亲自关完结果再放行。
  const id = new URL(reply.url()).pathname.split('/').at(-2);
  if (!id) throw Error('没有猎人所在的局号');
  const observation = '/__e2e/games/' + encodeURIComponent(id) + '/second-night';
  await page.request.put(observation, { failOnStatusCode: true });
  try {
    const shot = received();
    await page.getByRole('button', { name: '确认开枪' }).tap();
    await checkChoiceReceipt(await shot, 'HUNTER_SHOOT', seat);
    await expect(page.locator('header.status')).toContainText('第 2 夜');
    await expect(page.locator('.spectator')).toBeVisible();
    const result = page.getByRole('alertdialog');
    const closed = result.getByRole('button', { name: '知道了' });
    await expect(result).toContainText('1 号猎人开枪带走 ' + seat + ' 号');
    for (let card = 0; card < 4; card++) {
      await expect(closed).toBeFocused();
      const night = (await result.innerText()).includes('天黑请闭眼');
      await closed.tap();
      if (night) break;
    }
    await expect(result).toHaveCount(0);
    await expect(page.getByRole('button', { name: /真相视图/ })).toBeFocused();
    expect(actions.slice(before)).toEqual(['SPEECH', 'HUNTER_SHOOT']);
  } finally {
    await page.request.delete(observation, { failOnStatusCode: true });
  }
  await expect(page.getByRole('heading', { name: '复盘' })).toBeVisible({ timeout: 60000 });
}
