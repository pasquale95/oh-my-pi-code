// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type * as vscode from "vscode";
import { errorMessage } from "../protocol/errors";
import type { Disposable } from "../protocol/omp";
import type { VscodeChatViewAdapter } from "./chat-view";
import type { OutputChannelLoggerAdapter } from "./output-channel-logger";
import type { VscodeEnv } from "./vscode-env";

// Holds the time the chat first opened, then "done" once the user answered the card.
const STAR_CARD_KEY = "starCard";
const WAIT_MS = 7 * 24 * 60 * 60 * 1000;
const PROJECT_URL = "https://github.com/pasquale95/oh-my-pi-code";

/**
 * Decides when the chat may invite the user to star the project: a week after the
 * chat first opened on this machine, until the user opens the GitHub page or closes the card.
 */
export class StarCardReminder implements Disposable {
  readonly #subscriptions: Disposable[];
  // Last due time posted to the live chat view; undefined until the page reported ready.
  #lastPostedDueAt: number | null | undefined;

  /**
   * Starts telling the chat page when the card is due.
   *
   * @param env the VS Code API adapter
   * @param logger the output channel logger
   * @param memory the storage every window of this machine shares
   * @param chatView the chat view that shows the card
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly logger: OutputChannelLoggerAdapter,
    private readonly memory: vscode.Memento,
    private readonly chatView: VscodeChatViewAdapter,
  ) {
    this.#subscriptions = [
      chatView.onIntent((intent) => {
        if (intent.kind === "webviewReady") {
          this.#rememberFirstOpen();
          this.#post(true);
        }
      }),
      // The card may have been answered in another window since this one was last used.
      env.window.onDidChangeWindowState((state) => {
        if (state.focused && this.#lastPostedDueAt !== undefined) {
          this.#post(false);
        }
      }),
    ];
  }

  /**
   * Opens the project's GitHub page and dismisses the card only if the user confirms opening it.
   *
   * @returns resolves once the external link request finishes and any dismissal is saved
   */
  async open(): Promise<void> {
    // VS Code returns false when the user cancels the external-link confirmation dialog.
    const opened = await this.env.env.openExternal(this.env.Uri.parse(PROJECT_URL));
    if (opened) {
      await this.dismiss();
    }
  }

  /**
   * Remembers that the user answered the card, so it never shows again.
   *
   * @returns resolves once the answer is saved and the card is gone
   */
  async dismiss(): Promise<void> {
    // VS Code keeps the answer in memory even when saving fails, so the card still goes away.
    try {
      await this.memory.update(STAR_CARD_KEY, "done");
    } catch (error) {
      this.logger.warn(`Could not save the star card answer: ${errorMessage(error)}`);
    }
    this.#post(false);
  }

  /**
   * Starts the wait the first time the chat opens.
   *
   * @returns nothing
   */
  #rememberFirstOpen(): void {
    if (this.memory.get(STAR_CARD_KEY) !== undefined) {
      return;
    }
    this.memory.update(STAR_CARD_KEY, Date.now()).then(undefined, (error: unknown) => {
      this.logger.warn(`Could not save when the chat first opened: ${errorMessage(error)}`);
    });
  }

  /**
   * Tells the page when the card is due, skipping redundant posts unless forced by a reload.
   *
   * @param force true when a newly ready webview always needs the current value
   * @returns nothing
   */
  #post(force: boolean): void {
    // Only a first-open time leads to a card; an answered one is never due.
    const firstOpen = this.memory.get(STAR_CARD_KEY);
    const dueAt = typeof firstOpen === "number" ? firstOpen + WAIT_MS : null;
    if (!force && dueAt === this.#lastPostedDueAt) {
      return;
    }
    this.#lastPostedDueAt = dueAt;
    this.chatView.post({ kind: "starCard", dueAt });
  }

  /**
   * Stops following the chat page and the window.
   */
  dispose(): void {
    for (const subscription of this.#subscriptions) {
      subscription.dispose();
    }
  }
}
