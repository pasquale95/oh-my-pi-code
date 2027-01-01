// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, within } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { AssistantMessage } from "../../../protocol/omp";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { TranscriptStore } from "../../../session/transcript-store";
import { HostStore } from "../../state/store";
import { Transcript } from "./Transcript";

test("the star card shows once due even when tips are off, never mid-read, until dismissed", () => {
  // Record what the card reports to the host.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ entries: [] }) });
  const transcript = (starCardDueAt: number | null, showTips = true) => (
    <Transcript
      store={store}
      density="comfortable"
      collapseThinking
      showTips={showTips}
      starCardDueAt={starCardDueAt}
    />
  );
  const past = Date.now() - 1;

  // Before the due time the tips show, and becoming due while open does not replace them mid-read.
  const early = render(transcript(Date.now() + 60_000));
  expect(early.queryByRole("button", { name: "Star on GitHub" })).toBeNull();
  expect(early.getByLabelText("Next tip")).toBeTruthy();
  early.rerender(transcript(past));
  expect(early.queryByRole("button", { name: "Star on GitHub" })).toBeNull();
  expect(early.getByLabelText("Next tip")).toBeTruthy();
  early.unmount();

  // With tips off, the star card still shows once due and falls back to key hints once dismissed.
  const quiet = render(transcript(past, false));
  expect(quiet.getByRole("button", { name: "Star on GitHub" })).toBeTruthy();
  expect(quiet.queryByLabelText("Next tip")).toBeNull();
  quiet.rerender(transcript(null, false));
  expect(quiet.queryByRole("button", { name: "Star on GitHub" })).toBeNull();
  expect(quiet.getByText("files")).toBeTruthy();
  quiet.unmount();

  // Opening the page, asking for later and closing the card send distinct intents.
  const due = render(transcript(past));
  expect(due.getByText("Enjoying Oh My Pi Code?")).toBeTruthy();
  const starButton = due.getByRole("button", { name: "Star on GitHub" });
  expect(due.queryByLabelText("Next tip")).toBeNull();
  fireEvent.click(starButton);
  fireEvent.click(due.getByRole("button", { name: "Maybe later" }));
  fireEvent.click(due.getByLabelText("Close"));
  expect(intents).toEqual([
    { kind: "openStarPage" },
    { kind: "snoozeStarCard" },
    { kind: "dismissStarCard" },
  ]);

  // A later due time brings the tips back.
  due.rerender(transcript(Date.now() + 60_000));
  expect(due.queryByRole("button", { name: "Star on GitHub" })).toBeNull();
  expect(due.getByLabelText("Next tip")).toBeTruthy();
  due.unmount();

  // So does the host's dismissal.
  const closed = render(transcript(past));
  expect(closed.getByRole("button", { name: "Star on GitHub" })).toBeTruthy();
  closed.rerender(transcript(null));
  expect(closed.queryByRole("button", { name: "Star on GitHub" })).toBeNull();
  expect(closed.getByLabelText("Next tip")).toBeTruthy();
});

test("advisor batches stay on the timeline and do not group across a reply", () => {
  // Rehydrate advisor notes separated by an assistant reply.
  const transcript = new TranscriptStore();
  transcript.rehydrate([
    { role: "user", content: "Review this", timestamp: 1 },
    {
      role: "custom",
      customType: "advisor",
      display: true,
      timestamp: 2,
      content: "Check cancellation.",
      details: {
        notes: [
          {
            note: "Check **cancellation**.\n\nReturn an error.",
            severity: "concern",
            advisor: "Safety",
          },
        ],
      },
    },
    {
      role: "custom",
      customType: "advisor",
      display: true,
      timestamp: 3,
      content: "Reuse the helper.",
      details: { notes: [{ note: "Reuse the helper.", severity: "nit" }] },
    },
    { role: "assistant", content: [{ type: "text", text: "I will check." }], timestamp: 4 },
    {
      role: "custom",
      customType: "advisor",
      display: true,
      timestamp: 5,
      content: "Missing answer.",
      details: { notes: [{ note: "Missing answer.", severity: "blocker" }] },
    },
  ]);
  const snapshot = readySnapshot({ entries: transcript.entries });
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  // Verify adjacent notes group while notes after the reply remain separate.
  const events = view.container.querySelectorAll<HTMLDetailsElement>(".omp-advisor");
  expect(events).toHaveLength(2);
  expect(events[0]?.querySelector("summary")?.textContent).toContain("2 notes");
  expect(events[0]?.querySelector("strong")?.textContent).toBe("cancellation");
  expect(events[0]?.textContent).toContain("Safety");
  expect(events[1]?.open).toBe(true);
  expect(events[1]?.querySelector("summary .codicon-stop-circle")).not.toBeNull();
  // Close the second group and replace the snapshot.
  events[1]!.open = false;
  act(() => {
    store.handleMessage({ kind: "snapshot", state: { ...snapshot } });
  });
  // Verify the disclosure state survives the replacement.
  expect(view.container.querySelectorAll<HTMLDetailsElement>(".omp-advisor")[1]?.open).toBe(false);
});

test("dividers sit between the turns and name each loop and goal change", () => {
  // A loop that repeats once with a count and once without, then pauses.
  const transcript = new TranscriptStore();
  const say = (role: "user" | "assistant", text: string, timestamp: number) =>
    transcript.apply({
      type: "message_end",
      message: { role, content: [{ type: "text", text }], timestamp },
    } as never);
  say("user", "Say hi", 1);
  say("assistant", "Hi", 2);
  transcript.appendModeMark({
    customType: "loop",
    details: { change: "repeated", run: 1, total: 3 },
  });
  say("user", "Say hi", 3);
  say("assistant", "Hi", 4);
  transcript.appendModeMark({ customType: "loop", details: { change: "repeated", run: 2 } });
  say("user", "Say hi", 5);
  transcript.appendModeMark({ customType: "loop", details: { change: "paused" } });
  transcript.appendModeMark({ customType: "goal", details: { change: "paused" } });
  transcript.appendModeMark({ customType: "goal", details: { change: "budgetReached" } });

  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({ entries: transcript.entries }),
  });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);

  // The dividers and prompts read in the order they happened.
  const rows = view.container.querySelectorAll('[role="separator"], [data-role="user"]');
  expect([...rows].map((row) => row.getAttribute("aria-label") ?? "prompt")).toEqual([
    "prompt",
    "Loop repetition 1 of 3",
    "prompt",
    "Loop repetition 2",
    "prompt",
    "Loop paused, needs a prompt",
    "Goal paused",
    "Goal budget reached",
  ]);
});

test("summary cards sit on the timeline between the messages around them", () => {
  // Rehydrate a compaction, a handoff and a branch summary, each between ordinary messages.
  const transcript = new TranscriptStore();
  transcript.rehydrate([
    { role: "user", content: "before", timestamp: 1 },
    { role: "assistant", content: [{ type: "text", text: "answer" }], timestamp: 2 },
    { role: "compactionSummary", summary: "Compacted **notes**", tokensBefore: 10, timestamp: 3 },
    { role: "user", content: "middle", timestamp: 4 },
    { role: "compactionSummary", summary: "Handoff doc", method: "handoff", timestamp: 5 },
    { role: "user", content: "after", timestamp: 6 },
    { role: "branchSummary", summary: "why this path", timestamp: 7 },
    { role: "user", content: "last", timestamp: 8 },
  ]);
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ entries: transcript.entries }) });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);

  // Verify every card renders in order beside the prompts, with its own title.
  const rows = Array.from(view.container.querySelectorAll(".omp-message-row"), (row) =>
    row.getAttribute("data-role") === "compaction"
      ? `card:${row.querySelector("summary")?.textContent}`
      : row.getAttribute("data-role"),
  );
  expect(rows).toEqual([
    "user",
    "assistant",
    "card:Context compacted",
    "user",
    "card:Handoff",
    "user",
    "card:Branch summarized",
    "user",
  ]);

  // Verify the branch summary starts closed like the other summaries.
  const cards = view.container.querySelectorAll<HTMLDetailsElement>(
    '.omp-message-row[data-role="compaction"] details',
  );
  expect(cards[2]?.open).toBe(false);
});
// Todo history must retain each result's statuses rather than mirror the latest session state.
test("Todo calls retain their own checklist snapshots, including standalone results", () => {
  // Rehydrate completed todo calls with distinct checklist states.
  const transcript = new TranscriptStore();
  transcript.rehydrate([
    {
      role: "assistant",
      content: [
        { type: "toolCall", id: "todo-first", name: "todo", arguments: { op: "init" } },
        { type: "toolCall", id: "todo-second", name: "todo", arguments: { op: "done" } },
      ],
      timestamp: 1,
    },
    {
      role: "toolResult",
      toolCallId: "todo-first",
      toolName: "todo",
      content: [{ type: "text", text: "Plan initialized" }],
      details: {
        phases: [
          {
            name: "Build",
            tasks: [
              { content: "Inspect source", status: "in_progress" },
              { content: "Implement change", status: "pending" },
            ],
          },
        ],
      },
      isError: false,
      timestamp: 2,
    },
    {
      role: "toolResult",
      toolCallId: "todo-second",
      toolName: "todo",
      content: [{ type: "text", text: "Progress updated" }],
      details: {
        phases: [
          {
            name: "Build",
            tasks: [
              { content: "Inspect source", status: "completed" },
              { content: "Implement change", status: "in_progress" },
            ],
          },
        ],
      },
      isError: false,
      timestamp: 3,
    },
    {
      role: "toolResult",
      toolCallId: "todo-standalone",
      toolName: "todo",
      content: [],
      details: {
        phases: [
          {
            name: "Build",
            tasks: [
              { content: "Inspect source", status: "completed" },
              { content: "Implement change", status: "abandoned" },
            ],
          },
        ],
      },
      isError: false,
      timestamp: 4,
    },
  ]);
  const snapshot: HostSnapshot = {
    connectionState: "ready",
    isActiveTabAttachable: false,
    entries: transcript.entries,
    branchableEntryIds: [],
    activeTools: [],
    subagents: [],
    btwTopics: [],
    pendingApprovals: [],
    // Render the stored transcript.
    pendingGenericRequests: [],
    availableCommands: [],
    activeModeToggles: [],
    unavailableModeToggles: [],
    // Verify each result retains its own status snapshot.
    isStreaming: false,
    pendingQueue: [],
    conversationRevision: 0,
  };
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  const first = within(view.container.querySelector('[data-tool-call-id="todo-first"]')!);
  const second = within(view.container.querySelector('[data-tool-call-id="todo-second"]')!);
  const standalone = within(view.container.querySelector('[data-tool-call-id="todo-standalone"]')!);
  expect(first.getByLabelText("In progress: Inspect source")).toBeTruthy();
  expect(first.getByLabelText("Pending: Implement change")).toBeTruthy();
  expect(second.getByLabelText("Completed: Inspect source")).toBeTruthy();
  expect(second.getByLabelText("In progress: Implement change")).toBeTruthy();
  expect(standalone.getByLabelText("Abandoned: Implement change")).toBeTruthy();
  expect(first.queryByLabelText("Completed: Inspect source")).toBeNull();
  expect(view.container.querySelector("omp-tool-view")).toBeNull();
});
// Two simultaneous bash calls must not share a prompt; ambiguous requests stay separate.
test("places matched approvals on their tool and keeps unmatched requests answerable", () => {
  // Rehydrate two tool calls with matched and unmatched approvals.
  const transcript = new TranscriptStore();
  transcript.rehydrate([
    {
      role: "assistant",
      content: [
        { type: "toolCall", id: "first", name: "bash", arguments: { command: "printf first" } },
        { type: "toolCall", id: "second", name: "bash", arguments: { command: "printf second" } },
      ],
      timestamp: 1,
    },
  ]);
  const snapshot = readySnapshot({
    entries: transcript.entries,
    pendingApprovals: [
      {
        requestId: "matched",
        toolCallId: "second",
        title: "Allow tool: bash\nReason: explicit policy\nCommand: printf second",
        options: ["Approve", "Deny"],
      },
      {
        requestId: "ambiguous",
        title: "Allow tool: bash\nCommand: printf ambiguous",
        options: ["Approve", "Deny"],
      },
      {
        requestId: "missing",
        toolCallId: "not-visible",
        title: "Allow tool: bash\nCommand: printf missing",
        options: ["Approve", "Deny"],
      },
    ],
  });
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const { container, getByText, getAllByRole } = render(
    <Transcript store={store} density="comfortable" collapseThinking />,
  );
  const matchedApproval = getAllByRole("alertdialog").find(
    (dialog) => within(dialog).queryByText("printf second"),
    // Render the tool calls and approval dialogs.
  )!;
  expect(matchedApproval.closest("[data-tool-call-id]")?.getAttribute("data-tool-call-id")).toBe(
    "second",
  );
  expect(container.querySelector('[data-tool-call-id="first"] [role="alertdialog"]')).toBeNull();
  expect(getByText("printf ambiguous").closest("[data-tool-call-id]")).toBeNull();
  expect(getByText("printf missing").closest("[data-tool-call-id]")).toBeNull();
  expect(getAllByRole("button", { name: "Deny" })).toHaveLength(3);
  // Verify only the correlated approval is attached to its tool.
});

// Missing results from an older turn must never pulse when another turn starts.
test("distinguishes interrupted history, live tools, and failed results without hiding questions", () => {
  // Keep one unfinished historical call beside the current turn's live operations.
  const transcript = new TranscriptStore();
  transcript.rehydrate([
    { role: "user", content: "First turn", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "old", name: "bash", arguments: {} }],
      timestamp: 2,
    },
    { role: "user", content: "Second turn", timestamp: 3 },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "Inspect the file." },
        { type: "toolCall", id: "live", name: "read", arguments: { path: "sample.ts" } },
        { type: "toolCall", id: "question", name: "ask", arguments: {} },
      ],
      timestamp: 4,
    },
  ]);
  const snapshot = readySnapshot({
    entries: transcript.entries,
    isStreaming: true,
    activeTools: [
      { toolCallId: "live", name: "read", args: { path: "sample.ts" } },
      { toolCallId: "question", name: "ask", args: {} },
    ],
  });
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);

  // Running and interrupted states remain available without relying on color.
  expect(view.getByRole("img", { name: "bash: Interrupted" })).toBeTruthy();
  expect(view.getByRole("img", { name: "read: Running" })).toBeTruthy();
  expect(view.getByText("Questions")).toBeTruthy();
  expect(view.getByRole("img", { name: "ask: Waiting for answers" })).toBeTruthy();

  // A terminal error replaces the live state rather than leaving a running dot behind.
  transcript.rehydrate([
    ...transcript.entries.flatMap((entry) => (entry.type === "message" ? [entry.message] : [])),
    {
      role: "toolResult",
      toolCallId: "live",
      toolName: "read",
      content: [{ type: "text", text: "File unavailable" }],
      isError: true,
      timestamp: 5,
    },
  ]);
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesReplaced", entries: transcript.entries, branchableEntryIds: [] },
    });
    store.handleMessage({ kind: "delta", delta: { kind: "activeTools", value: [] } });
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: false } });
  });
  expect(view.getByRole("img", { name: "read: Failed" })).toBeTruthy();
  expect(view.queryByRole("img", { name: "read: Running" })).toBeNull();
  expect(view.getByRole("img", { name: "ask: Interrupted" })).toBeTruthy();
});

// Deferred tool rendering can grow content before a programmatic scroll event arrives.
test("keeps following delayed content without pulling a reader away from history", () => {
  // Supply browser scroll geometry, which the component-test DOM does not calculate.
  const snapshot = readySnapshot({
    isStreaming: true,
    streamingMessage: {
      role: "assistant",
      content: [{ type: "text", text: "Starting" }],
    } as HostSnapshot["streamingMessage"],
  });
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  const scroll = view.container.querySelector<HTMLDivElement>(".omp-transcript")!;
  let height = 500;
  Object.defineProperties(scroll, {
    clientHeight: { value: 100 },
    scrollHeight: { get: () => height },
  });
  scroll.scrollTop = 400;
  height = 600;
  fireEvent.scroll(scroll);

  // A delayed downward scroll must not turn off following merely because content grew.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "streamingMessage", value: { ...snapshot.streamingMessage! } },
    });
  });
  expect(scroll.scrollTop).toBe(600);

  // An actual upward scroll opts out until the reader returns to the bottom.
  scroll.scrollTop = 200;
  fireEvent.scroll(scroll);
  height = 800;
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "streamingMessage", value: { ...snapshot.streamingMessage! } },
    });
  });
  expect(scroll.scrollTop).toBe(200);
});

test("keeps the live worker row when a streamed Task launch enters history", () => {
  // Model the same tool-call message before and after message_end assigns an entry id.
  const transcript = new TranscriptStore();
  transcript.rehydrate([
    { role: "user", content: "Inspect contracts", timestamp: 1 },
    {
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: "task-live",
          name: "task",
          arguments: {
            tasks: [{ name: "ContractScout", agent: "scout", task: "Read contract types" }],
          },
        },
      ],
      timestamp: 2,
    },
  ]);
  const entry = transcript.entries[1];
  if (entry?.type !== "message") {
    throw new Error("Expected an assistant entry");
  }
  const snapshot = readySnapshot({
    entries: transcript.entries.slice(0, 1),
    streamingMessage: entry.message,
    isStreaming: true,
    subagents: [
      {
        id: "worker",
        index: 0,
        agent: "scout",
        status: "running",
        parentToolCallId: "task-live",
      },
    ],
  });
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  const row = view.container.querySelector<HTMLElement>(".omp-subagent")!;

  // Finalization must not replace the live card and reset its glyph clock.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [entry] },
    });
    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: undefined } });
  });
  expect(view.container.querySelector(".omp-subagent")).toBe(row);
  expect(view.getByRole("img", { name: "Running" })).toBeTruthy();

  // Clicking the worker asks the host to open its transcript.
  act(() => {
    row.click();
  });
  expect(intents).toContainEqual({ kind: "openSubagent", id: "worker", path: [], revision: 0 });
});

test("shows the open subagent's transcript with sender labels instead of the main one", () => {
  // A subagent view replaces the main entries; its assignment came from the main agent.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      entries: [
        {
          type: "message",
          id: "main-1",
          parentId: null,
          timestamp: new Date(1).toISOString(),
          message: { role: "user", content: "Main conversation prompt", timestamp: 1 },
        },
      ],
      subagents: [{ id: "Explore", index: 0, agent: "scout", status: "completed" }],
      subagentView: {
        path: ["Explore"],
        available: true,
        entries: [
          {
            type: "message",
            id: "sub-1",
            parentId: null,
            timestamp: new Date(2).toISOString(),
            message: { role: "user", content: "Map the ports layer", timestamp: 2 },
          },
        ],
        activeTools: [],
        senders: { "sub-1": "Main agent" },
      },
    }),
  });

  // Only the subagent's conversation is rendered, labelled with who wrote it.
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  expect(view.queryByText("Main conversation prompt")).toBeNull();
  expect(view.getByText("Map the ports layer")).toBeTruthy();
  expect(view.getByText(/Main agent/)).toBeTruthy();
});

test("keeps manually closed thinking closed when a streaming tool call arrives", () => {
  // Arrange a live response whose reasoning disclosure starts expanded.
  const streamingMessage: AssistantMessage = {
    role: "assistant",
    content: [{ type: "thinking", thinking: "Inspect the source." }],
    model: "test-model",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } },
    stopReason: "toolUse",
    timestamp: 1,
  };
  const snapshot = readySnapshot({
    connectionState: "streaming",
    streamingMessage,
    isStreaming: true,
  });
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking={false} />);
  const thinking = view.container.querySelector<HTMLDetailsElement>(".omp-thinking")!;
  thinking.open = false;

  // Act when the first tool call extends the same streamed response.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "streamingMessage",
        value: {
          ...streamingMessage,
          content: [
            ...streamingMessage.content,
            { type: "toolCall", id: "read-live", name: "read", arguments: { path: "src/a.ts" } },
          ],
        },
      },
    });
  });

  // Assert that extending the message did not remount its disclosure.
  expect(view.container.querySelector<HTMLDetailsElement>(".omp-thinking")?.open).toBe(false);
});

describe("earlier-history control placement", () => {
  /**
   * Renders a compacted session whose earlier history is shown, and lists the timeline
   * in document order with the control as `node`.
   *
   * @param earlierHistory the control state the host published
   * @returns the rendered order of the control, messages and compaction card
   */
  function timeline(earlierHistory: { expanded: boolean; beforeEntryId?: string }) {
    const transcript = new TranscriptStore();
    const message = (entryId: string, body: object) => ({ entryId, message: body });
    const earlier = [
      message("u1", { role: "user", content: "old question", timestamp: 1 }),
      message("a1", { role: "assistant", content: [{ type: "text", text: "old" }], timestamp: 2 }),
    ];
    transcript.rehydrate([
      // A collapsed transcript does not carry the earlier messages at all.
      ...(earlierHistory.expanded ? earlier : []),
      message("u2", { role: "user", content: "kept question", timestamp: 3 }),
      message("a2", { role: "assistant", content: [{ type: "text", text: "kept" }], timestamp: 4 }),
      message("c", { role: "compactionSummary", summary: "Summary", timestamp: 5 }),
      message("u3", { role: "user", content: "new question", timestamp: 6 }),
    ]);
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: readySnapshot({
        entries: transcript.entries,
        earlierHistory: { count: 2, ...earlierHistory },
      }),
    });
    const view = render(<Transcript store={store} density="comfortable" collapseThinking />);

    return Array.from(
      view.container.querySelectorAll(".omp-earlier-history, .omp-message-row"),
      (row) =>
        row.classList.contains("omp-earlier-history") ? "node" : row.getAttribute("data-role"),
    );
  }

  test("a hidden history keeps its control at the top", () => {
    expect(timeline({ expanded: false, beforeEntryId: "u2" })).toEqual([
      "node",
      "user",
      "assistant",
      "compaction",
      "user",
    ]);
  });

  test("shown history puts the control where the split was, before the first kept prompt", () => {
    expect(timeline({ expanded: true, beforeEntryId: "u2" })).toEqual([
      "user",
      "assistant",
      "node",
      "user",
      "assistant",
      "compaction",
      "user",
    ]);
  });

  test("shown history puts the control inside the turn when the split is a timeline row", () => {
    expect(timeline({ expanded: true, beforeEntryId: "a2" })).toEqual([
      "user",
      "assistant",
      "user",
      "node",
      "assistant",
      "compaction",
      "user",
    ]);
  });

  test("the control can sit before the last turn", () => {
    expect(timeline({ expanded: true, beforeEntryId: "u3" })).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "compaction",
      "node",
      "user",
    ]);
  });

  test("a split the transcript does not show falls back to the top", () => {
    expect(timeline({ expanded: true, beforeEntryId: "missing" })[0]).toBe("node");
  });
});
