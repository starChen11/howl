import type { Role } from '@shared/domain';

/**
 * 5 种身份原创魔导/塔罗风内联 SVG 徽章与辅助图标（RFC-033 §2.3 / AC-6）。
 *
 * 零外置图片、随主题 currentColor / 主题变量自适应、全部标注 `aria-hidden="true"`，
 * 文字表达由外层组件统一从 `ROLE_LABELS` 渲染（UI-2 / A11Y-3）。
 */

export function RoleArtSvg({
  role,
  className = 'idcard__emblem',
}: {
  role: Role;
  className?: string;
}) {
  switch (role) {
    case 'wolf':
      return (
        <svg
          className={className}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="24" cy="24" r="21" fill="currentColor" opacity="0.12" />
          <path d="M30 10a15 15 0 1 0 9 25 12 12 0 1 1-9-25Z" fill="currentColor" opacity="0.28" />
          <path
            d="M14 23l3-11 7 7h2l7-7 3 11c2 3 3 6 3 9 0 6-6 10-14 10S11 38 11 32c0-3 1-6 3-9Z"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle cx="20" cy="30" r="1.8" fill="currentColor" />
          <circle cx="30" cy="30" r="1.8" fill="currentColor" />
          <path
            d="M23 34.5l2 1.6 2-1.6"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'seer':
      return (
        <svg
          className={className}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="24" cy="24" r="21" fill="currentColor" opacity="0.12" />
          <circle cx="24" cy="23" r="11" stroke="currentColor" strokeWidth="2.2" />
          <path
            d="M24 14l2.2 6.2L32.5 22l-6.3 2.1L24 30.5l-2.2-6.4L15.5 22l6.3-1.8L24 14Z"
            fill="currentColor"
            opacity="0.78"
          />
          <path
            d="M16 37h16M19 40h10"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="37" cy="12" r="2" fill="currentColor" />
        </svg>
      );
    case 'witch':
      return (
        <svg
          className={className}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="24" cy="24" r="21" fill="currentColor" opacity="0.12" />
          <path
            d="M20 11h8M21 11v6l-8 14a5 5 0 0 0 4.3 7.5h13.4A5 5 0 0 0 35 31l-8-14v-6"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.8 29c3.2-1.8 5.4 1.6 8.6 0s5-1.6 7.8 0l2.2 3.8A3 3 0 0 1 31.8 37H16.2a3 3 0 0 1-2.6-4.2L15.8 29Z"
            fill="currentColor"
            opacity="0.32"
          />
          <circle cx="22" cy="32" r="1.4" fill="currentColor" />
          <circle cx="28" cy="34" r="1.2" fill="currentColor" />
          <path d="M36 12l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1Z" fill="currentColor" />
        </svg>
      );
    case 'hunter':
      return (
        <svg
          className={className}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="24" cy="24" r="21" fill="currentColor" opacity="0.12" />
          <circle cx="24" cy="24" r="12" stroke="currentColor" strokeWidth="2.2" />
          <circle cx="24" cy="24" r="5" stroke="currentColor" strokeWidth="2" />
          <circle cx="24" cy="24" r="1.8" fill="currentColor" />
          <path
            d="M24 8v6M24 34v6M8 24h6M34 24h6"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      );
    default:
      return (
        <svg
          className={className}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="24" cy="24" r="21" fill="currentColor" opacity="0.12" />
          <path
            d="M17 15h14l2 14a9 9 0 0 1-18 0l2-14Z"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M20 11h8M24 21v7M20.5 24.5h7"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path d="M19 37h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
  }
}

/** 魔药瓶小图标（解药 / 毒药双态视觉表达，配合可读文字满足 A11Y-3）。 */
export function PotionIcon({ kind, used }: { kind: 'heal' | 'poison'; used: boolean }) {
  return (
    <svg
      className={`potion-icon potion-icon--${kind}${used ? ' potion-icon--used' : ''}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M9 3h6M10 3v4l-5 8a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 15l-5-8V3"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {used ? (
        <path d="M7 18L17 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      ) : (
        <path
          d="M7.5 14.5h9l1.2 1.9a1.4 1.4 0 0 1-1.2 2.1h-9a1.4 1.4 0 0 1-1.2-2.1l1.2-1.9Z"
          fill="currentColor"
          opacity="0.45"
        />
      )}
    </svg>
  );
}

/** 星象查验笔记星徽图标（A11Y-3：装饰图形配文字）。 */
export function StarNoteIcon() {
  return (
    <svg
      className="star-note__icon"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M10 2.5l2 5.2 5.5 2.3-5.5 2.3-2 5.2-2-5.2L2.5 10 8 7.7 10 2.5Z"
        fill="currentColor"
        opacity="0.82"
      />
    </svg>
  );
}
