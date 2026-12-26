// Install a complete release before switching. Only the listed application
// code is cached here. The model loader separately validates and stores weights.
const APP='running-world-web-433';
const assets=[
 'js/core/supportReview.js','js/core/clip.js','js/ui/clip.js','js/core/orientation.js','js/core/comparison.js','css/video.css','js/ui/localReplay.js','js/ui/videoReview.js','vendor/NOTICE.md',
 ...['cameraWorker','cameraLane','codecRuntime','codecWorker','compatDecode','poseEngine','modelAssets','poseGraphs','poseTrack','graphRunner','cpuPose','mediaFrames'].map(n=>'js/io/'+n+'.js'),
 'vendor/media/mediabunny-1.66.8.mjs','vendor/media/hevc-0.2.0.mjs','vendor/media/decoder-1.9.3.mjs',
 'css/first.css','js/core/atlas-map.js',
 'js/ui/assistant.js','js/core/assistant.js','js/core/budget.js','js/core/sets.js','css/journey.css','js/ui/journey.js','js/core/journey.js',
 'js/ui/coach.js','css/lab.css','js/core/lab-data.js','js/core/lab.js','js/ui/lab.js','js/ui/lab-plot.js','js/io/sensors.js',
 'css/system.css','js/ui/pixels.js','js/core/insights.js','js/ui/insights.js','css/performance.css','js/ui/performance.js','js/core/performance.js','css/flow.css','js/core/gym.js','js/ui/gym.js','js/io/gym.js','js/data/back.json','js/data/cardio.json','js/data/chest.json','js/data/full-body.json','js/data/lower-arms.json','js/data/lower-legs.json','js/data/neck.json','js/data/shoulders.json','js/data/upper-arms.json','js/data/upper-legs.json','js/data/waist.json',
 'index.html','open.html','manifest.webmanifest','favicon.svg','icon-192.png','icon-512.png',
 'css/refined.css','js/ui/athlete.js','js/ui/plateReview.js','css/lens.css','js/core/capture.js','js/ui/capture.js','css/app.css','css/studio.css','js/app.js',
 ...['activity','moves','training','analyze','demoGait','demoTest','faults','gait','geom','kinematics','landmarks','loadModel','strength','tests'].map(n=>'js/core/'+n+'.js'),
 ...['archive','poseIO','poseSource'].map(n=>'js/io/'+n+'.js'),
 ...['bench','cloud','trainer','atlas','charts','compare','progress','reportview','sharecard','skeleton'].map(n=>'js/ui/'+n+'.js')
];
const scope=self.registration.scope;
async function fillCache(cache,files,signal){
 const queue=files.slice();
 async function add(){
  while(queue.length){
   const key=new URL(queue.shift(),scope);
   const url=new URL(key);
   const upgrade=!!self.registration.active;
   if(upgrade)url.searchParams.set('release',APP);
   for(let i=0;i<3;i++){
    try{
     const response=await fetch(url,{cache:upgrade||i?'reload':'default',priority:'low',signal});
     if(!response.ok||response.redirected)throw Error('Missing '+key.pathname);
     await cache.put(key,response);
     break;
    }catch(e){
     if(i===2 || signal?.aborted)throw e;
     await new Promise(r=>setTimeout(r,500*(i+1)));
    }
   }
  }
 }
 await Promise.all(Array.from({length:3},add));
}

self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(APP);
 await fillCache(cache,assets);
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys()){
  if(key!==APP && (key.startsWith('running-world-web-')||key==='achen-studio-v4-10-2'||key==='achen-pose-v3'))
   await caches.delete(key);
 }
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const {request}=event;
 if(request.method!=='GET'||!request.url.startsWith(scope))return;
 const path=request.url.slice(scope.length).split(/[?#]/)[0]||'index.html';
 if(!assets.includes(path))return;
 event.respondWith((async()=>{
  const cache=await caches.open(APP).catch(()=>null);
  const key=new URL(path,scope).href;
  const hit=await cache?.match(key).catch(()=>null);
  // The update entry must be able to see the next release on the same URL.
  if(path==='open.html') {
    try {
      const fresh=await fetch(request,{cache:'no-cache'});
      if(fresh.ok&&!fresh.redirected)return fresh;
    } catch { /* cached entry also works without a connection */ }
  }
  if(hit)return hit;
  const response=await fetch(request);
  if(cache&&response.ok&&!response.redirected)await cache.put(key,response.clone()).catch(()=>{});
  return response;
 })());
});

// A controller change must never reload an in-progress analysis. Report the
// actual running worker and check this app's own cache, not another site's.
self.addEventListener('message',event=>{
  const port=event.ports?.[0];
  const repair=event.data==='running-world-repair';
  if((event.data!=='running-world-offline' && !repair) || !port)return;
  event.waitUntil((async()=>{
    try {
      const cache=await caches.open(APP);
      async function missingFiles(){
        const found=new Set((await cache.keys()).map(r=>r.url));
        return assets.filter(p=>!found.has(new URL(p,scope).href));
      }
      let missing=await missingFiles();
      if(repair && missing.length){
        // Never patch a still-running old worker with modules from a new release.
        const controller=new AbortController(), signal=controller.signal;
        const timeout=setTimeout(()=>controller.abort(),24000);
        try{
          const page=await fetch(new URL('index.html',scope),{cache:'reload',signal});
          if(page.ok && !page.redirected && (await page.text()).includes('src="js/app.js?v='+APP.split('-').at(-1)+'"')){
            await fillCache(cache,missing,signal);
          }
        }catch{ /* report only the files that still need to be fetched */ }
        finally{clearTimeout(timeout);}
        missing=await missingFiles();
      }
      port.postMessage({app:APP,missing:missing.length,total:assets.length});
    } catch {port.postMessage({app:APP,missing:null});}
  })());
});
