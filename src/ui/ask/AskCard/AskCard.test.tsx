// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, spyOn, test } from "bun:test";
import { Activity } from "react";
import { choiceField, pendingForm, readySnapshot } from "../../../../test/fixtures/host-state";
import { recordingStore } from "../../../../test/fixtures/webview";
import type { PendingForm } from "../../../protocol/host-state";
import { AskCard } from "./AskCard";

/**
 * Creates a store whose snapshot already carries the pending question batch.
 *
 * @param pendingAsk the question batch delivered in the initial snapshot
 * @returns the subscribed store and captured outward intents
 */
function createStore(pendingAsk: PendingForm | undefined) {
  // Keep subscription and request lifecycle behavior identical to production.
  return recordingStore({ pendingAsk });
}

const ask = pendingForm("request-1", [
  choiceField("Which storage?", ["SQLite", "Postgres"]),
  choiceField("Which features?", ["Search", "Export"], true),
]);

describe("ask card", () => {
  test("keeps drafts across tabs and collapse, sends no per-click intents, and keeps Submit enabled with unanswered questions", () => {
    // Render a pending question batch.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    // Select storage, leaving the feature question unanswered.
    fireEvent.click(screen.getByRole("radio", { name: /SQLite/ }));
    expect(screen.getByRole("tab", { name: "Question 1" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    // Submission stays available with the other question unanswered.
    expect(screen.getByRole("button", { name: "Submit answers" })).not.toBeDisabled();
    // Answer the feature question while preserving the storage choice.
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Search" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse questions" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand questions" }));
    fireEvent.click(screen.getByRole("tab", { name: "Question 1" }));
    expect((screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement).checked).toBe(true);
    expect(store.sentIntents).toEqual([]);
    // Submit the complete answer set.
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      {
        kind: "answerForm",
        requestId: "request-1",
        answers: [
          { kind: "choice", checked: [0] },
          { kind: "choice", checked: [0] },
        ],
      },
    ]);
    // Verify submission disables further interaction.
    expect(screen.getByRole("button", { name: "Submitting…" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.sentIntents).toHaveLength(1);
  });

  test("Other stays inline, requires nonblank text and combines with multi choices", () => {
    // Render a pending question batch.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    // Select custom answers in both question groups.
    fireEvent.click(screen.getByText("Other"));
    const other = screen.getByRole("radio", { name: "Other" });
    const customInput = screen.getByRole("textbox", { name: "Other answer" });
    expect(customInput.closest(".omp-ask-option")?.contains(other)).toBe(true);
    expect(screen.getByRole("radio", { name: /SQLite/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Other answer" }), {
      target: { value: "  " },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Search" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Other" }));
    fireEvent.click(screen.getByRole("textbox", { name: "Other answer" }));
    expect(screen.getByRole("checkbox", { name: "Other" })).toHaveProperty("checked", true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " Sync " } });
    // Complete the required custom answer and submit.
    fireEvent.click(screen.getByRole("tab", { name: "Question 1" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " Files " } });
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      {
        kind: "answerForm",
        requestId: "request-1",
        answers: [
          { kind: "choice", checked: [], other: "Files" },
          { kind: "choice", checked: [0], other: "Sync" },
        ],
      },
    ]);
  });

  test("close and Escape cancel once, and a new request resets drafts", () => {
    // Render a pending question batch.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    // Cancel once, then replace the request.
    fireEvent.click(screen.getByRole("radio", { name: /SQLite/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel questions" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.sentIntents).toEqual([
      { kind: "answerForm", requestId: "request-1", cancelled: true },
    ]);
    act(() =>
      store.handleMessage({
        // Verify the new request starts with fresh drafts and can be cancelled.
        kind: "delta",
        delta: { kind: "pendingAsk", value: { ...ask, requestId: "request-2" } },
      }),
    );
    expect((screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.sentIntents[1]).toEqual({
      kind: "answerForm",
      requestId: "request-2",
      cancelled: true,
    });
  });

  test("arrow keys move between the checkboxes of a multiple-choice question without toggling", () => {
    // Open the multiple-choice question and focus its first checkbox.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const search = screen.getByRole("checkbox", { name: "Search" }) as HTMLInputElement;
    const exportBox = screen.getByRole("checkbox", { name: "Export" }) as HTMLInputElement;
    const other = screen.getByRole("checkbox", { name: "Other" }) as HTMLInputElement;
    act(() => search.focus());

    // Down and up move focus, wrapping at both ends, and change no answers.
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.activeElement).toBe(exportBox);
    fireEvent.keyDown(exportBox, { key: "ArrowDown" });
    expect(document.activeElement).toBe(other);
    fireEvent.keyDown(other, { key: "ArrowDown" });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(document.activeElement).toBe(other);
    expect([search.checked, exportBox.checked, other.checked]).toEqual([false, false, false]);
  });

  test("in a single-question form, Enter picks the focused option and does not send", () => {
    // The first option has focus but is not selected, so a native Enter would do nothing.
    const store = createStore({ ...ask, fields: [ask.fields[0]!] });
    render(<AskCard store={store} />);
    const sqlite = screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement;
    expect(document.activeElement).toBe(sqlite);
    expect(sqlite.checked).toBe(false);

    // Enter only sets the answer; sending takes Submit or Ctrl or Cmd+Enter.
    fireEvent.keyDown(sqlite, { key: "Enter" });
    expect(sqlite.checked).toBe(true);
    expect(store.sentIntents).toEqual([]);
  });

  test("in a single-question form, Enter on Other only opens its field", () => {
    // Other is a single-choice option too, but its Enter must leave the user typing.
    const store = createStore({ ...ask, fields: [ask.fields[0]!] });
    render(<AskCard store={store} />);
    const other = screen.getByRole("radio", { name: "Other" });
    act(() => other.focus());
    fireEvent.keyDown(other, { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Other answer" }));
    expect(store.sentIntents).toEqual([]);
  });

  test("in a batch, Enter picks a single-choice option and moves on, and Ctrl or Cmd+Enter then sends", () => {
    // Enter on a single-choice option picks it, moves to the next question and focuses its first option.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    const sqlite = screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement;
    act(() => sqlite.focus());
    fireEvent.keyDown(sqlite, { key: "Enter" });
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "Search" }));
    expect(store.sentIntents).toEqual([]);

    // Enter on a checkbox ticks it and stays, and never sends.
    const search = screen.getByRole("checkbox", { name: "Search" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect((search as HTMLInputElement).checked).toBe(true);
    expect(store.sentIntents).toEqual([]);

    // Ctrl or Cmd+Enter sends the form.
    fireEvent.keyDown(search, { key: "Enter", metaKey: true });
    expect(store.sentIntents).toHaveLength(1);
  });

  test("in a batch, Enter on the last question stays there", () => {
    // There is no next question in order, so Enter only sets the answer.
    const store = createStore({ ...ask, fields: [ask.fields[1]!, ask.fields[0]!] });
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const sqlite = screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement;
    act(() => sqlite.focus());
    fireEvent.keyDown(sqlite, { key: "Enter" });
    expect(sqlite.checked).toBe(true);
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(store.sentIntents).toEqual([]);
  });

  test("in a batch, a mouse click on a single-choice option keeps the pick and moves on without sending", async () => {
    // A pointer click on the label text selects SQLite and moves to the unanswered question.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByText("SQLite"), { detail: 1 });
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(store.sentIntents).toEqual([]);

    // The pick stayed on the storage question.
    fireEvent.click(screen.getByRole("tab", { name: "Question 1" }));
    expect((screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement).checked).toBe(true);
  });

  test("in a batch, Left and Right move between questions and keep the answers", () => {
    // Right moves to the next question, Left comes back, and neither changes an answer.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    const sqlite = screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement;
    act(() => sqlite.focus());
    fireEvent.keyDown(sqlite, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "Search" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "Question 1" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect((screen.getByRole("radio", { name: /SQLite/ }) as HTMLInputElement).checked).toBe(false);
  });

  test("Enter on Other only opens its field and does not move on", () => {
    // Other is a single-choice option too, but its Enter must leave the user typing.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    const other = screen.getByRole("radio", { name: "Other" });
    act(() => other.focus());
    fireEvent.keyDown(other, { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Other answer" }));
    expect(screen.getByRole("tab", { name: "Question 1" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  test("Ctrl or Cmd+Enter sends the form from any control, even with questions unanswered", () => {
    // With one question unanswered, the shortcut still sends, as the Submit button does.
    const unanswered = createStore(ask);
    const { unmount } = render(<AskCard store={unanswered} />);
    const first = screen.getByRole("radio", { name: /SQLite/ });
    fireEvent.click(first);
    fireEvent.keyDown(first, { key: "Enter", metaKey: true });
    expect(unanswered.sentIntents).toEqual([
      {
        kind: "answerForm",
        requestId: "request-1",
        answers: [
          { kind: "choice", checked: [0] },
          { kind: "choice", checked: [] },
        ],
      },
    ]);
    unmount();

    const store = createStore(ask);
    render(<AskCard store={store} />);
    const sqlite = screen.getByRole("radio", { name: /SQLite/ });
    fireEvent.click(sqlite);

    // Answer the multiple-choice question; a composing Enter is left to the input method.
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const search = screen.getByRole("checkbox", { name: "Search" }) as HTMLInputElement;
    fireEvent.click(search);
    fireEvent.keyDown(search, { key: "Enter", metaKey: true, isComposing: true });
    expect(store.sentIntents).toEqual([]);

    // The next shortcut sends the whole batch, and does not tick or untick the checkbox it is on.
    fireEvent.keyDown(search, { key: "Enter", ctrlKey: true });
    expect(search.checked).toBe(true);
    expect(store.sentIntents).toEqual([
      {
        kind: "answerForm",
        requestId: "request-1",
        answers: [
          { kind: "choice", checked: [0] },
          { kind: "choice", checked: [0] },
        ],
      },
    ]);
  });

  test("Ctrl or Cmd+Enter on a focused question tab sends the form", () => {
    // The tabs sit outside the form, so the shortcut must still reach it from there.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    const tab = screen.getByRole("tab", { name: "Question 2" });
    act(() => tab.focus());
    fireEvent.keyDown(tab, { key: "Enter", ctrlKey: true });
    expect(store.sentIntents).toHaveLength(1);
    expect(store.sentIntents[0]).toMatchObject({ kind: "answerForm", requestId: "request-1" });
  });

  test("Enter ticks the focused checkbox of a multiple-choice question and opens Other's field", () => {
    // Open the multiple-choice question and focus its first checkbox.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const search = screen.getByRole("checkbox", { name: "Search" }) as HTMLInputElement;
    act(() => search.focus());

    // Enter ticks and unticks, and sends nothing.
    fireEvent.keyDown(search, { key: "Enter" });
    expect(search.checked).toBe(true);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(search.checked).toBe(false);
    expect(store.sentIntents).toEqual([]);

    // Enter on Other ticks it and moves focus into its text field.
    const other = screen.getByRole("checkbox", { name: "Other" });
    act(() => other.focus());
    fireEvent.keyDown(other, { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Other answer" }));
  });

  test("choosing Other focuses its field, and ArrowUp at the start returns to the option above", () => {
    // Render a single-choice question and choose Other.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    const field = screen.getByRole("textbox", { name: "Other answer" }) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);

    // ArrowUp inside the text moves the caret, so the field keeps focus.
    fireEvent.change(field, { target: { value: "abc" } });
    field.setSelectionRange(3, 3);
    fireEvent.keyDown(field, { key: "ArrowUp" });
    expect(document.activeElement).toBe(field);

    // At the very start it hands focus and the selection to the option above.
    field.setSelectionRange(0, 0);
    fireEvent.keyDown(field, { key: "ArrowUp" });
    const postgres = screen.getByRole("radio", { name: /Postgres/ }) as HTMLInputElement;
    expect(document.activeElement).toBe(postgres);
    expect(postgres.checked).toBe(true);
    expect(screen.queryByRole("textbox", { name: "Other answer" })).toBeNull();
  });

  test("switching tabs back to a question with Other chosen does not pull focus into its field", () => {
    // Choose Other on the first question, then leave and return to it.
    const store = createStore(ask);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const tab = screen.getByRole("tab", { name: "Question 1" });
    act(() => tab.focus());
    fireEvent.click(tab);
    expect(document.activeElement).toBe(tab);
  });

  test("takes focus on its first option when it appears, unless the user holds a draft", () => {
    // A question arriving with nothing typed focuses the first option.
    const store = createStore(undefined);
    render(<AskCard store={store} />);
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "pendingAsk", value: ask } }));
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /SQLite/ }));

    // With a draft in another field, focus stays there.
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "pendingAsk", value: undefined } }),
    );
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.value = "half-written";
    composer.focus();
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "pendingAsk", value: { ...ask, requestId: "request-2" } },
      }),
    );
    expect(document.activeElement).toBe(composer);
    composer.remove();
  });

  test("Escape that closes an IME candidate list does not cancel the questions", () => {
    // Render a pending question batch.
    const store = createStore(ask);
    render(<AskCard store={store} />);

    // Composing Escape keeps the batch open; the next Escape cancels it.
    fireEvent.keyDown(window, { key: "Escape", isComposing: true });
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.sentIntents).toEqual([
      { kind: "answerForm", requestId: "request-1", cancelled: true },
    ]);
  });

  test.each(["snapshot", "delta"] as const)(
    "counts down from receipt of a timed question in a %s while the tab is hidden",
    (kind) => {
      // The webview's clock has its own origin, unrelated to the host clock.
      const clock = spyOn(performance, "now").mockReturnValue(2_000);
      try {
        const store = createStore(undefined);
        const tab = (mode: "visible" | "hidden") => (
          <Activity mode={mode}>
            <AskCard store={store} />
          </Activity>
        );
        const { rerender } = render(tab("hidden"));
        const form = { ...ask, remainingMs: 10_000 };

        // Deliver the question while hidden, then show the tab three seconds later.
        act(() =>
          store.handleMessage(
            kind === "snapshot"
              ? { kind, state: { ...readySnapshot(), pendingAsk: form } }
              : { kind, delta: { kind: "pendingAsk", value: form } },
          ),
        );
        clock.mockReturnValue(5_000);
        rerender(tab("visible"));

        // The timer includes time spent hidden before the first display.
        expect(screen.queryByRole("timer")?.textContent).toBe("Auto-selecting in 7s…");

        // Return to the tab after expiry.
        rerender(tab("hidden"));
        clock.mockReturnValue(13_000);
        rerender(tab("visible"));

        // Only the CLI can close or answer the question.
        expect(screen.getByRole("timer")).toHaveTextContent("Auto-selecting in 0s…");
        expect(store.sentIntents).toEqual([]);
      } finally {
        clock.mockRestore();
      }
    },
  );

  test("mounts and removes requests delivered after the first snapshot", () => {
    // Absence must not change hook order or retain a completed request's form.
    // Deliver and then remove a pending request.
    const store = createStore(undefined);
    render(<AskCard store={store} />);
    expect(screen.queryByRole("tablist")).toBeNull();
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "pendingAsk", value: ask } }));
    expect(screen.getByText("Which storage?")).toBeTruthy();
    act(() =>
      store.handleMessage({ kind: "delta", delta: { kind: "pendingAsk", value: undefined } }),
    );
    // Verify the completed request is unmounted.
    expect(screen.queryByText("Which storage?")).toBeNull();
  });
});
