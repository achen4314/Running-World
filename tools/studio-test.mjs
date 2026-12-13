import assert from 'node:assert/strict';
import {pack,validateBackup} from '../js/io/archive.js';
import {analyzeSession} from '../js/core/analyze.js';
import {normalizeFrames,smoothFrames} from '../js/core/landmarks.js';
import {synthesizeGait,DEMO_PRESETS} from '../js/core/demoGait.js';
import {TEST_DEMOS} from '../js/core/demoTest.js';
import {lifts,analyzeLift} from '../js/core/strength.js';
import {hydrate} from '../js/ui/compare.js';

for(const {params} of Object.values(DEMO_PRESETS)){
  const raw=normalizeFrames(synthesizeGait({...params,seconds:10,fps:30,heightCm:172}).frames);
  const opt={view:params.view,heightCm:172,fps:30,smooth:false};
  const result=analyzeSession(smoothFrames(raw).frames,opt);
  const row={id:'1',at:123,view:params.view,frames:pack(raw),fps:30,height:172};
  const [saved]=validateBackup(JSON.parse(JSON.stringify({app:'Achen Running',records:[row]})),[]);
  const replay=hydrate(saved);
  assert.equal(replay.frames.length,300);
  assert.equal(replay.result.quality.cycles,result.quality.cycles);
  assert.equal(replay.result.score,result.score);
  assert.equal(hydrate({...row,result}).result,result);
  assert.throws(()=>validateBackup({app:'Achen Running',records:[row,row]},[]));
  const hidden=normalizeFrames(raw);
  for(const f of hidden)f.lm[25].v=0;
  assert.equal(analyzeSession(normalizeFrames(hidden),opt).quality.sufficient,false);
}
for(const def of lifts){
  const frames=TEST_DEMOS[def.id]({});
  const result=analyzeLift(frames,def);
  assert.equal(result.reps.length,5);
  assert.ok(result.reps.every(r=>r.up>0 && r.down>0 && r.start<r.peak && r.end>r.peak));
  assert.equal(analyzeLift(frames.map(()=>frames[0]),def).valid,false);
  frames.forEach(f=>{f.lm[13].v=0;f.lm[14].v=0;});
  assert.equal(analyzeLift(frames,def).valid,false);
}
console.log('通过：4 组 300 帧记录往返、质量门槛、重复备份及 3 组力量动作分次检查');
