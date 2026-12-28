const el = (id) => document.getElementById(id);
const library = JSON.parse(el('samples').textContent);
const { cast, portrait, originals, recast, refinements, tempo, duo, yuzu } = library;
let { scenes, voices } = library;
const refine = voices.some((v) => v.take);
const key = originals
  ? 'howl-originals-v1-'
  : refine
    ? 'howl-sumire-takes-favorite-v1'
    : 'howl-sumire-favorite-v1';
function number(n) {
  const id = String(n + 1).padStart(2, '0');
  if (originals) return id + ' ' + voices[n].name;
  if ((tempo || yuzu) && voices[n].base === 'A') return '原版 A';
  if (duo && voices[n].base && !voices[n].locked) return '原版 ' + voices[n].base;
  if (voices[n].base) return (voices[n].locked ? '定稿 ' : '上轮 ') + voices[n].base;
  if (recast) return voices[n].label === '原版' ? '原版' : '版本 ' + voices[n].label;
  if (refine) return n === 0 ? '原版 01' : '版本 ' + voices[n].take;
  return '声线 ' + id;
}
const choiceId = (v) => v.label ?? v.take ?? v.preset;
const paired = () => refine || voices[0].label === '原版' || (voices[0].base && !voices[0].locked);
const oneLine = (kind) => ['line', 'compare', 'pair', 'processing'].includes(kind);
document.body.classList.toggle('takes', refine);
document.body.classList.toggle('originals', !!originals);
document.body.classList.toggle('recast', !!recast);
const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
let scene = (originals || recast) && !tempo && !duo ? 0 : 1,
  voice = 0,
  reference = 0,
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
} else if (!recast) {
  el('portrait').src = 'data:image/webp;base64,' + portrait;
  try {
    const stored = localStorage.getItem(key);
    favorite = voices.findIndex((v) => choiceId(v) === stored);
  } catch {
    el('save').textContent = '首选仅本次有效';
  }
}

let voiceButtons = [];
function mountVoices() {
  el('voices').replaceChildren();
  voiceButtons = voices.map((_, n) =>
    addButton(el('voices'), number(n), () => {
      const start = queue[0]?.i;
      voice = n;
      if (start === undefined) update();
      else play(oneLine(mode) ? 'line' : 'single', start, current.paused && !current.ended);
    }),
  );
}
let role;
const roleButtons = [];
const picks = [];
const roundKey = ['yuzu', 'duo', 'tempo', 'refinements', 'recast'].find((k) => library[k]);
const pickKey = (person) => 'howl-' + roundKey + '-v1-' + person.name;
const versionCount = () => ({ 2: '两版', 4: '四版', 5: '五版' })[voices.length];

// 只切换本角色的候选索引。固定搭档共用同一条录音，比较队列不会跨角色。
function selectRole(r) {
  if (role === r) return;
  if (role !== undefined) stop();
  role = r;
  const person = recast[r];
  const ids = [...library.voices.keys()].filter((i) => library.voices[i].role === r);
  voices = ids.map((i) => library.voices[i]);
  scenes = library.scenes.map((s) => ({
    ...s,
    turns: s.turns.map((t) =>
      t.clips.length === 1 ? t : { ...t, guest: true, clips: ids.map((i) => t.clips[i]) },
    ),
  }));
  const first = voices[0];
  reference = 0;
  const picker = el('reference');
  picker.replaceChildren();
  voices.forEach((v, n) => {
    if (v.base && !v.locked) picker.add(new Option('对照' + number(n), String(n)));
  });
  picker.hidden = picker.options.length < 2;
  favorite = first.locked ? -1 : voices.findIndex((v) => v.label === picks[r]);
  voice = favorite >= 0 ? favorite : paired() ? 1 : 0;
  compareTo = 1;
  let subtitle = paired() ? '原声精修' : '新音色';
  if (refinements || tempo || duo || yuzu) {
    if (first.locked) subtitle = '已定稿';
    else if (yuzu) subtitle = '原声与短句';
    else if (duo) subtitle = first.base === 'B' ? '轻柔带笑' : '轻快接话';
    else if (tempo) subtitle = first.base === 'A' ? '只调语速' : '自然对话';
    else if (first.processing) subtitle = 'C 与三条预置声';
    else subtitle = first.base ? '同音色精修' : '四种新风格';
  }
  el('selection').textContent = person.name + ' · ' + subtitle;
  el('favorite').hidden = el('all').hidden = !!first.locked;
  el('processing').hidden = !first.processing;
  el('guide').hidden = !picker.hidden || !!first.processing || !!first.locked;
  el('voices').setAttribute('aria-label', person.name + '的候选版本');
  el('voices').style.setProperty('--versions', voices.length);
  if (!first.locked) el('all').textContent = versionCount() + '连播';
  roleButtons.forEach((b, i) => pressed(b, i === r));
  mountVoices();
  renderScene();
}

function roleBadge(i) {
  const fixed = library.voices.find((v) => v.role === i && v.locked);
  roleButtons[i].querySelector('small').textContent = fixed
    ? '定稿 ' + fixed.label
    : picks[i]
      ? '♥ ' + picks[i]
      : '未选';
}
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
    if (!turns.some((t) => t.actor === a && !t.guest && t.clips.length === 1)) return;
    const tag = document.createElement('span');
    tag.append(avatar(cast[a]), cast[a].name + ' · ' + id);
    el('partners').append(tag);
  });
  sceneButtons.forEach((b, s) => pressed(b, s === scene));
  el('turns').replaceChildren();
  turns.forEach(({ actor, text, clips, guest }, i) => {
    const row = document.createElement('div');
    row.dataset.actor = guest || clips.length > 1 ? 2 : actor === 2 ? 3 : actor;
    const line = addButton(row, '', () => play('line', i));
    const speaker = document.createElement('strong');
    speaker.textContent = cast[actor].name;
    line.append(avatar(cast[actor]), speaker, text);
    if (clips.length > 1) {
      if (paired()) {
        const pair = addButton(row, '', () => play('pair', i));
        pair.className = 'pair';
      }
      const compare = addButton(
        row,
        recast
          ? voices.length === 2
            ? 'A/B 对比'
            : versionCount() + '对比'
          : originals
            ? '六人对比'
            : refine
              ? '五版对比'
              : '四声对比',
        () => play('compare', i),
      );
      compare.setAttribute('aria-label', compare.textContent + ' · ' + text);
    }
    el('turns').append(row);
  });
  if (recast) showActor(recast[role]);
  update();
}

function showActor(v) {
  if (el('portrait').alt !== v.name) {
    el('portrait').src = 'data:image/webp;base64,' + v.portrait;
    el('portrait').alt = v.name;
  }
  el('character').textContent = v.name;
  for (const row of el('turns').querySelectorAll('[data-actor="2"]')) {
    const speaker = row.querySelector('strong');
    if (speaker.textContent === v.name) continue;
    speaker.textContent = v.name;
    row.querySelector('img').replaceWith(avatar(v));
  }
}
function showOriginal() {
  const v = voices[voice];
  const id = String(voice + 1).padStart(2, '0');
  showActor(v);
  el('selection').textContent = v.name + ' · 原版';
  el('version').textContent = '原版 ' + id + (revealed ? ' · 克隆池第 ' + v.slot + ' 条' : '');
  el('reveal').textContent = revealed ? '返回盲听' : '揭晓来源';
  Array.from(el('marks').children).forEach((b) => pressed(b, b.textContent === marks[voice]));
  voiceButtons.forEach((b, n) => {
    pressed(b, n === voice);
    b.textContent = number(n);
    const detail = document.createElement('small');
    detail.textContent = marks[n] || '未标记';
    b.dataset.result = marks[n] || '';
    b.append(detail);
  });
}
function showVersions() {
  if (voice !== reference) compareTo = voice;
  const v = voices[voice];
  el('version').textContent = number(voice) + (revealed ? ' · ' + (v.source ?? v.name) : '');
  el('reveal').textContent = revealed ? '返回盲听' : refine || recast ? '揭晓侧重' : '揭晓音色';
  voiceButtons.forEach((b, n) => {
    pressed(b, n === voice);
    b.textContent = number(n) + (n === favorite ? ' ♥' : '');
    if (revealed) {
      const detail = document.createElement('small');
      detail.textContent = recast
        ? voices[n].style
        : refine
          ? voices[n].name
          : voices[n].name + ' · ' + voices[n].preset;
      b.append(detail);
      if ((duo || yuzu) && !v.locked) {
        const lines = scenes[scene].turns.filter((t) => t.guest);
        const seconds = lines.reduce((sum, t) => sum + t.clips[n].duration, 0);
        const length = document.createElement('small');
        length.textContent = (lines.length > 1 ? '共 ' : '') + seconds.toFixed(1) + ' 秒';
        b.append(length);
      }
    }
  });
  pressed(el('favorite'), favorite === voice);
  el('favorite').textContent = favorite === voice ? '♥ 已选为首选' : '♡ 标为首选';
}

function update() {
  if (originals) showOriginal();
  else showVersions();
  const active = queue[0];
  Array.from(el('turns').children).forEach((row, i) => {
    row.classList.toggle('active', active?.i === i);
    const pair = row.querySelector('.pair');
    if (pair) {
      pair.textContent = (voices[reference].base ?? '原版') + ' → ' + choiceId(voices[compareTo]);
      pair.setAttribute('aria-label', pair.textContent + ' · ' + scenes[scene].turns[i].text);
      pressed(pair, mode === 'pair' && active?.i === i);
    }
  });
  const paused = current && current.paused && !current.ended;
  el('play').textContent = !active ? '▶ 播放对话' : paused ? '▶ 继续' : 'Ⅱ 暂停';
  el('stop').disabled = !active;
  pressed(el('all'), mode === 'all');
  pressed(el('processing'), mode === 'processing');
  const duration = scenes[scene].turns.reduce(
    (sum, t) => sum + t.clips[t.clips.length > 1 ? voice : 0].duration,
    0,
  );
  el('status').textContent =
    mode === 'processing'
      ? active.before
        ? 'C · 降噪前'
        : 'C · 降噪后'
      : active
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
  current = new Audio(item.before ? scenes[scene].before : clip.url);
  current.onended = () => {
    const following = queue[1];
    if (!following) return stop();
    const gap = oneLine(mode) ? 450 : following.n === voice ? 150 : 900;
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
      ? [reference, compareTo]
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
el('reference').onchange = (event) => {
  stop();
  reference = Number(event.target.value);
  if (compareTo === reference) compareTo = voices.findIndex((v) => !v.base);
  update();
};
el('processing').onclick = () => {
  stop();
  const i = scenes[scene].turns.findIndex((t) => t.guest);
  mode = 'processing';
  queue = [
    { n: 0, i, before: true },
    { n: 0, i },
  ];
  next();
};
el('stop').onclick = stop;
el('reveal').onclick = () => {
  revealed = !revealed;
  update();
};
el('favorite').onclick = () => {
  favorite = favorite === voice ? -1 : voice;
  const storageKey = recast ? pickKey(recast[role]) : key;
  if (recast) {
    picks[role] = favorite === -1 ? null : choiceId(voices[favorite]);
    roleBadge(role);
  }
  try {
    if (favorite === -1) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choiceId(voices[favorite]));
  } catch {
    el('save').textContent = '首选仅本次有效';
  }
  update();
};
if (recast) {
  el('roles').hidden = false;
  recast.forEach((person, i) => {
    const b = addButton(el('roles'), '', () => selectRole(i));
    b.append(avatar(person), person.name, document.createElement('small'));
    roleButtons.push(b);
    try {
      picks[i] = localStorage.getItem(pickKey(person));
    } catch {
      el('save').textContent = '首选仅本次有效';
    }
    roleBadge(i);
  });
  const initial = yuzu ? '柚希' : duo ? '星璃' : tempo ? '薄荷' : '青岚';
  selectRole(recast.findIndex((p) => p.name === initial));
} else {
  mountVoices();
  renderScene();
}
