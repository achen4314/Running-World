import { parts, label, expand, filterMoves, suggest } from '../core/gym.js';
const body = (back) => `<svg viewBox="-60 0 120 242" aria-hidden="true">
<ellipse cy="18" rx="13" ry="16"/>
${[1, -1]
  .map(
    (sign) => `<g transform="scale(${sign} 1)">
<path data-part="neck" d="M0 33L8 31 11 39 22 44 0 49Z"/>
<path data-part="shoulders" d="M18 44Q38 42 38 65L25 59Z"/>
<path data-part="${back ? 'back' : 'chest'}" d="M1 48L18 44 26 60 21 72 Q8 78 1 70Z"/>
<path data-part="${back ? 'back' : 'waist'}" d="M1 73L20 75 17 96 20 105 1 111Z"/>
<path data-part="upper-arms" d="M26 61L38 67 42 93 32 90 25 76Z"/>
<path data-part="lower-arms" d="M32 92L43 94Q50 101 51 123L45 125Z"/>
<path d="M45 126L52 124 57 137 50 142Z"/>
<path data-part="upper-legs" d="M1 113L20 106Q30 131 20 169L8 169 1 129Z"/>
<path data-part="lower-legs" d="M8 171H20Q26 190 17 220H10Z"/>
<path d="M10 222H17L24 234Q18 239 8 235Z"/>
</g>`,
  )
  .join('')}</svg>`;
const mascot = `<svg class="pace-cat" viewBox="0 0 130 120" aria-hidden="true"><ellipse cx="65" cy="109" rx="43" ry="5" fill="#002e2840"/><g stroke="#10282b" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" fill="#fff9ed"><path d="M49 87Q13 102 13 73Q14 62 23 68Q28 84 44 74" fill="#ffc571"/><path d="M50 85L37 101Q26 109 49 107L64 94 80 106Q104 109 88 99L79 81"/><path fill="#66f3c4" d="M42 56L23 78 34 85 43 77 40 91 86 91 83 76 99 66 91 56Z"/><path d="M32 37L36 8 56 20Q68 16 79 19L99 8 101 40Q112 71 69 71Q20 71 32 37Z"/><path fill="#ffc571" d="M32 37L33 27Q66 17 101 28V38Q67 28 32 37Z"/><path d="M57 44V49M86 44V49M68 53Q72 59 76 53" fill="none"/><path stroke="#ff9678" d="M45 52H50M92 52H96"/><path d="M56 84L62 76M67 84L73 76"/></g></svg>`;
export function mountGym(area, { data, write, openTimer, esc }) {
  const wrap = document.createElement('section');
  wrap.className = 'gym';
  area.prepend(wrap);
  wrap.innerHTML = `<details><summary>${mascot}<span><small>STRENGTH　/　01</small><b>肌群训练</b>选部位 · 配动作 · 记组数</span><i>＋</i></summary>
 <div class="picker"><div class="anatomy">${body(false)}${body(true)}</div><div class="choices">${Object.entries(
   parts,
 )
   .map(([k, v]) => `<button data-part="${k}">${v}</button>`)
   .join('')}</div></div>
 <div class="gym-filters"><input type="search" aria-label="筛选肌群动作" placeholder="当前部位 · 中文关键词或英文"><select aria-label="器械"></select></div>
 <div class="flex"><small aria-live="polite"></small><button class="btn primary sm" data-auto>生成本次训练</button></div><div class="results"></div></details><div class="routine"></div>`;
  const $ = (s) => wrap.querySelector(s),
    gear = $('select'),
    search = $('input'),
    results = $('.results'),
    details = $('details');
  let part,
    rows = [],
    matches = [],
    limit,
    seq = 0;
  function routine() {
    const list = data.routine || [];
    $('.routine').innerHTML = list.length
      ? `<div class="flex"><b>本次训练 · ${list.length}</b><button data-clear>结束训练</button></div>` +
        list
          .map(
            (m, i) =>
              `<div class="gym-row"><button data-play="${i}">${esc(m.name)}<small>${esc(m.cue)} · ${data.logs.filter((l) => l.sessionId === data.sessionId && l.exerciseId === m.id).length} 组</small></button><button class="btn sm" data-play="${i}">练习</button><button data-remove="${i}" aria-label="移除动作">×</button></div>`,
          )
          .join('')
      : '';
  }
  function update(list) {
    if (!data.routine?.length || !list.length) data.sessionId = crypto.randomUUID();
    data.routine = list;
    write(data);
    routine();
    render();
  }
  function render() {
    matches = filterMoves(rows, search.value, gear.value);
    $('.flex small').textContent = parts[part] + ' · ' + matches.length + ' 项';
    $('[data-auto]').disabled = !matches.length;
    results.innerHTML =
      matches
        .slice(0, limit)
        .map(
          (m, i) =>
            `<div class="gym-row"><button data-preview="${i}">${esc(m.name)}<small>${esc(m.cue)}</small></button><button class="btn sm" data-add="${i}" ${data.routine?.some((x) => x.id === m.id) ? 'disabled' : ''}>${data.routine?.some((x) => x.id === m.id) ? '已加入' : '＋ 加入'}</button></div>`,
        )
        .join('') +
      (matches.length > limit
        ? '<button class="btn block" data-more>加载更多</button>'
        : matches.length
          ? ''
          : '<p>试试其他器械或关键词</p>');
  }
  async function choose(key) {
    part = key;
    const token = ++seq;
    wrap
      .querySelectorAll('[data-part]')
      .forEach((el) => el.setAttribute('aria-pressed', el.dataset.part === key));
    rows = [];
    limit = 6;
    gear.innerHTML = '<option value="">全部器械</option>';
    search.value = '';
    render();
    results.textContent = '加载中…';
    try {
      const res = await fetch(new URL('../data/' + key + '.json', import.meta.url));
      if (!res.ok) throw Error();
      const moves = expand(key, await res.json());
      if (token !== seq) return;
      rows = moves;
      for (const k of new Set(rows.map((m) => m.equipment))) gear.add(new Option(label(k), k));
      render();
    } catch {
      if (token === seq) results.innerHTML = '<button class="btn" data-retry>重新加载</button>';
    }
  }
  search.oninput = gear.onchange = () => {
    limit = 6;
    render();
  };
  details.ontoggle = () => {
    if (details.open && !part) choose('upper-legs');
  };
  wrap.onclick = (e) => {
    const b = e.target.closest('[data-part],button');
    if (!b) return;
    const d = b.dataset,
      list = data.routine || [];
    if (d.part || 'retry' in d) return choose(d.part || part);
    if ('more' in d) {
      limit += 12;
      render();
    }
    if ('preview' in d) openTimer(matches[d.preview]);
    if ('play' in d) openTimer(list[d.play], 30, data.sessionId);
    if ('add' in d) update([...list, matches[d.add]]);
    if ('remove' in d) update(list.filter((_, i) => i !== +d.remove));
    if ('clear' in d && confirm('结束本次训练？已记录的组会保留。')) update([]);
    if ('auto' in d) {
      const picks = suggest(matches.filter((m) => !list.some((x) => x.id === m.id)));
      update([...list, ...picks]);
      details.open = false;
      $('.routine').scrollIntoView({ block: 'nearest' });
    }
  };
  routine();
}
