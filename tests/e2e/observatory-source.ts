import { expect, type Locator, type Page } from '@playwright/test';

import type { GameViewResponse } from '../../src/client/api';
import type { Action } from '../../src/shared/actions';
import type { SeatId } from '../../src/shared/domain';
import { isSpeechEvent, type GameEvent } from '../../src/shared/events';
import { dismissResultModal } from './helpers';
import { closeJournal, openJournal, reachable } from './readable-history';
import { installSpeech } from './speech-fixture';
import { FORGED_WORDS, SAME_WORDS } from './voice-origin';

export const PRIVATE_NOTE = '只写在本机的来源核对-036';
export const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
export const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
export const historyList = (page: Page) => page.getByRole('list', { name: '公开发言记录' });
export const voteList = (page: Page) => page.getByRole('list', { name: '公开票型' });
export const finishVoice = (page: Page) =>
  page.evaluate(() => (window as unknown as { __finishVoice(): void }).__finishVoice());

type SpeechOrigin = 'speaker' | 'system' | 'uncertain';
const rowBySeq = (list: Locator, seq: number) => list.locator(`[data-seq="${seq}"]`);

async function createBaseRound(sheriffSource: SpeechOrigin) {
  const { sheriffSignupTrace, signupSeats, skipLastWords } = await import('../fixtures/sheriff');
  const { applyEvent } = await import('../../src/engine/apply');
  const { step } = await import('../../src/engine/step');
  const { currentSpeaker } = await import('../../src/engine/phases/day');
  const { project } = await import('../../src/server/project');

  const seed = 13;
  const trace = sheriffSignupTrace({ seed, killTarget: 5 });
  const sign = signupSeats(trace.state, [4]);
  let state = sign.state;
  const events: GameEvent[] = [...trace.events, ...sign.events];

  const run = (action: Action, speechSource?: SpeechOrigin) => {
    const result = step(state, action);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    state = result.state;
    const stamped = result.events.map((event) =>
      speechSource !== undefined && isSpeechEvent(event)
        ? ({ ...event, payload: { ...event.payload, speechSource } } as GameEvent)
        : event,
    );
    events.push(...stamped);
    return stamped;
  };

  const speak = (seat: SeatId, text: string, source: SpeechOrigin, ts: number) => {
    const phase = state.phase;
    const out = run({ type: 'SPEECH', seat, text, ts }, source);
    const seq = out.find(isSpeechEvent)?.seq ?? -1;
    if (source === 'system') {
      const fault: GameEvent = {
        type: 'DEGRADED',
        gameId: state.gameId,
        seq: state.seq + 1,
        ts: ts + 1,
        visibleTo: 'public',
        payload: { seat, phase, reason: 'timeout', speechSeq: seq, fallbackText: text },
      };
      state = applyEvent(state, fault);
      events.push(fault);
    }
    return seq;
  };

  const snapshot = (pending: 'speak' | 'vote' | null): GameViewResponse => ({
    seed,
    version: state.seq,
    ai: { mode: 'model', model: 'deepseek-flash' },
    timer: { phase: state.phase, totalSeconds: 120, remainingSeconds: 95 },
    view: project({ state, events, observer: 1, pending }),
  });

  const walkDaySpeech = (handler: (seat: SeatId, ts: number) => 'stop' | void, baseTs = 200) => {
    for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i += 1) {
      const seat = currentSpeaker(state);
      if (seat === undefined) break;
      if (handler(seat, baseTs + i * 3) === 'stop') break;
    }
  };

  const degradeFinalSpeech = () => {
    expect(state.phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
    const seq = speak(4, SAME_WORDS, 'system', 300);
    expect(state.phase).toBe('DAY_VOTE');
    return seq;
  };

  const exileSeat4WithSystemLastWords = () => {
    for (const seat of state.seats.filter((s) => s.alive).map((s) => s.seat)) {
      run({ type: 'VOTE', seat, target: seat === 4 ? 2 : 4, ts: 400 + seat });
    }
    expect(state.phase).toBe('DAY_LAST_WORDS');
    const seq = speak(4, SAME_WORDS, 'system', 430);
    expect(state.phase).toBe('DAY_BADGE_TRANSFER');
    return seq;
  };

  speak(4, SAME_WORDS, sheriffSource, 110);
  run({ type: 'SHERIFF_WITHDRAW', seat: 4, withdraw: false, ts: 120 });
  const day = skipLastWords(state);
  state = day.state;
  events.push(...day.events);
  run({ type: 'SHERIFF_ORDER', seat: 4, startSeat: 6, direction: 'clockwise', ts: 190 });

  return {
    stateOf: () => state,
    currentSpeaker,
    run,
    speak,
    snapshot,
    walkDaySpeech,
    degradeFinalSpeech,
    exileSeat4WithSystemLastWords,
  };
}

/** 复建 C-406：4 号同席真实同文后接归票系统代发，再放逐并产生系统代发遗言。 */
export async function buildJournalSourceFixture() {
  const base = await createBaseRound('speaker');
  let beforeDay4: GameViewResponse | null = null;
  let daySystem = -1;
  let uncertain = -1;
  let forged = -1;
  let realDay = -1;

  base.walkDaySpeech((seat, ts) => {
    if (seat === 4) beforeDay4 = base.snapshot(null);
    if (seat === 6) daySystem = base.speak(seat, SAME_WORDS, 'system', ts);
    else if (seat === 7 || seat === 2) base.run({ type: 'SPEECH_SKIP', seat, ts });
    else if (seat === 8) uncertain = base.speak(seat, SAME_WORDS, 'uncertain', ts);
    else if (seat === 9) forged = base.speak(seat, FORGED_WORDS, 'speaker', ts);
    else if (seat === 4) realDay = base.speak(seat, SAME_WORDS, 'speaker', ts);
    else {
      const text = seat === 1 ? '我想先核对四号的发言。' : '我先听警长四号怎么说。';
      base.speak(seat, text, 'speaker', ts);
    }
  });
  if (beforeDay4 === null) throw new Error('未能到达 4 号白天发言前');
  const beforeFinal = base.snapshot(null);
  const finalSystem = base.degradeFinalSpeech();
  const voteAfterSystem = base.snapshot('vote');
  const lastWordsSystem = base.exileSeat4WithSystemLastWords();
  const exileFrame = base.snapshot(null);

  expect(realDay).toBeGreaterThan(0);
  expect(finalSystem).toBeGreaterThan(realDay);
  expect(lastWordsSystem).toBeGreaterThan(finalSystem);
  return {
    gameId: base.stateOf().gameId,
    beforeDay4,
    beforeFinal,
    voteAfterSystem,
    exileFrame,
    seqs: { daySystem, uncertain, forged, realDay, finalSystem, lastWordsSystem },
  };
}

/** 投前只有系统代发、来源存疑与过麦，没有任何可靠本人公开发言。 */
export async function buildNoReliableSpeechVoteFixture() {
  const base = await createBaseRound('system');
  let daySystem = -1;
  let uncertain = -1;

  base.walkDaySpeech((seat, ts) => {
    if (seat === 6) daySystem = base.speak(seat, SAME_WORDS, 'system', ts);
    else if (seat === 7) uncertain = base.speak(seat, SAME_WORDS, 'uncertain', ts);
    else base.run({ type: 'SPEECH_SKIP', seat, ts });
  });
  const finalSystem = base.degradeFinalSpeech();
  const lastWordsSystem = base.exileSeat4WithSystemLastWords();
  return {
    gameId: base.stateOf().gameId,
    frame: base.snapshot(null),
    seqs: { daySystem, uncertain, finalSystem, lastWordsSystem },
  };
}

/** 轮到 1 号发言前：有同轮真实同文接代发/存疑，或本轮仅有代发/存疑且竞选有真实发言。 */
export async function buildPreviousSpeechSourceFixture(hasRealSameWords: boolean) {
  const base = await createBaseRound('speaker');
  let seat6Seq = -1;
  let seat7Seq = -1;
  let seat8Seq = -1;

  base.walkDaySpeech((seat, ts) => {
    if (seat === 1) return 'stop';
    if (seat === 6) {
      seat6Seq = base.speak(seat, SAME_WORDS, hasRealSameWords ? 'speaker' : 'system', ts);
    } else if (seat === 7) {
      seat7Seq = base.speak(seat, SAME_WORDS, hasRealSameWords ? 'system' : 'uncertain', ts);
    } else if (seat === 8 && hasRealSameWords) {
      seat8Seq = base.speak(seat, SAME_WORDS, 'uncertain', ts);
    } else {
      base.run({ type: 'SPEECH_SKIP', seat, ts });
    }
  });
  expect(base.currentSpeaker(base.stateOf())).toBe(1);
  return {
    gameId: base.stateOf().gameId,
    frame: base.snapshot('speak'),
    seqs: { seat6Seq, seat7Seq, seat8Seq },
  };
}

/** 席位条与舞台回归夹具：混排真实原话、系统代发、存疑，随后仅新增归票系统代发进投票。 */
export async function buildSeatsSourceFixture() {
  const base = await createBaseRound('speaker');
  const initial = base.snapshot(null);
  let seat7System = -1;
  let seat8Uncertain = -1;

  base.walkDaySpeech((seat, ts) => {
    if (seat === 1) return 'stop';
    if (seat === 6) base.speak(seat, '六号先表个态，这轮先听完。', 'speaker', ts);
    else if (seat === 7) seat7System = base.speak(seat, SAME_WORDS, 'system', ts);
    else if (seat === 8) seat8Uncertain = base.speak(seat, SAME_WORDS, 'uncertain', ts);
    else if (seat === 9) base.speak(seat, '九号跟听一下，等警长归票。', 'speaker', ts);
  });
  expect(base.currentSpeaker(base.stateOf())).toBe(1);
  const mixedBatch = base.snapshot('speak');

  base.walkDaySpeech((seat, ts) => {
    if (seat === 1) base.speak(seat, '先听警长归票。', 'speaker', ts);
    else base.run({ type: 'SPEECH_SKIP', seat, ts });
  }, 240);
  const finalSystem = base.degradeFinalSpeech();
  return {
    gameId: base.stateOf().gameId,
    initial,
    mixedBatch,
    voteAfterSystem: base.snapshot('vote'),
    seqs: { seat7System, seat8Uncertain, finalSystem },
  };
}

export async function mountMockGame(page: Page, gameId: string, initial: GameViewResponse) {
  let frame = initial;
  const actions: string[] = [];
  const leaked: string[] = [];
  page.on('request', (req) => {
    if (
      decodeURIComponent(req.url()).includes(PRIVATE_NOTE) ||
      req.postData()?.includes(PRIVATE_NOTE)
    ) {
      leaked.push(req.url());
    }
  });
  await installSpeech(page, false);
  await page.route(`**/api/games/${gameId}**`, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === `/api/games/${gameId}` && req.method() === 'GET') {
      return route.fulfill({ json: frame });
    }
    if (path.endsWith('/actions')) actions.push(req.postData() ?? '');
    return route.fulfill({ status: 204 });
  });
  await page.goto(`/?game=${gameId}`);
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  return {
    setFrame(next: GameViewResponse) {
      frame = next;
    },
    verifyClean() {
      expect(actions).toEqual([]);
      expect(leaked).toEqual([]);
    },
  };
}

export async function assertNoSystemStage(page: Page) {
  await expect(page.getByRole('region', { name: '当前发言' })).toHaveCount(0);
  await expect(page.locator('.char-portrait')).toHaveCount(0);
  await expect(page.locator('.seat-card--speaking')).toHaveCount(0);
}

async function scrollVotesToEnd(votes: Locator) {
  await votes.focus();
  await votes.press('End');
  await expect
    .poll(() =>
      votes.evaluate(
        (el) => el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2,
      ),
    )
    .toBe(true);
  return votes.evaluate((el) => el.scrollTop);
}

/** 验证桌面与手机端 C-406：投前代发不进舞台、直接回看定位代发、票型跳回本人同文。 */
export async function verifyJournalSourceLookup(page: Page, width: number) {
  const height = width < 1024 ? 720 : 768;
  await page.setViewportSize({ width, height });
  const fixture = await buildJournalSourceFixture();
  const { seqs } = fixture;
  const table = await mountMockGame(page, fixture.gameId, fixture.beforeFinal);

  await openJournal(page);
  await tab(page, '笔记').click();
  const noteBox = page.getByRole('textbox', { name: '本局笔记' });
  await noteBox.fill(PRIVATE_NOTE);
  await expect(noteBox).toBeFocused();

  table.setFrame(fixture.voteAfterSystem);
  await expect(page.locator(`.feed__line[data-seq="${seqs.finalSystem}"]`)).toBeAttached();
  await expect(page.locator('.status__turn dd')).toContainText('请投票');
  await expect(noteBox).toHaveValue(PRIVATE_NOTE);
  await expect(noteBox).toBeFocused();
  await closeJournal(page);
  await assertNoSystemStage(page);
  await expect(button(page, '弃权')).toBeEnabled();

  table.setFrame(fixture.exileFrame);
  await expect(page.locator(`.feed__line[data-seq="${seqs.lastWordsSystem}"]`)).toBeAttached();
  await dismissResultModal(page);
  await assertNoSystemStage(page);

  // 关手账前停在笔记。再次打开时应保留原页及焦点，首次打开才默认到发言记录。
  if (width < 1024) {
    const expand = page.getByRole('button', { name: /^展开记录/ });
    await reachable(expand);
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expand.click();
    await expect(button(page, '收起记录')).toHaveAttribute('aria-expanded', 'true');
    await expect(tab(page, '笔记')).toBeFocused();
    await expect(noteBox).toHaveValue(PRIVATE_NOTE);
  }
  await tab(page, '发言记录').click();
  const list = historyList(page);
  const realRow = rowBySeq(list, seqs.realDay);
  const finalRow = rowBySeq(list, seqs.finalSystem);
  const uncertainRow = rowBySeq(list, seqs.uncertain);
  const forgedRow = rowBySeq(list, seqs.forged);

  await expect(realRow).toContainText(SAME_WORDS);
  await expect(realRow).not.toContainText(/系统代发|来源存疑/);
  await expect(realRow.locator('.feed__degraded')).toHaveCount(0);
  await expect(finalRow).toContainText('系统代发');
  await expect(finalRow).toContainText(SAME_WORDS);
  await expect(finalRow.locator('.feed__degraded')).toHaveText('（模型降级）');
  await expect(uncertainRow).toContainText('来源存疑');
  await expect(uncertainRow).not.toContainText('系统代发');
  await expect(forgedRow).toContainText(FORGED_WORDS);
  await expect(forgedRow.locator('.feed__seat')).not.toContainText('系统代发');
  await expect(forgedRow.locator('.feed__degraded')).toHaveCount(0);

  await button(page, '菜单（ESC）').click();
  await tab(page, '公开事件').click();
  await page.getByRole('button', { name: /系统代发（4 号遗言轮次）/ }).click();
  await expect(page.getByRole('dialog', { name: '游戏菜单' })).toHaveCount(0);
  const highlight = list.locator('.feed__line--highlight');
  await expect(highlight).toHaveAttribute('data-seq', String(seqs.lastWordsSystem));
  await expect(highlight).toContainText('系统代发');
  await expect(highlight.locator('.feed__degraded')).toHaveText('（模型降级）');
  await expect(async () => {
    await reachable(highlight.locator('.feed__text'));
  }).toPass({ timeout: 5_000 });

  await tab(page, '票型').click();
  const votes = voteList(page);
  await expect(votes).toContainText('1 号投 4 号');
  await page.setViewportSize({ width, height: width < 1024 ? 320 : 406 });
  const savedTop = await scrollVotesToEnd(votes);
  const sourceBtn = button(page, '查看原话');
  await reachable(sourceBtn);
  await sourceBtn.click();

  await expect(highlight).toHaveAttribute('data-seq', String(seqs.realDay));
  await expect(highlight).toContainText(SAME_WORDS);
  await expect(highlight).not.toContainText(/系统代发|来源存疑/);
  await expect(list).toBeFocused();
  await expect(async () => {
    await reachable(highlight.locator('.feed__text'));
  }).toPass({ timeout: 5_000 });

  await button(page, '返回票型').click();
  await expect(tab(page, '票型')).toHaveAttribute('aria-selected', 'true');
  await expect(sourceBtn).toBeFocused();
  expect(await votes.evaluate((el) => el.scrollTop)).toBe(savedTop);
  await page.setViewportSize({ width, height });

  await page.reload();
  await expect(page.locator('.app')).toBeVisible();
  await dismissResultModal(page);
  await openJournal(page);
  await tab(page, '笔记').click();
  await expect(noteBox).toHaveValue(PRIVATE_NOTE);
  await tab(page, '票型').click();
  await button(page, '查看原话').click();
  await expect(highlight).toHaveAttribute('data-seq', String(seqs.realDay));
  await expect(rowBySeq(list, seqs.finalSystem)).toHaveCount(1);
  table.verifyClean();
}
