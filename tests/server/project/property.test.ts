import { expect, it } from 'vitest';

import { ROLES, SEAT_IDS, type GameState, type Seat } from '@shared/domain';
import type { PendingDecision } from '@shared/project';
import { currentSpeaker } from '@engine/phases/day';
import { pendingSignups } from '@engine/phases/sheriff';
import { step } from '@engine/step';
import { project } from '@server/project';
import { nightTrace, roleSeat, type NightRun } from '../../fixtures/night';
import { sheriffSignupTrace, skipSheriffElection } from '../../fixtures/sheriff';
import { lobbyState, startActionOf } from '../../fixtures/states';

/** 按种子轮换可达截面。每个样本从开局开始，保留出局前的私密历史。 */
function sample(seed: number): NightRun {
  const lobby = lobbyState({ seed });
  switch (seed % 4) {
    case 0: {
      const start = step(lobby, startActionOf(lobby));
      if (seed % 8 === 0) return start;
      const chat = step(start.state, {
        type: 'WOLF_CHAT',
        seat: roleSeat(start.state, 'wolf'),
        text: '先聊聊。',
        ts: 1001,
      });
      return { state: chat.state, events: [...start.events, ...chat.events] };
    }
    case 1:
      return nightTrace(seed);
    case 2:
      return sheriffSignupTrace({ seed });
  }
  // 狼不能刀狼。轮换四种好人作刀口，另由自曝产生已出局狼。
  const targets = ['villager', 'seer', 'witch', 'hunter'] as const;
  const target = targets[Math.floor(seed / 4) % targets.length];
  if (target === undefined) throw new Error('缺少首夜刀口');
  const killTarget = roleSeat(lobby, target);
  const signup = sheriffSignupTrace({ seed, killTarget });
  const day = skipSheriffElection(signup.state);
  const events = [...signup.events, ...day.events];
  let state = day.state;
  if (state.phase === 'NIGHT_HUNTER_SHOOT') {
    const shot = step(state, { type: 'HUNTER_SHOOT', seat: killTarget, ts: 300 });
    events.push(...shot.events);
    state = shot.state;
  }
  if (seed % 5 === 0) {
    const expose = step(state, { type: 'SELF_EXPOSE', seat: roleSeat(state, 'wolf'), ts: 301 });
    events.push(...expose.events);
    state = expose.state;
  }
  return { state, events };
}

function pendingFor(state: GameState, self: Seat): PendingDecision {
  if (!self.alive) return null;
  switch (state.phase) {
    case 'NIGHT_WOLF_CHAT':
      return self.role === 'wolf' ? 'chat' : null;
    case 'NIGHT_WOLVES':
      return self.role === 'wolf' ? 'wolf-vote' : null;
    case 'DAY_SHERIFF_SIGNUP':
      return pendingSignups(state)[0] === self.seat ? 'sheriff-signup' : null;
    case 'DAY_SPEECH':
      return currentSpeaker(state) === self.seat ? 'speak' : null;
    default:
      throw new Error(`未预期的阶段 ${state.phase}`);
  }
}

it('AC-2 · 1000 个固定种子合法局面 × 9 席，角色字段只出现于本人，禁止泄漏发牌表', () => {
  let checked = 0;
  const phases = new Set<string>();
  const alive = new Set<string>();
  const dead = new Set<string>();
  const pendingKinds = new Set<PendingDecision>();
  const chatSeen = new Set<boolean>();
  const checksSeen = new Set<boolean>();
  for (let seed = 1; seed <= 1000; seed++) {
    const { state, events } = sample(seed);
    phases.add(state.phase);
    if (events.some((event) => event.type === 'REJECTED')) {
      throw new Error(`样本包含被拒动作，seed=${seed}`);
    }
    const chats = events.filter((event) => event.type === 'WOLF_CHAT_POSTED');
    const checks = events.filter((event) => event.type === 'SEER_CHECKED');
    if (chats.length === 0 || chats.some((event) => event.payload.text.length > 0)) {
      chatSeen.add(chats.length > 0);
    }
    checksSeen.add(checks.length > 0);
    for (const observer of SEAT_IDS) {
      const real = state.seats.find((seat) => seat.seat === observer);
      if (real === undefined) throw new Error(`缺少席位 ${observer}`);
      (real.alive ? alive : dead).add(real.role);
      const pending = pendingFor(state, real);
      pendingKinds.add(pending);
      const ctx = project({ state, events, observer, pending });
      const data = JSON.stringify(ctx);
      if (
        ctx.self.role !== real.role ||
        ctx.self.alive !== real.alive ||
        ctx.pending !== pending ||
        data.match(/"role":/g)?.length !== 1 ||
        data.includes('"roles":') ||
        data.includes('"GAME_STARTED"')
      ) {
        throw new Error(`角色视野异常，seed=${seed} observer=${observer} phase=${state.phase}`);
      }
      const knownChats = ctx.privateEvents.filter((event) => event.type === 'WOLF_CHAT_POSTED');
      const knownChecks = ctx.privateEvents.filter((event) => event.type === 'SEER_CHECKED');
      if (
        knownChats.length !== (real.role === 'wolf' ? chats.length : 0) ||
        knownChecks.length !== (real.role === 'seer' ? checks.length : 0) ||
        ctx.knowledge.checks.length !== knownChecks.length ||
        ctx.publicEvents.some(
          (event) => event.type === 'WOLF_CHAT_POSTED' || event.type === 'SEER_CHECKED',
        )
      ) {
        throw new Error(`私密历史异常，seed=${seed} observer=${observer} phase=${state.phase}`);
      }
      checked++;
    }
  }
  expect(checked).toBe(9000);
  expect(phases).toEqual(
    new Set(['NIGHT_WOLF_CHAT', 'NIGHT_WOLVES', 'DAY_SHERIFF_SIGNUP', 'DAY_SPEECH']),
  );
  expect(alive).toEqual(new Set(ROLES));
  expect(dead).toEqual(new Set(ROLES));
  expect(chatSeen).toEqual(new Set([true, false]));
  expect(checksSeen).toEqual(new Set([true, false]));
  expect(pendingKinds).toEqual(new Set([null, 'chat', 'wolf-vote', 'sheriff-signup', 'speak']));
});
