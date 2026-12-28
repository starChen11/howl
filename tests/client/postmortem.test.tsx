import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ReplaySnapshot } from '@shared/replay';
import { PostmortemPanel } from '@client/components/PostmortemPanel';
import { ReplayPage } from '@client/pages/ReplayPage';

afterEach(cleanup);

const snapshot = {
  gameId: 'g',
  seed: 1,
  finishedAt: 0,
  result: 'good',
  winCondition: 'all-wolves-dead',
  timeline: [],
  seats: Array.from({ length: 9 }, (_, index) => ({
    seat: index + 1,
    role: index === 1 ? 'wolf' : 'villager',
    roleLabel: index === 1 ? '狼人' : '村民',
    personaId: null,
    personaLabel: null,
    alive: true,
  })),
  thoughts: [],
  degraded: [],
} as unknown as ReplaySnapshot;

type Ask = (body: PostmortemRequest) => Promise<PostmortemResponse>;

async function reachVoting(ask: Ask) {
  render(<PostmortemPanel snapshot={snapshot} playerSeat={1} ask={ask} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '结束我的拷问' }));
  await waitFor(() => expect(screen.getByText('投票：本局最大责任人')).toBeTruthy(), {
    timeout: 5_000,
  });
  return user;
}

describe('RFC-023 · 赛后拷问面板', () => {
  it('AC1 · 9 个座位按 1→9 顺序进行，AI 回合不跳号', async () => {
    const questionSeats: number[] = [];
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') {
        questionSeats.push(body.seat);
        return { kind: 'questions', questions: [] };
      }
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      if (body.kind === 'speech') return { kind: 'speech', text: '感想' };
      return { kind: 'answer', text: '回答' };
    };

    await reachVoting(ask);

    expect(questionSeats).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('AC2 · 玩家同一回合可连续向多个目标提问，然后才结束回合', async () => {
    const requests: PostmortemRequest[] = [];
    const ask: Ask = async (body) => {
      requests.push(body);
      if (body.kind === 'answer') {
        return { kind: 'answer', text: `这是给 ${body.target} 号的回答` };
      }
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };
    render(<PostmortemPanel snapshot={snapshot} playerSeat={1} ask={ask} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '2 号·狼人' }));
    await user.type(screen.getByLabelText('拷问内容'), '你为什么投我？');
    await user.click(screen.getByRole('button', { name: '提问' }));
    await waitFor(() => expect(screen.getByText('这是给 2 号的回答')).toBeTruthy());

    // 第一次回答后仍是玩家的回合，目标与输入已清空，可以再问一个对象。
    expect(screen.getByRole('button', { name: '结束我的拷问' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '3 号·村民' }));
    await user.type(screen.getByLabelText('拷问内容'), '你为什么不投 2 号？');
    await user.click(screen.getByRole('button', { name: '提问' }));
    await waitFor(() => expect(screen.getByText('这是给 3 号的回答')).toBeTruthy());

    const answers = requests.filter((request) => request.kind === 'answer');
    expect(answers.map((request) => request.target)).toEqual([2, 3]);

    await user.click(screen.getByRole('button', { name: '结束我的拷问' }));
    await waitFor(() => expect(screen.getByText('投票：本局最大责任人')).toBeTruthy(), {
      timeout: 5_000,
    });
  });

  it('AC4 · 9 人各投一票，玩家可以投自己', async () => {
    const votes: Extract<PostmortemRequest, { kind: 'vote' }>[] = [];
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'answer') return { kind: 'answer', text: '回答' };
      if (body.kind === 'vote') {
        votes.push(body);
        return { kind: 'vote', target: 2 };
      }
      return { kind: 'speech', text: '感想' };
    };

    const user = await reachVoting(ask);
    expect(screen.getAllByRole('button', { name: /^投 \d+ 号/ })).toHaveLength(9);
    expect(screen.getByRole('button', { name: '投 1 号·村民' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '投 1 号·村民' }));
    await waitFor(() => expect(screen.getByText('最大责任人：2 号·狼人')).toBeTruthy());

    expect(votes.map((vote) => vote.seat).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    for (const vote of votes) expect(vote.candidates).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const tally = screen.getByText(/得票：/);
    expect(tally.textContent).toContain('1→1');
    expect((tally.textContent?.match(/→/g) ?? []).length).toBe(9);
  });

  it('AC5 / AC6 · 并列最高票者共同承担并各自发表感想', async () => {
    const speechSeats: number[] = [];
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'answer') return { kind: 'answer', text: '回答' };
      if (body.kind === 'vote') {
        return { kind: 'vote', target: body.seat <= 4 ? 2 : body.seat <= 8 ? 3 : 1 };
      }
      speechSeats.push(body.seat);
      return { kind: 'speech', text: `感想 ${body.seat}` };
    };

    const user = await reachVoting(ask);
    await user.click(screen.getByRole('button', { name: '投 2 号·狼人' }));

    await waitFor(() => expect(screen.getByText('最大责任人：2 号·狼人、3 号·村民')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('感想 2')).toBeTruthy());
    expect(screen.getByText('感想 3')).toBeTruthy();
    expect(speechSeats.sort((a, b) => a - b)).toEqual([2, 3]);
  });

  it('AC6 · 玩家是最大责任人时用输入框发表感想', async () => {
    let speechCalls = 0;
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'answer') return { kind: 'answer', text: '回答' };
      if (body.kind === 'vote') return { kind: 'vote', target: 1 };
      speechCalls += 1;
      return { kind: 'speech', text: 'AI 不应代答玩家' };
    };

    const user = await reachVoting(ask);
    await user.click(screen.getByRole('button', { name: '投 2 号·狼人' }));
    await waitFor(() => expect(screen.getByText('最大责任人：1 号·村民')).toBeTruthy());

    await user.type(screen.getByLabelText('最大责任人感想'), '这锅我背。');
    await user.click(screen.getByRole('button', { name: '发表感想' }));
    await waitFor(() => expect(screen.getByText('这锅我背。')).toBeTruthy());
    expect(speechCalls).toBe(0);
  });
});

describe('RFC-023 · 模型失败的可恢复路径（AC9）', () => {
  it('B1 · 感想请求失败显示可见错误、可重试，不再永远停在酝酿中', async () => {
    let speechAttempts = 0;
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'answer') return { kind: 'answer', text: '回答' };
      if (body.kind === 'vote') return { kind: 'vote', target: 2 };
      speechAttempts += 1;
      if (speechAttempts === 1) throw new Error('模型不可用');
      return { kind: 'speech', text: '补救后的感想' };
    };

    const user = await reachVoting(ask);
    await user.click(screen.getByRole('button', { name: '投 2 号·狼人' }));
    await waitFor(() => expect(screen.getByText('模型不可用')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText('补救后的感想')).toBeTruthy());
    expect(speechAttempts).toBe(2);
  });

  it('B2 · AI 首次提问请求失败后可以重试，并继续 2→9 的轮转', async () => {
    let failed = false;
    const questionSeats: number[] = [];
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') {
        questionSeats.push(body.seat);
        if (body.seat === 2 && !failed) {
          failed = true;
          throw new Error('模型不可用');
        }
        return { kind: 'questions', questions: [] };
      }
      if (body.kind === 'answer') return { kind: 'answer', text: '回答' };
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };

    render(<PostmortemPanel snapshot={snapshot} playerSeat={1} ask={ask} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '结束我的拷问' }));

    await waitFor(() => expect(screen.getByText('模型不可用')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText('投票：本局最大责任人')).toBeTruthy(), {
      timeout: 5_000,
    });
    expect(questionSeats).toEqual([2, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('B2 · AI 回答请求失败后可以重试，不会卡死本轮', async () => {
    let answerAttempts = 0;
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') {
        return body.seat === 2
          ? { kind: 'questions', questions: [{ target: 3, question: '你为何投我？' }] }
          : { kind: 'questions', questions: [] };
      }
      if (body.kind === 'answer') {
        answerAttempts += 1;
        if (answerAttempts === 1) throw new Error('模型不可用');
        return { kind: 'answer', text: '我错了' };
      }
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };

    render(<PostmortemPanel snapshot={snapshot} playerSeat={1} ask={ask} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '结束我的拷问' }));

    await waitFor(() => expect(screen.getByText('模型不可用')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText('我错了')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('投票：本局最大责任人')).toBeTruthy(), {
      timeout: 5_000,
    });
    expect(answerAttempts).toBe(2);
  });

  it('B2 · 玩家提问失败后保留输入，可点重试重新发送', async () => {
    let answerAttempts = 0;
    const ask: Ask = async (body) => {
      if (body.kind === 'answer') {
        answerAttempts += 1;
        if (answerAttempts === 1) throw new Error('模型不可用');
        return { kind: 'answer', text: '重试后的回答' };
      }
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };
    render(<PostmortemPanel snapshot={snapshot} playerSeat={1} ask={ask} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '2 号·狼人' }));
    await user.type(screen.getByLabelText('拷问内容'), '你为什么投我？');
    await user.click(screen.getByRole('button', { name: '提问' }));
    await waitFor(() => expect(screen.getByText('模型不可用')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText('重试后的回答')).toBeTruthy());
    expect(answerAttempts).toBe(2);
  });

  it('B2 · 投票请求失败后显示错误并可重试', async () => {
    let failVotes = true;
    let voteCalls = 0;
    const ask: Ask = async (body) => {
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'answer') return { kind: 'answer', text: '回答' };
      if (body.kind === 'vote') {
        voteCalls += 1;
        if (failVotes) throw new Error('模型不可用');
        return { kind: 'vote', target: 2 };
      }
      return { kind: 'speech', text: '感想' };
    };

    const user = await reachVoting(ask);
    await user.click(screen.getByRole('button', { name: '投 2 号·狼人' }));
    await waitFor(() => expect(screen.getByText('模型不可用')).toBeTruthy());
    failVotes = false;
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText('最大责任人：2 号·狼人')).toBeTruthy(), {
      timeout: 5_000,
    });
    expect(voteCalls).toBeGreaterThan(8);
  });
});

describe('RFC-023 · 复盘页的唯一赛后入口（B5）', () => {
  it('只有一个面板实例；收起后从菜单重开仍保留历史', async () => {
    const requests: PostmortemRequest[] = [];
    const ask: Ask = async (body) => {
      requests.push(body);
      if (body.kind === 'answer') return { kind: 'answer', text: '回答正文' };
      if (body.kind === 'questions') return { kind: 'questions', questions: [] };
      if (body.kind === 'vote') return { kind: 'vote', target: body.seat };
      return { kind: 'speech', text: '感想' };
    };
    render(
      <ReplayPage
        snapshot={snapshot}
        playerSeat={1}
        postmortem={ask}
        onRestart={() => undefined}
      />,
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '开始拷问' }));
    expect(screen.getAllByRole('region', { name: '赛后拷问' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '2 号·狼人' }));
    await user.type(screen.getByLabelText('拷问内容'), '你为什么投我？');
    await user.click(screen.getByRole('button', { name: '提问' }));
    const card = await screen.findByRole('status', { name: '赛后发言' });
    expect(card.textContent).toContain('回答正文');
    expect(card.textContent).toContain('回答 1 号');
    const log = screen.getByRole('list', { name: '赛后拷问记录' });
    expect(within(log).getByText('你为什么投我？')).toBeTruthy();
    expect(within(log).getByText('回答正文')).toBeTruthy();

    // 再点菜单入口时仍只有同一个面板、同一组目标按钮。
    await user.click(screen.getByRole('button', { name: '赛后拷问' }));
    expect(screen.getAllByRole('region', { name: '赛后拷问' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '2 号·狼人' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '收起赛后拷问' }));
    expect(screen.queryByRole('region', { name: '赛后拷问' })).toBeNull();
    expect(screen.getByRole('list', { name: '赛后拷问记录' })).toBe(log);

    await user.click(screen.getByRole('button', { name: '赛后拷问' }));
    expect(screen.getAllByRole('button', { name: '2 号·狼人' })).toHaveLength(1);
    expect(screen.getByRole('status', { name: '赛后发言' })).toBe(card);
    expect(within(log).getAllByRole('listitem')).toHaveLength(1);
    expect(requests).toHaveLength(1);
  });
});
