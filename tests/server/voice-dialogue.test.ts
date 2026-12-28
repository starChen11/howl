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
      jaSeats: [3],
      speechJa: '今日は3番に入れるね。',
    };
    const raw = JSON.stringify(decision);
    const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.max_tokens).toBe(60000);
      expect(body.messages[0].content).toContain('speechJa');
      expect(body.messages[0].content).toContain('jaSeats');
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
    expect(outcome).not.toHaveProperty('jaSeats');
  });

  it('日语缩句漏人时不重问模型，不播错稿，保留已接受的中文发言', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'fake');
    const ctx = project({ state: voiceGameState(), events: [], observer: 2, pending: 'speak' });
    const speech = '6号给3号金水，我等她验5号。今天投4号。';
    const decision = {
      action: 'speak',
      reason: '看查验',
      speech,
      jaSeats: [6, 3, 5, 4],
      speechJa: '6番は3番に白を出したね。今日は4番に票を入れる。',
    };
    const send = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(decision) } }],
      }),
    );
    const agent = createLlmAgent({
      gameId: 'g',
      seq: () => 61,
      mode: 'slaughter-side',
      decideFn: (deps, input) => decide({ ...deps, fetchImpl: send }, input),
    });
    const result = await agent({ phase: 'DAY_SPEECH', seat: 2, ctx });
    expect(result.action).toMatchObject({ type: 'SPEECH', seat: 2, text: speech });
    const dialogue = new Dialogue();
    dialogue.remember('g', 61, 2, speech, result.speechJa);
    expect(dialogue.lookup('g', 61, 2, speech)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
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
    ['别投1号，听完再决定。', '1番には入れず、話を聞いてから決めよう。'],
    ['我想拿警徽这1.5票，先听听6号怎么说。', '1.5票が欲しいな。まず6番の話を聞こう。'],
    ['我第一个发言，6号在后面。', '私が1番手だね。次は6番だよ。'],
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

  it('逆序发言只还原开头的本人自称，不能消掉别人的座号或投票目标', () => {
    const zh = '我先捋一下，我是村民来挡刀，4号想多了。';
    const ja = 'まず整理するね。2番は村人で盾になるって言ったよ、4番は考えすぎ。';
    const dialogue = new Dialogue();
    dialogue.remember('g', 61, 2, zh, ja);
    expect(dialogue.lookup('g', 61, 2, zh)).toBe(ja.replace('2番', '私'));
    expect(checkedJapanese(zh, ja, 3)).toBeUndefined();
    expect(checkedJapanese('我先想想。', '2番に入れよう。', 2)).toBeUndefined();
    expect(checkedJapanese('我2号先说。', '2番は先に話すね。', 2)).toBe('2番は先に話すね。');
  });

  it('薄荷首个警上发言用箭头记警徽流，按原顺序朗读并继续检查座号和查杀', () => {
    const zh = '我2号跳预言家，昨晚验6号是查杀。今天优先出6，警徽流先8后9。';
    const ja = '2番は占い師、昨夜6番は黒。今日は6番を吊る。占う順番は8番→9番。';
    expect(checkedJapanese(zh, ja)).toBe(ja.replace('→', '、次に'));
    expect(checkedJapanese(zh, ja.replace('8番→9番', '9番→8番'))).toBeUndefined();
    expect(checkedJapanese(zh, ja.replace('黒', '白'))).toBeUndefined();
    expect(checkedJapanese('8号投9号。', '8番→9番だよ。')).toBeUndefined();
  });

  it('同一座号连续出现，不能用最后一句的中性描述盖掉前面的投票要求', () => {
    const zh = '今天我投3号，别投1号，等她说完再判断。';
    const ja = '今日は3番に票を入れる。1番には入れないで、1番の話を聞いてから決めるね。';
    expect(checkedJapanese(zh, ja)).toBe(ja);
    expect(checkedJapanese(zh, ja.replace('入れないで', '入れて'))).toBeUndefined();
    expect(
      checkedJapanese('今天投1号，等1号说完。', '1番には入れないで、1番の話を聞こう。'),
    ).toBeUndefined();
    expect(
      checkedJapanese('别投1号，等1号说完。', '1番に入れて、1番の話を聞こう。'),
    ).toBeUndefined();
  });

  it('警上名单和日语助词前的座号统一读番，仍核对顺序和自称', () => {
    const zh = '我只想听6号是不是真预言家。6号说3号是金水，先验5号再验8号。';
    const ja = '2番の私は6号が本物の占い師か聞きたい。6号は3号白で、まず5番、次に8番を占うって。';
    expect(checkedJapanese(zh, ja, 2)).toBe(
      '私は6番が本物の占い師か聞きたい。6番は3番白で、まず5番、次に8番を占うって。',
    );
    expect(checkedJapanese(zh, ja.replace('6号が', '4号が'), 2)).toBeUndefined();
    expect(checkedJapanese('只听6、7、8号。', '6、7、8の話だけ聞くね。')).toBe(
      '6番、7番、8番の話だけ聞くね。',
    );
    expect(checkedJapanese('只听6、7、8号。', '6、8、7の話だけ聞くね。')).toBeUndefined();
    expect(checkedJapanese('听6号。', '6号玩家の話を聞こう。')).toBeUndefined();
  });

  it('只把有对应中文语义的符号和术语读成日语，保留原本的查验方向', () => {
    expect(
      checkedJapanese('4号把上警等同于找队友。', '4番は立候補＝仲間探しと決めつけてる。'),
    ).toBe('4番は立候補イコール仲間探しと決めつけてる。');
    expect(checkedJapanese('6号有金水。', '6番は金水があるよ。')).toBe('6番は白判定があるよ。');
    expect(checkedJapanese('6号查杀。', '6番は金水だよ。')).toBeUndefined();
    expect(
      checkedJapanese('6号怀疑4号，但没说验过她。', '6番は4番を疑うけど、白とは言ってない。'),
    ).toBeUndefined();
  });

  it('共用一个番的名单展开成可明确朗读的逐席号码', () => {
    expect(checkedJapanese('前面2、4、6号没说什么。', '2、4、6番は情報がないね。')).toBe(
      '2番、4番、6番は情報がないね。',
    );
  });

  it.each([
    ['6号怀疑4号，但没说验过她。', '6番は4番を疑うけど、白って言ってないよ。'],
    ['我先想想。', '我先想想。'],
    ['我先想想。', 'えっと сначала 考えるね。'],
    ['我先想想。', '私が魔女だからね。'],
    ['我不是狼。', '私は狼だよ。'],
    ['6号查杀。', '6番は白だよ。'],
    ['6号金水。', '6番は黒だよ。'],
    ['拿这1.5票给4号。', '1.5票は5番に入れるよ。'],
    ['我先说，6号在后面。', '1番手だね。次は4番だよ。'],
    ['4号说我藏话，6号才可疑，今天投6号。', '後出しの6番が怪しい、今日は6番に票を入れる。'],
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
