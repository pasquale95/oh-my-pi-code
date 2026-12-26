// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, test } from "bun:test";
import type { WireMessage } from "../../../protocol/omp";
import { MessageRow } from "./MessageRow";

function userRow(content: string): WireMessage {
  return { role: "user", content, timestamp: 0 } as unknown as WireMessage;
}

describe("MessageRow reminders", () => {
  test.each([
    { content: "Rule matched.\n\nUse **shared code** and `return`." },
    {
      content: [
        { type: "text" as const, text: "Rule matched.\n\n" },
        { type: "text" as const, text: "Use **shared code** and `return`." },
      ],
    },
  ])(
    "keeps reminder content readable in a closed disclosure that preserves the reader's choice",
    ({ content }) => {
      // Reminders can arrive as plain text or content parts without becoming assistant replies.
      const message: WireMessage = {
        role: "developer",
        content: typeof content === "string" ? content : [...content],
        timestamp: 0,
      };
      const view = render(
        <MessageRow message={message} toolResults={new Map()} collapseThinking={false} />,
      );
      const details = view.container.querySelector("details");
      expect(details?.open).toBe(false);
      expect(details?.querySelector("summary")?.textContent).toBe("Reminder");
      expect(details?.querySelector("strong")?.textContent).toBe("shared code");
      expect(details?.querySelector("code")?.textContent).toBe("return");

      // Unrelated transcript updates must not close a reminder the reader opened.
      details!.open = true;
      view.rerender(
        <MessageRow message={{ ...message }} toolResults={new Map()} collapseThinking={false} />,
      );
      expect(view.container.querySelector("details")?.open).toBe(true);
    },
  );
});

describe("MessageRow assistant error line", () => {
  test("the steer-takeover note renders quietly with the steer icon, not as an error", () => {
    // Render an intentional steer takeover instead of an ordinary assistant failure.
    const message = {
      role: "assistant",
      content: [],
      stopReason: "aborted",
      errorMessage: "Steering...",
    } as unknown as WireMessage;
    const { container } = render(
      <MessageRow message={message} toolResults={new Map()} collapseThinking={false} />,
    );

    // Keep the deliberate takeover neutral while retaining its visible cue.
    const note = container.querySelector(".omp-steering-note");
    expect(note).toBeTruthy();
    expect(note?.querySelector(".codicon-debug-step-over")).toBeTruthy();
    expect(note?.textContent).toContain("Steering...");
    expect(container.querySelector(".omp-error-fg")).toBeNull();
  });

  test("any other errorMessage keeps the red error styling", () => {
    const message = {
      role: "assistant",
      content: [],
      stopReason: "error",
      errorMessage: "rate limited",
    } as unknown as WireMessage;
    const { container } = render(
      <MessageRow message={message} toolResults={new Map()} collapseThinking={false} />,
    );

    expect(container.querySelector(".omp-error-fg")?.textContent).toBe("rate limited");
    expect(container.querySelector(".omp-steering-note")).toBeNull();
  });
});

describe("MessageRow Markdown links", () => {
  test("opens local references at their decoded path and range start, including nested link text", () => {
    for (const [href, path, line] of [
      ["src/session/approval-router.ts#L55", "src/session/approval-router.ts", 55],
      ["src/session/session-controller.ts#L948-L952", "src/session/session-controller.ts", 948],
      ["src/file%20name.ts#12", "src/file name.ts", 12],
      ["README.md", "README.md", undefined],
      ["src/file%2520name.ts#12", "src/file%20name.ts", 12],
    ] as const) {
      const opened: unknown[] = [];
      const { getByRole, unmount } = render(
        <MessageRow
          message={
            {
              role: "assistant",
              content: [{ type: "text", text: "[`source`](" + href + ")" }],
            } as WireMessage
          }
          toolResults={new Map()}
          collapseThinking
          onOpenFile={(...args) => opened.push(args)}
        />,
      );
      expect(fireEvent.click(getByRole("link").querySelector("code")!)).toBe(false);
      expect(opened).toEqual([[path, line]]);
      unmount();
    }
  });

  test("leaves web URLs and page anchors to native handling while blocking unsafe schemes", () => {
    const files: unknown[] = [];
    const { getByRole } = render(
      <MessageRow
        message={userRow("[destination](https://example.com/docs?q=hello%20world#usage)")}
        toolResults={new Map()}
        collapseThinking
        onOpenFile={(...args) => files.push(args)}
      />,
    );
    const link = getByRole("link");
    expect(fireEvent.click(link)).toBe(true);
    link.setAttribute("href", "http://example.com/docs");
    expect(fireEvent.click(link)).toBe(true);
    link.setAttribute("href", "//example.com/docs");
    expect(fireEvent.click(link)).toBe(true);
    link.setAttribute("href", "#usage");
    expect(fireEvent.click(link)).toBe(true);
    for (const href of [
      "command:workbench.action.closeWindow",
      "javascript:alert(1)",
      "data:text/html,bad",
      "mailto:user@example.com",
      "src/file%ZZ.ts",
    ]) {
      link.setAttribute("href", href);
      expect(fireEvent.click(link)).toBe(false);
    }
    expect(files).toEqual([]);
  });
});

describe("MessageRow thinking lifecycle", () => {
  test("only offers disclosure when streamed or completed thinking has readable text", async () => {
    // A streaming reply whose thought has no text yet.
    const message = {
      role: "assistant",
      content: [{ type: "thinking", thinking: "" }],
      timestamp: 1,
      model: "gpt-6.1-sol",
      stopReason: "stop",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
    } satisfies WireMessage;
    const { container, rerender } = render(
      <MessageRow message={message} toolResults={new Map()} collapseThinking isStreaming />,
    );

    // Empty upstream reasoning still reports activity, without promising hidden text.
    expect(container.querySelector("details")).toBeNull();

    // Readable deltas become expandable as soon as their first letters are typed.
    const readable = {
      ...message,
      content: [{ type: "thinking" as const, thinking: "**Reasoning**" }],
    };
    rerender(
      <MessageRow message={readable} toolResults={new Map()} collapseThinking isStreaming />,
    );

    // The thought can be opened.
    await waitFor(() => expect(container.querySelector("summary")).not.toBeNull());
    fireEvent.click(container.querySelector("summary")!);

    // It opens and shows its text.
    expect(container.querySelector("details")?.open).toBe(true);
    await waitFor(() =>
      expect(container.querySelector(".omp-thinking-body strong")?.textContent).toBe("Reasoning"),
    );
    rerender(<MessageRow message={readable} toolResults={new Map()} collapseThinking />);

    // The finished reply keeps the text.
    expect(container.querySelector(".omp-thinking-body strong")?.textContent).toBe("Reasoning");

    // Completed empty or whitespace-only blocks retain an activity label, not an empty panel.
    for (const thinking of ["", " \n\t"]) {
      rerender(
        <MessageRow
          message={{
            ...message,
            content: [{ type: "thinking", thinking }],
          }}
          toolResults={new Map()}
          collapseThinking
        />,
      );

      // No disclosure is offered, and the row is neutral.
      expect(container.querySelector("details")).toBeNull();
      expect(
        container.querySelector('[data-operation="thinking"]')?.getAttribute("data-omp-card-state"),
      ).toBe("neutral");
    }
  });

  test("applies changed defaults without overriding manual thinking toggles", () => {
    // Render a completed thinking block with its disclosure open.
    const message = {
      role: "assistant",
      content: [{ type: "thinking", thinking: "Reasoning" }],
      timestamp: 1,
      model: "test",
      stopReason: "stop",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
    } satisfies WireMessage;
    const { container, rerender } = render(
      <MessageRow message={message} toolResults={new Map()} collapseThinking={false} />,
    );
    const summary = container.querySelector("summary")!;

    // An untouched block follows the new collapsed default.
    rerender(<MessageRow message={message} toolResults={new Map()} collapseThinking />);
    expect(container.querySelector("details")?.open).toBe(false);

    // A reader-opened block keeps that choice when the default changes back.
    fireEvent.click(summary);
    rerender(<MessageRow message={message} toolResults={new Map()} collapseThinking={false} />);
    expect(container.querySelector("details")?.open).toBe(true);

    // A reader-closed block also keeps its choice when the default changes.
    fireEvent.click(summary);
    rerender(<MessageRow message={message} toolResults={new Map()} collapseThinking />);
    expect(container.querySelector("details")?.open).toBe(false);
  });
});

describe("MessageRow agent copy", () => {
  test("copies completed answer Markdown without reasoning or tool content", async () => {
    const message: Extract<WireMessage, { role: "assistant" }> = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "Private reasoning" },
        { type: "text", text: "**First paragraph.**\n\n" },
        { type: "toolCall", id: "read", name: "read", arguments: { path: "sample.ts" } },
        { type: "text", text: "Second paragraph." },
        { type: "toolCall", id: "skill", name: "read", arguments: { path: "skill://impeccable" } },
        { type: "text", text: "" },
      ],
      model: "model",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
      stopReason: "stop",
      timestamp: new Date(2026, 9, 19, 13, 48).getTime(),
    };
    const { container, rerender, queryByRole } = render(
      <MessageRow message={message} toolResults={new Map()} collapseThinking isStreaming />,
    );
    expect(queryByRole("button", { name: "Copy message" })).toBeNull();

    // Copy the original Markdown once the answer is complete, not the rendered DOM or tool output.
    rerender(<MessageRow message={message} toolResults={new Map()} collapseThinking />);
    expect(container.querySelector(".omp-answer-actions time")?.textContent).toBe("13:48");
    const previous = await navigator.clipboard.readText();
    try {
      const button = container.querySelector<HTMLButtonElement>('[aria-label="Copy message"]');
      expect(button).not.toBeNull();
      expect(button?.closest(".omp-message-body")?.textContent).toContain("Second paragraph.");
      expect(button?.closest(".omp-message-body")?.querySelector("time")).not.toBeNull();
      fireEvent.click(button!);
      expect(await navigator.clipboard.readText()).toBe(
        "**First paragraph.**\n\nSecond paragraph.",
      );
    } finally {
      await navigator.clipboard.writeText(previous);
    }

    // Reasoning and tool-only messages do not expose an empty copy action.
    rerender(
      <MessageRow
        message={{ ...message, content: message.content.filter((part) => part.type !== "text") }}
        toolResults={new Map()}
        collapseThinking
      />,
    );
    expect(container.querySelector('[aria-label="Copy message"]')).toBeNull();
    expect(container.querySelector("time")).toBeNull();
  });
});
