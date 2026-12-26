// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Profiler, useState } from "react";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { ConversationMessage } from "../../../protocol/webview-messages";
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

test("the compaction marks show only while omp compacts on its own", () => {
  // The same usage, first with auto-compaction on and then off.
  const store = new HostStore();
  const deliver = (autoCompactionEnabled: boolean) =>
    act(() =>
      store.handleMessage({
        kind: "snapshot",
        state: {
          ...SNAPSHOT,
          sessionState: settledSession({
            autoCompactionEnabled,
            contextUsage: { tokens: 50000, contextWindow: 200000, percent: 25 },
          }),
        },
      }),
    );
  deliver(true);
  const view = render(<Harness store={store} />);

  // Each icon explains itself, and the tooltip of the whole meter names both positions.
  const marks = [...view.container.querySelectorAll<HTMLElement>(".omp-context-mark")];
  const titles = marks.map((mark) => mark.title);
  expect(titles).toEqual([
    "omp may prepare the compaction summary from about 74%",
    "omp compacts the context at about 85%",
  ]);
  expect(view.getByRole("button").title).toBe(["50K of 200K tokens used", ...titles].join("\n"));

  // Auto-compaction is turned off.
  deliver(false);

  // The marks and their explanations are gone.
  expect(view.getByRole("button").title).toBe("50K of 200K tokens used");
  expect(view.container.querySelectorAll(".omp-context-mark")).toHaveLength(0);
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
  fireEvent.click(view.getByRole("button", { name: "40% / 100K, 40K of 100K tokens used" }));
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
  expect(view.getByRole("button", { name: "60% / 100K, 60K of 100K tokens used" })).toBeTruthy();
});
