import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SFX_KINDS,
  SFX_STORAGE_KEY,
  playSfx,
  readSfxEnabled,
  resetSfxContextForTest,
  writeSfxEnabled,
} from '@client/audio/sfx';
import { GameMenu } from '@client/components/GameMenu';
import { shouldPlayActionTap, useGameSfx } from '@client/use-game-sfx';
import type { ProjectedContext } from '@shared/project';

/**
 * RFC-034 AC-8：Web Audio API 零外部资源轻音效合成、容错与开关控制。
 */

function createFakeAudioContextClass({
  initialState = 'running' as AudioContextState,
  rejectResume = false,
} = {}) {
  const oscillators: {
    type: string;
    frequency: {
      setValueAtTime: ReturnType<typeof vi.fn>;
      exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
    };
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }[] = [];
  const gains: { connect: ReturnType<typeof vi.fn> }[] = [];
  const resume = vi.fn(() =>
    rejectResume ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve(),
  );

  class FakeAudioContext {
    state: AudioContextState = initialState;
    currentTime = 0;
    destination = {};
    resume = resume;
    createOscillator = vi.fn(() => {
      const osc = {
        type: 'sine',
        frequency: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(osc);
      return osc;
    });
    createGain = vi.fn(() => {
      const gain = {
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
      gains.push(gain);
      return gain;
    });
  }

  return { FakeAudioContext, oscillators, gains, resume };
}

afterEach(() => {
  cleanup();
  resetSfxContextForTest();
  window.localStorage.removeItem(SFX_STORAGE_KEY);
  Reflect.deleteProperty(globalThis, 'AudioContext');
  Reflect.deleteProperty(globalThis, 'webkitAudioContext');
});

describe('RFC-034 AC-8 · Web Audio 轻音效合成与容错', () => {
  it('5 类音效全部通过原生 OscillatorNode + GainNode 合成发声', () => {
    const { FakeAudioContext, oscillators, gains } = createFakeAudioContextClass();
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });

    for (const kind of SFX_KINDS) {
      const beforeOsc = oscillators.length;
      const beforeGain = gains.length;
      expect(playSfx(kind, { enabled: true })).toBe(true);
      expect(oscillators.length, `${kind} 未创建振荡器`).toBeGreaterThan(beforeOsc);
      expect(gains.length, `${kind} 未创建增益节点`).toBeGreaterThan(beforeGain);
      expect(oscillators.at(-1)?.start).toHaveBeenCalledTimes(1);
      expect(oscillators.at(-1)?.stop).toHaveBeenCalledTimes(1);
    }
  });

  it('无 AudioContext 或 suspended / resume() 被拒时静默降级不抛错且不积压合成', async () => {
    expect(() => playSfx('dayBell')).not.toThrow();
    expect(playSfx('dayBell')).toBe(false);

    const { FakeAudioContext, oscillators, resume } = createFakeAudioContextClass({
      initialState: 'suspended',
      rejectResume: true,
    });
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });
    expect(() => playSfx('nightChime')).not.toThrow();
    expect(playSfx('nightChime')).toBe(false);
    expect(resume).toHaveBeenCalled();
    expect(oscillators).toHaveLength(0);
    await Promise.resolve();
  });

  it('关闭界面音效或总静音时 0 次播放，并持久化到 localStorage', () => {
    const { FakeAudioContext, oscillators } = createFakeAudioContextClass();
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });

    expect(playSfx('voteTap', { enabled: false })).toBe(false);
    expect(playSfx('hunterShot', { enabled: true, muted: true })).toBe(false);
    expect(oscillators).toHaveLength(0);

    expect(readSfxEnabled()).toBe(true);
    writeSfxEnabled(false);
    expect(readSfxEnabled()).toBe(false);
    writeSfxEnabled(true);
    expect(readSfxEnabled()).toBe(true);
  });

  it('ESC 菜单设置页提供「界面音效」独立开关且可切换', async () => {
    const user = userEvent.setup();
    const onSfxChange = vi.fn();
    render(
      <GameMenu
        open
        onClose={() => undefined}
        role="villager"
        phaseHint="提示"
        voiceOn
        onVoiceChange={() => undefined}
        autoAdvance
        onAutoAdvanceChange={() => undefined}
        sfxOn
        onSfxChange={onSfxChange}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '设置' }));
    const toggle = screen.getByRole('checkbox', { name: '界面音效' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await user.click(toggle);
    expect(onSfxChange).toHaveBeenCalledWith(false);
  });

  it('useGameSfx 独立锁住入夜风铃、天亮清钟、实枪/空枪开枪、终局翻牌、换局复位与静音门控', async () => {
    const user = userEvent.setup();
    const { FakeAudioContext, oscillators } = createFakeAudioContextClass();
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });

    function Harness({
      gameId = 'g1',
      theme,
      phase,
      voiceOn,
      publicEvents = [],
    }: {
      gameId?: string;
      theme: 'day' | 'night';
      phase: string;
      voiceOn: boolean;
      publicEvents?: { seq: number; type: string; visibleTo: 'public'; payload: unknown }[];
    }) {
      const display = { phase, publicEvents } as unknown as ProjectedContext;
      const { sfxOn, setSfxOn, triggerSfx } = useGameSfx({ gameId, theme, display, voiceOn });
      return (
        <>
          <button type="button" onClick={() => setSfxOn(!sfxOn)}>
            {sfxOn ? 'sfx-on' : 'sfx-off'}
          </button>
          <button type="button" onClick={() => triggerSfx('voteTap')}>
            tap
          </button>
        </>
      );
    }

    const baseEvents = [{ seq: 1, type: 'DAY_STARTED', visibleTo: 'public' as const, payload: {} }];
    const { rerender } = render(
      <Harness theme="day" phase="DAY_SPEECH" voiceOn publicEvents={baseEvents} />,
    );
    expect(oscillators).toHaveLength(0);

    // 1) 白天 → 黑夜：触发 nightChime（880 Hz 起始）
    rerender(<Harness theme="night" phase="NIGHT" voiceOn publicEvents={baseEvents} />);
    const afterNight = oscillators.length;
    expect(afterNight).toBe(2);
    expect(oscillators[0]?.frequency.setValueAtTime).toHaveBeenCalledWith(880, expect.any(Number));

    // 2) 黑夜 → 白天（N2 独立锁 P16）：触发 dayBell（587 Hz 起始，区别于 nightChime 的 880 Hz）
    rerender(<Harness theme="day" phase="DAY_SPEECH" voiceOn publicEvents={baseEvents} />);
    const afterDay = oscillators.length;
    expect(afterDay).toBe(afterNight + 2);
    expect(oscillators[afterNight]?.type).toBe('sine');
    expect(oscillators[afterNight]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      587,
      expect.any(Number),
    );

    // 3) 猎人放弃开枪（N1 target: null）：绝不播放枪声
    rerender(
      <Harness
        theme="day"
        phase="DAY_SPEECH"
        voiceOn
        publicEvents={[
          ...baseEvents,
          { seq: 4, type: 'HUNTER_SHOOT', visibleTo: 'public', payload: { target: null } },
        ]}
      />,
    );
    expect(oscillators).toHaveLength(afterDay);

    // 4) 猎人实枪命中（target: 3）：触发 hunterShot（sawtooth 260 Hz）
    rerender(
      <Harness
        theme="day"
        phase="DAY_SPEECH"
        voiceOn
        publicEvents={[
          ...baseEvents,
          { seq: 4, type: 'HUNTER_SHOOT', visibleTo: 'public', payload: { target: null } },
          { seq: 5, type: 'HUNTER_SHOOT', visibleTo: 'public', payload: { target: 3 } },
        ]}
      />,
    );
    const afterShot = oscillators.length;
    expect(afterShot).toBe(afterDay + 2);
    expect(oscillators[afterDay]?.type).toBe('sawtooth');

    // 5) 独立切入 FINISHED（N2 独立锁 P15）：触发 cardFlip（triangle 587 Hz）
    rerender(
      <Harness
        theme="day"
        phase="FINISHED"
        voiceOn
        publicEvents={[
          ...baseEvents,
          { seq: 4, type: 'HUNTER_SHOOT', visibleTo: 'public', payload: { target: null } },
          { seq: 5, type: 'HUNTER_SHOOT', visibleTo: 'public', payload: { target: 3 } },
        ]}
      />,
    );
    const afterCardFlip = oscillators.length;
    expect(afterCardFlip).toBe(afterShot + 2);
    expect(oscillators[afterShot]?.type).toBe('triangle');
    expect(oscillators[afterShot]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      587,
      expect.any(Number),
    );

    // 6) voteTap 手动触发（triangle 520 Hz）与动作落子判断
    expect(shouldPlayActionTap({ type: 'VOTE', target: 2 })).toBe(true);
    expect(shouldPlayActionTap({ type: 'SEER_CHECK', target: 3 })).toBe(true);
    expect(shouldPlayActionTap({ type: 'SPEECH', text: 'hi' })).toBe(false);
    expect(shouldPlayActionTap({ type: 'WOLF_CHAT', text: 'hi' })).toBe(false);
    await user.click(screen.getByRole('button', { name: 'tap' }));
    const afterTap = oscillators.length;
    expect(afterTap).toBe(afterCardFlip + 1);
    expect(oscillators[afterCardFlip]?.frequency.setValueAtTime).toHaveBeenCalledWith(
      520,
      expect.any(Number),
    );

    // 7) 切换新对局 gameId 时复位内部 ref，首帧渲染不误响
    rerender(<Harness gameId="g2" theme="night" phase="NIGHT" voiceOn publicEvents={baseEvents} />);
    expect(oscillators).toHaveLength(afterTap);

    // 8) 关闭「界面音效」后再次昼夜切换：0 次新增振荡器
    await user.click(screen.getByRole('button', { name: 'sfx-on' }));
    rerender(
      <Harness gameId="g2" theme="day" phase="DAY_SPEECH" voiceOn publicEvents={baseEvents} />,
    );
    expect(oscillators).toHaveLength(afterTap);

    // 9) 重新开启但总静音（voiceOn=false）时同样 0 次新增
    await user.click(screen.getByRole('button', { name: 'sfx-off' }));
    rerender(
      <Harness gameId="g2" theme="night" phase="NIGHT" voiceOn={false} publicEvents={baseEvents} />,
    );
    expect(oscillators).toHaveLength(afterTap);
  });
});
