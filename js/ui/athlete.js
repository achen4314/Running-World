import {dashboard} from './performance.js';
import { localDay } from '../core/training.js';
const photoKey = 'achen.portrait';
const colors = ['#ff88b2', '#82c8ff', '#66e4bf', '#ffbb79', '#c3a6ff', '#fae274'];
const axes = [
  ['run', '跑姿'],
  ['balance', '平衡'],
  ['squat', '深蹲'],
  ['pushup', '俯卧撑'],
  ['pullup', '引体'],
  ['calf', '提踵'],
];
export function series(state, records, n, now = new Date()) {
  const days = Array.from({ length: n }, (_, i) =>
    localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n + i + 1)),
  );
  const totals = (items) =>
    days.map((day) => items.filter((a) => a[0] === day).reduce((s, a) => s + a[1], 0));
  const km = totals(state.activities.map((a) => [localDay(a.at), Number(a.km) || 0]));
  const mins = totals(state.logs.map((l) => [l.day, (Number(l.seconds) || 0) / 60]));
  const count = totals(records.map((r) => [localDay(r.at), 1]));
  return { days, values: [km, mins, count] };
}
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const point = (i, r) => [100 + Math.sin((i * Math.PI) / 3) * r, 100 - Math.cos((i * Math.PI) / 3) * r];
const poly = (rs) => rs.map((r, i) => point(i, r).join(',')).join(' ');
function radar(values) {
  const xy = values.map((n) => (n ?? 0) * 0.67);
  return `<svg viewBox="0 0 200 200" role="img" aria-label="最近六项测评分布">
 ${[17, 34, 51, 67].map((r) => `<polygon points="${poly(Array(6).fill(r))}" stroke="#ffffff32" fill="#ffffff04"/>`).join('')}
 ${axes
   .map(([, title], i) => {
     const [x, y] = point(i, 87),
       [a, b] = point(i, 67);
     return `<path d="M100 100L${a} ${b}" stroke="#ffffff25"/><text text-anchor="middle" x="${x}" y="${y + 5}" fill="#f5eaf4" font-size="12">${title}</text>`;
   })
   .join('')}
 ${values.every(Number.isFinite) ? `<polygon points="${poly(xy)}" fill="#fa71a440" stroke="#ff86ae" stroke-width="2"/>` : ''}
 ${xy
   .map((r, i) => {
     if (values[i] == null) return '';
     const [x, y] = point(i, r);
     return `<path d="M100 100 L${x} ${y}" stroke="${colors[i]}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="4" fill="${colors[i]}"/>`;
   })
   .join('')}</svg>`;
}
const runner = `<svg viewBox="0 0 240 260" aria-hidden="true"><defs><linearGradient id="silk" x2="0" y2="1"><stop stop-color="#ffe5ee"/><stop offset="1" stop-color="#ef6d9d"/></linearGradient></defs>
<g fill="none" stroke="#ff9ebc" opacity=".45"><circle cx="124" cy="122" r="94"/><circle cx="124" cy="122" r="103" stroke-dasharray="1 6" stroke-width="3"/><path d="M4 127H214M24 160H194M12 185H219"/></g>
<g fill="url(#silk)"><path d="M149 43q8-13 23-6l7 10-4 5 1 6-6 9-11-4-6 7-12-8zM142 62l16 10-7 24-18 19-13 23-33-6 22-33 6-19-22 2-23 27-10-3 24-37 25-3z"/><path d="M150 77l9 26 29-11 8-8 10 5-12 12-39 20-14-18zM90 128l29 5 44 6q12 2 10 14l-13 51 11 17-8 3-21-15 12-49-51-2-21-11z"/><path opacity=".72" d="M89 132l26 14-35 36-52-2-13 15-4-7 12-25 46 1z"/></g></svg>`;
export function athlete(root, { profile, state, records, go, esc, toast, openTest }) {
  let period = 7,
    metric = 0;
  const scores = axes.map(([id]) => {
    const r = records.find(
      (r) =>
        (id === 'run' ? r.kind === 'run' || !r.kind : r.type === id) &&
        Number.isFinite(r.score) &&
        r.result?.valid !== false && !r.result?.quality?.limited,
    );
    return r ? Math.min(100, Math.max(0, Math.round(r.score))) : null;
  });
  const runs = records.filter((r) => r.kind === 'run' || !r.kind);
  const distance = sum(state.activities.map((a) => Number(a.km) || 0));
  root.innerHTML = `<div class="athlete-top"><h2>运动名片</h2><button class="btn sm" data-edit>编辑档案</button></div>
 <div class="hero-grid"><section class="athlete-pass">
 <div class="pass-head"><div><strong>${scores[0] ?? '—'}</strong> <small>跑姿评分</small></div><span>ACHEN　/　${new Date().getFullYear()}</span></div>
 <div class="athlete-art"><button class="portrait" aria-label="选择本机封面照片"></button><div>${radar(scores)}</div></div>
 <h2>${esc(profile.nickname || '跑者')}</h2><div class="motto">${esc(profile.goal || '改善跑姿')}　·　${runs.length} 次跑姿分析</div>
 <div class="ratings">${axes.map(([id, title], i) => `<button data-axis="${id}" style="--tone:${colors[i]}"><span>${title}</span><b>${scores[i] ?? '—'}</b><i><em style="width:${scores[i] ?? 0}%"></em></i></button>`).join('')}</div>
 <footer><span>最近有效评分</span><button data-photo>更换照片</button><button data-clear hidden>移除</button></footer><input class="file-input" type="file" accept="image/*" aria-label="封面照片"></section>
 <section class="card activity-panel"><div class="flex"><h3>运动趋势</h3><div class="switcher"><button data-days="7">7 天</button><button data-days="30">30 天</button></div></div>
 <div class="metrics">${['里程', '训练', '分析'].map((s, i) => `<button data-metric="${i}">${s}<strong></strong></button>`).join('')}</div>
 <div class="history-plot"></div>
 <div class="all-time"><div>累计里程<b>${distance.toFixed(1)} km</b></div><div>训练天数<b>${new Set(state.logs.map((l) => l.day)).size} 天</b></div><div>分析记录<b>${records.length} 次</b></div></div>
 <div class="pass-links"><button data-open="activity">导入活动 ↗</button><button data-open="summary">训练总结 ↗</button><button data-open="me">历史记录 ↗</button></div></section></div>`;
  const $ = (s) => root.querySelector(s),
    all = (s) => root.querySelectorAll(s);
  $('[data-edit]').onclick = () => {
    const el = document.querySelector('#profile');
    el.closest('details').open = true;
    el.scrollIntoView({ block: 'center' });
    el.elements.nickname.focus({ preventScroll: true });
  };
  all('[data-open]').forEach((b) => (b.onclick = () => go(b.dataset.open)));
  all('[data-axis]').forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.axis === 'run') go('run');
        else {
          go('test');
          document.querySelector('#test-back').click();
          openTest(b.dataset.axis);
        }
      }),
  );
  const photo = $('.portrait'),
    file = $('input'),
    remove = $('[data-clear]');
  function show() {
    let url;
    try {
      url = localStorage.getItem(photoKey);
    } catch {}
    photo.innerHTML = runner;
    remove.hidden = true;
    if (url?.startsWith('data:image/jpeg;base64,')) {
      const img = new Image();
      img.alt = '个人封面';
      img.src = url;
      photo.replaceChildren(img);
      remove.hidden = false;
    }
  }
  photo.onclick = $('[data-photo]').onclick = () => file.click();
  remove.onclick = () => {
    localStorage.removeItem(photoKey);
    show();
  };
  file.onchange = async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas'),
        ratio = Math.min(1, 900 / Math.max(img.width, img.height));
      c.width = Math.max(1, Math.round(img.width * ratio));
      c.height = Math.max(1, Math.round(img.height * ratio));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      localStorage.setItem(photoKey, c.toDataURL('image/jpeg', 0.84));
      show();
    } catch {
      toast('照片保存失败，请换一张较小的图片');
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  show();
  function draw() {
    const { days, values } = series(state, records, period),
      units = ['km', '分钟', '次'],
      fmt = (v, i) => v.toFixed(i === 0 ? 1 : i === 1 && v > 0 && v < 1 ? 1 : 0);
    all('[data-days]').forEach((b) => {
      b.setAttribute('aria-pressed', +b.dataset.days === period);
      b.onclick = () => {
        period = +b.dataset.days;
        draw();
      };
    });
    all('[data-metric]').forEach((b, i) => {
      b.setAttribute('aria-pressed', i === metric);
      b.onclick = () => {
        metric = i;
        draw();
      };
      b.querySelector('strong').textContent = fmt(sum(values[i]), i) + ' ' + units[i];
    });
    const vals = values[metric],
      max = Math.max(...vals) || 1,
      coords = vals.map((v, i) => [10 + (i * 300) / (period - 1), 122 - (104 * v) / max]),
      line = coords.map((p) => p.join(',')).join(' ');
    const plot = $('.history-plot');
    plot.innerHTML = `<div class="flex"><output aria-live="polite"></output><small>${vals.filter(Boolean).length} 天有记录</small></div>
 <svg viewBox="0 0 320 140" role="img" aria-label="近 ${period} 天趋势"><defs><linearGradient id="trackfill" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
 ${[18, 70, 122].map((y) => `<path d="M10 ${y}h300" stroke="var(--line)" stroke-dasharray="3 4"/>`).join('')}
 <polygon fill="url(#trackfill)" points="10,122 ${line} 310,122"/><polyline points="${line}" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linejoin="round"/>
 ${coords.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${period === 7 ? 3 : 1.6}" fill="currentColor"/>`).join('')}<circle class="cursor" r="5" stroke="var(--card)" stroke-width="2" fill="currentColor"/></svg>
 <input type="range" min="0" max="${period - 1}" aria-label="查看日期"><div class="flex"><small>${days[0].slice(5)}</small><small>今天</small></div>`;
    const slider = $('.history-plot input');
    slider.oninput = () => {
      const i = +slider.value,
        [x, y] = coords[i];
      $('.cursor').setAttribute('cx', x);
      $('.cursor').setAttribute('cy', y);
      const label = days[i].slice(5) + '　' + fmt(vals[i], metric) + ' ' + units[metric];
      $('output').textContent = label;
      slider.setAttribute('aria-valuetext', label);
    };
    slider.value = period - 1;
    slider.oninput();
  }
  draw();
  dashboard(root,state,records,toast);
}
