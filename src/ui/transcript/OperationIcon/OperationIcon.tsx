// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";

/**
 * Draws the icon that marks a transcript row, in the column left of its text.
 *
 * @param icon the codicon to draw
 * @param label the row's kind and state for assistive technology; absent when the text already says it
 * @returns the icon in its column
 */
export function OperationIcon({ icon, label }: { icon: string; label?: string }): ReactNode {
  return (
    <span
      className="omp-operation-icon"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <Icon name={icon} />
    </span>
  );
}
