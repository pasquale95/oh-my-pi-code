// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { memo, type ReactNode } from "react";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";
import { AskForm } from "../AskForm/AskForm";

const ASK_FIELDS = ["pendingAsk"] as const;

/**
 * Shows the agent's question form while it waits for your answers, and
 * hides it the moment the request is gone. Mounting a fresh form per
 * request keeps drafts from leaking between questions the agent asks in
 * sequence, while a form the host sends back with errors keeps its drafts.
 *
 * @param store the authoritative host store supplying the unanswered question request and receiving answers or cancellations
 * @returns the pending question form, or nothing without a request
 */
export const AskCard = memo(function AskCard({ store }: { store: HostStore }): ReactNode {
  // Keep absence and request arrival on the same subscription and hook path.
  const ask = useHostSnapshot(store, ASK_FIELDS)?.pendingAsk;

  // Preserve a form's draft for its request ID and reset only for a different request.
  return ask && ask.fields.length > 0 ? (
    <AskForm key={ask.requestId} ask={ask} store={store} />
  ) : null;
});
