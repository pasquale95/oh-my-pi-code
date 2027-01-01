<!-- markdownlint-disable MD045 -->

# Editor context

When your question is about a particular file or a few lines of code, add that file or selection to the message so the agent knows where to look. After it replies, review its changes in the edit card.

## Table of contents <!-- omit in toc -->

- [Add a selection or file](#add-a-selection-or-file)
- [Add a file another way](#add-a-file-another-way)
  - [Drop files from your system](#drop-files-from-your-system)
- [Review edits](#review-edits)
- [What the agent sees in your editor](#what-the-agent-sees-in-your-editor)

## Add a selection or file

![Adding a selection and a file from the editor to the message box](../assets/videos/editor-context.mp4)

Use the editor shortcut to add the selected text or, if nothing is selected, the current file. Focus moves to the message box.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++cmd+l++ in an editor | Add the selection, or the file when nothing is selected, and focus the message box |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+l++ in an editor | Add the selection, or the file when nothing is selected, and focus the message box |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+l++ in an editor | Add the selection, or the file when nothing is selected, and focus the message box |

- In the message box, the same shortcut starts a new session instead.
- You can also right-click selected text and choose **Add Selection to Chat**.
- The Command Palette has **Add File or Selection to Chat**, **Add File to Chat** and **Add Selection to Chat**.
- The message box shows the file's icon and name, with the lines for a selection, such as `app.ts:10-24`.

## Add a file another way

Add a file from the chat without switching to the editor.

- Type ++at++ and choose a workspace file.
- Click **+** in the dock to attach a file.
- Hold ++shift++ and drop files from your system onto the message box. See [Drop files from your system](#drop-files-from-your-system).
- Click the active file suggestion above the input area to attach the file currently open in the editor.

The file open in your editor is not added to your message unless you attach it. An attached file goes with your next message only, then it is removed.

### Drop files from your system

Drag files from Finder, File Explorer or your desktop, hold ++shift++ and drop them onto the message box. VS Code does not tell the extension where a dropped file is stored, so the agent never works on the original.

| You drop | What the agent gets |
| --- | --- |
| A PNG, JPEG, GIF or WebP image | The picture |
| Any other file | A copy, marked **copy** in the message box. The agent can read and edit the copy, but your file does not change |

- To let the agent change the original file, attach it with **+** instead.
- One message takes up to 20 MB of copies, and up to 40 MB of images with at most 20 MB each.
- Copies are saved with the session when you send the message, and deleted when you delete the session.
- Folders cannot be dropped.
- Files from the VS Code Explorer may not reach the message box, because VS Code can block that drag. Use ++at++ for them.

## Review edits

Each edit the agent makes shows up as a card in the chat. To review the change, open **OUT** on the card, or hover over **OUT** and choose **Open output in editor** to read it in an editor tab.

## What the agent sees in your editor

The agent can also read from your editor on its own when it needs to, even without attachments.

- Your current selection
- Errors and warnings for a file
- Where a paused debug session stands, read-only
- Unsaved edits in workspace files
