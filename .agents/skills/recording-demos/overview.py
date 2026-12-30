"""Joins the best moments of the finished takes into the overview video and its README GIF.

Usage: python3 overview.py [--gif]    (run after the takes exist in the demo's `out` folder)
"""
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import os
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

OUT = "/Users/Shared/omp-demo/out"
COMPOSE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "compose.py")
FADE, SIZE, INK = 0.4, (1760, 1200), "#1a1033"

# Each moment: the take, its caption, and the seconds to keep of the clip without zoom. The seconds were
# chosen by eye and fit one take only, so choose them again after a retake.
MOMENTS = [
    ("editor-context", "Fix the code you select", [(1.0, 3.2), (8.6, 10.2), (12.8, 15.0)]),
    ("plan-mode", "Review the plan before any edit", [(10.8, 16.6)]),
    ("approve-tool", "Approve what the agent runs", [(1.2, 3.4), (4.2, 8.0)]),
    ("queue-steer", "Steer the agent while it works", [(6.4, 11.8)]),
    ("goal", "Set a goal and follow its progress", [(1.2, 3.4), (9.2, 11.6), (14.0, 15.6)]),
    ("subagents", "Split the work between subagents", [(6.4, 12.2)]),
    ("panes", "Run several agents side by side", [(3.2, 9.2), (15.2, 18.0)]),
]


def run(*args):
    """Runs a command and stops on an error."""
    subprocess.run(args, check=True, stdin=subprocess.DEVNULL)


def flat(take):
    """Renders a take without its zoom, unless that is already done."""
    path = f"{take}.flat.mp4"
    if not os.path.exists(path) or os.path.getmtime(path) < os.path.getmtime(f"{take}/log.json"):
        run(sys.executable, COMPOSE, take, path, "1")
    return path


def caption(index, text):
    """Draws a caption centred in the band below the window."""
    image = Image.new("RGBA", SIZE)
    font = ImageFont.truetype("/System/Library/Fonts/SFNS.ttf", 40)
    font.set_variation_by_name("Semibold")
    ImageDraw.Draw(image).text((SIZE[0] / 2, 1161), text, INK, font, anchor="mm")
    image.save(f"overview-{index}.png")
    return f"overview-{index}.png"


os.chdir(OUT)
inputs, graph, lengths = [], [], []
for i, (take, text, parts) in enumerate(MOMENTS):
    inputs += ["-i", flat(take), "-i", caption(i, text)]
    keep = "+".join(f"between(t,{a},{b})" for a, b in parts)
    graph.append(f"[{2 * i}]select='{keep}',setpts=N/30/TB[p{i}];[p{i}][{2 * i + 1}]overlay,fps=30,settb=1/30[m{i}]")
    lengths.append(sum(b - a for a, b in parts))

# Each moment fades into the next one, so it starts a little before the last one ends.
last, start = "m0", 0
for i in range(1, len(MOMENTS)):
    start += lengths[i - 1] - FADE
    graph.append(f"[{last}][m{i}]xfade=transition=fade:duration={FADE}:offset={start:.2f}[x{i}]")
    last = f"x{i}"
encode = ["-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
run("ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(graph), "-map", f"[{last}]", *encode, "overview.mp4")
print(f"overview.mp4: {start + lengths[-1]:.1f} s, {os.path.getsize('overview.mp4') / 1e6:.1f} MB")

if "--gif" in sys.argv:
    scale = "fps=10,scale=1320:-1:flags=lanczos"
    palette = f"[0]{scale},split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle"
    run("ffmpeg", "-v", "error", "-y", "-i", "overview.mp4", "-filter_complex", palette, "overview.gif")
    print(f"overview.gif: {os.path.getsize('overview.gif') / 1e6:.1f} MB")
