// Dedicated pose processing lets the camera keep sampling the plate while a
// slower device checks the athlete. Never queue multiple inference requests.
export function cameraLane(model) {
  if(!['full','lite'].includes(model)||typeof Worker==='undefined'||
     typeof OffscreenCanvas==='undefined')return null;
  let worker;
  try {worker=new Worker(new URL('./cameraWorker.js',import.meta.url));}
  catch {return null;}
  let ready=false,pending;
  let timer=setTimeout(close,5000);
  function close(){
    clearTimeout(timer);
    worker?.terminate();
    worker=null;
    ready=false;
    pending?.reject(Error('后台取景已关闭'));
    pending=null;
  }
  worker.onerror=close;
  worker.onmessage=({data})=>{
    if(data.failed)return close();
    if(data.ready){clearTimeout(timer);ready=true;return;}
    if(!pending||data.ms!==pending.ms||!Array.isArray(data.landmarks))return close();
    clearTimeout(timer);
    pending.resolve(data);
    pending=null;
  };
  worker.postMessage({model});
  return {
    close,
    get ready(){return ready;},
    infer(image,ms){
      return new Promise((resolve,reject)=>{
        if(!ready||pending)return reject(Error('后台取景繁忙'));
        pending={ms,resolve,reject};
        timer=setTimeout(close,1200);
        // Keep a copy for motion detection and same-frame recovery.
        worker.postMessage({image,ms});
      });
    },
  };
}
