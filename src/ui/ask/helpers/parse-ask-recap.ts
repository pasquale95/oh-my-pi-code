// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { isRecord } from "../../../protocol/json";

type FormRecapAnswer = {
  // The field's question text.
  question: string;
  // The shown answer; masked for password fields.
  answer: string;
  // Notes attached to options, as "option: text"; `unchosen` marks a remark on an option the user left out.
  notes: { text: string; unchosen: boolean }[];
};

type ParsedAskRecap = {
  // Each field's question and answer in form order; empty when the details are missing or malformed.
  answers: FormRecapAnswer[];
  // Whether the tool result itself reports an error.
  isError: boolean;
  // Result text shown when no answers were recorded.
  content: string;
  // Whether the deadline submitted the form instead of the user.
  timedOut: boolean;
};

/**
 * Finds the names of the password fields in the persisted form, parsed in an inert document.
 *
 * @param args the persisted tool arguments: `{ html }` or the bare HTML string omp also accepts
 * @returns the names of the form's password inputs
 */
function passwordNames(args: unknown): Set<string> {
  // omp asks the same form whether the arguments are an object or the HTML itself.
  const html = typeof args === "string" ? args : isRecord(args) ? args.html : undefined;
  const names = new Set<string>();
  if (typeof html !== "string") {
    return names;
  }

  // The parsed document is only read, never rendered.
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const input of doc.querySelectorAll("input[type=password][name]")) {
    names.add(input.getAttribute("name") ?? "");
  }
  return names;
}

/**
 * Reads the form answers and notes from persisted result details.
 *
 * @param args the persisted tool arguments carrying the form markup
 * @param details the persisted result details
 * @returns the answers in form order, skipping malformed entries
 */
function parseAnswers(
  args: unknown,
  details: Record<string, unknown> | undefined,
): FormRecapAnswer[] {
  if (!Array.isArray(details?.answers)) {
    return [];
  }
  const passwords = passwordNames(args);
  const notes = Array.isArray(details.notes) ? details.notes.filter(isRecord) : [];
  const answers: FormRecapAnswer[] = [];
  for (const entry of details.answers) {
    if (
      !isRecord(entry) ||
      typeof entry.question !== "string" ||
      typeof entry.answer !== "string"
    ) {
      continue;
    }

    // Password answers never appear in clear text.
    const masked =
      typeof entry.name === "string" && passwords.has(entry.name)
        ? "•".repeat(Math.min(entry.answer.length, 12))
        : entry.answer;

    // Notes belong to the answer with the same field name and question.
    answers.push({
      question: entry.question,
      answer: masked,
      notes: notes
        .filter(
          (note) =>
            note.name === entry.name &&
            note.question === entry.question &&
            typeof note.option === "string" &&
            typeof note.text === "string",
        )
        .map((note) => ({
          text: `${note.option}: ${String(note.text).replace(/\s+/g, " ").trim()}`,
          unchosen: note.unchosen === true,
        })),
    });
  }
  return answers;
}

/**
 * Parses persisted `ask` arguments and result details for a recap.
 *
 * @param args the persisted tool arguments
 * @param result the persisted tool result
 * @returns the answers, error state, fallback text and timeout flag
 */
export function parseAskRecap(args: unknown, result: unknown): ParsedAskRecap {
  const output = isRecord(result) ? result : undefined;
  const details = isRecord(output?.details) ? output.details : undefined;

  // Result text is available even when persisted answer details are malformed.
  const content =
    typeof result === "string"
      ? result
      : Array.isArray(output?.content)
        ? output.content
            .map((part: unknown) =>
              isRecord(part) && typeof part.text === "string" ? part.text : "",
            )
            .filter(Boolean)
            .join("\n")
        : "";

  return {
    answers: parseAnswers(args, details),
    isError: output?.isError === true,
    content,
    timedOut: details?.timedOut === true,
  };
}
