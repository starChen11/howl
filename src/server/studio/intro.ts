import { DECK } from '@engine/deal';
import type { WinMode } from '@shared/domain';
import { STUDIO_WOLF_NOTE, focusOf, type Scene, type Viewpoint } from '@shared/studio';
import { ROLE_LABELS, TERMS } from '@shared/terms';
import { SHERIFF_HALF_VOTES, formatHalfVotes } from '@shared/votes';

type Rules = NonNullable<Scene['rules']>;

function card(title: string, page: Rules['page'], rows: Rules['rows'], note: string) {
  const lines = rows.map(([label, detail]) => label + '　' + detail);
  return {
    kind: 'opening' as const,
    title,
    text: [...lines, note].join('\n'),
    rules: { page, rows, note },
  };
}

const wolves = DECK.filter((r) => r === 'wolf').length;
const villagers = DECK.filter((r) => r === 'villager').length;
const gods = DECK.length - wolves - villagers;

/** 片头只读公开的标准牌组与本局胜利模式，不关联任何座位或本局结果。 */
export function ruleCards(mode: WinMode) {
  const { wolf, villager, witch, seer, hunter } = ROLE_LABELS;
  const banish = TERMS.banish.label;
  const side = mode === 'slaughter-side';
  return [
    card(
      '九人局 · ' + (side ? TERMS.slaughterSide : TERMS.slaughterAll).label,
      1,
      [
        ['阵容', `${wolves} 名${wolf}，对阵 ${villagers} 名${villager}和 ${gods} 名神职。`],
        ['好人胜', `${villager}和神职联手，让所有${wolf}出局。`],
        [
          wolf + '胜',
          side
            ? `让神职全部出局，或让${villager}全部出局。`
            : '让所有好人出局，包括神职和' + villager + '。',
        ],
      ],
      STUDIO_WOLF_NOTE + '不能刀自己或狼队友。同一夜双方都达成胜利条件，' + wolf + '获胜。',
    ),
    card(
      '三位神职',
      2,
      [
        [seer, '每夜可查验一人，只知道对方是不是' + wolf + '。'],
        [witch, '解药、毒药各一瓶，每夜最多用一瓶，全程不能自救。'],
        [hunter, `被${wolf}杀死或被${banish}可开枪，被毒不能开枪。`],
      ],
      '同一夜既中刀又中毒，按中毒处理。',
    ),
    card(
      '警长与遗言',
      3,
      [
        [
          '警长',
          `先竞选，再公布首夜死讯。${banish}时警长一票算 ${formatHalfVotes(SHERIFF_HALF_VOTES)} 票。`,
        ],
        ['遗言', `仅限首夜被狼杀死或毒死、白天被${banish}的玩家。`],
        ['顺序', '首夜按座号从小到大说。有遗言时，先遗言再开枪。'],
      ],
      '一旦分出胜负，立即结算，跳过遗言和开枪。',
    ),
  ];
}

/** 片库仍保存三页完整规则。放映和导出共享一段短开场，详细说明在播放器内随时可查。 */
export function watchOpening(scenes: Scene[], view: Viewpoint, families = false): Scene[] {
  const [first, second, third, start] = scenes;
  if (
    first?.rules?.page !== 1 ||
    second?.rules?.page !== 2 ||
    third?.rules?.page !== 3 ||
    start?.kind !== 'opening'
  )
    return scenes;
  const { witch, hunter } = ROLE_LABELS;
  const rows: [string, string][] = [
    [witch, '全程不能自救'],
    [hunter, '中毒不能开枪'],
    ['遗言', '首夜被刀或被毒、白天被' + TERMS.banish.label],
  ];
  const note = '警长 ' + formatHalfVotes(SHERIFF_HALF_VOTES) + ' 票　·　胜负已定，直接结算';
  const focus = focusOf(view);
  const models = view === 'audience';
  const reference = [first, second, third].map(({ title, text }, index) => ({
    title,
    text: index === 0 && !text.includes(STUDIO_WOLF_NOTE) ? text + '\n' + STUDIO_WOLF_NOTE : text,
  }));
  const brief: Scene = {
    marker: first.marker,
    day: first.day,
    night: first.night,
    out: [],
    kind: 'opening',
    title: first.title,
    text: [STUDIO_WOLF_NOTE, ...rows.map((r) => r.join('　')), note].join('\n'),
    cut: {
      kind: 'brief',
      wolfRule: STUDIO_WOLF_NOTE,
      deck: `${wolves} 狼　${gods} 神　${villagers} 民`,
      seconds: 5.5,
      rows,
      note,
      reference,
    },
  };
  const lineup: Scene = {
    ...start,
    title: '参赛阵容',
    text: focus
      ? '全桌模型公开，局内只看她的底牌，结算时揭晓其他身份。'
      : models
        ? families
          ? '按座号介绍九款模型，结算时揭晓身份。'
          : '参赛模型按名称排列，结算时揭晓身份。'
        : '公开九人身份和对应模型。',
    cut: { kind: 'lineup', seconds: focus ? 4 : models && !families ? 5.5 : 7.5 },
  };
  return [lineup, brief, ...scenes.slice(4)];
}
