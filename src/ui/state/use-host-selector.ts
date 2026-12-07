// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useMemo, useSyncExternalStore } from "react";
import type { HostSnapshot } from "../../protocol/host-state";
import type { HostStore } from "./store";

/**
 * Compares two selected values one level deep, so a selector may build a new
 * object on every call without making its surface render again.
 *
 * @param left the previously selected value
 * @param right the newly selected value
 * @returns true when both are the same value or plain objects with the same members
 */
function shallowEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== "object" || typeof right !== "object" || !left || !right) {
    return false;
  }

  // Same keys, and every member keeps its identity.
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = Object.keys(leftRecord);

  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every(
      (key) => Object.hasOwn(rightRecord, key) && Object.is(leftRecord[key], rightRecord[key]),
    )
  );
}

/**
 * Subscribes a surface to a value derived from the host snapshot. The surface
 * renders again only when the derived value changes, not when unrelated parts
 * of the same snapshot fields change, such as tokens of a streaming reply.
 *
 * @param store the authoritative rendered host store
 * @param select a stable function deriving the value; it may return a fresh object each call
 * @returns the derived value, kept as the same reference while its members are unchanged
 */
export function useHostSelector<T>(
  store: HostStore,
  select: (snapshot: HostSnapshot | undefined) => T,
): T {
  // Keep the previous value while the new one is shallowly equal, as useSyncExternalStore requires.
  const getSnapshot = useMemo(() => {
    let cached: { value: T } | undefined;

    return (): T => {
      const next = select(store.getSnapshot());
      if (!cached || !shallowEqual(cached.value, next)) {
        cached = { value: next };
      }

      return cached.value;
    };
  }, [store, select]);

  return useSyncExternalStore(store.subscribe, getSnapshot);
}
