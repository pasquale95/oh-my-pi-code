// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** A folder a conversation starts in, and whether it lives on the host's file system. */
export type StartingFolder = {
  // Absolute path of the folder.
  readonly path: string;
  // False for a virtual folder, such as a remote repository, whose path only looks local.
  readonly isLocal: boolean;
};

/**
 * The folder the agent runs in, plus every folder open in the window. One
 * anchor serves the CLI working directory, relative agent paths, folder-scoped
 * settings and new terminals, so they can never disagree about which folder
 * is current.
 */
export interface WorkspacePort {
  // Absolute path of the folder the agent runs in.
  readonly workingFolder: string;
  // Whether the working folder lives on the host's file system; false for a virtual folder.
  readonly isWorkingFolderLocal: boolean;
  /**
   * Lists every folder open in the window.
   *
   * @returns absolute folder paths, empty when no folder is open
   */
  all(): readonly string[];
  /**
   * Lists the folders open in the window that live on the host's file system, leaving out virtual
   * folders whose path only looks local.
   *
   * @returns absolute folder paths, empty when no local folder is open
   */
  localFolders(): readonly string[];
  /**
   * Lists the virtual folders open in the window, such as a remote repository, even when a local
   * folder has the same path.
   *
   * @returns absolute folder paths, empty when no virtual folder is open
   */
  virtualFolders(): readonly string[];
  /**
   * Anchors a path the agent or the composer supplied.
   *
   * @param path a working-folder-relative or absolute path
   * @returns the absolute path
   */
  resolve(path: string): string;
  /**
   * Formats an absolute file path for a CLI-facing reference.
   *
   * Returns a relative path only when the working folder is the sole open
   * workspace folder and the file is strictly inside it.
   *
   * @param path absolute file path
   * @returns a working-folder-relative path or the original absolute path
   */
  reference(path: string): string;
  /**
   * Records the agent's actual session working directory.
   *
   * @param folder absolute session working directory, whether or not it is open in the window
   * @param isLocal whether the folder lives on the host's file system; true by default, as for a folder omp recorded
   */
  select(folder: string, isLocal?: boolean): void;
}
