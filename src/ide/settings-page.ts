// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type * as vscode from "vscode";
import type { LoggerPort } from "../ports/platform";
import { EXTENSION_DISPLAY_NAME } from "../protocol/branding";
import { errorMessage } from "../protocol/errors";
import type { Disposable } from "../protocol/omp";
import type {
  SettingsPageEntry,
  SettingsPageIntent,
  SettingsPageMessage,
} from "../protocol/settings-page";
import type { SettingsEditor } from "../session/settings-editor";
import { SETTINGS, type SettingKey } from "../session/settings-registry";
import type { SettingsRegistry } from "../session/settings-registry-runtime";
import type { DisplayLanguage } from "./display-language";
import {
  groupLabel,
  optionLabel,
  pageLabel,
  settingPlaceholder,
  settingTitle,
} from "./setting-labels";
import type { VscodeEnv } from "./vscode-env";
import { renderWebviewHtml } from "./webview-html";

/** The part of the extension manifest the settings page reads. */
interface SettingsManifest {
  // Version of the extension, shown on the page.
  readonly version?: string;
  // Manifest contributions; VS Code localizes them before activation.
  readonly contributes?: {
    readonly configuration?: {
      readonly properties?: Record<string, { readonly description?: string } | undefined>;
    };
  };
}

/**
 * The extension's settings page: one editor tab that shows every extension
 * setting and stores the changes the user makes in it. The page is rebuilt
 * from a complete list on every change, so edits made anywhere else show too.
 */
export class VscodeSettingsPageAdapter implements Disposable {
  readonly #registrations: readonly Disposable[];
  #panel: vscode.WebviewPanel | undefined;
  // Highest edit id answered per setting, for the page that is open now.
  readonly #answeredEdits = new Map<string, number>();
  // Requests run one after another, so answers and writes keep the page's order.
  #queue: Promise<void> = Promise.resolve();

  /**
   * Registers the command that opens the page and follows setting changes.
   *
   * @param env the VS Code API adapter
   * @param extensionUri the extension's root URI
   * @param manifest the extension manifest VS Code localized
   * @param settings notifies when a setting changes
   * @param editor lists the settings and applies changes to them
   * @param logger records rejected and unknown requests of the page
   * @param display the language of the page; VS Code's display language when absent
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly extensionUri: vscode.Uri,
    private readonly manifest: SettingsManifest,
    settings: SettingsRegistry,
    private readonly editor: SettingsEditor,
    private readonly logger: LoggerPort,
    private readonly display?: DisplayLanguage,
  ) {
    this.#registrations = [
      env.commands.registerCommand("omp.openSettings", () => this.#open()),
      settings.onChange(() => this.#postEntries()),
    ];
  }

  /**
   * Closes the page and removes the command and the settings subscription.
   */
  dispose(): void {
    for (const registration of this.#registrations) {
      registration.dispose();
    }
    this.#panel?.dispose();
  }

  /**
   * Shows the page in the editor area, creating its tab on first use.
   */
  #open(): void {
    // One tab is enough: a second request brings the existing one forward.
    if (this.#panel) {
      this.#panel.reveal();

      return;
    }

    // Scripts are enabled and local files are limited to the built webview assets.
    const webviewDir = this.env.Uri.joinPath(this.extensionUri, "dist", "webview");
    const panel = this.env.window.createWebviewPanel(
      "omp.settings",
      l10n.t("{0} Settings", EXTENSION_DISPLAY_NAME),
      this.env.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [webviewDir], retainContextWhenHidden: true },
    );
    panel.iconPath = this.env.Uri.joinPath(this.extensionUri, "resources", "icon.svg");
    panel.webview.html = renderWebviewHtml(
      panel.webview,
      webviewDir,
      this.env.Uri.joinPath,
      ["settings.js"],
      {
        language: this.display?.language ?? this.env.env.language,
        bundle: this.display ? this.display.bundle : this.env.l10n.bundle,
      },
    );
    this.#panel = panel;

    // The subscription and the panel end together when the user closes the tab.
    const messages = panel.webview.onDidReceiveMessage(
      async (intent: SettingsPageIntent) =>
        (this.#queue = this.#queue
          .then(async () => this.#handleIntent(intent))
          .catch((error: unknown) => {
            this.logger.error("A settings page request failed.", errorMessage(error));
          })),
    );
    const closed = panel.onDidDispose(() => {
      messages.dispose();
      closed.dispose();
      this.#panel = undefined;
    });
  }

  /**
   * Sends the complete list of settings to the open page, each with the
   * highest of its edits the host has answered.
   */
  #postEntries(): void {
    // Settings change with no page open; the page reads them when it loads.
    if (!this.#panel) {
      return;
    }
    const entries = this.editor.entries().map((entry) => {
      const localized = this.#localize(entry);
      const answeredEdit = this.#answeredEdits.get(entry.name);

      return answeredEdit === undefined ? localized : { ...localized, answeredEdit };
    });
    const message: SettingsPageMessage = {
      kind: "settingsPage",
      version: this.manifest.version ?? "",
      entries,
    };
    void this.#panel.webview.postMessage(message);
  }

  /**
   * Puts the text of the display language on one setting; ids are never touched.
   *
   * @param entry the setting as the editor describes it, in English
   * @returns the setting with its title, description, group and page translated
   */
  #localize(entry: SettingsPageEntry): SettingsPageEntry {
    // Descriptions come from the chosen language's catalog when it differs from VS Code's,
    // otherwise from the manifest VS Code localized; the rest from the code catalog.
    const key = SETTINGS[entry.name as SettingKey].key;
    const properties = this.manifest.contributes?.configuration?.properties ?? {};
    const description = this.display?.settingDescriptions
      ? this.display.settingDescriptions[key]
      : properties[key]?.description;

    return {
      ...entry,
      title: settingTitle(entry.name),
      placeholder: settingPlaceholder(entry.name),
      optionLabels:
        entry.options && Object.fromEntries(entry.options.map((o) => [o, optionLabel(o)])),
      description: description ?? entry.description,
      groupLabel: groupLabel(entry.group),
      pageLabel: pageLabel(entry.page),
    };
  }

  /**
   * Applies one request of the page, then sends the resulting state back.
   *
   * @param intent the request, which is untrusted
   * @returns resolves once the request is applied or refused
   */
  async #handleIntent(intent: SettingsPageIntent): Promise<void> {
    // The agent's own settings open in its terminal UI; the page never edits them.
    if (intent?.kind === "openOmpSettings") {
      await this.env.commands.executeCommand("omp.openOmpSettings");

      return;
    }

    // A change is checked by the editor; a refused or failed one leaves the stored value as it was.
    if (intent?.kind === "setSetting" || intent?.kind === "resetSetting") {
      const value = intent.kind === "setSetting" ? intent.value : undefined;
      try {
        if (!(await this.editor.set(intent.name, value))) {
          this.logger.warn("The settings page asked for a change that is not allowed.");
        }
      } catch (error) {
        void this.env.window.showErrorMessage(
          l10n.t(
            "{0}: could not save the setting — {1}",
            EXTENSION_DISPLAY_NAME,
            errorMessage(error),
          ),
        );
      }

      // Saved or not, the edit is answered; the reply shows what is stored, so a refused change returns to the real value.
      if (intent.kind === "setSetting" && Number.isSafeInteger(intent.editId)) {
        const previous = this.#answeredEdits.get(intent.name) ?? 0;
        this.#answeredEdits.set(intent.name, Math.max(previous, intent.editId));
      }
      this.#postEntries();

      return;
    }

    // A loaded page numbers its edits from the start again, then gets its first state.
    if (intent?.kind === "settingsPageReady") {
      this.#answeredEdits.clear();
      this.#postEntries();
    } else {
      this.logger.warn("The settings page sent an unknown request.");
    }
  }
}
