// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Tab } from "../../../protocol/webview-messages";
import type { WebviewSettings } from "../../ConversationView";
import type { ConversationStores } from "../../state/conversation-stores";
import { paneGeometry } from "../helpers/pane-geometry";
import { PaneDivider } from "../PaneDivider/PaneDivider";
import { PaneLeaf } from "../PaneLeaf/PaneLeaf";

/** A ratio the view shows before the host's layout confirms it. */
interface ResizeOverride {
  readonly splitId: string;
  readonly ratio: number;
  // The tab the host had when the ratio was committed; undefined while the drag goes on.
  readonly committedTab: Tab | undefined;
}

/**
 * Draws one tab's pane tree as flat, keyed panes and dividers in one container, placed
 * by computed rectangles. Because no pane sits inside its parent split's element, a
 * split or close never moves or remounts a surviving conversation. A resize shows the
 * dragged ratio locally and tells the host the final one; the host's next layout
 * replaces the local ratio.
 *
 * @param tab the tab whose tree to draw
 * @param stores the host stores by conversation, which also send the resize
 * @param settings display settings applied to every conversation
 * @returns the pane area
 */
export function PaneLayout({
  tab,
  stores,
  settings,
}: {
  tab: Tab;
  stores: ConversationStores;
  settings: WebviewSettings;
}): ReactNode {
  const area = useRef<HTMLDivElement>(null);
  const [override, setOverride] = useState<ResizeOverride>();

  // The host's answer to a committed resize replaces the local ratio.
  if (override?.committedTab && override.committedTab !== tab) {
    setOverride(undefined);
  }

  const { leaves, dividers } = paneGeometry(tab.root, override);
  const canClose = leaves.length > 1;

  // Only a pane added to a tab already on screen slides in; a restored tab shows its panes at once.
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
  }, []);

  const commit = (splitId: string, ratio: number) => {
    setOverride({ splitId, ratio, committedTab: tab });
    stores.resizePane(tab.id, splitId, ratio);
  };

  return (
    <div ref={area} className="omp-panes">
      {leaves.map(({ conversationId, rect, openedFrom }) => {
        const store = stores.get(conversationId);

        return store ? (
          <PaneLeaf
            key={conversationId}
            store={store}
            settings={settings}
            conversationId={conversationId}
            rect={rect}
            focusedId={tab.focusedConversationId}
            canClose={canClose}
            slidesFrom={isMounted.current ? openedFrom : undefined}
          />
        ) : null;
      })}
      {dividers.map((divider) => (
        <PaneDivider
          key={divider.splitId}
          divider={divider}
          area={area}
          onPreview={(splitId, ratio) => setOverride({ splitId, ratio, committedTab: undefined })}
          onCommit={commit}
          onCancel={() => setOverride(undefined)}
        />
      ))}
    </div>
  );
}
