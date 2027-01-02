import type { Cut, RenderView } from '@shared/studio';
import { formatHalfVotes, tallyCountedVotes } from '@shared/votes';
import {
  avatar,
  seatName,
  CREAM,
  GOLD,
  gild,
  HEIGHT,
  panel,
  type Pen,
  portrait,
  profile,
  SERIF,
  text,
  viewpointTitle,
  WIDTH,
} from './art';
import { drawBoard } from './boards';
import type { Artwork, Segment } from './media';

const center = { align: 'center', family: SERIF, weight: 700 } as const;
const rose = '#ffc3b9';
const display = { family: SERIF, weight: 700 } as const;
const actorAt = (s: Segment, seat?: number) => s.cast.find((a) => a.seat === seat);
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function halo(c: Pen, x: number, y: number, r: number) {
  const g = c.createRadialGradient(x, y, 20, x, y, r);
  g.addColorStop(0, '#ffc89770');
  g.addColorStop(0.5, '#de78a235');
  g.addColorStop(1, '#ff85b000');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
  for (const d of [r * 0.69, r * 0.74]) {
    c.beginPath();
    c.arc(x, y, d, 0, Math.PI * 2);
    c.lineWidth = 2;
    c.strokeStyle = '#ffdf9b75';
    c.stroke();
  }
  for (let i = 0; i < 18; i++) {
    const a = (i * Math.PI) / 9;
    gild(c, x + Math.sin(a) * r * 0.74, y + Math.cos(a) * r * 0.74, i % 3 === 0 ? 12 : 4);
  }
}

function wash(c: Pen) {
  const shadow = c.createLinearGradient(0, 465, 0, HEIGHT);
  shadow.addColorStop(0, '#190e2900');
  shadow.addColorStop(0.69, '#160f2cc9');
  shadow.addColorStop(1, '#100921');
  c.fillStyle = shadow;
  c.fillRect(0, 465, WIDTH, HEIGHT - 465);
}

function masthead(c: Pen, art: Artwork, view: RenderView, label: string) {
  text(c, 'Howl', 90, 78, 50, GOLD, { family: 'Georgia,serif', weight: 700 });
  gild(c, 250, 80, 9);
  text(c, label, 287, 78, 30, CREAM, { weight: 500 });
  text(c, viewpointTitle(view, art), 1828, 78, 30, CREAM, { align: 'right', weight: 500 });
  panel(c, 40, 35, 1840, 1010, 9, 'transparent', '#edc18b68', 2);
}

function focusPair(c: Pen, art: Artwork, s: Segment, faces: number[]) {
  for (const [i, seat] of faces.entries()) {
    const actor = actorAt(s, seat);
    if (!actor) continue;
    const x = i === 0 ? 290 : 1630;
    halo(c, x, 498, 580);
    portrait(c, art, actor, x, 133, 1240);
  }
  const g = c.createLinearGradient(0, 0, WIDTH, 0);
  for (const [at, a] of [
    [0, '12'],
    [0.22, '33'],
    [0.34, 'e6'],
    [0.5, 'f5'],
    [0.66, 'e6'],
    [0.78, '33'],
    [1, '12'],
  ] as const)
    g.addColorStop(at, '#1b122d' + a);
  c.fillStyle = g;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  wash(c);
}

function divider(c: Pen, x: number, y: number, d: number) {
  for (const sign of [-1, 1]) {
    const g = c.createLinearGradient(x, y, x + sign * d, y);
    g.addColorStop(0, '#f1cf96');
    g.addColorStop(1, '#f1cf9600');
    c.fillStyle = g;
    c.fillRect(x + sign * 34, y, sign * (d - 34), 2);
  }
  gild(c, x, y, 16);
}

/** 只读狼队投影。淘汰标记来自画面当下的出局名单与本轮开票结果。 */
function packRow(c: Pen, art: Artwork, s: Segment, x: number, y: number, fallen: number[]) {
  const pack = s.cast.filter((a) => a.role === 'wolf');
  if (pack.length !== 3) throw Error('片头缺少狼队阵容');
  for (const [i, a] of pack.entries()) {
    const left = x + (i - 1) * 290 - 124;
    const out = fallen.includes(a.seat);
    c.save();
    if (out) c.globalAlpha = 0.53;
    panel(c, left, y - 45, 248, 90, 45, '#23152fff', out ? rose : GOLD, 2);
    avatar(c, art, a, left + 9, y - 36, 72);
    text(c, profile(art, a.character).name, left + 163, y, 34, CREAM, { ...center, max: 146 });
    c.restore();
    if (out) {
      c.beginPath();
      c.moveTo(left + 12, y + 34);
      c.lineTo(left + 79, y - 34);
      c.lineWidth = 6;
      c.strokeStyle = '#ff8676';
      c.stroke();
    }
  }
}

/** 同一个投票组件播出当时的完整票板。旁白取被放逐者紧接着说出的遗言原声。 */
export function drawWolfExit(c: Pen, art: Artwork, s: Segment, view: RenderView) {
  const { scene } = s;
  const actor = actorAt(s, scene.seat);
  if (view !== 'pack' || actor?.role !== 'wolf' || scene.board?.kind !== 'vote')
    throw Error('狼队放逐预告缺少原投票');
  const [top] = tallyCountedVotes(scene.board.votes);
  if (top?.target !== actor.seat) throw Error('放逐票板与预告不一致');
  c.fillStyle = '#180c27ce';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  halo(c, 367, 490, 491);
  portrait(c, art, actor, 370, 105, 1370, 'sad', { width: 870, bottom: 1080 });
  wash(c);
  masthead(c, art, view, '推理三强同队　/　第 ' + scene.day + ' 天');
  const place = (ctx: Pen) => {
    ctx.save();
    ctx.translate(675, 98);
    ctx.scale(0.63, 0.63);
  };
  place(c);
  const vote = drawBoard(c, art, s, scene.board);
  c.restore();
  panel(c, 99, 851, 1722, 145, 26, '#1c112bf5', '#e5b87eb0', 2);
  text(c, seatName(art, actor), 150, 923, 46, GOLD, { ...display, max: 302 });
  text(c, '遗言', 550, 923, 34, rose, center);
  gild(c, 641, 924, 9);
  text(c, scene.text, 702, 922, 51, CREAM, { weight: 600, max: 1066 });
  return (ctx: Pen, t: number, duration: number, still: boolean) => {
    place(ctx);
    vote?.(ctx, t * 1.86, duration, still);
    ctx.restore();
    const pop = still ? 1 : clamp((t - 1.14) / 0.2);
    packRow(ctx, art, s, 1280, 177, pop ? [...scene.out, actor.seat] : scene.out);
    if (!pop) return;
    ctx.save();
    ctx.translate(374, 730);
    ctx.rotate(-0.074);
    ctx.globalAlpha = pop;
    const k = 1 + 0.36 * (1 - pop) ** 2;
    ctx.scale(k, k);
    panel(ctx, -252, -67, 504, 134, 14, '#691f38f5', '#ffc5ae', 4);
    panel(ctx, -244, -59, 488, 118, 8, 'transparent', '#ffb699', 1);
    text(ctx, formatHalfVotes(top.halfVotes) + ' 票放逐', 0, -2, 75, '#fff2d8', center);
    ctx.restore();
  };
}

function lastWolf(c: Pen, art: Artwork, s: Segment, seat: number) {
  const actor = actorAt(s, seat);
  if (actor?.role !== 'wolf') throw Error('末狼题签需要一名狼人');
  halo(c, 1440, 516, 670);
  portrait(c, art, actor, 1440, 55, 1480, 'confident');
  const shade = c.createLinearGradient(0, 0, 1320, 0);
  shade.addColorStop(0, '#170e28');
  shade.addColorStop(0.65, '#20102ff2');
  shade.addColorStop(1, '#20102f00');
  c.fillStyle = shade;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  wash(c);
  masthead(c, art, 'pack', '九模型狼人杀');
  text(c, '推理三强当狼，两天连失两人', 593, 243, 49, GOLD, center);
  divider(c, 593, 318, 425);
  text(c, s.scene.title, 593, 455, 120, CREAM, { ...center, max: 934 });
  divider(c, 593, 589, 425);
  packRow(
    c,
    art,
    s,
    593,
    721,
    s.cast.filter((a) => a.seat !== seat).map((a) => a.seat),
  );
  text(c, s.scene.text, 593, 877, 39, rose, { ...center, max: 945 });
}

function longLine(
  c: Pen,
  content: string,
  x: number,
  y: number,
  size: number,
  width: number,
  maxChars: number,
  colour: string,
) {
  const glyphs = Array.from(content);
  const pivot = glyphs.length > maxChars ? Math.ceil(glyphs.length / 2) : glyphs.length;
  let at = pivot;
  if (glyphs.length > pivot) {
    for (let i = Math.min(glyphs.length - 2, maxChars); i > 4; i--) {
      if ('，？！。'.includes(glyphs[i] ?? '')) {
        at = i + 1;
        break;
      }
    }
  }
  text(c, glyphs.slice(0, at).join(''), x, y, size, colour, { ...display, max: width });
  if (at < glyphs.length)
    text(c, glyphs.slice(at).join(''), x, y + size * 1.34, size, colour, {
      ...display,
      max: width,
    });
}

/** 对照只使用本段剪辑单已摘出的可见原句，避免往悬疑版带入另一视角的表情或立场。 */
export function drawAside(c: Pen, art: Artwork, s: Segment, cut: Extract<Cut, { kind: 'detail' }>) {
  const top = cut.notes.length === 1 ? 320 : 248;
  const x = 1160;
  panel(c, x, top, 662, 123 + cut.notes.length * 148, 25, '#1b122df5', '#f1c791c7', 2);
  gild(c, x + 45, top + 50, 12);
  text(c, cut.label, x + 78, top + 50, 35, GOLD, { ...display, max: 550 });
  for (const [i, n] of cut.notes.entries()) {
    const actor = actorAt(s, n.seat);
    if (!actor) continue;
    const y = top + 124 + i * 148;
    avatar(c, art, actor, x + 32, y - 23, 81);
    text(c, seatName(art, actor), x + 136, y - 3, 27, rose);
    longLine(c, n.text, x + 136, y + 45, 32, 500, 15, CREAM);
  }
}

function shot(c: Pen, art: Artwork, s: Segment, cut: Extract<Cut, { kind: 'shot' }>) {
  const actor = actorAt(s, cut.shooter),
    target = actorAt(s, cut.target);
  if (!actor || !target) throw new Error('开枪公告缺少角色');
  halo(c, 438, 510, 635);
  portrait(c, art, actor, 419, 106, 1330, 'confident', { width: 732, bottom: 836 });
  wash(c);
  text(c, seatName(art, actor), 418, 913, 44, CREAM, center);
  text(c, '猎 人 的 选 择', 960, 283, 43, GOLD, center);
  divider(c, 960, 353, 280);
  return (ctx: Pen, t: number, _duration: number, still: boolean) => {
    const p = still ? 1 : clamp((t - 1.44) / 0.38);
    ctx.save();
    ctx.globalAlpha = p;
    halo(ctx, 1490, 510, 635);
    portrait(ctx, art, target, 1500, 106, 1330, 'sad', { width: 732, bottom: 836 });
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(960, 0, 960, 1080);
    ctx.clip();
    wash(ctx);
    ctx.restore();
    text(ctx, p === 0 ? '枪口指向谁？' : cut.shooter + ' 号开枪', 960, 483, 69, CREAM, {
      ...center,
      max: 500,
    });
    if (p > 0) {
      ctx.save();
      ctx.globalAlpha = p;
      text(ctx, cut.target + ' 号出局', 960, 593, 88, rose, center);
      text(ctx, seatName(art, target), 1500, 913, 44, CREAM, center);
      ctx.restore();
    }
    const length = still ? 1 : clamp((t - 0.14) / 1.3);
    const x = 686 + 548 * length;
    const glow = ctx.createLinearGradient(686, 0, 1234, 0);
    glow.addColorStop(0, '#f7d89844');
    glow.addColorStop(1, '#ffc6a9');
    ctx.fillStyle = glow;
    ctx.fillRect(686, 722, x - 686, 3);
    gild(ctx, x, 723, 18);
    if (!still && t >= 1.44 && t < 1.8) {
      ctx.fillStyle = 'rgba(255,226,183,' + 0.21 * (1 - p) + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  };
}

export function drawInsert(
  c: Pen,
  art: Artwork,
  s: Segment,
  view: RenderView,
  cut: Exclude<
    Cut,
    { kind: 'detail' | 'replay' | 'teaser' | 'excerpt' | 'lineup' | 'brief' | 'wolfExit' }
  >,
) {
  const { scene } = s;
  c.fillStyle = '#130e24c4';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  if (view === 'pack' && cut.kind === 'title' && cut.faces.length === 1 && cut.faces[0]) {
    lastWolf(c, art, s, cut.faces[0]);
    return;
  }
  if (cut.kind === 'shot') {
    masthead(c, art, view, '第 ' + scene.day + ' 天   /   最后的行动');
    return shot(c, art, s, cut);
  }
  if (cut.kind === 'summary') {
    masthead(c, art, view, '第 ' + s.scene.day + ' 天   /   公开发言摘录');
    text(c, scene.title, 960, 203, 68, CREAM, center);
    divider(c, 960, 282, 686);
    cut.notes.forEach((n, i) => {
      const actor = actorAt(s, n.seat);
      if (!actor) return;
      const y = 383 + i * 190;
      panel(c, 246, y - 75, 1428, 152, 24, '#301b3bf5', '#e5b87e99');
      avatar(c, art, actor, 295, y - 53, 106);
      text(c, seatName(art, actor), 449, y, 40, GOLD, display);
      text(c, '「' + n.text + '」', 775, y, 44, CREAM, { weight: 500, max: 836 });
    });
    text(c, '发言意向   ·   尚未投票', 960, 945, 33, rose, center);
  } else {
    focusPair(c, art, s, cut.faces);
    const outro = cut.kind === 'outro',
      choice = cut.kind === 'choice';
    masthead(c, art, view, outro ? '散 场 以 后' : choice ? '轮 到 你 判 断' : '月 夜 九 人 局');
    text(
      c,
      choice ? '第 ' + s.scene.day + ' 天' : outro ? '未 完 待 续' : '九 人 狼 人 杀',
      960,
      290,
      36,
      GOLD,
      center,
    );
    divider(c, 960, 363, 411);
    c.save();
    c.shadowColor = '#100717';
    c.shadowBlur = 15;
    text(c, scene.title, 960, 505, 105, CREAM, { ...center, max: 756 });
    c.restore();
    divider(c, 960, 629, 393);
    const message = Array.from(scene.text);
    if (message.length > 23) {
      const half = Math.floor(message.length / 2);
      let split = half;
      for (let d = 0; d <= 5; d++) {
        const boundary = [half + d, half - d].find((i) =>
          '，。？！、'.includes(message[i - 1] ?? ' '),
        );
        if (boundary !== undefined) {
          split = boundary;
          break;
        }
      }
      if (message[split] === '号') split++;
      text(c, message.slice(0, split).join(''), 960, 709, 41, rose, { ...center, max: 875 });
      text(c, message.slice(split).join(''), 960, 775, 41, rose, { ...center, max: 875 });
    } else text(c, scene.text, 960, 731, 41, rose, { ...center, max: 843 });
  }
  return (ctx: Pen, t: number, duration: number, still: boolean) => {
    if (still) return;
    const p = clamp(t / 0.48);
    ctx.save();
    ctx.globalAlpha = 0.62;
    const start = 620,
      width = 680;
    const x = start + width * (1 - (1 - p) ** 3);
    if (cut.kind !== 'summary') gild(ctx, x, 629, 9 + 5 * Math.sin(t * 3));
    ctx.restore();
    if (cut.kind === 'outro' && t > duration - 1) {
      ctx.fillStyle = 'rgba(15,10,26,' + clamp(t - duration + 1) + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  };
}
