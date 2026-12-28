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
  const runs: { id: string; start: number; end: number }[] = [];
  for (const match of text.matchAll(pattern)) {
    const previous = runs.at(-1);
    const id = match[0].charAt(0);
    if (previous?.id === id) {
      previous.end = match.index + match[0].length;
    } else {
      runs.push({ id, start: match.index, end: match.index + match[0].length });
    }
  }
  return runs;
}

function sameSeats(source: string, target: string): boolean {
  // 常见中文省略“号”，如“4、8都上警，9能开枪”。人数、天数、票数不算座号。
  const cn = seatRuns(source, /(?<![\d第])[1-9](?![\d个人名位天晚夜轮次票张匹只头秒分瓶条点])/g);
  const jp = seatRuns(target, /(?<!\d)[1-9]番(?!目)/g);
  const spoken = new Set(jp.map(({ id }) => id));
  let index = 0;
  for (const match of cn) {
    const other = jp[index];
    const before = source.slice(0, match.end - 1);
    const after = source.slice(match.start + 1);
    if (match.id !== other?.id) {
      // 缩句可省略重复的主语，但不能遗漏整位玩家、投票目标或查验对象。
      if (
        !spoken.has(match.id) ||
        /(?:投|投给|验|查|验了|查了|出|刀)$/.test(before) ||
        /^号?(?:是|为)?(?:金水|查杀)/.test(after)
      )
        return false;
      continue;
    }
    index++;
    const wording = target.slice(other.end).split(/[。！？、,]|[1-9]番/)[0] ?? '';
    const negative = /入れな|入れちゃだめ|投票しな|吊らな|やめ|避け|外し|外す|ダメ|だめ/.test(
      wording,
    );
    if (/(?:别|不|不要|不想|不能)投给?$/.test(before) && !negative) return false;
    if (/(?:今天|我|一起|就)投给?$/.test(before) && negative) return false;
    if (/^号?(?:是|为)?金水/.test(after) && /^(?:さん)?[はがに]?黒/.test(wording)) return false;
    if (/^号?(?:是|为)?查杀/.test(after) && /^(?:さん)?[はがに]?白/.test(wording)) return false;
  }
  return index === jp.length;
}

/** 两稿来自同一次决定。只拒绝配音，绝不因缺稿或错号而改变中文动作。 */
export function checkedJapanese(text: string, raw: string | undefined): string | undefined {
  let ja = raw
    ?.trim()
    .replace(/^呵[、,]/, 'ふん、')
    .replace(/(?<!\d)([1-9])(?=、(?:[1-9]、)*[1-9]番)/g, '$1番');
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
  if (text.includes('警徽流')) ja = ja.replaceAll('リーダーの流れ', '占う順番');
  const source = normalize(text);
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
  if (/我不是狼/.test(source) && !/じゃな|じゃない|ではな|じゃね|違|ちが/.test(target))
    return undefined;
  if (/查杀/.test(source) && !/金水|好人/.test(source) && !/黒|狼/.test(target)) return undefined;
  if (/金水/.test(source) && !/查杀|狼/.test(source) && !/白|村人/.test(target)) return undefined;
  return ja;
}

/** 随服务实例存活的短期配音稿。局内按真实事件号，赛后只接受本局实际生成过的问答。 */
export class Dialogue {
  private readonly lines = new Map<string, string>();

  record(event: EventEnvelope, ja?: string): void {
    const line = event.payload as { seat: number; text: string };
    this.remember(event.gameId, event.seq, line.seat, line.text, ja);
  }

  remember(gameId: string, seq: number, seat: number, text: string, ja?: string): void {
    const checked = checkedJapanese(text, ja);
    if (checked === undefined) return;
    this.lines.set(JSON.stringify([gameId, seq, seat, text.trim()]), checked);
    if (this.lines.size > 512) this.lines.delete(this.lines.keys().next().value as string);
  }

  lookup(gameId: string, seq: number, seat: number, text: string): string | undefined {
    if (seq > 0 && Object.hasOwn(SCRIPTED_LINES_JA, text)) return SCRIPTED_LINES_JA[text];
    return this.lines.get(JSON.stringify([gameId, seq, seat, text.trim()]));
  }
}
