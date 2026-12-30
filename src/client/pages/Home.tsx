import { useEffect } from 'react';
import type { LocalSelection } from '@shared/local-ai';
import { ResumeSchema, type ResumeGame } from '@shared/presence';
import { LocalChoices } from '../components/LocalChoices';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';

import type { AiMode, AiModesResponse, CreateGameResponse, SessionResponse } from '@shared/api';
import type { WinMode } from '@shared/domain';
import { ROLE_LABELS, TERMS } from '@shared/terms';

const ERRORS = {
  modes: '读取对手模式失败，请检查网络后重试。',
  session: '建立会话失败，还没有建局，请重试。',
  create: '未能确认是否已建局。再次确认可能新建一局。',
  play: '启动对局失败。已保留这局，重试会回到原局。',
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error('请求失败');
  return (await response.json()) as T;
}

function Invitation() {
  return (
    <header className="home__hero">
      <h1 className="home__title">
        <img
          src="/observatory/howl.svg"
          alt=""
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
        Howl
        <svg viewBox="0 0 30 44" aria-hidden="true" fill="currentColor">
          <path d="M15 0Q16 13 30 15Q16 17 15 30Q14 17 0 15Q14 13 15 0M12 25Q2 39 -11 42Q3 42 12 25" />
        </svg>
      </h1>
      <p className="home__subtitle">{`九人${ROLE_LABELS.wolf}杀 · AI 对局剧场`}</p>
      <p className="home__question">这一桌，谁会骗过谁？</p>
      <svg className="home__flourish" viewBox="0 0 220 22" aria-hidden="true">
        <path d="M1 18Q43 -4 110 11Q177 26 219 4Q176 24 110 10Q44 -6 1 18" fill="currentColor" />
        <path
          d="M110 0Q111 10 120 11Q111 12 110 22Q109 12 100 11Q109 10 110 0"
          fill="currentColor"
        />
      </svg>
    </header>
  );
}

function GiltFrame() {
  return (
    <svg viewBox="0 0 400 84" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="ruby" x2="0" y2="1">
          <stop stopColor="#b42753" />
          <stop offset="1" stopColor="#871442" />
        </linearGradient>
        <linearGradient id="gilt" x2="0" y2="1">
          <stop stopColor="#fff1b8" />
          <stop offset=".5" stopColor="#df9357" />
          <stop offset="1" stopColor="#ffe8a7" />
        </linearGradient>
        <path
          id="rim"
          d="M2 42C17 32 13 20 29 14Q33 3 46 3H354Q367 3 371 14C387 20 383 32 398 42C383 52 387 64 371 70Q367 81 354 81H46Q33 81 29 70C13 64 17 52 2 42Z"
        />
      </defs>
      <use href="#rim" fill="url(#ruby)" stroke="url(#gilt)" strokeWidth="2.5" />
      <use
        href="#rim"
        fill="none"
        stroke="#ffe9af"
        strokeWidth="1"
        transform="translate(6 4.2) scale(.97 .9)"
      />
      <path
        fill="#fff5d7"
        d="M85 26Q86 41 100 42Q86 43 85 58Q84 43 70 42Q84 41 85 26M318 29L332 42L318 55Z"
      />
    </svg>
  );
}

/** 点击「开始一局」后才读取模式。后续确认依次取得会话、建局、启动。 */
export function Home({ seed }: { seed: number | null }) {
  const [local, setLocal] = useState<LocalSelection | null>(null);
  const [resume, setResume] = useState<ResumeGame>(null);
  useEffect(() => {
    if (!document.cookie.includes('howl_play=1')) return;
    let mounted = true;
    const check = () => {
      void request<unknown>('/api/continue')
        .then((r) => {
          if (mounted) setResume(ResumeSchema.parse(r).game);
        })
        .catch(() => {});
    };
    check();
    const timer = setInterval(check, 10000);
    window.addEventListener('pageshow', check);
    return () => {
      mounted = false;
      clearInterval(timer);
      window.removeEventListener('pageshow', check);
    };
  }, []);
  const [modes, setModes] = useState<AiModesResponse | null>(null);
  const [selected, setSelected] = useState<AiMode | null>(null);
  const [winMode, setWinMode] = useState<WinMode>('slaughter-side');
  const [gameId, setGameId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof typeof ERRORS | null>(null);
  const pending = useRef(false);
  const start = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLFieldSetElement>(null);
  const returning = useRef(false);

  useLayoutEffect(() => {
    if (error || returning.current) {
      (modes ? confirm : start).current?.focus();
      returning.current = false;
    } else if (modes) {
      options.current?.querySelector<HTMLInputElement>('input:enabled')?.focus();
    }
  }, [modes, error]);

  const begin = async (event: MouseEvent<HTMLButtonElement>) => {
    if (pending.current || event.detail > 1 || (modes && !selected)) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    let step: keyof typeof ERRORS = 'modes';
    try {
      if (!modes) {
        const info = await request<AiModesResponse>('/api/ai-modes');
        if (
          typeof info.model !== 'string' ||
          typeof info.modelAvailable !== 'boolean' ||
          (info.unavailableReason !== undefined && typeof info.unavailableReason !== 'string')
        )
          throw new Error('对手详情缺失');
        setModes(info);
      } else {
        // 已拿到局号时只重试原局的幂等启动，不重发建局请求。
        let id = gameId;
        if (!id) {
          step = 'session';
          const session = await request<SessionResponse>('/api/session');
          if (typeof session.sessionId !== 'string' || !session.sessionId.trim())
            throw new Error('缺少会话');
          step = 'create';
          const game = await request<CreateGameResponse>('/api/games', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              mode: winMode,
              aiMode: selected,
              ...(local ? { local } : {}),
              ...(seed === null ? {} : { seed }),
            }),
          });
          if (typeof game.gameId !== 'string' || !game.gameId.trim()) throw new Error('缺少局号');
          id = game.gameId;
          setGameId(id);
        }
        step = 'play';
        const key = encodeURIComponent(id);
        const play = await request<{ started: boolean }>('/api/games/' + key + '/play', {
          method: 'POST',
        });
        // 202 已启动，200 已在运行，均可进入原局。
        if (typeof play.started !== 'boolean') throw new Error('启动结果缺失');
        window.location.search = '?game=' + key;
        return;
      }
    } catch {
      setError(step);
    }
    pending.current = false;
    setBusy(false);
  };

  const locked = busy || gameId !== null;
  const notice = error && (
    <p role="alert" className="home__error">
      {ERRORS[error]}
    </p>
  );
  const action = busy
    ? '正在发牌…'
    : gameId
      ? '重试启动本局'
      : !selected
        ? '请先选择一种模式'
        : local
          ? `使用 ${local.provider === 'codex' ? 'Codex' : 'agy'} 开局`
          : `确认用「${selected === 'model' ? '真实大模型对战' : '离线演示'}」开局`;

  return (
    <main
      className={modes ? 'home home--setup' : 'home'}
      onKeyDownCapture={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      }}
    >
      {!modes ? (
        <>
          <Invitation />
          <a className="home__studio" href="?studio=1&library=1">
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <rect x="2" y="4" width="20" height="16" rx="3" />
              <path d="M6 4v16M18 4v16M2 9h4M2 15h4M18 9h4M18 15h4" />
              <path d="m10 9 5 3-5 3Z" fill="currentColor" stroke="none" />
            </svg>
            本机片库
          </a>
          <div className="home__entry">
            <a className="home__start home__produce" href="?studio=1">
              <GiltFrame />
              <span>制作对战视频</span>
            </a>
            <p>九位 AI 独立决策　·　悬疑推理与全知博弈</p>
            {notice}
            {resume && (
              <a className="home__continue" href={'?game=' + encodeURIComponent(resume.gameId)}>
                <span>继续游戏</span>
                <small>
                  {resume.suspended ? '已暂停' : '进行中'} · {resume.model ?? '离线演示'}
                </small>
              </a>
            )}
            <div className="home__table">
              <span>
                {resume ? '离开 30 秒暂停，5 分钟未重连将结束本局' : '想和 8 位 AI 同桌？'}
              </span>
              <button
                type="button"
                className="home__play"
                ref={start}
                disabled={busy}
                onClick={begin}
              >
                {busy ? '正在读取模式…' : error ? '重新读取模式' : resume ? '新开一局' : '开始一局'}
              </button>
            </div>
          </div>
        </>
      ) : (
        <section className="mode-picker" aria-label="选择本局 AI 模式">
          <h2>选择对手与胜利规则</h2>
          <fieldset className="mode-picker__options" ref={options}>
            <legend className="sr-only">AI 模式</legend>
            <label
              className={modes.modelAvailable ? 'mode-card' : 'mode-card mode-card--disabled'}
              data-selected={selected === 'model' && !local}
            >
              <input
                type="radio"
                name="ai-mode"
                value="model"
                aria-labelledby="home-model-title"
                aria-describedby="home-model-name home-model-availability"
                checked={selected === 'model' && !local}
                disabled={locked || !modes.modelAvailable}
                onChange={() => {
                  setLocal(null);
                  setSelected('model');
                }}
              />
              <strong id="home-model-title">真实大模型对战</strong>
              <span id="home-model-name" className="mode-card__detail">
                {modes.model}
              </span>
              <span id="home-model-availability">
                {modes.modelAvailable
                  ? '可用 · 会调用真实模型'
                  : modes.unavailableReason?.trim() || '真实模型暂不可用'}
              </span>
            </label>
            {modes.localAvailable && (
              <LocalChoices
                locked={locked}
                value={local}
                select={(v) => {
                  setLocal(v);
                  setSelected('model');
                }}
              />
            )}
            <label className="mode-card" data-selected={selected === 'scripted'}>
              <input
                type="radio"
                name="ai-mode"
                value="scripted"
                aria-labelledby="home-scripted-title"
                aria-describedby="home-scripted-type home-scripted-description"
                checked={selected === 'scripted'}
                disabled={locked}
                onChange={() => {
                  setLocal(null);
                  setSelected('scripted');
                }}
              />
              <strong id="home-scripted-title">离线演示</strong>
              <span id="home-scripted-type" className="mode-card__detail">
                固定脚本
              </span>
              <span id="home-scripted-description">不调用模型，不代表真实 AI 水平</span>
            </label>
          </fieldset>
          <fieldset className="mode-picker__rules">
            <legend>胜利规则</legend>
            <div className="mode-picker__pills">
              {(['slaughter-side', 'slaughter-all'] as const).map((mode) => {
                const side = mode === 'slaughter-side';
                const rule = side ? TERMS.slaughterSide : TERMS.slaughterAll;
                return (
                  <label key={mode} className="mode-pill" data-selected={winMode === mode}>
                    <input
                      type="radio"
                      name="win-mode"
                      value={mode}
                      checked={winMode === mode}
                      disabled={locked}
                      onChange={() => setWinMode(mode)}
                    />
                    <strong>
                      {rule.label}
                      {side ? '（默认）' : ''}
                    </strong>
                    <span>{rule.definition}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {notice}
          {resume && !gameId && (
            <p className="home__error">确认新开局将结束上一局，无法再继续。返回可继续游戏。</p>
          )}
          <div className="mode-picker__actions">
            <button type="button" ref={confirm} disabled={busy || !selected} onClick={begin}>
              {action}
            </button>
            {!gameId && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  returning.current = true;
                  setModes(null);
                  setLocal(null);
                  setSelected(null);
                  setError(null);
                }}
              >
                返回
              </button>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
