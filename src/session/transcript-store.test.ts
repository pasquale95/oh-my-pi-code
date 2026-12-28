// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import { renderGuidedGoalInterview } from "@oh-my-pi/pi-coding-agent/goals/guided-interview";
import { describe, expect, test } from "bun:test";
import type { ImageContent } from "../protocol/omp";
import { TranscriptStore, type TranscriptEvent } from "./transcript-store";

/**
 * Partial wire shapes on purpose — the store's adapter tolerates them
 * during conversion; these tests exercise event routing, not
 * message validation, so message literals stay partial.
 */
const msg = (message: object): AgentMessage => message as AgentMessage;

test("advisor notes survive live delivery and history reload without exposing hidden messages", () => {
  const message = {
    role: "custom",
    customType: "advisor",
    display: true,
    content: "<advisory>Check cancellation.</advisory>",
    details: { notes: [{ note: "Check cancellation.", severity: "concern", advisor: "Safety" }] },
    timestamp: 1000,
  };
  const store = new TranscriptStore();
  expect(store.apply({ type: "message_end", message: msg(message) })).toBe(true);
  const live = store.entries[0];
  expect(live).toMatchObject({
    type: "custom_message",
    customType: "advisor",
    content: message.content,
    details: message.details,
    display: true,
  });
  store.rehydrate([message, { ...message, display: false }, { ...message, customType: "unknown" }]);
  expect(store.entries).toEqual([{ ...live!, id: store.entries[0]!.id }]);
});

test("a /guided-goal interview renders as the command, live and rebuilt", () => {
  // omp saves its instructions as the user's message, as plain text or as text parts.
  const text = renderGuidedGoalInterview("improve the tests");
  const command = "/guided-goal improve the tests";
  const contents = [text, [{ type: "text", text }]];
  for (const content of contents) {
    const message = { role: "user", content, timestamp: 1000 };
    const store = new TranscriptStore();
    store.apply({ type: "message_end", message: msg(message) });
    const shown = typeof content === "string" ? command : [{ type: "text", text: command }];
    expect(store.entries).toMatchObject([{ message: { role: "user", content: shown } }]);
    store.rehydrate([message]);
    expect(store.entries).toMatchObject([{ message: { role: "user", content: shown } }]);
  }
});

test("a /btw prompt sent to the main agent renders as a user message", () => {
  const inject = {
    role: "custom",
    customType: "btw-inject",
    display: true,
    attribution: "user",
    content: "Fix the build first.",
    timestamp: 1000,
  };
  const store = new TranscriptStore();
  store.rehydrate([inject, { ...inject, display: false }]);
  expect(store.entries).toMatchObject([
    { type: "message", message: { role: "user", content: "Fix the build first." } },
  ]);
});

test("a reply keeps the moment omp finished it, live and rebuilt", () => {
  // A reply that omp marked as finished.
  const reply = { role: "assistant", content: [], timestamp: 1000, completedAt: 4000 };
  const store = new TranscriptStore();

  // It arrives live.
  store.apply({ type: "message_end", message: msg(reply) });

  // The stored entry keeps the finish time.
  expect(store.entries).toMatchObject([{ message: { completedAt: 4000 } }]);

  // A value of another type is dropped instead of reaching the view.
  store.rehydrate([reply, { ...reply, completedAt: "later" }]);

  // Only the valid finish time survives the rebuild.
  expect(store.entries.map((entry) => entry.type === "message" && entry.message)).toEqual([
    expect.objectContaining({ completedAt: 4000 }),
    expect.not.objectContaining({ completedAt: expect.anything() }),
  ]);
});

describe("TranscriptStore skills", () => {
  const skillRead = (path: string, text: string, isError = false) => ({
    role: "toolResult",
    toolName: "read",
    content: [{ type: "text", text }],
    details: { resolvedPath: path },
    isError,
    timestamp: 1,
  });
  const skillPrompt = (name: string, text: string, attribution: "user" | "agent") => ({
    role: "custom",
    customType: "skill-prompt",
    content: text,
    display: false,
    attribution,
    details: { name },
    timestamp: 1,
  });

  test("counts a successful SKILL.md read with its content, not failed or sub-file reads", () => {
    const store = new TranscriptStore();
    store.apply({ type: "message_end", message: msg(skillRead("/s/a/SKILL.md", "body a")) });
    store.apply({ type: "message_end", message: msg(skillRead("/s/b/SKILL.md", "no", true)) });
    store.apply({ type: "message_end", message: msg(skillRead("/s/c/references/y.md", "no")) });

    expect([...store.skills]).toEqual([["a", "body a"]]);
  });

  test("counts user and agent skill prompts", () => {
    const store = new TranscriptStore();
    store.apply({ type: "message_end", message: msg(skillPrompt("u", "from user", "user")) });
    store.apply({ type: "message_end", message: msg(skillPrompt("g", "from agent", "agent")) });

    expect([...store.skills]).toEqual([
      ["u", "from user"],
      ["g", "from agent"],
    ]);
  });

  test("a repeat load keeps the position and replaces the content", () => {
    const store = new TranscriptStore();
    store.apply({ type: "message_end", message: msg(skillPrompt("a", "v1", "user")) });
    store.apply({ type: "message_end", message: msg(skillPrompt("b", "b1", "user")) });
    store.apply({ type: "message_end", message: msg(skillPrompt("a", "v2", "user")) });

    expect([...store.skills]).toEqual([
      ["a", "v2"],
      ["b", "b1"],
    ]);
  });

  test("rehydrate ignores messages before the context start and drops earlier skills", () => {
    const store = new TranscriptStore();
    store.apply({ type: "message_end", message: msg(skillPrompt("stale", "x", "user")) });

    store.rehydrate(
      [skillPrompt("old", "x", "user"), skillPrompt("new", "y", "user")],
      undefined,
      undefined,
      1,
    );

    expect([...store.skills.keys()]).toEqual(["new"]);
  });
});

describe("TranscriptStore.rehydrate", () => {
  test("adapts a page of AgentMessages into SessionEntry wrappers", () => {
    const store = new TranscriptStore();
    store.rehydrate([
      { role: "user", content: "hi", timestamp: 1000 },
      {
        role: "assistant",
        content: [{ type: "text", text: "hello" }],
        model: "m",
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { total: 0 },
        },
        stopReason: "stop",
        timestamp: 2000,
      },
    ]);

    expect(store.entries).toHaveLength(2);
    expect(store.entries[0]).toMatchObject({
      type: "message",
      parentId: null,
      message: { role: "user", content: "hi" },
    });
    expect(store.entries[1]).toMatchObject({
      type: "message",
      message: { role: "assistant", model: "m" },
    });
  });

  test("turns each compaction into a card carrying its summary and method between the messages around it", () => {
    const store = new TranscriptStore();
    store.rehydrate([
      { role: "user", content: "before compaction", timestamp: 1000 },
      { role: "compactionSummary", summary: "old context", tokensBefore: 10000, timestamp: 2000 },
      { role: "user", content: "between compactions", timestamp: 3000 },
      {
        role: "compactionSummary",
        summary: "handoff document",
        method: "handoff",
        tokensBefore: 12000,
        timestamp: 4000,
      },
      { role: "user", content: "after compaction", timestamp: 5000 },
    ]);

    expect(
      store.entries.map((entry) =>
        entry.type === "message"
          ? entry.message.content
          : entry.type === "custom_message"
            ? [entry.customType, entry.content, entry.details]
            : undefined,
      ),
    ).toEqual([
      "before compaction",
      ["compaction", "old context", { method: undefined, tokensBefore: 10000 }],
      "between compactions",
      ["compaction", "handoff document", { method: "handoff", tokensBefore: 12000 }],
      "after compaction",
    ]);
  });

  test("assigns each entry a unique id", () => {
    const store = new TranscriptStore();
    store.rehydrate([
      { role: "user", content: "a", timestamp: 1 },
      { role: "user", content: "b", timestamp: 2 },
    ]);
    const ids = store.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(2);
  });

  test("skips messages that fail to adapt instead of throwing", () => {
    const store = new TranscriptStore();
    store.rehydrate([
      { role: "user", content: "kept", timestamp: 1 },
      { role: "some_unknown_role" },
      { role: "user", content: "also kept", timestamp: 2 },
    ]);
    expect(store.entries).toHaveLength(2);
  });

  test("clears prior state on rehydrate — entries, activeTools, and streamingMessage", () => {
    const store = new TranscriptStore();
    store.apply({ type: "tool_execution_start", toolCallId: "tc1", toolName: "bash", args: {} });
    store.apply({
      type: "message_start",
      message: msg({ role: "assistant", content: [], model: "m", timestamp: 1 }),
    });
    expect(store.activeTools.size).toBe(1);
    expect(store.streamingMessage).toBeDefined();

    store.rehydrate([{ role: "user", content: "fresh start", timestamp: 1 }]);

    expect(store.activeTools.size).toBe(0);
    expect(store.streamingMessage).toBeUndefined();
    expect(store.entries).toHaveLength(1);
  });
});

describe("TranscriptStore.apply — streaming message lifecycle", () => {
  test("message_start sets the streaming message", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({ role: "assistant", content: [], model: "m", timestamp: 1 }),
    });
    expect(store.streamingMessage).toMatchObject({ role: "assistant", model: "m" });
  });

  test("message_update replaces the streaming message with the latest partial", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({
        role: "assistant",
        content: [{ type: "text", text: "h" }],
        model: "m",
        timestamp: 1,
      }),
    });
    store.apply({
      type: "message_update",
      message: msg({
        role: "assistant",
        content: [{ type: "text", text: "hello" }],
        model: "m",
        timestamp: 1,
      }),
    } as TranscriptEvent);
    expect(store.streamingMessage).toMatchObject({ content: [{ type: "text", text: "hello" }] });
  });

  test("applies a projected text delta to the streaming message", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({
        role: "assistant",
        content: [{ type: "text", text: "Hel" }],
        model: "m",
        timestamp: 1,
      }),
    });

    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "lo" },
    } as unknown as TranscriptEvent);

    expect(store.streamingMessage).toMatchObject({ content: [{ type: "text", text: "Hello" }] });
  });

  test("discards old blocks when a projected stream restarts with fewer blocks", () => {
    // Seed a failed attempt whose trailing block must not survive the retry.
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Old reasoning" },
          { type: "text", text: "Discarded answer" },
        ],
        model: "m",
        timestamp: 1,
      }),
    });

    // A provider restart clears the preview before replacement content arrives.
    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "start" },
    });
    expect(store.streamingMessage?.content).toEqual([]);

    // Reusing the first index must not bring back the discarded trailing block.
    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_start", contentIndex: 0 },
    });
    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Replacement" },
    });
    expect(store.streamingMessage?.content).toEqual([{ type: "text", text: "Replacement" }]);
  });

  test("assembles projected thinking blocks before they end", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({ role: "assistant", content: [], model: "m", timestamp: 1 }),
    });

    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
    } as unknown as TranscriptEvent);
    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "reasoning" },
    } as unknown as TranscriptEvent);
    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "reasoning" },
    } as unknown as TranscriptEvent);

    expect(store.streamingMessage).toMatchObject({
      content: [{ type: "thinking", thinking: "reasoning" }],
    });
  });

  test("shows a projected tool call when its arguments finish streaming", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({ role: "assistant", content: [], model: "m", timestamp: 1 }),
    });

    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: {
        type: "toolcall_end",
        contentIndex: 0,
        toolCall: {
          type: "toolCall",
          id: "task-1",
          name: "task",
          arguments: { task: "Investigate" },
        },
      },
    } as unknown as TranscriptEvent);

    expect(store.streamingMessage).toMatchObject({
      content: [
        { type: "toolCall", id: "task-1", name: "task", arguments: { task: "Investigate" } },
      ],
    });
  });

  test("keeps projected content dense when a tool call remains unfinished", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({ role: "assistant", content: [], model: "m", timestamp: 1 }),
    });

    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "toolcall_start", contentIndex: 0 },
    } as unknown as TranscriptEvent);
    store.apply({
      type: "message_update",
      messageId: "msg-1",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_start", contentIndex: 1 },
    } as unknown as TranscriptEvent);

    expect(store.streamingMessage?.content).toEqual([{ type: "text", text: "" }]);
  });

  test("retains an assistant preview when a nested advisor message ends", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({
        role: "assistant",
        content: [{ type: "text", text: "Working" }],
        model: "m",
        timestamp: 1,
      }),
    });

    store.apply({
      type: "message_end",
      message: msg({
        role: "custom",
        customType: "advisor",
        display: true,
        content: "Check the implementation.",
        details: {},
        timestamp: 2,
      }),
    });

    expect(store.streamingMessage).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Working" }],
    });
  });

  test("clears a completed non-assistant preview", () => {
    const store = new TranscriptStore();
    const toolResult = {
      role: "toolResult",
      toolCallId: "tc1",
      toolName: "bash",
      content: [{ type: "text", text: "output" }],
      isError: false,
      timestamp: 1,
    };
    store.apply({ type: "message_start", message: msg(toolResult) });
    store.apply({ type: "message_end", message: msg(toolResult) });

    expect(store.streamingMessage).toBeUndefined();
  });

  test("message_end appends to entries and clears the streaming message", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_start",
      message: msg({ role: "assistant", content: [], model: "m", timestamp: 1 }),
    });
    store.apply({
      type: "message_end",
      message: msg({
        role: "assistant",
        content: [{ type: "text", text: "done" }],
        model: "m",
        timestamp: 1,
      }),
    });

    expect(store.streamingMessage).toBeUndefined();
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]).toMatchObject({
      message: { content: [{ type: "text", text: "done" }] },
    });
  });

  test("a toolResult message_end (the shape omp actually emits after tool_execution_end) appends normally", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        content: [{ type: "text", text: "output" }],
        isError: false,
        timestamp: 1,
      },
    });
    expect(store.entries[0]).toMatchObject({ message: { role: "toolResult", toolCallId: "tc1" } });
  });
});

describe("TranscriptStore.apply — active tools", () => {
  test("tool_execution_start adds an entry to activeTools", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: { command: "ls" },
    });

    expect(store.activeTools.get("tc1")).toEqual({
      toolCallId: "tc1",
      name: "bash",
      args: { command: "ls" },
    });
  });

  test("tool_execution_update replaces start args with execution args and records partialResult", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: { command: "ls" },
    });
    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: { command: "ls /Users/pco/project" },
      partialResult: "partial output",
    });

    expect(store.activeTools.get("tc1")).toEqual({
      toolCallId: "tc1",
      name: "bash",
      args: { command: "ls /Users/pco/project" },
      partialResult: "partial output",
    });
  });

  test("tool_execution_update on a call with no prior start still records something rather than throwing", () => {
    const store = new TranscriptStore();
    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc-orphan",
      toolName: "bash",
      args: { command: "ls" },
      partialResult: "x",
    });
    expect(store.activeTools.get("tc-orphan")).toMatchObject({ toolCallId: "tc-orphan" });
  });

  test("tool_execution_end removes the call from activeTools entirely", () => {
    const store = new TranscriptStore();
    store.apply({ type: "tool_execution_start", toolCallId: "tc1", toolName: "bash", args: {} });
    expect(store.activeTools.has("tc1")).toBe(true);

    store.apply({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: "done",
      isError: false,
    });

    expect(store.activeTools.has("tc1")).toBe(false);
  });

  test("multiple concurrent tool calls are tracked independently", () => {
    const store = new TranscriptStore();
    store.apply({ type: "tool_execution_start", toolCallId: "tc1", toolName: "bash", args: {} });
    store.apply({ type: "tool_execution_start", toolCallId: "tc2", toolName: "read", args: {} });

    expect(store.activeTools.size).toBe(2);

    store.apply({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: "done",
    });

    expect(store.activeTools.size).toBe(1);
    expect(store.activeTools.has("tc2")).toBe(true);
  });
});

describe("TranscriptStore message adaptation", () => {
  /**
   * Adapts one raw CLI message through the store's rehydration path.
   *
   * @param message the raw message to adapt
   * @returns the adapter's wire message, or undefined when it is not displayable
   */
  function adapt(message: unknown) {
    const store = new TranscriptStore();
    store.rehydrate([message]);
    const entry = store.entries[0];

    return entry?.type === "message" ? entry.message : undefined;
  }

  test("adapts a user message, dropping fields WireMessage doesn't declare", () => {
    const wire = adapt({
      role: "user",
      content: "hello",
      synthetic: true,
      steering: true, // pi-ai-only field, must not survive
      attribution: { source: "user" }, // pi-ai-only field, must not survive
      timestamp: 1000,
    });
    expect(wire).toEqual({ role: "user", content: "hello", synthetic: true, timestamp: 1000 });
  });

  test("adapts a developer message", () => {
    expect(adapt({ role: "developer", content: "system note", timestamp: 2000 })).toEqual({
      role: "developer",
      content: "system note",
      timestamp: 2000,
    });
  });

  test("adapts an assistant message, dropping api/provider/contextSnapshot/responseId", () => {
    const wire = adapt({
      role: "assistant",
      content: [{ type: "text", text: "hi" }],
      api: "openai-completions", // pi-ai-only
      provider: "enterprise-litellm", // pi-ai-only
      model: "aws/claude-opus-5",
      contextSnapshot: { promptTokens: 100 }, // pi-ai-only
      responseId: "resp_123", // pi-ai-only
      usage: {
        input: 10,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 30,
        cost: { total: 0.01 },
      },
      stopReason: "stop",
      timestamp: 3000,
    });
    expect(wire).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "hi" }],
      model: "aws/claude-opus-5",
      usage: {
        input: 10,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 30,
        cost: { total: 0.01 },
      },
      stopReason: "stop",
      errorMessage: undefined,
      timestamp: 3000,
    });
  });

  test("adapts a toolResult message", () => {
    const wire = adapt({
      role: "toolResult",
      toolCallId: "tc_1",
      toolName: "bash",
      content: [{ type: "text", text: "output" }],
      details: { exitCode: 0 },
      isError: false,
      attribution: { source: "agent" }, // pi-ai-only
      timestamp: 4000,
    });
    expect(wire).toEqual({
      role: "toolResult",
      toolCallId: "tc_1",
      toolName: "bash",
      content: [{ type: "text", text: "output" }],
      details: { exitCode: 0 },
      isError: false,
      timestamp: 4000,
    });
  });

  test("adapts a user-invoked /skill: prompt to the invocation the user typed, not the expanded body", () => {
    const wire = adapt({
      role: "custom",
      customType: "skill-prompt",
      attribution: "user",
      display: true,
      content: '<skill name="caveman">…expanded body…</skill>',
      details: { name: "caveman", args: "", path: "/skills/caveman/SKILL.md", lineCount: 12 },
      timestamp: 5000,
    });
    expect(wire).toEqual({ role: "user", content: "/skill:caveman", timestamp: 5000 });
  });

  test("rebuilds the invocation's arguments from the custom message details", () => {
    expect(
      adapt({
        role: "custom",
        customType: "skill-prompt",
        attribution: "user",
        display: true,
        content: "expanded body",
        details: { name: "review", args: "focus on auth" },
        timestamp: 5100,
      }),
    ).toEqual({ role: "user", content: "/skill:review focus on auth", timestamp: 5100 });
  });

  test("keeps images attached to a /skill: prompt as content parts", () => {
    const image: ImageContent = { type: "image", data: "abc", mimeType: "image/png" };
    expect(
      adapt({
        role: "custom",
        customType: "skill-prompt",
        attribution: "user",
        display: true,
        content: [{ type: "text", text: "expanded body" }, image],
        details: { name: "caveman" },
        timestamp: 5200,
      }),
    ).toEqual({
      role: "user",
      content: [{ type: "text", text: "/skill:caveman" }, image],
      timestamp: 5200,
    });
  });

  test("drops an agent-attributed or hidden custom message instead of rendering it as a user turn", () => {
    expect(
      adapt({
        role: "custom",
        customType: "skill-prompt",
        attribution: "agent",
        display: true,
        content: "autoloaded skill body",
        details: { name: "caveman" },
        timestamp: 5300,
      }),
    ).toBeUndefined();
    expect(
      adapt({
        role: "custom",
        customType: "skill-prompt",
        attribution: "user",
        display: false,
        content: "hidden skill body",
        details: { name: "caveman" },
        timestamp: 5400,
      }),
    ).toBeUndefined();
  });

  test("returns undefined for an unrecognized role rather than throwing", () => {
    expect(adapt({ role: "system_internal_thing", content: "x" })).toBeUndefined();
  });

  test("returns undefined for a non-object input", () => {
    expect(adapt(null)).toBeUndefined();
    expect(adapt("a string")).toBeUndefined();
    expect(adapt(42)).toBeUndefined();
    expect(adapt(["array"])).toBeUndefined();
  });

  test("defaults a missing timestamp to now rather than throwing", () => {
    const before = Date.now();
    const wire = adapt({ role: "user", content: "no timestamp" });
    const after = Date.now();
    expect(wire?.timestamp).toBeGreaterThanOrEqual(before);
    expect(wire?.timestamp).toBeLessThanOrEqual(after);
  });

  test("defaults assistant usage/stopReason/model when missing, without throwing", () => {
    expect(adapt({ role: "assistant", content: [], timestamp: 5000 })).toEqual({
      role: "assistant",
      content: [],
      model: "unknown",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
      stopReason: "stop",
      errorMessage: undefined,
      timestamp: 5000,
    });
  });

  test("defaults toolResult toolCallId/toolName/content/isError when missing", () => {
    expect(adapt({ role: "toolResult", timestamp: 6000 })).toEqual({
      role: "toolResult",
      toolCallId: "",
      toolName: "",
      content: [],
      details: undefined,
      isError: false,
      timestamp: 6000,
    });
  });

  test("preserves an assistant errorMessage when present", () => {
    expect(
      adapt({ role: "assistant", content: [], errorMessage: "rate limited", timestamp: 7000 }),
    ).toMatchObject({ errorMessage: "rate limited" });
  });

  test("treats non-string, non-array content as an empty string rather than crashing", () => {
    expect(adapt({ role: "user", content: 42, timestamp: 8000 })).toMatchObject({ content: "" });
  });
});

describe("TranscriptStore.appendNotice", () => {
  test("appends one notice entry with its kind and returns it for the caller to publish", () => {
    const store = new TranscriptStore();

    const entry = store.appendNotice("Rename failed: no active session", { kind: "command" });

    expect(entry).toMatchObject({
      type: "custom_message",
      customType: "notice",
      content: "Rename failed: no active session",
      details: { kind: "command" },
    });
    expect(store.entries).toEqual([entry]);
  });

  test("gives each notice a distinct id so repeated output keeps its order", () => {
    const store = new TranscriptStore();

    const first = store.appendNotice("one", { kind: "command" });
    const second = store.appendNotice("two", { kind: "command" });

    expect(first.id).not.toBe(second.id);
    expect(store.entries.map((entry) => entry.id)).toEqual([first.id, second.id]);
  });
});

describe("TranscriptStore.adoptPersistedUserIds", () => {
  test("skill rows stay visible without blocking a later user message's branch target", () => {
    // A user-invoked skill is a custom message even though it renders as a user row.
    const store = new TranscriptStore();
    store.apply({
      type: "message_end",
      message: {
        role: "custom",
        customType: "skill-prompt",
        attribution: "user",
        display: true,
        content: "expanded skill body",
        details: { name: "review", args: "focus on auth" },
        timestamp: 1,
      },
    });
    expect(store.entries[0]).toMatchObject({
      message: { role: "user", content: "/skill:review focus on auth" },
    });
    expect(store.needsPersistedUserIds()).toBe(false);

    // Only the later normal user message participates in saved-id matching.
    store.apply({
      type: "message_end",
      message: { role: "user", content: "Fix the bug", timestamp: 2 },
    });
    const displayId = store.entries[1]!.id;
    expect(store.needsPersistedUserIds()).toBe(true);
    expect(store.adoptPersistedUserIds(["saved-user"])).toBe(true);

    // The skill remains visible while only the normal message becomes branchable.
    expect(store.entries[0]).toMatchObject({
      message: { role: "user", content: "/skill:review focus on auth" },
    });
    expect([...store.branchableEntryIds]).toEqual([displayId]);
    expect(store.persistedUserId(displayId)).toBe("saved-user");
    expect(store.needsPersistedUserIds()).toBe(false);
  });

  test("a saved branch target preserves the displayed message identity", () => {
    // Capture the identity React already uses for the live message.
    const store = new TranscriptStore();
    store.rehydrate([{ role: "user", content: "sent now", timestamp: 1 }]);
    const local = store.entries[0]!;
    const displayId = local.id;

    // Saving makes branching available without replacing the displayed row.
    expect(store.adoptPersistedUserIds(["entry-9"])).toBe(true);
    expect(local.id).toBe(displayId);
    expect([...store.branchableEntryIds]).toEqual([displayId]);
    expect(store.needsPersistedUserIds()).toBe(false);
  });

  test("a mismatched id count leaves every row untouched", () => {
    // Guessing here would point a row at the wrong entry and branch the wrong turn.
    const store = new TranscriptStore();
    store.rehydrate([
      { role: "user", content: "one", timestamp: 1 },
      { role: "user", content: "two", timestamp: 2 },
    ]);
    const before = store.entries.map((entry) => entry.id);

    expect(store.adoptPersistedUserIds(["only-one"])).toBe(false);
    expect(store.entries.map((entry) => entry.id)).toEqual(before);
    expect(store.branchableEntryIds.size).toBe(0);
  });
});

describe("TranscriptStore background jobs", () => {
  const running = {
    content: [{ type: "text", text: "Started job" }],
    details: { async: { state: "running" } },
  };
  const frame = (state: string, text: string, isError?: boolean) => ({
    content: [{ type: "text", text }],
    details: { async: { state } },
    ...(isError === undefined ? {} : { isError }),
  });

  /**
   * Runs a call that returns while its job keeps running.
   *
   * @param store the store that receives the call's events
   */
  function returnedJobCall(store: TranscriptStore): void {
    store.apply({ type: "tool_execution_start", toolCallId: "tc1", toolName: "bash", args: {} });
    store.apply({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: running,
    });
    store.apply({
      type: "message_end",
      message: msg({
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        ...running,
        isError: false,
        timestamp: 1,
      }),
    });
  }

  test("a job's last frame replaces its returned call's result in place", () => {
    const store = new TranscriptStore();
    returnedJobCall(store);
    const id = store.entries[0]!.id;

    const entry = store.updateJob("tc1", frame("completed", "12 pass"));

    expect(entry).toMatchObject({
      id,
      message: {
        content: [{ text: "12 pass" }],
        isError: false,
        details: { async: { state: "completed" } },
      },
    });
    expect(store.entries[0]).toBe(entry!);
  });

  test("a failed job is an error and a cancelled one keeps its output without being one", () => {
    const failed = new TranscriptStore();
    returnedJobCall(failed);
    expect(failed.updateJob("tc1", frame("failed", "boom"))?.message).toMatchObject({
      isError: true,
    });

    const cancelled = new TranscriptStore();
    returnedJobCall(cancelled);
    expect(cancelled.updateJob("tc1", frame("cancelled", "partial"))?.message).toMatchObject({
      content: [{ text: "partial" }],
      isError: false,
    });
  });

  test("a running job's output shows until the job ends, and a late frame never reopens it", () => {
    const store = new TranscriptStore();
    returnedJobCall(store);

    // While the job runs, its latest output shows on the result.
    expect(store.updateJob("tc1", frame("running", "tick"))?.message).toMatchObject({
      content: [{ text: "tick" }],
      isError: false,
    });

    // The job ends.
    const ended = store.updateJob("tc1", frame("completed", "done"));

    // A late frame and a frame of an unknown call change nothing.
    expect(store.updateJob("tc1", frame("running", "late"))).toBeUndefined();
    expect(store.updateJob("other", frame("completed", "x"))).toBeUndefined();
    expect(store.entries).toEqual([ended!]);
  });

  test("a saved job counts as running only when this process ran it", () => {
    // One job runs here; the history also holds one from a process that is gone, and a Task.
    const store = new TranscriptStore();
    returnedJobCall(store);
    const saved = (toolCallId: string, toolName = "bash") => ({
      role: "toolResult",
      toolCallId,
      toolName,
      ...running,
      timestamp: 1,
    });

    // The history is read again.
    store.rehydrate([saved("tc1"), saved("old"), saved("task", "task")]);

    // Only the old job is lost; a Task goes by its workers.
    const states = () =>
      store.entries.map(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          (entry.message.details as typeof running.details).async.state,
      );
    expect(states()).toEqual(["running", "lost", "running"]);

    // A frame of the old job proves that it runs after all.
    store.updateJob("old", frame("running", "tick"));
    expect(states()).toEqual(["running", "running", "running"]);
  });

  /** The row omp saved when the job started, before any later output. */
  const savedLaunch = {
    role: "toolResult",
    toolCallId: "tc1",
    toolName: "bash",
    ...running,
    timestamp: 1,
  };

  for (const isHidden of [false, true]) {
    for (const [state, text] of [
      ["running", "line 500"],
      ["completed", "12 pass"],
    ] as const) {
      test(`a rebuild keeps the output of a ${state} job reported while its row is ${isHidden ? "hidden" : "shown"}`, () => {
        // Arrange: a returned call, whose row a compaction may hide.
        const store = new TranscriptStore();
        returnedJobCall(store);
        if (isHidden) {
          store.rehydrate([]);
        }

        // Act: the job reports, then the history, which holds only the launch output, is read again.
        store.updateJob("tc1", frame(state, text));
        store.rehydrate([savedLaunch]);

        // Assert: the row shows what the job reported last.
        expect(store.entries).toMatchObject([
          { message: { content: [{ text }], details: { async: { state } } } },
        ]);
      });
    }
  }

  test("a late running frame does not reopen a job that ended while its row was hidden", () => {
    // Arrange: the job ends while its row is hidden.
    const store = new TranscriptStore();
    returnedJobCall(store);
    store.rehydrate([]);
    store.updateJob("tc1", frame("completed", "12 pass"));

    // Act: an older frame arrives late, then the row shows again.
    store.updateJob("tc1", frame("running", "late"));
    store.rehydrate([savedLaunch]);

    // Assert: the end wins.
    expect(store.entries).toMatchObject([
      { message: { content: [{ text: "12 pass" }], details: { async: { state: "completed" } } } },
    ]);
  });

  test("a saved final result wins over the output seen while the job ran", () => {
    // Arrange: the last frame seen here is a running one.
    const store = new TranscriptStore();
    returnedJobCall(store);
    store.updateJob("tc1", frame("running", "line 500"));

    // Act: the history already holds the end.
    store.rehydrate([{ ...savedLaunch, ...frame("completed", "saved end") }]);

    // Assert: the saved end shows.
    expect(store.entries).toMatchObject([
      { message: { content: [{ text: "saved end" }], details: { async: { state: "completed" } } } },
    ]);
  });

  test("losing the process marks only the jobs that still ran", () => {
    // Arrange: a job ended here, and omp saved only its launch.
    const store = new TranscriptStore();
    returnedJobCall(store);
    store.updateJob("tc1", frame("completed", "12 pass"));

    // Act: the process goes away and the history is read again.
    const lost = store.loseJobs();
    store.rehydrate([savedLaunch]);

    // Assert: the ended job is untouched.
    expect(lost).toEqual([]);
    expect(store.entries).toMatchObject([
      { message: { content: [{ text: "12 pass" }], details: { async: { state: "completed" } } } },
    ]);
  });

  test("losing the process reports only the rows it changes", () => {
    // Arrange: a Task goes by its workers, and the history already holds the end of a command.
    const store = new TranscriptStore();
    returnedJobCall(store);
    store.rehydrate([{ ...savedLaunch, ...frame("completed", "saved end") }]);
    store.apply({
      type: "message_end",
      message: msg({ ...savedLaunch, toolCallId: "task1", toolName: "task" }),
    });

    // Act and assert: neither row changes, so none is reported.
    expect(store.loseJobs()).toEqual([]);
  });

  test("a late update never makes a returned call active again", () => {
    const store = new TranscriptStore();
    returnedJobCall(store);

    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: frame("completed", "done"),
    });

    expect(store.activeTools.size).toBe(0);
  });

  test("a job that settled before its call returned gives the result row its last frame", () => {
    const store = new TranscriptStore();
    store.apply({ type: "tool_execution_start", toolCallId: "tc1", toolName: "bash", args: {} });
    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: frame("completed", "12 pass"),
    });
    store.apply({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: running,
    });
    store.apply({
      type: "message_end",
      message: msg({
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        ...running,
        isError: false,
        timestamp: 1,
      }),
    });

    expect(store.entries[0]).toMatchObject({ message: { content: [{ text: "12 pass" }] } });
  });

  test("a job that settles between its call's end and its result row is not lost", () => {
    const store = new TranscriptStore();
    store.apply({ type: "tool_execution_start", toolCallId: "tc1", toolName: "bash", args: {} });
    store.apply({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: running,
    });
    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: frame("completed", "12 pass"),
    });

    // The update neither revives the ended call nor has a row to settle yet.
    expect(store.activeTools.size).toBe(0);
    store.apply({
      type: "message_end",
      message: msg({
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "bash",
        ...running,
        isError: false,
        timestamp: 1,
      }),
    });

    expect(store.entries[0]).toMatchObject({ message: { content: [{ text: "12 pass" }] } });
  });

  test("a call whose result row a compaction hides stays returned", () => {
    const store = new TranscriptStore();
    store.rehydrate([]);
    store.noteReturnedCalls([
      { role: "toolResult", toolCallId: "tc1", toolName: "bash", content: [] },
    ]);

    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc1",
      toolName: "bash",
      args: {},
      partialResult: frame("running", "tick"),
    });

    expect(store.activeTools.size).toBe(0);
  });

  test("a running call first seen through an update still shows its progress", () => {
    // A subagent view can open after the call started, so its first frame is an update.
    const store = new TranscriptStore();

    store.apply({
      type: "tool_execution_update",
      toolCallId: "tc9",
      toolName: "bash",
      args: {},
      partialResult: frame("running", "compiling"),
    });

    expect(store.activeTools.get("tc9")?.partialResult).toEqual(frame("running", "compiling"));
  });
});
