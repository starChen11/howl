import { describe, expect, it } from 'vitest';

import { buildApp } from '@server/app';
import { ChannelRegistry } from '@server/channels/session';
import { GameLoop } from '@server/game-loop';
import { scriptedAgent } from '@server/ai/agent';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { StreamBus } from '@server/stream/bus';

async function harness() {
  const store = new InMemoryMetaStore();
  const bus = new StreamBus();
  const channels = new ChannelRegistry(bus);
  const registry = new GameRegistry(store);
  const loop = new GameLoop({ registry, channels, makeDecider: () => scriptedAgent });
  return buildApp({ store, bus, channels, loop });
}

describe('RFC-025 · voice/turn 路由校验', () => {
  it('缺 body、非法 status、非整数 seq 返回 400；合法请求 200', async () => {
    const app = await harness();
    const created = await app.inject({
      method: 'POST',
      url: '/api/games',
      payload: { mode: 'slaughter-side', seed: 1, playerSeat: 1 },
    });
    const raw = created.headers['set-cookie'];
    const cookie = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0] ?? '';
    const { gameId } = created.json<{ gameId: string }>();
    const url = `/api/games/${gameId}/voice`;
    const post = (payload?: unknown) =>
      app.inject({
        method: 'POST',
        url,
        headers: { cookie },
        ...(payload === undefined ? {} : { payload: payload as never }),
      });

    expect((await post()).statusCode).toBe(400);
    expect((await post({ status: 'bad', seq: 1 })).statusCode).toBe(400);
    expect((await post({ status: 'playing', seq: 'not-a-number' })).statusCode).toBe(400);
    expect((await post({ status: 'playing', seq: -1 })).statusCode).toBe(400);
    expect((await post({ status: 'playing', seq: 1 })).statusCode).toBe(200);

    const noBodyTurn = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/turn`,
      headers: { cookie },
    });
    expect(noBodyTurn.statusCode).toBe(400);
  });

  it('别的会话不能向本局报语音状态', async () => {
    const app = await harness();
    const create = (seed: number) =>
      app.inject({
        method: 'POST',
        url: '/api/games',
        payload: { mode: 'slaughter-side', seed, playerSeat: 1 },
      });
    const first = await create(1);
    const second = await create(2);
    const cookie = (response: typeof first): string => {
      const raw = response.headers['set-cookie'];
      return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0] ?? '';
    };
    const { gameId } = first.json<{ gameId: string }>();
    const response = await app.inject({
      method: 'POST',
      url: `/api/games/${gameId}/voice`,
      headers: { cookie: cookie(second) },
      payload: { status: 'playing', seq: 1 },
    });
    expect(response.statusCode).toBe(404);
  });
});
