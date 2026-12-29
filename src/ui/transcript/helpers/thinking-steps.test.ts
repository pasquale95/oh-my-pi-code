// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { thinkingSteps } from "./thinking-steps";

test("each paragraph is a step, with its list and code kept beside it", () => {
  // A list and a code block with a blank line stay with the paragraph before them.
  expect(thinkingSteps("First.\n\n- a\n- b\n\nSecond:\n\n```ts\na\n\nb\n```\n\nThird.")).toEqual([
    "First.\n\n- a\n- b",
    "Second:\n\n```ts\na\n\nb\n```",
    "Third.",
  ]);
});

test("titles own every paragraph up to the next title", () => {
  // Each step runs from one title to the next.
  expect(thinkingSteps("**Plan**\n\nOne.\n\nTwo.\n\n**Check**\n\nThree.")).toEqual([
    "**Plan**\n\nOne.\n\nTwo.",
    "**Check**\n\nThree.",
  ]);
});

test("a sentence between two bold phrases is no title", () => {
  // Each paragraph stays a step of its own.
  const paragraphs = ["Intro.", "**First** do X, then **second**", "More."];
  expect(thinkingSteps(paragraphs.join("\n\n"))).toEqual(paragraphs);
});

test("an unfinished code block and empty text stay one step", () => {
  // Neither input is split.
  expect(thinkingSteps("```ts\na\n\nb")).toEqual(["```ts\na\n\nb"]);
  expect(thinkingSteps("")).toEqual([""]);
});
