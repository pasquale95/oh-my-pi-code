// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, spyOn, test } from "bun:test";
import { Profiler } from "react";
import { btwTopic, readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import { model } from "../../../../test/fixtures/webview";
import {
  draftOf,
  isReadOnly,
  selectDraft,
  selectionOf,
  typeDraft,
} from "../../../../test/message-input";
import { BYTES_PER_MB } from "../../../protocol/dropped-files";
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
    typeDraft(textarea, "  hello agent  ");
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(store.sentIntents).toEqual([{ kind: "prompt", text: "hello agent", images: undefined }]);
  });

  test("Enter does not send the $ text while every group of its list is collapsed", async () => {
    const store = createStore(
      { sessionState: settledSession({ modelPresets: { names: ["cloud"], active: null } }) },
      false,
      [model("m1", "Model 1", "custom")],
    );
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    await act(async () => {
      typeDraft(textarea, "$");
    });

    // Only the presets show, and then not even their rows.
    fireEvent.click(screen.getByRole("button", { name: "Show Model presets" }));
    fireEvent.click(screen.getByRole("button", { name: "Model presets" }));
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("$");

    // Expanded again, Enter picks the preset.
    fireEvent.click(screen.getByRole("button", { name: "Model presets" }));
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "setModelPreset", preset: "cloud" }]);
  });

  test("continues a list as one undo step and deletes empty items", () => {
    render(<Composer store={createStore()} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "1. one\n2. two\n3. three", 6);

    // Continuing an ordered list renumbers the items below and leaves the caret on the new one.
    expect(fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(false);
    expect(draftOf(textarea)).toBe("1. one\n2. \n3. two\n4. three");
    expect(selectionOf(textarea)).toEqual([10, 10]);

    // One undo takes the whole change back; redo brings it again.
    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
    expect(draftOf(textarea)).toBe("1. one\n2. two\n3. three");
    fireEvent.keyDown(textarea, { key: "y", ctrlKey: true });
    expect(draftOf(textarea)).toBe("1. one\n2. \n3. two\n4. three");

    // Shift+Enter on the empty item removes its marker.
    selectDraft(textarea, 10);
    expect(fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(false);
    expect(draftOf(textarea)).toBe("1. one\n\n2. two\n3. three");
    expect(selectionOf(textarea)).toEqual([7, 7]);

    // An empty item at the end of a list leaves only its line break.
    typeDraft(textarea, "- apple\n- ");
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(draftOf(textarea)).toBe("- apple\n");
    expect(selectionOf(textarea)).toEqual([8, 8]);
  });

  test("Shift+Enter outside a list adds a plain line break, also after an indented line", () => {
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "  indented");

    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });

    expect(draftOf(textarea)).toBe("  indented\n");
    expect(store.sentIntents).toEqual([]);
  });

  test("Shift+Tab in the open $ list changes the level without opening the model picker", async () => {
    const store = createStore({}, false, [model("test-model", "Test model", "openai")]);
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "$");
    await screen.findByRole("option", { name: /Test model/ });

    fireEvent.keyDown(textarea, { key: "Tab", shiftKey: true });
    expect(store.sentIntents).toEqual([{ kind: "cycleThinkingLevel" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Backspace after a picked file removes its space, then the file, without searching again", async () => {
    // A finished file reference followed by the space the list adds.
    render(<Composer store={createStore()} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "see @src/app.ts ");
    await act(async () => {});

    // Deleting the space leaves the file as it is, so Enter still sends instead of picking.
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(draftOf(textarea)).toBe("see @src/app.ts");
    expect(textarea.querySelector(".omp-mention")?.textContent).toBe("app.ts");
    expect(document.querySelector(".omp-palette")).toBeNull();

    // The next one removes the whole reference.
    fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(draftOf(textarea)).toBe("see ");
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
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, text);
    // A command the palette lists keeps it open; Escape closes it so Enter submits.
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // A handoff runs as a host command with its focus; omp reports a compaction through events.
    expect(store.sentIntents).toEqual([intent]);
    expect(draftOf(textarea)).toBe("");
  });

  test("a user's own command with an extension command's name goes to omp as a prompt", () => {
    // The live list carries a custom command named like an extension command.
    const store = createStore({ availableCommands: [{ name: "new", source: "custom" }] });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "/new");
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
      const textarea = screen.getByRole("textbox");

      // Open the same palette through its selector or either submission route.
      typeDraft(textarea, route === "$" ? "$" : "/switch");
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
      expect(draftOf(textarea)).toBe("");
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
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, text);
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The picker opens inside the composer and nothing reaches omp.
    const picker = screen.getByRole("dialog", { name: title });
    expect(picker.closest(".omp-composer")).not.toBeNull();
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("");
  });

  test("marks Cmd+Enter submissions as steers", () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);

    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "redirect now");
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });

    expect(store.sentIntents).toEqual([
      { kind: "prompt", text: "redirect now", images: undefined, steer: true },
    ]);
  });

  test("submits from the send button without steering", () => {
    // Render a connected composer.
    const store = createStore();
    render(<Composer store={store} />);

    typeDraft(screen.getByRole("textbox"), "plain send");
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
    const input = screen.getByRole("textbox");
    expect(input.getAttribute("aria-placeholder")).toBe("The loop repeats your next prompt");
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
      typeDraft(textarea, "@");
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
    typeDraft(textarea, "use /zzz");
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
    typeDraft(textarea, "/co");
    fireEvent.keyDown(textarea, { key: "Escape" });

    // Finish and send the command while the palette stays closed.
    typeDraft(textarea, "/cost");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([{ kind: "prompt", text: "/cost", images: undefined }]);

    // The same trigger at the same place in the new draft opens the palette again.
    typeDraft(textarea, "/");
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  test("submits explicitly attached files as context tags", () => {
    // Render a composer with an attachable active file.
    const store = createStore({ activeFile: "analysis.ipynb", isActiveTabAttachable: false });
    render(<Composer store={store} />);

    fireEvent.click(screen.getByRole("button", { name: "Attach analysis.ipynb" }));
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Explain this");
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

    expect(draftOf(screen.getByRole("textbox"))).toBe("@sample.ts:L2-L5 ");
  });

  test("undo takes back editor context added to a draft, and then what was typed before", () => {
    const store = createStore();
    render(<Composer store={store} />);
    const box = screen.getByRole("textbox");
    typeDraft(box, "look at");
    act(() =>
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "openedFile", path: "sample.ts" },
      }),
    );
    expect(draftOf(box)).toBe("look at @sample.ts ");

    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(draftOf(box)).toBe("look at");
    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(draftOf(box)).toBe("");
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
    const textarea = screen.getByRole("textbox");
    expect(draftOf(textarea)).toBe('@"/Users/First Last/repo-b/src/sample.ts:L2-L5" ');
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
      typeDraft(textarea, "line one");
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
    typeDraft(textarea, "にほん");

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

    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "/comp");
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
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "send when ready");
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "dead" } }),
    );

    // The draft stays, but edits, submissions and dock controls are blocked.
    expect(isReadOnly(textarea)).toBe(true);
    typeDraft(textarea, "edited offline");
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("send when ready");
    expect(store.sentIntents).toEqual([]);
    expect(screen.getByRole("button", { name: "Modes" })).toBeDisabled();

    // Reconnecting unlocks the same draft for submission.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "ready" } }),
    );
    expect(isReadOnly(textarea)).toBe(false);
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

    typeDraft(textarea, "hi");
    expect(send).not.toBeDisabled();
  });

  test("persists attachments and input focus while the active editor changes", () => {
    // Render a composer with an attachable active file.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");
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
    typeDraft(textarea, "explain `@src/app.ts`");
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
    typeDraft(textarea, "look at @src/app.ts");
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
    typeDraft(textarea, "/advisor");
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
    const textarea = screen.getByRole("textbox");
    const image = new File(["image"], "Screenshot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { items: [{ type: "image/png", getAsFile: () => image }] },
    });

    expect(textarea.dispatchEvent(event)).toBe(false);
    await screen.findByRole("button", { name: "Remove image 1" });
    expect(draftOf(textarea)).toBe("");
    typeDraft(textarea, "Describe this");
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
    const textarea = screen.getByRole("textbox");
    const image = new File(["image"], "Screenshot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { items: [{ type: "image/png", getAsFile: () => image }] },
    });
    textarea.dispatchEvent(event);
    await screen.findByRole("button", { name: "Remove image 1" });

    // /hotkeys runs locally and clears only its own text.
    typeDraft(textarea, "/hotkeys");
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("");
    expect(screen.getByRole("button", { name: "Remove image 1" })).toBeTruthy();

    // /clear keeps the session, so it also clears only its own text.
    typeDraft(textarea, "/clear");
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(draftOf(textarea)).toBe("");
    expect(screen.getByRole("button", { name: "Remove image 1" })).toBeTruthy();

    // The next message carries the image.
    typeDraft(textarea, "Describe this");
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
    typeDraft(textarea, "Read these");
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
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");
    view.rerender(<Composer store={store} fileIconsRevision={1} />);
    expect(screen.getByRole("textbox")).toBe(textarea);
    expect(draftOf(textarea)).toBe("Keep this draft");
  });

  test("a session change makes the draft read-only and does not defer Enter", () => {
    // Keep an existing draft while session preparation temporarily blocks submissions.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "connectionState", value: "changing-session" },
      }),
    );

    // Enter must neither send nor queue text while the input is read-only.
    expect(isReadOnly(textarea)).toBe(true);
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("Keep this draft");

    // A refused session change unlocks the draft without sending it automatically.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "connectionState", value: "ready" },
      }),
    );
    expect(isReadOnly(textarea)).toBe(false);
    expect(draftOf(textarea)).toBe("Keep this draft");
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
    expect(draftOf(screen.getByRole("textbox"))).toBe("continue from here");
    expect(store.sentIntents).toContainEqual({
      kind: "composerRestoreApplied",
      sessionId: "child",
      id: "restore-1",
    });

    // Editing afterwards must survive the acknowledgement round trip.
    typeDraft(screen.getByRole("textbox"), "edited");
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "composerRestore", value: undefined },
      }),
    );
    expect(draftOf(screen.getByRole("textbox"))).toBe("edited");
  });

  test("ignores another session's restoration without overwriting or acknowledging it", () => {
    // Keep the current session's draft before an unrelated restoration arrives.
    const store = createStore({ sessionState: settledSession() });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Current session draft");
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
    expect(draftOf(textarea)).toBe("Current session draft");
    expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
    expect(store.sentIntents).toEqual([]);

    // If its own session becomes current, the unacknowledged draft can still restore.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "sessionState", value: settledSession({ sessionId: "other" }) },
      }),
    );
    expect(draftOf(textarea)).toBe("Other session draft");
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

    expect(draftOf(screen.getByRole("textbox"))).toBe("restored after reload");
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

    test("walks saved prompts from an empty composer and returns to empty", () => {
      // Rehydrate a multiline prompt followed by a newer prompt.
      const store = createStore({
        entries: [promptEntry("old", "First\nsecond line"), promptEntry("new", "Newest")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");

      // Recall keeps the caret at the end without requiring boundary movement.
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false);
      expect(draftOf(textarea)).toBe("Newest");
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false);
      expect(draftOf(textarea)).toBe("First\nsecond line");
      expect(selectionOf(textarea)).toEqual([17, 17]);

      // The oldest prompt does not wrap; Down eventually restores an empty input.
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false);
      expect(draftOf(textarea)).toBe("First\nsecond line");
      selectDraft(textarea, 0);
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(false);
      expect(draftOf(textarea)).toBe("Newest");
      expect(fireEvent.keyDown(textarea, { key: "ArrowDown" })).toBe(false);
      expect(draftOf(textarea)).toBe("");
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(draftOf(textarea)).toBe("");
    });

    test("recalls prompt text without resending removed file attachments", () => {
      // Send a prompt with two attached files through the real optimistic transcript.
      const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "activeFile", value: "src/other.ts", isActiveTabAttachable: true },
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Attach src/other.ts" }));
      typeDraft(textarea, "Explain this");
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
      expect(draftOf(textarea)).toBe("Explain this");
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
      const textarea = screen.getByRole("textbox");
      fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
      typeDraft(textarea, "/compact");
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(store.sentIntents).toEqual([{ kind: "prompt", text: "/compact", images: undefined }]);
      expect(screen.getByRole("button", { name: "Remove src/app.ts" })).toBeTruthy();

      // The next message carries the file and clears it.
      typeDraft(textarea, "Explain this");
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
      const textarea = screen.getByRole("textbox");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe(text);
    });

    test("protects a non-empty draft and ends recall after an edit", () => {
      // Even a draft whose text matches a saved prompt is not a recalled message.
      const store = createStore({
        entries: [promptEntry("old", "Older"), promptEntry("new", "Newest")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      typeDraft(textarea, "Newest");
      selectDraft(textarea, 0);
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Newest");

      // Editing and then undoing the edit must not resume recall.
      typeDraft(textarea, "");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      typeDraft(textarea, "Newest edited");
      typeDraft(textarea, "Newest");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(draftOf(textarea)).toBe("Newest");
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
      const textarea = screen.getByRole("textbox");

      // Repetition keeps only its latest position and images are not reattached.
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Repeated");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Middle");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Middle");
      expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
    });

    test("includes new submissions and keeps its position when another prompt arrives", () => {
      // Send a fresh prompt through the real store's optimistic transcript.
      const store = createStore({ entries: [promptEntry("old", "Older")] });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      typeDraft(textarea, "Newly sent");
      fireEvent.keyDown(textarea, { key: "Enter" });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Newly sent");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Older");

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
      expect(draftOf(textarea)).toBe("Newly sent");
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(draftOf(textarea)).toBe("Later");
    });

    test("resets navigation when the session changes", () => {
      // The same text in two sessions must not carry browsing mode across them.
      const store = createStore({
        sessionState: settledSession(),
        entries: [promptEntry("first", "Shared text")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Shared text");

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
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(draftOf(textarea)).toBe("Shared text");
      typeDraft(textarea, "");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Other prompt");
    });

    test("recalls commands without opening the completion palette", () => {
      // Recalling a slash command must leave the arrows available to history.
      const store = createStore({
        availableCommands: [{ name: "compact", source: "builtin" }],
        entries: [promptEntry("old", "Older"), promptEntry("command", "/compact")],
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("/compact");
      expect(screen.queryByRole("listbox")).toBeNull();
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("Older");

      // Editing exits recall and lets the palette own arrows as usual.
      typeDraft(textarea, "/comp");
      expect(screen.getByRole("listbox")).toBeTruthy();
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("/comp");
    });

    test("leaves modified arrows and IME input untouched", () => {
      // Other keyboard commands retain the empty input and their default handling.
      const store = createStore({ entries: [promptEntry("saved", "Saved")] });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      for (const modifier of ["shiftKey", "ctrlKey", "altKey", "metaKey", "isComposing"]) {
        fireEvent.keyDown(textarea, { key: "ArrowUp", [modifier]: true });
        expect(draftOf(textarea)).toBe("");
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
        const textarea = screen.getByRole("textbox");
        fireEvent.keyDown(textarea, { key: "ArrowUp" });
        expect(draftOf(textarea)).toBe("");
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
      const textarea = screen.getByRole("textbox");
      expect(isReadOnly(textarea)).toBe(false);
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      expect(draftOf(textarea)).toBe("");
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
      typeDraft(textarea, "/compact");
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
      const textarea = screen.getByRole("textbox");
      expect(isReadOnly(textarea)).toBe(true);
      expect(textarea.getAttribute("aria-placeholder")).toBe("This agent is not running");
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
      expect(isReadOnly(screen.getByRole("textbox"))).toBe(true);
    });

    test("leaving the subagent view brings back the main draft", () => {
      // A draft is typed in the main chat, then a subagent opens.
      const store = subagentStore("running");
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } }),
      );
      render(<Composer store={store} />);
      typeDraft(screen.getByRole("textbox"), "main draft");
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
      expect(draftOf(screen.getByRole("textbox"))).toBe("");
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } }),
      );
      expect(draftOf(screen.getByRole("textbox"))).toBe("main draft");
    });
  });

  test("keeps an explicit attachment outside a prompt's final code fence", async () => {
    // Send a fenced example together with a separately attached file.
    const store = createStore({ activeFile: "src/app.ts", isActiveTabAttachable: true });
    render(<Composer store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach src/app.ts" }));
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "```text\n@README.md\n```");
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
    const textarea = screen.getByRole("textbox");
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
    typeDraft(textarea, "/btw why is it slow?");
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
    expect(draftOf(textarea)).toBe("");
    expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
    typeDraft(textarea, "topic draft");

    // Returning to the main chat brings back its draft without the sent command, image included.
    fireEvent.click(screen.getByRole("button", { name: "Return to the main chat" }));
    confirmOpenTopic(store);
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(draftOf(textarea)).toBe("");
    expect(screen.getByRole("button", { name: "Remove image 1" })).toBeTruthy();
    typeDraft(textarea, "main draft");

    // Each target keeps its own draft.
    deliverTopics(store, btwTopic({ id: "t1", question: "why is it slow?" }));
    pickTopic(store, "why is it slow", "t1");
    expect(draftOf(textarea)).toBe("topic draft");
    fireEvent.keyDown(textarea, { key: "Escape" });
    confirmOpenTopic(store);
    expect(draftOf(textarea)).toBe("main draft");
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
    expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).toBe("Ask a follow-up");
    expect(store.sentIntents).toEqual([]);
  });

  test("a reload keeps a closed topic closed", () => {
    // The topic exists, but the user had closed its popup.
    const store = createStore({ btwTopics: [btwTopic({ status: "running", answer: "Half" })] });
    render(<Composer store={store} />);

    // The composer talks to the main chat.
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
    expect(screen.queryByText(/Side question:/)).toBeNull();
    expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).not.toBe(
      "Ask a follow-up",
    );
  });

  test("a failed /btw keeps the draft and opens nothing", async () => {
    // omp rejects the question.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "/btw why?");
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    const request = store.sentIntents[0] as { requestId: string };
    await act(async () => {
      store.handleMessage({ kind: "requestFailed", requestId: request.requestId });
    });

    // The draft stays in the main chat.
    expect(draftOf(textarea)).toBe("/btw why?");
    expect(screen.queryByRole("dialog", { name: "Side question" })).toBeNull();
  });

  test.each(["command", "dock button"])("%s opens the topic picker", (route) => {
    // The session has one topic.
    const store = createStore({ btwTopics: [btwTopic()] });
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");

    // Either route lists the topics without asking anything.
    if (route === "command") {
      typeDraft(textarea, "/btw");
      fireEvent.keyDown(textarea, { key: "Escape" });
      fireEvent.keyDown(textarea, { key: "Enter" });
    } else {
      fireEvent.click(screen.getByRole("button", { name: "1 side question" }));
    }
    const picker = screen.getByRole("dialog", { name: "Side questions" });
    expect(picker.closest(".omp-composer")).not.toBeNull();
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("");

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
    const textarea = screen.getByRole("textbox");

    // Focus, typing, clicks on the chip and Send stay inside the boundary.
    fireEvent.focus(textarea);
    fireEvent.pointerDown(textarea);
    typeDraft(textarea, "  and then?  ");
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
    expect(draftOf(textarea)).toBe("  and then?  ");
    await acceptBtw(store);
    expect(draftOf(textarea)).toBe("");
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
    expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).not.toBe(
      "Ask a follow-up",
    );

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
    typeDraft(textarea, "follow-up");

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
    expect(draftOf(screen.getByRole("textbox"))).toBe("explain @sample.ts:L2-L5 ");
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
    const textarea = screen.getByRole("textbox");

    // Act: the user presses the dictation shortcut.
    act(() => store.handleMessage({ kind: "dictationShortcut" }));

    // Assert: the topic's draft shows none of the preview, stays editable, and its Stop stays.
    expect(draftOf(textarea)).toBe("");
    expect(isReadOnly(textarea)).toBe(false);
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
    typeDraft(screen.getByRole("textbox"), "typed");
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
    const textarea = screen.getByRole("textbox");

    // Act: the user presses Enter and keeps holding it.
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter", repeat: true });

    // Assert: the preview shows read-only and Enter only stopped the capture.
    expect(draftOf(textarea)).toBe("fix the parser");
    expect(isReadOnly(textarea)).toBe(true);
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
    typeDraft(screen.getByRole("textbox"), "typed");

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
    const textarea = screen.getByRole("textbox");

    // Act: the user edits the text, then the same capture arrives again before the host forgot it.
    typeDraft(textarea, "add a test, please");
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "dictation", value: { ...ended } } }),
    );

    // Assert: the text went in once, editable, and the host heard about it once.
    expect(draftOf(textarea)).toBe("add a test, please");
    expect(isReadOnly(textarea)).toBe(false);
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
    expect(draftOf(screen.getByRole("textbox"))).toBe("");
    expect(store.sentIntents).toEqual([]);

    // Act: the topic closes and the main chat is back.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "btwOpenTopic", value: undefined } }),
    );

    // Assert: the text lands in the main draft once.
    expect(draftOf(screen.getByRole("textbox"))).toBe("for the main chat");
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
    const textarea = screen.getByRole("textbox");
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
    expect(screen.getByRole("dialog", { name: "Pick a model" })).toBeTruthy();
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
    const textarea = screen.getByRole("textbox");
    textarea.focus();
    typeDraft(textarea, "/comp");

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
    expect(draftOf(textarea)).toBe("/comp");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Pick a model" })).toBeNull();
    expect(store.sentIntents).toEqual([]);
  });
});

describe("Composer file drag-and-drop", () => {
  /**
   * Builds a cancelable drag or drop event carrying the given files and transfer types.
   *
   * @param type the DOM event name
   * @param files the dropped files
   * @param types the declared DataTransfer types
   * @returns the constructed event with a mock dataTransfer object
   */
  function createDragEvent(
    type: "dragenter" | "dragover" | "dragleave" | "drop",
    files: readonly File[] = [],
    types: readonly string[] = ["Files"],
  ): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files,
        types,
        dropEffect: "none",
      },
    });

    return event;
  }

  test("dropping PNG, JPEG, GIF, and WebP images attaches them in order and submits them", async () => {
    // Render a connected composer and prepare one file for each supported raster format.
    const store = createStore();
    const { container } = render(<Composer store={store} />);
    const composer = container.querySelector(".omp-composer")!;
    const textarea = screen.getByRole("textbox");
    const files = [
      new File(["png-bytes"], "a.png", { type: "image/png" }),
      new File(["jpeg-bytes"], "b.jpg", { type: "image/jpeg" }),
      new File(["gif-bytes"], "c.gif", { type: "image/gif" }),
      new File(["webp-bytes"], "d.webp", { type: "image/webp" }),
    ];

    // Drop the files onto the composer and verify none of their filenames enter the draft.
    const dropEvent = drop(composer, files);
    expect(dropEvent.defaultPrevented).toBe(true);
    await screen.findByRole("button", { name: "Remove image 4" });
    expect(draftOf(textarea)).toBe("");
    expect(screen.queryByRole("status")).toBeNull();

    // Submit the prompt and verify the images arrive in drop order.
    typeDraft(textarea, "Review these");
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "Review these",
        images: [
          { type: "image", data: btoa("png-bytes"), mimeType: "image/png" },
          { type: "image", data: btoa("jpeg-bytes"), mimeType: "image/jpeg" },
          { type: "image", data: btoa("gif-bytes"), mimeType: "image/gif" },
          { type: "image", data: btoa("webp-bytes"), mimeType: "image/webp" },
        ],
      },
    ]);
  });

  test("dropping a supported image directly on the message box attaches it without inserting text", async () => {
    // Render a connected composer and drop a PNG directly on the CodeMirror textbox.
    const store = createStore();
    render(<Composer store={store} />);
    const textarea = screen.getByRole("textbox");
    const png = new File(["png-bytes"], "photo.png", { type: "image/png" });
    const dropEvent = drop(textarea, [png]);

    // Verify capture phase intercepted the drop before CodeMirror could read it as text.
    expect(dropEvent.defaultPrevented).toBe(true);
    await screen.findByRole("button", { name: "Remove image 1" });
    expect(draftOf(textarea)).toBe("");
  });

  type SaveIntent = Extract<ConversationIntent, { kind: "saveDroppedFiles" }>;

  /**
   * Renders a composer whose host holds every save request until the test answers it.
   *
   * @returns the store, the message box, the received save requests and their answers
   */
  function renderWithSaves() {
    const store = createStore({ sessionState: settledSession({ sessionId: "s1" }) });
    const send = store.sendIntent.bind(store);
    const saves: SaveIntent[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "saveDroppedFiles") {
        saves.push(intent);
      } else {
        send(intent);
      }
    };
    render(<Composer store={store} />);

    return {
      store,
      textarea: screen.getByRole("textbox"),
      saves,
      // Waits for the numbered request, then answers it with one path per file or a failure.
      answer: async (count: number, isSaved = true) => {
        await waitFor(() => expect(saves).toHaveLength(count));
        const { requestId, files } = saves[count - 1]!;
        await act(async () =>
          store.handleMessage(
            isSaved
              ? {
                  kind: "mentionPathResults",
                  requestId,
                  paths: files.map(({ name }) => `/session/${name}`),
                }
              : { kind: "requestFailed", requestId },
          ),
        );
      },
    };
  }

  /**
   * Creates a file that reports a size without holding that much content.
   *
   * @param name the file name
   * @param megabytes the reported size
   * @param type the MIME type
   * @returns the file
   */
  function fileOfSize(name: string, megabytes: number, type = "text/csv"): File {
    return Object.defineProperty(new File(["x"], name, { type }), "size", {
      value: megabytes * BYTES_PER_MB,
    });
  }

  /**
   * Drops files on the composer.
   *
   * @param target the element under the pointer
   * @param files the dropped files
   * @returns the drop event
   */
  function drop(target: Element, files: readonly File[]): Event {
    const event = createDragEvent("drop", files);
    act(() => {
      target.dispatchEvent(event);
    });

    return event;
  }

  test.each([
    { name: "page.html", type: "text/html", content: "<p>hi</p>" },
    { name: "icon.svg", type: "image/svg+xml", content: "<svg></svg>" },
    { name: "paper.pdf", type: "application/pdf", content: "%PDF-\u0000\u0001" },
    { name: "Makefile", type: "", content: "all:" },
    { name: "empty.png", type: "image/png", content: "" },
  ])("a dropped $name is attached as a copy and saved on send", async ({ name, type, content }) => {
    // Drop the file on the message box, which would otherwise insert its text.
    const { store, textarea, saves, answer } = renderWithSaves();
    const event = drop(textarea, [new File([content], name, { type })]);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("button", { name: `Remove ${name}` })).toBeTruthy();
    expect(screen.getByText("copy")).toBeTruthy();

    // Nothing is saved before the message goes out.
    typeDraft(textarea, "Read this");
    expect(saves).toEqual([]);
    fireEvent.keyDown(textarea, { key: "Enter" });
    await answer(1);

    // The host got the exact content, and the prompt names the copy.
    expect(saves[0]!.files.map((file) => file.name)).toEqual([name]);
    expect(new TextDecoder().decode(saves[0]!.files[0]!.data)).toBe(content);
    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: `Read this\n\n<ide_opened_file>/session/${name}</ide_opened_file>`,
        images: undefined,
      },
    ]);
    expect(draftOf(textarea)).toBe("");
    expect(screen.queryByRole("button", { name: `Remove ${name}` })).toBeNull();
  });

  test("a mixed drop attaches every file", async () => {
    // Drop an image together with a CSV.
    const { store, textarea, answer } = renderWithSaves();
    drop(textarea, [
      new File(["png-bytes"], "photo.png", { type: "image/png" }),
      new File(["a,b"], "data.csv", { type: "text/csv" }),
    ]);
    await screen.findByRole("button", { name: "Remove image 1" });

    // Both go out with one message.
    typeDraft(textarea, "Compare");
    fireEvent.keyDown(textarea, { key: "Enter" });
    await answer(1);
    expect(store.sentIntents).toEqual([
      {
        kind: "prompt",
        text: "Compare\n\n<ide_opened_file>/session/data.csv</ide_opened_file>",
        images: [{ type: "image", data: btoa("png-bytes"), mimeType: "image/png" }],
      },
    ]);
    expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
  });

  test.each([
    ["alone", []],
    ["with a CSV", [new File(["a,b"], "data.csv", { type: "text/csv" })]],
  ])("a message waits for an image dropped %s that is still being read", async (_name, others) => {
    // Hold the image read.
    const { store, textarea, saves, answer } = renderWithSaves();
    const original = FileReader.prototype.readAsDataURL;
    let finishRead = () => {};
    const readSpy = spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (
      this: FileReader,
      blob: Blob,
    ) {
      finishRead = () => original.call(this, blob);
    });
    try {
      drop(textarea, [new File(["png-bytes"], "photo.png", { type: "image/png" }), ...others]);

      // Enter keeps the message while the image is missing.
      typeDraft(textarea, "Compare");
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(saves).toEqual([]);
      expect(store.sentIntents).toEqual([]);
      expect(draftOf(textarea)).toBe("Compare");

      // Once it is attached, the same message carries it.
      finishRead();
      await screen.findByRole("button", { name: "Remove image 1" });
      fireEvent.keyDown(textarea, { key: "Enter" });
      if (others.length > 0) {
        await answer(1);
      }
      expect(store.sentIntents).toMatchObject([
        { kind: "prompt", images: [{ data: btoa("png-bytes") }] },
      ]);
    } finally {
      readSpy.mockRestore();
    }
  });

  test("a failed save keeps the message and its files, and sending again works", async () => {
    // Let the host refuse the first save.
    const { store, textarea, answer } = renderWithSaves();
    drop(textarea, [new File(["a,b"], "data.csv", { type: "text/csv" })]);
    typeDraft(textarea, "Read this");
    fireEvent.keyDown(textarea, { key: "Enter" });
    await answer(1, false);

    // Nothing was sent or lost, and the user is told.
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("Read this");
    expect(screen.getByRole("button", { name: "Remove data.csv" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Your message was not sent");

    // The next attempt goes out and clears the notice.
    fireEvent.keyDown(textarea, { key: "Enter" });
    await answer(2);
    expect(store.sentIntents).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a file deleted after the drop keeps the message unsent", async () => {
    // The browser refuses to read a file that changed on disk.
    const { store, textarea, saves } = renderWithSaves();
    const file = new File(["a,b"], "data.csv", { type: "text/csv" });
    file.arrayBuffer = async () => {
      throw new DOMException("gone", "NotReadableError");
    };
    drop(textarea, [file]);
    typeDraft(textarea, "Read this");
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Nothing reached the host, and the message is still there.
    await screen.findByRole("alert");
    expect(saves).toEqual([]);
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("Read this");
  });

  test.each([
    ["with its file still attached", false],
    ["after its file was removed", true],
  ])("a second Enter while the copies are saved, %s, sends once", async (_name, isRemoved) => {
    // Send a message with one file and leave its save pending.
    const { store, textarea, saves, answer } = renderWithSaves();
    drop(textarea, [new File(["a,b"], "data.csv", { type: "text/csv" })]);
    typeDraft(textarea, "Read this");
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Press Enter again before the host answers.
    if (isRemoved) {
      fireEvent.click(screen.getByRole("button", { name: "Remove data.csv" }));
    }
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(store.sentIntents).toEqual([]);
    await answer(1);

    // Only the first message went out.
    expect(saves).toHaveLength(1);
    expect(store.sentIntents).toHaveLength(1);
  });

  test("a connection lost while the copies are saved keeps the message unsent", async () => {
    // Send a message with one file and leave its save pending.
    const { store, textarea, saves, answer } = renderWithSaves();
    drop(textarea, [new File(["a,b"], "data.csv", { type: "text/csv" })]);
    typeDraft(textarea, "Read this");
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(saves).toHaveLength(1));

    // The CLI goes away before the host answers.
    act(() => {
      store.handleMessage({
        kind: "snapshot",
        state: readySnapshot({
          connectionState: "dead",
          sessionState: settledSession({ sessionId: "s1" }),
        }),
      });
    });
    await answer(1);

    // The draft stays, and the notice does not blame the files.
    expect(store.sentIntents).toEqual([]);
    expect(draftOf(textarea)).toBe("Read this");
    expect(screen.getByRole("alert").textContent).toBe(
      "Your message was not sent. Try again, or remove the dropped files.",
    );
  });

  test("an unreadable image adds to the notice of its drop, and an empty drop keeps it", async () => {
    // Every image read fails.
    const readSpy = spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (
      this: FileReader,
    ) {
      this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
    });
    try {
      // Drop it beside a file that is too large, then drop nothing.
      const { textarea } = renderWithSaves();
      drop(textarea, [
        fileOfSize("big.csv", 21),
        new File(["png-bytes"], "photo.png", { type: "image/png" }),
      ]);
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toContain("Could not read photo.png."),
      );
      drop(textarea, []);

      // Both files are still named.
      expect(screen.getByRole("alert").textContent).toContain("Too large to drop: big.csv.");
      expect(screen.getByRole("alert").textContent).toContain("Could not read photo.png.");
    } finally {
      readSpy.mockRestore();
    }
  });

  test("a message whose session changed while its copies were saved is not sent", async () => {
    // Replace the session between the save request and its answer.
    const { store, textarea, saves, answer } = renderWithSaves();
    drop(textarea, [new File(["a,b"], "data.csv", { type: "text/csv" })]);
    typeDraft(textarea, "Read this");
    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(saves).toHaveLength(1));
    act(() => {
      store.handleMessage({
        kind: "snapshot",
        state: readySnapshot({ sessionState: settledSession({ sessionId: "another" }) }),
      });
    });
    await answer(1);

    // The new session gets nothing.
    expect(store.sentIntents).toEqual([]);
  });

  test("a session change while the files are read saves and sends nothing", async () => {
    // Hold the file read, which happens before the host hears of the copies.
    const { store, textarea, saves } = renderWithSaves();
    const read = Promise.withResolvers<ArrayBuffer>();
    const file = new File(["a,b"], "data.csv", { type: "text/csv" });
    file.arrayBuffer = async () => read.promise;
    drop(textarea, [file]);
    typeDraft(textarea, "Read this");
    fireEvent.keyDown(textarea, { key: "Enter" });

    // Switch first, then let the read finish.
    act(() => {
      store.handleMessage({
        kind: "snapshot",
        state: readySnapshot({ sessionState: settledSession({ sessionId: "another" }) }),
      });
    });
    await act(async () => {
      read.resolve(new ArrayBuffer(3));
      await Bun.sleep(0);
    });

    // The new session gets neither the files nor the message.
    expect(saves).toEqual([]);
    expect(store.sentIntents).toEqual([]);
  });

  test("a slash command leaves a dropped file attached", () => {
    // Run a command with a file in the draft.
    const { store, textarea, saves } = renderWithSaves();
    drop(textarea, [new File(["a,b"], "data.csv", { type: "text/csv" })]);
    typeDraft(textarea, "/hotkeys");
    fireEvent.keyDown(textarea, { key: "Escape" });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // The command ran, and the file waits for the next message.
    expect(store.sentIntents).toEqual([{ kind: "runHostCommand", command: "showHotkeys" }]);
    expect(saves).toEqual([]);
    expect(screen.getByRole("button", { name: "Remove data.csv" })).toBeTruthy();
  });

  test("copies share one size limit across drops, and removing one frees its space", () => {
    // Two files fit together; the third would pass the limit.
    const { textarea } = renderWithSaves();
    drop(textarea, [fileOfSize("a.csv", 12), fileOfSize("b.csv", 8)]);
    expect(screen.queryByRole("alert")).toBeNull();
    drop(textarea, [fileOfSize("c.csv", 1)]);
    expect(screen.getByRole("alert").textContent).toContain("Too large to drop: c.csv.");
    expect(screen.queryByRole("button", { name: "Remove c.csv" })).toBeNull();

    // With one file removed, the same drop is accepted and the notice goes away.
    fireEvent.click(screen.getByRole("button", { name: "Remove b.csv" }));
    drop(textarea, [fileOfSize("c.csv", 1)]);
    expect(screen.getByRole("button", { name: "Remove c.csv" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("images over 20 MB, or over 40 MB together, are left out and named", async () => {
    // The second drop comes before the first images are read, and still counts them.
    const { textarea } = renderWithSaves();
    drop(textarea, [fileOfSize("huge.png", 21, "image/png")]);
    expect(screen.getByRole("alert").textContent).toContain("Too large to drop: huge.png.");
    drop(textarea, [fileOfSize("a.png", 20, "image/png"), fileOfSize("b.png", 20, "image/png")]);
    expect(screen.queryByRole("alert")).toBeNull();
    drop(textarea, [fileOfSize("c.png", 1, "image/png")]);
    expect(screen.getByRole("alert").textContent).toContain("Too large to drop: c.png.");

    await screen.findByRole("button", { name: "Remove image 2" });
    expect(screen.queryByRole("button", { name: "Remove image 3" })).toBeNull();
  });

  test("a dropped folder is refused by name while the files beside it attach", () => {
    // A folder is a file entry that only its filesystem entry gives away.
    const { textarea } = renderWithSaves();
    const event = createDragEvent("drop", [
      new File([], "src"),
      new File(["a,b"], "data.csv", { type: "text/csv" }),
    ]);
    Object.assign((event as DragEvent).dataTransfer!, {
      items: [true, false].map((isDirectory) => ({
        kind: "file",
        webkitGetAsEntry: () => ({ isDirectory }),
      })),
    });
    act(() => {
      textarea.dispatchEvent(event);
    });

    // The notice names the folder and can be dismissed.
    expect(screen.getByRole("alert").textContent).toContain("Folders cannot be attached: src.");
    expect(screen.queryByRole("button", { name: "Remove src" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove data.csv" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test.each([
    ["an accepted file drag from", "ready", []],
    ["no file drag from a disconnected composer from", "dead", ["dragenter", "dragover"]],
  ] as const)("hides %s VS Code, which blocks drops without Shift", (_name, state, expected) => {
    // Listen on the window, where VS Code does.
    const seen: string[] = [];
    const listener = (event: Event) => seen.push(event.type);
    window.addEventListener("dragenter", listener);
    window.addEventListener("dragover", listener);
    try {
      // Drag a file over the message box.
      render(<Composer store={createStore({ connectionState: state })} />);
      const textarea = screen.getByRole("textbox");
      const file = new File(["a,b"], "data.csv", { type: "text/csv" });
      act(() => {
        textarea.dispatchEvent(createDragEvent("dragenter", [file]));
        textarea.dispatchEvent(createDragEvent("dragover", [file]));
      });

      // VS Code hears only of drags the composer does not take.
      expect(seen).toEqual([...expected]);
    } finally {
      window.removeEventListener("dragenter", listener);
      window.removeEventListener("dragover", listener);
    }
  });

  test("dropping non-file data is not prevented", () => {
    // Render a connected composer and prepare a drop event without Files or file objects.
    const store = createStore();
    const { container } = render(<Composer store={store} />);
    const composer = container.querySelector(".omp-composer")!;

    // Dispatch the non-file drop event.
    const dropEvent = createDragEvent("drop", [], ["text/plain"]);
    act(() => {
      composer.dispatchEvent(dropEvent);
    });

    // Verify the drop is left unhandled with no attachment.
    expect(dropEvent.defaultPrevented).toBe(false);
    expect(screen.queryByRole("button", { name: "Remove image 1" })).toBeNull();
  });

  test("dropping an image onto the message box in a subagent view neither attaches nor inserts text", () => {
    // Spy on FileReader so ignored drops are caught even when ComposerAttachments is not rendered.
    const readSpy = spyOn(FileReader.prototype, "readAsDataURL");
    try {
      const store = createStore({
        isStreaming: true,
        connectionState: "streaming",
        subagents: [{ id: "worker-1", index: 0, agent: "scout", status: "running" }],
        subagentView: {
          path: ["worker-1"],
          available: true,
          entries: [],
          activeTools: [],
          senders: {},
          queue: [],
        },
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      const png = new File(["png-bytes"], "photo.png", { type: "image/png" });
      const dropEvent = createDragEvent("drop", [png]);

      // Drop the PNG onto the textbox in the subagent view.
      act(() => {
        textarea.dispatchEvent(dropEvent);
      });

      // Verify the drop is blocked from CodeMirror and no image read was attempted.
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(readSpy).not.toHaveBeenCalled();
      expect(draftOf(textarea)).toBe("");
    } finally {
      readSpy.mockRestore();
    }
  });

  test("dropping an image onto the message box in a side-question topic neither attaches nor inserts text", () => {
    const readSpy = spyOn(FileReader.prototype, "readAsDataURL");
    try {
      const topic = btwTopic({ id: "t1", question: "Why is this slow?" });
      const store = createStore({
        btwTopics: [topic],
        btwOpenTopicId: topic.id,
      });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      const png = new File(["png-bytes"], "photo.png", { type: "image/png" });
      const dropEvent = createDragEvent("drop", [png]);

      // Drop the PNG onto the textbox while viewing a side-question topic.
      act(() => {
        textarea.dispatchEvent(dropEvent);
      });

      // Verify the drop is blocked from CodeMirror and no image read was attempted.
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(readSpy).not.toHaveBeenCalled();
      expect(draftOf(textarea)).toBe("");
    } finally {
      readSpy.mockRestore();
    }
  });

  test("dropping an image in a disconnected state does not attach it", () => {
    // Spy on FileReader so ignored drops are caught even when ComposerAttachments is not rendered.
    const readSpy = spyOn(FileReader.prototype, "readAsDataURL");
    try {
      const store = createStore({ connectionState: "dead" });
      const { container } = render(<Composer store={store} />);
      const composer = container.querySelector(".omp-composer")!;
      const png = new File(["png-bytes"], "photo.png", { type: "image/png" });

      // Drop the PNG onto the disconnected composer.
      act(() => {
        composer.dispatchEvent(createDragEvent("drop", [png]));
      });

      // Verify no read was attempted.
      expect(readSpy).not.toHaveBeenCalled();
    } finally {
      readSpy.mockRestore();
    }
  });

  test.each([
    { name: "unsupported.txt", type: "text/plain", content: "plain-text-content" },
    { name: "unsupported.svg", type: "image/svg+xml", content: "<svg></svg>" },
  ])(
    "dropping a non-raster file on the message box while disconnected does not insert text ($name)",
    ({ name, type, content }) => {
      const store = createStore({ connectionState: "dead" });
      render(<Composer store={store} />);
      const textarea = screen.getByRole("textbox");
      const file = new File([content], name, { type });
      const dropEvent = createDragEvent("drop", [file]);

      act(() => {
        textarea.dispatchEvent(dropEvent);
      });

      // Verify the read-only draft stays empty.
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(draftOf(textarea)).toBe("");
    },
  );

  test("dragenter and dragleave track nested crossings before clearing data-drag-over", () => {
    // Render a connected composer and cross into the root and a nested child.
    const store = createStore();
    const { container } = render(<Composer store={store} />);
    const composer = container.querySelector(".omp-composer")!;
    const textarea = screen.getByRole("textbox");

    act(() => {
      composer.dispatchEvent(createDragEvent("dragenter"));
    });
    expect(composer.hasAttribute("data-drag-over")).toBe(true);

    act(() => {
      textarea.dispatchEvent(createDragEvent("dragenter"));
    });
    expect(composer.hasAttribute("data-drag-over")).toBe(true);

    // Leaving the child keeps the highlight active while the cursor remains inside the composer.
    act(() => {
      textarea.dispatchEvent(createDragEvent("dragleave"));
    });
    expect(composer.hasAttribute("data-drag-over")).toBe(true);

    // Leaving the composer root clears the highlight.
    act(() => {
      composer.dispatchEvent(createDragEvent("dragleave"));
    });
    expect(composer.hasAttribute("data-drag-over")).toBe(false);
  });
});
