import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  CHARACTER_EXPRESSIONS,
  expressionForPublicState,
  portraitPathForExpression,
  type PublicExpressionInput,
} from '@client/characters/expression';
import { CHARACTER_ROSTER, assignCharacters, characterForSeat } from '@client/characters/roster';
import { CharacterPortrait } from '@client/components/CharacterAvatar';
import { GalgameStage } from '@client/components/GalgameStage';

/**
 * RFC-034 AC-7：仅基于公开阶段的 4 档立绘表情差分（SEC-5 / D56 零泄密 + 失败回退 + WebP 资源锁）。
 */

afterEach(cleanup);

describe('RFC-034 AC-7 · 公开阶段立绘表情差分', () => {
  it('覆盖普通 / 警长 / 遗言 / 自曝 / 赛后全部 4 档表情映射', () => {
    expect(CHARACTER_EXPRESSIONS).toEqual(['neutral', 'confident', 'sad', 'smirk']);

    expect(expressionForPublicState({ phase: 'DAY_SPEECH' })).toBe('neutral');
    expect(expressionForPublicState({ phase: 'NIGHT' })).toBe('neutral');
    expect(expressionForPublicState({ phase: 'DAY_SHERIFF_SPEECH' })).toBe('confident');
    expect(expressionForPublicState({ phase: 'DAY_SHERIFF_PK' })).toBe('confident');
    expect(expressionForPublicState({ phase: 'DAY_SHERIFF_FINAL_SPEECH' })).toBe('confident');
    expect(expressionForPublicState({ phase: 'DAY_SPEECH', isSheriffSpeech: true })).toBe(
      'confident',
    );
    expect(expressionForPublicState({ phase: 'DAY_LAST_WORDS' })).toBe('sad');
    expect(expressionForPublicState({ phase: 'DAY_SPEECH', isLastWords: true })).toBe('sad');
    expect(expressionForPublicState({ phase: 'DAY_SPEECH', isSelfExpose: true })).toBe('smirk');
    expect(expressionForPublicState({ phase: 'FINISHED', isPostmortem: true })).toBe('smirk');
  });

  it('零泄密静态与行为锁：不接收 role / faction / AI_THOUGHT，即使误传私有字段也绝不影响表情', () => {
    const src = readFileSync('src/client/characters/expression.ts', 'utf8');
    expect(src).not.toMatch(/\brole\b|\broles\b|\bfaction\b|AI_THOUGHT|privateEvents|knowledge/);
    expect(expressionForPublicState.length).toBe(1);

    // 同一公开阶段下，即使调用方误传入私有 role / faction 字段，也完全忽略且产出一致
    const phases = [
      { phase: 'DAY_SPEECH' },
      { phase: 'DAY_SHERIFF_SPEECH', isSheriffSpeech: true },
      { phase: 'DAY_LAST_WORDS', isLastWords: true },
    ];
    for (const publicInput of phases) {
      const asWolf = expressionForPublicState({
        ...publicInput,
        role: 'wolf',
        faction: 'wolf',
      } as unknown as PublicExpressionInput);
      const asGood = expressionForPublicState({
        ...publicInput,
        role: 'villager',
        faction: 'good',
      } as unknown as PublicExpressionInput);
      expect(asWolf).toBe(asGood);
    }
  });

  it('差分图 onError 先无缝回退到该角色的 neutral 立绘，neutral 也失败时再降级徽章', () => {
    const assigned = assignCharacters(13);
    const profile = characterForSeat(assigned, 2);
    const { container } = render(
      <CharacterPortrait seat={2} character={profile} expression="confident" />,
    );

    const img = screen.getByRole('img', { name: `2号 ${profile.name} 立绘` }) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(portraitPathForExpression(profile, 'confident'));
    expect(container.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe(
      'confident',
    );

    // 第一次破图：回退到 neutral 立绘（仍保留 <img>）
    fireEvent.error(img);
    const neutralImg = screen.getByRole('img', {
      name: `2号 ${profile.name} 立绘`,
    }) as HTMLImageElement;
    expect(neutralImg.getAttribute('src')).toBe(profile.portrait);
    expect(container.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe(
      'neutral',
    );

    // 第二次破图：降级为应援色圆形徽章
    fireEvent.error(neutralImg);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.char-portrait__fallback-seat')?.textContent).toBe('2号');
  });

  it('GalgameStage 接线按公开阶段与公开自曝切换立绘表情差分', () => {
    const characters = assignCharacters(13);
    const noop = () => undefined;
    const baseLine = {
      seq: 5,
      seat: 2,
      text: '我先发言',
      kind: 'speech' as const,
      label: '公开发言',
    };

    const { container, rerender } = render(
      <GalgameStage
        current={baseLine}
        queueLength={0}
        preparing={false}
        audioBlocked={false}
        autoAdvance
        phase="DAY_SPEECH"
        characters={characters}
        onAdvance={noop}
        onSkipRound={noop}
        onResumeBlocked={noop}
      />,
    );
    expect(container.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe(
      'neutral',
    );

    rerender(
      <GalgameStage
        current={{ ...baseLine, label: '竞选发言' }}
        queueLength={0}
        preparing={false}
        audioBlocked={false}
        autoAdvance
        phase="DAY_SHERIFF_SPEECH"
        characters={characters}
        onAdvance={noop}
        onSkipRound={noop}
        onResumeBlocked={noop}
      />,
    );
    expect(container.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe(
      'confident',
    );

    rerender(
      <GalgameStage
        current={{ ...baseLine, kind: 'last-words', label: '遗言' }}
        queueLength={0}
        preparing={false}
        audioBlocked={false}
        autoAdvance
        phase="DAY_LAST_WORDS"
        characters={characters}
        onAdvance={noop}
        onSkipRound={noop}
        onResumeBlocked={noop}
      />,
    );
    expect(container.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe('sad');

    rerender(
      <GalgameStage
        current={baseLine}
        queueLength={0}
        preparing={false}
        audioBlocked={false}
        autoAdvance
        phase="DAY_SPEECH"
        characters={characters}
        selfExposedSeat={2}
        onAdvance={noop}
        onSkipRound={noop}
        onResumeBlocked={noop}
      />,
    );
    expect(container.querySelector('.char-portrait')?.getAttribute('data-expression')).toBe(
      'smirk',
    );
  });

  it('全部 27 张差分 WebP 立绘均存在、合法 RIFF/WEBP 头且单张 ≤ 70KB', () => {
    expect(CHARACTER_ROSTER).toHaveLength(9);
    const variants = ['confident', 'sad', 'smirk'] as const;
    for (const profile of CHARACTER_ROSTER) {
      for (const expr of variants) {
        const rel = portraitPathForExpression(profile, expr).replace(/^\//, '');
        const buf = readFileSync(join('public', rel));
        expect(buf.length, `${rel} 体积过小`).toBeGreaterThan(1000);
        expect(buf.length, `${rel} 超过 70KB (${buf.length}B)`).toBeLessThanOrEqual(70 * 1024);
        expect(buf.subarray(0, 4).toString('ascii'), `${rel} 缺少 RIFF 头`).toBe('RIFF');
        expect(buf.subarray(8, 12).toString('ascii'), `${rel} 缺少 WEBP 标识`).toBe('WEBP');
      }
    }
  });
});
