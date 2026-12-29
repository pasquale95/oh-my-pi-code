// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useContext, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { colorDiff } from "../helpers/diff-colors";
import type { DiffRow, EditedFile } from "../helpers/edit-changes";
import { TranscriptPreferencesContext } from "../helpers/transcript-preferences";
import { StepOpenContext } from "../helpers/work-context";
import { useSyntaxThemeRevision } from "../rendering/highlight";

/** Lines a long diff shows before the reader asks for the rest. */
const PREVIEW_ROWS = 20;

const MARKERS: Record<DiffRow["kind"], string> = { add: "+", del: "-", context: " ", gap: "" };

/**
 * Shows what an edit did inside one file: its remarks and failures, the changed lines with their
 * numbers, and what the language server found afterwards.
 *
 * @param file the file's change
 * @returns the change's details
 */
export function FileDiff({ file }: { file: EditedFile }): ReactNode {
  const { outputPreviewLines } = useContext(TranscriptPreferencesContext);
  const [isExpanded, setIsExpanded] = useState(false);

  // A reader who turned output previews off always sees the whole diff. One line is never worth hiding.
  const limit = Math.max(PREVIEW_ROWS, outputPreviewLines ?? Infinity);
  const isLong = file.rows.length > limit + 1;
  const rows = useMemo(
    () => (isLong && !isExpanded ? file.rows.slice(0, limit) : file.rows),
    [file.rows, isLong, isExpanded, limit],
  );

  // Color the lines once they can be seen, so a long chat of closed cards opens fast. They keep
  // their colors while the card closes, and a theme change colors them again.
  const isOpen = useContext(StepOpenContext);
  const [wasOpened, setWasOpened] = useState(isOpen);
  if (isOpen && !wasOpened) {
    setWasOpened(true);
  }
  const themeRevision = useSyntaxThemeRevision();
  const colors = useMemo(
    () => (wasOpened ? colorDiff(rows, file.path) : []),
    [wasOpened, rows, file.path, themeRevision],
  );
  const digits = rows.reduce((most, row) => Math.max(most, row.line?.length ?? 0), 0);

  return (
    <div className="omp-file-diff">
      {file.notes.map((note) => (
        <div key={note} className="omp-file-diff-note">
          {note}
        </div>
      ))}
      {file.errors.map((error) => (
        <div key={error} className="omp-file-diff-note" data-tone="error">
          {error}
        </div>
      ))}
      {rows.length > 0 ? (
        <div
          className="omp-diff"
          // The keyboard scrolls long lines once the diff has focus.
          tabIndex={0}
          role="group"
          aria-label={file.label}
          style={{ "--omp-diff-digits": digits } as CSSProperties}
        >
          <div className="omp-diff-rows">
            {rows.map((row, index) => (
              <div key={index} className="omp-diff-row" data-kind={row.kind}>
                <span className="omp-diff-line">{row.kind === "gap" ? "⋯" : row.line}</span>
                <span className="omp-diff-marker">{MARKERS[row.kind]}</span>
                <span>
                  {colors[index]?.map((token, at) => (
                    <span key={at} className={token.className}>
                      {token.text}
                    </span>
                  )) ?? row.text}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {isLong ? (
        <button
          type="button"
          className="omp-diff-more"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded(!isExpanded)}
        >
          {isExpanded ? l10n.t("Show less") : l10n.t("{0} more lines", file.rows.length - limit)}
        </button>
      ) : null}
      {file.diagnostics ? (
        <div
          className="omp-file-diff-note"
          data-tone={file.diagnostics.isError ? "error" : "warning"}
        >
          {file.diagnostics.text}
        </div>
      ) : null}
    </div>
  );
}
