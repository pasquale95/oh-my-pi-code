// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { skillNameFromArgs } from "./tool-presentation";

// The codicon of each tool omp ships, keyed by the tool's invoked name. A tool that also has a
// button in the dock shares its icon.
const TOOL_ICONS: ReadonlyMap<string, string> = new Map([
  ["read", "file-text"],
  ["write", "new-file"],
  ["edit", "edit"],
  ["apply_patch", "edit"],
  ["ast_edit", "replace-all"],
  ["bash", "terminal"],
  ["eval", "json"],
  ["grep", "search"],
  ["search", "search"],
  ["ast_grep", "search"],
  ["find", "search-sparkle"],
  ["glob", "folder-opened"],
  ["lsp", "code"],
  ["debug", "bug"],
  ["web_search", "globe"],
  ["github", "github"],
  ["gitlab", "git-merge"],
  ["ask", "question"],
  ["todo", "checklist"],
  ["task", "organization"],
  ["wait", "clockface"],
  ["checkpoint", "flag"],
  ["rewind", "history"],
  ["context_notes", "notebook"],
  ["new_context", "new-session"],
  ["security_scan", "shield"],
  ["memory_edit", "notebook"],
  ["retain", "bookmark"],
  ["recall", "library"],
  ["reflect", "lightbulb"],
  ["learn", "mortar-board"],
  ["manage_skill", "zap"],
  ["goal", "target"],
  ["yield", "sign-out"],
  ["think", "thinking"],
  ["video_read", "device-camera-video"],
]);

/**
 * Picks the icon that stands for a tool call.
 *
 * @param name the invoked tool name
 * @param args the call's arguments, which tell a skill read from a file read
 * @returns the tool's codicon, with shared ones for MCP tools and for tools of other extensions
 */
export function toolIcon(name: string, args: unknown): string {
  if (name === "read" && skillNameFromArgs(args) !== undefined) {
    return "zap";
  }

  return TOOL_ICONS.get(name) ?? (name.startsWith("mcp__") ? "mcp" : "plug");
}
