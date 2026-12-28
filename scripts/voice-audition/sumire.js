const el = (id) => document.getElementById(id);
const { cast, scenes, voices, portrait, originals } = JSON.parse(el('samples').textContent);
const refine = voices.some((v) => v.take);
const key = originals
  ? 'howl-originals-v1-'
  : refine
    ? 'howl-sumire-takes-favorite-v1'
    : 'howl-sumire-favorite-v1';
const number = (n) =>
  originals
    ? String(n + 1).padStart(2, '0') + ' ' + voices[n].name
    : refine
      ? n === 0
        ? '原版 01'
        : '版本 ' + voices[n].take
      : '声线 ' + String(n + 1).padStart(2, '0');
const choiceId = (v) => v.take ?? v.preset;
const oneLine = (kind) => kind === 'line' || kind === 'compare' || kind === 'pair';
document.body.classList.toggle('takes', refine);
document.body.classList.toggle('originals', !!originals);
const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
let scene = originals ? 0 : 1,
  voice = 0,
  compareTo = 1,
  revealed = false,
  favorite = -1;
let queue = [],
  current = null,
  timer,
  mode;
const ratings = ['可直接用', '待精修', '换声线'];
const marks = [];
function markKey(v) {
  return key + v.name + '-' + v.slot;
}
function mark(value) {
  marks[voice] = marks[voice] === value ? '' : value;
  try {
    localStorage.setItem(markKey(voices[voice]), marks[voice]);
  } catch {
    el('save').textContent = '标记仅本次有效';
  }
  update();
}

function avatar(person) {
  const img = new Image();
  img.alt = '';
  img.src = 'data:image/webp;base64,' + person.avatar;
  return img;
}
function addButton(parent, label, action) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = action;
  parent.append(b);
  return b;
}
if (originals) {
  el('favorite').hidden = true;
  el('marks').hidden = false;
  el('voices').setAttribute('aria-label', '六位试配角色');
  el('save').textContent = '标记保存在本机 · 离线播放';
  ratings.forEach((value) => addButton(el('marks'), value, () => mark(value)));
  try {
    for (const v of voices) {
      const saved = localStorage.getItem(markKey(v));
      marks.push(ratings.includes(saved) ? saved : '');
    }
  } catch {
    el('save').textContent = '标记仅本次有效';
  }
} else {
  el('portrait').src = 'data:image/webp;base64,' + portrait;
  try {
    const stored = localStorage.getItem(key);
    favorite = voices.findIndex((v) => choiceId(v) === stored);
  } catch {
    el('save').textContent = '首选仅本次有效';
  }
}

const voiceButtons = voices.map((_, n) =>
  addButton(el('voices'), number(n), () => {
    const start = queue[0]?.i;
    voice = n;
    if (start === undefined) update();
    else play(oneLine(mode) ? 'line' : 'single', start, current.paused && !current.ended);
  }),
);
const sceneButtons = scenes.map(({ tag }, s) =>
  addButton(el('scenes'), tag, () => {
    stop();
    scene = s;
    renderScene();
  }),
);

function renderScene() {
  const { title, turns } = scenes[scene];
  el('title').textContent = title;
  el('partners').replaceChildren();
  ['T3', 'Y2', 'C'].forEach((id, a) => {
    if (!turns.some((t) => t.actor === a && t.clips.length === 1)) return;
    const tag = document.createElement('span');
    tag.append(avatar(cast[a]), cast[a].name + ' · ' + id);
    el('partners').append(tag);
  });
  sceneButtons.forEach((b, s) => pressed(b, s === scene));
  el('turns').replaceChildren();
  turns.forEach(({ actor, text, clips }, i) => {
    const row = document.createElement('div');
    const candidate = clips.length > 1;
    row.dataset.actor = candidate ? 2 : actor === 2 ? 3 : actor;
    const line = addButton(row, '', () => play('line', i));
    const speaker = document.createElement('strong');
    speaker.textContent = cast[actor].name;
    line.append(avatar(cast[actor]), speaker, text);
    if (candidate) {
      if (refine) {
        const pair = addButton(row, '', () => play('pair', i));
        pair.className = 'pair';
      }
      const compare = addButton(
        row,
        originals ? '六人对比' : refine ? '五版对比' : '四声对比',
        () => play('compare', i),
      );
      compare.setAttribute('aria-label', compare.textContent + ' · ' + text);
    }
    el('turns').append(row);
  });
  update();
}

function showOriginal() {
  const v = voices[voice];
  const id = String(voice + 1).padStart(2, '0');
  if (el('portrait').alt !== v.name) {
    el('portrait').src = 'data:image/webp;base64,' + v.portrait;
    el('portrait').alt = v.name;
  }
  el('character').textContent = v.name;
  el('selection').textContent = v.name + ' · 原版';
  el('version').textContent = '原版 ' + id + (revealed ? ' · 克隆池第 ' + v.slot + ' 条' : '');
  el('reveal').textContent = revealed ? '返回盲听' : '揭晓来源';
  Array.from(el('marks').children).forEach((b) => pressed(b, b.textContent === marks[voice]));
  for (const row of el('turns').querySelectorAll('[data-actor="2"]')) {
    const speaker = row.querySelector('strong');
    if (speaker.textContent === v.name) continue;
    speaker.textContent = v.name;
    row.querySelector('img').replaceWith(avatar(v));
  }
  voiceButtons.forEach((b, n) => {
    pressed(b, n === voice);
    b.textContent = number(n);
    const detail = document.createElement('small');
    detail.textContent = marks[n] || '未标记';
    b.dataset.result = marks[n] || '';
    b.append(detail);
  });
}
function showSumire() {
  if (voice !== 0) compareTo = voice;
  el('version').textContent = number(voice) + (revealed ? ' · ' + voices[voice].name : '');
  el('reveal').textContent = revealed ? '返回盲听' : refine ? '揭晓侧重' : '揭晓音色';
  voiceButtons.forEach((b, n) => {
    pressed(b, n === voice);
    b.textContent = number(n) + (n === favorite ? ' ♥' : '');
    if (revealed) {
      const detail = document.createElement('small');
      detail.textContent = refine ? voices[n].name : voices[n].name + ' · ' + voices[n].preset;
      b.append(detail);
    }
  });
  pressed(el('favorite'), favorite === voice);
  el('favorite').textContent = favorite === voice ? '♥ 已选为首选' : '♡ 标为首选';
}

function update() {
  if (originals) showOriginal();
  else showSumire();
  const active = queue[0];
  Array.from(el('turns').children).forEach((row, i) => {
    row.classList.toggle('active', active?.i === i);
    const pair = row.querySelector('.pair');
    if (pair) {
      pair.textContent = '原版 → ' + voices[compareTo].take;
      pair.setAttribute('aria-label', pair.textContent + ' · ' + scenes[scene].turns[i].text);
      pressed(pair, mode === 'pair' && active?.i === i);
    }
  });
  const paused = current && current.paused && !current.ended;
  el('play').textContent = !active ? '▶ 播放对话' : paused ? '▶ 继续' : 'Ⅱ 暂停';
  el('stop').disabled = !active;
  pressed(el('all'), mode === 'all');
  const duration = scenes[scene].turns.reduce(
    (sum, t) => sum + t.clips[t.clips.length > 1 ? voice : 0].duration,
    0,
  );
  el('status').textContent = active
    ? number(voice) +
      ' · ' +
      (mode === 'compare' || mode === 'pair' ? '同句对比' : '第 ' + (active.i + 1) + ' 句')
    : scenes[scene].turns.length +
      ' 句 · 约 ' +
      Math.round(duration + (scenes[scene].turns.length - 1) * 0.15) +
      ' 秒';
}

function stop() {
  clearTimeout(timer);
  if (current) {
    current.onended = null;
    current.pause();
    current = null;
  }
  queue = [];
  mode = null;
  update();
}
function resume() {
  const sound = current;
  sound.play().catch((e) => {
    if (sound !== current || e.name === 'AbortError') return;
    stop();
    el('status').textContent = '播放失败，请用 Chrome 打开';
  });
  update();
}
function next(paused = false) {
  const item = queue[0];
  if (!item) return stop();
  voice = item.n;
  const turn = scenes[scene].turns[item.i];
  const clip = turn.clips[turn.clips.length > 1 ? voice : 0];
  current = new Audio(clip.url);
  current.onended = () => {
    const following = queue[1];
    if (!following) return stop();
    const gap = following.n === voice ? 150 : oneLine(mode) ? 450 : 900;
    timer = setTimeout(() => {
      queue.shift();
      next();
    }, gap);
  };
  if (paused) update();
  else resume();
}

function play(kind, start = 0, paused = false) {
  stop();
  mode = kind;
  const candidates =
    kind === 'pair'
      ? [0, compareTo]
      : kind === 'compare' || kind === 'all'
        ? voices.keys()
        : [voice];
  for (const n of candidates) {
    const end = oneLine(kind) ? start + 1 : scenes[scene].turns.length;
    for (let i = start; i < end; i++) queue.push({ n, i });
  }
  next(paused);
}

el('play').onclick = () => {
  if (!current) play('single');
  else if (current.ended) {
    // 换句间隙点击暂停，停在下一句的开头。
    clearTimeout(timer);
    current.onended = null;
    queue.shift();
    next(true);
  } else if (current.paused) resume();
  else {
    current.pause();
    update();
  }
};
el('all').onclick = () => play('all');
el('stop').onclick = stop;
el('reveal').onclick = () => {
  revealed = !revealed;
  update();
};
el('favorite').onclick = () => {
  favorite = favorite === voice ? -1 : voice;
  try {
    if (favorite === -1) localStorage.removeItem(key);
    else localStorage.setItem(key, choiceId(voices[favorite]));
  } catch {
    el('save').textContent = '首选仅本次有效';
  }
  update();
};
renderScene();
