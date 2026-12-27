import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameViewResponse } from '@client/api';
import { announcementsFrom } from '@client/voice';
import type { EventEnvelope } from '@shared/events';
import type { ProjectedContext } from '@shared/project';
import { closeResults, poll, speechOutput, tableAt } from './handoff-table';

const SAME_TEXT = '我先过。';
const FORGED_TEXT = '【系统代发】我先过。';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function makeView(
  partial: Partial<ProjectedContext> = {},
  version = 10,
  voiceTts = true,
): GameViewResponse {
  return {
    version,
    seed: 13,
    voiceTts,
    ai: { mode: 'model', model: 'deepseek-flash' },
    timer: { phase: partial.phase ?? 'DAY_VOTE', totalSeconds: 120, remainingSeconds: 90 },
    view: {
      self: { seat: 1, role: 'villager', alive: true, personaId: null },
      phase: 'DAY_VOTE',
      day: 1,
      aliveSeats: [1, 2, 3, 4, 5, 6, 7],
      deadSeats: [8, 9],
      publicEvents: [],
      privateEvents: [],
      knowledge: {
        teammates: [],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      legalTargets: [2, 3, 4, 5, 6, 7, 'abstain'],
      pending: 'vote',
      ...partial,
    } as ProjectedContext,
  };
}

function ev(
  seq: number,
  type: EventEnvelope['type'],
  payload: Record<string, unknown>,
  visibleTo: EventEnvelope['visibleTo'] = 'public',
  gameId = 'g-src',
): EventEnvelope {
  return { gameId, seq, ts: seq, type, visibleTo, payload };
}

function installFakeAudio() {
  const audios: FakeAudio[] = [];
  class FakeAudio {
    src: string;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    play = vi.fn(async () => undefined);
    pause = vi.fn();
    constructor(src: string) {
      this.src = src;
      audios.push(this);
    }
  }
  vi.stubGlobal('Audio', FakeAudio);
  class FakeUrl extends URL {
    static override createObjectURL = vi.fn(() => `blob:src-${audios.length}`);
    static override revokeObjectURL = vi.fn();
  }
  vi.stubGlobal('URL', FakeUrl);
  return audios;
}

describe('RFC-035 AC-1 / AC-3 · 校验 speechSource 与同局原序号', () => {
  it('六阶段混排只把同局真实原话入队，排除系统代发、存疑、主动跳过、跨局与关联故障', () => {
    const publicEvents: EventEnvelope[] = [
      ev(2, 'SHERIFF_SPEECH', { seat: 2, text: SAME_TEXT, speechSource: 'system' }),
      ev(3, 'SHERIFF_SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'speaker' }),
      ev(4, 'SHERIFF_SPEECH_SKIPPED', { seat: 4 }),
      ev(5, 'SHERIFF_SPEECH', { seat: 5, text: SAME_TEXT, speechSource: 'uncertain' }),
      ev(6, 'SPEECH', { seat: 2, text: FORGED_TEXT, speechSource: 'speaker' }),
      ev(7, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'system' }),
      ev(8, 'SPEECH_SKIPPED', { seat: 4 }),
      ev(9, 'SPEECH', { seat: 5, text: SAME_TEXT }),
      ev(10, 'DEGRADED', {
        seat: 5,
        phase: 'DAY_PK_SPEECH',
        speechSeq: 9,
        fallbackText: SAME_TEXT,
      }),
      ev(11, 'SPEECH', { seat: 6, text: SAME_TEXT, speechSource: 'speaker' }),
      ev(12, 'SPEECH', { seat: 7, text: '跨局干扰', speechSource: 'speaker' }, 'public', 'other'),
      ev(13, 'LAST_WORDS', { seat: 8, text: SAME_TEXT, speechSource: 'system' }),
      ev(14, 'LAST_WORDS_SKIPPED', { seat: 9 }),
      ev(15, 'LAST_WORDS', { seat: 8, text: SAME_TEXT, speechSource: 'speaker' }),
    ];
    const queue = announcementsFrom(makeView({ publicEvents }).view, 1, 'g-src');
    expect(queue.map((item) => [item.seq, item.seat, item.text])).toEqual([
      [3, 3, SAME_TEXT],
      [6, 2, FORGED_TEXT],
      [11, 6, SAME_TEXT],
      [15, 8, SAME_TEXT],
    ]);
  });

  it('纯系统代发与存疑短句到达投票轮时零预取、零合成、零朗读，仍受结果弹窗阻塞', async () => {
    const { spoken } = speechOutput();
    const audios = installFakeAudio();
    const start = makeView({ phase: 'DAY_SPEECH', pending: null, legalTargets: [] }, 1);
    const table = await tableAt('g-src', start);
    table.client.voiceAudio.mockResolvedValue(new Blob(['mp3'], { type: 'audio/mpeg' }));

    await table.update(
      makeView(
        {
          phase: 'DAY_VOTE',
          pending: 'vote',
          publicEvents: [
            ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [8], speechStartSeat: 2 }),
            ev(2, 'SPEECH', { seat: 2, text: SAME_TEXT, speechSource: 'system' }),
            ev(3, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'uncertain' }),
            ev(4, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_VOTE' }),
            ev(5, 'DEGRADED', {
              seat: 2,
              phase: 'DAY_SPEECH',
              reason: 'timeout',
              speechSeq: 2,
              fallbackText: SAME_TEXT,
            }),
          ],
        },
        5,
      ),
    );
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(table.client.turnStatus.mock.calls.at(-1)?.[1]).toBe('blocked');
    expect(table.client.voiceAudio).not.toHaveBeenCalled();
    expect(audios).toHaveLength(0);
    expect(spoken).toEqual([]);
    closeResults();
    expect(screen.getByRole('button', { name: '投 2 号' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '弃权' })).toBeTruthy();
    expect(table.client.turnStatus.mock.calls.at(-1)?.[1]).toBe('ready');
    expect(table.client.voiceAudio).not.toHaveBeenCalled();
    expect(
      table.client.voiceStatus.mock.calls.filter(([, status]) => status === 'playing'),
    ).toEqual([]);
    const rows = table.container.querySelectorAll('.feed__line');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('系统代发');
    expect(rows[0]?.textContent).toContain('（模型降级）');
    expect(rows[1]?.textContent).toContain('来源存疑');
  });

  it('混排队列只预取和播报真实原话，支持手动推进、静音、快进、重开与弹窗顺序', async () => {
    const { spoken } = speechOutput();
    const audios = installFakeAudio();
    const start = makeView({ phase: 'DAY_SPEECH', pending: null, legalTargets: [] }, 1);
    const table = await tableAt('g-src', start);
    table.client.voiceAudio.mockResolvedValue(new Blob(['mp3'], { type: 'audio/mpeg' }));

    const mixed = makeView(
      {
        phase: 'DAY_VOTE',
        pending: 'vote',
        publicEvents: [
          ev(1, 'DAY_STARTED', { day: 1, diedLastNight: [], speechStartSeat: 2 }),
          ev(2, 'SPEECH', { seat: 2, text: SAME_TEXT, speechSource: 'system' }),
          ev(3, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'speaker' }),
          ev(4, 'SPEECH', { seat: 4, text: SAME_TEXT, speechSource: 'uncertain' }),
          ev(5, 'SPEECH', { seat: 5, text: FORGED_TEXT, speechSource: 'speaker' }),
          ev(6, 'SPEECH', { seat: 6, text: SAME_TEXT, speechSource: 'system' }),
        ],
      },
      6,
    );
    await table.update(mixed);
    await poll(0);
    expect(table.client.voiceAudio.mock.calls.map(([, seq]) => seq)).toEqual([3, 5]);
    expect(audios).toHaveLength(1);
    expect(spoken).toEqual([]);
    closeResults();
    fireEvent.click(screen.getByRole('button', { name: '自动推进' }));
    const stage = screen.getByRole('region', { name: '当前发言' });
    expect(stage.textContent).toContain('还有 1 条');
    expect(table.container.querySelector('.status')?.textContent).toMatch(/3 号播报中.*你待接手/);
    expect(screen.queryByRole('button', { name: '投 2 号' })).toBeNull();
    act(() => audios[0]?.onended?.());
    await poll(0);
    expect(stage.getAttribute('data-seq')).toBe('3');
    expect(table.client.turnStatus.mock.calls.map(([, s]) => s)).not.toContain('ready');
    fireEvent.click(screen.getByRole('button', { name: '下一条' }));
    await poll(0);
    expect(stage.getAttribute('data-seq')).toBe('5');
    expect(stage.textContent).toContain('还有 0 条');
    expect(table.client.turnStatus.mock.calls.map(([, s]) => s)).not.toContain('ready');
    fireEvent.click(screen.getByRole('button', { name: '静音' }));
    expect(screen.getByRole('button', { name: '投 2 号' })).toBeTruthy();
    expect(table.client.turnStatus.mock.calls.at(-1)?.[1]).toBe('ready');
    const seqs = Array.from(table.container.querySelectorAll('.feed__line'), (el) =>
      Number(el.getAttribute('data-seq')),
    );
    expect(seqs).toEqual([2, 3, 4, 5, 6]);
    fireEvent.click(screen.getByRole('button', { name: '开启语音' }));
    await poll(0);
    const extra = ev(7, 'SPEECH', { seat: 7, text: SAME_TEXT, speechSource: 'system' });
    await table.update(
      makeView({ ...mixed.view, publicEvents: [...mixed.view.publicEvents, extra] }, 7),
    );
    expect(table.client.voiceAudio.mock.calls.map(([, seq]) => seq)).toEqual([3, 5]);
    expect(screen.getByRole('button', { name: '投 2 号' })).toBeTruthy();
    expect(table.client.submit).not.toHaveBeenCalled();
  });

  it('首帧流式残句被系统代发或直达降级替换后，不留残字、不播报且快照合并无重复', async () => {
    const { spoken } = speechOutput();
    const start = makeView({ phase: 'DAY_SPEECH', pending: null, legalTargets: [] }, 10, false);
    const table = await tableAt('g-src', start);

    table.emit({ type: 'thinking', id: 11, seat: 3 });
    table.emit({ type: 'delta', id: 11, seat: 3, text: '失败残句' });
    expect(screen.getByRole('region', { name: '当前发言' }).textContent).toContain('失败残句');
    table.emit({ type: 'done', id: 11, seat: 3, text: SAME_TEXT, speechSource: 'system' });
    expect(screen.queryByText('失败残句')).toBeNull();
    expect(screen.queryByRole('region', { name: '当前发言' })).toBeNull();
    expect(spoken).toEqual([]);
    const feed = screen.getByRole('region', { name: '讨论内容' });
    const row = within(feed).getByText(SAME_TEXT).closest('li');
    expect(row?.textContent).toContain('系统代发');
    expect(row?.textContent).toContain('（模型降级）');

    table.emit({
      type: 'degraded',
      id: 13,
      seat: 3,
      phase: 'DAY_SPEECH',
      reason: 'timeout',
      fallbackText: SAME_TEXT,
      speechSeq: 11,
      consecutive: 1,
    });
    await table.update(
      makeView(
        {
          phase: 'DAY_VOTE',
          pending: 'vote',
          publicEvents: [
            ev(11, 'SPEECH', { seat: 3, text: SAME_TEXT, speechSource: 'system' }),
            ev(12, 'PHASE_CHANGED', { from: 'DAY_SPEECH', to: 'DAY_VOTE' }),
            ev(13, 'DEGRADED', {
              seat: 3,
              phase: 'DAY_SPEECH',
              reason: 'timeout',
              speechSeq: 11,
              fallbackText: SAME_TEXT,
            }),
          ],
        },
        13,
        false,
      ),
    );
    expect(table.container.querySelectorAll('.feed__line')).toHaveLength(1);
    expect(table.container.querySelector('.feed__line')?.getAttribute('data-seq')).toBe('11');
    expect(spoken).toEqual([]);
    expect(screen.getByRole('button', { name: '投 3 号' })).toBeTruthy();

    table.emit({ type: 'delta', id: 14, seat: 4, text: '另一段残句' });
    table.emit({
      type: 'degraded',
      id: 15,
      seat: 4,
      phase: 'DAY_SPEECH',
      reason: 'model-error',
      fallbackText: '再看一轮。',
      speechSeq: 14,
      consecutive: 2,
    });
    expect(screen.queryByText('另一段残句')).toBeNull();
    expect(within(feed).getByText('再看一轮。').closest('li')?.textContent).toContain('系统代发');
  });
});

describe('RFC-035 AC-8 · 私密故障权限与狼出局默认观战隔离', () => {
  it('无权者收到私密故障（投影误标公开或 SSE 连续 3 次）时零泄漏、不告警、不播报', async () => {
    const { spoken } = speechOutput();
    const start = makeView(
      {
        self: { seat: 1, role: 'villager', alive: true, personaId: null },
        phase: 'NIGHT',
        pending: null,
        legalTargets: [],
      },
      1,
      false,
    );
    const table = await tableAt('g-src', start);
    const privateFaults: EventEnvelope[] = [
      ev(2, 'DEGRADED', {
        seat: 3,
        phase: 'NIGHT_WOLF_CHAT',
        reason: 'timeout',
        fallbackText: '私密狼聊',
      }),
      ev(3, 'DEGRADED', { seat: 4, phase: 'NIGHT_SEER', reason: 'timeout' }),
      ev(4, 'DEGRADED', { seat: 5, phase: 'NIGHT_WITCH', reason: 'model-error' }),
      ev(5, 'DEGRADED', { seat: 6, phase: 'NIGHT_HUNTER_SHOOT', reason: 'timeout' }),
      ev(6, 'DEGRADED', { seat: 7, phase: 'DAY_VOTE', reason: 'timeout' }),
    ];
    await table.update(makeView({ ...start.view, publicEvents: privateFaults }, 6, false));

    for (const [id, seat, phase] of [
      [7, 3, 'NIGHT_WOLF_CHAT'],
      [8, 4, 'NIGHT_SEER'],
      [9, 5, 'NIGHT_WITCH'],
      [10, 7, 'DAY_VOTE'],
    ] as const) {
      table.emit({
        type: 'degraded',
        id,
        seat,
        phase,
        reason: 'timeout',
        fallbackText: '绝密文本',
        consecutive: 3,
      });
    }

    const body = table.container.textContent ?? '';
    for (const forbidden of ['私密狼聊', '绝密文本', '模型不稳定', '补位']) {
      expect(body).not.toContain(forbidden);
    }
    expect(table.container.querySelector('.status__fallback')).toBeNull();
    expect(table.container.querySelectorAll('.feed__line')).toHaveLength(0);
    expect(spoken).toEqual([]);
  });

  it('狼队故障只在获授权狼队记录可见；狼出局默认观战不外放、不自动提示，仍可主动回查', async () => {
    const { spoken, cancel } = speechOutput();
    const chat = (seq: number, text: string) =>
      ev(seq, 'WOLF_CHAT_POSTED', { seat: 4, text, round: 'night-chat' }, 'wolves');
    const fault = (seq: number, seat: number, reason: string) =>
      ev(seq, 'DEGRADED', { seat, phase: 'NIGHT_WOLF_CHAT', reason }, 'wolves');
    const wolfSelf = { seat: 1, role: 'wolf', alive: true, personaId: null } as const;
    const start = makeView(
      { self: wolfSelf, phase: 'NIGHT', pending: 'chat', legalTargets: [] },
      1,
      false,
    );
    const table = await tableAt('g-src', start);
    const firstBatch = [chat(2, '今晚刀 6 号。'), fault(3, 5, 'timeout')];
    await table.update(makeView({ ...start.view, privateEvents: firstBatch }, 3, false));
    expect(spoken.map((line) => line.text)).toEqual(['今晚刀 6 号。']);
    expect(screen.getByRole('region', { name: '当前发言' }).textContent).toContain('还有 0 条');
    await table.update(
      makeView(
        {
          ...start.view,
          self: { ...wolfSelf, alive: false },
          aliveSeats: [2, 3, 4, 5, 6, 7],
          deadSeats: [1, 8, 9],
          pending: null,
          privateEvents: [...firstBatch, chat(4, '出局后新私聊。'), fault(5, 4, 'model-error')],
        },
        5,
        false,
      ),
    );
    expect(cancel).toHaveBeenCalled();
    expect(table.container.querySelector('.status__fallback')).toBeNull();
    expect(table.container.textContent).not.toContain('出局后新私聊。');
    expect(table.container.textContent).not.toContain('讨论补位');
    fireEvent.click(screen.getByRole('tab', { name: /狼队讨论/ }));
    expect(table.container.textContent).toContain('出局后新私聊。');
    expect(table.container.textContent).toContain('讨论补位');
    fireEvent.click(screen.getByRole('button', { name: '收起记录' }));
    fireEvent.click(screen.getByRole('button', { name: /展开记录/ }));
    expect(table.container.textContent).not.toContain('出局后新私聊。');
    expect(spoken).toHaveLength(1);
  });
});
