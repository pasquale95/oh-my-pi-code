// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useMemo, useState, type ReactNode } from "react";
import { isRecord } from "../../../protocol/json";
import { FileDiff } from "../FileDiff/FileDiff";
import { editPaths, editedFiles, fileNames, type EditedFile } from "../helpers/edit-changes";
import { StepDetails } from "../StepDetails/StepDetails";

/** Edits of more files than this start as a list of closed rows. */
const OPEN_FILES = 3;

type OpenFile = (path: string, line?: number) => void;

/**
 * Shows an edit file by file. A lone file has its path in the heading and its diff below; several
 * files are rows that open their own diff in place.
 *
 * @param args the original tool arguments
 * @param result the final or partial tool result, or undefined before omp reports anything
 * @param message the result's text, shown when it names no file
 * @param isSettled whether the result is final
 * @param isError whether the call failed
 * @param hidden whether an approval replaces the card
 * @param onOpenFile opens a file in the editor
 * @returns the edit's disclosure
 */
export function EditCard({
  args,
  result,
  message,
  isSettled,
  isError,
  hidden,
  onOpenFile,
}: {
  args: unknown;
  result: unknown;
  message: string;
  isSettled: boolean;
  isError: boolean;
  hidden: boolean;
  onOpenFile?: OpenFile;
}): ReactNode {
  const files = useMemo(() => editedFiles(args, result, isSettled), [args, result, isSettled]);
  const onlyFile = files.length === 1 ? files[0] : undefined;

  // An edit that failed before touching a file reports none, so the call names them.
  const names = files.length > 0 ? files.map((file) => file.label) : editPaths(args);

  // A failure can leave files out, so its text stays unless a file already explains it. What omp
  // rejected says more than the whole result, which repeats the lines that did change.
  const isExplained = files.some((file) => file.errors.length > 0);
  const details = isRecord(result) && isRecord(result.details) ? result.details : {};
  const failure = typeof details.rejected === "string" ? details.rejected : message;
  const text = isSettled && (files.length === 0 || (isError && !isExplained)) ? failure : "";

  return (
    <StepDetails
      hidden={hidden}
      summary={
        <>
          <span className="omp-tool-name">Edit</span>
          {onlyFile ? (
            <FileHeading file={onlyFile} onOpenFile={onOpenFile} />
          ) : (
            <>
              <span className="omp-tool-intent">{fileNames(names)}</span>
              <ChangeCount
                added={files.reduce((sum, file) => sum + file.added, 0)}
                removed={files.reduce((sum, file) => sum + file.removed, 0)}
              />
            </>
          )}
          <span className="omp-thinking-chev" aria-hidden />
        </>
      }
    >
      {text || files.length > 1 || (onlyFile && hasDetails(onlyFile)) ? (
        <div className="omp-tool-io omp-edit-files">
          {text ? (
            <div className="omp-file-diff-note" data-tone={isError ? "error" : undefined}>
              {text}
            </div>
          ) : null}
          {onlyFile ? (
            <FileDiff file={onlyFile} />
          ) : (
            files.map((file, index) => (
              <FileRow
                key={`${index}:${file.path}`}
                file={file}
                isOpenAtFirst={files.length <= OPEN_FILES || file.isError || file.errors.length > 0}
                onOpenFile={onOpenFile}
              />
            ))
          )}
        </div>
      ) : null}
    </StepDetails>
  );
}

/**
 * Tells whether a file has anything to show below its heading.
 *
 * @param file the file's change
 * @returns whether its details are not empty
 */
function hasDetails(file: EditedFile): boolean {
  return (
    file.rows.length > 0 ||
    file.errors.length > 0 ||
    file.notes.length > 0 ||
    file.diagnostics !== undefined
  );
}

/**
 * One file of a larger edit: a row that opens and closes the file's diff.
 *
 * @param file the file's change
 * @param isOpenAtFirst whether the diff shows until the reader chooses
 * @param onOpenFile opens a file in the editor
 * @returns the file's row
 */
function FileRow({
  file,
  isOpenAtFirst,
  onOpenFile,
}: {
  file: EditedFile;
  isOpenAtFirst: boolean;
  onOpenFile?: OpenFile;
}): ReactNode {
  const [chosen, setChosen] = useState<boolean>();
  const isOpen = chosen ?? isOpenAtFirst;
  const heading = <FileHeading file={file} onOpenFile={onOpenFile} />;

  // A file without details has nothing to open.
  if (!hasDetails(file)) {
    return <div className="omp-edit-file omp-edit-file-row">{heading}</div>;
  }

  return (
    <details className="omp-edit-file" open={isOpen}>
      <summary
        className="omp-edit-file-row"
        onClick={(event) => {
          event.preventDefault();
          setChosen(!isOpen);
        }}
      >
        <span className="omp-thinking-chev" aria-hidden />
        {heading}
      </summary>
      {isOpen ? <FileDiff file={file} /> : null}
    </details>
  );
}

/**
 * Names a file with what happened to it and how many lines changed. The path opens the file.
 *
 * @param file the file's change
 * @param onOpenFile opens a file in the editor
 * @returns the heading's content
 */
function FileHeading({ file, onOpenFile }: { file: EditedFile; onOpenFile?: OpenFile }): ReactNode {
  // A deleted file, or one that is still to come, has nothing to open.
  const canOpen = onOpenFile && !file.isPending && file.operation !== "delete";

  return (
    <>
      <span className="omp-edit-path">
        {file.renamedFrom ? `${file.renamedFrom} → ` : null}
        {canOpen ? (
          <button
            type="button"
            title={l10n.t("Open {0}", file.path)}
            onClick={(event) => {
              // The path sits in a disclosure's heading, which must not toggle.
              event.preventDefault();
              event.stopPropagation();
              onOpenFile(file.path, file.firstChangedLine);
            }}
          >
            {file.label}
          </button>
        ) : (
          file.label
        )}
      </span>
      {file.operation ? (
        <span className="omp-operation-status">
          {file.operation === "create" ? l10n.t("Created") : l10n.t("Deleted")}
        </span>
      ) : null}
      {file.isError ? (
        <span className="omp-operation-status" data-tone="error">
          {l10n.t("Failed")}
        </span>
      ) : null}
      <ChangeCount added={file.added} removed={file.removed} />
    </>
  );
}

/**
 * Counts changed lines, leaving out a side with none.
 *
 * @param added the lines added
 * @param removed the lines removed
 * @returns the counts, or nothing when no line changed
 */
function ChangeCount({ added, removed }: { added: number; removed: number }): ReactNode {
  return added + removed > 0 ? (
    <span className="omp-edit-count">
      {added > 0 ? <span data-kind="add">+{added}</span> : null}
      {removed > 0 ? <span data-kind="del">−{removed}</span> : null}
    </span>
  ) : null;
}
