import { FAMILY_IDS } from '@shared/studio-families';
import { resolve } from 'node:path';

// 只提供已审过的九套本机立绘，不开放 reports 内的其他素材、试音或制作资料。
const names = new Set(
  FAMILY_IDS.flatMap((id) =>
    ['', '-avatar', '-confident', '-sad', '-smirk'].map((suffix) => id + suffix + '.png'),
  ),
);
export function familyArtPath(file: string) {
  if (names.has(file)) return resolve('reports/productions/half-vote/art', file);
}
