// One file and decoder per worker. Close the worker to release the heap,
// including on cancellation, a malformed stream or an unresponsive codec.
import { openReader } from './codecRuntime.js';

let reader, width, height, turn, last;
async function init({file,bytes,edge}) {
  let readAt;
  if(typeof FileReaderSync==='function') {
    const source=new FileReaderSync();
    readAt=(offset,n)=>new Uint8Array(source.readAsArrayBuffer(file.slice(offset,offset+n)));
  } else {
    if(file.size>48*1024*1024)throw Error('浏览器不支持分段读取此文件');
    const all=new Uint8Array(await file.arrayBuffer());
    readAt=(offset,n)=>all.subarray(offset,offset+n);
  }
  reader=await openReader(bytes,file.size,readAt,edge);
  width=reader.width();
  height=reader.height();
  turn=reader.turn();
  if(reader.read(0)!==1)throw Error('首帧不可用');
  last=reader.pts();
  send({duration:reader.duration(),origin:reader.origin(),width,height,turn});
}

function send(meta={}) {
  const at=reader.rgba();
  const pixels=reader.memory.buffer.slice(at,at+width*height*4);
  postMessage({...meta,t:last,span:reader.frame_span(),pixels},[pixels]);
}

self.onmessage=async({data})=>{
  try {
    if(data.file)return await init(data);
    const target=data.seek;
    if(Number.isFinite(target)) {
      if(target===last)return send();
      if(target<last || target-last>3) {
        if(reader.seek(target)<0)throw Error('无法定位此帧');
      }
    }
    const code=reader.read(target??0);
    if(!code)return postMessage({done:true});
    if(code<0)throw Error('读取视频帧失败');
    last=reader.pts();
    send();
  }catch {postMessage({error:true});}
};
