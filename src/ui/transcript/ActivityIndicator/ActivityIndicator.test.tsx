// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { pendingForm, readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import { ActivityIndicator } from "./ActivityIndicator";

const SNAPSHOT = readySnapshot({ isStreaming: true });

const COMPACTING = readySnapshot({
  sessionState: settledSession({
    sessionId: "session",
    isCompacting: true,
    isSettled: false,
  }),
});

describe("ActivityIndicator", () => {
  test("exhausts words before repeating", () => {
    // Capture the browser clock so the full word cycle runs without wall-clock delays.
    const pending: { callback: () => void; delay: number }[] = [];
    const timeout = window.setTimeout;
    Object.defineProperty(window, "setTimeout", {
      configurable: true,
      writable: true,
      value: (callback: () => void, delay = 0) => {
        pending.push({ callback, delay });
        return 2;
      },
    });
    const view = render(<ActivityIndicator snapshot={SNAPSHOT} />);
    try {
      // Each bag contains every word once, including at the boundary between bags.
      const word = view.container.querySelector<HTMLElement>(".omp-activity-word")!;
      const words = [word.textContent];
      for (let index = 0; index < 87; index++) {
        const pause = pending.shift()!;
        expect(pause.delay).toBeGreaterThanOrEqual(2000);
        expect(pause.delay).toBeLessThanOrEqual(4000);
        pause.callback();
        expect(word.querySelector(".omp-activity-cursor")).not.toBeNull();
        let steps = 0;
        while (word.querySelector(".omp-activity-cursor") && steps < 100) {
          pending.shift()!.callback();
          steps++;
        }
        expect(word.querySelector(".omp-activity-cursor")).toBeNull();
        words.push(word.textContent);
      }
      expect(new Set(words.slice(0, 44)).size).toBe(44);
      expect(new Set(words.slice(44)).size).toBe(44);
      expect(words[43]).not.toBe(words[44]);
    } finally {
      // Unmount while the captured clocks are still installed.
      view.unmount();
      window.setTimeout = timeout;
    }
  });

  test("removes activity when a turn ends or the connection is no longer usable", () => {
    // Start with an authoritative running turn.
    const { rerender } = render(<ActivityIndicator snapshot={SNAPSHOT} />);
    expect(screen.getByRole("status").textContent).toContain("Working");

    // Completion, cancellation and errors all clear the running flag.
    rerender(<ActivityIndicator snapshot={{ ...SNAPSHOT, isStreaming: false }} />);
    expect(screen.queryByRole("status")).toBeNull();

    // A stale running flag must not survive any disconnected lifecycle state.
    for (const connectionState of [
      "dead",
      "starting",
      "handshaking",
      "changing-session",
      "setup",
      "locating",
      "untrusted",
    ] as const) {
      rerender(<ActivityIndicator snapshot={{ ...SNAPSHOT, connectionState }} />);
      expect(screen.queryByRole("status")).toBeNull();
    }

    // The connected streaming state is as usable as ready.
    rerender(<ActivityIndicator snapshot={{ ...SNAPSHOT, connectionState: "streaming" }} />);
    expect(screen.getByRole("status").textContent).toContain("Working");
  });

  test("switches between working and compaction without retaining the previous animation", () => {
    // Compaction can interrupt an already mounted streaming activity.
    const view = render(<ActivityIndicator snapshot={SNAPSHOT} />);
    view.rerender(<ActivityIndicator snapshot={COMPACTING} />);
    expect(view.container.querySelector(".omp-activity-word")?.textContent).toMatch(
      /^Compacting\.{0,3}$/,
    );

    // Normal processing resumes with its own activity vocabulary.
    view.rerender(<ActivityIndicator snapshot={SNAPSHOT} />);
    expect(view.container.querySelector(".omp-activity-word")?.textContent).not.toContain(
      "Compacting",
    );
  });

  test("shows compaction independently of a streaming turn and clears it when finished", () => {
    // Compaction can run while no assistant turn is streaming.
    const { rerender } = render(<ActivityIndicator snapshot={COMPACTING} />);
    expect(screen.getByRole("status").textContent).toContain("Compacting context");

    // The next authoritative snapshot ends compaction immediately.
    rerender(
      <ActivityIndicator
        snapshot={{
          ...COMPACTING,
          sessionState: { ...COMPACTING.sessionState!, isCompacting: false },
        }}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("names the advisors a paused run waits for and walks with cycling dots", () => {
    // A named advisor pause replaces the whimsical words with its own text.
    const view = render(
      <ActivityIndicator snapshot={{ ...SNAPSHOT, advisorWait: ["security", "perf"] }} />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Waiting for review by security, perf",
    );
    expect(view.container.querySelector(".omp-activity-word")?.textContent).toMatch(
      /^Waiting for review by security, perf\.{0,3}$/,
    );
    expect(view.container.querySelector(".omp-activity-glyph")).not.toBeNull();

    // The unnamed default advisor gets the generic text.
    view.rerender(<ActivityIndicator snapshot={{ ...SNAPSHOT, advisorWait: [] }} />);
    expect(screen.getByRole("status").textContent).toContain("Waiting for advisor review");

    // The end of the pause returns to normal work.
    view.rerender(<ActivityIndicator snapshot={SNAPSHOT} />);
    expect(screen.getByRole("status").textContent).not.toContain("Waiting");
  });

  test("replaces processing with static waiting states for every blocking request kind", () => {
    // Generic requests block processing even during compaction.
    const { rerender, container } = render(
      <ActivityIndicator
        snapshot={{
          ...COMPACTING,
          pendingGenericRequests: [{ method: "input", requestId: "input", title: "Name" }],
        }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Waiting for answers");
    expect(container.querySelector("[data-running='true']")).toBeNull();

    // The transcript already identifies pending questions; do not duplicate that status at the dock.
    rerender(
      <ActivityIndicator
        snapshot={{
          ...SNAPSHOT,
          pendingAsk: pendingForm("ask"),
        }}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();

    // Processing returns when the host clears the question and the turn continues.
    rerender(<ActivityIndicator snapshot={SNAPSHOT} />);
    expect(screen.getByRole("status")).toBeTruthy();

    // Tool approvals name the action the reader must take instead of claiming work.
    rerender(
      <ActivityIndicator
        snapshot={{
          ...SNAPSHOT,
          pendingApprovals: [{ requestId: "approval", title: "Run tool", options: ["Allow"] }],
        }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Awaiting approval");
    expect(container.querySelector("[data-running='true']")).toBeNull();

    // Disconnect removes waiting states even if requests remain in the snapshot.
    rerender(
      <ActivityIndicator
        snapshot={{
          ...SNAPSHOT,
          connectionState: "dead",
          pendingGenericRequests: [
            { method: "confirm", requestId: "confirm", title: "Go?", message: "Continue?" },
          ],
        }}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });
});
