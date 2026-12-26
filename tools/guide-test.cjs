const { chromium } = require('playwright'),
  assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const p = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e);
      console.error(e);
    });
    await p.addInitScript(() => {
      window.requests = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        window.requests++;
        throw Error('unexpected permission');
      };
    });
    const url = process.env.APP_URL || 'http://127.0.0.1:5186/';
    await p.goto(url + '#library');
    await p.waitForSelector('[data-analyze]');
    const list = await p.locator('[data-do]').evaluateAll((els) => els.map((el) => el.dataset.do));
    assert.equal(list.length, 36);
    const guided=await p.locator('[data-analyze]').evaluateAll(nodes=>nodes.map(n=>n.dataset.analyze));
    assert.equal(guided.filter(id=>id!=='airSquat').length,25);
    assert.ok(guided.includes('airSquat'));
    let guides = 0;
    for (const id of list) {
      const click = (s) => p.click(s);
      await click('[data-do=' + id + ']');
      await click('[data-start]');
      await click('[data-reset]');
      await click('[data-x]');
      if (await p.locator('[data-analyze=' + id + ']').count()) {
        await click('[data-analyze=' + id + ']');
        assert.equal(await p.evaluate(() => window.__app.test.result.type), id);
        const chart = p.locator('#test-chart svg.chart');
        await chart.press('End');
        assert.ok(await p.evaluate(()=>window.__app.test.idx === window.__app.test.frames.length-1),id);
        await chart.press('Home');
        assert.equal(await p.evaluate(()=>window.__app.test.idx),0);
        await chart.click();
        assert.ok(await p.evaluate(()=>window.__app.test.idx>0 && !window.__app.test.playing),id);
        await click('[data-tsrc=camera]');
        await p.waitForSelector('.lens');
        assert.ok(
          await p.evaluate(() => {
            const d = document.querySelector('.lens');
            return d.scrollWidth <= d.clientWidth + 1 && d.querySelector('canvas').width > 1;
          }),
          id,
        );
        await click('.lens [data-close]');
        assert.equal(await p.evaluate(() => window.requests), 0);
        guides++;
        await click('#brand');
        await p.goto(url + '#library');
        await p.waitForSelector('[data-analyze]');
      }
      console.log('PASS', id);
    }
    assert.equal(guides, 26);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
