import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';

import { voiceDirection } from './direction';
import { voiceProfileForPersona } from './profiles';
import type { TtsRequest } from './tts';
import { voiceIdForSeatInGame, type VoicePack, type VoicePackId } from './voice-pack';

export type PostmortemVoiceResult =
  { ok: true; request: TtsRequest } | { ok: false; status: 400 | 503; message: string };

export interface PostmortemVoiceInput {
  snapshot: ReplaySnapshot;
  gameId: string;
  recordPlayerSeat: number;
  seat: number;
  text: string;
  voicePack: VoicePack | null;
  /**
   * 云端声线逻辑池（调用方用 `volcTtsVoicePool(env)` 解析）；不传走本地 20 条包。
   * `null` 表示云端声线配置不合法：不出声线，调用方按 503 回退浏览器语音。
   */
  voicePool?: readonly VoicePackId[] | null;
}

/**
 * RFC-031：赛后拷问的 AI 问话 / 回答 → TTS 请求。
 *
 * 终局后 `record.events` 可能已被释放，所以只从 `record.snapshot` 的座位视图
 * 复用对局内同一条 `voiceAssignmentsForGame` 映射：`snapshot.playerSeat` 缺失时
 * 回退到 `record.playerSeat`。只接受本局 AI 席位；席位声线不从客户端读取。
 */
export function postmortemVoiceRequest(input: PostmortemVoiceInput): PostmortemVoiceResult {
  const { snapshot } = input;
  const playerSeat = snapshot.playerSeat ?? input.recordPlayerSeat;
  const speaker = snapshot.seats.find((candidate) => candidate.seat === input.seat);
  if (speaker === undefined || speaker.seat === playerSeat) {
    return { ok: false, status: 400, message: '赛后语音只能使用本局 AI 席位' };
  }
  if (speaker.personaId === null || speaker.personaId === undefined) {
    return { ok: false, status: 400, message: '该席位没有音色档案' };
  }
  if (snapshot.seats.length !== 9) {
    return { ok: false, status: 400, message: '赛后快照的座位不完整' };
  }
  if (input.voicePool === null) {
    return { ok: false, status: 503, message: '云端声线配置缺失或格式错误' };
  }

  let voiceId: string;
  if (input.voicePack === null) {
    // 启动降级时与对局内 voiceSynthesisRequest 的 voice-<persona> 分支一致。
    voiceId = voiceProfileForPersona(speaker.personaId).id;
  } else {
    const seatView = {
      gameId: input.gameId,
      seats: snapshot.seats.map((seat) => ({
        seat: seat.seat as SeatId,
        isPlayer: seat.seat === playerSeat,
      })),
    };
    const selected = voiceIdForSeatInGame(
      input.voicePack,
      seatView,
      input.seat,
      input.voicePool ?? undefined,
    );
    if (selected === undefined) {
      return { ok: false, status: 400, message: '该席位没有音色档案' };
    }
    voiceId = selected;
  }

  return {
    ok: true,
    request: {
      text: input.text,
      voiceId,
      instruction: voiceDirection({ personaId: speaker.personaId, phase: 'POSTMORTEM' }),
    },
  };
}
