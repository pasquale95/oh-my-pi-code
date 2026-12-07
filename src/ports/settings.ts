// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { Disposable } from "../protocol/omp";
import type { SettingSource } from "../protocol/settings-page";

/**
 * One setting's value at each configuration level.
 */
export type SettingLevels<T> = {
  // Value of each requested folder, in request order; undefined where the folder sets none.
  readonly folderValues: readonly (T | undefined)[];
  readonly workspaceValue?: T;
  readonly userValue?: T;
};

/**
 * GUI-only settings the extension owns. Never a key omp's own config already
 * covers. session/ reads
 * through this port and never touches vscode.workspace.getConfiguration
 * directly, which is what keeps it tier-1 testable.
 */
export interface SettingsStorePort {
  /**
   * Reads one GUI-owned setting.
   *
   * @param key settings key
   * @returns the value, or undefined when unset
   */
  read<T>(key: string): T | undefined;
  /**
   * Reads one setting at each level, without defaults.
   *
   * @param key settings key
   * @param folders absolute paths of the folders whose own values are wanted
   * @returns the folder, workspace and user values; a folder that is not a workspace folder has none
   */
  readLevels<T>(key: string, folders: readonly string[]): SettingLevels<T>;
  /**
   * Subscribes to setting changes.
   *
   * @param listener called with the changed key
   * @returns unsubscriber
   */
  onChange(listener: (key: string) => void): Disposable;
}

/**
 * Changes GUI-owned settings where the editor stores them. Only the settings
 * page writes; every other reader stays on SettingsStorePort.
 */
export interface SettingsEditPort {
  /**
   * Tells where the value in effect comes from.
   *
   * @param key settings key
   * @returns the default, the user's settings, or the workspace
   */
  source(key: string): SettingSource;
  /**
   * Stores a value where the setting is currently set, or in the user's settings when it is unset.
   *
   * @param key settings key
   * @param value the new value, or undefined to remove the stored one
   * @returns resolves once the editor has saved the change
   */
  write(key: string, value: unknown): Promise<void>;
}
