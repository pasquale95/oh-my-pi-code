// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { SessionEntry } from "../../../protocol/omp";
import { CompactionEvent } from "./CompactionEvent";

/**
 * Builds the card entry the transcript store emits for a saved compaction.
 *
 * @param content the summary or handoff document
 * @param method the compaction method omp recorded, when it recorded one
 * @returns a compaction custom-message entry
 */
function compactionEntry(
  content: string,
  method?: string,
): Extract<SessionEntry, { type: "custom_message" }> {
  return {
    id: "compaction",
    parentId: null,
    timestamp: "2024-01-01T00:00:00.000Z",
    type: "custom_message",
    customType: "compaction",
    display: true,
    content,
    details: { method, tokensBefore: 1000 },
  };
}

describe("CompactionEvent", () => {
  test.each([
    { method: undefined, title: "Context compacted" },
    { method: "remote", title: "Context compacted" },
    { method: "handoff", title: "Handoff" },
  ])("titles a $method compaction as $title", ({ method, title }) => {
    const view = render(<CompactionEvent entry={compactionEntry("Summary", method)} />);

    expect(view.container.querySelector("summary")?.textContent).toBe(title);
    expect(view.getByRole("img", { name: title })).toBeTruthy();
  });

  test("keeps the summary closed and renders it as Markdown", () => {
    const view = render(<CompactionEvent entry={compactionEntry("Shipped **handoff**")} />);

    const details = view.container.querySelector<HTMLDetailsElement>("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("strong")?.textContent).toBe("handoff");
  });

  test("shows a plain marker when the compaction carries no summary", () => {
    const view = render(<CompactionEvent entry={compactionEntry("  ")} />);

    expect(view.container.querySelector("details")).toBeNull();
    expect(view.container.textContent).toBe("Context compacted");
  });
});
