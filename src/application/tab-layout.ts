// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { randomUUID } from "node:crypto";
import { MAX_PANE_RATIO, MIN_PANE_RATIO, paneConversationIds } from "../protocol/pane-tree";
import type { Layout, Pane, Tab } from "../protocol/webview-messages";
import type { Conversation, ConversationRegistry } from "./conversation-registry";
import {
  closeTarget,
  neighbour,
  removeLeaf,
  resizeSplit,
  splitLeaf,
  type FocusMove,
} from "./pane-tree";
import type { SavedChat } from "./saved-chat";

/**
 * Owns what the chat view shows: the tabs in order, the selected one, and each tab's pane tree
 * and focused pane. The selected tab's focused pane is the registry's focused conversation, and
 * every change is posted so the webview only draws what the host decided.
 */
export class TabLayout {
  #tabs: Tab[] = [];
  #selectedTabId = "";
  // When each pane was last focused, so a move into a subtree lands on the pane used last there.
  // It lives as long as the window and is never saved.
  readonly #recency = new Map<string, number>();
  #clock = 0;

  /**
   * Creates an empty layout over a registry.
   *
   * @param registry owns the conversations the tabs show
   * @param post delivers the layout to the webview after each change
   * @param saved keeps the layout and session files for the next window
   */
  constructor(
    private readonly registry: ConversationRegistry,
    private readonly post: (layout: Layout) => void,
    private readonly saved: SavedChat,
  ) {}

  /**
   * The tabs and the selected one.
   *
   * @returns the current layout
   */
  get layout(): Layout {
    return { tabs: this.#tabs, selectedTabId: this.#selectedTabId };
  }

  /**
   * Opens a conversation in a new last tab and selects it. The caller starts its runtime.
   *
   * @param sessionFile the session file the conversation resumes; omitted for a fresh session
   * @returns the new conversation
   */
  open(sessionFile?: string): Conversation {
    const conversation = this.#add(sessionFile);
    this.#publish(conversation);

    return conversation;
  }

  /**
   * Recreates the saved tabs with their pane trees, conversation ids and focused panes, in
   * order, and selects the saved tab. The caller starts the conversations; each resumes its
   * saved session file.
   *
   * @returns the recreated conversations of every pane, empty when nothing valid was saved
   */
  restore(): Conversation[] {
    const saved = this.saved.restored;
    if (!saved) {
      return [];
    }
    const conversations = saved.tabs
      .flatMap(({ root }) => paneConversationIds(root))
      .map((id) => this.registry.create(id));
    // Each restored focused pane counts as its tab's last-focused pane for later moves and closes.
    for (const { focusedConversationId } of saved.tabs) {
      this.#recency.set(focusedConversationId, ++this.#clock);
    }
    this.#tabs = [...saved.tabs];
    this.#select(this.#tabs.find(({ id }) => id === saved.selectedTabId)!);
    this.#publish();

    return conversations;
  }

  /**
   * Shows the pane that already has a session file open, so no second pane opens it.
   *
   * @param sessionFile the session file about to be opened
   * @param requester the conversation asking to switch, which holding the file itself does not block
   * @returns true when another pane holds it and was shown instead
   */
  showOpenSession(sessionFile: string, requester?: string): boolean {
    const conversationId = this.saved.owner(sessionFile, requester);
    if (conversationId === undefined) {
      return false;
    }
    this.show(conversationId);

    return true;
  }

  /**
   * Reports whether any pane has a session file open or is switching to it.
   *
   * @param sessionFile the session file to look for
   * @returns true when a pane holds it
   */
  holdsSession(sessionFile: string): boolean {
    return this.saved.owner(sessionFile) !== undefined;
  }

  /**
   * Reserves a session file for a conversation that is switching to it, so the guard keeps
   * other panes off it until the switch settles.
   *
   * @param sessionFile the session file being switched to
   * @param conversationId the conversation switching
   * @returns releases the reservation
   */
  claimSession(sessionFile: string, conversationId: string): () => void {
    return this.saved.claim(sessionFile, conversationId);
  }

  /**
   * Shows a tab, with the pane it last focused. An unknown or already selected tab changes nothing.
   *
   * @param tabId identity of the tab to show
   */
  select(tabId: string): void {
    const tab = this.#tabs.find(({ id }) => id === tabId);
    if (!tab || tabId === this.#selectedTabId) {
      return;
    }
    this.#select(tab);
    this.#publish();
  }

  /**
   * Brings a conversation on screen: shows the tab that holds it and focuses its pane, also
   * when that tab is already shown.
   *
   * @param conversationId identity of the conversation to bring on screen
   */
  show(conversationId: string): void {
    const tab = this.#tabOf(conversationId);
    if (!tab) {
      return;
    }
    const refocus = tab.focusedConversationId !== conversationId;
    if (!refocus && tab.id === this.#selectedTabId) {
      return;
    }
    this.#select(refocus ? this.#update(tab, { focusedConversationId: conversationId }) : tab);
    this.#publish();
  }

  /**
   * Records that a pane has the focus, as the page reports when a pane is clicked or typed in.
   * The tab keeps it for when the tab is shown again, and the selected tab does not change. An
   * unknown conversation or a pane that already has the focus changes nothing.
   *
   * @param conversationId identity of the focused pane's conversation
   */
  focus(conversationId: string): void {
    const tab = this.#tabOf(conversationId);
    if (!tab || tab.focusedConversationId === conversationId) {
      return;
    }
    this.#update(tab, { focusedConversationId: conversationId });
    this.#publish();
  }

  /**
   * Moves the focus of the selected tab to the pane in a direction. The move follows the tree,
   * not pixels: it goes up to the nearest split in that direction that the focused pane is on
   * the leaving side of, then down the other side to the pane focused last there, else the
   * nearest one.
   *
   * @param direction where the focus goes
   * @returns the conversation that now has the focus, or undefined at the edge of the tab
   */
  moveFocus(direction: FocusMove): string | undefined {
    const tab = this.#tabs.find(({ id }) => id === this.#selectedTabId);
    const target = tab && neighbour(tab.root, tab.focusedConversationId, direction, this.#recency);
    if (!tab || target === undefined) {
      return undefined;
    }
    this.#update(tab, { focusedConversationId: target });
    this.#publish();

    return target;
  }

  /**
   * Splits the pane of a conversation. The new pane holds a fresh conversation that starts in
   * the folder the split pane works in, local or virtual like it, takes the focus, and sits second
   * at an even ratio. The caller starts its runtime.
   *
   * @param conversationId identity of the conversation whose pane is split; an unknown one changes nothing
   * @param direction `right` puts the new pane beside it, `down` below it
   * @returns the new conversation, or undefined when nothing was split
   */
  split(conversationId: string, direction: "right" | "down"): Conversation | undefined {
    const tab = this.#tabOf(conversationId);
    const source = this.registry.get(conversationId);
    if (!tab || !source || (direction !== "right" && direction !== "down")) {
      return undefined;
    }

    // The folder is chosen when the conversation is built, before its runtime reads it.
    const conversation = this.registry.create(undefined, {
      path: source.workspace.workingFolder,
      isLocal: source.workspace.isWorkingFolderLocal,
    });
    this.#update(tab, {
      root: splitLeaf(tab.root, conversationId, direction, randomUUID(), conversation.id),
      focusedConversationId: conversation.id,
    });
    this.#publish(conversation);

    return conversation;
  }

  /**
   * Closes one pane and disposes its conversation. The sibling takes the pane's place. Closing
   * the focused pane focuses the sibling's pane used last, else its nearest one; closing another
   * pane keeps the focus. Closing the only pane of a tab closes the tab.
   *
   * @param conversationId identity of the conversation whose pane is closed; an unknown one changes nothing
   * @returns the conversation opened in place of the last tab, which the caller starts
   */
  closePane(conversationId: string): Conversation | undefined {
    const tab = this.#tabOf(conversationId);
    if (!tab) {
      return undefined;
    }
    const root = removeLeaf(tab.root, conversationId);
    if (!root) {
      return this.close(tab.id);
    }
    const focused =
      tab.focusedConversationId === conversationId
        ? closeTarget(tab.root, conversationId, this.#recency)!
        : tab.focusedConversationId;
    this.#dispose(conversationId);
    this.#update(tab, { root, focusedConversationId: focused });
    this.#publish();

    return undefined;
  }

  /**
   * Closes a tab and disposes the conversation of every pane in it. Closing the selected tab
   * selects its right neighbour, else its left; closing an unselected tab keeps the selection;
   * closing the last tab opens a fresh one in its place.
   *
   * @param tabId identity of the tab to close; an unknown id changes nothing
   * @returns the conversation opened in place of the last tab, which the caller starts
   */
  close(tabId: string): Conversation | undefined {
    const index = this.#tabs.findIndex(({ id }) => id === tabId);
    const closed = this.#tabs[index];
    if (!closed) {
      return undefined;
    }
    this.#tabs = this.#tabs.filter((tab) => tab !== closed);
    for (const conversationId of paneConversationIds(closed.root)) {
      this.#dispose(conversationId);
    }

    // An empty strip is never shown: the last tab is replaced by a fresh one.
    let replacement: Conversation | undefined;
    if (this.#tabs.length === 0) {
      replacement = this.#add();
    } else if (closed.id === this.#selectedTabId) {
      this.#select(this.#tabs[index] ?? this.#tabs[index - 1]!);
    }
    this.#publish(replacement);

    return replacement;
  }

  /**
   * Sets where a split divides its two panes. A ratio that is not a number from 10% to 90%
   * changes nothing.
   *
   * @param tabId identity of the tab that holds the split
   * @param splitId identity of the split to resize
   * @param ratio the share of the split the first pane takes
   */
  resize(tabId: string, splitId: string, ratio: number): void {
    const tab = this.#tabs.find(({ id }) => id === tabId);
    if (!tab || !Number.isFinite(ratio) || ratio < MIN_PANE_RATIO || ratio > MAX_PANE_RATIO) {
      return;
    }
    const root = resizeSplit(tab.root, splitId, ratio);
    if (root === tab.root) {
      return;
    }
    this.#update(tab, { root });
    this.#publish();
  }

  /**
   * Posts the layout, then every conversation's complete state, for a page that just became ready.
   */
  publishAll(): void {
    this.post(this.layout);
    for (const { runtime } of this.registry.all()) {
      runtime.resendSnapshot();
    }
  }

  /**
   * Posts the layout, then the state of a conversation the page has not seen: the page
   * ignores messages for conversations the layout does not list yet.
   *
   * @param opened a conversation created since the last layout was posted
   */
  #publish(opened?: Conversation): void {
    this.post(this.layout);
    void this.saved.saveLayout(this.layout);
    opened?.runtime.resendSnapshot();
  }

  /**
   * Creates a conversation in a new last tab and selects it without posting.
   *
   * @param sessionFile the session file the conversation resumes, if any
   * @returns the new conversation
   */
  #add(sessionFile?: string): Conversation {
    const conversation = this.registry.create();
    if (sessionFile) {
      this.saved.seed(conversation.id, sessionFile);
    }
    const root: Pane = { kind: "conversation", conversationId: conversation.id };
    const tab: Tab = { id: randomUUID(), root, focusedConversationId: conversation.id };
    this.#tabs = [...this.#tabs, tab];
    this.#select(tab);

    return conversation;
  }

  /**
   * Selects a tab and focuses its focused pane's conversation, without posting.
   *
   * @param tab the tab to select
   */
  #select(tab: Tab): void {
    this.#selectedTabId = tab.id;
    this.registry.focus(tab.focusedConversationId);
  }

  /**
   * Replaces a tab with a changed copy, without posting. A pane that takes the focus is
   * remembered as the latest, and the registry follows the focus of the selected tab.
   *
   * @param tab the tab to change
   * @param changes the new pane tree and the new focused pane, as far as they change
   * @returns the changed tab
   */
  #update(tab: Tab, changes: Partial<Pick<Tab, "root" | "focusedConversationId">>): Tab {
    const updated = { ...tab, ...changes };
    this.#tabs = this.#tabs.map((candidate) => (candidate === tab ? updated : candidate));
    if (changes.focusedConversationId !== undefined) {
      this.#recency.set(changes.focusedConversationId, ++this.#clock);
    }
    if (updated.id === this.#selectedTabId) {
      this.registry.focus(updated.focusedConversationId);
    }

    return updated;
  }

  /**
   * Disposes a conversation and forgets when it was focused.
   *
   * @param conversationId identity of the conversation
   */
  #dispose(conversationId: string): void {
    this.registry.close(conversationId);
    this.#recency.delete(conversationId);
  }

  /**
   * Finds the tab that holds a conversation in any of its panes.
   *
   * @param conversationId identity of the conversation
   * @returns the tab, or undefined when no tab shows it
   */
  #tabOf(conversationId: string): Tab | undefined {
    return this.#tabs.find(({ root }) => paneConversationIds(root).includes(conversationId));
  }
}
