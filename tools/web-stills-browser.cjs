// Use a single-runner side view with 5+ seconds of continuous motion.
// APP_URL=... FFMPEG=... node tools/web-stills-browser.cjs <video>
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {resolve,join}=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
(async()=>{
  const dir=mkdtempSync(join(tmpdir(),'running-world-stills-'));
  const errors=[],writes=[];
  let browser;
  try {
    for(const [n,fps] of [[25,5],[10,30],[1,30],[150,30]]) {
      execFileSync(process.env.FFMPEG||'ffmpeg',[
        '-nostdin','-loglevel','error','-i',resolve(process.argv[2]),'-map','0:v:0','-map_metadata','-1',
        '-an','-vf','fps='+fps,'-frames:v',String(n),'-c:v','libx264','-crf','16','-pix_fmt','yuv420p',join(dir,n+'.mp4'),
      ]);
    }
    browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
    const p=await browser.newPage({viewport:{width:350,height:780}});
    p.setDefaultTimeout(150000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))writes.push(r.method());});
    await p.goto((process.env.APP_URL||'http://127.0.0.1:5173/').split('#')[0]+'#run',{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.__app?.page==='run');
    const ids=()=>p.evaluate(async()=>{
      const store=await import('./js/io/archive.js');
      return (await store.openArchive('achen.running.v1')).map(x=>x.id);
    });
    const input=async(where,n)=>{
      await p.setInputFiles('#file-video',join(dir,n+'.mp4'));
      await p.waitForFunction(w=>document.querySelector('#'+w+'-busy').hidden,where);
    };
    async function inspect(where,n) {
      await input(where,n);
      const scan=p.locator('#'+where+'-scan');
      const notes=await scan.innerText();
      assert.ok(notes.includes('识别 '+n+'/'+n+' 帧'),notes);
      assert.equal(await scan.locator('[role=alert]').count(),0);
      assert.doesNotMatch(notes,/保存本段|查看报告|测速结果/);
      assert.equal(await p.locator('#'+where+'-stage').isVisible(),false);
      assert.equal(await p.locator(where==='test'?'#test-result':'#run-summary').isVisible(),false);
      const slider=scan.getByLabel('选择已识别画面');
      assert.equal(await slider.inputValue(),'0');
      assert.equal(await slider.isDisabled(),n===1);
      assert.equal(await scan.getByText('上一帧',{exact:true}).isDisabled(),true);
      await scan.getByText('原片叠加',{exact:true}).waitFor({timeout:30000});
      assert.match(await scan.locator('.still-values').innerText(),/\d+°/);
      if(n>1){
        await scan.getByText('下一帧',{exact:true}).click();
        assert.equal(await slider.inputValue(),'1');
        await slider.press('End');
        assert.equal(await slider.inputValue(),String(n-1));
        assert.equal(await scan.getByText('下一帧',{exact:true}).isDisabled(),true);
        await scan.getByText('原片叠加',{exact:true}).waitFor();
        if(n===25)assert.match(await scan.innerText(),/4\.800 秒/);
      }
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      console.log('PASS '+where+' '+n+' observations, timestamp, angle and image, previous values hidden');
    }
    await inspect('run',25);
    assert.deepEqual(await ids(),[]);
    await p.click('#tabbar [data-page=me]');
    await p.click('#tabbar [data-page=run]');
    await p.locator('#run-scan').getByText('上一帧',{exact:true}).click();
    assert.equal(await p.locator('#run-scan input').inputValue(),'23');
    await p.locator('#run-scan').getByText('返回示例').click();
    assert.equal(await p.locator('#run-stage').isVisible(),true);
    await inspect('run',1);
    await input('run',150);
    await p.waitForFunction(()=>!!window.__app.run.saved);
    const stored=await ids();
    assert.equal(stored.length,1);
    assert.equal(await p.locator('#run-stage').isVisible(),true);
    await inspect('run',10);
    await p.locator('#run-scan').getByText('返回上次结果').click();
    assert.equal(await p.evaluate(()=>window.__app.run.saved.id),stored[0]);
    assert.equal(await p.locator('#run-summary').isVisible(),true);
    await p.click('#tabbar [data-page=test]');
    await p.locator('[data-test=airSquat]').click();
    await inspect('test',25);
    await p.click('#test-back');
    await p.locator('[data-test=airSquat]').click();
    await inspect('test',10);
    await p.locator('#test-scan').getByText('返回示例').click();
    assert.equal(await p.locator('#test-stage').isVisible(),true);
    assert.deepEqual(await ids(),stored);
    assert.deepEqual(errors,[]);
    assert.deepEqual(writes,[]);
    console.log('PASS exits, original history retained, no camera or video upload required');
  }finally{
    if(browser)await browser.close();
    rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
