// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import {
  choiceField,
  pendingForm,
  readySnapshot,
  settledSession,
} from "../../test/fixtures/host-state";
import { draftOf, isReadOnly, selectDraft, selectionOf, typeDraft } from "../../test/message-input";
import type { HostSnapshot } from "../protocol/host-state";
import type { RpcSessionState } from "../protocol/omp";
import type { ConversationIntent } from "../protocol/webview-messages";
import { ConversationView, DEFAULT_SETTINGS } from "./ConversationView";
import { HostStore } from "./state/store";

const BASE_SNAPSHOT = readySnapshot();

const NAMED_SNAPSHOT = readySnapshot({
  sessionState: settledSession({ sessionName: "Implement conversation titles" }),
});

/**
 * Renders the app on a store that already holds one snapshot.
 *
 * @param snapshot the host snapshot the view starts from
 * @returns the render utilities and the store behind the view
 */
function renderView(snapshot: HostSnapshot = BASE_SNAPSHOT) {
  // Deliver the snapshot first, so the first paint matches a reattached webview.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });

  return { store, view: render(<ConversationView store={store} />) };
}

/**
 * Records host intents other than composer focus notifications.
 *
 * @param intents the collection receiving recorded intents
 * @returns an intent handler
 */
function recordNonFocusIntents(
  intents: ConversationIntent[],
): (intent: ConversationIntent) => void {
  return (intent) => {
    if (intent.kind !== "setChatInputFocus") {
      intents.push(intent);
    }
  };
}

describe("ConversationView", () => {
  test("shows a connecting state before any snapshot arrives", () => {
    // Render the app before any host snapshot arrives.
    const store = new HostStore();
    render(<ConversationView store={store} />);
    expect(screen.getByText(/connecting/i)).toBeTruthy();
  });

  test("shows no connection banner while a new session is prepared", () => {
    // Render an app while session preparation is in progress.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...NAMED_SNAPSHOT, connectionState: "changing-session" },
    });
    render(<ConversationView store={store} />);

    expect(screen.queryByText(/connecting/i)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("replaces the chat with a setup screen when omp never connected", () => {
    // Render a chat whose CLI could not be found before any session existed.
    const intents: ConversationIntent[] = [];
    const store = new HostStore(recordNonFocusIntents(intents));
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, connectionState: "dead", connectionError: "omp CLI not found" },
    });
    render(<ConversationView store={store} />);

    // The reason replaces the transcript, and there is no composer to type into.
    expect(screen.getByRole("alert").textContent).toContain("omp CLI not found");
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "New to omp? Read the install guide" }).getAttribute("href"),
    ).toBe("https://omp.sh/docs/quickstart");

    // Both recovery actions reach the host.
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(intents).toEqual([
      { kind: "runHostCommand", command: "restartCli" },
      { kind: "runHostCommand", command: "openSettings" },
    ]);
  });

  test("renders the transcript and composer once a snapshot arrives", () => {
    // Render the app from a ready snapshot.
    renderView(BASE_SNAPSHOT);

    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: /send/i })).toBeTruthy();
  });

  test("sorts the open All list by launch without moving finished workers or losing the filter", () => {
    // The first task launched Zebra and Alpha together. Tango finished before them.
    const running = { agent: "task", status: "running", index: 0 } as const;
    const subagents = [
      { ...running, id: "Middle", launchRank: 1 },
      { ...running, id: "Tango", launchRank: 2, status: "completed" as const },
      { ...running, id: "Zebra", launchRank: 0 },
      { ...running, id: "Alpha", launchRank: 0, index: 1 },
      { ...running, id: "Middle.Child", launchRank: 3 },
    ];
    const { store, view } = renderView({ ...BASE_SNAPSHOT, subagents });
    fireEvent.click(screen.getByRole("button", { name: "3 active subagents" }));
    const dialog = within(screen.getByRole("dialog", { name: "Subagents" }));
    const names = () => dialog.getAllByRole("button").map((row) => row.dataset.subagentId);
    expect(names()).toEqual(["Middle", "Zebra", "Alpha"]);
    fireEvent.click(dialog.getByRole("radio", { name: "All" }));
    expect(names()).toEqual(["Middle", "Tango", "Zebra", "Alpha"]);

    // Apply the preference in place, then settle another worker.
    const change = (subagentSortOrder: typeof DEFAULT_SETTINGS.subagentSortOrder) =>
      view.rerender(
        <ConversationView store={store} settings={{ ...DEFAULT_SETTINGS, subagentSortOrder }} />,
      );
    change("newestFirst");
    expect(names()).toEqual(["Tango", "Middle", "Zebra", "Alpha"]);
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "subagents",
          value: subagents.map((worker) =>
            worker.id === "Zebra" ? { ...worker, status: "completed" } : worker,
          ),
        },
      }),
    );
    expect(names()).toEqual(["Tango", "Middle", "Zebra", "Alpha"]);

    // Only the batch comparison reverses. Active keeps hiding finished workers.
    change("oldestFirst");
    expect(names()).toEqual(["Zebra", "Alpha", "Middle", "Tango"]);
    change("alphabetical");
    expect(names()).toEqual(["Alpha", "Middle", "Tango", "Zebra"]);
    fireEvent.click(dialog.getByRole("radio", { name: "Active (2)" }));
    expect(names()).toEqual(["Alpha", "Middle"]);
    change("default");
    expect(names()).toEqual(["Middle", "Alpha"]);

    // The open Active filter can shrink to one row and then to none.
    change("newestFirst");
    for (const id of ["Middle", "Alpha"]) {
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: {
            kind: "subagents",
            value: subagents.map((worker) =>
              worker.id === "Alpha" && id === "Middle"
                ? worker
                : { ...worker, status: "completed" },
            ),
          },
        }),
      );
      expect(dialog.queryAllByRole("button").map((row) => row.dataset.subagentId)).toEqual(
        id === "Middle" ? ["Alpha"] : [],
      );
    }
  });

  test("applies display setting changes without replacing the transcript", () => {
    // Render the shell with one set of display preferences and capture its transcript.
    const store = new HostStore();
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    const settings = {
      subagentSortOrder: "default" as const,
      transcriptDensity: "comfortable" as const,
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
      fileIconsBaseUri: "",
      fileIconsManifestUri: "",
    };
    const view = render(<ConversationView store={store} settings={settings} />);
    const transcript = view.container.querySelector(".omp-transcript");

    // Rerender with changed preferences as the host message does.
    view.rerender(
      <ConversationView
        store={store}
        settings={{ ...settings, transcriptDensity: "compact", collapseThinking: true }}
      />,
    );

    // The same transcript node adopts the new spacing instead of remounting.
    expect(
      view.container.querySelector(".omp-transcript")?.classList.contains("omp-density-compact"),
    ).toBe(true);
    expect(view.container.querySelector(".omp-transcript")).toBe(transcript);
  });

  test("shows extension status texts above the message box only while the setting is on", () => {
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, statusLine: ["○ ponytail: ⚡ FULL", ""] },
    });
    const view = render(<ConversationView store={store} />);

    // An empty text has nothing to show, so only the other entry appears.
    expect(view.container.querySelector(".omp-status-line")?.textContent).toBe(
      "○ ponytail: ⚡ FULL",
    );

    // Turning the setting off removes the line without a new snapshot.
    view.rerender(
      <ConversationView store={store} settings={{ ...DEFAULT_SETTINGS, showStatusLine: false }} />,
    );
    expect(view.container.querySelector(".omp-status-line")).toBeNull();
  });

  test("shows extension widgets on their side of the message box and follows updates", () => {
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        widgets: [
          { key: "info", text: "below", placement: "belowEditor" },
          { key: "todo", text: "Todo\n  [ ] fix", placement: "aboveEditor" },
          { key: "empty", text: "", placement: "aboveEditor" },
        ],
      },
    });
    const view = render(<ConversationView store={store} />);

    // An empty widget has nothing to show; the others sit on the side the extension chose.
    const composer = view.container.querySelector(".omp-composer");
    expect(view.container.querySelectorAll(".omp-widget")).toHaveLength(2);
    expect(composer?.previousElementSibling?.textContent).toBe("Todo\n  [ ] fix");
    expect(composer?.nextElementSibling?.textContent).toBe("below");

    // Removing every widget leaves no empty block behind.
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "widgets", value: [] } }));
    expect(view.container.querySelector(".omp-widgets")).toBeNull();
  });

  test("preserves queued editor context when the first session becomes known", () => {
    // Queue editor context before rendering the first session.
    const store = new HostStore();
    store.handleMessage({
      kind: "addContextChip",
      chip: { kind: "selection", path: "src/example.ts", startLine: 3, endLine: 8 },
    });
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    render(<ConversationView store={store} />);
    expect(draftOf(screen.getByRole("textbox"))).toContain("@src/example.ts:L3-L8");
    fireEvent.click(screen.getByRole("button", { name: "Rename conversation" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Conversation title" }), {
      target: { value: "Draft title" },
    });

    act(() => store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT }));
    expect(
      (screen.getByRole("textbox", { name: "Conversation title" }) as HTMLInputElement).value,
    ).toBe("Draft title");
    expect(draftOf(screen.getByRole("textbox", { name: "Message" }))).toContain(
      "@src/example.ts:L3-L8",
    );
  });

  test("waits on a startup screen until omp connects, keeping editor context for the draft", () => {
    // Start before omp is found, with a selection added during startup.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, connectionState: "locating" },
    });
    render(<ConversationView store={store} />);
    act(() =>
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "selection", path: "src/example.ts", startLine: 3, endLine: 8 },
      }),
    );

    // No composer accepts input while the outcome is unknown.
    expect(screen.getByRole("status").textContent).toContain("Connecting to omp");
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();

    // The connected chat receives the selection in its draft.
    act(() => store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT }));
    expect(draftOf(screen.getByRole("textbox", { name: "Message" }))).toContain(
      "@src/example.ts:L3-L8",
    );
  });

  test("shows a dialog omp opens while starting, without a composer", () => {
    // Start before omp finished its handshake, then receive a startup dialog.
    const intents: ConversationIntent[] = [];
    const store = new HostStore(recordNonFocusIntents(intents));
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, connectionState: "starting" },
    });
    render(<ConversationView store={store} />);
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingGenericRequests",
          value: [{ method: "select", requestId: "startup", title: "Profile", options: ["work"] }],
        },
      }),
    );

    // The dialog is the only thing the user can answer until omp is ready.
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "work" }));
    expect(intents).toEqual([
      { kind: "answerGenericRequest", requestId: "startup", value: "work" },
    ]);
  });

  test("shows an approval omp asks for while starting", () => {
    // Start before omp finished its handshake, then receive an approval-shaped startup dialog.
    const intents: ConversationIntent[] = [];
    const store = new HostStore(recordNonFocusIntents(intents));
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, connectionState: "starting" },
    });
    render(<ConversationView store={store} />);
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingApprovals",
          value: [
            { requestId: "startup", title: "Allow tool: bash", options: ["Approve", "Deny"] },
          ],
        },
      }),
    );

    // There is no transcript yet, so the approval must still have a place to be answered.
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(intents).toEqual([{ kind: "answerApproval", requestId: "startup", value: "Approve" }]);
  });

  test("preserves a draft through a missing session and resets it for a different session", () => {
    // Render a named session with editable drafts.
    const { store } = renderView(NAMED_SNAPSHOT);
    typeDraft(screen.getByRole("textbox"), "Keep this draft");
    fireEvent.click(screen.getByRole("button", { name: "Rename conversation" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Conversation title" }), {
      target: { value: "Session title draft" },
    });

    act(() => store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT }));
    expect(
      (screen.getByRole("textbox", { name: "Conversation title" }) as HTMLInputElement).value,
    ).toBe("Session title draft");
    expect(draftOf(screen.getByRole("textbox", { name: "Message" }))).toBe("Keep this draft");
    act(() => store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT }));
    expect(
      (screen.getByRole("textbox", { name: "Conversation title" }) as HTMLInputElement).value,
    ).toBe("Session title draft");
    expect(draftOf(screen.getByRole("textbox", { name: "Message" }))).toBe("Keep this draft");

    act(() => store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT }));
    act(() =>
      store.handleMessage({
        kind: "snapshot",
        state: {
          ...NAMED_SNAPSHOT,
          sessionState: { ...NAMED_SNAPSHOT.sessionState!, sessionId: "s2" },
        },
      }),
    );
    expect(draftOf(screen.getByRole("textbox"))).toBe("");
    expect(screen.queryByRole("textbox", { name: "Conversation title" })).toBeNull();
  });

  test("switching sessions clears the draft, attachments and popovers but retains the active file", () => {
    // Render a named session with an active file.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...NAMED_SNAPSHOT, activeFile: "analysis.ipynb" },
    });
    render(<ConversationView store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach analysis.ipynb" }));
    typeDraft(screen.getByRole("textbox"), "Old draft");
    fireEvent.click(screen.getByTitle("Modes — click to enable"));

    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "sessionState",
          value: { ...NAMED_SNAPSHOT.sessionState!, sessionId: "s2" },
        },
      }),
    );

    expect(draftOf(screen.getByRole("textbox"))).toBe("");
    expect(screen.queryByRole("group", { name: "Modes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Attach analysis.ipynb" })).toBeTruthy();
  });

  test("making a saved message branchable preserves paused scroll and mounted rows", () => {
    // Render a live message and pause following above the bottom.
    const entry = {
      type: "message" as const,
      id: "local-user",
      parentId: null,
      timestamp: "2024-01-01T00:00:00.000Z",
      message: { role: "user" as const, content: "Continue here", timestamp: 1 },
    };
    const { store, view } = renderView({ ...NAMED_SNAPSHOT, entries: [entry] });
    const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
    const row = view.container.querySelector(".omp-message-row");
    Object.defineProperties(scroll, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 700 },
    });
    scroll.scrollTop = 600;
    fireEvent.scroll(scroll);
    scroll.scrollTop = 200;
    fireEvent.scroll(scroll);

    // Enable branching without replacing the conversation or its scroll state.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "branchableEntryIds", value: ["local-user"] },
      }),
    );

    // The action appears on the existing row while the reader stays in place.
    expect(scroll.scrollTop).toBe(200);
    expect(view.container.querySelector(".omp-message-row")).toBe(row);
    expect(screen.getByRole("button", { name: "Branch from this message" })).toBeTruthy();
  });

  test("only sending a prompt returns a reader who scrolled up to the bottom", () => {
    // Render a scrollable conversation during a turn and pause following above the bottom.
    const entry = {
      type: "message" as const,
      id: "a1",
      parentId: null,
      timestamp: "2024-01-01T00:00:00.000Z",
      message: { role: "user" as const, content: "Earlier", timestamp: 1 },
    };
    const { store, view } = renderView({ ...NAMED_SNAPSHOT, entries: [entry], isStreaming: true });
    const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
    let height = 700;
    Object.defineProperties(scroll, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => height },
    });

    /** Scrolls upward, so the transcript stops following new content. */
    const scrollUp = () => {
      scroll.scrollTop = height - 100;
      fireEvent.scroll(scroll);
      scroll.scrollTop = 200;
      fireEvent.scroll(scroll);
    };
    scrollUp();

    // A queued follow-up adds no transcript row but still brings the reader down.
    height = 900;
    act(() => store.sendIntent({ kind: "prompt", text: "Queued question" }));
    expect(scroll.scrollTop).toBe(900);

    // A steer brings the reader down to its echo.
    scrollUp();
    height = 1100;
    act(() => store.sendIntent({ kind: "prompt", text: "Steer now", steer: true }));
    expect(scroll.scrollTop).toBe(1100);

    // The host confirming the steer later leaves a reader who scrolled up in place.
    scrollUp();
    const echoId = store.getSnapshot()!.entries.at(-1)!.id;
    act(() => {
      store.handleMessage({
        kind: "delta",
        delta: { kind: "entriesAppended", entries: [{ ...entry, id: "real-steer" }] },
      });
      store.handleMessage({ kind: "promptSettled", echoId });
    });
    expect(scroll.scrollTop).toBe(200);
  });

  for (const delivery of ["snapshot", "delta"] as const) {
    test(`${delivery} transcript replacement resumes following even when entry count is unchanged`, () => {
      // Render a scrollable transcript with one entry.
      const store = new HostStore();
      const entry = {
        type: "message" as const,
        id: "old",
        parentId: null,
        timestamp: "2024-01-01T00:00:00.000Z",
        message: { role: "user" as const, content: "Old", timestamp: 1 },
      };
      const state = { ...NAMED_SNAPSHOT, entries: [entry] };
      store.handleMessage({ kind: "snapshot", state });
      const view = render(<ConversationView store={store} />);
      const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
      let height = 500;
      Object.defineProperties(scroll, {
        clientHeight: { value: 100 },
        scrollHeight: { get: () => height },
      });
      scroll.scrollTop = 400;
      fireEvent.scroll(scroll);
      scroll.scrollTop = 200;
      fireEvent.scroll(scroll);
      height = 700;
      const replacement = [{ ...entry, id: "new", message: { ...entry.message, content: "New" } }];

      act(() => {
        if (delivery === "snapshot") {
          store.handleMessage({ kind: "snapshot", state: { ...state, entries: replacement } });
        } else {
          store.handleMessage({
            kind: "delta",
            delta: { kind: "entriesReplaced", entries: replacement, branchableEntryIds: [] },
          });
        }
      });
      expect(scroll.scrollTop).toBe(700);
      height = 900;
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "entriesAppended", entries: [entry] },
        }),
      );
      expect(scroll.scrollTop).toBe(900);
    });
  }

  test("an identical snapshot replacement resumes transcript following", () => {
    // A replacement can retain every field reference but still reset follow mode.
    const store = new HostStore();
    store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    const view = render(<ConversationView store={store} />);
    const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
    let height = 500;
    Object.defineProperties(scroll, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => height },
    });
    scroll.scrollTop = 400;
    fireEvent.scroll(scroll);
    scroll.scrollTop = 200;
    fireEvent.scroll(scroll);
    height = 700;

    act(() => store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT }));
    expect(scroll.scrollTop).toBe(700);
  });

  test("showing earlier history keeps the reader at the same distance from the bottom", () => {
    // Render a scrolled-up reader in front of a compacted session with hidden history.
    const intents: ConversationIntent[] = [];
    const store = new HostStore(recordNonFocusIntents(intents));
    const entry = {
      type: "message" as const,
      id: "kept",
      parentId: null,
      timestamp: "2024-01-01T00:00:00.000Z",
      message: { role: "user" as const, content: "Kept", timestamp: 1 },
    };
    store.handleMessage({
      kind: "snapshot",
      state: { ...NAMED_SNAPSHOT, entries: [entry], earlierHistory: { count: 2, expanded: false } },
    });
    const view = render(<ConversationView store={store} />);
    const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
    let height = 1000;
    Object.defineProperties(scroll, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => height },
    });
    scroll.scrollTop = 800;
    fireEvent.scroll(scroll);
    scroll.scrollTop = 300;
    fireEvent.scroll(scroll);

    // Asking for the history sends an intent and changes nothing until the host answers.
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(intents).toEqual([{ kind: "setHistoryExpanded", expanded: true }]);

    // The longer transcript arrives; what the reader was looking at stays 700px above the bottom.
    height = 1600;
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "entriesReplaced",
          entries: [entry],
          branchableEntryIds: [],
          earlierHistory: { count: 2, expanded: true },
        },
      }),
    );
    expect(scroll.scrollTop).toBe(900);
    expect(screen.getByRole("button", { name: "Hide earlier messages" })).toBeTruthy();
  });

  test("the earlier-history control waits while a turn is running", () => {
    // Rebuilding the transcript mid-turn would drop the live reply.
    const { view } = renderView({
      ...NAMED_SNAPSHOT,
      entries: [
        {
          type: "message",
          id: "kept",
          parentId: null,
          timestamp: "2024-01-01T00:00:00.000Z",
          message: { role: "user", content: "Kept", timestamp: 1 },
        },
      ],
      isStreaming: true,
      earlierHistory: { count: 2, expanded: false },
    });

    expect(
      (view.getByRole("button", { name: "Show earlier messages" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test("delayed history replacement resumes following after a session change", () => {
    // Render a named session before switching it.
    const store = new HostStore();
    store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    const view = render(<ConversationView store={store} />);
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "sessionState",
          value: { ...NAMED_SNAPSHOT.sessionState!, sessionId: "s2" },
        },
      }),
    );
    const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
    let height = 500;
    Object.defineProperties(scroll, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => height },
    });
    scroll.scrollTop = 400;
    fireEvent.scroll(scroll);
    scroll.scrollTop = 200;
    fireEvent.scroll(scroll);
    height = 700;
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "entriesReplaced", entries: [], branchableEntryIds: [] },
      }),
    );
    expect(scroll.scrollTop).toBe(700);
  });

  test("restores composer focus and selection when the webview regains focus", () => {
    // Keep a selection in an unsent draft before the host refocuses the webview.
    renderView(BASE_SNAPSHOT);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");
    selectDraft(textarea, 9, 5);

    // A layout transition can return focus to the document instead of its input.
    act(() => textarea.blur());
    fireEvent.focus(window);

    // Typing must resume at the same selection without discarding the draft.
    expect(document.activeElement).toBe(textarea);
    expect(draftOf(textarea)).toBe("Keep this draft");
    expect(selectionOf(textarea)).toEqual([9, 5]);
  });

  test("restores the last focused control instead of always focusing the composer", () => {
    // A deliberate move to another control replaces the composer's focus.
    renderView(BASE_SNAPSHOT);
    const button = screen.getByRole("button", { name: "New session" });
    act(() => button.focus());
    fireEvent.focus(window);
    expect(document.activeElement).toBe(button);

    // Refocusing an empty document must return to that control, not the draft.
    act(() => button.blur());
    fireEvent.focus(window);
    expect(document.activeElement).toBe(button);
  });

  test("does not discard selected text when the webview regains focus", () => {
    // Select visible text after leaving the composer.
    renderView(BASE_SNAPSHOT);
    act(() => screen.getByRole("textbox").blur());
    const range = document.createRange();
    range.selectNodeContents(screen.getByText("Untitled"));
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    // Restoring an input would replace the reader's text selection.
    fireEvent.focus(window);
    expect(document.activeElement).toBe(document.body);
    expect(selection.toString()).toBe("Untitled");
    selection.removeAllRanges();
  });

  test("reveals pending controls and preserves drafts when a request target is stale", async () => {
    // Render every pending request type beside editable composer and request drafts.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        pendingAsk: pendingForm("ask-1"),
        pendingApprovals: [{ requestId: "approval-1", title: "Allow edit", options: ["Approve"] }],
        pendingGenericRequests: [
          { method: "editor", requestId: "input-1", title: "Explain", prefill: "" },
        ],
      },
    });
    const view = render(<ConversationView store={store} />);
    const composer = screen.getByRole("textbox", { name: "Message" });
    const requestInput = view.container.querySelector<HTMLTextAreaElement>(
      '[data-omp-request-id="input-1"] textarea',
    )!;
    let scrolledToRequest = false;
    requestInput.scrollIntoView = () => {
      scrolledToRequest = true;
    };
    typeDraft(composer, "Keep composer draft");
    fireEvent.change(requestInput, { target: { value: "Keep request draft" } });

    // Focus each live request's first answer control without recreating its state.
    act(() => store.handleMessage({ kind: "reveal", requestId: "ask-1" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Yes" })),
    );
    act(() => store.handleMessage({ kind: "reveal", requestId: "approval-1" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Approve" })),
    );
    act(() => store.handleMessage({ kind: "reveal", requestId: "input-1" }));
    await waitFor(() => expect(document.activeElement).toBe(requestInput));
    expect(requestInput.value).toBe("Keep request draft");
    expect(scrolledToRequest).toBe(true);

    // A request that settled before the click lands at the composer without losing its draft.
    act(() => store.handleMessage({ kind: "reveal", requestId: "settled-1" }));
    await waitFor(() => expect(document.activeElement).toBe(composer));
    expect(draftOf(composer)).toBe("Keep composer draft");
  });

  test("a request that arrives takes focus from an empty composer but not from a draft", () => {
    const pick = {
      kind: "delta" as const,
      delta: {
        kind: "pendingGenericRequests" as const,
        value: [
          { method: "select" as const, requestId: "pick", title: "Mode", options: ["One", "Two"] },
        ],
      },
    };

    // An empty composer hands focus to the first option, so the list works from the keyboard.
    const first = renderView();
    act(() => first.store.handleMessage(pick));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "One" }));
    first.view.unmount();

    // A composer with a draft keeps focus, so typing is never redirected into the request.
    const second = renderView();
    const composer = screen.getByRole("textbox", { name: "Message" });
    typeDraft(composer, "half-written");
    act(() => composer.focus());
    act(() => second.store.handleMessage(pick));
    expect(document.activeElement).toBe(composer);
  });

  test("a request that goes away while it held focus returns focus to the composer", () => {
    const ask = pendingForm("ask-focus", [choiceField("Which?", ["A"])]);
    const show = (value: typeof ask | undefined) =>
      ({ kind: "delta", delta: { kind: "pendingAsk", value } }) as const;

    // The card holds focus when the user answers; once it closes, the composer is ready again.
    const first = renderView();
    const composer = screen.getByRole("textbox", { name: "Message" });
    act(() => first.store.handleMessage(show(ask)));
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "A" }));
    act(() => first.store.handleMessage(show(undefined)));
    expect(document.activeElement).toBe(composer);
    first.view.unmount();

    // Focus the user moved elsewhere in the meantime is left alone.
    const second = renderView();
    act(() => second.store.handleMessage(show(ask)));
    const other = screen.getByRole("button", { name: "New session" });
    act(() => other.focus());
    act(() => second.store.handleMessage(show(undefined)));
    expect(document.activeElement).toBe(other);
  });

  test("Enter on a choice moves to the next question and keeps focus in the card, not the composer", () => {
    const store = new HostStore(recordNonFocusIntents([]));
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    render(<ConversationView store={store} />);
    const composer = screen.getByRole("textbox", { name: "Message" });
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingAsk",
          value: pendingForm("batch", [
            choiceField("One?", ["x"]),
            choiceField("Two?", ["y"]),
            choiceField("Three?", ["z"]),
          ]),
        },
      }),
    );
    // Answer question 1 with Enter, which moves to question 2.
    fireEvent.keyDown(screen.getByRole("radio", { name: "x" }), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "y" }));

    // Enter on question 2 moves to question 3; focus must land in its options, not the composer.
    fireEvent.keyDown(screen.getByRole("radio", { name: "y" }), { key: "Enter" });
    expect(document.activeElement).not.toBe(composer);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "z" }));
  });

  test("Escape in a text request cancels only that request, not the pending questions", () => {
    // Render a question batch beside an editor request.
    const intents: ConversationIntent[] = [];
    const store = new HostStore(recordNonFocusIntents(intents));
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        pendingAsk: pendingForm("ask-1"),
        pendingGenericRequests: [
          { method: "editor", requestId: "editor-1", title: "Explain", prefill: "" },
        ],
      },
    });
    const view = render(<ConversationView store={store} />);
    const requestInput = view.container.querySelector<HTMLTextAreaElement>(
      '[data-omp-request-id="editor-1"] textarea',
    )!;

    // The request claims Escape before the question form's window listener sees it.
    fireEvent.keyDown(requestInput, { key: "Escape" });
    expect(intents).toEqual([
      { kind: "answerGenericRequest", requestId: "editor-1", cancelled: true },
    ]);

    // The same holds with focus on the card's Submit button, not only its text field.
    fireEvent.keyDown(screen.getByRole("button", { name: "Submit" }), { key: "Escape" });
    expect(intents.map((intent) => intent.kind)).not.toContain("answerForm");
  });

  test("revealing a choice request focuses its first option, not the close button", async () => {
    // Render a pending choice request, then move focus away from it.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        pendingGenericRequests: [
          { method: "select", requestId: "pick", title: "Mode", options: ["One", "Two"] },
        ],
      },
    });
    render(<ConversationView store={store} />);
    act(() => screen.getByRole("textbox", { name: "Message" }).focus());

    // A reveal lands on the first option, so Enter picks it instead of cancelling.
    act(() => store.handleMessage({ kind: "reveal", requestId: "pick" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "One" })),
    );
  });

  test("a protocol-error exit explains the failure and offers restart", () => {
    // Render a conversation that disconnected on an invalid RPC stream.
    const store = new HostStore();
    const intents: ConversationIntent[] = [];
    store.sendIntent = recordNonFocusIntents(intents);
    store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    render(<ConversationView store={store} />);
    act(() => {
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "connectionState",
          value: "dead",
          processExit: { code: null, stderrTail: "", reason: "protocol_error" },
        },
      });
    });

    // The alert must name the protocol failure instead of reporting an unexplained stop.
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toContain("protocol error");
    expect(banner.textContent).not.toContain("exit code");
    fireEvent.click(screen.getByRole("button", { name: "Restart omp" }));
    expect(intents).toEqual([{ kind: "runHostCommand", command: "restartCli" }]);
  });

  for (const delivery of ["snapshot", "delta"] as const) {
    test(`a dead ${delivery} keeps the conversation and draft available for manual recovery`, () => {
      // Render a conversation that can disconnect.
      const store = new HostStore();
      const intents: ConversationIntent[] = [];
      store.sendIntent = recordNonFocusIntents(intents);
      const conversation: HostSnapshot = {
        ...BASE_SNAPSHOT,
        entries: [
          {
            type: "message",
            id: "before-exit",
            parentId: null,
            timestamp: "2024-01-01T00:00:00.000Z",
            message: { role: "user", content: "Keep our conversation", timestamp: 1 },
          },
        ],
      };
      store.handleMessage({ kind: "snapshot", state: conversation });
      render(<ConversationView store={store} />);
      const textarea = screen.getByRole("textbox");
      typeDraft(textarea, "Keep my unsent draft");
      const processExit = { code: 17, stderrTail: "<script>failure</script>\nCLI stopped" };

      // A stale streaming flag must not leave a working Stop or queued-steer action.
      act(() => {
        if (delivery === "snapshot") {
          store.handleMessage({
            kind: "snapshot",
            state: {
              ...conversation,
              connectionState: "dead",
              processExit,
              isStreaming: true,
              pendingQueue: [{ id: "queued", text: "A queued follow-up" }],
            },
          });
        } else {
          store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
          store.handleMessage({
            kind: "delta",
            delta: { kind: "pendingQueue", value: [{ id: "queued", text: "A queued follow-up" }] },
          });
          store.handleMessage({
            kind: "delta",
            delta: { kind: "connectionState", value: "dead", processExit },
          });
        }
      });

      const banner = screen.getByRole("alert");
      expect(banner.textContent).toContain("omp stopped unexpectedly");
      expect(banner.textContent).toContain("17");
      fireEvent.click(screen.getByText(/stderr/i));
      expect(banner.textContent).toContain(processExit.stderrTail);
      expect(banner.querySelector("script")).toBeNull();
      expect(screen.getByText("Keep our conversation")).toBeTruthy();
      expect(draftOf(textarea)).toBe("Keep my unsent draft");
      expect(isReadOnly(textarea)).toBe(true);
      expect(screen.queryByRole("button", { name: /stop generating/i })).toBeNull();
      const send = screen.getByRole("button", { name: /send message/i }) as HTMLButtonElement;
      expect(send.disabled).toBe(true);

      // Every submission route leaves the draft untouched while disconnected.
      fireEvent.click(send);
      fireEvent.keyDown(textarea, { key: "Enter" });
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(textarea, { key: "Escape" });
      fireEvent.click(screen.getByRole("button", { name: "Steer now" }));
      expect(intents).toEqual([]);
      expect(draftOf(textarea)).toBe("Keep my unsent draft");
      typeDraft(textarea, "Edited while disconnected");
      expect(draftOf(textarea)).toBe("Keep my unsent draft");

      // Restart is a separate manual action; it never submits or discards the draft.
      fireEvent.click(screen.getByRole("button", { name: "Restart omp" }));
      expect(intents).toEqual([{ kind: "runHostCommand", command: "restartCli" }]);
      expect(screen.getByRole("alert")).toBe(banner);
      act(() => store.handleMessage({ kind: "snapshot", state: conversation }));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(draftOf(textarea)).toBe("Keep my unsent draft");
      expect(screen.getByText("Keep our conversation")).toBeTruthy();
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(intents.at(-1)).toEqual({
        kind: "prompt",
        text: "Keep my unsent draft",
        images: undefined,
      });
    });
  }

  test("unavailable connections block submission even without exit details", () => {
    // Write a draft in a session, then lose the connection without exit evidence.
    const store = new HostStore();
    const intents: ConversationIntent[] = [];
    store.sendIntent = recordNonFocusIntents(intents);
    store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    render(<ConversationView store={store} />);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    typeDraft(textarea, "Do not send");
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "dead" } }),
    );
    fireEvent.click(screen.getByRole("button", { name: /send message/i }));
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    expect(intents).toEqual([]);
    expect(draftOf(textarea)).toBe("Do not send");
  });

  test("an uncertain session change offers restart without allowing another prompt", () => {
    // Render a named session with a draft.
    const store = new HostStore();
    const intents: ConversationIntent[] = [];
    store.sendIntent = recordNonFocusIntents(intents);
    store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    render(<ConversationView store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");

    // The banner must explain an uncertain session rather than report a process crash.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "connectionState",
          value: "dead",
          connectionError: "The session change timed out. Restart omp to reconnect.",
        },
      }),
    );
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toMatch(/session change.*timed out/i);
    expect(banner.textContent).not.toMatch(/stopped unexpectedly/i);
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
    expect(intents).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Restart omp" }));
    expect(intents).toEqual([{ kind: "runHostCommand", command: "restartCli" }]);
    expect(draftOf(textarea)).toBe("Keep this draft");

    // Reattaching preserves the explanation; only a ready replacement enables sending.
    const disconnected = structuredClone(store.getSnapshot()!);
    act(() => store.handleMessage({ kind: "snapshot", state: disconnected }));
    expect(screen.getByRole("alert").textContent).toMatch(/session change.*timed out/i);
    act(() => store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT }));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(intents.at(-1)).toMatchObject({ kind: "prompt", text: "Keep this draft" });
  });

  test("collapses empty file context for a non-attachable tab and restores it for a file tab", () => {
    // Render an active text file with composer context.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, activeFile: "src/app.ts", isActiveTabAttachable: true },
    });
    render(<ConversationView store={store} />);
    const row = document.querySelector(".omp-active-file-row") as HTMLDivElement;
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");

    // An attachable tab reserves the row; a non-attachable tab collapses the empty row.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeFile", value: undefined, isActiveTabAttachable: true },
      }),
    );
    expect(row.hidden).toBe(false);
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeFile", value: undefined, isActiveTabAttachable: false },
      }),
    );
    expect(row.hidden).toBe(true);
    expect(draftOf(textarea)).toBe("Keep this draft");

    // Switching back to a file tab restores the same row without resetting the draft.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeFile", value: "README.md", isActiveTabAttachable: true },
      }),
    );
    expect(row.hidden).toBe(false);
    expect(screen.getByRole("button", { name: "Attach README.md" })).toBeTruthy();
    expect(draftOf(textarea)).toBe("Keep this draft");
  });
  test("refreshes the file icons in view after the manifest loads", async () => {
    // Render an active Markdown file with remote icons.
    const store = new HostStore();
    store.validateMentionPaths = async (paths) => paths;
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, activeFile: "docs/readme.md", isActiveTabAttachable: true },
    });
    const settings = {
      subagentSortOrder: "default" as const,
      transcriptDensity: "comfortable" as const,
      collapseThinking: true,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
      fileIconsBaseUri: "https://icons.example",
      fileIconsManifestUri: "https://icons.example/manifest.json",
    };
    const originalFetch = globalThis.fetch;
    const originalSettings = window.__OMP_SETTINGS__;
    window.__OMP_SETTINGS__ = settings;
    const manifestReady = Promise.withResolvers<void>();
    globalThis.fetch = (async () => {
      await manifestReady.promise;

      return new Response(
        JSON.stringify({
          fileNames: {},
          fileExtensions: { md: "markdown" },
        }),
      );
    }) as unknown as typeof fetch;

    try {
      render(<ConversationView store={store} settings={settings} />);

      // A file named in the draft is drawn before the icons are known.
      const box = screen.getByRole("textbox");
      const draftIcon = () => box.querySelector(".omp-mention img")?.getAttribute("src");
      typeDraft(box, "see @docs/readme.md now");
      await waitFor(() => expect(draftIcon()).toBe("https://icons.example/file.svg"));
      manifestReady.resolve();
      await waitFor(() => expect(draftIcon()).toBe("https://icons.example/markdown.svg"));

      await waitFor(() =>
        expect(document.querySelector(".omp-active-file img")?.getAttribute("src")).toBe(
          "https://icons.example/markdown.svg",
        ),
      );
    } finally {
      globalThis.fetch = originalFetch;
      window.__OMP_SETTINGS__ = originalSettings;
    }
  });

  test("renders a message entry from the snapshot", () => {
    // Render a snapshot containing one message.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        entries: [
          {
            type: "message",
            id: "e1",
            parentId: null,
            timestamp: "2024-01-01T00:00:00.000Z",
            message: { role: "user", content: "hello from the snapshot", timestamp: 1 },
          },
        ],
      },
    });
    render(<ConversationView store={store} />);

    expect(screen.getByText("hello from the snapshot")).toBeTruthy();
  });

  test("switching editor files preserves selected user and streaming response text", () => {
    // Render a session with user and streaming message content.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        activeFile: "src/app.ts",
        isActiveTabAttachable: true,
        entries: [
          {
            type: "message",
            id: "u1",
            parentId: null,
            timestamp: "2026-10-18T00:00:00.000Z",
            message: { role: "user", content: "Keep **selected user text**", timestamp: 1 },
          },
        ],
        isStreaming: true,
        streamingMessage: {
          role: "assistant",
          content: [{ type: "text", text: "```ts\nconst selected = true;\n```" }],
          model: "m",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { total: 0 },
          },
          stopReason: "stop",
          timestamp: 2,
        },
      },
    });
    render(<ConversationView store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");

    // Editor context must not replace message descendants and discard browser-local state.
    for (const [text, file] of [
      ["selected user text", "README.md"],
      ["const selected = true;", "src/app.ts"],
    ] as const) {
      const selected =
        text === "selected user text" ? screen.getByText(text) : document.querySelector("code")!;
      const range = document.createRange();
      range.selectNodeContents(selected);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);

      act(() => {
        store.handleMessage({
          kind: "delta",
          delta: { kind: "activeFile", value: file, isActiveTabAttachable: true },
        });
      });

      expect(range.startContainer.isConnected).toBe(true);
      expect(draftOf(textarea)).toBe("Keep this draft");
      expect(screen.getByRole("button", { name: `Attach ${file}` })).toBeTruthy();
      selection.removeAllRanges();
    }
  });

  test("text-only streaming updates leave composer and header inputs untouched", async () => {
    // Stable session accessors reveal visits without replacing real components.
    let modelReads = 0;
    let contextReads = 0;
    const sessionState: RpcSessionState = {
      ...NAMED_SNAPSHOT.sessionState!,
      get model() {
        modelReads++;
        return undefined;
      },
      get contextUsage() {
        contextReads++;
        return undefined;
      },
    };
    const streamingMessage: NonNullable<HostSnapshot["streamingMessage"]> = {
      role: "assistant",
      content: [{ type: "text", text: "A" }],
      model: "m",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
      stopReason: "stop",
      timestamp: 2,
    };
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...NAMED_SNAPSHOT, sessionState, isStreaming: true, streamingMessage },
    });
    render(<ConversationView store={store} />);
    const textarea = screen.getByRole("textbox");
    typeDraft(textarea, "Keep this draft");

    // Both accessors have been read by the first render.
    expect(modelReads).toBeGreaterThan(0);
    expect(contextReads).toBeGreaterThan(0);
    const readsBefore = { model: modelReads, context: contextReads };

    // Each token publishes a new message while unrelated host fields retain identity.
    for (const text of ["A live", "A live response", "A live response completed"]) {
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: {
            kind: "streamingMessage",
            value: { ...streamingMessage, content: [{ type: "text", text }] },
          },
        }),
      );
    }

    // The transcript types the reply out without visiting the controls or losing their draft.
    expect(await screen.findByText("A live response completed")).toBeTruthy();
    expect(draftOf(textarea)).toBe("Keep this draft");
    expect(modelReads).toBe(readsBefore.model);
    expect(contextReads).toBe(readsBefore.context);
  });

  test("isolated request updates refresh transcript activity", () => {
    // Request fields can change without any streaming or transcript content update.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: { ...BASE_SNAPSHOT, isStreaming: true },
    });
    render(<ConversationView store={store} />);
    expect(screen.getByText("Working")).toBeTruthy();

    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingGenericRequests",
          value: [{ method: "input", requestId: "name", title: "Name this run" }],
        },
      }),
    );
    expect(screen.getByText("Waiting for answers")).toBeTruthy();
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "pendingGenericRequests", value: [] },
      }),
    );
    expect(screen.getByText("Working")).toBeTruthy();

    // A pending question owns its waiting UI until the host removes it.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingAsk",
          value: pendingForm("continue", [choiceField("Continue with deployment?", ["Yes"])]),
        },
      }),
    );
    expect(screen.getByText("Continue with deployment?")).toBeTruthy();
    expect(document.querySelector(".omp-activity")).toBeNull();
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "pendingAsk", value: undefined },
      }),
    );
    expect(screen.getByText("Working")).toBeTruthy();
  });

  test("re-renders when the store receives a delta", () => {
    // Render the ready app shell.
    const { store } = renderView(BASE_SNAPSHOT);

    expect(screen.queryByRole("button", { name: /stop/i })).toBeNull();

    act(() => {
      store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    });

    expect(screen.getByRole("button", { name: /stop/i })).toBeTruthy();
  });

  test("a pushed context chip lands as inline @-mention text in the composer", () => {
    // Render the ready app shell.
    const { store } = renderView(BASE_SNAPSHOT);

    act(() => {
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "openedFile", path: "src/x.ts" },
      });
    });

    expect(draftOf(screen.getByRole("textbox"))).toBe("@src/x.ts ");
  });

  test("a pushed selection chip lands with its line range", () => {
    // Render the ready app shell.
    const { store } = renderView(BASE_SNAPSHOT);

    act(() => {
      store.handleMessage({
        kind: "addContextChip",
        chip: { kind: "selection", path: "a.ts", startLine: 1, endLine: 3 },
      });
    });

    expect(draftOf(screen.getByRole("textbox"))).toBe("@a.ts:L1-L3 ");
  });
});

describe("ConversationView header title", () => {
  test("shows Untitled with a rename affordance while unnamed", () => {
    // Render the app before its first snapshot.
    const store = new HostStore();
    render(<ConversationView store={store} />);
    act(() => {
      store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    });

    expect(screen.getByText("Untitled")).toBeTruthy();
    expect(screen.getByTitle("Rename conversation")).toBeTruthy();
  });

  test("rename affordance stays visible next to an existing title", () => {
    // Render the app before its first snapshot.
    const store = new HostStore();
    render(<ConversationView store={store} />);
    act(() => {
      store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    });

    expect(screen.getByText("Implement conversation titles")).toBeTruthy();
    expect(screen.getByTitle("Rename conversation")).toBeTruthy();
  });

  test("clicking rename opens a pre-filled inline editor and commits on Enter", () => {
    // Render a named session with host intent capture.
    const store = new HostStore();
    render(<ConversationView store={store} />);
    act(() => {
      store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
    });

    const intents: ConversationIntent[] = [];
    store.sendIntent = recordNonFocusIntents(intents);

    act(() => {
      fireEvent.click(screen.getByTitle("Rename conversation"));
    });
    const input = screen.getByLabelText("Conversation title") as HTMLInputElement;
    expect(input.value).toBe("Implement conversation titles");

    act(() => {
      fireEvent.change(input, { target: { value: "Better title" } });
    });
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(intents).toContainEqual({ kind: "renameSession", title: "Better title" });
    expect(screen.getByText("Implement conversation titles")).toBeTruthy();
  });

  test("an empty inline edit sends nothing", () => {
    // Render an unnamed session with host intent capture.
    const store = new HostStore();
    render(<ConversationView store={store} />);
    act(() => {
      store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    });

    const intents: ConversationIntent[] = [];
    store.sendIntent = recordNonFocusIntents(intents);

    act(() => {
      fireEvent.click(screen.getByTitle("Rename conversation"));
    });
    const input = screen.getByLabelText("Conversation title") as HTMLInputElement;
    expect(input.value).toBe("");

    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(intents).toEqual([]);
  });

  test("Escape cancels the inline edit without sending or cancelling pending questions", () => {
    // Render an unnamed session with pending questions and host intent capture.
    const store = new HostStore();
    render(<ConversationView store={store} />);
    act(() => {
      store.handleMessage({
        kind: "snapshot",
        state: {
          ...BASE_SNAPSHOT,
          pendingAsk: pendingForm("ask-rename", [choiceField("Which?", ["A"])]),
        },
      });
    });

    const intents: ConversationIntent[] = [];
    store.sendIntent = recordNonFocusIntents(intents);

    act(() => {
      fireEvent.click(screen.getByTitle("Rename conversation"));
    });
    const input = screen.getByLabelText("Conversation title");

    act(() => {
      fireEvent.change(input, { target: { value: "Nope" } });
      fireEvent.keyDown(input, { key: "Escape" });
    });

    expect(intents).toEqual([]);
    expect(screen.queryByLabelText("Conversation title")).toBeNull();
  });
});

test("selecting the current session closes the picker without switching", async () => {
  // Render the current session with host intent capture.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...NAMED_SNAPSHOT,
      sessionState: { ...NAMED_SNAPSHOT.sessionState!, sessionFile: "/sessions/current.jsonl" },
    },
  });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);

  // Supply the active session to the real picker.
  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const request = intents.at(-1);
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: [{ path: "/sessions/current.jsonl", title: "Active", modifiedAt: "2026-09-10" }],
    });
  });

  // Selecting the active row must not interrupt the session.
  expect(screen.getByRole("option").textContent).toBe("ActiveCurrent");
  fireEvent.keyDown(screen.getByRole("listbox", { name: "Sessions" }), { key: "Enter" });
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();
  expect(intents.some((intent) => intent.kind === "switchSession")).toBe(false);
});

test("opens the session history popover and switches through the existing intent", async () => {
  // Render a named session with host intent capture.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  const { container } = render(<ConversationView store={store} />);

  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const request = intents.at(-1);
  expect(request?.kind).toBe("requestSessions");
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  expect(screen.getByText("Loading sessions…")).toBeTruthy();

  const modifiedAt = ["2026-09-10T14:30:00.000Z", "2026-09-09T09:15:00.000Z"] as const;
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: [
        { path: "/sessions/new.jsonl", title: "Newest work", modifiedAt: modifiedAt[0] },
        { path: "/sessions/old.jsonl", title: "   ", modifiedAt: modifiedAt[1] },
      ],
    });
  });

  // The focused search box names the highlighted row for screen readers.
  const search = screen.getByRole("combobox", { name: "Search sessions" });
  const options = screen.getAllByRole("option");
  const [newestOption, untitledOption] = options;
  if (!newestOption || !untitledOption) {
    throw new Error("Expected two session options");
  }
  expect(search.getAttribute("aria-activedescendant")).toBe(newestOption.id);
  fireEvent.mouseMove(untitledOption);
  expect(search.getAttribute("aria-activedescendant")).toBe(untitledOption.id);
  expect(options.map((option) => option.textContent)).toEqual([
    `Newest work${new Date(modifiedAt[0]).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`,
    `Untitled${new Date(modifiedAt[1]).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`,
  ]);
  expect(options.every((option) => option.querySelector(".omp-popover-value"))).toBe(true);
  expect(
    newestOption.compareDocumentPosition(untitledOption) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  fireEvent.click(untitledOption);
  expect(intents).toContainEqual({ kind: "switchSession", path: "/sessions/old.jsonl" });
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const emptyRequest = intents.at(-1);
  if (emptyRequest?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: emptyRequest.requestId,
      sessions: [],
    });
  });
  expect(screen.getByText("No sessions found.")).toBeTruthy();

  fireEvent.keyDown(screen.getByRole("listbox", { name: "Sessions" }), { key: "Escape" });
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  expect(screen.getByRole("listbox", { name: "Sessions" })).toBeTruthy();
  fireEvent.pointerDown(container);
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();
});

test("the session picker shows recent times relatively and searches the first user line", async () => {
  // Open the picker on two recent sessions, one without a user message.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);
  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const request = intents.at(-1);
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: [
        {
          path: "/sessions/a.jsonl",
          title: "Alpha",
          firstMessage: "Fix the flaky parser",
          modifiedAt: ago(5 * 60_000 + 10_000),
        },
        { path: "/sessions/b.jsonl", title: "Beta", modifiedAt: ago(2 * 86_400_000 + 60_000) },
      ],
    });
  });

  // Each row names its age, and only a session with a user message shows a preview.
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Alpha5 minutes agoFix the flaky parser",
    "Beta2 days ago",
  ]);

  // The first user line is searchable as well as the title.
  fireEvent.change(screen.getByRole("combobox", { name: "Search sessions" }), {
    target: { value: "flaky" },
  });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Alpha5 minutes agoFix the flaky parser",
  ]);

  // Letters scattered across a long first line do not match, as in the model picker.
  fireEvent.change(screen.getByRole("combobox", { name: "Search sessions" }), {
    target: { value: "ftp" },
  });
  expect(screen.queryAllByRole("option")).toEqual([]);
});

test("the session picker opens another session in a new tab and not the current one", async () => {
  // The current session's row has no new-tab button.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...NAMED_SNAPSHOT,
      sessionState: { ...NAMED_SNAPSHOT.sessionState!, sessionFile: "/sessions/current.jsonl" },
    },
  });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);

  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const request = intents.at(-1);
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: [
        { path: "/sessions/current.jsonl", title: "Current one" },
        { path: "/sessions/other.jsonl", title: "Other one" },
      ],
    });
  });

  // The button is a mouse shortcut hidden from assistive tech; the keyboard form is below.
  const buttons = screen.getAllByTitle("Open in new tab");
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]!);
  expect(intents.at(-1)).toEqual({ kind: "openSessionInNewTab", path: "/sessions/other.jsonl" });
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();

  // Cmd/Ctrl+Enter opens the highlighted session in a new tab, except the current one.
  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const again = intents.at(-1);
  if (again?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: again.requestId,
      sessions: [
        { path: "/sessions/current.jsonl", title: "Current one" },
        { path: "/sessions/other.jsonl", title: "Other one" },
      ],
    });
  });
  const listbox = screen.getByRole("listbox", { name: "Sessions" });
  const before = intents.length;
  fireEvent.keyDown(listbox, { key: "Enter", ctrlKey: true });
  expect(intents).toHaveLength(before);
  fireEvent.keyDown(listbox, { key: "ArrowDown" });
  fireEvent.keyDown(listbox, { key: "Enter", metaKey: true });
  expect(intents.at(-1)).toEqual({ kind: "openSessionInNewTab", path: "/sessions/other.jsonl" });
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();
});

test("/resume in the composer opens the focused session picker and resumes from the keyboard", async () => {
  // Render a session whose file the picker marks as current.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...NAMED_SNAPSHOT,
      sessionState: { ...NAMED_SNAPSHOT.sessionState!, sessionFile: "/sessions/current.jsonl" },
    },
  });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);

  // The first Enter accepts /resume from the completion palette; the second submits it,
  // which clears the draft and asks for sessions instead of prompting omp.
  const input = document.querySelector<HTMLElement>(".omp-composer-input")!;
  input.focus();
  typeDraft(input, "/res");
  expect(screen.getByRole("option", { name: /resume/ })).toBeTruthy();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(draftOf(input)).toBe("/resume");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(draftOf(input)).toBe("");
  const request = intents.at(-1);
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  expect(intents.some((intent) => intent.kind === "prompt")).toBe(false);
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: [
        { path: "/sessions/current.jsonl", title: "Current one" },
        { path: "/sessions/other.jsonl", title: "Other one" },
      ],
    });
  });

  // The picker's search box holds focus, so arrows move the highlight and Enter resumes it.
  const search = screen.getByRole("combobox", { name: "Search sessions" });
  expect(document.activeElement).toBe(search);
  fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(intents.at(-1)).toEqual({ kind: "switchSession", path: "/sessions/other.jsonl" });
  expect(screen.queryByRole("listbox", { name: "Sessions" })).toBeNull();
});

test("the session picker narrows sessions by title and deletes one through the host", async () => {
  // Open the picker on three sessions.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...NAMED_SNAPSHOT,
      sessionState: { ...NAMED_SNAPSHOT.sessionState!, sessionFile: "/sessions/current.jsonl" },
    },
  });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);
  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const request = intents.at(-1);
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected requestSessions intent");
  }
  const sessions = [
    { path: "/sessions/current.jsonl", title: "Current one" },
    { path: "/sessions/auth.jsonl", title: "Fix auth flow" },
    { path: "/sessions/docs.jsonl", title: "Write docs" },
  ];
  await act(async () => {
    store.handleMessage({ kind: "sessionResults", requestId: request.requestId, sessions });
  });
  const rows = () => screen.queryAllByRole("option").map((option) => option.textContent);

  // A title search ignores spaces, narrows the list, and clearing it restores the whole list.
  const search = screen.getByRole("combobox", { name: "Search sessions" });
  fireEvent.change(search, { target: { value: "fixauth" } });
  expect(rows()).toEqual([expect.stringContaining("Fix auth flow")]);
  fireEvent.change(search, { target: { value: "nothing like it" } });
  expect(screen.getByText("No sessions match “nothing like it”")).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  expect(rows()).toHaveLength(3);

  // The bin is a named control the keyboard reaches, and Enter on it does not pick the row.
  const bin = screen.getByRole("button", { name: "Delete session Write docs" });
  expect(bin.tabIndex).toBe(0);
  const before = intents.length;
  fireEvent.keyDown(bin, { key: "Enter" });
  expect(intents).toHaveLength(before);

  // The bin asks the host, which confirms and answers with the list without the deleted session.
  fireEvent.click(bin);
  const deletion = intents.at(-1);
  if (deletion?.kind !== "deleteSession") {
    throw new Error("Expected deleteSession intent");
  }
  expect(deletion.path).toBe("/sessions/docs.jsonl");
  await act(async () => {
    store.handleMessage({
      kind: "sessionResults",
      requestId: deletion.requestId,
      sessions: sessions.slice(0, 2),
    });
  });
  expect(rows()).toHaveLength(2);
  // Focus returns to the search box once the row that held it is gone.
  expect(document.activeElement).toBe(search);
  // The current session offers neither a new tab nor deletion.
  expect(screen.getAllByTitle("Delete session")).toHaveLength(1);
});

test("shows a failure when loading sessions rejects", async () => {
  // Render a named session with host intent capture.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);

  fireEvent.click(screen.getByRole("button", { name: "Switch session" }));
  const request = intents.at(-1);
  if (request?.kind !== "requestSessions") {
    throw new Error("Expected a session request");
  }
  await act(async () => {
    store.handleMessage({ kind: "requestFailed", requestId: request.requestId });
  });

  expect(screen.getByText("Couldn’t load sessions.")).toBeTruthy();
});

test("shows a failure when loading context stats rejects", async () => {
  // Render a session with context usage and host intent capture.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...NAMED_SNAPSHOT,
      sessionState: {
        ...NAMED_SNAPSHOT.sessionState!,
        contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
      },
    },
  });
  const intents: ConversationIntent[] = [];
  store.sendIntent = recordNonFocusIntents(intents);
  render(<ConversationView store={store} />);

  fireEvent.click(screen.getByRole("button", { name: /tokens used/i }));
  const request = intents.find((intent) => intent.kind === "requestSessionStats");
  if (!request) {
    throw new Error("Expected a statistics request");
  }
  await act(async () => {
    store.handleMessage({ kind: "requestFailed", requestId: request.requestId });
  });

  expect(screen.getByText("Couldn’t load stats.")).toBeTruthy();
});

test("shows context usage on the composer's top edge and opens its stats", () => {
  // Render a session with context usage.
  const store = new HostStore();
  const { container } = render(<ConversationView store={store} />);
  act(() => {
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...NAMED_SNAPSHOT,
        sessionState: {
          ...NAMED_SNAPSHOT.sessionState!,
          contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
        },
      },
    });
  });

  // The bar fills to the reported share, and the figure names it with the window size.
  const meter = container.querySelector<HTMLElement>(".omp-context-meter");
  expect(meter?.style.getPropertyValue("--omp-context-used")).toBe("25%");
  const figure = screen.getByRole("button", { name: /tokens used/i });
  expect(figure.textContent).toBe("25% / 200K");

  // The reader opens the figure.
  fireEvent.click(figure);

  // The stats dialog shows.
  expect(screen.getByRole("dialog", { name: "Context usage" })).toBeTruthy();
});

test("mode switches update from host feedback without leaving command cards in chat", () => {
  // Render a named session.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: NAMED_SNAPSHOT });
  render(<ConversationView store={store} />);
  fireEvent.click(screen.getByRole("button", { name: "Modes" }));

  // Mode commands produce feedback, not user messages that can retire echoes.
  fireEvent.click(screen.getByRole("switch", { name: "Advisor" }));
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "activeModeToggles", value: ["advisor"] },
    }),
  );
  expect(screen.getByRole("switch", { name: "Advisor" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("switch", { name: "Advisor" }));
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "activeModeToggles", value: [] },
    }),
  );
  expect(screen.getByRole("switch", { name: "Advisor" }).getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(store.getSnapshot()?.entries).toEqual([]);

  // Ordinary prompt echoes must still appear immediately after a toggle.
  act(() => store.sendIntent({ kind: "prompt", text: "Continue the task" }));
  expect(screen.getByText("Continue the task")).toBeTruthy();
  expect(screen.queryByText("/advisor on")).toBeNull();
  expect(screen.queryByText("/advisor off")).toBeNull();
});
