const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const url = process.env.APP_URL || 'http://127.0.0.1:5186/';
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      colorScheme: 'light',
      acceptDownloads: true,
    });
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(e);
      console.error(e);
    });
    page.on('dialog', (d) => d.accept());
    page.setDefaultTimeout(6000);
    const click = (s) => page.locator(s).first().click();
    const text = (s) => page.locator(s).first().innerText();
    const data = () => page.evaluate(() => JSON.parse(localStorage.getItem('achen.training')));
    const home = async () => {
      await click('#brand');
      await page.waitForSelector('.crew-bar');
    };
    const orb = async (id) => {
      await page.locator('.orb[data-to=' + id + ']').evaluate((el) => el.click());
    };
    const question = async (q) => {
      await page.fill('input[aria-label=训练问题]', q);
      await click('.filters button');
    };
    await page.goto(url, { timeout: 60000 });
    await page.waitForSelector('.orb.core .pixel-art');
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('.orb.crew:visible').count(), 9);
    await page.screenshot({ path: '/tmp/rw4-atlas.png' });
    await click('#rw-skin');
    assert.equal(await page.locator('.orb.crew').count(), 1);
    await click('#rw-skin');
    await click('#find');
    await page.fill('.lookup input', 'P03');
    await page.press('.lookup input', 'Enter');
    await page.waitForSelector('.lab-results');
    await click('.lab-done');
    await home();
    await click('#rw-guide');
    await click('[data-goal=strength]');
    await page.check('input[name=make]');
    await click('dialog .primary');
    await page.waitForSelector('#test-detail:not([hidden])');
    assert.equal((await data()).plan.title, '基础力量');
    assert.equal(await page.locator('#test-result .rw-flow').count(), 0);
    await home();
    await click('#rw-view');
    assert.equal(await page.locator('.orb.goal:visible').count(), 1);
    await click('#rw-view');
    await orb('plan');
    await page.waitForSelector('.rw-days');
    assert.equal(await page.locator('[data-slot]').count(), 28);
    await click('.slot-info button');
    assert.equal((await data()).plan.order[0], 1);
    console.log('PASS graph, guide, plan, swap, demo separation');
    await click('#studio [data-page-link=coach]');
    await question('打开徒手深蹲');
    await click('.conversation button:text("查看动作")');
    assert.equal(await page.locator('.grid-moves [data-do]').count(), 1);
    await page.waitForSelector('[data-do=airSquat]');
    await click('#studio [data-page-link=coach]');
    await question('记录深蹲 80kg 5次 3组');
    assert.equal((await data()).logs.length, 0);
    await click('.conversation button:text("确认记录")');
    assert.equal((await data()).logs.length, 3);
    await click('.conversation button:text("撤销")');
    assert.equal((await data()).logs.length, 0);
    await question('生成四周计划');
    await click('.conversation button:text("应用计划")');
    const full = (await data()).plan;
    await question('今天只有 10 分钟');
    assert.equal((await data()).dayPlan, null);
    await click('.conversation button:text("仅调整今天")');
    assert.deepEqual((await data()).plan, full);
    assert.equal((await data()).dayPlan.minutes, 10);
    await page.locator('.conversation button:text("查看训练")').last().click();
    await page.waitForSelector('[data-revert-day]');
    assert.match(await text('.studio-body'), /10 分钟/);
    assert.equal(await page.locator('[data-do]').count(), full.ids.length + 2);
    await click('[data-do=airSquat]');
    await page.waitForSelector('dialog.session');
    await click('dialog [data-x]');
    await click('#studio [data-page-link=coach]');
    await page.locator('.conversation button:text("撤销")').last().click();
    await click('.conversation button:text("撤销")');
    assert.equal((await data()).plan.order[0], 1);
    await page.check('[data-cloud]');
    await question('训练周报');
    await page.waitForSelector('.conversation p:text("本地解读")');
    assert.equal(await page.isChecked('[data-cloud]'), false);
    await page.evaluate(() => {
      localStorage.setItem('achen.connection', JSON.stringify({ url: location.origin, key: 'fixture-only' }));
      sessionStorage.setItem(
        'achen.login',
        JSON.stringify({ access_token: 'fixture-only', expires_at: Date.now() / 1000 + 300 }),
      );
    });
    let cloudRequest;
    await page.route('**/functions/v1/achen', (route) => {
      cloudRequest = route.request().postDataJSON();
      route.fulfill({ json: { text: '模拟回复' } });
    });
    await page.check('[data-cloud]');
    await question('步频如何');
    await page.waitForSelector('.conversation p:text("模拟回复")');
    assert.equal(cloudRequest.question, '步频如何');
    assert.ok(cloudRequest.history.length > 0);
    assert.doesNotMatch(JSON.stringify(cloudRequest), /frames|access_token/);
    await page.evaluate(() => {
      localStorage.removeItem('achen.connection');
      sessionStorage.removeItem('achen.login');
    });
    await click('[data-clean]');
    assert.equal(await page.locator('.conversation section').count(), 0);
    await home();
    await click('.open-lab');
    await click('[data-chart=P03]');
    await click('.lab-actions button:text("问教练")');
    await page.waitForSelector('.conversation button:text("返回图表")');
    await click('.conversation button:text("返回图表")');
    await click('.lab-done');
    await click('[data-unit=kg]');
    assert.equal(await page.getAttribute('[data-unit=kg]', 'aria-pressed'), 'true');
    await click('[data-review]');
    await page.waitForSelector('.conversation b:text("训练月报")');
    console.log('PASS assistant, preview, undo, offline fallback, chart context and growth');
    await click('#studio [data-page-link=activity]');
    const tcx =
      '<TrainingCenterDatabase><Track>' +
      [0, 1, 2]
        .map(
          (i) =>
            '<Trackpoint><Time>2026-12-14T00:00:0' +
            i +
            'Z</Time><DistanceMeters>' +
            i * 3 +
            '</DistanceMeters><HeartRateBpm><Value>' +
            (102 + i) +
            '</Value></HeartRateBpm></Trackpoint>',
        )
        .join('') +
      '</Track></TrainingCenterDatabase>';
    for (let i = 0; i < 2; i++) {
      const input = await page.locator('input[accept=".fit,.gpx,.tcx"]').elementHandle();
      await input.setInputFiles({ name: 'run.tcx', mimeType: 'application/xml', buffer: Buffer.from(tcx) });
      await page.waitForFunction((el) => !el.isConnected, input);
    }
    assert.equal((await data()).activities.length, 1);
    const rows = await page.evaluate(() => JSON.parse(localStorage.getItem('achen.lab.v1')));
    assert.equal(rows.length, 2);
    await home();
    await orb('me');
    const dl = page.waitForEvent('download');
    await click('#btn-export-all');
    const file = await (await dl).path();
    const backup = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
    assert.equal(backup.prefs['lab.v1'].length, 2);
    await page.evaluate(() => localStorage.removeItem('achen.lab.v1'));
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.setInputFiles('#restore', file)]);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('achen.lab.v1'))?.length === 2);
    await page.waitForLoadState('load');
    console.log('PASS activity with channels, dedup, unified backup and restore');
    await page.evaluate(async () => {
      const { TEST_DEMOS } = await import('./js/core/demoTest.js');
      const { put, pack } = await import('./js/io/archive.js');
      const { normalizeFrames } = await import('./js/core/landmarks.js');
      const { analyzeTest } = await import('./js/core/tests.js');
      const frames = normalizeFrames(TEST_DEMOS.deadlift({}));
      const result = analyzeTest(frames, { type: 'deadlift', view: 'sagittal', heightCm: 172 });
      if (result.valid === false) throw Error('invalid fixture');
      await put([
        {
          id: 'fixture',
          label: result.name,
          source: 'fixture',
          kind: 'test',
          type: 'deadlift',
          view: 'sagittal',
          at: Date.now(),
          frames: pack(frames),
          result,
          score: result.score,
          speeds: [{ speed: 0.45, distance: 0.45, seconds: 1 }],
        },
      ]);
    });
    await page.goto(url.split('?')[0] + '#me', { timeout: 60000 });
    await page.reload();
    await click('[data-load=fixture]');
    const p = page;
    await p.fill('#test-result [name=kg]', '60');
    await click('#test-result .rw-flow .primary');
    await p.waitForSelector('[data-next]');
    const log = await p.evaluate(() => JSON.parse(localStorage.getItem('achen.training')).logs[0]);
    assert.equal(log.kg, 60);
    assert.equal(log.reps, 1);
    assert.ok(log.testId && log.sessionId && log.velocity.avg > 0);
    await click('#test-result [data-rest]');
    await click('[data-next]');
    await page.waitForSelector('.lens');
    await page.keyboard.press('Escape');

    await click('#test-result [data-finish]');
    await click('[data-origin]');
    assert.equal(await page.locator('#test-result [name=kg]').count(), 0);
    console.log('PASS test fixture to set, rest, next camera, re-open without duplication');
    await page.goto(url, { timeout: 60000 });
    await page.waitForSelector('.orb.crew');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await page.reload();
    await page.waitForSelector('.orb.crew');
    await orb('coach');
    await question('训练周报');
    assert.match(await text('.conversation'), /训练周报/);
    await page.context().setOffline(false);
    await home();
    for (const [width, height] of [
      [320, 640],
      [375, 812],
      [768, 1024],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await page.reload();
      await page.waitForSelector('.orb.crew');
      await page.waitForTimeout(1400);
      const collisions = await page.evaluate(() => {
        const labels = [...document.querySelectorAll('.orb:not([hidden]) span')].map((el) => [
          el.textContent,
          el.getBoundingClientRect(),
        ]);
        return labels.flatMap(([a, x], i) =>
          labels
            .slice(i + 1)
            .filter(
              ([b, y]) =>
                Math.min(x.right, y.right) - Math.max(x.left, y.left) > 3 &&
                Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 3,
            )
            .map(([b]) => a + '-' + b),
        );
      });
      assert.deepEqual(collisions, [], String(width));
      await page.screenshot({ path: '/tmp/rw4-' + width + '.png' });
    }
    assert.deepEqual(errors, []);
    console.log('PASS offline assistant and responsive graph');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
