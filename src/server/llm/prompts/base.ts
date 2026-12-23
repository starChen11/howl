import type { ProjectedContext } from '@shared/project';
import { INJECTION_NOTICE } from '@shared/injection';
import { ROLE_LABELS } from '@shared/terms';
import { personaOf, styleOf } from '@engine/personas';

import { historyLines } from './history';
import { RULES_TEXT, winConditionText } from './rules';

/**
 * 提示组装（RFC-006 §2.4）。
 *
 * 系统提示里**不出现**区分「玩家 vs AI」的措辞（AI-8 / F17）：9 个席位走同一份提示，
 * 唯一的差异是它们各自的知情清单。
 */
export function buildSystemPrompt(input: {
  /** 人格 id（RFC-009）；`null` 表示玩家席位，不加风格段。 */
  personaId: string | null;
  mode: 'slaughter-side' | 'slaughter-all';
}): string {
  const lines = [
    '你正在参与一局身份推理对局，扮演其中一个席位。',
    RULES_TEXT,
    winConditionText(input.mode),
    INJECTION_NOTICE,
    '只引用 public_utterance 标签内的公开原话。标签外的「本轮结束，无可引用的表态」只说明轮次进度，不要据此推断立场、动机或责任。',
    '回答必须是一个 JSON 对象：action 必填；需要指向某人时给 target；reason 必填，用一句话说明判断依据。',
    'action 为 speak 时，把发言原文放在 speech 字段（必填）；夜聊（chat）同样把要说的话放在 speech 字段。',
    '若你想声称身份或指认他人，可放在 claim 字段：role 取 seer/witch/hunter/villager/wolf 之一；checks 是 { target, result: wolf|not-wolf } 数组；accuses 是 { target, as: wolf|seer } 数组。',
    'reason 不超过 200 字。',
    '警徽流是接下来一至两晚的验人计划，不是站边、金水名单或身份结论。别人把某人放进警徽流，不等于他保了那个人；引用别人发言时先复述原话，不要把自己的推断当成对方的原话。',
    '发言要像场上不同的具体玩家：每段话只引用一两条最关键的原话、票型或查验结果，避免连续使用“我站 X 号”“今天全票出 X”“听后面的”这类模板句，也不要重复别人说过的整段措辞。',
  ];

  // 人格（RFC-009）：只约束**风格**，不改变合法性判断。
  if (input.personaId !== null) {
    const persona = personaOf(input.personaId);
    const style = styleOf(input.personaId);
    lines.push(
      `你的性格设定：${persona.label}（语气${persona.tone}，发言${style.targetSentences} 句左右，指认强度${style.aggression}/2）。`,
    );
    if (persona.quirk !== undefined) lines.push(`你说话时偶尔会带一句「${persona.quirk}」。`);
    lines.push('保持这个性格的说话方式，但不要因为性格而做出违反规则的选择。');
    const budget =
      style.targetSentences === 1
        ? '40–70 字、1 句'
        : style.targetSentences === 2
          ? '70–110 字、2 句'
          : '100–150 字、3 句以内';
    lines.push(
      `普通白天发言控制在${budget}：先讲结论，再给一条核心理由，最后说今天投谁；只引用最关键的一条证据。不要逐条复述整局时间线，也不要把“我先捋一下”当固定开场。`,
    );
  } else {
    lines.push(
      '普通白天发言控制在 80～140 字、最多 3 句：先讲结论，再给一条核心理由，最后说今天投谁；不要逐条复述整局时间线。',
    );
  }

  return lines.join('\n');
}

/** 待决事项的中文提示（RFC-022 的新决策点）。 */
const PENDING_HINTS: Readonly<Record<string, string>> = {
  chat: '狼聊用 chat，把话写在 speech 字段',
  'wolf-vote': '狼队投票用 kill + target 投给存活非狼席位，不要用 vote',
  'wolf-runoff': '狼队重投用 kill + target 投给并列者，不能弃权',
  check: '查验用 check + target',
  witch: '用药用 heal 或 poison + target，也可以 none',
  vote: '放逐投票用 vote + target，也可以 abstain 弃权',
  shoot: '开枪用 shoot + target，也可以不给 target 表示不开枪',
  speak: '普通发言用 speak（正文写 speech），也可以 skip',
  'sheriff-signup': '上警表态用 signup（上警）或 no-signup（不上警）',
  'sheriff-speech': '竞选发言用 speak 或 skip',
  'sheriff-withdraw': '退水用 withdraw，留在警上用 stay',
  'sheriff-vote': '警长投票用 vote 指向候选人，或 abstain 弃权',
  'sheriff-pk': 'PK 发言用 speak 或 skip',
  'sheriff-runoff': '重投用 vote，只能投并列者，不能弃权',
  'badge-transfer': '移交警徽用 vote 指向存活玩家，撕徽用 tear',
  'sheriff-order': '顺序用 order：target 是发言起点，direction 取 clockwise 或 counterclockwise',
  'sheriff-final-speech': '警长归票发言用 speak 或 skip',
  'last-words': '发表遗言用 speak；放弃遗言用 skip',
};

/** 把竞选状态渲染成一行（候选 / 警下 / 自己的身份）。 */
function sheriffLines(ctx: ProjectedContext): string[] {
  if (ctx.sheriffSeat === undefined && ctx.sheriff === undefined) return [];

  const lines: string[] = [];
  if (ctx.sheriffSeat === undefined || ctx.sheriffSeat === null) {
    lines.push('当前没有警长。');
  } else {
    lines.push(`当前警长：${ctx.sheriffSeat} 号（放逐票按 1.5 票计）。`);
  }
  if (ctx.badge === 'destroyed') lines.push('警徽已经被撕毁，本局不再有警长。');

  const election = ctx.sheriff;
  if (election !== undefined && (election.phase !== null || election.candidates.length > 0)) {
    const candidates =
      election.candidates.length === 0
        ? '无'
        : election.candidates
            .map((seat) => `${seat} 号${election.withdrawn.includes(seat) ? '（已退水）' : ''}`)
            .join('、');
    const voters = election.voters.length === 0 ? '无' : election.voters.join('、');
    lines.push(`警上候选人：${candidates}；警下投票人：${voters}。`);
    lines.push(`你自己的位置：${election.isCandidate ? '警上' : '警下'}。`);
  }
  return lines;
}

/** 发言顺序、当前轮次与“之后还有没有发言机会”。 */
function speechLines(ctx: ProjectedContext): string[] {
  const speech = ctx.speech;
  if (speech === undefined) return [];
  const seats = (list: number[]) =>
    list.length === 0 ? '无' : list.map((seat) => `${seat} 号`).join('、');
  const nextText =
    speech.next === 'DAY_SHERIFF_FINAL_SPEECH'
      ? '普通发言结束后还有一次警长归票发言，然后才进入放逐投票。'
      : speech.next === 'DAY_SHERIFF_WITHDRAW'
        ? '之后进入退水表态，不再有竞选发言。'
        : speech.next === 'DAY_SHERIFF_RUNOFF'
          ? '之后进入警长重投，不再有发言。'
          : speech.next === 'DAY_VOTE_RUNOFF'
            ? '之后进入放逐重投，不再有发言。'
            : '之后进入放逐投票，投票结束后立即入夜。';
  const lines = [
    `本阶段发言顺序：${speech.order.map((seat) => `${seat}号`).join(' → ')}。`,
    `轮次已结束：${seats(speech.spoken)}；当前该 ${speech.current === null ? '无（本阶段轮次已结束）' : `${speech.current} 号`}。`,
  ];
  if (speech.selfSpoken) {
    if (speech.sheriffFinalAfter && ctx.sheriffSeat === ctx.self.seat) {
      lines.push('你的普通发言轮次已结束，所有人轮转完毕后你还有一次警长归票发言。');
    } else {
      lines.push('你的轮次已结束，本阶段不会再轮到你。');
    }
  } else if (speech.current === ctx.self.seat) {
    lines.push(
      speech.afterCurrent.length === 0
        ? '你是本阶段最后一位发言者。'
        : `你之后还有 ${seats(speech.afterCurrent)} 发言。`,
    );
  } else if (speech.current !== null) {
    lines.push(`你还没发言，排在 ${speech.current} 号之后。`);
  }
  if (speech.sheriffFinalAfter && ctx.sheriffSeat === ctx.self.seat && ctx.phase === 'DAY_SPEECH') {
    lines.push('除当前发言外，你作为警长之后还有一次归票发言；不要把它当成投票后的发言。');
  }
  lines.push(`本阶段结束后：${nextText}`);
  return lines;
}

/** 仅给本阶段有行动权的狼显示剩余时间。 */
export function wolfClock(ctx: ProjectedContext, remainingMs: number): string | undefined {
  if (
    ctx.phase !== 'NIGHT' ||
    ctx.self.role !== 'wolf' ||
    !ctx.self.alive ||
    !Number.isFinite(remainingMs)
  )
    return;
  const label =
    ctx.pending === 'chat'
      ? '讨论'
      : ctx.pending === 'wolf-vote'
        ? '投票'
        : ctx.pending === 'wolf-runoff'
          ? '重投'
          : undefined;
  if (label === undefined) return;
  return `本轮狼队${label}剩余 ${Math.ceil(Math.max(0, remainingMs) / 1000)} 秒。`;
}

/** 把知情清单渲染成用户消息。 */
export function buildUserMessage(ctx: ProjectedContext, requireWolfChat = false): string {
  const alive = ctx.aliveSeats.join('、');
  const dead = ctx.deadSeats.length === 0 ? '无' : ctx.deadSeats.join('、');

  const lines = [
    `你是 ${ctx.self.seat} 号，身份是 ${ctx.self.role}，${ctx.self.alive ? '存活' : '已出局'}。`,
    `现在是第 ${ctx.day} 天，阶段是 ${ctx.phase}。`,
    `存活席位：${alive}；已出局：${dead}。`,
  ];
  lines.push(...sheriffLines(ctx));
  // 天亮的死亡/警徽变化要放在最前面，避免模型在长事件流里漏掉多死或撕徽。
  const lastDayStarted = [...ctx.publicEvents]
    .reverse()
    .find((event) => event.type === 'DAY_STARTED');
  if (lastDayStarted !== undefined) {
    const payload = lastDayStarted.payload as { diedLastNight: number[] };
    if (payload.diedLastNight.length > 0) {
      lines.push(
        `天亮摘要：${payload.diedLastNight.join('、')} 号出局${
          payload.diedLastNight.length > 1 ? '（多人死亡；必须分别讨论刀/毒/枪可能）' : ''
        }。`,
      );
    }
  }
  const lastBadge = [...ctx.publicEvents]
    .reverse()
    .find((event) => event.type === 'BADGE_DESTROYED' || event.type === 'BADGE_TRANSFERRED');
  if (lastBadge !== undefined) {
    lines.push(
      lastBadge.type === 'BADGE_DESTROYED'
        ? '警徽状态：警徽已被撕毁，本局没有警长。'
        : `警徽状态：警徽已移交给 ${(lastBadge.payload as { to: number }).to} 号。`,
    );
  }
  lines.push(...speechLines(ctx));

  if (ctx.phase === 'DAY_LAST_WORDS') {
    const lastWords = ctx.lastWords;
    lines.push(
      lastWords === undefined
        ? '现在是遗言阶段：首夜出局者或白天被放逐者按座位顺序发言，说完才进入后续流程。'
        : `现在是遗言阶段（${lastWords.mode === 'first-night' ? '首夜出局者' : '被放逐者'}）：${lastWords.seats.join('、')} 号按座位顺序发言；当前该 ${lastWords.current === null ? '无（轮次已结束）' : `${lastWords.current} 号`}。`,
    );
    if (ctx.self.alive === false) {
      lines.push('你已经出局；遗言是你最后一段公开发言，说完不再参与之后的投票。');
    }
  }

  if (ctx.knowledge.teammates.length > 0) {
    lines.push(`你的狼队友：${ctx.knowledge.teammates.join('、')}。`);
  }
  if (ctx.knowledge.checks.length > 0) {
    lines.push(
      `你的查验记录：${ctx.knowledge.checks
        .map(
          (check) => `${check.target} 号是 ${check.result === 'wolf' ? ROLE_LABELS.wolf : '好人'}`,
        )
        .join('；')}。`,
    );
  }
  if (ctx.knowledge.potions.heal !== 'used' || ctx.knowledge.potions.poison !== 'used') {
    lines.push(
      `你的药：解药${ctx.knowledge.potions.heal === 'used' ? '已用' : '可用'}，毒药${ctx.knowledge.potions.poison === 'used' ? '已用' : '可用'}。`,
    );
  }
  if (ctx.knowledge.knownKillTarget !== null) {
    lines.push(`你看到今晚被袭击的是 ${ctx.knowledge.knownKillTarget} 号。`);
  }
  if (ctx.knowledge.canShoot) {
    lines.push('你被出局了，现在可以开枪带走一人（也可以选择不开）。');
  }
  if (ctx.legalTargets.length > 0) {
    lines.push(
      `本阶段可以指向：${ctx.legalTargets.map((target) => (target === 'abstain' ? '弃权' : `${target} 号`)).join('、')}。`,
    );
  }
  if (ctx.sheriffOrderOptions !== undefined && ctx.sheriffOrderOptions.length > 0) {
    lines.push(
      `可选发言顺序：${ctx.sheriffOrderOptions
        .map(
          (option) =>
            `从 ${option.startSeat} 号开始（${option.direction === 'clockwise' ? '顺时针' : '逆时针'}）`,
        )
        .join('；')}。`,
    );
  }
  const pendingHint = ctx.pending === null ? undefined : PENDING_HINTS[ctx.pending];
  lines.push(
    `当前需要你做出：${ctx.pending ?? '无'} 决策${pendingHint === undefined ? '' : `（${pendingHint}）`}。`,
  );
  if (
    ctx.phase === 'NIGHT' &&
    ctx.pending === 'chat' &&
    ctx.self.role === 'wolf' &&
    ctx.self.alive
  ) {
    lines.push(
      requireWolfChat
        ? '本夜请先提出一条刀口建议或战术意见。用 action=chat，将非空意见写入 speech，先让队友看到再准备。'
        : '讨论中可以继续 chat，或输出 action=ready 表示准备完成（全员准备会提前进入投票）。',
    );
  }
  lines.push(
    '可选动作：kill、check、heal、poison、none、vote、abstain、speak、skip、shoot、expose、chat、ready。',
  );
  lines.push(
    '以上是动作全集；本阶段只使用「当前需要你做出」那行括号里指定的动作，其他阶段的动作名不要拿来替代。',
  );
  lines.push(
    '警长相关动作：signup（上警）、no-signup（不上警）、withdraw（退水）、stay（留在警上）、order（定发言顺序，需 target 与 direction）、tear（撕徽）；警下投票仍用 vote / abstain。',
  );

  lines.push(...historyLines(ctx));

  return lines.join('\n');
}
