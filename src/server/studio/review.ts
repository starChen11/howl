import { SEAT_IDS, type SeatId } from '@shared/domain';
import { characterIdsBySeat } from '../../character-seats';
import type { Scene } from '@shared/studio';
import type { ReplaySnapshot } from '@shared/replay';
import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { LlmConfig } from '../llm/config';
import { postmortemContextText, type PostmortemHistory } from '../llm/prompts/postmortem';
import { answerPostmortem } from '../postmortem';
import { checkedJapanese } from '../voice/dialogue';
import { recordMvp } from './mvp';
import type { Take } from './match';
import { capture, type RecordingJournal } from './journal';

export interface ReviewLine {
  kind: 'question' | 'answer' | 'verdict' | 'closing' | 'mvp' | 'acceptance';
  board?: Extract<NonNullable<Scene['board']>, { kind: 'vote' }>;
  text: string;
  seat?: SeatId;
  target?: SeatId;
  take?: Take;
}

interface ReviewOptions {
  journal?: RecordingJournal;
  snapshot: ReplaySnapshot;
  saveReview?: (lines: ReviewLine[]) => Promise<void>;
  signal: AbortSignal;
  configFor?: (seat: SeatId) => LlmConfig;
  progress: (stage: string) => void;
}

function checkedSeat(n: number): SeatId {
  const seat = SEAT_IDS.find((s) => s === n);
  if (!seat) throw new Error('无效的复盘席位');
  return seat;
}

/** 按实际问答顺序补充已发生的对话。投票时九人都只看到同一份问答。 */
export async function recordReview(options: ReviewOptions): Promise<ReviewLine[]> {
  const { snapshot, signal, configFor, progress } = options;
  const history: PostmortemHistory = [];
  const lines: ReviewLine[] = [];
  async function ask(seat: SeatId, request: PostmortemRequest) {
    signal.throwIfAborted();
    if (!configFor) return { reply: demoReply(request), takes: new Map<string, Take>() };
    const config = configFor(seat);
    const key = ['review', request.kind, request.seat, seat].join('/');
    const saved = await capture(options.journal, key, async () => {
      const takes = new Map<string, Take>();
      const reply = await answerPostmortem(
        snapshot,
        request,
        process.env,
        undefined,
        (speaker, text, raw, delivery) => {
          if (speaker !== seat) return;
          if (config.studio?.family) {
            if (delivery) takes.set(text, { delivery });
            return;
          }
          const ja = checkedJapanese(text, raw, speaker);
          if (ja) takes.set(text, { ja, ...(delivery ? { delivery } : {}) });
        },
        config,
      );
      signal.throwIfAborted();
      if (reply.kind === 'questions' && !reply.questions.length)
        throw new Error('没有收到有效的复盘问题');
      if ('text' in reply && !reply.text.trim()) throw new Error('缺少赛后发言');
      if (reply.kind === 'vote') checkedSeat(reply.target);
      return { reply, takes: [...takes] };
    });
    return { reply: saved.reply, takes: new Map(saved.takes) };
  }
  for (const seat of SEAT_IDS) {
    progress('同桌问答 · ' + seat + ' / 9');
    const questions = await ask(seat, { kind: 'questions', seat, history });
    const first = questions.reply.kind === 'questions' ? questions.reply.questions[0] : undefined;
    if (!first) throw new Error('没有收到有效的复盘问题');
    const { question } = first;
    const target = checkedSeat(first.target);
    const q = questions.takes.get(question);
    lines.push({ kind: 'question', seat, target, text: question, ...(q ? { take: q } : {}) });
    const answered = await ask(target, { kind: 'answer', seat, target, question, history });
    if (answered.reply.kind !== 'answer' || !answered.reply.text.trim())
      throw new Error('没有收到有效的复盘回答');
    const answer = answered.reply.text;
    const a = answered.takes.get(answer);
    lines.push({
      kind: 'answer',
      seat: target,
      target: seat,
      text: answer,
      ...(a ? { take: a } : {}),
    });
    history.push({ seat, target, question, answer });
  }
  progress('最大责任人投票');
  const tally = new Map<SeatId, number>();
  const votes: string[] = [];
  for (const seat of SEAT_IDS) {
    const { reply } = await ask(seat, { kind: 'vote', seat, candidates: [...SEAT_IDS], history });
    if (reply.kind !== 'vote') throw new Error('缺少复盘投票');
    const target = checkedSeat(reply.target);
    tally.set(target, (tally.get(target) ?? 0) + 1);
    votes.push(seat + '→' + target);
  }
  const top = Math.max(...tally.values());
  const finalists = SEAT_IDS.filter((s) => tally.get(s) === top);
  lines.push({
    kind: 'verdict',
    text:
      votes.join('  ') +
      '\n' +
      finalists.join('、') +
      ' 号获得最高票（' +
      top +
      ' 票），听听最后的感想。',
  });
  progress('收尾感言');
  for (const seat of finalists) {
    const speech = await ask(seat, { kind: 'speech', seat, reason: '赛后票选' });
    if (speech.reply.kind !== 'speech' || !speech.reply.text.trim())
      throw new Error('缺少赛后感言');
    const text = speech.reply.text;
    const take = speech.takes.get(text);
    lines.push({ kind: 'closing', seat, text, ...(take ? { take } : {}) });
  }
  await options.saveReview?.(lines);
  const characters = characterIdsBySeat(snapshot.seed);
  const awards = await recordMvp({
    ...(options.journal ? { journal: options.journal } : {}),
    gameId: snapshot.gameId,
    cast: SEAT_IDS.map((seat) => {
      const actor = snapshot.seats.find((a) => a.seat === seat);
      if (!actor) throw new Error('缺少复盘席位');
      return {
        seat,
        character: characters[seat],
        roleLabel: actor.roleLabel,
        personaId: actor.personaId,
      };
    }),
    context: postmortemContextText(snapshot, true),
    history,
    signal,
    progress,
    ...(configFor ? { configFor } : {}),
  });
  return [...lines, ...awards];
}

function demoReply(request: PostmortemRequest): PostmortemResponse {
  switch (request.kind) {
    case 'questions':
      return {
        kind: 'questions',
        questions: [{ target: (request.seat % 9) + 1, question: '哪一刻让你改变了判断？' }],
      };
    case 'answer':
      return { kind: 'answer', text: '看到大家的选择，我才发现自己想得太简单了。' };
    case 'vote':
      return { kind: 'vote', target: 1 };
    case 'speech':
      return { kind: 'speech', text: '好啦，这回我认！下局再来，谁都别跑。' };
  }
}
