import type { Action } from '@shared/actions';
import { project } from '@server/project';
import { votingGame } from './day-vote';

/** 同一动作内开枪或自曝后马上入夜。所有浏览器响应只来自本人投影。 */
export async function resultBatches(which: 'hunter' | 'expose') {
  const fixture = await votingGame(1, which === 'hunter' ? 'DAY_VOTE' : 'DAY_SHERIFF_WITHDRAW');
  const { api, host, gameId, app, state } = fixture;
  const { registry, session } = host;
  async function read() {
    const record = await registry.getGame(gameId);
    if (!record) throw new Error('缺少测试对局');
    return record;
  }
  async function submit(action: Action) {
    const result = await registry.submit(session, await read(), action, (await state()).seq);
    if (!result.ok || result.events.some((e) => e.type === 'REJECTED'))
      throw new Error('测试行动未被接受 ' + action.type);
  }
  async function view() {
    const response = await api.game(gameId);
    if (which === 'hunter') return response;
    const record = await read();
    return {
      ...response,
      view: project({
        state: registry.stateOf(record),
        events: record.events,
        observer: 3,
        pending: null,
      }),
    };
  }
  try {
    if (which === 'hunter') {
      for (const player of (await state()).seats) {
        if (player.alive)
          await submit({ type: 'VOTE', seat: player.seat, target: 9, ts: Date.now() });
      }
      await submit({ type: 'SPEECH_SKIP', seat: 9, ts: Date.now() });
    }
    const before = await view();
    if (which === 'hunter') {
      await submit({ type: 'HUNTER_SHOOT', seat: 9, target: 2, ts: Date.now() });
    } else {
      await submit({ type: 'SELF_EXPOSE', seat: 1, ts: Date.now() });
    }
    const after = await view();
    return { before, after, gameId };
  } finally {
    await app.close();
  }
}
