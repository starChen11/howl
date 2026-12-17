import { describe, expect, it } from 'vitest';

import { PHASES } from '@shared/domain';
import { loadPhaseTimers, timeoutForPhase, type PhaseTimers } from '@server/config/phase-timers';
import { phaseTimer } from '@server/project/timer';

const NOW = 1_700_000_000_000;

function record(events: unknown[]) {
  return { events } as never;
}

function phaseChanged(to: string, ts: number) {
  return {
    type: 'PHASE_CHANGED',
    ts,
    payload: { from: 'X', to },
  };
}

describe('阶段倒计时（每个相位、跨天）', () => {
  it('第一夜从 GAME_STARTED 起算 100 秒', () => {
    const timer = phaseTimer(
      record([{ type: 'GAME_STARTED', ts: NOW - 5_000, payload: {} }]),
      'NIGHT_WOLF_CHAT',
      {},
      NOW,
    );
    expect(timer?.totalSeconds).toBe(100);
    expect(timer?.remainingSeconds).toBe(95);
  });

  it.each([
    ['NIGHT_WOLF_CHAT', 100],
    ['NIGHT_WOLVES', 20],
    ['NIGHT_WOLF_RUNOFF', 20],
    ['NIGHT_SEER', 120],
    ['NIGHT_WITCH', 120],
    ['NIGHT_HUNTER_SHOOT', 120],
    ['DAY_SPEECH', 120],
    ['DAY_PK_SPEECH', 120],
    ['DAY_VOTE', 120],
    ['DAY_VOTE_RUNOFF', 120],
    ['DAY_HUNTER_SHOOT', 120],
    ['DAY_LAST_WORDS', 120],
    ['DAY_SHERIFF_SIGNUP', 120],
    ['DAY_SHERIFF_SPEECH', 120],
    ['DAY_SHERIFF_WITHDRAW', 120],
    ['DAY_SHERIFF_VOTE', 120],
    ['DAY_SHERIFF_PK', 120],
    ['DAY_SHERIFF_RUNOFF', 120],
    ['DAY_BADGE_TRANSFER', 120],
    ['DAY_SHERIFF_ORDER', 120],
    ['DAY_SHERIFF_FINAL_SPEECH', 120],
  ])('%s 有倒计时且上限为 %i 秒', (phase, total) => {
    const timer = phaseTimer(record([phaseChanged(phase, NOW - 3_000)]), phase, {}, NOW);
    expect(timer).not.toBeNull();
    expect(timer?.totalSeconds).toBe(total);
    expect(timer?.remainingSeconds).toBe(total - 3);
  });

  it.each([
    'NIGHT_RESOLVE',
    'DAY_SHERIFF_RESULT',
    'DAY_ANNOUNCE',
    'DAY_LYNCH',
    'FINISHED',
    'LOBBY',
  ])('%s 是自动/终局相位，不显示倒计时', (phase) => {
    expect(phaseTimer(record([phaseChanged(phase, NOW)]), phase, {}, NOW)).toBeNull();
  });

  it('21 个有时长的相位与 6 个自动相位恰好覆盖全部 27 个 PHASES', () => {
    const timed = [
      'NIGHT_WOLF_CHAT',
      'NIGHT_WOLVES',
      'NIGHT_WOLF_RUNOFF',
      'NIGHT_SEER',
      'NIGHT_WITCH',
      'NIGHT_HUNTER_SHOOT',
      'DAY_SPEECH',
      'DAY_PK_SPEECH',
      'DAY_VOTE',
      'DAY_VOTE_RUNOFF',
      'DAY_HUNTER_SHOOT',
      'DAY_LAST_WORDS',
      'DAY_SHERIFF_SIGNUP',
      'DAY_SHERIFF_SPEECH',
      'DAY_SHERIFF_WITHDRAW',
      'DAY_SHERIFF_VOTE',
      'DAY_SHERIFF_PK',
      'DAY_SHERIFF_RUNOFF',
      'DAY_BADGE_TRANSFER',
      'DAY_SHERIFF_ORDER',
      'DAY_SHERIFF_FINAL_SPEECH',
    ];
    const auto = [
      'NIGHT_RESOLVE',
      'DAY_SHERIFF_RESULT',
      'DAY_ANNOUNCE',
      'DAY_LYNCH',
      'FINISHED',
      'LOBBY',
    ];
    expect([...timed, ...auto].sort()).toEqual([...PHASES].sort());
  });

  it('同一天的第二夜用新的 PHASE_CHANGED 起点，不沿用第一夜（默认 100 秒）', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('NIGHT_WOLF_CHAT', NOW - 80_000),
        { type: 'DAY_STARTED', ts: NOW - 60_000, payload: {} },
        phaseChanged('DAY_SPEECH', NOW - 60_000),
        phaseChanged('DAY_VOTE', NOW - 40_000),
        phaseChanged('DAY_LYNCH', NOW - 30_000),
        phaseChanged('NIGHT_WOLF_CHAT', NOW - 5_000),
      ]),
      'NIGHT_WOLF_CHAT',
      {},
      NOW,
    );
    expect(timer?.remainingSeconds).toBe(95);
  });
});

describe('RFC-025 · 语音门闸后的真人回合计时', () => {
  it('startedAtOverride 让计时从放行时刻重新开始，不计入此前语音时间', () => {
    const rec = record([phaseChanged('DAY_SPEECH', NOW - 60_000)]);
    const beforeVoice = phaseTimer(rec, 'DAY_SPEECH', {}, NOW);
    expect(beforeVoice?.remainingSeconds).toBe(60);

    // 语音播完、阻塞解除后，调用方把起点覆盖为 1 秒前：应回到 119 秒。
    const afterVoice = phaseTimer(rec, 'DAY_SPEECH', {}, NOW, NOW - 1_000);
    expect(afterVoice?.remainingSeconds).toBe(119);
  });
});

describe('RFC-021 · 环境变量覆盖', () => {
  const ORIGINAL_TIMER_ENV = [
    ['NIGHT_WOLF_CHAT', 'HOWL_WOLF_CHAT_MS', 'wolfChatMs', 100_000],
    ['NIGHT_WOLVES', 'HOWL_WOLF_VOTE_MS', 'wolfVoteMs', 20_000],
    ['NIGHT_SEER', 'HOWL_SEER_MS', 'seerMs', 120_000],
    ['NIGHT_WITCH', 'HOWL_WITCH_MS', 'witchMs', 120_000],
    ['NIGHT_HUNTER_SHOOT', 'HOWL_HUNTER_SHOOT_MS', 'hunterShootMs', 120_000],
    ['DAY_SPEECH', 'HOWL_DAY_SPEECH_MS', 'daySpeechMs', 120_000],
    ['DAY_PK_SPEECH', 'HOWL_PK_SPEECH_MS', 'pkSpeechMs', 120_000],
    ['DAY_VOTE', 'HOWL_DAY_VOTE_MS', 'dayVoteMs', 120_000],
    ['DAY_VOTE_RUNOFF', 'HOWL_DAY_VOTE_RUNOFF_MS', 'dayVoteRunoffMs', 120_000],
  ] as const satisfies readonly (readonly [string, string, keyof PhaseTimers, number])[];

  it('默认值全部是原来的两倍', () => {
    const timers = loadPhaseTimers({});
    for (const [, , key, defaultMs] of ORIGINAL_TIMER_ENV) {
      expect(timers[key]).toBe(defaultMs);
    }
    expect(timers.sheriffSignupMs).toBe(120_000);
    expect(timers.sheriffSpeechMs).toBe(120_000);
    expect(timers.sheriffWithdrawMs).toBe(120_000);
    expect(timers.sheriffVoteMs).toBe(120_000);
    expect(timers.sheriffPkMs).toBe(120_000);
    expect(timers.sheriffRunoffMs).toBe(120_000);
    expect(timers.badgeTransferMs).toBe(120_000);
    expect(timers.sheriffOrderMs).toBe(120_000);
    expect(timers.sheriffFinalSpeechMs).toBe(120_000);
    expect(timers.lastWordsMs).toBe(120_000);
  });

  it.each(ORIGINAL_TIMER_ENV)(
    '%s 读取 %s 并作用于 timeoutForPhase 与 phaseTimer',
    (phase, envName, key) => {
      const env = { [envName]: '37000' } as NodeJS.ProcessEnv;
      const timers = loadPhaseTimers(env);
      expect(timers[key]).toBe(37000);
      expect(timeoutForPhase(phase, timers)).toBe(37000);

      const timer = phaseTimer(record([phaseChanged(phase, NOW - 1_000)]), phase, env, NOW);
      expect(timer?.totalSeconds).toBe(37);
      expect(timer?.remainingSeconds).toBe(36);
    },
  );

  it('NIGHT_WOLF_RUNOFF / DAY_HUNTER_SHOOT 复用同一个 env', () => {
    expect(
      timeoutForPhase('NIGHT_WOLF_RUNOFF', loadPhaseTimers({ HOWL_WOLF_VOTE_MS: '37000' })),
    ).toBe(37000);
    expect(
      timeoutForPhase('DAY_HUNTER_SHOOT', loadPhaseTimers({ HOWL_HUNTER_SHOOT_MS: '37000' })),
    ).toBe(37000);
  });

  it.each(ORIGINAL_TIMER_ENV)('%s 的 %s 非法值明确报错', (_phase, envName) => {
    expect(() => loadPhaseTimers({ [envName]: 'abc' } as NodeJS.ProcessEnv)).toThrow(
      new RegExp(envName),
    );
    expect(() => loadPhaseTimers({ [envName]: '0' } as NodeJS.ProcessEnv)).toThrow(
      new RegExp(envName),
    );
    expect(() => loadPhaseTimers({ [envName]: '-5' } as NodeJS.ProcessEnv)).toThrow(
      new RegExp(envName),
    );
  });

  it('单个环境变量会同时改变倒计时上限', () => {
    const timer = phaseTimer(
      record([phaseChanged('DAY_SPEECH', NOW - 1_000)]),
      'DAY_SPEECH',
      { HOWL_DAY_SPEECH_MS: '30000' } as NodeJS.ProcessEnv,
      NOW,
    );
    expect(timer?.totalSeconds).toBe(30);
    expect(timer?.remainingSeconds).toBe(29);

    const lastWords = phaseTimer(
      record([phaseChanged('DAY_LAST_WORDS', NOW - 1_000)]),
      'DAY_LAST_WORDS',
      { HOWL_LAST_WORDS_MS: '45000' } as NodeJS.ProcessEnv,
      NOW,
    );
    expect(lastWords?.totalSeconds).toBe(45);
    expect(lastWords?.remainingSeconds).toBe(44);
  });

  it('非法值明确报错，不静默回退', () => {
    expect(() => loadPhaseTimers({ HOWL_LAST_WORDS_MS: 'abc' })).toThrow(/HOWL_LAST_WORDS_MS/);
    expect(() => loadPhaseTimers({ HOWL_LAST_WORDS_MS: '0' })).toThrow(/HOWL_LAST_WORDS_MS/);
  });
});

describe('RFC-021 · PK / 重投只取各自相位配置', () => {
  it('DAY_PK_SPEECH 只读 HOWL_PK_SPEECH_MS，不读 HOWL_DAY_SPEECH_MS', () => {
    const env = {
      HOWL_DAY_SPEECH_MS: '30000',
      HOWL_PK_SPEECH_MS: '37000',
    } as NodeJS.ProcessEnv;
    const timers = loadPhaseTimers(env);
    expect(timeoutForPhase('DAY_SPEECH', timers)).toBe(30000);
    expect(timeoutForPhase('DAY_PK_SPEECH', timers)).toBe(37000);

    const pk = phaseTimer(
      record([phaseChanged('DAY_PK_SPEECH', NOW - 1_000)]),
      'DAY_PK_SPEECH',
      env,
      NOW,
    );
    expect(pk?.totalSeconds).toBe(37);
    expect(pk?.remainingSeconds).toBe(36);
  });

  it('DAY_VOTE_RUNOFF 只读 HOWL_DAY_VOTE_RUNOFF_MS，不读 HOWL_DAY_VOTE_MS', () => {
    const env = {
      HOWL_DAY_VOTE_MS: '30000',
      HOWL_DAY_VOTE_RUNOFF_MS: '37000',
    } as NodeJS.ProcessEnv;
    const timers = loadPhaseTimers(env);
    expect(timeoutForPhase('DAY_VOTE', timers)).toBe(30000);
    expect(timeoutForPhase('DAY_VOTE_RUNOFF', timers)).toBe(37000);

    const runoff = phaseTimer(
      record([phaseChanged('DAY_VOTE_RUNOFF', NOW - 1_000)]),
      'DAY_VOTE_RUNOFF',
      env,
      NOW,
    );
    expect(runoff?.totalSeconds).toBe(37);
    expect(runoff?.remainingSeconds).toBe(36);
  });
});

describe('RFC-022 · 警长相位倒计时可配置', () => {
  const SHERIFF_TIMER_ENV = [
    ['DAY_SHERIFF_SIGNUP', 'HOWL_SHERIFF_SIGNUP_MS', 'sheriffSignupMs'],
    ['DAY_SHERIFF_SPEECH', 'HOWL_SHERIFF_SPEECH_MS', 'sheriffSpeechMs'],
    ['DAY_SHERIFF_WITHDRAW', 'HOWL_SHERIFF_WITHDRAW_MS', 'sheriffWithdrawMs'],
    ['DAY_SHERIFF_VOTE', 'HOWL_SHERIFF_VOTE_MS', 'sheriffVoteMs'],
    ['DAY_SHERIFF_PK', 'HOWL_SHERIFF_PK_MS', 'sheriffPkMs'],
    ['DAY_SHERIFF_RUNOFF', 'HOWL_SHERIFF_RUNOFF_MS', 'sheriffRunoffMs'],
    ['DAY_BADGE_TRANSFER', 'HOWL_BADGE_TRANSFER_MS', 'badgeTransferMs'],
    ['DAY_SHERIFF_ORDER', 'HOWL_SHERIFF_ORDER_MS', 'sheriffOrderMs'],
    ['DAY_SHERIFF_FINAL_SPEECH', 'HOWL_SHERIFF_FINAL_SPEECH_MS', 'sheriffFinalSpeechMs'],
  ] as const satisfies readonly (readonly [string, string, keyof PhaseTimers])[];

  it.each(SHERIFF_TIMER_ENV)(
    '%s 读取 %s 并作用于 timeoutForPhase 与 phaseTimer',
    (phase, envName, key) => {
      const env = { [envName]: '37000' } as NodeJS.ProcessEnv;
      const timers = loadPhaseTimers(env);
      expect(timers[key]).toBe(37000);
      expect(timeoutForPhase(phase, timers)).toBe(37000);

      const timer = phaseTimer(record([phaseChanged(phase, NOW - 1_000)]), phase, env, NOW);
      expect(timer?.totalSeconds).toBe(37);
      expect(timer?.remainingSeconds).toBe(36);
    },
  );

  it.each(SHERIFF_TIMER_ENV)('%s 的 %s 非法值明确报错', (_phase, envName) => {
    expect(() => loadPhaseTimers({ [envName]: 'abc' } as NodeJS.ProcessEnv)).toThrow(
      new RegExp(envName),
    );
    expect(() => loadPhaseTimers({ [envName]: '0' } as NodeJS.ProcessEnv)).toThrow(
      new RegExp(envName),
    );
    expect(() => loadPhaseTimers({ [envName]: '-5' } as NodeJS.ProcessEnv)).toThrow(
      new RegExp(envName),
    );
  });
});

describe('白天发言按「当前发言人」重新计时', () => {
  it('同一白天阶段内，上一位说完后剩余时间回到 120 秒', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('DAY_SPEECH', NOW - 100_000),
        { type: 'SPEECH_SKIPPED', ts: NOW - 5_000, payload: { seat: 3 } },
      ]),
      'DAY_SPEECH',
      {},
      NOW,
    );
    expect(timer?.totalSeconds).toBe(120);
    expect(timer?.remainingSeconds).toBe(115);
  });
});

describe('PK 发言按「当前发言人」重新计时', () => {
  it('每位并列者发言后重新拿满自己的 HOWL_PK_SPEECH_MS', () => {
    const env = { HOWL_PK_SPEECH_MS: '37000' } as NodeJS.ProcessEnv;
    const start = phaseChanged('DAY_PK_SPEECH', NOW - 100_000);
    const first = { type: 'SPEECH', ts: NOW - 20_000, payload: { seat: 2, text: '我先说。' } };
    const second = { type: 'SPEECH', ts: NOW - 5_000, payload: { seat: 5, text: '该我了。' } };

    const afterFirst = phaseTimer(record([start, first]), 'DAY_PK_SPEECH', env, NOW);
    expect(afterFirst?.totalSeconds).toBe(37);
    expect(afterFirst?.remainingSeconds).toBe(17);

    const afterSecond = phaseTimer(record([start, first, second]), 'DAY_PK_SPEECH', env, NOW);
    expect(afterSecond?.totalSeconds).toBe(37);
    expect(afterSecond?.remainingSeconds).toBe(32);
  });

  it('跳过也结束这一位，下一位从头计时', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('DAY_PK_SPEECH', NOW - 100_000),
        { type: 'SPEECH_SKIPPED', ts: NOW - 5_000, payload: { seat: 2 } },
      ]),
      'DAY_PK_SPEECH',
      {},
      NOW,
    );
    expect(timer?.remainingSeconds).toBe(115);
  });
});

describe('警长竞选发言按「当前发言人」重新计时', () => {
  it('上一位说完后，SHERIFF_SPEECH 是该发言人的新起点', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('DAY_SHERIFF_SPEECH', NOW - 100_000),
        { type: 'SHERIFF_SPEECH', ts: NOW - 5_000, payload: { seat: 3, text: '请投我。' } },
      ]),
      'DAY_SHERIFF_SPEECH',
      {},
      NOW,
    );
    expect(timer?.totalSeconds).toBe(120);
    expect(timer?.remainingSeconds).toBe(115);
  });
});

describe('遗言按「当前发言人」重新计时', () => {
  it('上一位说完后剩余时间回到 120 秒', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('DAY_LAST_WORDS', NOW - 100_000),
        { type: 'LAST_WORDS', ts: NOW - 5_000, payload: { seat: 6, text: '我先走' } },
      ]),
      'DAY_LAST_WORDS',
      {},
      NOW,
    );
    expect(timer?.totalSeconds).toBe(120);
    expect(timer?.remainingSeconds).toBe(115);
  });

  it('跳过也会重置下一位的倒计时', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('DAY_LAST_WORDS', NOW - 100_000),
        { type: 'LAST_WORDS_SKIPPED', ts: NOW - 20_000, payload: { seat: 6 } },
      ]),
      'DAY_LAST_WORDS',
      {},
      NOW,
    );
    expect(timer?.remainingSeconds).toBe(100);
  });
});

describe('同时投票共用一次倒计时', () => {
  it('已过 90 秒时剩余 30 秒，不因前面的人投票而重置', () => {
    const timer = phaseTimer(
      record([
        phaseChanged('DAY_VOTE', NOW - 90_000),
        {
          type: 'VOTE_CAST',
          ts: NOW - 3_000,
          payload: { seat: 2, target: 5 },
        },
      ]),
      'DAY_VOTE',
      {},
      NOW,
    );
    expect(timer?.remainingSeconds).toBe(30);
  });
});
