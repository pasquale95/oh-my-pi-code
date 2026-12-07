// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ConversationMessage } from "../protocol/webview-messages";

/**
 * Severity-graded toast sink for user-facing messages.
 */
export interface NotifierPort {
  /**
   * Shows a non-urgent notice.
   *
   * @param message the text to display
   */
  info(message: string): void;
  /**
   * Shows a warning the user must see but that is not fatal.
   *
   * @param message the text to display
   */
  warn(message: string): void;
  /**
   * Reports an error to the user.
   *
   * @param message the text to display
   */
  error(message: string): void;
}

/**
 * Sends one conversation's snapshots, deltas and replies to the webview.
 * The adapter wraps each message in the conversation's envelope.
 */
export interface ConversationBridgePort {
  /**
   * Delivers a message to the conversation's view in the webview.
   *
   * @param message the frame to send
   */
  post(message: ConversationMessage): void;
}
