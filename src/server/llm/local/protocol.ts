import type { Task } from '../prompts/local';
export interface TaskInput {
  seat: number;
  system: string;
  data: string[];
  task: Task;
  signal: AbortSignal;
  delta?: (part: string) => void;
}
export interface Result {
  content: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    prompt_tokens_details: { cached_tokens: number };
  };
}
export function result(content: string, input = 0, output = 0, cached = 0): Result {
  return {
    content,
    usage: {
      prompt_tokens: input,
      completion_tokens: output,
      prompt_tokens_details: { cached_tokens: cached },
    },
  };
}
export interface LocalRuntime {
  run(input: TaskInput): Promise<Result>;
  close(): Promise<void>;
}
export function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void pending.catch(() => {});
    return Promise.reject(new Error('已取消'));
  }
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new Error('已取消'));
    signal.addEventListener('abort', cancel, { once: true });
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}
