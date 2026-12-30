// 此片的全知视角版式。社区立绘只做静态等比取景，计票、技能、语音与复盘共用一份投影。
import {
  backdrop,
  panel,
  gild,
  text,
  INK,
  WINE,
  GOLD,
  CREAM,
} from '../../../src/client/studio/art';
import { drawRules } from '../../../src/client/studio/rules';
import { ROLE_LABELS } from '../../../src/shared/terms';
import { formatHalfVotes, tallyCountedVotes } from '../../../src/shared/votes';
import { face, imageField } from '../../voice-audition/families/plates.mjs';

const mid = { align: 'center' };
const end = { align: 'right' };
const book = { family: 'Georgia,"SimSun",serif', weight: 700 };
const title = { ...book, ...mid };
const milk = '#fffaf0',
  gold = '#ffdb98',
  dark = '#211930';
const two = (n) => String(n).padStart(2, '0');
const roleColor = (a) =>
  a.role === 'wolf' ? '#ff9c99' : a.role === 'villager' ? '#f2e5cc' : '#92e4e2';
const nameOf = (a) => a.seat + ' 号 · ' + a.name;
const brand = '编排样片  /  非模型实战';

function rule(c, x, y, w, ink = GOLD) {
  const gradient = c.createLinearGradient(x, 0, x + w, 0);
  gradient.addColorStop(0, ink + '00');
  gradient.addColorStop(0.45, ink + 'bb');
  gradient.addColorStop(1, ink + '00');
  c.fillStyle = gradient;
  c.fillRect(x, y - 1, w, 2);
  gild(c, x + w / 2, y, 11);
}

function plaque(c, x, y, w, h, fill = '#241c36ed', r = 24) {
  panel(c, x, y, w, h, r, fill, '#edc891ed', 3);
  panel(c, x + 8, y + 8, w - 16, h - 16, r - 6, 'transparent', '#d1a0648c', 1.5);
}

function portrait(c, art, a, x, y, w, h) {
  c.save();
  c.shadowColor = '#130c2780';
  c.shadowBlur = 38;
  c.shadowOffsetY = 12;
  panel(c, x - 8, y - 8, w + 16, h + 16, 32, dark, gold, 3);
  c.restore();
  c.save();
  c.translate(x, y);
  c.beginPath();
  c.roundRect(0, 0, w, h, 25);
  c.clip();
  imageField(c, art.get(a.image), a, w, h);
  const shade = c.createLinearGradient(0, h * 0.7, 0, h);
  shade.addColorStop(0, '#1f132f00');
  shade.addColorStop(1, '#170e2bb8');
  c.fillStyle = shade;
  c.fillRect(0, h * 0.7, w, h * 0.3);
  c.restore();
}

function head(c, art, a, x, y, r, color = GOLD) {
  face(c, art.get(a.image), a, x, y, r, color);
}

function banner(c, { day, night, title: phase, part, teaser, replay }) {
  const review = part === 'review';
  panel(c, 0, 0, 1920, 82, 0, '#181127ef');
  text(c, 'Howl', 63, 43, 46, gold, book);
  gild(c, 222, 42, 11);
  text(
    c,
    teaser
      ? '本局片段'
      : replay
        ? '原声回看'
        : review
          ? '赛后复盘'
          : '第 ' + day + ' ' + (night ? '夜' : '天'),
    252,
    43,
    30,
    CREAM,
  );
  text(c, phase.startsWith('第 ') ? '天亮公布' : phase, 960, 43, 38, gold, title);
  text(c, '全知视角   ·   ' + brand, 1856, 43, 24, '#e4d9e7', end);
  panel(c, 0, 80, 1920, 2, 0, '#f4ba6a91');
}

function seats(c, art, cast, s) {
  for (const a of cast) {
    const active = a.seat === s.seat;
    const flagged = s.sheriff === a.seat && s.part !== 'review';
    const dead = s.out.includes(a.seat) && !active && s.part !== 'review';
    const x = 42 + (a.seat - 1) * 205,
      y = 103;
    panel(
      c,
      x,
      y,
      195,
      101,
      16,
      active ? WINE : '#191329ef',
      active ? gold : flagged ? '#ffcc79' : '#e5bd8b99',
      active ? 4 : 1.6,
    );
    c.save();
    if (dead) c.globalAlpha = 0.5;
    head(c, art, a, x + 44, y + 45, 31, active ? gold : '#d5b58b');
    panel(c, x + 40, y + 59, 35, 33, 16, dark, GOLD, 1.6);
    text(c, String(a.seat), x + 57, y + 76, 23, milk, mid);
    text(c, a.name, x + 132, y + 32, 25, milk, { ...title, max: 111 });
    c.restore();
    text(
      c,
      dead ? '已出局' : ROLE_LABELS[a.role],
      x + 133,
      y + 68,
      23,
      dead ? '#ccbdcb' : active ? milk : roleColor(a),
      mid,
    );
    if (flagged) {
      panel(c, x + 1, y - 9, 44, 28, 8, gold);
      text(c, '警', x + 23, y + 6, 21, INK, mid);
    }
  }
}

// 按停顿和语义换行，字幕直接显示，不等逐字打完再切席。
function wrap(copy, limit) {
  const chars = Array.from(copy),
    memo = new Map();
  function best(i) {
    if (i === chars.length) return { cost: 0, rows: [] };
    if (memo.has(i)) return memo.get(i);
    let winner;
    for (let j = i + 1; j <= Math.min(i + limit, chars.length); j++) {
      const next = chars[j] ?? ' ';
      if ('，。！？、；”……号'.includes(next) || chars[j - 1] === '“') continue;
      const rest = best(j);
      if (!rest) continue;
      const gap = limit - (j - i);
      const penalty = '，。！？、；”…'.includes(chars[j - 1]) ? 0 : 1800;
      const cost = rest.cost + gap * gap * (j === chars.length ? 0.32 : 1) + penalty + 19;
      if (!winner || cost < winner.cost)
        winner = { cost, rows: [chars.slice(i, j).join(''), ...rest.rows] };
    }
    memo.set(i, winner);
    return winner;
  }
  return best(0).rows;
}
function dialogue(c, art, cast, s) {
  const a = cast[s.seat - 1],
    target = cast[s.target - 1];
  const thought = s.kind === 'thought';
  const winner = s.kind === 'acceptance';
  portrait(c, art, a, 96, 264, 616, 746);
  const act = winner
    ? 'MVP'
    : thought
      ? '内心独白'
      : s.title === '遗言'
        ? '遗言'
        : s.title === '狼队讨论'
          ? '狼队私聊'
          : s.sheriff === a.seat
            ? '警长'
            : '';
  const label = ROLE_LABELS[a.role] + (act ? '   /   ' + act : '');
  panel(c, 202, 913, 404, 70, 35, a.role === 'wolf' ? '#852344f7' : '#2c2143f7', gold, 3);
  text(c, label, 404, 949, 34, milk, { ...mid, max: 360 });

  const bright = thought || s.night;
  const fill = c.createLinearGradient(0, 320, 0, 956);
  fill.addColorStop(0, bright ? '#322548fa' : '#fffcf4fb');
  fill.addColorStop(1, bright ? '#201934fd' : '#fff0dffb');
  const fg = bright ? milk : INK;
  const hue = bright ? gold : a.color;
  plaque(c, 773, 311, 1067, 645, fill, 34);
  panel(c, 823, 282, 166, 66, 33, a.color, gold, 3);
  text(c, s.seat + ' 号', 906, 316, 34, milk, mid);
  text(c, a.name, 852, 421, 80, hue, { ...book, max: 477 });
  if (target) {
    const type = s.kind === 'question' ? '提问' : '回应';
    text(c, type + '   ' + nameOf(target), 1665, 419, 31, fg, { ...end, max: 318 });
    head(c, art, target, 1727, 418, 39);
  } else {
    const note = winner
      ? '获 奖 感 言'
      : s.kind === 'thought'
        ? '心 声'
        : s.night
          ? '夜 间 密 谈'
          : s.title === '警长归票'
            ? '最 终 归 票'
            : s.title === '遗言'
              ? '最 后 留 言'
              : s.title === '竞选发言'
                ? '警 长 竞 选'
                : '发 言 中';
    text(c, note, 1753, 424, 29, hue, { ...end, weight: 500 });
  }
  rule(c, 826, 503, 960, bright ? GOLD : '#a06945');
  const limit = s.text.length <= 27 ? 14 : 17;
  const rows = wrap(s.text, limit);
  if (rows.length > 4 || rows.join('') !== s.text) throw Error('发言框排不下 ' + s.text);
  const size = limit === 14 ? 62 : 52;
  const step = rows.length === 4 ? 82 : size * 1.62;
  const first = 713 - (step * (rows.length - 1)) / 2;
  let offset = 0;
  const hi = s.focus ? s.text.indexOf(s.focus) : -1;
  if (s.focus && hi === -1) throw Error('重点原句不匹配 ' + s.focus);
  for (const [i, row] of rows.entries()) {
    c.font = '600 ' + size + 'px "Microsoft YaHei","PingFang SC",sans-serif';
    const w = c.measureText(row).width;
    if (w > 930) throw Error('字幕超宽 ' + row);
    const y = first + i * step;
    const left = Math.max(0, hi - offset),
      right = hi < 0 ? 0 : Math.min(row.length, hi + s.focus.length - offset);
    if (right > left) {
      const x = 849 + c.measureText(row.slice(0, left)).width;
      const width = c.measureText(row.slice(left, right)).width;
      panel(
        c,
        x - 2,
        y + size * 0.16,
        width + 6,
        size * 0.38,
        2,
        bright ? '#df9f535d' : '#f9c76b96',
      );
    }
    text(c, row, 849, y, size, fg);
    offset += row.length;
  }
  if (winner)
    for (const [x, y, r] of [
      [763, 333, 32],
      [1823, 307, 42],
      [1811, 939, 31],
      [739, 868, 21],
    ])
      gild(c, x, y, r);
}

function poster(c, art, cast) {
  panel(c, 0, 0, 1920, 1080, 0, '#1b1133af');
  for (const [idx, x] of [
    [4, 72],
    [8, 1372],
  ]) {
    const a = cast[idx];
    portrait(c, art, a, x, 104, 476, 872);
    panel(c, x + 67, 846, 342, 90, 45, a.color, gold, 3);
    text(c, nameOf(a), x + 238, 892, 43, milk, title);
  }
  text(c, 'Howl', 960, 166, 84, gold, title);
  text(c, '九人狼人杀    /    中文声演', 960, 271, 38, CREAM, mid);
  rule(c, 634, 340, 652);
  text(c, '警长，', 960, 477, 125, milk, title);
  text(c, '顺序反了！', 960, 638, 140, gold, title);
  rule(c, 634, 756, 652);
  text(c, '三 狼　·　三 神　·　三 民', 960, 835, 38, CREAM, mid);
  text(c, brand, 960, 913, 29, '#ebd5c4', mid);
}

function lineup(c, art, cast, s) {
  panel(c, 0, 0, 1920, 1080, 0, '#160e2e93');
  text(c, 'Howl', 90, 81, 58, gold, book);
  text(c, '九人入座', 960, 81, 49, CREAM, title);
  text(c, brand, 1830, 81, 28, CREAM, end);
  for (let i = 0; i < 3; i++) {
    const a = cast[s.group * 3 + i],
      x = 102 + i * 590;
    portrait(c, art, a, x, 162, 535, 781);
    panel(c, x, 792, 535, 151, [0, 0, 24, 24], '#221831f5');
    text(c, two(a.seat), x + 42, 837, 42, gold, book);
    text(c, a.name, x + 122, 837, 45, milk, { ...book, max: 267 });
    text(c, ROLE_LABELS[a.role], x + 499, 837, 31, roleColor(a), end);
    text(c, a.temper, x + 268, 900, 30, CREAM, { ...mid, max: 481, weight: 500 });
  }
  for (let i = 0; i < 3; i++)
    panel(c, 865 + 68 * i, 1005, 54, 6, 3, i === s.group ? gold : '#fdd3974a');
}

function votes(c, art, cast, s) {
  const ballots = s.board.votes;
  const tally = tallyCountedVotes(ballots);
  const gap = tally[0].halfVotes - tally[1].halfVotes;
  const result =
    s.kind === 'mvp'
      ? s.text
      : gap === 1
        ? '两边人数相同，警长的半票决定了结果。'
        : '得票最多　' + nameOf(cast[tally[0].target - 1]);
  const h = tally.length === 4 ? 143 : 186;
  const start = 635 - (h * (tally.length - 1)) / 2;
  plaque(c, 95, 249, 1730, 764);
  text(c, '得票人', 248, 312, 34, gold, mid);
  text(c, '票数', 670, 312, 34, gold, mid);
  text(c, s.kind === 'mvp' ? '投给她的人   ·   每人一票' : '投给她的人', 1265, 312, 34, gold, mid);
  for (const [i, t] of tally.entries()) {
    const a = cast[t.target - 1];
    const y = start + h * i;
    panel(
      c,
      141,
      y - h * 0.45,
      1638,
      h * 0.9,
      18,
      i === 0 ? '#852443' : '#372d47',
      i === 0 ? gold : '#efd5c533',
    );
    head(c, art, a, 238, y, 52);
    text(c, nameOf(a), 332, y, 39, milk, { ...book, max: 224 });
    text(c, formatHalfVotes(t.halfVotes), 670, y - 2, 61, gold, title);
    const voters = ballots.filter((b) => b.target === t.target);
    const dx = Math.min(196, 968 / voters.length);
    for (const [j, b] of voters.entries()) {
      const voter = cast[b.seat - 1],
        x = 1265 + (j - (voters.length - 1) / 2) * dx;
      head(c, art, voter, x, y - 19, 34, b.halfVotes === 3 ? gold : '#b9a4b4');
      text(c, b.seat + ' · ' + voter.name, x, y + 41, 23, milk, { ...mid, max: dx - 5 });
      if (b.halfVotes === 3) {
        panel(c, x + 19, y - 61, 70, 34, 15, gold);
        text(c, '1.5 票', x + 54, y - 43, 20, INK, mid);
      }
    }
  }
  text(c, result, 960, 953, 36, gold, mid);
}

function meeting(c, art, cast, s) {
  const b = s.board;
  const { kind } = b ?? {};
  const get = (n) => cast[n - 1];
  const midline = (copy, y = 928) => text(c, copy, 960, y, 45, CREAM, { ...mid, max: 1510 });
  const player = (n, x, r = 136) => {
    const a = get(n);
    head(c, art, a, x, 530, r);
    text(c, nameOf(a), x, 734, 45, CREAM, title);
  };
  plaque(c, 177, 279, 1566, 689);
  if (kind === 'candidates') {
    b.seats.forEach((n, i) => player(n, 474 + 486 * i));
    midline('先竞选警长，再公布首夜死讯。', 867);
  } else if (kind === 'elected' || kind === 'final') {
    const a = get(s.sheriff);
    head(c, art, a, 544, 620, 205);
    text(c, nameOf(a), 987, 458, 52, gold, book);
    text(c, kind === 'final' ? '警长归票' : '当选警长', 979, 605, 103, milk, book);
    text(
      c,
      kind === 'final' ? '最后一次发言，随后投票' : '放逐时，她的一票算 1.5 票',
      987,
      747,
      40,
      CREAM,
    );
  } else if (kind === 'attack' || kind === 'check' || kind === 'potion' || s.shoot) {
    const wolves = kind === 'attack';
    const from = wolves ? b.wolves : [s.shoot?.seat ?? b.actor];
    const to = s.shoot?.target ?? b.target ?? b.knownKillTarget;
    const action = wolves
      ? '袭击'
      : kind === 'check'
        ? '查验'
        : s.shoot
          ? '开枪'
          : b.potion === 'poison'
            ? '毒药'
            : b.potion === 'heal'
              ? '解药'
              : '未用药';
    const result = wolves
      ? from.length === 1
        ? '最后一狼的选择'
        : '狼队一致选择'
      : kind === 'check'
        ? b.result === 'wolf'
          ? '查验结果为狼人'
          : '查验结果为好人'
        : s.shoot
          ? '猎人被刀，临走前开枪'
          : '女巫行动';
    from.forEach((n, i) => {
      if (from.length === 1) return player(n, 552);
      const y = 539 + (i - (from.length - 1) / 2) * 142;
      head(c, art, get(n), 408, y, 55);
      text(c, nameOf(get(n)), 497, y, 38, milk, { ...book, max: 272 });
    });
    player(to, 1390);
    text(c, result, 960, 360, 34, gold, mid);
    text(c, action, 960, 525, 74, milk, title);
    panel(c, 839, 616, 236, 3, 0, GOLD);
    c.fillStyle = GOLD;
    c.beginPath();
    c.moveTo(1063, 604);
    c.lineTo(1088, 618);
    c.lineTo(1063, 632);
    c.fill();
    midline(s.text, 871);
  } else {
    const sub = s.title === '入夜' ? '第 ' + s.day + ' 夜' : s.title;
    text(c, sub, 960, 473, 66, gold, title);
    rule(c, 367, 576, 1186);
    text(c, s.text, 960, 697, 63, milk, { ...mid, max: 1394 });
  }
}

function reveal(c, art, cast, s) {
  plaque(c, 126, 242, 1668, 775);
  text(c, s.title, 960, 329, 71, CREAM, title);
  text(c, s.text, 960, 416, 34, gold, mid);
  for (const [i, a] of cast.entries()) {
    const x = 198 + (i % 3) * 520,
      y = 484 + Math.floor(i / 3) * 159;
    panel(c, x, y, 485, 141, 20, a.role === 'wolf' ? '#78213d' : '#392e47', '#f3dbad70');
    head(c, art, a, x + 80, y + 70, 51);
    text(c, nameOf(a), x + 172, y + 45, 34, milk, book);
    text(c, ROLE_LABELS[a.role], x + 172, y + 98, 33, roleColor(a));
  }
}

export function printFrame(c, art, cast, s) {
  c.imageSmoothingQuality = 'high';
  backdrop(c, art, s.night || s.kind === 'poster');
  if (s.kind === 'poster') return poster(c, art, cast);
  if (s.kind === 'credits') {
    panel(c, 0, 0, 1920, 1080, 0, '#1a112ed9');
    text(c, 'Howl', 960, 148, 98, gold, title);
    text(c, '警长，顺序反了！', 960, 277, 60, milk, title);
    for (const a of cast) {
      const x = 224 + 184 * (a.seat - 1);
      head(c, art, a, x, 457, 68);
      text(c, a.name, x, 575, 31, CREAM, title);
    }
    rule(c, 398, 674, 1124);
    text(c, '剧本演示   ·   对局与票选均为编排   ·   火山引擎中文配音', 960, 762, 37, milk, mid);
    text(
      c,
      '立绘  ZipZipPipe    /    DeepSeek 原型  上善无形    /    AI Girls Atlas 收录',
      960,
      848,
      31,
      CREAM,
      mid,
    );
    text(c, '仅供非商业内部试镜    ·    DeepSeek 插图 CC BY-NC-SA 4.0', 960, 918, 27, gold, mid);
    return;
  }
  if (s.cut?.kind === 'lineup') return lineup(c, art, cast, s);
  if (s.cut?.kind === 'brief') return drawRules(c, s.title, s.cut);
  panel(c, 0, 0, 1920, 1080, 0, s.night ? '#180f2a42' : '#32103136');
  seats(c, art, cast, s);
  banner(c, s);
  if (s.seat) return dialogue(c, art, cast, s);
  if (s.board?.kind === 'vote') return votes(c, art, cast, s);
  if (s.kind === 'reveal') return reveal(c, art, cast, s);
  meeting(c, art, cast, s);
}
