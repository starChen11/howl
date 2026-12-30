import { ROLE_LABELS } from '@shared/terms';
import { studioName } from '@shared/studio-families';
import type { CharacterId } from '@shared/characters';
import type { SeatId } from '@shared/domain';
import type { Reel, Scene } from '@shared/studio';
import type { Plan } from './edition';
import { badgeDispute } from './badge';

const seerClaim = new RegExp(
  `^(?:我(?:是|才是)${ROLE_LABELS.seer}[，,。！!]?|我)?(?:昨晚|昨夜|首夜|第一[晚夜])?我?(?:查验|查杀|验|查)(?:过|了|的是|的)?[1-9]号`,
);
const hunterClaim = new RegExp(`我(?:是|才是|就是)${ROLE_LABELS.hunter}`);
const witchSave = new RegExp(
  `^我(?:是${ROLE_LABELS.witch}[，,])?(?:首夜|第一[晚夜]|昨晚|昨夜)?救(?:了|的是)?([1-9])号`,
);

type Speech = Scene & { seat: SeatId };
type Cited = { source: Speech; text: string };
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
      !reply.text.replace(/\s/g, '').includes(ask.seat + '号')
    )
      continue;
    const question = ask.text
      .split(/(?<=[。？！!?])/u)
      .find((line) => line.replace(/\s/g, '').includes(reply.seat + '号') && /[？?]$/.test(line));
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

const sentences = (s: Speech) => s.text.split(/(?<=[。？！!?])/u).map((line) => line.trim());

// 只把本人公开声称的查验当成发言摘录，绝不查验她的底牌。保留完整句，包括语气和限定条件。
function podium(speeches: Speech[]) {
  const claims: Cited[] = [];
  for (const source of speeches) {
    if (source.title !== '竞选发言' || claims.some((c) => c.source.seat === source.seat)) continue;
    const text = sentences(source).find((line) => {
      const clean = line.replace(/\s/g, '');
      return (
        Array.from(line).length <= 32 &&
        !/[？?]/.test(line) &&
        seerClaim.test(clean) &&
        /(金水|查杀|好人|是(?:个)?狼)/.test(clean)
      );
    });
    if (text) claims.push({ source, text });
  }
  return claims;
}

// 台上有人逐字引用、且点到了原发言人时，才在旁边放回原句。每条只提示一次。
function references(speeches: Speech[], details: NonNullable<Plan['details']>) {
  const shown = new Set<string>();
  const days = new Set<number>();
  for (const [i, reply] of speeches.entries()) {
    if (days.has(reply.day) || details.has(reply.marker)) continue;
    for (const match of reply.text.matchAll(/[“「"]([^”」"\n]{3,14})[”」"]/gu)) {
      const term = match[1];
      if (!term || shown.has(term)) continue;
      const prior = speeches
        .slice(0, i)
        .filter(
          (s) =>
            s.seat !== reply.seat &&
            s.text.includes(term) &&
            reply.text.replace(/\s/g, '').includes(s.seat + '号'),
        );
      if (new Set(prior.map((s) => s.seat)).size !== 1) continue;
      const source = prior[0];
      if (!source) continue;
      const text = sentences(source).find(
        (line) => line.includes(term) && Array.from(line).length <= 32,
      );
      if (!text) continue;
      if (
        Array.from(details.values()).some((d) =>
          d.quotes.some((q) => q.source === source && q.text === text),
        )
      )
        continue;
      details.set(reply.marker, {
        label: '第 ' + source.day + ' 天 · 当时的原话',
        quotes: [{ source, text }],
      });
      days.add(reply.day);
      shown.add(term);
      break;
    }
  }
}

/** 结算后才比较问答。优先主线双方的提问和回应，再考虑新人物、具体行动及长度。 */
function interviews(review: Reel, important: SeatId[], focal?: SeatId) {
  const names = new Set<SeatId>(),
    targets = new Set<SeatId>();
  const pairs = review.scenes.flatMap((q, index) => {
    const answer = review.scenes[index + 1];
    if (
      q.kind !== 'question' ||
      !q.seat ||
      !q.target ||
      answer?.kind !== 'answer' ||
      answer.seat !== q.target ||
      answer.target !== q.seat
    )
      return [];
    const weight = (seat: SeatId) =>
      important.slice(0, 2).includes(seat) ? 5 : important.slice(0, 4).includes(seat) ? 2 : 0;
    const score =
      (q.seat === focal ? 50 : q.target === focal ? 12 : 0) +
      weight(q.seat) +
      weight(q.target) +
      Number(/改票|改口|开枪|[毒救验]|警徽|遗言|查杀/.test(q.text)) * 2 -
      Math.max(0, q.text.length - 46) / 8 -
      Math.max(0, answer.text.length - 80) / 12;
    return [{ seat: q.seat, target: q.target, score }];
  });
  const chosen: SeatId[] = [];
  while (chosen.length < 4 && pairs.length) {
    const score = (p: (typeof pairs)[number]) =>
      p.score +
      Number(!names.has(p.seat)) * 2 +
      Number(!names.has(p.target)) * 2 -
      Number(targets.has(p.target)) * 5;
    const next = pairs.sort((a, b) => score(b) - score(a)).shift();
    if (!next) break;
    chosen.push(next.seat);
    names.add(next.seat);
    names.add(next.target);
    targets.add(next.target);
  }
  return chosen;
}

// 以两人当时说的话制造悬念。无论后面有没有人真正开枪，开场和投票前的提示都一样。
function challenge(scenes: Scene[]) {
  for (const [i, claim] of scenes.entries()) {
    if (
      !speech(claim) ||
      claim.title !== '轮流发言' ||
      !hunterClaim.test(claim.text) ||
      !/(开枪|带走)/.test(claim.text)
    )
      continue;
    const rest = scenes.slice(i + 1);
    const at = rest.findIndex(
      (s) => s.day === claim.day && s.board?.kind === 'vote' && s.title.startsWith('放逐'),
    );
    const vote = rest[at];
    if (!vote) continue;
    const reply = rest
      .slice(0, at)
      .find(
        (s): s is Speech =>
          speech(s) &&
          s.seat !== claim.seat &&
          s.seat === s.sheriff &&
          s.text.includes(claim.seat + '号') &&
          (s.text.includes(ROLE_LABELS.hunter) || s.text.includes('开枪')),
      );
    if (reply) return { claim, reply, vote };
  }
  return undefined;
}

/** 两个相同的公开救人声明可对照，不能拿夜间用药记录来替观众判断。 */
function rescueClaims(speeches: Speech[], details: NonNullable<Plan['details']>) {
  const prior = new Map<string, Cited>();
  for (const source of speeches) {
    for (const text of sentences(source)) {
      if (text.length > 32 || /[？?]/.test(text)) continue;
      const clean = text.replace(/\s/g, '');
      const target =
        witchSave.exec(clean)?.[1] ??
        /^([1-9])号[，,]救你的(?:就)?是我/.exec(clean)?.[1] ??
        /^救(?:了)?([1-9])号的(?:就)?是我/.exec(clean)?.[1];
      if (!target) continue;
      const first = prior.get(target);
      if (first && first.source.seat !== source.seat && !details.has(source.marker)) {
        details.set(source.marker, {
          label: '都说救过 ' + target + ' 号',
          quotes: [first, { source, text }],
        });
        return;
      }
      prior.set(target, { source, text });
    }
  }
}

function earlierQuestion(speeches: Speech[], details: NonNullable<Plan['details']>) {
  for (const line of speeches) {
    if (
      line.day <= 1 ||
      details.has(line.marker) ||
      !/(首日|第一天)/.test(line.text) ||
      !/(?:反问|为什么)/.test(line.text)
    )
      continue;
    const questions = speeches
      .filter((s) => s.title === '轮流发言' && s.day === 1 && line.text.includes(s.seat + '号'))
      .flatMap((source) =>
        sentences(source)
          .filter(
            (text) =>
              text.length <= 32 &&
              /为什么.*[？?]$/.test(text) &&
              [...text.matchAll(/[1-9]号/g)].some(
                (m) => m[0] !== source.seat + '号' && line.text.includes(m[0]),
              ),
          )
          .map((text) => ({ source, text })),
      );
    if (questions.length === 1)
      details.set(line.marker, { label: '回到第一天 · 原话', quotes: questions });
  }
}

/** 选题只读观众可见的局内投影。即便换掉所有底牌、心声和私下行动，悬疑版也应选出同一组镜头。 */
export function direct(publicGame: Reel, review?: Reel): Plan {
  const { cast, scenes } = publicGame;
  const highlight = exchanges(publicGame)[0];
  const vote = scenes.find((s) => s.board?.kind === 'vote' && s.title.startsWith('放逐'));
  const speeches = scenes.filter(speech);
  const claims = podium(speeches);
  const [left, right] = claims;
  const duel = challenge(scenes);
  const badge = duel ? undefined : badgeDispute(scenes);
  const important = Array.from(
    new Set([
      ...(duel ? [duel.claim.seat, duel.reply.seat] : []),
      ...(badge ? [badge.claimant, badge.target] : []),
      ...(highlight ? [highlight.ask.seat, highlight.reply.seat] : []),
      ...claims.map((c) => c.source.seat),
      ...scenes.flatMap((s) => (s.board?.kind === 'final' && s.sheriff ? [s.sheriff] : [])),
      ...nominees(vote),
      ...speeches.map((s) => s.seat),
      ...cast.map((a) => a.seat),
    ]),
  );
  const names = important.slice(0, 2).map((seat) => {
    const a = cast.find((actor) => actor.seat === seat);
    return a ? studioName(a) : seat + ' 号';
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
    interview: review ? interviews(review, important) : important.slice(0, 4),
  };
  const details: NonNullable<Plan['details']> = new Map();
  plan.details = details;
  if (highlight) {
    const { ask, reply, quote } = highlight;
    details.set(reply.marker, { label: '上一位的追问', quotes: [{ source: ask, text: quote }] });
    const short = quote.replace(/^\s*[1-9]\s*号[，,、\s]+/u, '');
    if (Array.from(short).length >= 4 && Array.from(short).length <= 12) plan.title = short;
    plan.hook = names[0] + '问了' + names[1] + '一句。你会信她的回答吗？';
    if (!badge) plan.thoughts.push(reply);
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
  if (left && right) {
    if (!highlight || plan.title === '这一句，怎么接？') {
      plan.title = claims.length === 2 ? '两份查验，一枚警徽' : '谁的查验可信？';
      plan.hook = '竞选台上，她们都报了查验。你会投给谁？';
    }
    if (!details.has(right.source.marker))
      details.set(right.source.marker, { label: '另一位候选人说', quotes: [left] });
    const later = speeches.find(
      (s) =>
        s.day === right.source.day &&
        s.title === '轮流发言' &&
        s.seat !== left.source.seat &&
        s.seat !== right.source.seat &&
        s.text.includes(left.source.seat + '号') &&
        s.text.includes(right.source.seat + '号'),
    );
    if (later && !details.has(later.marker))
      details.set(later.marker, { label: '竞选发言 · 两种说法', quotes: [left, right] });
    plan.thoughts.push(left.source, right.source);
  }
  if (badge) {
    plan.title = '警徽算查杀吗？';
    plan.hook = '一份验人计划，一枚警徽。你会怎么读？';
    plan.choice = {
      before: badge.before,
      title: '换你来读警徽',
      question: '警徽给了 ' + badge.to + ' 号。你会因此投 ' + badge.target + ' 号吗？',
    };
    details.set(badge.claim.marker, {
      label: '前一天 · 警长的原话',
      quotes: [badge.quote],
    });
    plan.thoughts.push(badge.claim, badge.answer);
    plan.replay = badge.answer;
  }
  if (duel) {
    plan.title = '敢赌这一枪吗？';
    plan.hook = `她说自己是${ROLE_LABELS.hunter}。换作你，还会投她吗？`;
    plan.choice = {
      before: duel.vote,
      title: '你信她有枪吗？',
      question: '如果只差你这一票，你会怎么选？',
    };
    plan.thoughts.push(duel.claim, duel.reply);
    plan.replay =
      scenes.find(
        (s) =>
          s.day === duel.claim.day &&
          s.title === '开枪决定' &&
          s.text.startsWith(duel.claim.seat + ' 号开枪带走 '),
      ) ?? duel.claim;
  }
  rescueClaims(speeches, details);
  earlierQuestion(speeches, details);
  references(speeches, details);
  // 保留完整的声音和句义，只选第一轮公开疑问。优先主线当事人，不碰遗言和投票结果。
  const score = (s: Speech) =>
    (badge && s.text.includes(badge.target + '号') && s.text.includes('验') ? 8 : 0) +
    Number(plan.faces.includes(s.seat)) * 2 +
    Number(/查杀|翻牌|金水|警徽/.test(s.text) || s.text.includes(ROLE_LABELS.seer)) * 4 +
    Number(/[？?]$/.test(s.text)) -
    Array.from(s.text).length / 32;
  const opening = speeches
    .filter(
      (s) =>
        s.day === 1 &&
        s.title === '轮流发言' &&
        /[？?]/.test(s.text) &&
        s.text.length >= 14 &&
        Array.from(s.text).length <= 54,
    )
    .sort((a, b) => score(b) - score(a))[0];
  if (opening) plan.teaser = opening;
  return plan;
}
/** 单人剪辑只从公开镜头找与她有关的对话。本人已获准的心声、夜间镜头沿用角色投影。 */
export function directStory(publicGame: Reel, id: CharacterId, review?: Reel): Plan {
  const actor = publicGame.cast.find((a) => a.character === id);
  if (!actor) throw new Error('本场没有这位角色');
  const seat = actor.seat;
  const name = studioName(actor);
  const plan = direct(publicGame);
  const day = publicGame.scenes.filter(speech);
  const mentioned = (s: Speech, who: SeatId) => s.text.replace(/\s/g, '').includes(who + '号');
  const exchange = exchanges(publicGame).find((p) => p.ask.seat === seat || p.reply.seat === seat);
  const source = day.filter((s) => s.seat !== seat && mentioned(s, seat));
  const other = exchange
    ? exchange.ask.seat === seat
      ? exchange.reply.seat
      : exchange.ask.seat
    : (source.find((s) => /[？?]/.test(s.text))?.seat ??
      source[0]?.seat ??
      plan.faces.find((a) => a !== seat));
  plan.faces = other ? [seat, other] : [seat];
  plan.title = name + '的这一局';
  plan.hook = '坐到 ' + seat + ' 号的位置，你会相信谁？';
  plan.outro = '下次坐在' + name + '对面，你会怎么试探她？';
  const teaser = day.find(
    (s) =>
      s.seat === seat &&
      s.title === '轮流发言' &&
      s.day === 1 &&
      s.text.length >= 10 &&
      Array.from(s.text).length <= 54,
  );
  if (teaser) plan.teaser = teaser;
  else delete plan.teaser;
  const vote = publicGame.scenes.find(
    (s) =>
      s.title.startsWith('放逐') &&
      s.board?.kind === 'vote' &&
      s.board.votes.some((v) => v.seat === seat),
  );
  if (vote)
    plan.choice = { before: vote, title: '如果你是' + name, question: '这一轮，你会把票投给谁？' };
  else delete plan.choice;
  if (exchange && plan.details && !plan.details.has(exchange.reply.marker)) {
    plan.details.set(exchange.reply.marker, {
      label: '刚刚的追问',
      quotes: [{ source: exchange.ask, text: exchange.quote }],
    });
  }
  if (review)
    plan.interview = interviews(
      review,
      Array.from(new Set([...plan.faces, ...plan.interview])),
      seat,
    );
  return plan;
}
