// The live file never enters the saved session. Only when native playback
// fails, provide the renderer with an original image for the requested PTS.
// Hold the display clock while decoding to avoid overlaying stale pixels.
export function localReplay({refresh,failure}) {
  let source, session;
  function suspend() {
    session?.ctl.abort();
    session=null;
  }
  function clear(){
    suspend();
    source=null;
  }
  function bind(file,url,decoder){
    clear();
    source={file,url,decoder,active:false};
  }
  function activate(url){
    if(!source || url!==source.url)return false;
    source.active=true;
    return true;
  }
  function create() {
    const ctl=new AbortController();
    const canvas=document.createElement('canvas');
    const open=async()=>{
      const {file,decoder}=source;
      if(decoder==='compat') {
        const {compatiblePreview}=await import('../io/compatDecode.js');
        return compatiblePreview(file,ctl.signal);
      }
      const {previewTrack}=await import('../io/mediaFrames.js');
      return previewTrack(file,ctl.signal);
    };
    return {ctl,canvas,ready:open(),time:-1,target:-1,loading:false};
  }
  function frame(t) {
    if(!source?.active)return null;
    const s=session??=create();
    if(s.time===t && !s.loading)return s.canvas;
    s.target=t;
    if(!s.loading) {
      s.loading=true;
      s.ready.then(async reader=>{
        do {
          if(s!==session)return;
          const target=s.target;
          // Stored joint timestamps are rounded to the nearest millisecond.
          const when=Math.min(reader.end-0.0001,Math.max(reader.first,(target+0.51)/1000));
          await reader.show(when,s.canvas);
          s.time=target;
        } while(s.target!==s.time);
        if(s!==session)return;
        s.loading=false;
        refresh(s.canvas);
      }).catch(()=>{
        if(s!==session)return;
        clear();
        failure();
      });
    }
    return undefined;
  }
  return {bind,activate,frame,suspend,clear,get waiting(){return !!session?.loading;}};
}
