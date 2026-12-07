// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * When a changed setting takes effect: at once, after the offered CLI restart, or when a window opens.
 */
export type SettingApplies = "immediate" | "restart" | "window";

/**
 * Where the current value of a setting comes from.
 */
export type SettingSource = "default" | "user" | "workspace";

/**
 * A value an extension setting can hold.
 */
export type SettingValue = string | boolean | number | readonly string[];

/**
 * One extension setting as the settings page shows it.
 */
export interface SettingsPageEntry {
  // Registry name the page sends back to change the setting.
  readonly name: string;
  // Page of the settings view the setting belongs to, which is its stable id.
  readonly page: string;
  // Name of that page to show; a label equal to another page's never merges them.
  readonly pageLabel: string;
  // Registry group the setting sits in, which is its stable id.
  readonly group: string;
  // Heading of that group to show; a label equal to another group's never merges them.
  readonly groupLabel: string;
  // Short label of the setting.
  readonly title: string;
  // Explanation shown under the label; backticks mark code.
  readonly description: string;
  // Kind of value, which picks the control.
  readonly type: "string" | "boolean" | "number" | "array";
  // Allowed values of a choice setting.
  readonly options?: readonly string[];
  // Text shown for each allowed value, keyed by the value; a missing one shows the value.
  readonly optionLabels?: Readonly<Record<string, string>>;
  // Hint shown in an empty text field.
  readonly placeholder?: string;
  // When a change takes effect.
  readonly applies: SettingApplies;
  // Value in effect.
  readonly value: SettingValue;
  // Whether a user or workspace value replaces the default.
  readonly isModified: boolean;
  // Whether the value in effect comes from the workspace or one of its folders.
  readonly isWorkspaceValue: boolean;
  // Whether the setting has no effect because the switch it depends on is off.
  readonly disabled: boolean;
  // Highest page edit id of this setting the host has answered, saved or not; absent until one is answered.
  readonly answeredEdit?: number;
}

/**
 * Host → settings page. Always the complete list; each setting also carries how far the host has answered the page's edits, so a skipped message loses nothing.
 */
export interface SettingsPageMessage {
  // Complete state of the settings page.
  readonly kind: "settingsPage";
  // Version of the extension.
  readonly version: string;
  // Every extension setting in display order.
  readonly entries: readonly SettingsPageEntry[];
}

/**
 * Settings page → host. The host checks every name and value before it writes.
 */
export type SettingsPageIntent =
  | {
      // The page loaded and waits for its first state.
      kind: "settingsPageReady";
    }
  | {
      // Changes one setting.
      kind: "setSetting";
      // Registry name of the setting.
      name: string;
      // Requested value, unchecked.
      value: unknown;
      // Page-wide increasing number of this edit, echoed back as answeredEdit; unchecked.
      editId: number;
    }
  | {
      // Removes the stored value in effect, so the next level, or the default, applies.
      kind: "resetSetting";
      // Registry name of the setting.
      name: string;
    }
  | {
      // Opens the agent's own settings, which the extension does not edit.
      kind: "openOmpSettings";
    };
