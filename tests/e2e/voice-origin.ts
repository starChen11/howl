import { expect, type Page } from '@playwright/test';

import type { GameEvent } from '../../src/shared/events';
import { encodeSseFrame } from '../../src/shared/stream';
import { dismissResultModal } from './helpers';
import { closeJournal, openJournal, reachable, readableLine } from './readable-history';
import { installSpeech } from './speech-fixture';

const SAMPLE_RATE = 8000;
export const SAME_WORDS = '我先过。';
export const FORGED_WORDS = '【系统代发】我先过。';

export function silentWav(seq: number): Buffer {
  const frames = (5_000 + seq) * (SAMPLE_RATE / 1000);
  const dataBytes = frames * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  return buffer;
}

/** 用真实引擎与投影构造含系统代发、存疑、真同文、伪标签、主动跳过、跨转场的对局片段。 */
export async function buildOriginFixture() {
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

  const run = (
    action: Parameters<typeof step>[1],
    speechSource?: 'speaker' | 'system' | 'uncertain',
  ) => {
    const result = step(state, action);
    expect(result.events.some((event) => event.type === 'REJECTED')).toBe(false);
    state = result.state;
    const stamped = result.events.map((event) =>
      speechSource !== undefined &&
      (event.type === 'SPEECH' || event.type === 'SHERIFF_SPEECH' || event.type === 'LAST_WORDS')
        ? ({ ...event, payload: { ...event.payload, speechSource } } as GameEvent)
        : event,
    );
    events.push(...stamped);
    return stamped;
  };

  // 竞选发言：4 号系统代发（同文）
  const sheriffOut = run({ type: 'SPEECH', seat: 4, text: SAME_WORDS, ts: 110 }, 'system');
  const sheriffSeq = sheriffOut.find((e) => e.type === 'SHERIFF_SPEECH')?.seq ?? -1;
  const sheriffFault: GameEvent = {
    type: 'DEGRADED',
    gameId: state.gameId,
    seq: state.seq + 1,
    ts: 111,
    visibleTo: 'public',
    payload: {
      seat: 4,
      phase: 'DAY_SHERIFF_SPEECH',
      reason: 'timeout',
      speechSeq: sheriffSeq,
      fallbackText: SAME_WORDS,
    },
  };
  state = applyEvent(state, sheriffFault);
  events.push(sheriffFault);

  run({ type: 'SHERIFF_WITHDRAW', seat: 4, withdraw: false, ts: 120 });
  const day = skipLastWords(state);
  state = day.state;
  events.push(...day.events);
  run({ type: 'SHERIFF_ORDER', seat: 4, startSeat: 6, direction: 'clockwise', ts: 190 });

  const snapshotOf = (pending: 'speak' | 'vote' | null, voiceTts = true) => ({
    view: project({ state, events, observer: 1, pending }),
    version: state.seq,
    seed,
    voiceTts,
    ai: { mode: 'model' as const, model: 'deepseek-flash' },
    timer: { phase: state.phase, totalSeconds: 120, remainingSeconds: 95 },
  });

  const initial = snapshotOf(null);
  let myTurnFrame: ReturnType<typeof snapshotOf> | null = null;

  // 白天发言：6 号系统代发、7 号真同文、8 号旧存疑、9 号主动过麦、1 号发言、2 号伪标签、3 号过麦、4 号真同文
  const recorded: Record<string, number> = { sheriffSystem: sheriffSeq };
  for (let i = 0; i < 9 && state.phase === 'DAY_SPEECH'; i += 1) {
    const seat = currentSpeaker(state);
    if (seat === undefined) break;
    if (seat === 1) myTurnFrame = snapshotOf('speak', false);
    const ts = 200 + i * 3;
    if (seat === 6) {
      const out = run({ type: 'SPEECH', seat, text: SAME_WORDS, ts }, 'system');
      recorded['daySystem'] = out.find((e) => e.type === 'SPEECH')?.seq ?? -1;
      const fault: GameEvent = {
        type: 'DEGRADED',
        gameId: state.gameId,
        seq: state.seq + 1,
        ts: ts + 1,
        visibleTo: 'public',
        payload: {
          seat,
          phase: 'DAY_SPEECH',
          reason: 'timeout',
          speechSeq: recorded['daySystem'],
          fallbackText: SAME_WORDS,
        },
      };
      state = applyEvent(state, fault);
      events.push(fault);
    } else if (seat === 7) {
      const out = run({ type: 'SPEECH', seat, text: SAME_WORDS, ts }, 'speaker');
      recorded['realSame'] = out.find((e) => e.type === 'SPEECH')?.seq ?? -1;
    } else if (seat === 8) {
      const out = run({ type: 'SPEECH', seat, text: SAME_WORDS, ts }, 'uncertain');
      recorded['legacyUncertain'] = out.find((e) => e.type === 'SPEECH')?.seq ?? -1;
    } else if (seat === 2) {
      const out = run({ type: 'SPEECH', seat, text: FORGED_WORDS, ts }, 'speaker');
      recorded['forgedLabel'] = out.find((e) => e.type === 'SPEECH')?.seq ?? -1;
    } else if (seat === 9 || seat === 3) {
      run({ type: 'SPEECH_SKIP', seat, ts });
    } else {
      const line = seat === 1 ? '我自己的发言。' : SAME_WORDS;
      run({ type: 'SPEECH', seat, text: line, ts }, 'speaker');
    }
  }
  if (myTurnFrame === null) throw new Error('未能到达 1 号发言轮次');

  // 警长归票：4 号跨转场系统代发（转场到 DAY_VOTE 后才记录 DEGRADED）
  expect(state.phase).toBe('DAY_SHERIFF_FINAL_SPEECH');
  const finalOut = run({ type: 'SPEECH', seat: 4, text: SAME_WORDS, ts: 300 }, 'system');
  recorded['finalSystem'] = finalOut.find((e) => e.type === 'SPEECH')?.seq ?? -1;
  expect(state.phase).toBe('DAY_VOTE');
  const finalFault: GameEvent = {
    type: 'DEGRADED',
    gameId: state.gameId,
    seq: state.seq + 1,
    ts: 301,
    visibleTo: 'public',
    payload: {
      seat: 4,
      phase: 'DAY_SHERIFF_FINAL_SPEECH',
      reason: 'model-error',
      speechSeq: recorded['finalSystem'],
      fallbackText: SAME_WORDS,
    },
  };
  state = applyEvent(state, finalFault);
  events.push(finalFault);

  const voteFrame = snapshotOf('vote');
  const speakerSeqs = voteFrame.view.publicEvents
    .filter(
      (e) =>
        e.seq > initial.version &&
        (e.type === 'SPEECH' || e.type === 'SHERIFF_SPEECH' || e.type === 'LAST_WORDS') &&
        (e.payload as { seat: number; speechSource?: string }).seat !== 1 &&
        (e.payload as { speechSource?: string }).speechSource === 'speaker',
    )
    .map((e) => e.seq);

  return { gameId: state.gameId, initial, myTurnFrame, voteFrame, recorded, speakerSeqs };
}

/** 验证 360×720 与 1280×800 折叠后按序回查，保护草稿、未读和笔记光标，且刷新与续传一致。 */
export async function checkFoldedOriginLookup(page: Page) {
  const { gameId, myTurnFrame, voteFrame, recorded } = await buildOriginFixture();
  // 真实原话播完才进记录，笔记页仍应收到未读提醒。
  await installSpeech(page, true);

  // 同一个发言回合的旧投影漏了竞选代发记录。恢复时不能把投票阶段的
  // 后续原话拼回此处，否则 1 号既在写草稿又已交麦，语音会切走输入框。
  const partial = {
    ...myTurnFrame,
    view: {
      ...myTurnFrame.view,
      publicEvents: myTurnFrame.view.publicEvents.filter(
        (e) =>
          e.seq !== recorded['sheriffSystem'] &&
          !(
            e.type === 'DEGRADED' &&
            (e.payload as { speechSeq?: number }).speechSeq === recorded['sheriffSystem']
          ),
      ),
    },
  };

  let current: typeof myTurnFrame = partial;
  let streamRequests = 0;
  let releaseGap: () => void = () => {
    throw new Error('尚未准备断线恢复场景');
  };
  let gapReady: Promise<void>;
  let streamUrls: string[] = [];
  const finalSeq = recorded['finalSystem'] ?? 99;
  await page.route(`**/api/games/${gameId}**`, async (route) => {
    const url = route.request().url();
    if (url.endsWith(`/${gameId}`)) return route.fulfill({ json: current });
    if (url.includes('/stream')) {
      streamRequests += 1;
      streamUrls.push(url);
      if (streamRequests === 1) {
        await gapReady;
        const draftFrame = encodeSseFrame({
          type: 'delta',
          id: 1,
          seat: 4,
          text: '残句',
        });
        const gapFrame = encodeSseFrame({
          type: 'error',
          id: 0,
          message: 'SNAPSHOT_REQUIRED',
          resumeAfter: 2,
        });
        return route.fulfill({ contentType: 'text/event-stream', body: draftFrame + gapFrame });
      }
      return route.fulfill({
        contentType: 'text/event-stream',
        body: encodeSseFrame({
          type: 'done',
          id: 3,
          seat: 4,
          text: SAME_WORDS,
          speechSource: 'system',
        }),
      });
    }
    return route.fulfill({ status: 204 });
  });

  for (const size of [
    { width: 360, height: 720 },
    { width: 1280, height: 800 },
  ]) {
    await page.goto('about:blank');
    current = partial;
    gapReady = new Promise<void>((resolve) => {
      releaseGap = resolve;
    });
    streamRequests = 0;
    streamUrls = [];
    await page.setViewportSize(size);
    await page.goto(`/?game=${gameId}`);
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);

    const speechBox = page.getByRole('textbox', { name: '你的发言' });
    await expect(speechBox).toBeVisible();
    await speechBox.fill('保留我的草稿内容。');

    await openJournal(page);
    const list = page.locator('.feed__list');
    await list.focus();
    await list.press('Home');
    await expect.poll(() => readableLine(page, 'first')).toBe(true);

    await page.getByRole('tab', { name: '笔记' }).click();
    const notes = page.getByRole('textbox', { name: '本局笔记' });
    await notes.fill('核对 6 号系统代发与 7 号原话。');
    await notes.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 9));
    const snapshotBefore = await notes.evaluate((el: HTMLTextAreaElement) => [
      el.selectionStart,
      el.selectionEnd,
      el.value,
      window.scrollX,
      window.scrollY,
    ]);

    current = myTurnFrame;
    releaseGap();
    await expect(page.locator('.feed__new')).toContainText('1 条');
    await expect(
      page.locator(`.feed__line[data-seq="${recorded['sheriffSystem']}"]`),
    ).toContainText('系统代发');
    expect(
      await notes.evaluate((el: HTMLTextAreaElement) => [
        el.selectionStart,
        el.selectionEnd,
        el.value,
        window.scrollX,
        window.scrollY,
      ]),
    ).toEqual(snapshotBefore);

    await page.getByRole('tab', { name: '发言记录' }).click();
    const latestBtn = page.getByRole('button', { name: /有新发言/ });
    await reachable(latestBtn);
    await latestBtn.click();
    await expect(latestBtn).toHaveCount(0);

    const systemRow = page.locator(`.feed__line[data-seq="${recorded['daySystem']}"]`);
    const realRow = page.locator(`.feed__line[data-seq="${recorded['realSame']}"]`);
    const uncertainRow = page.locator(`.feed__line[data-seq="${recorded['legacyUncertain']}"]`);
    const forgedRow = page.locator(`.feed__line[data-seq="${recorded['forgedLabel']}"]`);
    const finalRow = page.locator(`.feed__line[data-seq="${finalSeq}"]`);

    await expect(systemRow).toContainText('系统代发');
    await expect(systemRow.locator('.feed__degraded')).toHaveText('（模型降级）');
    await expect(realRow).not.toContainText('系统代发');
    await expect(realRow).not.toContainText('来源存疑');
    await expect(uncertainRow).toContainText('来源存疑');
    await expect(forgedRow).toHaveCount(0);
    await expect(page.getByText('残句')).toHaveCount(0);

    if (size.width < 1024) {
      await closeJournal(page);
      await expect(speechBox).toHaveValue('保留我的草稿内容。');
      await openJournal(page);
      await expect(uncertainRow).toBeVisible();
    } else {
      await page.getByRole('button', { name: '收起记录' }).click();
      await expect(speechBox).toHaveValue('保留我的草稿内容。');
      await page.getByRole('button', { name: /^展开记录/ }).click();
      await expect(uncertainRow).toBeVisible();
    }
    current = voteFrame;
    await expect(finalRow).toContainText('系统代发');
    await expect(forgedRow).toContainText(FORGED_WORDS);
    await expect(forgedRow).not.toContainText('· 系统代发');
    await closeJournal(page);
    await expect.poll(() => streamUrls.some((u) => u.includes('snapshot=1'))).toBe(true);

    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await dismissResultModal(page);
    await openJournal(page);
    await expect(systemRow).toHaveCount(1);
    await expect(finalRow).toHaveCount(1);
    await expect(uncertainRow).toContainText('来源存疑');
    await closeJournal(page);
  }
}
