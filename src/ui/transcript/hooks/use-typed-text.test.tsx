// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { typedLength, typingPace, useTypedText } from "./use-typed-text";

test("a burst of any size takes the same time to type, and a short text does not crawl", () => {
  // The pace grows with the backlog and never drops below two.
  expect(typingPace(300)).toBeCloseTo(10);
  expect(typingPace(3000)).toBeCloseTo(100);
  expect(typingPace(5)).toBe(2);
});

describe("typedLength", () => {
  test("always moves on and never passes the end", () => {
    // Normal, tiny and oversized paces each give a valid next length.
    expect(typedLength("a".repeat(800), 100, 10)).toBe(110);
    expect(typedLength("a".repeat(800), 100, 0.2)).toBe(101);
    expect(typedLength("abc", 2, 10)).toBe(3);
  });

  test("never cuts an emoji in half", () => {
    // A step that would land inside the emoji takes all of it.
    expect(typedLength("ab😀cd", 0, 3)).toBe(4);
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
  await waitFor(() => expect(view.result.current).toBe(full), { timeout: 3000 });

  // Other text is not a continuation.
  view.rerender({ text: "Bye", running: true });
  expect(view.result.current).toBe("Bye");
});

test("shows streamed text at once under reduced motion", () => {
  // The system asks for reduced motion.
  const { matchMedia } = window;
  window.matchMedia = (() => ({ matches: true })) as never;
  try {
    // More text streams into a mounted view.
    const view = renderHook(({ text }) => useTypedText(text, true), {
      initialProps: { text: "Hello" },
    });
    view.rerender({ text: "Hello there, reader" });

    // All of it shows without typing.
    expect(view.result.current).toBe("Hello there, reader");
  } finally {
    window.matchMedia = matchMedia;
  }
});
