// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";

/**
 * Draws the ring itself: a faint track with an arc that fills clockwise and turns to the warning
 * color from 80%.
 *
 * @param percent how full the context window is, from 0 to 100
 * @returns the ring graphic, hidden from assistive tech
 */
export function ContextRingGlyph({ percent }: { percent: number }): ReactNode {
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const stroke = percent >= 80 ? "var(--omp-warning-fg)" : "var(--omp-accent-end)";

  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden focusable="false">
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="2"
      />
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - percent / 100)}
        transform="rotate(-90 7 7)"
      />
    </svg>
  );
}
