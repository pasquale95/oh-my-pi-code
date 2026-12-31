// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * The single declaration site for every GUI-only setting the extension owns.
 * scripts/js/gen-manifest-settings.mjs renders this into contributes.configuration;
 * CI fails if the checked-in manifest differs. Never hand-edit package.json's
 * configuration block.
 */

import type { SettingApplies } from "../protocol/settings-page";

/**
 * Native VS Code configuration scopes used by extension settings.
 */
type SettingScope = "application" | "machine" | "resource";

/**
 * Groups of the settings page in display order, each with its page and heading.
 */
export const SETTING_GROUPS = {
  launch: { page: "General", title: "CLI launch" },
  notifications: { page: "General", title: "Notifications" },
  language: { page: "General", title: "Language" },
  transcript: { page: "Chat", title: "Transcript" },
  subagents: { page: "Chat", title: "Subagents" },
  thinking: { page: "Chat", title: "Thinking" },
  tools: { page: "Chat", title: "Tools" },
  statusLine: { page: "Chat", title: "Status line" },
  mentions: { page: "Chat", title: "Mentions" },
  dictation: { page: "Chat", title: "Dictation" },
  containerRuntime: { page: "Container", title: "Runtime" },
  containerMounts: { page: "Container", title: "Mounts" },
  containerCredentials: { page: "Container", title: "Credentials" },
} as const;

/**
 * One setting's full manifest-facing definition.
 */
export interface SettingDefinition<T> {
  // Fully qualified VS Code configuration key.
  readonly key: string;
  // JSON type accepted by the configuration schema.
  readonly type: "string" | "boolean" | "number" | "array";
  // Value used when the setting is unset.
  readonly default: T;
  // Configuration scope where users may set the value.
  readonly scope: SettingScope;
  // User-facing explanation displayed in settings.
  readonly description: string;
  // Short label on the settings page.
  readonly title: string;
  // Group of the settings page the setting sits in.
  readonly group: keyof typeof SETTING_GROUPS;
  // When a change takes effect.
  readonly applies: SettingApplies;
  // Hint shown in an empty text field on the settings page.
  readonly placeholder?: string;
  // Allowed string values, when the setting is an enum.
  readonly enum?: readonly string[];
  // Boolean setting that must be on for this one to apply; the settings page greys this one out otherwise.
  readonly enabledBy?: string;
  // The page shows and writes only the workspace level of this setting.
  readonly workspaceOnly?: true;
}

/**
 * Identity helper preserving the literal definition type so `SETTINGS`
 * stays fully const-inferred.
 *
 * @param def the literal definition object
 * @returns the same definition, type-preserved
 */
function setting<const T>(def: SettingDefinition<T>): SettingDefinition<T> {
  return def;
}

/**
 * Every GUI-only setting, keyed by camelCase name; rendered into
 * contributes.configuration by scripts/js/gen-manifest-settings.mjs.
 */
export const SETTINGS = {
  cliPath: setting({
    key: "omp.cliPath",
    type: "string",
    default: "",
    scope: "application",
    description:
      "Path to the omp CLI (a leading `~` is allowed), or a `cli.ts` source checkout run through Bun. When set, it is used alone and a broken path is an error. Leave empty to auto-detect.",
    title: "CLI path",
    group: "launch",
    applies: "restart",
    placeholder: "Auto-detect",
  }),
  additionalArgs: setting({
    key: "omp.additionalArgs",
    type: "array",
    default: [] as string[],
    scope: "machine",
    description:
      "Extra CLI flags appended when spawning omp. Configure in user or remote settings; workspace and folder values are ignored. Not synchronized across machines.",
    title: "Launch arguments",
    group: "launch",
    applies: "restart",
    placeholder: "Add an argument",
  }),
  autoStart: setting({
    key: "omp.autoStart",
    type: "boolean",
    default: true,
    scope: "resource",
    description:
      "Spawn omp automatically when the window opens. Use Restart CLI to start manually.",
    title: "Start automatically",
    group: "launch",
    applies: "window",
  }),
  notificationsEnabled: setting({
    key: "omp.notifications.enabled",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "Show a notification when omp needs your answer, approval, or input while its chat view is not shown.",
    title: "Attention notifications",
    group: "notifications",
    applies: "immediate",
  }),
  language: setting({
    key: "omp.language",
    type: "string",
    default: "auto",
    scope: "application",
    description:
      "Language of the extension's views and messages. Command titles and the native Settings UI always follow VS Code's display language.",
    title: "Display language",
    group: "language",
    applies: "window",
    enum: ["auto", "en", "it", "de", "es", "fr", "ja", "pt-br", "ru", "zh-cn"],
  }),
  transcriptDensity: setting({
    key: "omp.transcript.density",
    type: "string",
    default: "comfortable",
    scope: "application",
    description: "Vertical spacing of transcript entries.",
    title: "Density",
    group: "transcript",
    applies: "immediate",
    enum: ["comfortable", "compact"],
  }),
  subagentSortOrder: setting({
    key: "omp.subagents.sortOrder",
    type: "string",
    default: "default",
    scope: "application",
    description: "Order of workers in the Subagents list.",
    title: "Subagent sort order",
    group: "subagents",
    applies: "immediate",
    enum: ["default", "newestFirst", "oldestFirst", "alphabetical"],
  }),
  transcriptCollapseCompacted: setting({
    key: "omp.transcript.collapseCompactedHistory",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "After a compaction or handoff, show only the messages omp still keeps and the summary. A control above them shows the earlier history on demand.",
    title: "Collapse compacted history",
    group: "transcript",
    applies: "immediate",
  }),
  transcriptCollapseThinking: setting({
    key: "omp.transcript.collapseThinking",
    type: "boolean",
    default: false,
    scope: "application",
    description: "Show thinking blocks closed by default; opening one shows its reasoning.",
    title: "Start thinking closed",
    group: "thinking",
    applies: "immediate",
  }),
  transcriptCollapseLongThinking: setting({
    key: "omp.transcript.collapseLongThinking",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "Show long thinking in a short window with an expand button. Turn off to always show the complete reasoning.",
    title: "Collapse long thinking",
    group: "thinking",
    applies: "immediate",
  }),
  transcriptThinkingPreviewLines: setting({
    key: "omp.transcript.thinkingPreviewLines",
    type: "number",
    default: 5,
    scope: "application",
    description: "Lines a collapsed thinking block shows.",
    title: "Thinking preview lines",
    group: "thinking",
    applies: "immediate",
    enabledBy: "transcriptCollapseLongThinking",
  }),
  transcriptCollapseToolInput: setting({
    key: "omp.transcript.collapseToolInput",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "Collapse tool input to a short preview with an expand button. Turn off to always show the complete input.",
    title: "Collapse tool input",
    group: "tools",
    applies: "immediate",
  }),
  transcriptToolInputPreviewLines: setting({
    key: "omp.transcript.toolInputPreviewLines",
    type: "number",
    default: 5,
    scope: "application",
    description: "Lines a collapsed tool input shows.",
    title: "Tool input preview lines",
    group: "tools",
    applies: "immediate",
    enabledBy: "transcriptCollapseToolInput",
  }),
  transcriptCollapseToolOutput: setting({
    key: "omp.transcript.collapseToolOutput",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "Collapse tool output to a short preview with an expand button. Turn off to always show the complete output.",
    title: "Collapse tool output",
    group: "tools",
    applies: "immediate",
  }),
  transcriptToolOutputPreviewLines: setting({
    key: "omp.transcript.toolOutputPreviewLines",
    type: "number",
    default: 5,
    scope: "application",
    description: "Lines a collapsed tool output shows.",
    title: "Tool output preview lines",
    group: "tools",
    applies: "immediate",
    enabledBy: "transcriptCollapseToolOutput",
  }),
  transcriptAutoExpandToolOutput: setting({
    key: "omp.transcript.autoExpandToolOutput",
    type: "boolean",
    default: false,
    scope: "application",
    description:
      "While a tool runs, grow its collapsed output as it arrives, up to twelve lines or the preview size if larger, then shrink it back to the preview when the tool finishes. Expanding or collapsing the output yourself keeps your choice for that tool.",
    title: "Auto-expand running tool output",
    group: "tools",
    applies: "immediate",
    enabledBy: "transcriptCollapseToolOutput",
  }),
  mentionsMaxResults: setting({
    key: "omp.mentions.maxResults",
    type: "number",
    default: 500,
    scope: "application",
    description: "Maximum number of files offered by @-mention completion.",
    title: "Result limit",
    group: "mentions",
    applies: "immediate",
  }),
  statusLineEnabled: setting({
    key: "omp.statusLine.enabled",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "Show the status texts that omp extensions set in the message box's control row, or on a line below it when they do not fit.",
    title: "Show status line",
    group: "statusLine",
    applies: "immediate",
  }),
  tipsEnabled: setting({
    key: "omp.tips.enabled",
    type: "boolean",
    default: true,
    scope: "application",
    description: "Show tips about the extension's features on the start screen of a new session.",
    title: "Show tips",
    group: "transcript",
    applies: "immediate",
  }),
  dictationEnabled: setting({
    key: "omp.dictation.enabled",
    type: "boolean",
    default: true,
    scope: "application",
    description:
      "Show the microphone button and the dictation shortcut in the message box. omp records and transcribes, so turn on its `stt.enabled` setting too.",
    title: "Show dictation",
    group: "dictation",
    applies: "immediate",
  }),
  containerEnabled: setting({
    key: "omp.container.enabled",
    type: "boolean",
    default: false,
    scope: "machine",
    description: "Run omp in a Docker or Podman container.",
    title: "Run in a container",
    group: "containerRuntime",
    applies: "restart",
  }),
  containerRuntime: setting({
    key: "omp.container.runtime",
    type: "string",
    default: "docker",
    scope: "machine",
    description: "The container program to use: `docker`, `podman`, or a path to it.",
    title: "Container program",
    group: "containerRuntime",
    applies: "restart",
  }),
  containerImage: setting({
    key: "omp.container.image",
    type: "string",
    default: "",
    scope: "machine",
    description: "The container image to run. It must include omp.",
    title: "Image",
    group: "containerRuntime",
    applies: "restart",
  }),
  containerUserMapping: setting({
    key: "omp.container.userMapping",
    type: "string",
    default: "none",
    scope: "machine",
    description:
      "Which user omp runs as in the container: `none` keeps the image's user, `user` uses your user, `keep-id` uses your user ID (Podman only).",
    title: "User mapping",
    group: "containerRuntime",
    applies: "restart",
    enum: ["none", "user", "keep-id"],
  }),
  containerGlobalMounts: setting({
    key: "omp.container.globalMounts",
    type: "array",
    default: ["~/.agents"] as string[],
    scope: "machine",
    description:
      "Folders shared with every container, as `<path>` or `<path>:<flags>`. A folder without flags is read-only. If you add flags, include `ro` to keep it read-only.",
    title: "Global mounts",
    group: "containerMounts",
    applies: "restart",
    placeholder: "Add a mount",
  }),
  containerProjectMounts: setting({
    key: "omp.container.projectMounts",
    type: "array",
    default: [] as string[],
    scope: "resource",
    description:
      "Folders shared with the containers of this workspace, as `<path>` or `<path>:<flags>`. A folder without flags is read-only. If you add flags, include `ro` to keep it read-only.",
    title: "Project mounts",
    group: "containerMounts",
    applies: "restart",
    placeholder: "Add a mount",
    workspaceOnly: true,
  }),
  containerSelinuxRelabel: setting({
    key: "omp.container.selinuxRelabel",
    type: "boolean",
    default: false,
    scope: "machine",
    description:
      "Relabel the workspace and session folders for SELinux, so the container can use them. This changes their SELinux label on your machine.",
    title: "Relabel for SELinux",
    group: "containerMounts",
    applies: "restart",
  }),
  containerUseHostCredentials: setting({
    key: "omp.container.useHostCredentials",
    type: "boolean",
    default: false,
    scope: "machine",
    description:
      "Use your omp login in the container. Container tools can read, disable, or overwrite your saved logins. On Linux, they can also access or open ports on your machine.",
    title: "Use host credentials",
    group: "containerCredentials",
    applies: "restart",
  }),
} as const;

/**
 * Registry keys, e.g. "cliPath".
 */
export type SettingKey = keyof typeof SETTINGS;

/**
 * All setting definitions in declaration order.
 *
 * @returns every setting definition, for enumeration
 */
export function allSettings(): readonly SettingDefinition<unknown>[] {
  return Object.values(SETTINGS);
}
