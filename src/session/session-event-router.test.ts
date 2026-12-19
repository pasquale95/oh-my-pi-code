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
    () => resume !== undefined,
    (): boolean => resume !== undefined && router.isStreaming(),
    () => resume === undefined,
    async () => {},
    (delta) => deltas.push(delta),
    () => {},
    () => [],
    resume ?? (async () => {}),
    () => [".", "c"],
    async () => true,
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

test("an eval completion refreshes committed Todo changes even when a later cell fails", async () => {
  // Committed changes survive an eval error; previews and malformed details do not change the plan.
  for (const { details, isError, refreshes } of [
    {
      details: { cells: [{ statusEvents: [{ op: "todo", committed: true }] }] },
      isError: false,
      refreshes: true,
    },
    {
      details: { cells: [{ statusEvents: [{ op: "todo", committed: true }] }] },
      isError: true,
      refreshes: true,
    },
    {
      details: { cells: [{ statusEvents: [{ op: "todo", committed: false }] }] },
      isError: false,
      refreshes: false,
    },
    {
      details: { cells: [null, { statusEvents: "invalid" }] },
      isError: false,
      refreshes: false,
    },
  ]) {
    const { router, deltas } = buildRouter();

    // Finish the eval call with the cell status events omp returned.
    router.handle({
      type: "tool_execution_end",
      toolCallId: "eval-1",
      toolName: "eval",
      result: { content: [], details },
      isError,
    } as never);
    await Promise.resolve();
    await Promise.resolve();

    // Only a committed change publishes authoritative session state.
    expect(deltas.some((delta) => delta.kind === "sessionState")).toBe(refreshes);
  }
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
