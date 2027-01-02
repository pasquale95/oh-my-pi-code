// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { paneConversationIds } from "../../../protocol/pane-tree";
import { tabStatus, type TabStatus } from "../../../protocol/tab-status";
import type { Pane } from "../../../protocol/webview-messages";
import { Icon } from "../../components/Icon/Icon";
import type { ConversationStores } from "../../state/conversation-stores";
import type { HostStore } from "../../state/store";

// The statuses from most to least urgent; a tab shows the first one any of its panes has.
const STATUS_PRIORITY: readonly TabStatus[] = ["needs-you", "error", "running", "paused", "idle"];

/**
 * Names a status dot for its accessible name and tooltip, in the display language.
 *
 * @param status the tab's most urgent status
 * @returns the status label
 */
function statusLabel(status: TabStatus): string {
  switch (status) {
    case "running":
      return l10n.t("Running");
    case "paused":
      return l10n.t("Paused");
    case "needs-you":
      return l10n.t("Needs your input");
    case "error":
      return l10n.t("Disconnected");
    default:
      return l10n.t("Idle");
  }
}

// Joins strings into one comparable string, which a subscription or a memo can keep as its key.
const JOIN_SEPARATOR = "\u0000";

/**
 * Follows every conversation of a tab. Both values are strings, so streamed text
 * leaves them equal and never redraws the strip, and a request waiting in any pane
 * moves the status.
 *
 * @param stores the stores of the tab's conversations, in pane order; a missing one counts as not yet known
 * @returns the most urgent status of the panes and the title of each pane
 */
function useTabSummary(stores: readonly (HostStore | undefined)[]): {
  status: TabStatus;
  titles: string[];
} {
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribes = stores.flatMap((store) => (store ? [store.subscribe(listener)] : []));

      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
    [stores],
  );
  const status = useSyncExternalStore(subscribe, () => {
    const statuses = stores.map((store) => tabStatus(store?.getSnapshot()));

    return STATUS_PRIORITY.find((candidate) => statuses.includes(candidate)) ?? "idle";
  });
  const titles = useSyncExternalStore(subscribe, () =>
    stores
      .map((store) => store?.getSnapshot()?.sessionState?.sessionName ?? l10n.t("Untitled"))
      .join(JOIN_SEPARATOR),
  );

  return { status, titles: titles.split(JOIN_SEPARATOR) };
}

/**
 * One tab: a status dot, the focused pane's title and a close button. The tooltip
 * lists every pane's title.
 *
 * @param root the tab's pane tree
 * @param focusedConversationId the conversation of the tab's focused pane
 * @param stores the host stores by conversation
 * @param selected whether this tab is the one on screen
 * @param onSelect asks the host to show this tab
 * @param onClose asks the host to close this tab
 * @returns the tab
 */
export function Tab({
  root,
  focusedConversationId,
  stores,
  selected,
  onSelect,
  onClose,
}: {
  root: Pane;
  focusedConversationId: string;
  stores: ConversationStores;
  selected: boolean;
  onSelect: () => void;
  onClose: () => void;
}): ReactNode {
  // The panes' stores change only when the set of conversations does.
  const ids = paneConversationIds(root);
  const idsKey = ids.join(JOIN_SEPARATOR);
  const paneStores = useMemo(
    () => idsKey.split(JOIN_SEPARATOR).map((id) => stores.get(id)),
    [idsKey, stores],
  );
  const { status, titles } = useTabSummary(paneStores);
  const title = titles[Math.max(0, ids.indexOf(focusedConversationId))] ?? l10n.t("Untitled");
  const ref = useRef<HTMLDivElement>(null);

  // Keep the selected tab in view when the strip scrolls sideways.
  useEffect(() => {
    if (selected) {
      ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [selected]);

  return (
    <div ref={ref} role="presentation" className="omp-tab" data-selected={selected}>
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        className="omp-tab-main"
        title={titles.join("\n")}
        onClick={onSelect}
      >
        <span
          className="omp-tab-dot"
          data-status={status}
          role="img"
          aria-label={statusLabel(status)}
          title={statusLabel(status)}
        />
        <span className="omp-tab-title">{title}</span>
      </button>
      <button
        type="button"
        className="omp-icon-button omp-tab-close"
        aria-label={l10n.t("Close {0}", title)}
        tabIndex={-1}
        title={l10n.t("Close tab")}
        onClick={onClose}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
