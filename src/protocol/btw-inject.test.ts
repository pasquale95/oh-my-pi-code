// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { isCommandPrompt, splitInject } from "./btw-inject";

describe("side-question steering prompts", () => {
  test("an answer splits at its last closed steering block, which a mentioned tag cannot capture", () => {
    // Prose mentions the opener before the block, and a closer after it.
    expect(
      splitInject("Use <inject> tags. <inject> run it </inject> done </inject>", "why?"),
    ).toEqual({
      before: "Use <inject> tags. ",
      prompt: "run it",
      after: " done </inject>",
    });

    // Of two blocks the last one wins.
    expect(splitInject("<inject>a</inject><inject>b</inject>", "why?")?.prompt).toBe("b");
  });

  test("an empty block passes on the question word for word", () => {
    expect(splitInject("<inject/> On it.", " Use tabs, not spaces ")).toEqual({
      before: "",
      prompt: "Use tabs, not spaces",
      after: " On it.",
    });
    expect(splitInject("<inject>  \n </inject>", "Use tabs")?.prompt).toBe("Use tabs");
    expect(splitInject("<inject />", "Use tabs")?.prompt).toBe("Use tabs");

    // A blank question leaves nothing to pass on.
    expect(splitInject("<inject/>", " \n ")).toBeUndefined();
  });

  test("an answer without a closed block has no steering prompt", () => {
    expect(splitInject("plain answer", "why?")).toBeUndefined();
    expect(splitInject("<inject>still streaming", "why?")).toBeUndefined();
    expect(splitInject("stray </inject>", "why?")).toBeUndefined();
  });

  test("a leading slash or a skill token anywhere makes a prompt a command", () => {
    expect(isCommandPrompt("/session delete")).toBe(true);
    expect(isCommandPrompt("Check with /skill:review before changing anything")).toBe(true);
    expect(isCommandPrompt("Run the tests in src/session")).toBe(false);
  });
});
