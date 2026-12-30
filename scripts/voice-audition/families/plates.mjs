// 静态听审页。一句对应一张印刷式样张，插图仅等比取景。
import { actor, main, reserve, twins } from './cast.mjs';

const serif = 'Georgia, "STSong", "SimSun", serif';
const sans = '"Microsoft YaHei", sans-serif';

function setFont(c, size, face, weight = 500) {
  c.font = weight + ' ' + size + 'px ' + face;
}
function type(c, s, x, y, size, color, face = sans, weight = 500, align = 'left') {
  setFont(c, size, face, weight);
  c.fillStyle = color;
  c.textAlign = align;
  c.fillText(s, x, y);
}
function rule(c, x, y, x2, y2, color, w = 1) {
  c.lineWidth = w;
  c.strokeStyle = color;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x2, y2);
  c.stroke();
}
function gleam(c, x, y, r, color) {
  c.beginPath();
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x + r * 0.12, y - r * 0.12, x + r * 0.78, y);
  c.quadraticCurveTo(x + r * 0.12, y + r * 0.12, x, y + r);
  c.quadraticCurveTo(x - r * 0.12, y + r * 0.12, x - r * 0.78, y);
  c.quadraticCurveTo(x - r * 0.12, y - r * 0.12, x, y - r);
  c.fillStyle = color;
  c.fill();
}
export function face(c, img, a, x, y, r, ring) {
  const w = 4.85 * r,
    h = (w * img.height) / img.width;
  c.save();
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.clip();
  c.fillStyle = '#fff';
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.drawImage(img, x - (w * a.x) / 100, y - (h * a.y) / 100, w, h);
  c.restore();
  c.lineWidth = 3;
  c.strokeStyle = ring;
  c.beginPath();
  c.arc(x, y, r + 4, 0, Math.PI * 2);
  c.stroke();
}

export function imageField(c, img, a, split, bottom) {
  const scale = {
    claude: 1.45,
    glm: 1.24,
    grok: 1.05,
    qwen: 1.19,
    seed: 1.06,
    sol: 1.02,
    minimax: 1.06,
    deepseek: 1.05,
    kimi: 1.28,
    gpt: 1.04,
    astra: 1.04,
    gemini: 1.08,
  }[a.key];
  const w = split * scale,
    h = (w * img.height) / img.width;
  const x = Math.min(0, Math.max(split - w, split * 0.5 - (w * a.x) / 100));
  c.save();
  c.beginPath();
  c.rect(0, 0, split, bottom);
  c.clip();
  c.fillStyle = '#fff';
  c.fillRect(0, 0, split, bottom);
  c.drawImage(img, x, 12, w, h);
  c.restore();
}

export function printCard(canvas, art, scene, line) {
  const c = canvas.getContext('2d', { alpha: false });
  c.imageSmoothingQuality = 'high';
  const W = 1920,
    H = 1080,
    split = 778,
    bottom = 1026,
    left = split + 81,
    right = W - 80;
  const a = actor(line.key),
    group = scene.id === 'table' ? main : scene.id === 'sisters' ? twins : reserve;
  const seat = group.indexOf(a) + 1,
    which = Number(line.id.split('-').at(-1));
  const gold = '#f5d294',
    white = '#fef7e6',
    grey = '#b8aecc';
  c.fillStyle = '#171323';
  c.fillRect(0, 0, W, H);
  const hue = c.createRadialGradient(1240, 60, 0, 1240, 60, 1230);
  hue.addColorStop(0, a.color + 'a2');
  hue.addColorStop(1, a.color + '11');
  c.fillStyle = hue;
  c.fillRect(split, 0, W - split, bottom);
  for (const r of [324, 337, 385]) {
    c.beginPath();
    c.arc(W + 30, 0, r, 0, Math.PI);
    c.strokeStyle = '#ffe1ac30';
    c.lineWidth = 1.5;
    c.stroke();
  }
  gleam(c, W - 220, 225, 13, '#f4daaa90');
  imageField(c, art.get(a.image), a, split, bottom);
  rule(c, split, 0, split, bottom, gold, 4);
  rule(c, split + 14, 0, split + 14, bottom, '#ffebb12a', 1);
  type(c, 'Howl', left, 92, 53, gold, serif, 'italic 700');
  gleam(c, left + 180, 76, 14, gold);
  type(c, scene.title, left + 218, 89, 33, white, sans, 600);
  type(
    c,
    scene.subtitle +
      '   /   ' +
      String(which).padStart(2, '0') +
      ' / ' +
      String(scene.lines.length).padStart(2, '0'),
    right,
    88,
    25,
    white,
    sans,
    500,
    'right',
  );
  rule(c, left, 134, right, 134, '#f4d39269');
  const lead =
    scene.id === 'table'
      ? String(seat).padStart(2, '0') + ' 号发言'
      : scene.id === 'reserve'
        ? '备选声线'
        : seat === 1
          ? '同族试音　·　成熟版'
          : '同族试音　·　年轻版';
  type(c, lead, left, 233, 33, gold, sans, 600);
  const size = scene.id === 'sisters' ? 104 : 128;
  setFont(c, size, serif, 700);
  if (c.measureText(a.name).width > right - left) throw Error('模型名超出画面');
  type(c, a.name, left - 4, 370, size, white, serif, 700);
  rule(c, left + 4, 435, left + 58, 435, gold, 4);
  gleam(c, left + 80, 435, 12, gold);
  rule(c, left + 103, 435, right, 435, '#ffdfa740');
  const { rows } = line;
  if (rows?.join('') !== line.text) throw Error('中文排版与录音稿不符 ' + line.id);
  const fontsize = rows.length === 1 ? 65 : rows.length === 3 ? 53 : 59;
  const y = 603 - (rows.length - 1) * 44;
  for (const [i, row] of rows.entries()) {
    setFont(c, fontsize, sans, 600);
    if (c.measureText(row).width > right - left) throw Error('字幕越界 ' + line.id);
    const focus =
      i === rows.length - 1 &&
      [
        'table-01',
        'table-02',
        'table-11',
        'table-18',
        'table-19',
        'table-20',
        'sisters-05',
      ].includes(line.id);
    type(c, row, left, y + i * 88, fontsize, focus ? gold : white, sans, 600);
  }
  rule(c, left, 768, right, 768, '#ffdfa740');
  const step = (right - left) / group.length;
  for (const [i, item] of group.entries()) {
    const current = item === a;
    const x = left + (i + 0.5) * step;
    const r = group.length > 2 ? (current ? 42 : 34) : 49;
    if (!current) c.globalAlpha = 0.75;
    face(c, art.get(item.image), item, x, 871, r, current ? gold : '#c8bbdf33');
    type(
      c,
      item.name,
      x,
      974,
      group.length > 2 ? 20 : 31,
      current ? gold : white,
      serif,
      700,
      'center',
    );
    c.globalAlpha = 1;
    if (current) gleam(c, x, 792, 10, gold);
  }
  rule(c, 0, bottom, W, bottom, '#ccb37291');
  type(
    c,
    '立绘  ZipZipPipe' + (scene.id === 'table' ? '   /   DeepSeek 原型  上善无形' : ''),
    43,
    1062,
    21,
    grey,
  );
  type(c, '普通话  ·  虚构对白  ·  内部试镜', W - 58, 1062, 21, grey, sans, 500, 'right');
}
