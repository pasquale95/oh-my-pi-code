// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { MessageEntry, SessionEntry } from "../../../protocol/omp";

/**
 * The protocol's custom-message entry, including advisor display metadata.
 */
type CustomMessageEntry = Extract<SessionEntry, { type: "custom_message" }>;

/**
 * One visible historical row, without rendering or mounted-row identity decisions.
 */
type TranscriptTurnRow =
  | {
      // A regular message that is not represented by an existing tool card.
      kind: "message";
      // The original protocol entry, preserved by reference.
      entry: MessageEntry;
      // Position in the original input, used to resolve current-turn lifecycle.
      index: number;
    }
  | {
      // A consecutive run of displayed advisor custom messages.
      kind: "advisor";
      // Original entries in protocol order; hidden entries and other events end the run.
      entries: readonly CustomMessageEntry[];
    }
  | {
      // The card for a compaction or handoff that replaced earlier history.
      kind: "compaction";
      // The original protocol entry, preserved by reference.
      entry: CustomMessageEntry;
    }
  | {
      // A notice the extension added outside the conversation, such as a command's reply.
      kind: "notice";
      // The original protocol entry, preserved by reference.
      entry: CustomMessageEntry;
    }
  | {
      // A divider where a loop or a goal changed.
      kind: "divider";
      // The original protocol entry, preserved by reference.
      entry: CustomMessageEntry;
    }
  | {
      // The control where shown earlier history ends and the messages the agent remembers begin.
      kind: "earlier";
    };

/**
 * One user prompt and its following visible operations, or the initial unprompted history.
 */
export interface TranscriptTurn {
  // The prompt entry id, or "history" for the initial unprompted turn.
  id: string;
  // The user entry starting this turn; absent for initial history.
  prompt?: MessageEntry;
  // Visible message rows and consecutive advisor groups in protocol order.
  rows: TranscriptTurnRow[];
  // Whether the earlier-history control sits before this turn's prompt.
  earlierBefore?: boolean;
}

/**
 * Groups historical entries without selecting rendering, memoization, or row keys.
 *
 * @param entries Complete historical session entries in protocol order; message indexes refer to this array.
 * @param renderedToolCallIds Tool calls already represented by tool cards, whose result messages must be omitted.
 * @param earlierBeforeEntryId Entry whose first visible row the earlier-history control precedes, when it is placed in the timeline.
 * @returns Initial history followed by one turn per user message, preserving visible order and advisor boundaries.
 */
export function groupTranscriptTurns(
  entries: readonly SessionEntry[],
  renderedToolCallIds: ReadonlySet<string>,
  earlierBeforeEntryId?: string,
): TranscriptTurn[] {
  // Keep unprompted history, even when the first entry immediately starts a user turn.
  const turns: TranscriptTurn[] = [{ id: "history", rows: [] }];
  let turn = turns[0]!;

  // The control lands before the first visible row at or after the marked entry.
  let controlPending = false;
  const pushRow = (row: TranscriptTurnRow) => {
    if (controlPending) {
      turn.rows.push({ kind: "earlier" });
      controlPending = false;
    }
    turn.rows.push(row);
  };

  // Consume advisor runs from the original sequence so omitted events still separate groups.
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    if (entry.id === earlierBeforeEntryId) {
      controlPending = true;
    }
    if (entry.type === "custom_message" && entry.customType === "compaction") {
      pushRow({ kind: "compaction", entry });
      continue;
    }
    if (
      entry.type === "custom_message" &&
      (entry.customType === "loop" || entry.customType === "goal")
    ) {
      pushRow({ kind: "divider", entry });
      continue;
    }
    if (entry.type === "custom_message" && entry.customType === "notice") {
      pushRow({ kind: "notice", entry });
      continue;
    }
    if (entry.type === "custom_message" && entry.customType === "advisor" && entry.display) {
      const advisors: CustomMessageEntry[] = [entry];
      while (index + 1 < entries.length) {
        const next = entries[index + 1]!;
        if (next.type !== "custom_message" || next.customType !== "advisor" || !next.display) {
          break;
        }
        advisors.push(next);
        index++;
      }
      pushRow({ kind: "advisor", entries: advisors });
      continue;
    }

    // Tool cards own correlated results; other nonmessage events have no visible row.
    if (
      entry.type !== "message" ||
      (entry.message.role === "toolResult" && renderedToolCallIds.has(entry.message.toolCallId))
    ) {
      continue;
    }

    // User messages become prompts, while all other visible messages retain their source index.
    if (entry.message.role === "user") {
      turn = {
        id: entry.id,
        prompt: entry,
        rows: [],
        earlierBefore: controlPending || undefined,
      };
      controlPending = false;
      turns.push(turn);
    } else {
      pushRow({ kind: "message", entry, index });
    }
  }
  return turns;
}
