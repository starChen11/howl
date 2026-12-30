import { CHARACTERS } from '@shared/characters';
import type { Scene, StudioActor } from '@shared/studio';
import { ROLE_LABELS } from '@shared/terms';
import { avatar, CREAM, gild, GOLD, panel, type Pen, portrait, SERIF, text } from './art';
import type { Artwork, Segment } from './media';

type Night = Extract<
  NonNullable<Scene['board']>,
  { kind: 'nightVote' | 'attack' | 'check' | 'potion' }
>;
type Action = Exclude<Night, { kind: 'nightVote' }>;
const center = { align: 'center' } as const;
const heading = { ...center, family: SERIF, weight: 700 };
const rose = '#ff9bb7',
  mint = '#8dedd4',
  lilac = '#d5afff',
  blue = '#9dd8ff';
const name = (a: StudioActor) => a.seat + ' 号 · ' + CHARACTERS[a.character].name;

function ring(c: Pen, x: number, y: number, radius: number, color: string, width = 2) {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function frame(c: Pen, tint: string) {
  const fill = c.createLinearGradient(0, 260, 0, 997);
  fill.addColorStop(0, '#37213ff9');
  fill.addColorStop(0.48, '#1d1530fa');
  fill.addColorStop(1, '#170e28fa');
  panel(c, 104, 260, 1712, 738, 34, fill, GOLD, 3);
  panel(c, 114, 270, 1692, 718, 26, 'transparent', '#f7c58e88', 1.5);
  for (const x of [144, 1776]) for (const y of [300, 958]) gild(c, x, y, 12);
  const glow = c.createRadialGradient(960, 570, 80, 960, 570, 515);
  glow.addColorStop(0, tint + '26');
  glow.addColorStop(1, tint + '00');
  c.fillStyle = glow;
  c.fillRect(119, 275, 1682, 706);
}

function subject(c: Pen, art: Artwork, a: StudioActor, x: number, tint: string) {
  c.save();
  c.beginPath();
  c.rect(x - 296, 278, 592, 700);
  c.clip();
  const glow = c.createRadialGradient(x, 579, 25, x, 579, 291);
  glow.addColorStop(0, tint + 'aa');
  glow.addColorStop(1, tint + '00');
  c.fillStyle = glow;
  c.fillRect(x - 295, 280, 590, 605);
  ring(c, x, 580, 218, tint + '78');
  ring(c, x, 580, 236, tint + '45');
  for (const sign of [-1, 1]) gild(c, x + sign * 236, 580, 13);
  // 只淡出人物轮廓，保留星盘底色。
  const layer = document.createElement('canvas');
  layer.width = 592;
  layer.height = 700;
  const figure = layer.getContext('2d');
  if (!figure) throw new Error('无法绘制夜间立绘');
  portrait(figure, art, a, 296, 10, 821);
  figure.globalCompositeOperation = 'destination-in';
  const shade = figure.createLinearGradient(0, 382, 0, 650);
  shade.addColorStop(0, '#000');
  shade.addColorStop(1, '#0000');
  figure.fillStyle = shade;
  figure.fillRect(0, 0, 592, 700);
  c.drawImage(layer, x - 296, 278);
  c.restore();
  panel(c, x - 189, 827, 378, 90, 45, '#241732ed', tint, 2);
  text(c, name(a), x, 874, 43, CREAM, heading);
}

function pack(c: Pen, art: Artwork, cast: StudioActor[], wolves: StudioActor['seat'][]) {
  const pitch = 184;
  for (const [i, seat] of [...wolves].sort((a, b) => a - b).entries()) {
    const actor = cast.find((a) => a.seat === seat);
    if (!actor) continue;
    const x = 454 + (i - (wolves.length - 1) / 2) * pitch;
    ring(c, x, 589, 86, rose + 'a8');
    avatar(c, art, actor, x - 78, 511, 156);
    panel(c, x - 49, 644, 98, 47, 23, '#722444', GOLD);
    text(c, seat + ' 号', x, 668, 26, CREAM, center);
    text(c, CHARACTERS[actor.character].name, x, 738, 40, CREAM, heading);
  }
  text(c, '狼 队', 454, 428, 48, rose, heading);
}

/** 星盘中央的月牙、星眼与药瓶。 */
function seal(c: Pen, x: number, y: number, board: Action, tint: string) {
  c.save();
  c.translate(x, y);
  ring(c, 0, 0, 94, GOLD);
  c.fillStyle = '#231631';
  c.fill();
  ring(c, 0, 0, 82, tint + '90');
  for (const side of [-1, 1]) gild(c, 0, side * 94, 12);
  c.fillStyle = tint;
  if (board.kind === 'attack') {
    c.fill(new Path2D('M12 -54 A55 55 0 1 0 54 12 A48 48 0 0 1 12 -54'));
    gild(c, 27, -25, 24);
  } else if (board.kind === 'check') {
    c.strokeStyle = tint;
    c.lineWidth = 5;
    c.stroke(new Path2D('M-63 0 Q0 -74 63 0 Q0 74 -63 0 Z'));
    ring(c, 0, 0, 25, tint, 4);
    gild(c, 0, 0, 20);
  } else {
    c.strokeStyle = CREAM;
    c.lineWidth = 5;
    c.stroke(new Path2D('M-15 -42 H15 V-19 A40 40 0 1 1 -15 -19 Z'));
    panel(c, -21, -56, 42, 14, 4, GOLD);
    if (board.potion !== 'none')
      c.fill(new Path2D('M-32 12 C-7 29 9 -6 32 12 A32 32 0 1 1 -32 12'));
    gild(c, 44, -37, 13);
  }
  c.restore();
}

function arrow(c: Pen, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.fillStyle = GOLD;
  c.fill(new Path2D('M-39 -2 L12 -2 L5 -15 L40 0 L5 15 L12 2 L-39 2 Z'));
  c.restore();
}

function voteCard(c: Pen, art: Artwork, s: Segment, board: Extract<Night, { kind: 'nightVote' }>) {
  const votes = [...board.votes].sort((a, b) => a.seat - b.seat);
  frame(c, rose);
  text(c, s.scene.title, 960, 359, 65, CREAM, heading);
  const summary = board.tied?.length
    ? board.tied.join('、') + ' 号平票，进入重投'
    : votes.every((v) => v.target === 'abstain')
      ? '全员弃权，今夜无人遭袭'
      : '狼队投票结束';
  return (ctx: Pen, elapsed: number, _duration: number, still: boolean) => {
    for (const [i, v] of votes.entries()) {
      const x = 960 + (i - (votes.length - 1) / 2) * 540;
      const t = still ? 1 : Math.min(1, Math.max(0, (elapsed - i * 0.21) / 0.32));
      ctx.save();
      ctx.globalAlpha = t;
      ctx.translate(x, (1 - t) ** 2 * 30);
      panel(ctx, -252, 443, 504, 368, 25, '#462338b8', '#cc8b96', 2);
      for (const [seat, dx, label] of [
        [v.seat, -123, '投票人'],
        [v.target, 123, '目标'],
      ] as const) {
        text(ctx, label, dx, 502, 29, GOLD, center);
        const actor = s.cast.find((a) => a.seat === seat);
        if (actor) {
          avatar(ctx, art, actor, dx - 77, 544, 154);
          text(ctx, name(actor), dx, 750, 32, CREAM, heading);
        } else text(ctx, '弃权', dx, 624, 45, CREAM, heading);
      }
      arrow(ctx, 0, 621);
      ctx.restore();
    }
    if (still || elapsed >= votes.length * 0.21 + 0.18)
      text(ctx, summary, 960, 898, 43, GOLD, heading);
  };
}

function message(b: Action) {
  if (b.kind === 'attack')
    return { line: '袭击 ' + b.target + ' 号', note: '狼队选定目标', tint: rose };
  if (b.kind === 'check') {
    const wolf = b.result === 'wolf';
    return {
      line: wolf ? ROLE_LABELS.wolf : '好人',
      note: b.target + ' 号的查验结果',
      tint: wolf ? rose : blue,
    };
  }
  const note = b.knownKillTarget ? '今夜 ' + b.knownKillTarget + ' 号遇袭' : '今夜无人遇袭';
  if (b.potion === 'none') return { line: '今夜不用药', note, tint: CREAM };
  const heal = b.potion === 'heal';
  return {
    line: heal ? '给 ' + b.target + ' 号解药' : '对 ' + b.target + ' 号下毒',
    note,
    tint: heal ? mint : lilac,
  };
}

/** 只画当前视角拿到的行动与查验阵营，不读取目标底牌，不将袭击当成出局。 */
export function drawNight(c: Pen, art: Artwork, s: Segment, board: Night) {
  if (board.kind === 'nightVote') return voteCard(c, art, s, board);
  const { line, note, tint } = message(board);
  frame(c, tint);
  const target = s.cast.find((a) => a.seat === board.target);
  const x = target ? 960 : 1260;
  if (board.kind === 'attack') pack(c, art, s.cast, board.wolves);
  else {
    const actor = s.cast.find((a) => a.seat === board.actor);
    if (actor) subject(c, art, actor, target ? 432 : 584, tint);
  }
  if (target) subject(c, art, target, 1488, tint);
  text(c, s.scene.title, x, 368, 59, CREAM, heading);
  if (target) {
    panel(c, x - 215, 554, 428, 3, 1.5, '#dfba8366');
    gild(c, x - 216, 555, 11);
    arrow(c, x + 193, 555);
  }
  seal(c, x, 555, board, tint);
  text(c, note, x, 737, 36, GOLD, center);
  return (ctx: Pen, elapsed: number, _duration: number, still: boolean) => {
    const t = still ? 1 : Math.min(1, Math.max(0, (elapsed - 0.21) / 0.32));
    ctx.save();
    ctx.globalAlpha = t;
    text(ctx, line, x, 836 + (1 - t) ** 2 * 30, 70, tint, { ...heading, max: 455 });
    ctx.restore();
    if (!still && target && elapsed < 0.85) gild(ctx, x - 215 + elapsed * 487, 555, 9);
  };
}
