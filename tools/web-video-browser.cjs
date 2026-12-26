// Playwright end-to-end test. Use an isolated browser, never a real user's data.
// APP_URL=... node tools/web-video-browser.cjs /path/to/fixtures
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { chromium, webkit } = require('playwright');
let base = (process.env.APP_URL || 'http://127.0.0.1:5173/').split('#')[0];
const fixture = name => resolve(process.argv[2], name);
let page;
// In WebKit, Playwright's offline switch and URL routing intercept navigations
// before the service worker. Serve the release tree on a throwaway loopback
// origin and actually disconnect it for this test. Chrome uses APP_URL.
async function offlineOrigin() {
  const http=require('node:http'), fs=require('node:fs');
  const mime={js:'text/javascript',mjs:'text/javascript',css:'text/css',html:'text/html; charset=utf-8',
    webmanifest:'application/manifest+json',json:'application/json',png:'image/png',svg:'image/svg+xml',wasm:'application/wasm'};
  const srv=http.createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname.replace(/^\/Running-World\//,'') || 'index.html';
    if(!/^(js\/|css\/|vendor\/|icon-|index\.html|open\.html|sw\.js|favicon\.svg|manifest\.webmanifest)/.test(path) ||
        !/^[a-z0-9_./-]+$/i.test(path) || path.includes('..')) return res.writeHead(404).end();
    fs.readFile(resolve(__dirname,'..',path),(e,bytes)=>{
      if(e) return res.writeHead(404).end();
      res.writeHead(200,{'Content-Type':mime[path.split('.').at(-1)] || 'application/octet-stream','Cache-Control':'no-store'});
      res.end(bytes);
    });
  });
  await new Promise((ok,fail)=>srv.once('error',fail).listen(0,'127.0.0.1',ok));
  base='http://127.0.0.1:'+srv.address().port+'/Running-World/?v='+require('../package.json').version.replaceAll('.','');
  return ()=>{if(srv.listening){srv.close();srv.closeAllConnections();}};
}
async function rows() {
  return page.evaluate(async () => {
    const list = await (await import('./js/io/archive.js')).openArchive('achen.running.v1');
    return list.map(r=>({
      id:r.id,kind:r.kind,n:r.frames.length,frameCount:r.capture?.frames,
      virtual:!!(r.mediaUrl || r.video || r.file || JSON.stringify(r).includes('blob:')),
      speed:r.result.metrics.speedMs,segment:r.capture?.startMs,model:r.capture?.model,
    }));
  });
}
const wait = () => page.waitForFunction(()=>document.querySelector('#run-busy').hidden,null,{timeout:180000});
async function input(file) {
  await page.setInputFiles('#file-video',fixture(file));
  await wait();
  return page.locator('#run-scan').innerText();
}
const click = text => page.locator('#run-scan').getByRole('button',{name:text}).click();
async function boot(reload=false) {
  if (reload) assert.equal((await page.reload({waitUntil:'domcontentloaded'})).fromServiceWorker(),true);
  else await page.goto(base+'#run',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__app?.page==='run');
  await page.evaluate(()=>{document.querySelector('#onboard button')?.click();});
}
async function main() {
  const browser = process.env.WEBKIT
    ? await webkit.launch(process.env.WEBKIT==='1' ? {} : {executablePath:process.env.WEBKIT})
    : await chromium.launch({channel:'chrome'});
  const errors=[],writes=[];
  let disconnect;
  try {
    if(process.env.WEBKIT)disconnect=await offlineOrigin();
    page = await browser.newPage({ viewport:{width:390,height:844},acceptDownloads:true });
    page.setDefaultTimeout(60000);
    page.on('pageerror',e=>{errors.push(e.message); console.error(e);});
    page.on('request',r=>{if(r.method()!=='GET' && r.method()!=='HEAD') writes.push(r.method())});
    await boot();
    const scan = page.locator('#run-scan');
    const before = await rows();
    assert.equal(before.length,0);
    assert.match(await input('two.mp4'), /框选/);
    assert.equal((await rows()).length,0);
    await click('框选人物');
    const box=page.locator('.scan-frame');
    await page.locator('.scan-focus .scan-primary:enabled').waitFor();
    const size=await box.boundingBox();
    await box.click({position:{x:size.width*.25,y:size.height*.5}});
    await page.locator('.scan-focus .scan-primary').click();
    await wait();
    console.log('crop',await scan.innerText());
    assert.equal(await page.evaluate(()=>window.__app.run.capture?.cropped), true);
    assert.equal((await rows()).length,0);
    await click('保存本段');
    assert.equal((await rows()).length,1);
    assert.equal(await page.locator('#run-scan button:has-text("保存本段")').count(),0);
    await click('查看报告');
    await page.locator('#report-print').waitFor();
    assert.match(await page.locator('#report-print').innerText(), /步频/);
    assert.match(await page.locator('#report-print').innerText(), /识别 60\/60/);
    await page.click('#tabbar [data-page="run"]');
    console.log('PASS two subjects → isolate → save → report');
    await page.setInputFiles('#file-video',fixture('runner.mp4'));
    await page.click('#run-busy-cancel');
    await wait();
    assert.equal((await rows()).length,1);
    for(const f of ['broken.mp4','black.mp4']) {
      assert.match(await input(f), /重试原片/);
      assert.equal((await rows()).length,1);
    }
    console.log('PASS cancel, invalid file and empty scene leave history unchanged');
    await input('middle.mp4');
    const picker=scan.getByRole('combobox',{name:'查看连续片段'});
    assert.ok(await picker.locator('option').count()>=2);
    assert.equal((await rows()).length,1);
    await picker.selectOption('0');
    await click('保存本段');
    await picker.selectOption('1');
    assert.ok(await page.evaluate(()=>window.__app.run.t0>=4200));
    await picker.selectOption('0');
    assert.equal(await scan.locator('button:has-text("保存本段")').count(),0);
    assert.equal((await rows()).length,2);
    console.log('PASS track split and fine-grained duplicate prevention');
    await page.evaluate(()=>document.querySelector('#run-belt').value='10.8');
    console.log('runner',await input('short.mp4'));
    const r=(await rows())[0];
    assert.equal(r.n,70);
    assert.equal(r.n,r.frameCount);
    assert.ok(Math.abs(r.speed-3)<1e-9);
    assert.equal(r.virtual,false);
    assert.equal(await page.locator('#run-belt').inputValue(),'');
    const supports=page.locator('#run-supports');
    const checked=await page.evaluate(()=>{
      const a=window.__app.run, t=a.result.quality.contactTiming;
      return [a.result.quality.algorithm,t.count,t.lowMs,t.meanMs,t.highMs];
    });
    assert.equal(checked[0],'gait-pts-3');
    assert.ok(checked[1]>1 && checked[2]<checked[3] && checked[3]<checked[4]);
    await supports.locator('summary').click();
    assert.equal(await supports.locator('select option').count(),checked[1]);
    await supports.locator('select').selectOption('1');
    for(const index of [0,1,2,3]){
      await supports.locator('button').nth(index).click();
      await page.waitForFunction(i=>{
        const v=document.querySelector('#run-video'),run=window.__app.run;
        const c=run.result.contacts.filter(x=>x.measured)[1];
        const expected=[c.tdIdx-1,c.tdIdx,c.toIdx,c.toIdx+1][i];
        const leg=c.side==='left'?'左':'右';
        const knee=run.angles[expected].sides[c.side].kneeFlex;
        const chip=document.querySelector('#run-joints [data-joint=knee] b');
        const axis=run.chart.geom;
        return !run.playing && run.idx===expected && !v.seeking &&
          Math.abs(v.currentTime*1000-run.frames[expected].t)<5 &&
          chip.textContent===leg+Math.round(knee)+'°' &&
          Math.abs(parseFloat(document.querySelector('#stance-head').style.left)-100*run.tMs/run.durMs)<.01 &&
          Number(run.chart.line.getAttribute('x1'))===Number((axis.padl+run.tMs/run.durMs*axis.plotW).toFixed(1)) &&
          document.querySelector('#run-supports [aria-pressed=true]')?.dataset.phase===String(i);
      },index,{timeout:12000});
    }
    await click('查看报告');
    assert.match(await page.locator('#report-print').innerText(),/帧间范围/);
    await page.click('#tabbar [data-page="run"]');
    console.log('PASS stance review seeks all four observed timestamps and reports timing bounds');
    await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.evaluate(()=>document.querySelector('#cache-models').click());
    await page.waitForFunction(()=>!document.querySelector('#cache-models').disabled,null,{timeout:240000});
    assert.match(await page.locator('#cache-result').textContent(),/均已缓存/);
    if(disconnect) disconnect();
    else await page.context().setOffline(true);
    await boot(true);
    await page.click('#tabbar [data-page=me]');
    await page.locator('#history-body [data-load="'+r.id+'"]').first().click();
    await page.waitForFunction(()=>window.__app.page==='run');
    assert.equal(await page.evaluate(()=>window.__app.run.frames.length),70);
    assert.ok(await page.evaluate(()=>Math.abs(window.__app.run.result.metrics.speedMs-3)<1e-9));
    assert.deepEqual(await page.evaluate(()=>{
      const a=window.__app.run, t=a.result.quality.contactTiming;
      return [a.result.quality.algorithm,t.count,t.lowMs,t.meanMs,t.highMs];
    }),checked);
    assert.ok(await supports.isVisible());
    console.log('PASS offline reload and replay with stored capture metadata');
    assert.match(await input('phone.mov'),/识别 70\/70/);
    const offline=await rows();
    assert.equal(offline.length,4);
    assert.ok(offline.every(x=>!x.virtual));
    assert.equal(offline[0].speed,NaN);
    assert.equal(await page.evaluate(async()=> (await import('./js/io/poseSource.js')).poseKitState.fromCache),true);
    assert.match(await input('short.wmv'),/识别 70\/70/);
    assert.equal(await page.evaluate(()=>window.__app.run.capture?.decoder),'compat');
    assert.equal((await rows()).length,5);
    console.log('PASS offline compatibility worker and cached WASM');
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS offline import, independent speed inputs, zero uploads, no page exceptions');
  }catch(e){
    if(page)console.log('At',page.url(),await page.locator('#run-scan').innerText().catch(()=>''));
    throw e;
  }finally{disconnect?.();await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
