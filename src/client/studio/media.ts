import { FAMILIES, type Family } from '@shared/studio-families';
import type { CharacterId } from '@shared/characters';
import type { Reel, Scene } from '@shared/studio';
import type { CharacterExpression } from '../characters/expression';
import type { Cue } from '../audio/music';
import { mixDialogue } from '../voice-audio';
import { CHARACTER_ROSTER, type CharacterProfile } from '../characters/roster';

/** 仅在导出时绑定本片的视觉资料。座位、身份和可见信息仍由投影提供。 */
export type Performer = Pick<
  CharacterProfile,
  'name' | 'accentDay' | 'accentNight' | 'portrait' | 'avatar' | 'expressions'
> & {
  trait: string;
  /** 给立绘顶端留出的比例，保护角、耳和头饰。 */
  inset?: number;
  /** 横幅按人物校准。scale 是图高相对取景高度的比例，centerX 是脸部中心在原图宽度中的位置。 */
  wide?: { scale: number; centerX: number };
};

export type Artwork = Map<string, HTMLImageElement> & {
  performers?: ReadonlyMap<CharacterId, Performer>;
  edition?: string;
};

/** 与中文定选样片共用同一组原画和横幅取景。 */
function costume(key: Family): Performer {
  const { name, tag, color } = FAMILIES[key];
  const asset = (suffix = '') => '/api/studio/art/' + key + suffix + '.png';
  const wide =
    key === 'gpt'
      ? { scale: 0.84, centerX: 780 / 1536 }
      : key === 'grok'
        ? { scale: 0.83, centerX: 999 / 1536 }
        : undefined;
  return {
    name,
    trait: tag,
    portrait: asset(),
    avatar: asset('-avatar'),
    expressions: { confident: asset('-confident'), sad: asset('-sad'), smirk: asset('-smirk') },
    inset: key === 'seed' ? 0.065 : wide ? 0.073 : 0.082,
    ...(wide ? { wide } : {}),
    accentDay: color,
    accentNight: '#ecc285',
  };
}
export async function loadArtwork(cast?: Reel['cast']): Promise<Artwork> {
  const images: Artwork = new Map();
  const performers = new Map<CharacterId, Performer>();
  for (const actor of cast ?? [])
    if (actor.family) performers.set(actor.character, costume(actor.family));
  if (performers.size) images.performers = performers;
  const paths = [
    '/observatory/day.webp',
    '/observatory/night.webp',
    '/observatory/howl.svg',
    ...CHARACTER_ROSTER.flatMap((original) => {
      const c = performers.get(original.id) ?? original;
      return [c.avatar, c.portrait, ...Object.values(c.expressions)].filter(Boolean);
    }),
  ];
  await Promise.all(
    paths.map(async (path) => {
      const img = new Image();
      img.src = path;
      try {
        await img.decode();
        images.set(path, img);
      } catch {
        /* 可用座号、名牌和底色观看。 */
      }
    }),
  );
  return images;
}

export const SAMPLE_RATE = 24000;

/** 雪音原版在播放器上保调加速。影片需要可复用的 PCM，按波形相关度对齐短窗并交叠相加。 */
export function compressSpeech(samples: Float32Array) {
  const hop = 720,
    overlap = 300,
    search = 140;
  const out = new Float32Array(Math.round(samples.length / 1.06));
  if (samples.length < hop + overlap) return samples;
  out.set(samples.subarray(0, Math.min(hop + overlap, out.length)));
  for (let write = hop; write < out.length; write += hop) {
    const size = Math.min(hop + overlap, out.length - write);
    const start = Math.min(Math.round(write * 1.06), samples.length - size);
    let best = start,
      score = -Infinity;
    const mix = Math.min(overlap, size);
    for (
      let read = Math.max(0, start - search);
      read <= Math.min(start + search, samples.length - size);
      read += 2
    ) {
      let dot = 0,
        power = 1e-9;
      for (let i = 0; i < mix; i += 4) {
        const next = samples[read + i] ?? 0;
        dot += (out[write + i] ?? 0) * next;
        power += next * next;
      }
      const value = dot / Math.sqrt(power) - Math.abs(read - start) * 1e-7;
      if (value > score) {
        best = read;
        score = value;
      }
    }
    for (let i = 0; i < mix; i++) {
      const x = (1 - Math.cos((Math.PI * i) / mix)) / 2;
      out[write + i] = (out[write + i] ?? 0) * (1 - x) + (samples[best + i] ?? 0) * x;
    }
    out.set(samples.subarray(best + mix, best + size), write + mix);
  }
  return out;
}

/** 仅制作端使用。片尾文字由主创编写，不能成为本局发言或复盘记录。 */
export interface Afterword {
  chapter: string;
  number: number;
  total: number;
  panel?:
    | { kind: 'poll'; options: [string, string][]; pick: number }
    | { kind: 'votes'; title: string; votes: Extract<Scene['board'], { kind: 'vote' }>['votes'] };
}

export interface Segment {
  afterword?: Afterword;
  /** 只在同一文件紧接后记时，给原有的散场卡加一行提示。 */
  afterwordHost?: Reel['cast'][number];
  scene: Scene;
  cast: Reel['cast'];
  part: 'game' | 'review';
  path: string;
  /** 编排片可根据已经公开的台词指定表情，缺省沿用原有阶段映射。 */
  expression?: CharacterExpression;
  /** 制作端已听校的单声道中文干声。字界时间以本镜头起点为零，包含片头留白。 */
  mandarin?: { pcm: AudioBuffer; boundaries: readonly number[] };
}
export function cueOf({ part, scene }: Segment): Cue {
  return part === 'review' ? 'review' : scene.night ? 'night' : 'day';
}

export function segments(reel: Reel, part: Segment['part'], path: string): Segment[] {
  return reel.scenes.map((scene) => ({ scene, cast: reel.cast, part, path }));
}

export class Soundtrack {
  private cache = new Map<string, Promise<AudioBuffer>>();
  private decoder: OfflineAudioContext | undefined;
  constructor(private signal: AbortSignal) {}
  get({ scene, path, cast, mandarin }: Segment) {
    // 预混中文包含了定选声线的调速、音高与剪点，不再套用真人局角色的日语处理。
    if (mandarin) return Promise.resolve(mandarin.pcm);
    const id = scene.audio;
    const actor = cast.find((a) => a.seat === scene.seat);
    if (!id || !actor) return undefined;
    const excerpt = scene.cut?.kind === 'excerpt' ? scene.cut : undefined;
    const key = excerpt ? id + '/' + excerpt.from + '/' + excerpt.to : id;
    const saved = this.cache.get(key);
    if (saved) return saved;
    const audio = this.read(path + '/' + id, actor.character, excerpt);
    this.cache.set(key, audio);
    // 复用预加载的下一句，长片导出不在内存里保留整局未压缩音频。
    if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value ?? '');
    void audio.catch(() => this.cache.delete(key));
    return audio;
  }
  private async read(path: string, id: CharacterId, excerpt?: { from: number; to: number }) {
    const response = await fetch(path, { signal: this.signal });
    if (!response.ok) throw new Error('未能读取本句录音，请重试');
    this.decoder ??= new OfflineAudioContext(1, 1, SAMPLE_RATE);
    const audio = await this.decoder.decodeAudioData(await response.arrayBuffer());
    const pcm = mixDialogue(audio.getChannelData(0), id);
    const mixed = id === 'char-05' ? compressSpeech(pcm) : pcm;
    if (excerpt && Math.round(excerpt.to * SAMPLE_RATE) > mixed.length)
      throw new Error('片头原声区间超出本句长度');
    const samples = excerpt
      ? mixed.subarray(Math.round(excerpt.from * SAMPLE_RATE), Math.round(excerpt.to * SAMPLE_RATE))
      : mixed;
    if (!samples.length) throw new Error('片头原声区间无效');
    const result = this.decoder.createBuffer(1, samples.length, SAMPLE_RATE);
    result.getChannelData(0).set(samples);
    return result;
  }
}

export const LEAD = 0.18;
export const HOLD = 1.5;
export function speechHold(s: Scene, afterword?: Afterword) {
  // 同一位讲述人换一张卡只留短停顿，最后一段留给观众看选项。
  if (afterword) return afterword.number === afterword.total ? 3.2 : 0.55;
  return s.cut?.kind === 'teaser' ? 0.75 : s.cut?.kind === 'excerpt' ? 0 : HOLD;
}

/** 无声长段优先在完整句子或分句之后翻页，不加页。配音镜头保留原来每三行一页的时间点。 */
export function captionPages(lines: string[], reflow?: (text: string) => string[]) {
  const pages: string[][] = [];
  let rest = lines;
  while (rest.length > 3) {
    let page = rest.slice(0, 3);
    let next = rest.slice(3);
    if (reflow) {
      const capacity = page.join('');
      const full = capacity + next.join('');
      const count = Math.ceil(rest.length / 3);
      const ideal = full.length / count;
      const breaks = [...capacity.matchAll(/[。！？!?；…，,、：]+[”」』）]*/gu)]
        .map((m) => {
          const end = (m.index ?? 0) + m[0].length;
          const penalty = /[。！？!?；…]/u.test(m[0]) ? 0 : capacity.length / 5;
          return { end, cost: Math.abs(ideal - end) + penalty };
        })
        .filter(
          ({ end }) => end >= capacity.length / 2 && !/[。！？…，、”」』）]/u.test(full[end] ?? ''),
        )
        .sort((a, b) => a.cost - b.cost);
      for (const { end } of breaks) {
        const remaining = reflow(full.slice(end));
        if (remaining.length > (count - 1) * 3) continue;
        const current = reflow(full.slice(0, end));
        if (current.length > 3) continue;
        page = current;
        next = remaining;
        break;
      }
    }
    pages.push(page);
    rest = next;
  }
  pages.push(rest);
  return pages;
}

/** 有实录字界时跟随下一页首字翻页，其他片段按字数估时。页内尽快给出全文。 */
export function captionAt(
  lengths: number[],
  elapsed: number,
  duration: number,
  hold = HOLD,
  boundaries?: readonly number[],
) {
  let total = 0;
  for (const length of lengths) total += length;
  const secondsPerChar = Math.max(0.01, duration - hold) / Math.max(1, total);
  let t = elapsed;
  let offset = 0;
  let previous = 0;
  for (const [page, length] of lengths.entries()) {
    offset += length;
    const next = boundaries?.[offset];
    const span = next === undefined ? secondsPerChar * length : next - previous;
    previous += span;
    if (t < span || page === lengths.length - 1) {
      const reveal = Math.min(2.4, length / 28, span * 0.35);
      return {
        page,
        letters: reveal > 0 ? Math.min(length, 4 + Math.ceil((length * t) / reveal)) : length,
      };
    }
    t -= span;
  }
  return { page: 0, letters: 0 };
}

export function durationOf(
  scene: Scene,
  audio?: Pick<AudioBuffer, 'duration'>,
  charactersPerSecond = 6,
  afterword?: Afterword,
) {
  if (scene.cut?.kind === 'wolfExit') {
    const voice = audio
      ? LEAD + audio.duration
      : Array.from(scene.text).length / charactersPerSecond;
    return Math.ceil(Math.max(3.6, voice + 1.05) * 20) / 20;
  }
  if (scene.cut && 'seconds' in scene.cut) {
    if (audio && audio.duration + LEAD > scene.cut.seconds) throw new Error('片头原声超过镜头长度');
    return scene.cut.seconds;
  }
  if (scene.kind === 'opening') return 3.2;
  if (scene.kind === 'reveal') return 6;
  if (scene.board?.kind === 'vote') return 5 + 0.35 * scene.board.votes.length;
  if (scene.board?.kind === 'candidates') return 3 + 0.25 * scene.board.seats.length;
  if (scene.board?.kind === 'nightVote') return 4.5 + scene.board.votes.length * 0.5;
  if (scene.night && scene.kind === 'event' && scene.title !== '入夜' && !scene.seat)
    return Math.max(4.5, Math.ceil(scene.text.length / 7));
  if (scene.board) return 3.2;
  const read = Array.from(scene.text).length;
  const hold = speechHold(scene, afterword);
  const duration = !scene.seat
    ? Math.max(2.4, read / 9)
    : (audio
        ? Math.max(LEAD + audio.duration, read / 11, 2.25)
        : Math.max(2.75, read / charactersPerSecond)) + hold;
  // 以 24kHz 整数样本为时基，长片逐段相加不累积误差。
  return Math.ceil(duration * 20) / 20;
}
