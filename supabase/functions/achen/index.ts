const env = (key: string) => Deno.env.get(key) || '';
const origins = (env('APP_ORIGIN') || 'https://achen4314.github.io,capacitor://localhost,https://localhost')
  .split(',')
  .map((s) => s.trim());
const topics = [
  [/速度|杠铃|测速|vbt/i, 'barbell lifting speed velocity'],
  [/步频|节奏/, 'running cadence steps per minute'],
  [/计划|今天练|安排/, 'current workout schedule and training plan'],
  [/月报|本月|30\s*天|近一个月/, 'monthly training report last thirty days'],
  [/周报|一周|7\s*天|本周|跑量|里程|总结|训练量/, 'weekly workout summary training volume running distance'],
] as const;
// gte-small works in English. Translate supported concepts before matching.
const vectors = new Map<string, number[]>();
async function retrieve(body: any) {
  const q = body.question.trim();
  const query =
    topics
      .filter(([re]) => re.test(q))
      .map(([, t]) => t)
      .join(' ') || q.replace(/[^a-zA-Z0-9 ]/g, ' ').trim();
  if (query.length < 3)
    return { text: '云端检索 · 试试训练周报、月报、计划、杠铃速度或步频。', mode: 'help' };
  const model = new Supabase.ai.Session('gte-small');
  async function vector(s: string, cache = false) {
    if (vectors.has(s)) return vectors.get(s)!;
    const v = Array.from(await model.run(s, { mean_pool: true, normalize: true })) as number[];
    if (!v.length || !v.every(Number.isFinite)) throw Error();
    if (cache) vectors.set(s, v);
    return v;
  }
  let best = -1,
    topic = -1;
  const input = await vector(query);
  for (const [i, [, t]] of topics.entries()) {
    const score = (await vector(t, true)).reduce((sum, x, k) => sum + x * input[k], 0);
    if (score > best) {
      best = score;
      topic = i;
    }
  }
  const rows = Array.isArray(body.records) ? body.records : [];
  let result = '';
  if (best < 0.75) result = '可查询周报、月报、计划、步频或杠铃速度。';
  else if (topic === 0) {
    const row = [body.selected, ...rows].find((r) => Array.isArray(r?.speeds) && r.speeds.length);
    const speeds = row?.speeds.filter((n: number) => Number.isFinite(n) && n > 0) || [];
    result = speeds.length
      ? row.day +
        ' · ' +
        speeds.length +
        ' 次，均速 ' +
        (speeds.reduce((a: number, b: number) => a + b, 0) / speeds.length).toFixed(2) +
        ' m/s，最快 ' +
        Math.max(...speeds).toFixed(2) +
        ' m/s。'
      : '近期没有有效杠铃速度。';
  } else if (topic === 1) {
    const run = [body.selected, ...rows].find(
      (r) => r?.type === 'run' && Number.isFinite(r.cadence) && r.cadence > 0,
    );
    result = run ? run.day + ' · 步频 ' + run.cadence + ' 步/分。' : '近期没有有效步频。';
  } else if (topic === 2) {
    result = body.paused
      ? '计划已暂停。'
      : body.plan
        ? '周期从 ' +
          body.plan.start +
          ' 开始，每周 ' +
          body.plan.days +
          ' 天。' +
          (body.plan.minutes
            ? '每次 ' + body.plan.minutes + ' 分钟。'
            : '单项 ' + body.plan.seconds + ' 秒。')
        : '尚未设置周期计划。';
  } else {
    const p = topic === 3 ? body.month : body.week;
    result = p
      ? p.start +
        ' 至 ' +
        p.end +
        ' · 训练 ' +
        p.days +
        ' 天，记录 ' +
        p.sets +
        ' 组，计时 ' +
        p.minutes +
        ' 分钟，导入 ' +
        p.km +
        ' km。'
      : '还没有统计数据。';
  }
  return { mode: 'semantic', text: '云端语义检索 · ' + result };
}
Deno.serve(async (req) => {
  const origin = req.headers.get('origin') || '';
  // Native wx.request supplies a WeChat page Referer. Account authentication
  // below is mandatory for both clients. Only the coach is available natively.
  const wxAppId = env('WECHAT_APP_ID') || '';
  const native = !origin && /^wx[0-9a-f]{16}$/.test(wxAppId)
    && (req.headers.get('referer') || '').startsWith('https://servicewechat.com/' + wxAppId + '/');
  if (!native && (!origin || !origins.includes(origin))) return new Response(null, { status: 403 });
  const headers = {
    ...(!native && { 'Access-Control-Allow-Origin': origin }),
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
  const send = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return send({ error: '请求方式无效' }, 405);
  try {
    const auth = await fetch(env('SUPABASE_URL') + '/auth/v1/user', {
      headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: req.headers.get('Authorization') || '' },
    });
    if (!auth.ok) return send({ error: '请重新登录' }, 401);
    const text = await req.text();
    if (text.length > 16000) return send({ error: '请求过长' }, 413);
    const body = JSON.parse(text);
    if (native && body.action !== 'coach') return send({ error: '仅支持教练查询' }, 403);
    if (body.action === 'coach') {
      if (typeof body.question !== 'string' || !body.question.trim() || body.question.length > 500)
        return send({ error: '问题无效' }, 400);
      if (!env('AI_URL') || !env('AI_MODEL') || !env('AI_KEY')) return send(await retrieve(body));
      if (!env('AI_URL').startsWith('https://')) return send({ error: '模型地址无效' }, 503);
      const res = await fetch(env('AI_URL'), {
        method: 'POST',
        signal: AbortSignal.timeout(24000),
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + env('AI_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: env('AI_MODEL'),
          max_tokens: 650,
          messages: [
            {
              role: 'system',
              content:
                '你是运动记录解读助手。仅基于提供的用户数据用中文简短回答训练问题，区分估计和实测，不做医学诊断、处方或伤病预测。数据不足时说明。',
            },
            { role: 'user', content: text },
          ],
        }),
      });
      if (!res.ok) throw Error();
      const answer = (await res.json()).choices?.[0]?.message?.content;
      if (typeof answer !== 'string' || !answer.trim()) throw Error();
      return send({ mode: 'generative', text: answer });
    }
    const client = env('STRAVA_CLIENT_ID');
    if (!client || !env('STRAVA_CLIENT_SECRET')) return send({ error: '尚未配置 Strava' }, 503);
    if (body.action === 'client') return send({ client });
    if (body.action !== 'strava' || !body.code) return send({ error: '参数无效' }, 400);
    const token = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: client,
        client_secret: env('STRAVA_CLIENT_SECRET'),
        grant_type: 'authorization_code',
        code: body.code,
      }),
    });
    if (!token.ok) throw Error();
    const res = await fetch('https://www.strava.com/api/v3/athlete/activities?per_page=30', {
      headers: { Authorization: 'Bearer ' + (await token.json()).access_token },
    });
    if (!res.ok) throw Error();
    return send({
      activities: (await res.json()).map((a: any) => ({
        at: Date.parse(a.start_date),
        name: a.name,
        seconds: a.elapsed_time,
        km: a.distance / 1000,
        hr: a.average_heartrate || null,
      })),
    });
  } catch {
    return send({ error: '服务调用失败，请确认配置并稍后再试' }, 502);
  }
});
