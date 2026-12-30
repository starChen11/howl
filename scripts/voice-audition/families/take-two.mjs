// 在相同台词下选声。只发自写台词和文字表演要求，未使用外部录音。
import { createHash } from 'node:crypto';
import { dir } from './cast.mjs';
import { takes } from './readings.mjs';

export const second = dir + '/second';
const common = '普通话，国产动画对白，棚录单人干声。正在和桌对面的朋友交锋，干净利落，别像念稿。';
const profiles = {
  gpt: [
    [
      'wenroushunv',
      1,
      1.18,
      '年轻冷静的女王，清透有底气，声音集中，语调平稳，句首略低，话中有锋芒。转折轻巧，收尾短促。',
    ],
    [
      'chunribu',
      0,
      1.26,
      '清冷理智的年轻女王，声线清澈，有一点疏离，镇定中有点讥诮。连贯地说，尾音平落，节奏明确。',
    ],
  ],
  claude: [
    [
      'wenrouxiaoya',
      2,
      1.19,
      '年轻亲切的文艺少女，温暖柔和，声音里带点微笑，语气轻盈有起伏，思路快，连贯接话，清楚但不端着。',
    ],
    [
      'xinlingjitang',
      2,
      1.2,
      '聪明温柔的少女，带自然笑意，略带气声，语调灵动，温和又伶俐，连着说完再轻落尾音。',
    ],
  ],
  gemini: [
    [
      'xiaoxue',
      -1,
      1.19,
      '阳光又得意的猫耳少女，语气活泼有力，声音明快圆润，中间一鼓作气，最后拐一个弯，像在恶作剧。台词一字不漏。',
    ],
    [
      'huoliyingxiao_nv',
      2,
      1.17,
      '元气少女，中高音带点鼻腔共鸣，圆润甜美。是只爱捣乱的猫，开口就憋不住笑，语气夸张，末尾洋洋得意，一字不漏。',
    ],
  ],
  deepseek: [
    [
      'tuanzi',
      3,
      1.2,
      '明亮甜脆的女仆少女，高音靠前，认真起来语气非常坚定，连读很快，停顿后情绪忽然爆发，字要清楚。',
    ],
    [
      'xiaoxue',
      2,
      1.17,
      '清脆可爱又倔强的少女音，认真说好笑的事，声音有穿透力，委屈和理直气壮瞬间切换，句尾向上顶。',
    ],
  ],
  grok: [
    [
      'qiaopinv',
      3,
      1.22,
      '淘气的小恶魔，高而细的少女性格音，锋利，有一点点鼻音。嘴快，挑衅，语句短促连发，咬字狠，收得很快。',
    ],
    [
      'mizai',
      1,
      1.21,
      '嚣张顽皮的小坏蛋，高亮灵巧的少女音，咬字又快又脆，笑着故意挑事，前半句顶上去，后半句一口气说完。',
    ],
  ],
  seed: [
    [
      'zhixingnv',
      0,
      1.17,
      '说话落落大方的年轻女性，中音柔和圆润，标准普通话，语速匀称，逻辑清晰，有耐心，轻松自然。',
    ],
    [
      'liuchangnv',
      0,
      1.16,
      '直爽年轻的女生，声音清亮自然，态度认真，平和坚定，句子说得流畅，重点明确，不卖萌。',
    ],
  ],
  qwen: [
    [
      'chunribu',
      2,
      1.21,
      '俏丽又有主意的年轻大小姐，轻快利索，声音清亮，亲热中透着精明，语调忽高忽低，尾音圆润。',
    ],
    [
      'wenroushunv',
      2,
      1.24,
      '优雅的年轻女生，笑得很甜，讲话软中带锋芒，中音有质感，节奏轻快，含着笑在试探对方。',
    ],
  ],
  kimi: [
    [
      'wenrouxiaoya',
      1,
      1.2,
      '安静聪明的少女，干净轻柔但声音清晰。随手翻开笔记，神态自若，字词紧凑，重音突然清楚，结尾轻收。',
    ],
    [
      'xinlingjitang',
      -1,
      1.19,
      '冷静低声的女孩子，轻轻说出关键证据，声音有一点气息，字咬得很准，轻快连贯。',
    ],
  ],
  glm: [
    [
      'liuchangnv',
      -1,
      1.21,
      '聪明的冷面少女，自然中低音，清晰干脆，速度快，语尾往下收，一本正经地说冷笑话。',
    ],
    [
      'mizai',
      0,
      1.15,
      '清冷带点慵懒的年轻女性，中音略带沙，略不耐烦地吐槽，咬字很脆，尾音下沉别拖长。',
    ],
  ],
  minimax: [
    [
      'xiaohe_taiwan',
      2,
      1.14,
      '一位跳脱的片场女导演，少女音，先喊停再立刻小声说悄悄话，发现笑料后语调越来越兴奋。',
    ],
    [
      'huoliyingxiao_nv',
      1,
      1.17,
      '爽朗有活力的年轻女导演，像朋友一边看回放一边接话，中高音，轻快清脆，爆发力强但别喊破音。',
    ],
  ],
};
const delivery = {
  'table-01': '轻声宣布结果，不急着报号，后半句胸有成竹地笑一下，最后三个字压低。',
  'table-02': '一副抓到了别人把柄的得意样。两个极其的重音一层比一层高，危险哦故意拉长逗人。',
  'table-03': '一惊，马上提高声音反驳，急促解释自己只是吃了两口饭，最后理直气壮反问。',
  'table-04': '开头哟短促上扬，重读没报号，喊小猫时幸灾乐祸，最后带刺地追问。',
  'table-05': '微笑着插话，第一句轻快。第二句快速而温和地纠正别人，重读危险，最后的自己轻轻落下。',
  'table-06': '自然地宽慰被冤枉的人，前半句是理解，后半句冷静地提议听完发言。',
  'table-07': '喊小猫时像在哄人。问句带笑，后半句轻快地抛出好处，重读我请。',
  'table-08': '抢话时强烈欢喜，芋泥二字蹦出来。接着快速狡辩，重读亲口和四号。别加拟声词。',
  'table-09': '翻看原话后小声确认，清楚地读出四号和今晚验，两个短语有重音。',
  'table-10': '轻轻打断，带一点看穿把戏的冷笑，后半句提醒大家把话读完。',
  'table-11':
    '照着笔记原样复述一句问话。四号是称呼，喊完短暂停一下。今晚验谁的谁上扬，最后像递过话筒。',
  'table-12': '听懂了笑点，含笑接话。把逗号和后半句话一口气说完，奶茶二字重读，带点戏弄地反问。',
  'table-13': '微笑着喊四号，紧跟着淡定地追问，重音在当时，句尾的谁轻轻扬起。',
  'table-14': '口气突然轻下来，像悄悄告状。前半句短暂停顿，后半句连起来说，最后重读猫，藏不住笑。',
  'table-15': '开头短促笑一声，像抓住了对方的把柄，紧接着又快又得意地起哄，重读钓。',
  'table-16': '一边说一边突然意识到真相，前面平静连读，最后三号惊讶地挑上去。',
  'table-17':
    '冷冷地接话，清晰点名三号。短暂停顿，再一口气发问。声音沉稳，字字清楚，严格逐字读出，不要多读字或结巴。',
  'table-18':
    '冷静笃定地揭晓。先轻声确认，重读三号，停半拍，然后压低声音干脆地宣布查杀，不拖尾音。',
  'table-19':
    '故作体贴实则在逗人，吐字干净。一口气喊完小猫和奶茶到了，在观战席前稍作停顿，再笑着问，别撒娇。',
  'table-20':
    '先炸毛，急急反驳自己还没出局。停一拍，瞬间变得弱气又期待，小声问有没有吸管，吗字轻轻上扬。别加别的词。',
  'reserve-01': '打断剪辑师，喊停后马上乐了，最后压低声音偷偷分享笑点。',
  'reserve-02': '兴冲冲报喜，停一下宣布片名，像说个俏皮话，重读鱼、钓和猫。语速轻快。',
};

function record(original, index) {
  const { key, id, text } = original;
  const [voice, pitch, speed, style] = profiles[key][index];
  if (!delivery[id]) throw Error('缺少逐句表演要求 ' + id);
  const request = {
    text,
    voiceId: 'multi_female_' + voice + '_v3_uranus_bigtts',
    language: 'zh',
    instruction: common + style + delivery[id],
    pitch,
    speed,
  };
  const version = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 12);
  const choice = 'AB'[index];
  // 试录时用过的编号只参与定位缓存，页面始终显示入围的 A / B。
  const session = ({ gpt: 'AC', gemini: 'CD' }[key] ?? 'AB')[index];
  return {
    ...original,
    request,
    style: common + style,
    choice,
    path: second + '/studio/' + id + '-' + session + '-' + version + '.json',
  };
}

export const trials = Object.keys(profiles).flatMap((key) => {
  const first = takes.find((t) => t.key === key);
  return profiles[key].map((_, i) => record(first, i));
});
export const picks = {
  gpt: 'B',
  claude: 'B',
  gemini: 'A',
  deepseek: 'A',
  grok: 'A',
  seed: 'A',
  qwen: 'B',
  kimi: 'A',
  glm: 'B',
  minimax: 'B',
};
const lines = takes.filter((t) => t.scene === 'table' || t.scene === 'reserve');
export const chosen = lines.map(
  (t) =>
    trials.find((r) => r.id === t.id && r.choice === picks[t.key]) ??
    record(t, 'AB'.indexOf(picks[t.key])),
);
export const retakes = chosen.filter((t) => !trials.includes(t));

export function* compareRequests(_clones, sample) {
  for (const { path, request } of sample ? trials : [...trials, ...retakes]) {
    yield { path, ...request };
  }
}
