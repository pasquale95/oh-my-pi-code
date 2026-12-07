// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Names a subagent the way the CLI registered it: the last segment of its registry id, since
 * nested workers carry their parents' names as dotted prefixes. This is the name the CLI chose,
 * so it already includes any suffix that keeps a repeated requested name unique in the session.
 *
 * @param id the subagent's registry id
 * @returns the subagent's display name
 */
export function subagentName(id: string): string {
  return id.slice(id.lastIndexOf(".") + 1);
}
