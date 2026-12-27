import { expect, it } from 'vitest';
import { scriptedAgent } from '@server/ai/agent';
import { postmortemContextText } from '@server/llm/prompts/postmortem';
import { replayForRead } from '@server/replay/normalize';
import { finishedGame } from '../fixtures/finished-replay';

it('终局释放前后保留首轮表态、实际补票和代发事实，查验结果不等于公开报验', async () => {
  let missed = false;
  let vote = false;
  const { record } = await finishedGame(undefined, async (input) => {
    if (input.phase === 'DAY_SPEECH' && !missed) {
      missed = true;
      return { action: undefined, timedOut: true };
    }
    if (input.phase === 'DAY_VOTE' && !vote) {
      vote = true;
      return { action: undefined, timedOut: true };
    }
    return scriptedAgent(input);
  });
  expect([missed, vote]).toEqual([true, true]);
  const snapshot = replayForRead(record);
  if (!snapshot) throw new Error('复盘缺失');
  const before = postmortemContextText(snapshot);
  const released = replayForRead({ ...record, events: [] });
  if (!released) throw new Error('释放后缺少复盘');
  expect(postmortemContextText(released)).toBe(before);
  const checked = snapshot.timeline.find((e) => e.text.startsWith('查验 '));
  const speech = snapshot.timeline.find((e) => e.speechSource === 'system');
  const ballot = snapshot.timeline.find((e) => e.evidence?.kind === 'ballot');
  const original = snapshot.timeline.find(
    (e) => e.speechSource === 'speaker' && e.evidence?.kind === 'speech',
  );
  if (!checked || !speech || !ballot || !original || original.evidence?.kind !== 'speech')
    throw new Error('需要首夜查验、代发、唱票和真实发言');
  expect(before).toContain('#' + checked.seq + ' ' + checked.text);
  expect(before).toContain('#' + speech.seq + ' 该轮已结束，没有可用表态');
  expect(before).toContain(
    '#' +
      original.seq +
      ' ' +
      original.evidence.seat +
      ' 号原话 ' +
      JSON.stringify(original.evidence.text),
  );
  expect(before).not.toContain(speech.text);
  const votes = before.split('\n').find((line) => line.includes('#' + ballot.seq + ' '));
  expect(votes).toContain('系统补票');
  expect(before).not.toMatch(/准备完成|模型降级|号夜聊/);
});
