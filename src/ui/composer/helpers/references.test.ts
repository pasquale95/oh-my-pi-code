// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { groupSlashCommands } from "./palette-items";
import {
  commandHint,
  commandReference,
  fileReference,
  findReferences,
  issueReference,
} from "./references";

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
 * Lists the references of a composer text.
 *
 * @param args the arguments passed to findReferences
 * @returns the referring text, in order
 */
function marks(...args: Parameters<typeof findReferences>): string[] {
  return findReferences(...args).map(({ from, to }) => args[0].slice(from, to));
}

test("each family of commands has one kind of its own, the same in the list and in the message", () => {
  const sources = ["builtin", "custom", "file", "mcp_prompt", "skill", "extension"] as const;
  const commands = sources.map((source) => ({ name: `skill:${source}`, source }));

  // The kind decides the color, so the list and the message must agree on it.
  const listed = groupSlashCommands(commands).map((group) => group.options[0]!.kind);
  const written = commands.map(
    ({ name }) => commandReference(`/${name}`, commands)!.reference.kind,
  );
  expect(written).toEqual(listed as typeof written);

  // No family shares a kind with another one, or with files, pull requests and issues.
  expect(new Set([...written, "file", "pr", "issue"]).size).toBe(sources.length + 3);
});

describe("findReferences", () => {
  test("finds the command that starts the draft, by name or alias, but not an unknown one", () => {
    // Its arguments stay plain; unknown or glued names are not commands.
    expect(marks("/handoff keep the auth notes", NO_PATHS, COMMANDS)).toEqual(["/handoff"]);
    expect(marks("  /bg full", NO_PATHS, COMMANDS)).toEqual(["/bg"]);
    expect(marks("/nope", NO_PATHS, COMMANDS)).toEqual([]);
    expect(marks("/handoff, please", NO_PATHS, COMMANDS)).toEqual([]);
  });

  test("inside other text only a skill counts, and only the first one", () => {
    // A command after other text never runs, and omp runs only the first skill token.
    expect(marks("fix this /handoff", NO_PATHS, COMMANDS)).toEqual([]);
    expect(marks("use /skill:caveman and /skill:review", NO_PATHS, COMMANDS)).toEqual([
      "/skill:caveman",
    ]);
    expect(marks("use /skill:missing and /skill:review", NO_PATHS, COMMANDS)).toEqual([]);
  });

  test("a skill named in the arguments of a leading command does not count", () => {
    // The rest of a draft that starts with a command is its arguments.
    expect(marks("/handoff then /skill:caveman", NO_PATHS, COMMANDS)).toEqual(["/handoff"]);
  });

  test("finds issues and pull requests, but not lines of a file, bare numbers or longer URLs", () => {
    expect(marks("src/app.ts#55 ./app.ts#12 acme/app#12 #12 #fff", NO_PATHS, [])).toEqual([]);
    expect(
      marks('(pr://64) "issue://acme/next.js/7" pr://64#issuecomment-1', NO_PATHS, []),
    ).toEqual(["pr://64", "issue://acme/next.js/7"]);
    expect(marks("pr://64, issue://acme/app/71. pr://0 xpr://1", NO_PATHS, [])).toEqual([
      "pr://64",
      "issue://acme/app/71",
    ]);
    expect(marks("pr://64/diff pr://acme/app pr://acme/app/64/diff/1", NO_PATHS, [])).toEqual([]);
  });

  test("finds only confirmed files, in text order with the other kinds", () => {
    // An unconfirmed path stays plain.
    expect(marks("@a.ts @b.ts", new Set(["b.ts"]), [])).toEqual(["@b.ts"]);
    expect(marks("pr://1 /skill:review @a.ts", new Set(["a.ts"]), COMMANDS)).toEqual([
      "pr://1",
      "/skill:review",
      "@a.ts",
    ]);
  });

  test("a quoted path that holds something like a reference is only the file", () => {
    const text = '@"notes pr://1 /skill:review b.md" pr://2';

    expect(marks(text, new Set(["notes pr://1 /skill:review b.md"]), COMMANDS)).toEqual([
      '@"notes pr://1 /skill:review b.md"',
      "pr://2",
    ]);
  });

  test("files and issues in code stay text, but a skill omp would run there counts", () => {
    const files = new Set(["a.ts"]);

    expect(marks("`@a.ts` and `see pr://1 there` then @a.ts", files, [])).toEqual(["@a.ts"]);
    expect(marks("pr://2\n```\n@a.ts pr://1\n```\n\n    pr://3\n", files, [])).toEqual(["pr://2"]);
    expect(marks("`use /skill:review here`", files, COMMANDS)).toEqual(["/skill:review"]);
  });
});

describe("fileReference", () => {
  test("shows the name and lines, and the full path only when another file shares the name", () => {
    const label = (path: string, files: string[]) => fileReference("", path, files).label;

    expect(label("src/app.ts", ["src/app.ts"])).toBe("app.ts");
    expect(label("src/app.ts:L55-L60", ["src/app.ts"])).toBe("app.ts:55-60");
    expect(label("src/app.ts:L2-L2", ["src/app.ts"])).toBe("app.ts:2");
    expect(label("src/app.ts#9", ["src/app.ts"])).toBe("app.ts:9");
    expect(label("a/index.ts:L3", ["a/index.ts", "b/index.ts"])).toBe("a/index.ts:3");
    expect(label("C:\\work\\my app.ts", [])).toBe("my app.ts");
    expect(label("src/ui/", ["src/ui/"])).toBe("ui");
  });
});

describe("issueReference", () => {
  test("tells pull requests and issues apart, and links them when the text names the repository", () => {
    const look = (source: string) => {
      const { kind, icon, label, href } = issueReference(source);

      return [kind, icon, label, href];
    };
    expect(look("pr://acme/app/64")).toEqual([
      "pr",
      "git-pull-request",
      "app #64",
      "https://github.com/acme/app/pull/64",
    ]);
    expect(look("issue://acme/app/71")).toEqual([
      "issue",
      "issues",
      "app #71",
      "https://github.com/acme/app/issues/71",
    ]);
    expect(look("pr://64")).toEqual(["pr", "git-pull-request", "#64", undefined]);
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
