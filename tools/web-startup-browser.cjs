// APP_URL=http://127.0.0.1:5173/ node tools/web-startup-browser.cjs short.mp4
// The 70-frame clip and all history stay inside temporary browser profiles.
const {chromium,webkit}=require('playwright');
const {resolve}=require('node:path');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const clip=resolve(process.argv[2]);
const url=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const errors=[],writes=[];
async function profile(b,workers){
  const p=await b.newPage({viewport:{width:375,height:812},serviceWorkers:workers,acceptDownloads:true});
  p.setDefaultTimeout(120000);
  const assets=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{
    if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method());
    if(/\/vendor\/(mediapipe|vision-cpu)\//.test(r.url()))assets.push(r.url().split('/').at(-1));
  });
  await p.goto(url+'#me',{waitUntil:'domcontentloaded'});
  await ready(p);
  return {p,assets};
}
async function ready(p){
  await p.waitForFunction(()=>window.__app?.page==='me');
  await p.evaluate(()=>document.querySelector('#onboard button')?.click());
}
async function idle(p,assets){
  // Cross the speculative warm-up delay before checking for unwanted work.
  await p.waitForTimeout(1700);
  assert.deepEqual(assets,[]);
  assert.equal(await p.evaluate(async()=>(await import('./js/io/poseSource.js')).poseKitState.phase),'idle');
}
(async()=>{
  const b=await (process.env.WEBKIT?webkit.launch():chromium.launch({channel:'chrome'}));
  try{
    let backup;
    for(const workers of ['allow','block']){
      const {p,assets}=await profile(b,workers);
      for(const ms of [0,80,310,660]){
        await p.waitForTimeout(ms);
        await p.reload({waitUntil:'domcontentloaded'});
        await ready(p);
      }
      await idle(p,assets);
      await p.evaluate(()=>{
        const open=route=>document.querySelector('#tabbar [data-page='+route+']').click();
        open('run');open('test');open('home');
      });
      assert.equal(await p.evaluate(()=>window.__app.page),'home');
      await idle(p,assets);
      if(!backup){
        const chooser=p.waitForEvent('filechooser');
        await p.click('.orb[data-to=video]');
        await (await chooser).setFiles(clip);
        await p.waitForFunction(()=>window.__app.run.saved && document.querySelector('#run-busy').hidden);
        assert.equal(await p.evaluate(()=>window.__app.run.capture.frames),70);
        assert.ok(assets.length>0);
        await p.click('#tabbar [data-page=me]');
        const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#btn-export-all')]);
        backup=readFileSync(await dl.path());
        assert.equal(JSON.parse(backup).records.length,1);
      }else{
        await p.click('.orb[data-to=me]');
        p.on('dialog',d=>d.message().includes('覆盖备份')?d.dismiss():d.accept());
        await p.setInputFiles('#restore',{name:'backup.json',mimeType:'application/json',buffer:backup});
        await p.waitForSelector('#history-body [data-load]');
        await p.reload({waitUntil:'domcontentloaded'});
        await ready(p);
        await p.click('#history-body [data-load]');
        await p.waitForFunction(()=>window.__app.page==='run' && window.__app.run.raw?.length===70);
        await idle(p,assets);
        await p.evaluate(async()=>{window.startupState=(await import('./js/io/poseSource.js')).poseKitState;});
        await p.click('#tabbar [data-page=test]');
        await p.waitForFunction(()=>window.__app.page==='test' && window.startupState.ready);
        assert.equal(await p.evaluate(()=>window.startupState.ready),true);
        assert.ok(assets.length>0);
      }
      console.log('PASS',workers,'history refresh, route switch,',workers==='allow'?'direct selection':'saved replay and test warm-up');
      await p.context().close();
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
