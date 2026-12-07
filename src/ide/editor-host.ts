// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type * as vscode from "vscode";
import type {
  DebugStateSnapshot,
  DiagnosticSnapshot,
  EditorHostPort,
  SelectionSnapshot,
} from "../ports/editor";
import type { WorkspacePort } from "../ports/workspace";
import type { Disposable } from "../protocol/omp";
import type { IssueCatalog } from "../protocol/webview-messages";
import { findGitHubIssues } from "./github-issues";
import { findMentionCandidates, validateMentionPaths } from "./mentions";
import type { ToolOutputDocuments } from "./tool-output-documents";
import type { VscodeEnv } from "./vscode-env";

// Files the editor opens in its image viewer rather than a text document.
const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|bmp)$/i;

// Frames requested from the debug adapter; deeper frames rarely help locate a problem.
const DEBUG_STACK_LIMIT = 20;

// How long a stack request may take; a local or remote adapter answers far sooner unless it is stuck.
const DEBUG_REQUEST_TIMEOUT_MS = 10_000;

/**
 * The fields of a Debug Adapter Protocol stack frame this extension reads.
 */
type DapStackFrame = {
  readonly id: number;
  readonly name: string;
  readonly line: number;
  readonly source?: {
    readonly name?: string;
    readonly path?: string;
    // A positive value means the code comes from the debugger, even when a path is present.
    readonly sourceReference?: number;
  };
};

/**
 * Type-only import above (never a value import of "vscode") so this file
 * stays testable with a fake VscodeEnv at tier 1 — every vscode value it
 * needs to construct (Position, Selection, Range, DiagnosticSeverity)
 * comes from the facade instead.
 */
/**
 * Maps a vscode severity enum value to the protocol's severity string.
 *
 * @param env the vscode facade providing the severity enum
 * @param severity the vscode diagnostic severity value
 * @returns the protocol severity name
 */
function severityName(
  env: VscodeEnv,
  severity: vscode.DiagnosticSeverity,
): DiagnosticSnapshot["severity"] {
  switch (severity) {
    case env.DiagnosticSeverity.Error:
      return "error";
    case env.DiagnosticSeverity.Warning:
      return "warning";
    case env.DiagnosticSeverity.Information:
      return "info";
    default:
      return "hint";
  }
}

/**
 * VscodeEditorHostAdapter backed by real vscode windows: active file, selection,
 * diagnostics, file opening, and @-mention candidates.
 */
export class VscodeEditorHostAdapter implements EditorHostPort {
  readonly #mentionSearches = new Map<string, InstanceType<VscodeEnv["CancellationTokenSource"]>>();

  /**
   * Creates an editor host backed by VS Code.
   *
   * @param env the VS Code facade
   * @param workspace resolves agent-relative file paths
   * @param toolOutputs serves tool outputs as virtual documents for the whole window
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly workspace: WorkspacePort,
    private readonly toolOutputs: ToolOutputDocuments,
  ) {}

  /**
   * Path of the active file, falling back to the first visible text editor without focus.
   *
   * @returns a working-folder-relative path when unambiguous, otherwise an absolute path
   */
  activeFile(): string | undefined {
    const editor = this.#contextEditor();
    return editor ? this.workspace.reference(editor.document.uri.fsPath) : undefined;
  }

  /**
   * Current selection of the active editor, or undefined when empty.
   *
   * @returns a selection snapshot with an unambiguous relative or absolute file path
   */
  selection(): SelectionSnapshot | undefined {
    const editor = this.env.window.activeTextEditor;
    if (!editor || !this.#isContextUri(editor.document.uri) || editor.selection.isEmpty) {
      return undefined;
    }
    const { start, end } = editor.selection;

    return {
      path: this.workspace.reference(editor.document.uri.fsPath),
      // vscode positions are 0-indexed; every other port/protocol line
      // number in this codebase (transcript) is 1-indexed. A selection ending
      // at column 0 stops before that line, so it is not part of the range.
      startLine: start.line + 1,
      endLine: end.character === 0 && end.line > start.line ? end.line : end.line + 1,
      text: editor.document.getText(editor.selection),
    };
  }

  /**
   * Diagnostics for one file, as protocol snapshots.
   *
   * @param path working-folder-relative or absolute file path
   * @returns diagnostic snapshots with 1-indexed lines and an unambiguous file path
   */
  diagnostics(path: string): readonly DiagnosticSnapshot[] {
    const uri = this.env.Uri.file(this.workspace.resolve(path));
    const reference = this.workspace.reference(uri.fsPath);

    return this.env.languages.getDiagnostics(uri).map((diagnostic) => ({
      path: reference,
      line: diagnostic.range.start.line + 1,
      severity: severityName(this.env, diagnostic.severity),
      message: diagnostic.message,
    }));
  }

  /**
   * Reads the call stack of the stack frame the user focused in the debugger. Only frame names and
   * locations are requested, never scopes or variables, so no runtime values reach the agent.
   *
   * @returns the snapshot, or undefined when no stack frame is focused or the thread has no frames
   */
  async debugState(): Promise<DebugStateSnapshot | undefined> {
    // The editor focuses a thread without a frame only while that thread runs.
    const item = this.env.debug.activeStackItem;
    if (!(item instanceof this.env.DebugStackFrame)) {
      return undefined;
    }

    // Ask the adapter for the top of the stack; its errors and a missed deadline reach the agent as tool errors.
    const request = item.session.customRequest("stackTrace", {
      threadId: item.threadId,
      startFrame: 0,
      levels: DEBUG_STACK_LIMIT,
    }) as Thenable<{ stackFrames?: readonly DapStackFrame[] } | undefined>;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `The debug adapter did not answer within ${DEBUG_REQUEST_TIMEOUT_MS / 1000} seconds.`,
            ),
          ),
        DEBUG_REQUEST_TIMEOUT_MS,
      );
    });
    let response: { stackFrames?: readonly DapStackFrame[] } | undefined;
    try {
      response = await Promise.race([request, deadline]);
    } finally {
      clearTimeout(timer);
    }
    const stackFrames = response?.stackFrames ?? [];
    if (stackFrames.length === 0) {
      return undefined;
    }

    // Some adapters renumber frames on every request, so the focused id may match nothing.
    const focusedIndex = stackFrames.findIndex((frame) => frame.id === item.frameId);

    return {
      sessionName: item.session.name,
      sessionType: item.session.type,
      threadId: item.threadId,
      frames: stackFrames.map((frame) => this.#debugFrame(frame)),
      focusedIndex: focusedIndex === -1 ? undefined : focusedIndex,
    };
  }

  /**
   * Maps one adapter frame to a snapshot, keeping debugger-only code apart from files on disk.
   *
   * @param frame the stack frame reported by the debug adapter
   * @returns the frame with a workspace path, a debugger-only source name, or neither
   */
  #debugFrame(frame: DapStackFrame): DebugStateSnapshot["frames"][number] {
    const source = frame.source;
    // A source reference means the path, if any, does not name a file the agent can read.
    if (source?.sourceReference !== undefined && source.sourceReference > 0) {
      const debuggerSource = source.name ?? source.path;
      return debuggerSource
        ? { name: frame.name, debuggerSource, line: frame.line }
        : { name: frame.name };
    }
    if (source?.path) {
      return { name: frame.name, path: this.workspace.reference(source.path), line: frame.line };
    }

    return { name: frame.name };
  }

  /**
   * Opens a file in a persistent editor tab, optionally revealing a line.
   *
   * An image cannot be shown by the text editor, so it opens through the
   * editor's image viewer instead of failing as a binary document.
   *
   * @param path working-folder-relative or absolute file path
   * @param line optional 1-based line to reveal
   */
  async openFile(path: string, line?: number): Promise<void> {
    const uri = this.env.Uri.file(this.workspace.resolve(path));

    // Images have no text document; hand them to the editor's own viewer.
    if (IMAGE_FILE.test(path)) {
      await this.env.commands.executeCommand("vscode.open", uri);
      return;
    }

    const editor = await this.env.window.showTextDocument(uri, { preview: false });
    if (line === undefined) {
      return;
    }
    const position = new this.env.Position(Math.max(0, line - 1), 0);
    editor.selection = new this.env.Selection(position, position);
    editor.revealRange(new this.env.Range(position, position));
  }

  /**
   * Opens an immutable tool-output snapshot in a persistent editor tab.
   *
   * @param title descriptive filename for the snapshot tab
   * @param content complete output text captured at open time
   */
  async openToolOutput(title: string, content: string): Promise<void> {
    await this.toolOutputs.open(title, content);
  }

  /**
   * Checks the editor area's active tab rather than the active text editor, which is briefly
   * undefined while switching tabs.
   *
   * @returns whether the active tab shows a readable file or a text diff
   */
  isActiveTabAttachable(): boolean {
    const input = this.env.window.tabGroups.activeTabGroup.activeTab?.input;

    return (
      (input instanceof this.env.TabInputText && this.#isContextUri(input.uri)) ||
      input instanceof this.env.TabInputTextDiff
    );
  }

  /**
   * Tracks the active file across focus changes while its editor remains visible.
   *
   * @param listener called with the active file path and whether the active tab is attachable
   * @returns a Disposable that removes the listener
   */
  onActiveFileChanged(
    listener: (path: string | undefined, isActiveTabAttachable: boolean) => void,
  ): Disposable {
    let reference = this.activeFile();
    let path = reference ? this.workspace.resolve(reference) : undefined;
    let isActiveTabAttachable = this.isActiveTabAttachable();

    // Non-text focus is not a file change; only discard context once its editor is gone.
    const update = (editor: vscode.TextEditor | undefined): void => {
      const contextEditor = editor && this.#isContextUri(editor.document.uri) ? editor : undefined;
      const nextPath = contextEditor
        ? contextEditor.document.uri.fsPath
        : this.env.window.visibleTextEditors.some(
              (visible) =>
                this.#isContextUri(visible.document.uri) && visible.document.uri.fsPath === path,
            )
          ? path
          : undefined;
      const nextReference = nextPath ? this.workspace.reference(nextPath) : undefined;
      const nextIsActiveTabAttachable = this.isActiveTabAttachable();
      if (nextReference !== reference || nextIsActiveTabAttachable !== isActiveTabAttachable) {
        path = nextPath;
        reference = nextReference;
        isActiveTabAttachable = nextIsActiveTabAttachable;
        listener(reference, isActiveTabAttachable);
      }
    };

    // Watch closures too: the active editor may already be undefined while chat has focus.
    const activeSubscription = this.env.window.onDidChangeActiveTextEditor(update);
    const visibleSubscription = this.env.window.onDidChangeVisibleTextEditors(() =>
      update(this.env.window.activeTextEditor),
    );
    const tabsSubscription = this.env.window.tabGroups.onDidChangeTabs(() =>
      update(this.env.window.activeTextEditor),
    );
    const groupsSubscription = this.env.window.tabGroups.onDidChangeTabGroups(() =>
      update(this.env.window.activeTextEditor),
    );

    return {
      dispose: () => {
        activeSubscription.dispose();
        visibleSubscription.dispose();
        tabsSubscription.dispose();
        groupsSubscription.dispose();
      },
    };
  }

  /**
   * Delegates one cancellable @-mention catalog search to mentions.ts.
   *
   * @param requestId identifies this catalog request
   * @returns unambiguous relative or absolute file paths
   */
  async findMentionCandidates(requestId: string): Promise<readonly string[]> {
    const source = new this.env.CancellationTokenSource();
    this.#mentionSearches.set(requestId, source);
    try {
      return await findMentionCandidates(this.env, source.token, this.workspace);
    } finally {
      // Remove completed searches so later cancellation cannot affect a new request.
      this.#mentionSearches.delete(requestId);
      source.dispose();
    }
  }

  /**
   * Cancels an in-flight @-mention catalog search.
   *
   * @param requestId identifies the catalog request to cancel
   * @returns nothing
   */
  cancelMentionCandidates(requestId: string): void {
    this.#mentionSearches.get(requestId)?.cancel();
  }

  /**
   * Confirms which mention references currently name a file on disk.
   *
   * @param paths working-folder-relative or absolute references
   * @returns the original references confirmed to be files
   */
  async validateMentionPaths(paths: readonly string[]): Promise<readonly string[]> {
    return validateMentionPaths(this.env, this.workspace, paths);
  }

  /**
   * Loads the open issues and pull requests of the repository that owns the active file.
   *
   * @param signal stops loading pages once aborted
   * @returns the first page as a catalog, or an empty one carrying a warning, then each later page
   */
  findIssues(signal: AbortSignal): AsyncIterable<IssueCatalog> {
    return findGitHubIssues(this.env, this.#contextEditor()?.document.uri, signal);
  }

  /**
   * Finds the focused or visible editor whose document the agent can read from disk.
   *
   * @returns the readable focused or visible editor, if any
   */
  #contextEditor(): vscode.TextEditor | undefined {
    const active = this.env.window.activeTextEditor;
    if (active && this.#isContextUri(active.document.uri)) {
      return active;
    }

    return this.env.window.visibleTextEditors.find((editor) =>
      this.#isContextUri(editor.document.uri),
    );
  }

  /**
   * @param uri a document URI
   * @returns whether the document can be offered as agent context; virtual tool
   * output and unsaved untitled documents have no file the agent can read
   */
  #isContextUri(uri: vscode.Uri): boolean {
    return !this.toolOutputs.isToolOutputUri(uri) && uri.scheme !== "untitled";
  }
}
