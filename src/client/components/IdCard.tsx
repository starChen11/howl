import type { Ref } from 'react';
import type { ProjectedContext } from '@shared/project';

import { dayLabel } from '@shared/phase-labels';
import { ROLE_LABELS } from '@shared/terms';

import type { CharacterProfile } from '../characters/roster';
import { CharacterAvatar } from './CharacterAvatar';
import { PotionIcon, RoleArtSvg, StarNoteIcon } from './RoleArtSvg';

/**
 * 魔导风身份卡（RFC-011 §2.1 / RFC-033 §2.3 / AC-6）。
 *
 * 只读投影推导出来的卡片，不自己算任何身份信息；
 * 5 种身份名称一律取自 `ROLE_LABELS`（UI-2），药水与查验采用图形 + 文字双表达（A11Y-3）。
 */
export function IdCard({
  ctx,
  character,
  mobileOpen = false,
  panelRef,
  onCloseMobile,
}: {
  ctx: ProjectedContext;
  character?: CharacterProfile;
  /** 移动端（< 1024px）是否由顶栏「我的身份」按钮展开。 */
  mobileOpen?: boolean;
  panelRef?: Ref<HTMLElement>;
  onCloseMobile?: () => void;
}) {
  const role = ctx.self.role;
  const label = ROLE_LABELS[role] ?? role;
  const faction = role === 'wolf' ? 'wolf' : role === 'villager' ? 'villager' : 'god';

  return (
    <section
      id="player-idcard-panel"
      ref={panelRef}
      tabIndex={0}
      onKeyDown={(event) => {
        // 短卡已显示全文时，浏览器的 End 会把外层菜单滚出视口。
        if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey)
          return;
        if (event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        event.currentTarget.scrollTop = event.key === 'Home' ? 0 : event.currentTarget.scrollHeight;
      }}
      className={`idcard idcard--${faction}${mobileOpen ? ' idcard--mobile-open' : ''}`}
      data-role={role}
      data-char={character?.id}
      aria-label="你的身份"
    >
      <div className="idcard__head">
        <h2>你的身份</h2>
        {role === 'seer' && ctx.knowledge.checks.length > 0 ? (
          <button
            type="button"
            className="button idcard__checks"
            onClick={(event) => {
              const card = event.currentTarget.closest<HTMLElement>('.idcard');
              if (!card) return;
              card.focus({ preventScroll: true });
              card.scrollTop = card.scrollHeight;
            }}
          >
            查看查验结果
          </button>
        ) : null}
        {onCloseMobile === undefined ? null : (
          <button type="button" className="button idcard__mobile-close" onClick={onCloseMobile}>
            收起
          </button>
        )}
      </div>
      <div className="idcard__hero">
        <RoleArtSvg role={role} />
        <div className="idcard__identity">
          <p className="idcard__role">
            {ctx.self.seat} 号 · {label}
            {ctx.self.alive ? '' : '（已出局）'}
          </p>
          {character === undefined ? null : (
            <div className="idcard__persona">
              <CharacterAvatar
                seat={ctx.self.seat}
                character={character}
                size="xs"
                dead={!ctx.self.alive}
              />
              <span className="idcard__nick">
                {ctx.self.seat}号 · {character.name}
              </span>
            </div>
          )}
        </div>
      </div>
      <p className="idcard__goal">{goalOf(ctx)}</p>
      <ul className="idcard__skills">
        {skillsOf(ctx).map((skill) => (
          <li key={skill}>{skill}</li>
        ))}
      </ul>
      {remainingOf(ctx).length > 0 ? (
        <p className="idcard__remaining">
          剩余：
          {remainingOf(ctx)
            .map((item) => `${item.name} ${item.count} 次`)
            .join('，')}
        </p>
      ) : null}
      <ul
        className={`idcard__facts${role === 'seer' || role === 'witch' ? ' idcard__facts--cards' : ''}`}
      >
        {role === 'seer'
          ? ctx.knowledge.checks.map((check) => (
              <li
                key={`${check.target}-${check.day}`}
                className={`idcard__star-note idcard__star-note--${check.result}`}
              >
                <StarNoteIcon />
                <span>
                  {dayLabel(check.day, 'NIGHT')}查 {check.target} 号：
                  {check.result === 'wolf' ? ROLE_LABELS.wolf : '好人'}
                </span>
              </li>
            ))
          : null}
        {role === 'witch' ? (
          <>
            <li className="idcard__potion-row">
              <PotionIcon kind="heal" used={ctx.knowledge.potions.heal === 'used'} />
              <span>{potionFact(ctx, 'heal')}</span>
            </li>
            <li className="idcard__potion-row">
              <PotionIcon kind="poison" used={ctx.knowledge.potions.poison === 'used'} />
              <span>{potionFact(ctx, 'poison')}</span>
            </li>
          </>
        ) : null}
        {role === 'hunter' ? <li>{ctx.knowledge.canShoot ? '可以开枪' : '暂不能开枪'}</li> : null}
        {role === 'wolf' ? (
          <li>
            队友：
            {ctx.knowledge.teammates.length === 0
              ? '没有'
              : `${ctx.knowledge.teammates.join('、')} 号`}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function potionFact(ctx: ProjectedContext, potion: 'heal' | 'poison'): string {
  const used = ctx.knowledge.potions[potion] === 'used';
  if (!used) return `${potion === 'heal' ? '解药' : '毒药'}可用`;
  let target: number | undefined;
  for (const event of ctx.privateEvents) {
    if (event.type !== 'WITCH_POTION_USED') continue;
    const payload = event.payload as { potion: 'heal' | 'poison'; target: number };
    if (payload.potion === potion) target = payload.target;
  }
  return target === undefined
    ? `${potion === 'heal' ? '解药' : '毒药'}已用（目标不可见）`
    : `${potion === 'heal' ? '解药' : '毒药'}已用：${potion === 'heal' ? '救' : '毒'} ${target} 号`;
}

/** 技能与目标（与 RFC-011 的服务端身份卡同一套语义，但只读投影）。 */
function skillsOf(ctx: ProjectedContext): string[] {
  switch (ctx.self.role) {
    case 'seer':
      return ['每晚查验一名玩家的阵营'];
    case 'witch':
      return ['一瓶解药、一瓶毒药，各用一次'];
    case 'hunter':
      return ['出局时可以开枪带走一人（被毒杀除外）'];
    case 'wolf':
      return ['每晚与队友共同袭击一人'];
    default:
      return [`没有特殊能力，靠发言与投票找出${ROLE_LABELS.wolf}`];
  }
}

function goalOf(ctx: ProjectedContext): string {
  if (!ctx.self.alive) {
    if (ctx.pending === 'shoot') return '你已出局，但可以开枪带走一个人（或不开枪）。';
    if (ctx.pending === 'last-words') return '你已出局，现在可以发表遗言（也可以跳过）。';
    return '你已经出局，只能旁观。';
  }
  switch (ctx.self.role) {
    case 'seer':
      return '今晚挑一个最可疑的人查验。';
    case 'witch':
      return '留意今晚谁被袭击，决定用不用解药。';
    case 'hunter':
      return ctx.knowledge.canShoot ? '你可以开枪带走一人。' : '活着，并在出局时准备开枪。';
    case 'wolf':
      return '今晚和队友选一个人袭击，白天别露馅。';
    default:
      return '白天听发言，把票投给最像狼的人。';
  }
}

function remainingOf(ctx: ProjectedContext): { name: string; count: number }[] {
  if (ctx.self.role !== 'witch') return [];
  return [
    { name: '解药', count: ctx.knowledge.potions.heal === 'used' ? 0 : 1 },
    { name: '毒药', count: ctx.knowledge.potions.poison === 'used' ? 0 : 1 },
  ];
}
