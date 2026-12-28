export const CHARACTER_IDS = [
  'char-01',
  'char-02',
  'char-03',
  'char-04',
  'char-05',
  'char-06',
  'char-07',
  'char-08',
  'char-09',
] as const;
export type CharacterId = (typeof CHARACTER_IDS)[number];

/** 名字与脾气随角色固定。座位、身份和当局打法另行分配。 */
export const CHARACTERS = {
  'char-01': { name: '桃奈', trait: '俏皮爱撒娇' },
  'char-02': { name: '星璃', trait: '文静又敏锐' },
  'char-03': { name: '柚希', trait: '元气行动派' },
  'char-04': { name: '薄荷', trait: '认真考据派' },
  'char-05': { name: '雪音', trait: '清冷心软' },
  'char-06': { name: '绯樱', trait: '骄傲好胜' },
  'char-07': { name: '铃兰', trait: '温柔会倾听' },
  'char-08': { name: '堇雾', trait: '含笑爱试探' },
  'char-09': { name: '青岚', trait: '爽朗讲义气' },
} as const satisfies Record<CharacterId, { name: string; trait: string }>;
