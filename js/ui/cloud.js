import { prefsKeys } from '../core/journey.js';
// Only public settings belong here. Provider secrets live in the Edge Function.
const settings = {
  url: 'https://cqxugoxojxxbovgzbons.supabase.co',
  key: 'sb_publishable_EtvFUeFhsGfudBDHoYwi9w_dXTvoraX',
};
export const builtin=settings;
const config = () => JSON.parse(localStorage.getItem('achen.connection') || 'null') || settings;
const suffix = '@accounts.running-world.invalid';
export function accountId(input) {
  const name = input.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(name)) throw Error('用户名需为 3 至 24 位英文字母、数字或下划线');
  return name + suffix;
}
const session = () => {
  const saved = JSON.parse(sessionStorage.getItem('achen.login') || 'null');
  return saved?.project && saved.project !== config().url ? null : saved;
};
const store = (s) =>
  sessionStorage.setItem('achen.login', JSON.stringify(s ? { ...s, project: config().url } : null));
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
  if (!res.ok && payload?.error_code === 'invalid_credentials') throw Error('用户名或密码不正确');
  if (!res.ok && ['user_already_exists', 'email_exists'].includes(payload?.error_code))
    throw Error('此用户名已注册，请登录或更换用户名');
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
export async function askAI(question, summary) {
  const payload = { action: 'coach', question, ...summary };
  if (JSON.stringify(payload).length > 15900) throw Error('摘要过长，请清空问答后重试');
  const out = await edge(payload);
  if (typeof out?.text !== 'string' || !out.text.trim()) throw Error('未收到解读');
  return out.text;
}
export function snapshot(records) {
  const prefs = {};
  for (const k of prefsKeys)
    prefs[k] = JSON.parse(
      ['theme', 'motion', 'partner', 'speak'].includes(k)
        ? JSON.stringify(localStorage.getItem('achen.' + k))
        : localStorage.getItem('achen.' + k) || 'null',
    );
  return { app: 'Achen Running', version: 4, prefs, records: records.map(({ result, ...r }) => r) };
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
    cfg = config(),
    builtIn = cfg.url === settings.url;
  root.innerHTML = `<div class="columns"><section class="card panel"><h3>${s ? '已登录' : '个人账号'}</h3><p>${s ? esc(builtIn ? s.user.email.replace(suffix, '') : s.user.email) : builtIn ? '用户名为 3 至 24 位字母、数字或下划线，不区分大小写。请保管好密码，暂不支持邮箱找回。' : cfg.url ? '自定义邮箱服务' : '当前使用本机模式。账号、跨设备同步、云端 AI 与 Strava 需要配置服务。'}</p>
 ${s ? '<button class="btn" data-logout>退出登录</button>' : `<form class="rw-form" data-auth>${builtIn ? '<input name="username" required autocomplete="username" autocapitalize="none" spellcheck="false" pattern="[a-zA-Z0-9_]{3,24}" placeholder="用户名" aria-label="用户名">' : '<input type="email" name="email" autocomplete="email" required placeholder="电子邮箱">'}<input type="password" name="password" autocomplete="current-password" minlength="8" required placeholder="密码（至少 8 位）"><div class="flex"><button class="btn primary" value="login">登录</button><button class="btn" value="signup">注册</button></div></form>`}
 <details ${cfg.url ? '' : 'open'}><summary>高级设置 · 自定义服务</summary><p>仅使用自己的项目地址与公开密钥。更换项目会退出登录。</p><form class="rw-form" data-config><input type="url" name="url" required placeholder="https://项目编号.supabase.co"><input name="key" required placeholder="公开 publishable key"><button class="btn">保存连接</button></form>${builtIn ? '' : '<button class="btn" data-default>恢复默认服务</button>'}</details></section>
 <section class="card panel"><h3>云端快照</h3><p>手动上传会替换账号内上一份快照。包含档案、训练、活动、实验室、笔记与分析关键点，不含原始视频。下载会合并缺少的分析记录，并替换本机训练和偏好。</p>
 <button class="btn sm" data-up ${s ? '' : 'disabled'}>上传快照</button> <button class="btn sm" data-down ${s ? '' : 'disabled'}>下载恢复</button>
 <h3>运动平台</h3><p>授权 Strava 读取最近 30 条可访问的活动摘要，每次导入单独授权。</p><button class="btn sm" data-strava ${s ? '' : 'disabled'}>从 Strava 导入</button></section></div><p role="status"></p>`;
  const $ = (sel) => root.querySelector(sel);
  const msg = $('[role=status]');
  let pending = false;
  function handler(sel, fn) {
    const el = $(sel);
    if (!el) return;
    el[el.tagName === 'FORM' ? 'onsubmit' : 'onclick'] = async (e) => {
      e.preventDefault();
      if (pending) return;
      pending = true;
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
        pending = false;
        target.disabled = false;
      }
    };
  }
  const form = $('[data-config]');
  form.elements.url.value = cfg.url;
  form.elements.key.value = cfg.key;
  const redraw = () => account(root, { records, restore, esc, toast });
  handler('[data-default]', () => {
    localStorage.removeItem('achen.connection');
    store(null);
    redraw();
  });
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
    const values = Object.fromEntries(new FormData(e.target));
    const response = await request(
      '/auth/v1/' + (signup ? 'signup' : 'token?grant_type=password'),
      builtIn ? { email: accountId(values.username), password: values.password } : values,
      false,
    );
    if (response.access_token) {
      store(response);
      toast(signup ? '注册成功，已登录' : '登录成功');
    } else toast('请查收邮箱完成验证');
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
    if (!confirm('将训练、动作关键点、图表数据、档案与偏好上传并覆盖云端快照？')) return;
    const uploaded = await request(
      '/rest/v1/achen_backups?on_conflict=owner&select=owner,updated_at',
      { owner: s.user.id, payload: snapshot(records), updated_at: new Date().toISOString() },
      true,
      { Prefer: 'resolution=merge-duplicates,return=representation' },
    );
    if (uploaded?.[0]?.owner !== s.user.id) throw Error('上传未确认，请重试');
    toast('快照已上传');
  });
  handler('[data-down]', async () => {
    const rows = await request('/rest/v1/achen_backups?select=payload,updated_at&limit=1');
    if (!rows.length) throw Error('暂无云端记录');
    if (
      confirm(
        '恢复 ' +
          new Date(rows[0].updated_at).toLocaleString() +
          ' 的快照？将合并测试，覆盖快照中包含的训练、图表、档案和笔记。',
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
