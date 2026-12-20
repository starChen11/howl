import type { ProjectedPhase } from '@shared/project';

import type { CharacterProfile } from './roster';

/**
 * 仅基于公开阶段与公开动作的立绘表情映射（RFC-034 §2.3 / AC-7 / SEC-5 / D56）。
 *
 * 安全底线：
 * - 绝不接收隐藏身份、阵营或私有思考记录；
 * - 未自曝的各方在相同公开阶段必须产出完全一致的表情。
 */

export const CHARACTER_EXPRESSIONS = ['neutral', 'confident', 'sad', 'smirk'] as const;
export type CharacterExpression = (typeof CHARACTER_EXPRESSIONS)[number];

export interface PublicExpressionInput {
  phase: ProjectedPhase | string;
  isLastWords?: boolean;
  isSelfExpose?: boolean;
  isPostmortem?: boolean;
  isSheriffSpeech?: boolean;
  isEliminatedAnnouncement?: boolean;
}

const SHERIFF_SPEECH_PHASES = new Set<string>([
  'DAY_SHERIFF_SPEECH',
  'DAY_SHERIFF_PK',
  'DAY_SHERIFF_FINAL_SPEECH',
]);

/** 根据公开对局阶段与公开事件标记选择立绘表情（纯函数，零泄密）。 */
export function expressionForPublicState(input: PublicExpressionInput): CharacterExpression {
  if (input.isSelfExpose === true || input.isPostmortem === true) {
    return 'smirk';
  }
  if (
    input.isLastWords === true ||
    input.isEliminatedAnnouncement === true ||
    input.phase === 'DAY_LAST_WORDS'
  ) {
    return 'sad';
  }
  if (input.isSheriffSpeech === true || SHERIFF_SPEECH_PHASES.has(input.phase)) {
    return 'confident';
  }
  return 'neutral';
}

/** 根据表情档位取该角色的立绘资源路径（neutral 直接复用基准立绘）。 */
export function portraitPathForExpression(
  character: CharacterProfile,
  expression: CharacterExpression,
): string {
  if (expression === 'neutral') return character.portrait;
  return character.expressions[expression];
}
