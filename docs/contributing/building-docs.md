# Building the docs

How to preview the documentation site on your machine and how it is published. This page and the architecture pages stay in the repository and are not part of the site.

## Table of contents <!-- omit in toc -->

- [Preview locally](#preview-locally)
- [Build](#build)
- [Add a recording](#add-a-recording)
- [Publish](#publish)

## Preview locally

The site uses MkDocs with the Material theme. It needs Python 3 on `PATH`; the first run creates a local virtual environment with the pinned packages.

```bash
bun run docs:serve
```

Open <http://127.0.0.1:8000/oh-my-pi-code/>, the address the command prints. The page reloads when you save a file in `docs/` or `mkdocs.yml`.

## Build

The build is strict: a broken link, a missing anchor or a page missing from the navigation fails it.

```bash
bun run docs:build
```

The output goes to `site/`, which git ignores. Run `bun run lint:md` too, because the same files render on GitHub.

## Add a recording

Each place that needs a recording holds an invisible marker that names the file and says what to record. Some also show a visible placeholder frame (`<div class="omp-gif">`) right after the marker.

Name the file after what it shows, not the page it sits on: `<topic>-<what it shows>.mp4` in kebab-case, such as `tabs-split.mp4`. One recording can then serve several pages.

```markdown
<!-- RECORDING: tabs-split.mp4 | Cmd+D splits right, then drag the divider -->
```

List the missing recordings with `rg 'RECORDING:' docs`. Save the file in `docs/assets/videos/` and replace the marker, and the frame if there is one, with an image that points to the video, using a path relative to the page. The build turns it into a muted looping video that opens enlarged on click, like an image:

```markdown
![Splitting a pane and resizing it](../assets/videos/tabs-split.mp4)
```

Convert the screen capture with the command below. It caps the width at 1920 px without enlarging a narrower file, plays at 30 frames per second and drops the sound. A 20-second capture comes out at 1 to 2 MB with sharp text. Add `setpts=PTS/2,` at the start of the filter to play it at double speed. Unless the scene needs the sidebar, also add `crop=W:H:X:Y,` at the start of the filter to keep only the editor and the chat: the Explorer takes space and makes the chat smaller. Measure the crop on a frame of the capture.

```bash
ffmpeg -i raw.mov -an -vf "fps=30,scale='min(1920,iw)':-2:flags=lanczos,format=yuv420p" -c:v libx264 -preset slow -crf 20 -movflags +faststart docs/assets/videos/tabs-split.mp4
```

The README is also the Marketplace page, which cannot play video, so it shows `docs/assets/gifs/overview.gif`. Rebuild that GIF from the same capture as the homepage video when the video changes. Skip dithering: it blurs text.

```bash
ffmpeg -i raw.mov -vf "setpts=PTS/2,fps=15,scale=1920:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" docs/assets/gifs/overview.gif
```

Each README feature section shows a GIF made from that feature's video in `docs/assets/videos/`. The videos are already cropped and play at double speed, so the GIF keeps their frame and timing. Build the palette first and the GIF second: a single pass holds every frame in memory until the palette is ready. Replace `topic` and `name` with the video and GIF names:

```bash
ffmpeg -i docs/assets/videos/topic.mp4 -vf "fps=15,palettegen=stats_mode=diff" -frames:v 1 -update 1 palette.png
ffmpeg -i docs/assets/videos/topic.mp4 -i palette.png -filter_complex "[0]fps=15[x];[x][1]paletteuse=dither=none:diff_mode=rectangle" docs/assets/gifs/name.gif
```

## Publish

Every push to `main` that changes the docs builds the site and deploys it to GitHub Pages. Pull requests run the same strict build, so a broken page fails the check before it merges.
