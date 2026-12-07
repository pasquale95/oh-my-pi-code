// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test, vi } from "bun:test";
import { VscodeEditorHostAdapter } from "./editor-host";
import { ToolOutputDocuments } from "./tool-output-documents";
import type { VscodeEnv } from "./vscode-env";
import { WorkspaceFoldersAdapter } from "./workspace-folders";

/** Builds the adapter over a single-folder workspace rooted at `root`. */
function hostAdapter(
  env: VscodeEnv,
  root = "/workspace",
  workingFolder = root,
): VscodeEditorHostAdapter {
  return new VscodeEditorHostAdapter(
    env,
    new WorkspaceFoldersAdapter(() => [root], workingFolder),
    new ToolOutputDocuments(env),
  );
}

class FakePosition {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

class FakeRange {
  constructor(
    readonly start: FakePosition,
    readonly end: FakePosition,
  ) {}
}

class FakeSelection extends FakeRange {
  readonly isEmpty: boolean;
  constructor(anchor: FakePosition, active: FakePosition) {
    super(anchor, active);
    this.isEmpty = anchor.line === active.line && anchor.character === active.character;
  }
}

const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 } as const;

interface FakeUri {
  fsPath: string;
  scheme?: string;
  toString(): string;
}

interface FakeDocument {
  uri: FakeUri;
  getText(range?: FakeRange): string;
}

interface FakeEditor {
  document: FakeDocument;
  selection: FakeSelection;
  revealRange?: (range: FakeRange) => void;
}

/** Identifies a normal text-file tab in the VS Code facade. */
class FakeTabInputText {
  constructor(readonly uri: FakeUri = fakeUri("/workspace/file.ts")) {}
}

/** Identifies a text diff tab in the VS Code facade. */
class FakeTabInputTextDiff {}

/** A debug session whose adapter answers stack requests with fixed frames, fails, or never answers. */
interface FakeDebugSession {
  name: string;
  type: string;
  requests: { command: string; args: unknown }[];
  customRequest(command: string, args: unknown): Promise<unknown>;
}

/** Identifies a focused stack frame, as opposed to a focused thread. */
class FakeDebugStackFrame {
  constructor(
    readonly session: FakeDebugSession,
    readonly threadId: number,
    readonly frameId: number,
  ) {}
}

/**
 * Creates a debug session that records its requests.
 *
 * @param answer the frames stackTrace returns, a function building them per request, an error the
 * adapter fails with, or "never" for an adapter that does not answer
 * @returns the fake session
 */
function fakeDebugSession(
  answer: unknown[] | (() => unknown[]) | Error | "never",
): FakeDebugSession {
  const requests: { command: string; args: unknown }[] = [];

  return {
    name: "Launch app",
    type: "node",
    requests,
    customRequest: (command: string, args: unknown) => {
      requests.push({ command, args });
      if (answer === "never") {
        return new Promise(() => {});
      }
      if (answer instanceof Error) {
        return Promise.reject(answer);
      }
      return Promise.resolve({ stackFrames: typeof answer === "function" ? answer() : answer });
    },
  };
}

function fakeUri(fsPath: string): FakeUri {
  return { fsPath, toString: () => fsPath };
}

function fakeDocument(fsPath: string, text = ""): FakeDocument {
  return { uri: fakeUri(fsPath), getText: () => text };
}

/**
 * Creates a fake editor showing one document with the caret at the start.
 *
 * @param fsPath the document path
 * @param selection the selection to report; empty at the start by default
 * @returns the fake editor
 */
function editorAt(fsPath: string, selection?: FakeSelection): FakeEditor {
  return {
    document: fakeDocument(fsPath),
    selection: selection ?? new FakeSelection(new FakePosition(0, 0), new FakePosition(0, 0)),
  };
}

function fakeEnv(overrides: {
  activeTextEditor?: FakeEditor;
  visibleTextEditors?: FakeEditor[];
  onDidChangeVisibleTextEditors?: (listener: () => void) => { dispose(): void };
  tabs?: { input: unknown }[];
  onDidChangeTabs?: (listener: () => void) => { dispose(): void };
  diagnostics?: Map<string, { range: FakeRange; severity: number; message: string }[]>;
  workspaceRoot?: string;
  onDidChangeActiveTextEditor?: (listener: (editor: FakeEditor | undefined) => void) => {
    dispose(): void;
  };
  showTextDocument?: (uri: FakeUri, options?: { preview: boolean }) => Promise<FakeEditor>;
  activeStackItem?: unknown;
  executeCommand?: (id: string, uri?: FakeUri) => void;
}): VscodeEnv {
  const diagnosticsMap = overrides.diagnostics ?? new Map();

  return {
    window: {
      activeTextEditor: overrides.activeTextEditor,
      visibleTextEditors: overrides.visibleTextEditors ?? [],
      tabGroups: {
        all: [{ tabs: overrides.tabs ?? [] }],
        // The fake treats the last tab as the active one.
        activeTabGroup: {
          get activeTab() {
            return overrides.tabs?.at(-1);
          },
        },
        onDidChangeTabs: overrides.onDidChangeTabs ?? (() => ({ dispose() {} })),
        onDidChangeTabGroups: () => ({ dispose() {} }),
      },
      onDidChangeVisibleTextEditors:
        overrides.onDidChangeVisibleTextEditors ?? (() => ({ dispose() {} })),
      onDidChangeActiveTextEditor:
        overrides.onDidChangeActiveTextEditor ?? (() => ({ dispose() {} })),
      showTextDocument:
        overrides.showTextDocument ??
        (async (uri: FakeUri) => ({
          ...editorAt(uri.fsPath),
        })),
    },
    workspace: {
      asRelativePath: (uriOrPath: { fsPath: string } | string) => {
        const fsPath = typeof uriOrPath === "string" ? uriOrPath : uriOrPath.fsPath;
        const root = overrides.workspaceRoot ?? "/workspace";

        return fsPath.startsWith(`${root}/`) ? fsPath.slice(root.length + 1) : fsPath;
      },
      workspaceFolders: overrides.workspaceRoot
        ? [{ uri: fakeUri(overrides.workspaceRoot) }]
        : undefined,
      getWorkspaceFolder: (uri: FakeUri) =>
        uri.fsPath.startsWith(`${overrides.workspaceRoot ?? "/workspace"}/`)
          ? { uri: fakeUri(overrides.workspaceRoot ?? "/workspace") }
          : undefined,
    },
    languages: {
      getDiagnostics: (uri?: { fsPath: string }) => {
        if (uri) {
          return diagnosticsMap.get(uri.fsPath) ?? [];
        }

        return Array.from(diagnosticsMap.entries()).map(([fsPath, diags]) => [
          fakeUri(fsPath),
          diags,
        ]);
      },
    },
    Uri: {
      file: (path: string) => fakeUri(path),
      parse: (value: string): FakeUri => {
        const url = new URL(value);
        return {
          fsPath: url.pathname,
          scheme: url.protocol.slice(0, -1),
          toString: () => value,
        };
      },
    },
    Position: FakePosition,
    Selection: FakeSelection,
    Range: FakeRange,
    debug: { activeStackItem: overrides.activeStackItem },
    DebugStackFrame: FakeDebugStackFrame,
    DiagnosticSeverity,
    TabInputText: FakeTabInputText,
    TabInputTextDiff: FakeTabInputTextDiff,
    commands: {
      executeCommand: async (id: string, uri?: FakeUri) => {
        overrides.executeCommand?.(id, uri);
      },
    },
  } as unknown as VscodeEnv;
}

describe("VscodeEditorHostAdapter.activeFile", () => {
  test("returns undefined when there is no active editor", () => {
    // Set up a host without an active editor

    const host = hostAdapter(fakeEnv({}));
    expect(host.activeFile()).toBeUndefined();
  });

  test("returns a path relative to the sole matching workspace folder", () => {
    // Set up an editor in the workspace folder

    const host = hostAdapter(
      fakeEnv({
        activeTextEditor: editorAt("/workspace/src/x.ts"),
        workspaceRoot: "/workspace",
      }),
    );
    expect(host.activeFile()).toBe("src/x.ts");
  });

  test("keeps paths absolute when the sole workspace folder differs from the working folder", () => {
    // Set up a workspace with a different working folder

    const host = hostAdapter(
      fakeEnv({
        activeTextEditor: editorAt("/workspace/src/x.ts"),
        workspaceRoot: "/workspace",
      }),
      "/workspace",
      "/resumed",
    );
    expect(host.activeFile()).toBe("/workspace/src/x.ts");
  });

  test("keeps files outside the sole workspace folder absolute across editor context", () => {
    // Set up an editor and diagnostics outside the workspace

    const path = "/workspace-other/src/config.ts";
    const diagnostics = new Map([
      [
        path,
        [
          {
            range: new FakeRange(new FakePosition(0, 0), new FakePosition(0, 1)),
            severity: DiagnosticSeverity.Warning,
            message: "outside",
          },
        ],
      ],
    ]);
    const host = hostAdapter(
      fakeEnv({
        activeTextEditor: {
          document: fakeDocument(path, "x"),
          selection: new FakeSelection(new FakePosition(0, 0), new FakePosition(0, 1)),
        },
        diagnostics,
      }),
    );

    expect(host.activeFile()).toBe(path);
    expect(host.selection()?.path).toBe(path);
    expect(host.diagnostics(path)).toEqual([
      { path, line: 1, severity: "warning", message: "outside" },
    ]);
  });
  test("seeds visible file context without focus and clears it when that editor closes", () => {
    // Set up a visible editor and its change listeners

    const visible: FakeEditor = {
      ...editorAt("/workspace/visible.ts"),
    };
    let activeChanged: ((editor: FakeEditor | undefined) => void) | undefined;
    let visibleChanged: (() => void) | undefined;
    const env = fakeEnv({
      visibleTextEditors: [visible],
      onDidChangeActiveTextEditor: (listener) => {
        activeChanged = listener;
        return { dispose() {} };
      },
      onDidChangeVisibleTextEditors: (listener) => {
        visibleChanged = listener;
        return { dispose() {} };
      },
    });
    const host = hostAdapter(env);
    expect(host.activeFile()).toBe("visible.ts");

    // A focused editor still takes precedence over the visible-editor fallback.
    Object.assign(env.window, {
      activeTextEditor: { ...visible, document: fakeDocument("/workspace/focused.ts") },
    });
    expect(host.activeFile()).toBe("focused.ts");
    Object.assign(env.window, { activeTextEditor: undefined });
    const seen: (string | undefined)[] = [];
    host.onActiveFileChanged((path) => seen.push(path));
    activeChanged?.(undefined);
    expect(seen).toEqual([]);
    Object.assign(env.window, { visibleTextEditors: [] });
    visibleChanged?.();
    expect(seen).toEqual([undefined]);
  });
});

describe("VscodeEditorHostAdapter.selection", () => {
  test("returns undefined when there is no active editor", () => {
    const host = hostAdapter(fakeEnv({}));
    expect(host.selection()).toBeUndefined();
  });

  test("returns undefined when the selection is empty", () => {
    // Set up an editor with an empty selection

    const editor: FakeEditor = {
      document: fakeDocument("/workspace/x.ts"),
      selection: new FakeSelection(new FakePosition(2, 0), new FakePosition(2, 0)),
    };
    const host = hostAdapter(fakeEnv({ activeTextEditor: editor, workspaceRoot: "/workspace" }));
    expect(host.selection()).toBeUndefined();
  });

  test("converts 0-indexed vscode lines to 1-indexed SelectionSnapshot lines", () => {
    // Set up an editor with a multi-line selection

    const editor: FakeEditor = {
      document: fakeDocument("/workspace/x.ts", "const x = 1;"),
      selection: new FakeSelection(new FakePosition(1, 0), new FakePosition(3, 5)),
    };
    const host = hostAdapter(fakeEnv({ activeTextEditor: editor, workspaceRoot: "/workspace" }));
    expect(host.selection()).toEqual({
      path: "x.ts",
      startLine: 2,
      endLine: 4,
      text: "const x = 1;",
    });
  });

  test("excludes the line where a whole-line selection ends at column 0", () => {
    // Select lines 36-42 the way a gutter drag does: the caret lands at the start of line 43.

    const editor: FakeEditor = {
      document: fakeDocument("/workspace/x.ts", "selected"),
      selection: new FakeSelection(new FakePosition(35, 0), new FakePosition(42, 0)),
    };
    const host = hostAdapter(fakeEnv({ activeTextEditor: editor, workspaceRoot: "/workspace" }));
    expect(host.selection()).toMatchObject({ startLine: 36, endLine: 42 });
  });
});

describe("VscodeEditorHostAdapter.diagnostics", () => {
  test("returns an empty array when there are none", () => {
    const host = hostAdapter(fakeEnv({}));
    expect(host.diagnostics("x.ts")).toEqual([]);
  });

  test("maps severity numbers to the port's severity names, for a specific path", () => {
    // Set up a diagnostic for a workspace file

    const diagnostics = new Map([
      [
        "/workspace/x.ts",
        [
          {
            range: new FakeRange(new FakePosition(4, 0), new FakePosition(4, 5)),
            severity: DiagnosticSeverity.Error,
            message: "boom",
          },
        ],
      ],
    ]);
    const host = hostAdapter(fakeEnv({ diagnostics, workspaceRoot: "/workspace" }));
    expect(host.diagnostics("x.ts")).toEqual([
      { path: "x.ts", line: 5, severity: "error", message: "boom" },
    ]);
  });
});

describe("VscodeEditorHostAdapter.debugState", () => {
  const frames = [
    { id: 10, name: "computeTotal", line: 42, source: { path: "/workspace/src/cart.ts" } },
    { id: 11, name: "checkout", line: 17, source: { path: "/elsewhere/checkout.ts" } },
    { id: 12, name: "processTicks", line: 0 },
  ];

  test("returns undefined when nothing is focused", async () => {
    // Build a host with no focused debug item.
    const host = hostAdapter(fakeEnv({}));

    // Read the debug state.
    const state = await host.debugState();

    // Expect no snapshot.
    expect(state).toBeUndefined();
  });

  test("maps the focused frame and the stack, asking only for a bounded stack trace", async () => {
    // Focus the second frame of a paused thread.
    const session = fakeDebugSession(frames);
    const host = hostAdapter(fakeEnv({ activeStackItem: new FakeDebugStackFrame(session, 3, 11) }));

    // Read the debug state.
    const state = await host.debugState();

    // Expect workspace-relative paths, the focus on that frame, and one stack request only.
    expect(state).toEqual({
      sessionName: "Launch app",
      sessionType: "node",
      threadId: 3,
      frames: [
        { name: "computeTotal", path: "src/cart.ts", line: 42 },
        { name: "checkout", path: "/elsewhere/checkout.ts", line: 17 },
        { name: "processTicks" },
      ],
      focusedIndex: 1,
    });
    expect(session.requests).toEqual([
      { command: "stackTrace", args: { threadId: 3, startFrame: 0, levels: 20 } },
    ]);
  });

  test("treats a focused running thread as not paused, without asking the adapter", async () => {
    // Focus a thread with no frame, as the editor does while the thread runs.
    const session = fakeDebugSession(new Error("Thread is not paused"));
    const host = hostAdapter(fakeEnv({ activeStackItem: { session, threadId: 3 } }));

    // Read the debug state.
    const state = await host.debugState();

    // Expect no snapshot and no request to the adapter.
    expect(state).toBeUndefined();
    expect(session.requests).toEqual([]);
  });

  test("leaves the focus unknown when the adapter renumbers frames on each request", async () => {
    // Focus the top frame by the id of an earlier response; the adapter answers with new ids.
    let nextId = 100;
    const session = fakeDebugSession(() => frames.map((frame) => ({ ...frame, id: nextId++ })));
    const host = hostAdapter(fakeEnv({ activeStackItem: new FakeDebugStackFrame(session, 3, 10) }));

    // Read the debug state.
    const state = await host.debugState();

    // Expect the full stack with no focused frame.
    expect(state?.frames.map((frame) => frame.name)).toEqual([
      "computeTotal",
      "checkout",
      "processTicks",
    ]);
    expect(state?.focusedIndex).toBeUndefined();
  });

  test("keeps debugger-only source apart from workspace files, even when it has a path", async () => {
    // Report a frame whose code only the debugger holds.
    const evaluated = {
      id: 20,
      name: "<anonymous>",
      line: 7,
      source: { name: "eval.js", path: "/workspace/eval.js", sourceReference: 4 },
    };
    const session = fakeDebugSession([evaluated]);
    const host = hostAdapter(fakeEnv({ activeStackItem: new FakeDebugStackFrame(session, 3, 20) }));

    // Read the debug state.
    const state = await host.debugState();

    // Expect a debugger-only source name and no workspace path.
    expect(state?.frames).toEqual([{ name: "<anonymous>", debuggerSource: "eval.js", line: 7 }]);
  });

  test("returns undefined when the thread has no frames", async () => {
    // Focus a frame whose adapter reports an empty stack.
    const session = fakeDebugSession([]);
    const host = hostAdapter(fakeEnv({ activeStackItem: new FakeDebugStackFrame(session, 3, 10) }));

    // Read the debug state.
    const state = await host.debugState();

    // Expect no snapshot, so the tool reports no paused session.
    expect(state).toBeUndefined();
  });

  test("passes an adapter failure on to the caller", async () => {
    // Focus a frame whose adapter rejects the stack request.
    const session = fakeDebugSession(new Error("Adapter crashed"));
    const host = hostAdapter(fakeEnv({ activeStackItem: new FakeDebugStackFrame(session, 3, 10) }));

    // Read the debug state.
    const state = host.debugState();

    // Expect the adapter's error.
    await expect(state).rejects.toThrow("Adapter crashed");
  });

  test("gives up with an error when the adapter does not answer in time", async () => {
    // Focus a frame whose adapter never answers.
    vi.useFakeTimers();
    try {
      const session = fakeDebugSession("never");
      const host = hostAdapter(
        fakeEnv({ activeStackItem: new FakeDebugStackFrame(session, 3, 10) }),
      );

      // Read the debug state and let the deadline pass.
      const state = host.debugState();
      vi.advanceTimersByTime(10_000);

      // Expect one deadline error instead of a wait without end.
      await expect(state).rejects.toThrow("did not answer within 10 seconds");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("VscodeEditorHostAdapter.openFile", () => {
  test("opens the file with no line given", async () => {
    // Set up a host that records opened file paths

    let openedPath: string | undefined;
    const env = fakeEnv({
      workspaceRoot: "/workspace",
      showTextDocument: async (uri) => {
        openedPath = uri.fsPath;

        return {
          ...editorAt(uri.fsPath),
        };
      },
    });
    const host = hostAdapter(env);
    await host.openFile("src/x.ts");
    expect(openedPath).toBe("/workspace/src/x.ts");
  });

  test("resolves an already-absolute path unchanged", async () => {
    // Set up a host that records opened absolute paths

    let openedPath: string | undefined;
    const env = fakeEnv({
      workspaceRoot: "/workspace",
      showTextDocument: async (uri) => {
        openedPath = uri.fsPath;

        return {
          ...editorAt(uri.fsPath),
        };
      },
    });
    const host = hostAdapter(env);
    await host.openFile("/elsewhere/x.ts");
    expect(openedPath).toBe("/elsewhere/x.ts");
  });

  test("sets the editor's selection and reveals the given 1-indexed line", async () => {
    // Set up an editor that records revealed ranges

    let revealed: FakeRange | undefined;
    const editor: FakeEditor = {
      ...editorAt("/workspace/x.ts"),
      revealRange: (range) => {
        revealed = range;
      },
    };
    const env = fakeEnv({ workspaceRoot: "/workspace", showTextDocument: async () => editor });
    const host = hostAdapter(env);
    await host.openFile("x.ts", 5);
    expect(editor.selection.start.line).toBe(4);
    expect(revealed?.start.line).toBe(4);
  });

  test("opens an image through the editor's viewer instead of a text document", async () => {
    // Set up a host that records commands and text-document opens

    const commands: { id: string; fsPath: string | undefined }[] = [];
    let textOpens = 0;
    const env = fakeEnv({
      workspaceRoot: "/workspace",
      executeCommand: (id, uri) => commands.push({ id, fsPath: uri?.fsPath }),
      showTextDocument: async (uri) => {
        textOpens++;

        return { ...editorAt(uri.fsPath) };
      },
    });
    const host = hostAdapter(env);

    // Open an image, which no text editor can display.
    await host.openFile("docs/diagram.png");

    // Verify it went to the viewer and never reached the text editor.
    expect(commands).toEqual([{ id: "vscode.open", fsPath: "/workspace/docs/diagram.png" }]);
    expect(textOpens).toBe(0);
  });
});

describe("VscodeEditorHostAdapter virtual output context", () => {
  test("does not expose a virtual output document as active file or selection context", () => {
    // Set up an active virtual output editor

    const outputUri: FakeUri = {
      fsPath: "/Build output-1",
      scheme: "omp-tool-output",
      toString: () => "omp-tool-output:/Build%20output-1",
    };
    const outputEditor: FakeEditor = {
      document: { uri: outputUri, getText: () => "output" },
      selection: new FakeSelection(new FakePosition(0, 0), new FakePosition(0, 6)),
    };
    let activeChanged: ((editor: FakeEditor | undefined) => void) | undefined;
    const host = hostAdapter(
      fakeEnv({
        activeTextEditor: outputEditor,
        tabs: [{ input: new FakeTabInputText(outputUri) }],
        onDidChangeActiveTextEditor: (listener) => {
          activeChanged = listener;
          return { dispose() {} };
        },
      }),
    );

    expect(host.activeFile()).toBeUndefined();
    expect(host.selection()).toBeUndefined();
    expect(host.isActiveTabAttachable()).toBe(false);
    const seen: (string | undefined)[] = [];
    host.onActiveFileChanged((path) => seen.push(path));
    activeChanged?.(outputEditor);
    expect(seen).toEqual([]);
  });

  test("does not expose an untitled document as active file or selection context", () => {
    // Set up an active unsaved document that has no file on disk

    const untitledEditor: FakeEditor = {
      document: {
        uri: { fsPath: "Untitled-1", scheme: "untitled", toString: () => "untitled:Untitled-1" },
        getText: () => "draft",
      },
      selection: new FakeSelection(new FakePosition(0, 0), new FakePosition(0, 5)),
    };
    const host = hostAdapter(fakeEnv({ activeTextEditor: untitledEditor }));

    expect(host.activeFile()).toBeUndefined();
    expect(host.selection()).toBeUndefined();
  });
});

describe("VscodeEditorHostAdapter.onActiveFileChanged", () => {
  test("forwards the relative path of the newly active editor", () => {
    // Set up an active-editor listener

    let captured: ((editor: FakeEditor | undefined) => void) | undefined;
    const env = fakeEnv({
      workspaceRoot: "/workspace",
      onDidChangeActiveTextEditor: (listener) => {
        captured = listener;

        return { dispose() {} };
      },
    });
    const host = hostAdapter(env);
    const seen: (string | undefined)[] = [];
    host.onActiveFileChanged((path) => seen.push(path));

    captured?.({
      ...editorAt("/workspace/new.ts"),
    });
    captured?.(undefined);

    expect(seen).toEqual(["new.ts", undefined]);
  });

  test("keeps visible file context through focus changes and clears it when that editor closes", () => {
    // Set up visible editors and change listeners

    const first: FakeEditor = {
      ...editorAt("/workspace/src/app.ts"),
    };
    const second: FakeEditor = { ...first, document: fakeDocument("/workspace/README.md") };
    let activeChanged: ((editor: FakeEditor | undefined) => void) | undefined;
    let visibleChanged: (() => void) | undefined;
    const env = fakeEnv({
      activeTextEditor: first,
      visibleTextEditors: [first, second],
      onDidChangeActiveTextEditor: (listener) => {
        activeChanged = listener;
        return { dispose() {} };
      },
      onDidChangeVisibleTextEditors: (listener) => {
        visibleChanged = listener;
        return { dispose() {} };
      },
    });
    const host = hostAdapter(env);
    const seen: (string | undefined)[] = [];
    host.onActiveFileChanged((path) => seen.push(path));

    // Losing editor focus must not remove and recreate the composer's file strip.
    Object.assign(env.window, { activeTextEditor: undefined });
    activeChanged?.(undefined);
    expect(seen).toEqual([]);
    Object.assign(env.window, { activeTextEditor: second });
    activeChanged?.(second);
    activeChanged?.(second);
    expect(seen).toEqual(["README.md"]);

    // Closing the retained editor clears its context even while another file remains visible.
    Object.assign(env.window, { activeTextEditor: undefined });
    activeChanged?.(undefined);
    expect(seen).toEqual(["README.md"]);
    Object.assign(env.window, { visibleTextEditors: [first] });
    visibleChanged?.();
    expect(seen).toEqual(["README.md", undefined]);
  });

  test("retains a visible file when its relative reference becomes absolute", () => {
    // Set up a visible editor with a mutable workspace

    const visible: FakeEditor = {
      ...editorAt("/workspace/src/app.ts"),
    };
    let visibleChanged: (() => void) | undefined;
    const env = fakeEnv({
      visibleTextEditors: [visible],
      onDidChangeVisibleTextEditors: (listener) => {
        visibleChanged = listener;
        return { dispose() {} };
      },
    });
    const workspace = new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace");
    const host = new VscodeEditorHostAdapter(env, workspace, new ToolOutputDocuments(env));
    const seen: (string | undefined)[] = [];
    const subscription = host.onActiveFileChanged((path) => seen.push(path));

    // A session directory change must not hide a file that is still visible.
    workspace.select("/other");
    visibleChanged?.();
    expect(seen).toEqual(["/workspace/src/app.ts"]);
    subscription.dispose();
  });

  test("follows whether the active tab is attachable, not editor focus", () => {
    // Set up tab and active-editor listeners

    let tabsChanged: (() => void) | undefined;
    let activeChanged: ((editor: FakeEditor | undefined) => void) | undefined;
    const tabs: { input: unknown }[] = [{ input: new FakeTabInputText() }];
    const env = fakeEnv({
      tabs,
      onDidChangeTabs: (listener) => {
        tabsChanged = listener;
        return { dispose() {} };
      },
      onDidChangeActiveTextEditor: (listener) => {
        activeChanged = listener;
        return { dispose() {} };
      },
    });
    const host = hostAdapter(env);
    const seen: { path: string | undefined; attachable: boolean }[] = [];
    host.onActiveFileChanged((path, attachable) => seen.push({ path, attachable }));

    // No focused text editor does not change the active tab.
    expect(host.isActiveTabAttachable()).toBe(true);
    activeChanged?.(undefined);
    expect(seen).toEqual([]);

    // A preview tab is not attachable even while file tabs stay open behind it.
    tabs.push({ input: {} });
    tabsChanged?.();
    expect(seen).toEqual([{ path: undefined, attachable: false }]);

    // Diff tabs are attachable too.
    tabs.push({ input: new FakeTabInputTextDiff() });
    tabsChanged?.();
    expect(seen.at(-1)).toEqual({ path: undefined, attachable: true });

    // Closing every tab leaves nothing to attach.
    tabs.splice(0);
    tabsChanged?.();
    expect(seen.at(-1)).toEqual({ path: undefined, attachable: false });
  });
});

describe("VscodeEditorHostAdapter multi-root folders", () => {
  /**
   * Builds an adapter over two open folders.
   *
   * @param workingFolder the folder the agent was told to run in
   * @returns the adapter and every path it opened
   */
  function twoFolderHost(workingFolder = "/repo-a"): {
    host: VscodeEditorHostAdapter;
    opened: string[];
  } {
    const opened: string[] = [];
    const env = fakeEnv({
      workspaceRoot: "/repo-a",
      activeTextEditor: editorAt("/repo-b/src/config/settings.json"),
      showTextDocument: async (uri) => {
        opened.push(uri.fsPath);

        return {
          ...editorAt(uri.fsPath),
        };
      },
    });
    // The fake env resolves only the first folder, so add the second explicitly.
    Object.assign(env.workspace, {
      workspaceFolders: [{ uri: fakeUri("/repo-a") }, { uri: fakeUri("/repo-b") }],
      getWorkspaceFolder: (uri: FakeUri) => {
        const folder = ["/repo-a", "/repo-b"].find((root) => uri.fsPath.startsWith(`${root}/`));

        return folder ? { uri: fakeUri(folder) } : undefined;
      },
      asRelativePath: (uri: FakeUri) => uri.fsPath.replace(/^\/repo-[ab]\//, ""),
    });

    return {
      host: new VscodeEditorHostAdapter(
        env,
        new WorkspaceFoldersAdapter(() => ["/repo-a", "/repo-b"], workingFolder),
        new ToolOutputDocuments(env),
      ),
      opened,
    };
  }

  test("keeps the exact identity of a nested file in another folder", async () => {
    // Set up a host over two workspace folders

    const { host, opened } = twoFolderHost();
    const active = host.activeFile();

    expect(active).toBe("/repo-b/src/config/settings.json");
    await host.openFile(active!);
    expect(opened).toEqual(["/repo-b/src/config/settings.json"]);
  });

  test("keeps nested same-named files distinct across editor context", () => {
    // Set up same-named files in separate workspace folders

    const diagnostics = new Map([
      [
        "/repo-a/src/config/settings.json",
        [
          {
            range: new FakeRange(new FakePosition(0, 0), new FakePosition(0, 1)),
            severity: DiagnosticSeverity.Warning,
            message: "repo a",
          },
        ],
      ],
      [
        "/repo-b/src/config/settings.json",
        [
          {
            range: new FakeRange(new FakePosition(1, 0), new FakePosition(1, 1)),
            severity: DiagnosticSeverity.Error,
            message: "repo b",
          },
        ],
      ],
    ]);
    const env = fakeEnv({
      activeTextEditor: {
        document: fakeDocument("/repo-b/src/config/settings.json", "selected"),
        selection: new FakeSelection(new FakePosition(0, 0), new FakePosition(0, 1)),
      },
      diagnostics,
    });
    const host = new VscodeEditorHostAdapter(
      env,
      new WorkspaceFoldersAdapter(() => ["/repo-a", "/repo-b"], "/repo-a"),
      new ToolOutputDocuments(env),
    );

    expect(host.activeFile()).toBe("/repo-b/src/config/settings.json");
    expect(host.selection()?.path).toBe("/repo-b/src/config/settings.json");
    expect(host.diagnostics("/repo-b/src/config/settings.json")).toEqual([
      {
        path: "/repo-b/src/config/settings.json",
        line: 2,
        severity: "error",
        message: "repo b",
      },
    ]);
  });

  test("anchors a relative path to the working folder, not to the first folder", async () => {
    // The agent runs in repo-b, so `--cwd` and every relative path follow it.
    const { host, opened } = twoFolderHost("/repo-b");
    await host.openFile("src/config/settings.json");
    expect(opened).toEqual(["/repo-b/src/config/settings.json"]);
  });
});
