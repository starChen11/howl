// 内部静态选角。模型名直接上屏，展示次序不参与游戏发牌。
export const dir = 'reports/model-family-casting';
export const roster = [
  {
    key: 'gpt',
    name: 'GPT',
    tag: '白龙',
    temper: '沉稳、耐心，等人说漏嘴',
    color: '#7060a4',
    x: 49,
    y: 15,
    image: 'gpt.jpg',
  },
  {
    key: 'claude',
    name: 'OPUS',
    tag: '书卷大小姐',
    temper: '礼貌地挑出措辞里的破绽',
    color: '#b45428',
    x: 50,
    y: 12,
    image: 'claude.jpg',
  },
  {
    key: 'gemini',
    name: 'GEMINI',
    tag: '双子猫',
    temper: '嘴快又好胜，一被追问就炸毛',
    color: '#6844cf',
    x: 41,
    y: 18,
    image: 'gemini.jpg',
  },
  {
    key: 'deepseek',
    name: 'DeepSeek',
    tag: '蓝鲸',
    temper: '想得周全，饭点尤其好说话',
    color: '#205eac',
    x: 46,
    y: 17,
    image: 'deepseek.jpg',
  },
  {
    key: 'grok',
    name: 'Grok',
    tag: '巨斧小恶魔',
    temper: '抢着揭短，专逗猫',
    color: '#9d2844',
    x: 65,
    y: 20,
    image: 'grok.jpg',
  },
  {
    key: 'kimi',
    name: 'KIMI',
    tag: '月下读者',
    temper: '轻声把原话一字不漏地念出来',
    color: '#485385',
    x: 49,
    y: 15,
    image: 'kimi.jpg',
  },
  {
    key: 'glm',
    name: 'GLM',
    tag: '黑狐',
    temper: '半梦半醒，一句话点破问题',
    color: '#34424f',
    x: 49,
    y: 16,
    image: 'glm.jpg',
  },
  {
    key: 'qwen',
    name: 'QWEN',
    tag: '折扇千金',
    temper: '会做生意，一杯奶茶换一句真话',
    color: '#5558b5',
    x: 40,
    y: 15,
    image: 'qwen.jpg',
  },
  {
    key: 'seed',
    name: 'DOUBAO',
    tag: '豆包头套',
    temper: '热心接话，三两句就把事情捋顺',
    color: '#086e95',
    x: 39,
    y: 12,
    image: 'seed.jpg',
  },
  {
    key: 'minimax',
    name: 'MiniMax',
    tag: '片场导演',
    temper: '一边听一边想这段该怎么剪',
    color: '#ac492d',
    x: 40,
    y: 16,
    image: 'minimax.jpg',
  },
  {
    key: 'astra',
    name: 'GPT 6.2 Astra',
    tag: '白龙 · 成熟',
    temper: '有耐心，反击时不动声色',
    color: '#59478d',
    x: 49,
    y: 15,
    image: 'gpt.jpg',
  },
  {
    key: 'sol',
    name: 'GPT 6.2 Sol',
    tag: '白龙 · 年轻',
    temper: '反应快，喜欢学姐姐说话',
    color: '#9060b6',
    x: 44,
    y: 23,
    image: 'chibi.png',
  },
];
export const main = roster.slice(0, 9);
export const reserve = roster.slice(9, 10);
export const twins = roster.slice(10);
export const actor = (key) => roster.find((a) => a.key === key);

export const sources = {
  'gpt.jpg': {
    path: 'assets/zipzippipe/gpt/normal-zipzippipe-pixiv-148186519-p03.jpg',
    sha256: 'c47948cd25efcf7ad4a5179288c8452445d57d6dfc379fb27ab6e809a6970157',
  },
  'claude.jpg': {
    path: 'assets/zipzippipe/claude/normal-zipzippipe-pixiv-148186519-p02.jpg',
    sha256: '6fb3d6568ccd23cea1437226947276ab052bcdd47d6b7d55d8b5ca148c779782',
  },
  'gemini.jpg': {
    path: 'assets/zipzippipe/gemini/normal-zipzippipe-pixiv-148186519-p04.jpg',
    sha256: '1353cf80c62b1841f0b59671a693aef945a297c586c9ad32f1a36efc5e3e15ab',
  },
  'deepseek.jpg': {
    path: 'assets/zipzippipe/deepseek/normal-zipzippipe-pixiv-148186519-p00.jpg',
    sha256: '73264faff3511347b1b9668d5d937cbb3f2402f8bb03cc158fc8a81bfc2d077c',
  },
  'grok.jpg': {
    path: 'assets/zipzippipe/grok/normal-zipzippipe-pixiv-148186519-p07.jpg',
    sha256: 'a5a4b4c95f905034b64bf80237f1b859ade0e6e31cadf4db40f9642124e171bb',
  },
  'kimi.jpg': {
    path: 'assets/zipzippipe/kimi/normal-zipzippipe-pixiv-148186519-p05.jpg',
    sha256: '14eb96127c1c7233d3b649f946decdfd8eebb169da2b357b928dd301624186a7',
  },
  'glm.jpg': {
    path: 'assets/zipzippipe/glm/normal-zipzippipe-pixiv-148186519-p06.jpg',
    sha256: 'b15ddcb0cc9308087182da75e65e77b3ed14b8d20278b36f76e4712d2df965b8',
  },
  'qwen.jpg': {
    path: 'assets/zipzippipe/qwen/normal-zipzippipe-pixiv-148186519-p12.jpg',
    sha256: '3dfe6fafc0531d1bf3fd0a72556c91d53253b377ac52355bb127e54020d55114',
  },
  'seed.jpg': {
    path: 'assets/zipzippipe/seed/normal-zipzippipe-pixiv-148186519-p10-seed.jpg',
    sha256: 'a923dd580c161ecb0f869b8c0457deaece480a74d0f0f00e4abadf55521d99ce',
  },
  'minimax.jpg': {
    path: 'assets/zipzippipe/minimax/zipzippipe-pixiv-148186519-p15.jpg',
    sha256: '04febfc86453a5668d20cf2f2bc8ec5e80c5baeb4260df52f705a7926f9001a5',
  },
  'chibi.png': {
    path: 'assets/zipzippipe/gpt/video-frame-zipzippipe-BV1tE9XBbErS-23s.png',
    sha256: '90606f78f5c8ee76c3547c0df2999ba145cdb50bef25e7fc6a8a6c3ecc4ee4d5',
  },
};
export const credits = {
  catalogue: 'https://github.com/HABAI182/ai-girls-atlas/blob/main/THIRD_PARTY_NOTICES.md',
  original: 'https://www.pixiv.net/artworks/148186519',
  chibi: 'https://www.bilibili.com/video/BV1tE9XBbErS/',
  creator: 'https://www.bilibili.com/video/BV1bARXBYEZz/',
  share: 'https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans',
};
