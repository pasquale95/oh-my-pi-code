// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import type { StartingFolder } from "../ports/workspace";
import { ConversationRegistry, type Conversation } from "./conversation-registry";

/** Builds a registry whose conversations record their disposal. */
function setup() {
  const disposed: string[] = [];
  const logs: string[] = [];
  const registry = new ConversationRegistry(
    (id) =>
      ({
        id,
        runtime: {},
        workspace: {},
        editor: {},
        dispose: () => disposed.push(id),
      }) as unknown as Conversation,
    { info: (message: string) => logs.push(message) } as never,
  );

  return { registry, disposed, logs };
}

test("creates conversations with distinct ids in creation order without focusing them", () => {
  const { registry, logs } = setup();
  const first = registry.create();
  const second = registry.create("fixed-id");

  expect(first.id).not.toBe(second.id);
  expect(registry.all()).toEqual([first, second]);
  expect(registry.get("fixed-id")).toBe(second);
  expect(registry.focused).toBeUndefined();
  expect(logs).toHaveLength(2);
  expect(() => registry.create("fixed-id")).toThrow();
});

test("an unknown id leaves focus and conversations unchanged", () => {
  const { registry, disposed } = setup();
  registry.create("a");
  registry.focus("a");
  registry.focus("missing");
  registry.close("missing");

  expect(registry.focused?.id).toBe("a");
  expect(registry.get("missing")).toBeUndefined();
  expect(disposed).toEqual([]);
});

test("closing the focused conversation leaves nothing focused; others keep focus", () => {
  const { registry, disposed } = setup();
  for (const id of ["a", "b"]) {
    registry.create(id);
  }
  registry.focus("b");

  // Closing an unfocused conversation keeps focus.
  registry.close("a");
  expect(registry.focused?.id).toBe("b");

  // Closing the focused one clears focus for the caller to reassign.
  registry.close("b");
  expect(registry.focused).toBeUndefined();
  expect(disposed).toEqual(["a", "b"]);
});

test("disposing the registry disposes every conversation", () => {
  const { registry, disposed } = setup();
  registry.create("a");
  registry.create("b");
  registry.dispose();

  expect(disposed).toEqual(["a", "b"]);
  expect(registry.all()).toEqual([]);
});

test("hands the chosen starting folder to the factory, and none when it is not chosen", () => {
  const folders: (StartingFolder | undefined)[] = [];
  const registry = new ConversationRegistry(
    (id, folder) => {
      folders.push(folder);

      return { id, dispose: () => {} } as unknown as Conversation;
    },
    { info: () => {} } as never,
  );

  registry.create("a");
  registry.create("b", { path: "/work/split", isLocal: false });

  expect(folders).toEqual([undefined, { path: "/work/split", isLocal: false }]);
});
