import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';

import { PostmortemResult } from '@client/components/PostmortemStages';
import { ThoughtCard } from '@client/components/ThoughtCard';
import { Timeline } from '@client/components/Timeline';
import { ReplayPage } from '@client/pages/ReplayPage';
import { pairThoughtForEntry, speechForThought } from '@client/replay-helpers';
import type { ReplaySnapshot } from '@shared/replay';

/**
 * RFC-014 AC-2 / AC-7 / AC-8 / AC-9 ~ AC-11 / AC-14 / AC-19（演进）与
 * RFC-034 AC-2 ~ AC-6：双栏复盘主视图、内心 OS（AI-5）、时间线不变锁（AC-10）、
 * 视角高亮与按节点 seq 查询、无障碍抽屉焦点陷阱与责任票条汇总。
 */

afterEach(cleanup);

const snapshot: ReplaySnapshot = {
  gameId: 'g',
  seed: 1,
  finishedAt: 0,
  result: 'wolf',
  winCondition: '神职全部出局',
  timeline: [
    { seq: 1, day: 0, phase: 'LOBBY', text: '身份分配完成' },
    { seq: 2, day: 1, phase: 'NIGHT_WOLF_CHAT', text: '3 号夜聊' },
    {
      seq: 3,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '3 号发言：我是预言家',
      evidence: { kind: 'speech', seat: 3, text: '我是预言家' },
    },
    {
      seq: 4,
      day: 1,
      phase: 'DAY_VOTE',
      evidence: {
        kind: 'ballot',
        sheriffSeat: 1,
        votes: [
          { seat: 1, target: 3, halfVotes: 3 },
          { seat: 2, target: 3, halfVotes: 2 },
        ],
      },
      text: '1 号投 3 号（1.5 票），2 号投 3 号（1 票）｜折算票（警长 1 号）：3 号 2.5 票（原始 2 票）',
    },
  ],
  seats: [
    {
      seat: 1,
      role: 'wolf',
      roleLabel: '狼人',
      personaId: 'blunt',
      personaLabel: '直来直去',
      alive: true,
    },
    {
      seat: 3,
      role: 'seer',
      roleLabel: '预言家',
      personaId: null,
      personaLabel: null,
      alive: false,
    },
  ],
  thoughts: [
    {
      seq: 2,
      seat: 1,
      kind: 'speech',
      reason: '我要悍跳预言家',
      chose: '',
      // 模拟意外注入的隐藏思维链字段：AI-5 严禁在主气泡展示它
      ...({ reasoning_content: 'HIDDEN_CHAIN_OF_THOUGHT_MUST_NOT_SHOW' } as Record<
        string,
        unknown
      >),
    },
    { seq: 3, seat: 3, kind: 'speech', reason: '3 号发言太急，像好人', chose: '' },
  ],
  degraded: [3],
};

describe('AC-2 / RFC-034 AC-2 · 首屏直出身份总览与「嘴上发言 vs 内心 OS」（AI-5）', () => {
  it('不打开抽屉即可见全员身份、人格、存活状态与 reason 内心 OS，且绝不展示 reasoning_content', () => {
    render(
      <ReplayPage snapshot={snapshot} onRestart={() => undefined} initialCurtainOpen={false} />,
    );

    // 首屏身份总览条（未开抽屉）
    const roster = screen.getByRole('region', { name: '全员身份总览' });
    expect(roster.textContent).toContain('狼人（直来直去）');
    expect(roster.textContent).toContain('预言家');
    expect(roster.textContent).toContain('已出局');

    // 首屏「嘴上发言 vs 内心 OS」对照（未开抽屉）
    const compare = screen.getByRole('region', { name: '发言与内心 OS 对照' });
    expect(within(compare).getByText('我要悍跳预言家')).toBeTruthy();
    expect(within(compare).getByText('3 号发言太急，像好人')).toBeTruthy();
    expect(within(compare).getByText('我是预言家')).toBeTruthy();
    expect(compare.textContent).not.toContain('HIDDEN_CHAIN_OF_THOUGHT_MUST_NOT_SHOW');

    // 聚合票型可视化条形图直接可见且保留 2.5 票折算审计
    const timeline = screen.getByRole('region', { name: '复盘时间线' });
    expect(within(timeline).getByRole('group', { name: '本轮票型汇总' }).textContent).toContain(
      '2.5 票（原始 2）',
    );
  });

  it('B2 回归锁：按真实 seq 偏移配对发言内心 OS，降级发言绝不误配投票推理，投票卡不混入无关发言', async () => {
    const speechEntry = {
      seq: 10,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '1 号发言：我站边真预言家。',
      evidence: { kind: 'speech' as const, seat: 1, text: '我站边真预言家。', thoughtSeq: 11 },
    };
    const degradedSpeechEntry = {
      seq: 12,
      day: 1,
      phase: 'DAY_SPEECH',
      text: '3 号发言：先听大家说说。',
      evidence: { kind: 'speech' as const, seat: 3, text: '先听大家说说。' },
    };
    const speechThought = {
      seq: 11,
      seat: 1,
      kind: 'speech' as const,
      reason: '正常发言偏移 +1 应配对',
      chose: '',
    };
    const voteThought = {
      seq: 15,
      seat: 3,
      kind: 'vote' as const,
      reason: '投票理由绝不可配给降级发言',
      chose: '投 1 号',
    };
    const realistic: ReplaySnapshot = {
      ...snapshot,
      timeline: [
        speechEntry,
        degradedSpeechEntry,
        { seq: 14, day: 1, phase: 'DAY_VOTE', text: '3 号投 1 号' },
      ],
      thoughts: [speechThought, voteThought],
      degraded: [12],
    };

    // 正常发言（seq=10）与后落 AI_THOUGHT（seq=11）双向匹配
    expect(pairThoughtForEntry(speechEntry, realistic.thoughts, realistic.timeline)?.seq).toBe(11);
    expect(speechForThought(speechThought, realistic.timeline)).toBe('我站边真预言家。');

    // 降级发言（seq=12）后面紧跟同席位投票推理（seq=15）：绝不跨阶段错配
    expect(
      pairThoughtForEntry(degradedSpeechEntry, realistic.thoughts, realistic.timeline),
    ).toBeNull();
    // 投票推理卡绝不把 seq=12 的发言错配成嘴上台词
    expect(speechForThought(voteThought, realistic.timeline)).toBeNull();

    // 组件层验证：点击降级发言节点时主对照卡显示无匹配内心 OS，且投票卡片不带「嘴上发言：先听大家说说。」
    const user = userEvent.setup();
    const failingPerspective = vi.fn(async () => {
      throw new Error('network error');
    });
    render(
      <ReplayPage
        snapshot={realistic}
        onRestart={() => undefined}
        loadPerspective={failingPerspective}
        initialCurtainOpen={false}
      />,
    );
    const timeline = screen.getByRole('region', { name: '复盘时间线' });
    await user.click(within(timeline).getByRole('button', { name: '3 号发言：先听大家说说。' }));

    const compare = screen.getByRole('region', { name: '发言与内心 OS 对照' });
    expect(within(compare).getByText('没有与这次发言对应的 AI 动机记录。')).toBeTruthy();
    const cards = compare.querySelectorAll('.os-compare');
    const voteCard = [...cards].find((el) =>
      el.textContent?.includes('投票理由绝不可配给降级发言'),
    );
    expect(voteCard).toBeTruthy();
    expect(voteCard?.textContent).not.toContain('先听大家说说');

    // 顺带锁 N6：loadPerspective 抛错时静默回落，不产生未处理拒绝
    await user.click(within(compare).getByRole('button', { name: '视角 1号' }));
    await waitFor(() => expect(failingPerspective).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: '席位视角' })).toBeNull();
  });

  it('显示结果、胜负条件与可复制种子按钮', () => {
    render(
      <ReplayPage snapshot={snapshot} onRestart={() => undefined} initialCurtainOpen={false} />,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('狼人阵营胜利');
    expect(status.textContent).toContain('神职全部出局');
    expect(within(status).getByRole('button', { name: '种子 1' })).toBeTruthy();
  });
});

describe('AC-9 ~ AC-11 / RFC-034 AC-3 & AC-4 · 视角筛选、时间线不变锁与按节点 seq 追踪', () => {
  it('AC-10 / RFC-034 AC-3：切换任意视角前后，[data-replay-seq] 数量与逐条 textContent 完全相等', async () => {
    const user = userEvent.setup();
    render(
      <ReplayPage snapshot={snapshot} onRestart={() => undefined} initialCurtainOpen={false} />,
    );

    const readTimeline = () =>
      [...document.querySelectorAll<HTMLElement>('[data-replay-seq]')].map((item) => ({
        seq: item.getAttribute('data-replay-seq'),
        text: item.textContent,
      }));

    const before = readTimeline();
    expect(before.map((entry) => entry.seq)).toEqual(['1', '2', '3', '4']);

    await user.click(screen.getByRole('button', { name: '视角 1号' }));
    const afterSeat1 = readTimeline();
    expect(afterSeat1).toEqual(before);

    await user.click(screen.getByRole('button', { name: '视角 3号' }));
    const afterSeat3 = readTimeline();
    expect(afterSeat3).toEqual(before);

    await user.click(screen.getByRole('button', { name: '全部' }));
    expect(readTimeline()).toEqual(before);
  });

  it('选中席位后只展示其内心 OS，切回「全部」恢复全部', async () => {
    const user = userEvent.setup();
    render(
      <ReplayPage snapshot={snapshot} onRestart={() => undefined} initialCurtainOpen={false} />,
    );

    const compare = screen.getByRole('region', { name: '发言与内心 OS 对照' });
    await user.click(within(compare).getByRole('button', { name: '视角 1号' }));
    expect(within(compare).getByText('我要悍跳预言家')).toBeTruthy();
    expect(within(compare).queryByText('3 号发言太急，像好人')).toBeNull();

    await user.click(within(compare).getByRole('button', { name: '全部' }));
    expect(within(compare).getByText('我要悍跳预言家')).toBeTruthy();
    expect(within(compare).getByText('3 号发言太急，像好人')).toBeTruthy();
  });

  it('RFC-034 AC-4：视角按钮带 aria-pressed 高亮规则，点击时间线条目按对应 seq 拉取视角正文', async () => {
    const user = userEvent.setup();
    const drawerCss = readFileSync('src/client/styles/replay-drawer.css', 'utf8');
    expect(drawerCss).toContain("[aria-pressed='true']");

    const loadPerspective = vi.fn(async (seat: number, seq: number) => ({
      seat,
      seq,
      view: {
        publicEvents: [
          {
            seq: 3,
            type: 'SPEECH',
            visibleTo: 'public',
            payload: { seat: 3, text: '我是预言家' },
          },
          {
            seq: 4,
            type: 'SHERIFF_ELECTION_STARTED',
            visibleTo: 'public',
            payload: {},
          },
        ],
        privateEvents: [],
      } as never,
    }));

    render(
      <ReplayPage
        snapshot={snapshot}
        onRestart={() => undefined}
        loadPerspective={loadPerspective}
        initialCurtainOpen={false}
      />,
    );

    const btnSeat1 = screen.getByRole('button', { name: '视角 1号' });
    expect(btnSeat1.getAttribute('aria-pressed')).toBe('false');
    await user.click(btnSeat1);
    expect(btnSeat1.getAttribute('aria-pressed')).toBe('true');

    // 初次按当前游标 seq=4 查询，展示中文化事件正文且无英文内部枚举
    await waitFor(() => expect(loadPerspective).toHaveBeenCalledWith(1, 4));
    expect(await screen.findByText('公开：发言 · 3 号：我是预言家')).toBeTruthy();
    expect(screen.getByText('公开：警长竞选开始')).toBeTruthy();
    expect(screen.queryByText(/SHERIFF_ELECTION_STARTED/)).toBeNull();

    // 点击时间线第 2 条（seq=2）：按该节点 seq=2 重新请求视角（不写死末条 seq）
    const timeline = screen.getByRole('region', { name: '复盘时间线' });
    await user.click(within(timeline).getByRole('button', { name: '3 号夜聊' }));
    await waitFor(() => expect(loadPerspective).toHaveBeenCalledWith(1, 2));
    expect(screen.getByText('1 号在节点 #2 当时知道什么')).toBeTruthy();
  });
});

describe('RFC-034 AC-5 · 复盘无障碍模态抽屉（初始聚焦、Tab/Shift+Tab 陷阱与 Escape 还焦点）', () => {
  it('打开多按钮「视角」抽屉支持多步 Tab 末尾回绕、Shift+Tab 首位回绕与 Escape 归还焦点', async () => {
    const user = userEvent.setup();
    render(
      <ReplayPage snapshot={snapshot} onRestart={() => undefined} initialCurtainOpen={false} />,
    );

    const opener = screen.getByRole('button', { name: '视角' });
    await user.click(opener);

    const dialog = screen.getByRole('dialog', { name: '视角' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);

    const closeBtn = within(dialog).getByRole('button', { name: '关闭' });
    const allBtn = within(dialog).getByRole('button', { name: '全部' });
    const seat1Btn = within(dialog).getByRole('button', { name: '视角 1号' });
    const seat3Btn = within(dialog).getByRole('button', { name: '视角 3号' });

    // 从对话框容器逐步 Tab 穿过全部 4 个可聚焦按钮并从末尾回绕回首位
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(closeBtn);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(allBtn);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(seat1Btn);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(seat3Btn);
    await user.keyboard('{Tab}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(closeBtn);

    // 在首位按钮 Shift+Tab：必须回绕到末尾按钮（不逃逸到背景）
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(seat3Btn);

    // Escape 关闭抽屉并归还焦点给触发按钮
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '视角' })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

describe('AC-7 / AC-8 / AC-14 / RFC-034 AC-6 · 降级、用量、再来一局与责任票条汇总', () => {
  it('时间线标出降级轮次；「再来一局」与上下条翻阅可用', async () => {
    const user = userEvent.setup();
    let restarted = 0;
    render(
      <ReplayPage
        snapshot={snapshot}
        onRestart={() => (restarted += 1)}
        initialCurtainOpen={false}
      />,
    );

    const timeline = screen.getByRole('region', { name: '复盘时间线' });
    expect(within(timeline).getAllByText('降级')).toHaveLength(1);

    expect(screen.getByRole('region', { name: '当前复盘台词' }).textContent).toContain('折算票');
    await user.click(screen.getByRole('button', { name: '上一条' }));
    expect(screen.getByRole('region', { name: '当前复盘台词' }).textContent).toContain(
      '3 号发言：我是预言家',
    );

    await user.click(screen.getByRole('button', { name: '再来一局' }));
    expect(restarted).toBe(1);
  });

  it('有 usage 时显示调用次数与 token', () => {
    const withUsage = {
      ...snapshot,
      usage: { calls: 12, inputTokens: 3400, outputTokens: 900, cachedTokens: 100 },
    };
    render(
      <ReplayPage snapshot={withUsage} onRestart={() => undefined} initialCurtainOpen={false} />,
    );

    expect(screen.getByText(/模型调用 12 次/)).toBeTruthy();
    expect(screen.getByText(/输入 3400/)).toBeTruthy();
  });

  it('PostmortemResult 渲染按得票降序聚合的责任投票条形图', () => {
    render(
      <PostmortemResult
        winners={[2]}
        votes={{ 1: 2, 2: 5, 3: 2, 4: 2, 5: 3 }}
        speeches={{ 2: '我背锅' }}
        playerSeat={1}
        label={(seat) => `${seat} 号`}
        speechDraft=""
        onSpeechDraftChange={() => undefined}
        onSubmitSpeech={() => undefined}
        onEnd={() => undefined}
      />,
    );
    const bars = screen.getByRole('group', { name: '责任投票结果汇总' });
    const rows = bars.querySelectorAll('.vote-bars__row');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('2号');
    expect(rows[0]?.textContent).toContain('3 票');
    expect(rows[1]?.textContent).toContain('3号');
    expect(rows[1]?.textContent).toContain('1 票');
    expect(rows[2]?.textContent).toContain('5号');
    expect(rows[2]?.textContent).toContain('1 票');
  });

  it('独立 Timeline 与 ThoughtCard 保持既有契约', () => {
    render(
      <>
        <Timeline
          entries={[
            { seq: 1, day: 0, phase: '开局', text: '身份分配完成' },
            { seq: 2, day: 1, phase: 'NIGHT_WOLF_CHAT', text: '夜聊' },
          ]}
          degraded={[]}
        />
        <ThoughtCard
          when="第 1 天 · 发言"
          thought={{
            seq: 4,
            seat: 1,
            kind: 'speech',
            reason: '3 号在保 5 号',
            chose: '',
            claim: { role: 'seer', checks: [{ target: 2, result: 'wolf' }] },
          }}
        />
      </>,
    );

    expect(screen.getByText('开局')).toBeTruthy();
    expect(screen.getByText('第 1 夜')).toBeTruthy();
    expect(screen.getByText('3 号在保 5 号')).toBeTruthy();
    expect(screen.getByText(/2 号是狼/)).toBeTruthy();
  });
});
