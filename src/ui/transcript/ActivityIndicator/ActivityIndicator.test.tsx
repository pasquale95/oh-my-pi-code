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

  test("names the advisors a paused run waits for while pi walks", () => {
    // A named advisor pause has its own text.
    const view = render(
      <ActivityIndicator snapshot={{ ...SNAPSHOT, advisorWait: ["security", "perf"] }} />,
    );

    // The text names both advisors, and pi keeps walking.
    expect(screen.getByRole("status").textContent).toContain(
      "Waiting for review by security, perf",
    );
    expect(view.container.querySelector(".omp-walking-pi")).not.toBeNull();

    // The unnamed default advisor gets the generic text.
    view.rerender(<ActivityIndicator snapshot={{ ...SNAPSHOT, advisorWait: [] }} />);

    // The generic text shows.
    expect(screen.getByRole("status").textContent).toContain("Waiting for advisor review");

    // The end of the pause returns to normal work.
    view.rerender(<ActivityIndicator snapshot={SNAPSHOT} />);

    // No waiting text is left.
    expect(screen.getByRole("status").textContent).not.toContain("Waiting");
  });

  test("claims no work while omp is paused, but still names what waits for the user", () => {
    // Neither a held turn nor its advisor wait shows as work.
    const paused = { ...SNAPSHOT, sessionState: settledSession({ paused: true }) };
    const view = render(<ActivityIndicator snapshot={paused} />);
    expect(screen.queryByRole("status")).toBeNull();
    view.rerender(<ActivityIndicator snapshot={{ ...paused, advisorWait: [] }} />);
    expect(screen.queryByRole("status")).toBeNull();

    // An approval can still be answered.
    const pendingApprovals = [{ requestId: "approval", title: "Run tool", options: ["Allow"] }];
    view.rerender(<ActivityIndicator snapshot={{ ...paused, pendingApprovals }} />);
    expect(screen.getByRole("status").textContent).toBe("Awaiting approval");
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
