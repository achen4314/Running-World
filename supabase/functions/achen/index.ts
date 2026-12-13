const env = (key: string) => Deno.env.get(key) || '';
const headers = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN'),
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const send = (data: unknown, status = 200) => Response.json(data, { status, headers });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST' || !env('APP_ORIGIN') || req.headers.get('origin') !== env('APP_ORIGIN'))
    return send({ error: '服务来源未配置' }, 403);
  try {
    const auth = await fetch(env('SUPABASE_URL') + '/auth/v1/user', {
      headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: req.headers.get('Authorization') || '' },
    });
    if (!auth.ok) return send({ error: '请重新登录' }, 401);
    const text = await req.text();
    if (text.length > 16000) return send({ error: '请求过长' }, 413);
    const body = JSON.parse(text);
    if (body.action === 'coach') {
      if (!env('AI_URL') || !env('AI_MODEL') || !env('AI_KEY'))
        return send({ error: '尚未配置 AI 服务' }, 503);
      const res = await fetch(env('AI_URL'), {
        method: 'POST',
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
      return send({ text: (await res.json()).choices[0].message.content });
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
