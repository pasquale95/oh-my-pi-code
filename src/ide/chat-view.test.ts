// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, spyOn, test } from "bun:test";
import { pendingForm, readySnapshot } from "../../test/fixtures/host-state";
import type { HostSnapshot } from "../protocol/host-state";
import type { ConversationMessage, HostMessage, WebviewIntent } from "../protocol/webview-messages";
import { VscodeChatViewAdapter } from "./chat-view";
import type { VscodeEnv } from "./vscode-env";

function fakeView() {
  const messages: HostMessage[] = [];
  const visibilityListeners = new Set<() => void>();
  const messageListeners = new Set<(intent: WebviewIntent) => void>();
  const disposeListeners = new Set<() => void>();
  let visible = false;
  const view = {
    webview: {
      html: "",
      cspSource: "vscode-webview://test",
      asWebviewUri: () => ({ toString: () => "vscode-webview://test/asset" }),
      onDidReceiveMessage: (listener: (intent: WebviewIntent) => void) => {
        messageListeners.add(listener);
        return { dispose: () => messageListeners.delete(listener) };
      },
      postMessage: (message: HostMessage) => {
        messages.push(message);

        return Promise.resolve(true);
      },
    },
    get visible() {
      return visible;
    },
    onDidChangeVisibility: (listener: () => void) => {
      visibilityListeners.add(listener);

      return { dispose: () => visibilityListeners.delete(listener) };
    },
    onDidDispose: (listener: () => void) => {
      disposeListeners.add(listener);
      return { dispose: () => disposeListeners.delete(listener) };
    },
  };

  const receive = (intent: WebviewIntent) => {
    for (const listener of messageListeners) {
      listener(intent);
    }
  };

  return {
    view,
    messages,
    ready: () => receive({ kind: "webviewReady" }),
    receive,
    dispose: () => {
      for (const listener of disposeListeners) {
        listener();
      }
    },
    show: () => {
      visible = true;
      for (const listener of visibilityListeners) {
        listener();
      }
    },
    hide: () => {
      visible = false;
      for (const listener of visibilityListeners) {
        listener();
      }
    },
  };
}

function envelope(message: ConversationMessage, conversationId = "c1") {
  return { kind: "conversation", conversationId, message } as const;
}

function fakeEnv(
  windowState: { focused: boolean } = { focused: true },
  contexts = new Map<string, unknown>(),
  language = "en",
  bundle: Record<string, string> | undefined = undefined,
): VscodeEnv {
  return {
    Uri: {
      joinPath: () => ({ toString: () => "file:///extension/dist/webview" }),
    },
    window: { state: windowState },
    env: { language },
    l10n: { bundle },
    commands: {
      executeCommand: async (command: string, key: string, value: unknown) => {
        if (command === "setContext") {
          contexts.set(key, value);
        }
      },
    },
  } as unknown as VscodeEnv;
}

describe("VscodeChatViewAdapter", () => {
  test("enables chat shortcuts only while the live visible webview has focus", () => {
    // A visible chat must not claim shortcuts until its page reports focus.
    const contexts = new Map<string, unknown>();
    const provider = new VscodeChatViewAdapter(fakeEnv(undefined, contexts), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);
    current.show();
    current.ready();
    expect(contexts.get("omp.chatFocus")).toBe(false);

    // Moving between webview controls retains focus; leaving the webview releases it.
    current.receive({ kind: "setChatFocus", focused: true });
    expect(contexts.get("omp.chatFocus")).toBe(true);
    current.receive({ kind: "setChatFocus", focused: false });
    expect(contexts.get("omp.chatFocus")).toBe(false);

    // Hiding or unloading clears focus and rejects late reports from the old page.
    current.receive({ kind: "setChatFocus", focused: true });
    current.hide();
    current.receive({ kind: "setChatFocus", focused: true });
    expect(contexts.get("omp.chatFocus")).toBe(false);
    current.show();
    expect(contexts.get("omp.chatFocus")).toBe(false);
    current.receive({ kind: "setChatFocus", focused: true });
    current.receive({ kind: "pageUnloading" });
    current.receive({ kind: "setChatFocus", focused: true });
    expect(contexts.get("omp.chatFocus")).toBe(false);

    // A reloaded page can regain focus, but disposing either owner clears it.
    current.ready();
    current.receive({ kind: "setChatFocus", focused: true });
    expect(contexts.get("omp.chatFocus")).toBe(true);
    current.dispose();
    expect(contexts.get("omp.chatFocus")).toBe(false);
    const replacement = fakeView();
    provider.resolveWebviewView(replacement.view as never);
    replacement.show();
    replacement.ready();
    replacement.receive({ kind: "setChatFocus", focused: true });
    expect(contexts.get("omp.chatFocus")).toBe(true);
    provider.dispose();
    expect(contexts.get("omp.chatFocus")).toBe(false);
  });

  test("a view replaced before it closes no longer reaches the chat", () => {
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const intents: WebviewIntent[] = [];
    provider.onIntent((intent) => intents.push(intent));
    const old = fakeView();
    provider.resolveWebviewView(old.view as never);
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);
    current.show();
    current.ready();

    // The old page's intents are dropped, and its late close leaves the current view connected.
    old.receive({ kind: "webviewReady" });
    old.dispose();
    expect(intents).toEqual([{ kind: "webviewReady" }]);
    expect(provider.isVisible()).toBe(true);
    const message = envelope({ kind: "focusComposer" });
    provider.post(message);
    expect(current.messages).toContainEqual(message);

    // Resolving the same view again delivers each intent once.
    provider.resolveWebviewView(current.view as never);
    intents.length = 0;
    current.ready();
    expect(intents).toEqual([{ kind: "webviewReady" }]);
  });

  test("emits a policy that only the extension's own resources and embedded images satisfy", () => {
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);

    // The shell must carry the policy, and its scripts must match the nonce it grants.
    const html = current.view.webview.html;
    const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
    expect(policy).toBeDefined();
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("img-src vscode-webview://test data:");
    expect(policy).not.toContain("https:");
    const nonce = /<script nonce="([^"]+)"/.exec(html)?.[1];
    expect(nonce).toBeDefined();
    expect(policy).toContain(`script-src 'nonce-${nonce}'`);
    for (const script of html.matchAll(/<script nonce="([^"]+)"/g)) {
      expect(script[1]).toBe(nonce);
    }
  });

  test("hands the webview the display language and its translations", () => {
    // The page learns its language from the html element and its translations from the boot script.
    const provider = new VscodeChatViewAdapter(
      fakeEnv(undefined, undefined, "it", { X: "Y" }),
      {} as never,
      {
        transcriptDensity: "comfortable",
        subagentSortOrder: "newestFirst",
        collapseThinking: false,
        thinkingPreviewLines: 5,
        autoExpandToolOutput: false,
        toolOutputPreviewLines: 5,
        toolInputPreviewLines: 5,
        showStatusLine: true,
        showTips: true,
        showDictation: false,
      },
    );
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);

    expect(current.view.webview.html).toContain('<html lang="it">');
    expect(current.view.webview.html).toContain('"Y"');
  });

  test("a language the extension chose wins over VS Code's, and English brings no bundle", () => {
    // VS Code runs in Italian, but the setting forces English: the page must not pick up Italian.
    const provider = new VscodeChatViewAdapter(
      fakeEnv(undefined, undefined, "it", { X: "Y" }),
      {} as never,
      {
        transcriptDensity: "comfortable",
        subagentSortOrder: "newestFirst",
        collapseThinking: false,
        thinkingPreviewLines: 5,
        autoExpandToolOutput: false,
        toolOutputPreviewLines: 5,
        toolInputPreviewLines: 5,
        showStatusLine: true,
        showTips: true,
        showDictation: false,
      },
      { language: "en", bundle: undefined, settingDescriptions: undefined },
    );
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);

    expect(current.view.webview.html).toContain('<html lang="en">');
    expect(current.view.webview.html).not.toContain('"Y"');
  });

  test("reports visibility of the current view and queues during reload", async () => {
    // Visibility follows the view alone, not focus, so a shown but unfocused chat counts as visible.
    const provider = new VscodeChatViewAdapter(fakeEnv({ focused: false }), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);
    expect(provider.isVisible()).toBe(false);
    current.show();
    current.ready();
    expect(provider.isVisible()).toBe(true);

    // Selecting another view or hiding the bar makes the chat not visible.
    current.hide();
    expect(provider.isVisible()).toBe(false);
    current.show();

    // Queue a reveal until the reloaded page reports ready.
    current.receive({ kind: "pageUnloading" });
    await provider.reveal("c1", "reloaded-request");
    expect(current.messages.some((message) => message.kind === "conversation")).toBe(false);
    current.ready();
    expect(current.messages.at(-1)).toEqual(
      envelope({ kind: "reveal", requestId: "reloaded-request" }),
    );

    // Disposing removes the webview and its visibility.
    current.dispose();
    expect(provider.isVisible()).toBe(false);
  });

  test("sends the time left on a question update and recalculates it on reload", () => {
    // Keep the original host deadline when a new webview asks for a snapshot.
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    const bridge = provider.bridge("c1");
    const form = pendingForm("timed");
    const pendingAsk = { ...form, deadlineMs: 130_000 };
    provider.resolveWebviewView(current.view as never);
    provider.onIntent((intent) => {
      if (intent.kind === "webviewReady") {
        bridge.post({ kind: "snapshot", state: readySnapshot({ pendingAsk }) });
      }
    });
    current.ready();

    // Deliver a question update with ten seconds left on the host.
    const clock = spyOn(performance, "now").mockReturnValue(120_000);
    try {
      bridge.post({ kind: "delta", delta: { kind: "pendingAsk", value: pendingAsk } });

      // Only a duration reaches the webview.
      expect(current.messages.at(-1)).toEqual({
        kind: "conversation",
        conversationId: "c1",
        message: {
          kind: "delta",
          delta: { kind: "pendingAsk", value: { ...form, remainingMs: 10_000 } },
        },
      });

      // Reload seven seconds later and rebuild the form from the fresh snapshot.
      current.receive({ kind: "pageUnloading" });
      clock.mockReturnValue(127_000);
      current.ready();

      // The same question now has three seconds left.
      expect(current.messages.at(-1)).toEqual({
        kind: "conversation",
        conversationId: "c1",
        message: {
          kind: "snapshot",
          state: { ...readySnapshot(), pendingAsk: { ...form, remainingMs: 3_000 } },
        },
      });
    } finally {
      clock.mockRestore();
    }
  });

  test("delivers the latest queued reveal after the ready snapshot", async () => {
    // Queue two notification actions before the revealed page finishes loading.
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);
    provider.onIntent((intent) => {
      if (intent.kind === "webviewReady") {
        provider.bridge("c1").post({ kind: "snapshot", state: {} as HostSnapshot });
      }
    });
    await provider.reveal("c1", "first-request");
    await provider.reveal("c1", "latest-request");
    expect(current.messages).toEqual([]);

    // Post the snapshot before the target so the matching control exists when focused.
    current.ready();
    // The queued reveal is delivered after the snapshot it must navigate within.
    const delivered = current.messages.filter((message) => message.kind !== "settings");
    expect(delivered).toHaveLength(2);
    expect(delivered[0]).toMatchObject({ message: { kind: "snapshot" } });
    expect(delivered[1]).toEqual(envelope({ kind: "reveal", requestId: "latest-request" }));
  });

  test("delivers queued context in order only after the view is ready", () => {
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const first = envelope({
      kind: "addContextChip",
      chip: { kind: "openedFile", path: "one.ts" },
    });
    const second = envelope({
      kind: "addContextChip",
      chip: { kind: "selection", path: "two.ts", startLine: 1, endLine: 2 },
    });
    const chips = (messages: HostMessage[]) =>
      messages.filter(
        (message) => message.kind === "conversation" && message.message.kind === "addContextChip",
      );
    const current = fakeView();
    provider.post(first);
    provider.bridge("c1").post({ kind: "delta", delta: { kind: "streaming", value: true } });
    provider.resolveWebviewView(current.view as never);
    provider.post(second);
    expect(current.messages).toEqual([]);
    current.ready();
    expect(chips(current.messages)).toEqual([first, second]);
    current.ready();
    expect(chips(current.messages)).toEqual([first, second]);
    current.dispose();

    const replacement = fakeView();
    provider.resolveWebviewView(replacement.view as never);
    provider.post(first);
    expect(replacement.messages).toEqual([]);
    replacement.ready();
    expect(chips(replacement.messages)).toEqual([first]);
  });

  test("coalesces pending composer focus requests and delivers live messages", () => {
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);
    provider.bridge("c1").post({ kind: "focusComposer" });
    provider.bridge("c2").post({ kind: "focusComposer" });
    current.ready();
    provider.bridge("c2").post({ kind: "delta", delta: { kind: "streaming", value: true } });
    // One request survives the wait, and it names the conversation asked last.
    expect(current.messages.filter((message) => message.kind !== "settings")).toEqual([
      envelope({ kind: "focusComposer" }, "c2"),
      envelope({ kind: "delta", delta: { kind: "streaming", value: true } }, "c2"),
    ]);
  });

  test("updates the live webview and recreates it with the latest display settings", () => {
    // Resolve a webview whose page has not signalled readiness yet.
    const provider = new VscodeChatViewAdapter(fakeEnv(), {} as never, {
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    const current = fakeView();
    provider.resolveWebviewView(current.view as never);
    provider.updateSettings({
      transcriptDensity: "compact",
      subagentSortOrder: "newestFirst",
      collapseThinking: true,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: true,
      toolOutputPreviewLines: 8,
      toolInputPreviewLines: 3,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    expect(current.messages).toEqual([]);

    // Readiness delivers the preferences that changed before the page was listening.
    current.ready();
    expect(current.messages).toEqual([
      {
        kind: "settings",
        settings: {
          transcriptDensity: "compact",
          subagentSortOrder: "newestFirst",
          collapseThinking: true,
          thinkingPreviewLines: 5,
          autoExpandToolOutput: true,
          toolOutputPreviewLines: 8,
          toolInputPreviewLines: 3,
          showStatusLine: true,
          showTips: true,
          showDictation: false,
        },
      },
    ]);

    // A ready page receives later changes without rebuilding its HTML.
    provider.updateSettings({
      transcriptDensity: "comfortable",
      subagentSortOrder: "newestFirst",
      collapseThinking: false,
      thinkingPreviewLines: 5,
      autoExpandToolOutput: false,
      toolOutputPreviewLines: 5,
      toolInputPreviewLines: 5,
      showStatusLine: true,
      showTips: true,
      showDictation: false,
    });
    expect(current.messages).toEqual([
      {
        kind: "settings",
        settings: {
          transcriptDensity: "compact",
          subagentSortOrder: "newestFirst",
          collapseThinking: true,
          thinkingPreviewLines: 5,
          autoExpandToolOutput: true,
          toolOutputPreviewLines: 8,
          toolInputPreviewLines: 3,
          showStatusLine: true,
          showTips: true,
          showDictation: false,
        },
      },
      {
        kind: "settings",
        settings: {
          transcriptDensity: "comfortable",
          subagentSortOrder: "newestFirst",
          collapseThinking: false,
          thinkingPreviewLines: 5,
          autoExpandToolOutput: false,
          toolOutputPreviewLines: 5,
          toolInputPreviewLines: 5,
          showStatusLine: true,
          showTips: true,
          showDictation: false,
        },
      },
    ]);

    // Reloading the page repeats readiness without resolving a new view.
    current.messages.length = 0;
    current.ready();
    expect(current.messages.at(-1)).toEqual({
      kind: "settings",
      settings: {
        transcriptDensity: "comfortable",
        subagentSortOrder: "newestFirst",
        collapseThinking: false,
        thinkingPreviewLines: 5,
        autoExpandToolOutput: false,
        toolOutputPreviewLines: 5,
        toolInputPreviewLines: 5,
        showStatusLine: true,
        showTips: true,
        showDictation: false,
      },
    });

    // A replacement page starts from the latest preferences, not the original HTML.
    current.dispose();
    const replacement = fakeView();
    provider.resolveWebviewView(replacement.view as never);
    replacement.ready();
    expect(replacement.messages).toEqual([
      {
        kind: "settings",
        settings: {
          transcriptDensity: "comfortable",
          subagentSortOrder: "newestFirst",
          collapseThinking: false,
          thinkingPreviewLines: 5,
          autoExpandToolOutput: false,
          toolOutputPreviewLines: 5,
          toolInputPreviewLines: 5,
          showStatusLine: true,
          showTips: true,
          showDictation: false,
        },
      },
    ]);
  });
});
