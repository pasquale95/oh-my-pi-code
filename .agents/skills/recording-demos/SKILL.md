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
- [Take](#take)
- [Pace](#pace)
- [Zoom](#zoom)
- [Review](#review)

## Steps

1. **Read the page.** Open the section that shows the clip. The clip proves what that section says, with the labels the UI has now. Every action named in the `RECORDING:` marker, or in the alt text of the clip you replace, is a required beat. To drop or change one, ask the user, then update that text too.
2. **Write the scene card** and show it to the user. Record only after a yes.
3. **Record the real extension** with the scripts in this folder, as described in [Take](#take). Editing afterwards is limited to the frame, the cursor, zooms and cutting waits: every pixel inside the window comes from the product.
4. **Export** the video with the zoom and the GIF without it. File names, folders and how a page embeds the file are in `docs/contributing/building-docs.md`, under "Add a recording". Where that section and this skill disagree, this skill wins.
5. **Review** the result against the [checklist](#review), then show the user the file.

## Scene card

Fill in every line. An empty line means the scene is not ready.

```text
File:      approve-tool.mp4, approve-tool.gif
Page:      guides/approvals-and-questions.md, README.md
Idea:      Nothing risky runs until you say yes.
Start:     Chat open next to src/slices.ts, empty named session.
Prompt:    Run bun test
Beats:     1. Type and send. 2. The bash step waits: "bun test". 3. Click Approve. 4. "6 pass" appears.
Zoom:      Beat 2 to 3, on the approval card. ("None" is a fine answer.)
End:       Full window, the passing result visible.
Length:    11 s
```

- **Idea** is one sentence about what the user gains. If it needs "and" or "or", it is two clips.
- **Beats**: three to five, each one visible change on screen.
- **Prompt**: under 60 characters, something a developer would type, and exact enough that the agent goes straight to the beat. "Run the tests" makes it look around first; "Run bun test" does not.
- When nothing moves in the idea, make a still image instead of a clip.

## Frame

| Part | Value |
| --- | --- |
| Image | 1760 x 1200 px (880 x 600 on the page). The window is 800 x 520, captured at 4x so a zoom stays sharp |
| Background | Flat `#a3b1ff`, no text on it except in the overview, showing 80 px around the window (40 px on the page) |
| Window | Rounded corners, soft shadow, the same size in every clip |
| Theme | VS Code's default dark theme, editor font size 12 |
| Code | Word wrap on, so no line is cut off. The whole file fits in the editor |
| Layout | One editor on the left, the chat on the right, about half each. When the chat cuts off a label the clip is about, or wraps a row such as a subagent's model tags, set the scene's `split` option to give the chat more room. Panes and tabs scenes give the whole window to the chat, with the `wide` option |
| Hidden | Title bar, Activity Bar, Explorer, status bar, minimap, breadcrumbs, notifications, the tips card |
| Text | Readable at 880 px wide without a zoom |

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

## Take

`setup.sh` holds the project and the VS Code profile, `scenes.js` the beats of every clip, `recorder.js` plays a scene and captures it, `compose.py` adds the frame, the cursor, the zooms and the cuts. Change the look there, never by hand in one clip.

1. Run `setup.sh` from the repository root. It builds the working tree and opens the demo window. On the first run, trust the pie shop folder in that window: **Manage**, then **Trust**. Workspace Trust stays on, and the demo keeps its own list of trusted folders.
2. Add the scene to `scenes.js`, under the name of its video, and record it in an eval JS cell. `approve-tool` there is the reference scene:

   ```js
   const dir = `${process.cwd()}/.agents/skills/recording-demos`;
   const rec = await import(`${dir}/recorder.js`);
   const { scenes } = await import(`${dir}/scenes.js`);
   const { options, play } = scenes["approve-tool"];
   await rec.take(await rec.prepare(browser, options), "approve-tool", play);
   ```

   Positions are CSS pixels in the 800 x 520 window. The second argument of `mark` moves the mark in time, in milliseconds.
3. Export, then check the sheet of still frames it makes before you show the file. The second name is the GIF for the README; leave it out when there is none:

   ```bash
   .agents/skills/recording-demos/export.sh approve-tool approve-tool
   ```

4. Close the demo window when the clips are done.

The overview is the one clip that shows several ideas. `overview.py --gif` joins the best seconds of the finished takes, without zoom, with a soft fade between them. It is also the only clip with captions below the window, because no page text explains it, and the only one without a size limit. Change its moments, captions and seconds in the `MOMENTS` list.

To record two scenes at once, give the second one its own demo: run `setup.sh` and `export.sh` with `DEMO=2`, and set `process.env.DEMO = "2"` in the eval cell before the import. Run the two `setup.sh` one after the other, because both build the extension.

- The model is live, so each take differs a little. When a wait or an error spoils one, run `prepare` again and retake.
- Tools that edit or run something ask first. A scene that would stop on a prompt sets `approvals: "yolo"`; subagents never ask, whatever the setting. Neither the VS Code profile nor the project folder confines them, so `setup.sh` starts omp in a macOS sandbox: it cannot write outside the demo and its own state, or read the rest of your home folder. The network stays open. Record only with that sandbox on.
- `prepare` restores the pie shop and starts a clean session. Prepare anything else the scene needs before `begin()`, which drops everything up to that point: an earlier answer, or a list that loads slowly the first time. A start state that a scene cannot make itself, such as the older sessions of `resume`, is in the comment above the scene.
- Click only through the `click` helper. While a screenshot is taken, VS Code reports halved pointer positions and a plain click lands in the editor.
- The rest position of the cursor is the empty space below the code. After a click, `glide` it off the result.

## Pace

- Most clips take 8 to 15 seconds. A longer one is fine when its beats need the time; never rush a beat to save seconds.
- Start on the action: the first change comes within 1 second.
- Type at a steady, fast human speed. Paste or pre-type anything over 40 characters.
- Cut the waits for the model to under 1 second. Keep clicks, typing and animations at real speed.
- Rest 1 second on each result, and 2 seconds on the last frame before the loop.
- The cursor moves in one smooth line to its target, stops, then clicks. It stays still while the reader reads.

## Zoom

A zoom is optional. It answers "where do I look?" for a small target: a menu, a button, a counter in the dock. Leave it out when the clip reads well at full size, or when the reader must compare two parts of the window.

- Start and end every clip on the full window.
- Zoom in over 0.5 s, stay until the beat is over, zoom out over 0.5 s. Scale 1.6x.
- Keep the whole control in view, with the cursor inside.
- Videos: up to two zooms. GIFs: none, because zoomed frames push them over the size limit.

## Review

Watch the file once from start to end, then check:

- [ ] Someone who has not read the page can say the idea.
- [ ] Every beat on the scene card is there, and nothing else.
- [ ] Text is sharp and readable at 880 px wide.
- [ ] Nothing personal is visible in any frame.
- [ ] The labels match the current UI and the page's text.
- [ ] The last frame leads back to the first without a jump that confuses.
- [ ] Each GIF is under 5 MB and each video under 3 MB.
- [ ] The alt text says what happens in the clip.
