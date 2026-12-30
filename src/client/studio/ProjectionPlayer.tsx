import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { NightChapters, Transcript } from './ProjectionDetails';
import { isIntro, type StudioProgress, type Viewpoint } from '@shared/studio';
import { MusicControl, useMusicPlayback } from '../audio/MusicControl';
import { openProjection, type Playhead, type Projection } from './projection';
import { HEIGHT, WIDTH, viewpointTitle } from './art';
import { cueOf, durationOf, LEAD, type Segment } from './media';
import { createFrame } from './render';

export function ProjectionPlayer({
  film,
  view,
  cursor,
  muted,
  onMute,
  exporting,
  setExporting,
}: {
  cursor: RefObject<Playhead | null>;
  muted: boolean;
  onMute: () => void;
  film: StudioProgress;
  view: Viewpoint;
  exporting: boolean;
  setExporting: (on: boolean) => void;
}) {
  const [screen, open] = useState<Projection>();
  const [list, setList] = useState<Segment[]>([]);
  const [index, move] = useState(0);
  const [playing, play] = useState(false);
  const [loading, setLoading] = useState(false);
  const [finished, finish] = useState(false);
  const [error, report] = useState('');
  const [note, annotate] = useState('');
  const [files, setFiles] = useState<{ subtitles: string; chapters: string }>();
  const [retry, reload] = useState(0);
  const guide = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const exporter = useRef<AbortController | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const offset = useRef(0);
  const current = list[index];
  const cue = current ? cueOf(current) : null;
  const { gain, player: music } = useMusicPlayback(cue, playing && !muted && !loading);

  useEffect(() => {
    const ctrl = new AbortController(),
      { signal } = ctrl;
    void openProjection(film.id, view, cursor.current, signal)
      .then((result) => {
        if (!signal.aborted) {
          setList(result.list);
          move(result.index);
          open(result.screen);
        }
      })
      .catch(() => {
        if (!signal.aborted) report('未能打开影片。');
      });
    return () => {
      ctrl.abort();
      exporter.current?.abort();
      void audio.current?.close();
      audio.current = null;
    };
  }, [film.id, view, retry, cursor]);

  useEffect(() => {
    if (current)
      cursor.current = finished
        ? null
        : {
            part: current.part,
            markers: list.slice(index).map((item) => item.scene.marker),
            ...(current.scene.night && !current.scene.cut ? { nightDay: current.scene.day } : {}),
          };
  }, [cursor, current, index, list, finished]);

  const seek = useCallback(
    (i: number) => {
      if (!screen) return;
      offset.current = 0;
      finish(false);
      report('');
      if (i >= 0 && i < list.length) {
        move(i);
        return;
      }
      if (list[0]?.part === 'review') {
        if (i < 0) {
          setList(screen.game);
          move(screen.game.length - 1);
        } else {
          play(false);
          finish(true);
        }
        return;
      }
      if (i < 0) return;
      setLoading(true);
      void screen
        .review()
        .then((ending) => {
          if (!screen.signal.aborted) {
            setList(ending);
            move(0);
          }
        })
        .catch(() => {
          if (!screen.signal.aborted) {
            report('结算加载失败，请重试。');
            play(false);
          }
        })
        .finally(() => {
          if (!screen.signal.aborted) setLoading(false);
        });
    },
    [screen, list],
  );

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d', { alpha: false });
    if (!ctx || !current || !screen || loading) return;
    const draw = createFrame(current, view, screen.art);
    const quiet = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { scene } = current;
    let source: AudioBufferSourceNode | undefined;
    let cancelled = false,
      frame = 0;
    const project = async () => {
      const ac = audio.current;
      const pcm = await screen.soundtrack.get(current);
      if (cancelled) return;
      const duration = durationOf(scene, pcm);
      if (!playing) {
        draw(ctx, finished ? duration : offset.current, duration, true);
        return;
      }
      const now = () => ac?.currentTime ?? performance.now() / 1000;
      const start = now() - offset.current;
      if (pcm && ac && !muted && offset.current < LEAD + pcm.duration) {
        source = ac.createBufferSource();
        source.buffer = pcm;
        source.connect(ac.destination);
        music?.duck(true);
        source.onended = () => music?.duck(false);
        source.start(Math.max(ac.currentTime, start + LEAD), Math.max(0, offset.current - LEAD));
      }
      let painted = -1;
      const tick = () => {
        const t = Math.max(0, now() - start);
        if (cancelled) return;
        if (t >= duration) {
          seek(index + 1);
          return;
        }
        offset.current = t;
        if (t - painted >= 1 / 24) {
          draw(ctx, t, duration, quiet);
          painted = t;
        }
        frame = requestAnimationFrame(tick);
      };
      tick();
      const next = list[index + 1];
      if (next) void screen.soundtrack.get(next)?.catch(() => {});
    };
    draw(ctx, 0, 1, !playing);
    void project().catch(() => {
      if (!cancelled) {
        report('这句录音未能播放，请重新播放或切到下一句。');
        play(false);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (source) {
        source.onended = null;
        music?.duck(false);
        source.stop();
      }
      source?.disconnect();
    };
  }, [index, list, current, screen, view, playing, finished, loading, seek, muted, music]);

  const toggle = (jump?: number) => {
    if (playing && jump === undefined) {
      play(false);
      return;
    }
    if (film.recordings) {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {
        play(false);
        report('请允许本页播放音频后重试。');
      });
    }
    if ((finished || jump !== undefined) && screen) {
      // 重看同一幕也要重新挂载音画，从零开始计时。
      setList(screen.game.slice());
      move(jump ?? 0);
      offset.current = 0;
      finish(false);
    }
    report('');
    play(true);
  };
  const save = async () => {
    if (!screen || exporter.current) return;
    play(false);
    const ctrl = new AbortController();
    exporter.current = ctrl;
    setExporting(true);
    setFiles(undefined);
    report('');
    annotate('正在准备影片…');
    try {
      const [{ exportFilm, downloadFilm }, review] = await Promise.all([
        import('./export'),
        screen.review(),
      ]);
      const output = await exportFilm(
        [...screen.game, ...review],
        view,
        screen.art,
        ctrl.signal,
        gain,
        (n, total) => annotate('正在导出 ' + n + ' / ' + total + ' 幕'),
      );
      annotate(downloadFilm(output, view, film.id, ctrl.signal, screen.art));
      setFiles({ subtitles: output.subtitles, chapters: output.chapters });
    } catch (e) {
      if (!screen.signal.aborted) {
        if (!ctrl.signal.aborted) report(e instanceof Error ? e.message : '视频未能导出。');
        annotate(ctrl.signal.aborted ? '已取消导出' : '');
      }
    } finally {
      exporter.current = null;
      if (!screen.signal.aborted) setExporting(false);
    }
  };

  const downloadText = (content: string, ext: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Howl-' + viewpointTitle(view, screen?.art) + '-' + film.id.slice(0, 8) + ext;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const lines = list.filter((s) => s.scene.seat);
  const spoken = lines.filter((s) => s.scene.audio).length;
  const review = current?.part === 'review';
  const locked = loading || exporting;
  const first = screen?.game.findIndex(({ scene }) => !isIntro(scene)) ?? -1;
  const rules = screen?.game.find(({ scene }) => scene.cut?.kind === 'brief')?.scene.cut;
  return (
    <>
      {error && (
        <div role="alert" className="theatre-warning">
          {error}{' '}
          {!screen && (
            <button
              type="button"
              onClick={() => {
                report('');
                reload((n) => n + 1);
              }}
            >
              重试
            </button>
          )}
        </div>
      )}
      {!screen && !error && (
        <p className="theatre-message" role="status">
          正在布置放映室…
        </p>
      )}
      {screen && current && (
        <>
          <div ref={player} className="film-player">
            <canvas
              ref={canvas}
              width={WIDTH}
              height={HEIGHT}
              aria-label="影片画面"
              onClick={() => {
                if (!locked) toggle();
              }}
            />
            <div className="film-controls">
              <button
                type="button"
                aria-label="上一幕"
                disabled={locked || (!index && !review)}
                onClick={() => seek(index - 1)}
              >
                ❮
              </button>
              <button
                type="button"
                className="film-play"
                disabled={locked}
                onClick={() => toggle()}
              >
                {playing ? '暂停' : finished ? '重播' : '播放'}
              </button>
              <button
                type="button"
                aria-label="下一幕"
                disabled={locked || finished}
                onClick={() => seek(index + 1)}
              >
                ❯
              </button>
              <span>
                {review ? '复盘' : '对局'} {index + 1} / {list.length}
              </span>
              <input
                aria-label="跳转幕次"
                type="range"
                min="1"
                max={list.length}
                value={index + 1}
                disabled={locked}
                onChange={(e) => seek(Number(e.target.value) - 1)}
              />
              {!review && isIntro(current.scene) && first > index && (
                <button type="button" disabled={locked} onClick={() => toggle(first)}>
                  跳过片头
                </button>
              )}
              {rules?.kind === 'brief' && (
                <>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      play(false);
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
              )}
              {(film.recordings > 0 || gain > 0 || muted) && (
                <button type="button" onClick={onMute} aria-pressed={muted} disabled={locked}>
                  {muted ? '恢复声音' : '静音'}
                </button>
              )}
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  if (review) {
                    seek(0);
                    setList(screen.game);
                  } else seek(list.length);
                }}
              >
                {review ? '回到开局' : '结算与复盘'}
              </button>
              {document.fullscreenEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    if (document.fullscreenElement) void document.exitFullscreen();
                    else void player.current?.requestFullscreen();
                  }}
                >
                  全屏
                </button>
              )}
            </div>
            <NightChapters game={screen.game} current={current} locked={locked} jump={toggle} />
            {cue && <MusicControl cue={cue} locked={exporting} />}
          </div>
          <div className="film-footer">
            <div className="film-info">
              <strong>
                {viewpointTitle(view, screen?.art)}　·　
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
              </>
            )}
            {exporting ? (
              <button
                type="button"
                className="theatre-minor"
                onClick={() => exporter.current?.abort()}
              >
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
          <Transcript current={current} />
        </>
      )}
    </>
  );
}
