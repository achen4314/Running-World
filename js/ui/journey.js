import { character } from './pixels.js';
import {
  season,
  swapPlan,
  read,
  savePrefs,
  proposePlan,
  addSet,
  baseline,
  validationGroups,
  real,
} from '../core/journey.js';
import { localDay, findMove, schedule } from '../core/training.js';
import { types } from '../core/gym.js';
import { velocityStats } from '../core/performance.js';

const goals = { run: '改善跑姿', strength: '力量训练', test: '动作评估', train: '养成运动习惯' };
const state = () => read('training', { logs: [], activities: [], favorites: [] });
const safe = (x) => String(x).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const flow = () => {
  const el = document.createElement('section');
  el.className = 'card panel rw-flow';
  return el;
};
export function openGuide(visit, again) {
  const dlg = document.createElement('dialog');
  dlg.className = 'rw-dialog';
  dlg.setAttribute('aria-label', '我的向导');
  document.body.append(dlg);
  dlg.onclose = () => dlg.remove();
  const prefs = read('journey', {});
  function choose() {
    dlg.innerHTML = `<section class="rw-flow"><small>01 / 02</small><h2>想从哪里开始？</h2>
      <div class="choice">${Object.entries(goals)
        .map(([id, title]) => `<button data-goal="${id}">${character(id)}${title}</button>`)
        .join('')}</div>
      <button class="btn" data-skip>稍后再说</button></section>`;
    dlg.querySelector('[data-skip]').onclick = () => dlg.close();
    for (const b of dlg.querySelectorAll('[data-goal]')) b.onclick = () => setup(b.dataset.goal);
  }
  function setup(id) {
    const data = state();
    const hint = {
      run: '从侧面拍一段跑步视频，保存后查看同机位对比。',
      test: '选择动作，先看示范，再拍摄或上传。',
      strength: '先看杠铃深蹲示范，拍摄时选择近侧杠铃片。',
      train: '从今日任务开始，完成后记录感受。',
    };
    dlg.innerHTML = `<form class="rw-form rw-flow"><small>02 / 02</small><div class="row">${character(id)}<h2>${goals[id]}</h2></div>
      <p>${hint[id]}</p><div class="choice"><label>每周天数<input type="number" name="days" min="1" max="4" required></label>
      <label>每次分钟<input type="number" name="minutes" min="2" max="180" required></label></div>
      <label>常用器械<select name="gear"><option>徒手</option><option>哑铃</option><option>杠铃</option><option>综合器械</option></select></label>
      ${data.plan ? '<p>保留当前训练计划</p>' : '<label><input type="checkbox" name="make"> 同时创建四周计划</label>'}
      <small role="status"></small><div class="row"><button class="btn" type="button">上一步</button><button class="btn primary">保存并开始</button></div></form>`;
    const form = dlg.querySelector('form');
    form.elements.days.value = prefs.days || 3;
    form.elements.minutes.value = prefs.minutes || 15;
    form.elements.gear.value = prefs.gear || '徒手';
    form.querySelector('button').onclick = choose;
    form.onsubmit = (e) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      const { gear } = values,
        days = Number(values.days),
        minutes = Number(values.minutes);
      const goal = goals[id];
      const changes = {
        journey: { ...prefs, focus: id, gear, days, minutes },
        profile: { ...read('profile', {}), goal },
      };
      const fresh = state();
      if (values.make && !fresh.plan)
        changes.training = {
          ...fresh,
          plan: proposePlan(goal, [], fresh, minutes, days, localDay(Date.now()), gear),
        };
      try {
        savePrefs(changes);
      } catch {
        form.querySelector('[role=status]').textContent = '未保存，请检查可用空间';
        return;
      }
      dlg.close();
      again();
      visit(id === 'strength' ? 'backSquat' : id);
    };
  }
  choose();
  dlg.showModal();
}

export function recordSet(host, row, records, { go, again, toast, writeWeight, ask }) {
  if (!real(row)) return;
  const el = flow();
  host.prepend(el);
  const speeds = row.speeds?.map((p) => p.speed) || [],
    stats = velocityStats(speeds);
  const reps =
    speeds.length || row.result?.reps?.length || row.result?.metrics?.find((m) => m.key === 'reps')?.value;
  const prev = baseline(records, row);
  const previous = prev && velocityStats(prev.speeds?.map((p) => p.speed) || []);
  const delta =
    stats && previous
      ? '均速变化 ' + (stats.avg - previous.avg).toFixed(2) + ' m/s'
      : prev && Number.isFinite(prev.score) && Number.isFinite(row.score)
        ? '评分变化 ' + (row.score - prev.score).toFixed(1)
        : '';
  const q = row.capture;
  const title = `<div class="row">${character('strength')}<h3>${safe(row.label)} · 本组</h3></div>
    ${q ? `<small>${q.frames} 帧 · ${q.fps.toFixed(1)} fps · 有效 ${q.percent}%</small>` : ''}
    ${stats ? `<b>均速 ${stats.avg.toFixed(2)} m/s · 速度损失 ${stats.loss.toFixed(1)}%</b>` : ''}
    ${delta ? `<small>对比 ${localDay(prev.at)} · 同机位 · ${delta}</small>` : ''}`;
  function done(start) {
    el.innerHTML =
      title +
      `<div class="row"><b>已记入训练</b><output aria-live="off"></output></div>
      <div class="row"><button class="btn" data-rest>休息 90 秒</button><button class="btn primary" data-next>下一组</button>
      <button class="btn" data-finish>训练总结</button><button class="btn" data-ask>问教练</button></div>`;
    const rest = el.querySelector('[data-rest]'),
      out = el.querySelector('output');
    let timer;
    rest.onclick = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
        rest.textContent = '休息 90 秒';
        out.value = '';
        return;
      }
      const until = Date.now() + 90000;
      rest.textContent = '跳过休息';
      const tick = () => {
        const seconds = Math.ceil((until - Date.now()) / 1000);
        if (!el.isConnected || document.body.dataset.page !== 'test' || seconds <= 0) {
          clearInterval(timer);
          timer = null;
          out.value = '休息结束';
          rest.textContent = '休息 90 秒';
          return;
        }
        out.value = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      };
      timer = setInterval(tick, 250);
      tick();
    };
    el.querySelector('[data-next]').onclick = () => {
      clearInterval(timer);
      again();
    };
    el.querySelector('[data-finish]').onclick = () => go('summary');
    el.querySelector('[data-ask]').onclick = () => ask(row);
    if (start) rest.click();
  }
  if (state().logs.some((l) => l.testId === row.id)) {
    const previousWeight = host.querySelector('.bench input');
    if (previousWeight) previousWeight.readOnly = true;
    return done(false);
  }
  el.innerHTML =
    title +
    `<form class="rw-flow rw-form">
    <div class="choice"><label>负重 kg<input type="number" min="0" max="999" step=".1" name="kg" placeholder="选填"></label>
    <label>次数<input type="number" min="1" max="999" name="reps" placeholder="选填"></label>
    <label>组别<select name="type">${Object.entries(types)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join('')}</select></label>
    <label>感受<select name="feel"><option>适中</option><option>轻松</option><option>吃力</option><option>不适</option></select></label></div>
    <div class="row"><button class="btn primary">记入训练并休息</button><button class="btn" type="button">问教练</button></div></form>`;
  const form = el.querySelector('form');
  form.elements.kg.value = row.weight ?? '';
  form.elements.reps.value = Number.isInteger(reps) && reps > 0 ? reps : '';
  const weight = host.querySelector('.bench input');
  if (weight)
    weight.addEventListener('change', () => {
      form.elements.kg.value = weight.value;
    });
  form.querySelector('[type=button]').onclick = () => ask(row);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submit = form.querySelector('.primary');
    if (submit.disabled) return;
    submit.disabled = true;
    const f = Object.fromEntries(new FormData(form)),
      kg = f.kg === '' ? null : Number(f.kg);
    try {
      await writeWeight(row, kg);
      if (weight) weight.value = kg ?? '';
      const next = addSet(state(), row, { kg, reps: Number(f.reps) || null, feel: f.feel, setType: f.type });
      savePrefs({ training: next });
      if (weight) weight.readOnly = true;
      done(!next.paused);
      if (next.paused) toast('计划已暂停');
    } catch (err) {
      submit.disabled = false;
      toast(err.message || '未保存，请重试');
    }
  };
}

export function validationCard(host, records, launch) {
  const box = flow();
  host.append(box);
  const groups = validationGroups(records);
  box.innerHTML = `<details><summary>测速验证 · ${groups.length} 组对照</summary>
    <p>按动作、机位和参考设备分别汇总。进入测速结果，按重复顺序填写参考值。</p>
    ${groups
      .map(
        (g) => `<h3>${safe(g.name)} · ${safe(g.device)} · ${g.view === 'frontal' ? '正面' : '侧面'}</h3>
    <p>${g.count} 次测试 · ${g.v.length} 对读数 · m/s</p>
    <b>MAE ${g.mae.toFixed(3)} · RMSE ${g.rmse.toFixed(3)}</b>
    <p>偏差 ${g.bias.toFixed(3)} ${g.limits.length ? ' · 一致性界限 ' + g.limits.map((v) => v.toFixed(3)).join(' ～ ') : ''}</p>`,
      )
      .join('')}
    <button class="btn">杠铃深蹲测试</button></details>`;
  box.querySelector('button').onclick = launch;
}

export function calendar(area, plan, done, save, active, temporary) {
  const el = flow();
  area.prepend(el);
  const today = localDay(Date.now()),
    days = Array.from({ length: 28 }, (_, i) => schedule(plan, i, temporary));
  let index = Math.max(
    0,
    days.findIndex((d) => d.day === today),
  );
  el.innerHTML = `<div class="row">${character('train')}<h3>四周日历</h3><small>${active ? '当前周期' : '预览'}</small></div>
    <div class="rw-days">${days.map(({ day, ids, kind }, i) => `<button aria-label="${day} ${kind}" data-slot="${i}">${day.slice(5).replace('-', '/')}<small>${ids.length && ids.every((id) => done(id, day)) ? '✓' : kind}</small></button>`).join('')}</div><div class="slot-info"></div>`;
  const panel = el.querySelector('.slot-info');
  function show(i) {
    index = i;
    const d = days[i];
    el.querySelectorAll('[data-slot]').forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
    const opts = days.filter(
      (x) =>
        !x.temporary &&
        !d.temporary &&
        x.day >= today &&
        x.day !== d.day &&
        !x.ids.some((id) => done(id, x.day)),
    );
    panel.innerHTML = `<p>${d.day} · ${d.temporary ? '当天调整 · ' : ''}${d.budget ? d.budget.minutes + ' 分钟 · ' : ''}${d.ids.map((id) => findMove(id)?.name || '跑姿复测').join('、') || '自由休息'}</p>
    ${active && d.day >= today && opts.length && !d.ids.some((id) => done(id, d.day)) ? `<div class="row"><label>调换至 <select>${opts.map((x) => `<option value="${x.day}">${x.day} · ${x.kind}</option>`).join('')}</select></label><button class="btn">交换安排</button></div>` : ''}`;
    const b = panel.querySelector('button');
    if (b)
      b.onclick = () => {
        const to = panel.querySelector('select').value;
        if (confirm('交换 ' + d.day + ' 和 ' + to + ' 的安排？')) save(swapPlan(plan, d.day, to, today));
      };
  }
  el.querySelectorAll('[data-slot]').forEach((b, i) => (b.onclick = () => show(i)));
  show(index);
}

export function growth(host, records, go) {
  const data = state(),
    el = flow();
  host.querySelector('.athlete-pass')?.after(el);
  const years = [
    ...new Set([
      new Date().getFullYear(),
      ...data.logs.map((x) => Number(x.day.slice(0, 4))),
      ...records.map((x) => new Date(x.at).getFullYear()),
      ...data.activities.map((x) => new Date(x.at).getFullYear()),
    ]),
  ]
    .filter(Number.isFinite)
    .sort((a, b) => b - a);
  el.innerHTML = `<div class="row">${character('me')}<h3>成长足迹</h3><label><select aria-label="年度">${years.map((y) => `<option>${y}</option>`).join('')}</select></label></div>
   <div class="footprint"></div><div class="strip" aria-label="年度指标"></div><div class="rw-months"></div><p aria-live="polite"></p><div class="row"><button class="btn sm" data-review>训练月报</button><button class="btn sm" data-export>导出年度数据</button></div>`;
  const year = el.querySelector('select');
  const units = { days: '活跃天数', sets: '训练组数', kg: '负重 kg', km: '里程 km', tests: '分析次数' };
  let metric = 'days';
  const strip = el.querySelector('.strip');
  strip.innerHTML = Object.entries(units)
    .map(([key, label]) => `<button data-unit="${key}">${label}</button>`)
    .join('');
  strip.onclick = (e) => {
    if (e.target.dataset.unit) {
      metric = e.target.dataset.unit;
      draw();
    }
  };
  function draw() {
    const months = season(data, records, year.value),
      days = months.reduce((s, m) => s + m.days, 0);
    const milestones = [1, 7, 30, 60, 100, 180, 250, 365];
    const next = milestones.find((m) => m > days);
    el.querySelector('.footprint').textContent =
      days +
      ' 个活跃日 · ' +
      (next ? '距 ' + next + ' 天徽章还差 ' + (next - days) + ' 天' : '已达成全年徽章');
    for (const b of strip.children) b.setAttribute('aria-pressed', String(metric === b.dataset.unit));
    const peak = Math.max(1, ...months.map((m) => m[metric]));
    el.querySelector('.rw-months').innerHTML = months
      .map(
        (m, i) =>
          `<button aria-label="${i + 1}月 ${units[metric]} ${+m[metric].toFixed(2)}"><i style="height:${Math.max(3, (m[metric] * 62) / peak)}px"></i>${i + 1}</button>`,
      )
      .join('');
    const btns = el.querySelectorAll('.rw-months button');
    btns.forEach(
      (b, i) =>
        (b.onclick = () => {
          btns.forEach((btn) => btn.setAttribute('aria-pressed', String(btn === b)));
          const m = months[i];
          el.querySelector('p').textContent =
            `${i + 1} 月 · ${m.days} 天 · ${m.sets} 组 · ${m.kg.toFixed(1)} kg · ${m.km.toFixed(1)} km · ${m.tests} 次分析`;
        }),
    );
    btns[
      +year.value === new Date().getFullYear()
        ? new Date().getMonth()
        : Math.max(
            0,
            months.findLastIndex((m) => m.days),
          )
    ].click();
    el.querySelector('[data-export]').onclick = () => {
      const csv = [
        '月份,活跃天数,训练组数,负重总量kg,里程km,分析次数',
        ...months.map((m, i) => [i + 1, m.days, m.sets, m.kg.toFixed(2), m.km.toFixed(2), m.tests].join(',')),
      ].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
      a.download = year.value + '-运动年报.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    };
  }
  year.onchange = draw;
  el.querySelector('[data-review]').onclick = () => go('coach', { context: { prompt: '训练月报' } });
  draw();
}

export function hint(area, page) {
  const text = {
    train: '点「开始」计时，点「分析」查看动作并拍摄。',
    plan: '先选动作和频率。保存后可在日历里调换两天的安排。',
    library: '按肌群选动作，加入本次训练。',
    summary: '切换周报与月报，点「查看测试」回到原始分析。',
    learn: '打开感兴趣的主题，直接开始练习。',
    activity: '导入运动文件，或在设备与数据里连接心率带和功率计。',
    coach: '点提示词或输入问题，记录和计划会先给你预览。',
    cloud: '登录后可手动上传快照，换设备后再恢复。',
  };
  if (!text[page]) return;
  const el = document.createElement('details');
  el.className = 'rw-hint';
  el.innerHTML = `<summary>${character('coach')} 使用提示</summary><p>${text[page]}</p>`;
  const seen = read('journey', {}).seen || [];
  el.open = !seen.includes(page);
  if (el.open)
    try {
      savePrefs({ journey: { ...read('journey', {}), seen: [...seen, page] } });
    } catch {}
  area.before(el);
}
