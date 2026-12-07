// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { PendingGenericRequest } from "../../../protocol/host-state";
import { TextRequest } from "./TextRequest";

const editorRequest: Extract<PendingGenericRequest, { method: "editor" }> = {
  method: "editor",
  requestId: "editor-request",
  title: "Write a summary",
  prefill: "Initial draft",
};

const inputRequest: Extract<PendingGenericRequest, { method: "input" }> = {
  method: "input",
  requestId: "input-request",
  title: "Branch name",
  placeholder: "feature/my-change",
};

describe("TextRequest", () => {
  test("starts an editor with its prefill and submits the edited value", () => {
    // Render the editor request with its host-provided draft.
    const submitted: string[] = [];
    render(
      <TextRequest
        request={editorRequest}
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => {}}
      />,
    );

    // Edit the draft through the rendered control.
    const text = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(text.value).toBe("Initial draft");
    expect(document.activeElement).toBe(text);
    expect(screen.getByRole("alert").textContent).toBe("Write a summary");
    expect(text).not.toBeDisabled();
    expect(text.hasAttribute("placeholder")).toBe(false);
    fireEvent.change(text, { target: { value: "Finished summary" } });
    expect(screen.getByText("Write a summary")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    // Submit the current draft rather than the original prefill.
    expect(submitted).toEqual(["Finished summary"]);
  });

  test("shows an input placeholder and submits its typed value", () => {
    // Render an empty input request with its prompt text.
    const submitted: string[] = [];
    render(
      <TextRequest
        request={inputRequest}
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => {}}
      />,
    );

    // Type a value through the enabled input control.
    const text = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(text.value).toBe("");
    expect(screen.getByText("Branch name")).toBeTruthy();
    expect(document.activeElement).toBe(text);
    expect(text).not.toBeDisabled();
    fireEvent.change(text, { target: { value: "feature/text-request" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    // Forward the text the user typed.
    expect(submitted).toEqual(["feature/text-request"]);
  });

  test("takes focus from a focused radio or checkbox, which only look like they hold a draft", () => {
    // A checkbox reports the value "on" with nothing typed; it must not block the request.
    const box = document.createElement("input");
    box.type = "checkbox";
    document.body.append(box);
    box.focus();
    render(<TextRequest request={inputRequest} onSubmit={() => {}} onCancel={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    box.remove();
  });

  test("takes focus when nothing is being typed, but never from a field holding a draft", () => {
    // With focus on the page, the request field takes it.
    const { unmount } = render(
      <TextRequest request={inputRequest} onSubmit={() => {}} onCancel={() => {}} />,
    );
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    unmount();

    // A composer holding a draft keeps focus, so typing is not redirected.
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.value = "half-written message";
    composer.focus();
    render(<TextRequest request={inputRequest} onSubmit={() => {}} onCancel={() => {}} />);
    expect(document.activeElement).toBe(composer);
    composer.remove();
  });

  test("an input submits on Enter and cancels on Escape, but not while composing or on Shift+Enter", () => {
    // Render an input request that records both outcomes.
    const submitted: string[] = [];
    let cancelled = 0;
    render(
      <TextRequest
        request={inputRequest}
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => cancelled++}
      />,
    );
    const text = screen.getByRole("textbox");
    fireEvent.change(text, { target: { value: "にほん" } });

    // Composition and Shift+Enter leave the draft alone.
    fireEvent.keyDown(text, { key: "Enter", isComposing: true });
    fireEvent.keyDown(text, { key: "Escape", isComposing: true });
    fireEvent.keyDown(text, { key: "Enter", shiftKey: true });
    expect(submitted).toEqual([]);
    expect(cancelled).toBe(0);

    // Plain Enter submits and Escape cancels.
    fireEvent.keyDown(text, { key: "Enter" });
    expect(submitted).toEqual(["にほん"]);
    fireEvent.keyDown(text, { key: "Escape" });
    expect(cancelled).toBe(1);
  });

  test("an editor keeps Enter for new lines, submits on Ctrl or Cmd+Enter and cancels on Escape", () => {
    // Render an editor request that records both outcomes.
    const submitted: string[] = [];
    let cancelled = 0;
    render(
      <TextRequest
        request={editorRequest}
        onSubmit={(value) => submitted.push(value)}
        onCancel={() => cancelled++}
      />,
    );
    const text = screen.getByRole("textbox");

    // Plain Enter is not claimed, so the textarea can insert its newline.
    expect(fireEvent.keyDown(text, { key: "Enter" })).toBe(true);
    expect(submitted).toEqual([]);

    // Composition never submits; Ctrl and Cmd do.
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true, isComposing: true });
    expect(submitted).toEqual([]);
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(text, { key: "Enter", metaKey: true });
    expect(submitted).toEqual(["Initial draft", "Initial draft"]);

    // Escape cancels the request.
    fireEvent.keyDown(text, { key: "Escape" });
    expect(cancelled).toBe(1);
  });
});
