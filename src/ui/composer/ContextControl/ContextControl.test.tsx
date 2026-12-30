// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Profiler, useState } from "react";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { CompactionBoundaries } from "../../../protocol/omp";
import type { ConversationIntent, ConversationMessage } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { ContextControl } from "./ContextControl";

const SNAPSHOT = readySnapshot({
  sessionState: settledSession({
    contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
  }),
});

/**
 * Renders the control with its own open state, as the dock does.
 *
 * @param store the store supplying the figures
 * @returns the control
 */
function Harness({ store }: { store: HostStore }) {
  const [isOpen, setOpen] = useState(false);

  return (
    <ContextControl
      store={store}
      isOpen={isOpen}
      onToggle={() => setOpen((open) => !open)}
      onClose={() => setOpen(false)}
    />
  );
}

test("the compaction marks are where omp reports them, and none without a report", () => {
  // The same usage, first with positions from omp and then without.
  const store = new HostStore();
  const deliver = (compactionBoundaries: CompactionBoundaries | null) =>
    act(() =>
      store.handleMessage({
        kind: "snapshot",
        state: {
          ...SNAPSHOT,
          sessionState: settledSession({
            compactionBoundaries,
            contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
          }),
        },
      }),
    );
  deliver({ thresholdPercent: 69, speculationPercent: 65.8 });
  const view = render(<Harness store={store} />);

  // Each icon says where it stands and what omp does there; the whole meter names the positions.
  const marks = [...view.container.querySelectorAll<HTMLElement>(".omp-context-mark")];
  const titles = marks.map((mark) => mark.title);
  expect(titles).toEqual([
    "Compaction summary starts at 66%\nPrepared in the background to save time later.",
    "Auto-compaction at 69%\nThe conversation is condensed to free up space.",
  ]);
  expect(view.getByRole("button").title).toBe(
    "50K of 200K tokens used\nCompaction summary starts at 66%\nAuto-compaction at 69%",
  );

  // omp prepares no summary for this model, so only the second mark stays.
  deliver({ thresholdPercent: 69, speculationPercent: null });
  expect(view.container.querySelectorAll(".omp-context-mark")).toHaveLength(1);

  // omp will not compact on its own.
  deliver(null);

  // The marks and their explanations are gone.
  expect(view.getByRole("button").title).toBe("50K of 200K tokens used");
  expect(view.container.querySelectorAll(".omp-context-mark")).toHaveLength(0);
});

test("the session totals follow the session opened behind the popover", async () => {
  // The popover shows what the first session cost.
  const store = new HostStore();
  const intents: ConversationIntent[] = [];
  store.sendIntent = (intent) => intents.push(intent);
  const statsRequests = () => intents.filter((intent) => intent.kind === "requestSessionStats");
  const answerLast = (cost: number) =>
    act(async () =>
      store.handleMessage({
        kind: "sessionStats",
        requestId: statsRequests().at(-1)!.requestId,
        stats: {
          userMessages: 1,
          assistantMessages: 1,
          toolCalls: 0,
          totalMessages: 2,
          tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 2 },
          cost,
        },
      }),
    );
  act(() => store.handleMessage({ kind: "snapshot", state: SNAPSHOT }));
  const view = render(<Harness store={store} />);
  fireEvent.click(view.getByRole("button"));
  await answerLast(1.23);
  expect(view.getByText("$1.2300")).toBeTruthy();

  // New state of the same session keeps the totals on screen and asks for nothing.
  const open = (sessionId: string) =>
    act(() =>
      store.handleMessage({
        kind: "snapshot",
        state: { ...SNAPSHOT, sessionState: { ...SNAPSHOT.sessionState!, sessionId } },
      }),
    );
  open(SNAPSHOT.sessionState!.sessionId);
  expect(view.getByText("$1.2300")).toBeTruthy();
  expect(statsRequests()).toHaveLength(1);

  // Another session opens: the old cost goes away and its own arrives.
  open("session-2");
  expect(view.queryByText("$1.2300")).toBeNull();
  expect(statsRequests()).toHaveLength(2);
  await answerLast(4.56);
  expect(view.getByText("$4.5600")).toBeTruthy();
});

test("an open subagent's context uses its own figures, and other workers do not render it", () => {
  // Explore is open next to another worker; every message is copied as the VS Code bridge does.
  const store = new HostStore();
  const deliver = (message: ConversationMessage) => store.handleMessage(structuredClone(message));
  const explore = {
    id: "Explore",
    index: 0,
    agent: "scout",
    status: "running" as const,
    contextWindow: 100000,
    contextTokens: 40000,
    compactionBoundaries: { thresholdPercent: 85, speculationPercent: null },
    tokens: 90000,
  };
  const other = { id: "Other", index: 1, agent: "task", status: "running" as const };
  const workers = (...value: (typeof explore | typeof other)[]) =>
    act(() => deliver({ kind: "delta", delta: { kind: "subagents", value } }));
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
    <Profiler id="context" onRender={() => commits++}>
      <Harness store={store} />
    </Profiler>,
  );
  commits = 0;

  // The meter and totals use only what the CLI supplied for Explore; a missing figure has no row.
  fireEvent.click(view.getByRole("button", { name: /^40% \/ 100K, 40K of 100K tokens used/ }));
  const dialog = view.getByRole("dialog", { name: "Context usage" });
  expect(dialog.textContent).toContain("90K");
  expect(dialog.textContent).not.toContain("Duration");
  commits = 0;

  // Progress of another worker does not render it; Explore's own figures do.
  for (const lastIntent of ["one", "two", "three"]) {
    workers(explore, { ...other, lastIntent } as typeof other);
  }
  expect(commits).toBe(0);
  workers({ ...explore, contextTokens: 60000 }, other);
  expect(view.getByRole("button", { name: /^60% \/ 100K, 60K of 100K tokens used/ })).toBeTruthy();
});

test("a conversation opened behind the popover does not keep the last one's categories", async () => {
  // The popover shows the main session's categories.
  const store = new HostStore();
  const intents: ConversationIntent[] = [];
  store.sendIntent = (intent) => intents.push(intent);
  const breakdownRequests = () =>
    intents.filter((intent) => intent.kind === "requestContextBreakdown");
  const answerLast = () =>
    act(async () =>
      store.handleMessage({
        kind: "contextBreakdown",
        requestId: breakdownRequests().at(-1)!.requestId,
        categories: [{ id: "system-prompt", label: "System Prompt", tokens: 50000 }],
      }),
    );
  act(() => store.handleMessage({ kind: "snapshot", state: SNAPSHOT }));
  const view = render(<Harness store={store} />);
  fireEvent.click(view.getByRole("button"));
  await answerLast();
  expect(view.getByText("System prompt")).toBeTruthy();

  // Another session with the same usage opens: its categories are requested anew.
  const other = {
    ...SNAPSHOT,
    sessionState: { ...SNAPSHOT.sessionState!, sessionId: "session-2" },
  };
  act(() => store.handleMessage({ kind: "snapshot", state: other }));
  expect(view.queryByText("System prompt")).toBeNull();
  expect(breakdownRequests()).toHaveLength(2);
  await answerLast();
  expect(view.getByText("System prompt")).toBeTruthy();

  // A subagent opens: only its own figures show, and omp is not asked for a breakdown.
  act(() =>
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...other,
        subagents: [
          {
            id: "Explore",
            index: 0,
            agent: "scout",
            status: "running",
            contextWindow: 100000,
            contextTokens: 40000,
          },
        ],
        subagentView: {
          path: ["Explore"],
          available: true,
          entries: [],
          activeTools: [],
          senders: {},
        },
      },
    }),
  );
  expect(view.getByText("60K free")).toBeTruthy();
  expect(view.queryByText("System prompt")).toBeNull();
  expect(breakdownRequests()).toHaveLength(2);
});

test("the popover breaks the window down by omp's categories and follows the usage", async () => {
  // A session at 25% of its window, which omp compacts at 85%.
  const store = new HostStore();
  const intents: ConversationIntent[] = [];
  store.sendIntent = (intent) => intents.push(intent);
  const deliver = (tokens: number) =>
    act(() =>
      store.handleMessage({
        kind: "snapshot",
        state: readySnapshot({
          sessionState: settledSession({
            contextUsage: { tokens, contextWindow: 200000, percent: tokens / 2000 },
            compactionBoundaries: { thresholdPercent: 85, speculationPercent: 74 },
          }),
        }),
      }),
    );
  const breakdownRequests = () =>
    intents.filter((intent) => intent.kind === "requestContextBreakdown");
  deliver(50000);
  const view = render(<Harness store={store} />);
  const rows = () => [...view.container.querySelectorAll("li")].map((row) => row.textContent);

  // The room and the free parts are known at once; nothing is asked before the popover opens.
  expect(breakdownRequests()).toHaveLength(0);
  fireEvent.click(view.getByRole("button"));
  expect(view.getByText("120K left before auto-compaction at 85%")).toBeTruthy();
  expect(rows()).toEqual(["Auto-compact buffer30K15.0%", "Free space120K60.0%"]);

  // omp's categories arrive. An empty one has no row, and an unknown one keeps omp's label.
  await act(async () =>
    store.handleMessage({
      kind: "contextBreakdown",
      requestId: breakdownRequests()[0]!.requestId,
      categories: [
        { id: "system-prompt", label: "System Prompt", tokens: 9900 },
        { id: "skills", label: "Skills", tokens: 0 },
        { id: "tool-output", label: "Tool Output", tokens: 40000 },
        { id: "future" as never, label: "Future Category", tokens: 100 },
      ],
    }),
  );
  expect(rows()).toEqual([
    "System prompt10K5.0%",
    "Tool output40K20.0%",
    "Future Category100<0.1%",
    "Auto-compact buffer30K15.0%",
    "Free space120K60.0%",
  ]);

  // Pointing at a row picks out its part of the bar.
  fireEvent.pointerEnter(view.getByText("Tool output").closest("li")!);
  const pointed = view.container.querySelectorAll('.omp-context-bar-part[data-pointed="true"]');
  expect([...pointed].map((part) => (part as HTMLElement).style.flexGrow)).toEqual(["40000"]);

  // New usage past the threshold asks again and leaves no room; a failed reply says so.
  deliver(180000);
  expect(view.getByText("Past auto-compaction at 85%")).toBeTruthy();
  expect(breakdownRequests()).toHaveLength(2);
  await act(async () =>
    store.handleMessage({
      kind: "requestFailed",
      requestId: breakdownRequests()[1]!.requestId,
    }),
  );
  expect(view.getByText("Couldn’t load the breakdown.")).toBeTruthy();
  expect(rows()).toEqual(["Auto-compact buffer20K10.0%", "Free space00.0%"]);
});
