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
import { useGameSfx } from '@client/use-game-sfx';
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

  it('无 AudioContext 或 resume() 被拒时静默降级不抛错', async () => {
    expect(() => playSfx('dayBell')).not.toThrow();
    expect(playSfx('dayBell')).toBe(false);

    const { FakeAudioContext, resume } = createFakeAudioContextClass({
      initialState: 'suspended',
      rejectResume: true,
    });
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });
    expect(() => playSfx('nightChime')).not.toThrow();
    expect(resume).toHaveBeenCalledTimes(1);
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

  it('useGameSfx 在昼夜切换、开枪与终局自动发声，关闭开关或静音后 0 次播放', async () => {
    const user = userEvent.setup();
    const { FakeAudioContext, oscillators } = createFakeAudioContextClass();
    Object.defineProperty(globalThis, 'AudioContext', {
      configurable: true,
      value: FakeAudioContext,
    });

    function Harness({
      theme,
      phase,
      voiceOn,
      publicEvents = [],
    }: {
      theme: 'day' | 'night';
      phase: string;
      voiceOn: boolean;
      publicEvents?: { seq: number; type: string; visibleTo: 'public'; payload: unknown }[];
    }) {
      const display = { phase, publicEvents } as unknown as ProjectedContext;
      const { sfxOn, setSfxOn } = useGameSfx({ theme, display, voiceOn });
      return (
        <button type="button" onClick={() => setSfxOn(!sfxOn)}>
          {sfxOn ? 'sfx-on' : 'sfx-off'}
        </button>
      );
    }

    const { rerender } = render(
      <Harness
        theme="day"
        phase="DAY_SPEECH"
        voiceOn
        publicEvents={[{ seq: 1, type: 'DAY_STARTED', visibleTo: 'public', payload: {} }]}
      />,
    );
    expect(oscillators).toHaveLength(0);

    // 白天切黑夜触发 nightChime
    rerender(
      <Harness
        theme="night"
        phase="NIGHT"
        voiceOn
        publicEvents={[{ seq: 1, type: 'DAY_STARTED', visibleTo: 'public', payload: {} }]}
      />,
    );
    const afterNight = oscillators.length;
    expect(afterNight).toBeGreaterThan(0);

    // 公开开枪触发 hunterShot，终局触发 cardFlip
    rerender(
      <Harness
        theme="day"
        phase="FINISHED"
        voiceOn
        publicEvents={[
          { seq: 1, type: 'DAY_STARTED', visibleTo: 'public', payload: {} },
          { seq: 5, type: 'HUNTER_SHOOT', visibleTo: 'public', payload: {} },
        ]}
      />,
    );
    const afterFinished = oscillators.length;
    expect(afterFinished).toBeGreaterThan(afterNight + 1);

    // 关闭「界面音效」后再次昼夜切换：0 次新增振荡器
    await user.click(screen.getByRole('button', { name: 'sfx-on' }));
    rerender(
      <Harness
        theme="night"
        phase="NIGHT"
        voiceOn
        publicEvents={[{ seq: 1, type: 'DAY_STARTED', visibleTo: 'public', payload: {} }]}
      />,
    );
    expect(oscillators).toHaveLength(afterFinished);

    // 重新开启但总静音（voiceOn=false）时同样 0 次新增
    await user.click(screen.getByRole('button', { name: 'sfx-off' }));
    rerender(
      <Harness
        theme="day"
        phase="DAY_SPEECH"
        voiceOn={false}
        publicEvents={[{ seq: 1, type: 'DAY_STARTED', visibleTo: 'public', payload: {} }]}
      />,
    );
    expect(oscillators).toHaveLength(afterFinished);
  });
});
