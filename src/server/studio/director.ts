import { CHARACTERS } from '@shared/characters';
import type { SeatId } from '@shared/domain';
import type { Reel, Scene } from '@shared/studio';
import type { Plan } from './edition';

type Speech = Scene & { seat: SeatId };
function speech(s?: Scene): s is Speech {
  return s?.kind === 'speech' && !s.night && !!s.seat;
}

// 只认相邻、点名、反向回应的问答。跨阶段、无人回应、含糊的同桌发言不拼成对质。
function exchanges(reel: Reel) {
  const pairs: { ask: Speech; reply: Speech; quote: string; score: number }[] = [];
  for (const [i, ask] of reel.scenes.entries()) {
    const reply = reel.scenes[i + 1];
    if (
      !speech(ask) ||
      !speech(reply) ||
      ask.seat === reply.seat ||
      ask.day !== reply.day ||
      ask.title !== reply.title ||
      !reply.text.includes(ask.seat + '号')
    )
      continue;
    const question = ask.text
      .split(/(?<=[。？！!?])/u)
      .find((line) => line.includes(reply.seat + '号') && /[？?]$/.test(line));
    if (!question || Array.from(question).length > 32) continue;
    const score =
      (ask.sheriff === ask.seat ? 4 : 0) +
      Number(ask.day > 1) +
      Number(/[投票验]/.test(reply.text));
    pairs.push({ ask, reply, quote: question, score });
  }
  return pairs.sort((a, b) => b.score - a.score);
}

function nominees(vote?: Scene) {
  if (vote?.board?.kind !== 'vote') return [];
  return vote.board.votes.flatMap((v) => (typeof v.target === 'number' ? [v.target] : []));
}

/** 选题只读观众可见的局内投影。即便换掉所有底牌、心声和私下行动，悬疑版也应选出同一组镜头。 */
export function direct(publicGame: Reel): Plan {
  const { cast, scenes } = publicGame;
  const highlight = exchanges(publicGame)[0];
  const vote = scenes.find((s) => s.board?.kind === 'vote' && s.title.startsWith('放逐'));
  const speeches = scenes.filter(speech);
  const important = Array.from(
    new Set([
      ...(highlight ? [highlight.ask.seat, highlight.reply.seat] : []),
      ...scenes.flatMap((s) => (s.board?.kind === 'final' && s.sheriff ? [s.sheriff] : [])),
      ...nominees(vote),
      ...speeches.map((s) => s.seat),
      ...cast.map((a) => a.seat),
    ]),
  );
  const names = important.slice(0, 2).map((seat) => {
    const a = cast.find((actor) => actor.seat === seat);
    return a ? CHARACTERS[a.character].name : seat + ' 号';
  });
  const plan: Plan = {
    faces: important.slice(0, 2),
    title: highlight ? '这一句，怎么接？' : vote ? '这一票投给谁' : '月夜九人局',
    hook: highlight
      ? '留心她的回答。换作你，会相信吗？'
      : vote
        ? '先记住一张票，看看谁会改主意。'
        : '九个人坐在一起，你愿意相信谁？',
    outro: names[0] + '和' + names[1] + '再遇见，你想看她们联手，还是交锋？',
    thoughts: [],
    interview: important.slice(0, 4),
  };
  if (highlight) {
    const { ask, reply, quote } = highlight;
    plan.details = new Map([
      [reply.marker, { label: '上一位的追问', quotes: [{ source: ask, text: quote }] }],
    ]);
    plan.thoughts.push(reply);
    plan.replay = reply;
    plan.choice = { before: reply, title: '换你来回答', question: quote };
  } else {
    const final = scenes.findIndex((s) => s.board?.kind === 'final');
    const next = scenes[final + 1];
    if (final >= 0 && speech(next) && next.seat === next.sheriff) {
      plan.thoughts.push(next);
      plan.replay = next;
      plan.choice = {
        before: next,
        title: '警长即将归票',
        question: '你最怀疑谁？先把这个座号记下来。',
      };
    } else if (vote) {
      plan.choice = { before: vote, title: '准备揭票', question: '你会把票投给谁？' };
    }
  }
  return plan;
}
