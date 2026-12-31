import { useEffect, useRef, useState } from 'react';
import {
  type DubRequest,
  type StudioLibrary,
  type StudioProgress,
  type StudioRequest,
} from '@shared/studio';
import { cancel, library, submit, recordVoices } from './api';
import { Casting } from './Casting';
import { Screening } from './Screening';
import './studio.css';
import './casting.css';
import './screening.css';

const active = (p: StudioProgress) =>
  p.status === 'game' || p.status === 'review' || p.status === 'dubbing';

function Archive({
  items,
  stop,
  stopping,
  voice,
  record,
}: {
  items: StudioProgress[];
  stop: (p: StudioProgress) => void;
  stopping: boolean;
  voice: boolean;
  record: (p: StudioProgress, scope: DubRequest['scope'], label: string) => void;
}) {
  return (
    <section className="theatre-paper film-library" aria-label="本机片库">
      <h1>本机片库</h1>
      <p>
        一局素材可剪出悬疑推理、全知博弈和单人故事，也可回看 11
        个完整视角。请用同一浏览器和地址返回。
      </p>
      {!items.length && <p className="library-empty">片库还是空的。可以先制作一局离线演示。</p>}
      <ol>
        {items.map((p) => {
          const date = new Date(p.created);
          return (
            <li key={p.id}>
              <div className="film-ticket" aria-hidden="true">
                <img src="/observatory/howl.svg" alt="" />
                <span>第 {p.day} 天</span>
              </div>
              <div className="film-description">
                <h2>
                  {p.demo ? '离线演示' : p.families ? '九家中文对局' : '九人对局'} <span>·</span>{' '}
                  {p.voiced && (p.recordings || active(p)) ? '日语配音' : '中文字幕'}
                </h2>
                <time dateTime={date.toISOString()}>
                  {date.toLocaleString('zh-CN', { hour12: false })}
                </time>
                <p role={active(p) ? 'status' : undefined}>
                  <strong>
                    {active(p) && p.status === 'game' ? '第 ' + p.day + ' 天 · ' : ''}
                    {p.stage}
                  </strong>
                  {!p.demo && (
                    <>
                      {' · '}
                      {p.calls} 次模型请求
                      {!!p.sharedGames && ' · 同桌往事来自 ' + p.sharedGames + ' 场对局'}
                      {p.voiced && p.total > 0
                        ? (p.status === 'dubbing' ? ' · 本次配音 ' : ' · 配音 ') +
                          p.recordings +
                          ' / ' +
                          p.total +
                          ' 条'
                        : ''}
                    </>
                  )}
                  {p.missing > 0 && ' · ' + p.missing + ' 条仅字幕'}
                </p>
                {p.usage?.length ? (
                  <details className="film-usage">
                    <summary>自定义渠道用量 · {p.usage.length} 款模型</summary>
                    {p.usage.map((row) => (
                      <div key={row.channel + row.model}>
                        <strong>{row.model}</strong> · {row.channel}
                        {row.effort ? ' · 思考强度 ' + row.effort : ''}
                        <br />
                        {row.returnedModel ? '已核对返回型号' : '尚未核对返回型号'} · {row.calls}{' '}
                        次，失败 {row.failed} 次，平均{' '}
                        {(row.latencyMs / Math.max(1, row.calls) / 1000).toFixed(1)} 秒
                        <br />
                        输入 {row.inputTokens} · 输出 {row.outputTokens} · 缓存命中{' '}
                        {row.cachedTokens} Token
                        {row.missing ? ' · ' + row.missing + ' 次用量未返回' : ''}
                      </div>
                    ))}
                    <small>仅汇总服务商返回的数据。费用和实际路由以平台账单为准。</small>
                  </details>
                ) : null}
                {p.offer && p.status === 'ready' && (
                  <div className="film-voice">
                    <small>
                      点选范围补配日语，已录台词会复用。仅合格稿件按量合成。
                      <br />
                      本机服务重启或{' '}
                      {new Date(p.offer.expires).toLocaleTimeString('zh-CN', {
                        hour12: false,
                      })}{' '}
                      后释放余稿。
                    </small>
                    <div>
                      {(
                        [
                          ['suspense', '悬疑推理'],
                          ['strategy', '全知博弈'],
                          ['library', '全部素材'],
                        ] as const
                      ).map(([scope, label]) => {
                        const count = p.offer?.[scope];
                        return count ? (
                          <button
                            key={scope}
                            type="button"
                            className="theatre-minor"
                            disabled={!voice || stopping || items.some(active)}
                            onClick={() => record(p, scope, label)}
                          >
                            {label} · {count} 条
                          </button>
                        ) : null;
                      })}
                    </div>
                  </div>
                )}
                {active(p) && (
                  <>
                    <progress
                      aria-label="制作进度"
                      {...(p.status === 'dubbing' && p.total
                        ? { value: p.recordings + p.missing, max: p.total }
                        : {})}
                    />
                    <small>可以离开页面，请保持本机服务运行。</small>
                  </>
                )}
              </div>
              {p.status === 'ready' && (
                <a className="theatre-action" href={'?studio=1&film=' + p.id}>
                  选择剪辑与视角
                </a>
              )}
              {active(p) && (
                <button
                  className="theatre-minor"
                  type="button"
                  disabled={stopping}
                  onClick={() => stop(p)}
                >
                  {stopping ? '正在停止…' : p.status === 'dubbing' ? '停止配音' : '停止制作'}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function Studio() {
  const params = new URLSearchParams(location.search);
  const selected = params.get('film');
  const [tab, setTab] = useState<'new' | 'archive'>(params.has('library') ? 'archive' : 'new');
  const [data, setData] = useState<StudioLibrary>();
  const [reload, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const order = useRef<{ id: string; key: string } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    async function update() {
      try {
        const result = await library(ctrl.signal);
        if (!ctrl.signal.aborted) {
          setData(result);
          if (result.productions.some(active)) timer = window.setTimeout(() => void update(), 1600);
          else {
            const expiry = Math.min(...result.productions.map((p) => p.offer?.expires ?? Infinity));
            if (Number.isFinite(expiry))
              timer = window.setTimeout(
                () => void update(),
                Math.max(1000, expiry - Date.now() + 50),
              );
          }
        }
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : '无法读取本机片库');
      }
    }
    void update();
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [reload]);
  const launch = async (input: Omit<StudioRequest, 'id'>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const key = JSON.stringify(input);
      if (!order.current || order.current.key !== key)
        order.current = { key, id: crypto.randomUUID() };
      const created = await submit({ ...input, id: order.current.id });
      order.current = null;
      setData(
        (d) =>
          d && {
            ...d,
            productions: [created, ...d.productions.filter((p) => p.id !== created.id)],
          },
      );
      setTab('archive');
      refresh((i) => i + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '提交失败，请重试');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const record = async (p: StudioProgress, scope: DubRequest['scope'], label: string) => {
    const offer = p.offer;
    if (
      !offer ||
      pending.current ||
      !window.confirm(
        '为「' +
          label +
          '」补录 ' +
          offer[scope] +
          ' 条日语配音？只调用火山语音，按量计费。已有录音会复用。',
      )
    )
      return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await recordVoices(p.id, { token: offer.token, scope });
    } catch (e) {
      setError(e instanceof Error ? e.message : '请刷新片库查看配音状态。');
    } finally {
      pending.current = false;
      setBusy(false);
      refresh((i) => i + 1);
    }
  };
  const stop = async ({ id, status }: StudioProgress) => {
    const note =
      status === 'dubbing'
        ? '已录好的台词和字幕会保留，可在余稿释放前继续配音。'
        : status === 'review'
          ? '已保存的比赛可以观看，未完成的复盘无法续做。'
          : '本场比赛尚未结束，停止后无法继续。';
    if (pending.current || !window.confirm(note + '已产生的调用仍会计费，确定要停止吗？')) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await cancel(id);
      refresh((i) => i + 1);
    } catch {
      setError('暂时未能确认停止，请刷新片库查看。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const current = data?.productions.find((p) => p.id === selected);
  const ongoing = data?.productions.some(active);
  return (
    <main className={'theatre' + (selected ? ' theatre--screen' : '')}>
      <header className="theatre-header">
        <a href="?home=1" className="theatre-brand" aria-label="返回游戏首页">
          <img alt="" src="/observatory/howl.svg" />
          Howl
        </a>
        <span className="theatre-title">对局剧场</span>
        <nav aria-label="对局剧场">
          {selected ? (
            <a href="?studio=1&library=1">← 本机片库</a>
          ) : (
            <>
              <button type="button" aria-pressed={tab === 'new'} onClick={() => setTab('new')}>
                新建对局
              </button>
              <button
                type="button"
                aria-pressed={tab === 'archive'}
                onClick={() => setTab('archive')}
              >
                本机片库 {data?.productions.length || ''}
              </button>
            </>
          )}
        </nav>
      </header>
      <div className="theatre-content">
        {error && (
          <div className="theatre-warning" role="alert">
            {error}{' '}
            <button
              type="button"
              onClick={() => {
                setError('');
                refresh((v) => v + 1);
              }}
            >
              刷新片库
            </button>
          </div>
        )}
        {!data && !error && (
          <p className="theatre-message" role="status">
            正在打开本机片库…
          </p>
        )}
        {data &&
          (selected ? (
            current?.status === 'ready' ? (
              <Screening film={current} />
            ) : (
              <p className="theatre-message">本片暂不可播放，请返回片库检查制作状态。</p>
            )
          ) : (
            <>
              {tab === 'new' && ongoing && (
                <p className="theatre-warning">
                  正在制作另一部影片。
                  <button type="button" onClick={() => setTab('archive')}>
                    查看进度
                  </button>
                </p>
              )}
              <div hidden={tab !== 'new'}>
                <Casting
                  data={data}
                  locked={!!ongoing || busy}
                  creating={busy && tab === 'new'}
                  start={launch}
                />
              </div>
              {tab === 'archive' && (
                <Archive
                  items={data.productions}
                  stop={stop}
                  stopping={busy}
                  voice={data.voice}
                  record={record}
                />
              )}
            </>
          ))}
      </div>
    </main>
  );
}
