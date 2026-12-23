// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, jest, test } from "bun:test";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import type { Loop } from "../hooks/use-loop-limit";
import { LoopControl } from "./LoopControl";

/**
 * Renders the control for one loop state.
 *
 * @param loop the loop omp reports
 * @param isOpen whether the popover shows
 * @returns the rendered control, the intents it sent and how often it asked to close
 */
function renderLoop(loop: Loop, isOpen = false) {
  const intents: ConversationIntent[] = [];
  const onClose = jest.fn();
  const store = new HostStore((intent) => intents.push(intent));
  const view = render(
    <LoopControl loop={loop} store={store} isOpen={isOpen} onToggle={() => {}} onClose={onClose} />,
  );

  return { view, intents, onClose };
}

const COUNT = { kind: "iterations", initial: 10, remaining: 3 } as const;

test.each<[Loop, string, string]>([
  [
    { state: "waiting", limit: COUNT },
    "needs prompt",
    "Loop on: your next prompt repeats after each turn",
  ],
  [
    { state: "paused", limit: COUNT },
    "needs prompt",
    "Loop paused: your next prompt becomes the loop prompt",
  ],
  [{ state: "running", limit: COUNT }, "3/10", "Loop running. Repetitions left: 3 of 10"],
  [{ state: "running" }, "∞", "Loop running. Limit: No limit"],
])("the button for %o reads %p", (loop, text, label) => {
  const { view } = renderLoop(loop);

  expect(view.getByRole("button", { name: label }).textContent).toBe(text);
});

test("a time limit counts down to zero without news from omp", () => {
  jest.useFakeTimers({ now: 0 });
  try {
    // An hour and five minutes are left.
    const limit = { kind: "duration", durationMs: 3_900_000, deadlineMs: 3_900_000 } as const;
    const { view } = renderLoop({ state: "running", limit }, true);
    const button = view.getByRole("button", { name: /^Loop running/ });
    const texts = [button.textContent];

    // The button follows the clock through minutes and seconds, and stays at zero once late.
    for (const step of [3_150_000, 30_000, 675_000, 60_000]) {
      act(() => {
        jest.advanceTimersByTime(step);
      });
      texts.push(button.textContent);
    }
    expect(texts).toEqual(["1h5m", "12m30s", "12m", "45s", "0s"]);

    // The popover keeps the original duration next to it.
    expect(view.getByRole("dialog").textContent).toContain("Time left0s of 1h5m");
  } finally {
    jest.useRealTimers();
  }
});

test("the popover keeps a paused loop's limit and condition, and its button ends the loop", () => {
  const { view, intents, onClose } = renderLoop(
    { state: "paused", limit: COUNT, condition: { command: "bun test", until: true } },
    true,
  );

  // The budget moved here because the button says what the next prompt does.
  const text = view.getByRole("dialog", { name: "Loop" }).textContent;
  expect(text).toContain("Repetitions left3 of 10");
  expect(text).toContain("Until this succeedsbun test");
  expect(text).toContain("Your next prompt runs once, then repeats with what is left.");
  expect(text).toContain("Continuing the stopped turn does not restart the loop.");

  // Ending uses the command that never turns a loop on, and closes so a second click cannot follow.
  fireEvent.click(view.getByRole("button", { name: "End loop" }));
  expect(intents).toEqual([{ kind: "prompt", text: "/loop off" }]);
  expect(onClose).toHaveBeenCalledTimes(1);
});
