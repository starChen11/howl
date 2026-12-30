// 只负责把编排样片的选角、切点和片尾交给 Howl 原有的放映画布。
import {
  avatar,
  backdrop,
  CREAM,
  gild,
  GOLD,
  panel,
  profile,
  SERIF,
  text,
} from '../../../src/client/studio/art';
import { createFrame, surface } from '../../../src/client/studio/render';
import { costume, sources } from './portraits.mjs';

export async function stage(cast) {
  const art = new Map();
  art.edition = '编排样片';
  art.performers = new Map(cast.map((a) => [a.character, costume(a)]));
  const paths = ['/observatory/day.webp', '/observatory/night.webp', ...cast.flatMap(sources)];
  await Promise.all(
    paths.map(async (path) => {
      const image = new Image();
      image.src = path;
      try {
        await image.decode();
      } catch {
        throw Error('无法读取样片素材 ' + path);
      }
      art.set(path, image);
    }),
  );
  // 此版角色名已经是家族名，座次带无需再排一行型号。
  const actors = cast.map(({ seat, role, character }) => ({ seat, role, character }));
  return (shot) => {
    if (shot.kind === 'credits') return credits(art, actors);
    const scene = { ...shot };
    if (shot.kind === 'poster') {
      scene.kind = 'opening';
      scene.cut = { kind: 'title', faces: [3, 9], seconds: shot.seconds };
      scene.text = '九家中文声演 · 剧本演示';
      scene.out = [];
    } else if (shot.shoot) {
      scene.cut = {
        kind: 'shot',
        shooter: shot.shoot.seat,
        target: shot.shoot.target,
        seconds: shot.seconds,
      };
    } else if (shot.teaser) scene.cut = { kind: 'teaser' };
    else if (shot.replay) scene.title = '原声回看 · ' + (shot.seat === 1 ? '先说' : '后说');
    if (shot.clip) scene.audio = shot.marker;
    const draw = createFrame(
      { part: shot.part, expression: shot.expression, scene, cast: actors, path: '' },
      'all',
      art,
    );
    // 阵容原本是一个镜头的三页，本片剪辑表给每页各留三秒。
    if (shot.cut?.kind === 'lineup')
      return (ctx, t, seconds, still) => draw(ctx, shot.group * seconds + t, 3 * seconds, still);
    return draw;
  };
}

function credits(art, cast) {
  const c = surface();
  const mid = { align: 'center', weight: 500 };
  const title = { align: 'center', family: SERIF, weight: 700 };
  backdrop(c, art, true);
  panel(c, 0, 0, 1920, 1080, 0, '#1a112ed9');
  text(c, 'Howl', 960, 148, 98, GOLD, title);
  text(c, '警长，顺序反了！', 960, 277, 60, CREAM, title);
  for (const a of cast) {
    const x = 224 + 184 * (a.seat - 1);
    avatar(c, art, a, x - 68, 389, 136);
    text(c, profile(art, a.character).name, x, 575, 31, CREAM, title);
  }
  gild(c, 960, 667, 16);
  text(c, '剧本演示   ·   对局与票选均为编排   ·   火山引擎中文配音', 960, 753, 37, CREAM, mid);
  text(
    c,
    '人物设定  ZipZipPipe    /    DeepSeek 原型  上善无形    /    AI Girls Atlas 收录',
    960,
    837,
    31,
    CREAM,
    mid,
  );
  text(
    c,
    'Howl 半身立绘经 AI 重绘    ·    DeepSeek 改编图 CC BY-NC-SA 4.0    ·    仅供内部非商业试镜',
    960,
    918,
    27,
    GOLD,
    mid,
  );
  return (ctx) => ctx.drawImage(c.canvas, 0, 0);
}
