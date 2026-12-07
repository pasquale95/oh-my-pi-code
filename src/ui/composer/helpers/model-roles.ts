// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";

/**
 * How a model role is shown: omp's display name and a one-line explanation for
 * the chip's tooltip. Each role's colour lives in the chip's stylesheet.
 */
interface RolePresentation {
  // omp's display name for the role.
  readonly name: string;
  // What the role is for.
  readonly description: string;
  // Whether omp ships the role, whose id then differs from its display name.
  readonly builtIn: boolean;
}

/**
 * Finds how to show a model role, falling back to its id for custom roles. The
 * labels are read per call, because the bundle arrives after this module loads.
 *
 * @param role the role id omp reported
 * @returns the name and description to show
 */
export function rolePresentation(role: string): RolePresentation {
  switch (role) {
    case "default":
      return {
        name: l10n.t("Default"),
        description: l10n.t("The model omp uses for chat."),
        builtIn: true,
      };
    case "smol":
      return {
        name: l10n.t("Fast"),
        description: l10n.t("A quick, low-cost model for light work."),
        builtIn: true,
      };
    case "slow":
      return {
        name: l10n.t("Thinking"),
        description: l10n.t("A stronger model for hard reasoning."),
        builtIn: true,
      };
    case "vision":
      return {
        name: l10n.t("Vision"),
        description: l10n.t("A model that reads images."),
        builtIn: true,
      };
    case "plan":
      return {
        name: l10n.t("Architect"),
        description: l10n.t("The model that plans the work."),
        builtIn: true,
      };
    case "commit":
      return {
        name: l10n.t("Commit"),
        description: l10n.t("The model that writes commit messages."),
        builtIn: true,
      };
    case "tiny":
      return {
        name: l10n.t("Tiny"),
        description: l10n.t("The smallest model, for short tasks."),
        builtIn: true,
      };
    case "memory":
      return {
        name: l10n.t("Memory"),
        description: l10n.t("The model that keeps omp's memory."),
        builtIn: true,
      };
    case "task":
      return {
        name: l10n.t("Subtask"),
        description: l10n.t("The model omp uses for subagents."),
        builtIn: true,
      };
    case "advisor":
      return {
        name: l10n.t("Advisor"),
        description: l10n.t("The model that reviews the agent's work."),
        builtIn: true,
      };
    case "widget":
      return {
        name: l10n.t("Job widgets"),
        description: l10n.t("The model that writes background job summaries."),
        builtIn: true,
      };
    case "image":
      return {
        name: l10n.t("Image generation"),
        description: l10n.t("A model that creates images."),
        builtIn: true,
      };
    case "web":
      return {
        name: l10n.t("Web search"),
        description: l10n.t("A model that searches the web."),
        builtIn: true,
      };
    case "speech":
      return {
        name: l10n.t("Speech"),
        description: l10n.t("A model that turns text into speech."),
        builtIn: true,
      };
    case "dictation":
      return {
        name: l10n.t("Dictation"),
        description: l10n.t("A model that turns speech into text."),
        builtIn: true,
      };
    case "judge":
      return {
        name: l10n.t("Judge"),
        description: l10n.t("A model that grades results."),
        builtIn: true,
      };
    default:
      return {
        name: role,
        description: l10n.t("The model omp maps to the {0} role.", role),
        builtIn: false,
      };
  }
}
