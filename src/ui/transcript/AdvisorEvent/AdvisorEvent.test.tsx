// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render } from "@testing-library/react";
import type { Mock } from "bun:test";
import { afterEach, expect, spyOn, test } from "bun:test";
import { useState } from "react";
import type { SessionEntry } from "../../../protocol/omp";
import * as highlight from "../rendering/highlight";
import { AdvisorEvent } from "./AdvisorEvent";

let themeSpy: Mock<typeof highlight.useSyntaxThemeRevision> | undefined;

afterEach(() => {
  // Restore the real theme hook after the test that counts its calls.
  themeSpy?.mockRestore();
  themeSpy = undefined;
});

const concernEntries: Extract<SessionEntry, { type: "custom_message" }>[] = [
  {
    id: "advisor-concern",
    parentId: null,
    timestamp: "2024-01-01T00:00:00.000Z",
    type: "custom_message",
    customType: "advisor",
    display: true,
    content: "Ignored advisory envelope",
    details: {
      notes: [
        { note: "Check **cancellation**.", severity: "concern", advisor: "Safety" },
        { note: "Reuse the helper.", severity: "nit" },
      ],
    },
  },
];

test("renders structured advisor notes with their highest severity", () => {
  // Structured notes take precedence over the agent-facing envelope.
  const view = render(<AdvisorEvent entries={concernEntries} />);

  // Concern advice opens too, with sanitized Markdown and source labels.
  const event = view.container.querySelector<HTMLDetailsElement>(".omp-advisor")!;
  expect(event.open).toBe(true);
  expect(event.querySelector("summary .codicon-warning")).not.toBeNull();
  expect(event.querySelector("summary")?.textContent).toContain("2 notes");
  expect(event.querySelector("strong")?.textContent).toBe("cancellation");
  expect(event.textContent).toContain("Safety");
  expect(event.textContent).not.toContain("Ignored advisory envelope");
});

test("marks blocker advice with the stop icon and opens it by default", () => {
  // Blockers need immediate visibility when they arrive.
  const view = render(
    <AdvisorEvent
      entries={[
        {
          id: "advisor-blocker",
          parentId: null,
          timestamp: "2024-01-01T00:00:00.000Z",
          type: "custom_message",
          customType: "advisor",
          display: true,
          content: "Missing answer.",
          details: { notes: [{ note: "Missing answer.", severity: "blocker" }] },
        },
      ]}
    />,
  );

  // The native disclosure starts open, marked with the stop icon at blocker severity.
  const event = view.container.querySelector<HTMLDetailsElement>(".omp-advisor")!;
  expect(event.open).toBe(true);
  expect(event.querySelector(".codicon-stop-circle")).not.toBeNull();
  expect(event.querySelector(".codicon-warning")).toBeNull();
});

test("skips rendering when its parent updates with the same advice", () => {
  // Every AdvisorEvent render reads the syntax theme, so its calls count component renders.
  const themeReads = spyOn(highlight, "useSyntaxThemeRevision");
  themeSpy = themeReads;
  const onOpenFile = () => {};
  let setVersion: (version: number) => void = () => {};
  let setEntries: (entries: typeof concernEntries) => void = () => {};

  /**
   * Renders unrelated parent state beside an advisor group whose props can be replaced.
   *
   * @returns the parent tree under test
   */
  function Harness() {
    const [version, updateVersion] = useState(0);
    const [entries, updateEntries] = useState(concernEntries);
    setVersion = updateVersion;
    setEntries = updateEntries;

    return (
      <>
        <span>{version}</span>
        <AdvisorEvent entries={entries} onOpenFile={onOpenFile} />
      </>
    );
  }
  const view = render(<Harness />);
  themeReads.mockClear();

  // An unrelated parent update keeps the same entry array and callback.
  act(() => setVersion(1));
  expect(themeReads).not.toHaveBeenCalled();

  // New grouped entries still render the advisor event.
  act(() =>
    setEntries([{ ...concernEntries[0]!, details: { notes: [{ note: "Fresh advice." }] } }]),
  );
  expect(themeReads).toHaveBeenCalled();
  expect(view.container.textContent).toContain("Fresh advice.");
});
