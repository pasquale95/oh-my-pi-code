// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { ContainerToggle } from "./ContainerToggle";

/**
 * Renders the toggle over a snapshot.
 *
 * @param overrides the snapshot fields the test cares about
 * @returns the rendered view and the intents the click sent
 */
function renderToggle(overrides: Partial<HostSnapshot>) {
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: readySnapshot(overrides) });

  return { view: render(<ContainerToggle store={store} onClose={() => {}} />), intents };
}

const USER_ENTRY = {
  type: "message",
  id: "m1",
  parentId: null,
  timestamp: "2026-01-01T00:00:00Z",
  message: { role: "user", content: "hi", timestamp: 0 },
} as unknown as HostSnapshot["entries"][number];

test("the toggle is hidden without container support, on a used session and while streaming", () => {
  // No container field, an unavailable host, a transcript entry and a running turn all hide it.
  expect(renderToggle({}).view.container.firstChild).toBeNull();
  expect(
    renderToggle({ container: { isAvailable: false, isEnabled: false } }).view.container.firstChild,
  ).toBeNull();
  expect(
    renderToggle({ container: { isAvailable: true, isEnabled: false }, entries: [USER_ENTRY] }).view
      .container.firstChild,
  ).toBeNull();
  expect(
    renderToggle({ container: { isAvailable: true, isEnabled: false }, isStreaming: true }).view
      .container.firstChild,
  ).toBeNull();
});

test("on the host the toggle shows the package icon of its target and asks for a container", () => {
  const { view, intents } = renderToggle({ container: { isAvailable: true, isEnabled: false } });
  const button = view.getByRole("button", {
    name: "Running on host. Click to run omp in a container",
  });
  expect(button.querySelector(".codicon-package")).not.toBeNull();
  fireEvent.click(button);
  expect(intents).toEqual([{ kind: "setContainerMode", enabled: true }]);
});

test("in a container the toggle shows the shell icon of its target and asks for the host", () => {
  const { view, intents } = renderToggle({ container: { isAvailable: true, isEnabled: true } });
  const button = view.getByRole("button", {
    name: "Running in a container. Click to run omp on host",
  });
  expect(button.querySelector(".codicon-terminal-bash")).not.toBeNull();
  fireEvent.click(button);
  expect(intents).toEqual([{ kind: "setContainerMode", enabled: false }]);
});
