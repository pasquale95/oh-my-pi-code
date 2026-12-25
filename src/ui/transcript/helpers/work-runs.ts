// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ActiveToolSnapshot } from "../../../protocol/host-state";
import type { ToolResultMessage, WireMessage } from "../../../protocol/omp";
import { formatDuration } from "../../composer/hooks/use-loop-limit";
import { startedJobs, waitReport, type WaitReport } from "./background-jobs";
import { toolIcon } from "./tool-icons";

// Steps a run shows before it holds the older ones back.
const SHOWN_STEPS = 5;

const NO_STEPS: ReadonlySet<string> = new Set();

/** One tool call or thought of the agent. */
interface WorkStepItem {
  readonly kind: "step";
  // The tool call id, or the thought's place in its message.
  readonly key: string;
  // The reasoning text, present only for a thought omp lets us read.
  readonly thought?: string;
  // The codicon that marks the step.
  readonly icon: string;
  // Ids of the background jobs the call started, absent when it started none.
  readonly jobs?: readonly string[];
  // What a wait tells about its jobs, absent for every other step and for a failed wait.
  readonly wait?: WaitReport;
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
}

/** A turn's items once its waits stand under the steps they belong to. */
interface FoldedWork {
  readonly items: readonly WorkItem[];
  // Keys of the waits another step stands for, which draw nothing themselves.
  readonly folded: ReadonlySet<string>;
  // Keys of the steps whose jobs the agent waits for right now.
  readonly awaited: ReadonlySet<string>;
}

/** Thoughts that follow each other, shown as one step under the key of the first. */
export interface ThoughtBlock {
  // The text of each thought, without blank ones.
  readonly texts: readonly string[];
  // Whether the last thought is still being written.
  readonly isRunning: boolean;
  // Whether it is the newest thing in a running turn, so another thought may still join it.
  readonly isNewest: boolean;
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
 * @param activeTools running calls by id, which say what a running wait is for
 * @returns the message's steps and breaks in display order
 */
export function messageWorkItems(
  rowKey: string,
  message: WireMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
  activeTools?: ReadonlyMap<string, ActiveToolSnapshot>,
): WorkItem[] {
  // A result without its call stands as a step of its own.
  if (message.role === "toolResult") {
    return [
      {
        kind: "step",
        key: message.toolCallId,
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
      case "redactedThinking":
        return [{ kind: "step", key: thoughtKey(rowKey, index), icon: "thinking", start }];
      case "thinking":
        return [
          {
            kind: "step",
            key: thoughtKey(rowKey, index),
            thought: part.thinking,
            icon: "thinking",
            start,
          },
        ];
      case "toolCall": {
        const result = toolResults.get(part.id);

        return [
          {
            kind: "step",
            key: part.id,
            icon: toolIcon(part.name, part.arguments),
            jobs: startedJobs(result),
            wait:
              part.name === "wait"
                ? waitReport(result, activeTools?.get(part.id)?.partialResult)
                : undefined,
            start,
            end: result?.timestamp,
          },
        ];
      }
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
 * Reports whether two item lists lead to the same runs, so an unchanged turn keeps its layout. A
 * thought's text may differ, because it never moves a step.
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
        (item.thought === undefined) === (other.thought === undefined) &&
        item.icon === other.icon &&
        String(item.jobs) === String(other.jobs) &&
        String(item.wait?.jobs) === String(other.wait?.jobs) &&
        item.wait?.isOpen === other.wait?.isOpen &&
        item.start === other.start &&
        item.end === other.end
      );
    })
  );
}

/**
 * Puts waits under the steps they belong to. A wait for jobs the tool call before it started is part
 * of that call, and so is one sent together with the call, unless it is for other jobs. A wait that
 * brought nothing new gives way to the next one. Thoughts in between do not matter, but an answer does.
 *
 * @param items the turn's items
 * @param pinned keys of the steps that must stay whole, which never fold
 * @returns the remaining items, with the time of the folded waits added to the steps that stand for them
 */
export function foldWaits(items: readonly WorkItem[], pinned: ReadonlySet<string>): FoldedWork {
  const shown: WorkItem[] = [];
  const folded = new Set<string>();
  const awaited = new Set<string>();
  for (const item of items) {
    if (item.kind === "break" || !item.wait || pinned.has(item.key)) {
      shown.push(item);
      continue;
    }

    // Look for the call before the wait, past any thoughts.
    const { jobs, isOpen } = item.wait;
    const index = shown.findLastIndex(
      (other) => other.kind === "break" || other.icon !== "thinking",
    );
    const previous = shown[index];
    const call = previous?.kind === "step" ? previous : undefined;

    // The call that started the jobs already shows them; until omp names the jobs, assume they are its own.
    // A call sent with the wait may not be in the background yet, or may end without going there.
    const { jobs: started } = call ?? {};
    const isTogether = !call?.wait && call?.start !== undefined && call.start === item.start;
    const isOwn =
      jobs.length > 0
        ? started !== undefined && jobs.every((id) => started.includes(id))
        : isOpen && (started !== undefined || isTogether);
    if (call && isOwn) {
      shown[index] = { ...call, end: item.end };
      folded.add(item.key);
      if (item.end === undefined) {
        awaited.add(call.key);
      }
      continue;
    }

    // An earlier wait that brought nothing new becomes part of this one.
    if (call?.wait?.isOpen && call.end !== undefined && !pinned.has(call.key)) {
      shown.splice(index, 1);
      folded.add(call.key);
      shown.push({ ...item, start: call.start });
    } else {
      shown.push(item);
    }
  }

  return { items: shown, folded, awaited };
}

/**
 * Reports whether an item is a thought right after another thought.
 *
 * @param items the turn's items
 * @param index the item's position
 * @returns true when the item belongs to the block of the thought before it
 */
function continuesThought(items: readonly WorkItem[], index: number): boolean {
  const item = items[index];
  const previous = items[index - 1];

  return (
    item?.kind === "step" &&
    item.thought !== undefined &&
    previous?.kind === "step" &&
    previous.thought !== undefined
  );
}

/**
 * Joins thoughts that follow each other, also across messages, into blocks. Unchanged blocks keep
 * their identity, so new text renders only the block it belongs to.
 *
 * @param items the turn's items
 * @param isActive whether the turn is still running
 * @param running keys of the steps under way right now
 * @param previous the blocks of the last render
 * @returns each block by the key of its first thought, or the previous map when nothing changed
 */
export function joinThoughts(
  items: readonly WorkItem[],
  isActive: boolean,
  running = NO_STEPS,
  previous?: ReadonlyMap<string, ThoughtBlock>,
): ReadonlyMap<string, ThoughtBlock> {
  const blocks = new Map<string, ThoughtBlock>();
  let isChanged = false;
  for (let first = 0; first < items.length; first++) {
    const item = items[first]!;
    if (item.kind !== "step" || item.thought === undefined) {
      continue;
    }

    // Collect the thoughts up to the next tool call or break.
    const texts = [item.thought];
    let last = item;
    while (continuesThought(items, first + 1)) {
      last = items[++first] as WorkStepItem;
      texts.push(last.thought!);
    }
    const known = previous?.get(item.key);
    const block: ThoughtBlock = {
      texts: texts.filter((text) => text.trim()),
      isRunning: running.has(last.key),
      isNewest: isActive && first === items.length - 1,
    };

    // Keep the known block when it says the same.
    const isSame =
      known !== undefined &&
      known.isRunning === block.isRunning &&
      known.isNewest === block.isNewest &&
      known.texts.length === block.texts.length &&
      known.texts.every((text, index) => text === block.texts[index]);
    isChanged ||= !isSame;
    blocks.set(item.key, isSame ? known : block);
  }

  return previous && !isChanged && previous.size === blocks.size ? previous : blocks;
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
 * the user or for its subagents, so it always shows whole. A running step may fold to a line, but is
 * never held, even when an answer or a notice already ended its run. Thoughts that follow each other
 * are one step.
 *
 * @param items the turn's items
 * @param isActive whether the turn is still running
 * @param pinned keys of the steps that must stay whole
 * @param running keys of the steps under way right now
 * @returns each step's placement by key
 */
export function layoutWork(
  items: readonly WorkItem[],
  isActive: boolean,
  pinned: ReadonlySet<string>,
  running = NO_STEPS,
): ReadonlyMap<string, StepPlacement> {
  const placements = new Map<string, StepPlacement>();

  // Close the collected steps into one run and place each of them.
  const place = (steps: readonly WorkStepItem[], end: number | undefined, isLive: boolean) => {
    // One hidden step would take as much room as its counter, so only two or more are held.
    const older = steps
      .slice(0, -SHOWN_STEPS)
      .filter((step) => !pinned.has(step.key) && !running.has(step.key));
    const run: WorkRun = {
      id: steps[0]!.key,
      held: older.length > 1 ? older : [],
      isLive,
      durationMs: isLive ? undefined : runDuration(steps, end),
    };
    const held = new Set(run.held);
    steps.forEach((step, index) => {
      const isLast = index === steps.length - 1;
      placements.set(step.key, {
        run,
        isFirst: index === 0,
        isLast,
        isHeld: held.has(step),
        isWhole: pinned.has(step.key) || (isLive && isLast),
      });
    });
  };

  // Every break closes the run before it; only a run nothing follows can be live.
  let steps: WorkStepItem[] = [];
  for (const [index, item] of items.entries()) {
    if (continuesThought(items, index)) {
      steps.push({ ...steps.pop()!, end: item.start });
    } else if (item.kind === "step") {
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
