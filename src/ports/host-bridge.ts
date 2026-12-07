// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type {
  RpcHostToolDefinition,
  RpcHostUriRequest,
  RpcHostUriResult,
  RpcHostUriSchemeDefinition,
} from "../protocol/omp";

/**
 * Payload returned to omp for one host tool call.
 */
export type HostToolCallResult = {
  // Text content blocks returned to omp.
  readonly content: readonly {
    // Discriminator for a text content block.
    readonly type: "text";
    // Text emitted by the host tool.
    readonly text: string;
  }[];
  // Whether omp should treat the tool result as a failure.
  readonly isError?: boolean;
};

/**
 * Registers and answers RPC host tool calls through the editor adapter.
 */
export interface HostToolHandlerPort {
  /**
   * Lists the host tools advertised to omp.
   *
   * @returns the tool definitions
   */
  definitions(): readonly RpcHostToolDefinition[];
  /**
   * Executes one host tool call.
   *
   * @param toolName name of the tool
   * @param args tool input arguments
   * @returns the tool's result
   */
  handle(toolName: string, args: Record<string, unknown>): Promise<HostToolCallResult>;
}

/**
 * Registers and answers `host_uri_request` for the `vscode` scheme —
 * same layering reason as HostToolHandlerPort: session/ cannot import
 * ide/host-uris.ts, which needs a VscodeEnv to read the live buffer.
 */
export interface HostUriHandlerPort {
  /**
   * Lists the URI schemes advertised to omp.
   *
   * @returns the scheme definitions
   */
  schemes(): readonly RpcHostUriSchemeDefinition[];
  /**
   * Satisfies one vscode-scheme URI request.
   *
   * @param request the request to serve
   * @returns the result returned to omp
   */
  handle(request: RpcHostUriRequest): Promise<RpcHostUriResult>;
}
