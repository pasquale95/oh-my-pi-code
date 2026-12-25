// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { AssistantMessage, MessageEntry } from "../../../protocol/omp";
import { HostStore } from "../../state/store";
import { Transcript } from "./Transcript";

/**
 * Builds a reply that makes one tool call, or writes an answer.
 *
 * @param id the entry id, and the call's id
 * @param text the answer, absent for a tool call
 * @returns the reply's history entry
 */
function reply(id: string, text?: string): MessageEntry {
  const message = {
    role: "assistant",
    content: [
      text === undefined
        ? { type: "toolCall", id, name: "bash", arguments: { command: `echo ${id}` } }
        : { type: "text", text },
    ],
    timestamp: 1,
  } as AssistantMessage;

  return { type: "message", id, parentId: null, timestamp: new Date(1).toISOString(), message };
}

/**
 * Renders a running turn and returns ways to read and extend it.
 *
 * @param ids the calls already made
 * @param extra other snapshot fields
 * @returns the container, a step lookup and a function that appends replies
 */
function running(ids: string[], extra: Partial<HostSnapshot> = {}) {
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({ isStreaming: true, entries: ids.map((id) => reply(id)), ...extra }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const step = (id: string) => container.querySelector<HTMLElement>(`[data-tool-call-id="${id}"]`)!;

  return {
    container,
    step,
    card: (id: string) => step(id).querySelector("details")!,
    append: (...entries: MessageEntry[]) =>
      act(() =>
        store.handleMessage({ kind: "delta", delta: { kind: "entriesAppended", entries } }),
      ),
  };
}

test("the newest step shows whole, folds when the next arrives, and the answer ends the run", () => {
  const turn = running(["a", "b"]);
  expect([turn.card("a").open, turn.card("b").open]).toEqual([false, true]);
  expect(turn.container.querySelector(".omp-work-label")?.textContent).toBe("Working");
  expect(turn.container.querySelector(".omp-work-pi")?.getAttribute("data-state")).toBe("walking");

  turn.append(reply("c"));
  expect([turn.card("b").open, turn.card("c").open]).toEqual([false, true]);

  turn.append(reply("answer", "Done."));
  expect(turn.card("c").open).toBe(false);
  expect(turn.container.querySelector(".omp-work-label")?.textContent).toBe("Worked");
});

test("a card the reader opened survives being held and shown again", () => {
  const turn = running(["a", "b"]);
  fireEvent.click(turn.card("a").querySelector("summary")!);
  const card = turn.card("a");
  expect(card.open).toBe(true);

  // Enough new steps push the card behind the counter, still mounted and open.
  turn.append(...["c", "d", "e", "f", "g"].map((id) => reply(id)));
  expect(turn.step("a").hidden).toBe(true);
  const more = turn.container.querySelector<HTMLButtonElement>(".omp-work-more")!;
  expect(more.textContent).toBe("+2");

  // The counter goes away, so the head keeps the keyboard focus.
  act(() => more.focus());
  fireEvent.click(more);
  expect(turn.step("a").hidden).toBe(false);
  expect(turn.card("a")).toBe(card);
  expect(card.open).toBe(true);
  const head = turn.container.querySelector<HTMLButtonElement>(".omp-work-head button")!;
  expect(document.activeElement).toBe(head);

  // The head folds them back.
  fireEvent.click(head);
  expect(turn.step("a").hidden).toBe(true);
});

test("a step waiting for approval never folds", () => {
  const turn = running(["a", "b"], {
    pendingApprovals: [{ requestId: "r", toolCallId: "a", title: "Run", options: ["Approve"] }],
  });
  turn.append(...["c", "d", "e", "f", "g", "h"].map((id) => reply(id)));
  expect(turn.step("a").hidden).toBe(false);
  expect(turn.step("b").hidden).toBe(true);
  expect(turn.step("a").querySelector('[role="alertdialog"]')).not.toBeNull();
});

test("a card that holds keyboard focus folds only after focus leaves it", () => {
  const turn = running(["a", "b"]);
  const copy = turn.step("b").querySelector<HTMLButtonElement>(".omp-tool-copy")!;
  act(() => copy.focus());

  // Neither a newer step nor the counter takes the focused control away.
  turn.append(reply("c"));
  expect(turn.card("b").open).toBe(true);
  turn.append(...["d", "e", "f", "g"].map((id) => reply(id)));
  expect(turn.step("b").hidden).toBe(false);
  expect(document.activeElement).toBe(copy);

  act(() => copy.blur());
  expect(turn.card("b").open).toBe(false);
  expect(turn.step("b").hidden).toBe(true);
});

test("consecutive thoughts share one line across messages", () => {
  const thought = (id: string): MessageEntry => {
    const entry = reply(id);

    return {
      ...entry,
      message: {
        ...entry.message,
        content: [{ type: "thinking", thinking: `Thought ${id}` }],
      } as AssistantMessage,
    };
  };
  const turn = running([]);
  turn.append(thought("one"), thought("two"), reply("a"));
  const thoughts = [
    ...turn.container.querySelectorAll<HTMLElement>('[data-operation="thinking"]'),
  ].map((row) => [row.hasAttribute("data-joins-previous"), row.hasAttribute("data-joins-next")]);
  expect(thoughts).toEqual([
    [false, true],
    [true, false],
  ]);
});
