import { z } from 'zod';
import { EffortSchema, type LocalSelection } from '@shared/local-ai';
import { formats, seatRules, taskRules, type Task } from '../prompts/local';
import { AgentProcess, inspectAgy } from './process';
import { abortable, result, type TaskInput, type Result, type LocalRuntime } from './protocol';

export async function agyModels(): Promise<LocalSelection[]> {
  if (!/Signed in as/i.test(await inspectAgy(['login', '--status'])))
    throw new Error('请先登录官方 agy');
  const raw = await inspectAgy(['--no-server', 'models']);
  const options: LocalSelection[] = [];
  for (const match of raw.matchAll(/^(gemini-[\w.-]+-(low|medium|high|xhigh))\s/gm)) {
    const model = match[1];
    if (model) options.push({ provider: 'agy', model, effort: EffortSchema.parse(match[2]) });
  }
  return options.sort(
    (a, b) => Number(b.model === 'gemini-4-carbon-low') - Number(a.model === 'gemini-4-carbon-low'),
  );
}
const settings = {
  toolPermission: 'strict',
  useG1Credits: false,
  permissions: { deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)'] },
};
const event = z.object({
  event: z.string(),
  init: z.object({ permission_mode: z.string(), model: z.string().optional() }).optional(),
  step_update: z.object({ step_type: z.string() }).optional(),
  result: z
    .object({
      status: z.string(),
      response: z.string().optional(),
      structured_output: z.unknown(),
      usage: z
        .object({
          input_tokens: z.number().optional(),
          output_tokens: z.number().optional(),
          cache_read_tokens: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
});
async function open(choice: LocalSelection, task: Task) {
  const proc = await AgentProcess.open('agy', [
    '--no-server',
    '--disable-slash-commands',
    '--settings',
    JSON.stringify(settings),
    '--model',
    choice.model,
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--json-schema',
    JSON.stringify(formats[task]),
  ]);
  let initialized = false;
  // stream-json 的 usage 是本进程从第一轮起的累计值，命中缓存的输入单列。
  let previous = { input: 0, output: 0, cached: 0 };
  let done: ((value: Result | null) => void) | undefined;
  proc.onExit = () => done?.(null);
  proc.onMessage = (packet) => {
    const parsed = event.safeParse(packet);
    if (!parsed.success) return;
    const e = parsed.data;
    if (e.event === 'init') {
      initialized =
        e.init?.permission_mode === 'strict' && (!e.init.model || e.init.model === choice.model);
      if (!initialized) done?.(null);
    }
    if (
      e.event === 'error' ||
      /command|write_to_file|view_file|mcp_tool|tool_call|read_url/.test(
        e.step_update?.step_type ?? '',
      )
    )
      done?.(null);
    if (e.event === 'result') {
      const r = e.result;
      if (!initialized || r?.status !== 'SUCCESS') {
        done?.(null);
        return;
      }
      const u = r.usage;
      const current = {
        input: u?.input_tokens ?? previous.input,
        output: u?.output_tokens ?? previous.output,
        cached: u?.cache_read_tokens ?? previous.cached,
      };
      const cached = Math.max(0, current.cached - previous.cached);
      done?.(
        result(
          r.structured_output ? JSON.stringify(r.structured_output) : (r.response ?? ''),
          Math.max(0, current.input - previous.input) + cached,
          Math.max(0, current.output - previous.output),
          cached,
        ),
      );
      previous = current;
    }
  };
  return {
    proc,
    task,
    async turn(input: TaskInput) {
      input.signal.throwIfAborted();
      if (done) throw new Error('席位正在行动');
      try {
        return await abortable(
          new Promise<Result>((resolve, reject) => {
            done = (value) => (value ? resolve(value) : reject(new Error('agy 未能完成回合')));
            // 固定的角色要求和本回合数据分块。只收 result，途中草稿和工具消息不对外展示。
            const parts = [seatRules + '\n' + input.system + '\n' + taskRules[task], ...input.data];
            proc.send({
              event: 'user',
              message: { content: parts.map((text) => ({ type: 'text', text })) },
            });
          }),
          input.signal,
        );
      } finally {
        done = undefined;
      }
    },
  };
}

export class AgyGame implements LocalRuntime {
  private seats = new Map<number, ReturnType<typeof open>>();
  private closed = false;
  constructor(private choice: LocalSelection) {}
  async run(input: TaskInput) {
    input.signal.throwIfAborted();
    if (this.closed) throw new Error('对局已结束');
    // agy 的输出格式在进程启动时固定。自动局进入提问、答辩或投票时更换格式。
    const prior = this.seats.get(input.seat);
    if (prior) {
      const seat = await abortable(prior, input.signal);
      if (seat.task !== input.task) {
        await seat.proc.close();
        this.seats.delete(input.seat);
      }
    }
    input.signal.throwIfAborted();
    if (this.closed) throw new Error('对局已结束');
    const active = this.seats.get(input.seat) ?? open(this.choice, input.task);
    this.seats.set(input.seat, active);
    try {
      const seat = await abortable(active, input.signal);
      return await seat.turn(input);
    } catch (e) {
      // 先发起关闭再移除。整局同时退出时，close() 也会等待同一个关闭承诺。
      const retiring = active.then((s) => s.proc.close()).catch(() => {});
      this.retiring.add(retiring);
      if (this.seats.get(input.seat) === active) this.seats.delete(input.seat);
      void retiring.finally(() => this.retiring.delete(retiring));
      throw e;
    }
  }
  private retiring = new Set<Promise<void>>();
  async close() {
    this.closed = true;
    const closing = Array.from(this.seats.values(), (p) => p.then((s) => s.proc.close()));
    this.seats.clear();
    await Promise.allSettled([...closing, ...this.retiring]);
  }
}
