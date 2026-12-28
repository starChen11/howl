import type { Delivery } from '../delivery';
import { ROLE_LABELS } from '@shared/terms';
import type { EventEnvelope } from '@shared/events';
import { SCRIPTED_LINES_JA } from '@shared/scripted-lines';

const NUMBER = '〇一二三四五六七八九';

function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\s/g, '')
    .replace(/[一二三四五六七八九](?=号|番)/g, (n) => String(NUMBER.indexOf(n)));
}

// 同一人连续被提到时，日语常省略重复主语，也可能把“我俩”还原成座号。
function seatRuns(text: string, pattern: RegExp) {
  const runs: { id: string; positions: number[] }[] = [];
  for (const match of text.matchAll(pattern)) {
    const previous = runs.at(-1);
    const id = match[0].charAt(0);
    if (previous?.id === id) previous.positions.push(match.index);
    else runs.push({ id, positions: [match.index] });
  }
  return runs;
}

function sameSeats(source: string, target: string): boolean {
  // 常见中文省略“号”，如“4、8都上警，9能开枪”。人数、天数、警徽的 1.5 票和第几位发言不算座号。
  const cn = seatRuns(
    source,
    /(?<![\d第])[1-9](?!\.\d+票|[\d个人名位天晚夜轮次票张匹只头秒分瓶条点])/g,
  );
  const jp = seatRuns(target, /(?<!\d)[1-9]番(?!目|手)/g);
  const spoken = new Set(jp.map(({ id }) => id));
  let index = 0;
  for (const match of cn) {
    const other = jp[index];
    const before = (pattern: RegExp) =>
      match.positions.some((at) => pattern.test(source.slice(0, at)));
    const after = (pattern: RegExp) =>
      match.positions.some((at) => pattern.test(source.slice(at + 1)));
    if (match.id !== other?.id) {
      // 缩句可省略重复的主语，但不能遗漏整位玩家、投票目标或查验对象。
      if (
        !spoken.has(match.id) ||
        before(/(?:投|投给|验|查|验了|查了|出|刀)$/) ||
        after(/^号?(?:是|为)?(?:金水|查杀)/)
      )
        return false;
      continue;
    }
    index++;
    // “别投1号，等1号说完”要在两稿的每次提及中查找否定，不能只看最后一句。
    const clauses = other.positions.map(
      (at) => target.slice(at + 2).split(/[。！？、,]|[1-9]番/, 1)[0] ?? '',
    );
    const says = (pattern: RegExp) => clauses.some((clause) => pattern.test(clause));
    const negative = says(
      /入れ[なず]|入れちゃだめ|投票し[なず]|吊ら[なず]|やめ|避け|外し|外す|ダメ|だめ/,
    );
    if (
      before(/(?:别|不|不要|不想|不能)投给?$/) &&
      (!negative || says(/入れてね|入れよう|投票しよう/))
    )
      return false;
    if (before(/(?:今天|我|一起|就)投给?$/) && negative) return false;
    if (after(/^号?(?:是|为)?金水/) && says(/^(?:さん)?[はがに]?黒/)) return false;
    if (after(/^号?(?:是|为)?查杀/) && says(/^(?:さん)?[はがに]?白/)) return false;
  }
  return index === jp.length;
}

/** 两稿来自同一次决定。只拒绝配音，绝不因缺稿或错号而改变中文动作。 */
export function checkedJapanese(
  text: string,
  raw: string | undefined,
  speaker?: number,
): string | undefined {
  let ja = raw
    ?.trim()
    .replace(/^呵[、,]/, 'ふん、')
    // 只补全有明确日语语境的座号，随后仍要核对每位玩家和投票方向。
    .replace(/(?<!\d)([1-9])号(?=[はがものをにへとで白黒]|から|なら)/g, '$1番')
    .replace(/(?<!\d)[1-9](?:、[1-9])+(?:番|(?=[がはもをにのと]))/g, (list) =>
      list.replace(/番$/, '').replace(/[1-9]/g, '$&番'),
    );
  // 警徽流里的箭头是验人次序，换成可读的停顿。投票箭头含义不同，不能照此处理。
  if (text.includes('警徽流')) {
    ja = ja
      ?.replaceAll('リーダーの流れ', '占う順番')
      .replace(/(占[^\d。！？]{0,8}[1-9]番)\s*→\s*(?=[1-9]番)/g, '$1、次に');
  }
  if (/等同|等于/.test(text)) ja = ja?.replace(/(?<=\p{L})[＝=](?=\p{L})/gu, 'イコール');
  if (text.includes('金水')) ja = ja?.replaceAll('金水', '白判定');
  if (text.includes('好人')) ja = ja?.replaceAll('好人', '村側');
  if (text.includes('追问')) ja = ja?.replaceAll('追问', '追及');
  if (
    !ja ||
    ja.length > 1000 ||
    !/[ぁ-んァ-ヴ]/.test(ja) ||
    /[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{P}\sー〜0-9０-９]/u.test(ja) ||
    /[<>{}\[\]#]|https?:|speechJa|reason|推理过程|号玩家/.test(ja)
  )
    return undefined;
  // 只在原话出现相应术语时修正模型给出的字面直译。
  if (/跳神|神职/.test(text)) ja = ja.replace(/神(?=(?:は|を|とは)?名乗)/g, '役職');
  const source = normalize(text);
  // 模型有时把句首的“我”说成发言者自己的座号。仅还原句首主语，绝不替换投票等宾语。
  if (speaker !== undefined && source.startsWith('我') && !source.includes(String(speaker))) {
    ja = ja.replace(
      /^((?:[^0-9０-９]{1,12}[。、])?)([1-9])番(?:の私)?(?=は|も|が)/,
      (part, intro: string, id: string) => (Number(id) === speaker ? intro + '私' : part),
    );
  }
  // 日语的「一番」也表示“最”，例如「今一番怪しい」。座号约定使用阿拉伯数字。
  const target = normalize(ja);
  if (
    !sameSeats(source, target) &&
    !(ja.includes('一番') && sameSeats(source, normalize(ja.replace(/一番(?!さん)/g, '最も'))))
  )
    return undefined;
  if (/[0-9]号|(?:いち|に|さん|よん|ご|ろく|なな|はち|きゅう)ばん/.test(target)) return undefined;
  // 防止口语稿额外报身份、把单一查验结果说反或把自辩念成认狼。
  for (const [jp, zh] of [
    [/占い師/, /预言|验|查|占卜|对跳|悍跳/],
    [/魔女/, new RegExp(ROLE_LABELS.witch + '|毒|药|解救')],
    [/ハンター|狩人/, new RegExp(ROLE_LABELS.hunter + '|开枪|带走')],
    [/人狼|狼/, /狼|查杀|悍跳|匪|黑/],
  ] as const)
    if (jp.test(target) && !zh.test(source)) return undefined;
  // “没说验过”不等于“没说是白”，后者擅自增加了查验结果。
  if (
    /没(?:有)?说(?:自己)?[验查]过/.test(source) &&
    !/金水|查杀|好人|狼|白|黑/.test(source) &&
    /[白黒](?:と|って)?は?言ってな/.test(target)
  )
    return undefined;
  if (/我不是狼/.test(source) && !/じゃな|じゃない|ではな|じゃね|違|ちが/.test(target))
    return undefined;
  if (/查杀/.test(source) && !/金水|好人/.test(source) && !/黒|狼/.test(target)) return undefined;
  if (/金水/.test(source) && !/查杀|狼/.test(source) && !/白|村人/.test(target)) return undefined;
  return ja;
}

/** 随服务实例存活的短期配音稿。局内按真实事件号，赛后只接受本局实际生成过的问答。 */
export class Dialogue {
  private readonly lines = new Map<string, { ja: string; delivery?: Delivery }>();

  record(event: EventEnvelope, ja?: string, delivery?: Delivery): void {
    const line = event.payload as { seat: number; text: string };
    this.remember(event.gameId, event.seq, line.seat, line.text, ja, delivery);
  }

  remember(
    gameId: string,
    seq: number,
    seat: number,
    text: string,
    ja?: string,
    delivery?: Delivery,
  ): void {
    const checked = checkedJapanese(text, ja, seat);
    if (checked === undefined) return;
    this.lines.set(JSON.stringify([gameId, seq, seat, text.trim()]), {
      ja: checked,
      ...(delivery ? { delivery } : {}),
    });
    if (this.lines.size > 512) this.lines.delete(this.lines.keys().next().value as string);
  }

  lookup(gameId: string, seq: number, seat: number, text: string): string | undefined {
    return this.take(gameId, seq, seat, text)?.ja;
  }

  take(gameId: string, seq: number, seat: number, text: string) {
    const recorded = this.lines.get(JSON.stringify([gameId, seq, seat, text.trim()]));
    if (recorded) return recorded;
    const ja =
      seq > 0 && Object.hasOwn(SCRIPTED_LINES_JA, text) ? SCRIPTED_LINES_JA[text] : undefined;
    return ja ? { ja, delivery: undefined } : undefined;
  }
}
