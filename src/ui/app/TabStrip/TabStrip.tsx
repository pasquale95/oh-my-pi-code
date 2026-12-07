// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { useEffect, useRef, type ReactNode } from "react";
import type { Layout } from "../../../protocol/webview-messages";
import type { ConversationStores } from "../../state/conversation-stores";
import { Tab } from "../Tab/Tab";

/**
 * The row of tabs above the header, one per layout tab. Each tab follows the
 * conversation stores of all its panes.
 *
 * @param layout the tabs and the selected one
 * @param stores the host stores by conversation, which also send the tab intents
 * @returns the tab list
 */
export function TabStrip({
  layout,
  stores,
}: {
  layout: Layout;
  stores: ConversationStores;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);

  // Keep the selected tab in view when the strip's width changes; tabs at their minimum width
  // do not resize, so only the strip notices the sidebar shrinking.
  useEffect(() => {
    const strip = ref.current;
    if (!strip || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      strip
        .querySelector('[data-selected="true"]')
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
    observer.observe(strip);

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="omp-tabstrip" role="tablist" aria-label={l10n.t("Conversations")}>
      {layout.tabs.map((tab) => (
        <Tab
          key={tab.id}
          root={tab.root}
          focusedConversationId={tab.focusedConversationId}
          stores={stores}
          selected={tab.id === layout.selectedTabId}
          onSelect={() => stores.selectTab(tab.id)}
          onClose={() => stores.closeTab(tab.id)}
        />
      ))}
    </div>
  );
}
