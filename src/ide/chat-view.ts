// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type * as vscode from "vscode";
import type { ConversationBridgePort } from "../ports/ui";
import type { Disposable } from "../protocol/omp";
import type {
  ConversationMessage,
  HostMessage,
  WebviewConversationMessage,
  WebviewDisplaySettings,
  WebviewIntent,
} from "../protocol/webview-messages";
import type { DisplayLanguage } from "./display-language";
import type { VscodeEnv } from "./vscode-env";
import { renderWebviewHtml } from "./webview-html";

/**
 * WebviewViewProvider for the "omp.chat" view (package.json's
 * contributes.views). Installs the shared HTML shell, posts HostMessage
 * down, and relays WebviewIntent up.
 */
export class VscodeChatViewAdapter implements Disposable, vscode.WebviewViewProvider {
  #settings: WebviewDisplaySettings;
  #webview: vscode.Webview | undefined;
  #webviewView: vscode.WebviewView | undefined;
  #ready = false;
  #pendingMessages: HostMessage[] = [];
  #pendingReveal: HostMessage | undefined;
  #intentListeners = new Set<(intent: WebviewIntent) => void>();
  #messageSubscription: Disposable | undefined;
  #visibilitySubscription: Disposable | undefined;

  /**
   * Creates the webview adapter with its host environment and display settings.
   *
   * @param env the VS Code API adapter
   * @param extensionUri the extension's root URI
   * @param settings the webview display settings
   * @param display the language of the view; VS Code's display language when absent
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly extensionUri: vscode.Uri,
    settings: WebviewDisplaySettings,
    private readonly display?: DisplayLanguage,
  ) {
    this.#settings = settings;
  }

  /**
   * Wires up the webview on first reveal and waits for its ready intent.
   *
   * @param webviewView the view container vscode reveals
   */
  resolveWebviewView(webviewView: vscode.WebviewView): void {
    // Enable scripts, restrict local resources to the bundled assets, and
    // install the HTML shell before anything is posted to the page.
    const webview = webviewView.webview;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [this.#distUri("webview")],
    };
    webview.html = this.#renderHtml(webview);
    this.#webview = webview;
    this.#webviewView = webviewView;
    this.#ready = false;
    this.#setChatFocus(false);

    // A reloading page must queue messages until it reports ready again.
    this.#messageSubscription = webview.onDidReceiveMessage((intent: WebviewIntent) => {
      if (intent.kind === "pageUnloading") {
        this.#ready = false;
        this.#setChatFocus(false);

        return;
      }
      if (intent.kind === "setChatFocus") {
        this.#setChatFocus(intent.focused === true && this.#ready && webviewView.visible);

        return;
      }
      if (intent.kind === "webviewReady") {
        this.#ready = true;
        // A page reload reuses the HTML shell, so always send current preferences.
        void webview.postMessage({ kind: "settings", settings: this.#settings });
        // The listeners post the layout and every conversation's state; queued
        // messages follow so their conversations already exist in the page.
        for (const listener of this.#intentListeners) {
          listener(intent);
        }
        for (const message of this.#pendingMessages.splice(0)) {
          void webview.postMessage(message);
        }
        if (this.#pendingReveal) {
          void webview.postMessage(this.#pendingReveal);
          this.#pendingReveal = undefined;
        }

        return;
      }

      for (const listener of this.#intentListeners) {
        listener(intent);
      }
    });

    // A hidden webview cannot retain shortcuts even if its blur message is lost.
    this.#visibilitySubscription = webviewView.onDidChangeVisibility(() => {
      if (!webviewView.visible) {
        this.#setChatFocus(false);
      }
    });

    // On dispose the webview is gone; drop the subscription so a later
    // re-reveal starts from a clean slate.
    webviewView.onDidDispose(() => {
      this.#messageSubscription?.dispose();
      this.#visibilitySubscription?.dispose();
      this.#visibilitySubscription = undefined;
      this.#setChatFocus(false);
      this.#messageSubscription = undefined;
      this.#ready = false;
      this.#webview = undefined;
      this.#webviewView = undefined;
    });
  }

  /**
   * Updates the host-owned context used by webview-wide shortcuts.
   *
   * @param focused whether the live webview has keyboard focus
   * @returns nothing
   */
  #setChatFocus(focused: boolean): void {
    void this.env.commands.executeCommand("setContext", "omp.chatFocus", focused);
  }

  /**
   * Uri for a path under the extension's dist/ output.
   *
   * @param segments path segments appended after dist/
   * @returns the absolute extension-relative dist uri
   */
  #distUri(...segments: string[]): vscode.Uri {
    return this.env.Uri.joinPath(this.extensionUri, "dist", ...segments);
  }

  /**
   * Builds the CSP/nonce HTML shell, wiring webview asset uris and the
   * current settings into it.
   *
   * @param webview the webview the HTML is rendered in
   * @returns the full HTML document string
   */
  #renderHtml(webview: vscode.Webview): string {
    // Inline the settings as JSON, escaping "<" so no value can close the
    // surrounding script tag. The file-icon URIs are only computable here —
    // they need the webview for asWebviewUri — so they're merged in at
    // render time rather than carried on the constructor's settings.
    const fileIconsBaseUri = webview
      .asWebviewUri(this.#distUri("webview", "file-icons"))
      .toString();
    const fileIconsManifestUri = webview
      .asWebviewUri(this.#distUri("webview", "file-icons-manifest.json"))
      .toString();
    const settingsJson = JSON.stringify({
      ...this.#settings,
      fileIconsBaseUri,
      fileIconsManifestUri,
    }).replace(/</g, "\\u003c");

    return renderWebviewHtml(
      webview,
      this.#distUri("webview"),
      this.env.Uri.joinPath,
      ["tool-views.js", "main.js"],
      {
        language: this.display?.language ?? this.env.env.language,
        bundle: this.display ? this.display.bundle : this.env.l10n.bundle,
        script: `window.__OMP_SETTINGS__ = ${settingsJson};`,
      },
    );
  }

  /**
   * Posts a message, retaining editor context until the webview is ready.
   *
   * @param message the host message to deliver
   */
  post(message: HostMessage): void {
    if (!this.#webview || !this.#ready) {
      // State is rebuilt from a fresh snapshot; only transient user actions need a queue.
      const inner = message.kind === "conversation" ? message.message.kind : undefined;
      if (inner === "addContextChip") {
        this.#pendingMessages.push(message);
      } else if (inner === "focusComposer") {
        // One focus request is enough, and the latest names the conversation the user means.
        this.#pendingMessages = this.#pendingMessages.filter(
          (pending) => !isFocusComposer(pending),
        );
        this.#pendingMessages.push(message);
      } else if (inner === "reveal") {
        this.#pendingReveal = message;
      }

      return;
    }
    void this.#webview.postMessage(message);
  }

  /**
   * Makes a bridge that posts one conversation's messages in its envelope.
   *
   * @param conversationId the conversation the messages belong to
   * @returns the bridge for that conversation's runtime
   */
  bridge(conversationId: string): ConversationBridgePort {
    return {
      post: (message) =>
        this.post({ kind: "conversation", conversationId, message: encodeQuestionTime(message) }),
    };
  }

  /**
   * Reports whether the omp view is the one currently shown in its container.
   *
   * @returns false when another view is selected in the same bar or the bar is hidden
   */
  isVisible(): boolean {
    return this.#webviewView?.visible === true;
  }

  /**
   * Reveals the chat and focuses a live request or the composer of a conversation.
   *
   * @param conversationId the conversation to focus in
   * @param requestId optional pending request to focus
   * @returns resolves after VS Code has revealed the chat view
   */
  async reveal(conversationId: string, requestId?: string): Promise<void> {
    // Reveal the view before queueing the target for its ready page.
    await this.env.commands.executeCommand("omp.chat.focus");
    this.bridge(conversationId).post(
      requestId === undefined ? { kind: "reveal" } : { kind: "reveal", requestId },
    );
  }

  /**
   * Updates transcript display preferences for the current and future webview.
   *
   * @param settings the current extension-owned display preferences
   */
  updateSettings(settings: WebviewDisplaySettings): void {
    // Retain preferences for the next ready handshake, even without a live page.
    this.#settings = settings;
    if (!this.#webview || !this.#ready) {
      return;
    }

    // Update the attached page without rebuilding its HTML or local state.
    void this.#webview.postMessage({ kind: "settings", settings });
  }

  /**
   * Subscribes to webview intents.
   *
   * @param listener called with each intent from the webview
   * @returns a Disposable that unsubscribes the listener
   */
  onIntent(listener: (intent: WebviewIntent) => void): Disposable {
    this.#intentListeners.add(listener);

    return { dispose: () => this.#intentListeners.delete(listener) };
  }

  /**
   * Releases the message subscriptions and cached webview state.
   */
  dispose(): void {
    this.#messageSubscription?.dispose();
    this.#visibilitySubscription?.dispose();
    this.#setChatFocus(false);
    this.#webview = undefined;
    this.#webviewView = undefined;
    this.#ready = false;
    this.#intentListeners.clear();
    this.#pendingMessages = [];
    this.#pendingReveal = undefined;
  }
}

/**
 * Replaces the host-clock deadline with the time left when a question is sent.
 *
 * @param message the conversation's next update
 * @returns the update in the webview's wire format
 */
function encodeQuestionTime(message: ConversationMessage): WebviewConversationMessage {
  // Only updates carrying a timed question need a new payload.
  const ask =
    message.kind === "snapshot"
      ? message.state.pendingAsk
      : message.kind === "delta" && message.delta.kind === "pendingAsk"
        ? message.delta.value
        : undefined;
  if (ask?.deadlineMs === undefined) {
    return message;
  }

  // The webview has its own clock, so never send the host's absolute reading.
  const { deadlineMs, ...form } = ask;
  const payload = { ...form, remainingMs: Math.max(0, deadlineMs - performance.now()) };
  if (message.kind === "snapshot") {
    return { kind: "snapshot", state: { ...message.state, pendingAsk: payload } };
  }

  return { kind: "delta", delta: { kind: "pendingAsk", value: payload } };
}

/**
 * Tells whether a message asks a conversation to focus its composer.
 *
 * @param message the queued message
 * @returns true for a composer focus request
 */
function isFocusComposer(message: HostMessage): boolean {
  return message.kind === "conversation" && message.message.kind === "focusComposer";
}
