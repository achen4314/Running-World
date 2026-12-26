// Feed a local side-view runner clip (at least 2.5 s). Only generated,
// silent transcodes enter the isolated browser, never a real account.
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {resolve,join}=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const root=(process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0];
const clips=[
  ['sample.avi','mjpeg','-q:v','3'],
  ['sample.flv','libx264','-crf','19'],
  ['sample.wmv','wmv2','-q:v','3'],
  ['legacy.mp4','mpeg4','-q:v','2'],
  ['broadcast.ts','libx264','-crf','19'],
  ['modern.mp4','libx264','-crf','19'],
];
(async()=>{
  const dir=mkdtempSync(join(tmpdir(),'running-world-'));
  const errors=[],uploads=[];
  let browser;
  try {
    for(const [name,codec,...args] of clips){
      execFileSync(process.env.FFMPEG||'ffmpeg',[
        '-nostdin','-loglevel','error','-i',resolve(process.argv[2]),'-map','0:v:0','-map_metadata','-1',
        '-an','-vf','fps=30,scale=360:640:force_original_aspect_ratio=decrease:force_divisible_by=2',
        '-frames:v','70','-c:v',codec,...args,join(dir,name),
      ]);
    }
    browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(180000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{if(!['GET','HEAD'].includes(req.method()))uploads.push(req.method());});
    await page.addInitScript(()=>{
      const draw=CanvasRenderingContext2D.prototype.drawImage;
      window.imageFrames=0;
      CanvasRenderingContext2D.prototype.drawImage=function(src,...args){
        if(this.canvas.id==='run-canvas' && src instanceof HTMLCanvasElement && src.width>=200)window.imageFrames++;
        return draw.call(this,src,...args);
      };
    });
    await page.goto(root+'#run',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__app?.page==='run');
    await page.evaluate(()=>document.querySelector('#onboard button')?.click());
    const read=async name=>{
      await page.setInputFiles('#file-video',join(dir,name));
      await page.waitForFunction(()=>document.querySelector('#run-busy').hidden);
      const row=await page.evaluate(()=>{
        const {source,label,capture,frames,result}=window.__app.run;
        return {source,label,capture,first:frames[0]?.t,last:frames.at(-1)?.t,
          sufficient:result.quality.sufficient,rate:result.metrics.cadence,
          scan:document.querySelector('#run-scan').innerText.slice(0,95)};
      });
      assert.equal(row.label,name,row.scan);
      assert.equal(row.source,'video');
      assert.equal(row.capture.sampled,70,row.scan);
      assert.ok(row.capture.visible>=64,row.scan);
      assert.ok(Math.abs(row.capture.totalMs-2333)<5,row.scan);
      assert.ok(row.first<160 && row.last>2150 && row.last<=2301,row.scan);
      assert.ok(row.sufficient);
      assert.ok(Number.isFinite(row.rate));
      if(name==='broadcast.ts')assert.ok(row.capture.ptsOriginMs>1000);
      console.log('PASS',name,row.capture.decoder,row.capture.visible,row.capture.totalMs,row.rate);
    };
    for(const [name] of clips){
      await read(name);
      if(name!=='sample.wmv')continue;
      for(const value of [820,300,0,990]){
        const before=await page.evaluate(()=>window.imageFrames);
        await page.locator('#run-scrub').evaluate((el,v)=>{el.value=v;el.dispatchEvent(new Event('input'));},value);
        await page.waitForFunction(n=>window.imageFrames>n,before,{timeout:10000});
      }
      await page.getByRole('button',{name:'框选人物'}).click();
      await page.locator('.scan-focus .scan-primary:enabled').waitFor();
      await page.locator('.scan-focus input').first().evaluate(el=>{
        el.value=1.6;el.dispatchEvent(new Event('input'));
      });
      await page.locator('.scan-focus .scan-primary:enabled').waitFor();
      assert.ok(await page.locator('.scan-frame canvas').evaluate(c=>c.height>400&&c.width>=200));
      await page.locator('.scan-focus header button').click();
      await page.locator('#run-scan').getByRole('button',{name:'查看报告'}).click();
      assert.match(await page.locator('#report-print').innerText(),/识别 \d+\/70/);
      await page.click('#tabbar [data-page="run"]');
      console.log('PASS compatible image replay, reverse seeking, preview and report');
    }
    const rows=await page.evaluate(async()=>await (await import('./js/io/archive.js')).openArchive('achen.running.v1'));
    assert.equal(rows.length,clips.length);
    assert.ok(rows.every(x=>!x.video&&!x.file&&!x.mediaUrl));
    assert.deepEqual(errors,[]);
    assert.deepEqual(uploads,[]);
    console.log('PASS isolated local records without video uploads');
  } finally {
    await browser?.close();
    rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exit(1);});
