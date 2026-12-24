// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { ExtensionWidget } from "../../../protocol/host-state";
import { HostStore } from "../../state/store";
import { ExtensionWidgets } from "./ExtensionWidgets";

const ROW_HEIGHT = 20;
const WRAP_COLUMNS = 40;

/**
 * Builds a widget above the message box.
 *
 * @param text the widget's text
 * @returns the widget
 */
function todo(text: string): ExtensionWidget {
  return { key: "todo", text, placement: "aboveEditor" };
}

/**
 * Renders the widgets above the message box.
 *
 * @param widgets the widgets the host starts with
 * @returns a function that replaces the widgets, as a host update does
 */
function renderWidgets(...widgets: ExtensionWidget[]): (...next: ExtensionWidget[]) => void {
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ widgets }) });
  render(<ExtensionWidgets store={store} placement="aboveEditor" />);

  return (...next) =>
    act(() => store.handleMessage({ kind: "delta", delta: { kind: "widgets", value: next } }));
}

describe("ExtensionWidgets", () => {
  let style: HTMLStyleElement;
  let scrollHeight: { mockRestore: () => void };

  // The test DOM has no layout, so give text the height it would have when it wraps.
  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = `.omp-widget-text { line-height: ${ROW_HEIGHT}px; }`;
    document.head.append(style);
    scrollHeight = spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      const rows = (this.textContent ?? "")
        .split("\n")
        .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / WRAP_COLUMNS)), 0);

      return rows * ROW_HEIGHT;
    });
  });

  afterEach(() => {
    style.remove();
    scrollHeight.mockRestore();
  });

  test("a minimized widget shows its first line with text and stays minimized on updates", () => {
    const update = renderWidgets(todo("\n  Todo 0/1\n  [ ] fix"));
    const text = screen.getByRole("region", { name: "todo" });

    fireEvent.click(screen.getByRole("button", { name: "Collapse widget" }));
    expect(text.textContent).toBe("Todo 0/1");

    update(todo("\n  Todo 1/1\n  [x] fix"));
    expect(text.textContent).toBe("Todo 1/1");

    fireEvent.click(screen.getByRole("button", { name: "Expand widget" }));
    expect(text.textContent).toBe("\n  Todo 1/1\n  [x] fix");
  });

  test("only a widget that takes more than one row can be minimized", () => {
    const update = renderWidgets(todo("short"));
    expect(screen.queryByRole("button")).toBeNull();

    // One long line wraps, so it takes several rows too.
    update(todo("x".repeat(WRAP_COLUMNS + 1)));
    expect(screen.queryByRole("button", { name: "Collapse widget" })).not.toBeNull();
  });

  test("a widget with only blank lines shows nothing", () => {
    renderWidgets(todo("\n   \n"));

    expect(screen.queryByRole("region")).toBeNull();
  });
});
