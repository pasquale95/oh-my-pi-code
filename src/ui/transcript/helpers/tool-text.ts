// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isRecord } from "../../../protocol/json";

/**
 * Flattens tool content to the plain text used by status labels and native views.
 *
 * @param content a string, an array of tool content parts, or a result object carrying them in `content`
 * @returns the text content, or undefined when no supported content is present
 */
export function toText(content: unknown): string | undefined {
  // Absent content stays absent rather than becoming an empty output string.
  if (content === undefined || content === null) {
    return undefined;
  }
  if (typeof content === "string") {
    return content;
  }

  // Keep text parts in order without treating images or other parts as text.
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const part of content) {
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
        texts.push(part.text);
      }
    }

    return texts.join("\n");
  }

  // Streamed partial results wrap their parts in a `{ content, details }` object.
  if (isRecord(content)) {
    return toText(content.content);
  }

  return undefined;
}
