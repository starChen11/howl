/**
 * 端到端测试用的服务端（RFC-012）。
 *
 * 使用脚本化 AI 与内存存储，按局选择单字台词和自曝观战检查，托管 Vite 构建产物。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { ChannelRegistry } from '../src/server/channels/session';
import { buildApp } from '../src/server/app';
import { GameLoop } from '../src/server/game-loop';
import { agentFor } from '../src/server/ai/agent';
import { GameRegistry } from '../src/server/store/game-registry';
import { InMemoryMetaStore } from '../src/server/store/meta-store';
import { StreamBus } from '../src/server/stream/bus';

// CLI 参数优先（`pnpm test:perf` 传 `--port`），其次环境变量，最后默认 4180。
const portArg = process.argv.find((arg) => arg.startsWith('--port='));
const PORT = Number(portArg?.slice('--port='.length) ?? process.env.E2E_PORT ?? 4180);

// 只在本局启动请求中选择台词。并行的语音专项、长文样本和其他对局仍读原文。
const singleCharacter = new AsyncLocalStorage<boolean>();
const shortLines = new Map([
  ['NIGHT_WOLF_CHAT', '刀'],
  ['DAY_SHERIFF_SPEECH', '选'],
  ['DAY_SHERIFF_PK', '我'],
  ['DAY_SPEECH', '过'],
  ['DAY_SHERIFF_FINAL_SPEECH', '投'],
  ['DAY_PK_SPEECH', '冤'],
  ['DAY_LAST_WORDS', '唉'],
]);

const store = new InMemoryMetaStore();
const bus = new StreamBus();
const channels = new ChannelRegistry(bus);
const registry = new GameRegistry(store);
// 自曝后所有人都由脚本控制，可能在下一次读取前打完。只让指定局的第 2 夜
// 决策等浏览器读到观战画面。时限、真实事件与投影路径仍由原来的牌局处理。
const secondNight = new Map<string, { ready: Promise<void>; release: () => void }>();
const loop = new GameLoop({
  registry,
  channels,
  makeDecider(gameId) {
    const decide = agentFor('scripted', { gameId, seq: () => 0, mode: 'slaughter-side' });
    const useShortLines = singleCharacter.getStore();
    return async (input) => {
      if (input.ctx.day === 2 && input.phase.startsWith('NIGHT_')) {
        const observation = secondNight.get(gameId);
        if (observation) await observation.ready;
      }
      const decision = await decide(input);
      if (!useShortLines) return decision;
      const { action } = decision;
      const text = shortLines.get(input.phase);
      if (text === undefined || (action?.type !== 'SPEECH' && action?.type !== 'WOLF_CHAT')) {
        return decision;
      }
      return { ...decision, action: { ...action, text } };
    };
  },
});

const app = buildApp({ store, bus, channels, loop });
app.addHook('onRequest', (request, _reply, done) => {
  singleCharacter.run(request.headers['x-howl-e2e-lines'] === 'single', done);
});

const observation = '/__e2e/games/:id/second-night';
app.put<{ Params: { id: string } }>(observation, async ({ params: { id } }, reply) => {
  if (!(await registry.getGame(id))) return reply.code(404).send();
  if (secondNight.has(id)) return reply.code(409).send();
  let proceed: () => void;
  const ready = new Promise<void>((resolve) => {
    proceed = resolve;
  });
  const release = () => {
    clearTimeout(expiry);
    secondNight.delete(id);
    proceed();
  };
  // 测试被中断时也要收尾。正常情况下由浏览器在断言后立即放行。
  const expiry = setTimeout(release, 15_000);
  secondNight.set(id, { ready, release });
  return reply.code(204).send();
});
app.delete<{ Params: { id: string } }>(observation, async ({ params: { id } }, reply) => {
  secondNight.get(id)?.release();
  return reply.code(204).send();
});

// 托管构建产物（与生产入口同一路径）。端到端前先 `pnpm build`。
const { existsSync } = await import('node:fs');
const { fileURLToPath } = await import('node:url');
const { default: fastifyStatic } = await import('@fastify/static');
const dist = fileURLToPath(new URL('../dist/client', import.meta.url));
if (existsSync(dist)) {
  await app.register(fastifyStatic, { root: dist });
}

await app.listen({ port: PORT, host: '127.0.0.1' });
