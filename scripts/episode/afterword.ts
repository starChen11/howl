import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { StudioActorSchema, type Reel, type Scene } from '../../src/shared/studio';
import type { Segment } from '../../src/client/studio/media';

const label = z.string().trim().min(1).max(24);
const index = z.number().int().nonnegative();
const scriptSchema = z.strictObject({
  revision: z.string().length(64),
  seat: StudioActorSchema.shape.seat,
  options: z
    .array(z.tuple([label, label]))
    .length(3)
    .optional(),
  lines: z
    .array(
      z.strictObject({
        chapter: label,
        title: label,
        expression: z.enum(['neutral', 'sad', 'confident', 'smirk']),
        text: z.string().trim().min(1).max(180),
        panel: z
          .discriminatedUnion('kind', [
            z.strictObject({
              kind: z.literal('quotes'),
              label,
              notes: z
                .array(z.strictObject({ i: index, text: z.string().trim().min(1).max(30) }))
                .min(1)
                .max(2),
            }),
            z.strictObject({ kind: z.literal('votes'), i: index }),
            z.strictObject({ kind: z.literal('poll'), pick: index.max(2) }),
          ])
          .optional(),
      }),
    )
    .min(1),
});

/** 只从该版已过审的成片取旁证。另做制作镜头，不向比赛、复盘或记忆写入主创的台词。 */
export function prepareAfterword(input: unknown, revision: string, game: Reel, review: Reel) {
  const script = scriptSchema.parse(input);
  if (script.revision !== revision) throw Error('片尾对应的正片已改剪，请重新审片');
  const host = review.cast.find((a) => a.seat === script.seat);
  const first = review.scenes[0];
  if (!host?.family || first?.kind !== 'reveal') throw Error('片尾需要本局已揭晓的参赛角色');
  const film = [...game.scenes, ...review.scenes];
  const segments = script.lines.map(({ chapter, title, text, expression, panel }, i): Segment => {
    const scene: Scene = {
      marker: randomUUID(),
      kind: 'speech',
      day: first.day,
      night: false,
      seat: host.seat,
      title,
      text,
      out: [],
    };
    const afterword: NonNullable<Segment['afterword']> = {
      chapter,
      number: i + 1,
      total: script.lines.length,
    };
    if (panel?.kind === 'quotes') {
      const notes = panel.notes.map(({ i, text }) => {
        const source = film[i];
        if (!source?.seat || source.kind === 'thought' || !source.text.includes(text))
          throw Error('片尾引文与本版发言不符，镜头 ' + i);
        return { seat: source.seat, text };
      });
      scene.cut = { kind: 'detail', label: panel.label, notes };
    } else if (panel?.kind === 'votes') {
      const source = film[panel.i];
      if (source?.board?.kind !== 'vote') throw Error('片尾引用的镜头没有公开票型');
      const { votes } = source.board;
      if (new Set(votes.map((v) => v.target)).size > 3) throw Error('片尾小卡最多展示三个得票组');
      afterword.panel = {
        kind: 'votes',
        votes,
        title:
          source.kind === 'verdict' ? '本局责任票选' : '第 ' + source.day + ' 天 · ' + source.title,
      };
    } else if (panel) {
      if (!script.options) throw Error('片尾缺少三个征集选项');
      afterword.panel = { ...panel, options: script.options };
    }
    return { scene, cast: review.cast, part: 'review', path: '', expression, afterword };
  });
  return { segments, revision: createHash('sha256').update(JSON.stringify(script)).digest('hex') };
}
