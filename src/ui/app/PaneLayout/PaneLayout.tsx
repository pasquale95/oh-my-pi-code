// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { paneConversationIds } from "../../../protocol/pane-tree";
import type { Pane, Tab } from "../../../protocol/webview-messages";
import type { WebviewSettings } from "../../ConversationView";
import { MOTION_MARGIN_MS, MOTION_MS, prefersReducedMotion } from "../../helpers/motion";
import type { ConversationStores } from "../../state/conversation-stores";
import type { HostStore } from "../../state/store";
import { closingGeometry, paneGeometry } from "../helpers/pane-geometry";
import { PaneDivider } from "../PaneDivider/PaneDivider";
import { PaneLeaf } from "../PaneLeaf/PaneLeaf";

/** Panes on their way to their new places after one opened or closed. */
interface PaneMotion {
  readonly kind: "open" | "close";
  // The tree from before the change.
  readonly from: Pane;
}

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
 * replaces the local ratio. When a pane opens or closes, it slides while the others and
 * the dividers move with it, and nothing can be resized until they arrive.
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

  // Notice a pane that opened or closed since the last layout; a restored tab shows its panes at once.
  const [seenRoot, setSeenRoot] = useState(tab.root);
  const [motion, setMotion] = useState<PaneMotion>();
  if (seenRoot !== tab.root) {
    setSeenRoot(tab.root);
    const before = paneConversationIds(seenRoot);
    const after = paneConversationIds(tab.root);

    // Other layout news leaves a motion alone.
    if (before.join() !== after.join()) {
      const isClose = after.length < before.length && after.every((id) => before.includes(id));
      const isOpen = after.length > before.length && before.every((id) => after.includes(id));
      const moves = (isClose || isOpen) && !prefersReducedMotion();
      setMotion(moves ? { kind: isClose ? "close" : "open", from: seenRoot } : undefined);
      // A ratio from an unfinished drag no longer fits the new tree.
      setOverride(undefined);
    }
  }

  // End the motion by time, because a hidden tab never reports the end of a transition. Hiding the
  // tab runs the cleanup, which ends the motion at once, so it neither lingers nor plays again.
  useEffect(() => {
    if (!motion) {
      return;
    }
    const end = () => setMotion((current) => (current === motion ? undefined : current));
    const timer = setTimeout(end, MOTION_MS + MOTION_MARGIN_MS);

    return () => {
      clearTimeout(timer);
      end();
    };
  }, [motion]);

  // A closed pane stays drawn, on its way out, until the motion ends.
  const { leaves, dividers } =
    motion?.kind === "close"
      ? closingGeometry(motion.from, tab.root)
      : paneGeometry(tab.root, override);

  // The panes only one of the two trees holds are the ones that slide. One on its way out no longer
  // counts, so the last pane never offers to close.
  const fromIds = new Set(motion ? paneConversationIds(motion.from) : []);
  const openIds = new Set(paneConversationIds(tab.root));
  const canClose = openIds.size > 1;

  // Keep the drawn panes' stores, because the host's set drops a closed pane's at once. A render
  // React throws away may only add to them, so they are forgotten after a commit.
  const [paneStores] = useState(() => new Map<string, HostStore>());
  for (const { conversationId } of leaves) {
    const store = stores.get(conversationId);
    if (store) {
      paneStores.set(conversationId, store);
    }
  }
  useLayoutEffect(() => {
    const drawn = new Set(leaves.map((leaf) => leaf.conversationId));
    for (const conversationId of paneStores.keys()) {
      if (!drawn.has(conversationId)) {
        paneStores.delete(conversationId);
      }
    }
  });

  // A divider in motion is not where its ratio says, so a resize meanwhile is dropped.
  const preview = (splitId: string, ratio: number) => {
    if (!motion) {
      setOverride({ splitId, ratio, committedTab: undefined });
    }
  };
  const commit = (splitId: string, ratio: number) => {
    if (motion) {
      setOverride(undefined);

      return;
    }
    setOverride({ splitId, ratio, committedTab: tab });
    stores.resizePane(tab.id, splitId, ratio);
  };

  return (
    <div
      ref={area}
      className="omp-panes"
      data-motion={motion?.kind}
      style={{ "--omp-pane-motion": `${MOTION_MS}ms` } as CSSProperties}
    >
      {leaves.map(({ conversationId, rect, side }) => {
        const store = paneStores.get(conversationId);
        const isOpening = motion?.kind === "open" && !fromIds.has(conversationId);
        const isClosing = motion?.kind === "close" && !openIds.has(conversationId);

        return store ? (
          <PaneLeaf
            key={conversationId}
            store={store}
            settings={settings}
            conversationId={conversationId}
            rect={rect}
            focusedId={tab.focusedConversationId}
            // Removing the clicked close button mid-update would settle the new widths before the
            // motion starts, so a pane keeps it on its way out.
            canClose={canClose || isClosing}
            slidesFrom={isOpening ? side : undefined}
            slidesTo={isClosing ? side : undefined}
          />
        ) : null;
      })}
      {dividers.map((divider) => (
        <PaneDivider
          key={divider.splitId}
          divider={divider}
          area={area}
          onPreview={preview}
          onCommit={commit}
          onCancel={() => setOverride(undefined)}
        />
      ))}
    </div>
  );
}
