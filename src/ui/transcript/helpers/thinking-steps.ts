// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Lines that continue the paragraph before a blank line: lists, quotes, tables and indented text.
const CONTINUATION = /^(?:\s|[-*+]\s|\d+[.)]\s|[|>])/;
// A paragraph that is only one bold phrase or a heading, which titles what follows.
const TITLE = /^(?:\*\*(?:(?!\*\*)[^\n])+\*\*|#{1,6}\s[^\n]+)$/;

/**
 * Splits reasoning into the steps drawn along its line: one per title with its body, or one per
 * paragraph when the model writes no titles. Code blocks and lists stay with the text before them.
 *
 * @param text the reasoning Markdown
 * @returns the steps in order, at least one
 */
export function thinkingSteps(text: string): string[] {
  // Split at blank lines, but never inside a fenced code block.
  const paragraphs: string[] = [];
  let lines: string[] = [];
  let fence: string | undefined;
  for (const line of text.trim().split(/\r?\n/)) {
    const marker = /^\s*(```|~~~)/.exec(line)?.[1];
    if (marker && (fence === undefined || fence === marker)) {
      fence = fence === undefined ? marker : undefined;
    }
    if (line.trim() || fence !== undefined) {
      lines.push(line);
    } else if (lines.length > 0) {
      paragraphs.push(lines.join("\n"));
      lines = [];
    }
  }
  paragraphs.push(lines.join("\n"));

  // Titles own everything up to the next title; without any, each paragraph is a step.
  const hasTitles = paragraphs.some((paragraph) => TITLE.test(paragraph));
  const steps: string[] = [];
  for (const paragraph of paragraphs) {
    const startsStep = hasTitles
      ? TITLE.test(paragraph)
      : !CONTINUATION.test(paragraph) && !/^(?:```|~~~)/.test(paragraph);
    if (startsStep || steps.length === 0) {
      steps.push(paragraph);
    } else {
      steps[steps.length - 1] += `\n\n${paragraph}`;
    }
  }

  return steps;
}
