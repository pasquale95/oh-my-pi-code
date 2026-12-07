// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon } from "../../components/Icon/Icon";

/**
 * Renders a compact icon action for a composer chip.
 *
 * @param props the icon name and native button properties
 * @returns the chip action
 */
export function ChipAction({
  icon,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string }): ReactNode {
  // Keep native button semantics and caller-provided accessibility labels.
  return (
    <button type="button" className="omp-chip-remove" {...props}>
      <Icon name={icon} />
    </button>
  );
}
