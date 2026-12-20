import { SEAT_IDS, type SeatId } from '@shared/domain';

/**
 * 原创二次元萌系角色视觉池与确定性洗牌映射（RFC-033 §2.1）。
 *
 * 严格约束：
 * 1. 纯视觉装饰，仅由对局 `seed` 做确定性 Fisher-Yates 洗牌映射到 1..9 号；
 * 2. 绝不读取隐藏身份、真人席位、人格或任何私有事件（SEC-5 / AI-8）；
 * 3. 绝不引用服务端声线目录或声线映射（RUL-24）；
 * 4. 仅在进入对局后的懒加载 chunk 中引入，首页严禁加载角色图片（OPS-4）。
 */

export type CharacterId =
  | 'char-01'
  | 'char-02'
  | 'char-03'
  | 'char-04'
  | 'char-05'
  | 'char-06'
  | 'char-07'
  | 'char-08'
  | 'char-09';

export interface CharacterProfile {
  readonly id: CharacterId;
  /** 纯视觉装饰昵称（名牌与席位卡副标识；规则与台词仍称座位号）。 */
  readonly name: string;
  /** 角色印象短签，用于辅助说明与回退标识。 */
  readonly motif: string;
  /** 白天「樱奶柔光」主题下的 WCAG AA 安全应援色。 */
  readonly accentDay: string;
  /** 黑夜「星穹黛紫」主题下的 WCAG AA 安全应援色。 */
  readonly accentNight: string;
  /** 圆形头像路径（public/characters/，≤ 15KB WebP）。 */
  readonly avatar: string;
  /** Galgame 半身立绘路径（public/characters/，≤ 70KB WebP，默认 neutral）。 */
  readonly portrait: string;
  /** 公开阶段表情差分立绘路径（RFC-034 §2.3，按需懒加载，失败回退 portrait）。 */
  readonly expressions: Readonly<{
    confident: string;
    sad: string;
    smirk: string;
  }>;
}

export type CharacterAssignment = Readonly<Record<SeatId, CharacterProfile>>;

function buildExpressions(num: string): CharacterProfile['expressions'] {
  return {
    confident: `/characters/portrait-${num}-confident.webp`,
    sad: `/characters/portrait-${num}-sad.webp`,
    smirk: `/characters/portrait-${num}-smirk.webp`,
  };
}

export const CHARACTER_ROSTER: readonly CharacterProfile[] = [
  {
    id: 'char-01',
    name: '桃奈',
    motif: '樱粉双马尾',
    accentDay: '#b82864',
    accentNight: '#ff8fba',
    avatar: '/characters/avatar-01.webp',
    portrait: '/characters/portrait-01.webp',
    expressions: buildExpressions('01'),
  },
  {
    id: 'char-02',
    name: '星璃',
    motif: '星穹贝雷帽',
    accentDay: '#6b3fc2',
    accentNight: '#bfa3ff',
    avatar: '/characters/avatar-02.webp',
    portrait: '/characters/portrait-02.webp',
    expressions: buildExpressions('02'),
  },
  {
    id: 'char-03',
    name: '柚希',
    motif: '蜂蜜元气短发',
    accentDay: '#a84c00',
    accentNight: '#ffb970',
    avatar: '/characters/avatar-03.webp',
    portrait: '/characters/portrait-03.webp',
    expressions: buildExpressions('03'),
  },
  {
    id: 'char-04',
    name: '薄荷',
    motif: '圆框眼镜学霸',
    accentDay: '#0f755d',
    accentNight: '#72ebd0',
    avatar: '/characters/avatar-04.webp',
    portrait: '/characters/portrait-04.webp',
    expressions: buildExpressions('04'),
  },
  {
    id: 'char-05',
    name: '雪音',
    motif: '冰晶长直发',
    accentDay: '#1f5eb8',
    accentNight: '#8cc6ff',
    avatar: '/characters/avatar-05.webp',
    portrait: '/characters/portrait-05.webp',
    expressions: buildExpressions('05'),
  },
  {
    id: 'char-06',
    name: '绯樱',
    motif: '绯红高马尾',
    accentDay: '#b8253b',
    accentNight: '#ff8c9b',
    avatar: '/characters/avatar-06.webp',
    portrait: '/characters/portrait-06.webp',
    expressions: buildExpressions('06'),
  },
  {
    id: 'char-07',
    name: '铃兰',
    motif: '奶油微卷花饰',
    accentDay: '#875808',
    accentNight: '#f6d06b',
    avatar: '/characters/avatar-07.webp',
    portrait: '/characters/portrait-07.webp',
    expressions: buildExpressions('07'),
  },
  {
    id: 'char-08',
    name: '堇雾',
    motif: '莓果双侧麻花辫',
    accentDay: '#8a2f82',
    accentNight: '#e699e0',
    avatar: '/characters/avatar-08.webp',
    portrait: '/characters/portrait-08.webp',
    expressions: buildExpressions('08'),
  },
  {
    id: 'char-09',
    name: '青岚',
    motif: '翡翠星夹短发',
    accentDay: '#207340',
    accentNight: '#7ce8a4',
    avatar: '/characters/avatar-09.webp',
    portrait: '/characters/portrait-09.webp',
    expressions: buildExpressions('09'),
  },
] as const;

/** Mulberry32 确定性伪随机数生成器（纯函数，无全局状态）。 */
function mulberry32(seed: number): () => number {
  let state = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * 按对局 `seed` 确定性洗牌 9 位原创萌系角色并映射到 1..9 号席位。
 *
 * 签名刻意只接收 `seed: number`：物理上杜绝读取任何身份、座位归属或私有状态。
 */
export function assignCharacters(seed: number): CharacterAssignment {
  const normalized = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const pool = [...CHARACTER_ROSTER];
  const next = mulberry32(normalized);

  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    const current = pool[index] as CharacterProfile;
    pool[index] = pool[swap] as CharacterProfile;
    pool[swap] = current;
  }

  const assigned = {} as Record<SeatId, CharacterProfile>;
  SEAT_IDS.forEach((seat, index) => {
    assigned[seat] = pool[index] as CharacterProfile;
  });
  return assigned;
}

/** 当老响应或单测假客户端未提供 `seed` 时，从 `gameId` 派生稳定整型种子。 */
export function resolveCharacterSeed(seed: number | undefined, gameId: string): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) return Math.trunc(seed);
  let hash = 2_166_136_261;
  for (let index = 0; index < gameId.length; index += 1) {
    hash ^= gameId.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

/** 按座位号安全取角色档案（越界兜底第一位，永不抛错）。 */
export function characterForSeat(
  characters: CharacterAssignment | undefined,
  seat: number,
): CharacterProfile {
  if (characters !== undefined && seat >= 1 && seat <= 9) {
    return characters[seat as SeatId];
  }
  const index = Math.abs(Math.trunc(seat) - 1) % CHARACTER_ROSTER.length;
  return CHARACTER_ROSTER[index] as CharacterProfile;
}

/** 统一席位与名牌展示格式：「N号 · 桃奈」（用户 2A：座位号为主视觉锚点）。 */
export function seatDisplayName(
  seat: number,
  characters?: CharacterAssignment,
): { seatText: string; nickname: string; full: string } {
  const profile = characterForSeat(characters, seat);
  const seatText = `${seat}号`;
  return {
    seatText,
    nickname: profile.name,
    full: `${seatText} · ${profile.name}`,
  };
}
