// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ConversationRegistry } from "../application/conversation-registry";
import type { LoggerPort } from "../ports/platform";
import { EXTENSION_DISPLAY_NAME } from "../protocol/branding";
import type { Disposable } from "../protocol/omp";
import type { SettingKey } from "../session/settings-registry";
import { DISPLAY_SETTINGS, type SettingsRegistry } from "../session/settings-registry-runtime";
import type { VscodeChatViewAdapter } from "./chat-view";
import type { VscodeEnv } from "./vscode-env";

/**
 * Owns live display updates and explicit restart offers for configuration changes.
 */
export class SettingsInteractions implements Disposable {
  readonly #subscription: Disposable;
  #disposed = false;
  #restartOfferPending = false;
  // A launch value changed while an offer was open or its restart ran, so ask once more after it.
  #changedDuringOffer = false;
  // The latest launch values seen, so events that change nothing offer no restart.
  #launchSettings: string;
  /**
   * Subscribes to configuration changes for the lifetime of the activation.
   *
   * @param env the VS Code API adapter used to offer a restart
   * @param logger records failures without exposing configuration values
   * @param settings supplies current preferences and configuration changes
   * @param chatView receives live display preferences
   * @param registry the open conversations, all of which a restart replaces
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly logger: LoggerPort,
    private readonly settings: SettingsRegistry,
    private readonly chatView: VscodeChatViewAdapter,
    private readonly registry: ConversationRegistry,
  ) {
    // Remember launch values so parent-section events do not offer needless restarts.
    this.#launchSettings = JSON.stringify([
      settings.get("cliPath"),
      settings.get("additionalArgs"),
    ]);

    // Keep configuration interactions independent of any one CLI process.
    this.#subscription = settings.onChange((key) => this.#handleChange(key));
  }

  /**
   * Removes the subscription and invalidates any unanswered restart offer.
   */
  dispose(): void {
    this.#disposed = true;
    this.#subscription.dispose();
  }

  /**
   * Applies presentation changes or offers a restart for changed launch values.
   *
   * @param key the changed registry key
   */
  #handleChange(key: SettingKey): void {
    // Ignore configuration events once activation resources have been released.
    if (this.#disposed) {
      return;
    }

    // Refresh the open chat without replacing its conversation or draft.
    if (DISPLAY_SETTINGS[key]) {
      this.chatView.updateSettings(this.settings.displaySettings());
      return;
    }

    // The new value decides the view of a compacted session, so every open transcript is rebuilt.
    if (key === "transcriptCollapseCompacted") {
      for (const { runtime } of this.registry.all()) {
        void runtime.controller?.setHistoryExpanded(false).catch(() => {
          this.logger.error("Could not rebuild the transcript for the changed history setting.");
        });
      }

      return;
    }

    // Every real change of launch values offers to restart all conversations.
    if (key !== "cliPath" && key !== "additionalArgs") {
      return;
    }
    const launchSettings = JSON.stringify([
      this.settings.get("cliPath"),
      this.settings.get("additionalArgs"),
    ]);
    if (launchSettings === this.#launchSettings) {
      return;
    }
    this.#launchSettings = launchSettings;
    void this.#offerRestart();
  }

  /**
   * Offers one explicit restart while related configuration changes accumulate.
   *
   * @returns resolves after the offer and any accepted restart have finished
   */
  async #offerRestart(): Promise<void> {
    // Fold changes made meanwhile into one more offer once this one has finished.
    if (this.#restartOfferPending) {
      this.#changedDuringOffer = true;
      return;
    }
    this.#restartOfferPending = true;
    this.#changedDuringOffer = false;

    // Replace the CLI only after explicit consent and while activation is alive.
    try {
      const restart = { id: "restart", title: l10n.t("Restart CLI") };
      const later = { id: "later", title: l10n.t("Later") };
      const choice = await this.env.window.showInformationMessage(
        l10n.t(
          "{0}: CLI launch settings changed. Restart all omp sessions to apply them?",
          EXTENSION_DISPLAY_NAME,
        ),
        restart,
        later,
      );
      if (!this.#disposed && choice?.id === restart.id) {
        // Every open conversation restarts and reads the latest launch values.
        await Promise.all(
          this.registry.all().map(async ({ runtime }) => runtime.restartAfterCurrent()),
        );
      }
    } catch {
      this.logger.error("Could not apply changed CLI launch settings.");
    } finally {
      this.#restartOfferPending = false;

      // A restart may have read its values before a later change, so ask again.
      if (!this.#disposed && this.#changedDuringOffer) {
        void this.#offerRestart();
      }
    }
  }
}
