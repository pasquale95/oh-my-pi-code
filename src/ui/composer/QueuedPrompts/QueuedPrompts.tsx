// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import type { QueuedPrompt } from "../../../protocol/host-state";
import { QueuedPromptItem } from "../QueuedPromptItem/QueuedPromptItem";

interface QueuedPromptsProps {
  // Every message waiting for the agent to take it.
  readonly items: readonly QueuedPrompt[];
  // Whether the host connection can accept steering right now.
  readonly isConnected: boolean;
  // Whether a loop repeats the next prompt that reaches the agent.
  readonly isLoopWaiting?: boolean;
  // Steers a queued prompt into the running turn; absent when the rows cannot be steered.
  readonly onSteer?: (id: string) => void;
  // Drops a queued prompt without sending it; absent when the rows cannot be removed.
  readonly onRemove?: (id: string) => void;
}

/**
 * The strip of messages waiting for the agent. Each row holds one message
 * you sent while the agent was busy. In the main chat you can steer it into
 * the running turn now or drop it; a subagent's rows only show what waits.
 *
 * @param props queued prompts and their optional action callbacks
 * @returns the queue strip, or null when no prompts are queued
 */
export function QueuedPrompts({
  items,
  isConnected,
  isLoopWaiting,
  onSteer,
  onRemove,
}: QueuedPromptsProps): ReactNode {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="omp-queue-strip" role="list">
      {items.map((item) => (
        <QueuedPromptItem
          item={item}
          isConnected={isConnected}
          isLoopWaiting={isLoopWaiting}
          key={item.id}
          onSteer={onSteer}
          onRemove={onRemove}
        />
      ))}
    </div>
  );
}
