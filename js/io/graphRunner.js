// Fixed-shape FP32 kernels, no external runtime or browser graphics context.
// The first two WASM pages are reserved for the C stack. Intermediate
// tensors can be recycled after their final consumer, never across frames.
function plan(graph, memory, model) {
  if (graph.version !== 1 || model.byteLength !== graph.size) throw Error('模型与计算图不匹配');
  const addresses = [],
    available = [],
    last = [];
  const bytes = new Uint8Array(memory);
  let end = 131072;
  graph.nodes.forEach((node, i) =>
    node.inputs.forEach((id) => {
      last[id] = i;
    }),
  );
  graph.outputs.forEach((id) => {
    last[id] = graph.nodes.length;
  });
  const allocation = (id) => {
    const size = Math.ceil(graph.tensors[id].bytes / 16) * 16;
    let index = -1;
    for (let i = 0; i < available.length; i++)
      if (available[i].size >= size && (index < 0 || available[i].size < available[index].size)) index = i;
    if (index >= 0) {
      const block = available.splice(index, 1)[0];
      if (block.size > size) available.push({ address: block.address + size, size: block.size - size });
      return (addresses[id] = block.address);
    }
    const offset = end;
    end += size;
    if (end > memory.byteLength) throw Error('设备推理空间不足');
    return (addresses[id] = offset);
  };
  function release(id) {
    const tensor = graph.tensors[id];
    if (tensor.offset != null) return;
    let address = addresses[id],
      size = Math.ceil(tensor.bytes / 16) * 16;
    for (let i = available.length - 1; i >= 0; i--) {
      const b = available[i];
      if (b.address + b.size === address) {
        address = b.address;
        size += b.size;
      } else if (address + size === b.address) size += b.size;
      else continue;
      available.splice(i, 1);
    }
    available.push({ address, size });
  }
  graph.tensors.forEach((t, id) => {
    if (t.offset != null) {
      const offset = allocation(id);
      bytes.set(new Uint8Array(model, t.offset, t.bytes), offset);
    }
  });
  graph.inputs.forEach(allocation);
  graph.nodes.forEach((node, i) => {
    const id = node.outputs[0];
    allocation(id);
    node.inputs.forEach((input) => {
      if (last[input] === i) release(input);
    });
  });
  return { addresses, end };
}
export function graphRunner(graph, model, kernels) {
  const { api, file } = kernels;
  const memory = api.memory.buffer;
  const { addresses: addr, end } = plan(graph, memory, model);
  const words = new Float32Array(memory);
  const { tensors, nodes, inputs, outputs } = graph;
  // Do not keep a reference to the raw model file once its weights have been copied.
  model = null;
  function evaluate({ op, inputs: src, outputs: [dest], attrs: a }) {
    const from = addr[src[0]],
      out = addr[dest],
      b = addr[src[1]],
      bias = addr[src[2]];
    const [, ic, h, w] = tensors[src[0]].shape,
      [, oc, oh, ow] = tensors[dest].shape;
    const n = tensors[dest].bytes / 4;
    switch (op) {
      case 'Conv': {
        const k = a.kernel_shape[0];
        if (k === 1) return api.point(from, b, bias, out, ic, oc, h * w);
        return api.conv(
          from,
          b,
          bias,
          out,
          ic,
          h,
          w,
          oc,
          oh,
          ow,
          k,
          a.strides[0],
          a.pads?.[0] || 0,
          a.pads?.[1] || 0,
          Number(a.group > 1),
        );
      }
      case 'Add':
        return api.add(from, b, out, n);
      case 'Relu':
      case 'Clip':
        return api.activate(from, out, n, Number(op === 'Clip'));
      case 'MaxPool':
        return api.maxpool(from, out, ic, h, w);
      case 'DepthToSpace':
        return api.expand(from, out, oc, h, w);
      case 'Resize':
        return api.resize2(from, out, ic, h, w);
      case 'Transpose':
        return a.perm[1] === 2
          ? api.transpose(from, out, ic, h * w, 1)
          : api.transpose(from, out, oc, oh * ow, 0);
      case 'Reshape':
        words.copyWithin(out / 4, from / 4, from / 4 + n);
        return;
      case 'Concat': {
        let offset = out / 4;
        for (const id of src) {
          const len = tensors[id].bytes / 4;
          words.copyWithin(offset, addr[id] / 4, addr[id] / 4 + len);
          offset += len;
        }
        return;
      }
      case 'Sigmoid':
        words[out / 4] = 1 / (1 + Math.exp(-words[from / 4]));
        return;
      default:
        throw Error('模型指令不支持');
    }
  }
  let closed = false;
  return {
    file,
    bytes: end,
    run(values) {
      const id = inputs[0],
        payload = values[tensors[id].name];
      if (closed || payload?.data?.byteLength !== tensors[id].bytes) throw Error('模型输入不匹配');
      words.set(new Float32Array(payload.data), addr[id] / 4);
      for (const node of nodes) evaluate(node);
      const result = {};
      for (const index of outputs) {
        const { name, shape, bytes } = tensors[index];
        // Copy out of the WASM heap before the next pass. Some hosts
        // expose a view without a usable ArrayBuffer.slice implementation.
        const copy = new Uint8Array(bytes);
        copy.set(new Uint8Array(memory, addr[index], bytes));
        result[name] = { type: 'float32', shape, data: copy.buffer };
      }
      return result;
    },
    destroy() {
      closed = true;
    },
  };
}
