// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, setSystemTime, test } from "bun:test";
import type { WebviewIntent } from "../protocol/webview-messages";
import { StarCardReminder } from "./star-card-reminder";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

interface WindowOptions {
  openResult?: boolean;
  failUpdates?: boolean;
}

/** Opens a window whose storage is shared with every other window given the same map. */
function openWindow(stored: Map<string, unknown>, options: WindowOptions = {}) {
  const due: Array<number | null> = [];
  const openedUrls: string[] = [];
  const warnings: string[] = [];
  let disposedListeners = 0;
  let onIntent: (intent: WebviewIntent) => void = () => {};
  let onWindowState: (state: { focused: boolean }) => void = () => {};
  const reminder = new StarCardReminder(
    {
      env: {
        openExternal: async (uri: { value: string }) => {
          openedUrls.push(uri.value);

          return options.openResult ?? true;
        },
      },
      Uri: {
        parse: (value: string) => ({ value }),
      },
      window: {
        onDidChangeWindowState: (listener: typeof onWindowState) => {
          onWindowState = listener;

          return { dispose: () => void disposedListeners++ };
        },
      },
    } as never,
    { warn: (message: string) => warnings.push(message) } as never,
    {
      get: (key: string) => stored.get(key),
      update: async (key: string, value: unknown) => {
        // Like VS Code, keep the value in memory before saving it.
        stored.set(key, value);
        if (options.failUpdates) {
          throw new Error("disk full");
        }
      },
    } as never,
    {
      onIntent: (listener: typeof onIntent) => {
        onIntent = listener;

        return { dispose: () => void disposedListeners++ };
      },
      post: (message: { dueAt: number | null }) => due.push(message.dueAt),
    } as never,
  );

  return {
    reminder,
    due,
    openedUrls,
    warnings,
    disposedListeners: () => disposedListeners,
    openChat: () => onIntent({ kind: "webviewReady" }),
    focus: (focused = true) => onWindowState({ focused }),
  };
}

test("the card is due a week after the chat first opened, not after the extension started", () => {
  // Start with empty shared storage and a fixed clock.
  const stored = new Map<string, unknown>();
  const start = Date.UTC(2030, 0, 1);
  try {
    // Starting without opening the chat does not begin the wait.
    setSystemTime(start);
    const window = openWindow(stored);
    expect(stored.size).toBe(0);

    // The first opening begins it, and a later one does not begin it again.
    setSystemTime(start + 1000);
    window.openChat();
    setSystemTime(start + 5000);
    window.openChat();
    expect(window.due).toEqual([start + 1000 + WEEK_MS, start + 1000 + WEEK_MS]);
  } finally {
    setSystemTime();
  }
});

test("open dismisses the card only when VS Code confirms the external link", async () => {
  // Prepare a window whose star card is eligible.
  const start = Date.UTC(2030, 0, 1);
  const stored = new Map<string, unknown>([["starCard", start]]);
  const cancelled = openWindow(stored, { openResult: false });
  cancelled.openChat();

  // Cancelling the VS Code confirmation leaves the card eligible.
  await cancelled.reminder.open();
  expect(cancelled.openedUrls).toEqual(["https://github.com/pasquale95/oh-my-pi-code"]);
  expect(cancelled.due).toEqual([start]);
  expect(stored.get("starCard")).toBe(start);

  // Confirming the link saves "done" and hides the card.
  const confirmed = openWindow(stored, { openResult: true });
  confirmed.openChat();
  await confirmed.reminder.open();
  expect(confirmed.due).toEqual([start, null]);
  expect(stored.get("starCard")).toBe("done");
});

test("an answered card is never due again, and unchanged focus events post nothing", async () => {
  // Open two windows sharing the same global state.
  const start = Date.UTC(2030, 0, 1);
  const stored = new Map<string, unknown>([["starCard", start]]);
  const first = openWindow(stored);
  const second = openWindow(stored);
  first.openChat();
  second.openChat();

  // Dismissing in one window hides it there at once and in the other on its next focus only.
  await first.reminder.dismiss();
  expect(first.due).toEqual([start, null]);
  second.focus(false);
  expect(second.due).toEqual([start]);
  second.focus(true);
  second.focus(true);
  expect(second.due).toEqual([start, null]);

  // Opening the chat after a restart does not begin a new wait.
  const restarted = openWindow(stored);
  restarted.openChat();
  expect(restarted.due).toEqual([null]);
});

test("a snoozed card is due again a month later, each time the user asks, until it is dismissed", async () => {
  // Start with a card that is due.
  const start = Date.UTC(2030, 0, 1);
  const monthMs = 30 * 24 * 60 * 60 * 1000;
  const stored = new Map<string, unknown>([["starCard", start]]);
  const window = openWindow(stored);
  try {
    setSystemTime(start);
    window.openChat();

    // Each "Maybe later" counts a month from the moment it was chosen.
    await window.reminder.snooze();
    setSystemTime(start + monthMs + 5000);
    await window.reminder.snooze();
    expect(window.due).toEqual([start, start + monthMs, start + 2 * monthMs + 5000]);

    // A restart keeps the chosen date, and closing the card ends the reminders.
    const restarted = openWindow(stored);
    restarted.openChat();
    await restarted.reminder.dismiss();
    expect(restarted.due).toEqual([start + 2 * monthMs + 5000, null]);
  } finally {
    setSystemTime();
  }
});

test("asking for later on a stale card does not undo a dismissal from another window", async () => {
  // Two windows show the card, and one of them closes it for good.
  const start = Date.UTC(2030, 0, 1);
  const stored = new Map<string, unknown>([["starCard", start]]);
  const first = openWindow(stored);
  const second = openWindow(stored);
  first.openChat();
  second.openChat();
  await first.reminder.dismiss();

  // The other window's late answer only takes its own card away.
  await second.reminder.snooze();
  expect(stored.get("starCard")).toBe("done");
  expect(second.due).toEqual([start, null]);
});

test("a failed save on dismiss logs a warning and still hides the card", async () => {
  // Dismiss the card while nothing can be saved, then return to the window.
  const start = Date.UTC(2030, 0, 1);
  const failingStore = new Map<string, unknown>([["starCard", start]]);
  const failing = openWindow(failingStore, { failUpdates: true });
  failing.openChat();
  await failing.reminder.dismiss();
  failing.focus(true);
  expect(failing.due).toEqual([start, null]);
  expect(failing.warnings).toHaveLength(1);
});

test("dispose unsubscribes from the chat view and window state", () => {
  // Open a window and dispose its reminder.
  const window = openWindow(new Map<string, unknown>());
  window.reminder.dispose();

  // Both subscriptions are released.
  expect(window.disposedListeners()).toBe(2);
});
