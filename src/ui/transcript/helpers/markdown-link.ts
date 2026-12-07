// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { MouseEvent } from "react";

type MarkdownLink =
  | { kind: "native" }
  | { kind: "blocked" }
  | { kind: "file"; path: string; line: number | undefined };

/**
 * Classifies a Markdown destination without touching the DOM or opening a file.
 *
 * @param destination the raw Markdown href
 * @returns native navigation, a blocked destination, or a decoded file reference
 */
export function classifyMarkdownLink(destination: string): MarkdownLink {
  // Preserve native page anchors and safe web links, rejecting unsupported schemes.
  const href = destination.trim();
  if (!href || href.startsWith("#")) {
    return { kind: "native" };
  }
  if (/[\u0000-\u001f\u007f]/.test(href)) {
    return { kind: "blocked" };
  }
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(href)) {
    try {
      const url = new URL(href.startsWith("//") ? `https:${href}` : href);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return { kind: "native" };
      }
    } catch {
      // Malformed URLs must not fall through as file paths.
    }

    return { kind: "blocked" };
  }

  // Decode a file path exactly once and use the range's first safe line number.
  const hashIndex = href.indexOf("#");
  const rawPath = hashIndex < 0 ? href : href.slice(0, hashIndex);
  const fragment = hashIndex < 0 ? "" : href.slice(hashIndex + 1);
  const range = /^L?([1-9]\d*)(?:-L?[1-9]\d*)?$/.exec(fragment);
  const line = range ? Number(range[1]) : undefined;
  if (line !== undefined && !Number.isSafeInteger(line)) {
    return { kind: "blocked" };
  }
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return { kind: "blocked" };
  }
  if (!path || /[\u0000-\u001f\u007f]/.test(path)) {
    return { kind: "blocked" };
  }

  return { kind: "file", path, line };
}

/**
 * Opens Markdown file links in the editor while rejecting unsafe navigation.
 *
 * @param event the click bubbling from rendered Markdown
 * @param onOpenFile opens a workspace file reference
 */
export function handleMarkdownLink(
  event: MouseEvent<HTMLDivElement>,
  onOpenFile?: (path: string, line?: number) => void,
): void {
  // Preserve VS Code's native URL confirmation and intercept non-native destinations.
  const link = (event.target as Element).closest("a[href]");
  const destination = classifyMarkdownLink(link?.getAttribute("href") ?? "");
  if (destination.kind === "native") {
    return;
  }
  event.preventDefault();
  if (destination.kind === "file") {
    onOpenFile?.(destination.path, destination.line);
  }
}
