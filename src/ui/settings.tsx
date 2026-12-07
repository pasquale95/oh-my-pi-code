// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { createRoot } from "react-dom/client";
import type { SettingsPageIntent, SettingsPageMessage } from "../protocol/settings-page";
import { configureWebviewL10n } from "./l10n";
import { SettingsPage } from "./settings/SettingsPage/SettingsPage";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

// Install the host's translations before the first render asks for any text.
configureWebviewL10n();

// The only acquireVsCodeApi call of the settings page: every intent flows through it.
const vscode = acquireVsCodeApi();
const sendIntent = (intent: SettingsPageIntent) => vscode.postMessage(intent);
const container = document.getElementById("root");
const root = container ? createRoot(container) : undefined;

// Each host message carries the complete list, so the page is drawn again from it.
window.addEventListener("message", (event: MessageEvent<SettingsPageMessage>) => {
  if (event.data?.kind === "settingsPage") {
    root?.render(
      <SettingsPage
        version={event.data.version}
        entries={event.data.entries}
        sendIntent={sendIntent}
      />,
    );
  }
});

sendIntent({ kind: "settingsPageReady" });
