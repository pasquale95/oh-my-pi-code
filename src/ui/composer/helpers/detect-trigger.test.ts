// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { applyTrigger, detectTrigger } from "./detect-trigger";

describe("detectTrigger — mentions", () => {
  test("detects an active @ trigger with an empty query right after typing @", () => {
    const trigger = detectTrigger("look at @", 9);
    expect(trigger).toEqual({ kind: "mention", query: "", start: 8, end: 9 });
  });

  test("detects an active @ trigger with a partial query", () => {
    const trigger = detectTrigger("look at @src/ext", 16);
    expect(trigger).toEqual({ kind: "mention", query: "src/ext", start: 8, end: 16 });
  });

  test("closes the mention trigger once a space is typed after @", () => {
    expect(detectTrigger("look at @foo bar", 16)).toBeUndefined();
  });

  test("a mention can start mid-sentence, not just at the beginning of the line", () => {
    const text = "please check @readme.md for details";
    const cursor = text.indexOf(" for");
    const trigger = detectTrigger(text, cursor);
    expect(trigger).toEqual({ kind: "mention", query: "readme.md", start: 13, end: cursor });
  });

  test("cursor before any @ never triggers", () => {
    expect(detectTrigger("hello @world", 3)).toBeUndefined();
  });

  test("only the nearest preceding @ matters when there are several", () => {
    const trigger = detectTrigger("@a.ts and @b.ts", 15);
    expect(trigger).toEqual({ kind: "mention", query: "b.ts", start: 10, end: 15 });
  });

  test("an @ inside a word, such as an email address, never opens the palette", () => {
    expect(detectTrigger("write to foo@bar.com", 20)).toBeUndefined();
    expect(detectTrigger("foo@", 4)).toBeUndefined();
  });

  test("an @ after an opening bracket or quote opens the palette, as in the CLI", () => {
    expect(detectTrigger("(@src", 5)).toEqual({ kind: "mention", query: "src", start: 1, end: 5 });
    expect(detectTrigger('"@src', 5)).toEqual({ kind: "mention", query: "src", start: 1, end: 5 });
  });

  test("an @ after a newline or at the start of the text still triggers", () => {
    expect(detectTrigger("see\n@src", 8)).toEqual({
      kind: "mention",
      query: "src",
      start: 4,
      end: 8,
    });
    expect(detectTrigger("@src", 4)).toEqual({ kind: "mention", query: "src", start: 0, end: 4 });
  });

  test("an @ inside a mention path keeps the whole path as the query", () => {
    expect(detectTrigger("@node_modules/@types", 20)).toEqual({
      kind: "mention",
      query: "node_modules/@types",
      start: 0,
      end: 20,
    });
  });
});

describe("detectTrigger — slash commands", () => {
  test("detects a slash trigger at the very start of the message", () => {
    const trigger = detectTrigger("/comp", 5);
    expect(trigger).toEqual({
      kind: "slash",
      query: "comp",
      start: 0,
      end: 5,
      isSkillOnly: false,
    });
  });

  test("leading whitespace does not stop the first word from being a command", () => {
    expect(detectTrigger("  /comp", 7)).toEqual({
      kind: "slash",
      query: "comp",
      start: 2,
      end: 7,
      isSkillOnly: false,
    });
  });

  test("a slash after other text, even on a new line, offers skills only", () => {
    expect(detectTrigger("then run /rev", 13)).toEqual({
      kind: "slash",
      query: "rev",
      start: 9,
      end: 13,
      isSkillOnly: true,
    });
    const text = "first line\n/cost";
    expect(detectTrigger(text, text.length)).toEqual({
      kind: "slash",
      query: "cost",
      start: 11,
      end: 16,
      isSkillOnly: true,
    });
  });

  test("a slash in the arguments of a leading command opens nothing", () => {
    expect(detectTrigger("/handoff see /sk", 16)).toBeUndefined();
  });

  test("does not trigger for a slash appearing mid-line (e.g. a file path)", () => {
    expect(detectTrigger("check src/foo.ts", 10)).toBeUndefined();
  });

  test("a second slash in the token, as in an absolute path, closes the trigger", () => {
    expect(detectTrigger("/usr/bin", 8)).toBeUndefined();
  });

  test("an empty query right after typing / is still a valid trigger", () => {
    const trigger = detectTrigger("/", 1);
    expect(trigger).toEqual({ kind: "slash", query: "", start: 0, end: 1, isSkillOnly: false });
  });
});

describe("detectTrigger — command arguments", () => {
  test("opens after the space that follows the leading command, before anything is typed", () => {
    expect(detectTrigger("/jobs ", 6)).toEqual({
      kind: "argument",
      command: "jobs",
      query: "",
      start: 6,
      end: 6,
    });
  });

  test("covers the first argument only", () => {
    expect(detectTrigger("/jobs ki", 8)).toEqual({
      kind: "argument",
      command: "jobs",
      query: "ki",
      start: 6,
      end: 8,
    });
    expect(detectTrigger("/jobs kill al", 13)).toBeUndefined();
  });

  test("stays closed without the space, on a later line, and for a command inside other text", () => {
    expect(detectTrigger("/jobs", 5)?.kind).toBe("slash");
    expect(detectTrigger("/jobs\nki", 8)).toBeUndefined();
    expect(detectTrigger("run /jobs ki", 12)).toBeUndefined();
  });

  test("an argument that is itself a mention or model keeps its own palette", () => {
    expect(detectTrigger("/handoff @src", 13)?.kind).toBe("mention");
    expect(detectTrigger("/handoff $gpt", 13)?.kind).toBe("model");
  });
});

describe("detectTrigger — issues", () => {
  test("detects # at the start of the text", () => {
    expect(detectTrigger("#12", 3)).toEqual({ kind: "issue", query: "12", start: 0, end: 3 });
  });

  test("detects # after whitespace", () => {
    expect(detectTrigger("see\n#fix", 8)).toEqual({
      kind: "issue",
      query: "fix",
      start: 4,
      end: 8,
    });
  });

  test("a # inside a word such as C# does not trigger", () => {
    expect(detectTrigger("write it in C#", 14)).toBeUndefined();
  });

  test("closes once a space is typed, so a markdown heading does not keep it open", () => {
    expect(detectTrigger("# Title", 7)).toBeUndefined();
  });
});

describe("detectTrigger — no active trigger", () => {
  test("plain text with no @ or / at all", () => {
    expect(detectTrigger("just a normal prompt", 10)).toBeUndefined();
  });

  test("empty text", () => {
    expect(detectTrigger("", 0)).toBeUndefined();
  });

  test("cursor at position 0", () => {
    expect(detectTrigger("@foo", 0)).toBeUndefined();
  });
});

describe("applyTrigger", () => {
  test("replaces a mention trigger span with the chosen path, cursor lands right after it", () => {
    const text = "look at @src/ex";
    const trigger = detectTrigger(text, text.length);
    if (!trigger) {
      throw new Error("expected a trigger");
    }
    const result = applyTrigger(text, trigger, "@src/extension.ts");
    expect(result.text).toBe("look at @src/extension.ts");
    expect(result.cursor).toBe(result.text.length);
  });

  test("preserves text after the trigger span", () => {
    const text = "look at @src/ex for details";
    const cursor = text.indexOf(" for");
    const trigger = detectTrigger(text, cursor);
    if (!trigger) {
      throw new Error("expected a trigger");
    }
    const result = applyTrigger(text, trigger, "@src/extension.ts");
    expect(result.text).toBe("look at @src/extension.ts for details");
  });

  test("replaces a slash trigger span with the chosen command", () => {
    const text = "/comp";
    const trigger = detectTrigger(text, text.length);
    if (!trigger) {
      throw new Error("expected a trigger");
    }
    const result = applyTrigger(text, trigger, "/compact");
    expect(result.text).toBe("/compact");
    expect(result.cursor).toBe(8);
  });
});
