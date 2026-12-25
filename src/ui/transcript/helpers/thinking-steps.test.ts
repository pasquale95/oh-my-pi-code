// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { thinkingSteps } from "./thinking-steps";

test("each paragraph is a step, with its list and code kept beside it", () => {
  expect(thinkingSteps("First.\n\n- a\n- b\n\nSecond:\n\n```ts\na\n\nb\n```\n\nThird.")).toEqual([
    "First.\n\n- a\n- b",
    "Second:\n\n```ts\na\n\nb\n```",
    "Third.",
  ]);
});

test("titles own every paragraph up to the next title", () => {
  expect(thinkingSteps("**Plan**\n\nOne.\n\nTwo.\n\n**Check**\n\nThree.")).toEqual([
    "**Plan**\n\nOne.\n\nTwo.",
    "**Check**\n\nThree.",
  ]);
});

test("an unfinished code block and empty text stay one step", () => {
  expect(thinkingSteps("```ts\na\n\nb")).toEqual(["```ts\na\n\nb"]);
  expect(thinkingSteps("")).toEqual([""]);
});
