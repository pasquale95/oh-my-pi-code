// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { MessageEntry } from "../../../protocol/omp";
import { HostStore } from "../../state/store";
import { ActivityRow } from "./ActivityRow";

/**
 * Builds a history message sent some seconds ago.
 *
 * @param role who wrote it
 * @param secondsAgo its age in seconds
 * @param stopReason why a reply ended
 * @returns the history entry
 */
function message(role: "user" | "assistant", secondsAgo: number, stopReason?: string) {
  const timestamp = Date.now() - secondsAgo * 1000;

  return {
    type: "message",
    id: `${role}-${secondsAgo}`,
    parentId: null,
    timestamp: new Date(timestamp).toISOString(),
    message: { role, content: [], timestamp, stopReason },
  } as unknown as MessageEntry;
}

/**
 * Renders the row for a running turn.
 *
 * @param entries the conversation's messages
 * @returns the store and a reader of the shown running time
 */
function running(entries: MessageEntry[]) {
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ isStreaming: true, entries }) });
  const view = render(<ActivityRow store={store} />);

  return {
    store,
    view,
    time: () => view.container.querySelector(".omp-activity-time")?.textContent,
  };
}

test("the time counts from the prompt through every tool call and steer, not from the run before", () => {
  // A running turn with a tool call and a steer, after an earlier run.
  const { store, time } = running([
    message("user", 900),
    message("assistant", 800, "stop"),
    message("user", 125),
    message("assistant", 100, "toolUse"),
    message("user", 50),
  ]);

  // The time counts from this turn's prompt.
  expect(time()).toMatch(/^2m[5-7]s$/);

  // The end of the turn removes the whole row.
  act(() => store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: false } }));

  // No time is left.
  expect(time()).toBeUndefined();
});

test("the time ignores an earlier prompt that never got a reply", () => {
  // A prompt was given up an hour ago, and a new one is running with a steer after its first call.
  const { time } = running([
    message("user", 3600),
    message("user", 125),
    message("assistant", 100, "toolUse"),
    message("user", 50),
    message("user", 40),
  ]);

  // The time counts from the new prompt.
  expect(time()).toMatch(/^2m[5-7]s$/);
});

test("a turn whose prompt has not arrived shows no time of the run before", () => {
  // A running turn whose own prompt is still missing.
  const { view, time } = running([message("user", 900), message("assistant", 800, "stop")]);

  // The row says it is working, without a time.
  expect(view.getByRole("status").textContent).toBe("Working");
  expect(time()).toBeUndefined();
});

test("names the advisor review pause the host reports", () => {
  // A working turn with no pause.
  const { store, view } = running([]);

  // It starts as plain work.
  expect(view.getByRole("status").textContent).toBe("Working");

  // The host reports an advisor review.
  act(() =>
    store.handleMessage({ kind: "delta", delta: { kind: "advisorWait", value: ["security"] } }),
  );

  // The row names the advisor.
  expect(view.getByRole("status").textContent).toBe("Waiting for review by security");

  // The review ends.
  act(() =>
    store.handleMessage({ kind: "delta", delta: { kind: "advisorWait", value: undefined } }),
  );

  // The row returns to work.
  expect(view.getByRole("status").textContent).toBe("Working");
});
