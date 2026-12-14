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
    const url = process.env.APP_URL || 'http://127.0.0.1:5186/';
    await p.goto(url + '#profile');
    await p.waitForSelector('#athlete .perf');
    p.setDefaultTimeout(45000);
    await p.evaluate(() => {
      const d = (i) => new Date(Date.now() - i * 86400000),
        days = (i) => d(i).toLocaleDateString('sv-SE');
      const logs = Array.from({ length: 88 }, (_, i) => ({
        at: +d((i * 5) % 26),
        day: days((i * 5) % 26),
        move: 'calf',
        setType: i % 2 ? 'normal' : 'drop',
        seconds: 20,
        reps: 8 + (i % 3),
        kg: 30 + (i % 5),
      }));
      const activities = [1, 3, 6, 10].map((i) => ({
        at: +d(i),
        km: 5,
        hr: 130 + i,
        seconds: 1400 + i * 15,
        name: 'test',
      }));
      localStorage.setItem('achen.training', JSON.stringify({ logs, activities, favorites: [] }));
    });
    await p.reload();
    await p.addStyleTag({ content: '.appbar,.tabbar,.sheet{visibility:hidden!important}' });
    const b = p.locator('#athlete .perf'),
      tab = async (t) => b.locator('.perf-nav button').getByText(t, { exact: true }).click();
    const shot = async (n) => {
      await p.waitForTimeout(600);
      await b.screenshot({ path: '/tmp/33-' + n + '.png' });
    };
    await b.locator('.buddy').click();
    await tab('日历');
    assert.equal(await b.locator('.perf-cal button').count(), 364);
    await shot('calendar');
    await tab('训练量');
    await shot('load');
    assert.equal(await b.locator('.perf-plot').count(), 4);
    await b.locator('input[type=range]').first().press('Home');
    await tab('活动');
    assert.equal(await b.locator('.perf-plot').count(), 2);
    for (const [t, count] of [
      ['恢复', 4],
      ['HYROX', 16],
    ]) {
      await tab(t);
      await b.locator('summary').click();
      for (let i = 0; i < count; i++)
        await b
          .locator('[type=number]')
          .nth(i)
          .fill(String(t === '恢复' ? [8, 58, 64, 75][i] : i % 2 ? 120 + i * 6 : 230 + i));
      await b.locator('form .primary').click();
      await p.reload();
      await p.addStyleTag({ content: '.appbar,.tabbar,.sheet{visibility:hidden!important}' });
      await tab(t);
      await b.locator('.perf-plot').first().waitFor();
      await shot(count);
      for (const width of [320, 390, 768, 1300]) {
        await p.setViewportSize({ width, height: 820 });
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          'overflow ' + width,
        );
      }
      await p.setViewportSize({ width: 390, height: 844 });
    }
    await p.evaluate(async () => {
      const { dashboard, velocityPanel } = await import('./js/ui/performance.js');
      const root = document.getElementById('athlete');
      root.innerHTML = '';
      const records = [40, 55, 70, 85].map((weight, j) => ({
        type: 'bench',
        weight,
        at: Date.now() - j * 86400000,
        label: '卧推',
        speeds: [0.98, 0.91, 0.83, 0.78].map((speed, i) => ({
          speed: speed - j * 0.1,
          distance: 0.48,
          seconds: 0.48 / (speed - j * 0.1),
          fps: 59.9,
          radiusPx: 30,
          diameterCm: 45,
        })),
      }));
      velocityPanel(
        root,
        records[0].speeds,
        records[0],
        async (rows) => {
          window.saved = rows[0];
        },
        () => {},
      );
      dashboard(root, { logs: [], activities: [] }, records, () => {});
    });
    const v = p.locator('#athlete .perf').first();
    await v.locator('button').getByText('对照').click();
    const form = v.locator('form');
    await form.locator('textarea').fill('0.99');
    await form.locator('button').click();
    assert.equal(await p.evaluate(() => window.saved), undefined);
    await form.locator('textarea').fill('.97 .92 .82 .81');
    await form.locator('button').click();
    assert.equal(await p.evaluate(() => window.saved.reference.values.length), 4);
    await p.waitForTimeout(650);
    await v.screenshot({ path: '/tmp/33-compare.png' });
    await tab('测速');
    await p.waitForTimeout(600);
    await b.last().screenshot({ path: '/tmp/33-lvp.png' });
    assert.equal(await b.last().locator('.perf-plot').count(), 6);
    assert.deepEqual(errors, []);
    console.log(
      'PASS calendar, volume, recovery and race persistence, responsive views, reference matching and LVP',
    );
  } finally {
    await browser.close();
  }
})();
