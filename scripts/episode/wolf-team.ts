import { randomInt } from 'node:crypto';
import { DECK, dealRoles } from '../../src/engine/deal';
import { characterIdsBySeat } from '../../src/character-seats';
import { SEAT_IDS } from '../../src/shared/domain';
import type { StudioRequest } from '../../src/shared/studio';
import { FAMILIES, FAMILY_IDS, familyMap } from '../../src/shared/studio-families';

/** 主题局只在本机开局前约束狼队。返回普通种子，不把名单放进请求、提示或公开选角单。 */
export function wolfTeamSeed(request: StudioRequest, names: string): number {
  const { source } = request;
  const families = familyMap(source);
  if (!families || source.kind !== 'models' || source.voice || source.previewFirst)
    throw Error('指定狼队仅适用于九家中文自定义接口字幕录制');
  const team = names.split(',').map((name) => {
    const key = name.trim().toLowerCase();
    return FAMILY_IDS.find((id) => id === key || FAMILIES[id].name.toLowerCase() === key);
  });
  const count = DECK.filter((r) => r === 'wolf').length;
  if (team.length !== count || team.includes(undefined) || new Set(team).size !== count)
    throw Error('请用 --wolves=GPT,Claude,Gemini 指定三位不同的参赛者');

  // 在满足指定阵营的种子中随机取样。只检查狼位，不筛选神职、座号、行动或赛果。
  for (;;) {
    const seed = randomInt(1, 2 ** 31 - 1);
    const { roles } = dealRoles(seed);
    const characters = characterIdsBySeat(seed);
    if (
      SEAT_IDS.every(
        (seat) => (roles[seat - 1] === 'wolf') === team.includes(families[characters[seat]]),
      )
    )
      return seed;
  }
}
