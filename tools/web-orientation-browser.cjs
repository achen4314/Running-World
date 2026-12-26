// Use a side-view running fixture (70 frames at 30 Hz, full-body, portrait).
// Generate silent, private copies with identical pixels and different metadata.
const {chromium,webkit}=require('playwright');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {resolve,join}=require('node:path');
const assert=require('node:assert/strict');
const url=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];

(async()=>{
  const dir=mkdtempSync(join(tmpdir(),'runner-direction-'));
  let browser;
  try {
    const transcode=(...args)=>execFileSync(process.env.FFMPEG||'ffmpeg',['-nostdin','-loglevel','error',...args]);
    const input=resolve(process.argv[2]),side=join(dir,'side.mp4'),tag=join(dir,'tagged.mp4');
    transcode('-i',input,'-an','-vf','transpose=2','-c:v','libx264','-crf','18',side);
    transcode('-display_rotation','-90','-i',side,'-an','-c','copy',tag);
    browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
    const p=await browser.newPage({viewport:{width:360,height:812}});
    const failures=[];
    p.on('pageerror',e=>failures.push(e.message));
    p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))failures.push(r.method());});
    p.setDefaultTimeout(150000);
    await p.goto(url+'#run',{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.__app?.page==='run');
    const scan=p.locator('#run-scan');
    const wait=()=>p.waitForFunction(()=>document.querySelector('#run-busy').hidden);
    const records=()=>p.evaluate(async()=>{
      const lib=await import('./js/io/archive.js');
      return (await lib.openArchive('achen.running.v1')).map(r=>[r.capture.turn||0,r.aspect,r.capture.visible]);
    });
    const state=()=>p.evaluate(()=>{
      const {capture,aspect,frames,result}=window.__app.run;
      return {turn:capture?.turn||0,auto:capture?.autoTurn,aspect,n:frames.length,
        time:frames.at(-1).t-frames[0].t,rate:result.metrics.cadence,quality:result.quality.sufficient,
        belt:result.metrics.speedMs,crop:capture?.cropped};
    });
    const rotate=async q=>{
      const details=scan.locator('details');
      if(await details.count() && !(await details.evaluate(el=>el.open)))await details.locator('summary').click();
      await scan.getByLabel('画面方向').selectOption(String(q));
      await scan.getByRole('button',{name:'旋转并识别'}).click();
      await wait();
    };
    await p.evaluate(()=>document.querySelector('#run-belt').value='10.8');
    await p.setInputFiles('#file-video',side);
    await wait();
    const first=await state();
    assert.ok(first.auto && first.turn===1 && first.quality,JSON.stringify(first));
    assert.equal(first.belt,3);
    assert.equal(first.n,70);
    assert.ok(Math.abs(first.time-2300)<=1);
    assert.equal(first.aspect,9/16);
    await p.waitForFunction(()=>parseFloat(document.querySelector('#run-stage').style.aspectRatio)<.7);
    assert.deepEqual(await records(),[[1,9/16,70]]);
    await scan.getByRole('button',{name:'查看报告'}).click();
    assert.match(await p.locator('#report-print').innerText(),/自动向右转 90°/);
    await p.click('#tabbar [data-page=run]');
    await rotate(0);
    assert.equal((await state()).turn,0);
    assert.equal((await records()).length,1);
    await rotate(1);
    const again=await state();
    assert.equal(again.auto,false);
    assert.equal(again.belt,3);
    assert.equal(again.turn,1);
    assert.ok(again.quality);
    assert.equal((await records()).length,1);
    assert.equal(await scan.getByRole('button',{name:'保存本段'}).count(),0);
    console.log('PASS automatic rotation, report, manual undo, calibration and duplicate prevention');
    await scan.getByRole('button',{name:'框选人物'}).click();
    const dialog=p.locator('.scan-focus');
    await dialog.locator('.scan-primary:enabled').waitFor();
    const shape=await dialog.locator('.scan-frame').evaluate(el=>{
      const frame=el.getBoundingClientRect(),img=el.querySelector('video,canvas').getBoundingClientRect();
      return [frame.width/frame.height,Math.abs(img.width-frame.width),Math.abs(img.height-frame.height)];
    });
    assert.ok(Math.abs(shape[0]-9/16)<.005 && shape[1]<1 && shape[2]<1,JSON.stringify(shape));
    await dialog.locator('input').nth(1).evaluate(el=>{el.value=.92;el.dispatchEvent(new Event('input'));});
    await dialog.locator('.scan-primary').click();
    await wait();
    const crop=await state();
    assert.ok(crop.crop && crop.turn===1 && crop.quality,JSON.stringify(crop));
    assert.equal(crop.belt,3);
    assert.equal((await records()).length,1);
    await scan.getByRole('button',{name:'恢复全画面'}).click();
    await wait();
    assert.equal((await state()).crop,false);
    assert.equal((await records()).length,1);
    console.log('PASS corrected crop bounds, re-analysis and full-frame recovery');
    await p.setInputFiles('#file-video',tag);
    await wait();
    const normal=await state();
    assert.ok(normal.quality && !normal.turn && !normal.auto && normal.aspect===9/16);
    assert.equal(normal.n,70);
    assert.ok(Math.abs(first.rate-normal.rate)<=2);
    assert.equal((await records()).length,2);
    assert.deepEqual(failures,[]);
    console.log('PASS display metadata applied once, cadence',first.rate,normal.rate);
  }finally{
    await browser?.close();
    rmSync(dir,{force:true,recursive:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
