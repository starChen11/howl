import { useRef, useState } from 'react';
import { CHARACTERS, CHARACTER_IDS, type CharacterId } from '@shared/characters';
import type { StudioProgress } from '@shared/studio';
import type { Playhead } from './projection';
import { MusicProvider } from '../audio/MusicControl';
import { ProjectionPlayer } from './ProjectionPlayer';

const options = [
  ['focal', '角色视角', '只听她的心声，局内只显示她的身份和模型。结算时揭晓所有身份。'],
  ['audience', '只看模型', '局内隐藏底牌与私密行动。结算时揭晓所有身份，随后进入赛后问答。'],
  ['roles', '只看身份', '全程看见九人身份和夜间行动，隐藏所有模型名称。'],
  ['all', '全部公开', '全程看见九人身份、模型和夜间行动。'],
] as const;

export function Screening({ film }: { film: StudioProgress }) {
  const [mode, choose] = useState<(typeof options)[number][0]>('audience');
  const [character, follow] = useState<CharacterId>('char-01');
  const cursor = useRef<Playhead | null>(null);
  const [muted, mute] = useState(false);
  const [busy, setBusy] = useState(false);
  const view = mode === 'focal' ? character : mode;
  return (
    <section className="screening" aria-label="放映室">
      <div className="film-options">
        <div role="group" aria-label="观看视角">
          {options.map(([key, name]) => (
            <button
              type="button"
              aria-pressed={mode === key}
              key={key}
              disabled={busy}
              onClick={() => choose(key)}
            >
              {name}
            </button>
          ))}
          {mode === 'focal' && (
            <select
              aria-label="跟随角色"
              value={character}
              disabled={busy}
              onChange={(e) => {
                const id = CHARACTER_IDS.find((id) => id === e.target.value);
                if (id) follow(id);
              }}
            >
              {CHARACTER_IDS.map((id) => (
                <option key={id} value={id}>
                  {CHARACTERS[id].name}
                </option>
              ))}
            </select>
          )}
        </div>
        <p>{options.find((o) => o[0] === mode)?.[2]}</p>
      </div>
      <MusicProvider key={view}>
        <ProjectionPlayer
          cursor={cursor}
          muted={muted}
          onMute={() => mute((v) => !v)}
          view={view}
          film={film}
          exporting={busy}
          setExporting={setBusy}
        />
      </MusicProvider>
    </section>
  );
}
