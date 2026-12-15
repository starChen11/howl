import { useState } from 'react';

import type { AiMode, AiModesResponse } from '@shared/api';

/**
 * 首页（RFC-016 §2.2 / AC-8）。
 *
 * 首屏只渲染这一页，**不发起任何对局或 AI 请求**——「开始一局」之后才建局。
 * 这样链接发给别人时，对方先看到这是什么，而不是掉进一局陌生的游戏。
 */
export function Home({ seed }: { seed: number | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modes, setModes] = useState<AiModesResponse | null>(null);
  const [loadingModes, setLoadingModes] = useState(false);
  const [selected, setSelected] = useState<AiMode | null>(null);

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
          mode: 'slaughter-side',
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
      <h1 className="home__title">Howl</h1>
      <p className="home__lead">在浏览器里和 AI 玩一局推理游戏。九个人，一整局，从发牌到天亮。</p>
      <ul className="home__points">
        <li>每个 AI 都会说话、投票，并给自己找理由</li>
        <li>你出局后可以继续观战，也可以打开真相视图</li>
        <li>打完能看完整复盘：谁是谁，谁当时在想什么</li>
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
          <h2>先确认这局的对手</h2>
          <fieldset className="mode-picker__options">
            <legend className="sr-only">AI 模式</legend>
            <label className={`mode-card${selected === 'model' ? ' mode-card--selected' : ''}`}>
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
