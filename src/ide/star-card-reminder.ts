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

/**
 * Decides when the chat may invite the user to star the project: a week after the
 * chat first opened on this machine, until the user follows or closes the card.
 */
export class StarCardReminder implements Disposable {
  readonly #subscriptions: Disposable[];

  /**
   * Starts telling the chat page when the card is due.
   *
   * @param env the VS Code API adapter
   * @param logger the output channel logger
   * @param memory the storage every window of this machine shares
   * @param chatView the chat view that shows the card
   */
  constructor(
    env: VscodeEnv,
    private readonly logger: OutputChannelLoggerAdapter,
    private readonly memory: vscode.Memento,
    private readonly chatView: VscodeChatViewAdapter,
  ) {
    this.#subscriptions = [
      chatView.onIntent((intent) => {
        if (intent.kind === "webviewReady") {
          this.#rememberFirstOpen();
          this.#post();
        }
      }),
      // The card may have been answered in another window since this one was last used.
      env.window.onDidChangeWindowState((state) => {
        if (state.focused) {
          this.#post();
        }
      }),
    ];
  }

  /**
   * Remembers that the user answered the card, so it never shows again.
   *
   * @returns resolves once the answer is saved and the card is gone
   */
  async dismiss(): Promise<void> {
    await this.memory.update(STAR_CARD_KEY, "done");
    this.#post();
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
   * Tells the page when the card is due, or that it never is.
   *
   * @returns nothing
   */
  #post(): void {
    const firstOpen = this.memory.get(STAR_CARD_KEY);
    this.chatView.post({
      kind: "starCard",
      dueAt: typeof firstOpen === "number" ? firstOpen + WAIT_MS : null,
    });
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
