// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { splitBtwInject } from "@oh-my-pi/pi-coding-agent/session/btw-inject";

/**
 * Splits a finished answer at the steering prompt omp would send for it, using omp's own parser.
 * An empty block, such as `<inject/>`, passes on the user's own question word for word.
 *
 * @param answer the answer text as omp sent it
 * @param question the question that answer replies to
 * @returns the text around the block and the trimmed prompt, or undefined without a closed block
 */
export function splitInject(
  answer: string,
  question: string,
): { before: string; prompt: string; after: string } | undefined {
  // Only a closed block is a prompt that can be sent.
  const parts = splitBtwInject(answer);
  if (!parts?.closed) {
    return undefined;
  }

  // An empty block stands for the question itself.
  const prompt = (parts.verbatim ? question : parts.inject).trim();

  return prompt ? { before: parts.before, prompt, after: parts.after } : undefined;
}

/**
 * Tells whether omp would run a drafted prompt as a command instead of sending it as text: a
 * leading slash runs a slash command, and a `/skill:` token anywhere loads a skill. RPC has no
 * literal send, so such a prompt is shown but never sent.
 *
 * @param prompt the trimmed steering prompt
 * @returns true when omp would interpret the prompt
 */
export function isCommandPrompt(prompt: string): boolean {
  return prompt.startsWith("/") || prompt.includes("/skill:");
}
