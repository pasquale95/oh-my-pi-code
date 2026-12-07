// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

/**
 * Scrolls a selected list option into view, bringing its group header along when it is the
 * group's first option, so wrapping to the top of a grouped list still shows the header.
 *
 * @param option the selected option element, if any
 * @returns nothing
 */
export function revealOption(option: Element | null | undefined): void {
  // The header sits above the first option, outside what scrolling the option alone reveals.
  const group = option?.closest("[data-option-group]");
  if (group && group.querySelector('[role="option"]') === option) {
    group.querySelector(".omp-popover-group")?.scrollIntoView({ block: "nearest" });
  }

  option?.scrollIntoView({ block: "nearest" });
}
