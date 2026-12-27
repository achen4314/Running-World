// Exercise the installed app, not only a first visit without a controlling worker.
// APP_URL=http://127.0.0.1:5173/ node tools/web-release-browser.cjs running-world.zip
const {chromium,webkit}=require('playwright');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');
const pack=resolve(process.argv[2]);
const url=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const errors=[],writes=[];
(async()=>{
  const b=await(process.env.WEBKIT?webkit.launch():chromium.launch({channel:'chrome'}));
  try{
    const p=await b.newPage({viewport:{width:375,height:812}});
    p.setDefaultTimeout(150000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method());});
    await p.goto(url+'#home',{waitUntil:'domcontentloaded'});
    const active=()=>p.waitForFunction(()=>navigator.serviceWorker.controller &&
      document.querySelector('#offline').textContent.includes('离线页面已就绪'));
    await active();
    const version=await p.locator('script[type=module][src^="js/app.js"]').getAttribute('src');
    assert.match(version,/app\.js\?v=\d+$/);
    await p.reload({waitUntil:'domcontentloaded'});
    await active();
    assert.equal(await p.locator('script[type=module][src^="js/app.js"]').getAttribute('src'),version);
    assert.equal(await p.locator('#update-hint').isHidden(),true);
    await p.evaluate(()=>document.querySelector('#onboard button')?.click());
    await p.click('.orb[data-to=profile]');
    await p.click('#check-update');
    await p.waitForSelector('#check-update:enabled');
    assert.equal(await p.innerText('#version-result'),'当前已是最新版');
    assert.equal(await p.locator('#update-hint').isHidden(),true);
    console.log('PASS',version,'reload, current release, no phantom update');
    const pick=async file=>{
      const chooser=p.waitForEvent('filechooser');
      await p.click('#import-models');
      const selection=await chooser;
      assert.equal(await selection.element().evaluate(e=>e.isConnected&&e.id==='file-models'),true);
      await selection.setFiles(file);
      await p.waitForSelector('#import-models:enabled');
      assert.equal(await p.locator('#file-models').inputValue(),'');
    };
    await pick([]);
    await pick({name:'bad.zip',mimeType:'application/zip',buffer:Buffer.alloc(85)});
    assert.match(await p.innerText('#cache-result'),/ZIP|完整/);
    for(let i=0;i<2;i++){
      await pick(pack);
      await p.waitForSelector('#check-models:enabled');
      await p.click('#check-models');
      await p.waitForSelector('#check-models:enabled');
      assert.match(await p.innerText('#cache-result'),/10\/10/);
      assert.equal(await p.locator('[data-ready=true]').count(),4);
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    console.log('PASS attached chooser, cancel, invalid ZIP, same file twice, 10/10, no uploads');
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
