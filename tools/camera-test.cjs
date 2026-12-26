// Pass a local full-body still, e.g. the MediaPipe pose.jpg test fixture.
// This exercises the bundled model. The camera is a synthetic MediaStream.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fixture = require('node:fs').readFileSync(process.argv[2]).toString('base64');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  p.on('pageerror', (e) => {
    errors.push(e);
    console.error(e);
  });
  p.setDefaultTimeout(15000);
  try {
    if(process.env.SLOW_POSE) {
      // Keep the main capture clock running during a slow pose response.
      await p.addInitScript(()=>{
        const Native=window.Worker;
        window.Worker=class extends Native {
          set onmessage(fn){
            super.onmessage=(e)=>e.data?.landmarks?setTimeout(()=>fn(e),36):fn(e);
          }
        };
      });
    }
    await p.addInitScript((src) => {
      window.calls = 0;
      navigator.mediaDevices.getUserMedia = async (opts) => {
        window.calls++;
        if (opts.audio) throw Error('audio enabled');
        if (window.calls === 1) throw new DOMException('denied', 'NotAllowedError');
        const img = new Image();
        img.src = 'data:image/jpeg;base64,' + src;
        await img.decode();
        const c = document.createElement('canvas'),
          g = c.getContext('2d');
        c.width = 900;
        c.height = 600;
        const stream = c.captureStream(30);
        window.track = stream.getVideoTracks()[0];
        const id = setInterval(() => {
          if (window.track.readyState === 'ended') return clearInterval(id);
          g.drawImage(img, 0, 0, 900, 600);
          g.fillStyle = 'white';
          g.fillRect(0, 0, 200, 600);
          g.fillStyle = '#111';
          g.beginPath();
          g.arc(
            100,
            400 - Math.max(0, Math.min(1, (performance.now() - (window.lift || Infinity)) / 1000)) * 130,
            65,
            0,
            Math.PI * 2,
          );
          g.fill();
        }, 33);
        return stream;
      };
    }, fixture);
    await p.goto(process.env.APP_URL || 'http://127.0.0.1:5186/');
    const click = (s) => p.click(s);
    await click('.orb[data-to=camera]');
    await p.waitForSelector('.lens');
    assert.equal(await p.evaluate(() => window.calls), 0);
    await p.screenshot({ path: '/tmp/lens-phone.png' });
    await click('[data-go]');
    await p.waitForSelector('.lens [role=status]:has-text("拒绝")');
    await p.keyboard.press('Escape');
    await p.setViewportSize({ width: 1360, height: 920 });
    await click('#brand');
    await click('.orb[data-to=library]');
    await click('[data-analyze=deadlift]');
    await p.evaluate(()=>{
      window.spoken=[];
      speechSynthesis.speak=(msg)=>window.spoken.push(msg.text);
      document.querySelector('#speak').checked=true;
    });
    await click('[data-tsrc=camera]');
    await p.check('[name=vbt]');
    await click('[data-go]');
    assert.equal(await p.evaluate(() => window.calls), 1);
    await p.fill('[name=diameter]', '45');
    await p.selectOption('[name=delay]', '0');
    await p.screenshot({ path: '/tmp/lens-guide.png' });
    await click('[data-go]');
    await p.waitForSelector('[data-live]:visible');
    await p.waitForTimeout(1200);
    const rect = await p.locator('[data-live]').boundingBox();
    const k = Math.min(rect.width / 900, rect.height / 600);
    await p.mouse.click(rect.x + rect.width / 2 - 350 * k, rect.y + rect.height / 2 + 100 * k);
    await p.waitForSelector('[data-go]:enabled');
    await p.screenshot({ path: '/tmp/lens-preview.png' });
    await click('[data-go]');
    await p.waitForSelector('[data-go]:has-text("结束拍摄")');
    await p.evaluate(() => (window.lift = performance.now() + 400));
    await p.waitForTimeout(2300);
    await click('[data-go]');
    assert.equal(await p.evaluate(() => window.track.readyState), 'ended');
    console.log(await p.innerText('.lens'));
    const speed = Number((await p.innerText('.lens')).match(/([0-9.]+) m\/s/)?.[1]);
    assert.ok(Math.abs(speed - 0.45) < 0.06, 'virtual speed ' + speed);
    await p.screenshot({ path: '/tmp/lens-review.png' });
    await p.waitForSelector('.lens video[controls]');
    await click('[data-go]:enabled');
    await p.waitForSelector('.lens', { state: 'detached' });
    assert.equal(await p.evaluate(() => window.__app.test.source), 'camera');
    await p.waitForSelector('.velocity-result');
    await click('#test-result .perf-nav button:last-child');
    await p.fill('#test-result .perf textarea','0.45');
    await click('#test-result .perf form button');
    await p.waitForSelector('#test-result .perf .perf-plot');
    const [download] = await Promise.all([p.waitForEvent('download'), click('.velocity-result button')]);
    assert.ok(download.suggestedFilename().endsWith('.csv'));
    const text = require('node:fs').readFileSync(await download.path(),'utf8');
    const row = text.trim().split('\n')[1].split(',');
    assert.equal(Number(row[9]),0.45);
    assert.ok(Math.abs(Number(row[10])-(Number(row[3])-.45))<1e-8);
    assert.equal(row[11],'Metric VBT');
    const counts = await p.evaluate(async () => {
      const mod = await import('./js/io/poseSource.js');
      const kit = await mod.loadPoseKit();
      const blob = await (await fetch(window.__app.test.mediaUrl)).blob();
      const counts = [];
      for (let i = 0; i < 2; i++) {
        const r = await mod.analyzeVideoFile(blob, document.createElement('video'), kit, {
          maxSeconds: 3,
          rate: 1,
        });
        URL.revokeObjectURL(r.url);
        counts.push(r.frames.length);
      }
      return counts;
    });
    console.log('reimport counts', counts);
    assert.ok(counts.every((n) => n >= 15));
    console.log('quality',await p.evaluate(()=>[window.__app.test.result.valid,window.spoken]));
    assert.ok(await p.evaluate(()=>window.spoken.some(msg=>msg.includes('米每秒'))));
    const reading=await p.evaluate(()=>window.__app.test.result.capture);
    assert.ok(reading.trackingFps>=20 && !reading.broken);
    if(process.env.SLOW_POSE){
      assert.ok(reading.backgroundChecks>0);
      assert.ok(reading.trackingFrames>reading.frames);
      console.log('PASS independent plate sampling',reading.trackingFrames,reading.frames);
    }
    // The plate moves but the body is a still. Never log it as a valid deadlift.
    assert.equal(await p.locator('#test-result [name=kg]').count(),0);
    await click('[data-tsrc=camera]');
    assert.equal(await p.inputValue('[name=diameter]'),'45');
    await click('[data-go]');
    await p.waitForSelector('[data-live]:visible');
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(() => window.track.readyState), 'ended');
    assert.equal(errors.length, 0);
    console.log('PASS camera');
  } finally {
    if (await p.locator('.lens').count()) console.log(await p.innerText('.lens'));
    await browser.close();
  }
})();
