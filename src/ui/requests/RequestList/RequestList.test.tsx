// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { recordingStore } from "../../../../test/fixtures/webview";
import type { PendingGenericRequest } from "../../../protocol/host-state";
import { RequestList } from "./RequestList";

/**
 * Creates a store whose snapshot already carries the pending requests.
 *
 * @param requests the requests included in the initial snapshot
 * @returns the subscribed store and captured answer intents
 */
function createStore(requests: readonly PendingGenericRequest[]) {
  // Exercise real snapshot delivery rather than imitating a subscription.
  return recordingStore({ pendingGenericRequests: requests });
}

describe("RequestList — select", () => {
  const request: PendingGenericRequest = {
    method: "select",
    requestId: "req-1",
    title: "Pick one",
    options: ["A", "B"],
  };

  test("renders nothing when there are no pending requests", () => {
    // Render an empty request list.
    const store = createStore([]);
    render(<RequestList store={store} />);

    // Verify no request dialog is shown.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("clicking an option sends the literal option string as value", () => {
    // Render a selectable request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Choose the second option.
    fireEvent.click(screen.getByText("B"));

    // Verify the literal option is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", value: "B" },
    ]);
  });

  test("Cancel sends cancelled:true", () => {
    // Render a selectable request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Cancel the request.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Verify cancellation is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", cancelled: true },
    ]);
  });

  test("focuses the first option, moves with arrow keys, and Escape cancels", () => {
    // The list opens with the first option focused.
    const store = createStore([request]);
    render(<RequestList store={store} />);
    const a = screen.getByRole("button", { name: "A" });
    const b = screen.getByRole("button", { name: "B" });
    expect(document.activeElement).toBe(a);

    // Arrows move between options and wrap at both ends.
    fireEvent.keyDown(a, { key: "ArrowDown" });
    expect(document.activeElement).toBe(b);
    fireEvent.keyDown(b, { key: "ArrowDown" });
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: "ArrowUp" });
    expect(document.activeElement).toBe(b);
    fireEvent.keyDown(b, { key: "Home" });
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: "End" });
    expect(document.activeElement).toBe(b);

    // Escape cancels, and does not while an input method is composing.
    fireEvent.keyDown(b, { key: "Escape", isComposing: true });
    expect(store.sentIntents).toEqual([]);
    fireEvent.keyDown(b, { key: "Escape" });
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", cancelled: true },
    ]);
  });
});

describe("RequestList — confirm", () => {
  const request: PendingGenericRequest = {
    method: "confirm",
    requestId: "req-1",
    title: "Really?",
    message: "This cannot be undone.",
  };
  test("renders the confirm title and its message", () => {
    // Render a confirmation request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Verify its title and message.
    expect(screen.getByRole("alertdialog", { name: "Really?" })).toBeTruthy();
    expect(screen.getByText("This cannot be undone.")).toBeTruthy();
  });

  test("Confirm sends confirmed:true", () => {
    // Render a confirmation request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Confirm the request.
    fireEvent.click(screen.getByText("Confirm"));

    // Verify confirmation is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", confirmed: true },
    ]);
  });

  test("Cancel sends confirmed:false", () => {
    // Render a confirmation request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Cancel the request.
    fireEvent.click(screen.getByText("Cancel"));

    // Verify rejection is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", confirmed: false },
    ]);
  });
});

describe("RequestList — input", () => {
  const request: PendingGenericRequest = {
    method: "input",
    requestId: "req-1",
    title: "Name?",
    placeholder: "e.g. my-branch",
  };

  test("Submit sends the typed text as value", () => {
    // Render a text-input request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Enter and submit a value.
    fireEvent.change(screen.getByPlaceholderText("e.g. my-branch"), {
      target: { value: "feature-x" },
    });
    fireEvent.click(screen.getByText("Submit"));

    // Verify the typed value is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", value: "feature-x" },
    ]);
  });
});

describe("RequestList — editor", () => {
  const request: PendingGenericRequest = {
    method: "editor",
    requestId: "req-1",
    title: "Write something",
    prefill: "draft text",
  };

  test("Submit sends the edited text as value", () => {
    // Render an editor request.
    const store = createStore([request]);
    render(<RequestList store={store} />);

    // Edit and submit the prefilled value.
    fireEvent.change(screen.getByDisplayValue("draft text"), { target: { value: "final text" } });
    fireEvent.click(screen.getByText("Submit"));

    // Verify the edited value is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", value: "final text" },
    ]);
  });
});

describe("RequestList — several open requests", () => {
  test("renders each independently and answering one doesn't affect the other", () => {
    // Render two independent requests.
    const requests: PendingGenericRequest[] = [
      { method: "select", requestId: "req-1", title: "Pick one", options: ["A"] },
      { method: "confirm", requestId: "req-2", title: "Sure?", message: "m" },
    ];
    const store = createStore(requests);
    render(<RequestList store={store} />);

    // Verify both dialogs are present.
    expect(screen.getAllByRole("dialog").length + screen.getAllByRole("alertdialog").length).toBe(
      2,
    );

    // Answer only the select request.
    fireEvent.click(screen.getByText("A"));

    // Verify only its answer is sent.
    expect(store.sentIntents).toEqual([
      { kind: "answerGenericRequest", requestId: "req-1", value: "A" },
    ]);
  });

  test("preserves an input draft when another request arrives and clears removed forms", () => {
    // Request-array updates must retain the keyed form for an existing request.
    const request: PendingGenericRequest = {
      method: "input",
      requestId: "draft",
      title: "Name?",
      placeholder: "Name",
    };
    const store = createStore([request]);
    render(<RequestList store={store} />);
    fireEvent.change(screen.getByPlaceholderText("Name"), { target: { value: "Keep me" } });

    // Add another request without replacing the existing form.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingGenericRequests",
          value: [
            request,
            { method: "confirm", requestId: "confirm", title: "Sure?", message: "" },
          ],
        },
      }),
    );

    // Verify the draft survives.
    expect(screen.getByDisplayValue("Keep me")).toBeTruthy();

    // Remove every request.
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "pendingGenericRequests", value: [] },
      }),
    );

    // Verify removed forms are cleared.
    expect(screen.queryByDisplayValue("Keep me")).toBeNull();
  });
});
