"""Export WeChat CommonJS inference graphs without copying the ONNX weights.

Requires onnx 1.17.0 at export time. Run pack.mjs through the regular WeChat
build first to populate the checksummed .cache models.

Usage:
  python tools/wechat/models/export_wasm.py
  python tools/wechat/models/export_wasm.py --person MODEL --pose MODEL --out DIR

Each tensor offset is a BYTE offset into the corresponding unchanged ONNX
file (little-endian, often unaligned). Validate size + sha256 before execution.
Only tensors with offset are initialized. All other tensors use FP32 memory.
"""

import argparse
import hashlib
import json
import math
import struct
from pathlib import Path

import onnx
from onnx import TensorProto, helper


def require(condition, message):
    if not condition:
        raise ValueError(message)


def varint(blob, pos, stop):
    value = 0
    for shift in range(0, 70, 7):
        require(pos < stop, "truncated protobuf integer")
        byte = blob[pos]
        pos += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, pos
    raise ValueError("invalid protobuf integer")


def messages(blob, pos, stop, field):
    """Walk fields with actual wire lengths, never search for repeated bytes."""
    while pos < stop:
        tag, pos = varint(blob, pos, stop)
        wire = tag & 7
        if wire == 0:
            _, pos = varint(blob, pos, stop)
        elif wire == 1:
            pos += 8
        elif wire == 2:
            size, pos = varint(blob, pos, stop)
            require(size <= stop - pos, "truncated protobuf data")
            if tag >> 3 == field:
                yield pos, pos + size
            pos += size
        elif wire == 5:
            pos += 4
        else:
            raise ValueError("unsupported protobuf wire type")
        require(pos <= stop, "truncated protobuf field")


def offsets(blob):
    # ModelProto.graph #7, GraphProto.initializer #5,
    # TensorProto.name #8 and TensorProto.raw_data #9.
    (graph,) = messages(blob, 0, len(blob), 7)
    ret = {}
    for tensor in messages(blob, *graph, 5):
        ((start, end),) = messages(blob, *tensor, 8)
        name = blob[start:end].decode("utf8")
        require(name not in ret, "duplicate initializer")
        (ret[name],) = messages(blob, *tensor, 9)
    return ret


def attributes(node, weights):
    attrs = {}
    for a in node.attribute:
        v = helper.get_attribute_value(a)
        attrs[a.name] = v.decode("ascii") if isinstance(v, bytes) else v
    op = node.op_type
    if op in ("Conv", "MaxPool"):
        attrs.setdefault("pads", [0, 0, 0, 0])
        attrs.setdefault("strides", [1, 1])
        attrs.setdefault("dilations", [1, 1])
        if op == "Conv":
            attrs.setdefault("group", 1)
    elif op == "Clip":
        for key, name in zip(("min", "max"), node.input[1:]):
            (attrs[key],) = struct.unpack("<f", weights[name].raw_data)
        require(attrs == {"min": 0.0, "max": 6.0}, "expected ReLU6 clip")
    elif op == "Resize":
        attrs["scales"] = list(struct.unpack("<4f", weights[node.input[2]].raw_data))
        require(
            attrs["scales"] == [1, 1, 2, 2]
            and attrs.get("mode") == "linear"
            and attrs.get("coordinate_transformation_mode") == "half_pixel",
            "expected bilinear 2x half-pixel resize",
        )
    elif op == "DepthToSpace":
        attrs.setdefault("mode", "DCR")
        require(attrs == {"mode": "DCR", "blocksize": 2}, "unsupported DepthToSpace")
    elif op not in ("Transpose", "Reshape", "Concat", "Add", "Sigmoid", "Relu"):
        raise ValueError("unsupported operation: " + op)
    return attrs


def export(path, model_name):
    blob = path.read_bytes()
    model = onnx.load_from_string(blob)
    onnx.checker.check_model(model, full_check=True)
    graph = onnx.shape_inference.infer_shapes(model, strict_mode=True).graph
    locations = offsets(blob)
    weights = {w.name: w for w in graph.initializer}
    require(set(locations) == set(weights), "incomplete initializer map")
    tensors, ids, nodes = [], {}, []
    sizes = {TensorProto.FLOAT: ("float32", 4), TensorProto.INT64: ("int64", 8)}
    output_names = {t.name for t in graph.output}

    def add(key, shape, dtype, public=False):
        require(
            key and key not in ids and all(v > 0 for v in shape),
            "duplicate or dynamic tensor: " + key,
        )
        kind, width = sizes[dtype]
        item = {"shape": shape, "dtype": kind, "bytes": width * math.prod(shape)}
        if public or key in output_names:
            item["name"] = key
        if key in weights:
            pos, stop = locations[key]
            require(
                stop - pos == item["bytes"] and blob[pos:stop] == weights[key].raw_data,
                "invalid weight offset: " + key,
            )
            item["offset"] = pos
        else:
            require(dtype == TensorProto.FLOAT, "expected fp32 runtime tensor")
        ids[key] = len(tensors)
        tensors.append(item)
        return ids[key]

    info = {v.name: v.type.tensor_type for v in [*graph.input, *graph.value_info, *graph.output]}

    def value(key, public=False):
        t = info[key]
        require(t.HasField("shape"), "missing tensor shape: " + key)
        return add(key, [d.dim_value for d in t.shape.dim], t.elem_type, public)

    inputs = [value(v.name, True) for v in graph.input]
    for init in graph.initializer:
        add(init.name, list(init.dims), init.data_type)
    for i, node in enumerate(graph.node):
        require(not node.domain and len(node.output) == 1, "unexpected node at " + str(i))
        require(all(key in ids for key in node.input), "non-topological input at " + str(i))
        args = [ids[key] for key in node.input]
        out = value(node.output[0])
        attrs = attributes(node, weights)
        shape = tensors[out]["shape"]
        if node.op_type == "Add":
            require(all(tensors[k]["shape"] == shape for k in args), "broadcast Add unsupported")
        if node.op_type == "Conv":
            group = attrs["group"]
            require(
                group == 1 or group == tensors[args[0]]["shape"][1] == shape[1],
                "unsupported grouped convolution",
            )
        nodes.append({"op": node.op_type, "inputs": args, "outputs": [out], "attrs": attrs})
    return dict(
        version=1,
        name=model_name,
        opset=next(v.version for v in model.opset_import if not v.domain),
        size=len(blob),
        sha256=hashlib.sha256(blob).hexdigest(),
        inputs=inputs,
        outputs=[ids[v.name] for v in graph.output],
        tensors=tensors,
        nodes=nodes,
    )


def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--person", type=Path, default=here / ".cache" / "person-compatible.onnx")
    parser.add_argument("--pose", type=Path, default=here / ".cache" / "pose-compatible.onnx")
    parser.add_argument(
        "--out",
        type=Path,
        default=here.parents[2] / "miniprogram" / "components" / "motion" / "graphs",
    )
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for name in ("person", "pose"):
        graph = export(getattr(args, name), name)
        dest = args.out / (name + ".js")
        payload = json.dumps(graph, separators=(",", ":"), allow_nan=False)
        dest.write_bytes(("module.exports=" + payload + ";\n").encode("utf8"))
        print(
            name,
            "nodes",
            len(graph["nodes"]),
            "tensors",
            len(graph["tensors"]),
            "weights",
            sum("offset" in t for t in graph["tensors"]),
            "outputs",
            graph["outputs"],
            "module bytes",
            dest.stat().st_size,
        )


if __name__ == "__main__":
    main()
