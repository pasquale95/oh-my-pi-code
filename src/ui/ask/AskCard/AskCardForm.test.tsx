// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { recordingStore } from "../../../../test/fixtures/webview";
import type { PendingForm } from "../../../protocol/host-state";
import { AskCard } from "./AskCard";

const choice = (checked: boolean, text: string, disabled = false) => ({
  value: text,
  label: [{ text }],
  checked,
  disabled,
});

const form: PendingForm = {
  requestId: "form-1",
  fields: [
    {
      question: "Which database?",
      context: [
        {
          kind: "text",
          spans: [{ text: "Pick " }, { text: "one", style: "strong" }],
          heading: false,
        },
        { kind: "list", items: [[{ text: "fast" }]], ordered: false },
        {
          kind: "table",
          rows: [[[{ text: "Name" }]], [[{ text: "SQLite" }]]],
          headerRows: 1,
        },
        { kind: "pre", text: "select 1" },
        { kind: "image", src: "data:image/png;base64,AAAA", alt: "diagram" },
      ],
      field: {
        kind: "choice",
        name: "db",
        multi: false,
        select: false,
        other: true,
        label: [],
        required: true,
        options: [choice(true, "SQLite"), choice(false, "Postgres"), choice(false, "Oracle", true)],
      },
    },
    {
      question: "Project name?",
      context: [],
      field: {
        kind: "text",
        name: "name",
        type: "email",
        multiline: false,
        label: [],
        value: "me@example.com",
        placeholder: "you@host",
        required: true,
        maxLength: 40,
        rows: 1,
      },
    },
    {
      question: "Notes?",
      context: [],
      field: {
        kind: "text",
        name: "notes",
        type: "textarea",
        multiline: true,
        label: [],
        value: "",
        placeholder: "",
        required: false,
        rows: 4,
      },
    },
  ],
};

/**
 * Creates a store whose snapshot already carries the pending form.
 *
 * @param pendingAsk the form delivered in the initial snapshot
 * @returns the subscribed store and captured outward intents
 */
function createStore(pendingAsk: PendingForm) {
  return recordingStore({ pendingAsk });
}

describe("form question card", () => {
  test("renders context, preselects defaults with a badge and disables options", () => {
    // Render the first field of a form.
    const store = createStore(form);
    render(<AskCard store={store} />);
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getByText("Which database?")).toBeTruthy();
    expect(screen.getAllByText("Select one answer.")).toHaveLength(1);
    // Context blocks are drawn above the question.
    expect(screen.getByText("one").tagName).toBe("STRONG");
    expect(screen.getByText("fast")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
    expect(screen.getByText("select 1").tagName).toBe("PRE");
    expect(screen.getByRole("img", { name: "diagram" }).getAttribute("src")).toBe(
      "data:image/png;base64,AAAA",
    );
    // The checked default starts selected and is badged.
    expect(screen.getByRole("radio", { name: /SQLite/ })).toHaveProperty("checked", true);
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Oracle" })).toHaveProperty("disabled", true);

    // A required field can still go back to no answer, and the form sends no pick.
    fireEvent.click(screen.getByRole("button", { name: "Clear answer" }));
    expect(screen.getByRole("radio", { name: /SQLite/ })).toHaveProperty("checked", false);
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents[0]).toMatchObject({
      answers: [{ kind: "choice", checked: [] }, expect.anything(), expect.anything()],
    });
  });

  test("hides Other when the field does not offer it", () => {
    // Render a field without Other.
    const noOther: PendingForm = {
      ...form,
      fields: [
        {
          ...form.fields[0]!,
          field: { ...(form.fields[0]!.field as never as object), other: false } as never,
        },
      ],
    };
    render(<AskCard store={createStore(noOther)} />);
    expect(screen.queryByRole("radio", { name: "Other" })).toBeNull();
  });

  test("a mouse click on a single-choice option advances to the next tab", async () => {
    // Click an option, as a pointer reports a click count.
    // The next tab is the first one still unanswered, so empty the required text field.
    const empty: PendingForm = {
      ...form,
      fields: form.fields.map((entry, index) =>
        index === 1 && entry.field.kind === "text"
          ? { ...entry, field: { ...entry.field, value: "" } }
          : entry,
      ),
    };
    render(<AskCard store={createStore(empty)} />);
    fireEvent.click(screen.getByRole("radio", { name: "Postgres" }), { detail: 1 });
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    // The text field tab is now shown.
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByText("Project name?")).toBeTruthy();
  });

  test("renders a text field with its hints and default, without limits that stop typing", () => {
    // Open the text field tab.
    render(<AskCard store={createStore(form)} />);
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const input = screen.getByRole("textbox", { name: "Project name?" }) as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input.type).toBe("email");
    expect(input.placeholder).toBe("you@host");
    // The CLI accepts longer answers, so the length limit never cuts typing or pasting.
    expect(input.hasAttribute("maxlength")).toBe(false);
    expect(input.value).toBe("me@example.com");
    // A multiline field is a textarea with its rows.
    fireEvent.click(screen.getByRole("tab", { name: "Question 3" }));
    const notes = screen.getByRole("textbox", { name: "Notes?" }) as HTMLTextAreaElement;
    expect(notes.tagName).toBe("TEXTAREA");
    expect(notes.getAttribute("rows")).toBe("4");
  });

  test.each(["number", "range"])("a %s field is a text box that takes any text", (type) => {
    // The CLI accepts any text for a number field, so the box must not refuse letters.
    const name = form.fields[1]!;
    const numeric: PendingForm = {
      ...form,
      fields: [{ ...name, field: { ...(name.field as object), type, value: "" } as never }],
    };
    const store = createStore(numeric);
    render(<AskCard store={store} />);
    const input = screen.getByRole("textbox", { name: "Project name?" }) as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("decimal");
    fireEvent.change(input, { target: { value: "about 8080" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents[0]).toMatchObject({
      answers: [{ kind: "text", text: "about 8080" }],
    });
  });

  test("an emptied required text field still submits", () => {
    // Every other field is answered or optional, so only this field is unanswered.
    const store = createStore(form);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Project name?" }), {
      target: { value: "" },
    });

    // The CLI treats required as a hint, so the empty answer is sent as it is.
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toHaveLength(1);
    expect(store.sentIntents[0]).toMatchObject({
      kind: "answerForm",
      requestId: "form-1",
      answers: [expect.anything(), { kind: "text", text: "" }, expect.anything()],
    });
  });

  test("Enter in a text field keeps the text and moves to the next field in order", () => {
    // Answer the text field and press Enter.
    const store = createStore(form);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    const input = screen.getByRole("textbox", { name: "Project name?" }) as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Enter" });

    // Focus moves into the notes field, and nothing is sent.
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Notes?" }));
    expect(store.sentIntents).toEqual([]);
  });

  test("submits one answer per field in order, and Other carries its text", () => {
    // Choose Other on the first field and type into the second.
    const store = createStore(form);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Other answer" }), {
      target: { value: " Files " },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Project name?" }), {
      target: { value: "x@y.z" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      {
        kind: "answerForm",
        requestId: "form-1",
        answers: [
          { kind: "choice", checked: [], other: "Files" },
          { kind: "text", text: "x@y.z" },
          { kind: "text", text: "" },
        ],
      },
    ]);
  });

  test("submits preselected options by index and cancel sends cancelled", () => {
    // Submit the defaults untouched.
    const store = createStore(form);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents[0]).toEqual({
      kind: "answerForm",
      requestId: "form-1",
      answers: [
        { kind: "choice", checked: [0] },
        { kind: "text", text: "me@example.com" },
        { kind: "text", text: "" },
      ],
    });
    // Escape after submitting does not answer twice.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(store.sentIntents).toHaveLength(1);
  });

  test("close cancels the form", () => {
    // Close the card.
    const store = createStore(form);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel questions" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerForm", requestId: "form-1", cancelled: true },
    ]);
  });

  test("a checked but disabled option is badged and never submitted", () => {
    // A checkbox group whose only default cannot be changed.
    const locked: PendingForm = {
      requestId: "locked",
      fields: [
        {
          question: "Extras?",
          context: [],
          field: {
            kind: "choice",
            name: "extras",
            multi: true,
            select: false,
            other: false,
            label: [],
            options: [choice(true, "Locked", true), choice(false, "Free")],
            required: false,
          },
        },
      ],
    };
    const store = createStore(locked);
    render(<AskCard store={store} />);
    expect(screen.getByRole("checkbox", { name: /Locked/ })).toHaveProperty("checked", false);
    expect(screen.getByText("Recommended")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerForm", requestId: "locked", answers: [{ kind: "choice", checked: [] }] },
    ]);
  });

  test("an optional single choice can be cleared back to no answer", () => {
    // An optional radio group with a default.
    const optional: PendingForm = {
      requestId: "optional",
      fields: [
        {
          question: "Preferred database?",
          context: [],
          field: {
            kind: "choice",
            name: "db",
            multi: false,
            select: false,
            other: true,
            label: [],
            options: [choice(true, "Postgres"), choice(false, "SQLite")],
            required: false,
          },
        },
      ],
    };
    const store = createStore(optional);
    render(<AskCard store={store} />);

    // Clearing drops the pick and the button, and keeps focus in the group.
    fireEvent.click(screen.getByRole("button", { name: "Clear answer" }));
    expect(screen.getByRole("radio", { name: /Postgres/ })).toHaveProperty("checked", false);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /Postgres/ }));
    expect(screen.queryByRole("button", { name: "Clear answer" })).toBeNull();

    // The form sends no value for the field.
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerForm", requestId: "optional", answers: [{ kind: "choice", checked: [] }] },
    ]);
  });

  test("options sharing a label are picked one at a time", () => {
    // Two radios with the same label but different values.
    const twins: PendingForm = {
      requestId: "twins",
      fields: [
        {
          question: "Which copy?",
          context: [],
          field: {
            kind: "choice",
            name: "copy",
            multi: false,
            select: false,
            other: false,
            label: [],
            options: [
              { ...choice(false, "Copy"), value: "a" },
              { ...choice(false, "Copy"), value: "b" },
            ],
            required: true,
          },
        },
      ],
    };
    const store = createStore(twins);
    render(<AskCard store={store} />);

    // Picking the second one submits only its index.
    fireEvent.click(screen.getAllByRole("radio", { name: /Copy/ })[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      { kind: "answerForm", requestId: "twins", answers: [{ kind: "choice", checked: [1] }] },
    ]);
  });

  test("a republished form with errors keeps drafts, shows the error and opens its tab", () => {
    // Edit the text field and submit.
    const store = createStore(form);
    render(<AskCard store={store} />);
    fireEvent.click(screen.getByRole("radio", { name: "Postgres" }));
    fireEvent.click(screen.getByRole("tab", { name: "Question 2" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Project name?" }), {
      target: { value: "bad" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toHaveLength(1);
    // The host rejects the second field and publishes the same request again.
    fireEvent.click(screen.getByRole("tab", { name: "Question 3" }));
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "pendingAsk",
          value: {
            ...form,
            fields: form.fields.map((entry, index) =>
              index === 1 ? { ...entry, error: "Enter an email address" } : entry,
            ),
          },
        },
      }),
    );
    // Drafts stay, the failing tab opens with the error, and the form accepts a new attempt.
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an email address");
    const input = screen.getByRole("textbox", { name: "Project name?" });
    expect(input).toHaveProperty("value", "bad");
    // Assistive technology reads the field as invalid, with the error as its description.
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)).toHaveTextContent(
      "Enter an email address",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Question 1" }));
    expect(screen.getByRole("radio", { name: "Postgres" })).toHaveProperty("checked", true);
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toHaveLength(2);
  });

  test("a deck card stays unanswered until picked, advances on a click and still sends blank", async () => {
    // Two cards as the host publishes them: required yes/no radios with no default.
    const card = (name: string, question: string) => ({
      question,
      context: [],
      field: {
        kind: "choice" as const,
        name,
        multi: false,
        select: false,
        other: false,
        label: [],
        required: true,
        options: [
          { value: "true", label: [{ text: "Fix" }], checked: false, disabled: false },
          { value: "false", label: [{ text: "Ignore" }], checked: false, disabled: false },
        ],
      },
    });
    const deck: PendingForm = {
      requestId: "deck",
      intro: [{ kind: "text", spans: [{ text: "Fix only release blockers." }], heading: false }],
      fields: [
        { ...card("a", "N+1 queries"), details: [{ kind: "pre", text: "loop" }] },
        card("b", "Stale badge"),
      ],
    };
    const store = createStore(deck);
    render(<AskCard store={store} />);

    // A card's details follow its question.
    const question = screen.getByText("N+1 queries");
    expect(
      question.compareDocumentPosition(screen.getByText("loop")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Untouched cards are announced as not answered.
    const first = screen.getByRole("tab", { name: "Question 1" });
    expect(first.getAttribute("aria-description")).toBe("Not answered");

    // A pointer pick answers the card and moves to the next untouched one.
    fireEvent.click(screen.getByRole("radio", { name: "Fix" }), { detail: 1 });
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(first.getAttribute("aria-description")).toBe("Answered");
    expect(screen.getByRole("tab", { name: "Question 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    // The deck's shared instructions stay visible on the next card.
    expect(screen.getByText("Fix only release blockers.")).toBeTruthy();

    // The second card left blank still submits, as a skip.
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(store.sentIntents).toEqual([
      {
        kind: "answerForm",
        requestId: "deck",
        answers: [
          { kind: "choice", checked: [0] },
          { kind: "choice", checked: [] },
        ],
      },
    ]);
  });

  test("a Mermaid diagram in a form is shown, at least as its source", () => {
    // The diagram element shows its source until a drawing replaces it.
    const diagram: PendingForm = {
      ...form,
      fields: [
        {
          ...form.fields[0]!,
          context: [{ kind: "mermaid", source: "flowchart LR\norders --> q1" }],
        },
      ],
    };
    render(<AskCard store={createStore(diagram)} />);
    expect(document.querySelector("omp-mermaid")).toHaveTextContent("orders --> q1");
  });
});
