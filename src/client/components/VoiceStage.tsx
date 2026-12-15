import { useEffect, useRef, useState } from 'react';

import type { ApiClient } from '../api';
import type { Announcement } from '../voice';
import { speakAnnouncement } from '../voice';

/**
 * Galgame 式语音队列（RFC-025）。
 *
 * 当前台词是主内容；点击/Enter/空格取消当前播报并下一条。
 * 播放中每 5 秒给服务端心跳；队列空时发 played，放行真人回合。
 */
export function VoiceStage({
  gameId,
  api,
  announcements,
  phaseHint,
  autoAdvance = true,
  onActiveChange,
  onCurrentChange,
}: {
  gameId: string;
  api: ApiClient;
  announcements: Announcement[];
  phaseHint?: string;
  /** 默认播完自动去下一条；设置里可以关掉。 */
  autoAdvance?: boolean;
  onActiveChange: (active: boolean) => void;
  onCurrentChange: (current: Announcement | null) => void;
}) {
  const report = (status: 'playing' | 'played' | 'off', seq = 0): void => {
    if (typeof api.voiceStatus !== 'function') return;
    void api.voiceStatus(gameId, status, seq);
  };
  const [queue, setQueue] = useState<Announcement[]>([]);
  const [current, setCurrent] = useState<Announcement | null>(null);
  const seen = useRef(0);
  const initialized = useRef(false);
  const token = useRef(0);
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;

  useEffect(() => {
    const last = announcements.at(-1)?.seq ?? 0;
    // 首次打开语音时不要回放整局历史，只从当前时刻之后开始。
    if (!initialized.current) {
      initialized.current = true;
      seen.current = last;
      return;
    }
    const fresh = announcements.filter((item) => item.seq > seen.current);
    if (last > seen.current) seen.current = last;
    if (fresh.length > 0) setQueue((previous) => [...previous, ...fresh]);
  }, [announcements]);

  useEffect(() => {
    console.log(
      '[voice] state',
      current?.seq,
      queue.map((item) => item.seq),
    );
    if (current === null && queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setCurrent(next ?? null);
    }
  }, [current, queue]);

  useEffect(() => {
    onActiveChange(current !== null);
    onCurrentChange(current);
    return () => onActiveChange(false);
  }, [current, onActiveChange, onCurrentChange]);

  // 队列长度不能放进播报 effect 的依赖：把下一条从 queue 移到 current 会改变
  // queue.length，若此时依赖它，React 会先 cancel 当前句再重启同一句，
  // 浏览器里听起来就是“女声播一半又换男声重播”。
  useEffect(() => {
    if (current === null && queue.length === 0) report('played');
  }, [current, queue.length]);

  useEffect(() => {
    if (current === null) return;
    report('playing', current.seq);
    const heartbeat = setInterval(() => {
      report('playing', current.seq);
    }, 5_000);
    const local = ++token.current;
    // 浏览器语音在后台标签/无声卡/某些系统上可能永远不触发 onend；
    // 用文本长度估一个兜底时长，超时自动推进，避免和服务端一起卡住。
    const watchdog = setTimeout(
      () => {
        if (local === token.current && autoAdvanceRef.current) setCurrent(null);
      },
      Math.min(60_000, Math.max(8_000, current.text.length * 300)),
    );
    const utterance = speakAnnouncement(
      current.text,
      current.seat,
      window.speechSynthesis?.getVoices() ?? [],
      () => {
        if (local === token.current && autoAdvanceRef.current) setCurrent(null);
      },
    );
    return () => {
      clearInterval(heartbeat);
      clearTimeout(watchdog);
      if (utterance !== null) window.speechSynthesis?.cancel();
    };
  }, [api, current, gameId]);

  useEffect(() => {
    if (!autoAdvance || current === null) return;
    const local = token.current;
    // 浏览器 TTS 在部分窗口/语音包下不触发 onend，也不能让读了十几秒的玩家
    // 一直等语音状态。按文本长度给一个自动推进兜底，设置可关。
    const delay = Math.min(20_000, Math.max(4_000, 2_000 + current.text.length * 60));
    const timer = setTimeout(() => {
      if (local === token.current) setCurrent(null);
    }, delay);
    return () => clearTimeout(timer);
  }, [autoAdvance, current]);

  useEffect(() => {
    return () => {
      report('off');
    };
  }, [api, gameId]);

  const advance = () => {
    token.current += 1;
    window.speechSynthesis?.cancel();
    if (queue.length > 0) {
      const [next, ...rest] = queue;
      setQueue(rest);
      setCurrent(next ?? null);
    } else {
      setCurrent(null);
    }
  };

  if (current === null) {
    if (phaseHint === undefined || phaseHint.trim() === '') return null;
    return (
      <section className="voice-stage voice-stage--idle" aria-label="阶段提示">
        <span className="voice-stage__idle-label">当前阶段</span>
        <p className="voice-stage__idle-text">{phaseHint}</p>
      </section>
    );
  }
  return (
    <section
      className="voice-stage"
      role="dialog"
      aria-label="当前发言"
      tabIndex={0}
      onClick={advance}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') {
          event.preventDefault();
          advance();
        }
      }}
    >
      <div className="voice-stage__speaker">{current.seat} 号</div>
      <p className="voice-stage__text">{current.text}</p>
      <p className="voice-stage__hint">播放中 · 还有 {queue.length} 条 · 点击 / Enter 继续</p>
      <button
        type="button"
        className="button"
        onClick={(event) => {
          event.stopPropagation();
          advance();
        }}
      >
        下一条
      </button>
    </section>
  );
}
