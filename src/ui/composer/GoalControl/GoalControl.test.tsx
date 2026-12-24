// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, jest, test, vi } from "bun:test";
import type { Goal } from "../../../protocol/goal";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { GoalControl } from "./GoalControl";

// The buttons inside an empty budget field, by their labels.
const BUDGET = ["Decrease budget", "Increase budget"];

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
 * @returns the rendered control, the intents it sent, how often it asked to close, `show` to
 *   report another goal or a lost connection, and `refuse` to fail one budget change
 */
function renderGoal(goal: Goal | undefined, isSettled = false, hasLoop = false) {
  const intents: ConversationIntent[] = [];
  const onClose = jest.fn();
  const store = new HostStore((intent) => intents.push(intent));
  const control = (shown: Goal | undefined, disabled = false) => (
    <GoalControl
      goal={shown}
      isSettled={isSettled}
      hasLoop={hasLoop}
      disabled={disabled}
      store={store}
      isOpen
      onToggle={() => {}}
      onClose={onClose}
    />
  );
  const view = render(control(goal));

  return {
    view,
    intents,
    onClose,
    show: (next: Goal, disabled?: boolean) => view.rerender(control(next, disabled)),
    refuse: async (index: number) => {
      const intent = intents[index]!;
      if (!("requestId" in intent)) {
        throw new Error("expected a budget change");
      }
      const { requestId } = intent;
      await act(async () => store.handleMessage({ kind: "requestFailed", requestId }));
    },
  };
}

/**
 * Builds the message that changes the budget of the test goal.
 *
 * @param tokenBudget the budget, absent for no limit
 * @returns the intent the field sends
 */
function budgetIntent(tokenBudget?: number): ConversationIntent {
  return {
    kind: "goal",
    op: "budget",
    requestId: expect.any(String),
    goalId: "g",
    ...(tokenBudget === undefined ? {} : { tokenBudget }),
  };
}

test.each<[string, Partial<Goal>, boolean, boolean, string, string[]]>([
  ["runs", {}, false, false, "Running", ["Pause", "Drop", ...BUDGET]],
  ["waits", {}, true, false, "Waiting", ["Continue", "Pause", "Drop", ...BUDGET]],
  ["is held by a loop", {}, true, true, "On hold", ["Pause", "Drop", ...BUDGET]],
  ["is paused", { status: "paused" }, true, false, "Paused", ["Resume", "Drop"]],
  [
    "spent its budget",
    { status: "budget-limited", tokenBudget: 40_000 },
    true,
    false,
    "Budget reached",
    ["Pause", "Drop", "Decrease budget", "Clear budget", "Increase budget"],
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
    expect(
      [...dialog.querySelectorAll("button")].map(
        (button) => button.getAttribute("aria-label") ?? button.textContent,
      ),
    ).toEqual(actions);

    // The keyboard starts on the first action, never in the budget field.
    expect(document.activeElement?.textContent).toBe(actions[0]!);
  },
);

test("Drop and Continue each act on one click", () => {
  // A waiting goal offers both actions.
  const { view, intents, onClose } = renderGoal(GOAL, true);

  // Each click sends its action and closes the popover.
  fireEvent.click(view.getByRole("button", { name: "Drop" }));
  fireEvent.click(view.getByRole("button", { name: "Continue" }));
  expect(intents).toEqual([
    { kind: "goal", op: "drop" },
    { kind: "goal", op: "continue" },
  ]);
  expect(onClose).toHaveBeenCalledTimes(2);
});

test.each<[string, ConversationIntent[], string]>([
  ["200000", [budgetIntent(200_000)], "200000"],
  ["1e6", [budgetIntent(1_000_000)], "1000000"],
  ["", [budgetIntent()], ""],
  ["100000", [], "100000"],
  ["-", [], "100000"],
  ["0", [], "100000"],
  ["1.5", [], "100000"],
])("a typed budget of %p sends %p once it is entered", (typed, sent, shown) => {
  // Type over the budget the goal already has.
  const { view, intents, onClose } = renderGoal({ ...GOAL, tokenBudget: 100_000 });
  const input = view.getByRole("textbox", { name: "Token budget" }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: typed } });
  expect(intents).toEqual([]);

  // Enter sends a changed budget and leaves the popover open; text that is no budget goes away.
  fireEvent.submit(input.closest("form")!);
  expect(intents).toEqual(sent);
  expect(input.value).toBe(shown);
  expect(onClose).not.toHaveBeenCalled();

  // Leaving the field and closing the popover do not send it again.
  fireEvent.blur(input);
  fireEvent.pointerDown(document.body);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(intents).toHaveLength(sent.length);
});

/**
 * Renders a goal with a budget of 100K tokens and ways to change it.
 *
 * @returns the rendered control, its field, `enter` to type a budget and press Enter, and
 *   `report` to let omp report a budget
 */
function renderBudget() {
  const rendered = renderGoal({ ...GOAL, tokenBudget: 100_000 });
  const input = rendered.view.getByRole("textbox", { name: "Token budget" }) as HTMLInputElement;

  return {
    ...rendered,
    input,
    enter: (value: string) => {
      fireEvent.change(input, { target: { value } });
      fireEvent.submit(input.closest("form")!);
    },
    report: (tokenBudget: number, disabled?: boolean) =>
      rendered.show({ ...GOAL, tokenBudget }, disabled),
  };
}

test("a budget omp confirms late is sent once", () => {
  // Enter sends it, and leaving the field before omp's answer must not repeat it.
  const { input, intents, enter, report } = renderBudget();
  enter("200000");
  fireEvent.blur(input);
  report(100_000);
  fireEvent.blur(input);
  expect(input.value).toBe("200000");
  expect(intents).toEqual([budgetIntent(200_000)]);

  // Neither does omp's answer, nor closing the popover after it.
  report(200_000);
  fireEvent.pointerDown(document.body);
  expect(intents).toHaveLength(1);
});

test("going back to the old budget before omp confirms the new one is a change", () => {
  const { intents, enter } = renderBudget();
  enter("200000");
  enter("100000");
  expect(intents).toEqual([budgetIntent(200_000), budgetIntent(100_000)]);
});

test("a budget lost with the connection can be entered again", () => {
  // The connection ends before omp gets the budget, so the field shows omp's own again.
  const { view, input, intents, enter, report } = renderBudget();
  enter("200000");
  report(100_000, true);
  expect(input.value).toBe("100000");

  // Nothing changes the budget meanwhile.
  expect(input.readOnly).toBe(true);
  for (const name of ["Decrease budget", "Clear budget", "Increase budget"]) {
    fireEvent.click(view.getByRole("button", { name }));
  }
  expect(input.value).toBe("100000");

  // Back online, the same number is sent again.
  report(100_000);
  enter("200000");
  expect(intents).toEqual([budgetIntent(200_000), budgetIntent(200_000)]);
});

test("a budget omp refuses goes back to the one the goal has", async () => {
  // omp refuses the change while it stays connected and reports nothing.
  const { input, intents, enter, refuse } = renderBudget();
  enter("200000");
  expect(input.value).toBe("200000");
  await refuse(0);
  expect(input.value).toBe("100000");

  // A refusal that comes late touches neither a newer change nor text that is being typed.
  enter("300000");
  enter("400000");
  await refuse(1);
  expect(input.value).toBe("400000");
  fireEvent.change(input, { target: { value: "5" } });
  await refuse(2);
  expect(input.value).toBe("5");
  expect(intents).toEqual([budgetIntent(200_000), budgetIntent(300_000), budgetIntent(400_000)]);
});

test("the field follows omp, but never over a change of the user", () => {
  // Untouched, it shows a budget set elsewhere.
  const { input, intents, report } = renderBudget();
  report(300_000);
  expect(input.value).toBe("300000");

  // A change that is being typed stays.
  fireEvent.change(input, { target: { value: "45" } });
  report(400_000);
  expect(input.value).toBe("45");
  expect(intents).toEqual([]);
});

test("Escape on a button of the field also drops the change", () => {
  // Type a number, then move to the clear button inside the field.
  const { view, input, intents, onClose } = renderBudget();
  input.focus();
  fireEvent.change(input, { target: { value: "200000" } });
  const clear = view.getByRole("button", { name: "Clear budget" });
  act(() => clear.focus());
  expect(intents).toEqual([]);

  // Escape closes the popover without sending the number.
  fireEvent.keyDown(clear, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(intents).toEqual([]);
});

test("a step from text that is no budget starts at the lowest one", () => {
  const { view } = renderGoal({ ...GOAL, tokensUsed: 0 });
  const input = view.getByRole("textbox", { name: "Token budget" }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "1.5" } });
  fireEvent.click(view.getByRole("button", { name: "Increase budget" }));
  expect(input.value).toBe("10000");
});

test("a typed budget is sent on a click outside, but not on Escape", () => {
  // A click outside closes the popover before the field loses the focus.
  const closed = renderGoal(GOAL);
  const type = ({ view }: typeof closed) => {
    const input = view.getByRole("textbox", { name: "Token budget" });
    input.focus();
    fireEvent.change(input, { target: { value: "200000" } });

    return input;
  };
  type(closed);
  fireEvent.pointerDown(document.body);
  expect(closed.onClose).toHaveBeenCalledTimes(1);
  expect(closed.intents).toEqual([budgetIntent(200_000)]);
  closed.view.unmount();

  // Escape drops the text, also when the field loses the focus afterwards.
  const escaped = renderGoal(GOAL);
  const input = type(escaped);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(escaped.onClose).toHaveBeenCalledTimes(1);
  fireEvent.blur(input);
  escaped.view.unmount();
  expect(escaped.intents).toEqual([]);
});

test("plus and minus send one budget after the last click, never one already used", () => {
  vi.useFakeTimers();
  try {
    // A goal without a budget has nothing to lower or clear.
    const { view, intents } = renderGoal(GOAL);
    const input = view.getByRole("textbox", { name: "Token budget" }) as HTMLInputElement;
    const minus = view.getByRole("button", { name: "Decrease budget" });
    const plus = view.getByRole("button", { name: "Increase budget" });
    fireEvent.click(minus);
    expect(input.value).toBe("");

    // The first step up lands above the 40K tokens used, and minus stops there.
    fireEvent.click(plus);
    expect(input.value).toBe("50000");
    fireEvent.click(minus);
    expect(input.value).toBe("50000");
    fireEvent.click(plus);
    fireEvent.click(plus);
    fireEvent.click(minus);
    expect(intents).toEqual([]);

    // omp gets only the last number.
    act(() => void vi.advanceTimersByTime(1000));
    expect(intents).toEqual([budgetIntent(60_000)]);
  } finally {
    vi.useRealTimers();
  }
});

test.each(["typed", "stepped"])("a %s budget is forgotten when another goal comes", (way) => {
  vi.useFakeTimers();
  try {
    // A change waits in the field of the first goal.
    const { view, intents, show } = renderGoal(GOAL);
    const field = () => view.getByRole("textbox", { name: "Token budget" }) as HTMLInputElement;
    field().focus();
    if (way === "typed") {
      fireEvent.change(field(), { target: { value: "2" } });
    } else {
      fireEvent.click(view.getByRole("button", { name: "Increase budget" }));
    }

    // The next goal shows its own budget, and neither time nor closing sends the old change.
    show({ ...GOAL, id: "next", tokenBudget: 300_000 });
    expect(field().value).toBe("300000");
    act(() => void vi.advanceTimersByTime(1000));
    fireEvent.pointerDown(document.body);
    expect(intents).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("a budget that still waits reaches omp before the next action", () => {
  // The focus moves from plus to Pause, as with a real click.
  const { view, intents } = renderGoal(GOAL);
  const plus = view.getByRole("button", { name: "Increase budget" });
  const pause = view.getByRole("button", { name: "Pause" });
  plus.focus();
  fireEvent.click(plus);
  act(() => pause.focus());
  fireEvent.click(pause);

  // omp refuses to change the budget of a paused goal.
  expect(intents).toEqual([budgetIntent(50_000), { kind: "goal", op: "pause" }]);
});

test("the clear button removes the budget at once", () => {
  // Clearing keeps the focus in the popover, although the button goes away.
  const { view, intents } = renderGoal({ ...GOAL, tokenBudget: 100_000 });
  const clear = view.getByRole("button", { name: "Clear budget" });
  clear.focus();
  fireEvent.click(clear);
  expect(intents).toEqual([budgetIntent()]);
  expect(view.queryByRole("button", { name: "Clear budget" })).toBeNull();
  expect(document.activeElement).toBe(view.getByRole("textbox", { name: "Token budget" }));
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
