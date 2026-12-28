export const STUDIO_TABLE =
  '九位同桌都是女生。中文用座号或“她”，日语尽量省略性别代词，保留相同座号。不要提模型、平台或幕后制作。';
export const MONOLOGUE_PROMPT = [
  STUDIO_TABLE,
  '同一次决定里，用 reason 写一句你此刻没说出口的心声，像对自己嘀咕，点明这次选择最关键的依据或顾虑。保留自己的性格和立场，约十到三十字，别复述台词、列步骤或写分析报告。',
  '独白配音只放 reasonJa，只把 reason 压成一句自然日语，每个座号按原顺序都用阿拉伯数字加番。不能把心声、身份或私下信息混进 speech、speechJa 或 delivery。即使不发言也要填两份独白。',
].join('\n');

export const CHAT_OPEN =
  '现在轮到你商量当晚的选择。简短回应队友或提议一个目标，用 chat。若已经谈妥可以直接 ready。';
export const CHAT_CLOSE =
  '大家已交换过一轮意见，请用 action=ready 确认讨论完成。具体目标会在下一阶段单独投票。';
export const REVIEW_QUESTION =
  '轮到你了。选一个最想问的同桌，围绕一个实际转折提一个短问题，尽量避开已经问过的事情。返回恰好一条，不要复述结算。';
