// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import { expect, test } from "bun:test";
import { btwTopic, settledSession } from "../../test/fixtures/host-state";
import type { HostDelta } from "../protocol/host-state";
import { ApprovalRouter } from "./approval-router";
import { BtwStore } from "./btw-store";
import { PendingRequests } from "./pending-requests";
import { PromptQueue } from "./prompt-queue";
import { SessionCommands } from "./session-commands";
import { SessionEventRouter } from "./session-event-router";
import { SubagentStore } from "./subagent-store";
import { TranscriptStore } from "./transcript-store";

/**
 * Builds a complete upstream assistant message for lifecycle frames.
 *
 * @param text the assistant text content
 * @returns the generated agent message shape
 */
function assistantMessage(text: string): Extract<AgentMessage, { role: "assistant" }> {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: "openai-completions",
    provider: "openai",
    model: "test-model",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: 0,
  };
}

/**
 * Builds a router over inert collaborators and records what it publishes.
 *
 * @param sent prompts the queue delivered
 * @param hostTools host tool handler used by the router
 * @param hostUris host URI handler used by the router
 * @param readState supplies the CLI's current authoritative session state
 * @param resume answers the queue's resume command; given, the queue is ready and follows the router's streaming
 * @returns the router, transcript, published deltas, and sent responses
 */
function buildRouter(
  sent: { message: string }[] = [],
  hostTools = { definitions: () => [], handle: async () => ({ content: [] }) } as never,
  hostUris = { schemes: () => [], handle: async () => ({ type: "host_uri_result" }) } as never,
  readState = () => settledSession(),
  resume?: () => Promise<void>,
  isReady = resume !== undefined,
) {
  const deltas: HostDelta[] = [];
  const responses: unknown[] = [];
  const transcript = new TranscriptStore();
  const commands = new SessionCommands(
    { send: async () => readState() } as never,
    () => false,
    (delta) => deltas.push(delta),
    async () => {},
  );
  const queue = new PromptQueue(
    async (command) => {
      sent.push({ message: command.message });
      return { agentInvoked: false };
    },
    () => isReady,
    (): boolean => isReady && router.isStreaming(),
    () => !isReady,
    async () => {},
    (delta) => deltas.push(delta),
    () => {},
    () => [],
    resume ?? (async () => {}),
    () => [".", "c"],
    async () => true,
    () => commands.sessionState?.loop?.state,
    () => false,
  );
  const subagents = new SubagentStore((delta) => deltas.push(delta));
  const logger = { child: () => ({}) as never, warn: () => {} } as never;
  const btw = new BtwStore((delta) => deltas.push(delta), logger);
  const errors: string[] = [];
  const pendingRequests = new PendingRequests(
    new ApprovalRouter(),
    () => {},
    (delta) => deltas.push(delta),
    () => {},
  );
  const router = new SessionEventRouter(
    { sendResponse: (response: unknown) => responses.push(response) } as never,
    transcript,
    queue,
    commands,
    subagents,
    btw,
    pendingRequests,
    hostTools,
    hostUris,
    () => false,
    () => {},
    (delta) => deltas.push(delta),
    logger,
    { info: () => {}, warn: () => {}, error: (message: string) => errors.push(message) },
    () => {},
    () => {},
  );

  return { router, transcript, deltas, commands, responses, btw, errors, queue };
}

test("delivers a queued follow-up when the continued run ends in the resume acknowledgement's chunk", async () => {
  const reply = Promise.withResolvers<void>();
  const sent: { message: string }[] = [];
  const { router, queue } = buildRouter(sent, undefined, undefined, undefined, () => reply.promise);
  router.handle({ type: "agent_start" });
  await queue.submit({ kind: "prompt", text: "queued" });
  const resumed = queue.submit({ kind: "prompt", text: "." });
  await Promise.resolve();

  // omp aborts the running turn; its agent_end must not deliver the queue into the continuation.
  router.handle({ type: "agent_end" });
  expect(sent).toEqual([]);

  // One stdout chunk: acknowledgement, then the whole continued run and the settle.
  reply.resolve();
  router.handle({ type: "agent_start" });
  router.handle({ type: "agent_end" });
  router.handle({ type: "session_settled" });
  await resumed;

  expect(sent).toEqual([{ message: "queued" }]);
});

test("agent_start and a terminal agent_end publish the streaming edge", () => {
  const { router, deltas } = buildRouter();

  router.handle({ type: "agent_start" });
  router.handle({ type: "agent_end" });

  expect(router.isStreaming()).toBe(false);
  expect(deltas.filter((delta) => delta.kind === "streaming")).toEqual([
    { kind: "streaming", value: true },
    { kind: "streaming", value: false },
  ]);
});

test("a non-terminal agent_end is a pause, not a turn boundary", () => {
  const { router, deltas } = buildRouter();

  router.handle({ type: "agent_end", isTerminal: false });

  expect(router.isStreaming()).toBe(false);
  expect(deltas).toEqual([{ kind: "streaming", value: false }]);
});

test("context usage follows completed messages while the agent keeps running", async () => {
  // Start with an old context snapshot and let the CLI report newer usage.
  let tokens = 16_000;
  const { router, commands, deltas } = buildRouter(undefined, undefined, undefined, () =>
    settledSession({
      contextUsage: { tokens, contextWindow: 1_000_000, percent: tokens / 10_000 },
    }),
  );
  await commands.refresh();
  router.handle({ type: "agent_start" });

  // Streaming previews keep the previous usage until the message completes.
  tokens = 50_000;
  const message = assistantMessage("Continuing with tools");
  router.handle({ type: "message_start", message });
  await Promise.resolve();
  expect(commands.sessionState?.contextUsage?.tokens).toBe(16_000);
  router.handle({ type: "message_end", message });
  await Promise.resolve();
  await Promise.resolve();
  expect(commands.sessionState?.contextUsage?.tokens).toBe(50_000);
  expect(router.isStreaming()).toBe(true);

  // A later reply publishes fresh CLI usage without an agent-end event or reload.
  tokens = 250_000;
  router.handle({ type: "message_end", message: assistantMessage("Still working") });
  await Promise.resolve();
  await Promise.resolve();
  expect(deltas.filter((delta) => delta.kind === "sessionState").at(-1)).toMatchObject({
    kind: "sessionState",
    value: { contextUsage: { tokens: 250_000, percent: 25 } },
  });
  expect(router.isStreaming()).toBe(true);
});

test("a changed model reads the state again, so an advisor that found its model shows it", async () => {
  // Arrange: a router whose state reads succeed.
  const { router, deltas } = buildRouter();

  // Act: omp reports a changed model without its new state.
  router.handle({ type: "model_changed" } as never);
  await Promise.resolve();
  await Promise.resolve();

  // Assert: the fresh state is published.
  expect(deltas.some((delta) => delta.kind === "sessionState")).toBe(true);
});

test("a finished Todo call that changes the plan reads it again; views and other tools do not", async () => {
  // omp publishes no state frame for a changed plan.
  const { router, deltas } = buildRouter();
  const end = (toolName: string, isError = false, op = "done") =>
    router.handle({
      type: "tool_execution_end",
      toolCallId: `${toolName}-1`,
      toolName,
      result: { content: [], details: { op } },
      isError,
    } as never);

  // Only a successful Todo call that changes the plan publishes fresh session state.
  end("read");
  end("todo", true);
  end("todo", false, "view");
  await Promise.resolve();
  expect(deltas.some((delta) => delta.kind === "sessionState")).toBe(false);
  end("todo");
  await Promise.resolve();
  await Promise.resolve();
  expect(deltas.some((delta) => delta.kind === "sessionState")).toBe(true);
});

test("a finished propose call reads the state, so an approved plan clears the Plan switch", async () => {
  // omp leaves plan mode on approval without a reply or state frame.
  let planning = true;
  const { router, commands } = buildRouter([], undefined, undefined, () => ({
    ...settledSession(),
    isStreaming: true,
    planModeEnabled: planning,
  }));
  await commands.refresh();
  expect(commands.activeModeToggles).toContain("plan");

  // The approval reply ends plan mode; the call's end reads the state before any message ends.
  planning = false;
  router.handle({
    type: "tool_execution_end",
    toolCallId: "propose-1",
    toolName: "propose",
    result: { content: [] },
    isError: false,
  } as never);
  await Promise.resolve();
  await Promise.resolve();
  expect(commands.activeModeToggles).not.toContain("plan");
});

test("a bash call that ran propose reads the state; other bash calls do not", async () => {
  // Arrange: plan mode on, in a session where the model runs propose through bash.
  let planning = true;
  const { router, commands } = buildRouter([], undefined, undefined, () => ({
    ...settledSession(),
    planModeEnabled: planning,
  }));
  await commands.refresh();
  const bashEnd = (toolCommands: unknown[], isError = false) =>
    router.handle({
      type: "tool_execution_end",
      toolCallId: "bash-1",
      toolName: "bash",
      result: { content: [], details: { toolCommands } },
      isError,
    } as never);

  // Act: a plain bash call, a help request and a failed propose finish, then an approved
  // propose whose later shell command fails the bash call.
  planning = false;
  bashEnd([]);
  bashEnd([{ tool: "propose", mode: "help", exitCode: 0 }]);
  bashEnd([{ tool: "propose", mode: "execute", exitCode: 1 }]);
  await Promise.resolve();
  await Promise.resolve();
  const before = [...commands.activeModeToggles];
  bashEnd([{ tool: "propose", mode: "execute", exitCode: 0 }], true);
  await Promise.resolve();
  await Promise.resolve();

  // Assert: only the successful propose read the state and cleared the switch.
  expect(before).toContain("plan");
  expect(commands.activeModeToggles).not.toContain("plan");
});

test("a todo_updated frame replaces the plan in the session state", async () => {
  // Start from a state with no plan.
  const { router, commands } = buildRouter(undefined, undefined, undefined, () => settledSession());
  await commands.refresh();

  // An eval cell changed the plan; the frame carries all of it.
  const todoPhases = [{ name: "Build", tasks: [{ content: "Ship", status: "pending" as const }] }];
  router.handle({ type: "todo_updated", phases: todoPhases });

  expect(commands.sessionState?.todoPhases).toEqual(todoPhases);
});

test("a loop_updated frame replaces the loop in the session state, and null ends it", async () => {
  // Start from a state with no loop.
  const { router, commands } = buildRouter(undefined, undefined, undefined, () => settledSession());
  await commands.refresh();

  // The loop runs, then ends.
  const loop = {
    state: "running" as const,
    limit: { kind: "iterations" as const, initial: 3, remaining: 2 },
  };
  router.handle({ type: "loop_updated", loop });
  expect(commands.sessionState?.loop).toEqual(loop);
  router.handle({ type: "loop_updated", loop: null });
  expect(commands.sessionState?.loop).toBeNull();
});

test("a repetition or pause adds a divider where it happened, and a rebuild keeps them", async () => {
  const { router, commands, transcript, deltas } = buildRouter();
  await commands.refresh();
  const loop = (state: "waiting" | "running" | "paused", remaining?: number) =>
    router.handle({
      type: "loop_updated",
      loop: {
        state,
        limit: remaining === undefined ? undefined : { kind: "iterations", initial: 3, remaining },
      },
    });
  const messages: { role: string; content: string; timestamp: number }[] = [];
  const prompt = (text: string) => {
    const message = { role: "user", content: text, timestamp: messages.length + 1 };
    messages.push(message);
    router.handle({ type: "message_end", message } as never);
  };
  const rows = () =>
    transcript.entries.map((entry) =>
      entry.type === "custom_message"
        ? entry.details
        : entry.type === "message" && entry.message.role === "user" && entry.message.content,
    );

  // Counting adds a divider at once; turning on and taking the first prompt add none.
  prompt("before");
  loop("waiting", 3);
  loop("running", 3);
  prompt("first");
  deltas.length = 0;
  loop("running", 2);
  expect(deltas.find((delta) => delta.kind === "entriesAppended")).toMatchObject({
    entries: [{ customType: "loop", details: { change: "repeated", run: 1, total: 3 } }],
  });
  prompt("second");

  // A stopped turn still reports its last rows, so its pause shows behind them.
  router.handle({ type: "agent_start" });
  loop("paused", 2);
  prompt("last row of the stopped turn");
  router.handle({ type: "agent_end" });
  prompt("after the pause");

  // Ending adds none, and a new loop without a count numbers its repetitions from 1.
  router.handle({ type: "loop_updated", loop: null });
  loop("waiting");
  loop("running");
  prompt("first again");
  loop("running");
  prompt("second again");
  const expected = [
    "before",
    "first",
    { change: "repeated", run: 1, total: 3 },
    "second",
    "last row of the stopped turn",
    { change: "paused" },
    "after the pause",
    "first again",
    { change: "repeated", run: 1 },
    "second again",
  ];
  expect(rows()).toEqual(expected);

  // omp saves no divider, so a rebuild from its history puts them back.
  transcript.rehydrate(messages);
  expect(rows()).toEqual(expected);

  // A compaction can drop the row before the newest divider, which then stays at the end.
  loop("running");
  transcript.rehydrate([{ role: "user", content: "kept", timestamp: 99 }], undefined, Date.now());
  expect(rows()).toEqual(["kept", { change: "repeated", run: 2 }]);

  // Once the conversation was left, returning to the same rows brings none of them back.
  transcript.clearModeMarks();
  transcript.rehydrate(messages);
  expect(rows()).toEqual(messages.map((message) => message.content));
});

/**
 * Builds the frame omp sends when the goal changes.
 *
 * @param status the goal's status
 * @param id the goal's id
 * @returns the goal_updated frame
 */
function goalFrame(
  status: "active" | "paused" | "budget-limited" | "complete" | "dropped",
  id = "g1",
) {
  const goal = {
    id,
    objective: "Fix it",
    status,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const enabled = status === "active" || status === "budget-limited";

  return {
    type: "goal_updated" as const,
    goal,
    state: { enabled, mode: "active" as const, goal },
  };
}

test("each change of the goal adds one divider, and more usage adds none", async () => {
  const { router, commands, transcript } = buildRouter();
  await commands.refresh();
  const changes = () =>
    transcript.entries.map(
      (entry) =>
        entry.type === "custom_message" &&
        (entry.details as { change: string } | undefined)?.change,
    );

  // A goal runs through every status, is replaced, then completes; a new one is dropped.
  for (const status of ["active", "active", "paused", "active", "budget-limited"] as const) {
    router.handle(goalFrame(status));
  }
  router.handle(goalFrame("active"));
  router.handle(goalFrame("active", "g2"));
  router.handle(goalFrame("complete", "g2"));
  router.handle(goalFrame("active", "g3"));
  router.handle(goalFrame("dropped", "g3"));
  expect(changes()).toEqual([
    "started",
    "paused",
    "resumed",
    "budgetReached",
    "started",
    "completed",
    "started",
    "dropped",
  ]);
});

test("a goal and a loop paused by Stop mark it behind the last row of the stopped turn", async () => {
  // A goal and a loop are on while a turn runs.
  const { router, commands, transcript } = buildRouter();
  await commands.refresh();
  router.handle(goalFrame("active"));
  router.handle({ type: "loop_updated", loop: { state: "running" } });
  router.handle({ type: "agent_start" });

  // omp reports both pauses before the last row of the turn.
  router.handle({ type: "loop_updated", loop: { state: "paused" } });
  router.handle(goalFrame("paused"));
  const message = { role: "user", content: "last row", timestamp: 1 };
  router.handle({ type: "message_end", message } as never);
  router.handle({ type: "agent_end" });
  expect(
    transcript.entries.map((entry) => (entry.type === "custom_message" ? entry.customType : "row")),
  ).toEqual(["goal", "row", "loop", "goal"]);
});

test("an active goal reads the state once the session settles, so the dock can say it waits", async () => {
  // omp reports the state it has at each read.
  let state = settledSession({ isSettled: false });
  const { router, commands } = buildRouter(undefined, undefined, undefined, () => state);
  await commands.refresh();
  state = settledSession({ goal: goalFrame("active").state });
  const finishReads = async () => {
    for (let tick = 0; tick < 10; tick++) {
      await Promise.resolve();
    }
  };

  // A settled session without a goal reads nothing.
  router.handle({ type: "session_settled" });
  await finishReads();
  expect(commands.sessionState?.isSettled).toBe(false);

  // With an active goal the read brings the settled state.
  router.handle(goalFrame("active"));
  router.handle({ type: "session_settled" });
  await finishReads();
  expect(commands.sessionState?.isSettled).toBe(true);

  // A resumed goal gets a turn, so it does not show as waiting in between.
  router.handle(goalFrame("paused"));
  expect(commands.sessionState?.isSettled).toBe(true);
  router.handle(goalFrame("active"));
  expect(commands.sessionState?.isSettled).toBe(false);
});

test("a loop ends in the transcript with omp's reason", async () => {
  const { router, commands, transcript } = buildRouter();
  await commands.refresh();
  const rows = () =>
    transcript.entries.map(
      (entry) => entry.type === "custom_message" && (entry.content || entry.details),
    );

  // omp explains the end in an info notice; other info notices stay out of the transcript.
  router.handle({ type: "loop_updated", loop: { state: "running" } });
  router.handle({ type: "loop_updated", loop: null });
  router.handle({ type: "notice", level: "info", message: "Limit reached.", source: "loop" });
  router.handle({ type: "notice", level: "info", message: "Something else" });
  expect(rows()).toEqual(["Limit reached."]);
});

test.each([
  ["the user stops it", "aborted"],
  ["the provider fails", "error"],
])(
  "a loop that pauses because %s keeps queued messages until it ends",
  async (_name, stopReason) => {
    // A message waits behind the running turn of a loop.
    const sent: { message: string }[] = [];
    const { router, commands, queue } = buildRouter(
      sent,
      undefined,
      undefined,
      undefined,
      undefined,
      true,
    );
    await commands.refresh();
    router.handle({ type: "loop_updated", loop: { state: "running" } });
    router.handle({ type: "agent_start" });
    await queue.submit({ kind: "prompt", text: "queued" });

    // A notice can land behind the reply, so the transcript's last row does not tell the outcome.
    // Neither does a steered message that omp added behind it.
    const message = { role: "assistant", content: [], stopReason, timestamp: 1 };
    router.handle({ type: "message_end", message } as never);
    router.handle({ type: "notice", level: "warning", message: "Something else" });
    router.handle({
      type: "message_end",
      message: { role: "user", content: "steered", timestamp: 2 },
    } as never);

    // omp reports the pause before the end of a stopped turn, and after the end of a failed one.
    if (stopReason === "aborted") {
      router.handle({ type: "loop_updated", loop: { state: "paused" } });
      router.handle({ type: "agent_end" });
    } else {
      router.handle({ type: "agent_end" });
      router.handle({ type: "loop_updated", loop: { state: "paused" } });
    }
    expect(sent).toEqual([]);

    // No turn follows the end of the loop, so the end itself delivers the message.
    router.handle({ type: "loop_updated", loop: null });
    expect(sent).toEqual([{ message: "queued" }]);
  },
);

test("an error from an earlier run does not hold the queue of a loop", async () => {
  const sent: { message: string }[] = [];
  const { router, commands, queue } = buildRouter(
    sent,
    undefined,
    undefined,
    undefined,
    undefined,
    true,
  );
  await commands.refresh();
  router.handle({ type: "agent_start" });
  const message = { role: "assistant", content: [], stopReason: "error", timestamp: 1 };
  router.handle({ type: "message_end", message } as never);
  router.handle({ type: "agent_end" });

  // The next run ends without any reply, so nothing in it failed.
  router.handle({ type: "loop_updated", loop: { state: "running" } });
  router.handle({ type: "agent_start" });
  await queue.submit({ kind: "prompt", text: "queued" });
  router.handle({ type: "agent_end" });
  expect(sent).toEqual([{ message: "queued" }]);
});

test("a loop turn that recovered from an error still delivers the queue", async () => {
  const sent: { message: string }[] = [];
  const { router, commands, queue } = buildRouter(
    sent,
    undefined,
    undefined,
    undefined,
    undefined,
    true,
  );
  await commands.refresh();
  router.handle({ type: "loop_updated", loop: { state: "running" } });
  router.handle({ type: "agent_start" });
  await queue.submit({ kind: "prompt", text: "queued" });

  // Only the last reply decides whether the loop pauses.
  for (const stopReason of ["error", "stop"]) {
    const message = { role: "assistant", content: [], stopReason, timestamp: 1 };
    router.handle({ type: "message_end", message } as never);
  }
  router.handle({ type: "agent_end" });
  expect(sent).toEqual([{ message: "queued" }]);
});

test("only a select omp flags as an approval becomes one, whatever its text", () => {
  const { router, deltas } = buildRouter();

  router.handle({
    type: "extension_ui_request",
    method: "select",
    approval: true,
    id: "approval-1",
    title: "Allow tool: bash",
    options: ["Approve", "Deny"],
  });
  router.handle({
    type: "extension_ui_request",
    method: "select",
    id: "question-1",
    title: "Allow tool: bash",
    options: ["Approve", "Deny"],
    optionDetails: [{ description: "Runs the command" }, {}],
  });

  expect(deltas).toContainEqual({
    kind: "pendingApprovals",
    value: [
      {
        requestId: "approval-1",
        title: "Allow tool: bash",
        options: ["Approve", "Deny"],
        toolCallId: undefined,
      },
    ],
  });
  expect(deltas).toContainEqual({
    kind: "pendingGenericRequests",
    value: [
      {
        method: "select",
        requestId: "question-1",
        title: "Allow tool: bash",
        options: ["Approve", "Deny"],
        optionDetails: [{ description: "Runs the command" }, {}],
      },
    ],
  });
});

test("command output, including mode replies, becomes a visible command notice", () => {
  const { router, transcript, deltas } = buildRouter();

  router.handle({ type: "command_output", text: "Session saved." });
  router.handle({ type: "command_output", text: "Advisor enabled." });

  // Mode replies stay visible even though they also drive the dock indicators.
  expect(transcript.entries).toMatchObject([
    { type: "custom_message", content: "Session saved.", details: { kind: "command" } },
    { type: "custom_message", content: "Advisor enabled.", details: { kind: "command" } },
  ]);
  expect(deltas.at(-1)).toEqual({
    kind: "entriesAppended",
    entries: [transcript.entries[1]!],
  });
});

test("a plugin notification becomes a notice that keeps its level", () => {
  const { router, transcript } = buildRouter();

  router.handle({
    type: "extension_ui_request",
    method: "notify",
    id: "notify-1",
    message: "Unknown mode.",
    notifyType: "warning",
  });

  expect(transcript.entries).toMatchObject([
    {
      type: "custom_message",
      content: "Unknown mode.",
      details: { kind: "notification", level: "warning" },
    },
  ]);
});

test("a frame error clears the message preview without ending the turn", () => {
  const { router, transcript, deltas } = buildRouter();

  // Arrange a visible streamed assistant preview during an active turn.
  router.handle({ type: "agent_start" });
  router.handle({
    type: "message_start",
    message: assistantMessage("partial"),
  });

  // Act on the transport's replacement for an oversized terminal message frame.
  router.handle({
    type: "rpc_frame_error",
    originalType: "message_end",
    error: "RPC frame exceeded the transport limit",
  });

  // Surface the failure but leave the active turn and queue untouched.
  expect(router.isStreaming()).toBe(true);
  expect(transcript.streamingMessage).toBeUndefined();
  expect(deltas).toContainEqual({ kind: "streamingMessage", value: undefined });
  expect(deltas.filter((delta) => delta.kind === "streaming")).toEqual([
    { kind: "streaming", value: true },
  ]);
  expect(transcript.entries.at(-1)).toMatchObject({
    type: "custom_message",
    content: "RPC frame error: RPC frame exceeded the transport limit",
    details: { kind: "error" },
  });
});

test("a non-message frame error preserves an active message preview", () => {
  const { router, transcript } = buildRouter();

  // Arrange a streamed assistant preview during an active turn.
  router.handle({
    type: "message_start",
    message: assistantMessage("partial"),
  });

  // Act on a failed frame that cannot replace the preview.
  router.handle({
    type: "rpc_frame_error",
    originalType: "config_update",
    error: "dropped",
  });

  // Keep the healthy preview while surfacing the transport error.
  expect(transcript.streamingMessage).toMatchObject({ role: "assistant" });
  expect(transcript.entries.at(-1)).toMatchObject({
    content: "RPC frame error: dropped",
    details: { kind: "error" },
  });
});

test("an extension error becomes a visible transcript notice", () => {
  const { router, transcript } = buildRouter();

  // Act on an error reported by an extension callback.
  router.handle({
    type: "extension_error",
    error: "Extension callback failed",
  });

  // The visible notice is an error, not a command reply.
  expect(transcript.entries.at(-1)).toMatchObject({
    type: "custom_message",
    content: "Extension error: Extension callback failed",
    details: { kind: "error" },
  });
});

test.each(["cancellation", "interruption"])(
  "a host tool %s sends one error and discards a late completion",
  async (action) => {
    let resolve!: (value: { content: readonly { type: "text"; text: string }[] }) => void;
    const completion = new Promise<{ content: readonly { type: "text"; text: string }[] }>(
      (done) => {
        resolve = done;
      },
    );
    const { router, responses } = buildRouter([], {
      definitions: () => [],
      handle: () => completion,
    } as never);

    // Start a host operation, then cancel the exact request before it resolves.
    router.handle({
      type: "host_tool_call",
      id: "tool-1",
      toolCallId: "tool-call-1",
      toolName: "open",
      arguments: {},
    });
    if (action === "interruption") {
      router.interrupt();
      router.interrupt();
    } else {
      router.handle({ type: "host_tool_cancel", id: "cancel-1", targetId: "tool-1" });
    }
    resolve({ content: [{ type: "text", text: "late" }] });
    await Promise.resolve();

    // Reply only to the original request; the late handler result is ignored.
    expect(responses).toEqual([
      {
        type: "host_tool_result",
        id: "tool-1",
        isError: true,
        result: {
          content: [{ type: "text", text: "Host tool request was cancelled." }],
          isError: true,
        },
      },
    ]);
  },
);

test.each(["cancellation", "interruption"])(
  "a host URI %s sends one error and discards a late completion",
  async (action) => {
    let resolve!: (value: { type: "host_uri_result"; content: string }) => void;
    const completion = new Promise<{ type: "host_uri_result"; content: string }>((done) => {
      resolve = done;
    });
    const { router, responses } = buildRouter([], undefined, {
      schemes: () => [],
      handle: () => completion,
    } as never);

    // Start a URI operation, then cancel the exact request before it resolves.
    router.handle({
      type: "host_uri_request",
      id: "uri-1",
      operation: "read",
      url: "vscode://workspace/file.ts",
    });
    if (action === "interruption") {
      router.interrupt();
      router.interrupt();
    } else {
      router.handle({ type: "host_uri_cancel", id: "cancel-1", targetId: "uri-1" });
    }
    resolve({ type: "host_uri_result", content: "late" });
    await Promise.resolve();

    // Reply only to the original request; the late handler result is ignored.
    expect(responses).toEqual([
      {
        type: "host_uri_result",
        id: "uri-1",
        isError: true,
        error: "Host URI request was cancelled.",
      },
    ]);
  },
);

test("a rejected host handler produces one generic error response", async () => {
  const { router, responses } = buildRouter(
    [],
    {
      definitions: () => [],
      handle: async () => {
        throw new Error("sensitive adapter failure");
      },
    } as never,
    {
      schemes: () => [],
      handle: async () => {
        throw new Error("sensitive adapter failure");
      },
    } as never,
  );

  // Run both rejected adapters.
  router.handle({
    type: "host_tool_call",
    id: "tool-1",
    toolCallId: "tool-call-1",
    toolName: "open",
    arguments: {},
  });
  router.handle({
    type: "host_uri_request",
    id: "uri-1",
    operation: "read",
    url: "vscode://workspace/file.ts",
  });
  await Promise.resolve();

  // Neither adapter error escapes or exposes its message.
  expect(responses).toEqual([
    {
      type: "host_tool_result",
      id: "tool-1",
      isError: true,
      result: {
        content: [{ type: "text", text: "Host tool request failed." }],
        isError: true,
      },
    },
    {
      type: "host_uri_result",
      id: "uri-1",
      isError: true,
      error: "Host URI request failed.",
    },
  ]);
});

test("side-question frames reach only the side-question store", () => {
  const { router, transcript, deltas, btw } = buildRouter();
  const topic = btwTopic({ status: "running", answer: "" });

  router.handle({ type: "btw_record", record: topic });
  router.handle({ type: "btw_delta", recordId: topic.id, delta: "Hi" });

  expect(btw.snapshot()).toEqual([{ ...topic, answer: "Hi" }]);
  expect(deltas.map((delta) => delta.kind)).toEqual(["btwTopic", "btwTopic"]);
  expect(transcript.entries).toEqual([]);
  expect(router.isStreaming()).toBe(false);
});

test("a side-question history notice is a notification, not a transcript entry", () => {
  const { router, deltas, errors } = buildRouter();

  router.handle({
    type: "notice",
    level: "error",
    message: "Could not save",
    source: "btw-history",
  });

  expect(errors).toEqual(["Could not save"]);
  expect(deltas).toEqual([]);
});

test("a notice without the side-question source still reaches the transcript", () => {
  const { router, deltas, errors } = buildRouter();

  router.handle({ type: "notice", level: "error", message: "Compaction failed" });

  expect(errors).toEqual([]);
  expect(deltas.map((delta) => delta.kind)).toContain("entriesAppended");
});
