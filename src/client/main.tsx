import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { detectCapabilities } from './capabilities';
import { Home } from './pages/Home';
import './styles/global.css';

/**
 * 启动流程（RFC-012 AC-15 / RFC-016 §2.2）。
 *
 * 1. 先做能力探测：缺能力就显示明确提示，不白屏；
 * 2. `?game=` 有就直接进对局（刷新/分享链接）；
 * 3. `?seed=` 有就自动开一局（e2e 与调试用）；
 * 4. 否则渲染**首页**——首屏不发起任何对局请求（AC-8）。
 */
async function boot(): Promise<
  { kind: 'home'; seed: number | null } | { kind: 'game'; gameId: string } | { kind: 'studio' }
> {
  const params = new URLSearchParams(window.location.search);
  const existing = params.get('game');
  const forceHome = params.get('home') === '1';

  // `?home=1` 优先于 `?game=`：e2e 要用固定种子从首页开局。
  if (forceHome) {
    const homeSeed = params.get('seed');
    return { kind: 'home', seed: homeSeed === null ? null : Number(homeSeed) };
  }

  if (params.has('studio')) return { kind: 'studio' };
  if (existing !== null) return { kind: 'game', gameId: existing };

  const seedParam = params.get('seed');
  const seat = params.get('seat');
  // 首页不碰后端（AC-8）：会话只在真正要开局时才建立。
  if (seedParam === null) {
    return { kind: 'home', seed: seedParam === null ? null : Number(seedParam) };
  }

  await fetch('/api/session', { credentials: 'same-origin' });

  const created = await fetch('/api/games', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mode: 'slaughter-side',
      // `?seed=` 是 e2e / 调试直达入口，没有模式卡；绝不能因此默认选真实模型。
      aiMode: 'scripted',
      seed: Number(seedParam),
      ...(seat === null ? {} : { playerSeat: Number(seat) }),
    }),
  });
  const game = (await created.json()) as { gameId?: string };
  if (game.gameId === undefined) throw new Error('开局失败');

  await fetch(`/api/games/${game.gameId}/play`, {
    method: 'POST',
    credentials: 'same-origin',
  });

  return { kind: 'game', gameId: game.gameId };
}

const container = document.getElementById('root');
if (container === null) {
  throw new Error('挂载点 #root 不存在');
}

const root = createRoot(container);

const capabilities = detectCapabilities();
if (!capabilities.ok) {
  // 能力不足时只显示标注清楚的一句中文，不做降级实现（RFC-016 §2.1）。
  root.render(
    <StrictMode>
      <main className="fallback" role="alert">
        <h1>这个浏览器暂时不能玩</h1>
        <p>{capabilities.message}</p>
      </main>
    </StrictMode>,
  );
} else {
  const seedParam = new URLSearchParams(window.location.search).get('seed');
  const loadingParams = new URLSearchParams(window.location.search);
  const starting =
    loadingParams.get('home') !== '1' && (loadingParams.has('game') || loadingParams.has('seed'));
  // 进入 `?game=` / `?seed=` 后，boot() 还要等 session / 建局 / /play；
  // 这段时间不能留白屏（体验报告：确认模式后 2–5 秒看不到任何反馈）。
  if (starting) {
    root.render(
      <StrictMode>
        <main className="fallback" role="status">
          <p>正在发牌…</p>
        </main>
      </StrictMode>,
    );
  }

  void boot()
    .then(async (entry) => {
      if (entry.kind === 'studio') {
        const { Studio } = await import('./studio/Studio');
        return <Studio />;
      }
      if (entry.kind === 'home')
        return <Home seed={seedParam === null ? null : Number(seedParam)} />;
      // 对局页懒加载：首屏（首页）的 chunk 不包含流式渲染与复盘（RFC-016 AC-6）。
      const { App } = await import('./App');
      return <App gameId={entry.gameId} />;
    })
    .then((element) => root.render(<StrictMode>{element}</StrictMode>))
    .catch((cause: unknown) => {
      root.render(
        <StrictMode>
          <main className="fallback" role="alert">
            <h1>打不开对局</h1>
            <p>{cause instanceof Error ? cause.message : '未知错误'}</p>
          </main>
        </StrictMode>,
      );
    });
}
