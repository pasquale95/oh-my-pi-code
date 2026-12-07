// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { act, render } from "@testing-library/react";
import * as l10n from "@vscode/l10n";
import { afterEach, describe, expect, test } from "bun:test";
import { readySnapshot, settledSession } from "../../../../test/fixtures/host-state";
import type { Layout } from "../../../protocol/webview-messages";
import { configureWebviewL10n } from "../../l10n";
import { ConversationStores } from "../../state/conversation-stores";
import { TabStrip } from "./TabStrip";

// One idle conversation fills the only tab.
const LAYOUT: Layout = {
  tabs: [
    { id: "one", root: { kind: "conversation", conversationId: "a" }, focusedConversationId: "a" },
  ],
  selectedTabId: "one",
};

function setup() {
  const stores = new ConversationStores(() => {});
  stores.handleMessage({ kind: "layout", layout: LAYOUT });
  act(() =>
    stores.handleMessage({
      kind: "conversation",
      conversationId: "a",
      message: {
        kind: "snapshot",
        state: readySnapshot({
          sessionState: settledSession({ sessionId: "a", sessionName: "Chat" }),
        }),
      },
    }),
  );

  return render(<TabStrip layout={LAYOUT} stores={stores} />);
}

describe("TabStrip translations", () => {
  // Every case installs a pseudo bundle and drops it again, so the rest of the file reads English.
  afterEach(() => {
    delete window.__OMP_L10N__;
    l10n.config({ contents: {} });
  });

  test("the status dot and the tab list label show the display language", () => {
    // The host injects the bundle before the page bundle runs; the page installs it.
    window.__OMP_L10N__ = { bundle: { Idle: "Inattivo", Conversations: "Conversazioni" } };
    configureWebviewL10n();
    const view = setup();

    expect(view.getByRole("img", { name: "Inattivo" })).toBeTruthy();
    expect(view.getByRole("tablist", { name: "Conversazioni" })).toBeTruthy();
  });
});
