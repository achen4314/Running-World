import { types, parts, expand } from '../core/gym.js';
import { catalog, localDay } from '../core/training.js';
const cap = 8 * 1024 * 1024;
function check(ok) {
  if (!ok) throw Error('文件格式、大小或训练数据不符');
}
async function bounded(stream) {
  const reader = stream.getReader(),
    chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      check(size <= cap);
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return new Blob(chunks).text();
}
// Read the central directory only, ignoring photos and other backup entries.
export async function backup(file) {
  check(file.size <= 512 * 1024 * 1024);
  const view = async (start, len) => new DataView(await file.slice(start, start + len).arrayBuffer());
  const tail = await view(Math.max(file.size - 65557, 0), 65557);
  let pos = tail.byteLength - 22;
  while (pos >= 0 && tail.getUint32(pos, true) !== 0x06054b50) pos--;
  check(pos >= 0);
  const length = tail.getUint32(pos + 12, true);
  check(length <= cap);
  const dir = await view(tail.getUint32(pos + 16, true), length);
  for (let i = 0; i < length;) {
    check(dir.getUint32(i, true) === 0x02014b50);
    const n = dir.getUint16(i + 28, true),
      name = new TextDecoder().decode(new Uint8Array(dir.buffer, i + 46, n));
    if (name === 'gymmane.json') {
      const offset = dir.getUint32(i + 42, true),
        size = dir.getUint32(i + 20, true),
        method = dir.getUint16(i + 10, true);
      check(size <= cap && dir.getUint32(i + 24, true) <= cap && (method === 0 || method === 8));
      const header = await view(offset, 30);
      check(header.getUint32(0, true) === 0x04034b50);
      const start = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
      const bytes = file.slice(start, start + size).stream();
      return bounded(method ? bytes.pipeThrough(new DecompressionStream('deflate-raw')) : bytes);
    }
    i += 46 + n + dir.getUint16(i + 30, true) + dir.getUint16(i + 32, true);
  }
  check(false);
}
function csv(text) {
  let rows = [],
    row = [],
    v = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        v += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(v);
      v = '';
      if (c === '\n') {
        rows.push(row);
        row = [];
      }
    } else if (c !== '\r') v += c;
  }
  check(!quoted);
  if (row.length || v) rows.push([...row, v]);
  const keys = rows.shift();
  check(['date', 'exercise', 'reps', 'weight_kg'].every((k) => keys.includes(k)));
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]])));
}
export function parseGym(text, moves = catalog) {
  const raw = text.replace(/^\uFEFF/, '').trim();
  const out = [],
    seen = new Map(),
    names = new Map(moves.map((m) => [m.name.toLowerCase(), m])),
    ids = new Map(moves.map((m) => [m.id, m]));
  function add(date, name, r, w, t, k, n, source = 'gm', key) {
    const day = String(date).slice(0, 10),
      at = Date.parse(day + 'T12:00:00');
    const reps = Number(r || 0),
      kg = w == null || w === '' ? null : Number(w),
      seconds = Number(t || 0);
    check(
      /^\d{4}-\d\d-\d\d$/.test(day) &&
        localDay(at) === day &&
        typeof name === 'string' &&
        name.trim() &&
        name.length <= 200 &&
        Number.isInteger(reps) &&
        reps >= 0 &&
        reps <= 99999 &&
        (kg === null || (kg >= 0 && kg <= 99999)) &&
        Number.isFinite(seconds) &&
        seconds >= 0 &&
        seconds <= 86400,
    );
    const setType = Object.hasOwn(types, k) ? k : 'normal';
    const move = ids.get('og-' + key)?.id || names.get(name.toLowerCase())?.id || source + ':' + name;
    const fingerprint = JSON.stringify([source, day, move, reps, kg, seconds, setType]);
    const index = seen.get(fingerprint) || 0;
    seen.set(fingerprint, index + 1);
    out.push({
      id: fingerprint + index,
      at,
      day,
      move,
      exerciseId: move,
      exerciseName: name,
      seconds: Math.round(seconds),
      setType,
      reps,
      kg,
      feel: '',
      note: String(n || '').slice(0, 300),
      source,
    });
  }
  if (raw.startsWith('{')) {
    const doc = JSON.parse(raw),
      data = doc.state || doc;
    if (Array.isArray(data.sessions)) {
      for (const s of data.sessions)
        for (const e of s.ex)
          for (const a of e.s) add(s.d, e.n, a.r, a.w, a.t, Object.keys(types)[a.k || 0], a.n);
    } else {
      check(Array.isArray(data.workouts) && (!data.unit || data.unit === 'kg'));
      for (const s of data.workouts)
        for (const e of s.entries)
          for (const a of e.sets)
            if (a.done === true)
              add(
                s.d,
                ids.get('og-' + e.id)?.name || e.name || e.id,
                a.r,
                a.w,
                a.sec,
                a.warmup ? 'warmup' : a.phase,
                a.note,
                'opengym',
                e.id,
              );
    }
  } else
    for (const a of csv(raw)) add(a.date, a.exercise, a.reps, a.weight_kg, a.duration_s, a.set_type, a.note);
  check(out.length <= 10000);
  return out;
}
export function gymImport(area, { data, write, go }) {
  const el = document.createElement('section');
  el.className = 'card panel';
  el.innerHTML = `<h3>导入力量训练</h3><label class="btn">本地文件 · CSV / ZIP / JSON<input type="file" accept=".csv,.zip,.json" hidden></label>
 <p>GymMane 备份或 openGym JSON</p><form class="rw-form"><label>openGym · 公斤制<input type="url" required placeholder="https://…/api/data"></label><button class="btn">只读获取</button></form><p role="status"></p><button class="btn primary" hidden>确认导入</button>`;
  area.append(el);
  const file = el.querySelector('input'),
    form = el.querySelector('form'),
    status = el.querySelector('p'),
    save = el.lastElementChild;
  let pending = [],
    seq = 0;
  async function preview(read) {
    const token = ++seq;
    save.hidden = true;
    status.textContent = '读取中…';
    try {
      const [text, groups] = await Promise.all([
        read(),
        Promise.all(
          Object.keys(parts).map(async (part) =>
            expand(part, await (await fetch(new URL('../data/' + part + '.json', import.meta.url))).json()),
          ),
        ),
      ]);
      if (seq !== token) return;
      const rows = parseGym(text, [...catalog, ...groups.flat()]),
        known = new Set(data.logs.map((x) => x.id));
      pending = rows.filter((x) => !known.has(x.id));
      status.textContent =
        '新增 ' +
        pending.length +
        ' 组 · 重复 ' +
        (rows.length - pending.length) +
        ' 组　' +
        pending
          .slice(0, 3)
          .map((x) => x.day + ' ' + x.exerciseName)
          .join(' / ');
      save.hidden = !pending.length;
    } catch {
      if (seq === token) status.textContent = '读取失败，请检查文件格式、接口访问权限及重量单位。';
    }
  }
  file.onchange = () => {
    const f = file.files[0];
    file.value = '';
    if (f) preview(() => (/\.zip$/i.test(f.name) ? backup(f) : bounded(f.stream())));
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    preview(async () => {
      const url = new URL(form.querySelector('input').value);
      check(url.protocol === 'https:' && url.pathname.endsWith('/api/data') && !url.search && !url.hash);
      const res = await fetch(url, {
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      });
      check(res.ok);
      return bounded(res.body);
    });
  };
  save.onclick = () => {
    try {
      write({ ...data, logs: [...pending, ...data.logs].sort((a, b) => b.at - a.at) });
      go('summary');
    } catch {
      status.textContent = '存储空间不足，未导入';
    }
  };
}
