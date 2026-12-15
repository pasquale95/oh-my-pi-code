// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

const INJECT_OPEN = "<inject>";
const INJECT_CLOSE = "</inject>";

/**
 * Splits an answer at the steering prompt omp would send for it: the last opener that has a close
 * after it, paired with the first close after it, so a tag mentioned in prose cannot capture it.
 *
 * shortcut: mirrors omp's `splitBtwInject`, whose module pulls native and Bun-only code into the
 * bundles; import it once omp ships it in a self-contained module.
 *
 * @param answer the answer text as omp sent it
 * @returns the text around the block and the trimmed prompt, or undefined without a closed, non-blank block
 */
export function splitInject(
  answer: string,
): { before: string; prompt: string; after: string } | undefined {
  // Find the last closer, then the last opener before it.
  const lastClose = answer.lastIndexOf(INJECT_CLOSE);
  const open =
    lastClose === -1 ? -1 : answer.lastIndexOf(INJECT_OPEN, lastClose - INJECT_OPEN.length);
  if (open === -1) {
    return undefined;
  }

  // Pair the opener with the first closer after it; a blank block has nothing to send.
  const close = answer.indexOf(INJECT_CLOSE, open + INJECT_OPEN.length);
  const prompt = answer.slice(open + INJECT_OPEN.length, close).trim();
  if (!prompt) {
    return undefined;
  }

  return {
    before: answer.slice(0, open),
    prompt,
    after: answer.slice(close + INJECT_CLOSE.length),
  };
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
