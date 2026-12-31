// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { IconType } from "@lobehub/icons";
import type { ReactNode } from "react";

/**
 * A codicon glyph. The font ships with @vscode/codicons and is loaded by
 * ide/chat-view.ts's HTML shell, so this is a class name, not an inline
 * SVG — VSCode's own icon set is already the vocabulary users read in the
 * editor chrome around this panel.
 *
 * @param name the codicon name without its `codicon-` prefix
 * @param spin whether to apply the codicon spin animation
 * @param kind what the icon stands for, for styles that color it by kind
 * @returns the icon element, hidden from assistive tech (labels carry meaning)
 */
export function Icon({
  name,
  spin,
  kind,
}: {
  name: string;
  spin?: boolean;
  kind?: string;
}): ReactNode {
  return (
    <span
      className={`codicon codicon-${name}${spin ? " codicon-modifier-spin" : ""}`}
      data-kind={kind}
      aria-hidden
    />
  );
}

/**
 * The omp mark — the π monogram as a single monochrome path (same
 * geometry as resources/icon.svg), inlined so it can
 * carry a live connection dot and scale with the surrounding type.
 *
 * @param size the edge length in pixels
 * @returns the mark as an inline svg
 */
export function OmpMark({ size = 16 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="465 145 478 478" aria-hidden focusable="false">
      <path
        d="M0 0 C1.95 0 1.95 0 3.94 0 C4.66 -0 5.39 -0 6.13 -0 C8.59 -0.01 11.04 -0 13.5 0 C15.27 0 17.03 0 18.8 0 C23.68 -0 28.55 0 33.43 0.01 C38.68 0.01 43.93 0.01 49.18 0.01 C58.29 0.01 67.4 0.01 76.5 0.02 C89.67 0.03 102.83 0.03 116 0.03 C137.35 0.03 158.71 0.04 180.07 0.05 C200.82 0.06 221.57 0.07 242.33 0.07 C244.24 0.07 244.24 0.07 246.2 0.07 C252.61 0.07 259.02 0.07 265.43 0.07 C318.67 0.08 371.9 0.1 425.13 0.12 C426.3 3.62 426.26 6.37 426.26 10.06 C426.26 11.11 426.26 11.11 426.27 12.18 C426.27 14.5 426.27 16.82 426.26 19.13 C426.26 20.74 426.27 22.35 426.27 23.95 C426.27 27.32 426.27 30.69 426.26 34.06 C426.26 38.38 426.26 42.71 426.27 47.03 C426.27 50.35 426.27 53.67 426.27 56.99 C426.26 58.58 426.27 60.18 426.27 61.78 C426.27 64 426.27 66.22 426.26 68.45 C426.26 70.35 426.26 70.35 426.26 72.29 C426.13 75.12 426.13 75.12 425.13 76.12 C393.12 76.12 361.11 76.12 328.13 76.12 C328.13 172.48 328.13 268.84 328.13 368.12 C325.17 369.61 322.51 369.24 319.2 369.24 C318.13 369.24 318.13 369.24 317.04 369.24 C314.69 369.24 312.33 369.23 309.97 369.22 C308.33 369.22 306.7 369.22 305.07 369.22 C300.76 369.21 296.46 369.2 292.15 369.19 C287.76 369.18 283.37 369.18 278.98 369.17 C270.37 369.16 261.75 369.15 253.13 369.12 C251.31 366 250.88 363.74 250.89 360.13 C250.88 359.12 250.88 358.11 250.87 357.07 C250.88 355.96 250.88 354.85 250.89 353.71 C250.89 352.53 250.89 351.35 250.89 350.14 C250.88 346.86 250.89 343.59 250.9 340.31 C250.91 336.78 250.91 333.25 250.9 329.72 C250.9 323.6 250.91 317.48 250.92 311.36 C250.94 302.52 250.94 293.67 250.94 284.83 C250.95 270.48 250.96 256.13 250.98 241.78 C251 227.83 251.01 213.89 251.02 199.95 C251.02 199.09 251.02 198.23 251.02 197.35 C251.03 193.04 251.03 188.73 251.03 184.42 C251.05 148.65 251.09 112.89 251.13 77.12 C224.73 77.12 198.33 77.12 171.13 77.12 C171.14 83.74 171.14 90.36 171.15 97.18 C171.16 119 171.17 140.81 171.18 162.63 C171.19 175.86 171.2 189.1 171.21 202.33 C171.22 213.86 171.22 225.39 171.23 236.92 C171.23 243.03 171.23 249.14 171.24 255.25 C171.24 260.99 171.25 266.74 171.24 272.48 C171.24 274.6 171.25 276.71 171.25 278.82 C171.26 281.7 171.25 284.57 171.25 287.45 C171.26 288.71 171.26 288.71 171.26 290.01 C171.25 293.3 171.18 295.97 170.13 299.12 C161.26 299.3 152.38 299.47 143.5 299.62 C139.38 299.69 135.26 299.76 131.14 299.85 C127.16 299.93 123.18 300 119.2 300.06 C117.68 300.09 116.17 300.12 114.65 300.15 C112.52 300.2 110.39 300.23 108.26 300.26 C106.44 300.29 106.44 300.29 104.59 300.33 C101.13 300.12 101.13 300.12 94.13 298.12 C94.13 224.86 94.13 151.6 94.13 76.12 C62.12 76.12 30.11 76.12 -2.87 76.12 C-4.78 74.21 -4 70.76 -4 68.23 C-4 67.51 -4 66.79 -4 66.05 C-4.01 63.66 -4 61.27 -4 58.87 C-4 57.22 -4 55.56 -4 53.91 C-4.01 50.43 -4 46.96 -4 43.49 C-3.99 39.02 -4 34.56 -4 30.1 C-4.01 26.68 -4 23.26 -4 19.84 C-4 18.2 -4 16.55 -4 14.9 C-4.01 12.61 -4 10.31 -4 8.01 C-4 6.71 -4 5.4 -4 4.05 C-3.83 0.17 -3.83 0.17 0 0 Z"
        transform="translate(492.8685470223427,199.8758015036583)"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * Renders a vendor's @lobehub/icons mark at pill size. The Mono
 * variants fill with `currentColor`, so light/dark themes stay free.
 *
 * @param mark the vendor's icon component
 * @param size the edge length in pixels
 * @returns the mark element
 */
export function VendorMark({ mark, size = 14 }: { mark: IconType; size?: number }): ReactNode {
  const Mark = mark;

  return <Mark size={size} aria-hidden />;
}
