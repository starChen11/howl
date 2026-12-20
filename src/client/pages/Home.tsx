import { useState } from 'react';

import type { AiMode, AiModesResponse } from '@shared/api';
import type { WinMode } from '@shared/domain';
import { TERMS } from '@shared/terms';

/**
 * 首页（RFC-016 §2.2 / AC-8；RFC-032 萌系视觉与规则切换）。
 *
 * 首屏只渲染这一页，**不发起任何对局或 AI 请求**——点「开始一局」后才读取模式。
 */
export function Home({ seed }: { seed: number | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modes, setModes] = useState<AiModesResponse | null>(null);
  const [loadingModes, setLoadingModes] = useState(false);
  const [selected, setSelected] = useState<AiMode | null>(null);
  const [winMode, setWinMode] = useState<WinMode>('slaughter-side');

  const openModes = async (): Promise<void> => {
    setLoadingModes(true);
    setError(null);
    try {
      const response = await fetch('/api/ai-modes', { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`读取模式失败：${response.status}`);
      setModes((await response.json()) as AiModesResponse);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取模式失败');
    } finally {
      setLoadingModes(false);
    }
  };

  const start = async (): Promise<void> => {
    if (selected === null) return;
    setBusy(true);
    setError(null);
    try {
      await fetch('/api/session', { credentials: 'same-origin' });

      const created = await fetch('/api/games', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: winMode,
          aiMode: selected,
          ...(seed === null ? {} : { seed }),
        }),
      });
      if (!created.ok) throw new Error(`开局失败：${created.status}`);

      const game = (await created.json()) as { gameId?: string };
      if (game.gameId === undefined) throw new Error('开局失败：没有对局 id');

      const played = await fetch(`/api/games/${game.gameId}/play`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!played.ok) throw new Error(`开局失败：${played.status}`);
      window.location.search = `?game=${game.gameId}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '开局失败');
      setBusy(false);
    }
  };

  return (
    <main className="home">
      <div className="home__hero">
        <svg
          className="home__emblem"
          viewBox="0 0 80 80"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="40" cy="40" r="36" fill="currentColor" opacity="0.12" />
          <path
            d="M46 15a24 24 0 1 0 18 39 19 19 0 1 1-18-39Z"
            fill="currentColor"
            opacity="0.24"
          />
          <path
            d="M23 36 27 19l11 11h4l11-11 4 17c4 4 6 9 6 14 0 11-10 18-23 18S17 61 17 50c0-5 2-10 6-14Z"
            fill="currentColor"
            opacity="0.16"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="48" r="2.6" fill="currentColor" />
          <circle cx="48" cy="48" r="2.6" fill="currentColor" />
          <path
            d="M37 54c1.5 1.8 4.5 1.8 6 0"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M61 18l1.6 3.8 3.8 1.6-3.8 1.6-1.6 3.8-1.6-3.8-3.8-1.6 3.8-1.6Z"
            fill="currentColor"
          />
        </svg>
        <span className="home__subtitle">9 人萌系推理剧场</span>
        <h1 className="home__title">Howl</h1>
      </div>
      <p className="home__lead">在浏览器里和 AI 玩一局推理游戏。九个人，一整局，从发牌到天亮。</p>
      <ul className="home__points">
        <li className="home__point">
          <svg className="home__point-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H9l-5 4V6Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
          <strong>有声推理交锋</strong>
          <span className="home__point-desc">每个 AI 都会独立发言、投票，并给自己找理由</span>
        </li>
        <li className="home__point">
          <svg className="home__point-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6Z"
              stroke="currentColor"
              strokeWidth="2"
            />
            <circle cx="12" cy="12" r="2.8" fill="currentColor" />
          </svg>
          <strong>出局可开真相</strong>
          <span className="home__point-desc">出局后继续观战，也能随时掀开底牌看全场动向</span>
        </li>
        <li className="home__point">
          <svg className="home__point-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3l2.6 5.4 6 .8-4.3 4.2 1 6-5.3-2.8-5.3 2.8 1-6-4.3-4.2 6-.8L12 3Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
          <strong>完整内心复盘</strong>
          <span className="home__point-desc">打完看全席身份、当时在想什么，还能赛后拷问</span>
        </li>
      </ul>
      {modes === null ? (
        <button
          type="button"
          className="button button--primary home__start"
          onClick={() => void openModes()}
          disabled={busy || loadingModes}
        >
          {loadingModes ? '正在读取模式…' : '开始一局'}
        </button>
      ) : (
        <section className="mode-picker" aria-label="选择本局 AI 模式">
          <h2>先确认这局的对手与规则</h2>
          <fieldset className="mode-picker__options">
            <legend className="sr-only">AI 模式</legend>
            <label
              className={`mode-card${selected === 'model' ? ' mode-card--selected' : ''}${
                modes.modelAvailable ? '' : ' mode-card--disabled'
              }`}
            >
              <input
                type="radio"
                name="ai-mode"
                value="model"
                checked={selected === 'model'}
                disabled={!modes.modelAvailable}
                onChange={() => setSelected('model')}
              />
              <strong>真实大模型对战</strong>
              <span className="mode-card__detail">{modes.model}</span>
              <span className="mode-card__status">
                {modes.modelAvailable ? '可用 · 会调用真实模型' : modes.unavailableReason}
              </span>
            </label>
            <label className={`mode-card${selected === 'scripted' ? ' mode-card--selected' : ''}`}>
              <input
                type="radio"
                name="ai-mode"
                value="scripted"
                checked={selected === 'scripted'}
                onChange={() => setSelected('scripted')}
              />
              <strong>离线演示</strong>
              <span className="mode-card__detail">固定脚本</span>
              <span className="mode-card__status">不调用模型，不代表真实 AI 水平</span>
            </label>
          </fieldset>
          <fieldset className="mode-picker__rules">
            <legend>胜利规则</legend>
            <div className="mode-picker__pills">
              <label
                className={`mode-pill${winMode === 'slaughter-side' ? ' mode-pill--selected' : ''}`}
              >
                <input
                  type="radio"
                  name="win-mode"
                  value="slaughter-side"
                  checked={winMode === 'slaughter-side'}
                  onChange={() => setWinMode('slaughter-side')}
                />
                <span className="mode-pill__title">{TERMS.slaughterSide.label}（默认）</span>
                <span className="mode-pill__desc">{TERMS.slaughterSide.definition}</span>
              </label>
              <label
                className={`mode-pill${winMode === 'slaughter-all' ? ' mode-pill--selected' : ''}`}
              >
                <input
                  type="radio"
                  name="win-mode"
                  value="slaughter-all"
                  checked={winMode === 'slaughter-all'}
                  onChange={() => setWinMode('slaughter-all')}
                />
                <span className="mode-pill__title">{TERMS.slaughterAll.label}</span>
                <span className="mode-pill__desc">{TERMS.slaughterAll.definition}</span>
              </label>
            </div>
          </fieldset>
          <div className="mode-picker__actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => void start()}
              disabled={busy || selected === null}
            >
              {busy
                ? '正在发牌…'
                : selected === null
                  ? '请先选择一种模式'
                  : `确认用「${selected === 'model' ? '真实大模型对战' : '离线演示'}」开局`}
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setModes(null);
                setSelected(null);
                setError(null);
              }}
              disabled={busy}
            >
              返回
            </button>
          </div>
        </section>
      )}
      {error === null ? null : (
        <p className="home__error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
