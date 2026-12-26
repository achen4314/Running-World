// APP_URL=http://127.0.0.1:5173/ FFMPEG=ffmpeg node tools/web-clip-browser.cjs runner.mp4 squat.mp4
// Runner A: 191 frames at 30 fps. Squat: 280 frames, five full repetitions.
// Only change PTS, never re-encode. Always use fresh profiles, including restore.
const { chromium,webkit }=require('playwright');
const { execFileSync }=require('node:child_process');
const { readFileSync,mkdtempSync,rmSync }=require('node:fs');
const { tmpdir }=require('node:os');
const { resolve,join }=require('node:path');
const assert=require('node:assert/strict');
const base=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const folder=mkdtempSync(join(tmpdir(),'running-world-clip-'));
const [runner,squat]=process.argv.slice(2).map(file=>resolve(file));
function retime(file,factor,name){
  const dst=join(folder,name+'.mp4');
  execFileSync(process.env.FFMPEG||'ffmpeg',['-nostdin','-loglevel','error','-itsscale',String(factor),'-i',file,
    '-map','0:v:0','-c','copy','-an','-movflags','+faststart',dst]);
  return dst;
}
const errors=[],writes=[];
async function profile(browser,route){
  const p=await browser.newPage({viewport:{width:375,height:812},acceptDownloads:true});
  p.setDefaultTimeout(180000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  p.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method());});
  await p.goto(base+'#'+route,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(page=>window.__app?.page===page,route);
  await p.evaluate(()=>document.querySelector('#onboard button')?.click());
  return p;
}
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const records=p=>p.evaluate(async()=> (await (await import('./js/io/archive.js')).openArchive('achen.running.v1'))
  .map(r=>[r.id,r.capture.slowFactor,r.frames.length,r.result?.reps?.length??0]));
const run=p=>p.evaluate(()=>{
  const r=window.__app.run;
  return {n:r.frames.length,first:r.frames[0].t,last:r.frames.at(-1).t,pts:r.raw.at(-1).t,
    saved:r.saved?.id,rate:r.result.metrics.cadence,time:r.result.metrics.contactTimeMs,
    reused:r.capture.reused,checks:r.result.quality.contactTiming?.count,factor:r.capture.slowFactor};
});
const idle=(p,where='run')=>p.locator('#'+where+'-busy').waitFor({state:'hidden'});
async function download(p,target,name){
  const [dl]=await Promise.all([p.waitForEvent('download'),target.click()]);
  const path=join(folder,name);
  await dl.saveAs(path);
  return path;
}
async function openClip(p,file){
  const picked=p.waitForEvent('filechooser');
  await p.click('[data-clip-open]:visible');
  await (await picked).setFiles(file);
  await p.locator('.clip-editor [data-apply]:enabled').waitFor();
  assert.ok(await p.evaluate(()=>document.querySelector('.clip-editor').scrollWidth<=innerWidth));
}
async function verify(){
  assert.ok(runner && squat,'Supply the running and squat fixtures');
  const half=retime(runner,2,'half'),quarter=retime(runner,4,'quarter'),lift=retime(squat,2,'lift');
  const browser=await (process.env.WEBKIT?webkit.launch():chromium.launch({channel:'chrome'}));
  try{
    const p=await profile(browser,'run');
    const scan=p.locator('#run-scan');
    await p.setInputFiles('#file-video',half);
    await idle(p);
    assert.ok(await p.locator('.clip-check').isVisible());
    assert.ok(await p.locator('#run-to-report').isHidden());
    assert.ok(await p.locator('#run-supports').isHidden());
    assert.doesNotMatch(await p.innerText('#run-summary'),/spm|ms/);
    assert.equal((await records(p)).length,0);
    await p.click('#btn-quick-report');
    assert.equal(await p.evaluate(()=>window.__app.page),'run');
    await button(scan,'调整片段').click();
    await p.locator('[data-apply]:enabled').waitFor();
    await p.fill('[data-last]','0');
    assert.equal(await p.locator('[data-apply]').isDisabled(),true);
    await p.click('.clip-editor [data-close]');
    assert.ok(await button(scan,'确认原速并保存').isVisible());
    assert.equal((await records(p)).length,0);
    await button(scan,'调整片段').click();
    await p.locator('[data-apply]:enabled').waitFor();
    await p.selectOption('.clip-editor select','2');
    await p.click('[data-apply]');
    await idle(p);
    assert.equal((await records(p)).length,0);
    await button(scan,'保存本段').click();
    await idle(p);
    const saved=await run(p);
    assert.equal(saved.n,191);
    assert.equal(saved.reused,true);
    assert.equal(saved.pts,saved.last*2);
    assert.ok(Math.abs(saved.rate-143)<=2);
    assert.ok(Math.abs(saved.time-251)<8);
    assert.ok(saved.checks>=14);
    assert.equal((await records(p)).length,1);
    await p.click('#run-supports summary');
    await p.locator('#run-supports button').nth(2).click();
    await p.waitForFunction(()=>{
      const r=window.__app.run,v=document.querySelector('#run-video');
      return !v.seeking && Math.abs(1000*v.currentTime-2*r.frames[r.idx].t)<3;
    },null,{timeout:8000});
    await scan.locator('details summary').click();
    const pose=await download(p,button(scan,'导出本段关节数据'),'pose.json');
    const native=JSON.parse(readFileSync(pose));
    assert.equal(native.frames.at(-1).t,saved.pts);
    assert.equal(native.meta.capture.slowFactor,2);
    await button(scan,'查看报告').click();
    assert.match(await p.innerText('#report-print'),/已校正 2 倍慢放/);
    const md=readFileSync(await download(p,p.locator('#btn-md'),'review.md'),'utf8');
    assert.match(md,/已校正 2 倍慢放/);
    assert.ok(md.includes(Math.round(saved.time)+' ms'));
    await p.click('#tabbar [data-page=run]');
    await p.setInputFiles('#file-pose',pose);
    await p.waitForFunction(()=>window.__app.run.source==='import');
    const recomputed=await run(p);
    assert.equal(recomputed.rate,saved.rate);
    assert.equal(recomputed.time,saved.time);
    assert.equal(recomputed.pts,saved.pts);
    assert.equal((await records(p)).length,1);
    console.log('PASS slow clock, correction, source seek, report, Markdown, joint round trip',saved.n,saved.rate,saved.time,saved.checks);

    await openClip(p,quarter);
    await p.fill('[data-first]','2');
    await p.fill('[data-last]','22');
    await p.selectOption('.clip-editor select','4');
    await p.click('[data-apply]');
    await idle(p);
    const portion=await run(p);
    assert.ok(portion.first>=500 && portion.last<5500);
    assert.ok(Math.abs(portion.rate-143)<=4);
    assert.equal(portion.n,150);
    await button(scan,'框选人物').click();
    await p.locator('dialog.scan-focus .scan-primary:enabled').waitFor();
    const bounds=await p.locator('dialog.scan-focus input').first().evaluate(el=>[+el.min,+el.max,+el.value]);
    assert.ok(bounds[0]===2 && bounds[1]<22 && bounds[1]>21 && bounds[2]===2);
    await p.click('dialog.scan-focus header button');
    assert.equal((await records(p)).length,1);
    await button(scan,'保存本段').click();
    const selected=await run(p);
    assert.equal((await records(p)).length,2);
    await p.click('#tabbar [data-page=me]');
    await p.click('#btn-open-cmp');
    const phase=await p.innerText('#cmp-sub');
    assert.match(phase,/脚触地对齐|按各自全程/);
    const compare=await p.evaluate(async()=>{
      const c=window.__app.cmp,{frameIndexAt}=await import('./js/ui/compare.js');
      return [c.a,c.b].map((s,i)=>{
        const cy=c.cycles?.[i?'b':'a']??null;
        const from=frameIndexAt(s,0,cy),to=frameIndexAt(s,100,cy);
        return [from,to,s.frames[to].t-s.frames[from].t,cy?.side];
      });
    });
    if(phase.includes('对齐')){
      assert.ok(compare.every(([i,j,ms])=>i>0 && j>i && ms>=600 && ms<=1100));
      assert.equal(compare[0][3],compare[1][3]);
    }else assert.ok(compare.every(([i,,ms])=>i===0 && ms>4500));
    console.log('PASS 4x trim and compare',portion.n,portion.rate,phase,compare);
    await p.click('#tabbar [data-page=test]');
    await p.locator('[data-test=airSquat]').click();
    await openClip(p,lift);
    await p.selectOption('.clip-editor select','2');
    await p.click('[data-apply]');
    await idle(p,'test');
    const test=p.locator('#test-scan');
    assert.equal(await p.evaluate(()=>window.__app.test.result.reps?.length),5);
    assert.equal((await records(p)).length,2);
    await button(test,'保存本段').click();
    await p.click('[data-rep="2"]');
    await p.waitForFunction(()=>{
      const t=window.__app.test,v=document.querySelector('#test-video');
      return t.idx===t.result.reps[2].peak && !v.seeking && Math.abs(1000*v.currentTime-2*t.frames[t.idx].t)<3;
    },null,{timeout:8000});
    await button(test,'查看报告').click();
    assert.match(await p.innerText('#report-print'),/已校正 2 倍慢放/);
    await p.click('#tabbar [data-page=me]');
    const ids=await records(p);
    assert.equal(ids.length,3);
    assert.equal(ids.filter(r=>r[3]===5).length,1);
    const dump=await download(p,p.locator('#btn-export-all'),'records.json');
    const copy=JSON.parse(readFileSync(dump));
    assert.equal(copy.records.length,3);
    assert.ok(!JSON.stringify(copy).includes('blob:'));
    assert.ok(copy.records.some(row=>row.id===selected.saved && row.frames[0].t===portion.first*4));
    console.log('PASS squat 5 reps, original peak time, report and three-record backup');
    await p.close();

    const fresh=await profile(browser,'me');
    assert.deepEqual(await records(fresh),[]);
    fresh.on('dialog',d=>d.message().includes('覆盖备份')?d.dismiss():d.accept());
    await fresh.setInputFiles('#restore',dump);
    await fresh.locator('#history-body [data-load]').first().waitFor({timeout:15000});
    assert.deepEqual((await records(fresh)).sort(),ids.sort());
    await fresh.reload();
    await fresh.locator('#history-body [data-load="'+saved.saved+'"]').first().click();
    const restored=await run(fresh);
    assert.equal(restored.rate,saved.rate);
    assert.equal(restored.time,saved.time);
    assert.equal(restored.pts,saved.pts);
    assert.equal(restored.last,saved.last);
    assert.equal(restored.factor,2);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    console.log('PASS isolated restore, reload, correct clock, identical metrics, no uploads');
  } finally {await browser.close();}
}
verify().finally(()=>rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
