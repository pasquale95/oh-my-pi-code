// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import { ApprovalRouter, isApprovalRequest, type SelectUiRequest } from "./approval-router";
import type { ActiveTool } from "./transcript-store";

function approvalRequest(title: string, id = "req-1"): SelectUiRequest {
  return { id, title, options: ["Approve", "Deny"] };
}

function activeTool(toolCallId: string, name: string): ActiveTool {
  return { toolCallId, name, args: {} };
}

describe("ApprovalRouter.attach — exactly one pending tool", () => {
  test("attaches to the single pending tool whose name matches the title", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("Allow tool: bash"), [
      activeTool("tc1", "bash"),
    ]);
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc1", toolName: "bash" });
  });

  test("ignores unrelated pending tools with different names", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("Allow tool: write"), [
      activeTool("tc1", "bash"),
      activeTool("tc2", "write"),
    ]);
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc2", toolName: "write" });
  });

  test("parses only the title's first line, ignoring additional reason/detail lines", () => {
    const router = new ApprovalRouter();
    const title = "Allow tool: edit\nReason: writes outside the workspace\nsrc/foo.ts";
    const attachment = router.attach(approvalRequest(title), [activeTool("tc1", "edit")]);
    expect(attachment).toEqual({ requestId: "req-1", toolCallId: "tc1", toolName: "edit" });
  });
});

describe("ApprovalRouter.attach — several pending tools with the same name", () => {
  test("renders unattached (toolCallId absent) when the name is genuinely ambiguous", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("Allow tool: bash"), [
      activeTool("tc1", "bash"),
      activeTool("tc2", "bash"),
    ]);
    expect(attachment).toEqual({ requestId: "req-1", toolName: "bash" });
    expect(attachment.toolCallId).toBeUndefined();
  });
});

describe("ApprovalRouter.attach — no pending tool matches", () => {
  test("renders unattached when no active tool has that name", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("Allow tool: bash"), []);
    expect(attachment).toEqual({ requestId: "req-1", toolName: "bash" });
  });

  test("renders unattached when pending tools exist but none match the name", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("Allow tool: write"), [
      activeTool("tc1", "bash"),
    ]);
    expect(attachment).toEqual({ requestId: "req-1", toolName: "write" });
  });
});

describe("ApprovalRouter.attach — an unparseable title", () => {
  test("renders unattached with no toolName when the title doesn't match the Allow-tool pattern", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("Some other kind of prompt entirely"), [
      activeTool("tc1", "bash"),
    ]);
    expect(attachment).toEqual({ requestId: "req-1" });
  });

  test("renders unattached for an empty title", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest(""), [activeTool("tc1", "bash")]);
    expect(attachment).toEqual({ requestId: "req-1" });
  });

  test("a mis-parse never removes the requestId — the modal is still answerable", () => {
    const router = new ApprovalRouter();
    const attachment = router.attach(approvalRequest("garbage", "req-99"), []);
    expect(attachment.requestId).toBe("req-99");
  });
});

describe("ApprovalRouter.attach — non-approval-shaped select requests", () => {
  test("renders unattached when options aren't exactly [Approve, Deny] (e.g. an ask-tool select)", () => {
    const router = new ApprovalRouter();
    const request: SelectUiRequest = {
      id: "req-1",
      title: "Allow tool: bash",
      options: ["Yes", "No", "Other (type your own)"],
    };
    const attachment = router.attach(request, [activeTool("tc1", "bash")]);
    expect(attachment).toEqual({ requestId: "req-1" });
  });

  test("renders unattached when there's only one option", () => {
    const router = new ApprovalRouter();
    const request: SelectUiRequest = { id: "req-1", title: "Allow tool: bash", options: ["OK"] };
    expect(router.attach(request, [activeTool("tc1", "bash")])).toEqual({ requestId: "req-1" });
  });
});

function bashTool(toolCallId: string, command: string): ActiveTool {
  return { toolCallId, name: "bash", args: { command } };
}

function bashTitle(command: string): string {
  const shown =
    command.length <= 2000
      ? command
      : `${command.slice(0, 2000)}[…${command.length - 2000}ch elided…]`;

  return `Allow tool: bash\nCommand: ${shown}`;
}

describe("ApprovalRouter.attach — parallel calls of one tool", () => {
  test("attaches each approval to the call whose command it shows", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "rm -rf build")];
    expect(router.attach(approvalRequest(bashTitle("rm -rf build")), tools).toolCallId).toBe("tc2");
    expect(router.attach(approvalRequest(bashTitle("ls")), tools).toolCallId).toBe("tc1");
  });

  test("a short command never matches a longer one that starts with it", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "ls -la")];
    expect(router.attach(approvalRequest(bashTitle("ls -la")), tools).toolCallId).toBe("tc2");
  });

  test("commands that differ only in the last character are told apart", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "echo a"), bashTool("tc2", "echo b")];
    expect(router.attach(approvalRequest(bashTitle("echo b")), tools).toolCallId).toBe("tc2");
  });

  test("excludes a call another approval already holds", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "ls")];
    const attachment = router.attach(approvalRequest(bashTitle("ls")), tools, new Set(["tc1"]));
    expect(attachment.toolCallId).toBe("tc2");
  });

  test("identical commands stay unattached", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "ls")];
    expect(router.attach(approvalRequest(bashTitle("ls")), tools).toolCallId).toBeUndefined();
  });

  test("a long elided command matches by its shown prefix and total length", () => {
    const router = new ApprovalRouter();
    const head = "a".repeat(2000);
    const mine = `${head}${"x".repeat(500)}`;
    const tools = [bashTool("tc1", `${head}${"y".repeat(900)}`), bashTool("tc2", mine)];
    expect(router.attach(approvalRequest(bashTitle(mine)), tools).toolCallId).toBe("tc2");
  });

  test("long commands with the same prefix and length stay unattached", () => {
    const router = new ApprovalRouter();
    const head = "a".repeat(2000);
    const tools = [bashTool("tc1", `${head}x`), bashTool("tc2", `${head}y`)];
    expect(router.attach(approvalRequest(bashTitle(`${head}x`)), tools).toolCallId).toBeUndefined();
  });
});

describe("isApprovalRequest", () => {
  const title = "Allow tool: bash";

  test("accepts the plain pair and the grant and session variants", () => {
    expect(isApprovalRequest({ title, options: ["Approve", "Deny"] })).toBe(true);
    expect(
      isApprovalRequest({
        title,
        options: ["Always Approve", "Approve Once", "Approve bash for this session", "Deny"],
      }),
    ).toBe(true);
  });

  test("rejects other prompts, including ones that offer Approve", () => {
    expect(
      isApprovalRequest({ title: "Plan ready", options: ["Approve", "Revise", "Abort"] }),
    ).toBe(false);
    expect(isApprovalRequest({ title: "Pick", options: ["Approve", "Deny"] })).toBe(false);
    expect(isApprovalRequest({ title, options: ["Yes", "No"] })).toBe(false);
  });
});

describe("ApprovalRouter.attach — arguments that share text", () => {
  test("a command that ends with another command's text is told apart", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "echo ls")];
    expect(router.attach(approvalRequest(bashTitle("echo ls")), tools).toolCallId).toBe("tc2");
    expect(router.attach(approvalRequest(bashTitle("ls")), tools).toolCallId).toBe("tc1");
  });

  test("a line inside a multi-line command is not another command", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "echo a\nls")];
    expect(router.attach(approvalRequest(bashTitle("echo a\nls")), tools).toolCallId).toBe("tc2");
  });

  test("writes with identical content are told apart by their path", () => {
    const router = new ApprovalRouter();
    const write = (toolCallId: string, path: string): ActiveTool => ({
      toolCallId,
      name: "write",
      args: { path, content: "hello" },
    });
    const tools = [write("tc1", "a.txt"), write("tc2", "b.txt")];
    const title = (path: string) => `Allow tool: write\nPath: ${path}\nContent:\nhello`;
    expect(router.attach(approvalRequest(title("b.txt")), tools).toolCallId).toBe("tc2");
    expect(router.attach(approvalRequest(title("a.txt")), tools).toolCallId).toBe("tc1");
  });

  test("calls that show none of their arguments stay unattached", () => {
    const router = new ApprovalRouter();
    const tools = [bashTool("tc1", "ls"), bashTool("tc2", "pwd")];
    expect(
      router.attach(approvalRequest("Allow tool: bash\nCommand: date"), tools).toolCallId,
    ).toBeUndefined();
  });
});
