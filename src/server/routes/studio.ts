import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  StudioLibrarySchema,
  StudioProgressSchema,
  StudioRequestSchema,
  ViewpointSchema,
  type StudioProgress,
  type StudioRequest,
} from '@shared/studio';
import { aiModesResponse } from '../ai-mode';
import { uniqueModels } from '@shared/studio-cast';
import { CHARACTER_IDS } from '@shared/characters';
import { localCatalog } from '../llm/local';
import type { MetaStore } from '../store/meta-store';
import { projectFilm, type Film } from '../studio/film';
import { initialProgress, produce } from '../studio/production';
import { isVoiceTtsConfigured } from '../voice/tts';
import { isLocal } from './presence';

interface Work {
  progress: StudioProgress;
  abort: AbortController;
  done: Promise<void>;
}
const idSchema = z.uuid();
const paramsSchema = z.object({
  id: idSchema,
  view: ViewpointSchema,
  part: z.enum(['game', 'review']),
});

function ownerOf(req: FastifyRequest) {
  const raw = /(?:^|;\s*)howl_studio=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  return idSchema.safeParse(raw).data;
}
function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: 'NO_PRODUCTION', message: '找不到这部影片' });
}
async function available(request: StudioRequest, voice: boolean) {
  if (request.source.kind === 'demo') return true;
  if (process.env.HOWL_FAKE_AI === '1' || (request.source.voice && !voice)) return false;
  const cast = Object.values(request.source.cast);
  if (cast.includes('deepseek') && !aiModesResponse().modelAvailable) return false;
  const choices = cast.filter((item) => item !== 'deepseek');
  if (!choices.length) return true;
  const catalog = await localCatalog();
  return choices.every((c) =>
    catalog.some(
      (p) =>
        p.provider === c.provider &&
        p.options.some((o) => o.model === c.model && o.effort === c.effort),
    ),
  );
}

/** 独立本机片库。真人游戏的心跳、退出、重开都不会影响已明确发起的制作。 */
export function studioRoutes(
  app: FastifyInstance,
  store: MetaStore,
  voicePack: boolean,
  make: typeof produce = produce,
) {
  const jobs = new Map<string, Work>();
  const voice = () => voicePack && isVoiceTtsConfigured() && process.env.HOWL_FAKE_AI !== '1';
  app.addHook('onRequest', async (req, res) => {
    res.header('cache-control', 'private, no-store');
    if (!isLocal(req))
      return res.code(403).send({ error: 'LOCAL_ONLY', message: '请在本机打开影片工坊' });
  });
  app.addHook('preClose', async () => {
    for (const job of jobs.values()) job.abort.abort();
    await Promise.allSettled([...jobs.values()].map((j) => j.done));
  });
  app.get('/', async (req, res) => {
    let owner = ownerOf(req);
    if (!owner) {
      owner = randomUUID();
      res.header(
        'set-cookie',
        'howl_studio=' +
          owner +
          '; Path=/api/studio; HttpOnly; SameSite=Strict; Max-Age=31536000' +
          (req.protocol === 'https' ? '; Secure' : ''),
      );
    }
    const prefix = owner + '/';
    const keys = (await store.keys(prefix)).filter(
      (k) => idSchema.safeParse(k.slice(prefix.length)).success,
    );
    const productions = await Promise.all(
      keys.map(async (key) => {
        const live = jobs.get(key);
        if (live) return live.progress;
        const status = StudioProgressSchema.parse(await store.get(key));
        if (['game', 'review', 'dubbing'].includes(status.status)) {
          status.status = 'failed';
          status.stage = '上次制作被中断';
        }
        return status;
      }),
    );
    const ai = aiModesResponse();
    return StudioLibrarySchema.parse({
      productions: productions.sort((a, b) => b.created - a.created),
      deepseek: ai.modelAvailable ? ai.model : null,
      voice: voice(),
    });
  });

  async function run(key: string, request: StudioRequest, job: Work) {
    const { progress, abort } = job;
    const signal = abort.signal;
    const written: string[] = [];
    try {
      await store.set(key, progress);
      const film = await make(request, {
        progress,
        signal,
        saveAudio: async (id, audio) => {
          const file = key + '.' + id;
          await store.set(file, Buffer.from(audio).toString('base64'));
          written.push(file);
        },
      });
      signal.throwIfAborted();
      await store.set(key + '.film', film);
      progress.status = 'ready';
      progress.stage = progress.missing ? '已完成，部分台词仅有字幕' : '已完成';
    } catch {
      progress.stage = signal.aborted
        ? '已停止制作'
        : progress.stage + '未完成，请检查本机模型、登录或存储';
      progress.status = signal.aborted ? 'cancelled' : 'failed';
      await Promise.allSettled(written.map((file) => store.delete(file)));
    }
    await store.set(key, progress);
  }
  app.post('/', async (req, res) => {
    const owner = ownerOf(req);
    const result = StudioRequestSchema.safeParse(req.body);
    if (!owner || !result.success)
      return res.code(400).send({ error: 'INVALID_FILM', message: '请刷新片库并检查模型选择' });
    const request = result.data;
    const key = owner + '/' + request.id;
    const previous = await store.get<StudioProgress>(key);
    if (previous) return StudioProgressSchema.parse(jobs.get(key)?.progress ?? previous);
    if (
      request.source.kind === 'models' &&
      uniqueModels(Object.values(request.source.cast), aiModesResponse().model) !==
        CHARACTER_IDS.length
    )
      return res
        .code(400)
        .send({
          error: 'DUPLICATE_CAST',
          message: '新节目需要九款不同的模型，改变思考强度仍算同一款。',
        });
    if (!(await available(request, voice())))
      return res
        .code(400)
        .send({ error: 'UNAVAILABLE', message: '选择的模型或日语配音不可用，请刷新后重新选择' });
    // 检查可用性可能等待本机客户端，启动前在同一事件循环内再次检查并占位。
    const started = await store.get<StudioProgress>(key);
    const same = jobs.get(key)?.progress ?? started;
    if (same) return StudioProgressSchema.parse(same);
    if ([...jobs.keys()].some((k) => k.startsWith(owner + '/')))
      return res.code(409).send({ error: 'BUSY', message: '当前片库已有一部影片正在制作' });
    const job: Work = {
      progress: initialProgress(request),
      abort: new AbortController(),
      done: Promise.resolve(),
    };
    jobs.set(key, job);
    job.done = run(key, request, job)
      .catch(() => {
        app.log.error('影片写入失败');
      })
      .finally(() => {
        jobs.delete(key);
      });
    return res.code(202).send(StudioProgressSchema.parse(job.progress));
  });
  app.post('/:id/cancel', async (req, res) => {
    const owner = ownerOf(req);
    const id = z.object({ id: idSchema }).safeParse(req.params).data?.id;
    if (!owner || !id) return notFound(res);
    const key = owner + '/' + id;
    const job = jobs.get(key);
    if (job) {
      job.abort.abort();
      await job.done;
    }
    const status = await store.get<StudioProgress>(key);
    return status ? StudioProgressSchema.parse(status) : notFound(res);
  });
  app.get('/:id/:view/:part', async (req, res) => {
    const owner = ownerOf(req);
    const params = paramsSchema.safeParse(req.params);
    if (!owner || !params.success) return notFound(res);
    const { id, view, part } = params.data;
    const film = await store.get<Film>(owner + '/' + id + '.film');
    return film ? projectFilm(film, view, part) : notFound(res);
  });
  app.get('/:id/:view/:part/:clip', async (req, res) => {
    const owner = ownerOf(req);
    const params = paramsSchema.extend({ clip: idSchema }).safeParse(req.params);
    if (!owner || !params.success) return notFound(res);
    const { id, view, part, clip } = params.data;
    const key = owner + '/' + id;
    const film = await store.get<Film>(key + '.film');
    if (!film || !projectFilm(film, view, part).scenes.some((scene) => scene.audio === clip))
      return notFound(res);
    const data = await store.get<string>(key + '.' + clip);
    return data ? res.type('audio/mpeg').send(Buffer.from(data, 'base64')) : notFound(res);
  });
}
