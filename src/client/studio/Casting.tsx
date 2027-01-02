import { FAMILIES, familyMap } from '@shared/studio-families';
import { TERMS } from '@shared/terms';
import { useEffect, useState } from 'react';
import { CHARACTERS, type CharacterId } from '@shared/characters';
import type { LocalCatalog } from '@shared/local-ai';
import {
  StudioRequestSchema,
  type StudioLibrary,
  type StudioRequest,
  type StudioModel,
} from '@shared/studio';
import { CHARACTER_ROSTER } from '../characters/roster';
import { catalog } from './api';
import {
  configuredCast,
  modelIdentity,
  modelName,
  studioModelLabel,
  recommendCast,
  uniqueModels,
} from '@shared/studio-cast';

interface Props {
  data: StudioLibrary;
  locked: boolean;
  creating: boolean;
  start: (input: Omit<StudioRequest, 'id'>) => Promise<void>;
}
const levels = { minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
const label = (item: StudioModel, name: string | null) =>
  studioModelLabel(modelName(item, name)) +
  (item !== 'deepseek' && item.effort ? ' · ' + levels[item.effort] : '');
const optionId = (item: StudioModel) =>
  item === 'deepseek'
    ? item
    : item.provider === 'openai'
      ? item.route
      : [item.provider, item.model, item.effort].join(':');

export function Casting({ data, locked, creating, start }: Props) {
  const [sourceKind, setSourceKind] = useState<'demo' | 'models' | 'custom'>('demo');
  const real = sourceKind !== 'demo';
  const custom = sourceKind === 'custom';
  const [voice, setVoice] = useState(data.voice);
  const [preview, setPreview] = useState(false);
  const [local, setLocal] = useState<LocalCatalog>();
  const [mode, setMode] = useState<StudioRequest['mode']>('slaughter-side');
  const [overrides, choose] = useState<Partial<Record<CharacterId, string>>>({});
  useEffect(() => {
    if (!real || custom || local) return;
    const ctrl = new AbortController();
    catalog(ctrl.signal)
      .then(setLocal)
      .catch(() => {
        if (!ctrl.signal.aborted) setLocal([]);
      });
    return () => ctrl.abort();
  }, [real, local, custom]);
  const switchTo = (kind: typeof sourceKind) => {
    if (kind === sourceKind) return;
    setSourceKind(kind);
    choose({});
    setVoice(kind !== 'custom' && data.voice);
  };
  const models: StudioModel[] = [...(data.openai?.options ?? [])];
  if (!custom) {
    if (data.deepseek) models.push('deepseek');
    models.push(...(local ?? []).flatMap((l) => l.options));
  }
  const recommended = custom ? configuredCast(models) : recommendCast(models, data.deepseek);
  const selected = CHARACTER_ROSTER.map(({ id }, i) =>
    overrides[id] ? models.findIndex((m) => optionId(m) === overrides[id]) : (recommended[i] ?? -1),
  );
  const lineup = selected.flatMap((i) => models[i] ?? []);
  const count = uniqueModels(lineup, data.deepseek);
  const names = selected.map((i) => {
    const item = models[i];
    return item && modelIdentity(item, data.deepseek);
  });
  const ready = !real || ((custom || !!local) && count === CHARACTER_ROSTER.length);
  const source =
    real && ready
      ? StudioRequestSchema.shape.source.parse({
          kind: 'models',
          cast: Object.fromEntries(CHARACTER_ROSTER.map(({ id }, i) => [id, lineup[i]])),
          voice: false,
        })
      : undefined;
  const families = source && familyMap(source);
  const dub = voice && data.voice && !families;
  const compatible = lineup.some((m) => m !== 'deepseek' && m.provider === 'openai');
  const groups = ['codex', 'agy', 'deepseek'].map((provider) => {
    const items = models
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => (m === 'deepseek' ? m : m.provider) === provider);
    return items.length ? (
      <optgroup
        key={provider}
        label={provider === 'codex' ? '本机 Codex' : provider === 'agy' ? '本机 agy' : 'DeepSeek'}
      >
        {items.map(({ m, i }) => (
          <option key={i} value={i}>
            {label(m, data.deepseek)}
          </option>
        ))}
      </optgroup>
    ) : null;
  });
  const channels = [...new Set(data.openai?.options.map((m) => m.channel))];
  const begin = () => {
    if (locked || !ready) return;
    if (!real) {
      void start({ mode, source: { kind: 'demo' } });
      return;
    }
    if (source?.kind === 'models')
      void start({
        mode,
        source: { ...source, voice: dub, ...(dub && preview ? { previewFirst: true } : {}) },
      });
  };
  return (
    <section data-custom={custom} className="casting" aria-label="新建对局">
      <div className="theatre-paper cast-editor">
        <div className="casting-heading">
          <span>01</span>
          <h1>九人同桌</h1>
          <span className="casting-stamp">全员 AI</span>
        </div>
        <p>一次生成从首夜到赛后对话的完整对局，再选择观众能看到的内容。</p>
        <div className="theatre-switch" role="group" aria-label="制作方式">
          <button
            type="button"
            aria-pressed={!real}
            disabled={locked}
            onClick={() => switchTo('demo')}
          >
            离线演示
          </button>
          <button
            type="button"
            aria-pressed={real && !custom}
            disabled={locked}
            onClick={() => switchTo('models')}
          >
            真实模型
          </button>
          {data.openai && (
            <button
              type="button"
              aria-pressed={custom}
              disabled={locked}
              onClick={() => switchTo('custom')}
            >
              自定义阵容
            </button>
          )}
        </div>
        {real && (
          <div className="cast-model">
            {data.openai?.notice && <small role="status">{data.openai.notice}</small>}
            {!custom && local === undefined ? (
              <p role="status">正在检查本机 Codex 与 agy…</p>
            ) : !models.length ? (
              <p role="alert">
                {custom
                  ? '请在服务端配置 OpenAI 兼容模型和密钥后刷新。'
                  : '没有可用模型。请登录 Codex 或 agy，或配置 API 后刷新。'}
              </p>
            ) : (
              <div className="cast-allocation">
                <span aria-live="polite">已选 {count} / 9 款不同模型</span>
                <button
                  type="button"
                  className="theatre-minor"
                  disabled={locked}
                  onClick={() => choose({})}
                >
                  恢复推荐阵容
                </button>
              </div>
            )}
            {!custom &&
              local
                ?.filter((l) => !l.options.length)
                .map((l) => (
                  <small key={l.provider}>
                    {l.provider} · {l.reason}
                  </small>
                ))}
          </div>
        )}
        <div className={real && models.length ? 'cast-grid cast-grid--editable' : 'cast-grid'}>
          {CHARACTER_ROSTER.map((c, i) => {
            const selectedModel = models[selected[i] ?? -1];
            const channel =
              selectedModel && selectedModel !== 'deepseek' && selectedModel.provider === 'openai'
                ? selectedModel.channel
                : undefined;
            const family = families?.[c.id];
            const actor = family ? FAMILIES[family] : undefined;
            return (
              <div
                className="cast-cell"
                data-custom={!!channel}
                key={c.id}
                data-conflict={
                  real && !!names[i] && names.indexOf(names[i]) !== names.lastIndexOf(names[i])
                }
              >
                <div>
                  <img
                    src={family ? '/api/studio/art/' + family + '-avatar.png' : c.avatar}
                    alt=""
                  />
                  <div>
                    <strong>{actor?.name ?? c.name}</strong>
                    <small>{actor?.tag ?? CHARACTERS[c.id].trait}</small>
                  </div>
                </div>
                {real && !!models.length && (
                  <select
                    aria-label={(actor?.name ?? c.name) + '的模型'}
                    title={
                      selected[i] === -1
                        ? '请选择模型'
                        : (channel ? channel + ' · ' : '') +
                          label(models[selected[i] ?? -1] ?? 'deepseek', data.deepseek)
                    }
                    value={selected[i]}
                    disabled={locked}
                    onChange={(e) => {
                      const value = models[Number(e.target.value)];
                      if (value) choose((prev) => ({ ...prev, [c.id]: optionId(value) }));
                    }}
                  >
                    <option value="-1" disabled>
                      待选模型
                    </option>
                    {groups}
                    {channels.map((channel) => (
                      <optgroup key={channel} label={'自定义 · ' + channel}>
                        {models.map((m, i) =>
                          m !== 'deepseek' && m.provider === 'openai' && m.channel === channel ? (
                            <option value={i} key={m.route}>
                              {label(m, null)}
                            </option>
                          ) : null,
                        )}
                      </optgroup>
                    ))}
                  </select>
                )}
                {channel && (
                  <small className="cast-channel" title={channel}>
                    {channel}
                  </small>
                )}
              </div>
            );
          })}
        </div>
        <p className="cast-note">
          {real
            ? lineup.length < 9
              ? '请补齐九款不同的可用模型。思考强度不计入型号数。'
              : ready
                ? families
                  ? '九家中文阵容已就绪。模型名全程公开，选手可以直呼其名、打趣或接住对方的老梗。'
                  : custom
                    ? '按配置顺序选取九款 OpenAI 兼容模型。也可以在「真实模型」中混选本机渠道。'
                    : '一人一款模型。可逐人调整型号和思考强度。'
                : '有角色选中了相同的模型，请换一个型号。只改变思考强度仍算同一款。'
            : '演示使用脚本和字幕，适合先看画面与导出效果。'}
        </p>
      </div>
      <div className="theatre-paper cast-settings">
        <div className="cast-banner">
          <img
            src={
              families ? '/api/studio/art/gemini-smirk.png' : '/characters/portrait-08-smirk.webp'
            }
            alt=""
          />
          <img
            src={families ? '/api/studio/art/deepseek.png' : '/characters/portrait-05.webp'}
            alt=""
          />
          <img
            src={
              families
                ? '/api/studio/art/kimi-confident.png'
                : '/characters/portrait-01-confident.webp'
            }
            alt=""
          />
          <span>✦　一次开局 · 三种剪法　✦</span>
        </div>
        <div className="cast-controls">
          <div className="casting-heading">
            <span>02</span>
            <h2>制作设置</h2>
          </div>
          <div className="theatre-switch" role="group" aria-label="胜利条件">
            <button
              type="button"
              disabled={locked}
              aria-pressed={mode === 'slaughter-side'}
              onClick={() => setMode('slaughter-side')}
            >
              {TERMS.slaughterSide.label}
            </button>
            <button
              type="button"
              disabled={locked}
              aria-pressed={mode === 'slaughter-all'}
              onClick={() => setMode('slaughter-all')}
            >
              {TERMS.slaughterAll.label}
            </button>
          </div>
          <p>{(mode === 'slaughter-side' ? TERMS.slaughterSide : TERMS.slaughterAll).definition}</p>
          {families && (
            <p className="cast-voice">中文台词 · 先制作字幕样片，审片后单独安排定选配音。</p>
          )}
          {real && !families && (
            <label className="cast-voice">
              <input
                type="checkbox"
                checked={dub}
                disabled={locked || !data.voice}
                onChange={(e) => setVoice(e.target.checked)}
              />
              日语配音 · 中文字幕 {data.voice ? '' : '（服务未配置）'}
            </label>
          )}
          {real && dub && (
            <label className="cast-voice">
              <input
                type="checkbox"
                checked={preview}
                disabled={locked}
                onChange={(e) => setPreview(e.target.checked)}
              />
              先看字幕，再选配音范围
            </label>
          )}
          <div className="cast-details">
            <strong>片中包含</strong>
            <p>简化赛制 · 每夜必刀一名非狼，禁自刀、禁空刀。</p>
            {real && (
              <p>全桌共享本片库最近 5 场完整对局的公开见闻。谁都可以接话，底牌和私下行动不跨局。</p>
            )}
            <p>
              一次对局可导出悬疑推理、全知博弈和九位角色的单人故事。另有 11
              个完整视角，保留全部问答。复盘后九人独立票选
              MVP，同票共享荣誉，每位获奖者都有自己的感言。
            </p>
          </div>
          <p className="cast-cost">
            {real
              ? (compatible ? '已选自定义 API，按各渠道实际用量计费。' : '') +
                (lineup.includes('deepseek') ? '已选 DeepSeek API，将按用量计费。' : '') +
                '开始后会连续调用所选模型' +
                (dub && !preview ? '和火山配音' : '') +
                '，消耗套餐或余额。MVP 评选需要 9 次投票，每位获奖者另生成 1 次感言。' +
                (dub && preview ? '可在成片后 30 分钟内回片库选配音。请保持服务运行。' : '')
              : '无需登录，不消耗模型或配音额度。'}
          </p>
          <button
            className="theatre-action"
            type="button"
            disabled={locked || !ready}
            onClick={begin}
          >
            {creating
              ? '正在创建…'
              : real
                ? dub
                  ? preview
                    ? '先制作字幕样片'
                    : '开始生成并配音'
                  : '开始生成字幕版'
                : '制作离线演示'}{' '}
            <span aria-hidden="true">▷</span>
          </button>
        </div>
      </div>
    </section>
  );
}
