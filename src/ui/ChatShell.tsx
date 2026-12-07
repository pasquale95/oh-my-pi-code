// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { Activity, type ReactNode } from "react";
import type { Layout } from "../protocol/webview-messages";
import { PaneLayout } from "./app/PaneLayout/PaneLayout";
import { TabStrip } from "./app/TabStrip/TabStrip";
import { DEFAULT_SETTINGS, type WebviewSettings } from "./ConversationView";
import type { ConversationStores } from "./state/conversation-stores";

/**
 * The chat view's root: the tabs the host decided on. Every tab stays mounted in
 * an Activity, visible for the selected tab and hidden for the others, so a hidden
 * conversation keeps its drafts and disclosures and runs no effects until shown.
 * A tab draws its pane tree as one flat set of panes. The tab strip appears only
 * with two or more tabs.
 *
 * @param layout the tabs and the selected one, or undefined before the host sent it
 * @param stores the host stores by conversation
 * @param settings display settings applied to every view
 * @returns the tab strip and the tab views, or a connecting placeholder before the first layout
 */
export function ChatShell({
  layout,
  stores,
  settings = DEFAULT_SETTINGS,
}: {
  layout: Layout | undefined;
  stores: ConversationStores;
  settings?: WebviewSettings;
}): ReactNode {
  // Wait for the host's layout before drawing any conversation.
  if (!layout) {
    return <div className="omp-loading">{l10n.t("Connecting to omp…")}</div>;
  }

  return (
    <>
      {layout.tabs.length > 1 ? <TabStrip layout={layout} stores={stores} /> : null}
      {layout.tabs.map((tab) => (
        <Activity key={tab.id} mode={tab.id === layout.selectedTabId ? "visible" : "hidden"}>
          <PaneLayout tab={tab} stores={stores} settings={settings} />
        </Activity>
      ))}
    </>
  );
}
