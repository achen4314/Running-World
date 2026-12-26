// APP_URL=http://127.0.0.1:5173/ node tools/web-models-browser.cjs short.mp4 web.zip
// Isolated browser profiles. Never modify a real athlete's offline cache.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const base=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const [movie,pack]=process.argv.slice(2).map(p=>resolve(p));
const writes=[],errors=[];
const release='running-world-web-'+require('../package.json').version.replaceAll('.','');
async function create(b){
  const p=await b.newPage({viewport:{width:375,height:812}});
  p.setDefaultTimeout(160000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  p.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method());});
  return p;
}
async function integrity(b){
  const p=await create(b);
  await p.goto(base+'#profile',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__app?.page==='profile' && document.querySelector('#offline').textContent.includes('就绪'));
  const state=()=>p.innerText('#device-cache');
  const tap=async target=>{
    await p.click(target);
    await p.waitForSelector(target+':enabled');
  };
  await tap('#check-models');
  assert.match(await state(),/4\/10/);
  await tap('#cache-models');
  assert.match(await state(),/10\/10/);
  assert.equal(await p.locator('[data-ready=true]').count(),4);
  assert.equal(await p.evaluate(async name=>{
    const cache=await caches.open(name);
    return cache.delete(new URL('js/core/clip.js',location.href));
  },release),true);
  assert.equal(await p.evaluate(async()=>{
    const c=await caches.open('running-world-vision-1');
    const r=(await c.keys()).find(k=>k.url.includes('pose_landmarker_lite.task'));
    if(!r)return false;
    await c.put(r,new Response(new Uint8Array([5])));
    return true;
  }),true);
  await tap('#check-models');
  assert.match(await state(),/9\/10/);
  assert.match(await state(),/离线页面缺少 1 个文件/);
  assert.equal(await p.locator('[data-ready=true]').count(),3);
  await tap('#check-update');
  assert.match(await p.innerText('#version-result'),/当前已是最新版/);
  assert.match(await state(),/离线页面已就绪/);
  assert.ok(await p.evaluate(async name=>{
    const c=await caches.open(name);
    return (await c.match(new URL('js/core/clip.js',location.href)))?.ok;
  },release));
  await tap('#cache-models');
  assert.match(await state(),/10\/10/);
  for(const width of [320,768,1280]){
    await p.setViewportSize({width,height:860});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await p.close();
  console.log('PASS 4 → 10 → 9 → 10 model and decoder files, missing module repaired, three viewports');
}
async function blocked(b){
  const p=await create(b);
  await p.addInitScript(()=>{
    window.stalls=0;window.aborts=0;
    const real=window.fetch;
    window.fetch=function(url,opts){
      if(!String(url).includes('vision_wasm_internal.wasm'))return real.apply(this,arguments);
      window.stalls++;
      return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{
        window.aborts++;
        reject(new DOMException('interrupted','AbortError'));
      },{once:true}));
    };
  });
  await p.goto(base+'#run',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__app?.page==='run');
  await p.setInputFiles('#file-video',movie);
  const but=p.locator('.waiting-pack button');
  const pick=async file=>{
    const chooser=p.waitForEvent('filechooser');
    await but.click();
    await (await chooser).setFiles(file);
  };
  await pick({name:'bad.zip',mimeType:'application/zip',buffer:Buffer.alloc(86)});
  await p.waitForFunction(()=>/ZIP|完整/.test(document.querySelector('.waiting-pack small')?.textContent));
  assert.equal(await p.evaluate(()=>window.aborts),0);
  await pick(pack);
  await p.waitForFunction(()=>window.aborts===1,null,{timeout:45000});
  await p.waitForFunction(()=>document.querySelector('#run-busy').hidden);
  const state=await p.evaluate(async()=>[window.stalls,window.aborts,window.__app.run.capture?.frames,
    window.__app.run.result?.quality?.sufficient,(await (await import('./js/io/archive.js')).openArchive('achen.running.v1')).length]);
  assert.deepEqual(state,[1,1,70,true,1]);
  await p.close();
  console.log('PASS stalled request, bad ZIP, verified archive, same 70-frame video saved once');
}
(async()=>{
  assert.ok(movie && pack,'Supply a 70-frame runner and the web release ZIP');
  const b=await (process.env.WEBKIT?webkit.launch():chromium.launch({channel:'chrome'}));
  try{
    await integrity(b);
    await blocked(b);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
