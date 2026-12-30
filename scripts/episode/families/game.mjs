// 此片不接入模型。剧本只写各席要说和要做的事，谁能行动、发言顺序、票重和胜负由正式引擎决定。
import { recordMatch } from '../../../src/server/studio/match.ts';
import { assembleFilm, projectFilm, snapshotOf } from '../../../src/server/studio/film.ts';
import { countVotes, tallyCountedVotes } from '../../../src/shared/votes.ts';
import { main } from '../../voice-audition/families/cast.mjs';
import * as lines from './script.mjs';

const names = (s) => main[s - 1].name;
const signups = [2, 3, 5];
const forSheriff = { 1: 5, 4: 5, 6: 2, 7: 5, 8: 3, 9: 5 };
const ballots = [
  { 1: 2, 2: 3, 3: 2, 4: 3, 5: 3, 6: 3, 7: 1, 8: 2, 9: 2 },
  { 1: 9, 4: 1, 5: 9, 6: 9, 7: 1, 9: 1 },
];
const nights = [
  lines.firstNight,
  lines.secondNight,
  { 1: [lines.lastNight], 4: lines.emptyBottle },
];
const days = [lines.firstDay, lines.secondDay];
const finales = [lines.firstCall, lines.secondCall];
const out = [lines.cat, lines.bean];
const attacks = [5, 2, 5];
const checks = [6, 1];
const medicine = [
  { potion: 'heal', target: 5 },
  { potion: 'poison', target: 8 },
  { potion: 'none' },
];

function scriptDecider(cues) {
  let d = 0; // 剧本数组从 0 开始，onTurn 收到引擎的天数后定位。
  const turns = new Map();
  function decide({ phase, seat, feedback }) {
    if (feedback) throw Error([d + 1, phase, seat, feedback].join(' / '));
    const night = nights[d];
    const act = (action, reason) => ({
      action: { ...action, seat, ts: Date.now() },
      thought: { reason },
    });
    function say([text, cue]) {
      cues.set(text, cue);
      return act({ type: phase === 'NIGHT_WOLF_CHAT' ? 'WOLF_CHAT' : 'SPEECH', text }, text);
    }
    switch (phase) {
      case 'NIGHT_WOLF_CHAT': {
        const key = d + '/' + seat;
        const n = turns.get(key) ?? 0;
        turns.set(key, n + 1);
        const line = night[seat][n];
        return line ? say(line) : act({ type: 'WOLF_READY' }, '同意按讨论的方案行动。');
      }
      case 'NIGHT_WOLVES':
        return act({ type: 'WOLF_VOTE', target: attacks[d], confirmed: true }, night[seat][0][0]);
      case 'NIGHT_SEER':
      case 'NIGHT_WITCH': {
        const [thought, cue] = night[seat];
        cues.set(thought, cue);
        return act(
          phase === 'NIGHT_SEER'
            ? { type: 'SEER_CHECK', target: checks[d] }
            : { type: 'WITCH_ACT', ...medicine[d] },
          thought,
        );
      }
      case 'DAY_SHERIFF_SIGNUP':
        return act(
          { type: 'SHERIFF_SIGNUP', run: signups.includes(seat) },
          signups.includes(seat) ? '参与竞选。' : '留在警下投票。',
        );
      case 'DAY_SHERIFF_SPEECH':
        return say(lines.campaign[seat]);
      case 'DAY_SHERIFF_WITHDRAW':
        return act({ type: 'SHERIFF_WITHDRAW', withdraw: false }, '争取警徽。');
      case 'DAY_SHERIFF_VOTE':
        return act(
          { type: 'SHERIFF_VOTE', target: forSheriff[seat] },
          '我愿意把警徽交给' + names(forSheriff[seat]) + '。',
        );
      case 'DAY_SHERIFF_ORDER':
        return act(
          {
            type: 'SHERIFF_ORDER',
            ...(d === 0
              ? { startSeat: 4, direction: 'counterclockwise' }
              : { startSeat: 6, direction: 'clockwise' }),
          },
          d === 0 ? '先听四号。' : '让六号先读笔记。',
        );
      case 'DAY_SPEECH':
        return say(days[d][seat]);
      case 'DAY_SHERIFF_FINAL_SPEECH':
        return say(finales[d]);
      case 'DAY_VOTE':
        return act({ type: 'VOTE', target: ballots[d][seat] }, days[d][seat][0]);
      case 'DAY_LAST_WORDS':
        return say(out[d]);
      case 'NIGHT_HUNTER_SHOOT':
        return act({ type: 'HUNTER_SHOOT', target: 1 }, '九号提醒了我，先说出刀口的是一号。');
      default:
        throw Error('剧本没有此行动 ' + phase);
    }
  }
  return {
    decide,
    onTurn(day) {
      d = day - 1;
    },
  };
}

function review(cues) {
  function voice(kind, seat, [text, cue], target) {
    cues.set(text, cue);
    return { kind, seat, text, ...(target ? { target } : {}) };
  }
  const interview = lines.interview.flatMap(([a, b, q, r]) => [
    voice('question', a, q, b),
    voice('answer', b, r, a),
  ]);
  const votes = countVotes(
    lines.ballots.map((target, i) => ({ seat: i + 1, target })),
    null,
  );
  const [first, second] = tallyCountedVotes(votes);
  if (first.target !== 9 || first.votes === second.votes) throw Error('感言和剧本票选结果不匹配');
  return [
    ...interview,
    {
      kind: 'mvp',
      board: { kind: 'vote', votes },
      text: names(first.target) + ' 获得 ' + first.votes + ' 票，当选本局 MVP。',
    },
    voice('acceptance', first.target, lines.thanks),
  ];
}

export async function pilot() {
  const cues = new Map();
  const match = await recordMatch({
    gameId: 'family-pilot',
    seed: 2486,
    mode: 'slaughter-side',
    signal: new AbortController().signal,
    ...scriptDecider(cues),
  });
  const snapshot = snapshotOf(match);
  const { film } = assembleFilm(match, snapshot, review(cues), names);
  const game = projectFilm(film, 'all', 'game');
  const end = projectFilm(film, 'all', 'review');
  const scenes = [...game.scenes, ...end.scenes];
  const cast = game.cast.map(({ seat, role, model, character }) => ({
    seat,
    character,
    role,
    ...main[seat - 1],
    name: model,
  }));
  const voiced = scenes.filter((s) => s.seat);
  if (voiced.length !== cues.size || voiced.some((s) => !cues.get(s.text)))
    throw Error('逐句表演要求和引擎镜头不一致');
  return { cast, scenes, cues };
}
