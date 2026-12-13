// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useEffect, useState, type RefObject } from "react";
import type { HostStore } from "../../state/store";
import { useHostSnapshot } from "../../state/use-host-snapshot";

const REQUEST_FIELDS = ["pendingAsk", "pendingApprovals", "pendingGenericRequests"] as const;

/**
 * Focuses a pending request selected by a host reveal message.
 *
 * @param store the authoritative host store supplying pending requests and reveal messages
 * @param appRoot the conversation's root element; lookups never leave it
 * @returns nothing
 */
export function useRevealFocus(store: HostStore, appRoot: RefObject<HTMLElement | null>): void {
  // Ignore streaming-only updates so an already handled request never steals focus again.
  const requests = useHostSnapshot(store, REQUEST_FIELDS);
  const [targetRequestId, setTargetRequestId] = useState<string | undefined | null>(null);

  // Retain a target that arrives before React has mounted its pending request roots.
  useEffect(() => store.onReveal(setTargetRequestId), [store]);

  // Focus only after the pending request roots have committed for the latest snapshot.
  useEffect(() => {
    if (targetRequestId === null || !requests) {
      return;
    }

    const root = appRoot.current;
    const requestRoot =
      targetRequestId === undefined
        ? undefined
        : Array.from(root?.querySelectorAll<HTMLElement>("[data-omp-request-id]") ?? []).find(
            (element) => element.dataset.ompRequestId === targetRequestId,
          );
    const target =
      requestRoot?.querySelector<HTMLElement>("input:not(:disabled), textarea:not(:disabled)") ??
      requestRoot?.querySelector<HTMLElement>(".omp-generic-choice:not(:disabled)") ??
      requestRoot?.querySelector<HTMLElement>(".omp-approval-actions > button:not(:disabled)") ??
      requestRoot?.querySelector<HTMLElement>("button:not(:disabled)") ??
      root?.querySelector<HTMLElement>(".omp-composer-input");
    target?.scrollIntoView?.({ block: "center" });
    target?.focus();
    setTargetRequestId(null);
  }, [requests, targetRequestId]);
}
