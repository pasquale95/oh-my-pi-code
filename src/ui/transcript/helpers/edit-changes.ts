// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { patchInputPaths } from "@oh-my-pi/pi-utils/edit-input-paths";
import * as l10n from "@vscode/l10n";
import { isRecord } from "../../../protocol/json";

/** One line of a file's diff; a gap stands for unchanged lines omp left out. */
export interface DiffRow {
  readonly kind: "add" | "del" | "context" | "gap";
  // The line's number in the file, when omp gives one.
  readonly line?: string;
  readonly text: string;
}

/** What an edit did to one file. */
export interface EditedFile {
  // The path that opens the file.
  readonly path: string;
  // The path the reader sees, as the agent wrote it when the call names it.
  readonly label: string;
  // The old path's label, for a renamed file.
  readonly renamedFrom?: string;
  readonly operation?: "create" | "delete";
  // Whether omp has reported this file's outcome yet.
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly firstChangedLine?: number;
  readonly rows: readonly DiffRow[];
  readonly added: number;
  readonly removed: number;
  // What failed or was rejected in this file.
  readonly errors: readonly string[];
  // Remarks that are not failures.
  readonly notes: readonly string[];
  // Language server findings after the edit.
  readonly diagnostics?: { readonly text: string; readonly isError: boolean };
}

/** File names a heading lists before it counts the rest. */
const LISTED_FILES = 3;

/**
 * Lists the files an edit call names, before omp reports what happened to them.
 *
 * @param args the original tool arguments
 * @returns the paths in call order, each once
 */
export function editPaths(args: unknown): string[] {
  const values = isRecord(args) ? args : {};
  const patch = values.input ?? values._input;
  const paths = new Set<string>();

  if (typeof patch === "string") {
    // omp's own reader covers the sloppy and apply_patch dialects; hashline headers are read here.
    for (const path of patchInputPaths(patch)) {
      paths.add(path);
    }
    if (paths.size === 0) {
      for (const line of patch.split("\n")) {
        const header = /^\s*\[(.+)\]\s*$/.exec(line);
        if (header?.[1]) {
          paths.add(header[1].replace(/#[0-9a-fA-F]{4}$/, "").replace(/^(["'])(.*)\1$/, "$2"));
        }
      }
    }
  }

  // Structured calls name one path, or one path for each edit.
  if (paths.size === 0) {
    const edits = Array.isArray(values.edits) ? values.edits.filter(isRecord) : [];
    for (const path of [values.file_path ?? values.path, ...edits.map((edit) => edit.path)]) {
      if (typeof path === "string") {
        paths.add(path);
      }
    }
  }

  return [...paths];
}

/**
 * Reads what an edit did to each file. Files the call names but omp has not reported yet are listed
 * as pending while the edit runs.
 *
 * @param args the original tool arguments
 * @param result the final or partial tool result, or undefined before omp reports anything
 * @param isSettled whether the result is final
 * @returns the files in omp's order, then the pending ones
 */
export function editedFiles(args: unknown, result: unknown, isSettled: boolean): EditedFile[] {
  const named = editPaths(args);
  const details = isRecord(result) && isRecord(result.details) ? result.details : {};

  // One file's facts sit directly in the details; several files have an entry each.
  const perFile = Array.isArray(details.perFileResults)
    ? details.perFileResults.filter(isRecord)
    : [];
  const isWhole = ["diff", "op", "move", "diagnostics"].some((key) => details[key] !== undefined);
  const entries = perFile.length > 0 ? perFile : isWhole ? [details] : [];
  const files = entries.flatMap((entry) => {
    const path = text(entry.path) ?? (named.length === 1 ? named[0] : undefined);

    return path === undefined ? [] : [toEditedFile(entry, path, named)];
  });
  if (isSettled) {
    return files;
  }

  // The rest of the call's files are still to come.
  const reported = new Set(files.flatMap((file) => [file.label, file.renamedFrom]));
  const pending = named
    .filter((path) => !reported.has(path))
    .map((path) => ({
      path,
      label: path,
      isPending: true,
      isError: false,
      rows: [],
      added: 0,
      removed: 0,
      errors: [],
      notes: [],
    }));

  return [...files, ...pending];
}

/**
 * Turns omp's facts about one file into what the card shows.
 *
 * @param entry omp's result for the file
 * @param path the file's path
 * @param named the paths the call names
 * @returns the file's change
 */
function toEditedFile(
  entry: Record<string, unknown>,
  path: string,
  named: readonly string[],
): EditedFile {
  const rows = parseDiff(text(entry.diff) ?? "");

  // omp reports a rename by the old path, or by the new one beside the path the call named.
  const source = text(entry.sourcePath);
  const moved = source === undefined ? text(entry.move) : undefined;
  const target = moved ?? path;
  const origin = source ?? (target === path ? undefined : path);

  // Failures come in omp's readable form when it has one.
  const isError = entry.isError === true;
  const failure = isError ? (text(entry.displayErrorText) ?? text(entry.errorText)) : undefined;
  const errors = [failure, text(entry.rejected)].filter((error) => error !== undefined);

  const notes = [
    text(entry.checkoutNotice),
    entry.diffOmitted === true ? l10n.t("The diff is too large to show.") : undefined,
  ].filter((note) => note !== undefined);

  // Diagnostics read as their summary followed by each message.
  const found = isRecord(entry.diagnostics) ? entry.diagnostics : {};
  const messages = Array.isArray(found.messages) ? found.messages : [];
  const report = [text(found.summary), ...messages.map(text)].filter(Boolean).join("\n");

  return {
    path: target,
    label: shownPath(target, named),
    renamedFrom: origin === undefined ? undefined : shownPath(origin, named),
    operation: entry.op === "create" || entry.op === "delete" ? entry.op : undefined,
    isPending: false,
    isError,
    firstChangedLine:
      typeof entry.firstChangedLine === "number" ? entry.firstChangedLine : undefined,
    rows,
    added: rows.filter((row) => row.kind === "add").length,
    removed: rows.filter((row) => row.kind === "del").length,
    errors,
    notes,
    diagnostics: report ? { text: report, isError: found.errored === true } : undefined,
  };
}

/**
 * Reads a string field that has content.
 *
 * @param value the field's value
 * @returns the string, or undefined for anything else
 */
function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Shortens omp's absolute path to the one the call names for the same file. A file in the root and
 * its namesake in a folder both end the same way, so the longest match wins.
 *
 * @param path the path omp reports
 * @param named the paths the call names
 * @returns the path to show
 */
function shownPath(path: string, named: readonly string[]): string {
  const full = path.replaceAll("\\", "/");
  let shown = path;
  let longest = 0;
  for (const name of named) {
    const tail = name.replaceAll("\\", "/").replace(/^(?:\.{1,2}\/)+/, "");
    if (tail.length > longest && (full === tail || full.endsWith(`/${tail}`))) {
      shown = name;
      longest = tail.length;
    }
  }

  return shown;
}

/**
 * Splits omp's compact diff, whose lines read like `+12|text` with a blank line for skipped ones.
 *
 * @param diff the diff of one file
 * @returns its lines in order
 */
export function parseDiff(diff: string): DiffRow[] {
  if (diff === "") {
    return [];
  }

  return diff.split("\n").map((row) => {
    if (row === "" || row.startsWith("@@")) {
      return { kind: "gap", text: "" };
    }
    const kind = row.startsWith("+") ? "add" : row.startsWith("-") ? "del" : "context";
    const numbered = /^[+\- ]\s*(\d+)\|(.*)$/s.exec(row);

    return numbered
      ? { kind, line: numbered[1], text: numbered[2] ?? "" }
      : { kind, text: row.replace(/^[+\- ]/, "") };
  });
}

/**
 * Names several files in one heading. Files with the same name show the folders that tell them
 * apart, and a long list ends with a count.
 *
 * @param paths the files' paths
 * @returns the names in one line
 */
export function fileNames(paths: readonly string[]): string {
  const files = [...new Set(paths)].map((path) => path.split(/[\\/]+/).filter(Boolean));

  // Take one more folder until no other file ends the same way.
  const names = files.map((parts, index) => {
    for (let depth = 1; depth < parts.length; depth++) {
      const name = parts.slice(-depth).join("/");
      const isShared = files.some(
        (other, at) => at !== index && other.slice(-depth).join("/") === name,
      );
      if (!isShared) {
        return name;
      }
    }

    return parts.join("/");
  });

  // Naming one more file takes no more room than counting it.
  return names.length <= LISTED_FILES + 1
    ? names.join(", ")
    : l10n.t(
        "{0}, {1} more files",
        names.slice(0, LISTED_FILES).join(", "),
        names.length - LISTED_FILES,
      );
}
