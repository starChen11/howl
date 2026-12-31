import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { seatContext, type History } from '@server/studio/memory';
import { tableNotes } from '@server/llm/prompts/table';
import { SEAT_IDS } from '@shared/domain';
import { FAMILY_IDS, FAMILIES } from '@shared/studio-families';

const cast = SEAT_IDS.map((seat, i) => {
  const family = FAMILY_IDS[i];
  if (!family) throw Error('缺少参赛者');
  return { seat, family, model: family + '-test' };
});

function past(): History {
  return [
    {
      id: randomUUID(),
      moments: [
        ...cast.map((a) => ({
          actor: a.model,
          peer: a.family === 'gpt' ? 'gemini-test' : 'gpt-test',
          marker: randomUUID(),
          kind: 'question' as const,
          topics: [],
        })),
        {
          actor: 'glm-test',
          peer: 'gemini-test',
          marker: randomUUID(),
          kind: 'answer',
          topics: ['心眼', '遗言'],
        },
        {
          actor: 'qwen-test',
          marker: randomUUID(),
          kind: 'speech',
          topics: ['奶茶'],
          remark: '奶茶我请',
        },
        {
          actor: 'grok-test',
          marker: randomUUID(),
          kind: 'speech',
          topics: ['奶茶', '记账'],
          remark: '奶茶先记账',
        },
        {
          actor: 'grok-test',
          peer: 'qwen-test',
          marker: randomUUID(),
          kind: 'answer',
          topics: ['奶茶', '记账'],
        },
      ],
    },
  ];
}

it('公开话题给所有人，倒序换座不改当事人。换型号后可以接梗，不能冒认亲历', () => {
  const history = past();
  const swapped = cast.map((a) => ({
    ...a,
    seat: SEAT_IDS.find((seat) => seat + a.seat === 10) ?? a.seat,
  }));
  for (const row of [cast, swapped]) {
    const { contexts } = seatContext(row, history);
    for (const a of row) {
      const context = contexts.get(a.seat);
      const notes = tableNotes(context, 'line');
      expect(notes).toContain(a.seat + '号 ' + FAMILIES[a.family].name);
      const role = ['grok', 'qwen'].includes(a.family) ? '你是当事人' : '你当时也在场';
      expect(notes).toContain(role + '　Grok在赛后回答Qwen时提到奶茶和记账');
      expect(notes).toContain('Qwen白天说过“奶茶我请”，Grok白天说过“奶茶先记账”');
      expect(notes).not.toContain('test');
      expect(tableNotes(context, 'judge')).not.toContain('奶茶');
      const repeat = tableNotes(context, 'line', [{ seat: 4, text: '奶茶喝了吗？' }]);
      expect(repeat).toContain('奶茶和记账');
      expect(repeat).toContain('不要重新讲一遍');
    }
  }
  const { contexts } = seatContext(
    swapped.map((a) => (a.family === 'grok' ? { ...a, model: 'grok-next' } : a)),
    history,
  );
  const newcomer = [...contexts.values()].find((a) => a.family === 'grok');
  const note = tableNotes(newcomer, 'line');
  expect(note).toContain('未亲历　往期的Grok（另一型号）');
  expect(note).not.toContain('你是当事人');
  expect(tableNotes(seatContext(cast, []).contexts.get(1), 'line')).toContain('没有可引用');
});

it('口癖只建议本人使用，外号需要对应的人刚接话。说过之后提示含义，复盘和评奖也能辨认', () => {
  const { contexts } = seatContext(cast, []);
  const gemini = contexts.get(3);
  const glm = contexts.get(7);
  const deepseek = contexts.get(4);
  expect(tableNotes(gemini, 'line')).toContain('偶尔可以自称“本喵”');
  expect(tableNotes(gemini, 'line')).not.toContain('大肥鱼');
  expect(tableNotes(deepseek, 'line')).not.toContain('本喵');
  const turns = [
    { seat: 4, text: '我先问你。' },
    { seat: 7, text: '她说得没错。' },
  ];
  const prompts = tableNotes(gemini, 'line', turns);
  expect(prompts).toContain('对 DeepSeek 刚才的话不满');
  expect(prompts).toContain('接 GLM 的话时');
  expect(tableNotes(deepseek, 'line', turns)).not.toContain('大肥鱼');
  expect(tableNotes(glm, 'line', turns)).not.toContain('嘎啦嘛');
  const spoken = '本喵听到大肥鱼问嘎啦嘛了。';
  const notes = tableNotes(gemini, 'line', turns, spoken);
  expect(notes).not.toContain('可选语气');
  expect(notes).toContain('本喵是 Gemini 自称');
  expect(notes).toContain('大肥鱼指 DeepSeek');
  expect(tableNotes(glm, 'judge', [], spoken)).toContain('嘎啦嘛指 GLM');
  expect(tableNotes(gemini, 'thought', turns)).not.toContain('可选语气');
});
