// APP_URL=http://127.0.0.1:5173/ node tools/web-resume-browser.cjs short.mp4
// Empty profile, real model and 70-frame clip. Only interrupt the WASM transfer.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const {readFileSync,mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {resolve}=require('node:path');
const file=resolve(process.argv[2]),url=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0]+'#run';
const bytes=readFileSync(resolve(__dirname,'../vendor/mediapipe/wasm/vision_wasm_internal.wasm'));
const prefix=375911;
const partial=async p=>p.evaluate(async()=>{
  const store=await caches.open('running-world-vision-1');
  const r=(await store.keys()).find(k=>k.url.includes('partial=1'));
  return r?Number((await store.match(r)).headers.get('X-RW-Bytes')):0;
});
const errors=[],writes=[],ranges=[];
async function tab(ctx){
  const p=await ctx.newPage();
  p.setDefaultTimeout(100000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method())});
  return p;
}
(async()=>{
  // Private WebKit discards the origin when its last tab closes. Exercise
  // a normal profile across a real browser restart, never a user's profile.
  const folder=mkdtempSync(resolve(tmpdir(),'rw-restart-'));
  const engine=process.env.WEBKIT?webkit:chromium;
  const start=()=>engine.launchPersistentContext(folder,{
    ...(process.env.WEBKIT?{}:{channel:'chrome'}),
    viewport:{width:320,height:730},serviceWorkers:'block',
  });
  let ctx;
  try{
    ctx=await start();
    const a=await tab(ctx);
    await a.addInitScript(n=>{
      const original=window.fetch;
      window.fetch=async function(url,opts){
        if(!String(url).includes('vision_wasm_internal.wasm'))return original.apply(this,arguments);
        if(!opts.headers.Range){
          const data=await (await original.apply(this,arguments)).arrayBuffer();
          return new Response(data.slice(0,n));
        }
        window.rangeBlocked=opts.headers.Range;
        return new Promise(()=>{});
      };
    },prefix);
    await a.goto(url,{waitUntil:'domcontentloaded'});
    await a.waitForFunction(()=>window.rangeBlocked);
    assert.equal(await partial(a),prefix);
    assert.ok(await a.evaluate(n=>window.rangeBlocked.startsWith('bytes='+n+'-'),prefix));
    await ctx.close();
    ctx=await start();
    const p=await tab(ctx);
    let release;
    const wait=new Promise(ok=>{release=ok;});
    await p.route(/\/vision_wasm_internal\.wasm(?:\?|$)/,async r=>{
      const range=r.request().headers().range;
      if(!range){ranges.push([0,bytes.length-1,bytes.length]);return r.continue();}
      const [start,end]=range.slice(6).split('-').map(Number);
      const next=Math.min(start+93451,end+1);
      ranges.push([start,end,next]);
      if(ranges.length===1)await wait;
      await r.fulfill({status:206,contentType:'application/wasm',body:bytes.subarray(start,next),
        headers:{'content-range':'bytes '+start+'-'+end+'/'+bytes.length}});
    });
    await p.goto(url,{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.__app?.page==='run');
    await p.evaluate(()=>document.querySelector('#onboard button')?.click());
    await p.setInputFiles('#file-video',file);
    try{
      await p.waitForFunction(()=>document.querySelector('#run-busy-sub').innerText.includes('续传中'),null,{timeout:10000});
      assert.match(await p.innerText('#run-busy-sub'),/MB/);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.equal(await partial(p),prefix);
    }finally{release();}
    await p.waitForFunction(()=>document.querySelector('#run-busy').hidden);
    assert.equal(ranges[0][0],prefix);
    assert.equal(ranges.at(-1)[2],bytes.length);
    assert.ok(ranges.every(([start],i)=>!i||start===ranges[i-1][2]));
    assert.ok(ranges.some(([a,b])=>b-a+1===65536));
    assert.equal(await partial(p),0);
    assert.deepEqual(await p.evaluate(async()=>{
      const run=window.__app.run;
      const history=await (await import('./js/io/archive.js')).openArchive('achen.running.v1');
      return [run.source,run.capture?.model,run.capture?.frames,run.result.quality.sufficient,history.length];
    }),['video','full',70,true,1]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    console.log('PASS browser reopened at byte',prefix,'and finished',ranges.length,'serial requests, 70 frames, single saved run');
  }finally{
    await ctx?.close();
    rmSync(folder,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
