const { chromium } = require('playwright'),
  assert = require('node:assert/strict');
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e);
      console.log(e);
    });
    p.setDefaultTimeout(12000);
    p.setDefaultNavigationTimeout(60000);
    const base = process.env.APP_URL || 'http://127.0.0.1:5186/';
    await p.goto(base + '#profile');
    await p.waitForSelector('.week-peek');
    await p.evaluate(async () => {
      const { xmlActivity } = await import('./js/core/activity.js');
      const { localDay } = await import('./js/core/training.js');
      const stamp = (i) => new Date(Date.now() - 86400000 * i).getTime(),
        day = (i) => localDay(stamp(i));
      const points = Array.from(
        { length: 9 },
        (_, i) =>
          '<Trackpoint><Time>' +
          new Date(stamp(1) + 300000 * i + 1000 * i * i).toISOString() +
          '</Time><DistanceMeters>' +
          1000 * i +
          '</DistanceMeters><HeartRateBpm><Value>' +
          (130 + i) +
          '</Value></HeartRateBpm></Trackpoint>',
      ).join('');
      const activities = [
        xmlActivity('<TrainingCenterDatabase>' + points + '</TrainingCenterDatabase>', '晨跑.tcx'),
      ];
      const days = Array.from({ length: 55 }, (_, i) => i);
      const entries = (fn) => Object.fromEntries(days.map((i) => [day(i), fn(i)]));
      const logs = days.map((i) => ({
        day: day(i),
        move: 'bench',
        exerciseName: '卧推',
        at: stamp(i),
        reps: 8,
        kg: 70 - i * 0.5,
        seconds: 45,
        setType: 'normal',
      }));
      localStorage.setItem(
        'achen.training',
        JSON.stringify({
          logs,
          activities,
          favorites: [],
          wellness: entries((i) => [7 + (i % 3), 56 + (i % 4), 45 + (i % 8), 72 + i * 0.05, 9, 18]),
          effort: entries((i) => (i % 4 ? [30 + (i % 10), 3 + (i % 7)] : [0, 0])),
          feelings: entries((i) => [3, 4, 5, 2, (i % 5) + 1]),
          races: entries((i) => Array.from({ length: 16 }, (_, k) => (k % 2 ? 80 + i + k : 230 + i + k))),
        }),
      );
    });
    await p.reload();
    const click = (s) => p.locator(s).first().click(),
      root = p.locator('#athlete .perf'),
      tab = (t) => root.locator('.perf-nav button').getByText(t, { exact: true }).click();
    await click('.switch-kit');
    await click('.kit-picker [aria-label="形象 9"]');
    assert.equal(await p.evaluate(()=>localStorage.getItem('achen.partner')),'8');
    await click('[data-radar]');
    await p.waitForSelector('.athlete-art:visible');
    await click('[data-radar]');
    await p.waitForTimeout(800);
    await p.screenshot({ path: '/tmp/34-hero.png' });
    await click('.week-peek');
    await root.locator('.goal-form summary').click();
    await root.locator('.goal-form input').first().fill('28');
    await click('.goal-form .primary');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('achen.training')).goals[0]), 28);
    const cases = [
      '本周',
      '训练量',
      '测速',
      '负荷',
      '活动',
      '力量',
      '测评',
      '日历',
      '恢复',
      '体感',
      'HYROX',
      '成就',
    ];
    for (const [i, t] of cases.entries()) {
      await tab(t);
      if (t === '恢复') assert.equal(await root.locator('.cor-grid button').count(), 25);
      if (t === 'HYROX') assert.equal(await root.locator('.race-heat button').count(), 192);
      if (t === 'HYROX') {
        const plan = root.locator('.pace-plan');
        await plan.locator('summary').click();
        await plan.locator('input[type=number]').first().fill('85');
        await plan.locator('form button').click();
        assert.equal(
          await p.evaluate(() => JSON.parse(localStorage.getItem('achen.training')).raceGoal[0]),
          85,
        );
        assert.equal(await plan.locator('.scenario .perf-plot').count(), 2);
        await plan.locator('input[type=range]').first().press('End');
        assert.match(await plan.locator('output').first().innerText(), /墙球/);
      }
      if (t === '恢复') {
        assert.equal(await root.locator('.t-map button').count(), 14);
        await root.locator('.t-map button').first().click();
        assert.ok((await root.locator('.t-bars i').count()) >= 3);
      }
      if (t === '活动') assert.ok((await root.innerText()).includes('分段心率'));
      if (t === '负荷') assert.ok((await root.innerText()).includes('负荷平衡'));
      if (t === '力量') assert.ok((await root.innerText()).includes('最大负重 / 当日体重'));
      if (t === '体感') await root.locator('select').selectOption('3');
      for (const width of [320, 390, 1024]) {
        await p.setViewportSize({ width, height: 844 });
        assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1), t + width);
      }
      await p.setViewportSize({ width: 390, height: 844 });
      await p.waitForTimeout(550);
      await root.screenshot({
        path: '/tmp/34-insight' + i + '.png',
        style: '.appbar,.tabbar,.sheet,#toast,.toast{visibility:hidden!important}',
      });
      console.log('PASS', t);
    }
    await root.locator('[type=date]').fill('2027-05-01');
    await root.locator('form button').first().click();
    await tab('负荷');
    await click('.perf-body details summary');
    await click('[data-restday]');
    await p.reload();
    await p.waitForSelector('.week-peek');
    assert.deepEqual(
      await p.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('achen.training'));
        return [s.eventDay, s.goals[0], s.effort[new Date().toLocaleDateString('sv-SE')]];
      }),
      ['2027-05-01', 28, [0, 0]],
    );
    await click('#brand');
    await click('#light');
    await p.waitForTimeout(1000);
    await p.screenshot({ path: '/tmp/34-dark.png' });
    await click('.pass-shortcut');
    await p.waitForTimeout(700);
    await p.screenshot({ path: '/tmp/34-darkhero.png' });
    await p.evaluate(async () => {
      const { dashboard } = await import('./js/ui/performance.js');
      const root = document.querySelector('#athlete');
      const rec = [1, 2].map((n) => ({
        kind: 'run',
        view: 'sagittal',
        score: 80 + n,
        at: Date.now() - n * 86400000,
        cadence: 180,
        result: {
          metrics: { contactTimeMs: 240 + n, kneeFlexTD: 23, dutyFactor: 0.3 },
          perSide: { left: { contactTimeMs: 260 }, right: { contactTimeMs: 235 } },
        },
      }));
      root.innerHTML = '';
      dashboard(root, { logs: [], activities: [] }, rec, () => {});
    });
    await tab('测评');
    await root.locator('.reading-list button').getByText('触地时间', { exact: true }).click();
    assert.match(await root.locator('.perf-plot output').innerText(), /241 ms/);
    await root.locator('.reading-list button').getByText('支撑期占比').click();
    assert.match(await root.locator('.perf-plot output').innerText(), /30 %/);
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})();
