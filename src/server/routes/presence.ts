import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PresenceSchema, ResumeSchema } from '@shared/presence';
import { localCatalog } from '../llm/local';
import { resolveSession } from '../session';
import type { GameRoutesOptions } from './games';

export function isLocal(request: FastifyRequest) {
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip);
  const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(request.host);
  const origin = request.headers.origin;
  return (
    loopback &&
    localHost &&
    (!origin || origin === 'http://' + request.host || origin === 'https://' + request.host)
  );
}
export function presenceRoutes(
  app: FastifyInstance,
  { registry, channels, production, loop }: GameRoutesOptions,
) {
  app.get('/api/local-models', async (request) =>
    isLocal(request) && process.env.HOWL_FAKE_AI !== '1' ? localCatalog() : [],
  );
  app.get('/api/continue', async (request, reply) => {
    const { session } = await resolveSession(registry, request, reply, production);
    const id = [...session.gameIds].reverse().find((key) => channels.presence.has(key));
    const live = id && channels.presence.get(id);
    if (id && live) {
      live.check();
      const game = await registry.getGame(id);
      if (game?.status === 'active' && !live.signal.aborted) {
        return ResumeSchema.parse({
          game: {
            gameId: id,
            suspended: live.suspended,
            expiresAt: live.expiresAt,
            model: game.modelName,
          },
        });
      }
    }
    return { game: null };
  });
  for (const op of ['heartbeat', 'exit'] as const) {
    app.post<{ Params: { id: string } }>('/api/games/:id/' + op, async (request, reply) => {
      const { session } = await resolveSession(registry, request, reply, production);
      const id = request.params.id;
      const game = session.gameIds.includes(id) ? await registry.getGame(id) : undefined;
      if (!game) return reply.code(404).send({ error: 'GAME_NOT_FOUND', message: '对局不存在' });
      if (game.status !== 'active') return PresenceSchema.parse({ status: game.status });
      if (op === 'exit') {
        if (loop) await loop.end(id);
        else await registry.abandon(id);
        return { status: 'abandoned' };
      }
      const live = channels.presence.get(id);
      if (live && !live.beat()) return { status: 'abandoned' };
      return { status: 'active' };
    });
  }
}
