// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, setSystemTime, test } from "bun:test";
import type { WebviewIntent } from "../protocol/webview-messages";
import { StarCardReminder } from "./star-card-reminder";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Opens a window whose storage is shared with every other window given the same map. */
function openWindow(stored: Map<string, unknown>) {
  const due: Array<number | null> = [];
  let onIntent: (intent: WebviewIntent) => void = () => {};
  let onWindowState: (state: { focused: boolean }) => void = () => {};
  const reminder = new StarCardReminder(
    {
      window: {
        onDidChangeWindowState: (listener: typeof onWindowState) => {
          onWindowState = listener;
          return { dispose() {} };
        },
      },
    } as never,
    { warn() {} } as never,
    {
      get: (key: string) => stored.get(key),
      update: async (key: string, value: unknown) => void stored.set(key, value),
    } as never,
    {
      onIntent: (listener: typeof onIntent) => {
        onIntent = listener;
        return { dispose() {} };
      },
      post: (message: { dueAt: number | null }) => due.push(message.dueAt),
    } as never,
  );

  return {
    reminder,
    due,
    openChat: () => onIntent({ kind: "webviewReady" }),
    focus: () => onWindowState({ focused: true }),
  };
}

test("the card is due a week after the chat first opened, not after the extension started", () => {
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

test("an answered card is never due again, in this window, another one or after a restart", async () => {
  const stored = new Map<string, unknown>();
  const first = openWindow(stored);
  const second = openWindow(stored);
  first.openChat();
  second.openChat();

  // The answer reaches the window it was given in at once, and the other when it gets focus.
  await first.reminder.dismiss();
  expect(first.due.at(-1)).toBeNull();
  second.focus();
  expect(second.due.at(-1)).toBeNull();

  // Opening the chat after a restart does not begin a new wait.
  const restarted = openWindow(stored);
  restarted.openChat();
  expect(restarted.due).toEqual([null]);
});
