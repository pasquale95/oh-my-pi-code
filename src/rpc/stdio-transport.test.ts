// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  RpcFrameEncoder,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLogger } from "../../test/fakes/logger";
import type { CliSpec } from "../ports/cli";
import type { AgentExit } from "../ports/transport";
import type { RawFrame } from "../protocol/omp";
import { StdioAgentTransportAdapter } from "./stdio-transport";

/**
 * Polls until `predicate()` is true or the timeout elapses, instead of a
 * fixed sleep — real child processes have OS-scheduling-dependent timing,
 * and a fixed sleep either wastes time or is a source of flakiness.
 */
async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitUntil timed out");
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

const tempDirs: string[] = [];
const transports: StdioAgentTransportAdapter[] = [];

afterEach(() => {
  for (const transport of transports.splice(0)) {
    transport.dispose();
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The shell reads the script as a plain file: macOS can hold back a new executable for seconds
// on its first run, which is longer than these tests wait.
function makeFakeOmpScript(script: string): CliSpec {
  const dir = mkdtempSync(join(tmpdir(), "omp-transport-fake-"));
  tempDirs.push(dir);
  const binPath = join(dir, "fake-omp.sh");
  writeFileSync(binPath, script);

  return { command: "/bin/sh", args: [binPath], cwd: dir, env: {}, version: "18.0.3" };
}

function encodedChunks(frame: object): string {
  const encoder = new RpcFrameEncoder();
  encoder.setProtocolVersion(2);

  return Array.from(encoder.encodeFrames(frame)).join("");
}

/**
 * Encodes a frame into its individual protocol-v2 chunk lines.
 *
 * @param frame the logical frame to split
 * @returns one entry per chunk, each ending with a newline
 */
function chunkLines(frame: object): string[] {
  const encoder = new RpcFrameEncoder();
  encoder.setProtocolVersion(2);

  return Array.from(encoder.encodeFrames(frame));
}

describe("StdioAgentTransportAdapter", () => {
  test("emits frames parsed from stdout lines", async () => {
    // Set up a child that writes a ready frame

    const spec = makeFakeOmpScript(
      `#!/bin/sh\necho '{"type":"ready","protocolVersion":1}'\nsleep 5\n`,
    );
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    const frames: object[] = [];
    transport.onFrame((frame) => frames.push(frame));

    await transport.start();
    await waitUntil(() => frames.length > 0);

    expect(frames).toEqual([{ type: "ready", protocolVersion: 1 }]);
    expect(transport.alive).toBe(true);
  });

  test("terminates on newline-free overflow and ignores output during shutdown", async () => {
    // The child emits a valid frame once its input ends, to expose processing after failure.
    const spec = makeFakeOmpScript(
      `#!/bin/sh\nprintf '%s' '${"x".repeat(MAX_RPC_FRAME_BYTES)}'\ncat >/dev/null\nprintf '\\n%s\\n' '{"type":"notice","message":"late"}'\n`,
    );
    const errors: string[] = [];
    const logger = fakeLogger();
    logger.error = (message) => errors.push(message);
    const transport = new StdioAgentTransportAdapter(spec, logger);
    transports.push(transport);
    const frames: RawFrame[] = [];
    const exits: AgentExit[] = [];
    transport.onFrame((frame) => frames.push(frame));
    transport.onExit((info) => exits.push(info));

    // Overflow must stop the child without waiting for a newline or explicit disposal.
    await transport.start();
    await waitUntil(() => exits.length > 0);
    expect(transport.alive).toBe(false);
    expect(exits).toHaveLength(1);
    expect(frames).toEqual([]);
    expect(errors.some((message) => message.includes("protocol error"))).toBe(true);
    expect(errors.join("")).not.toContain("x".repeat(100));
  });

  test("fails the transport when chunks arrive before protocol v2 is enabled", async () => {
    // Set up chunked output before protocol negotiation

    const chunks = encodedChunks({ type: "notice", message: "x".repeat(1_100_000) });
    const spec = makeFakeOmpScript(`#!/bin/sh\ncat <<'EOF'\n${chunks}EOF\nsleep 5\n`);
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);
    const frames: object[] = [];
    transport.onFrame((frame) => frames.push(frame));

    await transport.start();
    await waitUntil(() => !transport.alive);

    expect(frames).toEqual([]);
  });

  test("decodes upstream chunk frames after protocol v2 is enabled", async () => {
    // Set up chunked output after a ready frame

    const chunks = encodedChunks({ type: "notice", message: "x".repeat(1_100_000) });
    const spec = makeFakeOmpScript(
      `#!/bin/sh\necho '{"type":"ready","protocolVersion":1}'\nsleep 0.05\ncat <<'EOF'\n${chunks}EOF\nsleep 5\n`,
    );
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);
    const frames: RawFrame[] = [];
    transport.onFrame((frame) => {
      frames.push(frame);
      if (frame.type === "ready") {
        transport.enableProtocolV2();
      }
    });

    await transport.start();
    await waitUntil(() => frames.length === 2);

    expect(frames.map((frame) => frame.type)).toEqual(["ready", "notice"]);
  });

  test("is alive immediately after start and not alive after the child exits", async () => {
    // Set up a child that exits after writing

    const spec = makeFakeOmpScript(`#!/bin/sh\necho '{"type":"ready","protocolVersion":1}'\n`);
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    let exitInfo: AgentExit | undefined;
    transport.onExit((info) => {
      exitInfo = info;
    });

    await transport.start();
    expect(transport.alive).toBe(true);

    await waitUntil(() => exitInfo !== undefined);
    expect(transport.alive).toBe(false);
    expect(exitInfo?.code).toBe(0);
  });

  test("captures a tail of stderr on exit", async () => {
    // Set up a child that writes stderr before failing

    const spec = makeFakeOmpScript(`#!/bin/sh\necho "line one" >&2\necho "line two" >&2\nexit 1\n`);
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    let exitInfo: AgentExit | undefined;
    transport.onExit((info) => {
      exitInfo = info;
    });

    await transport.start();
    await waitUntil(() => exitInfo !== undefined);

    expect(exitInfo?.code).toBe(1);
    expect(exitInfo?.stderrTail).toContain("line one");
    expect(exitInfo?.stderrTail).toContain("line two");
  });

  test("delivers buffered output before notifying listeners that the child exited", async () => {
    // A descendant keeps the pipes open briefly after the main process exits.
    const spec = makeFakeOmpScript(
      `#!/bin/sh\n(sleep 0.05; echo '{"type":"notice","message":"final output"}'; echo "final stderr" >&2) &\nexit 1\n`,
    );
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);
    const frames: object[] = [];
    let framesAtExit: object[] = [];
    let exitInfo: AgentExit | undefined;
    transport.onFrame((frame) => frames.push(frame));
    transport.onExit((info) => {
      framesAtExit = [...frames];
      exitInfo = info;
    });

    // Exit must describe the drained stream rather than discard its final frames.
    await transport.start();
    await waitUntil(() => exitInfo !== undefined);
    expect(framesAtExit).toEqual([{ type: "notice", message: "final output" }]);
    expect(exitInfo?.stderrTail).toContain("final stderr");
    expect(transport.alive).toBe(false);
  });

  test("reports process death without waiting indefinitely for inherited pipes", async () => {
    // An inherited output pipe must not keep the disconnected state waiting.
    const spec = makeFakeOmpScript(`#!/bin/sh\nsleep 2 &\nexit 0\n`);
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);
    const exited = new Promise<AgentExit>((resolve) => transport.onExit(resolve));

    // The test deadline leaves room for draining but not for the descendant's lifetime.
    await transport.start();
    expect((await exited).code).toBe(0);
    expect(transport.alive).toBe(false);
  }, 1000);

  test("write() rejects once the transport is dead", async () => {
    // Set up a child that exits immediately

    const spec = makeFakeOmpScript(`#!/bin/sh\nexit 0\n`);
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    await transport.start();
    await waitUntil(() => !transport.alive);

    await expect(transport.write({ type: "get_state" })).rejects.toThrow();
  });

  test("a cancellation write fails safely when the CLI has closed stdin", async () => {
    // Close stdin before announcing readiness, but keep the child running.
    const spec = makeFakeOmpScript(
      `#!/bin/sh\nexec 0<&-\ntrap 'exit 0' TERM\necho '{"type":"ready"}'\nwhile true; do sleep 0.05; done\n`,
    );
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);
    const ready = Promise.withResolvers<void>();
    const exited = Promise.withResolvers<AgentExit>();
    transport.onFrame(() => ready.resolve());
    transport.onExit(exited.resolve);
    await transport.start();
    await ready.promise;

    // The write callback and stream can report failures separately. Shutdown must still finish.
    const reply = transport
      .write({ type: "extension_ui_response", id: "startup", cancelled: true })
      .catch(() => {});
    transport.dispose();
    await reply;
    expect((await exited.promise).code).toBe(0);
  });

  test("dispose() sends SIGTERM to a CLI that keeps running after its input ends", async () => {
    // Set up a child that ignores end of input and waits for termination

    const spec = makeFakeOmpScript(
      `#!/bin/sh\ntrap 'exit 0' TERM\nwhile true; do sleep 0.05; done\n`,
    );
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    let exited = false;
    transport.onExit(() => {
      exited = true;
    });

    await transport.start();
    expect(transport.alive).toBe(true);

    // Nothing more can be written once shutdown begins.
    transport.dispose();
    expect(transport.alive).toBe(false);
    await waitUntil(() => exited, 5000);
    expect(exited).toBe(true);
  });

  test("dispose() lets the CLI read replies written just before it", async () => {
    // Set up a child that records each line, end of input, and termination
    const dir = mkdtempSync(join(tmpdir(), "omp-transport-fake-"));
    tempDirs.push(dir);
    const log = join(dir, "log.txt");
    const script = join(dir, "cli.js");
    writeFileSync(
      script,
      `
      const { appendFileSync } = require("node:fs");
      const record = (entry) => appendFileSync(${JSON.stringify(log)}, entry + "\\n");
      process.on("SIGTERM", () => { record("SIGTERM"); process.exit(0); });
      require("node:readline").createInterface({ input: process.stdin })
        .on("line", (line) => record(line))
        .on("close", () => { record("EOF"); process.exit(0); });
      process.stdout.write("{\\"type\\":\\"ready\\"}\\n");
      `,
    );
    const transport = new StdioAgentTransportAdapter(
      { command: process.execPath, args: [script], cwd: dir, env: {}, version: "18.0.3" },
      fakeLogger(),
    );
    transports.push(transport);
    const ready = Promise.withResolvers<void>();
    transport.onFrame(() => ready.resolve());
    const exited = Promise.withResolvers<void>();
    transport.onExit(() => exited.resolve());
    await transport.start();
    await ready.promise;

    // A cancellation written right before shutdown must reach the CLI before input ends.
    void transport.write({ type: "extension_ui_response", id: "startup", cancelled: true });
    transport.dispose();
    await exited.promise;
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      JSON.stringify({ type: "extension_ui_response", id: "startup", cancelled: true }),
      "EOF",
    ]);
  });

  test("drops non-JSON stdout lines without throwing", async () => {
    // Set up mixed stdout output

    const spec = makeFakeOmpScript(
      `#!/bin/sh\necho 'not json at all'\necho '{"type":"notice","message":"ok"}'\nsleep 5\n`,
    );
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    const frames: object[] = [];
    transport.onFrame((frame) => frames.push(frame));

    await transport.start();
    await waitUntil(() => frames.length > 0);

    expect(frames).toEqual([{ type: "notice", message: "ok" }]);
  });

  test("stops the CLI when a chunk sequence is invalid", async () => {
    // Set up a sequence that skips a chunk before two valid frames arrive, from a child that
    // exits once its input ends
    const chunks = chunkLines({ type: "notice", message: "x".repeat(1_100_000) });
    const laterFrames = [
      JSON.stringify({ type: "agent_start" }),
      JSON.stringify({ type: "agent_end", messages: [] }),
    ]
      .map((line) => `${line}\n`)
      .join("");
    const spec = makeFakeOmpScript(
      `#!/bin/sh\ncat <<'EOF'\n${chunks[0]}${chunks[2]}${laterFrames}EOF\ncat >/dev/null\n`,
    );
    const errors: string[] = [];
    const logger = fakeLogger();
    logger.error = (message) => errors.push(message);
    const transport = new StdioAgentTransportAdapter(spec, logger);
    transports.push(transport);
    transport.enableProtocolV2();
    const frames: RawFrame[] = [];
    const exits: AgentExit[] = [];
    transport.onFrame((frame) => frames.push(frame));
    transport.onExit((info) => exits.push(info));

    // The loss of a logical frame must end the connection instead of silently dropping later frames.
    await transport.start();
    await waitUntil(() => exits.length > 0);
    expect(transport.alive).toBe(false);
    expect(exits).toHaveLength(1);
    expect(exits[0]?.reason).toBe("protocol_error");
    expect(frames).toEqual([]);
    expect(errors.some((message) => message.includes("protocol error"))).toBe(true);
    expect(errors.join("")).not.toContain("x".repeat(100));
    await expect(transport.write({ type: "get_state" })).rejects.toThrow();
  });

  test("keeps delivering when a frame listener throws", async () => {
    // Set up a batch of frames followed by a frame in a later chunk
    const spec = makeFakeOmpScript(
      `#!/bin/sh\nprintf '%s\\n' '{"type":"first"}' '{"type":"second"}'\nsleep 0.1\nprintf '%s\\n' '{"type":"later"}'\nsleep 5\n`,
    );
    const errors: string[] = [];
    const logger = fakeLogger();
    logger.error = (message) => errors.push(message);
    const transport = new StdioAgentTransportAdapter(spec, logger);
    transports.push(transport);
    const attempted: string[] = [];
    const delivered: string[] = [];
    transport.onFrame((frame) => {
      const type = String(frame.type);
      attempted.push(type);
      if (type === "first") {
        throw new Error("listener secret");
      }
    });
    transport.onFrame((frame) => delivered.push(String(frame.type)));

    // One failing subscriber must not hide the rest of the batch or later output.
    await transport.start();
    await waitUntil(() => delivered.length === 3);
    expect(attempted).toEqual(["first", "second", "later"]);
    expect(delivered).toEqual(["first", "second", "later"]);
    expect(transport.alive).toBe(true);
    expect(errors.join("\n")).toContain("RPC frame listener failed: Error");
    expect(errors.join("\n")).not.toContain("listener secret");
  });

  test("keeps notifying exits when an exit listener throws", async () => {
    // Set up a child that exits after writing
    const spec = makeFakeOmpScript(`#!/bin/sh\nexit 1\n`);
    const errors: string[] = [];
    const logger = fakeLogger();
    logger.error = (message) => errors.push(message);
    const transport = new StdioAgentTransportAdapter(spec, logger);
    transports.push(transport);
    const notified: AgentExit[] = [];
    transport.onExit(() => {
      throw new Error("listener secret");
    });
    transport.onExit((info) => notified.push(info));

    // A throwing subscriber must not suppress the remaining exit notifications.
    await transport.start();
    await waitUntil(() => notified.length > 0);
    expect(notified).toHaveLength(1);
    expect(notified[0]?.code).toBe(1);
    expect(errors.join("\n")).toContain("RPC exit listener failed: Error");
    expect(errors.join("\n")).not.toContain("listener secret");
  });

  test("rejects start() when the command does not exist", async () => {
    // Set up a transport with a missing executable

    const spec: CliSpec = {
      command: "/nonexistent/definitely-not-omp",
      args: [],
      cwd: "/",
      env: {},
      version: "0",
    };
    const transport = new StdioAgentTransportAdapter(spec, fakeLogger());
    transports.push(transport);

    await expect(transport.start()).rejects.toThrow();
  });
});
