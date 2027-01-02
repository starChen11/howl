import { randomUUID } from 'node:crypto';
import { projectFilm, type Film } from '../../src/server/studio/film';
import { ReelSchema, type Reel, type Scene } from '../../src/shared/studio';
import { tallyCountedVotes } from '../../src/shared/votes';
import type { EditList } from './editor';

type Story = NonNullable<EditList['packStory']>;

/** 取两次真实放逐的最终票板和紧接其后的本人遗言。平票的首投不能充作出局票。 */
function coldOpen(scenes: Scene[], wolves: Reel['cast'], story: Story) {
  const left = new Set(wolves.map((a) => a.seat));
  const clips = story.exits.map(({ marker, text }, index): Scene => {
    const at = scenes.findIndex((s) => s.marker === marker);
    const last = scenes[at];
    const notice = scenes[at - 1];
    const ballot = scenes[at - 2];
    const day = index + 1;
    if (
      !last?.seat ||
      !left.delete(last.seat) ||
      last.kind !== 'speech' ||
      last.night ||
      last.day !== day ||
      last.title !== '遗言' ||
      !last.text.includes(text) ||
      notice?.day !== day ||
      notice.title !== '出局公告' ||
      !notice.out.includes(last.seat) ||
      ballot?.day !== day ||
      ballot.out.includes(last.seat) ||
      ballot.board?.kind !== 'vote' ||
      !ballot.title.startsWith('放逐投票')
    )
      throw Error('片头必须逐日引用被放逐狼人的遗言和本人票板');
    const [winner, other] = tallyCountedVotes(ballot.board.votes);
    if (winner?.target !== last.seat || winner.halfVotes === other?.halfVotes)
      throw Error('放逐票型与出局者不符');
    return {
      ...ballot,
      marker: randomUUID(),
      kind: 'opening',
      seat: last.seat,
      text,
      cut: { kind: 'wolfExit', source: marker },
    };
  });
  const [solo] = left;
  if (!solo) throw Error('缺少最后一位狼队成员');
  return { clips, solo };
}

/** 只在本人的夜间投影里选紧贴末夜单狼投票的同次心声。 */
function finalThought(personal: Reel, story: Story, actor: NonNullable<Scene['seat']>) {
  const scenes = personal.scenes;
  const i = scenes.findIndex((s) => s.marker === story.lastKnife);
  const inner = scenes[i],
    vote = scenes[i + 1],
    attack = scenes[i + 2];
  if (
    inner?.kind !== 'thought' ||
    inner.seat !== actor ||
    !inner.night ||
    !vote?.night ||
    vote?.board?.kind !== 'nightVote' ||
    vote.day !== inner.day ||
    vote.board.votes.length !== 1 ||
    vote.board.votes[0]?.seat !== actor ||
    !attack?.night ||
    attack.board?.kind !== 'attack' ||
    attack.day !== inner.day ||
    attack.board.wolves.length !== 1 ||
    attack.board.wolves[0] !== actor ||
    attack.board.target !== vote.board.votes[0].target ||
    scenes.slice(i + 3).some((s) => s.board?.kind === 'attack')
  )
    throw Error('最后一刀的心声须来自当夜唯一投刀者本人的投影');
  return { ...inner, title: '最后一刀 · 内心 OS（身份为推测）' };
}

/** 录制时责任票只收座号。只能把自投者已说过的完整回答末句移至票板后，标明出处。 */
export function packReview(review: Reel, story: Story): Reel {
  const { marker, text, echo } = story.selfVote;
  const index = review.scenes.findIndex((s) => s.marker === marker);
  const answer = review.scenes[index];
  const verdict = review.scenes.find((s) => s.kind === 'verdict');
  if (
    review.scenes[0]?.kind !== 'reveal' ||
    !answer?.seat ||
    answer.kind !== 'answer' ||
    answer.audio ||
    !answer.text.endsWith(text) ||
    !/[。！？]$/u.test(text) ||
    !/[。！？]$/u.test(answer.text.slice(0, -text.length).trimEnd()) ||
    verdict?.board?.kind !== 'vote' ||
    review.scenes.indexOf(verdict) <= index ||
    !verdict.board.votes.some((v) => v.seat === answer.seat && v.target === v.seat) ||
    review.scenes.some((s) => s.marker === echo)
  )
    throw Error('自投心声必须来自自投者本人在本轮票选前回答的末句');
  const seat = answer.seat;
  const memory: Scene = {
    marker: echo,
    kind: 'thought',
    day: verdict.day,
    night: false,
    seat,
    text,
    out: verdict.out,
    title: '赛后心声 · 复盘原话',
    cut: {
      kind: 'detail',
      label: '最大责任人票选',
      notes: [{ seat, text: seat + ' 号把票投给了自己。' }],
    },
  };
  const scenes = review.scenes.flatMap((s) => {
    if (s === answer) return [{ ...s, text: answer.text.slice(0, -text.length).trimEnd() }];
    return s === verdict ? [s, memory] : [s];
  });
  return ReelSchema.parse({ cast: review.cast, scenes });
}

/** 只合并狼队获准的夜聊、刀票和袭击。专题可额外选取末夜投刀者的心声。 */
export function packEdition(film: Film, publicCut: Reel, story?: Story): Reel {
  if (
    publicCut.cast.some((a) => a.role) ||
    publicCut.scenes.some((s) => s.kind === 'thought' || (s.night && (s.seat || s.board)))
  )
    throw Error('狼队版须从公开剪辑制作');
  const wolves = film.cast.filter((a) => a.role === 'wolf');
  const seats = new Set(wolves.map((a) => a.seat));
  if (seats.size !== 3) throw Error('需要三名狼队成员');
  const cast = publicCut.cast.map((a) => (seats.has(a.seat) ? { ...a, role: 'wolf' } : a));
  const intro = story && coldOpen(publicCut.scenes, wolves, story);
  const allowed = new Map<string, Scene>();
  for (const wolf of wolves) {
    const personal = projectFilm(film, wolf.character, 'game');
    if (story && intro?.solo === wolf.seat) {
      const inner = finalThought(personal, story, wolf.seat);
      allowed.set(inner.marker, inner);
    }
    for (const s of personal.scenes) {
      if (!s.night) continue;
      const chat = s.kind === 'speech' && s.seat && seats.has(s.seat);
      const action = s.board?.kind === 'nightVote' || s.board?.kind === 'attack';
      if (chat || action) allowed.set(s.marker, s);
    }
  }

  // 按原始镜头顺序合并三席的投影。阵亡席位收不到后续夜聊，不能只跟随一名狼人。
  const nights = new Map<number, Scene[]>();
  for (const {
    scene: { marker },
  } of film.shots) {
    const s = allowed.get(marker);
    if (!s) continue;
    const list = nights.get(s.day) ?? [];
    list.push(s);
    nights.set(s.day, list);
  }
  const scenes = publicCut.scenes.flatMap((s): Scene[] => {
    if (intro && s.cut?.kind === 'title')
      return [...intro.clips, { ...s, cut: { ...s.cut, faces: [intro.solo] } }];
    if (s.cut?.kind === 'lineup')
      return [{ ...s, text: '先看三位狼人。六位好人开局不知道狼队名单，底牌在结算时揭晓。' }];
    if (s.cut?.kind !== 'brief' && !(s.kind === 'event' && s.title === '入夜')) return [s];
    const night = nights.get(s.day) ?? [];
    nights.delete(s.day);
    return [s, ...night];
  });
  if (nights.size) throw Error('狼队夜间镜头缺少对应入夜位置');
  return ReelSchema.parse({ cast, scenes });
}
