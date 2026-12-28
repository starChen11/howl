import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MetaStore } from './meta-store';

/** 每个本机浏览器一份片库。目录在开发服务器根目录之外，静态文件服务无法直接读取。 */
export class StudioStore implements MetaStore {
  constructor(private readonly root = join(homedir(), '.howl', 'studio')) {}
  private path(key: string) {
    if (!/^[a-f0-9-]{36}\/(?:[a-f0-9-]{36}(?:\.(?:film|[a-f0-9-]{36}))?)?$/.test(key))
      throw new Error('无效的影片索引');
    return join(this.root, key);
  }
  async get<T>(key: string): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.path(key), 'utf8')) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw e;
    }
  }
  async set<T>(key: string, value: T) {
    const dest = this.path(key);
    await mkdir(this.path(key.slice(0, 37)), { recursive: true, mode: 0o700 });
    const tmp = dest + '.' + randomUUID() + '.tmp';
    await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
    await rename(tmp, dest);
  }
  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }
  async keys(prefix: string) {
    const dir = prefix.slice(0, 37);
    try {
      const names = await readdir(this.path(dir));
      return names
        .filter((name) => !name.endsWith('.tmp'))
        .map((name) => dir + name)
        .filter((name) => name.startsWith(prefix))
        .sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }
}
