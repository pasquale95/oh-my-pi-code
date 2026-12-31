// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Activity, createRef, useState, type ComponentProps } from "react";
import { draftOf, selectDraft, selectionOf, typeDraft } from "../../../../test/message-input";
import type { RpcAvailableSlashCommand } from "../../../protocol/omp";
import { PaneScopeContext } from "../../components/hooks/use-pane-events";
import type { MessageInputHandle } from "../helpers/message-editor";
import { MessageInput } from "./MessageInput";

const COMMANDS: readonly RpcAvailableSlashCommand[] = [
  { name: "handoff", source: "builtin", input: { hint: "[focus instructions]" } },
  { name: "skill:review", source: "skill" },
];

/**
 * Creates the part of the host store the message box uses.
 *
 * @param files the files the host confirms
 * @returns the store and the intents it received
 */
function createStore(files: readonly string[] = []) {
  const intents: unknown[] = [];
  return {
    intents,
    store: {
      sendIntent: (intent: unknown) => intents.push(intent),
      onFocusComposer: () => () => {},
      validateMentionPaths: async (paths: readonly string[]): Promise<readonly string[]> =>
        paths.filter((path) => files.includes(path)),
      subscribe: () => () => {},
      getSnapshot: () => undefined,
    },
  };
}

/**
 * Renders the message box over a draft it owns, as the composer does.
 *
 * @param props the starting draft and any property to replace
 * @returns the message box
 */
function Harness({
  initial = "",
  ...props
}: { initial?: string } & Partial<ComponentProps<typeof MessageInput>>) {
  const [text, setText] = useState(initial);
  const [inputRef] = useState(() => createRef<MessageInputHandle>());
  const [store] = useState(() => createStore().store);
  return (
    <>
      <MessageInput
        text={text}
        inputRef={inputRef}
        store={store as never}
        onChange={(value) => setText(value)}
        onKeyDown={() => {}}
        onPaste={() => {}}
        {...props}
      />
      <output data-testid="draft">{text}</output>
      <button onClick={() => setText("")}>Clear</button>
    </>
  );
}

/**
 * Lists the references drawn in the message box.
 *
 * @returns their visible names, in order
 */
function drawn(): (string | null)[] {
  return Array.from(
    screen.getByRole("textbox").querySelectorAll(".omp-mention"),
    (element) => element.textContent,
  );
}

describe("MessageInput", () => {
  test("draws the search characters of the empty hint as code and reads them out plainly", () => {
    const { container } = render(<Harness />);

    const codes = [...container.querySelectorAll(".cm-placeholder code")];
    expect(codes.map((code) => code.textContent)).toEqual(["@", "#", "/", "$"]);
    const hint = "Ask anything. @ for files, # for issues, / for commands, $ for models";
    expect(container.querySelector(".cm-placeholder")?.textContent).toBe(hint);
    expect(screen.getByRole("textbox").getAttribute("aria-placeholder")).toBe(hint);
  });

  test("draws references by name while the draft keeps the text omp reads", async () => {
    // One of each kind, with a missing file and an email that stay text.
    const { store } = createStore(["src/app.ts"]);
    const text =
      "/skill:review @src/app.ts @missing.ts a@b.co pr://acme/app/64 issue://acme/app/7 end";
    render(<Harness initial={text} store={store as never} commands={COMMANDS} />);
    await act(async () => {});

    expect(drawn()).toEqual(["review", "app.ts", "app #64", "app #7"]);
    expect(draftOf(screen.getByRole("textbox"))).toBe(text);
    expect(screen.getByRole("textbox").textContent).toContain("@missing.ts a@b.co");

    // The icons tell the kinds apart.
    const box = screen.getByRole("textbox");
    expect(
      Array.from(box.querySelectorAll(".omp-mention .codicon"), (icon) => icon.classList[1]),
    ).toEqual(["codicon-zap", "codicon-file", "codicon-git-pull-request", "codicon-issues"]);
    expect(
      Array.from(box.querySelectorAll<HTMLElement>(".omp-mention"), (node) => node.dataset.kind),
    ).toEqual(["skill", "file", "pr", "issue"]);
  });

  test("a reference stays text while it is typed, and becomes one after it", () => {
    render(<Harness />);
    const box = screen.getByRole("textbox");

    // The number can still grow, so it is only bold.
    typeDraft(box, "pr://6");
    expect(drawn()).toEqual([]);
    expect(box.querySelector(".omp-mention-text")?.textContent).toBe("pr://6");

    // Backspace while typing removes one character.
    fireEvent.keyDown(box, { key: "Backspace" });
    typeDraft(box, "pr://64");
    fireEvent.keyDown(box, { key: "Backspace" });
    expect(draftOf(box)).toBe("pr://6");

    typeDraft(box, "pr://64 ");
    expect(drawn()).toEqual(["#64"]);
  });

  test("Backspace removes a finished reference whole, and undo brings it back", () => {
    render(<Harness />);
    const box = screen.getByRole("textbox");
    typeDraft(box, "fix issue://acme/app/71 now");
    selectDraft(box, 23);

    fireEvent.keyDown(box, { key: "Backspace" });
    expect(screen.getByTestId("draft").textContent).toBe("fix  now");

    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(screen.getByTestId("draft").textContent).toBe("fix issue://acme/app/71 now");
    expect(drawn()).toEqual(["app #71"]);
  });

  test("undo keys stay inside the message box, also with nothing to undo", () => {
    // VS Code would answer an undo key that reaches the page with a second undo.
    render(<Harness />);
    const reached: string[] = [];
    const listener = (event: KeyboardEvent) => reached.push(event.key);
    window.addEventListener("keydown", listener);

    expect(fireEvent.keyDown(screen.getByRole("textbox"), { key: "z", ctrlKey: true })).toBe(false);

    // Other keys stay with VS Code, which may bind them.
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "u", ctrlKey: true });
    window.removeEventListener("keydown", listener);
    expect(reached).toEqual(["u"]);
  });

  test("a read-only message box takes no paste", () => {
    let pastes = 0;
    render(<Harness initial="kept" readOnly onPaste={() => pastes++} />);
    const box = screen.getByRole("textbox");

    // Neither the composer nor the editor sees it.
    const clipboardData = { getData: () => "pasted", items: [], files: [] };
    expect(fireEvent.paste(box, { clipboardData })).toBe(false);
    expect(pastes).toBe(0);
    expect(draftOf(box)).toBe("kept");
  });

  test("a draft replaced from outside cannot be undone back", () => {
    render(<Harness />);
    const box = screen.getByRole("textbox");
    typeDraft(box, "sent message");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(draftOf(box)).toBe("");
  });

  test("typed text reaches the draft before the next key", () => {
    render(<Harness />);
    const box = screen.getByRole("textbox");

    // Without act, only a synchronous report is visible on the next line.
    EditorView.findFromDOM(box)!.dispatch({
      changes: { from: 0, insert: "all of it" },
      userEvent: "input.type",
    });
    expect(screen.getByTestId("draft").textContent).toBe("all of it");
  });

  test("shows the arguments of a bare command without adding them to the draft", () => {
    render(<Harness commands={COMMANDS} />);
    const box = screen.getByRole("textbox");
    typeDraft(box, "/handoff");

    expect(box.querySelector(".omp-input-ghost")?.textContent).toBe(" [focus instructions]");
    expect(draftOf(box)).toBe("/handoff");
  });

  test("focuses on mount and reports focus changes to the host", () => {
    const { store, intents } = createStore();
    render(<Harness store={store as never} />);

    const box = screen.getByRole("textbox");
    expect(document.activeElement).toBe(box);
    act(() => box.blur());
    expect(intents).toEqual([
      { kind: "setChatInputFocus", focused: true },
      { kind: "setChatInputFocus", focused: false },
    ]);
  });

  test("a text box in an unfocused pane does not take focus when it appears", () => {
    const scope = { root: createRef<HTMLDivElement>(), focused: false, canClose: true };
    render(
      <PaneScopeContext value={scope}>
        <Harness />
      </PaneScopeContext>,
    );

    expect(document.activeElement).not.toBe(screen.getByRole("textbox"));
  });

  test("unmounting a focused text box reports lost focus", () => {
    const { store, intents } = createStore();
    const view = render(<Harness store={store as never} />);
    view.unmount();
    expect(intents).toContainEqual({ kind: "setChatInputFocus", focused: false });
  });

  test("a text box hidden with its tab reports lost focus, and comes back with its caret and undo", () => {
    const { store, intents } = createStore();
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Harness store={store as never} />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    typeDraft(screen.getByRole("textbox"), "keep me", 4);

    // Hiding the tab sends the report that a blur would have sent.
    intents.length = 0;
    rerender(view("hidden"));
    expect(intents).toContainEqual({ kind: "setChatInputFocus", focused: false });
    expect(intents).not.toContainEqual({ kind: "setChatInputFocus", focused: true });

    // Showing it again takes focus back, at the same place.
    rerender(view("visible"));
    const box = screen.getByRole("textbox");
    expect(document.activeElement).toBe(box);
    expect(draftOf(box)).toBe("keep me");
    expect(selectionOf(box)).toEqual([4, 4]);
    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    expect(draftOf(box)).toBe("");
  });

  test("a cleanup after another text box took focus reports nothing", () => {
    const { store, intents } = createStore();
    const { unmount } = render(<Harness store={store as never} />);
    const other = document.createElement("textarea");
    document.body.append(other);
    act(() => other.focus());
    intents.length = 0;

    unmount();
    expect(intents).not.toContainEqual({ kind: "setChatInputFocus", focused: false });
    other.remove();
  });

  test("forwards edits with the cursor position and keyboard and paste events", () => {
    const changes: [string, number][] = [];
    let keyDowns = 0;
    let pastes = 0;
    render(
      <Harness
        onChange={(text, cursor) => changes.push([text, cursor])}
        onKeyDown={(event) => {
          event.preventDefault();
          keyDowns++;
        }}
        onPaste={(event) => {
          event.preventDefault();
          pastes++;
        }}
      />,
    );

    // A key and a paste the composer handles never reach the editor.
    const box = screen.getByRole("textbox");
    typeDraft(box, "hello", 3);
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.paste(box);

    expect(changes).toEqual([["hello", 3]]);
    expect(keyDowns).toBe(1);
    expect(pastes).toBe(1);
    expect(draftOf(box)).toBe("hello");
  });
});
