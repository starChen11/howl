import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  CHARACTER_ROSTER,
  assignCharacters,
  characterForSeat,
  resolveCharacterSeed,
  seatDisplayName,
} from '@client/characters/roster';
import { CharacterAvatar, CharacterPortrait } from '@client/components/CharacterAvatar';
import { SEAT_IDS } from '@shared/domain';

/**
 * RFC-033 AC-1 / AC-3 / AC-5 / AC-12：
 * - 9 位原创萌系角色确定性洗牌与零泄密；
 * - public/characters/*.webp 单张体积预算（头像 ≤ 15KB、立绘 ≤ 70KB）；
 * - 称呼边界（名牌/席位用 `N号 · 昵称`）；
 * - 图片加载失败（onError）平滑降级为应援色徽章 + 座位号。
 */

afterEach(cleanup);

describe('RFC-033 AC-1 · 9 角色确定性洗牌与零泄密', () => {
  it('多组 seed 对 1..9 席均产出 9 个互异角色，且同 seed 重复调用完全一致', () => {
    const seeds = [0, 1, 13, 42, 20261221, -99, 4_242_424];
    const distinctLayouts = new Set<string>();

    for (const seed of seeds) {
      const first = assignCharacters(seed);
      const second = assignCharacters(seed);
      expect(second).toEqual(first);

      const ids = SEAT_IDS.map((seat) => first[seat].id);
      expect(new Set(ids).size).toBe(9);
      for (const seat of SEAT_IDS) {
        expect(first[seat].avatar).toMatch(/^\/characters\/avatar-0[1-9]\.webp$/);
        expect(first[seat].portrait).toMatch(/^\/characters\/portrait-0[1-9]\.webp$/);
      }
      distinctLayouts.add(ids.join(','));
    }

    // 不同 seed 确实能洗出不同的座位映射（防写死固定顺序假绿）
    expect(distinctLayouts.size).toBeGreaterThanOrEqual(5);
  });

  it('assignCharacters 只接收 seed，不读取隐藏身份、真人座位或人格', () => {
    // 物理签名锁定：形参数量为 1
    expect(assignCharacters.length).toBe(1);

    // 模拟交换两局隐藏身份与真人座位，仅保持同一 seed，席位角色映射完全不变
    const gameA = { seed: 1337, playerSeat: 1, roles: ['wolf', 'seer', 'villager'] };
    const gameB = { seed: 1337, playerSeat: 8, roles: ['villager', 'wolf', 'seer'] };
    expect(assignCharacters(gameA.seed)).toEqual(assignCharacters(gameB.seed));
  });

  it('resolveCharacterSeed 优先使用服务端 seed，缺省时按 gameId 确定性派生', () => {
    expect(resolveCharacterSeed(13, 'game-a')).toBe(13);
    expect(resolveCharacterSeed(13, 'game-b')).toBe(13);
    const derivedA = resolveCharacterSeed(undefined, 'game-alpha');
    const derivedB = resolveCharacterSeed(undefined, 'game-alpha');
    const derivedC = resolveCharacterSeed(undefined, 'game-beta');
    expect(derivedA).toBe(derivedB);
    expect(derivedA).not.toBe(derivedC);
  });
});

describe('RFC-033 AC-3 · 角色 WebP 静态资源存在且严守体积预算', () => {
  it('9 张头像 ≤ 15KB/张，9 张半身立绘 ≤ 70KB/张，且均为合法 RIFF WEBP 头', () => {
    expect(CHARACTER_ROSTER).toHaveLength(9);

    for (const profile of CHARACTER_ROSTER) {
      const avatarPath = join('public', profile.avatar.replace(/^\//, ''));
      const portraitPath = join('public', profile.portrait.replace(/^\//, ''));

      const avatarBuf = readFileSync(avatarPath);
      const portraitBuf = readFileSync(portraitPath);

      expect(avatarBuf.length, `${avatarPath} 体积过小`).toBeGreaterThan(500);
      expect(
        avatarBuf.length,
        `${avatarPath} 超过 15KB (${avatarBuf.length}B)`,
      ).toBeLessThanOrEqual(15 * 1024);
      expect(avatarBuf.subarray(0, 4).toString('ascii'), `${avatarPath} 缺少 RIFF 头`).toBe('RIFF');
      expect(avatarBuf.subarray(8, 12).toString('ascii'), `${avatarPath} 缺少 WEBP 标识`).toBe(
        'WEBP',
      );

      expect(portraitBuf.length, `${portraitPath} 体积过小`).toBeGreaterThan(1000);
      expect(
        portraitBuf.length,
        `${portraitPath} 超过 70KB (${portraitBuf.length}B)`,
      ).toBeLessThanOrEqual(70 * 1024);
      expect(portraitBuf.subarray(0, 4).toString('ascii'), `${portraitPath} 缺少 RIFF 头`).toBe(
        'RIFF',
      );
      expect(portraitBuf.subarray(8, 12).toString('ascii'), `${portraitPath} 缺少 WEBP 标识`).toBe(
        'WEBP',
      );
    }
  });
});

describe('RFC-033 AC-5 · 称呼边界（N号 · 昵称）', () => {
  it('seatDisplayName 同时输出座位号主锚点与装饰昵称', () => {
    const assigned = assignCharacters(13);
    const label = seatDisplayName(3, assigned);
    expect(label.seatText).toBe('3号');
    expect(label.nickname).toBe(assigned[3].name);
    expect(label.full).toBe(`3号 · ${assigned[3].name}`);
  });
});

describe('RFC-033 AC-12 · 角色图片 onError 自动降级', () => {
  it('头像图片加载失败时隐藏 <img> 并降级为应援色圆形徽章 + 座位号', () => {
    const assigned = assignCharacters(7);
    const profile = characterForSeat(assigned, 4);
    const { container } = render(<CharacterAvatar seat={4} character={profile} />);

    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('loading')).toBe('lazy');

    fireEvent.error(img as HTMLImageElement);

    expect(container.querySelector('img')).toBeNull();
    const fallback = container.querySelector('.char-avatar__fallback');
    expect(fallback?.textContent).toBe('4');
  });

  it('半身立绘加载失败时隐藏 <img> 并降级为座位号与昵称徽章', () => {
    const assigned = assignCharacters(7);
    const profile = characterForSeat(assigned, 6);
    const { container } = render(<CharacterPortrait seat={6} character={profile} />);

    const img = screen.getByRole('img', { name: `6号 ${profile.name} 立绘` });
    fireEvent.error(img);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.char-portrait__fallback-seat')?.textContent).toBe('6号');
    expect(container.querySelector('.char-portrait__fallback-name')?.textContent).toBe(
      profile.name,
    );
  });
});
