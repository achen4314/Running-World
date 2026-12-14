// Optional WeChat DevTools simulator walk-through. Use a clean preview profile.
// Run from the repository root with miniprogram-automator installed on NODE_PATH.
// node tools/wechat/devtools.cjs <local-automation-port> <screenshot-directory>
const auto = require('miniprogram-automator'),
  assert = require('node:assert/strict'),
  fs = require('fs');
const base = require('../../js/core/atlas-map.js').base;
const routes = [
  'run',
  'capture',
  'capture',
  'run',
  'capture',
  'run',
  ...Array(9).fill('motion'),
  'report',
  'compare',
  4,
  'me',
  2,
  4,
  'cloud',
  0,
  1,
  2,
  4,
  3,
  'coach',
  'activity',
  'cloud',
];
const delay = (n) => new Promise((r) => setTimeout(r, n));
const out =
  require('node:path').resolve(process.argv[3] || require('node:os').tmpdir() + '/running-world-preview') +
  '/';
fs.mkdirSync(out, { recursive: true });
(async () => {
  const mp = await auto.connect({ wsEndpoint: 'ws://127.0.0.1:' + (process.argv[2] || 9430) });
  let errors = [];
  try {
    mp.on('exception', (e) => {
      errors.push(e.message);
      console.log('EX', e.message?.slice(0, 270));
    });
    mp.on('console', (e) => {
      if (e.type === 'error') {
        errors.push(String(e.args[0]));
        console.log('ERR', String(e.args[0]).slice(0, 200));
      }
    });
    await mp.reLaunch('/pages/first/index');
    await delay(800);
    const p = await mp.currentPage(),
      d = (k) => p.data(k),
      shot = async (n) => {
        await delay(240);
        await mp.screenshot({ path: out + n + '.png' });
      },
      tap = async (sel, i = 0) => {
        const e = (await p.$$(sel))[i];
        assert.ok(e, sel + ' ' + i);
        await e.tap();
        await delay(135);
      };
    const home = () => tap('.tab');
    assert.equal(await d('tab'), 'atlas');
    assert.equal(await d('mode'), 'home', 'Use an empty development profile for the walkthrough');
    assert.equal(await d('total'), 0, 'Use an empty development profile for the walkthrough');
    assert.equal((await d('reports')).length, 0);
    console.log('atlas', (await d('nodes')).length, (await p.$$('.tab')).length);
    await shot('home');
    if ((await d('mode')) !== 'full') await tap('.atlasbar .tiny', 3);
    try {
      let nodes = await d('nodes');
      for (let i = 0; i < base.length; i++) {
        const id = base[i][0],
          idx = nodes.findIndex((n) => n.id === id);
        await tap('.point', idx);
        const tab = await d('tab');
        console.log('click', id, tab, await d('title'));
        assert.equal(tab, routes[i], id);
        if (['trend', 'summary'].includes(id)) assert.equal(await d('profileTarget'), id);
        if (['camera', 'tips', 'video'].includes(id)) assert.equal(await d('destination'), id);
        if (
          [
            'trend',
            'summary',
            'tips',
            'run',
            'camera',
            'test',
            'strength',
            'report',
            'me',
            'coach',
            'profile',
            'plan',
            'train',
            'activity',
            'library',
            'learn',
            'cloud',
            'compare',
            'demo',
          ].includes(id)
        )
          await shot(id);
        await home();
        assert.equal(await d('tab'), 'atlas');
      }
    } finally {
      if ((await d('tab')) !== 'atlas') await home();
      if ((await d('mode')) === 'full') await tap('.atlasbar .tiny', 3);
    }
    for (let i = 1; i < 7; i++) {
      await tap('.tab', i);
      assert.equal(await d('navId'), ['home', 'run', 'test', 'train', 'report', 'me', 'profile'][i]);
      await home();
    }
    for (let i = 0; i < 4; i++) {
      await tap('.quick', i);
      assert.equal(await d('tab'), [0, 'capture', 1, 'lab'][i]);
      if (i === 3) await shot('lab');
      await home();
    }
    await tap('.quick', 1);
    await tap('.actions .game', 1);
    assert.equal(await d('destination'), 'plate');
    await shot('plate');
    await home();
    await tap('.zoom button', 2);
    assert.equal(await d('percent'), 115);
    await tap('.percent');
    assert.equal(await d('percent'), 100);
    await tap('.plus');
    assert.equal(await d('editing'), true);
    await tap('.shade');
    await tap('.tool.search');
    assert.equal(await d('showSearch'), true);
    await tap('.shade');
    await tap('.atlasbar .tiny');
    assert.equal(await d('guide'), true);
    await tap('.shade');
    await shot('home');
    console.log(
      'PASS 30 graph nodes, 7 tabs, 4 quick buttons, zoom, add, search, guide. errors',
      errors.length,
    );
    assert.equal(errors.length, 0);
  } finally {
    mp.disconnect();
  }
})().catch((e) => {
  console.error(e.message.slice(0, 300), e.stack.split('\n').slice(1, 4));
  process.exitCode = 1;
});
