// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { resolve } from "node:path";
import type { SessionSelectionPort } from "../ports/session-selection";
import { paneConversationIds } from "../protocol/pane-tree";
import type { Layout, Pane, Tab } from "../protocol/webview-messages";

/** What is saved for the workspace: the tabs and the session file each conversation had open. */
export interface SavedChatRecord {
  layout: Layout;
  sessionFiles: Record<string, string>;
}

// A stored record is untyped: every field is checked before it is trusted.
interface StoredRecord {
  layout?: { tabs?: unknown; selectedTabId?: unknown } | null;
  sessionFiles?: Record<string, unknown> | null;
}

// A stored pane or tab with any field possibly missing or of the wrong type.
type StoredNode = Partial<Record<string, unknown>> | null | undefined;

/**
 * Reads a stored pane tree. The tree is valid only as a whole: every node is a conversation or a
 * split of two valid panes with a ratio from 0 to 1, and no conversation or split appears twice,
 * which also rules out a node that contains itself.
 *
 * @param stored the stored pane
 * @param conversationIds the conversations already used in the record, extended with this tree's
 * @param splitIds the splits already used in the record, extended with this tree's
 * @returns the pane, or undefined when any part of it is invalid
 */
function readPane(
  stored: unknown,
  conversationIds: Set<string>,
  splitIds: Set<string>,
): Pane | undefined {
  const node = stored as StoredNode;
  if (typeof node !== "object" || node === null) {
    return undefined;
  }
  if (node.kind === "conversation") {
    const { conversationId } = node;
    if (typeof conversationId !== "string" || conversationIds.has(conversationId)) {
      return undefined;
    }
    conversationIds.add(conversationId);

    return { kind: "conversation", conversationId };
  }
  const { id, direction, ratio } = node;
  if (
    node.kind !== "split" ||
    typeof id !== "string" ||
    splitIds.has(id) ||
    (direction !== "right" && direction !== "down") ||
    typeof ratio !== "number" ||
    !(ratio >= 0 && ratio <= 1)
  ) {
    return undefined;
  }
  splitIds.add(id);
  const first = readPane(node.first, conversationIds, splitIds);
  const second = first && readPane(node.second, conversationIds, splitIds);

  return first && second ? { kind: "split", id, direction, ratio, first, second } : undefined;
}

/**
 * Keeps the saved layout and the session file of every conversation as one record that is
 * rewritten whole, so conversations updating at once never overwrite each other.
 */
export class SavedChat {
  // The layout saved by an earlier window, or undefined when there is no valid one.
  readonly restored: Layout | undefined;
  #layout: Layout | undefined;
  readonly #files = new Map<string, string>();
  // Session files a running switch is heading to, each with the latest claim made for it.
  readonly #claims = new Map<string, { readonly conversationId: string }>();

  /**
   * Reads a stored record. An invalid or empty one is ignored, and a session file listed by
   * more than one conversation stays with the first.
   *
   * @param stored the value found in the workspace state
   * @param write persists a record
   */
  constructor(
    stored: unknown,
    private readonly write: (record: SavedChatRecord) => PromiseLike<void>,
  ) {
    const { layout, sessionFiles } = (stored ?? {}) as StoredRecord;
    const tabs: Tab[] = [];
    const tabIds = new Set<string>();
    const conversationIds = new Set<string>();
    const splitIds = new Set<string>();
    const rawTabs: unknown = layout?.tabs;
    for (const rawTab of Array.isArray(rawTabs) ? (rawTabs as StoredNode[]) : []) {
      const id = rawTab?.id;
      const root = readPane(rawTab?.root, conversationIds, splitIds);
      if (typeof id !== "string" || tabIds.has(id) || !root) {
        return;
      }
      tabIds.add(id);
      // A focused pane that no longer exists falls back to the first.
      const leaves = paneConversationIds(root);
      const focused = rawTab?.focusedConversationId;
      tabs.push({
        id,
        root,
        focusedConversationId: leaves.find((leaf) => leaf === focused) ?? leaves[0]!,
      });
    }
    if (tabs.length === 0) {
      return;
    }
    const selectedTabId = tabIds.has(layout?.selectedTabId as string)
      ? (layout?.selectedTabId as string)
      : tabs[0]!.id;
    this.#layout = this.restored = { tabs, selectedTabId };

    // A session file is open in one pane only; later panes naming it start fresh.
    const taken = new Set<string>();
    for (const conversationId of tabs.flatMap(({ root }) => paneConversationIds(root))) {
      const file = sessionFiles?.[conversationId];
      if (typeof file === "string" && !taken.has(file)) {
        taken.add(file);
        this.#files.set(conversationId, file);
      }
    }
  }

  /**
   * Gives one conversation access to its own session file entry.
   *
   * @param conversationId identity of the conversation
   * @returns the selection store the conversation's runtime resumes from and saves to
   */
  selection(conversationId: string): SessionSelectionPort {
    return {
      get: () => this.#files.get(conversationId),
      update: (file) => {
        if (file === undefined) {
          this.#files.delete(conversationId);
        } else {
          this.#files.set(conversationId, file);
        }

        return this.#save();
      },
    };
  }

  /**
   * Chooses the session file a conversation resumes from before it starts.
   *
   * @param conversationId identity of the conversation
   * @param sessionFile the session file to resume
   */
  seed(conversationId: string, sessionFile: string): void {
    this.#files.set(conversationId, sessionFile);
  }

  /**
   * Finds the conversation that has a session file open or is switching to it.
   *
   * @param sessionFile the session file to look for
   * @param except a conversation that does not count as holding it
   * @returns the identity of another conversation holding it, if any
   */
  owner(sessionFile: string, except?: string): string | undefined {
    // Equivalent spellings of one path, such as `/s/./a.jsonl` and `/s/a.jsonl`, are one file.
    const target = resolve(sessionFile);
    const claimant = this.#claims.get(target)?.conversationId;
    if (claimant !== undefined && claimant !== except) {
      return claimant;
    }
    for (const [conversationId, file] of this.#files) {
      if (resolve(file) === target && conversationId !== except) {
        return conversationId;
      }
    }

    return undefined;
  }

  /**
   * Marks a session file as taken by a conversation whose switch to it is still running, so
   * no other tab opens it before the switch lands.
   *
   * @param sessionFile the session file being switched to
   * @param conversationId the conversation switching
   * @returns releases the claim once the switch settled
   */
  claim(sessionFile: string, conversationId: string): () => void {
    // Each claim is its own token, so an earlier switch settling never frees a later one.
    const key = resolve(sessionFile);
    const token = { conversationId };
    this.#claims.set(key, token);

    return () => {
      if (this.#claims.get(key) === token) {
        this.#claims.delete(key);
      }
    };
  }

  /**
   * Saves a layout. Conversations whose tab is gone lose their session file entry.
   *
   * @param layout the tabs and selection to save
   * @returns a promise that settles when the record is saved
   */
  saveLayout(layout: Layout): PromiseLike<void> {
    this.#layout = layout;

    return this.#save();
  }

  /**
   * Writes the whole record, dropping entries of conversations that have no tab.
   *
   * @returns a promise that settles when the record is saved
   */
  #save(): PromiseLike<void> {
    if (!this.#layout) {
      return Promise.resolve();
    }
    const open = new Set(this.#layout.tabs.flatMap(({ root }) => paneConversationIds(root)));
    for (const conversationId of this.#files.keys()) {
      if (!open.has(conversationId)) {
        this.#files.delete(conversationId);
      }
    }

    return this.write({ layout: this.#layout, sessionFiles: Object.fromEntries(this.#files) });
  }
}
