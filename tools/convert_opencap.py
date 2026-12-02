#!/usr/bin/env python3
"""
OpenCap (.trc 标记点轨迹) → RunForm 关键点 JSON

用法：
    python3 tools/convert_opencap.py -i Session1/MarkerData/Session1.trc \
        --view sagittal --height 172 -o opencap_pose.json

重要说明（请务必阅读）：
  OpenCap 输出的是「解剖标记点」轨迹（ASIS / Knee / Ankle / Heel / MTP …），
  而本 App 使用 MediaPipe 的 33 点体系。两者并非一一对应，本脚本做的是
  近似映射，且只能提供髋、膝、踝、足等下肢与躯干标记：
    · 肩部：优先用 RACR / LACR（肩峰），否则用 CLAV / STRN 近似
    · 肘、腕：OpenCap 标准标记集通常不含，缺失时留空（不影响下肢指标）
  因此由 OpenCap 导入的数据，其膝/髋/踝角度可用，但手臂与头部骨骼线会缺失。
"""
import argparse
import json
import os
import sys
import datetime

LM_COUNT = 33

# OpenCap / OpenSim 常见标记名 → MediaPipe 33 点索引
MARKER_MAP = {
    'r.ASIS': 23, 'RASIS': 23, 'r_ASIS': 23,
    'l.ASIS': 24, 'LASIS': 24, 'l_ASIS': 24,
    'r.Knee': 25, 'RKNEE': 25, 'r_knee': 25, 'RKnee': 25,
    'l.Knee': 26, 'LKNEE': 26, 'l_knee': 26, 'LKnee': 26,
    'r.Ankle': 27, 'RANK': 27, 'r_ankle': 27,
    'l.Ankle': 28, 'LANK': 28, 'l_ankle': 28,
    'r.Heel': 29, 'RHEE': 29, 'r_heel': 29,
    'l.Heel': 30, 'LHEE': 30, 'l_heel': 30,
    'r.MTP1': 31, 'RTOE': 31, 'r_toe': 31, 'r.BigToe': 31,
    'l.MTP1': 32, 'LTOE': 32, 'l_toe': 32, 'l.BigToe': 32,
    'RACR': 12, 'r.ACR': 12, 'r.Shoulder': 12,
    'LACR': 11, 'l.ACR': 11, 'l.Shoulder': 11,
    'CLAV': 11, 'STRN': 12,
    'r.Head': 0, 'l.Head': 0, 'Head': 0,
    'r.Elbow': 14, 'l.Elbow': 13,
    'r.Wrist': 16, 'l.Wrist': 15,
}


def parse_trc(path):
    """TRC 格式：前 5 行为头部，随后每行一帧。
    列结构：Frame#  Time  M1X M1Y M1Z  M2X M2Y M2Z ...
    """
    with open(path, 'r', encoding='utf-8', errors='ignore') as f:
        lines = [ln.rstrip('\n') for ln in f if ln.strip()]
    if len(lines) < 6:
        sys.exit("文件行数不足，可能不是 TRC 格式")

    # 第 4 行（索引 3）为标记名，第 2 行含帧率
    header = lines[3].split('\t')
    names = [h.strip() for h in header[2:] if h.strip()]
    # 每三个一组（XYZ）
    markers = names[0::3]

    fps = 100.0
    meta = lines[1].split('\t')
    for token in meta:
        t = token.strip()
        if t.replace('.', '', 1).isdigit() and float(t) > 1:
            fps = float(t)
            break

    frames = []
    for ln in lines[5:]:
        parts = ln.split('\t')
        if len(parts) < 3:
            continue
        try:
            frame_no = int(float(parts[0]))
        except ValueError:
            continue
        vals = parts[2:]
        pts = {}
        for i, m in enumerate(markers):
            try:
                x = float(vals[i * 3])
                y = float(vals[i * 3 + 1])
                z = float(vals[i * 3 + 2])
            except (ValueError, IndexError):
                continue
            pts[m] = (x, y, z)
        frames.append((frame_no, pts))
    print(f"解析到 {len(frames)} 帧，{len(markers)} 个标记点，帧率 {fps}")
    print("标记点：" + ", ".join(markers))
    return frames, fps, markers


def build_quads(frames, view, flip_x):
    """把标记点投影到二维并归一化"""
    axis_u = 0 if view == 'frontal' else 2   # 正面用 X，侧面用 Z
    axis_v = 1
    n = len(frames)
    out = [[[None, None, 0.0, 0.0] for _ in range(LM_COUNT)] for _ in range(n)]
    mapped = set()

    # 先收集全部坐标以确定统一包围盒（跨帧一致，避免抖动）
    allu, allv = [], []
    for _, pts in frames:
        for m, (x, y, z) in pts.items():
            if m in MARKER_MAP:
                allu.append((x, y, z)[axis_u])
                allv.append((x, y, z)[axis_v])
    if not allu:
        sys.exit("没有任何标记点能映射到 MediaPipe 33 点，请检查标记点命名")
    span = max(max(allu) - min(allu), max(allv) - min(allv)) or 1.0
    cu = (max(allu) + min(allu)) / 2
    cv = (max(allv) + min(allv)) / 2

    for i, (_, pts) in enumerate(frames):
        for m, (x, y, z) in pts.items():
            idx = MARKER_MAP.get(m)
            if idx is None:
                continue
            u = ((x, y, z)[axis_u] - cu) / span * 0.8 + 0.5
            v = ((x, y, z)[axis_v] - cv) / span * 0.8 + 0.5
            if flip_x:
                u = 1.0 - u
            out[i][idx] = [round(u, 6), round(v, 6), 0.0, 1.0]
            mapped.add(idx)
    print(f"映射到的 MediaPipe 索引：{sorted(mapped)}")
    if not mapped.issuperset({25, 26, 27, 28, 23, 24}):
        print("警告：髋/膝/踝标记不全，部分指标将不可用")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-i', '--input', required=True, help='.trc 文件路径')
    ap.add_argument('--view', choices=['sagittal', 'frontal'], default='sagittal')
    ap.add_argument('--height', type=float, default=172)
    ap.add_argument('--flip-x', action='store_true')
    ap.add_argument('-o', '--out', default='opencap_pose.json')
    args = ap.parse_args()

    if not os.path.exists(args.input):
        sys.exit(f"找不到文件：{args.input}")

    frames, fps, _ = parse_trc(args.input)
    quads = build_quads(frames, args.view, args.flip_x)

    payload = {
        'format': 'runform-pose-v1',
        'createdAt': datetime.datetime.now().isoformat(),
        'source': 'opencap',
        'view': args.view,
        'meta': {
            'heightCm': args.height,
            'fps': fps,
            'original': os.path.basename(args.input),
            'note': '由 tools/convert_opencap.py 近似映射（解剖标记 → MediaPipe 33 点）',
        },
        'frames': [{'t': round(i / fps * 1000), 'lm': quads[i]} for i in range(len(quads))],
    }
    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False)
    print(f"已写出 {args.out}（{len(quads)} 帧）")


if __name__ == '__main__':
    main()
