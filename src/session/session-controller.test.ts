// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { renderGuidedGoalInterview } from "@oh-my-pi/pi-coding-agent/goals/guided-interview";
import { describe, expect, test, vi } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  driveHandshake as completeHandshake,
  FakeAgentTransportAdapter,
  requireWrittenFrame,
  writtenFrames,
} from "../../test/fakes/agent-transport";
import type { RecordingLogger } from "../../test/fakes/logger";
import { fakeLogger } from "../../test/fakes/logger";
import { btwTopic } from "../../test/fixtures/host-state";
import { WorkspaceFoldersAdapter } from "../ide/workspace-folders";
import type { EditorHostPort } from "../ports/editor";
import type {
  HostToolCallResult,
  HostToolHandlerPort,
  HostUriHandlerPort,
} from "../ports/host-bridge";
import type { SettingsStorePort } from "../ports/settings";
import type { NotifierPort } from "../ports/ui";
import type { WorkspacePort } from "../ports/workspace";
import type { HostDelta } from "../protocol/host-state";
import type { BtwTopic, RawFrame } from "../protocol/omp";
import type { ConversationMessage } from "../protocol/webview-messages";
import { OmpClient } from "../rpc/client";
import { HostStore } from "../ui/state/store";
import { ApprovalRouter } from "./approval-router";
import { SessionController } from "./session-controller";
import { SettingsRegistry } from "./settings-registry-runtime";
import { TranscriptStore } from "./transcript-store";

/**
 * Completes the protocol handshake and drops its writes, so the assertions
 * that follow see only the traffic the test itself causes.
 *
 * @param transport the transport receiving the handshake frames
 */
function driveHandshake(transport: FakeAgentTransportAdapter): void {
  completeHandshake(transport, { clearWrites: true });
}

/**
 * Creates an editor host that records operations and exposes test state.
 *
 * @returns the fake editor host
 */
function fakeEditorHost(activeFile?: string): EditorHostPort & {
  openedFiles: { path: string; line?: number }[];
  openedOutputs: { title: string; content: string }[];
  cancelledMentionRequests: string[];
  mentionResults: readonly string[];
  activeFileListeners: Set<(path: string | undefined, isActiveTabAttachable: boolean) => void>;
} {
  // Keep mutable editor state available to both callbacks and tests.
  const openedFiles: { path: string; line?: number }[] = [];
  const openedOutputs: { title: string; content: string }[] = [];
  const activeFileListeners = new Set<
    (path: string | undefined, isActiveTabAttachable: boolean) => void
  >();
  const cancelledMentionRequests: string[] = [];
  const state = { mentionResults: [] as readonly string[] };

  // Expose captured operations and controllable mention results.
  return {
    openedFiles,
    openedOutputs,
    activeFileListeners,
    cancelledMentionRequests,
    /**
     * Returns the current mention candidates.
     *
     * @returns the fake mention candidates
     */
    get mentionResults() {
      return state.mentionResults;
    },
    /**
     * Replaces the mention candidates.
     *
     * @param value the candidates to return
     */
    set mentionResults(value: readonly string[]) {
      state.mentionResults = value;
    },
    activeFile: () => activeFile,
    isActiveTabAttachable: () => false,
    selection: () => undefined,
    diagnostics: () => [],
    debugState: async () => undefined,
    openFile: async (path: string, line?: number) => {
      openedFiles.push({ path, line });
    },
    openToolOutput: async (title: string, content: string) => {
      openedOutputs.push({ title, content });
    },
    onActiveFileChanged: (
      listener: (path: string | undefined, isActiveTabAttachable: boolean) => void,
    ) => {
      activeFileListeners.add(listener);

      return { dispose: () => activeFileListeners.delete(listener) };
    },
    findMentionCandidates: async () => state.mentionResults,
    cancelMentionCandidates: (requestId: string) => {
      cancelledMentionRequests.push(requestId);
    },
    validateMentionPaths: async () => [],
    findIssues: async function* () {},
  };
}

/**
 * Creates a notifier that ignores notifications except to remember warnings and errors.
 *
 * @returns the fake notifier and the warnings and errors it was asked to show
 */
function fakeNotifier(): NotifierPort & { warnings: string[]; errors: string[] } {
  // Keep every shown warning and error for assertions.
  const warnings: string[] = [];
  const errors: string[] = [];

  return {
    warnings,
    errors,
    info() {},
    warn: (message) => warnings.push(message),
    error: (message) => errors.push(message),
  };
}

/**
 * Creates a host tool handler that records calls.
 *
 * @returns the fake handler and its call history
 */
function fakeHostToolHandler(): HostToolHandlerPort & {
  calls: { toolName: string; args: Record<string, unknown> }[];
} {
  // Return a stable successful result while recording each invocation.
  const calls: { toolName: string; args: Record<string, unknown> }[] = [];
  const result: HostToolCallResult = { content: [{ type: "text", text: "ok" }] };

  return {
    calls,
    definitions: () => [{ name: "ide_openFile", description: "d", parameters: { type: "object" } }],
    handle: async (toolName, args) => {
      calls.push({ toolName, args });

      return result;
    },
  };
}

/**
 * Creates a host URI handler that records requests.
 *
 * @returns the fake handler and its request history
 */
function fakeHostUriHandler(): HostUriHandlerPort & { calls: unknown[] } {
  const calls: unknown[] = [];

  return {
    calls,
    schemes: () => [{ scheme: "vscode", writable: false, immutable: false }],
    handle: async (request) => {
      calls.push(request);

      return { type: "host_uri_result", id: request.id, content: "content" };
    },
  };
}

/**
 * Creates the real approval router for the test harness.
 *
 * @returns a fresh approval router
 */
function fakeApprovalRouter(): ApprovalRouter {
  // The real router is pure/decision-free and small enough to exercise
  // directly rather than hand-fake — see approval-router.test.ts for its
  // own dedicated coverage. Using it here lets these tests assert on
  // genuinely correlated pendingApprovals instead of an always-"unused"
  // placeholder.
  return new ApprovalRouter();
}

/**
 * Creates a settings registry backed by an empty store.
 *
 * @returns a fresh settings registry
 */
function fakeSettingsRegistry(): SettingsRegistry {
  const store: SettingsStorePort = {
    read: <T>() => undefined as T | undefined,
    readLevels: () => ({ folderValues: [] }),
    onChange: () => ({ dispose() {} }),
  };

  return new SettingsRegistry(store);
}

interface EditorHostFake extends EditorHostPort {
  openedFiles: { path: string; line?: number }[];
  openedOutputs: { title: string; content: string }[];
  mentionResults: readonly string[];
  activeFileListeners: Set<(path: string | undefined, isActiveTabAttachable: boolean) => void>;
  cancelledMentionRequests: string[];
}

interface HostToolFake extends HostToolHandlerPort {
  calls: { toolName: string; args: Record<string, unknown> }[];
}

interface HostUriFake extends HostUriHandlerPort {
  calls: unknown[];
}

interface Harness {
  controller: SessionController;
  transport: FakeAgentTransportAdapter;
  client: OmpClient;
  editor: EditorHostFake;
  hostTools: HostToolFake;
  hostUris: HostUriFake;
  logger: RecordingLogger;
  notifier: ReturnType<typeof fakeNotifier>;
}

/**
 * Constructs a controller with in-memory ports.
 *
 * @returns the controller and its test dependencies
 */
function buildHarness(
  workspaceRoots: readonly string[] = ["/workspace"],
  activeFile?: string,
  workspacePort: WorkspacePort = {
    workingFolder: "/workspace",
    isWorkingFolderLocal: true,
    all: () => workspaceRoots,
    localFolders: () => workspaceRoots,
    virtualFolders: () => [],
    resolve: (path: string) => path,
    reference: (path: string) => path,
    select: () => {},
  },
): Harness {
  // Assemble the controller with recording transport and host ports.
  const transport = new FakeAgentTransportAdapter();
  const logger = fakeLogger();
  const client = new OmpClient(transport, logger);
  const transcript = new TranscriptStore();
  const editor = fakeEditorHost(activeFile);
  const hostTools = fakeHostToolHandler();
  const hostUris = fakeHostUriHandler();
  const notifier = fakeNotifier();
  const controller = new SessionController(
    client,
    transcript,
    fakeApprovalRouter(),
    fakeSettingsRegistry(),
    editor,
    workspacePort,
    hostTools,
    hostUris,
    notifier,
    logger,
  );

  // Answer side-question history reads without consuming a test's scripted commands.
  const write = transport.write.bind(transport);
  transport.write = async (frame) => {
    if ("type" in frame && frame.type === "get_btw_history" && "id" in frame) {
      queueMicrotask(() =>
        transport.emitFrame({
          type: "response",
          id: frame.id,
          command: "get_btw_history",
          success: true,
          data: { records: [] },
        }),
      );

      return;
    }

    return write(frame);
  };

  // Answer message-triggered state reads without consuming a test's scripted commands.
  const emitFrame = transport.emitFrame.bind(transport);
  transport.emitFrame = (frame) => {
    const previousWrites = transport.written.length;
    emitFrame(frame);
    if (frame.type === "message_end") {
      const index = transport.written.findIndex(
        (written, index) =>
          index >= previousWrites && "type" in written && written.type === "get_state",
      );
      const request = transport.written[index];
      if (request && "id" in request) {
        transport.written.splice(index, 1);
        emitFrame({
          type: "response",
          command: "get_state",
          id: request.id,
          success: true,
          data: controller.snapshot().sessionState,
        });
      }
    }
  };

  return { controller, transport, client, editor, hostTools, hostUris, logger, notifier };
}

/**
 * Waits until the transport has actually written a command of this type —
 * the number of microtask ticks between "await client.send(...)" calls
 * varies with how many awaits precede it (retries, loop iterations), so
 * polling is the only non-flaky way to know a command is ready to answer.
 *
 * @param transport the transport receiving outbound commands
 * @param command the command type to await
 * @param timeoutMs the maximum wait in milliseconds
 * @returns resolves when the command has been written
 */
async function waitForCommand(
  transport: FakeAgentTransportAdapter,
  command: string,
  timeoutMs = 2000,
): Promise<void> {
  // Poll writes while automatically completing delta-filter setup.
  const start = Date.now();
  while (!transport.written.some((frame) => "type" in frame && frame.type === command)) {
    // Complete delta-projection setup before waiting for the next connection command.
    if (transport.written.some((frame) => "type" in frame && frame.type === "set_event_filter")) {
      respondToNextCommand(transport, "set_event_filter", {
        events: null,
        messageUpdates: "delta",
      });
      continue;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for a "${command}" command`);
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 5);
    await promise;
  }
}

/**
 * Converts a scripted message list into the entries reply the CLI returns.
 *
 * @param reply scripted messages, an explicit leaf, or raw entries
 * @returns a get_entries payload
 */
function historyReply(reply: {
  messages?: unknown[];
  leafId?: string | null;
  entries?: unknown[];
}) {
  // Raw entries pass through so a test can describe its own tree.
  if (reply.entries) {
    return { entries: reply.entries, leafId: reply.leafId ?? null };
  }

  // Scripted messages chain in order and end at the last one.
  const entries = (reply.messages ?? []).map((message, index) => ({
    type: "message",
    id: `entry-${index}`,
    parentId: index === 0 ? null : `entry-${index - 1}`,
    timestamp: new Date(index).toISOString(),
    message,
  }));

  return { entries, leafId: reply.leafId ?? entries.at(-1)?.id ?? null };
}

/**
 * Answers the OLDEST not-yet-answered command of this type, then removes it
 * from transport.written — otherwise a second request of the same type would
 * keep matching the first request's id forever.
 *
 * @param transport the transport containing the outbound command
 * @param command the command type to answer
 * @param data the response data or error
 * @param success whether the response succeeds
 */
function respondToNextCommand(
  transport: FakeAgentTransportAdapter,
  command: string,
  data: unknown,
  success = true,
): void {
  // Find and validate the oldest matching command.
  const index = transport.written.findIndex((frame) => "type" in frame && frame.type === command);
  if (index === -1) {
    throw new Error(`no ${command} command was sent`);
  }
  const frame = transport.written[index];
  if (!frame || !("id" in frame) || typeof frame.id !== "string") {
    throw new Error(`${command} command has no id`);
  }

  // Consume the request before delivering its response.
  transport.written.splice(index, 1);
  transport.emitFrame({
    id: frame.id,
    type: "response",
    command,
    success,
    ...(success ? { data } : { error: data }),
  });
}

/**
 * Combines waitForCommand + respondToNextCommand — the pattern every test
 * below actually wants: "once this command has been sent, answer it".
 *
 * @param transport the transport receiving the command
 * @param command the command type to answer
 * @param data the response data or error
 * @param success whether the response succeeds
 * @returns resolves after the response has been delivered
 */
async function answerNextCommand(
  transport: FakeAgentTransportAdapter,
  command: string,
  data: unknown,
  success = true,
): Promise<void> {
  await waitForCommand(transport, command);
  respondToNextCommand(transport, command, data, success);
}

/**
 * Drains promise continuations without touching timers, so it works under
 * fake timers where a macrotask wait would never fire.
 *
 * @returns resolves after a fixed, generous number of microtask turns
 */
async function flushMicrotasks(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
}

/**
 * Waits until every pending promise continuation has run, so work the
 * controller does after a reply settles is finished before the next step.
 *
 * @returns resolves on the next macrotask
 */
async function settle(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  await promise;
}

test("local command acknowledgements retire only their echo and preserve the following conversation", async () => {
  const { controller, transport } = await connectedHarness();
  const store = wiredStore(controller);
  try {
    store.sendIntent({ kind: "prompt", text: "/advisor status" });
    const echoId = store.getSnapshot()!.entries.at(-1)!.id;
    const pending = controller.handleIntent({ kind: "prompt", text: "/advisor status", echoId });
    transport.emitFrame({ type: "command_output", text: "Advisor running. Model: review-model." });
    await answerNextCommand(transport, "prompt", { agentInvoked: false });
    await pending;
    expect(store.getSnapshot()!.entries).toMatchObject([
      {
        type: "custom_message",
        content: "Advisor running. Model: review-model.",
        details: { kind: "command" },
      },
    ]);

    store.sendIntent({ kind: "prompt", text: "Next message" });
    const nextPrompt = controller.handleIntent({
      kind: "prompt",
      text: "Next message",
      echoId: store.getSnapshot()!.entries.at(-1)!.id,
    });
    await answerNextCommand(transport, "prompt", undefined);
    await nextPrompt;
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Next message", timestamp: 1 },
    });
    transport.emitFrame({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "Answer" }], timestamp: 2 },
    });
    transport.emitFrame({ type: "agent_end" });
    const entries = store.getSnapshot()!.entries;
    expect(
      entries.map((entry) => (entry.type === "message" ? entry.message.role : entry.type)),
    ).toEqual(["custom_message", "user", "assistant"]);
    expect(entries.some((entry) => entry.id.startsWith("echo-"))).toBe(false);
    expect(entries.at(-1)).toMatchObject({ message: { role: "assistant" } });
  } finally {
    controller.dispose();
  }
});

test.each(["text", "image", "skill"])(
  "authoritative %s input retires its transformed echo before the turn finishes",
  async (scenario) => {
    for (const acknowledgeFirst of [true, false]) {
      const { controller, transport } = await connectedHarness();
      const store = wiredStore(controller);
      try {
        // Submit original content while the CLI may expand text, normalize images, or invoke a skill.
        const images =
          scenario === "image"
            ? [{ type: "image" as const, mimeType: "image/png", data: "original-image" }]
            : undefined;
        store.sendIntent({ kind: "prompt", text: "Original prompt", images });
        const echoId = store.getSnapshot()!.entries.at(-1)!.id;
        const pending = controller.handleIntent({
          kind: "prompt",
          text: "Original prompt",
          images,
          echoId,
        });
        await waitForCommand(transport, "prompt");
        const request = requireWrittenFrame<{ id: string }>(transport, "prompt");
        if (acknowledgeFirst) {
          respondToNextCommand(transport, "prompt", undefined);
          await pending;
        }
        store.sendIntent({ kind: "prompt", text: "Later prompt" });
        const laterId = store.getSnapshot()!.entries.at(-1)!.id;

        // Synthetic and agent-attributed deliveries must not cover the human's pending prompt.
        for (const metadata of [{ synthetic: true }, { attribution: "agent" }]) {
          transport.emitFrame({
            type: "message_end",
            message: { role: "user", content: "Background update", timestamp: 1, ...metadata },
          });
        }
        expect(store.getSnapshot()!.entries.some((entry) => entry.id === echoId)).toBe(true);

        // Delivery and acknowledgement can arrive in either order, but neither needs a turn end.
        transport.emitFrame({
          type: "message_end",
          message:
            scenario === "skill"
              ? {
                  role: "custom",
                  customType: "skill-prompt",
                  attribution: "user",
                  display: true,
                  content: "Expanded skill instructions",
                  details: { name: "review", args: "", path: "/skills/review/SKILL.md" },
                  timestamp: 2,
                }
              : {
                  role: "user",
                  content:
                    scenario === "image"
                      ? [
                          { type: "text", text: "Original prompt" },
                          { type: "image", mimeType: "image/webp", data: "normalized-image" },
                        ]
                      : "Hook-transformed prompt",
                  timestamp: 2,
                },
        });
        if (!acknowledgeFirst) {
          respondToNextCommand(transport, "prompt", undefined);
          await pending;
        }
        expect(
          store
            .getSnapshot()!
            .entries.filter((entry) => entry.id.startsWith("echo-"))
            .map((entry) => entry.id),
        ).toEqual([laterId]);

        // The correlated terminal notification must not remove a later optimistic message.
        transport.emitFrame({
          type: "prompt_result",
          id: request.id,
          agentInvoked: true,
          status: "completed",
          sessionSettled: true,
        });
        expect(store.getSnapshot()!.entries.at(-1)!.id).toBe(laterId);
      } finally {
        controller.dispose();
      }
    }
  },
);

test("late local-command acknowledgement does not consume a following transformed prompt", async () => {
  const { controller, transport } = await connectedHarness();
  const store = wiredStore(controller);
  try {
    // Keep both submissions pending while the CLI handles one locally and expands the other.
    store.sendIntent({ kind: "prompt", text: "/advisor status" });
    const commandEcho = store.getSnapshot()!.entries.at(-1)!.id;
    const command = controller.handleIntent({
      kind: "prompt",
      text: "/advisor status",
      echoId: commandEcho,
    });
    store.sendIntent({ kind: "prompt", text: "/review" });
    const promptEcho = store.getSnapshot()!.entries.at(-1)!.id;
    const prompt = controller.handleIntent({ kind: "prompt", text: "/review", echoId: promptEcho });
    await waitForCommand(transport, "prompt");
    transport.emitFrame({ type: "command_output", text: "Advisor running." });
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Review the current changes.", timestamp: 1 },
    });

    // The local acknowledgement removes only its own echo; admission pairs the remaining row.
    respondToNextCommand(transport, "prompt", { agentInvoked: false });
    await command;
    expect(store.getSnapshot()!.entries.some((entry) => entry.id === commandEcho)).toBe(false);
    expect(store.getSnapshot()!.entries.some((entry) => entry.id === promptEcho)).toBe(true);
    await answerNextCommand(transport, "prompt", undefined);
    await prompt;
    expect(store.getSnapshot()!.entries).toMatchObject([
      { type: "custom_message", content: "Advisor running." },
      { message: { role: "user", content: "Review the current changes." } },
    ]);
    expect(store.getSnapshot()!.entries.some((entry) => entry.id.startsWith("echo-"))).toBe(false);
  } finally {
    controller.dispose();
  }
});

test("a prompt without an optimistic echo cannot consume the following prompt's echo", async () => {
  const { controller, transport } = await connectedHarness();
  const store = wiredStore(controller);
  try {
    // A queued follow-up can reach the CLI without creating a local transcript echo.
    const first = controller.handleIntent({ kind: "prompt", text: "First prompt" });
    await answerNextCommand(transport, "prompt", undefined);
    await first;
    store.sendIntent({ kind: "prompt", text: "Second prompt" });
    const echoId = store.getSnapshot()!.entries.at(-1)!.id;
    const second = controller.handleIntent({ kind: "prompt", text: "Second prompt", echoId });
    await answerNextCommand(transport, "prompt", undefined);
    await second;

    // Each delivery consumes one admission, including admissions that have no visible echo.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Expanded first prompt", timestamp: 1 },
    });
    expect(store.getSnapshot()!.entries.at(-1)!.id).toBe(echoId);
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Expanded second prompt", timestamp: 2 },
    });
    expect(store.getSnapshot()!.entries).toMatchObject([
      { message: { role: "user", content: "Expanded first prompt" } },
      { message: { role: "user", content: "Expanded second prompt" } },
    ]);
    expect(store.getSnapshot()!.entries.some((entry) => entry.id.startsWith("echo-"))).toBe(false);
  } finally {
    controller.dispose();
  }
});

test("command feedback does not replace a reply that is still streaming", async () => {
  const { controller, transport } = await connectedHarness();
  try {
    transport.emitFrame({
      type: "message_update",
      message: { role: "assistant", content: [{ type: "text", text: "Working" }], timestamp: 1 },
    });
    transport.emitFrame({ type: "command_output", text: "Command status: ready." });
    expect(controller.snapshot().streamingMessage).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Working" }],
    });
    expect(controller.snapshot().entries.at(-1)).toMatchObject({
      type: "custom_message",
      content: "Command status: ready.",
    });
  } finally {
    controller.dispose();
  }
});

const MINIMAL_SESSION_STATE = { sessionId: "s1", isStreaming: false, messageCount: 0 };

describe("SessionController.connect", () => {
  test("preserves a request timeout during connection setup as a connection error", async () => {
    vi.useFakeTimers();
    const { controller, client, transport } = buildHarness();
    try {
      driveHandshake(transport);
      let failure: unknown;
      void controller.connect().catch((error) => {
        failure = error;
      });
      vi.runAllTimers();
      await flushMicrotasks();
      expect(failure).toMatchObject({ code: "request_timeout" });
      expect(String(failure)).not.toMatch(/update.*omp/i);
    } finally {
      controller.dispose();
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("reports a stalled handshake as a connection failure rather than an upgrade requirement", async () => {
    vi.useFakeTimers();
    const { controller, client } = buildHarness();
    try {
      // Preserve the transport error through the initial capability request.
      let failure: unknown;
      void controller.connect().catch((error) => {
        failure = error;
      });
      vi.runAllTimers();
      await flushMicrotasks();
      expect(failure).toMatchObject({ code: "handshake_timeout" });
      expect(String(failure)).not.toMatch(/update.*omp/i);
      expect(controller.snapshot().connectionState).not.toBe("ready");
    } finally {
      controller.dispose();
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("rejects prompts and renames before the connection is ready", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const connected = controller.connect();
    await waitForCommand(transport, "set_event_filter");
    await expect(controller.handleIntent({ kind: "prompt", text: "Too early" })).rejects.toThrow(
      /not ready/i,
    );
    await expect(controller.renameSession("Too early")).rejects.toThrow(/not ready/i);
    const failure = connected.catch((error: unknown) => error);
    respondToNextCommand(transport, "set_event_filter", "Unknown command: set_event_filter", false);
    expect(await failure).toBeInstanceOf(Error);
    expect(controller.snapshot().connectionState).not.toBe("ready");
    expect(transport.written).toEqual([]);
  });

  test("requests delta message updates before loading session state", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const connected = controller.connect();
    await waitForCommand(transport, "set_event_filter");
    expect(transport.written).toContainEqual(
      expect.objectContaining({
        type: "set_event_filter",
        events: null,
        messageUpdates: "delta",
      }),
    );
    await answerNextCommand(transport, "set_event_filter", {
      events: null,
      messageUpdates: "delta",
    });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });
    await connected;
  });

  test("subscribes to subagent progress and restores running agents", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const subagents = [
      {
        id: "agent-1",
        index: 0,
        agent: "scout",
        agentSource: "builtin",
        status: "running",
        task: "Read ports/cli.ts",
        parentToolCallId: "task-1",
        lastUpdate: 1,
      },
    ];
    const connectPromise = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages: [{ role: "user", content: "hi", timestamp: 1 }],
      }),
    );
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents });

    await connectPromise;

    const snapshot = controller.snapshot();
    expect(snapshot.connectionState).toBe("ready");
    expect(snapshot.sessionState?.sessionId).toBe(MINIMAL_SESSION_STATE.sessionId);
    expect(snapshot.entries).toHaveLength(1);
    expect(snapshot.subagents).toEqual([
      {
        id: "agent-1",
        index: 0,
        agent: "scout",
        status: "running",
        task: "Read ports/cli.ts",
        parentToolCallId: "task-1",
      },
    ]);
  });

  test("restores completed asynchronous workers from saved task and wait results", async () => {
    // The live registry has pruned these workers; only persisted tool details remain.
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const messages = [
      {
        role: "toolResult",
        toolName: "task",
        toolCallId: "old-task",
        timestamp: 1,
        content: [],
        details: {
          progress: [
            {
              id: "old-agent",
              index: 0,
              agent: "scout",
              status: "running",
              task: "Read contracts",
            },
          ],
          results: [
            {
              id: "failed-agent",
              index: 1,
              agent: "scout",
              task: "Check errors",
              exitCode: 0,
              error: "Result validation failed",
            },
            {
              id: "aborted-agent",
              index: 2,
              agent: "scout",
              task: "Check cancellation",
              exitCode: 1,
              aborted: true,
            },
          ],
        },
      },
      {
        role: "toolResult",
        toolName: "wait",
        toolCallId: "old-wait",
        timestamp: 2,
        content: [],
        details: {
          op: "wait",
          jobs: [
            { id: "collision-suffix", agentUrlId: "old-agent", type: "task", status: "completed" },
          ],
        },
      },
    ];
    const connecting = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages,
      }),
    );
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });
    await connecting;

    // Job identity recovers the completed worker without mistaking launch success for completion.
    expect(
      controller
        .snapshot()
        .subagents.map(({ id, status, parentToolCallId }) => ({ id, status, parentToolCallId })),
    ).toEqual([
      { id: "old-agent", status: "completed", parentToolCallId: "old-task" },
      { id: "failed-agent", status: "failed", parentToolCallId: "old-task" },
      { id: "aborted-agent", status: "aborted", parentToolCallId: "old-task" },
    ]);
  });

  test("marks saved progress-only workers aborted when the live registry is empty", async () => {
    // Arrange a saved Task progress snapshot whose process no longer exists.
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const connecting = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages: [
          {
            role: "toolResult",
            toolName: "task",
            toolCallId: "saved-task",
            timestamp: 1,
            content: [],
            details: {
              progress: [
                {
                  id: "orphaned-agent",
                  index: 0,
                  agent: "scout",
                  status: "running",
                  task: "Read contracts",
                },
              ],
              results: [],
            },
          },
        ],
      }),
    );
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });

    // Act after the authoritative live registry has answered.
    await connecting;

    // Assert the historical worker is no longer rendered as running.
    expect(controller.snapshot().subagents).toMatchObject([
      { id: "orphaned-agent", status: "aborted", parentToolCallId: "saved-task" },
    ]);
  });

  test("keeps saved progress-only workers active when the live registry contains them", async () => {
    // Arrange matching saved and live snapshots for a worker that still exists.
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const connecting = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages: [
          {
            role: "toolResult",
            toolName: "task",
            toolCallId: "saved-task",
            timestamp: 1,
            content: [],
            details: {
              progress: [
                {
                  id: "live-agent",
                  index: 0,
                  agent: "scout",
                  status: "pending",
                  task: "Read contracts",
                },
              ],
              results: [],
            },
          },
        ],
      }),
    );
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", {
      subagents: [
        {
          id: "live-agent",
          index: 0,
          agent: "scout",
          status: "running",
          task: "Read contracts",
          parentToolCallId: "saved-task",
        },
      ],
    });

    // Act after the authoritative live registry has answered.
    await connecting;

    // Assert the current worker stays active.
    expect(controller.snapshot().subagents).toMatchObject([
      { id: "live-agent", status: "running" },
    ]);
  });

  test("restores delivered async completions from history without rendering notifications", async () => {
    // Automatic completion delivery is a custom session entry, not a Wait tool result.
    const history = [
      {
        type: "message",
        id: "saved-task-entry",
        parentId: null,
        timestamp: new Date(0).toISOString(),
        message: {
          role: "toolResult",
          toolName: "task",
          toolCallId: "saved-task",
          timestamp: 1,
          content: [],
          details: {
            progress: [
              {
                id: "saved-agent",
                index: 0,
                agent: "scout",
                status: "pending",
                task: "Read contracts",
              },
              {
                id: "live-agent",
                index: 1,
                agent: "scout",
                status: "pending",
                task: "Check errors",
              },
            ],
            results: [],
          },
        },
      },
      {
        type: "custom_message",
        id: "async-entry",
        parentId: "saved-task-entry",
        timestamp: new Date(1).toISOString(),
        customType: "async-result",
        content: "Completed output",
        display: true,
        details: {
          jobs: [
            { jobId: "job-collision", agentId: "saved-agent", type: "task", status: "completed" },
          ],
        },
      },
    ];
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const connecting = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", { entries: history, leafId: "async-entry" });
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", {
      subagents: [
        {
          id: "live-agent",
          index: 1,
          agent: "scout",
          status: "pending",
          task: "Check errors",
          parentToolCallId: "saved-task",
        },
      ],
    });
    await connecting;

    // Historical completion wins over the immutable pending launch snapshot.
    expect(controller.snapshot().subagents.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: "saved-agent", status: "completed" },
      { id: "live-agent", status: "pending" },
    ]);

    // Live custom delivery updates status even though it creates no transcript row.
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "custom",
        customType: "async-result",
        content: "Failure output",
        display: true,
        timestamp: 2,
        details: {
          jobs: [{ jobId: "live-agent", agentId: "live-agent", type: "task", status: "failed" }],
        },
      },
    });
    expect(controller.snapshot().subagents[1]?.status).toBe("failed");
    expect(controller.snapshot().entries).toHaveLength(1);
  });

  test("renders only the CLI's active path when the session has sibling branches", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const connectPromise = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        leafId: "current",
        entries: [
          {
            type: "message",
            id: "root",
            parentId: null,
            message: { role: "user", content: "start", timestamp: 1 },
          },
          {
            type: "message",
            id: "old",
            parentId: "root",
            message: { role: "user", content: "abandoned", timestamp: 2 },
          },
          {
            type: "message",
            id: "current",
            parentId: "root",
            message: { role: "user", content: "current", timestamp: 3 },
          },
        ],
      }),
    );
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });

    await connectPromise;

    // The abandoned sibling never reaches the webview, and both ids stay branchable.
    expect(controller.snapshot().entries.map((entry) => entry.id)).toEqual(["root", "current"]);
    expect(controller.snapshot().branchableEntryIds).toEqual(["root", "current"]);
  });

  test("emits a connectionState delta of handshaking then ready during connect", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const states: string[] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "connectionState") {
        states.push(delta.value);
      }
    });

    const connectPromise = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });
    await connectPromise;

    expect(states).toEqual(["handshaking", "ready"]);
  });
});

describe("SessionController — host tools and URI schemes registration", () => {
  test("connect() sends set_host_tools with the handler's definitions", async () => {
    const { controller, transport, hostTools } = buildHarness();
    driveHandshake(transport);

    const connectPromise = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await waitForCommand(transport, "set_host_tools");
    const sent = requireWrittenFrame<{ tools: unknown }>(transport, "set_host_tools");
    expect(sent.tools).toEqual(hostTools.definitions());
    respondToNextCommand(transport, "set_host_tools", { toolNames: ["ide_openFile"] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });
    await connectPromise;
  });

  test("connect() sends set_host_uri_schemes with the handler's schemes", async () => {
    const { controller, transport, hostUris } = buildHarness();
    driveHandshake(transport);

    const connectPromise = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
    await waitForCommand(transport, "set_host_uri_schemes");
    const sent = requireWrittenFrame<{ schemes: unknown }>(transport, "set_host_uri_schemes");
    expect(sent.schemes).toEqual(hostUris.schemes());
    respondToNextCommand(transport, "set_host_uri_schemes", { schemes: ["vscode"] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });
    await connectPromise;
  });
});

describe("SessionController — host_tool_call / host_uri_request", () => {
  test("a host_tool_call frame is answered via host_tool_result, echoing the frame's own id", async () => {
    const { controller, transport, hostTools } = await connectedHarness();

    transport.emitFrame({
      type: "host_tool_call",
      id: "call-1",
      toolCallId: "tc1",
      toolName: "ide_openFile",
      arguments: { path: "a.ts" },
    });
    await waitForCommand(transport, "host_tool_result");

    expect(hostTools.calls).toEqual([{ toolName: "ide_openFile", args: { path: "a.ts" } }]);
    const sent = requireWrittenFrame(transport, "host_tool_result");
    expect(sent).toMatchObject({ type: "host_tool_result", id: "call-1" });
    controller.dispose();
  });

  test("a host_uri_request frame is answered via host_uri_result, echoing the frame's own id", async () => {
    const { controller, transport, hostUris } = await connectedHarness();

    transport.emitFrame({
      type: "host_uri_request",
      id: "req-1",
      operation: "read",
      url: "vscode://a.ts",
    });
    await waitForCommand(transport, "host_uri_result");

    expect(hostUris.calls).toHaveLength(1);
    expect(transport.written).toEqual([
      { type: "host_uri_result", id: "req-1", content: "content" },
    ]);
    controller.dispose();
  });
});

describe("SessionController — session title", () => {
  test("session_info_update with the active session id updates sessionName and emits a sessionState delta", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));

    transport.emitFrame({
      type: "session_info_update",
      sessionId: "s1",
      title: "Implement conversation titles",
    });

    expect(controller.snapshot().sessionState).toMatchObject({
      sessionId: "s1",
      sessionName: "Implement conversation titles",
    });
    expect(
      deltas.some(
        (delta) =>
          delta.kind === "sessionState" &&
          delta.value.sessionName === "Implement conversation titles",
      ),
    ).toBe(true);
  });

  test("renameSession sends the /rename prompt command", async () => {
    const { controller, transport } = await connectedHarness();

    void controller.renameSession("The Quiet Craft");
    await waitForCommand(transport, "prompt");
    const sent = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );
    respondToNextCommand(transport, "prompt", {});

    expect(sent).toMatchObject({ type: "prompt", message: "/rename The Quiet Craft" });
  });

  test("auto-names a persisted meaningful user message only when bare rename generation is supported", async () => {
    const unsupported = await connectedHarness();
    advertiseGeneratedRename(unsupported.transport, false);
    unsupported.transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Implement automatic session naming", timestamp: 1 },
    });
    expect(unsupported.transport.written).toEqual([]);

    const supported = await connectedHarness();
    advertiseGeneratedRename(supported.transport);
    supported.transport.written = [];
    supported.transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Implement automatic session naming", timestamp: 1 },
    });

    await waitForCommand(supported.transport, "prompt");
    expect(supported.transport.written).toContainEqual(
      expect.objectContaining({ type: "prompt", message: "/rename" }),
    );
    respondToNextCommand(supported.transport, "prompt", {});
  });

  test("defers low-signal and slash messages, then names the next meaningful unnamed message", async () => {
    const { controller, transport } = await connectedHarness();
    advertiseGeneratedRename(transport);
    transport.written = [];

    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "hi, thanks 123", timestamp: 1 },
    });
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "/skill:ponytail full", timestamp: 2 },
    });
    expect(transport.written).toEqual([]);

    transport.emitFrame({
      type: "message_end",
      message: {
        role: "user",
        content: [{ type: "text", text: "hi, implement automatic session naming" }],
        timestamp: 3,
      },
    });

    await waitForCommand(transport, "prompt");
    expect(transport.written).toContainEqual(
      expect.objectContaining({ type: "prompt", message: "/rename" }),
    );
    respondToNextCommand(transport, "prompt", {});
    controller.dispose();
  });

  test("keeps one generated rename in flight and retries after generation failure", async () => {
    const { controller, transport } = await connectedHarness();
    advertiseGeneratedRename(transport);
    transport.written = [];

    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Implement automatic session naming", timestamp: 1 },
    });
    await waitForCommand(transport, "prompt");
    respondToNextCommand(transport, "prompt", {});

    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Also preserve manual rename", timestamp: 2 },
    });
    expect(
      transport.written.filter((frame) => "type" in frame && frame.type === "prompt"),
    ).toHaveLength(0);

    transport.emitFrame({
      type: "command_output",
      text: "Could not generate a session title. Use /rename <title> to set one.",
    });
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Retry title generation now", timestamp: 3 },
    });

    await waitForCommand(transport, "prompt");
    expect(transport.written).toContainEqual(
      expect.objectContaining({ type: "prompt", message: "/rename" }),
    );
    respondToNextCommand(transport, "prompt", {});
    const manualRename = controller.renameSession("Manual title wins");
    await waitForCommand(transport, "prompt");
    expect(transport.written).toContainEqual(
      expect.objectContaining({ type: "prompt", message: "/rename Manual title wins" }),
    );
    respondToNextCommand(transport, "prompt", {});
    await manualRename;
    transport.emitFrame({
      type: "session_info_update",
      sessionId: "s1",
      title: "Manual title wins",
    });
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Another substantial request", timestamp: 4 },
    });
    expect(
      transport.written.filter((frame) => "type" in frame && frame.type === "prompt"),
    ).toHaveLength(0);
  });

  test("stops automatic naming after three attempts while explicit renames stay available", async () => {
    const { controller, transport } = await connectedHarness();
    advertiseGeneratedRename(transport);
    transport.written = [];

    // Spend all three attempts, failing each one on the CLI side.
    for (let attempt = 1; attempt <= 3; attempt++) {
      transport.emitFrame({
        type: "message_end",
        message: { role: "user", content: `Substantial request ${attempt}`, timestamp: attempt },
      });
      await waitForCommand(transport, "prompt");
      respondToNextCommand(transport, "prompt", {});
      transport.emitFrame({
        type: "command_output",
        text: "Could not generate a session title. Use /rename <title> to set one.",
      });
      transport.written = [];
    }

    // A later meaningful message cannot earn a fourth automatic attempt.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Another substantial request", timestamp: 4 },
    });
    expect(transport.written).toEqual([]);

    // The user can still rename, and later agent renames still apply.
    const manualRename = controller.renameSession("Manual title wins");
    await waitForCommand(transport, "prompt");
    expect(transport.written).toContainEqual(
      expect.objectContaining({ type: "prompt", message: "/rename Manual title wins" }),
    );
    respondToNextCommand(transport, "prompt", {});
    await manualRename;

    for (const title of ["First title", "Second title", "Third title", "Fourth title"]) {
      transport.emitFrame({ type: "session_info_update", sessionId: "s1", title });
      expect(controller.snapshot().sessionState?.sessionName).toBe(title);
    }
  });
});

describe("SessionController — automatic title after a session round trip", () => {
  test("returning to a session whose first title attempt never settled retries it", async () => {
    const { controller, transport } = await connectedHarness();
    advertiseGeneratedRename(transport);
    transport.written = [];

    // A: the first meaningful message claims the one allowed attempt.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Implement automatic session naming", timestamp: 1 },
    });
    await waitForCommand(transport, "prompt");
    respondToNextCommand(transport, "prompt", {});
    transport.written = [];

    // A's /rename is acknowledged but never produces a title or a failure.
    // Switching to B and back must not leave A's claim standing.
    const switchAway = controller.switchSession("/session-a.jsonl");
    await answerNextCommand(transport, "switch_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", {
      sessionId: "B",
      isStreaming: false,
      messageCount: 0,
    });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await switchAway;

    const switchBack = controller.switchSession("/session-a.jsonl");
    await answerNextCommand(transport, "switch_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", {
      sessionId: "s1",
      sessionFile: "/session-a.jsonl",
      isStreaming: false,
      messageCount: 0,
    });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await switchBack;
    transport.written = [];

    // A second meaningful message in A earns a fresh attempt.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "Retry the title after the round trip", timestamp: 2 },
    });

    await waitForCommand(transport, "prompt");
    expect(transport.written).toContainEqual(
      expect.objectContaining({ type: "prompt", message: "/rename" }),
    );
    respondToNextCommand(transport, "prompt", {});
    controller.dispose();
  });
});

describe("SessionController history failures", () => {
  test("surfaces a failing history read instead of inventing a conversation", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const connectPromise = controller.connect();
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", "boom", false);
    await expect(connectPromise).rejects.toThrow();

    // A failed read leaves no fabricated transcript and no ready connection claiming one.
    expect(controller.snapshot().entries).toEqual([]);
    controller.dispose();
  });
});

/**
 * Connects a fresh host store to a controller's snapshot, deltas and messages,
 * isolating each hop so the store cannot mutate controller state.
 *
 * @param controller the controller whose state the store mirrors
 * @returns the subscribed store
 */
function wiredStore(controller: SessionController): HostStore {
  // Deliver the initial snapshot, then every subsequent delta and outbound message.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: structuredClone(controller.snapshot()) });
  controller.onDelta((delta) => store.handleMessage(structuredClone({ kind: "delta", delta })));
  controller.onOutboundMessage((message) => store.handleMessage(structuredClone(message)));

  return store;
}

/**
 * Builds a harness whose handshake is done and whose turn is already running.
 *
 * @param workspaceRoots the folders the fake workspace exposes
 * @returns the streaming harness
 */
function buildStreamingHarness(workspaceRoots?: readonly string[]): Harness {
  // Complete the handshake, then announce a turn so prompts queue locally.
  const harness = buildHarness(workspaceRoots);
  driveHandshake(harness.transport);
  harness.transport.emitFrame({ type: "agent_start" });

  return harness;
}

/**
 * Builds and connects a harness with an empty session.
 *
 * @returns the connected harness
 */
async function connectedHarness(
  workspaceRoots?: readonly string[],
  state: object = MINIMAL_SESSION_STATE,
): Promise<Harness> {
  // Complete negotiation and answer the connection setup requests.
  const harness = buildHarness(workspaceRoots);
  driveHandshake(harness.transport);
  const connectPromise = harness.controller.connect();
  await answerNextCommand(harness.transport, "get_state", state);
  await answerNextCommand(
    harness.transport,
    "get_entries",
    historyReply({
      messages: [],
    }),
  );
  await answerNextCommand(harness.transport, "set_host_tools", { toolNames: ["ide_openFile"] });
  await answerNextCommand(harness.transport, "set_host_uri_schemes", { schemes: ["vscode"] });
  await answerNextCommand(harness.transport, "set_subagent_subscription", { level: "progress" });
  await answerNextCommand(harness.transport, "get_subagents", { subagents: [] });
  await connectPromise;

  // Clear setup writes before handing the harness to a test.
  harness.transport.written = [];

  return harness;
}

/**
 * Answers every command the controller sends until an operation is done.
 *
 * @param transport the scripted connection
 * @param operation the operation that sends the commands
 * @param answers the reply data keyed by command type
 * @returns resolves with the operation
 */
async function answerUntilDone(
  transport: Harness["transport"],
  operation: Promise<unknown>,
  answers: Record<string, unknown>,
): Promise<void> {
  let isDone = false;
  void operation.finally(() => (isDone = true));

  // Each command gets one answer.
  const answered = new Set<unknown>();
  while (!isDone) {
    for (const frame of [...transport.written]) {
      if ("type" in frame && "id" in frame && !answered.has(frame.id)) {
        answered.add(frame.id);
        transport.emitFrame({
          type: "response",
          id: frame.id,
          command: frame.type,
          success: true,
          data: answers[frame.type as string] ?? {},
        });
      }
    }
    await Bun.sleep(0);
  }
  await operation;
}

test("saving a live message preserves its display id and rewinds with the CLI id", async () => {
  // Display a live user message before its persisted identity is known.
  const { controller, transport } = await connectedHarness();
  const store = wiredStore(controller);
  const message = {
    role: "user",
    content: [{ type: "text", text: "continue here" }],
    timestamp: 1,
  };
  transport.emitFrame({ type: "message_end", message });
  const displayId = controller.snapshot().entries[0]!.id;
  const revision = store.transcriptRevision;

  // A finished turn makes the row branchable without replacing the conversation.
  transport.emitFrame({ type: "agent_end", messages: [] });
  await answerNextCommand(transport, "get_entries", historyReply({ messages: [message] }));
  await Promise.resolve();
  expect(controller.snapshot().entries[0]!.id).toBe(displayId);
  expect(store.transcriptRevision).toBe(revision);
  expect(store.getSnapshot()?.branchableEntryIds).toEqual([displayId]);

  // The selected display row resolves to the saved entry when rewinding.
  const branching = controller.rewindToMessage(MINIMAL_SESSION_STATE.sessionId, displayId);
  expect(controller.snapshot().connectionState).toBe("changing-session");
  await expect(
    controller.handleIntent({ kind: "prompt", text: "Do not queue this" }),
  ).rejects.toThrow(/not ready/);
  expect(controller.snapshot().pendingQueue).toEqual([]);
  await answerNextCommand(transport, "get_entries", historyReply({ messages: [message] }));
  await waitForCommand(transport, "navigate_tree");
  expect(requireWrittenFrame<{ entryId: string }>(transport, "navigate_tree").entryId).toBe(
    "entry-0",
  );
  await answerNextCommand(transport, "navigate_tree", { cancelled: true });
  expect(await branching).toBe(false);
  controller.dispose();
});

for (const change of ["new_session", "switch_session"] as const) {
  test(`${change} clears an unacknowledged branch draft only after the session changes`, async () => {
    // Finish a prompt and branch while no composer is mounted to acknowledge restoration.
    const { controller, transport } = await connectedHarness();
    const message = {
      role: "user",
      content: [
        { type: "text", text: "Branch draft" },
        { type: "image", mimeType: "image/png", data: "AAAA" },
      ],
      timestamp: 1,
    };
    transport.emitFrame({ type: "message_end", message });
    const displayId = controller.snapshot().entries[0]!.id;
    transport.emitFrame({ type: "agent_end", messages: [] });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [message] }));
    await settle();
    const branching = controller.rewindToMessage(MINIMAL_SESSION_STATE.sessionId, displayId);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [message] }));
    await answerNextCommand(transport, "navigate_tree", {
      cancelled: false,
      editorText: "Branch draft",
    });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    expect(await branching).toBe(true);
    const restore = controller.snapshot().composerRestore;
    expect(restore).toMatchObject({
      sessionId: MINIMAL_SESSION_STATE.sessionId,
      text: "Branch draft",
      images: [{ type: "image", mimeType: "image/png", data: "AAAA" }],
    });

    // Cancelling a session change keeps the original session's pending draft recoverable.
    const cancelled =
      change === "new_session" ? controller.newSession() : controller.switchSession("/next.jsonl");
    await answerNextCommand(transport, change, { cancelled: true });
    expect(await cancelled).toBe(false);
    expect(controller.snapshot().composerRestore).toEqual(restore);

    // Leaving the child session clears the pending text and images from future snapshots.
    const changed =
      change === "new_session" ? controller.newSession() : controller.switchSession("/next.jsonl");
    await answerNextCommand(transport, change, { cancelled: false });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      sessionId: "next",
    });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    expect(await changed).toBe(true);
    expect(controller.snapshot().sessionState?.sessionId).toBe("next");
    expect(controller.snapshot().composerRestore).toBeUndefined();
    controller.dispose();
  });
}

/**
 * Advertises whether the CLI can generate a session title.
 *
 * @param transport the transport receiving the command update
 * @param supported whether generated titles are supported
 */
function advertiseGeneratedRename(transport: FakeAgentTransportAdapter, supported = true): void {
  transport.emitFrame({
    type: "available_commands_update",
    commands: [
      {
        name: "rename",
        description: supported
          ? "Rename the current session (omit title to generate)"
          : "Rename the current session",
        input: { hint: supported ? "[title]" : "<title>" },
        source: "builtin",
      },
    ],
  });
}

describe("SessionController — unexpected process exit", () => {
  test("marks an idle connection dead and retains exit evidence in snapshots and deltas", async () => {
    const { controller, transport, logger } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    try {
      transport.emitExit(17, "last stderr line");
      expect(controller.snapshot()).toMatchObject({
        connectionState: "dead",
        processExit: { code: 17, stderrTail: "last stderr line" },
        isStreaming: false,
      });
      expect(deltas).toContainEqual({
        kind: "connectionState",
        value: "dead",
        processExit: { code: 17, stderrTail: "last stderr line" },
      });
      expect(logger.warnings.join("\n")).not.toContain("last stderr line");
    } finally {
      controller.dispose();
    }
  });

  test("retains a protocol-error reason in snapshots and deltas", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    try {
      transport.emitExit(null, "", "protocol_error");
      expect(controller.snapshot()).toMatchObject({
        connectionState: "dead",
        processExit: { code: null, stderrTail: "", reason: "protocol_error" },
        isStreaming: false,
      });
      expect(deltas).toContainEqual({
        kind: "connectionState",
        value: "dead",
        processExit: { code: null, stderrTail: "", reason: "protocol_error" },
      });
    } finally {
      controller.dispose();
    }
  });

  test("settles unfinished work while retaining partial transcript and the original session file", async () => {
    const { controller, transport } = await connectedHarness();
    const messages: ConversationMessage[] = [];
    const deltas: HostDelta[] = [];
    controller.onOutboundMessage((message) => messages.push(message));
    controller.onDelta((delta) => deltas.push(delta));
    try {
      const model = controller.setModel("provider", "model");
      await answerNextCommand(transport, "set_model", {});
      await answerNextCommand(transport, "get_state", {
        ...MINIMAL_SESSION_STATE,
        sessionFile: "/original/session.jsonl",
      });
      await model;
      transport.emitFrame({
        type: "message_end",
        message: { role: "user", content: "Keep this conversation", timestamp: 1 },
      });
      const prompt = controller.handleIntent({ kind: "prompt", text: "Run", echoId: "echo-run" });
      transport.emitFrame({ type: "agent_start" });
      await controller.handleIntent({
        kind: "prompt",
        text: "Do not replay",
        echoId: "echo-queued",
      });
      transport.emitFrame({
        type: "message_start",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Partial answer" }],
          timestamp: 2,
        },
      });
      transport.emitFrame({
        type: "tool_execution_start",
        toolCallId: "tool-1",
        toolName: "bash",
        args: { command: "work" },
      });
      transport.emitFrame({
        type: "extension_ui_request",
        method: "select",
        approval: true,
        id: "approval-1",
        title: "Allow tool: bash",
        options: ["Approve", "Deny"],
      });
      transport.emitFrame(askForm("ask-1", 10));
      transport.emitFrame({
        type: "extension_ui_request",
        method: "input",
        id: "input-1",
        title: "Input",
      });
      transport.emitFrame({
        type: "subagent_lifecycle",
        payload: { id: "worker", index: 0, agent: "scout", status: "started" },
      });
      const compact = controller.compact();
      const rejectedPrompt = prompt.catch((error: unknown) => error);
      const rejectedCompact = compact.catch((error: unknown) => error);

      vi.useFakeTimers();

      // Hold newer previews until exit to exercise the coalescer's stale values.
      transport.emitFrame({
        type: "message_update",
        messageId: "assistant-1",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: " survives" },
      });
      transport.emitFrame({
        type: "tool_execution_update",
        toolCallId: "tool-1",
        toolName: "bash",
        args: { command: "work" },
        partialResult: { content: [{ type: "text", text: "Partial tool output" }] },
      });
      deltas.length = 0;
      transport.emitExit(9, "stopped");
      expect(await rejectedPrompt).toBeInstanceOf(Error);
      expect(await rejectedCompact).toBeInstanceOf(Error);
      expect(controller.snapshot()).toMatchObject({
        connectionState: "dead",
        processExit: { code: 9, stderrTail: "stopped" },
        sessionState: {
          sessionFile: "/original/session.jsonl",
          isStreaming: false,
          isCompacting: false,
          queuedMessageCount: 0,
          hasPendingAsyncWork: false,
          isSettled: true,
        },
        isStreaming: false,
        activeTools: [],
        pendingApprovals: [],
        pendingAsk: undefined,
        pendingGenericRequests: [],
        pendingQueue: [],
        streamingMessage: undefined,
        subagents: [{ id: "worker", status: "aborted" }],
      });
      expect(controller.snapshot().entries).toMatchObject([
        { message: { role: "user", content: "Keep this conversation" } },
        {
          message: {
            role: "assistant",
            content: [{ type: "text", text: "Partial answer survives" }],
            stopReason: "error",
          },
        },
        {
          message: {
            role: "toolResult",
            toolCallId: "tool-1",
            isError: true,
          },
        },
      ]);
      const toolResult = controller.snapshot().entries.at(-1);
      expect(
        toolResult?.type === "message" && toolResult.message.role === "toolResult"
          ? toolResult.message.content
          : undefined,
      ).toContainEqual({ type: "text", text: "Partial tool output" });
      expect(messages).toContainEqual({ kind: "promptSettled", echoId: "echo-run" });
      expect(messages).toContainEqual({ kind: "promptSettled", echoId: "echo-queued" });
      const snapshot = structuredClone(controller.snapshot());
      const written = transport.written.length;
      transport.emitFrame({ type: "agent_start" });
      transport.emitFrame({
        type: "tool_execution_start",
        toolCallId: "late",
        toolName: "bash",
        args: {},
      });
      vi.advanceTimersByTime(30);
      expect(controller.snapshot()).toEqual(snapshot);
      expect(transport.written.length).toBe(written);
      expect(deltas.filter((delta) => delta.kind === "activeTools")).toEqual([
        { kind: "activeTools", value: [] },
      ]);
      expect(deltas.filter((delta) => delta.kind === "streamingMessage")).toEqual([
        { kind: "streamingMessage", value: undefined },
      ]);
    } finally {
      controller.dispose();
      vi.useRealTimers();
    }
  });

  test("does not requeue a follow-up rejected by process exit", async () => {
    const { controller, transport } = await connectedHarness();
    try {
      transport.emitFrame({ type: "agent_start" });
      await controller.handleIntent({ kind: "prompt", text: "queued", echoId: "echo-queued" });
      transport.emitFrame({ type: "agent_end" });
      transport.emitExit(1);
      await flushMicrotasks();
      expect(controller.snapshot().pendingQueue).toEqual([]);
    } finally {
      controller.dispose();
    }
  });

  test("ignores a state response resolved immediately before process exit", async () => {
    const { controller, transport } = await connectedHarness();
    try {
      const model = controller.setModel("provider", "model");
      await answerNextCommand(transport, "set_model", {});
      await waitForCommand(transport, "get_state");
      respondToNextCommand(transport, "get_state", {
        ...MINIMAL_SESSION_STATE,
        sessionFile: "/late/session.jsonl",
        isStreaming: true,
        isCompacting: true,
      });
      transport.emitExit(1);
      await model;
      expect(controller.snapshot()).toMatchObject({
        connectionState: "dead",
        sessionState: { sessionId: "s1", isStreaming: false, isCompacting: false },
      });
      expect(controller.snapshot().sessionState?.sessionFile).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  test("does not replace retained history with a page resolved immediately before exit", async () => {
    const { controller, transport } = await connectedHarness();
    try {
      transport.emitFrame({
        type: "message_end",
        message: { role: "user", content: "Retained history", timestamp: 1 },
      });
      transport.emitFrame({ type: "manual_compaction_start" });
      transport.emitFrame({
        type: "manual_compaction_end",
        aborted: false,
        result: { summary: "Summary", firstKeptEntryId: "e1", tokensBefore: 10 },
      });
      await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
      await waitForCommand(transport, "get_entries");
      respondToNextCommand(
        transport,
        "get_entries",
        historyReply({
          messages: [{ role: "user", content: "Late replacement", timestamp: 2 }],
        }),
      );
      transport.emitExit(1);
      // The late reply's continuation must find the connection gone.
      await settle();
      expect(controller.snapshot().entries).toMatchObject([
        { message: { content: "Retained history" } },
      ]);
    } finally {
      controller.dispose();
    }
  });

  test("cannot become ready when its final connection response races process exit", async () => {
    const { controller, transport } = buildHarness();
    try {
      driveHandshake(transport);
      const connecting = controller.connect();
      await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
      await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
      await answerNextCommand(transport, "set_host_tools", { toolNames: [] });
      await answerNextCommand(transport, "set_host_uri_schemes", { schemes: [] });
      await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
      await waitForCommand(transport, "get_subagents");
      respondToNextCommand(transport, "get_subagents", {
        subagents: [{ id: "late-worker", index: 0, agent: "scout", status: "running" }],
      });
      transport.emitExit(1);
      await connecting;
      expect(controller.snapshot().connectionState).toBe("dead");
      expect(controller.snapshot().subagents).toEqual([]);
    } finally {
      controller.dispose();
    }
  });

  test("ignores exit after the controller is intentionally disposed", async () => {
    const { controller, transport, logger } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    controller.dispose();
    transport.emitExit(0, "intentional shutdown");
    expect(deltas).toEqual([]);
    expect(controller.snapshot().connectionState).toBe("ready");
    expect(logger.warnings).toEqual([]);
  });
});

describe("SessionController — live transcript events", () => {
  test("message_start/update set streamingMessage and isStreaming reflects it", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "message_start",
      message: { role: "assistant", content: [], model: "m", timestamp: 1 },
    });

    const snapshot = controller.snapshot();
    expect(snapshot.streamingMessage).toMatchObject({ role: "assistant" });
    expect(snapshot.isStreaming).toBe(true);
  });

  test("message_end appends to entries and clears streamingMessage", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "message_start",
      message: { role: "assistant", content: [], model: "m", timestamp: 1 },
    });
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "done" }],
        model: "m",
        timestamp: 1,
      },
    });

    const snapshot = controller.snapshot();
    expect(snapshot.streamingMessage).toBeUndefined();
    expect(snapshot.entries).toHaveLength(1);
  });

  test("keeps the assistant preview in the webview after a nested advisor delivery", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    const assistant = {
      role: "assistant",
      content: [{ type: "text", text: "Working" }],
      model: "m",
      timestamp: 1,
    };

    transport.emitFrame({ type: "message_start", message: assistant });
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "custom",
        customType: "advisor",
        display: true,
        content: "Check the implementation.",
        details: {},
        timestamp: 2,
      },
    });

    expect(deltas.filter((delta) => delta.kind === "streamingMessage").at(-1)).toMatchObject({
      kind: "streamingMessage",
      value: assistant,
    });
  });

  test("a token burst reaches the webview as its newest value, before the entry it ends with", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    const assistant = (text: string) => ({
      role: "assistant",
      content: [{ type: "text", text }],
      model: "m",
      timestamp: 1,
    });

    // Many updates inside one frame collapse into a single delta carrying the newest text.
    vi.useFakeTimers();
    try {
      transport.emitFrame({ type: "message_start", message: assistant("") });
      for (const text of ["He", "Hell", "Hello"]) {
        transport.emitFrame({ type: "message_update", message: assistant(text) });
      }
      expect(deltas).toEqual([]);
      vi.advanceTimersByTime(20);
      expect(deltas).toEqual([
        { kind: "streamingMessage", value: expect.objectContaining(assistant("Hello")) },
      ]);
    } finally {
      vi.useRealTimers();
    }

    // The held clear is sent before the appended entry, never after it.
    deltas.length = 0;
    transport.emitFrame({ type: "message_update", message: assistant("Hello!") });
    transport.emitFrame({ type: "message_end", message: assistant("Hello!") });
    expect(deltas.map((delta) => delta.kind)).toEqual(["streamingMessage", "entriesAppended"]);
    expect(deltas[0]).toEqual({ kind: "streamingMessage", value: undefined });
  });

  test("a user-invoked /skill: message_end lands as the user's own invocation, not the expanded body", async () => {
    const { controller, transport } = await connectedHarness();
    const appended: HostDelta[] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "entriesAppended") {
        appended.push(delta);
      }
    });

    transport.emitFrame({
      type: "message_end",
      message: {
        role: "custom",
        customType: "skill-prompt",
        attribution: "user",
        display: true,
        content: "…expanded SKILL.md body…",
        details: { name: "ponytail", args: "", path: "/skills/ponytail/SKILL.md" },
        timestamp: 1,
      },
    });

    expect(appended).toHaveLength(1);
    const entry = appended[0]?.kind === "entriesAppended" ? appended[0].entries[0] : undefined;
    if (!entry || entry.type !== "message") {
      throw new Error("expected a message entry");
    }

    // A user entry is what the webview's optimistic-echo reconciliation
    // consumes; anything else (or nothing) leaves the send's echo stranded
    // and shifts every later prompt's echo onto the wrong message.
    expect(entry.message).toMatchObject({ role: "user", content: "/skill:ponytail" });
  });

  test("a fileMention message_end does not re-append the previous entry", async () => {
    const { controller, transport } = await connectedHarness();
    const appended: HostDelta[] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "entriesAppended") {
        appended.push(delta);
      }
    });

    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "look at @src/app.ts", timestamp: 1 },
    });

    // omp emits an extra role:"fileMention" message for the mention; the
    // wire adapter drops it, so the controller must not re-send the last entry.
    transport.emitFrame({
      type: "message_end",
      message: { role: "fileMention", files: [], timestamp: 2 },
    });

    expect(appended).toHaveLength(1);
    expect(controller.snapshot().entries).toHaveLength(1);
  });

  test("tool_execution_start/end are reflected in activeTools", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
    });
    expect(controller.snapshot().activeTools).toHaveLength(1);

    transport.emitFrame({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: "done",
    });
    expect(controller.snapshot().activeTools).toHaveLength(0);
  });

  test("a background job's last frame settles the card of the call that started it", async () => {
    const { controller, transport } = await connectedHarness();
    const running = {
      content: [{ type: "text", text: "Started job bun-test" }],
      details: { async: { state: "running" } },
    };
    transport.emitFrame({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
    });
    transport.emitFrame({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: running,
    });
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        ...running,
        timestamp: 1,
      },
    });

    // While the job runs its frames update the returned call's output.
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "entryReplaced" || delta.kind === "activeTools") {
        deltas.push(delta);
      }
    });
    transport.emitFrame({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: { content: [{ type: "text", text: "tick" }], details: running.details },
    });
    // Job output is held for about one frame.
    await Bun.sleep(25);
    expect(deltas).toMatchObject([
      { kind: "entryReplaced", entry: { message: { content: [{ text: "tick" }] } } },
    ]);

    // The job finishes after the call returned: the frame replaces the row and never revives the call.
    transport.emitFrame({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: {
        content: [{ type: "text", text: "12 pass" }],
        details: { async: { state: "completed" } },
      },
    });
    await Bun.sleep(25);

    expect(deltas.map((delta) => delta.kind)).toEqual(["entryReplaced", "entryReplaced"]);
    const snapshot = controller.snapshot();
    expect(snapshot.activeTools).toHaveLength(0);
    expect(snapshot.entries).toHaveLength(1);
    expect(snapshot.entries[0]).toMatchObject({
      message: { role: "toolResult", content: [{ text: "12 pass" }], isError: false },
    });
  });

  test("a background job is lost with the omp process that ran it", async () => {
    // A command returns while its job runs on.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        content: [{ type: "text", text: "compiling" }],
        details: { async: { state: "running" } },
        timestamp: 1,
      },
    });
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));

    // omp exits before the job ends.
    transport.emitExit(1);

    // The row keeps its output and no longer claims to run.
    expect(deltas).toContainEqual(
      expect.objectContaining({
        kind: "entryReplaced",
        entry: expect.objectContaining({
          message: expect.objectContaining({
            content: [{ type: "text", text: "compiling" }],
            details: { async: { state: "lost" } },
          }),
        }),
      }),
    );
  });

  test("a job that settles while omp holds the call's result back still shows its final output", async () => {
    const { controller, transport } = await connectedHarness();
    const running = {
      content: [{ type: "text", text: "Started job bun-test" }],
      details: { async: { state: "running" } },
    };
    transport.emitFrame({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
    });
    transport.emitFrame({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: running,
    });

    // omp writes the result after every earlier parallel call has one, so the job can finish first.
    transport.emitFrame({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: {
        content: [{ type: "text", text: "12 pass" }],
        details: { async: { state: "completed" } },
      },
    });
    expect(controller.snapshot().activeTools).toHaveLength(0);

    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        ...running,
        timestamp: 1,
      },
    });

    const snapshot = controller.snapshot();
    expect(snapshot.activeTools).toHaveLength(0);
    expect(snapshot.entries[0]).toMatchObject({
      message: { role: "toolResult", content: [{ text: "12 pass" }], isError: false },
    });
  });

  test("subagent progress persists after its terminal lifecycle event", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "subagent_lifecycle",
      payload: {
        id: "agent-1",
        index: 0,
        agent: "scout",
        status: "started",
        parentToolCallId: "task-1",
      },
    });
    transport.emitFrame({
      type: "subagent_progress",
      payload: {
        index: 0,
        agent: "scout",
        task: "Read ports/cli.ts",
        parentToolCallId: "task-1",
        progress: {
          id: "agent-1",
          status: "running",
          currentTool: "read",
          resolvedModel: "anthropic/claude-x",
          contextWindow: 200000,
          contextTokens: 12000,
        },
      },
    });
    expect(controller.snapshot().subagents[0]).toMatchObject({
      model: "anthropic/claude-x",
      contextWindow: 200000,
      contextTokens: 12000,
    });

    // The async launch returns an older pending snapshot after live execution has started.
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolName: "task",
        toolCallId: "task-1",
        content: [],
        timestamp: 1,
        details: { progress: [{ id: "agent-1", index: 0, agent: "scout", status: "pending" }] },
      },
    });
    expect(controller.snapshot().subagents[0]?.status).toBe("running");
    transport.emitFrame({
      type: "subagent_lifecycle",
      payload: {
        id: "agent-1",
        index: 0,
        agent: "scout",
        status: "completed",
        parentToolCallId: "task-1",
      },
    });

    // A delayed launch snapshot cannot turn a terminal lifecycle back into running work.
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolName: "task",
        toolCallId: "task-1",
        content: [],
        timestamp: 1,
        details: { progress: [{ id: "agent-1", index: 0, agent: "scout", status: "running" }] },
      },
    });

    expect(controller.snapshot().subagents).toEqual([
      {
        id: "agent-1",
        index: 0,
        agent: "scout",
        status: "completed",
        task: "Read ports/cli.ts",
        parentToolCallId: "task-1",
        launchRank: 0,
        currentTool: "read",
        model: "anthropic/claude-x",
        contextWindow: 200000,
        contextTokens: 12000,
      },
    ]);
  });

  test("agent_start/agent_end toggle the streaming delta independent of any message", async () => {
    const { controller, transport } = await connectedHarness();
    const streamingDeltas: boolean[] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "streaming") {
        streamingDeltas.push(delta.value);
      }
    });

    transport.emitFrame({ type: "agent_start" });
    transport.emitFrame({ type: "agent_end" });

    expect(streamingDeltas).toEqual([true, false]);
  });

  test("agent_start alone marks the snapshot streaming, before any message arrives", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({ type: "agent_start" });

    // A webview reattaching right here must see the Stop button, not Send —
    // agent_start can precede the first message frame.
    expect(controller.snapshot().isStreaming).toBe(true);
  });

  test("newSession replaces the transcript via an entriesReplaced delta", async () => {
    const { controller, transport } = await connectedHarness();

    // Populate the old conversation, the one a naive append-delta would
    // leave on screen.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "old chat", timestamp: 1 },
    });

    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));

    const newSessionPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages: [],
      }),
    );
    await newSessionPromise;

    const kinds = deltas.map((d) => d.kind);
    expect(kinds).toContain("entriesReplaced");
    expect(kinds).not.toContain("entriesAppended");

    // The fresh session's empty transcript REPLACES the old one.
    expect(controller.snapshot().entries).toHaveLength(0);
  });

  test("newSession clears queued prompts and streaming state from the previous session", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "agent_start" });
    await controller.handleIntent({ kind: "prompt", text: "queued follow-up" });

    const newSessionPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await newSessionPromise;

    expect(controller.snapshot().pendingQueue).toEqual([]);
    expect(controller.snapshot().isStreaming).toBe(false);
  });

  for (const command of ["switch_session", "new_session"] as const) {
    test.each(["command", "state", "history"] as const)(
      `${command} stops accepting prompts after a timeout during %s`,
      async (phase) => {
        const { controller, transport, client } = await connectedHarness();
        const store = new HostStore();
        store.handleMessage({ kind: "snapshot", state: controller.snapshot() });
        controller.onDelta((delta) => store.handleMessage({ kind: "delta", delta }));
        transport.emitFrame({
          type: "message_end",
          message: { role: "user", content: "Conversation A", timestamp: 1 },
        });
        const entries = structuredClone(controller.snapshot().entries);
        vi.useFakeTimers();
        try {
          // Time out either admission or the reads required to display the new conversation.
          const changing = (
            command === "switch_session"
              ? controller.switchSession("/session-b.jsonl")
              : controller.newSession()
          ).catch((error: unknown) => error);
          if (phase !== "command") {
            respondToNextCommand(transport, command, { cancelled: false });
            await flushMicrotasks();
          }
          if (phase === "history") {
            respondToNextCommand(transport, "get_state", {
              ...MINIMAL_SESSION_STATE,
              sessionId: "session-b",
            });
            await flushMicrotasks();
          }
          transport.emitFrame({
            type: "extension_ui_request",
            id: "switch-confirmation",
            method: "confirm",
            title: "Switch session?",
            message: "Confirm the session change",
          });
          vi.advanceTimersByTime(30_000);
          expect(await changing).toMatchObject({ code: "request_timeout" });
          expect(controller.snapshot()).toMatchObject({
            connectionState: "dead",
            processExit: undefined,
            pendingGenericRequests: [],
            entries,
          });
          expect(store.getSnapshot()?.connectionState).toBe("dead");

          // The still-running CLI must receive cancellation rather than lose its dialog reply.
          expect(transport.written).toContainEqual({
            type: "extension_ui_response",
            id: "switch-confirmation",
            cancelled: true,
          });

          // A late successful response and events from B cannot revive the uncertain controller.
          const timedOutCommand =
            phase === "command" ? command : phase === "state" ? "get_state" : "get_entries";
          respondToNextCommand(
            transport,
            timedOutCommand,
            phase === "command"
              ? { cancelled: false }
              : phase === "state"
                ? { ...MINIMAL_SESSION_STATE, sessionId: "session-b" }
                : historyReply({ messages: [] }),
          );
          transport.emitFrame({ type: "agent_start" });
          transport.emitFrame({
            type: "message_end",
            message: { role: "user", content: "Conversation B", timestamp: 2 },
          });
          for (const steer of [false, true]) {
            await expect(
              controller.handleIntent({ kind: "prompt", text: "Do not send to B", steer }),
            ).rejects.toThrow();
          }
          expect(controller.snapshot().entries).toEqual(entries);
          expect(controller.snapshot().connectionState).toBe("dead");
          expect(
            transport.written.filter((frame) => "type" in frame && frame.type === "prompt"),
          ).toEqual([]);
        } finally {
          controller.dispose();
          client.dispose();
          vi.useRealTimers();
        }
      },
    );
  }

  test("an uncertain connection rejects later CLI requests without executing editor tools", async () => {
    const { controller, transport, client, hostTools, hostUris } = await connectedHarness();
    vi.useFakeTimers();
    try {
      const changing = controller.switchSession("/session-b.jsonl").catch(() => undefined);
      vi.advanceTimersByTime(30_000);
      await changing;

      // Late requests must fail explicitly while the old CLI remains alive awaiting restart.
      transport.emitFrame({
        type: "extension_ui_request",
        id: "late-dialog",
        method: "confirm",
        title: "Continue?",
        message: "The connection is no longer usable",
      });
      transport.emitFrame({
        type: "extension_ui_request",
        id: "late-form",
        method: "form",
        html: '<form><label>Name <input name="n"></label></form>',
      });
      transport.emitFrame({
        type: "host_tool_call",
        id: "late-tool",
        toolName: "ide_openFile",
        arguments: { path: "session-b.ts" },
      });
      transport.emitFrame({
        type: "host_uri_request",
        id: "late-uri",
        operation: "read",
        url: "vscode://session-b.ts",
      });
      expect(hostTools.calls).toEqual([]);
      expect(hostUris.calls).toEqual([]);
      expect(transport.written).toContainEqual({
        type: "extension_ui_response",
        id: "late-dialog",
        cancelled: true,
      });
      expect(transport.written).toContainEqual({
        type: "extension_ui_response",
        id: "late-form",
        cancelled: true,
      });
      expect(transport.written).toContainEqual(
        expect.objectContaining({ type: "host_tool_result", id: "late-tool", isError: true }),
      );
      expect(transport.written).toContainEqual(
        expect.objectContaining({
          type: "host_uri_result",
          id: "late-uri",
          error: expect.any(String),
        }),
      );
    } finally {
      controller.dispose();
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("editor context distinguishes an inactive file from closing the last text tab", async () => {
    const { controller, editor } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    expect(controller.snapshot().isActiveTabAttachable).toBe(false);

    for (const listener of editor.activeFileListeners) {
      listener("src/app.ts", true);
    }
    expect(controller.snapshot().activeFile).toBe("src/app.ts");
    expect(controller.snapshot().isActiveTabAttachable).toBe(true);

    for (const listener of editor.activeFileListeners) {
      listener(undefined, true);
    }
    expect(controller.snapshot().activeFile).toBeUndefined();
    expect(controller.snapshot().isActiveTabAttachable).toBe(true);
    for (const listener of editor.activeFileListeners) {
      listener(undefined, false);
    }
    expect(controller.snapshot().isActiveTabAttachable).toBe(false);
    expect(deltas.at(-1)).toEqual({
      kind: "activeFile",
      value: undefined,
      isActiveTabAttachable: false,
    });
  });

  test("keeps the cached active file absolute when the session working folder changes", () => {
    const workspace = new WorkspaceFoldersAdapter(() => ["/workspace"], "/workspace");
    const { controller } = buildHarness(["/workspace"], "src/app.ts", workspace);

    workspace.select("/other");

    expect(controller.snapshot().activeFile).toBe("/workspace/src/app.ts");
    controller.dispose();
  });

  test("requestSessionStats sends get_session_stats and emits sessionStats", async () => {
    const { controller, transport } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    const intentPromise = controller.handleIntent({
      kind: "requestSessionStats",
      requestId: "r1",
    });
    await answerNextCommand(transport, "get_session_stats", {
      sessionFile: "/tmp/s.jsonl",
      sessionId: "s1",
      userMessages: 2,
      assistantMessages: 3,
      toolCalls: 5,
      toolResults: 5,
      totalMessages: 10,
      tokens: { input: 1, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 3 },
      premiumRequests: 0,
      cost: 0.25,
    });
    await intentPromise;

    expect(outbound).toHaveLength(1);
    expect(outbound[0]).toMatchObject({
      kind: "sessionStats",
      requestId: "r1",
      stats: { toolCalls: 5, totalMessages: 10, cost: 0.25 },
    });

    // The narrowed summary drops the RPC-only fields.
    expect(JSON.stringify(outbound[0])).not.toContain("sessionFile");
  });

  test("requestContextBreakdown answers with omp's breakdown", async () => {
    // Ask for the breakdown of a connected session.
    const { controller, transport } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));
    const breakdown = {
      contextWindow: 1000,
      usedTokens: 100,
      autoCompactBufferTokens: 150,
      freeTokens: 750,
      categories: [{ id: "system-prompt", label: "System Prompt", tokens: 100 }],
    };
    const pending = controller.handleIntent({ kind: "requestContextBreakdown", requestId: "r1" });

    // The webview gets the categories together with the token count they add up to.
    await answerNextCommand(transport, "get_context_breakdown", breakdown);
    await pending;
    expect(outbound as unknown[]).toEqual([
      { kind: "contextBreakdown", requestId: "r1", breakdown },
    ]);
  });

  test("requestSessionStats forwards tokensMissingCalls only when positive", async () => {
    // Prepare a connected session and collect outbound webview messages.
    const { controller, transport } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));
    const baseStats = {
      sessionId: "s1",
      userMessages: 1,
      assistantMessages: 1,
      toolCalls: 0,
      toolResults: 0,
      totalMessages: 2,
      tokens: { input: 10, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 30 },
      premiumRequests: 0,
      cost: 0,
    };

    // Request stats when some provider calls omitted token counts.
    const withMissing = controller.handleIntent({ kind: "requestSessionStats", requestId: "r1" });
    await answerNextCommand(transport, "get_session_stats", {
      ...baseStats,
      tokensMissingCalls: 2,
    });
    await withMissing;

    // Request stats again when every call reported token counts.
    const withoutMissing = controller.handleIntent({
      kind: "requestSessionStats",
      requestId: "r2",
    });
    await answerNextCommand(transport, "get_session_stats", {
      ...baseStats,
      tokensMissingCalls: 0,
    });
    await withoutMissing;

    // Verify positive counts are forwarded and zero counts are omitted.
    expect(outbound[0]).toMatchObject({
      kind: "sessionStats",
      requestId: "r1",
      stats: { tokensMissingCalls: 2 },
    });
    expect(outbound[1]).toMatchObject({ kind: "sessionStats", requestId: "r2" });
    expect("tokensMissingCalls" in (outbound[1] as { stats: object }).stats).toBe(false);
  });

  test("a session tree request answers with the projection of get_entries", async () => {
    const { controller, transport } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));
    const user = (id: string, parentId: string | null) => ({
      type: "message",
      id,
      parentId,
      message: { role: "user", content: [{ type: "text", text: id }] },
    });

    const intentPromise = controller.handleIntent({
      kind: "requestSessionTree",
      requestId: "t1",
    });
    await answerNextCommand(transport, "get_entries", {
      entries: [user("A", null), user("B", "A"), user("C", "A")],
      leafId: "C",
    });
    await intentPromise;

    expect(outbound).toEqual([
      {
        kind: "sessionTreeResult",
        requestId: "t1",
        tree: {
          sessionId: MINIMAL_SESSION_STATE.sessionId,
          nodes: [
            { id: "A", parentId: null, text: "A", onActivePath: true, tip: "C" },
            { id: "B", parentId: "A", text: "B", onActivePath: false, tip: "B" },
            { id: "C", parentId: "A", text: "C", onActivePath: true, tip: "C" },
          ],
        },
      },
    ]);
    controller.dispose();
  });

  test("navigateTree sends the entry to navigate_tree", async () => {
    const { controller, transport } = await connectedHarness();

    const moving = controller.navigateTree(MINIMAL_SESSION_STATE.sessionId, "B");
    await answerNextCommand(transport, "get_entries", {
      entries: [{ type: "message", id: "B", message: { role: "user", content: "b" } }],
      leafId: "B",
    });
    await waitForCommand(transport, "navigate_tree");
    expect(requireWrittenFrame<{ entryId: string }>(transport, "navigate_tree").entryId).toBe("B");
    await answerNextCommand(transport, "navigate_tree", { cancelled: true });

    expect(await moving).toBe(false);
    controller.dispose();
  });

  test.each(["branch", "clear", "switch away and back"])(
    "loop dividers do not come back after a %s",
    async (change) => {
      // A saved row has a divider behind it.
      const { controller, transport } = await connectedHarness();
      const message = { role: "user", content: "before the loop", timestamp: 1 };
      transport.emitFrame({ type: "message_end", message });
      transport.emitFrame({ type: "loop_updated", loop: { state: "running" } });
      transport.emitFrame({ type: "loop_updated", loop: { state: "running" } });
      const dividers = () =>
        controller
          .snapshot()
          .entries.filter((e) => e.type === "custom_message" && e.customType === "loop").length;
      expect(dividers()).toBe(1);

      // Answer every command until the change is done; the new history has the same row.
      const history = {
        entries: [{ type: "message", id: "A", parentId: null, message }],
        leafId: "A",
      };
      const answers: Record<string, unknown> = {
        get_state: MINIMAL_SESSION_STATE,
        get_entries: history,
        navigate_tree: { cancelled: false },
        clear_context: { droppedCount: 1 },
        get_subagents: { subagents: [] },
        switch_session: { cancelled: false },
      };
      const { sessionId } = MINIMAL_SESSION_STATE;
      const changing =
        change === "branch"
          ? controller.navigateTree(sessionId, "A")
          : change === "clear"
            ? controller.clearContext()
            : controller.switchSession("/other.jsonl");

      // Turning the loop on meanwhile would reach whichever session omp has then.
      await controller.handleIntent({ kind: "enableLoop" });
      await answerUntilDone(transport, changing, answers);

      expect(dividers()).toBe(0);
      expect(controller.snapshot().entries.some((entry) => entry.type === "message")).toBe(true);
      expect(transport.written.some((f) => "message" in f && f.message === "/loop")).toBe(false);
      controller.dispose();
    },
  );

  test("navigateTree for another session is ignored", async () => {
    const { controller } = await connectedHarness();

    expect(await controller.navigateTree("other-session", "B")).toBe(false);
    controller.dispose();
  });

  test("available_commands_update populates availableCommands", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "available_commands_update",
      commands: [
        { name: "context", source: "builtin" },
        { name: "cost", source: "builtin" },
      ],
    });

    expect(controller.snapshot().availableCommands).toEqual([
      { name: "context", source: "builtin" },
      { name: "cost", source: "builtin" },
    ]);
  });

  test("an advisor or extended-context reply re-reads get_state, which drives the toggles", async () => {
    const { controller, transport } = await connectedHarness();

    // omp sends no state after a slash command, so the reply makes the extension read it.
    transport.emitFrame({ type: "command_output", text: "Advisor enabled." });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      advisorEnabled: true,
      advisors: [{ name: "default", status: "running", model: { provider: "p", id: "m" } }],
      extendedContextEnabled: true,
    });
    await flushMicrotasks();
    expect([...controller.snapshot().activeModeToggles].sort()).toEqual([
      "advisor",
      "extendedContext",
    ]);

    transport.emitFrame({ type: "command_output", text: "Advisor disabled." });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      advisorEnabled: false,
      advisors: [],
      extendedContextEnabled: true,
    });
    await flushMicrotasks();
    expect(controller.snapshot().activeModeToggles).toEqual(["extendedContext"]);
  });

  test("an advisor with no model assigned is off, not on", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "command_output",
      text: "Advisor setting enabled, but no model is assigned to the 'advisor' role.",
    });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      advisorEnabled: true,
      advisors: [{ name: "default", status: "no_model" }],
    });
    await flushMicrotasks();

    expect(controller.snapshot().activeModeToggles).toEqual([]);
  });

  test("a fresh get_state shows the computer mode and an advisor omp enabled by default", async () => {
    const { controller, transport } = await connectedHarness();

    // A reload or a new session reads the state with no command output before it.
    transport.emitFrame({ type: "config_update" });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      computerActive: true,
      advisorEnabled: true,
      advisors: [{ name: "default", status: "running", model: { provider: "p", id: "m" } }],
    });
    await flushMicrotasks();

    expect([...controller.snapshot().activeModeToggles].sort()).toEqual(["advisor", "computer"]);
  });

  test("a fresh get_state's fastModeEnabled reconciles the fast toggle independent of command_output", async () => {
    const { controller, transport } = await connectedHarness();

    const result = controller.setModel("p1", "m1");
    await waitForCommand(transport, "set_model");
    await answerNextCommand(transport, "set_model", { id: "m1", provider: "p1" });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      fastModeEnabled: true,
    });
    await result;

    expect(controller.snapshot().activeModeToggles).toEqual(["fast"]);
  });

  test("newSession clears activeModeToggles left over from the previous session", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "command_output", text: "Fast mode enabled." });
    expect(controller.snapshot().activeModeToggles).toEqual(["fast"]);

    const resultPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await resultPromise;

    expect(controller.snapshot().activeModeToggles).toEqual([]);
  });

  test("'Computer use is unavailable' output marks computer unavailable", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "command_output",
      text: "Computer use is unavailable in this session.",
    });

    expect(controller.snapshot().unavailableModeToggles).toEqual(["computer"]);
  });

  test("switching to a different model clears unavailableModeToggles", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "command_output",
      text: "Computer use is unavailable in this session.",
    });
    expect(controller.snapshot().unavailableModeToggles).toEqual(["computer"]);

    const result = controller.setModel("p1", "m2");
    await waitForCommand(transport, "set_model");
    await answerNextCommand(transport, "set_model", { id: "m2", provider: "p1" });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      model: { id: "m2", provider: "p1" },
    });
    await result;

    expect(controller.snapshot().unavailableModeToggles).toEqual([]);
  });

  test("config_update re-reads the state so the model chip follows a /modelpreset switch", async () => {
    // omp announces the switch only with config_update, without the new state.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "config_update", model: { id: "m2", provider: "p1" } });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      model: { id: "m2", provider: "p1" },
    });
    await settle();

    expect(controller.snapshot().sessionState?.model).toMatchObject({ id: "m2", provider: "p1" });
  });

  test("re-fetching get_state for the same model does not clear unavailableModeToggles", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "command_output",
      text: "Computer use is unavailable in this session.",
    });
    expect(controller.snapshot().unavailableModeToggles).toEqual(["computer"]);

    const result = controller.setThinkingLevel("high");
    await waitForCommand(transport, "set_thinking_level");
    await answerNextCommand(transport, "set_thinking_level", undefined);
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await result;

    expect(controller.snapshot().unavailableModeToggles).toEqual(["computer"]);
  });

  test("an unrecognized event type is silently ignored, never thrown", async () => {
    const { controller, transport } = await connectedHarness();
    expect(() =>
      transport.emitFrame({ type: "some_frame_from_the_future", weird: true }),
    ).not.toThrow();
    expect(controller.snapshot().connectionState).toBe("ready");
  });
});

describe("SessionController — approvals (pass-through, never a decision)", () => {
  test("an approval-shaped select request becomes a pending approval, correlated to its tool call", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: { command: "ls" },
    });
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
      toolCallId: "tc1",
    });

    expect(controller.snapshot().pendingApprovals).toEqual([
      {
        requestId: "req-1",
        title: "Allow tool: bash",
        options: ["Approve", "Deny"],
        toolCallId: "tc1",
      },
    ]);
  });

  test("an approval that names no tool call still renders, just unattached", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });

    expect(controller.snapshot().pendingApprovals).toEqual([
      {
        requestId: "req-1",
        title: "Allow tool: bash",
        options: ["Approve", "Deny"],
      },
    ]);
  });

  test("a select request that isn't approval-shaped (e.g. an ask-tool question) is never tracked as a pending approval", async () => {
    const { controller, transport } = await connectedHarness();

    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      title: "Which color?",
      options: ["Red", "Blue", "Other (type your own)"],
    });

    expect(controller.snapshot().pendingApprovals).toEqual([]);
  });

  test("answering approve forwards Approve and clears the pending approval", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });
    expect(controller.snapshot().pendingApprovals).toHaveLength(1);

    await controller.handleIntent({ kind: "answerApproval", requestId: "req-1", value: "Approve" });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", value: "Approve" },
    ]);
    expect(controller.snapshot().pendingApprovals).toEqual([]);
  });

  test("answering deny forwards Deny and clears the pending approval", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });

    await controller.handleIntent({ kind: "answerApproval", requestId: "req-1", value: "Deny" });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", value: "Deny" },
    ]);
    expect(controller.snapshot().pendingApprovals).toEqual([]);
  });

  test("several approvals can be open at once and answering out of order is legal", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-2",
      method: "select",
      approval: true,
      title: "Allow tool: write",
      options: ["Approve", "Deny"],
    });
    expect(controller.snapshot().pendingApprovals).toHaveLength(2);

    await controller.handleIntent({ kind: "answerApproval", requestId: "req-2", value: "Approve" });

    expect(controller.snapshot().pendingApprovals).toEqual([
      {
        requestId: "req-1",
        title: "Allow tool: bash",
        options: ["Approve", "Deny"],
      },
    ]);
  });

  test("emits a pendingApprovals delta when a request arrives and when it's answered", async () => {
    const { controller, transport } = await connectedHarness();
    const counts: number[] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "pendingApprovals") {
        counts.push(delta.value.length);
      }
    });

    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });
    await controller.handleIntent({ kind: "answerApproval", requestId: "req-1", value: "Approve" });

    expect(counts).toEqual([1, 0]);
  });
});

/**
 * Builds a one-field form request without requiring a tool lifecycle frame.
 *
 * @param requestId the simulated request identifier
 * @param timeout the optional request timeout
 * @returns the form request frame
 */
function askForm(requestId = "ask-1", timeout?: number): RawFrame {
  return formRequest('<form><label>Name <input name="n"></label></form>', requestId, timeout);
}

describe("SessionController — pending question lifecycle", () => {
  test("opens the request before tool start and submits the answer exactly once", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    transport.emitFrame(askForm("ask-1"));
    expect(controller.snapshot().pendingAsk?.requestId).toBe("ask-1");
    expect(controller.snapshot().pendingGenericRequests).toEqual([]);
    expect(transport.written).toEqual([]);
    transport.emitFrame({
      type: "tool_execution_start",
      toolCallId: "tc-ask",
      toolName: "ask",
      args: {},
    });
    const answer = {
      kind: "answerForm" as const,
      requestId: "ask-1",
      answers: [{ kind: "text" as const, text: "Ada" }],
    };
    await controller.handleIntent(answer);
    await controller.handleIntent(answer);
    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "ask-1", data: { n: "Ada" } },
    ]);
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(deltas.at(-1)).toEqual({ kind: "pendingAsk", value: undefined });
  });

  test("cancels once and rejects stale answers", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(askForm());
    await controller.handleIntent({ kind: "answerForm", requestId: "old", cancelled: true });
    expect(transport.written).toEqual([]);
    expect(controller.snapshot().pendingAsk?.requestId).toBe("ask-1");
    await controller.handleIntent({ kind: "answerForm", requestId: "ask-1", cancelled: true });
    await controller.handleIntent({ kind: "answerForm", requestId: "ask-1", cancelled: true });
    expect(transport.written).toEqual([
      {
        type: "extension_ui_response",
        id: "ask-1",
        cancelled: true,
      },
    ]);
    expect(controller.snapshot().pendingAsk).toBeUndefined();
  });

  test("remote timeout cancellation clears only its target without sending another response", async () => {
    const { controller, transport } = await connectedHarness();
    vi.useFakeTimers();
    try {
      transport.emitFrame(askForm("ask-1", 1));
      vi.advanceTimersByTime(10);
      expect(controller.snapshot().pendingAsk?.requestId).toBe("ask-1");
    } finally {
      vi.useRealTimers();
    }
    transport.emitFrame({
      type: "extension_ui_request",
      method: "cancel",
      id: "cancel-old",
      targetId: "old",
    });
    expect(controller.snapshot().pendingAsk?.requestId).toBe("ask-1");
    transport.emitFrame({
      type: "extension_ui_request",
      method: "cancel",
      id: "cancel-1",
      targetId: "ask-1",
    });
    await controller.handleIntent({ kind: "answerForm", requestId: "ask-1", cancelled: true });
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(transport.written).toEqual([]);
  });

  test("an unrelated ask tool completion cannot close a newer request", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(askForm());
    transport.emitFrame({
      type: "tool_execution_end",
      toolName: "ask",
      toolCallId: "old-tool",
      result: {},
    });
    expect(controller.snapshot().pendingAsk?.requestId).toBe("ask-1");
  });

  test("a superseding request cancels the old one and stale cancellation leaves the new one open", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(askForm());
    transport.emitFrame(askForm("ask-2"));
    transport.emitFrame({
      type: "extension_ui_request",
      method: "cancel",
      id: "cancel-1",
      targetId: "ask-1",
    });
    await controller.handleIntent({ kind: "answerForm", requestId: "ask-1", cancelled: true });
    expect(controller.snapshot().pendingAsk?.requestId).toBe("ask-2");
    expect(transport.written).toEqual([
      {
        type: "extension_ui_response",
        id: "ask-1",
        cancelled: true,
      },
    ]);
  });

  for (const operation of ["new", "switch"] as const) {
    test(`${operation} session invalidates the previous pending question`, async () => {
      const { controller, transport } = await connectedHarness();
      transport.emitFrame(askForm());
      const changed =
        operation === "new"
          ? controller.newSession()
          : controller.switchSession("/sessions/next.jsonl");
      await answerNextCommand(transport, operation === "new" ? "new_session" : "switch_session", {
        cancelled: false,
      });
      await answerNextCommand(transport, "get_state", {
        ...MINIMAL_SESSION_STATE,
        sessionId: "s2",
      });
      await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
      await changed;
      expect(controller.snapshot().pendingAsk).toBeUndefined();
      await controller.handleIntent({ kind: "answerForm", requestId: "ask-1", cancelled: true });
      expect(transport.written).toEqual([
        {
          type: "extension_ui_response",
          id: "ask-1",
          cancelled: true,
        },
      ]);
    });
  }

  test("abort clears the question and a late remote cancellation produces no duplicate reply", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(askForm());
    const aborted = controller.abort();
    await answerNextCommand(transport, "abort", undefined);
    await aborted;
    transport.emitFrame({
      type: "extension_ui_request",
      method: "cancel",
      id: "cancel-1",
      targetId: "ask-1",
    });
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(transport.written).toEqual([
      {
        type: "extension_ui_response",
        id: "ask-1",
        cancelled: true,
      },
    ]);
  });

  test("dispose cancels every pending dialog once", async () => {
    // Hold a form, an approval and a generic request when the pane closes.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(askForm());
    transport.emitFrame({
      type: "extension_ui_request",
      method: "select",
      approval: true,
      id: "approval-1",
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });
    transport.emitFrame({
      type: "extension_ui_request",
      method: "input",
      id: "input-1",
      title: "Token",
    });
    controller.dispose();
    controller.dispose();
    await controller.handleIntent({ kind: "answerForm", requestId: "ask-1", cancelled: true });

    // The CLI hears one cancellation per dialog, never silence and never a second reply.
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "ask-1", cancelled: true },
      { type: "extension_ui_response", id: "approval-1", cancelled: true },
      { type: "extension_ui_response", id: "input-1", cancelled: true },
    ]);
  });
});

/**
 * Builds a form request frame like the one omp's ask tool sends.
 *
 * @param html the form markup
 * @param requestId the simulated request identifier
 * @param timeout the optional request timeout
 * @returns the form request frame
 */
function formRequest(html: string, requestId = "form-1", timeout?: number): RawFrame {
  return { type: "extension_ui_request", id: requestId, method: "form", html, timeout };
}

const SHARED_NAME_FORM = `<form><label>Text <input name="x"></label><fieldset><legend>Pick</legend>
  <label><input type="checkbox" name="x" value="a"> A</label>
  <label><input type="checkbox" name="x" value="b"> B</label>
</fieldset></form>`;

const SETUP_FORM = `<form>
  <fieldset><legend>Setup</legend>
    <img src="https://example.com/schema.png" alt="Schema diagram">
    <p>Which database?</p>
    <label><input type="radio" name="db" value="sqlite" checked> SQLite</label>
    <label><input type="radio" name="db" value="pg"> Postgres</label>
    <p>Which features?</p>
    <label><input type="checkbox" name="features" value="auth"> Auth</label>
    <label><input type="checkbox" name="features" value="billing"> Billing</label>
    <label>Project name <input type="text" name="project" required></label>
  </fieldset>
</form>`;

describe("SessionController — HTML form", () => {
  test("publishes the form fields with their question and context", async () => {
    const { controller, transport } = await connectedHarness();
    // Receive the request at a known time so the snapshot's deadline is deterministic.
    const clock = vi.spyOn(performance, "now").mockReturnValue(100_000);
    try {
      transport.emitFrame(formRequest(SETUP_FORM, "form-1", 30_000));
    } finally {
      clock.mockRestore();
    }
    const ask = controller.snapshot().pendingAsk;
    if (!ask) {
      throw new Error("expected a pending form");
    }
    expect(ask.requestId).toBe("form-1");
    expect(ask.deadlineMs).toBe(130_000);
    expect(ask.fields.map((field) => [field.field.name, field.question])).toEqual([
      ["db", "Which database?"],
      ["features", "Which features?"],
      ["project", "Project name"],
    ]);
    expect(ask.fields[0]!.context).toEqual([
      { kind: "text", spans: [{ text: "Setup" }], heading: true },
      { kind: "text", spans: [{ text: "Schema diagram" }], heading: false },
    ]);
    expect(transport.written).toEqual([]);
  });

  test("sends the data of a valid answer once and clears the card", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    transport.emitFrame(formRequest(SETUP_FORM));
    const answer = {
      kind: "answerForm" as const,
      requestId: "form-1",
      answers: [
        { kind: "choice" as const, checked: [0] },
        { kind: "choice" as const, checked: [0, 1] },
        { kind: "text" as const, text: "Atlas" },
      ],
    };
    await controller.handleIntent(answer);
    await controller.handleIntent(answer);
    expect(transport.written).toEqual([
      {
        type: "extension_ui_response",
        id: "form-1",
        data: { db: "sqlite", features: ["auth", "billing"], project: "Atlas" },
      },
    ]);
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(deltas.at(-1)).toEqual({ kind: "pendingAsk", value: undefined });
  });

  test("an Other answer stands in for a radio value", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SETUP_FORM));
    await controller.handleIntent({
      kind: "answerForm",
      requestId: "form-1",
      answers: [
        { kind: "choice", checked: [], other: "  MariaDB " },
        { kind: "choice", checked: [] },
        { kind: "text", text: "Atlas" },
      ],
    });
    expect(transport.written).toEqual([
      {
        type: "extension_ui_response",
        id: "form-1",
        data: { db: "MariaDB", features: [], project: "Atlas" },
      },
    ]);
  });

  test("an answer that breaks a field rule is still sent, because omp does not enforce those rules", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SETUP_FORM));
    await controller.handleIntent({
      kind: "answerForm",
      requestId: "form-1",
      answers: [
        { kind: "choice", checked: [0] },
        { kind: "choice", checked: [] },
        { kind: "text", text: "  " },
      ],
    });
    expect(transport.written).toHaveLength(1);
    expect(transport.written[0]).toMatchObject({ type: "extension_ui_response", id: "form-1" });
    expect(controller.snapshot().pendingAsk).toBeUndefined();
  });

  test("malformed or stale answers send nothing and mark the field so the user can retry", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SETUP_FORM));
    const text = { kind: "text" as const, text: "Atlas" };
    const bad: [unknown[], number][] = [
      [[text], 0],
      [[{ kind: "choice", checked: [0, 1] }, { kind: "choice", checked: [] }, text], 0],
      [[{ kind: "choice", checked: [5] }, { kind: "choice", checked: [] }, text], 0],
      [[{ kind: "choice", checked: [0] }, text, text], 1],
    ];
    for (const [answers, field] of bad) {
      await controller.handleIntent({ kind: "answerForm", requestId: "form-1", answers } as never);
      const ask = controller.snapshot().pendingAsk;
      if (!ask) {
        throw new Error("expected a pending form");
      }
      expect(ask.fields.findIndex((entry) => entry.error)).toBe(field);
    }
    await controller.handleIntent({ kind: "answerForm", requestId: "old", cancelled: true });
    expect(transport.written).toEqual([]);
    expect(controller.snapshot().pendingAsk?.requestId).toBe("form-1");
  });

  test.each([
    [
      "options sharing a value",
      `<form><fieldset><legend>Pick</legend>
        <label><input type="checkbox" name="x" value="a"> A</label>
        <label><input type="checkbox" name="x" value="a"> Also A</label>
      </fieldset></form>`,
      [{ kind: "choice", checked: [0, 1] }],
      0,
    ],
    [
      "an Other text equal to a disabled option's value",
      `<form><fieldset><legend>Colour</legend>
        <label><input type="radio" name="c" value="blue"> Blue</label>
        <label><input type="radio" name="c" value="red" disabled> Red</label>
      </fieldset></form>`,
      [{ kind: "choice", checked: [], other: "red" }],
      0,
    ],
    [
      "fields sharing a name with different answers",
      `<form><label>First <input name="x"></label><label>Second <input name="x"></label></form>`,
      [
        { kind: "text", text: "one" },
        { kind: "text", text: "two" },
      ],
      1,
    ],
  ])("keeps the form open when %s would make the data invalid", async (_, html, answers, field) => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(html));
    await controller.handleIntent({ kind: "answerForm", requestId: "form-1", answers } as never);
    const ask = controller.snapshot().pendingAsk;
    if (!ask) {
      throw new Error("expected a pending form");
    }
    expect(ask.fields.findIndex((entry) => entry.error)).toBe(field);
    expect(transport.written).toEqual([]);
  });

  test("fields sharing a name send nothing for it when none of them is answered", async () => {
    // A blank text field and an unchecked group share a name, so their values differ but neither is an answer.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SHARED_NAME_FORM));
    await controller.handleIntent({
      kind: "answerForm",
      requestId: "form-1",
      answers: [
        { kind: "text", text: " " },
        { kind: "choice", checked: [] },
      ],
    });
    expect(transport.written).toEqual([{ type: "extension_ui_response", id: "form-1", data: {} }]);
  });

  test.each([
    [
      "the later field is answered",
      [
        { kind: "text", text: "" },
        { kind: "choice", checked: [0] },
      ],
      ["a"],
    ],
    [
      "the earlier field is answered",
      [
        { kind: "text", text: "green" },
        { kind: "choice", checked: [] },
      ],
      "green",
    ],
  ])("fields sharing a name send the answered one when %s", async (_, answers, value) => {
    // omp holds one value per name, so the answered field stands for the name and a blank one never replaces it.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SHARED_NAME_FORM));
    await controller.handleIntent({ kind: "answerForm", requestId: "form-1", answers } as never);
    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "form-1", data: { x: value } },
    ]);
  });

  test("cancelling replies cancelled once", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SETUP_FORM));
    await controller.handleIntent({ kind: "answerForm", requestId: "form-1", cancelled: true });
    await controller.handleIntent({ kind: "answerForm", requestId: "form-1", cancelled: true });
    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "form-1", cancelled: true },
    ]);
    expect(controller.snapshot().pendingAsk).toBeUndefined();
  });

  test("remote cancellation clears the form without a reply", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SETUP_FORM));
    transport.emitFrame({
      type: "extension_ui_request",
      id: "cancel-1",
      method: "cancel",
      targetId: "form-1",
    });
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(transport.written).toEqual([]);
  });

  test("a superseding form cancels the old one", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest(SETUP_FORM, "form-1"));
    transport.emitFrame(formRequest(SETUP_FORM, "form-2"));
    expect(controller.snapshot().pendingAsk?.requestId).toBe("form-2");
    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "form-1", cancelled: true },
    ]);
  });

  test("a form without fields is submitted empty at once", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(formRequest("<form><p>Nothing to ask</p></form>"));
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(transport.written).toEqual([{ type: "extension_ui_response", id: "form-1", data: {} }]);
  });

  test("inline SVG becomes a data image and other images keep only their alt text", async () => {
    const { controller, transport } = await connectedHarness();
    const html = `<form>
      <svg width="10" height="10"><circle cx="5" cy="5" r="4"/></svg>
      <img src="data:image/png;base64,AAAA" alt="Pixel">
      <img src="file:///etc/passwd" alt="Local file">
      <img src="https://example.com/tracker.png" alt="">
      <label>Notes <input type="text" name="notes"></label>
    </form>`;
    transport.emitFrame(formRequest(html));
    const ask = controller.snapshot().pendingAsk;
    if (!ask) {
      throw new Error("expected a pending form");
    }
    const context = ask.fields[0]!.context;
    expect(context.map((block) => block.kind)).toEqual(["image", "image", "text"]);
    expect(context[0]).toMatchObject({
      kind: "image",
      src: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
    });
    expect(context[1]).toMatchObject({ kind: "image", src: "data:image/png;base64,AAAA" });
    expect(context[2]).toEqual({ kind: "text", spans: [{ text: "Local file" }], heading: false });
  });
});

test("question cancellation leaves independent approval and generic requests untouched", async () => {
  const { controller, transport } = await connectedHarness();
  transport.emitFrame(askForm());
  transport.emitFrame({
    type: "extension_ui_request",
    id: "approval-1",
    method: "select",
    approval: true,
    title: "Allow tool: bash",
    options: ["Approve", "Deny"],
  });
  transport.emitFrame({
    type: "extension_ui_request",
    id: "editor-1",
    method: "editor",
    title: "Write",
    prefill: "Draft",
  });
  transport.emitFrame({
    type: "extension_ui_request",
    method: "cancel",
    id: "cancel-1",
    targetId: "ask-1",
  });
  expect(controller.snapshot().pendingAsk).toBeUndefined();
  expect(controller.snapshot().pendingApprovals).toHaveLength(1);
  expect(controller.snapshot().pendingGenericRequests).toEqual([
    { method: "editor", requestId: "editor-1", title: "Write", prefill: "Draft" },
  ]);
  expect(transport.written).toEqual([]);
});

test("an ask-method request is answered cancelled once and never shown", async () => {
  // The extension never enables native ask dialogs, so omp should not send one; if it does, omp must not wait forever.
  const { controller, transport } = await connectedHarness();
  const deltas: HostDelta[] = [];
  controller.onDelta((delta) => deltas.push(delta));
  transport.emitFrame({
    type: "extension_ui_request",
    id: "native-ask",
    method: "ask",
    questions: [{ id: "q1", question: "Which?", options: [{ label: "Yes" }] }],
  });
  await flushMicrotasks();
  expect(controller.snapshot().pendingAsk).toBeUndefined();
  expect(controller.snapshot().pendingGenericRequests).toEqual([]);
  expect(deltas.filter((delta) => delta.kind === "pendingAsk")).toEqual([]);
  expect(transport.written).toEqual([
    { type: "extension_ui_response", id: "native-ask", cancelled: true },
  ]);
});

describe("SessionController — generic fallback modal (confirm/input/editor, and any other select)", () => {
  test("a confirm request becomes a pending generic request", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "confirm",
      title: "Really?",
      message: "This cannot be undone.",
    });

    expect(controller.snapshot().pendingGenericRequests).toEqual([
      {
        method: "confirm",
        requestId: "req-1",
        title: "Really?",
        message: "This cannot be undone.",
      },
    ]);
  });

  test("an input request becomes a pending generic request", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "input",
      title: "Name?",
      placeholder: "e.g. x",
    });

    expect(controller.snapshot().pendingGenericRequests).toEqual([
      { method: "input", requestId: "req-1", title: "Name?", placeholder: "e.g. x" },
    ]);
  });

  test("an editor request with no active ask becomes a pending generic request", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "editor",
      title: "Write something",
      prefill: "draft",
    });

    expect(controller.snapshot().pendingGenericRequests).toEqual([
      { method: "editor", requestId: "req-1", title: "Write something", prefill: "draft" },
    ]);
  });

  test("answering a generic select sends the literal value and clears it", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      title: "Weird prompt",
      options: ["X", "Y"],
    });

    await controller.handleIntent({ kind: "answerGenericRequest", requestId: "req-1", value: "Y" });

    expect(transport.written).toEqual([{ type: "extension_ui_response", id: "req-1", value: "Y" }]);
    expect(controller.snapshot().pendingGenericRequests).toEqual([]);
  });

  test("answering a generic confirm sends confirmed:true/false, never a value", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "confirm",
      title: "Really?",
      message: "m",
    });

    await controller.handleIntent({
      kind: "answerGenericRequest",
      requestId: "req-1",
      confirmed: true,
    });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", confirmed: true },
    ]);
  });

  test("cancelling a generic request sends cancelled:true regardless of method", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "input",
      title: "Name?",
    });

    await controller.handleIntent({
      kind: "answerGenericRequest",
      requestId: "req-1",
      cancelled: true,
    });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", cancelled: true },
    ]);
  });

  test("answerGenericRequest for an unknown requestId is dropped, not thrown, and sends nothing", async () => {
    const { controller, transport } = await connectedHarness();
    await expect(
      controller.handleIntent({ kind: "answerGenericRequest", requestId: "missing", value: "x" }),
    ).resolves.toBeUndefined();
    expect(transport.written).toEqual([]);
  });
});

describe("SessionController.handleIntent", () => {
  test("prompt while idle sends a followUp prompt immediately", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const promptDone = controller.handleIntent({ kind: "prompt", text: "hello agent" });
    await waitForCommand(transport, "prompt");
    const sentPrompt = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );
    respondToNextCommand(transport, "prompt", { agentInvoked: true });
    await promptDone;

    expect(sentPrompt).toMatchObject({
      type: "prompt",
      message: "hello agent",
      streamingBehavior: "followUp",
    });
  });

  test("prompt with steer:true requests immediate steering", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const promptDone = controller.handleIntent({
      kind: "prompt",
      text: "hello agent",
      steer: true,
    });
    await waitForCommand(transport, "prompt");
    const sentPrompt = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );
    respondToNextCommand(transport, "prompt", { agentInvoked: true });
    await promptDone;

    expect(sentPrompt).toMatchObject({
      type: "prompt",
      message: "hello agent",
      streamingBehavior: "steer",
    });
  });

  test("prompt with steer:true interrupts a running turn before steering", async () => {
    const { controller, transport } = buildStreamingHarness();

    const promptDone = controller.handleIntent({ kind: "prompt", text: "redirect", steer: true });
    await waitForCommand(transport, "abort");
    const firstFrame = transport.written[0];
    expect(firstFrame && "type" in firstFrame && firstFrame.type).toBe("abort");
    respondToNextCommand(transport, "abort", undefined);
    await waitForCommand(transport, "prompt");
    const sent = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );
    respondToNextCommand(transport, "prompt", { agentInvoked: true });
    await promptDone;

    expect(sent).toMatchObject({
      type: "prompt",
      message: "redirect",
      streamingBehavior: "steer",
    });
  });

  test("pausing sends set_paused, and only omp's event changes the state", async () => {
    // The user pauses during a turn.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "agent_start" });
    const pausing = controller.handleIntent({ kind: "setPaused", paused: true });
    await waitForCommand(transport, "set_paused");
    expect(transport.written).toContainEqual(
      expect.objectContaining({ type: "set_paused", paused: true }),
    );

    // omp's answer alone changes nothing, and the pause stops no turn.
    respondToNextCommand(transport, "set_paused", { paused: true });
    await pausing;
    expect(controller.snapshot().sessionState?.paused).not.toBe(true);
    expect(transport.written.some((frame) => "type" in frame && frame.type === "abort")).toBe(
      false,
    );

    // The event does, and the held turn still counts as streaming.
    transport.emitFrame({ type: "paused_changed", paused: true });
    expect(controller.snapshot().sessionState?.paused).toBe(true);
    expect(controller.snapshot().isStreaming).toBe(true);
  });

  test("a pause event right behind an older state response wins", async () => {
    // A state read is pending when omp pauses.
    const { controller, transport } = await connectedHarness();
    const running = { ...MINIMAL_SESSION_STATE, paused: false };
    const refreshed = controller.handleIntent({ kind: "refreshSessionState" });
    await waitForCommand(transport, "get_state");

    // The older response must not hide the pause.
    respondToNextCommand(transport, "get_state", running);
    transport.emitFrame({ type: "paused_changed", paused: true });
    await refreshed;
    expect(controller.snapshot().sessionState?.paused).toBe(true);

    // A read with no pause event behind it applies its own value again.
    const refreshedAgain = controller.handleIntent({ kind: "refreshSessionState" });
    await waitForCommand(transport, "get_state");
    respondToNextCommand(transport, "get_state", running);
    await refreshedAgain;
    expect(controller.snapshot().sessionState?.paused).toBe(false);
  });

  test("a loop event right behind an older state response wins, so a steer still sends no abort", async () => {
    // A state read is pending when the loop takes its prompt during a turn.
    const { controller, transport } = await connectedHarness();
    const waiting = { ...MINIMAL_SESSION_STATE, loop: { state: "waiting" } };
    transport.emitFrame({ type: "agent_start" });
    transport.emitFrame({ type: "loop_updated", loop: { state: "waiting" } });
    const refreshed = controller.handleIntent({ kind: "refreshSessionState" });
    await waitForCommand(transport, "get_state");

    // The response and the newer event arrive in one chunk, with no turn of the event loop between.
    respondToNextCommand(transport, "get_state", waiting);
    transport.emitFrame({ type: "loop_updated", loop: { state: "running" } });
    await refreshed;
    expect(controller.snapshot().sessionState?.loop).toEqual({ state: "running" });

    // The steer joins the turn.
    const steered = controller.handleIntent({ kind: "prompt", text: "look here", steer: true });
    await waitForCommand(transport, "prompt");
    respondToNextCommand(transport, "prompt", { agentInvoked: true });
    await steered;
    expect(transport.written.some((frame) => "type" in frame && frame.type === "abort")).toBe(
      false,
    );

    // A read with no loop event behind it applies its own loop again.
    const refreshedAgain = controller.handleIntent({ kind: "refreshSessionState" });
    await waitForCommand(transport, "get_state");
    respondToNextCommand(transport, "get_state", waiting);
    await refreshedAgain;
    expect(controller.snapshot().sessionState?.loop).toEqual({ state: "waiting" });
  });

  test.each(["the agent uses a tool", "the goal starts", "the user moves in the tree"])(
    "`c` answers a /guided-goal interview until %s, while `.` always resumes",
    async (end) => {
      const { controller, transport } = await connectedHarness(undefined, {
        ...MINIMAL_SESSION_STATE,
        continueShortcuts: [".", "c"],
      });
      // Sends a text and reports whether it reached omp as a prompt or as a resume.
      const submit = async (text: string) => {
        transport.written = [];
        const submitted = controller.handleIntent({ kind: "prompt", text });
        const command = () =>
          transport.written.find(
            (frame): frame is { type: "prompt" | "resume" } & typeof frame =>
              "type" in frame && (frame.type === "prompt" || frame.type === "resume"),
          )?.type;
        while (command() === undefined) {
          await Promise.resolve();
        }
        const type = command()!;
        respondToNextCommand(transport, type, undefined);
        await submitted;

        return type;
      };
      expect(await submit("c")).toBe("resume");

      // A command that only shares the name starts no interview.
      transport.emitFrame({
        type: "message_end",
        message: { role: "user", content: "/guided-goal-foo", timestamp: 1 },
      });
      expect(await submit("c")).toBe("resume");

      // The interview's instructions arrive as the user's message, and the agent asks.
      const content = [{ type: "text", text: renderGuidedGoalInterview("improve the tests") }];
      transport.emitFrame({
        type: "message_end",
        message: { role: "user", content, timestamp: 1 },
      });
      transport.emitFrame({
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "a, b or c?" }],
          timestamp: 2,
        },
      });
      expect(await submit("c")).toBe("prompt");
      expect(await submit(".")).toBe("resume");

      // Past the questions, `c` is the shortcut again.
      if (end === "the agent uses a tool") {
        transport.emitFrame({
          type: "tool_execution_start",
          toolCallId: "t",
          toolName: "read",
          args: {},
        });
      } else if (end === "the user moves in the tree") {
        const message = { role: "user", content: "before the interview", timestamp: 1 };
        await answerUntilDone(
          transport,
          controller.navigateTree(MINIMAL_SESSION_STATE.sessionId, "A"),
          {
            get_state: { ...MINIMAL_SESSION_STATE, continueShortcuts: [".", "c"] },
            get_entries: {
              entries: [{ type: "message", id: "A", parentId: null, message }],
              leafId: "A",
            },
            navigate_tree: { cancelled: false },
            get_subagents: { subagents: [] },
          },
        );
      } else {
        const goal = {
          id: "g",
          objective: "Fix it",
          status: "active",
          tokensUsed: 0,
          timeUsedSeconds: 0,
          createdAt: 1,
          updatedAt: 1,
        };
        transport.emitFrame({
          type: "goal_updated",
          goal,
          state: { enabled: true, mode: "active", goal },
        });
      }
      expect(await submit("c")).toBe("resume");
      controller.dispose();
    },
  );

  test("goal actions change the goal, and Continue resumes only a goal that waits", async () => {
    const { controller, transport } = await connectedHarness();
    const goal = {
      id: "g",
      objective: "Fix it",
      status: "paused",
      tokensUsed: 0,
      timeUsedSeconds: 0,
      createdAt: 1,
      updatedAt: 1,
    };
    const types = () => transport.written.flatMap((frame) => ("type" in frame ? [frame.type] : []));

    // Resuming the goal reads the state, which tells whether omp starts a turn.
    const resumed = controller.handleIntent({ kind: "goal", op: "resume" });
    await waitForCommand(transport, "goal");
    expect(transport.written.at(-1)).toMatchObject({ type: "goal", op: "resume" });
    respondToNextCommand(transport, "goal", { goal: null, state: null });
    await waitForCommand(transport, "get_state");

    // A goal event right behind the older response wins over it.
    const active = { enabled: true, mode: "active", goal: { ...goal, status: "active" } };
    respondToNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      goal: { enabled: false, mode: "active", goal },
    });
    transport.emitFrame({ type: "goal_updated", goal: active.goal, state: active });
    await resumed;
    expect(controller.snapshot().sessionState?.goal?.goal.status).toBe("active");

    // Sets what omp reports, as the dock and the host both read it.
    const report = async (state: object) => {
      const refreshed = controller.handleIntent({ kind: "refreshSessionState" });
      await waitForCommand(transport, "get_state");
      respondToNextCommand(transport, "get_state", { ...MINIMAL_SESSION_STATE, ...state });
      await refreshed;
      transport.written.length = 0;
    };

    // A late click does nothing once the goal ended or paused, a loop took over or a turn is due.
    const paused = { enabled: false, mode: "active", goal };
    for (const state of [
      { isSettled: true, goal: null },
      { isSettled: true, goal: paused },
      { isSettled: true, goal: active, loop: { state: "waiting" } },
      { isSettled: false, goal: active },
    ]) {
      await report(state);
      await controller.handleIntent({ kind: "goal", op: "continue" });
      expect(types()).toEqual([]);
    }

    // Continuing a waiting goal uses omp's resume and sends no prompt.
    await report({ isSettled: true, goal: active });
    const continued = controller.handleIntent({ kind: "goal", op: "continue" });
    await waitForCommand(transport, "resume");
    respondToNextCommand(transport, "resume", undefined);
    await continued;
    expect(types()).not.toContain("prompt");

    // During a turn, a resume would stop the turn and pause the goal, so nothing is sent.
    transport.emitFrame({ type: "agent_start" });
    transport.written.length = 0;
    await controller.handleIntent({ kind: "goal", op: "continue" });
    expect(types()).toEqual([]);
    controller.dispose();
  });

  test("a budget change reaches omp only for the goal the session still has", async () => {
    // The session has goal "g".
    const goal = {
      id: "g",
      objective: "Fix it",
      status: "active",
      tokensUsed: 0,
      timeUsedSeconds: 0,
      createdAt: 1,
      updatedAt: 1,
    };
    const { controller, transport } = await connectedHarness(undefined, {
      ...MINIMAL_SESSION_STATE,
      goal: { enabled: true, mode: "active", goal },
    });
    transport.written.length = 0;
    const replies: unknown[] = [];
    controller.onOutboundMessage((message) => replies.push(message));

    // A number sets the budget, and no number removes it.
    for (const [change, message] of [
      [{ tokenBudget: 50_000 }, "/goal budget 50000"],
      [{}, "/goal budget off"],
    ] as const) {
      const changed = controller.handleIntent({
        kind: "goal",
        op: "budget",
        requestId: "set",
        goalId: "g",
        ...change,
      });
      await waitForCommand(transport, "prompt");
      expect(transport.written).toMatchObject([{ type: "prompt", message }]);
      respondToNextCommand(transport, "prompt", { agentInvoked: false });
      await changed;
      expect(replies.splice(0)).toEqual([{ kind: "goalBudgetSet", requestId: "set" }]);
    }

    // The webview is untrusted, so only a whole number above zero gets into the command.
    for (const tokenBudget of [0, 1.5, "5 tokens"]) {
      await controller.handleIntent({
        kind: "goal",
        op: "budget",
        requestId: "bad",
        goalId: "g",
        tokenBudget: tokenBudget as number,
      });
      expect(transport.written).toEqual([]);
      expect(replies.splice(0)).toEqual([{ kind: "requestFailed", requestId: "bad" }]);
    }

    // A late change for "g" must not limit the goal that replaced it, or a session without one.
    // omp would refuse it for a goal that was just paused.
    const next = { ...goal, id: "next" };
    const paused = { ...goal, status: "paused" };
    for (const state of [
      { enabled: false, mode: "active", goal: paused },
      { enabled: true, mode: "active", goal: next },
      null,
    ]) {
      transport.emitFrame({ type: "goal_updated", goal: state?.goal ?? null, state });
      await controller.handleIntent({
        kind: "goal",
        op: "budget",
        requestId: "late",
        goalId: "g",
        tokenBudget: 2,
      });
      expect(transport.written).toEqual([]);
      expect(replies.splice(0)).toEqual([{ kind: "requestFailed", requestId: "late" }]);
    }
    controller.dispose();
  });

  test.each<[string, string[], object, boolean]>([
    ["starts a turn when omp starts none", [], {}, true],
    ["adds no turn to one that already ended", ["agent_start", "agent_end"], {}, false],
    ["adds no turn to one that runs", ["agent_start"], {}, false],
    ["adds no turn to one that is due", [], { isSettled: false }, false],
    ["leaves the next turn to a loop", [], { loop: { state: "waiting" } }, false],
    ["starts nothing for another session", [], { sessionId: "other" }, false],
    ["starts nothing for a goal that ended", [], { goal: null }, false],
  ])("Resume %s", async (_name, events, state, isContinued) => {
    // The session has a paused goal.
    const goal = {
      id: "g",
      objective: "Fix it",
      status: "paused",
      tokensUsed: 0,
      timeUsedSeconds: 0,
      createdAt: 1,
      updatedAt: 1,
    };
    const { controller, transport } = await connectedHarness(undefined, {
      ...MINIMAL_SESSION_STATE,
      isSettled: true,
      goal: { enabled: false, mode: "active", goal },
    });
    transport.written.length = 0;

    // omp makes the goal active, and may run a turn before it answers the state read.
    const active = { enabled: true, mode: "active", goal: { ...goal, status: "active" } };
    const resumed = controller.handleIntent({ kind: "goal", op: "resume" });
    await waitForCommand(transport, "goal");
    transport.emitFrame({ type: "goal_updated", goal: active.goal, state: active });
    respondToNextCommand(transport, "goal", { goal: active.goal, state: active });
    await waitForCommand(transport, "get_state");
    for (const type of events) {
      transport.emitFrame({ type });
    }
    respondToNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      isSettled: true,
      goal: active,
      ...state,
    });

    // One click gives at most one turn; answering a command removes it from the written ones.
    if (isContinued) {
      await waitForCommand(transport, "resume");
      respondToNextCommand(transport, "resume", undefined);
    }
    await resumed;
    expect(transport.written.filter((frame) => "type" in frame && frame.type === "resume")).toEqual(
      [],
    );
    controller.dispose();
  });

  test.each([true, false])(
    "a turn that ends while the loop is being turned on holds the queue (omp accepts: %p)",
    async (isAccepted) => {
      // A message waits behind a turn when the user turns the loop on.
      const { controller, transport } = await connectedHarness();
      transport.emitFrame({ type: "agent_start" });
      await controller.handleIntent({ kind: "prompt", text: "queued" });
      const enabling = controller.handleIntent({ kind: "enableLoop" });
      await waitForCommand(transport, "prompt");
      const prompts = () =>
        transport.written.flatMap((frame) => ("message" in frame ? [frame.message] : []));

      // The turn ends before omp reports the loop, which would repeat the message without a limit.
      transport.emitFrame({ type: "agent_end" });
      expect(prompts()).toEqual(["/loop"]);

      // Only a refusal delivers it, because no other turn end will.
      if (isAccepted) {
        transport.emitFrame({ type: "loop_updated", loop: { state: "waiting" } });
      }
      respondToNextCommand(transport, "prompt", { agentInvoked: false });
      await enabling;
      expect(prompts()).toEqual(isAccepted ? [] : ["queued"]);
      expect(controller.snapshot().pendingQueue).toHaveLength(isAccepted ? 1 : 0);
      controller.dispose();
    },
  );

  test("prompt while streaming queues locally, emits pendingQueue, and sends no command", async () => {
    const { controller, transport } = buildStreamingHarness();

    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));

    await controller.handleIntent({ kind: "prompt", text: "first" });
    await controller.handleIntent({ kind: "prompt", text: "second" });

    expect(transport.written).toEqual([]);
    expect(controller.snapshot().pendingQueue).toEqual([
      { id: expect.any(String), text: "first" },
      { id: expect.any(String), text: "second" },
    ]);
    expect(deltas.filter((d) => d.kind === "pendingQueue")).toHaveLength(2);
  });

  test("removeQueuedPrompt drops the item and emits the reduced queue", async () => {
    const { controller } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "keep" });
    const queued = controller.snapshot().pendingQueue;
    expect(queued).toHaveLength(1);
    const id = queued[0]?.id;
    if (!id) {
      throw new Error("expected a queued id");
    }

    await controller.handleIntent({ kind: "removeQueuedPrompt", id });

    expect(controller.snapshot().pendingQueue).toEqual([]);
  });

  test("steerQueuedPrompt aborts the running turn, then steers the queued message", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "first" });
    await controller.handleIntent({ kind: "prompt", text: "do it now" });
    const id = controller.snapshot().pendingQueue[1]?.id;
    if (!id) {
      throw new Error("expected a queued id");
    }

    const steerDone = controller.handleIntent({ kind: "steerQueuedPrompt", id });
    await waitForCommand(transport, "abort");

    // The abort precedes the steered prompt: steer means stop the current turn.
    expect(
      transport.written[0] && "type" in transport.written[0] && transport.written[0].type,
    ).toBe("abort");
    respondToNextCommand(transport, "abort", undefined);
    await waitForCommand(transport, "prompt");
    const sent = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );

    // The aborted turn's terminal boundary lands while the steer prompt is
    // still in flight; it must not flush the remaining queue into it.
    transport.emitFrame({ type: "agent_end" });

    // The flush path is synchronous: if the aborted turn's boundary had
    // flushed the remaining queue, "first" would already be written.
    expect(
      transport.written.some(
        (frame): frame is { type: "prompt"; message: string } =>
          "type" in frame &&
          "message" in frame &&
          frame.type === "prompt" &&
          frame.message === "first",
      ),
    ).toBe(false);

    respondToNextCommand(transport, "prompt", { agentInvoked: true });
    await steerDone;

    expect(sent).toMatchObject({
      type: "prompt",
      message: "do it now",
      streamingBehavior: "steer",
    });

    // Only the steered item left the queue; the first stays for its turn.
    expect(controller.snapshot().pendingQueue).toEqual([{ id: expect.any(String), text: "first" }]);
  });

  test("an assistant message aborted by a steer handoff is relabeled as steering", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "first" });
    await controller.handleIntent({ kind: "prompt", text: "take over" });
    const id = controller.snapshot().pendingQueue[1]?.id;
    if (!id) {
      throw new Error("expected a queued id");
    }

    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));

    const steerDone = controller.handleIntent({ kind: "steerQueuedPrompt", id });
    await waitForCommand(transport, "abort");
    respondToNextCommand(transport, "abort", undefined);
    await waitForCommand(transport, "prompt");

    transport.emitFrame({
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        model: "m",
        stopReason: "aborted",
        errorMessage: "Interrupted by user",
        timestamp: 1,
      },
    });

    const appended = deltas.find(
      (delta) => delta.kind === "entriesAppended" && delta.entries.length > 0,
    );
    const entry = appended && appended.kind === "entriesAppended" ? appended.entries[0] : undefined;
    if (!entry || entry.type !== "message" || entry.message.role !== "assistant") {
      throw new Error("expected an appended assistant entry");
    }
    expect(entry.message.errorMessage).toBe("Steering...");

    respondToNextCommand(transport, "prompt", { agentInvoked: true });
    await steerDone;

    // A plain Stop-button abort keeps omp's own label: only the steer handoff
    // relabels the abort.
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        model: "m",
        stopReason: "aborted",
        errorMessage: "Interrupted by user",
        timestamp: 2,
      },
    });
    const lastAppended = deltas[deltas.length - 1];
    const laterEntry =
      lastAppended && lastAppended.kind === "entriesAppended" ? lastAppended.entries[0] : undefined;
    if (!laterEntry || laterEntry.type !== "message" || laterEntry.message.role !== "assistant") {
      throw new Error("expected a second appended assistant entry");
    }
    expect(laterEntry.message.errorMessage).toBe("Interrupted by user");
  });

  test("a terminal agent_end flushes exactly one queued prompt (FIFO)", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "one" });
    await controller.handleIntent({ kind: "prompt", text: "two" });
    expect(controller.snapshot().pendingQueue).toHaveLength(2);

    transport.emitFrame({ type: "agent_end" });
    await waitForCommand(transport, "prompt");

    const sent = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );
    expect(sent).toMatchObject({ message: "one", streamingBehavior: "followUp" });

    // Only the oldest was delivered; the second stays queued.
    expect(controller.snapshot().pendingQueue).toEqual([{ id: expect.any(String), text: "two" }]);
    respondToNextCommand(transport, "prompt", { agentInvoked: true });
  });

  test("a yielded background-work pause flushes the queued follow-up", async () => {
    const { controller, transport } = buildStreamingHarness();

    // Queue a follow-up during the live run.
    await controller.handleIntent({ kind: "prompt", text: "after background work" });
    expect(controller.snapshot().pendingQueue).toHaveLength(1);

    // The agent yields while background work runs; the follow-up must not wait for a later turn.
    transport.emitFrame({
      type: "agent_end",
      isTerminal: false,
      yielded: true,
      awaitingAsyncWork: true,
      messages: [],
    });
    await waitForCommand(transport, "prompt");

    const sent = transport.written.find(
      (frame): frame is { type: string; message: string; streamingBehavior: string } =>
        "type" in frame && frame.type === "prompt",
    );
    expect(sent).toMatchObject({ message: "after background work", streamingBehavior: "followUp" });
    expect(controller.snapshot().pendingQueue).toEqual([]);
    respondToNextCommand(transport, "prompt", { agentInvoked: true });
  });

  test("a non-yielded scheduling pause keeps the follow-up queued", async () => {
    const { controller, transport } = buildStreamingHarness();

    // Queue a follow-up that must wait for the agent's own continuation.
    await controller.handleIntent({ kind: "prompt", text: "after continuation" });
    transport.emitFrame({ type: "agent_end", isTerminal: false, messages: [] });

    expect(
      transport.written.filter((frame) => "type" in frame && frame.type === "prompt"),
    ).toHaveLength(0);
    expect(controller.snapshot().pendingQueue).toEqual([
      { id: expect.any(String), text: "after continuation" },
    ]);
  });

  test("a local queued follow-up advances the next queued prompt", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "/local-one" });
    await controller.handleIntent({ kind: "prompt", text: "/local-two" });
    transport.emitFrame({ type: "agent_end" });
    await waitForCommand(transport, "prompt");

    respondToNextCommand(transport, "prompt", { agentInvoked: false });
    await waitForCommand(transport, "prompt");

    expect(transport.written).toContainEqual(
      expect.objectContaining({
        type: "prompt",
        message: "/local-two",
        streamingBehavior: "followUp",
      }),
    );
  });

  test("a local steer result arriving after its acknowledgement advances the queued follow-up", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "after local steer" });
    const steering = controller.handleIntent({
      kind: "prompt",
      text: "/local-steer",
      steer: true,
    });
    await waitForCommand(transport, "abort");
    respondToNextCommand(transport, "abort", undefined);
    await waitForCommand(transport, "prompt");
    const localSteer = transport.written.find(
      (frame): frame is { id: string; type: "prompt" } =>
        "type" in frame && frame.type === "prompt" && "id" in frame && typeof frame.id === "string",
    );
    if (!localSteer) {
      throw new Error("expected a local steer prompt");
    }

    transport.emitFrame({ type: "agent_end" });
    respondToNextCommand(transport, "prompt", undefined);
    // A later stdout chunk delivers the local result after the handoff has closed.
    await steering;
    transport.emitFrame({
      type: "prompt_result",
      id: localSteer.id,
      agentInvoked: false,
    });
    await waitForCommand(transport, "prompt");

    expect(transport.written).toContainEqual(
      expect.objectContaining({
        type: "prompt",
        message: "after local steer",
        streamingBehavior: "followUp",
      }),
    );
  });

  test("a local steer result arriving before its acknowledgement still advances the queue", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "after chunked steer" });
    const steering = controller.handleIntent({
      kind: "prompt",
      text: "/chunked-local-steer",
      steer: true,
    });
    await waitForCommand(transport, "abort");
    respondToNextCommand(transport, "abort", undefined);
    await waitForCommand(transport, "prompt");
    const steerPrompt = transport.written.find(
      (frame): frame is { id: string; type: "prompt" } =>
        "type" in frame && frame.type === "prompt" && "id" in frame && typeof frame.id === "string",
    );
    if (!steerPrompt) {
      throw new Error("expected a steer prompt");
    }

    // Both frames arrive in the same stdout chunk, before the steer's continuation runs.
    transport.emitFrame({ type: "agent_end" });
    respondToNextCommand(transport, "prompt", undefined);
    transport.emitFrame({
      type: "prompt_result",
      id: steerPrompt.id,
      agentInvoked: false,
    });
    await steering;
    await waitForCommand(transport, "prompt");

    expect(transport.written).toContainEqual(
      expect.objectContaining({
        type: "prompt",
        message: "after chunked steer",
        streamingBehavior: "followUp",
      }),
    );
  });

  test("an unrelated local prompt result does not advance queued follow-ups", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "/local-one" });
    await controller.handleIntent({ kind: "prompt", text: "/local-two" });
    transport.emitFrame({ type: "agent_end" });
    await waitForCommand(transport, "prompt");
    const localPrompt = transport.written.find(
      (frame): frame is { id: string; type: "prompt" } =>
        "type" in frame && frame.type === "prompt" && "id" in frame && typeof frame.id === "string",
    );
    if (!localPrompt) {
      throw new Error("expected a queued local prompt");
    }

    respondToNextCommand(transport, "prompt", undefined);
    transport.emitFrame({
      type: "prompt_result",
      id: "unrelated-local-prompt",
      agentInvoked: false,
    });
    await Promise.resolve();

    expect(transport.written).toEqual([]);

    transport.emitFrame({
      type: "prompt_result",
      id: localPrompt.id,
      agentInvoked: false,
    });
    await waitForCommand(transport, "prompt");
  });

  test.each(["timeout", "command failure"] as const)(
    "a queued follow-up handles %s without confusing uncertain delivery with rejection",
    async (outcome) => {
      const { controller, transport, client } = await connectedHarness();
      vi.useFakeTimers();
      try {
        // Queue two distinct prompts so a duplicate cannot hide behind an empty queue.
        transport.emitFrame({ type: "agent_start" });
        await controller.handleIntent({ kind: "prompt", text: "one", echoId: "echo-one" });
        await controller.handleIntent({ kind: "prompt", text: "two", echoId: "echo-two" });
        transport.emitFrame({ type: "agent_end" });

        // A timeout leaves delivery uncertain, whereas an explicit rejection preserves retry.
        if (outcome === "timeout") {
          vi.advanceTimersByTime(30_000);
        } else {
          respondToNextCommand(transport, "prompt", "session_busy", false);
        }
        await flushMicrotasks();
        if (outcome === "timeout") {
          respondToNextCommand(transport, "prompt", undefined);
        }

        // A later turn boundary must advance past a timed-out prompt, never submit it twice.
        transport.emitFrame({ type: "agent_start" });
        transport.emitFrame({ type: "agent_end" });
        const nextPrompt = transport.written.find(
          (frame) => "type" in frame && frame.type === "prompt",
        );
        expect(nextPrompt).toMatchObject({
          message: outcome === "timeout" ? "two" : "one",
          streamingBehavior: "followUp",
        });
        expect(controller.snapshot().pendingQueue.map((item) => item.text)).toEqual(
          outcome === "timeout" ? [] : ["two"],
        );
        respondToNextCommand(transport, "prompt", { agentInvoked: true });
        await Promise.resolve();
      } finally {
        controller.dispose();
        client.dispose();
        vi.useRealTimers();
      }
    },
  );

  test("a non-terminal agent_end does not flush", async () => {
    const { controller, transport } = buildStreamingHarness();

    await controller.handleIntent({ kind: "prompt", text: "one" });
    expect(controller.snapshot().pendingQueue).toHaveLength(1);

    transport.emitFrame({ type: "agent_end", isTerminal: false });

    expect(transport.written).toEqual([]);
    expect(controller.snapshot().pendingQueue).toHaveLength(1);
  });

  test("abort sends an abort command", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    const abortDone = controller.handleIntent({ kind: "abort", path: [] });
    await waitForCommand(transport, "abort");
    const sentAbort = writtenFrames(transport, "abort").length > 0;
    respondToNextCommand(transport, "abort", undefined);
    await abortDone;

    expect(sentAbort).toBe(true);
  });

  test("abort cancels open approvals before it sends the abort command", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });
    expect(controller.snapshot().pendingApprovals).toHaveLength(1);

    const abortDone = controller.handleIntent({ kind: "abort", path: [] });
    await waitForCommand(transport, "abort");
    respondToNextCommand(transport, "abort", undefined);
    await abortDone;

    expect(transport.written[0]).toEqual({
      type: "extension_ui_response",
      id: "req-1",
      cancelled: true,
    });
    expect(controller.snapshot().pendingApprovals).toEqual([]);
  });

  test("an approval that arrives while abort settles is cancelled on arrival", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    const approval = (id: string) => ({
      type: "extension_ui_request" as const,
      id,
      method: "select" as const,
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });
    transport.emitFrame(approval("req-1"));

    const abortDone = controller.handleIntent({ kind: "abort", path: [] });
    await waitForCommand(transport, "abort");
    transport.emitFrame(approval("req-2"));
    respondToNextCommand(transport, "abort", undefined);
    await abortDone;

    expect(controller.snapshot().pendingApprovals).toEqual([]);
    expect(
      transport.written.filter(
        (frame) =>
          typeof frame === "object" &&
          frame !== null &&
          "type" in frame &&
          frame.type === "extension_ui_response",
      ),
    ).toEqual([
      { type: "extension_ui_response", id: "req-1", cancelled: true },
      { type: "extension_ui_response", id: "req-2", cancelled: true },
    ]);

    // Once the stop has settled, later approvals are shown again.
    transport.emitFrame(approval("req-3"));
    expect(controller.snapshot().pendingApprovals).toHaveLength(1);
  });

  test("an approval answer for an unknown request sends nothing", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    await controller.handleIntent({
      kind: "answerApproval",
      requestId: "req-42",
      value: "Approve",
    });

    expect(transport.written).toEqual([]);
  });

  test("a second answer to the same approval sends nothing", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });

    await controller.handleIntent({ kind: "answerApproval", requestId: "req-1", value: "Approve" });
    await controller.handleIntent({ kind: "answerApproval", requestId: "req-1", value: "Deny" });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", value: "Approve" },
    ]);
  });

  test("an answer the request never offered sends nothing and keeps it pending", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options: ["Approve", "Deny"],
    });

    await controller.handleIntent({ kind: "answerApproval", requestId: "req-1", value: "Always" });

    expect(transport.written).toEqual([]);
    expect(controller.snapshot().pendingApprovals).toHaveLength(1);
  });

  test("an approval with grant and session choices is answered with the chosen label", async () => {
    const { controller, transport } = await connectedHarness();
    const options = ["Always Approve", "Approve Once", "Approve bash for this session", "Deny"];
    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "select",
      approval: true,
      title: "Allow tool: bash",
      options,
    });
    expect(controller.snapshot().pendingApprovals).toHaveLength(1);
    expect(controller.snapshot().pendingGenericRequests).toEqual([]);

    await controller.handleIntent({
      kind: "answerApproval",
      requestId: "req-1",
      value: "Approve bash for this session",
    });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", value: "Approve bash for this session" },
    ]);
  });

  test("openFile delegates to the EditorHostPort", async () => {
    const { controller, editor } = buildHarness();

    await controller.handleIntent({ kind: "openFile", path: "src/foo.ts", line: 10 });

    expect(editor.openedFiles).toEqual([{ path: "src/foo.ts", line: 10 }]);
  });

  test("openToolOutput opens the complete host result rather than webview-supplied text", async () => {
    const { controller, transport, editor } = buildHarness();
    const output = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "output-1",
        toolName: "bash",
        content: [
          { type: "text", text: output },
          { type: "text", text: "last line" },
        ],
        isError: true,
        timestamp: 1,
      },
    });

    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "output-1",
      section: "output",
      path: [],
      content: "untrusted replacement",
    } as never);
    expect(editor.openedOutputs).toEqual([
      { title: "bash tool output", content: `${output}\nlast line` },
    ]);
    controller.dispose();
  });

  test("openToolOutput opens a call's input as written for commands and as JSON otherwise", async () => {
    const { controller, transport, editor } = buildHarness();
    // A running command and a finished read whose arguments live in the assistant message.
    transport.emitFrame({
      type: "tool_execution_start",
      toolCallId: "running-bash",
      toolName: "bash",
      args: { command: "ls -la" },
    });
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "toolCall", id: "done-read", name: "read", arguments: { path: "a.ts" } }],
        timestamp: 1,
      },
    });

    // A pending command is still in the streaming message, before its execution starts.
    transport.emitFrame({
      type: "message_update",
      message: {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "pending-bash",
            name: "bash",
            arguments: { command: "rm -rf build" },
          },
        ],
        timestamp: 2,
      },
    });

    for (const toolCallId of ["running-bash", "done-read", "pending-bash", "missing"]) {
      await controller.handleIntent({
        kind: "openToolOutput",
        toolCallId,
        section: "input",
        path: [],
      });
    }

    expect(editor.openedOutputs).toEqual([
      { title: "bash tool input", content: "ls -la" },
      { title: "read tool input", content: '{\n  "path": "a.ts"\n}' },
      { title: "bash tool input", content: "rm -rf build" },
    ]);
    controller.dispose();
  });

  test("openToolOutput opens eval code in every saved format and other tools' commands as JSON", async () => {
    const { controller, transport, editor, notifier } = buildHarness();
    // Eval calls in the current and older argument formats, and a debug call with a command field.
    const calls = [
      { id: "eval-code", name: "eval", arguments: { language: "py", code: "print(1)" } },
      { id: "eval-input", name: "python", arguments: { input: "*** Cell py\nprint(2)" } },
      {
        id: "eval-cells",
        name: "eval",
        arguments: { cells: [{ code: "a = 1" }, { language: "js", code: "b = 2" }] },
      },
      { id: "debug", name: "debug", arguments: { action: "custom_request", command: "threads" } },
    ];
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "assistant",
        content: calls.map((call) => ({ type: "toolCall", ...call })),
        timestamp: 1,
      },
    });
    for (const { id } of calls) {
      await controller.handleIntent({
        kind: "openToolOutput",
        toolCallId: id,
        section: "input",
        path: [],
      });
    }

    // A path that is not on screen opens nothing.
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "eval-code",
      section: "input",
      path: ["Explore"],
    });
    expect(editor.openedOutputs).toEqual([
      { title: "eval tool input", content: "print(1)" },
      { title: "python tool input", content: "*** Cell py\nprint(2)" },
      { title: "eval tool input", content: "a = 1\n\nb = 2" },
      {
        title: "debug tool input",
        content: '{\n  "action": "custom_request",\n  "command": "threads"\n}',
      },
    ]);

    // An editor failure tells the user without repeating the arguments.
    editor.openToolOutput = async () => {
      throw new Error("no editor");
    };
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "eval-code",
      section: "input",
      path: [],
    });
    expect(notifier.errors).toEqual(["Unable to open tool input in the editor."]);
    controller.dispose();
  });

  test("openSkill opens the host's stored skill, never webview text, and ignores unknown or stale requests", async () => {
    const { controller, transport, editor } = buildHarness();
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "skill-read",
        toolName: "read",
        content: [{ type: "text", text: "skill body" }],
        details: { resolvedPath: "/skills/review/SKILL.md" },
        isError: false,
        timestamp: 1,
      },
    });

    await controller.handleIntent({ kind: "openSkill", name: "review", path: [] });
    await controller.handleIntent({ kind: "openSkill", name: "missing", path: [] });
    await controller.handleIntent({ kind: "openSkill", name: "review", path: ["Explore"] });

    expect(editor.openedOutputs).toEqual([{ title: "review skill", content: "skill body" }]);
    expect(controller.snapshot().skills).toEqual(["review"]);
    controller.dispose();
  });

  /**
   * Sends one extension status frame, with or without text.
   *
   * @param transport the fake CLI connection
   * @param statusKey the extension's status key
   * @param statusText the text, or undefined to send the frame without the field as omp does
   */
  function emitStatus(
    transport: FakeAgentTransportAdapter,
    statusKey: string,
    statusText?: string,
  ): void {
    transport.emitFrame({
      type: "extension_ui_request",
      id: `status-${statusKey}`,
      method: "setStatus",
      statusKey,
      ...(statusText === undefined ? {} : { statusText }),
    });
  }

  test("status entries drop terminal colors, keep an empty text and go away only without text", () => {
    vi.useFakeTimers();
    const { controller, transport } = buildHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    try {
      // Extensions set colored, colon-form colored and empty texts.
      emitStatus(
        transport,
        "ponytail",
        "\u001b[38;2;107;114;128m○\u001b[39m ponytail: \u001b[39m⚡ FULL\u001b[39m",
      );
      emitStatus(transport, "colon", "\u001b[38:2::255:0:0mred\u001b[39m");
      emitStatus(transport, "quiet", "");
      expect(controller.snapshot().statusLine).toEqual(["○ ponytail: ⚡ FULL", "red", ""]);

      // Updates within one frame reach the view as one delta, and a repeated text sends none.
      vi.advanceTimersByTime(16);
      expect(deltas.filter((delta) => delta.kind === "statusLine")).toHaveLength(1);
      emitStatus(transport, "colon", "\u001b[31mred\u001b[39m");
      vi.advanceTimersByTime(16);
      expect(deltas.filter((delta) => delta.kind === "statusLine")).toHaveLength(1);

      // omp sends an undefined text as a missing field, which removes only that entry.
      emitStatus(transport, "ponytail");
      vi.advanceTimersByTime(16);
      expect(controller.snapshot().statusLine).toEqual(["red", ""]);
      expect(deltas.at(-1)).toEqual({ kind: "statusLine", value: ["red", ""] });

      // A status update is a notification, so omp gets no answer.
      expect(writtenFrames(transport, "extension_ui_response")).toEqual([]);
    } finally {
      controller.dispose();
      vi.useRealTimers();
    }
  });

  test("status entries survive a new session", async () => {
    const { controller, transport } = await connectedHarness();
    emitStatus(transport, "ponytail", "FULL");

    const newSessionPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await newSessionPromise;

    expect(controller.snapshot().statusLine).toEqual(["FULL"]);
    controller.dispose();
  });

  test.each(["exit", "restart"] as const)(
    "status entries go away with the omp process (%s)",
    async (end) => {
      const { controller, transport } = await connectedHarness();
      emitStatus(transport, "ponytail", "FULL");

      // A restart keeps the snapshot as its recovery view, so it must not carry the old statuses.
      if (end === "exit") {
        transport.emitExit(1);
      } else {
        controller.prepareRestart();
      }

      expect(controller.snapshot().statusLine).toBeUndefined();
      controller.dispose();
    },
  );

  /**
   * Sends one extension widget frame, with or without lines.
   *
   * @param transport the fake CLI connection
   * @param widgetKey the extension's widget key
   * @param widgetLines the lines, or undefined to send the frame without the field as omp does
   * @param widgetPlacement the side of the message box, left out for omp's default
   */
  function emitWidget(
    transport: FakeAgentTransportAdapter,
    widgetKey: string,
    widgetLines?: readonly string[],
    widgetPlacement?: string,
  ): void {
    transport.emitFrame({
      type: "extension_ui_request",
      id: `widget-${widgetKey}`,
      method: "setWidget",
      widgetKey,
      ...(widgetLines === undefined ? {} : { widgetLines }),
      ...(widgetPlacement === undefined ? {} : { widgetPlacement }),
    });
  }

  test("widgets are replaced in place, change sides and go away without lines", () => {
    vi.useFakeTimers();
    const { controller, transport } = buildHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    try {
      // An update keeps the widget's place, and terminal colors are dropped.
      emitWidget(transport, "todo", ["Todo", "  \u001b[32m[ ] fix\u001b[39m"]);
      emitWidget(transport, "info", ["below"], "belowEditor");
      emitWidget(transport, "todo", ["Todo", "  [x] fix"]);
      expect(controller.snapshot().widgets).toEqual([
        { key: "todo", text: "Todo\n  [x] fix", placement: "aboveEditor" },
        { key: "info", text: "below", placement: "belowEditor" },
      ]);

      // Updates within one frame reach the view as one delta, and a repeated widget sends none.
      vi.advanceTimersByTime(16);
      emitWidget(transport, "todo", ["Todo", "  [x] fix"]);
      vi.advanceTimersByTime(16);
      expect(deltas.filter((delta) => delta.kind === "widgets")).toHaveLength(1);

      // The same text on the other side is still a change.
      emitWidget(transport, "todo", ["Todo", "  [x] fix"], "belowEditor");
      expect(controller.snapshot().widgets?.map(({ key, placement }) => [key, placement])).toEqual([
        ["info", "belowEditor"],
        ["todo", "belowEditor"],
      ]);

      // omp sends undefined lines as a missing field, which removes only that widget.
      emitWidget(transport, "info");
      vi.advanceTimersByTime(16);
      expect(deltas.at(-1)).toEqual({
        kind: "widgets",
        value: [{ key: "todo", text: "Todo\n  [x] fix", placement: "belowEditor" }],
      });

      // A widget is a notification, so omp gets no answer.
      expect(writtenFrames(transport, "extension_ui_response")).toEqual([]);
    } finally {
      controller.dispose();
      vi.useRealTimers();
    }
  });

  test("a new session drops old widgets but keeps those its hooks set before omp confirms", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    emitWidget(transport, "old", ["old session"]);
    emitWidget(transport, "kept", ["same text"]);

    // The extension's session_switch hook sets one widget again, with the same text, before the reply.
    const newSessionPromise = controller.newSession();
    emitWidget(transport, "kept", ["same text"]);
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await newSessionPromise;

    // The view hears about it too, not only a view that reloads.
    const kept = [{ key: "kept", text: "same text", placement: "aboveEditor" as const }];
    expect(controller.snapshot().widgets).toEqual(kept);
    expect(deltas.findLast((delta) => delta.kind === "widgets")).toEqual({
      kind: "widgets",
      value: kept,
    });
    controller.dispose();
  });

  test("the first widgets sent after a session change leave out the old session's", async () => {
    const { controller, transport } = await connectedHarness();
    const updates: string[][] = [];
    controller.onDelta((delta) => {
      if (delta.kind === "widgets") {
        updates.push(delta.value.map((widget) => widget.key));
      }
    });
    emitWidget(transport, "old", ["old session"]);

    // The old widget is on screen before the new session's widget arrives.
    const newSessionPromise = controller.newSession();
    await waitForCommand(transport, "new_session");
    expect(updates).toEqual([["old"]]);

    // The new widget is still held when omp confirms the change.
    emitWidget(transport, "new", ["new session"]);
    respondToNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await newSessionPromise;

    expect(updates).toEqual([["old"], ["new"]]);
    controller.dispose();
  });

  test("a cancelled session change keeps the widgets", async () => {
    const { controller, transport } = await connectedHarness();
    emitWidget(transport, "todo", ["Todo"]);

    const newSessionPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: true });
    await newSessionPromise;

    expect(controller.snapshot().widgets).toHaveLength(1);
    controller.dispose();
  });

  test("a fork keeps the widgets", async () => {
    const { controller, transport } = await connectedHarness();
    emitWidget(transport, "todo", ["Todo"]);

    const forkPromise = controller.forkSession();
    await answerNextCommand(transport, "fork", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await forkPromise;

    expect(controller.snapshot().widgets).toHaveLength(1);
    controller.dispose();
  });

  test.each(["exit", "restart"] as const)(
    "widgets go away with the omp process (%s)",
    async (end) => {
      const { controller, transport } = await connectedHarness();
      emitWidget(transport, "todo", ["Todo"]);

      if (end === "exit") {
        transport.emitExit(1);
      } else {
        controller.prepareRestart();
      }

      expect(controller.snapshot().widgets).toBeUndefined();
      controller.dispose();
    },
  );

  test("openToolOutput captures partial output and prefers a final result once available", async () => {
    const { controller, transport, editor } = buildHarness();
    transport.emitFrame({
      type: "tool_execution_update",
      toolCallId: "running-output",
      toolName: "eval",
      args: {},
      partialResult: { content: [{ type: "text", text: "partial" }] },
    });
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "running-output",
      section: "output",
      path: [],
    });
    transport.emitFrame({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "running-output",
        toolName: "eval",
        content: [{ type: "text", text: "complete" }],
        timestamp: 1,
      },
    });
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "running-output",
      section: "output",
      path: [],
    });
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "missing",
      section: "output",
      path: [],
    });

    expect(editor.openedOutputs).toEqual([
      { title: "eval tool output", content: "partial" },
      { title: "eval tool output", content: "complete" },
    ]);
    controller.dispose();
  });

  test("openToolOutput reads the open subagent's transcript, not the main one", async () => {
    // The main session's file has a subagent whose transcript holds a tool result.
    const folder = await mkdtemp(join(tmpdir(), "omp-tool-output-"));
    const sessionFile = join(folder, "session.jsonl");
    await mkdir(join(folder, "session"));
    await writeFile(
      join(folder, "session", "Explore.jsonl"),
      JSON.stringify({
        type: "message",
        id: "r1",
        message: {
          role: "toolResult",
          toolCallId: "child-call",
          toolName: "read",
          content: [{ type: "text", text: "child output" }],
          timestamp: 1,
        },
      }),
    );
    const { controller, transport, editor } = buildHarness();
    driveHandshake(transport);
    const connecting = controller.connect();
    await answerNextCommand(transport, "get_state", { ...MINIMAL_SESSION_STATE, sessionFile });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await answerNextCommand(transport, "set_host_tools", { toolNames: ["ide_openFile"] });
    await answerNextCommand(transport, "set_host_uri_schemes", { schemes: ["vscode"] });
    await answerNextCommand(transport, "set_subagent_subscription", { level: "progress" });
    await answerNextCommand(transport, "get_subagents", { subagents: [] });
    await connecting;
    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });

    // A request from the main chat no longer names the transcript on screen; the subagent's does.
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "child-call",
      section: "output",
      path: [],
    });
    await controller.handleIntent({
      kind: "openToolOutput",
      toolCallId: "child-call",
      section: "output",
      path: ["Explore"],
    });

    expect(editor.openedOutputs).toEqual([{ title: "read tool output", content: "child output" }]);
    controller.dispose();
    await rm(folder, { recursive: true, force: true });
  });

  test("a subagent view outlives a cancelled session change and none opens while one runs", async () => {
    // A subagent is on screen.
    const { controller, transport } = await connectedHarness();
    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });

    // While omp decides, a nested row clicked in the old view is refused.
    const switching = controller.switchSession("/other.jsonl");
    await waitForCommand(transport, "switch_session");
    await controller.handleIntent({
      kind: "openSubagent",
      id: "Explore.Deep",
      path: ["Explore"],
      revision: 0,
    });
    expect(controller.snapshot().subagentView?.path).toEqual(["Explore"]);

    // omp cancels, so the view the user was reading stays open.
    await answerNextCommand(transport, "switch_session", { cancelled: true });
    expect(await switching).toBe(false);
    expect(controller.snapshot().subagentView?.path).toEqual(["Explore"]);
    controller.dispose();
  });

  test("an accepted session change closes the subagent view and refuses clicks made before it", async () => {
    // A subagent is on screen when the user switches session.
    const { controller, transport } = await connectedHarness();
    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });
    const switching = controller.switchSession("/other.jsonl");
    await answerNextCommand(transport, "switch_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await switching;

    // The view closed and the new conversation has a new revision.
    expect(controller.snapshot().subagentView).toBeUndefined();
    expect(controller.snapshot().conversationRevision).toBe(1);

    // A Task-row click from the old main chat arrives late and is refused.
    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });
    expect(controller.snapshot().subagentView).toBeUndefined();

    // A click made in the new conversation opens.
    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 1 });
    expect(controller.snapshot().subagentView?.path).toEqual(["Explore"]);
    controller.dispose();
  });

  test("returns the full mention catalog with the configured display limit", async () => {
    const { controller, editor } = buildHarness();
    editor.mentionResults = ["first.ts", "second.ts"];
    const outbound: unknown[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    await controller.handleIntent({ kind: "requestMentions", requestId: "req-1" });

    expect(outbound).toEqual([
      {
        kind: "mentionResults",
        requestId: "req-1",
        paths: ["first.ts", "second.ts"],
        maxResults: 500,
      },
    ]);
  });

  test("sends the first issue page before later pages finish loading", async () => {
    const { controller, editor } = buildHarness();
    const secondPage = Promise.withResolvers<void>();
    const issue = (number: number) => ({
      number,
      title: "T",
      isPullRequest: false,
      isDraft: false,
    });
    editor.findIssues = async function* () {
      yield { repo: "o/r", issues: [issue(2)] };
      await secondPage.promise;
      yield { repo: "o/r", issues: [issue(1)] };
    };
    const outbound: unknown[] = [];
    const firstMessage = Promise.withResolvers<void>();
    controller.onOutboundMessage((message) => {
      outbound.push(message);
      firstMessage.resolve();
    });

    // The first page reaches the view while the second one is still loading.
    const handled = controller.handleIntent({ kind: "requestIssues", requestId: "req-1" });
    await firstMessage.promise;
    expect(outbound).toEqual([
      { kind: "issueResults", requestId: "req-1", repo: "o/r", issues: [issue(2)] },
    ]);

    // The second page follows as an extension of the same request.
    secondPage.resolve();
    await handled;
    expect(outbound[1]).toEqual({ kind: "issuePage", requestId: "req-1", issues: [issue(1)] });
  });

  test("stops loading issue pages when the request is cancelled", async () => {
    const { controller, editor } = buildHarness();
    const signals: AbortSignal[] = [];
    editor.findIssues = async function* (signal) {
      signals.push(signal);
      yield { repo: "o/r", issues: [] };
      yield { repo: "o/r", issues: [] };
    };
    const outbound: unknown[] = [];
    controller.onOutboundMessage((message) => {
      outbound.push(message);
      void controller.handleIntent({ kind: "cancelIssueRequest", requestId: "req-1" });
    });

    await controller.handleIntent({ kind: "requestIssues", requestId: "req-1" });

    expect(signals[0]?.aborted).toBe(true);
    expect(outbound).toHaveLength(1);
  });

  test("cancels an obsolete mention catalog request", async () => {
    const { controller, editor } = buildHarness();

    await controller.handleIntent({ kind: "cancelMentionRequest", requestId: "req-1" });

    expect(editor.cancelledMentionRequests).toEqual(["req-1"]);
  });

  test("onOutboundMessage listeners can unsubscribe", async () => {
    const { controller, editor } = buildHarness();
    editor.mentionResults = ["x.ts"];

    let calls = 0;
    const subscription = controller.onOutboundMessage(() => {
      calls++;
    });
    subscription.dispose();

    await controller.handleIntent({ kind: "requestMentions", requestId: "req-1" });

    expect(calls).toBe(0);
  });

  test("a stale form answer without a pending request is dropped without writing a response", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);
    await expect(
      controller.handleIntent({
        kind: "answerForm",
        requestId: "expired-ask",
        answers: [{ kind: "choice", checked: [0] }],
      }),
    ).resolves.toBeUndefined();
    expect(controller.snapshot().pendingAsk).toBeUndefined();
    expect(transport.written).toEqual([]);
  });

  test("answerGenericRequest does not throw when there is no matching pending request", async () => {
    const { controller } = buildHarness();
    await expect(
      controller.handleIntent({ kind: "answerGenericRequest", requestId: "missing", value: "x" }),
    ).resolves.toBeUndefined();
  });
});

describe("SessionController — session management (new/switch/abort)", () => {
  for (const operation of ["new", "switch"] as const) {
    const command = operation === "new" ? "new_session" : "switch_session";

    test(`${operation} session retires queued work and ignores a late turn boundary`, async () => {
      const { controller, transport } = await connectedHarness();
      const outbound: ConversationMessage[] = [];
      controller.onOutboundMessage((message) => outbound.push(message));
      const deltas: HostDelta[] = [];
      controller.onDelta((delta) => deltas.push(delta));
      transport.emitFrame({ type: "agent_start" });
      transport.emitFrame({
        type: "message_start",
        message: { role: "assistant", content: [], model: "m", timestamp: 1 },
      });
      await controller.handleIntent({ kind: "prompt", text: "old follow-up", echoId: "old-echo" });
      transport.emitFrame(askForm());

      const changed =
        operation === "new"
          ? controller.newSession()
          : controller.switchSession("/sessions/b.jsonl");
      await answerNextCommand(transport, command, { cancelled: false });
      await waitForCommand(transport, "get_state");
      expect(controller.snapshot().streamingMessage).toBeUndefined();
      expect(controller.snapshot().isStreaming).toBe(false);
      expect(deltas).toContainEqual({ kind: "streamingMessage", value: undefined });
      await answerNextCommand(transport, "get_state", {
        ...MINIMAL_SESSION_STATE,
        sessionId: "s2",
      });
      await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
      expect(await changed).toBe(true);
      expect(controller.snapshot().pendingQueue).toEqual([]);
      expect(controller.snapshot().isStreaming).toBe(false);
      expect(controller.snapshot().pendingAsk).toBeUndefined();
      expect(outbound.filter((message) => message.kind === "promptSettled")).toEqual([
        { kind: "promptSettled", echoId: "old-echo" },
      ]);
      transport.emitFrame({ type: "agent_end" });
      expect(transport.written).toEqual([
        { type: "extension_ui_response", id: "ask-1", cancelled: true },
      ]);
    });

    test(`cancelled ${operation} session preserves live work`, async () => {
      const { controller, transport } = await connectedHarness();
      transport.emitFrame({ type: "agent_start" });
      transport.emitFrame({
        type: "message_start",
        message: { role: "assistant", content: [], model: "m", timestamp: 1 },
      });
      await controller.handleIntent({ kind: "prompt", text: "keep follow-up" });
      transport.emitFrame(askForm());
      const before = controller.snapshot();

      const changed =
        operation === "new"
          ? controller.newSession()
          : controller.switchSession("/sessions/b.jsonl");
      await answerNextCommand(transport, command, { cancelled: true });
      expect(await changed).toBe(false);
      expect(controller.snapshot()).toEqual(before);
      expect(transport.written).toEqual([]);

      transport.emitFrame({ type: "agent_end" });
      expect(transport.written).toContainEqual(
        expect.objectContaining({ type: "prompt", message: "keep follow-up" }),
      );
      respondToNextCommand(transport, "prompt", { agentInvoked: true });
    });

    test(`cancelled ${operation} session preserves an in-flight steer after abort failure`, async () => {
      const { controller, transport } = await connectedHarness();
      transport.emitFrame({ type: "agent_start" });
      const steer = controller.handleIntent({ kind: "prompt", text: "keep steer", steer: true });
      await waitForCommand(transport, "abort");
      const changed =
        operation === "new"
          ? controller.newSession()
          : controller.switchSession("/sessions/b.jsonl");
      await answerNextCommand(transport, command, { cancelled: true });
      expect(await changed).toBe(false);
      respondToNextCommand(transport, "abort", "session_busy", false);
      await waitForCommand(transport, "prompt");
      expect(transport.written).toContainEqual(
        expect.objectContaining({ type: "prompt", message: "keep steer" }),
      );
      respondToNextCommand(transport, "prompt", { agentInvoked: true });
      await steer;
    });

    test(`${operation} session does not requeue a rejected old delivery`, async () => {
      const { controller, transport } = await connectedHarness();
      transport.emitFrame({ type: "agent_start" });
      await controller.handleIntent({ kind: "prompt", text: "old follow-up" });
      transport.emitFrame({ type: "agent_end" });
      await waitForCommand(transport, "prompt");

      const changed =
        operation === "new"
          ? controller.newSession()
          : controller.switchSession("/sessions/b.jsonl");
      await answerNextCommand(transport, command, { cancelled: false });
      await answerNextCommand(transport, "get_state", {
        ...MINIMAL_SESSION_STATE,
        sessionId: "s2",
      });
      await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
      await changed;
      respondToNextCommand(transport, "prompt", "session_busy", false);
      await flushMicrotasks();
      expect(controller.snapshot().pendingQueue).toEqual([]);
      transport.emitFrame({ type: "agent_end" });
      expect(transport.written).toEqual([]);
    });

    test(`${operation} session invalidates an in-flight steer without releasing a newer steer`, async () => {
      const { controller, transport } = await connectedHarness();
      const outbound: ConversationMessage[] = [];
      controller.onOutboundMessage((message) => outbound.push(message));
      transport.emitFrame({ type: "agent_start" });
      const oldSteer = controller.handleIntent({
        kind: "prompt",
        text: "old steer",
        steer: true,
        echoId: "old-steer",
      });
      await waitForCommand(transport, "abort");
      const changed =
        operation === "new"
          ? controller.newSession()
          : controller.switchSession("/sessions/b.jsonl");
      await answerNextCommand(transport, command, { cancelled: false });
      await answerNextCommand(transport, "get_state", {
        ...MINIMAL_SESSION_STATE,
        sessionId: "s2",
      });
      await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
      await changed;
      expect(outbound).toContainEqual({ kind: "promptSettled", echoId: "old-steer" });

      transport.emitFrame({ type: "agent_start" });
      await controller.handleIntent({ kind: "prompt", text: "new follow-up" });
      const newSteer = controller.handleIntent({ kind: "prompt", text: "new steer", steer: true });
      respondToNextCommand(transport, "abort", undefined);
      await oldSteer;
      expect(transport.written.some((frame) => "type" in frame && frame.type === "prompt")).toBe(
        false,
      );
      transport.emitFrame({ type: "agent_end" });
      expect(controller.snapshot().pendingQueue.map((item) => item.text)).toEqual([
        "new follow-up",
      ]);
      expect(transport.written.some((frame) => "type" in frame && frame.type === "prompt")).toBe(
        false,
      );
      respondToNextCommand(transport, "abort", undefined);
      await waitForCommand(transport, "prompt");
      expect(transport.written).toContainEqual(
        expect.objectContaining({ type: "prompt", message: "new steer" }),
      );
      respondToNextCommand(transport, "prompt", { agentInvoked: true });
      await newSteer;
      expect(
        outbound.filter(
          (message) => message.kind === "promptSettled" && message.echoId === "old-steer",
        ),
      ).toHaveLength(1);
    });
  }

  test("newSession sends new_session, refreshes sessionState, and rehydrates the transcript", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", { ...MINIMAL_SESSION_STATE, sessionId: "s2" });
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages: [{ role: "user", content: "in s2", timestamp: 1 }],
      }),
    );

    expect(await resultPromise).toBe(true);
    expect(controller.snapshot().sessionState?.sessionId).toBe("s2");
    expect(controller.snapshot().entries).toHaveLength(1);
  });

  test("newSession restores every additional workspace root before admitting prompts", async () => {
    const { controller, transport } = await connectedHarness(["/workspace", "/library", "/tools"]);

    const resultPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    expect(controller.snapshot().connectionState).toBe("changing-session");

    await waitForCommand(transport, "prompt");
    expect(transport.written).toEqual([
      expect.objectContaining({ type: "prompt", message: "/add-dir /library" }),
    ]);
    transport.emitFrame({
      type: "command_output",
      text: "Already in the workspace: /library",
    });
    respondToNextCommand(transport, "prompt", { agentInvoked: false });

    await waitForCommand(transport, "prompt");
    expect(transport.written).toEqual([
      expect.objectContaining({ type: "prompt", message: "/add-dir /tools" }),
    ]);
    await expect(
      controller.handleIntent({ kind: "prompt", text: "do not race restoration" }),
    ).rejects.toThrow("not ready for prompts");
    expect(transport.written).not.toContainEqual(
      expect.objectContaining({ type: "prompt", message: "do not race restoration" }),
    );
    transport.emitFrame({
      type: "command_output",
      text: "Added /tools.\nWorkspace directories:\n/workspace\n/library\n/tools",
    });
    respondToNextCommand(transport, "prompt", { agentInvoked: false });
    await answerNextCommand(transport, "get_state", { ...MINIMAL_SESSION_STATE, sessionId: "s2" });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));

    expect(await resultPromise).toBe(true);
    expect(controller.snapshot()).toMatchObject({
      connectionState: "ready",
      sessionState: { sessionId: "s2" },
    });
  });

  test("newSession restoration failure leaves the replacement session unavailable", async () => {
    const { controller, transport } = await connectedHarness(["/workspace", "/library"]);

    const resultPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await waitForCommand(transport, "prompt");
    expect(transport.written).toEqual([
      expect.objectContaining({ type: "prompt", message: "/add-dir /library" }),
    ]);
    transport.emitFrame({ type: "command_output", text: "Directory does not exist: /library" });
    respondToNextCommand(transport, "prompt", { agentInvoked: false });

    await expect(resultPromise).rejects.toThrow();
    expect(controller.snapshot().connectionState).toBe("dead");
    await expect(
      controller.handleIntent({ kind: "prompt", text: "do not send after failure" }),
    ).rejects.toThrow("not ready for prompts");
    expect(transport.written).not.toContainEqual(
      expect.objectContaining({ type: "prompt", message: "do not send after failure" }),
    );
  });

  test("newSession clears subagents from the previous session", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "subagent_lifecycle",
      payload: { id: "agent-1", index: 0, agent: "scout", status: "started" },
    });

    const resultPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", { ...MINIMAL_SESSION_STATE, sessionId: "s2" });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));

    expect(await resultPromise).toBe(true);
    expect(controller.snapshot().subagents).toEqual([]);
  });

  test("newSession returns false without refreshing anything when the CLI reports it as cancelled", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: true });

    expect(await resultPromise).toBe(false);
    expect(controller.snapshot().sessionState?.sessionId).toBe(MINIMAL_SESSION_STATE.sessionId);
  });

  test("switchSession sends switch_session with the given path, refreshes sessionState, and rehydrates", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.switchSession("/sessions/other.jsonl");
    await waitForCommand(transport, "switch_session");
    const sent = requireWrittenFrame<{ sessionPath: string }>(transport, "switch_session");
    expect(sent.sessionPath).toBe("/sessions/other.jsonl");
    respondToNextCommand(transport, "switch_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      sessionId: "other",
    });
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));

    expect(await resultPromise).toBe(true);
    expect(controller.snapshot().sessionState?.sessionId).toBe("other");
  });

  test("abort sends the abort command directly, without a webview intent round-trip", async () => {
    const { controller, transport } = await connectedHarness();
    const abortPromise = controller.abort();
    await answerNextCommand(transport, "abort", undefined);
    await abortPromise;
    expect(writtenFrames(transport, "abort")).toHaveLength(0); // already answered and stripped
  });

  test("a compact request can outlive ordinary requests but eventually times out", async () => {
    const { controller, client } = await connectedHarness();
    vi.useFakeTimers();
    try {
      let failure: unknown;
      void controller.compact().catch((error) => {
        failure = error;
      });

      // Model work gets a longer budget, but it must not wait forever.
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
      expect(failure).toBeUndefined();
      vi.runAllTimers();
      await flushMicrotasks();
      expect(failure).toMatchObject({ code: "request_timeout" });
    } finally {
      controller.dispose();
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("compact sends customInstructions, and its events drive the busy state and one reload", async () => {
    // Start a compaction through the RPC command.
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.compact("focus on recent changes");
    await waitForCommand(transport, "compact");
    const sent = requireWrittenFrame<{ customInstructions: string }>(transport, "compact");
    expect(sent.customInstructions).toBe("focus on recent changes");

    // omp announces the compaction, then reports its result before it answers the command.
    transport.emitFrame({ type: "manual_compaction_start" });
    expect(controller.snapshot().sessionState?.isCompacting).toBe(true);
    const result = { summary: "did stuff", firstKeptEntryId: "e5", tokensBefore: 10000 };
    transport.emitFrame({ type: "manual_compaction_end", aborted: false, result });
    expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
    respondToNextCommand(transport, "compact", result);
    expect((await resultPromise).summary).toBe("did stuff");

    // The end event alone refreshes the state and reloads the transcript, once.
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    const replaced = nextHistoryReplacement(controller);
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({ messages: [{ role: "user", content: "post-compact", timestamp: 1 }] }),
    );
    await replaced;
    expect(controller.snapshot().entries).toHaveLength(1);
    expect(writtenFrames(transport, "get_entries")).toEqual([]);
  });

  test("a compaction started by a prompt shows the busy state, and a skipped one reloads nothing", async () => {
    // omp runs `/compact soft` from a prompt and reports it only through its events.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "manual_compaction_start", mode: "soft" });
    expect(controller.snapshot().sessionState?.isCompacting).toBe(true);

    // Nothing to compact releases the busy state without touching the transcript.
    transport.emitFrame({
      type: "manual_compaction_end",
      aborted: false,
      skipped: true,
      errorMessage: "Nothing to compact",
    });
    await Promise.resolve();
    expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
    expect(writtenFrames(transport, "get_state")).toEqual([]);
    expect(writtenFrames(transport, "get_entries")).toEqual([]);
  });

  test("an advisor review pause shows its advisors until it ends or the run ends", async () => {
    // omp announces the pause with the named advisors it waits for.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "agent_start" });
    transport.emitFrame({ type: "advisor_catchup_start", advisors: ["security"] });
    expect(controller.snapshot().advisorWait).toEqual(["security"]);

    // The end event lifts the pause while the run goes on.
    transport.emitFrame({ type: "advisor_catchup_end" });
    expect(controller.snapshot().advisorWait).toBeUndefined();

    // A run that ends without the end event still drops the pause.
    transport.emitFrame({ type: "advisor_catchup_start", advisors: [] });
    expect(controller.snapshot().advisorWait).toEqual([]);
    transport.emitFrame({ type: "agent_end", isTerminal: true });
    expect(controller.snapshot().advisorWait).toBeUndefined();
  });

  test("an advisor review pause clears on session change and on disconnect", async () => {
    // Pause a running turn, then replace the session with a new one.
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    transport.emitFrame({ type: "agent_start" });
    transport.emitFrame({ type: "advisor_catchup_start", advisors: ["security"] });
    expect(controller.snapshot().advisorWait).toEqual(["security"]);

    const replacing = controller.newSession();
    await answerNextCommand(transport, "new_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await replacing;

    // The new session starts without the old advisor pause.
    expect(controller.snapshot().advisorWait).toBeUndefined();
    expect(deltas).toContainEqual({ kind: "advisorWait", value: undefined });

    // Start another pause and drop the CLI process mid-pause.
    transport.emitFrame({ type: "agent_start" });
    transport.emitFrame({ type: "advisor_catchup_start", advisors: ["perf"] });
    expect(controller.snapshot().advisorWait).toEqual(["perf"]);

    transport.emitExit(1);

    // The interrupted snapshot clears the advisor pause too.
    expect(controller.snapshot().advisorWait).toBeUndefined();
  });

  test("handoff sends the handoff command, refreshes sessionState, and rehydrates the transcript", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.handoff();
    await waitForCommand(transport, "handoff");
    expect(controller.snapshot().sessionState?.isCompacting).toBe(true);
    respondToNextCommand(transport, "handoff", { savedPath: "/tmp/handoff.md" });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      isCompacting: false,
    });
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({ messages: [{ role: "user", content: "post-handoff", timestamp: 1 }] }),
    );

    expect(await resultPromise).toEqual({ savedPath: "/tmp/handoff.md" });
    expect(controller.snapshot().entries).toHaveLength(1);
    expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
  });

  test("a local handoff saves a brief without a busy state, a refresh or a rehydrate", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.handoff(" --local ");
    await waitForCommand(transport, "handoff");
    expect(
      transport.written.find((frame) => "type" in frame && frame.type === "handoff"),
    ).toMatchObject({
      local: true,
    });
    expect(controller.snapshot().sessionState?.isCompacting).not.toBe(true);
    respondToNextCommand(transport, "handoff", { savedPath: "/tmp/brief.md" });

    expect(await resultPromise).toEqual({ savedPath: "/tmp/brief.md" });
    expect(controller.snapshot().entries).toMatchObject([
      { type: "custom_message", content: "Handoff brief saved to /tmp/brief.md" },
    ]);
    expect(transport.written.some((frame) => "type" in frame && frame.type === "get_state")).toBe(
      false,
    );
  });

  test("a local handoff with no recorded task says so", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.handoff("--local");
    await answerNextCommand(transport, "handoff", null);

    expect(await resultPromise).toBeNull();
    expect(controller.snapshot().entries).toMatchObject([
      { type: "custom_message", content: "No recorded task to hand off." },
    ]);
  });

  test("a cancelled handoff leaves the transcript alone and releases the busy state", async () => {
    const { controller, transport } = await connectedHarness();

    const resultPromise = controller.handoff();
    await answerNextCommand(transport, "handoff", null);

    expect(await resultPromise).toBeNull();
    expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
    expect(transport.written.some((frame) => "type" in frame && frame.type === "get_state")).toBe(
      false,
    );
  });

  test("a refused handoff shows the CLI reason as an error in the chat and releases the busy state", async () => {
    const { controller, transport } = await connectedHarness();

    const failure = controller.handoff().catch((error: unknown) => error);
    await answerNextCommand(
      transport,
      "handoff",
      "Cannot hand off while a response is in progress",
      false,
    );

    expect(await failure).toMatchObject({
      message: expect.stringContaining("Cannot hand off while a response is in progress"),
    });
    expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
    expect(controller.snapshot().entries.at(-1)).toMatchObject({
      content: expect.stringContaining(
        "Handoff failed: Cannot hand off while a response is in progress",
      ),
      details: { kind: "error" },
    });
  });
});

describe("SessionController — model and thinking-level pickers", () => {
  test("getAvailableModels returns the models array from the response", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.getAvailableModels();
    await answerNextCommand(transport, "get_available_models", {
      models: [{ id: "m1", provider: "p1" }],
    });
    expect((await resultPromise) as unknown).toEqual([{ id: "m1", provider: "p1" }]);
  });

  test("preset switches send a single validated command", async () => {
    const { controller, transport } = await connectedHarness(undefined, {
      ...MINIMAL_SESSION_STATE,
      modelPresets: { names: ["cloud-1"], active: null },
    });
    await expect(
      controller.handleIntent({ kind: "setModelPreset", preset: "local\n/exit" }),
    ).rejects.toThrow("Invalid model preset name");
    await expect(
      controller.handleIntent({ kind: "setModelPreset", preset: "not-a-preset" }),
    ).rejects.toThrow("Invalid model preset name");
    const pending = controller.handleIntent({ kind: "setModelPreset", preset: "cloud-1" });
    await waitForCommand(transport, "prompt");
    expect(requireWrittenFrame(transport, "prompt")).toMatchObject({
      message: "/modelpreset switch cloud-1",
    });
    respondToNextCommand(transport, "prompt", { agentInvoked: false });
    await pending;
  });

  test("requestModels names the roles of the exact provider's model, from every picker row", async () => {
    // Two providers serve the same model id.
    const { controller, transport } = await connectedHarness();
    const outbound: unknown[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));
    const entry = (provider: string) => ({
      id: "m1",
      name: "M1",
      provider,
      contextWindow: 1000,
      reasoning: false,
      cost: { input: 1, output: 2 },
    });
    const slow = { role: "slow", label: "slow", auto: true };

    // Only one of them holds a role.
    const handled = controller.handleIntent({ kind: "requestModels", requestId: "req-1" });
    await waitForCommand(transport, "get_model_picker");
    expect(requireWrittenFrame<{ limit: number }>(transport, "get_model_picker").limit).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    respondToNextCommand(transport, "get_model_picker", {
      rows: [
        { provider: "p1", id: "m1", name: "M1" },
        {
          provider: "p2",
          id: "m1",
          name: "M1",
          roles: [slow],
          thinking: ["auto", "low", "high"],
          thinkingLevel: "low",
        },
      ],
      recent: 0,
      total: 2,
    });
    await answerNextCommand(transport, "get_available_models", {
      models: [entry("p1"), entry("p2")],
    });
    await handled;

    expect(outbound).toEqual([
      {
        kind: "modelResults",
        requestId: "req-1",
        models: [
          entry("p1"),
          {
            ...entry("p2"),
            roles: [slow],
            thinkingLevels: ["auto", "low", "high"],
            thinkingLevel: "low",
          },
        ],
      },
    ]);
  });

  test("requestModels still answers once with the models when omp cannot name the roles", async () => {
    const { controller, transport } = await connectedHarness();
    const outbound: unknown[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    const handled = controller.handleIntent({ kind: "requestModels", requestId: "req-1" });
    await answerNextCommand(transport, "get_model_picker", undefined, false);
    await answerNextCommand(transport, "get_available_models", {
      models: [{ id: "m1", name: "M1", provider: "p1", cost: { input: 1, output: 2 } }],
    });
    await handled;

    expect(outbound).toMatchObject([
      { kind: "modelResults", requestId: "req-1", models: [{ id: "m1", provider: "p1" }] },
    ]);
  });

  test("a setModel intent with a level sends both in one command", async () => {
    const { controller, transport } = await connectedHarness();

    const handled = controller.handleIntent({
      kind: "setModel",
      provider: "p1",
      modelId: "m1",
      thinkingLevel: "high",
    });
    await waitForCommand(transport, "set_model");
    expect(requireWrittenFrame(transport, "set_model")).toMatchObject({
      provider: "p1",
      modelId: "m1",
      thinkingLevel: "high",
    });
    respondToNextCommand(transport, "set_model", { id: "m1", provider: "p1" });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await handled;
  });

  test("setModel sends provider+modelId and refreshes sessionState afterward", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.setModel("p1", "m1");
    await waitForCommand(transport, "set_model");
    const sent = requireWrittenFrame(transport, "set_model");
    expect(sent).toMatchObject({ provider: "p1", modelId: "m1" });
    respondToNextCommand(transport, "set_model", { id: "m1", provider: "p1" });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      model: { id: "m1", provider: "p1" },
    });
    await resultPromise;
    expect(controller.snapshot().sessionState?.model as unknown).toEqual({
      id: "m1",
      provider: "p1",
    });
  });

  test("cycleModel returns the cycle result and refreshes sessionState", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.cycleModel();
    await answerNextCommand(transport, "cycle_model", {
      model: { id: "m2" },
      thinkingLevel: "high",
      isScoped: false,
    });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    expect((await resultPromise) as unknown).toEqual({
      model: { id: "m2" },
      thinkingLevel: "high",
      isScoped: false,
    });
  });

  test("cycleModel returns null when there is nothing to cycle to", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.cycleModel();
    await answerNextCommand(transport, "cycle_model", null);
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    expect(await resultPromise).toBeNull();
  });

  test("setThinkingLevel sends the literal level string and refreshes sessionState", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.setThinkingLevel("high");
    await waitForCommand(transport, "set_thinking_level");
    const sent = requireWrittenFrame<{ level: string }>(transport, "set_thinking_level");
    expect(sent.level).toBe("high");
    respondToNextCommand(transport, "set_thinking_level", undefined);
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      thinkingLevel: "high",
    });
    await resultPromise;
    expect(controller.snapshot().sessionState?.thinkingLevel as unknown).toBe("high");
  });

  test("setThinkingLevel accepts the runtime-only 'auto' value", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.setThinkingLevel("auto");
    await waitForCommand(transport, "set_thinking_level");
    const sent = requireWrittenFrame<{ level: string }>(transport, "set_thinking_level");
    expect(sent.level).toBe("auto");
    respondToNextCommand(transport, "set_thinking_level", undefined);
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await resultPromise;
  });

  test("cycleThinkingLevel returns the cycle result (which may be 'off' or 'auto', not just an effort) and refreshes sessionState", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.cycleThinkingLevel();
    await answerNextCommand(transport, "cycle_thinking_level", { level: "off" });
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      thinkingLevel: "off",
    });
    expect(await resultPromise).toEqual({ level: "off" });
  });

  test("cycleThinkingLevel returns null when the current model has no reasoning support", async () => {
    const { controller, transport } = await connectedHarness();
    const resultPromise = controller.cycleThinkingLevel();
    await answerNextCommand(transport, "cycle_thinking_level", null);
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    expect(await resultPromise).toBeNull();
  });

  test("the cycleThinkingLevel intent asks the CLI to cycle and refreshes sessionState", async () => {
    // Arrange: a connected controller.
    const { controller, transport } = await connectedHarness();

    // Act: deliver the view's intent and answer the cycle and the refresh.
    const intentPromise = controller.handleIntent({ kind: "cycleThinkingLevel" });
    await answerNextCommand(transport, "cycle_thinking_level", { level: "auto" });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);

    // Assert: the intent settles once the state is refreshed.
    await intentPromise;
  });
});

describe("SessionController — extension UI requests", () => {
  test("ignores open_url without forwarding secrets and processes the next event", async () => {
    const { controller, transport, logger } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    const url = "https://example.com/authorize?code=secret";

    transport.emitFrame({
      type: "extension_ui_request",
      id: "req-1",
      method: "open_url",
      url,
    });

    expect(deltas).toEqual([]);
    expect(transport.written).toEqual([]);
    expect(logger.warnings).toEqual([]);

    transport.emitFrame({ type: "agent_start" });

    expect(controller.snapshot().isStreaming).toBe(true);
    expect(deltas).toContainEqual({ kind: "streaming", value: true });
  });
});

describe("SessionController.dispose", () => {
  test("stops reacting to events after dispose", async () => {
    const { controller, transport } = buildHarness();
    driveHandshake(transport);

    controller.dispose();

    expect(() => transport.emitFrame({ type: "agent_start" })).not.toThrow();
  });

  test("clears delta listeners on dispose", () => {
    const { controller } = buildHarness();
    let calls = 0;
    controller.onDelta(() => {
      calls++;
    });
    controller.dispose();

    // No public way to force a delta post-dispose without a live client,
    // but dispose() must not throw and must be idempotent.
    expect(() => controller.dispose()).not.toThrow();
    expect(calls).toBe(0);
  });
});

/**
 * Builds the entries reply for a session compacted once: two earlier messages,
 * a kept turn, the compaction, and a newer message.
 *
 * @param extra entries persisted after the newer message, in order
 * @returns a get_entries payload ending at the last entry
 */
function compactedHistory(extra: Record<string, unknown>[] = []) {
  const message = (id: string, parentId: string | null, body: Record<string, unknown>) => ({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: { timestamp: 1, ...body },
  });
  const text = (value: string) => [{ type: "text", text: value }];
  const entries = [
    message("u1", null, { role: "user", content: "old question" }),
    message("a1", "u1", { role: "assistant", content: text("old answer") }),
    message("u2", "a1", { role: "user", content: "kept question" }),
    message("a2", "u2", { role: "assistant", content: text("kept answer") }),
    {
      type: "compaction",
      id: "compact",
      parentId: "a2",
      timestamp: "2026-01-01T00:00:00.000Z",
      summary: "summary",
      firstKeptEntryId: "u2",
      tokensBefore: 1,
    },
    message("u3", "compact", { role: "user", content: "new question" }),
    ...extra,
  ];

  return historyReply({ entries, leafId: (extra.at(-1)?.id as string | undefined) ?? "u3" });
}

describe("SessionController — history before a compaction", () => {
  const shownIds = (controller: SessionController) =>
    controller.snapshot().entries.map((entry) => entry.id);

  test("shows the kept tail first, and the reader can expand and hide the earlier history", async () => {
    const { controller, transport } = await connectedHarness();

    // Loading a compacted session shows only what the agent still sees.
    const loaded = controller.setHistoryExpanded(false);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await loaded;
    expect(shownIds(controller)).toEqual(["u2", "a2", "compact", "u3"]);
    expect(controller.snapshot().earlierHistory).toEqual({
      count: 2,
      expanded: false,
      beforeEntryId: "u2",
    });

    // Expanding reloads the full history, and hiding goes back to the tail.
    const expanding = controller.setHistoryExpanded(true);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await expanding;
    expect(shownIds(controller)).toEqual(["u1", "a1", "u2", "a2", "compact", "u3"]);
    expect(controller.snapshot().earlierHistory).toEqual({
      count: 2,
      expanded: true,
      beforeEntryId: "u2",
    });
    const hiding = controller.setHistoryExpanded(false);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await hiding;
    expect(shownIds(controller)).toEqual(["u2", "a2", "compact", "u3"]);
  });

  test("a turn in flight keeps the transcript as it is", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "agent_start" });

    await controller.setHistoryExpanded(true);
    await controller.setHistoryExpanded(false);

    expect(transport.written.some((frame) => "type" in frame && frame.type === "get_entries")).toBe(
      false,
    );
  });

  test("collapses again after a compaction, a handoff or a new session", async () => {
    const { controller, transport } = await connectedHarness();
    const expand = async () => {
      const expanding = controller.setHistoryExpanded(true);
      await answerNextCommand(transport, "get_entries", compactedHistory());
      await expanding;
      expect(controller.snapshot().earlierHistory?.expanded).toBe(true);
    };

    // A new compaction replaces what the reader expanded.
    await expand();
    const compacted = nextHistoryReplacement(controller);
    transport.emitFrame({ type: "manual_compaction_start" });
    transport.emitFrame({
      type: "manual_compaction_end",
      aborted: false,
      result: { summary: "s", firstKeptEntryId: "u2" },
    });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await compacted;
    await settle();
    expect(controller.snapshot().earlierHistory?.expanded).toBe(false);

    // So does a handoff.
    await expand();
    const handingOff = controller.handoff();
    await answerNextCommand(transport, "handoff", {});
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await handingOff;
    expect(controller.snapshot().earlierHistory?.expanded).toBe(false);

    // Another session starts collapsed.
    await expand();
    const switching = controller.switchSession("/sessions/other.jsonl");
    await answerNextCommand(transport, "switch_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", { ...MINIMAL_SESSION_STATE, sessionId: "o" });
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await switching;
    expect(controller.snapshot().earlierHistory?.expanded).toBe(false);
  });

  test("reloading after the setting changed drops what the reader expanded", async () => {
    const { controller, transport } = await connectedHarness();
    const expanding = controller.setHistoryExpanded(true);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await expanding;

    const reloading = controller.setHistoryExpanded(false);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await reloading;

    expect(controller.snapshot().earlierHistory).toEqual({
      count: 2,
      expanded: false,
      beforeEntryId: "u2",
    });
  });

  test("a message sent after the compaction becomes branchable against the same window", async () => {
    const { controller, transport } = await connectedHarness();
    const loaded = controller.setHistoryExpanded(false);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await loaded;

    // Send a new message; the CLI later reports the full active path, including the hidden part.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "newest", timestamp: 9 },
    });
    transport.emitFrame({ type: "agent_end", messages: [] });
    await answerNextCommand(
      transport,
      "get_entries",
      compactedHistory([
        {
          type: "message",
          id: "u4",
          parentId: "u3",
          timestamp: "2026-01-01T00:00:00.000Z",
          message: { role: "user", content: "newest", timestamp: 9 },
        },
      ]),
    );
    await Promise.resolve();

    expect(controller.snapshot().branchableEntryIds).toHaveLength(3);
  });
});

describe("SessionController — reviewing history reloads and branch ids", () => {
  const assistantStart = {
    role: "assistant",
    content: [{ type: "text", text: "Working" }],
    model: "m",
    timestamp: 1,
  };

  test("a reload that finishes after a turn started leaves the live reply alone", async () => {
    const { controller, transport } = await connectedHarness();
    const loading = controller.setHistoryExpanded(true);
    await waitForCommand(transport, "get_entries");

    // A turn starts while the history request is pending.
    transport.emitFrame({ type: "message_start", message: assistantStart });
    respondToNextCommand(transport, "get_entries", compactedHistory());
    await loading;

    expect(controller.snapshot().streamingMessage).toMatchObject({ role: "assistant" });
    expect(controller.snapshot().entries).toEqual([]);
    expect(controller.snapshot().earlierHistory).toBeUndefined();
  });

  test("a reload that finishes after a message was added does not drop it", async () => {
    const { controller, transport } = await connectedHarness();
    const loading = controller.setHistoryExpanded(true);
    await waitForCommand(transport, "get_entries");

    // A whole turn runs and ends while the history request is pending.
    transport.emitFrame({
      type: "message_end",
      message: { role: "user", content: "sent meanwhile", timestamp: 2 },
    });
    respondToNextCommand(transport, "get_entries", compactedHistory());
    await loading;

    expect(controller.snapshot().entries).toHaveLength(1);
    expect(controller.snapshot().earlierHistory).toBeUndefined();
  });

  test("a message sent before an automatic compaction stays branchable against the loaded window", async () => {
    const { controller, transport } = await connectedHarness();
    const loaded = controller.setHistoryExpanded(false);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await loaded;

    // Two messages are sent, and omp compacts between them without the view rebuilding.
    for (const text of ["first", "second"]) {
      transport.emitFrame({
        type: "message_end",
        message: { role: "user", content: text, timestamp: 9 },
      });
    }
    transport.emitFrame({ type: "agent_end", messages: [] });
    const saved = (id: string, parentId: string, content: string) => ({
      type: "message",
      id,
      parentId,
      timestamp: "2026-01-01T00:00:00.000Z",
      message: { role: "user", content, timestamp: 9 },
    });
    await answerNextCommand(
      transport,
      "get_entries",
      compactedHistory([
        saved("u4", "u3", "first"),
        {
          type: "compaction",
          id: "compact2",
          parentId: "u4",
          timestamp: "2026-01-01T00:00:00.000Z",
          summary: "newer summary",
          firstKeptEntryId: "u4",
          tokensBefore: 1,
        },
        saved("u5", "compact2", "second"),
      ]),
    );
    await Promise.resolve();

    // The four displayed user rows keep their Branch action.
    expect(controller.snapshot().branchableEntryIds).toHaveLength(4);
  });
});

/**
 * Waits for the observable completion of one transcript replacement.
 *
 * @param controller the controller publishing history changes
 * @returns resolves when rebuilt history reaches the view
 */
function nextHistoryReplacement(controller: SessionController): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const subscription = controller.onDelta((delta) => {
    if (delta.kind === "entriesReplaced") {
      subscription.dispose();
      resolve();
    }
  });

  return promise;
}

describe("SessionController — automatic compaction", () => {
  const start = { type: "auto_compaction_start", reason: "threshold", action: "context-full" };
  const end = {
    type: "auto_compaction_end",
    action: "context-full",
    aborted: false,
    willRetry: false,
    result: { summary: "summary", firstKeptEntryId: "u2", tokensBefore: 1 },
  };

  test("rebuilds committed history collapsed and preserves persisted branch targets", async () => {
    // Start with expanded history from the previous compaction.
    const { controller, transport } = await connectedHarness();
    const expanding = controller.setHistoryExpanded(true);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await expanding;

    // A committed automatic compaction updates busy state and the loaded window.
    const replaced = nextHistoryReplacement(controller);
    transport.emitFrame(start);
    expect(controller.snapshot().sessionState?.isCompacting).toBe(true);
    transport.emitFrame({ ...end, result: { ...end.result, firstKeptEntryId: "u3" } });
    expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
    await answerNextCommand(
      transport,
      "get_entries",
      compactedHistory([
        {
          type: "compaction",
          id: "compact2",
          parentId: "u3",
          timestamp: "2026-01-01T00:00:00.000Z",
          summary: "new summary",
          firstKeptEntryId: "u3",
          tokensBefore: 2,
        },
        {
          type: "message",
          id: "u4",
          parentId: "compact2",
          timestamp: "2026-01-01T00:00:00.000Z",
          message: { role: "user", content: "after compaction", timestamp: 3 },
        },
      ]),
    );
    await replaced;
    expect(controller.snapshot().earlierHistory).toEqual({
      count: 4,
      expanded: false,
      beforeEntryId: "u3",
    });
    expect(controller.snapshot().entries.map((entry) => entry.id)).toEqual([
      "u3",
      "compact2",
      "u4",
    ]);
    expect(controller.snapshot().branchableEntryIds).toEqual(["u3", "u4"]);
  });

  test.each([false, true])(
    "waits for the running or retried turn before rebuilding (retry: %s)",
    async (willRetry) => {
      // Overflow may report its result before the retry turn starts.
      const { controller, transport } = await connectedHarness();
      if (!willRetry) {
        transport.emitFrame({ type: "agent_start" });
      }
      transport.emitFrame(start);
      transport.emitFrame({ ...end, willRetry });
      expect(writtenFrames(transport, "get_entries")).toEqual([]);

      // Rebuild only after the final yielded turn boundary.
      transport.emitFrame({ type: "agent_start" });
      transport.emitFrame({ type: "agent_end", isTerminal: false, yielded: false });
      expect(writtenFrames(transport, "get_entries")).toEqual([]);
      transport.emitFrame({ type: "agent_end" });
      const replaced = nextHistoryReplacement(controller);
      await answerNextCommand(transport, "get_entries", compactedHistory());
      await replaced;
      expect(controller.snapshot().earlierHistory?.beforeEntryId).toBe("u2");
    },
  );

  test("keeps the CLI's compaction notices after the rebuild replaces the transcript", async () => {
    // omp reports a compaction that cannot free enough context only through a notice.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "agent_start" });
    transport.emitFrame(start);
    transport.emitFrame({ ...end, willRetry: true });
    transport.emitFrame({ type: "notice", level: "info", message: "xd://: mounted ide_openFile" });
    transport.emitFrame({
      type: "notice",
      level: "warning",
      message: "Compaction cannot create headroom",
    });
    transport.emitFrame({ type: "agent_end" });

    // The rebuilt history contains no notice, so the view must carry it over.
    const replaced = nextHistoryReplacement(controller);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await replaced;
    expect(controller.snapshot().entries.at(-1)).toMatchObject({
      customType: "notice",
      content: "Compaction cannot create headroom",
      details: { kind: "notification", level: "warning" },
    });
    // Informational status stays out of the transcript, as it does in the terminal.
    expect(JSON.stringify(controller.snapshot().entries)).not.toContain("mounted ide_openFile");
  });

  test("keeps a dropped rebuild pending and retries after the live reply ends", async () => {
    // Hold the first history reply while a new turn starts.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(start);
    transport.emitFrame(end);
    await waitForCommand(transport, "get_entries");
    transport.emitFrame({ type: "agent_start" });
    const message = { role: "assistant", content: [{ type: "text", text: "live" }], timestamp: 1 };
    transport.emitFrame({ type: "message_start", message });
    respondToNextCommand(transport, "get_entries", compactedHistory());
    await Promise.resolve();
    expect(controller.snapshot().streamingMessage).toMatchObject({ content: message.content });
    expect(controller.snapshot().entries).toEqual([]);

    // The next idle point must apply the history instead of forgetting the dropped read.
    transport.emitFrame({ type: "message_end", message });
    transport.emitFrame({ type: "agent_end" });
    const replaced = nextHistoryReplacement(controller);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await replaced;
    expect(controller.snapshot().entries.map((entry) => entry.id)).toEqual([
      "u2",
      "a2",
      "compact",
      "u3",
    ]);
  });

  test.each([{ aborted: true }, { result: undefined }])(
    "does not rebuild an uncommitted outcome: %j",
    async (patch) => {
      // Cancelled and skipped work must release busy state without replacing history.
      const { controller, transport } = await connectedHarness();
      transport.emitFrame(start);
      transport.emitFrame({ ...end, ...patch });
      transport.emitFrame({ type: "agent_end" });
      await Promise.resolve();
      expect(controller.snapshot().sessionState?.isCompacting).toBe(false);
      expect(writtenFrames(transport, "get_entries")).toEqual([]);
    },
  );

  test("a newer compaction invalidates an in-flight history reload", async () => {
    // A Show request predates the next compaction, even if the row count stays unchanged.
    const { controller, transport } = await connectedHarness();
    const showing = controller.setHistoryExpanded(true);
    await waitForCommand(transport, "get_entries");
    transport.emitFrame(start);
    transport.emitFrame(end);
    respondToNextCommand(transport, "get_entries", compactedHistory());
    await showing;
    expect(controller.snapshot().earlierHistory?.expanded).not.toBe(true);
    const replaced = nextHistoryReplacement(controller);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await replaced;
    expect(controller.snapshot().earlierHistory?.expanded).toBe(false);
  });
  test("keeps a newer compaction pending when it arrives as the previous rebuild completes", async () => {
    // A new maintenance event can overtake the continuation of an applied history read.
    const { controller, transport } = await connectedHarness();
    const first = nextHistoryReplacement(controller);
    transport.emitFrame(start);
    transport.emitFrame(end);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await first;
    transport.emitFrame(start);
    transport.emitFrame(end);
    transport.emitFrame({ type: "agent_end" });

    // Single flight must retain the second commit instead of clearing its stale marker.
    const second = nextHistoryReplacement(controller);
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await second;
    expect(controller.snapshot().earlierHistory?.expanded).toBe(false);
    expect(writtenFrames(transport, "get_entries")).toEqual([]);
  });

  test("retains failed history work for the next idle point without an unhandled rejection", async () => {
    // A failed saved-history read must not discard a committed compaction.
    const { controller, transport, logger } = await connectedHarness();
    const failed = Promise.withResolvers<void>();
    const warn = logger.warn.bind(logger);
    logger.warn = (message) => {
      warn(message);
      failed.resolve();
    };
    transport.emitFrame(start);
    transport.emitFrame(end);
    await answerNextCommand(transport, "get_entries", "unavailable", false);
    await failed.promise;

    // A later idle boundary can safely retry the read.
    const replaced = nextHistoryReplacement(controller);
    transport.emitFrame({ type: "agent_end" });
    await answerNextCommand(transport, "get_entries", compactedHistory());
    await replaced;
    expect(controller.snapshot().earlierHistory?.beforeEntryId).toBe("u2");
  });

  test("does not apply or retry pending history from the session being left", async () => {
    // Leave the automatic maintenance read pending while switching conversations.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame(start);
    transport.emitFrame(end);
    await waitForCommand(transport, "get_entries");
    const switching = controller.switchSession("/sessions/other.jsonl");
    await answerNextCommand(transport, "switch_session", { cancelled: false });
    respondToNextCommand(transport, "get_entries", compactedHistory());
    await answerNextCommand(transport, "get_state", {
      ...MINIMAL_SESSION_STATE,
      sessionId: "other",
    });
    await answerNextCommand(
      transport,
      "get_entries",
      historyReply({
        messages: [{ role: "user", content: "other conversation", timestamp: 1 }],
      }),
    );
    await switching;

    // The new full load supersedes the stale marker from the old conversation.
    transport.emitFrame({ type: "agent_end" });
    expect(controller.snapshot().entries.map((entry) => entry.id)).toEqual(["entry-0"]);
    expect(controller.snapshot().earlierHistory).toBeUndefined();
    expect(writtenFrames(transport, "get_entries")).toEqual([]);
  });
});

describe("side questions", () => {
  // The session and revision the composer of a freshly connected harness shows.
  const SHOWN = { sessionId: "s1", revision: 0 };

  test("a follow-up is sent to omp, answered, and leaves the popup as it was", async () => {
    const { controller, transport } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));
    transport.emitFrame({ type: "btw_record", record: btwTopic({ id: "topic-1" }) });

    const handled = controller.handleIntent({
      kind: "btw",
      requestId: "r1",
      question: "What is this?",
      recordId: "topic-1",
      ...SHOWN,
    });
    await waitForCommand(transport, "btw");
    expect(requireWrittenFrame(transport, "btw")).toMatchObject({
      type: "btw",
      question: "What is this?",
      recordId: "topic-1",
    });
    // omp decides from its own `btw.inject` setting.
    expect(requireWrittenFrame(transport, "btw")).not.toHaveProperty("inject");
    respondToNextCommand(transport, "btw", { record: btwTopic({ id: "topic-1" }) });
    await handled;

    expect(outbound).toEqual([{ kind: "btwStarted", requestId: "r1" }]);
    expect(controller.snapshot().btwOpenTopicId).toBeUndefined();
  });

  test("a drafted prompt is sent as text, even a continue shortcut, and a second click is refused", async () => {
    // The open topic's answer drafted `c`, which omp's continue shortcut would swallow.
    const { controller, transport } = await connectedHarness(undefined, {
      ...MINIMAL_SESSION_STATE,
      continueShortcuts: ["c"],
    });
    transport.emitFrame({ type: "btw_record", record: btwTopic({ answer: "<inject>c</inject>" }) });
    await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: "topic-1" });
    const send = { kind: "sendBtwPrompt", recordId: "topic-1", turn: 0, ...SHOWN } as const;

    // The first click closes the topic at once, so a second click before the webview hears of it sends nothing.
    const sent = controller.handleIntent(send);
    expect(controller.snapshot().btwOpenTopicId).toBeUndefined();
    await controller.handleIntent(send);
    await waitForCommand(transport, "prompt");
    expect(writtenFrames(transport, "prompt")).toMatchObject([{ type: "prompt", message: "c" }]);
    await answerNextCommand(transport, "prompt", undefined);
    await sent;
  });

  test("an empty steering block sends the question itself", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({
      type: "btw_record",
      record: btwTopic({ question: "Use tabs, not spaces", answer: "<inject/>" }),
    });
    await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: "topic-1" });

    // The host resolves the prompt from its own copy of the topic.
    const sent = controller.handleIntent({
      kind: "sendBtwPrompt",
      recordId: "topic-1",
      turn: 0,
      ...SHOWN,
    });
    await waitForCommand(transport, "prompt");
    expect(writtenFrames(transport, "prompt")).toMatchObject([
      { type: "prompt", message: "Use tabs, not spaces" },
    ]);
    await answerNextCommand(transport, "prompt", undefined);
    await sent;
  });

  test("a drafted prompt from a stale view, an unfinished turn or a command is not sent", async () => {
    const { controller, transport } = await connectedHarness();
    const open = async (answer: string, patch: Partial<BtwTopic> = {}) => {
      transport.emitFrame({ type: "btw_record", record: btwTopic({ answer, ...patch }) });
      await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: "topic-1" });
    };
    const send = (patch: object = {}) =>
      controller.handleIntent({
        kind: "sendBtwPrompt",
        recordId: "topic-1",
        turn: 0,
        ...SHOWN,
        ...patch,
      });

    // A view of another session or revision, an older turn, or a closed popup.
    await open("<inject>run the tests</inject>");
    await send({ sessionId: "other" });
    await send({ revision: 1 });
    await send({ turn: 1 });
    await controller.handleIntent({ kind: "setBtwOpenTopic" });
    await send();

    // A turn still answering, and prompts omp would run as a command.
    await open("<inject>run the tests</inject>", { status: "running" });
    await send();
    await open("<inject>/session delete</inject>");
    await send();
    await open("<inject>Check with /skill:review first</inject>");
    await send();

    expect(writtenFrames(transport, "prompt")).toEqual([]);
    expect(controller.snapshot().btwOpenTopicId).toBe("topic-1");
  });

  test("a new topic is asked without a topic id and its popup opens before the reply", async () => {
    const { controller, transport } = await connectedHarness();
    const order: string[] = [];
    controller.onDelta((delta) => order.push(delta.kind));
    controller.onOutboundMessage((message) => order.push(message.kind));

    const handled = controller.handleIntent({
      kind: "btw",
      requestId: "r1",
      question: "Hi",
      ...SHOWN,
    });
    await waitForCommand(transport, "btw");
    expect("recordId" in requireWrittenFrame(transport, "btw")).toBe(false);
    // omp writes the topic's first record before it answers the request.
    transport.emitFrame({ type: "btw_record", record: btwTopic({ status: "running" }) });
    respondToNextCommand(transport, "btw", { record: btwTopic({ status: "running" }) });
    await handled;

    expect(controller.snapshot().btwOpenTopicId).toBe("topic-1");
    expect(order).toEqual(["btwTopic", "btwOpenTopic", "btwStarted"]);
  });

  test("the popup opens and closes on request, only for a known topic, without reaching omp", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    transport.emitFrame({ type: "btw_record", record: btwTopic() });

    await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: "missing" });
    await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: 1 as never });
    expect(controller.snapshot().btwOpenTopicId).toBeUndefined();
    await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: "topic-1" });
    expect(controller.snapshot().btwOpenTopicId).toBe("topic-1");
    await controller.handleIntent({ kind: "setBtwOpenTopic" });

    expect(controller.snapshot().btwOpenTopicId).toBeUndefined();
    expect(deltas.filter((delta) => delta.kind === "btwOpenTopic")).toEqual([
      { kind: "btwOpenTopic", value: "topic-1" },
      { kind: "btwOpenTopic", value: undefined },
    ]);
    expect(transport.written).toEqual([]);
  });

  test("opening a subagent closes the popup", async () => {
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "btw_record", record: btwTopic() });
    await controller.handleIntent({ kind: "setBtwOpenTopic", recordId: "topic-1" });

    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });

    expect(controller.snapshot().subagentView?.path).toEqual(["Explore"]);
    expect(controller.snapshot().btwOpenTopicId).toBeUndefined();
    controller.dispose();
  });

  test("a new topic accepted after a subagent opened keeps its popup closed", async () => {
    const { controller, transport } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    // The user opens a subagent while omp has not yet answered a new side question.
    const handled = controller.handleIntent({
      kind: "btw",
      requestId: "r1",
      question: "Hi",
      ...SHOWN,
    });
    await waitForCommand(transport, "btw");
    await controller.handleIntent({ kind: "openSubagent", id: "Explore", path: [], revision: 0 });
    transport.emitFrame({ type: "btw_record", record: btwTopic({ status: "running" }) });
    respondToNextCommand(transport, "btw", { record: btwTopic({ status: "running" }) });
    await handled;

    // The question still started, but the subagent view stays without a popup.
    expect(outbound).toEqual([{ kind: "btwStarted", requestId: "r1" }]);
    expect(controller.snapshot().subagentView?.path).toEqual(["Explore"]);
    expect(controller.snapshot().btwOpenTopicId).toBeUndefined();
    controller.dispose();
  });

  test("a failed question is shown and fails the request", async () => {
    const { controller, transport, notifier } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    const handled = controller.handleIntent({
      kind: "btw",
      requestId: "r1",
      question: "Hi",
      ...SHOWN,
    });
    await waitForCommand(transport, "btw");
    respondToNextCommand(transport, "btw", "A /btw question is still running", false);
    await handled;

    expect(notifier.errors).toEqual(["Side question failed: A /btw question is still running"]);
    expect(outbound).toEqual([{ kind: "requestFailed", requestId: "r1" }]);
  });

  test("a blank or malformed question never reaches omp", async () => {
    const { controller, transport, notifier } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    await controller.handleIntent({ kind: "btw", requestId: "r1", question: "  \n ", ...SHOWN });
    await controller.handleIntent({
      kind: "btw",
      requestId: "r2",
      question: "Hi",
      recordId: 1 as never,
      ...SHOWN,
    });
    await controller.handleIntent({
      kind: "btw",
      requestId: "r3",
      question: "Hi",
      sessionId: undefined as never,
      revision: 0,
    });
    await controller.handleIntent({
      kind: "btw",
      requestId: "r4",
      question: "Hi",
      sessionId: "s1",
      revision: "0" as never,
    });

    expect(transport.written).toEqual([]);
    expect(notifier.errors).toHaveLength(4);
    expect(outbound).toEqual([
      { kind: "requestFailed", requestId: "r1" },
      { kind: "requestFailed", requestId: "r2" },
      { kind: "requestFailed", requestId: "r3" },
      { kind: "requestFailed", requestId: "r4" },
    ]);
  });

  test("a question sent while omp decides a session change is refused before it reaches omp", async () => {
    const { controller, transport, notifier } = await connectedHarness();
    const outbound: ConversationMessage[] = [];
    controller.onOutboundMessage((message) => outbound.push(message));

    // omp holds the switch reply, so the old session and revision are still on screen.
    const switching = controller.switchSession("/other.jsonl");
    await waitForCommand(transport, "switch_session");
    expect(controller.snapshot().conversationRevision).toBe(SHOWN.revision);
    expect(controller.snapshot().sessionState?.sessionId).toBe(SHOWN.sessionId);
    expect(controller.snapshot().connectionState).toBe("changing-session");
    await controller.handleIntent({ kind: "btw", requestId: "r1", question: "Hi", ...SHOWN });

    expect(writtenFrames(transport, "btw")).toEqual([]);
    expect(outbound).toEqual([{ kind: "requestFailed", requestId: "r1" }]);
    expect(notifier.warnings).toEqual(["Side question not sent: the session changed."]);

    // omp answers the switch only now.
    await answerNextCommand(transport, "switch_session", { cancelled: true });
    expect(await switching).toBe(false);
    controller.dispose();
  });

  for (const [name, stale] of [
    ["session", { sessionId: "other" }],
    ["conversation revision", { revision: 1 }],
  ] as const) {
    test(`a question naming another ${name} is refused before it reaches omp`, async () => {
      const { controller, transport, notifier } = await connectedHarness();
      const outbound: ConversationMessage[] = [];
      controller.onOutboundMessage((message) => outbound.push(message));

      await controller.handleIntent({
        kind: "btw",
        requestId: "r1",
        question: "Hi",
        ...SHOWN,
        ...stale,
      });

      expect(transport.written).toEqual([]);
      expect(outbound).toEqual([{ kind: "requestFailed", requestId: "r1" }]);
      expect(notifier.warnings).toEqual(["Side question not sent: the session changed."]);
    });
  }

  test("cancelling stops the topic's question and never aborts the main turn", async () => {
    const { controller, transport } = await connectedHarness();

    const handled = controller.handleIntent({ kind: "btwCancel", recordId: "topic-1" });
    await waitForCommand(transport, "btw_cancel");
    expect(requireWrittenFrame(transport, "btw_cancel")).toMatchObject({ recordId: "topic-1" });
    respondToNextCommand(transport, "btw_cancel", { cancelled: true });
    await handled;

    expect(transport.written).toEqual([]);
  });

  test("a cancel without a topic id is ignored", async () => {
    const { controller, transport } = await connectedHarness();

    await controller.handleIntent({ kind: "btwCancel", recordId: "" });

    expect(transport.written).toEqual([]);
  });

  test("side-question frames reach the snapshot without touching the transcript", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));

    transport.emitFrame({
      type: "btw_record",
      record: btwTopic({ status: "running", answer: "" }),
    });
    transport.emitFrame({ type: "btw_delta", recordId: "topic-1", delta: "Hi" });

    const snapshot = controller.snapshot();
    expect(snapshot.btwTopics).toEqual([btwTopic({ status: "running", answer: "Hi" })]);
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.isStreaming).toBe(false);
    expect(snapshot.streamingMessage).toBeUndefined();
    expect(deltas.every((delta) => delta.kind === "btwTopic")).toBe(true);
  });

  test("streaming into one topic publishes only that topic, never the others", async () => {
    const { controller, transport } = await connectedHarness();
    vi.useFakeTimers();
    try {
      transport.emitFrame({ type: "btw_record", record: btwTopic({ id: "old", createdAt: 0 }) });
      transport.emitFrame({
        type: "btw_record",
        record: btwTopic({ status: "running", answer: "" }),
      });
      vi.advanceTimersByTime(30);
      const deltas: HostDelta[] = [];
      controller.onDelta((delta) => deltas.push(delta));

      transport.emitFrame({ type: "btw_delta", recordId: "topic-1", delta: "H" });
      transport.emitFrame({ type: "btw_delta", recordId: "topic-1", delta: "i" });
      vi.advanceTimersByTime(30);

      expect(deltas).toEqual([
        { kind: "btwTopic", value: btwTopic({ status: "running", answer: "Hi" }) },
      ]);
    } finally {
      controller.dispose();
      vi.useRealTimers();
    }
  });

  test("a CLI exit interrupts a running question and keeps its partial answer", async () => {
    const { controller, transport } = await connectedHarness();
    const deltas: HostDelta[] = [];
    controller.onDelta((delta) => deltas.push(delta));
    transport.emitFrame({
      type: "btw_record",
      record: btwTopic({ status: "running", answer: "" }),
    });
    transport.emitFrame({ type: "btw_delta", recordId: "topic-1", delta: "Partial" });

    transport.emitExit(1, "");

    const interrupted = { answer: "Partial", status: "interrupted" };
    expect(controller.snapshot().btwTopics).toMatchObject([interrupted]);
    // The held streaming update was dropped, so the full list carries the final state.
    expect(deltas.findLast((delta) => delta.kind.startsWith("btwTopic"))).toMatchObject({
      kind: "btwTopics",
      value: [interrupted],
    });
    controller.dispose();
  });
});

describe("dictation", () => {
  test("a start is ignored while the agent runs", async () => {
    // Arrange: a turn in flight.
    const { controller, transport } = await connectedHarness();
    transport.emitFrame({ type: "agent_start" });

    // Act: the view asks to dictate.
    await controller.handleIntent({ kind: "startDictation" });

    // Assert: omp was not asked and the draft stays unlocked.
    expect(transport.written).toEqual([]);
    expect(controller.snapshot().dictation).toBeUndefined();
    controller.dispose();
  });

  test("a CLI exit unlocks a capture omp can no longer end", async () => {
    // Arrange: a capture omp is starting.
    const { controller, transport } = await connectedHarness();
    void controller.handleIntent({ kind: "startDictation" });
    await waitForCommand(transport, "dictation_start");
    expect(controller.snapshot().dictation?.state).toBe("starting");

    // Act: omp exits before it records.
    transport.emitExit(1, "");

    // Assert: no capture is left.
    expect(controller.snapshot().dictation).toBeUndefined();
    controller.dispose();
  });

  test("an accepted session change drops a final text the old composer never took", async () => {
    // Arrange: a capture ended with text the composer has not acknowledged.
    const { controller, transport } = await connectedHarness();
    const started = controller.handleIntent({ kind: "startDictation" });
    await waitForCommand(transport, "dictation_start");
    const { captureId } = requireWrittenFrame<{ captureId: string }>(transport, "dictation_start");
    respondToNextCommand(transport, "dictation_start", undefined);
    await started;
    transport.emitFrame({ type: "dictation_end", captureId, text: "for the old session" });
    expect(controller.snapshot().dictation?.state).toBe("ended");

    // Act: omp switches session.
    const switching = controller.switchSession("/other.jsonl");
    await answerNextCommand(transport, "switch_session", { cancelled: false });
    await answerNextCommand(transport, "get_state", MINIMAL_SESSION_STATE);
    await answerNextCommand(transport, "get_entries", historyReply({ messages: [] }));
    await switching;

    // Assert: the next conversation's composer receives nothing.
    expect(controller.snapshot().dictation).toBeUndefined();
    controller.dispose();
  });

  test("a move in the tree is refused while omp records, because omp keeps the microphone open", async () => {
    // Arrange: a capture omp is starting.
    const { controller, transport } = await connectedHarness();
    void controller.handleIntent({ kind: "startDictation" });
    await waitForCommand(transport, "dictation_start");
    transport.written = [];

    // Act and assert: the move is refused before omp is asked, and the capture goes on.
    await expect(controller.navigateTree("session-1", "entry-1")).rejects.toThrow(
      "Stop dictation before moving to another message.",
    );
    expect(transport.written).toEqual([]);
    expect(controller.snapshot().dictation?.state).toBe("starting");
    controller.dispose();
  });

  test("closing the conversation while the model loads shows no microphone failure", async () => {
    // Arrange: a capture omp is starting.
    const { controller, transport, notifier } = await connectedHarness();
    const started = controller.handleIntent({ kind: "startDictation" });
    await waitForCommand(transport, "dictation_start");

    // Act: the conversation closes, then the pending start fails.
    controller.dispose();
    respondToNextCommand(transport, "dictation_start", "client disposed", false);
    await started;

    // Assert: nothing was shown.
    expect(notifier.errors).toEqual([]);
  });
});

/**
 * Builds an assistant message with Task calls in invocation order.
 *
 * @param callIds the Task tool call ids
 * @returns a synthetic assistant message
 */
function taskCallMessage(...callIds: string[]): Record<string, unknown> {
  return {
    role: "assistant",
    content: callIds.map((id) => ({
      type: "toolCall",
      id,
      name: "task",
      arguments: { task: id },
    })),
    timestamp: 1,
  };
}

/**
 * Builds a saved Task result for the supplied workers.
 *
 * @param callId the parent Task tool call id
 * @param workers worker ids and their spawn indexes
 * @returns a synthetic tool-result message
 */
function taskResultMessage(
  callId: string,
  workers: readonly { id: string; index: number; agent?: string }[],
): Record<string, unknown> {
  return {
    role: "toolResult",
    toolName: "task",
    toolCallId: callId,
    content: [],
    timestamp: 2,
    details: {
      progress: [],
      results: workers.map((worker) => ({
        ...worker,
        agent: worker.agent ?? "scout",
        exitCode: 0,
      })),
    },
  };
}

/**
 * A scripted get_entries reply.
 */
interface HistoryReply {
  entries: unknown[];
  leafId: string | null;
}

/**
 * Connects a controller to a scripted history and live registry.
 *
 * @param reply the get_entries reply
 * @param subagents the live worker registry
 * @returns the connected harness
 */
async function connectedWithHistory(
  reply: HistoryReply,
  subagents: object[] = [],
): Promise<Harness> {
  const harness = buildHarness();
  driveHandshake(harness.transport);
  const connecting = harness.controller.connect();
  await answerNextCommand(harness.transport, "get_state", MINIMAL_SESSION_STATE);
  await answerNextCommand(harness.transport, "get_entries", reply);
  await answerNextCommand(harness.transport, "set_host_tools", { toolNames: [] });
  await answerNextCommand(harness.transport, "set_host_uri_schemes", { schemes: [] });
  await answerNextCommand(harness.transport, "set_subagent_subscription", { level: "progress" });
  await answerNextCommand(harness.transport, "get_subagents", { subagents });
  await connecting;
  harness.transport.written = [];

  return harness;
}

/**
 * Reads the launch ranks exposed to the webview.
 *
 * @param controller the controller whose snapshot is inspected
 * @returns worker ids mapped to their launch ranks
 */
function taskLaunchRanks(controller: SessionController): Record<string, number | undefined> {
  return Object.fromEntries(
    controller.snapshot().subagents.map((worker) => [worker.id, worker.launchRank]),
  );
}

/**
 * Puts a compaction between hidden and visible synthetic messages.
 *
 * @param messages the messages in conversation order
 * @param hiddenCount the number of messages hidden before the compaction
 * @returns a compacted get_entries reply
 */
function compactedTaskHistory(messages: readonly unknown[], hiddenCount: number): HistoryReply {
  const entries = messages.map((message, index) => ({
    type: "message",
    id: `entry-${index}`,
    parentId: index === 0 ? null : `entry-${index - 1}`,
    timestamp: new Date(index).toISOString(),
    message,
  }));
  const visible = entries.slice(hiddenCount).map((entry, index) => ({
    ...entry,
    parentId: index === 0 ? "compact" : `entry-${hiddenCount + index - 1}`,
  }));
  const compacted = [
    ...entries.slice(0, hiddenCount),
    {
      type: "compaction",
      id: "compact",
      parentId: `entry-${hiddenCount - 1}`,
      timestamp: new Date(hiddenCount).toISOString(),
      summary: "summary",
      firstKeptEntryId: `entry-${hiddenCount}`,
      tokensBefore: 1,
    },
    ...visible,
  ];

  return historyReply({ entries: compacted, leafId: `entry-${messages.length - 1}` });
}

describe("SessionController — subagent launch ranks", () => {
  const messages = [
    taskCallMessage("A", "B"),
    taskCallMessage("C"),
    taskResultMessage("C", [{ id: "tango", index: 0 }]),
    taskResultMessage("A", [
      { id: "zebra", index: 0 },
      { id: "alpha", index: 1 },
    ]),
    taskResultMessage("B", [{ id: "middle", index: 0 }]),
  ];
  const expected = { zebra: 0, alpha: 0, middle: 1, tango: 2 };

  test("uses Task invocation order rather than completion order live and after restore", async () => {
    // Arrange the same synthetic conversation live and in persisted history.
    const live = await connectedHarness();
    for (const message of messages) {
      live.transport.emitFrame({ type: "message_end", message });
    }
    const restored = await connectedWithHistory(historyReply({ messages }));

    // A and B share a message; C's earlier completion must not change their ranks.
    expect(taskLaunchRanks(live.controller)).toEqual({ zebra: 0, alpha: 0, middle: 1, tango: 2 });
    expect(taskLaunchRanks(restored.controller)).toEqual(expected);
  });

  test("keeps ranks from hidden history when a compacted transcript is collapsed", async () => {
    const hidden = [
      taskCallMessage("A", "B"),
      taskResultMessage("A", [
        { id: "zebra", index: 0 },
        { id: "alpha", index: 1 },
      ]),
      taskResultMessage("B", [{ id: "middle", index: 0 }]),
    ];
    const visible = [taskCallMessage("C"), taskResultMessage("C", [{ id: "tango", index: 0 }])];
    const { controller } = await connectedWithHistory(
      compactedTaskHistory([...hidden, ...visible], hidden.length),
    );

    // The hidden A/B calls still determine ranks even though their rows are collapsed.
    expect(controller.snapshot().earlierHistory?.expanded).toBe(false);
    expect(taskLaunchRanks(controller)).toEqual({ zebra: 0, alpha: 0, middle: 1, tango: 2 });
  });

  test("keeps nested workers in their own launch scope when parent history is missing", async () => {
    const { controller } = await connectedWithHistory(
      historyReply({
        messages: [
          taskCallMessage("parent-call"),
          taskResultMessage("parent-call", [{ id: "Explore", index: 0 }]),
        ],
      }),
      [
        { id: "Explore", index: 0, agent: "scout", status: "completed" },
        {
          id: "Explore.Deep",
          index: 0,
          agent: "scout",
          status: "completed",
          parentToolCallId: "nested-call",
          launchRank: 4,
        },
      ],
    );

    // The main invocation cannot rank a child whose own parent history is unavailable.
    expect(taskLaunchRanks(controller)).toEqual({ Explore: 0, "Explore.Deep": undefined });
  });

  test("uses registry ids rather than duplicate, empty, or Unicode agent names", async () => {
    const { controller } = await connectedWithHistory(
      historyReply({
        messages: [
          taskCallMessage("first", "second", "third", "fourth"),
          taskResultMessage("first", [{ id: "worker-a", index: 0, agent: "scout" }]),
          taskResultMessage("second", [{ id: "worker-b", index: 0, agent: "scout" }]),
          taskResultMessage("third", [{ id: "worker-c", index: 0, agent: "" }]),
          taskResultMessage("fourth", [{ id: "worker-d", index: 0, agent: "🚀" }]),
        ],
      }),
    );

    // Distinct registry ids remain distinct when display names collide or are unusual.
    expect(taskLaunchRanks(controller)).toEqual({
      "worker-a": 0,
      "worker-b": 1,
      "worker-c": 2,
      "worker-d": 3,
    });
    expect(controller.snapshot().subagents.map(({ id, agent }) => ({ id, agent }))).toEqual([
      { id: "worker-a", agent: "scout" },
      { id: "worker-b", agent: "scout" },
      { id: "worker-c", agent: "" },
      { id: "worker-d", agent: "🚀" },
    ]);
  });
});
