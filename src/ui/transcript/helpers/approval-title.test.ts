// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { splitApprovalTitle } from "./approval-title";

test("bash command becomes an input block", () => {
  expect(splitApprovalTitle("Allow tool: bash\nCommand: rm -rf /tmp/x")).toEqual({
    toolLine: "Allow tool: bash",
    detailLines: [],
    metas: [],
    input: { label: "Command", text: "rm -rf /tmp/x" },
    trailingLines: [],
  });
});

test("eval keeps language as metadata and code as input", () => {
  expect(
    splitApprovalTitle("Allow tool: eval\nLanguage: python\nCode:\nprint(1)\nprint(2)"),
  ).toEqual({
    toolLine: "Allow tool: eval",
    detailLines: [],
    metas: [{ label: "Language", value: "python" }],
    input: { label: "Code", text: "print(1)\nprint(2)" },
    trailingLines: [],
  });
});

test("eval accepts a Source input", () => {
  expect(splitApprovalTitle("Allow tool: eval\nLanguage: javascript\nSource:\nlet x = 1;")).toEqual(
    {
      toolLine: "Allow tool: eval",
      detailLines: [],
      metas: [{ label: "Language", value: "javascript" }],
      input: { label: "Source", text: "let x = 1;" },
      trailingLines: [],
    },
  );
});

test("write keeps path as metadata and content as input", () => {
  expect(
    splitApprovalTitle("Allow tool: write\nPath: src/app.ts\nContent:\nline one\n\nline three"),
  ).toEqual({
    toolLine: "Allow tool: write",
    detailLines: [],
    metas: [{ label: "Path", value: "src/app.ts" }],
    input: { label: "Content", text: "line one\n\nline three" },
    trailingLines: [],
  });
});

test("read and glob keep paths as metadata without an input block", () => {
  expect(splitApprovalTitle("Allow tool: read\nPath: src/app.ts")).toEqual({
    toolLine: "Allow tool: read",
    detailLines: [],
    metas: [{ label: "Path", value: "src/app.ts" }],
    trailingLines: [],
  });
  expect(splitApprovalTitle("Allow tool: glob\nPath: src/**/*.ts")).toEqual({
    toolLine: "Allow tool: glob",
    detailLines: [],
    metas: [{ label: "Path", value: "src/**/*.ts" }],
    trailingLines: [],
  });
});

test("grep keeps pattern and path as metadata in order", () => {
  expect(splitApprovalTitle("Allow tool: grep\nPattern: foo\nPath: src; docs")).toEqual({
    toolLine: "Allow tool: grep",
    detailLines: [],
    metas: [
      { label: "Pattern", value: "foo" },
      { label: "Path", value: "src; docs" },
    ],
    trailingLines: [],
  });
});

test("MCP arguments become an input block", () => {
  expect(splitApprovalTitle('Allow tool: mcp__server__tool\nArguments:\n{"a": 1}')).toEqual({
    toolLine: "Allow tool: mcp__server__tool",
    detailLines: [],
    metas: [],
    input: { label: "Arguments", text: '{"a": 1}' },
    trailingLines: [],
  });
});

test("descriptions and reasons stay above the input", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: bash\nReason: writes outside the workspace\nCommand: printf 'hi'\nPath: /tmp",
    ),
  ).toEqual({
    toolLine: "Allow tool: bash",
    detailLines: ["Reason: writes outside the workspace"],
    metas: [],
    input: { label: "Command", text: "printf 'hi'\nPath: /tmp" },
    trailingLines: [],
  });
});

test("marker-like lines inside input stay part of the input", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: eval\nCode:\n# Path: not metadata\nprint('Command: also not a marker')",
    ),
  ).toEqual({
    toolLine: "Allow tool: eval",
    detailLines: [],
    metas: [],
    input: {
      label: "Code",
      text: "# Path: not metadata\nprint('Command: also not a marker')",
    },
    trailingLines: [],
  });
});

test("unrecognized details are preserved verbatim", () => {
  expect(
    splitApprovalTitle("Allow tool: bash\nScope: workspace\nWarning: slow\nCommand: pwd"),
  ).toEqual({
    toolLine: "Allow tool: bash",
    detailLines: ["Scope: workspace", "Warning: slow"],
    metas: [],
    input: { label: "Command", text: "pwd" },
    trailingLines: [],
  });
});

test("markers outside their tool context stay verbatim", () => {
  expect(splitApprovalTitle("Allow tool: custom\nCode:\nprint('hi')\nPath: /tmp")).toEqual({
    toolLine: "Allow tool: custom",
    detailLines: ["Code:", "print('hi')", "Path: /tmp"],
    metas: [],
    trailingLines: [],
  });
  expect(splitApprovalTitle("Allow tool: bash\nCode: print('hi')")).toEqual({
    toolLine: "Allow tool: bash",
    detailLines: ["Code: print('hi')"],
    metas: [],
    trailingLines: [],
  });
  expect(splitApprovalTitle("Allow tool: eval\nPath: /tmp\nCode: print('hi')")).toEqual({
    toolLine: "Allow tool: eval",
    detailLines: ["Path: /tmp"],
    metas: [],
    input: { label: "Code", text: "print('hi')" },
    trailingLines: [],
  });
});

test("folder grant listings end the input and stay readable", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: write\nPath: src/app.ts\nContent:\nline one\nFolder: src — 3 entries\n  - a.ts\n  - b.ts\n  … 1 more",
    ),
  ).toEqual({
    toolLine: "Allow tool: write",
    detailLines: [],
    metas: [{ label: "Path", value: "src/app.ts" }],
    input: { label: "Content", text: "line one" },
    trailingLines: ["Folder: src — 3 entries", "  - a.ts", "  - b.ts", "  … 1 more"],
  });
});

test("provider safety checks end the input and stay readable", () => {
  expect(
    splitApprovalTitle(
      "Allow tool: bash\nCommand: rm -rf /tmp/x\nProvider safety checks:\n1. check passed",
    ),
  ).toEqual({
    toolLine: "Allow tool: bash",
    detailLines: [],
    metas: [],
    input: { label: "Command", text: "rm -rf /tmp/x" },
    trailingLines: ["Provider safety checks:", "1. check passed"],
  });
});

test("ambiguous empty input falls back to the original text", () => {
  expect(splitApprovalTitle("Allow tool: bash\nCommand:")).toEqual({
    toolLine: "Allow tool: bash",
    detailLines: ["Command:"],
    metas: [],
    trailingLines: [],
  });
});

test("titles without recognized markers stay verbatim", () => {
  expect(
    splitApprovalTitle('Approve plan "Refactor" and start implementation?\n\n# Refactor'),
  ).toEqual({
    toolLine: 'Approve plan "Refactor" and start implementation?',
    detailLines: ["", "# Refactor"],
    metas: [],
    trailingLines: [],
  });
});

test("literal appendix headings and incomplete listings stay inside file content", () => {
  for (const body of [
    "intro\nFolder: docs\nmore",
    "intro\nFolder: docs",
    "intro\nFolder: docs — 1 entry\n  - example\nmore",
    "intro\nProvider safety checks:\n1. example\nmore",
    "intro\nProvider safety checks: example",
  ]) {
    const result = splitApprovalTitle(`Allow tool: write\nContent:\n${body}`);
    expect(result.input?.text).toBe(body);
    expect(result.trailingLines).toEqual([]);
  }
});

test("only a terminal folder listing and numbered safety checks leave the input", () => {
  const body = "intro\nFolder: docs\nmore";
  const footer = [
    "Folder: src — 1 entry (0 folders, 1 file)",
    "  - app.ts",
    "Provider safety checks:",
    "1. first",
    "2. second",
  ];
  const result = splitApprovalTitle(`Allow tool: write\nContent:\n${body}\n${footer.join("\n")}`);
  expect(result.input?.text).toBe(body);
  expect(result.trailingLines).toEqual(footer);
});
