// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/** Persists the selected session without coupling runtime code to an IDE state store. */
export interface SessionSelectionPort {
  /**
   * Returns the last session selected for this workspace.
   *
   * @returns the saved session path, if present
   */
  get(): string | undefined;
  /**
   * Records the last session selected for this workspace.
   *
   * @param value the saved session path, or undefined to clear it
   * @returns a promise that settles when the selection is saved
   */
  update(value: string | undefined): PromiseLike<void>;
}
