// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { ReactNode } from "react";

/**
 * Renders a collapsible group of completion options.
 *
 * @param props the group label, icon, state, toggle and rows
 * @returns the group header and visible rows
 */
export function CompletionPaletteGroup({
  label,
  icon,
  isCollapsed,
  onToggle,
  children,
}: {
  label: string;
  icon: ReactNode;
  isCollapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}): ReactNode {
  // Keep hidden options out of the rendered list when the group is collapsed.
  return (
    <div className="omp-palette-group" data-option-group>
      <button
        type="button"
        className="omp-popover-group"
        aria-expanded={!isCollapsed}
        onClick={onToggle}
      >
        {icon}
        {label}
        <span className="omp-popover-chev" data-open={!isCollapsed} />
      </button>
      {!isCollapsed && children}
    </div>
  );
}
