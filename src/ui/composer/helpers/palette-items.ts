// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { RpcAvailableSlashCommand, RpcSessionState } from "../../../protocol/omp";
import type { IssueCatalog, ModelSummary } from "../../../protocol/webview-messages";
import { searchByFields } from "../../helpers/field-search";
import { fileIconUrl } from "../../helpers/file-icon";
import type { ComposerTrigger } from "./detect-trigger";
import { displayPath } from "./display-path";
import { groupModelsByProvider } from "./group-models";
import { formatMention } from "./highlight-mentions";
import { providerIconOf } from "./vendor";

/** The family of a slash command, each with a color of its own. */
export type CommandKind = "command" | "custom" | "project" | "mcp" | "skill" | "extension";

/** What an icon stands for, which gives it the color it has in the message box. */
type ReferenceKind = CommandKind | "pr" | "issue";

/** A selectable row in the completion palette. */
export interface PaletteOption {
  // Value inserted into the draft when the option is picked.
  readonly value: string;
  // File icon image shown instead of a glyph, when the row is a file.
  readonly imgSrc?: string;
  // Codicon name shown when no image or vendor mark applies.
  readonly icon: string;
  // What a slash command's icon stands for, which gives it the color it has in the message box.
  readonly kind?: ReferenceKind;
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
  // The saved model preset this row switches to, when it is one.
  readonly preset?: string;
  // Whether the row is the one in use, shown with a check.
  readonly isActive?: boolean;
}

/** Stands for the saved model presets among the provider ids; no provider id has a slash. */
export const MODEL_PRESETS_ID = "/modelpreset";

/** Codicon of the saved model presets. */
export const MODEL_PRESETS_ICON = "layers";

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

/** A category of palette rows the user can filter by. */
export interface PaletteCategory {
  // The command source, model provider or issue kind whose rows belong to the category.
  readonly id: string;
  // Human label, the same as on the group's header.
  readonly label: string;
  // Codicon of the category; model providers have a brand mark instead.
  readonly icon?: string;
  // What the icon stands for, when it has the color of that kind.
  readonly kind?: ReferenceKind;
}

/** A group of model completion options: the models of one provider, or the saved presets. */
export interface ModelPaletteGroup {
  // Provider whose models fill this group, or the id of the presets.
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
  // What the header's icon stands for.
  readonly kind: ReferenceKind;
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
      return "mcp";
    // Project commands are markdown files, custom ones are code.
    case "file":
      return "markdown";
    case "custom":
      return "code";
    case "builtin":
    default:
      return "terminal";
  }
}

/**
 * Returns the family of a slash-command source, which decides its color.
 *
 * @param source the host-provided command source
 * @returns the reference kind of the command
 */
export function slashCommandKind(source: SlashCommandSource): CommandKind {
  switch (source) {
    case "builtin":
      return "command";
    // `file` already stands for a workspace file in the message box.
    case "file":
      return "project";
    case "mcp_prompt":
      return "mcp";
    default:
      return source;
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

const ISSUE_GROUPS: readonly {
  readonly id: IssuePaletteGroup["id"];
  readonly label: () => string;
  readonly icon: string;
  readonly kind: "pr" | "issue";
}[] = [
  {
    id: "pullRequests",
    label: () => l10n.t("Pull requests"),
    icon: "git-pull-request",
    kind: "pr",
  },
  { id: "issues", label: () => l10n.t("Issues"), icon: "issues", kind: "issue" },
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
 * Lists the sources of the given commands, in the order their groups show.
 *
 * @param commands the host-provided commands
 * @returns one category per represented source
 */
export function slashCategories(
  commands: readonly RpcAvailableSlashCommand[],
): readonly PaletteCategory[] {
  return SLASH_GROUPS.filter(({ source }) =>
    commands.some((command) => command.source === source),
  ).map(({ source, label }) => ({
    id: source,
    label: label(),
    icon: slashCommandIcon(source),
    kind: slashCommandKind(source),
  }));
}

/**
 * Lists whether the catalog holds pull requests, issues or both, pull requests first.
 *
 * @param catalog the loaded issue catalog
 * @returns one category per represented kind
 */
export function issueCategories(catalog: IssueCatalog): readonly PaletteCategory[] {
  return ISSUE_GROUPS.filter(({ kind }) =>
    catalog.issues.some((issue) => issue.isPullRequest === (kind === "pr")),
  ).map(({ id, label, icon, kind }) => ({ id, label: label(), icon, kind }));
}

/**
 * Lists the saved presets, when there are any, and then the providers of the given models, in
 * catalog order, with the names both model lists show.
 *
 * @param models the model catalog
 * @param hasPresets whether omp has saved model presets
 * @returns one category for the presets and one per provider
 */
export function modelCategories(
  models: readonly ModelSummary[],
  hasPresets: boolean,
): readonly PaletteCategory[] {
  const presets = hasPresets
    ? [{ id: MODEL_PRESETS_ID, label: l10n.t("Model presets"), icon: MODEL_PRESETS_ICON }]
    : [];
  const providers = [...new Set(models.map((model) => model.provider))];
  const names = providers.map((provider) => providerIconOf(provider)?.name ?? provider);

  // Providers that share a name, such as `openai` and `openai-codex`, show their ids instead.
  const categories = providers.map((id, index) => {
    const name = names[index]!;

    return { id, label: names.indexOf(name) === names.lastIndexOf(name) ? name : id };
  });

  return [...presets, ...categories];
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
      kind: slashCommandKind(command.source),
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
 * Groups matching model options by provider while retaining search order, after the matching
 * saved presets.
 *
 * @param models the model catalog
 * @param presets the saved model presets and the active one
 * @param query the typed model search query
 * @returns the matching presets, when there are any, then the matching models grouped by provider
 */
export function groupModelOptions(
  models: readonly ModelSummary[],
  presets: RpcSessionState["modelPresets"],
  query: string,
): readonly ModelPaletteGroup[] {
  const presetOptions = searchByFields(presets.names, query, (name) => [name]).map((name) => ({
    value: name,
    icon: MODEL_PRESETS_ICON,
    primary: name,
    preset: name,
    isActive: name === presets.active,
  }));

  // The shared grouping owns search and provider order; map rows locally.
  const modelGroups = groupModelsByProvider(models, query).map((group) => ({
    provider: group.provider,
    options: group.models.map((model) => ({
      value: model.id,
      icon: "chip",
      primary: model.name,
      model,
    })),
  }));

  return presetOptions.length > 0
    ? [{ provider: MODEL_PRESETS_ID, options: presetOptions }, ...modelGroups]
    : modelGroups;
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
  const kinds = exact && !exact.isPullRequest ? [...ISSUE_GROUPS].reverse() : ISSUE_GROUPS;

  // Split the matches by kind, keeping the newest-first order inside each group.
  return kinds.flatMap(({ id, label, icon, kind }) => {
    const options = ranked
      .filter((issue) => issue.isPullRequest === (kind === "pr"))
      .map((issue) => ({
        // omp reads these addresses itself, and they say which of the two they are.
        value: `${kind}://${catalog.repo}/${issue.number}`,
        // Drafts keep the default dimmed icon, like GitHub's grey draft badge.
        icon: issue.isDraft ? "git-pull-request-draft" : icon,
        isOpen: !issue.isDraft,
        primary: issue.title,
        secondary: `#${issue.number}`,
      }));

    return options.length > 0 ? [{ id, label: label(), icon, kind, options }] : [];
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
