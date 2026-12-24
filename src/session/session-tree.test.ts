// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { renderGuidedGoalInterview } from "@oh-my-pi/pi-coding-agent/goals/guided-interview";
import { expect, test } from "bun:test";
import { buildSessionTree, messageDraft } from "./session-tree";

const msg = (id: string, parentId: string | null, role: string, text = id) => ({
  type: "message",
  id,
  parentId,
  message: { role, content: [{ type: "text", text }] },
});
const label = (id: string, parentId: string, targetId: string, value?: string) => ({
  type: "label",
  id,
  parentId,
  targetId,
  label: value,
});

const base = [msg("A", null, "user"), msg("a", "A", "assistant"), msg("B", "a", "user")];

test("a linear session is one active path", () => {
  // Arrange a session with two exchanges.
  const entries = [...base, msg("b", "B", "assistant")];

  // Project it with the leaf on the last reply.
  const tree = buildSessionTree("s", entries, "b");

  // Both user messages are on the active path, the second under the first.
  expect(tree.nodes.map((n) => [n.id, n.parentId, n.onActivePath])).toEqual([
    ["A", null, true],
    ["B", "A", true],
  ]);
});

test("a rewound branch stays in the tree", () => {
  // Arrange a second message C that replaces B after a rewind.
  const entries = [
    ...base,
    msg("b", "B", "assistant"),
    msg("C", "a", "user"),
    msg("c", "C", "assistant"),
  ];

  // Project it with the leaf on C's branch.
  const tree = buildSessionTree("s", entries, "c");

  // B stays as a sibling of C, off the active path.
  const byId = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));
  expect(byId.B).toMatchObject({ parentId: "A", onActivePath: false });
  expect(byId.C).toMatchObject({ parentId: "A", onActivePath: true });
});

test("a branch tip is its newest entry", () => {
  // Arrange a branch that ends on a user message, a lone message, and a replied one.
  const long = [
    ...base,
    msg("b", "B", "assistant"),
    msg("D", "b", "user"),
    msg("d", "D", "assistant"),
    msg("E", "d", "user"),
  ];
  const replied = [...base, msg("b", "B", "assistant")];

  // Project each session.
  const longTree = buildSessionTree("s", long, "E");
  const loneTree = buildSessionTree("s", [msg("X", null, "user")], "X");
  const repliedTree = buildSessionTree("s", replied, "b");

  // Each tip is the newest entry below the message, or the message itself.
  expect(longTree.nodes.find((n) => n.id === "B")?.tip).toBe("E");
  expect(loneTree.nodes[0]?.tip).toBe("X");
  expect(repliedTree.nodes[1]?.tip).toBe("b");
});

test("a branch that ends on a question's answer offers no tip", () => {
  // Arrange a branch whose newest entry answers an ask, and one that the agent answered after.
  const answer = {
    type: "message",
    id: "r",
    parentId: "b",
    message: { role: "toolResult", toolName: "ask", toolCallId: "t", content: [] },
  };
  const askEnd = [...base, msg("b", "B", "assistant"), answer];
  const answered = [...askEnd, msg("c", "r", "assistant")];

  // Project both sessions.
  const askTree = buildSessionTree("s", askEnd, "r");
  const answeredTree = buildSessionTree("s", answered, "c");

  // Only the branch that stops on the answer has no tip to move to.
  expect(askTree.nodes[1]).not.toHaveProperty("tip");
  expect(answeredTree.nodes[1]?.tip).toBe("c");
});

test("the latest label wins and an empty label clears it", () => {
  // Arrange two labels on B, where the later one sets a value or clears it.
  const relabelled = [...base, label("l1", "B", "B", "one"), label("l2", "l1", "B", "two")];
  const cleared = [...base, label("l1", "B", "B", "one"), label("l2", "l1", "B", "")];

  // Project both sessions.
  const relabelledTree = buildSessionTree("s", relabelled, "l2");
  const clearedTree = buildSessionTree("s", cleared, "l2");

  // The later label decides.
  expect(relabelledTree.nodes[1]?.label).toBe("two");
  expect(clearedTree.nodes[1]).not.toHaveProperty("label");
});

test("skill invocations and non-user entries are not nodes", () => {
  // Arrange a skill prompt and an assistant reply ahead of the only user message.
  const skill = {
    type: "custom_message",
    id: "k",
    parentId: null,
    customType: "skill-prompt",
    content: "x",
  };

  // Project the session.
  const tree = buildSessionTree(
    "s",
    [skill, msg("a", "k", "assistant"), msg("U", "a", "user")],
    "U",
  );

  // Only the user message is a node, and it has no user ancestor.
  expect(tree.nodes.map((n) => n.id)).toEqual(["U"]);
  expect(tree.nodes[0]?.parentId).toBeNull();
});

test("text is the first non-empty line, capped at 200 characters", () => {
  // Arrange a message that starts with blank lines and a long first line.
  const entries = [msg("A", null, "user", `\n\n${"x".repeat(300)}\nsecond`)];

  // Project the session.
  const tree = buildSessionTree("s", entries, "A");

  // The preview is the long line, cut at the cap.
  expect(tree.nodes[0]?.text).toBe("x".repeat(200));
});

test("a broken parent chain stops instead of looping", () => {
  // Arrange two messages that are each other's parent.
  const entries = [msg("A", "B", "user"), msg("B", "A", "user")];

  // Project the session.
  const tree = buildSessionTree("s", entries, "A");

  // Both messages are listed and the projection ends.
  expect(tree.nodes.map((n) => n.id)).toEqual(["A", "B"]);
});

test("a /guided-goal interview restores as the command the user typed", () => {
  // omp itself writes the interview, so new wording that hides the command fails here.
  const entry = (idea?: string) => ({
    type: "message",
    id: "u",
    parentId: null,
    message: {
      role: "user",
      content: [{ type: "text", text: renderGuidedGoalInterview(idea) }],
    },
  });

  expect(messageDraft(entry("improve the tests\nand the docs"))?.text).toBe(
    "/guided-goal improve the tests\nand the docs",
  );
  expect(messageDraft(entry())?.text).toBe("/guided-goal");
});

test("messageDraft joins text, keeps resolvable images, and rejects non-user entries", () => {
  // Arrange a user message with padded text parts and images with and without bytes.
  const entry = {
    type: "message",
    id: "u",
    parentId: null,
    message: {
      role: "user",
      content: [
        { type: "text", text: " one" },
        { type: "image", mimeType: "image/png", data: "abc" },
        { type: "image", mimeType: "image/png", data: "" },
        { type: "image", mimeType: "image/png", data: "blob:x" },
        { type: "text", text: "two " },
      ],
    },
  };

  // Read the drafts of the message and of entries that have none.
  const draft = messageDraft(entry);
  const others = [
    messageDraft(msg("a", null, "assistant")),
    messageDraft(msg("e", null, "user", "  ")),
    messageDraft(undefined),
  ];

  // The draft keeps the trimmed text and the image with bytes; the others have no draft.
  expect(draft).toEqual({
    text: "one\ntwo",
    images: [{ type: "image", mimeType: "image/png", data: "abc" }],
  });
  expect(others).toEqual([undefined, undefined, undefined]);
});
