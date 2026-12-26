const { chromium } = require('playwright'),
  assert = require('node:assert/strict');
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const p = await b.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
      colorScheme: 'light',
    });
    const errors = [];
    p.on('pageerror', (e) => {
      console.error(e);
      errors.push(e);
    });
    await p.addInitScript(() => {
      window.requests = 0;
      navigator.mediaDevices.getUserMedia = () => {
        window.requests++;
        throw Error('Camera requested');
      };
    });
    await p.goto((process.env.APP_URL || 'http://127.0.0.1:5186/') + '#test', { timeout: 60000 });
    await p.waitForSelector('[data-test=situp]');
    const ids = await p.locator('[data-test]').evaluateAll((list) => list.map((x) => x.dataset.test));
    assert.equal(ids.filter(id=>id!=='airSquat').length, 25);
    assert.equal(ids.filter(id=>id==='airSquat').length, 1);
    assert.equal(new Set(ids).size, 26);
    function ink(canvas) {
      const c = canvas.getContext('2d'),
        pixels = c.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0,
        blue = 0,
        skin = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const x = pixels[i],
          y = pixels[i + 1],
          z = pixels[i + 2];
        if (x > 230 && y > 90 && y < 160 && z < 110) n++;
        if (z > 92 && z < 165 && x < 90 && y < 120) blue++;
        if (x > 235 && y >= 181 && y < 222 && z < 177) skin++;
      }
      return Math.min(n, blue, skin);
    }
    for (const id of ids) {
      await p.evaluate((id) => document.querySelector('[data-test=' + id + ']').click(), id);
      const canvas = p.locator('#test-canvas');
      await canvas.waitFor();
      for (const ms of [0, 430, 958]) {
        await p.evaluate((ms) => {
          const slider = document.querySelector('#test-scrub'),
            t = window.__app.test;
          slider.value = Math.round((ms * 1000) / t.durMs);
          slider.dispatchEvent(new Event('input'));
        }, ms);
        assert.ok((await canvas.evaluate(ink)) > 9, id + ' ' + ms);
        if (id === 'situp') await canvas.screenshot({ path: '/tmp/sit-' + ms + '.png' });
      }
      if (id === 'situp') {
        assert.ok(
          await p.evaluate(
            () => document.querySelector('#test-stage').getBoundingClientRect().top < innerHeight / 2,
          ),
        );
        await p.locator('#speed').selectOption('.5');
        await p.click('#test-play');
        await p.waitForTimeout(200);
        await p.click('#test-play');
        assert.ok(await p.evaluate(() => window.__app.test.tMs > 1000));
        await p.locator('#speed').selectOption('1');
      }
      await p.evaluate(() => document.querySelector('[data-tsrc=camera]').click());
      const demo = p.locator('.lens canvas[data-demo]');
      await demo.waitFor();
      assert.ok((await demo.evaluate(ink)) > 8, id + ' guide');
      if (id === 'situp') {
        await p.waitForTimeout(300);
        await p.screenshot({ path: '/tmp/guide-sit.png' });
      }
      await p.evaluate(() => {
        document.querySelector('.lens [data-close]').click();
        document.querySelector('#test-back').click();
      });
      console.log('PASS', id);
    }
    assert.equal(await p.evaluate(() => window.requests), 0);
    await p.evaluate(() => document.querySelector('#tabbar [data-page=run]').click());
    await p.waitForTimeout(600);
    assert.ok((await p.locator('#run-canvas').evaluate(ink)) > 8, 'run');
    await p.screenshot({ path: '/tmp/coach-run.png' });
    assert.deepEqual(errors, []);
    console.log('PASS run, playback, scrubbing and no camera permission before preview');
  } finally {
    await b.close();
  }
})();
