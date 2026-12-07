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
 * @param props the file path, workspace roots, and its removal callback
 * @returns the attached-file chip
 */
export function FileAttachment({
  path,
  workspaceFolders,
  onRemove,
}: {
  path: string;
  workspaceFolders?: readonly string[];
  onRemove: (path: string) => void;
}): ReactNode {
  return (
    <div className="omp-active-file" title={path}>
      <FileIcon path={path} />
      <span className="omp-active-file-name">{displayPath(path, workspaceFolders)}</span>
      <ChipAction
        icon="close"
        aria-label={l10n.t("Remove {0}", path)}
        title={l10n.t("Remove {0}", path)}
        onClick={() => onRemove(path)}
      />
    </div>
  );
}
