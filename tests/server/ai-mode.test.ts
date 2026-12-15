import { describe, expect, it } from 'vitest';

import { buildApp } from '@server/app';
import { aiModesResponse } from '@server/ai-mode';

describe('CR-020 · 开局 AI 模式透明', () => {
  it('没有模型密钥时给默认离线模式，并说明真实模型不可用', () => {
    const modes = aiModesResponse({ HOWL_FAKE_AI: '0' } as NodeJS.ProcessEnv);
    expect(modes.defaultMode).toBe('scripted');
    expect(modes.modelAvailable).toBe(false);
    expect(modes.model).toBe('deepseek-flash');
    expect(modes.unavailableReason).toBeTruthy();
  });

  it('有密钥时给真实模型名并默认真实模型；HOWL_FAKE_AI=1 时真实模型不可用', () => {
    const real = aiModesResponse({
      DEEPSEEK_API_KEY: 'test-key',
      LLM_MODEL: 'deepseek-v4-pro',
    } as NodeJS.ProcessEnv);
    expect(real).toEqual({
      defaultMode: 'model',
      model: 'deepseek-v4-pro',
      modelAvailable: true,
    });
    const fake = aiModesResponse({
      DEEPSEEK_API_KEY: 'test-key',
      HOWL_FAKE_AI: '1',
    } as NodeJS.ProcessEnv);
    expect(fake.modelAvailable).toBe(false);
    expect(fake.defaultMode).toBe('scripted');
  });

  it('显式离线开局存下 aiMode，GET 视图持续给出当前模式；不可用时拒绝真实模型', async () => {
    const previous = process.env.HOWL_FAKE_AI;
    process.env.HOWL_FAKE_AI = '1';
    try {
      const app = buildApp();
      const created = await app.inject({
        method: 'POST',
        url: '/api/games',
        payload: { mode: 'slaughter-side', aiMode: 'scripted' },
      });
      expect(created.statusCode).toBe(201);
      const cookie = String(created.headers['set-cookie']).split(';')[0] ?? '';
      const { gameId } = created.json<{ gameId: string }>();
      const view = await app.inject({
        method: 'GET',
        url: `/api/games/${gameId}`,
        headers: { cookie },
      });
      expect(view.json()).toMatchObject({ ai: { mode: 'scripted', model: null } });

      const rejected = await app.inject({
        method: 'POST',
        url: '/api/games',
        headers: { cookie },
        payload: { mode: 'slaughter-side', aiMode: 'model' },
      });
      expect(rejected.statusCode).toBe(400);
      expect(rejected.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
    } finally {
      if (previous === undefined) delete process.env.HOWL_FAKE_AI;
      else process.env.HOWL_FAKE_AI = previous;
    }
  });

  it('真实模型可用时缺少 aiMode 不会替玩家默认确认，必须显式提交', async () => {
    const prevKey = process.env.DEEPSEEK_API_KEY;
    const prevFake = process.env.HOWL_FAKE_AI;
    process.env.DEEPSEEK_API_KEY = 'test-key';
    delete process.env.HOWL_FAKE_AI;
    try {
      const app = buildApp();
      const response = await app.inject({
        method: 'POST',
        url: '/api/games',
        payload: { mode: 'slaughter-side' },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
    } finally {
      if (prevKey === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevKey;
      if (prevFake === undefined) delete process.env.HOWL_FAKE_AI;
      else process.env.HOWL_FAKE_AI = prevFake;
    }
  });
});
