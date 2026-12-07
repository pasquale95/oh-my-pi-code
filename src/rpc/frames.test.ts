// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  MAX_RPC_FRAME_BYTES,
  MAX_RPC_REASSEMBLED_BYTES,
  RpcFrameDecoder,
  RpcFrameEncoder,
} from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { describe, expect, test } from "bun:test";
import type { RawFrame } from "../protocol/omp";
import { LineSplitter, encodeFrame } from "./frames";

import { RpcProtocolError } from "../protocol/errors";
function chunksFor(payload: object): RawFrame[] {
  const encoder = new RpcFrameEncoder();
  encoder.setProtocolVersion(2);

  return Array.from(encoder.encodeFrames(payload), (line) => JSON.parse(line) as RawFrame);
}

describe("RpcFrameDecoder", () => {
  test("passes through a plain (non-chunked) frame unchanged", () => {
    const decoder = new RpcFrameDecoder();
    const frame = { type: "ready", protocolVersion: 1 };
    expect(decoder.push(frame)).toEqual(frame);
  });

  test("reassembles chunks emitted by the upstream encoder", () => {
    const decoder = new RpcFrameDecoder();
    const payload = {
      type: "notice",
      data: { big: "x".repeat(1_100_000) },
    };
    const chunks = chunksFor(payload);
    expect(chunks.length).toBeGreaterThanOrEqual(2);

    let result: object | undefined;
    for (const chunk of chunks) {
      result = decoder.push(chunk);
    }
    expect(result).toEqual(payload);
  });

  test("returns undefined while a sequence is still buffering", () => {
    const decoder = new RpcFrameDecoder();
    const chunks = chunksFor({ type: "notice", data: { big: "x".repeat(1_100_000) } });
    expect(decoder.push(chunks[0])).toBeUndefined();
  });

  test("throws on an out-of-order chunk index", () => {
    const decoder = new RpcFrameDecoder();
    const chunks = chunksFor({ type: "notice", data: { big: "x".repeat(1_100_000) } });
    decoder.push(chunks[0]);
    expect(() => decoder.push(chunks[chunks.length - 1])).toThrow(Error);
  });

  test("throws when a plain frame interrupts a pending chunk sequence", () => {
    const decoder = new RpcFrameDecoder();
    const chunks = chunksFor({ type: "notice", data: { big: "x".repeat(1_100_000) } });
    decoder.push(chunks[0]);
    expect(() => decoder.push({ type: "notice", message: "unrelated" })).toThrow(Error);
  });

  test("throws when count is below the minimum of 2", () => {
    const decoder = new RpcFrameDecoder();
    expect(() =>
      decoder.push({
        type: "rpc_chunk",
        chunkId: "c1",
        index: 0,
        count: 1,
        byteLength: MAX_RPC_FRAME_BYTES,
        data: Buffer.from("{}").toString("base64"),
      }),
    ).toThrow(Error);
  });

  test("throws when byteLength exceeds the reassembly ceiling", () => {
    const decoder = new RpcFrameDecoder();
    expect(() =>
      decoder.push({
        type: "rpc_chunk",
        chunkId: "c1",
        index: 0,
        count: 2,
        byteLength: MAX_RPC_REASSEMBLED_BYTES + 1,
        data: Buffer.from("{}").toString("base64"),
      }),
    ).toThrow(Error);
  });

  test("rejects malformed and non-canonical base64 payload data", () => {
    const decoder = new RpcFrameDecoder();
    for (const data of ["!!!!", "Y Q==", "YQ", "YR=="]) {
      expect(() =>
        decoder.push({
          type: "rpc_chunk",
          chunkId: "c1",
          index: 0,
          count: 2,
          byteLength: MAX_RPC_FRAME_BYTES,
          data,
        }),
      ).toThrow(Error);
    }
  });

  test("throws when a new sequence does not start at index 0", () => {
    const decoder = new RpcFrameDecoder();
    expect(() =>
      decoder.push({
        type: "rpc_chunk",
        chunkId: "c1",
        index: 1,
        count: 2,
        byteLength: MAX_RPC_FRAME_BYTES,
        data: Buffer.from("{}").toString("base64"),
      }),
    ).toThrow(Error);
  });

  test("throws when chunkId changes mid-sequence", () => {
    const decoder = new RpcFrameDecoder();
    const chunks = chunksFor({ type: "notice", data: { big: "x".repeat(1_100_000) } });
    decoder.push(chunks[0]);
    const wrongIdChunk = { ...chunks[1], chunkId: "chunk-b" };
    expect(() => decoder.push(wrongIdChunk)).toThrow(Error);
  });

  test("throws when a non-object, non-chunk value arrives", () => {
    const decoder = new RpcFrameDecoder();
    expect(() => decoder.push("just a string")).toThrow(Error);
    expect(() => decoder.push(42)).toThrow(Error);
    expect(() => decoder.push(null)).toThrow(Error);
  });

  test("throws when an array masquerades as a frame", () => {
    const decoder = new RpcFrameDecoder();
    expect(() => decoder.push([1, 2, 3])).toThrow(Error);
  });
});

describe("LineSplitter", () => {
  test("splits a single chunk containing multiple complete lines", () => {
    const splitter = new LineSplitter();
    expect(splitter.push('{"a":1}\n{"b":2}\n')).toEqual(['{"a":1}', '{"b":2}']);
  });

  test("buffers a partial line across pushes", () => {
    const splitter = new LineSplitter();
    expect(splitter.push('{"a":1}\n{"partial":')).toEqual(['{"a":1}']);
    expect(splitter.push('"done"}\n')).toEqual(['{"partial":"done"}']);
  });

  test("returns an empty array when no newline has arrived yet", () => {
    const splitter = new LineSplitter();
    expect(splitter.push("no newline here")).toEqual([]);
  });

  test("handles a lone newline as an empty line", () => {
    const splitter = new LineSplitter();
    expect(splitter.push("\n")).toEqual([""]);
  });

  test("is UTF-8 safe across multi-byte characters split at a chunk boundary", () => {
    const splitter = new LineSplitter();
    const line = '{"emoji":"🎉🚀"}\n';
    // Simulate the string arriving in two arbitrary slices (already
    // decoded to a JS string, since the transport decodes bytes to utf8
    // before handing lines to this splitter).
    const mid = Math.floor(line.length / 2);
    expect(splitter.push(line.slice(0, mid))).toEqual([]);
    expect(splitter.push(line.slice(mid))).toEqual(['{"emoji":"🎉🚀"}']);
  });

  test("accepts the UTF-8 byte boundary including its newline across pushes", () => {
    const splitter = new LineSplitter();
    const prefix = "é".repeat((MAX_RPC_FRAME_BYTES - 2) / 2);
    expect(splitter.push(prefix)).toEqual([]);
    expect(splitter.push("x")).toEqual([]);
    expect(splitter.push("\n")).toEqual([`${prefix}x`]);
  });

  test("rejects oversized complete and partial lines and discards retained text", () => {
    // Each case catches a bypass through chunk boundaries, newlines or UTF-8 sizing.
    for (const chunks of [
      ["x".repeat(MAX_RPC_FRAME_BYTES)],
      ["x".repeat(MAX_RPC_FRAME_BYTES) + "\n"],
      ["x".repeat(MAX_RPC_FRAME_BYTES - 1), "x"],
      ["x".repeat(MAX_RPC_FRAME_BYTES - 1), "x\n"],
      ["é".repeat(MAX_RPC_FRAME_BYTES / 2)],
    ]) {
      const splitter = new LineSplitter();
      for (const chunk of chunks.slice(0, -1)) {
        splitter.push(chunk);
      }
      expect(() => splitter.push(chunks[chunks.length - 1]!)).toThrow(RpcProtocolError);
      expect(splitter.push('{"ok":true}\n')).toEqual(['{"ok":true}']);
    }
  });

  test("applies the limit per line rather than per stdout chunk", () => {
    const splitter = new LineSplitter();
    const line = "x".repeat(MAX_RPC_FRAME_BYTES - 1);
    expect(splitter.push(`${line}\n${line}\npartial`)).toEqual([line, line]);
    expect(splitter.push(" end\n")).toEqual(["partial end"]);
  });
});

describe("encodeFrame", () => {
  test("serializes a frame as a single JSONL line with trailing newline", () => {
    expect(encodeFrame({ type: "negotiate_protocol", protocolVersion: 2 })).toBe(
      '{"type":"negotiate_protocol","protocolVersion":2}\n',
    );
  });

  test("round-trips through JSON.parse", () => {
    const frame = { id: "abc", type: "get_state" };
    const encoded = encodeFrame(frame);
    expect(JSON.parse(encoded.trimEnd())).toEqual(frame);
  });
});
