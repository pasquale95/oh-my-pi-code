// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { QueuedPrompts } from "./QueuedPrompts";

describe("QueuedPrompts", () => {
  test("renders queued follow-ups and routes their actions", () => {
    const steered: string[] = [];
    const removed: string[] = [];
    render(
      <QueuedPrompts
        items={[
          { id: "q1", text: "first follow-up" },
          { id: "q2", text: "second follow-up" },
        ]}
        isConnected
        onSteer={(id) => steered.push(id)}
        onRemove={(id) => removed.push(id)}
      />,
    );

    expect(screen.getByText("first follow-up")).toBeTruthy();
    expect(screen.getByText("second follow-up")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Steer now" })[1]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove from queue" })[0]!);

    expect(steered).toEqual(["q2"]);
    expect(removed).toEqual(["q1"]);
  });

  test("prevents steering while disconnected but still allows removal", () => {
    const steered: string[] = [];
    const removed: string[] = [];
    render(
      <QueuedPrompts
        items={[{ id: "q1", text: "follow-up" }]}
        isConnected={false}
        onSteer={(id) => steered.push(id)}
        onRemove={(id) => removed.push(id)}
      />,
    );

    expect(screen.getByRole("button", { name: "Steer now" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove from queue" }));

    expect(steered).toEqual([]);
    expect(removed).toEqual(["q1"]);
  });

  test("renders nothing when no follow-ups are queued", () => {
    const { container } = render(
      <QueuedPrompts items={[]} isConnected onSteer={() => {}} onRemove={() => {}} />,
    );

    expect(container.innerHTML).toBe("");
  });
});
