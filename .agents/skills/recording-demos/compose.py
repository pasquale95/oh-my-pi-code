"""Turns a take from recorder.js into a video: background, window frame, cursor, zooms and cuts.

Usage: python3 compose.py TAKE_DIR OUT.mp4 [ZOOM]    (needs Pillow and ffmpeg; ZOOM 1 turns zooms off)

Marks it reads from log.json: move x y, press, release, cutStart, cutEnd, zoomIn x y, zoomOut, end.
"""
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import json
import subprocess
import sys
from bisect import bisect_right

from PIL import Image, ImageDraw, ImageFilter

src, out = sys.argv[1:3]
ZOOM = float(sys.argv[3]) if len(sys.argv) > 3 else 1.6
BACKGROUND, SHADOW = "#a3b1ff", "#1a1033"
S, W, H, M, FPS = 4, 800, 520, 40, 30  # capture scale, then window, margin (CSS px) and frame rate
SIZE = (1760, 1200)

log = json.load(open(f"{src}/log.json"))
frames, times = log["frames"], [f[0] for f in log["frames"]]
marks = lambda name: [(e[0], *e[2:]) for e in log["ev"] if e[1] == name]
moves = marks("move")
presses = list(zip(marks("press"), marks("release")))
zooms = list(zip(marks("zoomIn"), marks("zoomOut")))
cuts = [(a[0], b[0]) for a, b in zip(marks("cutStart"), marks("cutEnd")) if b[0] > a[0]]
total = marks("end")[0][0] - sum(b - a for a, b in cuts)


def source(t):
    """Maps a time in the clip to a time in the take, jumping over the cuts."""
    for a, b in cuts:
        if t >= a:
            t += b - a
    return t


def ease(u):
    """Smooth start and stop between 0 and 1."""
    u = max(0, min(1, u))
    return u * u * (3 - 2 * u)


def cursor_at(t):
    """Position of the cursor, between the two nearest logged points."""
    i = max(0, bisect_right(times_moved, t) - 1)
    if i + 1 < len(moves) and moves[i + 1][0] - moves[i][0] < 200:
        (t0, x0, y0), (t1, x1, y1) = moves[i], moves[i + 1]
        u = max(0, min(1, (t - t0) / max(1, t1 - t0)))
        return x0 + (x1 - x0) * u, y0 + (y1 - y0) * u
    return moves[i][1:]


times_moved = [m[0] for m in moves]

# Background, shadow and the rounded window mask are the same in every frame.
CW, CH = (W + 2 * M) * S, (H + 2 * M) * S
canvas = Image.new("RGB", (CW, CH), BACKGROUND)
shadow = Image.new("L", (CW // 8, CH // 8), 0)
box = [M * S // 8, M * S // 8 + 5, (M + W) * S // 8, (M + H) * S // 8 + 5]
ImageDraw.Draw(shadow).rounded_rectangle(box, 5, fill=120)
canvas.paste(SHADOW, (0, 0), shadow.filter(ImageFilter.GaussianBlur(6)).resize((CW, CH), Image.BICUBIC))
mask = Image.new("L", (W * S, H * S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, W * S - 1, H * S - 1], 10 * S, fill=255)

# A macOS-style arrow, drawn large and scaled down so its edges are smooth.
k = S * 4
arrow = [(0, 0), (0, 17), (4, 13.2), (6.7, 19.4), (9.4, 18.2), (6.8, 12.2), (12.2, 12.2)]
points = [((x + 1.5) * k, (y + 1.5) * k) for x, y in arrow]
big = Image.new("RGBA", (16 * k, 23 * k))
pen = ImageDraw.Draw(big)
pen.polygon(points, fill="black")
pen.line(points + points[:2], fill="white", width=int(1.3 * k), joint="curve")
cursor = big.resize((16 * S, 23 * S), Image.LANCZOS)
pressed = big.resize((int(16 * S * 0.86), int(23 * S * 0.86)), Image.LANCZOS)

ffmpeg = subprocess.Popen(
    ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % SIZE, "-r", str(FPS), "-i", "-"]
    + ["-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
    stdin=subprocess.PIPE,
)
last = None
for i in range(int(total / 1000 * FPS)):
    t = source(i * 1000 / FPS)
    name = frames[max(0, bisect_right(times, t) - 1)][1]
    if name != last:
        canvas.paste(Image.open(f"{src}/{name}").convert("RGB"), (M * S, M * S), mask)
        last = name

    # The cursor shrinks a little while the button is down.
    frame = canvas.copy()
    x, y = cursor_at(t)
    shape = pressed if any(a[0] <= t <= b[0] + 60 for a, b in presses) else cursor
    frame.paste(shape, (int((M + x - 1.5) * S), int((M + y - 1.5) * S)), shape)

    # Crop towards the point of interest, never past the edge of the picture.
    amount, cx, cy = 0, CW / 2, CH / 2
    for a, b in zooms:
        u = ease((t - a[0]) / 500) - ease((t - b[0]) / 500)
        if u > 0:
            amount, cx, cy = u, CW / 2 + ((M + a[1]) * S - CW / 2) * u, CH / 2 + ((M + a[2]) * S - CH / 2) * u
    z = 1 + (ZOOM - 1) * amount
    w, h = CW / z, CH / z
    left, top = min(max(0, cx - w / 2), CW - w), min(max(0, cy - h / 2), CH - h)
    ffmpeg.stdin.write(frame.resize(SIZE, Image.LANCZOS, box=(left, top, left + w, top + h)).tobytes())
ffmpeg.stdin.close()
if ffmpeg.wait():
    sys.exit("ffmpeg failed")
print(f"{out}: {total / 1000:.1f} s")
