// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { classifyMarkdownLink } from "./markdown-link";

describe("classifyMarkdownLink", () => {
  test("decodes local references once and selects the range start", () => {
    expect(classifyMarkdownLink(" src/file%20name.ts#L12-L18 ")).toEqual({
      kind: "file",
      path: "src/file name.ts",
      line: 12,
    });
    expect(classifyMarkdownLink("src/file%2520name.ts#5")).toEqual({
      kind: "file",
      path: "src/file%20name.ts",
      line: 5,
    });
    expect(classifyMarkdownLink("README.md#usage")).toEqual({
      kind: "file",
      path: "README.md",
      line: undefined,
    });
  });

  test.each(["", "#usage", "https://example.com/docs", "//example.com/docs"])(
    "leaves native navigation unchanged for %j",
    (href) => {
      expect(classifyMarkdownLink(href)).toEqual({ kind: "native" });
    },
  );

  test.each([
    "command:workbench.action.closeWindow",
    "javascript:alert(1)",
    "data:text/html,bad",
    "mailto:user@example.com",
    "http://[",
    "src/file%ZZ.ts",
    "src/%00file.ts",
    "src/fi\nle.ts",
    "file.ts#L9007199254740992",
  ])("blocks unsafe or malformed references: %j", (href) => {
    expect(classifyMarkdownLink(href)).toEqual({ kind: "blocked" });
  });
});
