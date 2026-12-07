// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { memo, type ReactNode } from "react";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";
import { RequestCard } from "../RequestCard/RequestCard";

const REQUEST_FIELDS = ["pendingGenericRequests"] as const;

/**
 * Stacks the agent's direct requests on the conversation: selections,
 * confirmations and free-text questions the agent cannot proceed
 * without. Each card is answered independently and in any order.
 *
 * @param store the authoritative host store supplying pending direct requests and receiving each request's independent answer
 * @returns the request list or null when empty
 */
export const RequestList = memo(function RequestList({ store }: { store: HostStore }): ReactNode {
  // Observe only direct requests; individual keyed cards retain their own drafts.
  const requests = useHostSnapshot(store, REQUEST_FIELDS)?.pendingGenericRequests;

  // Hide the region before initialization and when no request is pending.
  if (!requests?.length) {
    return null;
  }

  // Bind each form to its request ID without sharing draft state.
  return (
    <div className="omp-generic-requests" role="region" aria-label={l10n.t("Pending requests")}>
      {requests.map((request) => (
        <RequestCard
          key={request.requestId}
          request={request}
          onAnswer={(answer) =>
            store.sendIntent({
              kind: "answerGenericRequest",
              requestId: request.requestId,
              ...answer,
            })
          }
        />
      ))}
    </div>
  );
});
