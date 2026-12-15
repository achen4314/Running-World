"""Rebuild the data-only layout recipes (optional, onnx 1.17.0 + numpy 2.0.2).
Input files come from the checksummed cache populated by pack.mjs.
No quantization or weight edits. ONNX is needed only when changing model layouts.
"""

import base64
import hashlib
import json
from pathlib import Path

import numpy as np
import onnx as o
from onnx import helper as h, numpy_helper as nt

here = Path(__file__).resolve().parent
src = here / ".cache"


def trim(g, keys):
    want = set(keys)
    keep = []
    for n in reversed(g.node):
        if any(y in want for y in n.output):
            keep.append(n)
            want.update(n.input)
    del g.node[:]
    g.node.extend(reversed(keep))
    init = [v for v in g.initializer if v.name in want]
    del g.initializer[:]
    g.initializer.extend(init)
    outs = [v for v in g.output if v.name in keys]
    del g.output[:]
    g.output.extend(outs)
    del g.value_info[:]


def transform(model, opset, fold=True, scale=False):
    m = o.load(src / (model + ".onnx"))
    g = m.graph
    shapes = {
        i.name: [s.dim_value for s in i.type.tensor_type.shape.dim]
        for i in [*g.value_info, *g.input, *g.output]
    }
    keys = [v.name for v in g.output][:2]
    trim(g, keys)
    initial = {v.name: nt.to_array(v) for v in g.initializer}

    def put(name, ary):
        g.initializer.append(nt.from_array(np.asarray(ary), name))
        return name

    if fold:
        for n in list(g.node):
            if n.op_type != "Pad":
                continue
            ps = initial[n.input[1]].tolist()
            assert len(n.input) == 2 and not n.attribute
            uses = [j for j in g.node if n.output[0] in j.input]
            if model == "pose":
                assert ps == [0, 1, 1, 0] * 2 and len(uses) == 1 and uses[0].op_type == "Transpose"
                uses[0].input[0] = n.input[0]
                output = uses[0].output[0]
                uses = [j for j in g.node if output in j.input]
            else:
                assert ps == [0, 0, 1, 1] * 2 and len(uses) == 2
                for j in uses:
                    j.input[0] = n.input[0]
            for j in uses:
                assert j.op_type == "Conv" and not any(
                    attr.name in ("pads", "auto_pad") for attr in j.attribute
                )
                j.attribute.append(h.make_attribute("pads", [1, 1, 1, 1]))
            g.node.remove(n)
    for i, n in enumerate(g.node):
        if n.op_type == "Clip":
            assert [float(initial[j]) for j in n.input[1:]] == [0, 6]
            if opset < 11:
                del n.input[1:]
                n.attribute.extend([h.make_attribute("min", 0.0), h.make_attribute("max", 6.0)])
        if n.op_type == "Pad" and opset < 11:
            n.attribute.append(h.make_attribute("pads", initial[n.input[1]].tolist()))
            del n.input[1:]
        if n.op_type == "Reshape" and fold:
            n.input[1] = put("shape_" + str(i), np.array(shapes[n.output[0]], np.int64))
        if n.op_type == "Resize" and scale:
            assert (
                np.array_equal(np.array(shapes[n.input[0]]) * [1, 1, 2, 2], initial[n.input[3]])
                and opset >= 11
            )
            del n.input[1:]
            n.input.extend(
                [
                    put("roi_" + str(i), np.array([0] * 4 + [1] * 4, np.float32)),
                    put("scales_" + str(i), np.array([1, 1, 2, 2], np.float32)),
                ]
            )
            del n.attribute[:]
            n.attribute.extend(
                [
                    h.make_attribute("mode", "linear"),
                    h.make_attribute("coordinate_transformation_mode", "half_pixel"),
                ]
            )
    trim(g, keys)
    del m.opset_import[:]
    m.opset_import.append(h.make_opsetid("", opset))
    m.ir_version = 6 if opset >= 11 else 5
    o.checker.check_model(m, full_check=True)
    return m


def recipe(original, other):
    a = original.read_bytes()
    b = other.read_bytes()
    pos = {}
    for i in range(0, len(a) - 31, 32):
        k = a[i : i + 32]
        if k in pos:
            continue
        pos[k] = i
    n = len(b)
    out = []
    i = 0
    last = 0
    while i < n:
        loc = pos.get(b[i : i + 32])
        if loc is None:
            i += 1
            continue
        start = i
        while start > last and loc > 0 and a[loc - 1] == b[start - 1]:
            start -= 1
            loc -= 1
        if last < start:
            out.append(base64.b64encode(b[last:start]).decode())
        i += 32
        while i + 256 <= n and a[loc + i - start : loc + i - start + 256] == b[i : i + 256]:
            i += 256
        while i < n and loc + i - start < len(a) and a[loc + i - start] == b[i]:
            i += 1
        last = i
        out.append([loc, i - start])
    if last < n:
        out.append(base64.b64encode(b[last:]).decode())
    return {"size": len(b), "sha256": hashlib.sha256(b).hexdigest(), "parts": out}


for name, opset in [("person", 11), ("pose", 10)]:
    output = src / (name + "-compatible.onnx")
    o.save(transform(name, opset, scale=name == "person"), output)
    info = recipe(src / (name + ".onnx"), output)
    (here / (name + ".json")).write_text(json.dumps(info) + "\n")
    print(name, info["size"], info["sha256"])
