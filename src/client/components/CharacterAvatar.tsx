import { useEffect, useState } from 'react';

import type { CharacterProfile } from '../characters/roster';

/**
 * 原创萌系角色头像与立绘容错组件（RFC-033 §2.1 / AC-12）。
 *
 * - 使用 `loading="lazy"` 按需加载，避免拖慢冷启动；
 * - 图片加载失败（`onError`）时自动降级为该角色应援色圆形徽章 + 座位号，不出现破图。
 */

export function CharacterAvatar({
  seat,
  character,
  size = 'md',
  speaking = false,
  dead = false,
}: {
  seat: number;
  character: CharacterProfile;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  speaking?: boolean;
  dead?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [character.avatar]);

  const classes = [
    'char-avatar',
    `char-avatar--${size}`,
    speaking ? 'char-avatar--speaking' : '',
    dead ? 'char-avatar--dead' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} data-char={character.id}>
      {failed ? (
        <span className="char-avatar__fallback" aria-hidden="true">
          {seat}
        </span>
      ) : (
        <img
          className="char-avatar__img"
          src={character.avatar}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

/** Galgame 中央舞台的半身立绘（加载失败时平滑降级为大号应援色徽章）。 */
export function CharacterPortrait({
  seat,
  character,
}: {
  seat: number;
  character: CharacterProfile;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [character.portrait]);

  return (
    <span className="char-portrait" data-char={character.id}>
      {failed ? (
        <span className="char-portrait__fallback" aria-hidden="true">
          <span className="char-portrait__fallback-seat">{seat}号</span>
          <span className="char-portrait__fallback-name">{character.name}</span>
        </span>
      ) : (
        <img
          className="char-portrait__img"
          src={character.portrait}
          alt={`${seat}号 ${character.name} 立绘`}
          decoding="async"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
