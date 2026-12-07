// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type {
  DebugStateSnapshot,
  DiagnosticSnapshot,
  EditorHostPort,
  SelectionSnapshot,
} from "../ports/editor";
import { handleHostToolCall, hostToolDefinitions } from "./host-tools";

function fakeEditorHost(
  overrides: Partial<EditorHostPort> = {},
): EditorHostPort & { openedFiles: { path: string; line?: number }[] } {
  const openedFiles: { path: string; line?: number }[] = [];

  return {
    openedFiles,
    activeFile: () => undefined,
    isActiveTabAttachable: () => false,
    selection: () => undefined,
    diagnostics: () => [],
    debugState: async () => undefined,
    openFile: async (path: string, line?: number) => {
      openedFiles.push({ path, line });
    },
    openToolOutput: async () => {},
    onActiveFileChanged: () => ({ dispose() {} }),
    findMentionCandidates: async () => [],
    ...overrides,
    cancelMentionCandidates: overrides.cancelMentionCandidates ?? (() => {}),
    validateMentionPaths: overrides.validateMentionPaths ?? (async () => []),
    findIssues: overrides.findIssues ?? async function* () {},
  };
}

describe("hostToolDefinitions", () => {
  test("declares exactly the tools this codebase implements — no ide_openPlan", () => {
    const names = hostToolDefinitions().map((t) => t.name);
    expect(names).toEqual([
      "ide_openFile",
      "ide_getSelection",
      "ide_getDiagnostics",
      "ide_getDebugState",
    ]);
  });

  test("every definition has a non-empty description and a JSON-Schema object as parameters", () => {
    for (const tool of hostToolDefinitions()) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(typeof tool.parameters).toBe("object");
      expect(Array.isArray(tool.parameters)).toBe(false);
    }
  });

  test("ide_getSelection is hidden; the others are not", () => {
    const bySelection = hostToolDefinitions().find((t) => t.name === "ide_getSelection");
    expect(bySelection?.hidden).toBe(true);
    for (const tool of hostToolDefinitions()) {
      if (tool.name !== "ide_getSelection") {
        expect(tool.hidden).toBeUndefined();
      }
    }
  });
});

describe("handleHostToolCall — ide_openFile", () => {
  test("opens the file at the given line and reports success", async () => {
    const editor = fakeEditorHost();
    const result = await handleHostToolCall("ide_openFile", { path: "src/x.ts", line: 12 }, editor);

    expect(editor.openedFiles).toEqual([{ path: "src/x.ts", line: 12 }]);
    expect(result.isError).toBeFalsy();
  });

  test("opens the file with no line when none is given", async () => {
    const editor = fakeEditorHost();
    await handleHostToolCall("ide_openFile", { path: "src/x.ts" }, editor);
    expect(editor.openedFiles).toEqual([{ path: "src/x.ts", line: undefined }]);
  });

  test("errors without opening anything when path is missing or empty", async () => {
    const editor = fakeEditorHost();
    for (const args of [{}, { path: "" }, { path: "  " }]) {
      const result = await handleHostToolCall("ide_openFile", args, editor);
      expect(result.isError).toBe(true);
    }
    expect(editor.openedFiles).toEqual([]);
  });

  test("errors without opening anything when line is not a positive integer", async () => {
    const editor = fakeEditorHost();
    for (const line of [12.5, 0, "12"]) {
      const result = await handleHostToolCall("ide_openFile", { path: "src/x.ts", line }, editor);
      expect(result.isError).toBe(true);
    }
    expect(editor.openedFiles).toEqual([]);
  });
});

describe("handleHostToolCall — ide_getSelection", () => {
  test("reports the current selection", async () => {
    const selection: SelectionSnapshot = {
      path: "src/x.ts",
      startLine: 2,
      endLine: 4,
      text: "const x = 1;",
    };
    const editor = fakeEditorHost({ selection: () => selection });
    const result = await handleHostToolCall("ide_getSelection", {}, editor);

    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain("src/x.ts:2-4");
    expect(result.content[0]?.text).toContain("const x = 1;");
  });

  test("reports no selection cleanly, not as an error", async () => {
    const editor = fakeEditorHost({ selection: () => undefined });
    const result = await handleHostToolCall("ide_getSelection", {}, editor);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toBe("No active selection.");
  });
});

describe("handleHostToolCall — ide_getDiagnostics", () => {
  test("reports diagnostics for the given path", async () => {
    const diagnostics: DiagnosticSnapshot[] = [
      { path: "src/x.ts", line: 5, severity: "error", message: "Unexpected token" },
    ];
    const editor = fakeEditorHost({ diagnostics: () => diagnostics });
    const result = await handleHostToolCall("ide_getDiagnostics", { path: "src/x.ts" }, editor);

    expect(result.content[0]?.text).toContain("src/x.ts:5 [error] Unexpected token");
  });

  test("returns isError when path is missing or empty", async () => {
    for (const args of [{}, { path: "" }, { path: "  " }]) {
      const result = await handleHostToolCall("ide_getDiagnostics", args, fakeEditorHost());
      expect(result.isError).toBe(true);
    }
  });

  test("reports no diagnostics cleanly, not as an error", async () => {
    const editor = fakeEditorHost({ diagnostics: () => [] });
    const result = await handleHostToolCall("ide_getDiagnostics", { path: "src/x.ts" }, editor);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toBe("No diagnostics.");
  });
});

describe("handleHostToolCall — ide_getDebugState", () => {
  const state: DebugStateSnapshot = {
    sessionName: "Launch app",
    sessionType: "node",
    threadId: 1,
    frames: [
      { name: "computeTotal", path: "src/cart.ts", line: 42 },
      { name: "<anonymous>", debuggerSource: "eval.js", line: 7 },
      { name: "processTicks" },
    ],
    focusedIndex: 0,
  };

  test("lists the stack, marks the focused frame and labels debugger-only source", async () => {
    // Report a paused session with a file frame, a debugger-only frame and a frame without source.
    const editor = fakeEditorHost({ debugState: async () => state });

    // Call the tool.
    const result = await handleHostToolCall("ide_getDebugState", {}, editor);

    // Expect one line per frame, with the focused frame marked.
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toBe(
      [
        'Session "Launch app" (node), thread 1 paused.',
        "> computeTotal  src/cart.ts:42",
        "  <anonymous>  eval.js:7 (debugger-only source)",
        "  processTicks  (no source)",
      ].join("\n"),
    );
  });

  test("says the focused frame is unknown when no frame matches it", async () => {
    // Report a snapshot whose focused frame matched none of the returned frames.
    const editor = fakeEditorHost({
      debugState: async () => ({ ...state, focusedIndex: undefined }),
    });

    // Call the tool.
    const result = await handleHostToolCall("ide_getDebugState", {}, editor);

    // Expect no marked frame and an explicit unknown-focus note.
    expect(result.content[0]?.text.split("\n").some((line) => line.startsWith(">"))).toBe(false);
    expect(result.content[0]?.text).toContain("Focused frame unknown");
  });

  test("reports no paused session cleanly, not as an error", async () => {
    // Use an editor with no paused debug session.
    const editor = fakeEditorHost();

    // Call the tool.
    const result = await handleHostToolCall("ide_getDebugState", {}, editor);

    // Expect a plain answer rather than a tool error.
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toBe("No paused debug session.");
  });
});

describe("handleHostToolCall — unknown tool name", () => {
  test("returns isError rather than throwing, so a stray call still gets exactly one reply", async () => {
    const result = await handleHostToolCall("ide_openPlan", {}, fakeEditorHost());
    expect(result.isError).toBe(true);
  });
});

describe("handleHostToolCall — unexpected errors from EditorHostPort", () => {
  test("a rejected openFile() is caught and returned as isError, never thrown", async () => {
    const editor = fakeEditorHost({
      openFile: async () => {
        throw new Error("file not found");
      },
    });
    const result = await handleHostToolCall("ide_openFile", { path: "missing.ts" }, editor);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("file not found");
  });
});
