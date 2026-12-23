/** 每个频道分别记住正在读的原话。没有可量的正文时仍能恢复列表的像素位置。 */
export interface FeedPosition {
  top: number;
  mark?: { seq: number; index: number; y: number };
}

/** 目标比列表还高时，只要它覆盖整个视口就不用再次居中。 */
export function outsideList(list: HTMLElement, row: HTMLElement) {
  const box = list.getBoundingClientRect(),
    item = row.getBoundingClientRect();
  const top = box.top + list.clientTop,
    bottom = top + list.clientHeight;
  return (
    (item.top < top - 1 && item.bottom < bottom - 1) ||
    (item.bottom > bottom + 1 && item.top > top + 1)
  );
}

// 记录按时间垂直排列。先定位视口内第一条，再只在可见的记录里找字。
function firstVisible(list: HTMLElement, top: number) {
  let lo = 0;
  let hi = list.children.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = list.children[mid];
    if (row && row.getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 列表可能还露出边框、标签或者半个字。只在主区截到列表时查可见行。 */
export function showsLine(list: HTMLElement, area: DOMRectReadOnly) {
  const box = list.getBoundingClientRect();
  const top = Math.max(box.top, area.top);
  const bottom = Math.min(box.bottom, area.bottom);
  if (bottom <= top + 1) return false;
  if (box.top >= top - 1 && box.bottom <= bottom + 1) return true;
  const range = document.createRange();
  for (let i = firstVisible(list, top); i < list.children.length; i++) {
    const row = list.children[i];
    if (!row || row.getBoundingClientRect().top >= bottom) break;
    const text = row.querySelector('.feed__text');
    if (!text) continue;
    range.selectNodeContents(text);
    for (const line of range.getClientRects()) {
      if (line.width && line.height && line.top >= top - 1 && line.bottom <= bottom + 1)
        return true;
    }
  }
  return false;
}

function letter(range: Range, text: Text, index: number) {
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  return range.getBoundingClientRect();
}

export function readingPosition(list: HTMLElement): FeedPosition {
  const top = list.scrollTop;
  if (top <= 0 || !list.clientHeight) return { top };
  const bounds = list.getBoundingClientRect();
  const range = document.createRange();
  if (!range.getBoundingClientRect) return { top };
  for (let i = firstVisible(list, bounds.top); i < list.children.length; i++) {
    const row = list.children[i];
    if (!row || row.getBoundingClientRect().top >= bounds.bottom) break;
    const text = row.querySelector('.feed__text')?.firstChild;
    if (!(text instanceof Text)) continue;
    // 单条长话也只需对分换行位置。允许浏览器取整带来的 1px 误差。
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (letter(range, text, mid).top < bounds.top - 1) lo = mid + 1;
      else hi = mid;
    }
    for (let index = lo; index < text.length; index++) {
      const rect = letter(range, text, index);
      if (rect.bottom > bounds.bottom + 1) break;
      if (!rect.width || !rect.height) continue;
      const seq = Number(row.getAttribute('data-seq'));
      return { top, mark: { seq, index, y: rect.top - bounds.top } };
    }
  }
  return { top };
}

export function restoreReading(list: HTMLElement, position: FeedPosition | null) {
  if (!position) {
    list.scrollTop = list.scrollHeight;
    return;
  }
  const { mark, top } = position;
  if (mark) {
    const text = list.querySelector(`[data-seq="${mark.seq}"] .feed__text`)?.firstChild;
    if (text instanceof Text && mark.index < text.length) {
      const rect = letter(document.createRange(), text, mark.index);
      if (rect.height && list.clientHeight) {
        const y = Math.max(0, Math.min(mark.y, list.clientHeight - rect.height));
        list.scrollTop += rect.top - list.getBoundingClientRect().top - y;
        return;
      }
    }
  }
  list.scrollTop = top;
}

/** 只响应主动查阅。先把本栏带回屏内，再让列表内部定位原话。 */
export function revealHistory(list: HTMLElement) {
  const column = list.closest<HTMLElement>('.app__stage-col');
  const area = column?.clientHeight ? column : list.closest<HTMLElement>('.app__main');
  if (!area || area.scrollHeight <= area.clientHeight) return;

  // 能容纳整块时连同标题和实时提示一起露出，否则优先显示正文。
  // 只移动本栏，不让 scrollIntoView 滚动整页或列表内部。
  const panel = list.parentElement;
  const target = panel && panel.offsetHeight <= area.clientHeight ? panel : list;
  const box = target.getBoundingClientRect();
  const top = area.getBoundingClientRect().top + area.clientTop;
  const above = box.top - top;
  const below = box.bottom - (top + area.clientHeight);
  const atEnd = list.scrollHeight - list.clientHeight - list.scrollTop < 2;
  if (box.height > area.clientHeight) area.scrollTop += atEnd ? below : above;
  else if (above < 0) area.scrollTop += above;
  else if (below > 0) area.scrollTop += below;
}
