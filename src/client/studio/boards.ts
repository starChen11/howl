import type { Scene, StudioActor } from '@shared/studio';
import { TERMS } from '@shared/terms';
import {
  formatHalfVotes,
  NORMAL_HALF_VOTES,
  SHERIFF_HALF_VOTES,
  tallyCountedVotes,
  type CountedVote,
} from '@shared/votes';
import {
  profile,
  seatName,
  avatar,
  CREAM,
  gild,
  GOLD,
  panel,
  type Pen,
  portrait,
  SERIF,
  text,
  WINE,
} from './art';
import type { Artwork, Segment } from './media';
import { drawNight } from './night';

type Board = NonNullable<Scene['board']>;
const center = { align: 'center' } as const;
const heading = { ...center, family: SERIF, weight: 700 };
const plum = '#261630';
const ivory = '#fff5dd';

function rule(c: Pen, x: number, y: number, half: number) {
  const line = c.createLinearGradient(x - half, y, x + half, y);
  line.addColorStop(0, '#f3cd8600');
  line.addColorStop(0.5, GOLD);
  line.addColorStop(1, '#f3cd8600');
  c.fillStyle = line;
  c.fillRect(x - half, y, 2 * half, 2);
  gild(c, x, y, 14);
}

function frame(c: Pen, top: number, height: number) {
  const fill = c.createLinearGradient(0, top, 0, top + height);
  fill.addColorStop(0, '#4c203ff9');
  fill.addColorStop(0.36, '#2c1936f9');
  fill.addColorStop(1, '#1b142bf9');
  panel(c, 104, top, 1712, height, 34, fill, GOLD, 3);
  panel(c, 114, top + 10, 1692, height - 20, 26, '#00000000', '#f4cf9078', 1.5);
  for (const x of [145, 1775]) for (const y of [top + 42, top + height - 42]) gild(c, x, y, 12);
}

function badge(c: Pen, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    c.lineTo(0, -45);
    c.lineTo(14, -24);
    c.rotate(Math.PI / 3);
  }
  c.closePath();
  c.fillStyle = GOLD;
  c.fill();
  c.strokeStyle = ivory;
  c.lineWidth = 2;
  c.stroke();
  c.beginPath();
  c.arc(0, 0, 23, 0, Math.PI * 2);
  c.fillStyle = WINE;
  c.fill();
  c.stroke();
  gild(c, 0, 0, 16);
  c.restore();
}

function sheriff(c: Pen, art: Artwork, s: Segment, actor: StudioActor, final: boolean) {
  frame(c, 314, 612);
  c.save();
  c.beginPath();
  c.roundRect(116, 326, 1688, 588, 24);
  c.clip();
  const light = c.createRadialGradient(522, 596, 45, 522, 596, 460);
  light.addColorStop(0, '#ffc778b0');
  light.addColorStop(1, '#e55e8200');
  c.fillStyle = light;
  c.fillRect(114, 324, 970, 592);
  portrait(c, art, actor, 535, 303, 962, 'confident', { width: 826, bottom: 913 });
  const fade = c.createLinearGradient(0, 785, 0, 916);
  fade.addColorStop(0, '#25162c00');
  fade.addColorStop(1, '#25162cf5');
  c.fillStyle = fade;
  c.fillRect(114, 785, 920, 132);
  c.restore();
  const x = 1255;
  badge(c, x, 425);
  text(c, s.scene.title, x, 552, 94, ivory, heading);
  rule(c, x, 635, 359);
  text(c, seatName(art, actor), x, 709, 54, GOLD, heading);
  const cue = final
    ? '总结发言后进入' + TERMS.banish.label + '投票'
    : TERMS.banish.label +
      '投票时，警长一票计 ' +
      formatHalfVotes(SHERIFF_HALF_VOTES) +
      ' ' +
      TERMS.vote.label;
  text(c, cue, x, 819, 32, CREAM, { ...center, weight: 500 });
}

function nominees(c: Pen, art: Artwork, s: Segment, seats: StudioActor['seat'][]) {
  const pitch = Math.min(306, 1530 / seats.length);
  const d = Math.min(224, pitch - 39);
  frame(c, 293, 662);
  text(c, s.scene.title, 960, 395, 63, ivory, heading);
  rule(c, 960, 466, 557);
  return (ctx: Pen, elapsed: number, _duration: number, still: boolean) => {
    for (const [i, seat] of seats.entries()) {
      const actor = s.cast.find((a) => a.seat === seat);
      if (!actor) continue;
      const t = still ? 1 : Math.min(1, Math.max(0, (elapsed - 0.085 * i) / 0.27));
      const x = 960 + (i - (seats.length - 1) / 2) * pitch;
      const y = 621 + (1 - t) ** 2 * 36;
      ctx.save();
      ctx.globalAlpha = t;
      avatar(ctx, art, actor, x - d / 2, y - d / 2, d);
      panel(ctx, x - 53, y + d / 2 - 24, 106, 49, 24, WINE, GOLD);
      text(ctx, seat + ' 号', x, y + d / 2 + 1, 26, ivory, center);
      text(ctx, profile(art, actor.character).name, x, y + d / 2 + 78, 43, ivory, heading);
      ctx.restore();
    }
  };
}

function groupBallots(votes: CountedVote[]) {
  const tally = tallyCountedVotes(votes);
  const highest = tally[0]?.halfVotes;
  const tied = highest === tally[1]?.halfVotes;
  const rows = tally
    .map(({ target, halfVotes }) => ({
      target,
      tag: halfVotes === highest ? (tied ? '并列最高' : '最高票') : '',
      voters: votes.filter((v) => v.target === target),
    }))
    .sort((a, b) => a.target - b.target);
  const skipped = votes.filter((v) => v.target === 'abstain');
  return skipped.length ? [...rows, { target: null, tag: '', voters: skipped }] : rows;
}

function placard(
  c: Pen,
  art: Artwork,
  cast: StudioActor[],
  target: CountedVote['seat'] | null,
  x: number,
  y: number,
  h: number,
  width: number,
  compact: boolean,
) {
  const actor = cast.find((a) => a.seat === target);
  const d = Math.min(compact ? 70 : 126, h - 29);
  if (actor) {
    const cx = compact ? 48 : 86;
    const edge = cx + d / 2;
    const label = x + (width + edge) / 2;
    const labelWidth = width - edge - (compact ? 22 : 32);
    avatar(c, art, actor, x + cx - d / 2, y - d / 2, d);
    text(c, actor.seat + ' 号', label, y - (compact ? 17 : 24), compact ? 22 : 28, GOLD, center);
    text(
      c,
      profile(art, actor.character).name,
      label,
      y + (compact ? 15 : 23),
      compact ? 30 : 43,
      ivory,
      { ...heading, max: labelWidth },
    );
  } else text(c, '弃权', x + width / 2, y, compact ? 29 : 41, CREAM, heading);
}

function voter(
  c: Pen,
  art: Artwork,
  actor: StudioActor,
  vote: CountedVote,
  x: number,
  y: number,
  d: number,
  progress: number,
) {
  const weighted = vote.target !== 'abstain' && vote.halfVotes !== NORMAL_HALF_VOTES;
  const label =
    String(actor.seat) +
    (weighted ? ' · ' + formatHalfVotes(vote.halfVotes) + ' ' + TERMS.vote.label : '');
  const size = Math.min(24, d * 0.3);
  const w = size * (weighted ? 4.3 : 1.66);
  const h = size * 1.45;
  c.save();
  c.globalAlpha = progress;
  c.translate(x, y + (1 - progress) ** 2 * 19);
  avatar(c, art, actor, -d / 2, -d / 2, d);
  panel(c, -w / 2, d / 2 - h * 0.6, w, h, h / 2, weighted ? GOLD : plum, GOLD);
  text(c, label, 0, d / 2 - h * 0.1, size, weighted ? plum : ivory, {
    ...center,
    weight: 700,
    max: w - 7,
  });
  c.restore();
}

/** 只动画已经同时公开的票。分组位置按座号固定，全部亮票后再突出最高票。 */
function voting(c: Pen, art: Artwork, s: Segment, ballots: CountedVote[]) {
  const votes = [...ballots].sort((a, b) => a.seat - b.seat);
  const rows = groupBallots(votes);
  const award = s.scene.kind === 'mvp';
  const compact = rows.length > 4;
  const n = compact ? Math.ceil(rows.length / 2) : rows.length;
  const w = compact ? 800 : 1624;
  const h = Math.min(223, 558 / n - 14);
  const start = 700 - ((h + 14) * n) / 2 + 7;
  const left = compact ? 222 : 378,
    right = w - (compact ? 151 : 238);
  const tallyX = (right + w) / 2;
  const max = compact ? 72 : 104;
  const shownAt = (i: number) => 0.12 + i * 0.205;
  const doneAt = shownAt(votes.length - 1) + 0.29;
  let total = 0;
  for (const vote of votes) if (vote.target !== 'abstain') total += vote.halfVotes;
  frame(c, 253, 764);
  text(c, s.scene.title, 960, 326, 54, ivory, heading);
  if (award) {
    text(c, '每人一票　·　可并列', 182, 329, 25, GOLD);
    for (const dx of [-191, 191]) gild(c, 960 + dx, 325, 18);
  }
  const xOf = (col: number) => 148 + col * 824;
  for (let col = 0; col < (compact ? 2 : 1); col++) {
    const x = xOf(col);
    for (const [label, dx] of [
      ['得票人', left / 2],
      ['投票人', (left + right) / 2],
      ['得票数', tallyX],
    ] as const)
      text(c, label, x + dx, start - 32, 26, GOLD, center);
  }
  return (ctx: Pen, elapsed: number, _duration: number, still: boolean) => {
    const finished = still || elapsed >= doneAt;
    const t = finished ? doneAt : elapsed;
    const count = votes.filter((_, i) => t > shownAt(i)).length;
    const progress = count + ' / ' + votes.length;
    text(ctx, finished ? '开票完成' : '正在开票', 1590, 329, 25, CREAM, { align: 'right' });
    text(ctx, progress, 1660, 329, 27, GOLD, center);
    for (const [i, row] of rows.entries()) {
      const x = xOf(Math.floor(i / n));
      const top = start + (i % n) * (h + 14),
        y = top + h / 2;
      const leading = finished && !!row.tag;
      const color = leading ? GOLD : '#ac83aa';
      panel(
        ctx,
        x,
        top,
        w,
        h,
        21,
        leading ? '#722345' : '#39233f',
        leading ? GOLD : '#805978',
        leading ? 3 : 1.5,
      );
      placard(ctx, art, s.cast, row.target, x, y, h, left, compact);
      panel(ctx, x + left - 3, top + 17, 2, h - 34, 1, '#f5cd8c55');
      const pitch = Math.min(max + 25, (right - left) / row.voters.length);
      const d = Math.min(max, h - 49, pitch - 19);
      let score = 0,
        people = 0;
      for (const [j, vote] of row.voters.entries()) {
        const f = Math.min(1, (t - shownAt(votes.indexOf(vote))) / 0.24);
        if (f <= 0) continue;
        const actor = s.cast.find((a) => a.seat === vote.seat);
        if (actor) voter(ctx, art, actor, vote, x + left + pitch * (j + 0.5), y - 11, d, f);
        people++;
        if (row.target) score += vote.halfVotes;
      }
      if (row.target && total) {
        const width = right - left - 28;
        panel(ctx, x + left + 14, top + h - 18, width, 6, 3, '#180f26');
        if (score) panel(ctx, x + left + 14, top + h - 18, (width * score) / total, 6, 3, color);
      }
      const value = row.target ? formatHalfVotes(score) + ' ' + TERMS.vote.label : people + ' 人';
      text(
        ctx,
        value,
        x + tallyX,
        y - (leading ? (compact ? 15 : 20) : 0),
        compact ? 32 : 48,
        leading ? GOLD : ivory,
        center,
      );
      if (leading)
        text(
          ctx,
          award ? (row.tag === '并列最高' ? '并列 MVP' : 'MVP') : row.tag,
          x + tallyX,
          y + (compact ? 20 : 32),
          compact ? 20 : 27,
          CREAM,
          center,
        );
    }
  };
}

export function drawBoard(c: Pen, art: Artwork, s: Segment, board: Board) {
  if (
    board.kind === 'nightVote' ||
    board.kind === 'attack' ||
    board.kind === 'check' ||
    board.kind === 'potion'
  )
    return drawNight(c, art, s, board);
  if (board.kind === 'vote') return voting(c, art, s, board.votes);
  if (board.kind === 'candidates' || board.kind === 'withdrawn')
    return nominees(c, art, s, board.seats);
  const actor = s.cast.find((a) => a.seat === s.scene.sheriff);
  if (actor) sheriff(c, art, s, actor, board.kind === 'final');
}
