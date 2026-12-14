const APP='achen-studio-v4-10-2';
const VENDOR='achen-pose-v3';
const assets=[
 'css/first.css','js/core/atlas-map.js',
 'js/ui/assistant.js','js/core/assistant.js','js/core/budget.js','js/core/sets.js','css/journey.css','js/ui/journey.js','js/core/journey.js',
 'js/ui/coach.js','css/lab.css','js/core/lab-data.js','js/core/lab.js','js/ui/lab.js','js/ui/lab-plot.js','js/io/sensors.js',
 'css/system.css','js/ui/pixels.js','js/core/insights.js','js/ui/insights.js','css/performance.css','js/ui/performance.js','js/core/performance.js','css/flow.css','js/core/gym.js','js/ui/gym.js','js/io/gym.js','js/data/back.json','js/data/cardio.json','js/data/chest.json','js/data/full-body.json','js/data/lower-arms.json','js/data/lower-legs.json','js/data/neck.json','js/data/shoulders.json','js/data/upper-arms.json','js/data/upper-legs.json','js/data/waist.json',
 'index.html','manifest.webmanifest','favicon.svg','icon-192.png','icon-512.png',
 'css/refined.css','js/ui/athlete.js','js/ui/plateReview.js','css/lens.css','js/core/capture.js','js/ui/capture.js','css/app.css','css/studio.css','js/app.js',
 ...['activity','moves','training','analyze','demoGait','demoTest','faults','gait','geom','kinematics','landmarks','loadModel','strength','tests'].map(n=>'js/core/'+n+'.js'),
 ...['archive','poseIO','poseSource'].map(n=>'js/io/'+n+'.js'),
 ...['bench','cloud','trainer','atlas','charts','compare','progress','reportview','sharecard','skeleton'].map(n=>'js/ui/'+n+'.js')
];
const scope=self.registration.scope;
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(APP);
 await cache.addAll(assets.map(path=>new Request(new URL(path,scope),{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('achen-studio-')&&key!==APP)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const {request}=event;
 if(request.method!=='GET'||!request.url.startsWith(scope))return;
 const path=request.url.slice(scope.length).split(/[?#]/)[0]||'index.html';
 const vendor=path.startsWith('vendor/');
 if(!vendor&&!assets.includes(path))return;
 event.respondWith((async()=>{
  const cache=await caches.open(vendor?VENDOR:APP);
  const key=new URL(path,scope).href;
  const hit=await cache.match(key);
  if(vendor&&hit)return hit;
  try{
   const res=await fetch(request);
   if(!res.ok&&hit)return hit;
   if(res.ok)await cache.put(key,res.clone()).catch(()=>{});
   return res;
  }catch{return hit||Response.error();}
 })());
});
