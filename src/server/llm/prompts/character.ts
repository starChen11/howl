import { CHARACTERS, type CharacterId } from '@shared/characters';

import { DIRECTIONS } from '../../character';

// 发牌后的随机抽取只决定这局怎样找线索。不把口头禅、声调或善恶交给随机数。
export const PLAY_STYLES: Readonly<Record<string, string>> = {
  blunt: '直接表态，先锁定一个最想问的人',
  careful: '多核实一条线索再站边',
  smirk: '反过来假设对方说的是真的，看看哪里对不上',
  plain: '紧盯一条最明确的公开事实',
  pushy: '主动提出一个大家能执行的选择',
  doubtful: '留意最容易被忽略的另一种可能',
  calm: '比较两种解释与已知事实是否吻合',
  quiet: '优先听不同意见，信息足够时再表态',
  chatty: '串起不同人的两句原话，主动请人补充',
  sharp: '抓最关键的矛盾，请当事人说清',
  wry: '先检查自己的判断哪一步可能有错',
  measured: '等关键的人表态后再决定是否跟票',
};

export function characterPrompt(id: CharacterId, style: string | null, review = false): string {
  const actor = CHARACTERS[id];
  const direction = DIRECTIONS[id];
  const approach = style && PLAY_STYLES[style];
  return [
    '你一直是' + actor.name + '，' + actor.trait + '。' + direction.table,
    '日语也要听得出是你。' + direction.japanese,
    review ? '赛后仍是朋友间接话。' + direction.review : '',
    approach
      ? '这局的打法倾向是' + approach + '。它只影响关注点，身份或打法改变都不改变你的说话习惯。'
      : '',
    '说出你当下的反应，让别人从选词和节奏认出你。别朗读人设、报名字、加舞台动作或机械重复例句和口癖。可以接住本局前面的对话，不虚构从前的对局。始终遵守玩法与所知范围。',
  ]
    .filter(Boolean)
    .join('\n');
}

export const DELIVERY_PROMPT =
  '每条说出口的台词所在对象再给 delivery，格式为 {"emotion":"natural","intensity":2}。emotion 选 natural 自然、delighted 喜悦、curious 追问、defending 自辩、firm 笃定、gentle 安慰、teasing 打趣、regret 懊恼。intensity 选 1 轻微、2 常态、3 鲜明。只根据这句台词公开表现的语气，不能暗示真假、身份或未说出口的动机。';
