// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { DebugStateSnapshot, EditorHostPort } from "../ports/editor";
import type { HostToolCallResult, HostToolHandlerPort } from "../ports/host-bridge";
import { errorMessage, HostToolError } from "../protocol/errors";
import type { RpcHostToolDefinition } from "../protocol/omp";

/**
 * Connects the editor tools to the host tool port. The session layer depends
 * on the port rather than importing editor implementations directly.
 *
 * @param editor the editor used to execute tool calls
 * @returns the host tool handler
 */
export function buildHostToolHandler(editor: EditorHostPort): HostToolHandlerPort {
  return {
    definitions: hostToolDefinitions,
    handle: async (toolName, args) => handleHostToolCall(toolName, args, editor),
  };
}

/**
 * Defines the editor tools exposed to the agent. The RPC protocol accepts
 * generic JSON Schema definitions, so these names and argument shapes belong
 * to this extension rather than to the CLI.
 *
 * @returns the host tool definitions to register with the CLI
 */
export function hostToolDefinitions(): readonly RpcHostToolDefinition[] {
  return [
    {
      name: "ide_openFile",
      description: "Open a file in the user's editor, optionally at a given line.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Workspace-relative or absolute file path." },
          line: { type: "integer", minimum: 1, description: "1-based line to reveal, if known." },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
    {
      name: "ide_getSelection",
      description: "Get the user's current text selection in the editor, if any.",
      // Registered but not auto-activated (session-tools.ts's
      // autoActivatedRpcToolNames excludes hidden tools) — present for
      // the agent to explicitly reach for, not offered by default
      // alongside the built-in tool catalog.
      hidden: true,
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "ide_getDiagnostics",
      description: "Get the editor's current diagnostics (errors, warnings) for a file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Workspace-relative or absolute file path." },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
    {
      name: "ide_getDebugState",
      description:
        "Get where the user's debug session in VS Code is paused: the focused frame and the call stack of its thread. Read-only; it never returns variable values and never steps or changes breakpoints. Use the debug tool to run a debugger yourself.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  ];
}

/**
 * Builds a single-text-content result, optionally flagged as an error.
 *
 * @param text the message text reported to the agent
 * @param isError whether the tool call failed
 * @returns the host tool result payload
 */
function textResult(text: string, isError = false): HostToolCallResult {
  return { content: [{ type: "text", text }], isError };
}

/**
 * Describes where a stack frame's code lives, so the agent only reads real files.
 *
 * @param frame one frame of the debug state snapshot
 * @returns a file location, a debugger-only location, or a no-source marker
 */
function frameLocation(frame: DebugStateSnapshot["frames"][number]): string {
  if (frame.path) {
    return `${frame.path}:${frame.line}`;
  }
  if (frame.debuggerSource) {
    return `${frame.debuggerSource}:${frame.line} (debugger-only source)`;
  }

  return "(no source)";
}

/**
 * Executes one of hostToolDefinitions() against the real editor ports.
 * Pure delegation — every decision (which file, what line) was already
 * made by the agent; this only translates the call into EditorHostPort calls
 * and reports back what happened, mirroring the bridge principle applied
 * everywhere else in this codebase. Every failure — a validation error
 * (thrown as HostToolError) or an unexpected one from EditorHostPort — is
 * caught here and turned into an isError result rather than propagating:
 * a host tool failure goes back to the **agent**, never a UI toast, and a
 * stale/unregistered call must still get exactly one host_tool_result —
 * a dropped frame is a hung agent turn.
 *
 * @param toolName the host tool being invoked
 * @param args the tool call arguments sent by the agent
 * @param editor the editor port to act through
 * @returns the host tool result payload
 */
export async function handleHostToolCall(
  toolName: string,
  args: Record<string, unknown>,
  editor: EditorHostPort,
): Promise<HostToolCallResult> {
  try {
    return await dispatchHostToolCall(toolName, args, editor);
  } catch (error) {
    return textResult(errorMessage(error), true);
  }
}

/**
 * Validates args per tool name and forwards to the matching editor port.
 *
 * @param toolName the host tool being invoked
 * @param args the tool call arguments sent by the agent
 * @param editor the editor port to act through
 * @returns the host tool result payload
 */
async function dispatchHostToolCall(
  toolName: string,
  args: Record<string, unknown>,
  editor: EditorHostPort,
): Promise<HostToolCallResult> {
  switch (toolName) {
    case "ide_openFile": {
      const path = args.path;
      if (typeof path !== "string" || path.trim() === "") {
        throw new HostToolError('ide_openFile requires a non-empty string "path" argument.');
      }
      // Reject a bad line before opening, so a failed call leaves the editor untouched.
      const line = args.line;
      if (line !== undefined && (typeof line !== "number" || !Number.isInteger(line) || line < 1)) {
        throw new HostToolError('ide_openFile "line" must be an integer of at least 1.');
      }
      await editor.openFile(path, line as number | undefined);

      return textResult(`Opened ${path}${line !== undefined ? ` at line ${line}` : ""}.`);
    }
    case "ide_getSelection": {
      const selection = editor.selection();
      if (!selection) {
        return textResult("No active selection.");
      }

      return textResult(
        `${selection.path}:${selection.startLine}-${selection.endLine}\n${selection.text}`,
      );
    }
    case "ide_getDiagnostics": {
      const path = args.path;
      // An empty path resolves to the workspace folder, which would report a false "No diagnostics.".
      if (typeof path !== "string" || path.trim() === "") {
        throw new HostToolError('ide_getDiagnostics requires a non-empty string "path" argument.');
      }
      const diagnostics = editor.diagnostics(path);
      if (diagnostics.length === 0) {
        return textResult("No diagnostics.");
      }
      const lines = diagnostics.map((d) => `${d.path}:${d.line} [${d.severity}] ${d.message}`);

      return textResult(lines.join("\n"));
    }
    case "ide_getDebugState": {
      const state = await editor.debugState();
      if (!state) {
        return textResult("No paused debug session.");
      }
      // Mark the focused frame so the agent knows which location the user is looking at.
      const frames = state.frames.map((frame, index) => {
        const marker = index === state.focusedIndex ? ">" : " ";
        return `${marker} ${frame.name}  ${frameLocation(frame)}`;
      });
      const lines = [
        `Session "${state.sessionName}" (${state.sessionType}), thread ${state.threadId} paused.`,
        ...frames,
      ];
      if (state.focusedIndex === undefined) {
        lines.push(
          "Focused frame unknown: it is beyond the frames shown, or the debugger renumbered its frames.",
        );
      }

      return textResult(lines.join("\n"));
    }
    default:
      throw new HostToolError(`Unknown host tool "${toolName}".`);
  }
}
