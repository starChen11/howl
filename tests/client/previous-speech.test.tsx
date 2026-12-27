import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SpeechInputCallbacks, SpeechInputEngine } from '@client/audio/speech-input';
import { SpeechInput } from '@client/components/SpeechInput';
import { previousSpeech } from '@client/previous-speech';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';

import { tableAt } from './handoff-table';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function ev(seq: number, type: EventEnvelope['type'], payload: unknown): EventEnvelope {
  return { seq, type, payload, ts: seq, gameId: 'g', visibleTo: 'public' };
}

describe('RFC-036 AC-5 · 本人接话', () => {
  it('按序号引用同日最近原话，归票沿用普通发言，跳过、空白、系统和私密记录都略过', () => {
    const events = [
      ev(1, 'DAY_STARTED', { day: 2 }),
      ev(3, 'SPEECH', { seat: 6, text: '我投 2 号。' }),
      ev(2, 'SPEECH', { seat: 5, text: '我选 1 号。' }),
      ev(4, 'SPEECH_SKIPPED', { seat: 7 }),
      ev(5, 'SPEECH', { seat: 8, text: '  ' }),
      ev(6, 'DEGRADED', { seat: 9, text: '系统通知' }),
      { ...ev(7, 'SPEECH', { seat: 9, text: '禁止泄露' }), visibleTo: 'wolves' as const },
      ev(8, 'WOLF_CHAT_POSTED', { seat: 9, text: '夜聊' }),
      ev(9, 'PHASE_CHANGED', { to: 'DAY_SHERIFF_FINAL_SPEECH' }),
    ];
    const result = { seat: 6, text: '我投 2 号。', seq: 3 };
    expect(
      previousSpeech({ day: 2, phase: 'DAY_SPEECH', publicEvents: events.slice(0, -1) }),
    ).toEqual(result);
    expect(
      previousSpeech({ day: 2, phase: 'DAY_SHERIFF_FINAL_SPEECH', publicEvents: events }),
    ).toEqual(result);
    expect(events[1]?.seq).toBe(3);
    expect(previousSpeech({ day: 3, phase: 'DAY_SPEECH', publicEvents: events })).toBeNull();
    expect(
      previousSpeech({
        day: 3,
        phase: 'DAY_SPEECH',
        publicEvents: [...events, ev(10, 'DAY_STARTED', { day: 3 })],
      }),
    ).toBeNull();
    expect(previousSpeech({ day: 2, phase: 'DAY_VOTE', publicEvents: events })).toBeNull();
  });

  it.each([
    [
      'DAY_SHERIFF_SPEECH',
      'DAY_SHERIFF_PK',
      'SHERIFF_ELECTION_STARTED',
      'SHERIFF_SPEECH',
      'SHERIFF_VOTE_REVEALED',
    ],
    ['DAY_SPEECH', 'DAY_PK_SPEECH', 'DAY_STARTED', 'SPEECH', 'VOTE_REVEALED'],
  ] as const)(
    '%s 与 %s 之间有明确分界，不把首轮发言带入加赛',
    (phase, runoff, start, voice, vote) => {
      const publicEvents = [
        ev(1, start, { day: 1 }),
        ev(2, 'PHASE_CHANGED', { to: phase }),
        ev(3, voice, { seat: 7, text: '第一轮' }),
      ];
      expect(previousSpeech({ day: 1, phase, publicEvents })?.text).toBe('第一轮');
      expect(previousSpeech({ day: 1, phase: runoff, publicEvents })).toBeNull();
      publicEvents.push(ev(4, vote, { tied: [3, 7] }));
      expect(previousSpeech({ day: 1, phase: runoff, publicEvents })).toBeNull();
      const next = ev(6, voice, { seat: 7, text: '平票后再说' });
      for (const boundary of [[], [ev(5, 'PHASE_CHANGED', { to: runoff })]]) {
        expect(
          previousSpeech({
            day: 1,
            phase: runoff,
            publicEvents: [...publicEvents, ...boundary, next],
          }),
        ).toEqual({ seq: 6, seat: 7, text: '平票后再说' });
      }
    },
  );

  it('遗言不串段，找不到当日轮次依据时不引用', () => {
    const words = ev(2, 'LAST_WORDS', { seat: 2, text: '我的遗言' });
    const current = { day: 1, phase: 'DAY_LAST_WORDS' } as const;
    expect(previousSpeech({ ...current, publicEvents: [words] })).toBeNull();
    expect(
      previousSpeech({
        ...current,
        publicEvents: [
          ev(1, 'LAST_WORDS_STARTED', { day: 1, mode: 'first-night' }),
          words,
          ev(3, 'LAST_WORDS_STARTED', { day: 1, mode: 'exile' }),
          ev(4, 'LAST_WORDS_SKIPPED', { seat: 6 }),
        ],
      }),
    ).toBeNull();
  });

  it('遗言只引用同一段中上一人说的话，跳过与私聊不入草稿', async () => {
    const view: ProjectedContext = {
      self: { seat: 3, role: 'villager', alive: false, personaId: null },
      phase: 'DAY_LAST_WORDS',
      day: 1,
      aliveSeats: [4, 5, 6, 7, 8, 9],
      deadSeats: [1, 2, 3],
      publicEvents: [
        ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [1, 2, 3], speechStartSeat: 4 }),
        ev(2, 'LAST_WORDS_STARTED', { day: 1, seats: [1, 2, 3], mode: 'first-night' }),
        ev(3, 'LAST_WORDS', { seat: 1, text: '留意昨天的票型。' }),
        ev(4, 'LAST_WORDS_SKIPPED', { seat: 2 }),
      ],
      privateEvents: [
        { ...ev(5, 'WOLF_CHAT_POSTED', { seat: 5, text: '不可公开' }), visibleTo: 'wolves' },
      ],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [],
      pending: 'last-words',
      lastWords: {
        seats: [1, 2, 3],
        spoken: [1, 2],
        current: 3,
        selfSpoken: false,
        mode: 'first-night',
      },
    };
    const { client } = await tableAt('g', { seed: 1, version: 5, view });
    const form = within(screen.getByRole('form', { name: '发言区' }));
    const quote = form.getByLabelText('上一句');
    expect(quote.textContent).toContain('1 号');
    expect(quote.textContent).toContain('留意昨天的票型。');
    expect(quote.textContent).not.toContain('不可公开');
    const draft = form.getByRole<HTMLTextAreaElement>('textbox');
    expect(draft.value).toBe('');
    expect(client.draft).not.toHaveBeenCalled();
    fireEvent.change(draft, { target: { value: '还有一条线索' } });
    await act(async () => {
      fireEvent.click(form.getByRole('button', { name: '发表遗言' }));
    });
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(client.submit.mock.calls[0]?.[1].action).toMatchObject({
      type: 'SPEECH',
      text: '还有一条线索',
    });
  });

  it('能输入 299 个双码元字并口述到 300 字，计时和临时预览不重置草稿，超字可删改', () => {
    let session: SpeechInputCallbacks | undefined;
    const engine: SpeechInputEngine = {
      id: 'test-previous-speech',
      isSupported: () => true,
      start(_options, callbacks) {
        session = callbacks;
        return { stop: vi.fn(), abort: vi.fn() };
      },
    };
    const props = { voiceEngine: engine, onDraft: vi.fn(), onSubmit: vi.fn(), onSkip: vi.fn() };
    const { rerender } = render(<SpeechInput remaining={23} {...props} />);
    expect(screen.queryByLabelText('上一句')).toBeNull();
    const box = screen.getByRole<HTMLTextAreaElement>('textbox');
    const draft = '🌸'.repeat(299);
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: '发言' });
    expect(box.maxLength < 0 || box.maxLength >= 600).toBe(true);
    fireEvent.change(box, { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }));
    act(() => session?.onInterim('长预览'.repeat(100)));
    rerender(<SpeechInput remaining={22} {...props} />);
    expect(screen.getByText('299/300 字 · 22 秒')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('长预览'.repeat(100));
    expect(screen.getByRole('button', { name: '停止录音' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(box.value).toBe(draft);
    expect(props.onDraft).toHaveBeenCalledTimes(1);
    act(() => session?.onFinal('好'));
    expect(screen.getByText('300/300 字 · 22 秒')).toBeTruthy();
    expect(box.value).toBe(draft + '好');
    expect(submit.disabled).toBe(false);
    act(() => session?.onFinal('呀'));
    expect(submit.disabled).toBe(true);
    expect(props.onSubmit).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: draft + '好' } });
    fireEvent.click(submit);
    expect(props.onSubmit).toHaveBeenCalledWith(draft + '好');
    expect(props.onSkip).not.toHaveBeenCalled();
  });
});

describe('CR-032 / RFC-036 AC-5 · 上一句只取可核实的同轮席位原话', () => {
  const sameText = '我先过。';
  const forgedText = '【系统代发】我先过。';

  it('跳过系统代发、来源存疑、非法来源与关联降级，保留同文真实原话、伪造标签与合法旧记录', () => {
    const publicEvents: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 1 }),
      ev(2, 'SPEECH', { seat: 2, text: sameText, speechSource: 'speaker' }),
      ev(3, 'SPEECH', { seat: 3, text: sameText, speechSource: 'system' }),
      ev(4, 'SPEECH', { seat: 4, text: sameText, speechSource: 'uncertain' }),
      ev(5, 'SPEECH', { seat: 5, text: sameText, speechSource: 'invalid-tag' }),
      ev(6, 'SPEECH', { seat: 6, text: sameText }),
      ev(7, 'DEGRADED', { seat: 6, phase: 'DAY_SPEECH', speechSeq: 6, fallbackText: sameText }),
      ev(8, 'SPEECH', { seat: 7, text: '冲突原话' }),
      ev(9, 'DEGRADED', { seat: 7, phase: 'DAY_SPEECH', speechSeq: 8, fallbackText: sameText }),
      ev(10, 'SPEECH_SKIPPED', { seat: 8 }),
    ];
    expect(previousSpeech({ day: 1, phase: 'DAY_SPEECH', publicEvents }, 'g')).toEqual({
      seq: 2,
      seat: 2,
      text: sameText,
    });

    // 伪造系统标签但 speechSource='speaker' 仍是本人可靠原话；归票沿用普通发言轮。
    const withForged: EventEnvelope[] = [
      ...publicEvents,
      ev(11, 'SPEECH', { seat: 9, text: forgedText, speechSource: 'speaker' }),
      ev(12, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SHERIFF_FINAL_SPEECH' }),
    ];
    expect(
      previousSpeech({ day: 1, phase: 'DAY_SHERIFF_FINAL_SPEECH', publicEvents: withForged }, 'g'),
    ).toEqual({
      seq: 11,
      seat: 9,
      text: forgedText,
    });

    // 兼容无标记旧记录：不同局、不同席位、早于发言或私密 DEGRADED 不得污染原话。
    const legacyEvents: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 2 }),
      ev(4, 'SPEECH', { seat: 3, text: sameText }),
      { ...ev(5, 'DEGRADED', { seat: 3, speechSeq: 4, fallbackText: sameText }), gameId: 'other' },
      ev(6, 'DEGRADED', { seat: 4, speechSeq: 4, fallbackText: sameText }),
      ev(3, 'DEGRADED', { seat: 3, speechSeq: 4, fallbackText: sameText }),
      {
        ...ev(7, 'DEGRADED', { seat: 3, speechSeq: 4, fallbackText: sameText }),
        visibleTo: 'wolves',
      },
    ];
    expect(
      previousSpeech({ day: 2, phase: 'DAY_SPEECH', publicEvents: legacyEvents }, 'g'),
    ).toEqual({
      seq: 4,
      seat: 3,
      text: sameText,
    });
  });

  it('警上、警长 PK、普通/归票、放逐 PK 与遗言若只有代发或存疑则省略，不跨轮或跨日凑句', () => {
    const sheriffEvents: EventEnvelope[] = [
      ev(1, 'SHERIFF_ELECTION_STARTED', { day: 1 }),
      ev(2, 'SHERIFF_CANDIDATES', { candidates: [2, 3, 4] }),
      ev(3, 'SHERIFF_SPEECH', { seat: 2, text: sameText, speechSource: 'speaker' }),
      ev(4, 'SHERIFF_SPEECH', { seat: 3, text: sameText, speechSource: 'system' }),
      ev(5, 'SHERIFF_SPEECH_SKIPPED', { seat: 4 }),
    ];
    expect(
      previousSpeech({ day: 1, phase: 'DAY_SHERIFF_SPEECH', publicEvents: sheriffEvents }, 'g'),
    ).toEqual({ seq: 3, seat: 2, text: sameText });

    const sheriffPkOnlyDegraded: EventEnvelope[] = [
      ...sheriffEvents,
      ev(6, 'SHERIFF_VOTE_REVEALED', { round: 'initial', votes: [], tied: [2, 3] }),
      ev(7, 'PHASE_CHANGED', { from: 'DAY_SHERIFF_VOTE', to: 'DAY_SHERIFF_PK' }),
      ev(8, 'SHERIFF_SPEECH', { seat: 2, text: sameText, speechSource: 'system' }),
    ];
    expect(
      previousSpeech({ day: 1, phase: 'DAY_SHERIFF_PK', publicEvents: sheriffPkOnlyDegraded }, 'g'),
    ).toBeNull();

    const dayAndPk: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 1 }),
      ev(2, 'SPEECH', { seat: 2, text: '第一天发言', speechSource: 'speaker' }),
      ev(3, 'VOTE_REVEALED', { votes: [] }),
      ev(4, 'PHASE_CHANGED', { from: 'DAY_VOTE', to: 'DAY_PK_SPEECH' }),
      ev(5, 'SPEECH', { seat: 2, text: sameText, speechSource: 'uncertain' }),
    ];
    expect(
      previousSpeech({ day: 1, phase: 'DAY_PK_SPEECH', publicEvents: dayAndPk }, 'g'),
    ).toBeNull();

    const day2OnlySystem: EventEnvelope[] = [
      ...dayAndPk,
      ev(6, 'NIGHT_STARTED', { day: 2 }),
      ev(7, 'DAY_STARTED', { day: 2 }),
      ev(8, 'SPEECH', { seat: 4, text: sameText, speechSource: 'system' }),
      ev(9, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_SHERIFF_FINAL_SPEECH' }),
    ];
    expect(
      previousSpeech(
        { day: 2, phase: 'DAY_SPEECH', publicEvents: day2OnlySystem.slice(0, -1) },
        'g',
      ),
    ).toBeNull();
    expect(
      previousSpeech(
        { day: 2, phase: 'DAY_SHERIFF_FINAL_SPEECH', publicEvents: day2OnlySystem },
        'g',
      ),
    ).toBeNull();

    const lastWords: EventEnvelope[] = [
      ev(1, 'DAY_STARTED', { day: 1 }),
      ev(2, 'LAST_WORDS_STARTED', { day: 1, seats: [1, 2, 3], mode: 'first-night' }),
      ev(3, 'LAST_WORDS', { seat: 1, text: '首夜真实遗言', speechSource: 'speaker' }),
      ev(4, 'LAST_WORDS', { seat: 2, text: sameText, speechSource: 'system' }),
    ];
    expect(
      previousSpeech({ day: 1, phase: 'DAY_LAST_WORDS', publicEvents: lastWords }, 'g'),
    ).toEqual({ seq: 3, seat: 1, text: '首夜真实遗言' });

    const exileOnlyDegraded: EventEnvelope[] = [
      ...lastWords,
      ev(5, 'LAST_WORDS_STARTED', { day: 1, seats: [6, 7], mode: 'exile' }),
      ev(6, 'LAST_WORDS', { seat: 6, text: sameText, speechSource: 'system' }),
    ];
    expect(
      previousSpeech({ day: 1, phase: 'DAY_LAST_WORDS', publicEvents: exileOnlyDegraded }, 'g'),
    ).toBeNull();
  });

  it('在完整牌桌中，上一句跳过末尾代发与存疑，仅显示可靠原话或省略', async () => {
    const baseView: ProjectedContext = {
      self: { seat: 3, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_SPEECH',
      day: 1,
      aliveSeats: [1, 2, 3, 4, 5],
      deadSeats: [],
      publicEvents: [
        ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 1 }),
        ev(2, 'SPEECH', { seat: 1, text: sameText, speechSource: 'speaker' }),
        ev(3, 'SPEECH', { seat: 2, text: '代发内容不可引用', speechSource: 'system' }),
      ],
      privateEvents: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [],
      pending: 'speak',
    };
    const table = await tableAt('g', { seed: 1, version: 3, view: baseView });
    const form = within(screen.getByRole('form', { name: '发言区' }));
    const quote = form.getByLabelText('上一句');
    expect(quote.textContent).toContain('1 号');
    expect(quote.textContent).toContain(sameText);
    expect(quote.textContent).not.toContain('代发内容不可引用');

    // 若本轮此前只有代发和存疑，则完全省略上一句。
    await table.update({
      seed: 1,
      version: 4,
      view: {
        ...baseView,
        publicEvents: [
          ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 1 }),
          ev(2, 'SPEECH', { seat: 1, text: sameText, speechSource: 'system' }),
          ev(3, 'SPEECH', { seat: 2, text: sameText, speechSource: 'uncertain' }),
        ],
      },
    });
    expect(form.queryByLabelText('上一句')).toBeNull();
  });
});
