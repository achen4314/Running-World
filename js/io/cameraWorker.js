// Classic worker: the pose runtime may use importScripts for its verified
// WebAssembly loader. We only use already-verified local weights.
let model,canvas;
self.onmessage=async({data})=>{
  try {
    if(data.model) {
      const {openCameraModel}=await import('./poseEngine.js');
      model=await openCameraModel(data.model);
      self.postMessage({ready:true});
      return;
    }
    const {image,ms}=data;
    if(!canvas)canvas=new OffscreenCanvas(image.width,image.height);
    canvas.getContext('2d',{willReadFrequently:true}).putImageData(image,0,0);
    const result=model.detectForVideo(canvas,ms);
    self.postMessage({ms,landmarks:result.landmarks});
  }catch{self.postMessage({failed:true});}
};
