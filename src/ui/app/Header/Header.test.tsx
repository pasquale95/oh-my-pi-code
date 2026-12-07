// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { createRef, Profiler } from "react";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { ConversationIntent, ConversationMessage } from "../../../protocol/webview-messages";
import { PaneScopeContext } from "../../components/hooks/use-pane-events";
import { HostStore } from "../../state/store";
import { Header } from "./Header";

const SNAPSHOT = readySnapshot({
  sessionState: settledSession({
    sessionId: "header",
    sessionName: "Current title",
    contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
  }),
});

test("title blur submits one trimmed rename and Escape cancels the next draft", () => {
  // Render the real header with an authoritative title and outbound intent sink.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: SNAPSHOT });
  const view = render(<Header store={store} />);
  fireEvent.click(view.getByRole("button", { name: "Rename conversation" }));
  const input = view.getByRole("textbox", { name: "Conversation title" });
  fireEvent.change(input, { target: { value: "  Revised title  " } });
  fireEvent.blur(input);

  // Submission waits for the host title; cancellation must never emit another rename.
  expect(intents).toEqual([{ kind: "renameSession", title: "Revised title" }]);
  expect(view.getByText("Current title")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Rename conversation" }));
  const cancelled = view.getByRole("textbox", { name: "Conversation title" });
  fireEvent.change(cancelled, { target: { value: "Discard this" } });
  fireEvent.keyDown(cancelled, { key: "Escape" });
  expect(view.queryByRole("textbox", { name: "Conversation title" })).toBeNull();
  expect(intents).toEqual([{ kind: "renameSession", title: "Revised title" }]);
});

test("title Enter that accepts an IME candidate does not submit the rename", () => {
  // Render the header and start a rename with a composed draft.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: SNAPSHOT });
  const view = render(<Header store={store} />);
  fireEvent.click(view.getByRole("button", { name: "Rename conversation" }));
  const input = view.getByRole("textbox", { name: "Conversation title" });
  fireEvent.change(input, { target: { value: "にほん" } });

  // The composing Enter keeps the editor open; the next Enter submits.
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(view.getByRole("textbox", { name: "Conversation title" })).toBe(input);
  expect(intents).toEqual([]);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(intents).toEqual([{ kind: "renameSession", title: "にほん" }]);
});

test("the session picker dismisses for outside clicks and header commands", () => {
  // The picker is a real request-backed popover coordinated by the header.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: SNAPSHOT });
  const view = render(<Header store={store} />);
  const sessionButton = view.getByRole("button", { name: "Switch session" });
  fireEvent.click(sessionButton);
  const picker = view.getByRole("listbox", { name: "Sessions" });
  fireEvent.pointerDown(picker);
  expect(view.getByRole("listbox", { name: "Sessions" })).toBe(picker);
  expect(sessionButton.getAttribute("aria-expanded")).toBe("true");

  // Clicks outside and commands close it.
  fireEvent.pointerDown(document.body);
  expect(view.queryByRole("listbox", { name: "Sessions" })).toBeNull();
  expect(sessionButton.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(sessionButton);
  fireEvent.click(view.getByRole("button", { name: "New session" }));
  expect(view.queryByRole("listbox", { name: "Sessions" })).toBeNull();
  fireEvent.click(sessionButton);
  fireEvent.click(view.getByRole("button", { name: "Settings" }));
  expect(view.queryByRole("listbox", { name: "Sessions" })).toBeNull();
  expect(intents.filter((intent) => intent.kind === "runHostCommand")).toEqual([
    { kind: "runHostCommand", command: "newSession" },
    { kind: "runHostCommand", command: "openSettings" },
  ]);
});

test("a subagent view shows its agent and a way back", () => {
  // A running nested subagent is open.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...SNAPSHOT,
      subagents: [
        {
          id: "Explore.Deep",
          index: 0,
          agent: "scout",
          status: "running",
          contextWindow: 100000,
          contextTokens: 40000,
          tokens: 90000,
        },
      ],
      subagentView: {
        path: ["Explore", "Explore.Deep"],
        available: true,
        entries: [],
        activeTools: [],
        senders: {},
      },
    },
  });
  const view = render(<Header store={store} />);

  // The header names the subagent instead of the session, with no session actions.
  expect(view.getByText("Deep")).toBeTruthy();
  expect(view.queryByText("scout")).toBeNull();
  expect(view.queryByText(/Running/)).toBeNull();
  expect(view.getByRole("img", { name: "Running" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Rename conversation" })).toBeNull();
  expect(view.queryByRole("button", { name: "New session" })).toBeNull();
  expect(view.getByRole("button", { name: "Split right" })).toBeTruthy();
  expect(view.getByRole("button", { name: "Split down" })).toBeTruthy();

  // Back goes one level up.
  fireEvent.click(view.getByRole("button", { name: "Back to the parent agent" }));
  expect(intents).toContainEqual({
    kind: "closeSubagent",
    path: ["Explore", "Explore.Deep"],
    revision: 0,
  });

  // Finishing the worker changes the shared status glyph without leaving its view.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "subagents",
        value: [{ id: "Explore.Deep", index: 0, agent: "scout", status: "completed" }],
      },
    });
  });
  expect(view.queryByRole("img", { name: "Running" })).toBeNull();
  expect(view.getByRole("img", { name: "Completed" })).toBeTruthy();
});

test("a subagent header ignores its subagent's streamed tokens", () => {
  // A running subagent is open and its reply streams in.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...SNAPSHOT,
      subagents: [{ id: "Explore", index: 0, agent: "scout", status: "running" }],
      subagentView: {
        path: ["Explore"],
        available: true,
        entries: [],
        activeTools: [],
        senders: {},
      },
    },
  });
  let commits = 0;
  render(
    <Profiler id="header" onRender={() => commits++}>
      <Header store={store} />
    </Profiler>,
  );
  commits = 0;

  // Tokens change the transcript, not anything the header shows.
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
  });
  expect(commits).toBe(0);
});

test("a subagent header renders for its own status, not for other workers", () => {
  // Explore is open next to another worker; every message is copied as the VS Code bridge does.
  const store = new HostStore();
  const deliver = (message: ConversationMessage) => store.handleMessage(structuredClone(message));
  const explore = {
    id: "Explore",
    index: 0,
    agent: "scout",
    status: "running" as const,
    contextWindow: 100000,
    contextTokens: 10000,
  };
  const other = { id: "Other", index: 1, agent: "task", status: "running" as const };
  deliver({
    kind: "snapshot",
    state: {
      ...SNAPSHOT,
      subagents: [explore, other],
      subagentView: {
        path: ["Explore"],
        available: true,
        entries: [],
        activeTools: [],
        senders: {},
      },
    },
  });
  let commits = 0;
  const view = render(
    <Profiler id="header" onRender={() => commits++}>
      <Header store={store} />
    </Profiler>,
  );
  commits = 0;

  // Progress of the other worker arrives as fresh copies of the whole registry, one frame each.
  for (const lastIntent of ["one", "two", "three", "four", "five"]) {
    act(() =>
      deliver({
        kind: "delta",
        delta: { kind: "subagents", value: [explore, { ...other, lastIntent }] },
      }),
    );
  }
  expect(commits).toBe(0);

  // Explore's own completion still reaches the header.
  act(() =>
    deliver({
      kind: "delta",
      delta: { kind: "subagents", value: [{ ...explore, status: "completed" }, other] },
    }),
  );
  expect(view.getByRole("img", { name: "Completed" })).toBeTruthy();
});

test("switching conversation closes the session picker", () => {
  // The picker is open on the main session.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: SNAPSHOT });
  const rendered = render(<Header store={store} />);
  fireEvent.click(rendered.getByRole("button", { name: "Switch session" }));
  expect(rendered.getByRole("listbox", { name: "Sessions" })).toBeTruthy();

  // A different main session closes it.
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: { ...SNAPSHOT, sessionState: settledSession({ sessionId: "other" }) },
    }),
  );
  expect(rendered.queryByRole("listbox", { name: "Sessions" })).toBeNull();
});

test("split buttons always act on this conversation and only a pane of a split tab offers close", () => {
  // A conversation shown on its own has the split buttons and no close.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: SNAPSHOT });
  const alone = render(<Header store={store} />);
  fireEvent.click(alone.getByRole("button", { name: "Split right" }));
  fireEvent.click(alone.getByRole("button", { name: "Split down" }));
  expect(alone.queryByRole("button", { name: "Close pane" })).toBeNull();
  alone.unmount();

  // Inside a split tab the pane can close itself.
  const scope = { root: createRef<HTMLDivElement>(), focused: true, canClose: true };
  const inSplit = render(
    <PaneScopeContext value={scope}>
      <Header store={store} />
    </PaneScopeContext>,
  );
  fireEvent.click(inSplit.getByRole("button", { name: "Close pane" }));
  expect(intents.filter((intent) => intent.kind === "runHostCommand")).toEqual([
    { kind: "runHostCommand", command: "splitRight" },
    { kind: "runHostCommand", command: "splitDown" },
    { kind: "runHostCommand", command: "closePane" },
  ]);
});
