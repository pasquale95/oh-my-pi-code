// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { paneConversationIds } from "../../protocol/pane-tree";
import type { HostMessage, Layout, WebviewIntent } from "../../protocol/webview-messages";
import { HostStore } from "./store";

/**
 * Keeps one host store per conversation the layout shows, and delivers each
 * envelope to the store it names so no conversation sees another's updates.
 */
export class ConversationStores {
  readonly #stores = new Map<string, HostStore>();

  /**
   * Creates an empty set of stores.
   *
   * @param post sends an intent to the host
   */
  constructor(private readonly post: (intent: WebviewIntent) => void) {}

  /**
   * Finds the store of a conversation.
   *
   * @param conversationId the conversation identity
   * @returns the store, or undefined when the layout does not show the conversation
   */
  get(conversationId: string): HostStore | undefined {
    return this.#stores.get(conversationId);
  }

  /**
   * Applies a layout or routes an envelope; other messages belong to the window.
   *
   * @param message the message received from the host
   */
  handleMessage(message: HostMessage): void {
    if (message.kind === "layout") {
      this.#sync(message.layout);
    } else if (message.kind === "conversation") {
      // An envelope for a conversation the layout never listed is dropped.
      this.#stores.get(message.conversationId)?.handleMessage(message.message);
    }
  }

  /**
   * Asks the host to show a tab.
   *
   * @param tabId identity of the tab to show
   */
  selectTab(tabId: string): void {
    this.post({ kind: "selectTab", tabId });
  }

  /**
   * Asks the host to close a tab; the host decides whether to confirm first.
   *
   * @param tabId identity of the tab to close
   */
  closeTab(tabId: string): void {
    this.post({ kind: "closeTab", tabId });
  }

  /**
   * Asks the host to save where a split divides its panes.
   *
   * @param tabId identity of the tab that holds the split
   * @param splitId identity of the split
   * @param ratio the share of the split the first pane takes
   */
  resizePane(tabId: string, splitId: string, ratio: number): void {
    this.post({ kind: "resizePane", tabId, splitId, ratio });
  }

  /**
   * Releases every store when the page goes away.
   */
  dispose(): void {
    for (const store of this.#stores.values()) {
      store.dispose();
    }
    this.#stores.clear();
  }

  /**
   * Creates stores for new conversations and disposes those that left the layout.
   *
   * @param layout the layout that decides which conversations exist
   */
  #sync(layout: Layout): void {
    const shown = new Set(layout.tabs.flatMap((tab) => paneConversationIds(tab.root)));

    // Close stores of conversations the host closed.
    for (const [id, store] of this.#stores) {
      if (!shown.has(id)) {
        store.dispose();
        this.#stores.delete(id);
      }
    }
    // Open a store, wrapping its intents in the conversation's envelope, for each new one.
    for (const id of shown) {
      if (!this.#stores.has(id)) {
        this.#stores.set(
          id,
          new HostStore((intent) =>
            this.post({ kind: "conversation", conversationId: id, intent }),
          ),
        );
      }
    }
  }
}
