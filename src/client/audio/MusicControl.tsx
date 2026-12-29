import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_VOLUME, LiveMusic, MUSIC, type Cue } from './music';
import './music.css';

const preference = 'howl.music.v1';
interface Mix {
  enabled: boolean;
  volume: number;
}
function read(): Mix {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(preference) ?? 'null');
    if (
      value &&
      typeof value === 'object' &&
      'enabled' in value &&
      typeof value.enabled === 'boolean' &&
      'volume' in value &&
      typeof value.volume === 'number' &&
      Number.isInteger(value.volume) &&
      value.volume > 0 &&
      value.volume <= 100
    )
      return { enabled: value.enabled, volume: value.volume };
  } catch {
    /* 无存储权限时只记住本页选择。 */
  }
  return { enabled: true, volume: DEFAULT_VOLUME };
}
const Music = createContext<{ player: LiveMusic; mix: Mix; update: (next: Mix) => void } | null>(
  null,
);

export function MusicProvider({ children }: { children: ReactNode }) {
  const [player] = useState(() => new LiveMusic());
  const [mix, change] = useState(read);
  function update(next: Mix) {
    change(next);
    try {
      localStorage.setItem(preference, JSON.stringify(next));
    } catch {
      /* 仍可在当前页面调整。 */
    }
  }
  useEffect(() => {
    window.addEventListener('pointerup', player.resume);
    window.addEventListener('keydown', player.resume);
    document.addEventListener('visibilitychange', player.visibility);
    return () => {
      window.removeEventListener('pointerup', player.resume);
      window.removeEventListener('keydown', player.resume);
      document.removeEventListener('visibilitychange', player.visibility);
      player.close();
    };
  }, [player]);
  return <Music.Provider value={{ player, mix, update }}>{children}</Music.Provider>;
}

export function useMusicPlayer() {
  return useContext(Music)?.player;
}

/** 试听的静音、暂停只改变播放状态，是否写入成片由配乐开关决定。 */
export function useMusicPlayback(cue: Cue | null, playing: boolean) {
  const session = useContext(Music);
  const player = session?.player;
  const gain = session?.mix.enabled ? session.mix.volume / 100 : 0;
  useEffect(() => {
    player?.set(cue, playing ? gain : 0);
  }, [player, cue, playing, gain]);
  useEffect(() => () => player?.set(null, 0), [player]);
  return { gain, player };
}

export function MusicControl({
  cue,
  locked = false,
  compact = false,
}: {
  cue?: Cue;
  locked?: boolean;
  compact?: boolean;
}) {
  const settings = useContext(Music);
  if (!settings) return null;
  const { mix, update } = settings;
  const toggle = () => update({ ...mix, enabled: !mix.enabled });
  if (compact)
    return (
      <button type="button" className="button" aria-pressed={mix.enabled} onClick={toggle}>
        配乐{mix.enabled ? '开' : '关'}
      </button>
    );
  return (
    <div className="music-control" role="group" aria-label="配乐设置">
      <label>
        <input type="checkbox" disabled={locked} checked={mix.enabled} onChange={toggle} />
        背景音乐
      </label>
      <input
        type="range"
        min="1"
        max="100"
        aria-label="背景音乐音量"
        aria-valuetext={mix.volume + '%'}
        value={mix.volume}
        disabled={locked || !mix.enabled}
        onChange={(event) => update({ ...mix, volume: event.currentTarget.valueAsNumber })}
      />
      <span>{mix.enabled ? mix.volume + '%' : '关闭'}</span>
      {cue && (
        <small>{mix.enabled ? '♪ ' + MUSIC[cue].title + ' · 导出含配乐' : '导出不含配乐'}</small>
      )}
    </div>
  );
}
