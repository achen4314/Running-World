const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { transformSync } = require('esbuild');
const source = readFileSync('supabase/functions/achen/index.ts', 'utf8');
const script = transformSync(source, { loader: 'ts' }).code;
test('native coach requires the configured WeChat app, a signed-in user and a read-only action', async () => {
  const id = 'wx' + 'a'.repeat(16);
  let handle;
  const Deno = {
    env: { get: (k) => (k === 'WECHAT_APP_ID' ? id : '') },
    serve: (f) => {
      handle = f;
    },
  };
  const fetch = async (_, init) => ({ ok: init.headers.Authorization === 'test-session' });
  vm.runInNewContext(script, { Deno, fetch, Response });
  const referer = 'https://servicewechat.com/' + id + '/devtools/page-frame.html';
  const run = (headers, action = 'coach') =>
    handle(
      new Request('https://test.invalid/', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, question: '你好' }),
      }),
    );
  assert.equal((await run({ referer })).status, 401);
  const authenticated = { referer, Authorization: 'test-session' };
  assert.equal((await run(authenticated)).status, 200);
  assert.equal((await run(authenticated, 'strava')).status, 403);
  assert.equal((await run({ ...authenticated, referer: 'https://test.invalid/' })).status, 403);
  assert.equal((await run({ ...authenticated, origin: 'https://test.invalid' })).status, 403);
  const web = await run({ origin: 'https://achen4314.github.io', Authorization: 'test-session' });
  assert.equal(web.headers.get('access-control-allow-origin'), 'https://achen4314.github.io');
  assert.equal(web.status, 200);
});
