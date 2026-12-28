import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLlmAgent } from '@server/ai/agent';
import { decide } from '@server/llm/client';
import { DecisionSchema } from '@server/llm/schema';
import { project } from '@server/project';
import { checkedJapanese, Dialogue } from '@server/voice/dialogue';
import { voiceGameState } from '../helpers/voice-pack';

afterEach(() => vi.unstubAllEnvs());

describe('中文发言与同轮日语稿', () => {
  it('一次请求返回两稿，三倍预算，只有中文进入动作与流式增量', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'fake');
    vi.stubEnv('LLM_MAX_OUTPUT_TOKENS', '20000');
    vi.stubEnv('LLM_TIMEOUT_MS', '30000');
    const ctx = project({ state: voiceGameState(), events: [], observer: 2, pending: 'speak' });
    ctx.self.personaId = null;
    const decision = {
      action: 'speak',
      reason: '只给复盘的理由',
      speech: '今天投3号。',
      speechJa: '今日は3番に入れるね。',
    };
    const raw = JSON.stringify(decision);
    const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.max_tokens).toBe(60000);
      expect(body.messages[0].content).toContain('speechJa');
      const chunks = [raw.slice(0, raw.indexOf('3号')), raw.slice(raw.indexOf('3号'))].map(
        (content) =>
          'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n',
      );
      return new Response(chunks.join('') + 'data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    const agent = createLlmAgent({
      gameId: 'g',
      seq: () => 12,
      mode: 'slaughter-side',
      decideFn: (deps, input) => {
        expect(deps.config.timeoutMs).toBe(90000);
        return decide({ ...deps, fetchImpl: send }, input);
      },
    });
    let streamed = '';
    const outcome = await agent({
      phase: 'DAY_SPEECH',
      seat: 2,
      ctx,
      onSpeechDelta: (delta) => {
        streamed += delta;
      },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(streamed).toBe(decision.speech);
    expect(outcome.action).toEqual({
      type: 'SPEECH',
      ts: expect.any(Number),
      seat: 2,
      text: decision.speech,
    });
    expect(outcome.thought).toEqual({ reason: decision.reason });
    expect(outcome.speechJa).toBe(decision.speechJa);
  });

  it('错误格式只丢弃配音，发言仍是合法决定', () => {
    const decision = DecisionSchema.parse({
      action: 'speak',
      reason: '判断',
      speech: '我先过。',
      speechJa: { text: 'wrong' },
    });
    expect(decision.speechJa).toBeUndefined();
    expect(decision.speech).toBe('我先过。');
  });

  it('狼聊使用双语预算，夜间选择目标不生成日语也不加预算', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'fake');
    vi.stubEnv('LLM_TIMEOUT_MS', '11000');
    vi.stubEnv('LLM_MAX_OUTPUT_TOKENS', '10000');
    const configs: unknown[] = [];
    const agent = createLlmAgent({
      gameId: 'g',
      seq: () => 1,
      mode: 'slaughter-side',
      decideFn: async ({ config }, input) => {
        configs.push([input.bilingual, config.maxOutputTokens, config.timeoutMs]);
        return { duplicate: true };
      },
    });
    for (const phase of ['NIGHT_WOLF_CHAT', 'NIGHT_WOLVES'] as const) {
      const state = voiceGameState();
      state.phase = phase;
      const ctx = project({
        state,
        events: [],
        observer: 2,
        pending: phase === 'NIGHT_WOLF_CHAT' ? 'chat' : 'wolf-vote',
      });
      await agent({ ctx, seat: 2, phase });
    }
    expect(configs).toEqual([
      [true, 30000, 33000],
      [false, 10000, 11000],
    ]);
  });

  it('同文异局、异席、不同事件和赛后问答互不串稿', () => {
    const dialogue = new Dialogue();
    dialogue.remember('g', 7, 2, '再想想。', 'ちょっと考えよう。');
    expect(dialogue.lookup('g', 7, 2, '再想想。')).toBe('ちょっと考えよう。');
    expect(dialogue.lookup('g', 7, 2, '换一句。')).toBeUndefined();
    expect(dialogue.lookup('other', 7, 2, '再想想。')).toBeUndefined();
    expect(dialogue.lookup('g', 7, 3, '再想想。')).toBeUndefined();
    expect(dialogue.lookup('g', 0, 2, '再想想。')).toBeUndefined();
    expect(dialogue.lookup('g', 8, 2, '再想想。')).toBeUndefined();
    expect(dialogue.lookup('g', 8, 2, '我先过。')).toBe('私はパスね。');
    expect(dialogue.lookup('g', 0, 2, '我先过。')).toBeUndefined();
  });

  it.each([
    ['4个人上警，2号提了4、8。', '4人も候補で、2番は4番と8番を挙げた。'],
    ['9号是好人，我俩一起出局。', '9番は白。9番と一緒に抜けたよ。'],
    ['9能开枪，7才被毒。', '9番が撃てたから、7番が毒されたんだよ。'],
    ['今天最可疑的是6号。', '今一番怪しいのは6番だよ。'],
    ['7号吃毒，7号先放狼坑。今天投6号。', '7番は毒で黒寄りだよ。今日は6番に入れるね。'],
    ['六号查杀，今天投6号，别投3号。', '6番は黒。今日は6番に入れて、3番には入れないで。'],
  ])('保留真实表达里的座号和人数 %s', (zh, ja) => expect(checkedJapanese(zh, ja)).toBe(ja));

  it('只在对应狼人杀语境下修正直译的神职与警徽流', () => {
    expect(checkedJapanese('我不跳神。', '神は名乗らないよ。')).toBe('役職は名乗らないよ。');
    expect(checkedJapanese('警徽流先4号再6号。', 'リーダーの流れはまず4番、次に6番。')).toBe(
      '占う順番はまず4番、次に6番。',
    );
    expect(checkedJapanese('先看看警长的节奏。', 'リーダーの流れを見よう。')).toBe(
      'リーダーの流れを見よう。',
    );
  });

  it('共用一个番的名单展开成可明确朗读的逐席号码', () => {
    expect(checkedJapanese('前面2、4、6号没说什么。', '2、4、6番は情報がないね。')).toBe(
      '2番、4番、6番は情報がないね。',
    );
  });

  it.each([
    ['我先想想。', '我先想想。'],
    ['我先想想。', 'えっと сначала 考えるね。'],
    ['我先想想。', '私が魔女だからね。'],
    ['我不是狼。', '私は狼だよ。'],
    ['6号查杀。', '6番は白だよ。'],
    ['6号金水。', '6番は黒だよ。'],
    ['投2号，别投5号。', '5番に入れて、2番はやめて。'],
    ['别投3号。', '3番に入れてね。'],
    ['今天投3号。', '3番に入れないで。'],
    ['你再想想。', '8番に入れてね。'],
    ['听完1、3、5号再说。', 'みんなの話を聞いてから決めよう。'],
    ['听完1号和2号，我投1号。', '1番と2番を聞いて決めよう。'],
  ])('拒绝错号、混语、反转或增补身份 %s → %s', (zh, ja) =>
    expect(checkedJapanese(zh, ja)).toBeUndefined(),
  );
});
