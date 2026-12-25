---
name: recording-demos
description: Use when recording, re-recording, planning or reviewing a GIF, video or screenshot of the extension for the README, the Marketplace page or the docs, or when filling a `RECORDING:` marker.
---

# Recording demos

Every recording looks like it came from the same take: same window, same project, same pace. A clip shows **one idea**, and a reader who sees it without the page understands it.

## Contents

- [Steps](#steps)
- [Scene card](#scene-card)
- [Frame](#frame)
- [Demo project](#demo-project)
- [Pace](#pace)
- [Zoom](#zoom)
- [Review](#review)

## Steps

1. **Read the page.** Open the section that shows the clip. The clip proves what that section says, with the labels the UI has now. Every action named in the `RECORDING:` marker, or in the alt text of the clip you replace, is a required beat. To drop or change one, ask the user, then update that text too.
2. **Write the scene card** and show it to the user. Record only after a yes.
3. **Record the real extension** in real VS Code, in a separate profile with no other extension. Editing afterwards is limited to the frame, the cursor, zooms and cutting waits: every pixel inside the window comes from the product.
4. **Export.** File names, folders, `ffmpeg` commands and how a page embeds the file are in `docs/contributing/building-docs.md`, under "Add a recording". Where that section and this skill disagree on look or pace, this skill wins.
5. **Review** the result against the [checklist](#review), then show the user the file.

## Scene card

Fill in every line. An empty line means the scene is not ready.

```text
File:      approve-tool.mp4, approve-tool.gif
Page:      guides/approvals-and-questions.md, README.md
Idea:      Nothing risky runs until you say yes.
Start:     Chat open next to src/slices.ts, prompt already typed.
Prompt:    Run the tests
Beats:     1. Send. 2. The bash step waits: "bun test". 3. Click Approve. 4. "6 pass" appears.
Zoom:      Beat 2 to 3, on the approval card.
End:       Full window, the passing result visible.
Length:    9 s
```

- **Idea** is one sentence about what the user gains. If it needs "and" or "or", it is two clips.
- **Beats**: three to five, each one visible change on screen.
- **Prompt**: under 60 characters, something a developer would type.
- When nothing moves in the idea, make a still image instead of a clip.

## Frame

| Part | Value |
| --- | --- |
| Image | 1760 x 1200 px, captured at 2x (880 x 600 on the page) |
| Background | Flat `#a3b1ff`, no text on it, showing 80 px around the window (40 px on the page) |
| Window | Rounded corners, soft shadow, the same size in every clip |
| Theme | VS Code's default dark theme |
| Layout | One editor on the left, the chat on the right, about half each. Panes and tabs scenes give the whole window to the chat |
| Hidden | Title bar, Activity Bar, Explorer, status bar, minimap, breadcrumbs, notifications, the tips card |
| Text | Readable at 880 px wide without a zoom. If it is not, raise VS Code's zoom level |

The window shows nothing personal: no account name, email, home path, real session, private skill or server name.

## Demo project

Every scene happens in the same small TypeScript project, a pie shop, so the reader learns it once.

| File | Holds |
| --- | --- |
| `src/slices.ts` | Splits pies between guests |
| `src/oven.ts` | Baking times and temperatures |
| `src/menu.ts` | The pies and their prices |
| `test/*.test.ts` | One short test file for each, run with `bun test` |

Files stay under 30 lines so they fit in the editor. Session titles in lists are pie shop tasks too, such as "Add a gluten-free pie".

When a scene needs a certain state, such as a failing test or an old session, prepare it before the take and name it in the card's **Start** line. A loop that repeats twice, for example, needs two separate bugs.

## Pace

- 8 to 15 seconds. A clip that needs more is two clips.
- Start on the action: the first change comes within 1 second.
- Type at a steady, fast human speed. Paste or pre-type anything over 40 characters.
- Cut the waits for the model to under 1 second. Keep clicks, typing and animations at real speed.
- Rest 1 second on each result, and 2 seconds on the last frame before the loop.
- The cursor moves in one smooth line to its target, stops, then clicks. It stays still while the reader reads.

## Zoom

A zoom answers "where do I look?" for a small target: a menu, a button, a counter in the dock.

- Start and end every clip on the full window.
- Zoom in over 0.5 s, stay until the beat is over, zoom out over 0.5 s. Scale between 1.5x and 2x.
- Keep the whole control in view, with the cursor inside.
- Videos: up to two zooms. GIFs: one at most, because every zoomed frame adds to the size.

## Review

Watch the file once from start to end, then check:

- [ ] Someone who has not read the page can say the idea.
- [ ] Every beat on the scene card is there, and nothing else.
- [ ] Text is sharp and readable at 880 px wide.
- [ ] Nothing personal is visible in any frame.
- [ ] The labels match the current UI and the page's text.
- [ ] The last frame leads back to the first without a jump that confuses.
- [ ] Each GIF is under 2 MB and each video under 3 MB.
- [ ] The alt text says what happens in the clip.
