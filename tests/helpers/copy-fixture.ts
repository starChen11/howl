import { copyFileSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Windows 上 Node 22 的 cpSync 在中文路径下会异常退出。只复制普通文件与目录。 */
export function copyFixture(source: string, target: string): void {
  const stat = lstatSync(source);
  if (stat.isFile()) {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    return;
  }
  if (!stat.isDirectory()) throw new Error(`不支持的测试夹具类型：${source}`);
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(source)) {
    copyFixture(join(source, name), join(target, name));
  }
}
