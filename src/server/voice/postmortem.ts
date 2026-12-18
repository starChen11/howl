import type { SeatId } from '@shared/domain';
import type { ReplaySnapshot } from '@shared/replay';

import { voiceDirection } from './direction';
import { voiceProfileForPersona } from './profiles';
import type { TtsProvider, TtsRequest } from './tts';
import { SEED_TTS_MAPPED_VOICE_IDS } from './volc-tts';
import { voiceIdForSeatInGame, type VoicePack } from './voice-pack';

export type PostmortemVoiceResult =
  { ok: true; request: TtsRequest } | { ok: false; message: string };

export interface PostmortemVoiceInput {
  snapshot: ReplaySnapshot;
  gameId: string;
  recordPlayerSeat: number;
  seat: number;
  text: string;
  voicePack: VoicePack | null;
  provider: TtsProvider | null;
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
    return { ok: false, message: '赛后语音只能使用本局 AI 席位' };
  }
  if (speaker.personaId === null || speaker.personaId === undefined) {
    return { ok: false, message: '该席位没有音色档案' };
  }
  if (snapshot.seats.length !== 9) {
    return { ok: false, message: '赛后快照的座位不完整' };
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
      input.provider === 'volc' ? SEED_TTS_MAPPED_VOICE_IDS : undefined,
    );
    if (selected === undefined) {
      return { ok: false, message: '该席位没有音色档案' };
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
