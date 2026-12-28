import { z } from 'zod';
import { EffortSchema, type LocalSelection } from '@shared/local-ai';
import { formats, seatRules, taskRules } from '../prompts/local';
import { AgentProcess, type Packet } from './process';
import { abortable, result, type TaskInput, type Result, type LocalRuntime } from './protocol';

const catalog = z.object({
  data: z.array(
    z.object({
      model: z.string(),
      isDefault: z.boolean().optional(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
    }),
  ),
});
const thread = z.object({
  model: z.string(),
  modelProvider: z.literal('openai'),
  isolatedDynamicTools: z.literal(true),
  thread: z.object({ id: z.string(), ephemeral: z.literal(true) }),
});
const notification = z.object({
  threadId: z.string(),
  turnId: z.string().optional(),
  turn: z.object({ id: z.string(), status: z.string() }).optional(),
  item: z.object({ type: z.string(), text: z.string().optional() }).optional(),
  delta: z.string().optional(),
  tokenUsage: z
    .object({
      last: z.object({
        inputTokens: z.number(),
        outputTokens: z.number(),
        cachedInputTokens: z.number(),
      }),
    })
    .optional(),
});

export class CodexServer {
  private seq = 0;
  private pending = new Map<number, (p: Packet) => void>();
  private listening = new Map<
    string,
    (method: string, p: z.infer<typeof notification> | null) => void
  >();
  private constructor(private proc: AgentProcess) {
    proc.onExit = () => {
      for (const done of this.pending.values()) done({ error: true });
      for (const done of this.listening.values()) done('exit', null);
    };
    proc.onMessage = (p) => {
      if (typeof p.method === 'string' && p.id != null) {
        if (!proc.stopped) proc.send({ id: p.id, error: { code: -32601, message: 'Denied' } });
      } else if (typeof p.id === 'number') this.pending.get(p.id)?.(p);
      else if (typeof p.method === 'string') {
        const n = notification.safeParse(p.params);
        if (n.success) this.listening.get(n.data.threadId)?.(p.method, n.data);
      }
    };
  }
  static async start() {
    const server = new CodexServer(
      await AgentProcess.open('codex', ['app-server', '--listen', 'stdio://']),
    );
    try {
      await server.rpc('initialize', {
        clientInfo: { name: 'howl', version: '1.0.0' },
        capabilities: { experimentalApi: true },
      });
      server.proc.send({ method: 'initialized' });
      const auth = z
        .object({ account: z.object({ type: z.literal('chatgpt') }) })
        .safeParse(await server.rpc('account/read', { refreshToken: false }));
      if (!auth.success) throw new Error('请先登录官方 Codex');
      return server;
    } catch (error) {
      await server.close();
      throw error;
    }
  }
  get stopped() {
    return this.proc.stopped;
  }
  close() {
    return this.proc.close();
  }
  private rpc(method: string, params: Packet = {}) {
    return new Promise<unknown>((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => this.pending.get(id)?.({ error: true }), 12000);
      this.pending.set(id, (p) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (p.error) reject(new Error('Codex 会话不可用'));
        else resolve(p.result);
      });
      try {
        this.proc.send({ id, method, params });
      } catch {
        this.pending.get(id)?.({ error: true });
      }
    });
  }
  async models(): Promise<LocalSelection[]> {
    const list = catalog
      .parse(await this.rpc('model/list'))
      .data.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return list.flatMap(({ model, supportedReasoningEfforts: levels }) =>
      levels.flatMap((l) => {
        const e = EffortSchema.safeParse(l.reasoningEffort);
        return e.success && /^gpt-[a-z0-9.-]+$/i.test(model)
          ? [{ provider: 'codex' as const, model, effort: e.data }]
          : [];
      }),
    );
  }
  async open(model: string) {
    const r = thread.parse(
      await this.rpc('thread/start', {
        model,
        ephemeral: true,
        environments: [],
        isolatedDynamicTools: true,
        dynamicTools: [],
        baseInstructions: seatRules,
        developerInstructions: seatRules,
        cwd: this.proc.cwd,
        sandbox: 'read-only',
        approvalPolicy: 'never',
      }),
    );
    if (r.model !== model) throw new Error('Codex 模型不匹配');
    return r.thread.id;
  }
  async turn(threadId: string, choice: LocalSelection, input: TaskInput): Promise<Result> {
    const { signal, task, system, data } = input;
    signal.throwIfAborted();
    if (this.listening.has(threadId)) throw new Error('席位正在行动');
    let turnId: string | undefined;
    const out = result('');
    try {
      return await abortable(
        new Promise<Result>((resolve, reject) => {
          this.listening.set(threadId, (method, p) => {
            if (!p) {
              reject(new Error('Codex 已退出'));
              return;
            }
            if (method === 'turn/started') turnId = p.turn?.id;
            if (turnId && (p.turnId ?? p.turn?.id ?? turnId) !== turnId) return;
            if (
              method === 'item/started' &&
              /command|tool|fileChange|webSearch|collab/i.test(p.item?.type ?? '')
            )
              reject(new Error('禁止使用工具'));
            if (method === 'item/agentMessage/delta' && p.delta) input.delta?.(p.delta);
            if (method === 'item/completed' && p.item?.type === 'agentMessage')
              out.content = p.item.text ?? '';
            if (method === 'thread/tokenUsage/updated' && p.tokenUsage) {
              const u = p.tokenUsage.last;
              out.usage = result('', u.inputTokens, u.outputTokens, u.cachedInputTokens).usage;
            }
            if (method === 'turn/completed') {
              if (p.turn?.status === 'completed' && out.content) resolve(out);
              else reject(new Error('Codex 未完成'));
            }
          });
          void this.rpc('turn/start', {
            threadId,
            effort: choice.effort,
            input: [system + '\n' + taskRules[task], ...data].map((text) => ({
              type: 'text',
              text,
              text_elements: [],
            })),
            outputSchema: formats[task],
          })
            .then((r) => {
              turnId = z.object({ turn: z.object({ id: z.string() }) }).parse(r).turn.id;
              if (signal.aborted) this.interrupt(threadId, turnId);
            })
            .catch(reject);
        }),
        signal,
      );
    } catch (error) {
      if (turnId) this.interrupt(threadId, turnId);
      throw error;
    } finally {
      this.listening.delete(threadId);
    }
  }
  private interrupt(threadId: string, turnId: string) {
    void this.rpc('turn/interrupt', { threadId, turnId }).catch(() => {});
  }
  release(threadId: string) {
    void this.rpc('thread/unsubscribe', { threadId }).catch(() => {});
  }
}

export class CodexGame implements LocalRuntime {
  private server: Promise<CodexServer> | undefined;
  private seats = new Map<number, Promise<string>>();
  private closed = false;
  constructor(private choice: LocalSelection) {}
  async run(input: TaskInput) {
    input.signal.throwIfAborted();
    if (this.closed) throw new Error('对局已结束');
    const active = (this.server ??= CodexServer.start());
    let server: CodexServer;
    try {
      server = await abortable(active, input.signal);
    } catch (e) {
      if (!input.signal.aborted && this.server === active) this.server = undefined;
      throw e;
    }
    if (server.stopped) {
      if (this.server === active) {
        this.server = undefined;
        this.seats.clear();
      }
      throw new Error('Codex 已关闭');
    }
    if (this.closed || this.server !== active) throw new Error('会话已失效');
    const thread = this.seats.get(input.seat) ?? server.open(this.choice.model);
    this.seats.set(input.seat, thread);
    try {
      const id = await abortable(thread, input.signal);
      return await server.turn(id, this.choice, input);
    } catch (e) {
      if (this.seats.get(input.seat) === thread) this.seats.delete(input.seat);
      void thread.then((id) => server.release(id)).catch(() => {});
      throw e;
    }
  }
  async close() {
    this.closed = true;
    this.seats.clear();
    await this.server?.then((s) => s.close()).catch(() => {});
  }
}
