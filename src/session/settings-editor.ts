// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { SettingsEditPort } from "../ports/settings";
import type { SettingsPageEntry, SettingValue } from "../protocol/settings-page";
import {
  SETTING_GROUPS,
  SETTINGS,
  type SettingDefinition,
  type SettingKey,
} from "./settings-registry";
import type { SettingsRegistry } from "./settings-registry-runtime";

/**
 * Describes every extension setting for the settings page and applies the
 * changes it asks for. Names and values come from a webview, so each one is
 * checked against the registry before anything is stored.
 */
export class SettingsEditor {
  /**
   * Creates the editor over the current values and the place they are stored.
   *
   * @param settings reads the values in effect
   * @param store tells where a value comes from and stores changes
   */
  constructor(
    private readonly settings: SettingsRegistry,
    private readonly store: SettingsEditPort,
  ) {}

  /**
   * Lists every setting with its value in effect, in display order.
   *
   * @returns one entry per setting
   */
  entries(): SettingsPageEntry[] {
    return (Object.keys(SETTINGS) as SettingKey[]).map((name) => {
      const definition = SETTINGS[name];
      const group = SETTING_GROUPS[definition.group];
      const source = this.store.source(definition.key);

      return {
        name,
        page: group.page,
        pageLabel: group.page,
        group: definition.group,
        groupLabel: group.title,
        title: definition.title,
        description: definition.description,
        type: definition.type,
        options: definition.enum,
        placeholder: definition.placeholder,
        applies: definition.applies,
        // A workspace-only setting shows its workspace value, empty when unset.
        value: (definition.workspaceOnly
          ? (this.settings.readLevels(name, []).workspaceValue ?? [])
          : this.settings.get(name)) as SettingValue,
        isModified: source !== "default",
        isWorkspaceValue: source === "workspace",
        disabled:
          definition.enabledBy !== undefined &&
          this.settings.get(definition.enabledBy as SettingKey) !== true,
      };
    });
  }

  /**
   * Stores a new value for one setting, or removes the stored one so its default applies.
   *
   * @param name registry name of the setting
   * @param value the requested value, or undefined to return to the default
   * @returns false when the name is unknown or the value does not fit the setting
   */
  async set(name: string, value: unknown): Promise<boolean> {
    // The name is untrusted, so it must be a registry name before it is used as one.
    if (!Object.keys(SETTINGS).includes(name)) {
      return false;
    }
    const definition = SETTINGS[name as SettingKey];
    if (value !== undefined && !isValidValue(definition, value)) {
      return false;
    }
    await this.store.write(definition.key, value);

    return true;
  }
}

/**
 * Checks a value against the type and allowed values of a setting.
 *
 * @param definition the setting the value is for
 * @param value the value to check
 * @returns true when the setting can hold the value
 */
function isValidValue(definition: SettingDefinition<unknown>, value: unknown): boolean {
  switch (definition.type) {
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string" && (definition.enum?.includes(value) ?? true);
    case "number":
      // shortcut: every number setting is a positive count; add bounds to the registry when one is not.
      return Number.isInteger(value) && (value as number) >= 1;
    case "array":
      return Array.isArray(value) && value.every((item) => typeof item === "string");
  }
}
