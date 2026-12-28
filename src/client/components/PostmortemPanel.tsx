import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { PostmortemRequest, PostmortemResponse } from '@shared/postmortem';
import type { ReplaySnapshot } from '@shared/replay';

import { assignCharacters } from '../characters/roster';
import { usePostmortemVoice, type PostmortemVoiceAudio } from './postmortem-voice';
import {
  PostmortemCard,
  PostmortemHistory,
  PostmortemResult,
  PostmortemVoting,
} from './PostmortemStages';
import { PostmortemTurn } from './PostmortemTurn';

export type PostmortemEntry = { seat: number; target: number; question: string; answer: string };
type Entry = PostmortemEntry;
type Phase = 'questioning' | 'voting' | 'speech' | 'done';

const SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function PostmortemPanel({
  snapshot,
  playerSeat,
  ask,
  voiceEnabled = true,
  voiceAudio,
  embedded = false,
  onEntries,
}: {
  snapshot: ReplaySnapshot;
  playerSeat: number;
  ask: (body: PostmortemRequest) => Promise<PostmortemResponse>;
  voiceEnabled?: boolean;
  voiceAudio?: PostmortemVoiceAudio;
  embedded?: boolean;
  onEntries?: (entries: PostmortemEntry[]) => void;
}) {
  const [phase, setPhase] = useState<Phase>('questioning');
  const [turnSeat, setTurnSeat] = useState(1);
  const [history, setHistory] = useState<Entry[]>([]);
  const [target, setTarget] = useState<number | null>(null);
  const [question, setQuestion] = useState('');
  const [votes, setVotes] = useState<Record<number, number>>({});
  const [winners, setWinners] = useState<number[]>([]);
  const [speeches, setSpeeches] = useState<Record<number, string>>({});
  const [speechDraft, setSpeechDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<{ run: () => void } | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<{
    seat: number;
    target: number;
    question: string;
  } | null>(null);
  const [pendingAi, setPendingAi] = useState<{
    seat: number;
    remaining: { target: number; question: string }[];
  } | null>(null);
  const [humanAnswer, setHumanAnswer] = useState('');
  const aiTurn = useRef('');
  const askRef = useRef(ask);
  askRef.current = ask;
  const historyRef = useRef(history);
  historyRef.current = history;
  const reportedHistory = useRef(0);
  const characters = useMemo(() => assignCharacters(snapshot.seed), [snapshot.seed]);
  const { speak, current } = usePostmortemVoice(voiceEnabled, characters, voiceAudio);

  useEffect(() => {
    if (onEntries === undefined || history.length <= reportedHistory.current) return;
    const next = history.slice(reportedHistory.current);
    reportedHistory.current = history.length;
    onEntries(next);
  }, [history, onEntries]);

  const appendEntry = useCallback(
    (entry: Entry) => {
      historyRef.current = [...historyRef.current, entry];
      setHistory(historyRef.current);
      // 同步排队，避免后续直接问玩家的问题抢在前一组问答之前。玩家原话不配音。
      if (entry.target === playerSeat) return;
      if (entry.seat !== playerSeat) speak({ seat: entry.seat, text: entry.question, entry });
      speak({ seat: entry.target, text: entry.answer, entry });
    },
    [playerSeat, speak],
  );

  const continueAiQuestions = useCallback(
    async (seat: number, questions: { target: number; question: string }[]) => {
      setBusy(true);
      setError(null);
      setRetry(null);
      let failedAt = 0;
      try {
        for (let index = 0; index < questions.length; index += 1) {
          const item = questions[index];
          if (item === undefined) continue;
          failedAt = index;
          // 被问的是真人玩家：停下来等他亲口回答，绝不能替他调用模型。
          if (item.target === playerSeat) {
            setPendingAi({ seat, remaining: questions.slice(index + 1) });
            setPendingQuestion({ seat, target: item.target, question: item.question });
            return;
          }
          const answer = await askRef.current({
            kind: 'answer',
            seat,
            target: item.target,
            question: item.question,
            history: historyRef.current,
          });
          if (answer.kind === 'answer') {
            appendEntry({
              seat,
              target: item.target,
              question: item.question,
              answer: answer.text,
            });
          }
        }
        setPendingAi(null);
        setTurnSeat((value) => value + 1);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '赛后对话失败');
        setRetry({
          run: () => void continueAiQuestions(seat, questions.slice(failedAt)),
        });
      } finally {
        setBusy(false);
      }
    },
    [appendEntry, playerSeat],
  );

  const runAiQuestioning = useCallback(async () => {
    const key = `q:${turnSeat}`;
    if (aiTurn.current === key) return;
    aiTurn.current = key;
    setBusy(true);
    setError(null);
    setRetry(null);
    try {
      const generated = await askRef.current({
        kind: 'questions',
        seat: turnSeat,
        history: historyRef.current,
      });
      if (generated.kind !== 'questions') throw new Error('赛后对话失败');
      await continueAiQuestions(turnSeat, generated.questions);
    } catch (cause) {
      // 错误后释放锁；不自动重跑，等玩家点「重试」，避免失败时无限打模型。
      aiTurn.current = '';
      setBusy(false);
      setError(cause instanceof Error ? cause.message : '赛后对话失败');
      setRetry({ run: () => void runAiQuestioning() });
    }
  }, [continueAiQuestions, turnSeat]);

  useEffect(() => {
    if (phase !== 'questioning' || turnSeat > 9) return;
    if (turnSeat === playerSeat) return;
    void runAiQuestioning();
  }, [phase, turnSeat, playerSeat, runAiQuestioning]);

  useEffect(() => {
    if (phase === 'questioning' && turnSeat > 9) setPhase('voting');
  }, [phase, turnSeat]);

  const askTarget = async () => {
    if (target === null || question.trim() === '') return;
    setBusy(true);
    setError(null);
    setRetry(null);
    try {
      const response = await askRef.current({
        kind: 'answer',
        seat: turnSeat,
        target,
        question: question.trim(),
        history,
      });
      if (response.kind === 'answer') {
        appendEntry({ seat: turnSeat, target, question: question.trim(), answer: response.text });
        setQuestion('');
        setTarget(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '提问失败');
      setRetry({ run: () => void askTarget() });
    } finally {
      setBusy(false);
    }
  };

  const finishTurn = () => {
    setTarget(null);
    setQuestion('');
    setTurnSeat((value) => value + 1);
  };

  const answerHuman = () => {
    if (pendingQuestion === null || humanAnswer.trim() === '') return;
    appendEntry({ ...pendingQuestion, answer: humanAnswer.trim() });
    const seat = pendingQuestion.seat;
    const remaining = pendingAi?.remaining ?? [];
    setPendingQuestion(null);
    setHumanAnswer('');
    // 回答完这句后，继续 AI 这一轮剩下的拷问；没有剩下就轮到下一位。
    if (remaining.length > 0) {
      void continueAiQuestions(seat, remaining);
    } else {
      setPendingAi(null);
      setTurnSeat((value) => value + 1);
    }
  };

  const castVote = async (mine: number) => {
    setBusy(true);
    setError(null);
    setRetry(null);
    try {
      const candidates = SEATS.map((seat) => seat);
      const others = await Promise.all(
        candidates
          .filter((seat) => seat !== playerSeat)
          .map(async (seat) => {
            const response = await askRef.current({
              kind: 'vote',
              seat,
              candidates,
              history: historyRef.current,
            });
            return response.kind === 'vote' ? ([seat, response.target] as const) : null;
          }),
      );
      const next: Record<number, number> = { [playerSeat]: mine };
      for (const pair of others) if (pair !== null) next[pair[0]] = pair[1];
      setVotes(next);
      const tally = new Map<number, number>();
      for (const seat of Object.values(next)) tally.set(seat, (tally.get(seat) ?? 0) + 1);
      const top = Math.max(0, ...tally.values());
      const topSeats = [...tally.entries()]
        .filter(([, count]) => count === top)
        .map(([seat]) => seat);
      setWinners(topSeats);
      setPhase('speech');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '投票失败');
      setRetry({ run: () => void castVote(mine) });
    } finally {
      setBusy(false);
    }
  };

  const runSpeeches = useCallback(
    async (targets: number[]) => {
      if (targets.length === 0) return;
      setBusy(true);
      setError(null);
      setRetry(null);
      try {
        const pairs = await Promise.all(
          targets.map(async (seat) => {
            const response = await askRef.current({
              kind: 'speech',
              seat,
              reason: '被投为最大责任人',
            });
            return response.kind === 'speech' ? ([seat, response.text] as const) : null;
          }),
        );
        const next: Record<number, string> = {};
        for (const pair of pairs) if (pair !== null) next[pair[0]] = pair[1];
        setSpeeches(next);
        for (const [seat, text] of Object.entries(next)) speak({ seat: Number(seat), text });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '赛后对话失败');
        setRetry({ run: () => void runSpeeches(targets) });
      } finally {
        setBusy(false);
      }
    },
    [speak],
  );

  useEffect(() => {
    if (phase !== 'speech' || winners.length === 0) return;
    const aiWinners = winners.filter((seat) => seat !== playerSeat);
    if (aiWinners.length === 0) return;
    void runSpeeches(aiWinners);
  }, [phase, playerSeat, winners, runSpeeches]);

  const submitSpeech = () => {
    if (speechDraft.trim() === '') return;
    setSpeeches((previous) => ({ ...previous, [playerSeat]: speechDraft.trim() }));
    setSpeechDraft('');
  };

  // 只播 AI 原话。玩家回答和界面上的“几号问几号”不进配音。
  useEffect(() => {
    if (!voiceEnabled || pendingQuestion === null || pendingQuestion.seat === playerSeat) return;
    speak({ seat: pendingQuestion.seat, text: pendingQuestion.question });
  }, [pendingQuestion, playerSeat, voiceEnabled, speak]);

  // 播放中跟随队首。静音、合成失败或播完时仍能读到最近的回答。
  // 直接问玩家的问题和最终感想由各自的表单展示。
  const latest = history.at(-1);
  const cardEntry =
    current !== undefined
      ? current.entry
      : phase === 'questioning' && pendingQuestion === null && latest?.target !== playerSeat
        ? latest
        : undefined;

  const label = (seat: number) => {
    const info = snapshot.seats.find((entry) => entry.seat === seat);
    return `${seat} 号${info === undefined ? '' : `·${info.roleLabel}`}`;
  };

  return (
    <section
      className={`postmortem${embedded ? ' postmortem--embedded' : ''}${embedded && cardEntry ? ' postmortem--dialogue' : ''}`}
      aria-label="赛后拷问"
      tabIndex={-1}
      aria-busy={busy}
    >
      {embedded ? null : <h2>赛后拷问 / 甩锅</h2>}
      {embedded ? null : (
        <p className="postmortem__hint">
          身份已经公开。按 1～9 号轮流拷问：可以问多个席位，也可以直接结束自己的回合。
          所有人问完后，大家一起投出本局“最大责任人”。
        </p>
      )}
      {error === null ? null : (
        <div className="postmortem__error" role="alert">
          <p>{error}</p>
          {retry === null ? null : (
            <button type="button" className="button" onClick={() => retry.run()}>
              重试
            </button>
          )}
        </div>
      )}

      {embedded && cardEntry ? (
        <PostmortemCard
          entry={cardEntry}
          speaker={current?.seat ?? cardEntry.target}
          characters={characters}
          playerSeat={playerSeat}
        />
      ) : null}

      {phase === 'questioning' ? (
        <PostmortemTurn
          turnSeat={turnSeat}
          playerSeat={playerSeat}
          label={label}
          characters={characters}
          busy={busy}
          pendingQuestion={pendingQuestion}
          humanAnswer={humanAnswer}
          onHumanAnswerChange={setHumanAnswer}
          onAnswerHuman={answerHuman}
          target={target}
          onSelectTarget={setTarget}
          question={question}
          onQuestionChange={setQuestion}
          onAsk={() => void askTarget()}
          onFinish={finishTurn}
        />
      ) : null}

      {phase === 'questioning' && turnSeat > 9 ? <p>所有人拷问完毕，进入责任投票。</p> : null}

      {phase === 'voting' ? (
        <PostmortemVoting
          seats={SEATS}
          label={label}
          characters={characters}
          busy={busy}
          onVote={(seat) => void castVote(seat)}
        />
      ) : null}

      {phase === 'speech' ? (
        <PostmortemResult
          winners={winners}
          votes={votes}
          speeches={speeches}
          playerSeat={playerSeat}
          label={label}
          characters={characters}
          speechDraft={speechDraft}
          onSpeechDraftChange={setSpeechDraft}
          onSubmitSpeech={submitSpeech}
          onEnd={() => setPhase('done')}
        />
      ) : null}

      {phase === 'done' ? <p className="postmortem__status">赛后环节结束。</p> : null}

      {embedded ? null : (
        <PostmortemHistory history={history} label={label} characters={characters} />
      )}
    </section>
  );
}
