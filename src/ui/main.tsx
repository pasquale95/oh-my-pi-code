// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { createRoot } from "react-dom/client";
import type { HostMessage, Layout, WebviewIntent } from "../protocol/webview-messages";
import { ChatShell } from "./ChatShell";
import { DEFAULT_SETTINGS, type WebviewSettings } from "./ConversationView";
import { configureWebviewL10n } from "./l10n";
import { ConversationStores } from "./state/conversation-stores";
import { setSyntaxTheme } from "./transcript/rendering/highlight";

declare global {
  interface Window {
    /**
     * Injected into the HTML shell by ide/chat-view.ts before this script
     * loads. This global supplies initial-only settings; host messages update
     * local settings without mutating it.
     */
    __OMP_SETTINGS__?: WebviewSettings;
  }
}

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

// Install the host's translations before the first render asks for any text.
configureWebviewL10n();

// The only acquireVsCodeApi call: the host bridge every intent flows through.
const vscode = acquireVsCodeApi();
const sendIntent = (intent: WebviewIntent) => vscode.postMessage(intent);
const stores = new ConversationStores(sendIntent);

/**
 * Reports document focus so tab shortcuts follow every control in the webview.
 *
 * @param focused whether the webview window gained keyboard focus
 * @returns nothing
 */
function reportChatFocus(focused: boolean): void {
  sendIntent({ kind: "setChatFocus", focused });
}

// Window focus changes exclude moves between controls within this document.
window.addEventListener("focus", () => reportChatFocus(true));
window.addEventListener("blur", () => reportChatFocus(false));

// Mount once and re-render the existing tree when the layout or display preferences change.
const container = document.getElementById("root");
const root = container ? createRoot(container) : undefined;
let settings = window.__OMP_SETTINGS__ ?? DEFAULT_SETTINGS;
let layout: Layout | undefined;
const render = () =>
  root?.render(<ChatShell layout={layout} stores={stores} settings={settings} />);

// Host messages arrive as window events; display preferences update the React
// surface directly while snapshots continue through the store unchanged.
window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
  // Apply presentation changes to the existing tree so drafts and disclosures survive.
  if (event.data?.kind === "settings") {
    settings = { ...settings, ...event.data.settings };
    render();

    return;
  }

  // The next start screen compares this with the time it opens.
  if (event.data?.kind === "starCard") {
    if (settings.starCardDueAt !== event.data.dueAt) {
      settings = { ...settings, starCardDueAt: event.data.dueAt };
      render();
    }

    return;
  }

  // Code colors follow the editor theme; highlighted renderers subscribe to the change.
  if (event.data?.kind === "syntaxTheme") {
    setSyntaxTheme(event.data.theme);

    return;
  }

  // The stores follow the layout before the tabs draw, then conversation envelopes
  // reach the store they name.
  stores.handleMessage(event.data);
  if (event.data?.kind === "layout") {
    layout = event.data.layout;
    render();
  }
});

// Tell the host this page is gone and release its requests.
window.addEventListener(
  "pagehide",
  () => {
    sendIntent({ kind: "pageUnloading" });
    stores.dispose();
  },
  { once: true },
);

sendIntent({ kind: "webviewReady" });
reportChatFocus(document.hasFocus());

// VS Code names the theme the page is styled with, a previewed one included; ask for its colors
// after the ready intent, because the host drops replies to a page that is not ready.
let syntaxThemeId: string | undefined;
const requestSyntaxTheme = () => {
  const themeId = document.body.dataset.vscodeThemeId;
  if (themeId && themeId !== syntaxThemeId) {
    syntaxThemeId = themeId;
    sendIntent({ kind: "syntaxThemeRequest", themeId });
  }
};
new MutationObserver(requestSyntaxTheme).observe(document.body, {
  attributeFilter: ["data-vscode-theme-id"],
});
requestSyntaxTheme();
render();
