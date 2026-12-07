// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { describe, expect, test, vi } from "bun:test";
import {
  driveHandshake,
  FakeAgentTransportAdapter,
  readyFrame,
  requireWrittenFrame,
  writtenFrames,
} from "../../test/fakes/agent-transport";
import { fakeLogger } from "../../test/fakes/logger";
import type { LoggerPort } from "../ports/platform";
import type { AgentExit } from "../ports/transport";
import { RpcCommandError } from "../protocol/errors";
import type { RpcCommand } from "../protocol/omp";
import { OmpClient } from "./client";

/**
 * Creates a client whose protocol handshake has already completed.
 *
 * @param logger the logger the client writes to
 * @returns the client and the transport that drives it
 */
function connectedClient(logger: LoggerPort = fakeLogger()) {
  // Complete the handshake so the test starts from a usable connection.
  const transport = new FakeAgentTransportAdapter();
  const client = new OmpClient(transport, logger);
  driveHandshake(transport);

  return { transport, client };
}

describe("OmpClient handshake", () => {
  test.each([false, true])(
    "rejects queued requests when the handshake stalls (ready received: %s)",
    async (ready) => {
      // Set up a client with an incomplete handshake

      vi.useFakeTimers();
      const transport = new FakeAgentTransportAdapter();
      const client = new OmpClient(transport, fakeLogger());
      try {
        // Keep both commands and one-way host results behind the incomplete handshake.
        const failures: unknown[] = [];
        void client.send({ type: "get_state" }).catch((error) => failures.push(error));
        void client.send({ type: "get_available_models" }).catch((error) => failures.push(error));
        client.sendResponse({
          type: "host_tool_result",
          id: "queued",
          result: { content: [] },
        });
        if (ready) {
          transport.emitFrame(readyFrame());
        }

        // Expiry must settle every caller without relying on a process exit.
        vi.runAllTimers();
        await Promise.resolve();
        expect(failures).toHaveLength(2);
        for (const failure of failures) {
          expect(failure).toMatchObject({ code: "handshake_timeout" });
          expect(String(failure)).toMatch(/handshake.*timed out/i);
        }

        // Late handshake frames must not replay abandoned commands or accept new ones.
        const written = [...transport.written];
        driveHandshake(transport);
        client.sendResponse({ type: "extension_ui_response", id: "late", cancelled: true });
        await expect(client.send({ type: "get_state" })).rejects.toMatchObject({
          code: "handshake_timeout",
        });
        expect(transport.written).toEqual(written);
      } finally {
        client.dispose();
        vi.useRealTimers();
      }
    },
  );

  test("a completed handshake does not expire at the startup deadline", async () => {
    // Set up a client with a pending startup deadline

    vi.useFakeTimers();
    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());
    try {
      // Completing negotiation cancels the startup deadline, not the pending request.
      const pending = client.send({ type: "get_state", id: "slow" });
      driveHandshake(transport);
      vi.advanceTimersByTime(10_000);
      transport.emitFrame({
        type: "response",
        command: "get_state",
        id: "slow",
        success: true,
        data: { sessionId: "connected" },
      });
      expect(await pending).toMatchObject({ sessionId: "connected" });
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("sends negotiate_protocol immediately on ready", () => {
    // Set up an unnegotiated client

    const transport = new FakeAgentTransportAdapter();
    new OmpClient(transport, fakeLogger());

    transport.emitFrame(readyFrame());

    expect(transport.written).toMatchObject([{ type: "negotiate_protocol", protocolVersion: 2 }]);
    expect(transport.written[0]).toMatchObject({ id: expect.any(String) });
    expect(transport.protocolV2Enabled).toBe(true);
    expect(transport.protocolV2EnabledWhenNegotiated).toBe(true);
  });

  test("rejects queued work when ready does not advertise protocol v2 limits", async () => {
    // Try each unsupported ready capability

    for (const ready of [
      {
        supportedProtocolVersions: [1],
        maxFrameBytes: MAX_RPC_FRAME_BYTES,
        maxReassembledFrameBytes: MAX_RPC_REASSEMBLED_BYTES,
      },
      {
        supportedProtocolVersions: [1, 2],
        maxFrameBytes: MAX_RPC_FRAME_BYTES - 1,
        maxReassembledFrameBytes: MAX_RPC_REASSEMBLED_BYTES,
      },
      {
        supportedProtocolVersions: [1, 2],
        maxFrameBytes: MAX_RPC_FRAME_BYTES,
        maxReassembledFrameBytes: MAX_RPC_REASSEMBLED_BYTES - 1,
      },
    ]) {
      const transport = new FakeAgentTransportAdapter();
      const client = new OmpClient(transport, fakeLogger());
      const pending = client.send({ type: "get_state" });

      transport.emitFrame({ type: "ready", protocolVersion: 1, ...ready });

      await expect(pending).rejects.toMatchObject({ code: "protocol_negotiation_failed" });
      expect(transport.written).toEqual([]);
      client.dispose();
    }
  });

  test("rejects queued work when negotiation response is invalid", async () => {
    // Try each invalid negotiation response

    for (const response of [
      { id: "wrong-id", success: true, data: { protocolVersion: 2 } },
      { success: false, error: "unsupported_version" },
      { success: true, data: { protocolVersion: 1 } },
    ]) {
      const transport = new FakeAgentTransportAdapter();
      const client = new OmpClient(transport, fakeLogger());
      const pending = client.send({ type: "get_state" });
      transport.emitFrame(readyFrame());
      const negotiate = transport.written[0];
      if (!negotiate || !("id" in negotiate) || typeof negotiate.id !== "string") {
        throw new Error("expected negotiate_protocol request id");
      }

      transport.emitFrame({
        id: response.id ?? negotiate.id,
        type: "response",
        command: "negotiate_protocol",
        ...response,
      });

      await expect(pending).rejects.toMatchObject({ code: "protocol_negotiation_failed" });
      expect(transport.written.some((frame) => "type" in frame && frame.type === "get_state")).toBe(
        false,
      );
      client.dispose();
    }
  });

  test("queues a command sent before the handshake completes, then flushes it after negotiate_protocol resolves", async () => {
    // Set up an unnegotiated client

    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());

    const promise = client.send({ type: "get_state" });
    expect(writtenFrames(transport, "get_state")).toHaveLength(0);

    driveHandshake(transport);
    expect(writtenFrames(transport, "get_state")).toHaveLength(1);

    const getStateFrame = requireWrittenFrame<{ id: string }>(transport, "get_state");
    transport.emitFrame({
      id: getStateFrame.id,
      type: "response",
      command: "get_state",
      success: true,
      data: { sessionId: "abc" },
    });

    expect(await promise).toMatchObject({ sessionId: "abc" });
  });
});

describe("OmpClient request deadlines", () => {
  test("an unanswered command expires without a caller-supplied timeout", async () => {
    // Set up a connected client with fake timers

    vi.useFakeTimers();
    const { client } = connectedClient();
    try {
      let failure: unknown;
      void client.send({ type: "get_state" }).catch((error) => {
        failure = error;
      });

      // A live process with no response must still release its caller.
      vi.runAllTimers();
      await Promise.resolve();
      expect(failure).toMatchObject({ code: "request_timeout" });
      expect(String(failure)).toMatch(/get_state.*timed out/i);
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("expiry isolates one request and ignores its late response while a longer request completes", async () => {
    // Set up independent requests with different deadlines

    vi.useFakeTimers();
    const { transport, client } = connectedClient();
    try {
      let failure: unknown;
      void client.send({ type: "get_state", id: "expired" }, { timeoutMs: 10 }).catch((error) => {
        failure = error;
      });
      const healthy = client.send({ type: "get_state", id: "healthy" }, { timeoutMs: 100 });

      // Expiring one command must neither fail nor resolve the other command.
      vi.advanceTimersByTime(10);
      await Promise.resolve();
      expect(failure).toMatchObject({ code: "request_timeout" });
      transport.emitFrame({
        type: "response",
        command: "get_state",
        id: "expired",
        success: true,
        data: { sessionId: "late" },
      });
      vi.advanceTimersByTime(40);
      transport.emitFrame({
        type: "response",
        command: "get_state",
        id: "healthy",
        success: true,
        data: { sessionId: "still-connected" },
      });
      expect(await healthy).toMatchObject({ sessionId: "still-connected" });
      expect(
        transport.written.filter((frame) => "id" in frame && frame.id === "expired"),
      ).toHaveLength(1);
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("the response deadline starts at dispatch rather than while waiting for ready", async () => {
    // Set up an unnegotiated client with fake timers

    vi.useFakeTimers();
    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());
    try {
      let failure: unknown;
      const pending = client.send({ type: "get_state", id: "queued" }, { timeoutMs: 100 });
      void pending.catch((error) => {
        failure = error;
      });

      // Handshake latency must not consume the command's response budget.
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
      expect(failure).toBeUndefined();
      driveHandshake(transport);
      vi.advanceTimersByTime(99);
      transport.emitFrame({
        type: "response",
        command: "get_state",
        id: "queued",
        success: true,
        data: { sessionId: "queued" },
      });
      expect(await pending).toMatchObject({ sessionId: "queued" });
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  test.each(["response", "command failure", "write failure", "abort", "exit", "dispose"])(
    "releases the deadline when a command settles by %s",
    async (outcome) => {
      // Set up the requested settlement path

      vi.useFakeTimers();
      const { transport, client } = connectedClient();
      try {
        const controller = new AbortController();
        if (outcome === "write failure") {
          transport.write = async () => {
            throw new Error("broken pipe");
          };
        }
        const pending = client
          .send({ type: "get_state", id: "settled" }, { signal: controller.signal, timeoutMs: 100 })
          .catch((error: unknown) => error);

        // Every terminal path must release the timer, not leave stale work scheduled.
        if (outcome === "response" || outcome === "command failure") {
          transport.emitFrame({
            type: "response",
            command: "get_state",
            id: "settled",
            success: outcome === "response",
            error: "session_busy",
            data: { sessionId: "settled" },
          });
        } else if (outcome === "abort") {
          controller.abort();
        } else if (outcome === "exit") {
          transport.emitExit(1);
        } else if (outcome === "dispose") {
          client.dispose();
        }
        const result = await pending;
        if (outcome === "response") {
          expect(result).toMatchObject({ sessionId: "settled" });
        } else {
          expect(result).toBeInstanceOf(RpcCommandError);
        }
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        client.dispose();
        vi.useRealTimers();
      }
    },
  );
});

describe("OmpClient CLI queue deadlines", () => {
  test("successive session switches inherit only the remaining queue allowance", async () => {
    // Set up queued session switches with fake timers

    vi.useFakeTimers();
    const { client } = connectedClient();
    try {
      const failures: string[] = [];
      const first = client
        .send({ type: "switch_session", sessionPath: "/a" }, { timeoutMs: 100 })
        .catch(() => failures.push("first"));
      vi.advanceTimersByTime(20);
      const second = client
        .send({ type: "switch_session", sessionPath: "/b" }, { timeoutMs: 40 })
        .catch(() => failures.push("second"));
      const third = client
        .send({ type: "switch_session", sessionPath: "/c" }, { timeoutMs: 50 })
        .catch(() => failures.push("third"));

      // Each caller gets a finite budget after the preceding command's deadline.
      vi.advanceTimersByTime(119);
      await Promise.resolve();
      expect(failures).toEqual(["first"]);
      vi.advanceTimersByTime(1);
      await second;
      expect(failures).toEqual(["first", "second"]);
      vi.advanceTimersByTime(49);
      await Promise.resolve();
      expect(failures).toEqual(["first", "second"]);
      vi.advanceTimersByTime(1);
      await Promise.all([first, third]);
      expect(failures).toEqual(["first", "second", "third"]);
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("reads wait behind long compaction and still receive a response", async () => {
    // Set up a long-running compaction before a read

    vi.useFakeTimers();
    const { transport, client } = connectedClient();
    try {
      const failures: unknown[] = [];
      const compact = client
        .send({ type: "compact", id: "compact" }, { timeoutMs: 300_000 })
        .catch((error) => failures.push(error));
      vi.advanceTimersByTime(10_000);
      const read = client
        .send({ type: "get_state", id: "read" })
        .catch((error) => failures.push(error));

      // The read's ordinary budget must not expire while compaction owns the queue.
      vi.advanceTimersByTime(110_000);
      transport.emitFrame({
        type: "response",
        command: "compact",
        id: "compact",
        success: true,
        data: {},
      });
      transport.emitFrame({
        type: "response",
        command: "get_state",
        id: "read",
        success: true,
        data: { sessionId: "after-compaction" },
      });
      await compact;
      expect(await read).toMatchObject({ sessionId: "after-compaction" });
      expect(failures).toEqual([]);
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  const backgroundCommands: RpcCommand[] = [
    { type: "bash", command: "true" },
    { type: "predict_word", text: "hello", cursor: 5 },
    { type: "live_start" },
    { type: "btw_cancel" },
    { type: "prompt", message: "hello" },
    { type: "steer", message: "hello" },
    { type: "follow_up", message: "hello" },
    { type: "steer_subagent", subagentId: "agent", message: "hello" },
  ];
  test.each(backgroundCommands)(
    "$type inherits queue time only when queued and never blocks later reads",
    async (command) => {
      // Set up a blocked background command and read

      vi.useFakeTimers();
      const { client } = connectedClient();
      try {
        const failures: string[] = [];
        const blocker = client
          .send({ type: "compact" }, { timeoutMs: 100 })
          .catch(() => failures.push("blocker"));
        const background = client
          .send(command, { timeoutMs: 200 })
          .catch(() => failures.push("background"));
        const read = client
          .send({ type: "get_state" }, { timeoutMs: 40 })
          .catch(() => failures.push("read"));

        // Reads inherit compaction's budget, not the background command's budget.
        vi.advanceTimersByTime(139);
        await Promise.resolve();
        expect(failures).toEqual(["blocker"]);
        vi.advanceTimersByTime(1);
        await read;
        expect(failures).toEqual(["blocker", "read"]);

        // Immediate commands expire at 200ms; queued admission expires at 300ms.
        vi.advanceTimersByTime(60);
        await Promise.resolve();
        const immediate = ["bash", "predict_word", "live_start", "btw_cancel"].includes(
          command.type,
        );
        expect(failures).toEqual(
          immediate ? ["blocker", "read", "background"] : ["blocker", "read"],
        );
        vi.advanceTimersByTime(100);
        await Promise.all([blocker, background]);
        expect(failures).toEqual(["blocker", "read", "background"]);
      } finally {
        client.dispose();
        vi.useRealTimers();
      }
    },
  );

  test.each(["success", "command failure", "write failure", "abort"] as const)(
    "releases queue allowance only when CLI work ends, not on local cancellation (%s)",
    async (outcome) => {
      // Set up the requested queue-release outcome

      vi.useFakeTimers();
      const { transport, client } = connectedClient();
      try {
        const signal = new AbortController();
        const write = transport.write.bind(transport);
        if (outcome === "write failure") {
          transport.write = (frame) =>
            "id" in frame && frame.id === "blocker"
              ? Promise.reject(new Error("broken pipe"))
              : write(frame);
        }
        const blocker = client
          .send({ type: "compact", id: "blocker" }, { timeoutMs: 100, signal: signal.signal })
          .catch((error: unknown) => error);
        if (outcome === "abort") {
          signal.abort();
        } else if (outcome !== "write failure") {
          transport.emitFrame({
            type: "response",
            command: "compact",
            id: "blocker",
            success: outcome === "success",
            error: "compaction failed",
            data: {},
          });
        }
        await blocker;

        // A locally aborted command still occupies the CLI until its response or allowance.
        const failures: unknown[] = [];
        const read = client
          .send({ type: "get_state", id: "read" }, { timeoutMs: 40 })
          .catch((error) => failures.push(error));
        vi.advanceTimersByTime(40);
        await Promise.resolve();
        if (outcome === "abort") {
          expect(failures).toEqual([]);
          transport.emitFrame({
            type: "response",
            command: "compact",
            id: "blocker",
            success: true,
            data: {},
          });
          transport.emitFrame({
            type: "response",
            command: "get_state",
            id: "read",
            success: true,
            data: { sessionId: "after-abort" },
          });
          expect(await read).toMatchObject({ sessionId: "after-abort" });
        } else {
          await read;
          expect(failures).toMatchObject([{ code: "request_timeout" }]);
        }

        // Finished or expired work must not inflate a subsequent request's deadline.
        const next = client
          .send({ type: "get_state" }, { timeoutMs: 10 })
          .catch((error: unknown) => error);
        vi.advanceTimersByTime(10);
        expect(await next).toMatchObject({ code: "request_timeout" });
      } finally {
        client.dispose();
        vi.useRealTimers();
      }
    },
  );
});

describe("OmpClient sendResponse (one-way extension_ui_response frames)", () => {
  test("writes the response frame directly, with no correlation and no promise", () => {
    // Set up a connected client with no prior writes

    const { transport, client } = connectedClient();
    transport.written = [];

    client.sendResponse({ type: "extension_ui_response", id: "req-1", value: "Approve" });

    expect(transport.written).toEqual([
      { type: "extension_ui_response", id: "req-1", value: "Approve" },
    ]);
  });

  test("queues host results until the handshake completes, same as send()", () => {
    // Set up an unnegotiated client

    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());

    client.sendResponse({ type: "host_tool_result", id: "tool-1", result: { content: [] } });
    expect(writtenFrames(transport, "host_tool_result")).toHaveLength(0);

    driveHandshake(transport);
    expect(writtenFrames(transport, "host_tool_result")).toHaveLength(1);
  });

  test("writes a startup dialog reply before omp acknowledges negotiation", () => {
    // Set up a client whose negotiation omp holds until its dialog is answered

    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());
    transport.emitFrame(readyFrame());
    transport.emitFrame({
      type: "extension_ui_request",
      id: "startup",
      method: "confirm",
      title: "Resume plan?",
      message: "",
    });

    // The reply cannot wait for an acknowledgement that depends on it.
    client.sendResponse({ type: "extension_ui_response", id: "startup", confirmed: true });
    expect(writtenFrames(transport, "extension_ui_response")).toEqual([
      { type: "extension_ui_response", id: "startup", confirmed: true },
    ]);
  });

  test.each(["answered", "withdrawn"] as const)(
    "pauses the handshake deadline while a startup dialog is open (%s)",
    async (outcome) => {
      // Set up a client that receives a dialog before the acknowledgement

      vi.useFakeTimers();
      const transport = new FakeAgentTransportAdapter();
      const client = new OmpClient(transport, fakeLogger());
      try {
        const failures: unknown[] = [];
        void client.send({ type: "get_state" }).catch((error) => failures.push(error));
        transport.emitFrame(readyFrame());
        transport.emitFrame({
          type: "extension_ui_request",
          id: "startup",
          method: "input",
          title: "Token",
        });

        // The user may take longer than the deadline to answer.
        vi.advanceTimersByTime(60_000);
        await Promise.resolve();
        expect(failures).toHaveLength(0);

        // Once the dialog settles, a stalled omp still times out after a full deadline.
        if (outcome === "answered") {
          client.sendResponse({ type: "extension_ui_response", id: "startup", value: "secret" });
        } else {
          transport.emitFrame({
            type: "extension_ui_request",
            id: "cancel-1",
            method: "cancel",
            targetId: "startup",
          });
        }
        vi.advanceTimersByTime(9_999);
        await Promise.resolve();
        expect(failures).toHaveLength(0);
        vi.advanceTimersByTime(1);
        await Promise.resolve();
        expect(failures).toEqual([expect.objectContaining({ code: "handshake_timeout" })]);
      } finally {
        client.dispose();
        vi.useRealTimers();
      }
    },
  );

  test("a status update during startup leaves the handshake deadline running", async () => {
    // Set up a client that receives an extension status before the acknowledgement
    vi.useFakeTimers();
    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());
    try {
      const failures: unknown[] = [];
      void client.send({ type: "get_state" }).catch((error) => failures.push(error));
      transport.emitFrame(readyFrame());
      transport.emitFrame({
        type: "extension_ui_request",
        id: "status",
        method: "setStatus",
        statusKey: "ponytail",
        statusText: "ponytail: FULL",
      });

      // Nobody answers a status update, so a stalled omp still times out.
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
      expect(failures).toEqual([expect.objectContaining({ code: "handshake_timeout" })]);
    } finally {
      client.dispose();
      vi.useRealTimers();
    }
  });

  test("is a no-op after dispose rather than throwing", () => {
    // Set up a disposed connected client

    const { transport, client } = connectedClient();
    client.dispose();

    const writtenBefore = transport.written.length;
    expect(() =>
      client.sendResponse({ type: "extension_ui_response", id: "req-1", cancelled: true }),
    ).not.toThrow();
    expect(transport.written.length).toBe(writtenBefore);
  });
});

describe("OmpClient id correlation", () => {
  test("resolves the correct promise when two commands are in flight concurrently", async () => {
    // Set up two concurrent commands

    const { transport, client } = connectedClient();

    const first = client.send({ type: "get_state" });
    const second = client.send({ type: "get_available_models" });

    const firstFrame = requireWrittenFrame<{ id: string }>(transport, "get_state");
    const secondFrame = requireWrittenFrame<{ id: string }>(transport, "get_available_models");

    // Resolve out of order — second command's response arrives first.
    transport.emitFrame({
      id: secondFrame.id,
      type: "response",
      command: "get_available_models",
      success: true,
      data: { models: [] },
    });
    transport.emitFrame({
      id: firstFrame.id,
      type: "response",
      command: "get_state",
      success: true,
      data: { sessionId: "xyz" },
    });

    expect(await second).toMatchObject({ models: [] });
    expect(await first).toMatchObject({ sessionId: "xyz" });
  });

  test("rejects with RpcCommandError when the response reports failure", async () => {
    // Set up a pending command and its request frame

    const { transport, client } = connectedClient();

    const promise = client.send({ type: "get_state" });
    const frame = requireWrittenFrame<{ id: string }>(transport, "get_state");
    transport.emitFrame({
      id: frame.id,
      type: "response",
      command: "get_state",
      success: false,
      error: "session_busy",
    });

    await expect(promise).rejects.toThrow(RpcCommandError);
  });

  test.each([false, true])(
    "rejects only the failed write's request (queued before handshake: %s)",
    async (queued) => {
      // Fail one command while allowing the other request and handshake to proceed.
      const transport = new FakeAgentTransportAdapter();
      const client = new OmpClient(transport, fakeLogger());
      const write = transport.write.bind(transport);
      transport.write = (frame) => {
        if ("id" in frame && frame.id === "failed") {
          return Promise.reject(new Error("simulated write failure"));
        }

        return write(frame);
      };
      if (!queued) {
        driveHandshake(transport);
      }

      // A failed write must reject its caller without rejecting another in-flight request.
      try {
        const failed = client.send({ type: "get_state", id: "failed" });
        const healthy = client.send({ type: "get_state", id: "healthy" });
        if (queued) {
          driveHandshake(transport);
        }
        transport.emitFrame({
          id: "healthy",
          type: "response",
          command: "get_state",
          success: true,
          data: { sessionId: "still-connected" },
        });

        await expect(failed).rejects.toThrow("simulated write failure");
        expect(await healthy).toMatchObject({ sessionId: "still-connected" });
      } finally {
        client.dispose();
      }
    },
    500,
  );

  test("drops a response whose id matches no pending command", () => {
    // Set up a connected transport without pending commands

    const { transport } = connectedClient();

    // Should not throw even though nothing is pending for this id.
    expect(() =>
      transport.emitFrame({
        id: "unknown-id",
        type: "response",
        command: "get_state",
        success: true,
        data: {},
      }),
    ).not.toThrow();
  });
});

describe("OmpClient tolerant routing", () => {
  test("keeps valid commands when another catalog entry has an unsupported source", () => {
    // Set up a connected client that records events

    const { transport, client } = connectedClient();
    const events: unknown[] = [];
    client.onEvent((event) => events.push(event));

    // One new or malformed entry must not hide the catalog's usable commands.
    transport.emitFrame({
      type: "available_commands_update",
      commands: [
        { name: "rename", source: "builtin", input: { hint: "[title]" } },
        { name: "future", source: "future-source" },
        { name: 3, source: "builtin" },
      ],
    });

    expect(events).toEqual([
      {
        type: "available_commands_update",
        commands: [{ name: "rename", source: "builtin", input: { hint: "[title]" } }],
      },
    ]);
    client.dispose();
  });

  test("rejects a malformed correlated response without waiting for its deadline", async () => {
    // Set up a pending correlated request

    const { transport, client } = connectedClient();
    const settled = client
      .send({ type: "get_state", id: "bad-response" })
      .catch((error: unknown) => error);

    // A response with an id is terminal evidence, even if its success field is invalid.
    transport.emitFrame({
      type: "response",
      id: "bad-response",
      command: "get_state",
      success: "yes",
    });
    const failure = await settled;

    try {
      expect(failure).toMatchObject({ code: "malformed_response" });
    } finally {
      client.dispose();
    }
  });

  test("keeps the CLI's error code and falls back to a generic one", async () => {
    // Two failed commands: one with omp's code, one without.
    const { transport, client } = connectedClient();
    const busy = client
      .send({ type: "clear_context", id: "busy" })
      .catch((error: unknown) => error);
    const uncoded = client
      .send({ type: "clear_context", id: "uncoded" })
      .catch((error: unknown) => error);

    // omp reports a refusal with a code and an internal failure without one.
    transport.emitFrame({
      type: "response",
      id: "busy",
      command: "clear_context",
      success: false,
      error: "Cannot clear the context while busy",
      code: "session_busy",
    });
    transport.emitFrame({
      type: "response",
      id: "uncoded",
      command: "clear_context",
      success: false,
      error: "prompt rebuild failed",
    });

    try {
      expect(await busy).toMatchObject({
        code: "session_busy",
        message: "Cannot clear the context while busy",
      });
      expect(await uncoded).toMatchObject({
        code: "command_failed",
        message: "prompt rebuild failed",
      });
    } finally {
      client.dispose();
    }
  });

  test("validates automatic compaction outcomes without exposing malformed payloads", () => {
    // Record accepted lifecycle frames at the real RPC boundary.
    const { transport, client } = connectedClient();
    const events: unknown[] = [];
    client.onEvent((event) => events.push(event));
    const start = { type: "auto_compaction_start", reason: "threshold", action: "context-full" };
    const end = {
      type: "auto_compaction_end",
      action: "context-full",
      aborted: false,
      willRetry: false,
      result: { summary: "summary", firstKeptEntryId: "u2", tokensBefore: 1 },
    };

    // Invalid outcome fields must not reach the session owner.
    transport.emitFrame(start);
    for (const patch of [{ aborted: undefined }, { result: "private" }, { willRetry: "yes" }]) {
      transport.emitFrame({ ...end, ...patch });
    }
    transport.emitFrame(end);
    expect(events).toEqual([start, end]);
    client.dispose();
  });

  test("logs unused CLI events at debug level without dispatching or answering them", () => {
    // Record diagnostics and observable client effects.
    const logger = fakeLogger();
    const debug: string[] = [];
    logger.debug = (message) => debug.push(message);
    const { transport, client } = connectedClient(logger);
    const events: unknown[] = [];
    client.onEvent((event) => events.push(event));
    transport.written = [];

    // Streaming updates and CLI-only lifecycle events must not flood warnings.
    try {
      for (let index = 0; index < 100; index++) {
        transport.emitFrame({
          type: "tool_stream_update",
          toolCallId: "private-id",
          toolName: "bash",
          update: { text: "private payload" },
        });
      }
      for (const frame of [
        { type: "turn_start" },
        {
          type: "turn_end",
          message: { role: "user", content: "private payload", timestamp: 0 },
          toolResults: [],
        },
        { type: "session_settled" },
      ]) {
        transport.emitFrame(frame);
      }
      for (const request of [
        { method: "setWidget", widgetKey: "private-key", widgetLines: ["private payload"] },
        { method: "setTitle", title: "private payload" },
        { method: "set_editor_text", text: "private payload" },
        { method: "open_url", url: "https://example.com/private" },
      ]) {
        transport.emitFrame({ type: "extension_ui_request", id: "private-id", ...request });
      }

      // Unused frames remain observable without exposing their payloads.
      expect(logger.warnings).toEqual([]);
      expect(events).toEqual([]);
      expect(transport.written).toEqual([]);
      expect(debug.some((message) => message.includes("tool_stream_update"))).toBe(true);
      expect(debug.some((message) => message.includes("extension_ui_request/setWidget"))).toBe(
        true,
      );
      expect(debug.join(" ")).not.toMatch(/private payload|private-id|private-key|example\.com/);
    } finally {
      client.dispose();
    }
  });

  test("drops malformed and unknown events without exposing payloads", () => {
    // Set up a connected client that records warnings and events

    const logger = fakeLogger();
    const warnings = logger.warnings;
    const { transport, client } = connectedClient(logger);
    const events: unknown[] = [];
    client.onEvent((event) => events.push(event));

    // Neither an unknown type nor a malformed known event may reach session code.
    transport.emitFrame({ type: "future-event-secret", text: "private payload" });
    transport.emitFrame({ type: "command_output", text: { secret: "private payload" } });
    transport.emitFrame({ type: "message_update", messageId: "m", assistantMessageEvent: null });
    transport.emitFrame({
      type: "message_update",
      messageId: "m",
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: {} },
    });
    transport.emitFrame({ type: "__proto__", message: "private payload" });
    transport.emitFrame({
      type: "extension_ui_request",
      id: "private-id",
      method: "private-method\nsecret",
    });
    transport.emitFrame({ type: "extension_ui_request", id: "invalid-select", method: "select" });
    transport.emitFrame({ type: "command_output", text: "healthy" });

    expect(events).toEqual([{ type: "command_output", text: "healthy" }]);
    expect(warnings).toHaveLength(7);
    expect(warnings.some((message) => message.includes("command_output"))).toBe(true);
    expect(warnings.some((message) => message.includes("extension_ui_request/select"))).toBe(true);
    expect(warnings.join(" ")).not.toMatch(
      /private payload|future-event-secret|private-method|secret|private-id|__proto__/,
    );
    client.dispose();
  });

  test("answers malformed blocking requests without delivering them to the session", () => {
    // Set up a connected client that records events

    const { transport, client } = connectedClient();
    transport.written = [];
    const events: unknown[] = [];
    client.onEvent((event) => events.push(event));

    // Malformed requests still need an answer on the original id.
    transport.emitFrame({ type: "extension_ui_request", method: "select", id: "select" });
    transport.emitFrame({ type: "host_tool_call", id: "tool", arguments: [] });
    transport.emitFrame({ type: "host_uri_request", id: "uri", operation: "delete" });
    transport.emitFrame({ type: "extension_ui_request", method: "future", id: "future" });
    transport.emitFrame({ type: "extension_ui_request", method: "open_url", id: "url" });
    transport.emitFrame({
      type: "extension_ui_request",
      method: "notify",
      id: "notify",
      message: "Loaded",
      notifyType: "fatal",
    });
    transport.emitFrame({ type: "host_tool_cancel", id: "cancel", targetId: false });

    expect(events).toEqual([]);
    expect(transport.written).toMatchObject([
      { type: "extension_ui_response", id: "select", cancelled: true },
      { type: "host_tool_result", id: "tool", isError: true },
      { type: "host_uri_result", id: "uri", isError: true },
      { type: "extension_ui_response", id: "future", cancelled: true },
    ]);
    client.dispose();
  });
});

describe("OmpClient exit and disposal", () => {
  test("publishes exit evidence once and rejects new commands without writing", async () => {
    // Set up a connected client that records exits

    const { transport, client } = connectedClient();
    const exits: AgentExit[] = [];
    client.onExit((info) => exits.push(info));

    transport.emitExit(null, "process stopped");
    transport.emitExit(1, "duplicate");
    const writtenBefore = transport.written.length;
    const rejection = await client.send({ type: "get_state" }).catch((error: unknown) => error);
    expect(rejection).toBeInstanceOf(RpcCommandError);
    expect(exits).toEqual([{ code: null, stderrTail: "process stopped" }]);
    expect(transport.written.length).toBe(writtenBefore);
  });

  test("drops pre-handshake commands and replies when the process dies", async () => {
    // Set up queued work before the handshake

    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());
    const pending = client.send({ type: "get_state" });
    client.sendResponse({ type: "host_tool_result", id: "queued", result: { content: [] } });
    transport.emitExit(1);
    await expect(pending).rejects.toThrow(RpcCommandError);

    driveHandshake(transport);
    client.sendResponse({ type: "extension_ui_response", id: "late", cancelled: true });
    expect(transport.written).toEqual([]);
  });

  test("does not publish an unexpected exit after intentional disposal", () => {
    // Set up a client that records exit notifications

    const transport = new FakeAgentTransportAdapter();
    const client = new OmpClient(transport, fakeLogger());
    const exits: AgentExit[] = [];
    client.onExit((info) => exits.push(info));
    client.dispose();
    transport.emitExit(0);
    expect(exits).toEqual([]);
  });

  test("rejects every pending command when the transport exits", async () => {
    // Set up a connected client with pending work

    const { transport, client } = connectedClient();

    const promise = client.send({ type: "get_state" });
    transport.emitExit(1);

    await expect(promise).rejects.toThrow(RpcCommandError);
  });

  test("rejects a pending command on dispose", async () => {
    // Set up a connected client with pending work

    const { client } = connectedClient();

    const promise = client.send({ type: "get_state" });
    client.dispose();

    await expect(promise).rejects.toThrow(RpcCommandError);
  });

  test("keeps routing events when an event listener throws", async () => {
    // Set up a connected client whose first listener fails
    const errors: string[] = [];
    const logger = fakeLogger();
    logger.error = (message) => errors.push(message);
    const { transport, client } = connectedClient(logger);
    const delivered: string[] = [];
    client.onEvent(() => {
      throw new Error("listener secret");
    });
    client.onEvent((event) => delivered.push(event.type));

    try {
      // A failing subscriber must not hide events or block a correlated response.
      transport.emitFrame({ type: "agent_start" });
      transport.emitFrame({ type: "command_output", text: "healthy" });
      const pending = client.send({ type: "get_state", id: "after-listener" });
      transport.emitFrame({
        type: "response",
        id: "after-listener",
        command: "get_state",
        success: true,
        data: { sessionId: "still-routed" },
      });

      expect(delivered).toEqual(["agent_start", "command_output"]);
      expect(await pending).toMatchObject({ sessionId: "still-routed" });
      expect(errors.join("\n")).toContain("RPC event listener failed: Error");
      expect(errors.join("\n")).not.toContain("listener secret");
    } finally {
      client.dispose();
    }
  });

  test("publishes a protocol-error exit once and explains rejected commands", async () => {
    // Set up pending work and two exit listeners, the first failing
    const { transport, client } = connectedClient();
    const exits: AgentExit[] = [];
    client.onExit(() => {
      throw new Error("listener secret");
    });
    client.onExit((info) => exits.push(info));
    const pending = client.send({ type: "get_state" });

    try {
      // The protocol reason must reach both the rejected command and later subscribers.
      transport.emitExit(null, "", "protocol_error");
      transport.emitExit(null, "", "protocol_error");

      await expect(pending).rejects.toThrow("RPC protocol error");
      expect(exits).toEqual([{ code: null, stderrTail: "", reason: "protocol_error" }]);
      await expect(client.send({ type: "get_state" })).rejects.toThrow(RpcCommandError);
    } finally {
      client.dispose();
    }
  });

  test("rejects send() called after dispose without ever writing to the transport", async () => {
    // Set up a disposed connected client

    const { transport, client } = connectedClient();
    client.dispose();

    const writtenBefore = transport.written.length;
    await expect(client.send({ type: "get_state" })).rejects.toThrow(RpcCommandError);
    expect(transport.written.length).toBe(writtenBefore);
  });
});

describe("OmpClient abort", () => {
  test.each([false, true])(
    "does not dispatch an aborted command queued before ready (already aborted: %s)",
    async (aborted) => {
      // Set up an unnegotiated client and abort controller

      const transport = new FakeAgentTransportAdapter();
      const client = new OmpClient(transport, fakeLogger());
      try {
        const controller = new AbortController();
        if (aborted) {
          controller.abort();
        }
        const pending = client.send({ type: "get_state" }, { signal: controller.signal });
        controller.abort();
        await expect(pending).rejects.toMatchObject({ code: "aborted" });
        driveHandshake(transport);
        expect(
          transport.written.some((frame) => "type" in frame && frame.type === "get_state"),
        ).toBe(false);
      } finally {
        client.dispose();
      }
    },
  );

  test("rejects with RpcCommandError when the AbortSignal fires before a response arrives", async () => {
    // Set up a connected client and abort controller

    const { client } = connectedClient();

    const controller = new AbortController();
    const promise = client.send({ type: "get_state" }, { signal: controller.signal });
    controller.abort();

    await expect(promise).rejects.toThrow(RpcCommandError);
  });

  test("a late response after abort is silently dropped, not double-resolved", async () => {
    // Set up a pending request and abort controller

    const { transport, client } = connectedClient();

    const controller = new AbortController();
    const promise = client.send({ type: "get_state" }, { signal: controller.signal });
    const frame = requireWrittenFrame<{ id: string }>(transport, "get_state");

    controller.abort();
    await expect(promise).rejects.toThrow(RpcCommandError);

    // The response arrives after abort — must not throw, must not resolve anything new.
    expect(() =>
      transport.emitFrame({
        id: frame.id,
        type: "response",
        command: "get_state",
        success: true,
        data: { sessionId: "late" },
      }),
    ).not.toThrow();
  });
});
