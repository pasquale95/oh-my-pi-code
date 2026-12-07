// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Flattens message content to plain text, keeping only text parts.
 *
 * @param content the message content, as a string or typed parts
 * @returns the concatenated text of all text parts
 */
export function contentToText(content: string | { type: string; text?: string }[]): string {
  if (typeof content === "string") {
    return content;
  }

  return content
    .map((part) => (part.type === "text" && "text" in part ? (part.text ?? "") : ""))
    .join("");
}
