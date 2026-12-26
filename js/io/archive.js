import {validateClipTiming} from '../core/clip.js';
// Each session has its own key so edits in one tab cannot overwrite other sessions.
let db;
function transaction(edit) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sessions', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || Error('写入中断'));
    edit(tx.objectStore('sessions'));
  });
}
export const put = rows => transaction(store => rows.forEach(row => store.put(row)));
export const remove = id => transaction(store => id ? store.delete(id) : store.clear());
export async function openArchive(key) {
  db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('achen-running', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const old = localStorage.getItem(key);
  if (old) {
    await put(JSON.parse(old));
    localStorage.removeItem(key);
  }
  return new Promise((resolve, reject) => {
    const req = db.transaction('sessions').objectStore('sessions').getAll();
    req.onsuccess = () => resolve(req.result.sort((a,b) => b.at-a.at));
    req.onerror = () => reject(req.error);
  });
}
export function pack(frames) {
  return frames.map(({t,lm}) => ({t, lm:lm.map(p => [p.x,p.y,p.z,p.v])}));
}
export function validateBackup(data, tests) {
  if (data.app !== 'Achen Running' || !Array.isArray(data.records)) throw Error('请选择 Achen Running 备份');
  const ids = new Set();
  for (const r of data.records) {
    if (typeof r.id !== 'string' || !/^[\w-]{1,80}$/.test(r.id) || ids.has(r.id)
      || !Number.isFinite(r.at) || !Number.isFinite(new Date(r.at).getTime())
      || !['frontal','sagittal','oblique'].includes(r.view)
      || (r.kind && r.kind !== 'run' && !(r.kind === 'test' && tests.some(t=>t.id===r.type)))
      || !Array.isArray(r.frames) || r.frames.length < 15
      || !r.frames.every(f => Number.isFinite(f.t) && Array.isArray(f.lm) && f.lm.length===33 &&
        f.lm.every(p=>Array.isArray(p) && [2,4].includes(p.length) && p.every(v=>v===null||Number.isFinite(v))))) throw Error('备份记录损坏，未导入');
    validateClipTiming(r.frames,r.capture);
    ids.add(r.id);
  }
  return data.records;
}
