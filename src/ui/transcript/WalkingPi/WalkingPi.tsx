// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { useId, type ReactNode } from "react";

/**
 * Draws the extension's pi in the accent gradient, walking on ground dots in the current text color.
 *
 * @param props whether pi stops walking and squeezes in place instead
 * @returns a decorative 16px SVG whose motion runs in CSS
 */
export function WalkingPi({ squash = false }: { squash?: boolean }): ReactNode {
  // Gradient ids must be unique because several indicators can be on screen at once.
  const id = useId();
  const bodyFill = `${id}-body`;
  const groundFill = `${id}-ground`;

  return (
    <svg
      className="omp-walking-pi"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      data-squash={squash || undefined}
    >
      <defs>
        {/* The body fades from the top of the bar to the tip of the long leg, like the icon. */}
        <linearGradient id={bodyFill} gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2="14">
          <stop offset="0" className="omp-walking-pi-accent-start" />
          <stop offset="1" className="omp-walking-pi-accent-end" />
        </linearGradient>
        {/* The ground fades out at both edges so dots slide in and out instead of popping. */}
        <linearGradient id={groundFill} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="16" y2="0">
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset="0.3" stopColor="currentColor" />
          <stop offset="0.7" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* The icon's pi: a top bar on a short left leg and a long right leg. The
          long leg's sole touches the top of the ground dots at every stance angle. */}
      <g className="omp-walking-pi-body" fill={`url(#${bodyFill})`}>
        <rect x="1" y="2" width="14" height="3" />
        <rect className="omp-walking-pi-leg" x="4" y="4" width="2.5" height="7.5" />
        <rect
          className="omp-walking-pi-leg omp-walking-pi-leg-back"
          x="9.5"
          y="4"
          width="2.5"
          height="10"
        />
      </g>
      <line
        className="omp-walking-pi-ground"
        stroke={`url(#${groundFill})`}
        x1="0"
        y1="14.5"
        x2="16"
        y2="14.5"
      />
    </svg>
  );
}
