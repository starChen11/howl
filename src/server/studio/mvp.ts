import { z } from 'zod';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import { countVotes, tallyCountedVotes } from '@shared/votes';
import { bilingualConfig, type LlmConfig } from '../llm/config';
import { completeText, type CompleteTextFn } from '../llm/complete-text';
import { awardMessages, awardRecord, type Juror } from '../llm/prompts/mvp';
import type { PostmortemHistory } from '../llm/prompts/postmortem';
import { ModelAnswerSchema } from '../postmortem';
import { checkedJapanese } from '../voice/dialogue';
import type { ReviewLine } from './review';
import { capture, type RecordingJournal } from './journal';

interface AwardOptions {
  journal?: RecordingJournal;
  gameId: string;
  cast: Juror[];
  context: string;
  history: PostmortemHistory;
  signal: AbortSignal;
  progress: (stage: string) => void;
  configFor?: (seat: SeatId) => LlmConfig;
}

const ballot = z.strictObject({ target: z.literal(SEAT_IDS) });
const demoSpeech = {
  'char-01': '哎呀，连奖都给我啦？下次也要这么宠我哦。',
  'char-02': '原来我小声说的那句，你们都有在听。谢谢。',
  'char-03': '拿到啦！下局也一起冲呀！',
  'char-04': '我还想再核一次票……嗯，这回我真的没数错。',
  'char-05': '奖我收下了。刚才肯听我说完，谢谢你们。',
  'char-06': '哼，这下服气了吧？下局也尽管来挑战我。',
  'char-07': '能和大家一起把话说开，我就已经很高兴啦。',
  'char-08': '原来你们这么信我呀。下次还敢吗？',
  'char-09': '这份奖我收啦！下把换我给姐妹们撑腰。',
};

/** 全桌独立投票。只在集齐九张有效票之后通知获奖者，不改变对局胜负或复盘责任票。 */
export async function recordMvp(
  options: AwardOptions,
  complete: CompleteTextFn = completeText,
): Promise<ReviewLine[]> {
  const { cast, gameId, configFor, signal, progress, history } = options;
  const actors = new Map(cast.map((actor) => [actor.seat, actor]));
  if (
    cast.length !== SEAT_IDS.length ||
    actors.size !== SEAT_IDS.length ||
    history.length !== SEAT_IDS.length ||
    !SEAT_IDS.every((seat) => history.some((row) => row.seat === seat))
  )
    throw new Error('本局 MVP 需要完整阵容和九组复盘问答');
  function actorAt(seat: SeatId) {
    const actor = actors.get(seat);
    if (!actor) throw new Error('缺少本局评奖席位');
    return actor;
  }
  const record = awardRecord(options.context, history);
  async function ask(
    actor: Juror,
    config: LlmConfig,
    result?: { winners: SeatId[]; votes: number },
  ) {
    const raw = await complete(
      result ? bilingualConfig(config) : config,
      awardMessages(actor, record, result, config.studio?.family, config.studio?.table),
      { gameId, seat: actor.seat, phase: 'POSTMORTEM', task: result ? 'speech' : 'vote', signal },
    );
    signal.throwIfAborted();
    return JSON.parse(raw) as unknown;
  }

  const votes = [];
  for (const seat of SEAT_IDS) {
    signal.throwIfAborted();
    progress('本局 MVP 投票 · ' + seat + ' / 9');
    const actor = actorAt(seat);
    const target = configFor
      ? await capture(
          options.journal,
          'mvp/' + seat,
          async () => ballot.parse(await ask(actor, configFor(seat))).target,
        )
      : seat === 9
        ? 4
        : seat % 2
          ? 2
          : 3;
    votes.push({ seat, target });
  }
  // 与局内放逐不同，警长在赛后也只有一票。
  const counted = countVotes(votes, null);
  const tally = tallyCountedVotes(counted);
  const top = tally[0]?.votes;
  if (!top) throw new Error('没有有效的 MVP 票');
  const winners = tally.filter((t) => t.votes === top).map((t) => t.target);
  const lines: ReviewLine[] = [
    {
      kind: 'mvp',
      board: { kind: 'vote', votes: counted },
      text:
        votes.map(({ seat, target }) => seat + '→' + target).join('  ') +
        '\n' +
        winners.map((s) => s + ' 号').join('、') +
        (winners.length > 1 ? '各得 ' : '获得 ') +
        top +
        ' 票，' +
        (winners.length > 1 ? '并列' : '当选') +
        '本局 MVP。',
    },
  ];
  for (const seat of winners) {
    signal.throwIfAborted();
    progress('MVP 获奖感言 · ' + seat + ' 号');
    const actor = actorAt(seat);
    if (!configFor) {
      lines.push({ kind: 'acceptance', seat, text: demoSpeech[actor.character] });
      continue;
    }
    const config = configFor(seat);
    const { text, speechJa, delivery } = await capture(
      options.journal,
      'acceptance/' + seat,
      async () => ModelAnswerSchema.parse(await ask(actor, config, { winners, votes: top })),
    );
    const ja = config.studio?.family ? undefined : checkedJapanese(text, speechJa, seat);
    lines.push({
      kind: 'acceptance',
      seat,
      text,
      ...(ja
        ? { take: { ja, ...(delivery ? { delivery } : {}) } }
        : config.studio?.family && delivery
          ? { take: { delivery } }
          : {}),
    });
  }
  return lines;
}
