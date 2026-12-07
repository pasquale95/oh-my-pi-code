// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * omp's built-in agent profiles and how they are shown. A profile the user
 * defined in omp is not listed and shows by its capitalized name.
 */
const PROFILES: Readonly<Record<string, string>> = {
  task: "Task",
  sonic: "Sonic",
  scout: "Scout",
  reviewer: "Reviewer",
  "security-reviewer": "Security reviewer",
  seance: "Seance",
};

/**
 * Finds the display name of an agent profile.
 *
 * @param agent the profile name omp reported
 * @returns the name to show, capitalized
 */
export function profileName(agent: string): string {
  return Object.hasOwn(PROFILES, agent)
    ? PROFILES[agent]!
    : agent.charAt(0).toUpperCase() + agent.slice(1);
}
