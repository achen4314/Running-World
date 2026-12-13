// Only public settings belong here. Provider secrets live in the Edge Function.
const settings = { url: '', key: '' };
const config = () => JSON.parse(localStorage.getItem('achen.connection') || 'null') || settings;
const session = () => JSON.parse(sessionStorage.getItem('achen.login') || 'null');
const store = (s) => sessionStorage.setItem('achen.login', JSON.stringify(s));
async function request(path, body, authenticated = true, headers = {}) {
  const { url, key } = config();
  if (!url || !key) throw Error('请先在「账号同步」连接自己的 Supabase 项目。');
  let s = session();
  if (authenticated) {
    if (!s) throw Error('请先在「账号同步」登录。');
    if (Date.now() / 1000 >= s.expires_at - 60) {
      s = await request('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token }, false);
      store(s);
    }
  }
  const res = await fetch(url + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      apikey: key,
      'Content-Type': 'application/json',
      ...(authenticated ? { Authorization: 'Bearer ' + s.access_token } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35000),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok)
    throw Error(
      payload?.msg ||
        payload?.message ||
        payload?.error_description ||
        payload?.error ||
        '服务请求失败，请检查项目配置或重新登录。',
    );
  return payload;
}
const edge = (body) => request('/functions/v1/achen', body);
export async function askAI(question, runs, logs) {
  const records = runs
    .slice(0, 12)
    .map(({ at, view, cadence, kli, score }) => ({ at, view, cadence, kli, score }));
  const training = logs.slice(0, 20).map(({ day, move, seconds, feel }) => ({ day, move, seconds, feel }));
  const out = await edge({ action: 'coach', question, records, training });
  return out.text;
}
function snapshot(records) {
  const prefs = {};
  for (const k of ['training', 'settings.v1', 'graph', 'profile', 'theme'])
    prefs[k] = JSON.parse(
      k === 'theme'
        ? JSON.stringify(localStorage.getItem('achen.theme'))
        : localStorage.getItem('achen.' + k) || 'null',
    );
  return { app: 'Achen Running', version: 3, prefs, records: records.map(({ result, ...r }) => r) };
}
export async function exchange() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || (!q.has('code') && !q.has('error'))) return false;
  const state = sessionStorage.getItem('achen.strava');
  if (!state || q.get('state') !== state) return false;
  sessionStorage.removeItem('achen.strava');
  history.replaceState(null, '', location.pathname + '#activity');
  if (q.has('error')) throw Error('已取消授权');
  const { activities } = await edge({ action: 'strava', code: q.get('code') });
  const d = JSON.parse(
    localStorage.getItem('achen.training') || '{"activities":[],"logs":[],"favorites":[]}',
  );
  for (const a of activities) if (!d.activities.some((x) => x.at === a.at)) d.activities.unshift(a);
  localStorage.setItem('achen.training', JSON.stringify(d));
  return true;
}
export function account(root, { records, restore, esc, toast }) {
  const s = session(),
    cfg = config();
  root.innerHTML = `<div class="columns"><section class="card panel"><h3>${s ? '已登录' : '个人账号'}</h3><p>${s ? esc(s.user.email) : cfg.url ? '已配置服务。注册后如收到确认邮件，请先完成验证。' : '当前使用本机模式。账号、跨设备同步、云端 AI 与 Strava 需要配置服务。'}</p>
 ${s ? '<button class="btn" data-logout>退出登录</button>' : `<form class="rw-form" data-auth><input type="email" name="email" autocomplete="email" required placeholder="电子邮箱"><input type="password" name="password" autocomplete="current-password" minlength="8" required placeholder="密码（至少 8 位）"><div class="flex"><button class="btn primary" value="login">登录</button><button class="btn" value="signup">注册</button></div></form>`}
 <details ${cfg.url ? '' : 'open'}><summary>服务配置</summary><p>仅使用自己的项目地址与公开密钥。更换项目会退出登录。</p><form class="rw-form" data-config><input type="url" name="url" required placeholder="https://项目编号.supabase.co"><input name="key" required placeholder="公开 publishable key"><button class="btn">保存连接</button></form></details></section>
 <section class="card panel"><h3>云端快照</h3><p>手动上传会替换账号内上一份快照。包含档案、训练、活动、笔记与分析关键点，不含原始视频。下载会合并缺少的分析记录，并替换本机训练和偏好。</p>
 <button class="btn sm" data-up ${s ? '' : 'disabled'}>上传快照</button> <button class="btn sm" data-down ${s ? '' : 'disabled'}>下载恢复</button>
 <h3>运动平台</h3><p>授权 Strava 读取最近 30 条可访问的活动摘要，每次导入单独授权。</p><button class="btn sm" data-strava ${s ? '' : 'disabled'}>从 Strava 导入</button></section></div><p role="status"></p>`;
  const $ = (sel) => root.querySelector(sel);
  const msg = $('[role=status]');
  function handler(sel, fn) {
    const el = $(sel);
    if (!el) return;
    el[el.tagName === 'FORM' ? 'onsubmit' : 'onclick'] = async (e) => {
      e.preventDefault();
      const target = e.submitter || el;
      target.disabled = true;
      msg.textContent = '处理中…';
      try {
        await fn(e);
        msg.textContent = '';
      } catch (err) {
        msg.textContent = err.message;
        toast(err.message, 4500);
      } finally {
        target.disabled = false;
      }
    };
  }
  const form = $('[data-config]');
  form.elements.url.value = cfg.url;
  form.elements.key.value = cfg.key;
  const redraw = () => account(root, { records, restore, esc, toast });
  handler('[data-config]', () => {
    const { url, key } = Object.fromEntries(new FormData(form));
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) || !key.startsWith('sb_publishable_'))
      throw Error('请填写 Supabase 项目地址及 sb_publishable_ 开头的公开密钥。');
    localStorage.setItem('achen.connection', JSON.stringify({ url: url.replace(/\/$/, ''), key }));
    store(null);
    redraw();
  });
  handler('[data-auth]', async (e) => {
    const signup = e.submitter?.value === 'signup';
    const response = await request(
      '/auth/v1/' + (signup ? 'signup' : 'token?grant_type=password'),
      Object.fromEntries(new FormData(e.target)),
      false,
    );
    if (response.access_token) store(response);
    else toast('请查收邮箱完成验证');
    redraw();
  });
  handler('[data-logout]', async () => {
    try {
      await request('/auth/v1/logout', {});
    } finally {
      store(null);
      redraw();
    }
  });
  handler('[data-up]', async () => {
    if (!confirm('将本机记录上传并覆盖该账号的云端快照？')) return;
    await request(
      '/rest/v1/achen_backups',
      { owner: s.user.id, payload: snapshot(records), updated_at: new Date().toISOString() },
      true,
      { Prefer: 'resolution=merge-duplicates' },
    );
    toast('快照已上传');
  });
  handler('[data-down]', async () => {
    const rows = await request('/rest/v1/achen_backups?select=payload,updated_at&limit=1');
    if (!rows.length) throw Error('暂无云端记录');
    if (
      confirm(
        '恢复 ' + new Date(rows[0].updated_at).toLocaleString() + ' 的快照？将覆盖本机训练、档案和笔记。',
      )
    )
      await restore(rows[0].payload);
  });
  handler('[data-strava]', async () => {
    const { client } = await edge({ action: 'client' });
    const state = crypto.randomUUID();
    sessionStorage.setItem('achen.strava', state);
    location.assign(
      'https://www.strava.com/oauth/authorize?' +
        new URLSearchParams({
          client_id: client,
          redirect_uri: location.origin + location.pathname,
          response_type: 'code',
          scope: 'activity:read',
          state,
        }),
    );
  });
}
