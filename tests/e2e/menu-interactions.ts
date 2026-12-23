import { expect, type Locator, type Page } from '@playwright/test';
import { TERMS } from '../../src/shared/terms';

import { checkKeyboardFocus } from './action-keys';
import { openLastWords } from './dialog-gestures';

export async function checkEditing({ page }: { page: Page }) {
  const { confirm, actions } = await openLastWords(page);
  await confirm.click();
  const words = page.getByRole('textbox', { name: '遗言' });
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  for (const draft of ['', '这句话还没写完']) {
    for (const via of ['Escape', '关闭', '外侧']) {
      await words.fill(draft);
      await words.press('Escape');
      await menu.getByRole('tab', { name: '记事板' }).click();
      const notes = menu.getByRole('textbox', { name: '记事板内容' });
      await notes.fill('先记下来');
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter');
      await expect(notes).toHaveValue('先记下来\n\n');
      if (via === 'Escape') await page.keyboard.press('Escape');
      else if (via === '外侧') await page.mouse.click(5, 5);
      else await menu.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(words).toBeFocused();
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await expect(words).toHaveValue(draft);
      expect(actions).toEqual([]);
    }
  }
  // 同样的保护适用于空格，不能替遗言草稿多打一个字。
  await words.press('Escape');
  await menu.getByRole('tab', { name: '记事板' }).click();
  await menu.getByRole('textbox', { name: '记事板内容' }).focus();
  await page.keyboard.down('Space');
  await page.keyboard.press('Escape');
  await expect(words).toBeFocused();
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await expect(words).toHaveValue('这句话还没写完');
  await page.keyboard.down('Shift');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Shift');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(words).toHaveValue('这句话还没写完\n');
  expect(actions).toEqual([]);
  await page.keyboard.press('Enter');
  await expect.poll(() => actions).toEqual(['SPEECH']);
}

/** 输入框里开始的长按不能在 Tab 之后变成一次原生按钮点击。 */
export async function checkSpeechButtons({ page }: { page: Page }) {
  const { confirm, actions } = await openLastWords(page);
  await confirm.click();
  const words = page.getByRole('textbox', { name: '遗言' });
  const buttons = [
    page.getByRole('button', { name: '发表遗言', exact: true }),
    page.getByRole('button', { name: '跳过', exact: true }),
  ];
  // 同步记录原生点击，避免最后一次请求还在路上就开始下一次主动操作。
  const clicks = await page.evaluateHandle(() => {
    const names: string[] = [];
    document
      .querySelectorAll<HTMLButtonElement>('.input__actions button')
      .forEach((button) => button.addEventListener('click', () => names.push(button.innerText)));
    return names;
  });
  for (const draft of ['', '这句话还没写完']) {
    for (const key of ['Enter', 'Space']) {
      for (const [index, button] of buttons.entries()) {
        await words.fill(draft);
        await words.focus();
        if (key === 'Enter') await page.keyboard.down('Shift');
        await page.keyboard.down(key);
        if (key === 'Enter') await page.keyboard.up('Shift');
        for (let i = 0; i <= index; i++) await page.keyboard.press('Tab');
        await expect(button).toBeFocused();
        await page.keyboard.down(key);
        await page.keyboard.down(key);
        expect(await clicks.jsonValue()).toEqual([]);
        await page.keyboard.up(key);
        await expect(words).toHaveValue(draft + (key === 'Enter' ? '\n' : ' '));
        expect(await clicks.jsonValue()).toEqual([]);
        expect(actions).toEqual([]);
      }
    }
  }

  // 快照不换轮，模拟首个请求还没有刷新界面。一次长按只允许一次主动提交。
  const expectedClicks: string[] = [];
  const expectedActions: string[] = [];
  for (const [index, button] of buttons.entries()) {
    for (const key of ['Enter', 'Space']) {
      await button.focus();
      await page.keyboard.down(key);
      await page.keyboard.down(key);
      await page.keyboard.up(key);
      expectedClicks.push(index === 0 ? '发表遗言' : '跳过');
      expectedActions.push(index === 0 ? 'SPEECH' : 'SPEECH_SKIP');
      expect(await clicks.jsonValue()).toEqual(expectedClicks);
      await expect.poll(() => actions).toEqual(expectedActions);
    }
  }
}

export async function checkGlossary({ page }: { page: Page }) {
  const { confirm, actions } = await openLastWords(page);
  await confirm.click();
  await page.keyboard.press('Escape');
  const menu = page.getByRole('dialog', { name: '游戏菜单' });
  const triggers = menu.locator('.term__trigger');
  await expect(triggers).toHaveCount(8);
  const hint = menu.getByRole('tooltip');
  const expected = [
    TERMS.knife,
    TERMS.check,
    TERMS.banish,
    TERMS.fakeSeerClaim,
    TERMS.selfExpose,
    TERMS.slaughterSide,
    TERMS.slaughterAll,
    TERMS.bait,
  ];
  expect((await triggers.allInnerTexts()).sort()).toEqual(
    expected.map((term) => term.label).sort(),
  );
  const checkDefinition = async (trigger: Locator) => {
    const label = await trigger.innerText();
    const item = expected.find((term) => term.label === label);
    if (!item?.definition.trim()) throw Error('缺少释义：' + label);
    await expect(hint).toHaveText(label + '：' + item.definition);
  };
  for (const mode of ['键盘', '点按', '悬停']) {
    await menu.getByRole('tab', { name: '设置' }).focus();
    for (const term of await triggers.all()) {
      const before = await term.boundingBox();
      if (mode === '键盘') {
        await page.keyboard.press('Tab');
        await expect(term).toBeFocused();
      } else if (mode === '点按') await term.tap();
      else await term.hover();
      await expect(hint).toBeVisible();
      await checkDefinition(term);
      expect(await term.boundingBox()).toEqual(before);
      await expect(term).toHaveAttribute('aria-describedby', (await hint.getAttribute('id')) ?? '');
      const missing = await hint.evaluate((el) => {
        const range = new Range();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let clipped = '';
        while (walker.nextNode()) {
          const text = walker.currentNode;
          for (let i = 0; i < (text.textContent?.length ?? 0); i++) {
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            const r = range.getBoundingClientRect();
            if (
              !r.width ||
              !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
            )
              clipped += text.textContent?.[i];
          }
        }
        return clipped;
      });
      expect(missing, mode + '下读不完整的术语文字').toBe('');
      expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      if (mode === '点按') {
        await term.tap();
        await expect(hint).toHaveCount(0);
      }
    }
  }
  // WebKit 触摸另一个按钮时不一定会让前一个按钮失焦。
  await triggers.last().tap();
  for (const term of await triggers.all()) {
    await term.tap();
    await expect(hint).toHaveCount(1);
    await checkDefinition(term);
    await expect(menu.locator('.term__trigger[aria-expanded="true"]')).toHaveCount(1);
    await expect(term).toHaveAttribute('aria-describedby', (await hint.getAttribute('id')) ?? '');
  }
  await triggers.last().tap();
  await expect(hint).toHaveCount(0);
  await triggers.last().tap();
  await triggers.first().hover();
  await expect(hint).toHaveCount(1);
  await checkDefinition(triggers.first());

  // “不再提示”会移除整个术语区，按键松开前后都不能把焦点丢给牌桌。
  const done = menu.getByRole('button', { name: '知道了，不再提示' });
  await done.focus();
  await page.keyboard.down('Enter');
  await expect(done).toHaveCount(0);
  const help = menu.getByRole('tab', { name: '帮助' });
  await checkKeyboardFocus(help);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await checkKeyboardFocus(help);
  await page.keyboard.press('Shift+Tab');
  await expect(menu.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('textbox', { name: '遗言' })).toBeFocused();
  expect(actions).toEqual([]);
}
