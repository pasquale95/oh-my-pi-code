// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type * as vscode from "vscode";
import type { SettingLevels, SettingsEditPort, SettingsStorePort } from "../ports/settings";
import type { WorkspacePort } from "../ports/workspace";
import type { Disposable } from "../protocol/omp";
import type { SettingSource } from "../protocol/settings-page";
import { SETTINGS } from "../session/settings-registry";
import type { VscodeEnv } from "./vscode-env";

const SECTION = "omp";

/**
 * Reads settings declared in session/settings-registry.ts through
 * vscode.workspace.getConfiguration. This is the only file that touches
 * vscode configuration APIs — session/ goes through SettingsStorePort.
 *
 * The working folder is passed as the resource scope, so a folder-scoped
 * value of the folder the agent runs in wins over the window and user value.
 */
export class VscodeSettingsStoreAdapter implements SettingsStorePort, SettingsEditPort {
  /**
   * Creates the settings adapter for the VS Code environment and workspace.
   *
   * @param env the VS Code API adapter
   * @param workspace the active workspace
   */
  constructor(
    private readonly env: VscodeEnv,
    private readonly workspace: WorkspacePort,
  ) {}

  /**
   * Reads one setting by its full dotted key, falling back to the default.
   *
   * @param key the setting's full dotted key
   * @returns the current value, or the registry default
   */
  read<T>(key: string): T | undefined {
    const definition = Object.values(SETTINGS).find((s) => s.key === key);

    return this.#config().get<T>(suffixOf(key), definition?.default as T);
  }

  /**
   * Reads one setting at each level, without defaults.
   *
   * @param key the setting's full dotted key
   * @param folders absolute paths of the folders whose own values are wanted
   * @returns the folder, workspace and user values
   */
  readLevels<T>(key: string, folders: readonly string[]): SettingLevels<T> {
    // A folder's own value exists only when the folder is open in the window.
    const folderValues = folders.map((folder) => {
      const uri = this.env.Uri.file(folder);
      // getWorkspaceFolder also answers for descendants, so the folder must be its own root.
      if (this.env.workspace.getWorkspaceFolder(uri)?.uri.fsPath !== uri.fsPath) {
        return undefined;
      }

      return this.env.workspace.getConfiguration(SECTION, uri).inspect<T>(suffixOf(key))
        ?.workspaceFolderValue;
    });
    const inspected = this.#config().inspect<T>(suffixOf(key));

    return {
      folderValues,
      workspaceValue: inspected?.workspaceValue,
      userValue: inspected?.globalValue,
    };
  }

  /**
   * Tells where the value in effect comes from.
   *
   * @param key the setting's full dotted key
   * @returns the default, the user's settings, or the workspace
   */
  source(key: string): SettingSource {
    const level = this.#level(key);

    return level === "folder" ? "workspace" : level;
  }

  /**
   * Stores a value where the setting is currently set, or in the user's settings when it is unset.
   *
   * @param key the setting's full dotted key
   * @param value the new value, or undefined to remove the stored one
   * @returns resolves once VS Code has saved the change
   */
  async write(key: string, value: unknown): Promise<void> {
    // Writing at the level that already wins keeps the change visible; a user
    // value under a workspace value would change nothing.
    const level = this.#level(key);
    const targets = this.env.ConfigurationTarget;
    const workspaceOnly = Object.values(SETTINGS).find((s) => s.key === key)?.workspaceOnly;
    const target = workspaceOnly
      ? targets.Workspace
      : level === "folder"
        ? targets.WorkspaceFolder
        : level === "workspace"
          ? targets.Workspace
          : targets.Global;

    await this.#config().update(suffixOf(key), value, target);
  }

  /**
   * Reads the extension's configuration in the working folder's scope, so a
   * folder-scoped value applies to the folder the agent actually runs in.
   *
   * @returns the configuration section of the extension
   */
  #config(): vscode.WorkspaceConfiguration {
    return this.env.workspace.getConfiguration(
      SECTION,
      this.env.Uri.file(this.workspace.workingFolder),
    );
  }

  /**
   * Finds the most specific level that sets a value VS Code honours.
   *
   * @param key the setting's full dotted key
   * @returns the level whose value is in effect
   */
  #level(key: string): "default" | "user" | "workspace" | "folder" {
    const definition = Object.values(SETTINGS).find((s) => s.key === key);
    const inspected = this.#config().inspect(suffixOf(key));

    // The page treats a workspace-only setting as set only by the workspace.
    if (definition?.workspaceOnly) {
      return inspected?.workspaceValue !== undefined ? "workspace" : "default";
    }

    // VS Code ignores workspace and folder values of application and machine settings.
    if (definition?.scope === "resource") {
      if (inspected?.workspaceFolderValue !== undefined) {
        return "folder";
      }
      if (inspected?.workspaceValue !== undefined) {
        return "workspace";
      }
    }

    return inspected?.globalValue !== undefined ? "user" : "default";
  }

  /**
   * Fires the listener with every affected registry key on config change.
   *
   * @param listener called with each changed setting's key
   * @returns a Disposable that removes the listener
   */
  onChange(listener: (key: string) => void): Disposable {
    // An event is triggered by VSCode at every setting change.
    // Here we decide whether to reload the setting or not based on the event.
    return this.env.workspace.onDidChangeConfiguration((event) => {
      for (const definition of Object.values(SETTINGS)) {
        // affectsConfiguration returns true if the setting was changed, or if a parent section was changed.
        // Example:
        // - "omp.someSetting" => true if "omp.someSetting" or "omp" was changed
        // - "claude.cli.path" => none of our settings is under such path, so no reload.
        if (event.affectsConfiguration(definition.key)) {
          listener(definition.key);
        }
      }
    });
  }
}

/**
 * Strips the section prefix, because the section's configuration is keyed without it:
 * "omp.someSetting" and "someSetting" both give "someSetting".
 *
 * @param key a setting key with or without the section prefix
 * @returns the key inside the section
 */
function suffixOf(key: string): string {
  return key.startsWith(`${SECTION}.`) ? key.slice(SECTION.length + 1) : key;
}
