// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, fireEvent, render, waitFor } from "@testing-library/react";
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
  // A running turn with two steps.
  const turn = running(["a", "b"]);

  // Only the newest step is open, and no time shows yet.
  expect([turn.card("a").open, turn.card("b").open]).toEqual([false, true]);
  const time = () => turn.container.querySelector(".omp-work-time");
  expect(time()).toBeNull();

  // A third step arrives.
  turn.append(reply("c"));

  // The previous step folds as the new one opens.
  expect([turn.card("b").open, turn.card("c").open]).toEqual([false, true]);

  // The answer ends the run.
  turn.append(reply("answer", "Done."));

  // The last step folds and the time follows it.
  expect(turn.card("c").open).toBe(false);
  expect(time()?.textContent).toBe("Worked");
  expect(time()?.previousElementSibling).toBe(turn.step("c"));
});

test("calls that run at the same time all stay open, and each folds when it ends", () => {
  // Three calls run together.
  const store = new HostStore();
  const tool = (id: string) => ({ toolCallId: id, name: "bash", args: {} });
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      isStreaming: true,
      entries: ["a", "b", "c"].map((id) => reply(id)),
      activeTools: ["a", "b", "c"].map(tool),
    }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const open = () =>
    ["a", "b", "c"].map(
      (id) =>
        container.querySelector(`[data-tool-call-id="${id}"]`)!.querySelector("details")!.open,
    );

  // Every card is open.
  expect(open()).toEqual([true, true, true]);

  // The last and the first call end, one after the other.
  const stillRunning = (...ids: string[]) =>
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: { kind: "activeTools", value: ids.map(tool) },
      }),
    );
  stillRunning("a", "b");

  // The newest step stays open although it ended.
  expect(open()).toEqual([true, true, true]);
  stillRunning("b");

  // An older step folds as it ends, and the running one stays open.
  expect(open()).toEqual([false, true, true]);
});

test("a card the reader opened survives being held and shown again", () => {
  // The reader opens the older of two steps.
  const turn = running(["a", "b"]);
  fireEvent.click(turn.card("a").querySelector("summary")!);
  const card = turn.card("a");

  // Its card is open.
  expect(card.open).toBe(true);

  // Enough new steps push the card behind the counter, still mounted and open.
  turn.append(...["c", "d", "e", "f", "g"].map((id) => reply(id)));

  // The first step is held back again.
  expect(turn.step("a").hidden).toBe(true);
  const more = turn.container.querySelector<HTMLButtonElement>(".omp-held-steps")!;
  expect(more.textContent).toBe("+2");

  // The same button shows them and keeps the keyboard focus.
  act(() => more.focus());
  fireEvent.click(more);

  // The held step is visible, its card unchanged and focus still on the button.
  expect(turn.step("a").hidden).toBe(false);
  expect(turn.card("a")).toBe(card);
  expect(card.open).toBe(true);
  expect(document.activeElement).toBe(more);
  expect(more.textContent).toBe("Hide 2 earlier steps");

  // It folds them back too.
  fireEvent.click(more);

  // It is hidden once more.
  expect(turn.step("a").hidden).toBe(true);
});

test("only the reply that ends a turn says what the turn took", () => {
  // A turn that has so far only a billed note before a tool call.
  const usage = { input: 1_000, output: 200, cacheRead: 0, cacheWrite: 0, totalTokens: 1_200 };
  const billed = (entry: MessageEntry, fields: object): MessageEntry => ({
    ...entry,
    message: { ...entry.message, usage: { ...usage, cost: { total: 0.05 } }, ...fields } as never,
  });
  const prompt = { role: "user" as const, content: "Fix it", timestamp: 1_000 };
  const turn = running([], {
    entries: [
      { type: "message", id: "p", parentId: null, timestamp: "", message: prompt },
      billed(reply("note", "Looking."), { stopReason: "toolUse" }),
    ],
  });
  const lines = () =>
    [...turn.container.querySelectorAll(".omp-message-body.omp-operation")].map(
      (body) => body.querySelector(".omp-turn-usage")?.textContent,
    );

  // The note does not say what the turn took.
  expect(lines()).toStrictEqual([undefined]);

  // The reply that ends the turn arrives.
  turn.append(billed(reply("end", "Done."), { stopReason: "stop", completedAt: 5_000 }));

  // Only that reply shows the totals.
  expect(lines()).toStrictEqual([undefined, "4.0s · 2.4K tok · $0.10 this turn"]);
});

test("a step waiting for approval never folds", () => {
  // The first step waits for approval.
  const turn = running(["a", "b"], {
    pendingApprovals: [{ requestId: "r", toolCallId: "a", title: "Run", options: ["Approve"] }],
  });

  // Many newer steps arrive.
  turn.append(...["c", "d", "e", "f", "g", "h"].map((id) => reply(id)));

  // The waiting step stays in sight with its prompt, unlike its neighbour.
  expect(turn.step("a").hidden).toBe(false);
  expect(turn.step("b").hidden).toBe(true);
  expect(turn.step("a").querySelector('[role="alertdialog"]')).not.toBeNull();
});

test("a running step stays in sight until it stops, even after an answer ends its run", () => {
  // Eight steps, of which the first is still running.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      isStreaming: true,
      entries: ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => reply(id)),
      activeTools: [{ toolCallId: "a", name: "bash", args: {} }],
    }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const step = (id: string) => container.querySelector<HTMLElement>(`[data-tool-call-id="${id}"]`)!;

  // The running step shows although it is old.
  expect(step("a").dataset.ompCardState).toBe("running");
  expect([step("a").hidden, step("b").hidden]).toEqual([false, true]);

  // An answer ends the run while the tool still runs.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [reply("answer", "Still building.")] },
    }),
  );

  // The running step is still in sight.
  expect(step("a").hidden).toBe(false);

  // The tool stops.
  act(() => store.handleMessage({ kind: "delta", delta: { kind: "activeTools", value: [] } }));

  // The step is now held back.
  expect(step("a").hidden).toBe(true);
});

test("a command in the background stays open and running through its wait, which shows no step", () => {
  // A background command followed by a wait for its job.
  const store = new HostStore();
  const wait = reply("wait");
  (wait.message as AssistantMessage).content = [
    { type: "toolCall", id: "wait", name: "wait", arguments: {} },
  ];
  const result = (id: string, toolName: string, text: string, details: object): MessageEntry =>
    ({
      ...reply(`${id}-result`),
      message: {
        role: "toolResult",
        toolCallId: id,
        toolName,
        content: [{ type: "text", text }],
        details,
        isError: false,
        timestamp: 2,
      },
    }) as MessageEntry;
  const job = (state: string) => ({ async: { state, jobId: "j1", type: "bash" } });
  const started = result("run", "bash", "compiling", job("running"));
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      isStreaming: true,
      entries: [reply("run"), started, wait],
      activeTools: [{ toolCallId: "wait", name: "wait", args: {} }],
    }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const step = (id: string) => container.querySelector<HTMLElement>(`[data-tool-call-id="${id}"]`);

  // The wait shows no step, and the command stays open and running.
  expect(step("wait")).toBeNull();
  expect(step("run")!.dataset.ompCardState).toBe("running");
  expect(step("run")!.querySelector("details")!.open).toBe(true);

  // Another job is not this command's, so the wait takes its own line, named after the job.
  const waiting = (id: string, intent: string) => ({
    content: [],
    details: { jobs: [{ id, type: "bash", status: "running", label: "make", intent }] },
  });
  const update = (partialResult: unknown) =>
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "activeTools",
          value: [{ toolCallId: "wait", name: "wait", args: {}, partialResult }],
        },
      }),
    );

  // The wait turns to another job, then back to the command's own.
  update(waiting("j2", "Building the site"));

  // The wait takes a line under the other job's name.
  expect(step("wait")!.querySelector(".omp-tool-name")!.textContent).toBe("Building the site");
  update(waiting("j1", "Running the tests"));

  // The wait for its own job shows no step.
  expect(step("wait")).toBeNull();

  // The job fails: the command turns red although the call itself had returned fine.
  const failed = result("run", "bash", "1 fail", job("failed"));
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "entryReplaced",
        entry: { ...failed, message: { ...failed.message, isError: true } as never },
      },
    }),
  );

  // The command shows as failed.
  expect(step("run")!.dataset.ompCardState).toBe("error");
});

test("a command in the background keeps running in sight after the answer, until its job ends", () => {
  // The first of eight steps went to the background, then the agent answers and the turn ends.
  const store = new HostStore();
  const result = (state: string): MessageEntry =>
    ({
      ...reply("a-result"),
      message: {
        role: "toolResult",
        toolCallId: "a",
        toolName: "bash",
        content: [{ type: "text", text: "compiling" }],
        details: { async: { state, jobId: "j1", type: "bash" } },
        isError: false,
        timestamp: 2,
      },
    }) as MessageEntry;
  const steps = ["b", "c", "d", "e", "f", "g", "h"].map((id) => reply(id));
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      entries: [reply("a"), result("running"), ...steps, reply("answer", "Still building.")],
    }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const step = (id: string) => container.querySelector<HTMLElement>(`[data-tool-call-id="${id}"]`)!;

  // The command still runs and is not held with the other old steps.
  expect(step("a").dataset.ompCardState).toBe("running");
  expect([step("a").hidden, step("b").hidden]).toEqual([false, true]);

  // A new prompt moves its turn into the history.
  const prompt = { role: "user", content: "Go on", timestamp: 3 };
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "entriesAppended",
        entries: [{ ...reply("prompt"), message: prompt } as MessageEntry],
      },
    }),
  );

  // Nothing changes for the command.
  expect([step("a").dataset.ompCardState, step("a").hidden]).toEqual(["running", false]);

  // Its job ends.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entryReplaced", entry: result("completed") },
    }),
  );

  // The step turns green and joins the held ones.
  expect([step("a").dataset.ompCardState, step("a").hidden]).toEqual(["success", true]);
});

test("a finished wait for several jobs keeps its whole result", () => {
  // One of two jobs failed, which only the result explains.
  const wait = reply("wait");
  (wait.message as AssistantMessage).content = [
    { type: "toolCall", id: "wait", name: "wait", arguments: {} },
  ];
  const result = {
    ...reply("wait-result"),
    message: {
      role: "toolResult",
      toolCallId: "wait",
      toolName: "wait",
      content: [{ type: "text", text: "make: *** missing separator" }],
      details: {
        jobs: [
          { id: "j1", type: "bash", status: "completed", label: "test" },
          { id: "j2", type: "bash", status: "failed", label: "make" },
        ],
      },
      isError: false,
      timestamp: 2,
    },
  } as MessageEntry;
  const { step } = running([], { entries: [wait, result] });

  // The list stands beside the way to the full text.
  const rows = [...step("wait").querySelectorAll<HTMLElement>(".omp-subagent")];
  expect(rows.map((row) => row.dataset.status)).toEqual(["completed", "failed"]);
  expect(step("wait").querySelector(".omp-tool-open-output")).not.toBeNull();
});

test("a wait for several jobs lists each with its state", () => {
  // A wait that reports two jobs in different states.
  const wait = reply("wait");
  (wait.message as AssistantMessage).content = [
    { type: "toolCall", id: "wait", name: "wait", arguments: {} },
  ];
  const jobs = [
    { id: "Scout", type: "task", status: "running", label: "Scout" },
    { id: "j2", type: "bash", status: "cancelled", label: "make", intent: "Building" },
  ];
  const { container, card } = running([], {
    entries: [wait],
    activeTools: [
      {
        toolCallId: "wait",
        name: "wait",
        args: {},
        partialResult: { content: [], details: { jobs } },
      },
    ],
  });

  // Each job has its own row and status, in sight without a click.
  expect(card("wait").open).toBe(true);
  const rows = [...container.querySelectorAll<HTMLElement>(".omp-subagent")];
  expect(rows.map((row) => [row.textContent!.includes("Scout"), row.dataset.status])).toEqual([
    [true, "running"],
    [false, "aborted"],
  ]);

  // Jobs never say what they are doing, so no row keeps an empty line for it.
  expect(container.querySelector(".omp-subagent-activity")).toBeNull();
});

test("a card that holds keyboard focus folds only after focus leaves it", () => {
  // Focus sits on a control of the newest step.
  const turn = running(["a", "b"]);
  const copy = turn.step("b").querySelector<HTMLButtonElement>(".omp-tool-copy")!;
  act(() => copy.focus());

  // Neither a newer step nor the counter takes the focused control away.
  turn.append(reply("c"));

  // The focused card stays open.
  expect(turn.card("b").open).toBe(true);
  turn.append(...["d", "e", "f", "g"].map((id) => reply(id)));

  // It stays in sight, and keeps the focus.
  expect(turn.step("b").hidden).toBe(false);
  expect(document.activeElement).toBe(copy);

  // Focus leaves the card.
  act(() => copy.blur());

  // The card folds and is held back.
  expect(turn.card("b").open).toBe(false);
  expect(turn.step("b").hidden).toBe(true);
});

test("a card folds when its focused control left the page", () => {
  // Focus sits on a control of the newest step, and the control goes away.
  const turn = running(["a", "b"]);
  const copy = turn.step("b").querySelector<HTMLButtonElement>(".omp-tool-copy")!;
  act(() => copy.focus());
  copy.remove();

  // The next step folds the card, because nothing in it is in use any more.
  turn.append(reply("c"));
  expect(turn.card("b").open).toBe(false);
});

test("an edit card stays open while one of its files holds the keyboard focus", () => {
  // Focus sits on the row of the second file of the newest step.
  const edit = reply("edit");
  (edit.message as AssistantMessage).content = [
    {
      type: "toolCall",
      id: "edit",
      name: "edit",
      arguments: { edits: [{ path: "a.ts" }, { path: "b.ts" }] },
    },
  ];
  const files = ["a.ts", "b.ts"].map((name) => ({ path: `/work/${name}`, diff: "+1|x" }));
  const result = {
    ...reply("edit-result"),
    message: {
      role: "toolResult",
      toolCallId: "edit",
      toolName: "edit",
      content: [],
      details: { perFileResults: files },
      isError: false,
      timestamp: 2,
    },
  } as MessageEntry;
  const turn = running([], { entries: [edit, result] });
  const row = turn
    .step("edit")
    .querySelectorAll<HTMLElement>("details.omp-edit-file > summary")[1]!;
  act(() => row.focus());

  // The next step arrives.
  turn.append(reply("next"));

  // The card keeps the focused row in sight.
  expect(document.activeElement).toBe(row);
  expect(turn.card("edit").open).toBe(true);

  // Focus on the card's own heading does not hold it, because the heading stays visible.
  act(() => turn.card("edit").querySelector<HTMLElement>("summary")!.focus());
  expect(turn.card("edit").open).toBe(false);
});

test("a new reply is typed from its first letter even beside its tool call, one already there is not", async () => {
  // A turn opened midway shows the reply it holds at once.
  const line = "I will check the tests before I change anything.";
  const turn = running([], { entries: [reply("old", line)] });
  const texts = () =>
    [...turn.container.querySelectorAll(".omp-message-body")].map((body) => body.textContent);
  expect(texts()[0]).toContain(line);

  // The next one arrives whole, together with the call it announces.
  const next = reply("new", line);
  const call = reply("call").message as AssistantMessage;
  (next.message as AssistantMessage).content.push(...call.content);
  turn.append(next);

  // Its call shows, while the text is not whole yet but is typed to its end.
  expect(turn.step("call")).not.toBeNull();
  expect(texts()[1]).not.toContain(line);
  await waitFor(() => expect(texts()[1]).toContain(line), { timeout: 3000 });
});

test("a thought that arrives whole with its answer is typed out, one already there is not", async () => {
  // A streaming turn that already shows one reply with its thought.
  const thinking = (id: string, thought: string, text: string): MessageEntry => {
    const entry = reply(id, text);
    const message = entry.message as AssistantMessage;

    return {
      ...entry,
      message: {
        ...message,
        content: [{ type: "thinking", thinking: thought }, ...message.content],
      },
    };
  };
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({ isStreaming: true, entries: [thinking("one", "Old thought", "Hi")] }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const texts = () =>
    [...container.querySelectorAll('[data-operation="thinking"]')].map((row) =>
      row.querySelector(".omp-thinking-body")?.textContent?.trim(),
    );
  expect(texts()).toEqual(["Old thought"]);

  // The new one starts with its label only, then is written to its end.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [thinking("two", "A whole new thought", "Yes")] },
    }),
  );

  // Only the old thought has text so far.
  expect(texts()).toEqual(["Old thought", undefined]);

  // Its answer starts only once the thought is written.
  const answer = () =>
    [...container.querySelectorAll(".omp-message-body")].at(-1)!.firstElementChild!.textContent;
  let startedEarly = false;
  await waitFor(() => {
    startedEarly ||= texts()[1] !== "A whole new thought" && answer()?.trim() !== "";
    expect(answer()?.trim()).toBe("Yes");
  });
  expect(startedEarly).toBe(false);
  expect(texts()).toEqual(["Old thought", "A whole new thought"]);
});

test("an answer that arrives whole with the end of its turn is typed out", async () => {
  // A streaming turn with one reply already shown.
  const store = new HostStore();
  const state = readySnapshot({ isStreaming: true, entries: [reply("old", "Hi")] });
  store.handleMessage({ kind: "snapshot", state });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const answer = () =>
    [...container.querySelectorAll(".omp-message-body")].at(-1)!.firstElementChild!.textContent;

  // One update brings the text, the end of the reply and the end of the turn.
  const text = "It means that something is running in that tab.";
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "streamingMessage", value: reply("new", text).message },
    });
    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: undefined } });
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [reply("new", text)] },
    });
    store.handleMessage({
      kind: "delta",
      delta: { kind: "streaming", value: false },
    });
  });

  // The answer is not shown whole at once, but is typed to its end.
  expect(answer()).not.toContain(text);
  await waitFor(() => expect(answer()).toContain(text), { timeout: 3000 });
});

test("closing a thought that is being typed lets its answer start", async () => {
  // A long thought arrives and starts to be typed.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({ isStreaming: true, entries: [reply("old", "Hi")] }),
  });
  const { container } = render(
    <Transcript store={store} density="comfortable" collapseThinking={false} />,
  );
  const thinking = { type: "thinking" as const, thinking: "A long thought. ".repeat(200).trim() };
  const stream = (content: AssistantMessage["content"]) =>
    act(() =>
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "streamingMessage",
          value: { ...(reply("live", "").message as AssistantMessage), content },
        },
      }),
    );
  stream([thinking]);

  // Only part of it is typed so far.
  const thought = () => container.querySelector(".omp-thinking-body")?.textContent?.trim();
  await waitFor(() => expect(thought()).toBeTruthy());
  expect(thought()!.length).toBeLessThan(thinking.thinking.length);

  // Closing it writes the rest at once, so an answer that arrives next has nothing to wait for.
  fireEvent.click(container.querySelector(".omp-thinking summary")!);

  // The whole thought is there at once.
  expect(thought()).toBe(thinking.thinking);
  stream([thinking, { type: "text", text: "Yes" }]);

  // The answer shows without delay.
  await waitFor(
    () =>
      expect(
        [...container.querySelectorAll(".omp-message-body")].at(-1)!.firstElementChild!.textContent,
      ).toContain("Yes"),
    { timeout: 300 },
  );

  // Opening it again replays nothing and shows it in full.
  const isFull = () =>
    container.querySelector<HTMLElement>(".omp-thinking-viewport")!.dataset.expanded;
  expect(isFull()).toBe("false");
  fireEvent.click(container.querySelector(".omp-thinking summary")!);

  // The thought is shown in full.
  expect(thought()).toBe(thinking.thinking);
  expect(isFull()).toBe("true");
});

test("consecutive thoughts share one block across messages", async () => {
  // A turn with no entries yet, and a way to make thought-only messages.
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

  // Two thoughts arrive in separate messages.
  turn.append(thought("one"), thought("two"), reply("a"));

  // Both are steps of one block.
  const blocks = turn.container.querySelectorAll('[data-operation="thinking"]');
  expect(blocks).toHaveLength(1);
  await waitFor(() => {
    const texts = [...blocks[0]!.querySelectorAll(".omp-thought-step")].map((step) =>
      step.textContent!.trim(),
    );
    expect(texts).toEqual(["Thought one", "Thought two"]);
  });
});
