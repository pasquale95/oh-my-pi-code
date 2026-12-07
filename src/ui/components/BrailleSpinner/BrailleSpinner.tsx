// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useId, type ReactNode } from "react";

// Braille dot centres in the order the gap travels: down the left column, then up the right.
const DOTS = [
  [1, 1.5],
  [1, 4.5],
  [1, 7.5],
  [1, 10.5],
  [5, 10.5],
  [5, 7.5],
  [5, 4.5],
  [5, 1.5],
] as const;

/**
 * Draws a braille cell in the accent gradient whose missing dot circles around it.
 *
 * @returns a decorative SVG whose motion runs in CSS, so timer throttling cannot slow it
 */
export function BrailleSpinner(): ReactNode {
  // Gradient ids must be unique because many spinners can be on screen at once.
  const fill = useId();

  return (
    <svg className="omp-braille-spinner" viewBox="0 0 6 12" width="7" height="14" aria-hidden>
      <defs>
        <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="12">
          <stop offset="0" className="omp-braille-spinner-accent-start" />
          <stop offset="1" className="omp-braille-spinner-accent-end" />
        </linearGradient>
      </defs>
      <g fill={`url(#${fill})`}>
        {DOTS.map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1" />
        ))}
      </g>
    </svg>
  );
}
