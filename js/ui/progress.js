import { matchedRuns } from '../core/comparison.js';
const dateKey = d => new Date(d).toLocaleDateString('sv-SE');
let month = new Date(), filter='', range=0, metric='score', view='';
month.setDate(1);
const options = (map,v) => Object.entries(map).map(([k,label])=>`<option value="${k}" ${k==v?'selected':''}>${label}</option>`).join('');
export function progress(box, sessions, render, trend) {
  const y=month.getFullYear(), m=month.getMonth(), days=new Date(y,m+1,0).getDate();
  const runs=sessions.filter(r=>r.kind!=='test');
  const filtered=runs.filter(r=>(!range || Date.now()-r.at<range*86400000) && (!view||r.view===view) && Number.isFinite(r[metric]));
  const data=matchedRuns(filtered,metric);
  const labels={score:'跑姿参考分',cadence:'步频',kli:'膝负荷估算'};
  const counts=new Map();
  sessions.forEach(r=>counts.set(dateKey(r.at),(counts.get(dateKey(r.at))||0)+1));
  const dateButtons=Array.from({length:days},(_,i)=>{
    const key=dateKey(new Date(y,m,i+1)), n=counts.get(key);
    return `<button data-day="${key}" ${n?'':'disabled'} class="${key===filter?'chosen':''}" aria-label="${key}，${n||0} 条">${i+1}${n?'<i></i>':''}</button>`;
  });
  box.innerHTML=`<div class="card panel" id="calendar">
    <div class="flex"><button data-month="-1" aria-label="上月">‹</button><b>${y} 年 ${m+1} 月</b><button data-month="1" aria-label="下月">›</button>
    <button class="link-btn" data-day="">全部 · ${sessions.length} 条</button></div>
    <div class="calendar">${[...'一二三四五六日'].map(x=>'<span>'+x+'</span>').join('')}${'<span></span>'.repeat((month.getDay()+6)%7)}${dateButtons.join('')}</div>
    <small>${filter?filter+' · 点击日期取消筛选':'圆点表示有跑步或动作测试记录'}</small></div>
    <div class="card panel" id="trend"><div class="flex">
    <select aria-label="趋势指标">${options(labels,metric)}</select>
    <select aria-label="机位">${options({'':'全部机位',frontal:'正面',sagittal:'侧面',oblique:'斜向'},view)}</select>
    <select aria-label="时间范围">${options({7:'7 天',30:'30 天',90:'90 天',365:'一年',0:'全部时间'},range)}</select></div>
    ${data.length>1?trend(data,metric,labels[metric]):'<p class="empty">同一条件下至少需要两条跑步记录才能显示趋势。</p>'}
    <small>${filtered.length>data.length?'本次有 '+(filtered.length-data.length)+' 条条件不符，仍可从历史查看。':''}按最近一条可用记录匹配机位、版本和已填跑速。</small></div>`;
  box.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{filter=filter===b.dataset.day?'':b.dataset.day; render();});
  box.querySelectorAll('[data-month]').forEach(b=>b.onclick=()=>{month.setMonth(month.getMonth()+Number(b.dataset.month));filter='';render();});
  const [a,b,c]=box.querySelectorAll('select');
  box.onchange=()=>{metric=a.value;view=b.value;range=Number(c.value);render();};
  if(!sessions.some(r=>dateKey(r.at)===filter)) filter='';
  return sessions.filter(r=>!filter||dateKey(r.at)===filter);
}
export function paired(box, runs, current, open) {
  box.innerHTML='';
  if(!current?.quality.sufficient || current.source==='demo')return;
  const opposite=current.view==='frontal'?'sagittal':'frontal';
  const candidates=runs.filter(x=>x.view===opposite && x.result?.quality.sufficient);
  const card=document.createElement('div');
  card.className='card panel';box.append(card);
  card.innerHTML='<h3>双视角报告</h3><p>选择同一次训练、相同配速的另一段视频。各机位独立计算。</p>';
  if(!candidates.length){
    const b=document.createElement('button');b.className='btn';b.textContent='补充'+(opposite==='frontal'?'正面':'侧面')+'视频';b.onclick=()=>open(opposite);card.append(b);return;
  }
  const sel=document.createElement('select'), output=document.createElement('div');
  sel.add(new Option('选择另一条记录',''));
  candidates.forEach((r,i)=>sel.add(new Option(new Date(r.at).toLocaleString('zh-CN')+' · '+r.label,i)));
  card.append(sel,output);
  sel.onchange=()=>{
    if(sel.value===''){output.innerHTML='';return;}
    const other=candidates[sel.value].result;
    const [f,s]=current.view==='frontal'?[current,other]:[other,current];
    const deg=n=>Number.isFinite(n)?n.toFixed(1)+'°':'—';
    output.innerHTML=[['正面 · 膝内扣',f.metrics.valgusDeg],['正面 · 骨盆下沉',f.metrics.pelvicDropDeg],[(s.view==='oblique'?'斜向':'侧面')+' · 触地足角',s.metrics.footStrikeAngle],['躯干前倾',s.metrics.trunkLeanTD]].map(([l,n])=>`<div class="sum-row">${l}<b>${deg(n)}</b></div>`).join('');
  };
}
