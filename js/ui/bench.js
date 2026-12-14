import { median } from '../core/geom.js';

export function matchPatch(ctx, x, y, patch) {
  const size = 11,
    range = 17;
  const left = Math.round(x) - range - 5,
    top = Math.round(y) - range - 5;
  const n = range * 2 + size;
  const data = ctx.getImageData(left, top, n, n).data;
  let best = Infinity,
    point = null;
  for (let j = 0; j <= range * 2; j++)
    for (let i = 0; i <= range * 2; i++) {
      let diff = 0;
      for (let k = 0; k < size * size; k += 2) {
        const m = 4 * ((j + Math.floor(k / size)) * n + i + (k % size));
        for (let c = 0; c < 3; c++) diff += Math.abs(data[m + c] - patch[4 * k + c]);
        if (diff >= best) break;
      }
      if (diff < best) {
        best = diff;
        point = [left + i + 5, top + j + 5];
      }
    }
  return best / 183 < 38 ? point : null;
}
const fmt = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');
export function bench(t, video, canvas, box, notify, redraw) {
  const r = t.result;
  const reps = r.reps;
  if (!Array.isArray(reps)) return null;
  const panel = document.createElement('section');
  panel.className = 'card panel bench';
  const diff = r.chart.series[0].values.map((v, i) => Math.abs(v - r.chart.series[1].values[i]));
  const dur = reps.map((p) => p.up + p.hold + p.down);
  const avg = median(dur),
    spread = median(dur.map((n) => Math.abs(n - avg)));
  const shift = reps.length > 1 ? 100 * (reps.at(-1).arc / reps[0].arc - 1) : NaN;
  panel.innerHTML = `<div class="flex"><h3>组内表现</h3><small>二维估算</small></div>
  <div class="stats"><div>双侧角差中位数<b>${fmt(median(diff))}°</b></div><div>周期绝对中位差<b>${fmt(spread)} s</b></div><div>首末幅度变化<b>${fmt(shift)}%</b></div></div>
  <p data-comment>点击某一次查看节奏和幅度。</p>
  <label>本组负重（kg） <input type="number" min="0" max="999" step=".1" placeholder="手动记录"></label>
  <button class="btn sm" data-csv>导出分次表</button>
  <details><summary>器械追踪与速度标定</summary>
  <p>固定镜头，在器械运动平面内选一段已知长度。依次点击两端，再点击有清晰纹理的器械标记。播放时追踪该标记，遮挡、变焦或透视会影响结果。</p>
  <label>参照长度（cm） <input data-length type="number" min="1" value="50"></label>
  <button class="btn sm" data-cal>开始标定</button><p data-track></p></details>
  <button class="btn block" data-export>录制标注回放</button><small>从当前位置录制，保留骨架与数据，不含声音。</small>`;
  box.querySelector('.reps').after(panel);
  const $ = (s) => panel.querySelector(s);
  const comment = $('[data-comment]'),
    status = $('[data-track]'),
    exportBtn = $('[data-export]');
  const save = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  $('[data-csv]').onclick = () => {
    const rows = reps.map((p, i) =>
      [i + 1, p.up, p.hold, p.down, p.arc, p.score, Number($('input').value) || ''].join(','),
    );
    save(
      new Blob(['\ufeff次数,去程秒,停留秒,回程秒,幅度,分数,负重kg\n' + rows.join('\n')], {
        type: 'text/csv',
      }),
      '分次分析.csv',
    );
  };
  const buffer = document.createElement('canvas'),
    ctx = buffer.getContext('2d', { willReadFrequently: true });
  const out = document.createElement('canvas'),
    oc = out.getContext('2d');
  let rec,
    pts = [],
    patch,
    route = [],
    scale = 0,
    stamp = -1,
    active = false,
    lastRep = -1,
    velocity;
  const snapshots = [];
  function frame() {
    if (!video.videoWidth) return false;
    const factor = Math.min(buffer.width / video.videoWidth, buffer.height / video.videoHeight);
    const w = video.videoWidth * factor,
      h = video.videoHeight * factor;
    ctx.drawImage(video, (buffer.width - w) / 2, (buffer.height - h) / 2, w, h);
    return true;
  }
  $('[data-cal]').onclick = () => {
    if (!t.mediaUrl || !video.videoWidth) return notify('请先拍摄或导入视频，示例和历史仅有骨架');
    if (Number($('[data-length]').value) <= 0) return notify('请填写正数长度');
    if (t.playing) document.querySelector('#test-play').click();
    buffer.width = 420;
    buffer.height = Math.round((420 * canvas.height) / canvas.width);
    pts = [];
    route = [];
    patch = null;
    active = true;
    velocity = null;
    stamp = -1;
    canvas.style.cursor = 'crosshair';
    status.textContent = '请点击参考线起点';
    canvas.scrollIntoView({ block: 'center' });
    notify(status.textContent);
  };
  const selectPoint = (canvas.onclick = (e) => {
    if (!active || !frame()) return;
    const rect = canvas.getBoundingClientRect();
    const point = [
      ((e.clientX - rect.left) * buffer.width) / rect.width,
      ((e.clientY - rect.top) * buffer.height) / rect.height,
    ];
    if (!pts.length) {
      pts.push(point);
      status.textContent = '请点击参考线终点';
    } else if (pts.length === 1) {
      const length = Math.hypot(pts[0][0] - point[0], pts[0][1] - point[1]);
      if (length < 15) return notify('参考线过短，请重新选择终点');
      scale = Number($('[data-length]').value) / 100 / length;
      pts.push(point);
      status.textContent = '点击器械表面的跟踪点';
    } else {
      patch = ctx.getImageData(point[0] - 5, point[1] - 5, 11, 11).data;
      const brightness=Array.from(patch).filter((_,i)=>i%4===1)
      if(Math.max(...brightness)-Math.min(...brightness)<28){
        patch=null
        return notify('标记对比度不足，请选择纹理清晰的跟踪点')
      }
      route = [point];
      stamp = t.tMs;
      active = false;
      canvas.style.cursor = '';
      status.textContent = '已标定，点击播放开始跟踪';
    }
    notify(status.textContent);
    redraw();
  });
  exportBtn.onclick = () => {
    if (rec?.state === 'recording') {
      rec.stop();
      return;
    }
    if (!out.captureStream || !window.MediaRecorder) return notify('当前浏览器不支持录制');
    out.width = canvas.width;
    out.height = canvas.height;
    try {
      rec = new MediaRecorder(out.captureStream(30));
      snapshots.length = 0;
      rec.ondataavailable = (e) => {
        if (e.data.size) snapshots.push(e.data);
      };
      rec.onstop = () => {
        exportBtn.textContent = '录制标注回放';
        rec.stream.getTracks().forEach((track) => track.stop());
        if (snapshots.length)
          save(
            new Blob(snapshots, { type: rec.mimeType }),
            '动作分析.' + (rec.mimeType.includes('mp4') ? 'mp4' : 'webm'),
          );
      };
      rec.start();
      exportBtn.textContent = '停止并下载';
      if (!t.playing) document.querySelector('#test-play').click();
    } catch {
      notify('录制失败，请换用支持视频录制的浏览器');
    }
  };
  return {
    resume() {
      canvas.onclick = selectPoint;
    },
    stop() {
      canvas.onclick = null;
      canvas.style.cursor = '';
      if (rec?.state === 'recording') rec.stop();
    },
    draw(i) {
      const k = reps.findIndex((p) => i >= p.start && i <= p.end),
        p = reps[k];
      if (k !== lastRep && p) {
        const delta = dur[k] - avg;
        comment.textContent =
          '第 ' +
          (k + 1) +
          ' 次 · ' +
          (delta > 0.12 ? '用时偏长' : delta < -0.12 ? '用时偏短' : '节奏接近组内中位数') +
          '，幅度 ' +
          fmt(p.arc) +
          '°。' +
          (p.arc < median(reps.map((x) => x.arc)) * 0.8 ? '幅度低于本组典型值，请回看。' : '');
        lastRep = k;
      }
      if (patch && t.tMs !== stamp && frame()) {
        const dt = t.tMs - stamp,
          prev = route.at(-1);
        const point = dt > 0 && dt < 200 ? matchPatch(ctx, ...prev, patch) : null;
        if (!point) {
          patch = null;
          velocity = null;
          status.textContent = '跟踪已中断，请重新标定';
        } else {
          route.push(point);
          if (route.length > 50) route.shift();
          velocity = (1000 * scale * Math.hypot(point[0] - prev[0], point[1] - prev[1])) / dt;
          status.textContent = '标记点平面速度估算 ' + fmt(velocity) + ' m/s';
        }
        stamp = t.tMs;
      }
      const g = canvas.getContext('2d');
      g.save();
      g.setTransform(canvas.width / buffer.width, 0, 0, canvas.height / buffer.height, 0, 0);
      for (const line of [pts, route]) {
        if (!line.length) continue;
        g.strokeStyle = line === pts ? '#f9c780' : '#59eec0';
        g.lineWidth = 2;
        g.beginPath();
        line.forEach((point) => g.lineTo(...point));
        g.stroke();
        g.beginPath();
        g.arc(...line.at(-1), 5, 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
      if (rec?.state === 'recording') {
        oc.drawImage(canvas, 0, 0, out.width, out.height);
        const fs = Math.max(12, Math.round(out.width / 30));
        oc.font = 'bold ' + fs + 'px sans-serif';
        oc.fillStyle = '#10151dea';
        oc.fillRect(0, 0, out.width, fs * 3.4);
        oc.fillStyle = '#88ebce';
        oc.fillText(
          (t.source === 'demo' ? '示例 · ' : '') +
            r.name +
            '  ' +
            (k >= 0 ? '第 ' + (k + 1) + ' 次' : '准备'),
          fs,
          fs * 1.4,
        );
        oc.fillStyle = '#fff';
        oc.fillText(
          r.chart.series.map((s) => s.label + ' ' + Math.round(s.values[i]) + '°').join('   ') +
            (Number.isFinite(velocity) ? '  ' + fmt(velocity) + ' m/s' : ''),
          fs,
          fs * 2.8,
        );
        if (i >= t.frames.length - 2) rec.stop();
      }
    },
  };
}
