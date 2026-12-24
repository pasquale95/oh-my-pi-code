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
  options: {
    isStreaming?: boolean;
    fail?: unknown;
    commands?: RpcAvailableSlashCommand[];
    shortcuts?: string[];
    resumeFail?: unknown;
    // Replaces the default answer to each resume, so a test can settle resumes out of order.
    resumeWith?: () => Promise<void>;
    // What get_state reports as isSettled when the queue confirms a settle.
    settled?: boolean;
    loopState?: () => "waiting" | "running" | "paused" | undefined;
    isGoalActive?: boolean;
  } = {},
) {
  const sent: (Extract<RpcCommand, { type: "prompt" }> & { id: string })[] = [];
  const deltas: HostDelta[] = [];
  const outbound: ConversationMessage[] = [];
  let streaming = options.isStreaming ?? false;
  let aborts = 0;
  // Whether the steering window held each resume, so the aborted turn's agent_end flushed nothing.
  const resumes: { steering: boolean }[] = [];
  const queue: PromptQueue = new PromptQueue(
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
    // An abort ends the running turn, as omp's abort does.
    async () => {
      aborts++;
      streaming = false;
    },
    (delta) => deltas.push(delta),
    (message) => outbound.push(message),
    () => options.commands ?? [],
    // omp's resume aborts a running turn before it continues.
    async () => {
      resumes.push({ steering: queue.isSteering() });
      streaming = false;
      if (options.resumeWith !== undefined) {
        return options.resumeWith();
      }
      if (options.resumeFail !== undefined) {
        throw options.resumeFail;
      }
    },
    () => options.shortcuts ?? [".", "c"],
    async () => options.settled ?? true,
    () => options.loopState?.(),
    () => options.isGoalActive ?? false,
  );

  return {
    queue,
    sent,
    deltas,
    outbound,
    resumes,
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

test.each([
  ["running", 0],
  ["waiting", 0],
  ["paused", 0],
  [undefined, 1],
] as const)("steers typed and queued text (loop: %p) with %p aborts", async (loop, count) => {
  // An abort would make omp forget a running loop's prompt, or report a pause nobody asked for.
  const loopState = () => loop;
  const typed = buildQueue({ isStreaming: true, loopState });
  await typed.queue.submit({ kind: "prompt", text: "look here", steer: true });
  expect(typed.aborts()).toBe(count);
  expect(typed.sent).toMatchObject([{ message: "look here", streamingBehavior: "steer" }]);

  // A queued message steered from its row follows the same rule.
  const queued = buildQueue({ isStreaming: true, loopState });
  await queued.queue.submit({ kind: "prompt", text: "and here" });
  await queued.queue.steer(queued.queue.snapshot()[0]!.id);
  expect(queued.aborts()).toBe(count);
  expect(queued.sent).toMatchObject([{ message: "and here", streamingBehavior: "steer" }]);
  expect(queued.queue.snapshot()).toEqual([]);
});

test("a steer joins the turn of an active goal, because an abort would pause the goal", async () => {
  const { queue, sent, aborts } = buildQueue({ isStreaming: true, isGoalActive: true });

  await queue.submit({ kind: "prompt", text: "look here", steer: true });

  expect(aborts()).toBe(0);
  expect(sent).toMatchObject([{ message: "look here", streamingBehavior: "steer" }]);
});

test.each(["waiting", "paused"] as const)(
  "a %s loop holds follow-ups, also behind a queued command that starts no turn",
  async (held) => {
    // Every delivery in this harness is a local command, so each one advances the next.
    let loop: "running" | "waiting" | "paused" | undefined = "running";
    const settleDeliveries = async () => {
      for (let tick = 0; tick < 10; tick++) {
        await Promise.resolve();
      }
    };
    const { queue, sent, stopStreaming } = buildQueue({ isStreaming: true, loopState: () => loop });
    for (const text of ["/local", "first", "second"]) {
      await queue.submit({ kind: "prompt", text });
    }
    stopStreaming();

    // The loop loses its prompt while the local command runs, so its end delivers nothing more.
    queue.flushNext();
    loop = held;
    await settleDeliveries();
    queue.flushNext();
    expect(sent.map((prompt) => prompt.message)).toEqual(["/local"]);
    expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["first", "second"]);

    // A new prompt goes past the held ones, and ending the loop delivers them in order.
    await queue.submit({ kind: "prompt", text: "new prompt" });
    loop = undefined;
    queue.releaseHeld();
    await settleDeliveries();
    expect(sent.map((prompt) => prompt.message)).toEqual([
      "/local",
      "new prompt",
      "first",
      "second",
    ]);
  },
);

test("a held follow-up stays while a turn runs after the loop ended", async () => {
  const { queue, sent } = buildQueue({ isStreaming: true });
  await queue.submit({ kind: "prompt", text: "first" });

  // The running turn's own end delivers it.
  queue.releaseHeld();
  expect(sent).toEqual([]);
});

test("delivers queued follow-ups after a steer fails once its abort ended the turn", async () => {
  const failure = new Error("CLI refused the steer");
  const { queue, sent } = buildQueue({ isStreaming: true, fail: failure });
  await queue.submit({ kind: "prompt", text: "queued" });

  // The abort's agent_end arrived during the handoff, so only the failed steer can advance the queue.
  await expect(queue.submit({ kind: "prompt", text: "now", steer: true })).rejects.toThrow(failure);

  expect(queue.isSteering()).toBe(false);
  expect(sent.map(({ message }) => message)).toEqual(["now", "queued"]);
});

test("resumes the agent for a continue shortcut and settles its echo", async () => {
  const { queue, sent, outbound, resumes } = buildQueue();

  await queue.submit({ kind: "prompt", text: ".", echoId: "echo-1" });

  expect(resumes).toHaveLength(1);
  expect(sent).toEqual([]);
  expect(outbound).toEqual([{ kind: "promptSettled", echoId: "echo-1" }]);
});

test("keeps queued follow-ups for the continued run when a shortcut interrupts a turn", async () => {
  const { queue, sent, resumes } = buildQueue({ isStreaming: true });
  await queue.submit({ kind: "prompt", text: "queued" });

  await queue.submit({ kind: "prompt", text: "c" });

  // The aborted turn's agent_end saw the steering window and left the queue alone.
  expect(resumes).toEqual([{ steering: true }]);
  expect(queue.isSteering()).toBe(false);
  expect(sent).toEqual([]);
  expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["queued"]);
});

test("delivers one queued follow-up when omp settles after a resume that started no run", async () => {
  const { queue, sent } = buildQueue({ isStreaming: true });
  await queue.submit({ kind: "prompt", text: "first" });
  await queue.submit({ kind: "prompt", text: "second" });
  await queue.submit({ kind: "prompt", text: "." });

  // omp admitted the resume, then skipped its run, so session_settled is the only boundary.
  queue.noteSettled();
  queue.noteSettled();

  expect(sent.map(({ message }) => message)).toEqual(["first"]);
  expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["second"]);
});

test("leaves queued follow-ups to the continued run's agent_end once it starts", async () => {
  const { queue, sent } = buildQueue({ isStreaming: true });
  await queue.submit({ kind: "prompt", text: "queued" });
  await queue.submit({ kind: "prompt", text: "." });

  queue.noteRunStarted();
  queue.noteSettled();

  expect(sent).toEqual([]);
});

test("delivers queued follow-ups when a continue shortcut fails to resume", async () => {
  const failure = new Error("Nothing to resume");
  const { queue, sent } = buildQueue({ isStreaming: true, resumeFail: failure });
  await queue.submit({ kind: "prompt", text: "queued" });

  await expect(queue.submit({ kind: "prompt", text: "." })).rejects.toThrow(failure);

  expect(queue.isSteering()).toBe(false);
  expect(sent.map(({ message }) => message)).toEqual(["queued"]);
});

test.each([
  ["text with images", ".", [{ type: "image", data: "aGk=", mimeType: "image/png" }], undefined],
  ["text that is not a shortcut", "continue", undefined, undefined],
  ["shortcuts turned off in omp", ".", undefined, []],
] as const)("sends %s as a prompt", async (_case, text, images, shortcuts) => {
  const { queue, sent, resumes } = buildQueue({ shortcuts: shortcuts && [...shortcuts] });

  await queue.submit({ kind: "prompt", text, images: images && [...images] });

  expect(resumes).toEqual([]);
  expect(sent.map(({ message }) => message)).toEqual([text]);
});

test("delivers queued follow-ups when an earlier resume fails after a later one omp never ran", async () => {
  const replies: ReturnType<typeof Promise.withResolvers<void>>[] = [];
  const { queue, sent } = buildQueue({
    isStreaming: true,
    resumeWith: () => {
      const reply = Promise.withResolvers<void>();
      replies.push(reply);
      return reply.promise;
    },
  });
  await queue.submit({ kind: "prompt", text: "queued" });
  const first = queue.submit({ kind: "prompt", text: "." });
  const second = queue.submit({ kind: "prompt", text: "." });
  await Promise.resolve();

  // The first resume fails while the second still holds the steering window.
  replies[0]!.reject(new Error("Nothing to resume"));
  await expect(first).rejects.toThrow("Nothing to resume");
  expect(sent).toEqual([]);

  // omp admits the second resume, skips its run and settles.
  replies[1]!.resolve();
  await second;
  queue.noteSettled();

  expect(sent.map(({ message }) => message)).toEqual(["queued"]);
});

test.each([
  [true, ["queued"]],
  [false, []],
] as const)(
  "confirms a settle that arrived with the resume acknowledgement (settled: %p)",
  async (settled, delivered) => {
    const reply = Promise.withResolvers<void>();
    const { queue, sent } = buildQueue({
      isStreaming: true,
      settled,
      resumeWith: () => reply.promise,
    });
    await queue.submit({ kind: "prompt", text: "queued" });
    const resumed = queue.submit({ kind: "prompt", text: "." });
    await Promise.resolve();

    // One stdout chunk: the acknowledgement and session_settled dispatch before the resume continues.
    reply.resolve();
    queue.noteSettled();
    await resumed;

    expect(sent.map(({ message }) => message)).toEqual([...delivered]);
  },
);

test("delivers queued follow-ups when the continued run ends in the acknowledgement's chunk", async () => {
  const reply = Promise.withResolvers<void>();
  const { queue, sent } = buildQueue({ isStreaming: true, resumeWith: () => reply.promise });
  await queue.submit({ kind: "prompt", text: "queued" });
  const resumed = queue.submit({ kind: "prompt", text: "." });
  await Promise.resolve();

  // One stdout chunk: acknowledgement, agent_start, yielded agent_end held by the guard, session_settled.
  reply.resolve();
  queue.noteRunStarted();
  queue.noteHeldRunEnd();
  queue.noteSettled();
  await resumed;

  expect(sent.map(({ message }) => message)).toEqual(["queued"]);
});

test("queues a follow-up sent during a resume handoff behind the follow-ups it holds", async () => {
  const reply = Promise.withResolvers<void>();
  const { queue, sent } = buildQueue({ isStreaming: true, resumeWith: () => reply.promise });
  await queue.submit({ kind: "prompt", text: "first" });
  const resumed = queue.submit({ kind: "prompt", text: "." });
  await Promise.resolve();

  // The aborted turn has ended, so nothing streams until the continuation starts.
  await queue.submit({ kind: "prompt", text: "second" });
  reply.resolve();
  await resumed;

  expect(sent).toEqual([]);
  expect(queue.snapshot().map((prompt) => prompt.text)).toEqual(["first", "second"]);
});
