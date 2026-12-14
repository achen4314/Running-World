const { chromium } = require('playwright'),
  assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e);
      console.error(e);
    });
    const url = process.env.APP_URL || 'http://127.0.0.1:5193/';
    await p.goto(url);
    const click = (s) => p.click(s);
    await p.waitForSelector('.orb');
    await p.waitForTimeout(500);
    await p.screenshot({ path: '/tmp/atlas31.png' });
    await click('.pass-shortcut');
    await p.waitForSelector('.athlete-pass');
    assert.equal(await p.innerText('.pass-head strong'), '—');
    await p.waitForTimeout(650);
    await p.screenshot({ path: '/tmp/profile31.png' });
    await click('[data-edit]');
    await p.fill('#profile [name=nickname]', '晨跑者');
    await click('#profile button');
    await p.evaluate(() => {
      const at = Date.now(),
        day = new Date(at).toLocaleDateString('sv-SE');
      localStorage.setItem(
        'achen.training',
        JSON.stringify({
          logs: [{ day, at, seconds: 600, move: 'march' }],
          favorites: [],
          activities: [0, 1, 3, 4, 6].map((n, i) => ({
            at: at - n * 86400000,
            km: [5, 3, 7, 4, 5][i],
            seconds: 1200,
            name: '测试',
          })),
        }),
      );
    });
    await p.reload();
    await p.waitForSelector('.athlete-pass');
    assert.equal(await p.innerText('.athlete-pass h2'), '晨跑者');
    assert.match(await p.innerText('[data-metric="0"]'), /24.0 km/);
    await click('[data-days="30"]');
    assert.equal(await p.getAttribute('.history-plot input', 'max'), '29');
    await click('[data-metric="1"]');
    assert.match(await p.innerText('.history-plot output'), /10 分钟/);
    await p.focus('.history-plot input');
    await p.keyboard.press('ArrowLeft');
    assert.match(await p.innerText('.history-plot output'), /0 分钟/);
    await click('[data-metric="2"]');
    await click('[data-days="7"]');
    await p.setInputFiles('#athlete input[type=file]', 'icon-192.png');
    await p.waitForSelector('.portrait img');
    await p.reload();
    await p.waitForSelector('.portrait img');
    await click('[data-clear]');
    assert.equal(await p.locator('.portrait img').count(), 0);
    await click('[data-axis=pushup]');
    await p.waitForSelector('#test-detail:visible');
    assert.equal(await p.evaluate(() => window.__app.test.active), 'pushup');
    await click('#tabbar [data-page=profile]');
    for (const width of [320, 375, 430, 768, 1280]) {
      await p.setViewportSize({ width, height: 880 });
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
        'width ' + width,
      );
    }
    await p.waitForTimeout(600);
    await p.screenshot({ path: '/tmp/profile31-wide.png' });
    await click('#theme');
    await p.waitForTimeout(300);
    await p.screenshot({ path: '/tmp/profile31-day.png' });
    await click('#brand');
    await p.waitForTimeout(600);
    await p.screenshot({ path: '/tmp/atlas31-wide.png' });
    assert.deepEqual(errors, []);
    console.log('PASS hero card, periods, metrics, photo, navigation, widths and theme');
  } finally {
    await browser.close();
  }
})();
