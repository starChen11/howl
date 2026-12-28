import { useEffect, useState } from 'react';
import { LocalCatalogSchema, type LocalSelection, type LocalCatalog } from '@shared/local-ai';

const providers = { codex: 'OpenAI Codex', agy: 'Google Antigravity' };
const labels = { low: '低', medium: '中', high: '高', xhigh: '极高' };
const modelOf = (o: LocalSelection) =>
  o.provider === 'agy' ? o.model.replace(/-(low|medium|high|xhigh)$/, '') : o.model;

export function LocalChoices({
  locked,
  value,
  select,
}: {
  locked: boolean;
  value: LocalSelection | null;
  select: (value: LocalSelection) => void;
}) {
  const [list, setList] = useState<LocalCatalog | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/local-models', { signal: controller.signal })
      .then(async (r) => LocalCatalogSchema.parse(await r.json()))
      .then(setList)
      .catch(() => {
        if (!controller.signal.aborted) setList([]);
      });
    return () => controller.abort();
  }, []);
  if (!list?.length)
    return (
      <p className="local-note" role="status">
        {list ? '本机模型暂不可用' : '正在检查本机 Codex 与 agy 登录…'}
      </p>
    );
  const current = list.find((c) => c.provider === value?.provider);
  return (
    <>
      <div className="local-models">
        {list.map((c) => {
          const option = c.options.find((o) => o.effort === 'low') ?? c.options[0];
          return (
            <label
              key={c.provider}
              className={option ? 'mode-card' : 'mode-card mode-card--disabled'}
              data-selected={current === c}
            >
              <input
                type="radio"
                name="ai-mode"
                value={c.provider}
                aria-label={providers[c.provider]}
                checked={current === c}
                onChange={() => option && select(option)}
                disabled={!option || locked}
              />
              <strong>{providers[c.provider]}</strong>
              <span>{option ? '本机已登录' : c.reason}</span>
            </label>
          );
        })}
      </div>
      {value && current && (
        <div className="local-config">
          <label>
            模型
            <select
              aria-label="本机模型"
              disabled={locked}
              value={modelOf(value)}
              onChange={(e) => {
                const choices = current.options.filter((o) => modelOf(o) === e.target.value);
                const next =
                  choices.find((o) => o.effort === value.effort) ??
                  choices.find((o) => o.effort === 'low') ??
                  choices[0];
                if (next) select(next);
              }}
            >
              {[...new Set(current.options.map(modelOf))].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            思考强度
            <select
              aria-label="思考强度"
              disabled={locked}
              value={value.effort}
              onChange={(e) => {
                const next = current.options.find(
                  (o) => modelOf(o) === modelOf(value) && o.effort === e.target.value,
                );
                if (next) select(next);
              }}
            >
              {current.options
                .filter((o) => modelOf(o) === modelOf(value))
                .map((o) => (
                  <option key={o.effort} value={o.effort}>
                    {labels[o.effort]}
                  </option>
                ))}
            </select>
          </label>
          <p className="local-note">局内与复盘使用本机账号额度，每个 AI 席位独立对话。</p>
        </div>
      )}
    </>
  );
}
