// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { typedLength, useTypedText } from "./use-typed-text";

describe("typedLength", () => {
  test("types a slow stream steadily, catches up on a burst and never passes the end", () => {
    expect(typedLength("a".repeat(10), 0, 1)).toBe(3);
    expect(typedLength("a".repeat(800), 0, 1)).toBe(100);
    expect(typedLength("abc", 2, 1)).toBe(3);
  });

  test("a late step shows what the missed ones would have", () => {
    expect(typedLength("a".repeat(800), 0, 60)).toBeGreaterThan(795);
  });

  test("never cuts an emoji in half", () => {
    expect(typedLength("ab😀cd", 0, 1)).toBe(4);
  });
});

test("types streamed text to its end after the stream stops, and shows replaced text at once", async () => {
  // Text present at mount shows whole, so reopening a chat never replays it.
  const view = renderHook(({ text, running }) => useTypedText(text, running), {
    initialProps: { text: "Hello", running: true },
  });
  expect(view.result.current).toBe("Hello");

  // An arriving burst starts behind and keeps typing once the reply is complete.
  const full = `Hello${" there".repeat(10)}`;
  view.rerender({ text: full, running: true });
  expect(view.result.current).toBe("Hello");
  view.rerender({ text: full, running: false });
  expect(view.result.current.length).toBeLessThan(full.length);
  await act(() => Bun.sleep(1000));
  expect(view.result.current).toBe(full);

  // Other text is not a continuation.
  view.rerender({ text: "Bye", running: true });
  expect(view.result.current).toBe("Bye");
});

test("shows streamed text at once under reduced motion", () => {
  const { matchMedia } = window;
  window.matchMedia = (() => ({ matches: true })) as never;
  try {
    const view = renderHook(({ text }) => useTypedText(text, true), {
      initialProps: { text: "Hello" },
    });
    view.rerender({ text: "Hello there, reader" });
    expect(view.result.current).toBe("Hello there, reader");
  } finally {
    window.matchMedia = matchMedia;
  }
});
