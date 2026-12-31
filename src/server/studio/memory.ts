import { z } from 'zod';
import { ModelIdSchema, StudioProgressSchema } from '@shared/studio';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import { FAMILIES, familyOf, type Family } from '@shared/studio-families';
import type { MetaStore } from '../store/meta-store';
import { projectFilm, type Film } from './film';

// 往期只带回可核对的关系、话题和词表短语。自由文本、旧座号、身份、声线和推理记录均不进入下一局。
const banter = [
  '奶茶',
  '记账',
  '好话',
  '心眼',
  '台阶',
  '嘴硬',
  '记仇',
  '道歉',
  '买卖',
  '打赌',
] as const;
const topics = [
  ...banter,
  '改票',
  '改口',
  '退水',
  '归票',
  '警徽流',
  '警徽',
  '发言顺序',
  '平票',
  '遗言',
] as const;
// 只认完整的短分句，且须逐字命中有限词表。不能由“提过”推断谁请客、谁已兑现。
const remarks = z.enum(
  banter.flatMap((topic) =>
    ['我请', '我认', '算我的', '先记账', '先欠着', '我来还', '还算数', '我记下了'].map(
      (ending) => topic + ending,
    ),
  ),
);
const moment = z.strictObject({
  marker: z.uuid(),
  actor: ModelIdSchema,
  peer: ModelIdSchema.optional(),
  kind: z.enum(['speech', 'campaign', 'banish', 'question', 'answer']),
  topics: z.array(z.enum(topics)).max(2),
  remark: remarks.optional(),
});
export const MEMORY_LIMIT = 5;
export const HistorySchema = z
  .array(
    z.strictObject({
      id: z.uuid(),
      moments: z.array(moment),
    }),
  )
  .max(MEMORY_LIMIT);
export type History = z.infer<typeof HistorySchema>;
type Moment = z.infer<typeof moment>;
type Member = { seat: SeatId; model: string; family?: Family };

function identity(model: string) {
  return model.trim().toLowerCase().replace(/^.*\//, '');
}

/** 只用完整的公开放映和揭晓后的问答。不能把“某人提起过谁”猜成她们对过话。 */
export function publicMemories(film: Film): Moment[] {
  const game = projectFilm(film, 'audience', 'game');
  const review = projectFilm(film, 'audience', 'review');
  const people = new Map<SeatId, string>();
  for (const { seat, model } of game.cast) {
    if (!model || !ModelIdSchema.safeParse(model).success) return [];
    people.set(seat, identity(model));
  }
  if (people.size !== SEAT_IDS.length || new Set(people.values()).size !== SEAT_IDS.length)
    return [];
  if (
    !review.scenes.some((s) => s.kind === 'mvp') ||
    !review.scenes.some((s) => s.kind === 'acceptance')
  )
    return [];
  const memories: Moment[] = [];
  function add(
    marker: string,
    seat: SeatId,
    target: SeatId | undefined,
    kind: Moment['kind'],
    text = '',
  ) {
    const actor = people.get(seat);
    const peer = target && people.get(target);
    if (!actor || (kind !== 'speech' && !peer) || actor === peer) return;
    const tags = topics
      .filter((t) => text.includes(t) && !(t === '警徽' && text.includes('警徽流')))
      .slice(0, 2);
    if (kind === 'speech' && !tags.length) return;
    const remark =
      kind === 'speech' &&
      text
        .split(/[，,。！!；;…\n]/u)
        .map((phrase) => phrase.trim().replace(/^[1-9]号\s*/u, ''))
        .find(
          (phrase) =>
            remarks.options.includes(phrase) && tags.some((tag) => phrase.startsWith(tag)),
        );
    memories.push({
      actor,
      ...(peer ? { peer } : {}),
      marker,
      kind,
      topics: tags,
      ...(remark ? { remark } : {}),
    });
  }
  const asked = new Set<SeatId>();
  for (const [i, q] of review.scenes.entries()) {
    if (q.kind !== 'question' || !q.seat || !q.target) continue;
    const answer = review.scenes[i + 1];
    if (answer?.kind !== 'answer' || answer.seat !== q.target || answer.target !== q.seat) continue;
    asked.add(q.seat);
    add(q.marker, q.seat, q.target, 'question', q.text);
    add(answer.marker, q.target, q.seat, 'answer', answer.text);
  }
  if (asked.size !== SEAT_IDS.length) return [];
  for (const { marker, board, title, night, kind: scene, seat: speaker, text } of game.scenes) {
    if (night) continue;
    // 发言里即使出现其他人名，也不猜测谈话对象。只有正式问答和投票才有明确的双方。
    if (scene === 'speech' && speaker) add(marker, speaker, undefined, 'speech', text);
    if (board?.kind !== 'vote') continue;
    const kind = title.startsWith('警长竞选')
      ? 'campaign'
      : title.startsWith('放逐投票')
        ? 'banish'
        : undefined;
    if (!kind) continue;
    for (const { seat, target, halfVotes } of board.votes) {
      if (target !== 'abstain' && halfVotes > 0) add(marker, seat, target, kind);
    }
  }
  return memories;
}

/** 只从同一片库的已完成正局取材。失败、中断后仅存比赛的半成品和离线演示都不算。 */
export async function readHistory(
  store: Pick<MetaStore, 'get' | 'keys'>,
  prefix: string,
): Promise<History> {
  const candidates = [];
  for (const key of await store.keys(prefix)) {
    if (!key.startsWith(prefix) || !/^[a-f0-9-]+$/.test(key.slice(prefix.length))) continue;
    const parsed = StudioProgressSchema.safeParse(await store.get(key));
    if (parsed.success && !parsed.data.demo && parsed.data.status === 'ready')
      candidates.push({ key, ...parsed.data });
  }
  const result: History = [];
  for (const { key, id } of candidates.sort((a, b) => b.created - a.created)) {
    if (result.length === MEMORY_LIMIT) break;
    const film = await store.get<Film>(key + '.film');
    if (!film) continue;
    const moments = publicMemories(film);
    if (moments.length) result.push({ id, moments });
  }
  return result;
}

function describe(m: Moment, actor: string, peer?: string) {
  if (m.kind === 'speech')
    return (
      actor + (m.remark ? '白天说过“' + m.remark + '”' : '在白天公开提过' + m.topics.join('和'))
    );
  if (m.kind === 'campaign') return actor + '在警长竞选中投过' + peer + '一票';
  if (m.kind === 'banish') return actor + '在放逐投票中投过' + peer + '一票';
  const action = m.kind === 'question' ? '追问' : '回答';
  return actor + '在赛后' + action + peer + (m.topics.length ? '时提到' + m.topics.join('和') : '');
}

interface Memory {
  note: string;
  topics: string[];
  participants: SeatId[];
  marker: string;
  game: string;
}

export interface TableContext {
  roster: string;
  seats: Partial<Record<Family, SeatId>>;
  family?: Family;
  self: SeatId;
  witnessed: Set<string>;
  memories: Memory[];
}

/** 整桌共用一份公开见闻。型号只决定当时在场与否、谁做过什么，不能限制谁知道。 */
export function seatContext(cast: Member[], history: History) {
  const people = new Map(cast.map((a) => [identity(a.model), a]));
  const name = (a: Member) => (a.family ? FAMILIES[a.family].name : '本局' + a.seat + '号');
  const roster = cast.every((a) => a.family)
    ? '本局公开座次　' + cast.map((a) => a.seat + '号 ' + name(a)).join('、')
    : '';
  const seats: TableContext['seats'] = {};
  for (const a of cast) if (a.family) seats[a.family] = a.seat;
  function pastName(model: string) {
    const current = people.get(model);
    if (current) return name(current);
    const family = familyOf(model);
    if (family) return '往期的' + FAMILIES[family].name + (seats[family] ? '（另一型号）' : '');
    return '一位往期选手';
  }
  const ranked = history.flatMap(({ id, moments }, age) =>
    moments.map((m) => {
      const participants = [m.actor, m.peer].flatMap((model) => {
        const person = model && people.get(model);
        return person ? [person.seat] : [];
      });
      const vivid = banter.filter((tag) => m.topics.includes(tag));
      // 同一人白天和复盘都提过的细节，通常比只提过一次的内容更能唤起共同记忆。
      const callbacks =
        m.kind === 'question' || m.kind === 'answer'
          ? vivid.filter((tag) =>
              moments.some(
                (s) => s.kind === 'speech' && s.actor === m.actor && s.topics.includes(tag),
              ),
            )
          : [];
      const recalled = new Map<string, string>();
      if (m.kind === 'question' || m.kind === 'answer') {
        for (const line of moments) {
          if (line.kind !== 'speech' || !line.remark || recalled.has(line.actor)) continue;
          if (line.actor !== m.actor && line.actor !== m.peer) continue;
          if (vivid.some((tag) => line.remark?.startsWith(tag))) {
            recalled.set(line.actor, describe(line, pastName(line.actor)));
          }
        }
      }
      const score =
        (vivid.length ? 5 + vivid.length : m.topics.length ? 2 : 0) +
        callbacks.length +
        recalled.size +
        participants.length -
        age;
      const memory: Memory = {
        note:
          describe(m, pastName(m.actor), m.peer && pastName(m.peer)) +
          (recalled.size
            ? '。' + [...recalled.values()].join('，')
            : callbacks.length
              ? '，' + pastName(m.actor) + '白天也提过' + callbacks.join('和')
              : ''),
        participants,
        topics: m.topics,
        marker: m.marker,
        game: id,
      };
      return { score, memory };
    }),
  );
  const memories = ranked.sort((a, b) => b.score - a.score).map((r) => r.memory);
  const contexts = new Map<SeatId, TableContext>();
  for (const self of cast) {
    // 每场九位都完成一轮提问，名单来自完整问答，与当时是否提前出局无关。
    const witnessed = new Set(
      history
        .filter(({ moments }) =>
          moments.some((m) => m.kind === 'question' && m.actor === identity(self.model)),
        )
        .map((h) => h.id),
    );
    contexts.set(self.seat, {
      roster,
      seats,
      self: self.seat,
      witnessed,
      ...(self.family ? { family: self.family } : {}),
      memories,
    });
  }
  return { contexts, games: history.length };
}
