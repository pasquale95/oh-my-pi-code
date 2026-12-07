// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { Disposable } from "../protocol/omp";
import type { IssueCatalog } from "../protocol/webview-messages";

/**
 * The editor's current selection in one file.
 */
export type SelectionSnapshot = {
  // Working-folder-relative when unambiguous, otherwise absolute selected-document path.
  readonly path: string;
  // One-based line where the selection starts.
  readonly startLine: number;
  // One-based last line containing selected text.
  readonly endLine: number;
  // Text contained in the selection.
  readonly text: string;
};

/**
 * One LSP diagnostic for a file.
 */
export type DiagnosticSnapshot = {
  // Working-folder-relative when unambiguous, otherwise absolute diagnostic-document path.
  readonly path: string;
  // One-based line containing the diagnostic.
  readonly line: number;
  // Editor-provided diagnostic severity.
  readonly severity: "error" | "warning" | "info" | "hint";
  // Human-readable explanation of the diagnostic.
  readonly message: string;
};

/**
 * One frame of a paused thread's call stack.
 */
type DebugFrameSnapshot = {
  // Function or method name reported by the debug adapter.
  readonly name: string;
  // Working-folder-relative when unambiguous, otherwise absolute path of a source file on disk.
  readonly path?: string;
  // Name of source code only the debugger holds, such as evaluated code; set instead of path.
  readonly debuggerSource?: string;
  // One-based line of the frame, present together with path or debuggerSource.
  readonly line?: number;
};

/**
 * Where the user's focused debug session is paused.
 */
export type DebugStateSnapshot = {
  // Name of the launch configuration that started the session.
  readonly sessionName: string;
  // Debugger type, such as "node" or "python".
  readonly sessionType: string;
  // Adapter id of the paused thread.
  readonly threadId: number;
  // Top of the call stack first, up to a fixed limit.
  readonly frames: readonly DebugFrameSnapshot[];
  // Index of the user's focused frame in frames, or undefined when no returned frame matches it.
  readonly focusedIndex: number | undefined;
};

/**
 * The editor surface the extension exposes to omp-facing code.
 */
export interface EditorHostPort {
  /**
   * Path of the active file, falling back to the first visible text editor without focus.
   *
   * @returns a working-folder-relative path when unambiguous, otherwise an absolute path
   */
  activeFile(): string | undefined;
  /**
   * Whether the active editor tab shows a readable file or a text diff, regardless of editor focus.
   *
   * @returns false when no tab is active or the active tab is a preview, settings or other non-file tab
   */
  isActiveTabAttachable(): boolean;
  /**
   * The current selection in the active editor.
   *
   * @returns a selection with an unambiguous relative or absolute file path
   */
  selection(): SelectionSnapshot | undefined;
  /**
   * LSP diagnostics for one file.
   *
   * @param path working-folder-relative or absolute file path
   * @returns diagnostic snapshots with an unambiguous relative or absolute file path
   */
  diagnostics(path: string): readonly DiagnosticSnapshot[];
  /**
   * Call stack of the thread the user focused in the editor's debugger, without variable values.
   *
   * @returns the snapshot, or undefined when no stack frame is focused or the thread has no frames
   */
  debugState(): Promise<DebugStateSnapshot | undefined>;
  /**
   * Opens a file, optionally at a line.
   *
   * @param path file to open
   * @param line optional line to reveal
   * @returns resolves once the file is open
   */
  openFile(path: string, line?: number): Promise<void>;
  /**
   * Opens an in-memory, read-only snapshot of a tool's output.
   *
   * @param title the editor tab's title
   * @param content the complete output text
   * @returns resolves once the output tab is open
   */
  openToolOutput(title: string, content: string): Promise<void>;
  /**
   * Subscribes to active-file and active-tab changes.
   *
   * @param listener receives an unambiguous relative or absolute file path and whether the active tab is attachable
   * @returns a disposable subscription
   */
  onActiveFileChanged(
    listener: (path: string | undefined, isActiveTabAttachable: boolean) => void,
  ): Disposable;
  /**
   * @-mention completion source: workspace.findFiles honoring files.exclude and search.exclude.
   *
   * @param requestId identifies the cancellable catalog request
   * @returns unambiguous relative or absolute workspace file paths
   */
  findMentionCandidates(requestId: string): Promise<readonly string[]>;
  /**
   * Cancels an in-flight @-mention catalog request.
   *
   * @param requestId identifies the catalog request to cancel
   * @returns nothing
   */
  cancelMentionCandidates(requestId: string): void;
  /**
   * Confirms which mention references currently name a file, independent of picker exclusions.
   *
   * @param paths working-folder-relative or absolute references
   * @returns the original references confirmed to be files; missing, directory and unreadable entries are omitted
   */
  validateMentionPaths(paths: readonly string[]): Promise<readonly string[]>;
  /**
   * `#` completion source: open issues and pull requests of the GitHub repository that owns the active file.
   *
   * @param signal stops loading pages once aborted
   * @returns the first page as a catalog, or an empty one carrying a warning, then each later page
   */
  findIssues(signal: AbortSignal): AsyncIterable<IssueCatalog>;
}
