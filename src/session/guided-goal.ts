// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// How omp's interview instructions begin, and the block that holds the user's own words.
const INTERVIEW_START = "`/guided-goal`:";
const ROUGH_GOAL = /<rough-goal>\s*([\s\S]*?)\s*<\/rough-goal>/;

/**
 * Tells whether omp started a `/guided-goal` interview with a message.
 *
 * @param text the text of a user message as omp sent it
 * @returns true for omp's interview instructions
 */
export function isGuidedGoalInterview(text: string): boolean {
  return text.startsWith(INTERVIEW_START);
}

/**
 * Gives back the command behind a `/guided-goal` interview. Over RPC omp saves its interview
 * instructions as the user's message, which the user never wrote. When omp words them
 * differently, the text stays as it is.
 *
 * @param text the text of a user message
 * @returns the command as the user typed it, or the text itself for any other message
 */
export function guidedGoalCommand(text: string): string {
  if (!isGuidedGoalInterview(text)) {
    return text;
  }
  const idea = ROUGH_GOAL.exec(text)?.[1];

  return idea ? `/guided-goal ${idea}` : "/guided-goal";
}
