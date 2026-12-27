import { isSpeechEvent, type LastWordsPayload } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { formatHalfVotes, tallyCountedVotes, type CountedVote } from '@shared/votes';

import { dateText, eventDate, type EventDate } from '../event-date';
import { directionLabel, sheriffFailureReasonLabel } from '../game-state';
import { isPublicPanelEvent, voteSpeechAnchor } from '../speech-anchor';
import { isSameGameEvent, resolvedSpeechSource } from '../voice-source';

/**
 * 公开事件面板（RFC-013 §2.1 / RFC-022 §7）。
 *
 * 只显示**已经公开的事实**：死亡播报、放逐结果、票型，以及警长竞选 / 投票 / 移交。
 * 角色与夜间细节一律不进来——面板不是第二份真相。
 *
 * 每条还带 `anchor`：发言流里最近一条「此前已发生」的发言 `seq`。事件与发言是两套
 * 不同的 `seq`，直接用自己的 `seq` 去高亮永远匹配不到（评审 C-134）。
 * 竞选发言（`SHERIFF_SPEECH`）也是发言流里的条目，所以同样可以作为锚点。
 */

export interface PanelEntry {
  seq: number;
  day: number | null;
  night?: boolean;
  kind: 'death' | 'banish' | 'vote' | 'sheriff' | 'last-words';
  text: string;
  /** 遗言在舞台播报期间只读摘要，点按仍然可定位。 */
  stageSummary?: string;
  /** 发言流里可以定位到的 `seq`；没有对应发言时为 `null`。 */
  anchor: number | null;
}

/** 一张原始票的文案。 */
function ballotText(vote: { seat: number; target: number | 'abstain' }, weight?: number): string {
  const weightText =
    weight === undefined || weight === 2 ? '' : `（${formatHalfVotes(weight)} 票）`;
  return vote.target === 'abstain'
    ? `${vote.seat} 号弃权${weightText}`
    : `${vote.seat} 号投 ${vote.target} 号${weightText}`;
}

/** 公开 `PLAYER_DIED` 只展示已公开的放逐、枪杀与自曝，绝不展开夜间死因。 */
function playerDiedEntry(
  event: ProjectedContext['publicEvents'][number],
  date: EventDate,
  anchor: number | null,
): PanelEntry | null {
  const { seat, cause } = event.payload as { seat: number; cause: string };
  if (cause === 'lynch') {
    return { seq: event.seq, ...date, kind: 'banish', text: `${seat} 号被放逐`, anchor };
  }
  if (cause === 'shoot') {
    return { seq: event.seq, ...date, kind: 'death', text: `${seat} 号被开枪带走`, anchor };
  }
  if (cause === 'self-expose') {
    return { seq: event.seq, ...date, kind: 'death', text: `${seat} 号自曝出局`, anchor };
  }
  return null;
}

export function buildPanelEntries(ctx: ProjectedContext, gameId?: string): PanelEntry[] {
  const entries: PanelEntry[] = [];
  let date: EventDate = { day: null };
  const publicEvents = ctx.publicEvents.filter(
    (event) => isPublicPanelEvent(event) && isSameGameEvent(event, gameId),
  );

  // 先收齐天亮合报与公开死亡的席位，确保同一出局只记一次且以权威公告为准（C-446）。
  const announcedDeaths = new Set<number>();
  let hasGameEnded = ctx.phase === 'FINISHED';
  for (const event of publicEvents) {
    if (event.type === 'GAME_ENDED') {
      hasGameEnded = true;
      continue;
    }
    if (event.type === 'DAY_STARTED') {
      const payload = event.payload as { diedLastNight?: number[] };
      for (const seat of payload.diedLastNight ?? []) announcedDeaths.add(seat);
      continue;
    }
    if (event.type === 'PLAYER_DIED') {
      const payload = event.payload as { seat: number; cause: string };
      if (
        payload.cause === 'lynch' ||
        payload.cause === 'shoot' ||
        payload.cause === 'self-expose'
      ) {
        announcedDeaths.add(payload.seat);
      }
    }
  }

  // 公开事件按 seq 排序。早于首段发言的公告仍可定位后文，唱票只用此前原话。
  const first = publicEvents.find(isSpeechEvent)?.seq ?? null;
  let previous: number | null = null;
  let exposed = false;
  for (const event of publicEvents) {
    date = eventDate(date, event);
    if (event.type === 'DAY_STARTED' || date.night) exposed = false;
    if (isSpeechEvent(event)) previous = event.seq;
    const anchor = previous ?? first;
    if (event.type === 'DAY_STARTED') {
      const payload = event.payload as { day: number; diedLastNight: number[] };
      // 夜间死亡在「天亮」时公布——这才是玩家看到的死亡播报（C-135）。
      for (const seat of payload.diedLastNight) {
        entries.push({
          seq: event.seq,
          ...date,
          kind: 'death',
          text: `${seat} 号出局`,
          anchor,
        });
      }
      continue;
    }

    if (event.type === 'PLAYER_DIED') {
      // 夜间死亡已经由「天亮」那条播报过了；这里只补已公开的放逐、枪杀与自曝。
      const entry = playerDiedEntry(event, date, anchor);
      if (entry !== null) entries.push(entry);
      continue;
    }

    if (event.type === 'HUNTER_SHOOT') {
      const payload = event.payload as { target: number | null };
      // 普通自曝取消投票，公开记录里可能没有入夜公告。竞选自曝后仍会先公布天亮。
      const shotDate = exposed && date.day !== null ? { day: date.day + 1, night: true } : date;
      // 首夜遗言后开枪或夜间开枪直接终局时，PLAYER_DIED 仅服务端可见；
      // 仅在有明确目标、未提前公布且未被天亮合报/公开死亡覆盖时按原序号补齐（C-446）。
      if (
        typeof payload.target === 'number' &&
        (shotDate.night === false || hasGameEnded) &&
        !announcedDeaths.has(payload.target)
      ) {
        announcedDeaths.add(payload.target);
        entries.push({
          seq: event.seq,
          ...shotDate,
          kind: 'death',
          text: `${payload.target} 号被开枪带走`,
          anchor,
        });
      }
      continue;
    }

    if (event.type === 'SELF_EXPOSE') {
      exposed = date.night === false;
      const payload = event.payload as { seat: number };
      if (typeof payload.seat === 'number' && !announcedDeaths.has(payload.seat)) {
        announcedDeaths.add(payload.seat);
        entries.push({
          seq: event.seq,
          ...date,
          kind: 'death',
          text: `${payload.seat} 号自曝出局`,
          anchor,
        });
      }
      continue;
    }

    /* ---- RFC-024 · 遗言 ---- */
    if (event.type === 'LAST_WORDS_STARTED') {
      const payload = event.payload as { seats: number[]; mode: 'first-night' | 'exile' };
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'last-words',
        text: `${payload.mode === 'first-night' ? '首夜' : '白天'}遗言：${payload.seats.map((seat) => `${seat} 号`).join('、')}`,
        anchor,
      });
      continue;
    }

    if (event.type === 'LAST_WORDS') {
      const { seat, text } = event.payload as LastWordsPayload;
      const speechSource = resolvedSpeechSource(event, publicEvents, gameId);
      const authored = speechSource === undefined || speechSource === 'speaker';
      const prefix =
        speechSource === 'system'
          ? `系统代发（${seat} 号遗言轮次）`
          : speechSource === 'uncertain'
            ? `来源存疑（${seat} 号遗言轮次）`
            : `${seat} 号遗言`;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'last-words',
        text: `${prefix}：${text}`,
        ...(authored ? { stageSummary: `${seat} 号遗言（正在播报）` } : {}),
        anchor: event.seq,
      });
      continue;
    }

    if (event.type === 'LAST_WORDS_SKIPPED') {
      const payload = event.payload as { seat: number };
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'last-words',
        text: `${payload.seat} 号放弃遗言`,
        anchor,
      });
      continue;
    }

    if (event.type === 'VOTE_REVEALED') {
      const payload = event.payload as {
        votes: { seat: number; target: number | 'abstain' }[];
        countedVotes?: CountedVote[];
      };
      const weights = new Map<number, number>();
      for (const counted of payload.countedVotes ?? [])
        weights.set(counted.seat, counted.halfVotes);

      const parts = payload.votes.map((vote) => ballotText(vote, weights.get(vote.seat)));
      let text = parts.join('，');
      if (payload.countedVotes !== undefined) {
        const totals = tallyCountedVotes(payload.countedVotes)
          .map(
            (entry) =>
              `${entry.target} 号 ${formatHalfVotes(entry.halfVotes)} 票（原始 ${entry.votes} 票）`,
          )
          .join('，');
        if (totals !== '') text = `${text}｜合计：${totals}`;
      }
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'vote',
        text,
        anchor: voteSpeechAnchor(publicEvents, event.seq, gameId),
      });
      continue;
    }

    /* ---- RFC-022 · 警长竞选与警徽 ---- */
    if (event.type === 'SHERIFF_CANDIDATES') {
      const candidates = (event.payload as { candidates: number[] }).candidates;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text:
          candidates.length === 0
            ? '无人上警'
            : `上警：${candidates.map((seat) => `${seat} 号`).join('、')}`,
        anchor,
      });
      continue;
    }

    if (event.type === 'SHERIFF_WITHDRAWN') {
      const payload = event.payload as { seat: number; withdraw: boolean };
      if (!payload.withdraw) continue;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `${payload.seat} 号退水`,
        anchor,
      });
      continue;
    }

    if (event.type === 'SHERIFF_VOTE_REVEALED') {
      const payload = event.payload as {
        votes: { seat: number; target: number | 'abstain' }[];
        round: 'initial' | 'runoff';
        tied?: number[];
      };
      const round = payload.round === 'runoff' ? '重投' : '首轮';
      const parts = payload.votes.map((vote) => ballotText(vote));
      const tied =
        payload.tied === undefined || payload.tied.length === 0
          ? ''
          : `｜平票：${payload.tied.map((seat) => `${seat} 号`).join('、')}`;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `警长投票（${round}）：${parts.join('，')}${tied}`,
        anchor: voteSpeechAnchor(publicEvents, event.seq, gameId),
      });
      continue;
    }

    if (event.type === 'SHERIFF_ELECTED') {
      const seat = (event.payload as { seat: number }).seat;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `${seat} 号当选警长`,
        anchor,
      });
      continue;
    }

    if (event.type === 'SHERIFF_ELECTION_FAILED') {
      const reason = (event.payload as { reason: string }).reason;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `本局无警长（${sheriffFailureReasonLabel(reason)}）`,
        anchor,
      });
      continue;
    }

    if (event.type === 'BADGE_TRANSFERRED') {
      const payload = event.payload as { from: number; to: number };
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `${payload.from} 号把警徽交给 ${payload.to} 号`,
        anchor,
      });
      continue;
    }

    if (event.type === 'BADGE_DESTROYED') {
      const seat = (event.payload as { seat: number }).seat;
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `${seat} 号撕掉警徽`,
        anchor,
      });
      continue;
    }

    if (event.type === 'SHERIFF_ORDER_CHOSEN') {
      const payload = event.payload as {
        startSeat: number;
        direction: 'clockwise' | 'counterclockwise';
      };
      entries.push({
        seq: event.seq,
        ...date,
        kind: 'sheriff',
        text: `警长决定从 ${payload.startSeat} 号开始（${directionLabel(payload.direction)}）`,
        anchor,
      });
    }
  }

  return entries;
}

export function EventPanel({
  entries,
  stageSeq,
  onJump,
}: {
  entries: PanelEntry[];
  stageSeq?: number | undefined;
  onJump?: (seq: number) => void;
}) {
  return (
    <section className="panel" aria-label="公开事件">
      <h2>公开事件</h2>
      <ol className="panel__list">
        {entries.map((entry) => {
          const text = entry.seq === stageSeq ? (entry.stageSummary ?? entry.text) : entry.text;
          return (
            <li key={`${entry.seq}-${entry.kind}-${entry.text}`} className="panel__item">
              <button
                type="button"
                className="panel__jump"
                onClick={() => {
                  if (entry.anchor !== null) onJump?.(entry.anchor);
                }}
                disabled={entry.anchor === null}
                aria-label={
                  entry.anchor === null
                    ? `${dateText(entry)}，${text}，没有可回查的公开发言`
                    : `${dateText(entry)}，${text}，跳到发言`
                }
              >
                {dateText(entry)} · #{entry.seq}
              </button>
              <span className="panel__text">
                {text}
                {entry.anchor === null ? ' · 没有可回查的公开发言' : ''}
              </span>
            </li>
          );
        })}
        {entries.length === 0 ? <li className="panel__empty">还没有公开事件。</li> : null}
      </ol>
    </section>
  );
}
