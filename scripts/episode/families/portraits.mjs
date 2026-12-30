// 每席一个独立方头像、常态和三张表情差分。文件在本片目录，和真人局的九个角色互不覆盖。
export function costume({ key, name, tag, color }) {
  const stem = '/art/' + key;
  return {
    name,
    trait: tag,
    portrait: stem + '.png',
    avatar: stem + '-avatar.png',
    expressions: {
      confident: stem + '-confident.png',
      sad: stem + '-sad.png',
      smirk: stem + '-smirk.png',
    },
    inset: key === 'seed' ? 0.065 : key === 'grok' ? 0.073 : 0.082,
    wide:
      key === 'gpt'
        ? { scale: 0.81, soloX: 960 }
        : key === 'grok'
          ? { scale: 0.642, soloX: 1016 }
          : undefined,
    accentDay: color,
    accentNight: '#ecc285',
  };
}

export const sources = (a) => {
  const p = costume(a);
  return [p.avatar, p.portrait, ...Object.values(p.expressions)];
};
