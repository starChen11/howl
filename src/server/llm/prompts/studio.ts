import type { ProjectedContext } from '@shared/project';

export const STUDIO_TABLE =
  '九位同桌都是女生。中文用座号或“她”，日语尽量省略性别代词，保留相同座号。不要提模型、平台或幕后制作。';
export const CHINESE_TABLE = [
  '全桌都是女生，讲自然的中文。接话、打断、追问或道谢时，直接叫同桌的公开名，或说“你”。不必句句点名，别轮流用“几号”开头。',
  '报查验、明确指认、交代票型、归票和提议刀口时，关键对象用本局数字加“号”，可以带上名字。引用别人原话时不要改称呼。需要 target 时只填整数座号。',
  '质疑别人没回答前，先核对提问之后是否又轮到她发言。区分她当时没交代、后来没机会答、再次发言却绕开了问题。没有新发言时，可以追问，别把沉默当作回避的证据。',
  '外号和口癖要有情绪才用，一句话最多一处，不跟风、不辱骂。没有给出的往事不编，往事不能证明本局身份，也不能代替本局的判断依据。',
].join('\n');
export const CHINESE_MONOLOGUE = [
  CHINESE_TABLE,
  '用 reason 写一两句此刻没说出口的心声，点明最关键的顾虑或依据。不能把不打算公开的心声、身份或私下信息混进 speech 或 delivery。',
  '只返回一个 JSON 对象，不加代码块、思考过程或解释。台词或心声提及座号时写“数字+号”。JSON 的 target 一律用整数，不能带引号或“号”。',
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

const advice: Record<ProjectedContext['self']['role'], string> = {
  seer: '你清楚自己是真预言家。遇到坚持和你对跳的人，通常应把她当作头号狼嫌，争取白天处理她，留查验给能区分阵营的活人。对跳后重新交代今晚验谁和理由；若仍验对手，讲清哪个具体疑点会让结果改变选择。真实验过的、推断的、计划验的分开说。',
  witch:
    '救下的人是银水，按本局禁自刀规则判断她的阵营。开口前权衡这条信息能否改变票型、会不会暴露自己。用毒比较错毒的代价与不用毒会不会丢掉轮次。',
  hunter:
    '留意谁想借发言试探身份或逼你开枪。按已公布的死讯和票型找目标，不能假定自己一定能开枪。能开枪也可选择不开。',
  villager:
    '你没有夜间查验。对比两边怎样找狼、谁的说法和票型对不上。别替预言家凭空填查验，也别跟着上一位复读。投票时考虑自己这一票能改变什么。',
  wolf: '目标是狼队取胜。夜聊时可商量悍跳、分票风险、白天配合与退路。白天根据局面选择冲票、切割或倒钩，立场要能用当时桌面信息解释。装预言家也要像真预言家一样随局势更新查验计划。白天别说漏夜聊或未公布的刀口。',
};

/** 只看本席投影。没有由程序判定谁跳了身份或谁说得对。 */
export function competitionTurn(ctx: ProjectedContext) {
  const lines = [advice[ctx.self.role]];
  if (ctx.phase === 'NIGHT') return lines[0];
  if (ctx.badge === 'destroyed') lines.push('警徽已撕毁，本局无人再能交徽。');
  else if (ctx.sheriffSeat === ctx.self.seat)
    lines.push('警徽在你手里，归票有影响力。你若出局才轮到你处置警徽。');
  else if (ctx.sheriffSeat != null)
    lines.push('现在只有' + ctx.sheriffSeat + '号持徽，你无权交徽。遇到错误假设可以当面纠正。');
  else if (ctx.sheriff?.phase)
    lines.push('竞选还没结束。只有当选才有警徽，交徽方案须以当选为前提。');
  else lines.push('目前没有警长，你手里没有警徽。');
  if (ctx.pending === 'vote' || ctx.pending === 'sheriff-vote' || ctx.pending === 'sheriff-runoff')
    lines.push('先核对投票目的和刚刚出现的新证据。不要把警长票直接照抄成放逐票。');
  // 像 jaSeats 一样只在单次生成中辅助组织语言，DecisionSchema 不保留此字段。
  if (
    ['speak', 'sheriff-speech', 'sheriff-pk', 'sheriff-final-speech', 'last-words'].includes(
      ctx.pending ?? '',
    )
  )
    lines.push(
      '若选择 speak，在同一 JSON 中先写简短的公开立场 table，再写 speech。table 是对象，fact 填一件已公开的关键事实，position 填维持、改判或未定，focus 填本次关注的座号（无则省略），aim 填质疑、回应、争票等一个发言目的。只写结果，不写推理过程或秘密。speech 只说自然的台词，不念字段。',
    );
  return lines.join('\n');
}

export function sceneDirection(phase: string) {
  switch (phase) {
    case 'DAY_SHERIFF_SPEECH':
      return '你为什么值得拿这枚警徽？用自己的口吻说清最有说服力的一点。若已有对手，可以直接回应她的主张。';
    case 'DAY_SPEECH':
      return '先处理会改变站边、查验或今天票型的新情况。自己之前的计划若受影响，要说清改不改、为什么。别被上一句话带着走，不必接每个假设。用自己的口吻抓一个关键点，通常一两句，必要时说完理由。别编造对话或重复局面。';
    case 'DAY_SHERIFF_FINAL_SPEECH':
      return '这是你最后一次拉票的机会。说清今天投谁、为什么是她。若你改了主意，把促使你动摇的那一下说出来。别再复述整轮发言。';
    case 'DAY_LAST_WORDS':
      return '这是你留给同桌的最后一句话。用自己的口吻留下一条值得她们回头核对的线索或一句真切的反应。';
    default:
      return undefined;
  }
}
export const REVIEW_VOICE =
  '先核对问题里的时间、警徽归属和票种。提问前提有误就纠正，不能用后来的发言解释之前的票。对方真正想问的那一点，承认、反驳或打趣都可以。用自己的说法，尽量一两句。区分当时的判断和现在才知道的事实，只从当时记录的依据谈动机。不要讲解整局或重复上一轮问答。';
export const REVIEW_QUESTION =
  '选一个你最想追问的同桌，指着一次真实的发言、改票或行动，像朋友一样只问一句，通常二十到四十字。优先问之前没谈过的转折，别替她下结论，不用列出所有相关的人。返回恰好一条。';
export const REVIEW_ALIGN =
  '在每条问句或答话的同一个对象里，写完中文 question 或 text 后，加 jaSeats 数组，最后再写 speechJa。只从这一句中文照抄座号，按顺序保留重复，连开头叫人的数字也保留，没提座号就写 []。不要抄 target、日期、票数，不把“你”“她”“我”补成座号。日语按数组依次说数字加番，先核对再输出。中文只说开枪就说銃を撃つ，别自己补身份名。';
