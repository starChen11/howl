import { describe, expect, it } from 'vitest';

import { voiceSynthesisRequest } from '@server/voice/request';
import { isVisibleTo } from '@shared/visibility';
import type { EventEnvelope } from '@shared/events';
import { FIXTURE_ROLES, stateWithRoles } from '../fixtures/states';

function event(type: string, visibleTo: string, payload: unknown): EventEnvelope {
  return { gameId: 'g', seq: 1, ts: 1, type, visibleTo, payload } as EventEnvelope;
}

describe('RFC-025 · 语音可见性', () => {
  it('存活狼可以听同伴的夜聊，观战后不再生成夜聊配音', () => {
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
    const events = [event('WOLF_CHAT_POSTED', 'wolves', { seat: 2, text: '今晚刀他' })];
    const request = () => voiceSynthesisRequest({ playerSeat: 1, events }, state, 1);
    expect(request()).toMatchObject({
      ok: true,
      request: { seat: 2, instruction: expect.stringContaining('夜聊') },
    });
    state.seats = state.seats.map((seat) => (seat.seat === 1 ? { ...seat, alive: false } : seat));
    expect(request()).toMatchObject({ ok: false, status: 403 });
  });

  it('狼聊事件只对狼可见，不会进入全村玩家的语音请求', () => {
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
    const wolfChat = event('WOLF_CHAT_POSTED', 'wolves', {
      seat: 1,
      text: '今晚刀 5 号',
      round: 'night-chat',
    });
    expect(isVisibleTo(wolfChat, 1, state)).toBe(true);
    expect(isVisibleTo(wolfChat, 4, state)).toBe(false);
    expect(voiceSynthesisRequest({ playerSeat: 4, events: [wolfChat] }, state, 1)).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('预言家私有信息不会进入其他玩家的语音请求', () => {
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
    const seerEvent = event('SEER_CHECKED', 'seer', { target: 1, result: 'wolf' });
    expect(isVisibleTo(seerEvent, 4, state)).toBe(true);
    expect(isVisibleTo(seerEvent, 5, state)).toBe(false);
  });

  it('女巫的用药信息只对女巫可见', () => {
    const state = stateWithRoles(FIXTURE_ROLES, 'slaughter-side');
    const witchEvent = event('WITCH_POTION_USED', 'witch', { potion: 'heal', target: 3 });
    expect(isVisibleTo(witchEvent, 5, state)).toBe(true);
    expect(isVisibleTo(witchEvent, 4, state)).toBe(false);
  });
});
