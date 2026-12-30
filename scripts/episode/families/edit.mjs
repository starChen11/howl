import {
  firstNight,
  firstDay,
  firstCall,
  secondNight,
  secondDay,
  secondCall,
  lastNight,
  emptyBottle,
  interview,
} from './script.mjs';

// 表演指导跟随本片的原句，预告和回听沿用原句的表情。未指示的镜头由放映器按公开阶段选择。
const expressions = new Map();
for (const [mood, lines] of Object.entries({
  smirk: [
    firstNight[1][1],
    firstNight[8][0],
    firstDay[4],
    firstDay[2],
    secondNight[1][1],
    secondDay[5],
    lastNight,
  ],
  confident: [
    firstNight[3][1],
    firstDay[6],
    firstCall,
    secondNight[4],
    secondDay[7],
    secondDay[4],
    secondCall,
  ],
  sad: [firstNight[3][0], secondNight[2], emptyBottle],
})) {
  for (const [text] of lines) expressions.set(text, mood);
}
// 回答者中，有人承认误判、有人在说冷笑话，不应全都用同一张自信脸。
const replies = {
  1: 'neutral',
  2: 'sad',
  3: 'sad',
  4: 'neutral',
  5: 'neutral',
  6: 'sad',
  7: 'neutral',
  8: 'smirk',
  9: 'confident',
};
for (const [, seat, , [text]] of interview) {
  expressions.set(text, replies[seat]);
}

// 片头和复听的入点、出点均在本片定选干声上人工回听。位置用秒，重录原句后需重新核对。
const opening = [
  [4, '猜猜我救了谁？', 3.65],
  [3, '你救的五号，还用猜？', 0, 2.2],
  // 复选 B 的「啊」在 2.27 秒收尾，约 2.52 秒起有一口短吸气。
  [5, '我要真是昨晚的刀口，你是从刀的哪一头看见的？', 2.48],
];
const evidence = [
  [1, '她发的时候，五号本来就活不到天亮。', 2.735],
  [4, '第一晚，我救的确实是五号。', 0, 2.228],
];

export function montage(source) {
  const scenes = source.map((s) => ({ ...s, expression: expressions.get(s.text) }));
  function insert([seat, text, from, to], teaser) {
    const scene = scenes.find((s) => s.seat === seat && s.text.includes(text));
    if (!scene?.clip) throw Error('找不到原声 ' + text);
    return { ...scene, text, from, to, teaser, replay: !teaser, part: 'game' };
  }
  const shots = opening.map((line) => insert(line, true));
  shots[0].chapter = '本局片段';
  shots.push({
    kind: 'poster',
    title: '警长，顺序反了！',
    seconds: 2.2,
    day: 1,
    night: true,
    part: 'game',
  });
  let part = 'game';
  let qa = 0;
  for (const [i, raw] of scenes.entries()) {
    if (raw.kind === 'reveal') part = 'review';
    const s = { ...raw, part };
    const b = s.board;
    if (s.cut?.kind === 'lineup') {
      for (let group = 0; group < 3; group++)
        shots.push({ ...s, group, seconds: 3, chapter: group === 0 ? '九人入座' : undefined });
      continue;
    }
    if (s.cut?.kind === 'brief') {
      s.seconds = 5.2;
      s.chapter = '规则速览';
    }
    if (i === 2) s.chapter = '首夜密谈';
    if (s.title === '上警') continue;
    if (b?.kind === 'candidates') {
      s.chapter = '警长竞选';
      s.seconds = 3.25;
    }
    if (b?.kind === 'nightVote') {
      const attack = scenes[i + 1]?.board;
      if (attack?.kind !== 'attack' || !b.votes.every((v) => v.target === attack.target))
        throw Error('狼队票型不能合并');
      continue;
    }
    if (s.title === '天亮公布') {
      s.chapter = s.day === 1 ? '女巫提问' : '两张错票';
      const order = scenes[i + 1];
      if (order?.title !== '警长定序') throw Error('本局发言顺序变动');
      s.title = s.text;
      s.text = order.text + '。';
      s.seconds = 3.1;
    }
    if (s.title === '警长定序') continue;
    if (b?.kind === 'final') s.seconds = 1.95;
    if (b?.kind === 'vote') {
      s.chapter =
        s.kind === 'mvp'
          ? 'MVP 票选'
          : s.title.includes('警下投票')
            ? '警下投票'
            : s.day === 1
              ? '第一轮放逐'
              : '第二轮放逐';
      s.seconds = s.kind === 'mvp' ? 6 : 5;
    }
    if (s.title === '入夜') {
      s.seconds = 1.7;
      s.chapter = s.day === 2 ? '第二夜' : '最后一夜';
    }
    if (s.title === '开枪决定') {
      const m = s.text.match(/^(\d) 号开枪带走 (\d) 号/);
      if (!m) throw Error('未找到开枪结果');
      s.shoot = { seat: Number(m[1]), target: Number(m[2]) };
      s.seconds = 3.75;
    }
    if (s.title === '出局公告') s.seconds = 1.95;
    if (s.kind === 'reveal') {
      s.seconds = 4.5;
      s.chapter = '结算';
    }
    if (s.kind === 'question' && qa++ === 0) s.chapter = '赛后互问';
    if (s.title === '遗言' && s.day === 2) s.chapter = '最后一句话';
    if (s.kind === 'acceptance') s.chapter = '获奖感言';
    shots.push(s);
    if (s.title === '遗言' && s.day === 2)
      shots.push(...evidence.map((line) => insert(line, false)));
  }
  shots.push({
    kind: 'credits',
    title: '演职表',
    part: 'review',
    seconds: 4.2,
    night: true,
    day: 3,
  });
  return shots;
}
