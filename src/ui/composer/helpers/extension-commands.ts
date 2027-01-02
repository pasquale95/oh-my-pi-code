// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import type { HostStore } from "../../state/store";
import { findCommand } from "./palette-items";

/**
 * A picker the composer opens itself instead of running anything: the model palette, the session
 * tree, the side-question topics or the goal.
 */
export type LocalPicker = "modelPicker" | "branch" | "tree" | "sideQuestions" | "goal";

/** A slash command the composer runs itself instead of sending it to omp as a prompt. */
interface ExtensionCommand {
  // Command name typed after `/`.
  readonly name: string;
  // Palette description, for a command omp does not list over RPC.
  readonly description?: string;
  // Whether text after the command belongs to it; otherwise such a draft goes to omp as a prompt.
  readonly takesArgs?: boolean;
  // Whether the draft's images stay after the command runs, because the session stays the same.
  readonly keepsAttachments?: boolean;
  // Runs the command with the text typed after it, if any, or names the picker to open; a side
  // question resolves once omp accepted it.
  readonly run: (store: HostStore, args: string | undefined) => LocalPicker | Promise<void> | void;
}

/**
 * Builds the extension's own commands, with palette descriptions in the display language.
 *
 * @returns the commands the composer runs itself
 */
function extensionCommands(): readonly ExtensionCommand[] {
  return [
    // omp lists /handoff itself; it runs as a host command so its busy state shows, and any
    // text after it is the handoff's focus.
    {
      name: "handoff",
      takesArgs: true,
      run: (store, args) =>
        store.sendIntent({
          kind: "runHostCommand",
          command: "handoff",
          ...(args ? { focus: args } : {}),
        }),
    },
    // omp offers /resume only in its terminal, where it opens a session selector.
    {
      name: "resume",
      description: l10n.t("Resume a different session"),
      run: (store) => store.openSessionPicker(),
    },
    // omp offers /delete only in its terminal; the host confirms, starts a new session and
    // deletes the old one.
    {
      name: "delete",
      description: l10n.t("Delete the current session and start a new one"),
      run: (store) => store.sendIntent({ kind: "runHostCommand", command: "deleteSession" }),
    },
    // omp offers /fork only in its terminal; the host copies the session and switches to the copy.
    {
      name: "fork",
      description: l10n.t("Copy this session into a new one"),
      run: (store) => store.sendIntent({ kind: "runHostCommand", command: "forkSession" }),
    },
    // omp offers /branch only in its terminal, where it opens a rewind selector.
    {
      name: "branch",
      description: l10n.t("Rewind to an earlier message of this branch"),
      run: () => "branch",
    },
    // omp offers /tree only in its terminal, where it opens the session tree.
    {
      name: "tree",
      description: l10n.t("Move between the branches of this session"),
      run: () => "tree",
    },
    // omp offers /new only in its terminal; the host starts a fresh session.
    {
      name: "new",
      description: l10n.t("Start a new session"),
      run: (store) => store.sendIntent({ kind: "runHostCommand", command: "newSession" }),
    },
    // omp offers /clear only in its terminal; the host clears the context and keeps the session.
    {
      name: "clear",
      description: l10n.t("Clear the conversation and keep the session"),
      keepsAttachments: true,
      run: (store) => store.sendIntent({ kind: "runHostCommand", command: "clearContext" }),
    },
    // omp offers /restart only in its terminal; the host restarts omp and reopens this session.
    {
      name: "restart",
      description: l10n.t("Restart omp and reopen this session"),
      keepsAttachments: true,
      run: (store) => store.sendIntent({ kind: "runHostCommand", command: "restartCli" }),
    },
    // omp offers /pause only in its terminal, where a full screen holds the pause; here a second
    // /pause or the paused banner resumes.
    {
      name: "pause",
      description: l10n.t("Pause all agents, or resume them"),
      keepsAttachments: true,
      run: (store) =>
        store.sendIntent({
          kind: "setPaused",
          paused: store.getSnapshot()?.sessionState?.paused !== true,
        }),
    },
    // omp offers /hotkeys only in its terminal; the host shows the extension's own shortcuts.
    {
      name: "hotkeys",
      description: l10n.t("Show the extension's keyboard shortcuts"),
      keepsAttachments: true,
      run: (store) => store.sendIntent({ kind: "runHostCommand", command: "showHotkeys" }),
    },
    // omp's /switch without arguments only prints the current model over RPC; its selector exists
    // only in the terminal, so the composer opens its own model palette.
    {
      name: "switch",
      run: () => "modelPicker",
    },
    // omp's /goal without arguments only prints the goal over RPC; its menu exists only in the
    // terminal, so the dock opens its own. With arguments the command goes to omp.
    {
      name: "goal",
      run: () => "goal",
    },
    // omp offers /btw only in its terminal; the composer asks the side question, or lists the
    // topics when nothing follows the command.
    {
      name: "btw",
      description: l10n.t("Ask a side question without interrupting the agent"),
      takesArgs: true,
      run: (store, args): LocalPicker | Promise<void> =>
        args ? store.requestBtw(args) : "sideQuestions",
    },
  ];
}

/**
 * Adds the palette entries of the extension's commands that omp does not list itself.
 *
 * @param available the commands omp lists over RPC
 * @returns omp's commands followed by the missing extension commands
 */
export function withExtensionCommands(
  available: readonly RpcAvailableSlashCommand[],
): readonly RpcAvailableSlashCommand[] {
  // A command omp starts listing keeps omp's own entry, so it is never shown twice.
  const missing = extensionCommands().filter(
    ({ name, description }) => description !== undefined && !findCommand(available, name),
  );

  return [
    ...available,
    ...missing.map(({ name, description }) => ({ name, description, source: "builtin" as const })),
  ];
}

/**
 * Runs the extension command a draft starts with, unless the user's own command shares its name.
 *
 * @param store the store the command acts through
 * @param text the trimmed draft
 * @param available the commands live in the palette, including the user's own
 * @returns the local picker to open, a promise settling once omp accepted a started side question,
 *   "keepAttachments" when handled and the draft's images stay, true when handled, or false when
 *   the draft goes to omp
 */
export function runExtensionCommand(
  store: HostStore,
  text: string,
  available: readonly RpcAvailableSlashCommand[],
): boolean | LocalPicker | "keepAttachments" | Promise<void> {
  // Split the draft into the command name and the text after it.
  const match = /^\/(\S+)(?:\s+([\s\S]+))?$/.exec(text);
  const command = match ? extensionCommands().find(({ name }) => name === match[1]) : undefined;
  if (!command || (match?.[2] !== undefined && !command.takesArgs)) {
    return false;
  }

  // A user's own plugin, custom or file command with this name wins, so the draft goes to omp.
  const listed = findCommand(available, command.name);
  if (listed && listed.source !== "builtin") {
    return false;
  }

  // Run the command; a picker or a side question wins, then the command says whether the images stay.
  const picker = command.run(store, match?.[2]);
  if (picker) {
    return picker;
  }
  return command.keepsAttachments ? "keepAttachments" : true;
}
