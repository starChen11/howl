import { studioModelLabel } from '@shared/studio-cast';
import { TIMEOUT_CAPTION } from '@shared/studio-subtitles';
import { ROLE_LABELS } from '@shared/terms';
import { isPreview, type StudioActor, type RenderView } from '@shared/studio';
import {
  avatar,
  backdrop,
  CREAM,
  gild,
  GOLD,
  HEIGHT,
  INK,
  panel,
  type Pen,
  portrait,
  profile,
  roster,
  seatName,
  SANS,
  SERIF,
  text,
  viewpointTitle,
  WIDTH,
  WINE,
} from './art';
import { captionAt, captionPages, speechHold, type Artwork, type Segment } from './media';
import { drawBoard } from './boards';
import { drawRules } from './rules';
import { drawLineup } from './lineup';
import { drawAside, drawInsert, drawWolfExit } from './episode-art';
import { afterwordPanel } from './afterword-art';

export function surface() {
  const element = document.createElement('canvas');
  element.width = WIDTH;
  element.height = HEIGHT;
  const c = element.getContext('2d', { alpha: false });
  if (!c) throw new Error('此浏览器无法绘制影片');
  return c;
}

const centered = { align: 'center', family: SERIF, weight: 700 } as const;
const caption = { align: 'center', weight: 500 } as const;

function wrap(c: Pen, script: string, size: number, width: number) {
  c.font = '500 ' + size + 'px ' + SANS;
  const lines: string[] = [];
  for (const paragraph of script.split('\n')) {
    let row = '';
    // 座号和英文名作为一段换行。长串字母分段处理，防止整行被压缩。
    for (const letter of paragraph.match(
      /[“「『（]?(?:\d+(?:\.\d+)? *(?:号|票|天|轮|番)?|[A-Za-z]{1,24}|.)/gu,
    ) ?? []) {
      if (
        row &&
        c.measureText(row + letter).width > width &&
        !'，。！？、”；：）」』…'.includes(letter)
      ) {
        lines.push(row);
        row = '';
      }
      row += letter;
    }
    if (row) lines.push(row);
  }
  return lines;
}

function header(c: Pen, s: Segment, view: RenderView, art: Artwork) {
  const { scene } = s;
  const bar = c.createLinearGradient(0, 0, 0, 98);
  bar.addColorStop(0, '#120c24fc');
  bar.addColorStop(0.67, '#28122dcc');
  bar.addColorStop(1, '#1f152d00');
  c.fillStyle = bar;
  c.fillRect(0, 0, WIDTH, 98);
  text(c, 'Howl', 42, 43, 45, GOLD, { family: 'Georgia,serif', weight: 700 });
  gild(c, 188, 42, 11);
  if (s.afterword) {
    const { number, total } = s.afterword;
    text(c, '片尾后记', 224, 43, 30, CREAM, { family: SERIF });
    text(c, scene.title, 960, 43, 35, CREAM, { ...centered, max: 1020 });
    text(
      c,
      '主创撰稿　' + String(number).padStart(2, '0') + ' / ' + total,
      1874,
      42,
      27,
      '#fae0ba',
      { align: 'right', weight: 500 },
    );
    return;
  }
  const when = '第 ' + scene.day + (scene.night ? ' 夜' : ' 天');
  const title = isPreview(scene)
    ? '本局片段'
    : scene.cut?.kind === 'replay'
      ? '结算回放'
      : s.part === 'game'
        ? when
        : scene.kind === 'reveal'
          ? '终局揭晓'
          : '赛后复盘';
  text(c, title, 224, 43, 30, CREAM, { family: SERIF });
  if (scene.kind !== 'reveal' && scene.kind !== 'opening' && !scene.board)
    text(c, scene.title, 960, 43, 35, CREAM, centered);
  text(c, viewpointTitle(view, art), 1874, 42, 27, '#fae0ba', { align: 'right', weight: 500 });
}

function ornament(c: Pen, y: number, width: number) {
  for (const side of [-1, 1]) {
    const edge = 960 + side * width;
    const g = c.createLinearGradient(960, y, edge, y);
    g.addColorStop(0, '#ebc27c');
    g.addColorStop(1, '#f4b87000');
    c.fillStyle = g;
    c.fillRect(960 + side * 25, y, side * (width - 25), 2);
  }
  gild(c, 960, y, 15);
}

function reveal(c: Pen, art: Artwork, s: Segment) {
  c.fillStyle = '#23122fc7';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  text(c, s.scene.title, 960, 168, 76, CREAM, centered);
  text(c, s.scene.text, 960, 251, 36, GOLD, caption);
  ornament(c, 310, 680);
  for (const actor of s.cast) {
    const x = 186 + ((actor.seat - 1) % 3) * 526;
    const y = 360 + Math.floor((actor.seat - 1) / 3) * 214;
    panel(c, x, y, 494, 182, 24, actor.role === 'wolf' ? '#731c3de8' : '#20192ff2', GOLD);
    avatar(c, art, actor, x + 30, y + 27, 128);
    text(c, seatName(art, actor), x + 192, y + 43, 32, CREAM, { family: SERIF });
    if (actor.role)
      text(c, ROLE_LABELS[actor.role], x + 192, y + (actor.model ? 96 : 116), 41, GOLD, {
        family: SERIF,
      });
    if (actor.model)
      text(c, studioModelLabel(actor.model), x + 192, y + 143, 27, CREAM, {
        max: 272,
        weight: 400,
      });
  }
  ornament(c, 1014, 340);
}

function notice(c: Pen, s: Segment) {
  const lines = wrap(c, s.scene.text, 48, 1320);
  const h = Math.max(340, 238 + lines.length * 75),
    top = 615 - h / 2;
  panel(c, 192, top, 1536, h, 30, '#1f132ff0', GOLD, 3);
  panel(c, 202, top + 10, 1516, h - 20, 22, '#00000000', '#ffdc9577', 1);
  text(c, s.scene.title, 960, top + 85, 44, GOLD, centered);
  ornament(c, top + 146, 495);
  lines.forEach((line, i) =>
    text(c, line, 960, top + 215 + i * 75, 48, CREAM, { ...caption, max: 1416 }),
  );
}

function dialogue(
  c: Pen,
  art: Artwork,
  s: Segment,
  actor: StudioActor,
  partner: StudioActor | undefined,
) {
  const { scene } = s;
  const thought = scene.kind === 'thought';
  const winner = scene.kind === 'acceptance';
  const style = profile(art, actor.character);
  const color = style?.accentDay ?? WINE;
  const automatic =
    scene.kind === 'closing' ||
    scene.title.includes('遗言') ||
    (thought && s.part === 'review' && scene.cut?.kind === 'detail')
      ? 'sad'
      : scene.kind === 'question'
        ? 'smirk'
        : winner || scene.kind === 'answer' || scene.title.includes('竞选')
          ? 'confident'
          : undefined;
  const expression = s.expression === 'neutral' ? undefined : (s.expression ?? automatic);
  if (thought) {
    c.fillStyle = '#2115387a';
    c.fillRect(0, 0, WIDTH, HEIGHT);
    const glow = c.createRadialGradient(960, 480, 88, 960, 480, 540);
    glow.addColorStop(0, (style?.accentNight ?? GOLD) + 'b3');
    glow.addColorStop(1, '#39264700');
    c.fillStyle = glow;
    c.fillRect(0, 0, WIDTH, HEIGHT);
  }
  if (winner) {
    const halo = c.createRadialGradient(960, 492, 50, 960, 492, 580);
    halo.addColorStop(0, '#ffd97da8');
    halo.addColorStop(1, '#f8987200');
    c.fillStyle = halo;
    c.fillRect(320, 0, 1280, 986);
    for (const side of [-1, 1])
      for (const [dx, y, r] of [
        [360, 323, 20],
        [442, 440, 12],
        [390, 559, 24],
        [536, 354, 9],
      ] as const)
        gild(c, 960 + dx * side, y, r);
  }
  if (partner) {
    c.save();
    c.filter = 'brightness(0.84) saturate(0.88)';
    // 听众留在右侧，避免横幅道具伸到发言人的手边。
    portrait(c, art, partner, style.wide ? 1460 : 1380, 249, 683, undefined, {
      width: 336,
      bottom: 840,
    });
    c.restore();
  }
  const aside =
    scene.cut?.kind === 'detail'
      ? scene.cut
      : scene.cut?.kind === 'teaser' || scene.cut?.kind === 'excerpt'
        ? scene.cut.detail
        : undefined;
  const speakerX = partner ? (style.wide ? 674 : 745) : 960;
  if (s.afterword) {
    const side = s.afterword.panel;
    portrait(c, art, actor, aside || side ? 631 : 960, 68, 1100, expression);
    if (side) afterwordPanel(c, art, s, side);
  } else portrait(c, art, actor, aside ? 644 : speakerX, 155, 977, expression);
  if (aside) drawAside(c, art, s, aside);
  const shadow = c.createLinearGradient(0, 615, 0, 1080);
  shadow.addColorStop(0, '#1c0c2d00');
  shadow.addColorStop(1, '#1c0c2dfe');
  c.fillStyle = shadow;
  c.fillRect(0, 615, WIDTH, 465);
  const fill = c.createLinearGradient(0, 748, 0, 1060);
  fill.addColorStop(0, thought ? '#361d4afe' : '#fffdf0fc');
  fill.addColorStop(1, thought ? '#211736fc' : '#ffeddff7');
  panel(c, 100, 743, 1720, 288, 32, fill, '#ae744e', 4);
  panel(c, 108, 751, 1704, 272, 25, '#00000000', '#cc9b5f', 1.6);
  panel(c, 146, 680, 385, 96, 48, thought ? '#5e3a73' : color, '#ffda98', 4);
  avatar(c, art, actor, 158, 691, 75);
  text(c, seatName(art, actor), 261, 729, 40, '#fffefa', { family: SERIF, max: 240 });
  const context =
    winner && actor.model
      ? 'MVP　·　' + studioModelLabel(actor.model)
      : partner
        ? (scene.kind === 'question' ? '提问' : '回应') + '  ·  ' + seatName(art, partner)
        : (s.afterword?.chapter ?? scene.title);
  c.font = '600 29px ' + SANS;
  const w = Math.min(1170, c.measureText(context).width + 78);
  panel(c, 548, 695, w, 62, 31, winner ? GOLD : thought ? '#432753f7' : '#321b36f5', GOLD);
  text(c, context, 548 + w / 2, 728, 29, winner ? INK : CREAM, { align: 'center', max: w - 54 });
  gild(c, 1753, 977, 17);
  if (thought) {
    text(c, '「', 145, 816, 47, GOLD);
    text(c, '」', 1681, 974, 47, GOLD);
  }
  const size = 44;
  const reflow = (text: string) => {
    const rows = wrap(c, text, size, 1480);
    // 片尾独白按停顿分两行，避免把“队友”拆开，或最后一行只剩几个字。
    if (!s.afterword || rows.length !== 2 || text.includes('\n')) return rows;
    let best = rows,
      score = Infinity;
    for (const match of text.matchAll(/[，。！？]+[”」]?/gu)) {
      const at = match.index + match[0].length;
      if (at === text.length) continue;
      const split = [text.slice(0, at), text.slice(at)];
      const widths = split.map((v) => c.measureText(v).width);
      const difference = Math.max(...widths) - Math.min(...widths);
      if (difference < score && Math.max(...widths) <= 1480) {
        best = split;
        score = difference;
      }
    }
    return best;
  };
  const pages = captionPages(reflow(scene.text), scene.audio ? undefined : reflow);
  const lengths = pages.map((lines) => Array.from(lines.join('')).length);
  // wrap 已去掉段落换行。时间轴也跳过相同的字界，避免后半段提前翻页。
  const glyphs = Array.from(scene.text);
  const boundaries = s.mandarin?.boundaries.filter((_, i) => glyphs[i] !== '\n');
  return (ctx: Pen, t: number, duration: number, still: boolean) => {
    const { page, letters: visible } = captionAt(
      lengths,
      t,
      duration,
      speechHold(scene, s.afterword),
      boundaries,
    );
    const slice = pages[page] ?? [];
    let remaining = still ? Infinity : visible;
    const y = 892 - (slice.length - 1) * 34;
    slice.forEach((line, i) => {
      const letters = Array.from(line);
      text(
        ctx,
        letters.slice(0, Math.max(0, remaining)).join(''),
        203,
        y + i * 68,
        size,
        thought ? '#fff4e1' : INK,
        { weight: 500, max: 1560 },
      );
      remaining -= letters.length;
    });
    if (scene.timeoutCaption && page === pages.length - 1 && remaining >= 0) {
      // 最后一行有空间时紧接原话，满行时移到卡片底部，避开页码。
      const x = 203 + ctx.measureText(slice.at(-1) ?? '').width;
      const inline = x + 12 * 36 < 1680;
      text(
        ctx,
        '……' + TIMEOUT_CAPTION,
        inline ? x : 203,
        inline ? y + (slice.length - 1) * 68 : 997,
        inline ? 36 : 30,
        WINE,
      );
    }
    if (pages.length > 1)
      text(ctx, page + 1 + ' / ' + pages.length, 1630, 992, 22, thought ? GOLD : WINE);
    if (scene.audio || s.mandarin) {
      for (let i = 0; i < 5; i++) {
        const h =
          t >= duration - speechHold(scene, s.afterword)
            ? 7
            : still
              ? 10 + 8 * (i % 3)
              : 9 + Math.abs(Math.sin(t * 9 + i * 1.2)) * 28;
        panel(ctx, 1719 + i * 11, 801 - h / 2, 6, h, 3, thought ? GOLD : color);
      }
    }
  };
}

/** 放映与导出使用同一画布。局内、赛后提问、回答和感言共用一张发言卡。 */
export function createFrame(s: Segment, view: RenderView, art: Artwork) {
  const base = surface();
  const { scene, cast } = s;
  backdrop(base, art, scene.night);
  const actor = cast.find((a) => a.seat === scene.seat);
  const partner = cast.find((a) => a.seat === scene.target);
  let write: ReturnType<typeof dialogue> | undefined;
  const insert =
    scene.cut &&
    scene.cut.kind !== 'replay' &&
    scene.cut.kind !== 'detail' &&
    scene.cut.kind !== 'teaser' &&
    scene.cut.kind !== 'excerpt'
      ? scene.cut
      : undefined;
  if (insert?.kind === 'wolfExit') write = drawWolfExit(base, art, s, view);
  else if (insert?.kind === 'lineup') write = drawLineup(base, art, s, view);
  else if (insert?.kind === 'brief') drawRules(base, scene.title, insert);
  else if (insert) write = drawInsert(base, art, s, view, insert);
  else if (scene.kind === 'reveal') reveal(base, art, s);
  else {
    if (actor) write = dialogue(base, art, s, actor, partner);
    else if (scene.board) write = drawBoard(base, art, s, scene.board);
    else notice(base, s);
    if (!s.afterword) roster(base, art, cast, scene, view);
  }
  if (s.afterwordHost && insert?.kind === 'outro') {
    const name = profile(art, s.afterwordHost.character).name;
    panel(base, 718, 866, 484, 85, 43, '#2d1938f5', '#e9bb82ac', 2);
    avatar(base, art, s.afterwordHost, 730, 875, 66);
    text(base, '片尾彩蛋　·　' + name + ' 还有话说', 823, 908, 29, CREAM, { max: 350 });
  }
  if (!insert) header(base, s, view, art);
  return (ctx: Pen, elapsed: number, duration: number, still = false) => {
    ctx.drawImage(base.canvas, 0, 0);
    if (!still && !actor && !insert) {
      // 轻微闪烁，保留完整的台词和投票画面。
      for (let i = 0; i < 22; i++) {
        ctx.save();
        ctx.globalAlpha = 0.24 + 0.22 * Math.sin(i + elapsed * 2);
        gild(ctx, (i % 2 ? 1798 : 44) + i * 3, 258 + ((i * 87) % 750), 5 + (i % 5) * 2);
        ctx.restore();
      }
    }
    write?.(ctx, elapsed, duration, still);
    if (s.afterword && !still) {
      const { number, total } = s.afterword;
      const opacity = Math.max(
        number === 1 ? 1 - elapsed / 0.36 : 0,
        number === total ? 1 - (duration - elapsed) / 1.1 : 0,
      );
      if (opacity > 0) {
        ctx.fillStyle = 'rgba(15,10,26,' + opacity + ')';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
      }
    }
  };
}
