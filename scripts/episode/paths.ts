/** 只接受明确导出的节目素材，永不搜索其他片库。 */
export function episodePaths(
  number = process.argv.find((s) => s.startsWith('--episode='))?.slice(10) ?? '01',
) {
  if (!/^(?:0[1-9]|[1-9][0-9]+)$/.test(number)) throw new Error('请提供集号，例如 --episode=02');
  const dest = 'reports/episode-' + number + '/';
  const check = 'reports/episode-' + number + '-check/';
  const pilot = number === '01' ? 'reports/ai-theatre-5650a19/' : undefined;
  const assets = pilot ? 'reports/ai-theatre-5650a19-materials/' : check;
  const source = pilot ? assets + 'rule-edition-final/' : check;
  return { number, dest, check, pilot, assets, source };
}
