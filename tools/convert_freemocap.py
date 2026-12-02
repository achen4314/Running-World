#!/usr/bin/env python3
"""
freeMoCap → RunForm 关键点 JSON 转换

用法：
    python3 tools/convert_freemocap.py \
        --npz  ~/freemocap_data/output_data/raw_data/mediapipe_body_3d_XYZ.npz \
        --view sagittal --axes z,y --fps 30 --height 172 \
        -o sample_pose.json

说明：
  freeMoCap 的 MediaPipe 输出通常是 (帧, 33, 3) 的三维坐标（单位 cm，
  坐标系近似 OpenCV：x 向右、y 向下、z 向前）。
  - 侧面视角：需要「前后 × 上下」平面 → --axes z,y
  - 正面视角：需要「左右 × 上下」平面 → --axes x,y
  如果转换结果左右/前进方向反了，加 --flip-x 或 --flip-y 校正。
"""
import argparse
import json
import sys

try:
    import numpy as np
except ImportError:
    sys.exit("需要 numpy：pip install numpy")

LM_COUNT = 33


def pick_array(npz, prefer):
    """在 npz 里找形如 (n, 33, k) 的数组"""
    candidates = []
    for key in npz.files:
        arr = npz[key]
        if arr.ndim == 3 and arr.shape[1] == LM_COUNT:
            score = 0
            low = key.lower()
            for i, p in enumerate(prefer):
                if p in low:
                    score = 100 - i
                    break
            candidates.append((score, key, arr))
    if not candidates:
        sys.exit(f"未在 npz 中找到 (帧, 33, 坐标) 数组。可用字段：{list(npz.files)}")
    candidates.sort(key=lambda c: -c[0])
    return candidates[0][1], candidates[0][2]


def project(arr, axes, flip_x, flip_y):
    """把三维数据投影到二维并归一化到 [0,1] 图像坐标"""
    idx = {'x': 0, 'y': 1, 'z': 2}
    a, b = idx[axes[0]], idx[axes[1]]
    u = arr[:, :, a].astype(float)
    v = arr[:, :, b].astype(float)
    if flip_x:
        u = -u
    if flip_y:
        v = -v

    out = np.full((arr.shape[0], LM_COUNT, 4), np.nan, dtype=float)
    for i in range(arr.shape[0]):
        uu, vv = u[i], v[i]
        ok = np.isfinite(uu) & np.isfinite(vv)
        if ok.sum() < 6:
            continue
        # 用整体包围盒归一化，保持宽高比一致（取较大跨度）
        span = max(np.nanmax(uu[ok]) - np.nanmin(uu[ok]),
                   np.nanmax(vv[ok]) - np.nanmin(vv[ok]))
        if span <= 0:
            continue
        cx = (np.nanmax(uu[ok]) + np.nanmin(uu[ok])) / 2
        cy = (np.nanmax(vv[ok]) + np.nanmin(vv[ok])) / 2
        out[i, :, 0] = 0.5 + (uu - cx) / span * 0.8
        out[i, :, 1] = 0.5 + (vv - cy) / span * 0.8
        out[i, :, 2] = 0.0
        out[i, :, 3] = np.where(ok, 1.0, 0.0)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--npz', required=True)
    ap.add_argument('--view', choices=['sagittal', 'frontal'], default='sagittal')
    ap.add_argument('--axes', default=None, help='例如 z,y（默认侧面 z,y，正面 x,y）')
    ap.add_argument('--fps', type=float, default=30)
    ap.add_argument('--height', type=float, default=172)
    ap.add_argument('--flip-x', action='store_true')
    ap.add_argument('--flip-y', action='store_true')
    ap.add_argument('-o', '--out', default='pose_session.json')
    args = ap.parse_args()

    axes = args.axes or ('z,y' if args.view == 'sagittal' else 'x,y')
    if ',' not in axes:
        sys.exit("--axes 形如 z,y")

    npz = np.load(args.npz, allow_pickle=True)
    key, arr = pick_array(npz, ['body_3d', 'xyz', '3d', 'mediapipe', 'pose'])
    print(f"使用字段：{key}  形状：{arr.shape}")

    quads = project(arr, axes, args.flip_x, args.flip_y)
    valid = int(np.isfinite(quads[:, :, 0]).any(axis=1).sum())
    print(f"有效帧：{valid} / {arr.shape[0]}")

    frames = []
    for i in range(quads.shape[0]):
        if not np.isfinite(quads[i, :, 0]).any():
            continue
        lm = [[None if not np.isfinite(p[0]) else round(float(p[0]), 6),
               None if not np.isfinite(p[1]) else round(float(p[1]), 6),
               0.0,
               round(float(p[3]), 3)] for p in quads[i]]
        frames.append({'t': round(i / args.fps * 1000), 'lm': lm})

    payload = {
        'format': 'runform-pose-v1',
        'createdAt': __import__('datetime').datetime.now().isoformat(),
        'source': 'freemocap',
        'view': args.view,
        'meta': {
            'heightCm': args.height,
            'fps': args.fps,
            'projectionAxes': axes,
            'sourceKey': key,
            'note': '由 tools/convert_freemocap.py 转换；坐标为二维投影，非原始三维',
        },
        'frames': frames,
    }
    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False)
    print(f"已写出 {args.out}（{len(frames)} 帧）。在 App 的「导入动捕」中选择该文件即可。")


if __name__ == '__main__':
    main()
