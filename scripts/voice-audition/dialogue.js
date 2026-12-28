/* 与 player.js 打包到同一个脚本。声线编号、揭晓状态、存储均沿用主面板。 */
const mix = el('mix');
const { turns, original, pick } = dialogue;
let current = null,
  nextTurn = null;
let choices = pick.map((id, a) => (order[a].includes(saved.mix?.[a]) ? saved.mix[a] : id));
const selects = cast.map(({ name, avatar }, a) => {
  const label = document.createElement('label');
  const img = new Image();
  img.alt = '';
  img.src = 'data:image/webp;base64,' + avatar;
  const select = document.createElement('select');
  select.setAttribute('aria-label', name + '的声线');
  for (const id of order[a]) select.add(new Option('', id));
  select.onchange = () => choose(selects.map((s) => s.value));
  label.append(img, name, select);
  el('choices').append(label);
  return select;
});
const cues = turns.map(({ actor, text }, i) => {
  const b = button(el('turns'), text, () => {
    if (b.getAttribute('aria-pressed') === 'true') stopMix();
    else playTurn(i, false);
  });
  const name = document.createElement('b');
  name.textContent = cast[actor].name;
  b.prepend(name);
  return b;
});

function stopMix() {
  clearTimeout(nextTurn);
  if (current) {
    current.onended = null;
    current.pause();
    current = null;
  }
  for (const b of cues) pressed(b, false);
  el('playMix').textContent = '▶ 播放对话';
  el('mixStatus').textContent = '';
}
function playTurn(i, all) {
  stopMix();
  const a = turns[i].actor;
  const audio = new Audio(cast[a].voices[choices[a]].turns[i]);
  current = audio;
  pressed(cues[i], true);
  el('playMix').textContent = '■ 停止播放';
  audio.onended = () => {
    if (all && i + 1 < turns.length) nextTurn = setTimeout(() => playTurn(i + 1, true), 150);
    else stopMix();
  };
  audio.play().catch(() => {
    if (current !== audio) return;
    stopMix();
    el('mixStatus').textContent = '无法播放，请用 Chrome 打开本地文件';
  });
}
function refreshMix() {
  selects.forEach((select, a) => {
    Array.from(select.options).forEach((option, n) => {
      option.text = candidate(a, n);
    });
    select.value = choices[a];
  });
  pressed(
    el('baseline'),
    original.every((id, a) => choices[a] === id),
  );
  pressed(
    el('suggested'),
    pick.every((id, a) => choices[a] === id),
  );
  el('mixReveal').textContent = el('reveal').textContent;
}
function choose(ids) {
  stopMix();
  choices = ids;
  saved.mix = ids;
  save();
  refreshMix();
}
el('baseline').onclick = () => choose(original);
el('suggested').onclick = () => choose(pick);
el('playMix').onclick = () => (current ? stopMix() : playTurn(0, true));
el('mixReveal').onclick = () => {
  el('reveal').click();
  refreshMix();
};
el('openMix').hidden = false;
el('openMix').onclick = () => {
  stop();
  update();
  refreshMix();
  mix.showModal();
};
el('closeMix').onclick = () => mix.close();
mix.onclose = stopMix;
