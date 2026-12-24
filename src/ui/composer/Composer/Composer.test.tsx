// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Profiler } from "react";
import { btwTopic, readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import { model } from "../../../../test/fixtures/webview";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { BtwTopic, MessageEntry, UserMessage } from "../../../protocol/omp";
import type { ConversationIntent, ModelSummary } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { attachedFilePaths, userMessageHtml } from "../../transcript/helpers/user-message";
import { Composer } from "./Composer";

/**
 * Creates a real store with a complete composer snapshot and a host reply sink.
 *
 * @param overrides host state specific to the behavior under test
 * @param failMentions whether the host rejects workspace catalog requests
 * @param models the host's available model catalog
 * @returns the initialized store and non-focus, non-query outward intents
 */
function createStore(
  overrides: Partial<HostSnapshot> = {},
  failMentions = false,
  models: readonly ModelSummary[] = [],
) {
  // Keep host subscriptions, optimistic prompts and query correlation real.
  const sentIntents: unknown[] = [];
  const store = new HostStore((intent: ConversationIntent) => {
    if (intent.kind === "setChatInputFocus" || intent.kind === "cancelMentionRequest") {
      return;
    }
    if (intent.kind === "validateMentionPaths") {
      store.handleMessage({
        kind: "mentionPathResults",
        requestId: intent.requestId,
        paths: intent.paths,
      });
      return;
    }
    if (intent.kind === "requestMentions") {
      store.handleMessage(
        failMentions
          ? { kind: "requestFailed", requestId: intent.requestId }
          : { kind: "mentionResults", requestId: intent.requestId, paths: [], maxResults: 20 },
      );
      return;
    }
    if (intent.kind === "requestModels") {
      store.handleMessage({ kind: "modelResults", requestId: intent.requestId, models });
      return;
    }
    if (intent.kind === "prompt" || intent.kind === "steerQueuedPrompt") {
      // Echo correlation is store-owned; assertions concern the user's submission.
      const { echoId: _echoId, ...submission } = intent;
      sentIntents.push(submission);
      return;
    }
    sentIntents.push(intent);
  });
  store.handleMessage({ kind: "snapshot", state: readySnapshot(overrides) });
  return Object.assign(store, { sentIntents });
}

describe("Composer integration", () => {
  test("submits a trimmed prompt through the host", () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);
    // The main chat reports no role, so it shows no agent chips.
    expect(document.querySelector(".omp-agent-chip")).toBeNull();

    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "  hello agent  " } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "prompt", text: "hello agent", images: undefined }]);
  });

  test("keeps the draft and caret when the browser rejects a list continuation", () => {
    // Stand in for a browser that refuses the edit, recording what it was asked to replace;
    // happy-dom has no execCommand of its own.
    const attempts: unknown[] = [];
    document.execCommand = (command, _showUi, value) => {
      const target = document.activeElement as HTMLTextAreaElement;
      attempts.push([command, value, target.selectionStart, target.selectionEnd]);

      return false;
    };
    try {
      render(<Composer store={createStore()} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      textarea.focus();
      fireEvent.change(textarea, { target: { value: "1. one\n2. two\n3. three" } });
      textarea.setSelectionRange(6, 6);

      // The edit covered the renumbering span, then the selection went back to the caret
      // and the native newline stayed allowed.
      expect(fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(true);
      expect(attempts).toEqual([["insertText", "\n2. \n3. two\n4", 6, 15]]);
      expect(textarea.value).toBe("1. one\n2. two\n3. three");
      expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([6, 6]);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  test("continues a list, restores the caret after paint, and deletes empty items", () => {
    // Emulate the browser's execCommand behavior on a textarea, firing change and
    // leaving the caret at the end of the replaced span before the caller moves it.
    const commands: string[] = [];
    const frames: FrameRequestCallback[] = [];
    const originalRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => {
      frames.push(callback);

      return frames.length;
    };
    document.execCommand = (command, _showUi, value) => {
      commands.push(command);
      const target = document.activeElement as HTMLTextAreaElement;
      const inserted = command === "delete" ? "" : (value ?? "");
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextValue = target.value.slice(0, start) + inserted + target.value.slice(end);
      const endCaret = start + inserted.length;
      target.value = nextValue;
      target.setSelectionRange(endCaret, endCaret);
      fireEvent.change(target, { target: { value: nextValue } });

      return true;
    };
    try {
      render(<Composer store={createStore()} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      textarea.focus();
      fireEvent.change(textarea, { target: { value: "1. one\n2. two\n3. three" } });
      textarea.setSelectionRange(6, 6);
      frames.length = 0;

      // Continuing an ordered list prevents the native newline, renumbers below,
      // and keeps the caret on the new item after the palette's animation frames run.
      expect(fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(false);
      for (const frame of frames) {
        frame(0);
      }
      expect(textarea.value).toBe("1. one\n2. \n3. two\n4. three");
      expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([10, 10]);

      // Pressing Shift+Enter again on the empty item deletes the marker via "delete".
      frames.length = 0;
      expect(fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(false);
      for (const frame of frames) {
        frame(0);
      }
      expect(textarea.value).toBe("1. one\n\n2. two\n3. three");
      expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([7, 7]);
      expect(commands).toEqual(["insertText", "insertText"]);

      // An empty item at the end of a list has an empty replacement and uses "delete".
      fireEvent.change(textarea, { target: { value: "- apple\n- " } });
      textarea.setSelectionRange(10, 10);
      frames.length = 0;
      expect(fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(false);
      for (const frame of frames) {
        frame(0);
      }
      expect(textarea.value).toBe("- apple\n");
      expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([8, 8]);
      expect(commands).toEqual(["insertText", "insertText", "delete"]);
    } finally {
      window.requestAnimationFrame = originalRaf;
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  test.each([
    ["/handoff", { kind: "runHostCommand", command: "handoff" }],
    [
      "/handoff keep the auth notes",
      { kind: "runHostCommand", command: "handoff", focus: "keep the auth notes" },
    ],
    ["/delete", { kind: "runHostCommand", command: "deleteSession" }],
    ["/new", { kind: "runHostCommand", command: "newSession" }],
    ["/restart", { kind: "runHostCommand", command: "restartCli" }],
    ["/hotkeys", { kind: "runHostCommand", command: "showHotkeys" }],
    ["/compact", { kind: "prompt", text: "/compact", images: undefined }],
    ["/compact soft", { kind: "prompt", text: "/compact soft", images: undefined }],
  ])("sends %s through the path that shows its busy state", (text, intent) => {
    // Render a connected composer and submit the command.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: text } });
    // A command the palette lists keeps it open; Escape closes it so Enter submits.
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // A handoff runs as a host command with its focus; omp reports a compaction through events.
    expect(store.sentIntents).toEqual([intent]);
    expect(textarea.value).toBe("");
  });

  test("a user's own command with an extension command's name goes to omp as a prompt", () => {
    // The live list carries a custom command named like an extension command.
    const store = createStore({ availableCommands: [{ name: "new", source: "custom" }] });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/new" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "prompt", text: "/new", images: undefined }]);
  });

  test.each(["$", "command", "button"])(
    "selects a model through %s without a prompt",
    async (route) => {
      // Supply a catalog and omp's own /switch entry so the real picker can select a model.
      const store = createStore(
        { availableCommands: [{ name: "switch", source: "builtin" }] },
        false,
        [model("test-model", "Test model", "openai")],
      );
      await act(async () => {
        render(<Composer store={store} />);
      });
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

      // Open the same palette through its selector or either submission route.
      fireEvent.change(textarea, { target: { value: route === "$" ? "$" : "/switch" } });
      if (route === "command") {
        fireEvent.keyDown(textarea, { key: "Enter" });
        fireEvent.keyDown(textarea, { key: "Enter" });
      } else if (route === "button") {
        fireEvent.click(screen.getByRole("button", { name: "Send message" }));
      }
      await screen.findByRole("option", { name: /Test model/ });
      fireEvent.keyDown(textarea, { key: "Enter" });

      // Selection changes the model, removes its selector and never sends a prompt.
      expect(store.sentIntents).toEqual([
        { kind: "setModel", provider: "openai", modelId: "test-model" },
      ]);
      expect(textarea.value).toBe("");
    },
  );

  test.each([
    ["/branch", "Branch from a message"],
    ["/tree", "Session tree"],
    ["/goal", "New goal"],
  ])("%s opens its picker above the composer without a prompt", (text, title) => {
    // Submit the command in a connected composer.
    const store = createStore({ sessionState: settledSession() });
    store.requestSessionTree = () => new Promise(() => {});
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: text } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The picker opens inside the composer and nothing reaches omp.
    const picker = screen.getByRole("dialog", { name: title });
    expect(picker.closest(".omp-composer")).not.toBeNull();
    expect(store.sentIntents).toEqual([]);
    expect(textarea.value).toBe("");
  });

  test("marks Cmd+Enter submissions as steers", () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);

    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "redirect now" } });
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });

    expect(store.sentIntents).toEqual([
      { kind: "prompt", text: "redirect now", images: undefined, steer: true },
    ]);
  });

  test("submits from the send button without steering", () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "plain send" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(store.sentIntents).toEqual([{ kind: "prompt", text: "plain send", images: undefined }]);
  });

  test("a loop that needs a prompt says so and takes a queued message only from its button", () => {
    const store = createStore({
      sessionState: settledSession({ loop: { state: "paused" } }),
      pendingQueue: [
        { id: "q1", text: "one" },
        { id: "q2", text: "/local" },
      ],
    });
    render(<Composer store={store} />);

    // An empty Enter sends nothing.
    const input = screen.getByPlaceholderText("The loop repeats your next prompt");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);

    // Only a message is sure to repeat; a command may never reach the agent.
    expect(screen.getAllByRole("button", { name: "Steer now" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Use as loop prompt" }));
    expect(store.sentIntents).toEqual([{ kind: "steerQueuedPrompt", id: "q1" }]);
  });

  test("steers the oldest queued follow-up when an empty draft is submitted", () => {
    // Render a streaming composer with queued prompts.
    const store = createStore({
      isStreaming: true,
      pendingQueue: [
        { id: "q1", text: "one" },
        { id: "q2", text: "two" },
      ],
    });
    render(<Composer store={store} />);

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "steerQueuedPrompt", id: "q1" }]);
  });

  test("Escape stops a running turn without forwarding the key", () => {
    // Render a streaming composer and observe forwarded keys.
    const store = createStore({ isStreaming: true });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    let forwarded = 0;
    const onKeyDown = () => {
      forwarded++;
    };
    window.addEventListener("keydown", onKeyDown);
    try {
      fireEvent.keyDown(textarea, { key: "Escape" });
      expect(store.sentIntents).toEqual([{ kind: "abort", path: [] }]);
      expect(forwarded).toBe(0);
    } finally {
      window.removeEventListener("keydown", onKeyDown);
    }
  });

  test("dismisses a palette error before aborting a streaming turn", async () => {
    // Render a streaming composer whose mention query fails.
    const store = createStore({ isStreaming: true }, true);
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "@" } });
    });
    expect(screen.getByText("Couldn’t load files.")).toBeTruthy();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(store.sentIntents).toEqual([{ kind: "abort", path: [] }]);
  });

  test("Escape leaves an empty search mode before it stops a running turn", () => {
    // Render a streaming composer and type a skill search that matches nothing.
    const store = createStore({ isStreaming: true });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "use /zzz" } });
    expect(screen.queryByRole("listbox")).toBeNull();

    // The first Escape only leaves search mode; the second stops the turn.
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(store.sentIntents).toEqual([{ kind: "abort", path: [] }]);
  });

  test("a search closed with Escape opens again in the next message", () => {
    // Render a composer with one command and close its palette with Escape.
    const store = createStore({ availableCommands: [{ name: "cost", source: "builtin" }] });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "/co" } });
    fireEvent.keyDown(textarea, { key: "Escape" });

    // Finish and send the command while the palette stays closed.
    fireEvent.change(textarea, { target: { value: "/cost" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "prompt", text: "/cost", images: undefined }]);

    // The same trigger at the same place in the new draft opens the palette again.
    fireEvent.change(textarea, { target: { value: "/" } });
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  test("submits explicitly attached files as context tags", () => {
    // Render a composer with an attachable active file.
    const store = createStore({ activeFile: "analysis.ipynb", isActiveTabAttachable: false });
    render(<Composer store={store} />);

    fireEvent.click(screen.getByRole("button", { name: "Attach analysis.ipynb" }));
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Explain this" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "Explain this\n\n<ide_opened_file>analysis.ipynb</ide_opened_file>",
        images: undefined,
      },
    ]);
  });

  test("inserts pushed context chips into the draft", async () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);

    await act(async () => {
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "selection", path: "sample.ts", startLine: 2, endLine: 5 },
      });
    });

    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("@sample.ts:L2-L5 ");
  });

  test("quotes pushed context chips with spaces and skips duplicate attachment tags", async () => {
    // Open a file under a directory with spaces and attach it as an active-file candidate.
    const path = "/Users/First Last/repo-b/src/sample.ts";
    const store = createStore({ activeFile: path, isActiveTabAttachable: true });
    render(<Composer store={store} />);
    fireEvent.click(screen.getByRole("button", { name: `Attach ${path}` }));

    // Push a selection chip for the same file and submit the prompt.
    await act(async () => {
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "selection", path, startLine: 2, endLine: 5 },
      });
    });
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.value).toBe('@"/Users/First Last/repo-b/src/sample.ts:L2-L5" ');
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The quoted selection mention already references the file, so no opened-file tag is appended.
    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: '@"/Users/First Last/repo-b/src/sample.ts:L2-L5"',
        images: undefined,
      },
    ]);
  });

  test("exposes a stop control while streaming", () => {
    // Render a streaming composer.
    const store = createStore({ isStreaming: true });
    render(<Composer store={store} />);

    fireEvent.click(screen.getByRole("button", { name: /stop/i }));

    expect(store.sentIntents).toEqual([{ kind: "abort", path: [] }]);
  });
  test("does not submit on Shift+Enter and forwards idle Escape to the host", () => {
    // Render a connected composer and observe forwarded keys.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    let forwarded = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        forwarded++;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    try {
      fireEvent.change(textarea, { target: { value: "line one" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
      fireEvent.keyDown(textarea, { key: "Escape" });

      expect(store.sentIntents).toEqual([]);
      expect(forwarded).toBe(1);
    } finally {
      window.removeEventListener("keydown", onKeyDown);
    }
  });

  test("Enter that accepts an IME candidate does not send the draft", () => {
    // Render a connected composer with a draft still being composed.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "にほん" } });

    // Only the Enter after composition ends sends the prompt.
    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toMatchObject([{ kind: "prompt", text: "にほん" }]);
  });

  test("Escape while the palette is open closes it without forwarding the key or aborting", () => {
    // Render a composer with an open command palette.
    const store = createStore({
      availableCommands: [{ name: "compact", source: "builtin" }],
    });
    render(<Composer store={store} />);

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/comp" } });
    let forwarded = 0;
    const onKeyDown = () => {
      forwarded++;
    };
    window.addEventListener("keydown", onKeyDown);
    try {
      fireEvent.keyDown(textarea, { key: "Escape" });
      expect(store.sentIntents).toEqual([]);
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(forwarded).toBe(0);
      expect(document.activeElement).toBe(textarea);
    } finally {
      window.removeEventListener("keydown", onKeyDown);
    }
  });

  test("freezes the draft and dock controls while disconnected, then sends it after reconnecting", () => {
    // Write a draft while connected, then lose the connection.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "send when ready" } });
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "dead" } }),
    );

    // The draft stays, but edits, submissions and dock controls are blocked.
    expect(textarea.readOnly).toBe(true);
    fireEvent.change(textarea, { target: { value: "edited offline" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("send when ready");
    expect(store.sentIntents).toEqual([]);
    expect(screen.getByRole("button", { name: "Modes" })).toBeDisabled();

    // Reconnecting unlocks the same draft for submission.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "ready" } }),
    );
    expect(textarea.readOnly).toBe(false);
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([
      { kind: "prompt", text: "send when ready", images: undefined },
    ]);
  });

  test("does not send an empty prompt, with or without an attached active file", () => {
    // Render a composer with an active file.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);

    const textarea = screen.getByRole("textbox");
    const send = screen.getByRole("button", { name: /send/i });
    expect(send).toBeDisabled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);

    fireEvent.change(textarea, { target: { value: "hi" } });
    expect(send).not.toBeDisabled();
  });

  test("persists attachments and input focus while the active editor changes", () => {
    // Render a composer with an attachable active file.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
    expect(document.activeElement).toBe(textarea);

    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeFile", value: undefined, isActiveTabAttachable: true },
      }),
    );
    expect(screen.getByRole("button", { name: "Remove src/app.ts" })).toBeTruthy();
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeFile", value: "src/other.ts", isActiveTabAttachable: true },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Attach src/other.ts" }));
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "Keep this draft\n\n<ide_opened_file>src/app.ts</ide_opened_file>\n\n<ide_opened_file>src/other.ts</ide_opened_file>",
        images: undefined,
      },
    ]);
  });

  test("keeps an explicit attachment when the same path appears only in code", () => {
    // Code examples are not file references carried by the prompt.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "explain `@src/app.ts`" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The explicit file still reaches the agent as context.
    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "explain `@src/app.ts`\n\n<ide_opened_file>src/app.ts</ide_opened_file>",
        images: undefined,
      },
    ]);
  });

  test("does not add tags for mentioned files or slash commands", () => {
    // Render a composer with an attachable active file.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "look at @src/app.ts" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      { kind: "prompt", text: "look at @src/app.ts", images: undefined },
    ]);

    act(() => {
      store.handleMessage({
        kind: "delta",
        delta: { kind: "availableCommands", value: [{ name: "advisor", source: "builtin" }] },
      });
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeFile", value: "README.md", isActiveTabAttachable: true },
      });
    });
    fireEvent.change(textarea, { target: { value: "/advisor" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      { kind: "prompt", text: "look at @src/app.ts", images: undefined },
      { kind: "prompt", text: "/advisor", images: undefined },
    ]);
  });

  test("pasting an image attaches it for prompt submission without inserting its filename", async () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    const image = new File(["image"], "Screenshot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { items: [{ type: "image/png", getAsFile: () => image }] },
    });

    expect(textarea.dispatchEvent(event)).toBe(false);
    await screen.findByRole("button", { name: "Remove image 1" });
    expect(textarea.value).toBe("");
    fireEvent.change(textarea, { target: { value: "Describe this" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "Describe this",
        images: [{ type: "image", data: "aW1hZ2U=", mimeType: "image/png" }],
      },
    ]);
  });

  test("a pasted image survives /hotkeys and /clear and goes out with the next message", async () => {
    // Paste an image into a connected composer.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    const image = new File(["image"], "Screenshot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { items: [{ type: "image/png", getAsFile: () => image }] },
    });
    textarea.dispatchEvent(event);
    await screen.findByRole("button", { name: "Remove image 1" });

    // /hotkeys runs locally and clears only its own text.
    fireEvent.change(textarea, { target: { value: "/hotkeys" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");
    expect(screen.getByRole("button", { name: "Remove image 1" })).toBeTruthy();

    // /clear keeps the session, so it also clears only its own text.
    fireEvent.change(textarea, { target: { value: "/clear" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");
    expect(screen.getByRole("button", { name: "Remove image 1" })).toBeTruthy();

    // The next message carries the image.
    fireEvent.change(textarea, { target: { value: "Describe this" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      { kind: "runHostCommand", command: "showHotkeys" },
      { kind: "runHostCommand", command: "clearContext" },
      {
        kind: "prompt",
        text: "Describe this",
        images: [{ type: "image", data: "aW1hZ2U=", mimeType: "image/png" }],
      },
    ]);
  });

  test("the attach button adds each picked file once", async () => {
    // Answer every picker request with the same two files, one of them already attached.
    const store = createStore();
    const send = store.sendIntent.bind(store);
    store.sendIntent = (intent) => {
      if (intent.kind !== "pickFiles") {
        send(intent);
        return;
      }
      queueMicrotask(() =>
        store.handleMessage({
          kind: "mentionPathResults",
          requestId: intent.requestId,
          paths: ["src/app.ts", "/outside/notes.md"],
        }),
      );
    };
    render(<Composer store={store} />);

    // Picking twice keeps one card per file.
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    await screen.findByRole("button", { name: "Remove src/app.ts" });
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    await act(async () => {});
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(2);

    // The picked files reach the agent as opened-file tags.
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "Read these" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "Read these\n\n<ide_opened_file>src/app.ts</ide_opened_file>\n\n<ide_opened_file>/outside/notes.md</ide_opened_file>",
        images: undefined,
      },
    ]);
  });

  test("disables Fast where omp reports no support, but never while Fast shows on", () => {
    // Arrange: a model without Fast support, with Fast left on from the previous model.
    const store = createStore({
      sessionState: settledSession({ fastModeSupported: false, fastModeEnabled: true }),
      activeModeToggles: ["fast"],
    });
    render(<Composer store={store} />);
    fireEvent.click(document.querySelector(".omp-mode-chip") as HTMLButtonElement);
    const fast = () => screen.getByRole("switch", { name: "Fast" }) as HTMLButtonElement;
    expect(fast().disabled).toBe(false);

    // Act: `/fast off` turns the switch off before any new state arrives.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "activeModeToggles", value: [] } }),
    );

    // Assert: now off on an unsupported model, the switch is disabled.
    expect(fast().disabled).toBe(true);

    // A model omp reports as supported enables it again.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "sessionState", value: settledSession({ fastModeSupported: true }) },
      }),
    );
    expect(fast().disabled).toBe(false);
  });

  test("initializes hooks before the first snapshot and preserves a draft across icon refreshes", () => {
    // Initialization must not add hooks, and a presentation prop must not remount the draft.
    const store = new HostStore();
    const view = render(<Composer store={store} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    act(() => store.handleMessage({ kind: "snapshot", state: createStore().getSnapshot()! }));
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });
    view.rerender(<Composer store={store} fileIconsRevision={1} />);
    expect(screen.getByRole("textbox")).toBe(textarea);
    expect(textarea.value).toBe("Keep this draft");
  });

  test("a session change makes the draft read-only and does not defer Enter", () => {
    // Keep an existing draft while session preparation temporarily blocks submissions.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "connectionState", value: "changing-session" },
      }),
    );

    // Enter must neither send nor queue text while the input is read-only.
    expect(textarea.readOnly).toBe(true);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
    expect(textarea.value).toBe("Keep this draft");

    // A refused session change unlocks the draft without sending it automatically.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "connectionState", value: "ready" },
      }),
    );
    expect(textarea.readOnly).toBe(false);
    expect(textarea.value).toBe("Keep this draft");
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      { kind: "prompt", text: "Keep this draft", images: undefined },
    ]);
  });

  test("restores a branched message once and acknowledges it to the host", () => {
    // Start from a child session that owes the composer one restored draft.
    const restore = {
      id: "restore-1",
      sessionId: "child",
      text: "continue from here",
      images: [{ type: "image" as const, mimeType: "image/png", data: "AAAA" }],
    };
    const store = createStore({
      sessionState: settledSession({ sessionId: "child" }),
      composerRestore: restore,
    });

    render(<Composer store={store} />);

    // The selected message becomes the draft, with the images that survived.
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("continue from here");
    expect(store.sentIntents).toContainEqual({
      kind: "composerRestoreApplied",
      sessionId: "child",
      id: "restore-1",
    });

    // Editing afterwards must survive the acknowledgement round trip.
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "edited" } });
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "composerRestore", value: undefined },
      }),
    );
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("edited");
  });

  test("ignores another session's restoration without overwriting or acknowledging it", () => {
    // Keep the current session's draft before an unrelated restoration arrives.
    const store = createStore({ sessionState: settledSession() });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Current session draft" } });
    const restore = {
      id: "other-session-draft",
      sessionId: "other",
      text: "Other session draft",
      images: [{ type: "image" as const, mimeType: "image/png", data: "AAAA" }],
    };

    // A delayed draft must not cross the session boundary.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "composerRestore", value: restore } }),
    );
    expect(textarea.value).toBe("Current session draft");
    expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
    expect(store.sentIntents).toEqual([]);

    // If its own session becomes current, the unacknowledged draft can still restore.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "sessionState", value: settledSession({ sessionId: "other" }) },
      }),
    );
    expect(textarea.value).toBe("Other session draft");
    expect(store.sentIntents).toContainEqual({
      kind: "composerRestoreApplied",
      sessionId: "other",
      id: "other-session-draft",
    });
  });

  test("delivers a restoration that arrived before the composer mounted", () => {
    // The view can reload while the host still holds an unacknowledged draft.
    const store = createStore({ sessionState: settledSession() });
    const restore = {
      id: "restore-2",
      sessionId: "session-1",
      text: "restored after reload",
      images: [],
    };
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "composerRestore", value: restore } }),
    );

    render(<Composer store={store} />);

    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "restored after reload",
    );
  });

  describe("sent-message history", () => {
    /**
     * Builds a saved user message for composer recall.
     *
     * @param id the transcript identity
     * @param content the prompt text or mixed content
     * @returns a complete user transcript entry
     */
    function promptEntry(id: string, content: UserMessage["content"]): MessageEntry {
      return {
        type: "message",
        id,
        parentId: null,
        timestamp: "2026-01-01T00:00:00.000Z",
        message: { role: "user", content, timestamp: 0 },
      };
    }

    test("walks saved prompts from an empty composer and returns to empty", async () => {
      // Rehydrate a multiline prompt followed by a newer prompt.
      const store = createStore({
        entries: [promptEntry("old", "First\nsecond line"), promptEntry("new", "Newest")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

      // Recall keeps the caret at the end without requiring boundary movement.
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false);
      expect(textarea.value).toBe("Newest");
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false);
      expect(textarea.value).toBe("First\nsecond line");
      textarea.setSelectionRange(0, 0);
      await act(async () => {
        const { promise, resolve } = Promise.withResolvers<number>();
        requestAnimationFrame(resolve);
        await promise;
      });
      expect(textarea.selectionStart).toBe(17);
      expect(textarea.selectionEnd).toBe(17);

      // The oldest prompt does not wrap; Down eventually restores an empty input.
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false);
      expect(textarea.value).toBe("First\nsecond line");
      textarea.setSelectionRange(0, 0);
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(false);
      expect(textarea.value).toBe("Newest");
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(false);
      expect(textarea.value).toBe("");
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(true);
    });

    test("recalls prompt text without resending removed file attachments", () => {
      // Send a prompt with two attached files through the real optimistic transcript.
      const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "activeFile", value: "src/other.ts", isActiveTabAttachable: true },
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Attach src/other.ts" }));
      fireEvent.change(textarea, { target: { value: "Explain this" } });
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([
        {
          kind: "prompt",
          text: "Explain this\n\n<ide_opened_file>src/app.ts</ide_opened_file>\n\n<ide_opened_file>src/other.ts</ide_opened_file>",
          images: undefined,
        },
      ]);

      // Sending clears the attachments, so a recalled prompt does not carry them as hidden context.
      expect(screen.queryByRole("button", { name: "Remove src/app.ts" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Remove src/other.ts" })).toBeNull();
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Explain this");
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents.at(-1)).toEqual({
        kind: "prompt",
        text: "Explain this",
        images: undefined,
      });
    });

    test("keeps attachments for a slash command and sends them with the next message", () => {
      // Attach a file, then run a command that goes to omp unchanged.
      const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
      fireEvent.change(textarea, { target: { value: "/compact" } });
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([{ kind: "prompt", text: "/compact", images: undefined }]);
      expect(screen.getByRole("button", { name: "Remove src/app.ts" })).toBeTruthy();

      // The next message carries the file and clears it.
      fireEvent.change(textarea, { target: { value: "Explain this" } });
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents.at(-1)).toEqual({
        kind: "prompt",
        text: "Explain this\n\n<ide_opened_file>src/app.ts</ide_opened_file>",
        images: undefined,
      });
      expect(screen.queryByRole("button", { name: "Remove src/app.ts" })).toBeNull();
    });

    test.each([
      ["indented", "Example:\n\n    <ide_opened_file>sample.ts</ide_opened_file>", true],
      ["fenced", "```xml\n<ide_opened_file>sample.ts</ide_opened_file>\n```", true],
      ["inline", "Example: `<ide_opened_file>sample.ts</ide_opened_file>`", true],
      ["unclosed fenced", "```xml\n<ide_opened_file>sample.ts</ide_opened_file>", false],
    ] as const)("preserves attachment-tag examples in %s code", (_kind, text, hasCarrier) => {
      // Rehydrated prompts can contain a literal example and a real carrier for the same file.
      const store = createStore({
        entries: [
          promptEntry(
            "saved",
            hasCarrier ? `${text}\n\n<ide_opened_file>sample.ts</ide_opened_file>` : text,
          ),
        ],
      });
      render(<Composer store={store} />);

      // Only trailing prose carriers disappear; code remains editable as written.
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe(text);
    });

    test("protects a non-empty draft and ends recall after an edit", () => {
      // Even a draft whose text matches a saved prompt is not a recalled message.
      const store = createStore({
        entries: [promptEntry("old", "Older"), promptEntry("new", "Newest")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: "Newest" } });
      textarea.setSelectionRange(0, 0);
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(true);
      expect(textarea.value).toBe("Newest");

      // Editing and then undoing the edit must not resume recall.
      fireEvent.change(textarea, { target: { value: "" } });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      fireEvent.change(textarea, { target: { value: "Newest edited" } });
      fireEvent.change(textarea, { target: { value: "Newest" } });
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(true);
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(true);
      expect(textarea.value).toBe("Newest");
    });

    test("uses each latest text once and skips non-user and image-only entries", () => {
      // Mixed content contributes only its text; non-user content never enters recall.
      const store = createStore({
        entries: [
          promptEntry("duplicate-old", "Repeated"),
          promptEntry("middle", "Middle"),
          promptEntry("image", [{ type: "image", mimeType: "image/png", data: "AAAA" }]),
          promptEntry("blank", " \n "),
          promptEntry("duplicate-new", [
            { type: "text", text: "Repeated" },
            { type: "image", mimeType: "image/png", data: "AAAA" },
          ]),
          {
            ...promptEntry("developer", ""),
            message: { role: "developer", content: "Not a user prompt", timestamp: 0 },
          },
        ],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

      // Repetition keeps only its latest position and images are not reattached.
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Repeated");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Middle");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Middle");
      expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
    });

    test("includes new submissions and keeps its position when another prompt arrives", () => {
      // Send a fresh prompt through the real store's optimistic transcript.
      const store = createStore({ entries: [promptEntry("old", "Older")] });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: "Newly sent" } });
      fireEvent.keyDown(textarea, { key: "Enter" });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Newly sent");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Older");

      // A replacement settles the echo and adds another message without moving recall.
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: {
            kind: "entriesReplaced",
            entries: [
              promptEntry("old", "Older"),
              promptEntry("sent", "Newly sent"),
              promptEntry("later", "Later"),
            ],
            branchableEntryIds: [],
          },
        }),
      );
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(textarea.value).toBe("Newly sent");
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(textarea.value).toBe("Later");
    });

    test("resets navigation when the session changes", () => {
      // The same text in two sessions must not carry browsing mode across them.
      const store = createStore({
        sessionState: settledSession(),
        entries: [promptEntry("first", "Shared text")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Shared text");

      // A replacement session owns only its own history.
      act(() =>
        store.handleMessage({
          kind: "snapshot",
          state: readySnapshot({
            sessionState: settledSession({ sessionId: "other" }),
            entries: [promptEntry("other", "Other prompt"), promptEntry("shared", "Shared text")],
          }),
        }),
      );
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(true);
      expect(textarea.value).toBe("Shared text");
      fireEvent.change(textarea, { target: { value: "" } });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Other prompt");
    });

    test("recalls commands without opening the completion palette", () => {
      // Recalling a slash command must leave the arrows available to history.
      const store = createStore({
        availableCommands: [{ name: "compact", source: "builtin" }],
        entries: [promptEntry("old", "Older"), promptEntry("command", "/compact")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("/compact");
      expect(screen.queryByRole("listbox")).toBeNull();
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("Older");

      // Editing exits recall and lets the palette own arrows as usual.
      fireEvent.change(textarea, { target: { value: "/comp" } });
      expect(screen.getByRole("listbox")).toBeTruthy();
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(textarea.value).toBe("/comp");
    });

    test("leaves modified arrows and IME input untouched", () => {
      // Other keyboard commands retain the empty input and their default handling.
      const store = createStore({ entries: [promptEntry("saved", "Saved")] });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      for (const modifier of ["shiftKey", "ctrlKey", "altKey", "metaKey", "isComposing"]) {
        expect(fireEvent.keyDown(textarea, { key: "ArrowUp", [modifier]: true })).toBe(true);
        expect(textarea.value).toBe("");
      }
    });

    test.each(["dead", "changing-session"] as const)(
      "does not recall while the connection is %s",
      (connectionState) => {
        // Read-only inputs must not be changed by keyboard history.
        const store = createStore({
          connectionState,
          entries: [promptEntry("saved", "Saved")],
        });
        render(<Composer store={store} />);
        const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
        expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(true);
        expect(textarea.value).toBe("");
      },
    );

    test("does not recall in a running subagent view", () => {
      // Neither the main history nor the projected subagent history is available here.
      const store = createStore({
        entries: [promptEntry("main", "Main prompt")],
        subagents: [{ id: "Scout", index: 0, agent: "scout", status: "running" }],
        subagentView: {
          path: ["Scout"],
          available: true,
          entries: [promptEntry("worker", "Worker prompt")],
          activeTools: [],
          senders: {},
        },
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      expect(textarea.readOnly).toBe(false);
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(true);
      expect(textarea.value).toBe("");
    });
  });

  describe("in a subagent view", () => {
    /**
     * Builds a store with one subagent open in the given state.
     *
     * @param status the subagent's lifecycle state
     * @returns the store with its recorded intents
     */
    const subagentStore = (status: "running" | "completed") =>
      createStore({
        isStreaming: true,
        subagents: [
          {
            id: "Explore",
            index: 0,
            agent: "scout",
            status,
            model: "anthropic/claude-x",
            modelRole: "slow",
          },
        ],
        subagentView: {
          path: ["Explore"],
          available: true,
          entries: [],
          activeTools: [],
          senders: {},
        },
      });

    test("sends everything typed, host commands included, to the subagent and stops only it", () => {
      // A running subagent is on screen while the main turn also runs.
      const store = subagentStore("running");
      render(<Composer store={store} />);

      // /compact goes to the subagent as text, not to the main session.
      const textarea = screen.getByRole("textbox");
      fireEvent.change(textarea, { target: { value: "/compact" } });
      fireEvent.keyDown(textarea, { key: "Enter" });
      fireEvent.click(screen.getByRole("button", { name: "Stop this agent" }));

      // Only subagent intents leave the composer; its model is shown, the modes card is not.
      expect(store.sentIntents).toEqual([
        { kind: "steerSubagent", text: "/compact", path: ["Explore"] },
        { kind: "cancelSubagent", path: ["Explore"] },
      ]);
      expect(screen.getByText("anthropic")).toBeTruthy();
      expect(screen.getByText("claude-x")).toBeTruthy();
      // The profile and the role sit beside the model; the role shows its name and id.
      expect(screen.getByTitle("Agent profile").textContent).toBe("Scout");
      const role = screen.getByText("Thinking (slow)");
      expect(role.getAttribute("data-role")).toBe("slow");
      expect(role.getAttribute("title")).toBe(
        "Thinking role: A stronger model for hard reasoning.",
      );
    });

    test("shows the subagent's waiting messages without actions until it takes them", () => {
      // A running subagent is on screen.
      const store = subagentStore("running");
      render(<Composer store={store} />);

      // omp reports a waiting message: it shows as a row that offers neither steer nor remove.
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "subagentQueue", value: ["Also check the tests"] },
        }),
      );
      const row = screen.getByRole("listitem");
      expect(row.textContent).toContain("Also check the tests");
      expect(within(row).queryAllByRole("button")).toEqual([]);

      // Once the subagent takes it, the row goes.
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "subagentQueue", value: [] } }),
      );
      expect(screen.queryByRole("listitem")).toBeNull();
    });

    test("holds Send, Stop and Escape while another conversation is opening", () => {
      // The main chat runs a turn, and the user has just clicked a subagent row.
      const store = createStore({ isStreaming: true });
      render(<Composer store={store} />);
      act(() => store.sendIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 }));
      store.sentIntents.length = 0;

      // Until the host shows the subagent, nothing reaches the main agent.
      const textarea = screen.getByRole("textbox");
      fireEvent.keyDown(textarea, { key: "Escape" });
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(
        (screen.getByRole("button", { name: "Stop generating" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(store.sentIntents).toEqual([]);

      // Once the host shows the result, Stop works again.
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
      expect(store.sentIntents).toEqual([{ kind: "abort", path: [] }]);
    });

    test("a subagent that no longer runs takes no input", () => {
      // The subagent has finished; the main turn still runs.
      const store = subagentStore("completed");
      render(<Composer store={store} />);

      // The input is read-only and says why.
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      expect(textarea.readOnly).toBe(true);
      expect(textarea.placeholder).toBe("This agent is not running");
      expect(screen.queryByRole("button", { name: "Stop this agent" })).toBeNull();
    });

    test("renders again for its subagent's status, not for its tokens or other workers", () => {
      // A running subagent is on screen next to another running worker.
      const store = subagentStore("running");
      const explore = store.getSnapshot()!.subagents[0]!;
      const other = { id: "Other", index: 1, agent: "task", status: "running" as const };
      let commits = 0;
      render(
        <Profiler id="composer" onRender={() => commits++}>
          <Composer store={store} />
        </Profiler>,
      );
      commits = 0;

      // Tokens of the open subagent and progress of another worker leave the composer alone.
      act(() => {
        for (const text of ["a", "ab", "abc"]) {
          store.handleMessage({
            kind: "delta",
            delta: {
              kind: "subagentStreamingMessage",
              value: { role: "assistant", content: [{ type: "text", text }] } as never,
            },
          });
        }
        for (const lastIntent of ["one", "two"]) {
          store.handleMessage({
            kind: "delta",
            delta: { kind: "subagents", value: [explore, { ...other, lastIntent }] },
          });
        }
      });
      expect(commits).toBe(0);

      // Its own completion renders the composer, which becomes read-only.
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "subagents", value: [{ ...explore, status: "completed" }, other] },
        }),
      );
      expect(commits).toBeGreaterThan(0);
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).readOnly).toBe(true);
    });

    test("leaving the subagent view brings back the main draft", () => {
      // A draft is typed in the main chat, then a subagent opens.
      const store = subagentStore("running");
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } }),
      );
      render(<Composer store={store} />);
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "main draft" } });
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: {
            kind: "subagentView",
            value: {
              path: ["Explore"],
              available: true,
              entries: [],
              activeTools: [],
              senders: {},
            },
          },
        }),
      );

      // The subagent starts with its own empty draft; returning restores the main one.
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } }),
      );
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("main draft");
    });
  });

  test("keeps an explicit attachment outside a prompt's final code fence", async () => {
    // Send a fenced example together with a separately attached file.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "```text\n@README.md\n```" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The emitted prompt must preserve code and expose the attached file on reload.
    const prompt = store.sentIntents[0] as { text: string };
    const container = document.createElement("div");
    container.innerHTML = userMessageHtml(prompt.text, new Set(["src/app.ts"])).__html;
    expect(container.querySelector("code")?.textContent?.trim()).toBe("@README.md");
    expect(attachedFilePaths(prompt.text, new Set(["src/app.ts"]))).toEqual(["src/app.ts"]);
  });
});

describe("Composer side questions", () => {
  type Store = ReturnType<typeof createStore>;

  /**
   * Replaces the session's side-question topics, as the host's delta does.
   *
   * @param store the store receiving the topics
   * @param topics the topics, newest first
   */
  const deliverTopics = (store: Store, ...topics: BtwTopic[]) =>
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "btwTopics", value: topics } }));

  /**
   * Opens or closes a topic's popup, as the host's delta does.
   *
   * @param store the store receiving the change
   * @param recordId the topic whose popup is open; undefined once it closed
   */
  const deliverOpenTopic = (store: Store, recordId?: string) =>
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "btwOpenTopic", value: recordId } }),
    );

  /**
   * Checks the composer asked the host to open or close a popup, drops that intent so later
   * checks see only the rest, and applies the host's answer.
   *
   * @param store the store whose last intent is the request
   * @param recordId the topic the composer asked to open; undefined for a close
   */
  const confirmOpenTopic = (store: Store, recordId?: string) => {
    expect(store.sentIntents.pop()).toEqual(
      recordId === undefined ? { kind: "setBtwOpenTopic" } : { kind: "setBtwOpenTopic", recordId },
    );
    deliverOpenTopic(store, recordId);
  };

  /**
   * Answers the latest side-question request as accepted by omp.
   *
   * @param store the store whose request is answered
   */
  const acceptBtw = async (store: Store) => {
    const request = store.sentIntents.findLast(
      (intent) => (intent as { kind: string }).kind === "btw",
    ) as { requestId: string };
    await act(async () => {
      store.handleMessage({ kind: "btwStarted", requestId: request.requestId });
    });
  };

  /**
   * Opens a topic through the dock button and the picker, with the host's answer.
   *
   * @param store the store the composer talks to
   * @param question the opening question of the topic to open
   * @param recordId the id of that topic
   */
  const pickTopic = (store: Store, question: string, recordId = "topic-1") => {
    fireEvent.click(screen.getByRole("button", { name: /^\d+ side questions?\b/ }));
    fireEvent.click(screen.getByRole("option", { name: new RegExp(question) }));
    confirmOpenTopic(store, recordId);
  };

  /**
   * Lists the kinds of intents sent so far.
   *
   * @param store the store whose intents are listed
   * @returns the intent kinds in order
   */
  const kinds = (store: Store) =>
    store.sentIntents.map((intent) => (intent as { kind: string }).kind);

  test("/btw text starts a topic, the host opens it and the main attachments stay", async () => {
    // A main draft holds a pasted image.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        items: [
          {
            type: "image/png",
            getAsFile: () => new File(["image"], "a.png", { type: "image/png" }),
          },
        ],
      },
    });
    textarea.dispatchEvent(event);
    await screen.findByRole("button", { name: "Remove image 1" });

    // /btw asks a new question; the composer opens nothing itself.
    fireEvent.change(textarea, { target: { value: "/btw why is it slow?" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      {
        kind: "btw",
        requestId: expect.any(String),
        question: "why is it slow?",
        sessionId: "",
        revision: 0,
      },
    ]);
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();

    // The host stores the topic, opens its popup, then answers the request.
    deliverTopics(store, btwTopic({ id: "t1", question: "why is it slow?", status: "running" }));
    deliverOpenTopic(store, "t1");
    await acceptBtw(store);
    expect(kinds(store)).toEqual(["btw"]);

    // The topic opens with its chip and its own empty draft; the image waits in the main draft.
    expect(screen.getByRole("dialog", { name: "Side question" })).toBeTruthy();
    expect(screen.getByText("Side question: why is it slow?")).toBeTruthy();
    expect(textarea.value).toBe("");
    expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
    fireEvent.change(textarea, { target: { value: "topic draft" } });

    // Returning to the main chat brings back its draft without the sent command, image included.
    fireEvent.click(screen.getByRole("button", { name: "Return to the main chat" }));
    confirmOpenTopic(store);
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(textarea.value).toBe("");
    expect(screen.getByRole("button", { name: "Remove image 1" })).toBeTruthy();
    fireEvent.change(textarea, { target: { value: "main draft" } });

    // Each target keeps its own draft.
    deliverTopics(store, btwTopic({ id: "t1", question: "why is it slow?" }));
    pickTopic(store, "why is it slow", "t1");
    expect(textarea.value).toBe("topic draft");
    fireEvent.keyDown(textarea, { key: "Escape" });
    confirmOpenTopic(store);
    expect(textarea.value).toBe("main draft");
  });

  test("a reload brings back the open topic with its partial answer", () => {
    // The host held the popup of a running topic open when the view reloaded.
    const store = createStore({
      btwTopics: [btwTopic({ status: "running", answer: "Half an answer" })],
      btwOpenTopicId: "topic-1",
    });
    render(<Composer store={store} />);

    // The popup is back in topic mode with the text streamed so far.
    const dialog = screen.getByRole("dialog", { name: "Side question" });
    expect(within(dialog).getByText(/Half an answer/)).toBeTruthy();
    expect(screen.getByText("Side question: What is this?")).toBeTruthy();
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe("Ask a follow-up");
    expect(store.sentIntents).toEqual([]);
  });

  test("a reload keeps a closed topic closed", () => {
    // The topic exists, but the user had closed its popup.
    const store = createStore({ btwTopics: [btwTopic({ status: "running", answer: "Half" })] });
    render(<Composer store={store} />);

    // The composer talks to the main chat.
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(screen.queryByText(/Side question:/)).toBeNull();
    expect(screen.getByRole("textbox").getAttribute("placeholder")).not.toBe("Ask a follow-up");
  });

  test("a failed /btw keeps the draft and opens nothing", async () => {
    // omp rejects the question.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "/btw why?" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    const request = store.sentIntents[0] as { requestId: string };
    await act(async () => {
      store.handleMessage({ kind: "requestFailed", requestId: request.requestId });
    });

    // The draft stays in the main chat.
    expect(textarea.value).toBe("/btw why?");
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
  });

  test.each(["command", "dock button"])("%s opens the topic picker", (route) => {
    // The session has one topic.
    const store = createStore({ btwTopics: [btwTopic()] });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Either route lists the topics without asking anything.
    if (route === "command") {
      fireEvent.change(textarea, { target: { value: "/btw" } });
      fireEvent.keyDown(textarea, { key: "Escape" });
      fireEvent.keyDown(textarea, { key: "Enter" });
    } else {
      fireEvent.click(screen.getByRole("button", { name: "1 side question" }));
    }
    const picker = screen.getByRole("dialog", { name: "Side questions" });
    expect(picker.closest(".omp-composer")).not.toBeNull();
    expect(store.sentIntents).toEqual([]);
    expect(textarea.value).toBe("");

    // Picking a row asks the host to open that topic.
    fireEvent.click(screen.getByRole("option", { name: /What is this/ }));
    expect(screen.queryByRole("dialog", { name: "Side questions" })).toBeNull();
    confirmOpenTopic(store, "topic-1");
    expect(screen.getByRole("dialog", { name: "Side question" })).toBeTruthy();
  });

  test("Send in a topic asks a follow-up there and the boundary keeps the topic open", async () => {
    // A finished topic is open while the main turn runs.
    const store = createStore({ isStreaming: true, btwTopics: [btwTopic({ id: "t1" })] });
    render(<Composer store={store} />);
    pickTopic(store, "What is this", "t1");
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Focus, typing, clicks on the chip and Send stay inside the boundary.
    fireEvent.focus(textarea);
    fireEvent.pointerDown(textarea);
    fireEvent.change(textarea, { target: { value: "  and then?  " } });
    fireEvent.pointerDown(screen.getByText("Side question: What is this?"));
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(screen.getByRole("dialog", { name: "Side question" })).toBeTruthy();

    // The follow-up goes to the topic, never to the main session; omp's acceptance clears it.
    expect(store.sentIntents).toEqual([
      {
        kind: "btw",
        requestId: expect.any(String),
        question: "and then?",
        recordId: "t1",
        sessionId: "",
        revision: 0,
      },
    ]);
    expect(textarea.value).toBe("  and then?  ");
    await acceptBtw(store);
    expect(textarea.value).toBe("");
    expect(screen.getByRole("dialog", { name: "Side question" })).toBeTruthy();
  });

  test("a press outside the composer returns it to the main agent while the answer runs", () => {
    // A running topic is open.
    const store = createStore({ btwTopics: [btwTopic({ status: "running" })] });
    render(
      <>
        <button type="button">Elsewhere</button>
        <Composer store={store} />
      </>,
    );
    pickTopic(store, "What is this");

    // A press inside the popup keeps it; one outside closes it without stopping the answer.
    fireEvent.pointerDown(screen.getByRole("dialog", { name: "Side question" }));
    expect(store.sentIntents).toEqual([]);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    confirmOpenTopic(store);
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(screen.queryByText(/Side question:/)).toBeNull();
    expect(store.sentIntents).toEqual([]);
  });

  test("another dock control closes the topic and opens its own popover while the answer runs", () => {
    // A running topic is open.
    const store = createStore({ btwTopics: [btwTopic({ id: "t1", status: "running" })] });
    render(<Composer store={store} />);
    pickTopic(store, "What is this", "t1");

    // The Model control lies outside the topic's boundary: the topic closes and the picker opens.
    const model = screen.getByRole("button", { name: "Pick a model" });
    fireEvent.pointerDown(model);
    fireEvent.click(model);
    confirmOpenTopic(store);
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
    expect(screen.getByRole("textbox").getAttribute("placeholder")).not.toBe("Ask a follow-up");

    // The answer keeps running.
    expect(store.sentIntents).toEqual([]);
  });

  test("the dock button lists the topics over the open topic, which stays open", () => {
    // A running topic is open next to a finished one.
    const store = createStore({
      btwTopics: [
        btwTopic({ id: "t2", question: "Second?", status: "running" }),
        btwTopic({ id: "t1", question: "First?" }),
      ],
    });
    render(<Composer store={store} />);
    pickTopic(store, "Second", "t2");
    const isTopicOpen = () => screen.queryByRole("dialog", { name: "Side question" }) !== null;

    // The dock button is inside the boundary: the picker opens and the topic stays open beneath it.
    const trigger = screen.getByRole("button", { name: /^\d+ side questions?\b/ });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    const picker = screen.getByRole("dialog", { name: "Side questions" });
    expect(isTopicOpen()).toBe(true);

    // Escape closes only the picker, without stopping the running answer.
    fireEvent.keyDown(picker, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Side questions" })).toBeNull();
    expect(isTopicOpen()).toBe(true);
    expect(store.sentIntents).toEqual([]);

    // Picking another topic switches the open one.
    pickTopic(store, "First", "t1");
    expect(screen.getByText("Side question: First?")).toBeTruthy();
  });

  test.each(["popup", "dock"])(
    "Escape on %s Stop stops the answer, then closes the topic",
    (location) => {
      // A running topic is open while the main turn also runs.
      const store = createStore({
        isStreaming: true,
        btwTopics: [btwTopic({ id: "t1", status: "running" })],
      });
      render(<Composer store={store} />);
      pickTopic(store, "What is this", "t1");
      const dialog = screen.getByRole("dialog", { name: "Side question" });
      const stops = screen.getAllByRole("button", { name: "Stop the side question" });
      const stop = stops.find((button) => dialog.contains(button) === (location === "popup"));
      stop!.focus();

      // Escape stops only the side question and keeps the popup open.
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(store.sentIntents).toEqual([{ kind: "btwCancel", recordId: "t1" }]);
      expect(screen.getByRole("dialog", { name: "Side question" })).toBeTruthy();

      // The focused Stop goes away; the next real key target must still be in the topic.
      deliverTopics(store, btwTopic({ id: "t1", status: "cancelled" }));
      const send = screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });
      expect(send.disabled).toBe(true);
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Close side question");
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      confirmOpenTopic(store);
      expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
      expect(kinds(store)).toEqual(["btwCancel"]);

      // Back in the main chat, Escape stops the main turn again.
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
      expect(kinds(store)).toEqual(["btwCancel", "abort"]);
    },
  );

  test("Escape after a click on the popup or its chip stays in the topic", () => {
    // A running topic is open while the main turn also runs.
    const store = createStore({
      isStreaming: true,
      btwTopics: [btwTopic({ id: "t1", status: "running" })],
    });
    render(<Composer store={store} />);
    pickTopic(store, "What is this", "t1");
    const dialog = screen.getByRole("dialog", { name: "Side question" });

    // A click on the popup text focuses its root, so Escape stops only the side question.
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(kinds(store)).toEqual(["btwCancel"]);

    // Once idle, Escape on the focused chip closes the topic without stopping the main turn.
    deliverTopics(store, btwTopic({ id: "t1", status: "cancelled" }));
    const chip = screen.getByText("Side question: What is this?").parentElement as HTMLElement;
    chip.focus();
    expect(document.activeElement).toBe(chip);
    fireEvent.keyDown(chip, { key: "Escape" });
    confirmOpenTopic(store);
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(kinds(store)).toEqual(["btwCancel"]);
  });

  test("a topic replaces the main Stop and holds Send while another side question runs", () => {
    // The main turn runs, topic t2 answers, and the finished topic t1 is open.
    const store = createStore({
      isStreaming: true,
      btwTopics: [
        btwTopic({ id: "t2", question: "Second?", status: "running" }),
        btwTopic({ id: "t1", question: "First?" }),
      ],
    });
    render(<Composer store={store} />);
    expect(screen.getByRole("button", { name: "Stop generating" })).toBeTruthy();
    pickTopic(store, "First", "t1");
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "follow-up" } });

    // No main Stop; Send and Enter wait for the running side question.
    expect(screen.queryByRole("button", { name: "Stop generating" })).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);

    // The running topic's own dock action is its Stop.
    pickTopic(store, "Second", "t2");
    const dockStop = screen
      .getAllByRole("button", { name: "Stop the side question" })
      .find((button) => !button.closest('[role="dialog"]'));
    fireEvent.click(dockStop!);
    expect(store.sentIntents).toEqual([{ kind: "btwCancel", recordId: "t2" }]);
  });

  test("the popup follows the host, a dropped topic closes it and a subagent view hides the button", () => {
    // The host holds a topic open.
    const store = createStore({ btwTopics: [btwTopic()], btwOpenTopicId: "topic-1" });
    render(<Composer store={store} />);
    const isOpen = () => screen.queryByRole("dialog", { name: "Side question" }) !== null;
    expect(isOpen()).toBe(true);

    // The host closes it, as on a session change or a subagent view, without the composer asking.
    deliverOpenTopic(store);
    expect(isOpen()).toBe(false);

    // A topic omp no longer lists shows no popup.
    deliverOpenTopic(store, "topic-1");
    deliverTopics(store);
    expect(isOpen()).toBe(false);

    // A subagent view hides the dock button.
    deliverOpenTopic(store);
    deliverTopics(store, btwTopic());
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "subagentView",
          value: { path: ["Explore"], available: true, entries: [], activeTools: [], senders: {} },
        },
      }),
    );
    expect(screen.queryByRole("button", { name: /^\d+ side questions?\b/ })).toBeNull();
    expect(store.sentIntents).toEqual([]);
  });

  test("answer tokens of a side question do not render the composer while its topic is closed", () => {
    // A side question answers with no topic open.
    const store = createStore({ btwTopics: [btwTopic({ status: "running", answer: "" })] });
    let commits = 0;
    render(
      <Profiler id="composer" onRender={() => commits++}>
        <Composer store={store} />
      </Profiler>,
    );
    commits = 0;

    // Its tokens leave the composer alone.
    for (const answer of ["a", "ab", "abc"]) {
      deliverTopics(store, btwTopic({ status: "running", answer }));
    }
    expect(commits).toBe(0);
  });
});

describe("Composer dictation", () => {
  test("after a mouse start, Enter in the focused message box stops and a fresh Enter sends", () => {
    // Arrange: the user clicks the microphone, which takes focus.
    const store = createStore({ isDictationAvailable: true, sessionState: settledSession() });
    render(<Composer store={store} showDictation />);
    const mic = screen.getByRole("button", { name: "Dictate" });
    mic.focus();
    fireEvent.click(mic);
    const deliver = (value: HostSnapshot["dictation"]) =>
      act(() => store.handleMessage({ kind: "delta", delta: { kind: "dictation", value } }));

    // Act: omp records, and the user presses Enter where focus now is.
    deliver({ captureId: "c1", state: "recording", text: "add a test" });
    fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });
    deliver({ captureId: "c1", state: "transcribing", text: "add a test" });
    deliver({ captureId: "c1", state: "ended", text: "add a test" });
    fireEvent.keyDown(document.activeElement as Element, { key: "Enter" });

    // Assert: focus stayed in the message box, so Enter stopped and then sent.
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    expect(store.sentIntents).toEqual([
      { kind: "startDictation" },
      { kind: "stopDictation" },
      { kind: "dictationApplied", captureId: "c1" },
      { kind: "prompt", text: "add a test", images: undefined },
    ]);
  });

  test("the glow level follows the microphone level while recording", () => {
    // Arrange: a recording capture that has reported no level yet.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      dictation: { captureId: "c1", state: "recording", text: "" },
    });
    const { container } = render(<Composer store={store} showDictation />);
    const root = container.querySelector(".omp-composer") as HTMLElement;
    const deliver = (level: number, state: "recording" | "transcribing" = "recording") => {
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "dictation", value: { captureId: "c1", state, text: "", level } },
        }),
      );

      return root.style.getPropertyValue("--omp-dictation-level");
    };
    const before = root.style.getPropertyValue("--omp-dictation-level");

    // Act: speech, readings out of range on both sides, silence, then the capture moves on.
    const readings = [
      deliver(0.05),
      deliver(2),
      deliver(-1),
      deliver(0),
      deliver(0.05, "transcribing"),
    ];

    // Assert: absent first, speech lights the glow halfway, out-of-range readings clamp, silence is 0, transcribing drops it.
    expect([before, ...readings]).toEqual(["", "0.5", "1", "0", "0", ""]);
  });

  test("a capture that changes state leaves focus where the user put it", () => {
    // Arrange: a capture starts while focus is outside the message box, as in another pane.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      dictation: { captureId: "c1", state: "starting", text: "" },
    });
    render(<Composer store={store} showDictation />);
    const elsewhere = document.body.appendChild(document.createElement("input"));
    elsewhere.focus();

    // Act: omp starts recording.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "dictation", value: { captureId: "c1", state: "recording", text: "" } },
      }),
    );

    // Assert: focus did not move.
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  test("the final text keeps editor context added while omp recorded", async () => {
    // Arrange: omp records, and the user adds a selection meanwhile.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      dictation: { captureId: "c1", state: "recording", text: "" },
    });
    render(<Composer store={store} showDictation />);
    await act(async () => {
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "selection", path: "sample.ts", startLine: 2, endLine: 5 },
      });
    });

    // Act: omp ends the capture.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "dictation", value: { captureId: "c1", state: "ended", text: "explain" } },
      }),
    );

    // Assert: the dictated text comes first and the selection stays.
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "explain @sample.ts:L2-L5 ",
    );
  });

  test("a side question opened during a capture keeps its own editable draft and dock", () => {
    // Arrange: omp records while a side question is open, its answer running.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      btwTopics: [btwTopic({ status: "running", answer: "" })],
      btwOpenTopicId: "topic-1",
      dictation: { captureId: "c1", state: "recording", text: "main chat words" },
    });
    render(<Composer store={store} showDictation />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Act: the user presses the dictation shortcut.
    act(() => store.handleMessage({ kind: "dictationShortcut" }));

    // Assert: the topic's draft shows none of the preview, stays editable, and its Stop stays.
    expect(textarea.value).toBe("");
    expect(textarea.readOnly).toBe(false);
    expect(screen.queryByRole("button", { name: "Stop dictation" })).toBeNull();
    expect(document.querySelector('.omp-send-button[data-action="stop"]')).not.toBeNull();
    expect(store.sentIntents).toEqual([]);
  });

  test("an empty draft offers the microphone, and typing turns it into Send", () => {
    // Arrange: an idle conversation that can dictate.
    const store = createStore({ isDictationAvailable: true, sessionState: settledSession() });
    render(<Composer store={store} showDictation />);

    // Act and assert: the mic starts a capture, and text brings Send back.
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    expect(store.sentIntents).toEqual([{ kind: "startDictation" }]);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "typed" } });
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeTruthy();
  });

  test("the microphone stays hidden while omp has speech-to-text off", () => {
    // Arrange: an idle conversation whose omp reports dictation unavailable.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession({ dictationAvailable: false }),
    });
    render(<Composer store={store} showDictation />);

    // Assert: no microphone, so a click can never start a failing capture.
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  test.each([
    ["a remote window", { isDictationAvailable: false }],
    [
      "a running turn",
      { isDictationAvailable: true, sessionState: settledSession(), isStreaming: true },
    ],
  ])("there is no microphone in %s", (_name, overrides) => {
    // Arrange and act: render the composer in that state.
    render(<Composer store={createStore(overrides)} showDictation />);

    // Assert: nothing offers to dictate.
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  test("with dictation turned off in the settings, neither the button nor the shortcut records", () => {
    // Arrange: a conversation that could dictate, with the setting off.
    const store = createStore({ isDictationAvailable: true, sessionState: settledSession() });
    render(<Composer store={store} />);

    // Act: the user presses the dictation shortcut.
    act(() => store.handleMessage({ kind: "dictationShortcut" }));

    // Assert: no microphone, and nothing reached the host.
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
    expect(store.sentIntents).toEqual([]);
  });

  test("a capture shows its preview in a locked draft where Enter stops instead of sending", () => {
    // Arrange: omp records a capture.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      dictation: { captureId: "c1", state: "recording", text: "fix the parser" },
    });
    render(<Composer store={store} showDictation />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Act: the user presses Enter and keeps holding it.
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter", repeat: true });

    // Assert: the preview shows read-only and Enter only stopped the capture.
    expect(textarea.value).toBe("fix the parser");
    expect(textarea.readOnly).toBe(true);
    expect(store.sentIntents).toEqual([{ kind: "stopDictation" }]);

    // Act: omp ends the capture while Enter is still held, then the user presses Enter again.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "dictation", value: { captureId: "c1", state: "ended", text: "fix it" } },
      }),
    );
    fireEvent.keyDown(textarea, { key: "Enter", repeat: true });
    expect(store.sentIntents).toEqual([
      { kind: "stopDictation" },
      { kind: "dictationApplied", captureId: "c1" },
    ]);
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Assert: the final text is sent as a prompt.
    expect(store.sentIntents).toEqual([
      { kind: "stopDictation" },
      { kind: "dictationApplied", captureId: "c1" },
      { kind: "prompt", text: "fix it", images: undefined },
    ]);
  });

  test("the recording button shows voice bars, not the red stop of a running turn", () => {
    // Arrange and act: omp records a capture.
    render(
      <Composer
        showDictation
        store={createStore({
          isDictationAvailable: true,
          sessionState: settledSession(),
          dictation: { captureId: "c1", state: "recording", text: "" },
        })}
      />,
    );

    // Assert: the dock breathes and the button shows voice bars.
    expect(document.querySelector(".omp-composer[data-dictating]")).not.toBeNull();
    const stop = screen.getByRole("button", { name: "Stop dictation" });
    expect(stop.dataset.action).toBe("dictating");
    expect(stop.querySelector(".omp-dictation-bars")).not.toBeNull();
  });

  test("the dictation shortcut starts a capture where the microphone shows, then stops it", () => {
    // Arrange: an idle conversation that can dictate.
    const store = createStore({ isDictationAvailable: true, sessionState: settledSession() });
    render(<Composer store={store} showDictation />);
    const shortcut = () => act(() => store.handleMessage({ kind: "dictationShortcut" }));

    // Act: the shortcut starts a capture, then stops it once omp records.
    shortcut();
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "dictation", value: { captureId: "c1", state: "recording", text: "" } },
      }),
    );
    shortcut();

    // Assert: one start and one stop reached the host.
    expect(store.sentIntents).toEqual([{ kind: "startDictation" }, { kind: "stopDictation" }]);
  });

  test("the dictation shortcut does nothing while the draft holds text", () => {
    // Arrange: a draft with typed text.
    const store = createStore({ isDictationAvailable: true, sessionState: settledSession() });
    render(<Composer store={store} showDictation />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "typed" } });

    // Act: the user presses the shortcut.
    act(() => store.handleMessage({ kind: "dictationShortcut" }));

    // Assert: nothing reached the host.
    expect(store.sentIntents).toEqual([]);
  });

  test("a start still loading can be cancelled from its spinner", () => {
    // Arrange: omp is loading its speech model.
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      dictation: { captureId: "c1", state: "starting", text: "" },
    });
    render(<Composer store={store} showDictation />);

    // Act: the user clicks the spinner.
    fireEvent.click(screen.getByRole("button", { name: "Loading speech model…" }));

    // Assert: the click stops the start.
    expect(store.sentIntents).toEqual([{ kind: "stopDictation" }]);
  });

  test("the final text fills the draft once and is acknowledged", () => {
    // Arrange: a capture that ended with text.
    const ended = { captureId: "c1", state: "ended", text: "add a test" } as const;
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      dictation: ended,
    });
    render(<Composer store={store} showDictation />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;

    // Act: the user edits the text, then the same capture arrives again before the host forgot it.
    fireEvent.change(textarea, { target: { value: "add a test, please" } });
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "dictation", value: { ...ended } } }),
    );

    // Assert: the text went in once, editable, and the host heard about it once.
    expect(textarea.value).toBe("add a test, please");
    expect(textarea.readOnly).toBe(false);
    expect(store.sentIntents).toEqual([{ kind: "dictationApplied", captureId: "c1" }]);
  });

  test("a final text that ends while a side question is open waits for the main chat", () => {
    // Arrange: a side question holds the input when the capture ends.
    const ended = { captureId: "c1", state: "ended", text: "for the main chat" } as const;
    const store = createStore({
      isDictationAvailable: true,
      sessionState: settledSession(),
      btwTopics: [btwTopic()],
      btwOpenTopicId: "topic-1",
      dictation: ended,
    });
    render(<Composer store={store} showDictation />);

    // Assert: the topic's draft stays as it was and the host is not told.
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
    expect(store.sentIntents).toEqual([]);

    // Act: the topic closes and the main chat is back.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "btwOpenTopic", value: undefined } }),
    );

    // Assert: the text lands in the main draft once.
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("for the main chat");
    expect(store.sentIntents).toEqual([{ kind: "dictationApplied", captureId: "c1" }]);
  });
});

describe("Composer thinking shortcut", () => {
  test("Shift+Tab asks omp to cycle the thinking level, opens the popover, and keeps focus in the message box", () => {
    // Arrange: a connected composer on a model with thinking efforts.
    const store = createStore({
      sessionState: settledSession({
        model: {
          id: "claude-sonnet-5",
          name: "Claude Sonnet 5",
          provider: "anthropic",
          contextWindow: 200000,
          reasoning: true,
          cost: { input: 3, output: 15 },
          thinking: { efforts: ["low", "medium", "high"] },
        } as never,
        thinkingLevel: "medium" as never,
      }),
    });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    textarea.focus();

    // Act: press Shift+Tab in the message box.
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      textarea.dispatchEvent(event);
    });

    // Assert: focus stays, the popover shows, and omp picks the next level.
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(textarea);
    expect(screen.getByRole("dialog", { name: "Thinking level" })).toBeTruthy();
    expect(store.sentIntents).toEqual([{ kind: "cycleThinkingLevel" }]);
  });

  test("Shift+Tab prevents focus from leaving the message box even when a completion list is open or thinking is unsupported", () => {
    // Arrange: a composer with an open slash completion palette on a model without thinking levels.
    const store = createStore({
      availableCommands: [{ name: "compact", source: "builtin" }],
      sessionState: settledSession({
        model: {
          id: "gpt-5.6-fast",
          name: "GPT-5.6 Fast",
          provider: "openai",
          contextWindow: 400000,
          reasoning: false,
          cost: { input: 1, output: 2 },
        } as never,
      }),
    });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "/comp" } });

    // Act: press Shift+Tab while the completion list is open.
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      textarea.dispatchEvent(event);
    });

    // Assert: browser focus traversal is cancelled, the completion stays unaccepted, and no level is sent.
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(textarea);
    expect(textarea.value).toBe("/comp");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Thinking level" })).toBeNull();
    expect(store.sentIntents).toEqual([]);
  });
});
