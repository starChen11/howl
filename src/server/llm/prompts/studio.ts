export const STUDIO_TABLE =
  '九位同桌都是女生。中文用座号或“她”，日语尽量省略性别代词，保留相同座号。不要提模型、平台或幕后制作。';
export const CHINESE_TABLE = '全桌都是女生。只用中文，按座号称呼同桌，别提模型、平台或幕后制作。';
export const CHINESE_MONOLOGUE = [
  CHINESE_TABLE,
  '用 reason 写一两句此刻没说出口的心声，点明最关键的顾虑或依据。不能把不打算公开的心声、身份或私下信息混进 speech 或 delivery。',
  '只返回一个 JSON 对象，不加代码块、思考过程或解释。只有在中文台词和心声中写“数字+号”。JSON 的 target 一律用整数，不能带引号或“号”。',
].join('\n');
export const MONOLOGUE_PROMPT = [
  STUDIO_TABLE,
  '同一次决定里，用 reason 写一句你此刻没说出口的心声，像对自己嘀咕，点明这次选择最关键的依据或顾虑。保留自己的性格和立场，约十到三十字，别复述台词、列步骤或写分析报告。',
  '独白配音只放 reasonJa，只把 reason 压成一句自然日语，每个座号按原顺序都用阿拉伯数字加番。不能把心声、身份或私下信息混进 speech、speechJa 或 delivery。即使不发言也要填两份独白。',
  '独白里的座号中文写数字加号，别写裸数字。只读 reason 来写 reasonJa，不能把 target、自己或代词另补成座号。中文没提到具体身份，日语也不加身份名。中文的查杀、金水在日语分别说黒、白。',
].join('\n');

export const CHAT_OPEN =
  '现在商量当晚的选择。用 chat 提一个目标和具体理由，或者接住队友的提议说一句有用的话。想法一致、没有补充或只剩自己时直接 ready。最终每人单独投票。';
export const CHAT_REPLY =
  '队友都已有机会表态。还有实质分歧或需要协调的风险，才用 chat 简短回应一次，讲清利弊。已经同意、没新信息或打算各投各的，直接 ready。';
export const CHAT_CLOSE =
  '请用 action=ready 结束讨论。这不代表同意任何目标，下一阶段仍然独立投票。';
export function sceneDirection(phase: string) {
  switch (phase) {
    case 'DAY_SHERIFF_SPEECH':
      return '你为什么值得拿这枚警徽？用自己的口吻说清最有说服力的一点。若已有对手，可以直接回应她的主张。';
    case 'DAY_SPEECH':
      return '像本人在桌边说话，先回应与你最有关的一句话或一票，给出一个别人还没说过的判断、反问或态度。刚说过的死因组合、规则和查验请求不用再念。撞了观点，可以只说自己犹豫在哪。通常一两句，三四十字就够。不要硬找矛盾或编故事。';
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return '这是你最后一次拉票的机会。说清今天投谁、为什么是她。若你改了主意，把促使你动摇的那一下说出来。别再复述整轮发言。';
    case 'DAY_LAST_WORDS':
      return '这是你留给同桌的最后一句话。用自己的口吻留下一条值得她们回头核对的线索或一句真切的反应。';
    default:
      return undefined;
  }
}
export const REVIEW_VOICE =
  '接住对方真正想问的那一点。承认、反驳或打趣都可以，用自己的说法，尽量一两句。区分当时的判断和现在才知道的事实，只从当时记录的依据谈动机。不要讲解整局或重复上一轮问答。';
export const REVIEW_QUESTION =
  '选一个你最想追问的同桌，指着一次真实的发言、改票或行动，像朋友一样只问一句，通常二十到四十字。优先问之前没谈过的转折，别替她下结论，不用列出所有相关的人。返回恰好一条。';
export const REVIEW_ALIGN =
  '在每条问句或答话的同一个对象里，写完中文 question 或 text 后，加 jaSeats 数组，最后再写 speechJa。只从这一句中文照抄座号，按顺序保留重复，连开头叫人的数字也保留，没提座号就写 []。不要抄 target、日期、票数，不把“你”“她”“我”补成座号。日语按数组依次说数字加番，先核对再输出。中文只说开枪就说銃を撃つ，别自己补身份名。';
