const el = (id) => document.getElementById(id);
const audio = document.querySelector('audio');
const { voices, lines, tracks } = JSON.parse(el('samples').textContent);
const pad = (n) => String(n).padStart(2, '0');
const time = (s) => pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s % 60));
const image = (base64) => 'data:image/webp;base64,' + base64;
const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
let mode, current, single;

function button(label, action) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = action;
  return b;
}

const cast = voices.map(({ name, avatar }, n) => {
  const b = button(name, () => {
    const matches = (line) => line.seat === n + 1;
    const next = lines.findIndex((line, i) => i > current && matches(line));
    jump(next < 0 ? lines.findIndex(matches) : next);
  });
  const img = new Image();
  img.src = image(avatar);
  img.alt = '';
  b.prepend(img);
  b.title = '跳到' + name + '的下一次发言';
  el('cast').append(b);
  return b;
});
const rows = lines.map(({ seat, text }, i) => {
  const row = document.createElement('div');
  const line = button('', () => jump(i));
  const name = document.createElement('b');
  name.textContent = voices[seat - 1].name;
  const number = document.createElement('small');
  number.textContent = seat + '号';
  line.append(number, name, text);
  const pair = button('中 → 日', () => jump(i, 'pair', true));
  pair.setAttribute('aria-label', '中日对比 · ' + text);
  row.append(line, pair);
  el('lines').append(row);
  return row;
});

function display({ i, lang }) {
  el('lang').textContent = lang === 'zh' ? '中文' : '日语';
  if (current === i) return;
  current = i;
  const { seat, text } = lines[i];
  const speaker = voices[seat - 1];
  el('name').textContent = speaker.name;
  el('take').textContent = seat + '号 · ' + speaker.label;
  el('caption').textContent = text;
  el('portrait').src = image(speaker.portrait);
  el('stage').dataset.seat = seat;
  el('count').textContent = pad(i + 1) + ' / ' + lines.length;
  el('prev').disabled = i === 0;
  el('next').disabled = i === lines.length - 1;
  cast.forEach((b, n) => b.setAttribute('aria-current', String(n + 1 === seat)));
  rows.forEach((row, n) => row.setAttribute('aria-current', String(n === i)));
  const panel = el('lines');
  const top = rows[i].offsetTop;
  if (top < panel.scrollTop || top + rows[i].offsetHeight > panel.scrollTop + panel.clientHeight) {
    panel.scrollTop = top - (panel.clientHeight - rows[i].offsetHeight) / 2;
  }
}

function controls() {
  const label = audio.paused ? '播放' : '暂停';
  el('play').title = label;
  el('play').setAttribute('aria-label', label);
  el('play').classList.toggle('playing', !audio.paused);
}

function progress(s) {
  el('clock').textContent = time(s);
  el('seek').value = s;
  el('seek').style.setProperty('--played', (s / tracks[mode].duration) * 100 + '%');
}

function resume() {
  audio.play().catch((e) => {
    if (e.name !== 'AbortError') el('hint').textContent = '播放失败，请用 Chrome 打开本地文件';
  });
}

// 切换时按同一句台词定位。两版长度不同，直接沿用秒数会听到别人的发言。
function jump(i, target = mode, once = false, play = true) {
  const previous = single?.previous ?? mode;
  const track = tracks[target];
  if (mode !== target) {
    mode = target;
    audio.src = track.url;
    el('seek').max = track.duration;
    el('total').textContent = time(Math.round(track.duration));
    for (const b of el('modes').children) pressed(b, b.dataset.mode === mode);
  }
  const cue = track.cues.find((c) => c.i === i);
  single = once ? { i, previous, end: track.cues.find((c) => c.i > i)?.start ?? Infinity } : null;
  el('hint').textContent = once ? '单句对比 · 先中文，后日语' : '切换语言，从当前句开始播放';
  audio.currentTime = cue.start;
  display(cue);
  progress(cue.start);
  if (play) resume();
}

function sync() {
  const s = audio.currentTime;
  // 中日对比的句尾留有 450 毫秒间隔，在间隔内停下，回到对比前的句子。
  if (single && (audio.ended || s >= single.end - 0.3)) {
    audio.pause();
    jump(single.i, single.previous, false, false);
    return;
  }
  display(tracks[mode].cues.findLast((c) => c.start <= s + 0.001));
  progress(s);
}
for (const b of el('modes').children) {
  b.onclick = () => jump(audio.ended ? 0 : current, b.dataset.mode);
}
el('play').onclick = () => {
  if (audio.ended) jump(0);
  else if (audio.paused) resume();
  else audio.pause();
};
el('restart').onclick = () => jump(0);
el('prev').onclick = () => jump(current - 1);
el('next').onclick = () => jump(current + 1);
el('seek').oninput = (e) => {
  single = null;
  el('hint').textContent = '切换语言，从当前句开始播放';
  audio.currentTime = e.target.valueAsNumber;
  sync();
};
audio.onplay = audio.onpause = controls;
audio.ontimeupdate = audio.onseeked = audio.onended = sync;
jump(0, 'zh', false, false);
