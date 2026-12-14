import { loadProfile } from '../core/performance.js';
import { charts, legacy, schemas, sources, validate, parseFile, instructions } from '../core/lab-data.js';
import { build } from '../core/lab.js';
import { heartMonitor, deviceFile, channels, zoneMinutes } from '../io/sensors.js';
import { pixel, partner } from './pixels.js';
import { drawPanel, safe } from './lab-plot.js';
import { localDay } from '../core/training.js';
const stamp = (r) =>
  r.day + (r.start != null ? ' ' + new Date(r.start).toLocaleTimeString('zh-CN', { hour12: false }) : '');
const storage = 'achen.lab.v1';
const categories = { P: '个人', T: '趋势', H: 'HYROX', E: '成就' };
const name = (k) => sources[k]?.[0] || schemas[k][0];
const help = (id, k) =>
  [
    sources[k]?.[1],
    instructions[k],
    id[0] === 'H' && !['H11', 'H21', 'H22'].includes(id)
      ? '需先在 HYROX 保存个人分段，转换、心率和做功按最近比赛日匹配。'
      : '',
    id === 'H12' ? '还需同日转换区记录。' : '',
    id === 'P11' ? '需同日心率与速度或功率。' : '',
    id === 'T12' ? '需要至少 300 秒的功率序列。' : '',
  ]
    .filter(Boolean)
    .join(' ');
function read() {
  const data = JSON.parse(localStorage.getItem(storage) || '[]');
  return data.map((r) => validate(r.key, r.day, r.v, r.start));
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
export function mountLab(host, state, perf, go, records) {
  const open = document.createElement('button');
  open.className = 'lab-entry';
  open.innerHTML =
    pixel(partner() + 6) + '<span><b>运动图表库</b><small>专项分析 · 设备与数据</small></span><i>↗</i>';
  host.after(open);
  open.onclick = () => {
    const dlg = document.createElement('dialog');
    dlg.className = 'lab';
    document.body.append(dlg);
    const $ = (s) => dlg.querySelector(s);
    let stop,
      screen = 0,
      group = '',
      query = '',
      scroll = 0;
    function disconnect() {
      stop?.();
      stop = null;
    }
    function page(title, body, back) {
      screen++;
      disconnect();
      dlg.innerHTML =
        '<header><button aria-label="返回" class="lab-back">' +
        (back ? '‹' : '×') +
        '</button><b>' +
        safe(title) +
        '</b><button class="lab-done">完成</button></header><div class="lab-body">' +
        body +
        '</div>';
      $('.lab-done').onclick = () => dlg.close();
      $('.lab-back').onclick = back || (() => dlg.close());
      dlg.scrollTop = 0;
    }
    dlg.onclose = () => {
      screen++;
      disconnect();
      dlg.remove();
      open.focus({ preventScroll: true });
    };
    dlg.addEventListener('close', () => window.removeEventListener('pagehide', disconnect));
    window.addEventListener('pagehide', disconnect);
    function home() {
      page(
        '运动图表库',
        '<div class="lab-hero"><div><small>RUNNING WORLD</small><h2>探索表现</h2><span>112 项图表与指标</span></div>' +
          pixel(partner() + 6) +
          '</div><button class="lab-device">设备与数据 <span>导入 · 录入　›</span></button><input class="lab-search" type="search" aria-label="搜索图表" placeholder="搜索指标、数据源或编号"><div class="lab-filter"></div><div class="lab-list"></div>',
      );
      $('.lab-device').onclick = () => edit('stream', home);
      const search = $('.lab-search');
      search.value = query;
      search.oninput = () => {
        query = search.value;
        render();
      };
      function render() {
        const f = $('.lab-filter');
        f.innerHTML = '';
        for (const [k, t] of Object.entries({ '': '全部', ...categories })) {
          const b = document.createElement('button');
          b.textContent = t;
          b.setAttribute('aria-pressed', group === k);
          b.onclick = () => {
            group = k;
            render();
          };
          f.append(b);
        }
        const list = $('.lab-list');
        list.innerHTML = '';
        for (const [id, title, k] of [...charts, ...legacy].sort(
          (a, b) => 'PTHE'.indexOf(a[0][0]) - 'PTHE'.indexOf(b[0][0]) || a[0].localeCompare(b[0]),
        )) {
          const original = legacy.some((r) => r[0] === id),
            source = original ? k : name(k);
          if (
            (group && group !== id[0]) ||
            ![title, id, source, original ? '' : help(id, k)]
              .join(' ')
              .toLowerCase()
              .includes(query.trim().toLowerCase())
          )
            continue;
          const b = document.createElement('button');
          b.dataset.chart = id;
          b.innerHTML =
            '<i class="class-' +
            id[0] +
            '">' +
            id +
            '</i><span>' +
            safe(title) +
            '<small>' +
            safe(source) +
            '</small></span>›';
          b.onclick = () => {
            scroll = dlg.scrollTop;
            if (original) jump(k, id);
            else detail(id);
          };
          list.append(b);
        }
        if (!list.children.length) list.textContent = '未找到图表，试试「负荷」或「心率」。';
      }
      render();
      dlg.scrollTop = scroll;
    }
    function jump(tab, id) {
      dlg.close();
      if (tab === '名片') {
        const radar = document.querySelector('.athlete-art');
        if (radar.hidden) document.querySelector('[data-radar]').click();
        radar.scrollIntoView({ block: 'center' });
        return;
      }
      Array.from(perf.querySelectorAll('.perf-nav button'))
        .find((b) => b.textContent === tab)
        ?.click();
      if (id === 'H20' && perf.querySelector('.pace-plan details'))
        perf.querySelector('.pace-plan details').open = true;
      perf.scrollIntoView({ block: 'start' });
    }
    function detail(id) {
      const [, title, k] = charts.find((c) => c[0] === id);
      page(
        categories[id[0]] + ' · ' + id,
        '<h2>' +
          safe(title) +
          '</h2><div class="lab-actions"></div><div class="lab-results"></div><section class="lab-hint"><b>数据来源 · ' +
          safe(name(k)) +
          '</b><p>' +
          safe(help(id, k) || '选择日期后录入或导入对应数据。') +
          '</p></section>',
        home,
      );
      const actions = $('.lab-actions');
      function action(t, fn) {
        const b = document.createElement('button');
        b.textContent = t;
        b.onclick = fn;
        actions.append(b);
      }
      if (sources[k]) action('打开' + sources[k][2], () => jump(sources[k][2]));
      else action('录入与导入', () => edit(k, () => detail(id)));
      if (k === 'well') action('填写体感', () => jump('体感'));
      if (id[0] === 'H' && k !== 'race') action('比赛分段', () => jump('HYROX'));
      if (id === 'H12') action('转换区', () => edit('rox', () => detail(id)));
      if (['event', 'score', 'plan', 'phase'].includes(k)) action('填写负荷', () => jump('负荷'));
      if (k === 'pace')
        action('导入文件', () => {
          dlg.close();
          go('activity');
        });
      let summary='';
      action('问教练',()=>{dlg.close();go('coach',{context:{chart:{id,title,summary}}})});
      if(k==='stream')action('设备与数据',()=>edit('stream',()=>detail(id)));
      if(['strength','sessions'].includes(k))action('开始训练',()=>{dlg.close();go('train')});
      const result = $('.lab-results');
      let data;
      try {
        data = read();
      } catch {
        result.textContent = '本机专项数据无法读取，请检查备份。';
        return;
      }
      function render(rows, sourceState = state) {
        result.replaceChildren();
        const panels = build(id, sourceState, rows);
        summary=panels.slice(0,3).map(p=>{
          const points=p.data.slice(-2).map(v=>v.slice(0,5).map(x=>typeof x==='number'?+x.toFixed(2):String(x).slice(0,32)).join(' / '));
          return p.title+' · '+p.labels.join(' / ')+' '+p.unit+' · '+points.join(' → ');
        }).join('。').slice(0,600);
        if (!panels.length)
          result.innerHTML =
            '<section class="lab-empty">' +
            pixel(partner() + 7) +
            '<b>还缺少可比较的数据</b><small>按下方条件补充记录后查看</small></section>';
        for (const p of panels) drawPanel(result, p);
      }
      const dated = data.filter((r) => r.key === k);
      if (k === 'pace' || (id[0] === 'H' && !['H11', 'H21', 'H22'].includes(id))) {
        const sel = document.createElement('select');
        const activities = (state.activities || [])
          .filter((a) => a.splits?.length)
          .sort((a, b) => b.at - a.at);
        const dates = Object.keys(state.races || {})
          .sort()
          .reverse();
        const pace = k === 'pace';
        sel.setAttribute('aria-label', pace ? '选择运动' : '选择比赛日');
        if (pace) activities.forEach((a, i) => sel.add(new Option(localDay(a.at) + ' · ' + a.name, i)));
        else dates.forEach((d) => sel.add(new Option('截至 ' + d, d)));
        sel.onchange = () =>
          render(
            data,
            pace
              ? { ...state, activities: [activities[+sel.value]] }
              : {
                  ...state,
                  races: Object.fromEntries(
                    dates.filter((d) => d <= sel.value).map((d) => [d, state.races[d]]),
                  ),
                },
          );
        if (sel.length > 1) result.before(sel);
      }
      if (['side', 'lift', 'run'].includes(k) && dated.length > 1) {
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', '选择测试记录');
        const sorted = dated.sort((a, b) => b.day.localeCompare(a.day));
        sorted.forEach((r, i) => sel.add(new Option(r.day + ' · ' + r.v[0] + (k === 'run' ? ' km' : ''), i)));
        sel.onchange = () => {
          const r = sorted[+sel.value];
          render(sorted.filter((t) => t.day <= r.day && t.v[0] === r.v[0]).reverse());
        };
        result.before(sel);
        sel.onchange();
        return;
      }
      if (k === 'stream' && dated.length) {
        const sel = document.createElement('select');
        const raw = dated.filter((r) => !['T12', 'P27', 'T13'].includes(id) || r.v[0] === '功率 W');
        const sorted = [
          ...new Map(
            raw
              .sort((a, b) => b.day.localeCompare(a.day) || (b.start || 0) - (a.start || 0))
              .map((r) => [stamp(r), r]),
          ).values(),
        ];
        if (!sorted.length) {
          render([]);
          return;
        }
        sel.setAttribute('aria-label', '选择采样记录');
        sorted.forEach((r, i) =>
          sel.add(new Option(stamp(r) + (r.start != null ? ' · 设备' : ' · 手动'), i)),
        );
        sel.onchange = () => {
          const r = sorted[+sel.value];
          render(raw.filter((t) => t.day < r.day || (t.day === r.day && (t.start || 0) <= (r.start || 0))));
        };
        result.before(sel);
        sel.onchange();
        return;
      }
      if (dated.length > 1 && ['rr', 'force', 'lactate', 'wall', 'countdown'].includes(k)) {
        const select = document.createElement('select');
        select.setAttribute('aria-label', '分析截止日期');
        const dates = [...new Set(dated.map((r) => r.day))].sort().reverse();
        dates.forEach((d) => select.add(new Option('截至 ' + d, d)));
        select.onchange = () => render(data.filter((r) => r.day <= select.value));
        result.before(select);
      }
      render(data);
    }
    function edit(key, back) {
      const spec = schemas[key],
        head = spec.slice(1).map((x) => x[0]);
      page(
        '设备与数据',
        '<select aria-label="选择数据源" class="lab-key"></select><p class="lab-guide">' +
          safe(instructions[key] || '按日期保存，重复记录需确认替换。') +
          '</p><section class="lab-sync"><button class="lab-connect">连接蓝牙心率带</button><button class="lab-power">连接蓝牙功率计</button><label>导入 FIT / TCX / GPX<input type="file" hidden accept=".tcx,.gpx,.fit"></label><output></output></section><div class="lab-status" role="status"></div><div class="lab-confirm"></div><form class="lab-form"><label>日期<input type="date" required></label></form><details class="lab-import"><summary>批量导入与备份</summary><p>CSV · 一行一条，数组用空格分开，日期为 YYYY-MM-DD。</p><small>' +
          safe(['date', ...head].join(',')) +
          '</small><div><button>模板</button><label>导入 CSV<input type="file" hidden accept=".csv"></label><button>备份全部</button><label>恢复备份<input type="file" hidden accept=".json"></label></div></details><div class="lab-history"></div>',
        back,
      );
      const token = screen,
        form = $('.lab-form'),
        pick = $('.lab-key'),
        status = $('.lab-status'),
        confirm = $('.lab-confirm');
      for (const [k, s] of Object.entries(schemas)) pick.add(new Option(s[0], k));
      pick.value = key;
      pick.onchange = () => edit(pick.value, back);
      const date = form.querySelector('input');
      date.value = localDay(Date.now());
      const controls = spec.slice(1).map(([label, lo, hi, n], i) => {
        const el = document.createElement('label');
        el.textContent = label;
        const field = document.createElement(
          typeof lo === 'string' ? 'select' : n !== undefined ? 'textarea' : 'input',
        );
        field.required = true;
        if (typeof lo === 'string') spec[i + 1].slice(1).forEach((s) => field.add(new Option(s, s)));
        else if (n !== undefined)
          field.placeholder = (n ? '输入 ' + n + ' 个值' : '输入序列') + '，以空格分隔';
        else if (lo != null) {
          field.type = 'number';
          field.min = lo;
          field.max = hi;
          field.step = 'any';
        } else field.maxLength = 32;
        el.append(field);
        form.append(el);
        return field;
      });
      if (key === 'zone') {
        const hr = read().filter((r) => r.key === 'stream' && r.v[0] === '心率 bpm');
        if (hr.length) {
          const div = document.createElement('div');
          div.innerHTML =
            '<select aria-label="选择心率序列"></select><input aria-label="个人分区上限" placeholder="Z1 至 Z4 的心率上限，以空格隔开"><button type="button">按个人分区填入</button>';
          hr.forEach((r, i) => div.firstChild.add(new Option(stamp(r), i)));
          div.lastChild.onclick = () => {
            try {
              const r = hr[+div.firstChild.value];
              controls[0].value = zoneMinutes(
                r.v[1],
                div.children[1].value
                  .trim()
                  .split(/[ ,，]+/)
                  .map(Number),
              ).join(' ');
              date.value = r.day;
              confirm.replaceChildren();
            } catch (e) {
              show(e.message);
            }
          };
          form.prepend(div);
        }
      }
      if (key === 'lift') {
        const select = document.createElement('select');
        select.setAttribute('aria-label', '读取测速历史');
        select.add(new Option('从已有测速记录填入负重与速度', ''));
        for (const type of new Set(records.filter((r) => r.speeds?.length).map((r) => r.type))) {
          const label = records.find((r) => r.type === type)?.label || type;
          const { dots } = loadProfile(records, type);
          if (dots.length >= 3) select.add(new Option(label, type));
        }
        select.onchange = () => {
          if (!select.value) return;
          const { dots } = loadProfile(records, select.value);
          controls[0].value = select.selectedOptions[0].textContent;
          controls[1].value = dots.map((d) => d.x).join(' ');
          controls[2].value = dots.map((d) => d.y).join(' ');
          controls[3].focus();
        };
        if (select.length > 1) form.prepend(select);
      }
      const save = document.createElement('button');
      save.textContent = '检查并保存';
      form.append(save);
      const show = (msg) => {
        status.textContent = msg;
        status.scrollIntoView({ block: 'nearest' });
      };
      function history() {
        const box = $('.lab-history');
        try {
          const rows = read()
            .filter((x) => x.key === key)
            .sort((a, b) => b.day.localeCompare(a.day));
          box.innerHTML = '<b>已保存 · ' + rows.length + '</b>';
          for (const r of rows) {
            const article = document.createElement('article');
            article.innerHTML =
              '<button>' +
              safe(stamp(r)) +
              '<small>' +
              safe(r.v.map((a) => (Array.isArray(a) ? a.length + ' 个值' : a)).join(' · ')) +
              '</small></button><button>删除</button>';
            article.firstChild.onclick = () => {
              if (r.start != null) {
                show('设备原始记录只读，可导出或删除。');
                return;
              }
              date.value = r.day;
              controls.forEach((c, i) => (c.value = Array.isArray(r.v[i]) ? r.v[i].join(' ') : r.v[i]));
              form.scrollIntoView({ block: 'center' });
            };
            article.lastChild.onclick = () => preview([r], true);
            box.append(article);
          }
        } catch {
          show('数据无法读取，请先导出备份。');
        }
      }
      function preview(rows, remove = false) {
        if (token !== screen) return;
        if (!rows.length) throw Error('没有可保存的数据');
        const old = read(),
          ids = new Set(rows.map((r) => r.id)),
          kept = old.filter((r) => !ids.has(r.id));
        if (ids.size !== rows.length) throw Error('请移除重复记录');
        const count = old.length - kept.length;
        confirm.innerHTML =
          '<p></p><button>确认' + (remove ? '删除' : '保存') + '</button><button>取消</button>';
        confirm.querySelector('p').textContent = remove
          ? '删除 ' + rows[0].day + ' 的这条记录？'
          : '新增 ' +
            (rows.length - count) +
            ' 条，替换 ' +
            count +
            ' 条 · ' +
            [...new Set(rows.map((x) => (x.key === 'stream' ? x.v[0] : name(x.key))))].join('、');
        confirm.lastChild.onclick = () => {
          confirm.replaceChildren();
          show('已取消');
        };
        confirm.querySelector('button').onclick = () => {
          try {
            if (JSON.stringify(old) !== JSON.stringify(read())) throw Error('记录已变化，请重新检查');
            const next = remove ? kept : kept.concat(rows);
            localStorage.setItem(
              storage,
              JSON.stringify(next.map(({ key, day, v, start }) => ({ key, day, v, start }))),
            );
            confirm.replaceChildren();
            history();
            show(remove ? '已删除' : '已保存 ' + rows.length + ' 条');
          } catch (e) {
            show(e.name === 'QuotaExceededError' ? '本机空间不足，请备份并清理后重试。' : e.message);
          }
        };
        status.textContent = '';
        confirm.scrollIntoView({ block: 'center' });
      }
      form.onsubmit = (e) => {
        e.preventDefault();
        confirm.replaceChildren();
        try {
          preview([
            validate(
              key,
              date.value,
              controls.map((c) => c.value),
            ),
          ]);
        } catch (err) {
          show(err.message);
        }
      };
      form.oninput = () => confirm.replaceChildren();
      const imports = $('.lab-import');
      const [template, backup] = imports.querySelectorAll('button');
      template.onclick = () => download(key + '.csv', '\ufeffdate,' + head.join(',') + '\n', 'text/csv');
      backup.onclick = () =>
        download('running-world-lab.json', localStorage.getItem(storage) || '[]', 'application/json');
      for (const input of dlg.querySelectorAll('input[type=file]'))
        input.onchange = async () => {
          const f = input.files[0];
          if (!f) return;
          input.value = '';
          confirm.replaceChildren();
          try {
            if (f.size > 16 * 1024 * 1024) throw Error('文件上限 16 MB');
            const rows =
              input.accept === '.csv'
                ? parseFile(key, await f.text())
                : input.accept === '.json'
                  ? JSON.parse(await f.text()).map((r) => validate(r.key, r.day, r.v, r.start))
                  : await deviceFile(f);
            preview(rows);
          } catch (e) {
            if (token === screen) show('导入失败 · ' + e.message);
          }
        };
      const message = $('.lab-sync output');
      for (const power of [false, true]) {
        const connect = $(power ? '.lab-power' : '.lab-connect'),
          other = $(power ? '.lab-connect' : '.lab-power'),
          label = connect.textContent;
        connect.onclick = async () => {
          if (stop) {
            disconnect();
            return;
          }
          const p = [],
            rr = [];
          connect.disabled = other.disabled = true;
          let done = false;
          message.textContent = '在系统列表中选择设备';
          try {
            const close = await heartMonitor(
              ({ hr, power: watts, rr: values }) => {
                const t = Date.now();
                p.push({ hr, power: watts, t });
                rr.push(...values);
                if (p.length >= 86400 || rr.length >= 86000) disconnect();
                message.textContent =
                  (power ? watts + ' W · ' : hr + ' bpm · ' + rr.length + ' 个 RR · ') + p.length + ' 次读数';
              },
              () => {
                done = true;
                stop = null;
                if (screen !== token) return;
                connect.textContent = label;
                other.disabled = false;
                message.textContent += ' · 已断开';
                const out = [];
                if (rr.length >= 128) out.push(validate('rr', localDay(p[0].t), [rr]));
                try {
                  out.push(...channels(p));
                } catch {}
                if (out.length) preview(out);
                else show('未获得足够连续数据，请重试或导入文件。');
              },
              power,
            );
            if (screen !== token) {
              close();
              return;
            }
            if (!done) {
              stop = close;
              connect.textContent = '停止并检查';
            }
          } catch (e) {
            message.textContent = e.name === 'NotFoundError' ? '未选择设备' : e.message;
          } finally {
            connect.disabled = false;
            if (!stop) other.disabled = false;
          }
        };
      }
      history();
    }
    home();
    dlg.showModal();
  };
}
