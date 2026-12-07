// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Activity } from "react";
import { pendingForm, readySnapshot } from "../../../../test/fixtures/host-state";
import { Pane } from "../../../../test/fixtures/pane";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { AskCard } from "../../ask/AskCard/AskCard";
import { HostStore } from "../../state/store";
import { ImageCard } from "../ImageCard/ImageCard";
import { ImageOverlay } from "./ImageOverlay";

describe("ImageOverlay", () => {
  test("does not cancel pending questions when Escape is pressed in the viewer", () => {
    const intents: ConversationIntent[] = [];
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: readySnapshot({
        pendingAsk: pendingForm("pending-image-question"),
      }),
    });
    store.sendIntent = (intent) => {
      intents.push(intent);
    };
    render(
      <>
        <AskCard store={store} />
        <ImageOverlay
          src="data:image/png;base64,iVBORw0KGgo="
          label="Test image"
          onClose={() => {}}
        />
      </>,
    );

    // A modal viewer owns Escape even if the webview temporarily loses element focus.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(intents).toEqual([]);
  });

  test("closes through its keyboard-reachable close control", () => {
    let closeCount = 0;
    render(
      <ImageOverlay
        src="data:image/png;base64,iVBORw0KGgo="
        label="Test image"
        onClose={() => {
          closeCount += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /close/i }));

    expect(closeCount).toBe(1);
  });

  test("returns focus to the thumbnail after the viewer's tab is hidden and shown", () => {
    // Open a thumbnail with keyboard focus.
    const tab = (mode: "visible" | "hidden") => (
      <>
        <button type="button">Other tab</button>
        <Activity mode={mode}>
          <ImageCard image={{ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }} />
        </Activity>
      </>
    );
    const { rerender } = render(tab("visible"));
    const thumbnail = screen.getByRole("button", { name: "View Image" });
    thumbnail.focus();
    fireEvent.keyDown(thumbnail, { key: "Enter" });

    // Another element takes focus while the viewer's tab is hidden.
    rerender(tab("hidden"));
    screen.getByRole("button", { name: "Other tab" }).focus();
    rerender(tab("visible"));
    fireEvent.keyDown(screen.getByRole("button", { name: /close/i }), { key: "Escape" });

    // Closing uses the original trigger, not the element focused on return.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement === thumbnail).toBe(true);
  });

  test("Escape closes only the viewer in the pane it was pressed in", () => {
    // Two panes each show a viewer.
    const closed: string[] = [];
    render(
      <>
        {["a", "b"].map((pane) => (
          <Pane key={pane} label={pane} focused={pane === "a"}>
            <ImageOverlay
              src="data:image/png;base64,iVBORw0KGgo="
              label={`Image ${pane}`}
              onClose={() => closed.push(pane)}
            />
          </Pane>
        ))}
      </>,
    );

    // Press Escape inside the unfocused pane's viewer.
    fireEvent.keyDown(within(screen.getByTestId("b")).getByRole("button", { name: /close/i }), {
      key: "Escape",
    });

    expect(closed).toEqual(["b"]);
  });
});
