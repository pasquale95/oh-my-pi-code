// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { commandHint, composerHighlights } from "./composer-highlights";

const NO_PATHS: ReadonlySet<string> = new Set();
const COMMANDS: readonly RpcAvailableSlashCommand[] = [
  { name: "handoff", source: "builtin", input: { hint: "[focus instructions]" } },
  {
    name: "jobs",
    aliases: ["bg"],
    source: "builtin",
    input: { hint: "[full|kill <id>|kill all]" },
    subcommands: [{ name: "full" }, { name: "kill", usage: "<id>|all" }],
  },
  { name: "skill:caveman", source: "skill", input: { hint: "arguments" } },
  { name: "skill:review", source: "skill", input: { hint: "arguments" } },
];

/**
 * Lists the highlighted runs of a composer text.
 *
 * @param args the arguments passed to composerHighlights
 * @returns the highlighted texts, in order
 */
function marks(...args: Parameters<typeof composerHighlights>): string[] {
  return composerHighlights(...args)
    .filter((segment) => segment.isHighlighted)
    .map((segment) => segment.text);
}

describe("composerHighlights", () => {
  test("highlights the command that starts the draft, by name or alias, but not an unknown one", () => {
    // A leading command is highlighted with its arguments left plain; unknown or glued names are not.
    expect(marks("/handoff keep the auth notes", NO_PATHS, COMMANDS, undefined)).toEqual([
      "/handoff",
    ]);
    expect(marks("  /bg full", NO_PATHS, COMMANDS, undefined)).toEqual(["/bg"]);
    expect(marks("/nope", NO_PATHS, COMMANDS, undefined)).toEqual([]);
    expect(marks("/handoff, please", NO_PATHS, COMMANDS, undefined)).toEqual([]);
  });

  test("inside other text only a skill is highlighted, and only the first one", () => {
    // A command after other text never runs, and omp runs only the first skill token.
    expect(marks("fix this /handoff", NO_PATHS, COMMANDS, undefined)).toEqual([]);
    expect(marks("use /skill:caveman and /skill:review", NO_PATHS, COMMANDS, undefined)).toEqual([
      "/skill:caveman",
    ]);
    expect(marks("use /skill:missing and /skill:review", NO_PATHS, COMMANDS, undefined)).toEqual(
      [],
    );
  });

  test("a skill named in the arguments of a leading command is not highlighted", () => {
    // The rest of a draft that starts with a command is its arguments.
    expect(marks("/handoff then /skill:caveman", NO_PATHS, COMMANDS, undefined)).toEqual([
      "/handoff",
    ]);
  });

  test("highlights owner/repo#N references but not bare numbers or colours", () => {
    // Only the owner/repo form the palette inserts is a reference.
    expect(marks("fix acme/app#12, see #12 and #fff", NO_PATHS, [], undefined)).toEqual([
      "acme/app#12",
    ]);
  });

  test("highlights only confirmed file mentions", () => {
    // An unconfirmed path stays plain.
    expect(marks("@a.ts @b.ts", new Set(["b.ts"]), [], undefined)).toEqual(["@b.ts"]);
  });

  test("highlights the open trigger, and paints nothing for one that is still empty", () => {
    // A typed trigger is painted; an argument trigger opens empty and adds nothing.
    expect(
      marks("cost $30", NO_PATHS, [], { kind: "model", query: "30", start: 5, end: 8 }),
    ).toEqual(["$30"]);
    expect(
      marks("/jobs ", NO_PATHS, COMMANDS, {
        kind: "argument",
        command: "jobs",
        query: "",
        start: 6,
        end: 6,
      }),
    ).toEqual(["/jobs"]);
  });

  test("the runs rebuild the original text", () => {
    // Arrange a draft where every kind of highlight touches plain text.
    const text = "@a.ts acme/app#1 /skill:review $x";
    const segments = composerHighlights(text, new Set(["a.ts"]), COMMANDS, {
      kind: "model",
      query: "x",
      start: 31,
      end: 33,
    });
    // Joining the runs gives back the draft unchanged.
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
  });
});

describe("commandHint", () => {
  test("shows the argument shape of a draft that is only a command", () => {
    // The hint follows a bare command with exactly one space.
    expect(commandHint("/handoff", COMMANDS)).toBe(" [focus instructions]");
    expect(commandHint("/handoff ", COMMANDS)).toBe("[focus instructions]");
    expect(commandHint("/bg", COMMANDS)).toBe(" [full|kill <id>|kill all]");
  });

  test("shows what a named subcommand still needs", () => {
    // Only a subcommand that declares a usage gets one, and only once it is complete.
    expect(commandHint("/jobs kill", COMMANDS)).toBe(" <id>|all");
    expect(commandHint("/jobs kill ", COMMANDS)).toBe("<id>|all");
    expect(commandHint("/jobs full", COMMANDS)).toBeUndefined();
    expect(commandHint("/jobs ki", COMMANDS)).toBeUndefined();
  });

  test("goes away once an argument is typed, and never shows inside other text", () => {
    // Typed arguments, text before the command and a second line all hide the hint.
    expect(commandHint("/handoff keep", COMMANDS)).toBeUndefined();
    expect(commandHint("/jobs kill 3", COMMANDS)).toBeUndefined();
    expect(commandHint("run /handoff", COMMANDS)).toBeUndefined();
    expect(commandHint("/handoff\n", COMMANDS)).toBeUndefined();
  });

  test("hides the placeholder omp sends for commands without a declared shape", () => {
    // The generic placeholder says nothing useful, so it is dropped.
    expect(commandHint("/skill:caveman", COMMANDS)).toBeUndefined();
  });
});
