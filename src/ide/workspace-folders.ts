// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { WorkspacePort } from "../ports/workspace";

/**
 * Tracks the folders open in the editor window and the one the agent runs in.
 * The working folder is the anchor for the CLI working directory, relative
 * paths from the agent, folder-scoped settings and new terminals, so every
 * adapter reads it from this one object instead of taking its own copy.
 */
export class WorkspaceFoldersAdapter implements WorkspacePort {
  #workingFolder: string;
  #isWorkingFolderLocal: boolean;

  /**
   * Creates the tracker over the window's live folder list.
   *
   * @param folders reads every folder open in the window, as absolute paths
   * @param workingFolder the folder the agent runs in
   * @param kindReader reads every window folder with whether it lives on the host's file system;
   *   every folder is local when omitted
   * @param isWorkingFolderLocal whether the working folder lives on the host's file system
   */
  constructor(
    private readonly folders: () => readonly string[] | undefined,
    workingFolder: string,
    private readonly kindReader?: () =>
      readonly { readonly path: string; readonly isLocal: boolean }[] | undefined,
    isWorkingFolderLocal = true,
  ) {
    this.#workingFolder = workingFolder;
    this.#isWorkingFolderLocal = isWorkingFolderLocal;
  }

  /**
   * The folder the agent runs in.
   *
   * @returns the absolute working folder path
   */
  get workingFolder(): string {
    return this.#workingFolder;
  }

  /**
   * Whether the working folder lives on the host's file system.
   *
   * @returns false for a virtual folder
   */
  get isWorkingFolderLocal(): boolean {
    return this.#isWorkingFolderLocal;
  }

  /**
   * Every folder open in the window.
   *
   * @returns absolute folder paths, empty when no folder is open
   */
  all(): readonly string[] {
    return this.folders() ?? [];
  }

  /**
   * The folders open in the window that live on the host's file system.
   *
   * @returns absolute folder paths, empty when no local folder is open
   */
  localFolders(): readonly string[] {
    if (!this.kindReader) {
      return this.all();
    }

    return (this.kindReader() ?? []).filter((folder) => folder.isLocal).map(({ path }) => path);
  }

  /**
   * The virtual folders open in the window, even when a local folder has the same path.
   *
   * @returns absolute folder paths, empty when no virtual folder is open
   */
  virtualFolders(): readonly string[] {
    return (this.kindReader?.() ?? []).filter((folder) => !folder.isLocal).map(({ path }) => path);
  }

  /**
   * Records the agent's actual session working directory.
   *
   * @param folder absolute session working directory, whether or not it is open in the window
   * @param isLocal whether the folder lives on the host's file system; true by default, as for a folder omp recorded
   */
  select(folder: string, isLocal = true): void {
    this.#workingFolder = folder;
    this.#isWorkingFolderLocal = isLocal;
  }

  /**
   * Anchors a path from the agent or from the composer.
   *
   * @param path a working-folder-relative or absolute path
   * @returns the absolute path
   */
  resolve(path: string): string {
    return isAbsolute(path) ? path : join(this.#workingFolder, path);
  }

  /**
   * Formats an absolute file path for a CLI-facing reference.
   *
   * @param path absolute file path
   * @returns a relative path only when the working folder is the sole root and the file is strictly inside it
   */
  reference(path: string): string {
    const folders = this.all();
    const folder = folders[0];
    const workingFolder = resolve(this.#workingFolder);
    if (folders.length !== 1 || !folder || resolve(folder) !== workingFolder) {
      return path;
    }

    const relativePath = relative(workingFolder, resolve(path));
    if (
      !relativePath ||
      relativePath === ".." ||
      relativePath.startsWith(`..${sep}`) ||
      isAbsolute(relativePath)
    ) {
      return path;
    }

    return relativePath.replaceAll("\\", "/");
  }
}
