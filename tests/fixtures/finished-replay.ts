import { GameRegistry, type GameRecord, type SessionRecord } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { scriptedAgent } from '@server/ai/agent';
import { runGame } from '@server/orchestrator';
import type { WinMode } from '@shared/domain';
import type { InputChannel } from '@shared/channels';

/** 跑到 FINISHED 的一局（脚本 AI，玩家用固定输入）。 */
export async function finishedGame(
  existing?: InMemoryMetaStore,
  decide = scriptedAgent,
  beforePlay?: (registry: GameRegistry, session: SessionRecord, game: GameRecord) => void,
  mode: WinMode = 'slaughter-side',
) {
  const store = existing ?? new InMemoryMetaStore();
  const registry = new GameRegistry(store);
  const session = await registry.createSession();
  const initial = await registry.createGame(session, {
    mode,
    seed: 20_261_117,
    playerSeat: 1,
  });

  beforePlay?.(registry, session, initial);
  const input: InputChannel = {
    async read() {
      return { kind: 'skip' };
    },
    close() {},
  };

  await runGame({
    registry,
    session,
    input,
    output: { emit() {}, async flush() {} },
    decide,
    maxSteps: 400,
  });

  const gameId = session.gameIds[session.gameIds.length - 1] ?? '';
  const record = await registry.getGame(gameId);
  if (record === undefined) throw new Error('对局丢失');
  return { registry, session, record, store };
}
