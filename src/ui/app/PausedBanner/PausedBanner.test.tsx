// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { pendingForm, readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { ConversationIntent } from "../../../protocol/webview-messages";
import { HostStore } from "../../state/store";
import { PausedBanner } from "./PausedBanner";

const PAUSED = settledSession({ paused: true });
const VIEW = { path: ["Explore"], available: true, entries: [], activeTools: [], senders: {} };
const APPROVAL = { requestId: "approval-1", title: "Allow bash?", options: ["Allow", "Deny"] };

const VISIBLE: [string, Partial<HostSnapshot>][] = [
  ["the agent is idle", {}],
  ["a turn is held", { isStreaming: true }],
  ["a subagent is open", { subagentView: VIEW }],
  ["a question is open", { pendingAsk: pendingForm("ask") }],
  ["an approval is open", { pendingApprovals: [APPROVAL] }],
];

test.each(VISIBLE)("offers the resume while %s", (_name, overrides) => {
  // omp reports the pause.
  const intents: ConversationIntent[] = [];
  const store = new HostStore((intent) => intents.push(intent));
  const state = readySnapshot({ sessionState: PAUSED, ...overrides });
  store.handleMessage({ kind: "snapshot", state });
  const view = render(<PausedBanner store={store} />);

  // The click asks omp to go on; the banner stays until omp says it did.
  fireEvent.click(view.getByRole("button", { name: "Resume" }));
  expect(intents).toEqual([{ kind: "setPaused", paused: false }]);
  expect(view.queryByRole("status")).not.toBeNull();
});

const { paused: _paused, ...UNREPORTED } = PAUSED;
const HIDDEN: [string, Partial<HostSnapshot>][] = [
  ["omp runs", { sessionState: settledSession({ paused: false }) }],
  ["omp does not report a pause", { sessionState: UNREPORTED as typeof PAUSED }],
  ["omp has exited", { sessionState: PAUSED, connectionState: "dead" }],
];

test.each(HIDDEN)("stays hidden when %s", (_name, overrides) => {
  const store = new HostStore();
  store.handleMessage({ kind: "snapshot", state: readySnapshot(overrides) });

  expect(render(<PausedBanner store={store} />).queryByRole("status")).toBeNull();
});
