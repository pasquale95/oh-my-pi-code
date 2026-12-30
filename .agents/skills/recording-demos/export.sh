#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

# Turns a take into the docs video, a sheet of still frames to review and, with a second name, the README GIF.
# Usage: [DEMO=2] export.sh TAKE [GIF]    Results go to the demo's out folder.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
N=${DEMO:-1}
D=/Users/Shared/omp-demo; [ "$N" = 1 ] || D="$D-$N"
cd "$D/out"

python3 "$HERE/compose.py" "$1" "$1.mp4"
length=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$1.mp4")
ffmpeg -v error -y -i "$1.mp4" -vf "fps=12/$length,scale=780:-1,tile=3x4:padding=8" -frames:v 1 "$1.sheet.png" </dev/null

# The GIF has no zoom, because zoomed frames make it several times bigger.
if [ $# -gt 1 ]; then
  python3 "$HERE/compose.py" "$1" "$1.flat.mp4" 1
  ffmpeg -v error -y -i "$1.flat.mp4" -vf "fps=10,scale=1320:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff" -frames:v 1 -update 1 palette.png </dev/null
  ffmpeg -v error -y -i "$1.flat.mp4" -i palette.png -filter_complex "[0]fps=10,scale=1320:-1:flags=lanczos[x];[x][1]paletteuse=dither=none:diff_mode=rectangle" "$2.gif" </dev/null
fi
ls -l "$1.mp4" ${2:+"$2.gif"} | awk '{print $5, $NF}'
