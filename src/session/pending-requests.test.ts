// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { RpcExtensionUIResponse } from "../protocol/omp";
import { ApprovalRouter } from "./approval-router";
import { PendingRequests } from "./pending-requests";

// A form with one answerable text field.
const FORM = '<form><label>Name <input name="n"></label></form>';

test("clears every session-scoped request and cancels each pending CLI request once", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );

  pending.addGeneric({ method: "input", requestId: "input-1", title: "Input" });
  pending.addApproval({
    id: "approval-1",
    title: "Allow tool: bash",
    options: ["Approve", "Deny"],
  });
  pending.openForm({ id: "ask-1", html: FORM });
  pending.leaveSession();

  expect(pending.snapshot()).toEqual({ approvals: [], ask: undefined, generic: [] });
  expect(responses).toEqual([
    { type: "extension_ui_response", id: "ask-1", cancelled: true },
    { type: "extension_ui_response", id: "approval-1", cancelled: true },
    { type: "extension_ui_response", id: "input-1", cancelled: true },
  ]);
});

test("a plan approval keeps its plan path, and an empty path opens nothing", () => {
  // Arrange: tracked approvals with a plan path and with an empty one.
  const pending = new PendingRequests(
    new ApprovalRouter(),
    () => {},
    () => {},
    () => {},
  );

  // Act: omp asks for both plan approvals.
  pending.addApproval({
    id: "plan-1",
    title: "Approve plan",
    options: ["Approve and execute", "Refine plan"],
    approval: true,
    planFilePath: "/home/me/PLAN.md",
  });
  pending.addApproval({
    id: "plan-2",
    title: "Approve plan",
    options: ["Approve and execute", "Refine plan"],
    approval: true,
    planFilePath: "",
  });

  // Assert: only the real path reaches the webview.
  expect(pending.snapshot().approvals.map((approval) => approval.planFilePath)).toEqual([
    "/home/me/PLAN.md",
    undefined,
  ]);
});

test("a second answer, an unknown id and an unoffered option send nothing", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );
  pending.addApproval({ id: "a1", title: "Allow tool: bash", options: ["Approve", "Deny"] });

  pending.answerApproval("missing", "Approve");
  pending.answerApproval("a1", "Always");
  expect(responses).toEqual([]);
  pending.answerApproval("a1", "Approve");
  pending.answerApproval("a1", "Approve");

  expect(responses).toEqual([{ type: "extension_ui_response", id: "a1", value: "Approve" }]);
});

test("cancelApproval dismisses one approval once and picks no option", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );
  pending.addApproval({ id: "a1", title: "Allow plugin", options: ["Allow"], approval: true });
  pending.addApproval({ id: "a2", title: "Allow plugin", options: ["Allow"], approval: true });

  pending.cancelApproval("missing");
  pending.cancelApproval("a1");
  pending.cancelApproval("a1");

  // Only the dismissed request is answered, once, and the other stays open.
  expect(responses).toEqual([{ type: "extension_ui_response", id: "a1", cancelled: true }]);
  pending.answerApproval("a2", "Allow");
  expect(responses.at(-1)).toEqual({ type: "extension_ui_response", id: "a2", value: "Allow" });
});

test("parallel approvals each land on the call omp names", () => {
  const pending = new PendingRequests(
    new ApprovalRouter(),
    () => {},
    () => {},
    () => {},
  );
  const request = (id: string, toolCallId: string) => ({
    id,
    title: "Allow tool: bash\nCommand: ls",
    options: ["Approve", "Deny"],
    toolCallId,
  });

  // Identical titles no longer matter: each approval carries its own call id.
  pending.addApproval(request("a1", "tc2"));
  pending.addApproval(request("a2", "tc1"));

  expect(pending.snapshot().approvals.map((a) => a.toolCallId)).toEqual(["tc2", "tc1"]);
});

test("concurrent approvals from one enclosing call both attach to that call", () => {
  // Set up a request owner for two nested calls inside one Eval card.
  const pending = new PendingRequests(
    new ApprovalRouter(),
    () => {},
    () => {},
    () => {},
  );

  // Add two approvals sharing the same enclosing call id.
  pending.addApproval({
    id: "a1",
    title: "Allow tool: bash\nCommand: ls",
    options: ["Approve", "Deny"],
    toolCallId: "inner-1",
    parentToolCallId: "eval-1",
  });
  pending.addApproval({
    id: "a2",
    title: "Allow tool: bash\nCommand: pwd",
    options: ["Approve", "Deny"],
    toolCallId: "inner-2",
    parentToolCallId: "eval-1",
  });

  // Expect both approvals to land on the enclosing Eval card.
  expect(pending.snapshot().approvals.map((a) => a.toolCallId)).toEqual(["eval-1", "eval-1"]);
});

test("cancelApprovals cancels each open approval once and leaves other requests", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );
  pending.addApproval({ id: "a1", title: "Allow tool: bash", options: ["Approve", "Deny"] });
  pending.addGeneric({ method: "input", requestId: "i1", title: "Input" });

  pending.cancelApprovals();
  pending.cancelApprovals();

  expect(responses).toEqual([{ type: "extension_ui_response", id: "a1", cancelled: true }]);
  expect(pending.snapshot().generic).toHaveLength(1);
});

test("a replayed form frame with the same id neither cancels nor re-publishes the card", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );
  const request = { id: "ask-1", html: FORM };

  pending.openForm(request);
  pending.openForm(request);

  // The user still holds the card, so nothing has been answered yet.
  expect(responses).toEqual([]);
  expect(pending.snapshot().ask?.requestId).toBe("ask-1");
});

test("a different form id supersedes the held card with one cancellation", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );

  pending.openForm({ id: "ask-1", html: FORM });
  pending.openForm({ id: "ask-2", html: FORM });

  expect(responses).toEqual([{ type: "extension_ui_response", id: "ask-1", cancelled: true }]);
  expect(pending.snapshot().ask?.requestId).toBe("ask-2");
});

test("a deck asks each named card as yes/no and sends booleans, leaving skipped cards out", () => {
  const responses: unknown[] = [];
  const pending = new PendingRequests(
    new ApprovalRouter(),
    (response: RpcExtensionUIResponse) => responses.push(response),
    () => {},
    () => {},
  );
  pending.openForm({
    id: "deck",
    html:
      '<form><p>Which findings should I fix?</p><booldeck yes="Fix" no="Ignore">' +
      '<card name="a"><p>N+1 queries</p></card><card name="b"><p>Stale badge</p></card>' +
      '<card name="c"><p>Typo</p></card></booldeck></form>',
  });

  // Each card is a question of its own with the deck's labels, never answered on arrival.
  const ask = pending.snapshot().ask!;
  expect(responses).toEqual([]);
  expect(ask.fields.map((entry) => entry.question)).toEqual(["N+1 queries", "Stale badge", "Typo"]);
  expect(ask.fields[0]!.field).toMatchObject({
    kind: "choice",
    required: true,
    options: [{ label: [{ text: "Fix" }] }, { label: [{ text: "Ignore" }] }],
  });
  // The deck's intro is published once for the form, not per card.
  expect(ask.intro).toHaveLength(1);
  expect(ask.fields.map((entry) => entry.context.length)).toEqual([0, 0, 0]);

  pending.answerForm({
    kind: "answerForm",
    requestId: "deck",
    answers: [
      { kind: "choice", checked: [0] },
      { kind: "choice", checked: [1] },
      { kind: "choice", checked: [] },
    ],
  });
  expect(responses).toEqual([
    { type: "extension_ui_response", id: "deck", data: { a: true, b: false } },
  ]);
});
