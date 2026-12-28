import { expect, test } from '@playwright/test';

import {
  readIdentityDuringSpeech,
  readShortHistory,
  readWhileThinking,
  switchHistory,
} from './mobile-reading';
import { readWhileRecording, recordOtherTurns } from './recording-layout';
import {
  readAcrossSilence,
  findEarlierWords,
  findLastWords,
  findDuringSpeech,
} from './record-jumps';
import { readDuringSync, readFoldedSpeech } from './voice-resync';
import { readThroughHandoff, checkPrivateClue } from './handoff-history';
import { checkAbstainRetry, checkHandoff } from './ballot-handoff';
import { advanceWithEscape, recoverInvalidAudio } from './playback-keys';
import {
  readChannelsByKey,
  readNewByKey,
  readStageByKey,
  readSyncByKey,
  readWithIdentityByKey,
} from './reading-keys';
import { playWithFallback, waitWithFallback } from './fallback-notice';
import { findSheriffVote } from './sheriff-lines';
import {
  keepReadingPosition,
  readAgainAfterSpeech,
  chooseAcrossPauses,
  locateFromStage,
} from './reading-position';
import { readDesktopHistory, readLandscapeHistory } from './reading-space';
import { checkEditing, checkGlossary, checkSpeechButtons } from './menu-interactions';
import {
  checkChoiceKeys,
  checkChatKeys,
  checkExposeKeys,
  checkMenuFocus,
  checkNightMenu,
} from './action-keys';
import {
  checkDesktopIdentity,
  checkLandscapeIdentity,
  readFoldedIdentity,
} from './identity-window';
import { checkLastWordsGestures } from './dialog-gestures';
import { checkDrawerClicks, checkDrawerKeyboard } from './replay-gestures';
import { inspectReplayEntry } from './replay-readability';
import { dismissResultModal, startFromHome, waitForMyTurn } from './helpers';
import { realTime } from './scheduling';

// 大部分场景只操作当前页的路由与假语音，逐例调度。真实语音和限时操作另行加锁。
test.describe.configure({ mode: 'parallel' });

/**
 * RFC-016 §5 AC-1 / AC-2 / AC-3 / AC-8：Google Chrome 主路径、能力兜底与首屏请求。
 */

test('主路径：开始一局 → 发言 → 投票', realTime, async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));

  await page.goto('/?home=1&seed=13');
  // 打开页面时看到的是首页，不是一局陌生的游戏（AC-8）
  await expect(page.getByRole('heading', { name: 'Howl' })).toBeVisible();

  // 首屏到「开始一局」可点期间，不该有任何后端请求或角色立绘预加载（A 方案 / RFC-033 AC-3）
  const apiBeforeStart = requests.filter((url) => url.includes('/api/'));
  const charsBeforeStart = requests.filter((url) => url.includes('/characters/'));
  expect(apiBeforeStart).toEqual([]);
  expect(charsBeforeStart).toEqual([]);

  // 只缩短本局脚本 AI 的台词，保留浏览器原生合成、播完回调和投票交接。
  await page.setExtraHTTPHeaders({ 'x-howl-e2e-lines': 'single' });
  await startFromHome(page);
  await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });

  // 轮到自己时发言（夜间行动先点掉）
  await waitForMyTurn(page, 45_000);
  const box = page.getByLabel('你的发言');
  await box.fill('我来说一句。');
  await box.press('Enter');

  // 进入投票后投一票（RFC-033 AC-9：先点选候选，再点确认提交）
  await dismissResultModal(page);
  const voteButton = page.getByRole('button', { name: /^投 \d+ 号$/ }).first();
  await expect(voteButton).toBeVisible({ timeout: 30_000 });
  const lines = page.locator('.feed__text');
  await expect(lines).toContainText([/^过$/]);
  await expect(lines).toContainText([/^我来说一句。$/]);
  await voteButton.click();
  await page.getByRole('button', { name: /^确认投给 \d+ 号$/ }).click();

  // 本局放逐后紧接入夜。等公告出现再确认，不能抢在弹窗前点到背景菜单。
  const result = page.getByRole('alertdialog');
  await expect(result).toContainText(/\d+ 号被放逐/, { timeout: 30_000 });
  await result.getByRole('button', { name: '知道了' }).click();
  await dismissResultModal(page);
  await expect(result).toHaveCount(0);

  // 从公开事件面板核对本人的票。
  await page.getByRole('button', { name: /菜单/ }).click();
  await page.getByRole('tab', { name: '公开事件' }).click();
  await expect(
    page
      .getByRole('dialog', { name: '游戏菜单' })
      .getByText(/1 号投 \d+ 号|1 号弃权/)
      .first(),
  ).toBeVisible({
    timeout: 30_000,
  });
});

test.describe('能力兜底（AC-3）', () => {
  test('缺 EventSource 时显示中文提示，不白屏', async ({ page }) => {
    // 在页面脚本之前把 EventSource 摘掉，模拟老浏览器
    await page.addInitScript(() => {
      Object.defineProperty(window, 'EventSource', { value: undefined, configurable: true });
    });
    await page.goto('/');

    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('这个浏览器暂时不能玩');
    await expect(page.getByRole('alert')).toContainText('实时消息');
    // 没有白屏：body 里确实有内容
    await expect(page.locator('body')).not.toBeEmpty();
  });
});

test(
  'RFC-037 · 手机看完谢幕后能同时读到原话和理由的首行，键盘重看仍定位原节点',
  inspectReplayEntry,
);

test.describe('RFC-037 · 复盘抽屉', () => {
  test.use({ hasTouch: true });
  test('单击、双击与触屏连点遮罩只关闭一次，仍可主动再来一局', realTime, checkDrawerClicks);
  test('按住回车关闭后不会重复开启，松开再按仍可打开', checkDrawerKeyboard);
});

test.describe('RFC-012 · 首夜遗言的操作保护', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 720 } });
  test('长按回车或空格移焦不激活发言按钮，松开再按只执行一次', checkSpeechButtons);
  test('记事板换行后关菜单或松开 Shift，按住的回车不代发遗言', checkEditing);
  test('360px 帮助里的八个术语可以通过键盘和点按完整阅读', checkGlossary);
  test(
    '手机连击死讯、按住回车关菜单、双击菜单外侧均不能代发遗言',
    realTime,
    checkLastWordsGestures,
  );
});

test.describe('RFC-012 · 夜间查看身份', () => {
  test.describe('手机横屏', () => {
    test.use({ hasTouch: true });
    test('狼票、用药和查验能滚读整张卡，开合前后触控菜单可返回', checkLandscapeIdentity);
  });
  test('矮桌面用滚轮和键盘查看技能、药剂和余量，保留暂选', checkDesktopIdentity);
});

test.describe('RFC-012 · 长按移焦', () => {
  test('选择目标的按键不能代替开枪或投票确认', checkChoiceKeys);
  test('遗言结束后关菜单返回菜单入口，按住回车不会开枪', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await checkMenuFocus(page, 'last-words');
  });
});

test.describe('RFC-012 · 手机输入跨控件', () => {
  test.use({ viewport: { width: 360, height: 720 } });
  test('首夜听狼聊时能读完身份，菜单按键和点击都能用', checkNightMenu);
  for (const from of ['chat', 'last-words'] as const) {
    test(`鼠标点${from === 'chat' ? '狼聊' : '遗言'}后用 Esc 跨回合返回时焦点可见`, async ({
      page,
    }) => {
      await checkMenuFocus(page, from, true);
    });
  }
  test('狼聊结束后按 Esc 返回菜单入口，再按键才暂选', async ({ page }) => {
    await checkMenuFocus(page, 'chat');
  });
  test('换行移焦不自曝，打开确认和自曝需要分别按键', checkExposeKeys);
  test('回到狼聊不能隐式发送，保留空格和主动发送', checkChatKeys);
});

test('RFC-012 · 矮桌面听长发言时，之前的原话和实时状态同时可读', readDesktopHistory);

test.describe('RFC-012 · 收起再展开', () => {
  test.use({ hasTouch: true });
  test('手机横屏主动展开记录后直接看到原话和思考提示', readLandscapeHistory);
  test('横屏发言和投票时键盘展开、换频道能同时看清焦点和首尾行', readChannelsByKey);
  test('同步时键盘翻读两个频道能看清首尾和实时提示', readSyncByKey);
  test('展开身份后键盘翻读仍能读到首尾并保留草稿和选择', readWithIdentityByKey);
  test('记录读到中段时，消息和发言框到达后仍看得见原字', keepReadingPosition);
  test('警长同文归票只标对应原话，刷新后从票型跳到这一句', findSheriffVote);
  test('连续补位后保留草稿和暂选，从记录按 Tab 仍能读清提交对象', playWithFallback);
  test('补位提示和超时结算同屏时，刷新只查本局', waitWithFallback);
  test('键盘直达新发言后能继续从头翻读', readNewByKey);
  test('用键盘读完正在播报和逐字生成的长台词，保留推进操作', readStageByKey);
});

test.describe('RFC-032 · 手机查看身份和讨论', () => {
  test.use({ viewport: { width: 360, height: 720 } });
  test.describe('手机横屏', () => {
    test.use({ hasTouch: true });
    test('收起记录后能读清身份和队友，保留发言草稿和暂选', readFoldedIdentity);
    test('狼聊同步时收起记录和查看身份，按键仍能读台词并控制播报', readDuringSync);
    test('收起记录查看身份时出现思考或同步提示，长台词首尾仍可读', readFoldedSpeech);
  });
  test('口述三百字时能滚动预览、读正文和停止，草稿不被替换', readWhileRecording);
  test('猎人遗言、竞选和狼聊的录音预览不会挤走操作', recordOtherTurns);
  test('短屏展开时降级标记和座位都不挤掉短句正文', readShortHistory);
  test('听长发言能查身份、开关菜单并返回原记录', readIdentityDuringSpeech);
  test('下一位思考或同步异常时，展开能读正文，收起仍有提示', readWhileThinking);
  test('切频道不会误报新增，减少动态效果时首帧跳到原话', switchHistory);
});

test.describe('RFC-032 · 播报区与菜单的快捷键', () => {
  test.use({ viewport: { width: 360, height: 720 } });
  test('发言和遗言同文时分开跳转，放弃遗言退回可见原话', findLastWords);
  test('从舞台查原话时播完，换人后仍停在原话', locateFromStage);
  test('查看身份后收起、回到台词或跳转时，换人保留最近的选择', chooseAcrossPauses);
  test('滚回台词后重新翻读，收起与再开仍能找到原字', readAgainAfterSpeech);
  test('播报中间有空档，仍能读原话或主动回舞台', readAcrossSilence);
  test('翻到末尾后查之前的原话，焦点和文字同时回到目标', findEarlierWords);
  test('听到一半查当前或队列原话时立即定位，保留播放位置', findDuringSpeech);
  for (const blocked of [false, true]) {
    test(
      (blocked ? '浏览器拦截自动播放' : '正常播放') + '时，台词和四个按钮按住 Esc 都只推进一句',
      async ({ page }) => {
        await advanceWithEscape(page, blocked);
      },
    );
  }
});

test.describe('RFC-035 · 播报交接', () => {
  test('浏览器拦截后音频解码失败，恢复中文历史并放行，不换成本机中文朗读', recoverInvalidAudio);
  test('重开声音和轮到本人时记录仍能找回，记事板选区和草稿不动', readThroughHandoff);
  test('仅本人能查看最近的查验结果，打开后仍能阅读', checkPrivateClue);
  test('听完再投放逐票，断网核对与重投', async ({ page }) => checkHandoff(page, false));
  test('听完再投警长票，断网核对与重投', async ({ page }) => checkHandoff(page, true));
});

test.describe('RFC-035 · 弃权未收票', realTime, () => {
  for (const sheriff of [false, true]) {
    const ballot = sheriff ? '警长票' : '放逐票';
    test(ballot + '鼠标双击只发一次，核对后能改投', async ({ page }) => {
      await checkAbstainRetry(page, sheriff, 'mouse');
    });
    test.describe(ballot + '触屏', () => {
      test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
      test('同处连点只发一次，核对后能改投', async ({ page }) => {
        await checkAbstainRetry(page, sheriff, 'touch');
      });
    });
  }
});
