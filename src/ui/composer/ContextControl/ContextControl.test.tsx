// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Profiler, useState } from "react";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type {
  CompactionBoundaries,
  ContextCategoryBreakdown,
  ContextCategoryUsage,
} from "../../../protocol/omp";
import type { ConversationIntent, ConversationMessage } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { ContextControl } from "./ContextControl";

const SNAPSHOT = readySnapshot({
  sessionState: settledSession({
    contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
  }),
});

/**
 * Builds omp's reply for a window that these categories fill.
 *
 * @param contextWindow the size of the window in tokens
 * @param categories the categories, whose tokens add up to the used ones
 * @returns the breakdown
 */
function breakdownOf(
  contextWindow: number,
  categories: ContextCategoryUsage[],
): ContextCategoryBreakdown {
  const usedTokens = categories.reduce((sum, category) => sum + category.tokens, 0);

  return {
    contextWindow,
    usedTokens,
    autoCompactBufferTokens: 0,
    freeTokens: contextWindow - usedTokens,
    categories,
  };
}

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
        breakdown: breakdownOf(200000, [
          { id: "system-prompt", label: "System Prompt", tokens: 50000 },
        ]),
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
      breakdown: breakdownOf(200000, [
        { id: "system-prompt", label: "System Prompt", tokens: 9900 },
        { id: "skills", label: "Skills", tokens: 0 },
        { id: "tool-output", label: "Tool Output", tokens: 40000 },
        { id: "future" as never, label: "Future Category", tokens: 100 },
      ]),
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

  // New usage past the threshold asks again. The reply fails: the reported usage leaves no room.
  deliver(180000);
  expect(breakdownRequests()).toHaveLength(2);
  await act(async () =>
    store.handleMessage({
      kind: "requestFailed",
      requestId: breakdownRequests()[1]!.requestId,
    }),
  );
  expect(view.getByText("Couldn’t load the breakdown.")).toBeTruthy();
  expect(view.getByText("Past auto-compaction at 85%")).toBeTruthy();
  expect(rows()).toEqual(["Auto-compact buffer20K10.0%", "Free space00.0%"]);
});

test("the popover's figures and rows come from the same reply, also after a model switch", async () => {
  // The popover is open on a session at 25% of its window.
  const store = new HostStore();
  const intents: ConversationIntent[] = [];
  store.sendIntent = (intent) => intents.push(intent);
  const breakdownRequests = () =>
    intents.filter((intent) => intent.kind === "requestContextBreakdown");
  const deliver = (contextWindow: number) =>
    act(() =>
      store.handleMessage({
        kind: "snapshot",
        state: readySnapshot({
          sessionState: settledSession({
            contextUsage: { tokens: 50000, contextWindow, percent: 5000000 / contextWindow },
          }),
        }),
      }),
    );
  const answerLast = (contextWindow: number, tokens: number) =>
    act(async () =>
      store.handleMessage({
        kind: "contextBreakdown",
        requestId: breakdownRequests().at(-1)!.requestId,
        breakdown: breakdownOf(contextWindow, [
          { id: "tool-output", label: "Tool Output", tokens },
        ]),
      }),
    );
  deliver(200000);
  const view = render(<Harness store={store} />);
  fireEvent.click(view.getByRole("button"));
  const rows = () => [...view.container.querySelectorAll("li")].map((row) => row.textContent);

  // During a turn omp has counted more than the last reported state says.
  await answerLast(200000, 80000);
  expect(view.getByText("of 200K tokens · 40%")).toBeTruthy();
  expect(view.getByText("120K free")).toBeTruthy();
  expect(rows()).toEqual(["Tool output80K40.0%", "Free space120K60.0%"]);

  // A model with a smaller window and the same count: the old rows go away until the reply.
  deliver(100000);
  expect(breakdownRequests()).toHaveLength(2);
  expect(view.getByText("of 100K tokens · 50%")).toBeTruthy();
  expect(rows()).toEqual(["Free space50K50.0%"]);
  await answerLast(100000, 60000);
  expect(view.getByText("of 100K tokens · 60%")).toBeTruthy();
  expect(rows()).toEqual(["Tool output60K60.0%", "Free space40K40.0%"]);

  // A model with the same window and count asks again too.
  deliver(100000);
  expect(breakdownRequests()).toHaveLength(3);
});

test("the room left before compaction is a whole number of tokens", async () => {
  // The threshold of this window falls between two tokens, at 111,411.2.
  const store = new HostStore();
  store.sendIntent = () => {};
  const deliver = (tokens: number) =>
    act(async () =>
      store.handleMessage({
        kind: "snapshot",
        state: readySnapshot({
          sessionState: settledSession({
            contextUsage: { tokens, contextWindow: 131072, percent: (tokens / 131072) * 100 },
            compactionBoundaries: { thresholdPercent: 85, speculationPercent: null },
          }),
        }),
      }),
    );
  await deliver(111000);
  const view = render(<Harness store={store} />);
  fireEvent.click(view.getByRole("button"));
  expect(view.getByText("411 left before auto-compaction at 85%")).toBeTruthy();

  // Less than one token is no room.
  await deliver(111411);
  expect(view.getByText("Past auto-compaction at 85%")).toBeTruthy();
  expect(view.getByText("Free space").closest("li")!.textContent).toBe("Free space00.0%");
});

test("pointing at the bar picks out the free space, and nothing after the pointer leaves", () => {
  // A bar in one color: the categories have not arrived.
  const store = new HostStore();
  store.sendIntent = () => {};
  act(() => store.handleMessage({ kind: "snapshot", state: SNAPSHOT }));
  const view = render(<Harness store={store} />);
  fireEvent.click(view.getByRole("button"));
  const part = (name: string) => view.container.querySelector(`.omp-context-${name}`)!;
  const pointed = () => view.container.querySelector('li[data-pointed="true"]')?.textContent;

  // The free part of the bar picks out its row, and the used part has none to pick out.
  fireEvent.pointerEnter(part("bar-free"));
  expect(pointed()).toBe("Free space150K75.0%");
  fireEvent.pointerEnter(part("bar-used"));
  expect(pointed()).toBeUndefined();

  // Leaving the bar or the list, such as for the headline, clears the highlight.
  fireEvent.pointerEnter(part("bar-free"));
  fireEvent.pointerLeave(part("bar"));
  expect(pointed()).toBeUndefined();
  fireEvent.pointerEnter(view.getByText("Free space").closest("li")!);
  expect(pointed()).toBe("Free space150K75.0%");
  fireEvent.pointerLeave(part("legend"));
  expect(pointed()).toBeUndefined();
});
