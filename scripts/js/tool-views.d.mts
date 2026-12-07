// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Bundles omp's tool-card renderer into one self-contained browser script.
 *
 * @returns script text that injects its own styles and registers `<omp-tool-view>`
 */
export function bundleToolViews(): Promise<string>;
