// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { MAX_RPC_FRAME_BYTES } from "@oh-my-pi/pi-coding-agent/modes/rpc/rpc-frame";
import { RpcProtocolError } from "../protocol/errors";

/**
 * Splits UTF-8 text from stdout into complete lines, retaining a partial line
 * across chunks. The transport decodes bytes before passing the text here.
 */
export class LineSplitter {
  #buffer = "";
  #bufferBytes = 0;

  /**
   * Extracts complete lines from one stdout chunk.
   *
   * @param chunk the raw stdout text received
   * @returns complete lines in order; any trailing partial line is retained
   * @throws {RpcProtocolError} when a line exceeds the UTF-8 frame limit
   */
  push(chunk: string): string[] {
    const lines: string[] = [];

    // Scan only new text and reserve one byte for each line's terminating newline.
    let start = 0;
    while (start < chunk.length) {
      const newlineIndex = chunk.indexOf("\n", start);
      const end = newlineIndex < 0 ? chunk.length : newlineIndex;
      const segment = chunk.slice(start, end);
      const bytes = this.#bufferBytes + Buffer.byteLength(segment, "utf8");
      if (bytes + 1 > MAX_RPC_FRAME_BYTES) {
        this.#buffer = "";
        this.#bufferBytes = 0;
        throw new RpcProtocolError(`stdout line exceeds ${MAX_RPC_FRAME_BYTES} bytes`);
      }

      // Retain an unfinished line; complete lines release their accumulated state.
      this.#buffer += segment;
      this.#bufferBytes = bytes;
      if (newlineIndex < 0) {
        break;
      }
      lines.push(this.#buffer);
      this.#buffer = "";
      this.#bufferBytes = 0;
      start = newlineIndex + 1;
    }

    return lines;
  }
}

/**
 * Serializes one outgoing command as a single JSONL line. Outgoing commands
 * are never chunked: the server enforces no size cap on what it reads
 * (packages/coding-agent/src/modes/rpc/rpc-input.ts just splits lines), so
 * large prompts and images need no client-side chunking.
 *
 * @param frame the frame to serialize
 * @returns the frame as one JSONL line with a trailing newline
 */
export function encodeFrame(frame: object): string {
  return `${JSON.stringify(frame)}\n`;
}
