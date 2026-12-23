import type { GameState } from '@shared/domain';
import type { EventEnvelope, VoteRevealedPayload } from '@shared/events';
import { causeLabel, conditionLabel, phaseLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';
import { formatHalfVotes, tallyCountedVotes } from '@shared/votes';
import { SPEECH_EXITS, type TimelineEntry } from '@shared/replay';
import { replayCalendar } from './calendar';
import { replayEvidence, verifiedWeights } from './evidence';

function degradedAction(phase: unknown, replaced: boolean) {
  if (replaced) return '发言';
  if (typeof phase !== 'string') return '操作';
  if (Object.hasOwn(SPEECH_EXITS, phase) || phase === 'NIGHT_WOLF_CHAT') return '发言';
  if (phase.endsWith('_VOTE') || phase.endsWith('_RUNOFF')) return '投票';
  return '操作';
}

/** 时间线：按 seq 升序，每条一句话说清「谁做了什么」。 */
export function buildTimeline(
  _state: GameState,
  events: readonly EventEnvelope[],
  playerSeat?: number,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const calendar = replayCalendar();

  for (const event of events) {
    const { day, phase } = calendar(event);
    const payload = event.payload as Record<string, unknown>;

    switch (event.type) {
      case 'GAME_STARTED':
        entries.push({ seq: event.seq, day: 0, phase: '开局', text: '身份分配完成' });
        break;
      case 'PHASE_CHANGED': {
        const to = String(payload['to']);
        entries.push({ seq: event.seq, day, phase, text: `进入${phaseLabel(to)}` });
        break;
      }
      case 'DAY_STARTED': {
        const died = payload['diedLastNight'] as number[];
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            died.length === 0 ? `第 ${day} 天，平安夜` : `第 ${day} 天，${died.join('、')} 号出局`,
        });
        break;
      }
      case 'WOLF_VOTE_CAST': {
        const target = payload['target'];
        const confirmed = payload['confirmed'];
        // RUL-15：confirmed:false 是试探票、true 是确认票；两者必须在复盘可区分。
        const confirmedText = confirmed === false ? '·未确认' : confirmed === true ? '·已确认' : '';
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            target === 'abstain'
              ? `${String(payload['seat'])} 号弃权（狼队）${confirmedText}`
              : `${String(payload['seat'])} 号投 ${String(target)} 号（狼队）${confirmedText}`,
        });
        break;
      }
      case 'WOLF_VOTE_CONFIRMED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号确认狼队投票`,
        });
        break;
      case 'WOLF_VOTE_REVEALED': {
        const votes = payload['votes'] as { seat: number; target: number | 'abstain' }[];
        const tally = votes
          .map((vote) => `${vote.seat}→${vote.target === 'abstain' ? '弃权' : vote.target}`)
          .join('、');
        const tied = payload['tied'] as number[] | undefined;
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            tied === undefined
              ? `狼队票型：${tally}`
              : `狼队票型：${tally}；平票（${tied.join('、')}）→ 重投`,
        });
        break;
      }
      case 'WOLF_CHAT_POSTED':
        // 夜聊发生在第一个 PHASE_CHANGED 之前时也要记成第 1 天
        entries.push({ seq: event.seq, day, phase, text: `${String(payload['seat'])} 号夜聊` });
        break;
      case 'WOLF_READY_MARKED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号准备完成`,
        });
        break;
      case 'WOLF_KILL_CHOSEN':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `狼队袭击 ${String(payload['target'])} 号`,
        });
        break;
      case 'SEER_CHECKED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `查验 ${String(payload['target'])} 号：${payload['result'] === 'wolf' ? ROLE_LABELS.wolf : '好人'}`,
        });
        break;
      case 'WITCH_POTION_USED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${payload['potion'] === 'heal' ? '解药' : '毒药'} → ${String(payload['target'])} 号`,
        });
        break;
      case 'PLAYER_DIED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号出局（${causeLabel(String(payload['cause']))}）`,
        });
        break;
      case 'HUNTER_SHOOT':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            payload['target'] === null
              ? ROLE_LABELS.hunter + '没有开枪'
              : `${ROLE_LABELS.hunter}带走 ${String(payload['target'])} 号`,
        });
        break;
      case 'SPEECH':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号发言：${String(payload['text'])}`,
        });
        break;
      case 'SPEECH_SKIPPED':
        entries.push({ seq: event.seq, day, phase, text: `${String(payload['seat'])} 号弃权发言` });
        break;
      case 'VOTE_REVEALED': {
        const votes = payload['votes'] as { seat: number; target: number | 'abstain' }[];
        const counted = verifiedWeights(event.payload as VoteRevealedPayload);
        const sheriffSeat = payload['sheriffSeat'] as number | null | undefined;
        const parts = votes.map((vote) => {
          const base =
            vote.target === 'abstain'
              ? `${vote.seat} 号弃权`
              : `${vote.seat} 号投 ${vote.target} 号`;
          const weight = counted?.find((item) => item.seat === vote.seat)?.halfVotes;
          return weight === undefined ? base : `${base}（${formatHalfVotes(weight)} 票）`;
        });
        if (counted === undefined) {
          entries.push({ seq: event.seq, day, phase, text: parts.join('，') });
          break;
        }
        // RFC-022 §13.4：复盘全部读折算票；原始票仍逐票保留供审计。
        const totals = tallyCountedVotes(counted)
          .map(
            (entry) =>
              `${entry.target} 号 ${formatHalfVotes(entry.halfVotes)} 票（原始 ${entry.votes} 票）`,
          )
          .join('，');
        const sheriffText =
          sheriffSeat === null || sheriffSeat === undefined
            ? '当时无警长'
            : `警长 ${sheriffSeat} 号`;
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${parts.join('，')}｜折算票（${sheriffText}）：${totals}`,
        });
        break;
      }
      case 'SELF_EXPOSE':
        entries.push({ seq: event.seq, day, phase, text: `${String(payload['seat'])} 号自曝` });
        break;

      /* ---- RFC-024 · 首夜与放逐遗言 ---- */
      case 'LAST_WORDS_STARTED': {
        const seats = payload['seats'] as number[];
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${payload['mode'] === 'first-night' ? '首夜' : '放逐'}遗言开始：${seats.join('、')} 号按座位顺序发言`,
        });
        break;
      }
      case 'LAST_WORDS':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号遗言：${String(payload['text'])}`,
        });
        break;
      case 'LAST_WORDS_SKIPPED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号放弃遗言`,
        });
        break;

      /* ---- RFC-022 · 警长竞选 / 警徽（全部写入复盘，不丢数据） ---- */
      case 'SHERIFF_ELECTION_STARTED':
        entries.push({ seq: event.seq, day, phase, text: '警长竞选开始' });
        break;
      case 'SHERIFF_SIGNUP':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号${payload['run'] === true ? '上警' : '选择不上警'}`,
        });
        break;
      case 'SHERIFF_CANDIDATES': {
        const candidates = payload['candidates'] as number[];
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            candidates.length === 0
              ? '没有人上警，本局无警长'
              : `警上候选人：${candidates.join('、')} 号`,
        });
        break;
      }
      case 'SHERIFF_SPEECH':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号竞选发言：${String(payload['text'])}`,
        });
        break;
      case 'SHERIFF_SPEECH_SKIPPED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号跳过竞选发言`,
        });
        break;
      case 'SHERIFF_WITHDRAWN':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号${payload['withdraw'] === true ? '退水' : '留在警上'}`,
        });
        break;
      case 'SHERIFF_VOTE_CAST':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            payload['target'] === 'abstain'
              ? `${String(payload['seat'])} 号在警长投票中弃权`
              : `${String(payload['seat'])} 号投 ${String(payload['target'])} 号（警长票）`,
        });
        break;
      case 'SHERIFF_VOTE_REVEALED': {
        const votes = payload['votes'] as { seat: number; target: number | 'abstain' }[];
        const tally = votes
          .map((vote) => `${vote.seat}→${vote.target === 'abstain' ? '弃权' : vote.target}`)
          .join('、');
        const tied = payload['tied'] as number[] | undefined;
        entries.push({
          seq: event.seq,
          day,
          phase,
          text:
            tied === undefined
              ? `警长票型：${tally}`
              : `警长票型：${tally}；平票（${tied.join('、')}）`,
        });
        break;
      }
      case 'SHERIFF_ELECTED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号当选警长（放逐票 1.5 票）`,
        });
        break;
      case 'SHERIFF_ELECTION_FAILED': {
        const reason = String(payload['reason']);
        const label =
          reason === 'self-exposed'
            ? '竞选期间自曝，警徽被吞'
            : reason === 'double-tie'
              ? '重投再次平票'
              : reason === 'no-valid-votes'
                ? '没有有效票'
                : reason === 'all-withdrawn'
                  ? '候选人全部退水'
                  : reason === 'no-voters'
                    ? '没有警下投票人'
                    : '无人上警';
        entries.push({ seq: event.seq, day, phase, text: `警长竞选失败：${label}，本局无警长` });
        break;
      }
      case 'BADGE_TRANSFERRED': {
        const { from, to } = payload as { from: number; to: number };
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${from} 号把警徽移交给 ${to} 号`,
        });
        break;
      }
      case 'BADGE_DESTROYED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `${String(payload['seat'])} 号撕毁警徽`,
        });
        break;
      case 'SHERIFF_ORDER_CHOSEN':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `警长选择从 ${String(payload['startSeat'])} 号开始，${
            payload['direction'] === 'clockwise' ? '顺时针' : '逆时针'
          }发言`,
        });
        break;
      case 'DEGRADED': {
        const fallbackText = payload['fallbackText'];
        const replaced = typeof fallbackText === 'string' && fallbackText !== '';
        const action = degradedAction(payload['phase'], replaced);
        entries.push({
          seq: event.seq,
          day,
          phase,
          // 只有真的写了短句才说「已用短句替代」；票 / 行动类的降级是合法默认动作。
          text: `${String(payload['seat'])} 号${action}降级：模型超时或调用失败，${
            replaced
              ? `系统已用短句替代（替代发言：${fallbackText}）`
              : '系统已按该阶段合法默认动作补齐'
          }`,
        });
        break;
      }
      case 'GAME_ENDED':
        entries.push({
          seq: event.seq,
          day,
          phase,
          text: `对局结束：${conditionLabel(String(payload['condition']))}`,
        });
        break;
      default:
        break;
    }
  }

  const evidence = replayEvidence(events, playerSeat);
  for (const entry of entries) {
    const proof = evidence[entry.seq];
    if (proof) entry.evidence = proof;
  }
  return entries;
}
