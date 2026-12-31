// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Adds a value to a set, or removes it when it is already there.
 *
 * @param values the set to start from
 * @param value the value to switch
 * @returns the changed copy
 */
export function toggled<T>(values: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(values);
  if (!next.delete(value)) {
    next.add(value);
  }

  return next;
}
