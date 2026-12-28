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
