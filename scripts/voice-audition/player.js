const el = (id) => document.getElementById(id);
const { cast, lines, japanese, dialogue } = JSON.parse(el('samples').textContent);
const weights = { 甜美度: 30, 角色感: 25, 自然度: 20, 情绪: 15, 辨识度: 10 };
const key = dialogue ? 'howl-finals-v1' : japanese ? 'howl-audition-ja-v1' : 'howl-audition-v1';
let saved = {};
try {
  saved = JSON.parse(localStorage.getItem(key) ?? '{}');
} catch {
  el('save').textContent = '仅本次有效，请导出评分';
}
const records = saved.records ?? {};
const order = cast.map(({ voices }, a) => {
  const ids = Object.keys(voices);
  const old = saved.order?.[a];
  // 追加新候选时保留用户已经听过的编号和评分。
  if (old?.every((id) => ids.includes(id)))
    return old.concat(ids.filter((id) => !old.includes(id)));
  for (let i = ids.length - 1; i > 0; i--) {
    const k = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[k]] = [ids[k], ids[i]];
  }
  return ids;
});
function save() {
  try {
    localStorage.setItem(key, JSON.stringify({ records, order, mix: saved.mix }));
  } catch {
    el('save').textContent = '仅本次有效，请导出评分';
  }
}
save();
let actor = 0,
  scene = 0,
  selected = 0,
  revealed = false,
  sequence = false;
let tracks = [];
function record(a, n) {
  return (records[a + order[a][n]] ??= {
    ratings: [0, 0, 0, 0, 0],
    checks: Array(lines.length).fill(0),
  });
}
function score(r) {
  return r.ratings.includes(0)
    ? null
    : Object.values(weights).reduce((sum, w, i) => sum + (w * r.ratings[i]) / 5, 0);
}
function candidate(a, n) {
  return revealed ? cast[a].voices[order[a][n]].label : '声线 ' + String(n + 1).padStart(2, '0');
}
function button(parent, text, click, cls = '') {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = text;
  b.onclick = click;
  parent.append(b);
  return b;
}
function pressed(b, on) {
  b.setAttribute('aria-pressed', String(on));
}
function stop() {
  sequence = false;
  for (const t of tracks) t.audio.pause();
}
function play(n, all = false) {
  const sound = tracks[n].audio;
  const wasPlaying = !sound.paused;
  stop();
  selected = n;
  sequence = all;
  if (all) sound.currentTime = 0;
  if (!wasPlaying || all)
    sound.play().catch((e) => {
      if (e.name === 'AbortError' || !tracks.some((t) => t.audio === sound)) return;
      stop();
      el('status').textContent = '无法播放，请用 Chrome 打开本地文件';
      update();
    });
  update();
}
function update() {
  el('sequence').textContent = sequence ? '■ 停止连播' : '▶ 连续对比';
  el('reveal').textContent = revealed ? '返回盲听' : '揭晓来源';
  el('selected').textContent = candidate(actor, selected) + ' · 综合评分';
  tracks.forEach(({ row, playBtn, label, clip, audio, meta }, n) => {
    row.classList.toggle('active', selected === n);
    label.textContent = candidate(actor, n);
    playBtn.textContent = audio.paused ? '▶' : 'Ⅱ';
    playBtn.setAttribute('aria-label', (audio.paused ? '播放' : '暂停') + label.textContent);
    meta.textContent = revealed
      ? dialogue
        ? cast[actor].voices[order[actor][n]].note
        : clip.totalMs === null
          ? '预制样片，未测合成延时'
          : (clip.firstMs === null ? '' : '首包 ' + clip.firstMs + ' ms · ') +
            '整段 ' +
            clip.totalMs +
            ' ms'
      : ['未核对', '一致', '有误'][record(actor, n).checks[scene]];
  });
  const r = record(actor, selected);
  el('scenes')
    .querySelectorAll('button')
    .forEach((b, i) => {
      b.textContent = lines[i].tag + ['', ' ✓', ' ×'][r.checks[i]];
    });
  const total = score(r);
  el('score').textContent = total === null ? '待评分' : total + ' / 100';
  el('check')
    .querySelectorAll('button')
    .forEach((b, i) => pressed(b, r.checks[scene] === i + 1));
  el('ratings')
    .querySelectorAll('button')
    .forEach((b, i) => {
      const vote = r.ratings[Math.floor(i / 5)];
      b.classList.toggle('filled', i % 5 < vote);
      b.textContent = i % 5 < vote ? '★' : '☆';
      b.setAttribute('aria-checked', String((i % 5) + 1 === vote));
    });
}
function wave(canvas, samples) {
  const ctx = canvas.getContext('2d');
  const length = Math.floor(samples.length / 90);
  const heights = Array.from({ length: 90 }, (_, i) => {
    let peak = 0;
    for (let j = i * length; j < (i + 1) * length; j++) peak = Math.max(peak, Math.abs(samples[j]));
    return Math.sqrt(peak);
  });
  const max = Math.max(0.001, ...heights);
  const accent = getComputedStyle(document.body).getPropertyValue('--accent');
  return (progress) => {
    ctx.clearRect(0, 0, 540, 80);
    heights.forEach((v, i) => {
      const h = 4 + (72 * v) / max;
      ctx.fillStyle = i < 90 * progress ? accent : '#b7abbc';
      ctx.fillRect(i * 6, 40 - h / 2, 3.6, h);
    });
  };
}
async function analyze(group) {
  const decoder = new OfflineAudioContext(1, 1, 24000);
  await Promise.all(
    group.map(async (t) => {
      const bytes = Uint8Array.from(atob(t.clip.url.split(',')[1]), (v) => v.charCodeAt(0));
      const samples = (await decoder.decodeAudioData(bytes.buffer)).getChannelData(0);
      t.draw = wave(t.canvas, samples);
      t.draw(0);
      t.rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    }),
  );
  if (group !== tracks) return;
  const min = Math.min(...group.map((t) => t.rms));
  if (min > 0) for (const t of group) t.audio.volume = min / t.rms;
  el('status').textContent = '已平衡音量 · 点击波形跳转';
}
function loadScene() {
  stop();
  el('scenes')
    .querySelectorAll('button')
    .forEach((b, i) => pressed(b, i === scene));
  el('cast')
    .querySelectorAll('button')
    .forEach((b, i) => pressed(b, i === actor));
  const profile = cast[actor];
  document.body.dataset.actor = actor;
  el('art').src = 'data:image/webp;base64,' + profile.portrait;
  el('character').innerHTML = '<b>' + profile.name + '</b>' + profile.style;
  el('line').textContent = lines[scene].text;
  el('tracks').replaceChildren();
  tracks = order[actor].map((id, n) => {
    const clip = profile.voices[id].clips[scene];
    const audio = new Audio(clip.url);
    const row = document.createElement('div');
    row.className = 'track';
    el('tracks').append(row);
    const playBtn = button(row, '▶', () => play(n), 'play');
    const info = document.createElement('div');
    row.append(info);
    const label = button(
      info,
      '',
      () => {
        if (selected !== n) stop();
        selected = n;
        update();
      },
      'label',
    );
    const meta = document.createElement('small');
    const canvas = document.createElement('canvas');
    canvas.width = 540;
    canvas.height = 80;
    const clock = document.createElement('time');
    info.append(meta);
    row.append(canvas, clock);
    const track = { row, audio, clip, playBtn, label, meta, canvas };
    canvas.onclick = (event) => {
      if (!Number.isFinite(audio.duration)) return;
      audio.currentTime = (event.offsetX / canvas.clientWidth) * audio.duration;
      if (audio.paused) play(n);
    };
    audio.onloadedmetadata = audio.ontimeupdate = () => {
      if (!Number.isFinite(audio.duration)) return;
      clock.textContent =
        (audio.ended || !audio.currentTime ? audio.duration : audio.currentTime).toFixed(1) + 's';
      track.draw?.(audio.currentTime / audio.duration);
    };
    audio.onended = () => {
      if (tracks[n] !== track || selected !== n) return;
      if (sequence && n + 1 < tracks.length) play(n + 1, true);
      else {
        sequence = false;
        update();
      }
    };
    return track;
  });
  el('status').textContent = '点击播放试听';
  analyze(tracks).catch(() => {
    el('status').textContent = '原音量播放';
  });
  update();
}
cast.forEach(({ name, avatar }, i) => {
  const b = button(el('cast'), name, () => {
    actor = i;
    selected = 0;
    loadScene();
  });
  const img = new Image();
  img.alt = '';
  img.src = 'data:image/webp;base64,' + avatar;
  b.prepend(img);
});
lines.forEach(({ tag }, i) =>
  button(el('scenes'), tag, () => {
    scene = i;
    loadScene();
  }),
);
['一致', '有误'].forEach((text, i) =>
  button(el('check'), text, () => {
    const r = record(actor, selected);
    r.checks[scene] = r.checks[scene] === i + 1 ? 0 : i + 1;
    save();
    update();
  }),
);
Object.keys(weights).forEach((name, i) => {
  const group = document.createElement('div');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', name);
  group.innerHTML = '<label>' + name + '</label>';
  for (let j = 1; j <= 5; j++) {
    const b = button(group, '☆', () => {
      record(actor, selected).ratings[i] = j;
      save();
      update();
    });
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', name + ' ' + j + ' 分');
  }
  el('ratings').append(group);
});
el('sequence').onclick = () => {
  if (sequence) {
    stop();
    update();
  } else play(0, true);
};
el('reveal').onclick = () => {
  revealed = !revealed;
  update();
};
el('count').textContent =
  'AI 合成 · ' + order.flat().length * lines.length + ' 条本地样音 · 离线播放';
el('results').onclick = () => {
  stop();
  update();
  el('list').replaceChildren();
  const rows = [
    ['角色', '声线', ...Object.keys(weights), '总分', ...lines.map((l) => l.tag), '状态'],
  ];
  order.forEach((ids, a) => {
    ids
      .map((_, n) => {
        const r = record(a, n),
          points = score(r);
        const verified = r.checks.filter((v) => v === 1).length;
        const state = r.checks.includes(2)
          ? '台词有误'
          : verified < lines.length
            ? '已核对 ' + verified + '/' + lines.length
            : points === null
              ? '待评分'
              : '可入选';
        return { n, r, points, state, rank: state === '可入选' ? points : -1 };
      })
      .sort((a, b) => b.rank - a.rank)
      .forEach(({ n, r, points, state, rank }, i) => {
        const label = candidate(a, n);
        const row = document.createElement('div');
        row.className = 'entry';
        row.innerHTML =
          '<span>' +
          cast[a].name +
          ' · ' +
          label +
          '</span><small>' +
          state +
          '</small><b>' +
          (rank >= 0 && i === 0 ? '★ ' : '') +
          (points ?? '—') +
          '</b>';
        el('list').append(row);
        rows.push([
          cast[a].name,
          label,
          ...r.ratings.map((x) => x || ''),
          points,
          ...r.checks.map((x) => ['待核对', '一致', '有误'][x]),
          state,
        ]);
      });
  });
  el('export').textContent = revealed ? '导出含来源的评分 CSV' : '导出盲听评分 CSV';
  el('export').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob(['\uFEFF' + rows.map((r) => r.join(',')).join('\r\n')], {
        type: 'text/csv;charset=utf-8',
      }),
    );
    link.download = dialogue
      ? 'Howl-日语精修选秀.csv'
      : japanese
        ? 'Howl-日语配音选秀.csv'
        : 'Howl-声音选秀.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  el('summary').showModal();
};
loadScene();
