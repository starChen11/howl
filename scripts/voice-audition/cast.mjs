// 仅用于离线试听。文本和角色来自选秀方案，不接对局或玩家输入。
export const CAST = [
  {
    name: '桃奈',
    portrait: '01',
    style: '清甜俏皮',
    personaId: 'plain',
    prompt:
      '年轻成年女声，标准普通话，音调中高，明亮轻盈，咬字通透，像跟熟悉的朋友玩桌游。自然带笑，偶尔轻扬尾音，认真时笑意收住，别刻意夹嗓。',
    preset: 'multi_female_tuanzi_v3_uranus_bigtts',
    presetName: '团子',
  },
  {
    name: '雪音',
    portrait: '05',
    style: '清冷柔甜',
    personaId: 'calm',
    prompt:
      '年轻成年女声，标准普通话，中等音高，清澈柔润，略带清冷的疏离感。停顿短而稳，判断时落音干净，最后几个字透出温柔。自然交谈，避免新闻播音腔。',
    preset: 'multi_female_wenrouxiaoya_v3_uranus_bigtts',
    presetName: '温柔小雅',
  },
  {
    name: '堇雾',
    portrait: '08',
    style: '甜中带笑',
    personaId: 'smirk',
    prompt:
      '年轻成年女声，标准普通话，中音区，声音甜而有厚度，亲近自然。反问时略带调侃的笑意，先慢后快，把推理的结论说得很笃定，不夸张，不拖尾。',
    preset: 'multi_female_qiaopinv_v3_uranus_bigtts',
    presetName: '俏皮女声',
  },
];

export const LINES = [
  ['日常', '诶，先等一下嘛，我觉得七号刚刚说的那句话，好像哪里不太对劲。', 'DAY_SPEECH'],
  ['推理', '三号第一轮投了五号，第二轮又突然改票投给九号。你能解释一下为什么吗？', 'DAY_SPEECH'],
  ['反击', '什么呀？明明是你先带的节奏，怎么现在反过来说我是狼人了？', 'DAY_PK_SPEECH'],
  [
    '遗言',
    '好吧……看来大家还是没能相信我。那你们明天一定要记得，仔细听四号的发言哦。',
    'DAY_LAST_WORDS',
  ],
  [
    '查验',
    '我是预言家，昨晚查验的是六号，六号是金水，不是查杀。今天我建议先出三号，不要投七号。',
    'DAY_SPEECH',
    { role: 'seer', checks: [{ target: 6, result: 'not-wolf' }] },
  ],
];

// 日语只送去合成，展示和核对仍用 LINES 里的中文。
export const JAPANESE = {
  日常: 'ねえ、ちょっと待って。さっき七番さんが言ってたこと、なんか引っかかるんだよね。',
  推理: 'ねえ、さんばんさん、さいしょは五番さんに投票したのに、二回目は急に九番さんに変えたよね。どうして？',
  反击: 'えっ、何それ？　先にみんなを誘導したのはそっちでしょ？　なんで私がじんろうなの？',
  遗言: 'そっか……結局、信じてもらえなかったか。明日はちゃんと、四番さんの話を聞いてね。',
  查验: 'わたし、うらないしだよ。ゆうべ六番さんを占ったら、白だった。黒じゃないよ。今日は三番さんを吊ろう。七番さんには投票しないでね。',
};

export function auditionOptions(args) {
  const japanese = args[0] === '--ja';
  const groups = japanese ? args.slice(1) : args;
  return {
    japanese,
    groups,
    out: japanese ? 'reports/voice-audition-ja' : 'reports/voice-audition',
  };
}
