// SPDX-License-Identifier: LGPL-2.1-or-later
// Minimal WASI host for a single read-only Blob. No paths, file descriptors,
// subprocesses or network are made available to the decoder.
export async function openReader(bytes,size,readAt,edge) {
  let view;
  const data=()=>new DataView(view.memory.buffer);
  const closed=()=>8;  // WASI EBADF
  const wasi={
    environ_sizes_get(count,len) {
      data().setUint32(count,0,true);
      data().setUint32(len,0,true);
      return 0;
    },
    environ_get:()=>0,
    clock_time_get(id,precision,out) {
      const ms=id===0 ? Date.now() : performance.now();
      data().setBigUint64(out,BigInt(Math.round(ms*1e6)),true);
      return 0;
    },
    fd_close:closed, fd_fdstat_get:closed, fd_fdstat_set_flags:closed,
    fd_prestat_get:closed, fd_prestat_dir_name:closed, fd_read:closed,
    fd_seek:closed, fd_write:closed, path_open:closed,
    poll_oneoff:()=>52,
    proc_exit(){ throw Error('读取结束'); },
  };
  const local={read_at(dst,offset,count){
    if(!Number.isSafeInteger(offset)||offset<0||count<1||offset+count>size)return -1;
    const part=readAt(offset,count);
    if(part.byteLength!==count)return -1;
    new Uint8Array(view.memory.buffer,dst,count).set(part);
    return count;
  }};
  const { instance }=await WebAssembly.instantiate(bytes,{wasi_snapshot_preview1:wasi,local});
  view=instance.exports;
  view._initialize();
  const code=view.open(size,edge);
  if(code)throw Error('无法打开轨道 '+code);
  return view;
}
