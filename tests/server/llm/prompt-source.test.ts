import { describe, expect, it } from 'vitest';
import type { Action } from '@shared/actions';
import type { SeatId } from '@shared/domain';
import type { GameEvent } from '@shared/events';
import { wrapPublicUtterance } from '@shared/injection';
import type { PendingDecision, ProjectedContext } from '@shared/project';
import { applyEvent } from '@engine/apply';
import { currentSpeaker, speechOrder } from '@engine/phases/day';
import { pendingVoters } from '@engine/phases/vote';
import { step } from '@engine/step';
import { buildApp } from '@server/app';
import { decide } from '@server/llm/client';
import { DEFAULT_LLM_CONFIG } from '@server/llm/config';
import { buildUserMessage } from '@server/llm/prompts/base';
import { project } from '@server/project';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { roleSeat } from '../../fixtures/night';
import { sheriffSignupTrace, signupSeats } from '../../fixtures/sheriff';
import { advanceToDaySpeech } from '../../helpers/day';

/** 实际走到 SDK 的请求边界，用本地响应截获整份消息，含系统提示和个人历史。 */
async function sentPrompt(ctx: ProjectedContext): Promise<string> {
  const messages: string[] = [];
  const fetchImpl: typeof fetch = async (_request, init) => {
    const request = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    messages.push(...request.messages.map((message) => message.content));
    const content = JSON.stringify({ action: 'skip', reason: '回归样本' });
    return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content } }] });
  };
  await decide(
    { config: { ...DEFAULT_LLM_CONFIG, apiKey: 'test-key', maxRetries: 0 }, fetchImpl },
    { gameId: 'prompt-source', seq: 1, mode: 'slaughter-side', ctx, personaId: ctx.self.personaId },
  );
  expect(messages).toHaveLength(2);
  return messages.join('\n');
}

describe('C-442 · 从玩家提交到下一席模型请求沿用同一 Unicode 上限', () => {
  it.each([
    [300, '', 200],
    [298, '😀', 200],
    [299, '😀', 200],
    [300, '😀', 400],
  ] as const)('%i 个汉字加 %s 返回 %i', async (count, emoji, expected) => {
    const text = '字'.repeat(count) + emoji;
    const store = new InMemoryMetaStore();
    const app = buildApp({ store });
    try {
      const registry = new GameRegistry(store);
      const session = await registry.createSession();
      const created = await registry.createGame(session, {
        seed: 15,
        mode: 'slaughter-side',
        playerSeat: 2,
      });
      let record = await advanceToDaySpeech(registry, session, created);
      for (const seat of speechOrder(registry.stateOf(record))) {
        if (seat === 2) break;
        const skipped = await registry.submit(
          session,
          record,
          { type: 'SPEECH_SKIP', ts: Date.now(), seat },
          record.events.length,
        );
        if (!skipped.ok) throw new Error('未能推进到 2 号');
        record = skipped.record;
      }
      expect(currentSpeaker(registry.stateOf(record))).toBe(2);
      const result = await app.inject({
        method: 'POST',
        url: `/api/games/${record.gameId}/actions`,
        headers: { cookie: `session=${session.id}` },
        payload: {
          expectedVersion: record.events.length,
          action: { type: 'SPEECH', seat: 2, ts: Date.now(), text },
        },
      });
      expect(result.statusCode).toBe(expected);
      const saved = await registry.getGame(record.gameId);
      if (!saved) throw new Error('对局丢失');
      const ctx = project({
        state: registry.stateOf(saved),
        events: saved.events,
        observer: 3,
        pending: 'speak',
      });
      const message = await sentPrompt(ctx);
      const quoted = `<public_utterance seat="2">${text}</public_utterance>`;
      if (expected === 200) {
        expect(saved.events.at(-1)).toMatchObject({ type: 'SPEECH', payload: { seat: 2, text } });
        expect(message).toContain(quoted);
        expect(message).not.toContain('过长，已省略');
      } else {
        expect(saved.events).toEqual(record.events);
        expect(message).not.toContain('<public_utterance seat="2">');
      }
    } finally {
      await app.close();
    }
  });
});

/** 真实推进竞选、遗言、白天、放逐、第二夜。来源和诊断按服务端事件契约注入。 */
function history() {
  const start = sheriffSignupTrace();
  const wolf = roleSeat(start.state, 'wolf');
  const seer = roleSeat(start.state, 'seer');
  const signed = signupSeats(start.state, [wolf, start.killTarget, seer]);
  const events = [...start.events, ...signed.events];
  let state = signed.state;
  function context(observer: SeatId, pending: PendingDecision) {
    return project({ state, events, observer, pending });
  }
  function play(action: Action, speechSource?: 'system' | 'uncertain' | 'speaker') {
    const result = step(state, action);
    for (const event of result.events) {
      if (event.type === 'REJECTED') throw new Error(event.payload.message);
      if (
        speechSource !== undefined &&
        (event.type === 'SPEECH' || event.type === 'LAST_WORDS' || event.type === 'SHERIFF_SPEECH')
      ) {
        event.payload.speechSource = speechSource;
      }
    }
    events.push(...result.events);
    state = result.state;
  }
  function append(event: GameEvent) {
    events.push(event);
    state = applyEvent(state, event);
  }
  const stamp = () => ({ gameId: state.gameId, ts: 300, seq: state.seq + 1 });
  const candidates = speechOrder(state);
  for (const seat of candidates) {
    const text = seat === wolf ? '我先过。' : seat === seer ? '我来竞选。' : '旧竞选存疑';
    const source = seat === wolf ? 'system' : seat === seer ? 'speaker' : 'uncertain';
    play({ type: 'SPEECH', ts: 300, seat, text }, source);
  }
  for (const seat of candidates) {
    play({ type: 'SHERIFF_WITHDRAW', ts: 300, seat, withdraw: true });
  }
  expect(state.phase).toBe('DAY_LAST_WORDS');
  const lastWords = context(start.killTarget, 'last-words');
  play({ type: 'SPEECH', ts: 300, seat: start.killTarget, text: '自动遗言' }, 'system');

  const order = speechOrder(state);
  const beforeSpeech = new Map<SeatId, ProjectedContext>();
  const exile = state.seats.find((entry) => entry.alive && entry.role === 'villager')?.seat;
  if (exile === undefined) throw new Error('缺少放逐目标');
  for (const seat of order) {
    beforeSpeech.set(seat, context(seat, 'speak'));
    if (seat === wolf || seat === seer) {
      const speechSeq = state.seq + 1;
      const text = seat === wolf ? '我先过。' : '自动白天发言';
      play({ type: 'SPEECH', ts: 300, seat, text }, seat === wolf ? 'speaker' : 'system');
      const decisionSeq = state.seq;
      if (seat === seer) {
        append({
          ...stamp(),
          type: 'DEGRADED',
          visibleTo: 'public',
          payload: { seat, speechSeq, phase: 'DAY_SPEECH', fallbackText: text, reason: 'ERR_TEST' },
        });
      }
      append({
        ...stamp(),
        type: 'AI_THOUGHT',
        visibleTo: `self:${seat}`,
        payload: {
          seat,
          phase: 'DAY_SPEECH',
          decisionAction: 'SPEECH',
          decisionSeq,
          reason: seat === wolf ? '自主判断保留' : '代发动机不可用',
        },
      });
    } else if (seat === exile) {
      play({ type: 'SPEECH', ts: 300, seat, text: '旧白天存疑' }, 'uncertain');
    } else {
      play({ type: 'SPEECH_SKIP', ts: 300, seat });
    }
  }
  expect(state.phase).toBe('DAY_VOTE');
  const vote = context(seer, 'vote');
  const current = events.find((event) => event.type === 'SPEECH' && event.payload.seat === wolf);
  if (current?.type !== 'SPEECH') throw new Error('缺少本轮主动发言');
  const withoutCurrent = project({
    state,
    events,
    observer: seer,
    pending: 'vote',
    excludeSeq: current.seq,
  });
  for (const seat of pendingVoters(state)) {
    play({ type: 'VOTE', ts: 300, seat, target: exile });
  }
  expect(state.phase).toBe('DAY_LAST_WORDS');
  const exileWords = context(exile, 'last-words');
  const lastSpeechSeq = state.seq + 1;
  play({ type: 'SPEECH', ts: 300, seat: exile, text: '旧遗言存疑' }, 'uncertain');
  expect(state.phase).toBe('NIGHT_WOLF_CHAT');
  const nightSeq = state.seq;
  expect(events.at(-1)).toMatchObject({ type: 'PHASE_CHANGED', visibleTo: 'server' });
  append({
    ...stamp(),
    type: 'DEGRADED',
    visibleTo: 'public',
    payload: { seat: exile, phase: 'DAY_LAST_WORDS', speechSeq: lastSpeechSeq },
  });
  append({
    ...stamp(),
    type: 'AI_THOUGHT',
    visibleTo: `self:${exile}`,
    payload: {
      seat: exile,
      decisionAction: 'SPEECH',
      phase: 'DAY_LAST_WORDS',
      decisionSeq: nightSeq,
      reason: '遗言假动机',
    },
  });
  const spectator = context(exile, null);
  append({
    ...stamp(),
    type: 'DEGRADED',
    visibleTo: 'wolves',
    payload: { seat: wolf, phase: 'NIGHT_WOLF_CHAT', reason: 'PRIVATE_TEST' },
  });
  return {
    wolf,
    seer,
    exile,
    lastWords,
    beforeSpeech,
    vote,
    current,
    withoutCurrent,
    exileWords,
    spectator,
    nightSeq,
    chat: context(wolf, 'chat'),
  };
}

describe('RFC-007 AC-25 · 本人、听众与下一轮都只接收可核实的原话', () => {
  it('首夜遗言和所有席位发言前，竞选代发只提供进度，真实同文按原顺序只出现一次', async () => {
    const { wolf, seer, lastWords, beforeSpeech } = history();
    const contexts = [lastWords, ...beforeSpeech.values()];
    expect(beforeSpeech.has(wolf)).toBe(true);
    for (const ctx of contexts) {
      const prompt = await sentPrompt(ctx);
      expect(prompt).toContain(`${wolf} 号本轮结束`);
      expect(prompt).toContain(
        `（竞选发言）<public_utterance seat="${seer}">我来竞选。</public_utterance>`,
      );
      expect(prompt).not.toMatch(/旧竞选存疑|自动遗言|已发言：|DEGRADED|自动白天发言|旧白天存疑/);
      expect(prompt).toContain(`当前需要你做出：${ctx.pending} 决策`);
      const spoken = ctx.speech?.spoken.includes(wolf) === true;
      expect(prompt.match(/我先过。/g) ?? []).toHaveLength(spoken ? 1 : 0);
    }
  });

  it('投票、放逐遗言和狼聊保留实际票型与主动过麦，不泄露故障或伪造动机', async () => {
    const { wolf, seer, exile, vote, exileWords, chat } = history();
    expect(vote.publicEvents.some((event) => event.type === 'DEGRADED')).toBe(true);
    expect(vote.privateEvents.some((event) => event.type === 'AI_THOUGHT')).toBe(true);
    for (const ctx of [vote, exileWords, chat]) {
      const prompt = await sentPrompt(ctx);
      expect(prompt.match(/我先过。/g)).toHaveLength(1);
      const progress = prompt.indexOf(`${wolf} 号本轮结束`);
      expect(progress).toBeGreaterThan(-1);
      expect(
        prompt.indexOf(`<public_utterance seat="${wolf}">我先过。</public_utterance>`),
      ).toBeGreaterThan(progress);
      expect(prompt).toContain(`${seer} 号本轮结束`);
      expect(prompt).toContain('号选择了跳过发言');
      expect(prompt).not.toMatch(
        /旧竞选存疑|自动遗言|自动白天发言|旧白天存疑|旧遗言存疑|代发动机不可用/,
      );
      expect(prompt).not.toMatch(
        /DEGRADED|ERR_TEST|PRIVATE_TEST|speechSource|真人|你是 AI|模型故障/,
      );
      if (ctx !== vote) expect(prompt).toContain(`${wolf} 号投 ${exile} 号`);
      if (ctx === chat) expect(prompt).toContain('自主判断保留');
    }
  });

  it('移除故障记录与从未包含故障记录的输入完全一致，不能留下空分区标题', () => {
    const { chat } = history();
    const missing = { ...chat, publicEvents: [], privateEvents: [] };
    const diagnosis = {
      ...chat,
      publicEvents: chat.publicEvents.filter((event) => event.type === 'DEGRADED'),
      privateEvents: chat.privateEvents.filter((event) => event.type === 'DEGRADED'),
    };
    expect(diagnosis.publicEvents).toHaveLength(2);
    expect(diagnosis.privateEvents).toHaveLength(1);
    expect(buildUserMessage(diagnosis)).toBe(buildUserMessage(missing));
  });

  it('末位遗言后进入隐藏夜间阶段，普通观战和狼聊均无遗言原话或动机', () => {
    const { exile, spectator, nightSeq, chat } = history();
    for (const ctx of [spectator, chat]) {
      expect(ctx.publicEvents.some((event) => event.seq === nightSeq)).toBe(false);
      const prompt = buildUserMessage(ctx);
      expect(prompt).not.toMatch(/旧遗言存疑|遗言假动机|DEGRADED|NIGHT_WOLF_CHAT/);
      expect(prompt).toContain(`${exile} 号本轮结束`);
      expect(prompt).toContain('天黑了，进入夜晚。');
    }
    expect(buildUserMessage(chat)).toContain('自主判断保留');
  });

  it('AC-16 · 抽出当轮原话后，同席同文的代发不会从公开历史或诊断被补回来', () => {
    const { current, withoutCurrent } = history();
    expect(withoutCurrent.publicEvents.some((event) => event.seq === current.seq)).toBe(false);
    const message = buildUserMessage(withoutCurrent);
    expect(message).not.toContain(current.payload.text);
    expect(message).not.toMatch(/DEGRADED|ERR_TEST|自动白天发言/);
    const slot = wrapPublicUtterance(current.payload);
    expect(slot).toEqual({
      ok: true,
      text: `<public_utterance seat="${current.payload.seat}">我先过。</public_utterance>`,
    });
  });

  it.each(['speaker', 'system', 'uncertain'] as const)(
    '竞选末位转场后只回顾有原话依据的本席判断，来源为 %s',
    (speechSource) => {
      const start = sheriffSignupTrace();
      const seat = roleSeat(start.state, 'seer');
      const signed = signupSeats(start.state, [seat]);
      const turn = step(signed.state, { type: 'SPEECH', seat, text: '我来竞选', ts: 300 });
      const speech = turn.events.find((event) => event.type === 'SHERIFF_SPEECH');
      if (speech === undefined) throw new Error('缺少竞选发言');
      speech.payload.speechSource = speechSource;
      expect(turn.state.phase).toBe('DAY_SHERIFF_WITHDRAW');
      expect(turn.state.seq).toBeGreaterThan(speech.seq);
      const audit: GameEvent = {
        gameId: turn.state.gameId,
        seq: turn.state.seq + 1,
        ts: 301,
        type: 'AI_THOUGHT',
        visibleTo: `self:${seat}`,
        payload: {
          seat,
          phase: 'DAY_SHERIFF_SPEECH',
          decisionAction: 'SPEECH',
          decisionSeq: turn.state.seq,
          reason: '想拿警徽',
        },
      };
      const input = {
        state: applyEvent(turn.state, audit),
        events: [...start.events, ...signed.events, ...turn.events, audit],
        observer: seat,
        pending: 'sheriff-withdraw' as const,
      };
      const message = buildUserMessage(project(input));
      expect(message.includes('想拿警徽')).toBe(speechSource === 'speaker');
      expect(message.includes('我来竞选')).toBe(speechSource === 'speaker');
      if (speechSource !== 'speaker') {
        const excluded = project({ ...input, excludeSeq: speech.seq });
        expect(buildUserMessage(excluded)).not.toContain('想拿警徽');
        // 老记录缺动作名，保留的发言阶段仍能确定这次判断需要原话依据。
        delete audit.payload.decisionAction;
        const older = project({ ...input, excludeSeq: speech.seq });
        expect(buildUserMessage(older)).not.toContain('想拿警徽');
      }
    },
  );
});
