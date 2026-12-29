// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { AssistantMessage, MessageEntry } from "../../../protocol/omp";
import { HostStore } from "../../state/store";
import { Transcript } from "./Transcript";

/** Creates a complete assistant preview for streaming and finalization checks. */
function assistant(text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    model: "test",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } },
    stopReason: "stop",
    timestamp: 1,
  };
}

const BASE_SNAPSHOT = readySnapshot({ isStreaming: true });

/** Wraps a message in a stable authoritative history entry. */
function entry(message: MessageEntry["message"], id: string): MessageEntry {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: new Date(message.timestamp).toISOString(),
    message,
  };
}

test("streaming text does not revisit completed messages", () => {
  // Count real history reads, including grouping and row rendering, without replacing components.
  let historyReads = 0;
  const entries: MessageEntry[] = Array.from({ length: 300 }, (_, index) => {
    const message = { role: "user" as const, content: `Prompt ${index}`, timestamp: index };
    return {
      type: "message",
      id: `entry-${index}`,
      parentId: null,
      timestamp: new Date(index).toISOString(),
      get message() {
        historyReads++;
        return message;
      },
    };
  });
  const snapshot = { ...BASE_SNAPSHOT, entries, streamingMessage: assistant("Starting") };
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  historyReads = 0;

  // Each update must change the visible reply without touching completed history.
  for (let index = 0; index < 10; index++) {
    act(() => {
      store.handleMessage({
        kind: "delta",
        delta: { kind: "streamingMessage", value: assistant(`Word ${index}`) },
      });
    });
  }
  expect(view.getByText("Word 9")).toBeTruthy();
  expect(historyReads).toBe(0);
});

test("a trailing message without operations leaves the last operation as the last flow child", () => {
  // The turn drops its trailing gap on the last flow child, so an empty assistant reply must not render a row after it.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...BASE_SNAPSHOT,
      isStreaming: false,
      entries: [
        entry({ role: "user", content: "Prompt", timestamp: 1 }, "prompt"),
        entry(assistant("Answer"), "answer"),
        entry(assistant(""), "empty"),
      ],
    },
  });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);

  const flow = view.container.querySelector(".omp-turn-flow")!;
  expect(flow.lastElementChild?.lastElementChild?.textContent).toContain("Answer");
  expect(flow.querySelectorAll("[data-role='assistant']")).toHaveLength(1);
});

test("a tool update renders its row without rendering an unrelated tool row", () => {
  // Reading stopReason happens in assistant rendering, not in history indexing or selection.
  const reads = { first: 0, second: 0 };
  const messages = (["first", "second"] as const).map((id) => ({
    ...assistant(""),
    content: [
      { type: "toolCall" as const, id, name: "bash", arguments: { command: `printf ${id}` } },
    ],
    get stopReason() {
      reads[id]++;
      return "toolUse" as const;
    },
  }));
  const first = { toolCallId: "first", name: "bash", args: { command: "printf first" } };
  const second = { toolCallId: "second", name: "bash", args: { command: "printf second" } };
  const snapshot: HostSnapshot = {
    ...BASE_SNAPSHOT,
    entries: [
      entry({ role: "user", content: "Run both", timestamp: 0 }, "prompt"),
      ...messages.map((message, index) => entry(message, `tool-${index}`)),
    ],
    activeTools: [first, second],
  };
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  reads.first = 0;
  reads.second = 0;

  // Preserve the unaffected call and change only the second call's actual output.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "activeTools",
        value: [first, { ...second, partialResult: "second output" }],
      },
    });
  });
  expect(
    view.container
      .querySelector('[data-tool-call-id="second"] .omp-tool-output')
      ?.hasAttribute("hidden"),
  ).toBe(false);
  expect(view.getByRole("button", { name: "Open output in editor" })).toBeTruthy();
  expect(reads.first).toBe(0);
  expect(reads.second).toBeGreaterThan(0);
});

test("a tool update does not render a prompt the user can branch from", () => {
  // Reading content happens only when the prompt row renders, not in grouping or selection.
  let promptReads = 0;
  const prompt = {
    role: "user" as const,
    timestamp: 0,
    get content() {
      promptReads++;
      return "Run it";
    },
  };
  const call = { type: "toolCall" as const, id: "run", name: "bash", arguments: {} };
  const tool = { toolCallId: "run", name: "bash", args: {} };
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...BASE_SNAPSHOT,
      entries: [entry(prompt, "prompt"), entry({ ...assistant(""), content: [call] }, "call")],
      branchableEntryIds: ["prompt"],
      activeTools: [tool],
    },
  });
  render(<Transcript store={store} density="comfortable" collapseThinking />);
  promptReads = 0;

  // Stream partial output into the running call.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "activeTools", value: [{ ...tool, partialResult: "output" }] },
    });
  });

  // The prompt keeps its memoized row because its branch control did not change.
  expect(promptReads).toBe(0);
});

test("text-first streamed reasoning keeps its disclosure through finalization and another turn", async () => {
  // A tool added after reasoning must not change the original live row's identity.
  const store = new HostStore();
  const prompt = entry({ role: "user", content: "Inspect", timestamp: 0 }, "prompt");
  const initial: AssistantMessage = {
    ...assistant(""),
    content: [{ type: "thinking", thinking: "Inspecting the source" }],
  };
  const snapshot: HostSnapshot = { ...BASE_SNAPSHOT, entries: [prompt], streamingMessage: initial };
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking={false} />);
  const disclosure = view.container.querySelector<HTMLDetailsElement>(".omp-thinking")!;
  disclosure.open = false;

  // A tool call joins the reply after the reader closed the thought.
  const final: AssistantMessage = {
    ...initial,
    timestamp: 2,
    content: [
      ...initial.content,
      { type: "toolCall", id: "inspect", name: "bash", arguments: { command: "pwd" } },
    ],
  };
  act(() => {
    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: final } });
  });

  // The same disclosure stays, still closed.
  expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);
  expect(disclosure.open).toBe(false);
  const completed = entry({ ...final, timestamp: 3 }, "completed");
  const following = entry(
    { ...assistant("A separate completed reply"), timestamp: 3 },
    "following",
  );

  // Hosts can append the authoritative entry before clearing the preview.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [completed, following] },
    });
  });

  // The tool shows once and the thought keeps its state.
  expect(view.container.querySelectorAll('[data-tool-call-id="inspect"]')).toHaveLength(1);
  expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);
  expect(disclosure.open).toBe(false);
  expect(await view.findByText("A separate completed reply")).toBeTruthy();

  // Coalescing can omit the empty preview between consecutive assistant messages.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "streamingMessage",
        value: { ...assistant("A new live reply"), timestamp: 3 },
      },
    });
  });

  // The new reply shows beside the untouched disclosure.
  expect(await view.findByText("A new live reply")).toBeTruthy();
  expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);

  // Moving the completed turn into history must retain the same DOM and local state.
  act(() => {
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "entriesAppended",
        entries: [entry({ role: "user", content: "Continue", timestamp: 2 }, "next")],
      },
    });
    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: undefined } });
  });

  // The disclosure is the same element and still closed.
  expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);
  expect(disclosure.open).toBe(false);
});

test("a replacement transcript starts its own live row instead of completing the old preview", () => {
  // Replace a live conversation with longer history and a different live reply.
  const store = new HostStore();
  const snapshot = { ...BASE_SNAPSHOT, streamingMessage: assistant("Old preview") };
  store.handleMessage({ kind: "snapshot", state: snapshot });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  const replacement: HostSnapshot = {
    ...snapshot,
    entries: [entry(assistant("Restored history"), "restored")],
    streamingMessage: assistant("Replacement preview"),
  };
  act(() => {
    store.handleMessage({ kind: "snapshot", state: replacement });
  });

  // Restored entries cannot consume the replacement's current preview identity.
  expect(view.queryByText("Old preview")).toBeNull();
  expect(view.getByText("Restored history")).toBeTruthy();
  expect(view.getByText("Replacement preview")).toBeTruthy();
});

test("a cleared preview keeps its disclosure mounted until the completion arrives", () => {
  // The host sends the clear and append as separate messages, not one React update.
  const store = new HostStore();
  const preview: AssistantMessage = {
    ...assistant(""),
    content: [{ type: "thinking", thinking: "Keep this disclosure" }],
  };
  store.handleMessage({ kind: "snapshot", state: { ...BASE_SNAPSHOT, streamingMessage: preview } });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking={false} />);
  const disclosure = view.container.querySelector<HTMLDetailsElement>(".omp-thinking")!;
  disclosure.open = false;

  // A render between protocol messages must not remove the current preview.
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "streamingMessage", value: undefined },
    }),
  );
  expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [entry(preview, "completed")] },
    }),
  );
  expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);
  expect(disclosure.open).toBe(false);
  expect(view.container.querySelectorAll(".omp-thinking")).toHaveLength(1);
});

test("a stopped turn discards a cleared preview when no completion arrives", () => {
  // Only an active protocol handoff may retain a preview that the host has cleared.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: {
      ...BASE_SNAPSHOT,
      entries: [entry(assistant("Earlier answer"), "earlier")],
      streamingMessage: assistant("Unfinished preview"),
    },
  });
  const view = render(<Transcript store={store} density="comfortable" collapseThinking />);
  act(() =>
    store.handleMessage({
      kind: "delta",
      delta: { kind: "streamingMessage", value: undefined },
    }),
  );
  expect(view.getByText("Unfinished preview")).toBeTruthy();

  // A terminal turn must not leave presentation-only content in the conversation.
  act(() => store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: false } }));
  expect(view.queryByText("Unfinished preview")).toBeNull();
  expect(view.getByText("Earlier answer")).toBeTruthy();
});

for (const separateRenders of [false, true]) {
  test(`settling a prompt echo preserves reply disclosure with ${separateRenders ? "separate" : "batched"} completion updates`, () => {
    // Keep an authoritative prompt and its pending echo when the preview starts.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        isStreaming: false,
        entries: [entry(assistant("Earlier answer"), "earlier")],
      },
    });
    const view = render(
      <Transcript store={store} density="comfortable" collapseThinking={false} />,
    );
    act(() => store.sendIntent({ kind: "prompt", text: "Inspect" }));
    const echoId = store.getSnapshot()!.entries.at(-1)!.id;
    const preview: AssistantMessage = {
      ...assistant(""),
      content: [
        { type: "thinking", thinking: "Inspecting the source" },
        { type: "toolCall", id: "inspect", name: "bash", arguments: { command: "pwd" } },
      ],
    };
    act(() => {
      store.handleMessage({
        kind: "delta",
        delta: {
          kind: "entriesAppended",
          entries: [entry({ role: "user", content: "Inspect", timestamp: 0 }, "prompt")],
        },
      });
      store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
      store.handleMessage({
        kind: "delta",
        delta: { kind: "streamingMessage", value: preview },
      });
    });

    // Retiring the echo shifts indexes without ending the live assistant reply.
    act(() => store.handleMessage({ kind: "promptSettled", echoId }));
    const disclosure = view.container.querySelector<HTMLDetailsElement>(".omp-thinking")!;
    disclosure.open = false;
    act(() => {
      store.handleMessage({
        kind: "delta",
        delta: { kind: "streamingMessage", value: undefined },
      });
      if (!separateRenders) {
        store.handleMessage({
          kind: "delta",
          delta: { kind: "entriesAppended", entries: [entry(preview, "completed")] },
        });
      }
    });
    if (separateRenders) {
      act(() =>
        store.handleMessage({
          kind: "delta",
          delta: { kind: "entriesAppended", entries: [entry(preview, "completed")] },
        }),
      );
    }

    // Completion must reuse the disclosure and render the tool only once.
    expect(view.container.querySelector(".omp-thinking")).toBe(disclosure);
    expect(disclosure.open).toBe(false);
    expect(view.container.querySelectorAll(".omp-thinking")).toHaveLength(1);
    expect(view.container.querySelectorAll('[data-tool-call-id="inspect"]')).toHaveLength(1);
    expect(view.getByText("Earlier answer")).toBeTruthy();
  });
}
