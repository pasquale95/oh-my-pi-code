// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";
import { formatDuration } from "../../composer/hooks/use-loop-limit";
import { toolIcon } from "./tool-icons";

// Steps a run shows before it holds the older ones back.
const SHOWN_STEPS = 5;

/** One tool call or thought of the agent. */
interface WorkStepItem {
  readonly kind: "step";
  // The tool call id, or the thought's place in its message.
  readonly key: string;
  readonly isThought: boolean;
  // The codicon that marks the step.
  readonly icon: string;
  // When the step began and ended, in epoch milliseconds, as far as omp says.
  readonly start?: number;
  readonly end?: number;
}

/** Anything between steps that ends a run, such as an answer or a notice. */
interface WorkBreak {
  readonly kind: "break";
  // When the break began, which closes the time of the run before it.
  readonly start?: number;
}

/** What a turn shows, reduced to what decides its runs. */
export type WorkItem = WorkStepItem | WorkBreak;

/** Consecutive steps that share one head. */
export interface WorkRun {
  // The first step's key, which stays the same while the run grows.
  readonly id: string;
  // Older steps folded behind the counter; empty while the run is short.
  readonly held: readonly WorkStepItem[];
  // Whether the agent still works on this run.
  readonly isLive: boolean;
  // How long the run took, absent when omp's timestamps do not say.
  readonly durationMs?: number;
}

/** Where one step sits in its run. */
export interface StepPlacement {
  readonly run: WorkRun;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  // Whether the step is one of the run's held steps.
  readonly isHeld: boolean;
  // Whether the step shows its whole card instead of one line.
  readonly isWhole: boolean;
  // Whether this thought continues the thought right before it, and whether that one is held.
  readonly joinsPrevious: boolean;
  readonly isPreviousHeld: boolean;
  // Whether the next step is a thought that continues this one.
  readonly joinsNext: boolean;
}

/**
 * Names a thought by its place, because omp gives thoughts no id.
 *
 * @param rowKey the mounted key of the message row
 * @param index the thought's position in the message content
 * @returns the thought's step key
 */
export function thoughtKey(rowKey: string, index: number): string {
  return `${rowKey}:${index}`;
}

/**
 * Reduces one message to its steps and the breaks between them.
 *
 * @param rowKey the mounted key of the message row
 * @param message the message to reduce
 * @param toolResults results by tool call id, which say when a call ended
 * @returns the message's steps and breaks in display order
 */
export function messageWorkItems(
  rowKey: string,
  message: WireMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): WorkItem[] {
  // A result without its call stands as a step of its own.
  if (message.role === "toolResult") {
    return [
      {
        kind: "step",
        key: message.toolCallId,
        isThought: false,
        icon: toolIcon(message.toolName, undefined),
        end: message.timestamp,
      },
    ];
  }
  if (message.role !== "assistant") {
    return [{ kind: "break" }];
  }

  // Prose ends a run; thoughts and calls extend it; blank text shows nothing.
  const start = message.timestamp;
  const items = message.content.flatMap((part, index): WorkItem[] => {
    switch (part.type) {
      case "text":
        return part.text.trim() ? [{ kind: "break", start }] : [];
      case "thinking":
      case "redactedThinking":
        return [
          {
            kind: "step",
            key: thoughtKey(rowKey, index),
            isThought: true,
            icon: "thinking",
            start,
          },
        ];
      case "toolCall":
        return [
          {
            kind: "step",
            key: part.id,
            isThought: false,
            icon: toolIcon(part.name, part.arguments),
            start,
            end: toolResults.get(part.id)?.timestamp,
          },
        ];
      default:
        return [];
    }
  });
  if (message.errorMessage) {
    items.push({ kind: "break", start });
  }

  return items;
}

/**
 * Reports whether two item lists lead to the same runs, so an unchanged turn keeps its layout.
 *
 * @param a one list
 * @param b the other list
 * @returns true when every item matches
 */
export function isSameWork(a: readonly WorkItem[], b: readonly WorkItem[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, index) => {
      const other = b[index]!;
      if (item.kind === "break" || other.kind === "break") {
        return item.kind === other.kind && item.start === other.start;
      }

      return (
        item.key === other.key &&
        item.icon === other.icon &&
        item.start === other.start &&
        item.end === other.end
      );
    })
  );
}

/**
 * Reports whether the agent is on a run right now, rather than writing an answer.
 *
 * @param items the turn's items
 * @param isActive whether the turn is still running
 * @returns true when the last thing the turn shows is a step
 */
export function isWorkLive(items: readonly WorkItem[], isActive: boolean): boolean {
  return isActive && items.at(-1)?.kind === "step";
}

/**
 * Measures a run from its first step to its last result or the answer after it.
 *
 * @param steps the run's steps
 * @param end when the break after the run began
 * @returns the time in milliseconds, or undefined when the timestamps do not tell
 */
function runDuration(steps: readonly WorkStepItem[], end: number | undefined): number | undefined {
  const start = steps.find((step) => step.start !== undefined)?.start;
  if (start === undefined) {
    return undefined;
  }
  const last = steps.reduce(
    (latest, step) => Math.max(latest, step.start ?? latest, step.end ?? latest),
    end ?? start,
  );

  // Less than a tenth of a second is a missing timestamp, not a measurement.
  return last - start >= 100 ? last - start : undefined;
}

/**
 * Groups a turn's steps into runs and decides how each step shows: the newest step of the live run
 * whole, the last few as lines, and the older ones held behind a counter. A pinned step waits for
 * the user or for its subagents, so it always shows whole.
 *
 * @param items the turn's items
 * @param isActive whether the turn is still running
 * @param pinned keys of the steps that must stay whole
 * @returns each step's placement by key
 */
export function layoutWork(
  items: readonly WorkItem[],
  isActive: boolean,
  pinned: ReadonlySet<string>,
): ReadonlyMap<string, StepPlacement> {
  const placements = new Map<string, StepPlacement>();

  // Close the collected steps into one run and place each of them.
  const place = (steps: readonly WorkStepItem[], end: number | undefined, isLive: boolean) => {
    // One hidden step would take as much room as its counter, so only two or more are held.
    const older = steps.slice(0, -SHOWN_STEPS).filter((step) => !pinned.has(step.key));
    const run: WorkRun = {
      id: steps[0]!.key,
      held: older.length > 1 ? older : [],
      isLive,
      durationMs: isLive ? undefined : runDuration(steps, end),
    };
    const held = new Set(run.held);
    steps.forEach((step, index) => {
      const previous = steps[index - 1];
      const isLast = index === steps.length - 1;
      placements.set(step.key, {
        run,
        isFirst: index === 0,
        isLast,
        isHeld: held.has(step),
        isWhole: pinned.has(step.key) || (isLive && isLast),
        joinsPrevious: step.isThought && previous?.isThought === true,
        isPreviousHeld: previous !== undefined && held.has(previous),
        joinsNext: step.isThought && steps[index + 1]?.isThought === true,
      });
    });
  };

  // Every break closes the run before it; only a run nothing follows can be live.
  let steps: WorkStepItem[] = [];
  for (const item of items) {
    if (item.kind === "step") {
      steps.push(item);
    } else if (steps.length > 0) {
      place(steps, item.start, false);
      steps = [];
    }
  }
  if (steps.length > 0) {
    place(steps, undefined, isActive);
  }

  return placements;
}

/**
 * Spells a run's time, with tenths below a minute.
 *
 * @param ms the time in milliseconds
 * @returns the time, such as "8.2s" or "1m12s"
 */
export function formatWorkTime(ms: number): string {
  return ms < 59_950 ? `${(ms / 1000).toFixed(1)}s` : formatDuration(ms);
}
