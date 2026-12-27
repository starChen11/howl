import { DecisionBatch } from '../ai/decision-delivery';

/**
 * 跨对局状态的**唯一出口**（RFC-008 §2.4 / ARCH-7）。
 *
 * 接口是异步的，即使内存实现可以同步——将来换持久实现时不必改调用方签名。
 *
 * 返回**副本**：调用方改返回值不能影响存储里的那份。否则「存储」会变成一块人人可写的
 * 共享内存，而 `ARCH-9` 要求事件流是唯一权威。
 */
export interface MetaStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

// 同一存储的路由和游戏循环可持有不同的 GameRegistry。交付中的请求是进程内资源，
// 和事件记录分开管理，不经 get/set、存档、日志或用量接口传递。
const deliveries = new WeakMap<MetaStore, Map<string, DecisionBatch>>();

export function pendingBatch(
  store: MetaStore,
  gameId: string,
  version: number,
  phase: string,
  day: number,
) {
  let games = deliveries.get(store);
  if (!games) {
    games = new Map<string, DecisionBatch>();
    deliveries.set(store, games);
  }
  let batch = games.get(gameId);
  if (!batch?.matches(version, phase, day)) {
    batch?.close();
    batch = new DecisionBatch(version, phase, day);
    games.set(gameId, batch);
  }
  return batch;
}

/** 只查同局、同版本的交付进度，过时的读取不能替换正在交付的新批次。 */
export function decisionProgress(
  store: MetaStore,
  gameId: string,
  version: number,
  phase: string,
  day: number,
  seat: number,
) {
  const batch = deliveries.get(store)?.get(gameId);
  if (batch?.matches(version, phase, day)) return batch.progressFor(seat);
}

export function pendingReadyFault(
  store: MetaStore,
  gameId: string,
  version: number,
  day: number,
  seat: number,
) {
  const batch = deliveries.get(store)?.get(gameId);
  if (batch?.matches(version, 'NIGHT_WOLF_CHAT', day)) return batch.readyFault(seat);
}

export function pendingWolfReply(
  store: MetaStore,
  gameId: string,
  version: number,
  day: number,
  now: () => number,
) {
  return deliveries.get(store)?.get(gameId)?.pendingReply(version, day, now);
}

export function settleBatch(
  store: MetaStore,
  gameId: string,
  update?: (batch: DecisionBatch) => boolean,
) {
  const games = deliveries.get(store);
  const batch = games?.get(gameId);
  if (!batch || update?.(batch)) return;
  batch.close();
  games?.delete(gameId);
}

/** 写入可能已经生效但没有返回。仅在同一份记录确实可读时推进内存中的交付进度，原错误照常上抛。 */
export async function writeBatch<T>(
  store: MetaStore,
  key: string,
  record: T,
  gameId: string,
  advance: (batch: DecisionBatch) => boolean,
) {
  try {
    await store.set(key, record);
  } catch (error) {
    const saved = await store.get<T>(key).catch(() => undefined);
    if (saved !== undefined && JSON.stringify(saved) === JSON.stringify(record))
      settleBatch(store, gameId, advance);
    throw error;
  }
  settleBatch(store, gameId, advance);
}

/** v1 的内存实现。键空间前缀 `session:`。 */
export class InMemoryMetaStore implements MetaStore {
  private readonly data = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.data.get(key);
    return raw === undefined ? undefined : (structuredClone(JSON.parse(raw)) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(key, JSON.stringify(value));
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async keys(prefix: string): Promise<string[]> {
    return [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort();
  }
}
