import { useMemo, useSyncExternalStore } from 'react';

/**
 * 局内记事板（RFC-013 §2.4）。
 *
 * 内容只存在**浏览器本地**：不进事件流、不进投影、不进提示词。
 * 这是「AI 不作弊」的一部分——玩家写给自己看的东西不该被模型看到。
 */

export function notepadKey(gameId: string): string {
  return `howl.notepad.${gameId}`;
}

// 菜单和手账共用一份草稿。存储不可用时保留到本局最后一个入口卸载为止。
type Draft = { value: string; subscribers: Set<() => void> };
const drafts = new Map<string, Draft>();
function createDraft(gameId: string) {
  const key = notepadKey(gameId);
  function read() {
    const draft = drafts.get(key);
    if (draft) return draft.value;
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  }
  return {
    read,
    subscribe(listener: () => void) {
      const draft = drafts.get(key) ?? { value: read(), subscribers: new Set<() => void>() };
      drafts.set(key, draft);
      draft.subscribers.add(listener);
      return () => {
        draft.subscribers.delete(listener);
        if (draft.subscribers.size === 0) drafts.delete(key);
      };
    },
    write(next: string) {
      const draft = drafts.get(key);
      if (!draft) return;
      draft.value = next;
      try {
        localStorage.setItem(key, next);
      } catch {
        /* 继续保留本次输入 */
      }
      draft.subscribers.forEach((fn) => fn());
    },
  };
}

export function Notepad({ gameId, journal = false }: { gameId: string; journal?: boolean }) {
  const draft = useMemo(() => createDraft(gameId), [gameId]);
  const text = useSyncExternalStore(draft.subscribe, draft.read);

  return (
    <section className="notepad" aria-label={journal ? '私人笔记' : '记事板'}>
      <h2>{journal ? '笔记只保存在本机' : '记事板（只有你能看到）'}</h2>
      <textarea
        className="notepad__box"
        aria-label={journal ? '本局笔记' : '记事板内容'}
        value={text}
        onChange={(event) => draft.write(event.target.value)}
      />
    </section>
  );
}
