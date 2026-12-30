import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { z } from 'zod';

import {
  ChannelSchema,
  ModelIdSchema,
  OpenAISelectionSchema,
  type OpenAISelection,
  type StudioLibrary,
} from '@shared/studio';
import { DEFAULT_LLM_CONFIG, type LlmConfig } from './config';

function validBaseURL(value: string) {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value) || /[\\?#\s]/.test(value)) return false;
  const url = new URL(value);
  if (url.username || url.password || /\/(?:chat\/completions|responses)\/?$/i.test(url.pathname))
    return false;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || (local && url.protocol === 'http:');
}

const endpoints = z
  .array(
    z.strictObject({
      name: ChannelSchema,
      baseURL: z
        .string()
        .trim()
        .max(512)
        .refine(validBaseURL)
        .transform((s) => s.replace(/\/+$/, '')),
      apiKeyEnv: z.string().regex(/^HOWL_[A-Z0-9_]+_KEY$/),
      model: ModelIdSchema,
      temperature: z.number().min(0).max(2).optional(),
      reasoning_effort: OpenAISelectionSchema.shape.effort,
    }),
  )
  .min(1)
  .max(256);

export type CompatibleCatalog = {
  published: StudioLibrary['openai'];
  resolve: (selection: OpenAISelection) => LlmConfig | undefined;
};

/** 配置文件是操作者信任的服务端输入。仅发布白名单中的非敏感字段。 */
export function compatibleCatalog(env: NodeJS.ProcessEnv = process.env): CompatibleCatalog {
  const empty = { published: undefined, resolve: () => undefined };
  if (env.HOWL_FAKE_AI === '1') return empty;
  // Windows 制作机的选配文件。显式参数优先，不在项目目录查找或向环境注入密钥。
  const local =
    !env.HOWL_OPENAI_CONFIG && env.LOCALAPPDATA
      ? join(env.LOCALAPPDATA, 'Howl', 'studio.env')
      : undefined;
  const envPath = env.HOWL_OPENAI_ENV ?? (local && existsSync(local) ? local : undefined);
  if (!env.HOWL_OPENAI_CONFIG && !envPath) return empty;
  try {
    // 独立的密钥文件不注入进程环境，因而不会传给外部程序。
    const file = envPath ? parseEnv(readFileSync(envPath, 'utf8')) : {};
    const path = env.HOWL_OPENAI_CONFIG ?? file.HOWL_OPENAI_CONFIG;
    if (!path) return empty;
    const models = endpoints.parse(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')));
    const options: OpenAISelection[] = [];
    const lookup = new Map<string, LlmConfig>();
    const seen = new Set<string>();
    for (const row of models) {
      const label = JSON.stringify([row.name, row.model, row.reasoning_effort]).toLowerCase();
      if (seen.has(label)) throw new Error('重复选项');
      seen.add(label);
      const apiKey = (env[row.apiKeyEnv] ?? file[row.apiKeyEnv])?.trim();
      if (!apiKey || /[\s\p{C}]/u.test(apiKey)) continue;
      // 不将密钥纳入摘要。渠道变更需要重新选角，单纯轮换密钥不影响绑定。
      const route = createHash('sha256').update(JSON.stringify(row)).digest('hex').slice(0, 24);
      const selection: OpenAISelection = {
        provider: 'openai',
        channel: row.name,
        model: row.model,
        route,
        ...(row.reasoning_effort ? { effort: row.reasoning_effort } : {}),
      };
      options.push(selection);
      lookup.set(route, {
        ...DEFAULT_LLM_CONFIG,
        model: row.model,
        apiKey,
        compatible: {
          selection,
          baseURL: row.baseURL,
          ...(row.temperature === undefined ? {} : { temperature: row.temperature }),
        },
      });
    }
    for (const { apiKey } of lookup.values())
      if (
        apiKey.length >= 8 &&
        options.some((o) => o.model.includes(apiKey) || o.channel.includes(apiKey))
      )
        throw new Error('凭据出现在公开选项');
    const missing = models.length - options.length;
    return {
      published: {
        options,
        ...(missing ? { notice: '有 ' + missing + ' 项缺少可用密钥，已暂停选用。' } : {}),
      },
      resolve(selection) {
        const config = lookup.get(selection.route);
        const expected = config?.compatible?.selection;
        if (
          !expected ||
          expected.channel !== selection.channel ||
          expected.model !== selection.model ||
          expected.effort !== selection.effort ||
          expected.provider !== selection.provider
        )
          return;
        return config;
      },
    };
  } catch {
    // 文件名、配置原文、校验错误均可能包含本地路径或凭据，禁止回显。
    return {
      ...empty,
      published: {
        options: [],
        notice: '自定义模型配置无法读取，请检查服务端文件、字段和重复型号。',
      },
    };
  }
}
