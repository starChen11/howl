import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PostmortemRequest } from '@shared/postmortem';
import { App } from '@client/App';

import { askAsPlayer, gameView, makeAsk, snapshot } from '../helpers/postmortem-voice';

afterEach(cleanup);

describe('RFC-031 · App 两处 ReplayPage 接线', () => {
  it('AC13 · 已释放局复盘（view=null → replay）把 api.voicePostmortemAudio 接到面板', async () => {
    const voicePostmortemAudio = vi.fn(async () => null);
    const ask = makeAsk();
    const client = {
      game: async () => {
        throw new Error('410');
      },
      replay: async () => snapshot,
      openStream: () => () => undefined,
      postmortem: vi.fn((_gameId: string, body: PostmortemRequest) => ask(body)),
      voicePostmortemAudio,
    } as unknown as import('@client/api').ApiClient;
    render(<App gameId="g" client={client} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '开始拷问' }, { timeout: 5_000 }));
    await askAsPlayer(user, 2);
    await waitFor(() => expect(voicePostmortemAudio).toHaveBeenCalledWith('g', 2, '回答 2 号'));
  }, 20_000);

  it('AC13 · 终局（FINISHED + replay）分支也把 api.voicePostmortemAudio 接到面板', async () => {
    const voicePostmortemAudio = vi.fn(async () => null);
    const ask = makeAsk();
    const client = {
      game: async () => ({
        version: 10,
        view: gameView({ phase: 'FINISHED', pending: null, legalTargets: [] }),
      }),
      replay: async () => snapshot,
      openStream: () => () => undefined,
      postmortem: vi.fn((_gameId: string, body: PostmortemRequest) => ask(body)),
      voicePostmortemAudio,
    } as unknown as import('@client/api').ApiClient;
    render(<App gameId="g" client={client} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '开始拷问' }, { timeout: 5_000 }));
    await askAsPlayer(user, 2);
    await waitFor(() => expect(voicePostmortemAudio).toHaveBeenCalledWith('g', 2, '回答 2 号'));
  }, 20_000);
});
