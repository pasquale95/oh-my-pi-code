// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { ReactNode } from "react";
import { ChipAction } from "../ChipAction/ChipAction";
import { FileIcon } from "../FileIcon/FileIcon";
import { displayPath } from "../helpers/display-path";

/**
 * Renders an attached file with a removal control. The label is short; the
 * tooltip and the removal action name the full path the prompt will carry.
 *
 * @param props the file path or a dropped file's name, whether the agent gets a copy of it,
 *   workspace roots, and its removal callback
 * @returns the attached-file chip
 */
export function FileAttachment({
  path,
  isCopy = false,
  workspaceFolders,
  onRemove,
}: {
  path: string;
  isCopy?: boolean;
  workspaceFolders?: readonly string[];
  onRemove: (path: string) => void;
}): ReactNode {
  return (
    <div
      className="omp-active-file"
      title={
        isCopy
          ? l10n.t("The agent gets a copy of {0}. Its edits do not change your file.", path)
          : path
      }
    >
      <FileIcon path={path} />
      <span className="omp-active-file-name">{displayPath(path, workspaceFolders)}</span>
      {isCopy ? <span className="omp-active-file-copy">{l10n.t("copy")}</span> : null}
      <ChipAction
        icon="close"
        aria-label={l10n.t("Remove {0}", path)}
        title={l10n.t("Remove {0}", path)}
        onClick={() => onRemove(path)}
      />
    </div>
  );
}
