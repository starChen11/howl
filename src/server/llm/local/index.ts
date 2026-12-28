import {
  LocalCatalogSchema,
  type LocalSelection,
  type LocalCatalog,
  type LocalProvider,
} from '@shared/local-ai';
import type { LlmConfig } from '../config';
import { DEFAULT_LLM_CONFIG } from '../config';
import { AgyGame, agyModels } from './agy';
import { CodexServer, CodexGame } from './codex';
import { executable } from './process';
import type { LocalRuntime } from './protocol';

async function choices(provider: LocalProvider): Promise<LocalCatalog[number]> {
  try {
    executable(provider);
    let options: LocalSelection[];
    if (provider === 'agy') options = await agyModels();
    else {
      const server = await CodexServer.start();
      try {
        options = await server.models();
      } finally {
        await server.close();
      }
    }
    return options.length
      ? { provider, options }
      : { provider, options: [], reason: '暂无可用的思考模型' };
  } catch (e) {
    const reason =
      e instanceof Error &&
      ['未找到官方客户端', '请先登录官方 agy', '请先登录官方 Codex'].includes(e.message)
        ? e.message
        : '客户端不可用，请检查登录与网络';
    return { provider, options: [], reason };
  }
}
let cache: { expires: number; catalog: Promise<LocalCatalog> } | undefined;
export function localCatalog() {
  if (!cache || cache.expires < Date.now()) {
    cache = {
      expires: Date.now() + 30_000,
      catalog: Promise.all([choices('codex'), choices('agy')]).then((data) =>
        LocalCatalogSchema.parse(data),
      ),
    };
  }
  return cache.catalog;
}
export function localConfig(choice: LocalSelection): LlmConfig & { local: LocalRuntime } {
  const local = choice.provider === 'codex' ? new CodexGame(choice) : new AgyGame(choice);
  return { ...DEFAULT_LLM_CONFIG, apiKey: '', model: choice.model, local };
}
