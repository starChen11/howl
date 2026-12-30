import { CHARACTERS, type CharacterId } from '@shared/characters';
import {
  focusOf,
  isPreview,
  isStory,
  type Scene,
  type StudioActor,
  type Viewpoint,
} from '@shared/studio';
import { ROLE_LABELS } from '@shared/terms';
import { CHARACTER_ROSTER } from '../characters/roster';
import type { Artwork, Performer } from './media';

export const WIDTH = 1920,
  HEIGHT = 1080;
export const SERIF = '"Songti SC","STSong","SimSun",serif';
export const SANS = '"Microsoft YaHei","PingFang SC",sans-serif';
export const INK = '#42223b',
  CREAM = '#fff2d9',
  GOLD = '#ecc285',
  WINE = '#8d244b';
export type Pen = CanvasRenderingContext2D;
const defaults = new Map(
  CHARACTER_ROSTER.map((p) => [p.id, { ...p, trait: CHARACTERS[p.id].trait }]),
);

export function profile(art: Artwork, id: CharacterId): Performer {
  const p = art.performers?.get(id) ?? defaults.get(id);
  if (!p) throw new Error('未找到演员资料');
  return p;
}

export const seatName = (art: Artwork, a: StudioActor) =>
  a.seat + ' 号 · ' + profile(art, a.character).name;

export function viewpointTitle(view: Viewpoint, art?: Artwork) {
  if (view === 'strategy') return '全知博弈';
  if (view === 'suspense') return '悬疑推理';
  if (view === 'roles') return '全知视角 · 只看身份';
  if (view === 'all') return '全知视角 · ' + (art?.edition ?? '全部公开');
  if (view === 'audience') return '观众视角 · 只看模型';
  const actor = focusOf(view);
  if (!actor) throw new Error('无法识别角色视角');
  return (
    (art?.performers?.get(actor)?.name ?? CHARACTERS[actor].name) +
    (isStory(view) ? ' · 单人故事' : '视角')
  );
}

export function panel(
  c: Pen,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  border?: string,
  weight = 2,
) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  if (border) {
    c.lineWidth = weight;
    c.strokeStyle = border;
    c.stroke();
  }
}
export function text(
  c: Pen,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  options: { align?: CanvasTextAlign; family?: string; weight?: number; max?: number } = {},
) {
  c.textBaseline = 'middle';
  c.textAlign = options.align ?? 'left';
  c.font = (options.weight ?? 600) + ' ' + size + 'px ' + (options.family ?? SANS);
  c.fillStyle = color;
  c.fillText(s, x, y, options.max ?? WIDTH);
}

export function backdrop(c: Pen, art: Artwork, night: boolean) {
  const image = art.get('/observatory/' + (night ? 'night' : 'day') + '.webp');
  c.fillStyle = night ? '#231e3a' : '#d4b291';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  if (image) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale,
      h = image.naturalHeight * scale;
    c.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  }
  const shade = c.createRadialGradient(960, 530, 80, 960, 530, 1170);
  shade.addColorStop(0, '#32132905');
  shade.addColorStop(1, night ? '#160e2bc7' : '#280f3666');
  c.fillStyle = shade;
  c.fillRect(0, 0, WIDTH, HEIGHT);
}

export function avatar(c: Pen, art: Artwork, a: StudioActor, x: number, y: number, d: number) {
  c.save();
  c.beginPath();
  c.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
  c.fillStyle = '#f8dcc2';
  c.fill();
  c.strokeStyle = GOLD;
  c.lineWidth = 3;
  c.stroke();
  c.clip();
  const img = art.get(profile(art, a.character).avatar);
  if (img) {
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, x, y, d, d);
  } else text(c, String(a.seat), x + d / 2, y + d / 2, d * 0.48, WINE, { align: 'center' });
  c.restore();
}

// 统一的原创剪影。路径、发型和颜色固定，不从任何参赛角色的图片取轮廓。
export function mystery(c: Pen) {
  const figure = new Path2D(
    'M-395 670 Q-377 509 -242 481 Q-305 442 -280 357 Q-271 410 -217 409 ' +
      'C-296 307 -189 147 -217 16 Q-241 24 -261 68 Q-248 -6 -215 -36 ' +
      'C-231 -190 -142 -277 -31 -275 Q-103 -322 -119 -282 Q-111 -351 -8 -288 ' +
      'C77 -303 164 -250 190 -178 Q225 -133 212 -62 Q252 -21 253 43 ' +
      'Q233 -3 211 0 C185 153 295 295 223 397 Q262 392 286 344 ' +
      'Q307 430 229 475 Q360 515 395 670 Z',
  );
  const fill = c.createLinearGradient(0, -290, 0, 510);
  fill.addColorStop(0, '#302348');
  fill.addColorStop(0.48, '#1c142e');
  fill.addColorStop(1, '#130f23');
  c.fillStyle = fill;
  c.strokeStyle = '#f6cc91c4';
  c.lineWidth = 3;
  c.shadowColor = '#c296ee';
  c.shadowBlur = 22;
  c.stroke(figure);
  c.shadowBlur = 0;
  c.fill(figure);
  c.strokeStyle = '#e5b8804f';
  c.lineWidth = 2;
  for (const sign of [-1, 1]) {
    c.save();
    c.scale(sign, 1);
    c.beginPath();
    c.moveTo(54, 222);
    c.bezierCurveTo(88, 308, 177, 319, 242, 365);
    c.lineTo(208, 399);
    c.lineTo(280, 490);
    c.lineTo(42, 612);
    c.lineTo(113, 400);
    c.stroke();
    c.beginPath();
    c.moveTo(0, 424);
    c.quadraticCurveTo(66, 365, 110, 302);
    c.stroke();
    c.restore();
  }
  gild(c, 0, 427, 23);
  c.shadowColor = '#f8c784b0';
  c.shadowBlur = 25;
  text(c, '?', 0, 15, 330, CREAM, { align: 'center', family: 'Georgia,serif', weight: 500 });
  c.shadowBlur = 0;
}

export function portrait(
  c: Pen,
  art: Artwork,
  actor: StudioActor,
  center: number,
  y: number,
  h: number,
  expression?: 'confident' | 'sad' | 'smirk',
  column?: { width: number; bottom: number },
) {
  if (actor.family === 'hidden') {
    c.save();
    c.translate(center, y + h * 0.34);
    c.scale(h / 1020, h / 1020);
    mystery(c);
    c.restore();
    return;
  }
  const p = profile(art, actor.character);
  const img = (expression ? art.get(p.expressions[expression]) : undefined) ?? art.get(p.portrait);
  if (!img) {
    avatar(c, art, actor, center - h * 0.16, y + h * 0.15, h * 0.32);
    return;
  }
  const inset = p.inset ?? 0;
  const top = y + h * inset;
  const height = h * (p.wide?.scale ?? 1 - inset);
  const width = (height * img.naturalWidth) / img.naturalHeight;
  const offset = width * (p.wide?.centerX ?? 0.5);

  // 同一镜头高度下，分栏宽度只决定裁切范围，保持单人发言时的人物比例。
  if (!column || !p.wide) {
    c.drawImage(img, center - offset, top, width, height);
    return;
  }
  const layer = document.createElement('canvas');
  layer.width = column.width;
  layer.height = Math.ceil(column.bottom - top);
  const ctx = layer.getContext('2d');
  if (!ctx) throw new Error('无法绘制横幅立绘');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, layer.width / 2 - offset, 0, width, height);
  fadePortrait(ctx, layer.height * 0.78, layer.height, true);
  c.drawImage(layer, center - layer.width / 2, top);
}

/** 在独立的人物图层上渐隐，横幅两侧的翅膀和武器也过渡到背景。 */
export function fadePortrait(ctx: Pen, from: number, to: number, sides: boolean) {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  if (sides) {
    const edge = ctx.createLinearGradient(0, 0, width, 0);
    edge.addColorStop(0, '#0000');
    edge.addColorStop(0.14, '#000');
    edge.addColorStop(0.86, '#000');
    edge.addColorStop(1, '#0000');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, width, height);
  }
  const fade = ctx.createLinearGradient(0, from, 0, to);
  fade.addColorStop(0, '#000');
  fade.addColorStop(1, '#0000');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function gild(c: Pen, center: number, y: number, r: number) {
  c.save();
  c.translate(center, y);
  c.fillStyle = GOLD;
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    c.lineTo(0, -r);
    c.lineTo(r * 0.21, -r * 0.21);
    c.rotate(Math.PI / 2);
  }
  c.closePath();
  c.fill();
  c.restore();
}

/** 上方固定座位带。角色身份与模型完全来自当前段落的投影。 */
export function roster(c: Pen, art: Artwork, cast: StudioActor[], scene: Scene, view: Viewpoint) {
  const { out, seat: speaker, sheriff } = scene;
  const preview = isPreview(scene);
  const anonymous = preview && (view === 'suspense' || view === 'audience');
  for (const a of cast) {
    const x = 32 + (a.seat - 1) * 207;
    const focus = speaker === a.seat;
    const mine = a.character === focusOf(view);
    const awarded = scene.kind === 'mvp' || scene.kind === 'acceptance';
    const departed = !awarded && out.includes(a.seat);
    const y = focus ? 85 : 92;
    const frame = focus ? '#ffdaa2' : mine ? '#f5aaca' : '#dab27f99';
    panel(
      c,
      x,
      y,
      198,
      anonymous ? 88 : 130,
      15,
      focus ? '#842044f5' : mine ? '#53223ff0' : departed ? '#221b2de8' : '#211831e8',
      frame,
      focus || mine ? 4 : 1.6,
    );
    c.save();
    if (departed && !focus) c.globalAlpha = 0.48;
    avatar(c, art, a, x + 12, y + 13, 62);
    c.restore();
    const name = profile(art, a.character).name;
    text(
      c,
      a.seat + (name.length > 5 ? '·' : ' · ') + name,
      x + 84,
      y + (anonymous && !focus ? 44 : 29),
      26,
      CREAM,
      {
        family: SERIF,
        weight: 700,
        max: 105,
      },
    );
    const icon =
      focus && scene.kind === 'thought'
        ? '心声'
        : awarded
          ? focus
            ? 'MVP'
            : '参赛者'
          : sheriff === a.seat
            ? '警长'
            : departed
              ? '出局'
              : focus
                ? '发言中'
                : mine
                  ? '主视角'
                  : preview
                    ? ''
                    : '在场';
    text(c, icon, x + 85, y + 62, 20, focus || (!awarded && sheriff === a.seat) ? GOLD : '#e4d8e8');
    const role = a.role && ROLE_LABELS[a.role];
    if (role) text(c, role, x + 99, y + (a.model ? 89 : 101), 23, GOLD, { align: 'center' });
    if (a.model && !(preview && !a.role))
      text(c, a.model, x + 99, y + (role ? 113 : 101), role ? 19 : 21, '#fff6ff', {
        align: 'center',
        weight: 500,
        max: 182,
      });
    if (!a.model && !role)
      text(c, '— 未揭晓 —', x + 99, y + 102, 19, '#e3d7e2', { align: 'center', weight: 400 });
  }
}
