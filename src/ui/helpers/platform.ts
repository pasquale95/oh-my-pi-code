// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Tells whether the page runs on macOS, which decides how shortcuts are spelled.
 *
 * @returns true on macOS
 */
export function isMacPlatform(): boolean {
  return /Mac/.test(navigator.userAgent);
}
