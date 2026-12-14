import {interiorAngle,median,mean,smoothArray} from './geom.js';

export const lifts=[
  {id:'press',name:'哑铃推举',view:'frontal',desc:'左右肘角、推起与回落时间'},
  {id:'curl',name:'哑铃弯举',view:'sagittal',desc:'屈肘幅度、手腕轨迹和节奏'},
  {id:'row',name:'哑铃划船',view:'sagittal',desc:'拉起幅度、左右肘角与节奏'}
].map(d=>({...d,duration:15,cue:(d.view==='frontal'?'正面':'侧面')+'固定机位，让肩、肘、腕和全身入镜，录制连续的完整动作。'}));

export function analyzeLift(frames,def) {
  const arms=[0,1].map(s=>frames.map(({lm})=>{
    const pts=[lm[11+s],lm[13+s],lm[15+s]];
    return pts.every(p=>p.v>=.35)?interiorAngle(...pts):NaN;
  }));
  const visible=arms.map(a=>a.filter(Number.isFinite).length/a.length);
  const side=visible[0]>=visible[1]?0:1;
  const signal=smoothArray(arms[side],3).map(a=>def.id==='press'?a:180-a);
  const reps=[];
  // Hysteresis separates the return position, active phase and peak.
  let start=-1,peak=-1;
  const seconds=(i,j)=>(frames[j].t-frames[i].t)/1000;
  const low=def.id==='press'?110:35,high=def.id==='press'?150:70;
  signal.forEach((v,i)=>{
    if(!Number.isFinite(arms[side][i]) || (i&&seconds(i-1,i)>.35)){start=peak=-1;return;}
    if(v<=low){
      if(peak>=0 && seconds(start,i)>.35){
        const arc=signal[peak]-Math.max(signal[start],v);
        let a=peak,b=peak;
        while(a>start&&signal[a-1]>=signal[peak]-5)a--;
        while(b<i&&signal[b+1]>=signal[peak]-5)b++;
        const score=Math.round(Math.min(100,100*arc/(def.id==='press'?60:85)));
        reps.push({start,peak,end:i,arc,up:seconds(start,a),hold:seconds(a,b),down:seconds(b,i),score});
      }
      start=i;peak=-1;
    } else if(start>=0&&v>=high&&(peak<0||v>signal[peak])) peak=i;
  });
  const valid=reps.length>0&&visible[side]>=.65;
  const score=valid?mean(reps.map(r=>r.score)):NaN;
  const metric=(label,value,unit,note)=>({label,value,unit,note,ref:'本次记录',level:'good',info:true});
  const agg=k=>median(reps.map(r=>r[k]));
  return {name:def.name,type:def.id,view:def.view,createdAt:Date.now(),score,valid,reps,side,
    level:valid?'good':'warn',levelText:valid?'动作幅度参考分':'请重新拍摄',
    summary:valid?`识别到 ${reps.length} 次完整动作，按${side?'右':'左'}侧肘角计算。点击下方次数可定位动作。`:'未识别到完整动作或可见率不足，试着保持手臂全程入镜。',
    cause:'根据二维肩、肘、腕估计。每次分数按识别区间内肘角变化相对参考幅度（推举 60°，弯举与划船 85°）计算，最高 100。轨迹跟踪手腕，未测量器械速度或负重。',
    metrics:[metric('完整次数',reps.length,'次','完整抬起及回落'),metric('角度变化',agg('arc'),'°','各次中位数'),metric('抬起时间',agg('up'),'秒','各次中位数'),metric('回落时间',agg('down'),'秒','各次中位数')],
    chart:{title:'双侧肘关节角度',unit:'°',series:arms.map((values,i)=>({values,label:i?'右肘':'左肘',color:i?'#ac86ee':'#439ff7'}))}};
}

export function liftDemo(frames,id){
  return frames.map((f,i)=>{
    const lm=f.lm.map(p=>({...p}));
    const phase=(1-Math.cos(2*Math.PI*i/60))/2;
    for(const s of [0,1]){
      const sign=s?1:-1,sh=lm[11+s];
      const u=id==='press'?Math.PI*(.48+.5*phase):id==='row'?phase*.96:0;
      const elbowAngle=id==='press'?85+87*phase:174-124*phase;
      const next=(p,a)=>({...p,x:p.x+sign*.115*Math.sin(a),y:p.y+.115*Math.cos(a),v:.99});
      lm[11+s].v=.99;
      lm[13+s]=next(sh,u);
      lm[15+s]=next(lm[13+s],u+(id==='row'?-1:1)*(Math.PI-elbowAngle*Math.PI/180));
    }
    return {...f,lm};
  });
}
