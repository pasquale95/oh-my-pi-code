// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { hideToolInputs, relocateToolSummary, toolInputPreview } from "./tool-output";

// Exercise the pinned renderer in its own window without replacing other tests' custom elements.
const bundle = readFileSync("node_modules/@oh-my-pi/pi-coding-agent/dist/tool-views.js", "utf8");

test.each([
  {
    name: "bash",
    args: { command: "printf hello", cwd: "/workspace", timeout: 30, pty: true, async: true },
    details: { exitCode: 7, wallTimeMs: 250, async: { state: "failed", jobId: "bg_7" } },
    text: "printf hello",
    input: [],
    output: [
      "printf hello",
      "cwd=/workspace",
      "timeout=30s",
      "pty",
      "exit 7",
      "async failed",
      "wall 250ms",
    ],
  },
  {
    name: "grep",
    args: { pattern: "needle", path: "src", glob: "*.ts", skip: 2 },
    details: { matchCount: 3, fileCount: 2, truncated: true },
    text: "src/a.ts:4:needle",
    input: [],
    output: ["glob=*.ts", "skip=2", "3 matches", "2 files", "truncated", "src/a.ts:4:needle"],
  },
  {
    name: "glob",
    args: { path: "src", limit: 10, hidden: false },
    details: { fileCount: 10, resultLimitReached: 10 },
    text: "src/a.ts",
    input: [],
    output: ["limit 10", "no-hidden", "10 files", "truncated at 10", "src/a.ts"],
  },
  {
    name: "write",
    args: { path: "a.ts", content: "const answer = 42;" },
    details: {
      madeExecutable: true,
      diagnostics: { summary: "Type error", messages: ["Invalid assignment"] },
    },
    text: "Wrote a.ts",
    input: ["const answer = 42;"],
    output: ["made executable", "Wrote a.ts", "Type error", "Invalid assignment"],
  },
  {
    name: "read",
    args: { path: "a.ts" },
    details: { resolvedPath: "/workspace/a.ts", summary: { elidedSpans: 2 }, truncation: {} },
    text: "const answer = 42;",
    input: [],
    output: ["resolved", "/workspace/a.ts", "2 elided spans", "truncated", "const answer = 42;"],
  },
  {
    name: "custom_tool",
    args: { query: "needle" },
    details: {},
    text: "needle",
    input: ['"query"'],
    output: ["needle"],
  },
  {
    name: "bash",
    args: { command: "sleep 1" },
    details: { timeoutSeconds: 20, async: { state: "running", jobId: "bg_1" } },
    text: "Started",
    input: [],
    output: ["timeout=20s", "async running", "job bg_1", "Started"],
  },
  {
    name: "ast_grep",
    args: { pat: "let $A = $B", paths: ["src"], lang: "typescript", glob: "*.ts" },
    details: {
      matchCount: 1,
      scopePath: "/workspace/src",
      parseErrors: ["Cannot parse broken.ts"],
    },
    text: "src/a.ts:1",
    input: ["let $A = $B"],
    output: [
      "typescript",
      "glob=*.ts",
      "1 match",
      "/workspace/src",
      "Cannot parse broken.ts",
      "src/a.ts:1",
    ],
  },
  {
    name: "eval",
    args: { language: "py", code: "print(42)" },
    details: {
      cells: [
        {
          index: 0,
          code: "print(42)",
          language: "py",
          output: "42",
          status: "success",
          durationMs: 10,
        },
      ],
    },
    text: "42",
    input: ["print(42)"],
    output: ["42"],
  },
  {
    name: "fetch",
    args: { url: "https://example.com/start", method: "POST", timeout: 20, raw: true },
    details: {
      url: "https://example.com/start",
      finalUrl: "https://example.com/end",
      contentType: "text/plain",
      method: "fetch",
      truncated: true,
    },
    text: "Response body",
    input: ["https://example.com/start", "timeout"],
    output: [
      "POST",
      "raw",
      "https://example.com/end",
      "text/plain",
      "fetch",
      "output truncated",
      "Response body",
    ],
  },
  {
    name: "browser",
    args: {
      action: "open",
      name: "preview",
      url: "https://example.com/start",
      viewport: { width: 800, height: 600 },
    },
    details: { name: "preview", url: "https://example.com/redirected" },
    text: "Opened browser",
    input: [],
    output: ["tab preview", "800×600", "https://example.com/redirected", "Opened browser"],
  },
  {
    name: "edit",
    args: {
      input:
        "[a.ts#ABCD]\nreplace 1\n-const answer = 1;\n+const answer = 2;\n[b.ts#1234]\nreplace 1\n[b.ts#1234]",
    },
    details: { path: "a.ts", diff: "-const answer = 1;\n+const answer = 2;" },
    text: "Updated a.ts",
    input: ["replace 1", "1 op"],
    output: ["-const answer = 1;", "+const answer = 2;"],
  },
  {
    name: "goal",
    args: { op: "get" },
    details: { goal: { objective: "Review", status: "active" } },
    text: "Goal active",
    input: [],
    output: ["active"],
  },
])(
  "$name shows each detail once, with every chip in the heading row",
  async ({ name, args, details, text, input, output }) => {
    const window = new Window({
      settings: {
        enableJavaScriptEvaluation: true,
        suppressInsecureJavaScriptEnvironmentWarning: true,
      },
    });
    try {
      window.eval(bundle);
      const element = window.document.createElement("omp-tool-view");
      window.document.body.append(element);
      const result = { content: [{ type: "text", text }], details };
      (element as unknown as { data: unknown }).data = { name, args, result, defaultOpen: true };
      await window.happyDOM.waitUntilComplete();
      hideToolInputs(element as unknown as HTMLElement, name, args, result);
      const metadata = window.document.createElement("span") as unknown as HTMLElement;
      relocateToolSummary(element as unknown as HTMLElement, metadata);
      const chips = Array.from(metadata.querySelectorAll(".tv-badge"), (node) => node.textContent);
      if (name === "bash" && "cwd" in args) {
        expect(chips).toEqual(["cwd=/workspace", "timeout=30s", "pty", "exit 7", "async failed"]);
        expect(toolInputPreview(element as unknown as HTMLElement, name).textContent).toBe(
          args.command,
        );
      }
      if (name === "ast_grep") {
        // The language chip is drawn in both the summary and the body, and appears once.
        expect(chips.filter((chip) => chip === "typescript")).toHaveLength(1);
      }
      if (name === "grep") {
        expect(
          toolInputPreview(element as unknown as HTMLElement, name).querySelectorAll(".tv-badge")
            .length,
        ).toBe(0);
        expect(chips).toContain("glob=*.ts");
        expect(chips).toContain("skip=2");
      }

      // Only presentation-added input and relocated chip rows are hidden; tool text remains intact even when it echoes input.
      const visible = element.querySelector(".tv-body")!.cloneNode(true) as unknown as HTMLElement;
      visible
        .querySelectorAll("[data-omp-input], [data-omp-output-metadata]")
        .forEach((node) => node.remove());
      if (name === "goal") {
        // The status chip, drawn in the summary and in a body row, shows once and only in the heading.
        expect(chips.filter((chip) => chip === "active")).toHaveLength(1);
        expect(visible.querySelector(".tv-badge")).toBeNull();
        expect(visible.textContent).not.toContain("status");
      }
      visible.append(metadata);
      if (name === "edit") {
        expect(chips).toContain("2 ops");
        expect(chips).toContain("+1");
        expect(chips).toContain("−1");
        expect(toolInputPreview(element as unknown as HTMLElement, name, args).textContent).toBe(
          "a.ts\nb.ts",
        );
        expect(toolInputPreview(element as unknown as HTMLElement, name).textContent).not.toContain(
          "replace 1",
        );
        expect(metadata.textContent).not.toContain("more");
      }
      for (const value of input) {
        expect(visible.textContent).not.toContain(value);
      }
      for (const value of output) {
        expect(visible.textContent).toContain(value);
      }
    } finally {
      await window.happyDOM.close();
    }
  },
);

test("separates evaluated cells in copied input", async () => {
  // Arrange a native eval result with two distinct input cells.
  const window = new Window({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  try {
    window.eval(bundle);
    const element = window.document.createElement("omp-tool-view");
    window.document.body.append(element);
    const result = {
      content: [{ type: "text", text: "1\n2" }],
      details: {
        language: "python",
        languages: ["python"],
        cells: [
          { index: 0, code: "print(1)", language: "python", output: "1", status: "complete" },
          { index: 1, code: "print(2)", language: "python", output: "2", status: "complete" },
        ],
      },
    };
    // The custom element has no TypeScript declaration for its data property.
    const toolView = element as unknown as { data: unknown };
    toolView.data = {
      name: "eval",
      args: {
        cells: [
          { language: "py", code: "print(1)" },
          { language: "py", code: "print(2)" },
        ],
      },
      result,
      defaultOpen: true,
    };
    await window.happyDOM.waitUntilComplete();
    expect(element.querySelectorAll(".tv-cell > .tv-out:first-child > .tv-pre")).toHaveLength(2);

    // Act by building the same preview the copy action reads.
    const preview = toolInputPreview(element as unknown as HTMLElement, "eval");

    // Assert that cells remain separate in copied plain text.
    expect(preview.textContent).toBe("print(1)\nprint(2)");
  } finally {
    await window.happyDOM.close();
  }
});

test("lists every file of a sloppy edit in the input preview", async () => {
  // Arrange a sloppy edit that touches two files, with a find line that looks like a header.
  const window = new Window();
  try {
    const element = window.document.createElement("div") as unknown as HTMLElement;
    const input = [
      "@@:open src/a.ts",
      "@@:find",
      "[src/c.ts]",
      "@@:rep",
      "const x = 1;",
      "@@:open src/b.ts",
      "@@:find",
      "return 0;",
      "@@:rep",
      "return x;",
    ].join("\n");

    // Act and assert that only the opened files are listed, in order.
    expect(toolInputPreview(element, "edit", { input }).textContent).toBe("src/a.ts\nsrc/b.ts");
  } finally {
    await window.happyDOM.close();
  }
});

test("lists every file of a heredoc-wrapped apply_patch in the input preview", async () => {
  // Arrange a two-file patch inside the heredoc wrapper omp's parser accepts.
  const window = new Window();
  try {
    const element = window.document.createElement("div") as unknown as HTMLElement;
    // The parser also accepts an indented Begin marker inside the wrapper.
    for (const begin of ["*** Begin Patch", "  *** Begin Patch"]) {
      const input = [
        "<<'EOF'",
        begin,
        "*** Update File: src/a.ts",
        "@@",
        "-const x = 0;",
        "+const x = 1;",
        "*** Add File: src/b.ts",
        "+export {};",
        "*** End Patch",
        "EOF",
      ].join("\n");

      // Act and assert that both targets are listed.
      expect(toolInputPreview(element, "apply_patch", { input }).textContent).toBe(
        "src/a.ts\nsrc/b.ts",
      );
    }
  } finally {
    await window.happyDOM.close();
  }
});
