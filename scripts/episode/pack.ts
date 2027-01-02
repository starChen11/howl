import { projectFilm, type Film } from '../../src/server/studio/film';
import { ReelSchema, type Reel, type Scene } from '../../src/shared/studio';

/** 从已剪好的公开版出发。只增加狼队席位投影中的夜聊、刀票和袭击，不读好人的夜间画面。 */
export function packEdition(film: Film, publicCut: Reel): Reel {
  if (
    publicCut.cast.some((a) => a.role) ||
    publicCut.scenes.some((s) => s.kind === 'thought' || (s.night && (s.seat || s.board)))
  )
    throw Error('狼队版须从公开剪辑制作');
  const wolves = film.cast.filter((a) => a.role === 'wolf');
  const seats = new Set(wolves.map((a) => a.seat));
  if (seats.size !== 3) throw Error('需要三名狼队成员');
  const cast = publicCut.cast.map((a) => (seats.has(a.seat) ? { ...a, role: 'wolf' } : a));
  const allowed = new Map<string, Scene>();
  for (const wolf of wolves) {
    const personal = projectFilm(film, wolf.character, 'game');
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
  const scenes = publicCut.scenes.flatMap((s) => {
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
