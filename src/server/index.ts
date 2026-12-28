import { StudioStore } from './store/studio-store';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import fastifyStatic from '@fastify/static';

import { buildApp } from './app';
import { ChannelRegistry } from './channels/session';
import { loadPhaseTimers } from './config/phase-timers';
import { GameLoop } from './game-loop';
import { agentFor } from './ai/agent';
import { aiModesResponse } from './ai-mode';
import { GameRegistry } from './store/game-registry';
import { InMemoryMetaStore } from './store/meta-store';
import { StreamBus } from './stream/bus';

/** Fastify 监听端口，默认 3000（RFC-001 Q-001-1）。 */
const API_PORT = Number(process.env.PORT ?? 3000);

/**
 * 生产环境的前端产物目录。
 *
 * `src/server/index.ts`（dev）与 `dist/server/index.js`（build）向上两级都落在仓库根，
 * 所以同一个相对路径在两种启动方式下都指向 `<repo>/dist/client`。
 */
const CLIENT_DIST = fileURLToPath(new URL('../../dist/client', import.meta.url));

// RFC-021 AC5：阶段计时配置非法时在监听前失败退出，不能带着坏配置先启动、
// 等开局推进到该相位才在 game-loop 里报错卡住。
loadPhaseTimers();

// 生产入口：cookie 必须带 `Secure`（RFC-008 §2.6 / B3）。
// 整局入口：默认用模型；`HOWL_FAKE_AI=1` 时用脚本替身（本地演示与端到端测试）。
const store = new InMemoryMetaStore();
const bus = new StreamBus();
const channels = new ChannelRegistry(bus);
const registry = new GameRegistry(store);
const modes = aiModesResponse();
if (!modes.modelAvailable) {
  console.warn(`DeepSeek 暂不可用（${modes.unavailableReason ?? '未配置'}），仍可进入离线演示。`);
}

const loop = new GameLoop({
  registry,
  channels,
  makeDecider: (gameId, aiMode, mode, config) =>
    agentFor(aiMode === 'model' ? 'llm' : 'scripted', {
      gameId,
      seq: () => 0,
      mode,
      ...(config ? { config } : {}),
    }),
});

const app = buildApp({
  logger: true,
  studioStore: new StudioStore(),
  production: process.env.NODE_ENV === 'production',
  store,
  bus,
  channels,
  loop,
});

// 前端没构建过就不托管静态资源，只提供 API——否则 `@fastify/static` 会因为
// root 不存在而启动失败，把「还没 build」变成「起不来」。
if (existsSync(CLIENT_DIST)) {
  await app.register(fastifyStatic, { root: CLIENT_DIST });
}

await app.listen({ port: API_PORT, host: process.env.HOWL_HOST ?? '0.0.0.0' });

const shutdown = async () => {
  await loop.shutdown();
  await app.close();
};
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
