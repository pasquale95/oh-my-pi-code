// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { SettingLevels, SettingsStorePort } from "../ports/settings";
import type { Disposable } from "../protocol/omp";
import type { WebviewDisplaySettings } from "../protocol/webview-messages";
import { SETTINGS, type SettingKey } from "./settings-registry";

/**
 * Settings the chat view applies in place, without replacing its conversation.
 */
export const DISPLAY_SETTINGS: Partial<Record<SettingKey, true>> = {
  transcriptDensity: true,
  subagentSortOrder: true,
  transcriptCollapseThinking: true,
  transcriptCollapseLongThinking: true,
  transcriptThinkingPreviewLines: true,
  transcriptCollapseToolInput: true,
  transcriptToolInputPreviewLines: true,
  transcriptCollapseToolOutput: true,
  transcriptToolOutputPreviewLines: true,
  transcriptAutoExpandToolOutput: true,
  statusLineEnabled: true,
  tipsEnabled: true,
  dictationEnabled: true,
};

/**
 * Reads current extension settings with registry defaults and translates
 * configuration changes to registry keys.
 */
export class SettingsRegistry {
  /**
   * Creates a registry reader over the given settings store.
   *
   * @param store the settings store to read and watch
   */
  constructor(private readonly store: SettingsStorePort) {}

  /**
   * Reads the current value, falling back to the registry default.
   *
   * @param key the registry key of the setting
   * @returns the current value, or the registry default when unset
   */
  get<K extends SettingKey>(key: K): (typeof SETTINGS)[K]["default"] {
    const definition = SETTINGS[key];

    return this.store.read(definition.key) ?? definition.default;
  }

  /**
   * Reads the value at each configuration level, without the default.
   *
   * @param key the registry key of the setting
   * @param folders absolute paths of the folders whose own values are wanted
   * @returns the folder, workspace and user values
   */
  readLevels<K extends SettingKey>(
    key: K,
    folders: readonly string[],
  ): SettingLevels<(typeof SETTINGS)[K]["default"]> {
    return this.store.readLevels(SETTINGS[key].key, folders);
  }

  /**
   * Reads the presentation preferences the chat view applies.
   *
   * @returns the display settings, with preview sizes as whole line counts or null when a section never collapses
   */
  displaySettings(): WebviewDisplaySettings {
    // A preview shows at least one whole line; a stored value that is not a number falls back to the default.
    const lines = (
      key:
        | "transcriptThinkingPreviewLines"
        | "transcriptToolInputPreviewLines"
        | "transcriptToolOutputPreviewLines",
    ) => {
      const value = this.get(key);
      return Math.max(1, Math.round(Number.isFinite(value) ? value : SETTINGS[key].default));
    };

    return {
      transcriptDensity: this.get("transcriptDensity"),
      subagentSortOrder: this.get("subagentSortOrder"),
      collapseThinking: this.get("transcriptCollapseThinking"),
      thinkingPreviewLines: this.get("transcriptCollapseLongThinking")
        ? lines("transcriptThinkingPreviewLines")
        : null,
      autoExpandToolOutput: this.get("transcriptAutoExpandToolOutput"),
      toolInputPreviewLines: this.get("transcriptCollapseToolInput")
        ? lines("transcriptToolInputPreviewLines")
        : null,
      toolOutputPreviewLines: this.get("transcriptCollapseToolOutput")
        ? lines("transcriptToolOutputPreviewLines")
        : null,
      showStatusLine: this.get("statusLineEnabled"),
      showTips: this.get("tipsEnabled"),
      showDictation: this.get("dictationEnabled"),
    };
  }

  /**
   * Subscribes to store changes, translating store keys back to registry keys.
   *
   * @param listener called with the registry key of each changed setting
   * @returns a disposable that unsubscribes the listener
   */
  onChange(listener: (key: SettingKey) => void): Disposable {
    return this.store.onChange((changedKey) => {
      const match = (Object.keys(SETTINGS) as SettingKey[]).find(
        (k) => SETTINGS[k].key === changedKey,
      );
      if (match) {
        listener(match);
      }
    });
  }
}
