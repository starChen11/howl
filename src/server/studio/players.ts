import { characterIdsBySeat } from '../../character-seats';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import type { StudioRequest } from '@shared/studio';
import { createLlmAgent, scriptedAgent, type Decider } from '../ai/agent';
import { loadLlmConfig, studioConfig, type LlmConfig } from '../llm/config';
import { aiModesResponse } from '../ai-mode';
import { uniqueModels } from '@shared/studio-cast';
import { CHARACTER_IDS } from '@shared/characters';
import { localCatalog, localConfig } from '../llm/local';
import { CHAT_CLOSE, CHAT_REPLY } from '../llm/prompts/studio';
import { recordMatch } from './match';

export interface ProductionControl {
  signal: AbortSignal;
  beforeRequest: () => void;
}

/** 复用同一局同一配置的本机运行时。运行时内部严格按席位开独立会话。 */
export function players(request: StudioRequest, seed: number, control: ProductionControl) {
  const configs = new Map<string, LlmConfig>();
  const characters = characterIdsBySeat(seed);
  const configFor = (seat: SeatId) => {
    if (request.source.kind !== 'models') throw new Error('离线演示没有模型');
    const selection = request.source.cast[characters[seat]];
    const key = JSON.stringify(selection);
    const cached = configs.get(key);
    if (cached) return cached;
    const base = selection === 'deepseek' ? loadLlmConfig(process.env) : localConfig(selection);
    const config = studioConfig(base, control);
    configs.set(key, config);
    return config;
  };
  return {
    configFor,
    async play(progress: (day: number, phase: string) => void) {
      let seq = 0;
      const agents = new Map<SeatId, Decider>();
      for (const seat of SEAT_IDS) {
        agents.set(
          seat,
          request.source.kind === 'demo'
            ? demoDecision
            : createLlmAgent({
                gameId: request.id,
                seq: () => seq,
                mode: request.mode,
                config: configFor(seat),
              }),
        );
      }
      return recordMatch({
        gameId: request.id,
        mode: request.mode,
        seed,
        signal: control.signal,
        decide: (input) => {
          const agent = agents.get(input.ctx.self.seat);
          if (!agent) throw new Error('未绑定演员');
          return agent(input);
        },
        onTurn: (day, phase, version) => {
          seq = version;
          progress(day, phase);
        },
      });
    },
    async close() {
      await Promise.all([...configs.values()].map((config) => config.local?.close()));
    },
  };
}

const demoDecision: Decider = async (input) => {
  const seat = input.ctx.self.seat;
  if (input.instruction === CHAT_CLOSE || input.instruction === CHAT_REPLY)
    return {
      action: { type: 'WOLF_READY', seat, ts: Date.now() },
      thought: { reason: '商量好了。' },
    };
  const result = await scriptedAgent(input);
  const reason = input.phase.startsWith('NIGHT_')
    ? '得先想想明天的局面。'
    : input.phase.includes('VOTE')
      ? '这票就照自己的判断来。'
      : '先听听大家怎么说，再看看谁改了口。';
  return { ...result, thought: { reason } };
};

/** 剧场及本机制作命令共用阵容和可用性检查。 */
export async function checkCast(request: StudioRequest, voice: boolean) {
  if (
    request.source.kind === 'models' &&
    uniqueModels(Object.values(request.source.cast), aiModesResponse().model) !==
      CHARACTER_IDS.length
  )
    return {
      error: 'DUPLICATE_CAST',
      message: '新节目需要九款不同的模型，改变思考强度仍算同一款。',
    };
  if (!(await available(request, voice)))
    return { error: 'UNAVAILABLE', message: '选择的模型或日语配音不可用，请刷新后重新选择' };
  return null;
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
