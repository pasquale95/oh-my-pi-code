// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { ChipAction } from "../ChipAction/ChipAction";
import { FileIcon } from "../FileIcon/FileIcon";
import { displayPath } from "../helpers/display-path";

/**
 * Renders the active file as a candidate attachment. The label is short; the
 * tooltip and the attach action name the full path the prompt will carry.
 *
 * @param props the active path, workspace roots, and the attachment callback
 * @returns the candidate attachment chip
 */
export function ActiveFileCandidate({
  activeFile,
  workspaceFolders,
  onAttach,
}: {
  activeFile?: string;
  workspaceFolders?: readonly string[];
  onAttach: (path: string) => void;
}): ReactNode {
  return (
    <div
      className={`omp-active-file omp-active-file--candidate${activeFile ? "" : " omp-active-file--empty"}`}
      aria-hidden={!activeFile}
      title={activeFile}
    >
      <FileIcon path={activeFile ?? ""} />
      <span className="omp-active-file-name">
        {activeFile ? displayPath(activeFile, workspaceFolders) : ""}
      </span>
      <ChipAction
        icon="add"
        disabled={!activeFile}
        aria-label={activeFile ? l10n.t("Attach {0}", activeFile) : undefined}
        title={activeFile ? l10n.t("Attach {0}", activeFile) : undefined}
        onClick={() => {
          if (activeFile) {
            onAttach(activeFile);
          }
        }}
      />
    </div>
  );
}
