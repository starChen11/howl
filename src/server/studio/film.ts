import { CHARACTER_IDS } from '@shared/characters';
import { publicFamilyLineup, type FamilyMap } from '@shared/studio-families';
import { randomUUID } from 'node:crypto';
import { characterIdsBySeat } from '../../character-seats';
import { SEAT_IDS, type SeatId } from '@shared/domain';
import type { GameEvent } from '@shared/events';
import type { ReplaySnapshot } from '@shared/replay';
import { phaseLabel } from '@shared/phase-labels';
import { ROLE_LABELS, TERMS } from '@shared/terms';
import { countVotes, formatHalfVotes, tallyCountedVotes } from '@shared/votes';
import {
  ReelSchema,
  focusOf,
  isStory,
  type Reel,
  type Scene,
  type StudioActor,
  type Viewpoint,
} from '@shared/studio';
import { project } from '../project';
import { replayCalendar } from '../replay/calendar';
import { buildReplaySnapshot } from '../replay/snapshot';
import type { RecordedMatch, Take } from './match';
import type { ReviewLine } from './review';
import { innerTitle, nightCard } from './night';
import { ruleCards, watchOpening } from './intro';
import { projectEdition } from './edition';
import { direct, directStory } from './director';

interface Shot {
  /** 中文节目的审片配音参考。和镜头一同落盘，不进 Reel、引擎事件或后续模型提示。 */
  delivery?: NonNullable<Take['delivery']>;
  scene: Scene;
  /** 公开、揭晓后，或仅可见席位。全知视角额外可见夜间行动及查验、用药心声。 */
  audience: 'public' | 'review' | SeatId[];
}
export interface Film {
  cast: StudioActor[];
  shots: Shot[];
}
export interface Recording {
  scene: Scene;
  phase: string;
  take?: Take;
}

export function snapshotOf(match: RecordedMatch) {
  const { state, events } = match;
  if (state.phase !== 'FINISHED') throw new Error('只有结束的对局才能制作影片');
  return buildReplaySnapshot(state, events, {
    gameId: state.gameId,
    seed: state.seed,
    finishedAt: Date.now(),
  });
}

// 让独白贴着当时的选择出现。每天每位选一次，优先保留真正改变局面的动作。
function thoughtsOf(match: RecordedMatch) {
  const choices = new Map<
    string,
    { at: number; audit: Extract<GameEvent, { type: 'AI_THOUGHT' }>; priority: number }
  >();
  for (const { at, thought, day } of match.decisions) {
    const audit = match.events[thought - 1];
    if (
      audit?.type !== 'AI_THOUGHT' ||
      audit.seq !== thought ||
      audit.payload.decisionSeq !== thought - 1
    )
      continue;
    const { seat, decisionAction: action } = audit.payload;
    if (!action || action === 'WOLF_READY' || action === 'SPEECH_SKIP') continue;
    const priority = [
      'SEER_CHECK',
      'WITCH_ACT',
      'HUNTER_SHOOT',
      'SELF_EXPOSE',
      'BADGE_TRANSFER',
    ].includes(action)
      ? 4
      : action === 'SPEECH'
        ? 3
        : action === 'WOLF_VOTE' || action === 'VOTE'
          ? 2
          : 1;
    const key = day + '/' + seat;
    if ((choices.get(key)?.priority ?? 0) < priority) choices.set(key, { at, audit, priority });
  }
  return new Map([...choices.values()].map(({ at, audit }) => [at, audit]));
}

function ballot(event: Extract<GameEvent, { type: 'VOTE_REVEALED' }>) {
  const { votes, countedVotes, sheriffSeat } = event.payload;
  const list = votes
    .map((v) => v.seat + '→' + (v.target === 'abstain' ? '弃' : v.target))
    .join('   ');
  if (!countedVotes) return list;
  const tally = tallyCountedVotes(countedVotes)
    .map((v) => v.target + ' 号 ' + formatHalfVotes(v.halfVotes) + ' 票')
    .join('　');
  return list + (tally ? '\n' + tally : '') + (sheriffSeat ? '　' + sheriffSeat + ' 号为警长' : '');
}

const notices = new Set<GameEvent['type']>([
  'DAY_STARTED',
  'SHERIFF_ELECTION_STARTED',
  'SHERIFF_CANDIDATES',
  'SHERIFF_VOTE_REVEALED',
  'SHERIFF_ELECTED',
  'SHERIFF_ELECTION_FAILED',
  'BADGE_TRANSFERRED',
  'BADGE_DESTROYED',
  'SHERIFF_ORDER_CHOSEN',
  'SPEECH_SKIPPED',
  'LAST_WORDS_SKIPPED',
  'SHERIFF_SPEECH_SKIPPED',
  'VOTE_REVEALED',
  'HUNTER_SHOOT',
  'SELF_EXPOSE',
  'PLAYER_DIED',
  'NIGHT_STARTED',
]);

/** 只保留制作需要的镜头、角色与本机音频索引，不把种子、事件流、提示、日文稿和密钥交给播放端。 */
export function assembleFilm(
  match: RecordedMatch,
  snapshot: ReplaySnapshot,
  review: ReviewLine[],
  modelFor: (seat: SeatId) => string,
  families?: FamilyMap,
) {
  const { state, events, takes } = match;
  if (state.phase !== 'FINISHED' || snapshot.gameId !== state.gameId)
    throw new Error('对局尚未完成');
  const characters = characterIdsBySeat(state.seed);
  const views = SEAT_IDS.map((observer) => project({ state, events, observer, pending: null }));
  const cast = views.map(({ self }) => ({
    seat: self.seat,
    character: characters[self.seat],
    role: self.role,
    model: modelFor(self.seat),
    ...(families ? { family: families[characters[self.seat]] } : {}),
  }));
  const publicSeqs = new Set(views[0]?.publicEvents.map((e) => e.seq));
  const privateSeqs = views.map((view) => ({
    seat: view.self.seat,
    seqs: new Set(view.privateEvents.map((e) => e.seq)),
  }));
  const timeline = new Map(snapshot.timeline.map((e) => [e.seq, e.text]));
  const thoughts = thoughtsOf(match);
  const potions = new Map(match.decisions.filter((d) => d.witch).map((d) => [d.at, d.witch]));
  const activeWolves = new Map<number, SeatId[]>();
  const shots: Shot[] = [];
  const recordings: Recording[] = [];
  const calendar = replayCalendar();
  const out = new Set<SeatId>();
  let sheriff: SeatId | undefined;
  let day = 1,
    night = true;
  function add(
    audience: Shot['audience'],
    content: Omit<Scene, 'marker' | 'out' | 'sheriff' | 'day' | 'night'>,
    phase: string,
    take?: Take,
  ) {
    const scene: Scene = {
      marker: randomUUID(),
      ...content,
      day,
      night,
      out: [...out],
      ...(sheriff ? { sheriff } : {}),
    };
    shots.push({
      scene,
      audience,
      ...(families && take?.delivery ? { delivery: take.delivery } : {}),
    });
    if (scene.seat) recordings.push({ scene, phase, ...(take ? { take } : {}) });
  }
  for (const card of ruleCards(state.mode)) add('public', card, 'NIGHT');
  add('public', { kind: 'opening', title: '第一夜', text: '九人入座，天黑请闭眼。' }, 'NIGHT');
  let withdrew: SeatId[] = [];
  for (const event of events) {
    const moment = calendar(event);
    day = moment.day;
    night = moment.phase.startsWith('NIGHT');
    const witch = potions.get(event.seq);
    const thought = thoughts.get(event.seq);
    if (thought) {
      const { seat, reason, decisionAction } = thought.payload;
      const title = witch
        ? innerTitle('witch', witch.knownKillTarget)
        : decisionAction === 'SEER_CHECK'
          ? innerTitle('seer')
          : '内心独白';
      add(
        [seat],
        { kind: 'thought', seat, text: reason, title },
        'MONOLOGUE',
        takes.get(thought.seq),
      );
    }
    const isPublic = publicSeqs.has(event.seq);
    const audience = isPublic
      ? 'public'
      : privateSeqs.filter((v) => v.seqs.has(event.seq)).map((v) => v.seat);
    // 不用药时引擎只切换阶段。这一幕只取当次决策时已经投影给本人的信息。
    if (witch) {
      const { actor, knownKillTarget, pass } = witch;
      if (pass) {
        add(
          [actor],
          nightCard({ kind: 'potion', actor, knownKillTarget, potion: 'none' }),
          'NIGHT_WITCH',
        );
      } else if (
        event.type === 'WITCH_POTION_USED' &&
        audience !== 'public' &&
        audience.includes(actor)
      ) {
        add(
          [actor],
          nightCard({ kind: 'potion', actor, knownKillTarget, ...event.payload }),
          moment.phase,
        );
      } else throw new Error('用药决定与事件不一致');
      continue;
    }
    if (event.type === 'SEER_CHECKED') {
      const actor = audience !== 'public' && audience[0];
      if (!actor) throw new Error('查验事件缺少行动者');
      add([actor], nightCard({ kind: 'check', actor, ...event.payload }), moment.phase);
      continue;
    }
    if (event.type === 'WOLF_VOTE_REVEALED') {
      const votes = event.payload.votes.map(({ seat, target }) => ({ seat, target }));
      activeWolves.set(
        day,
        votes.map((v) => v.seat),
      );
      add(
        audience,
        nightCard(
          { kind: 'nightVote', votes, ...(event.payload.tied ? { tied: event.payload.tied } : {}) },
          moment.phase === 'NIGHT_WOLF_RUNOFF',
        ),
        moment.phase,
      );
      continue;
    }
    if (event.type === 'WOLF_KILL_CHOSEN') {
      if (audience === 'public') throw new Error('夜间袭击不应公开');
      const wolves = activeWolves.get(day) ?? audience.filter((seat) => !out.has(seat));
      add(
        audience,
        nightCard({ kind: 'attack', wolves, target: event.payload.target }),
        moment.phase,
      );
      continue;
    }
    if (
      event.type === 'SPEECH' ||
      event.type === 'LAST_WORDS' ||
      event.type === 'SHERIFF_SPEECH' ||
      event.type === 'WOLF_CHAT_POSTED'
    ) {
      const { seat, text } = event.payload;
      add(
        audience,
        { kind: 'speech', title: phaseLabel(moment.phase), seat, text },
        moment.phase,
        takes.get(event.seq),
      );
      continue;
    }
    if (isPublic) {
      if (event.type === 'PHASE_CHANGED' && event.payload.to === 'DAY_SHERIFF_FINAL_SPEECH') {
        if (!sheriff) throw new Error('归票阶段缺少警长');
        add(
          'public',
          {
            kind: 'event',
            title: phaseLabel(moment.phase),
            text: sheriff + ' 号警长总结发言，随后进入' + TERMS.banish.label + '投票。',
            board: { kind: 'final' },
          },
          moment.phase,
        );
      }
      if (event.type === 'SHERIFF_ELECTED') sheriff = event.payload.seat;
      if (event.type === 'BADGE_TRANSFERRED') sheriff = event.payload.to;
      if (event.type === 'BADGE_DESTROYED') sheriff = undefined;
      if (event.type === 'DAY_STARTED')
        for (const seat of event.payload.diedLastNight) out.add(seat);
      if (event.type === 'HUNTER_SHOOT' && event.payload.target && !night)
        out.add(event.payload.target);
      if (event.type === 'PLAYER_DIED') out.add(event.payload.seat);
      if (event.type === 'SHERIFF_WITHDRAWN' && event.payload.withdraw)
        withdrew.push(event.payload.seat);
      if (
        event.type === 'PHASE_CHANGED' &&
        event.payload.from === 'DAY_SHERIFF_WITHDRAW' &&
        withdrew.length
      ) {
        add(
          'public',
          {
            kind: 'event',
            title: '竞选退水',
            text: withdrew.join('、') + ' 号退水。',
            board: { kind: 'withdrawn', seats: withdrew },
          },
          'DAY_SHERIFF_WITHDRAW',
        );
        withdrew = [];
      }
    }
    if (!notices.has(event.type)) continue;
    // 未公布的死亡不会提前改变任何角色卡。夜间行动在对应的单人和全知视角另有镜头。
    if (event.type === 'PLAYER_DIED' && !isPublic) continue;
    let text = timeline.get(event.seq);
    if (event.type === 'NIGHT_STARTED') text = '天黑请闭眼。';
    if (event.type === 'HUNTER_SHOOT')
      text =
        event.payload.seat +
        ' 号' +
        (event.payload.target ? '开枪带走 ' + event.payload.target + ' 号。' : '选择不开枪。');
    let title =
      event.type === 'NIGHT_STARTED'
        ? '入夜'
        : event.type === 'HUNTER_SHOOT'
          ? '开枪决定'
          : event.type === 'PLAYER_DIED'
            ? '出局公告'
            : phaseLabel(moment.phase);
    let board: Scene['board'];
    if (event.type === 'SHERIFF_CANDIDATES' && event.payload.candidates.length) {
      title = '警长候选人';
      board = { kind: 'candidates', seats: event.payload.candidates };
    }
    if (event.type === 'SHERIFF_ELECTED') {
      title = '当选警长';
      board = { kind: 'elected' };
    }
    if (event.type === 'SHERIFF_VOTE_REVEALED') {
      title = event.payload.round === 'runoff' ? '警长竞选 · 平票重投' : '警长竞选 · 警下投票';
      board = { kind: 'vote', votes: countVotes(event.payload.votes, null) };
    }
    if (event.type === 'VOTE_REVEALED') {
      title =
        TERMS.banish.label + '投票' + (moment.phase === 'DAY_VOTE_RUNOFF' ? ' · 平票重投' : '');
      text = ballot(event);
      const { votes, countedVotes, sheriffSeat } = event.payload;
      board = { kind: 'vote', votes: countedVotes ?? countVotes(votes, sheriffSeat ?? null) };
    }
    if (text)
      add(audience, { kind: 'event', title, text, ...(board ? { board } : {}) }, moment.phase);
  }
  night = false;
  const lastOut = state.seats.filter((s) => !s.alive && !out.has(s.seat)).map((s) => s.seat);
  for (const seat of lastOut) out.add(seat);
  if (sheriff && out.has(sheriff)) sheriff = undefined;
  const result = (lastOut.length ? lastOut.join('、') + ' 号出局 · ' : '') + snapshot.winCondition;
  const winner = snapshot.result === 'wolf' ? ROLE_LABELS.wolf : '好人';
  add('review', { kind: 'reveal', title: winner + '阵营获胜', text: result }, 'FINISHED');
  const titles = {
    question: '赛后提问',
    answer: '赛后回应',
    verdict: '角色票选 · 本局最大责任人',
    closing: '收尾感言',
    mvp: '本局 MVP',
    acceptance: 'MVP 获奖感言',
  };
  for (const entry of review) {
    const { take, ...content } = entry;
    add(
      'review',
      { ...content, title: titles[entry.kind] },
      entry.kind === 'acceptance' ? 'MVP_SPEECH' : 'POSTMORTEM',
      take,
    );
  }
  return { film: { cast, shots } satisfies Film, recordings };
}

/** 模型的可见性不随结算改变。身份在 review 第一帧统一揭晓。 */
export function projectFilm(film: Film, view: Viewpoint, part: 'game' | 'review'): Reel {
  if (isStory(view)) {
    const id = focusOf(view);
    if (!id) throw new Error('缺少主角');
    const game = projectFilm(film, id, 'game');
    const review = part === 'review' ? projectFilm(film, id, 'review') : undefined;
    return projectEdition(
      film,
      'story',
      game,
      review,
      directStory(projectFilm(film, 'audience', 'game'), id, review),
    );
  }
  if (view === 'strategy' || view === 'suspense') {
    const publicGame = projectFilm(film, 'audience', 'game');
    const game = view === 'strategy' ? projectFilm(film, 'all', 'game') : publicGame;
    const review = part === 'review' ? projectFilm(film, 'audience', 'review') : undefined;
    return projectEdition(film, view, game, review, direct(publicGame, review));
  }
  const focal = film.cast.find((actor) => actor.character === view)?.seat;
  const god = view === 'roles' || view === 'all';
  const reveal = part === 'review';
  // 家族和定版音色都能认出型号。匿名角色使用按座位分配的占位 ID，不能从配置顺序反查。
  const anonymous = CHARACTER_IDS.filter((id) => id !== view);
  const cast: StudioActor[] = film.cast.map(({ seat, character, role, model, family }) => {
    const visible = view === 'audience' || view === 'all' || focal === seat;
    const alias = family && !visible ? anonymous.shift() : character;
    if (!alias) throw new Error('匿名角色数量不符');
    return {
      seat,
      character: alias,
      ...(reveal || god || focal === seat ? { role } : {}),
      ...(visible ? { model } : {}),
      ...(family ? { family: visible ? family : ('hidden' as const) } : {}),
    };
  });
  const scenes: Scene[] = [];
  for (const { scene, audience } of film.shots) {
    if (scene.kind === 'thought') {
      // 旧片库同样保留了本人的夜间录音。只对全知视角放开两种夜间独白。
      const role = film.cast.find((a) => a.seat === scene.seat)?.role;
      const skill = scene.night && (role === 'seer' || role === 'witch');
      if (reveal || !scene.seat || !Array.isArray(audience) || !audience.includes(scene.seat))
        continue;
      if (scene.seat !== focal && !(god && skill)) continue;
    }
    if (reveal) {
      if (audience === 'review') scenes.push(scene);
    } else if (
      audience === 'public' ||
      (Array.isArray(audience) && (god || (focal && audience.includes(focal))))
    )
      scenes.push(scene);
  }
  const projected = ReelSchema.parse({
    cast,
    scenes: reveal ? scenes : watchOpening(scenes, view, publicFamilyLineup(cast)),
  });
  for (const scene of projected.scenes) {
    if (scene.audio && cast.find((a) => a.seat === scene.seat)?.family === 'hidden')
      delete scene.audio;
  }
  return projected;
}
