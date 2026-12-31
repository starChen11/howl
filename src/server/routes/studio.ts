import { readFile } from 'node:fs/promises';
import { familyArtPath } from '../studio/family-art';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import {
  DubRequestSchema,
  StudioLibrarySchema,
  StudioProgressSchema,
  StudioRequestSchema,
  ViewpointSchema,
  type StudioProgress,
} from '@shared/studio';
import { aiModesResponse } from '../ai-mode';
import { LlmError } from '../llm/client';
import { compatibleCatalog } from '../llm/compatible';
import { readHistory } from '../studio/memory';
import { checkCast } from '../studio/players';
import type { MetaStore } from '../store/meta-store';
import { projectFilm, type Film } from '../studio/film';
import { countMaterial, DubbingShelf } from '../studio/dubbing';
import { dub, initialProgress, produce, type Job, type Material } from '../studio/production';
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

/** 独立本机片库。真人游戏的心跳、退出、重开都不会影响已明确发起的制作。 */
export function studioRoutes(
  app: FastifyInstance,
  store: MetaStore,
  voicePack: boolean,
  make: typeof produce = produce,
) {
  const jobs = new Map<string, Work>();
  const shelf = new DubbingShelf();
  const voice = () => voicePack && isVoiceTtsConfigured() && process.env.HOWL_FAKE_AI !== '1';
  app.addHook('onRequest', async (req, res) => {
    res.header('cache-control', 'private, no-store');
    if (!isLocal(req))
      return res.code(403).send({ error: 'LOCAL_ONLY', message: '请在本机打开影片工坊' });
  });
  app.addHook('preClose', async () => {
    for (const job of jobs.values()) job.abort.abort();
    await Promise.allSettled([...jobs.values()].map((j) => j.done));
    shelf.close();
  });
  // 服务重启后，只要有已提交的素材就允许播放。日语稿仅存内存，不能从进度记录重新合成。
  async function savedStatus(key: string, status: StudioProgress) {
    const saved = await store.get<Film>(key + '.film');
    if (!saved) return false;
    countMaterial(status, saved);
    status.status = 'ready';
    status.stage =
      saved.shots.some((s) => s.scene.kind === 'acceptance') || status.recordings
        ? '配音中断，已保留影片和成功录音'
        : saved.shots.some((s) => s.scene.kind === 'verdict')
          ? '比赛和复盘已保存，MVP 评选未完成'
          : '比赛已保存，复盘未完成';
    return true;
  }
  app.get<{ Params: { file: string } }>('/art/:file', async (req, res) => {
    const file = familyArtPath(req.params.file);
    if (!file) return notFound(res);
    const image = await readFile(file).catch(() => undefined);
    if (!image) return notFound(res);
    return res.header('cache-control', 'private, max-age=3600').type('image/png').send(image);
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
        if (live)
          return live.progress.status === 'ready'
            ? { ...live.progress, status: 'dubbing', stage: '正在保存影片' }
            : live.progress;
        const status = StudioProgressSchema.parse(await store.get(key));
        if (
          ['game', 'review', 'dubbing'].includes(status.status) &&
          !(await savedStatus(key, status))
        ) {
          status.status = 'failed';
          status.stage = '上次制作被中断';
        }
        const offer = shelf.offer(key);
        return offer ? { ...status, offer } : status;
      }),
    );
    const ai = aiModesResponse();
    return StudioLibrarySchema.parse({
      productions: productions.sort((a, b) => b.created - a.created),
      deepseek: ai.modelAvailable ? ai.model : null,
      openai: compatibleCatalog().published,
      voice: voice(),
    });
  });

  async function run(key: string, work: Work, record: (control: Job) => Promise<Film>) {
    const { progress, abort } = work;
    const { signal } = abort;
    const file = key + '.film';
    const unlinked = new Set<string>();
    let material: Material | undefined;
    try {
      await store.set(key, progress);
      const film = await record({
        progress,
        signal,
        saveGame: async (game) => {
          await store.set(file, game);
          await store.set(key, progress);
        },
        prepare: async (data) => {
          await store.set(file, data.film);
          material = data;
          progress.status = 'dubbing';
          progress.stage = '准备日语配音';
          await store.set(key, progress);
        },
        saveAudio: async (id, audio) => {
          const path = key + '.' + id;
          await store.set(path, Buffer.from(audio).toString('base64'));
          unlinked.add(path);
        },
        linked: async () => {
          if (!material) throw new Error('请先保存字幕素材');
          await store.set(file, material.film);
          unlinked.clear();
        },
      });
      signal.throwIfAborted();
      await store.set(file, film);
      countMaterial(progress, film);
      progress.status = 'ready';
      progress.stage = progress.missing
        ? progress.recordings
          ? '已保存，部分台词仅有字幕'
          : '字幕版已保存'
        : '已完成';
    } catch (error) {
      const failure = error instanceof LlmError ? error.code : undefined;
      if (!(await savedStatus(key, progress))) {
        progress.stage = signal.aborted
          ? '已停止制作'
          : progress.stage +
            (failure === 'MODEL_MISMATCH'
              ? '中止，返回型号与所选型号不符'
              : failure
                ? '未完成，模型调用失败'
                : '未完成，请检查模型、登录或存储');
        progress.status = signal.aborted ? 'cancelled' : 'failed';
      }
      await Promise.allSettled([...unlinked].map((path) => store.delete(path)));
    }
    await store.set(key, progress);
    if (material && progress.status === 'ready' && progress.missing) shelf.keep(key, material);
  }
  function launch(key: string, progress: StudioProgress, record: (job: Job) => Promise<Film>) {
    const job: Work = { progress, abort: new AbortController(), done: Promise.resolve() };
    jobs.set(key, job);
    job.done = run(key, job, record)
      .catch(() => {
        app.log.error('影片写入失败');
      })
      .finally(() => {
        jobs.delete(key);
      });
    return StudioProgressSchema.parse(progress);
  }
  const busy = (owner: string) => [...jobs.keys()].some((k) => k.startsWith(owner + '/'));
  app.post('/', async (req, res) => {
    const owner = ownerOf(req);
    const result = StudioRequestSchema.safeParse(req.body);
    if (!owner || !result.success)
      return res.code(400).send({ error: 'INVALID_FILM', message: '请刷新片库并检查模型选择' });
    const request = result.data;
    const key = owner + '/' + request.id;
    const previous = await store.get<StudioProgress>(key);
    if (previous) return StudioProgressSchema.parse(jobs.get(key)?.progress ?? previous);
    const invalid = await checkCast(request, voice());
    if (invalid) return res.code(400).send(invalid);
    // 检查可用性可能等待本机客户端，启动前在同一事件循环内再次检查并占位。
    const started = await store.get<StudioProgress>(key);
    const same = jobs.get(key)?.progress ?? started;
    if (same) return StudioProgressSchema.parse(same);
    if (busy(owner))
      return res.code(409).send({ error: 'BUSY', message: '当前片库已有一部影片正在制作' });
    return res.code(202).send(
      launch(key, initialProgress(request), async (control) => {
        const history =
          request.source.kind === 'models' ? await readHistory(store, owner + '/') : [];
        return make(request, { ...control, history });
      }),
    );
  });
  app.post('/:id/dub', async (req, res) => {
    const owner = ownerOf(req),
      id = z.object({ id: idSchema }).safeParse(req.params).data?.id;
    if (!owner || !id) return notFound(res);
    const body = DubRequestSchema.safeParse(req.body);
    if (!body.success)
      return res.code(400).send({ error: 'INVALID_DUB', message: '请在片库选择配音范围' });
    const key = owner + '/' + id;
    const status = await store.get<StudioProgress>(key);
    if (!status) return notFound(res);
    if (busy(owner))
      return res.code(409).send({ error: 'BUSY', message: '片库正在制作，请稍后再试' });
    if (!voice()) return res.code(409).send({ error: 'UNAVAILABLE', message: '日语配音暂不可用' });
    // 一次性领取。相同按钮被双击或请求重发时，不能重复消耗额度。
    const pending = status.status === 'ready' && status.voiced && shelf.take(key, body.data);
    if (!pending)
      return res.code(409).send({
        error: 'EXPIRED',
        message: '配音清单已更新或过期，请刷新片库。已保存的影片仍可观看。',
      });
    const { material, selected } = pending;
    const progress: StudioProgress = {
      ...status,
      status: 'dubbing',
      stage: '准备日语配音',
      total: selected.length,
      recordings: 0,
      missing: 0,
    };
    return res.code(202).send(
      launch(key, progress, async (control) => {
        await control.prepare?.(material);
        await dub(selected, material.seed, control);
        return material.film;
      }),
    );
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
