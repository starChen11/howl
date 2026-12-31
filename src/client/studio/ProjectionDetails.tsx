import { studioModelLabel } from '@shared/studio-cast';
import { useRef } from 'react';
import { studioName } from '@shared/studio-families';
import { submissionDescription } from '@shared/studio-description';
import { isIntro } from '@shared/studio';
import { ROLE_LABELS } from '@shared/terms';
import type { Segment } from './media';

export function Transcript({ current }: { current: Segment }) {
  const actor = current.cast.find((a) => a.seat === current.scene.seat);
  return (
    <div className="film-transcript">
      <p>
        <strong>
          {actor ? actor.seat + ' 号 · ' + studioName(actor) + '　' : ''}
          {current.scene.title}　
        </strong>
        {current.scene.text}
      </p>
      {!isIntro(current.scene) && (
        <details>
          <summary>当前视角的九人信息</summary>
          <ol>
            {current.cast.map((a) => (
              <li key={a.seat}>
                {a.seat} 号 · {studioName(a)}　{a.role && ROLE_LABELS[a.role]}{' '}
                {a.model && studioModelLabel(a.model)}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

/** 章节与跳转目标都只从本次视角已获准的镜头产生。查验和用药从本人的心声开始。 */
export function nightChapters(game: Segment[]) {
  const chapters = new Map<number, Map<string, number>>();
  for (const [i, { scene: s }] of game.entries()) {
    if (!s.night || s.cut || s.kind === 'opening' || s.kind === 'thought' || s.title === '入夜')
      continue;
    const entries = chapters.get(s.day) ?? new Map<string, number>();
    const previous = game[i - 1]?.scene;
    const withThought =
      previous?.kind === 'thought' &&
      previous.day === s.day &&
      previous.night &&
      (s.board?.kind === 'check' || s.board?.kind === 'potion'
        ? previous.seat === s.board.actor
        : !s.board && s.kind === 'event');
    if (!entries.has(s.title)) entries.set(s.title, withThought ? i - 1 : i);
    chapters.set(s.day, entries);
  }
  return [...chapters].map(([day, entries]) => ({ day, items: [...entries] }));
}

export function NightChapters({
  game,
  current,
  locked,
  jump,
}: {
  game: Segment[];
  current: Segment;
  locked: boolean;
  jump: (i: number) => void;
}) {
  const nights = nightChapters(game);
  const selected = nights.find((n) => n.day === current.scene.day) ?? nights.at(-1);
  if (!selected) return null;
  return (
    <div role="group" className="film-nights" aria-label="夜间行动">
      <strong>夜间行动</strong>
      {nights.map(({ day, items }) => (
        <button
          key={day}
          type="button"
          aria-pressed={day === selected.day}
          disabled={locked}
          onClick={() => {
            const first = items[0];
            if (first) jump(first[1]);
          }}
        >
          第 {day} 夜
        </button>
      ))}
      <div>
        {selected.items.map(([title, i]) => (
          <button type="button" key={title} disabled={locked} onClick={() => jump(i)}>
            {title}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RuleGuide({
  game,
  locked,
  pause,
}: {
  game: Segment[];
  locked: boolean;
  pause: () => void;
}) {
  const guide = useRef<HTMLDialogElement>(null);
  const rules = game.find(({ scene }) => scene.cut?.kind === 'brief')?.scene.cut;
  if (rules?.kind !== 'brief') return null;
  return (
    <>
      <button
        type="button"
        disabled={locked}
        onClick={() => {
          pause();
          guide.current?.showModal();
        }}
      >
        完整规则
      </button>
      <dialog className="film-rules" ref={guide} aria-label="本局规则">
        <button type="button" onClick={() => guide.current?.close()}>
          关闭
        </button>
        {rules.reference.map(({ title, text }) => (
          <section key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </dialog>
    </>
  );
}

export function ProjectionFooter({
  title,
  id,
  list,
  loading,
  note,
  files,
  exporting,
  save,
  cancel,
}: {
  title: string;
  id: string;
  list: Segment[];
  loading: boolean;
  note: string;
  files: { subtitles: string; chapters: string } | undefined;
  exporting: boolean;
  save: () => Promise<void>;
  cancel: () => void;
}) {
  const downloadText = (content: string, ext: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Howl-' + title + '-' + id.slice(0, 8) + ext;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const lines = list.filter((s) => s.scene.seat);
  const spoken = lines.filter((s) => s.scene.audio).length;
  const description = files && submissionDescription(list[0]?.cast ?? []);
  return (
    <div className="film-footer">
      <div className="film-info">
        <strong>
          {title}　·　
          {!spoken ? '字幕版' : spoken === lines.length ? '日语配音' : '部分配音'}
        </strong>
        <p role="status">
          {loading
            ? '正在揭晓…'
            : note || '切换视角会对齐到可见的发言。导出含结算和复盘，期间请保留本页。'}
        </p>
      </div>
      {files && (
        <>
          {!!files.subtitles && (
            <button
              type="button"
              className="theatre-minor"
              onClick={() => downloadText(files.subtitles, '.srt')}
            >
              中文字幕 SRT
            </button>
          )}
          <button
            type="button"
            className="theatre-minor"
            onClick={() => downloadText(files.chapters, '-章节.txt')}
          >
            章节 TXT
          </button>
          {description && (
            <button
              type="button"
              className="theatre-minor"
              onClick={() => downloadText(description, '-投稿简介.txt')}
            >
              投稿简介 TXT
            </button>
          )}
        </>
      )}
      {exporting ? (
        <button type="button" className="theatre-minor" onClick={cancel}>
          取消导出
        </button>
      ) : (
        <button
          type="button"
          className="theatre-action"
          disabled={loading}
          onClick={() => void save()}
        >
          导出视频 <span aria-hidden="true">↓</span>
        </button>
      )}
    </div>
  );
}
