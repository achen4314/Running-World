import { matchedRuns } from '../core/comparison.js';
import { timedSession, completedSets, describeBudget, planDiff } from '../core/budget.js';
import { calendar, hint } from './journey.js';
import { mountAssistant } from './assistant.js';
import { channels } from '../io/sensors.js';
import { validate } from '../core/lab-data.js';
import { mergeActivity, read, savePrefs, retest, linksFor, real, baseline } from '../core/journey.js';
import { pixel } from './pixels.js';
import { dashboard } from './performance.js';
import { gymImport } from '../io/gym.js';
import { mountGym } from './gym.js';
import { types } from '../core/gym.js';
import { catalog, findMove, topics, localDay, schedule, templates, recommend } from '../core/training.js';
import { fitActivity, xmlActivity } from '../core/activity.js';
import { account } from './cloud.js';

export const routes = {
  train: '今日训练',
  plan: '训练计划',
  library: '动作库',
  summary: '训练总结',
  learn: '运动科学',
  activity: '运动导入',
  coach: '智能教练',
  cloud: '账号同步',
};
export const readState = () =>
  JSON.parse(localStorage.getItem('achen.training') || '{"logs":[],"activities":[],"favorites":[]}');
const write = (data) => localStorage.setItem('achen.training', JSON.stringify(data));
const button = (page, text, cls = '') =>
  `<button class="btn sm ${cls}" data-page-link="${page}">${text}</button>`;
const clock = (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const week = ['日', '一', '二', '三', '四', '五', '六'];
const iconPaths = [
  'M3 12h5l3-8 4 16 3-8h3',
  'M4 6h16M4 12h16M4 18h10',
  'M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v5H4zM14 15h6v5h-6z',
  'M3 19V5m1 13 6-7 4 3 7-9',
  'M12 6Q6 2 2 5v14q6-2 10 1 4-3 10-1V5q-5-3-10 1v14',
  'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  'M3 4h18v13H9l-6 4zM8 10h8',
  'M6 18a5 5 0 1 1 1-10 6 6 0 0 1 11 2 4 4 0 1 1 0 8z',
];
const glyph = (i) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="${iconPaths[i]}"/></svg>`;
let stop = () => {},
  range = 7;
export function leave() {
  stop();
  stop = () => {};
}
export function showStudio(page, api) {
  const { go, toast, esc, records, profile, openTest } = api;
  const root = document.querySelector('#studio');
  const $ = (s) => root.querySelector(s),
    all = (s) => [...root.querySelectorAll(s)];
  const data = readState(),
    { logs, activities } = data,
    runs = records.filter((x) => x.kind !== 'test' && real(x));
  const today = localDay(Date.now()),
    mode = recommend(runs[0], profile.goal, logs);
  const plan = data.plan || { start: today, days: 3, seconds: 30, ids: templates[mode], title: mode };
  const offset = Math.floor((Date.parse(today) - Date.parse(plan.start)) / 86400000);
  const active = !!data.plan && offset >= 0 && offset < 28;
  const temporary =
    data.dayPlan?.day === today && data.dayPlan.planId === (active ? plan.id || plan.start : null);
  const session =
    temporary && !active
      ? timedSession(today, data.dayPlan.ids, data.dayPlan.minutes)
      : schedule(plan, Math.max(0, Math.min(27, offset)), data.dayPlan);
  const done = (id, date = today) =>
    id === 'retest'
      ? !!retest(runs, date)
      : completedSets(logs, date, id) >=
        ((date === today
          ? session
          : schedule(plan, Math.round((Date.parse(date) - Date.parse(plan.start)) / 86400000), data.dayPlan)
        ).blocks?.find((b) => b.id === id)?.sets || 1);
  const persist = () => {
    write(data);
    go(page);
  };
  const subtitle = {
    train: '完成今日计划，记录每一组',
    plan: '安排四周训练，每周留一次复测',
    library: '示范、计时与拍摄分析',
    summary: '回看训练频率和同机位跑姿变化',
    learn: '从概念到测量，了解数字的来源',
    activity: '从手表和跑步平台补充训练记录',
    coach: '根据真实记录解读变化',
    cloud: '管理账号与自选同步内容',
  };
  root.innerHTML = `<nav class="studio-nav">${Object.entries(routes)
    .map(
      ([k, label], i) =>
        `<button data-page-link="${k}" class="${page === k ? 'on' : ''}">${glyph(i)}${label}</button>`,
    )
    .join('')}</nav>
 <div class="studio-title"><div class="studio-art">${pixel(page === 'library' ? 5 : Object.keys(routes).indexOf(page) + 1)}</div><span>ACHEN / ${String(Object.keys(routes).indexOf(page) + 1).padStart(2, '0')}</span><h1>${routes[page]}</h1><p>${subtitle[page]}</p></div><div class="studio-body"></div>`;
  root.onclick = (e) => {
    const b = e.target.closest('[data-page-link]');
    if (b) go(b.dataset.pageLink);
  };
  const area = $('.studio-body');
  hint(area, page);
  function openTimer(m, seconds = 30, sessionId, restSeconds = 30) {
    if (page === 'train' && !data.plan && !temporary) data.plan = plan;
    let left = seconds,
      total = 0,
      end = 0,
      timer,
      rest = false;
    const dialog = document.createElement('dialog');
    dialog.className = 'rw-dialog session';
    dialog.innerHTML = `<div class="flex"><small>专注训练</small><button data-x aria-label="关闭">✕</button></div><h2>${esc(m.name)}</h2><p>${esc(m.cue)}</p>
  <div class="dial"><strong></strong><span>准备</span></div><div class="flex"><button data-reset class="btn">重置</button><button data-start class="btn primary">开始</button><button class="btn" data-rest>休息 ${restSeconds} 秒</button></div>
  <form class="rw-form"><div class="set-inputs"><label>组别<select name="setType">${Object.entries(types)
    .slice(0, 4)
    .map(([k, v]) => '<option value="' + k + '">' + v + '</option>')
    .join(
      '',
    )}</select></label><label>次数<input type="number" inputmode="numeric" min="1" max="9999" name="reps"></label><label>重量 kg<input type="number" inputmode="decimal" min="0" max="9999" step="0.01" name="kg"></label></div><label>本次感受<select name="feel"><option>刚刚好</option><option>轻松</option><option>吃力</option><option>不适</option></select></label>
  <textarea name="note" aria-label="训练备注" placeholder="备注" maxlength="300"></textarea>
  <button class="btn primary block">完成并记录</button></form>`;
    document.body.append(dialog);
    dialog.showModal();
    const q = (s) => dialog.querySelector(s);
    function paint() {
      q('strong').textContent = clock(left);
      q('.dial').style.setProperty('--arc', 360 * (1 - left / (rest ? restSeconds : seconds)) + 'deg');
      q('.dial span').textContent = rest ? '组间休息' : left === 0 ? '本组完成' : timer ? '进行中' : '准备';
      q('[data-start]').textContent = timer
        ? '暂停'
        : left === 0
          ? '下一组'
          : left === seconds
            ? '开始'
            : '继续';
    }
    let last = left,
      savedLeft = left;
    const pause = () => {
      clearInterval(timer);
      timer = null;
      paint();
    };
    function toggle() {
      if (timer) return pause();
      if (left <= 0) {
        left = rest ? savedLeft || seconds : seconds;
        rest = false;
      }
      end = Date.now() + left * 1000;
      last = left;
      timer = setInterval(() => {
        left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
        if (!rest) total += Math.max(0, last - left);
        last = left;
        if (!left) {
          pause();
          navigator.vibrate?.(100);
        }
        paint();
      }, 160);
      paint();
    }
    q('[data-start]').onclick = toggle;
    q('[data-reset]').onclick = () => {
      pause();
      rest = false;
      left = seconds;
      total = 0;
      paint();
    };
    q('[data-rest]').onclick = () => {
      pause();
      if (!rest) savedLeft = left;
      rest = true;
      left = restSeconds;
      toggle();
    };
    q('[data-x]').onclick = () => dialog.close();
    stop = () => dialog.close();
    dialog.onclose = () => {
      clearInterval(timer);
      dialog.remove();
    };
    q('form').onsubmit = (e) => {
      e.preventDefault();
      const { feel, note, setType, reps, kg } = Object.fromEntries(new FormData(e.target));
      logs.unshift({
        id: crypto.randomUUID(),
        move: m.id,
        exerciseId: m.id,
        exerciseName: m.name,
        setType,
        ...linksFor(data.plan, localDay(Date.now()), m.id, data.dayPlan),
        ...(sessionId ? { sessionId } : {}),
        reps: reps ? Number(reps) : null,
        kg: kg ? Number(kg) : null,
        day: localDay(Date.now()),
        at: Date.now(),
        seconds: total,
        feel,
        note,
      });
      if (feel === '吃力' && data.plan && !data.plan.minutes && !temporary)
        data.plan.seconds = Math.max(15, data.plan.seconds - 5);
      if (feel === '不适') data.paused = true;
      dialog.close();
      persist();
      toast(feel === '不适' ? '计划已暂停' : '已记录 ' + m.name);
    };
    paint();
  }
  function tasks(ids, seconds = 30) {
    return ids
      .map((id, i) => {
        const m = findMove(id);
        if (!m)
          return `<div class="panel card"><h3>本周复测${done('retest') ? ' · 已完成 ✓' : ''}</h3><p>保持机位、配速和拍摄环境一致。</p>${button('run', '跑姿复测', 'primary')} <button class="btn sm" data-recheck>查看对比</button></div>`;
        const block = page === 'train' && session.blocks?.find((b) => b.id === id);
        const amount = block ? completedSets(logs, today, id) : 0;
        const duration = block?.seconds || seconds;
        const info = block
          ? `${Math.min(amount, block.sets)}/${block.sets} 组 · ${duration} 秒${block.rest ? ' · 组间 ' + block.rest + ' 秒' : ''}`
          : `${seconds} 秒`;
        return `<article class="task"><i>${done(id) ? '✓' : String(i + 1).padStart(2, '0')}</i><div><h3>${m.name}</h3><p>${m.group} · ${info}</p></div>${m.test ? `<button class="link-btn" data-analyze="${id}">分析</button>` : ''}<button class="btn sm" data-do="${id}" data-seconds="${duration}" data-break="${block?.rest || session.budget?.change || 30}">${done(id) ? '再练' : '开始'}</button></article>`;
      })
      .join('');
  }
  function actions() {
    if ($('[data-recheck]'))
      $('[data-recheck]').onclick = () => {
        const latest = retest(runs, today) || runs[0],
          before = latest && baseline(runs, latest);
        if (!before) return toast('需要两次采样充分、条件一致的跑姿记录');
        api.compare(before, latest);
      };
    all('[data-do]').forEach(
      (b) =>
        (b.onclick = () =>
          openTimer(
            findMove(b.dataset.do),
            Number(b.dataset.seconds) || 30,
            undefined,
            Number(b.dataset.break) || 30,
          )),
    );
    all('[data-analyze]').forEach(
      (b) =>
        (b.onclick = () => {
          go('test');
          openTest(b.dataset.analyze);
        }),
    );
  }
  if (page === 'train') {
    const completed = session.ids.filter((id) => done(id)).length,
      ended = offset >= 28 && !temporary;
    area.innerHTML = `<section class="training-hero"><div><small>${today} · 星期${week[new Date().getDay()]}</small><h2>${data.paused ? '计划暂停' : ended ? '本周期结束' : temporary ? '今日调整' : session.kind === '训练' ? esc(plan.title) : session.kind + '日'}</h2>
   <p>${data.paused ? '如仍有不适请咨询专业人员。' : ended ? '本期已结束' : temporary ? '仅今天有效' : plan.start === today && !data.plan ? '按目标推荐' : '第 ' + (offset + 1) + ' 天 / 28 天'}</p>
   ${button('plan', '调整计划')} ${button('summary', '训练总结')}</div><strong>${completed}<small> / ${session.ids.length}</small></strong></section>
   <div class="columns"><section class="card panel"><h3>每日任务</h3>${!ended && session.budget ? `<p>${describeBudget(session.budget)}</p>` : ''}${temporary ? '<button class="link-btn" data-revert-day>恢复原安排</button>' : ''}${data.paused ? '<button id="resume" class="btn">恢复计划</button>' : ended ? button('plan', '开始新周期') : tasks(session.ids, session.seconds) || '<p>今天没有计划内任务。</p>'}</section>
   <section class="card panel"><h3>最近反馈</h3>${
     logs
       .slice(0, 3)
       .map(
         (l) =>
           `<p>${l.day} · ${esc(findMove(l.move)?.name || l.exerciseName || '训练')} · ${esc(l.feel)}<br>${esc(l.note)}</p>`,
       )
       .join('') || '<p>完成一项练习后，记录训练感受与备注。</p>'
   }${button('library', '浏览动作库')} ${button('coach', '咨询教练')}</section></div>`;
    if ($('[data-revert-day]'))
      $('[data-revert-day]').onclick = () => {
        delete data.dayPlan;
        persist();
      };
    if ($('#resume'))
      $('#resume').onclick = () => {
        data.paused = false;
        persist();
      };
    actions();
  }
  if (page === 'plan') {
    area.innerHTML = `<div class="columns"><form class="card panel rw-form"><h3>训练模板</h3><p>推荐 · ${mode}</p>
   <label>训练重点<select name="title">${Object.keys(templates)
     .map((k) => `<option ${k === plan.title ? 'selected' : ''}>${k}</option>`)
     .join('')}</select></label>
   <label>每周训练天数<input type="number" required min="1" max="4" name="days" value="${plan.days}"></label>
   <label>计时方式<select name="timing"><option value="total" ${plan.minutes ? 'selected' : ''}>每次总时长</option><option value="single" ${plan.minutes ? '' : 'selected'}>单项秒数</option></select></label>
   <label>每次分钟<input type="number" name="minutes" min="2" max="180" required value="${plan.minutes || 15}"></label>
   <label>单项秒数<input type="number" required min="10" max="600" name="seconds" value="${plan.seconds}"></label>
   <fieldset><legend>自选动作 · 最多 6 项</legend>${catalog
     .filter((m) => !['march', 'walk'].includes(m.id))
     .map(
       (m) =>
         `<label><input type="checkbox" name="ids" value="${m.id}" ${plan.ids.includes(m.id) ? 'checked' : ''}>${m.name}</label>`,
     )
     .join('')}</fieldset>
   <button class="btn primary">开始四周计划</button></form>
   <div class="card panel"><h3>当前安排</h3><p>${plan.minutes ? '每次 ' + plan.minutes + ' 分钟，含休息和换项。' : '每周单项增加 5 秒。'}每周一次复测。</p>
   ${Array.from({ length: 28 }, (_, i) => {
     const d = schedule(plan, i, data.dayPlan);
     return `<details><summary>${d.day} · ${d.kind} ${d.ids.length && d.ids.every((id) => done(id, d.day)) ? '✓' : ''}</summary>${d.ids.map((id) => findMove(id)?.name || '跑姿复测').join(' / ') || '自由休息'}</details>`;
   }).join('')}</div></div>`;
    const form = $('form');
    calendar(
      area,
      plan,
      done,
      (next) => {
        data.plan = next;
        persist();
      },
      !!data.plan,
      data.dayPlan,
    );
    form.elements.timing.onchange = () => {
      const timed = form.elements.timing.value === 'total';
      for (const key of ['seconds', 'minutes']) {
        const input = form.elements[key];
        input.disabled = input.parentElement.hidden = timed === (key === 'seconds');
      }
    };
    form.elements.timing.onchange();
    form.elements.title.onchange = () => {
      all('[name=ids]').forEach((c) => (c.checked = templates[form.elements.title.value].includes(c.value)));
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(form),
        ids = f.getAll('ids');
      if (!ids.length || ids.length > 6) return toast('请选择 1 至 6 项动作');
      const next = {
        id: crypto.randomUUID(),
        start: today,
        title: f.get('title'),
        ...(f.has('minutes')
          ? {
              minutes: Number(f.get('minutes')),
              seconds: timedSession(today, ids, Number(f.get('minutes'))).seconds,
            }
          : { seconds: Number(f.get('seconds')) }),
        days: Number(f.get('days')),
        ids,
      };
      if ((data.plan || temporary) && !confirm(planDiff(data.plan, next, findMove) + '\n确认应用？')) return;
      data.plan = next;
      delete data.dayPlan;
      write(data);
      go('train');
    };
  }
  if (page === 'library') {
    area.innerHTML = `<div class="filters"><input type="search" placeholder="搜索 ${catalog.length} 项动作" aria-label="搜索动作"><select aria-label="动作分类">${['全部', '收藏', ...new Set(catalog.map((m) => m.group))].map((x) => '<option>' + x + '</option>').join('')}</select></div><div class="grid-moves"></div>`;
    function list() {
      const group = $('.filters select').value,
        q = $('.filters input').value.trim();
      $('.grid-moves').innerHTML =
        catalog
          .filter(
            (m) =>
              (group === '全部' ||
                group === m.group ||
                (group === '收藏' && data.favorites.includes(m.id))) &&
              m.name.includes(q),
          )
          .map(
            (m) =>
              `<article class="card panel"><div class="flex"><small>${m.group}</small><button class="star" aria-label="收藏${m.name}" data-star="${m.id}">${data.favorites.includes(m.id) ? '★' : '☆'}</button></div><h3>${m.name}</h3><p>${m.cue}</p><div><button class="btn sm" data-do="${m.id}">计时练习</button> ${m.test ? `<button class="btn sm primary" data-analyze="${m.id}">示例与分析</button>` : ''}</div></article>`,
          )
          .join('') || '<p>没有匹配的动作</p>';
      actions();
      all('[data-star]').forEach(
        (b) =>
          (b.onclick = () => {
            const k = b.dataset.star;
            data.favorites = data.favorites.includes(k)
              ? data.favorites.filter((x) => x !== k)
              : [k, ...data.favorites];
            write(data);
            list();
          }),
      );
    }
    const search = $('.filters input');
    search.oninput = $('.filters select').onchange = list;
    if (api.context?.exerciseName) {
      search.value = api.context.exerciseName;
      requestAnimationFrame(() => search.scrollIntoView({ block: 'center' }));
    }
    list();
  }
  if (page === 'summary') {
    const dates = Array.from({ length: range }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() + i - range + 1);
      return localDay(d);
    });
    const rows = logs.filter((l) => dates.includes(l.day)),
      minutes = dates.map((d) => rows.filter((l) => l.day === d).reduce((s, l) => s + l.seconds, 0));
    const recent = runs.filter((r) => dates.includes(localDay(r.at))),
      same = matchedRuns(recent);
    area.innerHTML = `<div class="flex"><h3>近 ${range} 天</h3><button class="btn sm" id="period">${range === 7 ? '月报' : '周报'}</button></div><section class="card panel"><div class="stats"><div>训练天数<b>${new Set(rows.map((r) => r.day)).size}</b></div><div>计时分钟<b>${(minutes.reduce((a, b) => a + b, 0) / 60).toFixed(1)}</b></div><div>跑姿分析<b>${recent.length}</b></div></div>
   <div class="bars">${minutes.map((v, i) => `<i style="height:${Math.max(3, (100 * v) / Math.max(1, ...minutes))}%" title="${dates[i]} · ${v}秒"></i>`).join('')}</div><div class="flex"><small>${dates[0]}</small><small>${today}</small></div>
   <p>${same.length > 1 ? '可比记录的参考分从 ' + same.at(-1).score.toFixed(1) + ' 到 ' + same[0].score.toFixed(1) + '，请核对配速。' : '等待同条件复测'}</p>${button('me', '详细趋势')} ${button('run', '重新评估', 'primary')}</section>
   <section class="card panel"><h3>训练记录</h3>${rows.map((x, i) => `<article class="task"><div><b>${x.day} · ${esc(findMove(x.move)?.name || x.exerciseName || '训练')}</b><p>${esc([types[x.setType], x.reps ? x.reps + ' 次' : '', x.kg != null ? x.kg + ' kg' : ''].filter(Boolean).join(' · '))} ${clock(x.seconds)} · ${esc(x.feel)}　${esc(x.note)}</p>${x.testId && records.some((r) => r.id === x.testId) ? `<button class="link-btn" data-origin="${i}">查看测试</button>` : ''}</div><button data-drop="${i}">删除</button></article>`).join('') || '<p>本期暂无训练反馈。</p>'}</section>`;
    all('[data-origin]').forEach(
      (b) => (b.onclick = () => api.openRecord(records.find((r) => r.id === rows[b.dataset.origin].testId))),
    );
    $('#period').onclick = () => {
      range = range === 7 ? 30 : 7;
      go(page);
    };
    all('[data-drop]').forEach(
      (b) =>
        (b.onclick = () => {
          if (confirm('删除记录？')) {
            logs.splice(logs.indexOf(rows[b.dataset.drop]), 1);
            persist();
          }
        }),
    );
  }
  if (page === 'learn') {
    area.innerHTML =
      '<div class="grid-moves">' +
      topics
        .map(
          ([type, name, text, id], i) =>
            `<section class="card panel"><small>0${i + 1} / ${type}</small><h3>${name}</h3><p>${text}</p><button class="btn sm" data-do="${id}">${findMove(id).name} ↗</button></section>`,
        )
        .join('') +
      '</div>';
    actions();
  }
  if (page === 'activity') {
    area.innerHTML = `<section class="card panel"><h3>导入运动文件</h3><p>支持 GPX、TCX、FIT 记录。同步分段与连续的心率、功率、速度、海拔。</p><label class="btn primary">选择文件<input type="file" accept=".fit,.gpx,.tcx" hidden multiple></label> ${button('cloud', '连接 Strava')} <button class="btn sm" data-devices>设备与数据</button></section>
   <section class="card panel"><h3>活动 · ${activities.length}</h3>${activities.map((a, i) => `<article class="task"><div><b>${esc(a.name)}</b><p>${localDay(a.at)} · ${a.km.toFixed(2)} km · ${clock(a.seconds)} ${esc(a.channels?.join(' · ') || '')} ${a.hr ? '· ' + a.hr + ' bpm' : ''}</p></div><button data-delete="${i}">删除</button></article>`).join('')}</section>`;
    $('input').onchange = async (e) => {
      let count = 0,
        n = 0,
        failed = 0,
        skipped = 0;
      const pending = [];
      for (const file of e.target.files) {
        try {
          if (file.size > 16 * 1024 * 1024) throw Error('文件过大');
          let streams = [];
          const receive = (points) => {
            try {
              streams = channels(points);
            } catch {
              skipped++;
            }
          };
          const a = /\.fit$/i.test(file.name)
            ? fitActivity(await file.arrayBuffer(), file.name, receive)
            : xmlActivity(await file.text(), file.name, receive);
          pending.push([a, streams]);
        } catch {
          failed++;
        }
      }
      try {
        let next = readState(),
          rows = read('lab.v1', []).map((r) => validate(r.key, r.day, r.v, r.start));
        for (const [a, streams] of pending) {
          try {
            const m = mergeActivity(next, rows, a, streams);
            next = m.data;
            rows = m.rows;
            count += Number(m.added);
            n += m.count;
          } catch {
            failed++;
          }
        }
        if (pending.length) savePrefs({ training: next, 'lab.v1': rows });
        if (document.body.dataset.page === page) go(page);
        toast(
          '新增 ' +
            count +
            ' 项 · ' +
            n +
            ' 条传感器序列' +
            (failed ? ' · ' + failed + ' 份无效或冲突' : '') +
            (skipped ? ' · ' + skipped + ' 份缺连续采样' : ''),
          5000,
        );
      } catch {
        toast('未写入，请检查图表数据和存储空间');
      }
    };
    $('[data-devices]').onclick = () => {
      go('profile');
      document.querySelector('.lab-entry').click();
      document.querySelector('.lab-device').click();
    };
    all('[data-delete]').forEach(
      (b) =>
        (b.onclick = () => {
          if (confirm('删除这次活动？图表库的独立采样序列将保留。')) {
            activities.splice(+b.dataset.delete, 1);
            persist();
          }
        }),
    );
  }
  if (page === 'coach') mountAssistant(area, { ...api, startExercise: openTimer }, readState);
  if (page === 'summary') dashboard(area, data, records, toast, true);
  if (page === 'cloud') account(area, api);
  if (page === 'activity') gymImport(area, { data, write, go });
  if (page === 'train' || page === 'library') mountGym(area, { data, write, openTimer, esc });
  requestAnimationFrame(() => $('nav .on')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
}
