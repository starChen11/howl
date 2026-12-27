import { expect, test } from '@playwright/test';

import { dismissResultModal } from './helpers';
import {
  assertNoSystemStage,
  buildJournalSourceFixture,
  buildNoReliableSpeechVoteFixture,
  buildPreviousSpeechSourceFixture,
  button,
  finishVoice,
  historyList,
  mountMockGame,
  tab,
  verifyJournalSourceLookup,
  voteList,
} from './observatory-source';
import { closeJournal, openJournal, reachable } from './readable-history';
import { SAME_WORDS } from './voice-origin';

test.describe.configure({ mode: 'parallel' });

for (const [label, width] of [
  ['手机 360', 360],
  ['桌面 1366', 1366],
] as const) {
  test(`CR-032 · ${label} · 投前代发不进舞台，回看与票型分流`, async ({ page }) => {
    await verifyJournalSourceLookup(page, width);
  });

  test(`CR-032 · ${label} · 原话在舞台时票型跳舞台并可返回`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 1024 ? 720 : 768 });
    const fixture = await buildJournalSourceFixture();
    const { seqs } = fixture;
    const table = await mountMockGame(page, fixture.gameId, fixture.beforeDay4);

    table.setFrame(fixture.exileFrame);
    const stage = page.locator(`.galgame-stage[data-seq="${seqs.realDay}"]`);
    await expect(stage).toBeVisible();
    await dismissResultModal(page);
    await expect(stage).toContainText('还有 0 条');
    await expect(stage.locator('.voice-stage__speaker')).toContainText('4号');
    await expect(stage.locator('.char-portrait')).toHaveAttribute('data-expression', 'neutral');

    await openJournal(page);
    await tab(page, '票型').click();
    const sourceBtn = button(page, '查看原话');
    await reachable(sourceBtn);
    await sourceBtn.click();
    await expect(stage).toHaveAttribute('aria-current', 'true');
    await expect(stage.locator('.galgame-stage__surface')).toBeFocused();
    await expect(page.locator(`.feed__line[data-seq="${seqs.realDay}"]`)).toHaveCount(0);

    await button(page, '返回票型').click();
    await expect(tab(page, '票型')).toHaveAttribute('aria-selected', 'true');
    await expect(sourceBtn).toBeFocused();

    await finishVoice(page);
    await expect(stage).toHaveCount(0);
    await assertNoSystemStage(page);

    await reachable(sourceBtn);
    await sourceBtn.click();
    const list = historyList(page);
    const highlight = list.locator('.feed__line--highlight');
    await expect(highlight).toHaveAttribute('data-seq', String(seqs.realDay));
    await expect(list.locator(`[data-seq="${seqs.finalSystem}"]`)).toContainText('系统代发');
    await button(page, '返回票型').click();
    await expect(sourceBtn).toBeFocused();
    table.verifyClean();
  });

  test(`CR-032 · ${label} · 投前无可靠原话时票型禁用并说明`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 1024 ? 720 : 768 });
    const fixture = await buildNoReliableSpeechVoteFixture();
    const { seqs } = fixture;
    const table = await mountMockGame(page, fixture.gameId, fixture.frame);

    await assertNoSystemStage(page);
    await openJournal(page);
    const list = historyList(page);
    await expect(list.locator(`[data-seq="${seqs.daySystem}"]`)).toContainText('系统代发');
    await expect(list.locator(`[data-seq="${seqs.uncertain}"]`)).toContainText('来源存疑');
    await expect(list.locator(`[data-seq="${seqs.finalSystem}"]`)).toContainText('系统代发');

    await button(page, '菜单（ESC）').click();
    await tab(page, '公开事件').click();
    await page.getByRole('button', { name: /系统代发（4 号遗言轮次）/ }).click();
    const highlight = list.locator('.feed__line--highlight');
    await expect(highlight).toHaveAttribute('data-seq', String(seqs.lastWordsSystem));

    const checkDisabledOrigin = async () => {
      await tab(page, '票型').click();
      const item = voteList(page).getByRole('listitem').first();
      await expect(item).toContainText('1 号投 4 号');
      const originBtn = item.getByRole('button');
      await expect(originBtn).toBeDisabled();
      await expect(originBtn).not.toHaveText('查看原话');
      await expect(originBtn).toHaveText(/没有.*发言|没有.*原话|无.*原话/);
    };
    await checkDisabledOrigin();

    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);
    await openJournal(page);
    await expect(list.locator(`[data-seq="${seqs.finalSystem}"]`)).toContainText('系统代发');
    await checkDisabledOrigin();
    table.verifyClean();
  });
}

for (const [label, width, hasRealSameWords] of [
  ['手机 360 · 跳过代发存疑保留同轮真实同文', 360, true],
  ['桌面 1366 · 本轮仅有代发存疑时不跨轮凑上一句', 1366, false],
] as const) {
  test(`RFC-036 CR-032 AC-5 · ${label}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 1024 ? 720 : 768 });
    const fixture = await buildPreviousSpeechSourceFixture(hasRealSameWords);
    const table = await mountMockGame(page, fixture.gameId, fixture.frame);

    await expect(page.getByRole('region', { name: '当前发言' })).toHaveCount(0);
    await expect(page.locator('.char-portrait')).toHaveCount(0);
    const form = page.getByRole('form', { name: '发言区' });
    const quote = form.getByLabel('上一句');
    if (hasRealSameWords) {
      await expect(quote).toHaveText(`上一句 · 6 号“${SAME_WORDS}”`);
    } else {
      await expect(quote).toHaveCount(0);
    }

    const draft = form.getByRole('textbox', { name: '你的发言' });
    await draft.fill('先核对本轮同文和代发草稿。');
    await openJournal(page);
    const list = historyList(page);
    const row = (seq: number) => list.locator(`[data-seq="${seq}"]`);
    if (hasRealSameWords) {
      await expect(row(fixture.seqs.seat6Seq)).not.toContainText('系统代发');
      await expect(row(fixture.seqs.seat7Seq)).toContainText('系统代发');
      await expect(row(fixture.seqs.seat8Seq)).toContainText('来源存疑');
    } else {
      await expect(row(fixture.seqs.seat6Seq)).toContainText('系统代发');
      await expect(row(fixture.seqs.seat7Seq)).toContainText('来源存疑');
    }
    await closeJournal(page);
    await expect(draft).toHaveValue('先核对本轮同文和代发草稿。');
    table.verifyClean();
  });
}
