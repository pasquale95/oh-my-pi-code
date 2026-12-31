// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, within } from "@testing-library/react";
import { expect, test } from "bun:test";
import { useState } from "react";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { SubagentSnapshot } from "../../../protocol/host-state";
import type {
  ConversationIntent,
  WebviewDisplaySettings,
} from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { TaskCard } from "../../transcript/TaskCard/TaskCard";
import { SubagentsControl } from "./SubagentsControl";

type SortOrder = WebviewDisplaySettings["subagentSortOrder"];

function worker(id: string, overrides: Partial<SubagentSnapshot> = {}): SubagentSnapshot {
  return { id, index: 0, agent: "task", status: "running", ...overrides };
}

function ControlHarness({
  store,
  sortOrder,
  count,
}: {
  store: HostStore;
  sortOrder: SortOrder;
  count: number;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <SubagentsControl
      store={store}
      sortOrder={sortOrder}
      count={count}
      isOpen={isOpen}
      onToggle={() => setIsOpen((open) => !open)}
      onClose={() => setIsOpen(false)}
    />
  );
}

function storeWith(subagents: SubagentSnapshot[], intents: ConversationIntent[] = []) {
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({ subagents, conversationRevision: 12 }),
  });
  return store;
}

function rowIds(dialog: HTMLElement): (string | undefined)[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>("[data-subagent-id]")).map(
    (row) => row.dataset.subagentId,
  );
}

test("keeps keyboard focus on the same worker when launch sorting moves rows", () => {
  const workers = [
    worker("Alpha", { index: 0, launchRank: 0 }),
    worker("Beta", { index: 1, launchRank: 1 }),
    worker("Gamma", { index: 2, launchRank: 2 }),
  ];
  const store = storeWith(workers);
  const view = render(<ControlHarness store={store} sortOrder="default" count={3} />);
  const trigger = view.getByRole("button", { name: "3 active subagents" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = view.getByRole("dialog", { name: "Subagents" });
  const beta = dialog.querySelector<HTMLButtonElement>('[data-subagent-id="Beta"]')!;
  act(() => beta.focus());
  expect(document.activeElement).toBe(beta);

  view.rerender(<ControlHarness store={store} sortOrder="newestFirst" count={3} />);
  expect(rowIds(dialog)).toEqual(["Gamma", "Beta", "Alpha"]);
  expect(document.activeElement).toBe(beta);

  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(view.queryByRole("dialog", { name: "Subagents" })).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test("clicking a reordered row opens that worker's transcript", () => {
  const workers = [
    worker("Alpha", { index: 0, launchRank: 0 }),
    worker("Beta", { index: 1, launchRank: 1 }),
    worker("Gamma", { index: 2, launchRank: 2 }),
  ];
  const intents: ConversationIntent[] = [];
  const store = storeWith(workers, intents);
  const view = render(<ControlHarness store={store} sortOrder="newestFirst" count={3} />);
  const trigger = view.getByRole("button", { name: "3 active subagents" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = view.getByRole("dialog", { name: "Subagents" });
  expect(rowIds(dialog)).toEqual(["Gamma", "Beta", "Alpha"]);
  const name = dialog.querySelector<HTMLElement>('[data-subagent-id="Alpha"] .omp-subagent-name')!;
  fireEvent.click(name);

  expect(intents).toEqual([{ kind: "openSubagent", id: "Alpha", path: [], revision: 12 }]);
  expect(view.queryByRole("dialog", { name: "Subagents" })).toBeNull();
});

test("Active and All filtering and inline Task card order stay independent of sorting", () => {
  const workers = [
    worker("Zebra", { index: 0, launchRank: 0 }),
    worker("Alpha", { index: 1, launchRank: 1, status: "completed" }),
    worker("Middle", { index: 2, launchRank: 2 }),
  ];
  const store = storeWith(workers);
  const inline = render(
    <TaskCard
      args={{ tasks: [{ name: "Zebra" }, { name: "Alpha" }, { name: "Middle" }] }}
      status="Running"
      subagents={workers}
    />,
  );
  const view = render(<ControlHarness store={store} sortOrder="default" count={2} />);
  const trigger = view.getByRole("button", { name: "2 active subagents" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = view.getByRole("dialog", { name: "Subagents" });
  expect(rowIds(dialog)).toEqual(["Zebra", "Middle"]);

  fireEvent.click(within(dialog).getByRole("radio", { name: "All" }));
  expect(rowIds(dialog)).toEqual(["Zebra", "Alpha", "Middle"]);
  view.rerender(<ControlHarness store={store} sortOrder="newestFirst" count={2} />);
  expect(rowIds(dialog)).toEqual(["Middle", "Alpha", "Zebra"]);
  fireEvent.click(within(dialog).getByRole("radio", { name: "Active (2)" }));
  expect(rowIds(dialog)).toEqual(["Middle", "Zebra"]);

  const inlineRows = Array.from(
    inline.container.querySelectorAll<HTMLElement>(".omp-task-snapshot [data-subagent-id]"),
  );
  expect(inlineRows.map((row) => row.dataset.subagentId)).toEqual(["Zebra", "Alpha", "Middle"]);
  expect(store.getSnapshot()?.subagents.map(({ id }) => id)).toEqual(["Zebra", "Alpha", "Middle"]);
});

test.each([
  ["missing", undefined],
  ["invalid", "invalid"],
] as const)("injected %s sort setting falls back to registry order", (_kind, sortOrder) => {
  const workers = [
    worker("Zebra", { index: 0, launchRank: 1 }),
    worker("Alpha", { index: 1, launchRank: 0 }),
  ];
  const view = render(
    <ControlHarness store={storeWith(workers)} sortOrder={sortOrder as SortOrder} count={2} />,
  );
  const trigger = view.getByRole("button", { name: "2 active subagents" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = view.getByRole("dialog", { name: "Subagents" });

  expect(rowIds(dialog)).toEqual(["Zebra", "Alpha"]);
});
