import { afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '@server/app';
import { localConfig } from '@server/llm/local';
import { AgentProcess, type Packet } from '@server/llm/local/process';
import type { TaskInput } from '@server/llm/local/protocol';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('远端、非本机 Host 和跨来源请求不能列出或选用本机账号', async () => {
  vi.stubEnv('HOWL_FAKE_AI', '0');
  const app = buildApp();
  const launch = vi.spyOn(AgentProcess, 'open').mockRejectedValue(new Error('不应启动'));
  try {
    for (const request of [
      { remoteAddress: '192.0.2.10', headers: { host: 'localhost' } },
      { remoteAddress: '127.0.0.1', headers: { host: 'example.invalid' } },
      {
        remoteAddress: '127.0.0.1',
        headers: { host: 'localhost', origin: 'https://example.invalid' },
      },
    ]) {
      const list = await app.inject({ ...request, method: 'GET', url: '/api/local-models' });
      expect(list.json()).toEqual([]);
      const game = await app.inject({
        ...request,
        method: 'POST',
        url: '/api/games',
        payload: {
          mode: 'slaughter-side',
          aiMode: 'model',
          local: { provider: 'codex', model: 'gpt-test', effort: 'low' },
        },
      });
      expect(game.statusCode).toBe(400);
    }
    expect(launch).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
const input = (seat: number, signal = new AbortController().signal): TaskInput => ({
  seat,
  signal,
  system: '角色规则',
  data: ['仅本席可见的信息' + seat],
  task: 'decision',
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fakeProcess(handle: (packet: Packet) => void) {
  const proc = {
    cwd: 'isolated',
    stopped: false,
    send: vi.fn(handle),
    onMessage: (() => {}) as (packet: Packet) => void,
    close: vi.fn(async () => {}),
  };
  return proc;
}

it('Codex 每局只启动一个服务，每席复用自己的临时线程，新局不复用旧线程', async () => {
  const threads: string[] = [],
    opened: Packet[] = [];
  const processes: ReturnType<typeof fakeProcess>[] = [];
  const launch = vi.spyOn(AgentProcess, 'open').mockImplementation(async () => {
    const proc = fakeProcess((p) => {
      const params = p.params as Packet;
      const reply = (result: Packet) => proc.onMessage({ id: p.id, result });
      if (p.method === 'initialize') reply({});
      if (p.method === 'account/read') reply({ account: { type: 'chatgpt' } });
      if (p.method === 'thread/start') {
        opened.push(params);
        reply({
          model: params.model,
          modelProvider: 'openai',
          isolatedDynamicTools: true,
          thread: { ephemeral: true, id: 't' + opened.length },
        });
      }
      if (p.method === 'turn/start') {
        const threadId = String(params.threadId);
        threads.push(threadId);
        const turn = { id: 'reply' + threads.length, status: 'completed' };
        reply({ turn });
        proc.onMessage({
          method: 'item/completed',
          params: { threadId, turnId: turn.id, item: { type: 'agentMessage', text: threadId } },
        });
        proc.onMessage({ method: 'turn/completed', params: { threadId, turn } });
      }
    });
    processes.push(proc);
    return proc as unknown as AgentProcess;
  });
  const game = () => localConfig({ provider: 'codex', model: 'gpt-test', effort: 'low' }).local;
  const a = game();
  const pair = await Promise.all([a.run(input(2)), a.run(input(3))]);
  expect(pair.map((p) => p.content)).toEqual(['t1', 't2']);
  expect((await a.run(input(2))).content).toBe('t1');
  expect(launch).toHaveBeenCalledOnce();
  await a.close();
  await expect(a.run(input(2))).rejects.toThrow();
  const b = game();
  expect((await b.run(input(2))).content).toBe('t3');
  await b.close();
  expect(threads).toEqual(['t1', 't2', 't1', 't3']);
  expect(launch).toHaveBeenCalledTimes(2);
  for (const t of opened)
    expect(t).toMatchObject({
      ephemeral: true,
      dynamicTools: [],
      isolatedDynamicTools: true,
      environments: [],
      approvalPolicy: 'never',
      sandbox: 'read-only',
    });
  for (const p of processes) expect(p.close).toHaveBeenCalledOnce();
});

it('agy 每席只启动一个进程，累计用量只记增量，退出等待所有在途进程回收', async () => {
  const processes: ReturnType<typeof fakeProcess>[] = [];
  const started = deferred();
  const closing = deferred();
  const launch = vi.spyOn(AgentProcess, 'open').mockImplementation(async () => {
    let turns = 0;
    const proc = fakeProcess(() => {
      if (++turns === 1)
        proc.onMessage({
          event: 'init',
          init: { permission_mode: 'strict', model: 'gemini-test-low' },
        });
      if (turns === 3) {
        started.resolve();
        return;
      }
      proc.onMessage({
        event: 'result',
        result: {
          status: 'SUCCESS',
          structured_output: { action: 'vote', target: 1 },
          usage: {
            input_tokens: 10 * turns,
            output_tokens: turns,
            cache_read_tokens: 5 * (turns - 1),
          },
        },
      });
    });
    if (!processes.length) proc.close.mockImplementation(() => closing.promise);
    processes.push(proc);
    return proc as unknown as AgentProcess;
  });
  const a = localConfig({ provider: 'agy', model: 'gemini-test-low', effort: 'low' }).local;
  await a.run(input(2));
  await a.run(input(3));
  const reply = await a.run(input(2));
  expect(reply.usage).toMatchObject({
    prompt_tokens: 15,
    completion_tokens: 1,
    prompt_tokens_details: { cached_tokens: 5 },
  });
  expect(launch).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(processes[0]?.send.mock.calls)).not.toContain('仅本席可见的信息3');
  expect(JSON.stringify(processes[1]?.send.mock.calls)).not.toContain('仅本席可见的信息2');
  const controller = new AbortController();
  const pending = a.run(input(2, controller.signal));
  await started.promise;
  controller.abort();
  await expect(pending).rejects.toThrow();
  const finished = vi.fn();
  const stopped = a.close().then(finished);
  await vi.waitFor(() => expect(processes[1]?.close).toHaveBeenCalledOnce());
  expect(finished).not.toHaveBeenCalled();
  closing.resolve();
  await stopped;
  expect(processes[0]?.close).toHaveBeenCalledOnce();
  expect(finished).toHaveBeenCalledOnce();
  await expect(a.run(input(4))).rejects.toThrow();
  expect(launch).toHaveBeenCalledTimes(2);
});
