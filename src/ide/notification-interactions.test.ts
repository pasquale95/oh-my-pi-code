// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { expect, test } from "bun:test";
import { choiceField, pendingForm, readySnapshot } from "../../test/fixtures/host-state";
import type { HostSnapshot } from "../protocol/host-state";
import { SettingsRegistry } from "../session/settings-registry-runtime";
import { VscodeChatViewAdapter } from "./chat-view";
import { NotificationInteractions } from "./notification-interactions";

const IDLE = readySnapshot({ sessionState: { sessionId: "session" } as never });

/** Creates controllable native notification actions over the real settings reader. */
function harness() {
  const state = { visible: false, enabled: true };
  const offers: Array<{
    message: string;
    titles: string[];
    resolve(value: string | undefined): void;
  }> = [];
  const opened: Array<string | undefined> = [];
  const settings = new SettingsRegistry({
    read: <T>(key: string) =>
      (key === "omp.notifications.enabled" ? state.enabled : undefined) as T | undefined,
    readLevels: () => ({ folderValues: [] }),
    onChange: () => ({ dispose() {} }),
  });
  const chatView = new VscodeChatViewAdapter(
    {
      Uri: { joinPath: () => ({ toString: () => "file:///extension/dist/webview" }) },
      window: { state: { focused: false } },
      env: { language: "en" },
      l10n: { bundle: undefined },
      commands: { executeCommand: async () => undefined },
    } as never,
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
  chatView.resolveWebviewView({
    get visible() {
      return state.visible;
    },
    webview: {
      asWebviewUri: () => ({ toString: () => "vscode-webview://test/asset" }),
      onDidReceiveMessage: () => ({ dispose() {} }),
    },
    onDidChangeVisibility: () => ({ dispose() {} }),
    onDidDispose: () => ({ dispose() {} }),
  } as never);
  chatView.reveal = async (_conversationId: string, id?: string) => {
    opened.push(id);
  };
  const notifications = new NotificationInteractions(
    {
      window: {
        // The native notification answers with the item whose stable id the test picked.
        showInformationMessage: (
          message: string,
          ...items: Array<{ id: string; title: string }>
        ) => {
          const action = Promise.withResolvers<{ id: string } | undefined>();
          offers.push({
            message,
            titles: items.map((item) => item.title),
            resolve: (id) => action.resolve(items.find((item) => item.id === id)),
          });
          return action.promise;
        },
      },
    } as never,
    { error() {} } as never,
    settings,
    chatView,
    (id) => chatView.reveal("conversation", id),
  );
  return { state, offers, opened, notifications };
}

test("notifies once per pending request and invalidates navigation when requests settle or sessions change", async () => {
  // Supply each blocking request type without exposing its contents in notification text.
  const { notifications, offers, opened } = harness();
  const pending: HostSnapshot = {
    ...IDLE,
    pendingAsk: pendingForm("ask", [choiceField("Private question", ["Yes"])]),
    pendingApprovals: [
      { requestId: "approval", title: "Private operation", options: ["Approve", "Deny"] },
    ],
    pendingGenericRequests: [{ method: "input", requestId: "input", title: "Private input" }],
  };

  // Repeated snapshots must not repeat the same attention transition.
  notifications.update(pending);
  notifications.update({ ...pending });
  expect(offers).toHaveLength(3);
  expect(offers.every(({ message }) => !message.includes("Private"))).toBe(true);
  offers[0]!.resolve("view");
  await Promise.resolve();
  expect(opened).toEqual(["ask"]);

  // Answered or cancelled requests no longer have a valid navigation target.
  notifications.update(IDLE);
  offers[1]!.resolve("view");
  await Promise.resolve();
  expect(opened).toEqual(["ask", undefined]);

  // Reusing an identifier in a different session must not revive an old action.
  notifications.update({ ...pending, sessionState: { sessionId: "other" } as never });
  offers[2]!.resolve("view");
  await Promise.resolve();
  expect(opened).toEqual(["ask", undefined, undefined]);
  expect(offers).toHaveLength(6);
  notifications.dispose();
});

test("suppresses attention while omp is visible without focus or when disabled and ignores late actions after disposal", async () => {
  // A visible chat suppresses notifications even without browser or native window focus.
  const { state, notifications, offers, opened } = harness();
  state.visible = true;
  notifications.update({ ...IDLE, pendingAsk: pendingForm("seen", []) });
  expect(offers).toHaveLength(0);

  // Leaving the view does not notify again for a request already presented there.
  state.visible = false;
  notifications.update({ ...IDLE, pendingAsk: pendingForm("seen", []) });
  expect(offers).toHaveLength(0);
  state.enabled = false;
  notifications.update({ ...IDLE, pendingAsk: pendingForm("disabled", []) });
  expect(offers).toHaveLength(0);

  // A later request opens the chat with its own target.
  state.enabled = true;
  notifications.update({ ...IDLE, pendingAsk: pendingForm("enabled", []) });
  offers[0]!.resolve("view");
  await Promise.resolve();
  expect(opened).toEqual(["enabled"]);

  // A stale notification must not act after extension resources are disposed.
  notifications.update({ ...IDLE, pendingAsk: pendingForm("late", []) });
  notifications.dispose();
  offers[1]!.resolve("view");
  await Promise.resolve();
  notifications.update({ ...IDLE, pendingAsk: pendingForm("after", []) });
  expect(opened).toEqual(["enabled"]);
  expect(offers).toHaveLength(2);
});

test("a translated notification action still opens the pending request", async () => {
  // The host installs the display language's bundle before a notification is shown.
  l10n.config({ contents: { View: "Apri" } });
  try {
    const { notifications, offers, opened } = harness();
    notifications.update({ ...IDLE, pendingAsk: pendingForm("translated", []) });
    expect(offers[0]?.message).toBe("Oh My Pi Code: omp needs your answer.");
    expect(offers[0]?.titles).toEqual(["Apri"]);
    offers[0]!.resolve("view");
    await Promise.resolve();
    expect(opened).toEqual(["translated"]);
    notifications.dispose();
  } finally {
    l10n.config({ contents: {} });
  }
});

test("notifies a dialog that omp opens while it is still starting", () => {
  // A startup dialog arrives before any session exists, while the handshake waits on it.
  const { notifications, offers } = harness();
  notifications.update({
    ...IDLE,
    sessionState: undefined,
    connectionState: "handshaking",
    pendingGenericRequests: [{ method: "input", requestId: "startup", title: "Token" }],
  });
  expect(offers).toHaveLength(1);
  notifications.dispose();
});
