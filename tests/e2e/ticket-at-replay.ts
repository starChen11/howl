import { expect, type Page, type Response } from '@playwright/test';
import type { ReplaySnapshot } from '../../src/shared/replay';
import type { GameEvent } from '../../src/shared/events';
import { checkChoiceReceipt } from './action-keys';
import { playUntilFinished } from './helpers';

/** 复用实局的第一次发言和锁票。只在收到这张票后用同局合法请求完成后续回合。 */
export async function verifyTicketAtReplay(
  page: Page,
  response: Response,
  choice: number,
  text: string,
) {
  await checkChoiceReceipt(response, 'VOTE', choice);
  const { events } = (await response.json()) as { events: GameEvent[] };
  const speech = events.filter(
    (e) => e.type === 'SPEECH' && e.payload.seat === 1 && e.payload.text === text,
  );
  expect(speech).toHaveLength(1);
  const vote = events.filter((e) => e.type === 'VOTE_CAST' && e.payload.seat === 1);
  expect(vote).toHaveLength(1);
  expect(speech[0]?.seq).toBeLessThan(vote[0]?.seq ?? 0);
  const gameId = vote[0]?.gameId;
  if (!gameId) throw Error('没有本人投票局号');
  const observed: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/actions')) observed.push(request.postDataJSON().action.type);
  });
  await page.evaluate(() => {
    const auto = Reflect.get(window, '__enableAuto');
    if (typeof auto === 'function') auto();
  });
  await playUntilFinished(page, gameId, true);
  await expect(page.getByRole('region', { name: '终局翻牌谢幕' })).toBeVisible({ timeout: 20000 });
  expect(observed).toEqual([]);
  const res = await page.request.get('/api/games/' + gameId + '/replay');
  expect(res.status()).toBe(200);
  const replay = (await res.json()) as ReplaySnapshot;
  expect(replay.gameId).toBe(gameId);
  expect(replay.timeline.find((entry) => entry.seq === speech[0]?.seq)?.evidence).toMatchObject({
    kind: 'speech',
    seat: 1,
    text,
  });
  const proof = replay.timeline.find(
    (entry) => entry.seq > (vote[0]?.seq ?? 0) && entry.evidence?.kind === 'ballot',
  )?.evidence;
  if (proof?.kind !== 'ballot') throw Error('复盘里找不到放逐票型');
  expect(proof.votes.filter((v) => v.seat === 1)).toMatchObject([{ seat: 1, target: choice }]);
  await page.getByRole('button', { name: '进入完整复盘' }).click();
  await expect(page.getByRole('region', { name: '节点详情' })).toBeVisible();
}
