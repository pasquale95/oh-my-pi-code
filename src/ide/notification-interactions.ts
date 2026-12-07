// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { LoggerPort } from "../ports/platform";
import { EXTENSION_DISPLAY_NAME } from "../protocol/branding";
import type { HostSnapshot } from "../protocol/host-state";
import type { Disposable } from "../protocol/omp";
import type { SettingsRegistry } from "../session/settings-registry-runtime";
import type { VscodeChatViewAdapter } from "./chat-view";
import type { VscodeEnv } from "./vscode-env";

/**
 * Shows native attention notifications without answering agent requests.
 */
export class NotificationInteractions implements Disposable {
  #disposed = false;
  #sessionId: string | undefined;
  #requests = new Map<string, { message: string }>();

  /**
   * Stores the editor services used to notify and reveal one conversation.
   *
   * @param env the VS Code API adapter
   * @param logger records notification failures without request contents
   * @param settings supplies the current notification preference
   * @param chatView reports whether the chat is shown
   * @param reveal shows this notification's conversation and focuses a pending request
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly logger: LoggerPort,
    private readonly settings: SettingsRegistry,
    private readonly chatView: VscodeChatViewAdapter,
    private readonly reveal: (requestId?: string) => Promise<void>,
  ) {}

  /**
   * Reports newly pending requests from the authoritative session state.
   *
   * @param state the current connection and pending requests
   */
  update(state: HostSnapshot): void {
    // Invalidate old notification targets when the connection or session changes.
    if (this.#disposed) {
      return;
    }
    // The CLI can take an answer during and between turns, and while a startup dialog holds its handshake.
    const sessionId = state.sessionState?.sessionId;
    const answerable =
      state.connectionState === "ready" ||
      state.connectionState === "streaming" ||
      state.connectionState === "handshaking";
    if (sessionId !== this.#sessionId || !answerable) {
      this.#requests.clear();
    }
    this.#sessionId = sessionId;
    if (!answerable) {
      return;
    }

    // Reuse request identities while they remain pending, including repeated snapshots.
    const previous = this.#requests;
    const requests = new Map<string, { message: string }>();
    if (state.pendingAsk) {
      const id = state.pendingAsk.requestId;
      const fallbackAsk = l10n.t("{0}: omp needs your answer.", EXTENSION_DISPLAY_NAME);
      requests.set(id, previous.get(id) ?? { message: fallbackAsk });
    }
    for (const approval of state.pendingApprovals) {
      requests.set(
        approval.requestId,
        previous.get(approval.requestId) ?? {
          message: l10n.t("{0}: omp needs your approval.", EXTENSION_DISPLAY_NAME),
        },
      );
    }
    for (const request of state.pendingGenericRequests) {
      requests.set(
        request.requestId,
        previous.get(request.requestId) ?? {
          message: l10n.t("{0}: omp needs your input.", EXTENSION_DISPLAY_NAME),
        },
      );
    }
    this.#requests = requests;

    // Notify only on entry into a pending state, not on every refresh or visibility change.
    for (const [id, request] of requests) {
      if (!previous.has(id)) {
        void this.#show(request.message, id, request);
      }
    }
  }

  /**
   * Invalidates pending notification actions when activation ends.
   */
  dispose(): void {
    this.#disposed = true;
    this.#requests.clear();
  }

  /**
   * Offers navigation without exposing request contents in a native notification.
   *
   * @param message generic attention text
   * @param requestId the request to focus if it remains pending
   * @param request identity of the original pending request
   * @returns resolves after dismissal or navigation
   */
  async #show(message: string, requestId: string, request: object): Promise<void> {
    // Read the current preference and whether omp is the shown view at the attention transition.
    if (this.#disposed || !this.settings.get("notificationsEnabled") || this.chatView.isVisible()) {
      return;
    }

    // Native notifications cannot be closed through this API; stale actions open the current chat.
    try {
      const view = { id: "view", title: l10n.t("View") };
      const choice = await this.env.window.showInformationMessage(message, view);
      if (!this.#disposed && choice?.id === view.id) {
        const activeRequest = this.#requests.get(requestId) === request;
        await this.reveal(activeRequest ? requestId : undefined);
      }
    } catch {
      this.logger.error("Could not show or open an omp attention notification.");
    }
  }
}
