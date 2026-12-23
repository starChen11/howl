import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@client/App';
import type { ApiClient } from '@client/api';
import { NightAction } from '@client/components/NightAction';
import { hunterView } from '../fixtures/player-views';

afterEach(cleanup);

describe('RUL-14 · 狼队讨论聊天室', () => {
  it('30 秒前「准备完成」不可点；0 秒门槛时可点', () => {
    const { unmount } = render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        readyAfterSeconds={30}
        readySeats={[4]}
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );
    expect((screen.getByRole('button', { name: /准备完成/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(/已准备 1\/3 人/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '跳过' })).toBeNull();
    unmount();

    render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        readyAfterSeconds={0}
        readySeats={[]}
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );
    expect((screen.getByRole('button', { name: '准备完成' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('聊天室可以连续发送多条消息', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        readyAfterSeconds={30}
        readySeats={[]}
        wolfCount={3}
        onChat={(text) => sent.push(text)}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );

    await user.type(screen.getByLabelText('狼队讨论'), '先刀 2 号');
    await user.click(screen.getByRole('button', { name: '说' }));
    await user.clear(screen.getByLabelText('狼队讨论'));
    await user.type(screen.getByLabelText('狼队讨论'), '再刀 5 号');
    await user.click(screen.getByRole('button', { name: '说' }));

    expect(sent).toEqual(['先刀 2 号', '再刀 5 号']);
  });
});

describe('RUL-14 · 聊天室不把空消息当准备', () => {
  it('空提交不会触发 onChat（服务端不再把空串当 skip）', async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        readyAfterSeconds={0}
        readySeats={[]}
        wolfCount={2}
        onChat={(text) => sent.push(text)}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: '说' }));
    expect(sent).toEqual([]);
  });
});

describe('RUL-14 / C-248 · 脚本局准备门槛是 5 秒', () => {
  it('App 的 scripted 局显示「5 秒后可点」，不是 0 秒', async () => {
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'NIGHT',
      pending: 'chat',
      legalTargets: [],
      knowledge: {
        teammates: [4],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      privateEvents: [],
    };
    const client = {
      game: async () => ({
        version: 5,
        view,
        ai: { mode: 'scripted' as const, model: null },
      }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    const ready = await screen.findByRole('button', { name: '准备完成（5 秒后可点）' });
    expect((ready as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('RUL-14 · 聊天室只显示本夜数据', () => {
  it('讨论档案保留上一夜聊天，准备状态只算本夜', async () => {
    const view = {
      ...hunterView(),
      self: { seat: 1, role: 'wolf', alive: true, personaId: null },
      phase: 'NIGHT',
      pending: 'chat',
      legalTargets: [],
      knowledge: {
        teammates: [4],
        checks: [],
        potions: { heal: 'used', poison: 'used' },
        canShoot: false,
        knownKillTarget: null,
      },
      privateEvents: [
        {
          gameId: 'g',
          seq: 1,
          ts: 0,
          type: 'WOLF_CHAT_POSTED',
          visibleTo: 'wolves',
          payload: { seat: 4, text: '上一夜的旧消息', round: 'night-chat' },
        },
        {
          gameId: 'g',
          seq: 2,
          ts: 0,
          type: 'WOLF_READY_MARKED',
          visibleTo: 'wolves',
          payload: { seat: 1 },
        },
        {
          gameId: 'g',
          seq: 3,
          ts: 0,
          type: 'WOLF_KILL_CHOSEN',
          visibleTo: 'wolves',
          payload: { target: 2 },
        },
        {
          gameId: 'g',
          seq: 4,
          ts: 0,
          type: 'WOLF_CHAT_POSTED',
          visibleTo: 'wolves',
          payload: { seat: 4, text: '这一夜的新消息', round: 'night-chat' },
        },
      ],
    };
    const client = {
      game: async () => ({ version: 5, view }),
      openStream: () => () => undefined,
      draft: async () => undefined,
      submit: async () => ({ ok: true as const }),
      truth: async () => null,
      replay: async () => null,
    } as unknown as ApiClient;

    render(<App gameId="g" client={client} />);

    await screen.findByText(/这一夜的新消息/);
    expect(screen.getByText(/上一夜的旧消息/)).toBeTruthy();
    expect(document.body.textContent).toContain('已准备 0/');
  });
});

describe('RFC-021 · 夜间讨论面板使用服务端剩余秒数', () => {
  it('currentRemaining=42 覆盖本地 chatSeconds=100 的 elapsed 推算', () => {
    render(
      <NightAction
        pending="chat"
        targets={[]}
        potions={{ heal: 'available', poison: 'available' }}
        killTarget={null}
        wolfVotes={[]}
        chatSeconds={100}
        currentRemaining={42}
        readyAfterSeconds={30}
        readySeats={[]}
        wolfCount={3}
        onChat={() => undefined}
        onTarget={() => undefined}
        onWitch={() => undefined}
        onReady={() => undefined}
      />,
    );

    expect(screen.getByText(/还剩 42 秒/)).toBeTruthy();
    expect(screen.queryByText(/还剩 100 秒/)).toBeNull();
  });
});
