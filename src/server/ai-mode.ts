import type { AiMode, AiModesResponse } from '@shared/api';

import { DEFAULT_LLM_CONFIG, loadLlmConfig } from './llm/config';

/**
 * 首页可选的 AI 模式（CR-020 / F62）。
 *
 * 模型名是玩家可见的产品信息，密钥不是。这里只读取配置是否存在，绝不把 key 或
 * 原始异常响应带出服务端。
 */
export function aiModesResponse(env: NodeJS.ProcessEnv = process.env): AiModesResponse {
  const model = env['LLM_MODEL']?.trim() || DEFAULT_LLM_CONFIG.model;
  if (env['HOWL_FAKE_AI'] === '1') {
    return {
      defaultMode: 'scripted',
      model,
      modelAvailable: false,
      unavailableReason: '当前服务以离线演示启动',
    };
  }
  try {
    const config = loadLlmConfig(env);
    return { defaultMode: 'model', model: config.model, modelAvailable: true };
  } catch {
    return {
      defaultMode: 'scripted',
      model,
      modelAvailable: false,
      unavailableReason: '尚未配置模型密钥',
    };
  }
}

/** 旧客户端没传 aiMode 时的默认：当前能力允许哪个就用哪个，永不假称在调真实模型。 */
export function defaultAiMode(env: NodeJS.ProcessEnv = process.env): AiMode {
  return aiModesResponse(env).defaultMode;
}
