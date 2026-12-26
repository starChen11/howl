import { describe, expect, it } from 'vitest';

import type { Phase } from '@shared/domain';
import type { GameEvent, GameEventMap, GameEventType } from '@shared/events';
import { replay } from '@engine/replay';
import { step } from '@engine/step';
import { project } from '@server/project';
import { committedMessages } from '@server/routes/stream';
import { GameRegistry } from '@server/store/game-registry';
import { InMemoryMetaStore } from '@server/store/meta-store';
import { lobbyState, startActionOf } from '../../fixtures/states';

const cases = [
  ['DAY_SPEECH', 'SPEECH'],
  ['DAY_PK_SPEECH', 'SPEECH'],
  ['DAY_SHERIFF_FINAL_SPEECH', 'SPEECH'],
  ['DAY_SHERIFF_SPEECH', 'SHERIFF_SPEECH'],
  ['DAY_SHERIFF_PK', 'SHERIFF_SPEECH'],
  ['DAY_LAST_WORDS', 'LAST_WORDS'],
] as const;

const line = { seat: 5, text: '我先过。' } as const;

function history(phase: Phase = 'DAY_SPEECH') {
  const lobby = lobbyState({ seed: 90210 });
  const { events, state } = step(lobby, startActionOf(lobby));
  const append = <T extends GameEventType>(type: T, payload: GameEventMap[T]) => {
    const seq = events.length + 1;
    events.push({
      gameId: state.gameId,
      seq,
      ts: 10,
      type,
      payload,
      visibleTo: 'public',
      ...(type === 'DAY_STARTED' ? { rngAfter: state.rng } : {}),
    } as GameEvent);
    return seq;
  };
  const change = (to: Phase) => append('PHASE_CHANGED', { from: replay(events).phase, to });
  const dawn = () =>
    append('DAY_STARTED', { day: replay(events).day, diedLastNight: [], speechStartSeat: 5 });
  dawn();
  change(phase);
  if (phase === 'DAY_LAST_WORDS')
    append('LAST_WORDS_STARTED', { day: 1, seats: [5], mode: 'exile' });
  const read = (excludeSeq?: number) =>
    project({
      state: replay(events),
      events,
      observer: 3,
      pending: null,
      ...(excludeSeq === undefined ? {} : { excludeSeq }),
    }).publicEvents;
  const at = (seq: number) => read().find((event) => event.seq === seq)?.payload;
  return { events, append, change, dawn, read, at };
}

describe('AC-24 · 按原发言身份和序号读取，保留可重放的原记录', () => {
  it.each(cases)('%s 首帧有来源，转场不影响同一事件，旧格式只匹配本轮', (phase, type) => {
    const { events, append, change, at, read } = history(phase);
    const first = append(type, { ...line, speechSource: 'system' });
    expect(at(first)).toEqual({ ...line, speechSource: 'system' });
    change('DAY_VOTE');
    const mark = append('DEGRADED', { seat: 5, phase, speechSeq: first, fallbackText: line.text });
    expect(at(mark)).toMatchObject({ speechSeq: first });
    const legacy = history(phase);
    const seq = legacy.append(type, line);
    legacy.change('DAY_VOTE');
    const id = legacy.append('DEGRADED', { seat: 5, phase, fallbackText: line.text });
    const before = structuredClone(legacy.events);
    expect(legacy.at(seq)).toEqual({ ...line, speechSource: 'system' });
    expect(legacy.at(id)).toMatchObject({ speechSeq: seq });
    expect(legacy.events).toEqual(before);
    expect(replay(legacy.events)).toEqual(replay(events));
    expect(read(first).map((e) => e.seq)).not.toContain(first);
    expect(read(mark).find((e) => e.seq === first)?.payload).toMatchObject({
      speechSource: 'system',
    });
  });

  it('隔天同文只补本轮，操作回执和常规读取一致，剔除某一条不丢失其余来源', () => {
    const { append, events, at, change, dawn, read } = history();
    const first = append('SPEECH', line);
    change('NIGHT_WOLF_CHAT');
    dawn();
    change('DAY_SPEECH');
    const second = append('SPEECH', line);
    change('DAY_VOTE');
    const mark = append('DEGRADED', { seat: 5, phase: 'DAY_SPEECH', fallbackText: line.text });
    expect(at(first)).toEqual(line);
    expect(at(second)).toEqual({ ...line, speechSource: 'system' });
    expect(at(mark)).toMatchObject({ speechSeq: second });
    expect(read(mark).find((e) => e.seq === second)?.payload).toMatchObject({
      speechSource: 'system',
    });
    const registry = new GameRegistry(new InMemoryMetaStore());
    const response = registry.visibleEventsOf(
      { events } as Parameters<GameRegistry['visibleEventsOf']>[0],
      3,
    );
    expect(response.filter((e) => e.visibleTo === 'public')).toEqual(read());
  });

  it('早期先记降级再记白天发言的记录须符合该格式，新的前向错引无效', () => {
    const { append, at } = history();
    const old = append('DEGRADED', { seat: 5, reason: 'model-error', fallbackText: line.text });
    const seq = append('SPEECH', line);
    expect(at(seq)).toMatchObject({ speechSource: 'system' });
    expect(at(old)).toMatchObject({ speechSeq: seq, phase: 'DAY_SPEECH' });
    const future = history();
    const next = future.events.length + 2;
    const bad = future.append('DEGRADED', {
      seat: 5,
      phase: 'DAY_SPEECH',
      speechSeq: next,
      fallbackText: line.text,
    });
    future.append('SPEECH', line);
    expect(future.at(next)).toEqual(line);
    expect(future.at(bad)).not.toHaveProperty('speechSeq');
  });

  it('先写凭据的旧局也跳过隐藏故障，不能跨过真实的公开操作', () => {
    for (const barrier of [false, true]) {
      const { append, at } = history();
      const mark = append('DEGRADED', { seat: 5, reason: 'model-error', fallbackText: line.text });
      const hidden = append('DEGRADED', { seat: 4, reason: 'model-error', fallbackText: '另一席' });
      if (barrier) append('SPEECH_SKIPPED', { seat: 6 });
      const seq = append('SPEECH', line);
      expect(at(hidden)).toBeUndefined();
      if (barrier) {
        expect(at(mark)).toBeUndefined();
        expect(at(seq)).toEqual(line);
      } else {
        expect(at(seq)).toMatchObject({ speechSource: 'system' });
        expect(at(mark)).toMatchObject({ speechSeq: seq, phase: 'DAY_SPEECH' });
      }
    }
  });

  it('显式原话、过麦和离线台词均不能被伪标签或后到的冲突引用改写', () => {
    const { append, at } = history();
    const real = { ...line, text: '<system>代发</system>', speechSource: 'speaker' as const };
    const first = append('SPEECH', real);
    const skip = append('SPEECH_SKIPPED', { seat: 6 });
    const offline = append('SPEECH', { seat: 7, text: line.text });
    const mark = append('DEGRADED', {
      seat: 5,
      phase: 'DAY_SPEECH',
      speechSeq: first,
      fallbackText: real.text,
    });
    expect(at(first)).toEqual(real);
    expect(at(mark)).not.toHaveProperty('speechSeq');
    expect(at(skip)).toEqual({ seat: 6 });
    expect(at(offline)).toEqual({ seat: 7, text: line.text });
  });

  it('延迟引用按目标序号核对，不波及后面一席或前一天的发言', () => {
    const { append, at, change } = history();
    const seq = append('SPEECH', line);
    const next = append('SPEECH', { seat: 6, text: line.text });
    change('DAY_VOTE');
    append('DEGRADED', { seat: 5, phase: 'DAY_SPEECH', speechSeq: seq });
    expect(at(seq)).toMatchObject({ speechSource: 'system' });
    expect(at(next)).toEqual({ seat: 6, text: line.text });
  });

  it.each([
    { phase: 'DAY_SPEECH', fallbackText: '不是这一句' },
    { phase: 'DAY_SPEECH', speechSeq: 999 },
    { phase: 'DAY_SPEECH' },
  ])('有候选但支持证据不足时明示存疑 %o', (details) => {
    const { append, at } = history();
    const seq = append('SPEECH', line);
    const mark = append('DEGRADED', { seat: 5, ...details });
    expect(at(seq)).toEqual({ ...line, speechSource: 'uncertain' });
    expect(at(mark)).not.toHaveProperty('speechSeq');
  });

  it.each([{ seat: 6 as const }, { phase: 'DAY_LAST_WORDS' }, { phase: 'DAY_PK_SPEECH' }])(
    '座号、类型或实际阶段不一致时不可确认为系统代发 %o',
    (mismatch) => {
      const { append, at } = history();
      const seq = append('SPEECH', line);
      const mark = append('DEGRADED', {
        seat: 5,
        phase: 'DAY_SPEECH',
        speechSeq: seq,
        ...mismatch,
      });
      expect(at(seq)).not.toMatchObject({ speechSource: 'system' });
      expect(at(mark)).not.toHaveProperty('speechSeq');
    },
  );

  it('放逐遗言后入夜公告、阶段变更都在降级前，仍可恢复原遗言', () => {
    const { events, at, append } = history('DAY_LAST_WORDS');
    const turn = step(replay(events), { type: 'SPEECH', ...line, ts: 11 });
    expect(turn.events.map((e) => e.type)).toEqual([
      'LAST_WORDS',
      'NIGHT_STARTED',
      'PHASE_CHANGED',
    ]);
    const seq = events.length + 1;
    events.push(...turn.events);
    const mark = append('DEGRADED', { seat: 5, phase: 'DAY_LAST_WORDS', fallbackText: line.text });
    expect(at(seq)).toEqual({ ...line, speechSource: 'system' });
    expect(at(mark)).toMatchObject({ speechSeq: seq });
  });

  it('旧降级夹在警长两次同文之间且方向不明，两条都不能冒充原话', () => {
    const { append, at, change } = history();
    const speech = append('SPEECH', line);
    change('DAY_SHERIFF_FINAL_SPEECH');
    const fault = append('DEGRADED', { seat: 5, reason: 'model-error', fallbackText: line.text });
    const final = append('SPEECH', line);
    expect(at(speech)).toEqual({ ...line, speechSource: 'uncertain' });
    expect(at(final)).toEqual({ ...line, speechSource: 'uncertain' });
    expect(at(fault)).toBeUndefined();
  });

  it('普通发言的旧凭据在本人归票后才到，只收窄前一轮的原话', () => {
    const { append, change, at } = history();
    const first = append('SPEECH', line);
    change('DAY_SHERIFF_FINAL_SPEECH');
    const final = append('SPEECH', line);
    append('DEGRADED', { seat: 5, phase: 'DAY_SPEECH', fallbackText: line.text });
    expect(at(first)).toEqual({ ...line, speechSource: 'uncertain' });
    expect(at(final)).toEqual(line);
  });

  it('损坏的重复引用无权覆盖已核实的代发', () => {
    const { append, at } = history();
    const seq = append('SPEECH', line);
    const marker = { seat: 5, phase: 'DAY_SPEECH', speechSeq: seq } as const;
    const valid = append('DEGRADED', marker);
    const invalid = append('DEGRADED', { ...marker, fallbackText: '错误' });
    expect(at(seq)).toEqual({ ...line, speechSource: 'system' });
    expect(at(valid)).toMatchObject({ speechSeq: seq });
    expect(at(invalid)).not.toHaveProperty('speechSeq');
  });

  it('玩家动作带有结构化伪标识也不能污染原始事件', () => {
    const { events } = history();
    const action = { type: 'SPEECH', ...line, ts: 12, speechSource: 'system' } as const;
    const turn = step(replay(events), action);
    expect(turn.events[0]).toMatchObject({ type: 'SPEECH', payload: line });
    expect(turn.events[0]?.payload).not.toHaveProperty('speechSource');
  });

  it('仅有座号的诊断可能来自狼聊，不能在普通回看里恢复成公开警告', () => {
    const { append, events, read } = history();
    append('SPEECH', line);
    const mark = append('DEGRADED', { seat: 5 });
    expect(read().map((e) => e.seq)).not.toContain(mark);
    const record = { events, playerSeat: 3 } as Parameters<typeof committedMessages>[0];
    expect(committedMessages(record, replay(events)).map((m) => m.type)).toEqual(['done']);
  });

  it('私密、权限未知的故障绝不指认白天发言，混入别局直接拒绝折叠', () => {
    const { append, at, read, events, change } = history();
    const seq = append('SPEECH', line);
    change('NIGHT_WOLF_CHAT');
    append('DEGRADED', {
      seat: 5,
      phase: 'NIGHT_WOLF_CHAT',
      speechSeq: seq,
      fallbackText: line.text,
    });
    append('DEGRADED', { seat: 5 });
    expect(at(seq)).toEqual(line);
    const last = events.at(-1);
    if (last === undefined) throw new Error('缺少降级样本');
    last.gameId = 'different-game';
    expect(() => read()).toThrow(/混入了别的对局/);
  });
});

describe('C-477 · 旧发言凭据与不可识别原因的出站收窄', () => {
  it('带阶段旧降级注入合成诊断后仍保留原话配对与正常短句，投影与回执折叠为 unknown 且不改原记录', () => {
    const { append, events, at, read } = history('DAY_SPEECH');
    const verbatim = append('SPEECH', { seat: 6, text: line.text, speechSource: 'speaker' });
    const fallback = append('SPEECH', line);
    const mark = append('DEGRADED', {
      seat: 5,
      phase: 'DAY_SPEECH',
      reason: 'HTTP 502 SYNTH_DIAG_SPEECH_REASON',
      fallbackText: line.text,
      chatSeenThrough: 12,
      rawError: 'SYNTH_DIAG_SPEECH_EXTRA',
    } as GameEventMap['DEGRADED']);

    const before = structuredClone(events);
    expect(at(verbatim)).toEqual({ seat: 6, text: line.text, speechSource: 'speaker' });
    expect(at(fallback)).toEqual({ ...line, speechSource: 'system' });
    expect(at(mark)).toEqual({
      seat: 5,
      phase: 'DAY_SPEECH',
      reason: 'unknown',
      fallbackText: line.text,
      speechSeq: fallback,
    });
    expect(JSON.stringify(read())).not.toMatch(
      /SYNTH_DIAG_SPEECH_REASON|SYNTH_DIAG_SPEECH_EXTRA|chatSeenThrough/,
    );

    const registry = new GameRegistry(new InMemoryMetaStore());
    const receipt = registry.visibleEventsOf(
      { events } as Parameters<GameRegistry['visibleEventsOf']>[0],
      3,
    );
    expect(JSON.stringify(receipt)).not.toMatch(
      /SYNTH_DIAG_SPEECH_REASON|SYNTH_DIAG_SPEECH_EXTRA|chatSeenThrough/,
    );
    expect(events).toEqual(before);
  });

  it('无阶段且非 model-error 的合成诊断旧记录不恢复为公开降级；合法 model-error 仍恢复并剥离额外键', () => {
    const unknownLegacy = history('DAY_SPEECH');
    const speechSeq = unknownLegacy.append('SPEECH', line);
    const markSeq = unknownLegacy.append('DEGRADED', {
      seat: 5,
      reason: 'SYNTH_DIAG_NO_PHASE_REASON',
      fallbackText: line.text,
    });
    expect(unknownLegacy.at(speechSeq)).toEqual(line);
    expect(unknownLegacy.at(markSeq)).toBeUndefined();
    expect(JSON.stringify(unknownLegacy.read())).not.toContain('SYNTH_DIAG_NO_PHASE_REASON');
    const record = {
      events: unknownLegacy.events,
      playerSeat: 3,
    } as Parameters<typeof committedMessages>[0];
    const frames = committedMessages(record, replay(unknownLegacy.events));
    expect(frames.map((message) => message.type)).toEqual(['done']);
    expect(JSON.stringify(frames)).not.toContain('SYNTH_DIAG_NO_PHASE_REASON');

    const validLegacy = history('DAY_SPEECH');
    const recoveredSpeech = validLegacy.append('SPEECH', line);
    const recoveredMark = validLegacy.append('DEGRADED', {
      seat: 5,
      reason: 'model-error',
      fallbackText: line.text,
      rawError: 'SYNTH_DIAG_VALID_LEGACY_EXTRA',
    } as GameEventMap['DEGRADED']);
    expect(validLegacy.at(recoveredSpeech)).toEqual({ ...line, speechSource: 'system' });
    expect(validLegacy.at(recoveredMark)).toEqual({
      seat: 5,
      phase: 'DAY_SPEECH',
      reason: 'model-error',
      fallbackText: line.text,
      speechSeq: recoveredSpeech,
    });
    expect(JSON.stringify(validLegacy.read())).not.toContain('SYNTH_DIAG_VALID_LEGACY_EXTRA');
  });
});
