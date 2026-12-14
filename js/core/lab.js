import { charts, channelNames } from './lab-data.js';
import { loadTrend, standardized } from './insights.js';
import { sum, positive } from './performance.js';
import { localDay } from './training.js';
const avg = (a) => sum(a) / a.length,
  sq = (x) => x * x,
  sd = (a) => {
    const m = avg(a);
    return Math.sqrt(sum(a.map((x) => sq(x - m))) / (a.length - 1));
  };
const valid = Number.isFinite,
  day = (d) => Date.parse(d) / 86400000,
  date = (x) => new Date(x * 86400000).toISOString().slice(0, 10);
const quant = (a, p) => {
  const b = a.slice().sort((x, y) => x - y),
    n = (b.length - 1) * p,
    i = Math.floor(n);
  return b[i] + (n - i) * ((b[i + 1] ?? b[i]) - b[i]);
};
const median = (a) => quant(a, 0.5),
  five = (a) => [0, 0.25, 0.5, 0.75, 1].map((p) => quant(a, p));
const idx = (n) => Array.from({ length: n }, (_, i) => i),
  fmt = (x) => (valid(x) ? String(+x.toFixed(2)) : '—');
function fit(x, y) {
  const a = avg(x),
    b = avg(y),
    den = sum(x.map((t) => sq(t - a)));
  if (!den) return null;
  const slope = sum(x.map((t, i) => (t - a) * (y[i] - b))) / den;
  return { slope, b: b - slope * a, at: (t) => b + slope * (t - a) };
}
function cdf(z) {
  const x = Math.abs(z),
    t = 1 / (1 + 0.2316419 * x),
    p =
      (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) *
      t *
      (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}
export function readiness(state) {
  const rows = Object.entries(state.wellness || {})
    .sort()
    .map(([day, v]) => ({
      day,
      v: [v[2], v[1], v[0], state.feelings?.[day] ? sum(state.feelings[day]) : null],
    }));
  return rows
    .slice(-365)
    .map((r, k, a) => {
      const i = rows.length - a.length + k;
      const z = [1, -1, 1, -1].map((s, j) => (s * (standardized(rows, i, j)?.score - 50)) / 10);
      if (!z.every(valid)) return null;
      const w = [0.35, 0.25, 0.2, 0.2],
        parts = z.map((v, i) => 100 * w[i] * cdf(v));
      return { day: r.day, z, parts, total: sum(parts), cpi: 50 + sum(z.map((v, i) => 10 * w[i] * v)) };
    })
    .filter(Boolean);
}
export function powerCurve(a) {
  const p = [0];
  for (const v of a) p.push(p.at(-1) + v);
  return [1, 5, 10, 15, 30, 60, 120, 180, 300, 600, 720, 900, 1200, 1800, 2400, 3600]
    .filter((n) => n <= a.length)
    .map((n) => {
      let best = 0;
      for (let i = n; i < p.length; i++) best = Math.max(best, (p[i] - p[i - n]) / n);
      return [n, best];
    });
}
export function dfa(rr) {
  const m = avg(rr),
    a = [];
  let acc = 0;
  for (const x of rr) a.push((acc += x - m));
  const fs = [];
  for (const n of [4, 5, 6, 8, 10, 12, 14, 16]) {
    const x = idx(n);
    let e = 0,
      k = 0;
    for (let i = 0; i + n <= a.length; i += n) {
      const y = a.slice(i, i + n),
        f = fit(x, y);
      e += sum(y.map((v, j) => sq(v - f.at(j))));
      k += n;
    }
    if (e > 1e-9) fs.push([Math.log(n), 0.5 * Math.log(e / k)]);
  }
  return fs.length >= 5
    ? fit(
        fs.map((v) => v[0]),
        fs.map((v) => v[1]),
      ).slope
    : null;
}
export function build(id, state = {}, rows = [], today = localDay(Date.now())) {
  const panels = [];
  const add = (kind, title, unit, labels, points, note = '') => {
    const data = points.filter((p) => p.slice(1).some(valid));
    if (data.length) panels.push({ id, kind, title, unit, labels: labels.split('|'), data, note });
  };
  const single = (kind, title, unit, points, note) => add(kind, title, unit, title, points, note);
  const bars = (title, unit, points, note) => single('bar', title, unit, points, note);
  const line = (title, unit, points, note) => single('line', title, unit, points, note);
  const gauge = (title, x, max, unit, note) =>
    add('gauge', title, unit, '当前|刻度上限', [[title, x, max]], note);
  const all = (k) =>
    rows
      .filter((r) => r.key === k)
      .sort((a, b) => a.day.localeCompare(b.day) || (a.start || 0) - (b.start || 0));
  const key = charts.find((x) => x[0] === id)[2],
    list = all(key),
    last = list.at(-1),
    v = last?.v;
  const dots = (fn) => list.map((r) => [r.day, ...fn(r.v, r)]);
  const L = loadTrend(state.effort || {}),
    seq = L.slice(-Math.min(730, L.at(-1)?.count || 0)),
    xs = seq.map((r) => r.value),
    n = xs.length,
    t = seq.at(-1);
  const daily = (key, fn) =>
    Object.entries(state[key] || {})
      .sort()
      .map(([d, a]) => [d, ...fn(a, d)]);
  if (['P03', 'P04', 'P30', 'T22', 'T34', 'E15'].includes(id)) {
    const data = readiness(state),
      r = data.at(-1);
    if (!r) return [];
    const names = ['HRV', '静息心率', '睡眠', '体感'];
    if (['P03', 'E15'].includes(id)) {
      gauge(
        '准备度 · ' + r.day,
        r.total,
        100,
        '分',
        '个人趋势参考 · HRV 35%、静息心率 25%、睡眠与体感各 20%，以个人标准分的正态分位加权。',
      );
      line(
        '近期变化',
        '分',
        data.slice(-28).map((x) => [x.day, x.total]),
      );
    }
    if (id === 'P04')
      add(
        'lights',
        '相对个人基线',
        'Z',
        names.join('|'),
        data.slice(-14).map((x) => [x.day, ...x.z]),
        '反向指标已换向 · 分界 −1.5 和 −0.5，颜色仅描述个人变化。',
      );
    if (id === 'P30')
      bars(
        '准备度贡献 · ' + fmt(r.total) + ' 分',
        '分',
        names.map((l, i) => [l, r.parts[i]]),
      );
    if (id === 'T22') {
      const acc = [0, 0, 0, 0];
      add(
        'multi',
        '累计标准分',
        'Z',
        names.join('|'),
        data.map((x) => [x.day, ...x.z.map((z, i) => (acc[i] += z))]),
      );
    }
    if (id === 'T34')
      line(
        '综合指数',
        '分',
        data.map((x) => [x.day, x.cpi]),
        '四项恢复代理指标 · 50 + 10 × 加权 Z，非比赛能力评级。',
      );
  }
  if (id === 'P19')
    bars(
      '五项自评总分',
      '/35',
      daily('feelings', (a) => [sum(a)]),
      '每项 1–7 分，分数越高，主观不适越明显。',
    );
  if (['P17', 'T17'].includes(id)) {
    const a = daily('wellness', (v) => [v[2]]).filter((x) => positive(x[1]));
    const log = id === 'P17';
    add(
      'multi',
      log ? '夜间记录与 7 日均值' : '60 日中位数与微小变化带',
      log ? 'ln(ms)' : 'ms',
      '记录|基线|下界|上界',
      a.slice(-365).map(([d, y]) => {
        const w = a
            .filter(([s]) => s <= d && day(d) - day(s) < (log ? 7 : 60))
            .map((x) => (log ? Math.log(x[1]) : x[1])),
          m = log ? avg(w) : median(w),
          b = sd(w) / 2;
        return [d, log ? Math.log(y) : y, m, m - b, m + b];
      }),
      '使用恢复页记录的 rMSSD。基线带为 ±0.5 个样本标准差。',
    );
  }
  if (n) {
    if (id === 'P05' && n >= 8) {
      const a = xs.slice(-91, -1),
        p = [0.4, 0.6, 0.95].map((q) => quant(a, q));
      add(
        'bullet',
        '最近负荷 · ' + t.day,
        'AU',
        '实际|P40|P60|P95',
        [[t.day, t.value, ...p]],
        '前 ' + a.length + ' 天 · 蓝带为 P40–60，标线为 P95。',
      );
    }
    if (id === 'P06' && valid(t.ratio))
      gauge(
        '急慢性负荷比',
        t.ratio,
        Math.max(2, t.ratio),
        '倍',
        '7 日均值 ÷ 28 日均值 · 不用于判断损伤风险。',
      );
    if (['P07', 'T01', 'T19'].includes(id) && n >= 42) {
      const a = seq.slice(id === 'P07' ? -14 : -364);
      if (id === 'T19')
        add(
          'phase',
          '平衡与负荷比',
          '',
          'TSB|ACWR',
          a.filter((r) => valid(r.ratio)).map((r) => [r.day, r.balance, r.ratio]),
          '横轴 TSB，纵轴 ACWR，连线按日期排列。',
        );
      else
        add(
          'multi',
          '长期、短期与平衡',
          'AU',
          'CTL|ATL|TSB',
          a.map((r) => [r.day, r.ctl, r.atl, r.balance]),
        );
    }
    if (['T03', 'T27', 'T28', 'T29'].includes(id) && n >= 14) {
      const ref = xs.slice(0, Math.min(28, Math.floor(n / 2))),
        m = avg(ref),
        s = sd(ref);
      const mr = xs.slice(1).map((x, i) => Math.abs(x - xs[i])),
        range = avg(mr),
        center = avg(xs);
      let c = 0,
        e = m;
      if (id === 'T03')
        add(
          'multi',
          '上行累积偏差',
          'AU',
          '累积和|5σ',
          seq.slice(ref.length).map((r) => [r.day, (c = Math.max(0, c + r.value - m - 0.5 * s)), 5 * s]),
          '基准取最早 ' + ref.length + ' 天。',
        );
      if (id === 'T27') {
        add(
          'multi',
          '单日负荷控制图',
          'AU',
          '实际|下界|上界',
          seq.map((r) => [r.day, r.value, center - (3 * range) / 1.128, center + (3 * range) / 1.128]),
        );
        add(
          'multi',
          '移动极差',
          'AU',
          '极差|上界',
          mr.map((x, i) => [seq[i + 1].day, x, 3.267 * range]),
        );
      }
      if (id === 'T28')
        add(
          'multi',
          '指数平滑控制图',
          'AU',
          'EWMA|下界|上界',
          seq.map((r) => [r.day, (e = 0.2 * r.value + 0.8 * e), m - s, m + s]),
          'λ = 0.2 · 基准取前 ' + ref.length + ' 天。',
        );
      if (id === 'T29') {
        const prefix = [0];
        for (const x of xs) prefix.push(prefix.at(-1) + x);
        let best = 0,
          cut = 0;
        for (let i = 5; i <= n - 5; i++) {
          const gain = ((i * (n - i)) / n) * sq(prefix[i] / i - (prefix[n] - prefix[i]) / (n - i));
          if (gain > best) {
            best = gain;
            cut = i;
          }
        }
        const found = best > 2 * Math.log(n) * sq(sd(xs));
        add(
          'multi',
          '均值变化点',
          'AU',
          '实际|分段均值',
          seq.map((r, i) => [
            r.day,
            r.value,
            found ? (i < cut ? prefix[cut] / cut : (prefix[n] - prefix[cut]) / (n - cut)) : center,
          ]),
          found ? '单断点最小平方拟合 · ' + seq[cut].day : '未识别显著的单一均值变化。',
        );
      }
    }
    if (id === 'E06') {
      const xp = sum(L.map((x) => x.value)),
        level = Math.floor((xp / 500) ** (1 / 1.6));
      gauge('等级 ' + level, xp, Math.ceil(500 * (level + 1) ** 1.6), 'XP', '每 1 AU 计 1 XP，仅作记录。');
    }
    if (id === 'E08')
      single(
        'galaxy',
        '训练密度',
        'AU',
        L.slice(-365).map((x) => [x.day, x.value]),
      );
    if (id === 'E18') {
      const week = seq.filter((r) => day(today) - day(r.day) >= 0 && day(today) - day(r.day) < 7);
      const minutes = sum(week.map((r) => state.effort[r.day][0]));
      const history = seq.filter((r) => day(today) - day(r.day) >= 0 && day(today) - day(r.day) < 14);
      single(
        'hero',
        '最近七天 · ' + fmt(sum(week.map((r) => r.value))) + ' AU',
        'AU',
        history.map((r) => [r.day, r.value]),
        week.filter((r) => r.value > 0).length + ' 天训练 · ' + minutes + ' 分钟 · 近 14 天负荷',
      );
    }
    if (id === 'E05') {
      const end = day(today);
      single(
        'wheel',
        '52 周负荷',
        'AU',
        idx(52)
          .map((i) => {
            const d = end - (51 - i) * 7,
              a = L.filter((r) => day(r.day) <= d && day(r.day) > d - 7);
            return [date(d), a.length ? sum(a.map((r) => r.value)) : null, i];
          })
          .filter((x) => valid(x[1])),
        '截至今日，缺少记录的周留空。',
      );
    }
  }
  if (['E04', 'T35', 'P28'].includes(id)) {
    const groups =
      id === 'P28'
        ? list.slice(-8).map((r) => [r.day, r.v[0]])
        : id === 'T35'
          ? list.map((r) => [
              r.v[0],
              L.filter((x) => x.day >= r.day && day(x.day) - day(r.day) < r.v[1]).map((x) => x.value),
            ])
          : [...new Set(L.map((r) => r.day.slice(0, 7)))]
              .slice(-12)
              .map((m) => [m, L.filter((x) => x.day.startsWith(m)).map((x) => x.value)]);
    add(
      'density',
      '分布对比',
      id === 'P28' ? 'cm' : 'AU',
      '最小|Q1|中位|Q3|最大',
      groups.filter((g) => g[1].length >= 2).map(([label, a]) => [label, ...five(a), ...a]),
      '相同横轴 · 核密度与五数概括，每组至少两次。',
    );
  }
  if (['P08', 'P09'].includes(id) && v) {
    let z = [0, 0, 0, 0, 0];
    for (const r of list.filter((r) => day(last.day) - day(r.day) < 7)) r.v[0].forEach((x, i) => (z[i] += x));
    if (id === 'P08')
      add(
        'stack',
        '最近 7 日分区负荷',
        'AU',
        'Z1|Z2|Z3|Z4|Z5',
        list
          .filter((r) => day(last.day) - day(r.day) < 7)
          .map((r) => [r.day, ...r.v[0].map((x, i) => x * (i + 1))]),
        '各区分钟数乘区号 · 总计 ' + fmt(sum(z.map((x, i) => x * (i + 1)))),
      );
    if (id === 'P09' && sum(z))
      add('stack', '强度构成', '%', '低|中|高', [
        ['近七天', ...[z[0] + z[1], z[2], z[3] + z[4]].map((x) => (100 * x) / sum(z))],
        ['极化', 80, 0, 20],
        ['金字塔', 77, 18, 5],
        ['阈值', 45, 45, 10],
      ]);
  }
  if (key === 'stream' && v) {
    const a = channelNames.map(
        (c) => list.find((r) => r.day === last.day && r.start === last.start && r.v[0] === c)?.v[1],
      ),
      [hr, power, speed] = a;
    if (id === 'P10') {
      const available = a.map((s, i) => (s ? i : -1)).filter((i) => i >= 0),
        len = Math.min(...available.map((i) => a[i].length));
      add(
        'channels',
        '同步通道 · ' + last.day,
        '',
        available.map((i) => channelNames[i]).join('|'),
        idx(len).map((j) => [j + ' s', ...available.map((i) => a[i][j])]),
        '各通道独立缩放，读数为原始单位。',
      );
    }
    if (id === 'P11' && hr && (power || speed)) {
      const y = power || speed,
        len = Math.min(hr.length, y.length),
        h = Math.floor(len / 2);
      const ratio = (i) => sum(y.slice(i, i + h)) / sum(hr.slice(i, i + h));
      if (h && ratio(0) > 0)
        add(
          'channels',
          '前后半程解耦 ' + fmt((ratio(len - h) / ratio(0) - 1) * 100) + '%',
          '',
          '心率 bpm|' + channelNames[power ? 1 : 2],
          idx(len).map((i) => [i + ' s', hr[i], y[i]]),
          '比较等时两半输出与心率的比值，正值表示后半升高。',
        );
    }
    const sets = list.filter((r) => r.v[0] === channelNames[1]).slice(-4);
    if (sets.length) {
      const curves = sets.map((r) => powerCurve(r.v[1])),
        curve = curves.at(-1);
      if (id === 'P27')
        line(
          '最佳平均功率 · ' + sets.at(-1).day,
          'W',
          curve.map(([n, x]) => [n + ' s', x]),
        );
      if (id === 'T12') {
        const pts = curve.filter((p) => p[0] >= 120 && p[0] <= 1200);
        const f = fit(
          pts.map((p) => 1 / p[0]),
          pts.map((p) => p[1]),
        );
        if (pts.length >= 3 && f?.slope > 0 && f.b > 0)
          add(
            'multi',
            '临界功率 ' + fmt(f.b) + ' W',
            'W',
            '实测|模型',
            pts.map(([n, p]) => [n + ' s', p, f.at(1 / n)]),
            'W′ ' + fmt(f.slope / 1000) + ' kJ · 两参数拟合，需最大努力测试。',
          );
      }
      if (id === 'T13' && sets.length >= 2)
        add(
          'multi',
          '跨日期功率',
          'W',
          sets.map((r) => r.day).join('|'),
          curves
            .reduce((a, b) => (a.length > b.length ? a : b))
            .map(([n], i) => [n + ' s', ...curves.map((c) => c[i]?.[1])]),
        );
    }
    if (id === 'T14') {
      const y = power || speed,
        h = Math.floor((y?.length || 0) / 10);
      if (h && sum(y.slice(0, h)))
        line(
          '输出保持率',
          '%',
          idx(10).map((i) => [
            10 * (i + 1) + '%',
            (100 * avg(y.slice(i * h, i === 9 ? undefined : (i + 1) * h))) / avg(y.slice(0, h)),
          ]),
        );
    }
  }
  if (key === 'pace') {
    const a = (state.activities || [])
      .filter((a) => a.splits?.length)
      .sort((a, b) => a.at - b.at)
      .at(-1);
    const p = a?.splits.filter((s) => s.meters >= 999.99 && positive(s.seconds)).map((s) => s.seconds) || [];
    if (id === 'P12' && p.length >= 2)
      add(
        'box',
        '完整公里配速',
        '秒/km',
        '最小|Q1|中位|Q3|最大',
        [[a.name, ...five(p), ...p]],
        '圆点为每段配速，超出 1.5 倍四分位距的点突出显示。',
      );
    if (id === 'T15' && p.length >= 2) {
      const f = fit(idx(p.length), p);
      add(
        'multi',
        a.name + ' · 配速变化',
        '秒/km',
        '分段|拟合',
        p.map((x, i) => [i + 1 + ' km', x, f.at(i)]),
        '斜率 ' + fmt(f.slope) + ' 秒/km² · 正值表示变慢。',
      );
    }
  }
  if (v && key === 'lift') {
    const [move, x, y, mvt] = v,
      f = fit(x, y),
      max = f.slope < 0 ? (mvt - f.b) / f.slope : null;
    if (id === 'P13')
      add(
        'multi',
        move + ' · 负重速度',
        'm/s',
        '测量|拟合',
        x.map((k, i) => [k + ' kg', y[i], f.at(k)]),
        max >= x.at(-1)
          ? '个人阈值 ' + mvt + ' m/s · 模型估算 1RM ' + fmt(max) + ' kg'
          : '当前斜率或阈值不足以外推。',
      );
    if (id === 'T26' && f.slope < 0) {
      const F = (-f.b / f.slope) * 9.80665;
      add(
        'scatter',
        move + ' · 外部负重与速度',
        '',
        '负重重力 N|速度 m/s',
        x.map((k, i) => [k + ' kg', k * 9.80665, y[i]]),
        '外部负重模型 F₀ ' + fmt(F) + ' N · V₀ ' + fmt(f.b) + ' m/s，不含人体加速度。',
      );
    }
  }
  if (id === 'P14' && v) {
    const [m, hz, a] = v,
      bw = m * 9.80665,
      J = (sum(a) - (a[0] + a.at(-1)) / 2 - (a.length - 1) * bw) / hz;
    add(
      'multi',
      '垂直力与体重',
      'N',
      '测力台|体重',
      a.map((x, i) => [fmt((i * 1000) / hz) + ' ms', x, bw]),
      '片段净冲量 ' + fmt(J) + ' N·s · ' + hz + ' Hz',
    );
  }
  if (id === 'P15' && v)
    add(
      'pair',
      v[0] + ' · 左右对照',
      '',
      '左|右',
      list
        .filter((r) => r.v[0] === v[0])
        .map(({ v: [, l, r], day }) => [
          day + ' · ' + fmt((100 * Math.abs(l - r)) / Math.max(l, r)) + '%',
          l,
          r,
        ]),
      '差值除以较大侧。',
    );
  if (id === 'P16')
    add(
      'stack',
      '睡眠结构',
      'min',
      '浅睡|深睡|REM|清醒',
      dots((a) => [...a.slice(0, 3), a[3] - sum(a.slice(0, 3))]).map(([d, a, b, c, w]) => [
        d + ' · ' + fmt((100 * (a + b + c)) / (a + b + c + w)) + '%',
        a,
        b,
        c,
        w,
      ]),
    );
  if (id === 'P20' && v) {
    const parts = [...new Set(list.filter((r) => day(last.day) - day(r.day) < 7).map((r) => r.v[0]))];
    single(
      'body',
      '近 7 日不适热区',
      '/100',
      parts.map((k) => [
        k,
        (10 *
          sum(
            list
              .filter((r) => r.v[0] === k && day(last.day) - day(r.day) < 7)
              .map((r) => r.v[1] * (7 - day(last.day) + day(r.day))),
          )) /
          28,
      ]),
      '按最近记录日回看，越近权重越高，未记录部位不显示。',
    );
  }
  if (['P23', 'T31'].includes(id) && v) {
    const start = day(list[0].day);
    add(
      'timeline',
      id === 'P23' ? '阶段目标' : '事件时间线',
      '天',
      '起点偏移|天数',
      list.map((r) => [
        r.day + ' ' + r.v[0] + (id === 'P23' ? ' · CTL ' + r.v[2] : ''),
        day(r.day) - start,
        r.v[1],
      ]),
    );
    if (id === 'T31')
      line(
        '同期训练负荷',
        'AU',
        L.filter((x) => day(x.day) >= start - 7).map((r) => [r.day, r.value]),
      );
  }
  if (id === 'P25' && v) {
    const a = v[0],
      size = Math.min(a.length, 256);
    add(
      'multi',
      'RR 短程去趋势波动',
      '',
      'α1|0.75|0.50',
      idx(1 + Math.floor((a.length - size) / 64))
        .map((i) => [i * 64 + size + ' 拍', dfa(a.slice(i * 64, i * 64 + size)), 0.75, 0.5])
        .filter((x) => valid(x[1])),
      '每 64 拍滑动，横线仅作数值参考。',
    );
  }
  if (key === 'lactate' && v) {
    function threshold([x, y], target) {
      const i = y.findIndex((p, j) => j && y[j - 1] < target && p >= target);
      return i < 1 ? null : x[i - 1] + ((target - y[i - 1]) * (x[i] - x[i - 1])) / (y[i] - y[i - 1]);
    }
    if (id === 'P26')
      add(
        'multi',
        '分级乳酸',
        'mmol/L',
        '读数|2|4',
        v[0].map((x, i) => [x + ' km/h', v[1][i], 2, 4]),
        '2 与 4 mmol/L 首次向上交点 ' + [2, 4].map((t) => fmt(threshold(v, t))).join(' / ') + ' km/h',
      );
    if (id === 'T16') {
      const points = dots((a) =>
        [2, 4].map((t) => {
          const x = threshold(a, t);
          return x ? 3600 / x : null;
        }),
      );
      const slopes = [1, 2].map((j) => {
        const pts = points.filter((p) => valid(p[j]));
        return fmt(
          fit(
            pts.map((p) => day(p[0]) / 30),
            pts.map((p) => p[j]),
          )?.slope,
        );
      });
      add(
        'multi',
        '固定乳酸点配速',
        '秒/km',
        '2 mmol/L|4 mmol/L',
        points,
        '每 30 天拟合变化 ' + slopes.join(' / ') + ' 秒/km',
      );
    }
  }
  if (id === 'T25' && list.length >= 2) {
    const a = list.map((r) => avg(r.v[0])),
      swc = 0.5 * sd(a),
      rep = list.filter((r) => r.v[0].length > 1),
      mdc = rep.length ? 1.96 * Math.sqrt(2 * avg(rep.map((r) => sq(sd(r.v[0]))))) : null;
    add(
      'multi',
      'CMJ 日均跳高',
      'cm',
      '日均|下界|上界',
      list.map((r, i) => [r.day, a[i], avg(a) - swc, avg(a) + swc]),
      'SWC ' + fmt(swc) + ' cm · 同日重复测量估算 MDC95 ' + fmt(mdc) + ' cm',
    );
  }
  if (['T06', 'T07'].includes(id) && list.length) {
    const events = new Set(list.filter((r) => r.v[0] === '伤病').map((r) => r.day));
    const a = L.filter((r) => r.count >= 7);
    if (id === 'T06') {
      const ratios = a.filter((r) => valid(r.ratio));
      bars(
        '各负荷比区间的伤病记录日占比',
        '%',
        [
          [0, 0.8],
          [0.8, 1.3],
          [1.3, 1.5],
          [1.5, Infinity],
        ].map(([l, h]) => {
          const b = ratios.filter((r) => r.ratio >= l && r.ratio < h);
          return [
            (h === Infinity ? '≥1.5' : l + '–' + h) + ' · ' + b.length + ' 天',
            (100 * b.filter((r) => events.has(r.day)).length) / b.length,
          ];
        }),
        '只统计录入的伤病起始日，未填事件视为无记录。这是回顾性描述，不预测风险。',
      );
    } else {
      const weeks = {};
      for (const r of L) {
        const k = date(day(r.day) - ((day(r.day) + 3) % 7));
        weeks[k] ??= [0, 0, 0];
        weeks[k][0] += r.value;
        weeks[k][1] += +events.has(r.day);
        weeks[k][2]++;
      }
      add(
        'scatter',
        '完整周负荷与伤病记录',
        '',
        'AU|事件数',
        Object.entries(weeks)
          .filter(([, a]) => a[2] === 7)
          .map(([d, a]) => [d, a[0], a[1]]),
      );
    }
  }
  if (id === 'T08' && list.length && n >= 42) {
    let f = 0,
      g = 0;
    const points = [];
    for (const r of seq) {
      f = f * Math.exp(-1 / 42) + r.value;
      g = g * Math.exp(-1 / 7) + r.value;
      const a = list.find((a) => a.day === r.day);
      if (a && r.count >= 42) points.push([r.day, f, -g, a.v[0]]);
    }
    if (points.length >= 6) {
      const means = [0, ...[1, 2, 3].map((j) => avg(points.map((p) => p[j])))];
      const cov = (i, j) => sum(points.map((p) => (p[i] - means[i]) * (p[j] - means[j])));
      const a = cov(1, 1),
        b = cov(1, 2),
        c = cov(2, 2),
        d = cov(1, 3),
        e = cov(2, 3),
        det = a * c - b * b;
      const k1 = (d * c - b * e) / det,
        k2 = (a * e - b * d) / det;
      if (det > 1e-8 * a * c && k1 >= 0 && k2 >= 0)
        add(
          'multi',
          '双指数模型拟合',
          '分',
          '记录|拟合',
          points.map(([t, x, y, z]) => [t, z, means[3] + k1 * (x - means[1]) + k2 * (y - means[2])]),
          '42 / 7 日常数 · 以 sRPE 代替 TRIMP，仅为样本内拟合。',
        );
    }
  }
  if (key === 'plan' && v) {
    if (id === 'T09' && n >= 42) {
      let a = t.ctl,
        b = t.atl,
        d = day(t.day);
      const future = [];
      for (const r of list.filter((r) => r.day > t.day)) {
        if (day(r.day) !== ++d) break;
        a += (r.v[0] - a) / 42;
        b += (r.v[0] - b) / 7;
        future.push([r.day, a, b, a - b]);
      }
      add(
        'multi',
        '按计划推演',
        'AU',
        'CTL|ATL|平衡',
        future,
        '从最后一次连续负荷记录开始，遇到缺失计划停止。',
      );
    }
    if (id === 'T37')
      add(
        'scatter',
        '计划负荷与恢复',
        '',
        '计划 AU|HRV ms',
        dots((a, r) => [a[0], state.wellness?.[r.day]?.[2]]).filter((p) => positive(p[2])),
        '交叉线标注个人样本中位数。',
      );
    if (id === 'T39') {
      let x = 0,
        y = 0;
      add(
        'step',
        '计划与实际累计',
        'AU',
        '计划|实际',
        list.flatMap((r) => {
          const a = L.find((x) => x.day === r.day);
          return a ? [[r.day, (x += r.v[0]), (y += a.value)]] : [];
        }),
        '仅统计同时有计划与负荷记录的日期。',
      );
    }
  }
  if (id === 'T10' && v) {
    const x = list.map((r) => day(r.day)),
      y = list.map((r) => r.v[0]),
      f = fit(x, y);
    const see =
      f && x.length > 2 ? Math.sqrt(sum(y.map((v, i) => sq(v - f.at(x[i])))) / (x.length - 2)) : NaN;
    add(
      'multi',
      '最大摄氧量',
      'ml/kg/min',
      '记录|拟合|下界|上界',
      list.map((r, i) => [r.day, y[i], f?.at(x[i]), f?.at(x[i]) - 1.96 * see, f?.at(x[i]) + 1.96 * see]),
      '拟合参考带 ±1.96 倍残差标准误。',
    );
  }
  if (key === 'run' && v) {
    const [km, s, goal] = v,
      group = list.filter((r) => r.v[0] === km);
    if (id === 'T11') {
      const minutes = s / 60,
        u = (1000 * km) / minutes;
      const index =
        (-4.6 + 0.182258 * u + 0.000104 * sq(u)) /
        (0.8 + 0.1894393 * Math.exp(-0.012778 * minutes) + 0.2989558 * Math.exp(-0.1932605 * minutes));
      bars(
        '等效成绩 · VDOT ' + fmt(index),
        '分钟',
        [5, 10, 21.0975, 42.195].map((x) => [x + ' km', minutes * (x / km) ** 1.06]),
        '由最近成绩按 Riegel 1.06 指数换算，仅供情景比较。',
      );
    }
    const pb = Math.min(...group.map((r) => r.v[1]));
    if (id === 'E17')
      gauge(km + ' km · 目标进度', (100 * goal) / pb, 100, '%', '最佳 ' + pb + ' 秒 · 目标 ' + goal + ' 秒');
    if (id === 'E13') {
      const years = [...new Set(group.map((r) => r.day.slice(0, 4)))];
      single(
        'rings',
        km + ' km · 年度最佳',
        '秒',
        years.map((y) => [y, Math.min(...group.filter((r) => r.day.startsWith(y)).map((r) => r.v[1]))]),
      );
    }
  }
  if (key === 'rank' && v) {
    const dates = [...new Set(list.map((r) => r.day))],
      by = (d) => list.filter((r) => r.day === d).sort((a, b) => b.v[1] - a.v[1]);
    if (id === 'E12')
      bars(
        '组内得分 · ' + last.day,
        '分',
        by(last.day).map((r) => [r.v[0], r.v[1]]),
      );
    if (id === 'T21') {
      const names = by(last.day)
        .slice(0, 8)
        .map((r) => r.v[0]);
      add(
        'rank',
        '组内名次',
        '名',
        names.join('|'),
        dates.slice(-24).map((d) => {
          const a = by(d);
          return [
            d,
            ...names.map((k) => {
              const r = a.find((r) => r.v[0] === k);
              return r ? a.findIndex((b) => b.v[1] === r.v[1]) + 1 : null;
            }),
          ];
        }),
      );
    }
  }
  if (id === 'T23')
    add(
      'multi',
      '身高与同龄参考',
      'cm',
      '身高|P5|P25|P75|P95',
      list.map((r) => [r.v[0] + ' 岁', r.v[1], ...r.v[2]]),
      '参考分位数由用户提供。',
    );
  if (id === 'T24') {
    const groups = new Map();
    for (const r of state.logs || []) {
      const m = state.wellness?.[r.day]?.[3];
      if (!positive(m) || !positive(r.kg) || !positive(r.reps) || r.reps > 10 || r.setType === 'warmup')
        continue;
      const k = r.exerciseName || r.exerciseId || r.move;
      if (!groups.has(k)) groups.set(k, {});
      const a = groups.get(k);
      a[r.day] = Math.max(a[r.day] || 0, (r.kg * (r.reps === 1 ? 1 : 1 + r.reps / 30)) / m);
    }
    for (const [name, a] of groups)
      line(name + ' · 相对力量', '×体重', Object.entries(a).sort(), '1 次取实测负重，2–10 次用 Epley 估算。');
  }
  if (id === 'T36' && v) {
    const a = list.map((r) => r.v[1]),
      err = sum(list.map((r) => sq(r.v[0] - r.v[1])));
    add(
      'multi',
      '预测与实测',
      '秒',
      '预测|实测',
      dots((a) => a),
      'R² ' +
        fmt(1 - err / sum(a.map((x) => sq(x - avg(a))))) +
        ' · RMSE ' +
        fmt(Math.sqrt(err / a.length)) +
        ' 秒',
    );
  }
  if (id === 'T38' && list.length >= 2)
    add(
      'pair',
      '首末次对比',
      '%',
      '首测|末测',
      ['VO₂max', '跳高', '体脂率'].map((s, i) => [s, 100, (100 * v[i]) / list[0].v[i]]),
      '首次测试归一为 100%。',
    );
  if (id[0] === 'H') {
    const races = Object.entries(state.races || {})
      .filter(([, a]) => a?.length === 16 && a.every(positive))
      .sort();
    const [d, r] = races.at(-1) || [],
      segment = (i) =>
        i % 2
          ? ['滑雪机', '推雪橇', '拉雪橇', '跳远', '划船', '农夫行走', '弓步', '墙球'][i >> 1]
          : '跑段 ' + (1 + i / 2);
    const split = (x, f) => sum(x.filter((_, i) => i % 2 === f));
    const same = list.find((x) => x.day === d)?.v;
    if (r) {
      const cols = idx(16).map((i) => races.map((x) => x[1][i])),
        z = cols.map((a, i) => (sd(a) > 0 ? (r[i] - avg(a)) / sd(a) : null));
      if (id === 'H05')
        bars(
          '相对个人历史 · ' + d,
          'Z',
          z.map((x, i) => [segment(i), x]).sort((a, b) => b[1] - a[1]),
          '按相同赛段跨场比较，正值表示用时偏长。',
        );
      if (id === 'H06' && v) {
        let delta = 0;
        add(
          'waterfall',
          '与基准累计差',
          '%',
          '累计起点|累计终点',
          r.map((x, i) => [segment(i), delta, (delta += (100 * (x - v[0][i])) / sum(r))]),
          '基准 ' + last.day + ' · 分母为本场 16 段总时间。',
        );
      }
      if (id === 'H07' && same) {
        bars(
          '实测做功',
          'J',
          same[1].map((x, i) => [segment(2 * i + 1), x]),
        );
        bars(
          '相对功率',
          'W/kg',
          same[1].map((x, i) => [segment(2 * i + 1), x / r[2 * i + 1] / same[0]]),
        );
      }
      if (id === 'H08' && list.length >= 3) {
        const samples = list.map((a) => a.v[2]);
        const axes = [0, 1].map((f) => {
          const a = samples.map((s) => split(s, f));
          return (x) => (split(x, f) - median(a)) / sd(a);
        });
        add(
          'scatter',
          '跑步与体能站平衡',
          'Z',
          '跑段 Z|站点 Z',
          [
            ...list.map((a) => [a.v[0], ...axes.map((fn) => fn(a.v[2]))]),
            ['我', ...axes.map((fn) => fn(r))],
          ].filter((x) => valid(x[1]) && valid(x[2])),
          '参考样本中位数为原点，正数表示耗时更长。',
        );
      }
      if (key === 'rox' && same) {
        const tr = sum(same[0]),
          total = sum(r) + tr;
        if (id === 'H09')
          bars(
            '转换合计 ' + fmt(tr) + ' 秒',
            '秒',
            same[0].map((x, i) => ['第 ' + (i + 1) + ' 次', x]),
          );
        if (id === 'H10')
          add('stack', '总用时 ' + fmt(total) + ' 秒', '%', '跑步|体能站|转换', [
            [d, ...[split(r, 0), split(r, 1), tr].map((x) => (100 * x) / total)],
          ]);
        if (id === 'H18')
          bars(
            '分段提速敏感度',
            '秒',
            [...r.map((x, i) => [segment(i), x * 0.1]), ['转换', tr * 0.2]].sort((a, b) => b[1] - a[1]),
            '分别缩短每段 10% 或转换 20%，一次只改变一项。',
          );
      }
      if (id === 'H12' && list.length) {
        const tr = all('rox').find((a) => a.day === d),
          a = list.map((r) => sum(r.v[2]) + r.v[3]).sort((a, b) => a - b);
        if (tr) {
          const total = sum(r) + sum(tr.v[0]);
          line(
            '完赛时间经验分布',
            '%',
            a.map((x, i) => [x + ' s', (100 * (i + 1)) / a.length]),
            '个人 ' +
              fmt(total) +
              ' 秒 · 快于个人的样本占 ' +
              fmt((100 * a.filter((x) => x < total).length) / a.length) +
              '%。',
          );
        }
      }
      if (id === 'H13' && z.every(valid))
        single(
          'wheel',
          '分段能力 · ' + sum(r) + ' 秒',
          '指数',
          z.map((x, i) => [segment(i), Math.max(0, 3.2 - x)]),
          '半径 = 3.2 − 同赛段历史 Z 分，越大越快。',
        );
      if (id === 'H14' && same)
        line(
          '赛段平均心率',
          'bpm',
          same[0].map((x, i) => [segment(i), x]),
        );
      if (id === 'H16' && races.length >= 2)
        add(
          'small',
          '最近四场',
          '秒',
          idx(16).map(segment).join('|'),
          races.slice(-4).map(([d, a]) => [d, ...a]),
        );
      if (id === 'H17' && races.length >= 2)
        add(
          'rank',
          '体能站个人历次排名',
          '名',
          idx(8)
            .map((i) => segment(2 * i + 1))
            .join('|'),
          races.map(([d, a]) => [
            d,
            ...idx(8).map((i) => 1 + cols[i * 2 + 1].filter((x) => x < a[i * 2 + 1]).length),
          ]),
        );
      if (id === 'H19' && races.length >= 2)
        add(
          'pair',
          '分段与个人最佳',
          '秒',
          '本场|个人最佳',
          r.map((x, i) => [segment(i), x, Math.min(...cols[i])]),
        );
      if (id === 'H23')
        single(
          'heat',
          '单场分段热条',
          'Z',
          z.map((x, i) => [segment(i), x]),
          '蓝色更快，橙色更慢。',
        );
      if (id === 'H24')
        line(
          '后半程与前半程用时比',
          '倍',
          races.map(([d, a]) => [d, sum(a.slice(8)) / sum(a.slice(0, 8))]),
          '按前后各 8 段比较，包含不同体能站。',
        );
    }
    if (id === 'H11' && list.length >= 3) {
      const f = fit(
        list.map((r) => r.v[0]),
        list.map((r) => r.v[1]),
      );
      if (f && f.slope > 0) {
        add(
          'multi',
          '5 km 与完赛拟合',
          '秒',
          '实测|拟合',
          list
            .map((r) => [r.v[0] + ' s', r.v[1], f.at(r.v[0])])
            .sort((a, b) => parseFloat(a[0]) - parseFloat(b[0])),
          '样本内估计 · 完赛秒数 = ' + fmt(f.slope) + ' × 5 km 秒数 + ' + fmt(f.b),
        );
        panels.at(-1).forecast = [
          f.slope,
          f.b,
          Math.min(...list.map((a) => a.v[0])),
          Math.max(...list.map((a) => a.v[0])),
        ];
      }
    }
    if (id === 'H21' && v)
      bars(
        '墙球节奏',
        '次/min',
        v[0].map((x, i) => ['组 ' + (i + 1), (60 * x) / v[1][i]]),
        '首末组次数变化 ' + fmt(100 * (v[0].at(-1) / v[0][0] - 1)) + '%',
      );
    if (id === 'H22' && v)
      add(
        'box',
        '年龄组成绩',
        '秒',
        '最小|Q1|中位|Q3|最大',
        [...new Set(list.map((r) => r.v[1]))]
          .sort((a, b) => a - b)
          .map((k) => {
            const a = list.filter((r) => r.v[1] === k).map((r) => sum(r.v[2]) + r.v[3]);
            return [k + ' 岁组', ...five(a), ...a];
          }),
      );
  }
  if (id === 'E09')
    single(
      'flow',
      '训练投入分配',
      'min',
      list.map((r) => [r.v[0] + ' → ' + r.v[1], r.v[2]]),
      '流向来自训练记录中的目标分类。',
    );
  if (id === 'E10')
    single(
      'bubble',
      '训练标签',
      '次',
      [...new Set(list.map((r) => r.v[0]))].map((k) => [
        k,
        sum(list.filter((r) => r.v[0] === k).map((r) => r.v[1])),
      ]),
    );
  if (id === 'E11' && v) {
    const remaining = day(last.day) + v[0] - day(today);
    gauge(
      remaining >= 0 ? '还剩 ' + remaining + ' 天' : '比赛已结束',
      Math.min(v[0], Math.max(0, remaining)),
      v[0],
      '天',
      '比赛日 ' + date(day(last.day) + v[0]),
    );
  }
  if (id === 'E16') {
    const days = new Set([
      ...(state.logs || []).map((r) => r.day),
      ...(state.activities || []).map((r) => localDay(r.at)),
    ]);
    bars(
      '累计 ' + days.size + ' 个训练日',
      '%',
      [10, 50, 100, 200, 365].map((x) => [x + ' 天', 100 * Math.min(1, days.size / x)]),
    );
  }
  return panels;
}
