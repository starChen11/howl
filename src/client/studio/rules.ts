import type { Cut } from '@shared/studio';
import { CREAM, GOLD, HEIGHT, SERIF, WIDTH, gild, panel, text, type Pen } from './art';

const centered = { align: 'center', family: SERIF, weight: 700 } as const;

export function drawRules(c: Pen, title: string, rules: Extract<Cut, { kind: 'brief' }>) {
  const shade = c.createLinearGradient(0, 0, 0, HEIGHT);
  shade.addColorStop(0, '#1a1034df');
  shade.addColorStop(0.46, '#1e173355');
  shade.addColorStop(1, '#1a0e2cef');
  c.fillStyle = shade;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  text(c, 'Howl', 98, 78, 51, GOLD, { family: 'Georgia,serif', weight: 700 });
  text(c, '规 则 速 览', 960, 88, 35, GOLD, centered);
  for (const side of [-1, 1]) {
    gild(c, 960 + side * 152, 88, 12);
    const line = c.createLinearGradient(960 + side * 175, 0, 960 + side * 435, 0);
    line.addColorStop(0, '#edc995c9');
    line.addColorStop(1, '#edc99500');
    c.fillStyle = line;
    c.fillRect(960 + side * 175, 87, side * 260, 2);
  }
  text(c, rules.deck, 1822, 78, 32, GOLD, { align: 'right' });
  text(c, title, 960, rules.wolfRule ? 178 : 211, rules.wolfRule ? 76 : 92, CREAM, centered);
  if (rules.wolfRule) {
    text(c, rules.wolfRule, 960, 267, 45, '#ffe0ac', { ...centered, max: 1580 });
  }
  const ink = c.createLinearGradient(280, 0, 1640, 0);
  ink.addColorStop(0, '#371936f5');
  ink.addColorStop(0.35, '#21152ff5');
  ink.addColorStop(1, '#1c1834ee');
  panel(c, 280, 318, 1360, 512, 36, ink, '#efc28fba', 3);
  panel(c, 291, 329, 1338, 490, 27, 'transparent', '#ffd69d55', 1.5);
  rules.rows.forEach(([label, detail], i) => {
    const y = 414 + i * 160;
    if (i) panel(c, 352, y - 80, 1216, 2, 1, '#edc88845');
    text(c, label, 490, y, 58, GOLD, centered);
    gild(c, 650, y, 15);
    text(c, detail, 729, y, 53, CREAM, { weight: 500, max: 835 });
  });
  text(c, rules.note, 960, 927, 49, '#ffe0ac', { align: 'center', max: 1600 });
  gild(c, 960, 1020, 14);
}
