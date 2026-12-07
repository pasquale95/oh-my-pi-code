// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { readySnapshot } from "../../../../test/fixtures/host-state";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { SubagentRequestBanner } from "./SubagentRequestBanner";

const VIEW = { path: ["Explore"], available: true, entries: [], activeTools: [], senders: {} };
const APPROVAL = { requestId: "approval-1", title: "Allow bash?", options: ["Allow", "Deny"] };

test("asks the user back to the main chat only while a subagent is open and a request waits", () => {
  // A subagent view with no open request shows nothing.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ subagentView: VIEW }) });
  const view = render(<SubagentRequestBanner store={store} />);
  expect(view.queryByText("The main chat needs your answer.")).toBeNull();

  // An approval arrives; the banner offers the way back without switching by itself.
  store.handleMessage({
    kind: "delta",
    delta: { kind: "pendingApprovals", value: [APPROVAL] },
  });
  view.rerender(<SubagentRequestBanner store={store} />);
  expect(intents).toEqual([]);
  fireEvent.click(view.getByRole("button", { name: "Go to main chat" }));
  expect(intents).toEqual([{ kind: "closeSubagent", all: true, path: ["Explore"], revision: 0 }]);
});

test("stays hidden in the main chat even with a waiting request", () => {
  // The main chat shows its own request.
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: readySnapshot({ pendingApprovals: [APPROVAL] }) });

  // No banner.
  const view = render(<SubagentRequestBanner store={store} />);
  expect(view.queryByText("The main chat needs your answer.")).toBeNull();
});
