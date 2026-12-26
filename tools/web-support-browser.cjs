// Use the 191-frame side runner from web-clip-browser. Keep all data in isolated profiles.
const {chromium,webkit}=require('playwright');
const {resolve}=require('node:path');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const clip=resolve(process.argv[2]),base=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const errors=[],writes=[];
async function tab(b,route){
  const p=await b.newPage({viewport:{width:375,height:812},acceptDownloads:true});
  p.setDefaultTimeout(120000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.method());});
  await p.goto(base+'#'+route,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(id=>window.__app?.page===id,route);
  await p.evaluate(()=>document.querySelector('#onboard button')?.click());
  return p;
}
async function download(p,button){
  const dl=p.waitForEvent('download');
  await p.click(button);
  return readFileSync(await (await dl).path(),'utf8');
}
const review=p=>p.evaluate(async()=>{
  const {saved:r,result:m}=window.__app.run;
  const rows=await (await import('./js/io/archive.js')).openArchive('achen.running.v1');
  const persisted=rows.find(v=>v.id===r.id);
  return {id:r.id,count:rows.length,revision:persisted.supportRevision||0,original:m.metrics.contactTimeMs,
    stats:m.quality.supportCheck,stored:persisted.supportEdits||[],score:m.score};
});
const act=async(p,name)=>p.click('#run-supports [data-review="'+name+'"]');
async function change(p,which,confirm){
  await act(p,'edit');
  if(which)await p.getByRole('button',{name:which,exact:true}).click();
  await act(p,confirm);
  await p.waitForFunction(()=>document.querySelector('#run-supports .foot-editor').hidden);
  return review(p);
}
(async()=>{
  const b=await(process.env.WEBKIT?webkit.launch():chromium.launch({channel:'chrome'}));
  try{
    const p=await tab(b,'run');
    await p.setInputFiles('#file-video',clip);
    await p.waitForFunction(()=>window.__app.run.capture?.frames===191&&document.querySelector('#run-busy').hidden);
    const box=p.locator('#run-supports');
    const before=await review(p);
    console.log('raw',before.original,'review',before.stats?.timing?.meanMs,'unresolved',before.stats?.flags);
    assert.equal(before.count,1);
    assert.equal(before.revision,0);
    assert.deepEqual(before.stats?.flags,[5,6,11,12]);
    assert.equal(before.stats.pending,4);
    assert.equal(before.stats.timing.count,13);
    assert.ok(Math.abs(before.stats.timing.meanMs-268)<4);
    await box.locator('summary').click();
    await box.getByText('下一处待核对').click();
    assert.ok(await box.locator('.foot-reason').isVisible());
    const excluded=await change(p,null,'ignore');
    assert.equal(excluded.stats.pending,before.stats.pending-1);
    assert.equal(excluded.stats.ignored,1);
    assert.equal(excluded.revision,1);
    assert.equal(excluded.stored[0].source,'video');
    const undo=await change(p,null,'undo');
    assert.equal(undo.stats.pending,before.stats.pending);
    assert.equal(undo.stored.length,0);
    await box.locator('select').selectOption('0');
    await act(p,'edit');
    await p.getByRole('button',{name:'触地后往后一帧'}).click();
    const expected=await p.evaluate(()=>{
      const r=window.__app.run,c=r.result.contacts.find(v=>v.measured);
      return c.tdIdx+1;
    });
    await p.waitForFunction(i=>{
      const canvas=document.querySelector('#run-supports .foot-zoom');
      return window.__app.run.idx===i && !window.__app.run.playing && canvas.dataset.frame===String(i);
    },expected,{timeout:9000});
    assert.ok(await box.locator('.foot-zoom').evaluate(canvas=>{
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      const bins=new Set();
      for(let i=0;i<pixels.length;i+=160)bins.add(pixels[i]>>4);
      return bins.size>=6;
    }));
    for(const width of [320,375,768,1360]){
      await p.setViewportSize({width,height:812});
      assert.ok(await box.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1&&
        e.querySelector('select').getBoundingClientRect().height>=42));
    }
    await act(p,'take');
    await p.waitForFunction(()=>document.querySelector('#run-supports .foot-editor').hidden);
    const edited=await review(p);
    assert.equal(edited.revision,3);
    assert.equal(edited.stats.manual,1);
    assert.equal(edited.stats.edits[0].first,expected);
    assert.deepEqual(edited.stored,edited.stats.edits);
    assert.ok(edited.stats.timing.meanMs<before.stats.timing.meanMs);
    for(const k of ['score','count','original','id'])assert.equal(edited[k],before[k]);
    const csv=await download(p,'#run-supports [data-review=export]');
    assert.match(csv,/已确认/);assert.match(csv,/待核对/);
    assert.equal(csv.trim().split('\n').length,await box.locator('option').count()+1);
    assert.doesNotMatch(csv,/blob:|\.mp4|landmark|undefined|NaN/);
    await p.locator('#run-scan').getByText('查看报告').click();
    for(const report of [await p.innerText('#report-print'),await download(p,'#btn-md')]){
      assert.ok(report.includes('均值约 '+Math.round(edited.stats.timing.meanMs)+' ms'));
      assert.ok(report.includes('自动识别原值'));
      assert.ok(report.includes('1 次已确认'));
    }
    await p.click('#tabbar [data-page=me]');
    const backup=JSON.parse(await download(p,'#btn-export-all'));
    assert.deepEqual(backup.records[0].supportEdits,edited.stored);
    const fresh=await tab(b,'me');
    fresh.on('dialog',d=>d.message().includes('覆盖备份')?d.dismiss():d.accept());
    await fresh.setInputFiles('#restore',{name:'records.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
    const row='#history-body [data-load="'+edited.id+'"]';
    await fresh.waitForSelector(row);
    await fresh.reload();
    await fresh.click(row);
    const restored=await review(fresh);
    assert.equal(restored.count,1);
    assert.deepEqual(restored.stored,edited.stored);
    assert.equal(restored.stats.timing.meanMs,edited.stats.timing.meanMs);
    assert.equal(restored.original,edited.original);
    assert.ok(await fresh.evaluate(async()=>{
      const arc=await import('./js/io/archive.js');
      const record=window.__app.run.saved;
      const stale=structuredClone(record);
      await arc.saveSupportReview(record,[]);
      try{await arc.saveSupportReview(stale,[]);return false;}catch{}
      await arc.remove(record.id);
      try{await arc.saveSupportReview(record,[]);return false;}catch{}
      return !(await arc.openArchive('achen.running.v1')).length;
    }));
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
    console.log('PASS flagged pairs, exclusion, undo, manual boundary, CSV, HTML, Markdown, restore, stale and deleted rows');
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
