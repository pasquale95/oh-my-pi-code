// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { AskRecap } from "./AskRecap";

const html =
  '<form><label>DB <input name="db"></label><label>Key <input type="password" name="key"></label></form>';
const answers = [
  { name: "db", question: "DB", answer: "SQLite" },
  { name: "key", question: "Key", answer: "hunter2" },
];

describe("ask recap", () => {
  test.each([
    ["object", { html }],
    ["bare HTML", html],
  ])("shows each question and answer, masking passwords (%s arguments)", (_, args) => {
    render(<AskRecap args={args} result={{ details: { answers } }} />);
    expect(screen.getByText("Answered")).toBeTruthy();
    expect(screen.getByText("SQLite")).toBeTruthy();
    expect(screen.getByText("•••••••")).toBeTruthy();
    expect(screen.queryByText("hunter2")).toBeNull();
  });

  test("marks a timed-out submission and shows notes", () => {
    const notes = [
      { name: "db", question: "DB", option: "SQLite", value: "s", text: "fast\nlocal" },
    ];
    render(<AskRecap args={{ html }} result={{ details: { answers, notes, timedOut: true } }} />);
    expect(screen.getByText("Timed out")).toBeTruthy();
    expect(screen.queryByText("Answered")).toBeNull();
    expect(screen.getByText("Auto-selected after timeout — not a user choice")).toBeTruthy();
    expect(screen.getByText("✎ SQLite: fast local")).toBeTruthy();
  });

  test("flags a note on an option the user left unchosen", () => {
    // Arrange a note on an option the user did not pick.
    const notes = [
      { name: "db", question: "DB", option: "Postgres", text: "too heavy", unchosen: true },
    ];

    // Act by rendering the recap.
    render(<AskRecap args={{ html }} result={{ details: { answers, notes } }} />);

    // Assert the note says it is not the chosen answer.
    expect(screen.getByText("✎ Postgres: too heavy (not chosen)")).toBeTruthy();
  });

  test.each([
    ["an empty answer list", { details: { answers: [] }, content: [{ text: "Nope" }] }],
    ["malformed details", { details: { results: [] }, content: [{ text: "Nope" }] }],
    ["an error result", { details: { answers }, isError: true, content: [{ text: "Nope" }] }],
  ])("%s never claims success and shows the result text", (_, result) => {
    render(<AskRecap args={{ html }} result={result} />);
    expect(screen.queryByText("Answered")).toBeNull();
    expect(screen.getByText("Not answered")).toBeTruthy();
    expect(screen.getByText("Nope")).toBeTruthy();
  });

  test("a timeout without recorded answers is not described as auto-selected", () => {
    const text =
      "The ask timed out before the user answered its required fields; no answer was given.";
    render(
      <AskRecap
        args={{ html }}
        result={{ details: { answers: [], timedOut: true }, content: [{ text }] }}
      />,
    );
    expect(screen.getByText("Not answered")).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("Auto-selected after timeout — not a user choice")).toBeNull();
  });
});
