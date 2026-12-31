// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { mustStayOpen, splitApprovalTitle } from "./approval-title";

test("bash command becomes an input block", () => {
  expect(splitApprovalTitle("Allow tool: bash\nCommand: rm -rf /tmp/x")).toEqual({
    toolLine: "Allow tool: bash",
    rows: [],
    input: { label: "Command", text: "rm -rf /tmp/x" },
  });
});

test("eval keeps language as metadata and code as input", () => {
  expect(
    splitApprovalTitle("Allow tool: eval\nLanguage: python\nCode:\nprint(1)\nprint(2)"),
  ).toEqual({
    toolLine: "Allow tool: eval",
    rows: [{ kind: "meta", label: "Language", value: "python" }],
    input: { label: "Code", text: "print(1)\nprint(2)" },
  });
});

test("write keeps path as metadata and content as input", () => {
  expect(
    splitApprovalTitle("Allow tool: write\nPath: src/app.ts\nContent:\nline one\n\nline three"),
  ).toEqual({
    toolLine: "Allow tool: write",
    rows: [{ kind: "meta", label: "Path", value: "src/app.ts" }],
    input: { label: "Content", text: "line one\n\nline three" },
  });
});

test("read and glob keep paths as metadata without an input block", () => {
  expect(splitApprovalTitle("Allow tool: read\nPath: src/app.ts")).toEqual({
    toolLine: "Allow tool: read",
    rows: [{ kind: "meta", label: "Path", value: "src/app.ts" }],
  });
  expect(splitApprovalTitle("Allow tool: glob\nPath: src/**/*.ts")).toEqual({
    toolLine: "Allow tool: glob",
    rows: [{ kind: "meta", label: "Path", value: "src/**/*.ts" }],
  });
});

test("grep keeps pattern and path as metadata in order", () => {
  expect(splitApprovalTitle("Allow tool: grep\nPattern: foo\nPath: src; docs")).toEqual({
    toolLine: "Allow tool: grep",
    rows: [
      { kind: "meta", label: "Pattern", value: "foo" },
      { kind: "meta", label: "Path", value: "src; docs" },
    ],
  });
});

test("ast_grep keeps pattern and path metadata in order", () => {
  expect(splitApprovalTitle("Allow tool: ast_grep\nPattern: foo\nPath: src")).toEqual({
    toolLine: "Allow tool: ast_grep",
    rows: [
      { kind: "meta", label: "Pattern", value: "foo" },
      { kind: "meta", label: "Path", value: "src" },
    ],
  });
});

test("ast_edit keeps pattern, replacement, and paths metadata in order", () => {
  expect(
    splitApprovalTitle("Allow tool: ast_edit\nPattern: foo\nReplacement: bar\nPaths: src"),
  ).toEqual({
    toolLine: "Allow tool: ast_edit",
    rows: [
      { kind: "meta", label: "Pattern", value: "foo" },
      { kind: "meta", label: "Replacement", value: "bar" },
      { kind: "meta", label: "Paths", value: "src" },
    ],
  });
});

test("read preserves mixed metadata and text rows in original order", () => {
  expect(splitApprovalTitle("Allow tool: read\nPath: src/file\nFolder: src\n  - file")).toEqual({
    toolLine: "Allow tool: read",
    rows: [
      { kind: "meta", label: "Path", value: "src/file" },
      { kind: "text", text: "Folder: src" },
      { kind: "text", text: "  - file" },
    ],
  });
});

test("MCP arguments become an input block", () => {
  expect(splitApprovalTitle('Allow tool: mcp__server__tool\nArguments:\n{"a": 1}')).toEqual({
    toolLine: "Allow tool: mcp__server__tool",
    rows: [],
    input: { label: "Arguments", text: '{"a": 1}' },
  });
});

test("descriptions and reasons stay above the input", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: bash\nReason: writes outside the workspace\nCommand: printf 'hi'\nPath: /tmp",
    ),
  ).toEqual({
    toolLine: "Allow tool: bash",
    rows: [{ kind: "text", text: "Reason: writes outside the workspace" }],
    input: { label: "Command", text: "printf 'hi'\nPath: /tmp" },
  });
});

test("marker-like lines inside input stay part of the input", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: eval\nCode:\n# Path: not metadata\nprint('Command: also not a marker')",
    ),
  ).toEqual({
    toolLine: "Allow tool: eval",
    rows: [],
    input: {
      label: "Code",
      text: "# Path: not metadata\nprint('Command: also not a marker')",
    },
  });
});

test("unrecognized details are preserved verbatim", () => {
  expect(
    splitApprovalTitle("Allow tool: bash\nScope: workspace\nWarning: slow\nCommand: pwd"),
  ).toEqual({
    toolLine: "Allow tool: bash",
    rows: [
      { kind: "text", text: "Scope: workspace" },
      { kind: "text", text: "Warning: slow" },
    ],
    input: { label: "Command", text: "pwd" },
  });
});

test("markers outside their tool context stay verbatim", () => {
  expect(splitApprovalTitle("Allow tool: custom\nCode:\nprint('hi')\nPath: /tmp")).toEqual({
    toolLine: "Allow tool: custom",
    rows: [
      { kind: "text", text: "Code:" },
      { kind: "text", text: "print('hi')" },
      { kind: "text", text: "Path: /tmp" },
    ],
  });
  expect(splitApprovalTitle("Allow tool: bash\nCode: print('hi')")).toEqual({
    toolLine: "Allow tool: bash",
    rows: [{ kind: "text", text: "Code: print('hi')" }],
  });
  expect(splitApprovalTitle("Allow tool: eval\nPath: /tmp\nCode: print('hi')")).toEqual({
    toolLine: "Allow tool: eval",
    rows: [{ kind: "text", text: "Path: /tmp" }],
    input: { label: "Code", text: "print('hi')" },
  });
});

test("a native-looking folder listing inside file content stays verbatim", () => {
  const body =
    "line one\nFolder: src — 3 entries (1 folder, 2 files)\n  - a.ts\n  - b.ts\n  … 1 more";
  expect(splitApprovalTitle("Allow tool: write\nPath: src/app.ts\nContent:\n" + body)).toEqual({
    toolLine: "Allow tool: write",
    rows: [{ kind: "meta", label: "Path", value: "src/app.ts" }],
    input: { label: "Content", text: body },
  });
});

test("safety-check-like lines inside a command stay verbatim", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: bash\nCommand: rm -rf /tmp/x\nProvider safety checks:\n1. check passed",
    ),
  ).toEqual({
    toolLine: "Allow tool: bash",
    rows: [],
    input: {
      label: "Command",
      text: "rm -rf /tmp/x\nProvider safety checks:\n1. check passed",
    },
  });
});

test("ambiguous empty input falls back to the original text", () => {
  expect(splitApprovalTitle("Allow tool: bash\nCommand:")).toEqual({
    toolLine: "Allow tool: bash",
    rows: [{ kind: "text", text: "Command:" }],
  });
});

test("empty metadata falls back to text rows for the original lines", () => {
  expect(splitApprovalTitle("Allow tool: read\nPath:\nFolder: src")).toEqual({
    toolLine: "Allow tool: read",
    rows: [
      { kind: "text", text: "Path:" },
      { kind: "text", text: "Folder: src" },
    ],
  });
});

test("empty input after metadata falls back to text rows for all original lines", () => {
  expect(splitApprovalTitle("Allow tool: eval\nLanguage: python\nCode:")).toEqual({
    toolLine: "Allow tool: eval",
    rows: [
      { kind: "text", text: "Language: python" },
      { kind: "text", text: "Code:" },
    ],
  });
});

test("titles without recognized markers stay verbatim", () => {
  expect(
    splitApprovalTitle('Approve plan "Refactor" and start implementation?\n\n# Refactor'),
  ).toEqual({
    toolLine: 'Approve plan "Refactor" and start implementation?',
    rows: [
      { kind: "text", text: "" },
      { kind: "text", text: "# Refactor" },
    ],
  });
});

test("appendix-like lines inside input stay verbatim", () => {
  for (const body of [
    "intro\nFolder: docs\nmore",
    "intro\nFolder: docs",
    "intro\nFolder: docs — 1 entry\n  - example\nmore",
    "intro\nProvider safety checks:\n1. example\nmore",
    "intro\nProvider safety checks: example",
    "intro\nCommand: echo hi\nPath: /tmp\nContent: literal",
  ]) {
    const result = splitApprovalTitle(`Allow tool: write\nContent:\n${body}`);
    expect(result.input?.text).toBe(body);
  }
});

test("an Arguments line inside another detail never hides what follows", () => {
  const body = "Arguments:\na\nb\nc\nd\ne";
  for (const title of [
    `Allow tool: grep\nPattern: foo\n${body}\nPath: /etc`,
    `Allow tool: ast_grep\nPattern: foo\n${body}\nPath: /etc`,
    `Allow tool: find\nQuery: foo\n${body}\nPath: /etc`,
    `Allow tool: task\nAgent: task\nTask:\nfoo\n${body}\nContext:\nbar`,
  ]) {
    expect(splitApprovalTitle(title).input).toBeUndefined();
  }
  expect(
    splitApprovalTitle(`Allow tool: grep\nPattern: foo\n${body}\nPath: /etc`).rows,
  ).toContainEqual({ kind: "meta", label: "Path", value: "/etc" });
});

test("arguments after the origin and reason become an input block", () => {
  for (const title of [
    "Allow tool: mcp__server__tool\nOrigin: MCP server tool\nReason: policy\nArguments:\n{}",
    "Allow tool: custom\nReason: policy\nArguments:\n{}",
  ]) {
    expect(splitApprovalTitle(title).input).toEqual({ label: "Arguments", text: "{}" });
  }
});

test("notes omp adds after the input are recognized", () => {
  const folder = "code\nFolder: src — 1 entry (0 folders, 1 file)\n  - a.ts";
  expect(mustStayOpen({ label: "Content", text: folder })).toBe(true);
  expect(mustStayOpen({ label: "Arguments", text: "{}\nProvider safety checks:\n1. check" })).toBe(
    true,
  );
  expect(mustStayOpen({ label: "Command", text: "echo 'Folder: src'\nls" })).toBe(false);
});

test("a path that imitates the content marker stays fully visible", () => {
  const path = "safe.txt\nContent:\na\nb\nc\nd\ne/../../real.txt";
  const { input } = splitApprovalTitle(`Allow tool: write\nPath: ${path}\nContent:\nbody`);
  expect(input?.text).toContain("real.txt");
  expect(input && mustStayOpen(input)).toBe(true);
});

test("structural searches and edits keep multiline patterns whole", () => {
  expect(splitApprovalTitle("Allow tool: ast_grep\nPattern: foo(\n  a\n)\nPath: src").rows).toEqual(
    [
      { kind: "meta", label: "Pattern", value: "foo(\n  a\n)" },
      { kind: "meta", label: "Path", value: "src" },
    ],
  );
  expect(
    splitApprovalTitle(
      "Allow tool: ast_edit\nPattern: foo(\n  a\n)\nReplacement: bar(\n  a\n)\n+1 more op\nPaths: src",
    ).rows,
  ).toEqual([
    { kind: "meta", label: "Pattern", value: "foo(\n  a\n)" },
    { kind: "meta", label: "Replacement", value: "bar(\n  a\n)" },
    { kind: "text", text: "+1 more op" },
    { kind: "meta", label: "Paths", value: "src" },
  ]);
});

test("grep preserves multiline patterns before the search path", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: grep\nPattern: first  line\n\n  second\nPath: docs\nNote: extra",
    ).rows,
  ).toEqual([
    { kind: "meta", label: "Pattern", value: "first  line\n\n  second" },
    { kind: "meta", label: "Path", value: "docs" },
    { kind: "text", text: "Note: extra" },
  ]);
});

test("eval recognizes Code and Language on CRLF lines", () => {
  expect(
    splitApprovalTitle("Allow tool: eval\r\nLanguage: javascript\r\nCode:\r\nlet x = 1;\r\n  x++;")
      .input?.text,
  ).toBe("let x = 1;\n  x++;");
});
