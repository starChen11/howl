import type { Scene } from '@shared/studio';
import { CREAM, GOLD, HEIGHT, SERIF, WIDTH, gild, panel, text, type Pen } from './art';

const centered = { align: 'center', family: SERIF, weight: 700 } as const;

export function drawRules(c: Pen, title: string, rules: NonNullable<Scene['rules']>) {
  const shade = c.createLinearGradient(0, 0, 0, HEIGHT);
  shade.addColorStop(0, '#1a1034df');
  shade.addColorStop(0.46, '#1e173355');
  shade.addColorStop(1, '#1a0e2cef');
  c.fillStyle = shade;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  text(c, 'Howl', 98, 78, 51, GOLD, { family: 'Georgia,serif', weight: 700 });
  text(c, '对 局 规 则', 960, 88, 35, GOLD, centered);
  for (const side of [-1, 1]) {
    gild(c, 960 + side * 152, 88, 12);
    const line = c.createLinearGradient(960 + side * 175, 0, 960 + side * 435, 0);
    line.addColorStop(0, '#edc995c9');
    line.addColorStop(1, '#edc99500');
    c.fillStyle = line;
    c.fillRect(960 + side * 175, 87, side * 260, 2);
  }
  text(c, '0' + rules.page + '  /  03', 1822, 78, 35, GOLD, {
    align: 'right',
    family: 'Georgia,serif',
  });
  text(c, title, 960, 211, 92, CREAM, centered);
  const ink = c.createLinearGradient(118, 0, 1802, 0);
  ink.addColorStop(0, '#371936f5');
  ink.addColorStop(0.35, '#21152ff5');
  ink.addColorStop(1, '#1c1834ee');
  panel(c, 112, 318, 1696, 512, 36, ink, '#efc28fba', 3);
  panel(c, 123, 329, 1674, 490, 27, 'transparent', '#ffd69d55', 1.5);
  rules.rows.forEach(([label, detail], i) => {
    const y = 414 + i * 160;
    if (i) panel(c, 184, y - 80, 1552, 2, 1, '#edc88845');
    text(c, label, 303, y, 56, GOLD, centered);
    gild(c, 465, y, 15);
    text(c, detail, 533, y, 48, CREAM, { weight: 500, max: 1200 });
  });
  text(c, rules.note, 960, 927, 49, '#ffe0ac', { align: 'center', max: 1600 });
  for (let page = 1; page <= 3; page++) {
    const x = 960 + (page - 2) * 98;
    if (rules.page === page) gild(c, x, 1020, 17);
    else panel(c, x - 32, 1018, 64, 4, 2, '#ffd08c88');
  }
}
