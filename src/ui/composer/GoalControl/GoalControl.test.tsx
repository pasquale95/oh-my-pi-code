// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, jest, test } from "bun:test";
import type { Goal } from "../../../protocol/goal";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { GoalControl } from "./GoalControl";

const GOAL: Goal = {
  id: "g",
  objective: "All tests pass",
  status: "active",
  tokensUsed: 40_000,
  timeUsedSeconds: 65,
  createdAt: 1,
  updatedAt: 1,
};

/**
 * Renders the control with its popover open.
 *
 * @param goal the goal omp reports, absent without one
 * @param isSettled whether omp has no turn left to run
 * @param hasLoop whether a loop is on
 * @returns the rendered control, the intents it sent and how often it asked to close
 */
function renderGoal(goal: Goal | undefined, isSettled = false, hasLoop = false) {
  const intents: ConversationIntent[] = [];
  const onClose = jest.fn();
  const store = new HostStore((intent) => intents.push(intent));
  const view = render(
    <GoalControl
      goal={goal}
      isSettled={isSettled}
      hasLoop={hasLoop}
      disabled={false}
      store={store}
      isOpen
      onToggle={() => {}}
      onClose={onClose}
    />,
  );

  return { view, intents, onClose };
}

test.each<[string, Partial<Goal>, boolean, boolean, string, string[]]>([
  ["runs", {}, false, false, "Running", ["Pause", "Drop", "Set budget"]],
  ["waits", {}, true, false, "Waiting", ["Continue", "Pause", "Drop", "Set budget"]],
  ["is held by a loop", {}, true, true, "On hold", ["Pause", "Drop", "Set budget"]],
  ["is paused", { status: "paused" }, true, false, "Paused", ["Resume", "Drop"]],
  [
    "spent its budget",
    { status: "budget-limited", tokenBudget: 40_000 },
    true,
    false,
    "Budget reached",
    ["Pause", "Drop", "Set budget"],
  ],
])(
  "a goal that %s offers only what omp accepts",
  (_name, change, isSettled, hasLoop, name, actions) => {
    // Render the goal in one state.
    const { view } = renderGoal({ ...GOAL, ...change }, isSettled, hasLoop);

    // The button and the popover name the same state.
    expect(view.getByRole("button", { name: new RegExp(`^Goal: ${name}\\.`) })).toBeTruthy();
    const dialog = view.getByRole("dialog", { name: "Goal" });
    expect(dialog.textContent).toContain(name);
    expect(dialog.textContent).toContain("All tests pass");
    expect(dialog.textContent).toContain("1m5s");
    expect([...dialog.querySelectorAll("button")].map((button) => button.textContent)).toEqual(
      actions,
    );

    // The keyboard starts on the first action, never in the budget field.
    expect(document.activeElement?.textContent).toBe(actions[0]!);
  },
);

test("Continue acts at once, while Drop asks first", () => {
  // A waiting goal offers both actions.
  const { view, intents, onClose } = renderGoal(GOAL, true);

  // The first click on Drop only changes its text.
  fireEvent.click(view.getByRole("button", { name: "Drop" }));
  expect(intents).toEqual([]);

  // The second click on Drop and the first on Continue each send their action and close.
  fireEvent.click(view.getByRole("button", { name: "Click again to drop" }));
  fireEvent.click(view.getByRole("button", { name: "Continue" }));
  expect(intents).toEqual([
    { kind: "goal", op: "drop" },
    { kind: "goal", op: "continue" },
  ]);
  expect(onClose).toHaveBeenCalledTimes(2);
});

test.each([
  ["200000", "/goal budget 200000"],
  ["1e6", "/goal budget 1000000"],
  ["", "/goal budget off"],
])("a budget of %p sends %p", (typed, text) => {
  // Render a goal that already has a budget.
  const { view, intents } = renderGoal({ ...GOAL, tokenBudget: 100_000 });
  const input = view.getByRole("spinbutton", { name: "Token budget" });

  // Submit the typed budget.
  fireEvent.change(input, { target: { value: typed } });
  fireEvent.submit(input.closest("form")!);

  // omp gets a whole number, or `off` for an empty field.
  expect(intents).toEqual([{ kind: "prompt", text }]);
});

test("a new goal needs an objective, which never reads as a subcommand", () => {
  // Without a goal the popover asks for one, ready for typing.
  const { view, intents, onClose } = renderGoal(undefined);
  const start = view.getByRole("button", { name: "Start goal" }) as HTMLButtonElement;
  const input = view.getByRole("textbox", { name: "Objective" });
  expect(document.activeElement).toBe(input);

  // Blank text starts nothing, also from the keyboard.
  fireEvent.change(input, { target: { value: "  " } });
  expect(start.disabled).toBe(true);
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  expect(intents).toEqual([]);

  // omp would read "/goal show …" as its `show` subcommand, so the command says `set`.
  fireEvent.change(input, { target: { value: "show the logs in the UI " } });
  fireEvent.click(start);
  expect(intents).toMatchObject([{ kind: "prompt", text: "/goal set show the logs in the UI" }]);
  expect(onClose).toHaveBeenCalledTimes(1);
});
