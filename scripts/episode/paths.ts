import { existsSync } from 'node:fs';

/** 只接受明确导出的节目素材，永不搜索其他片库。 */
export function episodePaths(
  number = process.argv.find((s) => s.startsWith('--episode='))?.slice(10) ?? '01',
  project = process.argv.find((s) => s.startsWith('--project='))?.slice(10),
) {
  if (!/^(?:0[1-9]|[1-9][0-9]+)$/.test(number)) throw new Error('请提供集号，例如 --episode=02');
  if (project !== undefined && !/^[a-z0-9][a-z0-9-]{0,58}$/.test(project))
    throw new Error('项目名只能用小写字母、数字及连字符');
  const root = project ? 'reports/productions/' + project + '/' : 'reports/';
  const dest = root + 'episode-' + number + '/';
  const check = root + 'episode-' + number + '-check/';
  const pilot = !project && number === '01' ? 'reports/ai-theatre-5650a19/' : undefined;
  const assets = pilot ? 'reports/ai-theatre-5650a19-materials/' : check;
  const source = pilot ? assets + 'rule-edition-final/' : check;
  const awarded = check + 'awarded-film.json';
  const filmPath = !project && existsSync(awarded) ? awarded : source + 'film.json';
  return { number, project, root, dest, check, pilot, assets, source, filmPath };
}
