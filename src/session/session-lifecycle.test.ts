// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, spyOn, test } from "bun:test";
import { fakeLogger } from "../../test/fakes/logger";
import { btwTopic, settledSession } from "../../test/fixtures/host-state";
import { RpcCommandError } from "../protocol/errors";
import type { HostDelta } from "../protocol/host-state";
import { ApprovalRouter } from "./approval-router";
import { BtwStore } from "./btw-store";
import { PendingRequests } from "./pending-requests";
import { PromptQueue } from "./prompt-queue";
import { SessionCommands } from "./session-commands";
import { SessionLifecycle } from "./session-lifecycle";
import { StatePublisher } from "./state-publisher";
import { SubagentStore } from "./subagent-store";
import { TranscriptStore } from "./transcript-store";

/**
 * Builds a lifecycle owner whose collaborators are inert fakes.
 *
 * @param responses canned replies keyed by command type
 * @returns the lifecycle owner, its published deltas, session state owner, and transcript
 */
function buildLifecycle(responses: Record<string, unknown>) {
  const deltas: HostDelta[] = [];
  // Counts how often the open subagent view is closed.
  const viewCloses = { count: 0 };
  // Counts how often the transcript is rebuilt.
  const rehydrations = { count: 0 };
  const transcript = new TranscriptStore();
  const publisher = new StatePublisher();
  const send = async (command: { type: string }) => {
    const response = responses[command.type];
    if (response instanceof Error) {
      throw response;
    }

    // An omp with no saved side questions answers with an empty list.
    return response ?? (command.type === "get_btw_history" ? { records: [] } : {});
  };
  const commands = new SessionCommands(
    { send } as never,
    () => false,
    (delta) => deltas.push(delta),
    async () => {},
  );
  const queue = new PromptQueue(
    async () => ({ agentInvoked: false }),
    () => false,
    () => false,
    () => true,
    async () => {},
    () => {},
    () => {},
    () => [],
    async () => {},
    () => [],
    async () => true,
    () => undefined,
    () => false,
  );
  const router = {
    interrupt: () => {},
    clearStreaming: () => {},
    isStreaming: () => false,
    widgets: () => [],
    dropWidgets: () => {},
  } as never;
  const subagents = new SubagentStore(() => {});
  const logger = fakeLogger();
  const btw = new BtwStore((delta) => deltas.push(delta), logger);
  const pendingRequests = new PendingRequests(
    new ApprovalRouter(),
    () => {},
    () => {},
    () => {},
  );
  const lifecycle = new SessionLifecycle(
    { send, sendResponse: () => {} } as never,
    {
      definitions: () => [],
      handle: async () => ({ content: [] }),
    } as never,
    { schemes: () => [], handle: async () => ({ type: "host_uri_result" }) } as never,
    transcript,
    publisher,
    queue,
    router,
    commands,
    subagents,
    btw,
    pendingRequests,
    async () => {
      rehydrations.count++;
    },
    () => false,
    () => viewCloses.count++,
    (delta) => deltas.push(delta),
    { workingFolder: "/workspace", all: () => [] },
    logger,
  );

  return {
    lifecycle,
    deltas,
    commands,
    transcript,
    viewCloses,
    btw,
    queue,
    rehydrations,
    warnings: logger.warnings,
  };
}

test("a cancelled session change leaves the original conversation usable", async () => {
  const { lifecycle, viewCloses } = buildLifecycle({ switch_session: { cancelled: true } });

  expect(await lifecycle.switchSession("/sessions/other.jsonl")).toBe(false);
  expect(lifecycle.connectionState).toBe("ready");
  expect(lifecycle.connectionError).toBeUndefined();
  expect(viewCloses.count).toBe(0);
});

test("a session change reports itself instead of connection progress", async () => {
  const { lifecycle, deltas, viewCloses } = buildLifecycle({ new_session: {} });

  expect(await lifecycle.newSession()).toBe(true);
  expect(
    deltas.flatMap((delta) => (delta.kind === "connectionState" ? [delta.value] : [])),
  ).toEqual(["changing-session", "ready"]);
  expect(viewCloses.count).toBe(1);
});

test("a timed-out session change marks the displayed conversation uncertain", async () => {
  const timedOut = new RpcCommandError("request_timeout", "timed out");
  const { lifecycle } = buildLifecycle({ switch_session: timedOut });

  await expect(lifecycle.switchSession("/sessions/other.jsonl")).rejects.toThrow("timed out");
  expect(lifecycle.connectionState).toBe("dead");
  expect(lifecycle.connectionError).toMatch(/timed out/i);
});

test("a failed load after the session changed retires the connection", async () => {
  const { lifecycle } = buildLifecycle({ get_state: new Error("boom") });

  await expect(lifecycle.newSession()).rejects.toThrow("boom");
  expect(lifecycle.connectionState).toBe("dead");
  expect(lifecycle.connectionError).toMatch(/could not be loaded/i);
});

test("a switch omp refused for an unavailable model keeps the conversation usable", async () => {
  const { lifecycle } = buildLifecycle({
    switch_session: new RpcCommandError("command_failed", "Could not restore model a/b"),
  });

  await expect(lifecycle.switchSession("/sessions/other.jsonl")).rejects.toThrow("a/b");
  expect(lifecycle.connectionState).toBe("ready");
});

test("a busy refusal keeps the conversation usable", async () => {
  const { lifecycle } = buildLifecycle({
    fork: new RpcCommandError("session_busy", "busy"),
  });

  await expect(lifecycle.forkSession()).rejects.toThrow("busy");
  expect(lifecycle.connectionState).toBe("ready");
});

test("a session change that fails without a refusal code retires the connection", async () => {
  const { lifecycle } = buildLifecycle({
    new_session: new RpcCommandError("command_failed", "disk full"),
  });

  await expect(lifecycle.newSession()).rejects.toThrow("disk full");
  expect(lifecycle.connectionState).toBe("dead");
  expect(lifecycle.connectionError).toMatch(/could not finish the session change/i);
});

test("an inactive session change is rejected before it reaches the CLI", async () => {
  const { lifecycle } = buildLifecycle({});
  lifecycle.handleExit({ code: 1, stderrTail: "" });

  await expect(lifecycle.newSession()).rejects.toThrow(/unavailable/);
});

test("forking switches to the copied session", async () => {
  const sent: string[] = [];
  const responses = new Proxy({ fork: { cancelled: false } } as Record<string, unknown>, {
    get: (target, key: string) => {
      sent.push(key);
      return target[key];
    },
  });
  const { lifecycle } = buildLifecycle(responses);

  expect(await lifecycle.forkSession()).toBe(true);
  expect(sent.slice(0, 2)).toEqual(["fork", "get_state"]);
  expect(lifecycle.connectionState).toBe("ready");
});

for (const { change, state, text } of [
  { change: "switch", state: "lost", text: "launch output" },
  { change: "new", state: "lost", text: "launch output" },
  { change: "clear", state: "lost", text: "launch output" },
  { change: "cancelled switch", state: "running", text: "line 500" },
  { change: "fork", state: "running", text: "line 500" },
] as const) {
  test(`after a ${change}, a call with a known id shows its job as ${state}`, async () => {
    // Arrange: a background job reported output in the session on screen.
    const { lifecycle, transcript } = buildLifecycle({
      switch_session: { cancelled: change === "cancelled switch" },
      clear_context: { droppedCount: 1 },
      get_subagents: { subagents: [] },
    });
    const job = (output: string) => ({
      content: [{ type: "text", text: output }],
      details: { async: { state: "running" } },
    });
    transcript.updateJob("tc1", job("line 500"));

    // Act: the session changes, and the history on screen holds a call with the same id.
    if (change === "fork") {
      await lifecycle.forkSession();
    } else if (change === "new") {
      await lifecycle.newSession();
    } else if (change === "clear") {
      await lifecycle.clearContext();
    } else {
      await lifecycle.switchSession("/sessions/other.jsonl");
    }
    transcript.rehydrate([
      {
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        ...job("launch output"),
        timestamp: 1,
      },
    ]);

    // Assert: only a session that keeps its jobs shows the remembered output.
    expect(transcript.entries).toMatchObject([
      { message: { content: [{ text }], details: { async: { state } } } },
    ]);
  });
}

test("a cancelled fork leaves the session untouched", async () => {
  const { lifecycle } = buildLifecycle({ fork: { cancelled: true } });

  expect(await lifecycle.forkSession()).toBe(false);
  expect(lifecycle.connectionState).toBe("ready");
});

test("a fork is refused while a turn runs", async () => {
  const sent: string[] = [];
  const responses = new Proxy({} as Record<string, unknown>, {
    get: (_target, key: string) => {
      sent.push(key);
      return {};
    },
  });
  const { lifecycle, transcript } = buildLifecycle(responses);
  transcript.streamingMessage = { role: "user", content: "Busy", timestamp: 1 };

  await expect(lifecycle.forkSession()).rejects.toThrow(/before forking/);
  expect(sent).not.toContain("fork");
});

test("a clear is refused while a turn runs", async () => {
  const sent: string[] = [];
  const responses = new Proxy({} as Record<string, unknown>, {
    get: (_target, key: string) => {
      sent.push(key);
      return {};
    },
  });
  const { lifecycle, transcript } = buildLifecycle(responses);
  transcript.streamingMessage = { role: "user", content: "Busy", timestamp: 1 };

  await expect(lifecycle.clearContext()).rejects.toThrow(/before clearing/);
  expect(sent).not.toContain("clear_context");
  expect(lifecycle.connectionState).toBe("ready");
});

/**
 * One branchable user message plus the reply after it, in omp's entry shape.
 *
 * @returns the entries and the active leaf id
 */
function branchHistory() {
  return {
    leafId: "reply",
    entries: [
      {
        type: "message",
        id: "selected",
        parentId: null,
        timestamp: "2026-01-01T00:00:00.000Z",
        message: {
          role: "user",
          content: [
            { type: "text", text: "continue from here" },
            { type: "image", mimeType: "image/png", data: "AAAA" },
            { type: "image", mimeType: "image/png", data: "blob:sha256:missing" },
          ],
          timestamp: 1,
        },
      },
      {
        type: "message",
        id: "reply",
        parentId: "selected",
        timestamp: "2026-01-01T00:00:01.000Z",
        message: { role: "assistant", content: [], timestamp: 2 },
      },
    ],
  };
}

test("rewinding keeps the session and restores the selected message", async () => {
  // The CLI moves its leaf and the session stays the same.
  const { lifecycle, deltas, commands, viewCloses } = buildLifecycle({
    get_entries: branchHistory(),
    navigate_tree: { cancelled: false, editorText: "continue from here" },
  });
  commands.apply(settledSession({ sessionId: "current" }));

  expect(await lifecycle.navigateTree("current", "selected")).toBe(true);

  // Only images whose bytes the CLI resolved come back for editing.
  const restore = deltas.findLast((delta) => delta.kind === "composerRestore");
  expect(restore?.value).toMatchObject({
    sessionId: "current",
    text: "continue from here",
    images: [{ type: "image", mimeType: "image/png", data: "AAAA" }],
  });
  expect(lifecycle.connectionState).toBe("ready");
  expect(viewCloses.count).toBe(1);
});

test("a tree move shows the new path's context usage and todos", async () => {
  // The old path filled the context and has a plan; the new path's state differs in both.
  const fresh = settledSession({
    sessionId: "current",
    contextUsage: { tokens: 10_000, contextWindow: 100_000, percent: 10 },
  });
  const { lifecycle, commands } = buildLifecycle({
    get_entries: branchHistory(),
    navigate_tree: { cancelled: false },
    get_state: fresh,
  });
  commands.apply(
    settledSession({
      sessionId: "current",
      contextUsage: { tokens: 80_000, contextWindow: 100_000, percent: 80 },
      todoPhases: [{ name: "Build", tasks: [{ content: "Implement", status: "in_progress" }] }],
    }),
  );

  // Move to the other path.
  await lifecycle.navigateTree("current", "selected");

  // The session state is the one the CLI reports after the move.
  expect(commands.sessionState?.contextUsage).toEqual(fresh.contextUsage);
  expect(commands.sessionState?.todoPhases).toEqual([]);
});

test("a cancelled rewind leaves the conversation and composer untouched", async () => {
  const { lifecycle, deltas, commands, viewCloses } = buildLifecycle({
    get_entries: branchHistory(),
    navigate_tree: { cancelled: true },
  });
  commands.apply(settledSession({ sessionId: "current" }));

  expect(await lifecycle.navigateTree("current", "selected")).toBe(false);

  expect(deltas.some((delta) => delta.kind === "composerRestore")).toBe(false);
  expect(lifecycle.connectionState).toBe("ready");
  expect(viewCloses.count).toBe(0);
});

test("an entry that is no longer in the session is refused without a navigate_tree", async () => {
  const { lifecycle, commands } = buildLifecycle({
    get_entries: branchHistory(),
    navigate_tree: new Error("must not be sent"),
  });
  commands.apply(settledSession({ sessionId: "current" }));

  await expect(lifecycle.navigateTree("current", "abandoned")).rejects.toThrow(
    /no longer in the session/,
  );
  expect(lifecycle.connectionState).toBe("ready");
});

test("navigating to a non-user entry restores no draft", async () => {
  const { lifecycle, deltas, commands } = buildLifecycle({
    get_entries: branchHistory(),
    navigate_tree: { cancelled: false },
  });
  commands.apply(settledSession({ sessionId: "current" }));

  expect(await lifecycle.navigateTree("current", "reply")).toBe(true);

  expect(deltas.findLast((delta) => delta.kind === "composerRestore")?.value).toBeUndefined();
});

test("a rewind for another session is ignored", async () => {
  const { lifecycle, commands } = buildLifecycle({});
  commands.apply(settledSession({ sessionId: "current" }));

  expect(await lifecycle.navigateTree("other", "selected")).toBe(false);
});

test("a rewind refuses a turn that starts while its draft is being read", async () => {
  // Hold the draft lookup while the CLI begins another turn.
  const history = Promise.withResolvers<unknown>();
  const { lifecycle, commands, transcript } = buildLifecycle({
    get_entries: history.promise,
    navigate_tree: new Error("navigate_tree must not be sent during a running turn"),
  });
  commands.apply(settledSession({ sessionId: "current" }));
  const rewinding = lifecycle.navigateTree("current", "selected");
  transcript.streamingMessage = { role: "user", content: "Another turn", timestamp: 3 };

  // Finish the lookup after the conversation stopped being idle.
  history.resolve(branchHistory());

  // Refusal restores the connection without moving or replacing the live message.
  await expect(rewinding).rejects.toThrow(/Wait for the running turn/);
  expect(lifecycle.connectionState).toBe("ready");
  expect(transcript.streamingMessage).toMatchObject({ content: "Another turn" });
});

test("a navigate_tree timeout retires the connection as uncertain", async () => {
  const timedOut = new RpcCommandError("request_timeout", "timed out");
  const { lifecycle, commands } = buildLifecycle({
    get_entries: branchHistory(),
    navigate_tree: timedOut,
  });
  commands.apply(settledSession({ sessionId: "current" }));

  await expect(lifecycle.navigateTree("current", "selected")).rejects.toBe(timedOut);
  expect(lifecycle.connectionState).toBe("dead");
});

for (const failure of [
  new Error("history unavailable"),
  new RpcCommandError("request_timeout", "history lookup timed out"),
]) {
  test(`a failed rewind preparation restores prompt admission: ${failure.message}`, async () => {
    // A read failure cannot have changed the CLI session.
    const { lifecycle, deltas, commands } = buildLifecycle({ get_entries: failure });
    commands.apply(settledSession({ sessionId: "current" }));

    // Fail preparation before any navigate_tree command can run.
    await expect(lifecycle.navigateTree("current", "selected")).rejects.toBe(failure);

    // Resume the original session without publishing a restored draft.
    expect(lifecycle.connectionState).toBe("ready");
    expect(lifecycle.connectionError).toBeUndefined();
    expect(deltas.some((delta) => delta.kind === "composerRestore")).toBe(false);
  });
}

test("connecting loads the saved side questions before the connection is ready", async () => {
  const saved = btwTopic();
  const { lifecycle, btw } = buildLifecycle({
    get_state: settledSession(),
    get_subagents: { subagents: [] },
    get_btw_history: { records: [saved] },
  });

  await lifecycle.connect();

  expect(btw.snapshot()).toEqual([saved]);
  expect(lifecycle.connectionState).toBe("ready");
});

test("loading side-question history drops malformed records and logs them", async () => {
  const saved = btwTopic();
  const { lifecycle, btw, warnings } = buildLifecycle({
    get_state: settledSession(),
    get_subagents: { subagents: [] },
    get_btw_history: { records: [saved, { id: "bad" }, { ...saved, id: "x", images: "no" }] },
  });

  await lifecycle.connect();

  expect(btw.snapshot()).toEqual([saved]);
  expect(warnings.some((warning) => warning.includes("Dropped 2 malformed"))).toBe(true);
});

test("an accepted session change replaces the side questions with the new session's", async () => {
  const next = btwTopic({ id: "next" });
  const { lifecycle, btw } = buildLifecycle({
    new_session: {},
    get_btw_history: { records: [next] },
  });
  btw.applyRecord(btwTopic({ id: "previous" }));

  await lifecycle.newSession();

  expect(btw.snapshot()).toEqual([next]);
});

test("a cancelled session change keeps the side questions", async () => {
  const { lifecycle, btw } = buildLifecycle({ switch_session: { cancelled: true } });
  btw.applyRecord(btwTopic());

  await lifecycle.switchSession("/sessions/other.jsonl");

  expect(btw.snapshot()).toEqual([btwTopic()]);
});

test("a history read that finishes after its session was left is dropped", async () => {
  // Hold the first history read until a second session change has finished.
  const gate = Promise.withResolvers<void>();
  let reads = 0;
  const responses = new Proxy({ new_session: {} } as Record<string, unknown>, {
    get: (target, key: string) => {
      if (key !== "get_btw_history") {
        return target[key];
      }
      reads += 1;

      return reads === 1
        ? gate.promise.then(() => ({ records: [btwTopic({ id: "old" })] }))
        : { records: [btwTopic({ id: "new" })] };
    },
  });
  const { lifecycle, btw } = buildLifecycle(responses);

  const first = lifecycle.newSession();
  await Bun.sleep(0);
  await lifecycle.newSession();
  gate.resolve();
  await first;

  expect(btw.snapshot().map((topic) => topic.id)).toEqual(["new"]);
});

test("a history read that fails leaves the connection usable and is logged", async () => {
  const { lifecycle, btw, warnings } = buildLifecycle({
    new_session: {},
    get_btw_history: new Error("no history"),
  });

  expect(await lifecycle.newSession()).toBe(true);

  expect(lifecycle.connectionState).toBe("ready");
  expect(btw.snapshot()).toEqual([]);
  expect(warnings).toHaveLength(1);
});

test("clearing keeps mode toggles and side questions and reports the dropped messages", async () => {
  const { lifecycle, commands, btw, transcript, deltas, queue, rehydrations } = buildLifecycle({
    clear_context: { droppedCount: 3 },
    get_subagents: { subagents: [] },
    get_btw_history: { records: [btwTopic()] },
    get_state: settledSession({ computerActive: true }),
  });
  commands.apply(settledSession({ computerActive: true }));
  expect(commands.activeModeToggles).toEqual(["computer"]);
  btw.applyRecord(btwTopic());
  const interrupt = spyOn(queue, "interrupt");

  expect(await lifecycle.clearContext()).toBe(3);

  expect(commands.activeModeToggles).toEqual(["computer"]);
  expect(interrupt).toHaveBeenCalledTimes(1);
  expect(rehydrations.count).toBe(1);
  expect(btw.snapshot()).toEqual([btwTopic()]);
  expect(lifecycle.connectionState).toBe("ready");
  expect(transcript.entries.at(-1)).toMatchObject({
    content: "Context reset — 3 messages dropped; session continues.",
  });
  expect(deltas.at(-2)).toMatchObject({ kind: "entriesAppended" });
});

test("a refused clear leaves the conversation usable", async () => {
  const { lifecycle, transcript } = buildLifecycle({
    clear_context: new RpcCommandError("session_busy", "busy"),
  });

  await expect(lifecycle.clearContext()).rejects.toThrow("busy");

  expect(lifecycle.connectionState).toBe("ready");
  expect(transcript.entries).toEqual([]);
});

test("a clear that times out leaves the conversation uncertain", async () => {
  const { lifecycle } = buildLifecycle({
    clear_context: new RpcCommandError("request_timeout", "slow"),
  });

  await expect(lifecycle.clearContext()).rejects.toThrow("slow");

  expect(lifecycle.connectionState).toBe("dead");
});

test("a clear that fails without a busy code leaves the conversation uncertain", async () => {
  const { lifecycle } = buildLifecycle({
    clear_context: new RpcCommandError("command_failed", "prompt rebuild failed"),
  });

  await expect(lifecycle.clearContext()).rejects.toThrow("prompt rebuild failed");

  expect(lifecycle.connectionState).toBe("dead");
});
