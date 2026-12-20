// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { NoticeDetails } from "../../../protocol/host-state";
import type { SessionEntry } from "../../../protocol/omp";
import { NoticeEvent } from "./NoticeEvent";

/**
 * Builds the notice entry the transcript store emits.
 *
 * @param content the notice text
 * @param details what produced the notice
 * @returns the notice entry
 */
function noticeEntry(
  content: string,
  details: NoticeDetails,
): Extract<SessionEntry, { type: "custom_message" }> {
  return {
    type: "custom_message",
    id: "notice-1",
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    customType: "notice",
    content,
    details,
    display: true,
  };
}

/**
 * Runs a callback while every thinking viewport reports content taller than its
 * clipped box, simulating text that overflows the five-line window.
 *
 * @param run callback executed with the faked viewport layout
 */
function withOverflowingViewport(run: () => void): void {
  // Fake layout: the window clips text that extends beyond its five-line height.
  const heights = { scrollHeight: 200, clientHeight: 100 };
  for (const [name, value] of Object.entries(heights)) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get() {
        return this.classList.contains("omp-thinking-viewport") ? value : 0;
      },
    });
  }

  // Restore the prototype even if the callback throws.
  try {
    run();
  } finally {
    for (const name of Object.keys(heights)) {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    }
  }
}

describe("NoticeEvent", () => {
  test.each([
    { details: { kind: "command" }, heading: "Command output", icon: undefined },
    { details: { kind: "error" }, heading: "Error", icon: "stop-circle" },
    { details: { kind: "notification", level: "info" }, heading: "Notification", icon: undefined },
    {
      details: { kind: "notification", level: "warning" },
      heading: "Notification",
      icon: "warning",
    },
    {
      details: { kind: "notification", level: "error" },
      heading: "Notification",
      icon: "stop-circle",
    },
  ] as const)("titles $details.kind/$details.level as $heading", ({ details, heading, icon }) => {
    const view = render(<NoticeEvent entry={noticeEntry("Done.", details)} />);

    // The label names the source; only warnings and errors add an icon after it.
    const summary = view.container.querySelector("summary")!;
    expect(summary.textContent).toBe(heading);
    expect(summary.querySelector(".omp-thinking-label > .codicon")?.className).toBe(
      icon ? `codicon codicon-${icon}` : undefined,
    );
  });

  test.each([
    { level: "warning", name: /notification.*warning/i },
    { level: "error", name: /notification.*error/i },
  ] as const)("exposes $level notification severity to assistive technology", ({ level, name }) => {
    // Use content without severity text so the card must provide the accessible cue.
    const entry = noticeEntry("Plugin message.", { kind: "notification", level });

    // Render the same notification card used by the transcript.
    const view = render(<NoticeEvent entry={entry} />);

    // The timeline indicator names the severity without relying on its decorative icon.
    expect(view.getByRole("img", { name })).toBeTruthy();
  });

  test("caps a notice that renders past five lines, even as one wrapped line", () => {
    withOverflowingViewport(() => {
      // Render a long error notice whose text overflows its five-line preview window.
      const view = render(
        <NoticeEvent entry={noticeEntry("x ".repeat(2000), { kind: "error" })} />,
      );

      // The card stays open with the thinking card's expand control.
      expect(view.container.querySelector("details")?.open).toBe(true);
      const expand = view.getByRole("button", { name: "Expand notice" });
      fireEvent.click(expand);
      expect(view.getByRole("button", { name: "Collapse notice" })).toBeTruthy();
    });
  });

  test("shows command output in full, without a window or expand control", () => {
    withOverflowingViewport(() => {
      // Render a long command notice even when the viewport would otherwise overflow.
      const view = render(
        <NoticeEvent entry={noticeEntry("x\n\n".repeat(50), { kind: "command" })} />,
      );

      // Command output always expands fully and never renders an expand button.
      expect(
        view.container.querySelector(".omp-thinking-viewport")?.getAttribute("data-expanded"),
      ).toBe("true");
      expect(view.queryByRole("button")).toBeNull();
    });
  });

  test("shows a notice that fits its window without an expand control", () => {
    // Render a short windowed notice whose content does not overflow.
    const view = render(
      <NoticeEvent entry={noticeEntry("Done.", { kind: "notification", level: "info" })} />,
    );

    // The window stays capped, with no expand control while everything fits.
    expect(
      view.container.querySelector(".omp-thinking-viewport")?.getAttribute("data-expanded"),
    ).toBe("false");
    expect(view.queryByRole("button")).toBeNull();
  });
});
