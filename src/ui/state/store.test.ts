// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { readySnapshot, settledSession } from "../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../protocol/host-state";
import type { ImageContent, SessionEntry } from "../../protocol/omp";
import type { ConversationIntent } from "../../protocol/webview-messages";
import { HostStore } from "./store";

const BASE_SNAPSHOT = readySnapshot();

/**
 * Creates a store already holding the base snapshot.
 *
 * @returns the subscribed store
 */
function storeWithBaseSnapshot(): HostStore {
  // Deliver the snapshot the way the host does on attach.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });

  return store;
}

describe("HostStore editor context", () => {
  test("retains context until a composer subscribes and never replays consumed context", () => {
    // Create a store with queued context chips.
    const store = new HostStore();
    const first = { kind: "openedFile", path: "one.ts" } as const;
    const second = { kind: "selection", path: "two.ts", startLine: 1, endLine: 2 } as const;
    const received: unknown[] = [];
    store.handleMessage({ kind: "addContextChip", chip: first });
    store.handleMessage({ kind: "addContextChip", chip: second });
    const unsubscribe = store.onContextChip((chip) => received.push(chip));
    expect(received).toEqual([first, second]);
    unsubscribe();

    const next: unknown[] = [];
    store.onContextChip((chip) => next.push(chip));
    expect(next).toEqual([]);
    store.handleMessage({ kind: "addContextChip", chip: first });
    expect(next).toEqual([first]);
  });
});

describe("HostStore.handleMessage — snapshot", () => {
  test("a snapshot message fully replaces prior state", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    expect(store.getSnapshot()).toEqual(BASE_SNAPSHOT);

    const secondSnapshot: HostSnapshot = {
      ...BASE_SNAPSHOT,
      connectionState: "streaming",
      isStreaming: true,
    };
    store.handleMessage({ kind: "snapshot", state: secondSnapshot });
    expect(store.getSnapshot()).toEqual(secondSnapshot);
  });

  test("notifies subscribers on a snapshot message", () => {
    // Subscribe to a fresh store.
    const store = new HostStore();
    let calls = 0;
    store.subscribe(() => {
      calls++;
    });
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    expect(calls).toBe(1);
  });

  test("unsubscribing stops further notifications", () => {
    // Subscribe and retain the unsubscribe callback.
    const store = new HostStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls++;
    });
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    unsubscribe();
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    expect(calls).toBe(1);
  });
});

describe("HostStore.handleMessage — delta before any snapshot", () => {
  test("a delta arriving before any snapshot is dropped, not guessed at", () => {
    // Create a store without a snapshot.
    const store = new HostStore();
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    expect(store.getSnapshot()).toBeUndefined();
  });

  test("does not notify subscribers when a delta is dropped", () => {
    // Subscribe to a store without a snapshot.
    const store = new HostStore();
    let calls = 0;
    store.subscribe(() => {
      calls++;
    });
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    expect(calls).toBe(0);
  });
});

describe("HostStore.handleMessage — delta application", () => {
  test("connectionState delta updates only that field", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "dead" } });
    expect(store.getSnapshot()).toMatchObject({ connectionState: "dead", isStreaming: false });
  });

  test("sessionState delta sets the session state", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    const sessionState = { sessionId: "s1" } as any;
    store.handleMessage({ kind: "delta", delta: { kind: "sessionState", value: sessionState } });
    expect(store.getSnapshot()?.sessionState).toEqual(sessionState);
  });

  test("entriesAppended appends rather than replacing existing entries", () => {
    // Start from the base snapshot with two entries.
    const store = storeWithBaseSnapshot();
    const entryA = { type: "message", id: "a", parentId: null, timestamp: "t", message: {} } as any;
    const entryB = { type: "message", id: "b", parentId: null, timestamp: "t", message: {} } as any;

    store.handleMessage({ kind: "delta", delta: { kind: "entriesAppended", entries: [entryA] } });
    store.handleMessage({ kind: "delta", delta: { kind: "entriesAppended", entries: [entryB] } });

    expect(store.getSnapshot()?.entries).toEqual([entryA, entryB]);
  });

  test("entriesReplaced swaps the scrollback instead of appending to it", () => {
    // Start from the base snapshot with transient turn state.
    const store = storeWithBaseSnapshot();
    const old = { type: "message", id: "old", parentId: null, timestamp: "t", message: {} } as any;
    const fresh = {
      type: "message",
      id: "new",
      parentId: null,
      timestamp: "t",
      message: {},
    } as any;
    const streaming = { role: "assistant", content: [], model: "m", timestamp: 1 } as any;
    const tool = { toolCallId: "tc1", name: "glob", args: {} } as any;

    store.handleMessage({ kind: "delta", delta: { kind: "entriesAppended", entries: [old] } });
    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: streaming } });
    store.handleMessage({ kind: "delta", delta: { kind: "activeTools", value: [tool] } });

    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesReplaced", entries: [fresh], branchableEntryIds: [] },
    });

    // The rebuilt transcript is authoritative, and the per-turn state built
    // on the old one cannot survive it.
    expect(store.getSnapshot()?.entries).toEqual([fresh]);
    expect(store.getSnapshot()?.streamingMessage).toBeUndefined();
    expect(store.getSnapshot()?.activeTools).toEqual([]);
  });

  test("streamingMessage delta can set and then clear the streaming message", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    const message = {
      role: "assistant",
      content: [],
      model: "m",
      usage: {} as any,
      stopReason: "stop",
      timestamp: 1,
    } as any;

    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: message } });
    expect(store.getSnapshot()?.streamingMessage).toEqual(message);

    store.handleMessage({ kind: "delta", delta: { kind: "streamingMessage", value: undefined } });
    expect(store.getSnapshot()?.streamingMessage).toBeUndefined();
  });

  test("activeTools delta replaces the whole list", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    const tools = [{ toolCallId: "tc1", name: "bash", args: {} }];
    store.handleMessage({ kind: "delta", delta: { kind: "activeTools", value: tools } });
    expect(store.getSnapshot()?.activeTools).toEqual(tools);
  });

  test("availableCommands delta replaces the whole list", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    const commands = [{ name: "context" }] as any;
    store.handleMessage({ kind: "delta", delta: { kind: "availableCommands", value: commands } });
    expect(store.getSnapshot()?.availableCommands).toEqual(commands);
  });

  test("activeFile delta updates the snapshot's active file", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.handleMessage({
      kind: "delta",
      delta: { kind: "activeFile", value: "src/app.ts", isActiveTabAttachable: true },
    });
    expect(store.getSnapshot()?.activeFile).toBe("src/app.ts");
    store.handleMessage({
      kind: "delta",
      delta: { kind: "activeFile", value: undefined, isActiveTabAttachable: false },
    });
    expect(store.getSnapshot()?.activeFile).toBeUndefined();
  });

  test("requestSessionStats resolves when sessionStats arrives", async () => {
    // Create a store that captures outgoing requests.
    const store = new HostStore();
    // Test hook: sendIntent normally posts to the extension host, which
    // does not exist here — capture instead to recover the internal
    // requestId.
    const sentIntents: Array<{ kind: string; requestId: string }> = [];
    (store as unknown as { sendIntent: (i: never) => void }).sendIntent = (intent) =>
      sentIntents.push(intent);

    const pending = store.requestSessionStats();
    const requestId = sentIntents[0]?.requestId;
    expect(typeof requestId).toBe("string");

    const stats = {
      userMessages: 2,
      assistantMessages: 3,
      toolCalls: 5,
      totalMessages: 7,
      tokens: { input: 100, output: 200, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 300 },
      cost: 0.5,
    };
    store.handleMessage({ kind: "sessionStats", requestId: requestId ?? "", stats });
    expect(await pending).toEqual(stats);
  });

  test("requestBtw names the session and revision on screen and resolves when btwStarted arrives", async () => {
    // Capture the outgoing request to recover its id.
    const store = new HostStore();
    const sent: ConversationIntent[] = [];
    (store as unknown as { sendIntent: (i: ConversationIntent) => void }).sendIntent = (intent) =>
      sent.push(intent);
    store.handleMessage({
      kind: "snapshot",
      state: readySnapshot({ sessionState: settledSession(), conversationRevision: 3 }),
    });

    const pending = store.requestBtw("What is this?", "topic-1");
    const intent = sent[0];
    expect(intent).toMatchObject({
      kind: "btw",
      question: "What is this?",
      recordId: "topic-1",
      sessionId: "session-1",
      revision: 3,
    });
    store.handleMessage({
      kind: "btwStarted",
      requestId: (intent as { requestId: string }).requestId,
    });

    expect(await pending).toBeUndefined();
  });

  test("requestBtw rejects when the host reports a failure", async () => {
    // Capture the outgoing request to recover its id.
    const store = new HostStore();
    const sent: ConversationIntent[] = [];
    (store as unknown as { sendIntent: (i: ConversationIntent) => void }).sendIntent = (intent) =>
      sent.push(intent);

    const pending = store.requestBtw("Hi");
    store.handleMessage({
      kind: "requestFailed",
      requestId: (sent[0] as { requestId: string }).requestId,
    });

    await expect(pending).rejects.toThrow();
    expect("recordId" in (sent[0] as object)).toBe(false);
    // Without a session on screen the question names none, so the host refuses it.
    expect(sent[0]).toMatchObject({ sessionId: "", revision: 0 });
  });

  test("cancelBtw sends the cancel intent for the topic", () => {
    const store = new HostStore();
    const sent: ConversationIntent[] = [];
    (store as unknown as { sendIntent: (i: ConversationIntent) => void }).sendIntent = (intent) =>
      sent.push(intent);

    store.cancelBtw("topic-1");

    expect(sent).toEqual([{ kind: "btwCancel", recordId: "topic-1" }]);
  });

  test("streaming delta toggles isStreaming", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    expect(store.getSnapshot()?.isStreaming).toBe(true);
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: false } });
    expect(store.getSnapshot()?.isStreaming).toBe(false);
  });

  test("a delta never mutates fields it doesn't name", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    const snapshot = store.getSnapshot();
    expect(snapshot?.connectionState).toBe("ready");
    expect(snapshot?.entries).toEqual([]);
    expect(snapshot?.activeTools).toEqual([]);
  });
});

describe("HostStore.sendIntent", () => {
  test("out-of-order host retirements remove only their correlated echoes", () => {
    // Start from the base snapshot with optimistic prompts.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "/advisor status" });
    const commandId = store.getSnapshot()!.entries[0]!.id;
    const image: ImageContent = { type: "image", mimeType: "image/png", data: "next-image" };
    store.sendIntent({ kind: "prompt", text: "Next message", images: [image] });
    const nextId = store.getSnapshot()!.entries.at(-1)!.id;
    store.sendIntent({ kind: "prompt", text: "Still pending" });
    const pendingId = store.getSnapshot()!.entries.at(-1)!.id;
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "entriesAppended",
        entries: [
          {
            type: "message",
            id: "real-next",
            parentId: null,
            timestamp: "t",
            message: {
              role: "user",
              content: [{ type: "text", text: "Next message" }, image],
              timestamp: 1,
            },
          },
        ],
      },
    });
    expect(store.getSnapshot()!.entries.some((entry) => entry.id === nextId)).toBe(true);
    store.handleMessage({ kind: "promptSettled", echoId: nextId });
    expect(store.getSnapshot()!.entries.map((entry) => entry.id)).toEqual([
      "real-next",
      commandId,
      pendingId,
    ]);
    store.handleMessage({ kind: "promptSettled", echoId: commandId });
    expect(store.getSnapshot()!.entries.map((entry) => entry.id)).toEqual(["real-next", pendingId]);
    store.handleMessage({ kind: "promptSettled", echoId: "unknown-command" });
    expect(store.getSnapshot()!.entries.map((entry) => entry.id)).toEqual(["real-next", pendingId]);
  });

  test("a prompt intent appends an optimistic user echo to the rendered entries", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "hello" });
    const entries = store.getSnapshot()?.entries ?? [];
    expect(entries).toHaveLength(1);
    const echo = entries[0];
    if (!echo || echo.type !== "message") {
      throw new Error("expected a message entry");
    }
    expect(echo.id).toMatch(/^echo-/);
    expect(echo.message).toEqual({ role: "user", content: "hello", timestamp: expect.any(Number) });
  });

  test("a prompt with images echoes text plus image parts", () => {
    // Start from the base snapshot with an image prompt.
    const store = storeWithBaseSnapshot();
    const image: ImageContent = { type: "image", data: "abc", mimeType: "image/png" };
    store.sendIntent({ kind: "prompt", text: "look", images: [image] });
    const echo = store.getSnapshot()?.entries[0];
    if (!echo || echo.type !== "message") {
      throw new Error("expected a message entry");
    }
    expect(echo.message).toEqual({
      role: "user",
      content: [{ type: "text", text: "look" }, image],
      timestamp: expect.any(Number),
    });
  });

  test("authoritative content alone cannot retire a pending prompt", () => {
    // Start from the base snapshot with pending echoes.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "first" });
    store.sendIntent({ kind: "prompt", text: "second" });
    const firstId = store.getSnapshot()!.entries[0]!.id;
    const secondId = store.getSnapshot()!.entries[1]!.id;
    expect(store.getSnapshot()?.entries).toHaveLength(2);

    const real: SessionEntry = {
      type: "message",
      id: "real-1",
      parentId: null,
      timestamp: "t",
      message: { role: "user", content: "second", timestamp: 1 },
    };
    store.handleMessage({ kind: "delta", delta: { kind: "entriesAppended", entries: [real] } });
    expect(store.getSnapshot()!.entries.map((entry) => entry.id)).toEqual([
      "real-1",
      firstId,
      secondId,
    ]);
    store.handleMessage({ kind: "promptSettled", echoId: firstId });
    expect(store.getSnapshot()!.entries.map((entry) => entry.id)).toEqual(["real-1", secondId]);
  });

  test("a non-user appended entry does not retire any echo", () => {
    // Start from the base snapshot with an optimistic prompt.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "hello" });
    const assistant: SessionEntry = {
      type: "message",
      id: "a1",
      parentId: null,
      timestamp: "t",
      message: {
        role: "assistant",
        content: [],
        model: "m",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { total: 0 },
        },
        stopReason: "stop",
        timestamp: 1,
      },
    };
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesAppended", entries: [assistant] },
    });
    expect(store.getSnapshot()?.entries).toHaveLength(2);
  });

  test("entriesReplaced clears any uncovered echoes", () => {
    // Start from the base snapshot with an optimistic prompt.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "hello" });
    store.handleMessage({
      kind: "delta",
      delta: { kind: "entriesReplaced", entries: [], branchableEntryIds: [] },
    });
    expect(store.getSnapshot()?.entries).toEqual([]);
  });

  test("incidental deltas (streamingMessage/activeTools/streaming) do not clear echoes", () => {
    // Start from the base snapshot with an optimistic prompt.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "hello" });
    // A running turn emits these while a steer/follow-up is still queued; none
    // of them are authoritative for the transcript, so the echo must survive.
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "streamingMessage",
        value: {
          role: "assistant",
          content: [],
          model: "m",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { total: 0 },
          },
          stopReason: "stop",
          timestamp: 1,
        },
      },
    });
    store.handleMessage({ kind: "delta", delta: { kind: "activeTools", value: [] } });
    const entries = store.getSnapshot()?.entries ?? [];
    expect(entries.filter((e) => e.id.startsWith("echo-"))).toHaveLength(1);
  });

  test("non-prompt intents add no echo", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "abort", path: [] });
    expect(store.getSnapshot()?.entries).toEqual([]);
  });

  test("a queued prompt (streaming, non-steer) skips the transcript echo", () => {
    // Create a streaming store.
    const store = new HostStore();
    store.handleMessage({ kind: "snapshot", state: { ...BASE_SNAPSHOT, isStreaming: true } });
    store.sendIntent({ kind: "prompt", text: "hello" });
    // The follow-up's immediate home is the pending-queue strip, not a bubble.
    expect(store.getSnapshot()?.entries).toEqual([]);
  });

  test("a steer prompt still echoes even while streaming", () => {
    // Create a streaming store.
    const store = new HostStore();
    store.handleMessage({ kind: "snapshot", state: { ...BASE_SNAPSHOT, isStreaming: true } });
    store.sendIntent({ kind: "prompt", text: "redirect", steer: true });
    const entries = store.getSnapshot()?.entries ?? [];
    expect(entries.filter((e) => e.id.startsWith("echo-"))).toHaveLength(1);
  });

  test("steering a queued prompt moves it into the transcript as an optimistic echo", () => {
    // Create a streaming store with a queued prompt.
    const store = new HostStore();
    store.handleMessage({
      kind: "snapshot",
      state: {
        ...BASE_SNAPSHOT,
        isStreaming: true,
        pendingQueue: [{ id: "q1", text: "do it now" }],
      },
    });
    store.sendIntent({ kind: "steerQueuedPrompt", id: "q1" });
    const entries = store.getSnapshot()?.entries ?? [];
    const echo = entries.find((e) => e.id.startsWith("echo-"));
    if (!echo || echo.type !== "message") {
      throw new Error("expected an echoed message entry");
    }
    expect(echo.message).toMatchObject({ role: "user", content: "do it now" });

    // The host removes the queued row and the running turn keeps emitting
    // incidental deltas; neither may clear the steer's echo.
    store.handleMessage({ kind: "delta", delta: { kind: "pendingQueue", value: [] } });
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: false } });
    const afterDeltas = store.getSnapshot()?.entries ?? [];
    expect(afterDeltas.filter((e) => e.id.startsWith("echo-"))).toHaveLength(1);

    // The host pairs authoritative delivery with the submitted prompt, independent of its content.
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "entriesAppended",
        entries: [
          {
            type: "message",
            id: "real-1",
            parentId: null,
            timestamp: "t",
            message: { role: "user", content: "do it now", timestamp: 1 },
          },
        ],
      },
    });
    store.handleMessage({ kind: "promptSettled", echoId: echo.id });
    expect(
      (store.getSnapshot()?.entries ?? []).filter((e) => e.id.startsWith("echo-")),
    ).toHaveLength(0);
  });

  test("a pendingQueue delta replaces the snapshot's queue", () => {
    // Start from the base snapshot.
    const store = storeWithBaseSnapshot();
    store.handleMessage({
      kind: "delta",
      delta: { kind: "pendingQueue", value: [{ id: "q1", text: "one" }] },
    });
    expect(store.getSnapshot()?.pendingQueue).toEqual([{ id: "q1", text: "one" }]);
  });
});

describe("HostStore.requestMentions", () => {
  test("resolves concurrent catalogs by requestId despite reverse delivery", async () => {
    // Create a store that captures mention requests.
    const store = new HostStore();
    const sentIntents: Extract<ConversationIntent, { kind: "requestMentions" }>[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "requestMentions") {
        sentIntents.push(intent);
      }
    };

    const first = store.requestMentions();
    const second = store.requestMentions();

    const [firstRequestId, secondRequestId] = sentIntents.map((intent) => intent.requestId);
    store.handleMessage({
      kind: "mentionResults",
      requestId: secondRequestId!,
      paths: ["newer.ts"],
      maxResults: 1,
    });
    store.handleMessage({
      kind: "mentionResults",
      requestId: firstRequestId!,
      paths: ["older.ts", "also-old.ts"],
      maxResults: 2,
    });

    expect(await first.catalog).toEqual({ paths: ["older.ts", "also-old.ts"], maxResults: 2 });
    expect(await second.catalog).toEqual({ paths: ["newer.ts"], maxResults: 1 });
  });

  test("routes a path validation reply to its pending request", async () => {
    // Capture the outgoing request so its id can be answered.
    const store = new HostStore();
    const sentIntents: Extract<ConversationIntent, { kind: "validateMentionPaths" }>[] = [];
    store.sendIntent = (intent) => {
      if (intent.kind === "validateMentionPaths") {
        sentIntents.push(intent);
      }
    };

    const pending = store.validateMentionPaths(["src/a.ts", "src"]);
    store.handleMessage({
      kind: "mentionPathResults",
      requestId: sentIntents[0]!.requestId,
      paths: ["src/a.ts"],
    });

    expect(await pending).toEqual(["src/a.ts"]);
  });
});

describe("HostStore optimistic view", () => {
  test("unrelated deltas keep pending entries stable until settlement", () => {
    // Start from the base snapshot with an optimistic prompt.
    const store = storeWithBaseSnapshot();
    store.sendIntent({ kind: "prompt", text: "hello" });
    const entries = store.getSnapshot()!.entries;
    store.handleMessage({ kind: "delta", delta: { kind: "streaming", value: true } });
    expect(store.getSnapshot()!.entries).toBe(entries);
    store.handleMessage({ kind: "promptSettled", echoId: entries[0]!.id });
    expect(store.getSnapshot()!.entries).toEqual([]);
  });
});
describe("HostStore request lifecycle", () => {
  test("replacement rejects an outstanding request and ignores its late reply", async () => {
    // Create a store that captures outgoing requests.
    const intents: ConversationIntent[] = [];
    const store = new HostStore((intent) => intents.push(intent));
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    store.sendIntent({ kind: "prompt", text: "pending echo" });
    const pending = store.requestModels();
    const sent = intents.find((intent) => intent.kind === "requestModels");
    if (!sent || sent.kind !== "requestModels") {
      throw new Error("missing model request");
    }
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    expect(store.getSnapshot()?.entries).toEqual([]);
    store.handleMessage({ kind: "modelResults", requestId: sent.requestId, models: [] });
    await expect(pending).rejects.toHaveProperty("name", "AbortError");

    const fresh = store.requestModels();
    const next = intents.at(-1);
    if (!next || next.kind !== "requestModels") {
      throw new Error("missing fresh model request");
    }
    store.handleMessage({ kind: "modelResults", requestId: next.requestId, models: [] });
    expect(await fresh).toEqual([]);
  });

  test("session identity changes retire old queries even when returning to the first session", async () => {
    // Create a store that captures outgoing requests.
    const intents: ConversationIntent[] = [];
    const store = new HostStore((intent) => intents.push(intent));
    // Only session identity matters to this transition.
    const sessionA = { sessionId: "A" } as NonNullable<HostSnapshot["sessionState"]>;
    const sessionB = { sessionId: "B" } as NonNullable<HostSnapshot["sessionState"]>;
    store.handleMessage({ kind: "snapshot", state: { ...BASE_SNAPSHOT, sessionState: sessionA } });
    const old = store.requestSessions();
    const request = intents[0];
    if (!request || request.kind !== "requestSessions") {
      throw new Error("missing session request");
    }
    store.handleMessage({ kind: "delta", delta: { kind: "sessionState", value: sessionB } });
    store.handleMessage({ kind: "delta", delta: { kind: "sessionState", value: sessionA } });
    store.handleMessage({
      kind: "sessionResults",
      requestId: request.requestId,
      sessions: [{ path: "stale" }],
    });
    await expect(old).rejects.toHaveProperty("name", "AbortError");
    const fresh = store.requestSessions();
    const next = intents.at(-1);
    if (!next || next.kind !== "requestSessions") {
      throw new Error("missing fresh session request");
    }
    store.handleMessage({
      kind: "sessionResults",
      requestId: next.requestId,
      sessions: [{ path: "fresh" }],
    });
    expect(await fresh).toEqual([{ path: "fresh" }]);
  });

  test("disconnect rejects pending queries while ready to streaming does not", async () => {
    // Create a store that captures outgoing requests.
    const intents: ConversationIntent[] = [];
    const store = new HostStore((intent) => intents.push(intent));
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    const first = store.requestSessions();
    const sent = intents[0];
    if (!sent || sent.kind !== "requestSessions") {
      throw new Error("missing session request");
    }
    store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "streaming" } });
    store.handleMessage({ kind: "sessionResults", requestId: sent.requestId, sessions: [] });
    expect(await first).toEqual([]);

    const pending = store.requestSessions();
    store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "dead" } });
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
  });

  test("file checks survive a disconnect but not a new snapshot", async () => {
    // The host answers file checks without the CLI, so only a replacement retires them.
    const intents: ConversationIntent[] = [];
    const store = new HostStore((intent) => intents.push(intent));
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    const check = store.validateMentionPaths(["a.ts"]);
    store.handleMessage({ kind: "delta", delta: { kind: "connectionState", value: "dead" } });
    const sent = intents.find((intent) => intent.kind === "validateMentionPaths");
    if (!sent || sent.kind !== "validateMentionPaths") {
      throw new Error("missing file check");
    }
    store.handleMessage({ kind: "mentionPathResults", requestId: sent.requestId, paths: ["a.ts"] });
    expect(await check).toEqual(["a.ts"]);

    // A new snapshot still rejects a pending check.
    const replaced = store.validateMentionPaths(["b.ts"]);
    store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });
    await expect(replaced).rejects.toHaveProperty("name", "AbortError");
  });
});

test("subagent deltas extend the open view and are dropped once it closes", () => {
  // A subagent view is open.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      subagentView: {
        path: ["Explore"],
        available: true,
        entries: [],
        activeTools: [],
        senders: {},
      },
    }),
  });
  const entry: SessionEntry = {
    type: "message",
    id: "sub-1",
    parentId: null,
    timestamp: new Date(1).toISOString(),
    message: { role: "user", content: "From the main agent", timestamp: 1 },
  };

  // An appended entry lands on the rendered transcript together with its sender.
  store.handleMessage({
    kind: "delta",
    delta: {
      kind: "subagentEntriesAppended",
      entries: [entry],
      senders: { "sub-1": "Main agent" },
    },
  });
  expect(store.getSnapshot()?.entries).toEqual([entry]);
  expect(store.getSnapshot()?.subagentView?.senders).toEqual({ "sub-1": "Main agent" });

  // After the view closes, a late delta changes nothing and the main transcript returns.
  store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } });
  store.handleMessage({
    kind: "delta",
    delta: { kind: "subagentEntriesAppended", entries: [entry], senders: {} },
  });
  expect(store.getSnapshot()?.subagentView).toBeUndefined();
  expect(store.getSnapshot()?.entries).toEqual(BASE_SNAPSHOT.entries);
});

test("only a view change the user asked for is announced, before it shows", () => {
  // Record each announcement with the path still on screen.
  const store = storeWithBaseSnapshot();
  const seen: unknown[] = [];
  store.onNavigate((direction) => seen.push([direction, store.viewPath()]));
  const show = (...path: string[]) =>
    store.handleMessage({
      kind: "delta",
      delta: {
        kind: "subagentView",
        value: path.length
          ? { path, available: true, entries: [], activeTools: [], senders: {} }
          : undefined,
      },
    });
  const open = () => store.sendIntent({ kind: "openSubagent", id: "A", path: [], revision: 0 });
  const back = () => store.sendIntent({ kind: "closeSubagent", path: ["A"], revision: 0 });

  // Opening, its later reload, and going back.
  open();
  show("A");
  show("A");
  back();
  show();
  expect(seen).toEqual([
    ["open", []],
    ["back", ["A"]],
  ]);

  // A refused open, a view the host changes by itself, and a session change while a back waits.
  open();
  show();
  show("A");
  show();
  show("A");
  back();
  store.handleMessage({ kind: "delta", delta: { kind: "conversationRevision", value: 1 } });
  show();
  expect(seen).toHaveLength(2);
});

test("a subagent view does not show the main run's advisor review pause", () => {
  // The main run is paused for advisor review while a subagent view is open.
  const store = new HostStore();
  store.handleMessage({
    kind: "snapshot",
    state: readySnapshot({
      advisorWait: ["security"],
      subagentView: {
        path: ["Explore"],
        available: true,
        entries: [],
        activeTools: [],
        senders: {},
      },
    }),
  });
  expect(store.getSnapshot()?.advisorWait).toBeUndefined();

  // Closing the view shows the main run's pause again.
  store.handleMessage({ kind: "delta", delta: { kind: "subagentView", value: undefined } });
  expect(store.getSnapshot()?.advisorWait).toEqual(["security"]);
});

test("model lookups reuse the kept catalog and ask again only for a model it lacks", async () => {
  // A connected store whose host answers each catalog request with the current list.
  const luna = {
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    provider: "openai-codex",
    contextWindow: null,
    reasoning: true,
    cost: { input: 0, output: 0 },
  };
  let catalog = [luna];
  let catalogRequests = 0;
  const store: HostStore = new HostStore((intent) => {
    if (intent.kind === "requestModels") {
      catalogRequests++;
      store.handleMessage({ kind: "modelResults", requestId: intent.requestId, models: catalog });
    }
  });
  store.handleMessage({ kind: "snapshot", state: BASE_SNAPSHOT });

  // The first lookup fetches the catalog; a repeat is served from memory.
  expect((await store.findModel("openai-codex", "gpt-6-luna"))?.name).toBe("GPT-6 Luna");
  expect((await store.findModel("openai-codex", "gpt-6-luna"))?.name).toBe("GPT-6 Luna");
  expect(catalogRequests).toBe(1);

  // A model missing from the kept catalog triggers one fresh request.
  catalog = [luna, { ...luna, id: "gpt-6-terra", name: "GPT-6 Terra" }];
  expect((await store.findModel("openai-codex", "gpt-6-terra"))?.name).toBe("GPT-6 Terra");
  expect(catalogRequests).toBe(2);
});
