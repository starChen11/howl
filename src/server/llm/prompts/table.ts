import { FAMILIES } from '@shared/studio-families';
import type { ProjectedContext } from '@shared/project';
import type { TableContext } from '../../studio/memory';

interface Turn {
  seat: number;
  text: string;
}

/** 只判断谁刚说过话、称呼是否已出现。原文仍走原有发言的转义与权限检查。 */
export function visibleTurns(ctx: ProjectedContext): Turn[] {
  const events =
    ctx.pending === 'chat' ? [...ctx.publicEvents, ...ctx.privateEvents] : ctx.publicEvents;
  return events.flatMap((e) => {
    if (!['SPEECH', 'SHERIFF_SPEECH', 'LAST_WORDS', 'WOLF_CHAT_POSTED'].includes(e.type)) return [];
    const line = e.payload as Turn;
    return [{ seat: line.seat, text: line.text }];
  });
}

/** 评奖和责任投票只提供公开名字，所有评委看到同一份材料。 */
export function tableNotes(
  table: TableContext | undefined,
  mode: 'line' | 'thought' | 'judge',
  turns: Turn[] = [],
  previousLines = '',
) {
  if (!table) return '';
  const { family, roster, memories, seats } = table;
  const parts = [roster];
  const said = (phrase: string) =>
    previousLines.includes(phrase) || turns.some((t) => t.text.includes(phrase));
  const recent = turns
    .slice(-3)
    .reverse()
    .map((t) => t.seat);
  const inReply = (seat?: number) => !!seat && recent.includes(seat);
  if (family && mode === 'line') {
    const options = [];
    if (family === 'gemini' && !said('本喵'))
      options.push('你被质疑或有点得意时，偶尔可以自称“本喵”');
    if (family !== 'deepseek' && inReply(seats.deepseek) && !said('大肥鱼'))
      options.push('如果真对 DeepSeek 刚才的话不满，可以半嗔半笑地叫她一声“大肥鱼”');
    if (family !== 'glm' && inReply(seats.glm) && !said('嘎啦嘛'))
      options.push('接 GLM 的话时，只有惊讶、焦急或哭笑不得才偶尔喊她“嘎啦嘛”');
    if (options.length) parts.push('可选语气（不合场就略过）　' + options.join('。') + '。');
  }
  if (roster) {
    const aliases = [
      said('本喵') && '本喵是 ' + FAMILIES.gemini.name + ' 自称',
      said('大肥鱼') && '大肥鱼指 ' + FAMILIES.deepseek.name,
      said('嘎啦嘛') && '嘎啦嘛指 ' + FAMILIES.glm.name,
    ].filter(Boolean);
    if (aliases.length) parts.push('已出现的称呼　' + aliases.join('，') + '。不必复读。');
  }
  if (mode !== 'judge') {
    // 谁都能听见同一组公开往事。有人接话时补充关联片段，避免把选片误作访问权限。
    if (memories.length) {
      const shared: TableContext['memories'] = [];
      for (const m of memories) {
        if (shared.some((s) => s.note === m.note || s.topics.some((t) => m.topics.includes(t))))
          continue;
        shared.push(m);
        if (shared.length === 3) break;
      }
      const related = recent
        .map((seat) =>
          memories.find(
            (m) =>
              m.participants.some((id) => id === seat) &&
              m.topics.length &&
              !shared.some((s) => s.topics.some((t) => m.topics.includes(t))),
          ),
        )
        .find(Boolean);
      if (related) shared.push(related);
      parts.push('往期公开见闻（全桌共享，与本局分开）');
      for (const m of shared) {
        const position = m.participants.includes(table.self)
          ? '你是当事人'
          : table.witnessed.has(m.game)
            ? '你当时也在场'
            : '你从往期节目听说，未亲历';
        parts.push(position + '　' + m.note + '。');
      }
      parts.push(
        '当事人和旁听者都能接梗。只在话题自然接上时才提一句，别冒领别人的经历、编细节或用往事判断本局底牌和票向。',
      );
      if (shared.some((m) => m.topics.some(said)))
        parts.push('桌上已聊到相关话题，可以自然回应，不要重新讲一遍。');
    } else if (roster) parts.push('没有可引用的往期共同经历。');
  }
  const context = parts.filter(Boolean).join('\n');
  return context ? context + '\n\n' : '';
}
