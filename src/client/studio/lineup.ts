import { studioModelLabel } from '@shared/studio-cast';
import { ROLE_LABELS } from '@shared/terms';
import { publicFamilyLineup } from '@shared/studio-families';
import { focusOf, type StudioActor, type RenderView } from '@shared/studio';
import {
  CREAM,
  GOLD,
  HEIGHT,
  SERIF,
  WIDTH,
  gild,
  mystery,
  panel,
  portrait,
  profile,
  text,
  viewpointTitle,
  type Pen,
} from './art';
import type { Artwork, Segment } from './media';

const center = { align: 'center', weight: 700, family: SERIF } as const;
const display = { family: SERIF, weight: 700 } as const;

/** 介绍镜头采用比牌桌更窄的信息范围。旧版非家族名单按型号排序，既不按座号，也不根据底牌排版。 */
export function presentedCast(cast: StudioActor[], view: RenderView) {
  const focus = focusOf(view);
  if (focus) {
    const actor = cast.find((a) => a.character === focus);
    if (!actor) throw Error('本局没有指定的主角');
    return { kind: 'solo', actor } as const;
  }
  if (view === 'audience' || view === 'suspense') {
    if (publicFamilyLineup(cast)) {
      const people = cast.map(({ seat, character, model }) => ({
        seat,
        character,
        ...(model ? { model } : {}),
      }));
      return { kind: 'table', people } as const;
    }
    const counts = new Map<string, number>();
    for (const { model } of cast) if (model) counts.set(model, (counts.get(model) ?? 0) + 1);
    return {
      kind: 'models',
      names: [...counts].sort(([a], [b]) => a.localeCompare(b, 'en')),
    } as const;
  }
  const people = cast.map(({ seat, character, role, model }) => ({
    seat,
    character,
    ...(role && (view !== 'pack' || role === 'wolf') ? { role } : {}),
    ...(model ? { model } : {}),
  }));
  if (view === 'pack') people.sort((a, b) => Number(!!b.role) - Number(!!a.role));
  return { kind: 'table', people } as const;
}

function stars(c: Pen, x: number, y: number, r: number) {
  c.save();
  const glow = c.createRadialGradient(x, y, 0, x, y, r * 1.35);
  glow.addColorStop(0, '#f3bf8b59');
  glow.addColorStop(0.63, '#b68bff35');
  glow.addColorStop(1, '#57347d00');
  c.fillStyle = glow;
  c.fillRect(x - r * 1.4, y - r * 1.4, r * 2.8, r * 2.8);
  for (const radius of [r, r - 16, r - 57]) {
    c.strokeStyle = radius === r ? '#ffdfa193' : '#ffda9559';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    c.stroke();
  }
  for (let i = 0; i < 72; i++) {
    const a = (i * Math.PI) / 36;
    const point = (d: number) => [x + d * Math.cos(a), y + d * Math.sin(a)] as const;
    c.beginPath();
    c.moveTo(...point(r - 23));
    c.lineTo(...point(r - (i % 3 ? 30 : 48)));
    c.stroke();
    if (i % 6 === 0) gild(c, ...point(r), i % 18 ? 10 : 17);
  }
  c.restore();
}

function nameList(c: Pen, names: [string, number][]) {
  text(c, '参赛模型', 842, 225, 81, CREAM, display);
  text(c, '九席同桌　·　身份在结算时揭晓', 847, 325, 33, GOLD, { weight: 500 });
  const columns = names.length > 5 ? 2 : 1;
  const rows = Math.ceil(names.length / columns);
  const top = 650 - (rows - 1) * 55;
  for (const [i, [name, count]] of names.entries()) {
    const x = 840 + Math.floor(i / rows) * 505,
      y = top + (i % rows) * 110;
    const w = columns === 1 ? 820 : 476;
    panel(c, x, y - 43, w, 86, 15, '#3b2846c9', '#d4a36a66', 1.6);
    gild(c, x + 35, y, 10);
    text(c, name, x + 65, y, 35, CREAM, { weight: 500, max: w - (count > 1 ? 191 : 89) });
    if (count > 1)
      text(c, '× ' + count, x + w - 32, y, 38, GOLD, { align: 'right', family: 'Georgia,serif' });
  }
  text(c, '按模型名称排列', 845, 972, 26, '#cfbada', { weight: 400 });
}

function solo(c: Pen, actor: StudioActor, art: Artwork) {
  const { name, trait } = profile(art, actor.character);
  text(c, '跟随 ' + actor.seat + ' 号的视角', 922, 237, 38, GOLD, display);
  text(c, name, 912, 387, 126, CREAM, display);
  text(c, trait, 925, 511, 43, profile(art, actor.character)?.accentNight ?? GOLD);
  panel(c, 921, 578, 813, 2, 1, '#f3cc8766');
  if (actor.role) {
    text(c, '身份', 926, 662, 32, GOLD);
    text(c, ROLE_LABELS[actor.role], 1050, 662, 50, CREAM, display);
  }
  if (actor.model) {
    text(c, '模型', 926, 770, 32, GOLD);
    text(c, studioModelLabel(actor.model), 1050, 770, 45, CREAM, { weight: 500, max: 690 });
  }
  gild(c, 936, 918, 12);
  text(c, '其余八席的底牌，结算时揭晓', 974, 918, 33, '#e6d8ec', { weight: 400 });
}

function table(
  c: Pen,
  art: Artwork,
  people: StudioActor[],
  page: number,
  p: number,
  pack: boolean,
) {
  const cast = people.slice(3 * page, 3 * page + 3);
  const title = pack ? (page === 0 ? '狼 队 三 人 组' : '好人阵营 · 底牌待揭晓') : '本 局 阵 容';
  text(c, title, 960, 89, 49, CREAM, center);
  for (const [i, a] of cast.entries()) {
    const x = 74 + i * 602;
    const style = profile(art, a.character);
    c.save();
    const progress = Math.max(0, Math.min(1, p - i * 0.21));
    c.translate(x, 166 + 42 * (1 - progress) ** 3);
    c.globalAlpha = 0.2 + 0.8 * progress;
    const fill = c.createLinearGradient(0, 0, 400, 670);
    fill.addColorStop(0, (style?.accentDay ?? '#623761') + 'ed');
    fill.addColorStop(1, '#281d40');
    panel(c, 0, 0, 568, 808, 32, fill, '#ffd598cc', 3);
    c.clip();
    stars(c, 284, 309, 260);
    portrait(c, art, a, 284, 23, 870, undefined, { width: 568, bottom: 808 });
    const shadow = c.createLinearGradient(0, 365, 0, 693);
    shadow.addColorStop(0, '#1e102c00');
    shadow.addColorStop(0.7, '#1e102ce8');
    shadow.addColorStop(1, '#170f24');
    c.fillStyle = shadow;
    c.fillRect(0, 365, 568, 450);
    panel(c, 25, 26, 111, 57, 28, '#160c23ed', '#f1ca88ca');
    text(c, a.seat + ' 号', 80, 55, 31, GOLD, center);
    if (a.role) {
      const wolf = a.role === 'wolf';
      panel(c, 365, 26, 178, 57, 28, wolf ? '#871e45' : '#142039ee', wolf ? '#ffabac' : '#eacc91');
      text(c, ROLE_LABELS[a.role], 454, 55, 33, CREAM, center);
    }
    text(c, style.name, 284, 595, 75, CREAM, center);
    gild(c, 284, 660, 11);
    for (const sign of [-1, 1]) panel(c, 284 + sign * 25, 659, sign * 145, 2, 1, '#d4aa7799');
    text(
      c,
      a.model ? studioModelLabel(a.model) : style.trait,
      284,
      726,
      a.model ? 41 : 44,
      a.model ? '#ffe1b0' : CREAM,
      {
        align: 'center',
        max: 512,
        weight: 500,
      },
    );
    c.restore();
  }
  for (let i = 0; i < 3; i++) {
    const x = 867 + i * 93;
    if (i === page) gild(c, x, 1026, 14);
    else panel(c, x - 26, 1024, 52, 4, 2, '#ffd08c99');
  }
}

export function drawLineup(c: Pen, art: Artwork, s: Segment, view: RenderView) {
  const cast = presentedCast(s.cast, view);
  const shade = c.createLinearGradient(0, 0, WIDTH, 0);
  shade.addColorStop(0, '#1710259c');
  shade.addColorStop(0.48, '#21132ee8');
  shade.addColorStop(1, '#160f25f5');
  c.fillStyle = shade;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  text(c, 'Howl', 78, 85, 49, GOLD, { family: 'Georgia,serif', weight: 700 });
  gild(c, 235, 85, 11);
  text(c, viewpointTitle(view, art), 1835, 87, 31, GOLD, { align: 'right', weight: 500 });
  if (cast.kind === 'table') {
    return (ctx: Pen, t: number, duration: number, still: boolean) => {
      const at = (t * 3) / duration,
        page = Math.min(2, Math.floor(at));
      table(
        ctx,
        art,
        cast.people,
        page,
        still ? 1 : Math.min(1.5, (at - page) * 12),
        view === 'pack',
      );
    };
  }
  const x = cast.kind === 'solo' ? 480 : 386;
  stars(c, x, 549, 365);
  if (cast.kind === 'models') {
    c.save();
    c.translate(x, 539);
    mystery(c);
    c.restore();
    nameList(c, cast.names);
  } else {
    portrait(c, art, cast.actor, x, 98, 1322, undefined, { width: 854, bottom: HEIGHT });
    solo(c, cast.actor, art);
  }
  const edge = c.createLinearGradient(0, 857, 0, 1080);
  edge.addColorStop(0, '#1d102b00');
  edge.addColorStop(1, '#160e26f2');
  c.fillStyle = edge;
  c.fillRect(0, 857, x + 395, 223);
  return (ctx: Pen, t: number, duration: number, still: boolean) => {
    if (still) return;
    for (let i = 0; i < 4; i++) {
      const a = t * 0.18 + Math.PI * (i * 0.5 + 0.15);
      gild(ctx, x + 365 * Math.cos(a), 549 + 365 * Math.sin(a), 9 + Math.sin(t * 3 + i) * 3);
    }
    if (t < 0.22 || t > duration - 0.22) {
      ctx.fillStyle = 'rgba(16,9,28,' + 0.65 * (1 - Math.min(t, duration - t) / 0.22) + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  };
}
