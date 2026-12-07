// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import { Activity, createRef, useState } from "react";
import { PaneScopeContext } from "../../components/hooks/use-pane-events";
import { MentionTextarea } from "./MentionTextarea";

function createStore() {
  const intents: unknown[] = [];
  return {
    intents,
    store: {
      sendIntent: (intent: unknown) => intents.push(intent),
      onFocusComposer: () => () => {},
      validateMentionPaths: async (): Promise<readonly string[]> => [],
      subscribe: () => () => {},
      getSnapshot: () => undefined,
    },
  };
}

describe("MentionTextarea", () => {
  test("highlights only confirmed files while leaving emails and missing paths as text", async () => {
    // Hold metadata confirmation while the complete draft remains editable.
    const { store } = createStore();
    const reply = Promise.withResolvers<readonly string[]>();
    store.validateMentionPaths = () => reply.promise;
    const { container } = render(
      <MentionTextarea
        text="vpc@issuer.com @missing.ts @README.md"
        textareaRef={createRef<HTMLTextAreaElement>()}
        store={store as never}
        onChange={() => {}}
        onKeyDown={() => {}}
        onPaste={() => {}}
      />,
    );
    expect(container.querySelector(".omp-mention")).toBeNull();

    // Only the confirmed path receives a chip, without rewriting the input.
    await act(async () => reply.resolve(["README.md"]));
    expect(container.querySelectorAll(".omp-mention")).toHaveLength(1);
    expect(container.querySelector(".omp-mention")?.textContent).toBe("@README.md");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "vpc@issuer.com @missing.ts @README.md",
    );
  });

  test("focuses on mount and reports focus changes to the host", () => {
    const { store, intents } = createStore();
    const textareaRef = createRef<HTMLTextAreaElement>();
    render(
      <MentionTextarea
        text=""
        textareaRef={textareaRef}
        store={store as never}
        onChange={() => {}}
        onKeyDown={() => {}}
        onPaste={() => {}}
      />,
    );

    const textarea = screen.getByRole("textbox");
    expect(document.activeElement).toBe(textarea);
    fireEvent.blur(textarea);
    expect(intents).toEqual([
      { kind: "setChatInputFocus", focused: true },
      { kind: "setChatInputFocus", focused: false },
    ]);
  });

  test("a text box in an unfocused pane does not take focus when it appears", () => {
    const { store } = createStore();
    const scope = { root: createRef<HTMLDivElement>(), focused: false, canClose: true };
    render(
      <PaneScopeContext value={scope}>
        <MentionTextarea
          text=""
          textareaRef={createRef<HTMLTextAreaElement>()}
          store={store as never}
          onChange={() => {}}
          onKeyDown={() => {}}
          onPaste={() => {}}
        />
      </PaneScopeContext>,
    );

    expect(document.activeElement).not.toBe(screen.getByRole("textbox"));
  });

  test("unmounting a focused text box reports lost focus", () => {
    const { store, intents } = createStore();
    const view = render(
      <MentionTextarea
        text=""
        textareaRef={createRef<HTMLTextAreaElement>()}
        store={store as never}
        onChange={() => {}}
        onKeyDown={() => {}}
        onPaste={() => {}}
      />,
    );
    view.unmount();
    expect(intents).toContainEqual({ kind: "setChatInputFocus", focused: false });
  });

  test("a focused text box hidden with its tab reports lost focus, and focuses again when shown", () => {
    const { store, intents } = createStore();
    const textareaRef = createRef<HTMLTextAreaElement>();
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <MentionTextarea
          text=""
          textareaRef={textareaRef}
          store={store as never}
          onChange={() => {}}
          onKeyDown={() => {}}
          onPaste={() => {}}
        />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    const textarea = screen.getByRole("textbox", { hidden: true });
    expect(document.activeElement).toBe(textarea);

    // Hiding the tab sends the false report that a blur would have sent.
    intents.length = 0;
    rerender(view("hidden"));
    expect(intents).toContainEqual({ kind: "setChatInputFocus", focused: false });
    expect(intents).not.toContainEqual({ kind: "setChatInputFocus", focused: true });

    // Showing it again takes focus back.
    textarea.blur();
    rerender(view("visible"));
    expect(document.activeElement).toBe(textarea);
  });

  test("a cleanup after another text box took focus reports nothing", () => {
    const { store, intents } = createStore();
    const textareaRef = createRef<HTMLTextAreaElement>();
    const { unmount } = render(
      <MentionTextarea
        text=""
        textareaRef={textareaRef}
        store={store as never}
        onChange={() => {}}
        onKeyDown={() => {}}
        onPaste={() => {}}
      />,
    );
    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    intents.length = 0;

    unmount();
    expect(intents).not.toContainEqual({ kind: "setChatInputFocus", focused: false });
    other.remove();
  });

  test("keeps mention highlighting at the input scroll position after editing", () => {
    const { store } = createStore();
    function Harness() {
      const [text, setText] = useState("");
      const textareaRef = createRef<HTMLTextAreaElement>();
      return (
        <MentionTextarea
          text={text}
          textareaRef={textareaRef}
          store={store as never}
          onChange={(value) => setText(value)}
          onKeyDown={() => {}}
          onPaste={() => {}}
        />
      );
    }
    render(<Harness />);

    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    const highlight = textarea.previousElementSibling as HTMLElement;
    textarea.scrollTop = 120;
    fireEvent.change(textarea, { target: { value: "A long @draft\n".repeat(30) } });

    expect(highlight.scrollTop).toBe(120);
  });

  test("forwards edits with the cursor position and keyboard and paste events", () => {
    const { store } = createStore();
    const changes: [string, number][] = [];
    let keyDowns = 0;
    let pastes = 0;
    render(
      <MentionTextarea
        text=""
        textareaRef={createRef<HTMLTextAreaElement>()}
        store={store as never}
        onChange={(text, cursor) => changes.push([text, cursor])}
        onKeyDown={() => {
          keyDowns++;
        }}
        onPaste={() => {
          pastes++;
        }}
      />,
    );

    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "hello", selectionStart: 3 } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.paste(textarea);

    expect(changes).toEqual([["hello", 3]]);
    expect(keyDowns).toBe(1);
    expect(pastes).toBe(1);
  });
});
