// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { HostDelta } from "../protocol/host-state";
import type { RpcAvailableSlashCommand, RpcCommand } from "../protocol/omp";
import type { ConversationMessage } from "../protocol/webview-messages";
import { PromptQueue } from "./prompt-queue";

/**
 * Builds a queue whose connection, streaming, and delivery state the test controls.
 *
 * @param options overrides for the queue's connection signals and command catalog
 * @returns the queue and the records it produced
 */
function buildQueue(
  options: { isStreaming?: boolean; fail?: unknown; commands?: RpcAvailableSlashCommand[] } = {},
) {
  const sent: (Extract<RpcCommand, { type: "prompt" }> & { id: string })[] = [];
  const deltas: HostDelta[] = [];
  const outbound: ConversationMessage[] = [];
  let streaming = options.isStreaming ?? false;
  let aborts = 0;
  const queue = new PromptQueue(
    async (command) => {
      sent.push(command);
      if (options.fail !== undefined) {
        throw options.fail;
      }

      return { agentInvoked: false };
    },
    () => true,
    () => streaming,
    () => false,
    async () => {
      aborts++;
    },
    (delta) => deltas.push(delta),
    (message) => outbound.push(message),
    () => options.commands ?? [],
  );

  return {
    queue,
    sent,
    deltas,
    outbound,
    aborts: () => aborts,
    stopStreaming: () => {
      streaming = false;
    },
  };
}

test("queues a follow-up while a turn runs and sends it only at a turn boundary", async () => {
  const { queue, sent, deltas } = buildQueue({ isStreaming: true });

  await queue.submit({ kind: "prompt", text: "follow up", echoId: "echo-1" });

  expect(sent).toEqual([]);
  expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["follow up"]);
  expect(deltas).toContainEqual({
    kind: "pendingQueue",
    value: [{ id: queue.snapshot()[0]!.id, text: "follow up" }],
  });
});

test.each([
  ["/advisor on", false],
  ["/advisor on", true],
  ["/force:read inspect this", false],
  ["/force:read inspect this", true],
] as const)(
  "sends builtin %p at once during a turn without stopping it (steer: %p)",
  async (text, steer) => {
    const { queue, sent, aborts } = buildQueue({
      isStreaming: true,
      commands: [
        { name: "advisor", source: "builtin" },
        { name: "force", aliases: ["force:"], source: "builtin" },
      ],
    });

    await queue.submit({ kind: "prompt", text, steer });

    // A prompt the command passes on keeps the submission's steer or follow-up behaviour.
    expect(sent.map(({ message, streamingBehavior }) => ({ message, streamingBehavior }))).toEqual([
      { message: text, streamingBehavior: steer ? "steer" : "followUp" },
    ]);
    expect(queue.snapshot()).toEqual([]);
    expect(aborts()).toBe(0);
  },
);

test("queues a non-builtin command during a turn", async () => {
  const { queue, sent } = buildQueue({
    isStreaming: true,
    commands: [{ name: "skill:review", source: "skill" }],
  });

  await queue.submit({ kind: "prompt", text: "/skill:review" });

  expect(sent).toEqual([]);
  expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["/skill:review"]);
});

test("settles an optimistic echo once the CLI admits the prompt and its user row arrives", async () => {
  const { queue, outbound } = buildQueue();

  const delivered = queue.sendPrompt(
    { id: "prompt-1", type: "prompt", message: "hello" },
    "echo-1",
  );
  queue.noteUserRow();
  await delivered;

  expect(outbound).toEqual([{ kind: "promptSettled", echoId: "echo-1" }]);
  expect(queue.hasPendingEchoes()).toBe(false);
});

test("keeps a rejected follow-up at the head of the queue", async () => {
  const failure = new Error("CLI refused the prompt");
  const { queue, deltas } = buildQueue({ isStreaming: true, fail: failure });

  await queue.submit({ kind: "prompt", text: "first" });
  await queue.submit({ kind: "prompt", text: "second" });
  queue.flushNext();
  await Promise.resolve();
  await Promise.resolve();

  expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["first", "second"]);
  expect(deltas.at(-1)).toEqual({
    kind: "pendingQueue",
    value: queue.snapshot(),
  });
});
