// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";

// Horizontal centres of the bars in the 16-unit box, spaced evenly.
const BAR_POSITIONS = [3, 6.5, 10, 13.5];

/**
 * Four bars that rise and fall like a voice meter, shown in the send button while omp records a
 * dictation. They move on a fixed loop, and the composer's microphone level sets how tall they get.
 *
 * @returns the bars as an inline svg sized like a codicon
 */
export function DictationBars(): ReactNode {
  return (
    <svg
      className="omp-dictation-bars"
      width={16}
      height={16}
      viewBox="0 0 16 16"
      aria-hidden
      focusable="false"
    >
      {BAR_POSITIONS.map((x) => (
        <rect key={x} x={x - 1} y={3} width={2} height={10} rx={1} fill="currentColor" />
      ))}
    </svg>
  );
}
