// A review is a second reading of the observed video frames. The original
// detections, model score and joint positions are immutable. Times supplied
// to this module are milliseconds on the movement clock (not playback PTS).
import {sourceTime} from './clip.js';
import {supportTiming} from './gait.js';

export function measuredContacts(result) {
  return (result?.contacts||[]).filter(c=>c.measured && !c.partial);
}

// A left/right hand-off between adjacent samples can split one stance.
// Bypass this guard unless the independent ankle rhythm was measurable.
// 60% is a review threshold, not a physiological limit or an automatic merge.
export function uncertainPairs(items,rhythm,frames){
  const flagged=new Set();
  if(!(rhythm?.fit>.43 && rhythm.rate>=90 && rhythm.rate<=300))return flagged;
  const shortStep=.6*60000/rhythm.rate;
  for(let i=1;i<items.length;i++) {
    const a=items[i-1],b=items[i];
    // Use the shortest separation consistent with the two adjacent-frame
    // brackets. Rounding a touchdown by a frame cannot establish a clean gap.
    const separation=frames[b.tdIdx-1].t-frames[a.tdIdx].t;
    if(a.side!==b.side && b.tdIdx<=a.toIdx+1 && b.tdT>=a.tdT && separation<shortStep){
      flagged.add(i-1);
      flagged.add(i);
    }
  }
  return flagged;
}

export function bracket(frames,first,last) {
  if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last+1>=frames.length||last<first)
    throw Error('至少保留触地前、离地后各一帧');
  const t=i=>frames[i].t;
  for(let i=first;i<=last+1;i++) {
    const dt=t(i)-t(i-1);
    if(!(dt>0&&dt<=160))throw Error('中间缺帧，请另选完整支撑');
  }
  const tdT=(t(first-1)+t(first))/2, toT=(t(last)+t(last+1))/2;
  return {tdIdx:first,toIdx:last,tdT,toT,durMs:toT-tdT,
    lowMs:t(last)-t(first),highMs:t(last+1)-t(first-1)};
}

export function checkSupports(result,frames,edits=[]){
  const items=measuredContacts(result), q=result?.quality;
  const bad=()=>{throw Error('校对记录与原支撑不匹配');};
  if(!Array.isArray(edits)||edits.length>items.length)bad();
  if(!items.length||!q?.contactTiming||items.length!==q.contactTiming.count){
    if(edits.length)bad();
    return null;
  }
  const flags=uncertainPairs(items,q.rhythm,frames);
  if(!flags.size && !edits.length)return null;
  const changes=new Map();
  for(const edit of edits){
    const {index,side,tdIdx,toIdx,first,last,action,at,source}=edit||{};
    const c=items[index];
    if(!Number.isInteger(index)||!c||changes.has(index)||c.side!==side||c.tdIdx!==tdIdx||c.toIdx!==toIdx||
       !Number.isSafeInteger(at)||at<=0||!Number.isFinite(new Date(at).getTime())||
       !['video','joints'].includes(source)||!['take','ignore'].includes(action))bad();
    const clean={index,side,tdIdx,toIdx,action,at,source};
    if(action==='take'){
      const observation=bracket(frames,first,last);
      if(Math.abs(observation.tdT-c.tdT)>300||Math.abs(observation.toT-c.toT)>300)
        throw Error('调整幅度超过 300 毫秒，请核对所选支撑');
      if(observation.durMs<70||observation.durMs>700)throw Error('请选择 70 至 700 毫秒的完整支撑');
      clean.first=first;
      clean.last=last;
    } else if(first!==undefined||last!==undefined)bad();
    changes.set(index,clean);
  }
  let ignored=0,pending=0,manual=0;
  const included=[];
  for(let i=0;i<items.length;i++){
    const edit=changes.get(i);
    if(edit?.action==='ignore'){ignored++;continue;}
    if(!edit && flags.has(i)){pending++;continue;}
    const c=edit?bracket(frames,edit.first,edit.last):items[i];
    const prev=included.at(-1);
    if(prev && (edit||changes.has(prev.index)) && c.tdIdx<=prev.toIdx)
      throw Error('第 '+(prev.index+1)+' 和第 '+(i+1)+' 次重合，请先排除重复段');
    if(edit)manual++;
    included.push({...c,index:i});
  }
  return {version:1,flags:[...flags],pending,ignored,manual,
    timing:supportTiming(included),edits:[...changes.values()].sort((a,b)=>a.index-b.index)};
}

// One display convention shared by the summary, trend, comparison and export.
// Zero accepted events is missing information, never a zero-millisecond step.
export function displayedContact(result) {
  const check=result?.quality?.supportCheck;
  return check ? (check.timing?.meanMs??NaN) : result?.metrics?.contactTimeMs;
}

export function checkText(q){
  const check=q?.supportCheck;
  if(!check)return '';
  const {timing:t,pending,ignored,manual}=check;
  return [t?t.count+' 次纳入 · 均值约 '+Math.round(t.meanMs)+' ms · 帧间范围 '+Math.floor(t.lowMs)+'–'+Math.ceil(t.highMs)+' ms':'暂不显示均值',
    pending?pending+' 次待核对':'',manual?manual+' 次已确认':'',ignored?ignored+' 次已排除':''].filter(Boolean).join(' · ');
}

// Report only the episode boundaries and their provenance. No filename,
// profile, video, landmark coordinates or user-supplied text goes into CSV.
export function reviewCSV(result,frames){
  const {supportCheck:check,capture}=result.quality;
  const changes=new Map(check?.edits?.map(v=>[v.index,v]));
  const flags=new Set(check?.flags);
  const rows=[['序号','状态','原触地后帧(从0起)','原离地前帧','自动估计(ms)','纳入触地后帧','纳入离地前帧',
    '原片触地后(ms)','原片离地前(ms)','动作支撑(ms)','帧间下限(ms)','帧间上限(ms)','校对依据','校对时间(UTC)']];
  measuredContacts(result).forEach((c,i)=>{
    const e=changes.get(i);
    const status=e?(e.action==='take'?'已确认':'已排除'):flags.has(i)?'待核对':'自动纳入';
    const use=e?(e.action==='take'?bracket(frames,e.first,e.last):null):flags.has(i)?null:c;
    const t=idx=>sourceTime(frames[idx].t,capture).toFixed(2);
    rows.push([i+1,status,c.tdIdx,c.toIdx,Math.round(c.durMs),
      ...(use?[use.tdIdx,use.toIdx,t(use.tdIdx),t(use.toIdx),Math.round(use.durMs),Math.floor(use.lowMs),Math.ceil(use.highMs)]:Array(7).fill('')),
      e?(e.source==='video'?'视频':'关节'):'',e?new Date(e.at).toISOString():'']);
  });
  return '\uFEFF'+rows.map(c=>c.join(',')).join('\r\n')+'\r\n';
}
