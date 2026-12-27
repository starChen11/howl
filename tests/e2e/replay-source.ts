import { expect, type Page } from '@playwright/test';

import {
  DEGRADATION_REASON_LABELS,
  degradationDetailText,
  degradationSummaryText,
} from '../../src/shared/degradation';
import type { ReplaySnapshot, TimelineEntry } from '../../src/shared/replay';
import { ReplaySnapshotSchema } from '../../src/shared/replay-schema';
import { expectInFrame } from './replay-readability';

const SAME_TEXT = '我先过。';
const REAL_REASON = '我先保留观点，听完警下票型再判断。';
const LEGACY_TEXT = '旧局无来源原话。';
const LEGACY_LINE = `6 号发言：${LEGACY_TEXT}`;
const LEGACY_REASON = '旧局存疑记录不应作为原话动机。';
const FIRST_SYSTEM_LINE = `系统代发（5 号本轮发言，未收到本人表态）：${SAME_TEXT}`;
const PK_SKIP_LINE = '2 号弃权发言';
const PK_SYSTEM_LINE = `系统代发（3 号本轮发言，未收到本人表态）：${SAME_TEXT}`;

const ROLE_DEFS: readonly [string, string, string | null, string | null, boolean][] = [
  ['villager', '村民', null, null, true],
  ['villager', '村民', 'calm', '冷静分析', true],
  ['wolf', '狼人', 'bold', '强势带队', false],
  ['witch', '女巫', 'careful', '谨慎派', true],
  ['seer', '预言家', 'steady', '稳健派', true],
  ['hunter', '猎人', 'shy', '温和观察', true],
  ['wolf', '狼人', 'sharp', '犀利质疑', false],
  ['villager', '村民', 'blunt', '直来直去', true],
  ['wolf', '狼人', 'chaos', '爱搅局', false],
];

const VIEWPORTS = [
  [1280, 800],
  [360, 720],
] as const;

function speechDegradationEntry(
  seq: number,
  seat: number,
  speechSeq: number,
  phase: 'DAY_SHERIFF_FINAL_SPEECH' | 'DAY_PK_SPEECH',
): TimelineEntry {
  const input = {
    seat,
    action: 'speech' as const,
    reason: 'timeout' as const,
    source: 'system' as const,
    fallbackText: SAME_TEXT,
  };
  return {
    seq,
    day: 1,
    phase,
    text: degradationSummaryText(input),
    degradation: {
      ...input,
      reasonLabel: DEGRADATION_REASON_LABELS.timeout,
      speechSeq,
      phase,
      detail: degradationDetailText(input),
    },
  };
}

function buildControlledSnapshot(gameId: string): ReplaySnapshot {
  return {
    gameId,
    seed: 23,
    finishedAt: 100,
    result: 'good',
    winCondition: '狼人全部出局',
    aiMode: 'model',
    playerSeat: 1,
    seats: ROLE_DEFS.map(([role, roleLabel, personaId, personaLabel, alive], index) => ({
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
        seq: 6,
        day: 1,
        phase: 'DAY_SPEECH',
        text: `5 号发言：${SAME_TEXT}`,
        speechSource: 'speaker',
        evidence: { kind: 'speech', seat: 5, text: SAME_TEXT, thoughtSeq: 7 },
      },
      {
        seq: 8,
        day: 1,
        phase: 'DAY_SPEECH',
        text: LEGACY_LINE,
        evidence: { kind: 'speech', seat: 6, text: LEGACY_TEXT, thoughtSeq: 9 },
      },
      {
        seq: 10,
        day: 1,
        phase: 'DAY_SHERIFF_FINAL_SPEECH',
        text: FIRST_SYSTEM_LINE,
        speechSource: 'system',
        degradedSeq: 12,
      },
      { seq: 11, day: 1, phase: 'DAY_VOTE', text: '进入放逐投票' },
      speechDegradationEntry(12, 5, 10, 'DAY_SHERIFF_FINAL_SPEECH'),
      {
        seq: 13,
        day: 1,
        phase: 'DAY_VOTE',
        text: '2 号投 3 号，3 号投 2 号，5 号弃权（平票）',
        evidence: {
          kind: 'ballot',
          sheriffSeat: 5,
          opensPk: true,
          votes: [
            { seat: 2, target: 3, halfVotes: 2 },
            { seat: 3, target: 2, halfVotes: 2 },
            { seat: 5, target: 'abstain', halfVotes: 3 },
          ],
        },
      },
      { seq: 14, day: 1, phase: 'DAY_PK_SPEECH', text: '进入平票 PK 发言' },
      { seq: 15, day: 1, phase: 'DAY_PK_SPEECH', text: PK_SKIP_LINE },
      {
        seq: 16,
        day: 1,
        phase: 'DAY_PK_SPEECH',
        text: PK_SYSTEM_LINE,
        speechSource: 'system',
        degradedSeq: 18,
      },
      { seq: 17, day: 1, phase: 'DAY_VOTE_RUNOFF', text: '进入平票重投' },
      speechDegradationEntry(18, 3, 16, 'DAY_PK_SPEECH'),
      {
        seq: 19,
        day: 1,
        phase: 'DAY_VOTE_RUNOFF',
        text: '5 号、4 号、2 号投 3 号，3 号投 2 号（重投）',
        evidence: {
          kind: 'ballot',
          sheriffSeat: 5,
          votes: [
            { seat: 5, target: 3, halfVotes: 3 },
            { seat: 4, target: 3, halfVotes: 2 },
            { seat: 2, target: 3, halfVotes: 2 },
            { seat: 3, target: 2, halfVotes: 2 },
          ],
        },
      },
      { seq: 20, day: 1, phase: 'DAY_LYNCH', text: '进入放逐' },
      {
        seq: 21,
        day: 1,
        phase: 'DAY_LYNCH',
        text: '3 号出局（被放逐）',
        evidence: { kind: 'exile', seat: 3, ballotSeq: 19 },
      },
      {
        seq: 22,
        day: 1,
        phase: 'FINISHED',
        text: '对局结束：狼人全部出局',
        evidence: { kind: 'end' },
      },
    ],
    thoughts: [
      { seq: 7, seat: 5, kind: 'speech', reason: REAL_REASON, chose: '' },
      { seq: 9, seat: 6, kind: 'speech', reason: LEGACY_REASON, chose: '' },
    ],
    degraded: [12, 18],
    usage: { calls: 6, inputTokens: 1200, outputTokens: 320, cachedTokens: 80 },
  };
}

/**
 * RFC-037 AC-9：双端核查首投与重投的原话回查、来源过滤与原序号手选查阅。
 *
 * 浏览器经 ApiClient.replay() 解析 /replay 响应（会经过 ReplaySnapshotSchema），
 * 因此这里先校验受控快照可被 schema 解析，再把原始快照直接交给拦截路由，
 * 实测浏览器端对明确 speaker、系统代发同文与无来源旧 speech 的处理。
 */
export async function inspectReplaySpeechSource({ page }: { page: Page }) {
  const id = 'replay-rfc037-ac9-source';
  const rawSnapshot = buildControlledSnapshot(id);
  expect(ReplaySnapshotSchema.safeParse(rawSnapshot).success).toBe(true);
  const expectedSeqs = rawSnapshot.timeline.map((entry) => String(entry.seq));

  let replayReads = 0;
  const url = `**/api/games/${id}`;
  await page.route(url, (route) => route.fulfill({ status: 410, json: { error: 'GAME_EXPIRED' } }));
  await page.route(`${url}/replay`, (route) => {
    replayReads += 1;
    return route.fulfill({ json: rawSnapshot });
  });
  await page.route(`${url}/replay/seat/**`, (route) =>
    route.fulfill({ status: 410, json: { error: 'GAME_EXPIRED' } }),
  );
  await page.route(`${url}/stream**`, (route) => route.fulfill({ status: 204 }));

  const detail = page.getByRole('region', { name: '节点详情' });
  const ballotBox = detail.getByRole('region', { name: '放逐票型' });
  const selected = page.locator('[data-replay-seq]:has(.replay-entry[aria-pressed="true"])');
  const noScroll = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  const readSeqs = () =>
    page
      .locator('[data-replay-seq]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-replay-seq')));

  for (const [width, height] of VIEWPORTS) {
    const beforeReads = replayReads;
    const openTimeline = async () => {
      if (width < 1024) await page.getByRole('tab', { name: '时间线与票型' }).click();
    };

    await page.setViewportSize({ width, height });
    await page.goto(`/?game=${id}`);
    await page.getByRole('button', { name: '进入完整复盘' }).click();
    expect(replayReads - beforeReads).toBe(1);
    await noScroll();

    // 首屏落在重投放逐 #21：PK 仅有过麦与代发，不得出现投票前原话入口；独立回顾只认 speaker #6。
    await expect(selected).toHaveAttribute('data-replay-seq', '21');
    await expect(detail.getByRole('heading', { name: '3 号被放逐' })).toBeVisible();
    await expect(detail.getByRole('button', { name: /回看投票前原话/ })).toHaveCount(0);
    await expect(detail.getByRole('heading', { name: /另一段回顾.*5 号/ })).toBeVisible();
    await expect(detail.locator('.os-compare__bubble--public p')).toHaveText(SAME_TEXT);
    await expect(detail.locator('.os-compare__bubble--os p').first()).toHaveText(REAL_REASON);
    await expect(detail).not.toContainText(LEGACY_TEXT);
    await expect(detail).not.toContainText(LEGACY_REASON);

    // 重投唱票 #19：仅有过麦 #15 与系统代发 #16，没有投票前原话入口。
    await detail.getByRole('button', { name: '查看本轮票型' }).click();
    await expect(selected).toHaveAttribute('data-replay-seq', '19');
    await expect(ballotBox).toContainText('平票重投');
    await expect(detail).toContainText(
      /(?:没有|未找到|无法|缺少|无可)[^。\n]*(?:发言|表态|原话|台词)/,
    );
    await expect(detail.getByRole('button', { name: /回看投票前原话/ })).toHaveCount(0);
    await detail.getByRole('button', { name: '返回放逐记录' }).click();
    await expect(selected).toHaveAttribute('data-replay-seq', '21');

    // 首投平票 #13：跳过无来源旧 speech #8 与同文系统代发 #10，回查落到明确 speaker #6。
    await openTimeline();
    await page
      .getByRole('navigation', { name: '关键时刻' })
      .getByRole('button', { name: /平票再发言/ })
      .click();
    await expect(selected).toHaveAttribute('data-replay-seq', '13');
    await expect(ballotBox).toContainText('平票后再发言');
    const backToSpeech = detail.getByRole('button', { name: '回看投票前原话 · 5号' });
    await expect(backToSpeech).toBeVisible();
    await backToSpeech.click();
    await expect(selected).toHaveAttribute('data-replay-seq', '6');
    await expect(detail.locator('.replay-focus__date')).toContainText('#6');
    await expect(detail.getByRole('heading', { name: '5 号的原话' })).toBeVisible();
    const quote = detail.locator('.os-compare__bubble--public p');
    const why = detail.locator('.os-compare__bubble--os p').first();
    await expect(quote).toHaveText(SAME_TEXT);
    await expect(why).toHaveText(REAL_REASON);
    await expectInFrame(quote, 'start');
    await expectInFrame(why, 'start');
    await detail.getByRole('button', { name: '返回票型' }).click();
    await expect(selected).toHaveAttribute('data-replay-seq', '13');

    // 核对时间线上的来源标记，并逐条手选原序号查阅。
    await openTimeline();
    const row6 = page.locator('[data-replay-seq="6"]');
    const row8 = page.locator('[data-replay-seq="8"]');
    const row10 = page.locator('[data-replay-seq="10"]');
    const row15 = page.locator('[data-replay-seq="15"]');
    const row16 = page.locator('[data-replay-seq="16"]');

    await expect(row6).toHaveAttribute('data-speech-source', 'speaker');
    await expect(row6.locator('.replay-timeline__badge')).toHaveCount(0);
    expect(await row8.getAttribute('data-speech-source')).not.toBe('speaker');
    await expect(row10).toHaveAttribute('data-speech-source', 'system');
    await expect(row10).toContainText('系统代发');
    await expect(row10).toContainText('对应降级 #12');
    await expect(row16).toHaveAttribute('data-speech-source', 'system');
    await expect(row16).toContainText('系统代发');
    await expect(row16).toContainText('对应降级 #18');

    for (const item of [
      { seq: '8', row: row8, text: LEGACY_LINE, absent: LEGACY_REASON },
      { seq: '10', row: row10, text: FIRST_SYSTEM_LINE },
      { seq: '15', row: row15, text: PK_SKIP_LINE },
      { seq: '16', row: row16, text: PK_SYSTEM_LINE },
    ]) {
      await openTimeline();
      await item.row.locator('.replay-entry').click();
      await expect(selected).toHaveAttribute('data-replay-seq', item.seq);
      await expect(detail.locator('.replay-focus__date')).toContainText(`#${item.seq}`);
      const body = detail.locator('.replay-focus__body');
      await expect(body).toContainText(item.text);
      await expect(detail.locator('.os-compare__bubble--public')).toHaveCount(0);
      await expect(detail.locator('.os-compare__bubble--os')).toHaveCount(0);
      if (item.absent !== undefined) await expect(detail).not.toContainText(item.absent);
      await expectInFrame(body, 'start');
    }

    await openTimeline();
    await row6.locator('.replay-entry').click();
    await expect(selected).toHaveAttribute('data-replay-seq', '6');
    await expect(detail.locator('.replay-focus__date')).toContainText('#6');
    await expect(detail.getByRole('heading', { name: '5 号的原话' })).toBeVisible();
    await expect(detail.locator('.os-compare__bubble--public p')).toHaveText(SAME_TEXT);
    await expect(detail.locator('.os-compare__bubble--os p').first()).toHaveText(REAL_REASON);
    await expectInFrame(detail.locator('.os-compare__bubble--public p'), 'start');

    expect(await readSeqs()).toEqual(expectedSeqs);
    await noScroll();
  }
}
