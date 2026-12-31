import { avatar, CREAM, gild, GOLD, panel, type Pen, profile, SERIF, text } from './art';
import type { Afterword, Artwork, Segment } from './media';

const heading = { family: SERIF, weight: 700 } as const;

/** 只在制作后记里显示。投票取自正片，选题卡由编导提供，两者用不同的布局。 */
export function afterwordPanel(
  c: Pen,
  art: Artwork,
  s: Segment,
  data: NonNullable<Afterword['panel']>,
) {
  const x = 1112,
    w = 710;
  const frame = (title: string, y: number, h: number) => {
    panel(c, x, y, w, h, 26, '#1d132ff5', '#f1c791d4', 2);
    gild(c, x + 44, y + 50, 12);
    text(c, title, x + 76, y + 50, 36, GOLD, { ...heading, max: w - 112 });
  };
  if (data.kind === 'poll') {
    frame('评论区见', 148, 510);
    for (const [i, [title, note]] of data.options.entries()) {
      const y = 239 + i * 130;
      const active = data.pick === i;
      panel(
        c,
        x + 25,
        y,
        w - 50,
        115,
        18,
        active ? '#67354b' : '#39283ff5',
        active ? GOLD : '#ebbc941f',
        active ? 3 : 1,
      );
      panel(
        c,
        x + 49,
        y + 25,
        65,
        65,
        33,
        active ? GOLD : '#21142f',
        active ? '#fff0c6' : '#edc68a80',
      );
      text(c, 'ABC'.charAt(i), x + 81, y + 56, 36, active ? '#48253b' : GOLD, {
        family: 'Georgia,serif',
        align: 'center',
      });
      text(c, title, x + 139, y + 36, 34, active ? '#ffe4ae' : CREAM, { max: w - 192 });
      text(c, note, x + 139, y + 81, 26, active ? '#fff3e2' : '#ddcfde', {
        weight: 500,
        max: w - 192,
      });
    }
    return;
  }

  const groups = [...new Set(data.votes.map((v) => v.target))]
    .map((target) => {
      const voters = data.votes.filter((v) => v.target === target);
      return { target, voters, tally: voters.reduce((sum, v) => sum + v.halfVotes, 0) / 2 };
    })
    .sort((a, b) => b.tally - a.tally);
  const h = 112 + groups.length * 155,
    top = 411 - h / 2;
  frame(data.title, top, h);
  for (const [i, { target, voters, tally }] of groups.entries()) {
    const y = top + 93 + i * 155;
    const actor = s.cast.find((a) => a.seat === target);
    panel(c, x + 24, y, w - 48, 137, 19, '#442338ed', '#fbd49233');
    if (actor) avatar(c, art, actor, x + 46, y + 12, 48);
    const label = actor
      ? '投给 ' + actor.seat + ' 号 · ' + profile(art, actor.character).name
      : '弃票';
    text(c, label, x + (actor ? 108 : 48), y + 36, 29, CREAM);
    text(c, actor ? tally + ' 票' : voters.length + ' 人', x + w - 48, y + 36, 32, GOLD, {
      align: 'right',
    });
    voters.forEach(({ seat }, j) => {
      const v = s.cast.find((a) => a.seat === seat);
      const left = x + 46 + j * 68;
      if (v) avatar(c, art, v, left, y + 69, 56);
      panel(c, left + 36, y + 99, 30, 30, 15, '#211329', GOLD, 1);
      text(c, String(seat), left + 51, y + 114, 21, CREAM, { align: 'center' });
    });
  }
}
