import {charts,legacy} from '../core/lab-data.js';
import {catalog} from '../core/training.js';
import {openGuide} from './journey.js';
import {pixel,partner,character} from './pixels.js';
const base = [
  ['run', '跑姿分析', 48, 44, 49, 42, 0],
  ['camera', '拍摄视频', 30, 25, 23, 27, 0],
  ['video', '导入视频', 14, 33, 15, 42, 0],
  ['import', '导入动捕', 12, 15, 13, 11, 0],
  ['tips', '拍摄指南', 38, 9, 40, 10, 0],
  ['demo', '示例跑姿', 23, 49, 37, 56, 0],
  ['test', '动作测试', 72, 31, 73, 26, 1],
  ['squat', '过头深蹲', 63, 12, 65, 9, 1],
  ['posture', '站立体态', 80, 9, 87, 10, 1],
  ['balance', '单腿站立', 90, 23, 88, 39, 1],
  ['calf', '提踵测试', 89, 40, 70, 50, 1],
  ['strength', '力量分析', 77, 64, 77, 70, 2],
  ['press', '哑铃推举', 91, 57, 90, 57, 2],
  ['curl', '哑铃弯举', 90, 78, 88, 85, 2],
  ['row', '哑铃划船', 74, 87, 68, 91, 2],
  ['report', '分析报告', 45, 75, 44, 77, 3],
  ['compare', '两次对比', 58, 61, 56, 63, 3],
  ['profile', '个人中心', 56, 90, 44, 93, 3],
  ['me', '历史记录', 22, 71, 17, 68, 4],
  ['calendar', '训练日历', 10, 59, 13, 56, 4],
  ['trend', '评分趋势', 11, 86, 14, 86, 4],
  ['backup', '备份恢复', 32, 90, 29, 94, 4],
  ['train', '今日训练', 35, 59, 36, 64, 5],
  ['library', '动作库', 35, 40, 34, 38, 5],
  ['plan', '训练计划', 27, 80, 23, 77, 5],
  ['summary', '训练总结', 44, 91, 56, 85, 5],
  ['learn', '运动科学', 57, 25, 56, 23, 6],
  ['coach', '智能教练', 64, 44, 61, 36, 6],
  ['activity', '运动导入', 20, 10, 26, 18, 6],
  ['cloud', '账号同步', 66, 77, 58, 74, 6],
];
const links = [
  [0, 1],
  [0, 2],
  [0, 4],
  [0, 5],
  [0, 6],
  [0, 15],
  [0, 16],
  [0, 18],
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 3],
  [2, 5],
  [6, 7],
  [6, 8],
  [6, 9],
  [6, 10],
  [6, 11],
  [6, 16],
  [7, 8],
  [9, 10],
  [11, 12],
  [11, 13],
  [11, 14],
  [11, 15],
  [11, 16],
  [12, 13],
  [13, 14],
  [15, 16],
  [15, 17],
  [15, 18],
  [16, 18],
  [18, 19],
  [18, 20],
  [18, 21],
  [19, 20],
  [20, 21],
  [5, 18],
];
const groups = [0, 6, 11, 15, 18, 22, 26];
const paths = {
  search: 'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  menu: 'M3 4h18v16H3zM9 4v16',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  center: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  graph:
    'M4 6l8 12 8-14L4 6M7 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M15 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M23 4a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  runner: 'M17 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0M5 10l4-3 5 1 2 4h5M14 8l-4 6 5 3-1 5M10 14l-3 4H2',
};
const icon = (k) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`;
let observer;
export function atlas(root, visit, theme, info, records = []) {
  const nodes = base.map((n) => n.slice()),
    edges = links.concat([
      [22, 0],
      [22, 23],
      [22, 24],
      [22, 25],
      [22, 18],
      [22, 15],
      [23, 11],
      [23, 6],
      [24, 25],
      [26, 27],
      [26, 6],
      [26, 0],
      [27, 15],
      [28, 3],
      [28, 18],
      [29, 17],
    ]);
  const config = JSON.parse(localStorage.getItem('achen.graph') || '{"notes":[],"styles":{}}');
  const save = () => localStorage.setItem('achen.graph', JSON.stringify(config));
  const safe = (x) => String(x).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const again = () => atlas(root, visit, theme, info, records);
  // Keep one shortcut per recent movement so repeated sets do not cover the graph.
  const recent=[];
  for (const row of records) {
    if (!recent.some(r=>r.type===row.type && r.kind===row.kind)) recent.push(row);
    if(recent.length===(innerWidth<700?2:6)) break;
  }
  for (const r of recent) {
    const idx = nodes.length;
    const related = nodes.findIndex((n) => n[0] === r.type);
    edges.push([18, idx], [related >= 0 ? related : r.kind === 'test' ? 6 : r.kind === 'task' ? 22 : 0, idx]);
    nodes.push(['rec' + idx, safe(r.short), 14 + (idx % 5) * 9, 68, idx === base.length ? 23 : 72, idx === base.length ? 11 : 49, 4]);
  }
  config.notes.forEach((n, i) => {
    const parent = Math.max(
      0,
      base.findIndex((b) => b[0] === n.parent),
    );
    edges.push([parent, nodes.length]);
    nodes.push([
      'note' + i,
      safe(n.title),
      base[parent][2] + 7,
      base[parent][3] + 6,
      50,
      50,
      base[parent][6],
    ]);
  });
  const compact = innerWidth < 700;
  const prefs = JSON.parse(localStorage.getItem('achen.journey') || '{}');
  const team = nodes.map(([id],i)=> config.simple && i ? '' : character(id));
  const focusIds = new Set([prefs.focus || 'run', 'coach', 'train', 'profile','plan','me','report']);
  for(const r of recent) focusIds.add(r.kind==='task'?'train':r.kind==='test'?'test':'run');
  if (prefs.focus==='strength') focusIds.add('test');
  if (focusIds.has('run')) focusIds.add('camera');
  const positionKey = compact ? 'mobile' : 'desktop';
  const saved = (config[positionKey] ||= {});
  let expanded = -1;
  function editor(index = -1) {
    const id = nodes[index]?.[0],
      note = id?.startsWith('note') ? config.notes[Number(id.slice(4))] : null;
    const style = config.styles[id] || {};
    const dlg = document.createElement('dialog');
    dlg.className = 'rw-dialog';
    dlg.innerHTML = `<form class="rw-form"><h2>${index < 0 ? '添加知识节点' : nodes[index][1]}</h2>
    ${note || index < 0 ? `<label>名称<input name="title" required maxlength="12"></label><label>笔记<textarea name="body" rows="5" maxlength="4000"></textarea></label><label>关联功能<select name="parent">${base.map((n) => ' <option value="' + n[0] + '">' + n[1] + '</option>').join('')}</select></label>` : ''}
    <label>节点颜色<input name="color" type="color" value="${safe(style.color || '#76d8be')}"></label>
    <label>大小<input name="size" type="range" min="10" max="52" value="${Number(style.size) || 20}"></label>
    <div class="flex"><button type="button" data-close>取消</button>${note ? '<button type="button" data-delete>删除</button>' : ''}<button class="btn primary">保存节点</button></div></form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    if (note) for (const k of ['title', 'body', 'parent']) form.elements[k].value = note[k];
    dlg.onclose = () => dlg.remove();
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    if (note)
      dlg.querySelector('[data-delete]').onclick = () => {
        if (confirm('删除这条笔记？')) {
          config.notes.splice(config.notes.indexOf(note), 1);
          for (let j = Number(id.slice(4)); j < config.notes.length; j++)
            config.styles['note' + j] = config.styles['note' + (j + 1)];
          delete config.styles['note' + config.notes.length];
          save();
          dlg.close();
          again();
        }
      };
    form.onsubmit = (e) => {
      e.preventDefault();
      const { title, body, parent, color, size } = Object.fromEntries(new FormData(form));
      if (title !== undefined && !title.trim()) return;
      config.styles[id || 'note' + config.notes.length] = { color, size };
      if (note) Object.assign(note, { title, body, parent });
      else if (index < 0) config.notes.push({ title, body, parent });
      save();
      dlg.close();
      again();
    };
    dlg.showModal();
  }
  function enter(id) {
    if (id.startsWith('note')) editor(nodes.findIndex((n) => n[0] === id));
    else if (id.startsWith('rec')) recent[Number(id.slice(3)) - base.length].open();
    else visit(id);
  }
  observer?.disconnect();
  root.innerHTML = `<aside><div class="wordmark"><i>${icon('runner')}</i>Achen Running</div>
  <label class="lookup">${icon('search')}<input type="search" placeholder="搜索功能、动作、图表" aria-label="搜索节点"><kbd>/</kbd></label>
  <button class="today-link" data-to="train">今日训练 <span>↗</span></button><div class="tree"><small>功能目录</small>
  ${groups.map((k, g) => `<details ${g === 0 ? 'open' : ''}><summary><i class="g${g}"></i>${nodes[k][1]}</summary>${nodes.map(([id, label, , , , , group], i) => (group === g ? `<button data-to="${id}">${label}</button>` : '')).join('')}</details>`).join('')}<div class="quick-hits"></div><p hidden>没有匹配的功能</p></div>
  <button class="account" data-to="profile">${icon('user')}<span></span> ›</button></aside>
  <div class="workspace"><header><button id="fold" aria-label="展开或收起目录">${icon('menu')}</button><b>${icon('graph')} 运动图谱</b><button id="add-note" aria-label="添加知识节点">＋</button><button id="find" aria-label="查找节点">${icon('search')}</button><button id="motion" aria-label="动态背景">≈</button><button id="light" aria-label="切换深浅色">${icon('sun')}</button></header>
  <div class="atlas-launch"><button data-to="train">今日训练</button><button data-to="camera">拍摄分析</button><button data-to="library">动作库</button><button class="open-lab">图表库</button></div><div class="crew-bar"><button id="rw-guide">${pixel(7)}${prefs.focus?'我的向导':'新手引导'}</button><button id="rw-view" aria-pressed="${!!config.personal}">${config.personal?'全部节点':'我的图谱'}</button><button id="rw-skin" aria-pressed="${!config.simple}">${config.simple?'显示伙伴':'简洁模式'}</button></div><div class="field"><div class="network"><svg class="links" width="100%" height="100%">${edges.map(() => '<line/>').join('')}</svg>
  ${nodes.map(([id, label, , , , , g], i) => `<button data-to="${id}" class="orb g${g} ${groups.includes(i) ? 'hub' : ''} ${i === 0 ? 'core' : ''}"><i>${team[i]}</i><span>${label}</span></button>`).join('')}</div></div>
  <div class="tools"><button aria-label="缩小">−</button><output>100%</output><button aria-label="放大">+</button><button aria-label="重置视图">${icon('center')}</button></div>
  <button class="pass-shortcut" data-to="profile" aria-label="个人中心"><span class="mini-face">${pixel(partner())}</span> 我的</button></div>`;
  const $ = (s) => root.querySelector(s),
    field = $('.field'),
    net = $('.network'),
    input = $('input');
  $('#rw-guide').onclick=()=>openGuide(visit,again);
  for(const [sel,key] of [['#rw-view','personal'],['#rw-skin','simple']]){
    $(sel).onclick=()=>{config[key]=!config[key];save();again()};
  }
  $('.open-lab').onclick=()=>{visit('profile');document.querySelector('.lab-entry')?.click()};
  $('.account span').textContent = info;
  const orbs = [...net.querySelectorAll('button')],
    lines = [...net.querySelectorAll('line')];
  orbs.forEach((el,i)=>{
    if(team[i]) {
      el.classList.add('crew');
      el.style.setProperty('--delay',-(i*.63)+'s');
    }
    if(prefs.focus===nodes[i][0]) el.classList.add('goal');
    if(nodes[i][0].startsWith('rec')) el.classList.add('recent');
  });
  let x = 0,
    y = 0,
    z = 1,
    drag = false;
  $('#add-note').onclick = () => editor();
  const pos = [],
    fixed = new Set();
  let raf,
    held = -1;
  function paint() {
    pos.forEach(([a, b], i) => Object.assign(orbs[i].style, { left: a + 'px', top: b + 'px' }));
    edges.forEach(([a, b], i) => {
      lines[i].style.display = orbs[a].hidden || orbs[b].hidden ? 'none' : '';
      [...pos[a], ...pos[b]].forEach((v, j) => lines[i].setAttribute(['x1', 'y1', 'x2', 'y2'][j], v));
    });
  }
  function settle() {
    cancelAnimationFrame(raf);
    let count = 0;
    const w = net.clientWidth,
      h = net.clientHeight;
    const step = () => {
      if (!net.isConnected || !w || !h) return;
      const shift = pos.map(() => [0, 0]);
      const push = (a, b, strength) => {
        if (orbs[a].hidden || orbs[b].hidden) return;
        let dx = pos[a][0] - pos[b][0] || 0.1,
          dy = pos[a][1] - pos[b][1] || 0.2;
        const dist = Math.hypot(dx, dy);
        const min = team[a] && team[b] ? 103 : team[a] || team[b] ? 84 : 57;
        const f = strength
          ? Math.min(0, (Math.min(w, h) * 0.21 - dist) * 0.012)
          : Math.max(0, Math.min(9, (min - dist) * 0.23, (86 - Math.abs(dx)) * 0.25));
        for (const [k, v] of [dx, dy].entries()) {
          shift[a][k] += (f * v) / dist;
          shift[b][k] -= (f * v) / dist;
        }
        if (!strength && Math.abs(dx) < 77 && Math.abs(dy) < 39) {
          shift[a][1] += Math.sign(dy) * 1.9;
          shift[b][1] -= Math.sign(dy) * 1.9;
        }
      };
      pos.forEach((_, i) => {
        for (let j = 0; j < i; j++) push(i, j, false);
      });
      edges.forEach(([a, b]) => push(a, b, true));
      pos.forEach((p, i) => {
        if (i === held || fixed.has(i)) return;
        for (let k = 0; k < 2; k++) {
          const span = k ? h : w,
            anchor = (nodes[i][(compact ? 4 : 2) + k] * span) / 100;
          const margin = k ? team[i]? 51:34 : 41;
          p[k] = Math.max(
            margin,
            Math.min(span - margin, p[k] + (shift[i][k] + (anchor - p[k]) * 0.095) * (1 - count / 72)),
          );
        }
      });
      if (++count < 72 && matchMedia('(prefers-reduced-motion: reduce)').matches) return step();
      paint();
      if (count < 72) raf = requestAnimationFrame(step);
    };
    step();
  }
  function layout() {
    const mobile = field.clientWidth < 660;
    nodes.forEach((n, i) => {
      const style = config.styles[n[0]],
        orb = orbs[i];
      if (style) {
        orb.style.setProperty('--dot', style.color);
        orb.firstElementChild.style.width = orb.firstElementChild.style.height = style.size + 'px';
      }
      const coord = n.slice(mobile ? 4 : 2, mobile ? 6 : 4);
      pos[i] = [(coord[0] * net.clientWidth) / 100, (coord[1] * net.clientHeight) / 100];
      orb.hidden = config.personal ? i<base.length && !focusIds.has(n[0]) && !config.notes.some(note=>note.parent===n[0]) : compact && i < base.length && [3, 4, 5, 8, 9, 10, 16, 19, 20, 21, 25, 28, 29].includes(i);
      if (saved[n[0]] && !n[0].startsWith('rec')) {
        pos[i] = [saved[n[0]][0] * net.clientWidth, saved[n[0]][1] * net.clientHeight];
        fixed.add(i);
      }
    });
    settle();
  }
  function expand(i) {
    expanded = expanded === i ? -1 : i;
    if (expanded < 0) {
      layout();
      return;
    }
    const adjacent = new Set([i]);
    edges.forEach(([a, b]) => {
      if (i === a || i === b) {
        adjacent.add(a);
        adjacent.add(b);
      }
    });
    orbs.forEach((b, k) => (b.hidden = !adjacent.has(k)));
    settle();
  }
  observer = new ResizeObserver(layout);
  observer.observe(field);
  layout();
  function transform() {
    net.style.transform = `translate(${x}px,${y}px) scale(${z})`;
    $('output').textContent = Math.round(z * 100) + '%';
  }
  function zoom(f, cx = 0, cy = 0) {
    const next = Math.max(0.6, Math.min(3, z * f));
    x = cx + ((x - cx) * next) / z;
    y = cy + ((y - cy) * next) / z;
    z = next;
    transform();
  }
  const [minus, plus, reset] = root.querySelectorAll('.tools button');
  minus.onclick = () => zoom(1 / 1.2);
  plus.onclick = () => zoom(1.2);
  reset.onclick = () => {
    x = y = 0;
    z = 1;
    expanded = -1;
    fixed.clear();
    Object.keys(saved).forEach((k) => delete saved[k]);
    save();
    layout();
    transform();
  };
  const motion=$('#motion');
  const syncMotion=()=>{
    const off=localStorage.getItem('achen.motion')==='off';
    document.body.classList.toggle('still',off);
    motion.setAttribute('aria-pressed',String(!off));
    motion.title=off?'开启动效':'暂停动效';
    motion.textContent=off?'▷':'≈';
  };
  motion.onclick=()=>{localStorage.setItem('achen.motion',document.body.classList.contains('still')?'on':'off');syncMotion()};
  syncMotion();
  $('#light').onclick = theme;
  $('#fold').onclick = () => root.classList.toggle('folded');
  $('#find').onclick = () => {
    root.classList.toggle('folded', innerWidth < 850);
    input.focus();
  };
  root.onkeydown = (e) => {
    if (e.key === 'Escape') {
      input.value = '';
      input.oninput();
      input.blur();
      root.classList.toggle('folded', false);
    }
  };
  input.oninput = () => {
    const q = input.value.trim().toLowerCase();
    let hits = 0;
    root.querySelectorAll('details').forEach((d, i) => {
      let n = 0;
      d.querySelectorAll('button').forEach((b) => {
        b.hidden = !!q && !b.textContent.includes(q) && !b.dataset.to.includes(q);
        if (!b.hidden) n++;
      });
      d.hidden = !n;
      d.open = q ? !!n : i === 0;
      hits += n;
    });
    const matches=$('.quick-hits');
    matches.replaceChildren();
    if(q){
      const routes=[...catalog.filter(m=>m.test&&!base.some(n=>n[0]===m.id)).map(m=>[m.id,m.name]),
        ...[...charts,...legacy].map(([id,title])=>['chart:'+id,title])];
      for(const [id,title] of routes){
        if(!title.toLowerCase().includes(q)&&!id.toLowerCase().includes(q))continue;
        const button=document.createElement('button');
        button.textContent=(id.startsWith('chart:')?'图表 · ':'测试 · ')+title;
        button.onclick=()=>visit(id);
        matches.append(button);
        hits++;
      }
    }
    $('.tree p').hidden = !!hits;
    orbs.forEach((b) =>
      b.classList.toggle('dim', !!q && !b.textContent.includes(q) && !b.dataset.to.includes(q)),
    );
  };
  input.onkeydown = (e) => {
    if(e.key==='Enter'&&!e.isComposing) ($('.tree details:not([hidden]) button:not([hidden])')||$('.quick-hits button'))?.click();
  };
  let timer;
  root.querySelectorAll('[data-to]').forEach((b) => {
    const i = orbs.indexOf(b);
    b.onclick = (e) => {
      if (drag && e.detail && i >= 0) return;
      clearTimeout(timer);
      if (i < 0 || !e.detail) enter(b.dataset.to);
      else if (e.detail === 2) expand(i);
      else timer = setTimeout(() => enter(b.dataset.to), 225);
    };
    if (i >= 0)
      b.oncontextmenu = (e) => {
        e.preventDefault();
        editor(i);
      };
  });
  function focus(k) {
    const near = new Set([k]);
    edges.forEach(([a, b], i) => {
      const match = a === k || b === k;
      lines[i].classList.toggle('hot', match);
      if (match) {
        near.add(a);
        near.add(b);
      }
    });
    orbs.forEach((b, i) => b.classList.toggle('faint', k >= 0 && !near.has(i)));
  }
  orbs.forEach((b, i) => {
    b.onpointerenter = () => focus(i);
    b.onpointerleave = () => focus(-1);
    b.onfocus = () => focus(i);
    b.onblur = () => focus(-1);
  });
  field.onwheel = (e) => {
    e.preventDefault();
    const r = field.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
  };
  const pointers = new Map();
  const distance = () => {
    const [a, b] = pointers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  field.onpointerdown = (e) => {
    if (!pointers.size) {
      drag = false;
      held = orbs.indexOf(e.target.closest('.orb'));
    } else held = -1;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  field.onpointermove = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    if (!drag && Math.hypot(dx, dy) < 5) return;
    drag = true;
    field.setPointerCapture(e.pointerId);
    const d = pointers.size === 2 ? distance() : 0;
    p.x = e.clientX;
    p.y = e.clientY;
    if (d) zoom(distance() / d);
    else if (held >= 0) {
      pos[held][0] += dx / z;
      pos[held][1] += dy / z;
      paint();
    } else {
      x += dx;
      y += dy;
      transform();
    }
  };
  field.onpointerup = field.onpointercancel = (e) => {
    pointers.delete(e.pointerId);
    if (held >= 0 && drag) {
      fixed.add(held);
      pos[held] = pos[held].map((v, k) =>
        Math.max(10, Math.min((k ? net.clientHeight : net.clientWidth) - 10, v)),
      );
      if (!nodes[held][0].startsWith('rec')) {
        saved[nodes[held][0]] = [pos[held][0] / net.clientWidth, pos[held][1] / net.clientHeight];
        save();
      }
      held = -1;
      settle();
    }
  };
  field.onpointerleave = (e) => {
    if (!drag) pointers.delete(e.pointerId);
  };
}
