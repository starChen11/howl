import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MetaStore } from '../../src/server/store/meta-store';
import { readHistory } from '../../src/server/studio/memory';

/** 只把指定项目更早的集数映射为只读片库。永不枚举其它项目或读取录制日志。 */
export function episodeHistory(root: string, number: string) {
  const archive: Pick<MetaStore, 'get' | 'keys'> = {
    async keys() {
      const entries = await readdir(root, { withFileTypes: true });
      return entries.flatMap((item) => {
        const n = /^episode-(0[1-9]|[1-9][0-9]+)-check$/.exec(item.name)?.[1];
        return item.isDirectory() && n && Number(n) < Number(number) ? [n] : [];
      });
    },
    async get<T>(key: string) {
      const match = /^(0[1-9]|[1-9][0-9]+)(\.film)?$/.exec(key);
      if (!match || Number(match[1]) >= Number(number)) throw new Error('无效的往期集号');
      const path = join(
        root,
        'episode-' + match[1] + '-check',
        match[2] ? 'film.json' : 'progress.json',
      );
      try {
        return JSON.parse(await readFile(path, 'utf8')) as T;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
    },
  };
  return readHistory(archive, '');
}
