// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import type { IssueCatalog, ModelSummary } from "../../../protocol/webview-messages";
import { fileIconUrl } from "../../helpers/file-icon";
import type { ComposerTrigger } from "./detect-trigger";
import { displayPath } from "./display-path";
import { groupModelsByProvider } from "./group-models";
import { formatMention } from "./highlight-mentions";

/** A selectable row in the completion palette. */
export interface PaletteOption {
  // Value inserted into the draft when the option is picked.
  readonly value: string;
  // File icon image shown instead of a glyph, when the row is a file.
  readonly imgSrc?: string;
  // Codicon name shown when no image or vendor mark applies.
  readonly icon: string;
  // Main label of the row.
  readonly primary: string;
  // Dimmed argument shape shown right after the main label, if any.
  readonly hint?: string;
  // Dimmed detail line under the main label, if any.
  readonly secondary?: string;
  // Whether the icon shows the open state color, as GitHub does for open issues and pull requests.
  readonly isOpen?: boolean;
  // The model this row picks, when the palette lists models.
  readonly model?: ModelSummary;
}

/** A slash-command source supplied by the host. */
export type SlashCommandSource = RpcAvailableSlashCommand["source"];

/** A source-labelled group of slash-command completion options. */
export interface SlashPaletteGroup {
  // Host-supplied source the commands in this group come from.
  readonly source: SlashCommandSource;
  // Human label shown on the group's header.
  readonly label: string;
  // Command options listed under the header.
  readonly options: readonly PaletteOption[];
}

/** A provider-labelled group of model completion options. */
export interface ModelPaletteGroup {
  // Provider whose models fill this group.
  readonly provider: string;
  // Model options listed under the provider's header.
  readonly options: readonly PaletteOption[];
}

/** An issue or pull request group of completion options. */
export interface IssuePaletteGroup {
  // Stable kind, which identifies the group for collapsing.
  readonly id: "pullRequests" | "issues";
  // Human label shown on the group's header.
  readonly label: string;
  // Codicon shown on the header and on each row.
  readonly icon: string;
  // Issue or pull request options listed under the header.
  readonly options: readonly PaletteOption[];
}

/**
 * Returns the glyph for a slash-command source.
 *
 * @param source the host-provided command source
 * @returns the matching codicon name
 */
export function slashCommandIcon(source: SlashCommandSource): string {
  switch (source) {
    case "skill":
      return "zap";
    case "extension":
      return "extensions";
    case "mcp_prompt":
      return "plug";
    case "file":
      return "file-code";
    case "custom":
      return "symbol-method";
    case "builtin":
    default:
      return "terminal";
  }
}

const SLASH_GROUPS: readonly {
  readonly source: SlashCommandSource;
  readonly label: () => string;
}[] = [
  { source: "builtin", label: () => l10n.t("Oh My Pi commands") },
  { source: "custom", label: () => l10n.t("Custom commands") },
  { source: "file", label: () => l10n.t("Project commands") },
  { source: "mcp_prompt", label: () => l10n.t("MCP prompts") },
  { source: "skill", label: () => l10n.t("Skills") },
  { source: "extension", label: () => l10n.t("Extensions") },
];

// The placeholder omp sends for a command that declares no argument shape of its own.
const GENERIC_HINT = "arguments";

/**
 * Finds a command by its name or one of its aliases.
 *
 * @param commands the host-provided commands
 * @param name the name typed after `/`
 * @returns the command, or undefined when omp offers none by that name
 */
export function findCommand(
  commands: readonly RpcAvailableSlashCommand[],
  name: string,
): RpcAvailableSlashCommand | undefined {
  return commands.find((command) => command.name === name || command.aliases?.includes(name));
}

/**
 * Returns the argument shape a command advertises, such as `[focus instructions]`.
 *
 * @param command the host-provided command
 * @returns the hint, or undefined when the command declares none
 */
export function argumentHint(command: RpcAvailableSlashCommand): string | undefined {
  const hint = command.input?.hint;

  return hint === GENERIC_HINT ? undefined : hint;
}

/**
 * Lists the subcommands of a command whose names start with the typed argument.
 *
 * @param commands the host-provided commands
 * @param name the command that starts the draft
 * @param query the argument typed so far
 * @returns one option per matching subcommand, in the order omp lists them
 */
export function subcommandOptions(
  commands: readonly RpcAvailableSlashCommand[],
  name: string,
  query: string,
): readonly PaletteOption[] {
  const prefix = query.toLowerCase();

  return (findCommand(commands, name)?.subcommands ?? [])
    .filter((subcommand) => subcommand.name.toLowerCase().startsWith(prefix))
    .map((subcommand) => ({
      value: subcommand.name,
      icon: "symbol-parameter",
      primary: subcommand.name,
      hint: subcommand.usage,
      secondary: subcommand.description,
    }));
}

/**
 * Groups slash-command options in their established source order.
 *
 * @param commands the host-provided matching commands
 * @returns groups containing commands for each represented source
 */
export function groupSlashCommands(
  commands: readonly RpcAvailableSlashCommand[],
): readonly SlashPaletteGroup[] {
  const bySource = new Map<SlashCommandSource, PaletteOption[]>();

  // Each row shows the command name, its argument hint, its description and its source glyph.
  for (const command of commands) {
    const bucket = bySource.get(command.source);
    const option = {
      value: command.name,
      icon: slashCommandIcon(command.source),
      primary: command.name,
      hint: argumentHint(command),
      secondary: command.description,
    };
    if (bucket) {
      bucket.push(option);
    } else {
      bySource.set(command.source, [option]);
    }
  }

  // The fixed SLASH_GROUPS order decides display order: commands, then skills,
  // then extensions. Unrepresented sources are omitted rather than appended.
  return SLASH_GROUPS.flatMap(({ source, label }) => {
    const options = bySource.get(source);

    return options ? [{ source, label: label(), options }] : [];
  });
}

/**
 * Groups matching model options by provider while retaining search order.
 *
 * @param models the model catalog
 * @param query the typed model search query
 * @returns matching models grouped by provider
 */
export function groupModelOptions(
  models: readonly ModelSummary[],
  query: string,
): readonly ModelPaletteGroup[] {
  // The shared grouping owns search and provider order; map rows locally.
  return groupModelsByProvider(models, query).map((group) => ({
    provider: group.provider,
    options: group.models.map((model) => ({
      value: model.id,
      icon: "chip",
      primary: model.name,
      model,
    })),
  }));
}

/**
 * Converts matching mention paths into palette options with file icons.
 *
 * @param paths the matching working-folder-relative or absolute paths
 * @param workspaceFolders open workspace roots used for short labels
 * @returns mention completion rows whose value is the exact file path
 */
export function mentionPaletteOptions(
  paths: readonly string[],
  workspaceFolders?: readonly string[],
): readonly PaletteOption[] {
  return paths.map((path) => {
    // The value stays exact so the agent opens the intended file; only the
    // label is shortened.
    const label = displayPath(path, workspaceFolders);
    const slash = label.lastIndexOf("/");
    const imgSrc = fileIconUrl(window.__OMP_SETTINGS__?.fileIconsBaseUri ?? "", path);

    return slash >= 0
      ? {
          value: path,
          imgSrc,
          icon: "file",
          primary: label.slice(slash + 1),
          secondary: label.slice(0, slash + 1),
        }
      : { value: path, imgSrc, icon: "file", primary: label };
  });
}

/**
 * Groups the pull requests and issues whose number or title matches the query, pull requests
 * first. An entry whose number equals the query is the first row, and its group comes first.
 *
 * @param catalog the loaded issue catalog
 * @param query the text typed after `#`
 * @returns non-empty groups whose rows insert omp's `pr://` or `issue://` reference
 */
export function groupIssueOptions(
  catalog: IssueCatalog,
  query: string,
): readonly IssuePaletteGroup[] {
  const needle = query.toLowerCase();
  const matches = catalog.issues.filter(
    (issue) =>
      String(issue.number).startsWith(needle) || issue.title.toLowerCase().includes(needle),
  );

  // Move the exact number match to the top, so Enter after a typed number picks that entry.
  const exact = matches.find((issue) => String(issue.number) === needle);
  const ranked = exact ? [exact, ...matches.filter((issue) => issue !== exact)] : matches;
  const kinds = [
    {
      id: "pullRequests" as const,
      label: l10n.t("Pull requests"),
      icon: "git-pull-request",
      isPullRequest: true,
    },
    { id: "issues" as const, label: l10n.t("Issues"), icon: "issues", isPullRequest: false },
  ];
  if (exact && !exact.isPullRequest) {
    kinds.reverse();
  }

  // Split the matches by kind, keeping the newest-first order inside each group.
  return kinds.flatMap(({ id, label, icon, isPullRequest }) => {
    const options = ranked
      .filter((issue) => issue.isPullRequest === isPullRequest)
      .map((issue) => ({
        // omp reads these addresses itself, and they say which of the two they are.
        value: `${isPullRequest ? "pr" : "issue"}://${catalog.repo}/${issue.number}`,
        // Drafts keep the default dimmed icon, like GitHub's grey draft badge.
        icon: issue.isDraft ? "git-pull-request-draft" : icon,
        isOpen: !issue.isDraft,
        primary: issue.title,
        secondary: `#${issue.number}`,
      }));

    return options.length > 0 ? [{ id, label, icon, options }] : [];
  });
}

/**
 * Builds the draft text that replaces a trigger when one of its options is picked.
 *
 * @param kind the active trigger kind
 * @param value the picked option's value
 * @returns a mention, issue reference or subcommand followed by a space, or a slash command
 */
export function paletteReplacement(
  kind: Exclude<ComposerTrigger, undefined>["kind"],
  value: string,
): string {
  switch (kind) {
    case "mention":
      return `${formatMention(value)} `;
    case "issue":
    case "argument":
      return `${value} `;
    default:
      return `/${value}`;
  }
}
