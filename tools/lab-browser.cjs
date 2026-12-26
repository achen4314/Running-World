const { chromium } = require('playwright'),
  assert = require('node:assert/strict');
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const { fixture } = await import('./lab-fixture.mjs');
    const { charts, legacy, schemas } = await import('../js/core/lab-data.js');
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    const errors = [];
    const click = (sel) => p.locator(sel).first().click();
    p.on('pageerror', (e) => {
      errors.push(e);
      console.log(e);
    });
    p.on('console', (m) => {
      if (m.type() === 'error' && /Error:|<path|<svg|NaN/.test(m.text())) errors.push(m.text());
    });
    p.setDefaultTimeout(10000);
    const url = process.env.APP_URL || 'http://127.0.0.1:5186/';
    await p.clock.setFixedTime(new Date(fixture().last + 'T12:00:00'));
    await p.goto(url + '#profile', { timeout: 60000 });
    await p.waitForSelector('.lab-entry');
    await click('#brand');
    await click('.open-lab');
    await p.waitForSelector('.lab-list');
    await p.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('[data-chart]'));
      if (buttons.length !== 112) throw Error('catalog count');
    });
    for (const [id] of charts) {
      const ok = await p.evaluate((id) => {
        document.querySelector('dialog[open] [data-chart=' + id + ']').click();
        const empty = !!document.querySelector('.lab-empty') || id === 'E16';
        document.querySelector('.lab-back').click();
        return empty;
      }, id);
      assert.ok(ok, 'empty ' + id);
    }
    await click('.lab-done');
    await p.evaluate(({ s, rows }) => {
      localStorage.setItem('achen.training', JSON.stringify(s));
      localStorage.setItem('achen.lab.v1', JSON.stringify(rows));
    }, fixture());
    await p.reload({ timeout: 60000 });
    const shot = async (n) => {
      await p.waitForTimeout(520);
      await p.screenshot({ path: '/tmp/lab35-' + n + '.png' });
    };
    await click('.lab-entry');
    await shot('library');
    for (const [id] of charts) {
      const result = await p.evaluate((id) => {
        const $ = (s) => document.querySelector(s);
        $('[data-chart=' + id + ']').click();
        const width = $('.lab').scrollWidth - $('.lab').clientWidth;
        const svg = $('.lab-results .lab-plot svg .lab-ink');
        if (!svg || !svg.childElementCount) return 'no chart ' + $('.lab-results').innerText;
        if (width > 1) return 'overflow ' + width;
        if (/NaN|Infinity|undefined/.test(svg.innerHTML)) return 'invalid SVG';
        const slider = $('.lab-results input');
        if (slider) {
          slider.value = 0;
          slider.dispatchEvent(new Event('input'));
        }
        return 'ok';
      }, id);
      assert.equal(result, 'ok', id + ' ' + result);
      if (['E18', 'P20', 'P03', 'P04', 'P08', 'P10', 'P14', 'T01', 'H16', 'E09'].includes(id)) await shot(id);
      await p.evaluate(() => document.querySelector('.lab-back').click());
      console.log('PASS', id);
    }
    await p.fill('.lab-search', 'P03');
    assert.equal(await p.locator('[data-chart]').count(), 1);
    await p.fill('.lab-search', '');
    await click('.lab-device');
    for (const key of Object.keys(schemas)) {
      const row = fixture().rows.find((r) => r.key === key);
      const ok = await p.evaluate((row) => {
        const pick = document.querySelector('.lab-key');
        pick.value = row.key;
        pick.dispatchEvent(new Event('change'));
        const form = document.querySelector('.lab-form');
        const inputs = Array.from(form.querySelectorAll('label input,label textarea,label select'));
        const values = [row.day, ...row.v];
        inputs.forEach(
          (field, i) => (field.value = Array.isArray(values[i]) ? values[i].join(' ') : values[i]),
        );
        form.requestSubmit();
        const msg = document.querySelector('.lab-confirm').textContent;
        document.querySelector('.lab-confirm button:last-child')?.click();
        return msg;
      }, row);
      assert.match(ok, /替换 1 条/, key + ok);
    }
    console.log('PASS individual input forms', Object.keys(schemas).length);
    await p.selectOption('.lab-key', 'vo');
    await p.fill('.lab-form input[type=date]', '2026-04-12');
    await p.fill('.lab-form input[type=number]', '55');
    await click('.lab-form button');
    await click('.lab-confirm button');
    await p.waitForSelector('text=已保存 1 条');
    const saved = () =>
      p.evaluate(() =>
        JSON.parse(localStorage.getItem('achen.lab.v1')).filter((r) => r.day === '2026-04-12'),
      );
    assert.equal((await saved())[0].v[0], 55);
    await click('.lab-import summary');
    const upload = async (value) => {
      await p.setInputFiles('.lab-import input[accept=".csv"]', {
        name: 'v.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(value),
      });
    };
    await upload('date,vo\n2026-04-12,56\n2026-04-11,-2');
    await p.waitForSelector('.lab-status:text("导入失败")');
    assert.equal((await saved())[0].v[0], 55);
    await upload('date,vo\n2026-04-12,56');
    await p.waitForSelector('.lab-confirm:has-text("替换 1 条")');
    await click('.lab-confirm button');
    assert.equal((await saved())[0].v[0], 56);
    await p.locator('.lab-history article').last().locator('button').last().click();
    await click('.lab-confirm button');
    assert.equal((await saved()).length, 0);
    await p.selectOption('.lab-key', 'stream');
    const tcx =
      '<TrainingCenterDatabase>' +
      [0, 1, 2]
        .map(
          (i) =>
            '<Trackpoint><Time>2026-05-01T10:00:0' +
            i +
            'Z</Time><HeartRateBpm><Value>136</Value></HeartRateBpm><Watts>201</Watts></Trackpoint>',
        )
        .join('') +
      '</TrainingCenterDatabase>';
    await p.setInputFiles('.lab-sync input', {
      name: 'watch.tcx',
      mimeType: 'text/xml',
      buffer: Buffer.from(tcx),
    });
    await p.waitForSelector('.lab-confirm:has-text("新增 2 条")');
    await click('.lab-confirm button');
    const gpx =
      '<gpx><trk><trkseg>' +
      [0, 1, 2]
        .map(
          (i) =>
            '<trkpt lat="30" lon="' +
            (120 + i * 0.00003) +
            '"><time>2026-05-01T15:00:0' +
            i +
            'Z</time><ele>126</ele></trkpt>',
        )
        .join('') +
      '</trkseg></trk></gpx>';
    await p.setInputFiles('.lab-sync input', {
      name: 'watch.gpx',
      mimeType: 'text/xml',
      buffer: Buffer.from(gpx),
    });
    await p.waitForSelector('.lab-confirm:has-text("新增 2 条")');
    await click('.lab-confirm button');
    await p.evaluate(() => {
      const device = new EventTarget(),
        ch = new EventTarget();
      device.gatt = {
        connected: true,
        connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => ch }) }),
        disconnect() {
          window.closedBLE = true;
        },
      };
      ch.startNotifications = async () => {};
      Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => device } });
      window.simulate = (power = false) => {
        const bytes = Uint8Array.from(
          power ? [0, 0, 44, 1] : [16, 130, ...Array.from({ length: 128 }, () => [0, 3]).flat()],
        );
        ch.value = new DataView(bytes.buffer);
        ch.dispatchEvent(new Event('characteristicvaluechanged'));
      };
    });
    await click('.lab-connect');
    await p.evaluate(() => window.simulate());
    await click('.lab-connect');
    assert.equal(await p.evaluate(() => window.closedBLE), true);
    await p.waitForSelector('.lab-confirm:has-text("逐搏间期")');
    await click('.lab-confirm button');
    await click('.lab-power');
    await p.evaluate(() => {
      window.simulate(true);
    });
    await click('.lab-power');
    await p.waitForSelector('.lab-status:has-text("未获得足够连续数据")');
    await p.setViewportSize({ width: 320, height: 736 });
    await p.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await shot('devices');
    assert.equal(
      await p.evaluate(
        () => document.querySelector('.lab').scrollWidth <= document.querySelector('.lab').clientWidth + 1,
      ),
      true,
    );
    await click('.lab-done');
    await click('.switch-kit');
    await shot('kits');
    await click('.kit-picker [aria-label="形象 12"]');
    await click('.lab-entry');
    await click('[data-chart="P03"]');
    await click('.lab-actions button');
    await p.waitForSelector('.perf-nav button[aria-pressed=true]:text("恢复")');
    for (const [id, , target] of legacy) {
      const ok = await p.evaluate(
        ({ id, target }) => {
          document.querySelector('.lab-entry').click();
          document.querySelector('dialog[open] [data-chart=' + id + ']').click();
          return target === '名片'
            ? !document.querySelector('.athlete-art').hidden
            : document.querySelector('#athlete .perf-nav [aria-pressed=true]').textContent === target;
        },
        { id, target },
      );
      assert.ok(ok, id + ' navigation');
      assert.equal(await p.locator('dialog.lab[open]').count(), 0);
    }
    console.log('PASS 27 integrated routes');
    await click('.lab-entry');
    await click('.lab-device');
    await click('.lab-import summary');
    const downloading = p.waitForEvent('download');
    await click('.lab-import button:text("备份全部")');
    const file = await (await downloading).path();
    const count = await p.evaluate(() => JSON.parse(localStorage.getItem('achen.lab.v1')).length);
    await p.evaluate(() => localStorage.removeItem('achen.lab.v1'));
    await p.setInputFiles('.lab-import input[accept=".json"]', file);
    await click('.lab-confirm button');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('achen.lab.v1')).length), count);
    // Opening the cache alone does not imply that installation has completed.
    await p.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated', null, {
      timeout: 90000,
    });
    assert.equal(
      await p.evaluate(async version => {
        const cacheName='running-world-web-'+version;
        if(!(await caches.has(cacheName)))return false;
        const cache = await caches.open(cacheName);
        const assets = ['index.html', 'js/ui/lab.js', 'js/core/lab.js', 'css/lab.css', 'css/first.css', 'js/core/atlas-map.js', 'js/io/poseEngine.js','js/io/mediaFrames.js','js/io/graphRunner.js','js/ui/videoReview.js','js/ui/clip.js','js/core/clip.js','css/video.css'];
        return (await Promise.all(assets.map((path) => cache.match(new URL(path, location.href))))).every(
          (r) => r?.ok,
        );
      },require('../package.json').version.replaceAll('.','')),
      true,
    );
    await p.context().setOffline(true);
    await p.reload({ timeout: 30000 });
    await click('.lab-entry');
    await click('[data-chart="P03"]');
    await p.waitForSelector('.lab-plot .lab-ink');
    console.log('PASS JSON round trip and offline reload');
    assert.deepEqual(errors, []);
    console.log('PASS forms, atomic import, replace, delete, TCX, simulated BLE, mobile, navigation');
  } finally {
    await b.close();
  }
})();
