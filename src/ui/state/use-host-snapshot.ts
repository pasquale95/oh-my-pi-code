// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useMemo, useSyncExternalStore } from "react";
import type { HostSnapshot } from "../../protocol/host-state";
import type { HostStore } from "./store";

/**
 * Subscribes to immutable host fields without invalidating unrelated surfaces.
 *
 * @param store the authoritative rendered host store
 * @param fields stable list of fields read by the subscribing surface
 * @returns the cached snapshot restricted to selected fields, or undefined before initialization
 */
export function useHostSnapshot<K extends keyof HostSnapshot>(
  store: HostStore,
  fields: readonly K[],
): Pick<HostSnapshot, K> | undefined {
  // Reuse the original snapshot while every selected field retains its identity.
  const getSnapshot = useMemo(() => {
    let cached: HostSnapshot | undefined;

    return (): Pick<HostSnapshot, K> | undefined => {
      const next = store.getSnapshot();
      const previous = cached;
      if (!next || !previous || fields.some((field) => !Object.is(previous[field], next[field]))) {
        cached = next;
      }

      return cached;
    };
  }, [store, fields]);

  return useSyncExternalStore(store.subscribe, getSnapshot);
}
