// Follow a contrasting patch around the hub. The reference never drifts.
export function follow(frame, seed, template) {
  const { data, width: w, height: h } = frame;
  const x0 = Math.round(seed.x),
    y0 = Math.round(seed.y);
  const ref = template || [];
  if (!template) {
    const radius = Math.max(9, Math.round(Math.min(w, h) * 0.137));
    if (x0 < radius || x0 >= w - radius || y0 < radius || y0 >= h - radius) return null;
    for (let j = -radius; j <= radius; j += 4)
      for (let i = -radius; i <= radius; i += 4) ref.push([i, j, data[4 * ((y0 + j) * w + x0 + i) + 1]]);
    for (let t = -radius; t <= radius; t++) {
      ref.push([0, t, data[4 * ((y0 + t) * w + x0) + 1]], [t, 0, data[4 * (y0 * w + x0 + t) + 1]]);
    }
    const values = ref.map((p) => p[2]);
    if (Math.max(...values) - Math.min(...values) < 38) return null;
    return { x: x0, y: y0, originX: x0, originY: y0, template: ref };
  }
  let min = Infinity,
    point = null;
  const search = (cx, cy, rx, ry, step) => {
    for (let y = cy - ry; y <= cy + ry; y += step)
      for (let x = cx - rx; x <= cx + rx; x += step) {
        if (x < -ref[0][0] || y < -ref[0][1] || x >= w + ref[0][0] || y >= h + ref[0][1]) continue;
        let loss = ref.length * (Math.abs(x - x0) * 0.48 + Math.abs(y - y0) * 0.16);
        if (Math.abs(x - seed.originX) > w * 0.16 || Math.abs(y - seed.originY) > h * 0.5) continue;
        for (const [dx, dy, g] of ref) {
          loss += Math.abs(data[4 * ((y + dy) * w + x + dx) + 1] - g);
          if (loss > min) break;
        }
        if (loss < min) {
          min = loss;
          point = { ...seed, x, y, template: ref };
        }
      }
  };
  // Search around the initial horizontal line as well as the last location.
  search(x0, y0, 8, 24, 2);
  if (min / ref.length > 24)
    search(seed.originX, seed.originY, Math.ceil((w * 0.12) / 4) * 4, Math.ceil((h * 0.43) / 4) * 4, 4);
  if (point) search(point.x, point.y, 2, 2, 1);
  return min / ref.length < 48 ? point : null;
}
export function squatCycles(samples, span) {
  const reps = [];
  let start = samples[0],
    bottom = start,
    down = false;
  for (const p of samples) {
    if (!down) {
      if (p.y <= start.y) start = p;
      if (p.y - start.y > span * 0.095) {
        down = true;
        bottom = p;
      }
    } else if (p.y > bottom.y) bottom = p;
    else if (p.y - start.y < span * 0.04) {
      if (p.t - start.t > 0.5) reps.push({ start: start.t, bottom: bottom.t, end: p.t });
      start = p;
      down = false;
    }
  }
  return reps;
}
export function reviewPlate(file) {
  const d = document.createElement('dialog');
  d.className = 'lens plate-review';
  d.innerHTML =
    '<header><b>杠铃片计次</b><button data-close aria-label="关闭">×</button></header><div class="lens-controls"><video playsinline muted></video><canvas></canvas><p role="status">加载中…</p><button data-go disabled>开始追踪</button><div data-sets></div></div>';
  document.body.append(d);
  d.showModal();
  const $ = (s) => d.querySelector(s),
    v = $('video'),
    c = $('canvas'),
    status = $('p'),
    go = $('[data-go]'),
    g = c.getContext('2d', { willReadFrequently: true });
  let lock,
    raf,
    id,
    timer,
    active = false;
  const src = URL.createObjectURL(file);
  function stop() {
    active = false;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    if (id != null) v.cancelVideoFrameCallback?.(id);
    v.pause();
  }
  function close() {
    window.removeEventListener('pagehide', close);
    stop();
    v.removeAttribute('src');
    URL.revokeObjectURL(src);
    d.close();
    d.remove();
  }
  window.addEventListener('pagehide', close);
  $('[data-close]').onclick = close;
  d.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  function draw() {
    g.drawImage(v, 0, 0, c.width, c.height);
    return g.getImageData(0, 0, c.width, c.height);
  }
  function mark() {
    g.strokeStyle = '#83ffd1';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(lock.x, lock.y, 12, 0, Math.PI * 2);
    g.stroke();
  }
  function fail(msg) {
    stop();
    status.textContent = msg;
    go.textContent = '重新选点';
    go.disabled = false;
    go.onclick = () => {
      close();
      reviewPlate(file);
    };
  }
  v.onerror = () => fail('无法打开视频');
  v.onloadeddata = () => {
    clearTimeout(timer);
    c.width = Math.round((320 * v.videoWidth) / Math.max(v.videoWidth, v.videoHeight));
    c.height = Math.round((320 * v.videoHeight) / Math.max(v.videoWidth, v.videoHeight));
    draw();
    status.textContent = '站立起始 · 轻点近侧杠铃片圆心';
  };
  timer=setTimeout(()=>fail('视频加载超时'),15000);
  v.src = src;
  c.onclick = (e) => {
    if (active || !v.videoWidth || v.currentTime > 0.1) return;
    const box = c.getBoundingClientRect();
    lock = follow(draw(), {
      x: ((e.clientX - box.left) * c.width) / box.width,
      y: ((e.clientY - box.top) * c.height) / box.height,
    });
    go.disabled = !lock;
    if (lock) mark();
    status.textContent = lock ? '已选定 · 点画面可调整' : '请选择清晰的圆心';
  };
  go.onclick = async () => {
    if (!lock) return;
    active = true;
    go.disabled = true;
    go.textContent = '追踪中…';
    const points = [{ t: 0, y: lock.y }];
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail('播放中断'), 7000);
      if (v.requestVideoFrameCallback) id = v.requestVideoFrameCallback((_, m) => tick(m.mediaTime));
      else raf = requestAnimationFrame(() => tick(v.currentTime));
    };
    function tick(t) {
      if (!active) return;
      if (t - points.at(-1).t < 0.045) return schedule();
      if (t - points.at(-1).t > 0.5) return fail('画面中断，请重新选择');
      lock = follow(draw(), lock, lock.template);
      if (!lock) return fail('跟踪丢失 · ' + t.toFixed(1) + ' 秒');
      points.push({ t, y: lock.y });
      mark();
      status.textContent = t.toFixed(1) + ' / ' + v.duration.toFixed(1) + ' 秒';
      schedule();
    }
    v.onended = () => {
      if (!active) return;
      stop();
      const reps = squatCycles(points, c.height);
      status.textContent = '完整下蹲 ' + reps.length + ' 次 · ' + points.length + ' 帧';
      go.textContent = '重新选点';
      go.disabled = false;
      go.onclick = () => {
        close();
        reviewPlate(file);
      };
      const sets = $('[data-sets]');
      reps.forEach((r, i) => {
        const b = document.createElement('button');
        b.textContent = i + 1 + ' · ' + r.bottom.toFixed(1) + ' s';
        b.onclick = () => {
          v.onseeked = draw;
          v.currentTime = r.bottom;
        };
        sets.append(b);
      });
    };
    try {
      v.playbackRate = 1.5;
      await v.play();
      if (active) schedule();
    } catch {
      fail('无法播放');
    }
  };
}
