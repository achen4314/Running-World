// APP_URL=http://127.0.0.1:5173/ node tools/web-recovery-browser.cjs /path/to/short.mp4 [Running-World-Web-*.zip]
// The fixture is the 70-frame runner. Each scenario has an empty browser profile.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const file=resolve(process.argv[2]);
const backup=process.argv[3] && resolve(process.argv[3]);
const base=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const models=/\/vendor\/(?:vision-cpu|mediapipe)\//;
const wait=p=>p.waitForFunction(()=>document.querySelector('#run-busy').hidden,null,{timeout:180000});
const errors=[],writes=[];
async function open(b,route){
  const p=await b.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.method());});
  await p.route(models,r=>route(r,p));
  await p.goto(base+'#run',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__app?.page==='run');
  await p.evaluate(()=>{document.querySelector('#onboard button')?.click();});
  return p;
}
async function record(p){
  return p.evaluate(async()=>{
    const a=window.__app.run;
    const rows=await (await import('./js/io/archive.js')).openArchive('achen.running.v1');
    return [a.source,a.capture?.frames??0,!!a.saved,rows.length];
  });
}
async function reconnect(b){
  let disconnected=false;
  const p=await open(b,async(r,p)=>{
    if(!disconnected && r.request().url().includes('vision_wasm_internal.wasm')){
      disconnected=true;
      await p.context().setOffline(true);
      return r.abort();
    }
    return r.continue();
  });
  await p.setInputFiles('#file-video',file);
  await p.waitForFunction(()=>document.querySelector('#run-busy').textContent.includes('等待联网'));
  assert.equal(disconnected,true);
  await p.click('#run-busy-cancel');
  await wait(p);
  assert.deepEqual(await record(p),['demo',0,false,0]);
  await p.setInputFiles('#file-video',file);
  await p.waitForFunction(()=>!document.querySelector('#run-busy').hidden && document.querySelector('#run-busy').textContent.includes('等待联网'));
  await p.context().setOffline(false);
  await wait(p);
  assert.deepEqual(await record(p),['video',70,true,1]);
  console.log('PASS offline cancel and automatic reconnect, just one saved clip');
  await p.context().close();
}
async function retry(b){
  let blocked=true;
  const p=await open(b,r=>blocked?r.abort():r.continue());
  await p.setInputFiles('#file-video',file);
  await wait(p);
  const scan=p.locator('#run-scan');
  assert.match(await scan.innerText(),/重试原片/);
  assert.deepEqual(await record(p),['demo',0,false,0]);
  blocked=false;
  await scan.getByText('重试原片').click();
  await wait(p);
  assert.deepEqual(await record(p),['video',70,true,1]);
  console.log('PASS blocked network, manual retry without reselecting');
  await p.evaluate(async()=>{
    const mod=await import('./js/io/poseSource.js'),kit=await mod.loadPoseKit();
    const orig=kit.landmarker.detectForVideo;
    const offsets=window.recoveredFrames=[];
    kit.landmarker.detectForVideo=function(cv,ms){
      if(ms>=300 && !offsets.length){offsets.push(ms);throw Error('Injected transient inference failure');}
      if(offsets.length===1)offsets.push(ms);
      return orig.call(this,cv,ms);
    };
  });
  await p.setInputFiles('#file-video',file);
  await wait(p);
  const offsets=await p.evaluate(()=>window.recoveredFrames);
  assert.equal(offsets.length,2);
  assert.equal(offsets[0],offsets[1]);
  assert.equal(await p.evaluate(()=>window.__app.run.capture.sampled),70);
  assert.equal((await record(p))[1],70);
  console.log('PASS engine failover reruns original frame',offsets);
  await p.context().close();
}
async function main(){
  const b=process.env.WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    if(!process.env.WEBKIT)await reconnect(b);
    await retry(b);
    if(backup)await recoverPack(b);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
  }finally{await b.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

async function recoverPack(b){
  let requests=0;
  const p=await open(b,r=>{requests++;return r.abort();});
  await p.setInputFiles('#file-video',file);
  await wait(p);
  const scan=p.locator('#run-scan');
  const before=requests;
  const pick=async item=>{
    const choose=p.waitForEvent('filechooser');
    await scan.getByRole('button',{name:'从离线包导入'}).click();
    await (await choose).setFiles(item);
  };
  await pick({name:'invalid.zip',mimeType:'application/zip',buffer:Buffer.alloc(128)});
  await scan.getByText(/请选择完整/).waitFor();
  assert.deepEqual(await record(p),['demo',0,false,0]);
  await pick(backup);
  await p.waitForFunction(()=>window.__app.run.source==='video',null,{timeout:90000});
  await wait(p);
  assert.deepEqual(await record(p),['video',70,true,1]);
  assert.equal(requests,before);
  const found=await p.evaluate(async()=>{
    const m=await import('./js/io/modelAssets.js');
    for(const key of Object.keys(m.resources))await m.cachedAsset(key);
    return Object.keys(m.resources).length;
  });
  assert.equal(found,10);
  console.log('PASS invalid archive rejected, 10 files restored, selected clip completed without model requests');
  await p.context().close();
}
