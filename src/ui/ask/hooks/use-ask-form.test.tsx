// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { pendingForm } from "../../../../test/fixtures/host-state";
import { Pane } from "../../../../test/fixtures/pane";
import { recordingStore } from "../../../../test/fixtures/webview";
import { ImageOverlay } from "../../components/ImageOverlay/ImageOverlay";
import { AskCard } from "../AskCard/AskCard";

/**
 * Renders two panes that each wait on their own question.
 *
 * @param focusedPane which pane the host reports as focused
 * @returns the stores of both panes
 */
function renderTwoPanes(focusedPane: "a" | "b") {
  const stores = {
    a: recordingStore({ pendingAsk: pendingForm("a") }),
    b: recordingStore({ pendingAsk: pendingForm("b") }),
  };
  render(
    <>
      <Pane label="a" focused={focusedPane === "a"}>
        <AskCard store={stores.a} />
        <button type="button">Inside A</button>
      </Pane>
      <Pane label="b" focused={focusedPane === "b"}>
        <AskCard store={stores.b} />
        <button type="button">Inside B</button>
      </Pane>
    </>,
  );

  return stores;
}

describe("ask form in panes", () => {
  test("Escape inside a pane cancels only that pane's question, even when another pane is focused", () => {
    // Press Escape in the unfocused pane while the host still reports the other one as focused.
    const stores = renderTwoPanes("b");
    fireEvent.keyDown(screen.getByText("Inside A"), { key: "Escape" });

    // Only pane A answers.
    expect(stores.a.sentIntents).toEqual([{ kind: "answerForm", requestId: "a", cancelled: true }]);
    expect(stores.b.sentIntents).toEqual([]);
  });

  test("Escape with no focused control cancels only the focused pane's question", () => {
    // Press Escape on the page itself.
    const stores = renderTwoPanes("b");
    fireEvent.keyDown(document.body, { key: "Escape" });

    // Only the focused pane answers.
    expect(stores.a.sentIntents).toEqual([]);
    expect(stores.b.sentIntents).toEqual([{ kind: "answerForm", requestId: "b", cancelled: true }]);
  });

  test("an image viewer open in a pane keeps its Escape from cancelling any question", () => {
    // Open a viewer in pane A beside two pending questions.
    const stores = {
      a: recordingStore({ pendingAsk: pendingForm("a") }),
      b: recordingStore({ pendingAsk: pendingForm("b") }),
    };
    render(
      <>
        <Pane label="a" focused>
          <AskCard store={stores.a} />
          <ImageOverlay src="data:image/png;base64,iVBORw0KGgo=" label="Image" onClose={() => {}} />
        </Pane>
        <Pane label="b" focused={false}>
          <AskCard store={stores.b} />
        </Pane>
      </>,
    );

    // The viewer takes the key for itself.
    fireEvent.keyDown(screen.getByRole("button", { name: "Close image" }), { key: "Escape" });
    expect(stores.a.sentIntents).toEqual([]);
    expect(stores.b.sentIntents).toEqual([]);
  });
});
