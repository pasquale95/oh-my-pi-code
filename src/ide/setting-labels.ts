// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";

// Titles, groups and pages exist only on the settings page, so they are translated here.
// Descriptions come from the manifest, which VS Code localizes before activation.

/**
 * English title of one setting, translated for the display language.
 *
 * @param name registry name of the setting
 * @returns the title to show
 */
export function settingTitle(name: string): string {
  switch (name) {
    case "cliPath":
      return l10n.t("CLI path");
    case "additionalArgs":
      return l10n.t("Launch arguments");
    case "language":
      return l10n.t("Display language");
    case "autoStart":
      return l10n.t("Start automatically");
    case "notificationsEnabled":
      return l10n.t("Attention notifications");
    case "transcriptDensity":
      return l10n.t("Density");
    case "subagentSortOrder":
      return l10n.t("Subagent sort order");
    case "transcriptCollapseCompacted":
      return l10n.t("Collapse compacted history");
    case "transcriptCollapseThinking":
      return l10n.t("Start thinking closed");
    case "transcriptCollapseLongThinking":
      return l10n.t("Collapse long thinking");
    case "transcriptThinkingPreviewLines":
      return l10n.t("Thinking preview lines");
    case "transcriptCollapseToolInput":
      return l10n.t("Collapse tool input");
    case "transcriptToolInputPreviewLines":
      return l10n.t("Tool input preview lines");
    case "transcriptCollapseToolOutput":
      return l10n.t("Collapse tool output");
    case "transcriptToolOutputPreviewLines":
      return l10n.t("Tool output preview lines");
    case "transcriptAutoExpandToolOutput":
      return l10n.t("Auto-expand running tool output");
    case "mentionsMaxResults":
      return l10n.t("Result limit");
    case "statusLineEnabled":
      return l10n.t("Show status line");
    case "tipsEnabled":
      return l10n.t("Show tips");
    case "dictationEnabled":
      return l10n.t("Show dictation");
    case "containerEnabled":
      return l10n.t("Run in a container");
    case "containerRuntime":
      return l10n.t("Container program");
    case "containerImage":
      return l10n.t("Image");
    case "containerUserMapping":
      return l10n.t("User mapping");
    case "containerGlobalMounts":
      return l10n.t("Global mounts");
    case "containerProjectMounts":
      return l10n.t("Project mounts");
    case "containerSelinuxRelabel":
      return l10n.t("Relabel for SELinux");
    case "containerUseHostCredentials":
      return l10n.t("Use host credentials");
    default:
      return name;
  }
}

/**
 * English hint of a setting's empty field, translated for the display language.
 *
 * @param name registry name of the setting
 * @returns the hint, or undefined when the setting's control has none
 */
export function settingPlaceholder(name: string): string | undefined {
  switch (name) {
    case "cliPath":
      return l10n.t("Auto-detect");
    case "additionalArgs":
      return l10n.t("Add an argument");
    case "containerGlobalMounts":
    case "containerProjectMounts":
      return l10n.t("Add a mount");
    default:
      return undefined;
  }
}

/**
 * English text of one allowed value of a choice setting, translated for the display language.
 *
 * @param value the stored value, which stays untranslated
 * @returns the text to show
 */
export function optionLabel(value: string): string {
  switch (value) {
    case "comfortable":
      return l10n.t("Comfortable");
    case "compact":
      return l10n.t("Compact");
    case "default":
      return l10n.t("Default");
    case "newestFirst":
      return l10n.t("Newest tasks first");
    case "oldestFirst":
      return l10n.t("Oldest tasks first");
    case "alphabetical":
      return l10n.t("Name");
    case "none":
      return l10n.t("None");
    case "user":
      return l10n.t("Your user");
    case "keep-id":
      return l10n.t("Keep user ID");
    case "auto":
      return l10n.t("Follow VS Code");
    // Each language is named in itself, so a reader finds theirs whatever the current one is.
    case "en":
      return "English";
    case "it":
      return "Italiano";
    case "de":
      return "Deutsch";
    case "es":
      return "Español";
    case "fr":
      return "Français";
    case "ja":
      return "日本語";
    case "pt-br":
      return "Português (Brasil)";
    case "ru":
      return "Русский";
    case "zh-cn":
      return "简体中文";
    default:
      return value;
  }
}

/**
 * English heading of a group of settings, translated for the display language.
 *
 * @param group registry group id
 * @returns the heading to show
 */
export function groupLabel(group: string): string {
  switch (group) {
    case "launch":
      return l10n.t("CLI launch");
    case "notifications":
      return l10n.t("Notifications");
    case "language":
      return l10n.t("Language");
    case "transcript":
      return l10n.t("Transcript");
    case "subagents":
      return l10n.t("Subagents");
    case "thinking":
      return l10n.t("Thinking");
    case "tools":
      return l10n.t("Tools");
    case "mentions":
      return l10n.t("Mentions");
    case "dictation":
      return l10n.t("Dictation");
    case "statusLine":
      return l10n.t("Status line");
    case "containerRuntime":
      return l10n.t("Runtime");
    case "containerMounts":
      return l10n.t("Mounts");
    case "containerCredentials":
      return l10n.t("Credentials");
    default:
      return group;
  }
}

/**
 * English name of a page of the settings view, translated for the display language.
 *
 * @param page page id, which is the English name
 * @returns the name to show
 */
export function pageLabel(page: string): string {
  switch (page) {
    case "General":
      return l10n.t("General");
    case "Chat":
      return l10n.t("Chat");
    case "Container":
      return l10n.t("Container");
    default:
      return page;
  }
}
