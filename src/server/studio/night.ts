import { ROLE_LABELS } from '@shared/terms';
import type { Scene } from '@shared/studio';

type NightBoard = Extract<Scene['board'], { kind: 'nightVote' | 'attack' | 'check' | 'potion' }>;

export function nightCard(board: NightBoard, runoff = false) {
  const card = (title: string, text: string) => ({ kind: 'event' as const, title, text, board });
  switch (board.kind) {
    case 'nightVote': {
      const votes = board.votes
        .map((v) => v.seat + '→' + (v.target === 'abstain' ? '弃权' : v.target))
        .join('　');
      const result = board.tied?.length
        ? '。平票，重投 ' + board.tied.join('、') + ' 号。'
        : board.votes.every((v) => v.target === 'abstain')
          ? '。全员弃权，今夜不袭击。'
          : '';
      return card(runoff ? '狼队重投' : '狼队投票', votes + result);
    }
    case 'attack':
      return card('狼队袭击', '狼队决定袭击 ' + board.target + ' 号。');
    case 'check':
      return card(
        ROLE_LABELS.seer + '查验',
        board.actor +
          ' 号查验 ' +
          board.target +
          ' 号，结果是' +
          (board.result === 'wolf' ? ROLE_LABELS.wolf : '好人') +
          '。',
      );
    case 'potion': {
      const notice =
        board.knownKillTarget === null ? '今夜无人遇袭。' : board.knownKillTarget + ' 号遇袭。';
      const decision =
        board.potion === 'none'
          ? '未使用药水。'
          : board.potion === 'heal'
            ? '用解药救下 ' + board.target + ' 号。'
            : '对 ' + board.target + ' 号使用毒药。';
      return card(ROLE_LABELS.witch + '用药', notice + board.actor + ' 号' + decision);
    }
  }
}

export function innerTitle(role: 'seer' | 'witch', knownKillTarget?: number | null) {
  const detail =
    knownKillTarget === undefined
      ? ''
      : knownKillTarget === null
        ? ' · 今夜无人遇袭'
        : ' · ' + knownKillTarget + ' 号遇袭';
  return ROLE_LABELS[role] + '心声' + detail;
}
