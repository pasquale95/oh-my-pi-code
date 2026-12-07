// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, type ReactNode } from "react";
import type { HostSnapshot } from "../../../protocol/host-state";
import type { HostStore } from "../../state/store";
import { useHostSelector } from "../../state/use-host-selector";

/**
 * Reports whether a subagent is on screen while the main chat waits for an
 * answer: an open approval, question or request blocks the CLI until answered.
 *
 * @param snapshot the rendered host snapshot
 * @returns true when the banner should show
 */
function selectIsWaiting(snapshot: HostSnapshot | undefined): boolean {
  return (
    !!snapshot?.subagentView &&
    (snapshot.pendingApprovals.length > 0 ||
      snapshot.pendingAsk !== undefined ||
      snapshot.pendingGenericRequests.length > 0)
  );
}

/**
 * Tells the user, while a subagent is on screen, that the main chat waits for
 * an answer, and takes them back to it. The view never switches by itself.
 *
 * @param store the authoritative host store supplying open requests and receiving the return intent
 * @returns the banner, or null outside a subagent view or when nothing waits
 */
export const SubagentRequestBanner = memo(function SubagentRequestBanner({
  store,
}: {
  store: HostStore;
}): ReactNode {
  // Only the yes-or-no answer is subscribed, so subagent tokens do not render the banner.
  const isWaiting = useHostSelector(store, selectIsWaiting);
  if (!isWaiting) {
    return null;
  }

  return (
    <section className="omp-banner" role="status">
      <div className="omp-banner-actions">
        <span>{l10n.t("The main chat needs your answer.")}</span>
        <button
          type="button"
          className="omp-secondary-button"
          onClick={() =>
            store.sendIntent({
              kind: "closeSubagent",
              all: true,
              path: store.viewPath(),
              revision: store.conversationRevision(),
            })
          }
        >
          {l10n.t("Go to main chat")}
        </button>
      </div>
    </section>
  );
});
